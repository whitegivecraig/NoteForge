import { api, type StudyGoalRow } from "./api";
import {
  DAILY_GOAL_STORAGE_KEY,
  clampDailyGoal,
  readDailyGoal,
  saveDailyGoal,
} from "./studyStats";
import {
  VOCAB_DAILY_GOAL_STORAGE_KEY,
  clampVocabDailyGoal,
  readVocabDailyGoal,
  saveVocabDailyGoal,
} from "./vocab";

export type StudyGoalKind = "vocab" | "flashcard";

export const VOCAB_DAILY_GOAL_ID = "vocab_daily_goal";
export const FLASHCARD_DAILY_GOAL_ID = "flashcard_daily_goal";

const STORAGE_KEY: Record<StudyGoalKind, string> = {
  vocab: VOCAB_DAILY_GOAL_STORAGE_KEY,
  flashcard: DAILY_GOAL_STORAGE_KEY,
};

const UPDATED_AT_KEY: Record<StudyGoalKind, string> = {
  vocab: "noteforge:vocab-daily-goal-updated-at",
  flashcard: "noteforge:daily-goal-updated-at",
};

const GOAL_ID: Record<StudyGoalKind, string> = {
  vocab: VOCAB_DAILY_GOAL_ID,
  flashcard: FLASHCARD_DAILY_GOAL_ID,
};

const KINDS: StudyGoalKind[] = ["vocab", "flashcard"];

export const STUDY_GOALS_CHANGED_EVENT = "nf-study-goals-changed";

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Restricted webview: keep in-memory React state as the fallback.
  }
}

function readUpdatedAt(kind: StudyGoalKind): number {
  const raw = safeGet(UPDATED_AT_KEY[kind]);
  if (!raw) return 0;
  const numeric = Number(raw);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
}

function writeUpdatedAt(kind: StudyGoalKind, value: number): void {
  safeSet(UPDATED_AT_KEY[kind], String(Math.max(0, Math.floor(value))));
}

export function readStudyGoal(kind: StudyGoalKind): number {
  return kind === "vocab" ? readVocabDailyGoal() : readDailyGoal();
}

function saveLocalStudyGoal(kind: StudyGoalKind, value: number): number {
  if (kind === "vocab") return saveVocabDailyGoal(value);
  const normalized = clampDailyGoal(value);
  saveDailyGoal(normalized);
  return normalized;
}

function clampStudyGoal(kind: StudyGoalKind, value: number): number {
  return kind === "vocab" ? clampVocabDailyGoal(value) : clampDailyGoal(value);
}

function goalRowId(kind: StudyGoalKind): string {
  return GOAL_ID[kind];
}

function notifyGoalsChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(STUDY_GOALS_CHANGED_EVENT));
  }
}

/**
 * 用户在本机修改每日目标：立即写 localStorage 缓存 + 时间戳，并异步落 SQLite
 * （触发 sync-v2 变更流，随后同步到其它设备）。旧后端 / 浏览器预览下静默忽略。
 */
export function pushStudyGoal(
  kind: StudyGoalKind,
  value: number,
  now: number = Date.now(),
): number {
  const normalized = saveLocalStudyGoal(kind, value);
  writeUpdatedAt(kind, now);
  const row: StudyGoalRow = {
    id: goalRowId(kind),
    value: normalized,
    updatedAt: Math.floor(now),
  };
  try {
    void api.saveStudyGoal(row).catch(() => {
      // Older backend without save_study_goal: localStorage still keeps the goal locally.
    });
  } catch {
    // invoke may throw synchronously outside Tauri; local cache still works.
  }
  return normalized;
}

async function pullStudyGoalsInner(): Promise<void> {
  if (typeof window === "undefined") return;
  let rows: StudyGoalRow[];
  try {
    rows = await api.listStudyGoals();
  } catch {
    return;
  }
  if (!Array.isArray(rows)) return;

  const rowById = new Map<string, StudyGoalRow>();
  for (const row of rows) {
    if (!row || typeof row.id !== "string") continue;
    const value = Number(row.value);
    const updatedAt = Number(row.updatedAt);
    if (!Number.isFinite(value) || !Number.isFinite(updatedAt)) continue;
    rowById.set(row.id, { id: row.id, value, updatedAt: Math.floor(updatedAt) });
  }

  const uploads: StudyGoalRow[] = [];
  let localChanged = false;

  for (const kind of KINDS) {
    const id = goalRowId(kind);
    const localValue = readStudyGoal(kind);
    const localUpdatedAt = readUpdatedAt(kind);
    const hadLocalKey = safeGet(STORAGE_KEY[kind]) !== null;
    const remote = rowById.get(id);

    if (remote) {
      const remoteValue = clampStudyGoal(kind, remote.value);
      const remoteUpdatedAt = remote.updatedAt;
      if (remoteUpdatedAt > localUpdatedAt || (remoteUpdatedAt === localUpdatedAt && localUpdatedAt === 0)) {
        if (localValue !== remoteValue || localUpdatedAt !== remoteUpdatedAt) {
          saveLocalStudyGoal(kind, remoteValue);
          writeUpdatedAt(kind, remoteUpdatedAt);
          localChanged = true;
        }
      } else if (localUpdatedAt > remoteUpdatedAt) {
        uploads.push({ id, value: localValue, updatedAt: localUpdatedAt });
      }
      continue;
    }

    // 数据库还没有这条目标：本机已有用户设置（包括升级前只写 localStorage 的旧数据）
    // 就把它推到数据库作为初始版本；从未设置过则保留默认值，不主动写入。
    if (hadLocalKey) {
      const updatedAt = localUpdatedAt > 0 ? localUpdatedAt : Date.now();
      if (localUpdatedAt === 0) writeUpdatedAt(kind, updatedAt);
      uploads.push({ id, value: localValue, updatedAt });
    }
  }

  for (const row of uploads) {
    try {
      await api.saveStudyGoal(row);
    } catch {
      // Ignore per-row upload failure; next pull will retry the newer local timestamp.
    }
  }

  if (localChanged) notifyGoalsChanged();
}

let inflightPull: Promise<void> | null = null;

/** 把 SQLite 里的每日目标与 localStorage 按 updatedAt 做 LWW 对齐（并发调用复用同一轮）。 */
export function pullStudyGoals(): Promise<void> {
  if (!inflightPull) {
    inflightPull = pullStudyGoalsInner().finally(() => {
      inflightPull = null;
    });
  }
  return inflightPull;
}
