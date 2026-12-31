import { useEffect, useState } from "react";
import { AlertTriangleIcon, CheckIcon, SparkleIcon, XIcon } from "./Icons";

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastMessage {
  id: number;
  kind: "success" | "error" | "info";
  message: string;
  action?: ToastAction;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  // NF-026: while a modal dialog is open, stay below its backdrop (z-30 < z-40)
  // instead of floating on top of the dialog's primary buttons and content.
  const [underModal, setUnderModal] = useState(false);
  useEffect(() => {
    const check = () =>
      setUnderModal(document.querySelector('[role="dialog"][aria-modal="true"]') !== null);
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["role", "aria-modal"],
    });
    return () => observer.disconnect();
  }, []);

  if (!toast) return null;

  const tone =
    toast.kind === "success"
      ? "border-emerald-600/25 bg-emerald-500/10 text-emerald-900"
      : toast.kind === "error"
        ? "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600"
        : "border-ink-900/15 bg-paper-50 text-ink-700";

  const iconWrap =
    toast.kind === "success"
      ? "bg-emerald-600 text-white"
      : toast.kind === "error"
        ? "bg-vermilion-500 text-white"
        : "bg-ink-800 text-paper-50";

  return (
    <div className={`nf-toast-layer pointer-events-none fixed inset-x-0 bottom-0 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] ${underModal ? "z-30" : "z-50"}`}>
      <div
        role={toast.kind === "error" ? "alert" : "status"}
        aria-live={toast.kind === "error" ? "assertive" : "polite"}
        className={`pointer-events-auto flex w-full max-w-md animate-fade-up items-start gap-2.5 rounded-2xl border px-3.5 py-3 shadow-lift backdrop-blur-md ${tone}`}
      >
        <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full ${iconWrap}`}>
          {toast.kind === "success" ? (
            <CheckIcon className="h-3.5 w-3.5" />
          ) : toast.kind === "error" ? (
            <AlertTriangleIcon className="h-3.5 w-3.5" />
          ) : (
            <SparkleIcon className="h-3.5 w-3.5" />
          )}
        </span>
        <p className="min-w-0 flex-1 break-words text-label font-medium leading-relaxed">
          {toast.message}
        </p>
        {toast.action && (
          <button
            type="button"
            onClick={() => {
              void toast.action?.onClick();
              onDismiss();
            }}
            className="shrink-0 rounded-lg border border-current/25 bg-paper-50/70 px-2.5 py-1 text-xs font-semibold transition hover:bg-paper-50"
          >
            {toast.action.label}
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="关闭提示"
          className="-mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg opacity-60 transition hover:bg-black/[0.05] hover:opacity-100"
        >
          <XIcon className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
