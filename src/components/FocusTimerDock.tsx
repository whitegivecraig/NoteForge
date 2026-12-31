import { ClockIcon, PlayIcon } from "./Icons";
import { formatFocusClock } from "../lib/focusTimer";
import { focusTimerActions, useFocusTimer } from "../lib/focusTimerStore";

export interface FocusTimerDockProps {
  /** 当前已在首页（首页自带专注卡片）时隐藏，避免重复。 */
  hidden: boolean;
  /** 点击胶囊回到首页专注卡片。 */
  onOpenHome: () => void;
  /** v2.3.0 手机版：底部有单手 Tab 栏时向上抬，避免与底栏重叠。 */
  phone?: boolean;
}

/**
 * 全局专注计时浮窗：在课程 / 单词本 / 学习 Web 等非首页视图继续显示
 * 正在走的番茄钟 / 正计时，可暂停 / 继续，或一键回首页看完整卡片。
 */
export function FocusTimerDock({ hidden, onOpenHome, phone = false }: FocusTimerDockProps) {
  const timer = useFocusTimer();
  if (hidden || timer.status === "idle") return null;

  const running = timer.status === "running";
  const clockSec =
    timer.mode === "pomodoro"
      ? Math.max(0, timer.pomodoroMinutes * 60 - timer.elapsedSec)
      : timer.elapsedSec;
  const label = timer.courseName.trim() || (timer.mode === "pomodoro" ? "番茄钟" : "正计时");

  return (
    <div
      data-testid="focus-dock"
      className={`fixed right-4 z-30 flex items-center gap-1 rounded-2xl border border-ocean-500/30 bg-paper-50/95 p-1 pl-1.5 shadow-lift backdrop-blur ${
        phone
          ? "bottom-[calc(env(safe-area-inset-bottom)+5.25rem)]"
          : "bottom-[max(1rem,env(safe-area-inset-bottom))]"
      }`}
    >
      <button
        type="button"
        data-testid="focus-dock-home"
        onClick={onOpenHome}
        title="回到首页查看专注卡片"
        className="flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-xl px-1.5 text-left transition hover:bg-ocean-500/[0.08]"
      >
        <ClockIcon className="h-4 w-4 shrink-0 text-ocean-700" />
        <span className="min-w-0">
          <span
            data-testid="focus-dock-clock"
            className="block font-mono text-label font-bold leading-none tabular-nums text-ocean-800"
          >
            {formatFocusClock(clockSec)}
          </span>
          <span className="mt-0.5 block max-w-[7.5rem] truncate text-meta leading-none text-ink-500">
            {running ? `${label} · 专注中` : `${label} · 已暂停`}
          </span>
        </span>
      </button>
      <button
        type="button"
        data-testid="focus-dock-toggle"
        onClick={() => {
          if (running) focusTimerActions.pause();
          else focusTimerActions.start();
        }}
        aria-label={running ? "暂停专注计时" : "继续专注计时"}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ink-900 text-paper-50 transition hover:bg-ink-800"
      >
        {running ? (
          <span aria-hidden="true" className="flex gap-[3px]">
            <span className="block h-3.5 w-1 rounded-sm bg-current" />
            <span className="block h-3.5 w-1 rounded-sm bg-current" />
          </span>
        ) : (
          <PlayIcon className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}