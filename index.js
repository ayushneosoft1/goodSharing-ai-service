import "dotenv/config";

import { ApolloServer } from "@apollo/server";
import { expressMiddleware } from "@as-integrations/express5";
import express from "express";
import jwt from "jsonwebtoken";
import { pathToFileURL } from "node:url";
import { GraphQLError } from "graphql";
import { improvePostContent as improveWithAI, suggestPostCategory as suggestCategoryWithAI, moderatePostContent as moderateWithAI } from "./aiService.js";
import { createDatabasePool } from "./db/pool.js";
import { createPostsInternalClient } from "./services/postsInternalClient.js";
import { createSemanticSearchService } from "./services/semanticSearchService.js";

const typeDefs = `#graphql
  enum ContentLanguage {
    ENGLISH
    HINDI
  }

  enum PostCategory {
    BOOK
    CLOTH
    ELECTRONIC
    TOYS
  }

  enum CategorySuggestionStatus {
    SUGGESTED
    NO_SUGGESTION
  }

  enum ModerationRecommendation {
    ALLOW
    REVIEW
    FLAG
  }

  enum ModerationViolationCategory {
    SPAM_OR_SCAM
    HARASSMENT_OR_HATE
    SEXUAL_CONTENT
    DANGEROUS_OR_PROHIBITED_ACTIVITY
  }

  input SuggestPostCategoryInput {
    title: String!
    description: String!
  }

  type SuggestPostCategoryResult {
    category: PostCategory
    status: CategorySuggestionStatus!
    reason: String!
    metrics: AIUsageMetrics!
  }

  input ImprovePostContentInput {
    title: String!
    description: String!
    language: ContentLanguage!
  }

  input ModeratePostContentInput {
    title: String!
    description: String!
  }

  type AIUsageMetrics {
    latencyMs: Int!
    inputTokens: Int
    outputTokens: Int
    thoughtsTokenCount: Int
    totalTokens: Int
    estimatedCostUsd: Float
  }

  type ImprovePostContentResult {
    improvedTitle: String!
    improvedDescription: String!
    metrics: AIUsageMetrics!
  }

  type ModeratePostContentResult {
    recommendation: ModerationRecommendation!
    categories: [ModerationViolationCategory!]!
    explanation: String!
    metrics: AIUsageMetrics!
  }

  type SemanticSearchPost {
    id: ID!
    title: String!
    description: String!
    category: PostCategory!
    imageUrl: String
    location: String
    createdAt: String
    updatedAt: String
    similarity: Float!
  }

  type SemanticSearchMetrics {
    latencyMs: Int!
    embeddingLatencyMs: Int
    inputTokens: Int
  }

  type SemanticSearchResponse {
    results: [SemanticSearchPost!]!
    metrics: SemanticSearchMetrics!
  }

  type Query {
    health: String!
    searchPosts(
      query: String!
      category: PostCategory
      limit: Int = 10
    ): SemanticSearchResponse!
  }

  type Mutation {
    improvePostContent(
      input: ImprovePostContentInput!
    ): ImprovePostContentResult!

    suggestPostCategory(
      input: SuggestPostCategoryInput!
    ): SuggestPostCategoryResult!

    moderatePostContent(
      input: ModeratePostContentInput!
    ): ModeratePostContentResult!
  }
`;

const resolvers = {
  Query: {
    health: () => "GoodSharing AI Service is healthy",

    searchPosts: async (_, args, context) => {
      if (!context?.user) {
        throw new GraphQLError("Unauthorized", {
          extensions: { code: "UNAUTHENTICATED" },
        });
      }

      if (!context.semanticSearchService) {
        throw new GraphQLError("Semantic search is unavailable", {
          extensions: { code: "SEARCH_SERVICE_UNAVAILABLE" },
        });
      }

      try {
        return await context.semanticSearchService.searchPosts({
          ...args,
          bearerToken: context.bearerToken,
        });
      } catch (error) {
        const code = [
          "BAD_USER_INPUT",
          "UNAUTHENTICATED",
          "EMBEDDING_INVALID_RESPONSE",
          "EMBEDDING_PROVIDER_ERROR",
          "SEARCH_DATABASE_ERROR",
          "POSTS_SERVICE_UNAVAILABLE",
        ].includes(error.code)
          ? error.code
          : "SEARCH_SERVICE_ERROR";

        throw new GraphQLError(
          code === "SEARCH_SERVICE_ERROR"
            ? "Semantic search request failed"
            : error.message,
          { extensions: { code } },
        );
      }
    },
  },

  Mutation: {
    suggestPostCategory: async (_, { input }, context) => {
      if (!context?.user) {
        throw new GraphQLError("Unauthorized", {
          extensions: { code: "UNAUTHENTICATED" },
        });
      }

      const title = input.title.trim();
      const description = input.description.trim();

      if (!title) {
        throw new GraphQLError("Post title cannot be empty", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      if (!description) {
        throw new GraphQLError("Post description cannot be empty", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      if (title.length > 200) {
        throw new GraphQLError("Post title cannot exceed 200 characters", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      if (description.length > 5000) {
        throw new GraphQLError("Post description cannot exceed 5000 characters", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      try {
        return await suggestCategoryWithAI({ title, description });
      } catch (error) {
        const message = error.message || "AI provider request failed";
        const code = message.includes("invalid category response")
          ? "AI_INVALID_RESPONSE"
          : message.includes("quota")
            ? "AI_QUOTA_EXCEEDED"
            : message.includes("timed out")
              ? "AI_PROVIDER_TIMEOUT"
              : "AI_PROVIDER_ERROR";

        throw new GraphQLError(message, { extensions: { code } });
      }
    },

    moderatePostContent: async (_, { input }, context) => {
      if (!context?.user) {
        throw new GraphQLError("Unauthorized", {
          extensions: { code: "UNAUTHENTICATED" },
        });
      }

      const title = input.title.trim();
      const description = input.description.trim();

      if (!title) {
        throw new GraphQLError("Post title cannot be empty", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      if (!description) {
        throw new GraphQLError("Post description cannot be empty", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      if (title.length > 200) {
        throw new GraphQLError("Post title cannot exceed 200 characters", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      if (description.length > 5000) {
        throw new GraphQLError("Post description cannot exceed 5000 characters", {
          extensions: { code: "BAD_USER_INPUT" },
        });
      }

      try {
        return await (context.moderatePostContent ?? moderateWithAI)({ title, description });
      } catch (error) {
        const message = error.message || "AI provider request failed";
        const code = message.includes("invalid moderation response")
          ? "AI_INVALID_RESPONSE"
          : message.includes("could not safely evaluate")
            ? "AI_SAFETY_REFUSAL"
            : message.includes("quota")
              ? "AI_QUOTA_EXCEEDED"
              : message.includes("timed out")
                ? "AI_PROVIDER_TIMEOUT"
                : "AI_PROVIDER_ERROR";

        throw new GraphQLError(message, { extensions: { code } });
      }
    },

    improvePostContent: async (_, { input }, context) => {
      if (!context?.user) {
        throw new GraphQLError("Unauthorized", { extensions: { code: "UNAUTHENTICATED" } });
      }

      const title = input.title.trim();
      const description = input.description.trim();

      if (!title) {
        throw new GraphQLError("Post title cannot be empty", { extensions: { code: "BAD_USER_INPUT" } });
      }

      if (!description) {
        throw new GraphQLError("Post description cannot be empty", { extensions: { code: "BAD_USER_INPUT" } });
      }

      if (title.length > 200) {
        throw new GraphQLError("Post title cannot exceed 200 characters", { extensions: { code: "BAD_USER_INPUT" } });
      }

      if (description.length > 5000) {
        throw new GraphQLError("Post description cannot exceed 5000 characters", { extensions: { code: "BAD_USER_INPUT" } });
      }

      try {
        return await improveWithAI({ title, description, language: input.language });
      } catch (error) {
        const message = error.message || "AI provider request failed";
        const code = message.includes("quota")
          ? "AI_QUOTA_EXCEEDED"
          : message.includes("timed out")
            ? "AI_PROVIDER_TIMEOUT"
            : "AI_PROVIDER_ERROR";

        throw new GraphQLError(message, { extensions: { code } });
      }
    },
  },
};

const app = express();

const server = new ApolloServer({
  typeDefs,
  resolvers,
  includeStacktraceInErrorResponses: false,
});

export async function startServer({
  port = Number(process.env.PORT) || 4004,
  moderatePostContent = moderateWithAI,
  semanticSearchService,
  createPool = createDatabasePool,
} = {}) {
  let ownedPool;
  let activeSemanticSearchService = semanticSearchService;

  try {
    if (!activeSemanticSearchService) {
      ownedPool = createPool();
      const postsClient = createPostsInternalClient();

      activeSemanticSearchService = createSemanticSearchService({
        pool: ownedPool,
        postsClient,
      });
    }

    await server.start();

    app.get("/health", (req, res) => {
      res.status(200).json({
        status: "ok",
        service: "goodsharing-ai-service",
      });
    });

    app.use(
      "/graphql",
      express.json(),
      expressMiddleware(server, {
        context: async ({ req }) => {
          const authHeader = req.headers.authorization;

          if (
            typeof authHeader !== "string" ||
            !/^Bearer\s+\S+$/i.test(authHeader) ||
            !process.env.JWT_SECRET
          ) {
            return { user: null };
          }

          try {
            const token = authHeader.replace(/^Bearer\s+/i, "");
            const user = jwt.verify(token, process.env.JWT_SECRET);
            return {
              user,
              moderatePostContent,
              semanticSearchService: activeSemanticSearchService,
              bearerToken: token,
            };
          } catch {
            return { user: null };
          }
        },
      }),
    );

    const httpServer = app.listen(port, "0.0.0.0", () => {
      const actualPort = httpServer.address().port;
      console.log(`AI Service running on port ${actualPort}`);
      console.log(`GraphQL endpoint: http://localhost:${actualPort}/graphql`);
      console.log(`Health endpoint: http://localhost:${actualPort}/health`);
    });

    return {
      httpServer,
      stop: async () => {
        await new Promise((resolve, reject) => {
          httpServer.close((error) => {
            if (error) reject(error);
            else resolve();
          });
        });

        await server.stop();

        if (ownedPool) {
          await ownedPool.end();
        }
      },
    };
  } catch (error) {
    console.error("Failed to start AI Service.");

    if (ownedPool) {
      try {
        await ownedPool.end();
      } catch {
        console.error("Failed to close AI Service database pool after startup failure.");
      }
    }

    throw error;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  startServer().catch(() => {
    process.exitCode = 1;
  });
}
