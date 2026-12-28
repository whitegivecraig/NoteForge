import { useCallback, useEffect, useState } from "react";
import {
  clearUsageCounters,
  readUsageCounters,
  USAGE_CHANGED_EVENT,
  USAGE_META,
  usageTotal,
} from "../lib/usageCounters";

/**
 * SG-13：设置 → 诊断 里的「本地使用计数」卡片。
 * 只读 localStorage，可一键清空，不影响笔记 / 闪卡等业务数据。
 */
export function UsageCountersPanel() {
  const [counters, setCounters] = useState<Record<string, number>>(() => readUsageCounters());
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(() => setCounters(readUsageCounters()), []);

  useEffect(() => {
    window.addEventListener(USAGE_CHANGED_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(USAGE_CHANGED_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [refresh]);

  const total = usageTotal(counters);

  return (
    <section
      className="card mt-4 p-4 sm:p-5"
      aria-labelledby="settings-usage-heading"
      data-testid="usage-counters"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2
            id="settings-usage-heading"
            className="font-display text-lg font-bold leading-tight text-ink-900"
          >
            本地使用计数
          </h2>
          <p className="mt-0.5 text-xs text-ink-400">
            只记在这台设备（localStorage），不上传、不参与同步，清空不影响任何笔记与闪卡。
          </p>
        </div>
        {total > 0 &&
          (confirming ? (
            <span className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="usage-clear-confirm"
                onClick={() => {
                  clearUsageCounters();
                  setConfirming(false);
                  setNotice("已清空本地使用计数");
                }}
                className="rounded-lg border border-vermilion-500/40 bg-vermilion-500/10 px-2.5 py-1 text-meta font-semibold text-vermilion-600 transition hover:bg-vermilion-500/20"
              >
                确认清空
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-600 transition hover:bg-ink-900/[0.04]"
              >
                取消
              </button>
            </span>
          ) : (
            <button
              type="button"
              data-testid="usage-clear"
              onClick={() => {
                setNotice(null);
                setConfirming(true);
              }}
              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
            >
              清空计数
            </button>
          ))}
      </div>

      {notice && (
        <p role="status" className="mt-2 text-meta font-semibold text-emerald-700">
          {notice}
        </p>
      )}

      {total === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-ink-900/[0.16] bg-paper-50/40 px-3 py-3 text-center text-meta text-ink-400">
          还没有计数：复习、检索、新建笔记 / 闪卡、导入文档都会各记一笔。
        </p>
      ) : (
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="usage-list">
          {USAGE_META.map((item) => {
            const value = counters[item.key] ?? 0;
            return (
              <li
                key={item.key}
                data-testid={`usage-${item.key}`}
                className="rounded-xl border border-ink-900/[0.07] bg-paper-50/55 px-3 py-2"
              >
                <p className="text-meta text-ink-400">{item.label}</p>
                <p className="mt-0.5 font-display text-xl font-bold leading-none text-ink-900 tabular-nums">
                  {value}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
