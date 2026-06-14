// Deterministic grounding check: a model claim is "verified" only if its
// quote appears (near-)verbatim in the source filing. This is the guardrail
// that separates FilingIQ from a plain LLM wrapper — the model cannot get
// credit for a fact it did not lift from the document.

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[-–—]/g, " ") // hyphen, en-dash, em-dash → space ("year-on-year")
    .replace(/[.,;:()%$]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isQuoteGrounded(quote: string, source: string): boolean {
  if (!quote || quote.trim().length < 4) return false;
  const nQuote = normalize(quote);
  const nSource = normalize(source);
  if (nSource.includes(nQuote)) return true;

  // Fallback: token-overlap. Tolerates minor truncation/elision in the quote
  // while still rejecting fabricated claims (which share few source tokens).
  const qTokens = nQuote.split(" ").filter((t) => t.length > 2);
  if (qTokens.length === 0) return false;
  const sourceSet = new Set(nSource.split(" "));
  const hits = qTokens.filter((t) => sourceSet.has(t)).length;
  return hits / qTokens.length >= 0.85;
}

export function scoreGrounding<T extends { quote: string }>(
  items: T[],
  source: string
): { graded: (T & { verified: boolean })[]; verified: number } {
  let verified = 0;
  const graded = items.map((it) => {
    const ok = isQuoteGrounded(it.quote, source);
    if (ok) verified += 1;
    return { ...it, verified: ok };
  });
  return { graded, verified };
}
