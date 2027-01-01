import type { Flashcard, Note } from "./api";

/**
 * SG-05 mistake-note helpers. Error reasons are stored as ordinary note tags
 * prefixed with `错因：` so they persist, sync and search through the existing
 * tag pipeline with zero schema changes. The UI renders them as dedicated
 * chips and keeps them out of the plain tag list.
 */
export const MISTAKE_REASON_PREFIX = "错因：";

export const MISTAKE_REASONS = [
  "概念不清",
  "计算失误",
  "审题偏差",
  "记忆遗忘",
  "方法不会",
] as const;

/** Normalizes a mistake reason from UI / native payloads: blank or "暂不选" means no reason tag. */
export function normalizeMistakeReason(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return trimmed === "暂不选" ? "" : trimmed;
}

export type MistakeReason = (typeof MISTAKE_REASONS)[number];

export function mistakeReasonTag(reason: string): string {
  return `${MISTAKE_REASON_PREFIX}${reason}`;
}

/** Returns the reason text when `tag` is an error-reason tag, otherwise null. */
export function mistakeReasonOf(tag: string): string | null {
  const trimmed = tag.trim();
  if (!trimmed.startsWith(MISTAKE_REASON_PREFIX)) return null;
  const reason = trimmed.slice(MISTAKE_REASON_PREFIX.length).trim();
  return reason.length > 0 ? reason : null;
}

export function splitMistakeTags(tags: string[]): { reasons: string[]; other: string[] } {
  const reasons: string[] = [];
  const other: string[] = [];
  for (const tag of tags) {
    const reason = mistakeReasonOf(tag);
    if (reason) {
      if (!reasons.includes(reason)) reasons.push(reason);
    } else if (tag.trim()) {
      other.push(tag);
    }
  }
  return { reasons, other };
}

/** Adds or removes the `错因：<reason>` tag while leaving other tags untouched. */
export function toggleMistakeReason(tags: string[], reason: string): string[] {
  const tag = mistakeReasonTag(reason);
  if (tags.includes(tag)) return tags.filter((item) => item !== tag);
  return [...tags, tag];
}

export type MistakeMastery = "none" | "learning" | "mastered";

export interface MistakeMasteryInfo {
  state: MistakeMastery;
  cardCount: number;
}

/**
 * Mastery is derived from flashcards generated from the mistake note:
 * - no linked card      → "none"      (未掌握，还没有闪卡)
 * - any card not in Review (state 2) → "learning" (未掌握，复习中)
 * - every card in Review → "mastered" (已掌握)
 */
export function mistakeMastery(noteId: string, cards: Flashcard[]): MistakeMasteryInfo {
  const linked = cards.filter((card) => card.noteId === noteId);
  if (linked.length === 0) return { state: "none", cardCount: 0 };
  const allGraduated = linked.every((card) => card.state === 2);
  return { state: allGraduated ? "mastered" : "learning", cardCount: linked.length };
}

export function isMistakeUnmastered(info: MistakeMasteryInfo): boolean {
  return info.state !== "mastered";
}

// ---------------------------------------------------------------------------
// v1.3 Batch 2: mistake structuring, note draft builder, filtered lists
// ---------------------------------------------------------------------------

const SOLUTION_HEADING_RE =
  /^#{1,4}\s*(?:答案解析|解析|解答|正确解法|参考答案|答案|详解|解题思路)(?:\s|[:：]|$)/;
const BRACKET_SOLUTION_RE = /^(?:【\s*(?:解析|解答|答案|正确解法)\s*】)\s*$/;
const PLAIN_SOLUTION_RE = /^(?:解析|解答|答案|正确解法)[：:]\s*/;
const HR_LINE_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const STEM_HEADING_RE = /^#{1,4}\s*(?:题干|题目|原题)\s*$/;
const IMAGE_LINE_RE = /^\s*!\[[^\]]*\]\([^)]+\)\s*$/;

function cleanStem(raw: string): string {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  while (start < lines.length && !lines[start].trim()) start += 1;
  if (start < lines.length && STEM_HEADING_RE.test(lines[start].trim())) {
    start += 1;
  }
  return lines.slice(start).join("\n").trim();
}

function isImageOnlyBlock(block: string): boolean {
  const lines = block.split("\n").filter((line) => line.trim().length > 0);
  return lines.length > 0 && lines.every((line) => IMAGE_LINE_RE.test(line));
}

function splitLegacyMistakeBody(normalized: string): { stemMd: string; solutionMd: string } {
  let body = normalized;
  const lines = body.split("\n");
  let start = 0;
  while (start < lines.length && !lines[start].trim()) start += 1;
  if (start < lines.length && STEM_HEADING_RE.test(lines[start].trim())) {
    start += 1;
    body = lines.slice(start).join("\n").trim();
  }
  if (!body) return { stemMd: normalized, solutionMd: "" };

  const blocks: string[] = [];
  let current: string[] = [];
  for (const line of body.split("\n")) {
    if (!line.trim()) {
      if (current.length > 0) {
        blocks.push(current.join("\n").trim());
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) blocks.push(current.join("\n").trim());
  if (blocks.length === 0) return { stemMd: normalized, solutionMd: "" };
  if (blocks.length === 1) return { stemMd: body, solutionMd: "" };

  // Legacy notes: first paragraph (plus immediately following screenshots) is
  // the stem; everything after it is treated as the solution/explanation.
  let stemEnd = 1;
  while (stemEnd < blocks.length && isImageOnlyBlock(blocks[stemEnd])) stemEnd += 1;
  return {
    stemMd: blocks.slice(0, stemEnd).join("\n\n").trim(),
    solutionMd: blocks.slice(stemEnd).join("\n\n").trim(),
  };
}

/**
 * Splits a mistake note into the question stem and its solution/explanation.
 * Recognises common headings (`## 解析`, `## 解答`, `## 正确解法`, `## 答案`,
 * `### 解析`, `【解析】`, `解析：…`), a standalone `---` divider, and falls back
 * to paragraph heuristics for legacy notes without an explicit marker.
 */
export function splitMistakeContent(contentMd: string): {
  stemMd: string;
  solutionMd: string;
} {
  const normalized = (contentMd ?? "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) return { stemMd: "", solutionMd: "" };
  const lines = normalized.split("\n");

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const before = lines.slice(0, i);
    const hasBefore = before.some((line) => line.trim().length > 0);
    if (SOLUTION_HEADING_RE.test(trimmed) || BRACKET_SOLUTION_RE.test(trimmed)) {
      if (!hasBefore) continue;
      return {
        stemMd: cleanStem(before.join("\n")),
        solutionMd: lines.slice(i + 1).join("\n").trim(),
      };
    }
    const plain = PLAIN_SOLUTION_RE.exec(trimmed);
    if (plain && hasBefore) {
      const rest = trimmed.slice(plain[0].length).trim();
      const afterLines = [rest, ...lines.slice(i + 1)];
      return {
        stemMd: cleanStem(before.join("\n")),
        solutionMd: afterLines.join("\n").trim(),
      };
    }
    if (
      HR_LINE_RE.test(trimmed) &&
      hasBefore &&
      lines.slice(i + 1).some((line) => line.trim().length > 0)
    ) {
      return {
        stemMd: cleanStem(before.join("\n")),
        solutionMd: lines.slice(i + 1).join("\n").trim(),
      };
    }
  }

  return splitLegacyMistakeBody(normalized);
}

function deriveMistakeTitle(stem: string): string {
  const lines = stem.replace(/\r\n?/g, "\n").split("\n");
  for (const raw of lines) {
    let line = raw.trim();
    if (!line) continue;
    if (IMAGE_LINE_RE.test(line)) continue;
    if (/^来源[:：]/.test(line)) continue;
    if (/^>\s*图内文字（OCR）/.test(line)) continue;
    line = line
      .replace(/^#{1,6}\s*/, "")
      .replace(/^>\s*/, "")
      .replace(/^[-*]\s+/, "")
      .replace(/\*\*([^*]+)\*\*/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .trim();
    if (!line) continue;
    return line.length > 36 ? `${line.slice(0, 36)}…` : line;
  }
  return "";
}

export interface MistakeNoteDraftInput {
  title?: string;
  stemMd: string;
  solutionMd?: string;
  /** `doc:<id>#<page>` or already wrapped `[[doc:<id>#<page>]]`. */
  docLink?: string;
  reason?: string;
  extraTags?: string[];
}

export interface MistakeNoteDraft {
  title: string;
  contentMd: string;
  tags: string[];
  noteType: "mistake";
}

/** Builds a structured mistake note (## 题干 / ## 解析 / optional source link + 错因 tag). */
export function buildMistakeNoteDraft(input: MistakeNoteDraftInput): MistakeNoteDraft {
  const stem = (input.stemMd ?? "").trim();
  const solution = (input.solutionMd ?? "").trim();
  const reason = normalizeMistakeReason(input.reason);
  const rawLink = (input.docLink ?? "").trim();
  const docLink = rawLink
    ? rawLink.startsWith("[[")
      ? rawLink
      : `[[${rawLink}]]`
    : "";
  const title = (input.title ?? "").trim() || deriveMistakeTitle(stem) || "错题整理";

  const sections: string[] = ["## 题干", stem];
  if (docLink) sections.push(`来源：${docLink}`);
  sections.push("## 解析");
  if (solution) sections.push(solution);
  const contentMd = sections
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const tags: string[] = [];
  for (const rawTag of input.extraTags ?? []) {
    const tag = rawTag.trim();
    if (!tag) continue;
    if (reason && mistakeReasonOf(tag)) continue;
    if (!tags.includes(tag)) tags.push(tag);
  }
  if (reason) {
    const reasonTag = mistakeReasonTag(reason);
    if (!tags.includes(reasonTag)) tags.push(reasonTag);
  }

  return { title, contentMd, tags, noteType: "mistake" };
}

export interface MistakeNoteFilter {
  courseId?: string | null;
  reason?: string | null;
  mastery?: "all" | "unmastered" | "none" | "learning" | "mastered";
}

const MASTERY_ORDER: Record<MistakeMastery, number> = {
  none: 0,
  learning: 1,
  mastered: 2,
};

/** Filters mistake notes by course / error reason / mastery, unmastered first. */
export function filterMistakeNotes(
  notes: Note[],
  cards: Flashcard[],
  filter: MistakeNoteFilter = {},
): Note[] {
  const courseId = filter.courseId ?? null;
  const rawReason = (filter.reason ?? "").trim();
  const reason = rawReason ? (mistakeReasonOf(rawReason) ?? rawReason) : null;
  const masteryFilter = filter.mastery ?? "all";

  const rows: Array<{ note: Note; state: MistakeMastery }> = [];
  for (const note of notes) {
    if (note.noteType !== "mistake") continue;
    if (courseId && note.courseId !== courseId) continue;
    if (reason && !splitMistakeTags(note.tags).reasons.includes(reason)) continue;
    const { state } = mistakeMastery(note.id, cards);
    if (masteryFilter === "unmastered" && state === "mastered") continue;
    if (
      masteryFilter !== "all" &&
      masteryFilter !== "unmastered" &&
      state !== masteryFilter
    ) {
      continue;
    }
    rows.push({ note, state });
  }

  rows.sort((a, b) => {
    const rankDiff = MASTERY_ORDER[a.state] - MASTERY_ORDER[b.state];
    if (rankDiff !== 0) return rankDiff;
    const at = Date.parse(a.note.updatedAt || "") || 0;
    const bt = Date.parse(b.note.updatedAt || "") || 0;
    return bt - at;
  });

  return rows.map((row) => row.note);
}
