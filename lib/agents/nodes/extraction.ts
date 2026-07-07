// Per-category extraction agent nodes.
//
// What makes this "multi-agent":
//   Three genuinely independent model calls, each scoped to its own retrieved
//   chunks. No cross-contamination — the KPI agent never sees the risk chunks,
//   and vice versa. The orchestrator runs them concurrently via LangGraph's
//   fan-out pattern (addEdge to multiple nodes simultaneously).
//
// Grounding:
//   Each extracted claim carries a verbatim quote. After extraction, the
//   deterministic grounding verifier checks each quote against the *chunk text*
//   (not the full document — the chunk is the source of truth the model saw).

import Anthropic from "@anthropic-ai/sdk";
import { scoreGrounding } from "../../grounding";
import type { FilingIQStateType, GroundedKpi, GroundedRisk, GroundedGuidance } from "../state";
import type { Kpi, RiskFactor, GuidanceItem } from "../../types";

const MODEL = "claude-sonnet-4-6";

// ── Tool schemas (scoped down from the original ANALYSIS_TOOL) ───────────────

const KPI_TOOL: Anthropic.Tool = {
  name: "record_kpis",
  description: "Record key financial metrics found in the provided text.",
  input_schema: {
    type: "object",
    properties: {
      company: { type: "string", description: "Company name and ticker if present." },
      summary: { type: "string", description: "2-3 sentence summary of the financial performance." },
      sentiment: { type: "string", enum: ["positive", "neutral", "negative"] },
      sentiment_rationale: { type: "string" },
      kpis: {
        type: "array",
        items: {
          type: "object",
          properties: {
            metric: { type: "string" },
            value: { type: "string" },
            period: { type: "string" },
            yoy_change: { type: "string" },
            quote: { type: "string", description: "Verbatim sentence from source text stating this metric." },
          },
          required: ["metric", "value", "quote"],
        },
      },
    },
    required: ["summary", "sentiment", "sentiment_rationale", "kpis"],
  },
};

const RISK_TOOL: Anthropic.Tool = {
  name: "record_risks",
  description: "Record risk factors and headwinds found in the provided text.",
  input_schema: {
    type: "object",
    properties: {
      risks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            risk: { type: "string" },
            severity: { type: "string", enum: ["high", "medium", "low"] },
            quote: { type: "string", description: "Verbatim sentence from source text disclosing this risk." },
          },
          required: ["risk", "severity", "quote"],
        },
      },
    },
    required: ["risks"],
  },
};

const GUIDANCE_TOOL: Anthropic.Tool = {
  name: "record_guidance",
  description: "Record forward-looking guidance and outlook statements.",
  input_schema: {
    type: "object",
    properties: {
      guidance: {
        type: "array",
        items: {
          type: "object",
          properties: {
            topic: { type: "string" },
            outlook: { type: "string" },
            quote: { type: "string", description: "Verbatim sentence from source text stating this guidance." },
          },
          required: ["topic", "outlook", "quote"],
        },
      },
    },
    required: ["guidance"],
  },
};

const SYSTEM = `You are an equity research analyst. Extract only facts explicitly present in the provided filing text.
Hard rules:
- Never invent numbers, risks, or guidance not in the text.
- The "quote" field MUST be copied verbatim from the source — not paraphrased, not summarised.
- If the text contains no relevant content, return empty arrays.
- Prefer fewer, well-grounded items over many speculative ones.`;

function chunksToContext(chunks: string[]): string {
  return chunks
    .map((c, i) => `[Chunk ${i + 1}]\n${c}`)
    .join("\n\n---\n\n");
}

// ── KPI extraction node ───────────────────────────────────────────────────────

export async function extractKpiNode(
  state: FilingIQStateType
): Promise<Partial<FilingIQStateType>> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set.");
  const anthropic = new Anthropic({ apiKey });

  const context = chunksToContext(state.kpiChunks);

  const msg = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 1536,
    system: SYSTEM,
    tools: [KPI_TOOL],
    tool_choice: { type: "tool", name: "record_kpis" },
    messages: [{ role: "user", content: `Extract KPIs and financial metrics from this text. Also extract the company name and ticker if present in any chunk:\n\n${context}` }],
  });

  const toolUse = msg.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
  if (!toolUse) return {};

  const raw = toolUse.input as {
    company?: string;
    summary?: string;
    sentiment?: "positive" | "neutral" | "negative";
    sentiment_rationale?: string;
    kpis?: Kpi[];
  };

  // Verify each quote against the chunk context.
  const { graded, verified } = scoreGrounding(raw.kpis ?? [], context);
  const total = raw.kpis?.length ?? 0;

  const groundedKpis: GroundedKpi[] = graded.map((k, i) => ({
    ...k,
    sourceChunkId: state.kpiChunkMeta[i % state.kpiChunkMeta.length]?.id,
  }));

  // Only overwrite company if the model returned something that looks real.
  // The retrieval node already extracted the company name from the document
  // header; don't let a "<UNKNOWN>" from the agent clobber it.
  const companyFromAgent = raw.company?.trim();
  const companyIsReal =
    companyFromAgent &&
    !companyFromAgent.includes("UNKNOWN") &&
    !companyFromAgent.includes("unknown") &&
    companyFromAgent.length > 2;

  return {
    ...(companyIsReal ? { company: companyFromAgent } : {}),
    summary: raw.summary ?? "",
    sentiment: raw.sentiment ?? "neutral",
    sentimentRationale: raw.sentiment_rationale ?? "",
    kpis: groundedKpis,
    kpiScore: total === 0 ? 1 : verified / total,
  };
}

// ── Risk extraction node ──────────────────────────────────────────────────────

export async function extractRiskNode(
  state: FilingIQStateType
): Promise<Partial<FilingIQStateType>> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set.");
  const anthropic = new Anthropic({ apiKey });

  const context = chunksToContext(state.riskChunks);

  const msg = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: SYSTEM,
    tools: [RISK_TOOL],
    tool_choice: { type: "tool", name: "record_risks" },
    messages: [{ role: "user", content: `Extract risk factors from this text:\n\n${context}` }],
  });

  const toolUse = msg.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
  if (!toolUse) return { risks: [], riskScore: 1 };

  const raw = toolUse.input as { risks?: RiskFactor[] };
  const { graded, verified } = scoreGrounding(raw.risks ?? [], context);
  const total = raw.risks?.length ?? 0;

  const groundedRisks: GroundedRisk[] = graded.map((r, i) => ({
    ...r,
    sourceChunkId: state.riskChunkMeta[i % Math.max(state.riskChunkMeta.length, 1)]?.id,
  }));

  return {
    risks: groundedRisks,
    riskScore: total === 0 ? 1 : verified / total,
  };
}

// ── Guidance extraction node ──────────────────────────────────────────────────

export async function extractGuidanceNode(
  state: FilingIQStateType
): Promise<Partial<FilingIQStateType>> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY not set.");
  const anthropic = new Anthropic({ apiKey });

  const context = chunksToContext(state.guidanceChunks);

  const msg = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: SYSTEM,
    tools: [GUIDANCE_TOOL],
    tool_choice: { type: "tool", name: "record_guidance" },
    messages: [{ role: "user", content: `Extract forward-looking guidance and outlook from this text:\n\n${context}` }],
  });

  const toolUse = msg.content.find((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
  if (!toolUse) return { guidance: [], guidanceScore: 1 };

  const raw = toolUse.input as { guidance?: GuidanceItem[] };
  const { graded, verified } = scoreGrounding(raw.guidance ?? [], context);
  const total = raw.guidance?.length ?? 0;

  const groundedGuidance: GroundedGuidance[] = graded.map((g, i) => ({
    ...g,
    sourceChunkId: state.guidanceChunkMeta[i % Math.max(state.guidanceChunkMeta.length, 1)]?.id,
  }));

  return {
    guidance: groundedGuidance,
    guidanceScore: total === 0 ? 1 : verified / total,
  };
}
