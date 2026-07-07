// Orchestrator node — the piece that makes this system "agentic" rather than
// a fixed pipeline.
//
// After each extraction pass the orchestrator inspects grounding scores and
// decides whether to trigger a re-retrieval for any category that scored below
// RETRY_THRESHOLD. Without this conditional re-planning step the system is
// just a well-organised pipeline; with it, the graph can adapt its own
// execution path based on intermediate results.
//
// Retry cap: MAX_RETRIES per category (currently 1) keeps wall-clock time
// within the Vercel maxDuration budget.

import { END } from "@langchain/langgraph";
import { RETRY_THRESHOLD, MAX_RETRIES } from "../state";
import type { FilingIQStateType } from "../state";

/**
 * Orchestrator node: updates retry counters and decides which categories need
 * another retrieval pass.
 */
export function orchestratorNode(
  state: FilingIQStateType
): Partial<FilingIQStateType> {
  const toRetry: Array<"kpi" | "risk" | "guidance"> = [];

  if (state.kpiScore < RETRY_THRESHOLD && state.kpiRetries < MAX_RETRIES) {
    toRetry.push("kpi");
  }
  if (state.riskScore < RETRY_THRESHOLD && state.riskRetries < MAX_RETRIES) {
    toRetry.push("risk");
  }
  if (state.guidanceScore < RETRY_THRESHOLD && state.guidanceRetries < MAX_RETRIES) {
    toRetry.push("guidance");
  }

  // Increment retry counters for any categories being retried.
  const kpiRetries = toRetry.includes("kpi") ? state.kpiRetries + 1 : state.kpiRetries;
  const riskRetries = toRetry.includes("risk") ? state.riskRetries + 1 : state.riskRetries;
  const guidanceRetries = toRetry.includes("guidance") ? state.guidanceRetries + 1 : state.guidanceRetries;

  return {
    retryCategories: toRetry,
    kpiRetries,
    riskRetries,
    guidanceRetries,
  };
}

/**
 * Conditional edge function: tells LangGraph where to go after the
 * orchestrator runs.
 *
 * Returns "retrieve" if any category needs a retry, or END otherwise.
 */
export function orchestratorRouter(
  state: FilingIQStateType
): "retrieve" | typeof END {
  return state.retryCategories.length > 0 ? "retrieve" : END;
}
