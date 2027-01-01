const MAX_PAGE_SIZE = 200;
const MAX_LATEST_POST_IDS = 50;
const MAX_VERIFY_IDS = 100;
const MAX_TIMEOUT_MS = 120000;

const SUPPORTED_POST_CATEGORIES = new Set([
  "BOOK",
  "CLOTH",
  "ELECTRONIC",
  "TOYS",
]);

export class PostsInternalApiError extends Error {
  constructor(message, statusCode = null) {
    super(message);
    this.name = "PostsInternalApiError";
    this.statusCode = statusCode;
  }
}

function validatePostId(id) {
  if (
    typeof id !== "string" ||
    !/^[1-9]\d*$/.test(id)
  ) {
    return false;
  }

  try {
    return BigInt(id) <= 9223372036854775807n;
  } catch {
    return false;
  }
}

function validatePost(post) {
  return (
    post !== null &&
    typeof post === "object" &&
    !Array.isArray(post) &&
    validatePostId(post.id) &&
    typeof post.title === "string" &&
    typeof post.description === "string" &&
    SUPPORTED_POST_CATEGORIES.has(post.category) &&
    (typeof post.isDeleted === "boolean" || post.isDeleted === null)
  );
}

export function createPostsInternalClient({
  baseUrl = process.env.POSTS_INTERNAL_API_URL,
  token = process.env.AI_SEARCH_INTERNAL_TOKEN,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10000,
} = {}) {
  if (typeof baseUrl !== "string" || !baseUrl.trim()) {
    throw new Error("Posts internal API URL is required");
  }

  let parsedBaseUrl;

  try {
    parsedBaseUrl = new URL(baseUrl);
  } catch {
    throw new Error("Invalid Posts internal API URL");
  }

  if (!["http:", "https:"].includes(parsedBaseUrl.protocol)) {
    throw new Error("Posts internal API URL must use HTTP or HTTPS");
  }

  if (
    typeof token !== "string" ||
    !token.trim()
  ) {
    throw new Error("Posts internal API token is required");
  }

  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch implementation is required");
  }

  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    throw new Error("Invalid Posts internal API timeout");
  }

  async function request(path, {
    method = "GET",
    query,
    body,
    bearerToken,
  } = {}) {
    const url = new URL(path, parsedBaseUrl);

    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const headers = {
      accept: "application/json",
      "x-ai-search-token": token,
    };

    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }

    if (bearerToken !== undefined) {
      headers.authorization = `Bearer ${bearerToken}`;
    }

    let response;

    try {
      response = await fetchImpl(url, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        throw new PostsInternalApiError(
          "Posts internal API request timed out",
        );
      }

      throw new PostsInternalApiError(
        "Posts internal API is unavailable",
      );
    }

    let payload;

    try {
      payload = await response.json();
    } catch {
      throw new PostsInternalApiError(
        "Posts internal API returned an invalid response",
        response.status,
      );
    }

    if (!response.ok) {
      throw new PostsInternalApiError(
        `Posts internal API returned HTTP ${response.status}`,
        response.status,
      );
    }

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new PostsInternalApiError(
        "Posts internal API returned an invalid response",
        response.status,
      );
    }

    return payload;
  }

  return Object.freeze({
    async fetchLatestPostIds() {
      const payload = await request("/internal/ai-search/posts/latest");

      if (
        !Array.isArray(payload.postIds) ||
        payload.postIds.length > MAX_LATEST_POST_IDS ||
        !payload.postIds.every(validatePostId) ||
        new Set(payload.postIds).size !== payload.postIds.length
      ) {
        throw new PostsInternalApiError(
          "Posts internal API returned invalid latest post IDs",
        );
      }

      return { postIds: payload.postIds };
    },

    async fetchPostsPage({ cursor = "0", limit = 100 } = {}) {
      if (
        typeof cursor !== "string" ||
        !/^(0|[1-9]\d*)$/.test(cursor) ||
        BigInt(cursor) > 9223372036854775807n
      ) {
        throw new Error("Invalid Posts pagination cursor");
      }

      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > MAX_PAGE_SIZE
      ) {
        throw new Error(
          `Posts page limit must be between 1 and ${MAX_PAGE_SIZE}`,
        );
      }

      const payload = await request("/internal/ai-search/posts", {
        query: { cursor, limit },
      });

      if (
        !Array.isArray(payload.posts) ||
        payload.posts.length > limit ||
        typeof payload.hasMore !== "boolean" ||
        !(payload.nextCursor === null || validatePostId(payload.nextCursor)) ||
        !payload.posts.every(validatePost)
      ) {
        throw new PostsInternalApiError(
          "Posts internal API returned an invalid page",
        );
      }

      let previousId = BigInt(cursor);

      for (const post of payload.posts) {
        const currentId = BigInt(post.id);

        if (currentId <= previousId) {
          throw new PostsInternalApiError(
            "Posts internal API returned posts in an invalid order",
          );
        }

        previousId = currentId;
      }

      if (
        (payload.hasMore &&
          (
            payload.posts.length !== limit ||
            payload.nextCursor === null ||
            payload.nextCursor !== payload.posts.at(-1).id
          )) ||
        (!payload.hasMore && payload.nextCursor !== null)
      ) {
        throw new PostsInternalApiError(
          "Posts internal API returned an inconsistent page cursor",
        );
      }

      return {
        posts: payload.posts,
        nextCursor: payload.nextCursor,
        hasMore: payload.hasMore,
      };
    },

    async verifyPosts({ postIds, bearerToken } = {}) {
      if (
        !Array.isArray(postIds) ||
        postIds.length < 1 ||
        postIds.length > MAX_VERIFY_IDS ||
        !postIds.every(validatePostId)
      ) {
        throw new Error(
          `Post verification requires 1 to ${MAX_VERIFY_IDS} valid string IDs`,
        );
      }

      if (
        typeof bearerToken !== "string" ||
        !bearerToken.trim()
      ) {
        throw new Error("Requester bearer token is required");
      }

      const payload = await request(
        "/internal/ai-search/posts/verify",
        {
          method: "POST",
          body: { postIds: [...new Set(postIds)] },
          bearerToken,
        },
      );

      const requestedIds = new Set(postIds);
      const returnedIds = new Set();

      if (
        !Array.isArray(payload.posts) ||
        !payload.posts.every((post) => {
          if (
            !validatePost(post) ||
            post.isDeleted !== false ||
            !requestedIds.has(post.id) ||
            returnedIds.has(post.id)
          ) {
            return false;
          }

          returnedIds.add(post.id);
          return true;
        })
      ) {
        throw new PostsInternalApiError(
          "Posts internal API returned invalid verification results",
        );
      }

      return { posts: payload.posts };
    },
  });
}
