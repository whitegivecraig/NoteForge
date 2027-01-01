import { useSyncExternalStore } from "react";
import {
  POMODORO_PRESET_MINUTES,
  appendFocusSession,
  buildFocusRecord,
  focusElapsedSec,
  formatFocusDuration,
  idleFocusTimer,
  isPomodoroComplete,
  loadFocusActiveTimer,
  loadFocusSessions,
  saveFocusActiveTimer,
  saveFocusSessions,
  type FocusActiveTimer,
  type FocusSessionRecord,
  type FocusTimerMode,
} from "./focusTimer";
import { reportUserStateWrite } from "./userStateBus.ts";
import { USER_STATE_CHANGED_EVENT } from "./userStateBus.ts";

/**
 * 全局专注计时 store（模块级单例）。
 *
 * 计时状态不再挂在 HomePage 组件里：切到课程 / 单词本 / 学习 Web 时 HomePage
 * 会卸载，但计时器继续走；运行状态落盘到 localStorage，应用重启后按时间戳续走。
 * 超过番茄钟时长（哪怕当时没开首页）也会自动结算成一条专注记录。
 */

export interface FocusTimerSnapshot extends FocusActiveTimer {
  records: FocusSessionRecord[];
  notice: string | null;
  elapsedSec: number;
  nowMs: number;
}

const TICK_MS = 500;

let active: FocusActiveTimer = idleFocusTimer();
let records: FocusSessionRecord[] = [];
let notice: string | null = null;
let nowMs = Date.now();
let ticker: ReturnType<typeof setInterval> | null = null;
let snapshot: FocusTimerSnapshot;
const listeners = new Set<() => void>();

function buildSnapshot(): FocusTimerSnapshot {
  return {
    ...active,
    records,
    notice,
    elapsedSec: focusElapsedSec(active, nowMs),
    nowMs,
  };
}

function notify(): void {
  snapshot = buildSnapshot();
  for (const listener of listeners) listener();
}

function emit(): void {
  nowMs = Date.now();
  notify();
}

function persist(): void {
  saveFocusActiveTimer(active);
}

function stopTicker(): void {
  if (ticker !== null) {
    clearInterval(ticker);
    ticker = null;
  }
}

function ensureTicker(): void {
  if (active.status !== "running" || ticker !== null) return;
  ticker = setInterval(() => {
    nowMs = Date.now();
    if (isPomodoroComplete(active, nowMs)) {
      finishInternal(false);
      return;
    }
    notify();
  }, TICK_MS);
}

function finishInternal(forceSave: boolean): void {
  const endMs = Date.now();
  const rawElapsed = focusElapsedSec(active, endMs);
  const totalSec = active.mode === "pomodoro" ? active.pomodoroMinutes * 60 : Number.POSITIVE_INFINITY;
  const duration = active.mode === "pomodoro" ? Math.min(rawElapsed, totalSec) : rawElapsed;
  const mode = active.mode;
  const courseId = active.courseId || null;
  const courseLabel = active.courseName.trim();
  const courseName = courseLabel || "自由专注";

  stopTicker();
  active = { ...active, status: "idle", accumulatedSec: 0, runStartedAt: null };
  persist();
  if (duration <= 0) {
    emit();
    return;
  }
  if (duration < 60 && !forceSave) {
    notice = `本次仅 ${duration} 秒，不足 1 分钟未计入；可先点「提前保存」`;
    emit();
    return;
  }
  const record = buildFocusRecord({ mode, courseId, courseName, durationSec: duration, endedAtMs: endMs });
  records = appendFocusSession(records, record);
  saveFocusSessions(records);
  reportUserStateWrite("focus-sessions");
  notice = `已记录 ${formatFocusDuration(duration)} 专注${courseLabel ? ` · ${courseLabel}` : ""}`;
  emit();
}

export const focusTimerActions = {
  setMode(mode: FocusTimerMode): void {
    if (active.status !== "idle") return;
    active = { ...active, mode };
    notice = null;
    persist();
    emit();
  },
  setPomodoroMinutes(minutes: number): void {
    if (active.status !== "idle") return;
    if (!(POMODORO_PRESET_MINUTES as readonly number[]).includes(minutes)) return;
    active = { ...active, pomodoroMinutes: minutes };
    notice = null;
    persist();
    emit();
  },
  setCourse(courseId: string, courseName: string): void {
    if (active.status !== "idle") return;
    active = { ...active, courseId: courseId.trim(), courseName: courseName.trim() };
    persist();
    emit();
  },
  start(): void {
    if (active.status === "running") return;
    const tick = Date.now();
    nowMs = tick;
    notice = null;
    active = {
      ...active,
      status: "running",
      accumulatedSec: active.status === "paused" ? active.accumulatedSec : 0,
      runStartedAt: tick,
    };
    persist();
    ensureTicker();
    emit();
  },
  pause(): void {
    if (active.status !== "running") return;
    const tick = Date.now();
    active = {
      ...active,
      status: "paused",
      accumulatedSec: focusElapsedSec(active, tick),
      runStartedAt: null,
    };
    stopTicker();
    persist();
    emit();
  },
  finish(forceSave = false): void {
    finishInternal(forceSave);
  },
  dismissNotice(): void {
    if (notice === null) return;
    notice = null;
    emit();
  },
};

function init(): void {
  active = loadFocusActiveTimer();
  records = loadFocusSessions();
  nowMs = Date.now();
  if (active.status === "running") {
    if (isPomodoroComplete(active, nowMs)) finishInternal(false);
    else ensureTicker();
  }
  snapshot = buildSnapshot();
}

init();

// 同步拉到其它设备新增的专注记录后，重新读取 localStorage 并通知订阅组件刷新。
if (typeof window !== "undefined") {
  window.addEventListener(USER_STATE_CHANGED_EVENT, (event) => {
    const detail = (event as CustomEvent<{ ids?: string[] }>).detail;
    const ids = detail?.ids;
    if (!Array.isArray(ids) || !ids.includes("focus-sessions")) return;
    records = loadFocusSessions();
    notify();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // 重新订阅时补一帧真实时间，避免后台期间读数滞后。
  nowMs = Date.now();
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): FocusTimerSnapshot {
  return snapshot;
}

export function useFocusTimer(): FocusTimerSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}