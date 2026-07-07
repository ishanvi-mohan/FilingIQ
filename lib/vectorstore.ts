// In-memory vector store — built fresh per request, no persistence needed.
//
// This matches the existing "zero-database, stateless" design.
// Retrieval is cosine similarity. For the corpus sizes we handle (a few
// hundred chunks per request), a flat scan is fast enough and simpler to
// reason about than an approximate-nearest-neighbour index.
//
// A persistent store (pgvector, Pinecone) is the obvious v2 extension when
// cross-session / cross-user corpora are needed.

import type { Chunk } from "./chunking";

export interface EmbeddedChunk extends Chunk {
  embedding: number[];
}

export interface VectorStore {
  chunks: EmbeddedChunk[];
}

export function buildVectorStore(chunks: EmbeddedChunk[]): VectorStore {
  return { chunks };
}

/**
 * Cosine similarity between two equal-length vectors.
 */
function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Retrieve the top-k most similar chunks for a given query embedding.
 * Returns chunks sorted descending by similarity score.
 */
export function retrieve(
  store: VectorStore,
  queryEmbedding: number[],
  topK: number = 5
): Array<EmbeddedChunk & { score: number }> {
  const scored = store.chunks.map((chunk) => ({
    ...chunk,
    score: cosineSimilarity(queryEmbedding, chunk.embedding),
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

/**
 * Retrieve chunks for multiple queries at once, deduplicating by chunk id.
 * Useful when the retrieval agent issues several sub-queries per category.
 */
export function retrieveMultiQuery(
  store: VectorStore,
  queryEmbeddings: number[][],
  topKPerQuery: number = 4
): Array<EmbeddedChunk & { score: number }> {
  const seen = new Map<string, EmbeddedChunk & { score: number }>();

  for (const qEmb of queryEmbeddings) {
    const results = retrieve(store, qEmb, topKPerQuery);
    for (const r of results) {
      // Keep the highest score if a chunk appears across multiple queries.
      const existing = seen.get(r.id);
      if (!existing || r.score > existing.score) {
        seen.set(r.id, r);
      }
    }
  }

  const merged = Array.from(seen.values());
  merged.sort((a, b) => b.score - a.score);
  return merged;
}
