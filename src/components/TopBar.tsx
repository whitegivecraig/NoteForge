import { useEffect, useRef, useState } from "react";
import type { SystemInfo } from "../lib/api";
import { useDeveloperMode } from "../lib/useDeveloperMode";
import {
  harnessEntryAria,
  harnessEntryLabel,
  harnessEntryMenuLabel,
  harnessEntryTitle,
} from "../lib/uiLabels";
import {
  CalendarIcon,
  DatabaseIcon,
  LayersIcon,
  LogoMark,
  MonitorIcon,
  MoonIcon,
  SearchIcon,
  SparkleIcon,
  SunIcon,
} from "./Icons";

export type WorkspaceTab = "home" | "notes" | "documents" | "flashcards" | "ai";
/** v1.5 三层极简导航 + v1.3 Batch 3 学习 Web：干净首页 / 纯单词本 / 学习 Web / 课程工作区。 */
export type ViewMode = "home" | "vocab" | "web" | "course";

interface TopBarProps {
  info: SystemInfo | null;
  online: boolean;
  /** 顶层场景模式；默认 course 以兼容旧调用。 */
  viewMode?: ViewMode;
  /** 从单词本 / 课程工作区返回干净首页。 */
  onExitToHome?: () => void;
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
  onOpenTimetable?: () => void;
  /** 首页顶栏直达「学习 Web」空间。 */
  onOpenWeb?: () => void;
  /** v2.3.0 手机版（< 640px）：主导航已换成底部单手 Tab 栏，顶栏精简（隐藏分屏入口）。 */
  phoneLayout?: boolean;
}

export function TopBar({
  online,
  viewMode = "course",
  onExitToHome,
  activeTab,
  onTabChange,
  sidebarOpen,
  onToggleSidebar,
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
  onOpenTimetable,
  onOpenWeb,
  phoneLayout = false,
}: TopBarProps) {
  const tabs: Array<{ id: WorkspaceTab; label: string; count?: number }> = [
    { id: "notes", label: "笔记" },
    { id: "documents", label: "阅读", count: documentCount },
    { id: "flashcards", label: "闪卡", count: flashcardCount },
    { id: "ai", label: "AI 助教" },
  ];
  const isCourse = viewMode === "course";
  const isHome = viewMode === "home";
  const isVocab = viewMode === "vocab";
  const isWeb = viewMode === "web";
  const developer = useDeveloperMode();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMoreOpen(false);
  }, [viewMode]);

  useEffect(() => {
    if (!moreOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [moreOpen]);

  const menuItemClass =
    "flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.06]";

  return (
    <header className="nf-topbar relative z-30 shrink-0 border-b border-ink-900/10 bg-paper-100/95 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div
        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 md:flex-nowrap ${
          isHome ? "mx-auto w-full max-w-[1688px] sm:px-5 lg:px-6" : "sm:px-4"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          {isCourse && (
            <>
              <button
                type="button"
                data-testid="course-back-home"
                onClick={onExitToHome}
                title="返回首页"
                aria-label="返回首页"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-1 rounded-lg border border-ink-900/12 bg-paper-50 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.05] lg:w-auto lg:px-2.5"
              >
                <span aria-hidden="true">←</span>
                <span className="hidden lg:inline">首页</span>
              </button>
              <div className="hidden items-center gap-2 xl:flex">
                <LogoMark className="h-7 w-7 shrink-0 rounded-lg shadow-sm" />
                <span className="font-display text-base font-bold tracking-tight text-ink-900">
                  NoteForge
                </span>
              </div>
              <button
                type="button"
                data-testid="sidebar-toggle"
                onClick={onToggleSidebar}
                aria-label={sidebarOpen ? "收起课程栏" : "展开课程栏"}
                aria-expanded={sidebarOpen}
                title={sidebarOpen ? "收起课程栏" : "展开课程栏"}
                className={`inline-flex h-9 min-w-0 max-w-[110px] shrink items-center gap-1 rounded-full border px-2.5 text-xs font-semibold transition sm:max-w-[200px] xl:max-w-[260px] ${
                  sidebarOpen
                    ? "border-ink-900/20 bg-ink-900 text-paper-50"
                    : "border-ink-900/15 bg-paper-50 text-ink-800 hover:bg-ink-900/[0.06]"
                }`}
              >
                <span data-testid="topbar-course-name" className="min-w-0 truncate">
                  {courseName || "课程空间"}
                </span>
                <span aria-hidden="true" className="shrink-0 text-meta opacity-70">
                  ▾
                </span>
              </button>
            </>
          )}

          {(isVocab || isWeb) && (
            <button
              type="button"
              data-testid={isWeb ? "web-back-home" : "vocab-back-home"}
              onClick={onExitToHome}
              title="返回首页"
              aria-label="返回首页"
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-ink-900/12 bg-paper-50 px-2.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.05]"
            >
              {isWeb ? "← 首页" : "← 返回首页"}
            </button>
          )}

          {(isHome || isVocab || isWeb) && (
            <div className="flex min-w-0 items-center gap-2">
              <LogoMark className="h-7 w-7 shrink-0 rounded-lg shadow-sm" />
              <span className="font-display text-base font-bold tracking-tight text-ink-900">
                {isVocab ? "单词本" : isWeb ? "学习 Web" : "NoteForge"}
              </span>
            </div>
          )}
        </div>

        {isCourse && (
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
                  className={`min-h-[36px] flex-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition md:flex-none lg:px-2 xl:px-3 ${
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
        )}

        <div className="order-2 flex shrink-0 items-center gap-1 md:order-3 xl:gap-1.5">
          {/* 宽屏（lg+）：常用工具直接展开（1024~1279 用紧凑间距 / 图标+tooltip） */}
          <div className="hidden items-center gap-1 lg:flex xl:gap-1.5">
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
            {isCourse && (
              <button
                type="button"
                onClick={onToggleSplitMode}
                title="左右分屏：左侧阅读/手写，右侧记笔记或 AI 助教"
                aria-label={splitMode ? "退出分屏" : "分屏"}
                aria-pressed={splitMode}
                className={`inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition lg:gap-1 lg:px-2 xl:gap-1.5 xl:px-2.5 ${
                  splitMode
                    ? "border-ocean-500/40 bg-ocean-500/10 text-ocean-700"
                    : "border-ink-900/10 bg-paper-50 text-ink-600 hover:bg-ink-900/[0.04]"
                }`}
              >
                <LayersIcon className="h-4 w-4 shrink-0" />
                <span>{splitMode ? "退出分屏" : "分屏"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onQuickSearch}
              title="快速检索笔记 (Ctrl+K)"
              aria-label="快速检索笔记"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 text-xs font-medium text-ink-600 transition hover:bg-ink-900/[0.04] lg:w-10 lg:gap-0 lg:px-0 xl:w-auto xl:gap-1.5 xl:px-3"
            >
              <SearchIcon className="h-4 w-4 shrink-0" />
              <span className="hidden xl:inline">检索</span>
              <kbd className="kbd-hint hidden rounded bg-ink-900/[0.06] px-1 text-meta font-mono text-ink-400 xl:inline">
                Ctrl+K
              </kbd>
            </button>

            {isHome && onOpenWeb && (
              <button
                type="button"
                data-testid="topbar-web-open"
                onClick={onOpenWeb}
                title="学习 Web：内置网课、网盘与学术导航"
                aria-label="学习 Web"
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] lg:w-10 lg:gap-0 lg:px-0 xl:w-auto xl:gap-1.5 xl:px-3"
              >
                <MonitorIcon className="h-4 w-4 shrink-0 text-ocean-600" />
                <span className="hidden xl:inline">学习 Web</span>
              </button>
            )}

            {onOpenTimetable && (
              <button
                type="button"
                data-testid="timetable-open-btn"
                onClick={onOpenTimetable}
                title="学期课表中枢：周课表、导入导出与今日下节课"
                aria-label="课表"
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] lg:gap-1 lg:px-2 xl:gap-1.5 xl:px-3"
              >
                <CalendarIcon className="h-4 w-4 shrink-0 text-ocean-600" />
                <span>课表</span>
              </button>
            )}

            {isCourse && onOpenHarness && (
              <button
                type="button"
                data-testid="harness-open-btn"
                onClick={onOpenHarness}
                title={harnessEntryTitle(developer)}
                aria-label={harnessEntryAria(developer)}
                className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] lg:gap-1 lg:px-2 xl:gap-1.5 xl:px-3"
              >
                <SparkleIcon className="h-4 w-4 shrink-0 text-ocean-600" />
                <span className="hidden xl:inline">{harnessEntryLabel(developer)}</span>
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
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-paper-50 px-3 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] lg:gap-1 lg:px-2 xl:gap-1.5 xl:px-3"
            >
              <DatabaseIcon className="h-4 w-4 shrink-0 text-ink-500" />
              <span>设置</span>
            </button>
          </div>

          {/* 平板 / 中小屏（< lg）：只露出 检索 + 更多，其余收进轻量下拉菜单 */}
          <div ref={moreRef} className="relative flex items-center gap-1.5 lg:hidden">
            <button
              type="button"
              onClick={onQuickSearch}
              title="快速检索笔记 (Ctrl+K)"
              aria-label="快速检索笔记"
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-xl border border-ink-900/10 bg-paper-50 px-2.5 text-xs font-medium text-ink-600 transition hover:bg-ink-900/[0.04]"
            >
              <SearchIcon className="h-4 w-4 shrink-0" />
              <span>检索</span>
            </button>
            <button
              type="button"
              data-testid="topbar-more"
              onClick={() => setMoreOpen((open) => !open)}
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              aria-label="更多"
              title="更多功能"
              className={`relative inline-flex h-10 shrink-0 items-center justify-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition ${
                moreOpen
                  ? "border-ink-900/20 bg-ink-900 text-paper-50"
                  : "border-ink-900/10 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
              }`}
            >
              <span aria-hidden="true" className="text-base leading-none">
                ⋯
              </span>
              <span>更多</span>
              {harnessOpenCount > 0 && (
                <span
                  data-testid="topbar-more-badge"
                  className="absolute -right-1.5 -top-1.5 grid h-5 min-w-[20px] place-items-center rounded-full bg-vermilion-600 px-1 text-meta font-bold leading-none text-white"
                >
                  {harnessOpenCount}
                </span>
              )}
            </button>

            {moreOpen && (
              <div
                data-testid="topbar-more-menu"
                role="menu"
                aria-label="更多功能"
                className="absolute right-0 top-[calc(100%+6px)] z-50 w-56 rounded-2xl border border-ink-900/12 bg-paper-50 p-1.5 shadow-lift"
              >
                {isHome && onOpenWeb && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-more-web"
                    aria-label="学习 Web"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenWeb();
                    }}
                    className={menuItemClass}
                  >
                    <MonitorIcon className="h-4 w-4 shrink-0 text-ocean-600" />
                    <span>学习 Web</span>
                  </button>
                )}
                {isCourse && !phoneLayout && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="topbar-more-split"
                    aria-label={splitMode ? "退出分屏" : "分屏"}
                    aria-pressed={splitMode}
                    onClick={() => {
                      setMoreOpen(false);
                      onToggleSplitMode();
                    }}
                    className={menuItemClass}
                  >
                    <LayersIcon className="h-4 w-4 shrink-0 text-ink-500" />
                    <span>{splitMode ? "退出分屏" : "分屏"}</span>
                  </button>
                )}
                {onOpenTimetable && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="timetable-open-btn"
                    aria-label="课表"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenTimetable();
                    }}
                    className={menuItemClass}
                  >
                    <CalendarIcon className="h-4 w-4 shrink-0 text-ocean-600" />
                    <span>课表</span>
                  </button>
                )}
                {isCourse && onOpenHarness && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="harness-open-btn"
                    aria-label={harnessEntryAria(developer)}
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenHarness();
                    }}
                    className={menuItemClass}
                  >
                    <SparkleIcon className="h-4 w-4 shrink-0 text-ocean-600" />
                    <span>{harnessEntryMenuLabel(developer)}</span>
                    {harnessOpenCount > 0 && (
                      <span
                        data-testid="harness-badge"
                        className="ml-auto rounded-full bg-ocean-600 px-1.5 text-meta font-bold leading-4 text-white"
                      >
                        {harnessOpenCount}
                      </span>
                    )}
                  </button>
                )}
                {onToggleTheme && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="theme-toggle"
                    aria-label={theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
                    onClick={() => {
                      setMoreOpen(false);
                      onToggleTheme();
                    }}
                    className={menuItemClass}
                  >
                    {theme === "dark" ? (
                      <SunIcon className="h-4 w-4 shrink-0 text-ink-500" />
                    ) : (
                      <MoonIcon className="h-4 w-4 shrink-0 text-ink-500" />
                    )}
                    <span>{theme === "dark" ? "浅色模式" : "深色模式"}</span>
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  aria-label="设置"
                  title={online ? "设置：同步、备份与导出、回收站与存储诊断" : "本地数据库初始化中"}
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenTools();
                  }}
                  className={menuItemClass}
                >
                  <DatabaseIcon className="h-4 w-4 shrink-0 text-ink-500" />
                  <span>设置</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
