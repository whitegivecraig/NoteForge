import type { Flashcard, Note } from "./api";
import { clampDraftBack, draftFlashcardFromNote } from "./flashcardDrafts.ts";

/**
 * 错题卡联动纯函数：当原笔记 / 错题解法被勘误更新后，找出关联闪卡并生成
 * 「仅替换内容、保留全部 FSRS 复习进度」的确认草稿。
 */

export interface LinkedCardSyncDraft {
  cardId: string;
  checked: boolean;
  oldFrontMd: string;
  oldBackMd: string;
  frontMd: string;
  backMd: string;
  /** 本次建议草稿相对原卡片是否有变化。 */
  changed: boolean;
  /** 该卡当前的 FSRS 进度摘要（供弹窗明确告知用户进度不会被清空）。 */
  progressLabel: string;
}

/** 找出所有关联到指定笔记的闪卡。 */
export function findLinkedFlashcards(noteId: string, flashcards: Flashcard[]): Flashcard[] {
  if (!noteId) return [];
  return flashcards.filter((card) => card.noteId === noteId);
}

/** 判断笔记标题或正文是否发生实质性改动（忽略首尾空白与换行符差异）。 */
export function hasNoteContentChanged(
  prev: Pick<Note, "title" | "contentMd"> | null | undefined,
  next: Pick<Note, "title" | "contentMd">,
): boolean {
  if (!prev) return false;
  const norm = (value: string) => value.replace(/\r\n?/g, "\n").trim();
  return norm(prev.title) !== norm(next.title) || norm(prev.contentMd) !== norm(next.contentMd);
}

/** 格式化单张闪卡当前的 FSRS 复习进度，用于向用户确认「这些进度会被保留」。 */
export function describeCardProgress(
  card: Pick<Flashcard, "state" | "reps" | "lapses" | "stability">,
): string {
  if (!card.reps && card.state === 0) {
    return "新卡 · 尚未复习";
  }
  const parts = [`已复习 ${card.reps} 次`];
  if (card.lapses > 0) {
    parts.push(`遗忘 ${card.lapses} 次`);
  }
  if (card.stability > 0) {
    const days = card.stability >= 10 ? Math.round(card.stability) : Math.round(card.stability * 10) / 10;
    parts.push(`稳定性 ${days} 天`);
  }
  return parts.join(" · ");
}

/**
 * 为受影响的关联闪卡生成替换草稿。
 * - 默认保留用户原来的 `frontMd`（避免覆盖手写的提问），仅在原正面为空时回填笔记标题；
 * - 背面使用最新勘误后的清洗正文（复用 `draftFlashcardFromNote` + `clampDraftBack`）；
 * - 若新旧背面相同，默认不勾选，仍允许用户在弹窗里手动勾选编辑。
 */
export function buildLinkedCardSyncDrafts(
  note: Pick<Note, "title" | "contentMd">,
  linkedCards: Flashcard[],
): LinkedCardSyncDraft[] {
  const suggestion = draftFlashcardFromNote(note);
  const nextBack = clampDraftBack(suggestion.backMd);
  const norm = (value: string) => value.replace(/\r\n?/g, "\n").trim();

  return linkedCards.map((card) => {
    const oldFront = card.frontMd;
    const oldBack = card.backMd;
    const frontMd = oldFront.trim() ? oldFront : suggestion.frontMd;
    const backMd = nextBack || oldBack;
    const changed = norm(frontMd) !== norm(oldFront) || norm(backMd) !== norm(oldBack);
    return {
      cardId: card.id,
      checked: changed,
      oldFrontMd: oldFront,
      oldBackMd: oldBack,
      frontMd,
      backMd,
      changed,
      progressLabel: describeCardProgress(card),
    };
  });
}
