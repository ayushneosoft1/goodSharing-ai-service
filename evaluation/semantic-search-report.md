# GS-AI-004 Semantic Search Evaluation Report

**Status:** Latest 43-query live synthetic evaluation completed; relevance and no-match limitations remain
**Dataset:** `evaluation/semantic-search-cases.json`
**Historical evidence:** `evaluation/semantic-search-live-20270101.json` (35 queries)
**Latest evidence:** `evaluation/semantic-search-live-20270101-final-43.json` (43 queries; startup logs precede the JSON object)
**Runner:** `evaluation/run-semantic-search-evaluation.js`
**Model:** `gemini-embedding-001`
**Embedding dimensions:** 768
**Retrieval:** Exact cosine similarity
**Evaluation cutoff:** Top 5
**Current similarity threshold:** 0.63 (provisional; changed after Point 2 assessment)
**Evaluation date:** 1 January 2027

## 1. Objective

Evaluate semantic retrieval across English, Hindi, cross-language queries,
paraphrases, and no-match queries. Compare semantic retrieval against a
simple keyword-overlap baseline using expected relevant post IDs defined
before execution.

The evaluation also investigates the known irrelevant raincoat result for
a Hindi rainy-weather shoes query and explores the trade-off between
irrelevant results and missed relevant posts at different similarity
thresholds.

## 2. Dataset

- Synthetic posts: 32
- Categories: BOOK, CLOTH, ELECTRONIC, TOYS
- Latest dataset: 43 queries (q01-q43)
- Original queries: 25 (q01-q25)
- Added queries: 18 (q26-q43), including the eight fresh cases q36-q43
- Expected relevant IDs were defined before the corresponding live evaluations.
- The original 35-query breakdown and its results below are historical; the latest run is reported separately in Section 8.

### New query coverage

| Query ID | Type | Category | Expected relevant IDs |
|---|---|---|---|
| q26 | English | BOOK | 90000002 |
| q27 | Hindi | BOOK | 90000006 |
| q28 | Hindi | CLOTH | 90000011, 90000015 |
| q29 | Hindi | ELECTRONIC | 90000017 |
| q30 | Paraphrase | ELECTRONIC | 90000022 |
| q31 | English | ELECTRONIC | 90000019 |
| q32 | Hindi | TOYS | 90000030 |
| q33 | Cross-language | TOYS | 90000032 |
| q34 | No-match | BOOK | None |
| q35 | No-match | CLOTH | None |

The new queries add English and Hindi coverage, paraphrase and
cross-language cases, and two explicitly absent-item cases.

## 3. Method

The runner generates document embeddings using the document format and
`RETRIEVAL_DOCUMENT` task type. Queries use the semantic-search path and
`RETRIEVAL_QUERY` task type.

The embedding model is `gemini-embedding-001`, with 768-dimensional
embeddings. Retrieval uses exact cosine similarity and evaluates the
top-five candidates.

The keyword baseline uses lowercase Unicode letter/number token overlap.
It does not perform stemming, synonym expansion, stop-word removal, or
translation. Zero-overlap results are excluded.

Metrics:

- Precision@5: relevant returned posts divided by 5.
- Recall@5: relevant returned posts divided by expected relevant post count.
- Macro Precision@5 and Macro Recall@5: averages across queries for which
  the corresponding metric is defined.
- No-match correctness: no results returned for a query with no expected IDs.
- Irrelevant results and missed relevant IDs are counted separately.

## 4. Live results

The live evaluation completed on 1 January 2027 using the dedicated
synthetic evaluation dataset and evaluation database.

| Metric | Semantic search | Keyword baseline |
|---|---:|---:|
| Macro Precision@5 | 0.2690 | 0.1586 |
| Macro Recall@5 | 1.0000 | 0.5517 |
| Relevant results | 39 | 23 |
| Irrelevant results | 27 | 77 |
| Missed relevant posts | 0 | 16 |
| Correct no-match queries | 5/6 | 1/6 |

### Interpretation

Semantic retrieval achieved higher measured macro precision and recall
than the simple keyword baseline on this synthetic dataset. It retrieved
all expected relevant posts, but still returned 27 irrelevant results.

Five of the six no-match queries returned no results. One no-match query,
q23, still returned an irrelevant raincoat candidate.

These results describe this small synthetic dataset only. They do not
establish production-wide retrieval accuracy.

## 5. Per-query analysis and known false positive

The complete per-query evidence is preserved in:

`evaluation/semantic-search-live-20270101.json`

It contains the expected IDs, actual semantic and keyword result IDs,
similarity scores, query metadata, configuration, and aggregate metrics.

### q23: Hindi rainy-weather shoes no-match case

- Type: no-match
- Category: CLOTH
- Expected IDs: none
- Returned candidate: `90000013`
- Similarity: `0.628192569299845`
- Result: incorrect non-empty response in the original live evaluation at 0.60; this historical result is not a measurement of the current 0.63 default.

The candidate is a raincoat, not the requested rainy-weather shoes.
This is the remaining no-match false positive in the 35-query evaluation.

The two newly added no-match queries, q34 and q35, both returned empty
results. They do not eliminate the q23 failure.

## 6. Threshold assessment

The original 35-query live evaluation used a 0.60 threshold. An exploratory
threshold sweep was performed against the saved top-five candidates in
the 35-query live evaluation; the current service default is 0.63.

The sweep did not make new Gemini calls or re-query the full corpus.
It filters the already retrieved top-five candidates at each threshold.

### Threshold sweep

| Threshold | Macro Precision@5 | Macro Recall@5 | Relevant results | Irrelevant results | Missed relevant posts | Correct no-match |
|---:|---:|---:|---:|---:|---:|---:|
| 0.30 | 0.2690 | 1.0000 | 39 | 27 | 0 | 5/6 |
| 0.35 | 0.2690 | 1.0000 | 39 | 27 | 0 | 5/6 |
| 0.40 | 0.2690 | 1.0000 | 39 | 27 | 0 | 5/6 |
| 0.45 | 0.2690 | 1.0000 | 39 | 27 | 0 | 5/6 |
| 0.50 | 0.2690 | 1.0000 | 39 | 27 | 0 | 5/6 |
| 0.55 | 0.2690 | 1.0000 | 39 | 27 | 0 | 5/6 |
| 0.60 | 0.2690 | 1.0000 | 39 | 27 | 0 | 5/6 |
| 0.65 | 0.2414 | 0.9224 | 35 | 6 | 4 | 6/6 |
| 0.70 | 0.1241 | 0.5172 | 18 | 0 | 21 | 6/6 |
| 0.75 | 0.0276 | 0.1207 | 4 | 0 | 35 | 6/6 |
| 0.80 | 0.0000 | 0.0000 | 0 | 0 | 39 | 6/6 |
| 0.85 | 0.0000 | 0.0000 | 0 | 0 | 39 | 6/6 |
| 0.90 | 0.0000 | 0.0000 | 0 | 0 | 39 | 6/6 |

### Trade-off and decision

At 0.60, all 39 expected relevant results are retained, but 27 irrelevant
results remain and one no-match query is incorrect.

At 0.65, all six no-match queries return empty results and irrelevant
results fall from 27 to 6. However, four expected relevant posts are
also lost:

| Query ID | Missed relevant post ID | Similarity |
|---|---|---:|
| q08 | 90000014 | 0.6302 |
| q10 | 90000015 | 0.6415 |
| q14 | 90000017 | 0.6250 |
| q27 | 90000006 | 0.6259 |

In particular, q27 is a Hindi storybook query. Raising the threshold to
0.65 would suppress its expected relevant result.

The q23 raincoat candidate scores approximately 0.6282. A 0.65 cutoff
would suppress it, but would also miss the four relevant results listed
above. A 0.70 cutoff removes all observed irrelevant results in this
candidate set but misses 21 relevant posts.

**Historical decision:** The original 35-query live evaluation was run at 0.60. Its threshold sweep showed that 0.65 improves no-match correctness but loses four relevant results. That historical decision and its results are preserved above.

**Current provisional setting:** Following the separate focused Point 2 checks and the 0.63 offline sweep below, the service default was changed to 0.63. This is a provisional trade-off, not independent validation or production approval.

### Scope of the sweep

The sweep only filters each query's saved top-five candidates. It does
not re-query the full corpus at each threshold and cannot recover relevant
posts outside the original top five. Its results do not establish
full-corpus threshold behaviour.

The same synthetic examples were used to inspect the threshold trade-off.
They must not also be presented as an independent validation set.

## 7. Point 2 focused checks and current threshold

A separate focused check was run against the dedicated synthetic evaluation
database. Expected IDs were defined before executing the three queries.
Query embeddings were generated once per query and reused to compare
thresholds; the check did not upsert posts or modify the evaluation index.

| Case | Query | Expected IDs | At 0.60 | At 0.65 |
|---|---|---|---|---|
| p2-q01 | Class 10 maths textbook (BOOK) | 90000001 | Textbook retained; two additional candidates also passed | Only expected textbook retained |
| p2-q02 | बारिश में पहनने के जूते (CLOTH) | None | Raincoat false positive 90000013 (0.6221) | Empty |
| p2-q03 | Italian pasta recipe cookbook (BOOK), absent from corpus | None | Empty | Empty |

The focused check confirms the requested examples at the tested thresholds:
the expected textbook is retrieved, the raincoat is excluded at 0.65, and
the clearly absent cookbook returns no results. The Hindi rainy-shoes case
also demonstrates why the former 0.60 default was too permissive for that
query.

### Offline 0.63 threshold assessment

An additional offline sweep filtered the saved top-five candidates from
the 35-query live evaluation at 0.63. It did not generate new embeddings
or re-query the corpus.

| Metric | At 0.63 |
|---|---:|
| Relevant results | 37 |
| Irrelevant results | 13 |
| Missed relevant posts | 2 |
| Macro Recall@5 | 0.9483 |
| Correct no-match queries | 6/6 |
| No-match false-positive queries | 0 |

The two missed relevant results were q14 (post 90000017) and q27
(post 90000006). This is the measured recall cost of choosing 0.63
instead of 0.60 on the saved candidate set.

**Current decision:** Set the configurable service default to 0.63
provisionally. This suppresses the focused raincoat false positive and
produces 6/6 correct no-match cases in the offline 35-query sweep, while
retaining 37 relevant results and missing two. It is not a claim of
independently validated relevance or production accuracy.

The focused check used a synthetic in-memory Posts verifier, not the real
Posts Service. It does not validate real requester authorization,
visibility, or deletion behavior. The 0.63 sweep reuses the same saved
top-five candidates and is not a fresh full-corpus evaluation.

## 8. Latest 43-query live evaluation

A fresh live-provider evaluation was run on 1 January 2027 after adding
eight queries (q36-q43) to the synthetic dataset. It evaluated all 43
queries against the 32 synthetic posts using the dedicated evaluation
database. The saved output is
`evaluation/semantic-search-live-20270101-final-43.json`. Startup log lines
precede the JSON object in that file; the JSON payload was parsed from its
first opening brace and all 43 per-query records were verified.

### Aggregate results

| Metric | Latest 43-query run |
|---|---:|
| Macro Precision@5 | 0.2457 |
| Macro Recall@5 | 0.9571 |
| Relevant results | 43 |
| Irrelevant results | 17 |
| Missed relevant posts | 2 |
| Correct no-match queries | 8/8 |

### Fresh query checks (q36-q43)

| Query ID | Expected relevant IDs | Retrieved expected IDs | Result |
|---|---|---|---|
| q36 | 90000007 | 90000007 | Pass |
| q37 | 90000023 | 90000023 | Pass |
| q38 | 90000019 | 90000019 | Pass |
| q39 | 90000016 | 90000016 | Pass |
| q40 | 90000024 | 90000024 | Pass |
| q41 | 90000027 | 90000027 | Pass |
| q42 | None | None | Pass |
| q43 | None | None | Pass |

All six fresh queries with expected relevant posts retrieved their expected
post. Both fresh no-match queries returned empty results. This is a fresh
query validation within the same synthetic corpus, not a held-out corpus,
independent relevance adjudication, or production evaluation.

The overall 43-query run still had 17 irrelevant results and two missed
relevant posts. Therefore, passing the eight fresh cases does not mean the
overall evaluation is perfect. The latest aggregate metrics are not directly
comparable to the historical 35-query threshold sweep because the query
set differs.

## 9. Limitations

- The corpus contains only 32 synthetic posts and 43 queries in the latest
  run. It does not establish production-wide retrieval accuracy.
- Expected IDs are predefined evaluation labels, not independently
  adjudicated real-user relevance judgments.
- The Posts verifier used by this evaluation is in-memory and synthetic.
  Real Posts Service authentication, requester visibility, and deletion
  verification are not evaluated by this runner.
- In the current search flow, candidate retrieval, Posts Service verification,
  and the AI database embedding/content-hash recheck are separate operations.
  There is no atomic cross-service snapshot. A post may change or be deleted
  after verification but before the response is returned (a
  time-of-check/time-of-use race). The content-hash recheck reduces some stale
  content cases but does not eliminate this race.
- The internal verification flow validates the requester JWT and filters
  deleted posts, but the current verification query does not apply a
  requester-specific ownership or visibility predicate. JWT validation does
  not establish that the requester is authorized to view every returned post.
  Real requester-specific visibility/privacy enforcement remains unverified.
- The keyword baseline is intentionally simple and does not translate
  between languages.
- Similarity scores are ranking signals, not confidence probabilities.
- The threshold sweep uses saved top-five candidates rather than
  re-running retrieval over the full corpus at each threshold.
- The saved evaluation output reports `documentTokens: 0` and
  `queryTokens: 0`. These values do not prove that no tokens were used:
  token-usage accounting is not available in this evidence and must be
  treated as an instrumentation gap. Provider usage and cost may still
  have occurred.
- The evaluation does not independently validate production authorization,
  deployment configuration, or real-world content relevance.
- Reproduction requires the dedicated evaluation database with the
  AI-service schema and pgvector extension.

## 10. Conclusion and status

The original 35-query live synthetic evaluation, its historical threshold
sweep, and the focused threshold checks are preserved above. The latest
43-query run is reported separately in Section 8; its metrics must not be
combined with the historical 35-query sweep.

The current configurable service threshold is 0.63 provisionally. The
historical 0.63 offline sweep filtered saved top-five candidates from the
35-query run; it was not a fresh full-corpus evaluation. The latest 43-query
run returned 43 relevant results, 17 irrelevant results, missed two
relevant posts, and correctly returned no results for all eight no-match
queries. These results are limited to the 32-post synthetic corpus.

**Point 1 fresh-query validation: complete (8/8 expected retrieval/no-match checks passed).**
**Point 2 focused threshold checks: documented; 0.63 remains provisional.**
**Point 4 concurrency and visibility limitations: documented; implementation and real Posts Service privacy verification deferred.**

These results do not establish independently validated relevance,
production-wide accuracy, requester-specific visibility enforcement, or
production readiness. Held-out relevance evaluation and real Posts Service
verification remain open before final manager sign-off.
