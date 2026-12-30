# GS-AI-004 Semantic Search Evaluation Report

**Status:** Live synthetic evaluation completed; relevance and no-match gaps remain
**Dataset:** `evaluation/semantic-search-cases.json`
**Runner:** `evaluation/run-semantic-search-evaluation.js`
**Model:** `gemini-embedding-001`
**Embedding dimensions:** 768
**Retrieval:** Cosine similarity, exact search
**Evaluation cutoff:** Top 5
**Evaluation date:** 28 December 2026

## 1. Objective

Evaluate semantic retrieval across English, Hindi, cross-language queries,
paraphrases, and no-match queries. Compare semantic retrieval against a
simple keyword-overlap baseline using predefined expected relevant post IDs.

## 2. Dataset

- Synthetic posts: 32
- Categories: BOOK, CLOTH, ELECTRONIC, TOYS
- Queries: 25
- Query groups: English, Hindi, cross-language, paraphrase, no-match
- Expected relevant IDs are defined before evaluation.

## 3. Method

The runner generates document embeddings using the production document
format and `RETRIEVAL_DOCUMENT` task type. Queries use the production
semantic-search service and `RETRIEVAL_QUERY` task type.

The keyword baseline uses lowercase Unicode letter/number token overlap.
It does not perform stemming, synonym expansion, stop-word removal, or
translation. Zero-overlap results are excluded.

Both methods are evaluated at top 5.

- Precision@5: relevant returned posts divided by 5.
- Recall@5: relevant returned posts divided by expected relevant post count.
- No-match correctness: no results returned for a query with no expected IDs.
- Irrelevant results and missed relevant IDs are reported per query.

## 4. Live results

**Evaluation completed** against the synthetic evaluation dataset.

| Metric | Semantic search | Keyword baseline |
|---|---:|---:|
| Macro Precision@5 | 0.2857 | 0.1905 |
| Macro Recall@5 | 1.0000 | 0.6190 |
| Relevant results | 30 | 20 |
| Irrelevant results | 95 | 57 |
| Missed relevant posts | 0 | 10 |
| Correct no-match queries | 0/4 | 1/4 |

### Interpretation

Semantic retrieval achieved higher measured macro precision and recall
than the simple keyword baseline on this dataset. It retrieved all expected
relevant results, but also returned many irrelevant results.

The most important failure is no-match handling: semantic search returned
results for all four no-match queries. The current implementation therefore
does not satisfy the requirement to return an empty result when no
sufficiently relevant post exists.

These results are specific to this small synthetic dataset. They do not
establish production-wide retrieval accuracy.

## 5. Per-query analysis

The evaluation runner reports per-query returned IDs, relevant IDs,
irrelevant IDs, missed IDs, and latency. The aggregate metrics above are
recorded here.

The aggregate results alone are not a substitute for a reviewed,
independently validated per-query relevance assessment.

## 6. Threshold assessment

The semantic-search implementation now applies a minimum similarity
threshold. Its current default is 0.60 and can be configured when creating
the service. The original live evaluation was run before this filter was
implemented and returned results for all four no-match queries.

An offline exploratory threshold sweep was run against the recovered saved
live evaluation JSON:

`/tmp/gs-ai-004-live-evaluation.json`

The analysis used the existing top-five semantic candidates for each of the
25 queries. It made no database connections and no Gemini/provider calls.

### Offline threshold sweep

| Threshold | Macro Precision@5 | Macro Recall@5 | Irrelevant results | Missed relevant posts | Correct no-match |
|---:|---:|---:|---:|---:|---:|
| 0.30 | 0.2857 | 1.0000 | 95 | 0 | 0/4 |
| 0.35 | 0.2857 | 1.0000 | 95 | 0 | 0/4 |
| 0.40 | 0.2857 | 1.0000 | 95 | 0 | 0/4 |
| 0.45 | 0.2857 | 1.0000 | 95 | 0 | 0/4 |
| 0.50 | 0.2857 | 1.0000 | 89 | 0 | 0/4 |
| 0.55 | 0.2857 | 1.0000 | 63 | 0 | 3/4 |
| 0.60 | 0.2857 | 1.0000 | 15 | 0 | 3/4 |
| 0.65 | 0.2571 | 0.9405 | 5 | 3 | 4/4 |
| 0.70 | 0.1238 | 0.5000 | 0 | 17 | 4/4 |
| 0.75 | 0.0286 | 0.1190 | 0 | 27 | 4/4 |
| 0.80 | 0.0000 | 0.0000 | 0 | 30 | 4/4 |
| 0.85 | 0.0000 | 0.0000 | 0 | 30 | 4/4 |
| 0.90 | 0.0000 | 0.0000 | 0 | 30 | 4/4 |

### Interpretation

In this exploratory sweep, a cutoff of 0.60 was the best observed trade-off:
it retains all 30 relevant results and all expected relevant posts, while
reducing irrelevant results from 95 to 15. It suppresses results for three
of the four no-match queries. The remaining Hindi rainy-weather shoes query
has a raincoat candidate scoring 0.628, above the 0.60 cutoff, so it remains
a false positive.

At 0.65, all four no-match queries return no results and irrelevant results
fall to five, but three relevant posts are missed and macro recall falls to
0.9405. Higher cutoffs cause substantially greater relevant-result loss.

**Exploratory finding:** 0.60 is implemented as the service's current
default cutoff, but it remains provisional and is not independently validated
or production-approved.

### Scope and validation limitations

The sweep only evaluates each query's saved top-five candidates. It does
not re-query the full corpus at each cutoff and cannot recover relevant posts
outside the original top five. These results therefore do not establish
full-corpus threshold behaviour.

The corpus contains only 32 synthetic posts and 25 queries. The same examples
must not be used both to select a cutoff and to independently claim that it
has been validated. A proposed production cutoff requires separate,
independent relevance examples and documented trade-off review.

No-match handling remains only partially addressed. The current default
cutoff suppresses three of the four no-match examples in this saved evaluation,
but the raincoat false positive remains. These synthetic results are not
sufficient to claim that the no-match requirement has been met.
## 7. Limitations

- The corpus is synthetic and small; results do not establish production-wide
  retrieval accuracy.
- The Posts verifier used by this evaluation is in-memory and synthetic.
  Real Posts Service authentication, requester visibility, and deletion
  verification are not evaluated by this runner.
- The keyword baseline is intentionally simple and does not translate
  between languages.
- Similarity scores are ranking signals, not confidence probabilities.
- Live embedding calls incur provider usage and cost.
- The evaluation does not independently validate production authorization,
  deployment configuration, or real-world content relevance.
- A separate evaluation database with the AI-service schema and pgvector
  extension is required to reproduce the run.

## 8. Conclusion

On this 32-post synthetic dataset, semantic retrieval achieved 1.0000 macro
Recall@5 and outperformed the simple keyword baseline on the reported macro
precision and recall metrics. However, the original unfiltered search had
0/4 no-match correctness and returned 95 irrelevant results.

The offline threshold sweep found that 0.60 retained all 30 relevant results
with zero missed relevant posts, reduced irrelevant results to 15, and
suppressed results for three of four no-match queries. The remaining raincoat
false positive scored 0.628. A cutoff of 0.65 handled all four no-match
queries but missed three relevant posts.

These are exploratory results over saved top-five candidates, not independent
or full-corpus validation. The 0.60 cutoff is implemented as the current
default, but remains provisional and has not been independently validated
or approved for production.

The implementation must not be described as satisfying the no-match
requirement or as production-ready. Independent relevance validation, a
defensible no-match strategy, and real Posts Service verification remain
open before final manager sign-off.
