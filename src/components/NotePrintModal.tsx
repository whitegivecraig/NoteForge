import { useEffect, useState } from "react";
import type { Note } from "../lib/api";
import { NOTE_TYPE_META } from "../lib/format";
import { splitMistakeContent } from "../lib/mistake";
import { MarkdownBody } from "./NotePanel";
import { XIcon } from "./Icons";

export type PrintMode = "full" | "stem" | "solution";

interface NotePrintModalProps {
  title: string;
  subtitle: string;
  notes: Note[];
  courseName: (courseId: string) => string;
  /** 默认「完整笔记」；错题卷入口可传 "stem" 直接打开纯题干卷。 */
  initialMode?: PrintMode;
  onClose: () => void;
}

const PRINT_MODES: Array<{ value: PrintMode; label: string }> = [
  { value: "full", label: "完整笔记" },
  { value: "stem", label: "纯题干卷（刷题）" },
  { value: "solution", label: "答案解析卷" },
];

/**
 * Clean A4 print / Save-as-PDF preview for notes, mistake sheets, and review packs (SG-11).
 * Adds `nf-printing-sheet` to `document.body` while open so `@media print` hides the
 * surrounding app chrome and outputs only `.nf-print-sheet` in crisp black-on-white typography.
 */
export function NotePrintModal({
  title,
  subtitle,
  notes,
  courseName,
  initialMode = "full",
  onClose,
}: NotePrintModalProps) {
  const [blankCloze, setBlankCloze] = useState(false);
  const [showMeta, setShowMeta] = useState(true);
  const [printMode, setPrintMode] = useState<PrintMode>(initialMode);

  useEffect(() => {
    document.body.classList.add("nf-printing-sheet");
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.classList.remove("nf-printing-sheet");
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const today = new Date().toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const modeNote =
    printMode === "stem"
      ? " · 纯题干卷（刷题留白）"
      : printMode === "solution"
        ? " · 答案解析卷"
        : blankCloze
          ? " · 自测留白版"
          : "";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="打印与导出 PDF 预览"
      data-testid="note-print-modal"
      className="nf-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-3 backdrop-blur-sm sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="nf-print-shell flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-ink-900/15 bg-paper-50 shadow-lift">
        <header className="nf-print-chrome flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/10 bg-paper-100/90 px-4 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-ink-900">
              打印 / 导出 PDF 预览
            </h2>
            <p className="text-meta text-ink-500">
              共 {notes.length} 篇 · 在系统打印对话框中选择「另存为 PDF」即可导出
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="打印排版模式"
              data-testid="print-mode-tabs"
              className="flex items-center gap-0.5 rounded-lg border border-ink-900/10 bg-paper-50 p-0.5"
            >
              {PRINT_MODES.map((mode) => (
                <button
                  key={mode.value}
                  type="button"
                  role="tab"
                  aria-selected={printMode === mode.value}
                  aria-pressed={printMode === mode.value}
                  data-testid={`print-mode-${mode.value}`}
                  onClick={() => setPrintMode(mode.value)}
                  className={`rounded-md px-2 py-1 text-meta font-semibold transition ${
                    printMode === mode.value
                      ? "bg-ink-900 text-paper-50 shadow-sm"
                      : "text-ink-600 hover:text-ink-900"
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1.5 text-xs font-medium text-ink-700">
              <input
                type="checkbox"
                checked={blankCloze}
                onChange={(e) => setBlankCloze(e.target.checked)}
                className="accent-ink-800"
              />
              <span>挖空留白（自测卷）</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1.5 text-xs font-medium text-ink-700">
              <input
                type="checkbox"
                checked={showMeta}
                onChange={(e) => setShowMeta(e.target.checked)}
                className="accent-ink-800"
              />
              <span>显示课程与标签</span>
            </label>
            <button
              type="button"
              data-testid="note-print-trigger"
              onClick={() => {
                const nativeBridge = (
                  window as unknown as {
                    NoteForgeNative?: { printCurrentPage?: (jobName: string) => boolean };
                  }
                ).NoteForgeNative;
                if (nativeBridge?.printCurrentPage) {
                  nativeBridge.printCurrentPage(title || "NoteForge-导出");
                } else {
                  window.print();
                }
              }}
              className="btn-primary !px-3.5 !py-1.5 text-xs"
            >
              打印 / 另存为 PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭打印预览"
              className="btn-ghost !px-2.5 !py-1.5 text-xs"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div className="nf-print-scroll min-h-0 flex-1 overflow-y-auto bg-paper-200/50 p-4 sm:p-6">
          <article className="nf-print-sheet mx-auto max-w-[210mm] rounded-xl border border-ink-900/10 bg-white p-6 text-[#142238] shadow-sm sm:p-10">
            <div className="mb-6 border-b-2 border-[#142238]/20 pb-3">
              <h1 className="font-display text-xl font-bold tracking-tight text-[#142238]">
                {title}
              </h1>
              <p className="mt-1 text-xs text-[#4a5d75]">
                {subtitle} · 导出日期：{today} · 共 {notes.length} 题 / 篇
                {modeNote}
              </p>
            </div>

            {notes.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#64748b]">
                当前范围没有可打印的笔记。
              </p>
            ) : (
              <div className="space-y-6">
                {notes.map((note, idx) => {
                  const split =
                    printMode === "full"
                      ? null
                      : splitMistakeContent(note.contentMd);
                  return (
                    <section
                      key={note.id}
                      className="nf-print-item border-b border-[#142238]/12 pb-5 last:border-b-0"
                    >
                      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="font-display text-base font-bold text-[#142238]">
                          {idx + 1}. {note.title || "未命名笔记"}
                        </h2>
                        {showMeta && (
                          <span className="text-xs text-[#64748b]">
                            {courseName(note.courseId)} ·{" "}
                            {NOTE_TYPE_META[note.noteType]?.label ?? note.noteType}
                            {note.tags.length > 0 ? ` · ${note.tags.join(" / ")}` : ""}
                          </span>
                        )}
                      </div>

                      {printMode === "full" ? (
                        <div className="nf-print-body text-sm leading-relaxed text-[#1e293b]">
                          <MarkdownBody
                            markdown={note.contentMd}
                            reciteMode={blankCloze}
                            className="text-[#1e293b]"
                          />
                        </div>
                      ) : printMode === "stem" ? (
                        <div>
                          <div className="nf-print-body text-sm leading-relaxed text-[#1e293b]">
                            <MarkdownBody
                              markdown={split?.stemMd || note.contentMd}
                              reciteMode={blankCloze}
                              expanded={true}
                              className="text-[#1e293b]"
                            />
                          </div>
                          <div
                            data-testid={`print-answer-box-${idx}`}
                            className="nf-answer-box mt-3 min-h-[140px] rounded-lg border border-dashed border-[#142238]/35 bg-[#fbfbf9] p-3"
                          >
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                              答题区
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="nf-print-body text-sm leading-relaxed text-[#1e293b]">
                          {split?.solutionMd ? (
                            <MarkdownBody
                              markdown={split.solutionMd}
                              expanded={true}
                              className="text-[#1e293b]"
                            />
                          ) : (
                            <p
                              data-testid={`print-no-solution-${idx}`}
                              className="text-sm italic text-[#64748b]"
                            >
                              暂无解析
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </article>
        </div>
      </div>
    </div>
  );
}
