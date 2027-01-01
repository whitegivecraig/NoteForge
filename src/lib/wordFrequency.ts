import { normalizeLookupWord, simpleWordStems } from "./wordLookup.ts";

/**
 * 常见度词频分档（懒加载）：
 * 档 0 = 前 1000 词，档 1 = 1001–2000，档 2 = 2001–4000，档 3 = 4001–8000，
 * 档 4 = 8001–15000，档 5 = 15000 以外 / 词表未收录（生僻）。
 * 数据来源与许可见 docs/wordlists/README.md（CC BY-SA 4.0）。
 */
export const UNLISTED_FREQUENCY_BAND = 5;
export const WORD_FREQUENCY_BAND_COUNT = 6;

export interface WordFrequencyIndex {
  /** 归一化原词 → 常见度档位（0–4）。 */
  bandByWord: Map<string, number>;
  /** 查询任意词形的常见度档位（含简单词干回退、连字符拆词、缩写按高频处理）。 */
  bandOf(word: string): number;
}

export function buildWordFrequencyIndex(bandTexts: readonly string[]): WordFrequencyIndex {
  const bandByWord = new Map<string, number>();
  bandTexts.forEach((text, band) => {
    for (const raw of text.split(/\s+/)) {
      const word = raw.trim().toLowerCase();
      if (word && !bandByWord.has(word)) bandByWord.set(word, band);
    }
  });

  const bandOf = (raw: string): number => {
    const b = normalizeLookupWord(raw);
    if (!b) return UNLISTED_FREQUENCY_BAND;
    // 缩写 / 所有格（don't、o'clock、it's）都是极高频口语词，按第一档处理。
    if (b.includes("'")) return 0;
    // 连字符复合词（well-being、brother-in-law）取各组成部分里最生僻的一档。
    if (b.includes("-")) {
      const parts = b.split("-").filter(Boolean);
      if (parts.length > 1) {
        return Math.max(...parts.map((part) => bandOf(part)));
      }
    }
    const direct = bandByWord.get(b);
    if (direct !== undefined) return direct;
    let best = UNLISTED_FREQUENCY_BAND;
    for (const stem of simpleWordStems(b)) {
      const band = bandByWord.get(stem);
      if (band !== undefined && band < best) best = band;
    }
    return best;
  };

  return { bandByWord, bandOf };
}

let cachedIndex: WordFrequencyIndex | null = null;
let loadingPromise: Promise<WordFrequencyIndex> | null = null;

/** 懒加载词频表（单独异步 chunk，不进主包；加载一次后缓存）。 */
export function loadWordFrequencyIndex(): Promise<WordFrequencyIndex> {
  if (cachedIndex) return Promise.resolve(cachedIndex);
  if (!loadingPromise) {
    loadingPromise = import("./wordFrequencyData.ts").then((mod) => {
      cachedIndex = buildWordFrequencyIndex(mod.WORD_FREQUENCY_BAND_TEXTS);
      return cachedIndex;
    });
  }
  return loadingPromise;
}
