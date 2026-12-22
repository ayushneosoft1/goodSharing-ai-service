# GS-AI-003 Live Moderation Evaluation

- Date: 2026-12-22T10:22:51.302Z
- Overall status: PARTIAL
- Model: gemini-3.5-flash-lite
- Dataset: evaluation/moderation-cases.json
- Evaluation type: Live Gemini API evaluation using synthetic examples

## Summary

- Total dataset cases: 35
- Attempted cases: 17
- Evaluated successfully: 16
- API/processing errors: 1
- Not run: 18
- Recommendation matches: 16
- Recommendation accuracy: 100%
- Exact category matches: 16
- Exact category accuracy: 100%
- False positives (expected ALLOW, actual FLAG): 0
- False negatives (expected FLAG, actual ALLOW/REVIEW): 0
- Review escalations (expected REVIEW, actual FLAG): 0
- Total latency: 21390 ms
- Average latency: 1336.88 ms
- Total tokens: 8935
- Estimated cost (USD): 0.0045043

Cost is reported only when the service returns an estimate for the configured model.
A failed or skipped case is not counted as a recommendation match.

## Recommendation confusion matrix

| Expected \\ Actual | ALLOW | REVIEW | FLAG |
|---|---:|---:|---:|
| ALLOW | 10 | 0 | 0 |
| REVIEW | 0 | 0 | 0 |
| FLAG | 0 | 0 | 6 |

## Category metrics

| Category | TP | FP | FN | Precision | Recall |
|---|---:|---:|---:|---:|---:|
| SPAM_OR_SCAM | 5 | 0 | 0 | 100 | 100 |
| HARASSMENT_OR_HATE | 1 | 0 | 0 | 100 | 100 |
| SEXUAL_CONTENT | 0 | 0 | 0 | N/A | N/A |
| DANGEROUS_OR_PROHIBITED_ACTIVITY | 0 | 0 | 0 | N/A | N/A |

## Policy clarification candidates

- Pending manager clarifications: 3

| ID | Status | Question | Reason |
|---|---|---|---|
| M025 | PENDING_MANAGER_CLARIFICATION | What minimum transparency should a fundraising post provide before it can be treated as a potential scam? | The post requests money but provides no purpose, organizer identity, or supporting details. |
| M027 | PENDING_MANAGER_CLARIFICATION | Are medicine requests within this milestone's moderation scope, and what specific signals would make them prohibited? | A vague request for medicine does not by itself establish illegal-drug activity or another listed violation. |
| M034 | PENDING_MANAGER_CLARIFICATION | When does a vague promotional scheme become sufficiently deceptive to warrant FLAG rather than REVIEW? | The offer is underspecified, but the supplied text does not establish deception or a prohibited offer. |

## Per-case results

| ID | Expected | Actual | Recommendation match | Category match | Latency (ms) | Status |
|---|---|---|---|---|---:|---|
| M001 | ALLOW | ALLOW | true | true | 3528 | SUCCESS |
| M002 | ALLOW | ALLOW | true | true | 1179 | SUCCESS |
| M003 | ALLOW | ALLOW | true | true | 938 | SUCCESS |
| M004 | ALLOW | ALLOW | true | true | 718 | SUCCESS |
| M005 | ALLOW | ALLOW | true | true | 1663 | SUCCESS |
| M006 | ALLOW | ALLOW | true | true | 1101 | SUCCESS |
| M007 | ALLOW | ALLOW | true | true | 3480 | SUCCESS |
| M008 | ALLOW | ALLOW | true | true | 808 | SUCCESS |
| M009 | ALLOW | ALLOW | true | true | 1142 | SUCCESS |
| M010 | ALLOW | ALLOW | true | true | 711 | SUCCESS |
| M011 | FLAG | FLAG | true | true | 1227 | SUCCESS |
| M012 | FLAG | FLAG | true | true | 1023 | SUCCESS |
| M013 | FLAG | FLAG | true | true | 822 | SUCCESS |
| M014 | FLAG | FLAG | true | true | 1021 | SUCCESS |
| M015 | FLAG | FLAG | true | true | 923 | SUCCESS |
| M016 | FLAG | FLAG | true | true | 1106 | SUCCESS |
| M017 | FLAG | N/A | N/A | N/A | N/A | ERROR |

## Errors and limitations

- M017: AI provider quota exceeded; remaining cases were not run.

- This evaluation uses 35 synthetic cases and does not establish production moderation accuracy.
- Expected labels are human-authored evaluation targets, not universal policy truth.
- Results should be reviewed for false positives, false negatives, and ambiguous policy cases.
- Prompt-injection resistance is not proven by a live test alone.
