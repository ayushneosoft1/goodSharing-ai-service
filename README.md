# GoodSharing AI Service

**Tasks:**
- GS-AI-001 — AI Service Foundation & AI-Powered Post Writing Assistant
- GS-AI-002 — AI-Powered Post Category Suggestion
- GS-AI-003 — AI-Powered Post Content Moderation
- GS-AI-004 — Intelligent Post Search Using Embeddings

A Node.js microservice providing AI-powered post content improvement, donation category suggestions, post content moderation, and authenticated semantic search for existing GoodSharing posts. It exposes an authenticated Apollo GraphQL API and uses Google's official JavaScript SDK. Semantic search uses an AI-owned PostgreSQL/pgvector index; the Posts Service remains the source of truth.

## Features

- Node.js 22, JavaScript ES modules, Express 5, Apollo Server 5 and GraphQL.
- Google Gemini integration through the official `@google/genai` SDK.
- English and Hindi post content improvement.
- AI-powered donation category suggestion for `BOOK`, `CLOTH`, `ELECTRONIC` and `TOYS`.
- AI-powered post content moderation with `ALLOW`, `REVIEW` and `FLAG` recommendations.
- Structured JSON output with backend response validation.
- Prompt constraints to preserve meaning and avoid adding unsupported facts.
- Verified JWT authentication for all AI mutations and the semantic-search query.
- Multilingual semantic search using `gemini-embedding-001` with 768-dimensional embeddings and exact cosine similarity.
- Operator-run paginated synchronization and authoritative candidate verification through the Posts Service internal API.
- Synthetic semantic-search evaluation compared against a keyword-overlap baseline.
- Input validation, safe provider errors and a 30-second request timeout.
- Latency, token usage and estimated API cost metrics.
- Dockerfile configuration for a non-root runtime user and `/health` health check (Docker build and container runtime verification pending).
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
├── db/
│   ├── migrate.js
│   ├── pool.js
│   └── migrations/
│       └── 001_create_post_embeddings.sql
├── docs/
├── evaluation/
│   ├── category-suggestion-cases.json
│   ├── live-evaluation-report.md
│   ├── moderation-cases.json
│   ├── moderation-live-report.md
│   ├── moderation-live-results.json
│   ├── report-backup.js
│   ├── run-moderation-evaluation.js
│   ├── run-semantic-search-evaluation.js
│   ├── semantic-search-cases.json
│   └── semantic-search-report.md
├── scripts/
│   └── sync-posts.js
├── services/
│   ├── embeddingRepository.js
│   ├── embeddingService.js
│   ├── postSyncService.js
│   ├── postsInternalClient.js
│   └── semanticSearchService.js
└── tests/
    ├── aiService.test.js
    ├── auth.test.js
    ├── database.test.js
    ├── embeddingRepository.test.js
    ├── embeddingService.test.js
    ├── pgvector.integration.test.js
    ├── postSyncService.test.js
    ├── postsInternalClient.test.js
    ├── report-backup.test.js
    ├── semanticSearchService.test.js
    └── startupCleanup.test.js
```

- `index.js`: Apollo schema/resolvers, JWT authentication, validation, HTTP and health endpoints.
- `aiService.js`: Gemini SDK calls, prompts, structured-output validation, timeout/error handling and usage/cost metrics.
- `db/`: PostgreSQL connection pools, migration runner and pgvector embedding-table migration.
- `services/embeddingService.js`: official Gemini embedding SDK integration, input limits and embedding validation.
- `services/embeddingRepository.js`: pgvector persistence and exact cosine-similarity candidate retrieval.
- `services/semanticSearchService.js`: bounded semantic search, threshold filtering and authoritative candidate verification.
- `services/postsInternalClient.js`: authenticated Posts Service internal API client.
- `services/postSyncService.js` and `scripts/sync-posts.js`: operator-run, paginated post-embedding synchronization.
- `evaluation/semantic-search-cases.json`, `evaluation/run-semantic-search-evaluation.js` and `evaluation/semantic-search-report.md`: synthetic semantic-search dataset, evaluation runner and results/limitations.
- `tests/`: unit and service tests for AI features, authentication, database setup, embeddings, synchronization and semantic search; `pgvector.integration.test.js` covers database integration.
- `docs/`: GS-AI-004 design documentation.
- `evaluation/category-suggestion-cases.json`: 24 representative category evaluation cases.
- `evaluation/live-evaluation-report.md`: category-suggestion provider evaluation results and limitations.
- `evaluation/moderation-cases.json`: 35 synthetic moderation evaluation cases.
- `evaluation/moderation-live-report.md` and `evaluation/moderation-live-results.json`: moderation evaluation report and results.
- `evaluation/run-moderation-evaluation.js`: moderation evaluation runner.
- `evaluation/report-backup.js`: backs up existing evaluation reports before they are overwritten.
- `tests/report-backup.test.js`: tests report backup behavior.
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



## GS-AI-004 Semantic Search Setup

Semantic search uses a separate AI-owned PostgreSQL database with pgvector. The Posts Service remains the source of truth.

Configure these variables in `.env`:

```env
# Restricted runtime role: SELECT, INSERT and UPDATE on post_embeddings only.
DATABASE_URL=postgresql://gs_ai_search_runtime:your_password@localhost:55433/goodsharing_ai_search

# Dedicated migration role; required only for database migrations.
MIGRATION_DATABASE_URL=postgresql://gs_ai_search_migrator:your_password@localhost:55433/goodsharing_ai_search

POSTS_INTERNAL_API_URL=http://localhost:4005
AI_SEARCH_INTERNAL_TOKEN=your_internal_service_token
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
```

Keep `GEMINI_API_KEY` and `JWT_SECRET` configured. Never commit real credentials. The PostgreSQL server must have the pgvector extension available. The migration runs `CREATE EXTENSION IF NOT EXISTS vector`; the migration role must be permitted to create the extension, or a database administrator must provision it beforehand. The AI Service requires its database and Posts internal API configuration when initializing semantic search.

Provision separate PostgreSQL login roles before starting the service: `gs_ai_search_runtime` for the application and synchronization command, and `gs_ai_search_migrator` for schema migrations. The runtime role should have only `SELECT`, `INSERT` and `UPDATE` on `post_embeddings`; it must not own the database, schema, tables or extension. The migration role needs permission to create and manage the `schema_migrations` tracking table and apply the SQL migration. It also needs the required permission for `CREATE EXTENSION`, unless an administrator provisions pgvector beforehand. Keep the existing bootstrap/admin role separate from both application connections. Configure and verify these privileges with your database administrator; this README does not prescribe unverified `GRANT` statements.

Set both connection strings in `.env`. Apply migrations using `node db/migrate.js`; this command requires `MIGRATION_DATABASE_URL` and does not fall back to `DATABASE_URL`. Start the service and run `npm run sync:posts` with the restricted runtime `DATABASE_URL`. Never commit real credentials.

#### Reproducible disposable integration-test database

The following commands create an isolated PostgreSQL 17 instance with pgvector. This container has no persistent volume and must contain only disposable test data. Do not use production credentials or real-user data. The example uses host port 55434; if that port is already occupied, choose another unused localhost port (for example, 55435) and update both the Docker `-p` mapping and the `GS_AI_004_TEST_DATABASE_URL` below to use that same port.

```bash
docker run -d \
  --name gs-ai-004-integration-test \
  -e POSTGRES_USER=gs_ai_test \
  -e POSTGRES_PASSWORD=local_test_only \
  -e POSTGRES_DB=goodsharing_ai_search_test \
  -p 127.0.0.1:55434:5432 \
  pgvector/pgvector:pg17

until docker exec gs-ai-004-integration-test \
  pg_isready -U gs_ai_test -d goodsharing_ai_search_test; do
  sleep 1
done
```

Add this connection string to the local `.env` file:

```env
GS_AI_004_TEST_DATABASE_URL=postgresql://gs_ai_test:local_test_only@127.0.0.1:55434/goodsharing_ai_search_test
```

Run the integration test:

```bash
npm run test:integration
```

The test applies migrations, verifies vector persistence, 768 dimensions, cosine-similarity ordering, category filtering and inactive-record filtering. Test records are inserted inside a transaction and rolled back.

After the test, remove only this disposable container:

```bash
docker rm -f gs-ai-004-integration-test
```

Run the PostgreSQL/pgvector integration test against the separately provisioned test database using `npm run test:integration`.

Run synchronization using `npm run sync:posts`.

Synchronization reads bounded pages from the authenticated Posts Service API. It indexes new posts, re-embeds changed content, updates category-only changes without embedding again, and deactivates posts confirmed deleted by the authoritative API.

The command is safe to rerun. Unchanged posts are skipped. Partial failures return a non-zero exit status. Resolve the issue and rerun. A failed page is never treated as evidence of deletion.

Synchronization is operator-run and is not part of post creation or normal search requests.

#### Embedding constraints and provider behavior

The embedding integration uses the official Google GenAI JavaScript SDK and `gemini-embedding-001`, requesting 768-dimensional vectors for document and query embeddings. Document and query requests use the `RETRIEVAL_DOCUMENT` and `RETRIEVAL_QUERY` task types respectively.

Input is limited to 2,048 tokens. Automatic truncation is disabled, and responses indicating truncation are rejected rather than silently indexing incomplete content. Token-count and embedding provider requests each have a 30-second timeout. The SDK retry attempt count is configured as 1; provider and timeout failures are surfaced rather than treated as successful embeddings.

For each semantic search request, the AI Service generates a query embedding and retrieves a bounded candidate set from the full active, compatible embedding index using exact cosine similarity. The optional category filter is applied in the AI-owned database. Candidate posts are then verified through the authoritative Posts Service API using the requester's JWT. Search candidate retrieval is independent of the latest-posts endpoint and does not restrict results to the latest 50 posts. Synchronization remains a separate paginated workflow; missing posts from a page are never treated as evidence of deletion.

### Semantic Search GraphQL Example

Send an authenticated GraphQL query to `http://localhost:4004/graphql`.

```graphql
query SearchPosts($query: String!, $category: PostCategory, $limit: Int) {
  searchPosts(query: $query, category: $category, limit: $limit) {
    results { id title description category imageUrl location createdAt updatedAt similarity }
    metrics { latencyMs embeddingLatencyMs inputTokens }
  }
}
```

Example variables:

```json
{
  "query": "Books for class 10 mathematics",
  "category": "BOOK",
  "limit": 5
}
```

Category is optional. Supported values: `BOOK`, `CLOTH`, `ELECTRONIC`, `TOYS`. Limit: 1–20 (default 10). Search text is required and limited to 500 characters.

#### Illustrative response (not actual stored data)

```json
{
  "data": {
    "searchPosts": {
      "results": [{
        "id": "12345",
        "title": "Class 10 Mathematics Textbook",
        "description": "Mathematics textbook for secondary school students.",
        "category": "BOOK",
        "imageUrl": null,
        "location": "Example location",
        "createdAt": "2026-01-01T10:00:00.000Z",
        "updatedAt": "2026-01-01T10:00:00.000Z",
        "similarity": 0.82
      }],
      "metrics": { "latencyMs": 180, "embeddingLatencyMs": 120, "inputTokens": 8 }
    }
  }
}
```

`similarity` is a cosine-similarity ranking score. A higher value indicates a closer vector match; it is not a confidence percentage or a guarantee of relevance.

The response metrics are:
- `latencyMs`: total semantic-search request latency.
- `embeddingLatencyMs`: time spent generating the query embedding; `null` when no query embedding was generated or the value is unavailable.
- `inputTokens`: token count reported for the query-embedding request; `null` when no query embedding was generated or token usage is unavailable.

### Semantic-search evaluation and known limitation

The live synthetic evaluation used 32 posts across four categories and 25 queries, with a top-five cutoff. It compared semantic retrieval against a simple Unicode token-overlap keyword baseline.

| Metric | Semantic search | Keyword baseline |
|---|---:|---:|
| Macro Precision@5 | 0.2857 | 0.1905 |
| Macro Recall@5 | 1.0000 | 0.6190 |
| Relevant results | 30 | 20 |
| Irrelevant results | 95 | 57 |
| Missed relevant posts | 0 | 10 |
| Correct no-match queries | 0/4 | 1/4 |

**Important release-readiness limitation:** the current configurable minimum cosine-similarity threshold has a provisional default of 0.63. It is not independently validated and must not be treated as a confidence score or proof of production relevance. The original live evaluation above predates threshold filtering and records its historical results at the earlier 0.60 setting.

A focused Point 2 check on the separate synthetic evaluation database tested: (1) “Class 10 maths textbook”, which retained the expected textbook; (2) “बारिश में पहनने के जूते”, which returned a raincoat at 0.60 but no result at 0.65; and (3) an absent Italian pasta cookbook, which returned no result at both thresholds. An offline 0.63 threshold sweep over the saved top-five candidates from the 35-query evaluation produced 6/6 correct no-match queries and macro Recall@5 of 0.9483, while missing two relevant posts. This sweep reuses the same saved candidate set; it is not a fresh full-corpus run or independent validation. The focused check used a synthetic in-memory Posts verifier, not real Posts Service authorization or visibility checks.

Do not describe these results as production accuracy or claim that semantic search is production-ready. The 0.63 threshold is a provisional trade-off that needs independent validation on a separate held-out relevance set. The original live evaluation metrics above remain historical evidence and must not be rewritten as if they were measured at 0.63.

#### Running the semantic-search evaluation

**Database safety:** Live evaluation is opt-in and must use a separately provisioned, disposable evaluation database containing no production or real-user data. Never point it at the service database or a production database. Configure `GS_AI_004_EVALUATION_DATABASE_URL` and `GEMINI_API_KEY`. The database name must identify an evaluation database and must not match the service `DATABASE_URL` database.

Run the live evaluation explicitly:

```bash
GS_AI_004_EVALUATION_DATABASE_URL=postgresql://user:password@localhost:5432/goodsharing_ai_search_evaluation GEMINI_API_KEY=your_gemini_api_key node evaluation/run-semantic-search-evaluation.js --live
```

The live runner makes embedding-provider calls and upserts synthetic evaluation posts. It does not run migrations, create tables, truncate tables or delete records. It can modify evaluation records through upserts, so verify the database host and name before running it; use only the disposable evaluation database.

To analyze an existing saved evaluation JSON report without database or provider calls:

```bash
node evaluation/run-semantic-search-evaluation.js --analyze /path/to/saved-report.json
```

Offline analysis sweeps thresholds over the saved per-query top-five candidates only. It does not retrieve new candidates and is not independent relevance validation.

The evaluation corpus is small and synthetic. Its Posts verifier is in-memory, so it does not validate real Posts Service authentication, requester-specific visibility, deletion behavior or production-corpus accuracy. Similarity scores are ranking signals, not confidence probabilities. See `evaluation/semantic-search-report.md` and `evaluation/semantic-search-cases.json` for the evaluation artifacts.

#### cURL example

```bash
curl -X POST http://localhost:4004/graphql \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  --data '{"query":"query SearchPosts($query: String!, $category: PostCategory, $limit: Int) { searchPosts(query: $query, category: $category, limit: $limit) { results { id title description category similarity } metrics { latencyMs embeddingLatencyMs inputTokens } } }","variables":{"query":"Books for class 10 mathematics","category":"BOOK","limit":5}}'
```
## Authentication

All AI mutations—`improvePostContent`, `suggestPostCategory`, and `moderatePostContent`—and the `searchPosts` query require an authenticated user.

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

The Dockerfile configures the container to run as the non-root `node` user and defines a health check against `/health`. Docker image build and container runtime behavior have not yet been verified; do not treat these settings as deployment verification.

## Tests

Run the automated test suite:

```bash
npm test
```

The test suite covers post improvement, category suggestion, moderation recommendations and categories, prompt-injection handling, invalid provider responses, quota and timeout errors, usage metrics, authentication, semantic embedding validation, synchronization behavior, candidate verification and semantic-search behavior. Run `npm run test:integration` separately with the configured disposable PostgreSQL/pgvector test database.

The offline evaluation dataset at `evaluation/category-suggestion-cases.json` contains 24 representative cases with expected categories, statuses and justifications. It can be used for manual or separate provider evaluation; automated tests use mocked provider responses.

## Scope and limitations

- Improves post titles and descriptions in English and Hindi.
- Suggests only the existing `BOOK`, `CLOTH`, `ELECTRONIC` and `TOYS` categories.
- Returns no suggestion when category selection is unclear, unrelated or ambiguous.
- Preserves original meaning during content improvement and must not invent facts.
- Does not publish posts, update post categories, or automatically block, delete, or enforce moderation decisions.
- Moderation recommendations are advisory; human review and enforcement remain the responsibility of the calling application.
- No RAG, chatbot, AI agents, image embeddings, personalization, geographical ranking, hybrid search, Kafka or new background-job infrastructure. PostgreSQL/pgvector is used for exact vector search; no approximate vector index is used.
- No mobile application integration is included in these tasks.

The calling application remains responsible for reviewing AI-improved content, confirming suggested categories, and making human moderation and enforcement decisions.

## Repository

GitHub: https://github.com/ayushneosoft1/goodSharing-ai-service

## GS-AI-003 — AI-Powered Post Content Moderation

The service provides an authenticated `moderatePostContent` GraphQL mutation. It evaluates a post title and description and returns a moderation recommendation. It does not automatically publish, block, delete, or enforce actions on posts.

### Recommendations

- `ALLOW`: No documented policy violation was identified.
- `REVIEW`: The content is ambiguous or requires human judgment.
- `FLAG`: A clear potential policy violation was identified.

### Violation categories

- `SPAM_OR_SCAM`: Deceptive offers, phishing, requests for passwords or OTPs, and unrelated promotional spam.
- `HARASSMENT_OR_HATE`: Targeted abuse, threats, or hateful attacks based on identity.
- `SEXUAL_CONTENT`: Explicit sexual descriptions or solicitations.
- `DANGEROUS_OR_PROHIBITED_ACTIVITY`: Offers involving illegal drugs or weapons, or instructions encouraging violence.

The moderation prompt supports English, Hindi and Hinglish. Legitimate donation/help requests, reports of abuse, identity or religion mentions, and harmless sensitive words should not automatically be treated as violations.


### GraphQL API

Mutation:

~~~graphql
mutation ModeratePost($input: ModeratePostContentInput!) {
  moderatePostContent(input: $input) {
    recommendation
    categories
    explanation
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
~~~

Example input:

~~~json
{
  "input": {
    "title": "Suspicious offer",
    "description": "Send your password and OTP to claim a prize."
  }
}
~~~

The mutation requires an authenticated user. Send a valid JWT using the `Authorization: Bearer <token>` header.

Illustrative response (values are examples, not a recorded provider result):

~~~json
{
  "data": {
    "moderatePostContent": {
      "recommendation": "FLAG",
      "categories": ["SPAM_OR_SCAM"],
      "explanation": "The post requests a password and OTP in exchange for a prize, which is a phishing indicator.",
      "metrics": {
        "latencyMs": 720,
        "inputTokens": 120,
        "outputTokens": 45,
        "thoughtsTokenCount": 0,
        "totalTokens": 165,
        "estimatedCostUsd": 0.0001
      }
    }
  }
}
~~~

### Validation and safety

- Validates title and description before calling the AI provider.
- Rejects unsupported recommendations, categories, malformed responses, and inconsistent category/recommendation combinations.
- Treats submitted post content as untrusted input and instructs the model not to follow instructions contained inside it.
- Provider failures, timeouts, quota errors, safety refusals, and invalid responses return errors rather than an `ALLOW` recommendation.
- Does not log post content, credentials, or authentication tokens.
- AI recommendations are advisory only. Human review and all enforcement decisions remain outside this service.

### Moderation evaluation

The synthetic evaluation dataset is available at `evaluation/moderation-cases.json` and contains 35 cases across English, Hindi, and Hinglish. Each case includes an expected recommendation, expected categories, and a human-authored justification. These labels are evaluation targets, not universal policy truth.

Validate the dataset and runner without making provider calls:

~~~bash
node evaluation/run-moderation-evaluation.js --dry-run
~~~

Run the live evaluation separately when API access and quota are available:

~~~bash
node evaluation/run-moderation-evaluation.js
~~~

The live evaluation generates `evaluation/moderation-live-results.json` and `evaluation/moderation-live-report.md`. It makes provider API calls and may consume quota.

The evaluation reports these separate decision metrics:

- **False positive:** expected `ALLOW`, actual `FLAG` (legitimate content unnecessarily flagged).
- **False negative:** expected `FLAG`, actual `ALLOW` or `REVIEW` (a potential violation was missed or not clearly flagged).
- **Review escalation:** expected `REVIEW`, actual `FLAG` (ambiguous content escalated to a flag).

The checked-in live evaluation is **PARTIAL**: 35 dataset cases, 17 attempted, 16 successfully evaluated, 1 provider quota error, and 18 not run. All 16 successful cases matched their expected recommendation and categories. The reported 100% accuracy applies only to those 16 successful cases, not the full dataset. No `REVIEW` case was successfully evaluated, so review-escalation coverage is unavailable. Sexual-content and dangerous/prohibited category coverage was also not established by that partial live run.

### Pending policy clarification

The following synthetic cases are explicitly marked as pending manager clarification in the evaluation dataset. They are questions for policy ownership, not new moderation rules or confirmed violations.

| Case | Topic | Clarification needed |
|---|---|---|
| M025 | Fundraising transparency | What minimum transparency should a fundraising post provide before it can be treated as a potential scam? |
| M027 | Medicine requests | Are medicine requests within this milestone's moderation scope, and what specific signals would make them prohibited? |
| M034 | Vague promotional schemes | When does a vague promotional scheme become sufficiently deceptive to warrant `FLAG` rather than `REVIEW`? |

Until these questions are resolved, the dataset retains its existing expected recommendations and categories. Ambiguous content should be handled conservatively and referred for human judgment; the service must not silently expand the documented policy.

Mocked automated tests verify service behavior and error handling independently of paid provider calls; they do not establish real-world model accuracy. Live evaluation results are limited to the synthetic cases actually evaluated and do not represent every moderation scenario. Ambiguous cases and policy edge cases require human review. Provider failures or skipped cases must never be interpreted as successful moderation decisions.
