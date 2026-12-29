import { useState } from "react";
import { LoaderIcon } from "./Icons";

interface FlashcardDraftModalProps {
  /** Where the draft came from, e.g. 「摘录 · 第 20 页」or「笔记《矩阵的秩》」. */
  sourceLabel: string;
  initialFront: string;
  initialBack: string;
  onSave: (frontMd: string, backMd: string) => Promise<boolean>;
  onClose: () => void;
}

/**
 * SG-07 shared preview dialog: edit front / back before saving a flashcard from
 * an excerpt, a note or a mistake note. Mirrors the AI answer → flashcard flow.
 */
export function FlashcardDraftModal({
  sourceLabel,
  initialFront,
  initialBack,
  onSave,
  onClose,
}: FlashcardDraftModalProps) {
  const [frontMd, setFrontMd] = useState(initialFront);
  const [backMd, setBackMd] = useState(initialBack);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (saving) return;
    const front = frontMd.trim();
    const back = backMd.trim();
    if (!front) {
      setError("正面（问题）不能为空");
      return;
    }
    if (!back) {
      setError("背面（答案）不能为空，可以先在背面写下要点再保存");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const ok = await onSave(front, back);
      if (ok) {
        onClose();
      } else {
        setError("保存失败，请稍后重试");
      }
    } catch {
      setError("保存失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 backdrop-blur-sm sm:items-center"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="flashcard-draft-title"
        data-testid="flashcard-draft-dialog"
        className="w-full max-w-xl rounded-2xl border border-ink-900/15 bg-paper-50 p-4 shadow-lift sm:p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 id="flashcard-draft-title" className="font-display text-base font-bold text-ink-900">
              生成闪卡前，先改一改
            </h3>
            <p className="mt-0.5 truncate text-meta text-ink-500">来源：{sourceLabel}</p>
          </div>
          <button
            type="button"
            data-testid="flashcard-draft-cancel"
            disabled={saving}
            onClick={onClose}
            className="min-h-[32px] shrink-0 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold text-ink-500 hover:bg-ink-900/[0.06] disabled:opacity-50"
          >
            取消
          </button>
        </div>

        <p className="mt-2 text-meta leading-relaxed text-ink-500">
          正面写问题、背面写答案。把原文压成一条最值得记的知识点；也可以用
          <code className="mx-0.5 rounded bg-ink-900/[0.06] px-1">==关键词==</code>
          做成挖空。
        </p>

        <div className="mt-3 space-y-3">
          <label className="block">
            <span className="text-meta font-bold text-ink-600">正面 · 问题</span>
            <textarea
              data-testid="flashcard-draft-front"
              value={frontMd}
              onChange={(event) => {
                setFrontMd(event.target.value);
                if (error) setError(null);
              }}
              rows={2}
              className="field mt-1 w-full resize-y text-xs leading-relaxed"
              placeholder="例如：矩阵的秩是什么？"
            />
          </label>
          <label className="block">
            <span className="text-meta font-bold text-ink-600">背面 · 答案</span>
            <textarea
              data-testid="flashcard-draft-back"
              value={backMd}
              onChange={(event) => {
                setBackMd(event.target.value);
                if (error) setError(null);
              }}
              rows={8}
              className="field mt-1 w-full resize-y text-xs leading-relaxed"
              placeholder="保留原文里的关键结论与公式"
            />
          </label>
          <p className="text-meta text-ink-400">
            支持最简 Markdown：<code>- </code>列表、<code>**加粗**</code>、<code>$公式$</code>。
          </p>
        </div>

        {error && (
          <p
            role="alert"
            data-testid="flashcard-draft-error"
            className="mt-3 rounded-lg border border-vermilion-500/20 bg-vermilion-500/10 px-3 py-2 text-xs text-vermilion-700"
          >
            {error}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="btn-ghost !px-4 !py-2 text-xs"
          >
            再想想
          </button>
          <button
            type="button"
            data-testid="flashcard-draft-save"
            disabled={saving}
            onClick={() => void handleSave()}
            className="btn-primary shrink-0 whitespace-nowrap !px-5 !py-2 text-xs"
          >
            {saving && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
            {saving ? "保存中…" : "保存为闪卡"}
          </button>
        </div>
      </div>
    </div>
  );
}
