import { useEffect, useRef, useState } from "react";
import {
  ONBOARDING_STEPS,
  clampOnboardingStep,
  markOnboardingDone,
  type OnboardingIconKey,
} from "../lib/onboarding";
import { STARTER_PROFILES, type StarterProfileId } from "../lib/starterProfiles";
import {
  BookOpenIcon,
  CheckIcon,
  LayersIcon,
  LogoMark,
  PenLineIcon,
  SparkleIcon,
  XIcon,
} from "./Icons";
import { SetupChoicesPanel } from "./SetupChoicesPanel";

interface OnboardingModalProps {
  /** Called after the guide is skipped or finished (the flag is written first). */
  onClose: () => void;
  /** v2.0 Batch 4：当前没有任何真实学科课程时，在第 1 步展示一键开局卡片。 */
  showStarterProfiles?: boolean;
  onApplyStarterProfile?: (profileId: StarterProfileId) => Promise<void> | void;
  /** v2.5.0 P1：第 4 步「上手方式三选一」，点「连上电脑整理」先结束引导再打开向导。 */
  developerMode?: boolean;
  onOpenConnectGuide?: () => void;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

const STEP_ICONS: Record<OnboardingIconKey, typeof BookOpenIcon> = {
  course: BookOpenIcon,
  note: PenLineIcon,
  review: LayersIcon,
  ai: SparkleIcon,
};

/**
 * v1.1.1 first-run onboarding: lightweight 4-step cards, skippable at any time.
 * Shown only once (localStorage flag in lib/onboarding.ts); reopenable from
 * 设置 → 偏好 → 新手引导.
 */
export function OnboardingModal({
  onClose,
  showStarterProfiles = false,
  onApplyStarterProfile,
  developerMode = false,
  onOpenConnectGuide,
  onToast,
}: OnboardingModalProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [starterBusy, setStarterBusy] = useState<StarterProfileId | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const total = ONBOARDING_STEPS.length;
  const step = ONBOARDING_STEPS[clampOnboardingStep(stepIndex, total)];
  const StepIcon = STEP_ICONS[step.icon] ?? SparkleIcon;
  const isLast = stepIndex >= total - 1;

  const finish = () => {
    markOnboardingDone();
    onClose();
  };

  const handlePickStarter = async (profileId: StarterProfileId) => {
    if (!onApplyStarterProfile || starterBusy) return;
    setStarterBusy(profileId);
    try {
      await onApplyStarterProfile(profileId);
      finish();
    } finally {
      setStarterBusy(null);
    }
  };

  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        markOnboardingDone();
        onClose();
        return;
      }
      if (event.key === "ArrowRight") {
        setStepIndex((index) => clampOnboardingStep(index + 1, total));
      } else if (event.key === "ArrowLeft") {
        setStepIndex((index) => clampOnboardingStep(index - 1, total));
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, total]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-sm"
      onClick={finish}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="新手引导"
        aria-labelledby="onboarding-title"
        tabIndex={-1}
        data-testid="onboarding-modal"
        className="max-h-[92dvh] w-full max-w-lg animate-fade-up overflow-y-auto rounded-2xl border border-ink-900/15 bg-paper-50 p-4 shadow-lift outline-none sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <LogoMark className="h-8 w-8 shrink-0 rounded-xl shadow-sm" />
            <div className="min-w-0 leading-tight">
              <p className="text-meta font-bold uppercase tracking-[0.18em] text-amber-600">
                NoteForge · 知枢
              </p>
              <p
                data-testid="onboarding-step-indicator"
                className="text-meta text-ink-400"
              >
                第 {stepIndex + 1} / {total} 步
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="onboarding-skip"
            onClick={finish}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-label font-semibold text-ink-500 transition hover:bg-ink-900/[0.06] hover:text-ink-800"
          >
            <XIcon className="h-3.5 w-3.5" />
            跳过引导
          </button>
        </div>

        <div className="mt-5 flex items-start gap-3.5">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-amber-400/20 text-amber-700">
            <StepIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2
              id="onboarding-title"
              data-testid="onboarding-title"
              className="font-display text-card-title font-bold leading-snug text-ink-900"
            >
              {step.title}
            </h2>
            <p className="mt-1.5 text-body leading-relaxed text-ink-600">{step.body}</p>
          </div>
        </div>

        <ul className="mt-4 space-y-1.5 rounded-2xl border border-ink-900/[0.08] bg-paper-100/70 p-3">
          {step.tips.map((tip) => (
            <li key={tip} className="flex items-start gap-2 text-label leading-snug text-ink-600">
              <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span className="min-w-0 break-words">{tip}</span>
            </li>
          ))}
        </ul>

        {step.id === "course" && showStarterProfiles && onApplyStarterProfile && (
          <div
            data-testid="onboarding-starter-profiles"
            className="mt-3 rounded-2xl border border-dashed border-ocean-500/30 bg-ocean-500/[0.05] p-2.5"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <p className="text-xs font-bold text-ink-900">10 秒一键开局</p>
              <span className="text-meta text-ink-400">也可以跳过或自己新建课程</span>
            </div>
            <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
              {STARTER_PROFILES.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  data-testid={`onboarding-starter-${profile.id}`}
                  disabled={Boolean(starterBusy)}
                  onClick={() => void handlePickStarter(profile.id)}
                  className="flex min-w-0 flex-col items-start rounded-xl border border-ink-900/10 bg-paper-50/90 p-2 text-left transition hover:border-ocean-500/35 hover:bg-paper-50 disabled:opacity-60"
                >
                  <span className="text-meta font-bold text-ink-900">
                    {profile.emoji} {profile.label}
                  </span>
                  <span className="mt-0.5 text-meta leading-snug text-ink-500">
                    {profile.courseNames.join(" · ")}
                  </span>
                  <span className="mt-1 text-meta font-semibold text-ocean-700">
                    {starterBusy === profile.id ? "创建中…" : "一键创建 →"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {step.id === "ai" && (
          <div data-testid="onboarding-setup-choices" className="mt-3 [&>section]:!border-0 [&>section]:!p-0 [&>section]:!shadow-none">
            <SetupChoicesPanel
              developerMode={developerMode}
              onToast={onToast}
              onOpenConnectGuide={() => {
                finish();
                onOpenConnectGuide?.();
              }}
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-0.5" role="group" aria-label="引导步骤">
            {ONBOARDING_STEPS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                aria-label={`第 ${index + 1} 步：${item.title}`}
                aria-current={index === stepIndex ? "step" : undefined}
                data-testid={`onboarding-dot-${index}`}
                onClick={() => setStepIndex(index)}
                className="grid h-11 w-11 place-items-center rounded-full transition"
              >
                <span
                  className={`block h-2.5 rounded-full transition-all ${
                    index === stepIndex
                      ? "w-6 bg-ink-800"
                      : "w-2.5 bg-ink-900/15 hover:bg-ink-900/30"
                  }`}
                />
              </button>
            ))}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {stepIndex > 0 && (
              <button
                type="button"
                data-testid="onboarding-prev"
                onClick={() => setStepIndex((index) => clampOnboardingStep(index - 1, total))}
                className="btn-secondary !px-3.5 !py-2 text-label"
              >
                上一步
              </button>
            )}
            <button
              type="button"
              data-testid="onboarding-next"
              onClick={() =>
                isLast
                  ? finish()
                  : setStepIndex((index) => clampOnboardingStep(index + 1, total))
              }
              className="btn-primary !px-4 !py-2 text-label"
            >
              {isLast ? "开始使用" : "下一步"}
            </button>
          </div>
        </div>

        <p className="mt-3 text-meta text-ink-400">
          以后想再看：设置 → 偏好 → 新手引导 → 重新打开。
        </p>
      </div>
    </div>
  );
}