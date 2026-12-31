//! v2.5.0 P1：桌面端主流 Harness 配置自动检测 + 「noteforge」MCP 节点无损注入。
//!
//! 这里只做纯文件系统 / 文本合并（不依赖 Tauri 运行时），方便在 `cargo test`
//! 里直接覆盖：JSON 目标（WorkBuddy / Claude Code / Cursor / Gemini CLI）走
//! `serde_json` 对象级合并，仅新增/替换 `mcpServers.noteforge` 节点；Codex CLI
//! 的 `config.toml` 没有引入 toml crate，走行级文本合并，只替换
//! `[mcp_servers.noteforge]`（及其子表）片段；DeepSeek Harness 是 YAML patch，
//! 只检测不自动注入（返回 `can_inject = false`）。

use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::error::{AppError, AppResult};
use crate::models::{HarnessInjectResult, HarnessTargetInfo};

const KEY: &str = "noteforge";

struct TargetDef {
    id: &'static str,
    name: &'static str,
    /// 相对用户主目录的配置文件路径。
    rel_path: &'static str,
    /// 判断「已安装」时额外探测的相对主目录路径（目录或文件）。
    probe: &'static str,
    /// `json` / `toml` / `yaml`
    format: &'static str,
}

const TARGETS: &[TargetDef] = &[
    TargetDef {
        id: "workbuddy",
        name: "WorkBuddy",
        rel_path: ".workbuddy-ai/mcp.json",
        probe: ".workbuddy-ai",
        format: "json",
    },
    TargetDef {
        id: "claude_code",
        name: "Claude Code",
        rel_path: ".claude.json",
        probe: ".claude",
        format: "json",
    },
    TargetDef {
        id: "cursor",
        name: "Cursor",
        rel_path: ".cursor/mcp.json",
        probe: ".cursor",
        format: "json",
    },
    TargetDef {
        id: "gemini_cli",
        name: "Gemini CLI",
        rel_path: ".gemini/settings.json",
        probe: ".gemini",
        format: "json",
    },
    TargetDef {
        id: "codex_cli",
        name: "Codex CLI",
        rel_path: ".codex/config.toml",
        probe: ".codex",
        format: "toml",
    },
    TargetDef {
        id: "dsh",
        name: "DeepSeek Harness",
        rel_path: ".dsh/profiles/default/cordis.patch.yml",
        probe: ".dsh",
        format: "yaml",
    },
];

fn target_def(id: &str) -> Option<&'static TargetDef> {
    TARGETS.iter().find(|def| def.id == id)
}

fn mcp_entry(mcp_exe: &str, data_dir: &str) -> Value {
    json!({
        "type": "stdio",
        "command": mcp_exe,
        "args": [],
        "env": {
            "NOTEFORGE_DATA_DIR": data_dir,
        }
    })
}

fn json_has_noteforge(text: &str) -> bool {
    match serde_json::from_str::<Value>(text) {
        Ok(value) => value
            .get("mcpServers")
            .and_then(|servers| servers.get(KEY))
            .is_some(),
        Err(_) => false,
    }
}

fn toml_has_noteforge(text: &str) -> bool {
    text.lines().any(|line| {
        let trimmed = line.trim();
        trimmed == "[mcp_servers.noteforge]"
            || trimmed == "[mcp_servers.\"noteforge\"]"
            || trimmed == "[mcp_servers.'noteforge']"
    })
}

/// 把 `noteforge` 节点合并进任意 JSON 配置文本，保留其它 MCP server 与顶层字段。
pub fn merge_mcp_json(
    existing: Option<&str>,
    mcp_exe: &str,
    data_dir: &str,
) -> AppResult<String> {
    let mut root: Value = match existing {
        Some(text) if !text.trim().is_empty() => serde_json::from_str(text).map_err(|err| {
            AppError::Validation(format!(
                "配置文件不是合法 JSON，已中止（原文件未改动）：{err}"
            ))
        })?,
        _ => json!({}),
    };
    let obj = root.as_object_mut().ok_or_else(|| {
        AppError::Validation("配置文件顶层不是 JSON 对象，已中止（原文件未改动）".into())
    })?;
    let servers = obj.entry("mcpServers").or_insert_with(|| json!({}));
    let servers_obj = servers.as_object_mut().ok_or_else(|| {
        AppError::Validation("mcpServers 不是 JSON 对象，已中止（原文件未改动）".into())
    })?;
    servers_obj.insert(KEY.to_string(), mcp_entry(mcp_exe, data_dir));
    let mut pretty = serde_json::to_string_pretty(&root)
        .map_err(|err| AppError::Validation(format!("序列化配置失败：{err}")))?;
    pretty.push('\n');
    Ok(pretty)
}

fn toml_string(value: &str) -> String {
    // JSON 字符串转义与 TOML 基本字符串兼容（含 Windows 路径反斜杠）。
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_string())
}

fn strip_toml_section(text: &str, headers: &[&str]) -> Vec<String> {
    let mut kept: Vec<String> = Vec::new();
    let mut skipping = false;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('[') {
            skipping = headers.iter().any(|header| {
                trimmed == *header || trimmed.starts_with(&format!("{header}."))
            });
            if skipping {
                continue;
            }
        } else if skipping {
            continue;
        }
        kept.push(line.to_string());
    }
    // 去掉末尾多余空行，稍后统一拼接。
    while kept
        .last()
        .map(|line| line.trim().is_empty())
        .unwrap_or(false)
    {
        kept.pop();
    }
    kept
}

/// 生成 `[mcp_servers.noteforge]` 片段（含 `env` 子表）。
pub fn codex_noteforge_block(mcp_exe: &str, data_dir: &str) -> String {
    format!(
        "[mcp_servers.{KEY}]\ncommand = {command}\nargs = []\n\n[mcp_servers.{KEY}.env]\nNOTEFORGE_DATA_DIR = {data_dir}\n",
        command = toml_string(mcp_exe),
        data_dir = toml_string(data_dir),
    )
}

/// 把 `[mcp_servers.noteforge]` 合并进 Codex CLI 的 TOML 文本，保留其它配置。
pub fn merge_codex_toml(existing: Option<&str>, mcp_exe: &str, data_dir: &str) -> String {
    let headers = [
        "[mcp_servers.noteforge]",
        "[mcp_servers.\"noteforge\"]",
        "[mcp_servers.'noteforge']",
        "[mcp_servers.noteforge.env]",
        "[mcp_servers.\"noteforge\".env]",
        "[mcp_servers.'noteforge'.env]",
    ];
    let kept = strip_toml_section(existing.unwrap_or(""), &headers);
    let block = codex_noteforge_block(mcp_exe, data_dir);
    if kept.is_empty() {
        block
    } else {
        format!("{}\n\n{}", kept.join("\n"), block)
    }
}

/// 列出 6 个主流 Harness 目标的检测状态（只读，不改任何文件）。
pub fn detect_targets(home: &Path) -> Vec<HarnessTargetInfo> {
    TARGETS
        .iter()
        .map(|def| {
            let config_path = home.join(def.rel_path);
            let detected = config_path.exists() || home.join(def.probe).exists();
            let configured = fs::read_to_string(&config_path)
                .map(|text| match def.format {
                    "json" => json_has_noteforge(&text),
                    "toml" => toml_has_noteforge(&text),
                    "yaml" => text.contains("noteforge"),
                    _ => false,
                })
                .unwrap_or(false);
            HarnessTargetInfo {
                id: def.id.to_string(),
                name: def.name.to_string(),
                config_path: config_path.to_string_lossy().to_string(),
                format: def.format.to_string(),
                detected,
                configured,
                can_inject: def.format == "json" || def.format == "toml",
            }
        })
        .collect()
}

/// 向指定目标注入 `noteforge` MCP 节点：原文件存在时先备份 `.bak` 再写入；
/// 已有节点被替换，其它配置原样保留。
pub fn inject_target(
    home: &Path,
    id: &str,
    mcp_exe: &str,
    data_dir: &str,
) -> AppResult<HarnessInjectResult> {
    let def = target_def(id).ok_or_else(|| AppError::NotFound(format!("未知的接入目标：{id}")))?;
    if !(def.format == "json" || def.format == "toml") {
        return Err(AppError::Validation(format!(
            "{} 的配置文件需要手动粘贴（暂不支持自动写入）",
            def.name
        )));
    }
    let config_path = home.join(def.rel_path);
    if let Some(parent) = config_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let existing = if config_path.exists() {
        Some(fs::read_to_string(&config_path)?)
    } else {
        None
    };
    let next_text = if def.format == "json" {
        merge_mcp_json(existing.as_deref(), mcp_exe, data_dir)?
    } else {
        merge_codex_toml(existing.as_deref(), mcp_exe, data_dir)
    };
    let changed = existing.as_deref() != Some(next_text.as_str());
    let backup_path: Option<PathBuf> = if config_path.exists() {
        let mut bak_name = config_path
            .file_name()
            .map(|name| name.to_os_string())
            .unwrap_or_default();
        bak_name.push(".bak");
        let bak = config_path.with_file_name(bak_name);
        fs::copy(&config_path, &bak)?;
        Some(bak)
    } else {
        None
    };
    if changed || !config_path.exists() {
        fs::write(&config_path, next_text.as_bytes())?;
    }
    Ok(HarnessInjectResult {
        id: def.id.to_string(),
        name: def.name.to_string(),
        config_path: config_path.to_string_lossy().to_string(),
        backup_path: backup_path.map(|path| path.to_string_lossy().to_string()),
        changed,
        configured: true,
        message: format!("{} 已写入 {}", def.name, config_path.to_string_lossy()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static SEQ: AtomicU64 = AtomicU64::new(0);

    fn temp_home(tag: &str) -> PathBuf {
        let seq = SEQ.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "nf-harness-setup-{}-{}-{}",
            std::process::id(),
            tag,
            seq
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn merge_json_creates_file_and_preserves_other_fields_and_servers() {
        let existing = r#"{
  "theme": "dark",
  "mcpServers": {
    "other": { "command": "other-mcp", "args": ["--x"] }
  }
}"#;
        let merged = merge_mcp_json(Some(existing), "C:\\nf\\noteforge-mcp.exe", "D:\\data").unwrap();
        let root: Value = serde_json::from_str(&merged).unwrap();
        assert_eq!(root["theme"], "dark");
        assert_eq!(root["mcpServers"]["other"]["command"], "other-mcp");
        assert_eq!(
            root["mcpServers"]["noteforge"]["command"],
            "C:\\nf\\noteforge-mcp.exe"
        );
        assert_eq!(
            root["mcpServers"]["noteforge"]["env"]["NOTEFORGE_DATA_DIR"],
            "D:\\data"
        );

        // 重复合并得到等价结果（仅替换 noteforge 节点）。
        let again = merge_mcp_json(Some(&merged), "C:\\nf\\noteforge-mcp.exe", "D:\\data").unwrap();
        let root2: Value = serde_json::from_str(&again).unwrap();
        assert_eq!(root, root2);
    }

    #[test]
    fn merge_json_rejects_invalid_json_without_data_loss() {
        let err = merge_mcp_json(Some("{ not json"), "exe", "dir").unwrap_err();
        assert!(err.to_string().contains("不是合法 JSON"));
    }

    #[test]
    fn merge_codex_toml_replaces_only_noteforge_section() {
        let existing = r#"model = "o3"

[mcp_servers.other]
command = "other"
args = ["--a"]

[mcp_servers.noteforge]
command = "old-exe"
args = ["--stale"]

[mcp_servers.noteforge.env]
NOTEFORGE_DATA_DIR = "old-dir"

[profiles.fast]
model = "o4-mini"
"#;
        let merged = merge_codex_toml(Some(existing), "C:\\nf\\noteforge-mcp.exe", "D:\\nf-data");
        assert!(merged.contains("model = \"o3\""));
        assert!(merged.contains("[mcp_servers.other]"));
        assert!(merged.contains("[profiles.fast]"));
        assert_eq!(merged.matches("[mcp_servers.noteforge]").count(), 1);
        assert_eq!(merged.matches("[mcp_servers.noteforge.env]").count(), 1);
        assert!(!merged.contains("old-exe"));
        assert!(!merged.contains("--stale"));
        assert!(!merged.contains("old-dir"));
        assert!(merged.contains("NOTEFORGE_DATA_DIR = \"D:\\\\nf-data\""));
        // 再次合并幂等。
        assert_eq!(merged, merge_codex_toml(Some(&merged), "C:\\nf\\noteforge-mcp.exe", "D:\\nf-data"));
    }

    #[test]
    fn merge_codex_toml_on_empty_creates_block() {
        let merged = merge_codex_toml(None, "/usr/bin/noteforge-mcp", "/home/u/.nf");
        assert!(merged.starts_with("[mcp_servers.noteforge]"));
        assert!(merged.contains("command = \"/usr/bin/noteforge-mcp\""));
    }

    #[test]
    fn inject_backs_up_existing_and_detects_configured_state() {
        let home = temp_home("inject");
        // Cursor 已安装且已有其它 MCP 配置。
        let cursor_dir = home.join(".cursor");
        fs::create_dir_all(&cursor_dir).unwrap();
        let cursor_cfg = cursor_dir.join("mcp.json");
        fs::write(
            &cursor_cfg,
            r#"{"mcpServers":{"github":{"command":"gh-mcp"}}}"#,
        )
        .unwrap();

        let before = detect_targets(&home);
        let cursor_before = before.iter().find(|t| t.id == "cursor").unwrap();
        assert!(cursor_before.detected);
        assert!(!cursor_before.configured);
        assert!(cursor_before.can_inject);

        let result = inject_target(&home, "cursor", "/opt/nf/noteforge-mcp", "/home/u/nf").unwrap();
        assert!(result.changed);
        assert!(result.configured);
        let bak = result.backup_path.expect("should create .bak");
        assert!(bak.ends_with("mcp.json.bak"));
        assert_eq!(
            fs::read_to_string(&bak).unwrap(),
            r#"{"mcpServers":{"github":{"command":"gh-mcp"}}}"#
        );
        let written: Value = serde_json::from_str(&fs::read_to_string(&cursor_cfg).unwrap()).unwrap();
        assert_eq!(written["mcpServers"]["github"]["command"], "gh-mcp");
        assert_eq!(written["mcpServers"]["noteforge"]["command"], "/opt/nf/noteforge-mcp");

        let after = detect_targets(&home);
        let cursor_after = after.iter().find(|t| t.id == "cursor").unwrap();
        assert!(cursor_after.configured);

        // 再次注入：配置已一致 => changed=false，但仍保留备份。
        let again = inject_target(&home, "cursor", "/opt/nf/noteforge-mcp", "/home/u/nf").unwrap();
        assert!(!again.changed);

        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn inject_creates_new_config_when_file_missing_and_rejects_yaml_and_unknown() {
        let home = temp_home("fresh");
        let res = inject_target(&home, "claude_code", "/opt/nf/noteforge-mcp", "/data").unwrap();
        assert!(res.backup_path.is_none());
        let written: Value =
            serde_json::from_str(&fs::read_to_string(home.join(".claude.json")).unwrap()).unwrap();
        assert_eq!(written["mcpServers"]["noteforge"]["args"], json!([]));

        let err = inject_target(&home, "dsh", "exe", "dir").unwrap_err();
        assert!(err.to_string().contains("手动粘贴"));
        let err = inject_target(&home, "nope", "exe", "dir").unwrap_err();
        assert!(err.to_string().contains("未知"));

        // 未安装的 Codex：.codex 目录不存在 => detected=false，注入时自动创建目录。
        let codex = detect_targets(&home).into_iter().find(|t| t.id == "codex_cli").unwrap();
        assert!(!codex.detected);
        let res = inject_target(&home, "codex_cli", "/opt/nf/noteforge-mcp", "/data").unwrap();
        assert!(res.changed);
        assert!(home.join(".codex/config.toml").is_file());

        let _ = fs::remove_dir_all(&home);
    }
}
