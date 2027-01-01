import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { Course } from "../lib/api";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { MISTAKE_REASONS, buildMistakeNoteDraft, normalizeMistakeReason } from "../lib/mistake";
import { extractReadableMarkdownFromHtml } from "../lib/webClipper";
import { learningLanguageProfile } from "../lib/learningLanguage";
import { useLearningLanguage } from "../lib/useLearningLanguage";
import {
  WEB_CATEGORY_META,
  deleteWebBookmark,
  filterWebBookmarks,
  loadWebBookmarks,
  normalizeWebUrl,
  resetDefaultBookmarks,
  saveWebBookmarks,
  upsertWebBookmark,
  webHostname,
  type WebSiteBookmark,
  type WebSiteCategory,
} from "../lib/webHub";
import { USER_STATE_CHANGED_EVENT } from "../lib/userStateBus";
import {
  ArrowUpRightIcon,
  CameraIcon,
  CheckIcon,
  LoaderIcon,
  MonitorIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SparkleIcon,
  TrashIcon,
  XIcon,
} from "./Icons";

export interface WebHubPanelProps {
  /** 真实课程（已排除内部单词本）。 */
  courses: Course[];
  /** 导入目标课程（截图 / 下载 / 抓取默认归属）。 */
  targetCourseId: string | null;
  onTargetCourseChange: (courseId: string | null) => void;
  /** 打开原生学习浏览器（桌面端独立窗口 / Android StudyWebActivity / 浏览器新标签页）。 */
  onOpenWeb: (
    url: string,
    title: string,
    courseId: string | null,
    courseName: string,
  ) => void | Promise<void>;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
  /** 截图导入创建笔记 / 闪卡后刷新 App 计数与列表。 */
  onDataChanged?: () => void;
  onHarnessChanged?: () => void;
  /** URL 剪藏后「送入英文精读」：写入阅读器文章列表并切换到精读页面。 */
  onSendToReading?: (title: string, content: string, sourceUrl: string) => void | Promise<void>;
}

type ClipMode = "note" | "mistake" | "harness";

interface ClipDraft {
  dataUrl: string;
  width: number;
  height: number;
  name: string;
}

export function WebHubPanel({
  courses,
  targetCourseId,
  onTargetCourseChange,
  onOpenWeb,
  onToast,
  onDataChanged,
  onHarnessChanged,
  onSendToReading,
}: WebHubPanelProps) {
  const learningLanguage = useLearningLanguage();
  const langProfile = learningLanguageProfile(learningLanguage);
  const [bookmarks, setBookmarks] = useState<WebSiteBookmark[]>(() => loadWebBookmarks());

  useEffect(() => {
    const onUserStateChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ ids?: string[] }>).detail;
      const ids = detail?.ids;
      if (!Array.isArray(ids) || !ids.includes("web-hub")) return;
      setBookmarks(loadWebBookmarks());
    };
    window.addEventListener(USER_STATE_CHANGED_EVENT, onUserStateChanged);
    return () => window.removeEventListener(USER_STATE_CHANGED_EVENT, onUserStateChanged);
  }, []);
  const [category, setCategory] = useState<WebSiteCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [urlInput, setUrlInput] = useState("");

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formUrl, setFormUrl] = useState("");
  const [formCategory, setFormCategory] = useState<WebSiteCategory>("custom");
  const [formDescription, setFormDescription] = useState("");
  const [formCourseId, setFormCourseId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [clip, setClip] = useState<ClipDraft | null>(null);
  const [clipMode, setClipMode] = useState<ClipMode>("note");
  const [clipReason, setClipReason] = useState<string>(MISTAKE_REASONS[0]);
  const [clipNote, setClipNote] = useState("");
  const [clipBusy, setClipBusy] = useState(false);
  const [clipStatus, setClipStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // v1.3 Batch 4：URL 一键剪藏（抓取网页 → 清洗 Markdown → 存笔记 / 送入英文精读）
  const [clipUrl, setClipUrl] = useState("");
  const [clipUrlBusy, setClipUrlBusy] = useState(false);
  const [clipUrlError, setClipUrlError] = useState<string | null>(null);
  const [clippedPage, setClippedPage] = useState<{
    title: string;
    markdown: string;
    isMostlyEnglish: boolean;
    sourceUrl: string;
  } | null>(null);

  const targetCourse =
    courses.find((course) => course.id === targetCourseId) ?? courses[0] ?? null;

  const filteredBookmarks = useMemo(
    () => filterWebBookmarks(bookmarks, category, query),
    [bookmarks, category, query],
  );

  const persist = useCallback((next: WebSiteBookmark[]) => {
    setBookmarks(saveWebBookmarks(next));
  }, []);

  const openInSystemBrowser = useCallback(
    async (rawUrl: string) => {
      const normalized = normalizeWebUrl(rawUrl);
      if (!normalized) {
        onToast?.("error", "请输入有效的 http / https 网址");
        return;
      }
      const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
      if (inTauri) {
        try {
          await api.openExternalUrl(normalized);
          return;
        } catch {
          // 回退到浏览器新标签页
        }
      }
      try {
        window.open(normalized, "_blank", "noopener,noreferrer");
      } catch {
        onToast?.("error", "无法打开系统浏览器");
      }
    },
    [onToast],
  );

  const handleOpenWeb = useCallback(
    (rawUrl: string, title?: string, bookmark?: WebSiteBookmark) => {
      const normalized = normalizeWebUrl(rawUrl);
      if (!normalized) {
        onToast?.("error", "请输入有效的 http / https 网址");
        return;
      }
      if (bookmark?.openExternal) {
        void openInSystemBrowser(normalized);
        return;
      }
      const courseId = bookmark?.defaultCourseId || targetCourseId || null;
      const courseName = courses.find((course) => course.id === courseId)?.name ?? "";
      void onOpenWeb(normalized, title?.trim() || webHostname(normalized), courseId, courseName);
    },
    [courses, onOpenWeb, onToast, openInSystemBrowser, targetCourseId],
  );

  const handleFetchWebClip = async () => {
    const normalized = normalizeWebUrl(clipUrl);
    if (!normalized) {
      setClipUrlError("请输入有效的 http / https 网址");
      return;
    }
    if (clipUrlBusy) return;
    setClipUrlBusy(true);
    setClipUrlError(null);
    try {
      const html = await api.fetchTimetableUrl(normalized);
      const extracted = extractReadableMarkdownFromHtml(html, normalized, learningLanguage);
      setClippedPage({ ...extracted, sourceUrl: normalized });
    } catch (error) {
      setClipUrlError(errorMessage(error));
    } finally {
      setClipUrlBusy(false);
    }
  };

  const handleClippedSaveNote = async () => {
    if (!clippedPage) return;
    const course = targetCourse;
    if (!course) {
      setClipUrlError("还没有课程，请先创建一门课程");
      return;
    }
    setClipUrlError(null);
    try {
      await api.createNote({
        courseId: course.id,
        title: clippedPage.title,
        contentMd: clippedPage.markdown,
        noteType: "note",
        tags: ["网页剪藏"],
      });
      onToast?.("success", `已剪藏为「${course.name}」课程笔记`);
      onDataChanged?.();
    } catch (error) {
      setClipUrlError(errorMessage(error));
    }
  };

  const handleClippedSendReading = () => {
    if (!clippedPage) return;
    if (!onSendToReading) {
      onToast?.("error", "当前环境暂不支持送入英文精读");
      return;
    }
    void onSendToReading(clippedPage.title, clippedPage.markdown, clippedPage.sourceUrl);
  };

  const openAddForm = () => {
    setEditingId(null);
    setFormName("");
    setFormUrl("");
    setFormCategory(category === "all" ? "custom" : category);
    setFormDescription("");
    setFormCourseId(targetCourseId ?? "");
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (bookmark: WebSiteBookmark) => {
    setEditingId(bookmark.id);
    setFormName(bookmark.name);
    setFormUrl(bookmark.url);
    setFormCategory(bookmark.category);
    setFormDescription(bookmark.description ?? "");
    setFormCourseId(bookmark.defaultCourseId ?? "");
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveBookmark = (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeWebUrl(formUrl);
    if (!normalized) {
      setFormError("请输入有效的 http / https 网址（例如 https://www.icourse163.org/）");
      return;
    }
    const next = upsertWebBookmark(bookmarks, {
      id: editingId ?? undefined,
      name: formName.trim() || webHostname(normalized),
      url: normalized,
      category: formCategory,
      description: formDescription,
      defaultCourseId: formCourseId || null,
    });
    persist(next);
    setFormOpen(false);
    setEditingId(null);
    onToast?.("success", editingId ? "已更新学习站点" : "已添加自定义学习站点");
  };

  const handleDeleteBookmark = (bookmark: WebSiteBookmark) => {
    persist(deleteWebBookmark(bookmarks, bookmark.id));
    onToast?.(
      "success",
      bookmark.builtIn ? `已隐藏「${bookmark.name}」，可随时恢复默认书签` : `已删除「${bookmark.name}」`,
    );
  };

  const handleResetDefaults = () => {
    const defaults = resetDefaultBookmarks();
    setBookmarks(defaults);
    setCategory("all");
    setQuery("");
    onToast?.("success", "已恢复默认学习书签");
  };

  const loadClipFile = useCallback(
    (file: File) => {
      if (!file.type.startsWith("image/")) {
        onToast?.("error", "请粘贴或选择图片截图");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || "");
        const image = new Image();
        image.onload = () => {
          const sourceW = image.width || 1;
          const sourceH = image.height || 1;
          const maxSide = 2400;
          const scale = Math.min(1, maxSide / Math.max(sourceW, sourceH));
          const width = Math.max(1, Math.round(sourceW * scale));
          const height = Math.max(1, Math.round(sourceH * scale));
          try {
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext("2d");
            if (ctx) ctx.drawImage(image, 0, 0, width, height);
            const pngUrl = canvas.toDataURL("image/png");
            setClip({
              dataUrl: pngUrl.startsWith("data:image/png") ? pngUrl : dataUrl,
              width,
              height,
              name: file.name || `web-clip-${Date.now()}.png`,
            });
          } catch {
            setClip({
              dataUrl,
              width: sourceW,
              height: sourceH,
              name: file.name || `web-clip-${Date.now()}.png`,
            });
          }
          setClipStatus(null);
        };
        image.onerror = () => onToast?.("error", "无法读取这张截图");
        image.src = dataUrl;
      };
      reader.onerror = () => onToast?.("error", "读取截图失败");
      reader.readAsDataURL(file);
    },
    [onToast],
  );

  // 支持在面板任意非输入区域 Ctrl+V 直接粘贴系统截图（Win+Shift+S / 截图工具）。
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) {
        return;
      }
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            loadClipFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [loadClipFile]);

  const handleClipImport = async () => {
    if (!clip || clipBusy) return;
    const course = targetCourse;
    if (!course) {
      onToast?.("error", "还没有课程，请先创建一门课程");
      return;
    }
    setClipBusy(true);
    setClipStatus(null);
    try {
      const base64 = clip.dataUrl.includes(",") ? clip.dataUrl.split(",")[1] : clip.dataUrl;
      const saved = await api.saveHarnessCapture({
        documentId: "",
        pngBase64: base64,
        width: clip.width,
        height: clip.height,
      });
      let ocrText = "";
      try {
        ocrText = (await api.ocrClipText(saved.imagePath)).trim();
      } catch {
        ocrText = "";
      }
      const titleBase = clipNote.trim() || `${course.name} · 网课截图`;
      const title = titleBase.length > 40 ? `${titleBase.slice(0, 40)}…` : titleBase;
      const imageMd = `![${title}](noteforge-clip://${saved.fileName})`;
      const ocrBlock = ocrText
        ? `> 图内文字（OCR）：${ocrText.length > 1200 ? `${ocrText.slice(0, 1200)}…` : ocrText}`
        : "";
      const stemMd = ocrBlock ? `${imageMd}\n\n${ocrBlock}` : imageMd;

      if (clipMode === "harness") {
        await api.createHarnessTask({
          courseId: course.id,
          title,
          questionMd: clipNote.trim() || `来自学习 Web 的网课截图：${titleBase}`,
          capturePath: saved.imagePath,
          flashcardIds: [],
        });
        setClipStatus(`已交给 Harness 解题（目标课程：${course.name}）`);
        onToast?.("success", `已把网课截图交给 Harness 解题（${course.name}）`);
        onHarnessChanged?.();
        setClip(null);
        setClipNote("");
        return;
      }

      if (clipMode === "mistake") {
        const reason = normalizeMistakeReason(clipReason);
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
        setClipStatus(`已收入「${course.name}」错题本，并自动生成 1 张重刷闪卡`);
        onToast?.(
          "success",
          `已收入错题本${reason ? `（错因：${reason}）` : ""}，并生成 1 张重刷闪卡`,
        );
        onDataChanged?.();
        setClip(null);
        setClipNote("");
        return;
      }

      const contentMd = `${stemMd}${clipNote.trim() ? `\n\n${clipNote.trim()}` : ""}`;
      await api.createNote({
        courseId: course.id,
        title,
        contentMd,
        noteType: "note",
        tags: ["学习Web"],
      });
      setClipStatus(`已存为「${course.name}」课程笔记`);
      onToast?.("success", `网课截图已存为「${course.name}」课程笔记`);
      onDataChanged?.();
      setClip(null);
      setClipNote("");
    } catch (error) {
      const message = errorMessage(error);
      setClipStatus(`导入失败：${message}`);
      onToast?.("error", `截图导入失败：${message}`);
    } finally {
      setClipBusy(false);
    }
  };

  const clipActionLabel =
    clipMode === "mistake"
      ? "收入错题本"
      : clipMode === "harness"
        ? "交给 Harness 解题"
        : "存为课程笔记";

  return (
    <div className="space-y-4" data-testid="web-hub-panel">
      {/* 顶部地址栏 + 目标课程 */}
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ocean-500/[0.12] text-ocean-700">
              <MonitorIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold leading-tight text-ink-900">
                学习 Web · 网课与网盘
              </h2>
              <p className="text-meta text-ink-400">
                原生 WebView 打开任意学习网站（保留登录 Cookie），截图 / 下载 / 抓取一键回到 NoteForge
              </p>
            </div>
          </div>
        </div>
        <div className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-center sm:p-4">
          <div className="flex min-w-0 items-center gap-2 rounded-xl border border-ink-900/12 bg-paper-50 px-3">
            <span className="text-ink-400" aria-hidden="true">
              🌐
            </span>
            <input
              data-testid="web-url-input"
              value={urlInput}
              onChange={(event) => setUrlInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  handleOpenWeb(urlInput);
                }
              }}
              placeholder="输入网址，例如 https://www.icourse163.org/"
              className="min-h-[40px] min-w-0 flex-1 bg-transparent text-sm text-ink-800 outline-none placeholder:text-ink-300"
            />
          </div>
          <label className="flex min-w-0 items-center gap-2 rounded-xl border border-ink-900/12 bg-paper-50 px-3">
            <span className="shrink-0 text-meta font-semibold text-ink-400">导入目标课程</span>
            <select
              data-testid="web-target-course"
              aria-label="导入目标课程"
              value={targetCourse?.id ?? ""}
              onChange={(event) => onTargetCourseChange(event.target.value || null)}
              className="min-h-[40px] min-w-0 flex-1 bg-transparent text-xs font-semibold text-ink-800 outline-none"
            >
              {courses.length === 0 && <option value="">暂无课程</option>}
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            data-testid="web-open-url"
            disabled={!urlInput.trim()}
            onClick={() => handleOpenWeb(urlInput)}
            className="btn-primary !min-h-[40px] !px-4 !py-2 text-xs disabled:opacity-50"
          >
            <ArrowUpRightIcon className="h-3.5 w-3.5" />
            打开学习网页
          </button>
        </div>
      </section>

      {/* 书签导航 */}
      <section className="card overflow-hidden" data-testid="web-bookmarks-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-2.5 sm:px-5">
          <div
            role="tablist"
            aria-label="学习 Web 分类"
            data-testid="web-category-tabs"
            className="flex flex-wrap items-center gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50/80 p-0.5"
          >
            {[{ value: "all" as const, label: "全部" }, ...WEB_CATEGORY_META].map((item) => {
              const active = category === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`web-category-${item.value}`}
                  onClick={() => setCategory(item.value)}
                  className={`min-h-[32px] rounded-lg px-2.5 py-1 text-meta font-semibold transition ${
                    active
                      ? "bg-ink-900 text-paper-50 shadow-sm"
                      : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="flex min-w-0 items-center gap-1.5 rounded-lg border border-ink-900/10 bg-paper-50 px-2">
              <SearchIcon className="h-3.5 w-3.5 shrink-0 text-ink-400" />
              <input
                data-testid="web-bookmark-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索站点"
                className="min-h-[32px] w-28 bg-transparent text-xs text-ink-700 outline-none placeholder:text-ink-300 sm:w-36"
              />
            </label>
            <button
              type="button"
              data-testid="web-reset-defaults"
              onClick={handleResetDefaults}
              title="恢复内置的精选学习导航"
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-600 transition hover:bg-ink-900/[0.04]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              恢复默认书签
            </button>
            <button
              type="button"
              data-testid="web-add-bookmark-toggle"
              onClick={() => (formOpen ? setFormOpen(false) : openAddForm())}
              className="btn-primary !min-h-[32px] !px-3 !py-1 text-meta"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              添加自定义站点
            </button>
          </div>
        </header>

        {formOpen && (
          <form
            data-testid="web-bookmark-form"
            onSubmit={handleSaveBookmark}
            className="space-y-2 border-b border-ink-900/[0.07] bg-paper-100/50 px-4 py-3 sm:px-5"
          >
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <input
                data-testid="web-bookmark-name"
                value={formName}
                onChange={(event) => setFormName(event.target.value)}
                placeholder="站点名称（如 学校教务系统）"
                className="min-h-[36px] rounded-xl border border-ink-900/12 bg-paper-50 px-3 text-xs text-ink-800 outline-none focus:border-ocean-500/50"
              />
              <input
                data-testid="web-bookmark-url"
                value={formUrl}
                onChange={(event) => setFormUrl(event.target.value)}
                placeholder="网址 https://..."
                className="min-h-[36px] rounded-xl border border-ink-900/12 bg-paper-50 px-3 text-xs text-ink-800 outline-none focus:border-ocean-500/50"
              />
              <select
                data-testid="web-bookmark-category"
                aria-label="站点分类"
                value={formCategory}
                onChange={(event) => setFormCategory(event.target.value as WebSiteCategory)}
                className="min-h-[36px] rounded-xl border border-ink-900/12 bg-paper-50 px-2 text-xs text-ink-800 outline-none"
              >
                {WEB_CATEGORY_META.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
              <select
                data-testid="web-bookmark-course"
                aria-label="默认目标课程"
                value={formCourseId}
                onChange={(event) => setFormCourseId(event.target.value)}
                className="min-h-[36px] rounded-xl border border-ink-900/12 bg-paper-50 px-2 text-xs text-ink-800 outline-none"
              >
                <option value="">默认跟随全局目标课程</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    默认导入：{course.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                data-testid="web-bookmark-description"
                value={formDescription}
                onChange={(event) => setFormDescription(event.target.value)}
                placeholder="可选：一句话说明"
                className="min-h-[36px] min-w-0 flex-1 rounded-xl border border-ink-900/12 bg-paper-50 px-3 text-xs text-ink-800 outline-none focus:border-ocean-500/50"
              />
              <button
                type="submit"
                data-testid="web-bookmark-save"
                className="btn-primary !min-h-[36px] !px-3.5 !py-1.5 text-xs"
              >
                {editingId ? "保存修改" : "添加站点"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                }}
                className="btn-ghost !min-h-[36px] !px-3 !py-1.5 text-xs"
              >
                取消
              </button>
            </div>
            {formError && (
              <p data-testid="web-bookmark-error" className="text-meta text-vermilion-600">
                {formError}
              </p>
            )}
          </form>
        )}

        <div className="p-3 sm:p-4">
          {filteredBookmarks.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-ink-900/15 px-4 py-6 text-center text-xs text-ink-400">
              没有匹配的学习站点，试试「添加自定义站点」或「恢复默认书签」。
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {filteredBookmarks.map((bookmark) => {
                const boundCourse = bookmark.defaultCourseId
                  ? courses.find((course) => course.id === bookmark.defaultCourseId)
                  : null;
                const categoryLabel =
                  WEB_CATEGORY_META.find((item) => item.value === bookmark.category)?.label ??
                  "自定义";
                return (
                  <div
                    key={bookmark.id}
                    data-testid={`web-bookmark-${bookmark.id}`}
                    className="group flex min-w-0 flex-col rounded-2xl border border-ink-900/10 bg-paper-50 p-3 transition hover:border-ocean-500/35 hover:shadow-sm"
                  >
                    <button
                      type="button"
                      data-testid={`web-bookmark-open-${bookmark.id}`}
                      onClick={() => handleOpenWeb(bookmark.url, bookmark.name, bookmark)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="truncate font-display text-sm font-bold text-ink-900">
                          {bookmark.name}
                        </span>
                        <ArrowUpRightIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-300 transition group-hover:text-ocean-600" />
                      </div>
                      <p className="mt-0.5 truncate text-meta text-ink-400">
                        {webHostname(bookmark.url)}
                      </p>
                      {bookmark.description && (
                        <p className="mt-1 line-clamp-2 text-meta text-ink-500">
                          {bookmark.description}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <span className="chip border-ink-900/10 bg-paper-100 text-ink-500">
                          {categoryLabel}
                        </span>
                        {bookmark.builtIn && (
                          <span className="chip border-ocean-500/25 bg-ocean-500/[0.08] text-ocean-700">
                            内置
                          </span>
                        )}
                        {bookmark.openExternal && (
                          <span className="chip border-amber-500/30 bg-amber-400/15 text-amber-900">
                            系统浏览器
                          </span>
                        )}
                        {boundCourse && (
                          <span className="chip border-emerald-600/25 bg-emerald-500/10 text-emerald-700">
                            → {boundCourse.name}
                          </span>
                        )}
                      </div>
                    </button>
                    <div className="mt-2 flex items-center justify-end gap-1 border-t border-ink-900/[0.06] pt-2">
                      {bookmark.category === "ai" && (
                        <button
                          type="button"
                          data-testid={`web-bookmark-external-${bookmark.id}`}
                          onClick={() => void openInSystemBrowser(bookmark.url)}
                          className="rounded-lg px-2 py-1 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/10"
                        >
                          系统浏览器
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`web-bookmark-edit-${bookmark.id}`}
                        onClick={() => openEditForm(bookmark)}
                        className="rounded-lg px-2 py-1 text-meta font-semibold text-ink-500 transition hover:bg-ink-900/[0.05] hover:text-ink-800"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        data-testid={`web-bookmark-delete-${bookmark.id}`}
                        onClick={() => handleDeleteBookmark(bookmark)}
                        className="inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-meta font-semibold text-ink-400 transition hover:bg-vermilion-500/10 hover:text-vermilion-600"
                      >
                        <TrashIcon className="h-3 w-3" />
                        {bookmark.builtIn ? "隐藏" : "删除"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* URL 一键剪藏 */}
      <section className="card overflow-hidden" data-testid="web-url-clip-card">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="font-display text-card-title font-bold leading-tight text-ink-900">
              URL 一键剪藏 Markdown
            </h2>
            <p className="text-meta text-ink-400">
              输入文章 URL，后端抓取并清洗为干净 Markdown，可一键存为课程笔记或送入「英文精读」
            </p>
          </div>
          <span className="chip border-ink-900/10 bg-paper-50 text-ink-500">
            导入目标：{targetCourse?.name ?? "未选择课程"}
          </span>
        </header>
        <div className="space-y-2 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              data-testid="web-url-clip-input"
              value={clipUrl}
              onChange={(event) => setClipUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleFetchWebClip();
                }
              }}
              placeholder="粘贴文章 URL，例如 https://example.com/article"
              className="min-h-[38px] min-w-[220px] flex-1 rounded-xl border border-ink-900/12 bg-paper-50 px-3 text-xs text-ink-800 outline-none focus:border-ocean-500/50"
            />
            <button
              type="button"
              data-testid="web-url-clip-fetch"
              disabled={clipUrlBusy}
              onClick={() => void handleFetchWebClip()}
              className="btn-primary !min-h-[38px] !px-4 !py-2 text-xs disabled:opacity-50"
            >
              {clipUrlBusy ? <LoaderIcon className="h-3.5 w-3.5 animate-spin" /> : null}
              {clipUrlBusy ? "抓取清洗中…" : "抓取并清洗"}
            </button>
          </div>
          {clipUrlError && (
            <p data-testid="web-url-clip-error" className="text-meta text-vermilion-600">
              {clipUrlError}
            </p>
          )}
          {clippedPage && (
            <div
              data-testid="web-url-clip-preview"
              className="rounded-2xl border border-ink-900/10 bg-paper-50 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="truncate text-xs font-semibold text-ink-800">{clippedPage.title}</p>
                <span className="rounded bg-ocean-500/10 px-1.5 py-0.5 text-meta font-semibold text-ocean-700">
                  {clippedPage.isMostlyEnglish ? langProfile.clipLabelOk.replace(" · 可送入精读", "") : langProfile.clipLabelReject}
                </span>
              </div>
              <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-paper-100/60 px-2.5 py-2 text-meta leading-relaxed text-ink-600">
                {clippedPage.markdown.slice(0, 1200)}
              </pre>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="web-url-clip-save-note"
                  onClick={() => void handleClippedSaveNote()}
                  className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta"
                >
                  存为课程笔记
                </button>
                <button
                  type="button"
                  data-testid="web-url-clip-send-reading"
                  onClick={handleClippedSendReading}
                  className="btn-secondary !min-h-[34px] !px-3.5 !py-1.5 text-meta"
                >
                  送入英文精读
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* 网课截图快速导入区 */}
      <section className="card overflow-hidden" data-testid="web-clip-import">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-vermilion-500/[0.1] text-vermilion-600">
              <CameraIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-card-title font-bold leading-tight text-ink-900">
                网课截图快速导入
              </h2>
              <p className="text-meta text-ink-400">
                Win+Shift+S 截完网课题面后直接在此处 Ctrl+V 粘贴，或选择本地截图；支持本地 OCR
              </p>
            </div>
          </div>
          <span className="chip border-ink-900/10 bg-paper-50 text-ink-500">
            导入目标：{targetCourse?.name ?? "未选择课程"}
          </span>
        </header>

        <div className="space-y-3 p-4">
          <div
            data-testid="web-clip-dropzone"
            className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-ocean-500/35 bg-ocean-500/[0.04] px-4 py-5 text-center"
          >
            {clip ? (
              <div className="w-full space-y-2">
                <img
                  data-testid="web-clip-preview"
                  src={clip.dataUrl}
                  alt="网课截图预览"
                  className="mx-auto max-h-72 rounded-xl border border-ink-900/10 bg-white object-contain shadow-sm"
                />
                <p className="truncate text-meta text-ink-400">
                  {clip.name} · {clip.width}×{clip.height}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    data-testid="web-clip-pick"
                    onClick={() => fileInputRef.current?.click()}
                    className="btn-secondary !min-h-[34px] !px-3 !py-1.5 text-meta"
                  >
                    重新选择截图
                  </button>
                  <button
                    type="button"
                    data-testid="web-clip-clear"
                    onClick={() => {
                      setClip(null);
                      setClipStatus(null);
                    }}
                    className="btn-ghost !min-h-[34px] !px-3 !py-1.5 text-meta"
                  >
                    <XIcon className="h-3.5 w-3.5" />
                    移除截图
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="text-label font-bold text-ink-800">
                  按 Ctrl+V 粘贴系统截图
                </p>
                <p className="text-meta text-ink-400">
                  也可以点击下方按钮选择本地图片（PNG / JPG）
                </p>
                <button
                  type="button"
                  data-testid="web-clip-pick"
                  onClick={() => fileInputRef.current?.click()}
                  className="btn-secondary !min-h-[36px] !px-3.5 !py-1.5 text-xs"
                >
                  <CameraIcon className="h-3.5 w-3.5" />
                  选择本地截图
                </button>
              </>
            )}
            <input
              ref={fileInputRef}
              data-testid="web-clip-file-input"
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) loadClipFile(file);
                event.target.value = "";
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5" data-testid="web-clip-modes">
            {(
              [
                { value: "note" as const, label: "存为课程笔记" },
                { value: "mistake" as const, label: "收入错题本" },
                { value: "harness" as const, label: "交给 Harness 解题" },
              ] as const
            ).map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={clipMode === item.value}
                data-testid={`web-clip-mode-${item.value}`}
                onClick={() => setClipMode(item.value)}
                className={`min-h-[34px] rounded-xl border px-3 py-1.5 text-meta font-semibold transition ${
                  clipMode === item.value
                    ? "border-ink-900/25 bg-ink-900 text-paper-50 shadow-sm"
                    : "border-ink-900/10 bg-paper-50 text-ink-600 hover:bg-ink-900/[0.04]"
                }`}
              >
                {item.value === "harness" && <SparkleIcon className="mr-1 inline h-3 w-3" />}
                {item.label}
              </button>
            ))}
          </div>

          <div className="grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
            {clipMode === "mistake" && (
              <label className="flex items-center gap-1.5 rounded-xl border border-vermilion-500/25 bg-vermilion-500/[0.05] px-2.5">
                <span className="shrink-0 text-meta font-semibold text-vermilion-600">错因</span>
                <select
                  data-testid="web-clip-reason"
                  aria-label="错题错因"
                  value={clipReason}
                  onChange={(event) => setClipReason(event.target.value)}
                  className="min-h-[36px] bg-transparent text-meta font-semibold text-ink-800 outline-none"
                >
                  {MISTAKE_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {reason}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <input
              data-testid="web-clip-note"
              value={clipNote}
              onChange={(event) => setClipNote(event.target.value)}
              placeholder={
                clipMode === "mistake"
                  ? "可选：错因补充 / 题目备注"
                  : clipMode === "harness"
                    ? "可选：给 Harness 的解题要求"
                    : "可选：笔记标题 / 备注"
              }
              className="min-h-[36px] min-w-0 rounded-xl border border-ink-900/12 bg-paper-50 px-3 text-xs text-ink-800 outline-none focus:border-ocean-500/50"
            />
            <button
              type="button"
              data-testid="web-clip-import-btn"
              disabled={!clip || clipBusy || !targetCourse}
              onClick={() => void handleClipImport()}
              className="btn-primary !min-h-[36px] !px-4 !py-2 text-xs disabled:opacity-45"
            >
              {clipBusy ? (
                <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckIcon className="h-3.5 w-3.5" />
              )}
              {clipBusy ? "导入中…" : clipActionLabel}
            </button>
          </div>

          {clipStatus && (
            <p
              data-testid="web-clip-status"
              className="rounded-xl border border-emerald-600/20 bg-emerald-500/[0.08] px-3 py-2 text-meta font-semibold text-emerald-700"
            >
              {clipStatus}
            </p>
          )}
          <p className="text-meta text-ink-400">
            Android 端在原生学习浏览器里下载 PDF / EPUB / TXT / MD 或「抓取文字」，返回 NoteForge
            后会自动导入「{targetCourse?.name ?? "目标课程"}」。
          </p>
        </div>
      </section>
    </div>
  );
}
