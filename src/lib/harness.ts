// Pure helpers for the Harness bridge (local MCP study queue). Kept free of
// React / Tauri imports so qa/pure.mjs can exercise them with Node's type strip.

export interface DocWikilink {
  docId: string;
  page: number | null;
  label: string;
}

/**
 * Parses a document-jump wikilink written by the Harness bridge:
 * `doc:<docId>#<page>|<label>` (label optional). Returns null for ordinary
 * note-title wikilinks.
 */
export function parseDocWikilink(raw: string): DocWikilink | null {
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith("doc:")) return null;
  const body = trimmed.slice(4);
  const pipe = body.indexOf("|");
  const head = pipe >= 0 ? body.slice(0, pipe) : body;
  const label = pipe >= 0 ? body.slice(pipe + 1).trim() : "";
  const hash = head.lastIndexOf("#");
  const docId = (hash >= 0 ? head.slice(0, hash) : head).trim();
  if (!docId) return null;
  let page: number | null = null;
  if (hash >= 0) {
    const parsed = Number.parseInt(head.slice(hash + 1).trim(), 10);
    if (Number.isFinite(parsed) && parsed > 0) page = parsed;
  }
  return {
    docId,
    page,
    label: label || (page ? `原题 · 第 ${page} 页` : "原题"),
  };
}

export interface HarnessTaskLike {
  id: string;
  status: string;
  noteId?: string | null;
  error?: string | null;
  result?: {
    noteTitle?: string | null;
    cardsCreated?: number;
  } | null;
}

/** Compact change signature: any status / note / card / error change bumps it. */
export function harnessTaskSignature(task: HarnessTaskLike): string {
  return [
    task.status,
    task.noteId ?? "",
    task.result?.noteTitle ?? "",
    task.result?.cardsCreated ?? 0,
    task.error ?? "",
  ].join("|");
}

/** Counts tasks still waiting for or being processed by the harness. */
export function countOpenHarnessTasks(tasks: Array<{ status: string }>): number {
  return tasks.filter((task) => task.status === "pending" || task.status === "running").length;
}

/** Toast sentence shown when a task finishes (developer=false 输出默认学习模式白话文案). */
export function describeHarnessCompletion(
  task: {
    title: string;
    result?: { noteTitle?: string | null; cardsCreated?: number } | null;
  },
  developer = false,
): string {
  const parts: string[] = [];
  const noteTitle = task.result?.noteTitle?.trim();
  if (noteTitle) parts.push(`笔记「${noteTitle}」`);
  const cards = task.result?.cardsCreated ?? 0;
  if (cards > 0) parts.push(`${cards} 张闪卡`);
  if (developer) {
    if (parts.length > 0) {
      return `Harness 已完成「${task.title}」：${parts.join("、")}已写回`;
    }
    return `Harness 已完成「${task.title}」`;
  }
  if (parts.length > 0) {
    return `已整理好「${task.title}」：${parts.join("、")}已写回`;
  }
  return `已整理好「${task.title}」`;
}

export const MAX_HARNESS_TASK_RETRIES = 3;

export type HarnessFailureCategory = "offline" | "computer_off" | "quota" | "parse" | "other";

/** Normalizes an unknown category from the backend into a known bucket. */
export function normalizeFailureCategory(category?: string | null): HarnessFailureCategory {
  switch ((category ?? "").trim()) {
    case "offline":
    case "computer_off":
    case "quota":
    case "parse":
      return category as HarnessFailureCategory;
    default:
      return "other";
  }
}

/** Short plain-language label for a structured failure category. */
export function failureCategoryLabel(category?: string | null, developer = false): string {
  const key = normalizeFailureCategory(category);
  if (developer) {
    if (key === "other") return "other";
    return key;
  }
  switch (key) {
    case "computer_off":
      return "电脑没开";
    case "offline":
      return "网络不通";
    case "quota":
      return "额度不足";
    case "parse":
      return "题目没看清";
    default:
      return "没整理成功";
  }
}

/** One-sentence next step shown under a failed task. */
export function failureCategoryAdvice(category?: string | null, developer = false): string {
  const key = normalizeFailureCategory(category);
  if (developer) {
    switch (key) {
      case "computer_off":
        return "目标电脑未开机或整理工具未运行；启动后点「重试」。";
      case "offline":
        return "网络/服务连接异常；检查网络或代理后重试。";
      case "quota":
        return "模型额度或限流问题；稍后重试或切换整理工具。";
      case "parse":
        return "图片/题干解析失败；检查截图或补充文字后重试。";
      default:
        return "未归类错误；查看 error 字段后重试或重新发送。";
    }
  }
  switch (key) {
    case "computer_off":
      return "电脑可能没开机或整理工具没在运行，开好后再点重试。";
    case "offline":
      return "网络好像断了，检查网络后再点重试。";
    case "quota":
      return "AI 额度不够或太忙，稍等一会儿再试，或换一种整理方式。";
    case "parse":
      return "题目没看清，可以重拍一张更清楚的，或补几句文字再重试。";
    default:
      return "可以先点重试；还不行就重新发送一次。";
  }
}

/** Remaining seconds for a running task lease (negative = expired), or null when absent/invalid. */
export function leaseRemainingSeconds(
  leaseExpiresAt?: string | null,
  nowMs: number = Date.now(),
): number | null {
  if (!leaseExpiresAt) return null;
  const parsed = Date.parse(leaseExpiresAt);
  if (Number.isNaN(parsed)) return null;
  return Math.floor((parsed - nowMs) / 1000);
}

/** mm:ss countdown text for a non-negative duration. */
export function formatLeaseCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** Plain-language lease status for a running task (countdown or overdue hint). */
export function describeLease(
  leaseExpiresAt?: string | null,
  nowMs: number = Date.now(),
  developer = false,
): { expired: boolean; remainingSeconds: number | null; text: string } {
  const remaining = leaseRemainingSeconds(leaseExpiresAt, nowMs);
  if (remaining == null) {
    return { expired: false, remainingSeconds: null, text: "" };
  }
  if (remaining <= 0) {
    return {
      expired: true,
      remainingSeconds: remaining,
      text: developer ? "lease expired（可被重新领取）" : "处理超时了，会被重新领取",
    };
  }
  return {
    expired: false,
    remainingSeconds: remaining,
    text: developer
      ? `lease 剩余 ${formatLeaseCountdown(remaining)}`
      : `正在整理，约 ${formatLeaseCountdown(remaining)} 后超时`,
  };
}

export interface McpHttpEndpointInfo {
  running: boolean;
  url: string;
  token: string;
}

/** Ready-to-paste configs for connecting a remote harness to the Streamable HTTP endpoint. */
export function buildMcpHttpBlocks(info: McpHttpEndpointInfo): {
  workbuddyHttp: string;
  geminiCli: string;
  claudeCodeCommand: string;
  cursorHttp: string;
  codexToml: string;
} {
  const headers = { Authorization: `Bearer ${info.token}` };
  const workbuddyHttp = JSON.stringify(
    {
      mcpServers: {
        noteforge: {
          type: "http",
          url: info.url,
          headers,
        },
      },
    },
    null,
    2,
  );
  const geminiCli = JSON.stringify(
    {
      mcpServers: {
        noteforge: {
          httpUrl: info.url,
          headers,
        },
      },
    },
    null,
    2,
  );
  const claudeCodeCommand = `claude mcp add --transport http noteforge ${info.url} --header "Authorization: Bearer ${info.token}"`;
  const cursorHttp = JSON.stringify(
    {
      mcpServers: {
        noteforge: {
          url: info.url,
          headers,
        },
      },
    },
    null,
    2,
  );
  const codexToml = [
    "[mcp_servers.noteforge]",
    `url = ${JSON.stringify(info.url)}`,
    `http_headers = { Authorization = ${JSON.stringify(`Bearer ${info.token}`)} }`,
  ].join("\n");
  return { workbuddyHttp, geminiCli, claudeCodeCommand, cursorHttp, codexToml };
}
