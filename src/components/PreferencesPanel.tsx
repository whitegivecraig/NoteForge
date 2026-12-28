import type { ReminderSettings } from "../lib/reminder";
import { normalizeReminderTime } from "../lib/reminder";
import type { ThemeMode } from "../lib/theme";
import { BellIcon, MonitorIcon, MoonIcon, SunIcon } from "./Icons";

interface PreferencesPanelProps {
  themeMode: ThemeMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  reminder: ReminderSettings;
  onReminderChange: (settings: ReminderSettings) => void;
}

const THEME_OPTIONS: Array<{
  mode: ThemeMode;
  label: string;
  hint: string;
  icon: typeof SunIcon;
}> = [
  { mode: "light", label: "浅色", hint: "默认纸张暖色", icon: SunIcon },
  { mode: "dark", label: "深色", hint: "晚上自习不刺眼", icon: MoonIcon },
  { mode: "system", label: "跟随系统", hint: "随系统外观切换", icon: MonitorIcon },
];

/**
 * 设置 → 偏好：SG-09 外观主题 + SG-08 每日复习提醒。
 * Both preferences live in localStorage only (per device, never synced).
 */
export function PreferencesPanel({
  themeMode,
  onThemeModeChange,
  reminder,
  onReminderChange,
}: PreferencesPanelProps) {
  return (
    <div className="space-y-3">
      <section
        className="card p-4 sm:p-5"
        aria-labelledby="settings-theme-heading"
        data-testid="theme-panel"
      >
        <h2
          id="settings-theme-heading"
          className="font-display text-lg font-bold leading-tight text-ink-900"
        >
          外观
        </h2>
        <p className="mt-0.5 text-xs text-ink-400">
          只影响这台设备的显示，不同步、不上传；也可以点顶栏的月亮 / 太阳按钮快速切换。
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-3" role="group" aria-label="主题模式">
          {THEME_OPTIONS.map((option) => {
            const Icon = option.icon;
            const active = themeMode === option.mode;
            return (
              <button
                key={option.mode}
                type="button"
                data-testid={`theme-mode-${option.mode}`}
                aria-pressed={active}
                onClick={() => onThemeModeChange(option.mode)}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                  active
                    ? "border-ink-900/25 bg-ink-900/[0.06] text-ink-900 shadow-sm"
                    : "border-ink-900/10 bg-paper-50/70 text-ink-600 hover:border-ink-900/20 hover:bg-paper-50"
                }`}
              >
                <span
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                    active ? "bg-ink-900 text-paper-50" : "bg-ink-900/[0.06] text-ink-500"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-label font-semibold leading-tight">{option.label}</span>
                  <span className="block text-meta leading-snug text-ink-400">{option.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section
        className="card p-4 sm:p-5"
        aria-labelledby="settings-reminder-heading"
        data-testid="reminder-panel"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="settings-reminder-heading"
              className="flex items-center gap-1.5 font-display text-lg font-bold leading-tight text-ink-900"
            >
              <BellIcon className="h-4 w-4 text-amber-600" />
              每日复习提醒
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-400">
              到点后如果今天的复习计划还没完成，NoteForge 顶部会显示一条提醒，可一键去复习或「今天不再提醒」。
              只在应用打开时生效，不发送系统通知，设置仅保存在本机。
            </p>
          </div>
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-label font-semibold text-ink-700">
            <input
              type="checkbox"
              data-testid="reminder-enabled"
              checked={reminder.enabled}
              onChange={(event) =>
                onReminderChange({ ...reminder, enabled: event.target.checked })
              }
              className="h-4 w-4 accent-ink-900"
            />
            {reminder.enabled ? "已开启" : "未开启"}
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <label className="flex items-center gap-2 text-label text-ink-600">
            提醒时间
            <input
              type="time"
              data-testid="reminder-time"
              value={reminder.time}
              disabled={!reminder.enabled}
              onChange={(event) =>
                onReminderChange({
                  ...reminder,
                  time: normalizeReminderTime(event.target.value),
                })
              }
              className="field !w-auto !px-3 !py-1.5 text-label tabular-nums disabled:opacity-50"
            />
          </label>
          <span className="text-meta text-ink-400">
            {reminder.enabled
              ? `每天 ${reminder.time} 起，若今日计划未完成则提醒`
              : "开启后按设定时间提醒"}
          </span>
        </div>
      </section>
    </div>
  );
}
