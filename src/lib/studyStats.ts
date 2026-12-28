import type { Course, Flashcard } from "./api";

export interface WeakCourse {
  courseId: string;
  name: string;
  /** Reviewed cards (reps > 0 or difficulty > 0) in this course. */
  reviewedCount: number;
  avgDifficulty: number;
  overdueCount: number;
  avgLapses: number;
  /** Higher = weaker. Difficulty dominates; overdue days and lapses nudge it. */
  score: number;
}

/** Nearest upcoming exam among courses that are still being studied. */
export interface ExamPlan {
  courseId: string;
  name: string;
  examDate: string;
  /** Whole local days until the exam; 0 = today. */
  daysLeft: number;
}

export interface StudyStats {
  totalCards: number;
  /** Cards due right now (new cards with no due date count as due). */
  dueNow: number;
  /** Distinct cards whose latest review happened today (local time). */
  reviewedToday: number;
  /** Consecutive days with at least one review, ending today or yesterday. */
  streakDays: number;
  weakestCourse: WeakCourse | null;
  /** Student-set cards per day (default 30). */
  dailyGoal: number;
  /**
   * Today's total plan = min(dailyGoal, dueNow + reviewedToday): cards still due
   * plus cards already reviewed today, so finishing part of the backlog does
   * not shrink the plan and show a premature 100%.
   */
  todayPlan: number;
  /** Cards still needed today to finish the plan. */
  todayRemaining: number;
  /** 0-100 progress of today's plan (reviewedToday / todayPlan). */
  todayProgress: number;
  /** Days needed to clear the current due backlog at the daily goal (0 = nothing due). */
  daysToClear: number;
  /** Nearest exam among courses that are not archived and have an exam date. */
  nextExam: ExamPlan | null;
  /** False when the exam arrives before the backlog can be cleared at the daily goal. */
  onTrack: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export const DAILY_GOAL_STORAGE_KEY = "noteforge:daily-goal";
export const DEFAULT_DAILY_GOAL = 30;
export const MIN_DAILY_GOAL = 5;
export const MAX_DAILY_GOAL = 200;

/** Keeps a daily goal inside a sane range; non-numeric input falls back to the default. */
export function clampDailyGoal(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DAILY_GOAL;
  return Math.min(MAX_DAILY_GOAL, Math.max(MIN_DAILY_GOAL, Math.round(value)));
}

/** Reads the student's daily goal from localStorage; falls back to the default. */
export function readDailyGoal(): number {
  try {
    const raw = window.localStorage.getItem(DAILY_GOAL_STORAGE_KEY);
    if (!raw) return DEFAULT_DAILY_GOAL;
    return clampDailyGoal(Number(raw));
  } catch {
    // Restricted webview: keep the default.
    return DEFAULT_DAILY_GOAL;
  }
}

/** Persists the daily goal; localStorage failures are ignored (in-memory state still works). */
export function saveDailyGoal(goal: number): void {
  try {
    window.localStorage.setItem(DAILY_GOAL_STORAGE_KEY, String(clampDailyGoal(goal)));
  } catch {
    // localStorage may be unavailable in restricted webviews.
  }
}

/** Local calendar day key, e.g. 2026-12-23. */
export function dayKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftLocalDay(base: Date, delta: number): Date {
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  next.setDate(next.getDate() + delta);
  return next;
}

/** Local calendar date as a day number, so DST never skews the diff. */
function localDayNumber(date: Date): number {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
}

/** Whole local days until an exam date (YYYY-MM-DD); null when the date is missing or invalid. */
export function examDaysLeft(examDate: string | null, now: Date = new Date()): number | null {
  if (!examDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(examDate.slice(0, 10));
  if (!match) return null;
  const examDay = Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS);
  if (!Number.isFinite(examDay)) return null;
  return examDay - localDayNumber(now);
}

export function isDueNow(card: Flashcard, nowMs: number): boolean {
  if (!card.due) return true;
  const time = new Date(card.due).getTime();
  return Number.isNaN(time) || time <= nowMs;
}

function streakFromDays(days: Set<string>, now: Date): number {
  if (days.size === 0) return 0;
  let cursor: Date;
  if (days.has(dayKey(now))) {
    cursor = now;
  } else if (days.has(dayKey(shiftLocalDay(now, -1)))) {
    // Nothing reviewed yet today: yesterday's streak is still alive until midnight.
    cursor = shiftLocalDay(now, -1);
  } else {
    return 0;
  }
  let streak = 0;
  while (days.has(dayKey(cursor)) && streak <= days.size) {
    streak += 1;
    cursor = shiftLocalDay(cursor, -1);
  }
  return streak;
}

/**
 * Pure aggregation over the FSRS fields already stored on flashcards.
 *
 * `reviewDays` comes from `list_review_days` (distinct local days with an
 * active review log). When it is `null` (older backend / IPC failure) the
 * streak falls back to the local dates of each card's `lastReview`, which can
 * under-count when the same cards are reviewed on consecutive days.
 *
 * `dailyGoal` is the student's cards-per-day target; it turns the raw backlog
 * (`dueNow`) into a plan: today's share, progress and days-to-clear, and is
 * compared against the nearest exam date so the strip can warn when the
 * backlog will not clear in time.
 */
export function computeStudyStats(
  cards: Flashcard[],
  courses: Course[],
  reviewDays: string[] | null,
  now: Date = new Date(),
  dailyGoal: number = DEFAULT_DAILY_GOAL,
): StudyStats {
  const nowMs = now.getTime();
  const todayKey = dayKey(now);

  const dueNow = cards.filter((card) => isDueNow(card, nowMs)).length;
  const reviewedToday = cards.filter((card) => {
    if (!card.lastReview) return false;
    const time = new Date(card.lastReview);
    return !Number.isNaN(time.getTime()) && dayKey(time) === todayKey;
  }).length;

  let streakDays: number;
  if (reviewDays) {
    streakDays = streakFromDays(new Set(reviewDays), now);
  } else {
    const derived = new Set<string>();
    for (const card of cards) {
      if (!card.lastReview) continue;
      const time = new Date(card.lastReview);
      if (!Number.isNaN(time.getTime())) derived.add(dayKey(time));
    }
    streakDays = streakFromDays(derived, now);
  }

  const courseNames = new Map(courses.map((course) => [course.id, course.name]));
  const buckets = new Map<
    string,
    { reviewed: number; difficultySum: number; overdueDaysSum: number; overdueCount: number; lapsesSum: number }
  >();
  for (const card of cards) {
    const reviewed = card.reps > 0 || card.difficulty > 0;
    if (!reviewed) continue;
    if (!courseNames.has(card.courseId)) continue;
    const bucket = buckets.get(card.courseId) ?? {
      reviewed: 0,
      difficultySum: 0,
      overdueDaysSum: 0,
      overdueCount: 0,
      lapsesSum: 0,
    };
    bucket.reviewed += 1;
    bucket.difficultySum += card.difficulty;
    bucket.lapsesSum += card.lapses;
    if (card.due) {
      const dueMs = new Date(card.due).getTime();
      if (!Number.isNaN(dueMs) && dueMs < nowMs) {
        const overdueDays = Math.min(10, (nowMs - dueMs) / DAY_MS);
        if (overdueDays > 0) {
          bucket.overdueDaysSum += overdueDays;
          bucket.overdueCount += 1;
        }
      }
    }
    buckets.set(card.courseId, bucket);
  }

  let weakestCourse: WeakCourse | null = null;
  for (const [courseId, bucket] of buckets) {
    const avgDifficulty = bucket.difficultySum / bucket.reviewed;
    const avgOverdueDays = bucket.overdueDaysSum / bucket.reviewed;
    const avgLapses = bucket.lapsesSum / bucket.reviewed;
    const score = avgDifficulty + 0.3 * avgOverdueDays + 0.4 * avgLapses;
    const candidate: WeakCourse = {
      courseId,
      name: courseNames.get(courseId) ?? "",
      reviewedCount: bucket.reviewed,
      avgDifficulty,
      overdueCount: bucket.overdueCount,
      avgLapses,
      score,
    };
    if (
      !weakestCourse ||
      candidate.score > weakestCourse.score + 1e-9 ||
      (Math.abs(candidate.score - weakestCourse.score) <= 1e-9 &&
        candidate.reviewedCount > weakestCourse.reviewedCount)
    ) {
      weakestCourse = candidate;
    }
  }

  const goal = clampDailyGoal(dailyGoal);
  const todayPlan = Math.min(goal, dueNow + reviewedToday);
  const todayRemaining = Math.max(0, todayPlan - reviewedToday);
  const todayProgress = todayPlan > 0 ? Math.min(100, Math.round((reviewedToday / todayPlan) * 100)) : 0;
  const daysToClear = dueNow === 0 ? 0 : Math.ceil(dueNow / goal);

  let nextExam: ExamPlan | null = null;
  for (const course of courses) {
    if (course.status === "archived") continue;
    const daysLeft = examDaysLeft(course.examDate, now);
    if (daysLeft === null || daysLeft < 0) continue;
    if (!nextExam || daysLeft < nextExam.daysLeft) {
      nextExam = { courseId: course.id, name: course.name, examDate: course.examDate as string, daysLeft };
    }
  }
  // Exam day itself still counts as a usable study day, hence +1.
  const onTrack = nextExam === null || dueNow === 0 || daysToClear <= nextExam.daysLeft + 1;

  return {
    totalCards: cards.length,
    dueNow,
    reviewedToday,
    streakDays,
    weakestCourse,
    dailyGoal: goal,
    todayPlan,
    todayRemaining,
    todayProgress,
    daysToClear,
    nextExam,
    onTrack,
  };
}
