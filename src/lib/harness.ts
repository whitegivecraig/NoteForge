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
