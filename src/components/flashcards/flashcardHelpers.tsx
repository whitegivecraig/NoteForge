import type { Flashcard, ReviewFlashcardInput } from "../../lib/api";

export interface RatingMeta {
  rating: ReviewFlashcardInput["rating"];
  label: string;
  className: string;
}

export const RATINGS: RatingMeta[] = [
  {
    rating: 1,
    label: "重来",
    className:
      "border-vermilion-500/30 bg-vermilion-500/[0.08] text-vermilion-600 hover:bg-vermilion-500/[0.16]",
  },
  {
    rating: 2,
    label: "困难",
    className:
      "border-amber-500/30 bg-amber-400/[0.12] text-amber-600 hover:bg-amber-400/[0.22]",
  },
  {
    rating: 3,
    label: "良好",
    className:
      "border-sky-600/20 bg-sky-500/[0.08] text-sky-700 hover:bg-sky-500/[0.16]",
  },
  {
    rating: 4,
    label: "简单",
    className:
      "border-emerald-600/20 bg-emerald-500/[0.08] text-emerald-700 hover:bg-emerald-500/[0.16]",
  },
];

export function CardSkeleton() {
  return (
    <div className="animate-pulse rounded-2xl border border-ink-900/[0.07] bg-paper-50/50 p-4">
      <div className="h-3 w-24 rounded-full bg-ink-900/10" />
      <div className="mt-3 h-4 w-2/3 rounded-full bg-ink-900/10" />
      <div className="mt-3 h-3 w-full rounded-full bg-ink-900/[0.06]" />
    </div>
  );
}

export function previewText(markdown: string, maxChars = 240): string {
  const compact = markdown.replace(/\s+/g, " ").trim();
  return compact.length > maxChars ? `${compact.slice(0, maxChars)}…` : compact;
}

export function isDue(card: Flashcard): boolean {
  if (!card.due) return true;
  const time = new Date(card.due).getTime();
  return Number.isNaN(time) || time <= Date.now();
}

/**
 * Due-state badge for the card header: overdue / today = vermilion, within 3 days
 * = amber, later = neutral. Replaces the old "待复习" chip that repeated on every
 * due card and told the student nothing about how soon it was due.
 */
export function dueBadge(card: Flashcard): { label: string; pill: string; title: string } {
  const dayMs = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const neutral = "border-ink-900/10 bg-paper-50/70 text-ink-500";
  if (!card.due) {
    return {
      label: "待首次复习",
      pill: neutral,
      title: "还没有复习记录，翻面评分后由 FSRS 安排下次到期时间",
    };
  }
  const dueMs = new Date(card.due).getTime();
  if (Number.isNaN(dueMs)) {
    return { label: "待首次复习", pill: neutral, title: "到期时间无法解析，按今天到期处理" };
  }
  const dueText = new Date(dueMs).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  if (dueMs <= now) {
    const overdueDays = Math.floor((now - dueMs) / dayMs);
    return {
      label: overdueDays >= 1 ? `已逾期 ${overdueDays} 天` : "今天到期",
      pill: "border-vermilion-500/30 bg-vermilion-500/[0.1] text-vermilion-600",
      title: `到期时间 ${dueText}`,
    };
  }
  const days = Math.ceil((dueMs - now) / dayMs);
  return {
    label: `${days} 天后到期`,
    pill:
      days <= 3
        ? "border-amber-500/30 bg-amber-400/[0.16] text-amber-600"
        : neutral,
    title: `到期时间 ${dueText}`,
  };
}

const FSRS_W = [
  0.4, 0.6, 2.4, 5.8, 4.93, 0.94, 0.86, 0.01, 1.49, 0.14, 0.94, 2.18, 0.05, 0.34, 1.26, 0.29,
  2.61,
];
const FSRS_FACTOR = 19.0 / 81.0;
const FSRS_DECAY = -0.5;
const FSRS_REQUEST_RETENTION = 0.9;
const FSRS_MAX_INTERVAL = 36500.0;

export function fsrsNextInterval(stability: number): number {
  const interval =
    (Math.max(0.1, stability) / FSRS_FACTOR) *
    (Math.pow(FSRS_REQUEST_RETENTION, 1.0 / FSRS_DECAY) - 1.0);
  return Math.min(FSRS_MAX_INTERVAL, Math.max(1, Math.round(interval)));
}

export function previewFsrsInterval(
  card: Flashcard,
  rating: 1 | 2 | 3 | 4,
  options: { shortRelearnMinutes?: number } = {},
): string {
  if (rating === 1) return "10 分钟";
  // 单词本把「模糊 / 困难」当作短时学习步：10 分钟后回到待复习，而不是排到明天。
  if (rating === 2 && options.shortRelearnMinutes && options.shortRelearnMinutes > 0) {
    return `${options.shortRelearnMinutes} 分钟`;
  }
  let days = 1;
  if (card.reps === 0 || card.state === 0 || card.stability <= 0) {
    const s0 = Math.max(0.1, FSRS_W[rating - 1]);
    days = fsrsNextInterval(s0);
  } else {
    const s = Math.max(0.1, card.stability);
    const d = Math.min(10, Math.max(1, card.difficulty));
    const lastTs = card.lastReview ? new Date(card.lastReview).getTime() : NaN;
    const elapsedDays = Number.isNaN(lastTs)
      ? 0
      : Math.max(0, (Date.now() - lastTs) / 86_400_000);
    const retrievability = Math.pow(1.0 + (FSRS_FACTOR * elapsedDays) / s, FSRS_DECAY);
    const dInit3 = Math.min(10, Math.max(1, FSRS_W[4]));
    const dPrime = d - FSRS_W[6] * (rating - 3);
    const nextD = Math.min(10, Math.max(1, FSRS_W[7] * dInit3 + (1 - FSRS_W[7]) * dPrime));
    const hardPenalty = rating === 2 ? FSRS_W[15] : 1.0;
    const easyBonus = rating === 4 ? FSRS_W[16] : 1.0;
    const nextS = Math.max(
      0.1,
      s *
        (1.0 +
          Math.exp(FSRS_W[8]) *
            (11.0 - nextD) *
            Math.pow(s, -FSRS_W[9]) *
            (Math.exp((1.0 - retrievability) * FSRS_W[10]) - 1.0) *
            hardPenalty *
            easyBonus),
    );
    days = fsrsNextInterval(nextS);
  }
  if (days < 30) return `${days} 天`;
  if (days < 365) return `${Math.round(days / 30)} 个月`;
  return `${(days / 365).toFixed(1)} 年`;
}

