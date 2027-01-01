import type { Deadline, Flashcard } from "./api";
import { daysUntilDue, describeDeadline, localDateKey } from "./deadlines.ts";
import { hasVocabTag } from "./vocab.ts";
import type { TimetableSlot } from "./timetable.ts";

/**
 * v1.3 首页学习驾驶舱：专注计时记录、周统计与今日行动流（纯函数核心）。
 * 不依赖 React / Tauri，便于 qa/pure.mjs 直接用 Node 类型擦除运行。
 */

export type FocusTimerMode = "pomodoro" | "stopwatch";

export interface FocusSessionRecord {
  id: string;
  courseId: string | null;
  courseName: string;
  mode: FocusTimerMode;
  durationSec: number;
  startedAt: string;
  endedAt: string;
}

export const FOCUS_SESSIONS_STORAGE_KEY = "noteforge:focus-sessions:v1";
export const FOCUS_SESSION_MAX_RECORDS = 500;
/** 正在进行的专注计时（番茄钟 / 正计时）落盘键：切页或重启后都能续走。 */
export const FOCUS_ACTIVE_TIMER_STORAGE_KEY = "noteforge:focus-active-timer:v1";
export const POMODORO_PRESET_MINUTES = [25, 45, 60] as const;

export type FocusTimerStatus = "idle" | "running" | "paused";

export interface FocusActiveTimer {
  mode: FocusTimerMode;
  pomodoroMinutes: number;
  courseId: string;
  courseName: string;
  status: FocusTimerStatus;
  /** 之前若干段已累计的秒数（暂停时结算）。 */
  accumulatedSec: number;
  /** 当前这一段开始运行的毫秒时间戳；仅 running 时有值。 */
  runStartedAt: number | null;
}

export interface FocusKeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function defaultFocusStore(): FocusKeyValueStore | null {
  try {
    const candidate = (globalThis as { localStorage?: FocusKeyValueStore }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

function isFocusMode(value: unknown): value is FocusTimerMode {
  return value === "pomodoro" || value === "stopwatch";
}

/** 容错解析单条本地记录；字段缺失或损坏时返回 null。 */
export function normalizeFocusSession(raw: unknown): FocusSessionRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const id = typeof item.id === "string" ? item.id.trim() : "";
  if (!id) return null;
  if (!isFocusMode(item.mode)) return null;
  const duration = Number(item.durationSec);
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const startedAt = typeof item.startedAt === "string" ? item.startedAt : "";
  const endedAt = typeof item.endedAt === "string" ? item.endedAt : "";
  if (Number.isNaN(new Date(startedAt).getTime()) || Number.isNaN(new Date(endedAt).getTime())) {
    return null;
  }
  const courseId =
    typeof item.courseId === "string" && item.courseId.trim() ? item.courseId.trim() : null;
  const courseName =
    typeof item.courseName === "string" && item.courseName.trim()
      ? item.courseName.trim()
      : "自由专注";
  return {
    id,
    courseId,
    courseName,
    mode: item.mode,
    durationSec: Math.round(duration),
    startedAt,
    endedAt,
  };
}

/** 读取本地专注记录，最多保留最近 500 条。 */
export function loadFocusSessions(
  store: FocusKeyValueStore | null = defaultFocusStore(),
): FocusSessionRecord[] {
  if (!store) return [];
  try {
    const raw = store.getItem(FOCUS_SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(normalizeFocusSession)
      .filter((record): record is FocusSessionRecord => record !== null)
      .slice(-FOCUS_SESSION_MAX_RECORDS);
  } catch {
    return [];
  }
}

/** 写入本地专注记录，自动裁剪到最近 500 条；返回实际写入的数组。 */
export function saveFocusSessions(
  records: FocusSessionRecord[],
  store: FocusKeyValueStore | null = defaultFocusStore(),
): FocusSessionRecord[] {
  const trimmed = records.slice(-FOCUS_SESSION_MAX_RECORDS);
  if (!store) return trimmed;
  try {
    store.setItem(FOCUS_SESSIONS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // localStorage 不可用时仅保留内存态
  }
  return trimmed;
}

/** 追加一条专注记录并裁剪上限（不落盘）。 */
export function appendFocusSession(
  records: FocusSessionRecord[],
  record: FocusSessionRecord,
): FocusSessionRecord[] {
  return [...records, record].slice(-FOCUS_SESSION_MAX_RECORDS);
}

/** 未开始任何专注时的干净计时器状态。 */
export function idleFocusTimer(): FocusActiveTimer {
  return {
    mode: "pomodoro",
    pomodoroMinutes: 25,
    courseId: "",
    courseName: "",
    status: "idle",
    accumulatedSec: 0,
    runStartedAt: null,
  };
}

/** 容错解析正在进行的计时器；非法输入返回 null。 */
export function normalizeFocusActiveTimer(raw: unknown): FocusActiveTimer | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const mode: FocusTimerMode = isFocusMode(item.mode) ? item.mode : "pomodoro";
  const minutesRaw = Number(item.pomodoroMinutes);
  const pomodoroMinutes = (POMODORO_PRESET_MINUTES as readonly number[]).includes(minutesRaw)
    ? minutesRaw
    : 25;
  const courseId = typeof item.courseId === "string" ? item.courseId : "";
  const courseName = typeof item.courseName === "string" ? item.courseName : "";
  const status: FocusTimerStatus =
    item.status === "running" || item.status === "paused" ? item.status : "idle";
  if (status === "idle") {
    return { mode, pomodoroMinutes, courseId, courseName, status: "idle", accumulatedSec: 0, runStartedAt: null };
  }
  const accRaw = Number(item.accumulatedSec);
  const accumulatedSec = Number.isFinite(accRaw) ? Math.max(0, Math.round(accRaw)) : 0;
  const runRaw = Number(item.runStartedAt);
  const runStartedAt =
    status === "running" && Number.isFinite(runRaw) && runRaw > 0 ? runRaw : null;
  return {
    mode,
    pomodoroMinutes,
    courseId,
    courseName,
    status: status === "running" && runStartedAt === null ? "paused" : status,
    accumulatedSec,
    runStartedAt,
  };
}

/** 读取正在进行的计时器；没有或已损坏时回退到干净 idle 状态。 */
export function loadFocusActiveTimer(
  store: FocusKeyValueStore | null = defaultFocusStore(),
): FocusActiveTimer {
  if (!store) return idleFocusTimer();
  try {
    const raw = store.getItem(FOCUS_ACTIVE_TIMER_STORAGE_KEY);
    if (!raw) return idleFocusTimer();
    return normalizeFocusActiveTimer(JSON.parse(raw)) ?? idleFocusTimer();
  } catch {
    return idleFocusTimer();
  }
}

/** 写入（或清除）正在进行的计时器状态。 */
export function saveFocusActiveTimer(
  state: FocusActiveTimer,
  store: FocusKeyValueStore | null = defaultFocusStore(),
): void {
  if (!store) return;
  try {
    if (state.status === "idle") store.removeItem?.(FOCUS_ACTIVE_TIMER_STORAGE_KEY);
    else store.setItem(FOCUS_ACTIVE_TIMER_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // localStorage 不可用时仅保留内存态
  }
}

/** 当前已专注秒数：运行中按真实时间差累加，暂停 / idle 直接返回已累计值。 */
export function focusElapsedSec(
  state: Pick<FocusActiveTimer, "status" | "accumulatedSec" | "runStartedAt">,
  nowMs: number = Date.now(),
): number {
  if (state.status === "running" && state.runStartedAt !== null && Number.isFinite(nowMs)) {
    return state.accumulatedSec + Math.max(0, Math.floor((nowMs - state.runStartedAt) / 1000));
  }
  return state.accumulatedSec;
}

/** 番茄钟剩余秒数（正计时模式返回已累计秒数）。 */
export function focusRemainingSec(state: FocusActiveTimer, nowMs: number = Date.now()): number {
  if (state.mode !== "pomodoro") return focusElapsedSec(state, nowMs);
  return Math.max(0, state.pomodoroMinutes * 60 - focusElapsedSec(state, nowMs));
}

/** 番茄钟是否已到点（只有运行中的番茄钟才会到点）。 */
export function isPomodoroComplete(state: FocusActiveTimer, nowMs: number = Date.now()): boolean {
  return (
    state.status === "running" &&
    state.mode === "pomodoro" &&
    focusElapsedSec(state, nowMs) >= state.pomodoroMinutes * 60
  );
}

/** 结束时生成一条专注记录（startedAt 由结束时间倒推时长）。 */
export function buildFocusRecord(input: {
  mode: FocusTimerMode;
  courseId: string | null;
  courseName: string;
  durationSec: number;
  endedAtMs: number;
}): FocusSessionRecord {
  const endedAtMs = input.endedAtMs;
  return {
    id: `focus-${endedAtMs}-${Math.random().toString(36).slice(2, 7)}`,
    courseId: input.courseId,
    courseName: input.courseName.trim() || "自由专注",
    mode: input.mode,
    durationSec: Math.max(0, Math.round(input.durationSec)),
    startedAt: new Date(endedAtMs - Math.round(input.durationSec) * 1000).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
  };
}

export interface FocusCourseRanking {
  courseId: string | null;
  courseName: string;
  durationSec: number;
  minutes: number;
}

export interface FocusSummary {
  /** 今日专注秒数 / 分钟数（向下取整）。 */
  todaySec: number;
  todayMinutes: number;
  /** 本周（周一起）专注秒数 / 分钟数。 */
  weekSec: number;
  weekMinutes: number;
  /** 连续专注天数（今天尚未专注时保留昨天的连续记录）。 */
  streakDays: number;
  /** 本周按课程汇总的投入时长排行（降序）。 */
  courses: FocusCourseRanking[];
}

function toDate(now: Date | number): Date {
  const date = now instanceof Date ? now : new Date(now);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function shiftLocalDay(date: Date, delta: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
}

/**
 * 汇总专注记录：今日 / 本周分钟数、连续专注天数、本周按课程排行。
 * 记录按 endedAt 归属自然日；无效或 0 秒记录不计入。
 */
export function computeFocusSummary(
  records: readonly FocusSessionRecord[],
  now: Date | number = new Date(),
): FocusSummary {
  const nowDate = toDate(now);
  const todayKey = localDateKey(nowDate);
  const dayIndex = (nowDate.getDay() + 6) % 7; // 周一 = 0
  const weekStart = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate() - dayIndex,
  ).getTime();
  const weekEnd = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate() - dayIndex + 7,
  ).getTime();

  let todaySec = 0;
  let weekSec = 0;
  const dayTotals = new Map<string, number>();
  const courseMap = new Map<string, FocusCourseRanking>();

  for (const record of records) {
    const ended = new Date(record.endedAt);
    if (Number.isNaN(ended.getTime())) continue;
    const sec = Math.max(0, Math.round(Number(record.durationSec)));
    if (!Number.isFinite(sec) || sec <= 0) continue;
    const dayKey = localDateKey(ended);
    dayTotals.set(dayKey, (dayTotals.get(dayKey) ?? 0) + sec);
    if (dayKey === todayKey) todaySec += sec;
    const endedMs = ended.getTime();
    if (endedMs >= weekStart && endedMs < weekEnd) {
      weekSec += sec;
      const courseName = record.courseName?.trim() || "自由专注";
      const key = record.courseId ?? `name:${courseName}`;
      const existing = courseMap.get(key);
      if (existing) {
        existing.durationSec += sec;
        existing.minutes = Math.floor(existing.durationSec / 60);
        if (existing.courseName === "自由专注" && courseName !== "自由专注") {
          existing.courseName = courseName;
        }
      } else {
        courseMap.set(key, {
          courseId: record.courseId,
          courseName,
          durationSec: sec,
          minutes: Math.floor(sec / 60),
        });
      }
    }
  }

  // 连续专注天数：今天有记录从今天起算，否则从昨天起算（今天还没开始不算断签）。
  let cursor = startOfLocalDay(nowDate);
  if (!dayTotals.has(localDateKey(cursor))) {
    cursor = shiftLocalDay(cursor, -1);
  }
  let streakDays = 0;
  while (dayTotals.has(localDateKey(cursor)) && streakDays <= dayTotals.size) {
    streakDays += 1;
    cursor = shiftLocalDay(cursor, -1);
  }

  const courses = [...courseMap.values()].sort((a, b) => {
    if (b.durationSec !== a.durationSec) return b.durationSec - a.durationSec;
    return a.courseName.localeCompare(b.courseName, "zh-CN");
  });

  return {
    todaySec,
    todayMinutes: Math.floor(todaySec / 60),
    weekSec,
    weekMinutes: Math.floor(weekSec / 60),
    streakDays,
    courses,
  };
}

/** 计时器读数：MM:SS（分钟可超过 99，例如 60:00）。 */
export function formatFocusClock(seconds: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** 时长中文紧凑展示：`1h 30m` / `25m`。 */
export function formatFocusDuration(seconds: number): string {
  const totalMin = Math.floor(
    Math.max(0, Number.isFinite(seconds) ? seconds : 0) / 60,
  );
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export type TodayActionKind = "class" | "deadline" | "review";
export type TodayActionTone = "urgent" | "soon" | "class" | "normal";

export interface TodayActionSlot {
  slot: TimetableSlot;
  startTime: string;
  endTime: string;
  status: "ongoing" | "upcoming" | "later" | "done";
}

export interface TodayActionItem {
  id: string;
  kind: TodayActionKind;
  title: string;
  subtitle: string;
  actionLabel: string;
  /** 数值越小越靠前。 */
  priority: number;
  tone: TodayActionTone;
  courseId: string | null;
  courseName: string;
  deadlineId?: string;
  slotId?: string;
}

export interface BuildTodayActionItemsInput {
  todaySlots: readonly TodayActionSlot[];
  deadlines: readonly Deadline[];
  flashcards: readonly Flashcard[];
  now?: Date | number;
}

const ACTION_PRIORITY = {
  overdueDeadline: 0,
  todayDeadline: 10,
  ongoingClass: 20,
  dueReview: 30,
  upcomingClass: 40,
  soonDeadline: 50,
} as const;

/**
 * 合并「今日剩余课程」「3 天内截止的 DDL」「今日到期学科闪卡」，
 * 生成按优先级排序的今日行动流（UI 默认展示前 5 条 + 展开）。
 * 单词本卡片不计入：它有独立的「单词书 · 每日背词」入口与队列。
 */
export function buildTodayActionItems({
  todaySlots,
  deadlines,
  flashcards,
  now = new Date(),
}: BuildTodayActionItemsInput): TodayActionItem[] {
  const nowDate = toDate(now);
  const items: TodayActionItem[] = [];

  for (const row of todaySlots) {
    if (row.status === "done") continue;
    const { slot } = row;
    const ongoing = row.status === "ongoing";
    const timeLabel =
      row.startTime && row.endTime ? `${row.startTime} - ${row.endTime}` : "时间待定";
    items.push({
      id: `class:${slot.id}`,
      kind: "class",
      title: `${ongoing ? "正在上课" : "下节课"}：${slot.courseName}`,
      subtitle: `${timeLabel}${slot.location ? ` · ${slot.location}` : ""}`,
      actionLabel: "去上课",
      priority: ongoing ? ACTION_PRIORITY.ongoingClass : ACTION_PRIORITY.upcomingClass,
      tone: "class",
      courseId: slot.courseId ?? null,
      courseName: slot.courseName,
      slotId: slot.id,
    });
  }

  const openDeadlines = deadlines
    .filter((deadline) => !deadline.done)
    .map((deadline) => ({ deadline, days: daysUntilDue(deadline.dueDate, nowDate) }))
    .filter(
      (entry): entry is { deadline: Deadline; days: number } =>
        entry.days !== null && entry.days <= 3,
    )
    .sort((a, b) => a.days - b.days || a.deadline.createdAt.localeCompare(b.deadline.createdAt));

  for (const { deadline, days } of openDeadlines) {
    const badge = describeDeadline(deadline, nowDate);
    items.push({
      id: `deadline:${deadline.id}`,
      kind: "deadline",
      title: `DDL：${deadline.title}`,
      subtitle: `${badge.relative} · ${deadline.dueDate}`,
      actionLabel: "去处理 DDL",
      priority:
        days < 0
          ? ACTION_PRIORITY.overdueDeadline
          : days === 0
            ? ACTION_PRIORITY.todayDeadline
            : ACTION_PRIORITY.soonDeadline,
      tone: days < 0 ? "urgent" : days === 0 ? "soon" : "normal",
      courseId: deadline.courseId,
      courseName: "",
      deadlineId: deadline.id,
    });
  }

  const endOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
    23,
    59,
    59,
    999,
  ).getTime();
  // 单词本卡片不计入「今日到期闪卡」：这里点「去复习」进的是课程工作区的学科闪卡队列，
  // 单词本走自己的「单词书 · 每日背词」入口，把单词算进来只会点进去看不到这些词。
  const dueCount = flashcards.filter((card) => {
    if (hasVocabTag(card.tags)) return false;
    if (!card.due) return true;
    const dueMs = new Date(card.due).getTime();
    return Number.isNaN(dueMs) || dueMs <= endOfToday;
  }).length;
  if (dueCount > 0) {
    items.push({
      id: "review:due",
      kind: "review",
      title: `复习 ${dueCount} 张到期卡片`,
      subtitle: "今日到期闪卡，趁热打铁",
      actionLabel: "去复习",
      priority: ACTION_PRIORITY.dueReview,
      tone: "normal",
      courseId: null,
      courseName: "",
    });
  }

  // Array.prototype.sort 在现代引擎中稳定：同优先级保持课程时间 / DDL 截止顺序。
  return items.sort((a, b) => a.priority - b.priority);
}
