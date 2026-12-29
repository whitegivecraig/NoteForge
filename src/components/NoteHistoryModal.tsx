import { useEffect, useMemo, useState } from "react";
import { api, type Note, type NoteRevision } from "../lib/api";
import { errorMessage, formatRelativeTime } from "../lib/format";
import { ClockIcon, LoaderIcon, RefreshIcon, XIcon } from "./Icons";

interface NoteHistoryModalProps {
  note: Note;
  onClose: () => void;
  onRestored: (note: Note) => void;
}

interface DiffLine {
  type: "same" | "add" | "del";
  text: string;
}

const SOURCE_LABEL: Record<NoteRevision["source"], string> = {
  create: "创建时",
  update: "编辑前快照",
  restore: "恢复前快照",
};

const MAX_DIFF_LINES = 500;

function buildLineDiff(current: string, old: string): { lines: DiffLine[]; truncated: boolean } {
  const a = current.replace(/\r\n/g, "\n").split("\n");
  const b = old.replace(/\r\n/g, "\n").split("\n");
  // Guard against pathological O(n*m) memory on very large notes.
  if (a.length * b.length > 250_000) {
    const lines: DiffLine[] = [];
    for (const text of a) lines.push({ type: "del", text });
    for (const text of b) lines.push({ type: "add", text });
    return { lines: lines.slice(0, MAX_DIFF_LINES), truncated: lines.length > MAX_DIFF_LINES };
  }
  const dp: Uint32Array[] = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ type: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: "del", text: a[i] });
      i += 1;
    } else {
      lines.push({ type: "add", text: b[j] });
      j += 1;
    }
  }
  while (i < a.length) {
    lines.push({ type: "del", text: a[i] });
    i += 1;
  }
  while (j < b.length) {
    lines.push({ type: "add", text: b[j] });
    j += 1;
  }
  return { lines: lines.slice(0, MAX_DIFF_LINES), truncated: lines.length > MAX_DIFF_LINES };
}

export function NoteHistoryModal({ note, onClose, onRestored }: NoteHistoryModalProps) {
  const [revisions, setRevisions] = useState<NoteRevision[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setLoadError(null);
    api
      .listNoteRevisions(note.id)
      .then((list) => {
        setRevisions(list);
        setSelectedId((prev) => (prev && list.some((r) => r.id === prev) ? prev : list[0]?.id ?? null));
      })
      .catch((error) => setLoadError(errorMessage(error)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id]);

  const selected = useMemo(
    () => revisions.find((r) => r.id === selectedId) ?? null,
    [revisions, selectedId],
  );

  const diff = useMemo(() => {
    if (!selected) return null;
    const contentDiff = buildLineDiff(note.contentMd, selected.contentMd);
    const titleChanged = note.title !== selected.title;
    const tagsChanged = note.tags.join("\u0000") !== selected.tags.join("\u0000");
    const typeChanged = note.noteType !== selected.noteType;
    return { ...contentDiff, titleChanged, tagsChanged, typeChanged };
  }, [note, selected]);

  const handleRestore = async (revision: NoteRevision) => {
    if (restoringId) return;
    setRestoringId(revision.id);
    setActionError(null);
    try {
      const restored = await api.restoreNoteRevision(revision.id);
      onRestored(restored);
      onClose();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setRestoringId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`版本历史 ${note.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-3 backdrop-blur-sm sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-ink-900/15 bg-paper-50 shadow-lift"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-ink-900/[0.08] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 font-display text-base font-bold text-ink-900">
              <ClockIcon className="h-4 w-4 text-ocean-600" />
              版本历史
            </h2>
            <p className="mt-0.5 truncate text-xs text-ink-400">
              「{note.title}」· 每次保存前自动留档，最多保留 30 个版本
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="btn-ghost !px-2 !py-1.5 text-xs"
              aria-label="刷新版本历史"
            >
              <RefreshIcon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              刷新
            </button>
            <button
              type="button"
              onClick={onClose}
              className="btn-ghost !px-2.5 !py-1.5 text-xs"
              aria-label="关闭版本历史"
            >
              <XIcon className="h-4 w-4" />
              关闭
            </button>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden md:grid-cols-[minmax(0,220px)_minmax(0,1fr)]">
          <div className="max-h-48 overflow-y-auto border-b border-ink-900/[0.08] p-2 md:max-h-none md:border-b-0 md:border-r">
            {loading ? (
              <div className="flex items-center gap-2 px-2 py-3 text-xs text-ink-400">
                <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                正在读取历史版本…
              </div>
            ) : loadError ? (
              <p className="px-2 py-3 text-xs text-vermilion-600">读取失败：{loadError}</p>
            ) : revisions.length === 0 ? (
              <p className="px-2 py-3 text-body text-ink-400">
                还没有历史快照。下一次编辑并保存后，会自动保留当前版本。
              </p>
            ) : (
              <ul className="space-y-1">
                {revisions.map((rev) => {
                  const active = rev.id === selectedId;
                  return (
                    <li key={rev.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(rev.id);
                          setConfirmId(null);
                        }}
                        aria-pressed={active}
                        className={`w-full rounded-xl border px-2.5 py-2 text-left transition ${
                          active
                            ? "border-ocean-500/40 bg-ocean-500/[0.08]"
                            : "border-transparent hover:border-ink-900/10 hover:bg-paper-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-ink-800">
                            {formatRelativeTime(rev.createdAt)}
                          </span>
                          <span className="chip border-ink-900/10 bg-paper-50/70 text-meta text-ink-500">
                            {SOURCE_LABEL[rev.source] ?? rev.source}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-meta text-ink-500">{rev.title}</div>
                        <div className="mt-0.5 text-meta text-ink-400">
                          {rev.contentMd.length} 字符 · {rev.tags.length} 个标签
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="min-h-0 overflow-y-auto px-4 py-3 text-xs sm:px-5">
            {!selected || !diff ? (
              <p className="py-6 text-center text-ink-400">选择左侧任意版本查看与当前内容的差异</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-meta text-ink-500">
                    <span className="chip border-ink-900/10 bg-paper-50 text-ink-600">
                      与当前版本对比
                    </span>
                    {diff.titleChanged && (
                      <span className="chip border-amber-500/30 bg-amber-400/15 text-amber-800">
                        标题：{selected.title}
                      </span>
                    )}
                    {diff.typeChanged && (
                      <span className="chip border-amber-500/30 bg-amber-400/15 text-amber-800">
                        类型：{selected.noteType}
                      </span>
                    )}
                    {diff.tagsChanged && (
                      <span className="chip border-amber-500/30 bg-amber-400/15 text-amber-800">
                        标签：{selected.tags.map((t) => `#${t}`).join(" ") || "（无）"}
                      </span>
                    )}
                    <span className="text-ink-400">
                      红色为当前独有，绿色为该版本独有
                    </span>
                  </div>
                  {confirmId === selected.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleRestore(selected)}
                        disabled={restoringId !== null}
                        className="rounded-lg border border-vermilion-500/40 bg-vermilion-500/10 px-2.5 py-1 text-meta font-semibold text-vermilion-700 hover:bg-vermilion-500/20 disabled:opacity-60"
                      >
                        {restoringId === selected.id ? "恢复中…" : "确认恢复（覆盖当前内容）"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        disabled={restoringId !== null}
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600 hover:bg-ink-900/[0.04]"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmId(selected.id)}
                      disabled={restoringId !== null}
                      className="rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20 disabled:opacity-60"
                    >
                      恢复此版本
                    </button>
                  )}
                </div>

                {actionError && (
                  <p className="mt-2 rounded-lg border border-vermilion-500/30 bg-vermilion-500/[0.07] px-2.5 py-1.5 text-meta text-vermilion-700">
                    恢复失败：{actionError}
                  </p>
                )}
                <p className="mt-2 text-meta text-ink-400">
                  恢复前会先把当前内容存为一个新快照，所以恢复操作本身也可以再次撤销。
                </p>

                <pre className="mt-3 overflow-x-auto rounded-xl border border-ink-900/10 bg-paper-50/80 p-3 font-mono text-meta leading-relaxed text-ink-700">
                  {diff.lines.map((line, index) => (
                    <div
                      key={index}
                      className={
                        line.type === "add"
                          ? "bg-emerald-500/10 text-emerald-800"
                          : line.type === "del"
                            ? "bg-vermilion-500/10 text-vermilion-700"
                            : ""
                      }
                    >
                      <span className="mr-2 inline-block w-3 select-none text-ink-300">
                        {line.type === "add" ? "+" : line.type === "del" ? "-" : " "}
                      </span>
                      {line.text || "\u00a0"}
                    </div>
                  ))}
                </pre>
                {diff.truncated && (
                  <p className="mt-2 text-meta text-ink-400">
                    差异内容较长，仅展示前 {MAX_DIFF_LINES} 行；恢复会还原完整正文。
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}