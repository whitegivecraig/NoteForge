import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  type AiConversation,
  type AiMessage,
  type AiProvider,
  type AiProviderType,
  type Course,
  type DocumentItem,
  type Flashcard,
  type Note,
} from "../lib/api";
import type { FeynmanSeed } from "../lib/knowledgeMap";
import { FeynmanExaminerPanel } from "./FeynmanExaminerPanel";
import { useDeveloperMode } from "../lib/useDeveloperMode";
import {
  aiHarnessHint,
  aiHarnessPlaceholder,
  aiModeToggleLabel,
  aiQueueOptionLabel,
  aiSendFailedMessage,
  aiSendLabel,
  aiSendSubmitLabel,
  aiSendTitle,
  aiStatusRoleLabel,
  aiStatusText,
} from "../lib/uiLabels";
import {
  aiAnswerNoteTitle,
  distillAiFlashcardAnswer,
  errorDetail,
  isLocalModelEndpoint,
} from "../lib/format";
import {
  ArrowUpRightIcon,
  CheckIcon,
  LoaderIcon,
  PenLineIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SparkleIcon,
  TrashIcon,
  XIcon,
} from "./Icons";
import { MarkdownBody } from "./NotePanel";

interface AiPanelProps {
  courses: Course[];
  selectedCourseId: string | null;
  platform?: string;
  onSaveAsNote: (courseId: string, title: string, contentMd: string) => Promise<boolean>;
  onSaveAsFlashcard?: (
    courseId: string,
    frontMd: string,
    backMd: string,
    options?: { noteId?: string | null },
  ) => Promise<boolean>;
  /** Queue the student's question for an external MCP harness (WorkBuddy / Claude Code / …). */
  onSendToHarness?: (payload: {
    courseId: string | null;
    title: string;
    questionMd: string;
    targetWorker?: string;
  }) => Promise<boolean>;
  /** Bumped after sync/import so model configs pulled from other devices show up without leaving the tab. */
  refreshKey?: number;
  /** 阅读器划词 / 当前页「问 AI」带入的提问草稿；nonce 变化时写入输入框。 */
  promptSeed?: { text: string; nonce: number } | null;
  /** v2.0 Batch 2：知识地图「发起费曼抽查」带入的主题 / 模式 / 上下文；nonce 变化时切到费曼考官页签。 */
  feynmanSeed?: FeynmanSeed | null;
  /** 费曼考官自动挑薄弱点 / 解析上下文所需的本课数据。 */
  notes?: Note[];
  flashcards?: Flashcard[];
  documents?: DocumentItem[];
  /** 免费网页 AI 通道打开官方页面（遵循 openExternal）；不传则回退到内置 openStudyWebWindow / openExternalUrl。 */
  onOpenWebUrl?: (url: string, title: string, openExternal?: boolean) => void;
  /** 轻提示（写入补漏闪卡 / 复盘笔记成功等）。 */
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

type AiPanelMode = "chat" | "feynman";

import {
  AI_EXAMPLES,
  HARNESS_PROVIDER_ID,
  HARNESS_WORKERS,
  MODEL_PRESETS,
  QUICK_PROMPTS,
  TEACHING_MODES,
  consumePendingStreamError,
  ensureStreamBridge,
  extractLanHost,
  getActiveAiStreamSnapshot,
  listProviderModels,
  parseModelNames,
  startAiStream,
  subscribeAiPanelStore,
  type AiStreamSnapshot,
  type AiTeachingMode,
  type ModelPresetId,
} from "./ai/aiStreamStore";

export function AiPanel({
  courses,
  selectedCourseId,
  platform,
  onSaveAsNote,
  onSaveAsFlashcard,
  onSendToHarness,
  refreshKey = 0,
  promptSeed = null,
  feynmanSeed = null,
  notes = [],
  flashcards = [],
  documents = [],
  onOpenWebUrl,
  onToast,
}: AiPanelProps) {
  const isMobilePlatform = platform === "android" || platform === "ios";
  const developer = useDeveloperMode();
  const [aiMode, setAiMode] = useState<AiPanelMode>(() => (feynmanSeed ? "feynman" : "chat"));
  const handledFeynmanSeedRef = useRef(feynmanSeed?.nonce ?? 0);
  const [providers, setProviders] = useState<AiProvider[]>([]);
  const [providersLoaded, setProvidersLoaded] = useState(false);
  const [activeProviderId, setActiveProviderId] = useState<string>("");
  const [providerFormOpen, setProviderFormOpen] = useState(false);
  const [setupHint, setSetupHint] = useState<string | null>(null);
  const [ollamaProbe, setOllamaProbe] = useState<{
    status: "idle" | "probing" | "ok" | "empty" | "error";
    origin?: string;
    models: string[];
    message?: string;
  }>({ status: "idle", models: [] });

  const [pName, setPName] = useState("");
  const [pType, setPType] = useState<AiProviderType>("openai_compatible");
  const [pBaseUrl, setPBaseUrl] = useState("");
  const [pModel, setPModel] = useState("");
  const [pApiKey, setPApiKey] = useState("");
  const [pIsDefault, setPIsDefault] = useState(true);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [pulledModels, setPulledModels] = useState<string[]>([]);
  const [pullingModels, setPullingModels] = useState(false);
  const [savingProvider, setSavingProvider] = useState(false);
  const [harnessTargetWorker, setHarnessTargetWorker] = useState("");
  const [submittingHarness, setSubmittingHarness] = useState(false);
  const lanPresetSeqRef = useRef(0);

  const [conversations, setConversations] = useState<AiConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [useRag, setUseRag] = useState(true);
  const [teachingMode, setTeachingMode] = useState<AiTeachingMode>("guided");
  const [lastMatchedTitles, setLastMatchedTitles] = useState<string[]>([]);

  const [prompt, setPrompt] = useState("");
  const promptInputRef = useRef<HTMLInputElement | null>(null);
  const handledPromptSeedRef = useRef(0);
  const [streamSnap, setStreamSnap] = useState<AiStreamSnapshot | null>(() =>
    getActiveAiStreamSnapshot(),
  );
  const [clockNow, setClockNow] = useState(() => Date.now());
  const sending = streamSnap !== null;
  const streamingText = streamSnap?.streamingText ?? "";
  const thinkingText = streamSnap?.thinkingText ?? "";
  const activeConvIdRef = useRef<string | null>(activeConvId);
  activeConvIdRef.current = activeConvId;
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  // Messages that arrived via module-level events while listAiMessages() was in flight;
  // merged back on resolve so a local append is never overwritten by a stale fetch.
  const inflightFetchRef = useRef<{ convId: string; messages: AiMessage[] } | null>(null);
  // Monotonic epoch guarding against an in-flight listAiMessages() result overwriting
  // messages after the active conversation was cleared or replaced.
  const messagesEpochRef = useRef(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  // "转为闪卡" opens an editable preview first (NF-058) instead of dumping the
  // whole answer straight into a card.
  const [flashcardDraft, setFlashcardDraft] = useState<{
    courseId: string;
    frontMd: string;
    backMd: string;
    fullBackMd: string;
  } | null>(null);
  const [flashcardDraftError, setFlashcardDraftError] = useState<string | null>(null);
  const [savingFlashcardDraft, setSavingFlashcardDraft] = useState(false);

  const refreshProviders = useCallback(async () => {
    try {
      const list = await api.listAiProviders();
      const safeList = Array.isArray(list) ? list : [];
      setProviders(safeList);
      if (
        activeProviderId !== HARNESS_PROVIDER_ID &&
        safeList.length > 0 &&
        !safeList.some((p) => p.id === activeProviderId)
      ) {
        const def = safeList.find((p) => p.isDefault) ?? safeList[0];
        setActiveProviderId(def.id);
      }
    } finally {
      setProvidersLoaded(true);
    }
  }, [activeProviderId]);

  const refreshConversations = useCallback(async () => {
    const list = await api.listAiConversations(selectedCourseId);
    setConversations(list);
    if (list.length > 0 && (!activeConvId || !list.some((c) => c.id === activeConvId))) {
      setActiveConvId(list[0].id);
    } else if (list.length === 0) {
      setActiveConvId(null);
      setMessages([]);
    }
  }, [selectedCourseId, activeConvId]);

  useEffect(() => {
    void refreshProviders().catch((e) => setErrorMsg(errorDetail(e)));
  }, [refreshProviders]);

  // 阅读器划词 / 当前页「问 AI」：把带入的上下文写入提问框并聚焦。
  useEffect(() => {
    if (!promptSeed || promptSeed.nonce === handledPromptSeedRef.current) return;
    handledPromptSeedRef.current = promptSeed.nonce;
    if (!promptSeed.text.trim()) return;
    setAiMode("chat");
    setPrompt((prev) => (prev.trim() ? `${promptSeed.text}\n\n${prev}` : promptSeed.text));
    const timer = window.setTimeout(() => promptInputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [promptSeed]);

  // v2.0 Batch 2：知识地图「发起费曼抽查」带来的 feynmanSeed（nonce 变化）→ 切到费曼考官页签。
  useEffect(() => {
    if (!feynmanSeed || feynmanSeed.nonce === handledFeynmanSeedRef.current) return;
    handledFeynmanSeedRef.current = feynmanSeed.nonce;
    setAiMode("feynman");
  }, [feynmanSeed]);

  // Re-read providers after a sync/import brought configs from another device.
  const providersRefreshKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (providersRefreshKeyRef.current === refreshKey) return;
    providersRefreshKeyRef.current = refreshKey;
    void refreshProviders().catch((e) => setErrorMsg(errorDetail(e)));
  }, [refreshKey, refreshProviders]);

  useEffect(() => {
    void refreshConversations().catch((e) => setErrorMsg(errorDetail(e)));
  }, [refreshConversations]);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    const epoch = ++messagesEpochRef.current;
    const inflight = { convId: activeConvId, messages: [] as AiMessage[] };
    inflightFetchRef.current = inflight;
    api
      .listAiMessages(activeConvId)
      .then((list) => {
        if (cancelled || messagesEpochRef.current !== epoch) return;
        const extra = inflight.messages.filter((m) => !list.some((x) => x.id === m.id));
        setMessages([...list, ...extra]);
      })
      .catch((e) => {
        if (!cancelled) setErrorMsg(errorDetail(e));
      })
      .finally(() => {
        if (inflightFetchRef.current === inflight) inflightFetchRef.current = null;
      });
    return () => {
      cancelled = true;
      if (inflightFetchRef.current === inflight) inflightFetchRef.current = null;
    };
  }, [activeConvId]);

  const applyPreset = (kind: "ollama" | "gateway" | ModelPresetId) => {
    setEditingProviderId(null);
    setPulledModels([]);
    if (kind === "ollama") {
      if (isMobilePlatform) {
        // On a tablet/phone `localhost` is the device itself and cannot reach Ollama
        // running on the user's computer — try the saved LAN sync host first.
        setPName("电脑上的 Ollama");
        setPType("ollama");
        setPBaseUrl("");
        setPModel("qwen2.5:7b");
        setPApiKey("ollama");
        setSetupHint(
          "已选择电脑上的 Ollama，请把 Base URL 改成电脑的局域网地址（如 http://192.168.1.20:11434/v1），再点「保存配置」。",
        );
        const seq = ++lanPresetSeqRef.current;
        void (async () => {
          try {
            const lan = await api.getLanClientConfig();
            const host = extractLanHost(lan?.url ?? "");
            if (seq !== lanPresetSeqRef.current || !host) return;
            const url = `http://${host}:11434/v1`;
            setPBaseUrl(url);
            setSetupHint(
              `已从局域网同步地址识别电脑 IP（${host}），自动填入 ${url}，确认后点「保存配置」。`,
            );
          } catch {
            // No saved LAN address — keep the empty URL and manual hint above.
          }
        })();
      } else {
        setPName("本地 Ollama");
        setPType("ollama");
        setPBaseUrl("http://localhost:11434/v1");
        setPModel("qwen2.5:7b");
        setPApiKey("ollama");
        setSetupHint("已填入本地 Ollama 默认配置，确认后点「保存配置」即可。");
      }
    } else if (kind === "gateway") {
      setPName("订阅兼容网关");
      setPType("openai_compatible");
      setPBaseUrl(isMobilePlatform ? "" : "http://localhost:8080/v1");
      setPModel("");
      setPApiKey("");
      setSetupHint("已填入网关示例，请替换成你的 Base URL、模型名与 API Key 后保存。");
    } else {
      const preset = MODEL_PRESETS.find((p) => p.id === kind);
      if (!preset) return;
      setPName(preset.name);
      setPType("openai_compatible");
      setPBaseUrl(preset.baseUrl);
      setPModel(preset.model);
      setPApiKey("");
      setSetupHint(
        preset.model
          ? `已填入 ${preset.label} 预设，请补充 API Key 后保存；也可点「拉取模型」挑选其它模型。`
          : `已填入 ${preset.label} 预设，请补充 API Key，并点「拉取模型」选择或填写模型名后保存。`,
      );
    }
  };

  const openPresetForm = (kind: "ollama" | "gateway" | ModelPresetId) => {
    lanPresetSeqRef.current += 1;
    setTestResult(null);
    setErrorMsg(null);
    applyPreset(kind);
    setProviderFormOpen(true);
  };

  const handleProbeOllama = async () => {
    if (ollamaProbe.status === "probing") return;
    setErrorMsg(null);
    setOllamaProbe({ status: "probing", models: [] });
    const origins: string[] = [];
    if (isMobilePlatform) {
      try {
        const lan = await api.getLanClientConfig();
        const host = extractLanHost(lan?.url ?? "");
        if (host) origins.push(`http://${host}:11434`);
      } catch {
        // 未保存局域网同步配置，继续尝试默认地址
      }
    }
    if (!origins.includes("http://127.0.0.1:11434")) origins.push("http://127.0.0.1:11434");

    let connectedOrigin: string | null = null;
    let models: string[] = [];
    for (const origin of origins) {
      try {
        const raw = await api.fetchTimetableUrl(`${origin}/api/tags`);
        const parsed = JSON.parse(raw) as unknown;
        connectedOrigin = origin;
        models = parseModelNames(parsed);
        break;
      } catch {
        // 继续尝试下一个候选地址
      }
    }
    if (!connectedOrigin) {
      setOllamaProbe({
        status: "error",
        models: [],
        message:
          "未检测到可用的 Ollama（默认端口 11434）。请先安装并启动 Ollama：桌面端在终端运行 ollama serve；若 Ollama 装在另一台电脑，请设置 OLLAMA_HOST=0.0.0.0 并确认电脑局域网 IP 可访问。",
      });
      onToast?.("info", "未检测到 Ollama，请查看本机安装 / 启动指引");
      return;
    }
    setEditingProviderId(null);
    setPName(isMobilePlatform ? "电脑上的 Ollama" : "本地 Ollama");
    setPType("ollama");
    setPBaseUrl(`${connectedOrigin}/v1`);
    setPApiKey("ollama");
    setPIsDefault(true);
    setTestResult(null);
    setProviderFormOpen(true);
    if (models.length === 0) {
      setPulledModels([]);
      setOllamaProbe({
        status: "empty",
        origin: connectedOrigin,
        models: [],
        message: `已连接 Ollama（${connectedOrigin}），但还没有安装模型。请在终端运行 ollama pull qwen2.5:7b 后再点一次「一键探测 Ollama」。`,
      });
      setSetupHint("Ollama 服务已启动，但模型列表为空；请先拉取一个模型。");
      return;
    }
    setPModel(models[0]);
    setPulledModels(models);
    setOllamaProbe({
      status: "ok",
      origin: connectedOrigin,
      models,
      message: `已检测到 Ollama（${connectedOrigin}），发现 ${models.length} 个模型，已填入 ${models[0]}`,
    });
    setSetupHint(
      `已从 ${connectedOrigin} 探测到 ${models.length} 个模型，已填入 ${models[0]}；可直接点「保存并设为默认」或继续微调。`,
    );
    onToast?.("success", `发现 ${models.length} 个 Ollama 模型，已填入 ${models[0]}`);
  };

  const handleQuickSaveOllamaDefault = async () => {
    if (ollamaProbe.status !== "ok" || !ollamaProbe.origin || savingProvider) return;
    const model = pModel.trim() || ollamaProbe.models[0];
    if (!model) return;
    setErrorMsg(null);
    setSavingProvider(true);
    try {
      const saved = await api.saveAiProvider({
        name: isMobilePlatform ? "电脑上的 Ollama" : "本地 Ollama",
        providerType: "ollama",
        baseUrl: `${ollamaProbe.origin}/v1`,
        model,
        apiKey: "ollama",
        isDefault: true,
      });
      await refreshProviders();
      setActiveProviderId(saved.id);
      closeProviderForm();
      setPName("");
      setPBaseUrl("");
      setPModel("");
      setPApiKey("");
      setPIsDefault(true);
      setOllamaProbe({
        status: "ok",
        origin: ollamaProbe.origin,
        models: ollamaProbe.models,
        message: `已保存为默认模型：${saved.name} · ${model}`,
      });
      onToast?.("success", `已保存并设为默认：${saved.name} · ${model}`);
    } catch (err) {
      setErrorMsg(`保存 Ollama 配置失败：${errorDetail(err)}`);
    } finally {
      setSavingProvider(false);
    }
  };

  const handleTestAndSaveDefault = async () => {
    if (savingProvider) return;
    if (!pName.trim() || !pBaseUrl.trim() || !pModel.trim()) {
      setErrorMsg("请先选择厂商预设并填写配置名称、Base URL 与模型名，再点「测通并设为默认」");
      return;
    }
    setErrorMsg(null);
    setSavingProvider(true);
    setTesting(true);
    setTestResult(null);
    try {
      const saved = await api.saveAiProvider({
        ...(editingProviderId ? { id: editingProviderId } : {}),
        name: pName,
        providerType: pType,
        baseUrl: pBaseUrl,
        model: pModel,
        apiKey: pApiKey,
        isDefault: true,
      });
      await refreshProviders();
      setActiveProviderId(saved.id);
      closeProviderForm();
      try {
        await api.aiChatCompletion(saved.id, [{ role: "user", content: "ping" }], 0);
        setTestResult({
          ok: true,
          message: `测通成功并已设为默认：${saved.name} · ${saved.model} 已正常响应`,
        });
        onToast?.("success", "API 连通测试成功，已设为默认模型");
      } catch (err) {
        setTestResult({
          ok: false,
          message: `已保存并设为默认，但连通失败：${errorDetail(err)}`,
        });
        onToast?.("error", "已保存配置，但连通测试失败，请检查 API Key / Base URL / 模型名");
      }
    } catch (err) {
      setErrorMsg(errorDetail(err));
    } finally {
      setSavingProvider(false);
      setTesting(false);
    }
  };

  const closeProviderForm = () => {
    setProviderFormOpen(false);
    setSetupHint(null);
    setEditingProviderId(null);
    setPulledModels([]);
  };

  const startEditProvider = (p: AiProvider) => {
    lanPresetSeqRef.current += 1;
    setTestResult(null);
    setErrorMsg(null);
    setEditingProviderId(p.id);
    setPName(p.name);
    setPType(p.providerType);
    setPBaseUrl(p.baseUrl);
    setPModel(p.model);
    setPApiKey("");
    setPIsDefault(p.isDefault);
    setPulledModels([]);
    setSetupHint(`正在编辑「${p.name}」：API Key 留空则保持原 Key 不变。`);
    setProviderFormOpen(true);
  };

  const handlePullModels = async () => {
    const base = pBaseUrl.trim();
    if (!base) {
      setErrorMsg("请先填写 Base URL，再点「拉取模型」");
      return;
    }
    setErrorMsg(null);
    setPullingModels(true);
    setPulledModels([]);
    try {
      const models = await listProviderModels(
        base,
        pApiKey || undefined,
        editingProviderId || undefined,
      );
      setPulledModels(models);
      setSetupHint(
        models.length > 0
          ? `已拉取到 ${models.length} 个模型，点选下方列表即可填入模型名。`
          : "未拉取到模型列表，请检查 Base URL、API Key 或服务端 /models 接口。",
      );
    } catch (err) {
      setErrorMsg(`拉取模型失败：${errorDetail(err)}`);
    } finally {
      setPullingModels(false);
    }
  };

  const handleSaveProvider = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSavingProvider(true);
    try {
      const saved = await api.saveAiProvider({
        ...(editingProviderId ? { id: editingProviderId } : {}),
        name: pName,
        providerType: pType,
        baseUrl: pBaseUrl,
        model: pModel,
        apiKey: pApiKey,
        isDefault: pIsDefault,
      });
      await refreshProviders();
      setActiveProviderId(saved.id);
      closeProviderForm();
      setPName("");
      setPBaseUrl("");
      setPModel("");
      setPApiKey("");
      setPIsDefault(true);
    } catch (err) {
      setErrorMsg(errorDetail(err));
    } finally {
      setSavingProvider(false);
    }
  };

  const handleDeleteProvider = async (id: string) => {
    try {
      await api.deleteAiProvider(id);
      await refreshProviders();
    } catch (err) {
      setErrorMsg(errorDetail(err));
    }
  };

  const handleTestConnection = async () => {
    const provider = providers.find((p) => p.id === activeProviderId) ?? providers[0];
    if (!provider) {
      setTestResult(null);
      setErrorMsg(
        isMobilePlatform
          ? "尚未配置模型：请点击「配置电脑上的 Ollama」，填入电脑上的局域网地址或订阅兼容网关。"
          : "尚未配置模型：请点击「一键配置本地 Ollama」，或填写订阅兼容网关。",
      );
      setProviderFormOpen(true);
      return;
    }
    setErrorMsg(null);
    setTesting(true);
    setTestResult(null);
    try {
      await api.aiChatCompletion(provider.id, [{ role: "user", content: "ping" }], 0);
      setTestResult({
        ok: true,
        message: `连通成功：${provider.name} · ${provider.model} 已正常响应`,
      });
    } catch (err) {
      setTestResult({ ok: false, message: `连通失败：${errorDetail(err)}` });
    } finally {
      setTesting(false);
    }
  };

  const handleNewConversation = async () => {
    setErrorMsg(null);
    try {
      const conv = await api.createAiConversation(
        selectedCourseId,
        harnessMode ? null : activeProviderId || null,
        `学习问答 ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`,
      );
      await refreshConversations();
      messagesEpochRef.current += 1;
      setActiveConvId(conv.id);
      setMessages([]);
      setLastMatchedTitles([]);
    } catch (err) {
      setErrorMsg(errorDetail(err));
    }
  };

  useEffect(() => {
    ensureStreamBridge();
    const initialStream = getActiveAiStreamSnapshot();
    if (initialStream) setStreamSnap(initialStream);
    const pendingErr = consumePendingStreamError();
    if (pendingErr) setErrorMsg(pendingErr);
    return subscribeAiPanelStore((event) => {
      if (event.type === "stream") {
        setStreamSnap(event.stream);
        return;
      }
      if (event.type === "error") {
        setErrorMsg(event.message);
        return;
      }
      if (event.convId !== activeConvIdRef.current) return;
      const inflight = inflightFetchRef.current;
      if (inflight && inflight.convId === event.convId) {
        inflight.messages.push(event.message);
      }
      setMessages((prev) =>
        prev.some((m) => m.id === event.message.id) ? prev : [...prev, event.message],
      );
    });
  }, []);

  const streamIdForClock = streamSnap?.streamId ?? null;
  useEffect(() => {
    if (!streamIdForClock) return;
    setClockNow(Date.now());
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [streamIdForClock]);

  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = messagesScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, streamingText, thinkingText, streamIdForClock, activeConvId]);

  const handleMessagesScroll = () => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Pause auto-scroll when the student is reading older turns; resume near the bottom.
    stickToBottomRef.current = distanceToBottom <= 80;
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    const text = prompt.trim();
    if (!text || sending || submittingHarness) return;

    if (harnessMode) {
      setErrorMsg(null);
      setSubmittingHarness(true);
      stickToBottomRef.current = true;
      try {
        const rag = useRag
          ? await api.buildAiRagContext(text, selectedCourseId, 5).catch(() => null)
          : null;
        const matchedTitles = rag?.matchedTitles ?? [];
        setLastMatchedTitles(matchedTitles);
        const mode = TEACHING_MODES.find((m) => m.id === teachingMode) ?? TEACHING_MODES[0];
        const ragParts: string[] = [];
        if (matchedTitles.length) {
          ragParts.push(`自动检索到的相关笔记标题：${matchedTitles.map((t) => `「${t}」`).join("、")}`);
        }
        if (rag?.contextText) {
          ragParts.push(`笔记片段摘要：\n${rag.contextText.slice(0, 1500)}`);
        }
        const questionMd = [
          text,
          "",
          "---",
          `讲解模式：【${mode.label}】${mode.desc}`,
          ...(ragParts.length ? ["", ...ragParts] : []),
        ].join("\n");
        const title = aiAnswerNoteTitle(text, "Harness 提问：", 36);
        const ok = onSendToHarness
          ? await onSendToHarness({
              courseId: selectedCourseId ?? (courses[0]?.id || null),
              title,
              questionMd,
              targetWorker: harnessTargetWorker || undefined,
            })
          : false;
        if (!ok) {
          setErrorMsg(aiSendFailedMessage(developer));
          return;
        }
        let convId = activeConvId;
        if (!convId) {
          const conv = await api.createAiConversation(selectedCourseId, null, title);
          convId = conv.id;
          activeConvIdRef.current = conv.id;
          messagesEpochRef.current += 1;
          setActiveConvId(conv.id);
          setMessages([]);
          void refreshConversations().catch((err) => setErrorMsg(errorDetail(err)));
        }
        const userMsg = await api.appendAiMessage(convId, "user", text);
        const workerLabel =
          HARNESS_WORKERS.find((w) => w.value === harnessTargetWorker)?.label ||
          harnessTargetWorker;
        const statusText = aiStatusText(developer, workerLabel);
        const statusMsg = await api.appendAiMessage(convId, "assistant", statusText);
        setMessages((prev) =>
          prev.some((m) => m.id === userMsg.id) ? prev : [...prev, userMsg, statusMsg],
        );
        setPrompt("");
      } catch (err) {
        setErrorMsg(errorDetail(err));
      } finally {
        setSubmittingHarness(false);
      }
      return;
    }

    const provider = providers.find((p) => p.id === activeProviderId) ?? providers[0];
    if (!provider) {
      setErrorMsg("请先配置一个 AI 模型后再提问");
      setProviderFormOpen(true);
      return;
    }

    setErrorMsg(null);
    setPrompt("");
    stickToBottomRef.current = true;
    const history = messages.slice(-6).map((m) => ({ role: m.role, content: m.contentMd }));
    void startAiStream({
      providerId: provider.id,
      courseId: selectedCourseId,
      convId: activeConvId,
      history,
      userText: text,
      useRag,
      teachingMode,
      onConversationCreated: (conv) => {
        activeConvIdRef.current = conv.id;
        messagesEpochRef.current += 1;
        setActiveConvId(conv.id);
        setMessages([]);
        setLastMatchedTitles([]);
        void refreshConversations().catch((err) => setErrorMsg(errorDetail(err)));
      },
      onRagTitles: (titles) => setLastMatchedTitles(titles),
    });
  };

  const targetCourseId = selectedCourseId ?? courses[0]?.id ?? "";
  const hasProvider = providers.length > 0;
  const harnessMode = activeProviderId === HARNESS_PROVIDER_ID;
  const canChat = hasProvider || harnessMode;
  const showUnconfigured = providersLoaded && !hasProvider && !harnessMode;
  const streamVisible =
    streamSnap !== null &&
    (activeConvId === null || streamSnap.convId === null || streamSnap.convId === activeConvId);
  const thinkingChars = Array.from(thinkingText).length;
  const thinkingSeconds = streamSnap
    ? Math.max(
        0,
        Math.floor((Math.max(clockNow, streamSnap.startedAt) - streamSnap.startedAt) / 1000),
      )
    : 0;

  const handleSaveFlashcardDraft = async () => {
    if (!flashcardDraft || !onSaveAsFlashcard || savingFlashcardDraft) return;
    const front = flashcardDraft.frontMd.trim();
    const back = flashcardDraft.backMd.trim();
    if (!front || !back) {
      setFlashcardDraftError("正面和背面都不能为空；可以只保留回答里最关键的一段。");
      return;
    }
    setFlashcardDraftError(null);
    setSavingFlashcardDraft(true);
    try {
      const ok = await onSaveAsFlashcard(flashcardDraft.courseId, front, back);
      if (ok) setFlashcardDraft(null);
    } finally {
      setSavingFlashcardDraft(false);
    }
  };

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="ai-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-600/10 text-violet-700">
            <SparkleIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 id="ai-heading" className="font-display text-lg font-bold leading-tight text-ink-900">
              AI 学习助教（自动关联本课笔记）
            </h2>
            <p className="mt-0.5 text-xs text-ink-400">
              {aiMode === "feynman"
                ? "费曼考官：费曼复述 / 错题变式 / 5 题闯关三种抽查模式，支持自带 AI 流式考官与 0 API 费免费网页 AI 双轨，考后一键补漏回流知识地图"
                : "自由问答：支持接入本地 Ollama（0 费用）或任意 OpenAI 兼容订阅网关，先检索相关笔记片段再提问"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {aiMode === "chat" && (
            <button
              type="button"
              data-testid="ai-toggle-harness"
              onClick={() => {
                if (harnessMode) {
                  setActiveProviderId(providers[0]?.id ?? "");
                  setTestResult(null);
                } else {
                  setActiveProviderId(HARNESS_PROVIDER_ID);
                  setProviderFormOpen(false);
                  setSetupHint(null);
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-600/25 bg-emerald-500/[0.07] px-2.5 py-1.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-500/[0.14]"
            >
              <ArrowUpRightIcon className="h-3.5 w-3.5" />
              {harnessMode ? "切回模型问答" : aiModeToggleLabel(developer)}
            </button>
          )}
          {hasProvider && (
            <>
              <button
                type="button"
                onClick={() => {
                  if (providerFormOpen) {
                    closeProviderForm();
                  } else {
                    setSetupHint(null);
                    setProviderFormOpen(true);
                  }
                }}
                className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-ink-900/[0.04]"
              >
                {providerFormOpen ? "收起配置" : "配置模型 / 网关"}
              </button>
              {aiMode === "chat" && (
                <button
                  type="button"
                  onClick={() => void handleNewConversation()}
                  className="btn-primary !px-3 !py-1.5 text-xs"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  新对话
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* v2.0 Batch 2：AI 助教顶部分段切换 自由问答 | 费曼考官（不新增顶栏主 Tab） */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="AI 助教模式"
          data-testid="ai-mode-switch"
          className="inline-flex gap-0.5 rounded-xl border border-ink-900/10 bg-paper-50/80 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={aiMode === "chat"}
            data-testid="ai-mode-chat"
            onClick={() => setAiMode("chat")}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition [@media(pointer:coarse)]:min-h-[44px] ${
              aiMode === "chat"
                ? "bg-ink-900 text-paper-50 shadow-sm"
                : "text-ink-600 hover:bg-ink-900/[0.05] hover:text-ink-900"
            }`}
          >
            <SparkleIcon className="h-3.5 w-3.5" />
            自由问答
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={aiMode === "feynman"}
            data-testid="ai-mode-feynman"
            onClick={() => setAiMode("feynman")}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition [@media(pointer:coarse)]:min-h-[44px] ${
              aiMode === "feynman"
                ? "bg-violet-600 text-white shadow-sm"
                : "text-ink-600 hover:bg-violet-600/[0.07] hover:text-violet-800"
            }`}
          >
            🎓 费曼考官
          </button>
        </div>
        <span className="text-meta text-ink-400">
          {aiMode === "feynman"
            ? "先选薄弱点或自定义主题 → 双通道开考 → 评分 + 补漏卡一键回流"
            : "基于本课笔记 RAG 问答，可随时切到费曼考官做抽查"}
        </span>
      </div>

      {aiMode === "chat" && (providerFormOpen || showUnconfigured) && (
        <div
          data-testid="ai-quickstart-cards"
          className="mt-4 rounded-2xl border border-violet-500/20 bg-violet-600/[0.04] p-3"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <p className="text-xs font-bold text-ink-900">3 秒选择适合你的 AI 方案</p>
            <span className="text-meta text-ink-400">三种方案任选其一，也可在下方手动填写</span>
          </div>
          <div className="mt-2.5 grid gap-2 md:grid-cols-3">
            <div
              data-testid="ai-quickstart-free"
              className="flex flex-col justify-between rounded-xl border border-emerald-600/20 bg-paper-50/80 p-2.5"
            >
              <div>
                <p className="text-xs font-bold text-emerald-800">① 0 费用免 API</p>
                <p className="mt-1 text-meta leading-relaxed text-ink-500">
                  免费网页 AI / 费曼考官免 API 模式，无需申请 Key，零费用可用
                </p>
              </div>
              <button
                type="button"
                data-testid="ai-quickstart-free-btn"
                onClick={() => {
                  setAiMode("feynman");
                  onToast?.("info", "已切到费曼考官免 API 模式：无需申请 Key，零费用可用");
                }}
                className="mt-2 inline-flex w-full items-center justify-center rounded-lg border border-emerald-600/30 bg-emerald-600/10 px-2.5 py-1.5 text-meta font-semibold text-emerald-800 transition hover:bg-emerald-600/20"
              >
                切到费曼考官免 API 模式
              </button>
            </div>

            <div
              data-testid="ai-quickstart-ollama"
              className="flex flex-col rounded-xl border border-violet-500/20 bg-paper-50/80 p-2.5"
            >
              <p className="text-xs font-bold text-violet-800">② 本机 / 局域网免费离线</p>
              <p className="mt-1 text-meta leading-relaxed text-ink-500">
                Ollama 一键探测，0 费用，笔记不出本机 / 局域网
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="ai-ollama-probe"
                  disabled={ollamaProbe.status === "probing"}
                  onClick={() => void handleProbeOllama()}
                  className="inline-flex items-center gap-1 rounded-lg border border-violet-500/30 bg-violet-600/10 px-2.5 py-1.5 text-meta font-semibold text-violet-800 transition hover:bg-violet-600/20 disabled:opacity-60"
                >
                  {ollamaProbe.status === "probing" ? (
                    <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  {ollamaProbe.status === "probing" ? "探测中…" : "一键探测 Ollama"}
                </button>
                {ollamaProbe.status === "ok" && (
                  <>
                    <select
                      data-testid="ai-ollama-models"
                      value={pModel}
                      onChange={(e) => setPModel(e.target.value)}
                      aria-label="选择 Ollama 模型"
                      className="field min-w-0 flex-1 !py-1 font-mono text-meta"
                    >
                      {ollamaProbe.models.map((model) => (
                        <option key={model} value={model}>
                          {model}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      data-testid="ai-ollama-save-default"
                      disabled={savingProvider}
                      onClick={() => void handleQuickSaveOllamaDefault()}
                      className="rounded-lg bg-violet-600 px-2.5 py-1.5 text-meta font-semibold text-white transition hover:bg-violet-700 disabled:opacity-60"
                    >
                      {savingProvider ? "保存中…" : "一键保存为默认"}
                    </button>
                  </>
                )}
              </div>
              {ollamaProbe.message && (
                <p
                  data-testid="ai-ollama-probe-status"
                  className={`mt-1.5 text-meta leading-relaxed ${
                    ollamaProbe.status === "ok"
                      ? "text-emerald-700"
                      : ollamaProbe.status === "error" || ollamaProbe.status === "empty"
                        ? "text-amber-800"
                        : "text-ink-500"
                  }`}
                >
                  {ollamaProbe.message}
                </p>
              )}
              {ollamaProbe.status === "error" && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-meta text-ink-400">
                    安装后执行 ollama serve，并先 ollama pull qwen2.5:7b
                  </span>
                  <button
                    type="button"
                    data-testid="ai-ollama-download"
                    onClick={() => {
                      if (onOpenWebUrl) onOpenWebUrl("https://ollama.com/download", "Ollama 下载与安装", true);
                      else void api.openExternalUrl("https://ollama.com/download").catch(() => undefined);
                    }}
                    className="text-meta font-semibold text-violet-700 underline decoration-dotted underline-offset-2"
                  >
                    打开下载页
                  </button>
                </div>
              )}
            </div>

            <div
              data-testid="ai-quickstart-api"
              className="flex flex-col justify-between rounded-xl border border-amber-500/25 bg-paper-50/80 p-2.5"
            >
              <div>
                <p className="text-xs font-bold text-amber-800">③ API 密钥直连</p>
                <p className="mt-1 text-meta leading-relaxed text-ink-500">
                  已有 API Key：选一个厂商预设，表单旁会附上指引，可一键「测通并设为默认」
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {MODEL_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`ai-quickstart-preset-${preset.id}`}
                      onClick={() => openPresetForm(preset.id)}
                      className="rounded-md border border-amber-500/25 bg-amber-500/10 px-2 py-1 text-meta font-semibold text-amber-900 hover:bg-amber-500/20"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {providerFormOpen && (
        <form
          onSubmit={(e) => void handleSaveProvider(e)}
          className="mt-4 animate-fade-up space-y-3 rounded-2xl border border-ink-900/10 bg-paper-50/70 p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-700">
              {editingProviderId ? "编辑模型接入" : providers.length === 0 ? "配置模型接入" : "添加或更新模型接入"}
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-testid="ai-preset-ollama"
                onClick={() => applyPreset("ollama")}
                className="rounded-md border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-medium text-ink-600 hover:bg-ink-900/[0.04]"
              >
                填入{isMobilePlatform ? "电脑上的" : "本地"} Ollama
              </button>
              <button
                type="button"
                data-testid="ai-preset-gateway"
                onClick={() => applyPreset("gateway")}
                className="rounded-md border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-medium text-ink-600 hover:bg-ink-900/[0.04]"
              >
                填入订阅兼容网关
              </button>
              {MODEL_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`ai-preset-${preset.id}`}
                  onClick={() => applyPreset(preset.id)}
                  className="rounded-md border border-violet-500/20 bg-violet-600/[0.05] px-2 py-1 text-meta font-medium text-violet-700 hover:bg-violet-600/[0.12]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {setupHint && (
            <p className="rounded-lg border border-violet-500/25 bg-violet-600/[0.06] px-2.5 py-2 text-meta leading-relaxed text-violet-800">
              {setupHint}
            </p>
          )}

          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              value={pName}
              onChange={(e) => setPName(e.target.value)}
              placeholder="配置名称（如：本地 Ollama / 订阅网关）"
              className="field text-xs"
            />
            <div className="flex gap-1.5">
              <input
                type="text"
                value={pModel}
                onChange={(e) => setPModel(e.target.value)}
                placeholder="模型名（如：qwen2.5:7b 或 gpt-4o-mini）"
                className="field min-w-0 flex-1 font-mono text-xs"
              />
              <button
                type="button"
                data-testid="ai-pull-models"
                onClick={() => void handlePullModels()}
                disabled={pullingModels || !pBaseUrl.trim()}
                title="从 Base URL 拉取可用模型列表，点选即可填入模型名"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1.5 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {pullingModels ? (
                  <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshIcon className="h-3.5 w-3.5" />
                )}
                {pullingModels ? "拉取中…" : "拉取模型"}
              </button>
            </div>
          </div>
          {pulledModels.length > 0 && (
            <label className="block">
              <span className="text-meta font-semibold text-ink-600">
                拉取到的模型（点选填入上方「模型名」）
              </span>
              <select
                data-testid="ai-model-suggestions"
                value={pulledModels.includes(pModel) ? pModel : ""}
                onChange={(e) => setPModel(e.target.value)}
                className="field mt-1 font-mono text-xs"
              >
                <option value="">选择模型 ID…</option>
                {pulledModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              value={pBaseUrl}
              onChange={(e) => setPBaseUrl(e.target.value)}
              placeholder={
                pType === "ollama" && isMobilePlatform
                  ? "Base URL（如：http://192.168.1.20:11434/v1）"
                  : pType === "ollama"
                    ? "Base URL（如：http://localhost:11434/v1）"
                    : "Base URL（如：https://your-gateway.example/v1）"
              }
              className="field font-mono text-xs"
            />
            <input
              type="password"
              value={pApiKey}
              onChange={(e) => setPApiKey(e.target.value)}
              placeholder="API Key（Ollama 可留空或填 ollama）"
              className="field font-mono text-xs"
            />
          </div>

          {isMobilePlatform && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-400/10 px-2.5 py-2 text-meta leading-relaxed text-amber-800">
              平板 / 手机上的 localhost 指向本机，连不到电脑上的 Ollama。请填写电脑的局域网 IP
              （如 http://192.168.1.20:11434/v1），并确认电脑已启动 Ollama 且允许局域网访问。
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-ink-600">
              <input
                type="checkbox"
                checked={pIsDefault}
                onChange={(e) => setPIsDefault(e.target.checked)}
              />
              设为默认模型
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="ai-save-test-default"
                disabled={savingProvider || testing}
                onClick={() => void handleTestAndSaveDefault()}
                title="保存当前配置并设为默认模型，随后发送一条 ping 测试连通性"
                className="rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1.5 text-meta font-semibold text-ocean-800 transition hover:bg-ocean-500/20 disabled:opacity-60"
              >
                {testing ? "测通中…" : "测通并设为默认"}
              </button>
              <button
                type="button"
                onClick={closeProviderForm}
                className="btn-ghost !px-3 !py-1 text-xs"
              >
                <XIcon className="h-3.5 w-3.5" />
                取消
              </button>
              <button type="submit" disabled={savingProvider} className="btn-primary !px-3 !py-1 text-xs">
                {savingProvider ? "保存中…" : "保存配置"}
              </button>
            </div>
          </div>

          {providers.length > 0 && (
            <div className="flex flex-wrap gap-1.5 border-t border-ink-900/10 pt-2.5">
              {providers.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1 text-meta text-ink-700"
                >
                  <button
                    type="button"
                    onClick={() => setActiveProviderId(p.id)}
                    className={activeProviderId === p.id ? "font-bold text-violet-700" : ""}
                  >
                    {p.name} ({p.model})
                  </button>
                  <button
                    type="button"
                    data-testid={`ai-edit-provider-${p.id}`}
                    onClick={() => startEditProvider(p)}
                    className="inline-flex items-center gap-0.5 text-violet-700 hover:underline"
                    title="编辑此配置（API Key 留空保持原 Key）"
                  >
                    <PenLineIcon className="h-3 w-3" />
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteProvider(p.id)}
                    className="text-ink-400 hover:text-vermilion-600"
                    title="删除配置"
                  >
                    <TrashIcon className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </form>
      )}

      {aiMode === "feynman" ? (
        <FeynmanExaminerPanel
          courses={courses}
          selectedCourseId={selectedCourseId}
          notes={notes}
          flashcards={flashcards}
          documents={documents}
          seed={feynmanSeed}
          providers={providers}
          activeProviderId={activeProviderId}
          onSelectProvider={(id) => {
            setActiveProviderId(id);
            setTestResult(null);
          }}
          onTestConnection={() => void handleTestConnection()}
          testingConnection={testing}
          testResult={testResult}
          onOpenProviderForm={() => {
            setSetupHint(null);
            setProviderFormOpen(true);
          }}
          onSaveAsNote={onSaveAsNote}
          onSaveAsFlashcard={onSaveAsFlashcard}
          onOpenWebUrl={onOpenWebUrl}
          onToast={onToast}
        />
      ) : (
        <>
      {(hasProvider || harnessMode) && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-900/10 bg-paper-50/55 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {hasProvider ? (
              <>
                <span className="font-semibold text-ink-500">当前模型：</span>
                <select
                  value={activeProviderId}
                  onChange={(e) => {
                    setActiveProviderId(e.target.value);
                    setTestResult(null);
                  }}
                  className="field !py-1 text-xs"
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.model}
                    </option>
                  ))}
                  <option value={HARNESS_PROVIDER_ID}>
                    {aiQueueOptionLabel(developer)}
                  </option>
                </select>
              </>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-600/25 bg-emerald-500/[0.08] px-2.5 py-1 font-semibold text-emerald-800">
                <ArrowUpRightIcon className="h-3.5 w-3.5" />
                {aiQueueOptionLabel(developer)}
              </span>
            )}
            {harnessMode && (
              <label className="inline-flex items-center gap-1.5">
                <span className="font-semibold text-ink-500">目标 Worker：</span>
                <select
                  data-testid="ai-harness-worker"
                  value={harnessTargetWorker}
                  onChange={(e) => setHarnessTargetWorker(e.target.value)}
                  className="field !py-1 text-xs"
                >
                  {HARNESS_WORKERS.map((w) => (
                    <option key={w.value} value={w.value}>
                      {w.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!harnessMode && (
              <button
                type="button"
                onClick={() => void handleTestConnection()}
                disabled={testing}
                className="inline-flex items-center gap-1 rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
              >
                {testing ? (
                  <LoaderIcon className="h-3 w-3 animate-spin" />
                ) : (
                  <CheckIcon className="h-3 w-3 text-emerald-600" />
                )}
                {testing ? "测试中…" : "测试连通性"}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="讲解模式"
              className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-ink-900/10 bg-paper-50/80 p-0.5"
            >
              {TEACHING_MODES.map((m) => {
                const active = teachingMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    title={m.desc}
                    onClick={() => setTeachingMode(m.id)}
                    className={`rounded-md px-2 py-0.5 text-meta font-medium transition ${
                      active
                        ? "bg-ink-900 text-paper-50 shadow-sm"
                        : "text-ink-600 hover:text-ink-900"
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-ink-600">
              <input
                type="checkbox"
                checked={useRag}
                onChange={(e) => setUseRag(e.target.checked)}
              />
              <SearchIcon className="h-3.5 w-3.5 text-amber-600" />
              自动关联相关笔记
            </label>
          </div>
        </div>
      )}

      {hasProvider && !harnessMode && testResult && (
        <p
          className={`mt-2 rounded-lg border px-3 py-2 text-xs ${
            testResult.ok
              ? "border-emerald-600/25 bg-emerald-500/[0.08] text-emerald-800"
              : "border-vermilion-500/25 bg-vermilion-500/[0.08] text-vermilion-700"
          }`}
        >
          {testResult.message}
        </p>
      )}

      {showUnconfigured && (
        <div
          data-testid="ai-unconfigured"
          className="mt-4 rounded-2xl border border-dashed border-violet-500/30 bg-violet-600/[0.05] p-4"
        >
          <p className="font-display text-card-title font-bold text-ink-900">
            先接一个模型，就能开始提问
          </p>
          <p className="mt-1 text-body leading-relaxed text-ink-500">
            {isMobilePlatform
              ? "推荐用电脑上的 Ollama（0 费用，笔记不出局域网），也可以填订阅兼容网关。"
              : "推荐本地 Ollama（0 费用，笔记不出本机），也可以填任意 OpenAI 兼容网关。"}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="ai-setup-ollama"
              onClick={() => openPresetForm("ollama")}
              className="btn-primary !px-3.5 !py-2 text-xs"
            >
              {isMobilePlatform ? "配置电脑上的 Ollama" : "一键配置本地 Ollama"}
            </button>
            <button
              type="button"
              data-testid="ai-setup-gateway"
              onClick={() => openPresetForm("gateway")}
              className="btn-secondary !px-3.5 !py-2 text-xs"
            >
              我有网关地址
            </button>
          </div>

          <div className="mt-4">
            <p className="text-meta font-semibold uppercase tracking-[0.12em] text-ink-400">
              它能帮你做什么 · 示例
            </p>
            <ul className="mt-2 space-y-2">
              {AI_EXAMPLES.map((ex) => (
                <li
                  key={ex.tag}
                  className="rounded-xl border border-ink-900/10 bg-paper-50/70 px-3 py-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="chip border-violet-500/25 bg-violet-600/10 text-violet-700">
                      {ex.tag}
                    </span>
                    <span className="text-body font-medium text-ink-800">{ex.q}</span>
                  </div>
                  <p className="mt-1 text-meta leading-relaxed text-ink-500">{ex.a}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {conversations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {conversations.slice(0, 6).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                activeConvIdRef.current = c.id;
                setActiveConvId(c.id);
              }}
              className={`rounded-lg border px-2.5 py-1 text-meta font-medium transition ${
                activeConvId === c.id
                  ? "border-violet-500/30 bg-violet-600/10 text-violet-700"
                  : "border-ink-900/10 bg-paper-50/60 text-ink-500 hover:text-ink-800"
              }`}
            >
              {c.title}
            </button>
          ))}
        </div>
      )}

      {lastMatchedTitles.length > 0 && (
        <p className="mt-2 text-meta text-emerald-700">
          已自动关联 {lastMatchedTitles.length} 篇相关笔记：
          {lastMatchedTitles.map((t) => `「${t}」`).join("、")}
        </p>
      )}

      {(canChat || messages.length > 0 || sending) && (
      <div
        ref={messagesScrollRef}
        onScroll={handleMessagesScroll}
        data-testid="ai-messages-scroll"
        className="mt-3 max-h-[min(68vh,640px)] min-h-[260px] space-y-2.5 overflow-y-auto rounded-2xl border border-ink-900/10 bg-paper-50/50 p-3"
      >
        {messages.length === 0 ? (
          <p className="py-8 text-center text-body text-ink-400">
            输入你的问题，AI 将自动结合相关笔记片段为你解答。
          </p>
        ) : (
          messages.map((m, idx) => {
            const prevUser =
              m.role === "assistant"
                ? [...messages.slice(0, idx)].reverse().find((x) => x.role === "user")
                : undefined;
            const prevUserQuestion = prevUser?.contentMd.trim() ?? "";
            const isHarnessStatus =
              m.contentMd.startsWith("已放入 Harness 待整理队列") ||
              m.contentMd.startsWith("已加入待整理队列");
            return (
              <div
                key={m.id}
                className={`rounded-xl p-3 text-xs leading-relaxed ${
                  m.role === "user"
                    ? "ml-8 border border-ocean-500/20 bg-ocean-500/[0.07] text-ink-900"
                    : "mr-4 border border-ink-900/10 bg-paper-50 text-ink-800"
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-2 text-meta font-bold uppercase tracking-wider text-ink-400">
                  <span>{m.role === "user" ? "你" : isHarnessStatus ? aiStatusRoleLabel(developer) : "AI 助教"}</span>
                  {m.role === "assistant" && targetCourseId && !isHarnessStatus && (
                    <div className="flex items-center gap-2.5">
                      {onSaveAsFlashcard && (
                        <button
                          type="button"
                          onClick={() => {
                            setFlashcardDraftError(null);
                            const fullBackMd = m.contentMd;
                            // NF-058: default front = the asked question (cleaned),
                            // default back = a distilled key-point excerpt of the answer.
                            const front = aiAnswerNoteTitle(prevUserQuestion || fullBackMd, "", 80);
                            setFlashcardDraft({
                              courseId: targetCourseId,
                              frontMd: front,
                              backMd: distillAiFlashcardAnswer(fullBackMd) || fullBackMd,
                              fullBackMd,
                            });
                          }}
                          title="先整理成一张可编辑的闪卡，确认后再保存"
                          className="font-semibold text-violet-700 hover:underline"
                        >
                          转为闪卡
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void onSaveAsNote(
                            targetCourseId,
                            // The student's own question names the note better than
                            // the model's first step heading ("## 1. 求特征值") or a
                            // generic "## 题目"; fall back to the answer when empty.
                            aiAnswerNoteTitle(prevUserQuestion || m.contentMd, "AI 解答：", 48),
                            m.contentMd,
                          )
                        }
                        className="font-semibold text-ocean-600 hover:underline"
                      >
                        存为笔记
                      </button>
                      {onSendToHarness && (
                        <button
                          type="button"
                          data-testid="ai-send-harness"
                          onClick={() =>
                            void onSendToHarness({
                              courseId: targetCourseId,
                              title: aiAnswerNoteTitle(
                                prevUserQuestion || m.contentMd,
                                "Harness 整理：",
                                36,
                              ),
                              questionMd: prevUserQuestion || m.contentMd,
                              targetWorker: harnessTargetWorker || undefined,
                            })
                          }
                          title={aiSendTitle(developer)}
                          className="font-semibold text-emerald-700 hover:underline"
                        >
                          {aiSendLabel(developer)}
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {m.role === "assistant" ? (
                  // NF-066: AI 回答是完整 Markdown（## 标题、- 列表、表格、\[...\] 公式），
                  // 用与笔记一致的块级渲染；此前只有行内 RichText，源码标记会原样露出。
                  <MarkdownBody
                    markdown={m.contentMd}
                    expanded
                    className="text-xs leading-relaxed text-ink-800"
                  />
                ) : (
                  <div className="whitespace-pre-wrap break-words leading-relaxed">
                    {m.contentMd}
                  </div>
                )}
              </div>
            );
          })
        )}
        {streamVisible && (
          <div
            data-testid="ai-streaming-bubble"
            className="mr-4 rounded-xl border border-violet-500/20 bg-paper-50 p-3 text-xs leading-relaxed text-ink-800"
          >
            <div className="mb-1 flex flex-wrap items-center gap-1.5 text-meta font-bold uppercase tracking-wider text-violet-600">
              <LoaderIcon className="h-3 w-3 animate-spin" />
              <span>
                {streamingText
                  ? "AI 助教 · 正在生成"
                  : thinkingText
                    ? `AI 助教 · 深度思考中（已思考 ${thinkingChars} 字，${thinkingSeconds} 秒）…`
                    : "AI 助教 · 正在生成"}
              </span>
            </div>
            {thinkingText && (
              <details
                data-testid="ai-thinking-details"
                className="mb-2 rounded-lg border border-ink-900/10 bg-paper-50/70 px-2.5 py-1.5"
              >
                <summary className="cursor-pointer select-none text-meta font-semibold text-ink-500">
                  思考过程摘要（{thinkingChars} 字）
                </summary>
                <div className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-meta leading-relaxed text-ink-500">
                  {thinkingText}
                </div>
              </details>
            )}
            <div className="break-words leading-relaxed">
              {streamingText ? (
                <MarkdownBody
                  markdown={streamingText}
                  expanded
                  className="text-xs leading-relaxed text-ink-800"
                />
              ) : thinkingText ? (
                "模型正在深度思考，请稍候…"
              ) : (
                "正在连接模型并检索上下文…"
              )}
            </div>
          </div>
        )}
      </div>
      )}

      {errorMsg && (
        <p className="mt-2 rounded-lg border border-vermilion-500/20 bg-vermilion-500/10 px-3 py-2 text-xs text-vermilion-700">
          {errorMsg}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((qp) => (
          <button
            key={qp.label}
            type="button"
            disabled={sending || !canChat}
            onClick={() => setPrompt(qp.text)}
            title={canChat ? undefined : "配置模型后可用"}
            className="rounded-lg border border-ink-900/10 bg-paper-50/70 px-2.5 py-1 text-meta font-medium text-ink-600 transition hover:border-violet-500/30 hover:text-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {qp.label}
          </button>
        ))}
      </div>

      <form onSubmit={(e) => void handleSend(e)} className="mt-2 flex gap-2">
        <input
          ref={promptInputRef}
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={!canChat}
          aria-label="向 AI 助教提问"
          placeholder={
            harnessMode
              ? aiHarnessPlaceholder(developer)
              : hasProvider
                ? "例如：帮我总结二叉树层序遍历的要点，或出 3 道自测题…"
                : "配置模型后即可在这里提问"
          }
          className="field flex-1 text-xs"
        />
        <button
          type="submit"
          disabled={sending || submittingHarness || !prompt.trim() || !canChat}
          className="btn-primary shrink-0 !px-4 !py-2 text-xs"
        >
          {(sending || submittingHarness) && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
          {harnessMode
            ? submittingHarness
              ? "提交中…"
              : aiSendSubmitLabel(developer)
            : sending
              ? "思考中…"
              : "发送"}
        </button>
      </form>
      <p className="mt-1.5 text-meta leading-relaxed text-ink-400">
        {harnessMode
          ? aiHarnessHint(developer)
          : !hasProvider
            ? "配置后可选择本地 Ollama（0 费用、内容不出本机）或订阅网关（仅发送检索到的笔记片段）。"
            : isLocalModelEndpoint(
                  (providers.find((p) => p.id === activeProviderId) ?? providers[0]).providerType,
                  (providers.find((p) => p.id === activeProviderId) ?? providers[0]).baseUrl,
                )
              ? "当前使用本地 Ollama：检索到的笔记片段仅在本机处理，不会离开设备。"
              : "隐私提示：提问时会将检索到的相关笔记片段发送给当前所选的模型服务。"}
      </p>
        </>
      )}

      {flashcardDraft && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-4 backdrop-blur-sm sm:items-center"
          onClick={() => {
            if (!savingFlashcardDraft) setFlashcardDraft(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-flashcard-draft-title"
            data-testid="ai-flashcard-dialog"
            className="w-full max-w-xl rounded-2xl border border-ink-900/15 bg-paper-50 p-4 shadow-lift sm:p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3
                  id="ai-flashcard-draft-title"
                  className="font-display text-base font-bold text-ink-900"
                >
                  保存为闪卡前，先改一改
                </h3>
                <p className="mt-0.5 text-meta leading-relaxed text-ink-500">
                  正面是问题、背面是答案。把回答里不相关的部分删掉，只留最值得记的一条，复习时更省力。
                </p>
              </div>
              <button
                type="button"
                disabled={savingFlashcardDraft}
                onClick={() => setFlashcardDraft(null)}
                className="min-h-[32px] shrink-0 whitespace-nowrap rounded-lg px-2.5 text-xs font-semibold text-ink-500 hover:bg-ink-900/[0.06] disabled:opacity-50"
              >
                取消
              </button>
            </div>

            <div className="mt-3 space-y-3">
              <label className="block">
                <span className="text-meta font-bold text-ink-600">正面 · 问题</span>
                <textarea
                  data-testid="ai-flashcard-front"
                  value={flashcardDraft.frontMd}
                  onChange={(e) => {
                    const value = e.target.value;
                    setFlashcardDraft((draft) => (draft ? { ...draft, frontMd: value } : draft));
                  }}
                  rows={2}
                  className="field mt-1 w-full resize-y text-xs leading-relaxed"
                  placeholder="例如：矩阵的秩是什么？"
                />
              </label>
              <label className="block">
                <span className="text-meta font-bold text-ink-600">背面 · 答案</span>
                <textarea
                  data-testid="ai-flashcard-back"
                  value={flashcardDraft.backMd}
                  onChange={(e) => {
                    const value = e.target.value;
                    setFlashcardDraft((draft) => (draft ? { ...draft, backMd: value } : draft));
                  }}
                  rows={9}
                  className="field mt-1 w-full resize-y text-xs leading-relaxed"
                  placeholder="保留回答里的关键结论与公式"
                />
                {flashcardDraft.backMd !== flashcardDraft.fullBackMd.trim() && (
                  <button
                    type="button"
                    onClick={() =>
                      setFlashcardDraft((draft) =>
                        draft ? { ...draft, backMd: draft.fullBackMd } : draft,
                      )
                    }
                    className="mt-1 text-meta font-semibold text-violet-700 hover:underline"
                  >
                    恢复完整回答（{Array.from(flashcardDraft.fullBackMd.trim()).length} 字）
                  </button>
                )}
              </label>
              <p className="text-meta text-ink-400">
                支持最简 Markdown：<code>- </code>列表、<code>**加粗**</code>、<code>$公式$</code>。
              </p>
            </div>

            {flashcardDraftError && (
              <p
                role="alert"
                className="mt-3 rounded-lg border border-vermilion-500/20 bg-vermilion-500/10 px-3 py-2 text-xs text-vermilion-700"
              >
                {flashcardDraftError}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingFlashcardDraft}
                onClick={() => setFlashcardDraft(null)}
                className="btn-ghost !px-4 !py-2 text-xs"
              >
                再想想
              </button>
              <button
                type="button"
                data-testid="ai-flashcard-save"
                disabled={savingFlashcardDraft}
                onClick={() => void handleSaveFlashcardDraft()}
                className="btn-primary shrink-0 whitespace-nowrap !px-5 !py-2 text-xs"
              >
                {savingFlashcardDraft ? "保存中…" : "保存为闪卡"}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
