import type { Flashcard, OfflineDictEntry } from "./api";
import { reportUserStateWrite } from "./userStateBus.ts";
import {
  isTargetSingleWord,
  learningLanguageProfile,
  looksTargetText,
  readLearningLanguage,
  targetWordRegexSource,
  type LearningLanguageId,
} from "./learningLanguage.ts";
import {
  isVocabCard,
  parseVocabEntry,
  vocabWordForms,
  vocabWordFromFront,
} from "./vocab.ts";

/**
 * v1.5 互动英文精读纯逻辑层：
 * - 查词多级回退（本地生词本 0ms → 本地缓存 → 免费在线词典 → AI 语境释义）
 * - 英文文章切分（段落 / 句子边界 / 可点击单词 token）
 * - 词形匹配与词典 JSON / AI JSON 解析
 *
 * 本文件不直接依赖 Tauri / React，所有网络与 AI 能力通过 providers 注入，
 * 便于在 qa/pure.mjs 中用 Node 直接跑纯函数测试。
 */

export const DICT_CACHE_KEY = "noteforge:dict_cache:v1";
export const DICT_CACHE_MAX_ENTRIES = 600;

export interface WordDefinition {
  partOfSpeech: string;
  meanings: string[];
}

export interface WordLookupResult {
  word: string;
  phonetic: string;
  definitions: WordDefinition[];
  chineseMeaning: string;
  englishMeaning: string;
  examples: string[];
  /** v2.0 Batch 3：新增 offline（本地离线英汉词典，0 联网 0 API 费）。 */
  source: "local" | "offline" | "cache" | "online" | "ai";
  aiEnhanced?: boolean;
  /** 友好提示：如在线词典未返回中文释义、AI 未配置等。 */
  notice?: string;
}

export interface LookupProviderInfo {
  id: string;
  name?: string;
  isDefault?: boolean;
}

export interface LookupProviders {
  lookupOnline?: (word: string) => Promise<string>;
  /** v2.0 Batch 3：独立本地离线词典（offline_dict.db）查词；命中后不再联网、不调用 AI。 */
  lookupOfflineDict?: (word: string) => Promise<OfflineDictEntry | null>;
  listAiProviders?: () => Promise<LookupProviderInfo[]>;
  aiChat?: (
    providerId: string,
    messages: Array<{ role: string; content: string }>,
    temperature?: number,
  ) => Promise<string>;
}

interface CacheStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStore(): CacheStore | null {
  try {
    const candidate = (globalThis as { localStorage?: CacheStore }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

export function hasChinese(text: string): boolean {
  return CJK_RE.test(text);
}

/** 规范待查词：小写、统一撇号、去掉首尾非字母（支持外语字母，含日语长音符 ー）。 */
export function normalizeLookupWord(raw: string): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/^[^\p{L}]+/u, "")
    .replace(/[^\p{L}'\u30fc-]+$/u, "");
}

/** 简单词形归并：复数 / 过去式 / 进行时 / 副词等，用于生词高亮与本地命中。 */
export function simpleWordStems(word: string): string[] {
  const base = normalizeLookupWord(word).replace(/'s$/, "");
  if (!base) return [];
  const stems = new Set<string>([base]);
  const add = (value: string) => {
    if (value.length >= 3) stems.add(value);
  };
  if (base.endsWith("ies") && base.length > 4) add(`${base.slice(0, -3)}y`);
  if (base.endsWith("ied") && base.length > 4) add(`${base.slice(0, -3)}y`);
  if (base.endsWith("es") && base.length > 3) add(base.slice(0, -2));
  if (base.endsWith("s") && !base.endsWith("ss") && base.length > 3) add(base.slice(0, -1));
  if (base.endsWith("ing") && base.length > 5) {
    const stem = base.slice(0, -3);
    add(stem);
    add(`${stem}e`);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
  }
  if (base.endsWith("ed") && base.length > 4) {
    const stem = base.slice(0, -2);
    add(stem);
    add(`${stem}e`);
    if (stem.length > 2 && stem[stem.length - 1] === stem[stem.length - 2]) {
      add(stem.slice(0, -1));
    }
  }
  if (base.endsWith("ly") && base.length > 4) add(base.slice(0, -2));
  return [...stems];
}

/**
 * 这些高频功能词只允许原词精确匹配，不参与词干 / 屈折匹配：
 * 避免 "will" 命中 "willing"、"with" 命中 "wither"、"is" 命中 "i" 这类误判。
 */
export const EXACT_MATCH_ONLY_WORDS = new Set<string>([
  "a", "an", "the", "i", "me", "my", "mine", "you", "your", "yours",
  "he", "him", "his", "she", "her", "hers", "it", "its", "we", "us", "our", "ours",
  "they", "them", "their", "theirs",
  "be", "am", "is", "are", "was", "were", "been", "being",
  "do", "does", "did", "done", "have", "has", "had", "having",
  "will", "would", "shall", "should", "can", "could", "may", "might", "must",
  "and", "or", "but", "nor", "so", "yet", "for", "of", "to", "in", "on", "at", "by",
  "with", "from", "as", "into", "onto", "over", "under", "about", "after", "before",
  "between", "through", "during", "without", "within", "upon", "off", "out", "up", "down",
  "per", "via", "than", "then", "that", "this", "these", "those", "there", "here",
  "when", "where", "why", "how", "what", "which", "who", "whom", "whose",
  "if", "unless", "while", "because", "although", "though", "since", "until", "till", "whether",
  "not", "no", "yes", "very", "too", "also", "just", "only", "even", "still", "already",
  "all", "any", "both", "each", "few", "more", "most", "much", "many", "some", "such",
  "own", "same", "other", "another", "every",
]);

/** 判断生词本里的词与文章 token 是否匹配（忽略大小写与简单词形）。 */
export function wordMatchesVocab(cardWord: string, token: string): boolean {
  const a = normalizeLookupWord(cardWord);
  const b = normalizeLookupWord(token);
  if (!a || !b) return false;
  if (a === b) return true;
  // 功能词只接受原词命中；既不再用 token 的屈折形式反推词卡，也不让词干把 will 归到 willing。
  if (EXACT_MATCH_ONLY_WORDS.has(b)) return false;
  const left = new Set(simpleWordStems(a));
  const right = simpleWordStems(b);
  if (right.some((form) => left.has(form))) return true;
  return vocabWordForms(a).map(normalizeLookupWord).includes(b);
}

/**
 * 词形索引（v2.4 体验收口 · 英文精读卡顿修复）：
 * 把整个生词本一次性展开成「原词 / 词形 / 简单词干」三个集合，
 * 之后每个文章 token 只做 O(1) 查表，判定口径与逐词调用 wordMatchesVocab 完全一致，
 * 把「文章词数 × 词书词数」的双重循环降成「文章词数」。
 */
export interface VocabLookupIndex {
  /** 归一化后的生词原词。 */
  bases: Set<string>;
  /** 每个生词经 vocabWordForms 展开并归一化后的全部屈折词形。 */
  forms: Set<string>;
  /** 每个生词的 simpleWordStems 词干集合。 */
  stems: Set<string>;
}

/** 构建词形索引：只在生词本（cards）变化时做一次。 */
export function buildVocabLookupIndex(words: Iterable<string>): VocabLookupIndex {
  const bases = new Set<string>();
  const forms = new Set<string>();
  const stems = new Set<string>();
  for (const raw of words) {
    const a = normalizeLookupWord(raw);
    if (!a) continue;
    bases.add(a);
    for (const stem of simpleWordStems(a)) stems.add(stem);
    for (const form of vocabWordForms(a)) {
      const normalized = normalizeLookupWord(form);
      if (normalized) forms.add(normalized);
    }
  }
  return { bases, forms, stems };
}

/**
 * 用索引判断「生词本里是否有词能匹配该 token」，逐条对应 wordMatchesVocab 的判定：
 * 原词相同 / 功能词只认原词 / 简单词干相交 / 生词屈折词形含 token。
 */
export function vocabIndexMatches(index: VocabLookupIndex, token: string): boolean {
  const b = normalizeLookupWord(token);
  if (!b) return false;
  if (index.bases.has(b)) return true;
  if (EXACT_MATCH_ONLY_WORDS.has(b)) return false;
  for (const stem of simpleWordStems(b)) {
    if (index.stems.has(stem)) return true;
  }
  return index.forms.has(b);
}

/**
 * 生词本卡片查词索引（v2.4 · 点词查词去全量扫描）：
 * 按卡片顺序把每张单词卡的原词 / 简单词干 / 屈折词形登记到「词形 → 卡片下标列表」，
 * 点词时只取候选下标再按原顺序校验释义，候选判定与 wordMatchesVocab 逐条等价。
 */
export interface VocabCardIndex {
  /** 高亮判定用的词形索引（与 buildVocabLookupIndex 同结构）。 */
  lookup: VocabLookupIndex;
  /** 单词卡（按卡片顺序，只含归一化后非空的卡片）。 */
  cards: readonly Flashcard[];
  /** 与 cards 一一对应的展示词（entry.word || card.frontMd）。 */
  cardWords: string[];
  /** 原词 → 卡片下标列表。 */
  byBase: Map<string, number[]>;
  /** simpleWordStems 词干 → 卡片下标列表。 */
  byStem: Map<string, number[]>;
  /** vocabWordForms 归一化词形 → 卡片下标列表。 */
  byForm: Map<string, number[]>;
}

function pushCardIndex(map: Map<string, number[]>, key: string, index: number): void {
  const list = map.get(key);
  if (list) list.push(index);
  else map.set(key, [index]);
}

/** 为生词本卡片构建查词 / 高亮共用的词形索引（只读正面单词，不解析背面释义）。 */
export function buildVocabCardIndex(cards: readonly Flashcard[]): VocabCardIndex {
  const vocabCards: Flashcard[] = [];
  const cardWords: string[] = [];
  const byBase = new Map<string, number[]>();
  const byStem = new Map<string, number[]>();
  const byForm = new Map<string, number[]>();
  for (const card of cards) {
    if (!isVocabCard(card)) continue;
    const cardWord = vocabWordFromFront(card.frontMd) || card.frontMd;
    const a = normalizeLookupWord(cardWord);
    if (!a) continue;
    const idx = vocabCards.length;
    vocabCards.push(card);
    cardWords.push(cardWord);
    pushCardIndex(byBase, a, idx);
    for (const stem of simpleWordStems(a)) pushCardIndex(byStem, stem, idx);
    for (const form of vocabWordForms(a)) {
      const normalized = normalizeLookupWord(form);
      if (normalized) pushCardIndex(byForm, normalized, idx);
    }
  }
  return {
    lookup: {
      bases: new Set(byBase.keys()),
      forms: new Set(byForm.keys()),
      stems: new Set(byStem.keys()),
    },
    cards: vocabCards,
    cardWords,
    byBase,
    byStem,
    byForm,
  };
}

const vocabCardIndexCache = new WeakMap<readonly Flashcard[], VocabCardIndex>();

/** 按 cards 数组引用缓存索引：allFlashcards 引用稳定时切页签 / 多次点词只建一次。 */
export function getVocabCardIndex(cards: readonly Flashcard[]): VocabCardIndex {
  const cached = vocabCardIndexCache.get(cards);
  if (cached) return cached;
  const built = buildVocabCardIndex(cards);
  vocabCardIndexCache.set(cards, built);
  return built;
}

/** 按词形规则收集能匹配 token 的候选卡片下标（与 vocabIndexMatches / wordMatchesVocab 口径一致）。 */
function collectVocabCardCandidateIndices(index: VocabCardIndex, token: string): number[] {
  const b = normalizeLookupWord(token);
  if (!b) return [];
  const candidates = new Set<number>();
  const collect = (list: number[] | undefined) => {
    if (!list) return;
    for (const i of list) candidates.add(i);
  };
  collect(index.byBase.get(b));
  if (!EXACT_MATCH_ONLY_WORDS.has(b)) {
    for (const stem of simpleWordStems(b)) collect(index.byStem.get(stem));
    collect(index.byForm.get(b));
  }
  return [...candidates].sort((x, y) => x - y);
}

/** 返回文章 token 命中的全部单词卡（按卡片顺序；用于掌握度判定，优先取有复习记录的卡）。 */
export function findVocabCardsForToken(index: VocabCardIndex, token: string): Flashcard[] {
  return collectVocabCardCandidateIndices(index, token).map((idx) => index.cards[idx]);
}

/** 取文章 token 对应的一张单词卡：多张命中时优先有复习记录的、其次复习次数更多的。 */
export function pickVocabCardForToken(
  index: VocabCardIndex,
  token: string,
): Flashcard | null {
  const cards = findVocabCardsForToken(index, token);
  if (cards.length === 0) return null;
  let best = cards[0];
  let bestScore = -1;
  for (const card of cards) {
    const state = Number(card.state ?? 0);
    const reps = Number(card.reps ?? 0);
    const reviewed = state > 0 || reps > 0 ? 1 : 0;
    const score = reviewed * 1_000_000 + reps * 1000 + state * 100 + Math.round(Number(card.stability ?? 0) * 10);
    if (score > bestScore) {
      bestScore = score;
      best = card;
    }
  }
  return best;
}

/** 从生词本卡片中找本地释义（0ms 命中）。 */
export function findLocalVocabCard(
  word: string,
  cards: readonly Flashcard[],
): WordLookupResult | null {
  const b = normalizeLookupWord(word);
  if (!b) return null;
  const index = getVocabCardIndex(cards);
  const candidates = collectVocabCardCandidateIndices(index, word);
  if (candidates.length === 0) return null;
  for (const idx of candidates) {
    const card = index.cards[idx];
    const cardWord = index.cardWords[idx];
    const entry = parseVocabEntry(card.frontMd, card.backMd);
    const meanings = entry.meanings.filter(Boolean);
    const result: WordLookupResult = {
      word: cardWord || normalizeLookupWord(word),
      phonetic: entry.phonetic,
      definitions: [
        {
          partOfSpeech: entry.partOfSpeech,
          meanings: meanings.length > 0 ? meanings : [""],
        },
      ],
      chineseMeaning: meanings.join("；"),
      englishMeaning: "",
      examples: entry.example ? [entry.example] : [],
      source: "local",
    };
    if (!result.chineseMeaning && !result.phonetic) continue;
    return result;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 本地词典缓存（localStorage: noteforge:dict_cache:v1）
// ---------------------------------------------------------------------------

type DictCache = Record<string, WordLookupResult>;

export function readDictCache(store: CacheStore | null = defaultStore()): DictCache {
  if (!store) return {};
  try {
    const raw = store.getItem(DICT_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: DictCache = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const item = value as Partial<WordLookupResult>;
      if (typeof item.word !== "string") continue;
      out[key] = {
        word: item.word,
        phonetic: typeof item.phonetic === "string" ? item.phonetic : "",
        definitions: Array.isArray(item.definitions)
          ? item.definitions
              .filter((def): def is WordDefinition => Boolean(def && typeof def === "object"))
              .map((def) => ({
                partOfSpeech: typeof def.partOfSpeech === "string" ? def.partOfSpeech : "",
                meanings: Array.isArray(def.meanings)
                  ? def.meanings.filter((m): m is string => typeof m === "string")
                  : [],
              }))
          : [],
        chineseMeaning: typeof item.chineseMeaning === "string" ? item.chineseMeaning : "",
        englishMeaning: typeof item.englishMeaning === "string" ? item.englishMeaning : "",
        examples: Array.isArray(item.examples)
          ? item.examples.filter((e): e is string => typeof e === "string")
          : [],
        source: item.source === "local" || item.source === "offline" || item.source === "cache" || item.source === "online" || item.source === "ai"
          ? item.source
          : "online",
        aiEnhanced: Boolean(item.aiEnhanced),
        notice: typeof item.notice === "string" ? item.notice : undefined,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function writeDictCache(
  word: string,
  result: WordLookupResult,
  store: CacheStore | null = defaultStore(),
): void {
  if (!store) return;
  const key = normalizeLookupWord(word);
  if (!key) return;
  try {
    const cache = readDictCache(store);
    cache[key] = result;
    const keys = Object.keys(cache);
    if (keys.length > DICT_CACHE_MAX_ENTRIES) {
      const drop = keys.slice(0, keys.length - DICT_CACHE_MAX_ENTRIES);
      for (const oldKey of drop) delete cache[oldKey];
    }
    store.setItem(DICT_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // 缓存失败不影响查词结果
  }
}

export function readCachedWord(
  word: string,
  store: CacheStore | null = defaultStore(),
): WordLookupResult | null {
  const key = normalizeLookupWord(word);
  if (!key) return null;
  const cached = readDictCache(store)[key];
  if (!cached) return null;
  return { ...cached, source: "cache" };
}

// ---------------------------------------------------------------------------
// 在线词典 JSON 解析（Free Dictionary API）
// ---------------------------------------------------------------------------

export interface ParsedDictionary {
  phonetic: string;
  definitions: WordDefinition[];
  chineseMeaning: string;
  englishMeaning: string;
  examples: string[];
}

export function parseDictionaryApiJson(raw: string): ParsedDictionary | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  let phonetic = "";
  const definitions: WordDefinition[] = [];
  const chinese: string[] = [];
  const english: string[] = [];
  const examples: string[] = [];

  for (const entry of entries.slice(0, 3)) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    if (!phonetic && typeof obj.phonetic === "string") phonetic = obj.phonetic.trim();
    if (!phonetic && Array.isArray(obj.phonetics)) {
      for (const item of obj.phonetics) {
        if (item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string") {
          const value = ((item as { text: string }).text || "").trim();
          if (value) {
            phonetic = value;
            break;
          }
        }
      }
    }
    const meanings = Array.isArray(obj.meanings) ? obj.meanings : [];
    for (const meaning of meanings.slice(0, 6)) {
      if (!meaning || typeof meaning !== "object") continue;
      const m = meaning as Record<string, unknown>;
      const partOfSpeech = typeof m.partOfSpeech === "string" ? m.partOfSpeech : "";
      const defs = Array.isArray(m.definitions) ? m.definitions : [];
      const collected: string[] = [];
      for (const def of defs.slice(0, 4)) {
        if (!def || typeof def !== "object") continue;
        const d = def as Record<string, unknown>;
        const definition = typeof d.definition === "string" ? d.definition.trim() : "";
        if (!definition) continue;
        collected.push(definition);
        if (hasChinese(definition)) {
          if (!chinese.includes(definition)) chinese.push(definition);
        } else if (!english.includes(definition)) {
          english.push(definition);
        }
        if (typeof d.example === "string" && d.example.trim() && examples.length < 3) {
          const example = d.example.trim();
          if (!examples.includes(example)) examples.push(example);
        }
      }
      if (collected.length > 0) definitions.push({ partOfSpeech, meanings: collected });
    }
  }

  if (definitions.length === 0 && !phonetic) return null;
  return {
    phonetic,
    definitions: definitions.slice(0, 5),
    chineseMeaning: chinese.slice(0, 3).join("；"),
    englishMeaning: english.slice(0, 2).join("; "),
    examples,
  };
}

// ---------------------------------------------------------------------------
// AI 语境释义 / 翻译
// ---------------------------------------------------------------------------

export interface ParsedAiWord {
  phonetic: string;
  partOfSpeech: string;
  meaning: string;
  exampleTranslation: string;
}

export function parseAiWordJson(raw: string): ParsedAiWord {
  const text = String(raw ?? "").trim();
  const empty: ParsedAiWord = { phonetic: "", partOfSpeech: "", meaning: "", exampleTranslation: "" };
  if (!text) return empty;
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) return { ...empty, meaning: text.slice(0, 160) };
  try {
    const obj = JSON.parse(match[0]) as Record<string, unknown>;
    const pick = (...keys: string[]) => {
      for (const key of keys) {
        const value = obj[key];
        if (typeof value === "string" && value.trim()) return value.trim();
      }
      return "";
    };
    return {
      phonetic: pick("phonetic", "ipa"),
      partOfSpeech: pick("partOfSpeech", "pos", "part_of_speech"),
      meaning: pick("meaning", "chinese", "definition", "explanation"),
      exampleTranslation: pick("exampleTranslation", "sentenceTranslation", "translation"),
    };
  } catch {
    return { ...empty, meaning: text.slice(0, 160) };
  }
}

async function resolveAiProvider(providers?: LookupProviders): Promise<LookupProviderInfo | null> {
  if (!providers?.aiChat || !providers.listAiProviders) return null;
  try {
    const list = await providers.listAiProviders();
    const arr = Array.isArray(list) ? list : [];
    if (arr.length === 0) return null;
    return arr.find((item) => item.isDefault) ?? arr[0];
  } catch {
    return null;
  }
}

export function hasAiProvider(providers?: LookupProviders): boolean {
  return Boolean(providers?.aiChat && providers?.listAiProviders);
}

async function aiExplainWord(
  word: string,
  contextSentence: string,
  providers?: LookupProviders,
  language: LearningLanguageId = readLearningLanguage(),
): Promise<{ parsed: ParsedAiWord; providerName: string }> {
  const provider = await resolveAiProvider(providers);
  if (!provider || !providers?.aiChat) {
    throw new Error("还没配置 AI 模型：请先到「AI 助教」添加模型后再试");
  }
  const profile = learningLanguageProfile(language);
  const prompt = [
    `${profile.aiWordPromptPrefix}。根据单词与它所在的句子，只输出一个 JSON 对象，不要代码块与解释：`,
    `{"phonetic":"${profile.aiPhoneticHint}","partOfSpeech":"n. / v. / adj. 等","meaning":"结合该语境的中文释义，简明 30 字内","exampleTranslation":"所在句子的中文翻译"}`,
    `单词：${word}`,
    `所在句子：${contextSentence.trim() || "（无，按常见义项解释）"}`,
  ].join("\n");
  const reply = await providers.aiChat(
    provider.id,
    [
      { role: "system", content: "你只输出合法 JSON。" },
      { role: "user", content: prompt },
    ],
    0.2,
  );
  const parsed = parseAiWordJson(reply);
  if (!parsed.meaning && !parsed.phonetic) {
    throw new Error("AI 返回内容无法解析，请稍后重试");
  }
  return { parsed, providerName: provider.name || "AI 模型" };
}

/** 针对当前句子，用 AI 解释该词的精准语境含义。 */
export async function lookupWordWithAiContext(
  word: string,
  contextSentence: string,
  providers?: LookupProviders,
  base?: WordLookupResult | null,
  store: CacheStore | null = defaultStore(),
  language: LearningLanguageId = readLearningLanguage(),
): Promise<WordLookupResult> {
  const normalized = normalizeLookupWord(word);
  const profile = learningLanguageProfile(language);
  if (!normalized) throw new Error(`请输入要查询的${profile.wordNoun}`);
  const { parsed } = await aiExplainWord(normalized, contextSentence, providers, language);
  const definitions = base?.definitions?.length ? [...base.definitions] : [];
  if (parsed.partOfSpeech || parsed.meaning) {
    definitions.unshift({
      partOfSpeech: parsed.partOfSpeech || "语境",
      meanings: [parsed.meaning || "（AI 未返回释义）"],
    });
  }
  const result: WordLookupResult = {
    word: base?.word || normalized,
    phonetic: base?.phonetic || parsed.phonetic,
    definitions,
    chineseMeaning: parsed.meaning || base?.chineseMeaning || "",
    englishMeaning: base?.englishMeaning || "",
    examples: contextSentence.trim()
      ? [contextSentence.trim()]
      : base?.examples ?? [],
    source: "ai",
    aiEnhanced: true,
    notice: parsed.exampleTranslation ? `语境翻译：${parsed.exampleTranslation}` : undefined,
  };
  writeDictCache(normalized, result, store);
  return result;
}

// ---------------------------------------------------------------------------
// v2.0 Batch 3：本地离线英汉词典条目 → 查词结果
// ---------------------------------------------------------------------------

const OFFLINE_POS_RE =
  /^((?:n|v|vt|vi|adj|adv|prep|conj|pron|num|art|int|interj|aux|modal|abbr|pl|det)\.)\s*/i;

/** 把 ECDICT 风格单元格里的字面量 `\n` 与真实换行统一拆成多行。 */
function expandOfflineLines(raw: string): string[] {
  return String(raw ?? "")
    .replace(/\\n/g, "\n")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function parseOfflinePosLine(line: string): { partOfSpeech: string; rest: string } {
  const match = OFFLINE_POS_RE.exec(line);
  if (!match) return { partOfSpeech: "", rest: line.trim() };
  return { partOfSpeech: match[1].toLowerCase(), rest: line.slice(match[0].length).trim() };
}

/**
 * 把离线词典条目转换为统一查词结果：
 * 直接展示音标 + 中文释义，source 标记为 offline（离线词典），0 联网 0 API 费。
 */
export function offlineEntryToLookupResult(
  word: string,
  entry: OfflineDictEntry | null | undefined,
  contextSentence = "",
): WordLookupResult | null {
  if (!entry) return null;
  const translationLines = expandOfflineLines(entry.translation);
  const definitionLines = expandOfflineLines(entry.definition);
  const definitions: WordDefinition[] = [];

  for (const line of translationLines.slice(0, 5)) {
    const parsed = parseOfflinePosLine(line);
    const meanings = parsed.rest
      .split(/[;；]/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (meanings.length === 0 && !parsed.rest) continue;
    definitions.push({
      partOfSpeech: parsed.partOfSpeech,
      meanings: meanings.length > 0 ? meanings : [parsed.rest],
    });
  }
  // 没有中文释义时退回英文释义，保证离线也能解释生词。
  if (definitions.length === 0) {
    for (const line of definitionLines.slice(0, 4)) {
      const parsed = parseOfflinePosLine(line);
      const meanings = parsed.rest
        .split(/[;；]/)
        .map((item) => item.trim())
        .filter(Boolean);
      if (meanings.length > 0) {
        definitions.push({ partOfSpeech: parsed.partOfSpeech, meanings });
      }
    }
  }

  const phonetic = String(entry.phonetic ?? "").trim();
  const chineseMeaning =
    translationLines.length > 0
      ? parseOfflinePosLine(translationLines[0]).rest || translationLines[0]
      : "";
  if (!chineseMeaning && !phonetic && definitions.length === 0) return null;

  const headword = String(entry.word ?? "").trim() || normalizeLookupWord(word) || word;
  return {
    word: headword,
    phonetic,
    definitions: definitions.slice(0, 5),
    chineseMeaning,
    englishMeaning:
      translationLines.length > 0 && definitionLines.length > 0
        ? definitionLines.slice(0, 2).join("; ")
        : "",
    examples: contextSentence.trim() ? [contextSentence.trim()] : [],
    source: "offline",
  };
}

/**
 * 多级回退查词：
 * 1) 本地生词本（0ms）→ 2) 本地离线英汉词典（0 联网 0 API 费）→ 3) localStorage 词典缓存
 * → 4) 免费在线词典 → 5) AI 语境释义。
 */
export async function lookupWord(
  word: string,
  contextSentence: string,
  existingVocabCards: readonly Flashcard[],
  providers?: LookupProviders,
  store: CacheStore | null = defaultStore(),
  language: LearningLanguageId = readLearningLanguage(),
): Promise<WordLookupResult> {
  const normalized = normalizeLookupWord(word);
  const profile = learningLanguageProfile(language);
  const isEnglish = language === "en";
  if (!normalized) throw new Error(`请输入要查询的${profile.wordNoun}`);

  // 1. 本地生词本优先，0ms 命中
  const local = findLocalVocabCard(normalized, existingVocabCards);
  if (local) return local;

  // 2. 本地离线英汉词典（offline_dict.db，仅英语可用；其它语种降级走 AI / 在线词典）
  if (isEnglish && providers?.lookupOfflineDict) {
    try {
      const entry = await providers.lookupOfflineDict(normalized);
      const offline = offlineEntryToLookupResult(normalized, entry, contextSentence);
      if (offline) return offline;
    } catch {
      // 离线词典不可用时静默回退到缓存 / 在线词典 / AI
    }
  }

  // 3. 本地词典缓存
  const cached = readCachedWord(normalized, store);
  if (cached) return cached;

  // 4. 免费在线词典（Free Dictionary API 仅英语可用）
  let onlineError = "";
  if (isEnglish && providers?.lookupOnline) {
    try {
      const raw = await providers.lookupOnline(normalized);
      const parsed = parseDictionaryApiJson(raw);
      if (parsed) {
        let result: WordLookupResult = {
          word: normalized,
          phonetic: parsed.phonetic,
          definitions: parsed.definitions,
          chineseMeaning: parsed.chineseMeaning,
          englishMeaning: parsed.englishMeaning,
          examples: contextSentence.trim()
            ? [contextSentence.trim(), ...parsed.examples.filter((e) => e !== contextSentence.trim())]
            : parsed.examples,
          source: "online",
        };
        // 在线词典未命中中文释义 → 尝试 AI 语境释义增强
        if (!result.chineseMeaning) {
          const provider = await resolveAiProvider(providers);
          if (provider) {
            try {
              const { parsed: aiParsed } = await aiExplainWord(
                normalized,
                contextSentence,
                providers,
                language,
              );
              result = {
                ...result,
                phonetic: result.phonetic || aiParsed.phonetic,
                definitions: aiParsed.meaning
                  ? [
                      {
                        partOfSpeech: aiParsed.partOfSpeech || "语境",
                        meanings: [aiParsed.meaning],
                      },
                      ...result.definitions,
                    ]
                  : result.definitions,
                chineseMeaning: aiParsed.meaning,
                aiEnhanced: true,
                notice: aiParsed.exampleTranslation
                  ? `语境翻译：${aiParsed.exampleTranslation}`
                  : undefined,
              };
            } catch {
              result.notice = "在线词典仅返回英文释义，配置 AI 模型可获得中文语境释义";
            }
          } else {
            result.notice = "在线词典仅返回英文释义，配置 AI 模型可获得中文语境释义";
          }
        }
        writeDictCache(normalized, result, store);
        return result;
      }
      onlineError = "在线词典返回内容无法解析";
    } catch (err) {
      onlineError = err instanceof Error ? err.message : String(err);
    }
  }

  // 5. AI 语境释义兜底
  const provider = await resolveAiProvider(providers);
  if (provider) {
    try {
      const { parsed } = await aiExplainWord(normalized, contextSentence, providers, language);
      const notices: string[] = [];
      if (parsed.exampleTranslation) notices.push(`语境翻译：${parsed.exampleTranslation}`);
      if (profile.offlineDictNotice) notices.push(profile.offlineDictNotice);
      const result: WordLookupResult = {
        word: normalized,
        phonetic: parsed.phonetic,
        definitions: [
          {
            partOfSpeech: parsed.partOfSpeech || "语境",
            meanings: [parsed.meaning || "（AI 未返回释义）"],
          },
        ],
        chineseMeaning: parsed.meaning,
        englishMeaning: "",
        examples: contextSentence.trim() ? [contextSentence.trim()] : [],
        source: "ai",
        aiEnhanced: true,
        notice: notices.length > 0 ? notices.join(" · ") : undefined,
      };
      writeDictCache(normalized, result, store);
      return result;
    } catch (aiError) {
      const aiMessage = aiError instanceof Error ? aiError.message : String(aiError);
      throw new Error(onlineError ? `${onlineError}；AI 释义失败：${aiMessage}` : `AI 释义失败：${aiMessage}`);
    }
  }

  if (!isEnglish) {
    throw new Error(
      `暂无本地词典（离线词典与本地词书尚未接入该语种），请到「AI 助教」配置模型后查询${profile.wordNoun}`,
    );
  }
  throw new Error(
    onlineError
      ? `${onlineError}；可到「AI 助教」配置模型后使用 AI 语境释义`
      : "未配置在线词典或 AI 模型，暂时无法查询该单词",
  );
}

/** 调用默认 AI 模型翻译一段文本（段落 / 选句）。 */
export async function translateWithAi(text: string, providers?: LookupProviders): Promise<string> {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return "";
  const provider = await resolveAiProvider(providers);
  if (!provider || !providers?.aiChat) {
    throw new Error("还没配置 AI 模型：请先到「AI 助教」添加模型后再翻译");
  }
  const reply = await providers.aiChat(
    provider.id,
    [
      {
        role: "system",
        content: "你是专业的英译中翻译。只输出流畅自然的中文译文，不要解释、不要前缀或引号。",
      },
      { role: "user", content: trimmed },
    ],
    0.2,
  );
  return String(reply ?? "").trim();
}

// ---------------------------------------------------------------------------
// 文章切分：段落 / 句子边界 / 可点击英文单词 token
// ---------------------------------------------------------------------------

export interface ArticleToken {
  type: "word" | "text";
  /** 原样保留的文本（标点、空白、换行）。 */
  text: string;
  /** 仅 word token：规范化后的可查词形（小写、去所有格）。 */
  word?: string;
  /** 仅 word token：所在原句（用于例句与 AI 语境）。 */
  sentence?: string;
  sentenceIndex?: number;
}

export interface ArticleParagraph {
  id: string;
  text: string;
  tokens: ArticleToken[];
}

function splitSentences(paragraph: string): string[] {
  const out: string[] = [];
  let current = "";
  for (let i = 0; i < paragraph.length; i += 1) {
    const ch = paragraph[i];
    current += ch;
    const isTerminator = ch === "." || ch === "!" || ch === "?" || ch === "。" || ch === "！" || ch === "？";
    if (!isTerminator) continue;
    // 小数点 / 缩写（如 Mr.）不切：仅当后面是空白或结束时才算句末。
    const next = paragraph[i + 1];
    if (ch === "." && next && !/\s/.test(next)) continue;
    let j = i + 1;
    while (j < paragraph.length && /["'”’)\]]/.test(paragraph[j])) {
      current += paragraph[j];
      j += 1;
    }
    out.push(current);
    current = "";
    i = j - 1;
  }
  if (current.trim()) out.push(current);
  return out.length > 0 ? out : [paragraph];
}

export function tokenizeArticleParagraphs(
  text: string,
  language: LearningLanguageId = readLearningLanguage(),
): ArticleParagraph[] {
  const wordRe = new RegExp(targetWordRegexSource(language), "g");
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
  const rawParagraphs = normalized
    .split(/\n[ \t]*\n+/)
    .map((para) => para.trim())
    .filter(Boolean);

  return rawParagraphs.map((para, paraIndex) => {
    const sentences = splitSentences(para);
    const tokens: ArticleToken[] = [];
    sentences.forEach((sentence, sentenceIndex) => {
      const trimmedSentence = sentence.trim();
      let lastIndex = 0;
      wordRe.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = wordRe.exec(sentence)) !== null) {
        if (match.index > lastIndex) {
          tokens.push({ type: "text", text: sentence.slice(lastIndex, match.index) });
        }
        const rawWord = match[0];
        tokens.push({
          type: "word",
          text: rawWord,
          word: normalizeLookupWord(rawWord).replace(/'s$/, ""),
          sentence: trimmedSentence,
          sentenceIndex,
        });
        lastIndex = match.index + rawWord.length;
      }
      if (lastIndex < sentence.length) {
        tokens.push({ type: "text", text: sentence.slice(lastIndex) });
      }
    });
    return {
      id: `p-${paraIndex}`,
      text: para,
      tokens: tokens.length > 0 ? tokens : [{ type: "text", text: para }],
    };
  });
}

/** 判断选中的文本是否为当前学习语种的单个单词（en 路径与旧 isSingleEnglishWord 逐字一致）。 */
export function isSingleEnglishWord(
  text: string,
  language: LearningLanguageId = readLearningLanguage(),
): boolean {
  return isTargetSingleWord(text, language);
}

/** 判断选中内容是否主要为当前学习语种（en 路径与旧 looksEnglishText 逐字一致）。 */
export function looksEnglishText(
  text: string,
  language: LearningLanguageId = readLearningLanguage(),
): boolean {
  return looksTargetText(text, language);
}

// ---------------------------------------------------------------------------
// v2.6 跨文章高频生词追踪（localStorage: noteforge:word-encounters:v2）
// 只在「不同文章」里遇到同一个生词才累加，同一篇文章内重复点击不累加。
// 旧 v1 按点击次数累加的脏计数（focusing×26 / know×2）不再读取。
// ---------------------------------------------------------------------------

export const WORD_ENCOUNTERS_STORAGE_KEY = "noteforge:word-encounters:v2";
export const LEGACY_WORD_ENCOUNTERS_STORAGE_KEY = "noteforge:word-encounters:v1";
export const HIGH_FREQ_WORD_MIN_COUNT = 2;
const WORD_ENCOUNTERS_MAX_ENTRIES = 1000;
const WORD_ENCOUNTERS_SOURCE_LIMIT = 20;

export interface WordEncounter {
  word: string;
  /** 出现过该词的不同文章篇数（同篇重复点击不增加）。 */
  count: number;
  lastSeenAt: number;
  sources: string[];
}

type WordEncounterMap = Record<string, WordEncounter>;

export function readWordEncounters(
  store: CacheStore | null = defaultStore(),
): WordEncounterMap {
  if (!store) return {};
  try {
    const raw = store.getItem(WORD_ENCOUNTERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: WordEncounterMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const item = value as Partial<WordEncounter>;
      const word = normalizeLookupWord(typeof item.word === "string" ? item.word : key);
      if (!word) continue;
      const count = Number(item.count);
      const sources = Array.isArray(item.sources)
        ? item.sources
            .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
            .slice(-WORD_ENCOUNTERS_SOURCE_LIMIT)
        : [];
      out[word] = {
        word,
        count: Number.isFinite(count) && count > 0 ? Math.round(count) : Math.max(1, sources.length),
        lastSeenAt: typeof item.lastSeenAt === "number" && Number.isFinite(item.lastSeenAt)
          ? item.lastSeenAt
          : 0,
        sources,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function writeWordEncounters(
  encounters: WordEncounterMap,
  store: CacheStore | null = defaultStore(),
): void {
  if (!store) return;
  try {
    const keys = Object.keys(encounters);
    if (keys.length > WORD_ENCOUNTERS_MAX_ENTRIES) {
      const sorted = keys.sort(
        (a, b) => (encounters[a]?.lastSeenAt ?? 0) - (encounters[b]?.lastSeenAt ?? 0),
      );
      for (const oldKey of sorted.slice(0, keys.length - WORD_ENCOUNTERS_MAX_ENTRIES)) {
        delete encounters[oldKey];
      }
    }
    store.setItem(WORD_ENCOUNTERS_STORAGE_KEY, JSON.stringify(encounters));
    const defaultLs =
      typeof globalThis !== "undefined"
        ? (globalThis as { localStorage?: CacheStore }).localStorage ?? null
        : null;
    if (store === defaultLs) reportUserStateWrite("word-encounters");
  } catch {
    // 存储不可用或配额已满时仅忽略计数持久化
  }
}

/** 记录一次查词遭遇：同一篇文章内重复点击同一个词只记 1 篇，跨文章才累加。 */
export function recordWordEncounter(
  word: string,
  sourceTitle?: string,
  store: CacheStore | null = defaultStore(),
): WordEncounter | null {
  const normalized = normalizeLookupWord(word);
  if (!normalized) return null;
  const all = readWordEncounters(store);
  const existing = all[normalized];
  const title = (sourceTitle ?? "").trim() || "未标注文章";
  const sources = existing ? [...existing.sources] : [];
  const alreadyInThisArticle = sources.includes(title);
  let nextSources = alreadyInThisArticle ? sources : [...sources, title];
  if (nextSources.length > WORD_ENCOUNTERS_SOURCE_LIMIT) {
    nextSources = nextSources.slice(-WORD_ENCOUNTERS_SOURCE_LIMIT);
  }
  const nextCount = alreadyInThisArticle
    ? existing?.count ?? 1
    : (existing?.count ?? 0) + 1;
  const next: WordEncounter = {
    word: normalized,
    count: Math.max(1, nextCount),
    lastSeenAt: Date.now(),
    sources: nextSources,
  };
  all[normalized] = next;
  writeWordEncounters(all, store);
  return next;
}

export function getWordEncounter(
  word: string,
  store: CacheStore | null = defaultStore(),
): WordEncounter | null {
  const normalized = normalizeLookupWord(word);
  if (!normalized) return null;
  return readWordEncounters(store)[normalized] ?? null;
}

/** 按出现的不同文章篇数降序返回高频生词（默认至少在 2 篇不同文章里遇到）。 */
export function getHighFreqWords(
  minCount: number = HIGH_FREQ_WORD_MIN_COUNT,
  store: CacheStore | null = defaultStore(),
): WordEncounter[] {
  const threshold = Number.isFinite(minCount) && minCount > 1 ? Math.floor(minCount) : 1;
  return Object.values(readWordEncounters(store))
    .filter((item) => item.count >= threshold)
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (b.lastSeenAt !== a.lastSeenAt) return b.lastSeenAt - a.lastSeenAt;
      return a.word.localeCompare(b.word);
    });
}

// ---------------------------------------------------------------------------
// v1.3 Batch 4：精听 / 听写逐句切分与写作批改 Prompt
// ---------------------------------------------------------------------------

/** 把整篇文章切分为逐句列表（保留句末标点与引号，忽略空行与多余空白）。 */
export function splitArticleSentences(text: string): string[] {
  const normalized = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ");
  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .map((para) => para.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const para of paragraphs) {
    let current = "";
    for (let i = 0; i < para.length; i += 1) {
      const ch = para[i];
      current += ch;
      const isTerminator =
        ch === "." || ch === "!" || ch === "?" || ch === "。" || ch === "！" || ch === "？";
      if (!isTerminator) continue;
      const next = para[i + 1];
      if (ch === "." && next && !/[\s"'”’)\]]/.test(next)) continue;
      let j = i + 1;
      while (j < para.length && /["'”’)\]]/.test(para[j])) {
        current += para[j];
        j += 1;
      }
      const trimmed = current.trim();
      if (trimmed) out.push(trimmed);
      current = "";
      i = j - 1;
    }
    const rest = current.trim();
    if (rest) out.push(rest);
  }
  return out;
}

export const WRITING_LEVELS = [
  { id: "cet", label: "四六级" },
  { id: "kaoyan", label: "考研英语" },
  { id: "ielts", label: "雅思" },
  { id: "academic", label: "学术论文" },
] as const;

export type WritingLevelId = (typeof WRITING_LEVELS)[number]["id"];

export function writingLevelLabel(level: string): string {
  return WRITING_LEVELS.find((item) => item.id === level)?.label ?? level;
}

/** 构造写作 / 翻译批改 Prompt（自带 AI 与免费网页 AI 共用）。 */
export function buildWritingCorrectionPrompt(
  text: string,
  level: string,
  language: LearningLanguageId = readLearningLanguage(),
): string {
  const label = writingLevelLabel(level);
  const body = String(text ?? "").trim();
  const profile = learningLanguageProfile(language);
  if (language === "en") {
    return [
      `你是资深的英语写作与翻译批改老师，请按「${label}」评分标准批改下面的英文习作。`,
      "请用 Markdown 输出，结构固定为：",
      "## 总评",
      "（给出整体档次 / 预估分数、优点与最关键的 2 个提升点）",
      "## 逐句修改对照",
      "（逐句列出：原句 → 修改后句子，并用一句话说明原因）",
      "## 地道表达",
      "（用 `- **表达**：中文释义与用法` 列出 3-6 个可替换的地道表达）",
      "## 提分建议",
      "（给出 3 条可执行的练习建议）",
      "",
      "英文习作：",
      body || "（未提供正文）",
    ].join("\n");
  }
  return [
    `你是资深的${profile.label}写作与翻译批改老师，请按「${profile.writingStandard}」（参考档位：${label}）批改下面的${profile.shortName}习作。`,
    "请用 Markdown 输出，结构固定为：",
    "## 总评",
    "（给出整体档次 / 预估分数、优点与最关键的 2 个提升点）",
    "## 逐句修改对照",
    "（逐句列出：原句 → 修改后句子，并用一句话说明原因）",
    "## 地道表达",
    "（用 `- **表达**：中文释义与用法` 列出 3-6 个可替换的地道表达）",
    "## 提分建议",
    "（给出 3 条可执行的练习建议）",
    "",
    `${profile.shortName}习作：`,
    body || "（未提供正文）",
  ].join("\n");
}

/** 从批改 Markdown 中提取「地道表达」条目，供一键加入生词本。 */
export function extractCorrectionPhrases(markdown: string): string[] {
  const text = String(markdown ?? "").replace(/\r\n?/g, "\n");
  const phrases: string[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^#{1,6}\s/.test(line)) continue;
    if (/^\|/.test(line)) {
      const cells = line.split("|").map((cell) => cell.trim()).filter(Boolean);
      if (cells.length >= 2 && /^[A-Za-z][A-Za-z'’\- ]{2,48}$/.test(cells[0].replace(/\*\*|`/g, ""))) {
        const phrase = cells[0].replace(/\*\*|`/g, "").trim();
        if (phrase.length >= 3 && !phrases.includes(phrase)) phrases.push(phrase);
      }
      continue;
    }
    const match =
      /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|`)?([A-Za-z][A-Za-z'’\- ]{2,48})(?:\*\*|`)?\s*(?:[—–:：\-|]|\s—)/.exec(
        line,
      );
    if (!match) continue;
    const phrase = match[1].replace(/\s+/g, " ").trim();
    if (phrase.length < 3 || phrase.split(/\s+/).length > 6) continue;
    if (!phrases.includes(phrase)) phrases.push(phrase);
  }
  return phrases.slice(0, 8);
}
