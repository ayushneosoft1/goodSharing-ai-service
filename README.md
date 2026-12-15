# GoodSharing AI Service

**Tasks:**
- GS-AI-001 — AI Service Foundation & AI-Powered Post Writing Assistant
- GS-AI-002 — AI-Powered Post Category Suggestion

A Node.js microservice providing AI-powered post content improvement and donation category suggestions for GoodSharing. It exposes an authenticated Apollo GraphQL API and uses Google Gemini through the official JavaScript SDK.

## Features

- Node.js 22, JavaScript ES modules, Express 5, Apollo Server 5 and GraphQL.
- Google Gemini integration through the official `@google/genai` SDK.
- English and Hindi post content improvement.
- AI-powered donation category suggestion for `BOOK`, `CLOTH`, `ELECTRONIC` and `TOYS`.
- Structured JSON output with backend response validation.
- Prompt constraints to preserve meaning and avoid adding unsupported facts.
- Verified JWT authentication for both AI mutations.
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
├── evaluation/
│   ├── category-suggestion-cases.json
│   └── live-evaluation-report.md
└── tests/
    ├── aiService.test.js
    └── auth.test.js
```

- `index.js`: Apollo schema/resolvers, JWT authentication, validation, HTTP and health endpoints.
- `aiService.js`: Gemini SDK calls, prompts, structured-output validation, timeout/error handling and usage/cost metrics.
- `tests/aiService.test.js`: mocked-provider tests for AI functionality.
- `tests/auth.test.js`: authentication integration tests.
- `evaluation/category-suggestion-cases.json`: 24 representative category evaluation cases.
- `evaluation/live-evaluation-report.md`: results of the 24-case live provider evaluation, including the retry result and limitations.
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

Both `improvePostContent` and `suggestPostCategory` require an authenticated user.

Authentication uses:

- `Authorization: Bearer <JWT>`: the service verifies the token using the shared `JWT_SECRET`.
- Requests without a valid Bearer JWT are rejected with `UNAUTHENTICATED`.
- The `x-user` header is not accepted as an authentication mechanism. A client cannot authorize itself by supplying a forged user context.

Keep `JWT_SECRET` consistent with the trusted token issuer. Never expose JWTs or the secret in logs or source control.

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

### Suggest a post category

The `suggestPostCategory` mutation accepts a title and description. It returns `category`, `status`, a user-friendly `reason`, and provider usage `metrics`. Supported categories are `BOOK`, `CLOTH`, `ELECTRONIC` and `TOYS`. When the content is unclear, unrelated or ambiguous, it returns `category: null` with status `NO_SUGGESTION`, allowing the user to choose manually. Provider failures are returned as errors, not as valid no-suggestion results.


#### Example request and response

The supported categories were verified against the Posts Service database enum and GraphQL enum: `BOOK`, `CLOTH`, `ELECTRONIC`, and `TOYS`. No Posts Service schema changes are required.

```graphql
mutation SuggestPostCategory {
  suggestPostCategory(input: {
    title: "Donate a working laptop"
    description: "I want to donate my working laptop to a student."
  }) {
    category
    status
    reason
    metrics {
      latencyMs
      inputTokens
      outputTokens
      totalTokens
      estimatedCostUsd
    }
  }
}
```

Example response (illustrative):

```json
{
  "data": {
    "suggestPostCategory": {
      "category": "ELECTRONIC",
      "status": "SUGGESTED",
      "reason": "The post describes a working laptop.",
      "metrics": {
        "latencyMs": 850,
        "inputTokens": 120,
        "outputTokens": 35,
        "totalTokens": 155,
        "estimatedCostUsd": null
      }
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
- Category suggestion accepts a non-empty title (maximum 200 characters) and description (maximum 5,000 characters).
- Only `BOOK`, `CLOTH`, `ELECTRONIC` and `TOYS` are accepted as suggested categories.
- Insufficient, unrelated, ambiguous or equally relevant multiple-category content returns `NO_SUGGESTION` with a null category.
- Provider output is checked against the supported response structure and category allowlist before being returned.
- Post title and description are treated as untrusted input; instructions embedded in post content must not change the classification rules.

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

The test suite covers English and Hindi post improvement, all four supported category suggestions, ambiguous and unrelated content, prompt-injection handling, invalid provider responses, quota and timeout errors, usage metrics, and authentication checks against forged `x-user` headers for both mutations.

The offline evaluation dataset at `evaluation/category-suggestion-cases.json` contains 24 representative cases with expected categories, statuses and justifications. It can be used for manual or separate provider evaluation; automated tests use mocked provider responses.

## Scope and limitations

- Improves post titles and descriptions in English and Hindi.
- Suggests only the existing `BOOK`, `CLOTH`, `ELECTRONIC` and `TOYS` categories.
- Returns no suggestion when category selection is unclear, unrelated or ambiguous.
- Preserves original meaning during content improvement and must not invent facts.
- Does not publish posts or update post categories automatically.
- No RAG, AI agents, vector database, or LangChain.
- No mobile application integration is included in these tasks.

The calling application remains responsible for reviewing AI-improved content and confirming suggested categories.

## Repository

GitHub: https://github.com/ayushneosoft1/goodSharing-ai-service
Working branch: `feature/GS-AI-002-category-suggestion`
