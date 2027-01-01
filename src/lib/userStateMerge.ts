/**
 * 用户状态（sync_kv）跨端合并的纯函数实现。
 *
 * 这里刻意不依赖 Tauri / localStorage / window：`userStateSync.ts` 与 Node 纯测试
 * （`qa/pure/v24_user_state_merge.mjs`）共用同一份实现，双设备收敛性才能被真实验证。
 *
 * 收敛约定：合并结果必须是输入内容的确定性函数（与参数先后无关、幂等）。
 * 只要 `merge(A, B) === merge(B, A)` 且 `merge(X, X) === X`，两端一次交换后
 * 合并值就与双方都相同，`pullUserStates` 不会再判定「合并结果 ≠ 远端」而反复
 * bump 时间戳、持续产生 sync_changes。
 */

export interface SyncedBookmarkRecord {
  page: number;
  createdAt: string;
  /** 删除墓碑（毫秒时间戳）：带墓碑的页码不参与展示 / 原生桥回写，也不会被对端旧值复活。 */
  deletedAt?: number;
}

export interface BookmarkEdit {
  page: number;
  createdAt?: string;
}

interface BookmarkState {
  createdAt: string;
  deletedAt?: number;
}

interface EncounterAgg {
  word: string;
  count: number;
  lastSeenAt: number;
  sources: Set<string>;
}

function cmpCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function createdMs(createdAt: string): number {
  if (!createdAt) return 0;
  const ms = Date.parse(createdAt);
  return Number.isFinite(ms) ? ms : 0;
}

/** 把规范值（或旧版纯页码数组）解析成 page → 状态；无法解析返回 null。 */
function parseBookmarkStates(raw: string | null): Map<number, BookmarkState> | null {
  if (raw === null || raw === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const map = new Map<number, BookmarkState>();
  for (const item of parsed) {
    let page = NaN;
    let createdAt = "";
    let deletedAt: number | undefined;
    if (typeof item === "number" && Number.isFinite(item) && item >= 1) {
      page = Math.floor(item);
    } else if (isPlainRecord(item)) {
      const rec = item as { page?: unknown; createdAt?: unknown; deletedAt?: unknown };
      const n = Number(rec.page);
      if (!Number.isFinite(n) || n < 1) continue;
      page = Math.floor(n);
      createdAt = typeof rec.createdAt === "string" ? rec.createdAt : "";
      const d = Number(rec.deletedAt);
      if (Number.isFinite(d) && d > 0) deletedAt = Math.floor(d);
    }
    if (!Number.isFinite(page)) continue;
    const next: BookmarkState = deletedAt !== undefined ? { createdAt, deletedAt } : { createdAt };
    const prev = map.get(page);
    map.set(page, prev ? mergeBookmarkState(prev, next) : next);
  }
  return map;
}

function mergeBookmarkState(a: BookmarkState, b: BookmarkState): BookmarkState {
  const aDead = a.deletedAt !== undefined;
  const bDead = b.deletedAt !== undefined;
  // createdAt 取较早的一个，结果与参数顺序无关。
  const createdAt = !a.createdAt
    ? b.createdAt
    : !b.createdAt
      ? a.createdAt
      : cmpCodeUnit(a.createdAt, b.createdAt) <= 0
        ? a.createdAt
        : b.createdAt;
  if (!aDead && !bDead) return { createdAt };
  if (aDead && bDead) {
    return { createdAt, deletedAt: Math.max(a.deletedAt as number, b.deletedAt as number) };
  }
  const alive = aDead ? b : a;
  const dead = aDead ? a : b;
  // 删除之后重新收藏（createdAt 晚于删除时刻）应当生效；否则保留墓碑，旧书签不会复活。
  if (createdMs(alive.createdAt) > (dead.deletedAt as number)) return { createdAt: alive.createdAt };
  return { createdAt, deletedAt: dead.deletedAt as number };
}

/** 规范序列化：按页码升序、固定键序（page, createdAt[, deletedAt]），保证两端 byte 级相等。 */
function serializeBookmarks(states: Map<number, BookmarkState>): string {
  const items: SyncedBookmarkRecord[] = [...states.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([page, state]) =>
      state.deletedAt !== undefined
        ? { page, createdAt: state.createdAt, deletedAt: state.deletedAt }
        : { page, createdAt: state.createdAt },
    );
  return JSON.stringify(items);
}

/**
 * 文档书签合并：按页码归并，删除写墓碑（deletedAt），不再简单取并集。
 * - 双方都存活：保留；双方都删除：取较晚的删除时刻。
 * - 一方存活一方删除：存活项的 createdAt 晚于删除时刻才算「删除后重新收藏」，否则墓碑胜出。
 * - 旧版 / 手工写入的纯空数组 `[]` 没有墓碑，只能靠时间戳表达「已清空」：
 *   清空一方的写入时间不早于对端时视为显式清空，不再并集复活。
 */
export function mergeBookmarks(
  localRaw: string,
  remoteRaw: string,
  localTs = 0,
  remoteTs = 0,
): string | null {
  const local = parseBookmarkStates(localRaw);
  const remote = parseBookmarkStates(remoteRaw);
  if (!local || !remote) return null;
  if (local.size === 0 && remote.size > 0 && localTs >= remoteTs) return "[]";
  if (remote.size === 0 && local.size > 0 && remoteTs >= localTs) return "[]";
  const pages = new Set<number>([...local.keys(), ...remote.keys()]);
  const merged = new Map<number, BookmarkState>();
  for (const page of pages) {
    const l = local.get(page);
    const r = remote.get(page);
    if (l && r) merged.set(page, mergeBookmarkState(l, r));
    else merged.set(page, (l ?? r) as BookmarkState);
  }
  return serializeBookmarks(merged);
}

/** 规范值里仍然存活的页码（过滤墓碑），供展示解析与原生桥回写使用。 */
export function aliveBookmarkPages(raw: string | null): number[] {
  const states = parseBookmarkStates(raw);
  if (!states) return [];
  return [...states.entries()]
    .filter(([, state]) => state.deletedAt === undefined)
    .map(([page]) => page)
    .sort((a, b) => a - b);
}

function parseNativePages(raw: string | null): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const pages = new Set<number>();
    for (const item of parsed) {
      const page = Number(item);
      if (Number.isFinite(page) && page >= 1) pages.add(Math.floor(page));
    }
    return [...pages].sort((a, b) => a - b);
  } catch {
    return [];
  }
}

/**
 * 原生 SharedPreferences 书签更新（nativeTsMs 更新）时的规范值：
 * 原生仍在的页码存活；既有存活但原生侧已消失的页码记删除墓碑（deletedAt = nativeTsMs），
 * 既有墓碑继续保留（除非原生重新收藏了该页）。这样「原生侧删书签」同步到对端时不会复活。
 */
export function canonicalBookmarksFromNative(
  nativeRaw: string | null,
  existingRaw: string | null,
  nativeTsMs: number,
): string {
  const existing = parseBookmarkStates(existingRaw) ?? new Map<number, BookmarkState>();
  const nativePages = parseNativePages(nativeRaw);
  const nativeSet = new Set(nativePages);
  const now = new Date().toISOString();
  const removedAt =
    Number.isFinite(nativeTsMs) && nativeTsMs > 0 ? Math.floor(nativeTsMs) : Date.now();
  const states = new Map<number, BookmarkState>();
  for (const page of nativePages) {
    const prev = existing.get(page);
    states.set(page, { createdAt: prev?.createdAt || now });
  }
  for (const [page, state] of existing) {
    if (nativeSet.has(page)) continue;
    if (state.deletedAt !== undefined) states.set(page, state);
    else states.set(page, { createdAt: state.createdAt, deletedAt: removedAt });
  }
  return serializeBookmarks(states);
}

/**
 * 阅读器里保存书签列表（增删）时写入的规范值：
 * 保留既有墓碑；从上一版存活、这一版被删掉的页码补 deleteTs 墓碑（deletedAt = nowMs）。
 */
export function applyBookmarkList(
  prevRaw: string | null,
  next: ReadonlyArray<BookmarkEdit>,
  nowMs: number,
): string {
  const prev = parseBookmarkStates(prevRaw) ?? new Map<number, BookmarkState>();
  const nowIso = new Date(nowMs).toISOString();
  const states = new Map<number, BookmarkState>();
  for (const item of next) {
    const page = Math.floor(Number(item.page));
    if (!Number.isFinite(page) || page < 1) continue;
    const prevState = prev.get(page);
    const createdAt =
      (typeof item.createdAt === "string" && item.createdAt) || prevState?.createdAt || nowIso;
    states.set(page, { createdAt });
  }
  const deletedAt = Math.max(0, Math.floor(nowMs));
  for (const [page, state] of prev) {
    if (states.has(page)) continue;
    if (state.deletedAt !== undefined) states.set(page, state);
    else states.set(page, { createdAt: state.createdAt, deletedAt });
  }
  return serializeBookmarks(states);
}

/** 专注计时历史：按 id 并集；同一 id 内容不一致时取字典序较大的一份，排序带 id 兜底，结果与参数顺序无关。 */
export function mergeFocusSessions(localRaw: string, remoteRaw: string): string | null {
  let local: unknown;
  let remote: unknown;
  try {
    local = JSON.parse(localRaw);
    remote = JSON.parse(remoteRaw);
  } catch {
    return null;
  }
  if (!Array.isArray(local) || !Array.isArray(remote)) return null;
  const byId = new Map<string, { item: Record<string, unknown>; text: string }>();
  const add = (list: unknown[]) => {
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" && rec.id ? rec.id : JSON.stringify(item);
      const text = JSON.stringify(item);
      const prev = byId.get(id);
      if (!prev || cmpCodeUnit(text, prev.text) > 0) byId.set(id, { item: rec, text });
    }
  };
  add(local);
  add(remote);
  const sorted = [...byId.values()].sort((a, b) => {
    const at = String(a.item.endedAt ?? a.item.startedAt ?? "");
    const bt = String(b.item.endedAt ?? b.item.startedAt ?? "");
    const byTime = cmpCodeUnit(at, bt);
    if (byTime !== 0) return byTime;
    return cmpCodeUnit(a.text, b.text);
  });
  return JSON.stringify(sorted.slice(-500).map((entry) => entry.item));
}

/**
 * 高频生词：按词合并 count / lastSeenAt / sources 并集。
 * 输出规范化——sources 去重后按码位排序再截取最近 20 个、对象 key 按词排序、超 1000 条时按
 * (lastSeenAt, word) 裁剪，使结果与输入顺序无关（旧实现按本机在前拼接，两台设备永远对不齐）。
 */
export function mergeWordEncounters(localRaw: string, remoteRaw: string): string | null {
  let local: unknown;
  let remote: unknown;
  try {
    local = JSON.parse(localRaw);
    remote = JSON.parse(remoteRaw);
  } catch {
    return null;
  }
  if (!isPlainRecord(local) || !isPlainRecord(remote)) return null;
  const out = new Map<string, EncounterAgg>();
  const addMap = (map: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(map)) {
      if (!isPlainRecord(value)) continue;
      const rec = value;
      const word = typeof rec.word === "string" && rec.word.trim() ? rec.word.trim() : key;
      const sources = Array.isArray(rec.sources)
        ? rec.sources.filter((s): s is string => typeof s === "string" && s.length > 0)
        : [];
      const countRaw = Number(rec.count);
      const count = Number.isFinite(countRaw) && countRaw > 0 ? Math.round(countRaw) : 1;
      const lastSeenRaw = Number(rec.lastSeenAt);
      const lastSeenAt =
        Number.isFinite(lastSeenRaw) && lastSeenRaw > 0 ? Math.round(lastSeenRaw) : 0;
      const prev = out.get(word);
      if (!prev) {
        out.set(word, {
          word,
          count: Math.max(count, sources.length),
          lastSeenAt,
          sources: new Set(sources),
        });
      } else {
        for (const s of sources) prev.sources.add(s);
        prev.count = Math.max(prev.count, count, sources.length);
        prev.lastSeenAt = Math.max(prev.lastSeenAt, lastSeenAt);
      }
    }
  };
  addMap(local);
  addMap(remote);
  let entries = [...out.values()];
  if (entries.length > 1000) {
    entries = entries
      .slice()
      .sort((a, b) => a.lastSeenAt - b.lastSeenAt || cmpCodeUnit(a.word, b.word))
      .slice(-1000);
  }
  entries.sort((a, b) => cmpCodeUnit(a.word, b.word));
  const ordered: Record<
    string,
    { word: string; count: number; lastSeenAt: number; sources: string[] }
  > = {};
  for (const entry of entries) {
    const sources = [...entry.sources].sort(cmpCodeUnit).slice(-20);
    ordered[entry.word] = {
      word: entry.word,
      count: Math.max(entry.count, sources.length),
      lastSeenAt: entry.lastSeenAt,
      sources,
    };
  }
  return JSON.stringify(ordered);
}

/** 按 sync_kv id 分发到对应的合并函数；非合并型数据返回 null（交给调用方按时间戳 LWW）。 */
export function mergeValues(
  id: string,
  localRaw: string,
  remoteRaw: string,
  localTs = 0,
  remoteTs = 0,
): string | null {
  if (id === "focus-sessions") return mergeFocusSessions(localRaw, remoteRaw);
  if (id === "word-encounters") return mergeWordEncounters(localRaw, remoteRaw);
  if (id.startsWith("bookmarks:")) return mergeBookmarks(localRaw, remoteRaw, localTs, remoteTs);
  return null;
}
