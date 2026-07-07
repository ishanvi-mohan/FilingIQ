// Agentic RAG analysis route.
//
// Input (POST):
//   multipart/form-data  — one or more file fields named "files" (.txt or .pdf)
//   application/json     — { text: string } for backwards-compat paste flow
//
// Output: text/event-stream (SSE)
//   { type: "status", agent: string, message: string }
//   { type: "result",  data: AnalysisResult }
//   { type: "error",   message: string }
//
// The SSE stream lets the client show per-agent progress while the LangGraph
// pipeline runs, and sidesteps the Vercel 60s timeout for long documents by
// keeping the connection alive with progress events.

import { NextResponse } from "next/server";
import { getGraph, stateToResult } from "@/lib/agents/graph";
import type { FilingIQStateType } from "@/lib/agents/state";

export const runtime = "nodejs";
export const maxDuration = 60;

// ── PDF text extraction ───────────────────────────────────────────────────────

async function extractPdfText(buffer: Buffer): Promise<string> {
  const { PDFParse } = await import("pdf-parse");
  // PDFParse constructor takes LoadParameters; pass buffer as `data`.
  const parser = new PDFParse({ data: buffer });
  const result = await parser.getText();
  return result.text;
}

// ── Document parsing from request ────────────────────────────────────────────

interface InputDoc {
  docId: string;
  docName: string;
  text: string;
}

async function parseDocuments(req: Request): Promise<InputDoc[]> {
  const contentType = req.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    const formData = await req.formData();
    const files = formData.getAll("files") as File[];

    if (files.length === 0) {
      throw new Error("No files provided.");
    }

    const docs: InputDoc[] = [];
    for (const file of files) {
      const bytes = await file.arrayBuffer();
      const buffer = Buffer.from(bytes);
      let text: string;

      if (file.name.toLowerCase().endsWith(".pdf")) {
        text = await extractPdfText(buffer);
      } else {
        // .txt or any plain text
        text = buffer.toString("utf-8");
      }

      text = text.trim();
      if (text.length < 50) continue;

      const docId = file.name.replace(/[^a-zA-Z0-9_-]/g, "_");
      docs.push({ docId, docName: file.name, text });
    }

    if (docs.length === 0) {
      throw new Error("No readable text found in uploaded files.");
    }
    return docs;
  }

  // JSON fallback (paste flow)
  const body: { text?: string } = await req.json();
  const text = (body.text ?? "").trim();
  if (text.length < 50) {
    throw new Error("Please paste at least a paragraph of filing text.");
  }
  return [{ docId: "pasted", docName: "Pasted text", text }];
}

// ── SSE helpers ───────────────────────────────────────────────────────────────

function sseEvent(payload: Record<string, unknown>): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

// ── Route handler ─────────────────────────────────────────────────────────────

export async function POST(req: Request) {
  // Validate API keys before starting the stream.
  if (!process.env.ANTHROPIC_API_KEY) {
    return NextResponse.json(
      { error: "ANTHROPIC_API_KEY is not set on the server." },
      { status: 500 }
    );
  }
  if (!process.env.VOYAGE_API_KEY) {
    return NextResponse.json(
      { error: "VOYAGE_API_KEY is not set on the server." },
      { status: 500 }
    );
  }

  // Parse documents before opening the stream (fast; surface errors cleanly).
  let documents: InputDoc[];
  try {
    documents = await parseDocuments(req);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to parse input." },
      { status: 400 }
    );
  }

  const encoder = new TextEncoder();
  const stream = new TransformStream<Uint8Array, Uint8Array>();
  const writer = stream.writable.getWriter();

  const send = async (payload: Record<string, unknown>) => {
    await writer.write(encoder.encode(sseEvent(payload)));
  };

  // Run the LangGraph pipeline in the background; stream events as it progresses.
  (async () => {
    try {
      await send({
        type: "status",
        agent: "chunker",
        message: `Chunking and embedding ${documents.length} document(s)…`,
      });

      const graph = getGraph();

      // Stream intermediate state updates from LangGraph.
      const eventStream = graph.streamEvents(
        { documents } satisfies Partial<FilingIQStateType>,
        { version: "v2" }
      );

      let finalState: FilingIQStateType | null = null;

      for await (const event of eventStream) {
        const { event: evtType, name, data } = event;

        // Emit a status event when each node starts.
        if (evtType === "on_chain_start" || evtType === "on_chain_stream") {
          const agentLabel: Record<string, string> = {
            retrieve:        "Retrieval agent — formulating queries & fetching chunks…",
            extractKpi:      "KPI extraction agent — extracting financial metrics…",
            extractRisk:     "Risk extraction agent — identifying risk factors…",
            extractGuidance: "Guidance extraction agent — extracting forward guidance…",
            orchestrate:     "Orchestrator — checking grounding scores…",
          };
          if (name && agentLabel[name]) {
            await send({ type: "status", agent: name, message: agentLabel[name] });
          }
        }

        // Capture the final output snapshot.
        if (evtType === "on_chain_end" && name === "LangGraph") {
          finalState = data?.output as FilingIQStateType | null;
        }
      }

      if (!finalState) {
        await send({ type: "error", message: "Pipeline returned no output." });
        return;
      }

      const result = stateToResult(finalState);
      await send({ type: "result", data: result });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Unknown pipeline error.";
      await send({ type: "error", message: msg });
    } finally {
      await writer.close();
    }
  })();

  return new Response(stream.readable, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
