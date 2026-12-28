import type { SystemInfo } from "../lib/api";
import {
  DatabaseIcon,
  LayersIcon,
  LogoMark,
  MoonIcon,
  SearchIcon,
  SparkleIcon,
  SunIcon,
} from "./Icons";

export type WorkspaceTab = "notes" | "documents" | "flashcards" | "ai";

interface TopBarProps {
  info: SystemInfo | null;
  online: boolean;
  activeTab: WorkspaceTab;
  onTabChange: (tab: WorkspaceTab) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** True when the course sidebar overlays the page (tablet / narrow screens). */
  compactSidebar?: boolean;
  splitMode: boolean;
  onToggleSplitMode: () => void;
  onOpenTools: () => void;
  onQuickSearch: () => void;
  courseName?: string;
  flashcardCount?: number;
  documentCount?: number;
  /** Resolved theme currently applied to <html>. */
  theme?: "light" | "dark";
  onToggleTheme?: () => void;
  /** Tasks waiting for / being processed by an external MCP harness. */
  harnessOpenCount?: number;
  onOpenHarness?: () => void;
}

export function TopBar({
  online,
  activeTab,
  onTabChange,
  sidebarOpen,
  onToggleSidebar,
  compactSidebar = false,
  splitMode,
  onToggleSplitMode,
  onOpenTools,
  onQuickSearch,
  courseName,
  flashcardCount = 0,
  documentCount = 0,
  theme = "light",
  onToggleTheme,
  harnessOpenCount = 0,
  onOpenHarness,
}: TopBarProps) {
  const tabs: Array<{ id: WorkspaceTab; label: string; count?: number }> = [
    { id: "notes", label: "笔记" },
    { id: "documents", label: "阅读 / 手写", count: documentCount },
    { id: "flashcards", label: "闪卡", count: flashcardCount },
    { id: "ai", label: "AI 助教" },
  ];

  return (
    <header className="z-30 shrink-0 border-b border-ink-900/10 bg-paper-100/95 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 sm:px-4 md:flex-nowrap">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            data-testid="sidebar-toggle"
            onClick={onToggleSidebar}
            aria-label={sidebarOpen ? "收起课程栏" : "展开课程栏"}
            aria-expanded={sidebarOpen}
            title={sidebarOpen ? "收起课程栏" : "展开课程栏"}
            className={
              compactSidebar
                ? `inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition ${
                    sidebarOpen
                      ? "border-ink-900/20 bg-ink-900 text-paper-50"
                      : "border-ink-900/15 bg-paper-50 text-ink-800 hover:bg-ink-900/[0.06]"
                  }`
                : `grid h-8 w-8 shrink-0 place-items-center rounded-lg border text-xs transition ${
                    sidebarOpen
                      ? "border-ink-900/15 bg-ink-900/[0.06] text-ink-900"
                      : "border-ink-900/10 bg-paper-50 text-ink-600 hover:bg-ink-900/[0.04]"
                  }`
            }
          >
            <LayersIcon className="h-4 w-4" />
            {compactSidebar && <span>课程空间</span>}
          </button>

          {/* On tablet / narrow screens the wordmark gives way to the labelled
              「课程空间」 button so the course list entry is self-explanatory. */}
          {!compactSidebar && (
            <div className="flex items-center gap-2">
              <LogoMark className="h-7 w-7 shrink-0 rounded-lg shadow-sm" />
              <span className="font-display text-base font-bold tracking-tight text-ink-900">
                NoteForge
              </span>
              {courseName && (
                <span className="hidden max-w-[140px] truncate rounded-md bg-ink-900/[0.06] px-2 py-0.5 text-meta font-medium text-ink-600 xl:inline-block">
                  {courseName}
                </span>
              )}
            </div>
          )}
          {compactSidebar && sidebarOpen && courseName && (
            <span className="hidden max-w-[110px] truncate text-meta font-medium text-ink-500 sm:inline-block">
              {courseName}
            </span>
          )}
        </div>

        <nav
          aria-label="主工作区切换"
          className="order-3 flex w-full shrink-0 items-center justify-center gap-1 rounded-xl border border-ink-900/10 bg-paper-50/80 p-0.5 md:order-2 md:w-auto"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => onTabChange(tab.id)}
                className={`min-h-[36px] flex-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition md:flex-none lg:px-3 ${
                  active
                    ? "bg-ink-900 text-paper-50 shadow-sm"
                    : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
                }`}
              >
                {tab.label}
                {typeof tab.count === "number" && tab.count > 0 ? ` (${tab.count})` : ""}
              </button>
            );
          })}
        </nav>

        <div className="order-2 flex shrink-0 items-center gap-1.5 md:order-3">
          {onToggleTheme && (
            <button
              type="button"
              data-testid="theme-toggle"
              onClick={onToggleTheme}
              title={theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
              aria-label={theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-ink-900/10 bg-paper-50 p-0 text-xs font-semibold text-ink-600 transition hover:bg-ink-900/[0.04]"
            >
              {theme === "dark" ? (
                <SunIcon className="h-4 w-4 shrink-0" />
              ) : (
                <MoonIcon className="h-4 w-4 shrink-0" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleSplitMode}
            title="左右分屏：左侧阅读/手写，右侧记笔记或 AI 助教"
            aria-label={splitMode ? "退出分屏" : "分屏"}
            aria-pressed={splitMode}
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-0 text-xs font-semibold transition lg:w-auto lg:px-3 ${
              splitMode
                ? "border-ocean-500/40 bg-ocean-500/10 text-ocean-700"
                : "border-ink-900/10 bg-paper-50 text-ink-600 hover:bg-ink-900/[0.04]"
            }`}
          >
            <LayersIcon className="h-4 w-4 shrink-0" />
            <span className="hidden lg:inline">{splitMode ? "退出分屏" : "分屏"}</span>
          </button>

          <button
            type="button"
            onClick={onQuickSearch}
            title="快速检索笔记 (Ctrl+K)"
            aria-label="快速检索笔记"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-paper-50 px-0 text-xs font-medium text-ink-600 transition hover:bg-ink-900/[0.04] lg:w-auto lg:px-3"
          >
            <SearchIcon className="h-4 w-4 shrink-0" />
            <span className="hidden lg:inline">检索</span>
            <kbd className="kbd-hint hidden rounded bg-ink-900/[0.06] px-1 text-meta font-mono text-ink-400 lg:inline">
              Ctrl+K
            </kbd>
          </button>

          {onOpenHarness && (
            <button
              type="button"
              data-testid="harness-open-btn"
              onClick={onOpenHarness}
              title="交给 Harness 整理：待整理队列与 MCP 接入"
              aria-label="交给 Harness 整理"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-paper-50 px-0 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] lg:w-auto lg:px-3"
            >
              <SparkleIcon className="h-4 w-4 shrink-0 text-ocean-600" />
              <span className="hidden lg:inline">Harness</span>
              {harnessOpenCount > 0 && (
                <span
                  data-testid="harness-badge"
                  className="rounded-full bg-ocean-600 px-1.5 text-meta font-bold leading-4 text-white"
                >
                  {harnessOpenCount}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onOpenTools}
            title={online ? "设置：同步、备份与导出、回收站与存储诊断" : "本地数据库初始化中"}
            aria-label="设置"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-paper-50 px-0 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] sm:w-auto sm:px-3"
          >
            <DatabaseIcon className="h-4 w-4 shrink-0 text-ink-500" />
            <span className="hidden sm:inline">设置</span>
          </button>
        </div>
      </div>
    </header>
  );
}
