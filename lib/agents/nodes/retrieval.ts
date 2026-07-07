// Retrieval agent node.
//
// What makes this "agentic" vs a plain similarity search:
//   The node makes a small LLM call whose *only* job is query decomposition —
//   turning "find KPIs" into 2-3 targeted sub-queries (e.g. "revenue figures",
//   "margin percentages", "segment breakdowns") before hitting the vector store.
//   This is the step that distinguishes agentic retrieval from a static query.
//
// On retry (orchestrator decided a category scored below RETRY_THRESHOLD):
//   The broadened flag tells this node to widen top-k and add a fallback query.

import Anthropic from "@anthropic-ai/sdk";
import { embedQueryTexts, embedChunks } from "../../embeddings";
import { retrieveMultiQuery, buildVectorStore } from "../../vectorstore";
import { chunkDocuments } from "../../chunking";
import type { FilingIQStateType } from "../state";

const MODEL = "claude-haiku-4-5-20251001"; // Small, fast model for query formulation.
const TOP_K_NORMAL = 5;
const TOP_K_BROAD = 8; // wider net on retry

interface QueryPlan {
  kpi: string[];
  risk: string[];
  guidance: string[];
}

async function formulateQueries(
  anthropic: Anthropic,
  retryCategories: Array<"kpi" | "risk" | "guidance">
): Promise<QueryPlan> {
  const isRetry = retryCategories.length > 0;

  const prompt = isRetry
    ? `You are a retrieval query planner for financial document analysis.
Formulate 3 targeted search queries for each of these categories that need a retry with broader coverage: ${retryCategories.join(", ")}.
Return ONLY a JSON object with keys "kpi", "risk", "guidance" — each an array of 3 query strings.
Make queries broader than a first attempt: include synonyms and related financial terms.`
    : `You are a retrieval query planner for financial document analysis.
Formulate 2-3 targeted search queries for each category.
Return ONLY a JSON object with keys "kpi", "risk", "guidance" — each an array of 2-3 query strings.

Categories:
- kpi: key financial metrics — revenue, profit, margin, volume, growth rates, user counts, dividends
- risk: risk factors, headwinds, challenges, competition, regulatory, macro
- guidance: forward-looking statements, outlook, targets, expected revenue, planned expansion`;

  const msg = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 512,
    messages: [{ role: "user", content: prompt }],
  });

  const text = msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");

  // Extract JSON from the response (model may wrap it in ```json blocks).
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    // Fallback queries if the model returns malformed output.
    return {
      kpi: ["revenue profit margin", "financial metrics growth", "key performance indicators"],
      risk: ["risk factors headwinds", "competition regulatory", "macro environment challenges"],
      guidance: ["revenue guidance outlook", "forward looking targets", "expansion plans"],
    };
  }

  try {
    return JSON.parse(jsonMatch[0]) as QueryPlan;
  } catch {
    return {
      kpi: ["revenue profit margin", "financial metrics growth"],
      risk: ["risk factors headwinds", "competition regulatory"],
      guidance: ["revenue guidance outlook", "forward looking targets"],
    };
  }
}

/**
 * Retrieval node — called both for the initial pass and retries.
 * On first call: builds the vector store from documents.
 * On retry: re-uses the existing store, widens top-k.
 */
export async function retrievalNode(
  state: FilingIQStateType
): Promise<Partial<FilingIQStateType>> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set.");
  const anthropic = new Anthropic({ apiKey });

  const isRetry = state.retryCategories.length > 0;
  const topK = isRetry ? TOP_K_BROAD : TOP_K_NORMAL;

  // ── Step 1: Build vector store (first call only) ─────────────────────────
  let store = state.vectorStore;
  let company: string | undefined = state.company;

  if (!store) {
    const chunks = chunkDocuments(state.documents);
    const embeddedChunks = await embedChunks(chunks);
    store = buildVectorStore(embeddedChunks);

    // Extract company name from the first non-empty line of the first document.
    // The retrieval agent never fetches header lines, so we grab it here
    // deterministically rather than hoping it lands in a retrieved chunk.
    if (!company) {
      const firstLine = state.documents[0]?.text
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.length > 4);
      if (firstLine) company = firstLine;
    }
  }

  // ── Step 2: Formulate sub-queries via LLM ────────────────────────────────
  const queryPlan = await formulateQueries(anthropic, state.retryCategories);

  // ── Step 3: Batch-embed ALL queries in ONE Voyage API call ──────────────
  // This keeps us within the free-tier rate limit (3 RPM) — one call for
  // document chunks (above) and one call for all queries here, rather than
  // one call per query string.
  const categoriesToFetch: Array<"kpi" | "risk" | "guidance"> =
    isRetry ? state.retryCategories : ["kpi", "risk", "guidance"];

  // Flatten all queries with bookkeeping so we can split results back out.
  const allQueries: string[] = [];
  const catRanges: Record<string, [number, number]> = {};
  for (const cat of categoriesToFetch) {
    const start = allQueries.length;
    allQueries.push(...queryPlan[cat]);
    catRanges[cat] = [start, allQueries.length];
  }

  // Single Voyage call for all query embeddings (inputType "query" baked in
  // via the embedTexts helper — same model, same endpoint, just batched).
  const allQueryEmbeddings = await embedQueryTexts(allQueries);

  const updates: Partial<FilingIQStateType> = { vectorStore: store, company };

  for (const cat of categoriesToFetch) {
    const [start, end] = catRanges[cat];
    const queryEmbeddings = allQueryEmbeddings.slice(start, end);
    const retrieved = retrieveMultiQuery(store, queryEmbeddings, topK);

    const texts = retrieved.map((r) => r.text);
    const meta = retrieved.map((r) => ({
      id: r.id,
      docName: r.docName,
      section: r.section,
      charOffset: r.charOffset,
    }));

    if (cat === "kpi") {
      updates.kpiChunks = texts;
      updates.kpiChunkMeta = meta;
    } else if (cat === "risk") {
      updates.riskChunks = texts;
      updates.riskChunkMeta = meta;
    } else {
      updates.guidanceChunks = texts;
      updates.guidanceChunkMeta = meta;
    }
  }

  return updates;
}
