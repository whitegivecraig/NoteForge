import { useCallback, useEffect, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  type IntegrityReport,
  type SyncConflict,
  type SyncStatusView,
} from "../lib/api";
import { errorMessage } from "../lib/format";
import {
  AlertTriangleIcon,
  CheckIcon,
  LayersIcon,
  LoaderIcon,
  RefreshIcon,
  ShieldCheckIcon,
} from "./Icons";

interface SyncCenterPanelProps {
  onChanged?: () => void | Promise<void>;
}

const FIELD_LABEL: Record<string, string> = {
  title: "标题",
  contentMd: "正文",
  noteType: "类型",
  tags: "标签",
  name: "课程名",
  semester: "学期",
  color: "颜色",
  status: "状态",
  examDate: "考试日期",
  frontMd: "正面",
  backMd: "背面",
  courseId: "所属课程",
  documentId: "关联文档",
};

const NOTE_TYPE_TEXT: Record<string, string> = {
  note: "笔记",
  outline: "大纲",
  mistake: "错题",
  summary: "总结",
  handwriting: "手写",
};

const COURSE_STATUS_TEXT: Record<string, string> = {
  active: "在修",
  exam_sprint: "考前冲刺",
  archived: "已结课",
};

function formatFieldValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "（空）";
  if (field === "noteType" && typeof value === "string") return NOTE_TYPE_TEXT[value] ?? value;
  if (field === "status" && typeof value === "string") return COURSE_STATUS_TEXT[value] ?? value;
  if (Array.isArray(value)) {
    return value.length > 0 ? value.map((item) => String(item)).join("、") : "（空）";
  }
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

type LineDiffRow = {
  kind: "same" | "local" | "remote" | "change";
  local: string;
  remote: string;
};

function computeLineDiff(localText: string, remoteText: string): LineDiffRow[] | null {
  const localLines = localText.split("\n");
  const remoteLines = remoteText.split("\n");
  const n = localLines.length;
  const m = remoteLines.length;
  if ((n + 1) * (m + 1) > 600_000) return null;
  const width = m + 1;
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i * width + j] =
        localLines[i] === remoteLines[j]
          ? lcs[(i + 1) * width + (j + 1)] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + (j + 1)]);
    }
  }
  const raw: Array<{ kind: "same" | "local" | "remote"; text: string }> = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && localLines[i] === remoteLines[j]) {
      raw.push({ kind: "same", text: localLines[i] });
      i += 1;
      j += 1;
    } else if (i < n && (j === m || lcs[(i + 1) * width + j] >= lcs[i * width + (j + 1)])) {
      raw.push({ kind: "local", text: localLines[i] });
      i += 1;
    } else {
      raw.push({ kind: "remote", text: remoteLines[j] });
      j += 1;
    }
  }
  const rows: LineDiffRow[] = [];
  for (let k = 0; k < raw.length; k += 1) {
    const cur = raw[k];
    const next = raw[k + 1];
    if (cur.kind === "local" && next?.kind === "remote") {
      rows.push({ kind: "change", local: cur.text, remote: next.text });
      k += 1;
    } else if (cur.kind === "remote" && next?.kind === "local") {
      rows.push({ kind: "change", local: next.text, remote: cur.text });
      k += 1;
    } else if (cur.kind === "same") {
      rows.push({ kind: "same", local: cur.text, remote: cur.text });
    } else if (cur.kind === "local") {
      rows.push({ kind: "local", local: cur.text, remote: "" });
    } else {
      rows.push({ kind: "remote", local: "", remote: cur.text });
    }
  }
  return rows;
}

function ConflictContentDiff({ localText, remoteText }: { localText: string; remoteText: string }) {
  const rows = computeLineDiff(localText, remoteText);
  if (!rows) {
    return (
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <div className="min-w-0 whitespace-pre-wrap break-words text-ink-800">{localText || "（空）"}</div>
        <div className="min-w-0 whitespace-pre-wrap break-words rounded bg-ocean-500/[0.07] px-1.5 py-0.5 text-ocean-900">
          {remoteText || "（空）"}
        </div>
      </div>
    );
  }
  return (
    <div
      data-nf-conflict-diff
      className="col-span-2 min-w-0 overflow-hidden rounded-md border border-ink-900/[0.07]"
    >
      <div className="grid grid-cols-2 border-b border-ink-900/[0.06] bg-ink-900/[0.03] text-meta font-semibold text-ink-400">
        <span className="px-1.5 py-0.5">本机改动行（高亮）</span>
        <span className="px-1.5 py-0.5">远端改动行（高亮）</span>
      </div>
      <div className="max-h-56 overflow-y-auto">
        {rows.map((row, index) => {
          const inlineOps =
            row.kind === "change" ? computeCharDiff(row.local, row.remote) : null;
          const localChanged = row.kind === "local" || row.kind === "change";
          const remoteChanged = row.kind === "remote" || row.kind === "change";
          const localOps: CharDiffOp[] | null = inlineOps ?? (localChanged && row.local ? [{ kind: "local", text: row.local }] : null);
          const remoteOps: CharDiffOp[] | null = inlineOps ?? (remoteChanged && row.remote ? [{ kind: "remote", text: row.remote }] : null);
          const hasLocal = localOps?.some((op) => op.kind === "same" || op.kind === "local") ?? false;
          const hasRemote = remoteOps?.some((op) => op.kind === "same" || op.kind === "remote") ?? false;
          return (
            <div
              key={index}
              className="grid grid-cols-2 border-t border-ink-900/[0.05] text-meta leading-relaxed first:border-t-0"
            >
              <div
                className={`min-w-0 whitespace-pre-wrap break-words px-1.5 py-0.5 ${
                  localChanged
                    ? "bg-amber-400/25 font-medium text-ink-900"
                    : row.kind === "remote"
                      ? "bg-ink-900/[0.025] text-ink-300"
                      : "text-ink-600"
                }`}
              >
                {hasLocal && localOps ? (
                  <DiffSide ops={localOps} side="local" />
                ) : localChanged ? (
                  <ChangeMark text={"\n"} side="local" />
                ) : (
                  row.local || "\u00a0"
                )}
              </div>
              <div
                className={`min-w-0 whitespace-pre-wrap break-words px-1.5 py-0.5 ${
                  remoteChanged
                    ? "bg-ocean-500/15 font-medium text-ocean-900"
                    : row.kind === "local"
                      ? "bg-ink-900/[0.025] text-ink-300"
                      : "text-ink-600"
                }`}
              >
                {hasRemote && remoteOps ? (
                  <DiffSide ops={remoteOps} side="remote" />
                ) : remoteChanged ? (
                  <ChangeMark text={"\n"} side="remote" />
                ) : (
                  row.remote || "\u00a0"
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type CharDiffOp = { kind: "same" | "local" | "remote"; text: string };

const CHAR_DIFF_CELL_LIMIT = 200_000;

/** 按字符求最长公共子序列，标出本机/远端各自多出或改动的字符片段。超出规模时返回 null 由调用方降级为整行/原文展示。 */
function computeCharDiff(localText: string, remoteText: string): CharDiffOp[] | null {
  const a = Array.from(localText);
  const b = Array.from(remoteText);
  const n = a.length;
  const m = b.length;
  if ((n + 1) * (m + 1) > CHAR_DIFF_CELL_LIMIT) return null;
  const width = m + 1;
  const lcs = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i * width + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * width + (j + 1)] + 1
          : Math.max(lcs[(i + 1) * width + j], lcs[i * width + (j + 1)]);
    }
  }
  const ops: CharDiffOp[] = [];
  const push = (kind: CharDiffOp["kind"], ch: string) => {
    const last = ops[ops.length - 1];
    if (last && last.kind === kind) last.text += ch;
    else ops.push({ kind, text: ch });
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      push("same", a[i]);
      i += 1;
      j += 1;
    } else if (i < n && (j === m || lcs[(i + 1) * width + j] >= lcs[i * width + (j + 1)])) {
      push("local", a[i]);
      i += 1;
    } else {
      push("remote", b[j]);
      j += 1;
    }
  }
  return ops;
}

/** 渲染差异片段：改动字符高亮，并把空格 / 换行 / 制表符画成可见符号，避免「看起来一样」的空白差异。 */
function ChangeMark({ text, side }: { text: string; side: "local" | "remote" }) {
  const tone =
    side === "local"
      ? "bg-amber-400/45 text-ink-900 rounded-[2px]"
      : "bg-ocean-500/30 text-ocean-900 rounded-[2px]";
  const nodes: ReactNode[] = [];
  let buf = "";
  let seq = 0;
  const flush = () => {
    if (!buf) return;
    nodes.push(
      <mark key={seq++} className={tone}>
        {buf}
      </mark>,
    );
    buf = "";
  };
  for (const ch of Array.from(text)) {
    if (ch === " ") {
      flush();
      nodes.push(
        <mark key={seq++} className={tone} title="空格">
          ␠
        </mark>,
      );
    } else if (ch === "\t") {
      flush();
      nodes.push(
        <mark key={seq++} className={tone} title="制表符">
          ⇥
        </mark>,
      );
    } else if (ch === "\r") {
      flush();
      nodes.push(
        <mark key={seq++} className={tone} title="回车符 CR">
          ␍
        </mark>,
      );
    } else if (ch === "\n") {
      flush();
      nodes.push(
        <span key={seq++}>
          <mark className={tone} title="换行">
            ↵
          </mark>
          <br />
        </span>,
      );
    } else {
      buf += ch;
    }
  }
  flush();
  return <>{nodes}</>;
}

function DiffSide({ ops, side }: { ops: CharDiffOp[]; side: "local" | "remote" }) {
  return (
    <>
      {ops.map((op, index) =>
        op.kind === "same" ? (
          <span key={index}>{op.text}</span>
        ) : op.kind === side ? (
          <ChangeMark key={index} text={op.text} side={side} />
        ) : null,
      )}
    </>
  );
}

function shortId(id: string): string {
  return id.length > 10 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "尚未同步";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

const ENTITY_LABEL: Record<string, string> = {
  note: "笔记",
  course: "课程",
  flashcard: "闪卡",
};

/**
 * 冲突中心首屏最多渲染的卡片数。待处理冲突可能积压到成千上万条，
 * 每条又带本机/远端快照与逐行对照，整表渲染会让设置弹窗打开和关闭都卡好几秒；
 * 这里分批渲染，其余通过「再显示」按需展开。
 */
const CONFLICT_BATCH_SIZE = 20;

export function SyncCenterPanel({ onChanged }: SyncCenterPanelProps) {
  const [status, setStatus] = useState<SyncStatusView | null>(null);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [conflictLimit, setConflictLimit] = useState(CONFLICT_BATCH_SIZE);
  const [loading, setLoading] = useState(true);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [dismissingAll, setDismissingAll] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [integrity, setIntegrity] = useState<IntegrityReport | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, c] = await Promise.all([api.getSyncStatus(), api.listSyncConflicts()]);
      setStatus(s);
      setConflicts(c);
      setConflictLimit(CONFLICT_BATCH_SIZE);
    } catch (e) {
      setNotice({ ok: false, text: `读取同步状态失败：${errorMessage(e)}` });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A bundle pushed from the tablet (LAN sync) changes both the pending counter and
  // the last-sync timestamp. Refresh in place so an open panel never shows
  // "N pending / never synced" while the toast right above says sync succeeded.
  useEffect(() => {
    let disposed = false;
    const stops: Array<() => void> = [];
    const bind = (name: string) => {
      void listen(name, () => {
        if (!disposed) void load();
      })
        .then((stop) => {
          if (disposed) stop();
          else stops.push(stop);
        })
        .catch(() => {
          // event bridge unavailable (browser preview) — manual refresh still works.
        });
    };
    bind("nf-lan-imported");
    // Emitted by the Android native full-sync runner after it advances the local
    // change-log cursor, so the numbers match the "全量同步完成" toast.
    bind("nf-sync-status-changed");
    return () => {
      disposed = true;
      for (const stop of stops) stop();
    };
  }, [load]);

  const handleResolve = async (conflict: SyncConflict, resolution: "local" | "remote" | "both") => {
    if (resolvingId) return;
    setResolvingId(conflict.id);
    setNotice(null);
    try {
      const res = await api.resolveSyncConflict(conflict.id, resolution);
      setNotice({ ok: true, text: res.message });
      await load();
      await onChanged?.();
    } catch (e) {
      setNotice({ ok: false, text: `处理冲突失败：${errorMessage(e)}` });
    } finally {
      setResolvingId(null);
    }
  };

  const handleDismiss = async (conflict: SyncConflict) => {
    if (resolvingId) return;
    setResolvingId(conflict.id);
    setNotice(null);
    try {
      const res = await api.dismissSyncConflict(conflict.id);
      setNotice({ ok: true, text: res.message });
      await load();
      await onChanged?.();
    } catch (e) {
      setNotice({ ok: false, text: `忽略冲突失败：${errorMessage(e)}` });
    } finally {
      setResolvingId(null);
    }
  };

  const handleDismissAll = async () => {
    if (dismissingAll || resolvingId) return;
    setDismissingAll(true);
    setNotice(null);
    try {
      const count = await api.dismissAllSyncConflicts();
      setNotice({ ok: true, text: `已忽略 ${count} 条冲突，当前内容保持不变` });
      await load();
      await onChanged?.();
    } catch (e) {
      setNotice({ ok: false, text: `批量忽略失败：${errorMessage(e)}` });
    } finally {
      setDismissingAll(false);
    }
  };

  const handleVerify = async () => {
    if (verifying) return;
    setVerifying(true);
    setNotice(null);
    try {
      const report = await api.verifySyncIntegrity();
      setIntegrity(report);
      const healthy =
        report.integrityOk &&
        report.ftsOk &&
        report.attachmentsCorrupted === 0 &&
        report.attachmentsMissing === 0;
      setNotice({ ok: healthy, text: report.detail });
      await load();
    } catch (e) {
      setNotice({ ok: false, text: `全量校验失败：${errorMessage(e)}` });
    } finally {
      setVerifying(false);
    }
  };

  const handleRebuild = async () => {
    if (rebuilding) return;
    setRebuilding(true);
    setNotice(null);
    try {
      const count = await api.rebuildSearchIndex();
      setIntegrity((prev) => (prev ? { ...prev, ftsOk: true } : prev));
      setNotice({ ok: true, text: `全文索引已重建，覆盖 ${count} 篇笔记` });
    } catch (e) {
      setNotice({ ok: false, text: `重建索引失败：${errorMessage(e)}` });
    } finally {
      setRebuilding(false);
    }
  };

  const needsIndexRebuild = Boolean(integrity && !integrity.ftsOk);

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="sync-center-heading">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ocean-500/10 text-ocean-700">
            <LayersIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 id="sync-center-heading" className="font-display text-lg font-bold leading-tight text-ink-900">
              同步中心 2.0
            </h2>
            <p className="mt-0.5 text-xs text-ink-400">
              设备身份、变更游标、冲突处理与全量校验（字段级不静默覆盖，远端增删可追回）
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-50"
        >
          <RefreshIcon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          刷新状态
        </button>
      </div>

      {loading && !status && (
        <div className="mt-3 flex items-center gap-1.5 text-meta text-ink-400">
          <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
          正在读取同步状态…
        </div>
      )}

      {status && (
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-ink-900/[0.07] bg-paper-50/60 px-3 py-2">
            <div className="text-meta font-semibold uppercase tracking-wide text-ink-400">本机设备 ID</div>
            <div className="mt-0.5 font-mono text-meta font-semibold text-ink-800" title={status.deviceId}>
              {shortId(status.deviceId)}
            </div>
          </div>
          <div className="rounded-xl border border-ink-900/[0.07] bg-paper-50/60 px-3 py-2">
            <div className="text-meta font-semibold uppercase tracking-wide text-ink-400">待同步变更</div>
            <div className="mt-0.5 text-label font-bold text-ink-800">
              {status.pendingChanges}
              <span className="ml-1 text-meta font-normal text-ink-400">
                / 共 {status.changesTotal ?? status.latestSeq} 条日志
              </span>
            </div>
          </div>
          <div className="rounded-xl border border-ink-900/[0.07] bg-paper-50/60 px-3 py-2">
            <div className="text-meta font-semibold uppercase tracking-wide text-ink-400">最近同步</div>
            <div className="mt-0.5 text-meta font-semibold text-ink-800">{formatTime(status.lastSyncAt)}</div>
          </div>
          <div className="rounded-xl border border-ink-900/[0.07] bg-paper-50/60 px-3 py-2">
            <div className="text-meta font-semibold uppercase tracking-wide text-ink-400">待处理冲突</div>
            <div
              className={`mt-0.5 text-label font-bold ${
                status.openConflicts > 0 ? "text-vermilion-600" : "text-emerald-700"
              }`}
            >
              {status.openConflicts}
            </div>
          </div>
        </div>
      )}

      {status && (
        <div className="mt-3 rounded-xl border border-ink-900/[0.07] bg-paper-50/50 px-3 py-2.5">
          <div className="text-meta font-semibold text-ink-700">已同步设备</div>
          {status.peers.length === 0 ? (
            <p className="mt-1 text-meta text-ink-400">还没有来自其他设备的变更记录；配置 WebDAV 并同步后会出现在这里。</p>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {status.peers.map((peer) => (
                <li key={peer.peerDeviceId} className="flex flex-wrap items-center justify-between gap-2 text-meta text-ink-600">
                  <span className="font-mono text-ink-800" title={peer.peerDeviceId}>
                    {shortId(peer.peerDeviceId)}
                  </span>
                  <span className="text-ink-400">
                    已拉取到 seq {peer.lastSeq} · {formatTime(peer.lastSyncedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="mt-3">
        <div className="flex items-center gap-1.5 text-meta font-semibold text-ink-700">
          <AlertTriangleIcon className="h-3.5 w-3.5 text-amber-600" />
          冲突中心
          {conflicts.length > 0 && (
            <span className="chip border border-vermilion-500/30 bg-vermilion-500/10 text-meta text-vermilion-700">
              {conflicts.length} 个待处理
            </span>
          )}
          {conflicts.length > 0 && (
            <>
              <span className="flex-1" />
              <button
                type="button"
                data-testid="sync-conflict-dismiss-all"
                disabled={dismissingAll || resolvingId !== null}
                title="关闭全部冲突记录，不改动任何本机或远端内容"
                onClick={() => void handleDismissAll()}
                className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-500 hover:bg-ink-900/[0.04] disabled:opacity-50"
              >
                {dismissingAll ? "处理中…" : "全部忽略（保留当前）"}
              </button>
            </>
          )}
        </div>
        {conflicts.length === 0 ? (
          <p className="mt-1 text-meta text-ink-400">没有待处理的冲突。多端同时修改同一篇内容时，这里会保留双方版本供你决定。</p>
        ) : (
          <>
          <ul className="mt-2 space-y-2">
            {conflicts.slice(0, conflictLimit).map((conflict) => {
              const busy = resolvingId === conflict.id;
              const fields = conflict.fields.length > 0 ? conflict.fields.join("、") : "内容";
              return (
                <li key={conflict.id} className="rounded-xl border border-amber-500/25 bg-amber-50/50 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-ink-900">
                        {ENTITY_LABEL[conflict.entityType] ?? conflict.entityType} · {conflict.entityLabel || "未命名"}
                      </div>
                      <div className="mt-0.5 text-meta text-ink-500">
                        冲突字段：{fields} · 产生于 {formatTime(conflict.createdAt)}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolve(conflict, "local")}
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-50"
                      >
                        采用本机
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleResolve(conflict, "remote")}
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-50"
                      >
                        采用远端
                      </button>
                      <button
                        type="button"
                        disabled={busy || dismissingAll}
                        title="保留当前内容，仅关闭这条冲突记录"
                        onClick={() => void handleDismiss(conflict)}
                        className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-500 hover:bg-ink-900/[0.04] disabled:opacity-50"
                      >
                        忽略
                      </button>
                      {conflict.entityType === "note" && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResolve(conflict, "both")}
                          className="rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2 py-1 text-meta font-semibold text-ocean-700 hover:bg-ocean-500/20 disabled:opacity-50"
                        >
                          {busy ? "处理中…" : "双方都保留"}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 overflow-hidden rounded-lg border border-ink-900/[0.08] bg-paper-50/85">
                    <div className="grid grid-cols-[58px_minmax(0,1fr)_minmax(0,1fr)] gap-x-2 border-b border-ink-900/[0.07] bg-ink-900/[0.035] px-2.5 py-1.5 text-meta font-semibold text-ink-500">
                      <span>差异字段</span>
                      <span className="text-ink-700">本机版本 · {shortId(conflict.localDevice)}</span>
                      <span className="text-ocean-700">远端版本 · {shortId(conflict.remoteDevice)}</span>
                    </div>
                    {(conflict.fields.length > 0 ? conflict.fields : ["contentMd"]).map((field, index) => {
                      const localValue = conflict.localSnapshot?.[field];
                      const remoteValue = conflict.remoteSnapshot?.[field];
                      const localText = typeof localValue === "string" ? localValue : null;
                      const remoteText = typeof remoteValue === "string" ? remoteValue : null;
                      const isContentDiff = field === "contentMd" && localText !== null && remoteText !== null;
                      const charOps =
                        !isContentDiff && localText !== null && remoteText !== null
                          ? computeCharDiff(localText, remoteText)
                          : null;
                      return (
                        <div
                          key={field}
                          className={`grid grid-cols-[58px_minmax(0,1fr)_minmax(0,1fr)] gap-x-2 px-2.5 py-2 text-meta leading-relaxed ${
                            index > 0 ? "border-t border-ink-900/[0.06]" : ""
                          }`}
                        >
                          <span className="font-semibold text-ink-500">
                            {FIELD_LABEL[field] ?? field}
                          </span>
                          {isContentDiff ? (
                            <ConflictContentDiff localText={localText ?? ""} remoteText={remoteText ?? ""} />
                          ) : charOps ? (
                            <>
                              <div
                                data-nf-char-diff
                                className="min-w-0 whitespace-pre-wrap break-words text-ink-800"
                              >
                                {localText ? <DiffSide ops={charOps} side="local" /> : "（空）"}
                              </div>
                              <div
                                data-nf-char-diff
                                className="min-w-0 whitespace-pre-wrap break-words rounded bg-ocean-500/[0.07] px-1.5 py-0.5 text-ocean-900"
                              >
                                {remoteText ? <DiffSide ops={charOps} side="remote" /> : "（空）"}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="min-w-0 whitespace-pre-wrap break-words text-ink-800">
                                {formatFieldValue(field, localValue)}
                              </div>
                              <div className="min-w-0 whitespace-pre-wrap break-words rounded bg-ocean-500/[0.07] px-1.5 py-0.5 text-ocean-900">
                                {formatFieldValue(field, remoteValue)}
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                    <p className="border-t border-ink-900/[0.06] px-2.5 py-1.5 text-meta text-ink-400">
                      以上为双方内容不同的字段；改动处按字符高亮，空格显示为 ␠、换行显示为 ↵、制表符显示为 ⇥；
                      点上方按钮选择保留整份本机或远端版本。
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
          {conflicts.length > conflictLimit && (
            <div
              data-testid="sync-conflict-more"
              className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-900/[0.08] bg-paper-50/60 px-3 py-2 text-meta text-ink-500"
            >
              <span>
                已显示 {conflictLimit} / {conflicts.length} 个待处理冲突，其余按需展开
              </span>
              <button
                type="button"
                data-testid="sync-conflict-show-more"
                onClick={() => setConflictLimit((limit) => limit + CONFLICT_BATCH_SIZE)}
                className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
              >
                再显示 {Math.min(CONFLICT_BATCH_SIZE, conflicts.length - conflictLimit)} 个
              </button>
            </div>
          )}
          </>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={verifying}
          onClick={() => void handleVerify()}
          className="inline-flex items-center gap-1 rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 hover:bg-ink-900/[0.04] disabled:opacity-50"
        >
          {verifying ? <LoaderIcon className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheckIcon className="h-3.5 w-3.5" />}
          {verifying ? "校验中…" : "全量校验（数据库 / 索引 / 附件）"}
        </button>
        <button
          type="button"
          disabled={rebuilding}
          onClick={() => void handleRebuild()}
          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-meta font-semibold disabled:opacity-50 ${
            needsIndexRebuild
              ? "border-amber-500/50 bg-amber-400/20 text-amber-900 hover:bg-amber-400/30"
              : "border-ink-900/15 bg-paper-50 text-ink-700 hover:bg-ink-900/[0.04]"
          }`}
        >
          {rebuilding ? <LoaderIcon className="h-3.5 w-3.5 animate-spin" /> : <CheckIcon className="h-3.5 w-3.5" />}
          {rebuilding ? "重建中…" : "一键重建全文索引"}
        </button>
      </div>

      {integrity && (
        <div className="mt-2 grid gap-1 rounded-lg border border-ink-900/[0.07] bg-paper-50/60 px-2.5 py-2 text-meta text-ink-500 sm:grid-cols-2">
          <span>SQLite 完整性：{integrity.integrityOk ? "通过" : "异常"}</span>
          <span>全文索引：{integrity.ftsOk ? "通过" : "异常"}</span>
          <span>
            附件校验：{integrity.attachmentsChecked} 个（缺失 {integrity.attachmentsMissing}，损坏{" "}
            {integrity.attachmentsCorrupted}）
          </span>
          <span>变更日志：{integrity.changesTotal} 条</span>
        </div>
      )}

      {needsIndexRebuild && (
        <p className="mt-2 rounded-lg border border-amber-500/35 bg-amber-400/15 px-2.5 py-1.5 text-meta font-medium text-amber-900">
          全文索引异常：建议点击上方高亮的「一键重建全文索引」修复，重建后再点一次「全量校验」确认通过。
        </p>
      )}

      {notice && (
        <p
          className={`mt-2 rounded-lg border px-2.5 py-1.5 text-meta ${
            notice.ok
              ? "border-emerald-600/25 bg-emerald-600/[0.06] text-emerald-800"
              : "border-vermilion-500/30 bg-vermilion-500/[0.07] text-vermilion-700"
          }`}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}