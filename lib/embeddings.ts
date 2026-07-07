// Voyage AI embedding wrapper.
//
// Uses voyage-3 model — the quality tier recommended for financial/semantic
// retrieval. voyage-3-lite is cheaper but voyage-3 is the right call when
// the retrieved chunks directly determine extraction quality.
//
// Requires VOYAGE_API_KEY in environment.

import { VoyageAIClient } from "voyageai";
import type { Chunk } from "./chunking";

const VOYAGE_MODEL = "voyage-3";
// Voyage rate-limits batch size; 128 is safe for voyage-3.
const BATCH_SIZE = 128;

function getClient(): VoyageAIClient {
  const key = process.env.VOYAGE_API_KEY;
  if (!key) throw new Error("VOYAGE_API_KEY is not set.");
  return new VoyageAIClient({ apiKey: key });
}

/** Retry an async call up to maxAttempts times, with exponential backoff on 429. */
async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 20_000
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e: unknown) {
      lastError = e;
      const msg = e instanceof Error ? e.message : String(e);
      const is429 = msg.includes("429") || msg.includes("rate limit") || msg.includes("Rate limit");
      if (!is429 || attempt === maxAttempts - 1) throw e;
      const delay = baseDelayMs * (attempt + 1);
      console.warn(`Voyage 429 — waiting ${delay / 1000}s before retry ${attempt + 1}/${maxAttempts - 1}…`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastError;
}

/**
 * Embed a list of text strings using Voyage AI.
 * Returns one embedding vector per input string (same order).
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const client = getClient();
  const results: number[][] = [];

  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE);
    const response = await withRetry(() =>
      client.embed({ model: VOYAGE_MODEL, input: batch, inputType: "document" })
    );
    const embeddings = response.data?.map((d) => d.embedding);
    if (!embeddings) throw new Error("Voyage embed returned no data.");
    results.push(...(embeddings as number[][]));
  }

  return results;
}

/**
 * Embed a single query string (uses inputType: "query" for better retrieval).
 */
export async function embedQuery(query: string): Promise<number[]> {
  const client = getClient();
  const response = await withRetry(() =>
    client.embed({ model: VOYAGE_MODEL, input: [query], inputType: "query" })
  );
  const embedding = response.data?.[0]?.embedding as number[] | undefined;
  if (!embedding) throw new Error("Voyage embed returned no data for query.");
  return embedding;
}

/**
 * Batch-embed multiple query strings in ONE API call.
 * Use this instead of calling embedQuery() in a loop — keeps Voyage API
 * call count to a minimum (critical on the free tier's 3 RPM limit).
 */
export async function embedQueryTexts(queries: string[]): Promise<number[][]> {
  if (queries.length === 0) return [];
  const client = getClient();
  const results: number[][] = [];

  for (let i = 0; i < queries.length; i += BATCH_SIZE) {
    const batch = queries.slice(i, i + BATCH_SIZE);
    const response = await withRetry(() =>
      client.embed({ model: VOYAGE_MODEL, input: batch, inputType: "query" })
    );
    const embeddings = response.data?.map((d) => d.embedding);
    if (!embeddings) throw new Error("Voyage embed returned no data.");
    results.push(...(embeddings as number[][]));
  }

  return results;
}

/**
 * Attach embeddings to chunks in-place (mutates and returns for convenience).
 */
export async function embedChunks(
  chunks: Chunk[]
): Promise<(Chunk & { embedding: number[] })[]> {
  const texts = chunks.map((c) => c.text);
  const embeddings = await embedTexts(texts);
  return chunks.map((c, i) => ({ ...c, embedding: embeddings[i] }));
}
