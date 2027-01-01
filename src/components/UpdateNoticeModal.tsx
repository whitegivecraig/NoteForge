import { useEffect, useRef, useState } from "react";
import type { AppUpdateInfo } from "../lib/api";
import { errorDetail, formatBytes } from "../lib/format";
import {
  formatReleaseDate,
  formatReleaseNotes,
  hasInstallerAsset,
  ignoreUpdateVersion,
  normalizeVersionLabel,
  resolveDownloadUrl,
} from "../lib/appUpdate";
import { openExternalLink } from "../lib/externalLink";
import { ArrowUpRightIcon, SparkleIcon, XIcon } from "./Icons";

interface UpdateNoticeModalProps {
  info: AppUpdateInfo;
  /** 关闭 / 忽略 / 前往下载后都走这里；由 App 统一记住该版本已提醒过。 */
  onClose: () => void;
}

/**
 * v2.3.5：启动后台检查命中 `policy=notice` 的新版本后自动弹出的「发现新版本」提醒。
 * 每个版本只自动弹一次：关闭、点「忽略此版本」或「前往下载」都会记住该版本（见 App 的关闭回调）；
 * 之后仍可在「设置 → 诊断 → 检查更新」手动查看。Esc / 点遮罩等同「稍后再说」。
 */
export function UpdateNoticeModal({ info, onClose }: UpdateNoticeModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const latest = normalizeVersionLabel(info.latestVersion);
  const current = normalizeVersionLabel(info.currentVersion);
  const notes = formatReleaseNotes(info.releaseNotes);
  const published = formatReleaseDate(info.publishedAt);
  const downloadUrl = resolveDownloadUrl(info);
  const installer = hasInstallerAsset(info);

  const handleDownload = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await openExternalLink(downloadUrl);
      onClose();
    } catch (err) {
      setError(`无法自动打开浏览器：${errorDetail(err)}。请手动复制链接：${downloadUrl}`);
    } finally {
      setBusy(false);
    }
  };

  const handleIgnore = () => {
    ignoreUpdateVersion(info.latestVersion);
    onClose();
  };

  return (
    <div
      data-testid="update-notice-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="update-notice-title"
        tabIndex={-1}
        data-testid="update-notice-modal"
        className="max-h-[90dvh] w-full max-w-md animate-fade-up overflow-y-auto rounded-2xl border border-ink-900/15 bg-paper-50 p-4 shadow-lift outline-none sm:p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-ocean-500/15 text-ocean-700">
              <SparkleIcon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="text-meta font-bold uppercase tracking-[0.18em] text-amber-600">
                更新提醒
              </p>
              <h2
                id="update-notice-title"
                className="mt-0.5 font-display text-lg font-bold leading-snug text-ink-900"
              >
                发现新版本 v{latest}
              </h2>
              <p className="mt-0.5 text-meta text-ink-400">
                当前版本 v{current}
                {published ? ` · 发布于 ${published}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="update-notice-close"
            aria-label="关闭更新提醒"
            onClick={onClose}
            className="btn-ghost shrink-0 !px-2 !py-1.5 text-xs"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        {info.releaseName.trim() && (
          <p className="mt-3 break-words text-body font-semibold text-ink-800">
            {info.releaseName.trim()}
          </p>
        )}

        {notes && (
          <pre
            data-testid="update-notice-notes"
            className="mt-2.5 max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-ink-900/[0.08] bg-paper-100/70 px-3 py-2.5 font-sans text-meta leading-relaxed text-ink-700"
          >
            {notes}
          </pre>
        )}

        <p className="mt-2.5 break-all text-meta text-ink-500">
          {info.assetName
            ? `安装包：${info.assetName}${info.assetSize ? `（${formatBytes(info.assetSize)}）` : ""}`
            : "将打开 GitHub Release 页面选择对应安装包"}
        </p>

        {error && (
          <p
            role="alert"
            data-testid="update-notice-error"
            className="mt-2 break-all text-meta font-semibold text-vermilion-700"
          >
            {error}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            data-testid="update-notice-ignore"
            onClick={handleIgnore}
            className="btn-ghost !px-2.5 !py-1.5 text-meta text-ink-500"
          >
            忽略此版本
          </button>
          <button
            type="button"
            data-testid="update-notice-dismiss"
            onClick={onClose}
            className="btn-secondary !px-3 !py-1.5 text-meta"
          >
            稍后再说
          </button>
          <button
            type="button"
            data-testid="update-notice-download"
            disabled={busy}
            onClick={() => void handleDownload()}
            className="btn-primary !px-3 !py-1.5 text-meta"
          >
            <ArrowUpRightIcon className="h-3.5 w-3.5" />
            {installer ? "前往下载" : "打开 Release 页"}
          </button>
        </div>

        <p className="mt-2.5 text-meta leading-relaxed text-ink-400">
          本提醒对每个新版本只弹一次，关闭后不再自动打扰；之后可在「设置 → 诊断 → 检查更新」手动查看。
        </p>
      </div>
    </div>
  );
}
