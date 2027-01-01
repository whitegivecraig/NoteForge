import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  type BackupEntry,
  type BackupResult,
  type BackupVerifyReport,
  type DocumentItem,
  type LanSyncInfo,
  type PruneReport,
  type SelfTestReport,
} from "../lib/api";
import { errorDetail, errorMessage, formatBytes } from "../lib/format";
import {
  exportBackupToFile,
  hasNativeBackupBridge,
  pickBackupArchive,
  pickBackupFolder,
} from "../lib/androidBackup";
import { runCloudSyncNow, runLanSyncNow } from "../lib/webdavSync";
import { buildLanQrPayload, qrSvgPath } from "../lib/qrCode";
import { diagnoseLanPairing, type LanSelfCheckResult } from "../lib/lanDiagnose";

/** 后端 `nf-sync-progress` 事件载荷（Rust 侧 SyncProgress，camelCase） */
interface SyncProgressPayload {
  text: string;
  fileDone: number;
  fileTotal: number;
  bytesDone: number;
  bytesTotal: number;
}
import {
  CheckIcon,
  DatabaseIcon,
  LoaderIcon,
  PlayIcon,
  RefreshIcon,
  ShieldCheckIcon,
  XIcon,
} from "./Icons";

/* ------------------------------------------------------------------------- */
/* 设置 → 备份与导出                                                          */
/* ------------------------------------------------------------------------- */

interface BackupExportPanelProps {
  onBackup?: () => Promise<BackupResult | null | void>;
  onListBackups?: () => Promise<BackupEntry[]>;
  onRestoreBackup?: (fileName: string) => Promise<void>;
  onVerifyBackup?: (fileName: string) => Promise<BackupVerifyReport>;
  onPruneBackups?: (keepN: number, dryRun: boolean) => Promise<PruneReport>;
  onExportMarkdown?: () => Promise<void>;
  onExportSprintPack?: () => Promise<void>;
  onExportSync?: () => Promise<void>;
  onImportSync?: (file: File) => Promise<void>;
  backingUp?: boolean;
  restoring?: boolean;
  exporting?: boolean;
  syncing?: boolean;
  /** 当前平台（`android` 时启用 SAF 完整备份导入 / 导出）。 */
  platform?: string;
}

type VerifyState = { status: "running" | "ok" | "fail"; text: string };
type BackupTransferBusy = null | "import-folder" | "import-zip" | "export";

export function BackupExportPanel({
  onBackup,
  onListBackups,
  onRestoreBackup,
  onVerifyBackup,
  onPruneBackups,
  onExportMarkdown,
  onExportSprintPack,
  onExportSync,
  onImportSync,
  backingUp = false,
  restoring = false,
  exporting = false,
  syncing = false,
  platform,
}: BackupExportPanelProps) {
  const syncFileInputRef = useRef<HTMLInputElement | null>(null);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [confirmFile, setConfirmFile] = useState<string | null>(null);
  const [verifyStates, setVerifyStates] = useState<Record<string, VerifyState>>({});
  const [keepN, setKeepN] = useState(3);
  const [prunePlan, setPrunePlan] = useState<PruneReport | null>(null);
  const [pruneBusy, setPruneBusy] = useState(false);
  const [pruneError, setPruneError] = useState<string | null>(null);
  const [transferBusy, setTransferBusy] = useState<BackupTransferBusy>(null);
  const [transferNotice, setTransferNotice] = useState<{
    kind: "info" | "ok" | "error";
    text: string;
  } | null>(null);
  const nativeBackupReady = platform === "android" && hasNativeBackupBridge();

  const refreshBackups = async () => {
    if (!onListBackups) return;
    setLoadingBackups(true);
    try {
      const list = await onListBackups();
      setBackups(list);
    } catch {
      // error toast is surfaced by the parent handler
    } finally {
      setLoadingBackups(false);
    }
  };

  const toggleBackups = async () => {
    if (backupsOpen) {
      setBackupsOpen(false);
      setConfirmFile(null);
      setPrunePlan(null);
      setPruneError(null);
      return;
    }
    if (!onListBackups) return;
    setBackupsOpen(true);
    setVerifyStates({});
    await refreshBackups();
  };

  const handleVerify = async (fileName: string) => {
    if (!onVerifyBackup) return;
    setVerifyStates((prev) => ({
      ...prev,
      [fileName]: { status: "running", text: "正在校验数据库与全部附件…" },
    }));
    try {
      const report = await onVerifyBackup(fileName);
      setVerifyStates((prev) => ({
        ...prev,
        [fileName]: report.ok
          ? {
              status: "ok",
              text: `校验通过 · ${report.checkedFiles} 个文件（${formatBytes(report.checkedBytes)}）完整无损`,
            }
          : {
              status: "fail",
              text: `校验失败：${report.problems.slice(0, 2).join("；")}${
                report.problems.length > 2 ? ` 等 ${report.problems.length} 项` : ""
              }`,
            },
      }));
    } catch (error) {
      setVerifyStates((prev) => ({
        ...prev,
        [fileName]: { status: "fail", text: `校验失败：${errorMessage(error)}` },
      }));
    }
  };

  const handlePrunePreview = async () => {
    if (!onPruneBackups) return;
    setPruneBusy(true);
    setPruneError(null);
    setConfirmFile(null);
    try {
      const plan = await onPruneBackups(keepN, true);
      setPrunePlan(plan);
    } catch (error) {
      setPruneError(errorMessage(error));
    } finally {
      setPruneBusy(false);
    }
  };

  const handlePruneConfirm = async () => {
    if (!onPruneBackups) return;
    setPruneBusy(true);
    setPruneError(null);
    try {
      const res = await onPruneBackups(keepN, false);
      setPrunePlan(null);
      setConfirmFile(null);
      setVerifyStates({});
      if (res.problems.length > 0) setPruneError(res.problems.join("；"));
      await refreshBackups();
    } catch (error) {
      setPruneError(errorMessage(error));
    } finally {
      setPruneBusy(false);
    }
  };

  const handleSyncFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file && onImportSync) void onImportSync(file);
    input.value = "";
  };

  const finishImportedBackup = async (fileName: string) => {
    setBackupsOpen(true);
    setVerifyStates({});
    setConfirmFile(null);
    setPrunePlan(null);
    setPruneError(null);
    await refreshBackups();
    setConfirmFile(fileName);
    setTransferNotice({
      kind: "ok",
      text: `已把备份 ${fileName} 导入本地备份列表并开始校验，请核对下方列表后点「确认覆盖恢复」。`,
    });
    void handleVerify(fileName);
  };

  const handlePickBackup = async (mode: "folder" | "zip") => {
    if (transferBusy || restoring || backingUp) return;
    setTransferBusy(mode === "folder" ? "import-folder" : "import-zip");
    setTransferNotice({
      kind: "info",
      text:
        mode === "folder"
          ? "请在系统选择器中选择 noteforge-backup-… 文件夹（也可直接选择存放备份的 backups 文件夹）…"
          : "请在系统选择器中选择备份 .zip 压缩包…",
    });
    try {
      const picked = mode === "folder" ? await pickBackupFolder() : await pickBackupArchive();
      if (picked.cancelled) {
        setTransferNotice(null);
        return;
      }
      if (!picked.ok || !picked.fileName) throw new Error(picked.error || "读取备份失败");
      await finishImportedBackup(picked.fileName);
    } catch (error) {
      setTransferNotice({ kind: "error", text: `导入完整备份失败：${errorMessage(error)}` });
    } finally {
      setTransferBusy(null);
    }
  };

  const handleExportBundleToFile = async (fileName: string) => {
    if (transferBusy || restoring) return;
    setTransferBusy("export");
    setTransferNotice({ kind: "info", text: `正在导出 ${fileName} 为压缩包…` });
    try {
      const out = await exportBackupToFile(fileName);
      if (out.cancelled) {
        setTransferNotice({ kind: "info", text: "已取消导出" });
        return;
      }
      setTransferNotice({ kind: "ok", text: `已导出到 ${out.filename}（${fileName}）` });
    } catch (error) {
      setTransferNotice({ kind: "error", text: `导出完整备份失败：${errorMessage(error)}` });
    } finally {
      setTransferBusy(null);
    }
  };

  const handleExportFreshBackup = async () => {
    if (transferBusy || backingUp || restoring || !onBackup) return;
    setTransferBusy("export");
    setTransferNotice({ kind: "info", text: "正在生成新的完整备份…" });
    try {
      const result = await onBackup();
      if (!result || !result.path) throw new Error("创建完整备份失败");
      const fileName = result.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
      if (!fileName) throw new Error("无法确定刚创建的备份名称");
      if (onListBackups && backupsOpen) await refreshBackups();
      setTransferNotice({ kind: "info", text: "请选择保存位置（.zip）…" });
      const out = await exportBackupToFile(fileName);
      if (out.cancelled) {
        setTransferNotice({
          kind: "info",
          text: "已取消导出（新备份仍保存在本地备份列表里，可在列表中再次导出）",
        });
        return;
      }
      setTransferNotice({ kind: "ok", text: `已导出到 ${out.filename}` });
    } catch (error) {
      setTransferNotice({ kind: "error", text: `导出完整备份失败：${errorMessage(error)}` });
    } finally {
      setTransferBusy(null);
    }
  };

  const describeEntry = (b: BackupEntry): string => {
    const parts = [`Schema v${b.schemaVersion}`, formatBytes(b.bytes)];
    if (b.kind === "premigrate") {
      parts.push("迁移前快照 · 仅数据库");
    } else if (b.kind === "legacy") {
      parts.push("旧版仅数据库");
    } else if (b.attachmentCount > 0) {
      const detail: string[] = [];
      const libraryCount = Math.max(0, b.attachmentCount - b.clipCount - b.inkCount);
      if (libraryCount > 0) detail.push(`附件 ${libraryCount}`);
      if (b.clipCount > 0) detail.push(`截图 ${b.clipCount}`);
      if (b.inkCount > 0) detail.push(`手写 ${b.inkCount}`);
      parts.push(`含 ${b.attachmentCount} 个附件${detail.length ? `（${detail.join(" · ")}）` : ""}`);
    } else {
      parts.push("无附件");
    }
    return parts.join(" · ");
  };

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="settings-backup-heading">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-600/10 text-emerald-700">
          <ShieldCheckIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h2
            id="settings-backup-heading"
            className="font-display text-lg font-bold leading-tight text-ink-900"
          >
            本地备份与导出
          </h2>
          <p className="mt-0.5 text-xs text-ink-400">
            数据全部保存在本机，可随时备份、恢复或导出为 Markdown
          </p>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-ink-900/[0.07] bg-paper-50/50 px-3 py-3">
        <div className="mb-2.5 rounded-lg border border-ink-900/10 bg-paper-50/80 px-2.5 py-2 text-meta leading-relaxed text-ink-600">
          <p>
            <strong className="text-ink-800">完整备份（整机迁移包）：</strong>
            自动打包 SQLite 数据库（课程、笔记、闪卡、批注、摘录与 AI 对话）、
            <code className="mx-0.5 rounded bg-ink-900/[0.06] px-1 font-mono text-meta">
              library/
            </code>
            全部原始 PDF/图片附件、
            <code className="mx-0.5 rounded bg-ink-900/[0.06] px-1 font-mono text-meta">
              clips/
            </code>
            截图笔记原图、
            <code className="mx-0.5 rounded bg-ink-900/[0.06] px-1 font-mono text-meta">
              noteforge_ink/
            </code>
            手写墨迹，以及校验清单
            <code className="mx-0.5 rounded bg-ink-900/[0.06] px-1 font-mono text-meta">
              manifest.json
            </code>
            ；未变更的附件在备份间硬链接复用，不会重复占用磁盘；恢复前自动校验完整性。
          </p>
          <p className="mt-1">
            <strong className="text-ink-800">轻量同步包（JSON）：</strong>
            仅包含课程、笔记、闪卡、复习日志、文档记录、摘录与手写/高亮批注，适合跨设备增量合并，
            <span className="font-semibold text-vermilion-600">
              不含 PDF 附件文件本体与 AI 对话
            </span>
            。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {onBackup && (
            <button
              type="button"
              onClick={() => void onBackup()}
              disabled={backingUp || restoring}
              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
            >
              {backingUp ? "备份中…" : "完整备份"}
            </button>
          )}
          {onListBackups && onRestoreBackup && (
            <button
              type="button"
              onClick={() => void toggleBackups()}
              disabled={restoring}
              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
            >
              {restoring ? "恢复中…" : backupsOpen ? "收起备份" : "恢复完整备份"}
            </button>
          )}
          {onExportMarkdown && (
            <button
              type="button"
              onClick={() => void onExportMarkdown()}
              disabled={exporting}
              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
            >
              {exporting ? "导出中…" : "导出 Markdown"}
            </button>
          )}
          {onExportSprintPack && (
            <button
              type="button"
              onClick={() => void onExportSprintPack()}
              disabled={exporting}
              className="rounded-lg border border-amber-500/35 bg-amber-400/15 px-2.5 py-1 text-meta font-semibold text-amber-800 transition hover:bg-amber-400/25 disabled:opacity-60"
            >
              {exporting ? "生成中…" : "考前急救包"}
            </button>
          )}
          {onExportSync && (
            <button
              type="button"
              onClick={() => void onExportSync()}
              disabled={syncing}
              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
            >
              {syncing ? "同步中…" : "导出轻量同步包"}
            </button>
          )}
          {onImportSync && (
            <>
              <button
                type="button"
                onClick={() => syncFileInputRef.current?.click()}
                disabled={syncing}
                className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
              >
                {syncing ? "同步中…" : "导入轻量同步包"}
              </button>
              <input
                ref={syncFileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                disabled={syncing}
                onChange={handleSyncFileChange}
              />
            </>
          )}
        </div>

        {nativeBackupReady && (
          <div
            data-testid="android-backup-transfer"
            className="mt-2.5 rounded-xl border border-ink-900/10 bg-paper-50/80 px-2.5 py-2"
          >
            <p className="text-meta leading-relaxed text-ink-500">
              Android 端完整备份默认保存在应用私有目录。可用系统文件选择器把 Download
              等位置的{" "}
              <code className="rounded bg-ink-900/[0.06] px-1 font-mono text-meta">
                noteforge-backup-*
              </code>{" "}
              文件夹或 .zip 压缩包导入恢复，也可把完整备份导出为 .zip 保存到任意位置。
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="backup-import-folder"
                disabled={transferBusy !== null || restoring || backingUp}
                onClick={() => void handlePickBackup("folder")}
                className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
              >
                {transferBusy === "import-folder" ? "读取中…" : "从文件夹恢复…"}
              </button>
              <button
                type="button"
                data-testid="backup-import-zip"
                disabled={transferBusy !== null || restoring || backingUp}
                onClick={() => void handlePickBackup("zip")}
                className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
              >
                {transferBusy === "import-zip" ? "读取中…" : "从压缩包恢复…"}
              </button>
              {onBackup && (
                <button
                  type="button"
                  data-testid="backup-export-fresh"
                  disabled={transferBusy !== null || restoring || backingUp}
                  onClick={() => void handleExportFreshBackup()}
                  className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
                >
                  {transferBusy === "export" ? "导出中…" : "导出完整备份到…"}
                </button>
              )}
            </div>
            {transferNotice && (
              <p
                data-testid="backup-transfer-notice"
                className={
                  transferNotice.kind === "error"
                    ? "mt-1.5 text-meta text-vermilion-600"
                    : transferNotice.kind === "ok"
                      ? "mt-1.5 text-meta text-emerald-700"
                      : "mt-1.5 text-meta text-ink-400"
                }
              >
                {transferNotice.text}
              </p>
            )}
          </div>
        )}

        {backupsOpen && onRestoreBackup && (
          <div className="mt-3 rounded-xl border border-ink-900/10 bg-paper-50/80 p-3">
            <p className="text-xs font-semibold text-ink-800">
              选择本地备份恢复（恢复前将自动创建安全快照）
            </p>
            {onPruneBackups && backups.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <label className="flex items-center gap-1 text-meta text-ink-600">
                  保留最近
                  <select
                    data-testid="backup-keep-n"
                    value={keepN}
                    disabled={pruneBusy || restoring}
                    onChange={(e) => {
                      setKeepN(Number(e.target.value));
                      setPrunePlan(null);
                      setPruneError(null);
                    }}
                    className="rounded border border-ink-900/15 bg-paper-50 px-1.5 py-0.5 text-meta text-ink-700 disabled:opacity-60"
                  >
                    {[1, 2, 3, 5, 10].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  份
                </label>
                <button
                  type="button"
                  data-testid="backup-prune-button"
                  disabled={pruneBusy || restoring}
                  onClick={() => void handlePrunePreview()}
                  className="rounded border border-ink-900/15 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-60"
                >
                  {pruneBusy ? "处理中…" : "清理旧备份"}
                </button>
                <span className="text-meta text-ink-400">
                  未变附件在备份间硬链接复用，不重复占空间；迁移前快照始终保留
                </span>
              </div>
            )}
            {pruneError && (
              <p data-testid="backup-prune-error" className="mt-1.5 text-meta text-vermilion-600">
                清理旧备份：{pruneError}
              </p>
            )}
            {prunePlan && (
              <div
                data-testid="backup-prune-preview"
                className="mt-2 rounded-lg border border-amber-500/35 bg-amber-400/10 px-2.5 py-2 text-meta text-ink-700"
              >
                {prunePlan.removed.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p>
                      没有可清理的旧备份（已保留最近 {prunePlan.kept} 份
                      {prunePlan.skippedPremigrate > 0
                        ? `，${prunePlan.skippedPremigrate} 份迁移前快照始终保留`
                        : ""}
                      ）。
                    </p>
                    <button
                      type="button"
                      onClick={() => setPrunePlan(null)}
                      className="rounded border border-ink-900/15 px-2 py-1 text-meta text-ink-600"
                    >
                      知道了
                    </button>
                  </div>
                ) : (
                  <>
                    <p>
                      将删除 <strong>{prunePlan.removed.length}</strong> 份较旧备份，释放约{" "}
                      <strong>{formatBytes(prunePlan.freedBytes)}</strong>；保留最近{" "}
                      {prunePlan.keepN} 份
                      {prunePlan.skippedPremigrate > 0
                        ? `与 ${prunePlan.skippedPremigrate} 份迁移前快照`
                        : ""}
                      。
                    </p>
                    <ul className="mt-1 space-y-0.5 font-mono text-meta text-ink-500">
                      {prunePlan.removed.map((r) => (
                        <li key={r.fileName} className="truncate">
                          {r.fileName} · 释放 {formatBytes(r.freedBytes)}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="backup-prune-confirm"
                        disabled={pruneBusy}
                        onClick={() => void handlePruneConfirm()}
                        className="rounded bg-vermilion-500 px-2 py-1 text-meta font-semibold text-white hover:bg-vermilion-600 disabled:opacity-60"
                      >
                        {pruneBusy ? "清理中…" : "确认清理"}
                      </button>
                      <button
                        type="button"
                        data-testid="backup-prune-cancel"
                        disabled={pruneBusy}
                        onClick={() => setPrunePlan(null)}
                        className="rounded border border-ink-900/15 px-2 py-1 text-meta text-ink-600"
                      >
                        取消
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
            {loadingBackups ? (
              <p className="mt-2 text-xs text-ink-400">正在加载备份列表…</p>
            ) : backups.length === 0 ? (
              <p className="mt-2 text-body text-ink-400">暂无可用的本地备份文件。</p>
            ) : (
              <ul
                data-testid="backup-list"
                className="mt-2 max-h-52 space-y-1.5 overflow-y-auto"
              >
                {backups.map((b) => {
                  const verify = verifyStates[b.fileName];
                  return (
                    <li
                      key={b.fileName}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-900/[0.08] bg-paper-50 px-2.5 py-1.5 text-meta"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono font-medium text-ink-800">{b.fileName}</p>
                        <p className="text-meta text-ink-400">{describeEntry(b)}</p>
                        {verify && (
                          <p
                            data-testid={`backup-verify-result-${b.fileName}`}
                            className={
                              verify.status === "ok"
                                ? "text-meta text-emerald-700"
                                : verify.status === "fail"
                                  ? "text-meta text-vermilion-600"
                                  : "text-meta text-ink-400"
                            }
                          >
                            {verify.status === "ok" ? "✓ " : verify.status === "fail" ? "✗ " : ""}
                            {verify.text}
                          </p>
                        )}
                      </div>
                      {confirmFile === b.fileName ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            data-testid={`backup-confirm-${b.fileName}`}
                            disabled={restoring}
                            onClick={() => {
                              void onRestoreBackup(b.fileName)
                                .then(() => {
                                  setConfirmFile(null);
                                  setBackupsOpen(false);
                                  setTransferNotice(null);
                                })
                                .catch(() => {
                                  // error toast is surfaced by the parent handler
                                });
                            }}
                            className="rounded bg-vermilion-500 px-2 py-1 text-meta font-semibold text-white hover:bg-vermilion-600 disabled:opacity-60"
                          >
                            确认覆盖恢复
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmFile(null)}
                            className="rounded border border-ink-900/15 px-2 py-1 text-meta text-ink-600"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {onVerifyBackup && (
                            <button
                              type="button"
                              data-testid={`backup-verify-${b.fileName}`}
                              disabled={restoring || verify?.status === "running"}
                              onClick={() => void handleVerify(b.fileName)}
                              className="rounded border border-ink-900/15 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-60"
                            >
                              {verify?.status === "running" ? "校验中…" : "校验"}
                            </button>
                          )}
                          {nativeBackupReady && b.kind === "bundle" && (
                            <button
                              type="button"
                              data-testid={`backup-export-${b.fileName}`}
                              disabled={transferBusy !== null || restoring || backingUp}
                              onClick={() => void handleExportBundleToFile(b.fileName)}
                              className="rounded border border-ink-900/15 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-60"
                            >
                              {transferBusy === "export" ? "导出中…" : "导出到…"}
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid={`backup-restore-${b.fileName}`}
                            disabled={restoring}
                            onClick={() => setConfirmFile(b.fileName)}
                            className="rounded border border-ink-900/15 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                          >
                            恢复此版本
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------- */
/* 设置 → 同步（局域网直连 + WebDAV）                                           */
/* ------------------------------------------------------------------------- */

/** PDF / 图片附件只认 library/ 目录里的文件（手写本 scratch:// 与外部路径不参与云附件）。 */
function isLibraryDocument(doc: DocumentItem): boolean {
  return /[\\/]library[\\/][^\\/]+$/.test(doc.filePath);
}

interface SyncSettingsPanelProps {
  onSyncCompleted?: () => void | Promise<void>;
  platform?: string;
  autoSyncEnabled?: boolean;
  onAutoSyncChange?: (enabled: boolean) => void;
  autoSyncStatus?: { state: "idle" | "syncing" | "ok" | "error"; text: string } | null;
}

export function SyncSettingsPanel({
  onSyncCompleted,
  platform,
  autoSyncEnabled = false,
  onAutoSyncChange,
  autoSyncStatus,
}: SyncSettingsPanelProps) {
  const onSyncCompletedRef = useRef(onSyncCompleted);
  onSyncCompletedRef.current = onSyncCompleted;

  const [davUrl, setDavUrl] = useState("");
  const [davUser, setDavUser] = useState("");
  const [davPass, setDavPass] = useState("");
  const davUrlInputRef = useRef<HTMLInputElement | null>(null);
  const [davPresetHint, setDavPresetHint] = useState<string | null>(null);
  const [davPresetFocus, setDavPresetFocus] = useState(0);
  useLayoutEffect(() => {
    if (davPresetFocus === 0) return;
    const input = davUrlInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [davPresetFocus]);
  const applyWebDavPreset = (presetId: "jianguoyun" | "alist" | "nextcloud") => {
    // 只填入地址，不覆盖用户已填的账号 / 密码
    if (presetId === "jianguoyun") {
      setDavUrl("https://dav.jianguoyun.com/dav/");
      setDavPresetHint(
        "坚果云密码请填写官网『安全选项 → 第三方应用管理』生成的应用密码，而非登录密码",
      );
      return;
    }
    if (presetId === "alist") {
      setDavUrl("http://127.0.0.1:5244/dav/");
      setDavPresetHint("局域网平板同步时请将 127.0.0.1 改为电脑局域网 IP");
      return;
    }
    setDavUrl("https://你的域名/remote.php/dav/files/用户名/");
    setDavPresetHint("将占位域名与用户名替换为你的 Nextcloud / 自建 WebDAV 地址后保存");
    const input = davUrlInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
    setDavPresetFocus((n) => n + 1);
  };
  const [davHasPass, setDavHasPass] = useState(false);
  const [davSaving, setDavSaving] = useState(false);
  const [davSyncing, setDavSyncing] = useState(false);
  const [davNotice, setDavNotice] = useState<string | null>(null);
  const [davProgress, setDavProgress] = useState<SyncProgressPayload | null>(null);
  const [davWarnings, setDavWarnings] = useState<string[]>([]);
  const [davSyncAttachments, setDavSyncAttachments] = useState(true);
  const [davAttachSaving, setDavAttachSaving] = useState(false);
  const [davDocs, setDavDocs] = useState<DocumentItem[]>([]);
  /** 单本附件在云端的已上传状态（docId → 云端已有）；尚未查到时按未知处理（不显示「云端已有」）。 */
  const [cloudPresence, setCloudPresence] = useState<Record<string, boolean>>({});
  const cloudPresenceAtRef = useRef(0);
  const cloudPresenceBusyRef = useRef(false);
  const [attachBusyId, setAttachBusyId] = useState<string | null>(null);
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const [lanInfo, setLanInfo] = useState<LanSyncInfo | null>(null);
  const [lanBusy, setLanBusy] = useState(false);
  const [lanDiscovering, setLanDiscovering] = useState(false);
  const lanDiscoveringRef = useRef(false);
  const lanDiscoverTimerRef = useRef<number | null>(null);
  const [lanConfirmOpen, setLanConfirmOpen] = useState(false);
  const [lanNotice, setLanNotice] = useState<string | null>(null);
  const lanCopyTimerRef = useRef<number | null>(null);
  // 局域网客户端配置与 WebDAV 云配置独立保存，可同时启用、互不覆盖。
  const [lanClientUrl, setLanClientUrl] = useState("");
  const [lanClientPass, setLanClientPass] = useState("");
  const [lanClientHasPass, setLanClientHasPass] = useState(false);
  const [lanClientSaving, setLanClientSaving] = useState(false);
  const [lanClientSyncing, setLanClientSyncing] = useState(false);
  const [lanClientNotice, setLanClientNotice] = useState<string | null>(null);
  // v2.5.0 NF-037：局域网配对自检结果（null = 尚未点开）
  const [lanSelfCheck, setLanSelfCheck] = useState<LanSelfCheckResult | null>(null);
  const [lanClientSelfCheck, setLanClientSelfCheck] = useState<LanSelfCheckResult | null>(null);

  // 订阅后端同步进度（上传/下载第几个附件、已传字节），没打开本面板时无人监听，事件自动丢弃。
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listen<SyncProgressPayload>("nf-sync-progress", (event) => {
      setDavProgress(event.payload);
    })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // Android 端「搜索电脑」：原生 UDP 广播结果经 window.__onLanDiscovered 回调进来。
  useEffect(() => {
    const win = window as unknown as {
      __onLanDiscovered?: (raw: string) => void;
    };
    const previous = win.__onLanDiscovered;
    win.__onLanDiscovered = (raw: string) => {
      if (lanDiscoverTimerRef.current !== null) {
        window.clearTimeout(lanDiscoverTimerRef.current);
        lanDiscoverTimerRef.current = null;
      }
      lanDiscoveringRef.current = false;
      setLanDiscovering(false);
      let servers: Array<{ url: string; port?: number; version?: string }> = [];
      try {
        const parsed = JSON.parse(raw) as { servers?: typeof servers };
        servers = parsed.servers ?? [];
      } catch {
        servers = [];
      }
      if (servers.length === 0) {
        setLanClientNotice("没有搜索到电脑：请确认电脑端已开启局域网同步、两台设备连同一个 Wi-Fi，或手动填写电脑上显示的地址");
        return;
      }
      setLanClientUrl(servers[0].url);
      setLanClientNotice(
        servers.length > 1
          ? `发现 ${servers.length} 台电脑，已填入 ${servers[0].url}；不对就改成另一台，再填 6 位配对码`
          : `已发现电脑 ${servers[0].url}：填入电脑上显示的 6 位配对码后点保存 / 立即局域网同步`,
      );
    };
    return () => {
      if (lanDiscoverTimerRef.current !== null) window.clearTimeout(lanDiscoverTimerRef.current);
      if (previous) win.__onLanDiscovered = previous;
      else delete win.__onLanDiscovered;
    };
  }, []);

  useEffect(
    () => () => {
      if (lanCopyTimerRef.current !== null) window.clearTimeout(lanCopyTimerRef.current);
    },
    [],
  );

  // Pairing setup means typing a 6-digit code on a tablet keyboard, so both the
  // address and the code get a one-tap copy with inline feedback.
  const copyLanValue = async (label: string, value: string) => {
    if (lanCopyTimerRef.current !== null) window.clearTimeout(lanCopyTimerRef.current);
    let ok = false;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(value);
      ok = true;
    } catch {
      ok = false;
    }
    setLanNotice(ok ? `${label}已复制：${value}` : `复制失败，请手动抄下${label}`);
    lanCopyTimerRef.current = window.setTimeout(() => setLanNotice(null), 2500);
  };

  const refreshCloudPresence = async (force = false) => {
    if (cloudPresenceBusyRef.current) return;
    if (!force && Date.now() - cloudPresenceAtRef.current < 30_000) return;
    cloudPresenceBusyRef.current = true;
    cloudPresenceAtRef.current = Date.now();
    try {
      const list = await api.webdavCloudPresence();
      if (!Array.isArray(list)) return;
      const map: Record<string, boolean> = {};
      for (const item of list) map[item.documentId] = item.inCloud === true;
      setCloudPresence(map);
    } catch {
      // 云端状态查不到（离线 / 旧版后端 / 预览环境）时保持未知，不影响同步与传云
    } finally {
      cloudPresenceBusyRef.current = false;
    }
  };

  useEffect(() => {
    api
      .getWebDavConfig()
      .then((cfg) => {
        setDavUrl(cfg.url);
        setDavUser(cfg.username);
        setDavHasPass(cfg.hasPassword);
        setDavSyncAttachments(cfg.syncAttachments !== false);
        if (cfg.url.trim()) void refreshCloudPresence();
      })
      .catch(() => {
        // ignore in non-tauri preview
      });
    api
      .listDocuments(null)
      .then((list) => setDavDocs(list.filter(isLibraryDocument)))
      .catch(() => {
        // documents list is optional here (preview / boot failures)
      });
    api
      .getLanClientConfig()
      .then((cfg) => {
        setLanClientUrl(cfg.url);
        setLanClientHasPass(cfg.hasPassword);
      })
      .catch(() => {
        // preview / non-tauri environment
      });
    api
      .getLanSyncInfo()
      .then((info) => {
        if (info && typeof info === "object") setLanInfo(info);
      })
      .catch(() => {
        // Android / preview has no local hub; keep lanInfo null.
      });
  }, []);

  const refreshDavDocs = async () => {
    try {
      const list = await api.listDocuments(null);
      setDavDocs(list.filter(isLibraryDocument));
    } catch {
      // keep the previous list; the transfer itself already reported its result
    }
  };

  const handleToggleAttachments = async (next: boolean) => {
    if (davAttachSaving) return;
    setDavAttachSaving(true);
    setAttachNotice(null);
    try {
      const saved = await api.setWebdavSyncAttachments(next);
      const enabled = saved.syncAttachments !== false;
      setDavSyncAttachments(enabled);
      setAttachNotice(
        enabled
          ? "已开启附件同步：下次同步会自动上传 / 下载 PDF、图片附件"
          : "已切换为仅同步文字：PDF / 图片附件不再自动上传或下载，可在下方对单本点「传云」/「下载」",
      );
    } catch (e) {
      setAttachNotice(`切换失败：${errorMessage(e)}`);
    } finally {
      setDavAttachSaving(false);
    }
  };

  const handleTransferDoc = async (doc: DocumentItem) => {
    if (attachBusyId) return;
    const cloudOnly = doc.localAvailable === false;
    setAttachBusyId(doc.id);
    setAttachNotice(null);
    try {
      const res = cloudOnly
        ? await api.webdavDownloadDocument(doc.id)
        : await api.webdavUploadDocument(doc.id);
      setAttachNotice(res.message);
      await refreshDavDocs();
      void refreshCloudPresence(true);
      if (cloudOnly) {
        // The shelf holds a document whose local file just appeared — reload it.
        await onSyncCompletedRef.current?.();
      }
    } catch (e) {
      setAttachNotice(`${cloudOnly ? "下载" : "上传"}失败：${errorDetail(e)}`);
    } finally {
      setAttachBusyId(null);
    }
  };

  const handleStartLan = async () => {
    if (lanBusy) return;
    setLanBusy(true);
    setLanNotice(null);
    try {
      const info = await api.startLanSync();
      if (info && typeof info === "object") setLanInfo(info);
      setLanConfirmOpen(false);
      if (!info?.running) setLanNotice(info?.error ?? "开启失败，请稍后重试");
    } catch (e) {
      setLanNotice(`开启失败：${errorMessage(e)}`);
    } finally {
      setLanBusy(false);
    }
  };

  const handleStopLan = async () => {
    if (lanBusy) return;
    setLanBusy(true);
    setLanNotice(null);
    try {
      const info = await api.stopLanSync();
      if (info && typeof info === "object") setLanInfo(info);
      setLanConfirmOpen(false);
      setLanNotice("已停止局域网同步服务；配对码已保留，下次开启沿用");
    } catch (e) {
      setLanNotice(`停止失败：${errorMessage(e)}`);
    } finally {
      setLanBusy(false);
    }
  };

  const handleSaveWebDav = async () => {
    setDavSaving(true);
    setDavNotice(null);
    setDavWarnings([]);
    try {
      const saved = await api.saveWebDavConfig(davUrl, davUser, davPass || null);
      setDavUrl(saved.url);
      setDavUser(saved.username);
      setDavHasPass(saved.hasPassword);
      setDavSyncAttachments(saved.syncAttachments !== false);
      setDavPass("");
      setDavNotice("WebDAV 配置已保存（密码已安全隔离存储）");
    } catch (e) {
      setDavNotice(`保存失败：${errorMessage(e)}`);
    } finally {
      setDavSaving(false);
    }
  };

  const handleWebDavSync = async () => {
    if (davSyncing) return;
    setDavSyncing(true);
    setDavProgress(null);
    setDavNotice(null);
    setDavWarnings([]);
    try {
      const saved = await api.saveWebDavConfig(davUrl, davUser, davPass.trim() ? davPass : null);
      setDavUrl(saved.url);
      setDavUser(saved.username);
      setDavHasPass(saved.hasPassword);
      setDavSyncAttachments(saved.syncAttachments !== false);
      setDavPass("");
      const res = await runCloudSyncNow();
      setDavWarnings(res.warnings);
      setDavNotice(res.message);
      await refreshDavDocs();
      void refreshCloudPresence(true);
      if (res.dataChanged) {
        await onSyncCompletedRef.current?.();
      }
    } catch (e) {
      setDavNotice(`云端同步失败：${errorDetail(e)}`);
    } finally {
      setDavSyncing(false);
      setDavProgress(null);
    }
  };

  const handleSaveLanClient = async () => {
    setLanClientSaving(true);
    setLanClientNotice(null);
    try {
      const saved = await api.saveLanClientConfig(
        lanClientUrl,
        lanClientPass.trim() ? lanClientPass : null,
      );
      setLanClientUrl(saved.url);
      setLanClientHasPass(saved.hasPassword);
      setLanClientPass("");
      setLanClientNotice("局域网客户端配置已保存（配对码已安全隔离存储）");
    } catch (e) {
      setLanClientNotice(`保存失败：${errorMessage(e)}`);
    } finally {
      setLanClientSaving(false);
    }
  };

  const handleLanClientSync = async () => {
    if (lanClientSyncing) return;
    setLanClientSyncing(true);
    setLanClientNotice(null);
    try {
      const saved = await api.saveLanClientConfig(
        lanClientUrl,
        lanClientPass.trim() ? lanClientPass : null,
      );
      setLanClientUrl(saved.url);
      setLanClientHasPass(saved.hasPassword);
      setLanClientPass("");
      const res = await runLanSyncNow();
      setLanClientNotice(res.message);
      if (res.dataChanged) {
        await onSyncCompletedRef.current?.();
      }
    } catch (e) {
      setLanClientNotice(`局域网同步失败：${errorDetail(e)}`);
    } finally {
      setLanClientSyncing(false);
    }
  };

  const handleResetLanPairing = async () => {
    setLanBusy(true);
    setLanNotice(null);
    try {
      const info = await api.resetLanPairingCode();
      setLanInfo(info);
      if (info.running) setLanNotice(`已重置配对码为 ${info.pairingCode ?? ""}，平板需重新输入一次`);
      else setLanNotice(info.error ?? "重置失败");
    } catch (e) {
      setLanNotice(`重置失败：${errorMessage(e)}`);
    } finally {
      setLanBusy(false);
    }
  };

  const handleDiscoverLan = () => {
    const bridge = (
      window as unknown as { NoteForgeNative?: { discoverLan?: (port: number) => void } }
    ).NoteForgeNative;
    if (!bridge?.discoverLan) {
      setLanClientNotice("当前版本不支持自动搜索，请手动填写电脑上显示的地址");
      return;
    }
    if (lanDiscoveringRef.current) return;
    lanDiscoveringRef.current = true;
    setLanDiscovering(true);
    setLanClientNotice("正在搜索同一 Wi-Fi 下的电脑…");
    try {
      bridge.discoverLan(8765);
    } catch {
      lanDiscoveringRef.current = false;
      setLanDiscovering(false);
      setLanClientNotice("搜索失败，请手动填写电脑上显示的地址");
      return;
    }
    // 原生侧最多等 1.8 秒；这里再兜底 3 秒，防止回调丢失时按钮卡在「搜索中…」。
    lanDiscoverTimerRef.current = window.setTimeout(() => {
      if (!lanDiscoveringRef.current) return;
      lanDiscoveringRef.current = false;
      setLanDiscovering(false);
      setLanClientNotice("没有搜索到电脑：请确认电脑端已开启局域网同步且两台设备在同一 Wi-Fi，或手动填写地址");
    }, 3000);
  };

  const davLocalCount = davDocs.filter((d) => d.localAvailable !== false).length;
  const davCloudCount = davDocs.length - davLocalCount;
  const davInCloudCount = davDocs.filter((d) => cloudPresence[d.id] === true).length;

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="settings-sync-heading">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ocean-500/10 text-ocean-700">
          <RefreshIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h2
            id="settings-sync-heading"
            className="font-display text-lg font-bold leading-tight text-ink-900"
          >
            同步
          </h2>
          <p className="mt-0.5 text-xs text-ink-400">
            局域网直连与 WebDAV 云存储互相独立，可同时配置、并行同步；默认都不开启
          </p>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-ocean-500/25 bg-ocean-500/[0.06] px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-meta font-bold uppercase tracking-[0.16em] text-ocean-700">
              局域网直连同步（同一 Wi-Fi）
            </p>
            {platform !== "android" && (
              <span
                data-testid="lan-status-chip"
                className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-meta font-semibold ${
                  lanInfo?.running
                    ? "bg-emerald-600/10 text-emerald-700"
                    : "bg-ink-900/[0.06] text-ink-500"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    lanInfo?.running ? "bg-emerald-600" : "bg-ink-400"
                  }`}
                />
                {lanInfo?.running ? "已开启 · 仅限同一 Wi-Fi · 需配对码" : "已关闭"}
              </span>
            )}
          </div>
          {onAutoSyncChange && (
            <label className="inline-flex items-center gap-1.5 text-meta font-semibold text-ink-700">
              <input
                type="checkbox"
                checked={autoSyncEnabled}
                onChange={(e) => onAutoSyncChange(e.target.checked)}
                className="h-4 w-4 accent-ocean-600"
              />
              自动同步（每 45 秒）
            </label>
          )}
        </div>
        <div className="mt-2 rounded-lg border border-ink-900/[0.07] bg-paper-50/70 px-2.5 py-2 text-meta leading-relaxed text-ink-600">
          {platform === "android" ? (
            <>
              在电脑上打开 NoteForge，到「设置 → 同步」点「开启局域网同步」（电脑端会记住开启状态，以后重启 NoteForge 自动恢复，不用每次手动开），点下方「搜索电脑」或把电脑上显示的地址（如{" "}
              <code className="rounded bg-ink-900/[0.06] px-1 font-mono">http://192.168.1.20:8765</code>
              ）填进局域网地址栏，并填入电脑上显示的 6 位配对码。配对码只需输入一次；局域网同步与下方 WebDAV 云存储互不覆盖，可同时使用。
            </>
          ) : lanInfo ? (
            lanInfo.running ? (
              <>
                <p>
                  电脑端同步服务已开启（已记住开启状态：下次启动 NoteForge 会自动恢复，保持配对码不变；点「停止服务」后才会关闭且不再自动恢复）。平板地址填：
                  <code className="ml-1 rounded bg-ocean-500/10 px-1.5 py-0.5 font-mono text-meta font-semibold text-ocean-800">
                    {lanInfo.urls[0] ?? `http://127.0.0.1:${lanInfo.port}`}
                  </code>
                  <button
                    type="button"
                    data-testid="lan-copy-url"
                    onClick={() =>
                      void copyLanValue(
                        "地址",
                        lanInfo.urls[0] ?? `http://127.0.0.1:${lanInfo.port}`,
                      )
                    }
                    className="ml-1.5 rounded border border-ocean-500/35 bg-paper-50 px-1.5 py-0.5 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/10"
                  >
                    复制地址
                  </button>
                </p>
                <div className="mt-2 flex flex-wrap items-end justify-between gap-2 rounded-lg border border-ocean-500/25 bg-paper-50/85 px-2.5 py-2">
                  <div className="min-w-0">
                    <p className="text-meta font-bold uppercase tracking-[0.14em] text-ink-400">
                      6 位配对码（重启电脑端后沿用，无需重输）
                    </p>
                    <p
                      data-testid="lan-pairing-code"
                      className="mt-0.5 font-mono text-lg font-bold tracking-[0.3em] text-ocean-800"
                    >
                      {lanInfo.pairingCode ?? "——————"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="lan-copy-code"
                      disabled={!lanInfo.pairingCode}
                      onClick={() =>
                        void copyLanValue("配对码", lanInfo.pairingCode ?? "")
                      }
                      className="rounded-lg border border-ocean-500/35 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/10 disabled:opacity-50"
                    >
                      复制配对码
                    </button>
                    <button
                      type="button"
                      data-testid="lan-reset-code"
                      disabled={lanBusy}
                      onClick={() => void handleResetLanPairing()}
                      className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:opacity-50"
                    >
                      重置配对码
                    </button>
                    <button
                      type="button"
                      data-testid="lan-stop-button"
                      disabled={lanBusy}
                      onClick={() => void handleStopLan()}
                      className="rounded-lg border border-vermilion-500/40 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-vermilion-700 transition hover:bg-vermilion-500/10 disabled:opacity-50"
                    >
                      {lanBusy ? "停止中…" : "停止服务"}
                    </button>
                  </div>
                </div>
                {(() => {
                  const qrUrl = lanInfo.urls[0] ?? `http://127.0.0.1:${lanInfo.port}`;
                  const qrPayload = buildLanQrPayload(qrUrl, lanInfo.pairingCode ?? "");
                  const qr = qrSvgPath(qrPayload);
                  return (
                    <div
                      data-testid="lan-pairing-qr-card"
                      className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border border-ocean-500/25 bg-paper-50/85 px-2.5 py-2"
                    >
                      <div
                        data-testid="lan-pairing-qr"
                        className="shrink-0 rounded-lg border border-ink-900/10 bg-white p-1.5"
                        aria-label="局域网配对二维码"
                      >
                        <svg
                          width={112}
                          height={112}
                          viewBox={`0 0 ${qr.size} ${qr.size}`}
                          shapeRendering="crispEdges"
                          role="img"
                          aria-label="含电脑地址与配对码的二维码"
                        >
                          <rect width={qr.size} height={qr.size} fill="#ffffff" />
                          <path d={qr.path} fill="#111827" />
                        </svg>
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-meta font-bold text-ink-800">扫码配对（含电脑地址 + 6 位配对码）</p>
                        <p className="mt-0.5 text-meta leading-relaxed text-ink-500">
                          手机 / 平板用相机或「扫一扫」识别右侧二维码即可读出配对信息；也可以在同步设置里手动填写上面的地址和配对码。
                        </p>
                        <code
                          data-testid="lan-pairing-qr-payload"
                          className="mt-1 block break-all rounded bg-ink-900/[0.05] px-1.5 py-1 font-mono text-meta text-ink-600"
                        >
                          {qrPayload}
                        </code>
                      </div>
                    </div>
                  );
                })()}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="lan-desktop-self-check-button"
                    onClick={() =>
                      setLanSelfCheck(
                        diagnoseLanPairing({
                          side: "desktop",
                          running: Boolean(lanInfo.running),
                          urls: lanInfo.urls,
                          port: lanInfo.port,
                          pairingCode: lanInfo.pairingCode,
                          error: lanInfo.error,
                        }),
                      )
                    }
                    className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
                  >
                    连不上？一键自检
                  </button>
                </div>
                {lanSelfCheck && (
                  <div
                    data-testid="lan-self-check-result"
                    className="mt-2 rounded-lg border border-ink-900/[0.08] bg-paper-50/85 px-2.5 py-2 text-meta leading-relaxed"
                  >
                    <p className={`font-semibold ${lanSelfCheck.ok ? "text-emerald-700" : "text-vermilion-700"}`}>
                      {lanSelfCheck.summary}
                    </p>
                    <ul className="mt-1 space-y-1">
                      {lanSelfCheck.steps.map((step) => (
                        <li key={step.id} data-self-check-step={step.id} className="flex items-start gap-1.5">
                          <span className={step.ok ? "text-emerald-600" : "text-vermilion-600"}>
                            {step.ok ? "✓" : "!"}
                          </span>
                          <span className="min-w-0">
                            <span className="font-semibold text-ink-700">{step.title}</span>
                            <span className="block text-ink-500">{step.detail}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="mt-1.5">
                  在平板同步设置的地址栏填上面的地址，把配对码填进「密码 / 配对码」栏。没有配对码的设备读不到、也改不了你的笔记；同步内容走明文 HTTP，仅限可信 Wi-Fi。同步内容除课程、笔记、闪卡、PDF 与手写笔迹外，还包含「AI 助教」的模型配置（Base URL、模型名与 API Key）——在电脑上配好一次，平板同步后即可直接使用，无需两端重复输入；API Key 会经此通道传给配对的设备，请只在可信 Wi-Fi 下开启。若平板连不上，请检查 Windows 防火墙是否允许 NoteForge 的专用网络入站，以及本卡片是否显示「已开启」。
                </p>
              </>
            ) : (
              <div>
                <p>
                  默认关闭，软件首次启动时不会监听任何端口。需要和平板在同一 Wi-Fi 下互传笔记、闪卡、PDF 附件、手写笔迹与 AI 模型配置时再开启；开启后会被记住（下次启动自动恢复，可随时点「停止服务」），也可以用下方 WebDAV。
                </p>
                <button
                  type="button"
                  data-testid="lan-start-button"
                  disabled={lanBusy}
                  onClick={() => {
                    setLanNotice(null);
                    setLanConfirmOpen(true);
                  }}
                  className="mt-2 rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20 disabled:opacity-50"
                >
                  {lanBusy ? "开启中…" : "开启局域网同步"}
                </button>
              </div>
            )
          ) : (
            <>电脑端局域网同步服务状态读取中…</>
          )}
          {lanConfirmOpen && !lanInfo?.running && (
            <div
              role="alert"
              data-testid="lan-risk-notice"
              className="mt-2 rounded-lg border border-amber-500/40 bg-amber-50/80 px-2.5 py-2 text-meta leading-relaxed text-amber-900"
            >
              <p className="font-semibold">开启前请确认网络环境</p>
              <ul className="mt-1 space-y-0.5">
                <li>
                  · 开启后，这台电脑会在 {lanInfo?.port ?? 8765} 端口启动同步服务，同一 Wi-Fi / 同一网段的设备都能连到它；关闭软件后下次启动会自动恢复该服务，直到你点「停止服务」。
                </li>
                <li>
                  · 读取和写入数据都必须出示 6 位配对码（本机保存，重启后沿用；可点「重置配对码」换新），但同步内容走明文 HTTP，AI 模型配置里的 API Key 也会随同步传给配对设备。
                </li>
                <li>· 只在家里等可信 Wi-Fi 使用，不要在公共 Wi-Fi 上开启；不用时点「停止服务」。</li>
              </ul>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="lan-confirm-start-button"
                  disabled={lanBusy}
                  onClick={() => void handleStartLan()}
                  className="rounded-lg bg-vermilion-500 px-2.5 py-1 text-meta font-semibold text-white hover:bg-vermilion-600 disabled:opacity-60"
                >
                  {lanBusy ? "开启中…" : "我已了解，确认开启"}
                </button>
                <button
                  type="button"
                  disabled={lanBusy}
                  onClick={() => setLanConfirmOpen(false)}
                  className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-600"
                >
                  取消
                </button>
              </div>
            </div>
          )}
          {lanInfo?.error && !lanInfo.running && !lanConfirmOpen && (
            <p className="mt-1.5 font-medium text-vermilion-700">
              局域网同步服务未开启：{lanInfo.error}
            </p>
          )}
          {lanNotice && <p className="mt-1.5 font-medium text-ink-700">{lanNotice}</p>}
          {platform === "android" && (
            <div className="mt-2.5 rounded-lg border border-ocean-500/25 bg-paper-50/85 px-2.5 py-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <p className="text-meta font-semibold text-ink-700">平板 → 电脑（局域网客户端）</p>
                <button
                  type="button"
                  disabled={lanDiscovering}
                  title="搜索同一 Wi-Fi 下已开启局域网同步的电脑并自动填入地址（配对码仍需输入电脑上显示的 6 位）"
                  onClick={handleDiscoverLan}
                  className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {lanDiscovering ? "搜索中…" : "搜索电脑"}
                </button>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={lanClientUrl}
                  onChange={(e) => setLanClientUrl(e.target.value)}
                  placeholder="电脑地址：http://192.168.1.20:8765"
                  aria-label="局域网电脑地址"
                  className="field font-mono text-meta"
                />
                <div className="flex gap-1.5">
                  <input
                    type="password"
                    value={lanClientPass}
                    onChange={(e) => setLanClientPass(e.target.value)}
                    placeholder={
                      lanClientHasPass
                        ? "已保存配对码（留空不改）"
                        : "电脑上显示的 6 位配对码"
                    }
                    aria-label="局域网配对码"
                    className="field flex-1 font-mono text-meta"
                  />
                  <button
                    type="button"
                    disabled={lanClientSaving}
                    onClick={() => void handleSaveLanClient()}
                    className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-50"
                  >
                    {lanClientSaving ? "保存…" : "保存"}
                  </button>
                </div>
              </div>
              <label className="mt-2 flex cursor-pointer items-start gap-2 rounded-lg border border-ink-900/[0.07] bg-paper-50/70 px-2.5 py-2 text-meta">
                <input
                  type="checkbox"
                  data-testid="lan-sync-attachments"
                  checked={davSyncAttachments}
                  disabled={davAttachSaving}
                  onChange={(e) => void handleToggleAttachments(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-ocean-600"
                />
                <span className="min-w-0 leading-relaxed text-ink-700">
                  <span className="font-semibold">
                    同步 PDF / 图片附件（{davSyncAttachments ? "文字 + 附件" : "仅文字同步"}）
                  </span>
                  <span className="block text-ink-400">
                    关闭后局域网 / 云端 Hub 同步只传笔记、闪卡、手写与截图，不再把电脑端全量 PDF 拉到手机占满存储；与下方 WebDAV 开关是同一个设置。
                  </span>
                </span>
              </label>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="lan-self-check-button"
                  onClick={() =>
                    setLanClientSelfCheck(
                      diagnoseLanPairing({
                        side: "mobile",
                        clientUrl: lanClientUrl,
                        hasClientCode: lanClientHasPass || Boolean(lanClientPass.trim()),
                      }),
                    )
                  }
                  className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
                >
                  连不上？一键自检
                </button>
                <p className="text-meta text-ink-400">
                  配对码持久化，电脑重启后无需重输；与下方 WebDAV 云存储独立保存
                </p>
                <button
                  type="button"
                  disabled={lanClientSyncing}
                  onClick={() => void handleLanClientSync()}
                  className="shrink-0 rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20 disabled:opacity-50"
                >
                  {lanClientSyncing ? "局域网同步中…" : "立即局域网同步"}
                </button>
              </div>
              {lanClientSelfCheck && (
                <div
                  data-testid="lan-self-check-result"
                  className="mt-2 rounded-lg border border-ink-900/[0.08] bg-paper-50/85 px-2.5 py-2 text-meta leading-relaxed"
                >
                  <p className={`font-semibold ${lanClientSelfCheck.ok ? "text-emerald-700" : "text-vermilion-700"}`}>
                    {lanClientSelfCheck.summary}
                  </p>
                  <ul className="mt-1 space-y-1">
                    {lanClientSelfCheck.steps.map((step) => (
                      <li key={step.id} data-self-check-step={step.id} className="flex items-start gap-1.5">
                        <span className={step.ok ? "text-emerald-600" : "text-vermilion-600"}>
                          {step.ok ? "✓" : "!"}
                        </span>
                        <span className="min-w-0">
                          <span className="font-semibold text-ink-700">{step.title}</span>
                          <span className="block text-ink-500">{step.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {lanClientNotice && (
                <p className="mt-1.5 text-meta font-medium text-ink-700">{lanClientNotice}</p>
              )}
            </div>
          )}
          {autoSyncStatus?.text && (
            <p
              className={`mt-1.5 font-medium ${
                autoSyncStatus.state === "error"
                  ? "text-vermilion-700"
                  : autoSyncStatus.state === "ok"
                    ? "text-emerald-700"
                    : "text-ink-500"
              }`}
            >
              自动同步：{autoSyncStatus.text}
            </p>
          )}
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-ink-900/[0.07] bg-paper-50/50 px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-meta font-bold uppercase tracking-[0.16em] text-ink-400">
              WebDAV 云存储同步（{davSyncAttachments ? "文字 + PDF / 图片附件" : "仅同步文字"}）
            </p>
            <p className="mt-0.5 text-meta text-ink-400">
              填 WebDAV 地址 + 账号 + 密码（自建 / 坚果云 / Nextcloud / NAS / Alist）；与上方局域网直连独立保存，可同时启用
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={davSyncing}
              onClick={() => void handleWebDavSync()}
              className="rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20 disabled:opacity-50"
            >
              {davSyncing ? "云端同步中…" : "立即云端同步"}
            </button>
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5" data-testid="webdav-presets">
          <span className="text-meta font-semibold text-ink-500">常用预设：</span>
          <button
            type="button"
            data-testid="webdav-preset-jianguoyun"
            onClick={() => applyWebDavPreset("jianguoyun")}
            className="rounded-full border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:border-ocean-500/40 hover:bg-ocean-500/10 hover:text-ocean-700"
          >
            坚果云
          </button>
          <button
            type="button"
            data-testid="webdav-preset-alist"
            onClick={() => applyWebDavPreset("alist")}
            className="rounded-full border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:border-ocean-500/40 hover:bg-ocean-500/10 hover:text-ocean-700"
          >
            Alist / OpenList
          </button>
          <button
            type="button"
            data-testid="webdav-preset-nextcloud"
            onClick={() => applyWebDavPreset("nextcloud")}
            className="rounded-full border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:border-ocean-500/40 hover:bg-ocean-500/10 hover:text-ocean-700"
          >
            Nextcloud / 自建
          </button>
        </div>
        <p
          data-testid="webdav-preset-hint"
          className={
            davPresetHint
              ? "mt-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-meta leading-relaxed text-amber-800"
              : "hidden"
          }
        >
          {davPresetHint || ""}
        </p>
        <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
          <input
            ref={davUrlInputRef}
            type="text"
            value={davUrl}
            onChange={(e) => setDavUrl(e.target.value)}
            placeholder="WebDAV 地址：https://你的域名/dav"
            aria-label="WebDAV 地址"
            title="WebDAV 云存储填 https:// 开头的地址（如 https://你的域名/dav）；电脑局域网直连请在上方单独填写"
            className="field font-mono text-meta"
          />
          <input
            type="text"
            value={davUser}
            onChange={(e) => setDavUser(e.target.value)}
            placeholder="账号（WebDAV 用户名；局域网直连可留空）"
            aria-label="账号"
            title="WebDAV 云存储填用户名（你的 WebDAV 账号）；电脑局域网直连无需账号，可留空"
            className="field text-meta"
          />
          <div className="flex gap-1.5">
            <input
              type="password"
              value={davPass}
              onChange={(e) => setDavPass(e.target.value)}
              placeholder={
                davHasPass
                  ? "已保存密码（留空不改）"
                  : "WebDAV 密码或应用密码"
              }
              aria-label="WebDAV 密码"
              title="WebDAV 云存储填应用密码 / Token；电脑局域网直连的 6 位配对码请在上方局域网客户端单独填写"
              className="field flex-1 font-mono text-meta"
            />
            <button
              type="button"
              disabled={davSaving}
              onClick={() => void handleSaveWebDav()}
              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-50"
            >
              {davSaving ? "保存…" : "保存"}
            </button>
          </div>
        </div>
        <p className="mt-1.5 text-meta leading-relaxed text-ink-500">
          <span className="font-semibold text-ink-700">WebDAV 云存储</span>：地址填 https://…，账号填用户名，密码栏填密码或应用密码（如自建 / 坚果云 / Nextcloud）。此项与上方局域网直连各自独立保存，电脑和平板都可以同时开启两条通道。
        </p>
        {davSyncing && (
          <p
            data-testid="webdav-progress"
            className="mt-1.5 text-meta font-medium text-ocean-700"
            role="status"
            aria-live="polite"
          >
            {davProgress ? davProgress.text : "正在准备同步…"}
            {davProgress && davProgress.fileTotal > 0 && (
              <span className="ml-1 font-normal text-ink-500">
                （{davProgress.fileDone}/{davProgress.fileTotal}
                {davProgress.bytesTotal > 0 &&
                  ` · ${formatBytes(davProgress.bytesDone)} / ${formatBytes(davProgress.bytesTotal)}`}
                ）
              </span>
            )}
          </p>
        )}
        <label className="mt-2.5 flex cursor-pointer items-start gap-2 rounded-lg border border-ink-900/[0.07] bg-paper-50/70 px-2.5 py-2 text-meta">
          <input
            type="checkbox"
            data-testid="webdav-sync-attachments"
            checked={davSyncAttachments}
            disabled={davAttachSaving}
            onChange={(e) => void handleToggleAttachments(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-ocean-600"
          />
          <span className="min-w-0 leading-relaxed text-ink-700">
            <span className="font-semibold">同步 PDF / 图片附件</span>
            <span className="block text-ink-400">
              关闭后只同步笔记、闪卡、摘录、批注等文字（通常几百 KB）；PDF 不自动上传或下载，可在下方对单本点「传云」/「下载」，适合坚果云免费版每月 1 GB 上传额度。
            </span>
          </span>
        </label>
        {attachNotice && (
          <p data-testid="webdav-attach-notice" className="mt-2 text-meta font-medium text-ink-700">
            {attachNotice}
          </p>
        )}
        {davDocs.length > 0 && (
          <div className="mt-2 rounded-lg border border-ink-900/[0.07] bg-paper-50/70 px-2.5 py-2">
            <p className="text-meta font-semibold text-ink-700">
              单本附件（按需上传 / 下载）
              <span className="ml-1 font-normal text-ink-400">
                · 本机 {davLocalCount} 本 / 仅云端 {davCloudCount} 本 · 云端已有 {davInCloudCount} 本
              </span>
            </p>
            <ul data-testid="webdav-doc-list" className="mt-1.5 max-h-40 space-y-1 overflow-y-auto">
              {davDocs.map((doc) => {
                const cloudOnly = doc.localAvailable === false;
                const inCloud = cloudOnly ? false : cloudPresence[doc.id] === true;
                const busy = attachBusyId === doc.id;
                return (
                  <li
                    key={doc.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-ink-900/[0.06] bg-paper-50 px-2 py-1 text-meta"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink-800">{doc.title}</span>
                      <span
                        className={`block ${cloudOnly ? "font-medium text-amber-700" : "text-ink-400"}`}
                      >
                        {cloudOnly
                          ? "仅云端 · 本机未下载"
                          : inCloud
                            ? "本机已有 · 云端已有"
                            : "本机已有"}
                      </span>
                    </span>
                    {!cloudOnly && inCloud ? (
                      <span
                        data-testid={`webdav-doc-cloud-${doc.id}`}
                        className="shrink-0 rounded-lg border border-emerald-600/20 bg-emerald-600/10 px-2 py-1 font-semibold text-emerald-700"
                      >
                        云端已有
                      </span>
                    ) : (
                      <button
                        type="button"
                        data-testid={`webdav-doc-${cloudOnly ? "download" : "upload"}-${doc.id}`}
                        disabled={Boolean(attachBusyId)}
                        onClick={() => void handleTransferDoc(doc)}
                        className="shrink-0 rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-50"
                      >
                        {busy ? (cloudOnly ? "下载中…" : "上传中…") : cloudOnly ? "下载" : "传云"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {davNotice && (
          <p className="mt-2 text-meta font-medium text-ink-700">{davNotice}</p>
        )}
        {davWarnings.length > 0 && (
          <ul className="mt-1.5 space-y-1 rounded-lg border border-amber-500/30 bg-amber-50/70 px-2.5 py-2 text-meta leading-relaxed text-amber-900">
            {davWarnings.map((warning, index) => (
              <li key={index}>· {warning}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------- */
/* 设置 → 诊断（存储路径 + 读写自检 + 复制诊断信息）                              */
/* ------------------------------------------------------------------------- */

interface DiagnosticsPanelProps {
  report: SelfTestReport | null;
  running: boolean;
  onRun: () => Promise<void>;
  dbPath?: string;
  onBackfillClipOcr?: () => Promise<string | null>;
  backfillingOcr?: boolean;
}

export function DiagnosticsPanel({
  report,
  running,
  onRun,
  dbPath,
  onBackfillClipOcr,
  backfillingOcr = false,
}: DiagnosticsPanelProps) {
  const [diagNotice, setDiagNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const diagTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (diagTimerRef.current !== null) window.clearTimeout(diagTimerRef.current);
    },
    [],
  );

  // NF-023: inline result next to the button, catches clipboard rejections, and the
  // entry stays visible at the top level of the panel (no longer buried in 高级).
  const handleCopyDiagnostics = async () => {
    if (diagTimerRef.current !== null) window.clearTimeout(diagTimerRef.current);
    let ok = false;
    try {
      const page1 = document.getElementById("nf-pdf-page-1");
      const spans = page1?.querySelectorAll(".textLayer span").length ?? 0;
      const payload = [
        `NoteForge Diagnostic`,
        `time: ${new Date().toISOString()}`,
        `viewport: ${window.innerWidth}x${window.innerHeight} (dpr=${window.devicePixelRatio})`,
        `pdfPage1Spans: ${spans}`,
        `ua: ${navigator.userAgent}`,
      ].join("\n");
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(payload);
      ok = true;
    } catch {
      ok = false;
    }
    setDiagNotice(
      ok
        ? { ok: true, text: "已复制诊断信息" }
        : { ok: false, text: "复制失败，请检查剪贴板权限" },
    );
    diagTimerRef.current = window.setTimeout(() => setDiagNotice(null), 2500);
  };

  // Toasts render under modal backdrops (NF-026), so in-dialog diagnostics need
  // their own inline result; otherwise "为截图笔记补文字" looks like a no-op.
  const handleBackfillOcr = async () => {
    if (diagTimerRef.current !== null) window.clearTimeout(diagTimerRef.current);
    const message = await onBackfillClipOcr?.();
    if (!message) return;
    setDiagNotice({ ok: !message.includes("失败"), text: message });
    diagTimerRef.current = window.setTimeout(() => setDiagNotice(null), 6000);
  };

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="settings-diagnostics-heading">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ink-900/[0.06] text-ink-600">
          <DatabaseIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h2
            id="settings-diagnostics-heading"
            className="font-display text-lg font-bold leading-tight text-ink-900"
          >
            存储路径与读写自检
          </h2>
          <p className="mt-0.5 text-xs text-ink-400">
            查看数据存在哪、复制环境信息，以及跑一遍 7 项读写自检
          </p>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-ink-900/[0.07] bg-paper-50/50 px-3 py-3">
        <div className="flex flex-wrap items-center gap-2 border-b border-ink-900/[0.07] pb-2.5">
          <button
            type="button"
            onClick={() => void handleCopyDiagnostics()}
            className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
          >
            复制诊断信息
          </button>
          <span className="text-meta text-ink-400">
            反馈异常时可附带以下环境信息（不含笔记正文）
          </span>
          {diagNotice && (
            <span
              role="status"
              aria-live="polite"
              className={`text-meta font-semibold ${
                diagNotice.ok ? "text-emerald-700" : "text-vermilion-600"
              }`}
            >
              {diagNotice.text}
            </span>
          )}
        </div>

        <div className="mt-3 space-y-3">
          {onBackfillClipOcr && (
            <div className="rounded-xl border border-ink-900/[0.07] bg-paper-50/60 px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-meta font-bold uppercase tracking-[0.16em] text-ink-400">
                    截图笔记可检索
                  </p>
                  <p className="mt-1 text-meta leading-relaxed text-ink-500">
                    截图笔记只有图片、没有文字，全文检索搜不到。这里用本机离线 OCR
                    把已有截图里的文字识别出来写进摘录与笔记，识别结果可自行编辑或删除。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleBackfillOcr()}
                  disabled={backfillingOcr}
                  className="btn-secondary shrink-0 !px-3 !py-1.5 text-meta"
                >
                  {backfillingOcr ? "识别中…" : "为截图笔记补文字"}
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-meta font-bold uppercase tracking-[0.16em] text-ink-400">
                本地数据库文件
              </p>
              <p className="mt-1 break-all font-mono text-meta leading-relaxed text-ink-500">
                {dbPath || "—"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onRun()}
              disabled={running}
              className="btn-primary shrink-0 !px-3 !py-1.5 text-meta"
            >
              {running ? (
                <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
              ) : report ? (
                <RefreshIcon className="h-3.5 w-3.5" />
              ) : (
                <PlayIcon className="h-3.5 w-3.5" />
              )}
              {running ? "自检中…" : report ? "重新运行" : "运行自检"}
            </button>
          </div>

          <div aria-live="polite">
            {!report && !running && (
              <div className="rounded-xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-3 py-4 text-center">
                <p className="text-body font-semibold text-ink-800">尚未运行自检</p>
                <p className="mx-auto mt-1 max-w-sm text-meta leading-relaxed text-ink-400">
                  点击「运行自检」，验证当前设备上的 SQLite 是否可写、FTS5
                  是否可用、软删除是否生效。测试数据会在事务结束时全部回滚。
                </p>
              </div>
            )}

            {running && (
              <div className="rounded-xl border border-ink-900/[0.08] bg-paper-50/50 px-3 py-4 text-center">
                <LoaderIcon className="mx-auto h-5 w-5 animate-spin text-ink-500" />
                <p className="mt-2 text-body font-semibold text-ink-800">正在事务中执行 7 项检查…</p>
                <p className="mt-1 text-meta text-ink-400">
                  写入 → 回读 → FTS5 检索 → 更新 → 软删除 → 回滚
                </p>
              </div>
            )}

            {report && !running && (
              <div className="animate-fade-up">
                <div
                  className={`flex flex-wrap items-center gap-2.5 rounded-xl border px-3 py-2.5 ${
                    report.ok
                      ? "border-emerald-600/25 bg-emerald-500/[0.08] text-emerald-800"
                      : "border-vermilion-500/30 bg-vermilion-500/[0.08] text-vermilion-600"
                  }`}
                >
                  <span
                    className={`grid h-6 w-6 shrink-0 place-items-center rounded-full ${
                      report.ok ? "bg-emerald-600 text-white" : "bg-vermilion-500 text-white"
                    }`}
                  >
                    {report.ok ? <CheckIcon className="h-3.5 w-3.5" /> : <XIcon className="h-3.5 w-3.5" />}
                  </span>
                  <p className="min-w-0 flex-1 text-xs font-semibold leading-snug">
                    {report.summary}
                  </p>
                  <span className="rounded-full border border-ink-900/10 bg-paper-50/60 px-2 py-0.5 font-mono text-meta font-semibold">
                    {report.durationMs} ms
                  </span>
                </div>

                <ol className="mt-2 space-y-1.5">
                  {report.steps.map((step, index) => (
                    <li
                      key={`${step.name}-${index}`}
                      className="flex items-start gap-2.5 rounded-lg border border-ink-900/[0.07] bg-paper-50/60 px-2.5 py-2"
                    >
                      <span
                        className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${
                          step.ok
                            ? "bg-emerald-500/[0.16] text-emerald-700"
                            : "bg-vermilion-500/[0.14] text-vermilion-600"
                        }`}
                      >
                        {step.ok ? <CheckIcon className="h-3.5 w-3.5" /> : <XIcon className="h-3.5 w-3.5" />}
                      </span>
                      <div className="min-w-0">
                        <p className="text-meta font-semibold leading-snug text-ink-800">
                          <span className="mr-1.5 font-mono text-meta font-medium text-ink-300">
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          {step.name}
                        </p>
                        <p className="mt-1 break-words font-mono text-meta leading-relaxed text-ink-500">
                          {step.detail}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
