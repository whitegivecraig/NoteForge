import type { Flashcard } from "./api";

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
