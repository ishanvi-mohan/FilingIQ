# FilingIQ

**Grounded LLM analysis of Hong Kong–listed company filings and earnings transcripts.**

Paste an annual results announcement, earnings-call transcript, or filing section. FilingIQ extracts key metrics (KPIs), risk factors, management sentiment, and forward guidance as structured data — and **verifies every extracted claim against the source text** before showing it.

## Why this isn't just a chatbot wrapper

The interesting engineering is the **grounding guardrail**, not the LLM call.

1. The model is forced (via a tool/JSON schema) to return, for every fact it extracts, a `quote` field copied **verbatim** from the filing.
2. The server then runs a **deterministic check** (`lib/grounding.ts`) that confirms each quote actually appears in the source document — normalising whitespace, punctuation, quotes and dashes, with a token-overlap fallback for minor truncation.
3. Claims whose quote can't be found are flagged **"not found in source"** instead of being trusted. The UI shows an overall **grounding score** (% of claims verified).

This means a hallucinated number or invented risk factor gets caught and surfaced rather than silently presented as fact — the core failure mode of naïve LLM document tools.

The grounding logic is covered by unit tests of the discriminating cases (real quotes pass; fabricated numbers and hallucinated risks fail).

## Stack

- **Next.js 14** (App Router) + **TypeScript**
- **Anthropic API** (`claude-sonnet-4-6`) with tool-use for typed structured output
- Server-side API route (`app/api/analyze/route.ts`) — the API key never reaches the browser
- Zero database; stateless; deploys to **Vercel** as serverless functions

## Run locally

Requires Node 18+.

```bash
npm install
cp .env.example .env.local      # then paste your real key into .env.local
npm run dev
```

Open http://localhost:3000 and click **Load sample** to try it.

Get an Anthropic API key at https://console.anthropic.com/settings/keys.

## Deploy to Vercel

1. Push this folder to a GitHub repo.
2. Go to https://vercel.com → **Add New… → Project** → import the repo.
3. Vercel auto-detects Next.js — no build settings to change.
4. Under **Environment Variables**, add:
   - `ANTHROPIC_API_KEY` = your key
5. Click **Deploy**. You'll get a live `*.vercel.app` URL in ~1 minute.

CLI alternative:

```bash
npm i -g vercel
vercel            # follow prompts
vercel env add ANTHROPIC_API_KEY    # paste key
vercel --prod
```

> Note: usage bills against your own Anthropic key. Each analysis is a single short request.

## Project structure

```
app/
  page.tsx              UI: paste box, sample, results with verification badges
  layout.tsx
  globals.css
  api/analyze/route.ts  LLM call + server-side grounding verification
lib/
  types.ts              typed analysis schema
  grounding.ts          deterministic quote-verification guardrail (tested)
  sample.ts             demo filing (fictional company)
```

## A line for your CV

> **FilingIQ** — Built and deployed a grounded LLM tool (Next.js, TypeScript, Anthropic API, Vercel) that extracts KPIs, risks, sentiment, and guidance from HK-listed filings as structured data, with a deterministic verification layer that checks every model claim against the source text and flags ungrounded output — surfacing a grounding score to mitigate LLM hallucination.

## Limitations (worth knowing / saying in an interview)

- Verification confirms a claim is **quoted from the document**, not that the model's interpretation or severity label is correct.
- Long filings are truncated to ~40k characters; a production version would chunk + retrieve.
- Sentiment is a single coarse label; real research would score per-section.

---

For research support only. Not investment advice.
