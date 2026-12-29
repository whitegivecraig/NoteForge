import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AiPanel } from "./components/AiPanel";
import { ArticleReaderPanel } from "./components/ArticleReaderPanel";
import { CoursePanel } from "./components/CoursePanel";
import { DocumentPanel } from "./components/DocumentPanel";
import { FlashcardPanel } from "./components/FlashcardPanel";
import { FocusTimerDock } from "./components/FocusTimerDock";
import { HomePage } from "./components/HomePage";
import { TodayBar } from "./components/TodayBar";
import { DeadlineStrip } from "./components/DeadlineStrip";
import {
  AlertTriangleIcon,
  BellIcon,
  BookOpenIcon,
  LoaderIcon,
  LogoMark,
  RefreshIcon,
} from "./components/Icons";
import { NotePanel } from "./components/NotePanel";
import { MistakePracticeModal } from "./components/MistakePracticeModal";
import { WebHubPanel } from "./components/WebHubPanel";
import { OnboardingModal } from "./components/OnboardingModal";
import { runBackHandlers } from "./lib/backStack";
import { saveExportBlob } from "./lib/exportFile";
import { SettingsModal } from "./components/SettingsModal";
import { Toast, type ToastMessage } from "./components/Toast";
import { TopBar, type ViewMode, type WorkspaceTab } from "./components/TopBar";
import { HarnessPanel, type HarnessSection } from "./components/HarnessPanel";
import { TimetableModal, type TimetableModalMode } from "./components/TimetableModal";
import {
  TIMETABLE_STORAGE_KEY,
  createDefaultTimetableConfig,
  getNextClassToday,
  normalizeTimetableConfig,
  type TimetableConfig,
} from "./lib/timetable";
import {
  api,
  isTauriRuntime,
  type BackupVerifyReport,
  type Course,
  type CreateCourseInput,
  type CreateDeadlineInput,
  type CreateDocumentInput,
  type CreateExcerptInput,
  type CreateFlashcardInput,
  type CreateNoteInput,
  type Deadline,
  type DocumentItem,
  type ExcerptItem,
  type Flashcard,
  type HarnessTaskSummary,
  type Note,
  type NoteSearchHit,
  type PruneReport,
  type ReviewDayStat,
  type ReviewFlashcardInput,
  type UndoFlashcardReviewInput,
  type SelfTestReport,
  type SyncBundle,
  type SystemInfo,
  type UpdateFlashcardInput,
  type UpdateNoteInput,
  type WorkspaceHit,
} from "./lib/api";
import { STATUS_META, errorDetail, errorMessage, formatBytes } from "./lib/format";
import {
  countOpenHarnessTasks,
  describeHarnessCompletion,
  harnessTaskSignature,
} from "./lib/harness";
import { clampDailyGoal, computeStudyStats, readDailyGoal, saveDailyGoal } from "./lib/studyStats";
import { VOCAB_COURSE_NAME, isVocabCourse } from "./lib/vocab";
import {
  MISTAKE_REASONS,
  buildMistakeNoteDraft,
  isMistakeUnmastered,
  mistakeMastery,
} from "./lib/mistake";
import { normalizeWebUrl, parseWebCapturePayload } from "./lib/webHub";
import { bumpUsage } from "./lib/usageCounters";
import { getAutoSyncEnabled, runHarnessRelaySyncNow, runSyncNow, setAutoSyncEnabled } from "./lib/webdavSync";
import { requestDocCovers } from "./lib/pdfThumb";
import {
  applyThemeMode,
  readThemeMode,
  saveThemeMode,
  subscribeSystemTheme,
  type ResolvedTheme,
  type ThemeMode,
} from "./lib/theme";
import { readFontScale, saveFontScale, type FontScale } from "./lib/fontScale";
import { isOnboardingDone, markOnboardingDone } from "./lib/onboarding";
import {
  dismissReminderForDay,
  isReminderDismissedForDay,
  readReminderSettings,
  saveReminderSettings,
  shouldShowReminder,
  type ReminderSettings,
} from "./lib/reminder";

// Scope key for "all courses + due only / all cards (study ahead)" — matches the
// key built when fetching flashcards so the review queue never opens stale/empty.
const reviewScopeKey = (dueOnlyMode: boolean): string => `*:${dueOnlyMode ? "1" : "0"}`;

// 触控平板（含 1280+ 横屏）也把课程栏当浮层抽屉用，避免静态侧栏挤压主区。
function sidebarShouldOverlay(): boolean {
  if (typeof window === "undefined") return false;
  return window.innerWidth < 1280 || window.matchMedia("(pointer: coarse)").matches;
}

export default function App() {
  const [tauriRuntime] = useState(() => isTauriRuntime());
  const [booting, setBooting] = useState(true);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [bootError, setBootError] = useState<string | null>(null);

  const [info, setInfo] = useState<SystemInfo | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [notesRefreshKey, setNotesRefreshKey] = useState(0);
  const [aiRefreshKey, setAiRefreshKey] = useState(0);
  const [flashcardsRefreshKey, setFlashcardsRefreshKey] = useState(0);
  const [documentsRefreshKey, setDocumentsRefreshKey] = useState(0);
  const bumpAll = useCallback(() => {
    setNotesRefreshKey((key) => key + 1);
    setFlashcardsRefreshKey((key) => key + 1);
    setDocumentsRefreshKey((key) => key + 1);
    setAiRefreshKey((key) => key + 1);
  }, []);
  const notesCourseRef = useRef<string | null | undefined>(undefined);
  const flashcardsScopeRef = useRef<string | undefined>(undefined);
  const documentsCourseRef = useRef<string | null | undefined>(undefined);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<NoteSearchHit[]>([]);
  const [workspaceHits, setWorkspaceHits] = useState<WorkspaceHit[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);

  const [report, setReport] = useState<SelfTestReport | null>(null);
  const [testRunning, setTestRunning] = useState(false);
  const [clipOcrBackfilling, setClipOcrBackfilling] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [autoSyncEnabled, setAutoSyncEnabledState] = useState<boolean>(() => getAutoSyncEnabled());
  const [autoSyncStatus, setAutoSyncStatus] = useState<{
    state: "idle" | "syncing" | "ok" | "error";
    text: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const [viewMode, setViewMode] = useState<ViewMode>("home");
  const [vocabSection, setVocabSection] = useState<"practice" | "reading">("practice");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("notes");
  const platformInitRef = useRef(false);
  const [splitMode, setSplitMode] = useState(false);
  const [splitRightTab, setSplitRightTab] = useState<"notes" | "ai">("notes");
  const [sidebarOverlay, setSidebarOverlay] = useState<boolean>(() => sidebarShouldOverlay());
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => !sidebarShouldOverlay());
  const [toolsOpen, setToolsOpen] = useState(false);
  const [flashcards, setFlashcards] = useState<Flashcard[]>([]);
  const [flashcardsLoading, setFlashcardsLoading] = useState(false);
  const [dueOnly, setDueOnly] = useState(true);
  const [readerRequest, setReaderRequest] = useState<{
    docId: string;
    page?: number | null;
    /** "select"：直接打开 WebView 阅读器划词模式（Android 原生手写页左侧「划词」按钮）。 */
    tool?: "select" | "ink";
    nonce: number;
  } | null>(null);
  const [flashcardFocusRequest, setFlashcardFocusRequest] = useState<{
    cardId: string;
    nonce: number;
  } | null>(null);
  const sidebarBeforeReaderRef = useRef<boolean | null>(null);
  const flashcardsRequestIdRef = useRef(0);
  // Home "今日" bar: unfiltered flashcards + review days, loaded independently
  // from the scoped list above so course switching never blanks the strip.
  const [allFlashcards, setAllFlashcards] = useState<Flashcard[]>([]);
  // 首页「待攻克错题」入口与错题重刷台使用跨课程的全量笔记。
  const [homeNotes, setHomeNotes] = useState<Note[]>([]);
  const [mistakePracticeOpen, setMistakePracticeOpen] = useState(false);
  // 学习 Web：截图 / 下载 / 抓取默认归属的目标课程（localStorage 持久化）。
  const [webTargetCourseId, setWebTargetCourseId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem("noteforge:web-hub:target-course:v1");
    } catch {
      return null;
    }
  });
  const [reviewDays, setReviewDays] = useState<string[] | null>(null);
  const [reviewStats, setReviewStats] = useState<ReviewDayStat[] | null>(null);
  const [todayLoading, setTodayLoading] = useState(true);
  const [dailyGoal, setDailyGoal] = useState<number>(() => readDailyGoal());
  // SG-09 theme (local-only) — initial class already applied by main.tsx.
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => readThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark")
      ? "dark"
      : "light",
  );
  // SG-08 daily review reminder (local-only, in-app banner).
  const [reminder, setReminder] = useState<ReminderSettings>(() => readReminderSettings());
  // v1.1.1 global font scale (local-only) — initial attribute already set by main.tsx.
  const [fontScale, setFontScale] = useState<FontScale>(() => readFontScale());
  // v1.1.1 first-run onboarding — shown once, reopenable from 设置 → 偏好.
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => !isOnboardingDone());
  const [reminderNow, setReminderNow] = useState<number>(() => Date.now());
  const [reminderDismissNonce, setReminderDismissNonce] = useState(0);
  // SG-06 deadline checklist (local table).
  const [deadlines, setDeadlines] = useState<Deadline[]>([]);
  const [deadlinesLoading, setDeadlinesLoading] = useState(true);
  const [flashcardsLoadedScope, setFlashcardsLoadedScope] = useState<string | null>(null);
  const [studyRequest, setStudyRequest] = useState(0);
  // NF-060: TodayBar "去新建闪卡" → FlashcardsPanel opens its create form on arrival.
  const [flashcardCreateRequest, setFlashcardCreateRequest] = useState(0);
  const [flashcardCreatePending, setFlashcardCreatePending] = useState(false);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [timetableOpen, setTimetableOpen] = useState(false);
  // 首页 / 顶栏打开课表弹窗时要落到的初始模式（grid / edit / periods / web-import / ai-image…）
  const [timetableInitialMode, setTimetableInitialMode] = useState<TimetableModalMode>("grid");
  // 首页「课程空间 · 快捷选课」需要全量文档计数（不受 selectedCourseId 过滤）
  const [homeDocuments, setHomeDocuments] = useState<DocumentItem[]>([]);
  const [timetableConfig, setTimetableConfig] = useState<TimetableConfig>(() => {
    try {
      const raw = window.localStorage.getItem(TIMETABLE_STORAGE_KEY);
      if (raw) return normalizeTimetableConfig(JSON.parse(raw));
    } catch {
      // ignore
    }
    return createDefaultTimetableConfig();
  });

  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    api
      .getTimetable()
      .then((raw) => {
        if (!raw) return;
        const parsed = normalizeTimetableConfig(JSON.parse(raw));
        setTimetableConfig(parsed);
        try {
          window.localStorage.setItem(TIMETABLE_STORAGE_KEY, JSON.stringify(parsed));
        } catch {
          // ignore
        }
      })
      .catch(() => {
        // older mocks or offline preview may not implement get_timetable
      });
  }, [tauriRuntime, booting, bootError]);

  const handleSaveTimetable = useCallback(async (next: TimetableConfig) => {
    setTimetableConfig(next);
    const raw = JSON.stringify(next);
    try {
      window.localStorage.setItem(TIMETABLE_STORAGE_KEY, raw);
    } catch {
      // ignore
    }
    try {
      await api.saveTimetable(raw);
    } catch {
      // ignore in browser preview
    }
  }, []);

  const handleEnsureTimetableCourses = useCallback(
    async (names: string[]): Promise<Map<string, string>> => {
      const result = new Map<string, string>();
      const existing = [...courses];
      for (const c of existing) result.set(c.name, c.id);
      let createdAny = false;
      for (const rawName of names) {
        const name = rawName.trim();
        if (!name || result.has(name)) continue;
        try {
          const created = await api.createCourse({ name, semester: "" });
          existing.push(created);
          result.set(name, created.id);
          createdAny = true;
        } catch {
          // ignore individual creation error
        }
      }
      if (createdAny) {
        setCourses(existing);
      }
      return result;
    },
    [courses],
  );

  const openTimetable = useCallback((mode: TimetableModalMode = "grid") => {
    setTimetableInitialMode(mode);
    setTimetableOpen(true);
  }, []);

  const nextClassToday = useMemo(
    () => getNextClassToday(timetableConfig, new Date(reminderNow)),
    [timetableConfig, reminderNow],
  );
  const documentsRequestIdRef = useRef(0);

  // Monotonic ids: two toasts fired in the same millisecond must not collide.
  const toastIdRef = useRef(0);
  // Request sequence numbers so only the newest async request may mutate loading state.
  const notesRequestIdRef = useRef(0);
  const searchRequestIdRef = useRef(0);

  const showToast = useCallback(
    (
      kind: ToastMessage["kind"],
      message: string,
      action?: ToastMessage["action"],
    ) => {
      toastIdRef.current += 1;
      setToast({ id: toastIdRef.current, kind, message, action });
    },
    [],
  );

  // -------------------------------------------------------------------------
  // v1.4 首页（HomePage）：上课直达 / 课表绑定 / 快捷选课
  // -------------------------------------------------------------------------

  // 选中课程后直接落在该课程的 documents 文件夹（书架）页；不预设 readerRequest，
  // 让用户先看到这门课下的所有 PDF / 讲义 / 文件夹，而不是被强行打开第一份文件。
  const enterCourseFolder = useCallback(
    (target: Course) => {
      const docCount = homeDocuments.filter((doc) => doc.courseId === target.id).length;
      setViewMode("course");
      setSplitMode(false);
      setSelectedCourseId(target.id);
      setReaderRequest(null);
      setActiveTab("documents");
      showToast(
        "success",
        docCount > 0
          ? `已进入「${target.name}」：${docCount} 份教材`
          : `已进入「${target.name}」的课程文件夹`,
      );
    },
    [homeDocuments, showToast],
  );

  // 课表「上课」/ TodayBar「下节课」：优先按 courseId，其次按同名课程匹配。
  const handleJumpToTimetableCourse = useCallback(
    (courseId: string | null, courseName: string) => {
      const name = courseName.trim();
      const targetCourse =
        (courseId ? courses.find((c) => c.id === courseId && !c.deletedAt) : undefined) ??
        courses.find((c) => !c.deletedAt && c.name.trim() === name);
      if (!targetCourse) {
        showToast(
          "info",
          `「${name || "这节课"}」还没有绑定课程空间，去首页「今日课表」点「去绑定」`,
        );
        return;
      }
      enterCourseFolder(targetCourse);
    },
    [courses, enterCourseFolder, showToast],
  );

  // 首页「课程空间 · 快捷选课」：点卡片直接进该课程的文件夹。
  const handleOpenHomeCourse = useCallback(
    (courseId: string) => {
      const target = courses.find((c) => c.id === courseId && !c.deletedAt);
      if (!target) return;
      enterCourseFolder(target);
    },
    [courses, enterCourseFolder],
  );

  // 行内「去绑定」：把同一 courseName 的所有时段一并绑定到 targetCourseId 并持久化。
  const handleBindTimetableCourse = useCallback(
    async (courseName: string, targetCourseId: string): Promise<void> => {
      const name = courseName.trim();
      if (!name || !targetCourseId) return;
      const target = courses.find((c) => c.id === targetCourseId && !c.deletedAt);
      if (!target) {
        showToast("error", "目标课程空间不存在，请重新选择");
        return;
      }
      const next: TimetableConfig = {
        ...timetableConfig,
        slots: timetableConfig.slots.map((slot) =>
          slot.courseName.trim() === name ? { ...slot, courseId: target.id } : slot,
        ),
      };
      await handleSaveTimetable(next);
      showToast("success", `已把「${name}」绑定到课程空间「${target.name}」`);
    },
    [courses, handleSaveTimetable, showToast, timetableConfig],
  );

  // 「新建同名课程并绑定」：建一门与课表同名的课程空间，再把所有同名时段绑过去。
  const handleCreateAndBindTimetableCourse = useCallback(
    async (courseName: string): Promise<void> => {
      const name = courseName.trim();
      if (!name) return;
      try {
        const created = await api.createCourse({ name, semester: "" });
        try {
          const fresh = await api.listCourses();
          setCourses(fresh);
        } catch {
          setCourses((prev) => [...prev, created]);
        }
        const next: TimetableConfig = {
          ...timetableConfig,
          slots: timetableConfig.slots.map((slot) =>
            slot.courseName.trim() === name ? { ...slot, courseId: created.id } : slot,
          ),
        };
        await handleSaveTimetable(next);
        showToast("success", `已新建课程「${created.name}」并绑定到课表`);
      } catch (error) {
        showToast("error", `新建课程并绑定失败：${errorMessage(error)}`);
      }
    },
    [handleSaveTimetable, showToast, timetableConfig],
  );

  // 首页「课程空间」行内新建课程（留在首页，不抢占当前视图）。
  const handleCreateHomeCourse = useCallback(
    async (name: string): Promise<Course | null> => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      try {
        const created = await api.createCourse({ name: trimmed, semester: "" });
        try {
          const fresh = await api.listCourses();
          setCourses(fresh);
        } catch {
          setCourses((prev) => [...prev, created]);
        }
        showToast("success", `已创建课程空间「${created.name}」`);
        return created;
      } catch (error) {
        showToast("error", `创建课程失败：${errorMessage(error)}`);
        return null;
      }
    },
    [showToast],
  );

  // 跟随窗口宽度 / 指针类型切换侧栏形态（平板横屏触控始终为浮层）。
  useEffect(() => {
    const sync = () => setSidebarOverlay(sidebarShouldOverlay());
    sync();
    window.addEventListener("resize", sync);
    const coarse = window.matchMedia("(pointer: coarse)");
    coarse.addEventListener("change", sync);
    return () => {
      window.removeEventListener("resize", sync);
      coarse.removeEventListener("change", sync);
    };
  }, []);

  // Auto-dismiss toasts (errors and undoable actions stay a little longer).
  useEffect(() => {
    if (!toast) return;
    const delay = toast.action ? 6500 : toast.kind === "error" ? 5200 : 3600;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, delay);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Global Ctrl+K / Cmd+K shortcut to jump to full-text search, Escape to close tools modal.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && toolsOpen) {
        event.preventDefault();
        setToolsOpen(false);
        return;
      }
      if (event.key === "Escape" && sidebarOpen && sidebarOverlay) {
        event.preventDefault();
        setSidebarOpen(false);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setActiveTab("notes");
        window.setTimeout(() => {
          document.getElementById("note-search-input")?.focus();
        }, 0);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toolsOpen, sidebarOpen, sidebarOverlay]);

  // Boot: open the database (done in Rust setup) and read the first snapshot.
  useEffect(() => {
    if (!tauriRuntime) {
      setBooting(false);
      return;
    }
    let cancelled = false;
    setBooting(true);
    setBootError(null);
    (async () => {
      try {
        const [sys, list] = await Promise.all([api.systemInfo(), api.listCourses()]);
        if (cancelled) return;
        setInfo(sys);
        setCourses(list);
        if (!platformInitRef.current && sys.platform === "android") {
          platformInitRef.current = true;
          // Android 首屏保持默认「首页」，仅收起默认展开的侧栏。
          setSidebarOpen(false);
        }
        setBooting(false);
      } catch (error) {
        if (cancelled) return;
        setBootError(errorMessage(error));
        setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tauriRuntime, bootAttempt]);

  // Notes for the selected course (null = all courses).
  useEffect(() => {
    // Invalidate any in-flight request before deciding whether to start a new one.
    const requestId = ++notesRequestIdRef.current;
    const isCurrent = () => notesRequestIdRef.current === requestId;

    if (!tauriRuntime || booting || bootError) {
      // Never leave the list stuck in the loading state (skeletons / auto-open form).
      setNotesLoading(false);
      return;
    }
    let cancelled = false;
    const scopeChanged = notesCourseRef.current !== selectedCourseId;
    notesCourseRef.current = selectedCourseId;
    if (scopeChanged) setNotesLoading(true);
    api
      .listNotes(selectedCourseId)
      .then((list) => {
        if (!cancelled && isCurrent()) setNotes(list);
      })
      .catch((error) => {
        if (!cancelled && isCurrent()) showToast("error", `加载笔记失败：${errorMessage(error)}`);
      })
      .finally(() => {
        // Only the newest request is allowed to clear the loading flag.
        if (!cancelled && isCurrent()) setNotesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tauriRuntime, booting, bootError, selectedCourseId, notesRefreshKey, showToast]);

  // 首页「待攻克错题」入口与错题重刷台需要跨课程的全量错题笔记。
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    if (viewMode !== "home" && !mistakePracticeOpen) return;
    let cancelled = false;
    api
      .listNotes(null)
      .then((list) => {
        if (!cancelled) setHomeNotes(list);
      })
      .catch(() => {
        // 首页错题入口加载失败时静默隐藏，不打断驾驶舱
      });
    return () => {
      cancelled = true;
    };
  }, [tauriRuntime, booting, bootError, viewMode, mistakePracticeOpen, notesRefreshKey]);

  const homeMistakeNotes = useMemo(
    () =>
      homeNotes.filter(
        (note) =>
          note.noteType === "mistake" &&
          isMistakeUnmastered(mistakeMastery(note.id, allFlashcards)),
      ),
    [homeNotes, allFlashcards],
  );

  // Debounced full-text search (FTS5 trigram + LIKE fallback in Rust).
  useEffect(() => {
    // Invalidate pending debounce timers and in-flight searches from older effects.
    const requestId = ++searchRequestIdRef.current;
    const isCurrent = () => searchRequestIdRef.current === requestId;

    const query = searchQuery.trim();
    if (!tauriRuntime || booting || bootError || !query) {
      setSearchHits([]);
      setWorkspaceHits([]);
      setSearchLoading(false);
      return;
    }
    let cancelled = false;
    setSearchLoading(true);
    const timer = window.setTimeout(() => {
      bumpUsage("search");
      api
        .searchNotes({ query, courseId: selectedCourseId, limit: 30 })
        .then((hits) => {
          if (!cancelled && isCurrent()) setSearchHits(hits);
        })
        .catch((error) => {
          if (!cancelled && isCurrent()) {
            setSearchHits([]);
            setWorkspaceHits([]);
            showToast("error", `检索失败：${errorMessage(error)}`);
          }
        })
        .finally(() => {
          if (!cancelled && isCurrent()) setSearchLoading(false);
        });
      api
        .searchWorkspace({ query, courseId: selectedCourseId, limit: 12 })
        .then((hits) => {
          if (!cancelled && isCurrent()) setWorkspaceHits(Array.isArray(hits) ? hits : []);
        })
        .catch(() => {
          // Older backend without search_workspace: keep the note-only result.
          if (!cancelled && isCurrent()) setWorkspaceHits([]);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    tauriRuntime,
    booting,
    bootError,
    searchQuery,
    selectedCourseId,
    notesRefreshKey,
    showToast,
  ]);

  // Fullscreen reader covers the course sidebar; remember whether it was open
// so leaving the reader never strands the user on a shelf with no sidebar.
  const handleReaderOpenChange = useCallback(
    (open: boolean) => {
      if (open) {
        sidebarBeforeReaderRef.current = sidebarOpen;
        return;
      }
      const previous = sidebarBeforeReaderRef.current;
      sidebarBeforeReaderRef.current = null;
      if (previous !== null) setSidebarOpen(previous);
    },
    [sidebarOpen],
  );

  const handleOpenExtraHit = useCallback((hit: WorkspaceHit) => {
    setSearchQuery("");
    setViewMode("course");
    setSplitMode(false);
    if (hit.courseId) setSelectedCourseId(hit.courseId);
    if (hit.kind === "flashcard") {
      setActiveTab("flashcards");
      setFlashcardFocusRequest((prev) => ({
        cardId: hit.id,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      return;
    }
    setActiveTab("documents");
    // Document / excerpt / annotation hits all live inside the reader; open
    // the document at the hit's page instead of just switching tabs.
    const docId = hit.documentId ?? (hit.kind === "document" ? hit.id : null);
    if (docId) {
      setReaderRequest((prev) => ({
        docId,
        page: hit.pageNumber,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    }
  }, []);

  const handleSelectCourse = useCallback(
    (id: string | null) => {
      // Re-selecting the scope that is already active must not blank the note
      // list: the load effect keys on `selectedCourseId`, so clearing `notes`
      // here without a scope change would leave "全部课程 · 0 篇" stuck on screen.
      if (id === selectedCourseId) {
        setNotesRefreshKey((key) => key + 1);
        return;
      }
      setSelectedCourseId(id);
      setNotes([]);
      setSearchHits([]);
    },
    [selectedCourseId],
  );

  // Global SG-08 reminder banner → always enters the all-courses review queue.
  // `dueOnlyMode=false` is "study ahead": no cards are due, so queue every card
  // instead of opening an empty due-only queue. Only clear the note list when a
  // course filter was actually active (handleSelectCourse resets notes and relies
  // on scope change).
  const handleStartTodayReview = useCallback(
    (dueOnlyMode: boolean) => {
      if (selectedCourseId !== null) handleSelectCourse(null);
      setDueOnly(dueOnlyMode);
      setActiveTab("flashcards");
      setStudyRequest((count) => count + 1);
    },
    [handleSelectCourse, selectedCourseId],
  );

  // TodayBar "复习今日 N 张" keeps the currently selected course scope so the
  // review queue matches the card count shown in the course-scoped bar.
  const handleStartScopedTodayReview = useCallback((dueOnlyMode: boolean) => {
    setDueOnly(dueOnlyMode);
    setActiveTab("flashcards");
    setStudyRequest((count) => count + 1);
  }, []);

  const handleOpenFlashcards = useCallback(() => {
    setFlashcardCreateRequest((count) => count + 1);
    setFlashcardCreatePending(true);
    setActiveTab("flashcards");
  }, []);

  const handleCreateRequestHandled = useCallback(() => {
    setFlashcardCreatePending(false);
  }, []);

  const handleCreateCourse = async (input: CreateCourseInput): Promise<boolean> => {
    try {
      const created = await api.createCourse(input);
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      setSelectedCourseId(created.id);
      setNotes([]);
      setSearchQuery("");
      bumpAll();
      showToast("success", `已创建课程「${created.name}」`);
      return true;
    } catch (error) {
      showToast("error", `创建课程失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleCycleStatus = async (course: Course) => {
    const next = (STATUS_META[course.status] ?? STATUS_META.active).next;
    try {
      const updated = await api.updateCourse({ id: course.id, status: next });
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      showToast(
        "success",
        `「${updated.name}」已切换为「${(STATUS_META[updated.status] ?? STATUS_META.active).label}」`,
      );
    } catch (error) {
      showToast("error", `更新课程状态失败：${errorMessage(error)}`);
    }
  };

  const handleDeleteCourse = async (course: Course) => {
    try {
      await api.deleteCourse(course.id);
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      if (selectedCourseId === course.id) {
        setSelectedCourseId(null);
        setNotes([]);
      }
      bumpAll();
      showToast("success", `已删除课程「${course.name}」及其笔记`, {
        label: "撤销",
        onClick: async () => {
          try {
            await api.restoreCourse(course.id);
            const [restoredList, restoredSys] = await Promise.all([
              api.listCourses(),
              api.systemInfo(),
            ]);
            setCourses(restoredList);
            setInfo(restoredSys);
            bumpAll();
            showToast("success", `已恢复课程「${course.name}」`);
          } catch (err) {
            showToast("error", `恢复课程失败：${errorMessage(err)}`);
          }
        },
      });
    } catch (error) {
      showToast("error", `删除课程失败：${errorMessage(error)}`);
    }
  };

  // The reader creates notes / excerpts directly through the API (side note,
  // screenshot note, text excerpt). Without this bridge the sidebar counts,
  // settings header and note list stay stale until the next unrelated refresh.
  const handleReaderDataChanged = useCallback(() => {
    bumpAll();
    void Promise.all([api.listCourses(), api.systemInfo()])
      .then(([list, sys]) => {
        setCourses(list);
        setInfo(sys);
      })
      .catch(() => {
        // Count refresh is best-effort; the reader already persisted the change.
      });
  }, [bumpAll]);

  // --- Harness bridge: poll the local pending queue; refresh the library when
  // an external harness writes notes / flashcards back through the MCP server. --
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [harnessSection, setHarnessSection] = useState<HarnessSection>("queue");
  const [harnessTasks, setHarnessTasks] = useState<HarnessTaskSummary[]>([]);
  const harnessSnapshotRef = useRef<Map<string, string>>(new Map());
  const harnessFirstLoadRef = useRef(true);
  const harnessRelayTimerRef = useRef<number | null>(null);

  const applyHarnessTasks = useCallback(
    (list: HarnessTaskSummary[]) => {
      const prev = harnessSnapshotRef.current;
      const first = harnessFirstLoadRef.current;
      const next = new Map<string, string>();
      let changed = prev.size !== list.length;
      const finished: HarnessTaskSummary[] = [];
      for (const task of list) {
        const signature = harnessTaskSignature(task);
        next.set(task.id, signature);
        if (prev.get(task.id) !== signature) {
          changed = true;
          if (!first && prev.has(task.id) && task.status === "done") finished.push(task);
        }
      }
      harnessSnapshotRef.current = next;
      harnessFirstLoadRef.current = false;
      setHarnessTasks(list);
      if (changed && !first) {
        bumpAll();
        void Promise.all([api.listCourses(), api.systemInfo()])
          .then(([courseList, sys]) => {
            setCourses(courseList);
            setInfo(sys);
          })
          .catch(() => {
            // Counts refresh is best-effort; the lists already reload via bumpAll.
          });
      }
      for (const task of finished) {
        showToast("success", describeHarnessCompletion(task));
      }
    },
    [bumpAll, showToast],
  );

  const refreshHarnessTasks = useCallback(async () => {
    try {
      const list = await api.listHarnessTasks(20);
      applyHarnessTasks(Array.isArray(list) ? list : []);
    } catch {
      // Polling is best-effort; the panel keeps showing the last known queue.
    }
  }, [applyHarnessTasks]);

  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    void refreshHarnessTasks();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden") void refreshHarnessTasks();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [tauriRuntime, booting, bootError, refreshHarnessTasks]);

  const openHarness = useCallback((section: HarnessSection = "queue") => {
    setHarnessSection(section);
    setHarnessOpen(true);
  }, []);

  const handleHarnessChanged = useCallback(() => {
    void refreshHarnessTasks();
    void Promise.all([api.listCourses(), api.systemInfo()])
      .then(([courseList, sys]) => {
        setCourses(courseList);
        setInfo(sys);
        // Queue relay push: after a task is queued on the tablet, push it (with
        // screenshot) to the cloud / LAN hub right away (debounced 1.5s) so a
        // harness on the PC does not have to wait for the next 45s auto-sync.
        if (sys.platform === "android") {
          if (harnessRelayTimerRef.current !== null) {
            window.clearTimeout(harnessRelayTimerRef.current);
          }
          harnessRelayTimerRef.current = window.setTimeout(() => {
            harnessRelayTimerRef.current = null;
            void runHarnessRelaySyncNow()
              .then(() => refreshHarnessTasks())
              .catch(() => {
                // Silent best-effort push: periodic / manual sync will retry.
              });
          }, 1500);
        }
      })
      .catch(() => {
        // Counts refresh is best-effort.
      });
  }, [refreshHarnessTasks]);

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

  // Native "clip region -> note" bridge (Android reader): the native layer saves
  // the cropped PNG under clips/ and hands the metadata back here to create a
  // screenshot note (plus an image_crop excerpt when the source document exists).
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
            const reason = (payload.mistakeReason ?? "").trim() || MISTAKE_REASONS[0];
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
              `截图已收入错题本（错因：${reason}），并生成 FSRS 重刷闪卡`,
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

  // Android 原生手写页左侧「划词」：NativeInkActivity 关闭后由 MainActivity 回传
  // { docId, page, title }，这里切到资料页并以划词模式打开同一文档、同一页。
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
        setActiveTab("documents");
        setReaderRequest((prev) => ({
          docId,
          page,
          tool: "select",
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      } catch {
        // 忽略格式错误的原生回调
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
  }, [tauriRuntime, booting, bootError]);

  // 单写入口：Android 原生手写页擦除同步过来的桌面批注后，通过 Rust delete_annotation 统一写库与触发同步。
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
  }, [tauriRuntime, booting, bootError]);

  // v1.3 Batch 3 学习 Web：Android StudyWebActivity 的截屏 / 抓取 / 下载结果回传。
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
              const reason = payload.reason?.trim() || MISTAKE_REASONS[0];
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
                `网课截图已收入「${course.name}」错题本（错因：${reason}），并生成重刷闪卡`,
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

  // Android hardware back button bridge: unwind the topmost layer first
  // (settings / harness / onboarding → registered overlays such as the PDF
  // reader → overlay drawer → non-home tab → finally leave the app to background).
  useEffect(() => {
    const win = window as unknown as { __noteforgeHandleBack?: () => boolean };
    win.__noteforgeHandleBack = () => {
      if (onboardingOpen) {
        markOnboardingDone();
        setOnboardingOpen(false);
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
    toolsOpen,
    harnessOpen,
    timetableOpen,
    sidebarOpen,
    sidebarOverlay,
    activeTab,
  ]);

  const handleOpenHarnessNote = useCallback(
    async (noteId: string) => {
      try {
        const note = await api.getNote(noteId);
        setHarnessOpen(false);
        if (note.courseId) setSelectedCourseId(note.courseId);
        setActiveTab("notes");
        if (splitMode) setSplitRightTab("notes");
        bumpAll();
        showToast("info", `已定位到笔记「${note.title}」`);
      } catch (error) {
        showToast("error", `打开笔记失败：${errorMessage(error)}`);
      }
    },
    [bumpAll, showToast, splitMode],
  );

  const handleSendQuestionToHarness = useCallback(
    async (payload: {
      courseId: string | null;
      title: string;
      questionMd: string;
      targetWorker?: string;
    }): Promise<boolean> => {
      try {
        await api.createHarnessTask({
          courseId: payload.courseId,
          title: payload.title,
          questionMd: payload.questionMd,
          flashcardIds: [],
          targetWorker: payload.targetWorker ?? null,
        });
        showToast(
          "success",
          `已放入待整理队列${payload.targetWorker ? `（目标：${payload.targetWorker}）` : ""}，在 Harness 里说「帮我整理待整理任务」即可`,
        );
        handleHarnessChanged();
        return true;
      } catch (error) {
        showToast("error", `发送失败：${errorMessage(error)}`);
        return false;
      }
    },
    [handleHarnessChanged, showToast],
  );

  const handleOpenDocPage = useCallback(
    (docId: string, page?: number) => {
      const targetDoc =
        homeDocuments.find((doc) => doc.id === docId) ??
        documents.find((doc) => doc.id === docId);
      if (targetDoc) setSelectedCourseId(targetDoc.courseId);
      setViewMode("course");
      setSplitMode(false);
      setActiveTab("documents");
      setReaderRequest((prev) => ({
        docId,
        page: page ?? null,
        nonce: (prev?.nonce ?? 0) + 1,
      }));
    },
    [documents, homeDocuments],
  );

  const handleSeed = async (): Promise<boolean> => {
    try {
      const result = await api.seedDemoData();
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      if (result.seeded) {
        setSelectedCourseId(null);
        setNotes([]);
        setSearchQuery("");
        bumpAll();
      }
      showToast(result.seeded ? "success" : "info", result.message);
      return true;
    } catch (error) {
      showToast("error", `载入示例数据失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleCreateNote = async (input: CreateNoteInput): Promise<boolean> => {
    bumpUsage("note-create");
    try {
      const created = await api.createNote(input);
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      setSearchQuery("");
      if (selectedCourseId !== null && selectedCourseId !== created.courseId) {
        setSelectedCourseId(created.courseId);
        setNotes([]);
      }
      setNotesRefreshKey((key) => key + 1);
      const target = list.find((course) => course.id === created.courseId);
      showToast(
        "success",
        `笔记「${created.title}」已保存到「${target?.name ?? "课程"}」`,
      );
      return true;
    } catch (error) {
      showToast("error", `保存笔记失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleUpdateNote = async (input: UpdateNoteInput): Promise<boolean> => {
    try {
      const updated = await api.updateNote(input);
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      setNotesRefreshKey((key) => key + 1);
      showToast("success", `已更新笔记「${updated.title}」`);
      return true;
    } catch (error) {
      showToast("error", `更新笔记失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleDeleteNote = async (note: Note): Promise<boolean> => {
    try {
      await api.deleteNote(note.id);
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      setNotesRefreshKey((key) => key + 1);
      showToast("success", `已删除笔记「${note.title}」`, {
        label: "撤销",
        onClick: async () => {
          try {
            await api.restoreNote(note.id);
            const [restoredList, restoredSys] = await Promise.all([
              api.listCourses(),
              api.systemInfo(),
            ]);
            setCourses(restoredList);
            setInfo(restoredSys);
            setNotesRefreshKey((key) => key + 1);
            showToast("success", `已恢复笔记「${note.title}」`);
          } catch (err) {
            showToast("error", `恢复笔记失败：${errorMessage(err)}`);
          }
        },
      });
      return true;
    } catch (error) {
      showToast("error", `删除笔记失败：${errorMessage(error)}`);
      return false;
    }
  };

  // Flashcards for the selected course (null = all courses).
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) {
      setFlashcardsLoading(false);
      return;
    }
    let cancelled = false;
    const requestId = ++flashcardsRequestIdRef.current;
    const isCurrent = () => !cancelled && flashcardsRequestIdRef.current === requestId;

    const scopeKey = `${selectedCourseId ?? "*"}:${dueOnly ? "1" : "0"}`;
    const scopeChanged = flashcardsScopeRef.current !== scopeKey;
    flashcardsScopeRef.current = scopeKey;
    if (scopeChanged) setFlashcardsLoading(true);
    api
      .listFlashcards(selectedCourseId, dueOnly)
      .then((list) => {
        if (isCurrent()) {
          setFlashcards(list);
          setFlashcardsLoadedScope(scopeKey);
        }
      })
      .catch((error) => {
        if (isCurrent()) showToast("error", `加载闪卡失败：${errorMessage(error)}`);
      })
      .finally(() => {
        if (isCurrent()) setFlashcardsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tauriRuntime, booting, bootError, selectedCourseId, dueOnly, flashcardsRefreshKey, showToast]);

  // Home "今日" strip: every card (all courses, not just due) + the days with
  // active review logs. Pure read-only aggregation, refreshed after any review,
  // undo, sync or tab switch back to the notes home.
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) return;
    let cancelled = false;
    setTodayLoading(true);
    api
      .listFlashcards(null, false)
      .then((list) => {
        if (!cancelled) setAllFlashcards(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        // keep the previous snapshot; the strip simply stays as-is
      })
      .finally(() => {
        if (!cancelled) setTodayLoading(false);
      });
    api
      .listReviewDays(366)
      .then((days) => {
        if (!cancelled) setReviewDays(Array.isArray(days) ? days : null);
      })
      .catch(() => {
        // Older backend / mock without list_review_days: fall back to lastReview dates.
        if (!cancelled) setReviewDays(null);
      });
    api
      .reviewDayStats(28)
      .then((stats) => {
        if (!cancelled) setReviewStats(Array.isArray(stats) ? stats : null);
      })
      .catch(() => {
        // Older backend / mock without review_day_stats: hide the heatmap.
        if (!cancelled) setReviewStats(null);
      });
    return () => {
      cancelled = true;
    };
  }, [tauriRuntime, booting, bootError, flashcardsRefreshKey, activeTab, viewMode]);

  const studyStats = useMemo(
    () => computeStudyStats(allFlashcards, courses, reviewDays, new Date(), dailyGoal),
    [allFlashcards, courses, reviewDays, dailyGoal],
  );

  // Plan A: TodayBar follows the sidebar course selection, while the global
  // SG-08 reminder banner keeps using the all-courses `studyStats` above.
  const selectedCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) ?? null,
    [courses, selectedCourseId],
  );
  const todayBarStats = useMemo(() => {
    if (selectedCourseId === null) return studyStats;
    return computeStudyStats(
      allFlashcards.filter((c) => c.courseId === selectedCourseId),
      courses.filter((c) => c.id === selectedCourseId),
      reviewDays,
      new Date(),
      dailyGoal,
    );
  }, [allFlashcards, courses, reviewDays, dailyGoal, selectedCourseId, studyStats]);

  // SG-09: keep <html> in sync with the chosen mode (and follow OS changes in "system").
  useEffect(() => {
    setResolvedTheme(applyThemeMode(themeMode));
    return subscribeSystemTheme(() => {
      if (themeMode === "system") setResolvedTheme(applyThemeMode("system"));
    });
  }, [themeMode]);

  const handleThemeModeChange = useCallback((mode: ThemeMode) => {
    setThemeMode(mode);
    setResolvedTheme(saveThemeMode(mode));
  }, []);

  const handleToggleTheme = useCallback(() => {
    const next: ThemeMode = resolvedTheme === "dark" ? "light" : "dark";
    setThemeMode(next);
    setResolvedTheme(saveThemeMode(next));
  }, [resolvedTheme]);

  const handleReminderChange = useCallback((settings: ReminderSettings) => {
    setReminder(saveReminderSettings(settings));
    setReminderNow(Date.now());
  }, []);

  const handleFontScaleChange = useCallback((scale: FontScale) => {
    setFontScale(saveFontScale(scale));
  }, []);

  const handleCloseOnboarding = useCallback(() => {
    markOnboardingDone();
    setOnboardingOpen(false);
  }, []);

  const handleReplayOnboarding = useCallback(() => {
    setToolsOpen(false);
    setOnboardingOpen(true);
  }, []);

  // SG-08: tick every 30 s so the banner appears once the chosen time passes.
  useEffect(() => {
    const timer = window.setInterval(() => setReminderNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const reminderDecision = useMemo(
    () =>
      shouldShowReminder({
        settings: reminder,
        now: new Date(reminderNow),
        todayPlan: studyStats.todayPlan,
        todayRemaining: studyStats.todayRemaining,
        dismissed: isReminderDismissedForDay(new Date(reminderNow)),
      }),
    // reminderDismissNonce forces re-evaluation after 「今天不再提醒」.
    [reminder, reminderNow, studyStats.todayPlan, studyStats.todayRemaining, reminderDismissNonce],
  );

  const handleDismissReminder = useCallback(() => {
    dismissReminderForDay(new Date());
    setReminderNow(Date.now());
    setReminderDismissNonce((value) => value + 1);
  }, []);

  // SG-06: load the deadline checklist once on boot and after every mutation.
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) {
      setDeadlinesLoading(false);
      return;
    }
    let cancelled = false;
    setDeadlinesLoading(true);
    api
      .listDeadlines(null, true)
      .then((list) => {
        if (!cancelled) setDeadlines(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        // Older backend / mock without list_deadlines: hide the strip quietly.
        if (!cancelled) setDeadlines([]);
      })
      .finally(() => {
        if (!cancelled) setDeadlinesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tauriRuntime, booting, bootError]);

  const handleCreateDeadline = async (input: CreateDeadlineInput): Promise<boolean> => {
    try {
      const created = await api.createDeadline(input);
      setDeadlines((prev) => [...prev, created]);
      showToast("success", `已添加截止事项「${created.title}」`);
      return true;
    } catch (error) {
      showToast("error", `添加截止事项失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleToggleDeadline = async (deadline: Deadline): Promise<boolean> => {
    try {
      const updated = await api.updateDeadline({ id: deadline.id, done: !deadline.done });
      setDeadlines((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      return true;
    } catch (error) {
      showToast("error", `更新截止事项失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleDeleteDeadline = async (deadline: Deadline): Promise<boolean> => {
    try {
      await api.deleteDeadline(deadline.id);
      setDeadlines((prev) => prev.filter((item) => item.id !== deadline.id));
      showToast("success", `已删除截止事项「${deadline.title}」`);
      return true;
    } catch (error) {
      showToast("error", `删除截止事项失败：${errorMessage(error)}`);
      return false;
    }
  };

  // Daily goal (SG-01): a per-device study preference kept in localStorage;
  // never synced and never uploaded.
  const handleChangeDailyGoal = useCallback((goal: number) => {
    const next = clampDailyGoal(goal);
    setDailyGoal(next);
    saveDailyGoal(next);
  }, []);

  const handleCreateFlashcard = async (input: CreateFlashcardInput): Promise<boolean> => {
    bumpUsage("flashcard-create");
    try {
      await api.createFlashcard(input);
      setFlashcardsRefreshKey((key) => key + 1);
      showToast("success", "已添加新闪卡");
      return true;
    } catch (error) {
      showToast("error", `创建闪卡失败：${errorMessage(error)}`);
      return false;
    }
  };

  // v1.2 单词本：批量建卡只刷新一次列表、只弹一次提示（逐条调用既有 create_flashcard 命令）。
  const handleCreateFlashcards = async (
    inputs: CreateFlashcardInput[],
  ): Promise<{ created: number; failed: number }> => {
    let created = 0;
    let failed = 0;
    for (const input of inputs) {
      try {
        await api.createFlashcard(input);
        created += 1;
      } catch {
        failed += 1;
      }
    }
    if (created > 0) {
      bumpUsage("flashcard-create");
      setFlashcardsRefreshKey((key) => key + 1);
    }
    if (failed > 0) {
      showToast("error", `导入单词：成功 ${created} 个，失败 ${failed} 个`);
    } else if (created > 0) {
      showToast("success", `已导入 ${created} 个单词到单词本`);
    }
    return { created, failed };
  };

  // v1.2 单词表独立成课：单词本/单词表不再塞进线性代数等学科课程，
  // 统一收进自动维护的独立课程「单词本」；没有就建一门，返回它的 id。
  const ensureVocabCourse = useCallback(async (): Promise<Course | null> => {
    try {
      const fresh = await api.listCourses();
      const existing = fresh.find((course) => !course.deletedAt && isVocabCourse(course));
      if (existing) {
        setCourses(fresh);
        return existing;
      }
      const created = await api.createCourse({
        name: VOCAB_COURSE_NAME,
        semester: "长期",
        status: "active",
      });
      try {
        const next = await api.listCourses();
        setCourses(next);
      } catch {
        setCourses((prev) => [...prev, created]);
      }
      showToast("success", `已创建独立课程「${VOCAB_COURSE_NAME}」，单词统一收在这里`);
      return created;
    } catch (error) {
      showToast("error", `创建「${VOCAB_COURSE_NAME}」课程失败：${errorMessage(error)}`);
      return null;
    }
  }, [showToast]);

  // 首页「开始背单词」：确保独立课程「单词本」存在，并让闪卡面板挂载时直接落在
  // 「单词本」轨道（FlashcardPanel 首次挂载读取 localStorage 的 track 键）。
  const handleStartHomeVocab = useCallback(async () => {
    try {
      window.localStorage.setItem("noteforge:flashcard-track", "vocab");
    } catch {
      // localStorage 不可用时退化为默认轨道
    }
    setViewMode("vocab");
    setVocabSection("practice");
    setSplitMode(false);
    setSidebarOpen(false);
    setDueOnly(false);
    await ensureVocabCourse();
  }, [ensureVocabCourse]);

  const handleExitToHome = useCallback(() => {
    setViewMode("home");
    setSplitMode(false);
    setSidebarOpen(false);
  }, []);

  // 首页「今日行动流」去复习：进入课程工作区的到期卡片复习队列。
  const handleStartHomeReview = useCallback(() => {
    setViewMode("course");
    setSplitMode(false);
    setSidebarOpen(false);
    handleStartTodayReview(true);
  }, [handleStartTodayReview]);

  // 首页「今日行动流」去处理 DDL：进入课程工作区笔记页并定位截止事项清单。
  const handleOpenHomeDeadlines = useCallback(() => {
    setViewMode("course");
    setSplitMode(false);
    setSidebarOpen(false);
    setActiveTab("notes");
    window.setTimeout(() => {
      document
        .querySelector('[data-testid="deadline-strip"]')
        ?.scrollIntoView({ block: "start", behavior: "smooth" });
    }, 100);
  }, []);

  // -------------------------------------------------------------------------
  // v1.3 Batch 3 学习 Web：目标课程、原生打开与 Android 回传闭环
  // -------------------------------------------------------------------------
  const webCourses = useMemo(
    () => courses.filter((course) => !course.deletedAt && !isVocabCourse(course)),
    [courses],
  );

  useEffect(() => {
    if (webTargetCourseId && webCourses.some((course) => course.id === webTargetCourseId)) {
      return;
    }
    if (webCourses.length > 0) setWebTargetCourseId(webCourses[0].id);
  }, [webCourses, webTargetCourseId]);

  const handleWebTargetCourseChange = useCallback((courseId: string | null) => {
    setWebTargetCourseId(courseId);
    try {
      if (courseId) {
        window.localStorage.setItem("noteforge:web-hub:target-course:v1", courseId);
      } else {
        window.localStorage.removeItem("noteforge:web-hub:target-course:v1");
      }
    } catch {
      // localStorage 不可用时仅保留内存态
    }
  }, []);

  const handleOpenStudyWeb = useCallback(
    async (rawUrl: string, title: string, courseId?: string | null, courseName?: string) => {
      const url = normalizeWebUrl(rawUrl);
      if (!url) {
        showToast("error", "请输入有效的 http / https 网址");
        return;
      }
      const targetId = courseId ?? webTargetCourseId ?? webCourses[0]?.id ?? null;
      const targetName =
        (courseName ?? "").trim() ||
        webCourses.find((course) => course.id === targetId)?.name ||
        "";
      const native = (
        window as unknown as {
          NoteForgeNative?: {
            openStudyWeb?: (
              url: string,
              title: string,
              courseId: string,
              courseName: string,
            ) => void;
          };
        }
      ).NoteForgeNative;
      if (native?.openStudyWeb) {
        try {
          native.openStudyWeb(url, title, targetId ?? "", targetName);
          return;
        } catch {
          // 原生桥异常时继续走桌面端 / 浏览器降级
        }
      }
      if (!tauriRuntime) {
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      try {
        await api.openStudyWebWindow(url, title);
      } catch (error) {
        try {
          window.open(url, "_blank", "noopener,noreferrer");
        } catch {
          // ignore popup failures
        }
        showToast("error", `原生窗口打开失败，已尝试浏览器打开：${errorMessage(error)}`);
      }
    },
    [showToast, tauriRuntime, webCourses, webTargetCourseId],
  );

  const handleSendClippedToReading = useCallback(
    (title: string, content: string, sourceUrl: string) => {
      const trimmed = content.trim();
      if (!trimmed) {
        showToast("error", "剪藏内容为空");
        return;
      }
      const article = {
        id: `clipped-${Date.now().toString(36)}`,
        title: title.trim() || "网页剪藏",
        content: trimmed,
        source: `网页剪藏：${sourceUrl}`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      try {
        const raw = window.localStorage.getItem("noteforge:reading_articles:v1");
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        const list = Array.isArray(parsed)
          ? parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
          : [];
        const next = [article, ...list].slice(0, 100);
        window.localStorage.setItem("noteforge:reading_articles:v1", JSON.stringify(next));
        window.localStorage.setItem("noteforge:reading_current:v1", article.id);
      } catch {
        showToast("error", "写入精读文章失败");
        return;
      }
      setViewMode("vocab");
      setVocabSection("reading");
      setSplitMode(false);
      setSidebarOpen(false);
      showToast("success", `已把「${article.title}」送入英文精读`);
    },
    [showToast],
  );

  const handleSaveDigestNote = useCallback(
    async (title: string, markdown: string, tags: string[] = []): Promise<boolean> => {
      try {
        const target =
          webCourses[0] ??
          courses.find((course) => !course.deletedAt && !isVocabCourse(course)) ??
          null;
        if (!target) {
          showToast("error", "还没有课程，请先创建一门课程");
          return false;
        }
        const created = await api.createNote({
          courseId: target.id,
          title,
          contentMd: markdown,
          noteType: "summary",
          tags: ["学习复盘", ...tags],
        });
        setNotesRefreshKey((key) => key + 1);
        showToast("success", `复盘已保存到「${target.name}」：${created.title}`);
        return true;
      } catch (error) {
        showToast("error", `保存复盘失败：${errorMessage(error)}`);
        return false;
      }
    },
    [courses, showToast, webCourses],
  );

  const handleSendDigestToHarness = useCallback(
    async (title: string, prompt: string): Promise<boolean> => {
      try {
        const target = webCourses[0] ?? null;
        await api.createHarnessTask({
          courseId: target?.id ?? null,
          title: `学习复盘 · ${title}`,
          questionMd: prompt,
          sourceDocId: null,
          sourcePage: null,
          capturePath: null,
          flashcardIds: [],
          targetWorker: null,
        });
        handleHarnessChanged();
        return true;
      } catch (error) {
        showToast("error", `交给 Harness 失败：${errorMessage(error)}`);
        return false;
      }
    },
    [handleHarnessChanged, showToast, webCourses],
  );

  const handleUndoFlashcardReview = async (input: UndoFlashcardReviewInput): Promise<boolean> => {
    try {
      await api.undoFlashcardReview(input);
      setFlashcardsRefreshKey((key) => key + 1);
      showToast("success", "已撤销上一张评分并回到该卡");
      return true;
    } catch (error) {
      showToast("error", `撤销评分失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleReviewFlashcard = async (input: ReviewFlashcardInput): Promise<boolean> => {
    bumpUsage("review");
    try {
      await api.reviewFlashcard(input);
      setFlashcardsRefreshKey((key) => key + 1);
      showToast("success", "已记录本次复习评分");
      return true;
    } catch (error) {
      showToast("error", `复习评分失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleDeleteFlashcard = async (card: Flashcard): Promise<boolean> => {
    try {
      await api.deleteFlashcard(card.id);
      setFlashcardsRefreshKey((key) => key + 1);
      showToast("success", "已删除闪卡", {
        label: "撤销",
        onClick: async () => {
          try {
            await api.restoreFlashcard(card.id);
            setFlashcardsRefreshKey((key) => key + 1);
            showToast("success", "已恢复闪卡");
          } catch (err) {
            showToast("error", `恢复闪卡失败：${errorMessage(err)}`);
          }
        },
      });
      return true;
    } catch (error) {
      showToast("error", `删除闪卡失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleUpdateFlashcard = async (input: UpdateFlashcardInput): Promise<boolean> => {
    try {
      await api.updateFlashcard(input);
      setFlashcardsRefreshKey((key) => key + 1);
      showToast("success", "闪卡内容已更新（保留复习进度）");
      return true;
    } catch (error) {
      showToast("error", `更新闪卡失败：${errorMessage(error)}`);
      return false;
    }
  };

  useEffect(() => {
    if (!tauriRuntime || booting || bootError) {
      setDocumentsLoading(false);
      return;
    }
    let cancelled = false;
    const requestId = ++documentsRequestIdRef.current;
    const isCurrent = () => !cancelled && documentsRequestIdRef.current === requestId;
    const scopeChanged = documentsCourseRef.current !== selectedCourseId;
    documentsCourseRef.current = selectedCourseId;
    if (scopeChanged) setDocumentsLoading(true);
    api
      .listDocuments(selectedCourseId)
      .then((list) => {
        if (!isCurrent()) return;
        setDocuments(list);
        // Warm the shelf covers in the background (disk cache first, then a few
        // on-demand byte ranges) so opening 阅读 / 手写 never stalls.
        if (info?.platform !== "android" && info?.platform !== "ios") requestDocCovers(list);
      })
      .catch((error) => {
        if (isCurrent()) showToast("error", `加载文档失败：${errorMessage(error)}`);
      })
      .finally(() => {
        if (isCurrent()) setDocumentsLoading(false);
      });
    const onRefreshDocs = () => setDocumentsRefreshKey((key) => key + 1);
    window.addEventListener("noteforge:refresh-docs", onRefreshDocs);
    return () => {
      cancelled = true;
      window.removeEventListener("noteforge:refresh-docs", onRefreshDocs);
    };
  }, [tauriRuntime, booting, bootError, selectedCourseId, documentsRefreshKey, showToast, info?.platform]);

  // 首页「课程空间 · 快捷选课」需要每门课的教材数量：这里单独拉一份全量文档
  // （api.listDocuments(null)），不随 selectedCourseId 变化，也不影响 documents 书架。
  useEffect(() => {
    if (!tauriRuntime || booting || bootError) {
      setHomeDocuments([]);
      return;
    }
    let cancelled = false;
    api
      .listDocuments(null)
      .then((list) => {
        if (!cancelled) setHomeDocuments(list);
      })
      .catch(() => {
        // 计数失败不影响首页其它模块
      });
    return () => {
      cancelled = true;
    };
  }, [tauriRuntime, booting, bootError, documentsRefreshKey]);

  const handleCreateDocument = async (input: CreateDocumentInput): Promise<boolean> => {
    try {
      await api.createDocument(input);
      setDocumentsRefreshKey((key) => key + 1);
      showToast("success", "已登记资料");
      return true;
    } catch (error) {
      showToast("error", `登记资料失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleDeleteDocument = async (doc: DocumentItem): Promise<boolean> => {
    try {
      await api.deleteDocument(doc.id);
      setDocumentsRefreshKey((key) => key + 1);
      showToast("success", `已删除资料「${doc.title}」`, {
        label: "撤销",
        onClick: async () => {
          try {
            await api.restoreDocument(doc.id);
            setDocumentsRefreshKey((key) => key + 1);
            showToast("success", `已恢复资料「${doc.title}」`);
          } catch (err) {
            showToast("error", `恢复资料失败：${errorMessage(err)}`);
          }
        },
      });
      return true;
    } catch (error) {
      showToast("error", `删除资料失败：${errorMessage(error)}`);
      return false;
    }
  };

  // 仅云端模式（文字同步）下，本机还没有 PDF 的文档点击后按需从 WebDAV 下载。
  const handleDownloadDocument = async (doc: DocumentItem): Promise<boolean> => {
    try {
      const res = await api.webdavDownloadDocument(doc.id);
      showToast("success", res.message);
      setDocumentsRefreshKey((key) => key + 1);
      return true;
    } catch (error) {
      showToast("error", `下载附件失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleImportFile = async (courseId: string, file: File): Promise<boolean> => {
    bumpUsage("document-import");
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      const fileType =
        ext === "pdf"
          ? "pdf"
          : ext === "epub"
            ? "epub"
            : ext === "md" || ext === "markdown"
              ? "markdown"
              : "other";
      const title = file.name.replace(/\.[^.]+$/, "") || file.name;
      const nativePath = (file as File & { path?: string }).path;
      if (nativePath) {
        await api.importDocumentPath({
          courseId,
          title,
          filePath: nativePath,
          fileType,
        });
      } else {
        if (file.size > 32 * 1024 * 1024) {
          showToast("error", "文件超过 32MB，请改用「输入本地路径」方式导入本机大文件");
          return false;
        }
        const buf = new Uint8Array(await file.arrayBuffer());
        await api.importDocumentBytes({
          courseId,
          title,
          fileName: file.name,
          fileType,
          bytes: buf,
        });
      }
      setDocumentsRefreshKey((key) => key + 1);
      showToast("success", `已导入「${file.name}」`);
      return true;
    } catch (error) {
      showToast("error", `导入文件失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleCreateScratchpad = async (courseId: string, title: string): Promise<boolean> => {
    return handleCreateDocument({
      courseId,
      title,
      filePath: `scratch://${Date.now()}`,
      fileType: "other",
      pageCount: 20,
    });
  };

  const handleCreateExcerpt = async (input: CreateExcerptInput): Promise<boolean> => {
    bumpUsage("excerpt-create");
    try {
      await api.createExcerpt(input);
      showToast("success", "已保存摘录");
      return true;
    } catch (error) {
      showToast("error", `保存摘录失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleOcrImage = async (imagePath: string): Promise<string | null> => {
    try {
      const text = await api.ocrImageLocal(imagePath);
      showToast("success", "本机离线 OCR 识别完成");
      return text;
    } catch (error) {
      showToast("error", `OCR 识别失败：${errorMessage(error)}`);
      return null;
    }
  };

  const handleLoadExcerpts = useCallback(
    async (documentId: string): Promise<ExcerptItem[]> => {
      try {
        return await api.listExcerpts(documentId);
      } catch (error) {
        showToast("error", `加载摘录失败：${errorMessage(error)}`);
        return [];
      }
    },
    [showToast],
  );

  const handleDeleteExcerpt = async (id: string): Promise<boolean> => {
    try {
      await api.deleteExcerpt(id);
      showToast("success", "已删除摘录，可在「设置 → 数据与回收站」恢复");
      return true;
    } catch (error) {
      showToast("error", `删除摘录失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleExcerptToNote = async (
    courseId: string,
    title: string,
    contentMd: string,
    documentId: string,
  ): Promise<boolean> => {
    const ok = await handleCreateNote({
      courseId,
      title,
      contentMd,
      noteType: "note",
      documentId,
    });
    if (ok) setActiveTab("notes");
    return ok;
  };

  // NF-069: screenshot notes are image-only, so OCR is the only way to make them
  // findable by 全文检索. Runs locally (Windows OCR), one shot, idempotent.
  const handleBackfillClipOcr = async (): Promise<string | null> => {
    if (clipOcrBackfilling) return null;
    setClipOcrBackfilling(true);
    try {
      const res = await api.backfillClipOcr();
      setNotesRefreshKey((key) => key + 1);
      const changed = res.excerptsFilled + res.notesFilled;
      const summary =
        changed > 0
          ? `已识别 ${res.notesFilled} 篇截图笔记、${res.excerptsFilled} 条图片摘录的文字，现在可以检索到${res.failed > 0 ? `（${res.failed} 张识别失败）` : ""}`
          : `没有需要补文字的截图${res.failed > 0 ? `（${res.failed} 张识别失败，可能是图片里没有文字）` : ""}`;
      showToast(changed > 0 ? "success" : "info", summary);
      return summary;
    } catch (error) {
      const message = `截图文字识别失败：${errorMessage(error)}`;
      showToast("error", message);
      return message;
    } finally {
      setClipOcrBackfilling(false);
    }
  };

  const handleSelfTest = async () => {
    if (testRunning) return;
    setTestRunning(true);
    try {
      const result = await api.selfTest();
      setReport(result);
      if (result.ok) {
        try {
          setInfo(await api.systemInfo());
        } catch {
          // The self-test result is still valid even if the stat refresh fails.
        }
        showToast("success", `数据库自检通过（${result.durationMs} ms）`);
      } else {
        showToast("error", result.summary);
      }
    } catch (error) {
      showToast("error", `自检执行失败：${errorMessage(error)}`);
    } finally {
      setTestRunning(false);
    }
  };

  const handleBackupDatabase = async () => {
    bumpUsage("export");
    if (backingUp) return;
    setBackingUp(true);
    try {
      const res = await api.backupDatabase();
      const parts = [`${formatBytes(res.bytes)}`, `含 ${res.attachmentCount} 个附件`];
      if (res.clipCount > 0) parts.push(`截图 ${res.clipCount}`);
      if (res.inkCount > 0) parts.push(`手写 ${res.inkCount}`);
      if (res.reusedCount > 0) parts.push(`复用 ${res.reusedCount} 个未变文件`);
      showToast("success", `已创建完整迁移备份至 ${res.path}（${parts.join("，")}）`);
    } catch (error) {
      showToast("error", `本地备份失败：${errorMessage(error)}`);
    } finally {
      setBackingUp(false);
    }
  };

  const handleVerifyBackup = async (fileName: string): Promise<BackupVerifyReport> => {
    try {
      const res = await api.verifyBackup(fileName);
      if (res.ok) {
        showToast(
          "success",
          `备份校验通过：${res.checkedFiles} 个文件（${formatBytes(res.checkedBytes)}）完整无损`,
        );
      } else {
        showToast(
          "error",
          `备份校验失败（${res.problems.length} 项）：${res.problems[0] ?? "未知问题"}`,
        );
      }
      return res;
    } catch (error) {
      showToast("error", `校验备份失败：${errorMessage(error)}`);
      throw error;
    }
  };

  const handlePruneBackups = async (keepN: number, dryRun: boolean): Promise<PruneReport> => {
    try {
      const res = await api.pruneBackups(keepN, dryRun);
      if (!dryRun) {
        if (res.problems.length > 0) {
          showToast("error", `清理旧备份时出现问题：${res.problems[0]}`);
        } else {
          showToast(
            "success",
            `已清理 ${res.removed.length} 份旧备份，释放约 ${formatBytes(res.freedBytes)}（保留最近 ${res.keepN} 份）`,
          );
        }
      }
      return res;
    } catch (error) {
      showToast("error", `清理旧备份失败：${errorMessage(error)}`);
      throw error;
    }
  };

  const handleRestoreBackup = async (fileName: string) => {
    try {
      const res = await api.restoreBackup(fileName);
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      bumpAll();
      showToast(
        "success",
        `已从 ${fileName} 恢复（还原 ${res.attachmentCount} 个附件；恢复前快照已保存至 ${res.safetyBackupPath}）`,
      );
    } catch (error) {
      showToast("error", `恢复备份失败：${errorMessage(error)}`);
    }
  };

  const handleNoteRestored = async (restored: Note) => {
    try {
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      setNotesRefreshKey((key) => key + 1);
      showToast("success", `已恢复到历史版本「${restored.title}」`);
    } catch (error) {
      showToast("error", `刷新恢复结果失败：${errorMessage(error)}`);
    }
  };

  const handleDataChanged = async () => {
    try {
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      bumpAll();
    } catch {
      // The panel that triggered the change already showed its own result/notice.
    }
  };

  const handleExportMarkdown = async () => {
    bumpUsage("export");
    if (exporting) return;
    setExporting(true);
    try {
      const res = await api.exportMarkdown(selectedCourseId);
      const blob = new Blob([res.markdown], { type: "text/markdown;charset=utf-8" });
      const saved = await saveExportBlob(
        blob,
        `noteforge-export-${new Date().toISOString().slice(0, 10)}.md`,
      );
      if (saved.cancelled) return;
      showToast("success", `已导出 ${res.courseCount} 门课程、${res.noteCount} 篇笔记`);
    } catch (error) {
      showToast("error", `导出 Markdown 失败：${errorMessage(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const handleExportSprintPack = async () => {
    bumpUsage("export");
    if (exporting) return;
    setExporting(true);
    try {
      const res = await api.exportExamSprintPack(selectedCourseId);
      const blob = new Blob([res.markdown], { type: "text/markdown;charset=utf-8" });
      const saved = await saveExportBlob(
        blob,
        `noteforge-exam-sprint-${new Date().toISOString().slice(0, 10)}.md`,
      );
      if (saved.cancelled) return;
      showToast("success", `已生成考前急救包（含 ${res.noteCount} 条重点/错题）`);
    } catch (error) {
      showToast("error", `生成考前急救包失败：${errorMessage(error)}`);
    } finally {
      setExporting(false);
    }
  };

  const handleExportSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const bundle = await api.exportSyncBundle();
      const blob = new Blob([JSON.stringify(bundle, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const saved = await saveExportBlob(
        blob,
        `noteforge-sync-${new Date().toISOString().slice(0, 10)}.json`,
      );
      if (saved.cancelled) return;
      showToast(
        "success",
        `已导出同步包（课程 ${bundle.courses.length}、笔记 ${bundle.notes.length}、闪卡 ${bundle.flashcards.length}、复习日志 ${bundle.cardReviewLogs.length}，另含文档记录、摘录与手写/高亮批注；不含附件文件本体与 AI 对话）`,
      );
    } catch (error) {
      showToast("error", `导出同步包失败：${errorMessage(error)}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleImportSync = async (file: File) => {
    if (syncing) return;
    setSyncing(true);
    try {
      const text = await file.text();
      const bundle = JSON.parse(text) as SyncBundle;
      const report = await api.importSyncBundle(bundle);
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      bumpAll();
      const changed =
        report.coursesInserted +
        report.coursesUpdated +
        report.notesInserted +
        report.notesUpdated +
        report.flashcardsInserted +
        report.flashcardsUpdated;
      showToast(
        "success",
        `同步完成：合并 ${changed} 条变更，记录 ${report.reviewLogsInserted} 条复习日志，跳过 ${report.skippedOlder} 条旧版本`,
      );
    } catch (error) {
      showToast("error", `导入同步包失败：${errorMessage(error)}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleAutoSyncChange = useCallback((enabled: boolean) => {
    setAutoSyncEnabledState(enabled);
    setAutoSyncEnabled(enabled);
    setAutoSyncStatus({
      state: "idle",
      text: enabled ? "已开启，将每 45 秒自动双向同步" : "已关闭",
    });
  }, []);

  const dataChangedRef = useRef(handleDataChanged);
  dataChangedRef.current = handleDataChanged;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  // Automatic two-way sync (every 45s while the app is in foreground):
  // desktop serves its live snapshot through the built-in hub; Android pulls /
  // pushes via the native bridge. Manual "立即全量同步" shares the same runner.
  useEffect(() => {
    if (!tauriRuntime || booting || bootError || !autoSyncEnabled) return;
    let cancelled = false;
    let running = false;
    // After a failed auto sync (server unreachable, wrong address…), back off so the
    // status chip keeps showing the error instead of flipping back to “正在同步…”
    // every 15 seconds while each attempt burns its connect timeout.
    let retryAfter = 0;
    const formatTime = () =>
      new Date().toLocaleTimeString("zh-CN", { hour12: false });
    const tick = async () => {
      if (cancelled || running || document.visibilityState === "hidden") return;
      if (Date.now() < retryAfter) return;
      running = true;
      try {
        const cfg = await api.getWebDavConfig();
        if (cancelled) return;
        if (!cfg.url.trim()) {
          const lanCfg = await api.getLanClientConfig().catch(() => ({ url: "" }));
          if (cancelled) return;
          if (!lanCfg.url.trim()) {
            setAutoSyncStatus({ state: "idle", text: "尚未配置云端或局域网同步地址" });
            return;
          }
        }
        setAutoSyncStatus((prev) =>
          prev?.state === "syncing" ? prev : { state: "syncing", text: "正在同步…" },
        );
        const res = await runSyncNow();
        if (cancelled) return;
        setAutoSyncStatus({
          state: "ok",
          text: `${formatTime()} ${res.dataChanged ? res.message : "已是最新"}`,
        });
        if (res.dataChanged) {
          await dataChangedRef.current();
          showToastRef.current("success", `已同步新数据：${res.message}`);
        }
      } catch (error) {
        if (!cancelled) {
          retryAfter = Date.now() + 60_000;
          setAutoSyncStatus({ state: "error", text: `${errorDetail(error)}（1 分钟后重试）` });
        }
      } finally {
        running = false;
      }
    };
    // 45s cadence: a public WebDAV server adds ~1-2s of network round-trips per
    // sync, so 15s kept the sync worker almost permanently busy.
    const initialTimer = window.setTimeout(() => void tick(), 2500);
    const interval = window.setInterval(() => void tick(), 45_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [tauriRuntime, booting, bootError, autoSyncEnabled]);

  // Desktop listens for bundles pushed by Android and refreshes the current UI.
  useEffect(() => {
    if (!tauriRuntime || info?.platform === "android") return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<{
      coursesInserted: number;
      coursesUpdated: number;
      notesInserted: number;
      notesUpdated: number;
      flashcardsInserted: number;
      flashcardsUpdated: number;
      changedRows?: number;
    }>("nf-lan-imported", (event) => {
      if (disposed) return;
      const report = event.payload;
      const changed =
        report.changedRows && report.changedRows > 0
          ? report.changedRows
          : report.coursesInserted +
            report.coursesUpdated +
            report.notesInserted +
            report.notesUpdated +
            report.flashcardsInserted +
            report.flashcardsUpdated;
      void dataChangedRef.current();
      showToastRef.current(
        "success",
        changed > 0
          ? `平板已同步到电脑：合并 ${changed} 条变更`
          : "平板已同步到电脑，已刷新最新数据",
      );
    })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => {
        // event bridge unavailable (e.g. browser preview) — manual sync still works.
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [tauriRuntime, info?.platform]);

  if (!tauriRuntime) {
    return <BrowserNotice />;
  }

  if (booting) {
    return (
      <div className="paper-canvas flex min-h-dvh flex-col items-center justify-center gap-4 px-4">
        <LogoMark className="h-14 w-14 animate-pulse-soft rounded-2xl shadow-lift" />
        <div className="text-center">
          <p className="font-display text-lg font-bold text-ink-900">正在打开本地数据库…</p>
          <p className="mt-1 text-xs text-ink-400">正在准备本地学习空间与索引…</p>
        </div>
        <LoaderIcon className="h-5 w-5 animate-spin text-ink-400" />
      </div>
    );
  }

  if (bootError && !info) {
    return (
      <div className="paper-canvas flex min-h-dvh items-center justify-center px-4 py-10">
        <div className="card w-full max-w-lg p-6 text-center sm:p-8">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-vermilion-500/[0.12] text-vermilion-600">
            <AlertTriangleIcon className="h-6 w-6" />
          </span>
          <h1 className="mt-4 font-display text-xl font-bold text-ink-900">
            本地数据库启动失败
          </h1>
          <p className="mt-2 break-words text-sm leading-relaxed text-ink-500">{bootError}</p>
          <p className="mt-2 text-body leading-relaxed text-ink-400">
            请检查应用数据目录的写入权限后重试。数据库文件位于应用专属数据目录，不会写入系统敏感位置。
          </p>
          <button
            type="button"
            onClick={() => setBootAttempt((attempt) => attempt + 1)}
            className="btn-primary mx-auto mt-5 !px-5"
          >
            <RefreshIcon className="h-4 w-4" />
            重新尝试
          </button>
        </div>
      </div>
    );
  }

  const totalNotes = info?.noteCount ?? 0;
  const activeCourseName =
    courses.find((c) => c.id === selectedCourseId)?.name ?? "全部课程";
  // Only hand the request to the flashcards panel once the list it will queue
  // (all courses, due-only or all cards for study-ahead) has actually arrived —
  // avoids opening an empty or stale queue.
  // NF-060: non-due totals tell "no cards at all" apart from "none due today".
  const scopeAllCards =
    todayLoading || flashcardsLoadedScope === null
      ? undefined
      : allFlashcards.filter(
          (card) => selectedCourseId === null || card.courseId === selectedCourseId,
        );
  const scopeCardTotal = scopeAllCards?.length;
  const globalCardTotal = todayLoading || flashcardsLoadedScope === null ? undefined : allFlashcards.length;

  const todayStudyRequest =
    selectedCourseId === null &&
    flashcardsLoadedScope === reviewScopeKey(dueOnly)
      ? studyRequest
      : 0;

  return (
    <div className="paper-canvas flex h-dvh flex-col overflow-hidden">
      <TopBar
        info={info}
        online={Boolean(info) && !bootError}
        viewMode={viewMode}
        onExitToHome={handleExitToHome}
        activeTab={activeTab}
        onTabChange={(tab) => {
          if (tab === "home") {
            handleExitToHome();
            return;
          }
          setViewMode("course");
          setActiveTab(tab);
          if (splitMode) {
            if (tab === "notes" || tab === "ai") {
              setSplitRightTab(tab);
            } else if (tab === "flashcards") {
              setSplitMode(false);
            }
          }
        }}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((open) => !open)}
        compactSidebar={sidebarOverlay}
        splitMode={splitMode}
        onToggleSplitMode={() => {
          const next = !splitMode;
          setSplitMode(next);
          // 进入书外分屏时自动收起左侧课程栏，把宽度留给「左书 + 右协同面板」。
          if (next) setSidebarOpen(false);
        }}
        onOpenTools={() => setToolsOpen(true)}
        onQuickSearch={() => {
          setViewMode("course");
          setSplitMode(false);
          if (
            selectedCourseId &&
            courses.some((course) => course.id === selectedCourseId && isVocabCourse(course))
          ) {
            setSelectedCourseId(null);
          }
          setActiveTab("notes");
          window.setTimeout(() => {
            document.getElementById("note-search-input")?.focus();
          }, 0);
        }}
        courseName={activeCourseName}
        flashcardCount={flashcards.length}
        documentCount={documents.length}
        harnessOpenCount={countOpenHarnessTasks(harnessTasks)}
        onOpenHarness={() => openHarness("queue")}
        onOpenTimetable={() => openTimetable("grid")}
        onOpenWeb={() => {
          setViewMode("web");
          setSplitMode(false);
          setSidebarOpen(false);
        }}
        theme={resolvedTheme}
        onToggleTheme={handleToggleTheme}
      />

      {bootError && info && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-vermilion-500/25 bg-vermilion-500/[0.08] px-4 py-2 text-xs text-vermilion-600">
          <span>刷新状态时遇到问题：{bootError}</span>
          <button
            type="button"
            onClick={() => setBootAttempt((attempt) => attempt + 1)}
            className="font-semibold underline underline-offset-2"
          >
            重新加载
          </button>
        </div>
      )}

      {reminderDecision.show && (
        <div
          role="status"
          data-testid="reminder-banner"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-400/15 px-4 py-2 text-xs text-amber-900"
        >
          <span className="flex min-w-0 items-center gap-1.5 font-medium">
            <BellIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              到复习时间了（{reminder.time}）：今天的计划还有 {reminderDecision.remaining} 张没完成。
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="reminder-start"
              onClick={() => handleStartTodayReview(studyStats.dueNow > 0)}
              className="rounded-lg bg-ink-900 px-2.5 py-1 text-meta font-semibold text-paper-50 transition hover:bg-ink-800"
            >
              去复习
            </button>
            <button
              type="button"
              data-testid="reminder-dismiss"
              onClick={handleDismissReminder}
              className="rounded-lg border border-amber-500/40 bg-paper-50/70 px-2.5 py-1 text-meta font-semibold text-amber-900 transition hover:bg-paper-50"
            >
              今天不再提醒
            </button>
          </span>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {viewMode === "course" && sidebarOpen && (
          <>
            {sidebarOverlay && (
              <div
                aria-hidden="true"
                data-testid="sidebar-backdrop"
                onClick={() => setSidebarOpen(false)}
                className="fixed inset-0 z-[35] bg-ink-900/50 backdrop-blur-sm"
              />
            )}
            <aside
              aria-label="课程侧边栏"
              className={
                sidebarOverlay
                  ? "nf-no-scrollbar fixed inset-y-0 left-0 z-40 w-80 max-w-[85vw] shrink-0 overflow-y-auto border-r border-ink-900/10 bg-paper-100/95 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-2xl backdrop-blur-md"
                  : "nf-no-scrollbar w-80 shrink-0 overflow-y-auto border-r border-ink-900/10 bg-paper-100/70 p-4"
              }
            >
              <CoursePanel
                courses={courses}
                selectedCourseId={selectedCourseId}
                totalNotes={totalNotes}
                onSelect={(id) => {
                  handleSelectCourse(id);
                  if (sidebarOverlay) setSidebarOpen(false);
                }}
                onCreate={handleCreateCourse}
                onCycleStatus={handleCycleStatus}
                onDelete={handleDeleteCourse}
                onSeed={handleSeed}
              />
            </aside>
          </>
        )}

        <main className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-5 lg:p-6">
          <div
            className={`mx-auto ${
              viewMode === "home"
                ? "max-w-[1640px]"
                : viewMode !== "course"
                  ? "max-w-6xl"
                  : splitMode
                    ? "max-w-[1440px]"
                    : "max-w-5xl"
            }`}
          >
            {viewMode === "course" && !splitMode && activeTab === "notes" && (
              <>
                <TodayBar
                  stats={todayBarStats}
                  courseName={selectedCourse?.name ?? null}
                  loading={todayLoading}
                  onStartReview={handleStartScopedTodayReview}
                  onOpenFlashcards={handleOpenFlashcards}
                  onChangeDailyGoal={handleChangeDailyGoal}
                  reviewStats={reviewStats}
                  nextClass={nextClassToday}
                  onJumpToClass={handleJumpToTimetableCourse}
                  onOpenTimetable={() => openTimetable("grid")}
                />
                <DeadlineStrip
                  courses={courses}
                  deadlines={deadlines}
                  loading={deadlinesLoading}
                  selectedCourseId={selectedCourseId}
                  onAdd={handleCreateDeadline}
                  onToggle={handleToggleDeadline}
                  onDelete={handleDeleteDeadline}
                />
              </>
            )}
            {viewMode === "home" ? (
              <HomePage
                timetableConfig={timetableConfig}
                courses={courses}
                documents={homeDocuments}
                documentsLoading={documentsLoading}
                flashcards={allFlashcards}
                deadlines={deadlines}
                now={reminderNow}
                onOpenTimetable={openTimetable}
                onEnterCourse={handleJumpToTimetableCourse}
                onBindCourse={handleBindTimetableCourse}
                onCreateAndBindCourse={handleCreateAndBindTimetableCourse}
                onOpenCourse={handleOpenHomeCourse}
                onCreateCourse={handleCreateHomeCourse}
                onStartVocab={() => void handleStartHomeVocab()}
                onStartReview={handleStartHomeReview}
                onOpenDeadlines={handleOpenHomeDeadlines}
                unmasteredMistakeCount={homeMistakeNotes.length}
                onOpenMistakePractice={() => setMistakePracticeOpen(true)}
                onOpenWeb={() => {
                  setViewMode("web");
                  setSplitMode(false);
                  setSidebarOpen(false);
                }}
                onOpenWebUrl={(url, title) => void handleOpenStudyWeb(url, title)}
                notes={homeNotes}
                onSaveDigestNote={handleSaveDigestNote}
                onSendDigestToHarness={handleSendDigestToHarness}
                onToast={showToast}
              />
            ) : viewMode === "vocab" ? (
              <div className="space-y-3" data-testid="vocab-center">
                <div className="card flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-600/10 text-emerald-700">
                      <BookOpenIcon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="font-display text-lg font-bold leading-tight text-ink-900">
                        单词本中心
                      </h2>
                      <p className="text-meta text-ink-400">
                        背单词与英文精读都在这里，和课程空间互不干扰
                      </p>
                    </div>
                  </div>
                  <div
                    role="tablist"
                    aria-label="单词本子页签"
                    className="flex gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50/80 p-0.5"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={vocabSection === "practice"}
                      data-testid="vocab-tab-practice"
                      onClick={() => setVocabSection("practice")}
                      className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                        vocabSection === "practice"
                          ? "bg-ink-900 text-paper-50 shadow-sm"
                          : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
                      }`}
                    >
                      背单词
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={vocabSection === "reading"}
                      data-testid="vocab-tab-reading"
                      onClick={() => setVocabSection("reading")}
                      className={`min-h-[36px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                        vocabSection === "reading"
                          ? "bg-ink-900 text-paper-50 shadow-sm"
                          : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
                      }`}
                    >
                      英文精读
                    </button>
                  </div>
                </div>
                {vocabSection === "practice" ? (
                  <FlashcardPanel
                    key="vocab-practice"
                    courses={courses}
                    selectedCourseId={selectedCourseId}
                    flashcards={flashcards}
                    loading={flashcardsLoading}
                    dueOnly={dueOnly}
                    onToggleDueOnly={setDueOnly}
                    onCreateFlashcard={handleCreateFlashcard}
                    onCreateFlashcards={handleCreateFlashcards}
                    onUpdateFlashcard={handleUpdateFlashcard}
                    onReviewFlashcard={handleReviewFlashcard}
                    onUndoReview={handleUndoFlashcardReview}
                    onDeleteFlashcard={handleDeleteFlashcard}
                    studyRequest={0}
                    createRequest={flashcardCreatePending ? flashcardCreateRequest : 0}
                    onSubmitCreateRequestHandled={handleCreateRequestHandled}
                    scopeTotalCount={scopeCardTotal}
                    allScopeCards={scopeAllCards}
                    allCards={allFlashcards}
                    allCardsLoading={todayLoading}
                    onEnsureVocabCourse={ensureVocabCourse}
                    totalCardCount={globalCardTotal}
                    focusCardRequest={flashcardFocusRequest}
                    onOpenHarness={() => openHarness("flashcards")}
                    onOpenDocPage={handleOpenDocPage}
                    forceVocabTrack
                  />
                ) : (
                  <ArticleReaderPanel
                    cards={allFlashcards}
                    courses={courses}
                    documents={homeDocuments}
                    onCreateFlashcard={handleCreateFlashcard}
                    onEnsureVocabCourse={ensureVocabCourse}
                    onToast={showToast}
                  />
                )}
              </div>
            ) : viewMode === "web" ? (
              <WebHubPanel
                courses={webCourses}
                targetCourseId={webTargetCourseId}
                onTargetCourseChange={handleWebTargetCourseChange}
                onOpenWeb={handleOpenStudyWeb}
                onToast={showToast}
                onDataChanged={handleReaderDataChanged}
                onHarnessChanged={handleHarnessChanged}
                onSendToReading={handleSendClippedToReading}
              />
            ) : splitMode ? (
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
                <div className="min-w-0">
                  <DocumentPanel
                    courses={courses}
                    selectedCourseId={selectedCourseId}
                    documents={documents}
                    loading={documentsLoading}
                    platform={info?.platform}
                    splitMode={true}
                    onOpenCourses={() => setSidebarOpen(true)}
                    onCreateDocument={handleCreateDocument}
                    onImportFile={handleImportFile}
                    onCreateScratchpad={handleCreateScratchpad}
                    onDeleteDocument={handleDeleteDocument}
                    onCreateExcerpt={handleCreateExcerpt}
                    onOcrImage={handleOcrImage}
                    onExcerptToNote={handleExcerptToNote}
                    onLoadExcerpts={handleLoadExcerpts}
                    onDeleteExcerpt={handleDeleteExcerpt}
                    onCreateFlashcard={handleCreateFlashcard}
                    onDownloadDocument={handleDownloadDocument}
                    readerRequest={readerRequest}
                    onReaderOpenChange={handleReaderOpenChange}
                    onDataChanged={handleReaderDataChanged}
                    onToast={showToast}
                    onHarnessChanged={handleHarnessChanged}
                    onEnsureVocabCourse={ensureVocabCourse}
                    notes={notes}
                    flashcards={allFlashcards}
                    aiRefreshKey={aiRefreshKey}
                    onSaveAsNote={async (courseId, title, contentMd) =>
                      handleCreateNote({ courseId, title, contentMd, noteType: "summary" })
                    }
                    onSaveAsFlashcard={async (courseId, frontMd, backMd) =>
                      handleCreateFlashcard({ courseId, frontMd, backMd, sourceType: "qa" })
                    }
                    onSendToHarness={handleSendQuestionToHarness}
                    onReviewFlashcard={handleReviewFlashcard}
                    onOpenHarness={() => openHarness("queue")}
                  />
                </div>
                <div className="min-w-0 space-y-3">
                  <div className="flex items-center justify-between gap-2 rounded-2xl border border-ink-900/10 bg-paper-50/80 px-3 py-2">
                    <span className="text-xs font-semibold text-ink-500">右侧协同面板</span>
                    <div className="flex gap-1 rounded-xl bg-ink-900/[0.05] p-0.5">
                      <button
                        type="button"
                        onClick={() => setSplitRightTab("notes")}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                          splitRightTab === "notes"
                            ? "bg-paper-50 text-ink-900 shadow-sm"
                            : "text-ink-500 hover:text-ink-800"
                        }`}
                      >
                        笔记
                      </button>
                      <button
                        type="button"
                        onClick={() => setSplitRightTab("ai")}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                          splitRightTab === "ai"
                            ? "bg-paper-50 text-ink-900 shadow-sm"
                            : "text-ink-500 hover:text-ink-800"
                        }`}
                      >
                        AI 助教
                      </button>
                    </div>
                  </div>
                  {splitRightTab === "notes" ? (
                    <NotePanel
                      courses={courses}
                      notes={notes}
                      searchHits={searchHits}
                      extraHits={workspaceHits}
                      selectedCourseId={selectedCourseId}
                      notesLoading={notesLoading}
                      searchLoading={searchLoading}
                      searchQuery={searchQuery}
                      onSearchQueryChange={setSearchQuery}
                      onSelectCourse={handleSelectCourse}
                      onCreateNote={handleCreateNote}
                      onUpdateNote={handleUpdateNote}
                      onDeleteNote={handleDeleteNote}
                      onCreateFlashcard={handleCreateFlashcard}
                      onReviewFlashcard={handleReviewFlashcard}
                      onNoteRestored={handleNoteRestored}
                      flashcards={allFlashcards}
                      onOpenExtraHit={handleOpenExtraHit}
                      onOpenDocPage={handleOpenDocPage}
                      onToast={showToast}
                    />
                  ) : (
                    <AiPanel
                      courses={courses}
                      selectedCourseId={selectedCourseId}
                      platform={info?.platform}
                      refreshKey={aiRefreshKey}
                      onSaveAsNote={async (courseId, title, contentMd) => {
                        const ok = await handleCreateNote({
                          courseId,
                          title,
                          contentMd,
                          noteType: "summary",
                        });
                        if (ok) setSplitRightTab("notes");
                        return ok;
                      }}
                      onSaveAsFlashcard={async (courseId, frontMd, backMd) => {
                        const ok = await handleCreateFlashcard({
                          courseId,
                          frontMd,
                          backMd,
                          sourceType: "qa",
                        });
                        return ok;
                      }}
                      onSendToHarness={handleSendQuestionToHarness}
                    />
                  )}
                </div>
              </div>
            ) : activeTab === "notes" ? (
              <NotePanel
                courses={courses}
                notes={notes}
                searchHits={searchHits}
                extraHits={workspaceHits}
                selectedCourseId={selectedCourseId}
                notesLoading={notesLoading}
                searchLoading={searchLoading}
                searchQuery={searchQuery}
                onSearchQueryChange={setSearchQuery}
                onSelectCourse={handleSelectCourse}
                onCreateNote={handleCreateNote}
                onUpdateNote={handleUpdateNote}
                onDeleteNote={handleDeleteNote}
                onCreateFlashcard={handleCreateFlashcard}
                onReviewFlashcard={handleReviewFlashcard}
                onNoteRestored={handleNoteRestored}
                flashcards={allFlashcards}
                onOpenExtraHit={handleOpenExtraHit}
                onOpenDocPage={handleOpenDocPage}
                onToast={showToast}
              />
            ) : activeTab === "flashcards" ? (
              <FlashcardPanel
                courses={courses}
                selectedCourseId={selectedCourseId}
                flashcards={flashcards}
                loading={flashcardsLoading}
                dueOnly={dueOnly}
                onToggleDueOnly={setDueOnly}
                onCreateFlashcard={handleCreateFlashcard}
                onCreateFlashcards={handleCreateFlashcards}
                onUpdateFlashcard={handleUpdateFlashcard}
                onReviewFlashcard={handleReviewFlashcard}
                onUndoReview={handleUndoFlashcardReview}
                onDeleteFlashcard={handleDeleteFlashcard}
                studyRequest={todayStudyRequest}
                createRequest={flashcardCreatePending ? flashcardCreateRequest : 0}
                onSubmitCreateRequestHandled={handleCreateRequestHandled}
                scopeTotalCount={scopeCardTotal}
                allScopeCards={scopeAllCards}
                allCards={allFlashcards}
                allCardsLoading={todayLoading}
                onEnsureVocabCourse={ensureVocabCourse}
                totalCardCount={globalCardTotal}
                focusCardRequest={flashcardFocusRequest}
                onOpenHarness={() => openHarness("flashcards")}
                onOpenDocPage={handleOpenDocPage}
              />
            ) : activeTab === "documents" ? (
              <DocumentPanel
                courses={courses}
                selectedCourseId={selectedCourseId}
                documents={documents}
                loading={documentsLoading}
                platform={info?.platform}
                onOpenCourses={() => setSidebarOpen(true)}
                onCreateDocument={handleCreateDocument}
                onImportFile={handleImportFile}
                onCreateScratchpad={handleCreateScratchpad}
                onDeleteDocument={handleDeleteDocument}
                onCreateExcerpt={handleCreateExcerpt}
                onOcrImage={handleOcrImage}
                onExcerptToNote={handleExcerptToNote}
                onLoadExcerpts={handleLoadExcerpts}
                onDeleteExcerpt={handleDeleteExcerpt}
                onCreateFlashcard={handleCreateFlashcard}
                onDownloadDocument={handleDownloadDocument}
                readerRequest={readerRequest}
                onReaderOpenChange={handleReaderOpenChange}
                onDataChanged={handleReaderDataChanged}
                onToast={showToast}
                onHarnessChanged={handleHarnessChanged}
                onEnsureVocabCourse={ensureVocabCourse}
                notes={notes}
                flashcards={allFlashcards}
                aiRefreshKey={aiRefreshKey}
                onSaveAsNote={async (courseId, title, contentMd) =>
                  handleCreateNote({ courseId, title, contentMd, noteType: "summary" })
                }
                onSaveAsFlashcard={async (courseId, frontMd, backMd) =>
                  handleCreateFlashcard({ courseId, frontMd, backMd, sourceType: "qa" })
                }
                onSendToHarness={handleSendQuestionToHarness}
                onReviewFlashcard={handleReviewFlashcard}
                onOpenHarness={() => openHarness("queue")}
              />
            ) : (
              <AiPanel
                courses={courses}
                selectedCourseId={selectedCourseId}
                platform={info?.platform}
                refreshKey={aiRefreshKey}
                onSaveAsNote={async (courseId, title, contentMd) => {
                  const ok = await handleCreateNote({
                    courseId,
                    title,
                    contentMd,
                    noteType: "summary",
                  });
                  if (ok) setActiveTab("notes");
                  return ok;
                }}
                onSaveAsFlashcard={async (courseId, frontMd, backMd) => {
                  const ok = await handleCreateFlashcard({
                    courseId,
                    frontMd,
                    backMd,
                    sourceType: "qa",
                  });
                  return ok;
                }}
                onSendToHarness={handleSendQuestionToHarness}
              />
            )}
          </div>
        </main>
      </div>

      {toolsOpen && (
        <SettingsModal
          info={info}
          report={report}
          testRunning={testRunning}
          onRunSelfTest={handleSelfTest}
          onBackfillClipOcr={handleBackfillClipOcr}
          backfillingOcr={clipOcrBackfilling}
          onClose={() => setToolsOpen(false)}
          onBackupDatabase={handleBackupDatabase}
          onListBackups={api.listBackups}
          onRestoreBackup={handleRestoreBackup}
          onVerifyBackup={handleVerifyBackup}
          onPruneBackups={handlePruneBackups}
          onExportMarkdown={handleExportMarkdown}
          onExportSprintPack={handleExportSprintPack}
          backingUp={backingUp}
          exporting={exporting}
          onExportSync={handleExportSync}
          onImportSync={handleImportSync}
          syncing={syncing}
          onSyncCompleted={handleDataChanged}
          platform={info?.platform}
          autoSyncEnabled={autoSyncEnabled}
          onAutoSyncChange={handleAutoSyncChange}
          autoSyncStatus={autoSyncStatus}
          courses={courses}
          selectedCourseId={selectedCourseId}
          onChanged={handleDataChanged}
          themeMode={themeMode}
          onThemeModeChange={handleThemeModeChange}
          fontScale={fontScale}
          onFontScaleChange={handleFontScaleChange}
          reminder={reminder}
          onReminderChange={handleReminderChange}
          onReplayOnboarding={handleReplayOnboarding}
        />
      )}

      {harnessOpen && (
        <HarnessPanel
          tasks={harnessTasks}
          courses={courses}
          selectedCourseId={selectedCourseId}
          flashcards={allFlashcards}
          initialSection={harnessSection}
          onRefresh={async () => {
            await refreshHarnessTasks();
          }}
          onChanged={handleHarnessChanged}
          onOpenNote={(noteId) => void handleOpenHarnessNote(noteId)}
          onToast={showToast}
          onClose={() => setHarnessOpen(false)}
        />
      )}

      {timetableOpen && (
        <TimetableModal
          config={timetableConfig}
          courses={courses}
          onSaveConfig={handleSaveTimetable}
          onEnsureCourses={handleEnsureTimetableCourses}
          onJumpToCourse={handleJumpToTimetableCourse}
          onClose={() => setTimetableOpen(false)}
          initialMode={timetableInitialMode}
        />
      )}

      {mistakePracticeOpen && (
        <MistakePracticeModal
          notes={homeMistakeNotes}
          courses={courses}
          flashcards={allFlashcards}
          onCreateFlashcard={handleCreateFlashcard}
          onReviewFlashcard={handleReviewFlashcard}
          onUpdateNote={handleUpdateNote}
          onOpenDocPage={handleOpenDocPage}
          onToast={showToast}
          onClose={() => setMistakePracticeOpen(false)}
        />
      )}

      {onboardingOpen && <OnboardingModal onClose={handleCloseOnboarding} />}

      {/* 专注计时浮窗：切到课程 / 单词本 / 学习 Web 时番茄钟继续走，可暂停/继续或回首页 */}
      <FocusTimerDock hidden={viewMode === "home"} onOpenHome={handleExitToHome} />

      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}

function BrowserNotice() {
  return (
    <div className="paper-canvas flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="card w-full max-w-lg p-6 text-center sm:p-8">
        <LogoMark className="mx-auto h-14 w-14 rounded-2xl shadow-lift" />
        <p className="mt-4 text-meta font-bold uppercase tracking-[0.22em] text-amber-600">
          NoteForge · 知枢
        </p>
        <h1 className="mt-2 font-display text-2xl font-bold text-ink-900">
          请在 Tauri 容器中打开
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-ink-500">
          当前页面运行在普通浏览器中，无法访问本机离线数据库。请使用桌面程序或
          Android APK，或通过下面的命令启动开发环境：
        </p>
        <div className="mt-4 space-y-2 text-left">
          <code className="block rounded-xl bg-ink-900 px-4 py-3 font-mono text-xs text-paper-50">
            npm run tauri dev
          </code>
          <code className="block rounded-xl bg-ink-900 px-4 py-3 font-mono text-xs text-paper-50">
            npm run tauri android dev
          </code>
        </div>
      </div>
    </div>
  );
}
