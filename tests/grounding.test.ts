import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isQuoteGrounded, scoreGrounding } from "../lib/grounding.js";

const SOURCE = `Group revenue increased 27% year-on-year to HK$4.82 billion, up from HK$3.80 billion in 2024.
Net profit attributable to shareholders was HK$486 million, representing a net margin of 10.1%.
The Board has recommended a final dividend of HK$0.18 per share.
Management remains cautious on the near-term macro environment.
Persistently high interest rates in the region may dampen consumer spending.
The Group faces intensifying competition from incumbent banks and other licensed virtual banks.`;

// ── isQuoteGrounded ───────────────────────────────────────────────────────────

describe("isQuoteGrounded — exact matches", () => {
  it("returns true for a verbatim quote", () => {
    assert.equal(
      isQuoteGrounded(
        "Net profit attributable to shareholders was HK$486 million, representing a net margin of 10.1%.",
        SOURCE
      ),
      true
    );
  });

  it("returns true for a partial clause that is a substring", () => {
    assert.equal(
      isQuoteGrounded("final dividend of HK$0.18 per share", SOURCE),
      true
    );
  });
});

describe("isQuoteGrounded — token-overlap fallback", () => {
  it("passes a quote with minor trailing truncation (>= 85% overlap)", () => {
    const truncated =
      "Group revenue increased 27% year-on-year to HK$4.82 billion, up from HK$3.80 billion in";
    assert.equal(isQuoteGrounded(truncated, SOURCE), true);
  });

  it("fails when only ~50% of tokens overlap (fabricated claim)", () => {
    const fabricated =
      "Revenue decreased 12% year-on-year to HK$3.10 billion due to market headwinds and rising costs";
    assert.equal(isQuoteGrounded(fabricated, SOURCE), false);
  });
});

describe("isQuoteGrounded — rejection cases", () => {
  it("rejects a fully fabricated quote", () => {
    assert.equal(
      isQuoteGrounded(
        "The company expects revenue of HK$10 billion next quarter driven by AI products.",
        SOURCE
      ),
      false
    );
  });

  it("rejects an empty string", () => {
    assert.equal(isQuoteGrounded("", SOURCE), false);
  });

  it("rejects a very short string (< 4 chars)", () => {
    assert.equal(isQuoteGrounded("OK", SOURCE), false);
  });

  it("rejects a plausible-sounding but wrong-number quote", () => {
    assert.equal(
      isQuoteGrounded(
        "Net profit attributable to shareholders was HK$600 million, representing a net margin of 15%.",
        SOURCE
      ),
      false
    );
  });
});

// ── scoreGrounding ────────────────────────────────────────────────────────────

describe("scoreGrounding", () => {
  it("correctly tallies verified and unverified items", () => {
    const items = [
      {
        metric: "Revenue",
        value: "HK$4.82bn",
        quote:
          "Group revenue increased 27% year-on-year to HK$4.82 billion, up from HK$3.80 billion in 2024.",
      },
      {
        metric: "Net profit",
        value: "HK$486m",
        quote:
          "Net profit attributable to shareholders was HK$486 million, representing a net margin of 10.1%.",
      },
      {
        metric: "Invented KPI",
        value: "HK$999m",
        quote: "The company posted record earnings of HK$999 million in Q4 alone.",
      },
    ];

    const { graded, verified } = scoreGrounding(items, SOURCE);

    assert.equal(verified, 2);
    assert.equal(graded[0].verified, true);
    assert.equal(graded[1].verified, true);
    assert.equal(graded[2].verified, false);
  });

  it("returns verified=0 for an empty array", () => {
    const { graded, verified } = scoreGrounding([], SOURCE);
    assert.equal(verified, 0);
    assert.equal(graded.length, 0);
  });

  it("preserves all original item fields on graded output", () => {
    const items = [
      {
        metric: "Revenue",
        value: "HK$4.82bn",
        period: "FY2025",
        quote: "final dividend of HK$0.18 per share",
      },
    ];
    const { graded } = scoreGrounding(items, SOURCE);
    assert.equal(graded[0].metric, "Revenue");
    assert.equal(graded[0].period, "FY2025");
    assert.equal(graded[0].verified, true);
  });
});
