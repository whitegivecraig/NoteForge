import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Note, NoteType, UpdateNoteInput } from "../../lib/api";
import { NOTE_TYPE_META, errorMessage, parseTagInput } from "../../lib/format";
import {
  MISTAKE_REASONS,
  mistakeReasonOf,
  mistakeReasonTag,
  splitMistakeTags,
  toggleMistakeReason,
} from "../../lib/mistake";
import { ChevronDownIcon, LoaderIcon } from "../Icons";
import { SpeakButton } from "../SpeakButton";
import { MarkdownBody, buildPreviewMarkdown } from "./MarkdownBody";

/** Clicks on interactive children (or after dragging to select text) must not
 *  be treated as a click on the whole note card. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'button, a, input, textarea, select, label, summary, [role="button"], [contenteditable="true"], [data-card-ignore]',
    ),
  );
}

export function hasTextSelection(): boolean {
  if (typeof window === "undefined") return false;
  const selection = window.getSelection();
  return Boolean(selection && selection.toString().trim().length > 0);
}

/** Collapsed preview that offers "展开全文" whenever the preview was truncated or the clamp hides content. */
export function NoteMarkdownPreview({
  markdown,
  onWikilinkClick,
  reciteMode,
  expanded,
  onToggle,
  onToggleChecklist,
}: {
  markdown: string;
  onWikilinkClick?: (target: string) => void;
  reciteMode?: boolean;
  expanded: boolean;
  onToggle: () => void;
  onToggleChecklist?: (lineIndex: number) => void;
}) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  const truncated = expanded ? false : buildPreviewMarkdown(markdown).truncated;

  useLayoutEffect(() => {
    if (expanded) return;
    const el = contentRef.current;
    if (!el) return;
    const measure = () => {
      setOverflowing(
        el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
      );
    };
    measure();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [expanded, markdown]);

  return (
    <>
      <MarkdownBody
        markdown={markdown}
        onWikilinkClick={onWikilinkClick}
        reciteMode={reciteMode}
        expanded={expanded}
        contentRef={contentRef}
        onToggleChecklist={onToggleChecklist}
      />
      {(expanded || truncated || overflowing) && (
        <button
          type="button"
          onClick={onToggle}
          className="mt-1.5 text-meta font-semibold text-ocean-600 hover:underline"
        >
          {expanded ? "收起全文" : "展开全文"}
        </button>
      )}
    </>
  );
}

export function CardSkeleton() {
  return (
    <div className="animate-pulse rounded-2xl border border-ink-900/[0.07] bg-paper-50/50 p-4">
      <div className="h-3 w-24 rounded-full bg-ink-900/10" />
      <div className="mt-3 h-4 w-2/3 rounded-full bg-ink-900/10" />
      <div className="mt-3 h-3 w-full rounded-full bg-ink-900/[0.06]" />
      <div className="mt-1.5 h-3 w-4/5 rounded-full bg-ink-900/[0.06]" />
    </div>
  );
}

/** SG-05: multi-select error reasons for mistake notes (stored as `错因：…` tags). */
export function MistakeReasonPicker({
  reasons,
  onChange,
}: {
  reasons: string[];
  onChange: (reasons: string[]) => void;
}) {
  return (
    <div className="mt-3" data-testid="mistake-reason-picker">
      <span className="mb-1.5 block text-xs font-semibold text-ink-500">
        错因 <span className="font-normal text-ink-300">（可多选，用于复盘与只看未掌握）</span>
      </span>
      <div className="flex flex-wrap gap-1.5">
        {MISTAKE_REASONS.map((reason) => {
          const active = reasons.includes(reason);
          return (
            <button
              key={reason}
              type="button"
              aria-pressed={active}
              data-testid={`mistake-reason-${reason}`}
              onClick={() => {
                const nextTags = toggleMistakeReason(reasons.map(mistakeReasonTag), reason);
                onChange(splitMistakeTags(nextTags).reasons);
              }}
              className={`rounded-lg border px-2.5 py-1 text-meta font-semibold transition ${
                active
                  ? "border-vermilion-500/40 bg-vermilion-500/15 text-vermilion-600"
                  : "border-ink-900/10 bg-paper-50/70 text-ink-500 hover:border-ink-900/25 hover:text-ink-800"
              }`}
            >
              {reason}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface NoteEditFormProps {
  note: Note;
  initialView?: "preview" | "split" | "edit";
  onCancel: () => void;
  onSave: (input: UpdateNoteInput) => Promise<boolean>;
}

/** Inline editor for an existing note (title, markdown, type and tags). */
export function NoteEditForm({
  note,
  initialView = "preview",
  onCancel,
  onSave,
}: NoteEditFormProps) {
  const draftKey = `nf_note_draft_${note.id}`;
  const [title, setTitle] = useState(note.title);
  const [contentMd, setContentMd] = useState(note.contentMd);
  const [viewMode, setViewMode] = useState<"preview" | "split" | "edit">(initialView);
  const [noteType, setNoteType] = useState<NoteType>(
    note.noteType in NOTE_TYPE_META ? note.noteType : "note",
  );
  const initialTags = splitMistakeTags(note.tags);
  const [tagsRaw, setTagsRaw] = useState(initialTags.other.join(", "));
  const [reasons, setReasons] = useState<string[]>(initialTags.reasons);
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [draftStatus, setDraftStatus] = useState<string | null>(null);

  const isDirty =
    title !== note.title ||
    contentMd !== note.contentMd ||
    noteType !== (note.noteType in NOTE_TYPE_META ? note.noteType : "note") ||
    tagsRaw !== initialTags.other.join(", ") ||
    reasons.join("\u0001") !== initialTags.reasons.join("\u0001");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        title?: string;
        contentMd?: string;
        noteType?: NoteType;
        tagsRaw?: string;
        reasons?: string[];
        savedAt?: number;
      };
      if (typeof parsed.title === "string") setTitle(parsed.title);
      if (typeof parsed.contentMd === "string") setContentMd(parsed.contentMd);
      if (parsed.noteType && parsed.noteType in NOTE_TYPE_META) setNoteType(parsed.noteType);
      if (typeof parsed.tagsRaw === "string") setTagsRaw(parsed.tagsRaw);
      if (Array.isArray(parsed.reasons)) {
        setReasons(parsed.reasons.filter((reason): reason is string => typeof reason === "string"));
      }
      setDraftStatus("已恢复本地未保存草稿");
    } catch {
      // ignore corrupted draft
    }
  }, [draftKey]);

  useEffect(() => {
    if (!isDirty) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          draftKey,
          JSON.stringify({ title, contentMd, noteType, tagsRaw, reasons, savedAt: Date.now() }),
        );
        setDraftStatus("草稿已自动暂存");
      } catch {
        // ignore storage quota errors
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [isDirty, draftKey, title, contentMd, noteType, tagsRaw, reasons]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    if (!title.trim() && !contentMd.trim()) {
      setEditError("标题和正文至少填写一项，再保存笔记");
      return;
    }
    setSaving(true);
    setEditError(null);
    try {
      const ok = await onSave({
        id: note.id,
        title: title.trim(),
        contentMd,
        noteType,
        tags: [
          ...parseTagInput(tagsRaw).filter((tag) => !mistakeReasonOf(tag)),
          ...reasons.map(mistakeReasonTag),
        ],
      });
      if (ok) {
        try {
          localStorage.removeItem(draftKey);
        } catch {
          // ignore
        }
        setDraftStatus(null);
      } else {
        setEditError("保存失败，请稍后重试");
      }
    } catch (error) {
      setEditError(`保存失败：${errorMessage(error)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3 animate-fade-up rounded-2xl border border-ink-900/10 bg-paper-50/75 p-3.5"
    >
      <label className="block">
        <span className="mb-1.5 block text-xs font-semibold text-ink-500">标题</span>
        <input
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            if (editError) setEditError(null);
          }}
          maxLength={200}
          className="field"
          autoComplete="off"
        />
      </label>

      <div className="mt-3 block">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink-500">正文</span>
          <div className="flex items-center gap-1.5">
            <SpeakButton text={`${title}。\n${contentMd}`} label="朗读正文" />
            <div
              role="group"
              aria-label="正文视图"
              className="inline-flex items-center gap-0.5 rounded-lg border border-ink-900/10 bg-paper-100/80 p-0.5"
            >
            {(
              [
                { id: "preview", label: "预览" },
                { id: "split", label: "分屏" },
                { id: "edit", label: "源码" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={viewMode === opt.id}
                onClick={() => setViewMode(opt.id)}
                className={`rounded-md px-2 py-0.5 text-meta font-medium transition ${
                  viewMode === opt.id
                    ? "bg-ink-900 text-paper-50 shadow-sm"
                    : "text-ink-600 hover:text-ink-900"
                }`}
              >
                {opt.label}
              </button>
            ))}
            </div>
          </div>
        </div>

        <div
          className={
            viewMode === "split" ? "grid gap-3 md:grid-cols-2" : "block"
          }
        >
          {viewMode !== "preview" && (
            <textarea
              aria-label="正文"
              value={contentMd}
              onChange={(event) => {
                setContentMd(event.target.value);
                if (editError) setEditError(null);
              }}
              onKeyDown={handleKeyDown}
              rows={8}
              placeholder="公式 $…$ / $$…$$ · 挖空 ==重点== · 列表 - [ ] 待办；Ctrl / ⌘ + Enter 快速保存。"
              className="field min-h-[36vh] w-full resize-y font-mono text-xs leading-relaxed"
            />
          )}
          {viewMode !== "edit" && (
            <div
              className={`rounded-xl border border-ink-900/10 bg-paper-50 px-4 py-3 text-body leading-relaxed text-ink-800 ${
                viewMode === "split" ? "min-h-[36vh] max-h-[65vh] overflow-y-auto" : "min-h-[20vh]"
              }`}
            >
              {contentMd.trim() ? (
                <MarkdownBody
                  markdown={contentMd}
                  expanded
                  className="text-body leading-relaxed text-ink-800"
                />
              ) : (
                <p className="text-sm italic text-ink-300">（暂无正文，切到「源码」或「分屏」开始输入）</p>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-ink-500">笔记类型</span>
          <span className="relative block">
            <select
              value={noteType}
              onChange={(event) => setNoteType(event.target.value as NoteType)}
              className="field appearance-none pr-9"
            >
              {(Object.keys(NOTE_TYPE_META) as NoteType[])
                .filter((type) => type !== "handwriting" || noteType === "handwriting")
                .map((type) => (
                  <option key={type} value={type}>
                    {type === "handwriting"
                      ? `${NOTE_TYPE_META[type].label}（旧数据）`
                      : NOTE_TYPE_META[type].label}
                  </option>
                ))}
            </select>
            <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          </span>
          <span className="mt-1 block text-meta text-ink-400">
            手写笔记请到「阅读 / 手写 → 新建手写本」
          </span>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-semibold text-ink-500">
            标签 <span className="font-normal text-ink-300">（用逗号分隔，可选）</span>
          </span>
          <input
            value={tagsRaw}
            onChange={(event) => setTagsRaw(event.target.value)}
            placeholder="极限, 公式, 期末重点"
            className="field"
            autoComplete="off"
          />
        </label>
      </div>

      {noteType === "mistake" && (
        <MistakeReasonPicker reasons={reasons} onChange={setReasons} />
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-meta leading-relaxed text-ink-400">
          {editError ? (
            <span className="font-medium text-vermilion-600">{editError}</span>
          ) : draftStatus ? (
            <span className="font-medium text-emerald-700">{draftStatus}</span>
          ) : (
            "保存后自动同步到本地与全文搜索。"
          )}
        </p>
        <div className="flex shrink-0 gap-1.5">
          <button
            type="button"
            onClick={() => {
              // Keep draft in localStorage so accidental cancel doesn't discard edits.
              onCancel();
            }}
            disabled={saving}
            className="btn-secondary !px-3.5 !py-2 text-xs"
          >
            取消
          </button>
          <button type="submit" disabled={saving} className="btn-primary !px-4 !py-2 text-xs">
            {saving && <LoaderIcon className="h-4 w-4 animate-spin" />}
            {saving ? "保存中…" : "保存修改"}
          </button>
        </div>
      </div>
    </form>
  );
}

