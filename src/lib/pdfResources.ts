/**
 * Offline pdf.js resource locations.
 *
 * pdf.js needs Adobe CMaps (Chinese/Japanese/Korean encodings), the 14 standard
 * PDF fonts, the wasm decoders (JPEG2000/JBIG2/QCMS) and ICC profiles to draw
 * many textbook PDFs. Without them pages with embedded CID fonts render blank
 * (e.g. 《27张宇基础30讲概率》第 9 页). The files are copied from `pdfjs-dist`
 * into `public/pdfjs/` at build/vendoring time so the reader never depends on
 * the network.
 */
export interface PdfjsAssetPaths {
  cMapUrl: string;
  standardFontDataUrl: string;
  wasmUrl: string;
  iccUrl: string;
}

function ensureTrailingSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

function resolveBaseUrl(): string {
  const envBase =
    (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
  if (typeof document !== "undefined" && document.baseURI) {
    try {
      return new URL(envBase, document.baseURI).href;
    } catch {
      // fall through to the raw base
    }
  }
  return envBase;
}

export function pdfjsAssetPaths(baseUrl?: string): PdfjsAssetPaths {
  const base = ensureTrailingSlash(baseUrl ?? resolveBaseUrl());
  return {
    cMapUrl: `${base}pdfjs/cmaps/`,
    standardFontDataUrl: `${base}pdfjs/standard_fonts/`,
    wasmUrl: `${base}pdfjs/wasm/`,
    iccUrl: `${base}pdfjs/iccs/`,
  };
}

/** Builds the `getDocument` options with local CMaps / fonts / wasm / ICC. */
export function pdfjsDocumentOptions(data: Uint8Array, baseUrl?: string) {
  return {
    data,
    cMapPacked: true,
    // pdf.js compiles font/CMap helpers with `new Function` when eval is
    // allowed. The desktop window runs under a strict CSP without
    // 'unsafe-eval', so opt into the interpreter path instead.
    isEvalSupported: false,
    ...pdfjsAssetPaths(baseUrl),
  };
}