/**
 * Cross-platform file export helper.
 *
 * - Desktop (Windows WebView2 / browsers): triggers `<a download>` with a Blob URL.
 * - Android APK: `<a download>` on `blob:` URLs is ignored by Android WebView unless
 *   bridged to SAF (`ACTION_CREATE_DOCUMENT`). Delegates to
 *   `NoteForgeNative.saveExportFile(requestId, filename, mimeType, base64)` when present.
 */

interface NativeExportBridge {
  saveExportFile?: (
    requestId: string,
    filename: string,
    mimeType: string,
    base64Data: string,
  ) => void;
}

interface NativeSaveOutcome {
  ok?: boolean;
  cancelled?: boolean;
  filename?: string;
  error?: string;
}

function getNativeExportBridge(): NativeExportBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { NoteForgeNative?: NativeExportBridge }).NoteForgeNative;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export interface SaveExportResult {
  saved: boolean;
  cancelled?: boolean;
  filename: string;
}

export async function saveExportBlob(
  blob: Blob,
  filename: string,
): Promise<SaveExportResult> {
  const bridge = getNativeExportBridge();
  if (bridge?.saveExportFile) {
    const buffer = await blob.arrayBuffer();
    const base64 = arrayBufferToBase64(buffer);
    const mimeType = blob.type || "application/octet-stream";
    const requestId = `exp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    return new Promise<SaveExportResult>((resolve, reject) => {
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
        reject(new Error("保存文件超时，请重试"));
      }, 120_000);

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
            resolve({ saved: true, filename: parsed.filename || filename });
          } else if (parsed.cancelled) {
            resolve({ saved: false, cancelled: true, filename });
          } else {
            reject(new Error(parsed.error || "保存文件失败"));
          }
        } catch (err) {
          reject(err instanceof Error ? err : new Error("解析保存结果失败"));
        }
      };

      try {
        bridge.saveExportFile?.(requestId, filename, mimeType, base64);
      } catch (err) {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          cleanup();
          reject(err instanceof Error ? err : new Error("调用系统保存失败"));
        }
      }
    });
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { saved: true, filename };
}
