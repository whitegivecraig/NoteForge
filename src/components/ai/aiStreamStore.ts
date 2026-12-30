import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { api, type AiConversation, type AiMessage, type AiStreamEvent } from "../../lib/api";
import { errorDetail } from "../../lib/format";

export const HARNESS_PROVIDER_ID = "__harness__";
export const HARNESS_WORKERS: Array<{ value: string; label: string }> = [
  { value: "", label: "任意 Harness" },
  { value: "workbuddy", label: "workbuddy" },
  { value: "claude-code", label: "claude-code" },
  { value: "gemini-cli", label: "gemini-cli" },
  { value: "codex", label: "codex" },
  { value: "cursor", label: "cursor" },
];
export type ModelPresetId = "deepseek" | "openrouter" | "bailian" | "siliconflow";
export const MODEL_PRESETS: Array<{
  id: ModelPresetId;
  label: string;
  name: string;
  baseUrl: string;
  model: string;
}> = [
  {
    id: "deepseek",
    label: "DeepSeek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "",
  },
  {
    id: "bailian",
    label: "阿里百炼",
    name: "阿里百炼",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    name: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "",
  },
];

export type AiTeachingMode = "guided" | "socratic" | "direct" | "summary" | "lecture";

export const TEACHING_MODES: Array<{
  id: AiTeachingMode;
  label: string;
  desc: string;
  prompt: string;
}> = [
  {
    id: "guided",
    label: "分步解题",
    desc: "先讲题目信号与动机，每步标依据，禁止空降“注意到”",
    prompt: [
      "讲解风格：【分步解题】（严格贴合人类学习曲线）",
      "1. 禁止空降“注意到…”“易得…”“不妨构造…”，凡是用到变形、换元、构造或冷门定理，必须先交代动机：题干里的什么信号让你想到它。",
      "2. 按以下 5 步组织解答（概念题可适当合并，但保留“直觉→推导→迁移”）：",
      "   - **看题抓信号**：指出题目里最关键的 1~2 个结构特征；",
      "   - **直觉与试错**：先说普通人最容易试的办法，卡在哪里；",
      "   - **关键破局**：说明为什么要换这一步思路；",
      "   - **严谨推导**：写出清晰、可复现的中间步骤；每个关键等号 `=`、变形、极限号 `→` 或关键推理节点必须用简短标签标明依据（数学标定理/变换如【洛必达】【等价替换】【泰勒2阶】；理工科标定律与前提如【KCL】【换路定则】【边界条件】；医农科标机制/规律/原则如【病理生理】【元素移动性】【临床指南】；文科标原理/史料/文本依据如【马原原理】【概念界定】【排除法】），不许只写结果不交代来源；",
      "   - **迁移与易错点**：浓缩成一句“看到 X → 想到 Y”，并点出 1 个常见坑。",
    ].join("\n"),
  },
  {
    id: "socratic",
    label: "苏格拉底追问",
    desc: "不直接剧透答案，一步一提示等你思考",
    prompt: [
      "讲解风格：【苏格拉底追问】（优先保护思考过程）",
      "1. 不要一次性给出完整解法和最终答案，除非学生明确要求“直接看答案/给完整解答”。",
      "2. 每轮只做三件事：肯定学生已经走对的部分（如果有）→ 点出当前唯一卡点 → 给 1 个很小的引导问题或微提示，让学生自己迈出下一步。",
      "3. 禁止使用“注意到…”“显然…”等跳过思考链条的表述。",
      "4. 当学生卡住两次或主动要求答案时，再按“信号 → 动机 → 推导（每步标明依据） → 复盘”给出完整解答。",
    ].join("\n"),
  },
  {
    id: "summary",
    label: "闪卡总结",
    desc: "把零散闪卡织成知识网，修补烂卡并出辨析自检",
    prompt: [
      "讲解风格：【闪卡总结】（目标：把零散记忆织成网，禁止逐条复读重写）",
      "1. **盘点主线与缺口**：先用 2~3 句话点出这组知识点围绕的核心问题，并明确指出缺少了哪个前置概念或易断环节。",
      "2. **织成知识网**：按前置依赖、因果链或对比表串联各条内容，并在连线上标明关系依据（如【推导】【前提】【易混对比】）。",
      "3. **修补死记硬背卡**：指出只给结论没给触发条件/由来的条目，补成“看到什么信号 → 依据什么 → 得到什么”。",
      "4. **最小辨析自检**：针对最容易混淆的 1~2 个边界，给出 2 道短辨析/判断小问题检验是否真懂。",
    ].join("\n"),
  },
  {
    id: "lecture",
    label: "专题讲课",
    desc: "从痛点与直觉切入，逐步建立新概念手感",
    prompt: [
      "讲解风格：【专题讲课】（目标：从零建立新概念手感，禁止一上来甩教科书定义）",
      "1. **痛点引入**：先用一个“用旧工具搞不定”的具体小场景说明为什么要引入这个概念。",
      "2. **最小直觉 / 类比**：用极简例子（如 2 维/2 个数字或生活画面）建立手感，并主动点出该类比在什么条件下失效。",
      "3. **正式定义与拆件**：再给出严谨定义/公式，逐个解释每个条件和符号为什么必须存在（删掉它会出什么反例）。",
      "4. **易混对比 + 反例**：与最易混淆的旧概念做对比，并给 1 个“长得像其实不是”的反例。",
      "5. **微练习与钩子**：出 1 道入门微练习，最后留一句衔接下一节的钩子问题。",
    ].join("\n"),
  },
  {
    id: "direct",
    label: "直接解答",
    desc: "完整严谨推导，适合对答案与快刷",
    prompt:
      "讲解风格：【直接解答】直接给出完整、严谨、结构清晰的解答与结论；关键等号 `=` / 变形须简短标明所用方法或定理（如【洛必达】【泰勒2阶】），并交代关键技巧的触发条件，避免毫无来源地跳步。",
  },
];

export function buildTeachingSystemPrompt(mode: AiTeachingMode, ragContext: string): string {
  const modePrompt = TEACHING_MODES.find((m) => m.id === mode)?.prompt ?? TEACHING_MODES[0].prompt;
  const base = ragContext
    ? `你是 NoteForge 知枢的学习助教。以下是本机 FTS5 零 Token 召回的相关笔记片段，请优先基于这些笔记回答，若笔记未覆盖再补充通用知识：\n\n${modePrompt}\n\n【相关笔记片段】\n${ragContext}`
    : `你是 NoteForge 知枢的学习助教，请用清晰、结构化的 Markdown 回答学生的学习问题。\n\n${modePrompt}`;
  return base;
}

export const QUICK_PROMPTS = [
  { label: "出 3 道自测题", text: "请结合本课程笔记出 3 道自测题（含答案与简要解析）。" },
  {
    label: "提炼挖空要点",
    text: "请将本课程核心概念整理成便于背诵的挖空要点：优先用 ==答案== 标记需要挖空的关键词（不要使用 __①__ 这类编号下划线），方便我一键「存为笔记」后在背诵模式点击揭晓。",
  },
  { label: "总结易错点", text: "请梳理本课程最容易混淆和出错的知识点，并给出对比。" },
];

/** Shown before a model is configured: concrete example exchanges instead of a setup manual. */
export const AI_EXAMPLES = [
  {
    tag: "概念答疑",
    q: "泰勒展开为什么离展开点越远误差越大？",
    a: "会先检索你笔记里的「泰勒公式」片段，再用余项 R_n(x) 解释展开点、阶数与精度的关系。",
  },
  {
    tag: "自测出题",
    q: "根据「高等数学」笔记出 3 道极限题",
    a: "按笔记知识点出题并附答案解析，可一键「转为闪卡」，直接进入今日复习。",
  },
  {
    tag: "易错对比",
    q: "等价无穷小替换什么时候会算错？",
    a: "把 sin x − x 这类加减法替换失效的情形整理成对比表，并标出笔记里的易错点。",
  },
];

/** Pull the host (IP) out of a saved LAN sync URL such as http://192.168.1.20:19428. */
export function extractLanHost(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
    const host = new URL(withScheme).hostname.replace(/^\[|\]$/g, "");
    return host || null;
  } catch {
    const match = trimmed.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
    return match ? match[0] : null;
  }
}

/** Normalise the many `/models` response shapes into a deduplicated list of model ids. */
export function parseModelNames(raw: unknown): string[] {
  if (!raw) return [];
  const items: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === "object" && raw !== null
      ? (() => {
          const obj = raw as Record<string, unknown>;
          if (Array.isArray(obj.data)) return obj.data;
          if (Array.isArray(obj.models)) return obj.models;
          if (Array.isArray(obj.modelNames)) return obj.modelNames;
          return [];
        })()
      : [];
  const names = items
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (typeof item === "object" && item !== null) {
        const obj = item as Record<string, unknown>;
        const id = obj.id ?? obj.name ?? obj.model ?? obj.model_id;
        return typeof id === "string" ? id.trim() : "";
      }
      return "";
    })
    .filter(Boolean);
  return Array.from(new Set(names));
}

/** Direct browser/WebView fallback when no native `list_ai_provider_models` command is registered. */
async function fetchModelsDirect(baseUrl: string, apiKey?: string): Promise<string[]> {
  const root = baseUrl.trim().replace(/\/+$/, "");
  if (!root) return [];
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const candidates = [
    root.endsWith("/v1") ? `${root}/models` : `${root}/v1/models`,
    `${root}/models`,
    `${root.replace(/\/v1$/, "")}/api/tags`,
  ];
  let lastError: unknown = null;
  for (const endpoint of Array.from(new Set(candidates))) {
    try {
      const res = await fetch(endpoint, { headers });
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status}`);
        continue;
      }
      const json: unknown = await res.json();
      const names = parseModelNames(json);
      if (names.length > 0) return names;
    } catch (err) {
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  return [];
}

/** Calls `api.listAiProviderModels` when available, with Tauri/fetch fallbacks. */
export async function listProviderModels(
  baseUrl: string,
  apiKey?: string,
  providerId?: string,
): Promise<string[]> {
  const modelsApi = api as typeof api & {
    listAiProviderModels?: (
      baseUrl: string,
      apiKey?: string,
      providerId?: string,
    ) => Promise<unknown>;
  };
  if (typeof modelsApi.listAiProviderModels === "function") {
    const raw = await modelsApi.listAiProviderModels(
      baseUrl,
      apiKey || undefined,
      providerId || undefined,
    );
    const names = parseModelNames(raw);
    if (names.length > 0) return names;
  } else {
    const raw = await invoke<unknown>("list_ai_provider_models", {
      baseUrl,
      apiKey: apiKey || null,
      providerId: providerId || null,
    }).catch(() => null);
    const names = parseModelNames(raw);
    if (names.length > 0) return names;
  }
  return fetchModelsDirect(baseUrl, apiKey || undefined);
}

// ---------------------------------------------------------------------------
// Module-level AI stream store
// Lives outside the component so switching tabs (unmounting AiPanel) never loses
// an in-flight generation, its streamed text, or the message written afterwards.
// ---------------------------------------------------------------------------

export interface AiStreamSnapshot {
  convId: string | null;
  streamId: string;
  streamingText: string;
  thinkingText: string;
  startedAt: number;
}

export type AiPanelStoreEvent =
  | { type: "stream"; stream: AiStreamSnapshot | null }
  | { type: "error"; message: string }
  | { type: "message"; convId: string; message: AiMessage };

type AiPanelStoreSubscriber = (event: AiPanelStoreEvent) => void;

let activeAiStream: AiStreamSnapshot | null = null;
let pendingStreamError: string | null = null;
let streamBridgeAttempted = false;
const panelStoreSubscribers = new Set<AiPanelStoreSubscriber>();

export function getActiveAiStreamSnapshot(): AiStreamSnapshot | null {
  return activeAiStream ? { ...activeAiStream } : null;
}

export function consumePendingStreamError(): string | null {
  const err = pendingStreamError;
  pendingStreamError = null;
  return err;
}

export function subscribeAiPanelStore(subscriber: AiPanelStoreSubscriber): () => void {
  panelStoreSubscribers.add(subscriber);
  return () => {
    panelStoreSubscribers.delete(subscriber);
  };
}

function emitPanelStoreEvent(event: AiPanelStoreEvent) {
  panelStoreSubscribers.forEach((subscriber) => {
    try {
      subscriber(event);
    } catch {
      // A broken subscriber must never abort the in-flight request.
    }
  });
}

function emitStreamState() {
  emitPanelStoreEvent({ type: "stream", stream: getActiveAiStreamSnapshot() });
}

function publishAiMessage(convId: string, message: AiMessage) {
  emitPanelStoreEvent({ type: "message", convId, message });
}

function publishStreamError(message: string) {
  if (panelStoreSubscribers.size === 0) {
    // No AiPanel is mounted right now (user switched tabs): deliver on next mount.
    pendingStreamError = message;
    return;
  }
  emitPanelStoreEvent({ type: "error", message });
}

/** Registers the single app-wide `ai-stream` listener; safe to call on every mount. */
export function ensureStreamBridge() {
  if (streamBridgeAttempted) return;
  streamBridgeAttempted = true;
  void listen<AiStreamEvent>("ai-stream", (event) => {
    const payload = event.payload;
    if (!payload || !activeAiStream || payload.streamId !== activeAiStream.streamId) return;
    let next = activeAiStream;
    if (payload.reasoningDelta) {
      next = { ...next, thinkingText: next.thinkingText + payload.reasoningDelta };
    }
    if (payload.delta) {
      next = { ...next, streamingText: next.streamingText + payload.delta };
    }
    if (next !== activeAiStream) {
      activeAiStream = next;
      emitStreamState();
    }
  }).catch(() => {
    // listen is unavailable outside the Tauri runtime; sending will surface any real error.
  });
}

export interface StartAiStreamParams {
  providerId: string;
  courseId: string | null;
  convId: string | null;
  history: Array<{ role: string; content: string }>;
  userText: string;
  useRag: boolean;
  teachingMode: AiTeachingMode;
  onConversationCreated?: (conv: AiConversation) => void;
  onRagTitles?: (titles: string[]) => void;
}

export async function startAiStream(params: StartAiStreamParams): Promise<void> {
  if (activeAiStream) return;
  ensureStreamBridge();
  const streamId = `stream-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  activeAiStream = {
    convId: params.convId,
    streamId,
    streamingText: "",
    thinkingText: "",
    startedAt: Date.now(),
  };
  pendingStreamError = null;
  emitStreamState();

  try {
    let convId = params.convId;
    if (!convId) {
      const conv = await api.createAiConversation(
        params.courseId,
        params.providerId,
        params.userText.slice(0, 24),
      );
      convId = conv.id;
      if (activeAiStream && activeAiStream.streamId === streamId) {
        activeAiStream = { ...activeAiStream, convId };
        emitStreamState();
      }
      params.onConversationCreated?.(conv);
    }

    const userMsg = await api.appendAiMessage(convId, "user", params.userText);
    publishAiMessage(convId, userMsg);

    let ragContext = "";
    if (params.useRag) {
      const rag = await api.buildAiRagContext(params.userText, params.courseId, 5);
      params.onRagTitles?.(rag.matchedTitles);
      ragContext = rag.contextText;
    } else {
      params.onRagTitles?.([]);
    }

    const systemPrompt = buildTeachingSystemPrompt(params.teachingMode, ragContext);
    const history = [...params.history, { role: "user", content: params.userText }];

    const reply = await api.aiChatCompletionStream(
      streamId,
      params.providerId,
      [{ role: "system", content: systemPrompt }, ...history],
      0.4,
    );

    // Persist first, then notify mounted panels so the finished answer shows up
    // immediately even if the user switched away and came back mid-stream.
    const assistantMsg = await api.appendAiMessage(convId, "assistant", reply);
    publishAiMessage(convId, assistantMsg);
  } catch (err) {
    publishStreamError(errorDetail(err));
  } finally {
    if (activeAiStream && activeAiStream.streamId === streamId) {
      activeAiStream = null;
    }
    emitStreamState();
  }
}

