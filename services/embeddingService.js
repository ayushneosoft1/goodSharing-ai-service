import { GoogleGenAI } from "@google/genai";

export const EMBEDDING_MODEL =
  process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";

export const EMBEDDING_DIMENSIONS = 768;

export const MAX_EMBEDDING_TOKENS = 2048;

export const EMBEDDING_TASK_TYPES = Object.freeze({
  DOCUMENT: "RETRIEVAL_DOCUMENT",
  QUERY: "RETRIEVAL_QUERY",
});

const DEFAULT_TIMEOUT_MS = 30000;

function validateInput(text, taskType, title, timeoutMs) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Embedding text must be a non-empty string");
  }

  if (!Object.values(EMBEDDING_TASK_TYPES).includes(taskType)) {
    throw new Error("Unsupported embedding task type");
  }

  if (
    title !== undefined &&
    (taskType !== EMBEDDING_TASK_TYPES.DOCUMENT ||
      typeof title !== "string" ||
      !title.trim())
  ) {
    throw new Error("A valid title is only supported for document embeddings");
  }

  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) {
    throw new Error("Invalid embedding timeout");
  }
}

async function validateTokenLimit(ai, text, title, timeoutMs) {
  const countableText = title ? `${title}\n${text}` : text;
  const abortSignal = AbortSignal.timeout(timeoutMs);
  let timeoutHandle;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(
      () => reject(new Error("Embedding token count request timed out")),
      timeoutMs,
    );
  });
  try {
    const response = await Promise.race([
      ai.models.countTokens({
        model: EMBEDDING_MODEL,
        contents: countableText,
        config: { abortSignal },
      }),
      timeoutPromise,
    ]);
    const totalTokens = response?.totalTokens;
    if (!Number.isInteger(totalTokens) || totalTokens < 0) {
      throw new Error("Embedding token count response was invalid");
    }
    if (totalTokens > MAX_EMBEDDING_TOKENS) {
      throw new Error("Embedding input exceeds the 2048-token limit");
    }
  } catch (error) {
    if (
      error?.message === "Embedding input exceeds the 2048-token limit" ||
      error?.message === "Embedding token count response was invalid"
    )
      throw error;
    if (
      abortSignal.aborted ||
      error?.message === "Embedding token count request timed out" ||
      error?.name === "AbortError"
    )
      throw new Error("Embedding token count request timed out");
    throw new Error("Embedding token count request failed");
  } finally {
    clearTimeout(timeoutHandle);
  }
}

export async function generateEmbedding(
  text,
  {
    taskType = EMBEDDING_TASK_TYPES.QUERY,
    title,
    client,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {},
) {
  validateInput(text, taskType, title, timeoutMs);

  if (!client && !process.env.GEMINI_API_KEY) {
    throw new Error("AI provider is not configured");
  }

  const ai =
    client ??
    new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        timeout: timeoutMs,
        retryOptions: { attempts: 1 },
      },
    });

  await validateTokenLimit(ai, text, title, timeoutMs);

  const startedAt = Date.now();
  const abortSignal = AbortSignal.timeout(timeoutMs);

  let timeoutHandle;
  let response;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutHandle = setTimeout(() => {
      reject(new Error("Embedding provider request timed out"));
    }, timeoutMs);
  });

  try {
    const providerPromise = ai.models.embedContent({
      model: EMBEDDING_MODEL,
      contents: text,
      config: {
        taskType,
        outputDimensionality: EMBEDDING_DIMENSIONS,
        abortSignal,
        ...(title ? { title } : {}),
      },
    });

    response = await Promise.race([providerPromise, timeoutPromise]);
  } catch (error) {
    if (
      abortSignal.aborted ||
      error?.message === "Embedding provider request timed out" ||
      error?.name === "AbortError"
    ) {
      throw new Error("Embedding provider request timed out");
    }

    throw new Error("Embedding provider request failed");
  } finally {
    clearTimeout(timeoutHandle);
  }

  const embeddingResult = response?.embeddings?.[0];
  const values = embeddingResult?.values;

  if (
    response?.truncated === true ||
    embeddingResult?.statistics?.truncated === true
  ) {
    throw new Error("Embedding input was truncated");
  }

  if (!Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS) {
    throw new Error("Embedding provider returned invalid dimensions");
  }

  if (!values.every((value) => Number.isFinite(value))) {
    throw new Error("Embedding provider returned invalid vector values");
  }

  const tokenCount =
    embeddingResult.statistics?.tokenCount ??
    response.usageMetadata?.promptTokenCount ??
    null;

  return {
    embedding: values,
    model: EMBEDDING_MODEL,
    dimensions: EMBEDDING_DIMENSIONS,
    tokenCount: Number.isFinite(tokenCount) ? tokenCount : null,
    latencyMs: Date.now() - startedAt,
  };
}
