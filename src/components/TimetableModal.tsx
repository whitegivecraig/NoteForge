import { useEffect, useMemo, useRef, useState } from "react";
import { api, type AiProvider, type Course } from "../lib/api";
import { saveExportBlob } from "../lib/exportFile";
import { errorMessage } from "../lib/format";
import {
  DEFAULT_PERIODS,
  PERIOD_PRESETS,
  WEEKDAY_LABELS,
  applyPeriodPreset,
  exportTimetableToIcs,
  getCurrentSemesterWeek,
  hhmmToMinutes,
  isSlotActiveInWeek,
  layoutOverlappingSlots,
  mergeTimetableSlots,
  minutesToHhmm,
  normalizeHhmm,
  normalizePeriods,
  parseAiTimetableJson,
  parseHtmlTimetable,
  parseIcsTimetable,
  parseWakeUpOrCsvTimetable,
  pickSlotColor,
  type PeriodPresetId,
  type PeriodTime,
  type TimetableConfig,
  type TimetableSlot,
  type WeekType,
} from "../lib/timetable";
import { CalendarIcon, LoaderIcon, PlusIcon, SparkleIcon, TrashIcon, XIcon } from "./Icons";

/** 课表弹窗的模式：grid 周课表 / edit 编辑时段 / periods 作息时间 / import 文件导入 / web-import 网页导入 / ai-image 截图识图 */
export type TimetableModalMode = "grid" | "edit" | "periods" | "import" | "web-import" | "ai-image";

export interface TimetableModalProps {
  config: TimetableConfig;
  courses: Course[];
  onSaveConfig: (next: TimetableConfig) => Promise<void>;
  onEnsureCourses: (names: string[]) => Promise<Map<string, string>>;
  onJumpToCourse: (courseId: string | null, courseName: string) => void;
  onClose: () => void;
  /** 打开弹窗时直接进入的模式（默认 "grid"）；变化时同步到内部 mode。 */
  initialMode?: TimetableModalMode;
}

type ModalMode = TimetableModalMode;

/** 与 normalizeTimetableConfig 的默认作息下限保持一致：至少保留 6 节课。 */
const MIN_PERIODS = 6;

/** 「浏览器打开登录并提取」用的页面提取脚本：只取可见课表表格（跳过系统通知弹窗/隐藏模板），复制到剪贴板。 */
const PAGE_EXTRACT_SNIPPET = `javascript:(function(){function vis(el){var r=el.getBoundingClientRect(),cs=getComputedStyle(el);return r.width>1&&r.height>1&&cs.display!=='none'&&cs.visibility!=='hidden';}function score(t){if(!vis(t))return -1;if(t.closest&&t.closest('.ui-dialog,.ui-widget,[role="dialog"]'))return -1;var cls=typeof t.className==='string'?t.className:'';if(/ui_(border|dialog|title)/.test(cls))return -1;var txt=(t.innerText||'').replace(/\\s+/g,'');var s=0;if(/星期[一二三四五六日天]|周[一二三四五六日天]/.test(txt))s+=2;if(/第?[一二三四五六七八九十\\d]+大?节/.test(txt))s+=1;if(/周/.test(txt)&&/(节|课|教室|老师|教师)/.test(txt))s+=1;if(/dgListWs|kbtable|kb|kcb|schedule|timetable|course/i.test(t.id||''))s+=3;return s;}var tables=[].slice.call(document.querySelectorAll('table'));var picked=tables.map(function(t){return [t,score(t)];}).filter(function(p){return p[1]>=2;}).sort(function(a,b){return b[1]-a[1];}).slice(0,3).map(function(p){return p[0];});var s=picked.length?picked.map(function(t){return t.outerHTML;}).join('\\n'):document.body.innerText;function done(){alert('已复制 '+s.length+' 字符，去 NoteForge 的「网页导入」文本框粘贴即可');}if(typeof copy==='function'){copy(s);done();return;}if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(s).then(done,function(){prompt('请手动复制以下内容',s)});}else{var ta=document.createElement('textarea');ta.value=s;ta.style.cssText='position:fixed;left:0;top:0;width:100vw;height:100vh;z-index:2147483647';document.body.appendChild(ta);ta.select();try{document.execCommand('copy');done();}catch(e){prompt('请手动复制以下内容',s);}setTimeout(function(){ta.remove();},800);}})()`;

export function TimetableModal({
  config,
  courses,
  onSaveConfig,
  onEnsureCourses,
  onJumpToCourse,
  onClose,
  initialMode = "grid",
}: TimetableModalProps) {
  const currentWeek = useMemo(
    () => Math.min(config.totalWeeks, Math.max(1, getCurrentSemesterWeek(config.semesterStart))),
    [config.semesterStart, config.totalWeeks],
  );
  const [viewWeek, setViewWeek] = useState<number>(currentWeek);
  const [mode, setMode] = useState<ModalMode>(initialMode);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // 由首页等外部入口切换模式时同步（例如直接打开「作息时间」/「网页导入」）
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  // Add / edit slot state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [slotName, setSlotName] = useState("");
  const [slotCourseId, setSlotCourseId] = useState<string>("");
  const [slotWeekday, setSlotWeekday] = useState<1 | 2 | 3 | 4 | 5 | 6 | 7>(1);
  const [slotStartP, setSlotStartP] = useState(1);
  const [slotEndP, setSlotEndP] = useState(2);
  const [slotStartW, setSlotStartW] = useState(1);
  const [slotEndW, setSlotEndW] = useState(config.totalWeeks);
  const [slotWeekType, setSlotWeekType] = useState<WeekType>("all");
  const [slotLocation, setSlotLocation] = useState("");
  const [slotTeacher, setSlotTeacher] = useState("");

  // Text / ICS / CSV import state
  const importFileRef = useRef<HTMLInputElement | null>(null);
  const [importText, setImportText] = useState("");
  const [importPreview, setImportPreview] = useState<TimetableSlot[]>([]);
  const [importSemesterStart, setImportSemesterStart] = useState<string | undefined>(undefined);
  const [autoCreateCourses, setAutoCreateCourses] = useState(true);
  const [replaceExisting, setReplaceExisting] = useState(false);

  // AI screenshot import state
  const aiImageRef = useRef<HTMLInputElement | null>(null);
  const [providers, setProviders] = useState<AiProvider[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [aiImageDataUrl, setAiImageDataUrl] = useState<string | null>(null);

  // 作息时间（periods）编辑状态
  const [periodDraft, setPeriodDraft] = useState<PeriodTime[]>(() =>
    normalizePeriods(config.periods).map((p) => ({ ...p })),
  );
  const [periodDuration, setPeriodDuration] = useState(45);
  const [periodBreak, setPeriodBreak] = useState(10);

  // 网页导入状态
  const [webUrl, setWebUrl] = useState("");
  const [webBusy, setWebBusy] = useState(false);
  const [webWindowOpened, setWebWindowOpened] = useState(false);
  const [webExtractBusy, setWebExtractBusy] = useState(false);
  const [webPaste, setWebPaste] = useState("");
  const [showExtractSnippet, setShowExtractSnippet] = useState(false);

  // 进入「作息时间」时用当前配置刷新草稿
  useEffect(() => {
    if (mode === "periods") {
      setPeriodDraft(normalizePeriods(config.periods).map((p) => ({ ...p })));
    }
  }, [mode, config.periods]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (mode !== "ai-image" || providers.length > 0) return;
    void api
      .listAiProviders()
      .then((list) => {
        setProviders(list);
        const def = list.find((p) => p.isDefault) ?? list[0];
        if (def) setSelectedProviderId(def.id);
      })
      .catch(() => {});
  }, [mode, providers.length]);

  // 在「AI 截图识图」页直接 Ctrl+V 粘贴剪贴板截图
  useEffect(() => {
    if (mode !== "ai-image") return;
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (!item.type.startsWith("image/")) continue;
        const file = item.getAsFile();
        if (!file) continue;
        event.preventDefault();
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            setAiImageDataUrl(reader.result);
            setNotice({ ok: true, text: "已粘贴剪贴板截图，点击「开始识图解析」即可提取课表" });
          }
        };
        reader.readAsDataURL(file);
        return;
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [mode]);

  const todayWeekday = useMemo(() => {
    const d = new Date().getDay();
    return (d === 0 ? 7 : d) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
  }, []);

  const activeSlots = useMemo(
    () => config.slots.filter((s) => isSlotActiveInWeek(s, viewWeek)),
    [config.slots, viewWeek],
  );

  const openAddSlot = (weekday: 1 | 2 | 3 | 4 | 5 | 6 | 7 = 1, startPeriod = 1) => {
    setEditingId(null);
    setSlotName("");
    setSlotCourseId("");
    setSlotWeekday(weekday);
    setSlotStartP(startPeriod);
    setSlotEndP(Math.min(config.periods.length, startPeriod + 1));
    setSlotStartW(1);
    setSlotEndW(config.totalWeeks);
    setSlotWeekType("all");
    setSlotLocation("");
    setSlotTeacher("");
    setNotice(null);
    setMode("edit");
  };

  const openEditSlot = (slot: TimetableSlot) => {
    setEditingId(slot.id);
    setSlotName(slot.courseName);
    setSlotCourseId(slot.courseId ?? "");
    setSlotWeekday(slot.weekday);
    setSlotStartP(slot.startPeriod);
    setSlotEndP(slot.endPeriod);
    setSlotStartW(slot.startWeek);
    setSlotEndW(slot.endWeek);
    setSlotWeekType(slot.weekType);
    setSlotLocation(slot.location);
    setSlotTeacher(slot.teacher);
    setNotice(null);
    setMode("edit");
  };

  const handleSaveSlot = async () => {
    const name = slotName.trim();
    if (!name) {
      setNotice({ ok: false, text: "请填写课程名称" });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      let resolvedCourseId = slotCourseId || null;
      if (!resolvedCourseId && autoCreateCourses) {
        const map = await onEnsureCourses([name]);
        resolvedCourseId = map.get(name) ?? null;
      }
      const nextSlot: TimetableSlot = {
        id: editingId ?? `slot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        courseName: name,
        courseId: resolvedCourseId,
        weekday: slotWeekday,
        startPeriod: slotStartP,
        endPeriod: Math.max(slotStartP, slotEndP),
        startWeek: slotStartW,
        endWeek: Math.max(slotStartW, slotEndW),
        weekType: slotWeekType,
        location: slotLocation.trim(),
        teacher: slotTeacher.trim(),
        color: pickSlotColor(name),
      };
      const nextSlots = editingId
        ? config.slots.map((s) => (s.id === editingId ? nextSlot : s))
        : [...config.slots, nextSlot];
      await onSaveConfig({ ...config, slots: nextSlots });
      setMode("grid");
    } catch (err) {
      setNotice({ ok: false, text: `保存失败：${errorMessage(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSlot = async (id: string) => {
    setBusy(true);
    try {
      await onSaveConfig({
        ...config,
        slots: config.slots.filter((s) => s.id !== id),
      });
      setMode("grid");
    } finally {
      setBusy(false);
    }
  };

  const parseImportContent = (raw: string) => {
    setImportText(raw);
    setNotice(null);
    if (!raw.trim()) {
      setImportPreview([]);
      setImportSemesterStart(undefined);
      return;
    }
    if (raw.includes("BEGIN:VCALENDAR") || raw.includes("BEGIN:VEVENT")) {
      const parsed = parseIcsTimetable(raw, config.periods, config.totalWeeks);
      setImportPreview(parsed.slots);
      setImportSemesterStart(parsed.semesterStart);
      if (parsed.slots.length === 0) {
        setNotice({ ok: false, text: "未在 .ics 日历中识别到有效课程事件" });
      }
      return;
    }
    const parsed = parseWakeUpOrCsvTimetable(raw);
    setImportPreview(parsed);
    setImportSemesterStart(undefined);
    if (parsed.length === 0) {
      setNotice({
        ok: false,
        text: "未识别到课程数据，请检查 CSV/JSON 格式（如：课程名称,星期,开始节次,结束节次,起始周,结束周,单双周,教室,老师）",
      });
    }
  };

  const handleConfirmImport = async () => {
    if (importPreview.length === 0 || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      let courseMap = new Map<string, string>();
      if (autoCreateCourses) {
        const names = Array.from(new Set(importPreview.map((s) => s.courseName)));
        courseMap = await onEnsureCourses(names);
      } else {
        for (const c of courses) courseMap.set(c.name, c.id);
      }
      const linked = importPreview.map((s) => ({
        ...s,
        courseId: courseMap.get(s.courseName) ?? courses.find((c) => c.name === s.courseName)?.id ?? null,
      }));
      let nextSlots: TimetableSlot[];
      let noticeText: string;
      if (replaceExisting) {
        nextSlots = linked;
        noticeText = `已覆盖导入 ${linked.length} 条课程时段`;
      } else {
        const merged = mergeTimetableSlots(config.slots, linked);
        nextSlots = merged.slots;
        noticeText =
          merged.skipped > 0
            ? `已导入 ${merged.added} 条课程时段（已自动跳过 ${merged.skipped} 条重复时段）`
            : `已导入 ${merged.added} 条课程时段`;
      }
      await onSaveConfig({
        ...config,
        semesterStart: importSemesterStart ?? config.semesterStart,
        slots: nextSlots,
      });
      setImportPreview([]);
      setImportText("");
      setMode("grid");
      setNotice({ ok: true, text: noticeText });
    } catch (err) {
      setNotice({ ok: false, text: `导入失败：${errorMessage(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleAiRecognizeImage = async () => {
    if (!aiImageDataUrl || busy) return;
    const providerId = selectedProviderId || providers[0]?.id;
    if (!providerId) {
      setNotice({ ok: false, text: "请先在「AI 助教」中配置一个支持视觉识图的模型" });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const ocr = await api.ocrReaderPage(aiImageDataUrl);
      const ocrText = (ocr.text || "").trim();
      if (!ocrText) {
        setNotice({ ok: false, text: "未能从课表截图中识别到文字，请换一张更清晰的截图" });
        return;
      }
      const prompt = [
        "请从下面的课程表截图 OCR 文字中提取所有课程，严格输出 JSON 数组（不要其它解释），每项字段：",
        'courseName(课程名), weekday(1~7整数，周一=1), startPeriod(开始节次1~12), endPeriod(结束节次1~12), startWeek(起始周默认1), endWeek(结束周默认18), weekType("all"|"odd"|"even"), location(教室), teacher(教师)。',
        "",
        "【截图识别文字】",
        ocrText,
      ].join("\n");
      const content = await api.aiChatCompletion(
        providerId,
        [{ role: "user", content: prompt }],
        0.1,
      );
      const parsed = parseAiTimetableJson(content);
      if (parsed.length === 0) {
        setNotice({ ok: false, text: "AI 未能从截图解析出结构化课程，请换一张更清晰的课表截图或改用 CSV/ICS 导入" });
        return;
      }
      setImportPreview(parsed);
      setMode("import");
      setNotice({ ok: true, text: `AI 已识别 ${parsed.length} 节课程，请核对后点击「确认导入」` });
    } catch (err) {
      setNotice({ ok: false, text: `AI 识图失败：${errorMessage(err)}` });
    } finally {
      setBusy(false);
    }
  };

  // ---------- 作息时间编辑器（periods） ----------
  const updatePeriodDraft = (index: number, field: "start" | "end", value: string) => {
    setPeriodDraft((prev) => prev.map((p, i) => (i === index ? { ...p, [field]: value } : p)));
    setNotice(null);
  };

  const handleAddPeriod = () => {
    setPeriodDraft((prev) => {
      const list = prev.map((p) => ({ ...p }));
      const last = list[list.length - 1];
      const lastStart = last ? hhmmToMinutes(last.start) : Number.NaN;
      const lastEnd = last ? hhmmToMinutes(last.end) : Number.NaN;
      const dur =
        Number.isFinite(lastStart) && Number.isFinite(lastEnd) && lastEnd > lastStart
          ? lastEnd - lastStart
          : Math.max(20, Math.round(periodDuration) || 45);
      const gap = Number.isFinite(periodBreak) && periodBreak >= 0 ? Math.round(periodBreak) : 10;
      const base = Number.isFinite(lastEnd) ? lastEnd : 8 * 60;
      const startMin = Math.min(base + gap, 23 * 60);
      const endMin = Math.min(startMin + dur, 23 * 60 + 59);
      list.push({ index: list.length + 1, start: minutesToHhmm(startMin), end: minutesToHhmm(endMin) });
      return list;
    });
    setNotice(null);
  };

  const handleRemoveLastPeriod = () => {
    if (periodDraft.length <= MIN_PERIODS) {
      setNotice({ ok: false, text: `至少保留 ${MIN_PERIODS} 节课，否则保存时会被重置为默认作息` });
      return;
    }
    setPeriodDraft((prev) => prev.slice(0, -1).map((p, i) => ({ ...p, index: i + 1 })));
    setNotice(null);
  };

  const handleResetPeriods = () => {
    setPeriodDraft(DEFAULT_PERIODS.map((p) => ({ ...p })));
    setNotice({ ok: true, text: "已填入默认作息，点击「保存作息」后生效" });
  };

  const handleAutoFillPeriods = () => {
    const dur = Math.round(Number(periodDuration));
    const gap = Math.round(Number(periodBreak));
    if (!Number.isFinite(dur) || dur < 20 || dur > 180) {
      setNotice({ ok: false, text: "单节时长请填写 20~180 分钟" });
      return;
    }
    if (!Number.isFinite(gap) || gap < 0 || gap > 120) {
      setNotice({ ok: false, text: "课间时长请填写 0~120 分钟" });
      return;
    }
    const firstStart = hhmmToMinutes(periodDraft[0]?.start ?? "");
    const base = Number.isFinite(firstStart) ? firstStart : 8 * 60;
    setPeriodDraft((prev) =>
      prev.map((p, i) => {
        const s = base + i * (dur + gap);
        return {
          ...p,
          index: i + 1,
          start: minutesToHhmm(Math.min(s, 23 * 60)),
          end: minutesToHhmm(Math.min(s + dur, 23 * 60 + 59)),
        };
      }),
    );
    setNotice({ ok: true, text: `已按每节 ${dur} 分钟 + 课间 ${gap} 分钟顺延全部节次，点击「保存作息」后生效` });
  };

  const handleApplyPeriodPreset = (presetId: PeriodPresetId) => {
    const preset = PERIOD_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setPeriodDraft(applyPeriodPreset(presetId));
    setNotice({
      ok: true,
      text: `已套用「${preset.label}」作息时间（${preset.periods.length} 节），可继续微调后点击「保存作息」`,
    });
  };

  const handleSavePeriods = async () => {
    if (busy) return;
    const badIndex = periodDraft.findIndex(
      (p) => normalizeHhmm(p.start) === null || normalizeHhmm(p.end) === null,
    );
    if (badIndex >= 0) {
      setNotice({ ok: false, text: `第 ${badIndex + 1} 节的上下课时间格式不正确，请填 HH:MM` });
      return;
    }
    const cleaned = normalizePeriods(periodDraft);
    if (cleaned.length < MIN_PERIODS) {
      setNotice({ ok: false, text: `至少需要 ${MIN_PERIODS} 节课的作息时间` });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await onSaveConfig({ ...config, periods: cleaned });
      setPeriodDraft(cleaned.map((p) => ({ ...p })));
      setMode("grid");
      setNotice({ ok: true, text: `已保存 ${cleaned.length} 节作息时间，周课表时间轴与今日课表已同步` });
    } catch (err) {
      setNotice({ ok: false, text: `保存作息失败：${errorMessage(err)}` });
    } finally {
      setBusy(false);
    }
  };

  // ---------- 网页直连导入（web-import） ----------
  const parseWebTimetable = (
    raw: string,
  ): { slots: TimetableSlot[]; semesterStart?: string; message?: string } => {
    const text = raw.trim();
    if (!text) return { slots: [], message: "内容为空，请检查链接或粘贴的网页内容" };
    if (text.includes("BEGIN:VCALENDAR") || text.includes("BEGIN:VEVENT")) {
      const parsed = parseIcsTimetable(text, config.periods, config.totalWeeks);
      return {
        slots: parsed.slots,
        semesterStart: parsed.semesterStart,
        message: parsed.slots.length > 0 ? undefined : "未在 .ics 日历中识别到有效课程事件",
      };
    }
    const looksHtml = /<\s*(?:!doctype|html|head|body|table|tr|td|th|div|span|script|meta|p|ul|li)\b/i.test(
      text,
    );
    if (!looksHtml && (text.startsWith("{") || text.startsWith("["))) {
      const slots = parseAiTimetableJson(text, 12, config.totalWeeks);
      return { slots, message: slots.length > 0 ? undefined : "未在 JSON 数据中识别到课程字段" };
    }
    if (!looksHtml) {
      try {
        const csvSlots = parseWakeUpOrCsvTimetable(text);
        if (csvSlots.length > 0) return { slots: csvSlots };
      } catch {
        // 不是 CSV/JSON，继续走 HTML/文本解析
      }
    }
    const res = parseHtmlTimetable(text, config.periods, config.totalWeeks);
    return {
      slots: res.slots,
      semesterStart: res.semesterStart,
      message:
        res.slots.length > 0
          ? undefined
          : res.message ?? "未能从网页中解析出课程，可尝试「浏览器打开登录并提取」或「AI 截图识图导入」",
    };
  };

  const handleWebFetch = async () => {
    if (webBusy || busy) return;
    const url = webUrl.trim();
    if (!url) {
      setNotice({ ok: false, text: "请输入课表链接（以 http:// 或 https:// 开头）" });
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      setNotice({ ok: false, text: "仅支持 http:// 或 https:// 链接" });
      return;
    }
    setWebBusy(true);
    setNotice(null);
    try {
      const raw = await api.fetchTimetableUrl(url);
      const parsed = parseWebTimetable(raw);
      if (parsed.slots.length === 0) {
        setNotice({
          ok: false,
          text:
            parsed.message ??
            "未能从该链接解析出课程；若教务系统需要登录，请改用「浏览器打开登录并提取」或「AI 截图识图导入」",
        });
        return;
      }
      setImportPreview(parsed.slots);
      setImportSemesterStart(parsed.semesterStart);
      setMode("import");
      setNotice({ ok: true, text: `已从网页解析 ${parsed.slots.length} 条课程时段，请核对后点击「确认导入」` });
    } catch (err) {
      setNotice({
        ok: false,
        text: `抓取失败：${errorMessage(err)}。若该教务系统需要登录，请改用「浏览器打开登录并提取」`,
      });
    } finally {
      setWebBusy(false);
    }
  };

  const handleOpenBuiltInWeb = async () => {
    const url = webUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      setNotice({ ok: false, text: "请先填写以 http:// 或 https:// 开头的教务 / 课表链接" });
      return;
    }
    setNotice(null);
    try {
      await api.openTimetableWebWindow(url);
      setWebWindowOpened(true);
      setNotice({
        ok: true,
        text: "已在内置浏览器打开教务网页：请在弹出窗口完成登录并打开课表页，再回到这里点「② 读取当前页课表」",
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: `打开内置浏览器失败：${errorMessage(err)}。你也可以直接截屏后切到「AI 识图」按 Ctrl+V 粘贴导入`,
      });
    }
  };

  const handleExtractBuiltInWeb = async () => {
    if (webExtractBusy || busy) return;
    setWebExtractBusy(true);
    setNotice(null);
    try {
      const raw = await api.extractTimetableFromWebWindow();
      const parsed = parseWebTimetable(raw);
      if (parsed.slots.length === 0) {
        setNotice({
          ok: false,
          text:
            parsed.message ??
            "未能从已打开的网页中识别到课表：请确认内置浏览器里已经登录并停留在课表页，或直接截图按 Ctrl+V 识图",
        });
        return;
      }
      setImportPreview(parsed.slots);
      setImportSemesterStart(parsed.semesterStart);
      setMode("import");
      setNotice({
        ok: true,
        text: `已直接从教务网页读取 ${parsed.slots.length} 条课程时段，请核对后点击「确认导入」`,
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: `${errorMessage(err)}`,
      });
    } finally {
      setWebExtractBusy(false);
    }
  };

  const handleWebOpen = async () => {
    const url = webUrl.trim();
    if (!/^https?:\/\//i.test(url)) {
      setNotice({ ok: false, text: "请先填写以 http:// 或 https:// 开头的课表链接" });
      return;
    }
    try {
      await api.openExternalUrl(url);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
    setShowExtractSnippet(true);
    setNotice({
      ok: true,
      text: "已在系统浏览器打开：登录进入课表页后，用下面的「复制提取书签脚本」或直接复制网页源码，粘贴到下方文本框再点「解析粘贴内容」",
    });
  };

  const handleCopyExtractSnippet = async () => {
    try {
      await navigator.clipboard.writeText(PAGE_EXTRACT_SNIPPET);
      setNotice({
        ok: true,
        text: "已复制提取脚本：在已登录的课表页按 F12 打开控制台粘贴回车，再把复制到的内容粘到下方文本框",
      });
    } catch {
      setShowExtractSnippet(true);
      setNotice({ ok: false, text: "剪贴板不可用，已展开脚本全文，请手动复制" });
    }
  };

  const handleParseWebPaste = () => {
    const raw = webPaste.trim();
    if (!raw) {
      setNotice({ ok: false, text: "请先粘贴网页全文/源码，或从课表页复制的内容" });
      return;
    }
    const parsed = parseWebTimetable(raw);
    if (parsed.slots.length === 0) {
      setNotice({
        ok: false,
        text: parsed.message ?? "未能从粘贴内容中解析出课程，可改用「AI 截图识图导入」",
      });
      return;
    }
    setImportPreview(parsed.slots);
    setImportSemesterStart(parsed.semesterStart);
    setMode("import");
    setNotice({ ok: true, text: `已从粘贴内容解析 ${parsed.slots.length} 条课程时段，请核对后点击「确认导入」` });
  };

  const handleExportIcs = async () => {
    if (config.slots.length === 0) {
      setNotice({ ok: false, text: "当前课表为空，无需导出" });
      return;
    }
    try {
      const ics = exportTimetableToIcs(config);
      const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
      const res = await saveExportBlob(blob, "noteforge-timetable.ics");
      if (!res.cancelled) {
        setNotice({ ok: true, text: "已导出标准 .ics 日历文件，可导入手机/系统日历" });
      }
    } catch (err) {
      setNotice({ ok: false, text: `导出失败：${errorMessage(err)}` });
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="学期与周课表"
      data-testid="timetable-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/45 p-2 backdrop-blur-sm sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-ink-900/15 bg-paper-50 shadow-lift">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/10 bg-paper-100/90 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-ocean-500/15 text-ocean-700">
              <CalendarIcon className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold text-ink-900">学期课表中枢</h2>
              <p className="text-meta text-ink-400">
                共 {config.slots.length} 个时段 · 当前第 {currentWeek} 周 · 点击课块直达课程与教材
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="timetable-add-btn"
              onClick={() => openAddSlot(1, 1)}
              className="btn-primary !px-3 !py-1.5 text-xs"
            >
              <PlusIcon className="h-3.5 w-3.5" />
              添加课程
            </button>
            <button
              type="button"
              data-testid="timetable-import-btn"
              onClick={() => {
                setNotice(null);
                setMode("import");
              }}
              className="rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
            >
              导入课表
            </button>
            <button
              type="button"
              data-testid="timetable-periods-btn"
              onClick={() => {
                setNotice(null);
                setMode("periods");
              }}
              className="rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
            >
              作息时间
            </button>
            <button
              type="button"
              data-testid="timetable-export-btn"
              onClick={() => void handleExportIcs()}
              className="rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-600 hover:bg-ink-900/[0.04]"
            >
              导出
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭课表"
              className="btn-ghost !px-2 !py-1.5 text-xs"
            >
              <XIcon className="h-4 w-4" />
            </button>
          </div>
        </header>

        {notice && (
          <div
            className={`mx-4 mt-2.5 rounded-xl border px-3 py-2 text-xs ${
              notice.ok
                ? "border-emerald-600/25 bg-emerald-600/10 text-emerald-800"
                : "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-700"
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
          {mode === "grid" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setViewWeek((w) => Math.max(1, w - 1))}
                    className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                  >
                    ‹ 上一周
                  </button>
                  <span className="rounded-lg bg-ink-900 px-3 py-1 font-mono text-xs font-bold text-paper-50">
                    第 {viewWeek} 周{viewWeek === currentWeek ? "（本周）" : ""}
                  </span>
                  <button
                    type="button"
                    onClick={() => setViewWeek((w) => Math.min(config.totalWeeks, w + 1))}
                    className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                  >
                    下一周 ›
                  </button>
                  {viewWeek !== currentWeek && (
                    <button
                      type="button"
                      onClick={() => setViewWeek(currentWeek)}
                      className="text-meta font-semibold text-ocean-700 hover:underline"
                    >
                      回到本周
                    </button>
                  )}
                </div>

                <label className="flex items-center gap-1.5 text-meta text-ink-500">
                  <span>第 1 周周一</span>
                  <input
                    type="date"
                    value={config.semesterStart}
                    onChange={(e) => {
                      if (e.target.value) {
                        void onSaveConfig({ ...config, semesterStart: e.target.value });
                      }
                    }}
                    className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta text-ink-800"
                  />
                </label>
              </div>

              <div className="overflow-x-auto rounded-xl border border-ink-900/10 bg-paper-50">
                <div className="min-w-[720px]">
                  <div className="grid grid-cols-[64px_repeat(7,minmax(0,1fr))] border-b border-ink-900/10 bg-paper-100/80 text-center text-meta font-bold text-ink-700">
                    <div className="py-2">节次</div>
                    {WEEKDAY_LABELS.map((label, idx) => {
                      const dayNum = idx + 1;
                      const isToday = viewWeek === currentWeek && dayNum === todayWeekday;
                      return (
                        <div
                          key={label}
                          className={`border-l border-ink-900/10 py-2 ${
                            isToday ? "bg-ocean-500/15 text-ocean-800" : ""
                          }`}
                        >
                          {label}
                          {isToday ? " · 今日" : ""}
                        </div>
                      );
                    })}
                  </div>

                  <div className="relative grid grid-cols-[64px_repeat(7,minmax(0,1fr))]">
                    {/* Time column */}
                    <div className="divide-y divide-ink-900/[0.06]">
                      {config.periods.map((p) => (
                        <div
                          key={p.index}
                          className="flex h-12 flex-col items-center justify-center text-center"
                        >
                          <span className="font-mono text-xs font-bold text-ink-700">{p.index}</span>
                          <span className="text-[10px] text-ink-400">{p.start}</span>
                        </div>
                      ))}
                    </div>

                    {/* 7 day columns */}
                    {WEEKDAY_LABELS.map((_, idx) => {
                      const dayNum = (idx + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
                      const daySlots = activeSlots.filter((s) => s.weekday === dayNum);
                      return (
                        <div
                          key={dayNum}
                          className="relative border-l border-ink-900/10"
                        >
                          {config.periods.map((p) => (
                            <button
                              key={p.index}
                              type="button"
                              aria-label={`在${WEEKDAY_LABELS[idx]}第${p.index}节添加课程`}
                              onClick={() => openAddSlot(dayNum, p.index)}
                              className="block h-12 w-full border-b border-ink-900/[0.06] text-left transition hover:bg-ocean-500/[0.06]"
                            />
                          ))}
                          {layoutOverlappingSlots(daySlots).map(({ slot, col, totalCols }) => {
                            const topPx = (slot.startPeriod - 1) * 48 + 2;
                            const heightPx = (slot.endPeriod - slot.startPeriod + 1) * 48 - 4;
                            const widthPct = 100 / totalCols;
                            const leftStyle =
                              totalCols === 1
                                ? { left: "4px", right: "4px" }
                                : {
                                    left: `calc(${col * widthPct}% + 2px)`,
                                    width: `calc(${widthPct}% - 4px)`,
                                  };
                            return (
                              <div
                                key={slot.id}
                                data-testid={`timetable-slot-${slot.id}`}
                                style={{
                                  top: `${topPx}px`,
                                  height: `${heightPx}px`,
                                  ...leftStyle,
                                  backgroundColor: `${slot.color}1a`,
                                  borderColor: `${slot.color}55`,
                                }}
                                className="absolute z-10 flex flex-col justify-between overflow-hidden rounded-lg border p-1.5 text-left shadow-sm"
                              >
                                <button
                                  type="button"
                                  onClick={() => openEditSlot(slot)}
                                  className="min-h-0 flex-1 text-left"
                                >
                                  <p
                                    style={{ color: slot.color }}
                                    className="line-clamp-2 text-[11px] font-bold leading-tight"
                                  >
                                    {slot.courseName}
                                  </p>
                                  {slot.location && (
                                    <p className="mt-0.5 truncate text-[10px] text-ink-600">
                                      @{slot.location}
                                    </p>
                                  )}
                                  <p className="truncate text-[10px] text-ink-400">
                                    {slot.startWeek}-{slot.endWeek}周
                                    {slot.weekType === "odd"
                                      ? "·单"
                                      : slot.weekType === "even"
                                        ? "·双"
                                        : ""}
                                  </p>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onJumpToCourse(slot.courseId, slot.courseName);
                                  }}
                                  className="mt-0.5 self-start rounded bg-paper-50/90 px-1.5 py-0.5 text-[10px] font-semibold text-ocean-700 hover:bg-paper-50"
                                >
                                  进课程 ↗
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {mode === "edit" && (
            <div className="mx-auto max-w-lg space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50 p-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-ink-900">
                  {editingId ? "编辑课程时段" : "添加课程时段"}
                </h3>
                <button
                  type="button"
                  onClick={() => setMode("grid")}
                  className="text-xs font-semibold text-ink-500 hover:text-ink-800"
                >
                  返回课表
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">课程名称</span>
                  <input
                    value={slotName}
                    onChange={(e) => setSlotName(e.target.value)}
                    placeholder="例如：高等数学"
                    className="field w-full text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">关联已有课程（可选）</span>
                  <select
                    value={slotCourseId}
                    onChange={(e) => {
                      setSlotCourseId(e.target.value);
                      const found = courses.find((c) => c.id === e.target.value);
                      if (found && !slotName.trim()) setSlotName(found.name);
                    }}
                    className="field w-full text-xs"
                  >
                    <option value="">自动匹配 / 新建同名课程</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">星期</span>
                  <select
                    value={slotWeekday}
                    onChange={(e) => setSlotWeekday(Number(e.target.value) as 1 | 2 | 3 | 4 | 5 | 6 | 7)}
                    className="field w-full text-xs"
                  >
                    {WEEKDAY_LABELS.map((l, i) => (
                      <option key={l} value={i + 1}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">开始节次</span>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={slotStartP}
                    onChange={(e) => setSlotStartP(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
                    className="field w-full text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">结束节次</span>
                  <input
                    type="number"
                    min={slotStartP}
                    max={12}
                    value={slotEndP}
                    onChange={(e) => setSlotEndP(Math.max(slotStartP, Math.min(12, Number(e.target.value) || slotStartP)))}
                    className="field w-full text-xs"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">起始周</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={slotStartW}
                    onChange={(e) => setSlotStartW(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                    className="field w-full text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">结束周</span>
                  <input
                    type="number"
                    min={slotStartW}
                    max={30}
                    value={slotEndW}
                    onChange={(e) => setSlotEndW(Math.max(slotStartW, Math.min(30, Number(e.target.value) || slotStartW)))}
                    className="field w-full text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">单双周</span>
                  <select
                    value={slotWeekType}
                    onChange={(e) => setSlotWeekType(e.target.value as WeekType)}
                    className="field w-full text-xs"
                  >
                    <option value="all">每周</option>
                    <option value="odd">仅单周</option>
                    <option value="even">仅双周</option>
                  </select>
                </label>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">教室 / 地点</span>
                  <input
                    value={slotLocation}
                    onChange={(e) => setSlotLocation(e.target.value)}
                    placeholder="例如：教一-203"
                    className="field w-full text-xs"
                  />
                </label>
                <label className="block text-xs">
                  <span className="mb-1 block text-meta font-semibold text-ink-500">任课教师</span>
                  <input
                    value={slotTeacher}
                    onChange={(e) => setSlotTeacher(e.target.value)}
                    placeholder="可选"
                    className="field w-full text-xs"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                {editingId ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteSlot(editingId)}
                    className="inline-flex items-center gap-1 rounded-xl border border-vermilion-500/35 px-3 py-1.5 text-xs font-semibold text-vermilion-700 hover:bg-vermilion-500/10"
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                    删除时段
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setMode("grid")}
                    className="btn-ghost !px-3 !py-1.5 text-xs"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveSlot()}
                    className="btn-primary !px-3.5 !py-1.5 text-xs"
                  >
                    {busy ? "保存中…" : "保存"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {mode === "periods" && (
            <div
              data-testid="timetable-periods-panel"
              className="space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-ink-900">作息时间表</h3>
                  <p className="text-meta text-ink-400">
                    自定义每节课的上下课时间，保存后立即作用于周课表左侧时间轴与今日课表计算（至少保留{" "}
                    {MIN_PERIODS} 节）
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMode("grid")}
                    className="btn-ghost !px-3 !py-1.5 text-xs"
                  >
                    返回课表
                  </button>
                  <button
                    type="button"
                    data-testid="timetable-periods-save"
                    disabled={busy}
                    onClick={() => void handleSavePeriods()}
                    className="btn-primary !px-3.5 !py-1.5 text-xs"
                  >
                    {busy ? "保存中…" : "保存作息"}
                  </button>
                </div>
              </div>

              <div
                data-testid="timetable-period-presets"
                className="rounded-xl border border-ocean-500/25 bg-ocean-500/[0.06] p-2.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <p className="text-meta font-semibold text-ocean-800">高校通用作息一键套用</p>
                  <p className="text-meta text-ink-400">点击立即填入全部 12 节，可继续微调后保存</p>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {PERIOD_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`timetable-period-preset-${preset.id}`}
                      title={preset.description}
                      onClick={() => handleApplyPeriodPreset(preset.id)}
                      className="rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:border-ocean-500/40 hover:bg-ocean-500/10 hover:text-ocean-800"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-2 rounded-xl border border-ink-900/10 bg-paper-100/60 p-2.5">
                <button
                  type="button"
                  data-testid="timetable-period-add"
                  onClick={handleAddPeriod}
                  className="inline-flex items-center gap-1 rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  增加一节
                </button>
                <button
                  type="button"
                  data-testid="timetable-period-remove"
                  onClick={handleRemoveLastPeriod}
                  className="inline-flex items-center gap-1 rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  删除末节
                </button>
                <button
                  type="button"
                  data-testid="timetable-period-reset"
                  onClick={handleResetPeriods}
                  className="rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-600 hover:bg-ink-900/[0.04]"
                >
                  恢复默认作息
                </button>
                <span className="mx-1 h-7 w-px bg-ink-900/10" />
                <label className="flex flex-col gap-1 text-meta text-ink-500">
                  单节时长（分钟）
                  <input
                    type="number"
                    min={20}
                    max={180}
                    value={periodDuration}
                    onChange={(e) => setPeriodDuration(Number(e.target.value))}
                    className="field w-24 text-xs"
                  />
                </label>
                <label className="flex flex-col gap-1 text-meta text-ink-500">
                  课间时长（分钟）
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={periodBreak}
                    onChange={(e) => setPeriodBreak(Number(e.target.value))}
                    className="field w-24 text-xs"
                  />
                </label>
                <button
                  type="button"
                  data-testid="timetable-period-autofill"
                  onClick={handleAutoFillPeriods}
                  className="rounded-xl border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1.5 text-xs font-semibold text-ocean-800 hover:bg-ocean-500/20"
                >
                  一键顺延
                </button>
              </div>

              <div className="max-h-[46vh] overflow-y-auto rounded-xl border border-ink-900/10">
                {periodDraft.map((p, i) => {
                  const startMin = hhmmToMinutes(p.start);
                  const endMin = hhmmToMinutes(p.end);
                  const valid = Number.isFinite(startMin) && Number.isFinite(endMin);
                  const span = valid ? endMin - startMin : Number.NaN;
                  return (
                    <div
                      key={i}
                      data-testid={`timetable-period-row-${i + 1}`}
                      className="flex flex-wrap items-center gap-3 border-b border-ink-900/[0.06] px-3 py-2 last:border-0"
                    >
                      <span className="w-16 shrink-0 font-mono text-xs font-bold text-ink-800">
                        第 {i + 1} 节
                      </span>
                      <label className="flex items-center gap-1.5 text-meta text-ink-500">
                        开始
                        <input
                          type="time"
                          value={normalizeHhmm(p.start) ?? ""}
                          onChange={(e) => updatePeriodDraft(i, "start", e.target.value)}
                          className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 font-mono text-xs text-ink-800"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-meta text-ink-500">
                        结束
                        <input
                          type="time"
                          value={normalizeHhmm(p.end) ?? ""}
                          onChange={(e) => updatePeriodDraft(i, "end", e.target.value)}
                          className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 font-mono text-xs text-ink-800"
                        />
                      </label>
                      <span
                        className={`ml-auto font-mono text-meta ${
                          valid && span > 0 ? "text-ink-500" : "text-vermilion-600"
                        }`}
                      >
                        {valid ? (span > 0 ? `${span} 分钟` : "结束时间需晚于开始时间") : "时间无效"}
                      </span>
                    </div>
                  );
                })}
              </div>

              <p className="text-meta text-ink-400">
                提示：这里只调整上下课时间，不会改动已录入课程的周次/节次；保存时会自动校验格式、重排节次序号并消除时间重叠。
              </p>
            </div>
          )}

          {(mode === "import" || mode === "web-import" || mode === "ai-image") && (
            <div
              data-testid="timetable-import-tabs"
              className="mb-3 flex flex-wrap items-center gap-1.5 rounded-2xl border border-ink-900/10 bg-paper-100/60 p-1.5"
            >
              {(
                [
                  { id: "web-import", testId: "timetable-import-tab-web", label: "网页导入" },
                  { id: "import", testId: "timetable-import-tab-file", label: "文件 · 文本" },
                  { id: "ai-image", testId: "timetable-import-tab-ai", label: "AI 识图" },
                ] as const
              ).map((tab) => {
                const active = mode === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-testid={tab.testId}
                    aria-pressed={active}
                    onClick={() => {
                      setNotice(null);
                      setMode(tab.id);
                    }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "bg-ink-900 text-paper-50 shadow-sm"
                        : "text-ink-600 hover:bg-ink-900/[0.06]"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}

          {mode === "web-import" && (
            <div
              data-testid="timetable-web-import-panel"
              className="space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-ink-900">打开网页登录并直接读取课表</h3>
                  <p className="text-meta text-ink-400">
                    在 NoteForge 内置浏览器里登录教务系统并打开课表页，软件直接读取页面表格——全程无需按 F12、无需复制源码
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMode("grid")}
                  className="btn-ghost !px-3 !py-1.5 text-xs"
                >
                  返回课表
                </button>
              </div>

              <div className="space-y-2 rounded-xl border border-ocean-500/25 bg-ocean-500/[0.04] p-3">
                <label className="text-meta font-semibold text-ink-700" htmlFor="timetable-web-url">
                  教务系统 / 课表网址（支持强智、正方、青果、树维与统一身份认证）
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="timetable-web-url"
                    type="url"
                    data-testid="timetable-web-url"
                    value={webUrl}
                    onChange={(e) => {
                      setWebUrl(e.target.value);
                      setNotice(null);
                    }}
                    placeholder="https://jw.example.edu.cn/xskb/xskb_list.do"
                    className="field min-w-0 flex-1 text-xs"
                  />
                  <button
                    type="button"
                    data-testid="timetable-web-builtin-open"
                    onClick={() => void handleOpenBuiltInWeb()}
                    className="rounded-xl border border-ink-900/15 bg-paper-50 px-3 py-1.5 text-xs font-semibold text-ink-800 hover:bg-ink-900/[0.05]"
                  >
                    ① 打开网页登录
                  </button>
                  <button
                    type="button"
                    data-testid="timetable-web-builtin-extract"
                    disabled={webExtractBusy}
                    onClick={() => void handleExtractBuiltInWeb()}
                    className="btn-primary !px-3 !py-1.5 text-xs"
                  >
                    {webExtractBusy ? "读取中…" : "② 读取当前页课表"}
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <p className="text-meta text-ink-500">
                    {webWindowOpened
                      ? "内置浏览器已打开：登录并切换到课表页后，直接点击「② 读取当前页课表」即可。"
                      : "两步完成：① 点「打开网页登录」进入教务系统 → ② 看到课表后回到这里点「读取当前页课表」。"}
                  </p>
                  <button
                    type="button"
                    data-testid="timetable-web-ai-fallback"
                    onClick={() => {
                      setNotice(null);
                      setMode("ai-image");
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1 text-xs font-semibold text-ocean-800 hover:bg-ocean-500/20"
                  >
                    <SparkleIcon className="h-3.5 w-3.5" />
                    或者直接截图 Ctrl+V 识图
                  </button>
                </div>
              </div>

              <details className="rounded-xl border border-dashed border-ink-900/20 bg-paper-100/50 p-3">
                <summary className="cursor-pointer select-none text-xs font-semibold text-ink-600">
                  进阶选项：直接抓取公开链接（仅 .ics 订阅 / 免登录页）、F12 提取脚本与手动粘贴
                </summary>
                <div className="mt-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      data-testid="timetable-web-fetch"
                      disabled={webBusy}
                      onClick={() => void handleWebFetch()}
                      className="rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                    >
                      {webBusy ? "抓取中…" : "直接抓取公开链接（.ics / 免登录）"}
                    </button>
                    <button
                      type="button"
                      data-testid="timetable-web-open"
                      onClick={() => void handleWebOpen()}
                      className="rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                    >
                      在系统浏览器打开
                    </button>
                    <button
                      type="button"
                      data-testid="timetable-web-copy-script"
                      onClick={() => void handleCopyExtractSnippet()}
                      className="rounded-xl border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                    >
                      复制 F12 提取脚本
                    </button>
                  </div>
                  <p className="text-meta text-ink-400">
                    仅适用于无需登录的 .ics 日历订阅地址，或在外部浏览器登录后手动复制课表文字/源码粘贴到这里。
                  </p>
                  {showExtractSnippet && (
                    <textarea
                      readOnly
                      rows={3}
                      value={PAGE_EXTRACT_SNIPPET}
                      className="w-full rounded-xl border border-ink-900/15 bg-paper-50 p-2 font-mono text-[11px] text-ink-600"
                    />
                  )}
                  <textarea
                    rows={5}
                    data-testid="timetable-web-paste"
                    value={webPaste}
                    onChange={(e) => {
                      setWebPaste(e.target.value);
                      setNotice(null);
                    }}
                    placeholder="在此粘贴从课表页复制的文字、HTML 源码，或「高等数学 1-16周(单) 教一-203 张老师」"
                    className="w-full rounded-xl border border-ink-900/15 bg-paper-50 p-2.5 font-mono text-xs text-ink-800"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      data-testid="timetable-web-parse"
                      onClick={handleParseWebPaste}
                      className="btn-primary !px-4 !py-1.5 text-xs"
                    >
                      解析粘贴内容
                    </button>
                  </div>
                </div>
              </details>
            </div>
          )}

          {mode === "import" && (
            <div
              data-testid="timetable-import-panel"
              className="space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-ink-900">
                    导入 `.ics` / WakeUp / CSV / JSON 课表
                  </h3>
                  <p className="text-meta text-ink-400">
                    支持标准 iCalendar（`.ics`）、WakeUp 导出格式及 CSV（课程名称,星期,开始节次,结束节次,起始周,结束周,单双周,教室,老师）
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={importFileRef}
                    type="file"
                    accept=".ics,.csv,.tsv,.txt,.json"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void f.text().then(parseImportContent);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => importFileRef.current?.click()}
                    className="btn-primary !px-3 !py-1.5 text-xs"
                  >
                    选择课表文件
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("grid")}
                    className="btn-ghost !px-3 !py-1.5 text-xs"
                  >
                    返回课表
                  </button>
                </div>
              </div>

              <textarea
                rows={4}
                value={importText}
                onChange={(e) => parseImportContent(e.target.value)}
                placeholder="也可以直接粘贴 .ics / CSV / JSON 内容到这里，例如：&#10;高等数学,1,1,2,1,16,all,教一-203,张老师"
                className="w-full rounded-xl border border-ink-900/15 bg-paper-50 p-2.5 font-mono text-xs text-ink-800"
              />

              <div className="flex flex-wrap items-center gap-4 text-xs text-ink-700">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={autoCreateCourses}
                    onChange={(e) => setAutoCreateCourses(e.target.checked)}
                    className="accent-ink-900"
                  />
                  自动为未关联的课程建立 NoteForge 课程空间
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={replaceExisting}
                    onChange={(e) => setReplaceExisting(e.target.checked)}
                    className="accent-ink-900"
                  />
                  覆盖现有课表（不勾选则追加）
                </label>
              </div>

              {importPreview.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-ink-700">
                    解析预览（共 {importPreview.length} 条）
                    {importSemesterStart ? ` · 推算开学周一：${importSemesterStart}` : ""}
                  </p>
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-ink-900/10 bg-paper-100/60 p-2 text-xs">
                    {importPreview.map((s) => (
                      <div
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/[0.06] py-1.5 last:border-0"
                      >
                        <span className="font-semibold text-ink-900">{s.courseName}</span>
                        <span className="font-mono text-meta text-ink-500">
                          {WEEKDAY_LABELS[s.weekday - 1]} 第{s.startPeriod}-{s.endPeriod}节 · {s.startWeek}-{s.endWeek}周
                          {s.weekType === "odd" ? "(单)" : s.weekType === "even" ? "(双)" : ""}
                          {s.location ? ` · @${s.location}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleConfirmImport()}
                      className="btn-primary !px-4 !py-2 text-xs"
                    >
                      {busy ? "导入中…" : `确认导入 ${importPreview.length} 条`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === "ai-image" && (
            <div
              data-testid="timetable-ai-image-panel"
              className="mx-auto max-w-xl space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50 p-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-bold text-ink-900">AI 课表截图识图导入</h3>
                  <p className="text-meta text-ink-400">
                    在教务系统截个图，直接按 Ctrl+V 粘贴到这里（或选择图片），自动提取课程并进入预览核对
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMode("grid")}
                  className="btn-ghost !px-3 !py-1.5 text-xs"
                >
                  返回课表
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedProviderId}
                  onChange={(e) => setSelectedProviderId(e.target.value)}
                  className="field flex-1 text-xs"
                >
                  {providers.length === 0 ? (
                    <option value="">尚未配置 AI 模型（请先在「AI 助教」配置）</option>
                  ) : (
                    providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.model})
                      </option>
                    ))
                  )}
                </select>
                <input
                  ref={aiImageRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      if (typeof reader.result === "string") setAiImageDataUrl(reader.result);
                    };
                    reader.readAsDataURL(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => aiImageRef.current?.click()}
                  className="rounded-xl border border-ink-900/15 bg-paper-50 px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-900/[0.04]"
                >
                  选择课表截图
                </button>
              </div>

              {aiImageDataUrl && (
                <div className="space-y-2">
                  <img
                    src={aiImageDataUrl}
                    alt="课表截图预览"
                    className="max-h-64 w-full rounded-xl border border-ink-900/10 bg-paper-100 object-contain"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy || providers.length === 0}
                      onClick={() => void handleAiRecognizeImage()}
                      className="btn-primary inline-flex items-center gap-1.5 !px-4 !py-2 text-xs"
                    >
                      {busy && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
                      {busy ? "AI 识别中…" : "开始识图解析"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
