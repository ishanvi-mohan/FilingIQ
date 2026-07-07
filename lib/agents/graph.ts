// LangGraph graph assembly for FilingIQ's agentic RAG pipeline.
//
// Graph topology:
//
//   START
//     │
//     ▼
//   retrieve          ← LLM formulates sub-queries → Voyage embeds → top-k chunks
//     │
//     ├──► extractKpi      ┐
//     ├──► extractRisk     ├─ parallel fan-out (each sees only its own chunks)
//     └──► extractGuidance ┘
//                          │
//                          ▼
//                     orchestrate   ← checks grounding scores per category
//                          │
//              ┌───────────┴───────────┐
//        score OK                  score < 0.7 (and retries left)
//              │                        │
//             END               retrieve (broadened, retry categories only)
//
// The cycle (retrieve → extract → orchestrate → retrieve) is what separates
// an agentic system from a fixed DAG.

import { StateGraph, START, END } from "@langchain/langgraph";
import { FilingIQState } from "./state";
import { retrievalNode } from "./nodes/retrieval";
import { extractKpiNode, extractRiskNode, extractGuidanceNode } from "./nodes/extraction";
import { orchestratorNode, orchestratorRouter } from "./nodes/orchestrator";

function buildGraph() {
  const graph = new StateGraph(FilingIQState)
    // ── nodes ────────────────────────────────────────────────────────────────
    .addNode("retrieve", retrievalNode)
    .addNode("extractKpi", extractKpiNode)
    .addNode("extractRisk", extractRiskNode)
    .addNode("extractGuidance", extractGuidanceNode)
    .addNode("orchestrate", orchestratorNode)

    // ── edges: start → retrieve ───────────────────────────────────────────
    .addEdge(START, "retrieve")

    // ── edges: retrieve → parallel extraction fan-out ─────────────────────
    .addEdge("retrieve", "extractKpi")
    .addEdge("retrieve", "extractRisk")
    .addEdge("retrieve", "extractGuidance")

    // ── edges: extraction fan-in → orchestrate ────────────────────────────
    .addEdge("extractKpi", "orchestrate")
    .addEdge("extractRisk", "orchestrate")
    .addEdge("extractGuidance", "orchestrate")

    // ── conditional edge: orchestrate → retry or end ──────────────────────
    .addConditionalEdges("orchestrate", orchestratorRouter, {
      retrieve: "retrieve",
      [END]: END,
    });

  return graph.compile();
}

// Singleton — compiled once per process (warm lambda re-use).
let _graph: ReturnType<typeof buildGraph> | null = null;

export function getGraph() {
  if (!_graph) _graph = buildGraph();
  return _graph;
}

// ── Result shaping ────────────────────────────────────────────────────────────

import type { FilingIQStateType } from "./state";
import type { AnalysisResult } from "../types";

export function stateToResult(state: FilingIQStateType): AnalysisResult {
  const totalItems =
    state.kpis.length + state.risks.length + state.guidance.length;
  const verifiedItems = [
    ...state.kpis,
    ...state.risks,
    ...state.guidance,
  ].filter((i) => i.verified).length;

  return {
    company: state.company,
    summary: state.summary,
    sentiment: state.sentiment,
    sentiment_rationale: state.sentimentRationale,
    kpis: state.kpis,
    risks: state.risks,
    guidance: state.guidance,
    grounding: {
      total: totalItems,
      verified: verifiedItems,
      score: totalItems === 0 ? 1 : verifiedItems / totalItems,
    },
  };
}
