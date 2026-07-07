# Code Folder Reference

**Generated:** 2026-06-22 · For interview prep — search this instead of opening the code.

> **Scope note (read this first):** The shared folder contains **one project**, not multiple repos. There are no nested `.git` directories or sub-`package.json` files other than build artifacts. So the "index of all projects" below has a single row. If you expected several projects here, they aren't in this folder.

---

## Index — all projects at a glance

| Project | What it does | Stack | Type | Status | Biggest risk in an interview |
|---|---|---|---|---|---|
| **FilingIQ** | Grounded LLM analyzer for HK-listed company filings/earnings transcripts; extracts KPIs, risks, sentiment, guidance and verifies every claim against the source text | Next.js 14 (App Router), TypeScript, React 18, Anthropic SDK, Vercel | Original work, single-author | Working demo / portfolio piece (single commit) | README claims unit tests that are **not in the repo**; corrupted value in sample data |

---

## FilingIQ

### Name & one-line summary
**FilingIQ** — a web app that takes pasted Hong Kong–listed company filing text (annual results, earnings-call transcript, filing section) and returns a structured analysis (summary, sentiment, KPIs, risk factors, forward guidance) where **every extracted fact is verified to be a verbatim quote from the source** before it's shown. The selling point is the verification guardrail against hallucination, not the LLM call itself.

### Tech stack
- **Language:** TypeScript (strict mode on).
- **Framework:** Next.js 14.2.15, App Router, React 18.3.
- **LLM:** Anthropic API via `@anthropic-ai/sdk` ^0.32.1, model `claude-sonnet-4-6`, using **tool-use** to force typed JSON output.
- **Runtime:** Node.js serverless route (`runtime = "nodejs"`, `maxDuration = 60`).
- **Database:** None. Fully stateless — nothing is stored.
- **Infra / deploy:** Vercel (serverless functions). API key lives server-side only.
- **Package manager:** Yarn (a `yarn.lock` is present) though README instructs `npm install`.
- **Styling:** Hand-written CSS in `app/globals.css` (~389 lines). No Tailwind / UI library.

### Architecture
Small, clean three-layer split. Data flow is a single round trip:

1. **Client UI** (`app/page.tsx`, a `"use client"` component) — paste box, "Analyze / Load sample / Clear" buttons, and the results panel with verification badges and a grounding-score bar. Holds all state with `useState`; no state library.
2. **API route** (`app/api/analyze/route.ts`) — the only backend. On `POST`:
   - validates the body and requires ≥50 chars of text;
   - truncates source to `MAX_SOURCE_CHARS = 40000`;
   - calls Claude with a forced tool (`tool_choice: { type: "tool" }`) so the model must return the `record_filing_analysis` schema;
   - extracts the `tool_use` block as the raw analysis;
   - **independently grades** each quoted claim with `scoreGrounding`;
   - computes an overall grounding score and returns the enriched result.
3. **Library** (`lib/`) — pure logic, no framework dependency: `types.ts` (schema), `grounding.ts` (the verifier), `sample.ts` (demo text).

Flow: `page.tsx` → `fetch('/api/analyze')` → Claude tool call → `lib/grounding.ts` verification → JSON back to UI → badges + score rendered. The API key never reaches the browser.

### Key files (where the important logic lives)
- **`lib/grounding.ts`** — the heart of the project. `normalize()` canonicalizes text (lowercase, unify quotes/dashes, strip punctuation/whitespace); `isQuoteGrounded()` checks substring inclusion, then falls back to ≥85% token overlap for minor truncation; `scoreGrounding()` grades a list and counts verified items. **Point here first in an interview.**
- **`app/api/analyze/route.ts`** — the tool schema (`ANALYSIS_TOOL`), the system prompt with the "never invent / quote verbatim" hard rules, the Claude call, and the server-side grading + score computation.
- **`lib/types.ts`** — the typed contract: `Kpi`, `RiskFactor`, `GuidanceItem`, `AnalysisRaw` (model output) vs `AnalysisResult` (after grounding, with `verified` flags and a `grounding` summary).
- **`app/page.tsx`** — UI, `VerifiedBadge`, score bar, sentiment/severity rendering.
- **`lib/sample.ts`** — the fictional "Harbour Digital Payments" demo filing.

### What's notable (the interesting/clever parts)
- **The grounding guardrail is the real engineering.** Instead of trusting the model, the design forces a `quote` field on every fact and then runs a **deterministic, non-LLM check** that the quote actually exists in the source. A fabricated number or invented risk gets flagged "not found in source" rather than silently presented as fact. This directly targets the core failure mode of naïve LLM document tools.
- **Defense in depth via tool-use:** the JSON schema makes structured output reliable, and the verifier makes it *trustworthy* — two independent mechanisms.
- **Pragmatic fuzzy matching:** normalization plus an 85%-token-overlap fallback tolerates punctuation/dash/whitespace differences and small truncations without letting fabrications through (fabricated text shares few source tokens). Be ready to defend why 85% and 4-char minimum — those thresholds are heuristics, not derived.
- **Security-by-architecture:** key stays server-side, stateless, no storage — easy to reason about.

### Status
- **Original work**, not a fork/tutorial/boilerplate — the grounding logic and schema are bespoke.
- **Working demo / portfolio piece.** Git history is a **single commit** (`b1daa1f FilingIQ: grounded LLM filing analyzer`), so there's no visible iteration history — be honest if asked how it evolved.
- Deployable to Vercel as-is; README has full local + deploy instructions.

### Gaps / weaknesses (likely tough questions — know these)
- **Missing tests — biggest credibility risk.** The README states the grounding logic is "covered by unit tests" of discriminating cases. **There is no test file anywhere in the repo, and no test runner/script in `package.json`.** If an interviewer asks to see the tests, you can't. Either add them before interviewing or be upfront that the claim is aspirational.
- **Corrupted sample data.** In `lib/sample.ts` the net-profit line reads `HK$first 486 million` — a stray `first` token, clearly an editing artifact. It's the demo everyone will click "Load sample" to see, so fix it.
- **Verification is shallow by design.** It confirms a quote is *copied from the document*, not that the model's *interpretation* (e.g., severity label, sentiment, whether the number is the right metric) is correct. The README acknowledges this — say it before they do.
- **Token-overlap fallback can be gamed in theory:** a quote built from common source words could pass without being a real contiguous sentence. Low risk on real filings, but a sharp interviewer may probe it.
- **No chunking/retrieval.** Long filings are truncated at ~40k chars; anything past that is silently dropped. A production version would chunk + retrieve.
- **Coarse sentiment.** A single label for the whole document; real research would score per section.
- **No rate limiting, auth, or abuse protection** on the public API route — fine for a demo, not for production.
- **Tooling mismatch:** `yarn.lock` present but README says `npm install`; minor, but be consistent.
- **`react-strict` double-invocation** isn't relevant to logic here, but note the app relies entirely on a single API round trip with no retry/streaming.

### Fast interview soundbite
> "It's a Next.js + TypeScript app that uses Claude tool-use for typed extraction, but the point is the deterministic grounding layer in `lib/grounding.ts`: every fact the model returns must carry a verbatim quote, and the server independently verifies that quote exists in the source — normalizing text and falling back to token overlap — so hallucinated figures get flagged with a grounding score instead of being trusted."

---

*Accuracy notes: claims above are read directly from the source files as of 2026-06-22. The "no tests" and "corrupted sample value" findings are verified against the actual repo contents, which contradict the README's test claim.*
