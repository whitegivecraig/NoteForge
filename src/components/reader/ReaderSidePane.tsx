/* eslint-disable @typescript-eslint/no-explicit-any */
// 书内右侧三合一协同侧栏（笔记 | AI 助教 | 闪卡）；JSX 原样抽离，状态与回调仍由编排壳注入。
import { XIcon } from ".././Icons";
import { MarkdownBody } from ".././NotePanel";
import { AiPanel } from ".././AiPanel";
import { SIDE_REVIEW_RATINGS } from "./readerLocal";


export interface ReaderSidePaneDeps {
  document: any;
  notePaneOpen: any;
  embedded: any;
  sidePaneTab: any;
  setSidePaneTab: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  setNotePaneOpen: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  notePreview: any;
  setNotePreview: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  handleNewSideNote: (...args: any[]) => any;
  handleSaveSideNote: (...args: any[]) => any;
  noteSaving: any;
  courseNotes: any[];
  activeNoteId: any;
  handleSelectSideNote: (...args: any[]) => any;
  noteTitle: any;
  setNoteTitle: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  noteContent: any;
  pageNumber: any;
  setNoteContent: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  noteStatus: any;
  setNoteStatus: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  courses: any;
  platform: any;
  aiRefreshKey: any;
  aiPromptSeed: any;
  courseFlashcards: any[];
  handleSideAiSaveNote: (...args: any[]) => any;
  onSaveAsFlashcard: any;
  onCreateFlashcard: any;
  handleSideAiSaveFlashcard: (...args: any[]) => any;
  onSendToHarness: any;
  fcReviewOpen: any;
  fcReviewIndex: any;
  fcReviewQueue: any[];
  setFcReviewOpen: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  setFcReviewQueue: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  setFcReviewIndex: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  setFcReviewFlipped: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  fcReviewCard: any;
  fcReviewFlipped: any;
  fcReviewBusy: any;
  onReviewFlashcard: any;
  rateSideFlashcard: (...args: any[]) => any;
  startSideFlashcardReview: (...args: any[]) => any;
  onOpenHarness: any;
  setFcFormOpen: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  setFcNotice: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  fcFormOpen: any;
  fcFront: any;
  setFcFront: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  fcNotice: any;
  fcBack: any;
  setFcBack: ((value: any) => void) & ((updater: (prev: any) => any) => void);
  docSourceLink: any;
  fcSaving: any;
  handleSaveQuickFlashcard: (...args: any[]) => any;
}

export function ReaderSidePane(props: ReaderSidePaneDeps) {
  const {
    document,
    notePaneOpen,
    embedded,
    sidePaneTab,
    setSidePaneTab,
    setNotePaneOpen,
    notePreview,
    setNotePreview,
    handleNewSideNote,
    handleSaveSideNote,
    noteSaving,
    courseNotes,
    activeNoteId,
    handleSelectSideNote,
    noteTitle,
    setNoteTitle,
    noteContent,
    pageNumber,
    setNoteContent,
    noteStatus,
    setNoteStatus,
    courses,
    platform,
    aiRefreshKey,
    aiPromptSeed,
    courseFlashcards,
    handleSideAiSaveNote,
    onSaveAsFlashcard,
    onCreateFlashcard,
    handleSideAiSaveFlashcard,
    onSendToHarness,
    fcReviewOpen,
    fcReviewIndex,
    fcReviewQueue,
    setFcReviewOpen,
    setFcReviewQueue,
    setFcReviewIndex,
    setFcReviewFlipped,
    fcReviewCard,
    fcReviewFlipped,
    fcReviewBusy,
    onReviewFlashcard,
    rateSideFlashcard,
    startSideFlashcardReview,
    onOpenHarness,
    setFcFormOpen,
    setFcNotice,
    fcFormOpen,
    fcFront,
    setFcFront,
    fcNotice,
    fcBack,
    setFcBack,
    docSourceLink,
    fcSaving,
    handleSaveQuickFlashcard,
  } = props;
  return (
    <>
          {notePaneOpen && (
            <aside
              aria-label="协同侧栏"
              data-testid="reader-side-pane"
              className={
                embedded
                  ? "absolute inset-y-0 right-0 z-30 flex w-full max-w-[420px] flex-col border-l border-ink-900/12 bg-paper-50 shadow-2xl"
                  : "absolute inset-y-0 right-0 z-30 flex w-full max-w-[420px] flex-col border-l border-ink-900/12 bg-paper-50 shadow-2xl lg:static lg:z-auto lg:max-w-none lg:shrink-0 lg:w-[420px] lg:shadow-none xl:w-[460px]"
              }
            >
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-900/10 px-3 py-2">
                <div
                  role="tablist"
                  aria-label="协同侧栏页签"
                  className="inline-flex items-center rounded-xl border border-ink-900/12 bg-paper-50 p-0.5"
                >
                  {(
                    [
                      { id: "notes", label: "笔记" },
                      { id: "ai", label: "AI 助教" },
                      { id: "flashcards", label: "闪卡" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={sidePaneTab === tab.id}
                      data-testid={`reader-side-tab-${tab.id}`}
                      onClick={() => setSidePaneTab(tab.id)}
                      className={`rounded-lg px-2.5 py-1 text-meta font-semibold transition ${
                        sidePaneTab === tab.id
                          ? "bg-ink-900 text-paper-50 shadow-sm"
                          : "text-ink-500 hover:text-ink-800"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  data-testid="reader-side-pane-close"
                  onClick={() => setNotePaneOpen(false)}
                  aria-label="收起协同侧栏"
                  title="收起协同侧栏"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-500 transition hover:bg-ink-900/[0.06] hover:text-ink-800"
                >
                  <XIcon className="h-4 w-4" />
                </button>
              </div>

              {sidePaneTab === "notes" && (
                <div className="flex min-h-0 flex-1 flex-col p-3" data-testid="reader-side-notes">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2">
                    <span className="text-xs font-bold text-ink-800">边读边记 · Markdown</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        role="group"
                        aria-label="侧边笔记显示模式"
                        className="flex items-center rounded-lg border border-ink-900/12 bg-paper-50 p-0.5"
                      >
                        <button
                          type="button"
                          aria-pressed={!notePreview}
                          onClick={() => setNotePreview(false)}
                          className={`rounded-md px-2 py-0.5 text-meta font-semibold transition ${
                            !notePreview ? "bg-ink-900 text-paper-50" : "text-ink-500 hover:text-ink-800"
                          }`}
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          aria-pressed={notePreview}
                          onClick={() => setNotePreview(true)}
                          className={`rounded-md px-2 py-0.5 text-meta font-semibold transition ${
                            notePreview ? "bg-ink-900 text-paper-50" : "text-ink-500 hover:text-ink-800"
                          }`}
                        >
                          预览
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleNewSideNote}
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                      >
                        + 新笔记
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveSideNote()}
                        disabled={noteSaving}
                        className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 hover:bg-ink-800 disabled:opacity-50"
                      >
                        {noteSaving ? "保存中…" : "保存"}
                      </button>
                    </div>
                  </div>

                  {courseNotes.length > 0 && (
                    <select
                      value={activeNoteId ?? ""}
                      onChange={(e) => handleSelectSideNote(e.target.value)}
                      className="mb-2 rounded-lg border border-ink-900/12 bg-paper-50 px-2.5 py-1.5 text-xs text-ink-700"
                    >
                      <option value="">— 新建笔记 —</option>
                      {courseNotes.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                    </select>
                  )}

                  <input
                    type="text"
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="笔记标题"
                    className="mb-2 rounded-lg border border-ink-900/12 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-900"
                  />

                  {notePreview ? (
                    <div
                      data-nf-side-preview
                      className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-ink-900/12 bg-paper-50 p-3"
                    >
                      {noteContent.trim() ? (
                        <MarkdownBody markdown={noteContent} expanded />
                      ) : (
                        <p className="text-body leading-relaxed text-ink-400">
                          还没有内容，切到「编辑」开始记录第 {pageNumber} 页的笔记…
                        </p>
                      )}
                    </div>
                  ) : (
                    <textarea
                      value={noteContent}
                      onChange={(e) => {
                        setNoteContent(e.target.value);
                        if (noteStatus) setNoteStatus(null);
                      }}
                      onKeyDown={(e) => {
                        if (
                          (e.ctrlKey || e.metaKey) &&
                          !e.shiftKey &&
                          e.key.toLowerCase() === "s"
                        ) {
                          e.preventDefault();
                          void handleSaveSideNote();
                        }
                      }}
                      placeholder={`在此记录第 ${pageNumber} 页的推导、重点或疑问（支持 Markdown / $公式$，Ctrl+S 快速保存）…`}
                      className="min-h-0 flex-1 resize-none rounded-xl border border-ink-900/12 bg-paper-50 p-3 text-xs leading-relaxed text-ink-800 focus:border-ocean-500/50 focus:outline-none"
                    />
                  )}

                  <div className="mt-1.5 flex items-center justify-between text-meta text-ink-400">
                    <span>{noteStatus ?? "Ctrl+S 快速保存"}</span>
                    <span>当前第 {pageNumber} 页</span>
                  </div>
                </div>
              )}

              {sidePaneTab === "ai" && (
                <div
                  data-testid="reader-side-ai"
                  className="min-h-0 flex-1 overflow-y-auto p-2"
                >
                  <AiPanel
                    courses={courses}
                    selectedCourseId={document.courseId}
                    platform={platform}
                    refreshKey={aiRefreshKey}
                    promptSeed={aiPromptSeed}
                    notes={courseNotes}
                    flashcards={courseFlashcards}
                    documents={[document]}
                    onSaveAsNote={handleSideAiSaveNote}
                    onSaveAsFlashcard={
                      onSaveAsFlashcard || onCreateFlashcard ? handleSideAiSaveFlashcard : undefined
                    }
                    onSendToHarness={onSendToHarness}
                  />
                </div>
              )}

              {sidePaneTab === "flashcards" && (
                <div
                  data-testid="reader-side-flashcards"
                  className="min-h-0 flex-1 overflow-y-auto p-3"
                >
                  {fcReviewOpen ? (
                    <div className="space-y-3" data-testid="reader-side-review">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-ink-800">
                          沉浸复习 · 第 {Math.min(fcReviewIndex + 1, fcReviewQueue.length)} /{" "}
                          {fcReviewQueue.length} 张
                        </span>
                        <button
                          type="button"
                          data-testid="reader-side-review-exit"
                          onClick={() => {
                            setFcReviewOpen(false);
                            setFcReviewQueue([]);
                            setFcReviewIndex(0);
                            setFcReviewFlipped(false);
                          }}
                          className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600 hover:bg-ink-900/[0.04]"
                        >
                          退出复习
                        </button>
                      </div>
                      {fcReviewCard ? (
                        <>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-900/[0.07]">
                            <div
                              className="h-full rounded-full bg-ocean-600 transition-all"
                              style={{
                                width: `${Math.round(
                                  (fcReviewIndex / Math.max(1, fcReviewQueue.length)) * 100,
                                )}%`,
                              }}
                            />
                          </div>
                          <button
                            type="button"
                            data-testid="reader-side-review-card"
                            onClick={() => setFcReviewFlipped((flipped: any) => !flipped)}
                            className="w-full rounded-2xl border border-ink-900/10 bg-paper-50/80 p-3 text-left transition hover:border-ink-900/20"
                          >
                            <p className="text-meta font-bold uppercase tracking-wider text-ink-400">
                              正面 · 问题 {fcReviewFlipped ? "" : "（点击翻面）"}
                            </p>
                            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm font-semibold leading-relaxed text-ink-900">
                              {fcReviewCard.frontMd}
                            </p>
                            {fcReviewFlipped && (
                              <div className="mt-3 border-t border-ink-900/10 pt-2.5">
                                <p className="text-meta font-bold uppercase tracking-wider text-ink-400">
                                  背面 · 答案
                                </p>
                                <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-700">
                                  {fcReviewCard.backMd}
                                </p>
                              </div>
                            )}
                          </button>
                          {!fcReviewFlipped ? (
                            <button
                              type="button"
                              data-testid="reader-side-review-flip"
                              onClick={() => setFcReviewFlipped(true)}
                              className="btn-primary w-full justify-center !py-2 text-xs"
                            >
                              显示答案
                            </button>
                          ) : (
                            <div className="grid grid-cols-4 gap-1.5">
                              {SIDE_REVIEW_RATINGS.map((item) => (
                                <button
                                  key={item.rating}
                                  type="button"
                                  data-testid={`reader-side-review-rate-${item.rating}`}
                                  disabled={fcReviewBusy || !onReviewFlashcard}
                                  onClick={() => void rateSideFlashcard(item.rating)}
                                  className={`rounded-xl border px-1 py-2 text-meta font-semibold transition disabled:opacity-50 ${item.className}`}
                                >
                                  {item.label}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="rounded-2xl border border-ink-900/10 bg-paper-50 p-4 text-center">
                          <p className="text-sm font-semibold text-ink-800">本轮复习完成</p>
                          <p className="mt-1 text-meta text-ink-400">
                            共复习 {fcReviewQueue.length} 张闪卡
                          </p>
                          <div className="mt-3 flex justify-center gap-2">
                            <button
                              type="button"
                              onClick={startSideFlashcardReview}
                              className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 hover:bg-ink-800"
                            >
                              再来一轮
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFcReviewOpen(false);
                                setFcReviewQueue([]);
                                setFcReviewIndex(0);
                                setFcReviewFlipped(false);
                              }}
                              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                            >
                              返回列表
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                        <span className="text-xs font-bold text-ink-800">
                          本课闪卡（{courseFlashcards.length}）
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onOpenHarness && (
                            <button
                              type="button"
                              data-testid="reader-side-open-harness"
                              onClick={onOpenHarness}
                              className="rounded-lg border border-emerald-600/25 bg-emerald-500/10 px-2 py-1 text-meta font-semibold text-emerald-800 hover:bg-emerald-500/20"
                            >
                              Harness
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="reader-side-flashcard-new"
                            onClick={() => {
                              setFcFormOpen((open: any) => !open);
                              setFcNotice(null);
                            }}
                            className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                          >
                            {fcFormOpen ? "收起" : "+ 新建闪卡"}
                          </button>
                          <button
                            type="button"
                            data-testid="reader-side-flashcard-review"
                            disabled={courseFlashcards.length === 0 || !onReviewFlashcard}
                            onClick={startSideFlashcardReview}
                            className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 hover:bg-ink-800 disabled:opacity-40"
                          >
                            一键沉浸复习
                          </button>
                        </div>
                      </div>

                      {fcFormOpen && (
                        <div className="mb-2 space-y-1.5 rounded-xl border border-ink-900/12 bg-paper-50/70 p-2.5">
                          <input
                            value={fcFront}
                            onChange={(e) => {
                              setFcFront(e.target.value);
                              if (fcNotice) setFcNotice(null);
                            }}
                            placeholder="正面 · 问题"
                            data-testid="reader-side-flashcard-front"
                            className="w-full rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1.5 text-xs text-ink-800"
                          />
                          <textarea
                            rows={3}
                            value={fcBack}
                            onChange={(e) => {
                              setFcBack(e.target.value);
                              if (fcNotice) setFcNotice(null);
                            }}
                            placeholder="背面 · 答案"
                            data-testid="reader-side-flashcard-back"
                            className="w-full resize-y rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1.5 text-xs leading-relaxed text-ink-800"
                          />
                          <p className="text-meta text-ink-400">
                            保存时自动绑定原文来源 {docSourceLink}
                          </p>
                          <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0 flex-1 truncate text-meta text-ink-500">
                              {fcNotice ?? ""}
                            </span>
                            <button
                              type="button"
                              data-testid="reader-side-flashcard-save"
                              disabled={fcSaving || !fcFront.trim() || !fcBack.trim()}
                              onClick={() => void handleSaveQuickFlashcard()}
                              className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 hover:bg-ink-800 disabled:opacity-40"
                            >
                              {fcSaving ? "保存中…" : "保存闪卡"}
                            </button>
                          </div>
                        </div>
                      )}

                      {fcNotice && !fcFormOpen && (
                        <p className="mb-2 text-meta text-ink-500" data-testid="reader-side-flashcard-notice">
                          {fcNotice}
                        </p>
                      )}

                      {courseFlashcards.length === 0 ? (
                        <p className="py-4 text-center text-meta text-ink-400">
                          当前课程还没有闪卡，点「+ 新建闪卡」直接绑定第 {pageNumber} 页。
                        </p>
                      ) : (
                        <ul className="space-y-1.5" data-testid="reader-side-flashcard-list">
                          {courseFlashcards.map((card) => (
                            <li
                              key={card.id}
                              className="rounded-xl border border-ink-900/10 bg-paper-50 px-2.5 py-2"
                            >
                              <p className="line-clamp-2 text-xs font-semibold text-ink-800">
                                {card.frontMd.replace(/\s+/g, " ")}
                              </p>
                              <p className="mt-0.5 line-clamp-2 text-meta text-ink-500">
                                {card.backMd.replace(/\s+/g, " ")}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </div>
              )}
            </aside>
          )}
    </>
  );
}
