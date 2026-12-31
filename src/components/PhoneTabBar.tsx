import { BookOpenIcon, CameraIcon, ClockIcon, LayersIcon, UserIcon } from "./Icons";
import type { PhoneTabId } from "../lib/layoutMode";

const PHONE_TABS: { id: PhoneTabId; label: string; testId: string }[] = [
  { id: "today", label: "今日", testId: "phone-tab-today" },
  { id: "review", label: "复习", testId: "phone-tab-review" },
  { id: "vocab", label: "单词", testId: "phone-tab-vocab" },
  { id: "capture", label: "拍题", testId: "phone-tab-capture" },
  { id: "me", label: "我的", testId: "phone-tab-me" },
];

function PhoneTabIcon({ id, active }: { id: PhoneTabId; active: boolean }) {
  const cls = `h-[22px] w-[22px] shrink-0 ${active ? "text-ocean-700" : "text-ink-500"}`;
  if (id === "today") return <ClockIcon className={cls} />;
  if (id === "review") return <LayersIcon className={cls} />;
  if (id === "vocab") return <BookOpenIcon className={cls} />;
  if (id === "capture") return <CameraIcon className={cls} />;
  return <UserIcon className={cls} />;
}

export interface PhoneTabBarProps {
  active: PhoneTabId | null;
  onSelect: (tab: PhoneTabId) => void;
}

/**
 * v2.3.0 手机版底部单手 Tab 栏（< 640px 自动出现）：
 * 今日 / 复习 / 单词 / 拍题 / 我的 —— 五个固定入口，最小触控高度 52px，底部适配安全区。
 */
export function PhoneTabBar({ active, onSelect }: PhoneTabBarProps) {
  return (
    <nav
      aria-label="手机底部导航"
      data-testid="phone-tab-bar"
      className="relative z-30 flex shrink-0 items-stretch gap-0.5 border-t border-ink-900/10 bg-paper-100/95 px-1 pt-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl"
    >
      {PHONE_TABS.map((tab) => {
        const selected = active === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            data-testid={tab.testId}
            data-active={selected ? "true" : "false"}
            aria-current={selected ? "page" : undefined}
            onClick={() => onSelect(tab.id)}
            className={`flex min-h-[52px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[11px] font-semibold leading-none transition ${
              selected
                ? "bg-ocean-500/10 text-ocean-700"
                : "text-ink-500 hover:bg-ink-900/[0.04] hover:text-ink-800"
            }`}
          >
            <PhoneTabIcon id={tab.id} active={selected} />
            <span className="truncate">{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
