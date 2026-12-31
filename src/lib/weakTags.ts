/**
 * 闪卡「薄弱标签 Top N」聚合（NF-033）。
 *
 * 评审结论：闪卡页只有到期张数，看不出「哪一块知识最不牢」。这里按标签把卡片
 * 聚成一组，用 FSRS 的 difficulty（越高越难）、逾期天数、lapse 次数算一个弱项分，
 * 排序后取前 N 个标签给界面做 chip —— 纯函数，输入只用卡片本身，不碰数据库。
 */
import { hasVocabTag } from "./vocab.ts";

export const WEAK_TAG_LIMIT = 3;
/** difficulty 缺省时按 FSRS 初始值处理，避免新卡被当成「最容易」。 */
const DEFAULT_DIFFICULTY = 5;
/** 逾期天数封顶，避免一张半年前的卡把整个标签的分数拉爆。 */
const OVERDUE_DAY_CAP = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface WeakTagInput {
  tags?: readonly string[] | null;
  difficulty?: number | null;
  due?: string | null;
  lapses?: number | null;
}

export interface WeakTag {
  tag: string;
  /** 该标签下的卡片数。 */
  cardCount: number;
  /** 其中已经逾期的卡片数。 */
  overdueCount: number;
  /** 弱项分，越大越该先补。 */
  score: number;
}

function overdueDaysOf(due: string | null | undefined, now: number): number {
  if (!due) return 0;
  const ts = Date.parse(due);
  if (Number.isNaN(ts)) return 0;
  const days = (now - ts) / DAY_MS;
  return days > 0 ? Math.min(days, OVERDUE_DAY_CAP) : 0;
}

/** 单张卡的弱项分：难度为主，逾期与遗忘次数加权。 */
export function weakCardScore(card: WeakTagInput, now: number = Date.now()): number {
  const difficulty = Number.isFinite(card.difficulty)
    ? Math.min(10, Math.max(1, Number(card.difficulty)))
    : DEFAULT_DIFFICULTY;
  const overdueDays = overdueDaysOf(card.due, now);
  const lapses = Number.isFinite(card.lapses) ? Math.max(0, Number(card.lapses)) : 0;
  return difficulty + overdueDays * 0.3 + lapses * 0.5;
}

/**
 * 按标签聚合薄弱程度，返回前 `limit` 个标签。
 * 无标签卡片 / 空标签 / 单词本标签（单词会有几万张，混进来就没意义了）不参与排序。
 */
export function rankWeakTags(
  cards: readonly WeakTagInput[],
  options: { limit?: number; now?: number } = {},
): WeakTag[] {
  const limit = Math.max(0, Math.floor(options.limit ?? WEAK_TAG_LIMIT));
  if (limit === 0) return [];
  const now = options.now ?? Date.now();
  const buckets = new Map<string, WeakTag>();
  for (const card of cards) {
    if (hasVocabTag(card.tags)) continue;
    const tags = card.tags ?? [];
    if (tags.length === 0) continue;
    const score = weakCardScore(card, now);
    const overdue = overdueDaysOf(card.due, now) > 0 ? 1 : 0;
    const seen = new Set<string>();
    for (const rawTag of tags) {
      const tag = (rawTag ?? "").trim();
      if (!tag || seen.has(tag)) continue;
      seen.add(tag);
      const bucket = buckets.get(tag);
      if (bucket) {
        bucket.cardCount += 1;
        bucket.overdueCount += overdue;
        bucket.score += score;
      } else {
        buckets.set(tag, { tag, cardCount: 1, overdueCount: overdue, score });
      }
    }
  }
  return [...buckets.values()]
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.overdueCount !== a.overdueCount) return b.overdueCount - a.overdueCount;
      if (b.cardCount !== a.cardCount) return b.cardCount - a.cardCount;
      return a.tag.localeCompare(b.tag);
    })
    .slice(0, limit);
}

/** 卡片是否带某个标签（供界面做 chip 过滤，大小写与空白都按原样比较）。 */
export function cardHasTag(card: { tags?: readonly string[] | null }, tag: string): boolean {
  if (!tag) return false;
  return (card.tags ?? []).some((raw) => (raw ?? "").trim() === tag);
}
