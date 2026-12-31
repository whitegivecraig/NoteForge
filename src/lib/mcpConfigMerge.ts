/**
 * v2.5.0 P1：MCP 配置文件无损合并的纯函数参考实现（与 Rust `src-tauri/src/harness_setup.rs`
 * 的 `merge_mcp_json` / `merge_codex_toml` 保持同一语义），供 qa/pure 在无 Rust 环境下
 * 回归「只合并 noteforge 节点、保留其它 MCP 配置、重复合并幂等」的约束。
 * 真正写文件由桌面端 Rust 命令 `inject_harness_mcp_config` 完成（自动 .bak 备份）。
 */

export interface NoteforgeMcpEntry {
  type: "stdio";
  command: string;
  args: string[];
  env: { NOTEFORGE_DATA_DIR: string };
}

export function buildNoteforgeMcpEntry(mcpExe: string, dataDir: string): NoteforgeMcpEntry {
  return {
    type: "stdio",
    command: mcpExe,
    args: [],
    env: { NOTEFORGE_DATA_DIR: dataDir },
  };
}

/** 合并进 JSON 配置文本（如 `~/.workbuddy-ai/mcp.json`、`~/.claude.json`、`~/.cursor/mcp.json`、`~/.gemini/settings.json`）。 */
export function mergeMcpJsonText(
  existing: string | null | undefined,
  mcpExe: string,
  dataDir: string,
): string {
  const trimmed = (existing ?? "").trim();
  let root: Record<string, unknown>;
  if (!trimmed) {
    root = {};
  } else {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("配置文件顶层不是 JSON 对象，已中止（原文件未改动）");
    }
    root = parsed as Record<string, unknown>;
  }
  const servers = root.mcpServers;
  if (servers !== undefined && (typeof servers !== "object" || servers === null || Array.isArray(servers))) {
    throw new Error("mcpServers 不是 JSON 对象，已中止（原文件未改动）");
  }
  root.mcpServers = {
    ...((servers as Record<string, unknown> | undefined) ?? {}),
    noteforge: buildNoteforgeMcpEntry(mcpExe, dataDir),
  };
  return `${JSON.stringify(root, null, 2)}\n`;
}

const CODEX_HEADERS = [
  "[mcp_servers.noteforge]",
  '[mcp_servers."noteforge"]',
  "[mcp_servers.'noteforge']",
  "[mcp_servers.noteforge.env]",
  '[mcp_servers."noteforge".env]',
  "[mcp_servers.'noteforge'.env]",
];

function tomlString(value: string): string {
  return JSON.stringify(value);
}

export function codexNoteforgeBlock(mcpExe: string, dataDir: string): string {
  return [
    "[mcp_servers.noteforge]",
    `command = ${tomlString(mcpExe)}`,
    "args = []",
    "",
    "[mcp_servers.noteforge.env]",
    `NOTEFORGE_DATA_DIR = ${tomlString(dataDir)}`,
    "",
  ].join("\n");
}

/** 合并进 Codex CLI 的 `~/.codex/config.toml`：仅替换 `[mcp_servers.noteforge]` 及其子表。 */
export function mergeCodexTomlText(
  existing: string | null | undefined,
  mcpExe: string,
  dataDir: string,
): string {
  const kept: string[] = [];
  let skipping = false;
  for (const line of (existing ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("[")) {
      skipping = CODEX_HEADERS.some(
        (header) => trimmed === header || trimmed.startsWith(`${header}.`),
      );
      if (skipping) continue;
    } else if (skipping) {
      continue;
    }
    kept.push(line);
  }
  while (kept.length > 0 && kept[kept.length - 1].trim() === "") kept.pop();
  const block = codexNoteforgeBlock(mcpExe, dataDir);
  return kept.length === 0 ? block : `${kept.join("\n")}\n\n${block}`;
}

/** 判断一段配置文本是否已包含 noteforge 节点（用于向导「已连接」状态判定）。 */
export function configHasNoteforge(format: "json" | "toml" | "yaml", text: string): boolean {
  if (format === "json") {
    try {
      const parsed = JSON.parse(text) as { mcpServers?: Record<string, unknown> };
      return Boolean(parsed?.mcpServers && "noteforge" in parsed.mcpServers);
    } catch {
      return false;
    }
  }
  if (format === "toml") {
    return text
      .split(/\r?\n/)
      .some((line) => {
        const trimmed = line.trim();
        return (
          trimmed === "[mcp_servers.noteforge]" ||
          trimmed === '[mcp_servers."noteforge"]' ||
          trimmed === "[mcp_servers.'noteforge']"
        );
      });
  }
  return text.includes("noteforge");
}
