import test from "node:test";
import assert from "node:assert/strict";

import { createPostSyncService } from "../services/postSyncService.js";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_TASK_TYPES,
} from "../services/embeddingService.js";

const MODEL = "gemini-embedding-001";
const VERSION = "v1";

function createPost(id, overrides = {}) {
  return {
    id: String(id),
    title: `Post title ${id}`,
    description: `Post description ${id}`,
    category: "BOOK",
    isDeleted: false,
    updatedAt: "2026-12-26T10:00:00.000Z",
    ...overrides,
  };
}

function createHarness({
  posts = [],
  pageSize = 100,
  embeddingGenerator,
  fetchPostsPage,
} = {}) {
  const records = new Map();
  const embeddingCalls = [];

  const repository = {
    async getPostEmbedding(_pool, postId) {
      return records.get(postId) ?? null;
    },

    async upsertPostEmbedding(_pool, input) {
      records.set(input.postId, {
        ...input,
        contentHash: input.contentHash,
        isActive: true,
      });
      return true;
    },

    async updatePostCategory(_pool, postId, category) {
      const record = records.get(postId);

      if (!record) {
        return false;
      }

      record.category = category;
      return true;
    },

    async deactivatePostEmbedding(_pool, postId) {
      const record = records.get(postId);

      if (!record?.isActive) {
        return false;
      }

      record.isActive = false;
      return true;
    },
  };

  const defaultEmbeddingGenerator = async (text, options) => {
    embeddingCalls.push({ text, options });

    return {
      embedding: Array(EMBEDDING_DIMENSIONS).fill(0.1),
      model: MODEL,
      dimensions: EMBEDDING_DIMENSIONS,
      tokenCount: 10,
      latencyMs: 5,
    };
  };

  const postsClient = {
    async fetchPostsPage(args) {
      if (fetchPostsPage) {
        return fetchPostsPage(args);
      }

      const remaining = posts.filter(
        (post) => BigInt(post.id) > BigInt(args.cursor),
      );
      const page = remaining.slice(0, args.limit);
      const hasMore = remaining.length > page.length;

      return {
        posts: page,
        hasMore,
        nextCursor: hasMore ? page.at(-1).id : null,
      };
    },
  };

  const service = createPostSyncService({
    postsClient,
    pool: { query: async () => ({ rows: [] }) },
    embeddingGenerator: embeddingGenerator ?? defaultEmbeddingGenerator,
    embeddingModel: MODEL,
    embeddingVersion: VERSION,
    pageSize,
    repository,
  });

  return {
    service,
    records,
    embeddingCalls,
    repository,
  };
}

test("indexes a new post using document embedding task", async () => {
  const { service, records, embeddingCalls } = createHarness({
    posts: [createPost(101)],
  });

  const report = await service.synchronize();

  assert.equal(report.status, "completed");
  assert.equal(report.inserted, 1);
  assert.equal(report.postsProcessed, 1);
  assert.equal(embeddingCalls.length, 1);
  assert.equal(
    embeddingCalls[0].options.taskType,
    EMBEDDING_TASK_TYPES.DOCUMENT,
  );
  assert.equal(embeddingCalls[0].options.title, "Post title 101");
  assert.match(records.get("101").contentHash, /^[a-f0-9]{64}$/);
  assert.equal(records.get("101").isActive, true);
});

test("skips embedding generation for unchanged posts on rerun", async () => {
  const harness = createHarness({ posts: [createPost(101)] });

  await harness.service.synchronize();
  const secondReport = await harness.service.synchronize();

  assert.equal(harness.embeddingCalls.length, 1);
  assert.equal(secondReport.unchanged, 1);
  assert.equal(secondReport.inserted, 0);
  assert.equal(secondReport.updated, 0);
});

test("updates category without generating a new embedding", async () => {
  const harness = createHarness({ posts: [createPost(101)] });

  await harness.service.synchronize();

  const updatedPost = createPost(101, { category: "TOYS" });
  const secondHarness = createHarness({
    posts: [updatedPost],
    embeddingGenerator: async () => {
      throw new Error("Embedding must not be generated");
    },
  });

  secondHarness.records.set(
    "101",
    structuredClone(harness.records.get("101")),
  );

  const report = await secondHarness.service.synchronize();

  assert.equal(report.categoryUpdated, 1);
  assert.equal(secondHarness.records.get("101").category, "TOYS");
});

test("re-embeds when post content changes", async () => {
  const harness = createHarness({ posts: [createPost(101)] });

  await harness.service.synchronize();

  const updatedPost = createPost(101, {
    description: "Updated description",
  });

  const secondHarness = createHarness({ posts: [updatedPost] });
  secondHarness.records.set(
    "101",
    structuredClone(harness.records.get("101")),
  );

  const report = await secondHarness.service.synchronize();

  assert.equal(report.updated, 1);
  assert.equal(secondHarness.embeddingCalls.length, 1);
});

test("re-embeds when embedding model or version changes", async () => {
  for (const changedField of ["model", "version"]) {
    const harness = createHarness({ posts: [createPost(101)] });

    await harness.service.synchronize();

    const existing = structuredClone(harness.records.get("101"));
    existing[changedField] = "old-value";

    const secondHarness = createHarness({ posts: [createPost(101)] });
    secondHarness.records.set("101", existing);

    const report = await secondHarness.service.synchronize();

    assert.equal(report.updated, 1, `${changedField} mismatch`);
    assert.equal(secondHarness.embeddingCalls.length, 1);
  }
});

test("deactivates deleted and null-status posts", async () => {
  const harness = createHarness({
    posts: [
      createPost(101, { isDeleted: true }),
      createPost(102, { isDeleted: null }),
    ],
  });

  harness.records.set("101", {
    isActive: true,
    category: "BOOK",
  });
  harness.records.set("102", {
    isActive: true,
    category: "BOOK",
  });

  const report = await harness.service.synchronize();

  assert.equal(report.deactivated, 2);
  assert.equal(harness.records.get("101").isActive, false);
  assert.equal(harness.records.get("102").isActive, false);
  assert.equal(harness.embeddingCalls.length, 0);
});

test("does not count a post as deactivated when no active record exists", async () => {
  const harness = createHarness({
    posts: [createPost(101, { isDeleted: true })],
  });

  const report = await harness.service.synchronize();

  assert.equal(report.deactivated, 0);
});

test("re-indexes an active source post when its existing record is inactive", async () => {
  const harness = createHarness({ posts: [createPost(101)] });

  await harness.service.synchronize();

  harness.records.get("101").isActive = false;

  const report = await harness.service.synchronize();

  assert.equal(report.updated, 1);
  assert.equal(harness.records.get("101").isActive, true);
  assert.equal(harness.embeddingCalls.length, 2);
});

test("processes multiple pages using advancing cursors", async () => {
  const requestedCursors = [];
  const harness = createHarness({
    posts: [createPost(101), createPost(102), createPost(103)],
    pageSize: 1,
    fetchPostsPage: async ({ cursor, limit }) => {
      requestedCursors.push(cursor);

      const allPosts = [
        createPost(101),
        createPost(102),
        createPost(103),
      ];
      const remaining = allPosts.filter(
        (post) => BigInt(post.id) > BigInt(cursor),
      );
      const page = remaining.slice(0, limit);
      const hasMore = remaining.length > page.length;

      return {
        posts: page,
        hasMore,
        nextCursor: hasMore ? page.at(-1).id : null,
      };
    },
  });

  const report = await harness.service.synchronize();

  assert.equal(report.status, "completed");
  assert.equal(report.pagesProcessed, 3);
  assert.equal(report.inserted, 3);
  assert.deepEqual(requestedCursors, ["0", "101", "102"]);
});

test("stops after a post failure and reports a partial result", async () => {
  let shouldFail = true;

  const harness = createHarness({
    posts: [createPost(101), createPost(102), createPost(103)],
    pageSize: 1,
    embeddingGenerator: async (text, options) => {
      if (text.includes("Post title 102") && shouldFail) {
        throw new Error("Provider failure");
      }

      return {
        embedding: Array(EMBEDDING_DIMENSIONS).fill(0.1),
        model: MODEL,
        dimensions: EMBEDDING_DIMENSIONS,
        tokenCount: 10,
        latencyMs: 5,
      };
    },
  });

  const firstReport = await harness.service.synchronize();

  assert.equal(firstReport.status, "partial");
  assert.equal(firstReport.failed, 1);
  assert.equal(firstReport.inserted, 1);
  assert.equal(harness.records.has("103"), false);

  shouldFail = false;

  const retryReport = await harness.service.synchronize();

  assert.equal(retryReport.status, "completed");
  assert.equal(retryReport.unchanged, 1);
  assert.equal(retryReport.inserted, 2);
  assert.equal(harness.records.has("103"), true);
});

test("reports page-fetch failure without modifying the index", async () => {
  const harness = createHarness({
    fetchPostsPage: async () => {
      throw new Error("Posts service unavailable");
    },
  });

  const report = await harness.service.synchronize();

  assert.equal(report.status, "partial");
  assert.equal(report.failed, 1);
  assert.equal(report.failures[0].stage, "page_fetch");
  assert.equal(harness.records.size, 0);
});

test("rejects invalid embedding dimensions without upserting", async () => {
  const harness = createHarness({
    posts: [createPost(101)],
    embeddingGenerator: async () => ({
      embedding: [0.1, 0.2],
      model: MODEL,
      dimensions: 2,
    }),
  });

  const report = await harness.service.synchronize();

  assert.equal(report.status, "partial");
  assert.equal(report.failed, 1);
  assert.equal(harness.records.has("101"), false);
});

test("rejects non-finite embedding values without upserting", async () => {
  const harness = createHarness({
    posts: [createPost(101)],
    embeddingGenerator: async () => ({
      embedding: [
        ...Array(EMBEDDING_DIMENSIONS - 1).fill(0.1),
        Number.NaN,
      ],
      model: MODEL,
      dimensions: EMBEDDING_DIMENSIONS,
    }),
  });

  const report = await harness.service.synchronize();

  assert.equal(report.status, "partial");
  assert.equal(report.failed, 1);
  assert.equal(harness.records.has("101"), false);
});

test("rejects an embedding generated by an incompatible model", async () => {
  const harness = createHarness({
    posts: [createPost(101)],
    embeddingGenerator: async () => ({
      embedding: Array(EMBEDDING_DIMENSIONS).fill(0.1),
      model: "different-model",
      dimensions: EMBEDDING_DIMENSIONS,
    }),
  });

  const report = await harness.service.synchronize();

  assert.equal(report.status, "partial");
  assert.equal(report.failed, 1);
  assert.equal(harness.records.has("101"), false);
});
