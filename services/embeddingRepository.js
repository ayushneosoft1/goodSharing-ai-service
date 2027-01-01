import { EMBEDDING_DIMENSIONS } from "./embeddingService.js";

export const SUPPORTED_POST_CATEGORIES = Object.freeze([
  "BOOK",
  "CLOTH",
  "ELECTRONIC",
  "TOYS",
]);

export const MAX_SEARCH_LIMIT = 20;

function validatePostId(postId) {
  if (
    !(
      (typeof postId === "string" && /^[1-9]\d*$/.test(postId)) ||
      (typeof postId === "number" &&
        Number.isSafeInteger(postId) &&
        postId > 0)
    )
  ) {
    throw new Error("Invalid post ID");
  }

  const normalized = String(postId);

  if (BigInt(normalized) > 9223372036854775807n) {
    throw new Error("Post ID exceeds PostgreSQL BIGINT range");
  }

  return normalized;
}

function validateCategory(category) {
  if (!SUPPORTED_POST_CATEGORIES.includes(category)) {
    throw new Error("Unsupported post category");
  }
}

function validateText(value, fieldName) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Invalid ${fieldName}`);
  }

  return value.trim();
}

function validateEmbedding(embedding) {
  if (
    !Array.isArray(embedding) ||
    embedding.length !== EMBEDDING_DIMENSIONS ||
    !embedding.every(Number.isFinite)
  ) {
    throw new Error("Invalid embedding vector");
  }

  return `[${embedding.join(",")}]`;
}

function validateSearchLimit(limit) {
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_SEARCH_LIMIT
  ) {
    throw new Error("Invalid search result limit");
  }
}

function mapEmbeddingRecord(row) {
  if (!row) return null;

  return {
    postId: row.post_id,
    category: row.category,
    contentHash: row.content_hash,
    model: row.embedding_model,
    version: row.embedding_version,
    sourceUpdatedAt: row.source_updated_at,
    indexedAt: row.indexed_at,
    isActive: row.is_active,
  };
}

export async function getPostEmbedding(pool, postId) {
  const normalizedId = validatePostId(postId);

  const result = await pool.query(
    `SELECT post_id::text AS post_id,
            category,
            content_hash,
            embedding_model,
            embedding_version,
            source_updated_at,
            indexed_at,
            is_active
     FROM post_embeddings
     WHERE post_id = $1::bigint`,
    [normalizedId],
  );

  return mapEmbeddingRecord(result.rows[0]);
}

export async function upsertPostEmbedding(
  pool,
  {
    postId,
    category,
    contentHash,
    embedding,
    model,
    version,
    sourceUpdatedAt = null,
  },
) {
  const normalizedId = validatePostId(postId);
  validateCategory(category);

  const normalizedHash = validateText(contentHash, "content hash");
  const normalizedModel = validateText(model, "embedding model");
  const normalizedVersion = validateText(version, "embedding version");
  const vector = validateEmbedding(embedding);

  if (
    sourceUpdatedAt !== null &&
    !Number.isFinite(new Date(sourceUpdatedAt).getTime())
  ) {
    throw new Error("Invalid source update timestamp");
  }

  const result = await pool.query(
    `INSERT INTO post_embeddings (
       post_id,
       category,
       content_hash,
       embedding,
       embedding_model,
       embedding_version,
       source_updated_at,
       indexed_at,
       is_active
     )
     VALUES (
       $1::bigint,
       $2,
       $3,
       $4::vector,
       $5,
       $6,
       $7,
       NOW(),
       TRUE
     )
     ON CONFLICT (post_id)
     DO UPDATE SET
       category = EXCLUDED.category,
       content_hash = EXCLUDED.content_hash,
       embedding = EXCLUDED.embedding,
       embedding_model = EXCLUDED.embedding_model,
       embedding_version = EXCLUDED.embedding_version,
       source_updated_at = EXCLUDED.source_updated_at,
       indexed_at = NOW(),
       is_active = TRUE
     RETURNING post_id::text AS post_id,
               category,
               content_hash,
               embedding_model,
               embedding_version,
               source_updated_at,
               indexed_at,
               is_active`,
    [
      normalizedId,
      category,
      normalizedHash,
      vector,
      normalizedModel,
      normalizedVersion,
      sourceUpdatedAt,
    ],
  );

  return mapEmbeddingRecord(result.rows[0]);
}

export async function updatePostCategory(pool, postId, category) {
  const normalizedId = validatePostId(postId);
  validateCategory(category);

  const result = await pool.query(
    `UPDATE post_embeddings
     SET category = $2,
         indexed_at = NOW()
     WHERE post_id = $1::bigint
     RETURNING post_id::text AS post_id,
               category,
               content_hash,
               embedding_model,
               embedding_version,
               source_updated_at,
               indexed_at,
               is_active`,
    [normalizedId, category],
  );

  return mapEmbeddingRecord(result.rows[0]);
}

export async function deactivatePostEmbedding(pool, postId) {
  const normalizedId = validatePostId(postId);

  const result = await pool.query(
    `UPDATE post_embeddings
     SET is_active = FALSE,
         indexed_at = NOW()
     WHERE post_id = $1::bigint
       AND is_active = TRUE`,
    [normalizedId],
  );

  return result.rowCount > 0;
}

export async function searchSimilarPosts(
  pool,
  {
    queryEmbedding,
    model,
    version,
    category,
    limit = 10,
  },
) {
  const vector = validateEmbedding(queryEmbedding);
  const normalizedModel = validateText(model, "embedding model");
  const normalizedVersion = validateText(version, "embedding version");

  validateSearchLimit(limit);

  if (category !== undefined && category !== null) {
    validateCategory(category);
  }

  const values = [vector, normalizedModel, normalizedVersion];
  let categoryCondition = "";

  if (category) {
    values.push(category);
    categoryCondition = `AND category = $${values.length}`;
  }

  values.push(limit);

  const result = await pool.query(
    `SELECT post_id::text AS post_id,
            category,
            1 - (embedding <=> $1::vector) AS similarity
     FROM post_embeddings
     WHERE is_active = TRUE
       AND embedding_model = $2
       AND embedding_version = $3
       ${categoryCondition}
     ORDER BY embedding <=> $1::vector ASC, post_id ASC
     LIMIT $${values.length}`,
    values,
  );

  return result.rows.map((row) => ({
    postId: row.post_id,
    category: row.category,
    similarity: Number(row.similarity),
  }));
}
