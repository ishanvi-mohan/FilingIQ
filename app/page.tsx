"use client";

import { useState } from "react";
import { SAMPLE_FILING } from "@/lib/sample";
import type { AnalysisResult } from "@/lib/types";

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

export default function Home() {
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);

  async function analyze() {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Something went wrong.");
      } else {
        setResult(data as AnalysisResult);
      }
    } catch {
      setError("Network error — could not reach the analyzer.");
    } finally {
      setLoading(false);
    }
  }

  const pct = result ? Math.round(result.grounding.score * 100) : 0;

  return (
    <div className="wrap">
      <header className="hero">
        <p className="kicker">Equity Research · Grounded LLM Extraction</p>
        <h1>
          Filing<span className="tag">IQ</span>
        </h1>
        <p>
          Structured analysis of HK-listed filings and earnings calls. Every
          extracted figure is checked against the source text: claims the model
          cannot point to in the document are flagged, not trusted.
        </p>
      </header>

      <div className="grid">
        <section className="panel">
          <h2>Source filing / transcript</h2>
          <textarea
            value={text}
            placeholder="Paste an annual results announcement, earnings-call transcript, or filing section here…"
            onChange={(e) => setText(e.target.value)}
          />
          <div className="row">
            <button onClick={analyze} disabled={loading || text.trim().length < 50}>
              {loading && <span className="spinner" />}
              {loading ? "Analyzing…" : "Analyze filing"}
            </button>
            <button
              className="secondary"
              onClick={() => setText(SAMPLE_FILING)}
              disabled={loading}
            >
              Load sample
            </button>
            <button
              className="secondary"
              onClick={() => {
                setText("");
                setResult(null);
                setError(null);
              }}
              disabled={loading}
            >
              Clear
            </button>
          </div>
          {error && <div className="error">{error}</div>}
          <p className="muted" style={{ marginTop: 12 }}>
            Text is sent to your own Anthropic API key server-side. Nothing is
            stored.
          </p>
        </section>

        <section className="panel">
          <h2>Analysis</h2>

          {!result && !loading && (
            <div className="placeholder">
              Paste a filing and hit <strong>Analyze</strong>, or load the sample
              to see grounded extraction with verification badges.
            </div>
          )}

          {loading && (
            <div className="placeholder">
              <span className="spinner" /> Extracting KPIs, risks, sentiment and
              guidance…
            </div>
          )}

          {result && (
            <div>
              {result.company && <p className="company">{result.company}</p>}

              <div
                className="scorebar"
                title="Share of extracted claims whose verbatim quote was found in the source text by a deterministic check."
              >
                <span className="pct">{pct}%</span>
                <span className="label-sm">Grounding score</span>
                <span>
                  {result.grounding.verified}/{result.grounding.total} claims
                  verified against source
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
                        {k.yoy_change && (
                          <span className="meta">YoY {k.yoy_change}</span>
                        )}
                      </div>
                      <div className="quote">“{k.quote}”</div>
                      <div className="badges">
                        <VerifiedBadge verified={k.verified} />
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
                      <div className="quote">“{r.quote}”</div>
                      <div className="badges">
                        <span className={`sev sev-${r.severity}`}>
                          {r.severity} severity
                        </span>
                        <VerifiedBadge verified={r.verified} />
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
                      <div className="quote">“{g.quote}”</div>
                      <div className="badges">
                        <VerifiedBadge verified={g.verified} />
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
        FilingIQ extracts only what the document states and verifies each quote
        against the source with a deterministic check: a guardrail against LLM
        hallucination. Built with Next.js and the Anthropic API. For research
        support only; not investment advice.
      </footer>
    </div>
  );
}
