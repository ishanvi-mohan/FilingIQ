// Section-aware chunker for HK filing / earnings transcript text.
//
// Strategy:
//   1. Split on known HK-filing section headings (regex).
//   2. If a section is longer than TARGET_TOKENS, further split on paragraphs
//      with OVERLAP_TOKENS of carry-over so retrieved chunks don't lose context
//      at their edges.
//   3. Each chunk carries metadata so the UI can cite: doc name, section label,
//      and character offset back into the original document.

export interface Chunk {
  id: string;           // unique: `${docId}:${chunkIndex}`
  docId: string;        // opaque identifier for the source document
  docName: string;      // human-readable file/document name
  section: string | null; // heading detected above this chunk, if any
  text: string;         // the chunk text sent to the model
  charOffset: number;   // start offset in the original document text
}

// Approximate token count — 1 token ≈ 4 chars for English/financial text.
const CHARS_PER_TOKEN = 4;
const TARGET_TOKENS = 600;
const OVERLAP_TOKENS = 100;
const TARGET_CHARS = TARGET_TOKENS * CHARS_PER_TOKEN;   // 2400
const OVERLAP_CHARS = OVERLAP_TOKENS * CHARS_PER_TOKEN; // 400

// Common HK-filing section heading patterns (case-insensitive).
const HEADING_RE =
  /^(?:(?:\d+[\.\)]\s+)?(?:financial highlights?|management(?:'s)? discussion(?: and analysis)?|results? (?:highlights?|overview|summary)|key performance indicators?|outlook|guidance|risk factors?|liquidity|capital (?:resources?|management)|dividends?|corporate governance|chairman(?:'s)? (?:statement|message)|chief executive|business (?:review|overview)|segment (?:results?|performance)|notes? to (?:the )?(?:financial|condensed)|directors?(?:'s)? report|independent auditors?(?:'s)? report).*)$/im;

function detectHeadings(text: string): Array<{ label: string; offset: number }> {
  const headings: Array<{ label: string; offset: number }> = [];
  const lines = text.split("\n");
  let offset = 0;
  for (const line of lines) {
    if (HEADING_RE.test(line.trim()) && line.trim().length > 4) {
      headings.push({ label: line.trim(), offset });
    }
    offset += line.length + 1; // +1 for the '\n'
  }
  return headings;
}

function splitIntoParagraphWindows(
  text: string,
  baseOffset: number
): Array<{ text: string; offset: number }> {
  const windows: Array<{ text: string; offset: number }> = [];
  let pos = 0;

  while (pos < text.length) {
    // Take TARGET_CHARS, but prefer to break at paragraph boundary.
    let end = Math.min(pos + TARGET_CHARS, text.length);
    if (end < text.length) {
      // Walk back to the last double-newline within the target window.
      const slice = text.slice(pos, end);
      const lastPara = slice.lastIndexOf("\n\n");
      if (lastPara > TARGET_CHARS * 0.5) {
        end = pos + lastPara + 2; // include the double newline
      }
    }

    const chunkText = text.slice(pos, end).trim();
    if (chunkText.length > 20) {
      windows.push({ text: chunkText, offset: baseOffset + pos });
    }

    // Advance, keeping OVERLAP_CHARS of context.
    pos = Math.max(pos + 1, end - OVERLAP_CHARS);
  }

  return windows;
}

/**
 * Chunk a single document into retrievable segments.
 * @param docId   Stable identifier for the document (e.g. filename without ext).
 * @param docName Display name shown in citations.
 * @param text    Full plain text of the document.
 */
export function chunkDocument(
  docId: string,
  docName: string,
  text: string
): Chunk[] {
  const chunks: Chunk[] = [];
  const headings = detectHeadings(text);

  if (headings.length === 0) {
    // No headings detected — treat the whole document as one section and
    // split purely by paragraph windows.
    const windows = splitIntoParagraphWindows(text, 0);
    windows.forEach((w, i) => {
      chunks.push({
        id: `${docId}:${i}`,
        docId,
        docName,
        section: null,
        text: w.text,
        charOffset: w.offset,
      });
    });
    return chunks;
  }

  // With headings: treat each heading→next_heading span as a section.
  // Add a sentinel at the end so the last section is handled uniformly.
  const boundaries = [
    ...headings.map((h) => h.offset),
    text.length,
  ];

  headings.forEach((heading, hi) => {
    const sectionStart = boundaries[hi];
    const sectionEnd = boundaries[hi + 1];
    const sectionText = text.slice(sectionStart, sectionEnd);

    if (sectionText.length <= TARGET_CHARS) {
      // Fits in one chunk.
      const trimmed = sectionText.trim();
      if (trimmed.length > 20) {
        chunks.push({
          id: `${docId}:${chunks.length}`,
          docId,
          docName,
          section: heading.label,
          text: trimmed,
          charOffset: sectionStart,
        });
      }
    } else {
      // Too long — split into overlapping windows.
      const windows = splitIntoParagraphWindows(sectionText, sectionStart);
      windows.forEach((w) => {
        chunks.push({
          id: `${docId}:${chunks.length}`,
          docId,
          docName,
          section: heading.label,
          text: w.text,
          charOffset: w.offset,
        });
      });
    }
  });

  // Also capture any text before the first heading (preamble).
  if (headings[0].offset > 50) {
    const preamble = text.slice(0, headings[0].offset).trim();
    if (preamble.length > 20) {
      chunks.unshift({
        id: `${docId}:preamble`,
        docId,
        docName,
        section: null,
        text: preamble,
        charOffset: 0,
      });
    }
  }

  return chunks;
}

/**
 * Chunk multiple documents at once.
 */
export function chunkDocuments(
  docs: Array<{ docId: string; docName: string; text: string }>
): Chunk[] {
  return docs.flatMap((d) => chunkDocument(d.docId, d.docName, d.text));
}
