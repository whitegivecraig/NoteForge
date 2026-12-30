import JSZip from "jszip";

// EPUB 解析 / 章节排版 / 文本分页等纯排版辅助（从 DocumentReader.tsx 原样抽离，行为不变）。

// ---- 生词本 (vocabulary book) helpers --------------------------------------
/** Hard sentence terminators: CJK / Latin punctuation and line breaks (no period). */
export const HARD_SENTENCE_BREAK = /[。！？!?；;\n\r]/;

/**
 * A "." only closes a sentence when a space, a capital or CJK text follows, so
 * numbers like "0.45 μm" or "99.9999%" never get sliced in the middle.
 */
export function isSentenceEndAt(text: string, index: number): boolean {
  const ch = text[index];
  if (!ch) return false;
  if (HARD_SENTENCE_BREAK.test(ch)) return true;
  if (ch !== ".") return false;
  const next = text[index + 1];
  return !next || /\s/.test(next) || /[A-Z\u4e00-\u9fa5]/.test(next);
}

/**
 * Climb from the selected node to the nearest block that already holds enough
 * surrounding text, so a single PDF text-layer span (one word) still yields the
 * whole sentence instead of just the word itself.
 */
export function selectionContextBlock(anchorEl: Element, minChars: number): Element {
  let best: Element = anchorEl;
  let node: Element | null = anchorEl;
  for (let depth = 0; node && depth < 8; depth += 1) {
    const len = (node.textContent ?? "").length;
    // Never drag a whole chapter / scroll container in: measuring a selection
    // offset against 50k characters would make every drag feel laggy.
    if (len > 20000) break;
    best = node;
    if (len >= minChars && len >= 40) return node;
    node = node.parentElement;
  }
  return best;
}

/** Slice the sentence that wraps [start, end) in `text`; keeps terminal punctuation. */
export function sliceSentenceAt(text: string, start: number, end: number): string {
  if (!text) return "";
  const from0 = Math.max(0, Math.min(start, text.length));
  const to0 = Math.max(from0, Math.min(end, text.length));
  let from = from0;
  while (from > 0 && !isSentenceEndAt(text, from - 1)) from -= 1;
  let to = to0;
  while (to < text.length && !isSentenceEndAt(text, to)) to += 1;
  if (to < text.length) to += 1;
  const raw = text.slice(from, to).replace(/\s+/g, " ").trim();
  return raw.length > 240 ? `${raw.slice(0, 240)}…` : raw;
}

/** Best-effort JSON reader for the AI completion reply (models like to wrap it). */
export function parseVocabAiReply(raw: string): { phonetic: string; meaning: string; roots: string } {
  const trimmed = (raw ?? "").trim();
  const empty = { phonetic: "", meaning: "", roots: "" };
  if (!trimmed) return empty;
  const match = /\{[\s\S]*\}/.exec(trimmed);
  if (!match) return { ...empty, meaning: trimmed.slice(0, 120) };
  try {
    const obj = JSON.parse(match[0]) as Record<string, unknown>;
    const pick = (key: string) =>
      typeof obj[key] === "string" ? (obj[key] as string).trim() : "";
    return { phonetic: pick("phonetic"), meaning: pick("meaning"), roots: pick("roots") };
  } catch {
    return { ...empty, meaning: trimmed.slice(0, 120) };
  }
}

export const MAX_TEXT_DECODE_BYTES = 8 * 1024 * 1024;
export const TEXT_PAGE_CHARS = 12000;
// Reader horizontal pan gesture tuning (must match InkCanvasView.kt on Android):
// sideways drag must exceed the deadzone (px) and clearly beat the vertical axis
// before the scroll container is allowed to move horizontally.
export const READER_H_PAN_DEADZONE_PX = 28;
export const READER_V_LOCK_PX = 14;

export function paginateText(raw: string, charsPerPage = TEXT_PAGE_CHARS): string[] {
  const normalized = raw.replace(/\r\n?/g, "\n");
  if (normalized.length <= charsPerPage) return [normalized];
  const pages: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    let end = Math.min(normalized.length, start + charsPerPage);
    if (end < normalized.length) {
      const nl = normalized.lastIndexOf("\n", end);
      if (nl > start + Math.floor(charsPerPage * 0.5)) {
        end = nl + 1;
      }
    }
    pages.push(normalized.slice(start, end));
    start = end;
  }
  return pages;
}

export function isImagePath(path: string): boolean {
  return /\.(png|jpe?g|webp|gif|bmp)$/i.test(path);
}

export function resolveZipPath(baseFile: string, href: string): string {
  const rawHref = href.split("#")[0].trim();
  let cleanHref = rawHref;
  try {
    cleanHref = decodeURIComponent(rawHref);
  } catch {
    // Malformed percent-encoding in a book href: keep the raw path instead of throwing.
  }
  const slashIdx = baseFile.lastIndexOf("/");
  const baseParts = slashIdx >= 0 ? baseFile.slice(0, slashIdx).split("/") : [];
  for (const part of cleanHref.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") baseParts.pop();
    else baseParts.push(part);
  }
  return baseParts.join("/");
}

export async function getEpubSpinePaths(zip: JSZip): Promise<string[]> {
  try {
    const containerEntry = zip.file("META-INF/container.xml");
    if (!containerEntry) return [];
    const containerXml = await containerEntry.async("string");
    const containerDoc = new DOMParser().parseFromString(containerXml, "application/xml");
    const opfPath = containerDoc.querySelector("rootfile")?.getAttribute("full-path");
    if (!opfPath) return [];
    const opfEntry = zip.file(opfPath);
    if (!opfEntry) return [];
    const opfXml = await opfEntry.async("string");
    const opfDoc = new DOMParser().parseFromString(opfXml, "application/xml");

    const manifest = new Map<string, string>();
    opfDoc.querySelectorAll("manifest > item").forEach((item) => {
      const id = item.getAttribute("id");
      const href = item.getAttribute("href");
      const mediaType = item.getAttribute("media-type") ?? "";
      if (id && href && (/html|xhtml|xml/i.test(mediaType) || /\.(xhtml|html|htm)$/i.test(href))) {
        manifest.set(id, resolveZipPath(opfPath, href));
      }
    });

    const ordered: string[] = [];
    opfDoc.querySelectorAll("spine > itemref").forEach((ref) => {
      const idref = ref.getAttribute("idref");
      if (!idref) return;
      const target = manifest.get(idref);
      if (target && zip.files[target] && !zip.files[target].dir) {
        ordered.push(target);
      }
    });
    return ordered;
  } catch {
    return [];
  }
}

export function guessMimeType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "svg":
      return "image/svg+xml";
    case "bmp":
      return "image/bmp";
    default:
      return "application/octet-stream";
  }
}

export async function buildEpubChapterHtml(
  zip: JSZip,
  chapterPath: string,
  zoom: number,
  assetCache: Map<string, string>,
): Promise<string> {
  const entry = zip.file(chapterPath);
  if (!entry) return "<p style='padding:24px;color:#64748b'>无法读取该章节内容。</p>";
  const rawHtml = await entry.async("string");
  const parser = new DOMParser();
  const parsed = parser.parseFromString(rawHtml, "text/html");
  if (!parsed.body) return "";

  // Strip scripts and event handlers for safe sandboxed rendering.
  parsed.querySelectorAll("script").forEach((el) => el.remove());

  const lookupZipEntry = (path: string) => {
    const direct = zip.file(path);
    if (direct) return direct;
    const lower = path.toLowerCase();
    const matchedKey = Object.keys(zip.files).find(
      (k) => !zip.files[k].dir && k.toLowerCase() === lower,
    );
    return matchedKey ? zip.file(matchedKey) : null;
  };

  const inlineAssetDataUrl = async (rawRef: string): Promise<string | null> => {
    if (!rawRef || /^(https?:|data:|blob:)/i.test(rawRef)) return null;
    const assetPath = resolveZipPath(chapterPath, rawRef);
    let dataUrl = assetCache.get(assetPath);
    if (!dataUrl) {
      const assetEntry = lookupZipEntry(assetPath);
      if (assetEntry) {
        const b64 = await assetEntry.async("base64");
        dataUrl = `data:${guessMimeType(assetPath)};base64,${b64}`;
        assetCache.set(assetPath, dataUrl);
      }
    }
    return dataUrl ?? null;
  };

  // Inline stylesheets from the EPUB archive.
  const cssParts: string[] = [];
  const links = Array.from(parsed.querySelectorAll('link[rel~="stylesheet"][href]'));
  for (const link of links) {
    const href = link.getAttribute("href");
    link.remove();
    if (!href || /^(https?:|data:)/i.test(href)) continue;
    const cssPath = resolveZipPath(chapterPath, href);
    const cssEntry = lookupZipEntry(cssPath);
    if (cssEntry) {
      cssParts.push(await cssEntry.async("string"));
    }
  }

  // Inline <img> images as base64 data URIs with per-book caching.
  const imgs = Array.from(parsed.querySelectorAll("img[src]"));
  for (const img of imgs) {
    const src = img.getAttribute("src");
    if (!src) continue;
    const dataUrl = await inlineAssetDataUrl(src);
    if (dataUrl) img.setAttribute("src", dataUrl);
  }

  // Inline SVG <image xlink:href="..."> / <image href="..."> (used by EPUB covers!).
  const svgImages = Array.from(parsed.querySelectorAll("image"));
  for (const svgImg of svgImages) {
    const rawHref =
      svgImg.getAttribute("xlink:href") ?? svgImg.getAttribute("href");
    if (!rawHref) continue;
    const dataUrl = await inlineAssetDataUrl(rawHref);
    if (dataUrl) {
      svgImg.setAttribute("href", dataUrl);
      svgImg.setAttribute("xlink:href", dataUrl);
    }
  }

  // Rewrite same-chapter TOC links (e.g. "part0000.xhtml#nav_point_1") to "#nav_point_1"
  // so clicking Table of Contents items jumps smoothly inside the sandboxed srcDoc iframe.
  const chapterFileName = chapterPath.split("/").pop() ?? "";
  parsed.querySelectorAll("a[href]").forEach((anchor) => {
    const href = anchor.getAttribute("href");
    if (!href || /^(https?:|mailto:|#)/i.test(href)) return;
    const [filePart, hash] = href.split("#");
    if (
      hash &&
      (filePart === "" ||
        filePart === chapterFileName ||
        resolveZipPath(chapterPath, filePart) === chapterPath)
    ) {
      anchor.setAttribute("href", `#${hash}`);
    }
  });

  const baseFontPx = Math.round(15 * zoom);
  const readerCss = `
    :root { color-scheme: light; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fcfaf5;
      color: #1e293b;
      font-family: "Noto Serif SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
      font-size: ${baseFontPx}px;
      line-height: 1.78;
      -webkit-font-smoothing: antialiased;
    }
    body {
      max-width: 780px;
      margin: 0 auto;
      padding: 28px 28px 64px;
      box-sizing: border-box;
      overflow-wrap: break-word;
    }
    h1, h2, h3, h4, h5, h6 {
      color: #0f172a;
      line-height: 1.35;
      margin-top: 1.4em;
      margin-bottom: 0.6em;
    }
    p { margin: 0.7em 0; }
    img, svg {
      max-width: 100% !important;
      max-height: 86vh;
      height: auto !important;
      border-radius: 6px;
      display: block;
      margin: 1em auto;
    }
    pre {
      background: #1e293b;
      color: #e2e8f0;
      padding: 14px 16px;
      border-radius: 10px;
      overflow-x: auto;
      font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
      font-size: 0.86em;
      line-height: 1.6;
      margin: 1em 0;
    }
    code {
      font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
      font-size: 0.88em;
      background: rgba(15, 23, 42, 0.06);
      padding: 0.12em 0.35em;
      border-radius: 4px;
    }
    pre code {
      background: transparent;
      padding: 0;
      color: inherit;
    }
    blockquote {
      margin: 1em 0;
      padding: 0.6em 1em;
      border-left: 3px solid #d97706;
      background: rgba(245, 158, 11, 0.08);
      border-radius: 0 8px 8px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 1em 0;
      font-size: 0.92em;
    }
    th, td {
      border: 1px solid rgba(15, 23, 42, 0.14);
      padding: 6px 10px;
      text-align: left;
    }
    th { background: rgba(15, 23, 42, 0.05); font-weight: 600; }
  `;

  const bookStyles = cssParts.map((c) => `<style>${c}</style>`).join("\n");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />${bookStyles}<style>${readerCss}</style></head><body>${parsed.body.innerHTML}</body></html>`;
}

