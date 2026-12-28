import { useEffect, useState } from "react";
import { api, type RecycleBinView, type RecycleItem, type RecycleKind } from "../lib/api";
import { errorMessage, formatRelativeTime } from "../lib/format";
import { RefreshIcon, TrashIcon } from "./Icons";

interface RecycleBinPanelProps {
  onChanged: () => void | Promise<void>;
}

const KIND_LABEL: Record<RecycleKind, string> = {
  course: "课程",
  note: "笔记",
  document: "文档",
  flashcard: "闪卡",
  excerpt: "摘录",
};

const KIND_STYLE: Record<RecycleKind, string> = {
  course: "border-ocean-500/25 bg-ocean-500/10 text-ocean-700",
  note: "border-amber-500/30 bg-amber-400/15 text-amber-800",
  document: "border-emerald-600/25 bg-emerald-600/10 text-emerald-700",
  flashcard: "border-violet-500/25 bg-violet-500/10 text-violet-700",
  excerpt: "border-sky-600/25 bg-sky-500/10 text-sky-700",
};

export function RecycleBinPanel({ onChanged }: RecycleBinPanelProps) {
  const [view, setView] = useState<RecycleBinView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmPurgeKey, setConfirmPurgeKey] = useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .listRecycleBin()
      .then((data) => setView(data))
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const keyOf = (item: RecycleItem) => `${item.kind}:${item.id}`;

  const handleRestore = async (item: RecycleItem) => {
    const key = keyOf(item);
    if (busyKey) return;
    setBusyKey(key);
    setNotice(null);
    try {
      await api.restoreRecycleItem(item.kind, item.id);
      await onChanged();
      setNotice(`已恢复${KIND_LABEL[item.kind]}「${item.title}」`);
      setConfirmPurgeKey(null);
      load();
    } catch (e) {
      setNotice(`恢复失败：${errorMessage(e)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handlePurge = async (item: RecycleItem) => {
    const key = keyOf(item);
    if (busyKey) return;
    setBusyKey(key);
    setNotice(null);
    try {
      await api.purgeRecycleItem(item.kind, item.id);
      await onChanged();
      setNotice(`已彻底删除「${item.title}」，此操作无法撤销`);
      setConfirmPurgeKey(null);
      load();
    } catch (e) {
      setNotice(`彻底删除失败：${errorMessage(e)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleEmpty = async () => {
    if (busyKey) return;
    setBusyKey("__empty__");
    setNotice(null);
    try {
      const count = await api.emptyRecycleBin();
      await onChanged();
      setNotice(`已清空回收站（共彻底删除 ${count} 项）`);
      setConfirmEmpty(false);
      load();
    } catch (e) {
      setNotice(`清空回收站失败：${errorMessage(e)}`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRetentionChange = async (days: number) => {
    try {
      const saved = await api.setRecycleRetentionDays(days);
      setView((prev) => (prev ? { ...prev, retentionDays: saved } : prev));
      setNotice(saved === 0 ? "已设置：永不自动清理回收站" : `已设置：回收站保留 ${saved} 天`);
      load();
    } catch (e) {
      setNotice(`保存保留期失败：${errorMessage(e)}`);
    }
  };

  const items = view?.items ?? [];

  return (
    <section className="card mt-3 p-4 sm:p-5" aria-labelledby="recycle-heading">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-vermilion-500/10 text-vermilion-600">
            <TrashIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 id="recycle-heading" className="font-display text-lg font-bold leading-tight text-ink-900">
              回收站
            </h2>
            <p className="mt-0.5 text-xs text-ink-400">
              删除的笔记、闪卡、摘录、文档和课程会先进入这里；超过保留期后自动彻底删除
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="btn-ghost !px-2 !py-1.5 text-xs"
        >
          <RefreshIcon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          刷新
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-900/[0.07] bg-paper-50/50 px-3 py-2">
        <label className="flex items-center gap-2 text-meta text-ink-600">
          <span className="font-semibold text-ink-700">保留期</span>
          <select
            value={view?.retentionDays ?? 30}
            disabled={!view || busyKey !== null}
            onChange={(event) => void handleRetentionChange(Number(event.target.value))}
            className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700"
            aria-label="回收站保留天数"
          >
            <option value={7}>7 天</option>
            <option value={30}>30 天</option>
            <option value={90}>90 天</option>
            <option value={0}>永不自动清理</option>
          </select>
        </label>
        <div className="flex items-center gap-2">
          <span className="text-meta text-ink-400">共 {items.length} 项</span>
          {items.length > 0 &&
            (confirmEmpty ? (
              <span className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleEmpty()}
                  disabled={busyKey !== null}
                  className="rounded-lg border border-vermilion-500/40 bg-vermilion-500/10 px-2.5 py-1 text-meta font-semibold text-vermilion-700 hover:bg-vermilion-500/20 disabled:opacity-60"
                >
                  {busyKey === "__empty__" ? "清空中…" : "确认彻底清空"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmEmpty(false)}
                  disabled={busyKey !== null}
                  className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600"
                >
                  取消
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmEmpty(true)}
                disabled={busyKey !== null}
                className="rounded-lg border border-vermilion-500/30 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-vermilion-700 hover:bg-vermilion-500/10 disabled:opacity-60"
              >
                清空回收站
              </button>
            ))}
        </div>
      </div>

      {notice && (
        <p className="mt-2 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1.5 text-meta text-ink-600">
          {notice}
        </p>
      )}
      {error && (
        <p className="mt-2 rounded-lg border border-vermilion-500/30 bg-vermilion-500/[0.07] px-2.5 py-1.5 text-meta text-vermilion-700">
          读取回收站失败：{error}
        </p>
      )}

      {loading && !view ? (
        <p className="mt-4 text-center text-xs text-ink-400">正在读取回收站…</p>
      ) : items.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-ink-900/15 px-3 py-5 text-center text-body text-ink-400">
          回收站是空的。被删除的内容会在这里保留一段时间，方便误删后找回。
        </p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {items.map((item) => {
            const key = keyOf(item);
            const busy = busyKey === key;
            const confirming = confirmPurgeKey === key;
            return (
              <li
                key={key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-900/[0.08] bg-paper-50/70 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`chip border text-meta ${KIND_STYLE[item.kind]}`}>
                      {KIND_LABEL[item.kind]}
                    </span>
                    <span className="truncate text-xs font-semibold text-ink-800">{item.title}</span>
                  </div>
                  <p className="mt-0.5 truncate text-meta text-ink-400">
                    {item.subtitle} · 删除于 {formatRelativeTime(item.deletedAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {confirming ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handlePurge(item)}
                        disabled={busyKey !== null}
                        className="rounded-lg border border-vermilion-500/40 bg-vermilion-500/10 px-2.5 py-1 text-meta font-semibold text-vermilion-700 hover:bg-vermilion-500/20 disabled:opacity-60"
                      >
                        {busy ? "删除中…" : "确认彻底删除"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPurgeKey(null)}
                        disabled={busyKey !== null}
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleRestore(item)}
                        disabled={busyKey !== null}
                        className="rounded-lg border border-ocean-500/30 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-700 hover:bg-ocean-500/20 disabled:opacity-60"
                      >
                        {busy && !confirming ? "处理中…" : "恢复"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPurgeKey(key)}
                        disabled={busyKey !== null}
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-600 hover:border-vermilion-500/40 hover:text-vermilion-700 disabled:opacity-60"
                      >
                        彻底删除
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}