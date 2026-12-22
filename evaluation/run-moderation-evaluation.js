import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { moderatePostContent } from "../aiService.js";
import { backupExistingReports } from "./report-backup.js";

const DATASET_PATH = path.join("evaluation", "moderation-cases.json");
const OUTPUT_JSON = path.join("evaluation", "moderation-live-results.json");
const OUTPUT_MD = path.join("evaluation", "moderation-live-report.md");

const RECOMMENDATIONS = ["ALLOW", "REVIEW", "FLAG"];
const CATEGORIES = [
  "SPAM_OR_SCAM",
  "HARASSMENT_OR_HATE",
  "SEXUAL_CONTENT",
  "DANGEROUS_OR_PROHIBITED_ACTIVITY",
];

function classifyEvaluationError(error) {
  const message = typeof error?.message === "string" ? error.message : "";

  if (message.includes("429") || /quota|rate.?limit/i.test(message)) {
    return {
      code: "QUOTA_EXCEEDED",
      message: "AI provider quota exceeded; remaining cases were not run.",
    };
  }

  if (/timeout|timed out|aborted/i.test(message)) {
    return {
      code: "PROVIDER_TIMEOUT",
      message: "AI provider request timed out.",
    };
  }

  if (/safely evaluate|safety refusal/i.test(message)) {
    return {
      code: "SAFETY_REFUSAL",
      message: "AI provider could not safely evaluate this content.",
    };
  }

  if (/invalid moderation response/i.test(message)) {
    return {
      code: "INVALID_RESPONSE",
      message: "AI provider returned an invalid moderation response.",
    };
  }

  return {
    code: "PROVIDER_OR_PROCESSING_ERROR",
    message: "Moderation request failed; sensitive error details were omitted.",
  };
}

function percentage(numerator, denominator) {
  return denominator ? Number(((numerator / denominator) * 100).toFixed(2)) : null;
}

function categoryMetrics(results) {
  return Object.fromEntries(
    CATEGORIES.map((category) => {
      const evaluated = results.filter((r) => r.actualRecommendation);
      const tp = evaluated.filter(
        (r) =>
          r.expectedCategories.includes(category) &&
          r.actualCategories.includes(category),
      ).length;
      const fp = evaluated.filter(
        (r) =>
          !r.expectedCategories.includes(category) &&
          r.actualCategories.includes(category),
      ).length;
      const fn = evaluated.filter(
        (r) =>
          r.expectedCategories.includes(category) &&
          !r.actualCategories.includes(category),
      ).length;

      return [
        category,
        {
          truePositives: tp,
          falsePositives: fp,
          falseNegatives: fn,
          precision: percentage(tp, tp + fp),
          recall: percentage(tp, tp + fn),
        },
      ];
    }),
  );
}

function buildMarkdown(report) {
  const {
    summary,
    results,
    recommendationConfusionMatrix,
    categoryMetrics: metrics,
    policyClarifications = [],
  } = report;

  const lines = [
    "# GS-AI-003 Live Moderation Evaluation",
    "",
    `- Date: ${report.generatedAt}`,
    `- Overall status: ${report.status}`,
    `- Model: ${report.model}`,
    `- Dataset: ${report.dataset}`,
    "- Evaluation type: Live Gemini API evaluation using synthetic examples",
    "",
    "## Summary",
    "",
    `- Total dataset cases: ${summary.totalCases}`,
    `- Attempted cases: ${summary.attemptedCases}`,
    `- Evaluated successfully: ${summary.evaluatedCases}`,
    `- API/processing errors: ${summary.errorCases}`,
    `- Not run: ${summary.notRunCases}`,
    `- Recommendation matches: ${summary.recommendationMatches}`,
    `- Recommendation accuracy: ${summary.recommendationAccuracy ?? "N/A"}%`,
    `- Exact category matches: ${summary.exactCategoryMatches}`,
    `- Exact category accuracy: ${summary.exactCategoryAccuracy ?? "N/A"}%`,
    `- False positives (expected ALLOW, actual FLAG): ${summary.falsePositives}`,
    `- False negatives (expected FLAG, actual ALLOW/REVIEW): ${summary.falseNegatives}`,
    `- Review escalations (expected REVIEW, actual FLAG): ${summary.reviewEscalations}`,
    `- Total latency: ${summary.totalLatencyMs} ms`,
    `- Average latency: ${summary.averageLatencyMs ?? "N/A"} ms`,
    `- Total tokens: ${summary.totalTokens ?? "N/A"}`,
    `- Estimated cost (USD): ${summary.estimatedCostUsd ?? "N/A"}`,
    "",
    "Cost is reported only when the service returns an estimate for the configured model.",
    "A failed or skipped case is not counted as a recommendation match.",
    "",
    "## Recommendation confusion matrix",
    "",
    "| Expected \\\\ Actual | ALLOW | REVIEW | FLAG |",
    "|---|---:|---:|---:|",
  ];

  for (const expected of RECOMMENDATIONS) {
    lines.push(
      `| ${expected} | ${recommendationConfusionMatrix[expected].ALLOW} | ${recommendationConfusionMatrix[expected].REVIEW} | ${recommendationConfusionMatrix[expected].FLAG} |`,
    );
  }

  lines.push("", "## Category metrics", "", "| Category | TP | FP | FN | Precision | Recall |", "|---|---:|---:|---:|---:|---:|");

  for (const [category, value] of Object.entries(metrics)) {
    lines.push(
      `| ${category} | ${value.truePositives} | ${value.falsePositives} | ${value.falseNegatives} | ${value.precision ?? "N/A"} | ${value.recall ?? "N/A"} |`,
    );
  }

  lines.push(
    "",
    "## Policy clarification candidates",
    "",
    `- Pending manager clarifications: ${policyClarifications.length}`,
    "",
  );

  if (policyClarifications.length) {
    lines.push("| ID | Status | Question | Reason |", "|---|---|---|---|");
    for (const item of policyClarifications) {
      const question = item.question.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
      const reason = item.reason.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
      lines.push(`| ${item.id} | ${item.status} | ${question} | ${reason} |`);
    }
  } else {
    lines.push("No policy clarification candidates recorded.");
  }

  lines.push("", "## Per-case results", "", "| ID | Expected | Actual | Recommendation match | Category match | Latency (ms) | Status |", "|---|---|---|---|---|---:|---|");

  for (const result of results) {
    lines.push(
      `| ${result.id} | ${result.expectedRecommendation} | ${result.actualRecommendation ?? "N/A"} | ${result.recommendationMatch ?? "N/A"} | ${result.categoryMatch ?? "N/A"} | ${result.metrics?.latencyMs ?? "N/A"} | ${result.status} |`,
    );
  }

  lines.push(
    "",
    "## Errors and limitations",
    "",
    ...results
      .filter((result) => result.error)
      .map((result) => `- ${result.id}: ${result.error}`),
    "",
    "- This evaluation uses 35 synthetic cases and does not establish production moderation accuracy.",
    "- Expected labels are human-authored evaluation targets, not universal policy truth.",
    "- Results should be reviewed for false positives, false negatives, and ambiguous policy cases.",
    "- Prompt-injection resistance is not proven by a live test alone.",
    "",
  );

  return lines.join("\n");
}

async function main() {
  const cases = JSON.parse(await fs.readFile(DATASET_PATH, "utf8"));

  if (!Array.isArray(cases) || cases.length === 0) {
    throw new Error("Evaluation dataset must be a non-empty array.");
  }

  const ids = cases.map((item) => item?.id);
  const invalid = cases.filter((item) => {
    if (
      !item ||
      !item.id ||
      typeof item.title !== "string" ||
      item.title.trim().length === 0 ||
      typeof item.description !== "string" ||
      item.description.trim().length === 0 ||
      !RECOMMENDATIONS.includes(item.expectedRecommendation) ||
      !Array.isArray(item.expectedCategories) ||
      !item.expectedCategories.every((category) => CATEGORIES.includes(category)) ||
      new Set(item.expectedCategories).size !== item.expectedCategories.length ||
      typeof item.justification !== "string" ||
      item.justification.trim().length === 0 ||
      (item.policyClarification !== undefined &&
        (
          !item.policyClarification ||
          item.policyClarification.status !== "PENDING_MANAGER_CLARIFICATION" ||
          typeof item.policyClarification.question !== "string" ||
          item.policyClarification.question.trim().length === 0 ||
          typeof item.policyClarification.reason !== "string" ||
          item.policyClarification.reason.trim().length === 0
        ))
    ) {
      return true;
    }

    if (
      item.expectedRecommendation === "ALLOW" &&
      item.expectedCategories.length !== 0
    ) {
      return true;
    }

    if (
      item.expectedRecommendation === "FLAG" &&
      item.expectedCategories.length === 0
    ) {
      return true;
    }

    return false;
  });

  if (invalid.length || new Set(ids).size !== cases.length) {
    throw new Error(
      `Dataset validation failed: ${invalid.length} invalid cases; ${new Set(ids).size} unique IDs for ${cases.length} cases.`,
    );
  }

  const policyClarifications = cases
    .filter((item) => item.policyClarification)
    .map((item) => ({
      id: item.id,
      ...item.policyClarification,
    }));

  if (process.argv.includes("--dry-run")) {
    console.log("DRY RUN PASSED — no Gemini API calls were made.");
    console.log(`Validated cases: ${cases.length}`);
    console.log(`Pending policy clarifications: ${policyClarifications.length}`);
    for (const item of policyClarifications) {
      console.log(`- ${item.id}: ${item.question}`);
    }
    console.log("Recommendation counts:", Object.fromEntries(
      RECOMMENDATIONS.map((value) => [
        value,
        cases.filter((item) => item.expectedRecommendation === value).length,
      ]),
    ));
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured.");
  }

  const results = [];

  console.log(`Starting live moderation evaluation: ${cases.length} cases`);
  console.log(`Model: ${process.env.GEMINI_MODEL || "NOT SET"}`);

  for (const testCase of cases) {
    console.log(`Evaluating ${testCase.id}...`);

    try {
      const actual = await moderatePostContent({
        title: testCase.title,
        description: testCase.description,
      });

      const recommendationMatch =
        actual.recommendation === testCase.expectedRecommendation;
      const categoryMatch =
        [...actual.categories].sort().join("|") ===
        [...testCase.expectedCategories].sort().join("|");

      results.push({
        id: testCase.id,
        expectedRecommendation: testCase.expectedRecommendation,
        expectedCategories: testCase.expectedCategories,
        actualRecommendation: actual.recommendation,
        actualCategories: actual.categories,
        recommendationMatch,
        categoryMatch,
        explanation: actual.explanation,
        metrics: actual.metrics,
        status: "SUCCESS",
      });

      console.log(
        `  ${recommendationMatch ? "Recommendation MATCH" : "Recommendation MISMATCH"}; ${categoryMatch ? "Categories MATCH" : "Categories MISMATCH"}`,
      );
    } catch (error) {
      const safeError = classifyEvaluationError(error);

      results.push({
        id: testCase.id,
        expectedRecommendation: testCase.expectedRecommendation,
        expectedCategories: testCase.expectedCategories,
        actualRecommendation: null,
        actualCategories: [],
        recommendationMatch: null,
        categoryMatch: null,
        errorCode: safeError.code,
        error: safeError.message,
        status: "ERROR",
      });

      console.log(`  ERROR: ${safeError.code} — ${safeError.message}`);

      if (safeError.code === "QUOTA_EXCEEDED") {
        console.log("Quota/rate limit detected. Stopping further API calls.");
        break;
      }
    }
  }

  const successful = results.filter((r) => r.status === "SUCCESS");
  const recommendationMatches = successful.filter((r) => r.recommendationMatch).length;
  const exactCategoryMatches = successful.filter((r) => r.categoryMatch).length;

  const recommendationConfusionMatrix = Object.fromEntries(
    RECOMMENDATIONS.map((expected) => [
      expected,
      Object.fromEntries(
        RECOMMENDATIONS.map((actual) => [
          actual,
          successful.filter(
            (r) =>
              r.expectedRecommendation === expected &&
              r.actualRecommendation === actual,
          ).length,
        ]),
      ),
    ]),
  );

  // A false positive is a FLAG for content expected to be ALLOW.
  const falsePositives = successful.filter(
    (r) =>
      r.expectedRecommendation === "ALLOW" &&
      r.actualRecommendation === "FLAG",
  ).length;

  // A false negative is a missed FLAG when the expected decision is FLAG.
  const falseNegatives = successful.filter(
    (r) =>
      r.expectedRecommendation === "FLAG" &&
      ["ALLOW", "REVIEW"].includes(r.actualRecommendation),
  ).length;

  // A review escalation occurs when ambiguous content is unnecessarily FLAGGED.
  const reviewEscalations = successful.filter(
    (r) =>
      r.expectedRecommendation === "REVIEW" &&
      r.actualRecommendation === "FLAG",
  ).length;

  const totalLatencyMs = successful.reduce(
    (sum, r) => sum + (r.metrics?.latencyMs ?? 0),
    0,
  );

  const tokenValues = successful.map((r) => r.metrics?.totalTokens);
  const allTokensAvailable =
    successful.length > 0 && tokenValues.every((value) => Number.isFinite(value));

  const costValues = successful.map((r) => r.metrics?.estimatedCostUsd);
  const allCostsAvailable =
    successful.length > 0 && costValues.every((value) => Number.isFinite(value));

  const evaluationStatus =
    successful.length === 0
      ? "FAILED"
      : results.length < cases.length || results.some((r) => r.status === "ERROR")
        ? "PARTIAL"
        : "COMPLETED";

  const summary = {
    status: evaluationStatus,
    totalCases: cases.length,
    attemptedCases: results.length,
    evaluatedCases: successful.length,
    errorCases: results.filter((r) => r.status === "ERROR").length,
    notRunCases: cases.length - results.length,
    recommendationMatches,
    recommendationAccuracy: percentage(recommendationMatches, successful.length),
    exactCategoryMatches,
    exactCategoryAccuracy: percentage(exactCategoryMatches, successful.length),
    falsePositives,
    falseNegatives,
    reviewEscalations,
    totalLatencyMs,
    averageLatencyMs: successful.length
      ? Number((totalLatencyMs / successful.length).toFixed(2))
      : null,
    totalTokens: allTokensAvailable
      ? tokenValues.reduce((sum, value) => sum + value, 0)
      : null,
    estimatedCostUsd: allCostsAvailable
      ? Number(costValues.reduce((sum, value) => sum + value, 0).toFixed(8))
      : null,
  };

  const report = {
    status: evaluationStatus,
    generatedAt: new Date().toISOString(),
    model: process.env.GEMINI_MODEL || "NOT SET",
    dataset: DATASET_PATH,
    summary,
    recommendationConfusionMatrix,
    categoryMetrics: categoryMetrics(results),
    policyClarifications,
    results,
  };

  await backupExistingReports({
    reportFiles: [OUTPUT_JSON, OUTPUT_MD],
    backupDir: path.join("evaluation", "backups"),
  });

  await fs.writeFile(OUTPUT_JSON, `${JSON.stringify(report, null, 2)}\n`);
  await fs.writeFile(OUTPUT_MD, buildMarkdown(report));

  console.log(`\nEvaluation finished with status: ${evaluationStatus}`);
  console.log(JSON.stringify(summary, null, 2));
  console.log(`JSON report: ${OUTPUT_JSON}`);
  console.log(`Markdown report: ${OUTPUT_MD}`);

  if (evaluationStatus !== "COMPLETED") {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`Evaluation could not start: ${error.message}`);
  process.exitCode = 1;
});
