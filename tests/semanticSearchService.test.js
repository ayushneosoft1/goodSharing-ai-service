import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  createSemanticSearchService,
  SemanticSearchError,
} from "../services/semanticSearchService.js";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  EMBEDDING_TASK_TYPES,
} from "../services/embeddingService.js";

const bearerToken = "valid-requester-token";

function contentHash(title, description) {
  return createHash("sha256")
    .update(JSON.stringify([title, description]), "utf8")
    .digest("hex");
}

function createPost(overrides = {}) {
  return {
    id: "123",
    title: "Class 10 mathematics",
    description: "Mathematics textbook for class 10 students",
    category: "BOOK",
    imageUrl: null,
    location: null,
    createdAt: "2026-12-26T00:00:00.000Z",
    updatedAt: "2026-12-26T00:00:00.000Z",
    isDeleted: false,
    ...overrides,
  };
}

function createCandidate(overrides = {}) {
  return {
    postId: "123",
    category: "BOOK",
    similarity: 0.91,
    ...overrides,
  };
}

function createDependencies({
  candidates = [createCandidate()],
  posts = [createPost()],
  indexedRecords,
  embeddingResult,
  embeddingError,
  searchError,
  verificationError,
  verification,
  repositoryOverrides = {},
} = {}) {
  const calls = {
    embedding: [],
    search: [],
    verification: [],
    getRecord: [],
  };

  const pool = {
    async query() {
      throw new Error("Unexpected direct database query");
    },
  };

  const defaultEmbeddingResult = {
    embedding: Array(EMBEDDING_DIMENSIONS).fill(0.25),
    model: EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    tokenCount: 12,
    latencyMs: 25,
  };

  const postById = new Map(posts.map((post) => [post.id, post]));
  const recordById = indexedRecords ?? new Map(
    posts.map((post) => [
      post.id,
      {
        postId: post.id,
        isActive: true,
        model: EMBEDDING_MODEL,
        version: "v1",
        contentHash: contentHash(post.title, post.description),
      },
    ]),
  );

  const repository = {
    async searchSimilarPosts(receivedPool, options) {
      calls.search.push({ receivedPool, options });
      if (searchError) throw searchError;
      return candidates;
    },
    async getPostEmbedding(receivedPool, postId) {
      calls.getRecord.push({ receivedPool, postId });
      return recordById.get(postId) ?? null;
    },
    ...repositoryOverrides,
  };

  const postsClient = {
    async verifyPosts(options) {
      calls.verification.push(options);
      if (verificationError) throw verificationError;
      return verification ?? { posts };
    },
  };

  const generator = async (query, options) => {
    calls.embedding.push({ query, options });
    if (embeddingError) throw embeddingError;
    return embeddingResult ?? defaultEmbeddingResult;
  };

  const service = createSemanticSearchService({
    pool,
    postsClient,
    embeddingGenerator: generator,
    repository,
  });

  return { service, calls, pool };
}

function searchInput(overrides = {}) {
  return {
    query: "maths books for class 10",
    bearerToken,
    ...overrides,
  };
}

test("searches semantically and returns verified current post details without vectors", async () => {
  const { service, calls, pool } = createDependencies();

  const response = await service.searchPosts(searchInput());

  assert.equal(response.results.length, 1);
  assert.equal(response.results[0].id, "123");
  assert.equal(response.results[0].title, "Class 10 mathematics");
  assert.equal(response.results[0].similarity, 0.91);
  assert.equal("embedding" in response.results[0], false);
  assert.equal(calls.embedding.length, 1);
  assert.equal(calls.embedding[0].query, "maths books for class 10");
  assert.equal(
    calls.embedding[0].options.taskType,
    EMBEDDING_TASK_TYPES.QUERY,
  );
  assert.equal(calls.search[0].receivedPool, pool);
  assert.equal(calls.search[0].options.limit, 20);
  assert.deepEqual(calls.verification[0].postIds, ["123"]);
  assert.equal(calls.verification[0].bearerToken, bearerToken);
  assert.equal(response.metrics.embeddingLatencyMs, 25);
});

test("applies category and requested result limit after candidate retrieval", async () => {
  const posts = [
    createPost(),
    createPost({
      id: "456",
      title: "Algebra practice",
      description: "Algebra exercises",
    }),
  ];
  const candidates = [
    createCandidate(),
    createCandidate({ postId: "456", similarity: 0.82 }),
  ];
  const { service, calls } = createDependencies({ posts, candidates });

  const response = await service.searchPosts(
    searchInput({ category: "BOOK", limit: 1 }),
  );

  assert.equal(response.results.length, 1);
  assert.equal(response.results[0].id, "123");
  assert.equal(calls.search[0].options.category, "BOOK");
  assert.equal(calls.search[0].options.limit, 20);
});

test("returns an older indexed post without depending on the latest Posts list", async () => {
  const olderPost = createPost({
    id: "999999",
    title: "Older mathematics textbook",
    description: "A previously indexed mathematics book",
  });
  const { service, calls } = createDependencies({
    candidates: [createCandidate({ postId: "999999" })],
    posts: [olderPost],
  });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results.map((post) => post.id), ["999999"]);
  assert.deepEqual(calls.verification[0].postIds, ["999999"]);
  assert.equal(calls.embedding.length, 1);
  assert.equal(calls.search.length, 1);
});

test("returns an empty result when there are no candidates", async () => {
  const { service, calls } = createDependencies({ candidates: [] });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results, []);
  assert.equal(calls.verification.length, 0);
});


test("returns an empty result without verifying candidates below minimum similarity", async () => {
  const { service, calls } = createDependencies({
    candidates: [createCandidate({ similarity: 0.59 })],
  });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results, []);
  assert.equal(calls.verification.length, 0);
  assert.equal(calls.getRecord.length, 0);
});

test("accepts a candidate exactly at the minimum similarity threshold", async () => {
  const { service, calls } = createDependencies({
    candidates: [createCandidate({ similarity: 0.60 })],
  });

  const response = await service.searchPosts(searchInput());

  assert.equal(response.results.length, 1);
  assert.equal(response.results[0].similarity, 0.60);
  assert.deepEqual(calls.verification[0].postIds, ["123"]);
});

test("verifies only candidates meeting the minimum similarity threshold", async () => {
  const posts = [
    createPost(),
    createPost({
      id: "456",
      title: "Algebra practice",
      description: "Algebra exercises",
    }),
  ];
  const candidates = [
    createCandidate({ similarity: 0.59 }),
    createCandidate({ postId: "456", similarity: 0.82 }),
  ];
  const { service, calls } = createDependencies({
    posts,
    candidates,
    verification: { posts: [posts[1]] },
  });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results.map((post) => post.id), ["456"]);
  assert.deepEqual(calls.verification[0].postIds, ["456"]);
  assert.deepEqual(
    calls.getRecord.map((call) => call.postId),
    ["456"],
  );
});

test("excludes deleted posts returned by the Posts Service", async () => {
  const { service } = createDependencies({
    posts: [createPost({ isDeleted: true })],
  });

  await assert.rejects(
    service.searchPosts(searchInput()),
    (error) =>
      error instanceof SemanticSearchError &&
      error.code === "POSTS_SERVICE_UNAVAILABLE",
  );
});

test("excludes posts whose indexed content hash is stale", async () => {
  const records = new Map([
    ["123", {
      postId: "123",
      isActive: true,
      model: EMBEDDING_MODEL,
      version: "v1",
      contentHash: "old-content-hash",
    }],
  ]);
  const { service } = createDependencies({ indexedRecords: records });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results, []);
});

test("excludes candidates with inactive embeddings", async () => {
  const records = new Map([
    ["123", {
      postId: "123",
      isActive: false,
      model: EMBEDDING_MODEL,
      version: "v1",
      contentHash: contentHash(
        "Class 10 mathematics",
        "Mathematics textbook for class 10 students",
      ),
    }],
  ]);
  const { service } = createDependencies({ indexedRecords: records });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results, []);
});

test("excludes candidates indexed with a different embedding model", async () => {
  const records = new Map([
    ["123", {
      postId: "123",
      isActive: true,
      model: "different-embedding-model",
      version: "v1",
      contentHash: contentHash(
        "Class 10 mathematics",
        "Mathematics textbook for class 10 students",
      ),
    }],
  ]);
  const { service } = createDependencies({ indexedRecords: records });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results, []);
});

test("excludes candidates indexed with a different embedding version", async () => {
  const records = new Map([
    ["123", {
      postId: "123",
      isActive: true,
      model: EMBEDDING_MODEL,
      version: "different-version",
      contentHash: contentHash(
        "Class 10 mathematics",
        "Mathematics textbook for class 10 students",
      ),
    }],
  ]);
  const { service } = createDependencies({ indexedRecords: records });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results, []);
});

test("excludes candidates not returned by authoritative verification", async () => {
  const { service } = createDependencies({ posts: [] });

  const response = await service.searchPosts(searchInput());

  assert.deepEqual(response.results, []);
});

test("rejects duplicate candidate IDs", async () => {
  const { service } = createDependencies({
    candidates: [
      createCandidate(),
      createCandidate({ similarity: 0.8 }),
    ],
  });

  await assert.rejects(
    service.searchPosts(searchInput()),
    (error) =>
      error instanceof SemanticSearchError &&
      error.code === "SEARCH_DATABASE_ERROR",
  );
});

test("rejects verification responses containing unrequested IDs", async () => {
  const { service } = createDependencies({
    verification: {
      posts: [createPost({ id: "999" })],
    },
  });

  await assert.rejects(
    service.searchPosts(searchInput()),
    (error) =>
      error instanceof SemanticSearchError &&
      error.code === "POSTS_SERVICE_UNAVAILABLE",
  );
});

test("rejects duplicate IDs in verification responses", async () => {
  const post = createPost();
  const { service } = createDependencies({
    verification: { posts: [post, post] },
  });

  await assert.rejects(
    service.searchPosts(searchInput()),
    (error) =>
      error instanceof SemanticSearchError &&
      error.code === "POSTS_SERVICE_UNAVAILABLE",
  );
});

test("rejects invalid search inputs before calling dependencies", async () => {
  const { service, calls } = createDependencies();

  const invalidInputs = [
    { query: "" },
    { query: "   " },
    { query: "x".repeat(501) },
    { category: "UNKNOWN" },
    { limit: 0 },
    { limit: 21 },
    { limit: 1.5 },
    { bearerToken: "" },
  ];

  for (const invalid of invalidInputs) {
    await assert.rejects(
      service.searchPosts(searchInput(invalid)),
      SemanticSearchError,
    );
  }

  assert.equal(calls.embedding.length, 0);
  assert.equal(calls.search.length, 0);
});

test("returns a safe embedding-provider error when generation fails", async () => {
  const { service } = createDependencies({
    embeddingError: new Error("sensitive provider details"),
  });

  await assert.rejects(
    service.searchPosts(searchInput()),
    (error) =>
      error.code === "EMBEDDING_PROVIDER_ERROR" &&
      !error.message.includes("sensitive"),
  );
});

test("rejects incompatible embedding vectors", async () => {
  const { service } = createDependencies({
    embeddingResult: {
      embedding: [0.1, 0.2],
      model: EMBEDDING_MODEL,
      dimensions: 2,
    },
  });

  await assert.rejects(
    service.searchPosts(searchInput()),
    (error) => error.code === "EMBEDDING_INVALID_RESPONSE",
  );
});

test("returns a safe database error when candidate retrieval fails", async () => {
  const { service } = createDependencies({
    searchError: new Error("database credentials"),
  });

  await assert.rejects(
    service.searchPosts(searchInput()),
    (error) =>
      error.code === "SEARCH_DATABASE_ERROR" &&
      !error.message.includes("credentials"),
  );
});

test("returns a dependency error when Posts verification fails", async () => {
  const { service } = createDependencies({
    verificationError: new Error("internal token"),
  });

  await assert.rejects(
    service.searchPosts(searchInput()),
    (error) =>
      error.code === "POSTS_SERVICE_UNAVAILABLE" &&
      !error.message.includes("token"),
  );
});
