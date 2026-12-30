// NoteForge / 知枢 · v1.2：单词本的开源词表导入（JSON / CSV / Anki 文本）
//
// 为什么单独做一个纯函数模块：
//   1. 解析、去重、预览计数都在这里算，UI 只负责渲染与写库，便于 `qa/pure.mjs` 直接断言；
//   2. 不依赖 React / Tauri / 网络，导入前先出预览（新增 / 重复 / 无效）再落库；
//   3. 只解析用户自己提供的开源词表文件，**不内置任何版权词库**（MIT 合规）。
//
// 数据流：文件文本 → parse* → buildVocabPreview（按单词去重）→ VocabEntry[]
//        → vocabDraft(entry, courseId, bookTag?) → 分块调用 create_flashcards_batch。

/** 单词本闪卡统一打的标签：单词本模式靠它把「单词」与「学科闪卡」分开。 */
export const VOCAB_TAG = "单词";

/** 单次导入上限：整本 6,000～20,000 词词书一次导完（分块批量落库）。 */
export const VOCAB_IMPORT_LIMIT = 20000;

/** 超过这个长度的「单词」基本可以确定是列错位，按无效处理。 */
export const VOCAB_MAX_WORD_CHARS = 64;

const MAX_MEANING_CHARS = 400;
const MAX_EXAMPLE_CHARS = 500;
const MAX_TAGS = 8;

export type VocabFormat = "json" | "csv" | "anki" | "lines" | "unknown";
export type VocabRowStatus = "new" | "duplicate" | "invalid";

export interface VocabEntry {
  word: string;
  meaning: string;
  phonetic: string;
  example: string;
  tags: string[];
  /** 来源定位，例如「第 12 行」「第 3 条」。 */
  source: string;
}

export interface VocabRow extends VocabEntry {
  status: VocabRowStatus;
  detail: string;
}

export interface VocabPreview {
  format: VocabFormat;
  rows: VocabRow[];
  /** 去重后真正要写入的单词（只含 status === "new"）。 */
  accepted: VocabEntry[];
  newCount: number;
  duplicateCount: number;
  invalidCount: number;
  /** rows 的条数（截断后）。 */
  total: number;
  /** 原始解析条数超过单次上限，只取前 VOCAB_IMPORT_LIMIT 条。 */
  truncated: boolean;
}

/** 一段解析结果：reason 非空表示这一条结构上就不成立（缺列、JSON 坏了等）。 */
interface ParsedVocabRow {
  word: string;
  meaning: string;
  phonetic: string;
  example: string;
  tags: string[];
  source: string;
  reason: string;
}

interface VocabColumns {
  word: number;
  meaning: number;
  phonetic: number;
  example: number;
  tags: number;
}

const WORD_KEYS = ["word", "term", "headword", "front", "text", "english", "vocabulary", "单词", "词汇", "英文"];
const MEANING_KEYS = [
  "meaning",
  "definition",
  "translation",
  "back",
  "def",
  "chinese",
  "explanation",
  "释义",
  "中文",
  "翻译",
  "词义",
  "解释",
];
const PHONETIC_KEYS = ["phonetic", "phonetics", "ipa", "pron", "pronunciation", "音标", "发音"];
const EXAMPLE_KEYS = ["example", "sentence", "sample", "usage", "例句", "示例", "用法"];
const TAGS_KEYS = ["tags", "tag", "labels", "label", "标签"];

const HEADER_KEYS = [
  ...WORD_KEYS,
  ...MEANING_KEYS,
  ...PHONETIC_KEYS,
  ...EXAMPLE_KEYS,
  ...TAGS_KEYS,
];

/** 无表头时的位置约定：单词, 释义, 音标, 例句, 标签。 */
const POSITIONAL_COLUMNS: VocabColumns = {
  word: 0,
  meaning: 1,
  phonetic: 2,
  example: 3,
  tags: 4,
};

const HTML_ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
};

/** Anki 导出里的 HTML（`<br>`、`<b>`、`&nbsp;`）在纯文本 flashcard 里必须还原。 */
export function decodeVocabText(raw: string): string {
  return String(raw ?? "")
    .replace(/\uFEFF/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(?:b|i|strong|em|u|s|span|div|p|font|small|big|sup|sub|ruby|rt|rp|li|ul|ol)[^>]*>/gi, "")
    .replace(/<[^>]{1,60}>/g, "")
    .replace(/&[a-zA-Z]+;|&#\d+;/g, (entity) => HTML_ENTITIES[entity] ?? entity)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const EDGE_TRIM_CHARS = " \t\n\r\"'“”‘’«»()（）[]{}【】<>《》，,。.;；:：!！?？·、";

function trimEdgePunctuation(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && EDGE_TRIM_CHARS.includes(text[start])) start += 1;
  while (end > start && EDGE_TRIM_CHARS.includes(text[end - 1])) end -= 1;
  return text.slice(start, end);
}

/** 去重键：去引号/首尾标点、折叠空白、统一小写（"Apple " 与 "apple" 视为同一个单词）。 */
export function normalizeVocabWord(raw: string): string {
  const text = decodeVocabText(raw).replace(/\s+/g, " ");
  return trimEdgePunctuation(text).toLowerCase();
}

/**
 * 从闪卡正面提取去重键：正面第一行就是单词（音标另起一行），
 * 这里顺手去掉 markdown 强调符与 /音标/、[音标]，让老卡片也能被正确判重。
 */
export function vocabKeyFromFront(frontMd: string): string {
  const firstLine = String(frontMd ?? "").split("\n")[0] ?? "";
  const stripped = firstLine
    .replace(/[*_`~]+/g, " ")
    .replace(/\/[^/]{1,40}\//g, " ")
    .replace(/\[[^\]]{1,40}\]/g, " ");
  return normalizeVocabWord(stripped);
}

/** 单词本卡片的判定：标签里带「单词」/ vocab / wordbook / 生词。 */
export function hasVocabTag(tags: string[] | null | undefined): boolean {
  if (!Array.isArray(tags)) return false;
  return tags.some((tag) => {
    const key = normalizeVocabWord(tag);
    return key === "单词" || key === "生词" || key === "vocab" || key === "vocabulary" || key === "wordbook";
  });
}

export function detectVocabFormat(fileName: string, content: string): VocabFormat {
  const text = String(content ?? "").replace(/^\uFEFF/, "");
  const head = text.trimStart().slice(0, 200);
  const name = String(fileName ?? "").toLowerCase();

  if (/^[[{]/.test(head)) return "json";
  if (/#separator:|#columns:|#notetype\s+column/i.test(text)) return "anki";
  if (/\.jsonl?$/.test(name)) return "json";
  if (/\.(csv)$/.test(name)) return "csv";
  if (/\.(tsv|txt)$/.test(name)) return detectDelimiter(text) === "\t" ? "anki" : "csv";

  const delimiter = detectDelimiter(text);
  if (delimiter === "\t") return "anki";
  if (delimiter === "," || delimiter === ";") return "csv";
  return "unknown";
}

function detectDelimiter(text: string): string {
  const sample = String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("#"));
  if (!sample) return ",";
  const tabs = (sample.match(/\t/g) ?? []).length;
  const commas = (sample.match(/,/g) ?? []).length;
  const semicolons = (sample.match(/;/g) ?? []).length;
  if (tabs >= commas && tabs >= semicolons && tabs > 0) return "\t";
  if (semicolons > commas && semicolons > 0) return ";";
  return ",";
}

function clipText(value: string, max: number): string {
  const text = String(value ?? "").trim();
  return Array.from(text).length > max ? `${Array.from(text).slice(0, max).join("")}…` : text;
}

function splitTags(raw: string): string[] {
  return decodeVocabText(raw)
    .split(/[,;|/、；，\s]+/)
    .map((tag) => tag.replace(/^#/, "").trim())
    .filter(Boolean)
    .slice(0, MAX_TAGS);
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join("；");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["text", "value", "name", "meaning", "definition", "translation", "释义"]) {
      const inner = asText(record[key]);
      if (inner) return inner;
    }
  }
  return "";
}

function pickField(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    if (key in record) {
      const value = asText(record[key]);
      if (value) return value;
    }
  }
  return "";
}

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function firstArrayField(root: unknown): unknown[] | null {
  if (!root || typeof root !== "object" || Array.isArray(root)) return null;
  const record = root as Record<string, unknown>;
  for (const key of ["words", "items", "data", "list", "vocab", "entries", "rows", "cards"]) {
    const value = record[key];
    if (Array.isArray(value)) return value;
  }
  return null;
}

function rowFromCells(cells: string[], source: string): ParsedVocabRow {
  return {
    word: cells[0] ?? "",
    meaning: cells[1] ?? "",
    phonetic: cells[2] ?? "",
    example: cells[3] ?? "",
    tags: cells[4] ? splitTags(cells[4]) : [],
    source,
    reason: "",
  };
}

function parseJsonRecord(record: unknown, source: string): ParsedVocabRow {
  if (Array.isArray(record)) return rowFromCells(record.map((cell) => asText(cell)), source);
  if (!record || typeof record !== "object") {
    return { word: "", meaning: "", phonetic: "", example: "", tags: [], source, reason: "不是对象或数组" };
  }
  const rec = record as Record<string, unknown>;
  return {
    word: pickField(rec, WORD_KEYS),
    meaning: pickField(rec, MEANING_KEYS),
    phonetic: pickField(rec, PHONETIC_KEYS),
    example: pickField(rec, EXAMPLE_KEYS),
    tags: splitTags(pickField(rec, TAGS_KEYS)),
    source,
    reason: "",
  };
}

/** JSON：对象数组 / `{ words: [...] }` / 每行一个对象的 JSONL 都支持。 */
export function parseVocabJson(content: string): ParsedVocabRow[] {
  const text = String(content ?? "").replace(/^\uFEFF/, "").trim();
  if (!text) return [];

  const whole = tryParseJson(text);
  if (whole.ok) {
    const list = Array.isArray(whole.value) ? whole.value : firstArrayField(whole.value);
    if (list) return list.map((item, index) => parseJsonRecord(item, `第 ${index + 1} 条`));
    if (whole.value && typeof whole.value === "object") return [parseJsonRecord(whole.value, "第 1 条")];
    return [];
  }

  // JSONL：逐行解析，全部失败就当作「不是 JSON」，交还给上层按 CSV/Anki 再试。
  const rows: ParsedVocabRow[] = [];
  let parsedCount = 0;
  String(content ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .forEach((line, index) => {
      if (!line) return;
      const one = tryParseJson(line);
      if (!one.ok) {
        rows.push({
          word: "",
          meaning: "",
          phonetic: "",
          example: "",
          tags: [],
          source: `第 ${index + 1} 行`,
          reason: "无法解析为 JSON",
        });
        return;
      }
      parsedCount += 1;
      rows.push(parseJsonRecord(one.value, `第 ${index + 1} 行`));
    });
  return parsedCount > 0 ? rows : [];
}

/** 带引号、双引号转义、单元格内换行的分隔文本解析（CSV / TSV / 分号分隔共用）。 */
export function splitDelimitedRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  const source = String(text ?? "");
  const sep = delimiter || ",";
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === sep) {
      row.push(cell);
      cell = "";
      continue;
    }
    if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    if (ch === "\r") continue;
    cell += ch;
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((item) => item.trim().length > 0));
}

function resolveHeader(cells: string[]): VocabColumns | null {
  const normalized = cells.map((cell) => cell.replace(/^\uFEFF/, "").trim().toLowerCase());
  const hasHeaderKey = normalized.some((cell) => HEADER_KEYS.includes(cell));
  if (!hasHeaderKey) return null;

  const findIndex = (keys: string[]): number =>
    normalized.findIndex((cell) => keys.includes(cell));

  const columns: VocabColumns = {
    word: findIndex(WORD_KEYS),
    meaning: findIndex(MEANING_KEYS),
    phonetic: findIndex(PHONETIC_KEYS),
    example: findIndex(EXAMPLE_KEYS),
    tags: findIndex(TAGS_KEYS),
  };
  if (columns.word < 0) columns.word = 0;
  if (columns.meaning < 0) columns.meaning = columns.word === 0 ? 1 : 0;
  return columns;
}

/** CSV / TSV（分号也算）：有表头按表头列名取，没有表头按「单词, 释义, 音标, 例句, 标签」。 */
export function parseVocabCsv(content: string): ParsedVocabRow[] {
  const text = String(content ?? "").replace(/^\uFEFF/, "");
  if (!text.trim()) return [];
  const delimiter = detectDelimiter(text);
  const records = splitDelimitedRows(text, delimiter);
  if (records.length === 0) return [];

  const header = resolveHeader(records[0]);
  const columns = header ?? POSITIONAL_COLUMNS;
  const startIndex = header ? 1 : 0;
  const rows: ParsedVocabRow[] = [];

  for (let i = startIndex; i < records.length; i += 1) {
    const cells = records[i].map((cell) => decodeVocabText(cell));
    const word = cells[columns.word] ?? "";
    const meaning = cells[columns.meaning] ?? "";
    const phonetic = columns.phonetic >= 0 ? cells[columns.phonetic] ?? "" : "";
    const example = columns.example >= 0 ? cells[columns.example] ?? "" : "";
    const tags = columns.tags >= 0 ? splitTags(cells[columns.tags] ?? "") : [];
    // 纯空行已经被 splitDelimitedRows 过滤；这里再挡一次「只有分隔符」的情况。
    if (!word.trim() && !meaning.trim()) continue;
    rows.push({ word, meaning, phonetic, example, tags, source: `第 ${i + 1} 行`, reason: "" });
  }
  return rows;
}

const ANKI_SEPARATORS: Record<string, string> = {
  tab: "\t",
  comma: ",",
  semicolon: ";",
  pipe: "|",
  space: " ",
};

/** Anki 纯文本导出（`#separator:` / `#columns:` / `#html:` 头 + 「正面 背面 标签」列）。 */
export function parseAnkiText(content: string): ParsedVocabRow[] {
  const text = String(content ?? "").replace(/^\uFEFF/, "");
  if (!text.trim()) return [];

  let delimiter = "\t";
  let columnNames: string[] | null = null;
  const body: Array<{ line: string; index: number }> = [];

  String(text)
    .split(/\r?\n/)
    .forEach((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (trimmed.startsWith("#")) {
        const separator = trimmed.match(/^#separator:(.+)$/i);
        if (separator) {
          const key = separator[1].trim().toLowerCase();
          delimiter = ANKI_SEPARATORS[key] ?? (key.length === 1 ? key : "\t");
        }
        const columns = trimmed.match(/^#columns:(.+)$/i);
        if (columns) {
          columnNames = columns[1]
            .split(/[,\t]/)
            .map((name) => name.trim().toLowerCase())
            .filter(Boolean);
        }
        return;
      }
      body.push({ line, index });
    });

  const resolve = (keys: string[], fallback: number): number => {
    if (!columnNames) return fallback;
    const hit = columnNames.findIndex((name) => keys.includes(name));
    return hit >= 0 ? hit : fallback;
  };

  const wordIndex = columnNames ? resolve([...WORD_KEYS, "front"], 0) : 0;
  const meaningIndex = columnNames ? resolve([...MEANING_KEYS, "back"], 1) : 1;
  const tagsIndex = columnNames ? resolve(TAGS_KEYS, -1) : 2;

  return body.map(({ line, index }) => {
    const cells = (splitDelimitedRows(line, delimiter)[0] ?? []).map((cell) => decodeVocabText(cell));
    return {
      word: cells[wordIndex] ?? "",
      meaning: cells[meaningIndex] ?? "",
      phonetic: "",
      example: "",
      tags: tagsIndex >= 0 && cells[tagsIndex] ? splitTags(cells[tagsIndex]) : [],
      source: `第 ${index + 1} 行`,
      reason: "",
    };
  });
}

export function parseVocabText(content: string, format: VocabFormat): ParsedVocabRow[] {
  if (format === "json") return parseVocabJson(content);
  if (format === "csv") return parseVocabCsv(content);
  if (format === "anki") return parseAnkiText(content);

  const json = parseVocabJson(content);
  if (json.length > 0) return json;
  const csv = parseVocabCsv(content);
  if (csv.length > 0) return csv;
  return parseAnkiText(content);
}

export interface BuildVocabPreviewInput {
  content: string;
  fileName?: string;
  /** 单词本里已有的正面文本（用来判重，传 VocabKey 或原始正面都行）。 */
  existingWords?: string[];
  limit?: number;
}

/**
 * 导入预览：解析 → 判重（单词本已有 / 文件内重复）→ 有效行补齐。
 * 只有 status === "new" 的行会进 `accepted`，UI 拿它去批量建卡。
 */
export function buildVocabPreview(input: BuildVocabPreviewInput): VocabPreview {
  const content = String(input?.content ?? "");
  const fileName = String(input?.fileName ?? "");
  const limit = Math.max(
    1,
    Math.min(VOCAB_IMPORT_LIMIT, Math.floor(Number(input?.limit ?? VOCAB_IMPORT_LIMIT) || VOCAB_IMPORT_LIMIT)),
  );
  const format = detectVocabFormat(fileName, content);
  const parsed = parseVocabText(content, format);
  const truncated = parsed.length > limit;

  const existing = new Set(
    (input?.existingWords ?? []).map((word) => normalizeVocabWord(word)).filter(Boolean),
  );
  const seen = new Set<string>();
  const rows: VocabRow[] = [];
  const accepted: VocabEntry[] = [];

  for (const parsedRow of parsed.slice(0, limit)) {
    const word = clipText(decodeVocabText(parsedRow.word), VOCAB_MAX_WORD_CHARS + 16);
    const meaning = clipText(decodeVocabText(parsedRow.meaning), MAX_MEANING_CHARS);
    const phonetic = clipText(decodeVocabText(parsedRow.phonetic), VOCAB_MAX_WORD_CHARS);
    const example = clipText(decodeVocabText(parsedRow.example), MAX_EXAMPLE_CHARS);
    const tags = parsedRow.tags.map((tag) => tag.trim()).filter(Boolean).slice(0, MAX_TAGS);
    const key = normalizeVocabWord(word);

    let status: VocabRowStatus = "new";
    let detail = "";
    if (parsedRow.reason) {
      status = "invalid";
      detail = parsedRow.reason;
    } else if (!key) {
      status = "invalid";
      detail = "缺单词";
    } else if (!meaning) {
      status = "invalid";
      detail = "缺释义";
    } else if (key.length > VOCAB_MAX_WORD_CHARS) {
      status = "invalid";
      detail = "单词列过长，疑似列错位";
    } else if (existing.has(key)) {
      status = "duplicate";
      detail = "单词本里已有";
    } else if (seen.has(key)) {
      status = "duplicate";
      detail = "文件内重复";
    }

    const entry: VocabEntry = { word, meaning, phonetic, example, tags, source: parsedRow.source };
    if (status === "new") {
      seen.add(key);
      accepted.push(entry);
    }
    rows.push({ ...entry, status, detail });
  }

  return {
    format,
    rows,
    accepted,
    newCount: rows.filter((row) => row.status === "new").length,
    duplicateCount: rows.filter((row) => row.status === "duplicate").length,
    invalidCount: rows.filter((row) => row.status === "invalid").length,
    total: rows.length,
    truncated,
  };
}

export function createEmptyVocabPreview(format: VocabFormat = "unknown"): VocabPreview {
  return {
    format,
    rows: [],
    accepted: [],
    newCount: 0,
    duplicateCount: 0,
    invalidCount: 0,
    total: 0,
    truncated: false,
  };
}

export function describeVocabPreview(preview: VocabPreview): string {
  if (!preview.total) return "没有解析出可用单词";
  const parts = [`新增 ${preview.newCount}`];
  if (preview.duplicateCount > 0) parts.push(`重复 ${preview.duplicateCount}`);
  if (preview.invalidCount > 0) parts.push(`无效 ${preview.invalidCount}`);
  return parts.join(" · ");
}

export function describeVocabFormat(format: VocabFormat): string {
  if (format === "json") return "JSON 词表";
  if (format === "csv") return "CSV / TSV 词表";
  if (format === "anki") return "Anki 文本";
  if (format === "lines") return "粘贴词单";
  return "未识别格式";
}

// ---------------------------------------------------------------------------
// 自由粘贴词单（支持每行一词、`word - 释义`、`word: 释义`、`word /音标/ 释义`）
// ---------------------------------------------------------------------------

/** 解析单行自由格式词条；支持裸单词（自动填「待补充释义」，方便后续交给 Harness 补全）。 */
function parseLooseVocabLine(line: string, lineNumber: number): ParsedVocabRow | null {
  const cleaned = decodeVocabText(line).replace(/^\s*(?:[-*·•]|\d+[.)、])\s*/, "").trim();
  if (!cleaned) return null;

  let word = "";
  let phonetic = "";
  let meaning = "";

  // 形如：ubiquitous /juːˈbɪkwɪtəs/ adj. 无处不在的
  const phoneticMatch = /^([A-Za-z][A-Za-z'’-]{0,62}(?:\s+[A-Za-z'’-]{1,24}){0,2})\s+(\/[^/\n]{1,40}\/|\[[^\]\n]{1,40}\])\s*(.*)$/.exec(
    cleaned,
  );
  if (phoneticMatch) {
    word = phoneticMatch[1].trim();
    phonetic = phoneticMatch[2].trim();
    meaning = phoneticMatch[3].replace(/^[-–—:：\s]+/, "").trim();
  } else {
    // 形如：word - 释义 / word: 释义 / word：释义 / word   释义（2+ 空格或 Tab）
    const sepMatch = /^([^\t:：\-–—]{1,64}?)(?:\s*(?:[:：]|\s+[-–—]\s+|\t|\s{2,})\s*)(.+)$/.exec(
      cleaned,
    );
    if (sepMatch) {
      word = sepMatch[1].trim();
      meaning = sepMatch[2].trim();
    } else {
      word = cleaned;
      meaning = "待补充释义";
    }
  }

  return {
    word,
    meaning: meaning || "待补充释义",
    phonetic,
    example: "",
    tags: [],
    source: `第 ${lineNumber} 行`,
    reason: "",
  };
}

/**
 * 解析用户直接粘贴的词单：
 * - 若本身是 JSON / Anki / 带逗号或制表符的结构化词表，直接走 buildVocabPreview；
 * - 否则按自由文本逐行解析（每行一词或 `word - 释义`），去重逻辑完全一致。
 */
export function buildPastedVocabPreview(
  content: string,
  existingKeys: Iterable<string> = [],
): VocabPreview {
  const text = String(content ?? "").replace(/^\uFEFF/, "").trim();
  if (!text) return createEmptyVocabPreview("lines");

  const existingList = Array.from(existingKeys);
  const detected = detectVocabFormat("pasted.txt", text);
  if (detected === "json" || detected === "anki") {
    return buildVocabPreview({ fileName: "pasted.txt", content: text, existingWords: existingList });
  }
  const nonEmptyLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const looksStructuredCsv =
    nonEmptyLines.length > 0 &&
    nonEmptyLines.every((line) => line.includes("\t") || line.includes(",") || line.includes(";"));
  if (looksStructuredCsv) {
    return buildVocabPreview({ fileName: "pasted.csv", content: text, existingWords: existingList });
  }

  const existing = new Set<string>();
  for (const key of existingKeys) {
    const normalized = normalizeVocabWord(key);
    if (normalized) existing.add(normalized);
  }
  const seen = new Set<string>();
  const rows: VocabRow[] = [];
  const accepted: VocabEntry[] = [];
  let truncated = false;

  const rawLines = text.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i += 1) {
    const parsed = parseLooseVocabLine(rawLines[i], i + 1);
    if (!parsed) continue;
    if (rows.length >= VOCAB_IMPORT_LIMIT) {
      truncated = true;
      break;
    }
    const word = trimEdgePunctuation(parsed.word.replace(/\s+/g, " "));
    const key = normalizeVocabWord(word);
    if (!key) {
      rows.push({
        word: "",
        meaning: parsed.meaning,
        phonetic: parsed.phonetic,
        example: "",
        tags: [],
        source: parsed.source,
        status: "invalid",
        detail: "缺单词",
      });
      continue;
    }
    if (word.length > VOCAB_MAX_WORD_CHARS) {
      rows.push({
        word: word.slice(0, VOCAB_MAX_WORD_CHARS),
        meaning: parsed.meaning.slice(0, MAX_MEANING_CHARS),
        phonetic: parsed.phonetic,
        example: "",
        tags: [],
        source: parsed.source,
        status: "invalid",
        detail: "单词过长（超过 64 字符）",
      });
      continue;
    }
    if (existing.has(key) || seen.has(key)) {
      rows.push({
        word,
        meaning: parsed.meaning.slice(0, MAX_MEANING_CHARS),
        phonetic: parsed.phonetic,
        example: "",
        tags: [],
        source: parsed.source,
        status: "duplicate",
        detail: existing.has(key) ? "单词本里已有" : "粘贴内容里重复",
      });
      continue;
    }
    seen.add(key);
    const entry: VocabEntry = {
      word,
      meaning: parsed.meaning.slice(0, MAX_MEANING_CHARS),
      phonetic: parsed.phonetic,
      example: "",
      tags: [],
      source: parsed.source,
    };
    accepted.push(entry);
    rows.push({ ...entry, status: "new", detail: "" });
  }

  return {
    format: "lines",
    rows,
    accepted,
    newCount: rows.filter((row) => row.status === "new").length,
    duplicateCount: rows.filter((row) => row.status === "duplicate").length,
    invalidCount: rows.filter((row) => row.status === "invalid").length,
    total: rows.length,
    truncated,
  };
}

// ---------------------------------------------------------------------------
// 从用户提供的英文文章自动提取生词 + 原文语境例句（零内置版权词库，MIT 合规）
// ---------------------------------------------------------------------------

const ARTICLE_STOP_WORDS = new Set([
  "about", "above", "across", "after", "again", "against", "almost", "along", "already",
  "also", "although", "always", "among", "another", "around", "because", "been", "before",
  "being", "below", "between", "both", "cannot", "could", "does", "doing", "done", "down",
  "during", "each", "either", "even", "ever", "every", "first", "from", "further", "good",
  "great", "have", "having", "here", "herself", "himself", "however", "into", "itself",
  "just", "know", "last", "like", "little", "long", "made", "make", "many", "might", "more",
  "most", "much", "must", "neither", "never", "next", "often", "once", "only", "onto",
  "other", "others", "ours", "ourselves", "over", "people", "quite", "rather", "really",
  "same", "second", "shall", "should", "since", "some", "still", "such", "than", "that",
  "their", "theirs", "them", "themselves", "then", "there", "therefore", "these", "they",
  "thing", "things", "think", "third", "this", "those", "though", "through", "time",
  "under", "unless", "until", "upon", "very", "want", "well", "were", "what", "when",
  "where", "whether", "which", "while", "will", "with", "within", "without", "work",
  "would", "year", "years", "your", "yours", "yourself",
]);

export interface ArticleVocabCandidate {
  word: string;
  count: number;
  example: string;
  alreadyExists: boolean;
}

export interface ArticleVocabExtraction {
  candidates: ArticleVocabCandidate[];
  existingCount: number;
  totalWords: number;
  truncated: boolean;
}

export function extractArticleVocab(
  articleText: string,
  existingKeys: Iterable<string> = [],
  options: { minLength?: number; limit?: number } = {},
): ArticleVocabExtraction {
  const raw = String(articleText ?? "").replace(/\r\n?/g, "\n").trim();
  if (!raw) {
    return { candidates: [], existingCount: 0, totalWords: 0, truncated: false };
  }
  const minLength = Math.max(2, Math.floor(options.minLength ?? 4));
  const limit = Math.max(1, Math.min(VOCAB_IMPORT_LIMIT, Math.floor(options.limit ?? 150)));
  const existing = new Set<string>();
  for (const key of existingKeys) {
    const normalized = normalizeVocabWord(key);
    if (normalized) existing.add(normalized);
  }

  // 按段落与句末标点切分句子，保留每句原貌作为生词的语境例句。
  const sentences = raw
    .split(/\n+/)
    .flatMap((para) => para.match(/[^.!?。！？]+[.!?。！？]?/g) ?? [para])
    .map((sentence) => sentence.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const byKey = new Map<string, ArticleVocabCandidate>();
  let totalWords = 0;

  for (const sentence of sentences) {
    const tokens = sentence.match(/\b[A-Za-z][A-Za-z-]{1,62}[A-Za-z]\b/g) ?? [];
    for (const token of tokens) {
      totalWords += 1;
      const lower = token.toLowerCase();
      if (lower.length < minLength || ARTICLE_STOP_WORDS.has(lower)) continue;
      if (lower.includes("--")) continue;
      const found = byKey.get(lower);
      if (found) {
        found.count += 1;
      } else {
        byKey.set(lower, {
          word: lower,
          count: 1,
          example: sentence.length > 280 ? `${sentence.slice(0, 279).trimEnd()}…` : sentence,
          alreadyExists: existing.has(lower),
        });
      }
    }
  }

  const all = Array.from(byKey.values());
  const existingCount = all.filter((item) => item.alreadyExists).length;
  const fresh = all.filter((item) => !item.alreadyExists);
  const truncated = fresh.length > limit;
  return {
    candidates: fresh.slice(0, limit),
    existingCount,
    totalWords,
    truncated,
  };
}

export function articleCandidateToEntry(
  candidate: ArticleVocabCandidate,
  extraTags: readonly string[] = ["文章生词"],
): VocabEntry {
  return {
    word: candidate.word,
    meaning: "待补充释义",
    phonetic: "",
    example: candidate.example,
    tags: extraTags.map((tag) => tag.trim()).filter(Boolean),
    source: "文章提词",
  };
}

export interface VocabFlashcardDraft {
  courseId: string;
  frontMd: string;
  backMd: string;
  sourceType: "manual";
  tags: string[];
}

/** 正面第一行固定是单词（音标第二行），这样导入后能被 vocabKeyFromFront 正确判重。 */
export function vocabFrontMarkdown(entry: VocabEntry): string {
  const word = String(entry.word ?? "").trim();
  const phonetic = String(entry.phonetic ?? "").trim();
  return phonetic ? `${word}\n${phonetic}` : word;
}

export function vocabBackMarkdown(entry: VocabEntry): string {
  const parts: string[] = [];
  const meaning = String(entry.meaning ?? "").trim();
  const example = String(entry.example ?? "").trim();
  if (meaning) parts.push(meaning);
  if (example) parts.push(`> ${example.replace(/\n+/g, "\n> ")}`);
  return parts.join("\n\n");
}

export function vocabDraft(
  entry: VocabEntry,
  courseId: string,
  bookTag?: string | null,
): VocabFlashcardDraft {
  const extraTag = String(bookTag ?? "").trim();
  const tags = [
    VOCAB_TAG,
    ...(extraTag ? [extraTag] : []),
    ...entry.tags.map((tag) => tag.trim()).filter(Boolean),
  ];
  return {
    courseId,
    frontMd: vocabFrontMarkdown(entry),
    backMd: vocabBackMarkdown(entry),
    sourceType: "manual",
    tags: Array.from(new Set(tags)).slice(0, MAX_TAGS),
  };
}
