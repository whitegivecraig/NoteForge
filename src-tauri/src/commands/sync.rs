use std::collections::HashSet;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use rusqlite::{params, Connection, OptionalExtension};
use tauri::{AppHandle, Emitter, State};

use crate::db::repo::now_iso;
use crate::db::sync;
use crate::db::sync_v2;
use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::models::{
    AttachmentTransferResult, IntegrityReport, ResolveConflictResult, SyncBundle, SyncConflict,
    SyncFeed, SyncMergeReport, SyncStatusView, WebDavConfigView, WebDavSyncReport,
};
use crate::secrets;
use crate::AppState;

#[cfg(target_os = "android")]
mod android_webdav;

#[cfg(target_os = "android")]
use android_webdav::AttoWebDavStorage as PlatformWebDavStorage;
#[cfg(not(target_os = "android"))]
type PlatformWebDavStorage = CurlWebDavStorage;

const WEBDAV_SETTING_KEY: &str = "webdav_config";
const WEBDAV_SECRET_ID: &str = "__webdav__";

/// WebDAV 同步进度（`nf-sync-progress` 事件载荷）：前端设置页据此显示上传/下载到了哪一步。
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncProgress {
    /// 给用户看的中文说明，如「正在上传附件 3/21：概率论.pdf」
    pub text: String,
    /// 当前阶段已完成 / 总文件数（无文件阶段为 0/0）
    pub file_done: usize,
    pub file_total: usize,
    /// 当前阶段已传 / 总字节数（下载阶段总量未知时为 0）
    pub bytes_done: u64,
    pub bytes_total: u64,
}
/// "0" = 仅同步文字：不同步 PDF / 图片附件（缺省为 "1"，保持旧行为）。
const WEBDAV_SYNC_ATTACHMENTS_KEY: &str = "webdav_sync_attachments";

fn webdav_sync_attachments_enabled(conn: &Connection) -> AppResult<bool> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![WEBDAV_SYNC_ATTACHMENTS_KEY],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw.as_deref() != Some("0"))
}

fn load_webdav_settings(state: &AppState) -> AppResult<(String, String, bool)> {
    let raw: Option<String> = state.db.with_conn(|conn| {
        conn.query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![WEBDAV_SETTING_KEY],
            |r| r.get(0),
        )
        .optional()
        .map_err(AppError::from)
    })?;
    let (url, username) = if let Some(json_str) = raw {
        let v: serde_json::Value = serde_json::from_str(&json_str).unwrap_or_default();
        (
            v.get("url").and_then(|s| s.as_str()).unwrap_or("").to_string(),
            v.get("username").and_then(|s| s.as_str()).unwrap_or("").to_string(),
        )
    } else {
        (String::new(), String::new())
    };
    let has_password = secrets::get_provider_secret(state.db.path(), WEBDAV_SECRET_ID)?
        .is_some();
    Ok((url, username, has_password))
}

#[tauri::command]
pub fn get_webdav_config(state: State<'_, AppState>) -> AppResult<WebDavConfigView> {
    ensure_split_migration(&state)?;
    let (url, username, has_password) = load_webdav_settings(&state)?;
    let sync_attachments = state.db.with_conn(webdav_sync_attachments_enabled)?;
    Ok(WebDavConfigView {
        url,
        username,
        has_password,
        sync_attachments,
    })
}

/// 切换「同步 PDF / 图片附件」：关闭后只同步文字（笔记、闪卡、摘录、批注等），
/// 附件改为在书架 / 同步面板按单本手动上传或下载。
#[tauri::command]
pub fn set_webdav_sync_attachments(
    state: State<'_, AppState>,
    enabled: bool,
) -> AppResult<WebDavConfigView> {
    let now = now_iso();
    state.db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![
                WEBDAV_SYNC_ATTACHMENTS_KEY,
                if enabled { "1" } else { "0" },
                now
            ],
        )?;
        Ok(())
    })?;
    get_webdav_config(state)
}

/// Returns the stored WebDAV password so the Android native sync bridge can
/// send HTTP Basic auth (the native HttpURLConnection layer cannot read the
/// encrypted secret store directly).
#[tauri::command]
pub fn get_webdav_password(state: State<'_, AppState>) -> AppResult<Option<String>> {
    secrets::get_provider_secret(state.db.path(), WEBDAV_SECRET_ID)
}

/// 局域网客户端配置与 WebDAV 云配置彻底分开保存，两者可以同时配置、同时同步，
/// 不再互相覆盖同一份地址/密码。
const LAN_CLIENT_SETTING_KEY: &str = "lan_client_config";
const LAN_CLIENT_SECRET_ID: &str = "__lan_client__";

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanClientConfigView {
    pub url: String,
    pub has_password: bool,
}

#[tauri::command]
pub fn get_lan_client_config(state: State<'_, AppState>) -> AppResult<LanClientConfigView> {
    ensure_split_migration(&state)?;
    let url: String = state
        .db
        .with_conn(|conn| {
            conn.query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![LAN_CLIENT_SETTING_KEY],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(Into::into)
        })?
        .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
        .and_then(|val| val.get("url").and_then(|u| u.as_str()).map(str::to_string))
        .unwrap_or_default();
    let has_password = secrets::get_provider_secret(state.db.path(), LAN_CLIENT_SECRET_ID)?
        .is_some();
    Ok(LanClientConfigView { url, has_password })
}

#[tauri::command]
pub fn get_lan_client_password(state: State<'_, AppState>) -> AppResult<Option<String>> {
    secrets::get_provider_secret(state.db.path(), LAN_CLIENT_SECRET_ID)
}

#[tauri::command]
pub fn save_lan_client_config(
    state: State<'_, AppState>,
    url: String,
    password: Option<String>,
) -> AppResult<LanClientConfigView> {
    let clean_url = url.trim().trim_end_matches('/').to_string();
    if !clean_url.is_empty()
        && !clean_url.starts_with("http://")
        && !clean_url.starts_with("https://")
    {
        return Err(AppError::Validation("局域网地址必须以 http:// 开头".into()));
    }
    let val = serde_json::json!({ "url": clean_url }).to_string();
    let now = now_iso();
    state.db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![LAN_CLIENT_SETTING_KEY, val, now],
        )?;
        Ok(())
    })?;
    if let Some(pw) = password.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        if pw.len() != 6 || !pw.bytes().all(|b| b.is_ascii_digit()) {
            return Err(AppError::Validation("局域网配对码必须是 6 位数字".into()));
        }
        secrets::set_provider_secret(state.db.path(), LAN_CLIENT_SECRET_ID, &pw)?;
    }
    get_lan_client_config(state)
}

/// 一次性迁移旧版共用配置：以前平板把电脑局域网地址（:8765）和 6 位配对码
/// 填在 WebDAV 配置槽里，拆分后自动搬到独立的局域网客户端配置，云存储槽留空，
/// 这样旧用户不必重填，也能再单独配置 WebDAV 云端实现双通道并存。
const SPLIT_MIGRATION_KEY: &str = "sync_config_split_v1";

fn ensure_split_migration(state: &AppState) -> AppResult<()> {
    let done: bool = state.db.with_conn(|conn| -> AppResult<bool> {
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![SPLIT_MIGRATION_KEY],
                |r| r.get(0),
            )
            .optional()?;
        Ok(raw.as_deref() == Some("1"))
    })?;
    if done {
        return Ok(());
    }
    let (url, _username, _has_password) = load_webdav_settings(state)?;
    let trimmed = url.trim();
    // NoteForge 局域网 hub 固定使用 8765 端口；只迁移这种地址，避免误伤 HTTP WebDAV。
    if trimmed.starts_with("http://") && trimmed.contains(":8765") {
        let pass = secrets::get_provider_secret(state.db.path(), WEBDAV_SECRET_ID)?;
        let now = now_iso();
        let lan_val = serde_json::json!({ "url": trimmed }).to_string();
        let empty_val = serde_json::json!({ "url": "", "username": "" }).to_string();
        state.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![LAN_CLIENT_SETTING_KEY, lan_val, now],
            )?;
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![WEBDAV_SETTING_KEY, empty_val, now],
            )?;
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![SPLIT_MIGRATION_KEY, "1", now],
            )?;
            Ok(())
        })?;
        if let Some(pw) = pass {
            secrets::set_provider_secret(state.db.path(), LAN_CLIENT_SECRET_ID, &pw)?;
        }
        secrets::delete_provider_secret(state.db.path(), WEBDAV_SECRET_ID)?;
    } else {
        state.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                params![SPLIT_MIGRATION_KEY, "1", now_iso()],
            )?;
            Ok(())
        })?;
    }
    Ok(())
}

#[tauri::command]
pub fn save_webdav_config(
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: Option<String>,
) -> AppResult<WebDavConfigView> {
    let clean_url = url.trim().trim_end_matches('/').to_string();
    let clean_user = username.trim().to_string();
    if !clean_url.is_empty() && !clean_url.starts_with("http://") && !clean_url.starts_with("https://") {
        return Err(AppError::Validation("WebDAV 地址必须以 http:// 或 https:// 开头".into()));
    }
    let val = serde_json::json!({
        "url": clean_url,
        "username": clean_user,
    })
    .to_string();
    let now = now_iso();
    state.db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![WEBDAV_SETTING_KEY, val, now],
        )?;
        Ok(())
    })?;
    if let Some(pw) = password {
        if !pw.trim().is_empty() {
            secrets::set_provider_secret(state.db.path(), WEBDAV_SECRET_ID, pw.trim())?;
        }
    }
    get_webdav_config(state)
}

fn encode_path_segment(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() * 2);
    for &b in raw.as_bytes() {
        let is_unreserved = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~');
        if is_unreserved {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Timeout for one file transfer: small control requests keep 60s, while large
/// attachments get extra headroom (roughly 128 KiB/s floor, capped at 15 minutes)
/// so weak networks don't abort mid-upload.
fn transfer_timeout_secs(bytes: u64) -> u64 {
    (60 + bytes / (128 * 1024)).min(900)
}

/// Turn curl's English transport errors into actionable Chinese guidance.
fn humanize_curl_error(stderr: &str) -> String {
    let trimmed = stderr.trim();
    if trimmed.is_empty() {
        return "WebDAV 网络错误：请求没有返回详情，请检查网络后重试".into();
    }
    let lower = trimmed.to_lowercase();
    let reason = if lower.contains("could not resolve host")
        || lower.contains("name or service not known")
        || lower.contains("temporary failure in name resolution")
        || lower.contains("could not resolve proxy")
    {
        "无法连接 WebDAV 服务器：域名解析失败，请检查服务器地址和网络"
    } else if lower.contains("connection refused") {
        "无法连接 WebDAV 服务器：连接被拒绝，请确认地址和端口正确"
    } else if lower.contains("could not connect to server") || lower.contains("failed to connect") {
        "无法连接 WebDAV 服务器：连接失败，请确认地址和端口正确且服务已启动"
    } else if lower.contains("timed out") || lower.contains("operation too slow") {
        "连接 WebDAV 服务器超时，请检查网络或稍后重试"
    } else if lower.contains("ssl") || lower.contains("certificate") {
        "HTTPS 证书校验失败，请检查服务器证书或地址是否正确"
    } else if lower.contains("login denied") || lower.contains("authentication") {
        "WebDAV 认证失败，请检查账号和密码"
    } else if lower.contains("no space left") {
        "保存失败：本机磁盘空间不足"
    } else {
        return format!("WebDAV 网络错误：{trimmed}");
    };
    reason.to_string()
}

/// Human-friendly explanation for a WebDAV HTTP status code.
fn http_status_hint(code: u16) -> String {
    let reason = match code {
        401 => "账号或密码不正确",
        403 => "没有权限访问该目录",
        404 => "远端路径不存在",
        405 => "服务器不允许该操作",
        409 => "远端目录不存在或发生冲突",
        413 => "文件过大，服务器拒绝接收",
        423 => "远端资源被锁定，请稍后重试",
        429 => "请求过于频繁，请稍后重试",
        507 => "WebDAV 服务器空间不足",
        500..=599 => "WebDAV 服务器暂时异常，请稍后重试",
        _ => return format!("HTTP {code}"),
    };
    format!("HTTP {code}：{reason}")
}

fn webdav_curl(
    method: &str,
    url: &str,
    user: &str,
    pass: &str,
    extra_args: &[&str],
) -> AppResult<(u16, Vec<u8>)> {
    // Control requests get 25s; large attachment transfers pass their own timeout.
    webdav_curl_with_timeout(method, url, user, pass, extra_args, 25)
}

fn webdav_curl_with_timeout(
    method: &str,
    url: &str,
    user: &str,
    pass: &str,
    extra_args: &[&str],
    max_time_secs: u64,
) -> AppResult<(u16, Vec<u8>)> {
    let mut config_lines = vec![
        format!("url = \"{}\"", url.replace('"', "\\\"")),
    ];
    if !user.is_empty() || !pass.is_empty() {
        let escaped_u = user.replace('\\', "\\\\").replace('"', "\\\"");
        let escaped_p = pass.replace('\\', "\\\\").replace('"', "\\\"");
        config_lines.push(format!("user = \"{escaped_u}:{escaped_p}\""));
    }
    let config_body = config_lines.join("\n");
    let max_time = max_time_secs.to_string();

    let mut cmd = Command::new("curl");
    cmd.args([
        "--silent",
        "--show-error",
        "--connect-timeout",
        "10",
        "--max-time",
        &max_time,
        "-X",
        method,
        "-w",
        "\n%{http_code}",
        "--config",
        "-",
    ]);
    cmd.args(extra_args);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| AppError::Validation(format!("无法启动 WebDAV 客户端：{e}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(config_body.as_bytes());
    }
    let out = child
        .wait_with_output()
        .map_err(|e| AppError::Validation(format!("WebDAV 请求失败：{e}")))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(AppError::Validation(humanize_curl_error(&stderr)));
    }
    let stdout = out.stdout;
    if let Some(pos) = stdout.iter().rposition(|&b| b == b'\n') {
        let code_str = String::from_utf8_lossy(&stdout[pos + 1..]).trim().to_string();
        let code = code_str.parse::<u16>().unwrap_or(0);
        Ok((code, stdout[..pos].to_vec()))
    } else {
        let code = String::from_utf8_lossy(&stdout).trim().parse::<u16>().unwrap_or(0);
        Ok((code, Vec::new()))
    }
}

fn empty_merge() -> SyncMergeReport {
    SyncMergeReport {
        courses_inserted: 0,
        courses_updated: 0,
        notes_inserted: 0,
        notes_updated: 0,
        flashcards_inserted: 0,
        flashcards_updated: 0,
        review_logs_inserted: 0,
        harness_tasks_inserted: 0,
        harness_tasks_updated: 0,
        deadlines_inserted: 0,
        deadlines_updated: 0,
        skipped_older: 0,
        changed_rows: 0,
    }
}

fn add_merge(acc: &mut SyncMergeReport, r: &SyncMergeReport) {
    acc.courses_inserted += r.courses_inserted;
    acc.courses_updated += r.courses_updated;
    acc.notes_inserted += r.notes_inserted;
    acc.notes_updated += r.notes_updated;
    acc.flashcards_inserted += r.flashcards_inserted;
    acc.flashcards_updated += r.flashcards_updated;
    acc.review_logs_inserted += r.review_logs_inserted;
    acc.harness_tasks_inserted += r.harness_tasks_inserted;
    acc.harness_tasks_updated += r.harness_tasks_updated;
    acc.deadlines_inserted += r.deadlines_inserted;
    acc.deadlines_updated += r.deadlines_updated;
    acc.skipped_older += r.skipped_older;
    acc.changed_rows += r.changed_rows;
}

fn extract_hrefs(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(lt) = rest.find('<') {
        let after_lt = &rest[lt + 1..];
        if after_lt.starts_with('/') || after_lt.starts_with('!') || after_lt.starts_with('?') {
            rest = after_lt;
            continue;
        }
        let Some(gt) = after_lt.find('>') else {
            break;
        };
        let tag_head = &after_lt[..gt];
        let name = tag_head
            .split_whitespace()
            .next()
            .unwrap_or("")
            .trim_end_matches('/');
        let local = name.rsplit(':').next().unwrap_or(name);
        if local.eq_ignore_ascii_case("href") {
            let body = &after_lt[gt + 1..];
            let Some(end) = body.find('<') else {
                break;
            };
            let href = body[..end].trim();
            if !href.is_empty() {
                out.push(href.to_string());
            }
            rest = &body[end..];
        } else {
            rest = &after_lt[gt + 1..];
        }
    }
    out
}

fn origin_of(base_url: &str) -> String {
    if let Some(sep) = base_url.find("://") {
        let scheme = &base_url[..sep + 3];
        let host = base_url[sep + 3..].split('/').next().unwrap_or("");
        if !host.is_empty() {
            return format!("{scheme}{host}");
        }
    }
    base_url.trim_end_matches('/').to_string()
}

fn resolve_href(base_url: &str, href: &str, fallback_dir: &str) -> String {
    if href.starts_with("http://") || href.starts_with("https://") {
        href.to_string()
    } else if href.starts_with('/') {
        format!("{}{}", origin_of(base_url), href)
    } else {
        format!("{fallback_dir}/{}", href.trim_start_matches('/'))
    }
}

fn feed_peer_label(feed_url: &str) -> String {
    let name = feed_url
        .split('?')
        .next()
        .unwrap_or(feed_url)
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("未知设备")
        .trim_end_matches(".json");
    // Device ids are 32 hex chars; shorten for a readable warning list.
    if name.len() > 10 {
        format!("{}…{}", &name[..6], &name[name.len() - 4..])
    } else {
        name.to_string()
    }
}

fn attachment_part_path(target: &Path) -> PathBuf {
    let mut name = target
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_else(|| std::ffi::OsString::from("attachment"));
    name.push(".part");
    target.with_file_name(name)
}

fn replace_file(part: &Path, target: &Path) -> bool {
    if target.exists() {
        let _ = std::fs::remove_file(target);
    }
    std::fs::rename(part, target).is_ok()
}

/// Downloads into a `.part` file and resumes from the existing partial bytes
/// with `curl -C -`, so interrupted large attachments continue next sync.
fn fetch_attachment_to_part(
    url: &str,
    user: &str,
    pass: &str,
    part: &Path,
    timeout_secs: u64,
) -> AppResult<(u16, Vec<u8>)> {
    let local = part.to_string_lossy().to_string();
    let has_partial = std::fs::metadata(part).map(|m| m.len() > 0).unwrap_or(false);
    let mut args: Vec<&str> = Vec::new();
    if has_partial {
        args.push("-C");
        args.push("-");
    }
    args.push("-o");
    args.push(&local);
    webdav_curl_with_timeout("GET", url, user, pass, &args, timeout_secs)
}

/// Serializes outbound WebDAV work on Tauri's blocking thread pool. A slow
/// public-internet WebDAV server must never starve the async IPC workers that
/// serve quick commands such as `run_db_self_test` or `get_sync_status`.
static WEBDAV_OP_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

async fn run_webdav_blocking<T, F>(work: F) -> AppResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> AppResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = WEBDAV_OP_LOCK.lock().map_err(|_| AppError::Lock)?;
        work()
    })
    .await
    .map_err(|err| AppError::Validation(format!("云端任务未能完成：{err}")))?
}

/// Storage abstraction for sync transports. The current desktop implementation is
/// WebDAV over curl; object storage or a self-hosted gateway can implement the same
/// small surface without touching merge/feed logic.
pub trait WebDavStorage {
    fn mkcol(&self, url: &str) -> AppResult<(u16, Vec<u8>)>;
    fn propfind(&self, url: &str) -> AppResult<(u16, Vec<u8>)>;
    fn get(&self, url: &str) -> AppResult<(u16, Vec<u8>)>;
    fn head(&self, url: &str) -> AppResult<(u16, Vec<u8>)>;
    fn put_file(&self, url: &str, local: &Path, timeout_secs: u64) -> AppResult<(u16, Vec<u8>)>;
    fn put_bytes(&self, url: &str, bytes: &[u8], timeout_secs: u64) -> AppResult<(u16, Vec<u8>)>;
    fn move_to(
        &self,
        url: &str,
        destination: &str,
        extra_headers: &[(&str, String)],
    ) -> AppResult<(u16, Vec<u8>)>;
    fn delete(&self, url: &str) -> AppResult<(u16, Vec<u8>)>;
    fn get_to_file(
        &self,
        url: &str,
        target: &Path,
        resume: bool,
        timeout_secs: u64,
    ) -> AppResult<(u16, Vec<u8>)>;

    /// Lists direct child resource names of a collection in ONE PROPFIND.
    /// Used to replace dozens of serial HEAD requests over high-latency links.
    fn list_remote_names(&self, url: &str) -> Option<Vec<String>> {
        let (code, body) = self.propfind(url).ok()?;
        if !(200..300).contains(&code) {
            return None;
        }
        let xml = String::from_utf8_lossy(&body);
        let names = extract_hrefs(&xml)
            .into_iter()
            .filter_map(|href| {
                let trimmed = href.trim_end_matches('/');
                trimmed.rsplit('/').next().map(|s| s.to_string())
            })
            .collect();
        Some(names)
    }
}

pub struct CurlWebDavStorage {
    user: String,
    pass: String,
}

impl CurlWebDavStorage {
    pub fn new(user: impl Into<String>, pass: impl Into<String>) -> Self {
        Self {
            user: user.into(),
            pass: pass.into(),
        }
    }
}

impl WebDavStorage for CurlWebDavStorage {
    fn mkcol(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        webdav_curl("MKCOL", url, &self.user, &self.pass, &[])
    }

    fn propfind(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        webdav_curl("PROPFIND", url, &self.user, &self.pass, &["-H", "Depth: 1"])
    }

    fn get(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        webdav_curl("GET", url, &self.user, &self.pass, &[])
    }

    fn head(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        webdav_curl("HEAD", url, &self.user, &self.pass, &["-I"])
    }

    fn put_file(&self, url: &str, local: &Path, timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
        let local_str = local.to_string_lossy().to_string();
        webdav_curl_with_timeout(
            "PUT",
            url,
            &self.user,
            &self.pass,
            &["-T", &local_str],
            timeout_secs,
        )
    }

    fn put_bytes(&self, url: &str, bytes: &[u8], timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
        let tmp = std::env::temp_dir().join(format!("nf-put-{}.bin", uuid::Uuid::new_v4()));
        std::fs::write(&tmp, bytes)?;
        let result = self.put_file(url, &tmp, timeout_secs);
        let _ = std::fs::remove_file(&tmp);
        result
    }

    fn move_to(
        &self,
        url: &str,
        destination: &str,
        extra_headers: &[(&str, String)],
    ) -> AppResult<(u16, Vec<u8>)> {
        let mut header_values = vec![format!("Destination: {destination}")];
        for (name, value) in extra_headers {
            header_values.push(format!("{name}: {value}"));
        }
        let mut args: Vec<&str> = Vec::new();
        for header in &header_values {
            args.push("-H");
            args.push(header);
        }
        webdav_curl("MOVE", url, &self.user, &self.pass, &args)
    }

    fn delete(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
        webdav_curl("DELETE", url, &self.user, &self.pass, &[])
    }

    fn get_to_file(
        &self,
        url: &str,
        target: &Path,
        resume: bool,
        timeout_secs: u64,
    ) -> AppResult<(u16, Vec<u8>)> {
        if resume {
            fetch_attachment_to_part(url, &self.user, &self.pass, target, timeout_secs)
        } else {
            let local = target.to_string_lossy().to_string();
            webdav_curl_with_timeout(
                "GET",
                url,
                &self.user,
                &self.pass,
                &["-o", &local],
                timeout_secs,
            )
        }
    }
}

const ATTACHMENT_CHUNK_SIZE: usize = 4 * 1024 * 1024;
const CHUNK_UPLOAD_THRESHOLD: u64 = (ATTACHMENT_CHUNK_SIZE as u64) + 1;

/// Detect Nextcloud/ownCloud chunked upload v2 support through the server's
/// public `status.php`. Returns the per-user `uploads/` root, or `None` when
/// the server should use plain whole-file PUT.
fn detect_chunk_upload_root(
    base_url: &str,
    username: &str,
    storage: &dyn WebDavStorage,
) -> Option<String> {
    let origin = origin_of(base_url);
    let (code, body) = storage.get(&format!("{origin}/status.php")).ok()?;
    if !(200..300).contains(&code) {
        return None;
    }
    let text = String::from_utf8_lossy(&body).to_lowercase();
    if !text.contains("nextcloud") && !text.contains("owncloud") {
        return None;
    }
    let marker = "/remote.php/dav/files/";
    if let Some(pos) = base_url.find(marker) {
        let rest = &base_url[pos + marker.len()..];
        let segment = rest.split('/').next().unwrap_or("").trim();
        if !segment.is_empty() {
            return Some(format!("{origin}/remote.php/dav/uploads/{segment}"));
        }
    }
    let clean_user = username.trim();
    if clean_user.is_empty() {
        return None;
    }
    Some(format!(
        "{origin}/remote.php/dav/uploads/{}",
        encode_path_segment(clean_user)
    ))
}

fn parse_chunk_indices(xml: &str) -> HashSet<usize> {
    let mut out = HashSet::new();
    for href in extract_hrefs(xml) {
        let name = href.trim_end_matches('/').rsplit('/').next().unwrap_or("");
        if name.len() == 6 && name.chars().all(|c| c.is_ascii_digit()) {
            if let Ok(index) = name.parse::<usize>() {
                out.insert(index);
            }
        }
    }
    out
}

/// Upload one blob through Nextcloud/ownCloud chunked upload v2. Existing chunks
/// from an interrupted run are detected via PROPFIND and reused; the final
/// `.file` MOVE with OC-Total-Length commits the assembled blob atomically.
fn upload_blob_chunked(
    storage: &dyn WebDavStorage,
    uploads_root: &str,
    blob_url: &str,
    local: &Path,
    sha256: &str,
    device_id: &str,
    bytes: u64,
) -> Result<(), String> {
    let safe_device: String = device_id.chars().take(8).collect();
    let safe_sha: String = sha256.chars().take(16).collect();
    let upload_id = format!("nf-{safe_device}-{safe_sha}");
    let dir_url = format!("{uploads_root}/{upload_id}");
    match storage.mkcol(&dir_url) {
        Ok((code, _)) if (200..300).contains(&code) || code == 405 => {}
        Ok((code, _)) => return Err(http_status_hint(code)),
        Err(err) => return Err(err.to_string()),
    }

    let existing = match storage.propfind(&dir_url) {
        Ok((code, body)) if (200..300).contains(&code) => {
            parse_chunk_indices(&String::from_utf8_lossy(&body))
        }
        _ => HashSet::new(),
    };

    let total_chunks = ((bytes as usize) + ATTACHMENT_CHUNK_SIZE - 1) / ATTACHMENT_CHUNK_SIZE;
    let mut file = std::fs::File::open(local).map_err(|e| format!("打开附件失败：{e}"))?;
    let mut buffer = vec![0u8; ATTACHMENT_CHUNK_SIZE];
    for index in 0..total_chunks {
        let offset = (index * ATTACHMENT_CHUNK_SIZE) as u64;
        let expected_len = std::cmp::min(ATTACHMENT_CHUNK_SIZE as u64, bytes - offset) as usize;
        if existing.contains(&index) {
            continue;
        }
        file.seek(SeekFrom::Start(offset))
            .map_err(|e| format!("读取附件失败：{e}"))?;
        let mut filled = 0usize;
        while filled < expected_len {
            let n = file
                .read(&mut buffer[filled..expected_len])
                .map_err(|e| format!("读取附件失败：{e}"))?;
            if n == 0 {
                return Err("读取附件时提前到达文件末尾".into());
            }
            filled += n;
        }
        let chunk_url = format!("{dir_url}/{index:06}");
        let chunk_timeout = transfer_timeout_secs(expected_len as u64);
        let mut uploaded = false;
        let mut last_problem = String::new();
        for _ in 0..2 {
            match storage.put_bytes(&chunk_url, &buffer[..expected_len], chunk_timeout) {
                Ok((code, _)) if (200..300).contains(&code) => {
                    uploaded = true;
                    break;
                }
                Ok((code, _)) => {
                    last_problem = http_status_hint(code);
                    if !(500..=599).contains(&code) && code != 429 {
                        break;
                    }
                }
                Err(err) => last_problem = err.to_string(),
            }
        }
        if !uploaded {
            return Err(format!(
                "分块 {}/{} 上传失败：{}（已保留已完成分块，下次同步续传）",
                index + 1,
                total_chunks,
                last_problem
            ));
        }
    }

    let commit_url = format!("{dir_url}/.file");
    let total_header = bytes.to_string();
    match storage.move_to(
        &commit_url,
        blob_url,
        &[("OC-Total-Length", total_header)],
    ) {
        Ok((code, _)) if (200..300).contains(&code) || code == 201 || code == 204 => Ok(()),
        Ok((code, _)) => {
            if !(500..=599).contains(&code) && code != 429 {
                let _ = storage.delete(&dir_url);
            }
            Err(format!("提交分块附件失败：{}", http_status_hint(code)))
        }
        Err(err) => Err(format!("提交分块附件失败：{err}")),
    }
}

/// Async: performs blocking curl calls (up to 60s each) — must not block the main thread.
/// Sync engine 2.0: per-device incremental feeds (HLC change log), conflict snapshots,
/// content-addressed attachment blobs, one-time legacy bundle migration.
#[tauri::command]
pub async fn webdav_sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<WebDavSyncReport> {
    ensure_split_migration(&state)?;
    let (base_url, user, _) = load_webdav_settings(&state)?;
    if base_url.trim().is_empty() {
        return Err(AppError::Validation("请先配置 WebDAV 服务器地址".into()));
    }
    let pass = secrets::get_provider_secret(state.db.path(), WEBDAV_SECRET_ID)?.unwrap_or_default();
    let db = state.db.clone();
    run_webdav_blocking(move || {
        let storage = PlatformWebDavStorage::new(user.clone(), pass);
        // 每个阶段把进度发给前端；应用未打开设置页时没人监听，emit 失败忽略即可。
        let progress_cb = |p: SyncProgress| {
            let _ = app.emit("nf-sync-progress", p);
        };
        webdav_sync_with_progress(&db, &base_url, &user, &storage, Some(&progress_cb))
    })
    .await
}

#[allow(dead_code)]
pub fn webdav_sync_with_storage(
    db: &Database,
    base_url: &str,
    storage_user: &str,
    storage: &dyn WebDavStorage,
) -> AppResult<WebDavSyncReport> {
    webdav_sync_with_progress(db, base_url, storage_user, storage, None)
}

pub(crate) fn webdav_sync_with_progress(
    db: &Database,
    base_url: &str,
    storage_user: &str,
    storage: &dyn WebDavStorage,
    progress: Option<&dyn Fn(SyncProgress)>,
) -> AppResult<WebDavSyncReport> {
    let emit_progress =
        |text: String, file_done: usize, file_total: usize, bytes_done: u64, bytes_total: u64| {
            if let Some(cb) = progress {
                cb(SyncProgress {
                    text,
                    file_done,
                    file_total,
                    bytes_done,
                    bytes_total,
                });
            }
        };
    emit_progress("正在连接 WebDAV 服务器…".to_string(), 0, 0, 0, 0);
    let root_url = format!("{}/noteforge", base_url.trim_end_matches('/'));
    let sync_dir_url = format!("{root_url}/sync-v2");
    let blobs_url = format!("{root_url}/blobs");
    let captures_url = format!("{root_url}/harness-captures");
    let clips_url = format!("{root_url}/clips");
    let ink_url = format!("{root_url}/ink");
    let legacy_bundle_url = format!("{root_url}/sync-bundle.json");

    // WebDAV directories only need to be created once per server root. On a
    // high-latency public server four MKCOL round-trips on every 45s auto sync
    // waste over a second and keep the sync worker busy.
    static WEBDAV_DIRS_READY_FOR: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
    let dirs_ready = WEBDAV_DIRS_READY_FOR
        .lock()
        .ok()
        .and_then(|guard| guard.clone())
        .as_deref()
        == Some(root_url.as_str());
    if !dirs_ready {
        let dirs = vec![
            root_url.clone(),
            format!("{root_url}/library"),
            sync_dir_url.clone(),
            blobs_url.clone(),
            captures_url.clone(),
            clips_url.clone(),
            ink_url.clone(),
        ];
        // The first MKCOL doubles as the connectivity probe: if the server cannot be
        // reached at all, fail fast instead of burning a connect timeout on every
        // directory and on the legacy/feed requests that follow.
        for (index, dir) in dirs.iter().enumerate() {
            match storage.mkcol(dir) {
                Ok(_) => {}
                Err(err) if index == 0 => {
                    // `err` already renders as "参数无效：<原因>"; strip that prefix so the
                    // message does not read "参数无效：参数无效：…".
                    let rendered = err.to_string();
                    let reason = rendered
                        .strip_prefix("参数无效：")
                        .unwrap_or(rendered.as_str())
                        .to_string();
                    return Err(AppError::Validation(format!(
                        "{reason}（服务器地址：{}）",
                        base_url.trim_end_matches('/')
                    )));
                }
                Err(_) => {}
            }
        }
        if let Ok(mut guard) = WEBDAV_DIRS_READY_FOR.lock() {
            *guard = Some(root_url.clone());
        }
    }

    let library_dir = db
        .path()
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("library");
    std::fs::create_dir_all(&library_dir)?;

    let local_device = db.with_conn(|conn| sync_v2::device_id(conn))?;
    let sync_attachments = db.with_conn(webdav_sync_attachments_enabled)?;
    let mut merge = empty_merge();
    let mut conflicts_detected = 0usize;
    let mut peers_synced = 0usize;
    let mut uploaded_files = 0usize;
    let mut downloaded_files = 0usize;
    let mut warnings: Vec<String> = Vec::new();
    let mut auto_merged_fields = 0usize;
    let mut legacy_docs: Vec<crate::models::SyncDocumentRow> = Vec::new();

    // 0) One-time import of the legacy whole-package bundle, if present remotely.
    // A broken legacy bundle must not block v2 incremental sync.
    let legacy_done = db.with_conn(|conn| -> AppResult<bool> {
        let v: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'sync_legacy_imported'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        Ok(v.as_deref() == Some("1"))
    })?;
    if !legacy_done {
        match storage.get(&legacy_bundle_url) {
            Err(err) => warnings.push(format!("检查旧版同步包失败：{err}")),
            Ok((code, body)) => {
                if (200..300).contains(&code) && !body.is_empty() {
                    match serde_json::from_slice::<SyncBundle>(&body) {
                        Ok(remote_bundle) => {
                            legacy_docs = remote_bundle.documents.clone();
                            match db.with_conn(|conn| -> AppResult<()> {
                                let report =
                                    sync::import_sync_bundle_with_library(conn, &remote_bundle, Some(&library_dir))?;
                                add_merge(&mut merge, &report);
                                sync_v2::mark_all_changed(conn)?;
                                conn.execute(
                                    "INSERT INTO app_settings (key, value, updated_at) VALUES ('sync_legacy_imported', '1', ?1)
                                     ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at",
                                    params![now_iso()],
                                )?;
                                Ok(())
                            }) {
                                Ok(()) => {}
                                Err(err) => warnings.push(format!("导入旧版同步包失败：{err}")),
                            }
                        }
                        Err(err) => {
                            warnings.push(format!("旧版同步包解析失败，已跳过：{err}"));
                        }
                    }
                } else if code == 404 {
                    db.with_conn(|conn| -> AppResult<()> {
                        conn.execute(
                            "INSERT INTO app_settings (key, value, updated_at) VALUES ('sync_legacy_imported', '1', ?1)
                             ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at",
                            params![now_iso()],
                        )?;
                        Ok(())
                    })?;
                } else {
                    warnings.push(format!("检查旧版同步包失败（{}）", http_status_hint(code)));
                }
            }
        }
    }

    // 0.5) Legacy attachments live in /noteforge/library and carry no hash in old bundles.
    for doc in &legacy_docs {
        if doc.deleted_at.is_some() {
            continue;
        }
        if let Some(fname) = doc.library_file_name.as_deref() {
            if fname.contains(['/', '\\']) || fname.contains("..") {
                continue;
            }
            let local_file = library_dir.join(fname);
            if !local_file.is_file() {
                let file_url = format!("{root_url}/library/{}", encode_path_segment(fname));
                match storage.get_to_file(&file_url, &local_file, false, 60) {
                    Ok((fcode, _)) if (200..300).contains(&fcode) => {
                        downloaded_files += 1;
                    }
                    Ok((fcode, _)) => {
                        let _ = std::fs::remove_file(&local_file);
                        if fcode != 404 {
                            warnings.push(format!("下载旧版附件「{fname}」失败（{}）", http_status_hint(fcode)));
                        }
                    }
                    Err(err) => {
                        let _ = std::fs::remove_file(&local_file);
                        warnings.push(format!("下载旧版附件「{fname}」失败：{err}"));
                    }
                }
            }
        }
    }

    // 1) List peer device feeds and import each incrementally. One unreachable or
    // malformed peer must not block the remaining peers or this device's upload.
    let (lcode, lbody) = storage
        .propfind(&sync_dir_url)
        .map_err(|err| AppError::Validation(format!("列出远端设备列表失败：{err}")))?;
    let mut feed_urls: Vec<String> = Vec::new();
    let mut remote_has_self_feed = false;
    if (200..300).contains(&lcode) {
        let body_str = String::from_utf8_lossy(&lbody).to_string();
        for href in extract_hrefs(&body_str) {
            let trimmed = href.trim_end_matches('/');
            let file_name = trimmed.rsplit('/').next().unwrap_or("");
            if !file_name.ends_with(".json") || file_name.contains(".tmp") {
                continue;
            }
            if file_name == format!("{local_device}.json") {
                remote_has_self_feed = true;
                continue;
            }
            let url = resolve_href(&base_url, &href, &sync_dir_url);
            if !feed_urls.contains(&url) {
                feed_urls.push(url);
            }
        }
    } else if lcode != 404 {
        return Err(AppError::Validation(format!(
            "列出远端设备列表失败（{}）",
            http_status_hint(lcode)
        )));
    }

    for feed_url in &feed_urls {
        let peer = feed_peer_label(feed_url);
        let (code, body) = match storage.get(feed_url) {
            Ok(v) => v,
            Err(err) => {
                warnings.push(format!("同步设备 {peer} 失败：{err}"));
                continue;
            }
        };
        if code == 404 {
            continue;
        }
        if !(200..300).contains(&code) {
            warnings.push(format!("同步设备 {peer} 失败（{}）", http_status_hint(code)));
            continue;
        }
        let feed: SyncFeed = match serde_json::from_slice(&body) {
            Ok(f) => f,
            Err(err) => {
                warnings.push(format!("设备 {peer} 的同步流解析失败，已跳过：{err}"));
                continue;
            }
        };
        let report = match db
            .with_conn(|conn| sync_v2::import_sync_feed(conn, &feed, Some(&library_dir)))
        {
            Ok(r) => r,
            Err(err) => {
                warnings.push(format!("合并设备 {peer} 的变更失败：{err}"));
                continue;
            }
        };
        add_merge(&mut merge, &report.merge);
        conflicts_detected += report.conflicts_detected;
        auto_merged_fields += report.auto_merged_fields;
        peers_synced += 1;
    }

    // 2) Attachments over content-addressed blobs (separate from text changes).
    // Hash files OUTSIDE the database lock: 2.7 GB of PDFs must never make the
    // self-test or other UI commands queue behind sync.
    let hash_candidates = db.with_conn(sync_v2::collect_attachment_hash_candidates)?;
    let hash_resolved = sync_v2::resolve_attachment_hashes(hash_candidates)?;
    let (uploads, downloads) = db.with_conn(
        |conn| -> AppResult<(Vec<sync_v2::UploadAttachment>, Vec<sync_v2::DownloadAttachment>)> {
            sync_v2::apply_attachment_hashes(conn, &hash_resolved)?;
            let u = sync_v2::upload_candidates(conn)?;
            let d = sync_v2::download_candidates(conn, &library_dir)?;
            Ok((u, d))
        },
    )?;

    let mut skipped_uploads = 0usize;
    let mut skipped_downloads = 0usize;
    if sync_attachments {
    // One PROPFIND on /blobs replaces an individual HEAD per attachment.
    // If it fails (weak network), do NOT fall back to N serial HEADs — that
    // amplified a single 25s timeout into a multi-minute sync stall.
    let remote_blob_names: Option<HashSet<String>> = match storage.list_remote_names(&blobs_url) {
        Some(names) => Some(names.into_iter().collect()),
        None => {
            warnings.push("列出云端附件列表失败，本轮跳过附件上传（下次同步重试）".into());
            None
        }
    };
    let mut chunk_upload_root: Option<Option<String>> = None;
    let upload_total: usize = {
        let mut seen = HashSet::new();
        uploads.iter().filter(|u| seen.insert(u.sha256.as_str())).count()
    };
    let upload_total_bytes: u64 = {
        let mut seen = HashSet::new();
        uploads
            .iter()
            .filter(|u| seen.insert(u.sha256.as_str()))
            .map(|u| u.bytes)
            .sum()
    };
    let mut upload_index: usize = 0;
    let mut upload_done_bytes: u64 = 0;
    let mut uploaded_hashes: HashSet<String> = HashSet::new();
    for up in &uploads {
        if !uploaded_hashes.insert(up.sha256.clone()) {
            continue;
        }
        let label = up
            .file_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| up.sha256.chars().take(12).collect());
        upload_index += 1;
        if upload_total > 0 {
            emit_progress(
                format!("正在上传附件 {upload_index}/{upload_total}：{label}"),
                upload_index - 1,
                upload_total,
                upload_done_bytes,
                upload_total_bytes,
            );
        }
        let already_in_cloud = match &remote_blob_names {
            Some(names) => names.contains(&up.sha256),
            None => continue,
        };
        if !already_in_cloud {
            if chunk_upload_root.is_none() {
                chunk_upload_root = Some(if up.bytes >= CHUNK_UPLOAD_THRESHOLD {
                    detect_chunk_upload_root(base_url, storage_user, storage)
                } else {
                    None
                });
            }
            if let Err(problem) = upload_attachment_blob(
                storage,
                &blobs_url,
                chunk_upload_root.as_ref().and_then(|v| v.as_deref()),
                &up.file_path,
                &up.sha256,
                up.bytes,
                &local_device,
            ) {
                warnings.push(format!(
                    "上传附件「{label}」失败：{problem}（{} 字节，下次同步自动重试）",
                    up.bytes
                ));
                continue;
            }
        }
        uploaded_files += 1;
        upload_done_bytes += up.bytes;
    }

    let download_total = downloads.len();
    let mut download_index: usize = 0;
    for down in &downloads {
        download_index += 1;
        if download_total > 0 {
            emit_progress(
                format!("正在下载附件 {download_index}/{download_total}：{}", down.file_name),
                download_index - 1,
                download_total,
                0,
                0,
            );
        }
        if down.file_name.contains(['/', '\\']) || down.file_name.contains("..") {
            warnings.push(format!("跳过不安全的附件文件名：{}", down.file_name));
            continue;
        }
        let target = &down.target_path;
        let part = attachment_part_path(target);
        if part.is_file() {
            if let Ok((sha, _)) = sync_v2::sha256_file(&part) {
                if sha == down.sha256 {
                    if replace_file(&part, target) {
                        downloaded_files += 1;
                        continue;
                    }
                } else {
                    let _ = std::fs::remove_file(&part);
                }
            }
        }

        let blob_url = format!("{blobs_url}/{}", encode_path_segment(&down.sha256));
        let mut handled = false;
        let mut try_legacy = false;
        let mut legacy_code: Option<u16> = None;
        let mut last_err: Option<String> = None;

        for _ in 0..2 {
            match storage.get_to_file(&blob_url, &part, true, 600) {
                Ok((code, _)) if (200..300).contains(&code) || code == 416 => {
                    match sync_v2::sha256_file(&part) {
                        Ok((sha, _)) if sha == down.sha256 => {
                            if replace_file(&part, target) {
                                downloaded_files += 1;
                            } else {
                                warnings.push(format!("保存附件「{}」失败", down.file_name));
                            }
                        }
                        Ok(_) => {
                            let _ = std::fs::remove_file(&part);
                            warnings.push(format!(
                                "下载附件「{}」校验不符，已丢弃损坏文件（下次同步重试）",
                                down.file_name
                            ));
                        }
                        Err(_) => {
                            warnings.push(format!("下载附件「{}」不完整，已保留断点", down.file_name));
                        }
                    }
                    handled = true;
                    break;
                }
                Ok((code, _)) if code == 401 || code == 403 => {
                    warnings.push(format!(
                        "下载附件「{}」失败（{}）",
                        down.file_name,
                        http_status_hint(code)
                    ));
                    handled = true;
                    break;
                }
                Ok((code, _)) => {
                    legacy_code = Some(code);
                    if !(500..=599).contains(&code) && code != 429 {
                        try_legacy = true;
                        break;
                    }
                }
                Err(err) => {
                    last_err = Some(err.to_string());
                }
            }
        }
        if handled {
            continue;
        }
        if !try_legacy {
            let detail = last_err
                .or_else(|| legacy_code.map(http_status_hint))
                .unwrap_or_else(|| "网络错误".into());
            warnings.push(format!(
                "下载附件「{}」失败：{detail}（已保留断点，下次同步继续）",
                down.file_name
            ));
            continue;
        }

        // Fallback for attachments that only exist in the legacy /library folder.
        let _ = std::fs::remove_file(&part);
        let legacy_url = format!("{root_url}/library/{}", encode_path_segment(&down.file_name));
        let mut legacy_done = false;
        let mut legacy_problem: Option<String> = None;
        for _ in 0..2 {
            match storage.get_to_file(&legacy_url, &part, true, 600) {
                Ok((code, _)) if (200..300).contains(&code) => {
                    match sync_v2::sha256_file(&part) {
                        Ok((sha, _)) if sha == down.sha256 => {
                            if replace_file(&part, target) {
                                downloaded_files += 1;
                            } else {
                                warnings.push(format!("保存附件「{}」失败", down.file_name));
                            }
                            legacy_done = true;
                            break;
                        }
                        Ok(_) => {
                            let _ = std::fs::remove_file(&part);
                            legacy_problem = Some("下载内容校验不符，已丢弃".into());
                            break;
                        }
                        Err(_) => {
                            legacy_problem = Some("下载内容不完整".into());
                            break;
                        }
                    }
                }
                Ok((code, _)) => {
                    legacy_problem = Some(http_status_hint(code));
                    let _ = std::fs::remove_file(&part);
                    if !(500..=599).contains(&code) && code != 429 {
                        break;
                    }
                }
                Err(err) => {
                    legacy_problem = Some(err.to_string());
                }
            }
        }
        if !legacy_done {
            warnings.push(format!(
                "下载附件「{}」失败：{}",
                down.file_name,
                legacy_problem.unwrap_or_else(|| "网络错误".into())
            ));
        }
    }
    } else {
        // 「仅同步文字」模式：附件不自动上传 / 下载，留给用户按单本手动传输。
        skipped_uploads = uploads.len();
        skipped_downloads = downloads.len();
    }

    // 2.5) Harness task screenshots relay (independent of big-PDF "仅同步文字"
    // toggle: page PNGs are small and required by render_pdf_page on the peer).
    // Upload BEFORE exporting our own feed so any task visible in our feed has
    // its screenshot already in the cloud. Download right after feed import so
    // freshly arrived tasks are immediately renderable by local MCP.
    let data_dir = db
        .path()
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .to_path_buf();
    let mut harness_captures_uploaded = 0usize;
    let mut harness_captures_downloaded = 0usize;
    {
        let cap_uploads = db.with_conn(|conn| {
            crate::db::harness::capture_upload_candidates(conn, &data_dir)
        })?;
        if !cap_uploads.is_empty() {
            let _ = storage.mkcol(&captures_url);
            match storage.list_remote_names(&captures_url) {
                Some(names) => {
                    let remote_set: HashSet<String> = names.into_iter().collect();
                    for up in &cap_uploads {
                        let remote_name = format!("{}.png", up.sha256);
                        if remote_set.contains(&remote_name) {
                            continue;
                        }
                        let url = format!("{captures_url}/{}", encode_path_segment(&remote_name));
                        match storage.put_file(&url, &up.file_path, 120) {
                            Ok((code, _)) if (200..300).contains(&code) => {
                                harness_captures_uploaded += 1;
                            }
                            Ok((code, _)) => warnings.push(format!(
                                "上传任务截图失败（{}）",
                                http_status_hint(code)
                            )),
                            Err(err) => warnings.push(format!("上传任务截图失败：{err}")),
                        }
                    }
                }
                None => warnings.push("列出云端任务截图失败，本轮跳过截图上传（下次同步重试）".into()),
            }
        }

        let cap_downloads = db.with_conn(|conn| {
            crate::db::harness::capture_download_candidates(conn, &data_dir)
        })?;
        if !cap_downloads.is_empty() {
            if let Some(parent) = cap_downloads.first().and_then(|d| d.target_path.parent()) {
                let _ = std::fs::create_dir_all(parent);
            }
        }
        for down in &cap_downloads {
            let url = format!(
                "{captures_url}/{}.png",
                encode_path_segment(&down.sha256)
            );
            let part = attachment_part_path(&down.target_path);
            match storage.get_to_file(&url, &part, false, 90) {
                Ok((code, _)) if (200..300).contains(&code) => {
                    let verified = matches!(
                        sync_v2::sha256_file(&part),
                        Ok((sha, _)) if sha == down.sha256
                    );
                    if verified && replace_file(&part, &down.target_path) {
                        harness_captures_downloaded += 1;
                    } else {
                        let _ = std::fs::remove_file(&part);
                        warnings.push(format!("任务截图校验失败：{}", down.file_name));
                    }
                }
                Ok((code, _)) => {
                    let _ = std::fs::remove_file(&part);
                    if code != 404 {
                        warnings.push(format!("下载任务截图失败（{}）", http_status_hint(code)));
                    }
                }
                Err(err) => {
                    let _ = std::fs::remove_file(&part);
                    warnings.push(format!("下载任务截图失败：{err}"));
                }
            }
        }
    }

    // 2.6) Reader screenshot clips relay (clips/clip-*.png referenced by notes
    // and image excerpts). Deliberately independent of the "仅同步文字" toggle:
    // each clip is only tens to hundreds of KB, and without it screenshot notes
    // render a broken `noteforge-clip://` placeholder on the other device.
    // Upload our local clips first (not yet in the cloud), then download any
    // referenced clip that is missing on this device (imported feed notes or
    // excerpts created on the peer).
    let mut clip_files_uploaded = 0usize;
    let mut clip_files_downloaded = 0usize;
    {
        let clips_dir = data_dir.join("clips");
        let clip_refs = db.with_conn(sync_v2::collect_referenced_clip_names)?;
        if !clip_refs.is_empty() {
            let local_uploads: Vec<(String, PathBuf)> = clip_refs
                .iter()
                .filter_map(|name| {
                    let path = clips_dir.join(name);
                    if path.is_file() {
                        Some((name.clone(), path))
                    } else {
                        None
                    }
                })
                .collect();
            if !local_uploads.is_empty() {
                let _ = storage.mkcol(&clips_url);
                match storage.list_remote_names(&clips_url) {
                    Some(names) => {
                        let remote_set: HashSet<String> = names.into_iter().collect();
                        for (name, path) in &local_uploads {
                            if remote_set.contains(name) {
                                continue;
                            }
                            let url = format!("{clips_url}/{}", encode_path_segment(name));
                            match storage.put_file(&url, path, 120) {
                                Ok((code, _)) if (200..300).contains(&code) => {
                                    clip_files_uploaded += 1;
                                }
                                Ok((code, _)) => warnings.push(format!(
                                    "上传截图「{name}」失败（{}）",
                                    http_status_hint(code)
                                )),
                                Err(err) => warnings.push(format!("上传截图「{name}」失败：{err}")),
                            }
                        }
                    }
                    None => warnings.push(
                        "列出云端截图失败，本轮跳过截图上传（下次同步重试）".into(),
                    ),
                }
            }
            let _ = std::fs::create_dir_all(&clips_dir);
            for name in &clip_refs {
                let target = clips_dir.join(name);
                if target.is_file() {
                    continue;
                }
                let url = format!("{clips_url}/{}", encode_path_segment(name));
                let part = attachment_part_path(&target);
                match storage.get_to_file(&url, &part, false, 90) {
                    Ok((code, _)) if (200..300).contains(&code) => {
                        let valid = std::fs::read(&part)
                            .map(|bytes| sync_v2::is_valid_clip_png(&bytes))
                            .unwrap_or(false);
                        if valid && replace_file(&part, &target) {
                            clip_files_downloaded += 1;
                        } else {
                            let _ = std::fs::remove_file(&part);
                            warnings.push(format!("截图「{name}」下载内容不是有效 PNG，已丢弃"));
                        }
                    }
                    Ok((code, _)) => {
                        let _ = std::fs::remove_file(&part);
                        if code != 404 {
                            warnings.push(format!(
                                "下载截图「{name}」失败（{}）",
                                http_status_hint(code)
                            ));
                        }
                    }
                    Err(err) => {
                        let _ = std::fs::remove_file(&part);
                        warnings.push(format!("下载截图「{name}」失败：{err}"));
                    }
                }
            }
        }
    }

    // 2.7) Native tablet handwriting ink relay (`noteforge_ink/*.json` <->
    // `/noteforge/ink/`). Uses the same `_index.json` (`{ files: [{ name, mtimeMs, sha256 }] }`)
    // format as LAN sync & Android `MainActivity.kt` so desktop and tablet stay aligned
    // over WebDAV too. Independent of the big-PDF "仅同步文字" toggle because ink files
    // are compact JSON.
    let mut ink_files_uploaded = 0usize;
    let mut ink_files_downloaded = 0usize;
    {
        let ink_dir = data_dir.join("noteforge_ink");
        let mut local_ink: std::collections::BTreeMap<String, (PathBuf, u64, String)> =
            std::collections::BTreeMap::new();
        if let Ok(entries) = std::fs::read_dir(&ink_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().into_owned();
                if !name.ends_with(".json")
                    || name == "_index.json"
                    || name.contains(['/', '\\'])
                    || name.contains("..")
                {
                    continue;
                }
                let mtime_ms = entry
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                if let Ok((sha, _)) = sync_v2::sha256_file(&path) {
                    local_ink.insert(name, (path, mtime_ms, sha));
                }
            }
        }

        let index_url = format!("{ink_url}/_index.json");
        let mut remote_ink: std::collections::BTreeMap<String, (u64, Option<String>)> =
            std::collections::BTreeMap::new();
        let mut index_available = false;
        match storage.get(&index_url) {
            Ok((code, body)) if (200..300).contains(&code) && !body.is_empty() => {
                if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&body) {
                    if let Some(arr) = val.get("files").and_then(|f| f.as_array()) {
                        index_available = true;
                        for item in arr {
                            let Some(name) = item.get("name").and_then(|n| n.as_str()) else {
                                continue;
                            };
                            if !name.ends_with(".json")
                                || name == "_index.json"
                                || name.contains(['/', '\\'])
                                || name.contains("..")
                            {
                                continue;
                            }
                            let mtime_ms = item
                                .get("mtimeMs")
                                .and_then(|m| m.as_u64())
                                .unwrap_or(0);
                            let sha = item
                                .get("sha256")
                                .and_then(|s| s.as_str())
                                .map(str::to_string);
                            remote_ink.insert(name.to_string(), (mtime_ms, sha));
                        }
                    }
                }
            }
            Ok((404, _)) => {
                // First time or remote has files without `_index.json`: probe directory.
                if let Some(names) = storage.list_remote_names(&ink_url) {
                    for name in names {
                        if name.ends_with(".json")
                            && name != "_index.json"
                            && !name.contains(['/', '\\'])
                            && !name.contains("..")
                        {
                            remote_ink.insert(name, (0, None));
                        }
                    }
                }
            }
            Ok((code, _)) => {
                warnings.push(format!(
                    "读取云端手写索引失败（{}）",
                    http_status_hint(code)
                ));
            }
            Err(err) => {
                warnings.push(format!("读取云端手写索引失败：{err}"));
            }
        }

        let mut merged_index = remote_ink.clone();
        let mut index_dirty = false;

        // Upload local ink files that are missing remotely or newer with different content.
        if !local_ink.is_empty() {
            let _ = storage.mkcol(&ink_url);
            for (name, (path, local_mtime, local_sha)) in &local_ink {
                let needs_upload = match remote_ink.get(name) {
                    None => true,
                    Some((remote_mtime, remote_sha)) => {
                        if remote_sha.as_deref() == Some(local_sha.as_str()) {
                            false
                        } else if *remote_mtime == 0 {
                            *local_mtime > 0
                        } else {
                            *local_mtime > remote_mtime.saturating_add(2000)
                        }
                    }
                };
                if !needs_upload {
                    continue;
                }
                let url = format!("{ink_url}/{}", encode_path_segment(name));
                match storage.put_file(&url, path, 90) {
                    Ok((code, _)) if (200..300).contains(&code) => {
                        ink_files_uploaded += 1;
                        merged_index.insert(name.clone(), (*local_mtime, Some(local_sha.clone())));
                        index_dirty = true;
                    }
                    Ok((code, _)) => warnings.push(format!(
                        "上传手写笔迹「{name}」失败（{}）",
                        http_status_hint(code)
                    )),
                    Err(err) => warnings.push(format!("上传手写笔迹「{name}」失败：{err}")),
                }
            }
        }

        // Download remote ink files that are missing locally or newer with different content.
        if !remote_ink.is_empty() {
            let _ = std::fs::create_dir_all(&ink_dir);
            for (name, (remote_mtime, remote_sha)) in &remote_ink {
                let needs_download = match local_ink.get(name) {
                    None => true,
                    Some((_, local_mtime, local_sha)) => {
                        if remote_sha.as_deref() == Some(local_sha.as_str()) {
                            false
                        } else {
                            *remote_mtime > local_mtime.saturating_add(2000)
                        }
                    }
                };
                if !needs_download {
                    continue;
                }
                let target = ink_dir.join(name);
                let part = attachment_part_path(&target);
                let url = format!("{ink_url}/{}", encode_path_segment(name));
                match storage.get_to_file(&url, &part, false, 90) {
                    Ok((code, _)) if (200..300).contains(&code) => {
                        let valid_json = std::fs::read(&part)
                            .ok()
                            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
                            .map(|v| v.is_object())
                            .unwrap_or(false);
                        if valid_json && replace_file(&part, &target) {
                            ink_files_downloaded += 1;
                        } else {
                            let _ = std::fs::remove_file(&part);
                            warnings.push(format!("手写笔迹「{name}」内容无效，已丢弃"));
                        }
                    }
                    Ok((code, _)) => {
                        let _ = std::fs::remove_file(&part);
                        if code != 404 {
                            warnings.push(format!(
                                "下载手写笔迹「{name}」失败（{}）",
                                http_status_hint(code)
                            ));
                        }
                    }
                    Err(err) => {
                        let _ = std::fs::remove_file(&part);
                        warnings.push(format!("下载手写笔迹「{name}」失败：{err}"));
                    }
                }
            }
        }

        if index_dirty || (!index_available && !merged_index.is_empty()) {
            let files_json: Vec<serde_json::Value> = merged_index
                .iter()
                .map(|(name, (mtime_ms, sha))| {
                    let mut obj = serde_json::json!({
                        "name": name,
                        "mtimeMs": mtime_ms,
                    });
                    if let Some(s) = sha {
                        obj["sha256"] = serde_json::Value::String(s.clone());
                    }
                    obj
                })
                .collect();
            let idx_bytes = serde_json::to_vec_pretty(&serde_json::json!({
                "files": files_json,
            }))
            .unwrap_or_default();
            let tmp_idx =
                std::env::temp_dir().join(format!("nf-ink-idx-{}.json", uuid::Uuid::new_v4()));
            if std::fs::write(&tmp_idx, &idx_bytes).is_ok() {
                let _ = storage.put_file(&index_url, &tmp_idx, 30);
                let _ = std::fs::remove_file(&tmp_idx);
            }
        }
    }

    // 3) Export this device's feed; upload to temp then atomic rename (MOVE) when supported.
    // 自动同步每 15 秒一次：本地没有新变更（latest_seq 未超过上次已上传游标）且云端已有本设备流时
    // 跳过重复上传，只刷新「最近同步」时间。
    let feed = db.with_conn(|conn| sync_v2::export_sync_feed(conn))?;
    let last_feed_seq = db.with_conn(|conn| sync_v2::last_feed_uploaded_seq(conn))?;
    let feed_unchanged = feed.latest_seq <= last_feed_seq && remote_has_self_feed;
    if feed_unchanged {
        db.with_conn(|conn| sync_v2::mark_feed_uploaded(conn, feed.latest_seq))?;
    } else {
    emit_progress("正在汇总并上传本机变更…".to_string(), 0, 0, 0, 0);
    let json_bytes = serde_json::to_vec_pretty(&feed)
        .map_err(|e| AppError::Validation(format!("序列化设备同步流失败：{e}")))?;
    let feed_timeout = transfer_timeout_secs(json_bytes.len() as u64);
    let temp_feed = std::env::temp_dir().join(format!("nf-feed-{}.json", uuid::Uuid::new_v4()));
    std::fs::write(&temp_feed, &json_bytes)?;
    let final_url = format!("{sync_dir_url}/{}", encode_path_segment(&format!("{local_device}.json")));
    let tmp_url = format!("{sync_dir_url}/{}", encode_path_segment(&format!("{local_device}.tmp.json")));

    let mut tmp_uploaded = false;
    let mut tmp_problem: Option<String> = None;
    for _ in 0..2 {
        match storage.put_file(&tmp_url, &temp_feed, feed_timeout) {
            Ok((pcode, _)) if (200..300).contains(&pcode) => {
                tmp_uploaded = true;
                break;
            }
            Ok((pcode, _)) => {
                tmp_problem = Some(http_status_hint(pcode));
                if !(500..=599).contains(&pcode) && pcode != 429 {
                    break;
                }
            }
            Err(err) => tmp_problem = Some(err.to_string()),
        }
    }
    if !tmp_uploaded {
        let _ = std::fs::remove_file(&temp_feed);
        return Err(AppError::Validation(format!(
            "上传设备同步流失败：{}",
            tmp_problem.unwrap_or_else(|| "网络错误".into())
        )));
    }

    let move_ok = matches!(
        storage.move_to(&tmp_url, &final_url, &[]),
        Ok((mcode, _)) if (200..300).contains(&mcode)
    );
    if !move_ok {
        // Some WebDAV servers disallow MOVE; fall back to a direct overwrite PUT.
        let (final_ok, final_problem) = {
            let mut ok = false;
            let mut problem: Option<String> = None;
            for _ in 0..2 {
                match storage.put_file(&final_url, &temp_feed, feed_timeout) {
                    Ok((p2, _)) if (200..300).contains(&p2) => {
                        ok = true;
                        break;
                    }
                    Ok((p2, _)) => {
                        problem = Some(http_status_hint(p2));
                        if !(500..=599).contains(&p2) && p2 != 429 {
                            break;
                        }
                    }
                    Err(err) => problem = Some(err.to_string()),
                }
            }
            (ok, problem)
        };
        if !final_ok {
            let _ = std::fs::remove_file(&temp_feed);
            return Err(AppError::Validation(format!(
                "提交设备同步流失败：{}",
                final_problem.unwrap_or_else(|| "网络错误".into())
            )));
        }
    }
    let _ = std::fs::remove_file(&temp_feed);
    db.with_conn(|conn| sync_v2::mark_feed_uploaded(conn, feed.latest_seq))?;
    }

    Ok(WebDavSyncReport {
        merge,
        uploaded_files,
        downloaded_files,
        synced_at: now_iso(),
        conflicts_detected,
        peers_synced,
        warnings,
        auto_merged_fields,
        sync_attachments,
        skipped_uploads,
        skipped_downloads,
        harness_captures_uploaded,
        harness_captures_downloaded,
        clip_files_uploaded,
        clip_files_downloaded,
        ink_files_uploaded,
        ink_files_downloaded,
    })
}

/// 上传单个附件 blob：服务器支持分块时走分块续传，否则整文件 PUT（失败立即重试一次）。
fn upload_attachment_blob(
    storage: &dyn WebDavStorage,
    blobs_url: &str,
    chunk_upload_root: Option<&str>,
    file_path: &Path,
    sha256: &str,
    bytes: u64,
    device_id: &str,
) -> Result<(), String> {
    let blob_url = format!("{blobs_url}/{}", encode_path_segment(sha256));
    let mut chunk_problem: Option<String> = None;
    let mut uploaded = false;
    if bytes >= CHUNK_UPLOAD_THRESHOLD {
        if let Some(root) = chunk_upload_root {
            match upload_blob_chunked(storage, root, &blob_url, file_path, sha256, device_id, bytes) {
                Ok(()) => uploaded = true,
                Err(err) => chunk_problem = Some(err),
            }
        }
    }
    let mut last_problem: Option<String> = None;
    if !uploaded {
        let timeout = transfer_timeout_secs(bytes);
        for _ in 0..2 {
            match storage.put_file(&blob_url, file_path, timeout) {
                Ok((ucode, _)) if (200..300).contains(&ucode) => {
                    uploaded = true;
                    break;
                }
                Ok((ucode, _)) => {
                    last_problem = Some(http_status_hint(ucode));
                    // Auth/permission/size errors won't improve on an immediate retry.
                    if !(500..=599).contains(&ucode) && ucode != 429 {
                        break;
                    }
                }
                Err(err) => last_problem = Some(err.to_string()),
            }
        }
    }
    if uploaded {
        return Ok(());
    }
    Err(match (chunk_problem, last_problem) {
        (Some(chunk), Some(put)) => format!("{chunk}；整文件重试：{put}"),
        (Some(chunk), None) => chunk,
        (None, Some(put)) => put,
        (None, None) => "未知错误".into(),
    })
}

enum BlobFetchError {
    /// 云端没有这个 blob（404），可回退旧版 library 路径再试。
    NotFound,
    Failed(String),
}

/// 下载一个内容寻址 blob 到 `.part` 并校验 SHA-256，通过后原子替换到目标路径。
fn fetch_blob_verified(
    storage: &dyn WebDavStorage,
    url: &str,
    part: &Path,
    target: &Path,
    sha256: &str,
    resume: bool,
) -> Result<u64, BlobFetchError> {
    let mut last: Option<String> = None;
    for _ in 0..2 {
        match storage.get_to_file(url, part, resume, 600) {
            Ok((code, _)) if (200..300).contains(&code) || code == 416 => {
                match sync_v2::sha256_file(part) {
                    Ok((got, bytes)) if got == sha256 => {
                        if replace_file(part, target) {
                            return Ok(bytes);
                        }
                        return Err(BlobFetchError::Failed("保存附件失败".into()));
                    }
                    Ok(_) => {
                        let _ = std::fs::remove_file(part);
                        return Err(BlobFetchError::Failed("下载内容校验不符，已丢弃".into()));
                    }
                    Err(_) => last = Some("下载内容不完整".into()),
                }
            }
            Ok((code, _)) if code == 404 => return Err(BlobFetchError::NotFound),
            Ok((code, _)) if code == 401 || code == 403 => {
                return Err(BlobFetchError::Failed(http_status_hint(code)));
            }
            Ok((code, _)) => {
                last = Some(http_status_hint(code));
                if !(500..=599).contains(&code) && code != 429 {
                    break;
                }
            }
            Err(err) => last = Some(err.to_string()),
        }
    }
    Err(BlobFetchError::Failed(
        last.unwrap_or_else(|| "网络错误".into()),
    ))
}

fn human_size(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["B", "KB", "MB", "GB"];
    let mut value = bytes as f64;
    let mut idx = 0usize;
    while value >= 1024.0 && idx < UNITS.len() - 1 {
        value /= 1024.0;
        idx += 1;
    }
    if idx == 0 {
        format!("{bytes} B")
    } else {
        format!("{value:.1} {}", UNITS[idx])
    }
}

struct DocAttachmentRow {
    title: String,
    file_path: String,
    file_hash: Option<String>,
}

fn load_doc_attachment(db: &Database, document_id: &str) -> AppResult<DocAttachmentRow> {
    db.with_conn(|conn| {
        conn.query_row(
            "SELECT title, file_path, file_hash FROM documents
              WHERE id = ?1 AND deleted_at IS NULL",
            params![document_id],
            |r| {
                Ok(DocAttachmentRow {
                    title: r.get(0)?,
                    file_path: r.get(1)?,
                    file_hash: r.get(2)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("文档 {document_id} 不存在或已删除")))
    })
}

fn webdav_root_error(err: AppError, base_url: &str) -> AppError {
    let rendered = err.to_string();
    let reason = rendered
        .strip_prefix("参数无效：")
        .unwrap_or(rendered.as_str())
        .to_string();
    AppError::Validation(format!(
        "{reason}（服务器地址：{}）",
        base_url.trim_end_matches('/')
    ))
}

/// 手动把单本 PDF / 图片附件上传到云端（不受「仅同步文字」开关影响）。
pub(crate) fn webdav_upload_document_with_storage(
    db: &Database,
    base_url: &str,
    storage_user: &str,
    storage: &dyn WebDavStorage,
    document_id: &str,
) -> AppResult<AttachmentTransferResult> {
    let doc = load_doc_attachment(db, document_id)?;
    let file_name = sync_v2::library_file_name_of(&doc.file_path).ok_or_else(|| {
        AppError::Validation("只有 library/ 里的 PDF / 图片附件可以上传到云端".into())
    })?;
    let path = PathBuf::from(&doc.file_path);
    if !path.is_file() {
        return Err(AppError::Validation(format!(
            "本机找不到「{}」的附件文件，无法上传",
            doc.title
        )));
    }
    let (sha, bytes) = sync_v2::sha256_file(&path)?;
    db.with_conn(|conn| {
        sync_v2::record_local_attachment_hash(conn, document_id, &doc.file_path, &sha, bytes)
    })?;

    let root_url = format!("{}/noteforge", base_url.trim_end_matches('/'));
    let blobs_url = format!("{root_url}/blobs");
    storage
        .mkcol(&root_url)
        .map_err(|err| webdav_root_error(err, base_url))?;
    let _ = storage.mkcol(&blobs_url);
    let blob_url = format!("{blobs_url}/{}", encode_path_segment(&sha));
    if let Ok((code, _)) = storage.head(&blob_url) {
        if (200..300).contains(&code) {
            return Ok(AttachmentTransferResult {
                document_id: document_id.to_string(),
                file_name,
                bytes,
                message: format!("云端已有「{}」，无需重复上传（不占流量）", doc.title),
            });
        }
    }
    let local_device = db.with_conn(|conn| sync_v2::device_id(conn))?;
    let chunk_upload_root = if bytes >= CHUNK_UPLOAD_THRESHOLD {
        detect_chunk_upload_root(base_url, storage_user, storage)
    } else {
        None
    };
    upload_attachment_blob(
        storage,
        &blobs_url,
        chunk_upload_root.as_deref(),
        &path,
        &sha,
        bytes,
        &local_device,
    )
    .map_err(|problem| AppError::Validation(format!("上传「{}」失败：{problem}", doc.title)))?;
    Ok(AttachmentTransferResult {
        document_id: document_id.to_string(),
        file_name,
        bytes,
        message: format!("已上传「{}」到云端（{}）", doc.title, human_size(bytes)),
    })
}

/// 手动把单本附件从云端下载回本机 library/（校验 SHA-256 后原子落盘）。
pub(crate) fn webdav_download_document_with_storage(
    db: &Database,
    base_url: &str,
    storage: &dyn WebDavStorage,
    document_id: &str,
) -> AppResult<AttachmentTransferResult> {
    let doc = load_doc_attachment(db, document_id)?;
    let file_name = sync_v2::library_file_name_of(&doc.file_path)
        .ok_or_else(|| AppError::Validation("这份资料不是 library/ 附件，无法从云端下载".into()))?;
    let sha = doc
        .file_hash
        .clone()
        .filter(|h| !h.trim().is_empty())
        .ok_or_else(|| {
            AppError::Validation(
                "这份资料还没有附件校验值，无法从云端按需下载（旧版本同步数据）".into(),
            )
        })?;
    let library_dir = db
        .path()
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("library");
    std::fs::create_dir_all(&library_dir)?;
    let target = library_dir.join(&file_name);
    if target.is_file() {
        if let Ok((local_sha, bytes)) = sync_v2::sha256_file(&target) {
            if local_sha == sha {
                return Ok(AttachmentTransferResult {
                    document_id: document_id.to_string(),
                    file_name,
                    bytes,
                    message: format!("本机已有「{}」，无需下载", doc.title),
                });
            }
        }
    }

    let root_url = format!("{}/noteforge", base_url.trim_end_matches('/'));
    let blob_url = format!("{}/blobs/{}", root_url, encode_path_segment(&sha));
    let part = attachment_part_path(&target);
    let mut outcome = fetch_blob_verified(storage, &blob_url, &part, &target, &sha, true);
    if matches!(outcome, Err(BlobFetchError::NotFound)) {
        let _ = std::fs::remove_file(&part);
        // 兼容旧版整包同步：附件在 /noteforge/library/<文件名>。
        let legacy_url = format!("{}/library/{}", root_url, encode_path_segment(&file_name));
        outcome = fetch_blob_verified(storage, &legacy_url, &part, &target, &sha, false);
    }
    match outcome {
        Ok(bytes) => Ok(AttachmentTransferResult {
            document_id: document_id.to_string(),
            file_name,
            bytes,
            message: format!("已从云端下载「{}」（{}）", doc.title, human_size(bytes)),
        }),
        Err(BlobFetchError::NotFound) => {
            let _ = std::fs::remove_file(&part);
            Err(AppError::Validation(format!(
                "云端没有「{}」的附件：请先在存有这份 PDF 的设备上点「传云」上传",
                doc.title
            )))
        }
        Err(BlobFetchError::Failed(reason)) => Err(AppError::Validation(format!(
            "下载「{}」失败：{reason}",
            doc.title
        ))),
    }
}

#[allow(dead_code)]
fn webdav_storage_for_state(
    state: &AppState,
) -> AppResult<(String, String, PlatformWebDavStorage)> {
    let (base_url, user, _) = load_webdav_settings(state)?;
    if base_url.trim().is_empty() {
        return Err(AppError::Validation("请先配置 WebDAV 服务器地址".into()));
    }
    let pass = secrets::get_provider_secret(state.db.path(), WEBDAV_SECRET_ID)?.unwrap_or_default();
    let storage = PlatformWebDavStorage::new(user.clone(), pass);
    Ok((base_url, user, storage))
}

/// 手动上传单本附件（按需，不受「仅同步文字」开关影响）。
#[tauri::command]
pub async fn webdav_upload_document(
    state: State<'_, AppState>,
    document_id: String,
) -> AppResult<AttachmentTransferResult> {
    let (base_url, user, _) = load_webdav_settings(&state)?;
    if base_url.trim().is_empty() {
        return Err(AppError::Validation("请先配置 WebDAV 服务器地址".into()));
    }
    let pass = secrets::get_provider_secret(state.db.path(), WEBDAV_SECRET_ID)?.unwrap_or_default();
    let db = state.db.clone();
    run_webdav_blocking(move || {
        let storage = PlatformWebDavStorage::new(user.clone(), pass);
        webdav_upload_document_with_storage(&db, &base_url, &user, &storage, &document_id)
    })
    .await
}

/// 手动下载单本附件（按需，不受「仅同步文字」开关影响）。
#[tauri::command]
pub async fn webdav_download_document(
    state: State<'_, AppState>,
    document_id: String,
) -> AppResult<AttachmentTransferResult> {
    let (base_url, user, _) = load_webdav_settings(&state)?;
    if base_url.trim().is_empty() {
        return Err(AppError::Validation("请先配置 WebDAV 服务器地址".into()));
    }
    let pass = secrets::get_provider_secret(state.db.path(), WEBDAV_SECRET_ID)?.unwrap_or_default();
    let db = state.db.clone();
    run_webdav_blocking(move || {
        let storage = PlatformWebDavStorage::new(user, pass);
        webdav_download_document_with_storage(&db, &base_url, &storage, &document_id)
    })
    .await
}

/// 单本附件是否已在云端（设置页「单本附件」列表用来显示「云端已有」）。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudAttachmentPresence {
    pub document_id: String,
    pub in_cloud: bool,
}

/// 用一次 PROPFIND 列出云端 blob，判断 library 附件是否已在云端（只读探测）。
/// 服务器不支持 PROPFIND 时才逐个回退 HEAD，避免高延迟链路上几十次串行请求。
pub(crate) fn webdav_cloud_presence_with_storage(
    db: &Database,
    base_url: &str,
    storage: &dyn WebDavStorage,
) -> AppResult<Vec<CloudAttachmentPresence>> {
    let blobs_url = format!("{}/noteforge/blobs", base_url.trim_end_matches('/'));
    let docs: Vec<(String, String, Option<String>)> = db.with_conn(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, file_path, file_hash FROM documents
              WHERE deleted_at IS NULL AND file_path NOT LIKE 'scratch://%'",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })?;
    let remote_names: Option<HashSet<String>> = storage
        .list_remote_names(&blobs_url)
        .map(|names| names.into_iter().collect());
    let mut out = Vec::new();
    for (document_id, file_path, file_hash) in docs {
        if sync_v2::library_file_name_of(&file_path).is_none() {
            continue;
        }
        let Some(hash) = file_hash.filter(|h| !h.trim().is_empty()) else {
            continue;
        };
        let in_cloud = match &remote_names {
            Some(names) => names.contains(&hash),
            // PROPFIND failed: return empty presence (unknown state) rather than
            // issuing 21 serial HEAD requests over a flaky link.
            None => return Ok(Vec::new()),
        };
        out.push(CloudAttachmentPresence { document_id, in_cloud });
    }
    Ok(out)
}

/// 查询单本附件在云端的存在状态；未配置 WebDAV 时返回空列表（不报错）。
#[tauri::command]
pub async fn webdav_cloud_presence(
    state: State<'_, AppState>,
) -> AppResult<Vec<CloudAttachmentPresence>> {
    let (base_url, user, _) = load_webdav_settings(&state)?;
    if base_url.trim().is_empty() {
        return Ok(Vec::new());
    }
    let pass = secrets::get_provider_secret(state.db.path(), WEBDAV_SECRET_ID)?.unwrap_or_default();
    let db = state.db.clone();
    run_webdav_blocking(move || {
        let storage = PlatformWebDavStorage::new(user, pass);
        webdav_cloud_presence_with_storage(&db, &base_url, &storage)
    })
    .await
}

#[tauri::command]
pub fn list_sync_conflicts(state: State<'_, AppState>) -> AppResult<Vec<SyncConflict>> {
    state.db.with_conn(|conn| sync_v2::list_conflicts(conn))
}

#[tauri::command]
pub fn resolve_sync_conflict(
    state: State<'_, AppState>,
    conflict_id: String,
    resolution: String,
) -> AppResult<ResolveConflictResult> {
    state
        .db
        .with_conn(|conn| sync_v2::resolve_conflict(conn, &conflict_id, &resolution))
}

#[tauri::command]
pub fn get_sync_status(state: State<'_, AppState>) -> AppResult<SyncStatusView> {
    state.db.with_conn(|conn| sync_v2::sync_status(conn))
}

/// Called by the Android native full-sync bridge once the whole bundle has been
/// pushed to the peer: the local change log has been delivered, so advance the
/// feed cursor and stamp the last-sync time. Without this the 同步中心 keeps
/// showing "待同步变更 60 / 尚未同步" even though the sync already succeeded.
#[tauri::command]
pub fn mark_sync_feed_uploaded(state: State<'_, AppState>) -> AppResult<SyncStatusView> {
    state.db.with_conn(|conn| {
        let latest_seq: i64 =
            conn.query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_changes", [], |row| {
                row.get(0)
            })?;
        sync_v2::mark_feed_uploaded(conn, latest_seq)?;
        sync_v2::sync_status(conn)
    })
}

/// Async: runs SQLite integrity_check + attachment hashing — can take a while on large libraries.
#[tauri::command]
pub async fn verify_sync_integrity(state: State<'_, AppState>) -> AppResult<IntegrityReport> {
    let db = state.db.clone();
    let library_dir = db
        .path()
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("library");
    tauri::async_runtime::spawn_blocking(move || {
        db.with_conn(|conn| sync_v2::verify_integrity(conn, &library_dir))
    })
    .await
    .map_err(|err| AppError::Validation(format!("完整性校验中断：{err}")))?
}

#[tauri::command]
pub fn rebuild_search_index(state: State<'_, AppState>) -> AppResult<usize> {
    state.db.with_conn(|conn| sync_v2::rebuild_search_index(conn))
}

#[tauri::command]
pub fn export_sync_bundle(
    state: State<'_, AppState>,
    since: Option<String>,
) -> AppResult<SyncBundle> {
    state
        .db
        .with_conn(|conn| sync::export_sync_bundle(conn, since.as_deref()))
}

#[tauri::command]
pub fn import_sync_bundle(
    state: State<'_, AppState>,
    bundle: SyncBundle,
) -> AppResult<SyncMergeReport> {
    // Resolve bundled document file names against THIS device's library dir
    // instead of keeping the sender's absolute path (e.g. a Windows path on
    // Android). Files are transferred alongside the bundle by native sync.
    let library_dir = state
        .db
        .path()
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("library");
    state
        .db
        .with_conn(|conn| sync::import_sync_bundle_with_library(conn, &bundle, Some(&library_dir)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn transfer_timeout_scales_with_file_size_and_caps() {
        assert_eq!(transfer_timeout_secs(0), 60);
        assert_eq!(transfer_timeout_secs(10 * 1024 * 1024), 140);
        assert!(transfer_timeout_secs(100 * 1024 * 1024) > transfer_timeout_secs(10 * 1024 * 1024));
        assert_eq!(transfer_timeout_secs(1024 * 1024 * 1024), 900);
    }

    #[test]
    fn curl_errors_and_http_codes_are_humanized() {
        assert!(humanize_curl_error("curl: (6) Could not resolve host: example.com").contains("域名解析失败"));
        assert!(humanize_curl_error("curl: (7) Failed to connect: Connection refused").contains("连接被拒绝"));
        assert!(
            humanize_curl_error(
                "curl: (7) Failed to connect to 192.168.2.103:8765 after 2050 ms: Could not connect to server"
            )
            .contains("连接失败")
        );
        assert!(humanize_curl_error("curl: (28) Operation timed out after 60001 ms").contains("超时"));
        assert!(humanize_curl_error("SSL certificate problem: self signed certificate").contains("证书"));
        assert!(humanize_curl_error("curl: (18) weird custom failure").contains("weird custom failure"));
        assert!(http_status_hint(401).contains("账号或密码不正确"));
        assert!(http_status_hint(507).contains("空间不足"));
        assert!(http_status_hint(503).contains("服务器暂时异常"));
        assert_eq!(http_status_hint(418), "HTTP 418");
    }

    #[test]
    fn peer_label_and_part_path_are_safe() {
        assert_eq!(
            feed_peer_label("https://dav.example.com/noteforge/sync-v2/0123456789abcdef0123456789abcdef.json"),
            "012345…cdef"
        );
        assert_eq!(feed_peer_label("https://dav.example.com/noteforge/sync-v2/short.json"), "short");
        let part = attachment_part_path(Path::new("C:/data/library/book.pdf"));
        assert_eq!(part.file_name().and_then(|n| n.to_str()), Some("book.pdf.part"));
        assert_eq!(part.parent(), Some(Path::new("C:/data/library")));
    }

    #[test]
    fn extract_hrefs_handles_namespaced_nextcloud_propfind() {
        let xml = r#"<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:">
  <d:response><d:href>/remote.php/dav/files/alice/noteforge/sync-v2/peer.json</d:href></d:response>
  <d:response><d:href>https://cloud.example/noteforge/sync-v2/a%20b.json</d:href></d:response>
  <d:response><d:href>000001</d:href></d:response>
</d:multistatus>"#;
        let hrefs = extract_hrefs(xml);
        assert_eq!(
            hrefs,
            vec![
                "/remote.php/dav/files/alice/noteforge/sync-v2/peer.json",
                "https://cloud.example/noteforge/sync-v2/a%20b.json",
                "000001",
            ]
        );
        let indices = parse_chunk_indices(xml);
        assert!(indices.contains(&1));
        assert_eq!(origin_of("https://cloud.example/remote.php/dav/files/alice"), "https://cloud.example");
        assert_eq!(
            resolve_href(
                "https://cloud.example/remote.php/dav/files/alice/Notes",
                "/remote.php/dav/files/alice/noteforge/sync-v2/peer.json",
                "https://cloud.example/noteforge/sync-v2"
            ),
            "https://cloud.example/remote.php/dav/files/alice/noteforge/sync-v2/peer.json"
        );
    }

    #[test]
    fn attachment_download_resumes_from_partial_file() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind local test server");
        let addr = listener.local_addr().expect("local addr");
        let body = b"0123456789ABCDEF".to_vec();
        let expected = body.clone();
        let part = std::env::temp_dir().join(format!("nf-resume-{}.part", uuid::Uuid::new_v4()));
        std::fs::write(&part, &body[..8]).expect("seed partial file");
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            let mut buf = [0u8; 2048];
            let n = stream.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let lower = req.to_lowercase();
            if lower.contains("range: bytes=8-") {
                let head = "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 8-15/16\r\nContent-Length: 8\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body[8..]);
            } else {
                let head = "HTTP/1.1 200 OK\r\nContent-Length: 16\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
            }
            let _ = stream.flush();
        });
        let url = format!("http://{addr}/blob");
        let result = fetch_attachment_to_part(&url, "", "", &part, 30);
        let _ = server.join();
        let (code, _) = result.expect("curl resume request");
        assert_eq!(code, 206, "server should see a Range request from curl -C -");
        assert_eq!(std::fs::read(&part).expect("read resumed file"), expected);
        let _ = std::fs::remove_file(&part);
    }

    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct FakeServerState {
        files: HashMap<String, Vec<u8>>,
        dirs: HashSet<String>,
        fail_puts: HashMap<String, usize>,
        fail_all_puts: usize,
        calls: Vec<String>,
        status_php: Option<String>,
        fail_move: bool,
        fail_mkcol: bool,
    }

    #[derive(Clone, Default)]
    struct FakeStorage {
        state: Arc<Mutex<FakeServerState>>,
    }

    impl FakeStorage {
        fn with_status(status_json: &str) -> Self {
            let s = Self::default();
            s.state.lock().unwrap().status_php = Some(status_json.to_string());
            s
        }

        fn file(&self, url: &str) -> Option<Vec<u8>> {
            self.state.lock().unwrap().files.get(url).cloned()
        }

        fn keys(&self) -> Vec<String> {
            self.state.lock().unwrap().files.keys().cloned().collect()
        }

        fn put_calls(&self, url: &str) -> usize {
            self.state
                .lock()
                .unwrap()
                .calls
                .iter()
                .filter(|c| c.as_str() == format!("PUT {url}"))
                .count()
        }
    }

    impl WebDavStorage for FakeStorage {
        fn mkcol(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            let mut s = self.state.lock().unwrap();
            s.calls.push(format!("MKCOL {url}"));
            if s.fail_mkcol {
                return Err(AppError::Validation("模拟断网：无法连接 WebDAV 服务器".into()));
            }
            let existed = !s.dirs.insert(url.to_string());
            Ok((if existed { 405 } else { 201 }, Vec::new()))
        }

        fn propfind(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            let s = self.state.lock().unwrap();
            let prefix = format!("{}/", url.trim_end_matches('/'));
            let mut xml = String::from("<multistatus>");
            for key in s.files.keys() {
                if let Some(rest) = key.strip_prefix(&prefix) {
                    if !rest.is_empty() && !rest.contains('/') {
                        // Real WebDAV servers return the absolute path in <href>;
                        // strip scheme+host so resolve_href() can join it back.
                        let href = key
                            .strip_prefix("http://dav.test")
                            .unwrap_or(key.as_str());
                        xml.push_str(&format!(
                            "<response><href>{href}</href></response>"
                        ));
                    }
                }
            }
            xml.push_str("</multistatus>");
            Ok((207, xml.into_bytes()))
        }

        fn get(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            let s = self.state.lock().unwrap();
            if url.ends_with("/status.php") {
                if let Some(status) = &s.status_php {
                    return Ok((200, status.as_bytes().to_vec()));
                }
                return Ok((404, Vec::new()));
            }
            match s.files.get(url) {
                Some(body) => Ok((200, body.clone())),
                None => Ok((404, Vec::new())),
            }
        }

        fn head(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            let s = self.state.lock().unwrap();
            Ok((if s.files.contains_key(url) { 200 } else { 404 }, Vec::new()))
        }

        fn put_file(&self, url: &str, local: &Path, _timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
            let bytes = std::fs::read(local)?;
            self.put_bytes(url, &bytes, _timeout_secs)
        }

        fn put_bytes(&self, url: &str, bytes: &[u8], _timeout_secs: u64) -> AppResult<(u16, Vec<u8>)> {
            let mut s = self.state.lock().unwrap();
            s.calls.push(format!("PUT {url}"));
            if s.fail_all_puts > 0 {
                s.fail_all_puts -= 1;
                return Err(AppError::Validation("WebDAV 网络错误：模拟断网".into()));
            }
            if let Some(remaining) = s.fail_puts.get_mut(url) {
                if *remaining > 0 {
                    *remaining -= 1;
                    return Ok((503, Vec::new()));
                }
            }
            s.files.insert(url.to_string(), bytes.to_vec());
            Ok((201, Vec::new()))
        }

        fn move_to(
            &self,
            url: &str,
            destination: &str,
            extra_headers: &[(&str, String)],
        ) -> AppResult<(u16, Vec<u8>)> {
            let mut s = self.state.lock().unwrap();
            for (name, value) in extra_headers {
                s.calls.push(format!("HEADER {name}={value}"));
            }
            if s.fail_move {
                return Ok((405, Vec::new()));
            }
            if let Some(dir) = url.strip_suffix("/.file") {
                let prefix = format!("{dir}/");
                let mut chunk_names: Vec<String> = s
                    .files
                    .keys()
                    .filter_map(|k| k.strip_prefix(&prefix).map(|r| r.to_string()))
                    .filter(|name| name.len() == 6 && name.chars().all(|c| c.is_ascii_digit()))
                    .collect();
                chunk_names.sort();
                if chunk_names.is_empty() {
                    return Ok((404, Vec::new()));
                }
                let mut assembled = Vec::new();
                for name in &chunk_names {
                    let key = format!("{prefix}{name}");
                    if let Some(part) = s.files.remove(&key) {
                        assembled.extend_from_slice(&part);
                    }
                }
                s.files.insert(destination.to_string(), assembled);
                return Ok((201, Vec::new()));
            }
            match s.files.remove(url) {
                Some(body) => {
                    s.files.insert(destination.to_string(), body);
                    Ok((201, Vec::new()))
                }
                None => Ok((404, Vec::new())),
            }
        }

        fn delete(&self, url: &str) -> AppResult<(u16, Vec<u8>)> {
            let mut s = self.state.lock().unwrap();
            let prefix = format!("{}/", url.trim_end_matches('/'));
            s.files.retain(|k, _| k != url && !k.starts_with(&prefix));
            Ok((204, Vec::new()))
        }

        fn get_to_file(
            &self,
            url: &str,
            target: &Path,
            _resume: bool,
            _timeout_secs: u64,
        ) -> AppResult<(u16, Vec<u8>)> {
            let s = self.state.lock().unwrap();
            match s.files.get(url) {
                Some(body) => {
                    std::fs::write(target, body)?;
                    Ok((200, Vec::new()))
                }
                None => Ok((404, Vec::new())),
            }
        }
    }

    #[test]
    fn chunk_upload_detects_nextcloud_and_resumes_after_failure() {
        let fake = FakeStorage::with_status(r#"{"productname":"Nextcloud","versionstring":"30.0.0"}"#);
        let base = "http://cloud.test/remote.php/dav/files/alice/Notes";
        let root = detect_chunk_upload_root(base, "alice", &fake).expect("nextcloud uploads root");
        assert_eq!(root, "http://cloud.test/remote.php/dav/uploads/alice");
        assert!(detect_chunk_upload_root("http://cloud.test/dav", "alice", &FakeStorage::default()).is_none());

        let total = ATTACHMENT_CHUNK_SIZE + 123;
        let mut data = vec![0u8; total];
        for (i, b) in data.iter_mut().enumerate() {
            *b = (i % 251) as u8;
        }
        let local = std::env::temp_dir().join(format!("nf-chunk-src-{}.bin", uuid::Uuid::new_v4()));
        std::fs::write(&local, &data).unwrap();
        let blob_url = "http://cloud.test/noteforge/blobs/abc123";
        let sha = "abc123deadbeef00112233445566778899aabbccddeeff001122334455667788";
        let device = "0123456789abcdef0123456789abcdef";
        let upload_dir = format!("{root}/nf-01234567-abc123deadbeef00");
        let chunk0 = format!("{upload_dir}/000000");
        let chunk1 = format!("{upload_dir}/000001");
        fake.state.lock().unwrap().fail_puts.insert(chunk1.clone(), 2);

        let first = upload_blob_chunked(&fake, &root, blob_url, &local, sha, device, total as u64);
        assert!(first.is_err(), "second chunk fails twice in first run");
        assert!(fake.file(&chunk0).is_some(), "first chunk stays for resume");
        assert!(fake.file(&chunk1).is_none());
        assert_eq!(fake.put_calls(&chunk0), 1);
        assert_eq!(fake.put_calls(&chunk1), 2);

        let second = upload_blob_chunked(&fake, &root, blob_url, &local, sha, device, total as u64);
        assert!(second.is_ok(), "second run should resume and commit: {second:?}");
        assert_eq!(fake.put_calls(&chunk0), 1, "already uploaded chunk must be reused");
        assert_eq!(fake.put_calls(&chunk1), 3, "only the missing chunk is uploaded again");
        assert_eq!(fake.file(blob_url).unwrap(), data, "assembled blob matches source");
        let calls = fake.state.lock().unwrap().calls.clone();
        assert!(calls.contains(&format!("HEADER OC-Total-Length={total}")));
        let _ = std::fs::remove_file(&local);
    }

    #[test]
    fn chunk_upload_falls_back_when_move_unsupported_and_sync_uses_storage_trait() {
        let fake = FakeStorage::default();
        let root_dir = std::env::temp_dir().join(format!("nf-storage-sync-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root_dir).unwrap();
        let db = Database::open(&root_dir.join("noteforge.db")).unwrap();
        let base = "http://dav.test/noteforge-root";
        let report = webdav_sync_with_storage(&db, base, "", &fake).expect("fake webdav sync");
        assert!(report.warnings.is_empty(), "warnings: {:?}", report.warnings);
        let device = db.with_conn(|conn| sync_v2::device_id(conn)).unwrap();
        let expected_feed = format!("{base}/noteforge/sync-v2/{device}.json");
        assert!(fake.file(&expected_feed).is_some(), "feed uploaded through storage trait");
        assert!(fake.keys().iter().all(|k| !k.contains(".tmp.json")), "temp feed moved away");

        // MOVE unsupported -> feed falls back to direct PUT without error.
        let fake2 = FakeStorage::default();
        fake2.state.lock().unwrap().fail_move = true;
        let root_dir2 = std::env::temp_dir().join(format!("nf-storage-sync-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root_dir2).unwrap();
        let db2 = Database::open(&root_dir2.join("noteforge.db")).unwrap();
        let report2 = webdav_sync_with_storage(&db2, base, "", &fake2).expect("fallback PUT sync");
        assert!(report2.warnings.is_empty(), "warnings: {:?}", report2.warnings);
        let device2 = db2.with_conn(|conn| sync_v2::device_id(conn)).unwrap();
        assert!(fake2.file(&format!("{base}/noteforge/sync-v2/{device2}.json")).is_some());
        drop(db);
        drop(db2);
        let _ = std::fs::remove_dir_all(&root_dir);
        let _ = std::fs::remove_dir_all(&root_dir2);
    }

    #[test]
    fn sync_surfaces_transport_outage_then_recovers_on_retry() {
        let fake = FakeStorage::default();
        fake.state.lock().unwrap().fail_all_puts = 2;
        let root_dir = std::env::temp_dir().join(format!("nf-outage-sync-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root_dir).unwrap();
        let db = Database::open(&root_dir.join("noteforge.db")).unwrap();
        let base = "http://dav.test/outage";
        let first = webdav_sync_with_storage(&db, base, "", &fake);
        assert!(first.is_err(), "outage during feed upload must be reported");
        assert!(first.unwrap_err().to_string().contains("模拟断网"));

        let second = webdav_sync_with_storage(&db, base, "", &fake).expect("retry after reconnect");
        assert!(second.warnings.is_empty(), "warnings: {:?}", second.warnings);
        let device = db.with_conn(|conn| sync_v2::device_id(conn)).unwrap();
        assert!(fake.file(&format!("{base}/noteforge/sync-v2/{device}.json")).is_some());
        drop(db);
        let _ = std::fs::remove_dir_all(&root_dir);
    }

    #[test]
    fn sync_fails_fast_when_server_unreachable() {
        // NF-043: an unreachable server must abort on the very first request instead of
        // burning a connect timeout on every directory / legacy / feed request.
        let fake = FakeStorage::default();
        fake.state.lock().unwrap().fail_mkcol = true;
        let root_dir = std::env::temp_dir().join(format!("nf-unreachable-sync-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root_dir).unwrap();
        let db = Database::open(&root_dir.join("noteforge.db")).unwrap();
        let base = "http://dav.test/unreachable";
        let err = webdav_sync_with_storage(&db, base, "", &fake)
            .expect_err("unreachable server must surface an error")
            .to_string();
        assert!(err.contains("模拟断网"), "unexpected error: {err}");
        assert!(err.contains(base), "error should name the server address: {err}");
        let calls = fake.state.lock().unwrap().calls.clone();
        assert_eq!(calls.len(), 1, "must stop after the first failed request: {calls:?}");
        assert!(fake.keys().is_empty(), "no feed may be uploaded to an unreachable server");
        drop(db);
        let _ = std::fs::remove_dir_all(&root_dir);
    }

    #[derive(Default)]
    struct HttpDavState {
        files: HashMap<String, Vec<u8>>,
        dirs: HashSet<String>,
        status_php: Option<String>,
        fail_put_suffixes: HashMap<String, usize>,
        put_log: Vec<String>,
        move_log: Vec<(String, String)>,
    }

    fn http_reason(code: u16) -> &'static str {
        match code {
            200 => "OK",
            201 => "Created",
            204 => "No Content",
            206 => "Partial Content",
            207 => "Multi-Status",
            400 => "Bad Request",
            404 => "Not Found",
            405 => "Method Not Allowed",
            503 => "Service Unavailable",
            _ => "Status",
        }
    }

    fn normalize_request_path(raw: &str) -> String {
        let no_query = raw.split('?').next().unwrap_or(raw);
        if let Some(pos) = no_query.find("://") {
            let rest = &no_query[pos + 3..];
            if let Some(slash) = rest.find('/') {
                return rest[slash..].to_string();
            }
            return "/".into();
        }
        no_query.to_string()
    }

    fn handle_http_connection(mut stream: std::net::TcpStream, state: Arc<Mutex<HttpDavState>>) {
        use std::io::Read;
        let mut buf: Vec<u8> = Vec::new();
        let mut tmp = [0u8; 8192];
        let header_end;
        loop {
            match stream.read(&mut tmp) {
                Ok(0) | Err(_) => return,
                Ok(n) => {
                    buf.extend_from_slice(&tmp[..n]);
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = pos;
                        break;
                    }
                }
            }
        }
        let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
        let mut lines = head.split("\r\n");
        let request_line = lines.next().unwrap_or("");
        let mut parts = request_line.split_whitespace();
        let method = parts.next().unwrap_or("").to_uppercase();
        let target = parts.next().unwrap_or("/");
        let path = normalize_request_path(target);
        let mut headers: HashMap<String, String> = HashMap::new();
        for line in lines {
            if let Some((k, v)) = line.split_once(':') {
                headers.insert(k.trim().to_lowercase(), v.trim().to_string());
            }
        }
        if headers
            .get("expect")
            .map(|v| v.to_lowercase().contains("100-continue"))
            .unwrap_or(false)
        {
            let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
            let _ = stream.flush();
        }
        let content_len = headers
            .get("content-length")
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(0);
        let mut body = buf[header_end + 4..].to_vec();
        while body.len() < content_len {
            match stream.read(&mut tmp) {
                Ok(0) | Err(_) => break,
                Ok(n) => body.extend_from_slice(&tmp[..n]),
            }
        }
        body.truncate(content_len);

        let (status, extra_headers, resp_body) = {
            let mut s = state.lock().unwrap();
            match method.as_str() {
                "MKCOL" => {
                    s.dirs.insert(path.clone());
                    (201, Vec::new(), Vec::new())
                }
                "PROPFIND" => {
                    let prefix = format!("{}/", path.trim_end_matches('/'));
                    let mut xml = String::from("<multistatus>");
                    for key in s.files.keys() {
                        if let Some(rest) = key.strip_prefix(&prefix) {
                            if !rest.is_empty() && !rest.contains('/') {
                                xml.push_str(&format!("<response><href>{key}</href></response>"));
                            }
                        }
                    }
                    let mut children: Vec<String> = s
                        .dirs
                        .iter()
                        .filter_map(|d| d.strip_prefix(&prefix).map(|r| r.to_string()))
                        .filter(|r| !r.is_empty() && !r.contains('/'))
                        .collect();
                    children.sort();
                    for child in children {
                        xml.push_str(&format!(
                            "<response><href>{prefix}{child}/</href></response>"
                        ));
                    }
                    xml.push_str("</multistatus>");
                    (207, Vec::new(), xml.into_bytes())
                }
                "GET" => {
                    if path.ends_with("/status.php") {
                        if let Some(status) = &s.status_php {
                            (200, Vec::new(), status.as_bytes().to_vec())
                        } else {
                            (404, Vec::new(), Vec::new())
                        }
                    } else if let Some(bytes) = s.files.get(&path).cloned() {
                        if let Some(range) = headers.get("range") {
                            if let Some(rest) = range.strip_prefix("bytes=") {
                                if let Some(start_str) = rest.strip_suffix('-') {
                                    if let Ok(start) = start_str.parse::<usize>() {
                                        if start < bytes.len() {
                                            let total = bytes.len();
                                            let part = bytes[start..].to_vec();
                                            return_http(
                                                &mut stream,
                                                206,
                                                vec![(
                                                    "Content-Range".into(),
                                                    format!(
                                                        "bytes {start}-{}/{}",
                                                        total - 1,
                                                        total
                                                    ),
                                                )],
                                                part,
                                                false,
                                            );
                                            return;
                                        }
                                        return_http(
                                            &mut stream,
                                            416,
                                            Vec::new(),
                                            Vec::new(),
                                            false,
                                        );
                                        return;
                                    }
                                }
                            }
                        }
                        (200, Vec::new(), bytes)
                    } else {
                        (404, Vec::new(), Vec::new())
                    }
                }
                "HEAD" => {
                    let code = if s.files.contains_key(&path) { 200 } else { 404 };
                    (code, Vec::new(), Vec::new())
                }
                "PUT" => {
                    s.put_log.push(path.clone());
                    let mut failed = false;
                    for (suffix, remaining) in s.fail_put_suffixes.iter_mut() {
                        if path.ends_with(suffix.as_str()) && *remaining > 0 {
                            *remaining -= 1;
                            failed = true;
                            break;
                        }
                    }
                    if failed {
                        (503, Vec::new(), Vec::new())
                    } else {
                        s.files.insert(path.clone(), body.clone());
                        (201, Vec::new(), Vec::new())
                    }
                }
                "MOVE" => {
                    let dest = headers
                        .get("destination")
                        .map(|v| normalize_request_path(v))
                        .unwrap_or_default();
                    s.move_log.push((path.clone(), dest.clone()));
                    if let Some(dir) = path.strip_suffix("/.file") {
                        let prefix = format!("{dir}/");
                        let mut chunk_names: Vec<String> = s
                            .files
                            .keys()
                            .filter_map(|k| k.strip_prefix(&prefix).map(|r| r.to_string()))
                            .filter(|n| n.len() == 6 && n.chars().all(|c| c.is_ascii_digit()))
                            .collect();
                        chunk_names.sort();
                        if chunk_names.is_empty() {
                            (404, Vec::new(), Vec::new())
                        } else {
                            let mut assembled = Vec::new();
                            for name in &chunk_names {
                                let key = format!("{prefix}{name}");
                                if let Some(part) = s.files.remove(&key) {
                                    assembled.extend_from_slice(&part);
                                }
                            }
                            s.files.insert(dest, assembled);
                            (201, Vec::new(), Vec::new())
                        }
                    } else if let Some(bytes) = s.files.remove(&path) {
                        s.files.insert(dest, bytes);
                        (201, Vec::new(), Vec::new())
                    } else {
                        (404, Vec::new(), Vec::new())
                    }
                }
                "DELETE" => {
                    let prefix = format!("{}/", path.trim_end_matches('/'));
                    s.files.retain(|k, _| k != &path && !k.starts_with(&prefix));
                    (204, Vec::new(), Vec::new())
                }
                _ => (405, Vec::new(), Vec::new()),
            }
        };
        return_http(&mut stream, status, extra_headers, resp_body, method == "HEAD");
    }

    fn return_http(
        stream: &mut std::net::TcpStream,
        status: u16,
        extra_headers: Vec<(String, String)>,
        body: Vec<u8>,
        head_only: bool,
    ) {
        use std::io::Write;
        let mut out = format!("HTTP/1.1 {status} {}\r\n", http_reason(status));
        for (name, value) in extra_headers {
            out.push_str(&format!("{name}: {value}\r\n"));
        }
        let length = if head_only { 0 } else { body.len() };
        out.push_str(&format!(
            "Content-Length: {length}\r\nConnection: close\r\n\r\n"
        ));
        let _ = stream.write_all(out.as_bytes());
        if !head_only {
            let _ = stream.write_all(&body);
        }
        let _ = stream.flush();
    }

    struct LocalDavServer {
        base: String,
        state: Arc<Mutex<HttpDavState>>,
        stop: Arc<std::sync::atomic::AtomicBool>,
        handle: Option<std::thread::JoinHandle<()>>,
    }

    impl LocalDavServer {
        fn start(status_json: Option<&str>) -> Self {
            use std::net::TcpListener;
            use std::sync::atomic::{AtomicBool, Ordering};
            use std::time::Duration;
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind local webdav port");
            let addr = listener.local_addr().unwrap();
            listener.set_nonblocking(true).unwrap();
            let state = Arc::new(Mutex::new(HttpDavState {
                status_php: status_json.map(str::to_string),
                ..Default::default()
            }));
            let stop = Arc::new(AtomicBool::new(false));
            let state_loop = state.clone();
            let stop_loop = stop.clone();
            let handle = std::thread::spawn(move || {
                while !stop_loop.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            stream.set_nonblocking(false).ok();
                            handle_http_connection(stream, state_loop.clone());
                        }
                        Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(_) => break,
                    }
                }
            });
            Self {
                base: format!("http://{addr}"),
                state,
                stop,
                handle: Some(handle),
            }
        }
    }

    impl Drop for LocalDavServer {
        fn drop(&mut self) {
            self.stop
                .store(true, std::sync::atomic::Ordering::SeqCst);
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }

    #[test]
    fn real_curl_chunked_upload_fails_then_resumes_against_local_http_dav() {
        let server = LocalDavServer::start(Some(
            r#"{"productname":"Nextcloud","versionstring":"30.0.1"}"#,
        ));
        let root_dir = std::env::temp_dir().join(format!("nf-http-dav-{}", uuid::Uuid::new_v4()));
        let library_dir = root_dir.join("library");
        std::fs::create_dir_all(&library_dir).unwrap();
        let big_path = library_dir.join("big.bin");
        let total = ATTACHMENT_CHUNK_SIZE + 321;
        let mut data = vec![0u8; total];
        for (i, b) in data.iter_mut().enumerate() {
            *b = ((i * 7) % 251) as u8;
        }
        std::fs::write(&big_path, &data).unwrap();
        let (sha, bytes) = sync_v2::sha256_file(&big_path).unwrap();
        assert_eq!(bytes as usize, total);

        let db = Database::open(&root_dir.join("noteforge.db")).unwrap();
        db.with_conn(|conn| -> AppResult<()> {
            let course = crate::db::repo::create_course(
                conn,
                &crate::models::CreateCourseInput {
                    name: "真实 HTTP 同步".into(),
                    semester: String::new(),
                    color: None,
                    status: None,
                    exam_date: None,
                },
            )?;
            conn.execute(
                "INSERT INTO documents (id, course_id, title, file_type, file_path, file_hash)
                 VALUES (?1, ?2, ?3, 'other', ?4, ?5)",
                params![
                    "doc-big",
                    course.id,
                    "big.bin",
                    big_path.to_string_lossy().to_string(),
                    sha
                ],
            )?;
            Ok(())
        })
        .unwrap();

        let base = format!("{}/remote.php/dav/files/alice", server.base);
        {
            let mut s = server.state.lock().unwrap();
            s.fail_put_suffixes.insert("/000001".into(), 2);
            s.fail_put_suffixes
                .insert(format!("/noteforge/blobs/{sha}"), 2);
        }
        let storage = CurlWebDavStorage::new("alice", "secret");
        let first = webdav_sync_with_storage(&db, &base, "alice", &storage)
            .expect("first sync should still return report");
        assert_eq!(first.uploaded_files, 0);
        assert!(
            first.warnings.iter().any(|w| w.contains("上传附件")),
            "first run should warn about failed attachment: {:?}",
            first.warnings
        );
        let blob_path = format!("/remote.php/dav/files/alice/noteforge/blobs/{sha}");
        {
            let s = server.state.lock().unwrap();
            assert!(!s.files.contains_key(&blob_path), "blob not committed yet");
            assert!(
                s.files
                    .keys()
                    .any(|k| k.contains("/remote.php/dav/uploads/alice/nf-")
                        && k.ends_with("/000000")),
                "completed first chunk must be kept for resume: {:?}",
                s.files.keys().collect::<Vec<_>>()
            );
        }

        let second = webdav_sync_with_storage(&db, &base, "alice", &storage)
            .expect("second sync resumes chunk upload");
        assert!(second.warnings.is_empty(), "warnings: {:?}", second.warnings);
        assert_eq!(second.uploaded_files, 1);
        {
            let s = server.state.lock().unwrap();
            assert_eq!(s.files.get(&blob_path).map(|v| v.as_slice()), Some(data.as_slice()));
            let chunk0_puts = s.put_log.iter().filter(|p| p.ends_with("/000000")).count();
            let chunk1_puts = s.put_log.iter().filter(|p| p.ends_with("/000001")).count();
            assert_eq!(chunk0_puts, 1, "chunk 0 must be reused instead of re-uploaded");
            assert_eq!(chunk1_puts, 3, "chunk 1 failed twice then succeeded once");
            assert!(
                s.move_log
                    .iter()
                    .any(|(src, dst)| src.ends_with("/.file") && dst == &blob_path),
                "chunk upload commits via MOVE .file: {:?}",
                s.move_log
            );
            let device = db.with_conn(|conn| sync_v2::device_id(conn)).unwrap();
            assert!(s
                .files
                .contains_key(&format!("/remote.php/dav/files/alice/noteforge/sync-v2/{device}.json")));
        }
        drop(db);
        let _ = std::fs::remove_dir_all(&root_dir);
    }

    #[test]
    fn text_only_mode_skips_attachments_and_single_document_transfer_works_on_demand() {
        let fake = FakeStorage::default();
        let base = "http://dav.test/text-only";

        // Device A: has a local PDF in library/, with attachment sync turned off.
        let root_a = std::env::temp_dir().join(format!("nf-textonly-a-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root_a.join("library")).unwrap();
        let pdf_a = root_a.join("library/book-a.pdf");
        let pdf_bytes = b"%PDF-1.4 textbook payload".to_vec();
        std::fs::write(&pdf_a, &pdf_bytes).unwrap();
        let (sha, _) = sync_v2::sha256_file(&pdf_a).unwrap();
        let db_a = Database::open(&root_a.join("noteforge.db")).unwrap();
        db_a.with_conn(|conn| -> AppResult<()> {
            let course = crate::db::repo::create_course(
                conn,
                &crate::models::CreateCourseInput {
                    name: "仅文字同步".into(),
                    semester: String::new(),
                    color: None,
                    status: None,
                    exam_date: None,
                },
            )?;
            conn.execute(
                "INSERT INTO documents (id, course_id, title, file_type, file_path, file_hash)
                 VALUES ('doc-a', ?1, '高数教材', 'pdf', ?2, ?3)",
                params![course.id, pdf_a.to_string_lossy().to_string(), sha],
            )?;
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, '0', ?2)
                 ON CONFLICT(key) DO UPDATE SET value = '0'",
                params![WEBDAV_SYNC_ATTACHMENTS_KEY, now_iso()],
            )?;
            Ok(())
        })
        .unwrap();

        let first = webdav_sync_with_storage(&db_a, base, "", &fake).expect("text-only sync A");
        assert!(first.warnings.is_empty(), "warnings: {:?}", first.warnings);
        assert!(!first.sync_attachments);
        assert_eq!(first.uploaded_files, 0);
        assert_eq!(first.skipped_uploads, 1);
        let blob_key = format!("{base}/noteforge/blobs/{sha}");
        assert!(
            fake.file(&blob_key).is_none(),
            "text-only sync must not upload PDF blobs"
        );

        // Device B: fresh library, same WebDAV, also text-only.
        let root_b = std::env::temp_dir().join(format!("nf-textonly-b-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root_b).unwrap();
        let db_b = Database::open(&root_b.join("noteforge.db")).unwrap();
        db_b.with_conn(|conn| {
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, '0', ?2)",
                params![WEBDAV_SYNC_ATTACHMENTS_KEY, now_iso()],
            )?;
            Ok(())
        })
        .unwrap();
        let second = webdav_sync_with_storage(&db_b, base, "", &fake).expect("text-only sync B");
        assert!(second.warnings.is_empty(), "warnings: {:?}", second.warnings);
        assert_eq!(second.uploaded_files, 0);
        assert_eq!(second.downloaded_files, 0);
        assert!(second.skipped_downloads >= 1, "attachment download must be skipped");
        assert_eq!(second.merge.courses_inserted, 1, "text still syncs");
        let docs_b = db_b
            .with_conn(|conn| crate::db::documents::list_documents(conn, None))
            .unwrap();
        assert_eq!(docs_b.len(), 1);
        assert_eq!(docs_b[0].title, "高数教材");
        assert!(!docs_b[0].local_available, "PDF must not be downloaded in text-only mode");
        let file_b = std::path::PathBuf::from(&docs_b[0].file_path);
        assert!(!file_b.is_file());
        assert!(
            file_b.starts_with(root_b.join("library")),
            "document path should resolve into this device's library: {file_b:?}"
        );

        // Download before any upload → clear error, nothing written.
        let err = webdav_download_document_with_storage(&db_b, base, &fake, "doc-a")
            .expect_err("cloud has no blob yet")
            .to_string();
        assert!(err.contains("云端没有"), "unexpected error: {err}");
        assert!(!file_b.is_file());

        // On-demand upload from A → blob lands in content-addressed storage.
        let up = webdav_upload_document_with_storage(&db_a, base, "", &fake, "doc-a")
            .expect("manual upload");
        assert_eq!(up.bytes, pdf_bytes.len() as u64);
        assert!(up.message.contains("已上传"), "message: {}", up.message);
        assert_eq!(fake.file(&blob_key).as_deref(), Some(pdf_bytes.as_slice()));
        // Second upload: HEAD hits, no duplicate traffic.
        let up_again = webdav_upload_document_with_storage(&db_a, base, "", &fake, "doc-a")
            .expect("idempotent upload");
        assert!(up_again.message.contains("无需重复上传"));
        assert_eq!(fake.put_calls(&blob_key), 1, "already uploaded blob must not be PUT again");

        // On-demand download on B → verified file appears; list_documents flips to local.
        let down = webdav_download_document_with_storage(&db_b, base, &fake, "doc-a")
            .expect("manual download");
        assert_eq!(down.bytes, pdf_bytes.len() as u64);
        assert!(down.message.contains("已从云端下载"));
        assert_eq!(std::fs::read(&file_b).unwrap(), pdf_bytes);
        let docs_b = db_b
            .with_conn(|conn| crate::db::documents::list_documents(conn, None))
            .unwrap();
        assert!(docs_b[0].local_available);
        let down_again = webdav_download_document_with_storage(&db_b, base, &fake, "doc-a")
            .expect("idempotent download");
        assert!(down_again.message.contains("无需下载"));

        // A normal text-only sync after manual upload/download still touches no blobs.
        let after_a = webdav_sync_with_storage(&db_a, base, "", &fake).expect("sync A again");
        assert_eq!(after_a.uploaded_files, 0);
        let after_b = webdav_sync_with_storage(&db_b, base, "", &fake).expect("sync B again");
        assert_eq!(after_b.downloaded_files, 0);

        drop(db_a);
        drop(db_b);
        let _ = std::fs::remove_dir_all(&root_a);
        let _ = std::fs::remove_dir_all(&root_b);
    }

    #[test]
    fn webdav_sync_relays_native_ink_files_bidirectionally() {
        let root_a = std::env::temp_dir().join(format!("nf-ink-a-{}", uuid::Uuid::new_v4()));
        let root_b = std::env::temp_dir().join(format!("nf-ink-b-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root_a.join("noteforge_ink")).unwrap();
        std::fs::create_dir_all(&root_b).unwrap();
        let db_a = Database::open(&root_a.join("noteforge.db")).unwrap();
        let db_b = Database::open(&root_b.join("noteforge.db")).unwrap();
        // Even in text-only mode, compact native ink JSON files must still sync.
        db_a.with_conn(|conn| {
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, '0', ?2)",
                params![WEBDAV_SYNC_ATTACHMENTS_KEY, now_iso()],
            )?;
            Ok(())
        })
        .unwrap();

        let ink_payload = br#"{"version":1,"strokes":[{"tool":"PEN","color":-15457736,"width":4.5,"points":[[100,200,0.5]]}]}"#;
        let ink_a = root_a.join("noteforge_ink").join("doc_1_continuous.json");
        std::fs::write(&ink_a, ink_payload).unwrap();

        let fake = FakeStorage::default();
        let base = "https://dav.example.test/dav";

        let rep_a = webdav_sync_with_storage(&db_a, base, "", &fake).expect("sync A");
        assert_eq!(rep_a.ink_files_uploaded, 1);
        assert_eq!(rep_a.ink_files_downloaded, 0);

        // Second sync on A with unchanged ink must be idempotent (0 uploads).
        let rep_a2 = webdav_sync_with_storage(&db_a, base, "", &fake).expect("sync A again");
        assert_eq!(rep_a2.ink_files_uploaded, 0);

        // Device B downloads the ink file cleanly.
        let rep_b = webdav_sync_with_storage(&db_b, base, "", &fake).expect("sync B");
        assert_eq!(rep_b.ink_files_downloaded, 1);
        let ink_b = root_b.join("noteforge_ink").join("doc_1_continuous.json");
        assert_eq!(std::fs::read(&ink_b).unwrap(), ink_payload);

        // Second sync on B with identical content must not re-download or re-upload.
        let rep_b2 = webdav_sync_with_storage(&db_b, base, "", &fake).expect("sync B again");
        assert_eq!(rep_b2.ink_files_uploaded, 0);
        assert_eq!(rep_b2.ink_files_downloaded, 0);

        drop(db_a);
        drop(db_b);
        let _ = std::fs::remove_dir_all(&root_a);
        let _ = std::fs::remove_dir_all(&root_b);
    }
}
