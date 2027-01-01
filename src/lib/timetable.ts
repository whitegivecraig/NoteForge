/**
 * NoteForge / 知枢 · v1.3 学期与课表中枢（纯函数核心）
 *
 * - 支持周课表网格（周一~周日 × 1~12 节，单双周/起止周）
 * - 支持 `.ics`（iCalendar）标准日历导入与导出
 * - 支持 WakeUp 课表 / 标准 CSV·JSON 导入
 * - 支持 AI 课表截图识图返回 JSON 的容错解析
 * - 支持首页「今日下节课」计算
 */

export type WeekType = "all" | "odd" | "even";

export interface PeriodTime {
  index: number;
  start: string; // "HH:MM"
  end: string; // "HH:MM"
}

export interface TimetableSlot {
  id: string;
  courseName: string;
  courseId: string | null;
  weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  startPeriod: number;
  endPeriod: number;
  startWeek: number;
  endWeek: number;
  weekType: WeekType;
  location: string;
  teacher: string;
  color: string;
}

export interface TimetableConfig {
  semesterStart: string; // YYYY-MM-DD (Monday of Week 1)
  totalWeeks: number;
  periods: PeriodTime[];
  slots: TimetableSlot[];
}

export const TIMETABLE_STORAGE_KEY = "noteforge:timetable:v1";

export const TIMETABLE_COLORS = [
  "#3d5d82", // ocean
  "#2f6f58", // emerald
  "#a8422d", // vermilion
  "#8a5a19", // amber
  "#5f4b8b", // violet
  "#2c6e7a", // teal
];

export const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;

export const DEFAULT_PERIODS: PeriodTime[] = [
  { index: 1, start: "08:00", end: "08:45" },
  { index: 2, start: "08:55", end: "09:40" },
  { index: 3, start: "10:00", end: "10:45" },
  { index: 4, start: "10:55", end: "11:40" },
  { index: 5, start: "14:00", end: "14:45" },
  { index: 6, start: "14:55", end: "15:40" },
  { index: 7, start: "16:00", end: "16:45" },
  { index: 8, start: "16:55", end: "17:40" },
  { index: 9, start: "19:00", end: "19:45" },
  { index: 10, start: "19:55", end: "20:40" },
  { index: 11, start: "20:50", end: "21:35" },
  { index: 12, start: "21:45", end: "22:30" },
];

export type PeriodPresetId = "standard_45" | "long_50" | "late_830";

export interface PeriodPreset {
  id: PeriodPresetId;
  label: string;
  description: string;
  periods: PeriodTime[];
}

/** v2.0 Batch 4：高校通用作息一键模板（套用后仍可在作息时间面板微调） */
export const PERIOD_PRESETS: PeriodPreset[] = [
  {
    id: "standard_45",
    label: "标准 45 分钟早八制",
    description: "上午 08:00 起 4 节 · 下午 14:00 起 4 节 · 晚上 19:00 起 4 节",
    periods: DEFAULT_PERIODS.map((p) => ({ ...p })),
  },
  {
    id: "long_50",
    label: "50 分钟长节制",
    description: "上午 08:00 起每节 50 分钟 · 下午 14:00 起 · 晚上 18:30 起",
    periods: [
      { index: 1, start: "08:00", end: "08:50" },
      { index: 2, start: "09:00", end: "09:50" },
      { index: 3, start: "10:10", end: "11:00" },
      { index: 4, start: "11:10", end: "12:00" },
      { index: 5, start: "14:00", end: "14:50" },
      { index: 6, start: "15:00", end: "15:50" },
      { index: 7, start: "16:10", end: "17:00" },
      { index: 8, start: "17:10", end: "18:00" },
      { index: 9, start: "18:30", end: "19:20" },
      { index: 10, start: "19:30", end: "20:20" },
      { index: 11, start: "20:30", end: "21:20" },
      { index: 12, start: "21:30", end: "22:20" },
    ],
  },
  {
    id: "late_830",
    label: "早八半 45 分钟制",
    description: "上午 08:30 起 4 节 · 下午 14:00 起 4 节 · 晚上 19:00 起 4 节",
    periods: [
      { index: 1, start: "08:30", end: "09:15" },
      { index: 2, start: "09:25", end: "10:10" },
      { index: 3, start: "10:30", end: "11:15" },
      { index: 4, start: "11:25", end: "12:10" },
      { index: 5, start: "14:00", end: "14:45" },
      { index: 6, start: "14:55", end: "15:40" },
      { index: 7, start: "16:00", end: "16:45" },
      { index: 8, start: "16:55", end: "17:40" },
      { index: 9, start: "19:00", end: "19:45" },
      { index: 10, start: "19:55", end: "20:40" },
      { index: 11, start: "20:50", end: "21:35" },
      { index: 12, start: "21:45", end: "22:30" },
    ],
  },
];

/** 校验一组作息时间是否按节次严格递增且每节起止时间合法。 */
export function isValidPeriodSequence(periods: ReadonlyArray<PeriodTime>): boolean {
  if (!Array.isArray(periods) || periods.length === 0) return false;
  let prevEnd = -1;
  for (let i = 0; i < periods.length; i += 1) {
    const p = periods[i];
    if (!p || p.index !== i + 1) return false;
    const start = hhmmToMinutes(p.start);
    const end = hhmmToMinutes(p.end);
    if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return false;
    if (start < prevEnd) return false;
    prevEnd = end;
  }
  return true;
}

/** 按预设 id 返回 12 节作息时间副本；未知 id 回退标准 45 分钟早八制。 */
export function applyPeriodPreset(presetId: string): PeriodTime[] {
  const preset = PERIOD_PRESETS.find((item) => item.id === presetId) ?? PERIOD_PRESETS[0];
  const cloned = preset.periods.map((p, i) => ({ index: i + 1, start: p.start, end: p.end }));
  return isValidPeriodSequence(cloned) ? cloned : DEFAULT_PERIODS.map((p) => ({ ...p }));
}

export function defaultSemesterMonday(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = d.getDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMon);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

export function createDefaultTimetableConfig(now = new Date()): TimetableConfig {
  return {
    semesterStart: defaultSemesterMonday(now),
    totalWeeks: 18,
    periods: DEFAULT_PERIODS.map((p) => ({ ...p })),
    slots: [],
  };
}

export function pickSlotColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return TIMETABLE_COLORS[Math.abs(hash) % TIMETABLE_COLORS.length];
}

export function normalizeTimetableConfig(raw: unknown): TimetableConfig {
  const fallback = createDefaultTimetableConfig();
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as Partial<TimetableConfig>;
  const semesterStart =
    typeof obj.semesterStart === "string" && /^\d{4}-\d{2}-\d{2}$/.test(obj.semesterStart)
      ? obj.semesterStart
      : fallback.semesterStart;
  const totalWeeks =
    typeof obj.totalWeeks === "number" && obj.totalWeeks >= 1 && obj.totalWeeks <= 30
      ? Math.floor(obj.totalWeeks)
      : fallback.totalWeeks;
  const periods =
    Array.isArray(obj.periods) && obj.periods.length >= 6
      ? obj.periods.map((p, idx) => ({
          index: idx + 1,
          start: typeof p?.start === "string" ? p.start : DEFAULT_PERIODS[idx]?.start ?? "08:00",
          end: typeof p?.end === "string" ? p.end : DEFAULT_PERIODS[idx]?.end ?? "08:45",
        }))
      : fallback.periods;
  const slots = Array.isArray(obj.slots)
    ? obj.slots
        .filter((s): s is TimetableSlot => Boolean(s && typeof s.courseName === "string" && s.courseName.trim()))
        .map((s, idx) => {
          const weekday = Math.min(7, Math.max(1, Math.floor(Number(s.weekday) || 1))) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
          const startPeriod = Math.min(periods.length, Math.max(1, Math.floor(Number(s.startPeriod) || 1)));
          const endPeriod = Math.min(periods.length, Math.max(startPeriod, Math.floor(Number(s.endPeriod) || startPeriod)));
          const startWeek = Math.min(totalWeeks, Math.max(1, Math.floor(Number(s.startWeek) || 1)));
          const endWeek = Math.min(totalWeeks, Math.max(startWeek, Math.floor(Number(s.endWeek) || totalWeeks)));
          const weekType: WeekType = s.weekType === "odd" || s.weekType === "even" ? s.weekType : "all";
          return {
            id: typeof s.id === "string" && s.id ? s.id : `slot-${idx}-${Date.now()}`,
            courseName: s.courseName.trim(),
            courseId: typeof s.courseId === "string" && s.courseId ? s.courseId : null,
            weekday,
            startPeriod,
            endPeriod,
            startWeek,
            endWeek,
            weekType,
            location: typeof s.location === "string" ? s.location.trim() : "",
            teacher: typeof s.teacher === "string" ? s.teacher.trim() : "",
            color: typeof s.color === "string" && s.color ? s.color : pickSlotColor(s.courseName.trim()),
          };
        })
    : [];
  return { semesterStart, totalWeeks, periods, slots };
}

export function getCurrentSemesterWeek(semesterStart: string, now = new Date()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(semesterStart);
  if (!m) return 1;
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((today.getTime() - start.getTime()) / 86_400_000);
  if (diffDays < 0) return 1;
  return Math.floor(diffDays / 7) + 1;
}

export function isSlotActiveInWeek(slot: TimetableSlot, week: number): boolean {
  if (week < slot.startWeek || week > slot.endWeek) return false;
  if (slot.weekType === "odd") return week % 2 === 1;
  if (slot.weekType === "even") return week % 2 === 0;
  return true;
}

function parseMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

export interface NextClassInfo {
  slot: TimetableSlot;
  status: "ongoing" | "upcoming";
  startTime: string;
  endTime: string;
  minutesUntil: number;
  week: number;
}

export function getNextClassToday(config: TimetableConfig, now = new Date()): NextClassInfo | null {
  if (config.slots.length === 0) return null;
  const week = getCurrentSemesterWeek(config.semesterStart, now);
  if (week > config.totalWeeks) return null;
  const jsDay = now.getDay(); // 0=Sun..6=Sat
  const weekday = (jsDay === 0 ? 7 : jsDay) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const todaysSlots = config.slots
    .filter((s) => s.weekday === weekday && isSlotActiveInWeek(s, week))
    .sort((a, b) => a.startPeriod - b.startPeriod);

  for (const slot of todaysSlots) {
    const startP = config.periods[slot.startPeriod - 1];
    const endP = config.periods[slot.endPeriod - 1];
    if (!startP || !endP) continue;
    const startMin = parseMinutes(startP.start);
    const endMin = parseMinutes(endP.end);
    if (nowMinutes >= startMin && nowMinutes <= endMin) {
      return {
        slot,
        status: "ongoing",
        startTime: startP.start,
        endTime: endP.end,
        minutesUntil: 0,
        week,
      };
    }
    if (nowMinutes < startMin) {
      return {
        slot,
        status: "upcoming",
        startTime: startP.start,
        endTime: endP.end,
        minutesUntil: startMin - nowMinutes,
        week,
      };
    }
  }
  return null;
}

function periodForStartMinutes(periods: PeriodTime[], mins: number): number {
  let bestIdx = 1;
  let bestDiff = Infinity;
  for (const p of periods) {
    const diff = Math.abs(parseMinutes(p.start) - mins);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = p.index;
    }
  }
  return bestIdx;
}

function periodForEndMinutes(periods: PeriodTime[], mins: number, minPeriod: number): number {
  let bestIdx = minPeriod;
  let bestDiff = Infinity;
  for (const p of periods) {
    if (p.index < minPeriod) continue;
    const diff = Math.abs(parseMinutes(p.end) - mins);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = p.index;
    }
  }
  return bestIdx;
}

function parseIcsDateTime(raw: string): Date | null {
  const clean = raw.trim().replace(/Z$/i, "");
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?/.exec(clean);
  if (!m) return null;
  return new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4] || 8),
    Number(m[5] || 0),
    Number(m[6] || 0),
  );
}

/** Parses an iCalendar (.ics) file into TimetableSlots + inferred semesterStart. */
export function parseIcsTimetable(
  icsText: string,
  periods: PeriodTime[] = DEFAULT_PERIODS,
  defaultTotalWeeks = 18,
): { slots: TimetableSlot[]; semesterStart?: string } {
  // Unfold RFC 5545 folded lines (CRLF/LF followed by space or tab)
  const unfolded = icsText.replace(/\r?\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/);
  const events: Array<Record<string, string>> = [];
  let cur: Record<string, string> | null = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "BEGIN:VEVENT") {
      cur = {};
      continue;
    }
    if (trimmed === "END:VEVENT") {
      if (cur) events.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) continue;
    const keyPart = trimmed.slice(0, colon).split(";")[0].toUpperCase();
    const valPart = trimmed.slice(colon + 1).replace(/\\n/g, " ").replace(/\\,/g, ",");
    cur[keyPart] = valPart;
  }

  let earliestMonday: Date | null = null;
  const parsedDates: Array<{
    ev: Record<string, string>;
    start: Date;
    end: Date;
  }> = [];

  for (const ev of events) {
    if (!ev.SUMMARY || !ev.DTSTART) continue;
    const start = parseIcsDateTime(ev.DTSTART);
    if (!start) continue;
    const end = ev.DTEND ? parseIcsDateTime(ev.DTEND) ?? new Date(start.getTime() + 45 * 60000) : new Date(start.getTime() + 45 * 60000);
    parsedDates.push({ ev, start, end });
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const day = d.getDay();
    d.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
    if (!earliestMonday || d.getTime() < earliestMonday.getTime()) {
      earliestMonday = d;
    }
  }

  const semesterStart = earliestMonday
    ? `${earliestMonday.getFullYear()}-${String(earliestMonday.getMonth() + 1).padStart(2, "0")}-${String(earliestMonday.getDate()).padStart(2, "0")}`
    : undefined;

  const slots: TimetableSlot[] = [];
  const dedup = new Set<string>();

  for (let i = 0; i < parsedDates.length; i += 1) {
    const { ev, start, end } = parsedDates[i];
    const courseName = ev.SUMMARY.trim();
    if (!courseName) continue;
    const jsDay = start.getDay();
    const weekday = (jsDay === 0 ? 7 : jsDay) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
    const startMin = start.getHours() * 60 + start.getMinutes();
    const endMin = end.getHours() * 60 + end.getMinutes();
    const startPeriod = periodForStartMinutes(periods, startMin);
    const endPeriod = periodForEndMinutes(periods, endMin, startPeriod);

    let startWeek = 1;
    let endWeek = defaultTotalWeeks;
    let weekType: WeekType = "all";
    if (earliestMonday) {
      const dayStart = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      const diffWeeks = Math.floor((dayStart.getTime() - earliestMonday.getTime()) / (7 * 86_400_000));
      startWeek = Math.max(1, diffWeeks + 1);
    }
    const rrule = (ev.RRULE || "").toUpperCase();
    if (rrule.includes("INTERVAL=2")) {
      weekType = startWeek % 2 === 1 ? "odd" : "even";
    }
    const countMatch = /COUNT=(\d+)/.exec(rrule);
    if (countMatch) {
      const step = weekType === "all" ? 1 : 2;
      endWeek = Math.min(30, startWeek + (Number(countMatch[1]) - 1) * step);
    } else if (!rrule) {
      endWeek = startWeek;
    }

    const location = (ev.LOCATION || "").trim();
    const teacher = (ev.DESCRIPTION || "").replace(/教师[:：]?\s*/i, "").trim().slice(0, 40);
    const key = `${courseName}|${weekday}|${startPeriod}|${endPeriod}|${weekType}`;
    if (dedup.has(key)) continue;
    dedup.add(key);

    slots.push({
      id: `ics-${i}-${Date.now()}`,
      courseName,
      courseId: null,
      weekday,
      startPeriod,
      endPeriod,
      startWeek,
      endWeek,
      weekType,
      location,
      teacher,
      color: pickSlotColor(courseName),
    });
  }

  return { slots, semesterStart };
}

/** Exports TimetableConfig to standard RFC 5545 `.ics` iCalendar text. */
export function exportTimetableToIcs(config: TimetableConfig): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(config.semesterStart);
  const baseMonday = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//NoteForge//Timetable v1.3//ZH",
    "CALSCALE:GREGORIAN",
  ];
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const fmtDate = (d: Date, hhmm: string) => {
    const [hh, mm] = hhmm.split(":");
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T${pad2(Number(hh || 8))}${pad2(Number(mm || 0))}00`;
  };

  for (const slot of config.slots) {
    const startP = config.periods[slot.startPeriod - 1];
    const endP = config.periods[slot.endPeriod - 1];
    if (!startP || !endP) continue;
    let firstWeek = slot.startWeek;
    if (slot.weekType === "odd" && firstWeek % 2 === 0) firstWeek += 1;
    if (slot.weekType === "even" && firstWeek % 2 === 1) firstWeek += 1;
    if (firstWeek > slot.endWeek) continue;

    const firstDate = new Date(baseMonday);
    firstDate.setDate(firstDate.getDate() + (firstWeek - 1) * 7 + (slot.weekday - 1));
    const interval = slot.weekType === "all" ? 1 : 2;
    const count = Math.floor((slot.endWeek - firstWeek) / interval) + 1;

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${slot.id}@noteforge.zhishu`);
    lines.push(`SUMMARY:${slot.courseName}`);
    lines.push(`DTSTART:${fmtDate(firstDate, startP.start)}`);
    lines.push(`DTEND:${fmtDate(firstDate, endP.end)}`);
    lines.push(`RRULE:FREQ=WEEKLY;INTERVAL=${interval};COUNT=${count}`);
    if (slot.location) lines.push(`LOCATION:${slot.location}`);
    if (slot.teacher) lines.push(`DESCRIPTION:教师：${slot.teacher}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseWeekday(raw: string): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
  const s = raw.trim();
  if (/^[1-7]$/.test(s)) return Number(s) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
  if (/一|mon/i.test(s)) return 1;
  if (/二|tue/i.test(s)) return 2;
  if (/三|wed/i.test(s)) return 3;
  if (/四|thu/i.test(s)) return 4;
  if (/五|fri/i.test(s)) return 5;
  if (/六|sat/i.test(s)) return 6;
  if (/日|天|sun/i.test(s)) return 7;
  return 1;
}

function parseWeekType(raw: string): WeekType {
  const s = raw.trim().toLowerCase();
  if (s === "1" || s === "odd" || s.includes("单")) return "odd";
  if (s === "2" || s === "even" || s.includes("双")) return "even";
  return "all";
}

/**
 * Parses WakeUp 课表 / standard CSV / JSON array into TimetableSlot[].
 * Supports CSV columns (any order with header, or positional):
 * 课程名称, 星期, 开始节次, 结束节次, 起始周, 结束周, 单双周, 教室, 老师
 */
export function parseWakeUpOrCsvTimetable(text: string): TimetableSlot[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    return parseAiTimetableJson(trimmed);
  }

  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const delim = lines[0].includes("\t") ? "\t" : ",";
  const firstRow = splitCsvLine(lines[0], delim);
  const hasHeader = firstRow.some((cell) => /课程|course|星期|weekday|节次|教室|teacher/i.test(cell));

  const colIndex = {
    name: 0,
    weekday: 1,
    startPeriod: 2,
    endPeriod: 3,
    startWeek: 4,
    endWeek: 5,
    weekType: 6,
    location: 7,
    teacher: 8,
  };

  if (hasHeader) {
    firstRow.forEach((col, idx) => {
      const c = col.toLowerCase();
      if (/课程|名称|course|name|summary/.test(c)) colIndex.name = idx;
      else if (/星期|周几|weekday|day/.test(c)) colIndex.weekday = idx;
      else if (/开始节|起始节|start_?period|step/.test(c)) colIndex.startPeriod = idx;
      else if (/结束节|end_?period/.test(c)) colIndex.endPeriod = idx;
      else if (/起始周|开始周|start_?week/.test(c)) colIndex.startWeek = idx;
      else if (/结束周|end_?week/.test(c)) colIndex.endWeek = idx;
      else if (/单双|type|week_?type/.test(c)) colIndex.weekType = idx;
      else if (/教室|地点|room|location/.test(c)) colIndex.location = idx;
      else if (/教师|老师|teacher/.test(c)) colIndex.teacher = idx;
    });
  }

  const dataLines = hasHeader ? lines.slice(1) : lines;
  const out: TimetableSlot[] = [];
  for (let i = 0; i < dataLines.length; i += 1) {
    const cols = splitCsvLine(dataLines[i], delim);
    const courseName = (cols[colIndex.name] ?? "").trim();
    if (!courseName) continue;
    const weekday = parseWeekday(cols[colIndex.weekday] ?? "1");
    const sp = Math.max(1, Math.min(12, Number(cols[colIndex.startPeriod]) || 1));
    const ep = Math.max(sp, Math.min(12, Number(cols[colIndex.endPeriod]) || sp));
    const sw = Math.max(1, Math.min(30, Number(cols[colIndex.startWeek]) || 1));
    const ew = Math.max(sw, Math.min(30, Number(cols[colIndex.endWeek]) || 18));
    const wt = parseWeekType(cols[colIndex.weekType] ?? "");
    const location = (cols[colIndex.location] ?? "").trim();
    const teacher = (cols[colIndex.teacher] ?? "").trim();
    out.push({
      id: `csv-${i}-${Date.now()}`,
      courseName,
      courseId: null,
      weekday,
      startPeriod: sp,
      endPeriod: ep,
      startWeek: sw,
      endWeek: ew,
      weekType: wt,
      location,
      teacher,
      color: pickSlotColor(courseName),
    });
  }
  return out;
}

/** 在解析出的 JSON 中定位课程数组（兼容数组本身或 { slots | courses | data | list ... } 包装）。 */
function pickSlotArray(value: unknown, depth = 0): unknown[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object" || depth > 3) return [];
  const obj = value as Record<string, unknown>;
  const keys = ["slots", "courses", "courseList", "data", "list", "result", "items", "rows", "timetable", "lessons"];
  for (const key of keys) {
    const v = obj[key];
    if (Array.isArray(v)) return v;
    if (v && typeof v === "object") {
      const nested = pickSlotArray(v, depth + 1);
      if (nested.length > 0) return nested;
    }
  }
  return [];
}

/** Parses AI vision recognition output (or JSON) into TimetableSlot[]. */
export function parseAiTimetableJson(raw: string, maxPeriod = 12, totalWeeks = 18): TimetableSlot[] {
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = (fenceMatch ? fenceMatch[1] : raw).trim();
  const arrStart = candidate.indexOf("[");
  const arrEnd = candidate.lastIndexOf("]");
  const jsonSlice =
    arrStart >= 0 && arrEnd > arrStart ? candidate.slice(arrStart, arrEnd + 1) : candidate;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return [];
  }
  const periodCap = Math.max(1, Math.min(30, Math.floor(Number(maxPeriod) || 12)));
  const weekCap = Math.max(1, Math.min(30, Math.floor(Number(totalWeeks) || 18)));
  const list = pickSlotArray(parsed);
  const out: TimetableSlot[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const courseName = String(o.courseName ?? o.course ?? o.name ?? "").trim();
    if (!courseName) continue;
    const weekday = parseWeekday(String(o.weekday ?? o.day ?? "1"));
    const sp = Math.max(1, Math.min(periodCap, Number(o.startPeriod ?? o.startNode ?? 1) || 1));
    const step = Number(o.step ?? 0);
    const ep = Math.max(
      sp,
      Math.min(periodCap, Number(o.endPeriod ?? (step > 0 ? sp + step - 1 : sp)) || sp),
    );
    const sw = Math.max(1, Math.min(weekCap, Number(o.startWeek ?? 1) || 1));
    const ew = Math.max(sw, Math.min(weekCap, Number(o.endWeek ?? weekCap) || weekCap));
    const wt = parseWeekType(String(o.weekType ?? o.type ?? ""));
    const location = String(o.location ?? o.room ?? "").trim();
    const teacher = String(o.teacher ?? "").trim();
    out.push({
      id: `ai-${i}-${Date.now()}`,
      courseName,
      courseId: null,
      weekday,
      startPeriod: sp,
      endPeriod: ep,
      startWeek: sw,
      endWeek: ew,
      weekType: wt,
      location,
      teacher,
      color: pickSlotColor(courseName),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// v1.4：作息时间表（periods）规范化 / 今日课表 / 网页课表解析
// ---------------------------------------------------------------------------

const HHMM_RE = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/;
const MAX_MINUTE_OF_DAY = 23 * 60 + 59;
const WD_MAP: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };
const CN_DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** 校验并规范化 "HH:MM"（兼容 "8:00" / "08：00" 等写法）；非法返回 null。 */
export function normalizeHhmm(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = HHMM_RE.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${pad2(h)}:${pad2(min)}`;
}

/** 把 "HH:MM" 转成当天分钟数；非法输入返回 NaN。 */
export function hhmmToMinutes(value: string): number {
  const normalized = normalizeHhmm(value);
  return normalized ? parseMinutes(normalized) : Number.NaN;
}

/** 把当天分钟数转回 "HH:MM"（自动截断到 00:00-23:59）。 */
export function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(MAX_MINUTE_OF_DAY, Math.round(totalMinutes)));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

/**
 * 规范化作息时间表：
 * - 校验 HH:MM（非法值按默认作息 / 上一节顺延补齐）；
 * - 按开始时间排序并重排 index = 1..N；
 * - 保证每节 end > start，且后一节不早于前一节结束（消除重叠）。
 */
export function normalizePeriods(periods: PeriodTime[]): PeriodTime[] {
  const list: Array<Partial<PeriodTime> | null | undefined> = Array.isArray(periods) ? periods : [];
  const items: Array<{ start: number; end: number; order: number }> = [];
  let prevEnd = -1;
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i] ?? {};
    const def = DEFAULT_PERIODS[i] ?? DEFAULT_PERIODS[DEFAULT_PERIODS.length - 1];
    const startStr =
      normalizeHhmm(raw.start) ?? minutesToHhmm(prevEnd >= 0 ? prevEnd + 10 : parseMinutes(def.start));
    const endStr = normalizeHhmm(raw.end) ?? minutesToHhmm(parseMinutes(startStr) + 45);
    let start = parseMinutes(startStr);
    let end = parseMinutes(endStr);
    if (end <= start) {
      end = Math.min(start + 45, MAX_MINUTE_OF_DAY);
      if (end <= start) start = Math.max(0, end - 45);
    }
    items.push({ start, end, order: i });
    prevEnd = end;
  }
  if (items.length === 0) return DEFAULT_PERIODS.map((p) => ({ ...p }));

  items.sort((a, b) => a.start - b.start || a.order - b.order);
  const out: PeriodTime[] = [];
  let cursor = 0;
  for (const item of items) {
    let start = Math.max(item.start, cursor);
    if (start >= MAX_MINUTE_OF_DAY) start = MAX_MINUTE_OF_DAY - 1;
    let end = Math.max(item.end, start + 1);
    if (end > MAX_MINUTE_OF_DAY) end = MAX_MINUTE_OF_DAY;
    if (end <= start) end = start + 1;
    out.push({ index: out.length + 1, start: minutesToHhmm(start), end: minutesToHhmm(end) });
    cursor = end;
  }
  return out;
}

/** 返回「今天且在当前周次有效」的课程，按 startPeriod 升序排列。 */
export function getTodaySlots(config: TimetableConfig, now: Date = new Date()): TimetableSlot[] {
  if (!config || !Array.isArray(config.slots) || config.slots.length === 0) return [];
  const week = getCurrentSemesterWeek(config.semesterStart, now);
  if (week < 1 || week > config.totalWeeks) return [];
  const jsDay = now.getDay();
  const weekday = (jsDay === 0 ? 7 : jsDay) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
  return config.slots
    .filter((s) => s.weekday === weekday && isSlotActiveInWeek(s, week))
    .sort((a, b) => a.startPeriod - b.startPeriod || a.endPeriod - b.endPeriod);
}

export interface HtmlTimetableParseResult {
  slots: TimetableSlot[];
  semesterStart?: string;
  /** 面向用户的中文提示（解析成功条数 / 失败原因）。 */
  message?: string;
  source?: "ics" | "json" | "csv" | "table" | "text";
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/gi, "&");
}

/** 把一段 HTML 片段转成按行组织的纯文本（保留 <br> / 块级换行，并保留 <br><br> 空行分隔以支持同格多课）。 */
function htmlFragmentToText(html: string): string {
  // 先剥离注释、<head>、<script>、<style>、<noscript> 及其内部文本，避免 CSS/JS（如 font-size / color）混入正文被误解析成课程。
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\s*(script|style|noscript|head|template|svg)\b[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, " ");
  const withBreaks = cleaned
    // 连续两个及以上 <br> 视为同格多课的空行分隔符
    .replace(/(?:<\s*br\s*\/?\s*>\s*){2,}/gi, "\n\n")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*(p|div|li|tr|h[1-6]|section)\b[^>]*>/gi, "\n")
    .replace(/<\s*\/\s*(p|div|li|tr|h[1-6]|section)\s*>/gi, "\n");
  const noTags = withBreaks.replace(/<[^>]*>/g, " ");
  const lines = decodeHtmlEntities(noTags)
    .split(/\r?\n/)
    .map((line) => line.replace(/[\t\u00a0\u3000 ]+/g, " ").trim());
  const out: string[] = [];
  for (const line of lines) {
    if (line.length === 0) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
    } else {
      out.push(line);
    }
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.join("\n");
}

function findTableEnd(html: string, start: number): number {
  const tagRe = /<(\/?)table\b[^>]*>/gi;
  tagRe.lastIndex = start;
  let depth = 0;
  let t: RegExpExecArray | null;
  while ((t = tagRe.exec(html))) {
    if (t[1] === "/") {
      depth -= 1;
      if (depth === 0) return t.index + t[0].length;
    } else {
      depth += 1;
    }
  }
  return -1;
}

/** 提取顶层 <table>（不进入嵌套表格）。 */
function extractHtmlTables(html: string): string[] {
  const out: string[] = [];
  const re = /<table\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const end = findTableEnd(html, m.index);
    if (end < 0) break;
    out.push(html.slice(m.index, end));
    re.lastIndex = end;
  }
  return out;
}

function stripNestedTables(tableHtml: string): string {
  let result = tableHtml;
  for (let guard = 0; guard < 20; guard += 1) {
    const inner = /<table\b/i.exec(result.slice(1));
    if (!inner) break;
    const start = inner.index + 1;
    const end = findTableEnd(result, start);
    if (end < 0) break;
    result = `${result.slice(0, start)} ${result.slice(end)}`;
  }
  return result;
}

interface HtmlTableCell {
  text: string;
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
}

function parseHtmlTableGrid(tableHtml: string): Array<Array<HtmlTableCell | null>> {
  const rows: string[] = [];
  const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = trRe.exec(tableHtml))) rows.push(m[1] ?? "");
  const grid: Array<Array<HtmlTableCell | null>> = [];
  const ensureRow = (r: number) => {
    while (grid.length <= r) grid.push([]);
  };
  let r = 0;
  for (const rowHtml of rows) {
    ensureRow(r);
    let c = 0;
    const cellRe = /<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
    let cm: RegExpExecArray | null;
    while ((cm = cellRe.exec(rowHtml))) {
      // 跳过被上方 rowspan 占用的列，否则「时间(上午/下午/晚上)」跨行分组后，
      // 从第二行起才出现的课程格会整体左移一列（星期二 → 星期一、星期日 → 星期六）。
      while (grid[r][c]) c += 1;
      const attrs = cm[2] ?? "";
      const inner = cm[3] ?? "";
      const rowSpanRaw = /(?:^|\s)rowspan\s*=\s*["']?(\d+)/i.exec(attrs);
      const colSpanRaw = /(?:^|\s)colspan\s*=\s*["']?(\d+)/i.exec(attrs);
      const rowSpan = Math.max(1, Math.min(40, Number(rowSpanRaw?.[1] ?? 1) || 1));
      const colSpan = Math.max(1, Math.min(20, Number(colSpanRaw?.[1] ?? 1) || 1));
      const cell: HtmlTableCell = { text: htmlFragmentToText(inner), row: r, col: c, rowSpan, colSpan };
      for (let dr = 0; dr < rowSpan; dr += 1) {
        ensureRow(r + dr);
        for (let dc = 0; dc < colSpan; dc += 1) {
          const rr = r + dr;
          const cc = c + dc;
          if (!grid[rr][cc]) grid[rr][cc] = cell;
        }
      }
      c += colSpan;
    }
    r += 1;
  }
  return grid;
}

function parseWeekdayStrict(text: string): number | null {
  const s = text.replace(/\s+/g, "");
  if (!s) return null;
  const m = /(?:周|星期|礼拜)([一二三四五六日天])/.exec(s);
  if (m) return WD_MAP[m[1]] ?? null;
  const en = /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\.?$/i.exec(s);
  if (en) {
    const key = en[1].toLowerCase().slice(0, 3);
    const table: Record<string, number> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };
    return table[key] ?? null;
  }
  return null;
}

function cnNumber(raw: string): number | null {
  const s = raw.trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (s === "十") return 10;
  if (s.length === 1 && CN_DIGITS[s] !== undefined) return CN_DIGITS[s];
  const m = /^([一二三四五六七八九])?十([一二三四五六七八九])?$/.exec(s);
  if (m) return (m[1] ? CN_DIGITS[m[1]] : 1) * 10 + (m[2] ? CN_DIGITS[m[2]] : 0);
  return null;
}

function parsePeriodLabel(text: string, periods: PeriodTime[]): { start: number; end: number } | null {
  const s = text.replace(/\s+/g, "").replace(/[（]/g, "(").replace(/[）]/g, ")");
  if (!s || /周/.test(s)) return null;
  const timeRange = /(\d{1,2})[:：](\d{2})[-–—~至](\d{1,2})[:：](\d{2})/.exec(s);
  if (timeRange) {
    const startMin = Number(timeRange[1]) * 60 + Number(timeRange[2]);
    let bestIdx = 1;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (const p of periods) {
      const diff = Math.abs(parseMinutes(p.start) - startMin);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = p.index;
      }
    }
    return bestDiff <= 45 ? { start: bestIdx, end: bestIdx } : null;
  }
  const rangeMatch =
    /第?([0-9一二三四五六七八九十]{1,3})[-–—~至]([0-9一二三四五六七八九十]{1,3})节/.exec(s) ??
    /^第?([0-9一二三四五六七八九十]{1,3})[-–—~至]([0-9一二三四五六七八九十]{1,3})$/.exec(s) ??
    /^第?([0-9一二三四五六七八九十]{1,3})[,，、]([0-9一二三四五六七八九十]{1,3})节$/.exec(s);
  if (rangeMatch) {
    const a = cnNumber(rangeMatch[1]);
    const b = cnNumber(rangeMatch[2]);
    if (a && b) return { start: Math.min(a, b), end: Math.max(a, b) };
  }
  const single =
    /^第?([0-9一二三四五六七八九十]{1,3})节?$/.exec(s) ?? /第([0-9一二三四五六七八九十]{1,3})节/.exec(s);
  if (single) {
    const a = cnNumber(single[1]);
    if (a) return { start: a, end: a };
  }
  return null;
}

function cutMatch(source: string, match: RegExpExecArray): string {
  return `${source.slice(0, match.index)} ${source.slice(match.index + match[0].length)}`;
}

function looksLikeRoomToken(token: string): boolean {
  const t = token.replace(/^[@＠]/, "").trim();
  if (!t) return false;
  // 纯中文地点名（无数字），如「体育馆」「图书馆」「大礼堂」「实验楼」。
  if (/^[\u4e00-\u9fa5]{2,12}(?:馆|楼|室|场|厅|堂|中心|校区|基地|操场)$/.test(t)) return true;
  if (!/\d/.test(t)) return false;
  if (/(周|节|老师|教师|教授|讲师|助教)/.test(t)) return false;
  if (/^\d{1,2}[:：]\d{2}/.test(t)) return false;
  if (/^\d{1,2}$/.test(t)) return false;
  if (!/^[A-Za-z0-9\u4e00-\u9fa5\-－()（）#]{1,16}$/.test(t)) return false;
  return /[A-Za-z\u4e00-\u9fa5]/.test(t) ? true : /^\d{3,4}$/.test(t);
}

function isCourseNameStartToken(token: string): boolean {
  if (!token) return false;
  if (/^(周|星期|礼拜)/.test(token)) return false;
  if (/(周|节)$/.test(token)) return false;
  if (/老师|教师|教授|讲师|助教/.test(token)) return false;
  if (looksLikeRoomToken(token)) return false;
  if (/^[\d\-–—~至.,，、]+$/.test(token)) return false;
  return /[\u4e00-\u9fa5]{2,}/.test(token) || /^[A-Za-z][A-Za-z .&]{3,}$/.test(token);
}

function firstToken(line: string): string {
  return line.trim().split(/[\s,，]+/)[0] ?? "";
}

function splitInlineCourses(line: string): string[] {
  if (/[;；]/.test(line)) {
    const parts = line.split(/[;；]/).map((p) => p.trim()).filter(Boolean);
    if (parts.length > 1 && parts.filter((p) => /\d/.test(p)).length >= 2) return parts;
  }
  return [line];
}

/** 去掉「教室：」「教师：」等字段标签，只保留其后的值（分块与解析共用）。 */
function stripFieldLabels(source: string): string {
  return source
    .replace(/(?:上课地点|教室|地点|room|location)\s*[:：]/gi, " ")
    .replace(/(?:任课教师|教师|老师|teacher)\s*[:：]/gi, " ")
    .replace(/(?:周次|周数|起止周|上课周)\s*[:：]/gi, " ")
    .replace(/(?:节次|上课节次)\s*[:：]/gi, " ")
    .replace(/(?:星期|周几)\s*[:：]/gi, " ");
}

/** 把单元格 / 文本块切成「一条课程」粒度的块（兼容一格多课、多行一课）。 */
function splitCellBlocks(text: string): string[] {
  const groups = text.split(/\n\s*\n+/).map((g) => g.trim()).filter(Boolean);
  const blocks: string[] = [];
  for (const group of groups) {
    const lines = group.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    if (lines.length === 1) {
      blocks.push(...splitInlineCourses(lines[0]));
      continue;
    }
    let cur: string[] = [];
    let curHasName = false;
    let curHasDetail = false;
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex];
      const head = firstToken(stripFieldLabels(line));
      const nextLine = lines[lineIndex + 1] ?? "";
      // 新课程名后通常紧跟周次/节次等含数字的详情行；纯中文地点（如「体育馆」）不应被拆成新课程。
      const nextLooksDetail = nextLine.length > 0 && (/\d/.test(nextLine) || /(周|节)/.test(nextLine));
      const startsNew =
        cur.length > 0 && isCourseNameStartToken(head) && (curHasName || curHasDetail) && nextLooksDetail;
      if (startsNew) {
        blocks.push(cur.join("\n"));
        cur = [];
        curHasName = false;
        curHasDetail = false;
      }
      cur.push(line);
      if (isCourseNameStartToken(head)) curHasName = true;
      if (/\d/.test(line)) curHasDetail = true;
    }
    if (cur.length > 0) blocks.push(cur.join("\n"));
  }
  return blocks;
}

interface CourseBlockContext {
  weekday?: number | null;
  startPeriod?: number | null;
  endPeriod?: number | null;
  periods: PeriodTime[];
  totalWeeks: number;
  fromTable?: boolean;
}

let htmlSlotSeq = 0;

/** 过滤 CSS 属性 / JS 关键字等绝不可能是课程名的噪声词（防止登录页或残留样式被误拆为课程）。 */
const CSS_OR_CODE_NOISE_RE =
  /^(?:font(?:-size|-weight|-family|-style)?|color|background(?:-color|-image|-position|-size)?|margin(?:-(?:top|right|bottom|left))?|padding(?:-(?:top|right|bottom|left))?|border(?:-(?:radius|color|width|style|top|right|bottom|left))?|width|height|min-width|max-width|min-height|max-height|display|position|overflow(?:-[xy])?|text-align|line-height|vertical-align|z-index|opacity|cursor|float|clear|visibility|box-sizing|flex|grid|top|left|right|bottom|content|src|href|var|const|let|function|return|document|window|null|undefined|true|false|charset|utf-8|doctype|html|body|head|style|script|div|span|table|tbody|thead|tr|td|th)$/i;

function looksLikeLoginOrAuthHtml(html: string): boolean {
  if (/<\s*input\b[^>]*type\s*=\s*["']?password["']?/i.test(html)) return true;
  if (/(?:统一身份认证|统一登录|校园门户登录|请先登录|登录超时|会话已过期|authserver\/login|cas\/login|ids\/login|userlogin)/i.test(html)) {
    return true;
  }
  return false;
}

function parseCourseBlock(block: string, ctx: CourseBlockContext): TimetableSlot[] {
  let text = block
    .replace(/\u3000/g, " ")
    .replace(/\r/g, " ")
    .replace(/\t/g, " ")
    .replace(/[（]/g, "(")
    .replace(/[）]/g, ")")
    .trim();
  if (!text) return [];

  // 先抓带字段标签的教师 / 地点（兼容「3-17周[教师:何晓亮,地点:仙桃数据谷C205]」这种紧贴写法）
  let location = "";
  let teacher = "";
  const teacherLabeled = /(?:任课教师|教师|老师|teacher)\s*[:：]\s*([^\s,，;；|｜、\]\)】｝}]+)/i.exec(text);
  if (teacherLabeled) {
    teacher = teacherLabeled[1].trim();
    text = cutMatch(text, teacherLabeled);
  }
  const locationLabeled = /(?:上课地点|教室|地点|room|location)\s*[:：]\s*([^\s,，;；|｜、\]\)】｝}]+)/i.exec(text);
  if (locationLabeled) {
    location = locationLabeled[1].trim();
    text = cutMatch(text, locationLabeled);
  }

  // 字段前缀（教室：/教师：/周次：…）去掉标签，保留其后的值
  text = stripFieldLabels(text);
  // 括号类字符统一当作分隔符（兼容 ｛3-17周[...]｝ / 【...】 等写法）
  text = text.replace(/[｛｝［］【】\[\]]/g, " ");

  const toWeekType = (raw?: string | null): WeekType => {
    if (!raw) return "all";
    if (/单|odd/i.test(raw)) return "odd";
    if (/双|even/i.test(raw)) return "even";
    return "all";
  };

  // 支持连续多段周次，如「4-5、7-9、11-13周」→ 拆成三段各自生成时段（不能连成 4-13 周）
  const ranges: Array<{ start: number; end: number; type: WeekType }> = [];
  const yearPart = "\\d{1,2}(?:\\s*[-–—~～至到]\\s*\\d{1,2})?";
  const modPart = "\\(\\s*(?:单|双|单周|双周|odd|even)\\s*周?\\s*\\)";
  const weekRe = new RegExp(
    `(?<![\\d\\-－A-Za-z])第?\\s*(${yearPart}(?:\\s*${modPart})?(?:\\s*周?\\s*[,，、]\\s*${yearPart}(?:\\s*${modPart})?)*)\\s*(?:周|\\(\\s*周\\s*\\))\\s*(?:\\(\\s*(单|双|单周|双周|odd|even)\\s*周?\\s*\\)|(单周|双周))?`,
    "i",
  );
  const weekMatch = weekRe.exec(text);
  if (weekMatch) {
    const globalMod = weekMatch[2] ?? weekMatch[3] ?? null;
    for (const rawPart of weekMatch[1].split(/[,，、]/)) {
      const part = rawPart.trim();
      if (!part) continue;
      const modMatch = /\(\s*(单|双|单周|双周|odd|even)\s*周?\s*\)/i.exec(part) ?? /(单周|双周)/.exec(part);
      const numMatch = /(\d{1,2})(?:\s*[-–—~～至到]\s*(\d{1,2}))?/.exec(part);
      if (!numMatch) continue;
      const a = Number(numMatch[1]);
      const b = Number(numMatch[2] ?? numMatch[1]);
      if (!(a >= 1 && b >= 1)) continue;
      ranges.push({ start: Math.min(a, b), end: Math.max(a, b), type: toWeekType(modMatch?.[1] ?? globalMod) });
    }
    if (ranges.length > 0) text = cutMatch(text, weekMatch);
  }

  let looseWeekType: WeekType = "all";
  if (ranges.length === 0) {
    const loose = /(单周|双周|\(单\)|\(双\))/.exec(text);
    if (loose) {
      looseWeekType = toWeekType(loose[1]);
      text = cutMatch(text, loose);
    }
  }

  let startPeriod = ctx.startPeriod ?? null;
  let endPeriod = ctx.endPeriod ?? null;
  let periodFromText = false;
  if (startPeriod == null) {
    const rangeP = /(?<![\d\-－A-Za-z])第?[ \t]*(\d{1,2})[ \t]*[-–—~～至,，、][ \t]*(\d{1,2})[ \t]*节/.exec(text);
    const singleP = rangeP ? null : /(?<![\d\-－A-Za-z])第?[ \t]*(\d{1,2})[ \t]*节/.exec(text);
    if (rangeP) {
      startPeriod = Number(rangeP[1]);
      endPeriod = Number(rangeP[2]);
      periodFromText = true;
      text = cutMatch(text, rangeP);
    } else if (singleP) {
      startPeriod = Number(singleP[1]);
      endPeriod = startPeriod;
      periodFromText = true;
      text = cutMatch(text, singleP);
    }
  }

  let weekday = ctx.weekday ?? null;
  let weekdayFromText = false;
  if (weekday == null) {
    const wm = /(?:周|星期|礼拜)([一二三四五六日天])/.exec(text);
    if (wm) {
      weekday = WD_MAP[wm[1]] ?? null;
      weekdayFromText = true;
      text = cutMatch(text, wm);
    }
  }

  const tokens = text.split(/[\s,，;；\/|｜]+/).map((t) => t.trim()).filter(Boolean);
  const nameTokens: string[] = [];
  for (const token of tokens) {
    const cleaned = token
      .replace(/^[·•、:：()\[\]【】{}｛｝［］<>《》]+/, "")
      .replace(/[·•、:：()\[\]【】{}｛｝［］<>《》]+$/, "")
      .trim();
    if (!cleaned) continue;
    if (/^[·\-—\s{}[\]()|｜,，;；:：]+$/.test(cleaned)) continue;
    if (/^[第共节次周]{1,2}$/.test(cleaned)) continue;
    if (/^(周|星期|礼拜)[一二三四五六日天]$/.test(cleaned)) continue;
    if (/(周|节)$/.test(cleaned) && /\d/.test(cleaned)) continue;
    if (!teacher && /(老师|教师|教授|副教授|讲师|助教)$/.test(cleaned) && cleaned.length <= 8) {
      teacher = cleaned;
      continue;
    }
    if (!location && looksLikeRoomToken(cleaned)) {
      location = cleaned.replace(/^[@＠]/, "");
      continue;
    }
    nameTokens.push(cleaned);
  }

  let courseName = "";
  for (const t of nameTokens) {
    if (!courseName) courseName = t;
    else if (/[\u4e00-\u9fa5]$/.test(courseName) && /^[\u4e00-\u9fa5]/.test(t)) courseName += t;
    else courseName += ` ${t}`;
  }
  courseName = courseName.replace(/\s+/g, " ").trim();
  if (!courseName || courseName.length > 40) return [];
  if (CSS_OR_CODE_NOISE_RE.test(courseName)) return [];
  // 纯 CSS/代码样式声明残留（如 "font-size: 12px" / "{ color: #333 }"）直接丢弃
  if (!ctx.fromTable && /[;{}]|:\s*(?:#[0-9a-f]{3,8}|\d+(?:px|em|rem|%|pt|vh|vw)\b)/i.test(block)) {
    return [];
  }

  const weekFound = ranges.length > 0;
  if (!ctx.fromTable && !(weekFound || periodFromText || weekdayFromText || location || teacher)) return [];

  const maxPeriod = Math.max(1, ctx.periods.length);
  const sp = Math.min(maxPeriod, Math.max(1, Math.floor(Number(startPeriod ?? 1) || 1)));
  const ep = Math.min(maxPeriod, Math.max(sp, Math.floor(Number(endPeriod ?? sp) || sp)));
  const wd = Math.min(7, Math.max(1, Math.floor(Number(weekday ?? 1) || 1))) as 1 | 2 | 3 | 4 | 5 | 6 | 7;

  const finalRanges = ranges.length > 0 ? ranges : [{ start: 1, end: ctx.totalWeeks, type: looseWeekType }];
  const now = Date.now();
  return finalRanges.map((rg) => {
    const sw = Math.min(ctx.totalWeeks, Math.max(1, Math.floor(Number(rg.start) || 1)));
    const ew = Math.min(ctx.totalWeeks, Math.max(sw, Math.floor(Number(rg.end) || ctx.totalWeeks)));
    htmlSlotSeq += 1;
    return {
      id: `html-${now}-${htmlSlotSeq}`,
      courseName,
      courseId: null,
      weekday: wd,
      startPeriod: sp,
      endPeriod: ep,
      startWeek: sw,
      endWeek: ew,
      weekType: rg.type,
      location,
      teacher,
      color: pickSlotColor(courseName),
    };
  });
}

export function timetableSlotDedupeKey(s: TimetableSlot): string {
  return `${s.courseName}|${s.weekday}|${s.startPeriod}|${s.endPeriod}|${s.startWeek}|${s.endWeek}|${s.weekType}`;
}

export function dedupeSlots(slots: TimetableSlot[]): TimetableSlot[] {
  const seen = new Set<string>();
  const out: TimetableSlot[] = [];
  for (const s of slots) {
    const key = timetableSlotDedupeKey(s);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/** 将新导入的课表时段合并到已有课表，自动跳过重复时段。 */
export function mergeTimetableSlots(
  existing: ReadonlyArray<TimetableSlot>,
  incoming: ReadonlyArray<TimetableSlot>,
): { slots: TimetableSlot[]; added: number; skipped: number } {
  const seen = new Set(existing.map(timetableSlotDedupeKey));
  const merged = [...existing];
  let added = 0;
  let skipped = 0;
  for (const s of incoming) {
    const key = timetableSlotDedupeKey(s);
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    merged.push(s);
    added += 1;
  }
  return { slots: merged, added, skipped };
}

export interface PositionedTimetableSlot {
  slot: TimetableSlot;
  col: number;
  totalCols: number;
}

/**
 * 为同一天内节次重叠的课程时段计算并排分列位置，避免卡片互相遮挡。
 * 无冲突时段保持整列宽度（col=0, totalCols=1）。
 */
export function layoutOverlappingSlots(
  daySlots: ReadonlyArray<TimetableSlot>,
): PositionedTimetableSlot[] {
  if (daySlots.length === 0) return [];
  const sorted = [...daySlots].sort((a, b) => {
    if (a.startPeriod !== b.startPeriod) return a.startPeriod - b.startPeriod;
    if (a.endPeriod !== b.endPeriod) return b.endPeriod - a.endPeriod;
    return a.id.localeCompare(b.id);
  });

  // 按重叠连通分量分组
  const clusters: TimetableSlot[][] = [];
  let current: TimetableSlot[] = [];
  let clusterEnd = -1;
  for (const slot of sorted) {
    if (current.length === 0 || slot.startPeriod <= clusterEnd) {
      current.push(slot);
      clusterEnd = Math.max(clusterEnd, slot.endPeriod);
    } else {
      clusters.push(current);
      current = [slot];
      clusterEnd = slot.endPeriod;
    }
  }
  if (current.length > 0) clusters.push(current);

  const out: PositionedTimetableSlot[] = [];
  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const assigned: Array<{ slot: TimetableSlot; col: number }> = [];
    for (const slot of cluster) {
      let col = colEnds.findIndex((endP) => endP < slot.startPeriod);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(slot.endPeriod);
      } else {
        colEnds[col] = slot.endPeriod;
      }
      assigned.push({ slot, col });
    }
    const totalCols = colEnds.length;
    for (const item of assigned) {
      out.push({ slot: item.slot, col: item.col, totalCols });
    }
  }
  return out;
}

/** 解析「星期列 × 节次行」的 HTML 课表表格（兼容 rowspan/colspan 合并单元格）。 */
function parseTimetableTables(html: string, periods: PeriodTime[], totalWeeks: number): TimetableSlot[] {
  const out: TimetableSlot[] = [];
  for (const rawTable of extractHtmlTables(html)) {
    const grid = parseHtmlTableGrid(stripNestedTables(rawTable));
    if (grid.length < 2) continue;

    let headerRow = -1;
    let colWeekday = new Map<number, number>();
    for (let r = 0; r < Math.min(grid.length, 6) && headerRow < 0; r += 1) {
      const row = grid[r] ?? [];
      const map = new Map<number, number>();
      for (let c = 0; c < row.length; c += 1) {
        const cell = row[c];
        if (!cell || cell.row !== r || cell.col !== c) continue;
        const wd = parseWeekdayStrict(cell.text);
        if (wd) map.set(c, wd);
      }
      if (map.size >= 3) {
        headerRow = r;
        colWeekday = map;
      }
    }
    if (headerRow < 0 || colWeekday.size === 0) continue;

    const firstWeekdayCol = Math.min(...Array.from(colWeekday.keys()));
    // 「节次」列紧邻星期列左侧；有些系统还会在更左侧放「上午/下午/晚上」分组列（跨 4 行合并）
    const labelCols = Array.from(new Set([firstWeekdayCol - 1, 0])).filter((c) => c >= 0);

    const rowPeriods: Array<{ start: number; end: number } | null> = new Array(grid.length).fill(null);
    let seq = 0;
    for (let r = headerRow + 1; r < grid.length; r += 1) {
      const row = grid[r] ?? [];
      let parsed: { start: number; end: number } | null = null;
      for (const lc of labelCols) {
        const labelCell = row[lc];
        if (labelCell && labelCell.row === r && labelCell.col === lc) {
          parsed = parsePeriodLabel(labelCell.text, periods);
          if (parsed) break;
        }
      }
      if (parsed) {
        rowPeriods[r] = parsed;
        seq = parsed.end;
      } else {
        seq += 1;
        rowPeriods[r] = { start: seq, end: seq };
      }
    }

    for (let r = headerRow + 1; r < grid.length; r += 1) {
      const row = grid[r] ?? [];
      const rp = rowPeriods[r] ?? { start: 1, end: 1 };
      for (const [c, weekday] of Array.from(colWeekday.entries())) {
        const cell = row[c];
        if (!cell) continue;
        if (cell.row !== r || cell.col !== c) continue;
        if (!cell.text.trim()) continue;
        let startPeriod = rp.start;
        let endPeriod = rp.end;
        if (cell.rowSpan > 1) {
          const lastRow = Math.min(grid.length - 1, r + cell.rowSpan - 1);
          const lastP = rowPeriods[lastRow];
          if (lastP) endPeriod = Math.max(startPeriod, lastP.end);
        }
        for (const block of splitCellBlocks(cell.text)) {
          const parsedSlots = parseCourseBlock(block, {
            weekday,
            startPeriod,
            endPeriod,
            periods,
            totalWeeks,
            fromTable: true,
          });
          for (const slot of parsedSlots) out.push(slot);
        }
      }
    }
  }
  return out;
}

function parseTimetableFromText(text: string, periods: PeriodTime[], totalWeeks: number): TimetableSlot[] {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\u3000/g, " ").trim();
  if (!normalized) return [];
  const out: TimetableSlot[] = [];
  for (const block of splitCellBlocks(normalized)) {
    const lines = block.split(/\n+/).filter(Boolean);
    const candidates = lines.length > 6 ? lines : [block];
    for (const candidate of candidates) {
      out.push(...parseCourseBlock(candidate, { periods, totalWeeks, fromTable: false }));
    }
  }
  // 每行一条完整记录（如「周一 第1-2节 高等数学 1-16周 教一-203 张老师」逐行罗列）时，按行解析往往比按块更准
  const lines = normalized.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 1) {
    const perLine: TimetableSlot[] = [];
    for (const line of lines) {
      for (const part of splitInlineCourses(line)) {
        for (const slot of parseCourseBlock(part, { periods, totalWeeks, fromTable: false })) perLine.push(slot);
      }
    }
    if (perLine.length > out.length) return perLine;
  }
  return out;
}

function findJsonEnd(source: string, start: number): number {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") depth += 1;
    else if (ch === "}" || ch === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function scanBalancedJson(source: string, limit = 4): string[] {
  const out: string[] = [];
  const hints = ['"courseName"', '"startPeriod"', '"startNode"', '"courseId"', '"weekday"'];
  let i = 0;
  while (i < source.length && out.length < limit) {
    const ch = source[i];
    if (ch !== "{" && ch !== "[") {
      i += 1;
      continue;
    }
    const end = findJsonEnd(source, i);
    if (end < 0) break;
    const slice = source.slice(i, end + 1);
    if (slice.length <= 2_000_000 && hints.some((h) => slice.includes(h))) out.push(slice);
    i = end + 1;
  }
  return out;
}

function parseEmbeddedJson(html: string, maxPeriod: number, totalWeeks: number): TimetableSlot[] {
  const scripts: string[] = [];
  const re = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) scripts.push(m[1] ?? "");
  for (const script of scripts) {
    const direct = parseAiTimetableJson(script, maxPeriod, totalWeeks);
    if (direct.length > 0) return direct;
  }
  for (const script of scripts) {
    for (const candidate of scanBalancedJson(script)) {
      const slots = parseAiTimetableJson(candidate, maxPeriod, totalWeeks);
      if (slots.length > 0) return slots;
    }
  }
  return [];
}

function sniffSemesterStart(html: string): string | undefined {
  const text = htmlFragmentToText(html);
  const m = /(?:开学时间|开学日期|开学|学期开始|第一周|第1周|起始日期|报到)[^\d]{0,8}(\d{4})\s*[-年./]\s*(\d{1,2})\s*[-月./]\s*(\d{1,2})/.exec(
    text,
  );
  if (!m) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

/**
 * 解析网页课表（正方 / 青果 / 强智 / 树维 / WakeUp 分享页 / 通用 HTML 课表），
 * 同时兼容内嵌的 .ics、JSON、CSV 数据以及「课程名 1-16周(单) 教一-203 张老师」这类文本行。
 * 无法结构化解析时返回空数组，并在 message 中给出明确提示。
 */
export function parseHtmlTimetable(
  htmlOrText: string,
  periods: PeriodTime[] = DEFAULT_PERIODS,
  defaultTotalWeeks = 18,
): HtmlTimetableParseResult {
  const raw = typeof htmlOrText === "string" ? htmlOrText : "";
  const text = raw.replace(/^\uFEFF/, "").trim();
  const safePeriods = Array.isArray(periods) && periods.length > 0 ? normalizePeriods(periods) : DEFAULT_PERIODS;
  const totalWeeks =
    Number.isFinite(defaultTotalWeeks) && defaultTotalWeeks >= 1 ? Math.min(30, Math.floor(defaultTotalWeeks)) : 18;

  if (!text) return { slots: [], message: "内容为空：请先粘贴网页源码或课表文本" };

  // 1) 内嵌 iCalendar
  if (/BEGIN:VCALENDAR/i.test(text) || /BEGIN:VEVENT/i.test(text)) {
    const ics = parseIcsTimetable(text, safePeriods, totalWeeks);
    if (ics.slots.length > 0) {
      return {
        slots: ics.slots,
        semesterStart: ics.semesterStart,
        source: "ics",
        message: `已从 .ics 日历数据解析 ${ics.slots.length} 个课程时段`,
      };
    }
    return { slots: [], message: "检测到 .ics 日历数据，但未解析出有效课程事件" };
  }

  const looksHtml = /<\s*(?:!doctype|html|head|body|table|tr|td|th|div|span|script|meta|p|ul|li)\b/i.test(text);
  const looksJson = text.startsWith("{") || text.startsWith("[");

  // 2) 纯 JSON（WakeUp 导出 / AI 识图结果）
  if (!looksHtml && looksJson) {
    const jsonSlots = parseAiTimetableJson(text, safePeriods.length, totalWeeks);
    if (jsonSlots.length > 0) {
      return { slots: jsonSlots, source: "json", message: `已从 JSON 课表数据解析 ${jsonSlots.length} 个课程时段` };
    }
  }

  // 3) CSV / TSV（需带表头关键词，避免把任意文本当成课表）
  if (!looksHtml && !looksJson) {
    const firstLine = text.split(/\r?\n/)[0] ?? "";
    const hasCsvHeader = /课程|course|星期|weekday|节次|教室/i.test(firstLine) && /[,，\t]/.test(firstLine);
    if (hasCsvHeader) {
      const csv = parseWakeUpOrCsvTimetable(text);
      if (csv.length > 0) {
        return { slots: csv, source: "csv", message: `已从 CSV 课表文本解析 ${csv.length} 个课程时段` };
      }
    }
  }

  // 4) HTML 页面
  if (looksHtml) {
    const fromTables = dedupeSlots(parseTimetableTables(text, safePeriods, totalWeeks));
    if (fromTables.length > 0) {
      return {
        slots: fromTables,
        semesterStart: sniffSemesterStart(text),
        source: "table",
        message: `已从网页课表表格解析 ${fromTables.length} 个课程时段`,
      };
    }
    const embedded = dedupeSlots(parseEmbeddedJson(text, safePeriods.length, totalWeeks));
    if (embedded.length > 0) {
      return { slots: embedded, source: "json", message: `已从网页内嵌数据解析 ${embedded.length} 个课程时段` };
    }
    if (looksLikeLoginOrAuthHtml(text)) {
      return {
        slots: [],
        message:
          "该页面需要登录后才能查看（教务系统拦截了未登录请求）：请点「打开网页登录」在内置浏览器登录后点击「读取当前页课表」，或直接截图 Ctrl+V 识图导入",
      };
    }
    const plain = htmlFragmentToText(text);
    const fromText = dedupeSlots(parseTimetableFromText(plain, safePeriods, totalWeeks));
    if (fromText.length > 0) {
      return { slots: fromText, source: "text", message: `已从网页文本解析 ${fromText.length} 个课程时段` };
    }
    return {
      slots: [],
      message:
        "未能在网页中识别到结构化课表：若教务系统需要登录，请点「打开网页登录」进入课表页后点「读取当前页课表」，也可直接截图 Ctrl+V 识图导入",
    };
  }

  // 5) 纯文本
  const fromText = dedupeSlots(parseTimetableFromText(text, safePeriods, totalWeeks));
  if (fromText.length > 0) {
    return { slots: fromText, source: "text", message: `已从文本解析 ${fromText.length} 个课程时段` };
  }
  return {
    slots: [],
    message:
      "未能识别到课表内容：请粘贴教务系统课表页面的 HTML 源码、.ics / JSON 数据，或「课程名 1-16周 教一-203 张老师」格式的文本",
  };
}
