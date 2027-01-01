/**
 * 通用用户状态同步（sync_kv）：
 * 把原来只存在各端 localStorage 的高优先级状态统一接入 SQLite + sync-v2：
 * - 课表 timetable
 * - 专注计时历史 focus-sessions
 * - 高频生词 word-encounters
 * - 自定义 RSS 源 rss-feeds
 * - 学习 Web 书签 web-hub
 * - 笔盒预设 pen-box（Android 额外经 NoteForgeNative 桥与原生 SharedPreferences 双向对齐）
 * - 文档书签 bookmarks:<docId>（Android 原生手写页书签一并双向对齐）
 * - 阅读进度 reader-page:<docId>（Android 原生手写页页码一并双向对齐）
 * - 上次阅读教材 last-doc:<courseId>
 *
 * 合并策略：非合并型数据按 updatedAt 毫秒 LWW；专注记录按 id 并集、高频生词按词合并、
 * 文档书签按页码合并（删除写墓碑，旧值不会把已删书签复活），避免两台设备各自新增一条
 * 就互相覆盖。合并函数是纯函数，放在 `userStateMerge.ts`（结果与参数先后无关、幂等，两端一次交换即收敛）。
 */

import { api, type SyncedKvRow } from "./api";
import {
  USER_STATE_CHANGED_EVENT,
  onUserStateWrite,
  type UserStateWriteOptions,
} from "./userStateBus.ts";
import { aliveBookmarkPages, canonicalBookmarksFromNative, mergeValues } from "./userStateMerge.ts";

export { USER_STATE_CHANGED_EVENT };

const META_KEY = "noteforge:user-state-meta:v1";

const STATIC_STORAGE_KEYS: Record<string, string> = {
  timetable: "noteforge:timetable:v1",
  "focus-sessions": "noteforge:focus-sessions:v1",
  "word-encounters": "noteforge:word-encounters:v2",
  "rss-feeds": "noteforge:rss-feeds:v1",
  "web-hub": "noteforge:web-hub:v1",
  "pen-box": "noteforge:pen-box:v1",
};

const DYNAMIC_PREFIXES: Array<{ storagePrefix: string; idPrefix: string }> = [
  { storagePrefix: "noteforge:bookmarks:", idPrefix: "bookmarks:" },
  { storagePrefix: "noteforge:reader-page:", idPrefix: "reader-page:" },
  { storagePrefix: "noteforge:last-doc:", idPrefix: "last-doc:" },
];

const STATIC_IDS = Object.keys(STATIC_STORAGE_KEYS);

interface NativeUserStateBridge {
  getInkPenBox?: () => string;
  saveInkPenBox?: (json: string) => boolean;
  getInkPenBoxUpdatedAt?: () => string;
  saveInkPenBoxAt?: (json: string, updatedAt: string) => boolean;
  getNativeBookmarkDocs?: () => string;
  getNativeBookmarks?: (docId: string) => string;
  getNativeBookmarksUpdatedAt?: (docId: string) => string;
  saveNativeBookmarksAt?: (docId: string, pagesJson: string, updatedAt: string) => boolean;
  getNativeReaderPageDocs?: () => string;
  getNativeReaderPage?: (docId: string) => string;
  getNativeReaderPageUpdatedAt?: (docId: string) => string;
  saveNativeReaderPageAt?: (docId: string, page: string, updatedAt: string) => boolean;
}

type PendingUpload = {
  value: string;
  updatedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
};

const pendingUploads = new Map<string, PendingUpload>();

function safeStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function nativeBridge(): NativeUserStateBridge | null {
  if (typeof window === "undefined") return null;
  try {
    const native = (window as unknown as { NoteForgeNative?: NativeUserStateBridge })
      .NoteForgeNative;
    return native ?? null;
  } catch {
    return null;
  }
}

function safeGet(key: string): string | null {
  try {
    return safeStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    safeStorage()?.setItem(key, value);
  } catch {
    // Restricted webview: keep current in-memory state as fallback.
  }
}

function readMeta(): Record<string, number> {
  const out: Record<string, number> = {};
  const raw = safeGet(META_KEY);
  if (!raw) return out;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) out[key] = Math.floor(n);
    }
  } catch {
    // ignore corrupted meta
  }
  return out;
}

function writeMeta(meta: Record<string, number>): void {
  try {
    safeSet(META_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

function setMetaTimestamp(id: string, ts: number): void {
  const meta = readMeta();
  meta[id] = Math.max(0, Math.floor(ts));
  writeMeta(meta);
}

export function readUserStateTimestamp(id: string): number {
  return readMeta()[id] ?? 0;
}

export function storageKeyForUserStateId(id: string): string | null {
  if (Object.prototype.hasOwnProperty.call(STATIC_STORAGE_KEYS, id)) {
    return STATIC_STORAGE_KEYS[id];
  }
  for (const { storagePrefix, idPrefix } of DYNAMIC_PREFIXES) {
    if (id.startsWith(idPrefix)) {
      const suffix = id.slice(idPrefix.length);
      if (!suffix) return null;
      return `${storagePrefix}${suffix}`;
    }
  }
  return null;
}

function parseBridgeTimestamp(raw: unknown): number {
  if (raw === null || raw === undefined) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function applyNativeForId(id: string, value: string, ts: number): void {
  const bridge = nativeBridge();
  if (!bridge) return;
  const stamp = String(Math.max(0, Math.floor(ts)));
  try {
    if (id === "pen-box") {
      if (typeof bridge.saveInkPenBoxAt === "function") {
        bridge.saveInkPenBoxAt(value, stamp);
      } else if (typeof bridge.saveInkPenBox === "function") {
        bridge.saveInkPenBox(value);
      }
      return;
    }
    if (id.startsWith("bookmarks:")) {
      const docId = id.slice("bookmarks:".length);
      if (docId && typeof bridge.saveNativeBookmarksAt === "function") {
        bridge.saveNativeBookmarksAt(docId, JSON.stringify(aliveBookmarkPages(value)), stamp);
      }
      return;
    }
    if (id.startsWith("reader-page:")) {
      const docId = id.slice("reader-page:".length);
      if (docId && typeof bridge.saveNativeReaderPageAt === "function") {
        const page = Number.parseInt(value, 10);
        if (Number.isFinite(page) && page >= 1) {
          bridge.saveNativeReaderPageAt(docId, String(page), stamp);
        }
      }
    }
  } catch {
    // Native bridge failure must not break WebView sync.
  }
}

/**
 * 把 Android 原生 SharedPreferences 中较新的状态拉进 localStorage 并记录时间戳，
 * 同时把 WebView 本地较新的状态回写到原生共享偏好，保证两端看到同一份数据。
 */
function reconcileNativeForId(id: string, meta: Record<string, number>): {
  value: string | null;
  ts: number;
  changed: boolean;
} {
  const key = storageKeyForUserStateId(id);
  if (!key) return { value: null, ts: 0, changed: false };
  let value = safeGet(key);
  let ts = meta[id] ?? 0;
  let changed = false;
  const bridge = nativeBridge();
  if (!bridge) return { value, ts, changed };

  try {
    if (id === "pen-box") {
      const nativeTs = parseBridgeTimestamp(bridge.getInkPenBoxUpdatedAt?.());
      const nativeJson =
        typeof bridge.getInkPenBox === "function" ? bridge.getInkPenBox() : null;
      if (nativeTs > ts && nativeJson) {
        if (value !== nativeJson) {
          safeSet(key, nativeJson);
          value = nativeJson;
          changed = true;
        }
        ts = nativeTs;
        meta[id] = ts;
        writeMeta(meta);
      } else if (ts > nativeTs && value !== null) {
        applyNativeForId(id, value, ts);
      } else if (ts === nativeTs && value === null && nativeTs > 0 && nativeJson) {
        safeSet(key, nativeJson);
        value = nativeJson;
        changed = true;
      }
      return { value, ts, changed };
    }
    if (id.startsWith("bookmarks:")) {
      const docId = id.slice("bookmarks:".length);
      if (!docId) return { value, ts, changed };
      const nativeTs = parseBridgeTimestamp(bridge.getNativeBookmarksUpdatedAt?.(docId));
      if (nativeTs > ts) {
        const nativeRaw =
          typeof bridge.getNativeBookmarks === "function"
            ? bridge.getNativeBookmarks(docId)
            : null;
        const canonical = canonicalBookmarksFromNative(nativeRaw, value, nativeTs);
        if (value !== canonical) {
          safeSet(key, canonical);
          value = canonical;
          changed = true;
        }
        ts = nativeTs;
        meta[id] = ts;
        writeMeta(meta);
      } else if (ts > nativeTs && value !== null) {
        applyNativeForId(id, value, ts);
      }
      return { value, ts, changed };
    }
    if (id.startsWith("reader-page:")) {
      const docId = id.slice("reader-page:".length);
      if (!docId) return { value, ts, changed };
      const nativeTs = parseBridgeTimestamp(bridge.getNativeReaderPageUpdatedAt?.(docId));
      if (nativeTs > ts) {
        const nativePage =
          typeof bridge.getNativeReaderPage === "function"
            ? bridge.getNativeReaderPage(docId)
            : null;
        const pageNum = Number.parseInt(nativePage ?? "", 10);
        if (Number.isFinite(pageNum) && pageNum >= 1) {
          const canonical = String(Math.floor(pageNum));
          if (value !== canonical) {
            safeSet(key, canonical);
            value = canonical;
            changed = true;
          }
          ts = nativeTs;
          meta[id] = ts;
          writeMeta(meta);
        }
      } else if (ts > nativeTs && value !== null) {
        applyNativeForId(id, value, ts);
      }
      return { value, ts, changed };
    }
  } catch {
    // ignore bridge errors
  }
  return { value, ts, changed };
}

function parseNativeDocList(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
  } catch {
    return [];
  }
}

function collectLocalIdsAndReconcileNative(meta: Record<string, number>): {
  ids: Set<string>;
  changedIds: Set<string>;
} {
  const ids = new Set<string>();
  const changedIds = new Set<string>();
  const storage = safeStorage();
  if (storage) {
    for (const id of STATIC_IDS) {
      const key = STATIC_STORAGE_KEYS[id];
      if (safeGet(key) !== null) ids.add(id);
    }
    try {
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!key) continue;
        for (const { storagePrefix, idPrefix } of DYNAMIC_PREFIXES) {
          if (key.startsWith(storagePrefix)) {
            const suffix = key.slice(storagePrefix.length);
            if (suffix) ids.add(`${idPrefix}${suffix}`);
          }
        }
      }
    } catch {
      // ignore storage enumeration failure
    }
  }
  const bridge = nativeBridge();
  if (bridge) {
    try {
      const penTs = parseBridgeTimestamp(bridge.getInkPenBoxUpdatedAt?.());
      if (penTs > 0) ids.add("pen-box");
      for (const docId of parseNativeDocList(bridge.getNativeBookmarkDocs?.())) {
        ids.add(`bookmarks:${docId}`);
      }
      for (const docId of parseNativeDocList(bridge.getNativeReaderPageDocs?.())) {
        ids.add(`reader-page:${docId}`);
      }
    } catch {
      // ignore
    }
  }
  for (const id of [...ids]) {
    const { changed } = reconcileNativeForId(id, meta);
    if (changed) changedIds.add(id);
  }
  return { ids, changedIds };
}

function dispatchUserStateChanged(ids: string[]): void {
  if (!ids.length || typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent(USER_STATE_CHANGED_EVENT, { detail: { ids } }),
    );
  } catch {
    // ignore
  }
}

async function uploadRow(row: SyncedKvRow): Promise<void> {
  try {
    await api.saveSyncedKv(row);
  } catch {
    // Older backend / offline preview: localStorage keeps the value; next pull retries.
  }
}

function scheduleUpload(id: string, value: string, updatedAt: number, debounceMs: number): void {
  const existing = pendingUploads.get(id);
  if (existing?.timer) clearTimeout(existing.timer);
  if (debounceMs <= 0) {
    pendingUploads.delete(id);
    void uploadRow({ id, value, updatedAt });
    return;
  }
  const timer = setTimeout(() => {
    const pending = pendingUploads.get(id);
    pendingUploads.delete(id);
    if (pending) void uploadRow({ id, value: pending.value, updatedAt: pending.updatedAt });
  }, debounceMs);
  pendingUploads.set(id, { value, updatedAt, timer });
}

/**
 * 本机修改了某项用户状态后调用：记录时间戳、回写 Android 原生共享偏好，并异步落 SQLite
 * 触发 sync-v2 变更流。页面类高频写入可传 debounceMs 合并短时间内多次修改。
 */
export function markUserStateChanged(
  id: string,
  options?: UserStateWriteOptions,
): void {
  if (typeof window === "undefined") return;
  const key = storageKeyForUserStateId(id);
  if (!key) return;
  const value = safeGet(key);
  if (value === null) return;
  const now = Math.floor(options?.now ?? Date.now());
  setMetaTimestamp(id, now);
  applyNativeForId(id, value, now);
  scheduleUpload(id, value, now, options?.debounceMs ?? 0);
}

/** 直接写入本地缓存并标记为已同步（用于同步拉取/测试）。 */
export function applyUserStateValue(id: string, value: string, updatedAt: number): void {
  const key = storageKeyForUserStateId(id);
  if (!key) return;
  const ts = Math.max(0, Math.floor(updatedAt));
  safeSet(key, value);
  setMetaTimestamp(id, ts);
  applyNativeForId(id, value, ts);
}

async function pullUserStatesInner(): Promise<void> {
  if (typeof window === "undefined") return;
  let rows: SyncedKvRow[];
  try {
    rows = await api.listSyncedKv();
  } catch {
    return;
  }
  if (!Array.isArray(rows)) return;

  const rowById = new Map<string, SyncedKvRow>();
  for (const row of rows) {
    if (!row || typeof row.id !== "string") continue;
    if (storageKeyForUserStateId(row.id) === null) continue;
    const ts = Number(row.updatedAt);
    const value = typeof row.value === "string" ? row.value : String(row.value ?? "");
    rowById.set(row.id, {
      id: row.id,
      value,
      updatedAt: Number.isFinite(ts) && ts > 0 ? Math.floor(ts) : 0,
    });
  }

  const meta = readMeta();
  const { ids, changedIds } = collectLocalIdsAndReconcileNative(meta);
  for (const id of rowById.keys()) ids.add(id);

  const uploads: SyncedKvRow[] = [];
  const changed = [...changedIds];

  for (const id of ids) {
    const key = storageKeyForUserStateId(id);
    if (!key) continue;
    const local = reconcileNativeForId(id, meta);
    let localValue = local.value;
    let localTs = local.ts;
    const remote = rowById.get(id);

    if (!remote) {
      if (localValue === null) continue;
      // 升级前只存在 localStorage 的数据：首次遇到时补写时间戳并上传作为初始版本。
      const ts = localTs > 0 ? localTs : Math.floor(Date.now());
      if (localTs <= 0) {
        setMetaTimestamp(id, ts);
        meta[id] = ts;
        localTs = ts;
      }
      uploads.push({ id, value: localValue, updatedAt: ts });
      continue;
    }

    if (localValue === null) {
      safeSet(key, remote.value);
      setMetaTimestamp(id, remote.updatedAt);
      meta[id] = remote.updatedAt;
      applyNativeForId(id, remote.value, remote.updatedAt);
      changed.push(id);
      continue;
    }

    if (localTs === 0) {
      // 本机有旧数据但还没有时间戳：按远端是否存在做合并或让远端覆盖。
      const merged = mergeValues(id, localValue, remote.value, 0, remote.updatedAt);
      if (merged !== null) {
        const ts = Math.max(remote.updatedAt, Math.floor(Date.now())) + 1;
        safeSet(key, merged);
        setMetaTimestamp(id, ts);
        meta[id] = ts;
        applyNativeForId(id, merged, ts);
        uploads.push({ id, value: merged, updatedAt: ts });
        changed.push(id);
        continue;
      }
      if (remote.updatedAt > 0) {
        safeSet(key, remote.value);
        setMetaTimestamp(id, remote.updatedAt);
        meta[id] = remote.updatedAt;
        applyNativeForId(id, remote.value, remote.updatedAt);
        changed.push(id);
      } else {
        const ts = Math.floor(Date.now());
        setMetaTimestamp(id, ts);
        meta[id] = ts;
        uploads.push({ id, value: localValue, updatedAt: ts });
      }
      continue;
    }

    const merged = mergeValues(id, localValue, remote.value, localTs, remote.updatedAt);
    if (merged !== null) {
      if (merged !== localValue || merged !== remote.value) {
        const ts = Math.max(Math.floor(Date.now()), localTs, remote.updatedAt) + 1;
        safeSet(key, merged);
        setMetaTimestamp(id, ts);
        meta[id] = ts;
        applyNativeForId(id, merged, ts);
        uploads.push({ id, value: merged, updatedAt: ts });
        changed.push(id);
      }
      continue;
    }

    if (remote.updatedAt > localTs) {
      safeSet(key, remote.value);
      setMetaTimestamp(id, remote.updatedAt);
      meta[id] = remote.updatedAt;
      applyNativeForId(id, remote.value, remote.updatedAt);
      changed.push(id);
    } else if (localTs > remote.updatedAt) {
      uploads.push({ id, value: localValue, updatedAt: localTs });
    } else if (localValue !== remote.value) {
      // 同一毫秒不同内容：本机再前进一步，让对端能稳定收敛。
      const ts = localTs + 1;
      setMetaTimestamp(id, ts);
      meta[id] = ts;
      uploads.push({ id, value: localValue, updatedAt: ts });
    }
  }

  for (const row of uploads) {
    await uploadRow(row);
  }

  if (changed.length > 0) {
    dispatchUserStateChanged([...new Set(changed)]);
  }
}

let inflightPull: Promise<void> | null = null;

/** 把 SQLite 里的用户状态 KV 与本地 localStorage / Android 原生偏好对齐（并发调用复用同一轮）。 */
export function pullUserStates(): Promise<void> {
  if (!inflightPull) {
    inflightPull = pullUserStatesInner().finally(() => {
      inflightPull = null;
    });
  }
  return inflightPull;
}

/** 测试/切换场景时清空待上传定时器。 */
export function flushPendingUserStateUploads(): void {
  for (const [id, pending] of pendingUploads) {
    if (pending.timer) clearTimeout(pending.timer);
    pendingUploads.delete(id);
    void uploadRow({ id, value: pending.value, updatedAt: pending.updatedAt });
  }
}

onUserStateWrite((id, options) => markUserStateChanged(id, options));
