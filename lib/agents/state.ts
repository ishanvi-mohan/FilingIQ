// LangGraph state definition for the FilingIQ multi-agent pipeline.
//
// The Annotation.Root pattern gives LangGraph the merge/reducer semantics it
// needs to correctly combine partial state updates from parallel nodes.

import { Annotation } from "@langchain/langgraph";
import type { VectorStore } from "../vectorstore";
import type { Kpi, RiskFactor, GuidanceItem, Grounded } from "../types";

export type GroundedKpi = Kpi & Grounded & { sourceChunkId?: string };
export type GroundedRisk = RiskFactor & Grounded & { sourceChunkId?: string };
export type GroundedGuidance = GuidanceItem & Grounded & { sourceChunkId?: string };

// Retry cap per category — keeps the system within the Vercel maxDuration.
export const MAX_RETRIES = 1;
// Grounding score threshold below which the orchestrator triggers a retry.
export const RETRY_THRESHOLD = 0.7;

export const FilingIQState = Annotation.Root({
  // ── inputs ────────────────────────────────────────────────────────────────
  /** Raw document corpus — each entry is the full text of one uploaded doc. */
  documents: Annotation<Array<{ docId: string; docName: string; text: string }>>({
    reducer: (_, b) => b,
    default: () => [],
  }),

  /** Built once after chunking + embedding; passed through the whole graph. */
  vectorStore: Annotation<VectorStore | null>({
    reducer: (_, b) => b,
    default: () => null,
  }),

  // ── per-category retrieved context ────────────────────────────────────────
  kpiChunks: Annotation<string[]>({
    reducer: (_, b) => b,
    default: () => [],
  }),
  riskChunks: Annotation<string[]>({
    reducer: (_, b) => b,
    default: () => [],
  }),
  guidanceChunks: Annotation<string[]>({
    reducer: (_, b) => b,
    default: () => [],
  }),

  // ── retrieved chunk metadata (for citations) ─────────────────────────────
  kpiChunkMeta: Annotation<Array<{ id: string; docName: string; section: string | null; charOffset: number }>>({
    reducer: (_, b) => b,
    default: () => [],
  }),
  riskChunkMeta: Annotation<Array<{ id: string; docName: string; section: string | null; charOffset: number }>>({
    reducer: (_, b) => b,
    default: () => [],
  }),
  guidanceChunkMeta: Annotation<Array<{ id: string; docName: string; section: string | null; charOffset: number }>>({
    reducer: (_, b) => b,
    default: () => [],
  }),

  // ── extraction results ────────────────────────────────────────────────────
  company: Annotation<string | undefined>({
    reducer: (_, b) => b,
    default: () => undefined,
  }),
  summary: Annotation<string>({
    reducer: (_, b) => b,
    default: () => "",
  }),
  sentiment: Annotation<"positive" | "neutral" | "negative">({
    reducer: (_, b) => b,
    default: () => "neutral",
  }),
  sentimentRationale: Annotation<string>({
    reducer: (_, b) => b,
    default: () => "",
  }),
  kpis: Annotation<GroundedKpi[]>({
    reducer: (_, b) => b,
    default: () => [],
  }),
  risks: Annotation<GroundedRisk[]>({
    reducer: (_, b) => b,
    default: () => [],
  }),
  guidance: Annotation<GroundedGuidance[]>({
    reducer: (_, b) => b,
    default: () => [],
  }),

  // ── grounding scores (0..1) per category ─────────────────────────────────
  kpiScore: Annotation<number>({
    reducer: (_, b) => b,
    default: () => 1,
  }),
  riskScore: Annotation<number>({
    reducer: (_, b) => b,
    default: () => 1,
  }),
  guidanceScore: Annotation<number>({
    reducer: (_, b) => b,
    default: () => 1,
  }),

  // ── retry counters ────────────────────────────────────────────────────────
  kpiRetries: Annotation<number>({
    reducer: (_, b) => b,
    default: () => 0,
  }),
  riskRetries: Annotation<number>({
    reducer: (_, b) => b,
    default: () => 0,
  }),
  guidanceRetries: Annotation<number>({
    reducer: (_, b) => b,
    default: () => 0,
  }),

  // ── orchestrator decision ─────────────────────────────────────────────────
  /** Which categories need a retrieval retry. Empty = we are done. */
  retryCategories: Annotation<Array<"kpi" | "risk" | "guidance">>({
    reducer: (_, b) => b,
    default: () => [],
  }),
});

export type FilingIQStateType = typeof FilingIQState.State;
