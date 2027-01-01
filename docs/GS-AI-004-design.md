# GS-AI-004 — Intelligent Post Search Using Embeddings

**Status:** Implementation present — evaluation and release-readiness gaps remain (28 December 2026)
**Service:** goodSharing-ai-service
**Branch:** feature/GS-AI-004-semantic-search

## 1. Objective and Scope

Implement authenticated semantic search for existing GoodSharing posts.

Search should retrieve relevant posts based on meaning, including English-Hindi cross-language searches and paraphrases.

The service must return existing posts only. It must not generate fictional posts, rewrite post content, or produce conversational answers.

In scope:

- Authenticated GraphQL semantic-search operation.
- Multilingual document and query embeddings.
- AI-owned PostgreSQL database with pgvector.
- Operator-run, repeatable synchronization.
- Authoritative post freshness and visibility verification.
- Automated tests and synthetic evaluation.

Out of scope:

- Mobile integration, chatbot/RAG, agents, image embeddings.
- Personalization, geographical ranking and hybrid search.
- Kafka, real-time event processing and new background-job infrastructure.
- Approximate vector indexing for this initial dataset.

## 2. Service Boundaries

The Posts Service remains the source of truth for post content, existence, deletion and visibility.

The AI Service owns a separate PostgreSQL database containing:

- Post identifiers.
- A SHA-256 content fingerprint derived from title and description; raw post content is not stored in the embedding index.
- Category.
- Embedding vector.
- Embedding model and dimension metadata.
- Source update and indexing timestamps, plus an active/inactive state.

The AI Service must never connect directly to the Posts Service database.

The operator-run indexer reads posts through a separately authenticated internal Posts Service API. The search resolver uses an authoritative Posts Service verification API before returning candidate posts.

Semantic search retrieves a bounded candidate set from the full active, compatible embedding index using exact cosine similarity, with an optional category filter. Candidate retrieval is not restricted to the latest 50 Posts Service records and does not depend on the latest-posts endpoint. The AI Service verifies retrieved candidates through the authoritative Posts Service internal API before returning results.

The operator-run synchronization workflow is separate and uses bounded pagination. A missing post in a synchronization page is never treated as evidence of deletion; posts are deactivated only when deletion is confirmed by the authoritative API.

Notification and outbox workflows will remain unchanged.

## 3. Embedding Model Selection

**Initial candidate:** Google `gemini-embedding-001`, using the official `@google/genai` SDK.

Reasons:

- Supports multilingual semantic embeddings, including English and Hindi.
- Supports retrieval-specific task types.
- Uses the same model for compatible document and query embeddings.
- Integrates with the existing Google GenAI SDK already used by this service.

Proposed initial configuration:

- Model: `gemini-embedding-001`
- Output dimensions: 768
- Similarity: cosine similarity
- Document task type: `RETRIEVAL_DOCUMENT`
- Query task type: `RETRIEVAL_QUERY`
- Maximum documented input: 2,048 tokens per input text.
- Validate input token limits before embedding. Inputs exceeding the documented 2,048-token limit must be rejected. Silent truncation is not allowed.

The model supports up to 3,072 dimensions. The implemented 768-dimensional configuration reduces storage and computational overhead for the initial dataset.

The selected model and dimensions must be stored as explicit index metadata. Vectors generated with incompatible models or dimensions must never be mixed.

### Pricing and data handling

The researched published Standard pricing is approximately USD 0.15 per million input tokens. Actual cost must be rechecked against the applicable Google pricing and account tier before deployment.

Google's data-handling terms differ between free and paid tiers. Production use must follow the applicable paid-tier terms and organizational data-handling requirements. No credentials, full queries or post content should be logged.

English-Hindi retrieval quality is not assumed from model documentation alone. It must be measured using the project evaluation dataset.

## 4. Storage and Similarity Search

Use PostgreSQL with the pgvector extension in an AI-owned database.

The database setup must be reproducible locally. Schema changes must use versioned SQL migrations rather than relying only on application startup behavior.

Proposed index records include:

- `post_id` — unique identifier from Posts Service.
- `category` — existing supported post category.
- `content_hash` — detects relevant title/description changes.
- `embedding` — 768-dimensional vector.
- `embedding_model` — model identifier.
- `embedding_version` — index/model configuration version.
- `indexed_at` — last successful indexing timestamp.
- `is_active` — whether the indexed record is eligible for retrieval.

**Implemented:** exact cosine-distance search using pgvector; the returned similarity value is derived from cosine similarity. It is a ranking signal, not a confidence percentage.

**Implemented, provisional:** semantic search applies a configurable minimum cosine-similarity threshold, with a current default of 0.63. The historical focused synthetic check retained the expected Class 10 mathematics textbook, excluded the raincoat for the Hindi rainy-shoes query at 0.65 (it was returned at 0.60), and returned no result for an absent Italian pasta cookbook at either threshold. The historical offline 0.63 sweep over saved top-five candidates from the 35-query evaluation produced 6/6 correct no-match queries and macro Recall@5 of 0.9483, with two missed relevant posts; it was not a fresh full-corpus run. The verified output is `evaluation/semantic-search-live-20270101-final-43.json`. A subsequent 43-query live synthetic evaluation over 32 posts reported macro Precision@5 0.2457, macro Recall@5 0.9571, 43 relevant results, 17 irrelevant results, two missed relevant posts, and 8/8 correct no-match queries. Eight added queries (q36-q43) all passed their expected retrieval/no-match checks. These latest results are still from the same small synthetic corpus and do not independently validate relevance or production accuracy. The focused check used a synthetic in-memory verifier rather than the real Posts Service; production authorization and visibility behavior remain unproven. See `evaluation/semantic-search-report.md` for the historical and latest results separately.

Vectors must never be exposed through GraphQL responses.

## 5. Synchronization Design

Synchronization is an operator-run command, not part of post creation.

The indexer will:

1. Authenticate to the Posts Service internal API.
2. Fetch bounded pages using stable pagination.
3. Validate each post record.
4. Compute a deterministic content fingerprint from the relevant title and description fields. Track category metadata separately.
5. Skip embedding generation when the content fingerprint and embedding configuration are unchanged.
6. Generate document embeddings for new posts or posts whose title or description has changed.
7. If only the category changes while the title and description remain unchanged, update the category metadata without regenerating the embedding.
8. Upsert records safely using the unique post identifier.
9. Deactivate confirmed deleted posts using authoritative deletion state.
10. Report synchronization progress and per-record/page failures, including processed, inserted, updated, unchanged and deactivated outcomes.

A post failure stops processing the current page; a page failure is reported and does not imply deletion. Missing records from an incomplete or bounded page run are never interpreted as deleted. A partial/failed run exits unsuccessfully so the operator can investigate and rerun.

The command must be safe to rerun. A later run must recover from transient failures without duplicate records.

Model or dimension changes require a documented full index rebuild using a new embedding configuration. Old and new incompatible vectors must not be mixed.

## 6. Search and Freshness Flow

The implemented flow is:

1. Client submits authenticated GraphQL search text, optional category and bounded result limit.
2. AI Service validates JWT and search inputs.
3. AI Service generates a query embedding using `RETRIEVAL_QUERY`.
4. PostgreSQL retrieves a bounded candidate set from the full active, compatible embedding index using exact cosine similarity and the optional category filter.
6. AI Service calls the Posts Service internal verification API with candidate identifiers and the requester's JWT.
7. The Posts Service returns current records that pass its existing active/non-deleted read behavior; the AI Service checks candidate content against the indexed fingerprint before returning results.
8. Current post details and the similarity ranking score are returned. Embedding vectors are not returned.

**Visibility limitation:** requester JWT validation is implemented, but the current Posts Service verification path uses the existing non-deleted post read behavior. Do not claim that requester-specific privacy or row-level visibility rules are enforced unless the Posts Service explicitly implements and tests those rules. This remains a boundary requiring confirmation.

**Candidate refill limitation:** do not assume that excluded candidates are replenished to fill the requested result limit. The current implementation uses a bounded candidate set; additional-candidate refill is not established as a completed behavior.

A verification dependency failure must be surfaced as an error rather than silently represented as a successful empty search.

## 7. Authentication, Validation and Reliability

- Require the existing Bearer JWT authentication convention.
- Reject missing and invalid authentication.
- Validate non-empty search text and a documented maximum length.
- Validate category against existing supported categories.
- Enforce a bounded result limit with a safe default.
- Apply provider and service-request timeouts.
- Validate embedding response dimensions and finite numeric values.
- Keep provider errors safe and distinguish dependency failures from no matches.
- Never log credentials, tokens, complete queries or post content.
- Record search latency and embedding usage/cost where available.
- Do not generate document embeddings during normal search requests.

## 8. Testing and Evaluation

Automated tests will mock the embedding provider and cover:

- Authentication and invalid input.
- Invalid vector values and dimension mismatches.
- Provider errors and timeouts.
- New, unchanged, updated and deleted records.
- Idempotent synchronization.
- Partial failure and recovery.
- Category-only changes without unnecessary embedding regeneration.
- Category filtering, result limits and similarity ordering.
- Deleted, unavailable and stale candidate exclusion.
- Candidate verification and exclusion of deleted or unavailable posts.
- Indexed-content freshness checks.

The current test suite does not establish requester-specific row-level visibility enforcement or additional-candidate refill. Automated tests cover the configurable minimum-similarity threshold, but do not independently validate its relevance quality.

Integration tests will use a disposable PostgreSQL/pgvector instance and a mocked embedding provider to verify migrations, persistence, similarity queries and filtering.

The synthetic evaluation dataset will contain:

- At least 30 posts across BOOK, CLOTH, ELECTRONIC and TOYS.
- At least 20 English, Hindi, cross-language, paraphrase and no-match queries.
- Expected relevant post IDs defined before evaluation.

Semantic search will be compared with a documented keyword-search baseline. Evaluation will report relevant top-five results, irrelevant results, missed matches and no-match behavior.

Mocked automated test results and live provider evaluation will be reported separately. Paid embedding calls will remain outside the regular automated test suite.

## 9. Dependencies, Implemented Work and Open Risks

### Implemented

- AI-owned PostgreSQL/pgvector migration and persistence layer.
- 768-dimensional document/query embedding service using the official Google GenAI SDK.
- Operator-run paginated synchronization through the Posts Service internal API.
- Separate Posts Service internal API for bounded reads and candidate verification.
- Authenticated GraphQL semantic search with category and result-limit validation.
- Exact cosine search and candidate content-freshness checks.
- Automated unit tests and a PostgreSQL/pgvector integration test.
- Synthetic live-provider evaluation compared with a documented keyword-overlap baseline.

### Open risks and incomplete requirements

1. **No-match behavior:** a configurable minimum-similarity threshold is implemented with a provisional default of 0.63. Focused synthetic checks and an offline sweep over saved top-five candidates produced 6/6 correct no-match queries, but the sweep reused the same evaluation candidates and is not independent validation. Two relevant posts were missed at 0.63. A separate held-out evaluation and validation against the real Posts Service are still required; do not claim production-ready no-match behavior.
2. **Precision:** the latest 43-query synthetic evaluation reported macro Precision@5 of 0.2457 and 17 irrelevant results. The historical 35-query run had different metrics. Neither small synthetic evaluation establishes production relevance.
3. **Visibility:** requester JWT is validated by the internal verification flow, but requester-specific row-level visibility enforcement is not established by the current existing read behavior. The current verification query filters requested IDs and `is_deleted IS FALSE`; it does not apply a requester-specific ownership or visibility predicate. JWT validation alone is not proof that the requester may view every returned post. Confirm the product's privacy rules and implement/test them if required.
4. **Concurrency and consistency:** candidate retrieval, Posts Service verification, and the AI database embedding/content-hash recheck are separate operations. There is no atomic cross-service snapshot or transaction spanning these checks. A post may be updated or deleted after verification and before the search response is returned (a time-of-check/time-of-use race). The content-hash recheck reduces some stale-content cases but does not eliminate this race or guarantee that visibility remains unchanged through response delivery.
5. **Candidate refill:** additional candidate retrieval after excluded candidates is not established as implemented behavior.
6. **Evaluation limits:** the latest evaluation contains 32 synthetic posts and 43 queries; its verifier is in-memory rather than the real Posts Service. The eight fresh query checks are not a held-out corpus or independent relevance adjudication. The evaluation does not prove production authorization, visibility or retrieval accuracy.
7. **Independent validation:** any relevance threshold or no-match strategy needs a held-out evaluation set; tuning and reporting on the same queries would overstate confidence.
8. **Provider quota, current pricing and applicable data-handling terms** must be reconfirmed for the deployment account and tier.
9. **Synchronization delay:** operator-run synchronization means newly created or updated posts may not immediately appear in search.

## 10. Delivery and Remaining Work

### Implemented artifacts

1. AI Service semantic-search implementation on `feature/GS-AI-004-semantic-search`.
2. Separate Posts Service internal API implementation on `feature/GS-AI-004-posts-internal-api`.
3. AI-owned pgvector migration, embedding and repository layers.
4. Operator-run synchronization command and authenticated Posts Service integration.
5. Authenticated GraphQL search, bounded exact similarity retrieval and candidate freshness checks.
6. Automated tests and PostgreSQL/pgvector integration test.
7. Synthetic evaluation dataset, runner and initial live evaluation.
8. README setup, GraphQL usage and known evaluation limitation documentation.

### Remaining before manager submission

1. Resolve or explicitly accept the no-match/relevance gap; validate any proposed strategy on independent queries and posts.
2. Confirm the intended requester-specific visibility/privacy rules and verify the Posts Service endpoint enforces them.
3. Verify deployment configuration and internal API network exposure, including required JWT and internal-token secrets.
4. Reconcile the evaluation report with the actual live run and clearly separate live-provider evaluation from mocked tests.
5. Re-run the complete AI Service and Posts Service regression suites and inspect both PR diffs.
6. Prepare linked PR descriptions with test results, evaluation metrics, limitations and setup instructions.

The design and implementation documentation does not constitute manager approval, deployment approval or evidence that the remaining requirements have passed.
