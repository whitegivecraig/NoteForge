import { useEffect, useRef, useState } from "react";
import {
  ONBOARDING_STEPS,
  clampOnboardingStep,
  markOnboardingDone,
  type OnboardingIconKey,
} from "../lib/onboarding";
import {
  BookOpenIcon,
  CheckIcon,
  LayersIcon,
  LogoMark,
  PenLineIcon,
  SparkleIcon,
  XIcon,
} from "./Icons";

interface OnboardingModalProps {
  /** Called after the guide is skipped or finished (the flag is written first). */
  onClose: () => void;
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
export function OnboardingModal({ onClose }: OnboardingModalProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const total = ONBOARDING_STEPS.length;
  const step = ONBOARDING_STEPS[clampOnboardingStep(stepIndex, total)];
  const StepIcon = STEP_ICONS[step.icon] ?? SparkleIcon;
  const isLast = stepIndex >= total - 1;

  const finish = () => {
    markOnboardingDone();
    onClose();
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
        className="w-full max-w-lg animate-fade-up rounded-2xl border border-ink-900/15 bg-paper-50 p-4 shadow-lift outline-none sm:p-6"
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