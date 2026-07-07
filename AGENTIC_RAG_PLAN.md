# FilingIQ → Agentic RAG Multi-Agent System: Build Plan

Written 2026-07-07. Scope: full rebuild, per user decision. This is a plan, not implemented code — nothing in the repo has changed yet.

## 0. Why this plan exists, and the trap to avoid

The CV line you want to add is specific and checkable: "agentic RAG multi-agent system." That phrase invites exactly three interview questions — what gets retrieved and why, what makes the agents "agents" rather than functions, and what makes the system "agentic" rather than a fixed pipeline. If you can't answer all three with real detail, the line does more damage than good, especially since `CODE_REFERENCE.md` already flags one overclaim in this repo (README says the grounding logic has unit tests; it doesn't). A second unsubstantiated claim compounds that risk rather than sitting next to it independently — it signals a pattern.

There's also a structural problem worth naming before any redesign: FilingIQ's current input is one pasted filing section, already comfortably inside a single context window. Bolting retrieval onto a document that fits in context anyway is decorative RAG — the kind an interviewer spots in about one follow-up question ("why not just send the whole thing?"). For RAG to be a real answer to a real constraint, the scope needs to expand to what actually requires it: full annual reports (hundreds of pages) and multi-document comparison (this quarter vs. prior quarters). That's Decision 1 below, and it's not optional — without it, the rest of this plan is theater.

## 1. Baseline: what exists today (verified against the repo)

- One Next.js API route (`app/api/analyze/route.ts`), one Claude call, `tool_choice: "tool"` forcing a JSON schema (`ANALYSIS_TOOL`).
- Input is truncated at `MAX_SOURCE_CHARS = 40000` — no chunking, no retrieval, whole text goes in the prompt.
- `lib/grounding.ts` — deterministic, non-LLM verification (`normalize()` + substring check + 85%-token-overlap fallback). This is the one piece of real engineering here and the plan keeps it deterministic; don't be tempted to make it "agentic" — a rules-based verifier is more trustworthy than an LLM judging its own homework, and that's a good answer to give in an interview, not a gap to fix.
- `package.json` has no test runner and no test script — README's "covered by unit tests" claim is currently false.
- `lib/sample.ts` has a corrupted value (`HK$first 486 million`) — a stray token, will be visible the moment someone clicks "Load sample."
- Zero database, stateless, deploys as a Vercel serverless function with `maxDuration = 60`.

## 2. Decision 1 — expand scope so RAG is load-bearing, not decorative

Change the product surface from "paste one section" to "analyze one or more documents" — e.g., a full annual report plus one or more prior-period transcripts, uploaded as text/PDF rather than pasted. This does two things: it creates documents that genuinely exceed a single context window, and it creates a cross-document task (trend comparison, consistency checking) that a single-shot prompt structurally cannot do. Both are the actual justification for retrieval. Say this explicitly in the CV bullet and in any interview — it's a stronger story than "we added a vector store."

## 3. RAG layer design

**Chunking** (`lib/chunking.ts`, new): split by detected section headings where present (HK filing boilerplate — "Financial Highlights," "Management Discussion," "Outlook," etc. — is fairly regular), falling back to paragraph windows of roughly 500–800 tokens with ~100-token overlap when no headings are detected. Tag each chunk with source document id, section label (if known), and character offsets so retrieved chunks can be traced back to a specific document/location in the UI.

**Embeddings**: use Voyage AI (`voyage-3-lite` for cost, or `voyage-3` for quality) — it's Anthropic's recommended embeddings partner, so it's a defensible, unsurprising choice and not a random third dependency. This needs a separate Voyage API key; it is not covered by the existing Anthropic key. Note this explicitly to yourself: it's a new account and a new line in `.env.local`, not a code-only change. A local/no-new-dependency alternative (BM25 lexical scoring, e.g. via `lib/bm25.ts` with no external calls) is a fallback if you don't want a second API dependency, at the cost of weaker semantic matching — worth knowing the tradeoff even though Voyage is the primary recommendation for a "full rebuild."

**Vector store**: keep it in-memory, built fresh per request (embed all chunks for the uploaded document set, hold the vectors in a plain array, cosine-similarity search against it). This matches the existing "zero database, stateless" design rather than fighting it, and is honestly describable as "ephemeral per-request retrieval" — true RAG, just not persisted. Flag a real persistent store (pgvector, or a hosted vector DB) as an explicit v2 extension for cross-session/cross-user corpora, not something to fake now.

## 4. Multi-agent architecture

Four distinct roles, each a separate module under `lib/agents/`:

**Retrieval agent** — takes the analysis task ("find KPIs," "find risk factors," "find guidance," "assess sentiment") and turns it into one or more retrieval queries, rather than using one static query per category. This is a small LLM call whose only job is query formulation/decomposition (e.g., "find KPIs" might become three queries: revenue figures, margin figures, segment breakdowns). This is the detail that distinguishes "agentic retrieval" from "we ran a similarity search" — be ready to explain it that way.

**Extraction agents** — one per category (KPI, risk, sentiment/guidance), each receiving only its own retrieved chunks (not the whole document) and making its own forced tool-use call against the existing-style schema, scoped down. Run these concurrently. This is what makes "multi-agent" true rather than nominal: genuinely parallel, independently-scoped model calls, not one call renamed into three functions.

**Grounding/verification agent** — the existing `lib/grounding.ts`, unchanged in logic, wrapped as a step that runs against each extraction agent's claims. Keep it deterministic (see §1).

**Orchestrator** — the actual "agentic" piece. After the first pass: if a category's grounding score is below a threshold (e.g. 70%), the orchestrator decides to re-run retrieval for that category with a broadened query or higher top-k, then re-extract, capped at one retry per category. This conditional re-planning based on an intermediate result is what separates "agentic" from "fixed DAG" — without it, this is a well-organized pipeline, not an agentic system, and you should not claim otherwise.

## 5. Infrastructure consequence: latency, cost, and the Vercel timeout

Today: 1 API call per analysis. This design: 1 orchestrator/query-formulation call, up to ~4 extraction calls (parallelized, so wall-clock cost is closer to 1 call's latency, but token cost is additive), plus up to one retry round per category. Rough token cost per analysis goes up meaningfully (roughly 3–6x call count), and with the existing `maxDuration = 60` you're closer to the serverless timeout than before, especially if retries stack up serially. Two honest options: cap retries hard (already assumed above) and/or move to a streaming response (Vercel AI SDK / Server-Sent Events) so the client sees per-agent progress rather than waiting on one blocking response — this also happens to be a good demo feature ("watch the agents work"), not just a timeout workaround.

## 6. UI change

Show, per claim, which retrieved chunk it came from (source document + section/offset), not just the verbatim quote match. This is low-effort given the chunking metadata already carries this, and it's the single most convincing visual proof to an interviewer that retrieval is real rather than asserted.

## 7. Phase 0 — pay down existing debt before adding a new claim (do this first, not last)

- Fix `lib/sample.ts`'s corrupted value.
- Add a real test runner (Vitest is the natural fit for a Next.js/TS project) and write actual unit tests for `lib/grounding.ts`'s discriminating cases — real quotes pass, fabricated ones fail — since the README already claims this exists. This closes the one credibility gap you already have before opening a bigger one.
- Only after this: start on the RAG/multi-agent work. Doing it in the other order means you'd be layering a large new claim on top of an unresolved small one.

## 8. Phased build order

1. Phase 0 (above): fix sample data, add real grounding tests.
2. Chunking + embeddings + in-memory retrieval, with its own tests (does the right chunk actually get retrieved for a known query — a small golden-set test, not just "it runs").
3. Split extraction into per-category agents; parallelize; confirm each agent only sees its scoped chunks (test this — it's easy to accidentally leak the full document into every agent's context and quietly undo the whole point).
4. Orchestrator with the re-retrieval decision loop; cap and test retry behavior.
5. UI: source/citation display per claim.
6. Address the Vercel timeout risk (streaming or hard retry caps — pick one, verify under a long/multi-document input, not just the demo sample).
7. Rewrite `README.md` and `CODE_REFERENCE.md` to describe the system that actually exists, and rewrite the CV bullet to match — no broader claim than what's built. Re-run the full test suite as a final check.

## 9. CV bullet (matches this design exactly — don't ship a version that overclaims relative to what's actually built)

> **FilingIQ** — Rebuilt a document-analysis tool into an agentic RAG multi-agent system (Next.js, TypeScript, Anthropic + Voyage AI): a retrieval agent decomposes analysis tasks into queries against a chunked/embedded filing corpus, category-specialized extraction agents run concurrently over retrieved context, and an orchestrator conditionally re-retrieves and re-extracts based on a deterministic source-grounding score — surfacing per-claim citations back to the retrieved source text.

If, after building it, any piece above didn't actually land (e.g., you skipped the re-retrieval loop, or kept single-shot extraction), cut that clause from the bullet rather than leaving it in. The whole point of this exercise is a claim you can defend line by line.

## 10. Open decisions you still need to make before/during implementation

- Voyage AI vs. local BM25 for embeddings (recommend Voyage for a "full rebuild," given you asked me to decide — but it's a new account/key, confirm you're fine with that dependency).
- Hand-rolled orchestration in TypeScript vs. adopting a named framework (e.g. LangGraph.js) — hand-rolled keeps the "zero-dependency, understand every line" story the current repo already has going for it; a named framework buys recognizability on a CV scan but adds a dependency you'd need to justify choosing. No strong recommendation either way — it's a framing choice, not a technical one.
- Whether multi-document upload (PDF parsing, not just pasted text) is in scope for v1 or a stated v2 — it's what makes the RAG framing honest (§2), so don't quietly drop it to save time without also softening the CV bullet accordingly.
