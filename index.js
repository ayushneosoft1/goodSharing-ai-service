import "dotenv/config";

import { ApolloServer } from "@apollo/server";
import { expressMiddleware } from "@as-integrations/express5";
import express from "express";
import jwt from "jsonwebtoken";
import { GraphQLError } from "graphql";
import { improvePostContent as improveWithAI } from "./aiService.js";

const typeDefs = `#graphql
  enum ContentLanguage {
    ENGLISH
    HINDI
  }

  input ImprovePostContentInput {
    title: String!
    description: String!
    language: ContentLanguage!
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

  type Query {
    health: String!
  }

  type Mutation {
    improvePostContent(
      input: ImprovePostContentInput!
    ): ImprovePostContentResult!
  }
`;

const resolvers = {
  Query: {
    health: () => "GoodSharing AI Service is healthy",
  },

  Mutation: {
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

async function startServer() {
  try {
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
          // Case 1: Request comes from API Gateway
          const xUser = req.headers["x-user"];

          if (xUser) {
            try {
              const user = JSON.parse(xUser);

              if (
                user &&
                typeof user === "object" &&
                !Array.isArray(user)
              ) {
                return { user };
              }

              return { user: null };
            } catch {
              return { user: null };
            }
          }

          // Case 2: Direct request with JWT
          const authHeader = req.headers.authorization;

          if (!authHeader) {
            return { user: null };
          }

          try {
            const token = authHeader.startsWith("Bearer ")
              ? authHeader.substring(7)
              : authHeader;

            const user = jwt.verify(token, process.env.JWT_SECRET);

            return { user };
          } catch {
            return { user: null };
          }
        },
      }),
    );

    const port = Number(process.env.PORT) || 4004;

    app.listen(port, "0.0.0.0", () => {
      console.log(`AI Service running on port ${port}`);
      console.log(`GraphQL endpoint: http://localhost:${port}/graphql`);
      console.log(`Health endpoint: http://localhost:${port}/health`);
    });
  } catch (error) {
    console.error("Failed to start AI Service:", error);
    process.exit(1);
  }
}

startServer();
