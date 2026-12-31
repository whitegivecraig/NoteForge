// Offline text-to-speech over the Web Speech API (`speechSynthesis`).
// Everything here goes through the browser/OS voice packs that are already
// installed, so no network request and no extra dependency is involved.
// The pure helpers (markdown cleaning, language picking, voice ranking, chunking)
// stay free of React / Tauri imports so qa/pure.mjs can exercise them with Node's
// type strip. Every entry point is defensive: a missing engine or a machine with
// no voice pack returns `{ ok: false, reason }` instead of throwing.

export type TtsUnavailableReason = "unsupported" | "no-voice" | "empty" | "error";

export interface TtsSpeakResult {
  ok: boolean;
  reason?: TtsUnavailableReason;
  /** Voice language actually used (only on success). */
  lang?: string;
  /** How many utterances were queued (only on success). */
  chunks?: number;
}

/** Minimal shape shared by `SpeechSynthesisVoice` and the stubs used in tests. */
export interface TtsVoiceLike {
  name?: string;
  lang?: string;
  localService?: boolean;
  default?: boolean;
}

export const TTS_ZH_LANG = "zh-CN";
export const TTS_EN_LANG = "en-US";
/** Chromium drops utterances that stay silent too long, so long notes are queued
 *  as several short sentences instead of one huge blob. */
export const TTS_MAX_CHUNK_CHARS = 160;

const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/gu;
const LATIN_WORD_PATTERN = /[A-Za-z]+(?:['’-][A-Za-z]+)*/g;
const CJK_SENTENCE_END = "。！？；!?;…";
const CJK_SENTENCE_END_CHARS = new Set(Array.from(CJK_SENTENCE_END));

/**
 * Turns a note body into something worth reading aloud: strips Markdown syntax,
 * renders `[[doc:<id>#<page>|<label>]]` source links as their label (or drops
 * them when unlabeled) and collapses the whitespace.
 */
export function cleanTextForSpeech(raw: string): string {
  if (typeof raw !== "string" || raw.trim() === "") return "";
  let text = raw;

  // Backslash escapes are parked on placeholders first, so `\*` stays a literal
  // asterisk instead of being eaten by the emphasis passes below.
  const escaped: string[] = [];
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!>~$|])/g, (_match, char: string) => {
    escaped.push(char);
    return `\u0000${escaped.length - 1}\u0000`;
  });

  // Harness source links: `[[doc:<id>#<page>|<label>]]` → label.
  text = text.replace(/\[\[doc:[^\]]*\]\]/gi, (match) => {
    const body = match.slice(2, -2);
    const pipe = body.indexOf("|");
    if (pipe < 0) return " ";
    return ` ${body.slice(pipe + 1).trim()} `;
  });
  // Ordinary note wikilinks: `[[title]]` / `[[title|label]]` → title or label.
  text = text.replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_match, target: string, label?: string) => {
    const shown = (label ?? "").trim() || target.trim();
    return ` ${shown} `;
  });

  // Fenced code blocks are not spoken at all.
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/~~~[\s\S]*?~~~/g, " ");
  // Inline code keeps its words, only the backticks go.
  text = text.replace(/`([^`]*)`/g, "$1");
  // Images → alt text, links → link text, autolinks → nothing.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, " $1 ");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, " $1 ");
  text = text.replace(/<((?:https?|mailto):[^>\s]+)>/gi, " ");
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, " ");
  text = text.replace(/https?:\/\/[^\s)\]}，。；、]+/gi, " ");

  // Line-level markers: headings, quotes, rules, checkboxes, bullets, numbering.
  text = text.replace(/^\s{0,3}#{1,6}\s*/gm, "");
  text = text.replace(/^\s{0,3}(?:>\s?)+/gm, "");
  text = text.replace(/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/gm, " ");
  text = text.replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, "");
  text = text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "");

  // Table separator rows and pipes.
  text = text.replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/gm, " ");
  text = text.replace(/\|/g, " ");

  // Inline emphasis / strike / math delimiters.
  text = text.replace(/~~([^~]+)~~/g, "$1");
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/__([^_]+)__/g, "$1");
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1$2");
  text = text.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, "$1$2");
  text = text.replace(/\${1,2}([^$]*)\${1,2}/g, " $1 ");
  // Footnote references.
  text = text.replace(/\[\^[^\]]*\]/g, " ");
  // Stray bracket debris that survived the passes above.
  text = text.replace(/[\[\]]/g, " ");
  // Put escaped literals back.
  text = text.replace(/\u0000(\d+)\u0000/g, (_match, index: string) => escaped[Number(index)] ?? "");

  // No floating spaces around punctuation once the markers are gone.
  text = text.replace(/\s+([，。！？；：、）》」』】…～,.!?;:)\]}>])/g, "$1");
  text = text.replace(/([（《「『【(])\s+/g, "$1");

  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
}

/** `zh` / `zh-cn` / `zh-Hans` → `zh-CN`, `en` → `en-US`, `en-gb` → `en-GB`. */
export function normalizeSpeechLang(lang: unknown): string {
  if (typeof lang !== "string") return "";
  const raw = lang.trim().replace(/_/g, "-");
  if (!raw) return "";
  const lower = raw.toLowerCase();
  if (lower === "zh" || lower === "zh-hans" || lower === "zh-cn" || lower === "zh-sg") return TTS_ZH_LANG;
  if (lower === "zh-tw" || lower === "zh-hk" || lower === "zh-mo" || lower === "zh-hant") return "zh-TW";
  if (lower === "en") return TTS_EN_LANG;
  if (lower === "ja" || lower === "jp") return "ja-JP";
  if (lower === "ru") return "ru-RU";
  if (lower === "de") return "de-DE";
  const parts = raw.split("-");
  const primary = parts[0].toLowerCase();
  const region = parts.length > 1 ? parts[1].toUpperCase() : "";
  return region ? `${primary}-${region}` : primary;
}

/**
 * Picks the reading language for a piece of text: an explicit `lang` wins,
 * otherwise mostly-Chinese text reads as `zh-CN`, Japanese (kana) as `ja-JP`,
 * Russian (Cyrillic) as `ru-RU`, and otherwise mostly-Latin text as `en-US`.
 */
export function resolveSpeechLang(text: string, lang?: string): string {
  const requested = normalizeSpeechLang(lang);
  if (requested) return requested;
  const source = typeof text === "string" ? text : "";
  const cjk = source.match(CJK_PATTERN)?.length ?? 0;
  const latinWords = source.match(LATIN_WORD_PATTERN)?.length ?? 0;
  const kana = (source.match(/[\u3040-\u30ff]/g) ?? []).length;
  const cyrillic = (source.match(/[\u0400-\u04FF]/g) ?? []).length;
  if (kana >= 2 && kana > latinWords * 2) return "ja-JP";
  if (cyrillic >= 3 && cyrillic > latinWords * 2) return "ru-RU";
  if (cjk === 0 && latinWords === 0) return TTS_ZH_LANG;
  return cjk >= latinWords ? TTS_ZH_LANG : TTS_EN_LANG;
}

/** Ordered voice languages to try, so `en-US` can fall back to `en-GB`. */
export function speechLangCandidates(lang: string): string[] {
  const normalized = normalizeSpeechLang(lang) || TTS_ZH_LANG;
  const [primary] = normalized.split("-");
  const extra: Record<string, string[]> = {
    en: ["en-US", "en-GB"],
    zh: ["zh-CN", "zh-TW"],
    ja: ["ja-JP"],
    ru: ["ru-RU"],
    de: ["de-DE", "de-AT", "de-CH"],
  };
  const order = [normalized, ...(extra[primary] ?? []), primary];
  return order.filter((value, index) => value && order.indexOf(value) === index);
}

/**
 * Ranks installed voices for `lang`: exact language first, then the sibling
 * region (`en-GB` for `en-US`), then any voice of the same primary language.
 * Offline (local) voices and the platform default get a small bonus.
 */
export function pickVoice<T extends TtsVoiceLike>(voices: readonly T[], lang: string): T | null {
  if (!Array.isArray(voices) || voices.length === 0) return null;
  const candidates = speechLangCandidates(lang);
  let best: T | null = null;
  let bestScore = 0;
  for (const voice of voices) {
    const voiceLang = typeof voice?.lang === "string" ? voice.lang.trim().toLowerCase().replace(/_/g, "-") : "";
    const index = candidates.findIndex((candidate) => candidate.toLowerCase() === voiceLang);
    const primary = voiceLang.split("-")[0];
    const primaryIndex = candidates.findIndex((candidate) => candidate.split("-")[0].toLowerCase() === primary);
    let score = 0;
    if (index >= 0) score = (candidates.length - index) * 10;
    else if (primary && primaryIndex >= 0) score = (candidates.length - primaryIndex) * 3;
    if (score === 0) continue;
    if (voice.localService === true) score += 2;
    if (voice.default === true) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }
  return best;
}

/** Splits long text into speakable sentences so the engine does not cut it off. */
export function splitSpeechChunks(text: string, maxChars: number = TTS_MAX_CHUNK_CHARS): string[] {
  const normalized = (typeof text === "string" ? text : "").replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const limit = Number.isFinite(maxChars) && maxChars >= 40 ? Math.floor(maxChars) : TTS_MAX_CHUNK_CHARS;
  const softLimit = Math.max(24, Math.ceil(limit / 3));
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    const piece = current.trim();
    if (piece) chunks.push(piece);
    current = "";
  };
  for (const char of Array.from(normalized)) {
    current += char;
    const atSentenceEnd = CJK_SENTENCE_END_CHARS.has(char);
    const atLatinStop = char === " " && current.length > 1 && current[current.length - 2] === ".";
    if (current.length >= limit || ((atSentenceEnd || atLatinStop) && current.length >= softLimit)) {
      flush();
    }
  }
  flush();
  return chunks;
}

type TtsWindow = Window &
  typeof globalThis & {
    speechSynthesis?: SpeechSynthesis;
    SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
  };

function getTtsWindow(): TtsWindow | null {
  const candidate = (globalThis as { window?: TtsWindow }).window;
  if (!candidate) return null;
  if (!candidate.speechSynthesis) return null;
  if (typeof candidate.SpeechSynthesisUtterance !== "function") return null;
  return candidate;
}

function listVoices(win: TtsWindow): SpeechSynthesisVoice[] {
  const synth = win.speechSynthesis;
  if (!synth || typeof synth.getVoices !== "function") return [];
  try {
    const voices = synth.getVoices();
    return Array.isArray(voices) ? voices : [];
  } catch {
    return [];
  }
}

interface NativeTtsBridge {
  isTtsAvailable?: () => boolean;
  isTtsSpeaking?: () => boolean;
  speakText?: (text: string, lang: string, rate: number) => boolean;
  stopTts?: () => void;
}

function getNativeTtsBridge(): NativeTtsBridge | null {
  try {
    const win = (globalThis as { window?: { NoteForgeNative?: NativeTtsBridge } }).window;
    const bridge = win?.NoteForgeNative;
    if (bridge && typeof bridge.speakText === "function") return bridge;
    return null;
  } catch {
    return null;
  }
}

/** True when the platform exposes an offline speech engine at all. */
export function isTtsAvailable(): boolean {
  try {
    const nativeBridge = getNativeTtsBridge();
    if (nativeBridge && nativeBridge.isTtsAvailable?.() !== false) return true;
    return getTtsWindow() !== null;
  } catch {
    return false;
  }
}

/**
 * Queues `text` for offline reading. Never throws: unsupported platforms, empty
 * text and machines without an installed voice pack all resolve to
 * `{ ok: false, reason }` so the UI can stay quiet.
 */
export function speakText(text: string, lang?: string, rate?: number): TtsSpeakResult {
  try {
    const spoken = cleanTextForSpeech(text);
    if (!spoken) return { ok: false, reason: "empty" };
    const resolvedLang = resolveSpeechLang(spoken, lang);
    const chunks = splitSpeechChunks(spoken);
    if (chunks.length === 0) return { ok: false, reason: "empty" };
    const safeRate =
      typeof rate === "number" && Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : 1;

    // Prefer Android native TextToSpeech when running inside the APK bridge
    // (Android WebView frequently omits window.speechSynthesis or has 0 voices).
    const nativeBridge = getNativeTtsBridge();
    if (nativeBridge?.speakText && nativeBridge.isTtsAvailable?.() !== false) {
      nativeBridge.stopTts?.();
      const ok = nativeBridge.speakText(spoken, resolvedLang, safeRate);
      if (ok) {
        return { ok: true, lang: resolvedLang, chunks: chunks.length };
      }
    }

    const win = getTtsWindow();
    if (!win) return { ok: false, reason: "unsupported" };
    const synth = win.speechSynthesis;
    const Utterance = win.SpeechSynthesisUtterance;
    if (!synth || typeof Utterance !== "function") return { ok: false, reason: "unsupported" };

    const voices = listVoices(win);
    // An empty voice list means no offline voice pack is installed (or it is
    // still loading), and speaking silently would leave the UI stuck "playing".
    if (voices.length === 0) return { ok: false, reason: "no-voice" };

    // No matching language still reads fine: the engine picks its own default.
    const voice = pickVoice(voices, resolvedLang);

    stopSpeaking();
    for (const chunk of chunks) {
      const utterance = new Utterance(chunk);
      utterance.lang = (voice && voice.lang) || resolvedLang;
      if (voice) utterance.voice = voice;
      utterance.rate = safeRate;
      utterance.pitch = 1;
      synth.speak(utterance);
    }
    return { ok: true, lang: (voice && voice.lang) || resolvedLang, chunks: chunks.length };
  } catch {
    return { ok: false, reason: "error" };
  }
}

/** True while either native Android TTS or Web Speech API is actively speaking. */
export function isTtsSpeaking(): boolean {
  try {
    const nativeBridge = getNativeTtsBridge();
    if (nativeBridge && typeof nativeBridge.isTtsSpeaking === "function") {
      return Boolean(nativeBridge.isTtsSpeaking());
    }
    const synth = getTtsWindow()?.speechSynthesis;
    return Boolean(synth && (synth.speaking || synth.pending));
  } catch {
    return false;
  }
}

/** Cancels whatever is being read (and drops the pending queue). Never throws. */
export function stopSpeaking(): boolean {
  try {
    const nativeBridge = getNativeTtsBridge();
    if (nativeBridge?.stopTts) {
      nativeBridge.stopTts();
    }
    const win = getTtsWindow();
    const synth = win?.speechSynthesis;
    if (!synth || typeof synth.cancel !== "function") return Boolean(nativeBridge?.stopTts);
    synth.cancel();
    return true;
  } catch {
    return false;
  }
}
