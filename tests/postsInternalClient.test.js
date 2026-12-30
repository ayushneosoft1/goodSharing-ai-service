import test from "node:test";
import assert from "node:assert/strict";

import {
  createPostsInternalClient,
  PostsInternalApiError,
} from "../services/postsInternalClient.js";

const BASE_URL = "http://localhost:4005";
const TOKEN = "test-internal-token";
const JWT = "test-requester-jwt";

function createPost(overrides = {}) {
  return {
    id: "101",
    title: "Children's books",
    category: "BOOK",
    description: "Books for young readers",
    imageUrl: null,
    location: null,
    isDeleted: false,
    createdAt: "2026-12-26T10:00:00.000Z",
    updatedAt: "2026-12-26T10:00:00.000Z",
    ...overrides,
  };
}

function createResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function createClient(fetchImpl, options = {}) {
  return createPostsInternalClient({
    baseUrl: BASE_URL,
    token: TOKEN,
    fetchImpl,
    ...options,
  });
}

test("requires a valid base URL and internal token", () => {
  assert.throws(
    () => createPostsInternalClient({ token: TOKEN }),
    /URL is required/,
  );

  assert.throws(
    () => createPostsInternalClient({
      baseUrl: "file:///tmp/posts",
      token: TOKEN,
    }),
    /HTTP or HTTPS/,
  );

  assert.throws(
    () => createPostsInternalClient({
      baseUrl: BASE_URL,
      token: " ",
    }),
    /token is required/,
  );
});

test("fetches at most 50 latest post IDs with the internal token", async () => {
  let requestUrl;
  let requestOptions;

  const client = createClient(async (url, options) => {
    requestUrl = new URL(url);
    requestOptions = options;
    return createResponse({ postIds: ["105", "104", "103"] });
  });

  const result = await client.fetchLatestPostIds();

  assert.equal(requestUrl.pathname, "/internal/ai-search/posts/latest");
  assert.equal(requestOptions.method, "GET");
  assert.equal(requestOptions.headers["x-ai-search-token"], TOKEN);
  assert.deepEqual(result.postIds, ["105", "104", "103"]);
});

test("accepts an empty latest-post ID list", async () => {
  const client = createClient(async () =>
    createResponse({ postIds: [] }),
  );

  assert.deepEqual(await client.fetchLatestPostIds(), { postIds: [] });
});

test("rejects malformed, duplicate, and oversized latest-post ID lists", async () => {
  const invalidResponses = [
    { postIds: ["01"] },
    { postIds: ["9223372036854775808"] },
    { postIds: ["101", 102] },
    { postIds: ["101", "101"] },
    { postIds: Array.from({ length: 51 }, (_, index) => String(index + 1)) },
    { postIds: "101" },
  ];

  for (const payload of invalidResponses) {
    const client = createClient(async () => createResponse(payload));

    await assert.rejects(
      client.fetchLatestPostIds(),
      (error) => error instanceof PostsInternalApiError &&
        error.message === "Posts internal API returned invalid latest post IDs",
    );
  }
});

test("fetches a bounded posts page with the internal token", async () => {
  let requestUrl;
  let requestOptions;

  const client = createClient(async (url, options) => {
    requestUrl = new URL(url);
    requestOptions = options;

    return createResponse({
      posts: [createPost()],
      nextCursor: null,
      hasMore: false,
    });
  });

  const result = await client.fetchPostsPage({
    cursor: "50",
    limit: 25,
  });

  assert.equal(requestUrl.pathname, "/internal/ai-search/posts");
  assert.equal(requestUrl.searchParams.get("cursor"), "50");
  assert.equal(requestUrl.searchParams.get("limit"), "25");
  assert.equal(requestOptions.method, "GET");
  assert.equal(requestOptions.headers["x-ai-search-token"], TOKEN);
  assert.equal(requestOptions.headers.authorization, undefined);
  assert.equal(result.posts[0].id, "101");
  assert.equal(result.nextCursor, null);
  assert.equal(result.hasMore, false);
});

test("validates pagination cursor and limit before making a request", async () => {
  let calls = 0;

  const client = createClient(async () => {
    calls += 1;
    return createResponse({
      posts: [],
      nextCursor: null,
      hasMore: false,
    });
  });

  await assert.rejects(
    client.fetchPostsPage({ cursor: "-1" }),
    /Invalid Posts pagination cursor/,
  );

  await assert.rejects(
    client.fetchPostsPage({ cursor: "9223372036854775808" }),
    /Invalid Posts pagination cursor/,
  );

  await assert.rejects(
    client.fetchPostsPage({ limit: 201 }),
    /page limit/,
  );

  assert.equal(calls, 0);
});

test("rejects malformed page records and inconsistent cursors", async () => {
  const invalidPostClient = createClient(async () =>
    createResponse({
      posts: [createPost({ category: "UNKNOWN" })],
      nextCursor: null,
      hasMore: false,
    }),
  );

  await assert.rejects(
    invalidPostClient.fetchPostsPage(),
    (error) => error instanceof PostsInternalApiError,
  );

  const invalidCursorClient = createClient(async () =>
    createResponse({
      posts: [createPost()],
      nextCursor: "102",
      hasMore: true,
    }),
  );

  await assert.rejects(
    invalidCursorClient.fetchPostsPage(),
    /inconsistent page cursor/,
  );
});

test("rejects pagination responses with unordered IDs or inconsistent flags", async () => {
  const unorderedClient = createClient(async () =>
    createResponse({
      posts: [
        createPost({ id: "102" }),
        createPost({ id: "101" }),
      ],
      nextCursor: null,
      hasMore: false,
    }),
  );

  await assert.rejects(
    unorderedClient.fetchPostsPage({ cursor: "0", limit: 2 }),
    /invalid order/,
  );

  const shortPageClient = createClient(async () =>
    createResponse({
      posts: [createPost()],
      nextCursor: "101",
      hasMore: true,
    }),
  );

  await assert.rejects(
    shortPageClient.fetchPostsPage({ limit: 2 }),
    /inconsistent page cursor/,
  );

  const falseHasMoreClient = createClient(async () =>
    createResponse({
      posts: [createPost()],
      nextCursor: "101",
      hasMore: false,
    }),
  );

  await assert.rejects(
    falseHasMoreClient.fetchPostsPage(),
    /inconsistent page cursor/,
  );
});

test("verifies posts with internal token and requester bearer token", async () => {
  let requestUrl;
  let requestOptions;

  const client = createClient(async (url, options) => {
    requestUrl = new URL(url);
    requestOptions = options;

    return createResponse({
      posts: [createPost()],
    });
  });

  const result = await client.verifyPosts({
    postIds: ["101", "102", "101"],
    bearerToken: JWT,
  });

  assert.equal(
    requestUrl.pathname,
    "/internal/ai-search/posts/verify",
  );
  assert.equal(requestOptions.method, "POST");
  assert.equal(requestOptions.headers["x-ai-search-token"], TOKEN);
  assert.equal(requestOptions.headers.authorization, `Bearer ${JWT}`);
  assert.deepEqual(
    JSON.parse(requestOptions.body),
    { postIds: ["101", "102"] },
  );
  assert.equal(result.posts.length, 1);
});

test("rejects deleted and unrequested posts in verification responses", async () => {
  const deletedClient = createClient(async () =>
    createResponse({
      posts: [createPost({ isDeleted: true })],
    }),
  );

  await assert.rejects(
    deletedClient.verifyPosts({
      postIds: ["101"],
      bearerToken: JWT,
    }),
    /invalid verification results/,
  );

  const nullDeletedClient = createClient(async () =>
    createResponse({
      posts: [createPost({ isDeleted: null })],
    }),
  );

  await assert.rejects(
    nullDeletedClient.verifyPosts({
      postIds: ["101"],
      bearerToken: JWT,
    }),
    /invalid verification results/,
  );

  const unrequestedClient = createClient(async () =>
    createResponse({
      posts: [createPost({ id: "999" })],
    }),
  );

  await assert.rejects(
    unrequestedClient.verifyPosts({
      postIds: ["101"],
      bearerToken: JWT,
    }),
    /invalid verification results/,
  );

  const duplicateResponseClient = createClient(async () =>
    createResponse({
      posts: [
        createPost({ id: "101" }),
        createPost({ id: "101" }),
      ],
    }),
  );

  await assert.rejects(
    duplicateResponseClient.verifyPosts({
      postIds: ["101"],
      bearerToken: JWT,
    }),
    /invalid verification results/,
  );
});

test("rejects invalid verification IDs and missing requester token", async () => {
  let calls = 0;

  const client = createClient(async () => {
    calls += 1;
    return createResponse({ posts: [] });
  });

  await assert.rejects(
    client.verifyPosts({
      postIds: ["01"],
      bearerToken: JWT,
    }),
    /valid string IDs/,
  );

  await assert.rejects(
    client.verifyPosts({
      postIds: ["9223372036854775808"],
      bearerToken: JWT,
    }),
    /valid string IDs/,
  );

  await assert.rejects(
    client.verifyPosts({
      postIds: ["101"],
    }),
    /bearer token is required/,
  );

  assert.equal(calls, 0);
});

test("converts HTTP failures into safe API errors", async () => {
  const client = createClient(async () =>
    createResponse({ error: "Unauthorized" }, 401),
  );

  await assert.rejects(
    client.fetchPostsPage(),
    (error) => {
      assert.ok(error instanceof PostsInternalApiError);
      assert.equal(error.statusCode, 401);
      assert.equal(error.message, "Posts internal API returned HTTP 401");
      return true;
    },
  );
});

test("handles invalid JSON and network failures safely", async () => {
  const invalidJsonClient = createClient(async () =>
    new Response("not-json", { status: 200 }),
  );

  await assert.rejects(
    invalidJsonClient.fetchPostsPage(),
    /invalid response/,
  );

  const networkClient = createClient(async () => {
    throw new Error("private network detail");
  });

  await assert.rejects(
    networkClient.fetchPostsPage(),
    (error) => {
      assert.equal(error.message, "Posts internal API is unavailable");
      assert.equal(error.message.includes("private network detail"), false);
      return true;
    },
  );
});

test("converts request timeouts into a safe timeout error", async () => {
  const client = createClient(async () => {
    const error = new Error("request aborted");
    error.name = "TimeoutError";
    throw error;
  });

  await assert.rejects(
    client.fetchPostsPage(),
    /request timed out/,
  );
});

test("validates timeout configuration", () => {
  assert.throws(
    () => createClient(async () => createResponse({}), {
      timeoutMs: 0,
    }),
    /Invalid Posts internal API timeout/,
  );
});
