import test from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../index.js";

async function withMissingPostsConfig(run) {
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalPostsUrl = process.env.POSTS_INTERNAL_API_URL;
  const originalInternalToken = process.env.AI_SEARCH_INTERNAL_TOKEN;

  process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
  delete process.env.POSTS_INTERNAL_API_URL;
  delete process.env.AI_SEARCH_INTERNAL_TOKEN;

  try {
    await run();
  } finally {
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;

    if (originalPostsUrl === undefined) delete process.env.POSTS_INTERNAL_API_URL;
    else process.env.POSTS_INTERNAL_API_URL = originalPostsUrl;

    if (originalInternalToken === undefined) delete process.env.AI_SEARCH_INTERNAL_TOKEN;
    else process.env.AI_SEARCH_INTERNAL_TOKEN = originalInternalToken;
  }
}

test("startup failure closes the owned database pool", async () => {
  await withMissingPostsConfig(async () => {
    let endCalls = 0;

    await assert.rejects(
      startServer({
        createPool: () => ({
          end: async () => {
            endCalls += 1;
          },
        }),
      }),
      { message: "Posts internal API URL is required" },
    );

    assert.equal(endCalls, 1);
  });
});

test("pool cleanup failure does not replace the original startup error", async () => {
  await withMissingPostsConfig(async () => {
    let endCalls = 0;

    await assert.rejects(
      startServer({
        createPool: () => ({
          end: async () => {
            endCalls += 1;
            throw new Error("pool cleanup failed");
          },
        }),
      }),
      { message: "Posts internal API URL is required" },
    );

    assert.equal(endCalls, 1);
  });
});
