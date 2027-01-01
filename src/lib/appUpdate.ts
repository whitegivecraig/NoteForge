/**
 * v1.1.5 应用内更新：纯前端辅助函数（忽略版本、下载链接选择、更新说明整理）。
 * v2.3.5 起与 Starlore 仓库同一套推送策略：发布方在 Release 正文写
 * `<!-- noteforge:policy=silent|notice -->`，silent 只在手动检查时出现，
 * notice 在启动后台检查发现新版本后提醒一次；缺省 / 无法识别按 notice 处理。
 * 不依赖 DOM / Tauri，可在 Node 中直接单测（qa/pure.mjs）。
 * 真正的版本比较与资产匹配在 Rust `src-tauri/src/updater.rs` 完成。
 */

export const IGNORED_UPDATE_KEY = "noteforge:ignored-update-version";
export const SEEN_UPDATE_KEY = "noteforge:seen-update-version";
export const RELEASES_PAGE_URL = "https://github.com/whitegivecraig/NoteForge/releases/latest";
const MAX_NOTES_CHARS = 4000;
const POLICY_MARKER_RE = /<!--\s*noteforge:policy=[^<>]*?-->/gi;
const POLICY_MARKER_LINE_RE = /^\s*<!--\s*noteforge:policy=[^<>]*?-->\s*$/i;

/** 发布方声明的更新推送策略：silent=静默（只在手动检查时可见），notice=启动后提醒一次。 */
export type UpdatePolicy = "silent" | "notice";

/** 只认 `silent`，其余（含拼错、缺失、旧版本后端）一律按 notice 处理。 */
export function normalizeUpdatePolicy(value: unknown): UpdatePolicy {
  return typeof value === "string" && value.trim().toLowerCase() === "silent"
    ? "silent"
    : "notice";
}

/** 去掉首尾空白与开头的 v / V，用于展示与比较忽略版本。 */
export function normalizeVersionLabel(version: string): string {
  return String(version ?? "")
    .trim()
    .replace(/^[vV]/, "");
}

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** 读取「忽略此版本」记录；没有记录或存储不可用时返回 null。 */
export function readIgnoredUpdateVersion(): string | null {
  const store = safeStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(IGNORED_UPDATE_KEY);
    const normalized = normalizeVersionLabel(raw ?? "");
    return normalized || null;
  } catch {
    return null;
  }
}

/** 记住忽略的版本号（不带 v 前缀）；返回写入后的规范化版本号。 */
export function ignoreUpdateVersion(version: string): string | null {
  const normalized = normalizeVersionLabel(version);
  if (!normalized) return null;
  const store = safeStorage();
  if (store) {
    try {
      store.setItem(IGNORED_UPDATE_KEY, normalized);
    } catch {
      // 存储不可用时只影响本次会话，不抛错
    }
  }
  return normalized;
}

/** 取消忽略。 */
export function clearIgnoredUpdateVersion(): void {
  const store = safeStorage();
  if (!store) return;
  try {
    store.removeItem(IGNORED_UPDATE_KEY);
  } catch {
    // ignore
  }
}

/** 最新版本是否等同于用户忽略的版本（v1.1.5 与 1.1.5 视为同一版本）。 */
export function isUpdateIgnored(
  latestVersion: string,
  ignored: string | null = readIgnoredUpdateVersion(),
): boolean {
  const latest = normalizeVersionLabel(latestVersion);
  const ignoredLabel = ignored ? normalizeVersionLabel(ignored) : "";
  return Boolean(latest) && latest === ignoredLabel;
}

/** 比较两个版本标签（忽略 v 前缀与 -预发布 后缀，缺失段按 0 补齐）。 */
export function compareVersionLabels(a: string, b: string): -1 | 0 | 1 {
  const parse = (raw: string) =>
    normalizeVersionLabel(raw)
      .split("-")[0]
      .split(".")
      .map((part) => parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  const len = Math.max(left.length, right.length, 3);
  for (let i = 0; i < len; i += 1) {
    const lv = left[i] ?? 0;
    const rv = right[i] ?? 0;
    if (lv > rv) return 1;
    if (lv < rv) return -1;
  }
  return 0;
}

/** 读取「已自动提醒过」的版本号；没有记录或存储不可用时返回 null。 */
export function readSeenUpdateVersion(): string | null {
  const store = safeStorage();
  if (!store) return null;
  try {
    const raw = store.getItem(SEEN_UPDATE_KEY);
    const normalized = normalizeVersionLabel(raw ?? "");
    return normalized || null;
  } catch {
    return null;
  }
}

/** 记住已自动提醒过的版本（不带 v 前缀）；返回规范化后的版本号。 */
export function markUpdateSeen(version: string): string | null {
  const normalized = normalizeVersionLabel(version);
  if (!normalized) return null;
  const store = safeStorage();
  if (store) {
    try {
      store.setItem(SEEN_UPDATE_KEY, normalized);
    } catch {
      // 存储不可用时只影响本次会话，不抛错
    }
  }
  return normalized;
}

/** 该版本是否还没自动提醒过：同一版本只提醒一次，出现更高版本时重新提醒。 */
export function shouldAutoShowUpdate(
  latestVersion: string,
  seenVersion: string | null = readSeenUpdateVersion(),
): boolean {
  const latest = normalizeVersionLabel(latestVersion);
  if (!latest) return false;
  const seen = seenVersion ? normalizeVersionLabel(seenVersion) : "";
  if (!seen) return true;
  return compareVersionLabels(latest, seen) > 0;
}

export interface UpdateNoticeInfo {
  latestVersion: string;
  updateAvailable: boolean;
  policy?: unknown;
}

/**
 * 启动后台检查后是否应该主动弹「发现新版本」提醒：
 * 仅 notice 策略 + 确实有新版本 + 该版本未被忽略 + 该版本还没提醒过。
 * silent 策略永远不主动弹窗，只在设置 → 诊断手动检查时出现。
 */
export function shouldPushUpdateNotice(
  info: UpdateNoticeInfo,
  options: { seenVersion?: string | null; ignoredVersion?: string | null } = {},
): boolean {
  if (!info.updateAvailable) return false;
  if (normalizeUpdatePolicy(info.policy) !== "notice") return false;
  const latest = normalizeVersionLabel(info.latestVersion);
  if (!latest) return false;
  const ignored =
    options.ignoredVersion === undefined ? readIgnoredUpdateVersion() : options.ignoredVersion;
  if (isUpdateIgnored(latest, ignored ?? null)) return false;
  const seen = options.seenVersion === undefined ? readSeenUpdateVersion() : options.seenVersion;
  return shouldAutoShowUpdate(latest, seen ?? null);
}

export interface DownloadTargetInfo {
  assetUrl?: string | null;
  releaseUrl?: string | null;
}

function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim());
}

/** 有匹配当前平台的安装包就优先下载安装包，否则退回 Release 页面，最后兜底仓库 Releases 页。 */
export function resolveDownloadUrl(info: DownloadTargetInfo): string {
  const asset = (info.assetUrl ?? "").trim();
  if (isHttpUrl(asset)) return asset;
  const release = (info.releaseUrl ?? "").trim();
  if (isHttpUrl(release)) return release;
  return RELEASES_PAGE_URL;
}

/** 是否提供了当前平台可用的直接安装包下载链接。 */
export function hasInstallerAsset(info: DownloadTargetInfo): boolean {
  return isHttpUrl((info.assetUrl ?? "").trim());
}

/** 整理 GitHub Release 正文：剔除 noteforge:policy 标记注释（独占一行时整行删掉）、统一换行、去首尾空白、超长截断并加省略号。 */
export function formatReleaseNotes(body: string, maxChars = MAX_NOTES_CHARS): string {
  const normalized = String(body ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => !POLICY_MARKER_LINE_RE.test(line))
    .map((line) => line.replace(POLICY_MARKER_RE, ""))
    .join("\n")
    .trim();
  if (!normalized) return "";
  const chars = Array.from(normalized);
  if (chars.length <= maxChars) return normalized;
  return `${chars.slice(0, maxChars).join("").trimEnd()}…`;
}

/** 发布时间的简短本地显示（YYYY-MM-DD）；非法或缺失返回空串。 */
export function formatReleaseDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** 检查结果的一句话结论。 */
export function describeUpdateResult(info: {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
}): string {
  const current = normalizeVersionLabel(info.currentVersion);
  const latest = normalizeVersionLabel(info.latestVersion);
  if (info.updateAvailable) {
    return `发现新版本 v${latest}（当前 v${current}）`;
  }
  return `已是最新版本（v${current}）`;
}