# GS-AI-002 Live Evaluation Report

## Evaluation setup

- Service: goodSharing-ai-service
- Model: gemini-3.5-flash-lite
- Dataset: evaluation/category-suggestion-cases.json
- Total evaluation cases: 24
- Evaluation type: Live provider evaluation (not mocked tests)

## Results

| Metric | Result |
|---|---:|
| Initial successful responses | 23 |
| Initial provider errors | 1 |
| Classification mismatches among successful responses | 0 |
| Successful retry responses | 1 |
| Final expected outcomes matched after retry | 24/24 |

The initial provider request for case `none-01` failed with a transient provider error. Retrying that case succeeded and returned the expected `NO_SUGGESTION` result.

All 24 expected outcomes matched after the retry. This does not mean all 24 requests succeeded on the first attempt.

## Token usage

| Evaluation run | Input tokens | Output tokens | Total tokens |
|---|---:|---:|---:|
| Initial 23 successful responses | 5,468 | 775 | 6,243 |
| Retry of `none-01` | 240 | 33 | 273 |
| Combined successful responses | 5,708 | 808 | 6,516 |

## Estimated cost

A complete aggregate estimated cost is unavailable because pricing metadata was missing from at least one initial provider response.

The successful retry of `none-01` reported an estimated cost of `$0.0001545`.

Therefore, no complete total cost is claimed for the 24-case evaluation. These are application-side estimates where provider pricing metadata was available, not verified billing charges.

## Mismatches and errors

- Classification mismatches among successful responses: 0.
- One transient provider error occurred on the initial attempt for `none-01`.
- The retry succeeded with the expected `NO_SUGGESTION` outcome.
- No unsupported category was accepted in the successful evaluation responses.

## Limitations

- This was a small evaluation using one configured model and one dataset run.
- One transient provider error required a retry.
- Aggregate estimated cost is incomplete because pricing metadata was unavailable for at least one response.
- These results do not guarantee future model behaviour or establish statistical reliability.
- Prompt-injection precautions were also tested through automated mocked-provider tests; this live evaluation is not a security guarantee.

## Distinction from automated tests

The live evaluation above used the configured Gemini provider.

The automated test suite uses mocked provider responses and runs independently of paid API calls. At the time of this report, the suite had 44 passing tests and 0 failures.
