import { useMemo, useState } from "react";
import type { ReviewDayStat } from "../lib/api";
import type { StudyStats } from "../lib/studyStats";
import type { NextClassInfo } from "../lib/timetable";
import { MAX_DAILY_GOAL, MIN_DAILY_GOAL } from "../lib/studyStats";
import { CalendarIcon, ClockIcon, PlayIcon } from "./Icons";

interface TodayBarProps {
  stats: StudyStats;
  /** Non-null when the sidebar has a single course selected (scoped "今日" view). */
  courseName?: string | null;
  loading?: boolean;
  /** `dueOnly` is true for the normal daily queue and false for "study ahead". */
  onStartReview: (dueOnly: boolean) => void;
  onOpenFlashcards: () => void;
  onChangeDailyGoal: (goal: number) => void;
  /** Per-day review totals for the "近 4 周" heatmap; null hides the strip. */
  reviewStats?: ReviewDayStat[] | null;
  nextClass?: NextClassInfo | null;
  onJumpToClass?: (courseId: string | null, courseName: string) => void;
  onOpenTimetable?: () => void;
}

const HEAT_DAYS = 28;

function localDayKey(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

interface HeatCell {
  key: string;
  label: string;
  reviews: number;
  good: number;
}

function buildHeatCells(stats: ReviewDayStat[], days: number): HeatCell[] {
  const byDay = new Map(stats.map((s) => [s.day, s]));
  const now = new Date();
  const cells: HeatCell[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = localDayKey(d);
    const hit = byDay.get(key);
    cells.push({
      key,
      label: `${d.getMonth() + 1}月${d.getDate()}日`,
      reviews: hit?.reviews ?? 0,
      good: hit?.good ?? 0,
    });
  }
  return cells;
}

function heatTone(reviews: number): string {
  if (reviews <= 0) return "bg-ink-900/[0.07]";
  if (reviews < 10) return "bg-amber-400/45";
  if (reviews < 20) return "bg-amber-400/70";
  if (reviews < 40) return "bg-amber-500/80";
  return "bg-amber-600";
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function todayLabel(now: Date): string {
  return `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`;
}

/**
 * Home "今日" strip: due now / reviewed today / streak / weakest course, all
 * aggregated on the client from FSRS fields already on the flashcards. One tap
 * jumps straight into the immersive review queue.
 *
 * The second row turns the raw backlog into a plan: today's share at the
 * student's daily goal, progress towards it, days to clear the backlog, and
 * how that compares with the nearest exam date.
 */
export function TodayBar({
  stats,
  courseName = null,
  loading = false,
  onStartReview,
  onOpenFlashcards,
  onChangeDailyGoal,
  reviewStats = null,
  nextClass = null,
  onJumpToClass,
  onOpenTimetable,
}: TodayBarProps) {
  const [goalDraft, setGoalDraft] = useState<string | null>(null);
  const heat = useMemo(
    () => (reviewStats ? buildHeatCells(reviewStats, HEAT_DAYS) : null),
    [reviewStats],
  );
  const heatTotal = heat ? heat.reduce((sum, cell) => sum + cell.reviews, 0) : 0;
  const heatGood = heat ? heat.reduce((sum, cell) => sum + cell.good, 0) : 0;
  const heatRate = heatTotal > 0 ? Math.round((heatGood / heatTotal) * 100) : 0;
  const empty = !loading && stats.totalCards === 0;
  // "XXX 最弱" only has meaning across multiple courses.
  const weakest = courseName ? null : stats.weakestCourse;
  const startLabel =
    stats.dueNow > 0 ? `复习今日 ${stats.dueNow} 张` : `提前复习 ${stats.totalCards} 张`;
  const showPlan = !empty && !(loading && stats.totalCards === 0);
  const exam = stats.nextExam;

  const submitGoal = () => {
    if (goalDraft === null) return;
    const parsed = Number(goalDraft);
    if (Number.isFinite(parsed) && goalDraft.trim() !== "") onChangeDailyGoal(parsed);
    setGoalDraft(null);
  };

  return (
    <section
      aria-label="今日学习反馈"
      data-testid="today-bar"
      className="nf-today-bar card mb-3 p-0"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 px-3.5 py-3 sm:px-4">
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-400/20 text-amber-700">
            <ClockIcon className="h-4 w-4" />
          </span>
          <div className="leading-tight">
            <p className="text-meta font-bold uppercase tracking-[0.16em] text-amber-700">
              今日
              {courseName && (
                <span
                  data-testid="today-course-scope"
                  className="ml-2 rounded-full bg-amber-400/20 px-2 py-0.5 font-normal normal-case tracking-normal text-amber-800"
                >
                  {courseName}
                </span>
              )}
            </p>
            <p className="nf-today-date text-xs text-ink-500">{todayLabel(new Date())}</p>
          </div>
        </div>

        <div className="order-3 flex min-w-0 flex-1 basis-full flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-relaxed text-ink-600 sm:order-none sm:basis-auto">
          {loading && stats.totalCards === 0 ? (
            <span className="text-ink-400">正在整理今天的学习计划…</span>
          ) : empty ? (
            <span className="text-body">
              {courseName
                ? `「${courseName}」还没有闪卡：在笔记里用 ==挖空== 标出考点再开「背诵模式」，或让 AI 助教生成第一张，今日反馈就会出现在这里。`
                : "还没有闪卡：在笔记里用 ==挖空== 标出考点再开「背诵模式」，或让 AI 助教生成第一张，今日反馈就会出现在这里。"}
            </span>
          ) : (
            <>
              <span data-testid="today-due">
                {stats.dueNow > 0 ? (
                  <>
                    今天到期 <strong className="text-label font-bold text-ink-900">{stats.dueNow}</strong> 张
                  </>
                ) : (
                  <span className="text-emerald-700">今天没有到期卡片</span>
                )}
              </span>
              <span aria-hidden="true" className="text-ink-300">·</span>
              <span data-testid="today-reviewed">
                今日已复习 <strong className="text-label font-bold text-ink-900">{stats.reviewedToday}</strong> 张
              </span>
              <span aria-hidden="true" className="text-ink-300">·</span>
              <span data-testid="today-streak">
                {stats.streakDays > 0 ? (
                  <>
                    连续 <strong className="text-label font-bold text-ink-900">{stats.streakDays}</strong> 天
                  </>
                ) : (
                  <span className="text-ink-500">连续还没开始</span>
                )}
              </span>
              {weakest && (
                <>
                  <span aria-hidden="true" className="text-ink-300">·</span>
                  <span
                    data-testid="today-weakest"
                    title={`平均难度 ${weakest.avgDifficulty.toFixed(1)}/10 · ${weakest.overdueCount} 张已逾期 · 已复习 ${weakest.reviewedCount} 张`}
                  >
                    <strong className="text-label font-bold text-vermilion-600">{weakest.name}</strong> 最弱
                  </span>
                </>
              )}
            </>
          )}
        </div>

        {empty ? (
          <button
            type="button"
            data-testid="today-open-flashcards"
            onClick={onOpenFlashcards}
            className="btn-secondary order-2 ml-auto shrink-0 !px-3 !py-2 text-xs sm:order-none sm:ml-0"
          >
            去新建闪卡
          </button>
        ) : loading && stats.totalCards === 0 ? null : (
          <button
            type="button"
            data-testid="today-start-review"
            onClick={() => onStartReview(stats.dueNow > 0)}
            className="btn-primary order-2 ml-auto shrink-0 !px-3.5 !py-2 text-xs sm:order-none sm:ml-0"
          >
            <PlayIcon className="h-3.5 w-3.5" />
            {startLabel}
          </button>
        )}
      </div>

      {nextClass && (
        <div
          data-testid="today-next-class"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-900/[0.06] bg-ocean-500/[0.05] px-3.5 py-2 text-xs sm:px-4"
        >
          <button
            type="button"
            onClick={() => onJumpToClass?.(nextClass.slot.courseId, nextClass.slot.courseName)}
            className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-left text-ink-700 hover:text-ocean-800"
          >
            <span className="inline-flex items-center gap-1 rounded-md bg-ocean-500/15 px-1.5 py-0.5 text-meta font-semibold text-ocean-800">
              <CalendarIcon className="h-3 w-3" />
              {nextClass.status === "ongoing" ? "正在上课" : "今日下节课"}
            </span>
            <strong className="font-semibold text-ink-900">{nextClass.slot.courseName}</strong>
            <span className="font-mono text-meta text-ink-500">
              {nextClass.startTime}-{nextClass.endTime}
            </span>
            {nextClass.slot.location && (
              <span className="text-meta text-ink-500">@{nextClass.slot.location}</span>
            )}
            <span className="text-meta font-semibold text-ocean-700">直达课程 ↗</span>
          </button>
          {onOpenTimetable && (
            <button
              type="button"
              onClick={onOpenTimetable}
              className="shrink-0 text-meta font-semibold text-ink-500 hover:text-ink-800"
            >
              查看周课表
            </button>
          )}
        </div>
      )}

      {showPlan && (
        <div className="nf-today-plan flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-ink-900/[0.06] px-3.5 py-2.5 sm:px-4">
          <div
            data-testid="today-goal"
            className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-600"
          >
            {stats.dueNow > 0 ? (
              <>
                <span>
                  今日计划 <strong className="text-label font-bold text-ink-900">{stats.todayPlan}</strong> 张
                </span>
                <span aria-hidden="true" className="text-ink-300">·</span>
                <span>
                  已完成 <strong className="text-label font-bold text-ink-900">{stats.reviewedToday}</strong> 张
                </span>
                <span
                  role="progressbar"
                  aria-label="今日计划进度"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={stats.todayProgress}
                  className="ml-1 inline-flex h-1.5 w-20 overflow-hidden rounded-full bg-ink-900/[0.08] sm:w-24"
                >
                  <span
                    className={`h-full rounded-full transition-all ${
                      stats.todayRemaining === 0 ? "bg-emerald-600/80" : "bg-amber-500/80"
                    }`}
                    style={{ width: `${stats.todayProgress}%` }}
                  />
                </span>
                <span className="text-ink-500">{stats.todayProgress}%</span>
                {stats.daysToClear > 0 && stats.dueNow > stats.todayPlan && (
                  <span data-testid="today-backlog" className="text-ink-500">
                    · 积压 {stats.dueNow} 张，按每天 {stats.dailyGoal} 张约 {stats.daysToClear} 天清完
                  </span>
                )}
              </>
            ) : (
              <span className="text-ink-500">
                今天没有到期卡片：按每天 {stats.dailyGoal} 张的目标，可以点右上「提前复习」或新建闪卡。
              </span>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {exam && (
              <span
                data-testid="today-exam"
                title={`《${exam.name}》考试日期 ${exam.examDate}`}
                className={`chip ${
                  stats.onTrack
                    ? "border-ink-900/10 bg-ink-50 text-ink-600"
                    : "border-vermilion-500/30 bg-vermilion-500/[0.12] text-vermilion-600"
                }`}
              >
                距《{exam.name}》考试 {exam.daysLeft} 天
                {stats.onTrack
                  ? stats.daysToClear > 0
                    ? ` · 积压约 ${stats.daysToClear} 天清完`
                    : ""
                  : ` · 积压需 ${stats.daysToClear} 天，考前清不完`}
              </span>
            )}
            {goalDraft === null ? (
              <button
                type="button"
                data-testid="today-goal-edit"
                onClick={() => setGoalDraft(String(stats.dailyGoal))}
                title="修改每日复习目标张数"
                className="text-meta text-ink-500 underline decoration-dotted underline-offset-2 hover:text-ink-800"
              >
                每天 {stats.dailyGoal} 张 · 改
              </button>
            ) : (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  submitGoal();
                }}
                className="flex items-center gap-1"
              >
                <label className="text-meta text-ink-500" htmlFor="today-goal-input">
                  每天
                </label>
                <input
                  id="today-goal-input"
                  data-testid="today-goal-input"
                  aria-label="每日目标张数"
                  type="number"
                  inputMode="numeric"
                  min={MIN_DAILY_GOAL}
                  max={MAX_DAILY_GOAL}
                  step={5}
                  autoFocus
                  value={goalDraft}
                  onChange={(event) => setGoalDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setGoalDraft(null);
                  }}
                  className="w-16 rounded-md border border-ink-900/15 bg-paper-50 px-1.5 py-0.5 text-xs text-ink-900"
                />
                <span className="text-meta text-ink-500">张</span>
                <button type="submit" className="btn-secondary !px-2 !py-0.5 text-meta">
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => setGoalDraft(null)}
                  className="text-meta text-ink-500 hover:text-ink-800"
                >
                  取消
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {showPlan && heat && (
        <div
          data-testid="today-heatmap"
          className="nf-today-heat flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-ink-900/[0.06] px-3.5 py-2 sm:px-4"
        >
          <span className="text-meta font-semibold uppercase tracking-[0.12em] text-ink-400">
            近 4 周
          </span>
          <div
            role="img"
            aria-label={`近 ${HEAT_DAYS} 天复习热力图`}
            className="flex items-center gap-[3px]"
          >
            {heat.map((cell) => (
              <span
                key={cell.key}
                title={
                  cell.reviews > 0
                    ? `${cell.label} · 复习 ${cell.reviews} 张${cell.good > 0 ? ` · 评分良好 ${cell.good} 张` : ""}`
                    : `${cell.label} · 未复习`
                }
                className={`h-3 w-3 rounded-[3px] ${heatTone(cell.reviews)}`}
              />
            ))}
          </div>
          <span className="text-meta text-ink-500">
            {heatTotal > 0
              ? `28 天复习 ${heatTotal} 张 · 良好率 ${heatRate}%`
              : "28 天内还没有复习记录"}
          </span>
        </div>
      )}
    </section>
  );
}
