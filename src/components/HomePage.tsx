import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import type { Course, Deadline, DocumentItem, Flashcard, Note } from "../lib/api";
import { api } from "../lib/api";
import {
  buildTodayActionItems,
  computeFocusSummary,
  formatFocusClock,
  formatFocusDuration,
  type TodayActionItem,
} from "../lib/focusTimer";
import { focusTimerActions, useFocusTimer } from "../lib/focusTimerStore";
import {
  WEEKDAY_LABELS,
  getCurrentSemesterWeek,
  getTodaySlots,
  hhmmToMinutes,
  type TimetableConfig,
  type TimetableSlot,
} from "../lib/timetable";
import { computeVocabToday, isVocabCard, isVocabCourse, isVocabTag } from "../lib/vocab";
import { loadWebBookmarks, webHostname } from "../lib/webHub";
import {
  buildExamSprintPrompt,
  buildLearningDigest,
  buildWeeklyReportPrompt,
  generateLocalExamSprintPlan,
  generateLocalWeeklyReport,
  getLastAutoWeekKey,
  isWeeklyAutoRefreshEnabled,
  loadLatestDigest,
  saveLatestDigest,
  setLastAutoWeekKey,
  setWeeklyAutoRefreshEnabled,
  shouldAutoRefreshWeeklyDigest,
  weekKeyOf,
  type StoredDigest,
} from "../lib/learningDigest";
import { MarkdownBody } from "./NotePanel";
import {
  AlertTriangleIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  ListChecksIcon,
  MonitorIcon,
  PlayIcon,
  PlusIcon,
  SparkleIcon,
  XIcon,
} from "./Icons";

import type { TimetableModalMode } from "./TimetableModal";

export interface HomePageProps {
  /** 当前课表配置（学期 / 作息 / 时段）。 */
  timetableConfig: TimetableConfig;
  /** 全部课程（含归档，组件内部只展示非归档）。 */
  courses: Course[];
  /** 全量文档（所有课程），用于「课程空间」卡片的教材计数。 */
  documents: DocumentItem[];
  documentsLoading?: boolean;
  /** 全量闪卡（所有课程），用于「单词书 · 每日背词」进度。 */
  flashcards: Flashcard[];
  /** 全量截止事项，用于「今日行动流」。 */
  deadlines: Deadline[];
  /** 时间基准（毫秒），由上层定时刷新，用于「进行中 / 即将开始」高亮。 */
  now?: number;
  /** 打开课表弹窗并进入指定模式。 */
  onOpenTimetable: (mode: TimetableModalMode) => void;
  /** 上课：选中该课程并进入它的文件夹（documents 书架）视图。 */
  onEnterCourse: (courseId: string | null, courseName: string) => void;
  /** 行内「去绑定」：把同一 courseName 的所有时段绑定到目标课程。 */
  onBindCourse: (courseName: string, targetCourseId: string) => void | Promise<void>;
  /** 新建同名课程并绑定。 */
  onCreateAndBindCourse: (courseName: string) => void | Promise<unknown>;
  /** 快捷选课：点击课程卡片直接进入该课程的文件夹视图。 */
  onOpenCourse: (courseId: string) => void;
  /** 行内新建课程。 */
  onCreateCourse: (name: string) => Promise<Course | null> | Course | null;
  /** 进入纯单词本模式。 */
  onStartVocab: () => void;
  /** 今日行动流「去复习」：进入到期卡片复习队列。 */
  onStartReview: () => void;
  /** 今日行动流「去处理 DDL」：进入课程工作区的截止事项清单。 */
  onOpenDeadlines: () => void;
  /** 未掌握错题数量；>0 时在今日行动流显示「待攻克错题」快捷入口。 */
  unmasteredMistakeCount?: number;
  /** 直达错题重刷台。 */
  onOpenMistakePractice?: () => void;
  /** 进入完整「学习 Web」空间。 */
  onOpenWeb?: () => void;
  /** 首页站点芯片：直接用原生学习浏览器打开对应网站。 */
  onOpenWebUrl?: (url: string, title: string) => void;
  /** 全量笔记（用于学习周报 / 考前冲刺本地摘要）。 */
  notes?: Note[];
  /** 保存复盘为课程笔记。 */
  onSaveDigestNote?: (title: string, markdown: string, tags?: string[]) => Promise<boolean> | boolean;
  /** 把复盘 Prompt 交给 Harness 队列深度复盘。 */
  onSendDigestToHarness?: (title: string, prompt: string) => Promise<boolean> | boolean;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 回退 execCommand
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

type SlotStatus = "ongoing" | "upcoming" | "later" | "done";

interface TodaySlotRow {
  slot: TimetableSlot;
  startTime: string;
  endTime: string;
  status: SlotStatus;
}

function PinIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z" />
      <circle cx="12" cy="10" r="2.4" />
    </svg>
  );
}

/** 首页 Bento 驾驶舱用的环形进度/倒计时（value ∈ [0,1]，1 为满环）。 */
function ProgressRing({
  size,
  stroke,
  value,
  children,
  className,
  trackClassName,
}: {
  size: number;
  stroke: number;
  value: number;
  children?: ReactNode;
  className?: string;
  trackClassName?: string;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return (
    <div className="relative inline-grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className={trackClassName}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          className={className}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">{children}</div>
    </div>
  );
}

export function HomePage({
  timetableConfig,
  courses,
  documents,
  documentsLoading = false,
  flashcards,
  deadlines,
  now,
  onOpenTimetable,
  onEnterCourse,
  onBindCourse,
  onCreateAndBindCourse,
  onOpenCourse,
  onCreateCourse,
  onStartVocab,
  onStartReview,
  onOpenDeadlines,
  unmasteredMistakeCount = 0,
  onOpenMistakePractice,
  onOpenWeb,
  onOpenWebUrl,
  notes = [],
  onSaveDigestNote,
  onSendDigestToHarness,
  onToast,
}: HomePageProps) {
  const nowMs = now ?? Date.now();
  const webShortcuts = useMemo(() => loadWebBookmarks().slice(0, 6), []);

  // 行内绑定面板：当前展开的时段 id / 是否正在保存
  const [bindingSlotId, setBindingSlotId] = useState<string | null>(null);
  const [bindingBusy, setBindingBusy] = useState(false);
  // 课程空间：行内新建
  const [createOpen, setCreateOpen] = useState(false);
  const [newCourseName, setNewCourseName] = useState("");
  const [creatingCourse, setCreatingCourse] = useState(false);
  // 单词书：当前选中的快捷词书 chip
  const [activeChip, setActiveChip] = useState<string>("all");
  // 今日行动流：默认展示前 5 条，可展开
  const [actionsExpanded, setActionsExpanded] = useState(false);
  // 专注计时器：状态放在全局 store，切到课程 / 单词本 / 学习 Web 也不会被打断
  const focusTimer = useFocusTimer();

  // v1.3 Batch 4：学习周报 & 考前冲刺（0 元本地默认 + 免费网页 AI + 进阶 AI）
  type DigestKind = "weekly" | "sprint";
  const [digestOpen, setDigestOpen] = useState(false);
  const [digestKind, setDigestKind] = useState<DigestKind>("weekly");
  const [digestTitle, setDigestTitle] = useState("");
  const [digestMarkdown, setDigestMarkdown] = useState("");
  const [digestChannel, setDigestChannel] = useState<"local" | "webai" | "ai">("local");
  const [digestSprintCourseId, setDigestSprintCourseId] = useState("");
  const [digestWebAiId, setDigestWebAiId] = useState<string>(() => {
    const first = loadWebBookmarks().find((item) => item.category === "ai");
    return first?.id ?? "";
  });
  const [digestPaste, setDigestPaste] = useState("");
  const [digestBusy, setDigestBusy] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);
  const [digestAutoWeekly, setDigestAutoWeekly] = useState<boolean>(() =>
    isWeeklyAutoRefreshEnabled(),
  );
  const [latestDigest, setLatestDigest] = useState<StoredDigest | null>(() =>
    loadLatestDigest(),
  );

  const activeCourses = useMemo(
    () =>
      courses.filter(
        (c) => !c.deletedAt && c.status !== "archived" && !isVocabCourse(c),
      ),
    [courses],
  );

  const docsByCourse = useMemo(() => {
    const map = new Map<string, number>();
    for (const doc of documents) {
      map.set(doc.courseId, (map.get(doc.courseId) ?? 0) + 1);
    }
    return map;
  }, [documents]);

  const courseById = useMemo(() => {
    const map = new Map<string, Course>();
    for (const c of courses) {
      if (!c.deletedAt) map.set(c.id, c);
    }
    return map;
  }, [courses]);

  const today = useMemo(() => {
    const date = new Date(nowMs);
    const jsDay = date.getDay(); // 0 = 周日
    const weekday = (jsDay === 0 ? 7 : jsDay) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
    const week = getCurrentSemesterWeek(timetableConfig.semesterStart, date);
    const nowMinutes = date.getHours() * 60 + date.getMinutes();

    const slots = getTodaySlots(timetableConfig, date);

    let nextTaken = false;
    const rows: TodaySlotRow[] = slots.map((slot) => {
      const startP = timetableConfig.periods[slot.startPeriod - 1];
      const endP = timetableConfig.periods[slot.endPeriod - 1];
      const startTime = startP?.start ?? "";
      const endTime = endP?.end ?? "";
      const startMin = hhmmToMinutes(startTime);
      const endMin = hhmmToMinutes(endTime);
      let status: SlotStatus = "later";
      if (!Number.isNaN(startMin) && !Number.isNaN(endMin)) {
        if (nowMinutes >= startMin && nowMinutes <= endMin) {
          status = "ongoing";
          nextTaken = true;
        } else if (nowMinutes > endMin) {
          status = "done";
        } else if (!nextTaken) {
          status = "upcoming";
          nextTaken = true;
        }
      }
      return { slot, startTime, endTime, status };
    });

    return {
      weekday,
      weekdayLabel: WEEKDAY_LABELS[weekday - 1],
      week,
      dateLabel: `${date.getMonth() + 1} 月 ${date.getDate()} 日`,
      rows,
    };
  }, [timetableConfig, nowMs]);

  const hasTimetable = timetableConfig.slots.length > 0;

  const vocabToday = useMemo(() => computeVocabToday(flashcards, { now: new Date(nowMs) }), [
    flashcards,
    nowMs,
  ]);

  const vocabChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; count: number }> = [
      { key: "all", label: "生词本", count: vocabToday.total },
    ];
    const tagCount = new Map<string, number>();
    const courseCount = new Map<string, number>();
    for (const card of flashcards) {
      if (!isVocabCard(card)) continue;
      for (const raw of card.tags ?? []) {
        const tag = raw.trim();
        if (!tag || isVocabTag(tag)) continue;
        tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
      }
      const courseName = courseById.get(card.courseId)?.name;
      if (courseName) courseCount.set(courseName, (courseCount.get(courseName) ?? 0) + 1);
    }
    const topTags = [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    for (const [tag, count] of topTags) {
      chips.push({ key: `tag:${tag}`, label: `#${tag}`, count });
    }
    if (chips.length === 1) {
      // 没有自定义标签时，退而展示词书分组（按课程聚合）
      const topCourses = [...courseCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
      for (const [name, count] of topCourses) {
        chips.push({ key: `course:${name}`, label: name, count });
      }
    }
    return chips;
  }, [flashcards, courseById, vocabToday.total]);

  // 今日行动流：今日剩余课程 + 3 天内 DDL + 今日到期闪卡/单词
  const actionItems = useMemo(
    () =>
      buildTodayActionItems({
        todaySlots: today.rows,
        deadlines,
        flashcards,
        now: nowMs,
      }),
    [today.rows, deadlines, flashcards, nowMs],
  );

  const handleActionGo = (item: TodayActionItem) => {
    if (item.kind === "class") {
      onEnterCourse(item.courseId, item.courseName);
      return;
    }
    if (item.kind === "deadline") {
      onOpenDeadlines();
      return;
    }
    onStartReview();
  };

  // 专注计时器：番茄钟 / 正计时（读数来自全局 store）
  const focusRecords = focusTimer.records;
  const focusMode = focusTimer.mode;
  const pomodoroMinutes = focusTimer.pomodoroMinutes;
  const focusCourseId = focusTimer.courseId;
  const focusStatus = focusTimer.status;
  const focusNotice = focusTimer.notice;
  const elapsedFocusSec = focusTimer.elapsedSec;
  const pomodoroTotalSec = pomodoroMinutes * 60;
  const focusDisplaySec =
    focusMode === "pomodoro"
      ? Math.max(0, pomodoroTotalSec - elapsedFocusSec)
      : elapsedFocusSec;

  const focusSummary = useMemo(
    () => computeFocusSummary(focusRecords, nowMs),
    [focusRecords, nowMs],
  );
  const topFocusCourses = focusSummary.courses.slice(0, 3);
  const maxCourseSec = topFocusCourses[0]?.durationSec ?? 0;

  const learningDigest = useMemo(
    () =>
      buildLearningDigest({
        courses,
        deadlines,
        notes,
        flashcards,
        focusRecords,
        timetableConfig,
        now: nowMs,
      }),
    [courses, deadlines, notes, flashcards, focusRecords, timetableConfig, nowMs],
  );

  const aiWebBookmarks = useMemo(
    () => loadWebBookmarks().filter((item) => item.category === "ai"),
    [],
  );
  const selectedDigestWebAi =
    aiWebBookmarks.find((item) => item.id === digestWebAiId) ?? aiWebBookmarks[0] ?? null;

  const digestPrompt = useMemo(
    () =>
      digestKind === "weekly"
        ? buildWeeklyReportPrompt(learningDigest)
        : buildExamSprintPrompt(learningDigest, digestSprintCourseId || null),
    [digestKind, learningDigest, digestSprintCourseId],
  );

  const persistLatestDigest = (
    kind: DigestKind,
    title: string,
    markdown: string,
    courseId?: string | null,
  ) => {
    const stored = saveLatestDigest({
      kind,
      title,
      markdown,
      courseId: kind === "sprint" ? courseId ?? null : null,
      savedAt: Date.now(),
    });
    setLatestDigest(stored);
    return stored;
  };

  const generateDigestLocal = (kind: DigestKind, courseId?: string) => {
    const resolvedCourseId = courseId ?? (digestSprintCourseId || null);
    const report =
      kind === "weekly"
        ? generateLocalWeeklyReport(learningDigest)
        : generateLocalExamSprintPlan(learningDigest, resolvedCourseId);
    setDigestKind(kind);
    setDigestTitle(report.title);
    setDigestMarkdown(report.markdown);
    setDigestChannel("local");
    setDigestPaste("");
    setDigestError(null);
    setDigestOpen(true);
    persistLatestDigest(kind, report.title, report.markdown, resolvedCourseId);
  };

  const handleToggleAutoWeekly = () => {
    setDigestAutoWeekly((prev) => {
      const next = !prev;
      setWeeklyAutoRefreshEnabled(next);
      return next;
    });
  };

  // 每周首次打开自动用本地算法刷新复盘（仅当开关开启）。
  useEffect(() => {
    if (!digestAutoWeekly) return;
    const weekKey = weekKeyOf(nowMs);
    if (!shouldAutoRefreshWeeklyDigest(getLastAutoWeekKey(), nowMs)) return;
    const report = generateLocalWeeklyReport(learningDigest);
    const stored = saveLatestDigest({
      kind: "weekly",
      title: report.title,
      markdown: report.markdown,
      savedAt: Date.now(),
    });
    setLatestDigest(stored);
    setLastAutoWeekKey(weekKey);
  }, [digestAutoWeekly, learningDigest, nowMs]);

  const handleDigestCopyOpenWebAi = async () => {
    setDigestError(null);
    const copied = await copyTextToClipboard(digestPrompt);
    if (!copied) {
      setDigestError("复制失败，请检查剪贴板权限");
      return;
    }
    const bookmark = selectedDigestWebAi;
    if (!bookmark) {
      setDigestError("还没有可用的免费网页 AI 书签，请到学习 Web 恢复默认书签");
      return;
    }
    const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    try {
      if (bookmark.openExternal) {
        if (inTauri) await api.openExternalUrl(bookmark.url);
        else window.open(bookmark.url, "_blank", "noopener,noreferrer");
      } else if (inTauri) {
        await api.openStudyWebWindow(bookmark.url, bookmark.name);
      } else {
        window.open(bookmark.url, "_blank", "noopener,noreferrer");
      }
    } catch {
      try {
        window.open(bookmark.url, "_blank", "noopener,noreferrer");
      } catch {
        // ignore popup failure
      }
    }
    onToast?.("info", "已复制复盘 Prompt，请在网页 AI 中粘贴发送，再把回复粘贴回下方框");
  };

  const handleDigestApplyPaste = () => {
    const text = digestPaste.trim();
    if (!text) {
      setDigestError("请先粘贴网页 AI 的回复");
      return;
    }
    setDigestMarkdown(text);
    setDigestPaste("");
    setDigestError(null);
    persistLatestDigest(
      digestKind,
      digestTitle || "学习复盘",
      text,
      digestKind === "sprint" ? digestSprintCourseId || null : null,
    );
    onToast?.("success", "已把网页 AI 的深度点评写回复盘");
  };

  const handleDigestAiGenerate = async () => {
    if (digestBusy) return;
    setDigestBusy(true);
    setDigestError(null);
    try {
      const providers = await api.listAiProviders();
      const provider = providers.find((item) => item.isDefault) ?? providers[0];
      if (!provider) {
        throw new Error("还没配置 AI 模型：可先用「免费网页 AI 深度润色」或默认本地算法");
      }
      const reply = await api.aiChatCompletion(
        provider.id,
        [
          { role: "system", content: "你是我的学习教练，请只输出 Markdown 学习复盘。" },
          { role: "user", content: digestPrompt },
        ],
        0.4,
      );
      const text = String(reply ?? "").trim();
      if (!text) throw new Error("AI 返回了空内容");
      setDigestMarkdown(text);
      persistLatestDigest(
        digestKind,
        digestTitle || "学习复盘",
        text,
        digestKind === "sprint" ? digestSprintCourseId || null : null,
      );
      onToast?.("success", "AI 已生成深度复盘");
    } catch (error) {
      setDigestError(error instanceof Error ? error.message : String(error));
    } finally {
      setDigestBusy(false);
    }
  };

  const handleDigestSendHarness = async () => {
    if (digestBusy) return;
    if (!onSendDigestToHarness) {
      setDigestError("当前环境暂不支持交给 Harness");
      return;
    }
    setDigestBusy(true);
    setDigestError(null);
    try {
      const ok = await onSendDigestToHarness(digestTitle || "学习复盘", digestPrompt);
      if (ok) onToast?.("success", "已交给 Harness 深度复盘，可在 Harness 面板查看");
      else setDigestError("加入 Harness 队列失败");
    } catch (error) {
      setDigestError(error instanceof Error ? error.message : String(error));
    } finally {
      setDigestBusy(false);
    }
  };

  const handleDigestSaveNote = async () => {
    if (!onSaveDigestNote) {
      setDigestError("当前环境暂不支持保存笔记");
      return;
    }
    if (!digestMarkdown.trim()) {
      setDigestError("还没有可保存的复盘内容");
      return;
    }
    setDigestError(null);
    try {
      const ok = await onSaveDigestNote(digestTitle || "学习复盘", digestMarkdown, [
        "学习复盘",
        digestKind === "sprint" ? "考前冲刺" : "周报",
      ]);
      if (ok) onToast?.("success", "复盘已保存为课程笔记");
      else setDigestError("保存笔记失败");
    } catch (error) {
      setDigestError(error instanceof Error ? error.message : String(error));
    }
  };

  const finishFocus = (forceSave = false) => {
    focusTimerActions.finish(forceSave);
  };

  const handleStartFocus = () => {
    // 课程名在开始时定格，切页后（HomePage 已卸载）自动结算也能带上课程归属。
    const picked = activeCourses.find((course) => course.id === focusCourseId);
    if (focusStatus === "idle") {
      focusTimerActions.setCourse(focusCourseId, picked?.name ?? "");
    }
    focusTimerActions.start();
  };

  const handlePauseFocus = () => {
    focusTimerActions.pause();
  };

  const handlePickFocusCourse = (courseId: string) => {
    const picked = activeCourses.find((course) => course.id === courseId);
    focusTimerActions.setCourse(courseId, picked?.name ?? "");
  };

  const handlePickBind = async (courseName: string, targetCourseId: string) => {
    if (bindingBusy) return;
    setBindingBusy(true);
    try {
      await onBindCourse(courseName, targetCourseId);
      setBindingSlotId(null);
    } finally {
      setBindingBusy(false);
    }
  };

  const handleCreateAndBind = async (courseName: string) => {
    if (bindingBusy) return;
    setBindingBusy(true);
    try {
      await onCreateAndBindCourse(courseName);
      setBindingSlotId(null);
    } finally {
      setBindingBusy(false);
    }
  };

  const handleSubmitNewCourse = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newCourseName.trim();
    if (!name || creatingCourse) return;
    setCreatingCourse(true);
    try {
      const created = await onCreateCourse(name);
      if (created) {
        setNewCourseName("");
        setCreateOpen(false);
      }
    } finally {
      setCreatingCourse(false);
    }
  };
// v1.7 首页信息层级重排：Hero 今天（下一节课 + 今日时间线）+ 课程空间 / 专注·单词书 + 快捷条
  type TimelineEntry =
    | { key: string; sortKey: number; kind: "class"; row: TodaySlotRow }
    | { key: string; sortKey: number; kind: "action"; item: TodayActionItem; timeLabel: string };

  const todayMinutesNow = useMemo(() => {
    const d = new Date(nowMs);
    return d.getHours() * 60 + d.getMinutes();
  }, [nowMs]);

  const featuredRow = useMemo<TodaySlotRow | null>(() => {
    const rows = today.rows;
    return (
      rows.find((r) => r.status === "ongoing") ??
      rows.find((r) => r.status === "upcoming") ??
      rows.find((r) => r.status === "later") ??
      null
    );
  }, [today.rows]);

  const featuredSlotInfo = useMemo(() => {
    if (!featuredRow) return null;
    const { slot, startTime, endTime, status } = featuredRow;
    const bound = slot.courseId ? courseById.get(slot.courseId) : undefined;
    const timeLabel =
      startTime && endTime ? `${startTime} - ${endTime}` : `第 ${slot.startPeriod}-${slot.endPeriod} 节`;
    const statusLabel =
      status === "ongoing" ? "进行中" : status === "upcoming" ? "即将开始" : status === "later" ? "稍后" : "已结束";
    return { slot, status, bound, timeLabel, statusLabel };
  }, [featuredRow, courseById]);

  const featuredCountdown = useMemo(() => {
    if (!featuredRow) return "";
    const startMin = hhmmToMinutes(featuredRow.startTime);
    const endMin = hhmmToMinutes(featuredRow.endTime);
    const fmt = (mins: number) => {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      if (h > 0 && m > 0) return `${h} 小时 ${m} 分钟`;
      if (h > 0) return `${h} 小时`;
      return `${Math.max(0, m)} 分钟`;
    };
    if (featuredRow.status === "ongoing") {
      const left = Number.isNaN(endMin) ? 0 : Math.max(0, endMin - todayMinutesNow);
      return `进行中 · 还剩 ${fmt(left)}`;
    }
    if (featuredRow.status === "upcoming" || featuredRow.status === "later") {
      const diff = Number.isNaN(startMin) ? 0 : Math.max(0, startMin - todayMinutesNow);
      return diff <= 0 ? "即将开始" : `距上课还有 ${fmt(diff)}`;
    }
    return "已结束";
  }, [featuredRow, todayMinutesNow]);

  // 今日时间线：今日课程 + 3 天内 DDL + 到期复习，按时间顺序合并（取代原「今日行动流」与「今日课表」列表）。
  const timelineEntries = useMemo<TimelineEntry[]>(() => {
    const dayStart = new Date(nowMs);
    dayStart.setHours(0, 0, 0, 0);
    const deadlineDayOffset = (dueDate: string): number => {
      const parts = dueDate.split("-").map(Number);
      if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return 0;
      const due = new Date(parts[0], parts[1] - 1, parts[2]).getTime();
      if (Number.isNaN(due)) return 0;
      return Math.round((due - dayStart.getTime()) / 86400000);
    };
    const entries: TimelineEntry[] = [];
    today.rows.forEach((row, index) => {
      const startMin = hhmmToMinutes(row.startTime);
      entries.push({
        key: `class:${row.slot.id}`,
        sortKey: Number.isNaN(startMin) ? 24 * 60 + index : startMin,
        kind: "class",
        row,
      });
    });
    for (const item of actionItems) {
      if (item.kind === "class") continue;
      if (item.kind === "deadline") {
        const dl = item.deadlineId ? deadlines.find((d) => d.id === item.deadlineId) : undefined;
        const offset = dl ? deadlineDayOffset(dl.dueDate) : 0;
        entries.push({
          key: `action:${item.id}`,
          sortKey: offset * 1440,
          kind: "action",
          item,
          timeLabel: dl ? dl.dueDate.slice(5) : "DDL",
        });
      } else {
        entries.push({
          key: `action:${item.id}`,
          sortKey: 23 * 60 + 59,
          kind: "action",
          item,
          timeLabel: "今天",
        });
      }
    }
    return entries.sort((a, b) => a.sortKey - b.sortKey);
  }, [today.rows, actionItems, deadlines, nowMs]);

  const timelineExpandedAll = actionsExpanded || bindingSlotId !== null;
  const visibleTimeline = timelineExpandedAll ? timelineEntries : timelineEntries.slice(0, 6);

  const handleHeroCta = () => {
    if (!featuredSlotInfo) return;
    if (featuredSlotInfo.bound) {
      onEnterCourse(featuredSlotInfo.bound.id, featuredSlotInfo.slot.courseName);
      return;
    }
    setBindingSlotId((prev) => (prev === featuredSlotInfo.slot.id ? null : featuredSlotInfo.slot.id));
  };

  // 距考试 ≤14 天时，快捷条升级为醒目横幅。
  const examNotice = useMemo(() => {
    const upcoming = learningDigest.exams
      .filter((item) => item.daysLeft >= 0)
      .sort((a, b) => a.daysLeft - b.daysLeft);
    return upcoming[0] ?? null;
  }, [learningDigest.exams]);
  const examBanner = Boolean(examNotice && examNotice.daysLeft <= 14);

  const focusSubLabel =
    focusStatus === "running"
      ? focusMode === "pomodoro"
        ? "专注中 · 倒计时"
        : "专注中 · 正计时"
      : focusStatus === "paused"
        ? "已暂停"
        : focusMode === "pomodoro"
          ? `${pomodoroMinutes} 分钟`
          : "正计时";
  // 环形倒计时：番茄钟从满环递减；正计时按每分钟循环提示。
  const focusRingValue =
    focusMode === "pomodoro"
      ? pomodoroTotalSec > 0
        ? 1 - elapsedFocusSec / pomodoroTotalSec
        : 0
      : (elapsedFocusSec % 60) / 60;

  const miniBtn = "!min-h-[44px] xl:!min-h-[34px] !px-2.5 !py-1.5 text-meta";
  const ghostBtn = "!min-h-[44px] xl:!min-h-[32px] !px-2 !py-1 text-meta";
  const actionToneDot = (tone: TodayActionItem["tone"]) =>
    tone === "urgent"
      ? "bg-vermilion-500"
      : tone === "soon"
        ? "bg-amber-500"
        : tone === "class"
          ? "bg-ocean-500"
          : "bg-emerald-600";

  return (
    <div
      className="grid grid-cols-1 gap-4 xl:grid-cols-12 xl:items-stretch"
      data-testid="home-page"
    >
      {/* ================================================================ */}
      {/* 第一行（span 12）：Hero 今天 = 下一节课大卡（7）+ 今日时间线（5）   */}
      {/* ================================================================ */}
      <section className="card-soft min-w-0 p-4 sm:p-5 xl:col-span-12" data-testid="home-hero">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-ink-900/[0.06] text-ink-700">
              <CalendarIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-card-title font-bold leading-tight text-ink-900">
                今天 · {today.weekdayLabel}
              </h2>
              <p className="flex flex-wrap items-center gap-x-1.5 text-meta text-ink-400">
                <span>{today.dateLabel}</span>
                {hasTimetable && (
                  <>
                    <span className="text-ink-300">·</span>
                    <span>第 {today.week} 周</span>
                    <span className="text-ink-300">·</span>
                    <span>今日 {today.rows.length} 节</span>
                  </>
                )}
              </p>
            </div>
          </div>
          {hasTimetable && (
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid="home-open-periods"
                onClick={() => onOpenTimetable("periods")}
                aria-label="编辑课表 / 作息时间"
                title="编辑课表 / 作息时间"
                className={`btn-ghost ${ghostBtn}`}
              >
                <ClockIcon className="h-3.5 w-3.5" />
                编辑
              </button>
              <button
                type="button"
                data-testid="home-open-web-import"
                onClick={() => onOpenTimetable("web-import")}
                aria-label="网页导入课表"
                title="网页导入课表"
                className={`btn-ghost ${ghostBtn}`}
              >
                <SparkleIcon className="h-3.5 w-3.5 text-ocean-600" />
                导入
              </button>
            </div>
          )}
        </header>

        <div
          className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-12 xl:items-stretch"
          data-testid="home-timetable-card"
        >
          {/* 左 7 列：下一节课大卡 / 未配置课表引导 */}
          <div className="flex min-w-0 flex-col xl:col-span-7">
            {!hasTimetable ? (
              <div
                className="flex flex-1 flex-col justify-center rounded-2xl bg-ocean-500/[0.05] p-4 ring-1 ring-ocean-500/20"
                data-testid="home-timetable-guide"
              >
                <p className="font-display text-lead font-bold text-ink-800">还没有配置课表</p>
                <p className="mt-1 text-meta leading-relaxed text-ink-500">
                  导入本学期课表后，这里会显示下一节课倒计时；绑定课程空间后，点一下就能直接进对应课程的教材文件夹。
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="home-empty-web-import"
                    onClick={() => onOpenTimetable("web-import")}
                    className="btn-primary !min-h-[44px] xl:!min-h-[38px] !px-3.5 !py-1.5 text-meta"
                  >
                    <SparkleIcon className="h-4 w-4" />
                    导入课表 / 网页导入
                  </button>
                  <button
                    type="button"
                    data-testid="home-empty-add"
                    onClick={() => onOpenTimetable("edit")}
                    className="btn-secondary !min-h-[44px] xl:!min-h-[38px] !px-3.5 !py-1.5 text-meta"
                  >
                    <PlusIcon className="h-4 w-4" />
                    手动添加
                  </button>
                  <button
                    type="button"
                    data-testid="home-empty-ai-image"
                    onClick={() => onOpenTimetable("ai-image")}
                    className={`btn-ghost ${ghostBtn}`}
                  >
                    AI 截图识图
                  </button>
                </div>
              </div>
            ) : today.rows.length === 0 ? (
              <div
                className="flex flex-1 flex-wrap items-center justify-between gap-3 rounded-2xl bg-paper-100/60 px-4 py-4"
                data-testid="home-today-empty"
              >
                <div className="min-w-0">
                  <p className="font-display text-lead font-bold text-ink-800">今日无排课</p>
                  <p className="mt-0.5 text-meta leading-relaxed text-ink-400">
                    今天没有要上的课，可以整理笔记、读教材，或者背一组单词。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTimetable("grid")}
                  className={`btn-secondary shrink-0 ${ghostBtn}`}
                >
                  查看本周课表
                </button>
              </div>
            ) : featuredSlotInfo ? (
              <div
                className="flex flex-1 flex-col justify-center rounded-2xl bg-ink-900/[0.03] p-4 sm:p-5"
                data-testid="home-hero-slot"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`chip border ${
                      featuredSlotInfo.status === "ongoing"
                        ? "border-ocean-500/40 bg-ocean-500/[0.14] text-ocean-700"
                        : "border-ink-900/[0.12] bg-paper-50 text-ink-600"
                    }`}
                  >
                    {featuredSlotInfo.statusLabel}
                  </span>
                  <span className="font-mono text-meta font-semibold tabular-nums text-ink-500">
                    {featuredSlotInfo.timeLabel}
                  </span>
                  {featuredSlotInfo.bound && (
                    <span className="chip max-w-full border-emerald-600/25 bg-emerald-600/10 text-emerald-800">
                      <CheckIcon className="h-3 w-3 shrink-0" />
                      <span className="min-w-0 truncate">已绑定：{featuredSlotInfo.bound.name}</span>
                    </span>
                  )}
                </div>
                <h3 className="mt-2 min-w-0 break-words font-display text-2xl font-bold leading-tight text-ink-900 sm:text-3xl">
                  {featuredSlotInfo.slot.courseName}
                </h3>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-500">
                  <span className="inline-flex items-center gap-1">
                    <PinIcon className="h-3.5 w-3.5" />
                    {featuredSlotInfo.slot.location || "地点待定"}
                  </span>
                  {featuredSlotInfo.slot.teacher && <span>· {featuredSlotInfo.slot.teacher}</span>}
                  <span>
                    · 第 {featuredSlotInfo.slot.startPeriod}-{featuredSlotInfo.slot.endPeriod} 节
                  </span>
                </p>
                <p
                  data-testid="home-hero-countdown"
                  className={`mt-3 font-display text-lead font-bold ${
                    featuredSlotInfo.status === "ongoing" ? "text-ocean-700" : "text-ink-800"
                  }`}
                >
                  {featuredCountdown}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="home-hero-cta"
                    onClick={handleHeroCta}
                    className="btn-primary !min-h-[44px] !px-4 !py-2 text-body"
                  >
                    {featuredSlotInfo.bound ? (
                      <>
                        上课 → 进入课程文件夹
                        <ArrowUpRightIcon className="h-4 w-4" />
                      </>
                    ) : (
                      "绑定课程空间"
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenTimetable("grid")}
                    className={`btn-ghost ${ghostBtn}`}
                  >
                    查看本周课表
                  </button>
                </div>
              </div>
            ) : (
              <div
                className="flex flex-1 flex-wrap items-center justify-between gap-3 rounded-2xl bg-paper-100/60 px-4 py-4"
                data-testid="home-hero-done"
              >
                <div className="min-w-0">
                  <p className="font-display text-lead font-bold text-ink-800">今日课程已全部结束</p>
                  <p className="mt-0.5 text-meta leading-relaxed text-ink-400">
                    今日共 {today.rows.length} 节 · 复盘一下今天的笔记，或者开始一组专注。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTimetable("grid")}
                  className={`btn-secondary shrink-0 ${ghostBtn}`}
                >
                  查看本周课表
                </button>
              </div>
            )}
          </div>

          {/* 右 5 列：今日时间线（课程 + 3 天内 DDL + 到期复习，按时间合并） */}
          <div
            className="flex min-w-0 flex-col xl:col-span-5 xl:border-l xl:border-ink-900/[0.06] xl:pl-4"
            data-testid="home-action-flow"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <ListChecksIcon className="h-4 w-4 shrink-0 text-ocean-700" />
                <h3 className="text-label font-bold text-ink-900">今日时间线</h3>
                <span className="truncate text-meta text-ink-400">
                  {timelineEntries.length > 0 ? `${timelineEntries.length} 项 · 按时间排序` : "暂无待办"}
                </span>
              </div>
              {timelineEntries.length > 6 && (
                <button
                  type="button"
                  data-testid="home-action-toggle"
                  onClick={() => setActionsExpanded((open) => !open)}
                  className="shrink-0 text-meta font-semibold text-ocean-700 hover:underline"
                >
                  {timelineExpandedAll ? "收起" : `展开全部 (${timelineEntries.length})`}
                </button>
              )}
            </div>

            {unmasteredMistakeCount > 0 && onOpenMistakePractice && (
              <div
                data-testid="home-mistake-entry"
                className="mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-vermilion-500/[0.06] px-2.5 py-2"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-vermilion-500" />
                  <p className="min-w-0 truncate text-label font-bold text-ink-900">
                    待攻克错题 {unmasteredMistakeCount} 道
                    <span className="ml-1.5 text-meta font-normal text-ink-400">
                      遮盖解析重刷，评分联动 FSRS
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="home-mistake-go"
                  onClick={onOpenMistakePractice}
                  className={`btn-secondary shrink-0 whitespace-nowrap ${miniBtn}`}
                >
                  去重刷 →
                </button>
              </div>
            )}

            {timelineEntries.length === 0 ? (
              <p className="mt-2 rounded-xl bg-paper-100/60 px-3 py-2.5 text-meta text-ink-400">
                今天没有临近截止或到期复习，可以自由安排学习。
              </p>
            ) : (
              <ul className="mt-1 min-w-0 divide-y divide-ink-900/[0.06]">
                {visibleTimeline.map((entry) => {
                  if (entry.kind === "class") {
                    const { slot, startTime, endTime, status } = entry.row;
                    const highlight = status === "ongoing" || status === "upcoming";
                    const bound = slot.courseId ? courseById.get(slot.courseId) : undefined;
                    const binderOpen = bindingSlotId === slot.id;
                    const timeLabel = startTime || `第 ${slot.startPeriod} 节`;
                    const rangeLabel =
                      startTime && endTime
                        ? `${startTime}-${endTime}`
                        : `第 ${slot.startPeriod}-${slot.endPeriod} 节`;
                    return (
                      <li key={entry.key} data-testid={`home-slot-${slot.id}`} className="py-2">
                        <div className="flex items-start gap-2">
                          <span
                            className="w-10 shrink-0 pt-0.5 font-mono text-meta font-semibold tabular-nums text-ink-600"
                            title={`第 ${slot.startPeriod}-${slot.endPeriod} 节`}
                          >
                            {timeLabel}
                          </span>
                          <span
                            className="mt-[7px] h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: slot.color }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="flex min-w-0 items-center gap-1.5">
                              <span className="min-w-0 truncate text-label font-bold text-ink-900">
                                {slot.courseName}
                              </span>
                              {status === "ongoing" && (
                                <span className="chip shrink-0 border-ocean-500/35 bg-ocean-500/[0.14] text-ocean-700">
                                  进行中
                                </span>
                              )}
                              {status === "upcoming" && (
                                <span className="chip shrink-0 border-ocean-500/25 bg-ocean-500/[0.08] text-ocean-700">
                                  即将开始
                                </span>
                              )}
                              {status === "done" && (
                                <span className="chip shrink-0 border-ink-900/10 bg-ink-900/[0.04] text-ink-400">
                                  已结束
                                </span>
                              )}
                            </p>
                            <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1 text-meta text-ink-400">
                              <PinIcon className="h-3 w-3 shrink-0" />
                              <span className="min-w-0 truncate">{slot.location || "地点待定"}</span>
                              {slot.teacher && <span className="min-w-0 truncate">· {slot.teacher}</span>}
                              <span className="whitespace-nowrap">· {rangeLabel}</span>
                            </p>
                            {bound ? (
                              <button
                                type="button"
                                data-testid={`home-bound-badge-${slot.id}`}
                                onClick={() => setBindingSlotId(binderOpen ? null : slot.id)}
                                title="点击修改绑定"
                                aria-expanded={binderOpen}
                                className="chip mt-1.5 max-w-full border-emerald-600/25 bg-emerald-600/10 text-emerald-800 transition hover:bg-emerald-600/20"
                              >
                                <CheckIcon className="h-3 w-3 shrink-0" />
                                <span className="min-w-0 truncate">已绑定：{bound.name}</span>
                              </button>
                            ) : (
                              <span className="chip mt-1.5 border-ink-900/[0.14] bg-ink-900/[0.04] text-ink-500">
                                未绑定课程
                              </span>
                            )}
                          </div>
                          {bound ? (
                            <button
                              type="button"
                              data-testid={`home-enter-${slot.id}`}
                              onClick={() => onEnterCourse(bound.id, slot.courseName)}
                              className={`${
                                highlight ? "btn-secondary text-ocean-700" : "btn-ghost"
                              } shrink-0 self-center whitespace-nowrap ${miniBtn}`}
                            >
                              上课 →
                            </button>
                          ) : (
                            <button
                              type="button"
                              data-testid={`home-bind-${slot.id}`}
                              onClick={() => setBindingSlotId(binderOpen ? null : slot.id)}
                              aria-expanded={binderOpen}
                              className={`btn-secondary shrink-0 self-center whitespace-nowrap ${miniBtn}`}
                            >
                              去绑定
                            </button>
                          )}
                        </div>

                        {binderOpen && (
                          <div
                            className="mt-2 space-y-2 rounded-xl bg-ocean-500/[0.05] px-2.5 py-2 ring-1 ring-ocean-500/25"
                            data-testid={`home-binder-${slot.id}`}
                          >
                            <span className="block text-meta font-semibold text-ink-600">绑定到课程空间</span>
                            <div className="flex items-center gap-2">
                              <select
                                aria-label={`为「${slot.courseName}」选择要绑定的课程空间`}
                                disabled={bindingBusy}
                                value=""
                                onChange={(event) => {
                                  const value = event.target.value;
                                  if (!value) return;
                                  if (value === "__create__") {
                                    void handleCreateAndBind(slot.courseName);
                                    return;
                                  }
                                  void handlePickBind(slot.courseName, value);
                                }}
                                className="min-w-0 flex-1 rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2.5 py-1.5 text-meta font-medium text-ink-800 outline-none focus:border-ocean-500 focus:ring-2 focus:ring-ocean-500/15"
                              >
                                <option value="">选择已有课程…</option>
                                {activeCourses.map((course) => (
                                  <option key={course.id} value={course.id}>
                                    {course.name}
                                    {course.semester ? ` · ${course.semester}` : ""}
                                  </option>
                                ))}
                                <option value="__create__">＋ 新建同名课程并绑定</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => setBindingSlotId(null)}
                                className={`btn-ghost shrink-0 ${miniBtn}`}
                              >
                                {bindingBusy ? "保存中…" : "取消"}
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  }

                  const { item } = entry;
                  return (
                    <li
                      key={entry.key}
                      data-testid={`home-action-${item.id}`}
                      className="flex items-start gap-2 py-2"
                    >
                      <span className="w-10 shrink-0 pt-0.5 font-mono text-meta font-semibold tabular-nums text-ink-500">
                        {entry.timeLabel}
                      </span>
                      <span
                        aria-hidden="true"
                        className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${actionToneDot(item.tone)}`}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-label font-bold text-ink-900">{item.title}</p>
                        <p className="mt-0.5 truncate text-meta text-ink-400">{item.subtitle}</p>
                      </div>
                      <button
                        type="button"
                        data-testid={`home-action-go-${item.id}`}
                        onClick={() => handleActionGo(item)}
                        className={`btn-secondary shrink-0 self-center whitespace-nowrap ${miniBtn}`}
                      >
                        {item.actionLabel} →
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>

      {/* ================================================================ */}
      {/* 第二行：课程空间（span 8）｜ 右 span 4 纵排专注计时 + 单词书          */}
      {/* ================================================================ */}
      <section
        className="card-soft flex min-w-0 flex-col p-3.5 sm:p-4 xl:col-span-8"
        data-testid="home-course-space"
      >
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink-900/[0.06] text-ink-700">
              <BookOpenIcon className="h-3.5 w-3.5" />
            </span>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <h2 className="font-display text-lead font-bold leading-tight text-ink-900">
                课程空间
              </h2>
              <p className="text-meta text-ink-400">
                共 {activeCourses.length} 门进行中的课程 · 点卡片直接进教材文件夹
              </p>
            </div>
          </div>
        </header>

        {!createOpen && (
          <div className="mt-3 flex flex-1 flex-col justify-center">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {activeCourses.map((course) => {
              const docCount = docsByCourse.get(course.id) ?? 0;
              return (
                <button
                  key={course.id}
                  type="button"
                  data-testid={`home-course-${course.id}`}
                  onClick={() => onOpenCourse(course.id)}
                  className="group relative flex min-h-[176px] min-w-0 flex-col items-start justify-between gap-3 overflow-hidden rounded-2xl bg-paper-100/70 p-3.5 text-left ring-1 ring-ink-900/[0.05] transition duration-150 hover:-translate-y-0.5 hover:bg-paper-50 hover:shadow-soft hover:ring-ocean-500/25 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ocean-500/15"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -bottom-4 -right-1 font-display text-[88px] font-black leading-none opacity-[0.06]"
                    style={{ color: course.color || "#3d5d82" }}
                  >
                    {course.name.trim().slice(0, 1) || "课"}
                  </span>
                  <span
                    className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl font-display text-base font-bold text-paper-50 shadow-sm"
                    style={{ backgroundColor: course.color || "#3d5d82" }}
                    aria-hidden="true"
                  >
                    {course.name.trim().slice(0, 1) || "课"}
                  </span>
                  <span className="relative block w-full min-w-0">
                    <span className="block truncate font-display text-lead font-bold text-ink-900">
                      {course.name}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-meta text-ink-400">
                      <span className="font-semibold text-ink-600">
                        {documentsLoading && documents.length === 0 ? "…" : docCount} 份教材
                      </span>
                      <span className="text-ink-300">·</span>
                      <span>{course.noteCount} 篇笔记</span>
                      {course.semester && (
                        <>
                          <span className="text-ink-300">·</span>
                          <span className="min-w-0 truncate">{course.semester}</span>
                        </>
                      )}
                    </span>
                    <span className="mt-1.5 inline-flex items-center gap-1 text-meta font-semibold text-ocean-700 opacity-0 transition group-hover:opacity-100">
                      进入教材
                      <ArrowUpRightIcon className="h-3 w-3" />
                    </span>
                  </span>
                </button>
              );
            })}
            <button
              type="button"
              data-testid="home-course-manage"
              onClick={() => setCreateOpen(true)}
              className="flex min-h-[176px] min-w-0 flex-col items-start justify-between gap-2 rounded-2xl border border-dashed border-ink-900/15 p-3.5 text-left text-ink-600 transition hover:border-ocean-500/40 hover:bg-ocean-500/[0.04] hover:text-ocean-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ocean-500/15"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-ink-900/[0.05] text-ink-500">
                <PlusIcon className="h-5 w-5" />
              </span>
              <span className="block min-w-0">
                <span className="block text-body font-semibold">新建课程</span>
                <span className="block text-meta text-ink-400">行内创建 · 工作区管理</span>
              </span>
            </button>
            </div>
          </div>
        )}

        {createOpen && (
          <form
            onSubmit={handleSubmitNewCourse}
            data-testid="home-course-manage"
            className="mt-4 flex max-w-md flex-col gap-2 rounded-2xl border border-dashed border-ocean-500/40 bg-paper-50/60 p-3"
          >
            <input
              autoFocus
              value={newCourseName}
              onChange={(event) => setNewCourseName(event.target.value)}
              placeholder="新课程名称"
              maxLength={60}
              disabled={creatingCourse}
              className="field !px-2.5 !py-1.5 text-meta"
              aria-label="新课程名称"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="submit"
                disabled={creatingCourse || !newCourseName.trim()}
                className="btn-primary !min-h-[44px] xl:!min-h-[34px] !px-3 !py-1.5 text-meta"
              >
                {creatingCourse ? "创建中…" : "创建课程"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setNewCourseName("");
                }}
                className={`btn-ghost ${miniBtn}`}
              >
                取消
              </button>
            </div>
            <span className="text-meta text-ink-400">
              重命名 / 归档 / 删除课程可进入任意课程工作区后在左侧课程栏管理
            </span>
          </form>
        )}

        {activeCourses.length === 0 && !createOpen && (
          <p className="mt-3 rounded-xl bg-paper-100/60 px-3 py-2 text-meta text-ink-400">
            还没有课程空间。点上面的「新建课程」建第一门课，之后就能把课表里的课绑定过来。
          </p>
        )}
      </section>

      <div
        className="flex min-w-0 flex-col gap-4 xl:col-span-4"
        data-testid="home-col-right"
      >
        {/* 专注计时器：横向紧凑（环形倒计时 + 控件）→ 单一主按钮 → 一行本周统计 */}
        <section
          className="card-soft flex min-w-0 flex-1 flex-col p-3.5"
          data-testid="home-focus-card"
        >
          <header className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-ocean-500/[0.12] text-ocean-700">
                <ClockIcon className="h-3.5 w-3.5" />
              </span>
              <h3 className="font-display text-label font-bold text-ink-900">专注计时</h3>
            </div>
            {focusStatus !== "idle" && (
              <span className="chip shrink-0 border-ocean-500/30 bg-ocean-500/10 text-ocean-700">
                {focusStatus === "running" ? "专注中" : "已暂停"}
              </span>
            )}
          </header>

          <div className="mt-2.5 flex items-center gap-3">
            <ProgressRing
              size={110}
              stroke={8}
              value={focusRingValue}
              className={
                focusStatus === "paused"
                  ? "stroke-ink-400 transition-all duration-500"
                  : "stroke-ocean-500 transition-all duration-500"
              }
              trackClassName="stroke-ink-900/[0.07]"
            >
              <div className="text-center">
                <div
                  data-testid="focus-clock"
                  className={`font-mono text-[23px] font-bold leading-none tabular-nums ${
                    focusStatus === "running"
                      ? "text-ocean-700"
                      : focusStatus === "paused"
                        ? "text-ink-500"
                        : "text-ink-900"
                  }`}
                >
                  {formatFocusClock(focusDisplaySec)}
                </div>
                <p className="mt-1 whitespace-nowrap text-meta leading-none text-ink-400">
                  {focusSubLabel}
                </p>
              </div>
            </ProgressRing>

            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <div className="flex items-center gap-0.5 rounded-lg bg-ink-900/[0.05] p-0.5">
                {(
                  [
                    { id: "pomodoro", label: "番茄钟" },
                    { id: "stopwatch", label: "正计时" },
                  ] as const
                ).map((option) => {
                  const active = focusMode === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      data-testid={`focus-mode-${option.id}`}
                      aria-pressed={active}
                      disabled={focusStatus !== "idle"}
                      onClick={() => {
                        if (focusStatus !== "idle") return;
                        focusTimerActions.setMode(option.id);
                      }}
                      className={`min-h-[44px] flex-1 rounded-md px-1.5 text-meta font-semibold transition disabled:opacity-60 xl:min-h-[30px] ${
                        active
                          ? "bg-ink-900 text-paper-50 shadow-sm"
                          : "text-ink-600 hover:bg-ink-900/[0.04] hover:text-ink-900"
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <select
                data-testid="focus-course-select"
                aria-label="绑定专注课程"
                value={focusCourseId}
                disabled={focusStatus !== "idle"}
                onChange={(event) => handlePickFocusCourse(event.target.value)}
                className="field w-full min-w-0 !rounded-lg !px-2.5 !py-1.5 text-meta disabled:opacity-60"
              >
                <option value="">自由专注（不绑定课程）</option>
                {activeCourses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.name}
                  </option>
                ))}
              </select>
              {focusMode === "pomodoro" && (
                <div className="flex flex-wrap items-center gap-1">
                  {([25, 45, 60] as const).map((minutes) => {
                    const active = pomodoroMinutes === minutes;
                    return (
                      <button
                        key={minutes}
                        type="button"
                        data-testid={`focus-preset-${minutes}`}
                        aria-pressed={active}
                        disabled={focusStatus !== "idle"}
                        onClick={() => {
                          if (focusStatus !== "idle") return;
                          focusTimerActions.setPomodoroMinutes(minutes);
                        }}
                        className={`rounded-full border px-2 py-0.5 text-meta font-semibold leading-snug transition disabled:opacity-60 ${
                          active
                            ? "border-ocean-500/40 bg-ocean-500/10 text-ocean-700"
                            : "border-ink-900/[0.12] bg-paper-50 text-ink-600 hover:bg-ink-900/[0.04]"
                        }`}
                      >
                        {minutes} 分钟
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="mt-2.5">
            {focusStatus === "idle" ? (
              <button
                type="button"
                data-testid="focus-start"
                onClick={handleStartFocus}
                className="btn-primary w-full !min-h-[44px] !px-3 !py-2 text-body"
              >
                <PlayIcon className="h-4 w-4" />
                开始专注
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {focusStatus === "running" ? (
                  <button
                    type="button"
                    data-testid="focus-pause"
                    onClick={handlePauseFocus}
                    className="btn-primary flex-1 !min-h-[44px] !px-3 !py-2 text-body"
                  >
                    暂停
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="focus-resume"
                    onClick={handleStartFocus}
                    className="btn-primary flex-1 !min-h-[44px] !px-3 !py-2 text-body"
                  >
                    继续
                  </button>
                )}
                {elapsedFocusSec > 0 && elapsedFocusSec < 60 && (
                  <button
                    type="button"
                    data-testid="focus-save-early"
                    onClick={() => finishFocus(true)}
                    className="btn-secondary !min-h-[44px] !px-3 !py-2 text-meta"
                  >
                    提前保存
                  </button>
                )}
                <button
                  type="button"
                  data-testid="focus-finish"
                  onClick={() => finishFocus(false)}
                  className="btn-secondary !min-h-[44px] !px-3 !py-2 text-meta"
                >
                  结束
                </button>
              </div>
            )}
          </div>

          {focusNotice && (
            <p data-testid="focus-notice" className="mt-1.5 text-meta font-medium text-ocean-700">
              {focusNotice}
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-ink-900/[0.06] pt-2 text-meta text-ink-500">
            <span className="inline-flex min-w-0 items-baseline gap-1 whitespace-nowrap">
              今日
              <b data-testid="focus-today-total" className="font-mono text-label font-bold text-ink-900">
                {formatFocusDuration(focusSummary.todaySec)}
              </b>
            </span>
            <span aria-hidden="true" className="h-3 w-px shrink-0 bg-ink-900/10" />
            <span className="inline-flex min-w-0 items-baseline gap-1 whitespace-nowrap">
              本周
              <b data-testid="focus-week-total" className="font-mono text-label font-bold text-ocean-700">
                {formatFocusDuration(focusSummary.weekSec)}
              </b>
            </span>
            <span aria-hidden="true" className="h-3 w-px shrink-0 bg-ink-900/10" />
            <span className="inline-flex min-w-0 items-baseline gap-1 whitespace-nowrap">
              连续
              <b className="font-mono text-label font-bold text-ink-900">{focusSummary.streakDays}</b>
              天
            </span>
            {topFocusCourses.length === 0 && (
              <span className="min-w-0 truncate text-ink-400">· 暂无排行</span>
            )}
          </div>

          {topFocusCourses.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {topFocusCourses.map((course, index) => {
                const width =
                  maxCourseSec > 0
                    ? Math.max(4, Math.round((course.durationSec / maxCourseSec) * 100))
                    : 0;
                return (
                  <li key={course.courseId ?? `free-${course.courseName}-${index}`} data-testid={`focus-rank-${index}`}>
                    <div className="flex items-center justify-between gap-2 text-meta">
                      <span className="min-w-0 truncate font-semibold text-ink-700">{course.courseName}</span>
                      <span className="shrink-0 font-mono text-ink-500">
                        {formatFocusDuration(course.durationSec)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-ink-900/[0.07]">
                      <span
                        className="block h-full rounded-full bg-ocean-500 transition-all duration-300"
                        style={{ width: `${width}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* 单词书：小进度环 + 单一主按钮 */}
        <section className="card-soft flex min-w-0 flex-1 flex-col p-3.5" data-testid="home-wordbook">
          <header className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-emerald-600/10 text-emerald-700">
                <BookOpenIcon className="h-3.5 w-3.5" />
              </span>
              <h3 className="font-display text-label font-bold text-ink-900">单词书 · 每日背词</h3>
            </div>
            <span className="shrink-0 text-meta text-ink-400">共 {vocabToday.total} 词</span>
          </header>

          <div className="mt-2.5 flex items-center gap-3">
            <div
              role="progressbar"
              aria-valuenow={vocabToday.progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="今日单词进度"
              className="shrink-0"
            >
              <ProgressRing
                size={58}
                stroke={6}
                value={vocabToday.progress / 100}
                className="stroke-emerald-600 transition-all duration-300"
                trackClassName="stroke-ink-900/[0.07]"
              >
                <span className="font-mono text-meta font-bold leading-none text-emerald-800">
                  {vocabToday.progress}%
                </span>
              </ProgressRing>
            </div>
            <div className="grid min-w-0 flex-1 grid-cols-3 gap-1.5">
              <div className="min-w-0">
                <p className="truncate text-meta text-ink-400">待复习</p>
                <p className="font-mono text-body font-bold leading-tight text-ocean-700">
                  {vocabToday.due}
                </p>
              </div>
              <div className="min-w-0">
                <p className="truncate text-meta text-ink-400">新词</p>
                <p className="font-mono text-body font-bold leading-tight text-ink-900">
                  {vocabToday.newWords}
                </p>
              </div>
              <div className="min-w-0">
                <p className="truncate text-meta text-ink-400">今日已背</p>
                <p className="whitespace-nowrap font-mono text-body font-bold leading-tight text-ink-900">
                  {vocabToday.reviewedToday}
                  <span className="text-meta font-semibold text-ink-400">/{vocabToday.dailyGoal}</span>
                </p>
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {vocabChips.map((chip) => {
              const active = activeChip === chip.key;
              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => {
                    setActiveChip(chip.key);
                    onStartVocab();
                  }}
                  title="进入单词本开始背词"
                  className={`chip border transition ${
                    active
                      ? "border-emerald-600/30 bg-emerald-600/10 text-emerald-800"
                      : "border-ink-900/[0.12] bg-paper-50 text-ink-600 hover:bg-ink-900/[0.04]"
                  }`}
                >
                  {chip.label}
                  <span className="ml-1 font-mono text-meta text-ink-400">{chip.count}</span>
                </button>
              );
            })}
          </div>

          <div className="mt-auto pt-3">
            <button
              type="button"
              data-testid="home-start-vocab"
              onClick={onStartVocab}
              className="btn-primary w-full !min-h-[44px] !px-3 !py-2 text-body"
            >
              <PlayIcon className="h-4 w-4" />
              开始背单词
            </button>
            <p className="mt-1.5 text-center text-meta text-ink-400">
              {vocabToday.remaining > 0
                ? `今日还差 ${vocabToday.remaining} 词达标`
                : vocabToday.todayPlan > 0
                  ? "今日计划已完成，可继续加练"
                  : "还没有单词卡，先去闪卡页导入单词"}
            </p>
          </div>
        </section>
      </div>

      {/* ================================================================ */}
      {/* 第三行（span 12）：细快捷条（学习 Web 站点 + 周报/冲刺）；          */}
      {/* 距考试 ≤14 天时升级为醒目横幅                                       */}
      {/* ================================================================ */}
      <section
        className={`min-w-0 rounded-2xl px-3 py-2 shadow-soft ring-1 xl:col-span-12 ${
          examBanner
            ? "bg-amber-400/15 ring-amber-500/40"
            : "bg-paper-50/95 ring-ink-900/[0.05]"
        }`}
        data-testid="home-quick-bar"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {examBanner && examNotice && (
            <div
              data-testid="home-exam-banner"
              className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-auto"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-amber-500/20 text-amber-800">
                <AlertTriangleIcon className="h-4 w-4" />
              </span>
              <p className="min-w-0 text-label font-bold text-amber-900">
                {examNotice.daysLeft === 0 ? (
                  <>今天考试：{examNotice.courseName || examNotice.title}</>
                ) : (
                  <>
                    距离「{examNotice.courseName || examNotice.title}」考试还有{" "}
                    <span className="font-mono text-body">{examNotice.daysLeft}</span> 天
                  </>
                )}
                <span className="ml-1.5 text-meta font-normal text-amber-800/80">
                  0 元本地冲刺计划已就绪
                </span>
              </p>
            </div>
          )}

          <div
            data-testid="home-web-card"
            className="flex w-full min-w-0 flex-wrap items-center gap-1.5 xl:w-auto xl:flex-1"
          >
            <span className="inline-flex shrink-0 items-center gap-1.5 text-meta font-bold text-ink-700">
              <MonitorIcon className="h-4 w-4 text-ocean-700" />
              学习 Web
            </span>
            <button
              type="button"
              data-testid="home-web-open"
              onClick={onOpenWeb}
              className="btn-ghost !min-h-[32px] !px-2 !py-0.5 text-meta text-ocean-700"
            >
              进入空间 →
            </button>
            {webShortcuts.map((bookmark) => (
              <button
                key={bookmark.id}
                type="button"
                data-testid={`home-web-chip-${bookmark.id}`}
                onClick={() => onOpenWebUrl?.(bookmark.url, bookmark.name)}
                title={`${bookmark.name} · ${webHostname(bookmark.url)}`}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-full bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 ring-1 ring-ink-900/[0.06] transition hover:bg-ocean-500/[0.06] hover:text-ocean-800"
              >
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-ocean-500" />
                {bookmark.name}
              </button>
            ))}
            {webShortcuts.length === 0 && (
              <span className="text-meta text-ink-400">
                还没有书签，进入学习 Web 空间添加常用网站或恢复默认书签。
              </span>
            )}
          </div>

          <div
            data-testid="home-digest-card"
            className="flex w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 xl:w-auto xl:shrink-0"
          >
            <span className="inline-flex shrink-0 items-center gap-1 text-meta text-ink-500">
              <SparkleIcon className="h-3.5 w-3.5 text-amber-700" />
              <span className="font-bold text-ink-700">学习周报</span>
              <span className="text-ink-400">· 0 元本地</span>
            </span>
            <button
              type="button"
              data-testid="home-digest-weekly"
              onClick={() => generateDigestLocal("weekly")}
              className="btn-ghost !min-h-[44px] xl:!min-h-[32px] !px-2.5 !py-1 text-meta whitespace-nowrap"
            >
              本周复盘
            </button>
            <button
              type="button"
              data-testid="home-digest-sprint"
              onClick={() => generateDigestLocal("sprint")}
              className={`${
                examBanner ? "btn-primary" : "btn-secondary"
              } !min-h-[44px] xl:!min-h-[32px] !px-2.5 !py-1 text-meta whitespace-nowrap`}
            >
              考前冲刺
            </button>
            <label
              className="inline-flex cursor-pointer items-center gap-1.5 text-meta leading-snug text-ink-500"
              title="每周首次打开自动用本地算法刷新复盘"
            >
              <input
                type="checkbox"
                data-testid="home-digest-auto-weekly"
                checked={digestAutoWeekly}
                onChange={handleToggleAutoWeekly}
                className="h-3.5 w-3.5 shrink-0 accent-ocean-600"
              />
              <span className="whitespace-nowrap">自动刷新</span>
            </label>
            {latestDigest && (
              <span
                data-testid="home-digest-latest"
                className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full bg-ink-900/[0.04] px-2 py-0.5 text-meta text-ink-500"
              >
                <span className="min-w-0 max-w-[150px] truncate">上次：{latestDigest.title}</span>
                <button
                  type="button"
                  data-testid="home-digest-reopen"
                  onClick={() => {
                    setDigestKind(latestDigest.kind);
                    setDigestTitle(latestDigest.title);
                    setDigestMarkdown(latestDigest.markdown);
                    setDigestChannel("local");
                    setDigestError(null);
                    setDigestOpen(true);
                  }}
                  className="shrink-0 font-semibold text-ocean-700 hover:underline"
                >
                  查看
                </button>
              </span>
            )}
          </div>
        </div>
      </section>

      {digestOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label="学习复盘"
          data-testid="digest-drawer"
          onClick={(event) => {
            if (event.target === event.currentTarget) setDigestOpen(false);
          }}
        >
          <div className="my-4 w-full max-w-3xl rounded-3xl border border-ink-900/10 bg-paper-50 shadow-lift">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.07] px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <h2
                  data-testid="digest-title"
                  className="truncate font-display text-lg font-bold text-ink-900"
                >
                  {digestTitle || "学习复盘"}
                </h2>
                <p className="text-meta text-ink-400">
                  {digestKind === "weekly" ? "本周复盘" : "考前冲刺"} · 默认 0 元本地秒出 · 可选深度润色
                </p>
              </div>
              <button
                type="button"
                data-testid="digest-close"
                onClick={() => setDigestOpen(false)}
                aria-label="关闭复盘"
                className="rounded-lg p-1.5 text-ink-400 transition hover:bg-ink-900/[0.06] hover:text-ink-700"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </header>

            <div className="space-y-3 px-4 py-4 sm:px-5">
              <div
                role="tablist"
                aria-label="复盘生成通道"
                data-testid="digest-channels"
                className="flex flex-wrap gap-0.5 rounded-xl bg-ink-900/[0.05] p-0.5"
              >
                {(
                  [
                    { id: "local", label: "0 元本地算法" },
                    { id: "webai", label: "免费网页 AI 深度润色" },
                    { id: "ai", label: "进阶：AI 自动生成" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={digestChannel === item.id}
                    data-testid={`digest-channel-${item.id}`}
                    onClick={() => {
                      setDigestChannel(item.id);
                      setDigestError(null);
                    }}
                    className={
                      digestChannel === item.id
                        ? "rounded-lg bg-paper-50 px-3 py-1.5 text-meta font-semibold text-ink-800 shadow-sm"
                        : "rounded-lg px-3 py-1.5 text-meta font-semibold text-ink-500 hover:text-ink-700"
                    }
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {digestKind === "sprint" && (
                <label className="flex flex-wrap items-center gap-2 text-meta text-ink-500">
                  冲刺课程
                  <select
                    data-testid="digest-sprint-course"
                    value={digestSprintCourseId}
                    onChange={(event) => {
                      const value = event.target.value;
                      setDigestSprintCourseId(value);
                      const plan = generateLocalExamSprintPlan(learningDigest, value || null);
                      setDigestTitle(plan.title);
                      setDigestMarkdown(plan.markdown);
                      persistLatestDigest("sprint", plan.title, plan.markdown, value || null);
                    }}
                    className="rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-800 outline-none focus:border-ocean-500"
                  >
                    <option value="">自动选择最紧迫课程</option>
                    {activeCourses.map((course) => (
                      <option key={course.id} value={course.id}>
                        {course.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {digestChannel === "local" && (
                <p
                  data-testid="digest-local-note"
                  className="rounded-xl border border-emerald-600/20 bg-emerald-500/[0.07] px-3 py-2 text-meta leading-relaxed text-emerald-800"
                >
                  已由纯本地算法生成（0 联网 · 0 API 费）：聚合近 7 天专注、14 天 DDL/考试、错题错因与闪卡生词。可直接存为笔记，或切换上方通道让 AI 深度点评。
                </p>
              )}

              {digestChannel === "webai" && (
                <div
                  data-testid="digest-webai-panel"
                  className="space-y-2 rounded-2xl border border-ocean-500/25 bg-ocean-500/[0.04] p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      data-testid="digest-webai-select"
                      aria-label="选择免费网页 AI"
                      value={selectedDigestWebAi?.id ?? ""}
                      onChange={(event) => setDigestWebAiId(event.target.value)}
                      className="rounded-lg border border-ink-900/[0.14] bg-paper-50 px-2 py-1.5 text-meta font-semibold text-ink-800 outline-none focus:border-ocean-500"
                    >
                      {aiWebBookmarks.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                          {item.openExternal ? "（系统浏览器）" : ""}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      data-testid="digest-copy-open-webai"
                      onClick={() => void handleDigestCopyOpenWebAi()}
                      className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta"
                    >
                      复制 Prompt 并打开网页 AI
                    </button>
                  </div>
                  <p className="text-meta leading-relaxed text-ink-500">
                    零风控：只复制 Prompt 并打开官方网页，不提取 Cookie、不代理请求、不自动填表 / 自动发送；请手动粘贴发送后把回复粘贴回下方。
                  </p>
                  <textarea
                    data-testid="digest-paste-reply"
                    value={digestPaste}
                    onChange={(event) => setDigestPaste(event.target.value)}
                    rows={4}
                    placeholder="把网页 AI 的深度复盘回复粘贴到这里…"
                    className="field w-full !py-2 text-sm leading-relaxed"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      data-testid="digest-apply-reply"
                      onClick={handleDigestApplyPaste}
                      className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta"
                    >
                      写回复盘
                    </button>
                  </div>
                </div>
              )}

              {digestChannel === "ai" && (
                <div
                  data-testid="digest-ai-panel"
                  className="flex flex-wrap items-center gap-2 rounded-2xl border border-ink-900/10 bg-paper-50 p-3"
                >
                  <button
                    type="button"
                    data-testid="digest-ai-generate"
                    disabled={digestBusy}
                    onClick={() => void handleDigestAiGenerate()}
                    className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta disabled:opacity-50"
                  >
                    {digestBusy ? "AI 生成中…" : "用已配置 AI / Ollama 自动生成"}
                  </button>
                  <span className="text-meta text-ink-400">
                    已配置模型 / 本机 Ollama 时可一键生成；未配置请用「免费网页 AI 深度润色」。
                  </span>
                </div>
              )}

              {digestError && (
                <p
                  data-testid="digest-error"
                  className="rounded-xl border border-amber-500/35 bg-amber-400/15 px-3 py-2 text-meta text-amber-900"
                >
                  {digestError}
                </p>
              )}

              <div
                data-testid="digest-markdown"
                className="max-h-[46vh] overflow-y-auto rounded-2xl border border-ink-900/[0.08] bg-paper-50 p-3.5"
              >
                <MarkdownBody markdown={digestMarkdown || "（暂无复盘内容）"} expanded />
              </div>
            </div>

            <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-ink-900/[0.07] px-4 py-3 sm:px-5">
              <button
                type="button"
                data-testid="digest-regenerate-local"
                onClick={() => generateDigestLocal(digestKind)}
                className="btn-secondary !min-h-[34px] !px-3 !py-1.5 text-meta"
              >
                重新生成本地版本
              </button>
              <button
                type="button"
                data-testid="digest-send-harness"
                disabled={digestBusy}
                onClick={() => void handleDigestSendHarness()}
                className="btn-secondary !min-h-[34px] !px-3 !py-1.5 text-meta disabled:opacity-50"
              >
                交给 Harness 深度复盘
              </button>
              <button
                type="button"
                data-testid="digest-save-note"
                onClick={() => void handleDigestSaveNote()}
                className="btn-primary !min-h-[34px] !px-3.5 !py-1.5 text-meta"
              >
                存为课程笔记
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
