import type { Flashcard, FlashcardSourceType } from "./api";
import { parseDocWikilink } from "./harness.ts";
import { dayKey, isDueNow } from "./studyStats.ts";

/**
 * v1.2 单词本（vocab）纯函数层：卡片约定、每日词量目标、今日队列与练习判定。
 *
 * ── 怎么复用既有 flashcards 表与 FSRS，零 schema 改动 ───────────────────
 * 1) 归属：单词本卡片仍挂在某门课程下（`course_id` 必填，Rust 侧校验课程存在），
 *    约定「一门课程 = 一本词书」（如「单词本 · CET6」）。于是课程筛选、回收站、
 *    Anki CSV 导出、跨端同步全部免费继承。
 * 2) 区分：`tags` 里带标记标签 `vocab`（大小写、`#` 前缀都容忍）即为单词本卡片。
 *    `source_type` 只能用后端白名单里的 manual / qa / cloze / excerpt
 *    （`src-tauri/src/db/flashcards.rs` 的 `FLASHCARD_SOURCE_TYPES`），
 *    新增 source_type 要动 Rust 校验与同步协议，故这里只加一个普通标签；
 *    标签走既有 `flashcards.tags` JSON 列，随同步 / 检索 / 导入导出一起走。
 * 3) 正反面序列化：`front_md` 只放单词本身（翻面、速刷、默写都靠它当答案）；
 *    `back_md` 放「字段行」纯文本：释义 / 音标 / 词性 / 例句 / 译文 / 词根 / 回跳。
 *    比塞一段 JSON 好：闪卡列表、打印卷、交给 Harness 时都是人可读的词典条目；
 *    解析器容忍缺行、半角冒号、加粗键名与手改，老卡片也能读。
 * 4) 调度：due / stability / difficulty / reps / lapses 继续由 FSRS-4.5 写，
 *    本文件不复制调度算法，只回答「今天该背哪几个词、算不算达标」。
 *
 * ── 与 `src/lib/vocabImport.ts`（开源词表导入）的互认 ─────────────────
 * 导入器写标签「单词」，且正面是「单词\n/音标/」、背面是「释义 + > 例句」的
 * 自由排版。本文件把「单词 / 生词 / vocab / vocabulary / wordbook」都认作单词本
 * 标记，并能在没有字段行时回退读正面音标与 `>` 例句，所以两种卡片进同一个
 * 队列、同一套复习；写入侧统一带 `vocab`（导入器的 hasVocabTag 同样认它）。
 */

/** 标记标签：本模块写入时用它。 */
export const VOCAB_TAG = "vocab";

/** 读取时互认的单词本标记（含 `vocabImport.ts` 写入的「单词」）。 */
export const VOCAB_TAG_ALIASES = ["vocab", "单词", "生词", "vocabulary", "wordbook"] as const;

function vocabTagKey(raw: string): string {
  return raw.trim().replace(/^#+/, "").replace(/\s+/g, "").toLowerCase();
}

/** 单个标签是否单词本标记（容忍 `#` 前缀、空白与大小写）。 */
export function isVocabTag(tag: string): boolean {
  const key = vocabTagKey(tag);
  return (VOCAB_TAG_ALIASES as readonly string[]).includes(key);
}

/**
 * 「斩杀」标签：太简单、没必要背的词（a / an / the…）被用户一键标记后，
 * 永久移出今日队列 / 待复习 / 到期统计；词卡仍留在词库里可搜索、可恢复。
 * 同样只加一个普通标签，零 schema 改动，随同步 / 导出一起走。
 */
export const VOCAB_KILLED_TAG = "斩杀";

/** 单个标签是否「斩杀」标记（容忍 `#` 前缀、空白与大小写）。 */
export function isVocabKilledTag(tag: string): boolean {
  return typeof tag === "string" && vocabTagKey(tag) === VOCAB_KILLED_TAG;
}

/** 卡片是否已被斩杀：不进背诵队列，也不算待复习 / 新词 / 到期。 */
export function isVocabKilled(card: Pick<Flashcard, "tags">): boolean {
  return (
    Array.isArray(card.tags) &&
    card.tags.some((tag) => typeof tag === "string" && isVocabKilledTag(tag))
  );
}

/** 给标签列表加上 / 去掉「斩杀」标记，返回新数组（不改原数组，标记只保留一个）。 */
export function withVocabKilled(
  tags: readonly string[] | null | undefined,
  killed: boolean,
): string[] {
  const base: string[] = [];
  for (const raw of Array.isArray(tags) ? tags : []) {
    const tag = typeof raw === "string" ? raw.trim() : "";
    if (!tag || isVocabKilledTag(tag) || base.includes(tag)) continue;
    base.push(tag);
  }
  return killed ? [...base, VOCAB_KILLED_TAG] : base;
}

/** 字段行的规范键名（写盘用全角冒号，解析同时接受半角）。 */
export const VOCAB_FIELD_KEYS = {
  meanings: "释义",
  phonetic: "音标",
  partOfSpeech: "词性",
  example: "例句",
  exampleTranslation: "译文",
  roots: "词根",
  source: "回跳",
} as const;

export type VocabField = keyof typeof VOCAB_FIELD_KEYS;

/** 手改卡片里可能出现的同义键名，按 ASCII 小写归一后匹配。 */
const FIELD_ALIASES: Array<{ field: VocabField; aliases: string[] }> = [
  {
    field: "meanings",
    aliases: ["释义", "意思", "词义", "中文释义", "meaning", "meanings", "def", "definition"],
  },
  { field: "phonetic", aliases: ["音标", "发音", "ipa", "phonetic", "pronunciation"] },
  { field: "partOfSpeech", aliases: ["词性", "词类", "pos", "part of speech"] },
  { field: "example", aliases: ["例句", "例", "语境", "example", "sentence"] },
  { field: "exampleTranslation", aliases: ["译文", "翻译", "例译", "例句翻译", "translation"] },
  { field: "roots", aliases: ["词根", "词根词缀", "词源", "root", "roots", "etymology"] },
  { field: "source", aliases: ["回跳", "来源", "出处", "原题", "source", "link"] },
];

const FIELD_INDEX = new Map<string, VocabField>();
for (const { field, aliases } of FIELD_ALIASES) {
  for (const alias of aliases) {
    FIELD_INDEX.set(alias.replace(/\s+/g, "").toLowerCase(), field);
  }
}

/** 释义内部的分隔符：分号、顿号与换行各算一条，但保留逗号（「放弃，尤指…」是一句释义）。 */
const MEANING_SPLIT = /[；;、\n]+/;
const BULLET_PREFIX = /^\s*(?:[-*·•>]|\d+[.)、])\s*/;
const EMPHASIS = /[*_`]/g;

export interface VocabSource {
  docId: string;
  /** 1 起的页码；`null` = 只回跳到文档，不定位页。 */
  page: number | null;
}

export interface VocabEntry {
  word: string;
  phonetic: string;
  partOfSpeech: string;
  /** 至少一条；序列化时用「；」连接。 */
  meanings: string[];
  /** 原句语境（来自 PDF 划词的那一句）。 */
  example: string;
  /** 例句译文（可选）。 */
  exampleTranslation: string;
  /** 词根词缀说明。 */
  roots: string;
  /** `[[doc:<id>#<page>]]` 回跳目标。 */
  source: VocabSource | null;
}

export interface VocabCardDraft {
  frontMd: string;
  backMd: string;
  tags: string[];
  sourceType: FlashcardSourceType;
}

/** 最小键值存储接口，便于单测注入假 localStorage。 */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStore(): KeyValueStore | null {
  try {
    const candidate = (globalThis as { localStorage?: KeyValueStore }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function stripBullet(value: string): string {
  return value.replace(EMPHASIS, "").replace(BULLET_PREFIX, "").trim();
}

/** 去掉零宽字符、首尾标点，折叠空白。 */
function cleanMeaning(value: string): string {
  return stripBullet(value)
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/^[，,、；;：:\s]+/, "")
    .replace(/[，,、；;：:\s]+$/, "");
}

/** 标签比较：容忍 `#vocab`、前后空白与大写，并互认「单词」等词书标签。 */
export function hasVocabTag(tags: readonly string[] | null | undefined): boolean {
  if (!Array.isArray(tags)) return false;
  return tags.some((tag) => typeof tag === "string" && isVocabTag(tag));
}

/** 单词本卡片判定：只看标记标签，不看正反面内容（解析交给 parseVocabCard）。 */
export function isVocabCard(card: Pick<Flashcard, "tags">): boolean {
  return hasVocabTag(card.tags);
}

/** 合并标记标签与自定义标签，标记永远排第一且不重复（自定义的「单词」不再重复打）。 */
export function vocabTags(extraTags: readonly string[] | null | undefined = []): string[] {
  const out: string[] = [VOCAB_TAG];
  for (const tag of Array.isArray(extraTags) ? extraTags : []) {
    const trimmed = typeof tag === "string" ? tag.trim() : "";
    if (trimmed && !isVocabTag(trimmed) && !out.includes(trimmed)) {
      out.push(trimmed);
    }
  }
  return out;
}

/** `[[doc:<id>#<page>]]` 回跳文本；没有页码时只回跳文档。 */
export function vocabDocLink(source: VocabSource): string {
  const docId = source.docId.trim();
  const page = source.page;
  return page && page > 0 ? `[[doc:${docId}#${page}]]` : `[[doc:${docId}]]`;
}

/** 解析回跳字段：接受 `[[doc:id#12]]`、裸 `doc:id#12`，或夹在说明文字里的链接。 */
export function parseVocabDocLink(raw: string): VocabSource | null {
  const text = compact(raw);
  if (!text) return null;
  const wikilink = /\[\[([^\]]+)\]\]/.exec(text);
  const parsed = parseDocWikilink(wikilink ? wikilink[1] : text);
  if (!parsed) return null;
  return { docId: parsed.docId, page: parsed.page };
}

/** 单词本身：取正面第一行，去掉标题井号 / 列表符号 / 强调符号。 */
export function vocabWordFromFront(frontMd: string): string {
  const firstLine = String(frontMd ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "";
  return stripBullet(firstLine.replace(/^#+\s*/, ""));
}

/** 正面第二行写成 `/ˈsɪlɪkən/` 或 `[ˈsɪlɪkən]` 时当音标（词表导入器用这种排版）。 */
export function vocabPhoneticFromFront(frontMd: string): string {
  const lines = String(frontMd ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  let candidate = lines[1] ?? "";
  // 有的词书音标在斜杠外再包一对引号（/"ɛmfəsaɪz/"），先剥掉。
  const wrapped = /^(\/|\[)(['"])([\s\S]*)(\/|\])\2$/.exec(candidate);
  if (wrapped) candidate = `${wrapped[1]}${wrapped[3]}${wrapped[4]}`;
  if (!/^(?:\/|\[).{1,48}(?:\/|\])$/.test(candidate)) return "";
  const open = candidate[0];
  const close = candidate[candidate.length - 1];
  // 斜杠里只裹了一侧的引号（/'ɛmfəsaɪz/）也去掉，统一成 /音标/。
  const inner = candidate
    .slice(1, -1)
    .trim()
    .replace(/^['"]+|['"]+$/g, "")
    .trim();
  if (!inner || inner.length > 40) return "";
  return `${open}${inner}${close}`;
}

function normalizeFieldKey(raw: string): string {
  return raw
    .replace(/[*_`]/g, "")
    .replace(/[：:]\s*$/, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/**
 * 解析字段行。返回 null 表示这一行不是字段行（当作上一字段的续行），
 * 这样例句里出现「He said: no」或「2024: 记录」都不会被误判成键。
 */
function splitVocabFieldLine(line: string): { field: VocabField; value: string } | null {
  const match = /^([^：:]{1,14}?)\s*[：:]\s*(.*)$/.exec(line);
  if (!match) return null;
  const field = FIELD_INDEX.get(normalizeFieldKey(match[1]));
  if (!field) return null;
  const value = match[2].replace(/\s*[*_`]\s*$/, "").trim();
  return { field, value };
}

/** 把 `back_md` 的字段行拆成词条；缺字段就留空，不抛错。 */
export function parseVocabEntry(frontMd: string, backMd: string): VocabEntry {
  const lines = String(backMd ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");

  const buckets = new Map<VocabField, string[]>();
  const preamble: string[] = [];
  const preambleExample: string[] = [];
  let current: VocabField | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      // 空行结束当前字段块，避免把后面的随手段落吸进例句。
      current = null;
      continue;
    }
    const field = splitVocabFieldLine(line);
    if (field) {
      current = field.field;
      if (field.value) {
        const bucket = buckets.get(field.field) ?? [];
        bucket.push(field.value);
        buckets.set(field.field, bucket);
      }
      continue;
    }
    if (current) {
      const bucket = buckets.get(current) ?? [];
      bucket.push(line);
      buckets.set(current, bucket);
    } else if (/^>/.test(line)) {
      // 没有字段行的老卡片用 `> 例句` 引用块放原句（词表导入器就是这么写的）。
      preambleExample.push(line.replace(/^>+\s*/, ""));
    } else {
      preamble.push(line);
    }
  }

  const text = (field: VocabField): string =>
    (buckets.get(field) ?? []).map((part) => part.trim()).filter(Boolean).join("\n");

  const meaningSource = buckets.has("meanings") ? text("meanings") : preamble.join("\n");
  const meanings: string[] = [];
  for (const chunk of meaningSource.split(MEANING_SPLIT)) {
    const meaning = cleanMeaning(chunk);
    if (meaning && !meanings.includes(meaning)) meanings.push(meaning);
  }

  return {
    word: vocabWordFromFront(frontMd),
    phonetic: compact(text("phonetic")) || vocabPhoneticFromFront(frontMd),
    partOfSpeech: compact(text("partOfSpeech")),
    meanings,
    example: text("example") || preambleExample.join("\n"),
    exampleTranslation: text("exampleTranslation"),
    roots: text("roots"),
    source: parseVocabDocLink(text("source")),
  };
}

/** 从一张闪卡读出词条；不是单词本卡片（或读不出单词）时返回 null。 */
export function parseVocabCard(card: Pick<Flashcard, "tags" | "frontMd" | "backMd">): VocabEntry | null {
  if (!isVocabCard(card)) return null;
  const entry = parseVocabEntry(card.frontMd, card.backMd);
  return entry.word ? entry : null;
}

/** 释义开头的词性标签（词表导入格式：`n. 约会；任命` / `adj. 军队的` / 复合词性 `n/v. 倡导`）。 */
const MEANING_POS_UNIT = "(?:n|v|vt|vi|adj|adv|prep|conj|pron|num|art|int|interj|aux|abbr|pl|sing|phr)";
const MEANING_POS_PREFIX = new RegExp(`^(${MEANING_POS_UNIT}(?:\\/${MEANING_POS_UNIT})*\\.)\\s*`, "i");

export interface VocabMeaningGroup {
  /** 词性标签（如 `adj.` / `n.`）；老卡片没写词性时为空串。 */
  pos: string;
  /** 该词性下的释义，多条用「；」连接。 */
  text: string;
}

/**
 * 把扁平的释义列表按词性标签分组，供背单词时「一个词性一行」展示。
 * `parseVocabEntry` 会按「；/、/换行」把释义拆平，但保留顺序，所以只要看
 * 每条开头带不带词性标签即可还原分组；不带标签的条目并入上一组。
 */
export function groupVocabMeanings(meanings: readonly string[] | null | undefined): VocabMeaningGroup[] {
  const groups: Array<{ pos: string; senses: string[] }> = [];
  for (const raw of meanings ?? []) {
    const item = String(raw ?? "").trim();
    if (!item) continue;
    const matched = MEANING_POS_PREFIX.exec(item);
    const pos = matched ? matched[1].toLowerCase() : "";
    const rest = (matched ? item.slice(matched[0].length) : item).trim();
    if (pos || groups.length === 0) {
      groups.push({ pos, senses: rest ? [rest] : [] });
    } else if (rest) {
      groups[groups.length - 1].senses.push(rest);
    }
  }
  return groups
    .filter((group) => group.senses.length > 0)
    .map((group) => ({ pos: group.pos, text: group.senses.join("；") }));
}

/** 保存前的校验：返回中文错误文案，合格返回 null。 */
export function validateVocabEntry(entry: VocabEntry): string | null {
  if (!compact(entry.word)) return "请先填写单词";
  if (compact(entry.word).length > 64) return "单词太长了，最多 64 个字符";
  const meanings = entry.meanings.map(cleanMeaning).filter(Boolean);
  if (meanings.length === 0) return "请至少填写一条释义";
  return null;
}

/**
 * 词条 → 闪卡正反面与标签。正面只放单词；背面是字段行文本，
 * 空字段直接不写行，所以短词条不会拖一堆空标签。
 */
export function serializeVocabEntry(
  entry: VocabEntry,
  extraTags: readonly string[] | null | undefined = [],
): VocabCardDraft {
  const word = compact(entry.word);
  const meanings = entry.meanings.map(cleanMeaning).filter(Boolean);
  const lines: string[] = [];

  if (meanings.length > 0) {
    lines.push(`${VOCAB_FIELD_KEYS.meanings}：${meanings.join("；")}`);
  }
  const phonetic = compact(entry.phonetic);
  if (phonetic) lines.push(`${VOCAB_FIELD_KEYS.phonetic}：${phonetic}`);
  const partOfSpeech = compact(entry.partOfSpeech);
  if (partOfSpeech) lines.push(`${VOCAB_FIELD_KEYS.partOfSpeech}：${partOfSpeech}`);
  const example = entry.example.trim();
  if (example) lines.push(`${VOCAB_FIELD_KEYS.example}：${example}`);
  const translation = entry.exampleTranslation.trim();
  if (translation) lines.push(`${VOCAB_FIELD_KEYS.exampleTranslation}：${translation}`);
  const roots = compact(entry.roots);
  if (roots) lines.push(`${VOCAB_FIELD_KEYS.roots}：${roots}`);
  if (entry.source && entry.source.docId.trim()) {
    lines.push(`${VOCAB_FIELD_KEYS.source}：${vocabDocLink(entry.source)}`);
  }

  return {
    frontMd: word,
    backMd: lines.length > 0 ? lines.join("\n") : `${VOCAB_FIELD_KEYS.meanings}：`,
    tags: vocabTags(extraTags),
    sourceType: "manual",
  };
}

// ---------------------------------------------------------------------------
// 每日词量目标（独立于闪卡日目标，localStorage 本机存储、不进同步）
// ---------------------------------------------------------------------------

export const VOCAB_DAILY_GOAL_STORAGE_KEY = "noteforge:vocab-daily-goal";
export const DEFAULT_VOCAB_DAILY_GOAL = 20;
export const MIN_VOCAB_DAILY_GOAL = 5;
export const MAX_VOCAB_DAILY_GOAL = 200;

/** 归一到 5–200 的整数；空值 / 非数字回落到默认 20。 */
export function clampVocabDailyGoal(value: unknown): number {
  const raw = typeof value === "number" ? value : String(value ?? "").trim();
  if (raw === "") return DEFAULT_VOCAB_DAILY_GOAL;
  const numeric = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(numeric)) return DEFAULT_VOCAB_DAILY_GOAL;
  return Math.min(MAX_VOCAB_DAILY_GOAL, Math.max(MIN_VOCAB_DAILY_GOAL, Math.round(numeric)));
}

/** 读每日词量目标；没有记录或存储不可用都回落到 20。 */
export function readVocabDailyGoal(store: KeyValueStore | null = defaultStore()): number {
  if (!store) return DEFAULT_VOCAB_DAILY_GOAL;
  try {
    const raw = store.getItem(VOCAB_DAILY_GOAL_STORAGE_KEY);
    return raw === null ? DEFAULT_VOCAB_DAILY_GOAL : clampVocabDailyGoal(raw);
  } catch {
    return DEFAULT_VOCAB_DAILY_GOAL;
  }
}

/** 写每日词量目标并返回实际落盘的值（存储失败也不抛，内存态继续生效）。 */
export function saveVocabDailyGoal(
  goal: number,
  store: KeyValueStore | null = defaultStore(),
): number {
  const normalized = clampVocabDailyGoal(goal);
  if (!store) return normalized;
  try {
    store.setItem(VOCAB_DAILY_GOAL_STORAGE_KEY, String(normalized));
  } catch {
    // 受限 WebView 里 localStorage 可能不可写。
  }
  return normalized;
}

// ---------------------------------------------------------------------------
// 今日单词队列与统计
// ---------------------------------------------------------------------------

/** 单词本「不认识 / 模糊」的短时重学间隔（分钟）：到点后重新进入待复习 / 今日队列。 */
export const VOCAB_RELEARN_MINUTES = 10;

/**
 * 还没背过的新词：以「从没复习过」（reps = 0 且没有 lastReview）为准。
 *
 * 不能只看 `due` 为空：旧版新建 / 批量导入词卡时后端把 `due` 写成了创建时间，
 * 老库里刚导入的词是 `due = createdAt`、`reps = 0`。只看 `!due` 会把整本新词书
 * 全算成「待复习」，绕过每日词量目标一次性塞进今日队列，10 分钟回流词也会被它们埋掉。
 */
function isUnlearnedNewCard(card: Flashcard): boolean {
  return card.reps === 0 && !card.lastReview;
}

/** 到期判断（含新词 due=null）：仅表示「这条卡现在能背」，不等于新词已经解锁。 */
export function isVocabDueNow(card: Flashcard, nowMs: number = Date.now()): boolean {
  return isDueNow(card, nowMs);
}

/** 单词的字母数：只数字母（a–z / A–Z），连字符、撇号、空格与标点都不算（TV → 2，a → 1）。 */
export function vocabLetterCount(word: string): number {
  const matched = String(word ?? "").match(/[A-Za-z]/g);
  return matched ? matched.length : 0;
}

/** 斩杀线可选的字母数上限：≤ 2（a / an）、≤ 3（+ the / and）、≤ 4（+ that / with）。 */
export const VOCAB_KILL_LINE_OPTIONS = [2, 3, 4] as const;

/**
 * 斩杀线候选：还没被斩杀、且是普通英文单词（纯字母，或带连字符 / 撇号）、字母数 ≤ maxLetters 的词。
 * 词库里的 25 个 ≤2 字母词（a / an / in / to…）会被线 2 一次选中。
 */
export function pickVocabKillLine(cards: Flashcard[], maxLetters: number): Flashcard[] {
  const limit = Math.max(1, Math.floor(Number(maxLetters) || 0));
  return cards.filter((card) => {
    if (!isVocabCard(card) || isVocabKilled(card)) return false;
    const word = vocabWordFromFront(card.frontMd);
    if (!word || !/^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(word)) return false;
    return vocabLetterCount(word) <= limit;
  });
}

/** 队列排序键：到期时间优先，没有到期时间用创建时间（与后端 ORDER BY 一致）。 */
function vocabSortKey(card: Flashcard): number {
  const due = card.due ? new Date(card.due).getTime() : Number.NaN;
  const base = Number.isNaN(due) ? new Date(card.createdAt).getTime() : due;
  return Number.isNaN(base) ? 0 : base;
}

export interface VocabQueueOptions {
  now?: Date;
  /** 最多取几个；默认取每日词量目标。 */
  limit?: number;
  /** true = 连未来才到期的词也排进来（预背 / 词书预览）。 */
  includeFuture?: boolean;
}

/**
 * 今日单词队列：只要单词本卡片、排除已斩杀。
 * 排序与节流规则：
 * 1) 待复习的旧词（reps > 0 且 due <= now）永远排最前，按到期时间升序 —— 刚点「不认识 / 模糊」
 *    10 分钟后到期的词不会再被几千个新词埋掉；
 * 2) 新词（reps === 0）按创建时间升序排在待复习词后面，只取调用方给的 `limit` 个
 *    （computeVocabToday 会把 limit 设成「今日目标剩余名额 - 待复习数」，实现按每日目标分摊新词）；
 * 3) includeFuture = true 时再把未来才到期的旧词按到期时间接在后面（词书预览用）。
 */
export function buildVocabQueue(cards: Flashcard[], options: VocabQueueOptions = {}): Flashcard[] {
  const nowMs = (options.now ?? new Date()).getTime();
  const limit = Math.max(
    0,
    Math.floor(options.limit ?? readVocabDailyGoal()),
  );
  if (limit === 0) return [];
  const eligible = cards.filter(isVocabCard).filter((card) => !isVocabKilled(card));
  const byOrder = (a: Flashcard, b: Flashcard) => {
    const delta = vocabSortKey(a) - vocabSortKey(b);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  };
  const dueReviews = eligible
    .filter((card) => !isUnlearnedNewCard(card) && isVocabDueNow(card, nowMs))
    .sort(byOrder);
  const newCards = eligible.filter(isUnlearnedNewCard).sort(byOrder);
  if (options.includeFuture === true) {
    const futureReviews = eligible
      .filter((card) => !isUnlearnedNewCard(card) && !isVocabDueNow(card, nowMs))
      .sort(byOrder);
    return [...dueReviews, ...newCards, ...futureReviews].slice(0, limit);
  }
  return [...dueReviews, ...newCards].slice(0, limit);
}

export interface VocabTodayStats {
  /** 单词本卡片总数（含未来到期、含未解锁新词）。 */
  total: number;
  /** 待复习：现在到期的旧词数（reps > 0；新词单列在 newWords / todayNew）。 */
  due: number;
  /** 词库里还没背过的新词总数（未学总量，用于展示「词库还剩多少」）。 */
  newWords: number;
  /** 今天按每日词量目标解锁的新词数（今日队列里的新词数，≤ 目标剩余名额）。 */
  todayNew: number;
  /** 今天已经复习过的卡片数。 */
  reviewedToday: number;
  dailyGoal: number;
  /** 今日计划 = min(目标, 今日队列 + 今日已复习)，至少等于今日已复习，避免背完缩水到 100%。 */
  todayPlan: number;
  /** 今日队列里还剩几个词（待复习 + 今日新词）。 */
  remaining: number;
  /** 0–100 的今日进度。 */
  progress: number;
  /** 今日队列：待复习旧词优先，其次今日解锁的新词（按创建时间升序）。 */
  queue: Flashcard[];
}

/**
 * 今日单词统计。`dailyGoal` 不传就读本机保存的词量目标（默认 20）。
 * 新词不再全部堆在今天：每天只按每日目标解锁「目标 - 今日已复习 - 待复习」个新词，
 * 剩余新词留在词库，随着每天达标自动往后排；到期待复习词永远优先且不受新词额度挤占。
 * 与 `computeStudyStats` 的学科闪卡口径完全独立：两套目标、两套队列。
 */
export function computeVocabToday(
  cards: Flashcard[],
  options: { now?: Date; dailyGoal?: number } = {},
): VocabTodayStats {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const todayKey = dayKey(now);
  const goal = clampVocabDailyGoal(options.dailyGoal ?? readVocabDailyGoal());

  const vocabCards = cards.filter((card) => isVocabCard(card) && !isVocabKilled(card));
  const reviewedToday = vocabCards.filter((card) => {
    if (!card.lastReview) return false;
    const time = new Date(card.lastReview);
    return !Number.isNaN(time.getTime()) && dayKey(time) === todayKey;
  }).length;

  const orderByDue = (a: Flashcard, b: Flashcard) => {
    const delta = vocabSortKey(a) - vocabSortKey(b);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  };
  const dueReviewCards = vocabCards
    .filter((card) => !isUnlearnedNewCard(card) && isVocabDueNow(card, nowMs))
    .sort(orderByDue);
  const unlearnedNewCards = vocabCards.filter(isUnlearnedNewCard).sort(orderByDue);
  const newWords = unlearnedNewCards.length;

  const slotsLeft = Math.max(0, goal - reviewedToday);
  // 待复习词不占新词名额：先保证所有到期旧词都能复习，再用剩下的名额解锁今天的新词。
  const newSlots = Math.min(unlearnedNewCards.length, Math.max(0, slotsLeft - dueReviewCards.length));
  const todayNewCards = unlearnedNewCards.slice(0, newSlots);
  const queue = [...dueReviewCards, ...todayNewCards];

  const todayPlan = Math.max(
    reviewedToday,
    Math.min(goal, reviewedToday + queue.length),
  );
  const remaining = queue.length;
  const progress = todayPlan > 0 ? Math.min(100, Math.round((reviewedToday / todayPlan) * 100)) : 0;

  return {
    total: vocabCards.length,
    due: dueReviewCards.length,
    newWords,
    todayNew: todayNewCards.length,
    reviewedToday,
    dailyGoal: goal,
    todayPlan,
    remaining,
    progress,
    queue,
  };
}

// ---------------------------------------------------------------------------
// 练习：例句挖空 & 拼写判题
// ---------------------------------------------------------------------------

export interface ClozeSegment {
  kind: "text" | "blank";
  /** 展示文本：text 段是原句片段，blank 段是隐藏后的占位（首字母 + 下划线）。 */
  value: string;
  /** 仅 blank 段：被隐藏的原词形，用于揭晓与判定。 */
  answer?: string;
}

export interface ClozeResult {
  sentence: string;
  /** 把目标词藏起来的句子，可直接渲染。 */
  masked: string;
  segments: ClozeSegment[];
  /** 句子里找到了目标词（含变形）才算挖空成功。 */
  found: boolean;
  /** 第一个被隐藏的原词形，例如 "abandoned"。 */
  answer: string;
  blankCount: number;
}

const INFLECTION_SUFFIXES = [
  "s",
  "es",
  "ed",
  "ing",
  "ies",
  "ied",
  "ier",
  "iest",
  "ly",
  "er",
  "est",
  "ness",
  "ment",
  "'s",
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 目标词可能的词形：原型 + 常见屈折（三单 / 过去 / 进行 / 比较级 / 副词），
 * 外加 e 结尾去 e、y 结尾变 ies、单辅音结尾双写三条规则。
 * 长词优先匹配，避免 "plan" 抢先吃掉 "planned" 的前半截。
 */
export function vocabWordForms(word: string): string[] {
  const base = compact(word);
  if (!base) return [];
  const forms = new Set<string>([base]);
  // 1–2 个字母的短词不生成屈折形式：避免 i+s=is、a+s=as、be+ed=bed 这类跨词误匹配。
  if (base.length < 3) return [base];
  for (const suffix of INFLECTION_SUFFIXES) forms.add(base + suffix);
  if (/e$/i.test(base)) {
    const stem = base.slice(0, -1);
    for (const suffix of ["ing", "ed", "es", "er", "est"]) forms.add(stem + suffix);
  }
  if (/y$/i.test(base)) {
    const stem = base.slice(0, -1);
    for (const suffix of ["ies", "ied", "ier", "iest"]) forms.add(stem + suffix);
  }
  if (/[bdgklmnprt]$/i.test(base)) {
    const doubled = base + base.slice(-1);
    for (const suffix of ["ed", "ing", "er", "est"]) forms.add(doubled + suffix);
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

/** 隐藏一个词形：保留首字母，其余每个字母一个下划线（长度提示）。 */
export function maskVocabWord(token: string): string {
  const chars = Array.from(token);
  if (chars.length <= 1) return chars.join("");
  return `${chars[0]}${"_".repeat(chars.length - 1)}`;
}

export interface ClozeOptions {
  /** 默认 true：句子里出现几次就藏几次；false 只藏第一处。 */
  all?: boolean;
}

/** 例句挖空：自动隐藏目标词（含常见变形），保留首字母与长度提示。 */
export function maskWordInSentence(
  sentence: string,
  word: string,
  options: ClozeOptions = {},
): ClozeResult {
  const text = String(sentence ?? "");
  const target = compact(word);
  const all = options.all !== false;
  const forms = vocabWordForms(target);
  if (!text || forms.length === 0) {
    return {
      sentence: text,
      masked: text,
      segments: text ? [{ kind: "text", value: text }] : [],
      found: false,
      answer: "",
      blankCount: 0,
    };
  }

  const pattern = new RegExp(`\\b(?:${forms.map(escapeRegExp).join("|")})\\b`, "gi");
  const segments: ClozeSegment[] = [];
  let cursor = 0;
  let answer = "";
  let blankCount = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    const token = match[0];
    if (match.index > cursor) {
      segments.push({ kind: "text", value: text.slice(cursor, match.index) });
    }
    segments.push({ kind: "blank", value: maskVocabWord(token), answer: token });
    if (!answer) answer = token;
    blankCount += 1;
    cursor = match.index + token.length;
    if (!all) break;
  }

  if (blankCount === 0) {
    return {
      sentence: text,
      masked: text,
      segments: [{ kind: "text", value: text }],
      found: false,
      answer: "",
      blankCount: 0,
    };
  }
  if (cursor < text.length) {
    segments.push({ kind: "text", value: text.slice(cursor) });
  }

  return {
    sentence: text,
    masked: segments.map((segment) => segment.value).join(""),
    segments,
    found: true,
    answer,
    blankCount,
  };
}

/** 词条 → 挖空题：没例句返回 null；例句里找不到目标词时 found 为 false，交给 UI 兜底。 */
export function buildVocabCloze(entry: VocabEntry): ClozeResult | null {
  const sentence = String(entry.example ?? "").trim();
  if (!sentence) return null;
  return maskWordInSentence(sentence, entry.word);
}

/**
 * 拼写判题归一化：去零宽、统一弯引号 / 各种连字符、转小写、折叠空白、
 * 去掉首尾标点（句末句号、引号、括号都不算错）。
 * 词内连字符与撇号保留：「well-being」「don't」仍是有效拼写。
 */
export function normalizeSpellingAnswer(input: unknown): string {
  const raw = typeof input === "string" ? input : input === null || input === undefined ? "" : String(input);
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/[’‘‛`´]/g, "'")
    .replace(/[‐‑‒–—―−]/g, "-")
    .replace(/[“”]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[^\p{L}\p{N}]+$/u, "");
}

/** 去掉变音符号，让 café / cafe 在「只判字母」时等价。 */
function foldDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function firstMismatchIndex(answer: string, expected: string): number {
  const a = Array.from(answer);
  const b = Array.from(expected);
  const max = Math.min(a.length, b.length);
  for (let i = 0; i < max; i += 1) {
    if (a[i] !== b[i]) return i;
  }
  return a.length === b.length ? -1 : max;
}

export interface SpellingCheck {
  correct: boolean;
  /** 归一化后的作答（用于回显与错词本）。 */
  normalized: string;
  /** 归一化后的标准答案（多个可接受写法时取第一个）。 */
  expected: string;
  /** 第一处不同的字符下标；全对为 -1。 */
  mismatchIndex: number;
}

/**
 * 拼写判题：`expected` 可给多个可接受写法（英式 / 美式、连字符可选），
 * 任一命中即算对。默认区分变音符号，`ignoreDiacritics` 打开后 café = cafe。
 */
export function checkSpelling(
  answer: unknown,
  expected: string | string[],
  options: { ignoreDiacritics?: boolean } = {},
): SpellingCheck {
  const accept = (Array.isArray(expected) ? expected : [expected])
    .map((item) => normalizeSpellingAnswer(item))
    .filter(Boolean);
  const normalized = normalizeSpellingAnswer(answer);
  const fold = (value: string) => (options.ignoreDiacritics ? foldDiacritics(value) : value);
  const foldedAnswer = fold(normalized);
  const correct = normalized !== "" && accept.some((item) => fold(item) === foldedAnswer);
  return {
    correct,
    normalized,
    expected: accept[0] ?? "",
    mismatchIndex: correct ? -1 : firstMismatchIndex(foldedAnswer, fold(accept[0] ?? "")),
  };
}

/** 只要布尔结果的薄封装。 */
export function isSpellingCorrect(
  answer: unknown,
  expected: string | string[],
  options: { ignoreDiacritics?: boolean } = {},
): boolean {
  return checkSpelling(answer, expected, options).correct;
}

/** 默写提示：露出前 `revealed` 个字母，其余用下划线标长度。 */
export function spellingHint(word: string, revealed = 1): string {
  const chars = Array.from(compact(word));
  if (chars.length === 0) return "";
  const keep = Math.min(Math.max(1, Math.round(revealed)), chars.length);
  return `${chars.slice(0, keep).join("")}${"_".repeat(chars.length - keep)}`;
}

// v1.2 单词表独立成课：单词不再塞进线性代数等学科课程，统一收进这门自动维护的独立课程。
export const VOCAB_COURSE_NAME = "单词本";

/** 判断某门课程是否就是单词本独立课程（按名称精确匹配）。 */
export function isVocabCourse(course: { name: string }): boolean {
  return course.name.trim() === VOCAB_COURSE_NAME;
}

/** 单词本列表搜索：按单词、音标、释义、例句、词根或标签不区分大小写匹配。 */
export function filterVocabCards(cards: readonly Flashcard[], rawQuery: string): Flashcard[] {
  const query = compact(String(rawQuery ?? "")).toLowerCase();
  if (!query) return [...cards];
  const terms = query.split(" ").filter(Boolean);
  return cards.filter((card) => {
    const haystack = [
      card.frontMd,
      card.backMd,
      ...(Array.isArray(card.tags) ? card.tags : []),
    ]
      .join("\n")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}