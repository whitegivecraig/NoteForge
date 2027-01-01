/**
 * PDF text helpers for in-document find (NF-062).
 *
 * PDFs that embed subset fonts frequently leak glyphs that do not belong in the
 * visible text: Private Use Area code points (e.g. U+100000, drawn as little
 * boxes) and mis-mapped punctuation such as U+A3AC in place of the comma "，".
 * Both the hit snippets and the text-layer highlighter run on cleaned text.
 * The highlighter additionally remembers where each cleaned character lives in
 * the DOM so matches that span several pdf.js text spans can still be painted.
 */

const PUA_RANGES = "\\uE000-\\uF8FF\\u{F0000}-\\u{FFFFD}\\u{100000}-\\u{10FFFD}\\uFFFD";
const DROP_RANGES =
  `${PUA_RANGES}\\u00AD\\u034F\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\u3164\\uFE00-\\uFE0F\\uFEFF\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F`;

const DROP_GLOBAL_RE = new RegExp(`[${DROP_RANGES}]`, "gu");
const DROP_SINGLE_RE = new RegExp(`^[${DROP_RANGES}]$`, "u");

/** Code points that subset fonts use for ASCII / CJK punctuation. */
const CHAR_REPLACEMENTS: Record<string, string> = {
  "\uA3AC": "，",
  "\u{1001BA}": "…",
};

const CHAR_REPLACEMENT_RE = new RegExp(
  `[${Object.keys(CHAR_REPLACEMENTS)
    .map((ch) => `\\u{${(ch.codePointAt(0) ?? 0).toString(16)}}`)
    .join("")}]`,
  "gu",
);

/**
 * Cleans raw PDF text for searching and snippet display: restores known
 * mis-mapped punctuation, drops Private Use Area glyphs, zero-width / control
 * characters and replacement characters, and collapses whitespace runs.
 */
export function sanitizePdfText(raw: string): string {
  return raw
    .replace(CHAR_REPLACEMENT_RE, (ch) => CHAR_REPLACEMENTS[ch] ?? ch)
    .replace(DROP_GLOBAL_RE, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export interface PdfTextChar {
  node: Text;
  offset: number;
  length: number;
}

export interface PdfCleanText {
  text: string;
  chars: PdfTextChar[];
}

/**
 * Builds the cleaned, lower-cased text of a list of text nodes together with a
 * per-UTF-16-unit map back to the original DOM positions.
 */
export function buildPdfCleanText(nodes: Text[]): PdfCleanText {
  const chars: PdfTextChar[] = [];
  let text = "";
  let pendingSpace: PdfTextChar | null = null;

  const push = (value: string, entry: PdfTextChar) => {
    for (let k = 0; k < value.length; k += 1) {
      chars.push(entry);
      text += value[k];
    }
  };

  for (const node of nodes) {
    const raw = node.data;
    for (let i = 0; i < raw.length; ) {
      const cp = raw.codePointAt(i) ?? 0;
      const unit = cp > 0xffff ? 2 : 1;
      const ch = raw.slice(i, i + unit);
      const offset = i;
      i += unit;
      const replaced = CHAR_REPLACEMENTS[ch];
      if (replaced !== undefined) {
        if (pendingSpace) {
          chars.push(pendingSpace);
          text += " ";
          pendingSpace = null;
        }
        push(replaced.toLowerCase(), { node, offset, length: unit });
        continue;
      }
      if (DROP_SINGLE_RE.test(ch)) continue;
      if (/\s/u.test(ch)) {
        if (!pendingSpace) pendingSpace = { node, offset, length: unit };
        continue;
      }
      if (pendingSpace) {
        chars.push(pendingSpace);
        text += " ";
        pendingSpace = null;
      }
      push(ch.toLowerCase(), { node, offset, length: unit });
    }
  }
  return { text, chars };
}

function collectTextNodes(container: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.data.length > 0) nodes.push(node);
  }
  return nodes;
}

/**
 * Finds every occurrence of `query` inside a rendered pdf.js text layer and
 * returns DOM ranges; matches may cross span boundaries.
 */
export function findPdfTextRanges(container: HTMLElement, query: string, limit = 60): Range[] {
  const needle = sanitizePdfText(query).toLowerCase();
  if (!needle) return [];
  const { text, chars } = buildPdfCleanText(collectTextNodes(container));
  if (!text) return [];
  const ranges: Range[] = [];
  let from = 0;
  while (ranges.length < limit) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    const first = chars[at];
    const last = chars[at + needle.length - 1];
    if (first && last) {
      try {
        const range = document.createRange();
        range.setStart(first.node, first.offset);
        range.setEnd(last.node, last.offset + last.length);
        ranges.push(range);
      } catch {
        // Stale text node (re-rendered while scanning): skip this hit.
      }
    }
    from = at + Math.max(1, needle.length);
  }
  return ranges;
}

// --- CSS Custom Highlight API bridge -------------------------------------

export interface PdfFindFocus {
  page: number;
  query: string;
  /** 0-based occurrence of the query on that page. */
  occurrence: number;
  /** Changes on every jump so re-clicking the same hit repaints and scrolls. */
  token: number;
}

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): void;
}

interface HighlightApi {
  registry: HighlightRegistryLike;
  HighlightCtor: new (...ranges: Range[]) => unknown;
}

function getHighlightApi(): HighlightApi | null {
  if (typeof CSS === "undefined" || typeof Highlight === "undefined") return null;
  const registry = (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights;
  if (!registry || typeof registry.set !== "function") return null;
  return { registry, HighlightCtor: Highlight as unknown as HighlightApi["HighlightCtor"] };
}

const ALL_HITS_NAME = "nf-find-hit";
const CURRENT_HIT_NAME = "nf-find-current";

/** Which page currently owns the global highlight registry entry. */
let highlightOwnerPage: number | null = null;

/**
 * Paints all hits on the page and the focused one more strongly. Returns the
 * focused range (or null when the text layer does not contain the query).
 */
export function applyPdfFindHighlight(
  container: HTMLElement,
  query: string,
  occurrence: number,
  pageNumber: number,
): Range | null {
  const api = getHighlightApi();
  if (!api) return null;
  const ranges = findPdfTextRanges(container, query);
  if (ranges.length === 0) return null;
  const target = ranges[Math.min(Math.max(0, occurrence), ranges.length - 1)];
  try {
    api.registry.set(ALL_HITS_NAME, new api.HighlightCtor(...ranges));
    api.registry.set(CURRENT_HIT_NAME, new api.HighlightCtor(target));
    highlightOwnerPage = pageNumber;
  } catch {
    return null;
  }
  return target;
}

/** Clears the find highlight; when `pageNumber` is given only that page's entry is removed. */
export function clearPdfFindHighlight(pageNumber?: number): void {
  if (pageNumber !== undefined && highlightOwnerPage !== pageNumber) return;
  const api = getHighlightApi();
  if (api) {
    try {
      api.registry.delete(ALL_HITS_NAME);
      api.registry.delete(CURRENT_HIT_NAME);
    } catch {
      // ignore: registry already empty
    }
  }
  highlightOwnerPage = null;
}