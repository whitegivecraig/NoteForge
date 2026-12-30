import type { Course } from "../../lib/api";
import {
  generateLocalExamSprintPlan,
  type LearningDigest,
  type StoredDigest,
} from "../../lib/learningDigest";

export type DigestKind = "weekly" | "sprint";
import { webHostname, type WebSiteBookmark } from "../../lib/webHub";
import { AlertTriangleIcon, MonitorIcon, SparkleIcon, XIcon } from "../Icons";
import { MarkdownBody } from "../NotePanel";

export interface HomeExamNotice {
  courseName?: string;
  title: string;
  daysLeft: number;
}

export interface HomeQuickBarProps {
  examBanner: boolean;
  examNotice: HomeExamNotice | null;
  webShortcuts: WebSiteBookmark[];
  onOpenWeb?: () => void;
  onOpenWebUrl?: (url: string, title: string, openExternal?: boolean) => void;
  digestAutoWeekly: boolean;
  onToggleAutoWeekly: () => void;
  latestDigest: StoredDigest | null;
  onGenerateDigestLocal: (kind: DigestKind) => void;
  onReopenLatestDigest: (digest: StoredDigest) => void;
}

export function HomeQuickBar({
  examBanner,
  examNotice,
  webShortcuts,
  onOpenWeb,
  onOpenWebUrl,
  digestAutoWeekly,
  onToggleAutoWeekly,
  latestDigest,
  onGenerateDigestLocal,
  onReopenLatestDigest,
}: HomeQuickBarProps) {
  return (
    <section
      className={`min-w-0 rounded-2xl px-3 py-2 shadow-soft ring-1 lg:col-span-12 ${
        examBanner
          ? "bg-amber-400/15 ring-amber-500/40"
          : "bg-paper-50/95 ring-ink-900/[0.05]"
      }`}
      data-testid="home-quick-bar"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {examBanner && examNotice && (
          <div
            data-testid="home-exam-banner"
            className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-auto"
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-amber-500/20 text-amber-800">
              <AlertTriangleIcon className="h-4 w-4" />
            </span>
            <p className="min-w-0 text-label font-bold text-amber-900">
              {examNotice.daysLeft === 0 ? (
                <>今天考试：{examNotice.courseName || examNotice.title}</>
              ) : (
                <>
                  距离「{examNotice.courseName || examNotice.title}」考试还有{" "}
                  <span className="font-mono text-body">{examNotice.daysLeft}</span> 天
                </>
              )}
              <span className="ml-1.5 text-meta font-normal text-amber-800/80">
                0 元本地冲刺计划已就绪
              </span>
            </p>
          </div>
        )}

        <div
          data-testid="home-web-card"
          className="flex w-full min-w-0 flex-wrap items-center gap-1.5 lg:w-auto lg:flex-1"
        >
          <span className="inline-flex shrink-0 items-center gap-1.5 text-meta font-bold text-ink-700">
            <MonitorIcon className="h-4 w-4 text-ocean-700" />
            学习 Web
          </span>
          <button
            type="button"
            data-testid="home-web-open"
            onClick={onOpenWeb}
            className="btn-ghost !min-h-[32px] !px-2 !py-0.5 text-meta text-ocean-700"
          >
            进入空间 →
          </button>
          {webShortcuts.map((bookmark) => (
            <button
              key={bookmark.id}
              type="button"
              data-testid={`home-web-chip-${bookmark.id}`}
              onClick={() => onOpenWebUrl?.(bookmark.url, bookmark.name, bookmark.openExternal)}
              title={`${bookmark.name} · ${webHostname(bookmark.url)}`}
              className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 ring-1 ring-ink-900/[0.06] transition hover:bg-ocean-500/[0.06] hover:text-ocean-800"
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-ocean-500" />
              {bookmark.name}
            </button>
          ))}
          {webShortcuts.length === 0 && (
            <span className="text-meta text-ink-400">
              还没有书签，进入学习 Web 空间添加常用网站或恢复默认书签。
            </span>
          )}
        </div>

        <div
          data-testid="home-digest-card"
          className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 lg:w-auto lg:shrink-0"
        >
          <span className="inline-flex shrink-0 items-center gap-1 text-meta text-ink-500">
            <SparkleIcon className="h-3.5 w-3.5 text-amber-700" />
            <span className="font-bold text-ink-700">学习周报</span>
            <span className="text-ink-400">· 0 元本地</span>
          </span>
          <button
            type="button"
            data-testid="home-digest-weekly"
            onClick={() => onGenerateDigestLocal("weekly")}
            className="btn-ghost !min-h-[44px] [@media(min-width:1024px)_and_(hover:hover)_and_(pointer:fine)]:!min-h-[32px] !px-2.5 !py-1 text-meta whitespace-nowrap"
          >
            本周复盘
          </button>
          <button
            type="button"
            data-testid="home-digest-sprint"
            onClick={() => onGenerateDigestLocal("sprint")}
            className={`${
              examBanner ? "btn-primary" : "btn-secondary"
            } !min-h-[44px] [@media(min-width:1024px)_and_(hover:hover)_and_(pointer:fine)]:!min-h-[32px] !px-2.5 !py-1 text-meta whitespace-nowrap`}
          >
            考前冲刺
          </button>
          <label
            className="inline-flex cursor-pointer items-center gap-1.5 text-meta leading-snug text-ink-500"
            title="每周首次打开自动用本地算法刷新复盘"
          >
            <input
              type="checkbox"
              data-testid="home-digest-auto-weekly"
              checked={digestAutoWeekly}
              onChange={onToggleAutoWeekly}
              className="h-3.5 w-3.5 shrink-0 accent-ocean-600"
            />
            <span className="whitespace-nowrap">自动刷新</span>
          </label>
          {latestDigest && (
            <span
              data-testid="home-digest-latest"
              className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-ink-900/[0.04] px-2 py-0.5 text-meta text-ink-500"
            >
              <span className="min-w-0 max-w-[150px] truncate">上次：{latestDigest.title}</span>
              <button
                type="button"
                data-testid="home-digest-reopen"
                onClick={() => onReopenLatestDigest(latestDigest)}
                className="shrink-0 font-semibold text-ocean-700 hover:underline"
              >
                查看
              </button>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

export interface HomeDigestModalProps {
  open: boolean;
  onClose: () => void;
  digestKind: DigestKind;
  digestTitle: string;
  setDigestTitle: (v: string) => void;
  digestMarkdown: string;
  setDigestMarkdown: (v: string) => void;
  digestChannel: "local" | "webai" | "ai";
  setDigestChannel: (c: "local" | "webai" | "ai") => void;
  digestSprintCourseId: string;
  setDigestSprintCourseId: (id: string) => void;
  learningDigest: LearningDigest;
  persistLatestDigest: (
    kind: DigestKind,
    title: string,
    markdown: string,
    courseId: string | null,
  ) => void;
  activeCourses: Course[];
  aiWebBookmarks: WebSiteBookmark[];
  selectedDigestWebAi: WebSiteBookmark | null;
  setDigestWebAiId: (id: string) => void;
  onCopyOpenWebAi: () => void;
  digestPaste: string;
  setDigestPaste: (v: string) => void;
  onApplyPaste: () => void;
  digestBusy: boolean;
  onAiGenerate: () => void;
  digestError: string | null;
  setDigestError: (v: string | null) => void;
  onRegenerateLocal: (kind: DigestKind) => void;
  onSendHarness: () => void;
  onSaveNote: () => void;
}

export function HomeDigestModal({
  open,
  onClose,
  digestKind,
  digestTitle,
  setDigestTitle,
  digestMarkdown,
  setDigestMarkdown,
  digestChannel,
  setDigestChannel,
  digestSprintCourseId,
  setDigestSprintCourseId,
  learningDigest,
  persistLatestDigest,
  activeCourses,
  aiWebBookmarks,
  selectedDigestWebAi,
  setDigestWebAiId,
  onCopyOpenWebAi,
  digestPaste,
  setDigestPaste,
  onApplyPaste,
  digestBusy,
  onAiGenerate,
  digestError,
  setDigestError,
  onRegenerateLocal,
  onSendHarness,
  onSaveNote,
}: HomeDigestModalProps) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="学习复盘"
      data-testid="digest-drawer"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="my-4 w-full max-w-3xl rounded-3xl border border-ink-900/10 bg-paper-50 shadow-lift">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2
              data-testid="digest-title"
              className="truncate font-display text-lg font-bold text-ink-900"
            >
              {digestTitle || "学习复盘"}
            </h2>
            <p className="text-meta text-ink-400">
              {digestKind === "weekly" ? "本周复盘" : "考前冲刺"} · 默认 0 元本地秒出 · 可选深度润色
            </p>
          </div>
          <button
            type="button"
            data-testid="digest-close"
            onClick={onClose}
            aria-label="关闭复盘"
            className="rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </header>

        <div className="space-y-3 px-4 py-4 sm:px-5">
          <div
            role="tablist"
            aria-label="复盘生成通道"
            data-testid="digest-channels"
            className="flex flex-wrap gap-0.5 rounded-xl bg-ink-900/[0.05] p-0.5"
          >
            {(
              [
                { id: "local", label: "0 元本地算法" },
                { id: "webai", label: "免费网页 AI 深度润色" },
                { id: "ai", label: "进阶：AI 自动生成" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={digestChannel === item.id}
                data-testid={`digest-channel-${item.id}`}
                onClick={() => {
                  setDigestChannel(item.id);
                  setDigestError(null);
                }}
                className={
                  digestChannel === item.id
                    ? "rounded-lg bg-paper-50 px-3 py-1.5 text-meta font-semibold text-ink-800 shadow-sm"
                    : "rounded-lg px-3 py-1.5 text-meta font-semibold text-ink-500 hover:text-ink-700"
                }
              >
                {item.label}
              </button>
            ))}
          </div>

          {digestKind === "sprint" && (
            <label className="flex flex-wrap items-center gap-2 text-meta text-ink-500">
              冲刺课程
              <select
                data-testid="digest-sprint-course"
                value={digestSprintCourseId}
                onChange={(event) => {
                  const value = event.target.value;
                  setDigestSprintCourseId(value);
                  const plan = generateLocalExamSprintPlan(learningDigest, value || null);
                  setDigestTitle(plan.title);
                  setDigestMarkdown(plan.markdown);
                  persistLatestDigest("sprint", plan.title, plan.markdown, value || null);
                }}
                className="rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-800 outline-none focus:border-ocean-500"
              >
                <option value="">自动选择最紧迫课程</option>
                {activeCourses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {digestChannel === "local" && (
            <p
              data-testid="digest-local-note"
              className="rounded-xl border border-emerald-600/20 bg-emerald-500/[0.07] px-3 py-2 text-meta leading-relaxed text-emerald-800"
            >
              已由纯本地算法生成（0 联网 · 0 API 费）：聚合近 7 天专注、14 天 DDL/考试、错题错因与闪卡生词。可直接存为笔记，或切换上方通道让 AI 深度点评。
            </p>
          )}

          {digestChannel === "webai" && (
            <div
              data-testid="digest-webai-panel"
              className="space-y-2 rounded-2xl border border-ocean-500/25 bg-ocean-500/[0.04] p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <select
                  data-testid="digest-webai-select"
                  aria-label="选择免费网页 AI"
                  value={selectedDigestWebAi?.id ?? ""}
                  onChange={(event) => setDigestWebAiId(event.target.value)}
                  className="rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2 py-1.5 text-meta font-semibold text-ink-800 outline-none focus:border-ocean-500"
                >
                  {aiWebBookmarks.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.openExternal ? "（系统浏览器）" : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="digest-copy-open-webai"
                  onClick={onCopyOpenWebAi}
                  className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta"
                >
                  复制 Prompt 并打开网页 AI
                </button>
              </div>
              <p className="text-meta leading-relaxed text-ink-500">
                零风控：只复制 Prompt 并打开官方网页，不提取 Cookie、不代理请求、不自动填表 / 自动发送；请手动粘贴发送后把回复粘贴回下方。
              </p>
              <textarea
                data-testid="digest-paste-reply"
                value={digestPaste}
                onChange={(event) => setDigestPaste(event.target.value)}
                rows={4}
                placeholder="把网页 AI 的深度复盘回复粘贴到这里…"
                className="field w-full !py-2 text-sm leading-relaxed"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  data-testid="digest-apply-reply"
                  onClick={onApplyPaste}
                  className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta"
                >
                  写回复盘
                </button>
              </div>
            </div>
          )}

          {digestChannel === "ai" && (
            <div
              data-testid="digest-ai-panel"
              className="flex flex-wrap items-center gap-2 rounded-2xl border border-ink-900/10 bg-paper-50 p-3"
            >
              <button
                type="button"
                data-testid="digest-ai-generate"
                disabled={digestBusy}
                onClick={onAiGenerate}
                className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta disabled:opacity-50"
              >
                {digestBusy ? "AI 生成中…" : "用已配置 AI / Ollama 自动生成"}
              </button>
              <span className="text-meta text-ink-400">
                已配置模型 / 本机 Ollama 时可一键生成；未配置请用「免费网页 AI 深度润色」。
              </span>
            </div>
          )}

          {digestError && (
            <p
              data-testid="digest-error"
              className="rounded-xl border border-amber-500/35 bg-amber-400/15 px-3 py-2 text-meta text-amber-900"
            >
              {digestError}
            </p>
          )}

          <div
            data-testid="digest-markdown"
            className="max-h-[46vh] overflow-y-auto rounded-2xl border border-ink-900/[0.08] bg-paper-50 p-3.5"
          >
            <MarkdownBody markdown={digestMarkdown || "（暂无复盘内容）"} expanded />
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-ink-900/[0.07] px-4 py-3 sm:px-5">
          <button
            type="button"
            data-testid="digest-regenerate-local"
            onClick={() => onRegenerateLocal(digestKind)}
            className="btn-secondary !min-h-[34px] !px-3 !py-1.5 text-meta"
          >
            重新生成本地版本
          </button>
          <button
            type="button"
            data-testid="digest-send-harness"
            disabled={digestBusy}
            onClick={onSendHarness}
            className="btn-secondary !min-h-[34px] !px-3 !py-1.5 text-meta disabled:opacity-50"
          >
            交给 Harness 深度复盘
          </button>
          <button
            type="button"
            data-testid="digest-save-note"
            onClick={onSaveNote}
            className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta"
          >
            存为课程笔记
          </button>
        </footer>
      </div>
    </div>
  );
}
