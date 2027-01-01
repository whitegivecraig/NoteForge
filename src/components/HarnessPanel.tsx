import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  type Course,
  type Flashcard,
  type HarnessInjectResult,
  type HarnessMcpInfo,
  type HarnessTargetInfo,
  type HarnessTaskStatus,
  type HarnessTaskSummary,
  type HarnessWatcherConfig,
  type HarnessWatcherStatus,
  type McpAuditEntry,
  type McpHttpStatus,
  type McpSelfTestReport,
  type PromptTemplatesPayload,
} from "../lib/api";
import {
  MAX_HARNESS_TASK_RETRIES,
  buildMcpHttpBlocks,
  describeLease,
  failureCategoryAdvice,
  failureCategoryLabel,
} from "../lib/harness";
import { errorDetail } from "../lib/format";
import { isVocabCard, isVocabTag } from "../lib/vocab";
import { useDeveloperMode } from "../lib/useDeveloperMode";
import {
  connectGreenDetail,
  connectGreenLabel,
  connectInjectButtonLabel,
  connectInjectFailToast,
  connectInjectSuccessToast,
  connectInjectingLabel,
  connectManualTargetHint,
  connectMobileGuideBody,
  connectMobileGuideTitle,
  connectNoTargetHint,
  connectPromptExample,
  connectPromptTitle,
  connectRedetectLabel,
  connectSelfTestFailedLabel,
  connectSelfTestingLabel,
  connectSelfTestLabel,
  connectStepInjectLabel,
  connectStepInstallLabel,
  connectStepVerifyLabel,
  connectTargetName,
  connectTargetStatusLabel,
  connectWizardLead,
  connectWizardSkipHint,
  connectWizardTitle,
  harnessCardsQueuedToast,
  harnessConnectTabLabel,
  harnessFlashcardsEmptyHint,
  harnessFlashcardsLead,
  harnessFlashcardsTabLabel,
  harnessPanelSubtitle,
  harnessPanelTitle,
  harnessPickCardsHint,
  harnessQueueEmptyConnectLabel,
  harnessQueueEmptyHint,
  harnessQueueTabLabel,
  harnessWorkerAnyLabel,
  taskStatusLabel,
} from "../lib/uiLabels";
import { CheckIcon, LoaderIcon, RefreshIcon, SparkleIcon, TrashIcon, XIcon } from "./Icons";

export type HarnessSection = "queue" | "flashcards" | "connect";

const REVIEW_PROMPT_TEMPLATE = [
  "请用 NoteForge 知枢的 get_learning_digest(days=7) 只读工具汇总我近 7 天的学习数据，并写一份「本周学习复盘」：",
  "1) 总评：专注投入、笔记 / 错题 / 闪卡整体状态与最大问题；",
  "2) 分科诊断：薄弱课程、错因 Top 3、到期与高频遗忘闪卡；",
  "3) 临近 DDL 与考试：按剩余天数排优先级；",
  "4) 下周可执行计划：按天给出错题重刷、闪卡复习、DDL 冲刺与专注时长。",
  "要求：先调用 get_learning_digest，不要编造数据；输出 Markdown；如需考前冲刺，再按剩余天数（最多 7 天）拆成每日清单。",
  "（每周固定时间自动复盘或考前冲刺时，直接复用本模板即可。）",
].join("\n");

interface HarnessPanelProps {
  tasks: HarnessTaskSummary[];
  courses: Course[];
  selectedCourseId: string | null;
  /** All cards (every course) available to send to the harness. */
  flashcards: Flashcard[];
  initialSection?: HarnessSection;
  onRefresh: () => Promise<void> | void;
  /** Called after queue mutations (send / cancel / delete) so the app refreshes counts. */
  onChanged: () => void;
  onOpenNote?: (noteId: string, courseId: string | null) => void;
  onToast: (kind: "success" | "error" | "info", message: string) => void;
  onClose: () => void;
}

const STATUS_PILL: Record<HarnessTaskStatus, string> = {
  pending: "border-amber-500/30 bg-amber-400/[0.14] text-amber-700",
  running: "border-sky-600/25 bg-sky-500/10 text-sky-700",
  done: "border-emerald-600/25 bg-emerald-500/10 text-emerald-700",
  failed: "border-vermilion-500/30 bg-vermilion-500/10 text-vermilion-600",
  canceled: "border-ink-900/15 bg-ink-900/[0.05] text-ink-500",
};

const WORKER_PRESETS: Array<{ value: string; label: string }> = [
  { value: "", label: "任意 Harness（不指定）" },
  { value: "workbuddy", label: "WorkBuddy" },
  { value: "claude-code", label: "Claude Code" },
  { value: "gemini-cli", label: "Gemini CLI" },
  { value: "codex", label: "Codex" },
  { value: "cursor", label: "Cursor" },
  { value: "__custom__", label: "自定义标识…" },
];

function formatWhen(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // WebView clipboard permission can be missing; fall back to execCommand.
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

const HARNESS_CARD_PAGE_SIZE = 50;

const HarnessCardRow = memo(function HarnessCardRow({
  card,
  checked,
  courseName,
  onToggle,
}: {
  card: Flashcard;
  checked: boolean;
  courseName: string;
  onToggle: (cardId: string) => void;
}) {
  return (
    <li>
      <label
        className={`flex cursor-pointer items-start gap-2 rounded-xl border px-2.5 py-2 transition ${
          checked
            ? "border-ocean-500/40 bg-ocean-500/[0.07]"
            : "border-ink-900/10 bg-paper-50 hover:bg-ink-900/[0.03]"
        }`}
      >
        <input
          type="checkbox"
          data-testid="harness-card-checkbox"
          checked={checked}
          onChange={() => onToggle(card.id)}
          className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-ocean-600"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-semibold text-ink-800">
            {card.frontMd}
          </span>
          <span className="mt-0.5 block truncate text-meta text-ink-500">
            {card.backMd}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-400">
            {isVocabCard(card) ? (
              <>
                <span className="rounded bg-ocean-500/10 px-1 text-ocean-700">单词本</span>
                {(card.tags ?? [])
                  .map((tag) => tag.trim())
                  .filter((tag) => tag && !isVocabTag(tag))
                  .slice(0, 3)
                  .map((tag) => (
                    <span key={tag} className="rounded bg-ink-900/[0.05] px-1 text-ink-500">
                      {tag}
                    </span>
                  ))}
              </>
            ) : (
              <span>{courseName}</span>
            )}
            {card.lapses > 0 && (
              <span className="font-semibold text-vermilion-600">
                遗忘 {card.lapses} 次
              </span>
            )}
            {card.reps > 0 && <span>复习 {card.reps} 次</span>}
          </span>
        </span>
      </label>
    </li>
  );
});

/**
 * Harness bridge: the student drops PDF pages / questions / flashcard lists
 * into a local queue; any MCP-capable harness on this computer (WorkBuddy,
 * DeepSeek Harness, …) pulls the queue over the bundled `noteforge-mcp`
 * server and writes solved notes + flashcards straight back into NoteForge.
 */
export function HarnessPanel({
  tasks,
  courses,
  selectedCourseId,
  flashcards,
  initialSection = "queue",
  onRefresh,
  onChanged,
  onOpenNote,
  onToast,
  onClose,
}: HarnessPanelProps) {
  const [section, setSection] = useState<HarnessSection>(initialSection);
  const developer = useDeveloperMode();
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // v2.5.0：运行中任务的租约倒计时（每秒刷新一次；无运行中任务时不建定时器）
  const [nowTick, setNowTick] = useState(() => Date.now());
  const hasRunningLease = tasks.some((task) => task.status === "running");
  useEffect(() => {
    if (!hasRunningLease) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasRunningLease]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  // 单词本可能有上万张词卡：列表按窗口分批渲染（默认 50 张 + 加载更多），
  // 避免一次性挂载上万行 DOM 把弹窗拖死；全选 / 发送仍作用于全量卡片。
  const [cardLimit, setCardLimit] = useState(HARNESS_CARD_PAGE_SIZE);
  // 单词本词卡与学科闪卡分两个范围：默认只列学科闪卡，只有单词本有卡时才默认落到单词本。
  const [cardFilter, setCardFilter] = useState<"deck" | "vocab">(() =>
    flashcards.some((card) => !isVocabCard(card)) ? "deck" : "vocab",
  );
  const [instruction, setInstruction] = useState("");
  const [targetWorkerPreset, setTargetWorkerPreset] = useState("");
  const [customWorker, setCustomWorker] = useState("");
  const [sending, setSending] = useState(false);

  const [mcpInfo, setMcpInfo] = useState<HarnessMcpInfo | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [selfTesting, setSelfTesting] = useState(false);
  const [selfTestResult, setSelfTestResult] = useState<McpSelfTestReport | null>(null);
  const [selfTestError, setSelfTestError] = useState<string | null>(null);

  const [httpStatus, setHttpStatus] = useState<McpHttpStatus | null>(null);
  const [httpBusy, setHttpBusy] = useState(false);
  const [httpError, setHttpError] = useState<string | null>(null);
  const [httpPortInput, setHttpPortInput] = useState("8766");
  const [httpAllowLan, setHttpAllowLan] = useState(false);

  // v2.5.0 P1：主流 Harness 自动检测 + 一键注入向导状态
  const [targets, setTargets] = useState<HarnessTargetInfo[] | null>(null);
  const [targetsError, setTargetsError] = useState<string | null>(null);
  const [targetsLoading, setTargetsLoading] = useState(false);
  const [injectingId, setInjectingId] = useState<string | null>(null);
  const [lastInject, setLastInject] = useState<HarnessInjectResult | null>(null);

  // v2.5.0 Batch 5：HTTP 接入审计日志 + 可定制提示词模板（仅 Developer 模式展示）
  const [auditEntries, setAuditEntries] = useState<McpAuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [promptTemplates, setPromptTemplates] = useState<PromptTemplatesPayload | null>(null);
  const [promptDraft, setPromptDraft] = useState({ mistakeAnalysis: "", review: "", variation: "" });
  const [promptBusy, setPromptBusy] = useState(false);
  const [promptMessage, setPromptMessage] = useState<string | null>(null);

  // v2.5.0 Batch 6：队列自动触发器（Watcher，仅 Developer 模式展示）
  const [watcherStatus, setWatcherStatus] = useState<HarnessWatcherStatus | null>(null);
  const [watcherDraft, setWatcherDraft] = useState<HarnessWatcherConfig>({
    enabled: false,
    command: "",
    cooldownSeconds: 60,
  });
  const [watcherBusy, setWatcherBusy] = useState(false);
  const [watcherMessage, setWatcherMessage] = useState<string | null>(null);

  const courseNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const course of courses) map.set(course.id, course.name);
    return map;
  }, [courses]);

  const deckCards = useMemo(() => flashcards.filter((card) => !isVocabCard(card)), [flashcards]);
  const vocabCards = useMemo(() => flashcards.filter((card) => isVocabCard(card)), [flashcards]);
  const deckCardCount = deckCards.length;
  const vocabCardCount = vocabCards.length;

  const sortedCards = useMemo(() => {
    const base = cardFilter === "vocab" ? vocabCards : deckCards;
    return [...base].sort((a, b) => {
      if (b.lapses !== a.lapses) return b.lapses - a.lapses;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [deckCards, vocabCards, cardFilter]);
  const visibleCards = useMemo(
    () => sortedCards.slice(0, cardLimit),
    [sortedCards, cardLimit],
  );
  const remainingCards = Math.max(0, sortedCards.length - visibleCards.length);

  useEffect(() => {
    // 切换范围或词卡数据刷新后，回到首批窗口，避免保留旧的大窗口。
    setCardLimit(HARNESS_CARD_PAGE_SIZE);
  }, [cardFilter, flashcards]);

  useEffect(() => {
    // 学科闪卡一张也没有（比如刚导入完词书）时自动切到「单词本」，免得默认停在一个空列表上。
    if (cardFilter === "deck" && deckCardCount === 0 && vocabCardCount > 0) {
      setCardFilter("vocab");
    }
  }, [cardFilter, deckCardCount, vocabCardCount]);

  const selectWeakVocabByHistory = () => {
    if (vocabCardCount === 0) {
      onToast("info", "单词本里还没有词卡，先导入词表或从文章提词");
      return;
    }
    setCardFilter("vocab");
    // 按学习记录优先选：遗忘次数 > 0 或重学态，再按难度/创建时间补足最多 12 个词。
    const ranked = [...vocabCards].sort((a, b) => {
      if (b.lapses !== a.lapses) return b.lapses - a.lapses;
      if (b.difficulty !== a.difficulty) return b.difficulty - a.difficulty;
      return b.createdAt.localeCompare(a.createdAt);
    });
    const picked = ranked.slice(0, 12);
    setSelectedIds(new Set(picked.map((card) => card.id)));
    if (!instruction.trim()) {
      setInstruction(
        "请结合我的单词本学习记录（重点关注遗忘次数高与近期复习的词），给出所选词的近义词与形近易混词对比表、同场景对比例句（标出搭配差异与误用雷区），若含「待补充释义」的词请顺手补全音标与语境释义，写回《易混词辨析笔记》并生成配套语境辨析闪卡。",
      );
    }
  };

  const openCount = tasks.filter((task) => task.status === "pending" || task.status === "running").length;
  const doneCount = tasks.filter((task) => task.status === "done").length;

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (section !== "connect" || mcpInfo) return;
    let cancelled = false;
    api
      .harnessMcpInfo()
      .then((info) => {
        if (!cancelled) setMcpInfo(info);
      })
      .catch((error) => {
        if (!cancelled) setMcpError(errorDetail(error));
      });
    return () => {
      cancelled = true;
    };
  }, [section, mcpInfo]);

  useEffect(() => {
    if (section !== "connect" || httpStatus) return;
    let cancelled = false;
    api
      .getHarnessMcpHttpStatus()
      .then((status) => {
        if (cancelled) return;
        setHttpStatus(status);
        setHttpPortInput(String(status.portSetting));
        setHttpAllowLan(status.allowLan);
      })
      .catch(() => {
        // HTTP status is optional on platforms that do not support it.
      });
    return () => {
      cancelled = true;
    };
  }, [section, httpStatus]);

  const loadAuditLog = useCallback(async () => {
    setAuditLoading(true);
    try {
      setAuditEntries(await api.getHarnessMcpAuditLog(20));
    } catch {
      setAuditEntries([]);
    } finally {
      setAuditLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section !== "connect" || !developer) return;
    let cancelled = false;
    void loadAuditLog();
    if (!promptTemplates) {
      api
        .getPromptTemplates()
        .then((payload) => {
          if (cancelled) return;
          setPromptTemplates(payload);
          setPromptDraft(payload.current);
        })
        .catch((error) => {
          if (!cancelled) setPromptMessage(`读取提示词模板失败：${errorDetail(error)}`);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [section, developer, promptTemplates, loadAuditLog]);

  const handleSavePromptTemplates = async () => {
    if (promptBusy) return;
    setPromptBusy(true);
    setPromptMessage(null);
    try {
      const payload = await api.savePromptTemplates(promptDraft);
      setPromptTemplates(payload);
      setPromptDraft(payload.current);
      setPromptMessage("已保存，新任务会按自定义模板整理");
      onToast("success", "提示词模板已保存");
    } catch (error) {
      setPromptMessage(`保存失败：${errorDetail(error)}`);
    } finally {
      setPromptBusy(false);
    }
  };

  const handleResetPromptTemplates = async () => {
    if (promptBusy) return;
    setPromptBusy(true);
    setPromptMessage(null);
    try {
      const payload = await api.resetPromptTemplates();
      setPromptTemplates(payload);
      setPromptDraft(payload.current);
      setPromptMessage("已恢复默认模板");
      onToast("info", "已恢复默认提示词模板");
    } catch (error) {
      setPromptMessage(`恢复失败：${errorDetail(error)}`);
    } finally {
      setPromptBusy(false);
    }
  };

  const applyWatcherStatus = (status: HarnessWatcherStatus) => {
    setWatcherStatus(status);
    setWatcherDraft({
      enabled: status.enabled,
      command: status.command,
      cooldownSeconds: status.cooldownSeconds,
    });
  };

  useEffect(() => {
    if (section !== "connect" || !developer || watcherStatus) return;
    let cancelled = false;
    api
      .getHarnessWatcherStatus()
      .then((status) => {
        if (!cancelled) applyWatcherStatus(status);
      })
      .catch(() => {
        // Watcher is optional on platforms without background process support.
      });
    return () => {
      cancelled = true;
    };
  }, [section, developer, watcherStatus]);

  const handleSaveWatcher = async () => {
    if (watcherBusy) return;
    setWatcherBusy(true);
    setWatcherMessage(null);
    try {
      const status = await api.saveHarnessWatcherConfig(watcherDraft);
      applyWatcherStatus(status);
      setWatcherMessage(status.enabled ? "已保存并开启自动整理" : "已保存，自动整理已关闭");
      onToast("success", status.enabled ? "已开启队列自动整理" : "已关闭队列自动整理");
    } catch (error) {
      setWatcherMessage(`保存失败：${errorDetail(error)}`);
    } finally {
      setWatcherBusy(false);
    }
  };

  const handleTriggerWatcherNow = async () => {
    if (watcherBusy) return;
    setWatcherBusy(true);
    setWatcherMessage(null);
    try {
      const status = await api.triggerHarnessWatcherNow();
      applyWatcherStatus(status);
      setWatcherMessage("已发出触发请求，Worker 将立即整理待处理任务");
    } catch (error) {
      setWatcherMessage(`触发失败：${errorDetail(error)}`);
    } finally {
      setWatcherBusy(false);
    }
  };

  const loadTargets = useCallback(async () => {
    setTargetsLoading(true);
    setTargetsError(null);
    try {
      setTargets(await api.detectHarnessTargets());
    } catch (error) {
      setTargetsError(errorDetail(error));
    } finally {
      setTargetsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (section !== "connect" || targets !== null || targetsLoading) return;
    void loadTargets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, targets]);

  const handleInjectTarget = async (target: HarnessTargetInfo) => {
    if (injectingId) return;
    setInjectingId(target.id);
    setLastInject(null);
    setSelfTestResult(null);
    try {
      const result = await api.injectHarnessMcpConfig(target.id);
      setLastInject(result);
      onToast(
        "success",
        connectInjectSuccessToast(developer, result.name, result.backupPath),
      );
      // 刷新检测状态（已连接标记），并自动跑一次自检展示绿灯。
      try {
        setTargets(await api.detectHarnessTargets());
      } catch {
        // 状态刷新失败不影响已写入的配置。
      }
      setSelfTestError(null);
      try {
        const report = await api.runHarnessMcpSelfTest();
        setSelfTestResult(report);
        if (!report.ok) {
          onToast(
            "error",
            developer
              ? "配置已写入，但 MCP 自检未通过，请查看详情"
              : "配置已写好，但还没连上，请查看检查结果",
          );
        }
      } catch (error) {
        setSelfTestError(errorDetail(error));
      }
    } catch (error) {
      onToast("error", connectInjectFailToast(developer, target.name, errorDetail(error)));
    } finally {
      setInjectingId(null);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const handleCopy = async (key: string, text: string, label: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1800);
      onToast("success", `已复制${label}`);
    } else {
      onToast("error", "复制失败，请手动选中文本复制");
    }
  };

  const handleCancel = async (task: HarnessTaskSummary) => {
    if (busyId) return;
    setBusyId(task.id);
    try {
      await api.cancelHarnessTask(task.id);
      onToast("info", `已取消「${task.title}」`);
      await onRefresh();
      onChanged();
    } catch (error) {
      onToast("error", `取消失败：${errorDetail(error)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleRetry = async (task: HarnessTaskSummary) => {
    if (busyId) return;
    setBusyId(task.id);
    try {
      await api.retryHarnessTask(task.id);
      onToast("success", developer ? `已重新入队：${task.title}` : `已重新发给电脑整理「${task.title}」`);
      await onRefresh();
      onChanged();
    } catch (error) {
      onToast("error", `重试失败：${errorDetail(error)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (task: HarnessTaskSummary) => {
    if (busyId) return;
    if (confirmDeleteId !== task.id) {
      // 确认态保持到再次点同一任务的「确认删除」、改点其他任务或任务移除为止（不再 2.6 秒自动取消）。
      setConfirmDeleteId(task.id);
      return;
    }
    setBusyId(task.id);
    setConfirmDeleteId(null);
    try {
      await api.deleteHarnessTask(task.id);
      onToast("info", "已删除任务记录");
      await onRefresh();
      onChanged();
    } catch (error) {
      onToast("error", `删除失败：${errorDetail(error)}`);
    } finally {
      setBusyId(null);
    }
  };

  const toggleCard = useCallback((cardId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(cardId)) next.delete(cardId);
      else next.add(cardId);
      return next;
    });
  }, []);

  let selectedInView = 0;
  for (const card of sortedCards) {
    if (selectedIds.has(card.id)) selectedInView += 1;
  }
  const allSelected = sortedCards.length > 0 && selectedInView === sortedCards.length;
  const toggleAll = () => {
    // 全选 / 取消全选只作用在当前范围（学科闪卡或单词本），不影响另一范围已勾选的卡。
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allSelected) {
        for (const card of sortedCards) next.delete(card.id);
      } else {
        for (const card of sortedCards) next.add(card.id);
      }
      return next;
    });
  };

  const handleSendCards = async () => {
    if (sending) return;
    const ids = flashcards.filter((card) => selectedIds.has(card.id)).map((card) => card.id);
    if (ids.length === 0) {
      onToast("info", harnessPickCardsHint(developer));
      return;
    }
    setSending(true);
    try {
      const question = instruction.trim();
      const targetWorker =
        targetWorkerPreset === "__custom__"
          ? customWorker.trim() || null
          : targetWorkerPreset.trim() || null;
      await api.createHarnessTask({
        courseId: selectedCourseId,
        title: question
          ? `整理 ${ids.length} 张闪卡：${question.slice(0, 24)}`
          : `整理 ${ids.length} 张闪卡`,
        questionMd: question,
        flashcardIds: ids,
        targetWorker,
      });
      setSelectedIds(new Set());
      setInstruction("");
      onToast("success", harnessCardsQueuedToast(developer, ids.length, targetWorker));
      setSection("queue");
      await onRefresh();
      onChanged();
    } catch (error) {
      onToast("error", `发送失败：${errorDetail(error)}`);
    } finally {
      setSending(false);
    }
  };

  const renderQueue = () => {
    if (tasks.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-ink-900/15 bg-paper-100/60 px-4 py-6 text-center">
          <p className="text-sm font-semibold text-ink-800">待整理队列是空的</p>
          <p className="mx-auto mt-1.5 max-w-md text-meta leading-relaxed text-ink-500">
            {harnessQueueEmptyHint(developer)}
          </p>
          <div className="mt-3 flex justify-center gap-2">
            <button
              type="button"
              onClick={() => setSection("flashcards")}
              className="btn-ghost !px-3 !py-1.5 text-xs"
            >
              去发送闪卡
            </button>
            <button
              type="button"
              onClick={() => setSection("connect")}
              className="btn-ghost !px-3 !py-1.5 text-xs"
            >
              {harnessQueueEmptyConnectLabel(developer)}
            </button>
          </div>
        </div>
      );
    }
    return (
      <ul className="space-y-2" data-testid="harness-task-list">
        {tasks.map((task) => {
          const pill = STATUS_PILL[task.status] ?? STATUS_PILL.pending;
          const open = task.status === "pending" || task.status === "running";
          const courseName = task.courseId ? courseNameById.get(task.courseId) : null;
          const noteTitle = task.result?.noteTitle ?? null;
          const noteId = task.result?.noteId ?? task.noteId;
          const cardsCreated = task.result?.cardsCreated ?? 0;
          return (
            <li
              key={task.id}
              data-testid="harness-task-row"
              data-status={task.status}
              className="rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      data-testid="harness-task-status"
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-meta font-semibold ${pill}`}
                    >
                      {task.status === "running" && (
                        <LoaderIcon className="h-3 w-3 animate-spin" />
                      )}
                      {taskStatusLabel(task.status, developer)}
                    </span>
                    <span className="truncate text-sm font-semibold text-ink-900">
                      {task.title}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-meta text-ink-500">
                    {courseName && <span>{courseName}</span>}
                    {task.sourcePage != null && <span>第 {task.sourcePage} 页</span>}
                    {task.capturePath && <span>含页面截图</span>}
                    {task.flashcardCount > 0 && <span>{task.flashcardCount} 张闪卡</span>}
                    {developer && task.targetWorker && (
                      <span className="rounded border border-violet-500/25 bg-violet-500/[0.08] px-1.5 py-0.5 font-medium text-violet-700">
                        指定：{task.targetWorker}
                      </span>
                    )}
                    {developer && task.claimedBy && (
                      <span className="rounded border border-ink-900/10 bg-paper-100 px-1.5 py-0.5 font-medium text-ink-600">
                        处理：{task.claimedBy}
                      </span>
                    )}
                    <span>{formatWhen(task.createdAt)}</span>
                  </div>
                  {task.questionMd.trim() && (
                    <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-meta leading-relaxed text-ink-600">
                      {task.questionMd.trim()}
                    </p>
                  )}
                  {task.status === "done" && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta">
                      {noteTitle ? (
                        <button
                          type="button"
                          data-testid="harness-open-note"
                          onClick={() => noteId && onOpenNote?.(noteId, task.courseId)}
                          className="font-semibold text-ocean-700 underline decoration-ocean-500/40 underline-offset-2 hover:decoration-ocean-500"
                        >
                          解答笔记：{noteTitle}
                        </button>
                      ) : (
                        <span className="text-ink-400">未写回笔记</span>
                      )}
                      <span className={cardsCreated > 0 ? "text-emerald-700" : "text-ink-400"}>
                        新增 {cardsCreated} 张闪卡
                      </span>
                      {task.result?.summary && (
                        <span className="text-ink-500">· {task.result.summary}</span>
                      )}
                    </div>
                  )}
                  {task.status === "failed" && task.error && (
                    <div
                      className="mt-1.5 rounded-lg border border-vermilion-500/20 bg-vermilion-500/10 px-2 py-1 text-meta text-vermilion-700"
                      data-testid="harness-task-failure"
                      data-category={task.failureCategory ?? "other"}
                    >
                      <p className="flex flex-wrap items-center gap-1.5">
                        <span
                          data-testid="harness-task-failure-category"
                          className="inline-flex items-center rounded-full border border-vermilion-500/30 bg-paper-50 px-1.5 py-0.5 text-[11px] font-semibold"
                        >
                          {failureCategoryLabel(task.failureCategory, developer)}
                        </span>
                        <span data-testid="harness-task-error">{task.error}</span>
                      </p>
                      <p className="mt-1 text-vermilion-600" data-testid="harness-task-failure-advice">
                        {failureCategoryAdvice(task.failureCategory, developer)}
                      </p>
                    </div>
                  )}
                  {task.status === "running" &&
                    (() => {
                      const lease = describeLease(task.leaseExpiresAt, nowTick, developer);
                      if (!lease.text) return null;
                      return (
                        <p
                          data-testid="harness-task-lease"
                          data-expired={lease.expired ? "true" : "false"}
                          className={`mt-1 text-meta ${lease.expired ? "font-semibold text-amber-700" : "text-ink-500"}`}
                        >
                          {lease.text}
                        </p>
                      );
                    })()}
                  {(task.retryCount ?? 0) > 0 && (
                    <p className="mt-1 text-meta text-ink-400" data-testid="harness-task-retry-count">
                      已重试 {task.retryCount} / {MAX_HARNESS_TASK_RETRIES} 次
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {(task.status === "failed" || task.status === "canceled") && (
                    <button
                      type="button"
                      data-testid="harness-task-retry"
                      disabled={
                        busyId === task.id ||
                        (task.retryCount ?? 0) >= MAX_HARNESS_TASK_RETRIES
                      }
                      onClick={() => void handleRetry(task)}
                      title={
                        (task.retryCount ?? 0) >= MAX_HARNESS_TASK_RETRIES
                          ? `已重试 ${MAX_HARNESS_TASK_RETRIES} 次，请重新发送`
                          : "重新发给电脑整理"
                      }
                      className="rounded-lg border border-ocean-500/30 bg-ocean-500/[0.06] px-2 py-1 text-meta font-semibold text-ocean-700 hover:bg-ocean-500/[0.12] disabled:opacity-40"
                    >
                      重试
                    </button>
                  )}
                  {open && (
                    <button
                      type="button"
                      data-testid="harness-task-cancel"
                      disabled={busyId === task.id}
                      onClick={() => void handleCancel(task)}
                      className="rounded-lg border border-ink-900/10 px-2 py-1 text-meta font-semibold text-ink-600 hover:bg-ink-900/[0.04] disabled:opacity-50"
                    >
                      取消
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="harness-task-delete"
                    disabled={busyId === task.id}
                    onClick={() => void handleDelete(task)}
                    title="删除任务记录（不会删除已写回的笔记与闪卡）"
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-meta font-semibold transition disabled:opacity-50 ${
                      confirmDeleteId === task.id
                        ? "border-vermilion-500/40 bg-vermilion-500/10 text-vermilion-700"
                        : "border-ink-900/10 text-ink-500 hover:bg-ink-900/[0.04]"
                    }`}
                  >
                    <TrashIcon className="h-3 w-3" />
                    {confirmDeleteId === task.id ? "确认删除" : "删除"}
                  </button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  const renderFlashcards = () => {
    if (flashcards.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-ink-900/15 bg-paper-100/60 px-4 py-6 text-center text-meta text-ink-500">
          {harnessFlashcardsEmptyHint(developer)}
        </div>
      );
    }
    return (
      <div className="space-y-3">
        <p className="text-meta leading-relaxed text-ink-500">
          {harnessFlashcardsLead(developer)}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {vocabCardCount > 0 && (
              <div
                role="group"
                aria-label="筛选闪卡范围"
                className="flex gap-0.5 rounded-lg bg-ink-900/[0.05] p-0.5"
              >
                <button
                  type="button"
                  data-testid="harness-filter-deck"
                  onClick={() => setCardFilter("deck")}
                  className={
                    cardFilter === "deck"
                      ? "rounded-md bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-800 shadow-sm"
                      : "rounded-md px-2 py-1 text-meta font-semibold text-ink-500"
                  }
                >
                  学科闪卡 ({deckCardCount})
                </button>
                <button
                  type="button"
                  data-testid="harness-filter-vocab"
                  onClick={() => setCardFilter("vocab")}
                  className={
                    cardFilter === "vocab"
                      ? "rounded-md bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-800 shadow-sm"
                      : "rounded-md px-2 py-1 text-meta font-semibold text-ink-500"
                  }
                >
                  单词本 ({vocabCardCount})
                </button>
              </div>
            )}
            <button
              type="button"
              data-testid="harness-select-all"
              onClick={toggleAll}
              className="btn-ghost !px-2.5 !py-1.5 text-xs"
            >
              {allSelected ? "取消全选" : `全选（${sortedCards.length}）`}
            </button>
            {vocabCardCount > 0 && (
              <button
                type="button"
                data-testid="harness-pick-weak-vocab"
                onClick={selectWeakVocabByHistory}
                className="inline-flex items-center gap-1 rounded-lg border border-ocean-500/30 bg-ocean-500/10 px-2.5 py-1.5 text-meta font-semibold text-ocean-700 transition hover:bg-ocean-500/20"
              >
                <SparkleIcon className="h-3.5 w-3.5" />
                按学习记录选易忘词做近义词对比
              </button>
            )}
          </div>
          <span className="text-meta text-ink-500">已选 {selectedIds.size} 张</span>
        </div>
        {sortedCards.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-ink-900/15 bg-paper-100/60 px-4 py-6 text-center text-meta text-ink-500">
            {cardFilter === "deck"
              ? "还没有学科闪卡。到「闪卡」标签新建几张；单词本的词卡请切到上方「单词本」范围发送。"
              : "单词本里还没有词卡，先从单词本导入词表或从文章提词。"}
          </div>
        ) : (
        <ul
          className="max-h-[38vh] space-y-1.5 overflow-y-auto pr-1"
          data-testid="harness-flashcard-list"
        >
          {visibleCards.map((card) => (
            <HarnessCardRow
              key={card.id}
              card={card}
              checked={selectedIds.has(card.id)}
              courseName={courseNameById.get(card.courseId) ?? "未知课程"}
              onToggle={toggleCard}
            />
          ))}
        </ul>
        )}
        {sortedCards.length > 0 && remainingCards > 0 && (
          <button
            type="button"
            data-testid="harness-card-load-more"
            onClick={() => setCardLimit((limit) => limit + HARNESS_CARD_PAGE_SIZE)}
            className="w-full rounded-xl border border-dashed border-ink-900/15 bg-paper-50 px-3 py-2 text-meta font-semibold text-ink-500 transition hover:border-ocean-500/35 hover:text-ocean-700"
          >
            加载更多（剩余 {remainingCards} 张，已显示 {visibleCards.length} / {sortedCards.length}）
          </button>
        )}
        {sortedCards.length > 0 && (
          <>
        {developer && (
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="text-meta font-bold text-ink-600">指定处理 Harness（可选）</span>
              <select
                data-testid="harness-target-worker"
                value={targetWorkerPreset}
                onChange={(event) => setTargetWorkerPreset(event.target.value)}
                className="field mt-1 w-full text-xs"
              >
                {WORKER_PRESETS.map((preset) => (
                  <option key={preset.value || "any"} value={preset.value}>
                    {preset.value === "" ? harnessWorkerAnyLabel(developer) : preset.label}
                  </option>
                ))}
              </select>
            </label>
            {targetWorkerPreset === "__custom__" && (
              <label className="block">
                <span className="text-meta font-bold text-ink-600">自定义 worker_id</span>
                <input
                  type="text"
                  value={customWorker}
                  onChange={(event) => setCustomWorker(event.target.value)}
                  maxLength={80}
                  placeholder="例如：deepseek-r1 / qoder / trae"
                  className="field mt-1 w-full text-xs"
                />
              </label>
            )}
          </div>
        )}
        <label className="block">
          <span className="text-meta font-bold text-ink-600">补充要求 / 题目（可选）</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {(
              [
                {
                  id: "synonyms",
                  label: "近义词 / 相近词例句对比",
                  text: "请结合我的单词本学习记录，为所选词整理近义词与形近易混词对比表，给出同场景对比例句（标出搭配差异与常见误用），并生成配套语境辨析闪卡。",
                },
                {
                  id: "enrich-vocab",
                  label: "补全文章生词音标与释义",
                  text: "请为所选单词补全音标、结合原句的中文释义与词根词缀，并附 1 组近义词对比。",
                },
                {
                  id: "weave-cards",
                  label: "闪卡织网与变式题",
                  text: "请梳理这些闪卡的前置依赖与易混点，补全推导步骤，并各出 1 张变式自测卡。",
                },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                data-testid={`harness-preset-${preset.id}`}
                onClick={() => setInstruction(preset.text)}
                className="rounded-lg border border-ink-900/12 bg-paper-50 px-2 py-1 text-meta font-medium text-ink-600 transition hover:border-ocean-500/35 hover:text-ocean-700"
              >
                + {preset.label}
              </button>
            ))}
          </div>
          <textarea
            data-testid="harness-instruction"
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            rows={2}
            maxLength={4000}
            className="field mt-1.5 w-full resize-y text-xs leading-relaxed"
            placeholder="例如：结合学习记录给出近义词/相近词例句对比，或补全背面推导"
          />
        </label>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            data-testid="harness-send-cards"
            disabled={sending || selectedIds.size === 0}
            onClick={() => void handleSendCards()}
            className="btn-primary !px-4 !py-2 text-xs"
          >
            {sending && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
            {sending ? "发送中…" : `发送到待整理队列（${selectedIds.size}）`}
          </button>
        </div>
          </>
        )}
      </div>
    );
  };

  const handleSelfTest = async () => {
    if (selfTesting) return;
    setSelfTesting(true);
    setSelfTestError(null);
    try {
      const report = await api.runHarnessMcpSelfTest();
      setSelfTestResult(report);
      onToast(report.ok ? "success" : "error", report.ok ? "MCP 自检通过" : "MCP 自检未通过，请查看详情");
    } catch (error) {
      setSelfTestError(errorDetail(error));
    } finally {
      setSelfTesting(false);
    }
  };

  const httpPortValue = () => {
    const parsed = Number.parseInt(httpPortInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1024 || parsed > 65535) return null;
    return parsed;
  };

  const handleHttpToggle = async () => {
    if (!httpStatus || httpBusy) return;
    setHttpError(null);
    if (!httpStatus.running) {
      const port = httpPortValue();
      if (port === null) {
        setHttpError("端口需在 1024~65535 之间");
        return;
      }
    }
    setHttpBusy(true);
    try {
      const next = httpStatus.running
        ? await api.stopHarnessMcpHttpServer()
        : await api.startHarnessMcpHttpServer(httpPortValue(), httpAllowLan, false);
      setHttpStatus(next);
      setHttpPortInput(String(next.portSetting));
      onToast("success", next.running ? `HTTP MCP 已启动：${next.url}` : "HTTP MCP 服务已停止");
      setSelfTestResult(null);
    } catch (error) {
      setHttpError(errorDetail(error));
    } finally {
      setHttpBusy(false);
    }
  };

  const handleHttpResetToken = async () => {
    if (!httpStatus || httpBusy) return;
    const port = httpPortValue() ?? httpStatus.portSetting;
    setHttpBusy(true);
    setHttpError(null);
    try {
      const next = httpStatus.running
        ? await api.startHarnessMcpHttpServer(port, httpAllowLan, true)
        : await api.startHarnessMcpHttpServer(port, httpAllowLan, true).then(() =>
            api.stopHarnessMcpHttpServer(),
          );
      setHttpStatus(next);
      setSelfTestResult(null);
      onToast("success", "已重置 HTTP MCP 访问 Token（旧 Token 立即失效）");
    } catch (error) {
      setHttpError(errorDetail(error));
    } finally {
      setHttpBusy(false);
    }
  };

  const renderConnect = () => {
    const renderWizard = () => {
      const list = targets ?? [];
      const injectable = list.filter((target) => target.canInject);
      const manualDetected = list.filter((target) => !target.canInject && target.detected);
      return (
        <div
          data-testid="harness-connect-wizard"
          className="space-y-2.5 rounded-xl border border-ocean-500/30 bg-ocean-500/[0.05] px-3 py-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-ink-900">{connectWizardTitle(developer)}</p>
              <p className="mt-1 text-meta leading-relaxed text-ink-600">
                {connectWizardLead(developer)}
              </p>
            </div>
            <button
              type="button"
              data-testid="harness-targets-refresh"
              disabled={targetsLoading}
              onClick={() => void loadTargets()}
              className="btn-ghost shrink-0 !px-2.5 !py-1 text-meta"
            >
              {targetsLoading ? (
                <LoaderIcon className="h-3 w-3 animate-spin" />
              ) : (
                <RefreshIcon className="h-3 w-3" />
              )}
              {connectRedetectLabel(developer)}
            </button>
          </div>
          <ol className="grid gap-1 text-meta text-ink-600 sm:grid-cols-3">
            <li className="rounded-lg bg-paper-50/80 px-2 py-1">{connectStepInstallLabel(developer)}</li>
            <li className="rounded-lg bg-paper-50/80 px-2 py-1">{connectStepInjectLabel(developer)}</li>
            <li className="rounded-lg bg-paper-50/80 px-2 py-1">{connectStepVerifyLabel(developer)}</li>
          </ol>
          {targetsError && (
            <p className="text-meta text-vermilion-600" data-testid="harness-targets-error">
              检测失败：{targetsError}
            </p>
          )}
          {!targets && targetsLoading && (
            <p className="flex items-center gap-1.5 text-meta text-ink-500">
              <LoaderIcon className="h-3 w-3 animate-spin" /> 正在检测电脑上已安装的整理工具…
            </p>
          )}
          {injectable.length > 0 && (
            <div className="space-y-1.5" data-testid="harness-target-list">
              {injectable.map((target) => {
                const name = connectTargetName(developer, target.id, target.name);
                const busy = injectingId === target.id;
                return (
                  <div
                    key={target.id}
                    data-testid={`harness-target-${target.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="text-meta font-bold text-ink-800">{name}</p>
                      <p className="text-meta text-ink-500" data-testid={`harness-target-status-${target.id}`}>
                        {connectTargetStatusLabel(developer, target)}
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid={`harness-inject-${target.id}`}
                      disabled={!target.detected || Boolean(injectingId) || targetsLoading}
                      onClick={() => void handleInjectTarget(target)}
                      className={
                        target.configured
                          ? "btn-ghost !px-2.5 !py-1 text-meta"
                          : "btn-primary !px-2.5 !py-1 text-meta"
                      }
                    >
                      {busy && <LoaderIcon className="h-3 w-3 animate-spin" />}
                      {busy
                        ? connectInjectingLabel(developer)
                        : connectInjectButtonLabel(developer, target.configured)}
                    </button>
                  </div>
                );
              })}
              {manualDetected.map((target) => {
                const name = connectTargetName(developer, target.id, target.name);
                return (
                  <div
                    key={target.id}
                    data-testid={`harness-target-${target.id}`}
                    className="rounded-lg border border-ink-900/10 bg-paper-50 px-2.5 py-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-meta font-bold text-ink-800">{name}</p>
                        <p className="text-meta text-ink-500" data-testid={`harness-target-status-${target.id}`}>
                          {connectTargetStatusLabel(developer, target)}
                        </p>
                      </div>
                      {mcpInfo?.dshConfig && (
                        <button
                          type="button"
                          data-testid="harness-wizard-copy-dsh"
                          onClick={() => void handleCopy("dsh", mcpInfo.dshConfig, "配置")}
                          className="btn-ghost shrink-0 !px-2.5 !py-1 text-meta"
                        >
                          {copiedKey === "dsh" ? <CheckIcon className="h-3 w-3" /> : null}
                          {copiedKey === "dsh" ? "已复制" : "复制配置"}
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-meta leading-relaxed text-ink-500">
                      {connectManualTargetHint(developer, name)}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
          {targets && list.every((target) => !target.detected) && (
            <p className="text-meta leading-relaxed text-ink-500" data-testid="harness-targets-empty">
              {connectNoTargetHint(developer)}
            </p>
          )}
          {lastInject && (
            <div
              data-testid="harness-wizard-green"
              className={`rounded-lg px-2.5 py-2 text-meta leading-relaxed ${
                selfTesting
                  ? "bg-ink-900/[0.05] text-ink-600"
                  : selfTestResult?.ok
                    ? "bg-emerald-500/10 text-emerald-800"
                    : "bg-amber-400/[0.16] text-amber-800"
              }`}
            >
              {selfTesting ? (
                <span className="flex items-center gap-1.5 font-semibold">
                  <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
                  {connectSelfTestingLabel(developer)}
                </span>
              ) : selfTestResult?.ok ? (
                <>
                  <p className="flex items-center gap-1.5 font-semibold">
                    <CheckIcon className="h-3.5 w-3.5" />
                    {connectGreenLabel(developer)}
                  </p>
                  <p className="mt-0.5">
                    {connectGreenDetail(developer, selfTestResult)}
                    {developer && selfTestResult.serverName ? ` · ${selfTestResult.serverName}` : ""}
                  </p>
                </>
              ) : (
                <>
                  <p className="font-semibold">{connectSelfTestFailedLabel(developer)}</p>
                  {(selfTestError || selfTestResult?.error || (developer && lastInject.message)) && (
                    <p className="mt-0.5">
                      {selfTestError || selfTestResult?.error || lastInject.message}
                    </p>
                  )}
                  <button
                    type="button"
                    data-testid="harness-wizard-self-test"
                    disabled={selfTesting}
                    onClick={() => void handleSelfTest()}
                    className="btn-ghost mt-1 !px-2.5 !py-1 text-meta"
                  >
                    {connectSelfTestLabel(developer)}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      );
    };
    const renderPromptCard = () => {
      const promptText = connectPromptExample(developer, mcpInfo?.promptExample ?? "");
      return (
        <div className="rounded-xl border border-ocean-500/25 bg-ocean-500/[0.06] px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-ink-800">{connectPromptTitle(developer)}</p>
              <p className="mt-1 text-meta leading-relaxed text-ink-600">{promptText}</p>
            </div>
            <button
              type="button"
              data-testid="harness-copy-prompt"
              onClick={() => void handleCopy("prompt", promptText, "指令")}
              className="btn-ghost shrink-0 !px-2.5 !py-1 text-meta"
            >
              {copiedKey === "prompt" ? <CheckIcon className="h-3 w-3" /> : null}
              {copiedKey === "prompt" ? "已复制" : "复制"}
            </button>
          </div>
        </div>
      );
    };
    const wizard = renderWizard();

    const renderReviewTemplate = () => (
      <details
        data-testid="harness-review-template"
        className="rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2.5"
      >
        <summary className="cursor-pointer text-xs font-bold text-ink-800">
          定期复盘 Prompt 模板（点击展开 · 一键复制）
        </summary>
        <div className="mt-2 flex items-start justify-between gap-2">
          <p className="text-meta leading-relaxed text-ink-500">
            每周固定时间或考前把这段 Prompt 发给 Harness，它会调用只读工具 get_learning_digest(days=7) 生成周报与冲刺计划。
          </p>
          <button
            type="button"
            data-testid="harness-copy-review-template"
            onClick={() =>
              void handleCopy("review-template", REVIEW_PROMPT_TEMPLATE, "定期复盘 Prompt 模板")
            }
            className="btn-ghost shrink-0 !px-2.5 !py-1 text-meta"
          >
            {copiedKey === "review-template" ? <CheckIcon className="h-3 w-3" /> : null}
            {copiedKey === "review-template" ? "已复制" : "复制"}
          </button>
        </div>
        <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-ink-900/[0.06] px-2.5 py-2 font-mono text-meta leading-relaxed text-ink-700">
          <code className="whitespace-pre-wrap">{REVIEW_PROMPT_TEMPLATE}</code>
        </pre>
      </details>
    );
    // Android / mobile builds do not host the local stdio MCP server; they only
    // queue tasks and relay them. Show a clear guide instead of desktop-only
    // "noteforge-mcp not found" diagnostics and self-test controls.
    if (httpStatus?.supported === false) {
      return (
        <div className="space-y-3" data-testid="harness-mobile-guide">
          <div className="rounded-xl border border-ocean-500/25 bg-ocean-500/[0.06] px-3 py-3 text-meta leading-relaxed text-ink-700">
            <p className="text-xs font-bold text-ink-800">{connectMobileGuideTitle(developer)}</p>
            <p className="mt-1">{connectMobileGuideBody(developer)}</p>
          </div>
          {renderPromptCard()}
          {developer ? renderReviewTemplate() : null}
        </div>
      );
    }
    // 默认学习模式：只展示图形化向导 + 白话指令，不暴露任何 MCP 配置 JSON / 自检 / HTTP 块。
    if (!developer) {
      return (
        <div className="space-y-3" data-testid="harness-connect-default">
          {wizard}
          {renderPromptCard()}
          <p className="text-meta leading-relaxed text-ink-400">
            {connectWizardSkipHint(developer)}
          </p>
        </div>
      );
    }
    if (mcpError) {
      return (
        <div className="space-y-4">
          {wizard}
          <p className="rounded-lg border border-vermilion-500/20 bg-vermilion-500/10 px-3 py-2 text-xs text-vermilion-700">
            读取 MCP 接入信息失败：{mcpError}
          </p>
        </div>
      );
    }
    if (!mcpInfo) {
      return (
        <div className="space-y-4">
          {wizard}
          <p className="flex items-center gap-2 text-meta text-ink-500">
            <LoaderIcon className="h-3.5 w-3.5 animate-spin" /> 正在读取 MCP 接入信息…
          </p>
        </div>
      );
    }
    const blocks: Array<{ key: string; title: string; hint: string; code: string }> = [
      {
        key: "workbuddy",
        title: "WorkBuddy（~/.workbuddy-ai/mcp.json）",
        hint: "把下面的 noteforge 条目合并进 mcpServers（已有其它服务时只取 \"noteforge\" 这一项），保存后重启 WorkBuddy 或重新连接 MCP。",
        code: mcpInfo.workbuddyConfig,
      },
      {
        key: "dsh",
        title: "DeepSeek Harness（~/.dsh/profiles/<profile>/cordis.patch.yml）",
        hint: "写入对应 profile 的 cordis.patch.yml（如 headless profile），再用该 profile 启动 dsh。",
        code: mcpInfo.dshConfig,
      },
    ];
    const httpBlocks =
      httpStatus?.running && httpStatus.token
        ? (() => {
            const built = buildMcpHttpBlocks(httpStatus);
            return [
              {
                key: "http-workbuddy",
                title: "远程 HTTP · WorkBuddy（mcp.json，可填其它电脑上的知枢地址）",
                hint: "支持 Streamable HTTP 的客户端直接填 URL + Bearer Token；不要与其它 noteforge stdio 条目重复同名。",
                code: built.workbuddyHttp,
              },
              {
                key: "http-gemini",
                title: "远程 HTTP · Gemini CLI（~/.gemini/settings.json）",
                hint: "Gemini CLI 使用 httpUrl 字段接入 MCP；启动 gemini 后用 /mcp 确认 noteforge 已连接。",
                code: built.geminiCli,
              },
              {
                key: "http-claude",
                title: "远程 HTTP · Claude Code（终端执行）",
                hint: "在终端运行该命令把知枢注册为远程 HTTP MCP 服务。",
                code: built.claudeCodeCommand,
              },
              {
                key: "http-cursor",
                title: "远程 HTTP · Cursor / 通用 MCP 客户端（mcp.json）",
                hint: "放入 .cursor/mcp.json 或支持 Streamable HTTP 的客户端配置即可；多端并行时可在提示词里写明 worker_id 匹配任务。",
                code: built.cursorHttp,
              },
              {
                key: "http-codex",
                title: "远程 HTTP · Codex CLI（~/.codex/config.toml）",
                hint: "追加到 Codex 的 config.toml 后重启即可直接调用知枢 MCP。",
                code: built.codexToml,
              },
            ];
          })()
        : [];
    return (
      <div className="space-y-4">
        {wizard}

        <div className="rounded-xl border border-ink-900/10 bg-paper-100/70 px-3 py-2.5 text-meta leading-relaxed text-ink-600">
          <p className="font-semibold text-ink-800">本地 MCP 服务：noteforge-study（stdio）</p>
          <p className="mt-1 break-all">
            可执行文件：
            <code className="rounded bg-ink-900/[0.06] px-1">{mcpInfo.mcpExe}</code>{" "}
            {mcpInfo.mcpExeExists ? (
              <span className="text-emerald-700">已就绪</span>
            ) : (
              <span className="text-vermilion-600">
                未找到——请先构建 noteforge-mcp（src-tauri/target/release/noteforge-mcp.exe）
              </span>
            )}
          </p>
          <p className="mt-1 break-all">
            数据目录：<code className="rounded bg-ink-900/[0.06] px-1">{mcpInfo.dataDir}</code>
          </p>
          <p className="mt-1.5 flex flex-wrap gap-1">
            {mcpInfo.tools.map((tool) => (
              <span
                key={tool}
                className="rounded-md border border-ink-900/10 bg-paper-50 px-1.5 py-0.5 font-mono text-meta text-ink-600"
              >
                {tool}
              </span>
            ))}
          </p>
          <p className="mt-1.5 text-meta text-ink-500">
            平板投递的任务与题目截图会通过「WebDAV 云端 / 局域网」自动中继到电脑队列；harness 领取后独占 15 分钟租约，写回的笔记、闪卡和完成状态再同步回平板。
          </p>
        </div>

        <div className="rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2.5" data-testid="harness-self-test-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-ink-800">MCP 服务自检</p>
              <p className="mt-0.5 text-meta text-ink-500">
                实际拉起 noteforge-mcp 跑一次 initialize、tools/list 与 list_bookshelf（HTTP 开启时一并验证 HTTP 鉴权与调用）。
              </p>
            </div>
            <button
              type="button"
              data-testid="harness-self-test"
              disabled={selfTesting}
              onClick={() => void handleSelfTest()}
              className="btn-primary !px-3 !py-1.5 text-xs"
            >
              {selfTesting && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
              {selfTesting ? "自检中…" : "一键自检 MCP"}
            </button>
          </div>
          {selfTestError && (
            <p className="mt-2 text-meta text-vermilion-600">{selfTestError}</p>
          )}
          {selfTestResult && (
            <div
              data-testid="harness-self-test-result"
              className={`mt-2 rounded-lg px-2.5 py-2 text-meta leading-relaxed ${
                selfTestResult.ok
                  ? "bg-emerald-500/10 text-emerald-800"
                  : "bg-vermilion-500/10 text-vermilion-700"
              }`}
            >
              <p className="font-semibold">
                {selfTestResult.ok ? "自检通过" : "自检未通过"} · stdio{" "}
                {selfTestResult.stdioOk ? `正常（${selfTestResult.latencyMs} ms）` : "失败"}
                {selfTestResult.httpChecked
                  ? ` · HTTP ${selfTestResult.httpOk ? "正常" : "异常"}`
                  : " · HTTP 未开启（已跳过）"}
              </p>
              {selfTestResult.serverName && (
                <p className="mt-0.5">
                  服务：{selfTestResult.serverName}（协议 {selfTestResult.protocolVersion}）· 工具 {selfTestResult.toolCount} 个
                  {selfTestResult.bookshelfCount !== null ? ` · 书架 ${selfTestResult.bookshelfCount} 门课程` : ""}
                </p>
              )}
              {selfTestResult.httpDetail && <p className="mt-0.5">{selfTestResult.httpDetail}</p>}
              {selfTestResult.error && <p className="mt-0.5">{selfTestResult.error}</p>}
            </div>
          )}
        </div>

        {httpStatus?.supported && (
          <div className="rounded-xl border border-ocean-500/25 bg-ocean-500/[0.04] px-3 py-2.5" data-testid="harness-http-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-ink-800">
                  Streamable HTTP 远程接入{" "}
                  <span className={httpStatus.running ? "text-emerald-700" : "text-ink-500"}>
                    {httpStatus.running ? "运行中" : "未开启"}
                  </span>
                </p>
                <p className="mt-0.5 text-meta text-ink-500">
                  让不在同一台电脑上的 harness（如另一台机器上的 Gemini CLI / WorkBuddy）通过网络连入本机知枢。无需 API Key，用的是 harness 自带的模型额度。
                </p>
              </div>
              <button
                type="button"
                data-testid="harness-http-toggle"
                disabled={httpBusy}
                onClick={() => void handleHttpToggle()}
                className={httpStatus.running ? "btn-ghost !px-3 !py-1.5 text-xs" : "btn-primary !px-3 !py-1.5 text-xs"}
              >
                {httpBusy && <LoaderIcon className="h-3.5 w-3.5 animate-spin" />}
                {httpStatus.running ? "停止服务" : "启动 HTTP 服务"}
              </button>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-3 text-meta text-ink-600">
              <label className="flex items-center gap-1.5">
                <span>端口</span>
                <input
                  type="number"
                  min={1024}
                  max={65535}
                  data-testid="harness-http-port"
                  value={httpPortInput}
                  disabled={httpStatus.running || httpBusy}
                  onChange={(e) => setHttpPortInput(e.target.value)}
                  className="field w-20 !px-2 !py-1 text-xs"
                />
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  data-testid="harness-http-allow-lan"
                  checked={httpAllowLan}
                  disabled={httpStatus.running || httpBusy}
                  onChange={(e) => setHttpAllowLan(e.target.checked)}
                />
                允许局域网其它设备连接（监听 0.0.0.0，带 Token 鉴权）
              </label>
            </div>

            {httpStatus.running && (
              <div className="mt-2 space-y-1 text-meta text-ink-600">
                <p className="break-all">
                  接入地址：<code className="rounded bg-ink-900/[0.06] px-1">{httpStatus.url}</code>{" "}
                  <button
                    type="button"
                    onClick={() => void handleCopy("http-url", httpStatus.url, "接入地址")}
                    className="text-ocean-700 underline"
                  >
                    复制
                  </button>
                </p>
                <p className="break-all">
                  访问 Token（读写）：<code className="rounded bg-ink-900/[0.06] px-1">{httpStatus.token}</code>{" "}
                  <button
                    type="button"
                    onClick={() => void handleCopy("http-token", httpStatus.token, "访问 Token")}
                    className="text-ocean-700 underline"
                  >
                    复制 Token
                  </button>
                  {" · "}
                  <button
                    type="button"
                    data-testid="harness-http-reset-token"
                    disabled={httpBusy}
                    onClick={() => void handleHttpResetToken()}
                    className="text-vermilion-700 underline"
                  >
                    重置 Token
                  </button>
                </p>
                <p className="break-all" data-testid="harness-http-readonly-token">
                  只读 Token（仅查询，不能写回）：{" "}
                  <code className="rounded bg-ink-900/[0.06] px-1">{httpStatus.readonlyToken || "—"}</code>{" "}
                  {httpStatus.readonlyToken && (
                    <button
                      type="button"
                      onClick={() => void handleCopy("http-ro-token", httpStatus.readonlyToken || "", "只读 Token")}
                      className="text-ocean-700 underline"
                    >
                      复制只读 Token
                    </button>
                  )}
                  {typeof httpStatus.rateLimitPerMin === "number" && (
                    <span className="text-ink-500"> · 每 IP 每分钟上限 {httpStatus.rateLimitPerMin} 次</span>
                  )}
                </p>
              </div>
            )}
            {httpError && <p className="mt-2 text-meta text-vermilion-600">{httpError}</p>}
          </div>
        )}

        {developer && (
          <div
            className="rounded-xl border border-violet-500/25 bg-violet-500/[0.04] px-3 py-2.5"
            data-testid="harness-prompt-templates"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-ink-800">自定义提示词模板（错题解析 / 复盘 / 变式题）</p>
                <p className="mt-0.5 text-meta text-ink-500">
                  保存后本机生效，并自动附在 MCP initialize 说明里供外部 harness 优先采用；留空恢复默认。
                </p>
              </div>
              <span className="text-meta text-ink-500" data-testid="prompt-templates-status">
                {promptTemplates?.isCustom ? "已自定义" : "使用默认"}
              </span>
            </div>
            <div className="mt-2 space-y-2">
              {(
                [
                  ["mistakeAnalysis", "错题解析模板"],
                  ["review", "复盘模板"],
                  ["variation", "变式题模板"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="block">
                  <span className="text-meta font-semibold text-ink-700">{label}</span>
                  <textarea
                    data-testid={`prompt-template-${key}`}
                    rows={3}
                    value={promptDraft[key]}
                    placeholder={promptTemplates?.defaults[key] ?? ""}
                    onChange={(e) => setPromptDraft((cur) => ({ ...cur, [key]: e.target.value }))}
                    className="field mt-1 w-full !py-1.5 font-mono text-meta leading-relaxed"
                  />
                </label>
              ))}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="prompt-templates-save"
                disabled={promptBusy}
                onClick={() => void handleSavePromptTemplates()}
                className="btn-primary !px-3 !py-1.5 text-xs"
              >
                {promptBusy ? "保存中…" : "保存模板"}
              </button>
              <button
                type="button"
                data-testid="prompt-templates-reset"
                disabled={promptBusy}
                onClick={() => void handleResetPromptTemplates()}
                className="btn-ghost !px-3 !py-1.5 text-xs"
              >
                恢复默认
              </button>
              {promptMessage && (
                <span className="text-meta text-ink-600" data-testid="prompt-templates-message">
                  {promptMessage}
                </span>
              )}
            </div>
          </div>
        )}

        {developer && (
          <div
            className="rounded-xl border border-violet-500/25 bg-violet-500/[0.04] px-3 py-2.5"
            data-testid="harness-watcher-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-ink-800">队列自动触发器（Watcher）</p>
                <p className="mt-0.5 text-meta text-ink-500">
                  新任务到来且当前没有 Worker 在跑时，自动用命令行启动绑定的 Worker 消费队列（如 claude / codex）；仅本机生效，不参与同步。
                </p>
              </div>
              <span className="text-meta text-ink-500" data-testid="watcher-status">
                {watcherStatus?.running
                  ? watcherStatus.workerRunning
                    ? "运行中 · Worker 整理中"
                    : `运行中 · 待整理 ${watcherStatus.pendingCount} 条`
                  : "未开启"}
              </span>
            </div>
            <div className="mt-2 space-y-2">
              <label className="flex items-center gap-2 text-meta text-ink-700">
                <input
                  type="checkbox"
                  data-testid="watcher-enabled"
                  checked={watcherDraft.enabled}
                  disabled={watcherBusy}
                  onChange={(e) => setWatcherDraft((cur) => ({ ...cur, enabled: e.target.checked }))}
                />
                有新待整理任务时自动触发 Worker
              </label>
              <label className="block">
                <span className="text-meta font-semibold text-ink-700">Worker 启动命令</span>
                <input
                  type="text"
                  data-testid="watcher-command"
                  value={watcherDraft.command}
                  disabled={watcherBusy}
                  placeholder='例如 claude -p "整理 NoteForge 待处理任务" --permission-mode acceptEdits'
                  onChange={(e) => setWatcherDraft((cur) => ({ ...cur, command: e.target.value }))}
                  className="field mt-1 w-full !py-1.5 font-mono text-meta"
                />
              </label>
              <label className="flex items-center gap-2 text-meta text-ink-700">
                <span>最小触发间隔（秒）</span>
                <input
                  type="number"
                  min={5}
                  max={3600}
                  data-testid="watcher-cooldown"
                  value={watcherDraft.cooldownSeconds}
                  disabled={watcherBusy}
                  onChange={(e) =>
                    setWatcherDraft((cur) => ({
                      ...cur,
                      cooldownSeconds: Number(e.target.value) || 0,
                    }))
                  }
                  className="field w-20 !px-2 !py-1 text-xs"
                />
              </label>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="watcher-save"
                disabled={watcherBusy}
                onClick={() => void handleSaveWatcher()}
                className="btn-primary !px-3 !py-1.5 text-xs"
              >
                {watcherBusy ? "保存中…" : "保存设置"}
              </button>
              <button
                type="button"
                data-testid="watcher-trigger-now"
                disabled={watcherBusy}
                onClick={() => void handleTriggerWatcherNow()}
                className="btn-ghost !px-3 !py-1.5 text-xs"
              >
                立即触发一次
              </button>
              {watcherStatus && (
                <span className="text-meta text-ink-500" data-testid="watcher-stats">
                  已触发 {watcherStatus.triggerCount} 次
                  {watcherStatus.lastTriggeredAt ? ` · 最近 ${watcherStatus.lastTriggeredAt}` : ""}
                  {watcherStatus.lastExitCode !== null && watcherStatus.lastExitCode !== 0
                    ? ` · 上次退出码 ${watcherStatus.lastExitCode}`
                    : ""}
                </span>
              )}
              {watcherMessage && (
                <span className="text-meta text-ink-600" data-testid="watcher-message">
                  {watcherMessage}
                </span>
              )}
            </div>
            {watcherStatus?.lastError && (
              <p className="mt-1 text-meta text-vermilion-600" data-testid="watcher-error">
                {watcherStatus.lastError}
              </p>
            )}
          </div>
        )}

        {developer && (
          <div
            className="rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2.5"
            data-testid="harness-audit-card"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-ink-800">HTTP 接入审计日志（最近 20 条）</p>
                <p className="mt-0.5 text-meta text-ink-500">
                  记录每次请求的来源 IP、Token 权限、调用的方法/工具与结果（ok / denied / unauthorized / rate_limited）。
                </p>
              </div>
              <button
                type="button"
                data-testid="harness-audit-refresh"
                disabled={auditLoading}
                onClick={() => void loadAuditLog()}
                className="btn-ghost !px-2.5 !py-1 text-meta"
              >
                {auditLoading ? "刷新中…" : "刷新日志"}
              </button>
            </div>
            {auditEntries.length === 0 ? (
              <p className="mt-1.5 text-meta text-ink-400" data-testid="harness-audit-empty">
                暂无 HTTP 接入记录（手机/平板直连本机 MCP 或局域网自检后会出现）。
              </p>
            ) : (
              <ul className="mt-1.5 space-y-1" data-testid="harness-audit-list">
                {auditEntries
                  .slice()
                  .reverse()
                  .map((entry, index) => (
                    <li
                      key={`${entry.at}-${index}`}
                      data-testid="harness-audit-row"
                      className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-ink-600"
                    >
                      <span>{entry.at}</span>
                      <span>{entry.remote}</span>
                      <span className="rounded border border-ink-900/10 bg-paper-100 px-1">{entry.role}</span>
                      <span>{entry.method}</span>
                      {entry.tool && <span>{entry.tool}</span>}
                      <span
                        className={
                          entry.status === "ok"
                            ? "text-emerald-700"
                            : entry.status === "denied" || entry.status === "unauthorized"
                              ? "text-vermilion-700"
                              : "text-amber-700"
                        }
                      >
                        {entry.status}
                      </span>
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}

        {httpBlocks.map((block) => (
          <div key={block.key} className="rounded-xl border border-ocean-500/25 bg-paper-50 px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-ink-800">{block.title}</p>
                <p className="mt-0.5 text-meta leading-relaxed text-ink-500">{block.hint}</p>
              </div>
              <button
                type="button"
                data-testid={`harness-copy-${block.key}`}
                onClick={() => void handleCopy(block.key, block.code, block.title)}
                className="btn-ghost shrink-0 !px-2.5 !py-1 text-meta"
              >
                {copiedKey === block.key ? <CheckIcon className="h-3 w-3" /> : null}
                {copiedKey === block.key ? "已复制" : "复制"}
              </button>
            </div>
            <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-ink-900/[0.06] px-2.5 py-2 font-mono text-meta leading-relaxed text-ink-700">
              <code className="whitespace-pre">{block.code}</code>
            </pre>
          </div>
        ))}

        <div className="rounded-xl border border-ocean-500/25 bg-ocean-500/[0.06] px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-ink-800">对 Harness 说的一句话</p>
              <p className="mt-1 text-meta leading-relaxed text-ink-600">{mcpInfo.promptExample}</p>
            </div>
            <button
              type="button"
              data-testid="harness-copy-prompt"
              onClick={() => void handleCopy("prompt", mcpInfo.promptExample, "指令")}
              className="btn-ghost shrink-0 !px-2.5 !py-1 text-meta"
            >
              {copiedKey === "prompt" ? <CheckIcon className="h-3 w-3" /> : null}
              {copiedKey === "prompt" ? "已复制" : "复制"}
            </button>
          </div>
        </div>

        {blocks.map((block) => (
          <div key={block.key} className="rounded-xl border border-ink-900/10 bg-paper-50 px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-ink-800">{block.title}</p>
                <p className="mt-0.5 text-meta leading-relaxed text-ink-500">{block.hint}</p>
              </div>
              <button
                type="button"
                data-testid={`harness-copy-${block.key}`}
                onClick={() => void handleCopy(block.key, block.code, block.title)}
                className="btn-ghost shrink-0 !px-2.5 !py-1 text-meta"
              >
                {copiedKey === block.key ? <CheckIcon className="h-3 w-3" /> : null}
                {copiedKey === block.key ? "已复制" : "复制"}
              </button>
            </div>
            <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-ink-900/[0.06] px-2.5 py-2 font-mono text-meta leading-relaxed text-ink-700">
              <code className="whitespace-pre">{block.code}</code>
            </pre>
          </div>
        ))}

        {renderReviewTemplate()}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink-900/40 p-3 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="harness-panel-title"
        data-testid="harness-panel"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-ink-900/15 bg-paper-50 shadow-lift"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-ink-900/10 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h3 id="harness-panel-title" className="font-display text-base font-bold text-ink-900">
              {harnessPanelTitle(developer)}
            </h3>
            <p className="mt-0.5 text-meta leading-relaxed text-ink-500">
              {harnessPanelSubtitle(developer)}
            </p>
          </div>
          <button
            type="button"
            data-testid="harness-close"
            onClick={onClose}
            className="btn-ghost shrink-0 !px-2.5 !py-1.5 text-xs"
          >
            <XIcon className="h-4 w-4" />
            关闭
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-900/10 px-4 py-2 sm:px-5">
          <div className="flex gap-1 rounded-xl bg-ink-900/[0.05] p-0.5" role="tablist">
            {(
              [
                { id: "queue", label: harnessQueueTabLabel(openCount) },
                { id: "flashcards", label: harnessFlashcardsTabLabel(developer) },
                { id: "connect", label: harnessConnectTabLabel(developer) },
              ] as Array<{ id: HarnessSection; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={section === tab.id}
                data-testid={`harness-tab-${tab.id}`}
                onClick={() => setSection(tab.id)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                  section === tab.id
                    ? "bg-paper-50 text-ink-900 shadow-sm"
                    : "text-ink-500 hover:text-ink-800"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-meta text-ink-500">
            <span>
              共 {tasks.length} 条 · 已完成 {doneCount}
            </span>
            <button
              type="button"
              data-testid="harness-refresh"
              onClick={() => void refresh()}
              disabled={refreshing}
              title="刷新队列"
              className="inline-flex items-center gap-1 rounded-lg border border-ink-900/10 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600 hover:bg-ink-900/[0.04] disabled:opacity-50"
            >
              <RefreshIcon className={`h-3 w-3 ${refreshing ? "animate-spin" : ""}`} />
              刷新
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5">
          {section === "queue" && renderQueue()}
          {section === "flashcards" && renderFlashcards()}
          {section === "connect" && renderConnect()}
        </div>
      </div>
    </div>
  );
}
