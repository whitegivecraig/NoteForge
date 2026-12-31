import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { errorDetail } from "../lib/format";
import {
  SETUP_CHOICES,
  SETUP_PROVIDER_PRESETS,
  buildQuickProviderInput,
  setupPresetById,
  summarizeAiProviders,
  validateQuickApiKey,
  type SetupChoiceId,
} from "../lib/setupChoices";
import { CheckIcon, LoaderIcon, MonitorIcon, SparkleIcon } from "./Icons";

interface SetupChoicesPanelProps {
  /** Developer 模式时在卡片下补充技术说明。 */
  developerMode?: boolean;
  /** 第 ① 项：打开「连接电脑」向导（设置弹窗会关掉并切到待整理面板的 connect 页签）。 */
  onOpenConnectGuide?: () => void;
  onToast?: (kind: "success" | "error" | "info", message: string) => void;
}

/**
 * v2.5.0 P1：零配置上手「三选一」卡片（设置 → 偏好 与 首次引导 共用）：
 * ① 复用电脑订阅工具 · 0 额外 API 费（走电脑整理队列向导）；
 * ② 填一枚通用 API Key（1 分钟开箱，写入 ai_providers 并设为默认）；
 * ③ 纯本地与免费网页 AI（零配置，什么都不填）。
 */
export function SetupChoicesPanel({
  developerMode = false,
  onOpenConnectGuide,
  onToast,
}: SetupChoicesPanelProps) {
  const [selected, setSelected] = useState<SetupChoiceId | null>(null);
  const [providerSummary, setProviderSummary] = useState<string>("正在读取…");
  const [presetId, setPresetId] = useState<string>(SETUP_PROVIDER_PRESETS[0].id);
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const refreshProviders = useCallback(async () => {
    try {
      const providers = await api.listAiProviders();
      setProviderSummary(summarizeAiProviders(providers));
    } catch {
      setProviderSummary(summarizeAiProviders([]));
    }
  }, []);

  useEffect(() => {
    void refreshProviders();
  }, [refreshProviders]);

  const preset = setupPresetById(presetId);

  const handlePick = (id: SetupChoiceId) => {
    setSelected(id);
    setError(null);
    setSavedMessage(null);
    if (id === "harness") onOpenConnectGuide?.();
  };

  const handleSaveKey = async () => {
    if (saving) return;
    const check = validateQuickApiKey(presetId, apiKey);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setSaving(true);
    setError(null);
    setSavedMessage(null);
    try {
      const input = buildQuickProviderInput(presetId, apiKey);
      await api.saveAiProvider(input);
      setApiKey("");
      setSavedMessage(
        preset.needsKey
          ? `已保存「${preset.label}」并设为默认模型，AI 助教现在可以直接用了。`
          : `已接入本机 ${preset.label}，AI 助教现在可以直接用了。`,
      );
      onToast?.("success", "已保存 API Key，AI 助教可以直接使用");
      await refreshProviders();
    } catch (err) {
      const detail = errorDetail(err);
      setError(`保存失败：${detail}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className="card p-4 sm:p-5"
      aria-labelledby="settings-setup-heading"
      data-testid="setup-choices-panel"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2
            id="settings-setup-heading"
            className="flex items-center gap-1.5 font-display text-lg font-bold leading-tight text-ink-900"
          >
            <SparkleIcon className="h-4 w-4 text-amber-600" />
            上手方式（三选一）
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-400">
            不配置也能直接用；选一种最省事的就行，之后随时可以换。
          </p>
        </div>
        <span
          data-testid="setup-ai-status"
          className="rounded-full border border-ink-900/10 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-500"
        >
          {providerSummary}
        </span>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-3" role="group" aria-label="上手方式三选一">
        {SETUP_CHOICES.map((choice) => {
          const active = selected === choice.id;
          const Icon =
            choice.id === "harness" ? MonitorIcon : choice.id === "api_key" ? SparkleIcon : CheckIcon;
          return (
            <button
              key={choice.id}
              type="button"
              data-testid={`setup-choice-${choice.id}`}
              aria-pressed={active}
              onClick={() => handlePick(choice.id)}
              className={`flex min-w-0 flex-col items-start rounded-xl border p-2.5 text-left transition ${
                active
                  ? "border-ink-900/25 bg-ink-900/[0.06] text-ink-900 shadow-sm"
                  : "border-ink-900/10 bg-paper-50/70 text-ink-600 hover:border-ink-900/20 hover:bg-paper-50"
              }`}
            >
              <span className="flex w-full items-center justify-between gap-1.5">
                <span className="text-meta font-bold text-ink-900">{choice.title}</span>
                <span className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-meta font-bold text-amber-700">
                  {choice.badge}
                </span>
              </span>
              <span className="mt-1 text-meta leading-snug text-ink-500">{choice.description}</span>
              <span className="mt-1.5 inline-flex items-center gap-1 text-meta font-semibold text-ocean-700">
                {Icon ? <Icon className="h-3 w-3" /> : null}
                {choice.actionLabel} →
              </span>
              {developerMode && (
                <span className="mt-1 text-meta leading-snug text-ink-400">{choice.developerNote}</span>
              )}
            </button>
          );
        })}
      </div>

      {selected === "local" && (
        <p
          data-testid="setup-local-note"
          className="mt-2.5 rounded-xl border border-emerald-600/20 bg-emerald-500/[0.06] px-3 py-2 text-meta leading-relaxed text-emerald-800"
        >
          已采用纯本地模式：不填任何 Key 也能用离线 OCR 识别、离线词典、闪卡与专注计时；需要 AI 讲解时把题目复制到免费网页 AI，再粘回来即可。
        </p>
      )}

      {selected === "api_key" && (
        <div
          data-testid="setup-api-key-form"
          className="mt-2.5 space-y-2 rounded-xl border border-ocean-500/25 bg-ocean-500/[0.05] px-3 py-2.5"
        >
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-meta font-semibold text-ink-600">
              服务商
              <select
                data-testid="setup-provider-preset"
                value={presetId}
                onChange={(event) => {
                  setPresetId(event.target.value);
                  setError(null);
                  setSavedMessage(null);
                }}
                className="field mt-1 block w-44 text-xs"
              >
                {SETUP_PROVIDER_PRESETS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-[180px] flex-1 text-meta font-semibold text-ink-600">
              API Key
              <input
                type="password"
                data-testid="setup-api-key-input"
                value={apiKey}
                disabled={!preset.needsKey}
                onChange={(event) => {
                  setApiKey(event.target.value);
                  setError(null);
                }}
                placeholder={
                  preset.needsKey ? "粘贴 API Key（只保存在本机）" : "本机模型无需 Key"
                }
                className="field mt-1 block w-full text-xs"
                autoComplete="off"
                spellCheck={false}
              />
            </label>
            <button
              type="button"
              data-testid="setup-api-key-save"
              disabled={saving}
              onClick={() => void handleSaveKey()}
              className="btn-primary !px-3.5 !py-2 text-xs"
            >
              {saving && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
              {saving ? "保存中…" : "保存并设为默认"}
            </button>
          </div>
          <p className="text-meta leading-relaxed text-ink-500">
            {preset.label} · {preset.hint} · 模型 <code className="rounded bg-ink-900/[0.06] px-1">{preset.model}</code>
          </p>
          {error && (
            <p data-testid="setup-api-key-error" className="text-meta text-vermilion-600">
              {error}
            </p>
          )}
          {savedMessage && (
            <p
              data-testid="setup-api-key-saved"
              className="flex items-center gap-1.5 text-meta font-semibold text-emerald-700"
            >
              <CheckIcon className="h-3.5 w-3.5" />
              {savedMessage}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
