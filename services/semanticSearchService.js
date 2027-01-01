import { createHash } from "node:crypto";

import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  EMBEDDING_TASK_TYPES,
  generateEmbedding,
} from "./embeddingService.js";

import {
  SUPPORTED_POST_CATEGORIES,
  MAX_SEARCH_LIMIT,
  getPostEmbedding,
  searchSimilarPosts,
} from "./embeddingRepository.js";

const DEFAULT_EMBEDDING_VERSION = "v1";
const MAX_QUERY_LENGTH = 500;
const MAX_CANDIDATES = MAX_SEARCH_LIMIT;
export const DEFAULT_MINIMUM_SIMILARITY = 0.63;

export class SemanticSearchError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "SemanticSearchError";
    this.code = code;
  }
}

function validateConfiguration({
  pool,
  postsClient,
  embeddingGenerator,
  embeddingModel,
  embeddingVersion,
  repository,
  minimumSimilarity,
}) {
  if (!pool || typeof pool.query !== "function") {
    throw new Error("Valid database pool is required");
  }

  if (
    !postsClient ||
    typeof postsClient.verifyPosts !== "function"
  ) {
    throw new Error("Valid Posts internal client is required");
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
    !Number.isFinite(minimumSimilarity) ||
    minimumSimilarity < 0 ||
    minimumSimilarity > 1
  ) {
    throw new Error("Minimum similarity must be between 0 and 1");
  }

  for (const method of ["searchSimilarPosts", "getPostEmbedding"]) {
    if (typeof repository?.[method] !== "function") {
      throw new Error(`Invalid repository method: ${method}`);
    }
  }
}

function validateSearchInput({ query, category, limit, bearerToken }) {
  if (typeof query !== "string" || !query.trim()) {
    throw new SemanticSearchError(
      "Search text must not be empty",
      "BAD_USER_INPUT",
    );
  }

  if (query.trim().length > MAX_QUERY_LENGTH) {
    throw new SemanticSearchError(
      `Search text must not exceed ${MAX_QUERY_LENGTH} characters`,
      "BAD_USER_INPUT",
    );
  }

  if (
    category !== undefined &&
    category !== null &&
    !SUPPORTED_POST_CATEGORIES.includes(category)
  ) {
    throw new SemanticSearchError(
      "Unsupported post category",
      "BAD_USER_INPUT",
    );
  }

  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_SEARCH_LIMIT
  ) {
    throw new SemanticSearchError(
      `Search limit must be between 1 and ${MAX_SEARCH_LIMIT}`,
      "BAD_USER_INPUT",
    );
  }

  if (typeof bearerToken !== "string" || !bearerToken.trim()) {
    throw new SemanticSearchError(
      "Requester authentication is required",
      "UNAUTHENTICATED",
    );
  }
}

function createContentHash(title, description) {
  return createHash("sha256")
    .update(JSON.stringify([title, description]), "utf8")
    .digest("hex");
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
    throw new SemanticSearchError(
      "Embedding provider returned an incompatible vector",
      "EMBEDDING_INVALID_RESPONSE",
    );
  }
}

function validateCandidate(candidate) {
  return (
    candidate &&
    typeof candidate.postId === "string" &&
    /^[1-9]\d*$/.test(candidate.postId) &&
    typeof candidate.category === "string" &&
    SUPPORTED_POST_CATEGORIES.includes(candidate.category) &&
    Number.isFinite(candidate.similarity) &&
    candidate.similarity >= -1 &&
    candidate.similarity <= 1
  );
}

export function createSemanticSearchService({
  pool,
  postsClient,
  embeddingGenerator = generateEmbedding,
  embeddingModel = EMBEDDING_MODEL,
  embeddingVersion = DEFAULT_EMBEDDING_VERSION,
  minimumSimilarity = DEFAULT_MINIMUM_SIMILARITY,
  repository = {
    searchSimilarPosts,
    getPostEmbedding,
  },
} = {}) {
  validateConfiguration({
    pool,
    postsClient,
    embeddingGenerator,
    embeddingModel,
    embeddingVersion,
    repository,
    minimumSimilarity,
  });

  return Object.freeze({
    async searchPosts({
      query,
      category,
      limit = 10,
      bearerToken,
    } = {}) {
      validateSearchInput({ query, category, limit, bearerToken });

      const normalizedQuery = query.trim();
      const startedAt = Date.now();

      let embeddingResult;
      try {
        embeddingResult = await embeddingGenerator(normalizedQuery, {
          taskType: EMBEDDING_TASK_TYPES.QUERY,
        });
        validateEmbeddingResult(embeddingResult, embeddingModel);
      } catch (error) {
        if (error instanceof SemanticSearchError) throw error;
        throw new SemanticSearchError(
          "Search embedding provider is unavailable",
          "EMBEDDING_PROVIDER_ERROR",
        );
      }

      let candidates;
      try {
        candidates = await repository.searchSimilarPosts(pool, {
          queryEmbedding: embeddingResult.embedding,
          model: embeddingModel,
          version: embeddingVersion,
          category,
          limit: MAX_CANDIDATES,
        });
      } catch {
        throw new SemanticSearchError(
          "Semantic search database is unavailable",
          "SEARCH_DATABASE_ERROR",
        );
      }

      const candidateIds = new Set();

      if (
        !Array.isArray(candidates) ||
        candidates.length > MAX_CANDIDATES ||
        !candidates.every((candidate) => {
          if (!validateCandidate(candidate) || candidateIds.has(candidate.postId)) {
            return false;
          }

          candidateIds.add(candidate.postId);
          return true;
        })
      ) {
        throw new SemanticSearchError(
          "Semantic search database returned invalid candidates",
          "SEARCH_DATABASE_ERROR",
        );
      }

      const relevantCandidates = candidates.filter(
        (candidate) => candidate.similarity >= minimumSimilarity,
      );

      if (relevantCandidates.length === 0) {
        return {
          results: [],
          metrics: {
            latencyMs: Date.now() - startedAt,
            embeddingLatencyMs: embeddingResult.latencyMs ?? null,
            inputTokens: embeddingResult.tokenCount ?? null,
          },
        };
      }

      let verification;
      try {
        verification = await postsClient.verifyPosts({
          postIds: relevantCandidates.map((candidate) => candidate.postId),
          bearerToken,
        });
      } catch {
        throw new SemanticSearchError(
          "Posts Service verification is unavailable",
          "POSTS_SERVICE_UNAVAILABLE",
        );
      }

      if (
        !verification ||
        !Array.isArray(verification.posts)
      ) {
        throw new SemanticSearchError(
          "Posts Service returned invalid verification results",
          "POSTS_SERVICE_UNAVAILABLE",
        );
      }

      const requestedPostIds = new Set(
        relevantCandidates.map((candidate) => candidate.postId),
      );
      const verifiedPostIds = new Set();

      for (const post of verification.posts) {
        if (
          !post ||
          typeof post !== "object" ||
          Array.isArray(post) ||
          typeof post.id !== "string" ||
          !requestedPostIds.has(post.id) ||
          verifiedPostIds.has(post.id) ||
          post.isDeleted !== false ||
          typeof post.title !== "string" ||
          typeof post.description !== "string" ||
          !SUPPORTED_POST_CATEGORIES.includes(post.category)
        ) {
          throw new SemanticSearchError(
            "Posts Service returned invalid verification results",
            "POSTS_SERVICE_UNAVAILABLE",
          );
        }

        verifiedPostIds.add(post.id);
      }

      const verifiedPosts = new Map(
        verification.posts.map((post) => [post.id, post]),
      );

      const results = [];

      for (const candidate of relevantCandidates) {
        if (results.length >= limit) break;

        const post = verifiedPosts.get(candidate.postId);
        if (
          !post ||
          post.isDeleted !== false ||
          post.category !== candidate.category ||
          (category && post.category !== category) ||
          typeof post.title !== "string" ||
          !post.title.trim() ||
          typeof post.description !== "string"
        ) {
          continue;
        }

        let indexedRecord;
        try {
          indexedRecord = await repository.getPostEmbedding(
            pool,
            candidate.postId,
          );
        } catch {
          throw new SemanticSearchError(
            "Semantic search database is unavailable",
            "SEARCH_DATABASE_ERROR",
          );
        }

        if (
          !indexedRecord ||
          indexedRecord.isActive !== true ||
          indexedRecord.model !== embeddingModel ||
          indexedRecord.version !== embeddingVersion ||
          indexedRecord.contentHash !== createContentHash(
            post.title,
            post.description,
          )
        ) {
          continue;
        }

        results.push({
          id: post.id,
          title: post.title,
          description: post.description,
          category: post.category,
          imageUrl: post.imageUrl ?? null,
          location: post.location ?? null,
          createdAt: post.createdAt ?? null,
          updatedAt: post.updatedAt ?? null,
          similarity: candidate.similarity,
        });
      }

      return {
        results,
        metrics: {
          latencyMs: Date.now() - startedAt,
          embeddingLatencyMs: embeddingResult.latencyMs ?? null,
          inputTokens: embeddingResult.tokenCount ?? null,
        },
      };
    },
  });
}
