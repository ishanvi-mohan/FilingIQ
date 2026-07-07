"use client";

import { useRef, useState } from "react";
import { SAMPLE_FILING } from "@/lib/sample";
import type { AnalysisResult } from "@/lib/types";

// ── Types ──────────────────────────────────────────────────────────────────────

interface StatusEvent {
  type: "status";
  agent: string;
  message: string;
}

interface ResultEvent {
  type: "result";
  data: AnalysisResult;
}

interface ErrorEvent {
  type: "error";
  message: string;
}

type StreamEvent = StatusEvent | ResultEvent | ErrorEvent;

// ── Sub-components ─────────────────────────────────────────────────────────────

function VerifiedBadge({ verified }: { verified: boolean }) {
  return verified ? (
    <span className="tag-label verified">
      <span className="dot" />
      Grounded in source
    </span>
  ) : (
    <span className="tag-label unverified">
      <span className="dot" />
      Not found in source
    </span>
  );
}

function CitationBadge({
  docName,
  section,
}: {
  docName?: string;
  section?: string | null;
}) {
  if (!docName) return null;
  return (
    <span className="citation-badge">
      {docName}
      {section ? ` › ${section}` : ""}
    </span>
  );
}

const AGENT_LABELS: Record<string, string> = {
  chunker:         "Chunker",
  retrieve:        "Retrieval agent",
  extractKpi:      "KPI agent",
  extractRisk:     "Risk agent",
  extractGuidance: "Guidance agent",
  orchestrate:     "Orchestrator",
};

function AgentLog({ events }: { events: StatusEvent[] }) {
  if (events.length === 0) return null;
  return (
    <div className="agent-log">
      {events.map((e, i) => (
        <div key={i} className="agent-log-row">
          <span className="agent-name">{AGENT_LABELS[e.agent] ?? e.agent}</span>
          <span className="agent-msg">{e.message}</span>
        </div>
      ))}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

type InputMode = "paste" | "upload";

export default function Home() {
  const [mode, setMode] = useState<InputMode>("paste");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(false);
  const [statusEvents, setStatusEvents] = useState<StatusEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);

  // ── File handling ────────────────────────────────────────────────────────────

  function handleFiles(incoming: FileList | null) {
    if (!incoming) return;
    const accepted = Array.from(incoming).filter(
      (f) =>
        f.name.endsWith(".txt") ||
        f.name.endsWith(".pdf") ||
        f.type === "text/plain" ||
        f.type === "application/pdf"
    );
    setFiles((prev) => {
      const names = new Set(prev.map((f) => f.name));
      return [...prev, ...accepted.filter((f) => !names.has(f.name))];
    });
  }

  function removeFile(name: string) {
    setFiles((prev) => prev.filter((f) => f.name !== name));
  }

  // ── Analysis ─────────────────────────────────────────────────────────────────

  async function analyze() {
    setLoading(true);
    setError(null);
    setResult(null);
    setStatusEvents([]);

    try {
      let response: Response;

      if (mode === "upload") {
        const formData = new FormData();
        for (const f of files) formData.append("files", f);
        response = await fetch("/api/analyze", { method: "POST", body: formData });
      } else {
        response = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
      }

      if (!response.ok || !response.body) {
        const data = await response.json().catch(() => ({}));
        setError((data as { error?: string }).error ?? "Request failed.");
        return;
      }

      // Consume SSE stream
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        // Parse complete SSE messages (each terminated by \n\n)
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";

        for (const part of parts) {
          const line = part.replace(/^data: /, "").trim();
          if (!line) continue;
          try {
            const evt = JSON.parse(line) as StreamEvent;
            if (evt.type === "status") {
              setStatusEvents((prev) => [...prev, evt]);
            } else if (evt.type === "result") {
              setResult(evt.data);
            } else if (evt.type === "error") {
              setError(evt.message);
            }
          } catch {
            // malformed SSE line; ignore
          }
        }
      }
    } catch {
      setError("Network error — could not reach the analyzer.");
    } finally {
      setLoading(false);
    }
  }

  const canAnalyze =
    !loading &&
    (mode === "paste" ? text.trim().length >= 50 : files.length > 0);

  const pct = result ? Math.round(result.grounding.score * 100) : 0;

  // ── Render ────────────────────────────────────────────────────────────────────

  return (
    <div className="wrap">
      <header className="hero">
        <p className="kicker">Equity Research · Agentic RAG · Grounded Extraction</p>
        <h1>
          Filing<span className="tag">IQ</span>
        </h1>
        <p>
          Multi-agent analysis of HK-listed filings and earnings calls. A retrieval
          agent decomposes the task into queries, category agents extract in parallel,
          and an orchestrator re-retrieves for any category that fails the grounding
          threshold. Every claim is verified against the source.
        </p>
      </header>

      <div className="grid">
        {/* ── Input panel ── */}
        <section className="panel">
          <h2>Source filing / transcript</h2>

          {/* Mode toggle */}
          <div className="mode-toggle">
            <button
              className={mode === "paste" ? "mode-btn active" : "mode-btn"}
              onClick={() => setMode("paste")}
              disabled={loading}
            >
              Paste text
            </button>
            <button
              className={mode === "upload" ? "mode-btn active" : "mode-btn"}
              onClick={() => setMode("upload")}
              disabled={loading}
            >
              Upload files
            </button>
          </div>

          {mode === "paste" ? (
            <textarea
              value={text}
              placeholder="Paste an annual results announcement, earnings-call transcript, or filing section here…"
              onChange={(e) => setText(e.target.value)}
            />
          ) : (
            <div
              className={`dropzone${dragging ? " dragging" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files); }}
              onClick={() => fileInputRef.current?.click()}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.pdf"
                multiple
                style={{ display: "none" }}
                onChange={(e) => handleFiles(e.target.files)}
              />
              {files.length === 0 ? (
                <p className="dropzone-hint">
                  Drop .txt or .pdf files here, or click to browse.
                  <br />
                  <span className="muted">Multiple documents supported — enables cross-filing comparison.</span>
                </p>
              ) : (
                <ul className="file-list" onClick={(e) => e.stopPropagation()}>
                  {files.map((f) => (
                    <li key={f.name} className="file-item">
                      <span className="file-name">{f.name}</span>
                      <span className="file-size">{(f.size / 1024).toFixed(0)} KB</span>
                      <button
                        className="remove-file"
                        onClick={() => removeFile(f.name)}
                        disabled={loading}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                  <li className="file-add" onClick={() => fileInputRef.current?.click()}>
                    + Add another file
                  </li>
                </ul>
              )}
            </div>
          )}

          <div className="row">
            <button onClick={analyze} disabled={!canAnalyze}>
              {loading && <span className="spinner" />}
              {loading ? "Analyzing…" : "Analyze filing"}
            </button>
            {mode === "paste" && (
              <button
                className="secondary"
                onClick={() => setText(SAMPLE_FILING)}
                disabled={loading}
              >
                Load sample
              </button>
            )}
            <button
              className="secondary"
              onClick={() => { setText(""); setFiles([]); setResult(null); setError(null); setStatusEvents([]); }}
              disabled={loading}
            >
              Clear
            </button>
          </div>

          {error && <div className="error">{error}</div>}

          {/* Agent progress log */}
          {(loading || statusEvents.length > 0) && (
            <AgentLog events={statusEvents} />
          )}

          <p className="muted" style={{ marginTop: 12 }}>
            Text is processed server-side using your API keys. Nothing is stored.
          </p>
        </section>

        {/* ── Results panel ── */}
        <section className="panel">
          <h2>Analysis</h2>

          {!result && !loading && statusEvents.length === 0 && (
            <div className="placeholder">
              {mode === "paste"
                ? <>Paste a filing and hit <strong>Analyze</strong>, or load the sample to see grounded extraction with per-claim citations.</>
                : <>Upload one or more filings and hit <strong>Analyze</strong>. Full annual reports are supported — the retrieval agent chunks and embeds them before extraction.</>
              }
            </div>
          )}

          {loading && statusEvents.length === 0 && (
            <div className="placeholder">
              <span className="spinner" /> Building index and formulating retrieval queries…
            </div>
          )}

          {loading && statusEvents.length > 0 && !result && (
            <div className="placeholder">
              <span className="spinner" /> Agents running — results will appear here when complete.
            </div>
          )}

          {result && (
            <div>
              {result.company && !result.company.includes("UNKNOWN") && (
                <p className="company">{result.company}</p>
              )}

              <div
                className="scorebar"
                title="Share of extracted claims whose verbatim quote was found in the retrieved source chunks by a deterministic check."
              >
                <span className="pct">{pct}%</span>
                <span className="label-sm">Grounding score</span>
                <span>
                  {result.grounding.verified}/{result.grounding.total} claims verified against source
                </span>
              </div>

              <p className="summary">{result.summary}</p>

              <div className="row" style={{ marginTop: 4 }}>
                <span className={`sentiment ${result.sentiment}`}>
                  Sentiment: {result.sentiment}
                </span>
                <span className="muted">{result.sentiment_rationale}</span>
              </div>

              {result.kpis.length > 0 && (
                <>
                  <div className="section-title">Key metrics</div>
                  {result.kpis.map((k, i) => (
                    <div className="item" key={`kpi-${i}`}>
                      <div>
                        <span className="label">{k.metric}: </span>
                        <span className="value">{k.value}</span>
                        {k.period && <span className="meta">({k.period})</span>}
                        {k.yoy_change && <span className="meta">YoY {k.yoy_change}</span>}
                      </div>
                      <div className="quote">"{k.quote}"</div>
                      <div className="badges">
                        <VerifiedBadge verified={k.verified} />
                        <CitationBadge
                          docName={(k as { source?: { docName: string; section: string | null } }).source?.docName}
                          section={(k as { source?: { docName: string; section: string | null } }).source?.section}
                        />
                      </div>
                    </div>
                  ))}
                </>
              )}

              {result.risks.length > 0 && (
                <>
                  <div className="section-title">Risk factors</div>
                  {result.risks.map((r, i) => (
                    <div className="item" key={`risk-${i}`}>
                      <div className="label">{r.risk}</div>
                      <div className="quote">"{r.quote}"</div>
                      <div className="badges">
                        <span className={`sev sev-${r.severity}`}>{r.severity} severity</span>
                        <VerifiedBadge verified={r.verified} />
                        <CitationBadge
                          docName={(r as { source?: { docName: string; section: string | null } }).source?.docName}
                          section={(r as { source?: { docName: string; section: string | null } }).source?.section}
                        />
                      </div>
                    </div>
                  ))}
                </>
              )}

              {result.guidance.length > 0 && (
                <>
                  <div className="section-title">Forward guidance</div>
                  {result.guidance.map((g, i) => (
                    <div className="item" key={`g-${i}`}>
                      <div>
                        <span className="label">{g.topic}: </span>
                        {g.outlook}
                      </div>
                      <div className="quote">"{g.quote}"</div>
                      <div className="badges">
                        <VerifiedBadge verified={g.verified} />
                        <CitationBadge
                          docName={(g as { source?: { docName: string; section: string | null } }).source?.docName}
                          section={(g as { source?: { docName: string; section: string | null } }).source?.section}
                        />
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </section>
      </div>

      <footer className="foot">
        FilingIQ uses an agentic RAG pipeline: a retrieval agent decomposes
        analysis tasks into sub-queries against a chunked, Voyage-AI-embedded
        filing corpus; category agents extract in parallel; an orchestrator
        conditionally re-retrieves for any category below the grounding
        threshold. Built with Next.js, Anthropic, and Voyage AI. For research
        support only — not investment advice.
      </footer>
    </div>
  );
}
