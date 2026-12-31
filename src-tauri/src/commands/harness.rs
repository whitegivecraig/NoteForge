use std::io::{BufRead, BufReader, Write};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::State;

use crate::db::{harness, Database};
use crate::error::{AppError, AppResult};
use crate::mcp_server::{
    http_post_rpc, new_audit_log, serve_http_with, HttpAuditLog, HttpAuth, McpServer,
    DEFAULT_RATE_LIMIT_PER_MIN, MCP_TOOL_NAMES,
};
use crate::models::{
    CreateHarnessTaskInput, HarnessInjectResult, HarnessMcpInfo, HarnessTargetInfo, HarnessTask,
    HarnessTaskSummary, McpHttpStatus, McpSelfTestReport,
};
use crate::AppState;

#[tauri::command]
pub fn create_harness_task(
    state: State<'_, AppState>,
    input: CreateHarnessTaskInput,
) -> AppResult<HarnessTask> {
    state
        .db
        .with_conn(|conn| harness::create_task(conn, &input))
}

#[tauri::command]
pub fn list_harness_tasks(
    state: State<'_, AppState>,
    limit: Option<i64>,
) -> AppResult<Vec<HarnessTaskSummary>> {
    state.db.with_conn(|conn| harness::list_tasks(conn, limit))
}

#[tauri::command]
pub fn get_harness_task(state: State<'_, AppState>, id: String) -> AppResult<HarnessTask> {
    state.db.with_conn(|conn| harness::get_task(conn, &id, false))
}

#[tauri::command]
pub fn complete_harness_task(
    state: State<'_, AppState>,
    id: String,
    summary: Option<String>,
) -> AppResult<HarnessTask> {
    state
        .db
        .with_conn(|conn| harness::complete_task(conn, &id, summary.as_deref()))
}

#[tauri::command]
pub fn fail_harness_task(
    state: State<'_, AppState>,
    id: String,
    reason: String,
) -> AppResult<HarnessTask> {
    state
        .db
        .with_conn(|conn| harness::fail_task(conn, &id, &reason))
}

#[tauri::command]
pub fn cancel_harness_task(state: State<'_, AppState>, id: String) -> AppResult<HarnessTask> {
    state
        .db
        .with_conn(|conn| harness::cancel_task(conn, &id))
}

#[tauri::command]
pub fn retry_harness_task(state: State<'_, AppState>, id: String) -> AppResult<HarnessTask> {
    state
        .db
        .with_conn(|conn| harness::retry_task(conn, &id))
}

#[tauri::command]
pub fn update_harness_task_question(
    state: State<'_, AppState>,
    id: String,
    question_md: String,
) -> AppResult<HarnessTask> {
    state
        .db
        .with_conn(|conn| harness::update_task_question(conn, &id, &question_md))
}

#[tauri::command]
pub fn delete_harness_task(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| harness::delete_task(conn, &id))
}

fn resolve_mcp_exe() -> std::path::PathBuf {
    let file_name = if cfg!(windows) {
        "noteforge-mcp.exe"
    } else {
        "noteforge-mcp"
    };
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(explicit) = std::env::var("NOTEFORGE_MCP_EXE") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            candidates.push(std::path::PathBuf::from(trimmed));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(file_name));
            // Dev builds: the Tauri binary lives in target/debug while the
            // release MCP server is built into target/release.
            if let Some(target) = dir.parent() {
                candidates.push(target.join("release").join(file_name));
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("src-tauri").join("target").join("release").join(file_name));
    }
    candidates
        .iter()
        .find(|path| path.is_file())
        .cloned()
        .unwrap_or_else(|| {
            candidates
                .first()
                .cloned()
                .unwrap_or_else(|| std::path::PathBuf::from(file_name))
        })
}

fn yaml_single_quoted(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

#[tauri::command]
pub fn harness_mcp_info(state: State<'_, AppState>) -> AppResult<HarnessMcpInfo> {
    let db_path = state.db.path().to_path_buf();
    let data_dir = db_path
        .parent()
        .map(std::path::Path::to_path_buf)
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    let mcp_exe = resolve_mcp_exe();
    let mcp_exe_exists = mcp_exe.is_file();
    let exe_str = mcp_exe.to_string_lossy().to_string();
    let data_dir_str = data_dir.to_string_lossy().to_string();
    let db_path_str = db_path.to_string_lossy().to_string();

    let workbuddy_config = serde_json::to_string_pretty(&serde_json::json!({
        "mcpServers": {
            "noteforge": {
                "type": "stdio",
                "command": exe_str,
                "args": [],
                "env": {
                    "NOTEFORGE_DATA_DIR": data_dir_str,
                }
            }
        }
    }))
    .unwrap_or_default();

    let dsh_config = format!(
        "- insert:\n    - id: mcp-noteforge\n      name: \"@deepseek-ai/dsh-mcp-client\"\n      config:\n        serverName: noteforge\n        transport: stdio\n        command: {command}\n        args: []\n        env:\n          NOTEFORGE_DATA_DIR: {data_dir}\n        toolCallTimeoutMs: 180000\n        failOnStartupError: false\n",
        command = yaml_single_quoted(&exe_str),
        data_dir = yaml_single_quoted(&data_dir_str),
    );

    Ok(HarnessMcpInfo {
        mcp_exe: exe_str,
        mcp_exe_exists,
        data_dir: data_dir_str,
        db_path: db_path_str,
        tools: MCP_TOOL_NAMES.iter().map(|s| s.to_string()).collect(),
        workbuddy_config,
        dsh_config,
        prompt_example: "请用 noteforge 的 MCP 工具处理待整理任务：先用 get_pending_study_tasks 查看可领取列表，再用 claim_study_task(task_id=…) 领取（避免和其他 harness 重复）；领取后调用 render_pdf_page(task_id=…) 看题目截图，解题后用 save_markdown_note 写回解答笔记、用 create_flashcards 生成闪卡，最后 complete_study_task 标记完成。".into(),
    })
}

// ---------------------------------------------------------------------------
// v2.5.0 P1: Harness 配置自动检测 + MCP 一键注入
// ---------------------------------------------------------------------------

fn user_home_dir() -> Option<PathBuf> {
    // Windows 用 USERPROFILE（HOME 可能来自 Git Bash 等环境），Unix/macOS 用 HOME。
    #[cfg(windows)]
    let first = std::env::var_os("USERPROFILE");
    #[cfg(not(windows))]
    let first = std::env::var_os("HOME");
    first
        .filter(|value| !value.is_empty())
        .or_else(|| std::env::var_os("HOME").filter(|value| !value.is_empty()))
        .or_else(|| std::env::var_os("USERPROFILE").filter(|value| !value.is_empty()))
        .map(PathBuf::from)
}

#[tauri::command]
pub fn detect_harness_targets() -> AppResult<Vec<HarnessTargetInfo>> {
    let home = user_home_dir()
        .ok_or_else(|| AppError::Validation("无法确定当前用户主目录，请手动粘贴配置".into()))?;
    Ok(crate::harness_setup::detect_targets(&home))
}

#[tauri::command]
pub fn inject_harness_mcp_config(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<HarnessInjectResult> {
    let home = user_home_dir()
        .ok_or_else(|| AppError::Validation("无法确定当前用户主目录，请手动粘贴配置".into()))?;
    let db_path = state.db.path().to_path_buf();
    let data_dir = db_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let mcp_exe = resolve_mcp_exe();
    crate::harness_setup::inject_target(
        &home,
        &id,
        &mcp_exe.to_string_lossy(),
        &data_dir.to_string_lossy(),
    )
}

// ---------------------------------------------------------------------------
// Streamable HTTP MCP server (managed inside the desktop app)
// ---------------------------------------------------------------------------

const KEY_HTTP_ENABLED: &str = "mcp_http_enabled";
const KEY_HTTP_PORT: &str = "mcp_http_port";
const KEY_HTTP_ALLOW_LAN: &str = "mcp_http_allow_lan";
const KEY_HTTP_TOKEN: &str = "mcp_http_token";
const KEY_HTTP_READONLY_TOKEN: &str = "mcp_http_readonly_token";
pub const DEFAULT_MCP_HTTP_PORT: u16 = 8766;

struct HttpHandle {
    stop: Arc<AtomicBool>,
    thread: Option<thread::JoinHandle<()>>,
    bind: String,
    port: u16,
    allow_lan: bool,
    token: String,
    readonly_token: String,
}

pub struct HarnessMcpHttpState {
    inner: Mutex<Option<HttpHandle>>,
    audit: HttpAuditLog,
}

impl HarnessMcpHttpState {
    pub fn stopped() -> Self {
        Self {
            inner: Mutex::new(None),
            audit: new_audit_log(),
        }
    }

    /// Returns the most recent audit entries (oldest first), capped at `limit`.
    pub fn audit_snapshot(&self, limit: usize) -> Vec<crate::models::McpAuditEntry> {
        let Ok(guard) = self.audit.lock() else {
            return Vec::new();
        };
        let take = limit.clamp(1, 200);
        let skip = guard.len().saturating_sub(take);
        guard.iter().skip(skip).cloned().collect()
    }
}

fn read_setting(db: &Database, key: &str) -> AppResult<Option<String>> {
    db.with_conn(|conn| {
        Ok(conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                rusqlite::params![key],
                |r| r.get::<_, String>(0),
            )
            .ok())
    })
}

fn write_setting(db: &Database, key: &str, value: &str) -> AppResult<()> {
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            rusqlite::params![key, value, crate::db::repo::now_iso()],
        )?;
        Ok(())
    })
}

fn ensure_http_token(db: &Database) -> AppResult<String> {
    if let Some(tok) = read_setting(db, KEY_HTTP_TOKEN)? {
        let trimmed = tok.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(trimmed);
        }
    }
    let token = uuid::Uuid::new_v4().simple().to_string();
    write_setting(db, KEY_HTTP_TOKEN, &token)?;
    Ok(token)
}

fn ensure_readonly_token(db: &Database) -> AppResult<String> {
    if let Some(tok) = read_setting(db, KEY_HTTP_READONLY_TOKEN)? {
        let trimmed = tok.trim().to_string();
        if !trimmed.is_empty() {
            return Ok(trimmed);
        }
    }
    let token = uuid::Uuid::new_v4().simple().to_string();
    write_setting(db, KEY_HTTP_READONLY_TOKEN, &token)?;
    Ok(token)
}

fn configured_port(db: &Database) -> u16 {
    read_setting(db, KEY_HTTP_PORT)
        .ok()
        .flatten()
        .and_then(|s| s.parse::<u16>().ok())
        .filter(|p| *p != 0)
        .unwrap_or(DEFAULT_MCP_HTTP_PORT)
}

fn configured_allow_lan(db: &Database) -> bool {
    read_setting(db, KEY_HTTP_ALLOW_LAN)
        .ok()
        .flatten()
        .as_deref()
        == Some("1")
}

fn local_lan_ip() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("223.5.5.5:80").ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(v4) if !v4.is_loopback() => Some(v4),
        _ => None,
    }
}

fn http_status_url(port: u16, bind: &str, allow_lan: bool, running: bool) -> String {
    let host = if allow_lan {
        if running {
            local_lan_ip()
                .map(|ip| ip.to_string())
                .unwrap_or_else(|| "127.0.0.1".into())
        } else {
            local_lan_ip()
                .map(|ip| ip.to_string())
                .unwrap_or_else(|| "127.0.0.1".into())
        }
    } else {
        let _ = bind;
        "127.0.0.1".to_string()
    };
    format!("http://{host}:{port}/mcp")
}

fn status_from_inner(db: &Database, inner: &Option<HttpHandle>) -> AppResult<McpHttpStatus> {
    let port_setting = configured_port(db);
    let allow_lan_setting = configured_allow_lan(db);
    if let Some(h) = inner {
        return Ok(McpHttpStatus {
            supported: !cfg!(any(target_os = "android", target_os = "ios")),
            running: true,
            bind: h.bind.clone(),
            port: h.port,
            allow_lan: h.allow_lan,
            url: http_status_url(h.port, &h.bind, h.allow_lan, true),
            token: h.token.clone(),
            readonly_token: h.readonly_token.clone(),
            rate_limit_per_min: DEFAULT_RATE_LIMIT_PER_MIN,
            port_setting,
        });
    }
    let allow_lan = allow_lan_setting;
    Ok(McpHttpStatus {
        supported: !cfg!(any(target_os = "android", target_os = "ios")),
        running: false,
        bind: if allow_lan { "0.0.0.0".into() } else { "127.0.0.1".into() },
        port: port_setting,
        allow_lan,
        url: http_status_url(port_setting, if allow_lan { "0.0.0.0" } else { "127.0.0.1" }, allow_lan, false),
        token: ensure_http_token(db)?,
        readonly_token: ensure_readonly_token(db)?,
        rate_limit_per_min: DEFAULT_RATE_LIMIT_PER_MIN,
        port_setting,
    })
}

fn stop_inner(inner: &mut Option<HttpHandle>) {
    if let Some(mut h) = inner.take() {
        h.stop.store(true, Ordering::SeqCst);
        // Wake the accept loop immediately (it is non-blocking with 25ms sleep anyway).
        let target = if h.bind == "0.0.0.0" {
            format!("127.0.0.1:{}", h.port)
        } else {
            format!("{}:{}", h.bind, h.port)
        };
        let _ = TcpStream::connect(target);
        if let Some(t) = h.thread.take() {
            let _ = t.join();
        }
    }
}

fn start_inner(
    db: &Arc<Database>,
    http_state: &HarnessMcpHttpState,
    port: Option<u16>,
    allow_lan: Option<bool>,
    reset_token: bool,
) -> AppResult<McpHttpStatus> {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return Err(AppError::Validation("内置 HTTP MCP 服务仅在电脑端可用".into()));
    }
    let port_num = port.unwrap_or_else(|| configured_port(db));
    if port_num < 1024 {
        return Err(AppError::Validation("HTTP 端口需在 1024~65535 之间".into()));
    }
    let allow_lan = allow_lan.unwrap_or_else(|| configured_allow_lan(db));
    let token = if reset_token {
        let fresh = uuid::Uuid::new_v4().simple().to_string();
        write_setting(db, KEY_HTTP_TOKEN, &fresh)?;
        fresh
    } else {
        ensure_http_token(db)?
    };
    let readonly_token = if reset_token {
        let fresh = uuid::Uuid::new_v4().simple().to_string();
        write_setting(db, KEY_HTTP_READONLY_TOKEN, &fresh)?;
        fresh
    } else {
        ensure_readonly_token(db)?
    };

    {
        let mut guard = http_state.inner.lock().map_err(|_| AppError::Lock)?;
        if let Some(existing) = guard.as_ref() {
            let want_bind = if allow_lan { "0.0.0.0" } else { "127.0.0.1" };
            if existing.port == port_num
                && existing.bind == want_bind
                && existing.token == token
                && existing.readonly_token == readonly_token
            {
                return status_from_inner(db, &guard);
            }
        }
        stop_inner(&mut guard);

        let bind_str = if allow_lan { "0.0.0.0".to_string() } else { "127.0.0.1".to_string() };
        let bind_ip: IpAddr = bind_str.parse().unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
        let listener = TcpListener::bind((bind_ip, port_num)).map_err(|e| {
            AppError::Validation(format!(
                "HTTP MCP 端口 {port_num} 启动失败（可能被占用）：{e}"
            ))
        })?;
        let actual_port = listener.local_addr().map(|a| a.port()).unwrap_or(port_num);

        let data_dir = db
            .path()
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_else(|| PathBuf::from("."));
        let server = Arc::new(McpServer::new(Arc::clone(db), data_dir));
        let stop = Arc::new(AtomicBool::new(false));
        let stop_clone = Arc::clone(&stop);
        let auth = HttpAuth {
            read_write_token: token.clone(),
            read_only_token: readonly_token.clone(),
        };
        let audit = Arc::clone(&http_state.audit);
        let thread_handle = thread::spawn(move || {
            if let Err(err) = serve_http_with(
                server,
                listener,
                auth,
                stop_clone,
                DEFAULT_RATE_LIMIT_PER_MIN,
                audit,
            ) {
                eprintln!("[noteforge-mcp-http] server exited: {err}");
            }
        });

        write_setting(db, KEY_HTTP_PORT, &actual_port.to_string())?;
        write_setting(db, KEY_HTTP_ALLOW_LAN, if allow_lan { "1" } else { "0" })?;
        write_setting(db, KEY_HTTP_ENABLED, "1")?;

        *guard = Some(HttpHandle {
            stop,
            thread: Some(thread_handle),
            bind: bind_str,
            port: actual_port,
            allow_lan,
            token,
            readonly_token,
        });
        status_from_inner(db, &guard)
    }
}

fn stop_command_inner(db: &Database, http_state: &HarnessMcpHttpState) -> AppResult<McpHttpStatus> {
    {
        let mut guard = http_state.inner.lock().map_err(|_| AppError::Lock)?;
        stop_inner(&mut guard);
    }
    write_setting(db, KEY_HTTP_ENABLED, "0")?;
    let guard = http_state.inner.lock().map_err(|_| AppError::Lock)?;
    status_from_inner(db, &guard)
}

pub fn auto_start_http_if_enabled(db: &Arc<Database>, http_state: &HarnessMcpHttpState) {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return;
    }
    let enabled = read_setting(db, KEY_HTTP_ENABLED).ok().flatten().as_deref() == Some("1");
    if enabled {
        if let Err(err) = start_inner(db, http_state, None, None, false) {
            eprintln!("[noteforge-mcp-http] auto-start failed: {err}");
        }
    }
}

#[tauri::command]
pub fn get_harness_mcp_http_status(
    state: State<'_, AppState>,
    http_state: State<'_, HarnessMcpHttpState>,
) -> AppResult<McpHttpStatus> {
    let guard = http_state.inner.lock().map_err(|_| AppError::Lock)?;
    status_from_inner(&state.db, &guard)
}

#[tauri::command]
pub fn start_harness_mcp_http_server(
    state: State<'_, AppState>,
    http_state: State<'_, HarnessMcpHttpState>,
    port: Option<u16>,
    allow_lan: Option<bool>,
    reset_token: Option<bool>,
) -> AppResult<McpHttpStatus> {
    start_inner(
        &state.db,
        &http_state,
        port,
        allow_lan,
        reset_token.unwrap_or(false),
    )
}

#[tauri::command]
pub fn stop_harness_mcp_http_server(
    state: State<'_, AppState>,
    http_state: State<'_, HarnessMcpHttpState>,
) -> AppResult<McpHttpStatus> {
    stop_command_inner(&state.db, &http_state)
}

// ---------------------------------------------------------------------------
// One-click MCP self test: spawns noteforge-mcp over stdio and (when running)
// probes the embedded Streamable HTTP endpoint end-to-end.
// ---------------------------------------------------------------------------

fn spawn_mcp_stdio_test(exe: &Path, data_dir: &Path) -> Result<(i64, String, String, Vec<String>, Option<i64>), String> {
    let start = Instant::now();
    let mut cmd = Command::new(exe);
    cmd.env("NOTEFORGE_DATA_DIR", data_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().map_err(|e| format!("无法启动 noteforge-mcp：{e}"))?;
    let stdout = child.stdout.take().ok_or_else(|| "无法读取 MCP stdout".to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        let init = serde_json::json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "noteforge-self-test" } }
        });
        let list = serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} });
        let shelf = serde_json::json!({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": { "name": "list_bookshelf", "arguments": { "include_documents": false } }
        });
        for line in [init.to_string(), serde_json::json!({"jsonrpc":"2.0","method":"notifications/initialized"}).to_string(), list.to_string(), shelf.to_string()] {
            if writeln!(stdin, "{line}").is_err() {
                break;
            }
        }
        let _ = stdin.flush();
        drop(stdin);
    }

    let (tx, rx) = std::sync::mpsc::channel::<String>();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(l) => {
                    if tx.send(l).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });

    let deadline = Instant::now() + Duration::from_secs(15);
    let mut server_name = String::new();
    let mut protocol_version = String::new();
    let mut tool_names: Vec<String> = Vec::new();
    let mut bookshelf_count: Option<i64> = None;

    loop {
        let now = Instant::now();
        if now >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("MCP stdio 自检超时（15 秒未返回完整响应）".into());
        }
        match rx.recv_timeout(deadline - now) {
            Ok(line) => {
                let Ok(val) = serde_json::from_str::<serde_json::Value>(&line) else {
                    continue;
                };
                let id = val.get("id").and_then(|v| v.as_i64());
                match id {
                    Some(1) => {
                        server_name = val["result"]["serverInfo"]["name"]
                            .as_str()
                            .unwrap_or("")
                            .to_string();
                        protocol_version = val["result"]["protocolVersion"]
                            .as_str()
                            .unwrap_or("")
                            .to_string();
                    }
                    Some(2) => {
                        if let Some(arr) = val["result"]["tools"].as_array() {
                            tool_names = arr
                                .iter()
                                .filter_map(|t| t["name"].as_str().map(str::to_string))
                                .collect();
                        }
                    }
                    Some(3) => {
                        if let Some(text) = val["result"]["content"]
                            .as_array()
                            .and_then(|c| c.iter().find_map(|x| x["text"].as_str()))
                        {
                            if let Ok(body) = serde_json::from_str::<serde_json::Value>(text) {
                                bookshelf_count = body["courses"].as_array().map(|a| a.len() as i64);
                            }
                        }
                    }
                    _ => {}
                }
                if !server_name.is_empty() && !tool_names.is_empty() && bookshelf_count.is_some() {
                    break;
                }
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("MCP stdio 提前关闭或响应不完整".into());
            }
        }
    }

    let _ = child.kill();
    let _ = child.wait();
    let latency = start.elapsed().as_millis() as i64;
    Ok((latency, server_name, protocol_version, tool_names, bookshelf_count))
}

fn run_http_self_test(port: u16, token: &str) -> (bool, String) {
    let addr = format!("127.0.0.1:{port}");
    let init = serde_json::json!({
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "http-self-test" } }
    });
    match http_post_rpc(&addr, "/mcp", token, None, &init) {
        Ok((200, sid, body)) => {
            let parsed_ok = serde_json::from_str::<serde_json::Value>(&body)
                .ok()
                .and_then(|v| v["result"]["serverInfo"]["name"].as_str().map(str::to_string))
                .is_some();
            if !parsed_ok {
                return (false, format!("HTTP 200 但 initialize 响应异常：{}", &body[..body.len().min(120)]));
            }
            let list = serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {} });
            match http_post_rpc(&addr, "/mcp", token, sid.as_deref(), &list) {
                Ok((200, _, b2)) => {
                    let count = serde_json::from_str::<serde_json::Value>(&b2)
                        .ok()
                        .and_then(|v| v["result"]["tools"].as_array().map(|a| a.len()))
                        .unwrap_or(0);
                    if count >= MCP_TOOL_NAMES.len() {
                        (true, format!("HTTP 鉴权与 tools/list 正常（{count} 个工具）"))
                    } else {
                        (false, format!("HTTP tools/list 工具数异常：{count}"))
                    }
                }
                Ok((code, _, _)) => (false, format!("HTTP tools/list 返回状态码 {code}")),
                Err(e) => (false, format!("HTTP tools/list 请求失败：{e}")),
            }
        }
        Ok((code, _, _)) => {
            if code == 401 {
                (false, "HTTP 服务拒绝了自带 token（鉴权异常）".into())
            } else {
                (false, format!("HTTP initialize 返回状态码 {code}"))
            }
        }
        Err(e) => (false, format!("HTTP initialize 连接失败：{e}")),
    }
}

#[tauri::command]
pub async fn run_harness_mcp_self_test(
    state: State<'_, AppState>,
    http_state: State<'_, HarnessMcpHttpState>,
) -> AppResult<McpSelfTestReport> {
    let db_path = state.db.path().to_path_buf();
    let data_dir = db_path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    let mcp_exe = resolve_mcp_exe();
    let mcp_exe_str = mcp_exe.to_string_lossy().to_string();
    let mcp_exe_exists = mcp_exe.is_file();

    let http_probe: Option<(u16, String)> = {
        let guard = http_state.inner.lock().map_err(|_| AppError::Lock)?;
        guard.as_ref().map(|h| (h.port, h.token.clone()))
    };

    let report = tauri::async_runtime::spawn_blocking(move || -> McpSelfTestReport {
        if !mcp_exe_exists {
            return McpSelfTestReport {
                ok: false,
                mcp_exe: mcp_exe_str,
                mcp_exe_exists: false,
                stdio_ok: false,
                latency_ms: 0,
                server_name: String::new(),
                protocol_version: String::new(),
                tool_count: 0,
                tool_names: Vec::new(),
                bookshelf_count: None,
                http_checked: false,
                http_ok: None,
                http_detail: None,
                error: Some("未找到 noteforge-mcp 可执行文件。开发环境请先运行 cargo build --release --bin noteforge-mcp；安装版请确认安装目录完整。".into()),
            };
        }
        let stdio_result = spawn_mcp_stdio_test(&mcp_exe, &data_dir);
        let (http_checked, http_ok, http_detail) = match http_probe {
            Some((port, token)) => {
                let (ok, detail) = run_http_self_test(port, &token);
                (true, Some(ok), Some(detail))
            }
            None => (false, None, None),
        };
        match stdio_result {
            Ok((latency_ms, server_name, protocol_version, tool_names, bookshelf_count)) => {
                let tool_count = tool_names.len();
                let has_all_tools = MCP_TOOL_NAMES.iter().all(|expected| tool_names.iter().any(|t| t == expected));
                let http_pass = http_ok.unwrap_or(true);
                let ok = has_all_tools && bookshelf_count.is_some() && http_pass;
                let error = if !has_all_tools {
                    Some("tools/list 返回的工具不完整，可能 noteforge-mcp 版本过旧，请重新构建。".into())
                } else if !http_pass {
                    http_detail.clone()
                } else {
                    None
                };
                McpSelfTestReport {
                    ok,
                    mcp_exe: mcp_exe_str,
                    mcp_exe_exists: true,
                    stdio_ok: true,
                    latency_ms,
                    server_name,
                    protocol_version,
                    tool_count,
                    tool_names,
                    bookshelf_count,
                    http_checked,
                    http_ok,
                    http_detail,
                    error,
                }
            }
            Err(err) => McpSelfTestReport {
                ok: false,
                mcp_exe: mcp_exe_str,
                mcp_exe_exists: true,
                stdio_ok: false,
                latency_ms: 0,
                server_name: String::new(),
                protocol_version: String::new(),
                tool_count: 0,
                tool_names: Vec::new(),
                bookshelf_count: None,
                http_checked,
                http_ok,
                http_detail,
                error: Some(err),
            },
        }
    })
    .await
    .map_err(|e| AppError::Validation(format!("自检任务异常：{e}")))?;

    Ok(report)
}
