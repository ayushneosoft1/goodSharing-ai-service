import test from "node:test";
import assert from "node:assert/strict";

import {
  generateEmbedding,
  EMBEDDING_MODEL,
  EMBEDDING_DIMENSIONS,
  MAX_EMBEDDING_TOKENS,
  EMBEDDING_TASK_TYPES,
} from "../services/embeddingService.js";

function createMockClient(response, error, tokenCount = 12, countError) {
  let request;
  let countRequest;

  return {
    client: {
      models: {
        countTokens: async (params) => {
          countRequest = params;
          if (countError) throw countError;
          return { totalTokens: tokenCount };
        },
        embedContent: async (params) => {
          request = params;
          if (error) throw error;
          return response;
        },
      },
    },
    getRequest: () => request,
    getCountRequest: () => countRequest,
  };
}

function createValidResponse(overrides = {}) {
  return {
    embeddings: [
      {
        values: Array(EMBEDDING_DIMENSIONS).fill(0.25),
        statistics: { tokenCount: 12 },
      },
    ],
    ...overrides,
  };
}

test("generates a query embedding with the configured model and dimensions", async () => {
  const mock = createMockClient(createValidResponse());

  const result = await generateEmbedding("books for children", {
    client: mock.client,
  });

  assert.equal(mock.getRequest().model, EMBEDDING_MODEL);
  assert.equal(
    mock.getRequest().config.taskType,
    EMBEDDING_TASK_TYPES.QUERY,
  );
  assert.equal(
    mock.getRequest().config.outputDimensionality,
    EMBEDDING_DIMENSIONS,
  );

  assert.equal(result.embedding.length, EMBEDDING_DIMENSIONS);
  assert.equal(result.model, EMBEDDING_MODEL);
  assert.equal(result.dimensions, EMBEDDING_DIMENSIONS);
  assert.equal(result.tokenCount, 12);
  assert.ok(result.latencyMs >= 0);
});

test("generates a document embedding with its title", async () => {
  const mock = createMockClient(createValidResponse());

  await generateEmbedding("A collection of children's books", {
    taskType: EMBEDDING_TASK_TYPES.DOCUMENT,
    title: "Children's books",
    client: mock.client,
  });

  assert.equal(
    mock.getRequest().config.taskType,
    EMBEDDING_TASK_TYPES.DOCUMENT,
  );
  assert.equal(mock.getRequest().config.title, "Children's books");
});

test("counts query tokens before embedding and accepts the exact limit", async () => {
  const mock = createMockClient(createValidResponse(), null, MAX_EMBEDDING_TOKENS);

  await generateEmbedding("books for children", { client: mock.client });

  assert.equal(mock.getCountRequest().model, EMBEDDING_MODEL);
  assert.equal(mock.getCountRequest().contents, "books for children");
  assert.ok(mock.getRequest());
});

test("accepts inputs below the token limit", async () => {
  const mock = createMockClient(createValidResponse(), null, MAX_EMBEDDING_TOKENS - 1);

  await generateEmbedding("books for children", { client: mock.client });

  assert.ok(mock.getRequest());
});

test("rejects inputs above the token limit before embedding", async () => {
  const mock = createMockClient(createValidResponse(), null, MAX_EMBEDDING_TOKENS + 1);

  await assert.rejects(
    generateEmbedding("books for children", { client: mock.client }),
    /exceeds the 2048-token limit/,
  );

  assert.equal(mock.getRequest(), undefined);
});

test("counts document title and description together", async () => {
  const mock = createMockClient(createValidResponse());

  await generateEmbedding("Book description", {
    taskType: EMBEDDING_TASK_TYPES.DOCUMENT,
    title: "Book title",
    client: mock.client,
  });

  assert.equal(mock.getCountRequest().contents, "Book title\nBook description");
});

test("rejects invalid token count responses before embedding", async () => {
  const mock = createMockClient(createValidResponse(), null, null);

  await assert.rejects(
    generateEmbedding("some text", { client: mock.client }),
    /token count response was invalid/,
  );

  assert.equal(mock.getRequest(), undefined);
});

test("returns a safe error when token counting fails", async () => {
  const mock = createMockClient(createValidResponse(), null, 12, new Error("private count detail"));

  await assert.rejects(
    generateEmbedding("some text", { client: mock.client }),
    (error) => {
      assert.equal(error.message, "Embedding token count request failed");
      assert.equal(error.message.includes("private count detail"), false);
      return true;
    },
  );

  assert.equal(mock.getRequest(), undefined);
});

test("rejects empty embedding text before calling the provider", async () => {
  const mock = createMockClient(createValidResponse());

  await assert.rejects(
    generateEmbedding("   ", { client: mock.client }),
    /non-empty string/,
  );

  assert.equal(mock.getRequest(), undefined);
});

test("rejects unsupported task types", async () => {
  const mock = createMockClient(createValidResponse());

  await assert.rejects(
    generateEmbedding("some text", {
      taskType: "CLASSIFICATION",
      client: mock.client,
    }),
    /Unsupported embedding task type/,
  );
});

test("rejects a title for query embeddings", async () => {
  const mock = createMockClient(createValidResponse());

  await assert.rejects(
    generateEmbedding("some text", {
      title: "Invalid query title",
      client: mock.client,
    }),
    /valid title/,
  );
});

test("rejects invalid timeout values", async () => {
  const mock = createMockClient(createValidResponse());

  await assert.rejects(
    generateEmbedding("some text", {
      timeoutMs: 0,
      client: mock.client,
    }),
    /Invalid embedding timeout/,
  );
});

test("rejects provider failures with a safe error", async () => {
  const mock = createMockClient(null, new Error("private provider detail"));

  await assert.rejects(
    generateEmbedding("some text", { client: mock.client }),
    (error) => {
      assert.equal(error.message, "Embedding provider request failed");
      assert.equal(error.message.includes("private provider detail"), false);
      return true;
    },
  );
});

test("times out when the provider ignores the abort signal", async () => {
  const client = {
    models: {
      countTokens: async () => ({ totalTokens: 12 }),
      embedContent: () => new Promise(() => {}),
    },
  };

  await assert.rejects(
    generateEmbedding("some text", {
      client,
      timeoutMs: 20,
    }),
    /timed out/,
  );
});

test("rejects missing embedding responses", async () => {
  const mock = createMockClient({ embeddings: [] });

  await assert.rejects(
    generateEmbedding("some text", { client: mock.client }),
    /invalid dimensions/,
  );
});

test("rejects embeddings with incorrect dimensions", async () => {
  const mock = createMockClient({
    embeddings: [{ values: [0.1, 0.2, 0.3] }],
  });

  await assert.rejects(
    generateEmbedding("some text", { client: mock.client }),
    /invalid dimensions/,
  );
});

test("rejects non-finite vector values", async () => {
  const values = Array(EMBEDDING_DIMENSIONS).fill(0.25);
  values[10] = Number.NaN;

  const mock = createMockClient({
    embeddings: [{ values }],
  });

  await assert.rejects(
    generateEmbedding("some text", { client: mock.client }),
    /invalid vector values/,
  );
});

test("rejects truncated embedding responses", async () => {
  const mock = createMockClient({
    embeddings: [
      {
        values: Array(EMBEDDING_DIMENSIONS).fill(0.25),
        statistics: { truncated: true },
      },
    ],
  });

  await assert.rejects(
    generateEmbedding("some text", { client: mock.client }),
    /input was truncated/,
  );
});
