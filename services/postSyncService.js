import { createHash } from "node:crypto";

import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  EMBEDDING_TASK_TYPES,
  generateEmbedding,
} from "./embeddingService.js";

import {
  SUPPORTED_POST_CATEGORIES,
  getPostEmbedding,
  upsertPostEmbedding,
  updatePostCategory,
  deactivatePostEmbedding,
} from "./embeddingRepository.js";

const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 200;
const DEFAULT_EMBEDDING_VERSION = "v1";

function validateConfiguration({
  postsClient,
  pool,
  embeddingGenerator,
  embeddingModel,
  embeddingVersion,
  pageSize,
  repository,
}) {
  if (
    !postsClient ||
    typeof postsClient.fetchPostsPage !== "function"
  ) {
    throw new Error("Valid Posts internal client is required");
  }

  if (!pool || typeof pool.query !== "function") {
    throw new Error("Valid database pool is required");
  }

  if (typeof embeddingGenerator !== "function") {
    throw new Error("Valid embedding generator is required");
  }

  if (typeof embeddingModel !== "string" || !embeddingModel.trim()) {
    throw new Error("Valid embedding model is required");
  }

  if (typeof embeddingVersion !== "string" || !embeddingVersion.trim()) {
    throw new Error("Valid embedding version is required");
  }

  if (
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > MAX_PAGE_SIZE
  ) {
    throw new Error(`Page size must be between 1 and ${MAX_PAGE_SIZE}`);
  }

  for (const method of [
    "getPostEmbedding",
    "upsertPostEmbedding",
    "updatePostCategory",
    "deactivatePostEmbedding",
  ]) {
    if (typeof repository?.[method] !== "function") {
      throw new Error(`Invalid repository method: ${method}`);
    }
  }
}

function createContentHash(title, description) {
  return createHash("sha256")
    .update(JSON.stringify([title, description]), "utf8")
    .digest("hex");
}

function validatePost(post) {
  if (
    !post ||
    typeof post !== "object" ||
    Array.isArray(post) ||
    typeof post.id !== "string" ||
    !/^[1-9]\d*$/.test(post.id) ||
    BigInt(post.id) > 9223372036854775807n ||
    typeof post.title !== "string" ||
    !post.title.trim() ||
    typeof post.description !== "string" ||
    !SUPPORTED_POST_CATEGORIES.includes(post.category) ||
    ![true, false, null].includes(post.isDeleted)
  ) {
    throw new Error("Invalid post received from Posts internal API");
  }
}

function validateEmbeddingResult(result, expectedModel) {
  if (
    !result ||
    result.model !== expectedModel ||
    result.dimensions !== EMBEDDING_DIMENSIONS ||
    !Array.isArray(result.embedding) ||
    result.embedding.length !== EMBEDDING_DIMENSIONS ||
    !result.embedding.every(Number.isFinite)
  ) {
    throw new Error("Embedding response is incompatible with the index");
  }

  return result;
}

function createReport() {
  return {
    status: "completed",
    pagesProcessed: 0,
    postsProcessed: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    categoryUpdated: 0,
    deactivated: 0,
    failed: 0,
    embeddingTokens: 0,
    embeddingLatencyMs: 0,
    failures: [],
  };
}

export function createPostSyncService({
  postsClient,
  pool,
  embeddingGenerator = generateEmbedding,
  embeddingModel = EMBEDDING_MODEL,
  embeddingVersion = DEFAULT_EMBEDDING_VERSION,
  pageSize = DEFAULT_PAGE_SIZE,
  repository = {
    getPostEmbedding,
    upsertPostEmbedding,
    updatePostCategory,
    deactivatePostEmbedding,
  },
} = {}) {
  validateConfiguration({
    postsClient,
    pool,
    embeddingGenerator,
    embeddingModel,
    embeddingVersion,
    pageSize,
    repository,
  });

  return Object.freeze({
    async synchronize() {
      const report = createReport();
      let cursor = "0";

      while (true) {
        let page;

        try {
          page = await postsClient.fetchPostsPage({
            cursor,
            limit: pageSize,
          });

          if (
            !page ||
            !Array.isArray(page.posts) ||
            typeof page.hasMore !== "boolean" ||
            !(page.nextCursor === null || (
              typeof page.nextCursor === "string" &&
              /^[1-9]\d*$/.test(page.nextCursor)
            ))
          ) {
            throw new Error("Invalid pagination response");
          }

          if (
            page.hasMore &&
            (
              page.nextCursor === null ||
              BigInt(page.nextCursor) <= BigInt(cursor) ||
              page.posts.length !== pageSize
            )
          ) {
            throw new Error("Pagination cursor did not advance");
          }

          if (!page.hasMore && page.nextCursor !== null) {
            throw new Error("Unexpected pagination cursor");
          }

          report.pagesProcessed += 1;
        } catch {
          report.status = "partial";
          report.failed += 1;
          report.failures.push({
            stage: "page_fetch",
            cursor,
            message: "Posts page fetch failed",
          });
          break;
        }

        let pageFailed = false;

        for (const post of page.posts) {
          try {
            validatePost(post);

            if (post.isDeleted === true || post.isDeleted === null) {
              const wasDeactivated = await repository.deactivatePostEmbedding(
                pool,
                post.id,
              );

              if (wasDeactivated) {
                report.deactivated += 1;
              }
              report.postsProcessed += 1;
              continue;
            }

            const contentHash = createContentHash(
              post.title,
              post.description,
            );

            const existing = await repository.getPostEmbedding(
              pool,
              post.id,
            );

            const sameContent =
              existing?.contentHash === contentHash;

            const sameEmbeddingConfiguration =
              existing?.model === embeddingModel &&
              existing?.version === embeddingVersion;

            if (
              existing?.isActive === true &&
              sameContent &&
              sameEmbeddingConfiguration
            ) {
              if (existing.category !== post.category) {
                const updatedCategory = await repository.updatePostCategory(
                  pool,
                  post.id,
                  post.category,
                );

                if (!updatedCategory) {
                  throw new Error("Category update failed");
                }

                report.categoryUpdated += 1;
              } else {
                report.unchanged += 1;
              }

              report.postsProcessed += 1;
              continue;
            }

            const documentText =
              `${post.title.trim()}\n\n${post.description.trim()}`;

            const embeddingResult = validateEmbeddingResult(
              await embeddingGenerator(documentText, {
                taskType: EMBEDDING_TASK_TYPES.DOCUMENT,
                title: post.title.trim(),
              }),
              embeddingModel,
            );

            await repository.upsertPostEmbedding(pool, {
              postId: post.id,
              category: post.category,
              contentHash,
              embedding: embeddingResult.embedding,
              model: embeddingModel,
              version: embeddingVersion,
              sourceUpdatedAt: post.updatedAt ?? null,
            });

            if (existing) {
              report.updated += 1;
            } else {
              report.inserted += 1;
            }

            if (Number.isFinite(embeddingResult.tokenCount)) {
              report.embeddingTokens += embeddingResult.tokenCount;
            }

            if (
              Number.isFinite(embeddingResult.latencyMs) &&
              embeddingResult.latencyMs >= 0
            ) {
              report.embeddingLatencyMs += embeddingResult.latencyMs;
            }

            report.postsProcessed += 1;
          } catch {
            report.status = "partial";
            report.failed += 1;
            report.failures.push({
              stage: "post_sync",
              postId:
                typeof post?.id === "string" ? post.id : null,
              message: "Post synchronization failed",
            });

            pageFailed = true;
            break;
          }
        }

        if (pageFailed || !page.hasMore) {
          break;
        }

        cursor = page.nextCursor;
      }

      return report;
    },
  });
}
