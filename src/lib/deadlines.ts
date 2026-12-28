import type { Deadline } from "./api";

/** Local calendar date key `YYYY-MM-DD` (never UTC, so "today" matches the user's clock). */
export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Parses `YYYY-MM-DD` as a local calendar date; returns null for malformed input. */
export function parseLocalDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Whole calendar days from `now`'s day to `dueDate` (negative = overdue). */
export function daysUntilDue(dueDate: string, now: Date): number | null {
  const due = parseLocalDate(dueDate);
  if (!due) return null;
  const startOfToday = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfDue = Date.UTC(due.getFullYear(), due.getMonth(), due.getDate());
  return Math.round((startOfDue - startOfToday) / 86_400_000);
}

export type DeadlineTone = "overdue" | "today" | "soon" | "normal" | "done";

export interface DeadlineBadge {
  relative: string;
  tone: DeadlineTone;
  days: number | null;
}

/** Human relative label + urgency tone for a deadline. */
export function describeDeadline(
  deadline: Pick<Deadline, "dueDate" | "done">,
  now: Date,
): DeadlineBadge {
  const days = daysUntilDue(deadline.dueDate, now);
  if (deadline.done) return { relative: "已完成", tone: "done", days };
  if (days === null) return { relative: "日期无效", tone: "normal", days: null };
  if (days < 0) return { relative: `已逾期 ${-days} 天`, tone: "overdue", days };
  if (days === 0) return { relative: "今天截止", tone: "today", days };
  if (days === 1) return { relative: "明天截止", tone: "soon", days };
  if (days <= 3) return { relative: `${days} 天后截止`, tone: "soon", days };
  return { relative: `${days} 天后`, tone: "normal", days };
}

/** Open items first (nearest due date first), completed items last. */
export function sortDeadlines<T extends Pick<Deadline, "done" | "dueDate" | "createdAt">>(
  items: T[],
): T[] {
  return [...items].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    const byDate = a.dueDate.localeCompare(b.dueDate);
    if (byDate !== 0) return byDate;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/** "12月28日" style label for a `YYYY-MM-DD` date. */
export function formatDeadlineDate(dueDate: string): string {
  const date = parseLocalDate(dueDate);
  if (!date) return dueDate;
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}
