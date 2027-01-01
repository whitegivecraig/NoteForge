import { useState } from "react";
import { api, type AppUpdateInfo } from "../lib/api";
import { errorDetail, formatBytes } from "../lib/format";
import { openExternalLink } from "../lib/externalLink";
import {
  clearIgnoredUpdateVersion,
  describeUpdateResult,
  formatReleaseDate,
  formatReleaseNotes,
  hasInstallerAsset,
  ignoreUpdateVersion,
  isUpdateIgnored,
  normalizeUpdatePolicy,
  normalizeVersionLabel,
  readIgnoredUpdateVersion,
  resolveDownloadUrl,
} from "../lib/appUpdate";
import { AlertTriangleIcon, ArrowUpRightIcon, CheckIcon, LoaderIcon, RefreshIcon } from "./Icons";

interface UpdatePanelProps {
  /** 当前应用版本号（来自 get_system_info 的 appVersion）。 */
  currentVersion?: string;
}

/**
 * v1.1.5：设置 → 诊断 里的「检查更新」区块。
 * 点击「检查更新」手动请求后端 GitHub Releases API；启动后前端还会延迟 2 秒静默检查一次，
 * 只有发布方在 Release 正文标记 `<!-- noteforge:policy=notice -->` 的新版本才会主动弹一次提醒；
 * 标记为 `silent` 的版本只在这里手动检查时可见（漏写标记按 notice 兜底）。
 * 检查失败（离线 / 限流 / 无正式版本）只在卡片内就地提示，不影响应用正常使用。
 */
export function UpdatePanel({ currentVersion = "" }: UpdatePanelProps) {
  const [status, setStatus] = useState<"idle" | "checking" | "done" | "error">("idle");
  const [info, setInfo] = useState<AppUpdateInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ignoredVersion, setIgnoredVersion] = useState<string | null>(() =>
    readIgnoredUpdateVersion(),
  );
  const [notesOpen, setNotesOpen] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const displayCurrent = normalizeVersionLabel(currentVersion) || normalizeVersionLabel(info?.currentVersion ?? "") || "—";
  const ignored = Boolean(info && isUpdateIgnored(info.latestVersion, ignoredVersion));

  const handleCheck = async () => {
    if (status === "checking") return;
    setStatus("checking");
    setError(null);
    setActionNotice(null);
    try {
      const result = await api.checkAppUpdate();
      setInfo(result);
      setStatus("done");
      const stillIgnored = isUpdateIgnored(result.latestVersion, ignoredVersion);
      setNotesOpen(result.updateAvailable && !stillIgnored && Boolean(result.releaseNotes));
    } catch (err) {
      setInfo(null);
      setStatus("error");
      setError(errorDetail(err) || "检查更新失败，请稍后重试");
    }
  };

  const handleDownload = async () => {
    if (!info) return;
    const url = resolveDownloadUrl(info);
    setActionNotice(null);
    try {
      const via = await openExternalLink(url);
      setActionNotice(
        via === "window"
          ? "已在新窗口打开下载链接"
          : hasInstallerAsset(info)
            ? "已在系统浏览器打开安装包下载链接"
            : "已在系统浏览器打开 Release 页面",
      );
    } catch (err) {
      setActionNotice(`无法自动打开浏览器：${errorDetail(err)}。请复制下方链接手动打开。`);
    }
  };

  const handleIgnore = () => {
    if (!info) return;
    setIgnoredVersion(ignoreUpdateVersion(info.latestVersion));
    setNotesOpen(false);
    setActionNotice(`已忽略 v${normalizeVersionLabel(info.latestVersion)}，之后不再提示该版本`);
  };

  const handleUnignore = () => {
    clearIgnoredUpdateVersion();
    setIgnoredVersion(null);
    setActionNotice("已取消忽略，下次检查会重新提示该版本");
    if (info?.releaseNotes) setNotesOpen(true);
  };

  const notes = info ? formatReleaseNotes(info.releaseNotes) : "";
  const published = info ? formatReleaseDate(info.publishedAt) : "";

  return (
    <section
      className="card p-4 sm:p-5"
      aria-labelledby="settings-update-heading"
      data-testid="app-update-panel"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2
            id="settings-update-heading"
            className="font-display text-lg font-bold leading-tight text-ink-900"
          >
            检查更新
          </h2>
          <p className="mt-0.5 text-xs text-ink-400">
            当前版本 v{displayCurrent} · 点击时手动检查 GitHub Releases；启动后还会静默检查一次，仅 notice 策略的新版本会主动提醒
          </p>
        </div>
        <button
          type="button"
          data-testid="check-update-button"
          disabled={status === "checking"}
          onClick={() => void handleCheck()}
          className="btn-secondary shrink-0 !px-3 !py-1.5 text-meta"
        >
          {status === "checking" ? (
            <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshIcon className="h-3.5 w-3.5" />
          )}
          {status === "checking" ? "检查中…" : "检查更新"}
        </button>
      </div>

      <div className="mt-3" aria-live="polite">
        {status === "idle" && (
          <p
            data-testid="update-idle-hint"
            className="rounded-xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-3 py-3 text-meta leading-relaxed text-ink-500"
          >
            点击「检查更新」查询最新版本。启动后会自动静默检查一次：silent 策略的新版本只在这里显示，notice 策略的新版本会在发现时弹一次提醒；离线、网络受限或 GitHub 接口限流时只在手动检查这里提示原因，不影响正常使用。
          </p>
        )}

        {status === "checking" && (
          <p
            data-testid="update-checking"
            className="flex items-center gap-2 rounded-xl border border-ink-900/[0.08] bg-paper-50/50 px-3 py-3 text-meta text-ink-600"
          >
            <LoaderIcon className="h-4 w-4 animate-spin text-ink-500" />
            正在请求 GitHub Releases…
          </p>
        )}

        {status === "error" && (
          <div
            role="alert"
            data-testid="update-error"
            className="flex items-start gap-2 rounded-xl border border-vermilion-500/30 bg-vermilion-500/[0.08] px-3 py-2.5 text-meta leading-relaxed text-vermilion-700"
          >
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0">
              <p className="font-semibold">{error}</p>
              <p className="mt-0.5 text-ink-500">
                可以稍后重试，或直接到 GitHub Releases 页面查看：
                <span className="break-all font-mono text-ink-600">
                  https://github.com/whitegivecraig/NoteForge/releases/latest
                </span>
              </p>
            </div>
          </div>
        )}

        {status === "done" && info && (
          <div className="animate-fade-up">
            {!info.updateAvailable ? (
              <div
                data-testid="update-up-to-date"
                className="flex items-center gap-2 rounded-xl border border-emerald-600/25 bg-emerald-500/[0.08] px-3 py-2.5 text-meta font-semibold text-emerald-800"
              >
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
                  <CheckIcon className="h-3.5 w-3.5" />
                </span>
                {describeUpdateResult(info)}
              </div>
            ) : ignored ? (
              <div
                data-testid="update-ignored"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-900/[0.08] bg-paper-50/60 px-3 py-2.5 text-meta text-ink-600"
              >
                <span>
                  已忽略 v{normalizeVersionLabel(info.latestVersion)}（当前 v
                  {normalizeVersionLabel(info.currentVersion)}），不再提示该版本。
                </span>
                <button
                  type="button"
                  data-testid="update-unignore-button"
                  onClick={handleUnignore}
                  className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
                >
                  取消忽略
                </button>
              </div>
            ) : (
              <div
                data-testid="update-available"
                className="rounded-xl border border-ocean-500/30 bg-ocean-500/[0.06] px-3 py-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-body font-bold text-ink-900">
                      {describeUpdateResult(info)}
                    </p>
                    {info.releaseName && (
                      <p className="mt-0.5 break-words text-meta text-ink-600">
                        {info.releaseName}
                      </p>
                    )}
                    <p className="mt-0.5 text-meta text-ink-400">
                      {published ? `发布于 ${published}` : ""}
                      {published && (info.assetName || info.assetSize) ? " · " : ""}
                      {info.assetName
                        ? `安装包：${info.assetName}${info.assetSize ? `（${formatBytes(info.assetSize)}）` : ""}`
                        : "未找到当前平台的安装包，将打开 Release 页面"}
                    </p>
                    <p className="mt-0.5 text-meta text-ink-400" data-testid="update-policy-line">
                      推送策略：
                      {normalizeUpdatePolicy(info.policy) === "silent"
                        ? "silent（静默，仅手动检查可见）"
                        : "notice（启动后提醒一次）"}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="update-download-button"
                      onClick={() => void handleDownload()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-ocean-500/40 bg-ocean-500/10 px-2.5 py-1.5 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20"
                    >
                      <ArrowUpRightIcon className="h-3.5 w-3.5" />
                      {hasInstallerAsset(info) ? "前往下载" : "打开 Release 页"}
                    </button>
                    <button
                      type="button"
                      data-testid="update-ignore-button"
                      onClick={handleIgnore}
                      className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-meta font-semibold text-ink-600 transition hover:bg-ink-900/[0.04]"
                    >
                      忽略此版本
                    </button>
                  </div>
                </div>

                {notes && (
                  <div className="mt-2.5">
                    <button
                      type="button"
                      data-testid="update-notes-toggle"
                      aria-expanded={notesOpen}
                      onClick={() => setNotesOpen((open) => !open)}
                      className="text-meta font-semibold text-ocean-700 underline-offset-2 hover:underline"
                    >
                      {notesOpen ? "收起更新说明" : "查看更新说明"}
                    </button>
                    {notesOpen && (
                      <pre
                        data-testid="update-notes"
                        className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-ink-900/[0.08] bg-paper-50/80 px-2.5 py-2 font-sans text-meta leading-relaxed text-ink-700"
                      >
                        {notes}
                      </pre>
                    )}
                  </div>
                )}

                <p className="mt-2 text-meta text-ink-500">
                  下载链接：
                  <span
                    data-testid="update-download-url"
                    className="break-all font-mono text-ink-600"
                  >
                    {resolveDownloadUrl(info)}
                  </span>
                </p>
                {actionNotice && (
                  <p
                    role="status"
                    data-testid="update-action-notice"
                    className="mt-1.5 text-meta font-semibold text-ink-700"
                  >
                    {actionNotice}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}