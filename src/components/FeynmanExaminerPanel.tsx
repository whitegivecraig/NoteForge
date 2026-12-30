/**
 * v2.0 Batch 2 · AI 费曼考官面板
 *
 * 双轨抽取：
 * 1) 自带 AI / 本机 Ollama：复用 AiPanel 同款 `ai_chat_completion_stream` SSE 流式通道 + Markdown/KaTeX 渲染；
 * 2) 0 API 费免费网页 AI：零风控剪贴板通道 —— 只复制 Prompt、打开官方页面（遵循 openExternal），
 *    由用户手动粘贴回填，绝不自动填表、代理或注入脚本。
 *
 * 考后闭环：解析评分与漏洞清单 → 勾选补漏卡 → 批量生成补漏闪卡（进入 FSRS）/ 存为复盘笔记，
 * 并写入 noteforge:feynman-history:v1 历史记录，回流课程知识地图更新掌握度。
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  type AiProvider,
  type AiStreamEvent,
  type Course,
  type DocumentItem,
  type Flashcard,
  type Note,
} from "../lib/api";
import { errorDetail } from "../lib/format";
import { loadWebBookmarks, type WebSiteBookmark } from "../lib/webHub";
import {
  FEYNMAN_HISTORY_VISIBLE,
  FEYNMAN_MODE_META,
  FEYNMAN_MODES,
  appendFeynmanHistory,
  buildFeynmanReviewNote,
  buildFeynmanSystemPrompt,
  buildFeynmanTopicContext,
  buildFreeWebFeynmanPrompt,
  isFeynmanMode,
  loadFeynmanHistory,
  parseFeynmanGapsFromReply,
  pickCourseWeakTopics,
  type FeynmanGap,
  type FeynmanMode,
  type FeynmanSessionSummary,
} from "../lib/feynman";
import type { FeynmanSeed } from "../lib/knowledgeMap";
import {
  ArrowUpRightIcon,
  CheckIcon,
  LoaderIcon,
  PenLineIcon,
  SparkleIcon,
} from "./Icons";
import { MarkdownBody } from "./NotePanel";

export interface FeynmanExaminerPanelProps {
  courses: Course[];
  selectedCourseId: string | null;
  notes?: Note[];
  flashcards?: Flashcard[];
  documents?: DocumentItem[];
  seed?: FeynmanSeed | null;
  providers: AiProvider[];
  activeProviderId: string;
  onSelectProvider: (id: string) => void;
  onTestConnection?: () => void;
  testingConnection?: boolean;
  testResult?: { ok: boolean; message: string } | null;
  onOpenProviderForm: () => void;
  onSaveAsNote?: (courseId: string, title: string, contentMd: string) => Promise<boolean>;
  onSaveAsFlashcard?: (
    courseId: string,
    frontMd: string,
    backMd: string,
    options?: { noteId?: string | null },
  ) => Promise<boolean>;
  onOpenWebUrl?: (url: string, title: string, openExternal?: boolean) => void;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

interface FeynmanChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

const START_REQUEST_TEXT = "请开始本次抽查的第一轮。";
const SUMMARY_REQUEST_TEXT =
  "请现在总结本次抽查：按约定格式给出「评分：X/100」，并输出漏洞清单 JSON（每项含 concept / weakness / frontMd / backMd），不要再出题。";

const PREFERRED_WEB_AI_IDS = [
  "builtin-ai-deepseek",
  "builtin-ai-kimi",
  "builtin-ai-doubao",
  "builtin-ai-gemini",
];

let messageSeq = 0;
function nextMessageId(): string {
  messageSeq += 1;
  return `feynman-msg-${Date.now()}-${messageSeq}`;
}

let sessionSeq = 0;
function makeSessionId(): string {
  sessionSeq += 1;
  return `feynman-${Date.now()}-${sessionSeq}`;
}

async function copyPromptToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // WebView 剪贴板权限缺失时回退 execCommand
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

/** 与 ArticleReaderPanel 同款零风控打开方式：openExternal 走系统浏览器，其余走学习 Web 窗口。 */
async function defaultOpenWebAiPage(url: string, title: string, openExternal?: boolean): Promise<void> {
  const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  if (openExternal) {
    try {
      if (inTauri) await api.openExternalUrl(url);
      else window.open(url, "_blank", "noopener,noreferrer");
      return;
    } catch {
      // 回退到学习 Web 窗口
    }
  }
  try {
    if (inTauri) await api.openStudyWebWindow(url, title);
    else window.open(url, "_blank", "noopener,noreferrer");
  } catch {
    try {
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      // ignore popup failure
    }
  }
}

function formatHistoryDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10) || "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function scoreTone(score: number): string {
  if (score >= 85) return "border-emerald-600/30 bg-emerald-500/10 text-emerald-800";
  if (score >= 60) return "border-amber-500/35 bg-amber-500/10 text-amber-800";
  return "border-vermilion-500/35 bg-vermilion-500/10 text-vermilion-600";
}

export function FeynmanExaminerPanel({
  courses,
  selectedCourseId,
  notes = [],
  flashcards = [],
  documents = [],
  seed = null,
  providers,
  activeProviderId,
  onSelectProvider,
  onTestConnection,
  testingConnection = false,
  testResult = null,
  onOpenProviderForm,
  onSaveAsNote,
  onSaveAsFlashcard,
  onOpenWebUrl,
  onToast,
}: FeynmanExaminerPanelProps) {
  const activeCourseId = selectedCourseId || seed?.courseId || courses[0]?.id || "";
  const courseName = courses.find((c) => c.id === activeCourseId)?.name ?? "当前课程";

  // ---- 开考配置 -------------------------------------------------------------
  const [mode, setMode] = useState<FeynmanMode>(() =>
    seed && isFeynmanMode(seed.mode) ? seed.mode : "feynman",
  );
  const [topic, setTopic] = useState(() => seed?.topic ?? "");
  const [contextText, setContextText] = useState(() => seed?.contextSummary ?? "");
  const [contextSource, setContextSource] = useState<"seed" | "chip" | "custom" | "">(() =>
    seed ? "seed" : "",
  );
  const [linkedNoteIds, setLinkedNoteIds] = useState<string[]>(() => seed?.sourceNoteIds ?? []);
  const [selectedChipTopic, setSelectedChipTopic] = useState<string | null>(null);

  // ---- AI 多轮流式考官 ------------------------------------------------------
  const [messages, setMessages] = useState<FeynmanChatMessage[]>([]);
  const [answerDraft, setAnswerDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [thinkingText, setThinkingText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const streamIdRef = useRef<string | null>(null);
  const streamBufferRef = useRef("");
  const streamThinkingBufferRef = useRef("");
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const sessionIdRef = useRef(makeSessionId());

  // ---- 免费网页 AI 零风控通道 -----------------------------------------------
  const [freeWebOpen, setFreeWebOpen] = useState(false);
  const [freeWebCopied, setFreeWebCopied] = useState<boolean | null>(null);
  const [freeWebStatus, setFreeWebStatus] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [pastePreview, setPastePreview] = useState("");
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [pasteStatus, setPasteStatus] = useState<string | null>(null);

  // ---- 考后闭环 -------------------------------------------------------------
  const [analysis, setAnalysis] = useState<{ score: number | null; gaps: FeynmanGap[] }>({
    score: null,
    gaps: [],
  });
  const [selectedGapIndexes, setSelectedGapIndexes] = useState<Set<number>>(new Set());
  const [creatingCards, setCreatingCards] = useState(false);
  const [cardsCreated, setCardsCreated] = useState(false);
  const [lastCreatedCount, setLastCreatedCount] = useState(0);
  const [savingNote, setSavingNote] = useState(false);
  const [actionStatus, setActionStatus] = useState<{ kind: "success" | "error"; text: string } | null>(
    null,
  );
  const [history, setHistory] = useState<FeynmanSessionSummary[]>(() => loadFeynmanHistory());

  // ---- 派生数据 -------------------------------------------------------------
  const weakTopics = useMemo(
    () =>
      pickCourseWeakTopics({
        courseId: activeCourseId,
        notes,
        flashcards,
        documents,
      }),
    [activeCourseId, notes, flashcards, documents],
  );

  const customContext = useMemo(
    () =>
      buildFeynmanTopicContext({
        courseId: activeCourseId,
        topic,
        notes,
        flashcards,
      }),
    [activeCourseId, topic, notes, flashcards],
  );
  const effectiveContext =
    contextSource === "custom" ? customContext : contextText.trim() ? contextText : customContext;

  const provider =
    providers.find((p) => p.id === activeProviderId) ?? providers[0] ?? null;

  const webAiBookmarks = useMemo(() => {
    const list = loadWebBookmarks().filter((item) => item.category === "ai");
    const preferred = PREFERRED_WEB_AI_IDS.map((id) => list.find((item) => item.id === id)).filter(
      (item): item is WebSiteBookmark => Boolean(item),
    );
    const extras = list.filter((item) => !preferred.some((p) => p.id === item.id)).slice(0, 2);
    return [...preferred, ...extras];
  }, []);

  const freeWebPrompt = useMemo(
    () =>
      buildFreeWebFeynmanPrompt(
        mode,
        courseName,
        topic.trim() || "（未指定主题）",
        effectiveContext,
      ),
    [mode, courseName, topic, effectiveContext],
  );

  const selectedGaps = analysis.gaps.filter((_, index) => selectedGapIndexes.has(index));
  const hasResult = analysis.score !== null || analysis.gaps.length > 0;
  const visibleHistory = history.slice(0, FEYNMAN_HISTORY_VISIBLE);
  const modeMeta = FEYNMAN_MODE_META[mode];

  // 新漏洞清单到达时默认全选，并允许重新生成闪卡。
  useEffect(() => {
    setSelectedGapIndexes(new Set(analysis.gaps.map((_, index) => index)));
    setCardsCreated(false);
    setLastCreatedCount(0);
  }, [analysis.gaps]);

  // 来自知识地图的 feynmanSeed（nonce 变化）→ 预填主题、模式与上下文并重置会话。
  const handledSeedNonceRef = useRef(seed?.nonce ?? 0);
  const applySeed = (incoming: FeynmanSeed) => {
    setMode(isFeynmanMode(incoming.mode) ? incoming.mode : "feynman");
    setTopic(incoming.topic);
    setContextText(incoming.contextSummary);
    setContextSource("seed");
    setLinkedNoteIds(incoming.sourceNoteIds ?? []);
    setSelectedChipTopic(weakTopics.some((item) => item.topic === incoming.topic) ? incoming.topic : null);
    setMessages([]);
    setAnswerDraft("");
    setAnalysis({ score: null, gaps: [] });
    setError(null);
    setActionStatus(null);
    setPasteText("");
    setPastePreview("");
    setPasteError(null);
    setPasteStatus(null);
    setFreeWebOpen(false);
    setFreeWebCopied(null);
    setFreeWebStatus(null);
    setStreamText("");
    setThinkingText("");
    sessionIdRef.current = makeSessionId();
  };
  useEffect(() => {
    if (!seed || seed.nonce === handledSeedNonceRef.current) return;
    handledSeedNonceRef.current = seed.nonce;
    applySeed(seed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  // SSE 流式通道：与 AiPanel 同款 `ai-stream` 事件，仅处理本次考官的 streamId。
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    void listen<AiStreamEvent>("ai-stream", (event) => {
      const payload = event.payload;
      if (!payload || payload.streamId !== streamIdRef.current) return;
      if (payload.reasoningDelta) {
        streamThinkingBufferRef.current += payload.reasoningDelta;
        setThinkingText(streamThinkingBufferRef.current);
      }
      if (payload.delta) {
        streamBufferRef.current += payload.delta;
        setStreamText(streamBufferRef.current);
      }
    })
      .then((fn) => {
        if (disposed) {
          try {
            fn();
          } catch {
            // ignore
          }
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // 非 Tauri 环境（纯网页预览）没有事件总线：靠 invoke 返回值一次性拿到完整回复。
      });
    return () => {
      disposed = true;
      try {
        unlisten?.();
      } catch {
        // ignore
      }
    };
  }, []);

  useEffect(() => {
    const el = transcriptRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, sending, streamText]);

  // ---- 动作 -----------------------------------------------------------------
  const resetSession = () => {
    setMessages([]);
    setAnswerDraft("");
    setAnalysis({ score: null, gaps: [] });
    setError(null);
    setActionStatus(null);
    setPasteText("");
    setPastePreview("");
    setPasteError(null);
    setPasteStatus(null);
    setFreeWebOpen(false);
    setFreeWebCopied(null);
    setFreeWebStatus(null);
    setStreamText("");
    setThinkingText("");
    setSending(false);
    streamIdRef.current = null;
    streamBufferRef.current = "";
    streamThinkingBufferRef.current = "";
    sessionIdRef.current = makeSessionId();
  };

  const applyAnalysis = (parsed: { score: number | null; gaps: FeynmanGap[] }) => {
    if (parsed.score === null && parsed.gaps.length === 0) return false;
    setAnalysis((prev) => ({
      score: parsed.score ?? prev.score,
      gaps: parsed.gaps.length > 0 ? parsed.gaps : prev.gaps,
    }));
    return true;
  };

  const requestExaminer = async (args: {
    provider: AiProvider;
    history: FeynmanChatMessage[];
    userText: string;
    displayUserText: string | null;
  }) => {
    if (sending) return;
    setError(null);
    setSending(true);
    setStreamText("");
    setThinkingText("");
    streamBufferRef.current = "";
    streamThinkingBufferRef.current = "";
    const streamId = `feynman-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    streamIdRef.current = streamId;
    const systemPrompt = buildFeynmanSystemPrompt(mode, courseName, topic.trim(), effectiveContext);
    const apiMessages = [
      { role: "system", content: systemPrompt },
      ...args.history.map((m) => ({ role: m.role, content: m.content })),
      { role: "user", content: args.userText },
    ];
    if (args.displayUserText !== null) {
      const display = args.displayUserText;
      setMessages((prev) => [...prev, { id: nextMessageId(), role: "user", content: display }]);
    }
    try {
      const reply = await api.aiChatCompletionStream(streamId, args.provider.id, apiMessages, 0.4);
      if (streamIdRef.current !== streamId) return; // 会话已被重置 / 换了新考官
      const finalText = String(reply ?? "").trim() || streamBufferRef.current.trim();
      if (!finalText) {
        setError("AI 考官没有返回内容：请检查模型配置，或改用「免 API 免费网页 AI 开考」。");
        return;
      }
      setMessages((prev) => [...prev, { id: nextMessageId(), role: "assistant", content: finalText }]);
      applyAnalysis(parseFeynmanGapsFromReply(finalText));
    } catch (err) {
      if (streamIdRef.current !== streamId) return;
      setError(`AI 考官请求失败：${errorDetail(err)}`);
    } finally {
      if (streamIdRef.current === streamId) {
        streamIdRef.current = null;
        streamBufferRef.current = "";
        streamThinkingBufferRef.current = "";
        setSending(false);
        setStreamText("");
        setThinkingText("");
      }
    }
  };

  const handleStartAi = async () => {
    if (sending) return;
    if (!topic.trim()) {
      setError("请先在上方选择薄弱点芯片，或输入要抽查的主题。");
      return;
    }
    if (!provider) {
      setError("还没有配置 AI 模型：可点上方「配置模型 / 网关」，或直接用「免 API 免费网页 AI 开考」。");
      onOpenProviderForm();
      return;
    }
    setMessages([]);
    setAnalysis({ score: null, gaps: [] });
    setActionStatus(null);
    sessionIdRef.current = makeSessionId();
    await requestExaminer({
      provider,
      history: [],
      userText: START_REQUEST_TEXT,
      displayUserText: null,
    });
  };

  const handleSendAnswer = async (overrideText?: string) => {
    if (sending) return;
    const display = (overrideText ?? answerDraft).trim();
    if (!display) return;
    if (!provider) {
      setError("还没有配置 AI 模型：可先用「免 API 免费网页 AI 开考」。");
      return;
    }
    if (messages.length === 0) {
      setError("请先点「开始 AI 抽查」，等考官开场后再作答。");
      return;
    }
    if (!overrideText) setAnswerDraft("");
    await requestExaminer({
      provider,
      history: messages,
      userText: display,
      displayUserText: display,
    });
  };

  const handleRequestSummary = async () => {
    if (sending || messages.length === 0) return;
    if (!provider) {
      setError("还没有配置 AI 模型：可先用「免 API 免费网页 AI 开考」。");
      return;
    }
    await requestExaminer({
      provider,
      history: messages,
      userText: SUMMARY_REQUEST_TEXT,
      displayUserText: "请考官总结评分与漏洞",
    });
  };

  const handleStartFreeWeb = async () => {
    if (!topic.trim()) {
      setError("请先在上方选择薄弱点芯片，或输入要抽查的主题。");
      return;
    }
    setError(null);
    setFreeWebOpen(true);
    const prompt = buildFreeWebFeynmanPrompt(mode, courseName, topic.trim(), effectiveContext);
    const ok = await copyPromptToClipboard(prompt);
    setFreeWebCopied(ok);
    const status = ok
      ? "Prompt 已复制：点下方任一免费网页 AI → 粘贴发送 → 把考官评价粘贴回下方提取补漏卡"
      : "自动复制失败：请手动全选复制上方 Prompt，再点下方任一免费网页 AI 粘贴发送";
    setFreeWebStatus(status);
    onToast?.("info", ok ? "已复制费曼考官 Prompt，去免费网页 AI 粘贴即可开考" : "请手动复制上方 Prompt");
  };

  const handleOpenWebAi = async (bookmark: WebSiteBookmark) => {
    const open = onOpenWebUrl ?? defaultOpenWebAiPage;
    try {
      await Promise.resolve(open(bookmark.url, bookmark.name, Boolean(bookmark.openExternal)));
    } catch {
      setError(`打开 ${bookmark.name} 失败，请手动在浏览器访问 ${bookmark.url}`);
    }
  };

  const handleParsePaste = () => {
    const raw = pasteText.trim();
    if (!raw) {
      setPasteError("请先把网页 AI 的考官评价 / 评分 / 漏洞清单粘贴到这里。");
      setPasteStatus(null);
      return;
    }
    const parsed = parseFeynmanGapsFromReply(raw);
    if (parsed.score === null && parsed.gaps.length === 0) {
      setPasteError(
        "没有识别到评分或漏洞清单：请确认回复里包含「评分：X/100」，或按约定输出 ```json 漏洞清单 / 「漏洞：… 问：… 答：…」列表。",
      );
      setPasteStatus(null);
      setPastePreview(raw);
      return;
    }
    setPasteError(null);
    setPastePreview(raw);
    applyAnalysis(parsed);
    const statusText = `已提取${parsed.score !== null ? `掌握评分 ${parsed.score}/100` : "考官评价"}${
      parsed.gaps.length > 0 ? ` · ${parsed.gaps.length} 个知识漏洞` : " · 未发现知识漏洞"
    }`;
    setPasteStatus(statusText);
    onToast?.("success", statusText);
  };

  const recordHistory = () => {
    const entry: FeynmanSessionSummary = {
      id: sessionIdRef.current,
      courseId: activeCourseId,
      courseName,
      topic: topic.trim() || "未指定主题",
      mode,
      score: analysis.score,
      gaps: analysis.gaps.slice(0, 12),
      createdAt: new Date().toISOString(),
    };
    try {
      const next = appendFeynmanHistory(entry);
      setHistory(next);
    } catch {
      // 忽略 localStorage 不可用
    }
  };

  const toggleGap = (index: number) => {
    setSelectedGapIndexes((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleCreateCards = async () => {
    if (creatingCards) return;
    if (!onSaveAsFlashcard) {
      setActionStatus({ kind: "error", text: "当前上下文不支持创建闪卡（缺少保存回调）。" });
      return;
    }
    if (selectedGaps.length === 0) {
      setActionStatus({ kind: "error", text: "请先勾选要生成的补漏卡。" });
      return;
    }
    setCreatingCards(true);
    setActionStatus(null);
    const linkedNoteId = linkedNoteIds.find((id) => notes.some((note) => note.id === id)) ?? null;
    let ok = 0;
    let failed = 0;
    for (const gap of selectedGaps) {
      try {
        const saved = await onSaveAsFlashcard(
          activeCourseId,
          gap.frontMd,
          gap.backMd,
          linkedNoteId ? { noteId: linkedNoteId } : undefined,
        );
        if (saved) ok += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }
    setCreatingCards(false);
    setLastCreatedCount(ok);
    if (ok > 0) {
      setCardsCreated(true);
      recordHistory();
      const text = `已生成 ${ok} 张补漏闪卡${failed > 0 ? `（${failed} 张失败）` : ""}，已进入 FSRS 复习队列并回流课程知识地图`;
      setActionStatus({ kind: "success", text });
      onToast?.("success", text);
    } else {
      setActionStatus({ kind: "error", text: "生成补漏闪卡失败，请检查本地数据库或稍后重试。" });
    }
  };

  const handleSaveNote = async () => {
    if (savingNote) return;
    if (!onSaveAsNote) {
      setActionStatus({ kind: "error", text: "当前上下文不支持保存笔记（缺少保存回调）。" });
      return;
    }
    if (!hasResult) {
      setActionStatus({ kind: "error", text: "还没有评分或漏洞清单：先完成抽查，或粘贴网页 AI 的评价再存复盘。" });
      return;
    }
    setSavingNote(true);
    setActionStatus(null);
    const note = buildFeynmanReviewNote({
      courseName,
      topic,
      mode,
      score: analysis.score,
      gaps: analysis.gaps,
      transcript: messages,
      pastedReply: pastePreview || undefined,
    });
    try {
      const ok = await onSaveAsNote(activeCourseId, note.title, note.contentMd);
      if (ok) {
        recordHistory();
        const text = `已存为笔记「${note.title}」并回流课程知识地图`;
        setActionStatus({ kind: "success", text });
        onToast?.("success", text);
      } else {
        setActionStatus({ kind: "error", text: "保存笔记失败，请稍后重试。" });
      }
    } catch {
      setActionStatus({ kind: "error", text: "保存笔记失败，请稍后重试。" });
    } finally {
      setSavingNote(false);
    }
  };

  const handleChipClick = (item: (typeof weakTopics)[number]) => {
    setTopic(item.topic);
    setContextText(item.contextSummary);
    setContextSource("chip");
    setLinkedNoteIds(item.noteIds);
    setSelectedChipTopic(item.topic);
    setError(null);
  };

  const handleTopicInput = (value: string) => {
    setTopic(value);
    setContextSource("custom");
    setSelectedChipTopic(null);
    setLinkedNoteIds([]);
  };

  const handleAnswerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSendAnswer();
    }
  };

  const showReset =
    messages.length > 0 || hasResult || freeWebOpen || pasteText.trim().length > 0 || sending;

  // ---- 渲染 -----------------------------------------------------------------
  return (
    <div
      data-testid="feynman-examiner"
      data-mode={mode}
      className="mt-3 lg:grid lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start lg:gap-4"
    >
      <div data-testid="feynman-main" className="min-w-0 space-y-3">
      {/* ① 开考配置区 */}
      <div className="rounded-2xl border border-ink-900/10 bg-paper-50/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-800">
            <SparkleIcon className="h-3.5 w-3.5 text-violet-600" />
            ① 选择抽查模式
          </span>
          <span className="text-meta text-ink-400">三种模式均会输出「评分 + 漏洞清单」，可一键生成补漏闪卡</span>
        </div>

        <div className="mt-2 grid gap-2 sm:grid-cols-3" role="group" aria-label="费曼考官抽查模式">
          {FEYNMAN_MODES.map((id) => {
            const meta = FEYNMAN_MODE_META[id];
            const active = mode === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`feynman-mode-${id}`}
                aria-pressed={active}
                onClick={() => setMode(id)}
                className={`rounded-xl border px-3 py-2 text-left transition ${
                  active
                    ? "border-violet-500/50 bg-violet-600/[0.09] shadow-sm"
                    : "border-ink-900/10 bg-paper-50 hover:border-violet-500/30 hover:bg-violet-600/[0.04]"
                }`}
              >
                <span className="flex items-center gap-1.5 text-xs font-bold text-ink-900">
                  <span aria-hidden="true">{meta.icon}</span>
                  {meta.shortLabel}
                  {active && <CheckIcon className="h-3 w-3 text-violet-700" />}
                </span>
                <span className="mt-0.5 block text-meta leading-relaxed text-ink-500">{meta.desc}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-3">
          <label htmlFor="feynman-topic-input" className="text-meta font-semibold text-ink-600">
            抽查主题
          </label>
          <input
            id="feynman-topic-input"
            data-testid="feynman-topic-input"
            type="text"
            value={topic}
            onChange={(e) => handleTopicInput(e.target.value)}
            placeholder="从下方薄弱点芯片一键选中，或自定义输入任意主题（如：泰勒公式）"
            className="field mt-1 text-xs"
          />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="feynman-start-ai"
            onClick={() => void handleStartAi()}
            disabled={sending}
            className="btn-primary !px-3.5 !py-2 text-xs"
          >
            {sending ? <LoaderIcon className="h-3.5 w-3.5 animate-spin" /> : <SparkleIcon className="h-3.5 w-3.5" />}
            {sending ? "考官思考中…" : "开始 AI 抽查"}
          </button>
          <button
            type="button"
            data-testid="feynman-start-freeweb"
            onClick={() => void handleStartFreeWeb()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-500/[0.08] px-3 py-2 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-500/[0.16]"
          >
            <ArrowUpRightIcon className="h-3.5 w-3.5" />
            免 API 免费网页 AI 开考
          </button>
          {showReset && (
            <button
              type="button"
              data-testid="feynman-reset"
              onClick={resetSession}
              disabled={sending}
              className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-meta font-semibold text-ink-600 transition hover:bg-ink-900/[0.05] disabled:opacity-60"
            >
              清空重来
            </button>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-meta text-ink-500">
          {providers.length > 0 ? (
            <>
              <label className="inline-flex items-center gap-1.5">
                <span className="font-semibold text-ink-500">AI 考官模型：</span>
                <select
                  data-testid="feynman-provider-select"
                  value={provider?.id ?? ""}
                  onChange={(e) => onSelectProvider(e.target.value)}
                  className="field !py-1 text-meta"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model}
                    </option>
                  ))}
                </select>
              </label>
              {onTestConnection && (
                <button
                  type="button"
                  data-testid="feynman-test-connection"
                  onClick={onTestConnection}
                  disabled={testingConnection}
                  className="rounded-md border border-ink-900/15 bg-paper-50 px-2 py-1 font-semibold text-ink-600 hover:bg-ink-900/[0.04] disabled:opacity-60"
                >
                  {testingConnection ? "测试中…" : "测试连通性"}
                </button>
              )}
              {testResult && (
                <span
                  data-testid="feynman-test-result"
                  className={testResult.ok ? "text-emerald-700" : "text-vermilion-600"}
                >
                  {testResult.message}
                </span>
              )}
            </>
          ) : (
            <>
              <span data-testid="feynman-no-provider">
                还没有配置 AI 模型：仍可用「免 API 免费网页 AI 开考」（0 API 费）
              </span>
              <button
                type="button"
                data-testid="feynman-open-provider"
                onClick={onOpenProviderForm}
                className="rounded-md border border-violet-500/25 bg-violet-600/[0.06] px-2 py-1 font-semibold text-violet-700 hover:bg-violet-600/[0.12]"
              >
                配置模型 / 网关
              </button>
            </>
          )}
        </div>
      </div>

      {/* ② 免费网页 AI 零风控通道 */}
      {freeWebOpen && (
        <div
          data-testid="feynman-freeweb-panel"
          className="rounded-2xl border border-emerald-600/25 bg-emerald-500/[0.05] p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink-800">
              🆓 0 API 费 · 免费网页 AI 零风控通道
            </span>
            <span className="text-meta text-ink-500">复制 Prompt → 打开官方页面 → 手动粘贴回填</span>
          </div>
          <p data-testid="feynman-zero-risk-note" className="mt-1 text-meta leading-relaxed text-ink-500">
            零风控原则：本通道只复制 Prompt 并打开官方页面，由你手动粘贴发送；不会自动填表、不会代理请求、不会注入任何脚本，也不会读取网页内容或 Cookie。
          </p>

          <textarea
            data-testid="feynman-freeweb-prompt"
            readOnly
            value={freeWebPrompt}
            rows={7}
            aria-label="免费网页 AI 费曼考官 Prompt"
            onFocus={(e) => e.currentTarget.select()}
            className="mt-2 w-full resize-y rounded-xl border border-ink-900/12 bg-paper-50 p-2.5 font-mono text-meta leading-relaxed text-ink-700 focus:border-emerald-600/40 focus:outline-none"
          />

          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="feynman-copy-prompt"
              onClick={() => {
                void (async () => {
                  const ok = await copyPromptToClipboard(freeWebPrompt);
                  setFreeWebCopied(ok);
                  setFreeWebStatus(
                    ok
                      ? "Prompt 已复制：点下方任一免费网页 AI → 粘贴发送 → 把考官评价粘贴回下方提取补漏卡"
                      : "自动复制失败：请手动全选复制上方 Prompt，再点下方任一免费网页 AI 粘贴发送",
                  );
                })();
              }}
              className="rounded-lg border border-emerald-600/30 bg-paper-50 px-2.5 py-1.5 text-meta font-semibold text-emerald-800 transition hover:bg-emerald-500/[0.12]"
            >
              复制 Prompt
            </button>
            <span data-testid="feynman-copy-status" className="text-meta text-ink-500">
              {freeWebCopied === null ? "" : freeWebStatus ?? ""}
            </span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-meta font-semibold text-ink-500">打开免费网页 AI：</span>
            {webAiBookmarks.map((bookmark) => {
              const shortId = bookmark.id.replace(/^builtin-ai-/, "").replace(/[^a-z0-9-]/gi, "");
              return (
                <button
                  key={bookmark.id}
                  type="button"
                  data-testid={`feynman-webai-${shortId}`}
                  onClick={() => void handleOpenWebAi(bookmark)}
                  className="inline-flex items-center gap-1 rounded-lg border border-ink-900/12 bg-paper-50 px-2.5 py-1.5 text-meta font-semibold text-ink-700 transition hover:border-emerald-600/35 hover:bg-emerald-500/[0.08]"
                >
                  {bookmark.name}
                  <ArrowUpRightIcon className="h-3 w-3" />
                  {bookmark.openExternal && <span className="text-meta text-ink-400">系统浏览器</span>}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 border-t border-ink-900/10 pt-2.5">
            <label htmlFor="feynman-paste-reply" className="text-meta font-semibold text-ink-600">
              粘贴考官评价并提取补漏闪卡
            </label>
            <textarea
              id="feynman-paste-reply"
              data-testid="feynman-paste-reply"
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              rows={4}
              placeholder={
                "把网页 AI 返回的评分、评语或漏洞清单粘贴到这里…\n支持「评分：82/100」+ ```json 漏洞清单，或「漏洞：… 问：… 答：…」Markdown 列表"
              }
              className="mt-1 w-full resize-y rounded-xl border border-ink-900/12 bg-paper-50 p-2.5 text-xs leading-relaxed text-ink-800 focus:border-emerald-600/40 focus:outline-none"
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="feynman-parse-paste"
                onClick={handleParsePaste}
                className="rounded-lg border border-violet-500/30 bg-violet-600/[0.08] px-3 py-1.5 text-meta font-semibold text-violet-700 transition hover:bg-violet-600/[0.16]"
              >
                提取补漏闪卡
              </button>
              {pasteError && (
                <span data-testid="feynman-paste-error" className="text-meta text-vermilion-600">
                  {pasteError}
                </span>
              )}
              {pasteStatus && !pasteError && (
                <span data-testid="feynman-paste-status" className="text-meta font-semibold text-emerald-700">
                  {pasteStatus}
                </span>
              )}
            </div>
            {pastePreview && (
              <details data-testid="feynman-web-reply-preview" className="mt-2 rounded-xl border border-ink-900/10 bg-paper-50/70 px-2.5 py-2">
                <summary className="cursor-pointer text-meta font-semibold text-ink-600">
                  查看粘贴的网页 AI 考官回复
                </summary>
                <div className="mt-1.5">
                  <MarkdownBody markdown={pastePreview} expanded className="text-xs leading-relaxed text-ink-700" />
                </div>
              </details>
            )}
          </div>
        </div>
      )}

      {/* ③ AI 多轮对话区 */}
      {(messages.length > 0 || sending) && (
        <div className="rounded-2xl border border-ink-900/10 bg-paper-50/55 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink-800">
              🎓 AI 费曼考官 · {modeMeta.label}
            </span>
            <span className="text-meta text-ink-400">
              {provider ? `模型：${provider.name} · ${provider.model}` : ""}
            </span>
          </div>
          <div
            ref={transcriptRef}
            data-testid="feynman-transcript"
            className="mt-2 max-h-[360px] space-y-2 overflow-y-auto pr-1"
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                data-testid="feynman-msg"
                data-role={msg.role}
                className={`rounded-xl border px-2.5 py-2 text-xs leading-relaxed ${
                  msg.role === "user"
                    ? "ml-6 whitespace-pre-wrap border-ocean-500/25 bg-ocean-500/[0.07] text-ink-800"
                    : "mr-2 border-ink-900/10 bg-paper-50 text-ink-800"
                }`}
              >
                <div className="mb-0.5 text-meta font-semibold text-ink-400">
                  {msg.role === "user" ? "我" : `费曼考官 · ${modeMeta.shortLabel}`}
                </div>
                {msg.role === "assistant" ? (
                  <MarkdownBody markdown={msg.content} expanded className="text-xs leading-relaxed text-ink-800" />
                ) : (
                  msg.content
                )}
              </div>
            ))}
            {sending && (
              <div
                data-testid="feynman-streaming-bubble"
                className="mr-2 rounded-xl border border-violet-500/25 bg-violet-600/[0.05] px-2.5 py-2 text-xs leading-relaxed text-ink-700"
              >
                <div className="mb-0.5 flex items-center gap-1 text-meta font-semibold text-violet-700">
                  <LoaderIcon className="h-3 w-3 animate-spin" />
                  费曼考官正在思考…
                </div>
                {thinkingText.trim() && (
                  <details className="mb-1 text-meta text-ink-400">
                    <summary className="cursor-pointer">查看思考过程</summary>
                    <pre className="mt-1 whitespace-pre-wrap break-words font-sans">{thinkingText}</pre>
                  </details>
                )}
                {streamText.trim() ? (
                  <MarkdownBody markdown={streamText} expanded className="text-xs leading-relaxed text-ink-800" />
                ) : (
                  <span className="text-meta text-ink-400">正在组织考官提问…</span>
                )}
              </div>
            )}
          </div>

          <textarea
            data-testid="feynman-answer-input"
            value={answerDraft}
            onChange={(e) => setAnswerDraft(e.target.value)}
            onKeyDown={handleAnswerKeyDown}
            disabled={sending}
            rows={2}
            placeholder="用你自己的话回答考官…（Ctrl+Enter 发送）"
            className="mt-2 w-full resize-y rounded-xl border border-ink-900/12 bg-paper-50 p-2.5 text-xs leading-relaxed text-ink-800 focus:border-violet-500/45 focus:outline-none disabled:opacity-60"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="feynman-send-answer"
              onClick={() => void handleSendAnswer()}
              disabled={sending || messages.length === 0 || !answerDraft.trim()}
              className="btn-primary !px-3 !py-1.5 text-xs"
            >
              {sending && <LoaderIcon className="h-3 w-3 animate-spin" />}
              发送作答
            </button>
            <button
              type="button"
              data-testid="feynman-request-summary"
              onClick={() => void handleRequestSummary()}
              disabled={sending || messages.length === 0}
              className="rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-2.5 py-1.5 text-meta font-semibold text-amber-800 transition hover:bg-amber-500/[0.16] disabled:opacity-60"
            >
              请考官总结评分与漏洞
            </button>
            <span className="text-meta text-ink-400">
              结束后考官会输出「评分：X/100」+ JSON 漏洞清单，下面自动出现补漏卡清单
            </span>
          </div>
        </div>
      )}

      {error && (
        <p
          data-testid="feynman-error"
          className="rounded-xl border border-vermilion-500/30 bg-vermilion-500/[0.07] px-2.5 py-2 text-meta leading-relaxed text-vermilion-600"
        >
          {error}
        </p>
      )}

      {/* ④ 考后闭环：评分徽章 + 补漏卡清单 + 回流 */}
      {hasResult && (
        <div
          data-testid="feynman-result"
          className="rounded-2xl border border-emerald-600/25 bg-emerald-500/[0.05] p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-800">
              ✅ 考后闭环 · 掌握评估与补漏回流
            </span>
            <span
              data-testid="feynman-score-badge"
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${
                analysis.score !== null
                  ? scoreTone(analysis.score)
                  : "border-violet-500/30 bg-violet-600/[0.08] text-violet-700"
              }`}
            >
              {analysis.score !== null
                ? `掌握评分 ${analysis.score}/100`
                : `已发现 ${analysis.gaps.length} 个知识漏洞`}
            </span>
          </div>

          {analysis.gaps.length === 0 && (
            <p className="mt-2 text-meta text-ink-500">
              本次抽查没有暴露出明确知识漏洞，可以把复盘存为笔记留档。
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="feynman-create-cards"
              onClick={() => void handleCreateCards()}
              disabled={creatingCards || !onSaveAsFlashcard || selectedGaps.length === 0}
              className="btn-primary !px-3 !py-1.5 text-xs"
            >
              {creatingCards && <LoaderIcon className="h-3 w-3 animate-spin" />}
              {creatingCards
                ? "正在生成补漏闪卡…"
                : cardsCreated
                  ? `已生成 ${lastCreatedCount} 张补漏闪卡（进入 FSRS）`
                  : `批量生成补漏闪卡（${selectedGaps.length} 张，进入 FSRS）`}
            </button>
            <button
              type="button"
              data-testid="feynman-save-note"
              onClick={() => void handleSaveNote()}
              disabled={savingNote || !onSaveAsNote}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ocean-500/30 bg-ocean-500/[0.08] px-3 py-1.5 text-xs font-semibold text-ocean-700 transition hover:bg-ocean-500/[0.16] disabled:opacity-60"
            >
              {savingNote ? <LoaderIcon className="h-3 w-3 animate-spin" /> : <PenLineIcon className="h-3 w-3" />}
              {savingNote ? "保存中…" : "将本次复盘存为笔记"}
            </button>
            {!onSaveAsNote && (
              <span className="text-meta text-ink-400">（当前环境不支持存笔记）</span>
            )}
          </div>
          {actionStatus && (
            <p
              data-testid="feynman-action-status"
              className={`mt-1.5 text-meta font-semibold leading-relaxed ${
                actionStatus.kind === "success" ? "text-emerald-700" : "text-vermilion-600"
              }`}
            >
              {actionStatus.text}
            </p>
          )}
          <p className="mt-1.5 text-meta text-ink-400">
            补漏卡会绑定到本次薄弱点对应笔记并写入 FSRS 复习队列；补漏闪卡与复盘笔记都会回流课程知识地图，刷新节点掌握度。
          </p>
        </div>
      )}
      </div>

      <aside
        data-testid="feynman-side"
        aria-label="考官参考与补漏侧栏"
        className="mt-3 min-w-0 space-y-3 lg:mt-0 lg:sticky lg:top-2 lg:max-h-[calc(100dvh-10rem)] lg:overflow-y-auto"
      >
        <div className="rounded-2xl border border-ink-900/10 bg-paper-50/60 p-3">
          <p className="text-xs font-bold text-ink-800">薄弱点 / 错题</p>
          <p className="mt-0.5 text-meta text-ink-400">
            知识地图挑出的薄弱点（本课 Top {Math.max(weakTopics.length, 1)}，点击即选）
          </p>
          {weakTopics.length === 0 ? (
            <p className="mt-1.5 rounded-lg border border-dashed border-ink-900/15 px-2.5 py-2 text-meta text-ink-400">
              当前课程暂无薄弱点 / 错题记录：可在左侧输入任意主题，或先去「阅读」摘录、去「闪卡」做几轮复习。
            </p>
          ) : (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {weakTopics.map((item) => {
                const active = selectedChipTopic === item.topic && contextSource === "chip";
                return (
                  <button
                    key={item.topic}
                    type="button"
                    data-testid="feynman-topic-chip"
                    data-topic={item.topic}
                    aria-pressed={active}
                    title={item.contextSummary}
                    onClick={() => handleChipClick(item)}
                    className={`inline-flex max-w-full flex-col items-start rounded-lg border px-2.5 py-1.5 text-left transition ${
                      active
                        ? "border-violet-500/50 bg-violet-600/[0.09] text-violet-800"
                        : "border-ink-900/12 bg-paper-50 text-ink-700 hover:border-violet-500/35 hover:bg-violet-600/[0.04]"
                    }`}
                  >
                    <span className="max-w-full truncate text-xs font-semibold">{item.topic}</span>
                    <span className="max-w-full truncate text-meta text-ink-400">{item.reason}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <details data-testid="feynman-context-box" className="rounded-2xl border border-ink-900/10 bg-paper-50/70 px-3 py-2">
          <summary className="cursor-pointer text-meta font-semibold text-ink-600">
            考官参考上下文（来自知识地图 / 笔记 / 错题 / 闪卡）
          </summary>
          <pre
            data-testid="feynman-context-text"
            className="mt-1.5 max-h-44 overflow-y-auto whitespace-pre-wrap break-words font-sans text-meta leading-relaxed text-ink-600"
          >
            {effectiveContext || "（暂无上下文：考官将围绕上方主题的通用核心概念提问）"}
          </pre>
        </details>

        {hasResult && analysis.gaps.length > 0 && (
          <div
            data-testid="feynman-gap-panel"
            className="rounded-2xl border border-emerald-600/25 bg-emerald-500/[0.05] p-3"
          >
            <p className="text-meta text-ink-500">知识漏洞补漏卡清单（勾选要生成的闪卡，默认全选）：</p>
            <ul className="mt-1.5 space-y-2">
              {analysis.gaps.map((gap, index) => {
                const checked = selectedGapIndexes.has(index);
                return (
                  <li
                    key={`${gap.concept}-${index}`}
                    data-testid="feynman-gap-item"
                    data-concept={gap.concept}
                    className={`rounded-xl border px-2.5 py-2 transition ${
                      checked
                        ? "border-violet-500/35 bg-paper-50"
                        : "border-ink-900/10 bg-paper-50/50 opacity-70"
                    }`}
                  >
                    <label className="flex cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        data-testid="feynman-gap-checkbox"
                        data-checked={checked ? "true" : "false"}
                        checked={checked}
                        onChange={() => toggleGap(index)}
                        className="mt-0.5 h-4 w-4 accent-violet-600"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-bold text-ink-900">{gap.concept}</span>
                        {gap.weakness && (
                          <span className="mt-0.5 block text-meta leading-relaxed text-ink-500">
                            薄弱点：{gap.weakness}
                          </span>
                        )}
                        <span className="mt-1 block rounded-lg border border-ink-900/10 bg-paper-50/80 px-2 py-1 text-meta leading-relaxed text-ink-700">
                          <b className="text-ink-500">问：</b>
                          {gap.frontMd}
                        </span>
                        <span className="mt-1 block rounded-lg border border-emerald-600/20 bg-emerald-500/[0.05] px-2 py-1 text-meta leading-relaxed text-ink-700">
                          <b className="text-emerald-700">答：</b>
                          {gap.backMd}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* ⑤ 最近抽查记录 */}
        <details
          data-testid="feynman-history"
          className="rounded-2xl border border-ink-900/10 bg-paper-50/50 px-3 py-2"
        >
        <summary className="cursor-pointer text-meta font-semibold text-ink-600">
          最近 {visibleHistory.length} 次费曼抽查记录（最多展示 {FEYNMAN_HISTORY_VISIBLE} 条，共保存 {history.length} 条）
        </summary>
        {visibleHistory.length === 0 ? (
          <p className="mt-1.5 text-meta text-ink-400">
            还没有抽查记录：完成一次抽查并生成补漏闪卡或保存复盘笔记后，会自动记录在这里。
          </p>
        ) : (
          <ul className="mt-1.5 space-y-1.5">
            {visibleHistory.map((item) => {
              const meta = FEYNMAN_MODE_META[item.mode];
              return (
                <li
                  key={item.id}
                  data-testid="feynman-history-item"
                  className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1.5 text-meta text-ink-600"
                >
                  <span className="min-w-0 truncate font-semibold text-ink-800">
                    {meta.icon} {meta.shortLabel} · {item.topic}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span
                      className={
                        item.score !== null
                          ? item.score >= 85
                            ? "font-bold text-emerald-700"
                            : item.score >= 60
                              ? "font-bold text-amber-700"
                              : "font-bold text-vermilion-600"
                          : "text-ink-400"
                      }
                    >
                      {item.score !== null ? `${item.score}/100` : "未评分"}
                    </span>
                    <span className="text-ink-400">{formatHistoryDate(item.createdAt)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        </details>
      </aside>
    </div>
  );
}