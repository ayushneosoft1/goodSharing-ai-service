import test from "node:test";
import assert from "node:assert/strict";

import {
  getPostEmbedding,
  upsertPostEmbedding,
  updatePostCategory,
  deactivatePostEmbedding,
  searchSimilarPosts,
  MAX_SEARCH_LIMIT,
} from "../services/embeddingRepository.js";

import { EMBEDDING_DIMENSIONS } from "../services/embeddingService.js";

function createMockPool({ rows = [], rowCount = rows.length } = {}) {
  const calls = [];

  return {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values });
      return { rows, rowCount };
    },
  };
}

function createEmbedding(value = 0.25) {
  return Array(EMBEDDING_DIMENSIONS).fill(value);
}

function createRecord(overrides = {}) {
  return {
    post_id: "123",
    category: "BOOK",
    content_hash: "hash-123",
    embedding_model: "gemini-embedding-001",
    embedding_version: "1",
    source_updated_at: null,
    indexed_at: new Date("2026-12-26T00:00:00.000Z"),
    is_active: true,
    ...overrides,
  };
}

test("retrieves an existing embedding without selecting vector data", async () => {
  const pool = createMockPool({
    rows: [createRecord()],
  });

  const result = await getPostEmbedding(pool, "123");

  assert.equal(result.postId, "123");
  assert.equal(result.contentHash, "hash-123");
  assert.equal(result.model, "gemini-embedding-001");
  assert.equal(result.isActive, true);
  assert.equal(pool.calls.length, 1);
  assert.match(pool.calls[0].sql, /WHERE post_id = \$1::bigint/);
  assert.doesNotMatch(pool.calls[0].sql, /SELECT[^]*embedding,/i);
  assert.deepEqual(pool.calls[0].values, ["123"]);
});

test("returns null when an embedding does not exist", async () => {
  const pool = createMockPool({ rows: [] });

  const result = await getPostEmbedding(pool, "123");

  assert.equal(result, null);
});

test("rejects invalid post IDs before querying the database", async () => {
  const pool = createMockPool();

  for (const postId of ["0", "-1", "01", "1.5", "abc", 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(
      getPostEmbedding(pool, postId),
      /Invalid post ID/,
    );
  }

  await assert.rejects(
    getPostEmbedding(pool, "9223372036854775808"),
    /BIGINT range/,
  );

  assert.equal(pool.calls.length, 0);
});

test("upserts an embedding using parameterized SQL and returns metadata only", async () => {
  const pool = createMockPool({
    rows: [createRecord()],
  });

  const result = await upsertPostEmbedding(pool, {
    postId: "123",
    category: "BOOK",
    contentHash: "hash-123",
    embedding: createEmbedding(),
    model: "gemini-embedding-001",
    version: "1",
  });

  assert.equal(result.postId, "123");
  assert.equal(result.category, "BOOK");
  assert.equal(result.isActive, true);

  const call = pool.calls[0];

  assert.match(call.sql, /ON CONFLICT \(post_id\)/);
  assert.match(call.sql, /DO UPDATE SET/);
  assert.match(call.sql, /embedding = EXCLUDED\.embedding/);
  assert.match(call.sql, /is_active = TRUE/);
  assert.equal(call.values[0], "123");
  assert.equal(call.values[1], "BOOK");
  assert.equal(call.values[2], "hash-123");
  assert.equal(call.values[3].split(",").length, EMBEDDING_DIMENSIONS);
  assert.equal(call.values[4], "gemini-embedding-001");
  assert.equal(call.values[5], "1");
  assert.equal("embedding" in result, false);
});

test("rejects invalid upsert inputs without querying the database", async () => {
  const pool = createMockPool();

  const base = {
    postId: "123",
    category: "BOOK",
    contentHash: "hash-123",
    embedding: createEmbedding(),
    model: "gemini-embedding-001",
    version: "1",
  };

  await assert.rejects(
    upsertPostEmbedding(pool, { ...base, category: "UNKNOWN" }),
    /Unsupported post category/,
  );

  await assert.rejects(
    upsertPostEmbedding(pool, { ...base, contentHash: " " }),
    /content hash/,
  );

  await assert.rejects(
    upsertPostEmbedding(pool, { ...base, embedding: [0.1, 0.2] }),
    /Invalid embedding vector/,
  );

  const nonFiniteEmbedding = createEmbedding();
  nonFiniteEmbedding[0] = Infinity;

  await assert.rejects(
    upsertPostEmbedding(pool, {
      ...base,
      embedding: nonFiniteEmbedding,
    }),
    /Invalid embedding vector/,
  );

  await assert.rejects(
    upsertPostEmbedding(pool, {
      ...base,
      sourceUpdatedAt: "not-a-date",
    }),
    /Invalid source update timestamp/,
  );

  assert.equal(pool.calls.length, 0);
});

test("updates category without modifying the stored embedding", async () => {
  const pool = createMockPool({
    rows: [createRecord({ category: "CLOTH" })],
  });

  const result = await updatePostCategory(pool, "123", "CLOTH");

  assert.equal(result.category, "CLOTH");
  assert.match(pool.calls[0].sql, /SET category = \$2/);
  assert.doesNotMatch(pool.calls[0].sql, /SET[^]*embedding\s*=/i);
  assert.deepEqual(pool.calls[0].values, ["123", "CLOTH"]);
});

test("returns null when category update targets an unknown post", async () => {
  const pool = createMockPool({ rows: [] });

  const result = await updatePostCategory(pool, "123", "CLOTH");

  assert.equal(result, null);
});

test("deactivates an active embedding and reports whether it changed", async () => {
  const pool = createMockPool({ rowCount: 1 });

  const result = await deactivatePostEmbedding(pool, "123");

  assert.equal(result, true);
  assert.match(pool.calls[0].sql, /SET is_active = FALSE/);
  assert.match(pool.calls[0].sql, /AND is_active = TRUE/);
  assert.deepEqual(pool.calls[0].values, ["123"]);
});

test("returns false when an embedding is already inactive or missing", async () => {
  const pool = createMockPool({ rowCount: 0 });

  const result = await deactivatePostEmbedding(pool, "123");

  assert.equal(result, false);
});

test("searches by cosine similarity and returns metadata without vectors", async () => {
  const pool = createMockPool({
    rows: [
      { post_id: "123", category: "BOOK", similarity: "0.95" },
      { post_id: "456", category: "BOOK", similarity: "0.82" },
    ],
  });

  const result = await searchSimilarPosts(pool, {
    queryEmbedding: createEmbedding(),
    model: "gemini-embedding-001",
    version: "1",
    limit: 5,
  });

  assert.deepEqual(result, [
    { postId: "123", category: "BOOK", similarity: 0.95 },
    { postId: "456", category: "BOOK", similarity: 0.82 },
  ]);

  const call = pool.calls[0];

  assert.match(call.sql, /embedding <=> \$1::vector/);
  assert.match(call.sql, /ORDER BY embedding <=> \$1::vector ASC/);
  assert.match(call.sql, /is_active = TRUE/);
  assert.match(call.sql, /embedding_model = \$2/);
  assert.match(call.sql, /embedding_version = \$3/);
  assert.equal(call.values[3], 5);
  assert.equal(call.values[1], "gemini-embedding-001");
  assert.equal(call.values[2], "1");
  assert.equal("embedding" in result[0], false);
});

test("applies an optional category filter with parameterized SQL", async () => {
  const pool = createMockPool({
    rows: [{ post_id: "123", category: "CLOTH", similarity: "0.9" }],
  });

  const result = await searchSimilarPosts(pool, {
    queryEmbedding: createEmbedding(),
    model: "gemini-embedding-001",
    version: "1",
    category: "CLOTH",
    limit: 3,
  });

  assert.equal(result[0].category, "CLOTH");
  assert.match(pool.calls[0].sql, /AND category = \$4/);
  assert.deepEqual(pool.calls[0].values.slice(1), [
    "gemini-embedding-001",
    "1",
    "CLOTH",
    3,
  ]);
});

test("rejects invalid search vectors, categories, model and versions", async () => {
  const pool = createMockPool();

  const base = {
    queryEmbedding: createEmbedding(),
    model: "gemini-embedding-001",
    version: "1",
  };

  await assert.rejects(
    searchSimilarPosts(pool, {
      ...base,
      queryEmbedding: [0.1],
    }),
    /Invalid embedding vector/,
  );

  const invalidVector = createEmbedding();
  invalidVector[0] = Number.NaN;

  await assert.rejects(
    searchSimilarPosts(pool, {
      ...base,
      queryEmbedding: invalidVector,
    }),
    /Invalid embedding vector/,
  );

  await assert.rejects(
    searchSimilarPosts(pool, {
      ...base,
      category: "INVALID",
    }),
    /Unsupported post category/,
  );

  await assert.rejects(
    searchSimilarPosts(pool, {
      ...base,
      model: " ",
    }),
    /embedding model/,
  );

  await assert.rejects(
    searchSimilarPosts(pool, {
      ...base,
      version: "",
    }),
    /embedding version/,
  );

  assert.equal(pool.calls.length, 0);
});

test("enforces the bounded search result limit", async () => {
  const pool = createMockPool();

  for (const limit of [0, -1, 1.5, MAX_SEARCH_LIMIT + 1, "5"]) {
    await assert.rejects(
      searchSimilarPosts(pool, {
        queryEmbedding: createEmbedding(),
        model: "gemini-embedding-001",
        version: "1",
        limit,
      }),
      /Invalid search result limit/,
    );
  }

  assert.equal(pool.calls.length, 0);
});

test("searches the full active index without a latest-post ID restriction", async () => {
  const pool = createMockPool({
    rows: [{ post_id: "999999", category: "BOOK", similarity: "0.88" }],
  });

  const result = await searchSimilarPosts(pool, {
    queryEmbedding: createEmbedding(),
    model: "gemini-embedding-001",
    version: "1",
    limit: 5,
  });

  assert.equal(result[0].postId, "999999");
  assert.doesNotMatch(pool.calls[0].sql, /post_id\s*=\s*ANY/i);
  assert.deepEqual(pool.calls[0].values.slice(1), [
    "gemini-embedding-001",
    "1",
    5,
  ]);
});
