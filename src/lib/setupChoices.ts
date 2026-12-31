/**
 * v2.5.0 P1：零配置上手三选一（设置 → 偏好 / 首次引导共用）。
 * - harness：复用电脑上已有的订阅制 AI 工具（0 额外 API 费，走电脑整理队列）；
 * - api_key：填一枚通用 API Key（1 分钟开箱，走 AI 助教直连）；
 * - local：纯本地 + 免费网页 AI（零配置，什么都不填也能用）。
 * 纯模块（不依赖 React / Tauri），qa/pure 可直接断言。
 */

export type SetupChoiceId = "harness" | "api_key" | "local";

export interface SetupChoice {
  id: SetupChoiceId;
  badge: string;
  title: string;
  description: string;
  actionLabel: string;
  /** Developer 模式下补充的技术说明。 */
  developerNote: string;
}

export const SETUP_CHOICES: SetupChoice[] = [
  {
    id: "harness",
    badge: "推荐",
    title: "复用电脑上的订阅工具 · 0 额外 API 费",
    description:
      "电脑上已经装了 WorkBuddy / Claude Code / Cursor / Gemini CLI / Codex CLI 中任意一个，就能让它顺手整理拍题和错题，写回笔记与闪卡。",
    actionLabel: "连上电脑整理",
    developerNote: "自动检测本机 Harness 配置并无损注入 noteforge MCP 节点（原文件先备份 .bak）。",
  },
  {
    id: "api_key",
    badge: "1 分钟开箱",
    title: "填一枚通用 API Key",
    description:
      "填一个 DeepSeek / 通义千问 / OpenRouter / 硅基流动的 Key（或本机 Ollama 免费模型），AI 助教直接解题、整理错题与生成闪卡。",
    actionLabel: "填写 API Key",
    developerNote: "写入 ai_providers（openai_compatible）+ 系统凭据库，AI 助教直接调用。",
  },
  {
    id: "local",
    badge: "零配置",
    title: "纯本地与免费网页 AI",
    description:
      "不填任何 Key 也能用：离线 OCR 识别、离线词典、闪卡与专注计时全本地运行；需要 AI 时把题目复制到免费网页 AI 再粘回来。",
    actionLabel: "保持零配置",
    developerNote: "离线词典 / 本地 OCR / 剪贴板通道，不发任何网络请求。",
  },
];

export function setupChoiceById(id: SetupChoiceId): SetupChoice {
  return SETUP_CHOICES.find((choice) => choice.id === id) ?? SETUP_CHOICES[2];
}

export type SetupPresetId = "deepseek" | "qwen_vl" | "openrouter" | "siliconflow" | "ollama";

export interface SetupProviderPreset {
  id: SetupPresetId;
  label: string;
  baseUrl: string;
  model: string;
  /** 是否需要填 API Key（本机 Ollama 不需要）。 */
  needsKey: boolean;
  hint: string;
}

export const SETUP_PROVIDER_PRESETS: SetupProviderPreset[] = [
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    needsKey: true,
    hint: "便宜稳定，适合错题讲解与整理",
  },
  {
    id: "qwen_vl",
    label: "通义千问 Qwen-VL",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-vl-plus",
    needsKey: true,
    hint: "支持看图，拍题可直接理解原图",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
    needsKey: true,
    hint: "一个 Key 用多家模型",
  },
  {
    id: "siliconflow",
    label: "硅基流动",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-VL-72B-Instruct",
    needsKey: true,
    hint: "国内直连，含视觉模型",
  },
  {
    id: "ollama",
    label: "本机 Ollama（免费）",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5vl:7b",
    needsKey: false,
    hint: "完全本地，不花钱不联网",
  },
];

export function setupPresetById(id: string): SetupProviderPreset {
  return SETUP_PROVIDER_PRESETS.find((preset) => preset.id === id) ?? SETUP_PROVIDER_PRESETS[0];
}

/** 校验快速填写表单；返回 `{ ok, error }`。 */
export function validateQuickApiKey(
  presetId: string,
  apiKey: string,
): { ok: boolean; error: string | null } {
  const preset = setupPresetById(presetId);
  const key = apiKey.trim();
  if (preset.needsKey && key.length < 8) {
    return { ok: false, error: `请粘贴 ${preset.label} 的 API Key（通常 20 位以上）` };
  }
  if (key && /\s/.test(key)) {
    return { ok: false, error: "API Key 里不应该有空格，请重新复制粘贴" };
  }
  return { ok: true, error: null };
}

/** 给保存 ai_provider 用的标准输入（纯函数，可测）。 */
export function buildQuickProviderInput(
  presetId: string,
  apiKey: string,
): {
  name: string;
  providerType: "openai_compatible" | "ollama";
  baseUrl: string;
  model: string;
  apiKey: string;
  isDefault: true;
} {
  const preset = setupPresetById(presetId);
  return {
    name: preset.label,
    providerType: preset.id === "ollama" ? "ollama" : "openai_compatible",
    baseUrl: preset.baseUrl,
    model: preset.model,
    apiKey: preset.needsKey ? apiKey.trim() : "",
    isDefault: true,
  };
}

/** 设置/引导里「当前已配置」的状态摘要。 */
export function summarizeAiProviders(providers: Array<{ name: string; isDefault?: boolean; hasApiKey?: boolean }>): string {
  if (providers.length === 0) return "还没有填写 API Key（不改也能用纯本地模式）";
  const preferred = providers.find((provider) => provider.isDefault) ?? providers[0];
  const suffix = preferred.hasApiKey === false ? "（本机模型）" : "";
  return `已配置：${preferred.name}${suffix}`;
}
