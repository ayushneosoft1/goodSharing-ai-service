import test from "node:test";
import assert from "node:assert/strict";
import { improvePostContent } from "../aiService.js";

process.env.GEMINI_MODEL ??= "gemini-3.5-flash-lite";

function createMockClient(response, error) {
  let request;

  return {
    client: {
      models: {
        generateContent: async (params) => {
          request = params;
          if (error) throw error;
          return response;
        },
      },
    },
    getRequest: () => request,
  };
}

test("improves English post and returns usage metrics", async () => {
  const mock = createMockClient({
    text: JSON.stringify({
      improvedTitle: "A Better English Title",
      improvedDescription: "An improved English description.",
    }),
    usageMetadata: {
      promptTokenCount: 100,
      candidatesTokenCount: 40,
      thoughtsTokenCount: 10,
      totalTokenCount: 150,
    },
  });

  const result = await improvePostContent(
    {
      title: "English title",
      description: "English description",
      language: "ENGLISH",
    },
    { client: mock.client },
  );

  assert.equal(result.improvedTitle, "A Better English Title");
  assert.equal(result.improvedDescription, "An improved English description.");
  assert.equal(result.metrics.inputTokens, 100);
  assert.equal(result.metrics.outputTokens, 40);
  assert.equal(result.metrics.thoughtsTokenCount, 10);
  assert.equal(result.metrics.totalTokens, 150);
  assert.equal(result.metrics.estimatedCostUsd, 0.000155);
  assert.equal(typeof result.metrics.latencyMs, "number");
  assert.match(mock.getRequest().contents, /English/);
  assert.equal(mock.getRequest().config.responseMimeType, "application/json");
});

test("uses Hindi in the prompt for Hindi content", async () => {
  const mock = createMockClient({
    text: JSON.stringify({
      improvedTitle: "बेहतर शीर्षक",
      improvedDescription: "बेहतर विवरण।",
    }),
  });

  const result = await improvePostContent(
    {
      title: "मूल शीर्षक",
      description: "मूल विवरण",
      language: "HINDI",
    },
    { client: mock.client },
  );

  assert.equal(result.improvedTitle, "बेहतर शीर्षक");
  assert.match(mock.getRequest().contents, /Hindi/);
});

test("rejects invalid JSON from the provider", async () => {
  const mock = createMockClient({ text: "not valid JSON" });

  await assert.rejects(
    improvePostContent(
      { title: "Title", description: "Description", language: "ENGLISH" },
      { client: mock.client },
    ),
    { message: "AI provider returned an invalid response" },
  );
});

test("rejects empty generated fields", async () => {
  const mock = createMockClient({
    text: JSON.stringify({
      improvedTitle: " ",
      improvedDescription: "Description",
    }),
  });

  await assert.rejects(
    improvePostContent(
      { title: "Title", description: "Description", language: "ENGLISH" },
      { client: mock.client },
    ),
    { message: "AI provider returned an invalid response" },
  );
});

test("converts provider quota errors into a safe message", async () => {
  const mock = createMockClient(null, new Error("429 quota exceeded"));

  await assert.rejects(
    improvePostContent(
      { title: "Title", description: "Description", language: "ENGLISH" },
      { client: mock.client },
    ),
    { message: "AI provider quota exceeded. Please try again later." },
  );
});

test("converts provider timeout errors into a safe message", async () => {
  const mock = createMockClient(null, new Error("Request timed out"));

  await assert.rejects(
    improvePostContent(
      { title: "Title", description: "Description", language: "ENGLISH" },
      { client: mock.client },
    ),
    { message: "AI provider request timed out. Please try again." },
  );
});

test("returns null cost when provider usage metadata is missing", async () => {
  const mock = createMockClient({
    text: JSON.stringify({
      improvedTitle: "Improved title",
      improvedDescription: "Improved description.",
    }),
  });

  const result = await improvePostContent(
    { title: "Title", description: "Description", language: "ENGLISH" },
    { client: mock.client },
  );

  assert.equal(result.metrics.inputTokens, null);
  assert.equal(result.metrics.outputTokens, null);
  assert.equal(result.metrics.thoughtsTokenCount, null);
  assert.equal(result.metrics.totalTokens, null);
  assert.equal(result.metrics.estimatedCostUsd, null);
});

test("returns null cost for an unknown model", async () => {
  const previousModel = process.env.GEMINI_MODEL;
  process.env.GEMINI_MODEL = "unknown-model";

  try {
    const mock = createMockClient({
      text: JSON.stringify({
        improvedTitle: "Improved title",
        improvedDescription: "Improved description.",
      }),
      usageMetadata: {
        promptTokenCount: 100,
        candidatesTokenCount: 40,
        thoughtsTokenCount: 10,
        totalTokenCount: 150,
      },
    });

    const result = await improvePostContent(
      { title: "Title", description: "Description", language: "ENGLISH" },
      { client: mock.client },
    );

    assert.equal(result.metrics.estimatedCostUsd, null);
    assert.equal(result.metrics.thoughtsTokenCount, 10);
  } finally {
    if (previousModel === undefined) {
      delete process.env.GEMINI_MODEL;
    } else {
      process.env.GEMINI_MODEL = previousModel;
    }
  }
});
