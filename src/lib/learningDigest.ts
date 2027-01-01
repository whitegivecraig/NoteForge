import type { Course, Deadline, Flashcard, Note } from "./api";
import { daysUntilDue, localDateKey } from "./deadlines.ts";
import { mistakeMastery, splitMistakeTags } from "./mistake.ts";
import { computeVocabToday, isVocabCard, isVocabCourse } from "./vocab.ts";
import type { FocusSessionRecord } from "./focusTimer.ts";
import type { TimetableConfig } from "./timetable.ts";

/**
 * v1.3 Batch 4：零成本学习周报 & 考前冲刺（纯本地算法引擎，0 服务器 / 0 API 费）。
 * 本文件不依赖 React / Tauri，qa/pure.mjs 可直接用 Node 类型剥离运行。
 */

export const LATEST_DIGEST_STORAGE_KEY = "noteforge:latest-digest:v1";
export const WEEKLY_AUTO_REFRESH_STORAGE_KEY = "noteforge:digest-auto-weekly:v1";
export const LAST_AUTO_WEEK_STORAGE_KEY = "noteforge:digest-auto-week:v1";

export interface DigestStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultDigestStore(): DigestStore | null {
  try {
    const candidate = (globalThis as { localStorage?: DigestStore }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

export interface DigestFocusCourse {
  courseId: string | null;
  courseName: string;
  durationSec: number;
  minutes: number;
  sharePct: number;
}

export interface DigestFocus {
  windowDays: number;
  totalSec: number;
  totalMinutes: number;
  dailyAvgMinutes: number;
  activeDays: number;
  streakDays: number;
  courses: DigestFocusCourse[];
}

export interface DigestDeadlineItem {
  id: string;
  title: string;
  courseId: string | null;
  courseName: string;
  dueDate: string;
  daysLeft: number;
  kind: "deadline" | "exam";
}

export interface DigestMistakeReason {
  reason: string;
  count: number;
}

export interface DigestCourseMistake {
  courseId: string;
  courseName: string;
  total: number;
  unmastered: number;
  unmasteredTitles: string[];
  reasons: DigestMistakeReason[];
}

export interface DigestMistakeSummary {
  total: number;
  unmastered: number;
  byCourse: DigestCourseMistake[];
  topReasons: DigestMistakeReason[];
}

export interface DigestFlashcardSummary {
  total: number;
  due: number;
  highLapse: number;
  vocabTotal: number;
  vocabDue: number;
}

export interface DigestWeakCourse {
  courseId: string;
  courseName: string;
  score: number;
  unmasteredMistakes: number;
  dueCards: number;
  focusMinutes: number;
}

export interface DigestNoteSummary {
  total: number;
  recentCount: number;
}

export interface LearningDigest {
  generatedAt: string;
  generatedAtMs: number;
  windowDays: number;
  focus: DigestFocus;
  deadlines: DigestDeadlineItem[];
  exams: DigestDeadlineItem[];
  mistakes: DigestMistakeSummary;
  flashcards: DigestFlashcardSummary;
  weakCourses: DigestWeakCourse[];
  notes: DigestNoteSummary;
  todayClassCount: number;
}

export interface BuildLearningDigestInput {
  courses: readonly Course[];
  deadlines: readonly Deadline[];
  notes: readonly Note[];
  flashcards: readonly Flashcard[];
  focusRecords: readonly FocusSessionRecord[];
  timetableConfig?: TimetableConfig | null;
  now?: Date | number;
}

function toDate(now: Date | number | undefined): Date {
  if (now === undefined) return new Date();
  const date = now instanceof Date ? now : new Date(now);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function isDueCard(card: Flashcard, nowMs: number): boolean {
  if (!card.due) return true;
  const dueMs = Date.parse(card.due);
  return Number.isNaN(dueMs) || dueMs <= nowMs;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** 聚合近 7 天专注、14 天 DDL / 考试、错题 / 错因、闪卡与生词，生成周报/冲刺共用摘要。 */
export function buildLearningDigest(input: BuildLearningDigestInput): LearningDigest {
  const nowDate = toDate(input.now);
  const nowMs = nowDate.getTime();
  const windowDays = 7;
  const cutoff = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate() - (windowDays - 1),
    0,
    0,
    0,
    0,
  ).getTime();

  const activeCourses = (input.courses ?? []).filter(
    (course) => !course.deletedAt && !isVocabCourse(course),
  );
  const courseNameById = new Map<string, string>();
  for (const course of input.courses ?? []) {
    if (!course.deletedAt) courseNameById.set(course.id, course.name);
  }

  // ---- 近 7 天专注 ----
  let totalSec = 0;
  const dayTotals = new Map<string, number>();
  const courseTotals = new Map<string, { courseId: string | null; courseName: string; durationSec: number }>();
  for (const record of input.focusRecords ?? []) {
    const ended = new Date(record.endedAt);
    if (Number.isNaN(ended.getTime())) continue;
    const endedMs = ended.getTime();
    const sec = Math.max(0, Math.round(Number(record.durationSec) || 0));
    if (sec <= 0) continue;
    const dayKey = localDateKey(ended);
    dayTotals.set(dayKey, (dayTotals.get(dayKey) ?? 0) + sec);
    if (endedMs < cutoff || endedMs > nowMs) continue;
    totalSec += sec;
    const courseName = record.courseName?.trim() || "自由专注";
    const key = record.courseId ?? `name:${courseName}`;
    const existing = courseTotals.get(key);
    if (existing) existing.durationSec += sec;
    else courseTotals.set(key, { courseId: record.courseId, courseName, durationSec: sec });
  }
  const focusCourses: DigestFocusCourse[] = [...courseTotals.values()]
    .map((item) => ({
      courseId: item.courseId,
      courseName: item.courseName,
      durationSec: item.durationSec,
      minutes: Math.floor(item.durationSec / 60),
      sharePct: totalSec > 0 ? Math.round((item.durationSec / totalSec) * 100) : 0,
    }))
    .sort((a, b) => b.durationSec - a.durationSec || a.courseName.localeCompare(b.courseName, "zh-CN"));

  let activeDays = 0;
  for (const [dayKey, sec] of dayTotals.entries()) {
    if (sec > 0) {
      const [y, m, d] = dayKey.split("-").map(Number);
      const dayMs = new Date(y, m - 1, d).getTime();
      if (dayMs >= cutoff && dayMs <= nowMs) activeDays += 1;
    }
  }
  let streakDays = 0;
  const cursor = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  if (!dayTotals.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  while (dayTotals.has(localDateKey(cursor)) && streakDays <= dayTotals.size) {
    streakDays += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  const focus: DigestFocus = {
    windowDays,
    totalSec,
    totalMinutes: Math.floor(totalSec / 60),
    dailyAvgMinutes: Math.round(totalSec / 60 / windowDays),
    activeDays,
    streakDays,
    courses: focusCourses,
  };

  // ---- 14 天内 DDL 与考试 ----
  const deadlines: DigestDeadlineItem[] = [];
  for (const deadline of input.deadlines ?? []) {
    if (deadline.done) continue;
    const daysLeft = daysUntilDue(deadline.dueDate, nowDate);
    if (daysLeft === null || daysLeft > 14) continue;
    deadlines.push({
      id: deadline.id,
      title: deadline.title,
      courseId: deadline.courseId ?? null,
      courseName: deadline.courseId ? courseNameById.get(deadline.courseId) ?? "" : "",
      dueDate: deadline.dueDate,
      daysLeft,
      kind: "deadline",
    });
  }
  deadlines.sort((a, b) => a.daysLeft - b.daysLeft || a.dueDate.localeCompare(b.dueDate));

  const exams: DigestDeadlineItem[] = [];
  for (const course of activeCourses) {
    if (!course.examDate) continue;
    const daysLeft = daysUntilDue(course.examDate, nowDate);
    if (daysLeft === null || daysLeft > 14) continue;
    exams.push({
      id: `exam:${course.id}`,
      title: `${course.name} 考试`,
      courseId: course.id,
      courseName: course.name,
      dueDate: course.examDate,
      daysLeft,
      kind: "exam",
    });
  }
  exams.sort((a, b) => a.daysLeft - b.daysLeft || a.dueDate.localeCompare(b.dueDate));

  // ---- 错题与错因 ----
  const cards: Flashcard[] = [...(input.flashcards ?? [])];
  const activeNotes = (input.notes ?? []).filter((note) => !note.deletedAt);
  const mistakeNotes = activeNotes.filter((note) => note.noteType === "mistake");
  const reasonCounts = new Map<string, number>();
  const courseMistakeMap = new Map<string, DigestCourseMistake>();
  let unmasteredTotal = 0;
  for (const note of mistakeNotes) {
    const mastery = mistakeMastery(note.id, cards);
    const unmastered = mastery.state !== "mastered";
    if (unmastered) unmasteredTotal += 1;
    const reasons = splitMistakeTags(note.tags ?? []).reasons;
    for (const reason of reasons) {
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    }
    const courseName = courseNameById.get(note.courseId) ?? "未知课程";
    const existing = courseMistakeMap.get(note.courseId);
    if (existing) {
      existing.total += 1;
      if (unmastered) {
        existing.unmastered += 1;
        existing.unmasteredTitles.push(note.title || "未命名错题");
      }
      for (const reason of reasons) {
        const item = existing.reasons.find((entry) => entry.reason === reason);
        if (item) item.count += 1;
        else existing.reasons.push({ reason, count: 1 });
      }
    } else {
      courseMistakeMap.set(note.courseId, {
        courseId: note.courseId,
        courseName,
        total: 1,
        unmastered: unmastered ? 1 : 0,
        unmasteredTitles: unmastered ? [note.title || "未命名错题"] : [],
        reasons: reasons.map((reason) => ({ reason, count: 1 })),
      });
    }
  }
  const topReasons = [...reasonCounts.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, "zh-CN"))
    .slice(0, 3);
  const byCourse = [...courseMistakeMap.values()]
    .map((item) => ({
      ...item,
      reasons: [...item.reasons].sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason, "zh-CN")),
    }))
    .sort((a, b) => b.unmastered - a.unmastered || b.total - a.total || a.courseName.localeCompare(b.courseName, "zh-CN"));

  const mistakes: DigestMistakeSummary = {
    total: mistakeNotes.length,
    unmastered: unmasteredTotal,
    byCourse,
    topReasons,
  };

  // ---- 闪卡与生词 ----
  let dueCards = 0;
  let highLapse = 0;
  let vocabTotal = 0;
  for (const card of cards) {
    const due = isDueCard(card, nowMs);
    if (due) dueCards += 1;
    if ((card.lapses ?? 0) >= 2 || (card.difficulty ?? 0) >= 7) highLapse += 1;
    if (isVocabCard(card)) {
      vocabTotal += 1;
    }
  }
  // 单词本不再把所有新词都算成「到期」：到期 = 待复习旧词 + 今日按每日目标解锁的新词。
  const vocabToday = computeVocabToday(cards, { now: new Date(nowMs) });
  const vocabDue = vocabToday.due + vocabToday.todayNew;
  const flashcards: DigestFlashcardSummary = {
    total: cards.length,
    due: dueCards,
    highLapse,
    vocabTotal,
    vocabDue,
  };

  // ---- 薄弱学科排行 ----
  const focusMinutesByCourse = new Map<string, number>();
  for (const item of focusCourses) {
    if (item.courseId) {
      focusMinutesByCourse.set(item.courseId, (focusMinutesByCourse.get(item.courseId) ?? 0) + item.minutes);
    }
  }
  const weakCourses: DigestWeakCourse[] = activeCourses
    .map((course) => {
      const unmasteredMistakes = courseMistakeMap.get(course.id)?.unmastered ?? 0;
      const courseDueCards = cards.filter(
        (card) => card.courseId === course.id && isDueCard(card, nowMs),
      ).length;
      const focusMinutes = focusMinutesByCourse.get(course.id) ?? 0;
      const score = round1(
        unmasteredMistakes * 5 + courseDueCards * 1 + (focusMinutes === 0 && courseDueCards + unmasteredMistakes > 0 ? 2 : 0),
      );
      return {
        courseId: course.id,
        courseName: course.name,
        score,
        unmasteredMistakes,
        dueCards: courseDueCards,
        focusMinutes,
      };
    })
    .sort((a, b) => b.score - a.score || a.courseName.localeCompare(b.courseName, "zh-CN"));

  // ---- 笔记与今日课表 ----
  const recentCount = activeNotes.filter((note) => {
    const updatedMs = Date.parse(note.updatedAt || "");
    return !Number.isNaN(updatedMs) && updatedMs >= cutoff && updatedMs <= nowMs;
  }).length;

  const jsDay = nowDate.getDay();
  const weekday = (jsDay === 0 ? 7 : jsDay) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
  const todayClassCount = (input.timetableConfig?.slots ?? []).filter(
    (slot) => slot.weekday === weekday,
  ).length;

  return {
    generatedAt: nowDate.toISOString(),
    generatedAtMs: nowMs,
    windowDays,
    focus,
    deadlines,
    exams,
    mistakes,
    flashcards,
    weakCourses,
    notes: { total: activeNotes.length, recentCount },
    todayClassCount,
  };
}

function formatDurationMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  return hours > 0 ? `${hours} 小时 ${rest} 分钟` : `${rest} 分钟`;
}

function deadlineLabel(item: DigestDeadlineItem): string {
  if (item.daysLeft < 0) return `已逾期 ${-item.daysLeft} 天`;
  if (item.daysLeft === 0) return "今天截止";
  return `还剩 ${item.daysLeft} 天`;
}

export interface GeneratedReport {
  title: string;
  markdown: string;
}

/** 纯本地算法直接产出完整 Markdown 学习周报（0 联网、0 费用）。 */
export function generateLocalWeeklyReport(digest: LearningDigest): GeneratedReport {
  const nowDate = new Date(digest.generatedAtMs);
  const dateLabel = localDateKey(nowDate);
  const title = `本周学习复盘 · ${dateLabel}`;
  const lines: string[] = [];

  lines.push("## 一、本周概览");
  lines.push(
    `- 专注总时长：${formatDurationMinutes(digest.focus.totalMinutes)}（日均 ${digest.focus.dailyAvgMinutes} 分钟，活跃 ${digest.focus.activeDays} 天，连续专注 ${digest.focus.streakDays} 天）`,
  );
  lines.push(
    `- 笔记：共 ${digest.notes.total} 篇，本周更新 ${digest.notes.recentCount} 篇；今日课表 ${digest.todayClassCount} 节`,
  );
  lines.push(
    `- 错题：共 ${digest.mistakes.total} 道，未掌握 ${digest.mistakes.unmastered} 道`,
  );
  lines.push(
    `- 闪卡：共 ${digest.flashcards.total} 张，到期 ${digest.flashcards.due} 张，高频遗忘/高难 ${digest.flashcards.highLapse} 张`,
  );
  lines.push(
    `- 单词本：共 ${digest.flashcards.vocabTotal} 词，到期 ${digest.flashcards.vocabDue} 词`,
  );
  lines.push("");

  lines.push("## 二、分科专注时长");
  if (digest.focus.courses.length === 0) {
    lines.push("> 本周还没有专注记录。可以在首页专注计时器里开始一次番茄钟，下周这里会自动出现分科投入占比。");
  } else {
    lines.push("| 课程 | 专注时长 | 占比 |");
    lines.push("| --- | --- | --- |");
    for (const course of digest.focus.courses) {
      lines.push(`| ${course.courseName} | ${formatDurationMinutes(course.minutes)} | ${course.sharePct}% |`);
    }
  }
  lines.push("");

  lines.push("## 三、临近 DDL 与考试（14 天内）");
  const urgent = [...digest.exams, ...digest.deadlines].sort(
    (a, b) => a.daysLeft - b.daysLeft || a.dueDate.localeCompare(b.dueDate),
  );
  if (urgent.length === 0) {
    lines.push("> 近 14 天没有临近的截止事项或考试，可以按节奏推进长期目标。");
  } else {
    for (const item of urgent) {
      const prefix = item.kind === "exam" ? "【考试】" : "【DDL】";
      const course = item.courseName ? ` · ${item.courseName}` : "";
      lines.push(`- [ ] ${prefix}${item.title}${course} · ${item.dueDate}（${deadlineLabel(item)}）`);
    }
  }
  lines.push("");

  lines.push("## 四、薄弱学科与错因 Top 3");
  const weak = digest.weakCourses.filter(
    (course) => course.unmasteredMistakes > 0 || course.dueCards > 0 || course.focusMinutes > 0,
  );
  if (weak.length === 0) {
    lines.push("> 暂无错题、到期闪卡或专注数据，继续积累后这里会给出薄弱学科排行。");
  } else {
    lines.push("### 薄弱学科");
    weak.slice(0, 5).forEach((course, index) => {
      lines.push(
        `${index + 1}. **${course.courseName}**：未掌握错题 ${course.unmasteredMistakes} 道 · 到期闪卡 ${course.dueCards} 张 · 本周专注 ${course.focusMinutes} 分钟`,
      );
    });
  }
  lines.push("");
  if (digest.mistakes.topReasons.length === 0) {
    lines.push("### 错因 Top 3");
    lines.push("> 还没有记录错因标签；收入错题本时选择错因，后续会自动汇总。");
  } else {
    lines.push("### 错因 Top 3");
    digest.mistakes.topReasons.forEach((reason, index) => {
      lines.push(`${index + 1}. **${reason.reason}**：${reason.count} 道`);
    });
  }
  lines.push("");

  lines.push("## 五、下周行动建议");
  const actions: string[] = [];
  if (digest.mistakes.unmastered > 0) {
    actions.push(`优先重刷 ${digest.mistakes.unmastered} 道未掌握错题：遮盖解析重做，并按 1–4 评分联动 FSRS。`);
  }
  if (digest.deadlines.length > 0) {
    actions.push(`先处理最近的 DDL「${digest.deadlines[0].title}」（${deadlineLabel(digest.deadlines[0])}），避免临期堆积。`);
  }
  if (digest.exams.length > 0) {
    actions.push(`为「${digest.exams[0].courseName || digest.exams[0].title}」生成考前冲刺计划，按天拆解错题与闪卡。`);
  }
  if (digest.flashcards.due > 0) {
    actions.push(`今日有 ${digest.flashcards.due} 张到期闪卡，建议先完成到期复习再学新内容。`);
  }
  if (digest.flashcards.vocabDue > 0) {
    actions.push(`单词本有 ${digest.flashcards.vocabDue} 词到期，可用 10 分钟速刷或精听听写巩固。`);
  }
  if (digest.focus.totalMinutes < 150) {
    actions.push("本周专注时长偏少，建议固定 2–3 个 25 分钟番茄钟，优先投入薄弱学科。");
  }
  if (actions.length === 0) {
    actions.push("保持当前节奏：每天 1 次到期复习 + 1 次错题重刷，并整理本周课堂笔记。");
  }
  for (const action of actions.slice(0, 6)) lines.push(`- ${action}`);
  lines.push("");
  lines.push("> 本报告由 NoteForge 纯本地算法生成（0 联网 · 0 API 费）。");

  return { title, markdown: lines.join("\n") };
}

export interface SprintDayTask {
  day: number;
  dateLabel: string;
  mistakes: string[];
  flashcards: string[];
  deadlines: string[];
  focusMinutes: number;
  summary: string;
}

export interface ExamSprintPlan extends GeneratedReport {
  dailyTasks: SprintDayTask[];
  courseId: string | null;
  courseName: string;
  days: number;
}

function chunkRoundRobin<T>(items: readonly T[], buckets: number): T[][] {
  const result: T[][] = Array.from({ length: buckets }, () => []);
  if (items.length === 0 || buckets <= 0) return result;
  items.forEach((item, index) => {
    result[index % buckets].push(item);
  });
  return result;
}

function chunkSequential<T>(items: readonly T[], buckets: number): T[][] {
  const result: T[][] = Array.from({ length: buckets }, () => []);
  if (items.length === 0 || buckets <= 0) return result;
  const size = Math.ceil(items.length / buckets);
  for (let i = 0; i < buckets; i += 1) {
    result[i] = items.slice(i * size, (i + 1) * size);
  }
  return result;
}

/**
 * 纯本地算法按考前剩余天数（最多 7 天）自动拆出每日错题重刷 + 闪卡 + DDL 冲刺清单。
 */
export function generateLocalExamSprintPlan(
  digest: LearningDigest,
  courseId?: string | null,
): ExamSprintPlan {
  const nowDate = new Date(digest.generatedAtMs);
  const targetCourse =
    (courseId ? digest.weakCourses.find((course) => course.courseId === courseId) : undefined) ??
    (digest.exams.find((exam) => !courseId || exam.courseId === courseId)
      ? digest.weakCourses.find(
          (course) => course.courseId === digest.exams.find((exam) => !courseId || exam.courseId === courseId)?.courseId,
        )
      : undefined) ??
    digest.weakCourses[0] ??
    null;
  const resolvedCourseId = courseId ?? targetCourse?.courseId ?? null;
  const resolvedCourseName =
    targetCourse?.courseName ??
    (resolvedCourseId ? "目标课程" : "全部课程");
  const exam = resolvedCourseId
    ? digest.exams.find((item) => item.courseId === resolvedCourseId)
    : digest.exams[0];
  const examDays = exam?.daysLeft;
  const days = examDays !== undefined && examDays > 0 ? Math.min(7, Math.max(1, examDays)) : 7;

  const mistakes = digest.mistakes.byCourse
    .filter((item) => !resolvedCourseId || item.courseId === resolvedCourseId)
    .flatMap((item) => {
      if (item.unmasteredTitles.length > 0) {
        return item.unmasteredTitles.map((title) => `${item.courseName} · ${title}`);
      }
      return Array.from({ length: item.unmastered }, (_, index) => `${item.courseName} · 未掌握错题 ${index + 1}`);
    });
  const fallbackMistakes = mistakes.length > 0
    ? mistakes
    : digest.mistakes.unmastered > 0
      ? Array.from({ length: digest.mistakes.unmastered }, (_, index) => `未掌握错题 ${index + 1}`)
      : [];

  const flashcardPool: string[] = [];
  if (digest.flashcards.due > 0) {
    const totalDue = digest.flashcards.due;
    const poolCount = Math.min(totalDue, 40);
    for (let i = 0; i < poolCount; i += 1) {
      flashcardPool.push(`到期闪卡（第 ${i + 1}/${poolCount} 张）`);
    }
  }
  if (digest.flashcards.highLapse > 0) {
    flashcardPool.push(...Array.from({ length: Math.min(digest.flashcards.highLapse, days) }, (_, i) => `高频遗忘闪卡 ${i + 1}`));
  }
  const flashcardBuckets = chunkSequential(flashcardPool, days);

  const relevantDeadlines = digest.deadlines.filter(
    (item) => !resolvedCourseId || !item.courseId || item.courseId === resolvedCourseId,
  );
  const deadlineBuckets: string[][] = Array.from({ length: days }, () => []);
  for (const item of relevantDeadlines) {
    const dayIndex = Math.min(days - 1, Math.max(0, item.daysLeft <= 0 ? 0 : item.daysLeft - 1));
    deadlineBuckets[dayIndex].push(`${item.title}（${item.dueDate} · ${deadlineLabel(item)}）`);
  }

  const mistakeBuckets = chunkRoundRobin(fallbackMistakes, days);
  const dailyTasks: SprintDayTask[] = [];
  const lines: string[] = [];

  lines.push("## 冲刺总览");
  lines.push(`- 目标课程：**${exam?.courseName || resolvedCourseName}**`);
  if (exam) {
    lines.push(`- 考试日期：${exam.dueDate}（${deadlineLabel(exam)}，冲刺 ${days} 天）`);
  } else {
    lines.push(`- 未设置 14 天内的考试日期，按 ${days} 天通用冲刺节奏排程`);
  }
  lines.push(`- 待攻克错题：${fallbackMistakes.length} 道 · 待复习闪卡：${flashcardPool.length} 张 · 待处理 DDL：${relevantDeadlines.length} 项`);
  lines.push("");
  lines.push("## 每日冲刺清单");

  for (let index = 0; index < days; index += 1) {
    const dayDate = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() + index);
    const dateLabel = `第 ${index + 1} 天（${dayDate.getMonth() + 1}/${dayDate.getDate()}）`;
    const dayMistakes = mistakeBuckets[index] ?? [];
    const dayFlashcards = flashcardBuckets[index] ?? [];
    const dayDeadlines = deadlineBuckets[index] ?? [];
    const focusMinutes = index === days - 1 ? 45 : 60;
    const summaryParts: string[] = [];
    if (dayMistakes.length > 0) summaryParts.push(`错题 ${dayMistakes.length} 道`);
    if (dayFlashcards.length > 0) summaryParts.push(`闪卡 ${dayFlashcards.length} 张`);
    if (dayDeadlines.length > 0) summaryParts.push(`DDL ${dayDeadlines.length} 项`);
    const summary = summaryParts.length > 0 ? `冲刺：${summaryParts.join(" + ")}` : "巩固复习与查漏补缺";

    dailyTasks.push({
      day: index + 1,
      dateLabel,
      mistakes: dayMistakes,
      flashcards: dayFlashcards,
      deadlines: dayDeadlines,
      focusMinutes,
      summary,
    });

    lines.push(`### ${dateLabel}`);
    lines.push(
      dayMistakes.length > 0
        ? `- [ ] 错题重刷（${dayMistakes.length} 道）：${dayMistakes.join("；")}`
        : "- [ ] 错题重刷：回顾已掌握错题，保持手感",
    );
    lines.push(
      dayFlashcards.length > 0
        ? `- [ ] 闪卡复习（${dayFlashcards.length} 张）：${dayFlashcards.join("；")}`
        : "- [ ] 闪卡复习：完成当日到期卡片",
    );
    if (dayDeadlines.length > 0) {
      lines.push(`- [ ] DDL 冲刺：${dayDeadlines.join("；")}`);
    } else if (index === 0 && relevantDeadlines.length === 0) {
      lines.push("- [ ] DDL 冲刺：暂无临近截止事项，整理错题与公式清单");
    }
    lines.push(`- [ ] 专注 ${focusMinutes} 分钟：${summary}`);
    lines.push("");
  }

  lines.push("## 考前提醒");
  lines.push("- 每道错题先遮盖解析独立重做，再按 1–4 评分；连续两次评分 3 以上即可视为掌握。");
  lines.push("- 考前最后一天只做轻量回顾：错题结论、公式与高频闪卡，不再开新题。");
  lines.push("- 本计划由 NoteForge 纯本地算法生成（0 联网 · 0 API 费）。");

  const title = exam
    ? `考前冲刺计划 · ${exam.courseName || resolvedCourseName}（剩余 ${Math.max(0, exam.daysLeft)} 天）`
    : `考前冲刺计划 · ${resolvedCourseName}（${days} 天）`;

  return {
    title,
    markdown: lines.join("\n"),
    dailyTasks,
    courseId: resolvedCourseId,
    courseName: exam?.courseName || resolvedCourseName,
    days,
  };
}

function summarizeDigestForPrompt(digest: LearningDigest): string {
  const focusLines = digest.focus.courses
    .slice(0, 6)
    .map((course) => `${course.courseName} ${course.minutes} 分钟（${course.sharePct}%）`)
    .join("；");
  const weakLines = digest.weakCourses
    .slice(0, 5)
    .map(
      (course) =>
        `${course.courseName}：未掌握错题 ${course.unmasteredMistakes} 道，到期闪卡 ${course.dueCards} 张，本周专注 ${course.focusMinutes} 分钟`,
    )
    .join("\n");
  const deadlineLines = [...digest.exams, ...digest.deadlines]
    .slice(0, 8)
    .map((item) => `${item.kind === "exam" ? "考试" : "DDL"}：${item.title} ${item.dueDate}（${deadlineLabel(item)}）`)
    .join("\n");
  const reasonLines = digest.mistakes.topReasons
    .map((item) => `${item.reason} ${item.count} 道`)
    .join("；");
  return [
    `统计窗口：近 ${digest.windowDays} 天（生成时间 ${digest.generatedAt}）`,
    `专注：共 ${digest.focus.totalMinutes} 分钟，日均 ${digest.focus.dailyAvgMinutes} 分钟，活跃 ${digest.focus.activeDays} 天，连续 ${digest.focus.streakDays} 天`,
    `分科专注：${focusLines || "暂无"}`,
    `笔记：共 ${digest.notes.total} 篇，近 7 天更新 ${digest.notes.recentCount} 篇；今日课表 ${digest.todayClassCount} 节`,
    `错题：共 ${digest.mistakes.total} 道，未掌握 ${digest.mistakes.unmastered} 道；错因 Top：${reasonLines || "暂无"}`,
    `闪卡：共 ${digest.flashcards.total} 张，到期 ${digest.flashcards.due} 张，高频遗忘/高难 ${digest.flashcards.highLapse} 张；单词本 ${digest.flashcards.vocabTotal} 词（到期 ${digest.flashcards.vocabDue}）`,
    `薄弱学科：\n${weakLines || "暂无"}`,
    `临近 DDL / 考试：\n${deadlineLines || "暂无"}`,
  ].join("\n");
}

/** 供免费网页 AI / 自带 API / Harness 深度点评用的周报 Prompt。 */
export function buildWeeklyReportPrompt(digest: LearningDigest): string {
  return [
    "你是我的学习教练。下面是我近 7 天的学习数据摘要，请基于数据写一份深度「本周学习复盘」。",
    "请用 Markdown 输出，包含：## 总评（数据亮点与最大问题）、## 分科投入与效率诊断、## 薄弱点与错因分析、## 下周可执行计划（按天/按优先级，具体到错题、闪卡与 DDL）。",
    "要求：不要编造数据中没有的内容；建议要具体可执行；不要输出代码块。",
    "",
    "学习数据摘要：",
    summarizeDigestForPrompt(digest),
  ].join("\n");
}

/** 供免费网页 AI / 自带 API / Harness 深度点评用的考前冲刺 Prompt。 */
export function buildExamSprintPrompt(digest: LearningDigest, courseId?: string | null): string {
  const plan = generateLocalExamSprintPlan(digest, courseId);
  return [
    `你是我的考前冲刺教练。请围绕「${plan.courseName}」制定一份考前冲刺计划（剩余 ${plan.days} 天，最多 7 天）。`,
    "请用 Markdown 输出：## 冲刺策略、## 每日任务清单（按第 1 天到第 N 天，每天包含错题重刷、闪卡复习、DDL 冲刺与专注时长）、## 考场提醒。",
    "要求：基于下面的本地摘要与本地排程优化，不要编造不存在的错题或截止事项。",
    "",
    "本地冲刺摘要：",
    summarizeDigestForPrompt(digest),
    "",
    "本地算法生成的排程（可在此基础上优化）：",
    plan.markdown,
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 最近一次复盘持久化（localStorage: noteforge:latest-digest:v1）与每周自动刷新开关
// ---------------------------------------------------------------------------

export interface StoredDigest {
  kind: "weekly" | "sprint";
  title: string;
  markdown: string;
  courseId?: string | null;
  savedAt: number;
}

export function loadLatestDigest(
  store: DigestStore | null = defaultDigestStore(),
): StoredDigest | null {
  if (!store) return null;
  try {
    const raw = store.getItem(LATEST_DIGEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (obj.kind !== "weekly" && obj.kind !== "sprint") return null;
    if (typeof obj.title !== "string" || typeof obj.markdown !== "string" || !obj.markdown.trim()) {
      return null;
    }
    return {
      kind: obj.kind,
      title: obj.title.trim() || "学习复盘",
      markdown: obj.markdown,
      courseId: typeof obj.courseId === "string" && obj.courseId.trim() ? obj.courseId.trim() : null,
      savedAt: typeof obj.savedAt === "number" && Number.isFinite(obj.savedAt) ? obj.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveLatestDigest(
  entry: StoredDigest,
  store: DigestStore | null = defaultDigestStore(),
): StoredDigest {
  if (store) {
    try {
      store.setItem(LATEST_DIGEST_STORAGE_KEY, JSON.stringify(entry));
    } catch {
      // 忽略存储配额错误
    }
  }
  return entry;
}

export function isWeeklyAutoRefreshEnabled(
  store: DigestStore | null = defaultDigestStore(),
): boolean {
  if (!store) return false;
  try {
    return store.getItem(WEEKLY_AUTO_REFRESH_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setWeeklyAutoRefreshEnabled(
  enabled: boolean,
  store: DigestStore | null = defaultDigestStore(),
): void {
  if (!store) return;
  try {
    store.setItem(WEEKLY_AUTO_REFRESH_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // ignore
  }
}

/** 本地自然周 key：以该周周一日期 YYYY-MM-DD 表示。 */
export function weekKeyOf(now: Date | number = new Date()): string {
  const date = now instanceof Date ? now : new Date(now);
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  const dayIndex = (safe.getDay() + 6) % 7; // 周一 = 0
  const monday = new Date(safe.getFullYear(), safe.getMonth(), safe.getDate() - dayIndex);
  return localDateKey(monday);
}

export function getLastAutoWeekKey(store: DigestStore | null = defaultDigestStore()): string {
  if (!store) return "";
  try {
    return store.getItem(LAST_AUTO_WEEK_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setLastAutoWeekKey(
  weekKey: string,
  store: DigestStore | null = defaultDigestStore(),
): void {
  if (!store) return;
  try {
    store.setItem(LAST_AUTO_WEEK_STORAGE_KEY, weekKey);
  } catch {
    // ignore
  }
}

/** 判断本周是否还没有自动刷新过复盘（用于「每周首次打开自动刷新」开关）。 */
export function shouldAutoRefreshWeeklyDigest(
  lastWeekKey: string,
  now: Date | number = new Date(),
): boolean {
  return lastWeekKey !== weekKeyOf(now);
}
