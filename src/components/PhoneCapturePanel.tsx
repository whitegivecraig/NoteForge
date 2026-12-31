import { useEffect, useMemo, useRef, useState } from "react";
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
  cropQuestionImage,
  defaultQuestionCropRect,
  describeQuestionDelivery,
  type CapturedQuestionImage,
  type QuestionCaptureSource,
  type QuestionCropRect,
} from "../lib/phoneCapture";
import { ClipImage, clipMarkdownSrc } from "./ClipImage";
import { QuestionCropStage } from "./QuestionCropStage";
import { CameraIcon, LoaderIcon, SparkleIcon, XIcon } from "./Icons";

export interface PhoneCapturePanelProps {
  courses: Course[];
  onClose: () => void;
  onHarnessChanged: () => void;
  onToast: (kind: "success" | "error" | "info", text: string) => void;
}

/**
 * v2.3.0 手机版底部 Tab「拍题」打开的全屏面板，v2.5.0 产品减法重构：
 * 拍照 / 相册选图 → 极速框选裁剪（可「原图跳过」）→ 选课程 → 建 Harness 待整理任务 →
 * 立刻 `runHarnessRelaySyncNow()` 直投云端 / 局域网 Hub 的 MCP 队列。
 * - 离线 OCR 退到后台：不再阻塞提交，识别完成后异步回填题面文字（仅 pending 任务）；
 * - 默认学习模式只展示裁剪后预览 + 归属课程，不展示尺寸 / 文件名 / OCR 文本框（Developer 模式保留）。
 */
export function PhoneCapturePanel({ courses, onClose, onHarnessChanged, onToast }: PhoneCapturePanelProps) {
  const nativeReady = useMemo(() => canCaptureQuestionImage(), []);
  const developer = useDeveloperMode();
  const pickableCourses = useMemo(() => courses.filter((course) => !isVocabCourse(course)), [courses]);
  const [courseId, setCourseId] = useState<string>(() => pickableCourses[0]?.id ?? "");
  const [image, setImage] = useState<CapturedQuestionImage | null>(null);
  const [cropSource, setCropSource] = useState<CapturedQuestionImage | null>(null);
  const [cropRect, setCropRect] = useState<QuestionCropRect>(() => defaultQuestionCropRect());
  const [cropping, setCropping] = useState(false);
  const [picking, setPicking] = useState<QuestionCaptureSource | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrText, setOcrText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 后台 OCR + 题面回填（不阻塞提交，OCR 完成后把题面文字补进刚建好的任务）
  const ocrSeqRef = useRef(0);
  const ocrRunningRef = useRef(false);
  const ocrTextRef = useRef("");
  const submittedTaskRef = useRef<{ id: string; usedText: boolean } | null>(null);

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

  const backfillIfReady = async () => {
    const pending = submittedTaskRef.current;
    const text = ocrTextRef.current.trim();
    if (!pending || pending.usedText || ocrRunningRef.current || !text) return;
    submittedTaskRef.current = null;
    try {
      await api.updateHarnessTaskQuestion(pending.id, buildQuestionMarkdown(text));
      onHarnessChanged();
    } catch {
      /* 回填失败不影响已入队的任务：题面保留提交时的兜底文案 */
    }
  };

  const beginOcr = (shot: CapturedQuestionImage) => {
    const seq = ++ocrSeqRef.current;
    ocrRunningRef.current = true;
    ocrTextRef.current = "";
    setOcrBusy(true);
    setOcrText("");
    void (async () => {
      let text = "";
      try {
        text = (await api.ocrClipText(shot.path)).trim();
      } catch {
        text = "";
      }
      if (seq !== ocrSeqRef.current) return;
      ocrRunningRef.current = false;
      ocrTextRef.current = text;
      setOcrText(text);
      setOcrBusy(false);
      await backfillIfReady();
    })();
  };

  const handlePick = async (source: QuestionCaptureSource) => {
    if (picking || submitting || cropping) return;
    setError(null);
    setPicking(source);
    try {
      const shot = await captureQuestionImage(source);
      if (!shot) return;
      // 新拍一张：作废上一张还在跑的 OCR，回到裁剪步骤。
      ocrSeqRef.current += 1;
      ocrRunningRef.current = false;
      ocrTextRef.current = "";
      submittedTaskRef.current = null;
      setOcrBusy(false);
      setOcrText("");
      setImage(null);
      setCropping(false);
      setCropRect(defaultQuestionCropRect());
      setCropSource(shot);
    } catch (err) {
      setError(errorDetail(err));
    } finally {
      setPicking(null);
    }
  };

  const handleConfirmCrop = async () => {
    if (!cropSource || cropping) return;
    setError(null);
    setCropping(true);
    try {
      const cropped = await cropQuestionImage(cropSource.fileName, cropRect);
      setCropSource(null);
      setImage(cropped);
      beginOcr(cropped);
    } catch (err) {
      setError(`裁剪失败：${errorDetail(err)}`);
    } finally {
      setCropping(false);
    }
  };

  const handleSkipCrop = () => {
    if (!cropSource || cropping) return;
    const shot = cropSource;
    setCropSource(null);
    setImage(shot);
    beginOcr(shot);
  };

  const handleSubmit = async () => {
    if (!image || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const ocrRunningAtSubmit = ocrRunningRef.current;
      const textAtSubmit = (ocrText.trim() || ocrTextRef.current.trim()).trim();
      const task = await api.createHarnessTask({
        courseId: courseId || null,
        title: buildQuestionTaskTitle(new Date()),
        questionMd: buildQuestionMarkdown(textAtSubmit),
        sourceDocId: null,
        sourcePage: null,
        capturePath: image.path || null,
        flashcardIds: [],
      });
      // 提交时离线 OCR 还没跑完：先记住任务 id，OCR 完成后异步回填题面文字。
      if (ocrRunningAtSubmit && !textAtSubmit) {
        submittedTaskRef.current = { id: task.id, usedText: false };
        void backfillIfReady();
      } else {
        submittedTaskRef.current = null;
      }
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

  const pickDisabled = !nativeReady || Boolean(picking) || submitting || Boolean(cropSource) || cropping;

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
            disabled={pickDisabled}
            onClick={() => void handlePick("camera")}
            className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-ocean-600 px-3 text-sm font-semibold text-white shadow-lift transition active:scale-[0.98] disabled:opacity-50"
          >
            {picking === "camera" ? <LoaderIcon className="h-5 w-5 animate-spin" /> : <CameraIcon className="h-5 w-5" />}
            拍题
          </button>
          <button
            type="button"
            data-testid="phone-capture-gallery"
            disabled={pickDisabled}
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

        {cropSource && (
          <section
            data-testid="phone-capture-crop"
            className="space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50 p-3"
          >
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-ink-700">拖动边角，只保留题目</p>
              <p className="break-all text-meta text-ink-400">
                {developer
                  ? `${cropSource.width > 0 && cropSource.height > 0 ? `${cropSource.width}×${cropSource.height} · ` : ""}${cropSource.fileName}（单指拖四角 / 四边裁剪，原图跳过则整张直传）`
                  : "状态栏、倒计时、悬浮按钮拖出裁剪框即可切掉"}
              </p>
            </div>
            <QuestionCropStage fileName={cropSource.fileName} rect={cropRect} onChange={setCropRect} />
            <div className="grid grid-cols-[1fr_1.4fr] gap-2">
              <button
                type="button"
                data-testid="phone-capture-crop-skip"
                disabled={cropping}
                onClick={handleSkipCrop}
                className="min-h-[44px] rounded-xl border border-ink-900/15 bg-paper-50 px-3 text-sm font-semibold text-ink-700 transition active:scale-[0.98] disabled:opacity-50"
              >
                原图跳过
              </button>
              <button
                type="button"
                data-testid="phone-capture-crop-confirm"
                disabled={cropping}
                onClick={() => void handleConfirmCrop()}
                className="btn-primary min-h-[44px] justify-center text-sm font-bold disabled:opacity-50"
              >
                {cropping ? (
                  <>
                    <LoaderIcon className="h-4 w-4 animate-spin" />
                    裁剪中…
                  </>
                ) : (
                  "确认裁剪"
                )}
              </button>
            </div>
          </section>
        )}

        {image && (
          <section className="space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50 p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-semibold text-ink-700">题目截图</span>
              {developer && (
                <span className="break-all text-right text-meta text-ink-400">
                  {image.width > 0 && image.height > 0 ? `${image.width}×${image.height} · ` : ""}
                  {image.fileName}
                </span>
              )}
            </div>
            <ClipImage
              key={image.fileName}
              src={clipMarkdownSrc(image.fileName)}
              alt="拍题截图"
              className="max-h-56 w-full rounded-xl object-contain"
            />
            {developer ? (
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
            ) : (
              <p
                data-testid="phone-capture-auto-hint"
                className="rounded-xl bg-paper-100 px-3 py-2 text-meta leading-relaxed text-ink-500"
              >
                {ocrBusy
                  ? "原图直传视觉模型解析，无需手动改字（后台正在识别题目文字，完成后自动补上，可直接发送）"
                  : "原图直传视觉模型解析，无需手动改字"}
              </p>
            )}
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
          disabled={!image || Boolean(picking) || Boolean(cropSource) || cropping || submitting}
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
