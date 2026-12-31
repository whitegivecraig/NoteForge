/* eslint-disable @typescript-eslint/no-explicit-any */
// 阅读器悬浮功能面板：截图提示条、错误条、页内查找浮条、书签/手写页浮层，以及划词操作条/快捷查词气泡/错题与生词本面板；挂在阅读区悬浮容器内，状态与回调由编排壳注入。
import { SpeakButton } from ".././SpeakButton";
import { CameraIcon, LoaderIcon, SparkleIcon, XIcon } from ".././Icons";
import { MISTAKE_REASONS } from "../../lib/mistake";
import { useDeveloperMode } from "../../lib/useDeveloperMode";
import { learningLanguageProfile } from "../../lib/learningLanguage";
import { useLearningLanguage } from "../../lib/useLearningLanguage";
import {
  readerClipPrompt,
  readerClipTargetLabel,
  readerClipTargetTitle,
  readerClipWholePageLabel,
} from "../../lib/uiLabels";
export interface ReaderOverlaysDeps {
  clipMode: any;
  clipTarget: any;
  setClipTarget: (value: any) => void;
  clipMistakeReason: any;
  setClipMistakeReason: (value: any) => void;
  clipSaving: any;
  harnessSending: any;
  sendClipRegionToHarness: (...args: any[]) => any;
  pageNumber: any;
  captureClipAsMistake: (...args: any[]) => any;
  captureClipRegion: (...args: any[]) => any;
  setClipMode: (value: any) => void;
  error: any;
  findOpen: any;
  bookmarksOpen: any;
  runFind: (...args: any[]) => any;
  findQuery: any;
  setFindQuery: (value: any) => void;
  findBusy: any;
  loading: any;
  findProgress: any;
  findResults: any;
  findIndex: any;
  stepFind: (...args: any[]) => any;
  findDone: any;
  setFindOpen: (value: any) => void;
  setFindFocus: (value: any) => void;
  jumpToFindHit: (...args: any[]) => any;
  bookmarkTab: any;
  setBookmarkTab: (value: any) => void;
  bookmarks: any[];
  handwritingPages: any[];
  toggleBookmarkHere: (...args: any[]) => any;
  setBookmarksOpen: (value: any) => void;
  jumpToPage: (...args: any[]) => any;
  removeBookmark: (...args: any[]) => any;
}

export function ReaderOverlays(props: ReaderOverlaysDeps) {
  const {
    clipMode,
    clipTarget,
    setClipTarget,
    clipMistakeReason,
    setClipMistakeReason,
    clipSaving,
    harnessSending,
    sendClipRegionToHarness,
    pageNumber,
    captureClipAsMistake,
    captureClipRegion,
    setClipMode,
    error,
    findOpen,
    bookmarksOpen,
    runFind,
    findQuery,
    setFindQuery,
    findBusy,
    loading,
    findProgress,
    findResults,
    findIndex,
    stepFind,
    findDone,
    setFindOpen,
    setFindFocus,
    jumpToFindHit,
    bookmarkTab,
    setBookmarkTab,
    bookmarks,
    handwritingPages,
    toggleBookmarkHere,
    setBookmarksOpen,
    jumpToPage,
    removeBookmark,
  } = props;
  const developer = useDeveloperMode();
  return (
    <>
          {clipMode && (
            <div className="pointer-events-auto flex max-h-[45vh] w-full max-w-4xl flex-wrap items-center justify-between gap-2 overflow-y-auto rounded-xl border border-amber-500/30 bg-paper-50/95 px-3 py-2 text-xs text-amber-900 shadow-lg backdrop-blur-md">
              <span className="min-w-0 flex-1">
                {clipTarget === "harness"
                  ? readerClipPrompt(developer)
                  : clipTarget === "mistake"
                    ? "收入错题本：拖拽框选题目区域（自动创建错题笔记 + 1 张重刷闪卡，并附原文页码回跳；按 Esc 取消）"
                    : "截图记笔记：拖拽框选区域（存为图片摘录并插入笔记；长按页面或 Ctrl+Shift+S 也可进入；按 Esc 取消）"}
              </span>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="截图去向"
                  className="inline-flex items-center rounded-lg border border-amber-600/30 bg-paper-50/70 p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={clipTarget === "note"}
                    data-testid="clip-target-note"
                    onClick={() => setClipTarget("note")}
                    title="截图记笔记：保存为图片摘录 + 插入笔记"
                    className={`nf-compact-btn rounded-md px-2 py-1 text-meta font-semibold transition ${
                      clipTarget === "note"
                        ? "bg-amber-500/35 text-amber-900"
                        : "text-amber-800/70 hover:text-amber-900"
                    }`}
                  >
                    截图记笔记
                  </button>
                  <button
                    type="button"
                    aria-pressed={clipTarget === "harness"}
                    data-testid="clip-target-harness"
                    onClick={() => setClipTarget("harness")}
                    title={readerClipTargetTitle(developer)}
                    className={`nf-compact-btn rounded-md px-2 py-1 text-meta font-semibold transition ${
                      clipTarget === "harness"
                        ? "bg-emerald-500/30 text-emerald-900"
                        : "text-amber-800/70 hover:text-amber-900"
                    }`}
                  >
                    {readerClipTargetLabel(developer)}
                  </button>
                  <button
                    type="button"
                    aria-pressed={clipTarget === "mistake"}
                    data-testid="clip-target-mistake"
                    onClick={() => setClipTarget("mistake")}
                    title="收入错题本：创建错题笔记（截图 + OCR + 原文回跳）并自动建 1 张重刷闪卡"
                    className={`nf-compact-btn rounded-md px-2 py-1 text-meta font-semibold transition ${
                      clipTarget === "mistake"
                        ? "bg-vermilion-500/25 text-vermilion-700"
                        : "text-amber-800/70 hover:text-amber-900"
                    }`}
                  >
                    收入错题本
                  </button>
                </div>
                {clipTarget === "mistake" && (
                  <label className="inline-flex items-center gap-1 text-meta font-semibold text-amber-900">
                    <span className="hidden sm:inline">错因</span>
                    <select
                      data-testid="clip-mistake-reason"
                      aria-label="错题错因"
                      value={clipMistakeReason}
                      onChange={(event) => setClipMistakeReason(event.target.value)}
                      className="min-h-[28px] rounded-md border border-amber-600/30 bg-paper-50/80 px-1.5 py-0.5 text-meta font-semibold text-amber-900"
                    >
                      {MISTAKE_REASONS.map((reason) => (
                        <option key={reason} value={reason}>
                          {reason}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  disabled={clipSaving || (clipTarget === "harness" && harnessSending)}
                  onClick={() => {
                    if (clipTarget === "harness") {
                      void sendClipRegionToHarness(pageNumber, { x: 0, y: 0, w: 1, h: 1 });
                    } else if (clipTarget === "mistake") {
                      void captureClipAsMistake(pageNumber, { x: 0, y: 0, w: 1, h: 1 });
                    } else {
                      void captureClipRegion(pageNumber, { x: 0, y: 0, w: 1, h: 1 });
                    }
                  }}
                  className="nf-compact-btn inline-flex items-center gap-1 rounded-lg border border-amber-600/35 bg-paper-50/70 px-2.5 py-1 text-meta font-semibold text-amber-900 hover:bg-paper-50 disabled:opacity-50"
                >
                  {clipTarget === "harness" ? (
                    <SparkleIcon className="h-4 w-4" />
                  ) : (
                    <CameraIcon className="h-4 w-4" />
                  )}
                  {clipTarget === "harness"
                    ? readerClipWholePageLabel(developer)
                    : clipTarget === "mistake"
                      ? "整页收入错题本"
                      : "整页截图"}
                </button>
                <button
                  type="button"
                  onClick={() => setClipMode(false)}
                  className="nf-compact-btn inline-flex items-center gap-1 rounded-lg border border-amber-600/25 bg-amber-400/20 px-2.5 py-1 text-meta font-semibold text-amber-900 hover:bg-amber-400/35"
                >
                  <XIcon className="h-4 w-4" />
                  取消
                </button>
              </div>
            </div>
          )}
          {error && (
            <p className="pointer-events-auto w-full max-w-4xl rounded-xl border border-vermilion-500/25 bg-paper-50/95 px-3 py-2 text-xs text-vermilion-700 shadow-lg backdrop-blur-md">
              {error}
            </p>
          )}
          {(findOpen || bookmarksOpen) && (
            <div
              className={`pointer-events-auto max-h-[45vh] w-full max-w-4xl overflow-y-auto rounded-xl border border-ink-900/15 bg-paper-50/95 p-3 text-xs shadow-lg backdrop-blur-md ${
                findOpen ? "max-w-3xl" : ""
              }`}
            >
          {findOpen && (
            <div data-testid="reader-find-panel">
              <form
                className="flex flex-wrap items-center gap-1.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void runFind();
                }}
              >
                <input
                  value={findQuery}
                  onChange={(event) => setFindQuery(event.target.value)}
                  placeholder="在本文档里查找…"
                  aria-label="页内查找"
                  data-testid="reader-find-input"
                  className="min-h-[32px] w-44 rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                />
                <button
                  type="submit"
                  disabled={findBusy || loading || findQuery.trim().length === 0}
                  data-testid="reader-find-submit"
                  className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-50"
                >
                  {findBusy ? "查找中…" : "查找"}
                </button>
                {findBusy && findProgress && findProgress.total > 0 && (
                  <span data-testid="reader-find-progress" className="text-meta text-ink-500">
                    已扫描 {findProgress.scanned}/{findProgress.total} 页
                  </span>
                )}
                {findResults.length > 0 && (
                  <>
                    <span data-testid="reader-find-count" className="text-meta text-ink-500">
                      共 {findResults.length} 处 · 第 {findIndex + 1} 处
                    </span>
                    <button
                      type="button"
                      data-testid="reader-find-prev"
                      onClick={() => stepFind(-1)}
                      className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                    >
                      上一处
                    </button>
                    <button
                      type="button"
                      data-testid="reader-find-next"
                      onClick={() => stepFind(1)}
                      className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                    >
                      下一处
                    </button>
                  </>
                )}
                {findDone && findResults.length === 0 && (
                  <span data-testid="reader-find-empty" className="text-meta text-ink-400">
                    没有找到「{findQuery.trim()}」
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setFindOpen(false);
                    setFindFocus(null);
                  }}
                  className="ml-auto text-meta text-ink-400 hover:text-ink-700"
                >
                  收起
                </button>
              </form>
              {findResults.length > 0 && (
                <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto" data-testid="reader-find-list">
                  {findResults.slice(0, 60).map((hit: any, idx: any) => (
                    <li key={`${hit.page}-${idx}`}>
                      <button
                        type="button"
                        data-testid={`reader-find-hit-${hit.page}`}
                        onClick={() => jumpToFindHit(idx)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left transition ${
                          idx === findIndex
                            ? "bg-amber-400/25 text-amber-900"
                            : "text-ink-600 hover:bg-ink-900/[0.04]"
                        }`}
                      >
                        <span className="shrink-0 font-mono text-meta text-ink-500">第 {hit.page} 页</span>
                        <span className="min-w-0 flex-1 truncate text-meta">{hit.snippet}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {bookmarksOpen && (
            <div data-testid="reader-bookmark-panel">
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <div
                  role="tablist"
                  aria-label="书签与手写页"
                  className="inline-flex items-center rounded-lg border border-ink-900/10 bg-paper-50 p-0.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bookmarkTab === "bookmarks"}
                    data-testid="reader-bookmark-tab-bookmarks"
                    onClick={() => setBookmarkTab("bookmarks")}
                    className={`nf-compact-btn inline-flex h-7 items-center justify-center rounded-md px-2.5 text-meta font-semibold transition ${
                      bookmarkTab === "bookmarks"
                        ? "bg-ink-900 text-paper-50 shadow-sm"
                        : "text-ink-500 hover:text-ink-800"
                    }`}
                  >
                    书签{bookmarks.length > 0 ? ` ${bookmarks.length}` : ""}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={bookmarkTab === "ink"}
                    data-testid="reader-bookmark-tab-ink"
                    onClick={() => setBookmarkTab("ink")}
                    className={`nf-compact-btn inline-flex h-7 items-center justify-center rounded-md px-2.5 text-meta font-semibold transition ${
                      bookmarkTab === "ink"
                        ? "bg-ink-900 text-paper-50 shadow-sm"
                        : "text-ink-500 hover:text-ink-800"
                    }`}
                  >
                    手写页{handwritingPages.length > 0 ? ` ${handwritingPages.length}` : ""}
                  </button>
                </div>
                {bookmarkTab === "bookmarks" && (
                  <>
                    <button
                      type="button"
                      data-testid="reader-bookmark-current"
                      onClick={toggleBookmarkHere}
                      className="nf-compact-btn rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
                    >
                      {bookmarks.some((item) => item.page === pageNumber)
                        ? `取消第 ${pageNumber} 页书签`
                        : `给第 ${pageNumber} 页加书签`}
                    </button>
                    <span className="text-meta text-ink-400">
                      {bookmarks.length > 0 ? `共 ${bookmarks.length} 个书签` : "还没有书签"}
                    </span>
                  </>
                )}
                {bookmarkTab === "ink" && (
                  <span className="text-meta text-ink-400">
                    {handwritingPages.length > 0
                      ? `共 ${handwritingPages.length} 页有手写 / 批注`
                      : "还没有手写页"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setBookmarksOpen(false)}
                  className="nf-compact-btn ml-auto text-meta text-ink-400 hover:text-ink-700"
                >
                  收起
                </button>
              </div>
              {bookmarkTab === "bookmarks" && bookmarks.length > 0 && (
                <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto" data-testid="reader-bookmark-list">
                  {bookmarks.map((item) => (
                    <li key={item.page} className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`reader-bookmark-${item.page}`}
                        onClick={() => jumpToPage(item.page)}
                        className="nf-compact-btn min-h-[28px] flex-1 rounded-lg px-2 py-1 text-left text-meta text-ink-700 transition hover:bg-ink-900/[0.04]"
                      >
                        第 {item.page} 页
                      </button>
                      <button
                        type="button"
                        aria-label={`删除第 ${item.page} 页书签`}
                        onClick={() => removeBookmark(item.page)}
                        className="nf-compact-btn rounded-lg px-2 py-1 text-meta text-ink-400 hover:text-vermilion-600"
                      >
                        删除
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {bookmarkTab === "ink" && (
                handwritingPages.length > 0 ? (
                  <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto" data-testid="reader-ink-page-list">
                    {handwritingPages.map((entry) => (
                      <li key={entry.page}>
                        <button
                          type="button"
                          data-testid={`reader-ink-page-${entry.page}`}
                          onClick={() => {
                            jumpToPage(entry.page);
                            setBookmarksOpen(false);
                          }}
                          className={`nf-compact-btn flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-meta transition ${
                            entry.page === pageNumber
                              ? "bg-amber-400/25 text-amber-900"
                              : "text-ink-700 hover:bg-ink-900/[0.04]"
                          }`}
                        >
                          <span className="font-mono">第 {entry.page} 页</span>
                          <span className="text-meta text-ink-400">
                            {[entry.hasInk ? "手写笔画" : "", entry.hasAnnotation ? "批注 / 高亮" : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="py-3 text-center text-meta text-ink-400" data-testid="reader-ink-page-empty">
                    还没有手写页面：切到「手写」用笔或荧光笔在页面上批注后，会在这里按页码汇总。
                  </p>
                )
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

export interface ReaderSelectionPanelsDeps {
  selectedText: any;
  selectionNotice: any;
  savingSelection: any;
  handleSaveHighlight: (...args: any[]) => any;
  handleSaveExcerpt: (...args: any[]) => any;
  penOnly: any;
  askAiAboutSelection: (...args: any[]) => any;
  vocabOpen: any;
  openVocabDraft: (...args: any[]) => any;
  selectionMistakeSaving: any;
  selectionMistakeOpen: any;
  setSelectionMistakeOpen: (value: any) => void;
  setVocabOpen: (value: any) => void;
  closeQuickLookup: (...args: any[]) => any;
  quickLookupMode: any;
  quickLookupLoading: any;
  runQuickLookup: (...args: any[]) => any;
  quickLookupOpen: any;
  quickLookupResult: any;
  quickLookupError: any;
  quickTranslation: any;
  selectionMistakeReason: any;
  setSelectionMistakeReason: (value: any) => void;
  pageNumber: any;
  handleSaveSelectionMistake: (...args: any[]) => any;
  vocabWord: any;
  closeVocabDraft: (...args: any[]) => any;
  vocabDuplicate: any;
  setVocabWord: (value: any) => void;
  vocabPhonetic: any;
  setVocabPhonetic: (value: any) => void;
  vocabMeaning: any;
  setVocabMeaning: (value: any) => void;
  vocabRoots: any;
  setVocabRoots: (value: any) => void;
  vocabSentence: any;
  setVocabSentence: (value: any) => void;
  vocabPage: any;
  vocabAiBusy: any;
  vocabSaving: any;
  runVocabAiComplete: (...args: any[]) => any;
  handleSaveVocab: (...args: any[]) => any;
  vocabNotice: any;
}

export function ReaderSelectionPanels(props: ReaderSelectionPanelsDeps) {
  const learningLanguage = useLearningLanguage();
  const speechLang = learningLanguageProfile(learningLanguage).ttsLang;
  const {
    selectedText,
    selectionNotice,
    savingSelection,
    handleSaveHighlight,
    handleSaveExcerpt,
    penOnly,
    askAiAboutSelection,
    vocabOpen,
    openVocabDraft,
    selectionMistakeSaving,
    selectionMistakeOpen,
    setSelectionMistakeOpen,
    setVocabOpen,
    closeQuickLookup,
    quickLookupMode,
    quickLookupLoading,
    runQuickLookup,
    quickLookupOpen,
    quickLookupResult,
    quickLookupError,
    quickTranslation,
    selectionMistakeReason,
    setSelectionMistakeReason,
    pageNumber,
    handleSaveSelectionMistake,
    vocabWord,
    closeVocabDraft,
    vocabDuplicate,
    setVocabWord,
    vocabPhonetic,
    setVocabPhonetic,
    vocabMeaning,
    setVocabMeaning,
    vocabRoots,
    setVocabRoots,
    vocabSentence,
    setVocabSentence,
    vocabPage,
    vocabAiBusy,
    vocabSaving,
    runVocabAiComplete,
    handleSaveVocab,
    vocabNotice,
  } = props;
  return (
    <>
          {/* 独立浮层承载划词操作栏与提示，避免增减 DOM 高度导致阅读器滚动区抖动。 */}
          {(selectedText || selectionNotice) && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-2">
              <div
                data-nf-selection-bar="true"
                className="pointer-events-auto flex max-h-[65vh] w-full max-w-4xl flex-wrap items-center justify-between gap-2 overflow-y-auto rounded-xl border border-amber-500/40 bg-paper-50/95 px-3 py-2 text-xs shadow-lift backdrop-blur-md"
              >
                <p className="min-w-0 flex-1 truncate text-ink-700">
                  {selectedText
                    ? `已选中：「${selectedText.slice(0, 60)}${selectedText.length > 60 ? "…" : ""}」`
                    : selectionNotice}
                </p>
                {selectedText && (
                  <div
                    className="flex shrink-0 items-center gap-1.5"
                    onMouseDown={(event) => event.preventDefault()}
                  >
                    <button
                      type="button"
                      disabled={savingSelection}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void handleSaveHighlight()}
                      className="rounded-lg border border-amber-500/40 bg-amber-400/25 px-2.5 py-1 text-meta font-semibold text-amber-900 hover:bg-amber-400/35 disabled:opacity-50"
                    >
                      高亮标注
                    </button>
                    <button
                      type="button"
                      disabled={savingSelection}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void handleSaveExcerpt()}
                      className="rounded-lg border border-ocean-500/35 bg-ocean-500/15 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/25 disabled:opacity-50"
                    >
                      存为摘录
                    </button>
                    {!penOnly && (
                      <button
                        type="button"
                        data-testid="reader-ask-ai"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => askAiAboutSelection()}
                        title="把选中文字带入右侧协同侧栏的 AI 助教提问，无需退出阅读器"
                        className="rounded-lg border border-violet-500/35 bg-violet-600/10 px-2.5 py-1 text-meta font-semibold text-violet-700 hover:bg-violet-600/20"
                      >
                        问 AI
                      </button>
                    )}
                    {!penOnly && (
                      <button
                        type="button"
                        data-testid="reader-vocab-add"
                        disabled={vocabOpen}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => openVocabDraft()}
                        className="rounded-lg border border-ocean-700/30 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/15 disabled:opacity-50"
                      >
                        加入生词本
                      </button>
                    )}
                    {!penOnly && (
                      <button
                        type="button"
                        data-testid="reader-selection-mistake"
                        disabled={savingSelection || selectionMistakeSaving}
                        aria-expanded={selectionMistakeOpen}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => {
                          setSelectionMistakeOpen((open: any) => !open);
                          setVocabOpen(false);
                          closeQuickLookup();
                        }}
                        title="把选中文字收入错题本（附原文页码回跳与错因标签）"
                        className={`rounded-lg border px-2.5 py-1 text-meta font-semibold transition disabled:opacity-50 ${
                          selectionMistakeOpen
                            ? "border-vermilion-500/45 bg-vermilion-500/20 text-vermilion-700"
                            : "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600 hover:bg-vermilion-500/20"
                        }`}
                      >
                        收错题
                      </button>
                    )}
                    {!penOnly && quickLookupMode && (
                      <button
                        type="button"
                        data-testid="reader-quick-lookup"
                        disabled={quickLookupLoading}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => void runQuickLookup()}
                        className="rounded-lg border border-ocean-700/30 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/20 disabled:opacity-50"
                      >
                        {quickLookupLoading
                          ? quickLookupMode === "word"
                            ? "查词中…"
                            : "翻译中…"
                          : quickLookupMode === "word"
                            ? "查词"
                            : "翻译"}
                      </button>
                    )}
                  </div>
                )}
                {selectedText && quickLookupOpen && !penOnly && (
                  <div
                    data-testid="reader-quick-lookup-panel"
                    className="w-full basis-full rounded-xl border border-ocean-500/25 bg-paper-50/90 p-2.5 text-meta text-ink-700"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="font-semibold text-ink-800">
                          {quickLookupMode === "word" ? "查词" : "翻译"}
                        </span>
                        {quickLookupMode === "word" && (
                          <SpeakButton
                            text={quickLookupResult?.word || selectedText.trim()}
                            lang={speechLang}
                            label={`朗读单词 ${quickLookupResult?.word || selectedText.trim()}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-900/10 bg-paper-50 text-ocean-700 transition hover:bg-ocean-500/10"
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={closeQuickLookup}
                        className="text-meta text-ink-400 hover:text-ink-700"
                      >
                        收起
                      </button>
                    </div>
                    {quickLookupLoading && (
                      <p className="flex items-center gap-1.5 text-meta text-ink-400">
                        <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                        {quickLookupMode === "word" ? "正在查询释义…" : "正在翻译…"}
                      </p>
                    )}
                    {quickLookupError && (
                      <p className="text-meta text-vermilion-600" data-testid="reader-quick-lookup-error">
                        {quickLookupError}
                      </p>
                    )}
                    {quickLookupMode === "word" && quickLookupResult && (
                      <div data-testid="reader-quick-lookup-result">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="font-display text-base font-bold text-ink-900">
                            {quickLookupResult.word}
                          </span>
                          {quickLookupResult.phonetic && (
                            <span className="font-mono text-meta text-ink-500">
                              {quickLookupResult.phonetic}
                            </span>
                          )}
                          {quickLookupResult.source === "offline" && (
                            <span
                              data-testid="reader-quick-lookup-source"
                              className="rounded bg-emerald-600/10 px-1.5 py-0.5 text-meta font-semibold text-emerald-800"
                            >
                              离线词典
                            </span>
                          )}
                        </div>
                        {quickLookupResult.chineseMeaning && (
                          <p className="mt-1 text-xs font-semibold text-ink-900">
                            {quickLookupResult.chineseMeaning}
                          </p>
                        )}
                        {quickLookupResult.definitions.slice(0, 3).map((def: any, idx: any) => (
                          <p key={`${def.partOfSpeech}-${idx}`} className="mt-0.5 text-meta leading-relaxed text-ink-600">
                            {def.partOfSpeech && (
                              <span className="mr-1 rounded bg-ocean-500/10 px-1 font-mono text-meta font-semibold text-ocean-700">
                                {def.partOfSpeech}
                              </span>
                            )}
                            {def.meanings.filter(Boolean).join("; ")}
                          </p>
                        ))}
                        {quickLookupResult.notice && (
                          <p className="mt-1 rounded-lg bg-amber-400/15 px-2 py-1 text-meta text-amber-900">
                            {quickLookupResult.notice}
                          </p>
                        )}
                      </div>
                    )}
                    {quickLookupMode === "translate" && quickTranslation && (
                      <p
                        className="rounded-lg border border-slate-400/20 bg-slate-400/[0.08] px-2.5 py-1.5 text-xs leading-relaxed text-slate-600"
                        data-testid="reader-quick-translation"
                      >
                        {quickTranslation}
                      </p>
                    )}
                  </div>
                )}
                {selectedText && selectionMistakeOpen && !penOnly && (
                  <div
                    data-testid="reader-mistake-panel"
                    onMouseDown={(event) => event.preventDefault()}
                    className="w-full basis-full rounded-xl border border-vermilion-500/25 bg-paper-50/90 p-2.5 text-meta text-ink-700"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink-800">
                        收入错题本 · 选择错因
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectionMistakeOpen(false)}
                        className="text-meta text-ink-400 hover:text-ink-700"
                      >
                        收起
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {MISTAKE_REASONS.map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          aria-pressed={selectionMistakeReason === reason}
                          data-testid={`reader-mistake-reason-${reason}`}
                          onClick={() => setSelectionMistakeReason(reason)}
                          className={`rounded-lg border px-2 py-1 text-meta font-semibold transition ${
                            selectionMistakeReason === reason
                              ? "border-vermilion-500/45 bg-vermilion-500/20 text-vermilion-700"
                              : "border-ink-900/10 bg-paper-50 text-ink-600 hover:bg-vermilion-500/10"
                          }`}
                        >
                          {reason}
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-meta text-ink-400">
                        将附原文 P.{pageNumber} 回跳，可在「错题重刷」里遮盖解析重做
                      </span>
                      <button
                        type="button"
                        data-testid="reader-mistake-save"
                        disabled={selectionMistakeSaving}
                        onClick={() => void handleSaveSelectionMistake()}
                        className="btn-primary !px-3 !py-1.5 text-meta"
                      >
                        {selectionMistakeSaving ? "保存中…" : "收入错题本"}
                      </button>
                    </div>
                  </div>
                )}
                {selectedText && vocabOpen && !penOnly && (
                  <div
                    data-testid="reader-vocab-panel"
                    className="w-full basis-full rounded-xl border border-ocean-500/25 bg-paper-50/90 p-2.5 text-meta text-ink-700"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-ink-800">加入生词本</span>
                        {vocabWord.trim() && (
                          <SpeakButton
                            text={vocabWord.trim()}
                            label={`朗读单词 ${vocabWord.trim()}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-ink-900/10 bg-paper-50 text-ink-600 transition hover:bg-ink-900/[0.06]"
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={closeVocabDraft}
                        className="text-meta text-ink-400 hover:text-ink-700"
                      >
                        收起
                      </button>
                    </div>
                    {vocabDuplicate && (
                      <p
                        data-testid="reader-vocab-duplicate"
                        className="mb-1.5 rounded-lg border border-amber-500/30 bg-amber-400/15 px-2 py-1 text-meta text-amber-900"
                      >
                        单词本里已有「{vocabWord.trim()}」，仍可再次入库补充新语境。
                      </p>
                    )}
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-0.5 block text-ink-500">词条</span>
                        <input
                          value={vocabWord}
                          onChange={(event) => setVocabWord(event.target.value)}
                          placeholder="要记的生词"
                          className="min-h-[32px] w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-0.5 block text-ink-500">音标（可选）</span>
                        <input
                          value={vocabPhonetic}
                          onChange={(event) => setVocabPhonetic(event.target.value)}
                          placeholder="/ˈsɪlɪkən/"
                          className="min-h-[32px] w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                        />
                      </label>
                    </div>
                    <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-0.5 block text-ink-500">语境释义（可选）</span>
                        <input
                          value={vocabMeaning}
                          onChange={(event) => setVocabMeaning(event.target.value)}
                          placeholder="只写这句话里的意思"
                          className="min-h-[32px] w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-0.5 block text-ink-500">词根词缀（可选）</span>
                        <input
                          value={vocabRoots}
                          onChange={(event) => setVocabRoots(event.target.value)}
                          placeholder="sil-（硅）+ -con（含）"
                          className="min-h-[32px] w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 text-meta text-ink-800"
                        />
                      </label>
                    </div>
                    <label className="mt-1.5 block">
                      <span className="mb-0.5 block text-ink-500">语境例句（可编辑）</span>
                      <textarea
                        rows={2}
                        data-testid="reader-vocab-sentence"
                        value={vocabSentence}
                        onChange={(event) => setVocabSentence(event.target.value)}
                        placeholder="没抓到整句时可手填，或裁剪保留关键语境"
                        className="w-full resize-y rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta leading-relaxed text-ink-800"
                      />
                    </label>
                    <p className="mt-1 text-meta text-ink-500">
                      回跳原页：原文 · 第 {vocabPage} 页（卡片背面带 [[doc:…]] 来源链接）
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="reader-vocab-ai"
                        disabled={vocabAiBusy || vocabSaving}
                        onClick={() => void runVocabAiComplete()}
                        className="inline-flex items-center gap-1 rounded-lg border border-ocean-500/35 bg-ocean-500/15 px-2.5 py-1 text-meta font-semibold text-ocean-800 hover:bg-ocean-500/25 disabled:opacity-50"
                      >
                        <SparkleIcon className="h-3.5 w-3.5" />
                        {vocabAiBusy ? "AI 补全中…" : "AI 补全"}
                      </button>
                      <button
                        type="button"
                        data-testid="reader-vocab-save"
                        disabled={vocabSaving || vocabWord.trim().length === 0}
                        onClick={() => void handleSaveVocab()}
                        className="rounded-lg border border-amber-500/40 bg-amber-400/25 px-2.5 py-1 text-meta font-semibold text-amber-900 hover:bg-amber-400/35 disabled:opacity-50"
                      >
                        {vocabSaving ? "入库中…" : "入库"}
                      </button>
                      {vocabNotice && (
                        <span className="text-meta text-ink-500" data-testid="reader-vocab-notice">
                          {vocabNotice}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
    </>
  );
}
