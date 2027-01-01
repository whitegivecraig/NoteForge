/**
 * Android 完整备份的 SAF 导入 / 导出桥接。
 *
 * Android 上完整备份位于应用私有目录（`<data_dir>/backups/noteforge-backup-*`），
 * 普通用户无法通过文件管理器访问。这里通过 `MainActivity.NativeBridge` 调起系统
 * 文件选择器：
 * - `pickBackupFolder`：选择 Download 等位置的 `noteforge-backup-*` 文件夹（或存放多份
 *   备份的 backups 文件夹，由原生侧取最新一份），流式拷贝进私有 backups 目录；
 * - `pickBackupArchive`：选择 `noteforge-backup-*.zip` 压缩包，解压进私有 backups 目录；
 * - `exportBackupArchive`：把私有目录里的某份备份打包成 `.zip`，由用户选择保存位置
 *   （复用 `__onNativeFileSaved` 回调通道）。
 *
 * 所有文件搬运都在原生侧流式完成，不经过 WebView IPC，避免大备份触发内存 / 体积限制。
 * 导入完成后仍走 Rust 侧原有的 `list_backups` / `verify_backup` / `restore_backup`
 * 校验与恢复流程（恢复前照常自动创建安全快照）。
 */

interface NativeBackupBridge {
  pickBackupFolder?: (requestId: string) => void;
  pickBackupArchive?: (requestId: string) => void;
  exportBackupArchive?: (requestId: string, fileName: string) => void;
}

export function getNativeBackupBridge(): NativeBackupBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { NoteForgeNative?: NativeBackupBridge }).NoteForgeNative;
}

export function hasNativeBackupBridge(): boolean {
  const bridge = getNativeBackupBridge();
  return Boolean(
    bridge?.pickBackupFolder && bridge?.pickBackupArchive && bridge?.exportBackupArchive,
  );
}

export interface NativeBackupPickedOutcome {
  ok?: boolean;
  cancelled?: boolean;
  fileName?: string;
  error?: string;
}

export interface NativeBackupExportOutcome {
  saved: boolean;
  cancelled?: boolean;
  filename: string;
}

interface NativeSaveOutcome {
  ok?: boolean;
  cancelled?: boolean;
  filename?: string;
  error?: string;
}

/** 完整备份可能包含数 GB 的 PDF / 手写墨迹，给足拷贝与压缩时间。 */
const BACKUP_IO_TIMEOUT_MS = 60 * 60_000;

function newRequestId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function pickBackupNative(
  method: "pickBackupFolder" | "pickBackupArchive",
): Promise<NativeBackupPickedOutcome> {
  return new Promise<NativeBackupPickedOutcome>((resolve, reject) => {
    const bridge = getNativeBackupBridge();
    const invoke = bridge?.[method];
    if (!bridge || !invoke) {
      reject(new Error("当前设备不支持系统文件夹 / 文件选择器"));
      return;
    }
    const requestId = newRequestId(method === "pickBackupFolder" ? "bkdir" : "bkzip");
    const win = window as unknown as {
      __onNativeBackupPicked?: (id: string, rawJson: string) => void;
    };
    const prev = win.__onNativeBackupPicked;
    let settled = false;
    const cleanup = () => {
      if (prev) win.__onNativeBackupPicked = prev;
      else delete win.__onNativeBackupPicked;
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("读取备份超时，请重试"));
    }, BACKUP_IO_TIMEOUT_MS);

    win.__onNativeBackupPicked = (id: string, rawJson: string) => {
      if (id !== requestId) {
        prev?.(id, rawJson);
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      try {
        resolve(JSON.parse(rawJson) as NativeBackupPickedOutcome);
      } catch (err) {
        reject(err instanceof Error ? err : new Error("解析备份导入结果失败"));
      }
    };

    try {
      invoke.call(bridge, requestId);
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        reject(err instanceof Error ? err : new Error("打开系统选择器失败"));
      }
    }
  });
}

/** 从系统文件选择器选择一个备份文件夹并导入到应用本地备份列表。 */
export function pickBackupFolder(): Promise<NativeBackupPickedOutcome> {
  return pickBackupNative("pickBackupFolder");
}

/** 从系统文件选择器选择备份 .zip 压缩包并导入到应用本地备份列表。 */
export function pickBackupArchive(): Promise<NativeBackupPickedOutcome> {
  return pickBackupNative("pickBackupArchive");
}

/** 把本地备份列表里的某份备份打包为 .zip，保存到用户通过 SAF 选择的位置。 */
export function exportBackupToFile(fileName: string): Promise<NativeBackupExportOutcome> {
  const suggested = fileName.endsWith(".zip") ? fileName : `${fileName}.zip`;
  return new Promise<NativeBackupExportOutcome>((resolve, reject) => {
    const bridge = getNativeBackupBridge();
    if (!bridge?.exportBackupArchive) {
      reject(new Error("当前设备不支持系统文件保存"));
      return;
    }
    const requestId = newRequestId("bkexp");
    const win = window as unknown as {
      __onNativeFileSaved?: (id: string, rawJson: string) => void;
    };
    const prev = win.__onNativeFileSaved;
    let settled = false;
    const cleanup = () => {
      if (prev) win.__onNativeFileSaved = prev;
      else delete win.__onNativeFileSaved;
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("导出备份超时，请重试"));
    }, BACKUP_IO_TIMEOUT_MS);

    win.__onNativeFileSaved = (id: string, rawJson: string) => {
      if (id !== requestId) {
        prev?.(id, rawJson);
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      try {
        const parsed = JSON.parse(rawJson) as NativeSaveOutcome;
        if (parsed.ok) {
          resolve({ saved: true, filename: parsed.filename || suggested });
        } else if (parsed.cancelled) {
          resolve({ saved: false, cancelled: true, filename: suggested });
        } else {
          reject(new Error(parsed.error || "导出备份失败"));
        }
      } catch (err) {
        reject(err instanceof Error ? err : new Error("解析导出结果失败"));
      }
    };

    try {
      bridge.exportBackupArchive(requestId, fileName);
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        reject(err instanceof Error ? err : new Error("打开系统保存对话框失败"));
      }
    }
  });
}
