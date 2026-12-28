import { localDateKey } from "./deadlines.ts";

/**
 * SG-08 daily review reminder (local-only, never synced).
 * In-app banner: while NoteForge is open and the clock passes the chosen time,
 * the home shows a reminder if today's plan is not finished yet. Dismissing it
 * only silences the current local day.
 */
export interface ReminderSettings {
  enabled: boolean;
  /** Local wall-clock time `HH:MM` (24h). */
  time: string;
}

export const REMINDER_STORAGE_KEY = "noteforge:reminder";
export const REMINDER_DISMISS_PREFIX = "noteforge:reminder-dismissed:";
export const DEFAULT_REMINDER: ReminderSettings = { enabled: false, time: "20:00" };

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function normalizeReminderTime(value: unknown): string {
  return typeof value === "string" && TIME_PATTERN.test(value.trim())
    ? value.trim()
    : DEFAULT_REMINDER.time;
}

export function normalizeReminderSettings(value: unknown): ReminderSettings {
  if (!value || typeof value !== "object") return { ...DEFAULT_REMINDER };
  const raw = value as { enabled?: unknown; time?: unknown };
  return {
    enabled: raw.enabled === true,
    time: normalizeReminderTime(raw.time),
  };
}

export function readReminderSettings(): ReminderSettings {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_REMINDER };
    const raw = localStorage.getItem(REMINDER_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REMINDER };
    return normalizeReminderSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_REMINDER };
  }
}

export function saveReminderSettings(settings: ReminderSettings): ReminderSettings {
  const normalized = normalizeReminderSettings(settings);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(REMINDER_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // storage unavailable: settings still apply for this session
  }
  return normalized;
}

export function reminderDismissKey(now: Date): string {
  return `${REMINDER_DISMISS_PREFIX}${localDateKey(now)}`;
}

export function isReminderDismissedForDay(now: Date): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(reminderDismissKey(now)) === "1";
  } catch {
    return false;
  }
}

export function dismissReminderForDay(now: Date): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(reminderDismissKey(now), "1");
    }
  } catch {
    // ignore quota / privacy mode errors
  }
}

function minutesOfDay(time: string): number {
  const [h, m] = normalizeReminderTime(time).split(":").map(Number);
  return h * 60 + m;
}

export type ReminderDecision =
  | { show: false; remaining: number; reason: "disabled" | "dismissed" | "early" | "done" }
  | { show: true; remaining: number; reason: "due" };

export function shouldShowReminder(args: {
  settings: ReminderSettings;
  now: Date;
  todayPlan: number;
  todayRemaining: number;
  dismissed: boolean;
}): ReminderDecision {
  const remaining = Math.max(0, Math.floor(args.todayRemaining));
  if (!args.settings.enabled) return { show: false, remaining, reason: "disabled" };
  if (args.dismissed) return { show: false, remaining, reason: "dismissed" };
  if (args.todayPlan <= 0 || remaining <= 0) {
    return { show: false, remaining, reason: "done" };
  }
  const nowMinutes = args.now.getHours() * 60 + args.now.getMinutes();
  if (nowMinutes < minutesOfDay(args.settings.time)) {
    return { show: false, remaining, reason: "early" };
  }
  return { show: true, remaining, reason: "due" };
}
