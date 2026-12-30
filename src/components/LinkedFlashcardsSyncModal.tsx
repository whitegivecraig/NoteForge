import { useEffect, useState } from "react";
import type { Flashcard, Note } from "../lib/api";
import { draftFlashcardFromNote } from "../lib/flashcardDrafts";
import {
  buildLinkedCardSyncDrafts,
  type LinkedCardSyncDraft,
} from "../lib/noteFlashcardSync";
import { LoaderIcon, XIcon } from "./Icons";

interface LinkedFlashcardsSyncModalProps {
  note: Note;
  linkedCards: Flashcard[];
  onApply: (updates: Array<{ id: string; frontMd: string; backMd: string }>) => Promise<void>;
  onClose: () => void;
}

export function LinkedFlashcardsSyncModal({
  note,
  linkedCards,
  onApply,
  onClose,
}: LinkedFlashcardsSyncModalProps) {
  const [drafts, setDrafts] = useState<LinkedCardSyncDraft[]>(() =>
    buildLinkedCardSyncDrafts(note, linkedCards),
  );
  const [syncFrontToo, setSyncFrontToo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDrafts(buildLinkedCardSyncDrafts(note, linkedCards));
    setSyncFrontToo(false);
    setError(null);
  }, [note, linkedCards]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  const selectedCount = drafts.filter((item) => item.checked).length;

  const toggleSyncFront = (checked: boolean) => {
    setSyncFrontToo(checked);
    const titleSuggestion = draftFlashcardFromNote(note).frontMd;
    setDrafts((prev) =>
      prev.map((item) => ({
        ...item,
        frontMd: checked ? titleSuggestion : item.oldFrontMd.trim() ? item.oldFrontMd : titleSuggestion,
      })),
    );
  };

  const updateDraft = (cardId: string, patch: Partial<LinkedCardSyncDraft>) => {
    setDrafts((prev) =>
      prev.map((item) => (item.cardId === cardId ? { ...item, ...patch } : item)),
    );
    setError(null);
  };

  const handleSubmit = async () => {
    const chosen = drafts.filter((item) => item.checked);
    if (chosen.length === 0) {
      onClose();
      return;
    }
    const invalid = chosen.find((item) => !item.frontMd.trim() || !item.backMd.trim());
    if (invalid) {
      setError("所选闪卡的正面或背面不能为空，请补充后再替换。");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onApply(
        chosen.map((item) => ({
          id: item.cardId,
          frontMd: item.frontMd.trim(),
          backMd: item.backMd.trim(),
        })),
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="linked-flashcards-sync-title"
      data-testid="linked-flashcards-sync-modal"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-ink-900/10 bg-paper-50 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-ink-900/[0.08] px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="linked-flashcards-sync-title"
                className="font-display text-lg font-bold text-ink-900"
              >
                发现 {linkedCards.length} 张关联闪卡可能受影响
              </h2>
              <span className="rounded-full border border-emerald-600/25 bg-emerald-500/10 px-2.5 py-0.5 text-meta font-semibold text-emerald-700">
                保留全部 FSRS 复习进度
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink-500">
              原笔记「<span className="font-semibold text-ink-700">{note.title}</span>」已勘误保存。
              请勾选确认要同步更新内容的闪卡；复习次数、稳定性、遗忘次数与下次到期时间<strong>不会</strong>被清零。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="关闭弹窗"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-800 disabled:opacity-40"
          >
            <XIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Options bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-900/[0.06] bg-paper-100/70 px-6 py-2.5 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-2 text-ink-700">
            <input
              type="checkbox"
              checked={syncFrontToo}
              onChange={(event) => toggleSyncFront(event.target.checked)}
              data-testid="linked-sync-front-toggle"
              className="h-3.5 w-3.5 rounded border-ink-900/25 accent-ink-900"
            />
            <span>同时用最新笔记标题替换闪卡正面（默认保留你原写的提问）</span>
          </label>
          <span className="text-ink-500">
            已勾选 <strong className="text-ink-800">{selectedCount}</strong> / {drafts.length} 张
          </span>
        </div>

        {/* Card list */}
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {drafts.map((item, index) => (
            <div
              key={item.cardId}
              data-testid={`linked-sync-card-${item.cardId}`}
              className={`rounded-2xl border p-4 transition ${
                item.checked
                  ? "border-ocean-500/35 bg-white/85 shadow-sm"
                  : "border-ink-900/[0.08] bg-paper-100/50 opacity-75"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink-900">
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(event) =>
                      updateDraft(item.cardId, { checked: event.target.checked })
                    }
                    className="h-4 w-4 rounded border-ink-900/25 accent-ink-900"
                  />
                  <span>闪卡 {index + 1}</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg bg-ink-900/[0.05] px-2 py-0.5 text-meta font-medium text-ink-600">
                    {item.progressLabel}
                  </span>
                  <span
                    className={`rounded-lg px-2 py-0.5 text-meta font-semibold ${
                      item.changed
                        ? "bg-amber-500/15 text-amber-700"
                        : "bg-ink-900/[0.05] text-ink-400"
                    }`}
                  >
                    {item.changed ? "内容有差异" : "内容一致"}
                  </span>
                </div>
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-meta font-semibold text-ink-500">
                    新正面（可编辑）
                  </label>
                  <input
                    type="text"
                    value={item.frontMd}
                    onChange={(event) =>
                      updateDraft(item.cardId, { frontMd: event.target.value })
                    }
                    className="w-full rounded-xl border border-ink-900/15 bg-paper-50 px-3 py-2 text-xs text-ink-900 outline-none focus:border-ocean-500"
                  />
                  {item.oldFrontMd !== item.frontMd && (
                    <p className="mt-1 truncate text-[11px] text-ink-400">
                      原正面：{item.oldFrontMd || "（空）"}
                    </p>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-meta">
                    <span className="font-semibold text-ink-500">原背面（对照）</span>
                  </div>
                  <div className="max-h-24 overflow-y-auto rounded-xl border border-ink-900/[0.08] bg-paper-100/80 px-3 py-2 text-xs leading-relaxed text-ink-500 whitespace-pre-wrap">
                    {item.oldBackMd || "（空）"}
                  </div>
                </div>
              </div>

              <div className="mt-3">
                <label className="mb-1 block text-meta font-semibold text-ink-500">
                  新背面内容（替换后将保留原卡片的复习进度）
                </label>
                <textarea
                  rows={4}
                  value={item.backMd}
                  onChange={(event) =>
                    updateDraft(item.cardId, { backMd: event.target.value })
                  }
                  className="w-full resize-y rounded-xl border border-ink-900/15 bg-paper-50 px-3 py-2 text-xs leading-relaxed text-ink-900 outline-none focus:border-ocean-500"
                />
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-900/[0.08] bg-paper-50 px-6 py-3.5">
          <div className="min-w-0 flex-1 text-xs text-vermilion-600">{error}</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-ink-900/15 bg-paper-50 px-4 py-2 text-xs font-semibold text-ink-600 transition hover:bg-ink-900/[0.04] disabled:opacity-40"
            >
              暂时忽略
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={saving || selectedCount === 0}
              data-testid="linked-sync-confirm-btn"
              className="inline-flex items-center gap-1.5 rounded-xl bg-ink-900 px-4 py-2 text-xs font-semibold text-paper-50 transition hover:bg-ink-800 disabled:opacity-40"
            >
              {saving && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
              <span>替换所选 {selectedCount} 张闪卡</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
