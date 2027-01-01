import "dotenv/config";

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { createDatabasePool } from "../db/pool.js";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  EMBEDDING_TASK_TYPES,
  generateEmbedding,
} from "../services/embeddingService.js";
import { upsertPostEmbedding } from "../services/embeddingRepository.js";
import {
  createSemanticSearchService,
  DEFAULT_MINIMUM_SIMILARITY,
} from "../services/semanticSearchService.js";

const VERSION = "v1";
const LIMIT = 5;
const EVALUATION_ENV = "GS_AI_004_EVALUATION_DATABASE_URL";

function contentHash(title, description) {
  return createHash("sha256")
    .update(JSON.stringify([title, description]), "utf8")
    .digest("hex");
}

function tokenize(value) {
  return new Set(
    value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [],
  );
}

function keywordSearch(query, posts, category) {
  const queryTokens = tokenize(query);

  return posts
    .filter((post) => !category || post.category === category)
    .map((post) => {
      const postTokens = tokenize(`${post.title} ${post.description}`);
      let overlap = 0;

      for (const token of queryTokens) {
        if (postTokens.has(token)) overlap += 1;
      }

      return { id: post.id, overlap };
    })
    .filter((item) => item.overlap > 0)
    .sort((a, b) => {
      if (a.overlap !== b.overlap) return b.overlap - a.overlap;
      if (BigInt(a.id) < BigInt(b.id)) return -1;
      if (BigInt(a.id) > BigInt(b.id)) return 1;
      return 0;
    })
    .slice(0, LIMIT)
    .map(({ id }) => ({ id }));
}

function evaluate(results, expectedIds) {
  const expected = new Set(expectedIds);
  const returned = results.map((result) => result.id);
  const relevant = returned.filter((id) => expected.has(id));
  const irrelevant = returned.filter((id) => !expected.has(id));
  const missed = expectedIds.filter((id) => !returned.includes(id));

  return {
    results,
    relevantIds: relevant,
    irrelevantIds: irrelevant,
    missedIds: missed,
    precisionAt5: relevant.length / LIMIT,
    recallAt5: expectedIds.length
      ? relevant.length / expectedIds.length
      : null,
    noMatchCorrect: expectedIds.length === 0
      ? returned.length === 0
      : null,
  };
}

function average(rows, selector) {
  const values = rows.map(selector).filter(Number.isFinite);
  return values.length
    ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4))
    : null;
}

function buildThresholdSweep(rows) {
  if (!Array.isArray(rows)) {
    throw new Error("Saved report must contain a perQuery array.");
  }

  for (const [index, row] of rows.entries()) {
    if (
      !row ||
      !Array.isArray(row.expectedIds) ||
      !row.semantic ||
      !Array.isArray(row.semantic.results)
    ) {
      throw new Error(`Invalid perQuery row at index ${index}.`);
    }

    for (const result of row.semantic.results) {
      if (
        !result ||
        (typeof result.id !== "string" && typeof result.id !== "number") ||
        !Number.isFinite(result.similarity)
      ) {
        throw new Error(`Invalid semantic result in perQuery row ${index}.`);
      }
    }
  }

  return [0.30, 0.35, 0.40, 0.45, 0.50, 0.55, 0.60, 0.65, 0.70, 0.75, 0.80, 0.85, 0.90].map((threshold) => {
    const evaluatedRows = rows.map((row) => ({
      ...row,
      thresholdedSemantic: evaluate(
        row.semantic.results
          .filter((result) => result.similarity >= threshold)
          .map(({ id, similarity }) => ({ id, similarity })),
        row.expectedIds,
      ),
    }));
    const nonEmptyRows = evaluatedRows.filter(
      (row) => row.expectedIds.length > 0,
    );
    const noMatchRows = evaluatedRows.filter(
      (row) => row.expectedIds.length === 0,
    );
    const results = evaluatedRows.map((row) => row.thresholdedSemantic);

    return {
      threshold,
      candidateScope: "existing top-five semantic candidates only",
      macroPrecisionAt5: average(
        nonEmptyRows,
        (row) => row.thresholdedSemantic.precisionAt5,
      ),
      macroRecallAt5: average(
        nonEmptyRows,
        (row) => row.thresholdedSemantic.recallAt5,
      ),
      relevantResults: results.reduce(
        (sum, result) => sum + result.relevantIds.length, 0,
      ),
      irrelevantResults: results.reduce(
        (sum, result) => sum + result.irrelevantIds.length, 0,
      ),
      missedRelevantPosts: results.reduce(
        (sum, result) => sum + result.missedIds.length, 0,
      ),
      noMatchCorrect: noMatchRows.filter(
        (row) => row.thresholdedSemantic.noMatchCorrect,
      ).length,
      noMatchTotal: noMatchRows.length,
      noMatchQueriesWithFalsePositives: noMatchRows.filter(
        (row) => row.thresholdedSemantic.irrelevantIds.length > 0,
      ).length,
    };
  });
}

async function analyzeSavedReport(filePath) {
  if (!filePath) {
    throw new Error("Usage: node evaluation/run-semantic-search-evaluation.js --analyze <saved-report.json>");
  }

  const savedReport = JSON.parse(await readFile(filePath, "utf8"));
  const thresholdSweep = buildThresholdSweep(savedReport.perQuery);

  console.log(JSON.stringify({
    mode: "offline-threshold-analysis",
    sourceFile: filePath,
    queryCount: savedReport.perQuery.length,
    candidateScope: "saved per-query top-five candidates; no database or provider calls",
    thresholdSweep,
  }, null, 2));
}

function validateDatabaseUrl() {
  const raw = process.env[EVALUATION_ENV];

  if (!raw?.trim()) {
    throw new Error(`${EVALUATION_ENV} must be explicitly configured.`);
  }

  let evaluation;
  try {
    evaluation = new URL(raw);
  } catch {
    throw new Error(`${EVALUATION_ENV} is not a valid database URL.`);
  }

  const databaseName = decodeURIComponent(evaluation.pathname.replace(/^\/+/, ""));

  if (!/(^|[_-])eval(uation)?([_-]|$)/i.test(databaseName)) {
    throw new Error("Evaluation database name must contain eval or evaluation.");
  }

  if (process.env.DATABASE_URL) {
    let development;
    try {
      development = new URL(process.env.DATABASE_URL);
    } catch {
      throw new Error("DATABASE_URL could not be validated safely.");
    }

    const developmentName = decodeURIComponent(
      development.pathname.replace(/^\/+/, ""),
    );

    if (
      evaluation.hostname === development.hostname &&
      evaluation.port === development.port &&
      databaseName === developmentName
    ) {
      throw new Error("Evaluation database must differ from DATABASE_URL.");
    }
  }

  return raw;
}

async function main() {
  const analyzeIndex = process.argv.indexOf("--analyze");
  if (analyzeIndex !== -1) {
    await analyzeSavedReport(process.argv[analyzeIndex + 1]);
    return;
  }

  if (!process.argv.includes("--live")) {
    console.log(
      "Live evaluation is disabled by default.\n" +
      "After separate approval and evaluation DB setup, run:\n" +
      "node evaluation/run-semantic-search-evaluation.js --live",
    );
    return;
  }

  const connectionString = validateDatabaseUrl();

  if (!process.env.GEMINI_API_KEY?.trim()) {
    throw new Error("GEMINI_API_KEY is required for live evaluation.");
  }

  const dataset = JSON.parse(
    await readFile(new URL("./semantic-search-cases.json", import.meta.url), "utf8"),
  );

  if (
    !Array.isArray(dataset.posts) ||
    dataset.posts.length < 30 ||
    !Array.isArray(dataset.queries) ||
    dataset.queries.length < 20
  ) {
    throw new Error("Dataset requires at least 30 posts and 20 queries.");
  }

  const allowedTypes = [
    "english",
    "hindi",
    "cross_language",
    "paraphrase",
    "no_match",
  ];

  if (dataset.queries.some((query) =>
    !allowedTypes.includes(query.type) ||
    typeof query.query !== "string" ||
    !Array.isArray(query.expectedRelevantPostIds)
  )) {
    throw new Error("Dataset contains invalid query definitions.");
  }

  const pool = createDatabasePool({ connectionString });

  try {
    console.log("Starting GS-AI-004 live evaluation.");
    console.log(`Synthetic posts: ${dataset.posts.length}`);
    console.log(`Queries: ${dataset.queries.length}`);
    console.log(`Embedding model: ${EMBEDDING_MODEL}`);
    console.log("Only synthetic-post upserts will be performed.");
    console.log("No migrations, table creation, truncation or deletion.");

    let documentTokens = 0;

    // Production sync format: trimmed title, two newlines, trimmed description.
    for (const post of dataset.posts) {
      const title = post.title.trim();
      const description = post.description.trim();
      const documentText = `${title}\n\n${description}`;

      const generated = await generateEmbedding(documentText, {
        taskType: EMBEDDING_TASK_TYPES.DOCUMENT,
        title,
      });

      await upsertPostEmbedding(pool, {
        postId: post.id,
        category: post.category,
        contentHash: contentHash(title, description),
        embedding: generated.embedding,
        model: EMBEDDING_MODEL,
        version: VERSION,
        sourceUpdatedAt: null,
      });

      if (Number.isFinite(generated.tokenCount)) {
        documentTokens += generated.tokenCount;
      }
    }

    // Synthetic verifier: this does not test real Posts Service authorization.
    const postsById = new Map(dataset.posts.map((post) => [post.id, post]));

    const postsClient = {
      async verifyPosts({ postIds }) {
        return {
          posts: postIds
            .map((id) => postsById.get(id))
            .filter(Boolean)
            .map((post) => ({ ...post, isDeleted: false })),
        };
      },
    };

    const searchService = createSemanticSearchService({
      pool,
      postsClient,
    });

    let queryTokens = 0;
    const rows = [];

    for (const item of dataset.queries) {
      const response = await searchService.searchPosts({
        query: item.query,
        category: item.category,
        limit: LIMIT,
        bearerToken: "Bearer synthetic-evaluation-only",
      });

      if (Number.isFinite(response.metrics.inputTokens)) {
        queryTokens += response.metrics.inputTokens;
      }

      const semantic = evaluate(
        response.results.map((result) => ({
          id: result.id,
          similarity: result.similarity,
        })),
        item.expectedRelevantPostIds,
      );

      const keyword = evaluate(
        keywordSearch(item.query, dataset.posts, item.category),
        item.expectedRelevantPostIds,
      );

      rows.push({
        queryId: item.id,
        type: item.type,
        category: item.category ?? null,
        expectedIds: item.expectedRelevantPostIds,
        semantic,
        keyword,
        semanticLatencyMs: response.metrics.latencyMs,
        embeddingLatencyMs: response.metrics.embeddingLatencyMs,
      });
    }

    const nonEmpty = rows.filter((row) => row.expectedIds.length > 0);
    const noMatch = rows.filter((row) => row.expectedIds.length === 0);

    function summaryFor(key) {
      return {
        macroPrecisionAt5: average(nonEmpty, (row) => row[key].precisionAt5),
        macroRecallAt5: average(nonEmpty, (row) => row[key].recallAt5),
        relevantResults: rows.reduce(
          (sum, row) => sum + row[key].relevantIds.length, 0,
        ),
        irrelevantResults: rows.reduce(
          (sum, row) => sum + row[key].irrelevantIds.length, 0,
        ),
        missedRelevantPosts: rows.reduce(
          (sum, row) => sum + row[key].missedIds.length, 0,
        ),
        noMatchCorrect: noMatch.filter(
          (row) => row[key].noMatchCorrect,
        ).length,
        noMatchTotal: noMatch.length,
      };
    }

    const thresholdSweep = buildThresholdSweep(rows);

    const report = {
      dataset: {
        version: dataset.datasetVersion,
        postCount: dataset.posts.length,
        queryCount: dataset.queries.length,
        queryTypes: Object.fromEntries(
          allowedTypes.map((type) => [
            type,
            dataset.queries.filter((query) => query.type === type).length,
          ]),
        ),
      },
      configuration: {
        model: EMBEDDING_MODEL,
        embeddingVersion: VERSION,
        dimensions: EMBEDDING_DIMENSIONS,
        topK: LIMIT,
        similarity: "1 - cosine distance",
        minimumSimilarity: DEFAULT_MINIMUM_SIMILARITY,
      },
      usage: { documentTokens, queryTokens },
      semanticSearch: summaryFor("semantic"),
      thresholdSweep,
      keywordBaseline: summaryFor("keyword"),
      methodology: {
        keyword:
          "Unicode letter/number token overlap, lowercase, no stemming, synonym expansion, stop-word removal or translation; zero-overlap results excluded.",
        precisionAt5:
          "Relevant returned posts divided by 5, even if fewer than five results are returned.",
        recallAt5:
          "Relevant returned posts divided by expected relevant post count.",
        noMatch:
          "Correct only when no results are returned. Semantic search applies a configurable minimum similarity threshold (current service default 0.63); false positives remaining after thresholding are reported.",
        verification:
          "Uses an in-memory synthetic Posts verifier, not the real Posts Service or requester visibility checks.",
        limitations:
          "Synthetic corpus only. This evaluation does not establish production-wide accuracy or a statistically reliable threshold. No threshold is tuned by this runner.",
      },
      perQuery: rows,
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(`Evaluation failed: ${error.message}`);
  process.exitCode = 1;
});
