import { emit } from "@tauri-apps/api/event";

import { api, type LanSyncInfo, type SyncBundle } from "./api";
import { describeLanSyncDocs, errorMessage } from "./format";

export interface DeviceSyncResult {
  ok: boolean;
  message: string;
  warnings: string[];
  dataChanged: boolean;
}

interface NativeSyncPayload {
  ok: boolean;
  uploaded?: number;
  downloaded?: number;
  uploadedDocs?: number;
  downloadedDocs?: number;
  /** v2.3.0：仅文字同步时原生侧跳过的书籍/附件数量。 */
  skippedDocs?: number;
  captureUploaded?: number;
  captureDownloaded?: number;
  clipUploaded?: number;
  clipDownloaded?: number;
  remoteBundle?: string;
  error?: string;
}

interface NativeSyncBridge {
  syncNativeAll?: (
    baseUrl: string,
    localBundleJson: string,
    username: string,
    password: string,
    syncAttachments?: boolean,
  ) => void;
  syncNativeInk?: (baseUrl: string) => void;
}

interface SyncWindow extends Window {
  NoteForgeNative?: NativeSyncBridge;
  __onNativeInkSynced?: (rawJson: string) => void;
}

const AUTO_SYNC_STORAGE_KEY = "nf_auto_sync_enabled_v1";

export function getAutoSyncEnabled(): boolean {
  try {
    // NF-068: 设置页文案承诺「自动同步默认关闭」——只有用户主动勾选（写入 "1"）才在后台定时同步。
    // 旧实现 `!== "0"` 让默认值成了开启：只要曾经保存过 WebDAV 地址，启动后就会每 15 秒
    // 访问一次（地址失效时每 60 秒重试并在设置页常驻红色报错）。
    return window.localStorage.getItem(AUTO_SYNC_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setAutoSyncEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(AUTO_SYNC_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // localStorage may be unavailable in restricted webviews; keep in-memory state only.
  }
}

function countBundleChanges(report: {
  coursesInserted: number;
  coursesUpdated: number;
  notesInserted: number;
  notesUpdated: number;
  flashcardsInserted: number;
  flashcardsUpdated: number;
  harnessTasksInserted?: number;
  harnessTasksUpdated?: number;
  deadlinesInserted?: number;
  deadlinesUpdated?: number;
  changedRows?: number;
}): number {
  const detailed =
    report.coursesInserted +
    report.coursesUpdated +
    report.notesInserted +
    report.notesUpdated +
    report.flashcardsInserted +
    report.flashcardsUpdated +
    (report.harnessTasksInserted ?? 0) +
    (report.harnessTasksUpdated ?? 0) +
    (report.deadlinesInserted ?? 0) +
    (report.deadlinesUpdated ?? 0);
  // Legacy bundle imports report every changed row (including documents /
  // excerpts / annotations), which summary counters alone do not cover.
  return report.changedRows && report.changedRows > 0 ? report.changedRows : detailed;
}

// Large textbook PDFs on the first sync can take many minutes over Wi-Fi; keep
// the timeout generous so a healthy sync is never falsely timed out.
const NATIVE_SYNC_TIMEOUT_MS = 30 * 60_000;

function callNativeSync(
  bridge: NativeSyncBridge,
  baseUrl: string,
  localBundleJson: string,
  username: string,
  password: string,
  syncAttachments: boolean,
): Promise<NativeSyncPayload> {
  return new Promise((resolve, reject) => {
    const win = window as unknown as SyncWindow;
    const previous = win.__onNativeInkSynced;
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (previous) win.__onNativeInkSynced = previous;
      else delete win.__onNativeInkSynced;
      action();
    };
    const timer = window.setTimeout(() => {
      finish(() => reject(new Error("等待电脑端响应超时（30 分钟），请确认两台设备在同一 Wi-Fi 且电脑上的 NoteForge 正在运行")));
    }, NATIVE_SYNC_TIMEOUT_MS);
    win.__onNativeInkSynced = (rawJson: string) => {
      finish(() => {
        try {
          const payload = JSON.parse(rawJson) as NativeSyncPayload;
          if (payload.ok) resolve(payload);
          else reject(new Error(payload.error || "同步失败"));
        } catch {
          reject(new Error("电脑端返回了无法解析的同步结果"));
        }
      });
    };
    try {
      bridge.syncNativeAll?.(baseUrl, localBundleJson, username, password, syncAttachments);
    } catch (error) {
      finish(() => reject(error instanceof Error ? error : new Error(String(error))));
    }
  });
}

function isLocalHubUrl(url: string, info: LanSyncInfo | null): boolean {
  if (!info?.running) return false;
  try {
    const parsed = new URL(url);
    const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    if (port !== info.port) return false;
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") return true;
    return info.urls.some((item) => {
      try {
        return new URL(item).hostname === parsed.hostname;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

/** WebDAV 云存储同步：桌面与 Android 都走 Rust v2 引擎（Android 用 attohttpc，不依赖 curl）。 */
async function runCloudSyncOnce(): Promise<DeviceSyncResult> {
  const config = await api.getWebDavConfig();
  const baseUrl = config.url.trim();
  if (!baseUrl) {
    throw new Error("请先填写 WebDAV 云存储地址并保存");
  }

  // Desktop: if the configured address is this app's own LAN hub, the hub
  // already exchanges data with Android devices automatically; nothing to pull.
  let lanInfo: LanSyncInfo | null = null;
  try {
    lanInfo = await api.getLanSyncInfo();
  } catch {
    lanInfo = null;
  }
  if (isLocalHubUrl(baseUrl, lanInfo)) {
    const address = lanInfo?.urls[0] ?? baseUrl;
    return {
      ok: true,
      message: `电脑端局域网同步服务运行中（${address}）；平板填该地址和电脑上显示的 6 位配对码后会双向同步，无需手动拉取`,
      warnings: [],
      dataChanged: false,
    };
  }

  const res = await api.webdavSyncNow();
  const warningList = res.warnings ?? [];
  const changed = countBundleChanges(res.merge);
  const capturesDown = res.harnessCapturesDownloaded ?? 0;
  const clipsUp = res.clipFilesUploaded ?? 0;
  const clipsDown = res.clipFilesDownloaded ?? 0;
  const inkUp = res.inkFilesUploaded ?? 0;
  const inkDown = res.inkFilesDownloaded ?? 0;
  const dataChanged =
    changed > 0 ||
    res.downloadedFiles > 0 ||
    capturesDown > 0 ||
    clipsUp > 0 ||
    clipsDown > 0 ||
    inkUp > 0 ||
    inkDown > 0;
  const attachmentNote =
    res.syncAttachments === false
      ? `仅同步文字（本次跳过本机附件 ${res.skippedUploads ?? 0} 本、云端附件 ${res.skippedDownloads ?? 0} 本，可在设置→同步或书架单本「传云」/「下载」）`
      : `上传附件 ${res.uploadedFiles} 个，下载附件 ${res.downloadedFiles} 个`;
  const taskCount = (res.merge.harnessTasksInserted ?? 0) + (res.merge.harnessTasksUpdated ?? 0);
  const capNote =
    taskCount > 0 || (res.harnessCapturesUploaded ?? 0) > 0 || capturesDown > 0
      ? `，Harness 任务变更 ${taskCount} 条（截图传 ${res.harnessCapturesUploaded ?? 0} / 下 ${capturesDown}）`
      : "";
  const clipNote =
    clipsUp > 0 || clipsDown > 0 ? `，笔记截图 传 ${clipsUp} / 下 ${clipsDown}` : "";
  const deadlinesCount = (res.merge.deadlinesInserted ?? 0) + (res.merge.deadlinesUpdated ?? 0);
  const deadlineNote = deadlinesCount > 0 ? `、截止事项 ${deadlinesCount}` : "";
  return {
    ok: true,
    message: `云端同步完成（已合并 ${res.peersSynced} 台设备的变更流）：新增/更新课程 ${res.merge.coursesInserted + res.merge.coursesUpdated}、笔记 ${res.merge.notesInserted + res.merge.notesUpdated}、闪卡 ${res.merge.flashcardsInserted + res.merge.flashcardsUpdated}${deadlineNote}${capNote}${clipNote}，${attachmentNote}${(res.autoMergedFields ?? 0) > 0 ? `，自动合并 ${res.autoMergedFields} 处非冲突字段` : ""}${res.conflictsDetected > 0 ? `；发现 ${res.conflictsDetected} 个并发冲突，请在同步中心处理` : ""}${warningList.length > 0 ? `；${warningList.length} 项未完成：${warningList.slice(0, 2).join("；")}${warningList.length > 2 ? "…" : ""}` : ""}`,
    warnings: warningList,
    dataChanged,
  };
}

/** 局域网直连同步：Android 通过原生 HttpURLConnection 桥接与电脑端 8765 服务双向同步。 */
async function runLanSyncOnce(): Promise<DeviceSyncResult> {
  const config = await api.getLanClientConfig();
  const baseUrl = config.url.trim();
  if (!baseUrl) {
    throw new Error("请先填写电脑端局域网地址并保存（在电脑端「设置 → 同步」里查看）");
  }
  const win = window as unknown as SyncWindow;
  const bridge = win.NoteForgeNative;
  if (!bridge?.syncNativeAll) {
    throw new Error("当前端不支持作为局域网客户端同步，请在电脑端开启局域网服务后使用 WebDAV 云存储");
  }
  const bundle = await api.exportSyncBundle(null);
  let password = "";
  if (config.hasPassword) {
    try {
      password = (await api.getLanClientPassword()) ?? "";
    } catch {
      password = "";
    }
  }
  // v2.3.0：Android 局域网 / 云端 Hub 的原生同步沿用「同步 PDF / 图片附件」开关
  // （与 WebDAV 云存储同一个设置）：关闭 = 仅文字同步，原生侧不再拉取全量 PDF。
  let syncAttachments = true;
  try {
    const cloudConfig = await api.getWebDavConfig();
    syncAttachments = cloudConfig.syncAttachments !== false;
  } catch {
    syncAttachments = true;
  }
  const payload = await callNativeSync(
    bridge,
    baseUrl,
    JSON.stringify(bundle),
    "",
    password,
    syncAttachments,
  );
  let mergeNote = "";
  let exportWarnings: string[] = [];
  if (payload.remoteBundle && payload.remoteBundle.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(payload.remoteBundle) as SyncBundle;
      // 电脑端导出同步包时若有坏行（如文本编码异常）被跳过，会在这里带回提示，
      // 让用户知道是「部分异常数据被跳过」而不是整包同步失败。
      if (Array.isArray(parsed.exportWarnings)) {
        exportWarnings = parsed.exportWarnings.filter(
          (item): item is string => typeof item === "string" && item.trim().length > 0,
        );
      }
      const report = await api.importSyncBundle(parsed);
      const changed = countBundleChanges(report);
      if (changed > 0) {
        mergeNote = `，合并 ${changed} 条数据变更`;
      }
    } catch (error) {
      throw new Error(`合并电脑端数据失败：${errorMessage(error)}`);
    }
  }
  try {
    await api.markSyncFeedUploaded();
  } catch {
    // A failed cursor update must not fail an otherwise successful sync.
  }
  try {
    await emit("nf-sync-status-changed");
  } catch {
    // Event emission is best-effort (web preview has no Tauri event bus).
  }
  const capNote =
    (payload.captureUploaded ?? 0) > 0 || (payload.captureDownloaded ?? 0) > 0
      ? `，任务截图 上传 ${payload.captureUploaded ?? 0} / 下载 ${payload.captureDownloaded ?? 0}`
      : "";
  const clipNote =
    (payload.clipUploaded ?? 0) > 0 || (payload.clipDownloaded ?? 0) > 0
      ? `，笔记截图 上传 ${payload.clipUploaded ?? 0} / 下载 ${payload.clipDownloaded ?? 0}`
      : "";
  const warnNote =
    exportWarnings.length > 0
      ? `，注意：电脑端同步包有异常数据被跳过（${exportWarnings.slice(0, 2).join("；")}${exportWarnings.length > 2 ? "…" : ""}）`
      : "";
  return {
    ok: true,
    message: `局域网同步完成：${describeLanSyncDocs(payload, syncAttachments)}，笔迹 上传 ${payload.uploaded ?? 0} / 下载 ${payload.downloaded ?? 0}${capNote}${clipNote}${mergeNote}${warnNote}`,
    warnings: exportWarnings,
    dataChanged: true,
  };
}

let inflight: Promise<DeviceSyncResult> | null = null;

function runExclusive(task: () => Promise<DeviceSyncResult>): Promise<DeviceSyncResult> {
  if (!inflight) {
    inflight = task().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

/** 手动/自动云端同步入口（与局域网同步互不覆盖配置）。 */
export function runCloudSyncNow(): Promise<DeviceSyncResult> {
  return runExclusive(runCloudSyncOnce);
}

/** 手动局域网同步入口（仅 Android 客户端；桌面端由本机 hub 自动接收平板同步）。 */
export function runLanSyncNow(): Promise<DeviceSyncResult> {
  return runExclusive(runLanSyncOnce);
}

/**
 * Harness 队列中继同步（仅 Android 作为客户端时有意义）：自动选路——
 * 已配置局域网电脑地址时优先走局域网快传（含截图直传电脑，延迟最低），失败再回退 WebDAV 云端；
 * 未配置局域网地址但有云端地址时直接走云端。所有异常静默收敛为返回结果，供投递任务后即时推送调用。
 */
async function runLanPreferredInner(): Promise<DeviceSyncResult> {
  const [cloud, lan] = await Promise.all([
    api.getWebDavConfig(),
    api.getLanClientConfig().catch(() => ({ url: "", hasPassword: false })),
  ]);
  const hasLan = Boolean(lan.url.trim());
  const hasCloud = Boolean(cloud.url.trim());
  if (!hasLan && !hasCloud) {
    return { ok: false, message: "未配置同步通道", warnings: [], dataChanged: false };
  }
  if (hasLan) {
    try {
      return await runLanSyncOnce();
    } catch (lanErr) {
      if (hasCloud) return runCloudSyncOnce();
      throw lanErr;
    }
  }
  return runCloudSyncOnce();
}

export function runHarnessRelaySyncNow(): Promise<DeviceSyncResult> {
  return runExclusive(runLanPreferredInner);
}

/** 自动同步统一走「局域网优先快传，失败/不可用回退 WebDAV 云端」。 */
export function runSyncNow(): Promise<DeviceSyncResult> {
  return runExclusive(runLanPreferredInner);
}