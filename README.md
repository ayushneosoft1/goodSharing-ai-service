# GoodSharing AI Service

**Task:** GS-AI-001 — AI Service Foundation & AI-Powered Post Writing Assistant

A dedicated Node.js microservice that improves GoodSharing post titles and descriptions with Google Gemini. It exposes an authenticated Apollo GraphQL API and returns structured content plus provider usage metrics.

## Features

- Node.js 22, JavaScript ES modules, Express 5, Apollo Server 5 and GraphQL.
- Google Gemini integration through the official `@google/genai` SDK.
- English and Hindi post improvement.
- Structured JSON output: `improvedTitle` and `improvedDescription`.
- Prompt constraints to preserve meaning and avoid adding unsupported facts.
- API Gateway user-context and direct JWT authentication.
- Input validation, safe provider errors and a 30-second request timeout.
- Latency, token usage and estimated API cost metrics.
- Docker image, non-root runtime user and `/health` check.
- Automated tests with Node.js built-in test runner.

## Architecture and files

```text
goodSharing-ai-service/
├── .dockerignore
├── .env.example
├── .gitignore
├── Dockerfile
├── README.md
├── aiService.js
├── index.js
├── package.json
├── package-lock.json
└── tests/
    └── aiService.test.js
```

- `index.js`: Apollo schema/resolvers, authentication, validation, HTTP and health endpoints.
- `aiService.js`: Gemini SDK call, prompt, structured-output validation, timeout/error handling and usage/cost metrics.
- `tests/aiService.test.js`: mocked-provider tests.
- `Dockerfile`: production dependency install, non-root runtime and Docker health check.

## Provider selection

The service uses **Google Gemini** and Google's official JavaScript SDK, `@google/genai`. This integration supports structured JSON output and exposes token usage metadata. The configured model is `gemini-3.5-flash-lite`, selected through `GEMINI_MODEL`.

The prompt asks Gemini to improve clarity, readability, grammar and engagement in the requested language while preserving the original intent. It explicitly prohibits inventing facts, names, numbers, events or claims. The response is requested in a JSON schema containing `improvedTitle` and `improvedDescription`, then validated by the service before being returned.

No LangChain or other orchestration framework is used.

## Prerequisites and setup

Requirements: Node.js 22+, npm, a Gemini API key, and a shared JWT secret for direct JWT authentication. Docker is optional.

```bash
git clone https://github.com/ayushneosoft1/goodSharing-ai-service.git
cd goodSharing-ai-service
npm ci
cp .env.example .env
```

Set the values in `.env`:

```env
PORT=4004
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
JWT_SECRET=your_shared_jwt_secret
```

Start the service:

```bash
npm start
```

Endpoints:
- GraphQL: `http://localhost:4004/graphql`
- Health: `http://localhost:4004/health`



## Authentication

The `improvePostContent` mutation requires an authenticated user.

Supported authentication:
- `x-user`: JSON user context supplied by the trusted internal API Gateway.
- `Authorization: Bearer <JWT>`: JWT verified using `JWT_SECRET`.

Security: Trust `x-user` only from a trusted gateway or internal service. Never accept it directly from public clients.

## GraphQL API

Endpoint: `POST /graphql`

### Health query

```graphql
query {
  health
}
```

### Improve an English post

```graphql
mutation {
  improvePostContent(input: {
    title: "Need help"
    description: "I lost my wallet near the bus stop yesterday. Please contact me if anyone finds it."
    language: ENGLISH
  }) {
    improvedTitle
    improvedDescription
    metrics {
      latencyMs
      inputTokens
      outputTokens
      thoughtsTokenCount
      totalTokens
      estimatedCostUsd
    }
  }
}
```

### Improve a Hindi post

```graphql
mutation {
  improvePostContent(input: {
    title: "मदद चाहिए"
    description: "कल बस स्टॉप के पास मेरा वॉलेट खो गया। अगर किसी को मिले तो कृपया मुझसे संपर्क करें।"
    language: HINDI
  }) {
    improvedTitle
    improvedDescription
    metrics {
      latencyMs
      inputTokens
      outputTokens
      thoughtsTokenCount
      totalTokens
      estimatedCostUsd
    }
  }
}
```

### cURL example

```bash
curl -X POST http://localhost:4004/graphql \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  --data '{"query":"query { health }"}'
```

## Validation and errors

- Title: required, non-empty after trimming, maximum 200 characters.
- Description: required, non-empty after trimming, maximum 5,000 characters.
- Language: `ENGLISH` or `HINDI`.

Authentication and validation errors use `UNAUTHENTICATED` and `BAD_USER_INPUT`.
Provider failures are returned as safe GraphQL errors, including quota and timeout errors.

## Usage metrics

The mutation returns the following provider usage metrics:

- `latencyMs`: request processing time in milliseconds.
- `inputTokens`: prompt tokens reported by the provider.
- `outputTokens`: generated candidate tokens.
- `thoughtsTokenCount`: provider-reported thinking tokens, when available.
- `totalTokens`: total tokens reported by the provider.
- `estimatedCostUsd`: estimated API cost in USD; `null` when pricing or usage data is unavailable.

## Timeout and retries

- Provider request timeout: 30 seconds.
- SDK retry attempts: 1.
- Invalid provider JSON and empty generated fields are rejected.

## Provider and pricing

Provider: Google Gemini API.
SDK: Official `@google/genai` JavaScript SDK.
Model: `gemini-3.5-flash-lite`.

The service estimates cost using Standard paid-tier reference rates:

- Input: USD 0.30 per 1 million tokens.
- Output: USD 2.50 per 1 million tokens.
- Thinking tokens are included in output-token pricing.

Estimated cost = (input tokens × input rate + billable output tokens × output rate) / 1,000,000.
Billable output tokens are calculated as total tokens minus input tokens.

**Important:** This is an estimate, not an invoice or actual billing amount. Free-tier usage may have different pricing, including no charge. Actual cost can vary by billing tier, region, and current provider pricing. Unknown models or invalid usage metadata return `null`.

## Docker

Build the image:

```bash
docker build -t goodsharing-ai-service:1.0.0 .
```

Run the container:

```bash
docker run -d --name goodsharing-ai-service -p 4004:4004 --env-file .env goodsharing-ai-service:1.0.0
```

The image runs as a non-root user and includes a Docker health check against `/health`.

## Tests

Run the automated test suite:

```bash
npm test
```

The test suite covers English and Hindi prompts, provider response validation, empty output, quota and timeout errors, missing usage metadata, and unknown model pricing.

## Scope and limitations

- Improves post title and description only.
- Supports English and Hindi.
- Preserves the original meaning and must not invent facts.
- Does not publish posts automatically.
- No RAG, AI agents, vector database, or LangChain.
- No mobile application integration is included in this task.

The calling application remains responsible for reviewing and publishing improved content.

## Repository

GitHub: https://github.com/ayushneosoft1/goodSharing-ai-service
Working branch: `feature/GS-AI-001-ai-post-assistant`

