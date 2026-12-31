import { useEffect, useMemo, useState } from "react";
import { api, type Course } from "../lib/api";
import { errorDetail } from "../lib/format";
import { isVocabCourse } from "../lib/vocab";
import { pushBackHandler } from "../lib/backStack";
import { runHarnessRelaySyncNow } from "../lib/webdavSync";
import { useDeveloperMode } from "../lib/useDeveloperMode";
import {
  captureFootnote,
  captureSubmitLabel,
  captureSubmittingLabel,
  captureSubtitle,
  captureTitle,
} from "../lib/uiLabels";
import {
  buildQuestionMarkdown,
  buildQuestionTaskTitle,
  canCaptureQuestionImage,
  captureQuestionImage,
  describeQuestionDelivery,
  type CapturedQuestionImage,
  type QuestionCaptureSource,
} from "../lib/phoneCapture";
import { ClipImage, clipMarkdownSrc } from "./ClipImage";
import { CameraIcon, LoaderIcon, SparkleIcon, XIcon } from "./Icons";

export interface PhoneCapturePanelProps {
  courses: Course[];
  onClose: () => void;
  onHarnessChanged: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

/**
 * v2.3.0 手机版底部 Tab「拍题」打开的全屏面板：
 * 拍照 / 相册选图 → 离线 OCR 出题面（可手动改）→ 选课程 → 建 Harness 待整理任务 →
 * 立刻 `runHarnessRelaySyncNow()` 直投云端 / 局域网 Hub 的 MCP 队列。
 */
export function PhoneCapturePanel({ courses, onClose, onHarnessChanged, onToast }: PhoneCapturePanelProps) {
  const nativeReady = useMemo(() => canCaptureQuestionImage(), []);
  const developer = useDeveloperMode();
  const pickableCourses = useMemo(() => courses.filter((course) => !isVocabCourse(course)), [courses]);
  const [courseId, setCourseId] = useState<string>(() => pickableCourses[0]?.id ?? "");
  const [image, setImage] = useState<CapturedQuestionImage | null>(null);
  const [picking, setPicking] = useState<QuestionCaptureSource | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrText, setOcrText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Android 返回键 / 返回手势：先关拍题面板。
  useEffect(() => pushBackHandler(() => {
    onClose();
    return true;
  }), [onClose]);

  // Esc 关闭（桌面浏览器窄窗调试 / 外接键盘）。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !picking && !submitting) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, picking, submitting]);

  const handlePick = async (source: QuestionCaptureSource) => {
    if (picking || submitting) return;
    setError(null);
    setPicking(source);
    try {
      const shot = await captureQuestionImage(source);
      if (!shot) return;
      setImage(shot);
      setOcrText("");
      setOcrBusy(true);
      try {
        let text = "";
        try {
          text = (await api.ocrClipText(shot.path)).trim();
        } catch {
          text = "";
        }
        setOcrText(text);
      } finally {
        setOcrBusy(false);
      }
    } catch (err) {
      setError(errorDetail(err));
    } finally {
      setPicking(null);
    }
  };

  const handleSubmit = async () => {
    if (!image || submitting || ocrBusy) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.createHarnessTask({
        courseId: courseId || null,
        title: buildQuestionTaskTitle(new Date()),
        questionMd: buildQuestionMarkdown(ocrText),
        sourceDocId: null,
        sourcePage: null,
        capturePath: image.path || null,
        flashcardIds: [],
      });
      onHarnessChanged();
      let delivery: { ok: boolean; text: string };
      try {
        delivery = describeQuestionDelivery(await runHarnessRelaySyncNow(), developer);
      } catch (err) {
        delivery = describeQuestionDelivery({ ok: false, message: errorDetail(err) }, developer);
      }
      onToast(delivery.ok ? "success" : "info", delivery.text);
      onClose();
    } catch (err) {
      setError(`提交失败：${errorDetail(err)}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="拍题"
      data-testid="phone-capture-panel"
      className="fixed inset-0 z-50 flex flex-col bg-paper-100 pt-[env(safe-area-inset-top)]"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-ink-900/10 px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-ink-900">{captureTitle(developer)}</h2>
          <p className="text-meta text-ink-400">{captureSubtitle(developer)}</p>
        </div>
        <button
          type="button"
          data-testid="phone-capture-close"
          aria-label="关闭拍题"
          onClick={onClose}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-ink-900/10 bg-paper-50 text-ink-600"
        >
          <XIcon className="h-5 w-5" />
        </button>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            data-testid="phone-capture-camera"
            disabled={!nativeReady || Boolean(picking) || submitting}
            onClick={() => void handlePick("camera")}
            className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-ocean-600 px-3 text-sm font-semibold text-white shadow-lift transition active:scale-[0.98] disabled:opacity-50"
          >
            {picking === "camera" ? <LoaderIcon className="h-5 w-5 animate-spin" /> : <CameraIcon className="h-5 w-5" />}
            拍题
          </button>
          <button
            type="button"
            data-testid="phone-capture-gallery"
            disabled={!nativeReady || Boolean(picking) || submitting}
            onClick={() => void handlePick("gallery")}
            className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl border border-ink-900/15 bg-paper-50 px-3 text-sm font-semibold text-ink-800 transition active:scale-[0.98] disabled:opacity-50"
          >
            {picking === "gallery" ? <LoaderIcon className="h-5 w-5 animate-spin" /> : <SparkleIcon className="h-5 w-5" />}
            从相册选
          </button>
        </div>
        {!nativeReady && (
          <p data-testid="phone-capture-unavailable" className="rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2 text-meta text-ink-500">
            当前环境无法调起系统相机 / 相册；请在 Android APK 里使用拍题。
          </p>
        )}

        {image && (
          <section className="space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50 p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-semibold text-ink-700">题目截图</span>
              <span className="text-meta text-ink-400">
                {image.width > 0 && image.height > 0 ? `${image.width}×${image.height} · ` : ""}
                {image.fileName}
              </span>
            </div>
            <ClipImage
              key={image.fileName}
              src={clipMarkdownSrc(image.fileName)}
              alt="拍题截图"
              className="max-h-56 w-full rounded-xl object-contain"
            />
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-ink-700">
                题面文字（离线 OCR{ocrBusy ? " 识别中…" : "，可修改"}）
              </span>
              <textarea
                data-testid="phone-capture-text"
                value={ocrText}
                onChange={(event) => setOcrText(event.target.value)}
                rows={3}
                disabled={ocrBusy}
                placeholder={ocrBusy ? "正在识别题目文字…" : "识别不到文字时可以手动输入题目要点"}
                className="field min-h-[84px] w-full resize-y text-sm"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-ink-700">归属课程</span>
              <select
                data-testid="phone-capture-course"
                value={courseId}
                onChange={(event) => setCourseId(event.target.value)}
                className="field h-11 w-full text-sm"
              >
                {pickableCourses.length === 0 && <option value="">未分课程</option>}
                {pickableCourses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name}
                  </option>
                ))}
              </select>
            </label>
          </section>
        )}

        {error && (
          <p
            data-testid="phone-capture-error"
            role="alert"
            className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-700"
          >
            {error}
          </p>
        )}

        <p className="text-meta leading-relaxed text-ink-400">{captureFootnote(developer)}</p>
      </div>

      <footer className="shrink-0 border-t border-ink-900/10 bg-paper-50/95 px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3 backdrop-blur">
        <button
          type="button"
          data-testid="phone-capture-submit"
          disabled={!image || Boolean(picking) || ocrBusy || submitting}
          onClick={() => void handleSubmit()}
          className="btn-primary min-h-[52px] w-full justify-center text-sm font-bold disabled:opacity-50"
        >
          {submitting ? (
            <>
              <LoaderIcon className="h-5 w-5 animate-spin" />
              {captureSubmittingLabel(developer)}
            </>
          ) : (
            captureSubmitLabel(developer)
          )}
        </button>
      </footer>
    </div>
  );
}
