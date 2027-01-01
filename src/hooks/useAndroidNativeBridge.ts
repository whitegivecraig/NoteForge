import { useEffect, type Dispatch, type SetStateAction } from "react";
import { api, type Course, type DocumentItem } from "../lib/api";
import { errorMessage } from "../lib/format";
import { buildMistakeNoteDraft, normalizeMistakeReason } from "../lib/mistake";
import { isVocabCourse } from "../lib/vocab";
import { parseWebCapturePayload } from "../lib/webHub";
import { markOnboardingDone } from "../lib/onboarding";
import { runBackHandlers } from "../lib/backStack";
import type { WorkspaceTab } from "../components/TopBar";

export interface ReaderOpenRequest {
  docId: string;
  page?: number | null;
  tool?: "select" | "ink";
  nonce: number;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface UseAndroidNativeBridgeOptions {
  tauriRuntime: boolean;
  booting: boolean;
  bootError: string | null;
  courses: Course[];
  documents: DocumentItem[];
  selectedCourseId: string | null;
  webTargetCourseId: string | null;
  onboardingOpen: boolean;
  setOnboardingOpen: Dispatch<SetStateAction<boolean>>;
  /** v2.3.5：更新提醒弹窗是否打开（Android 返回键先关它，并记住版本已提醒）。 */
  updateNoticeOpen: boolean;
  closeUpdateNotice: () => void;
  toolsOpen: boolean;
  setToolsOpen: Dispatch<SetStateAction<boolean>>;
  harnessOpen: boolean;
  setHarnessOpen: Dispatch<SetStateAction<boolean>>;
  timetableOpen: boolean;
  setTimetableOpen: Dispatch<SetStateAction<boolean>>;
  sidebarOpen: boolean;
  setSidebarOpen: Dispatch<SetStateAction<boolean>>;
  sidebarOverlay: boolean;
  activeTab: WorkspaceTab;
  setActiveTab: Dispatch<SetStateAction<WorkspaceTab>>;
  setReaderRequest: Dispatch<SetStateAction<ReaderOpenRequest | null>>;
  setDocumentsRefreshKey: Dispatch<SetStateAction<number>>;
  handleReaderDataChanged: () => void;
  handleHarnessChanged: () => void;
  handleOpenHomeCourse: (courseId: string) => void;
  openHarness: (tab?: "queue") => void;
  /** v2.5 原生划词「问 AI」：把选区提问种子交给 AI 助教并切到 AI 页签。 */
  askAiWithPrompt?: (prompt: string) => void;
  showToast: (
    kind: "success" | "error" | "info",
    message: string,
    action?: ToastAction,
  ) => void;
}

/**
 * Registers all Android native Activity ↔ WebView bridges:
 * - NativeInkActivity: Harness page task, region clip/mistake note, switch to select reader, erased desktop annotations
 * - StudyWebActivity: web screenshot / page text / downloaded document capture
 * - Android hardware back button unwind chain
 */
export function useAndroidNativeBridge({
  tauriRuntime,
  booting,
  bootError,
  courses,
  documents,
  selectedCourseId,
  webTargetCourseId,
  onboardingOpen,
  setOnboardingOpen,
  updateNoticeOpen,
  closeUpdateNotice,
  toolsOpen,
  setToolsOpen,
  harnessOpen,
  setHarnessOpen,
  timetableOpen,
  setTimetableOpen,
  sidebarOpen,
  setSidebarOpen,
  sidebarOverlay,
  activeTab,
  setActiveTab,
  setReaderRequest,
  setDocumentsRefreshKey,
  handleReaderDataChanged,
  handleHarnessChanged,
  handleOpenHomeCourse,
  openHarness,
  askAiWithPrompt,
  showToast,
}: UseAndroidNativeBridgeOptions) {
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    const win = window as unknown as { __noteforgeNativeHarnessTask?: (raw: string) => void };
    win.__noteforgeNativeHarnessTask = (raw: string) => {
      void (async () => {
        try {
          const payload = JSON.parse(raw) as {
            title?: string;
            questionMd?: string;
            sourceDocId?: string | null;
            sourcePage?: number | null;
            capturePath?: string | null;
            targetWorker?: string | null;
          };
          await api.createHarnessTask({
            courseId: null,
            title: payload.title || "页面题目",
            questionMd: payload.questionMd || "",
            sourceDocId: payload.sourceDocId ?? null,
            sourcePage: payload.sourcePage ?? null,
            capturePath: payload.capturePath ?? null,
            flashcardIds: [],
            targetWorker: payload.targetWorker ?? null,
          });
          showToast("success", `已把第 ${payload.sourcePage ?? "?"} 页（含手写批注截图）交给 Harness`);
          handleHarnessChanged();
          openHarness("queue");
        } catch (error) {
          showToast("error", `发送失败：${errorMessage(error)}`);
        }
      })();
    };
    return () => {
      delete win.__noteforgeNativeHarnessTask;
    };
  }, [tauriRuntime, booting, bootError, handleHarnessChanged, openHarness, showToast]);

  // Native "clip region -> note / mistake" bridge (Android reader)
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    const win = window as unknown as { __noteforgeNativeClipNote?: (raw: string) => void };
    win.__noteforgeNativeClipNote = (raw: string) => {
      void (async () => {
        try {
          const payload = JSON.parse(raw) as {
            title?: string;
            sourceDocId?: string | null;
            sourcePage?: number | null;
            fileName?: string | null;
            capturePath?: string | null;
            asMistake?: boolean;
            mistakeReason?: string | null;
          };
          const asMistake = payload.asMistake === true;
          const capturePath = (payload.capturePath ?? "").trim() || null;
          const fileName =
            (payload.fileName ?? "").trim() ||
            (capturePath ? capturePath.replace(/\\/g, "/").split("/").pop() ?? "" : "");
          if (!fileName) throw new Error("缺少截图文件名");
          const title = (payload.title ?? "").trim() || "区域截图笔记";
          const sourcePage =
            typeof payload.sourcePage === "number" && payload.sourcePage > 0
              ? Math.floor(payload.sourcePage)
              : 1;
          const sourceDocId = (payload.sourceDocId ?? "").trim() || null;
          let doc: DocumentItem | undefined = sourceDocId
            ? documents.find((item) => item.id === sourceDocId)
            : undefined;
          if (sourceDocId && !doc) {
            try {
              const list = await api.listDocuments(null);
              doc = list.find((item) => item.id === sourceDocId);
            } catch {
              // The excerpt below is skipped when the source document cannot be resolved.
            }
          }
          let courseId: string | null = doc?.courseId ?? selectedCourseId;
          if (!courseId) {
            const courseList = courses.length > 0 ? courses : await api.listCourses();
            courseId = courseList[0]?.id ?? null;
          }
          if (!courseId) throw new Error("还没有课程，请先创建一门课程");
          let ocrBlock = "";
          let ocrExcerptText = "";
          if (capturePath) {
            try {
              const recognized = (await api.ocrClipText(capturePath)).trim();
              if (recognized) {
                ocrExcerptText = recognized;
                ocrBlock = `\n\n> 图内文字（OCR）：${recognized}`;
              }
            } catch {
              // Best-effort offline OCR; screenshot note still saves even if OCR fails.
            }
          }
          const markdown = `![${title}](noteforge-clip://${fileName})${ocrBlock}`;
          if (asMistake) {
            const reason = normalizeMistakeReason(payload.mistakeReason);
            const draft = buildMistakeNoteDraft({
              title,
              stemMd: markdown,
              reason,
              docLink: sourceDocId ? `[[doc:${sourceDocId}#${sourcePage}]]` : undefined,
              extraTags: ["手写截图"],
            });
            const note = await api.createNote({
              courseId,
              title: draft.title,
              contentMd: draft.contentMd,
              noteType: draft.noteType,
              tags: draft.tags,
              ...(sourceDocId && doc ? { documentId: sourceDocId } : {}),
            });
            await api.createFlashcard({
              courseId,
              noteId: note.id,
              frontMd: markdown,
              backMd: ocrExcerptText || "（待补充解析）",
              sourceType: "manual",
              tags: draft.tags,
            });
            handleReaderDataChanged();
            showToast(
              "success",
              `截图已收入错题本${reason ? `（错因：${reason}）` : ""}，并生成 FSRS 重刷闪卡`,
            );
            return;
          }
          await api.createNote({
            courseId,
            title,
            contentMd: markdown,
            noteType: "note",
            ...(sourceDocId && doc ? { documentId: sourceDocId } : {}),
          });
          if (sourceDocId && doc) {
            try {
              await api.createExcerpt({
                documentId: sourceDocId,
                pageNumber: sourcePage,
                excerptType: "image_crop",
                contentText: ocrExcerptText || title,
                imagePath: capturePath ?? fileName,
              });
            } catch {
              // Excerpt creation is best-effort; the screenshot note is already saved.
            }
          }
          handleReaderDataChanged();
          showToast("success", `已保存截图笔记「${title}」`);
        } catch (error) {
          showToast("error", `保存截图笔记失败：${errorMessage(error)}`);
        }
      })();
    };
    return () => {
      delete win.__noteforgeNativeClipNote;
    };
  }, [
    tauriRuntime,
    booting,
    bootError,
    documents,
    courses,
    selectedCourseId,
    handleReaderDataChanged,
    showToast,
  ]);

  // v2.5 原生划词（PDF 文字层在 Kotlin 侧选取）：高亮 / 摘录 / 收错题 / 问 AI → 单写入口（Rust 命令写库）。
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    const win = window as unknown as {
      __noteforgeNativeReaderAction?: (raw: string) => void;
      __pendingNativeReaderAction?: string;
    };
    const handleNativeReaderAction = (raw: string) => {
      void (async () => {
        try {
          const payload = JSON.parse(raw) as {
            action?: string;
            docId?: string | null;
            docTitle?: string | null;
            page?: number | null;
            text?: string | null;
            reason?: string | null;
            color?: string | null;
            rects?: Array<{ x: number; y: number; w: number; h: number }>;
          };
          const action = (payload.action ?? "").trim();
          const text = (payload.text ?? "").trim();
          const docId = (payload.docId ?? "").trim();
          const page =
            typeof payload.page === "number" && payload.page > 0 ? Math.floor(payload.page) : 1;
          if (!text) throw new Error("缺少选中文字");
          let doc: DocumentItem | undefined = docId
            ? documents.find((item) => item.id === docId)
            : undefined;
          if (docId && !doc) {
            try {
              const list = await api.listDocuments(null);
              doc = list.find((item) => item.id === docId);
            } catch {
              // 文档列表取不到时仍允许高亮/摘录写入（只要 docId 存在）。
            }
          }
          if (action === "highlight") {
            if (!docId) throw new Error("当前文档未关联书库");
            const rects = Array.isArray(payload.rects) ? payload.rects : [];
            await api.createAnnotation({
              documentId: docId,
              pageNumber: page,
              annoType: "highlight",
              color: (payload.color ?? "").trim() || "#f59e0b",
              geometryJson: JSON.stringify({ rects, text }),
              comment: text.slice(0, 120),
            });
            handleReaderDataChanged();
            showToast("success", "已添加高亮批注");
            return;
          }
          if (action === "excerpt") {
            if (!docId) throw new Error("当前文档未关联书库");
            await api.createExcerpt({
              documentId: docId,
              pageNumber: page,
              excerptType: "text",
              contentText: text,
            });
            handleReaderDataChanged();
            showToast("success", "已保存摘录");
            return;
          }
          if (action === "mistake") {
            const courseId = doc?.courseId ?? selectedCourseId;
            if (!courseId) throw new Error("还没有课程，请先创建一门课程");
            const reason = normalizeMistakeReason(payload.reason);
            const draft = buildMistakeNoteDraft({
              stemMd: text,
              docLink: docId ? `doc:${docId}#${page}` : undefined,
              reason,
            });
            await api.createNote({
              courseId,
              title: draft.title,
              contentMd: draft.contentMd,
              noteType: draft.noteType,
              tags: draft.tags,
              ...(docId && doc ? { documentId: docId } : {}),
            });
            handleReaderDataChanged();
            showToast("success", `已收入错题本${reason ? `（错因：${reason}）` : ""}`);
            return;
          }
          if (action === "askAi") {
            const title = (payload.docTitle ?? "").trim() || doc?.title || "文档";
            askAiWithPrompt?.(
              `我在阅读《${title}》第 ${page} 页时选中了下面这段内容，请结合上下文帮我讲解：\n「${text}」`,
            );
            return;
          }
        } catch (error) {
          showToast("error", `划词保存失败：${errorMessage(error)}`);
        }
      })();
    };
    win.__noteforgeNativeReaderAction = handleNativeReaderAction;
    if (win.__pendingNativeReaderAction) {
      const pending = win.__pendingNativeReaderAction;
      delete win.__pendingNativeReaderAction;
      handleNativeReaderAction(pending);
    }
    return () => {
      if (win.__noteforgeNativeReaderAction === handleNativeReaderAction) {
        delete win.__noteforgeNativeReaderAction;
      }
    };
  }, [
    tauriRuntime,
    booting,
    bootError,
    documents,
    selectedCourseId,
    handleReaderDataChanged,
    showToast,
    askAiWithPrompt,
  ]);

  // Android 原生手写页左侧「划词」回传
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    const win = window as unknown as {
      __noteforgeNativeOpenSelect?: (raw: string) => void;
      __pendingNativeOpenSelect?: string;
    };
    const handleNativeOpenSelect = (raw: string) => {
      try {
        const payload = JSON.parse(raw) as { docId?: string; page?: number };
        const docId = (payload.docId ?? "").trim();
        if (!docId) return;
        const page =
          typeof payload.page === "number" && payload.page > 0 ? Math.floor(payload.page) : 1;
        // 与状态更新并行预热阅读器懒加载 chunk：即便本次没走过「书架 → 原生手写」的预载
        // 路径（例如冷启动回放待派发请求），DocumentReader 也能尽快命中已加载模块。
        void import("../components/DocumentReader").catch(() => {
          // 预热失败不影响正常打开，Suspense 中的 lazy 加载会自行重试。
        });
        setActiveTab("documents");
        setReaderRequest((prev) => ({
          docId,
          page,
          tool: "select",
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      } catch {
        // 忽略格式错误的原生回调
      } finally {
        // 通知 Android 侧本次「划词」回传已消费，停止延迟重试派发（未注册 ack 的旧壳/测试可安全跳过）。
        try {
          (
            window as unknown as { NoteForgeNative?: { ackSelectReader?: () => void } }
          ).NoteForgeNative?.ackSelectReader?.();
        } catch {
          // 忽略原生确认失败，不影响本次打开
        }
      }
    };
    win.__noteforgeNativeOpenSelect = handleNativeOpenSelect;
    if (win.__pendingNativeOpenSelect) {
      const pending = win.__pendingNativeOpenSelect;
      delete win.__pendingNativeOpenSelect;
      handleNativeOpenSelect(pending);
    }
    return () => {
      if (win.__noteforgeNativeOpenSelect === handleNativeOpenSelect) {
        delete win.__noteforgeNativeOpenSelect;
      }
    };
  }, [tauriRuntime, booting, bootError, setActiveTab, setReaderRequest]);

  // 单写入口：Android 原生手写页擦除同步过来的桌面批注后，通过 Rust delete_annotation 统一写库。
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    const win = window as unknown as {
      __noteforgeNativeDeleteAnnotations?: (raw: string) => void;
      __pendingNativeDeleteAnnotations?: string;
    };
    const handleNativeDeleteAnnotations = (raw: string) => {
      void (async () => {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (!Array.isArray(parsed)) return;
          const ids = parsed
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map((item) => item.trim());
          if (ids.length === 0) return;
          for (const id of ids) {
            try {
              await api.deleteAnnotation(id);
            } catch {
              // 单条可能已被对端删除，继续清理其余条目
            }
          }
          setDocumentsRefreshKey((k) => k + 1);
        } catch {
          // 忽略格式错误的原生回调
        }
      })();
    };
    win.__noteforgeNativeDeleteAnnotations = handleNativeDeleteAnnotations;
    if (win.__pendingNativeDeleteAnnotations) {
      const pending = win.__pendingNativeDeleteAnnotations;
      delete win.__pendingNativeDeleteAnnotations;
      handleNativeDeleteAnnotations(pending);
    }
    return () => {
      if (win.__noteforgeNativeDeleteAnnotations === handleNativeDeleteAnnotations) {
        delete win.__noteforgeNativeDeleteAnnotations;
      }
    };
  }, [tauriRuntime, booting, bootError, setDocumentsRefreshKey]);

  // 学习 Web：Android StudyWebActivity 的截屏 / 抓取 / 下载结果回传。
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    const win = window as unknown as {
      __noteforgeNativeWebCapture?: (raw: string) => void;
      __pendingNativeWebCapture?: string;
    };
    const handleNativeWebCapture = (raw: string) => {
      void (async () => {
        const payload = parseWebCapturePayload(raw);
        if (!payload) {
          showToast("error", "学习 Web 回传数据格式无效");
          return;
        }
        try {
          const list = courses.length > 0 ? courses : await api.listCourses();
          const explicit = payload.courseId
            ? list.find((course) => course.id === payload.courseId)
            : undefined;
          const byName = payload.courseName
            ? list.find((course) => course.name.trim() === payload.courseName!.trim())
            : undefined;
          const target = webTargetCourseId
            ? list.find((course) => course.id === webTargetCourseId)
            : undefined;
          const course =
            explicit ??
            byName ??
            target ??
            list.find((item) => !item.deletedAt && !isVocabCourse(item)) ??
            list.find((item) => !item.deletedAt) ??
            null;
          if (!course) {
            showToast("error", "还没有课程，请先创建一门课程再导入");
            return;
          }

          if (payload.kind === "screenshot") {
            const fileName =
              payload.fileName ||
              (payload.imagePath
                ? payload.imagePath.replace(/\\/g, "/").split("/").pop() ?? ""
                : "");
            if (!fileName) throw new Error("缺少截图文件名");
            let ocrText = "";
            if (payload.imagePath) {
              try {
                ocrText = (await api.ocrClipText(payload.imagePath)).trim();
              } catch {
                ocrText = "";
              }
            }
            const baseTitle =
              payload.note?.trim() ||
              payload.pageTitle?.trim() ||
              `${course.name} · 网课截图`;
            const title = baseTitle.length > 40 ? `${baseTitle.slice(0, 40)}…` : baseTitle;
            const imageMd = `![${title}](noteforge-clip://${fileName})`;
            const ocrBlock = ocrText
              ? `> 图内文字（OCR）：${ocrText.length > 1200 ? `${ocrText.slice(0, 1200)}…` : ocrText}`
              : "";
            const stemMd = `${imageMd}${ocrBlock ? `\n\n${ocrBlock}` : ""}${
              payload.pageUrl ? `\n\n来源：${payload.pageUrl}` : ""
            }`;
            const action = payload.action ?? "note";
            if (action === "harness") {
              await api.createHarnessTask({
                courseId: course.id,
                title,
                questionMd:
                  payload.note?.trim() ||
                  `来自学习 Web 的网课截图：${payload.pageUrl || title}`,
                capturePath: payload.imagePath ?? null,
                flashcardIds: [],
              });
              handleHarnessChanged();
              showToast("success", `已把网课截图交给 Harness 解题（${course.name}）`, {
                label: "查看队列",
                onClick: () => openHarness("queue"),
              });
              return;
            }
            if (action === "mistake") {
              const reason = normalizeMistakeReason(payload.reason);
              const draft = buildMistakeNoteDraft({ title, stemMd, reason });
              const note = await api.createNote({
                courseId: course.id,
                title: draft.title,
                contentMd: draft.contentMd,
                noteType: draft.noteType,
                tags: draft.tags,
              });
              await api.createFlashcard({
                courseId: course.id,
                noteId: note.id,
                frontMd: stemMd,
                backMd: ocrText || "（待补充解析）",
                sourceType: "manual",
                tags: draft.tags,
              });
              handleReaderDataChanged();
              showToast(
                "success",
                `网课截图已收入「${course.name}」错题本${reason ? `（错因：${reason}）` : ""}，并生成重刷闪卡`,
                { label: "去查看", onClick: () => handleOpenHomeCourse(course.id) },
              );
              return;
            }
            await api.createNote({
              courseId: course.id,
              title,
              contentMd: stemMd,
              noteType: "note",
              tags: ["学习Web"],
            });
            handleReaderDataChanged();
            showToast("success", `网课截图已存为「${course.name}」课程笔记`, {
              label: "去查看",
              onClick: () => handleOpenHomeCourse(course.id),
            });
            return;
          }

          if (payload.kind === "text") {
            const rawTitle = payload.pageTitle?.trim() || "网页正文";
            const title = rawTitle.length > 40 ? `${rawTitle.slice(0, 40)}…` : rawTitle;
            const sourceLine = payload.pageUrl ? `> 来源：${payload.pageUrl}\n\n` : "";
            const contentMd = `# ${rawTitle}\n\n${sourceLine}${payload.text ?? ""}`;
            await api.createNote({
              courseId: course.id,
              title,
              contentMd,
              noteType: "note",
              tags: ["学习Web", "网页抓取"],
            });
            handleReaderDataChanged();
            showToast("success", `已把网页正文存为「${course.name}」课程笔记`, {
              label: "去查看",
              onClick: () => handleOpenHomeCourse(course.id),
            });
            return;
          }

          const localPath = payload.localPath ?? "";
          const rawName =
            payload.fileName ||
            localPath.replace(/\\/g, "/").split("/").pop() ||
            "网盘文件";
          const ext = rawName.split(".").pop()?.toLowerCase() ?? "";
          const fileType =
            ext === "pdf"
              ? "pdf"
              : ext === "epub"
                ? "epub"
                : ext === "md" || ext === "markdown"
                  ? "markdown"
                  : ext === "txt"
                    ? "txt"
                    : "other";
          const title = rawName.replace(/\.[^.]+$/, "") || rawName;
          await api.importDocumentPath({
            courseId: course.id,
            title,
            filePath: localPath,
            fileType,
          });
          handleReaderDataChanged();
          showToast("success", `已把下载文件「${title}」导入「${course.name}」书架`, {
            label: "去书架",
            onClick: () => handleOpenHomeCourse(course.id),
          });
        } catch (error) {
          showToast("error", `学习 Web 导入失败：${errorMessage(error)}`);
        }
      })();
    };
    win.__noteforgeNativeWebCapture = handleNativeWebCapture;
    if (win.__pendingNativeWebCapture) {
      const pending = win.__pendingNativeWebCapture;
      delete win.__pendingNativeWebCapture;
      handleNativeWebCapture(pending);
    }
    return () => {
      if (win.__noteforgeNativeWebCapture === handleNativeWebCapture) {
        delete win.__noteforgeNativeWebCapture;
      }
    };
  }, [
    tauriRuntime,
    booting,
    bootError,
    courses,
    webTargetCourseId,
    handleReaderDataChanged,
    handleHarnessChanged,
    handleOpenHomeCourse,
    openHarness,
    showToast,
  ]);

  // Android hardware back button bridge
  useEffect(() => {
    const win = window as unknown as { __noteforgeHandleBack?: () => boolean };
    win.__noteforgeHandleBack = () => {
      if (onboardingOpen) {
        markOnboardingDone();
        setOnboardingOpen(false);
        return true;
      }
      if (updateNoticeOpen) {
        closeUpdateNotice();
        return true;
      }
      if (toolsOpen) {
        setToolsOpen(false);
        return true;
      }
      if (harnessOpen) {
        setHarnessOpen(false);
        return true;
      }
      if (timetableOpen) {
        setTimetableOpen(false);
        return true;
      }
      if (runBackHandlers()) return true;
      if (sidebarOpen && sidebarOverlay) {
        setSidebarOpen(false);
        return true;
      }
      if (activeTab !== "notes") {
        setActiveTab("notes");
        return true;
      }
      return false;
    };
    return () => {
      delete win.__noteforgeHandleBack;
    };
  }, [
    onboardingOpen,
    setOnboardingOpen,
    updateNoticeOpen,
    closeUpdateNotice,
    toolsOpen,
    setToolsOpen,
    harnessOpen,
    setHarnessOpen,
    timetableOpen,
    setTimetableOpen,
    sidebarOpen,
    setSidebarOpen,
    sidebarOverlay,
    activeTab,
    setActiveTab,
  ]);
}
