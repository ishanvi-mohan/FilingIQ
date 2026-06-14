import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { scoreGrounding } from "@/lib/grounding";
import type { AnalysisRaw, AnalysisResult } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const MODEL = "claude-sonnet-4-6";
const MAX_SOURCE_CHARS = 40000;

// Tool schema forces the model to return well-typed JSON. Every extracted
// fact must carry a `quote` field copied verbatim from the filing — that quote
// is what the server independently verifies before showing it as grounded.
const ANALYSIS_TOOL: Anthropic.Tool = {
  name: "record_filing_analysis",
  description:
    "Record a structured analysis of a company filing or earnings transcript.",
  input_schema: {
    type: "object",
    properties: {
      company: {
        type: "string",
        description: "Company name and ticker if stated in the text.",
      },
      summary: {
        type: "string",
        description:
          "3-4 sentence neutral summary of the filing for an equity analyst.",
      },
      sentiment: {
        type: "string",
        enum: ["positive", "neutral", "negative"],
        description: "Overall management tone toward the business outlook.",
      },
      sentiment_rationale: {
        type: "string",
        description: "One sentence justifying the sentiment label.",
      },
      kpis: {
        type: "array",
        description: "Key financial metrics explicitly stated in the text.",
        items: {
          type: "object",
          properties: {
            metric: { type: "string" },
            value: { type: "string" },
            period: { type: "string" },
            yoy_change: { type: "string" },
            quote: {
              type: "string",
              description:
                "The exact sentence or clause from the source text that states this metric. Copy it verbatim. Do not paraphrase.",
            },
          },
          required: ["metric", "value", "quote"],
        },
      },
      risks: {
        type: "array",
        description: "Risk factors or headwinds disclosed in the text.",
        items: {
          type: "object",
          properties: {
            risk: { type: "string" },
            severity: { type: "string", enum: ["high", "medium", "low"] },
            quote: {
              type: "string",
              description:
                "The exact sentence from the source text disclosing this risk. Copy it verbatim.",
            },
          },
          required: ["risk", "severity", "quote"],
        },
      },
      guidance: {
        type: "array",
        description: "Forward-looking guidance or outlook statements.",
        items: {
          type: "object",
          properties: {
            topic: { type: "string" },
            outlook: { type: "string" },
            quote: {
              type: "string",
              description:
                "The exact sentence from the source text stating this guidance. Copy it verbatim.",
            },
          },
          required: ["topic", "outlook", "quote"],
        },
      },
    },
    required: ["summary", "sentiment", "sentiment_rationale", "kpis", "risks", "guidance"],
  },
};

const SYSTEM = `You are an equity research analyst assistant. You extract only facts that are explicitly present in the provided filing text.

Hard rules:
- Never invent numbers, risks, or guidance that are not in the text.
- For every kpi, risk, and guidance item, the "quote" field MUST be copied verbatim from the source text — not paraphrased, not summarised.
- If the text contains no real financial content, return empty arrays rather than fabricating items.
- Prefer fewer, well-grounded items over many speculative ones.`;

export async function POST(req: Request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "ANTHROPIC_API_KEY is not set on the server." },
      { status: 500 }
    );
  }

  let body: { text?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const text = (body.text || "").trim();
  if (text.length < 50) {
    return NextResponse.json(
      { error: "Please paste at least a paragraph of filing text." },
      { status: 400 }
    );
  }

  const source = text.slice(0, MAX_SOURCE_CHARS);
  const anthropic = new Anthropic({ apiKey });

  let raw: AnalysisRaw;
  try {
    const msg = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 2048,
      system: SYSTEM,
      tools: [ANALYSIS_TOOL],
      tool_choice: { type: "tool", name: "record_filing_analysis" },
      messages: [
        {
          role: "user",
          content: `Analyze the following filing / earnings text:\n\n<filing>\n${source}\n</filing>`,
        },
      ],
    });

    const toolUse = msg.content.find(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
    );
    if (!toolUse) {
      return NextResponse.json(
        { error: "Model did not return a structured analysis." },
        { status: 502 }
      );
    }
    raw = toolUse.input as AnalysisRaw;
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : "Unknown error.";
    return NextResponse.json(
      { error: `LLM request failed: ${message}` },
      { status: 502 }
    );
  }

  // Server-side verification: grade each quoted claim against the real source.
  const kpis = scoreGrounding(raw.kpis ?? [], source);
  const risks = scoreGrounding(raw.risks ?? [], source);
  const guidance = scoreGrounding(raw.guidance ?? [], source);

  const total =
    (raw.kpis?.length ?? 0) +
    (raw.risks?.length ?? 0) +
    (raw.guidance?.length ?? 0);
  const verified = kpis.verified + risks.verified + guidance.verified;

  const result: AnalysisResult = {
    company: raw.company,
    summary: raw.summary,
    sentiment: raw.sentiment,
    sentiment_rationale: raw.sentiment_rationale,
    kpis: kpis.graded,
    risks: risks.graded,
    guidance: guidance.graded,
    grounding: {
      total,
      verified,
      score: total === 0 ? 1 : verified / total,
    },
  };

  return NextResponse.json(result);
}
