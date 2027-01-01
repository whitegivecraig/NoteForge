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
import { LinkedFlashcardsSyncModal } from "./components/LinkedFlashcardsSyncModal";
import { MistakePracticeModal } from "./components/MistakePracticeModal";
import {
  findLinkedFlashcards,
  hasNoteContentChanged,
} from "./lib/noteFlashcardSync";
import { WebHubPanel } from "./components/WebHubPanel";
import { OnboardingModal } from "./components/OnboardingModal";
import { UpdateNoticeModal } from "./components/UpdateNoticeModal";
import { useAndroidNativeBridge } from "./hooks/useAndroidNativeBridge";
import type { FeynmanSeed } from "./lib/knowledgeMap";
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
  type AppUpdateInfo,
  type BackupResult,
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
import { markUpdateSeen, shouldPushUpdateNotice } from "./lib/appUpdate";
import {
  countOpenHarnessTasks,
  describeHarnessCompletion,
  harnessTaskSignature,
} from "./lib/harness";
import { computeStudyStats, readDailyGoal } from "./lib/studyStats";
import {
  STUDY_GOALS_CHANGED_EVENT,
  pullStudyGoals,
  pushStudyGoal,
} from "./lib/studyGoalSync";
import {
  USER_STATE_CHANGED_EVENT,
  markUserStateChanged,
  pullUserStates,
  readUserStateTimestamp,
} from "./lib/userStateSync";
import { VOCAB_COURSE_NAME, hasVocabTag, isVocabCourse, withVocabKilled } from "./lib/vocab";
import { STARTER_PROFILES, planStarterCourses, type StarterProfileId } from "./lib/starterProfiles";
import {
  isMistakeUnmastered,
  mistakeMastery,
} from "./lib/mistake";
import { normalizeWebUrl } from "./lib/webHub";
import { bumpUsage } from "./lib/usageCounters";
import { loadLastReadDocId } from "./lib/readerMemory";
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
import { readDeveloperMode, saveDeveloperMode } from "./lib/developerMode";
import { useDeveloperMode } from "./lib/useDeveloperMode";
import { learningLanguageProfile } from "./lib/learningLanguage";
import { useLearningLanguage } from "./lib/useLearningLanguage";
import { harnessQuestionQueuedToast, readerSendFailedPrefix } from "./lib/uiLabels";
import { isOnboardingDone, markOnboardingDone } from "./lib/onboarding";
import { shouldOverlaySidebar, phoneTabActive, type PhoneTabId } from "./lib/layoutMode";
import { useIsPhoneLayout } from "./lib/useMediaQuery";
import { PhoneTabBar } from "./components/PhoneTabBar";
import { PhoneCapturePanel } from "./components/PhoneCapturePanel";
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
// v2.3.5 启动后台检查更新的延迟（同 Starlore：等首屏稳定后再静默请求，不抢启动资源）。
const AUTO_UPDATE_CHECK_DELAY_MS = 2000;

// v2.1 Batch 1：触控平板横屏（width >= 1024 且 width >= height）启用常驻左课程栏；
// 仅手机、窄屏与触屏竖屏退化为浮层抽屉。纯函数与 qa/pure 共用同一规则。
function sidebarShouldOverlay(): boolean {
  if (typeof window === "undefined") return false;
  return shouldOverlaySidebar(
    window.innerWidth,
    window.innerHeight,
    window.matchMedia("(pointer: coarse)").matches,
  );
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
    // 通知已挂载的面板（如英文精读文章/译文）重新从 SQLite 对齐，同步拉到的新数据即时可见。
    window.dispatchEvent(new Event("nf-data-refreshed"));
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
  /** v2.0 Batch 1：知识地图「发起费曼抽查」带入 AiPanel 提问框的结构化草稿。 */
  // v2.0 Batch 2：知识地图 / 笔记触发的「发起费曼抽查」种子 → AiPanel 自动切到「费曼考官」页签。
  const [feynmanSeed, setFeynmanSeed] = useState<FeynmanSeed | null>(null);
  /** v2.5 原生划词「问 AI」：Android 原生选区提问种子 → AiPanel 提问框。 */
  const [aiPromptSeed, setAiPromptSeed] = useState<{ text: string; nonce: number } | null>(null);
  const askAiWithPrompt = useCallback((prompt: string) => {
    setAiPromptSeed((prev) => ({ text: prompt, nonce: (prev?.nonce ?? 0) + 1 }));
    setActiveTab("ai");
  }, []);
  const [sidebarOverlay, setSidebarOverlay] = useState<boolean>(() => sidebarShouldOverlay());
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => !sidebarShouldOverlay());
  const [toolsOpen, setToolsOpen] = useState(false);
  // v2.3.0 手机版：底部 Tab「拍题」打开的全屏拍题 / 剪藏面板（仅 < 640px 使用）。
  const [phoneCaptureOpen, setPhoneCaptureOpen] = useState(false);
  const isPhone = useIsPhoneLayout();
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
  // v2.5.0 渐进式披露：默认学习模式 / Developer 模式（本机开关，不参与同步）。
  const developerMode = useDeveloperMode();
  const learningLanguage = useLearningLanguage();
  const learningProfile = learningLanguageProfile(learningLanguage);
  // v1.1.1 first-run onboarding — shown once, reopenable from 设置 → 偏好.
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => !isOnboardingDone());
  // v2.3.5 更新推送：启动后台检查命中 notice 策略的新版本时，弹出一次「发现新版本」提醒。
  const [updateNotice, setUpdateNotice] = useState<AppUpdateInfo | null>(null);
  const updateAutoCheckRef = useRef(false);
  const [pendingLinkedSync, setPendingLinkedSync] = useState<{
    note: Note;
    cards: Flashcard[];
  } | null>(null);
  const [reminderNow, setReminderNow] = useState<number>(() => Date.now());
  const [reminderDismissNonce, setReminderDismissNonce] = useState(0);
  // 每日目标（单词本词量 + 闪卡日目标）随 SQLite 同步：启动与同步完成后对齐，
  // 收到远端更新时刷新 React 状态（HomePage 也通过 reminderNow 重算今日进度）。
  useEffect(() => {
    if (booting || bootError) return;
    void pullStudyGoals();
    void pullUserStates();
    const onRefreshed = () => {
      void pullStudyGoals();
      void pullUserStates();
    };
    const onGoalsChanged = () => {
      setDailyGoal(readDailyGoal());
      setReminderNow(Date.now());
    };
    // 从原生手写页返回 / 窗口重新获得焦点时，把原生 SharedPreferences 的新变化拉进同步流。
    const onWindowFocus = () => {
      void pullUserStates();
    };
    const onVisibilityChange = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void pullUserStates();
      }
    };
    window.addEventListener("nf-data-refreshed", onRefreshed);
    window.addEventListener(STUDY_GOALS_CHANGED_EVENT, onGoalsChanged);
    window.addEventListener("focus", onWindowFocus);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    return () => {
      window.removeEventListener("nf-data-refreshed", onRefreshed);
      window.removeEventListener(STUDY_GOALS_CHANGED_EVENT, onGoalsChanged);
      window.removeEventListener("focus", onWindowFocus);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [booting, bootError]);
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
        // 本机有较新的未同步课表改动时不要用数据库旧值覆盖，交给 pullUserStates 按时间戳对齐。
        try {
          if (
            window.localStorage.getItem(TIMETABLE_STORAGE_KEY) !== null &&
            readUserStateTimestamp("timetable") > 0
          ) {
            return;
          }
        } catch {
          // ignore
        }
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
    markUserStateChanged("timetable");
  }, []);

  // 跨端同步拉到更新的课表后刷新 React 状态。
  useEffect(() => {
    const onUserStateChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ ids?: string[] }>).detail;
      const ids = detail?.ids;
      if (!Array.isArray(ids) || !ids.includes("timetable")) return;
      try {
        const raw = window.localStorage.getItem(TIMETABLE_STORAGE_KEY);
        if (!raw) return;
        setTimetableConfig(normalizeTimetableConfig(JSON.parse(raw)));
      } catch {
        // ignore malformed timetable payload
      }
    };
    window.addEventListener(USER_STATE_CHANGED_EVENT, onUserStateChanged);
    return () => window.removeEventListener(USER_STATE_CHANGED_EVENT, onUserStateChanged);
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
      // 「今日下节课 / 课表上课」按习惯回到这门课上次读到的那本书（页码由阅读器自带的
      // noteforge:reader-page 记忆恢复）；没有记录或文档已被删除时只停在课程书架。
      const lastDocId = loadLastReadDocId(targetCourse.id);
      const lastDoc = lastDocId
        ? homeDocuments.find((doc) => doc.id === lastDocId && doc.courseId === targetCourse.id)
        : undefined;
      if (lastDoc) {
        setReaderRequest((prev) => ({
          docId: lastDoc.id,
          page: null,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      }
    },
    [courses, enterCourseFolder, homeDocuments, showToast],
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

  // v2.0 Batch 4：空库首屏 / 新手引导「10 秒一键开局」——批量创建场景模板里缺失的课程空间。
  const handleApplyStarterProfile = useCallback(
    async (profileId: StarterProfileId) => {
      const profile = STARTER_PROFILES.find((item) => item.id === profileId);
      if (!profile) return;
      let existingCourses: Course[] = courses;
      try {
        const fresh = await api.listCourses();
        if (Array.isArray(fresh)) existingCourses = fresh;
      } catch {
        // 读取失败时退回当前内存列表
      }
      const missing = planStarterCourses(profileId, existingCourses);
      if (missing.length === 0) {
        showToast("info", `「${profile.label}」的课程空间已经存在，无需重复创建`);
        return;
      }
      let createdCount = 0;
      try {
        for (const name of missing) {
          const created = await api.createCourse({ name, semester: "" });
          if (created) createdCount += 1;
        }
        try {
          const fresh = await api.listCourses();
          if (Array.isArray(fresh)) setCourses(fresh);
        } catch {
          // 列表刷新失败时由后续刷新兜底
        }
        if (createdCount > 0) {
          showToast(
            "success",
            `已创建 ${createdCount} 门${profile.shortLabel}课程空间，可以开始导入教材或课表了`,
          );
        } else {
          showToast("info", "没有需要新建的课程空间");
        }
      } catch (error) {
        try {
          const fresh = await api.listCourses();
          if (Array.isArray(fresh)) setCourses(fresh);
        } catch {
          // ignore
        }
        showToast("error", `一键创建课程失败：${errorMessage(error)}`);
      }
    },
    [courses, showToast],
  );

  // 跟随窗口尺寸 / 横竖屏 / 指针类型切换侧栏形态（见 shouldOverlaySidebar）。
  useEffect(() => {
    const sync = () => setSidebarOverlay(sidebarShouldOverlay());
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    const coarse = window.matchMedia("(pointer: coarse)");
    coarse.addEventListener("change", sync);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
      coarse.removeEventListener("change", sync);
    };
  }, []);

  // v2.3.0 手机版（< 640px）：进入手机布局时强制关闭分屏（手机不做左右分屏）；
  // 回到平板 / 桌面宽度时收起仅有手机入口的拍题面板。
  useEffect(() => {
    if (isPhone) setSplitMode(false);
    else setPhoneCaptureOpen(false);
  }, [isPhone]);

  // 旋转联动：竖屏转横屏（overlay true → false）自动展开常驻左课程栏（分屏态除外）；
  // 横屏转竖屏（false → true）自动收起抽屉，避免切回竖屏突然盖住内容。
  const prevSidebarOverlayRef = useRef(sidebarOverlay);
  useEffect(() => {
    const previous = prevSidebarOverlayRef.current;
    if (previous === sidebarOverlay) return;
    prevSidebarOverlayRef.current = sidebarOverlay;
    if (previous && !sidebarOverlay) {
      if (!splitMode) setSidebarOpen(true);
    } else if (!previous && sidebarOverlay) {
      setSidebarOpen(false);
    }
  }, [sidebarOverlay, splitMode]);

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
          // Android 首屏保持默认「首页」；仅浮层抽屉形态（竖屏 / 窄屏）才收起侧栏，
          // 平板横屏启动默认保留常驻左课程栏。
          if (sidebarShouldOverlay()) setSidebarOpen(false);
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

  // v2.3.5 启动后延迟 2 秒静默检查一次更新（同 Starlore 的 silent/notice 推送策略）：
  // - 仅 policy=notice、有新版本、未被「忽略此版本」、该版本还没提醒过时，弹一次提醒；
  // - policy=silent 只留待「设置 → 诊断 → 检查更新」手动查看；
  // - 新手引导未关闭时不抢焦点，等引导关闭后再开始 2 秒倒计时；
  // - 离线 / 限流 / 接口异常全部静默忽略，绝不影响启动与正常使用。
  const hasSystemInfo = Boolean(info);
  useEffect(() => {
    if (!tauriRuntime || booting || bootError || !hasSystemInfo || onboardingOpen) return;
    if (updateAutoCheckRef.current) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || updateAutoCheckRef.current) return;
      updateAutoCheckRef.current = true;
      void (async () => {
        try {
          const result = await api.checkAppUpdate();
          if (cancelled || !result) return;
          if (!shouldPushUpdateNotice(result)) return;
          setUpdateNotice(result);
        } catch {
          // 启动自动检查失败保持静默；用户仍可在设置里手动检查看到具体原因。
        }
      })();
    }, AUTO_UPDATE_CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tauriRuntime, booting, bootError, hasSystemInfo, onboardingOpen]);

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

  // v2.0 Batch 2：知识地图「发起费曼抽查」→ 切到 AI 标签页的「费曼考官」，
// 自动预填主题、模式与上下文；若节点属于其他课程，顺手切到该课程以便挑出本课薄弱点。
  const handleStartFeynman = useCallback(
    (seed: FeynmanSeed) => {
      if (
        seed.courseId &&
        seed.courseId !== selectedCourseId &&
        courses.some((course) => course.id === seed.courseId)
      ) {
        handleSelectCourse(seed.courseId);
      }
      setViewMode("course");
      setActiveTab("ai");
      if (splitMode) setSplitRightTab("ai");
      setFeynmanSeed({
        ...seed,
        mode: seed.mode === "variant" || seed.mode === "quiz5" ? seed.mode : "feynman",
        nonce: seed.nonce > 0 ? seed.nonce : Date.now(),
      });
    },
    [courses, handleSelectCourse, selectedCourseId, splitMode],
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
        showToast("success", describeHarnessCompletion(task, readDeveloperMode()));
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

  // v2.3.5 关闭更新提醒弹窗：无论「稍后再说」/「忽略此版本」/「前往下载」/ Esc / 点遮罩，
  // 都记住该版本已提醒过（noteforge:seen-update-version），同一版本下次启动不再自动弹窗。
  const handleCloseUpdateNotice = useCallback(() => {
    if (updateNotice) markUpdateSeen(updateNotice.latestVersion);
    setUpdateNotice(null);
  }, [updateNotice]);

  useAndroidNativeBridge({
    tauriRuntime,
    booting,
    bootError,
    courses,
    documents,
    selectedCourseId,
    webTargetCourseId,
    onboardingOpen,
    setOnboardingOpen,
    updateNoticeOpen: Boolean(updateNotice),
    closeUpdateNotice: handleCloseUpdateNotice,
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
  });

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
        showToast("success", harnessQuestionQueuedToast(readDeveloperMode(), payload.targetWorker));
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
    const prevNote =
      notes.find((item) => item.id === input.id) ??
      homeNotes.find((item) => item.id === input.id) ??
      null;
    try {
      const updated = await api.updateNote(input);
      const [list, sys] = await Promise.all([api.listCourses(), api.systemInfo()]);
      setCourses(list);
      setInfo(sys);
      setNotesRefreshKey((key) => key + 1);
      const linkedCards = findLinkedFlashcards(updated.id, allFlashcards);
      if (linkedCards.length > 0 && hasNoteContentChanged(prevNote, updated)) {
        setPendingLinkedSync({ note: updated, cards: linkedCards });
        showToast(
          "success",
          `已更新笔记「${updated.title}」，检测到 ${linkedCards.length} 张关联闪卡可同步替换`,
        );
      } else {
        showToast("success", `已更新笔记「${updated.title}」`);
      }
      return true;
    } catch (error) {
      showToast("error", `更新笔记失败：${errorMessage(error)}`);
      return false;
    }
  };

  const handleApplyLinkedFlashcardSync = async (
    updates: Array<{ id: string; frontMd: string; backMd: string }>,
  ): Promise<void> => {
    await Promise.all(
      updates.map((item) =>
        api.updateFlashcard({
          id: item.id,
          frontMd: item.frontMd,
          backMd: item.backMd,
        }),
      ),
    );
    setFlashcardsRefreshKey((key) => key + 1);
    showToast(
      "success",
      `已替换 ${updates.length} 张关联闪卡内容，FSRS 复习进度已完整保留`,
    );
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
      .listFlashcards(selectedCourseId, dueOnly, 20000)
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
      // 20,000 上限：整本万词词书一次拉全，单词本列表在前端分页渲染；课程工作区按需再用切片。
      .listFlashcards(null, false, 20000)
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

  // 单词本卡片有自己的队列和每日词量目标（见 WordbookPanel / computeVocabToday），
  // 不参与学科闪卡的「今天到期 / 今日计划」统计，否则今日条和复习提醒会被几千个新词淹没。
  const deckFlashcards = useMemo(() => allFlashcards.filter((c) => !hasVocabTag(c.tags)), [allFlashcards]);

  const studyStats = useMemo(
    () => computeStudyStats(deckFlashcards, courses, reviewDays, new Date(), dailyGoal),
    [deckFlashcards, courses, reviewDays, dailyGoal],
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
      deckFlashcards.filter((c) => c.courseId === selectedCourseId),
      courses.filter((c) => c.id === selectedCourseId),
      reviewDays,
      new Date(),
      dailyGoal,
    );
  }, [deckFlashcards, courses, reviewDays, dailyGoal, selectedCourseId, studyStats]);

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

  const handleDeveloperModeChange = useCallback((enabled: boolean) => {
    saveDeveloperMode(enabled);
    // useDeveloperMode() 订阅了保存时派发的变更事件，这里无需额外 setState。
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

  // Daily goal (SG-01): localStorage 作本机缓存，同时写入 SQLite 并随同步包同步到其它端。
  const handleChangeDailyGoal = useCallback((goal: number) => {
    setDailyGoal(pushStudyGoal("flashcard", goal));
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

  // v1.2 单词本：批量建卡只刷新一次列表、只弹一次提示。
  // 优先走 Rust 单事务批量接口（每批 1000 条分块），旧后端没有该命令时逐条兜底。
  const handleCreateFlashcards = async (
    inputs: CreateFlashcardInput[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ created: number; failed: number }> => {
    const total = inputs.length;
    let created = 0;
    let failed = 0;
    onProgress?.(0, total);
    const createOne = async (input: CreateFlashcardInput) => {
      try {
        await api.createFlashcard(input);
        created += 1;
      } catch {
        failed += 1;
      }
    };
    if (typeof api.createFlashcardsBatch === "function") {
      const BATCH_SIZE = 1000;
      for (let start = 0; start < total; start += BATCH_SIZE) {
        const chunk = inputs.slice(start, start + BATCH_SIZE);
        try {
          const cards = await api.createFlashcardsBatch(chunk);
          const okCount = Array.isArray(cards) ? cards.length : chunk.length;
          created += okCount;
          failed += Math.max(0, chunk.length - okCount);
        } catch {
          // 单个坏数据或旧后端未注册命令：本批退回逐条，尽量保住有效词卡。
          for (const input of chunk) await createOne(input);
        }
        onProgress?.(Math.min(start + chunk.length, total), total);
      }
    } else {
      for (let index = 0; index < total; index += 1) {
        await createOne(inputs[index]);
        if ((index + 1) % 100 === 0 || index + 1 === total) {
          onProgress?.(index + 1, total);
        }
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

  // 首页「进入英语学习」：确保独立课程「单词本」存在，并让闪卡面板以
  // forceVocabTrack 挂载在独立「单词本」模式（课程工作区不再切到单词本）。
  const handleStartHomeVocab = useCallback(async () => {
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

  // v2.3.0 手机版底部单手 Tab（今日 / 复习 / 单词 / 拍题 / 我的）：
  // 复用首页已有的入口，不新增页面——今日回首页、复习进全部课程到期队列、单词进单词本练习、
  // 拍题打开拍题面板、我的一键打开设置（同步 / 备份 / 偏好都在里面）。
  const handlePhoneTab = useCallback(
    (tab: PhoneTabId) => {
      if (tab === "today") {
        handleExitToHome();
        return;
      }
      if (tab === "review") {
        handleStartHomeReview();
        return;
      }
      if (tab === "vocab") {
        void handleStartHomeVocab();
        return;
      }
      if (tab === "capture") {
        setPhoneCaptureOpen(true);
        return;
      }
      setToolsOpen(true);
    },
    [handleExitToHome, handleStartHomeReview, handleStartHomeVocab],
  );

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

  // v2.0 Batch 2：免费网页 AI 通道打开官方页面（零风控：只打开页面，绝不自动填表 / 代理 / 注入）。
  // 标了 openExternal 的（Gemini / ChatGPT）走系统浏览器 openExternalUrl，其余走学习 Web 窗口。
  const handleOpenAiWebUrl = useCallback(
    async (rawUrl: string, title: string, openExternal?: boolean) => {
      if (openExternal) {
        const url = normalizeWebUrl(rawUrl);
        if (!url) {
          showToast("error", "网页 AI 地址无效");
          return;
        }
        try {
          await api.openExternalUrl(url);
          return;
        } catch {
          // 系统浏览器打开失败 → 回退到学习 Web 窗口
        }
      }
      await handleOpenStudyWeb(rawUrl, title);
    },
    [handleOpenStudyWeb, showToast],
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
      showToast("success", `已把「${article.title}」送入${learningProfile.readingLabel}`);
    },
    [showToast, learningProfile.readingLabel],
  );

  // v2.0 Batch 3：PDF 阅读器「本页精读」→ 带原文锚点送入精读
  const handleSendPdfPageToReading = useCallback(
    (payload: { documentId: string; title: string; content: string; pageNumber: number }) => {
      const trimmed = payload.content.trim();
      if (!trimmed) {
        showToast("error", "本页没有可提取的文字");
        return;
      }
      const docTitle = payload.title.replace(/\.pdf$/i, "") || "PDF 讲义";
      const pageNumber = Math.max(1, Math.floor(payload.pageNumber));
      const article = {
        id: `pdf-${Date.now().toString(36)}`,
        title: `${docTitle} · P.${pageNumber}`,
        content: trimmed,
        source: `PDF 精读：${docTitle} · 原文 P.${pageNumber}`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sourceDocId: payload.documentId,
        sourcePage: pageNumber,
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
        showToast("error", `写入${learningProfile.readingLabel}文章失败`);
        return;
      }
      setViewMode("vocab");
      setVocabSection("reading");
      setSplitMode(false);
      setSidebarOpen(false);
      showToast("success", `已把「${article.title}」送入${learningProfile.readingLabel}`);
    },
    [showToast, learningProfile.readingLabel],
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
        showToast("error", `${readerSendFailedPrefix(readDeveloperMode())}：${errorMessage(error)}`);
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

  /**
   * 单词本「斩杀」：太简单的词（a / an / the…）打上或去掉「斩杀」标签，批量写回。
   * 只改 tags，不动正反面与 FSRS 进度；写完后统一刷新一次列表并弹一条汇总提示。
   */
  const handleSetVocabKilled = async (
    targets: Flashcard[],
    killed: boolean,
  ): Promise<{ updated: number; failed: number }> => {
    if (targets.length === 0) return { updated: 0, failed: 0 };
    let updated = 0;
    let failed = 0;
    for (const card of targets) {
      try {
        await api.updateFlashcard({
          id: card.id,
          frontMd: card.frontMd,
          backMd: card.backMd,
          tags: withVocabKilled(card.tags, killed),
        });
        updated += 1;
      } catch (error) {
        failed += 1;
        console.error("Failed to update vocab kill tag:", error);
      }
    }
    if (updated > 0) {
      setFlashcardsRefreshKey((key) => key + 1);
      showToast(
        "success",
        killed
          ? `已斩杀 ${updated} 个太简单的词，不再进背诵队列（词单「已斩杀」里可恢复）`
          : `已恢复 ${updated} 个词，重新回到背诵队列`,
      );
    } else if (failed > 0) {
      showToast("error", `斩杀没保存成功（${failed} 个词都失败了），请稍后重试`);
    }
    return { updated, failed };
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
      const detail = errorMessage(error);
      // 「仅云端」文档下载失败时，后端可能只给出 curl / HTTP 层说明；
      // 这里补一句用户能照做的下一步，避免只剩技术术语。
      const unreachable = /无法连接|连接失败|超时|域名解析|证书|认证失败/.test(detail);
      showToast(
        "error",
        unreachable
          ? `这份资料只在云端，暂时取不到：${detail}。请检查 WebDAV 地址与网络，或在存有该 PDF 的设备上点「传云」后再下载。`
          : `下载附件失败：${detail}`,
      );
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

  const handleBackupDatabase = async (): Promise<BackupResult | null> => {
    bumpUsage("export");
    if (backingUp) return null;
    setBackingUp(true);
    try {
      const res = await api.backupDatabase();
      const parts = [`${formatBytes(res.bytes)}`, `含 ${res.attachmentCount} 个附件`];
      if (res.clipCount > 0) parts.push(`截图 ${res.clipCount}`);
      if (res.inkCount > 0) parts.push(`手写 ${res.inkCount}`);
      if (res.reusedCount > 0) parts.push(`复用 ${res.reusedCount} 个未变文件`);
      const target =
        info?.platform === "android"
          ? "已创建完整迁移备份（可在「备份与导出」里点「导出完整备份到…」保存为 .zip）"
          : `已创建完整迁移备份至 ${res.path}`;
      showToast("success", `${target}（${parts.join("，")}）`);
      return res;
    } catch (error) {
      showToast("error", `本地备份失败：${errorMessage(error)}`);
      return null;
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
  // 进入课程 / 打开 PDF（都属于 course 视图）后不再弹自动同步提示，首页等「外面」视图照常提示；
  // 自动同步本身照常进行，只是不弹提示。
  const autoSyncToastSilencedRef = useRef(false);
  autoSyncToastSilencedRef.current = viewMode === "course";
  const autoSyncToastIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (viewMode !== "course") return;
    // 刚进入课程 / 阅读器时，把还在屏幕上的自动同步提示一并收起。
    setToast((current) => (current && current.id === autoSyncToastIdRef.current ? null : current));
  }, [viewMode]);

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
          if (!autoSyncToastSilencedRef.current) {
            showToastRef.current("success", `已同步新数据：${res.message}`);
            autoSyncToastIdRef.current = toastIdRef.current;
          }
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
      if (!autoSyncToastSilencedRef.current) {
        showToastRef.current(
          "success",
          changed > 0
            ? `平板已同步到电脑：合并 ${changed} 条变更`
            : "平板已同步到电脑，已刷新最新数据",
        );
        autoSyncToastIdRef.current = toastIdRef.current;
      }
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
        flashcardCount={flashcards.filter((card) => !hasVocabTag(card.tags)).length}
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
        phoneLayout={isPhone}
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
                  : "nf-no-scrollbar w-60 shrink-0 overflow-y-auto border-r border-ink-900/10 bg-paper-100/70 p-4 xl:w-72"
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

        <main className="nf-main min-w-0 flex-1 overflow-y-auto p-3 sm:p-5 lg:p-6">
          <div
            className={`mx-auto ${
              viewMode === "home"
                ? "max-w-[1640px]"
                : viewMode !== "course"
                  ? "max-w-6xl"
                  : splitMode
                    ? "max-w-[1440px]"
                    : "max-w-6xl"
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
                onApplyStarterProfile={handleApplyStarterProfile}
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
                <div
                  className={
                    isPhone
                      ? "card flex items-center justify-between gap-2 px-3 py-2"
                      : "card flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                  }
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`grid shrink-0 place-items-center rounded-xl bg-emerald-600/10 text-emerald-700 ${
                        isPhone ? "h-8 w-8" : "h-9 w-9"
                      }`}
                    >
                      <BookOpenIcon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <h2
                        className={`font-display font-bold leading-tight text-ink-900 ${
                          isPhone ? "text-base" : "text-lg"
                        }`}
                        data-testid="vocab-center-title"
                      >
                        {learningProfile.hubTitle}
                      </h2>
                      {!isPhone && (
                        <p className="text-meta text-ink-400">{learningProfile.hubSubtitle}</p>
                      )}
                    </div>
                  </div>
                  <div
                    role="tablist"
                    aria-label={learningLanguage === "en" ? "单词本子页签" : "外语学习子页签"}
                    className="flex shrink-0 gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50/80 p-0.5"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={vocabSection === "practice"}
                      data-testid="vocab-tab-practice"
                      onClick={() => setVocabSection("practice")}
                      className={`min-h-[36px] rounded-lg py-1.5 text-xs font-semibold transition ${
                        isPhone ? "nf-compact-btn px-2.5" : "px-3.5"
                      } ${
                        vocabSection === "practice"
                          ? "bg-ink-900 text-paper-50 shadow-sm"
                          : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
                      }`}
                    >
                      {learningProfile.practiceTab}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={vocabSection === "reading"}
                      data-testid="vocab-tab-reading"
                      onClick={() => setVocabSection("reading")}
                      className={`min-h-[36px] rounded-lg py-1.5 text-xs font-semibold transition ${
                        isPhone ? "nf-compact-btn px-2.5" : "px-3.5"
                      } ${
                        vocabSection === "reading"
                          ? "bg-ink-900 text-paper-50 shadow-sm"
                          : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
                      }`}
                    >
                      {learningProfile.readingTab}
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
                    onSetVocabKilled={handleSetVocabKilled}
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
            ) : splitMode && !isPhone ? (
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
                    onSendPageToReading={handleSendPdfPageToReading}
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
                      documents={documents}
                      onStartFeynman={handleStartFeynman}
                      onOpenExtraHit={handleOpenExtraHit}
                      onOpenDocPage={handleOpenDocPage}
                      splitMode
                      onToast={showToast}
                    />
                  ) : (
                    <AiPanel
                      courses={courses}
                      selectedCourseId={selectedCourseId}
                      platform={info?.platform}
                      refreshKey={aiRefreshKey}
                      feynmanSeed={feynmanSeed}
                      promptSeed={aiPromptSeed}
                      notes={notes}
                      flashcards={allFlashcards}
                      documents={documents}
                      onOpenWebUrl={(url, title, openExternal) => void handleOpenAiWebUrl(url, title, openExternal)}
                      onToast={showToast}
                      onSaveAsNote={async (courseId, title, contentMd) => {
                        const ok = await handleCreateNote({
                          courseId,
                          title,
                          contentMd,
                          noteType: "summary",
                          tags: ["费曼复盘"],
                        });
                        if (ok) setSplitRightTab("notes");
                        return ok;
                      }}
                      onSaveAsFlashcard={async (courseId, frontMd, backMd, options) => {
                        const ok = await handleCreateFlashcard({
                          courseId,
                          frontMd,
                          backMd,
                          sourceType: "qa",
                          ...(options?.noteId ? { noteId: options.noteId } : {}),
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
                documents={documents}
                onStartFeynman={handleStartFeynman}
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
                onSetVocabKilled={handleSetVocabKilled}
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
                onSendPageToReading={handleSendPdfPageToReading}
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
                feynmanSeed={feynmanSeed}
                promptSeed={aiPromptSeed}
                notes={notes}
                flashcards={allFlashcards}
                documents={documents}
                onOpenWebUrl={(url, title, openExternal) => void handleOpenAiWebUrl(url, title, openExternal)}
                onToast={showToast}
                onSaveAsNote={async (courseId, title, contentMd) => {
                  const ok = await handleCreateNote({
                    courseId,
                    title,
                    contentMd,
                    noteType: "summary",
                    tags: ["费曼复盘"],
                  });
                  if (ok) setActiveTab("notes");
                  return ok;
                }}
                onSaveAsFlashcard={async (courseId, frontMd, backMd, options) => {
                  const ok = await handleCreateFlashcard({
                    courseId,
                    frontMd,
                    backMd,
                    sourceType: "qa",
                    ...(options?.noteId ? { noteId: options.noteId } : {}),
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
          developerMode={developerMode}
          onDeveloperModeChange={handleDeveloperModeChange}
          onReplayOnboarding={handleReplayOnboarding}
          onOpenConnectGuide={() => {
            setToolsOpen(false);
            openHarness("connect");
          }}
          onToast={showToast}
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

      {onboardingOpen && (
        <OnboardingModal
          onClose={handleCloseOnboarding}
          showStarterProfiles={webCourses.length === 0}
          onApplyStarterProfile={handleApplyStarterProfile}
          developerMode={developerMode}
          onToast={showToast}
          onOpenConnectGuide={() => openHarness("connect")}
        />
      )}

      {updateNotice && !onboardingOpen && (
        <UpdateNoticeModal info={updateNotice} onClose={handleCloseUpdateNotice} />
      )}

      {pendingLinkedSync && (
        <LinkedFlashcardsSyncModal
          note={pendingLinkedSync.note}
          linkedCards={pendingLinkedSync.cards}
          onApply={handleApplyLinkedFlashcardSync}
          onClose={() => setPendingLinkedSync(null)}
        />
      )}

      {/* 专注计时浮窗：切到课程 / 单词本 / 学习 Web 时番茄钟继续走，可暂停/继续或回首页 */}
      <FocusTimerDock hidden={viewMode === "home"} onOpenHome={handleExitToHome} phone={isPhone} />

      {/* v2.3.0 手机版：底部单手 Tab 栏（今日 / 复习 / 单词 / 拍题 / 我的），仅 < 640px 出现 */}
      {isPhone && (
        <PhoneTabBar
          active={phoneTabActive({
            viewMode,
            activeTab,
            captureOpen: phoneCaptureOpen,
            toolsOpen,
          })}
          onSelect={handlePhoneTab}
        />
      )}

      {/* v2.3.0 手机版「拍题」：拍照 / 相册 → 离线 OCR → 建 Harness 任务 → 直投云端 MCP 队列 */}
      {isPhone && phoneCaptureOpen && (
        <PhoneCapturePanel
          courses={courses}
          onClose={() => setPhoneCaptureOpen(false)}
          onHarnessChanged={handleHarnessChanged}
          onToast={showToast}
        />
      )}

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
