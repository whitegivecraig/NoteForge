//! Built-in LAN sync hub for desktop.
//!
//! Runs a small HTTP/1.1 server on the local network so the Android app can
//! exchange its lightweight sync bundle, library attachments and native ink
//! files with the desktop database directly over the same Wi-Fi — no third-party
//! WebDAV account or manual "export / import JSON" round-trip required.
//!
//! Security model (v0.3.9+): the hub is OFF by default and only starts when the
//! user explicitly enables it (with a risk notice). Once started and not stopped
//! again, the preference is remembered (`app_settings.lan_hub_enabled = '1'`) so
//! the next desktop launch resumes the hub with the same pairing code; otherwise
//! a simple PC restart makes tablet sync fail with "connection refused". While
//! running, every
//! `/noteforge/*` request must present the one-time 6-digit pairing code (sent
//! either as `X-NoteForge-Pairing` or as the password of HTTP Basic auth, which
//! is what the Android client already sends). Only `/health` and `OPTIONS` are
//! reachable without the code. Traffic is still plain HTTP on the LAN, so the
//! UI shows a risk notice before starting the hub.

use std::collections::{BTreeSet, HashMap};
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, TcpListener, TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

use base64::Engine as _;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
#[cfg(feature = "desktop")]
use tauri::{AppHandle, Emitter};

use crate::db::{sync, sync_v2, Database};
use crate::models::{SyncBundle, SyncMergeReport};

pub const DEFAULT_LAN_PORT: u16 = 8765;
/// app_settings key remembering that the user left the LAN hub enabled.
const LAN_HUB_ENABLED_KEY: &str = "lan_hub_enabled";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LanSyncInfo {
    pub running: bool,
    pub port: u16,
    pub urls: Vec<String>,
    pub error: Option<String>,
    pub require_pairing: bool,
    pub pairing_code: Option<String>,
}

impl LanSyncInfo {
    pub fn stopped(error: Option<String>) -> Self {
        Self {
            running: false,
            port: DEFAULT_LAN_PORT,
            urls: Vec::new(),
            error,
            require_pairing: false,
            pairing_code: None,
        }
    }
}

/// One running hub instance: the accept-loop guard, its join handle and the
/// pairing code that clients must present while this instance is alive.
pub struct LanServer {
    pub pairing_code: String,
    port: u16,
    stop: Arc<AtomicBool>,
    handle: thread::JoinHandle<()>,
}

impl LanServer {
    /// Signals the accept loop to exit, wakes it with a throwaway loopback
    /// connection and waits for the listener to be dropped so the port can be
    /// re-bound immediately.
    pub fn shutdown(self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(("127.0.0.1", self.port)).map(|stream| {
            let _ = stream.set_write_timeout(Some(Duration::from_millis(200)));
        });
        let _ = self.handle.join();
    }
}

/// Per-client throttle for pairing-code guessing.
///
/// A 6-digit code has a million combinations; the fixed 350 ms delay alone can
/// be bypassed by opening many connections in parallel. After
/// `MAX_PAIRING_FAILURES` wrong codes the client address is locked out for
/// `PAIRING_LOCK`, so a scripted sweep cannot walk the whole space.
const MAX_PAIRING_FAILURES: u32 = 5;
const PAIRING_LOCK: Duration = Duration::from_secs(60);
const MAX_TRACKED_CLIENTS: usize = 256;

#[derive(Debug, Clone, Copy)]
struct PairingAttempt {
    fails: u32,
    locked_until: Option<Instant>,
}

#[derive(Default)]
pub struct PairingGuard {
    clients: Mutex<HashMap<IpAddr, PairingAttempt>>,
}

impl PairingGuard {
    pub fn new() -> Self {
        Self {
            clients: Mutex::new(HashMap::new()),
        }
    }

    /// Remaining lock time for `ip`, if it is currently throttled.
    fn lock_remaining(&self, ip: IpAddr) -> Option<Duration> {
        let clients = self.clients.lock().ok()?;
        let attempt = clients.get(&ip)?;
        let until = attempt.locked_until?;
        let now = Instant::now();
        if until > now {
            Some(until - now)
        } else {
            None
        }
    }

    /// Counts one wrong code; returns the lock duration when the client just
    /// tripped the limit (zero when it is still below the threshold).
    fn record_failure(&self, ip: IpAddr) -> Duration {
        let Ok(mut clients) = self.clients.lock() else {
            return Duration::ZERO;
        };
        let now = Instant::now();
        if clients.len() >= MAX_TRACKED_CLIENTS && !clients.contains_key(&ip) {
            clients.retain(|_, attempt| {
                attempt.locked_until.map(|until| until > now).unwrap_or(false)
            });
            if clients.len() >= MAX_TRACKED_CLIENTS {
                clients.clear();
            }
        }
        let entry = clients.entry(ip).or_insert(PairingAttempt {
            fails: 0,
            locked_until: None,
        });
        entry.fails += 1;
        if entry.fails >= MAX_PAIRING_FAILURES {
            entry.fails = 0;
            entry.locked_until = Some(now + PAIRING_LOCK);
            PAIRING_LOCK
        } else {
            Duration::ZERO
        }
    }

    fn record_success(&self, ip: IpAddr) {
        if let Ok(mut clients) = self.clients.lock() {
            clients.remove(&ip);
        }
    }
}

/// Tauri-managed snapshot of the LAN hub state for the settings UI.
#[cfg(feature = "desktop")]
pub struct LanSyncState {
    inner: Mutex<LanRuntime>,
}

#[cfg(feature = "desktop")]
struct LanRuntime {
    info: LanSyncInfo,
    server: Option<LanServer>,
}

#[cfg(feature = "desktop")]
impl LanSyncState {
    pub fn stopped() -> Self {
        Self {
            inner: Mutex::new(LanRuntime {
                info: LanSyncInfo::stopped(None),
                server: None,
            }),
        }
    }

    fn snapshot(&self) -> LanSyncInfo {
        self.inner
            .lock()
            .map(|guard| guard.info.clone())
            .unwrap_or_else(|_| LanSyncInfo::stopped(Some("读取局域网同步状态失败".into())))
    }
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub fn get_lan_sync_info(state: tauri::State<'_, LanSyncState>) -> LanSyncInfo {
    state.snapshot()
}

/// Starts the LAN hub on demand (never at app boot). Returns the hub info
/// including the fresh pairing code that clients must present.
#[cfg(feature = "desktop")]
#[tauri::command]
pub fn start_lan_sync(
    app: AppHandle,
    state: tauri::State<'_, LanSyncState>,
    app_state: tauri::State<'_, crate::AppState>,
) -> LanSyncInfo {
    let mut guard = match state.inner.lock() {
        Ok(guard) => guard,
        Err(_) => return LanSyncInfo::stopped(Some("读取局域网同步状态失败".into())),
    };
    if guard.info.running {
        return guard.info.clone();
    }
    match launch_lan_sync(app, Arc::clone(&app_state.db)) {
        Ok((info, server)) => {
            set_hub_enabled(&app_state.db, true);
            guard.info = info.clone();
            guard.server = Some(server);
            info
        }
        Err(info) => {
            guard.info = info.clone();
            guard.server = None;
            info
        }
    }
}

/// Whether the user left the LAN hub enabled (persisted preference; first run
/// has no row and therefore returns false).
pub fn hub_enabled(db: &Database) -> bool {
    db.with_conn(|conn| {
        let value: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![LAN_HUB_ENABLED_KEY],
                |r| r.get(0),
            )
            .optional()?;
        Ok(value.as_deref() == Some("1"))
    })
    .unwrap_or(false)
}

/// Resumes the LAN hub at desktop startup only if the user previously started
/// it and never stopped it. First-run stays OFF (explicit opt-in + pairing code).
#[cfg(feature = "desktop")]
pub fn auto_start_if_enabled(app: AppHandle, state: &LanSyncState, db: &Arc<Database>) {
    if cfg!(any(target_os = "android", target_os = "ios")) {
        return;
    }
    if !hub_enabled(db) {
        return;
    }
    let mut guard = match state.inner.lock() {
        Ok(guard) => guard,
        Err(_) => return,
    };
    if guard.info.running {
        return;
    }
    match launch_lan_sync(app, Arc::clone(db)) {
        Ok((info, server)) => {
            guard.info = info;
            guard.server = Some(server);
        }
        Err(info) => {
            eprintln!(
                "[noteforge] LAN hub auto-resume failed: {}",
                info.error.as_deref().unwrap_or("unknown error")
            );
            guard.info = info;
            guard.server = None;
        }
    }
}

pub fn set_hub_enabled(db: &Database, enabled: bool) {
    let now = crate::db::repo::now_iso();
    let _ = db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![LAN_HUB_ENABLED_KEY, if enabled { "1" } else { "0" }, now],
        )?;
        Ok(())
    });
}

/// 重置配对码：生成新的 6 位码并持久化；服务运行中则用新码重启（已配对的平板需重新输入一次）。
#[cfg(feature = "desktop")]
#[tauri::command]
pub fn reset_lan_pairing_code(
    app: AppHandle,
    state: tauri::State<'_, LanSyncState>,
    app_state: tauri::State<'_, crate::AppState>,
) -> LanSyncInfo {
    let mut guard = match state.inner.lock() {
        Ok(guard) => guard,
        Err(_) => return LanSyncInfo::stopped(Some("读取局域网同步状态失败".into())),
    };
    let new_code = generate_pairing_code();
    if let Err(err) = store_pairing_code(&app_state.db, &new_code) {
        let mut info = guard.info.clone();
        info.error = Some(format!("保存新配对码失败：{err}"));
        return info;
    }
    if !guard.info.running {
        return guard.info.clone();
    }
    if let Some(server) = guard.server.take() {
        server.shutdown();
    }
    match launch_lan_sync(app, Arc::clone(&app_state.db)) {
        Ok((info, server)) => {
            guard.info = info.clone();
            guard.server = Some(server);
            info
        }
        Err(info) => {
            guard.info = info.clone();
            guard.server = None;
            info
        }
    }
}

/// Stops the running LAN hub (the persisted pairing code stays the same for next
/// start) and remembers that the user wants it off, so boot won't auto-resume it.
#[cfg(feature = "desktop")]
#[tauri::command]
pub fn stop_lan_sync(
    state: tauri::State<'_, LanSyncState>,
    app_state: tauri::State<'_, crate::AppState>,
) -> LanSyncInfo {
    set_hub_enabled(&app_state.db, false);
    let mut guard = match state.inner.lock() {
        Ok(guard) => guard,
        Err(_) => return LanSyncInfo::stopped(Some("读取局域网同步状态失败".into())),
    };
    if let Some(server) = guard.server.take() {
        server.shutdown();
    }
    guard.info = LanSyncInfo::stopped(None);
    guard.info.clone()
}

fn primary_lan_ipv4() -> Option<String> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    // Connecting a UDP socket does not send any packet; it only asks the OS
    // routing table which local interface would be used for an outbound route.
    for probe in ["8.8.8.8:80", "1.1.1.1:80", "223.5.5.5:80"] {
        if socket.connect(probe).is_ok() {
            if let Ok(addr) = socket.local_addr() {
                let ip = addr.ip();
                if !ip.is_loopback() && !ip.is_unspecified() {
                    return Some(ip.to_string());
                }
            }
        }
    }
    None
}

fn lan_urls(port: u16) -> Vec<String> {
    let mut ips = BTreeSet::new();
    if let Some(ip) = primary_lan_ipv4() {
        ips.insert(ip);
    }
    if ips.is_empty() {
        return Vec::new();
    }
    ips.into_iter()
        .map(|ip| format!("http://{ip}:{port}"))
        .collect()
}

/// Starts the built-in LAN hub on `0.0.0.0:8765` (or `NOTEFORGE_LAN_PORT`).
/// Called from the explicit `start_lan_sync` command and, if the user left the
/// hub enabled last session, from `auto_start_if_enabled` at boot.
#[cfg(feature = "desktop")]
pub fn launch_lan_sync(app: AppHandle, db: Arc<Database>) -> Result<(LanSyncInfo, LanServer), LanSyncInfo> {
    let port = std::env::var("NOTEFORGE_LAN_PORT")
        .ok()
        .and_then(|raw| raw.trim().parse::<u16>().ok())
        .unwrap_or(DEFAULT_LAN_PORT);
    let data_dir = match db.path().parent() {
        Some(parent) => parent.to_path_buf(),
        None => PathBuf::from("."),
    };
    let listener = match TcpListener::bind(("0.0.0.0", port)) {
        Ok(listener) => listener,
        Err(err) => {
            let message = if err.kind() == io::ErrorKind::AddrInUse {
                format!("端口 {port} 已被占用；请先关闭旧的同步服务（如 scripts/start-sync-server.bat）后重试")
            } else {
                format!("无法启动局域网同步服务（端口 {port}）：{err}")
            };
            return Err(LanSyncInfo::stopped(Some(message)));
        }
    };
    let urls = lan_urls(port);
    let app_for_callback = app.clone();
    let on_import: Callback = Arc::new(move |report: SyncMergeReport| {
        let _ = app_for_callback.emit("nf-lan-imported", report);
    });
    // 配对码持久化：同一台电脑重启后沿用同一个 6 位码，平板只需输入一次。
    let pairing_code = load_or_create_pairing_code(&db);
    let server = spawn_server(listener, db, data_dir, on_import, pairing_code);
    let info = LanSyncInfo {
        running: true,
        port,
        urls,
        error: None,
        require_pairing: true,
        pairing_code: Some(server.pairing_code.clone()),
    };
    Ok((info, server))
}

/// Public helper for headless CLI (`noteforge-mcp --sync-port`): starts the
/// sync hub on `(bind_ip, port)` sharing `db` and `data_dir`, returning the
/// running `LanServer` and effective 6-digit pairing code.
pub fn start_headless_sync_hub(
    bind_ip: IpAddr,
    port: u16,
    db: Arc<Database>,
    data_dir: PathBuf,
    pairing_code_override: Option<String>,
) -> io::Result<(LanServer, String)> {
    let listener = TcpListener::bind((bind_ip, port))?;
    let pairing_code = match pairing_code_override
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(code) => {
            if !is_valid_pairing_code(code) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "配对码必须是 6 位数字",
                ));
            }
            let _ = store_pairing_code(&db, code);
            code.to_string()
        }
        None => load_or_create_pairing_code(&db),
    };
    let on_import: Callback = Arc::new(|report: SyncMergeReport| {
        if report.changed_rows > 0 {
            eprintln!(
                "[noteforge-sync] merged bundle: {} rows changed",
                report.changed_rows
            );
        }
    });
    let server = spawn_server(listener, db, data_dir, on_import, pairing_code.clone());
    Ok((server, pairing_code))
}

type Callback = Arc<dyn Fn(SyncMergeReport) + Send + Sync>;

/// 自动发现探测口令：Android 端发 UDP 广播这个字符串，电脑端回一份不含任何密钥的公告。
const DISCOVERY_PROBE: &[u8] = b"NOTEFORGE_DISCOVER_V1";

/// 监听 UDP `port`（与局域网同步同一端口号），仅在用户手动开启局域网同步期间运行。
/// 回包只含应用名、版本、端口与地址列表，**不含配对码**——拿到地址的客户端仍要
/// 输入电脑屏幕上显示的 6 位配对码才能读写数据。
/// UDP 端口被占用时静默降级：只是搜不到，手输地址仍可用。
fn spawn_discovery_responder(port: u16, stop: Arc<AtomicBool>) {
    thread::spawn(move || {
        let socket = match UdpSocket::bind(("0.0.0.0", port)) {
            Ok(socket) => socket,
            Err(_) => return,
        };
        let _ = socket.set_read_timeout(Some(Duration::from_millis(300)));
        let payload = serde_json::json!({
            "app": "NoteForge",
            "version": env!("CARGO_PKG_VERSION"),
            "protocol": "noteforge-lan-v1",
            "port": port,
            "pairingRequired": true,
            "urls": lan_urls(port),
        })
        .to_string();
        let mut buf = [0u8; 512];
        while !stop.load(Ordering::SeqCst) {
            match socket.recv_from(&mut buf) {
                Ok((len, peer)) => {
                    if &buf[..len] == DISCOVERY_PROBE {
                        let _ = socket.send_to(payload.as_bytes(), peer);
                    }
                }
                Err(err)
                    if err.kind() == io::ErrorKind::WouldBlock
                        || err.kind() == io::ErrorKind::TimedOut => {}
                Err(_) => thread::sleep(Duration::from_millis(80)),
            }
        }
    });
}

/// Testable accept-loop: one thread per connection, all sharing the same SQLite handle.
/// Every started server gets its own one-time pairing code.
pub fn spawn_server(
    listener: TcpListener,
    db: Arc<Database>,
    data_dir: PathBuf,
    on_import: Callback,
    pairing_code: String,
) -> LanServer {
    let port = listener.local_addr().map(|addr| addr.port()).unwrap_or(DEFAULT_LAN_PORT);
    let stop = Arc::new(AtomicBool::new(false));
    // 局域网自动发现：同一端口号上的 UDP 应答器（TCP 照常是同步服务）。
    spawn_discovery_responder(port, Arc::clone(&stop));
    let stop_for_loop = Arc::clone(&stop);
    let code_for_loop = pairing_code.clone();
    let guard = Arc::new(PairingGuard::new());
    let handle = thread::spawn(move || {
        loop {
            match listener.incoming().next() {
                Some(Ok(stream)) => {
                    if stop_for_loop.load(Ordering::SeqCst) {
                        break;
                    }
                    let db = Arc::clone(&db);
                    let data_dir = data_dir.clone();
                    let on_import = Arc::clone(&on_import);
                    let pairing_code = code_for_loop.clone();
                    let guard = Arc::clone(&guard);
                    thread::spawn(move || {
                        if let Err(err) = handle_connection(
                            stream,
                            &db,
                            &data_dir,
                            &*on_import,
                            &pairing_code,
                            &guard,
                        ) {
                            if err.kind() != io::ErrorKind::UnexpectedEof
                                && err.kind() != io::ErrorKind::ConnectionReset
                                && err.kind() != io::ErrorKind::BrokenPipe
                            {
                                eprintln!("[noteforge-lan] connection error: {err}");
                            }
                        }
                    });
                }
                Some(Err(err)) => {
                    if stop_for_loop.load(Ordering::SeqCst) {
                        break;
                    }
                    eprintln!("[noteforge-lan] accept error: {err}");
                    thread::sleep(Duration::from_millis(80));
                }
                None => break,
            }
        }
    });
    LanServer {
        pairing_code,
        port,
        stop,
        handle,
    }
}

const LAN_PAIRING_CODE_KEY: &str = "lan_pairing_code";

fn is_valid_pairing_code(code: &str) -> bool {
    code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit())
}

/// 读取本机固定配对码；首次使用时生成并落库（app_settings），之后重启沿用。
pub fn load_or_create_pairing_code(db: &Database) -> String {
    let stored: Option<String> = db
        .with_conn(|conn| {
            conn.query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![LAN_PAIRING_CODE_KEY],
                |row| row.get(0),
            )
            .optional()
            .map_err(Into::into)
        })
        .ok()
        .flatten();
    if let Some(code) = stored
        .as_deref()
        .map(str::trim)
        .filter(|code| is_valid_pairing_code(code))
    {
        return code.to_string();
    }
    let code = generate_pairing_code();
    let _ = store_pairing_code(db, &code);
    code
}

fn store_pairing_code(db: &Database, code: &str) -> Result<(), crate::error::AppError> {
    let now = crate::db::repo::now_iso();
    db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO app_settings (key, value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![LAN_PAIRING_CODE_KEY, code, now],
        )?;
        Ok(())
    })
}

/// Six-digit numeric pairing code derived from a random v4 UUID.
fn generate_pairing_code() -> String {
    let uuid = uuid::Uuid::new_v4();
    let bytes = uuid.as_bytes();
    let value = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) % 1_000_000;
    format!("{value:06}")
}

fn constant_time_eq(left: &str, right: &str) -> bool {
    let left = left.as_bytes();
    let right = right.as_bytes();
    if left.len() != right.len() {
        return false;
    }
    left.iter()
        .zip(right.iter())
        .fold(0u8, |acc, (a, b)| acc | (a ^ b))
        == 0
}

/// Accepts the pairing code either as `X-NoteForge-Pairing: <code>` or as the
/// password part of HTTP Basic auth (what the Android native bridge sends via
/// the "密码 / 配对码" field in the sync settings).
fn pairing_ok(pairing_header: Option<&str>, authorization: Option<&str>, expected: &str) -> bool {
    if let Some(value) = pairing_header {
        if constant_time_eq(value.trim(), expected) {
            return true;
        }
    }
    if let Some(auth) = authorization {
        let auth = auth.trim();
        let encoded = auth
            .strip_prefix("Basic ")
            .or_else(|| auth.strip_prefix("basic "));
        if let Some(encoded) = encoded {
            if let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(encoded.trim()) {
                if let Ok(text) = String::from_utf8(decoded) {
                    if let Some((_, password)) = text.split_once(':') {
                        if constant_time_eq(password, expected) {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

fn handle_connection(
    mut stream: TcpStream,
    db: &Database,
    data_dir: &Path,
    on_import: &(dyn Fn(SyncMergeReport) + Send + Sync),
    pairing_code: &str,
    guard: &PairingGuard,
) -> io::Result<()> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(300)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(300)));
    let reader_stream = stream.try_clone()?;
    let mut reader = BufReader::new(reader_stream);

    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(());
    }
    let mut pieces = request_line.trim().split_whitespace();
    let method = pieces.next().unwrap_or("").to_ascii_uppercase();
    let target = pieces.next().unwrap_or("/");

    let mut content_length: u64 = 0;
    let mut chunked = false;
    let mut pairing_header: Option<String> = None;
    let mut authorization: Option<String> = None;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            let name = name.trim().to_ascii_lowercase();
            let value = value.trim();
            if name == "content-length" {
                content_length = value.parse::<u64>().unwrap_or(0);
            } else if name == "transfer-encoding" && value.to_ascii_lowercase().contains("chunked") {
                chunked = true;
            } else if name == "x-noteforge-pairing" {
                pairing_header = Some(value.to_string());
            } else if name == "authorization" {
                authorization = Some(value.to_string());
            }
        }
    }

    let raw_path = target.split(['?', '#']).next().unwrap_or("/");
    let path = percent_decode(raw_path);
    let library_dir = data_dir.join("library");
    let clips_dir = data_dir.join("clips");
    let ink_dir = data_dir.join("noteforge_ink");
    let peer_ip = stream
        .peer_addr()
        .map(|addr| addr.ip())
        .unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));

    if method == "OPTIONS" {
        return respond(
            &mut stream,
            200,
            "OK",
            "text/plain; charset=utf-8",
            b"",
            &[
                ("Allow", "OPTIONS, HEAD, GET, PUT, MKCOL, PROPFIND, DELETE"),
                ("X-NoteForge-Pairing", "required"),
            ],
        );
    }

    // Everything under /noteforge/* exposes or mutates user data (MKCOL is a
    // WebDAV client bootstrap step, but it still creates directories on disk),
    // so it requires the pairing code. /health stays open for discovery/status.
    if path.starts_with("/noteforge/") {
        if let Some(remaining) = guard.lock_remaining(peer_ip) {
            let seconds = remaining.as_secs().max(1).to_string();
            let body = serde_json::json!({
                "ok": false,
                "error": "pairing_locked",
                "retryAfter": seconds,
                "message": "配对码错误次数过多，请稍后再试，或在电脑端点「停止服务」后重新开启以生成新配对码。",
            })
            .to_string();
            return respond(
                &mut stream,
                429,
                "Too Many Requests",
                "application/json; charset=utf-8",
                body.as_bytes(),
                &[("Retry-After", seconds.as_str())],
            );
        }

        if !pairing_ok(pairing_header.as_deref(), authorization.as_deref(), pairing_code) {
            let locked = guard.record_failure(peer_ip);
            // Small fixed delay to slow down code guessing over the LAN.
            thread::sleep(Duration::from_millis(350));
            let body = serde_json::json!({
                "ok": false,
                "error": if locked > Duration::ZERO { "pairing_locked" } else { "pairing_required" },
                "message": if locked > Duration::ZERO {
                    "配对码错误次数过多，已锁定 60 秒。请核对电脑端显示的 6 位配对码。"
                } else {
                    "需要在 NoteForge 电脑端查看 6 位配对码，并填到同步设置的配对码 / 密码栏。"
                },
            })
            .to_string();
            let status = if locked > Duration::ZERO { 429 } else { 401 };
            let reason = if locked > Duration::ZERO { "Too Many Requests" } else { "Unauthorized" };
            // The response that flips a client into "locked" must already carry Retry-After,
            // otherwise the first 429 tells the client nothing about how long to wait.
            let retry_after = locked.as_secs().max(1).to_string();
            let mut headers: Vec<(&str, &str)> =
                vec![("WWW-Authenticate", "Basic realm=\"NoteForge LAN\", charset=\"UTF-8\"")];
            if locked > Duration::ZERO {
                headers.push(("Retry-After", retry_after.as_str()));
            }
            return respond(
                &mut stream,
                status,
                reason,
                "application/json; charset=utf-8",
                body.as_bytes(),
                &headers,
            );
        }
        guard.record_success(peer_ip);
    }

    if method == "MKCOL" {
        return respond(&mut stream, 201, "Created", "text/plain", b"", &[]);
    }

    if path == "/health" && method == "GET" {
        let body = serde_json::json!({
            "ok": true,
            "name": "NoteForge",
            "version": env!("CARGO_PKG_VERSION"),
            "pairingRequired": true,
        })
        .to_string();
        return respond(
            &mut stream,
            200,
            "OK",
            "application/json; charset=utf-8",
            body.as_bytes(),
            &[],
        );
    }

    if path == "/noteforge/sync-bundle.json" || path == "/noteforge/sync-bundle.json/" {
        return match method.as_str() {
            "GET" => {
                let bundle = match db.with_conn(|conn| sync::export_sync_bundle(conn, None)) {
                    Ok(bundle) => bundle,
                    Err(err) => {
                        return respond_text(&mut stream, 500, "Internal Server Error", &err.to_string());
                    }
                };
                let body = match serde_json::to_vec(&bundle) {
                    Ok(body) => body,
                    Err(err) => {
                        return respond_text(&mut stream, 500, "Internal Server Error", &err.to_string());
                    }
                };
                respond(
                    &mut stream,
                    200,
                    "OK",
                    "application/json; charset=utf-8",
                    &body,
                    &[],
                )
            }
            "PUT" => {
                let body = match read_body(&mut reader, content_length, chunked) {
                    Ok(body) => body,
                    Err(err) => {
                        return respond_text(&mut stream, 400, "Bad Request", &format!("读取同步包失败：{err}"));
                    }
                };
                let bundle: SyncBundle = match serde_json::from_slice(&body) {
                    Ok(bundle) => bundle,
                    Err(err) => {
                        return respond_text(&mut stream, 400, "Bad Request", &format!("同步包格式不正确：{err}"));
                    }
                };
                let result = db.with_conn(|conn| {
                    let report = sync::import_sync_bundle_with_library(conn, &bundle, Some(&library_dir))?;
                    let db_changed = report.changed_rows > 0;
                    // A full-bundle push means the peer now holds every local change, so
                    // the pending counter and the "last sync" timestamp have to advance with
                    // it. Without this the sync center keeps claiming "N pending / never
                    // synced" right after a successful LAN sync, because the Android client
                    // never reports a change-log cursor.
                    let latest_seq: i64 = conn.query_row(
                        "SELECT COALESCE(MAX(seq), 0) FROM sync_changes",
                        [],
                        |r| r.get(0),
                    )?;
                    let _ = sync_v2::mark_feed_uploaded(conn, latest_seq);
                    Ok((report, db_changed))
                });
                match result {
                    Ok((report, db_changed)) => {
                        if db_changed {
                            on_import(report.clone());
                        }
                        let body = serde_json::json!({ "ok": true, "report": report }).to_string();
                        respond(
                            &mut stream,
                            200,
                            "OK",
                            "application/json; charset=utf-8",
                            body.as_bytes(),
                            &[],
                        )
                    }
                    Err(err) => respond_text(&mut stream, 500, "Internal Server Error", &err.to_string()),
                }
            }
            _ => respond_text(&mut stream, 405, "Method Not Allowed", "method not allowed"),
        };
    }

    if let Some(rest) = path.strip_prefix("/noteforge/library/") {
        let Some(name) = safe_segment(rest) else {
            return respond_text(&mut stream, 400, "Bad Request", "invalid file name");
        };
        let target_file = library_dir.join(&name);
        return match method.as_str() {
            "HEAD" => serve_file(&mut stream, &target_file, true),
            "GET" => serve_file(&mut stream, &target_file, false),
            "PUT" => {
                if let Some(parent) = target_file.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                match write_body_to_file(&mut reader, &target_file, content_length, chunked) {
                    Ok(written) => {
                        let body = serde_json::json!({ "ok": true, "bytes": written }).to_string();
                        respond(
                            &mut stream,
                            201,
                            "Created",
                            "application/json; charset=utf-8",
                            body.as_bytes(),
                            &[],
                        )
                    }
                    Err(err) => respond_text(&mut stream, 500, "Internal Server Error", &err.to_string()),
                }
            }
            _ => respond_text(&mut stream, 405, "Method Not Allowed", "method not allowed"),
        };
    }

    // Both harness task screenshots (`<sha>.png`) and reader screenshot clips
    // (`clip-*.png`, referenced from notes via `noteforge-clip://<name>`) live
    // in `<data_dir>/clips`. `/noteforge/clips/<name>` is the explicit route for
    // reader clips; `/noteforge/harness-captures/<name>` stays supported for
    // older tablet builds.
    let clip_route = path
        .strip_prefix("/noteforge/clips/")
        .or_else(|| path.strip_prefix("/noteforge/harness-captures/"));
    if let Some(rest) = clip_route {
        let Some(name) = safe_segment(rest) else {
            return respond_text(&mut stream, 400, "Bad Request", "invalid file name");
        };
        if !name.to_ascii_lowercase().ends_with(".png") {
            return respond_text(&mut stream, 400, "Bad Request", "only .png captures allowed");
        }
        let target_file = clips_dir.join(&name);
        return match method.as_str() {
            "HEAD" => serve_file(&mut stream, &target_file, true),
            "GET" => serve_file(&mut stream, &target_file, false),
            "PUT" => {
                if let Some(parent) = target_file.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                match write_body_to_file(&mut reader, &target_file, content_length, chunked) {
                    Ok(written) => {
                        let body = serde_json::json!({ "ok": true, "bytes": written }).to_string();
                        respond(
                            &mut stream,
                            201,
                            "Created",
                            "application/json; charset=utf-8",
                            body.as_bytes(),
                            &[],
                        )
                    }
                    Err(err) => respond_text(&mut stream, 500, "Internal Server Error", &err.to_string()),
                }
            }
            _ => respond_text(&mut stream, 405, "Method Not Allowed", "method not allowed"),
        };
    }

    if path == "/noteforge/ink/_index.json" && method == "GET" {
        let _ = fs::create_dir_all(&ink_dir);
        let mut files = Vec::new();
        if let Ok(entries) = fs::read_dir(&ink_dir) {
            for entry in entries.flatten() {
                let file_name = entry.file_name().to_string_lossy().to_string();
                if file_name == "_index.json" || !file_name.ends_with(".json") {
                    continue;
                }
                let Ok(meta) = entry.metadata() else { continue };
                if !meta.is_file() {
                    continue;
                }
                let mtime_ms = meta
                    .modified()
                    .ok()
                    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                    .map(|duration| duration.as_millis() as i64)
                    .unwrap_or(0);
                files.push(serde_json::json!({
                    "name": file_name,
                    "size": meta.len(),
                    "mtimeMs": mtime_ms,
                }));
            }
        }
        files.sort_by(|a, b| {
            a.get("name")
                .and_then(|v| v.as_str())
                .cmp(&b.get("name").and_then(|v| v.as_str()))
        });
        let body = serde_json::json!({ "files": files }).to_string();
        return respond(
            &mut stream,
            200,
            "OK",
            "application/json; charset=utf-8",
            body.as_bytes(),
            &[],
        );
    }

    if let Some(rest) = path.strip_prefix("/noteforge/ink/") {
        let Some(name) = safe_segment(rest) else {
            return respond_text(&mut stream, 400, "Bad Request", "invalid file name");
        };
        if name == "_index.json" {
            return respond_text(&mut stream, 400, "Bad Request", "reserved file name");
        }
        let target_file = ink_dir.join(&name);
        return match method.as_str() {
            "HEAD" => serve_file(&mut stream, &target_file, true),
            "GET" => serve_file(&mut stream, &target_file, false),
            "PUT" => {
                if let Some(parent) = target_file.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                match write_body_to_file(&mut reader, &target_file, content_length, chunked) {
                    Ok(written) => {
                        let body = serde_json::json!({ "ok": true, "bytes": written }).to_string();
                        respond(
                            &mut stream,
                            201,
                            "Created",
                            "application/json; charset=utf-8",
                            body.as_bytes(),
                            &[],
                        )
                    }
                    Err(err) => respond_text(&mut stream, 500, "Internal Server Error", &err.to_string()),
                }
            }
            _ => respond_text(&mut stream, 405, "Method Not Allowed", "method not allowed"),
        };
    }

    if method == "DELETE" {
        return respond(&mut stream, 204, "No Content", "text/plain", b"", &[]);
    }

    respond_text(&mut stream, 404, "Not Found", "not found")
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            let high = (bytes[index + 1] as char).to_digit(16);
            let low = (bytes[index + 2] as char).to_digit(16);
            if let (Some(high), Some(low)) = (high, low) {
                out.push(((high << 4) | low) as u8);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn safe_segment(raw: &str) -> Option<String> {
    if raw.is_empty()
        || raw.contains('/')
        || raw.contains('\\')
        || raw.contains("..")
        || raw.starts_with('.')
        || raw.chars().any(|ch| ch.is_control())
    {
        return None;
    }
    Some(raw.to_string())
}

fn read_chunked(reader: &mut BufReader<TcpStream>) -> io::Result<Vec<u8>> {
    let mut body = Vec::new();
    loop {
        let mut size_line = String::new();
        if reader.read_line(&mut size_line)? == 0 {
            break;
        }
        let hex = size_line.trim().split(';').next().unwrap_or("").trim();
        let size = usize::from_str_radix(hex, 16)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid chunk size"))?;
        if size == 0 {
            loop {
                let mut trailer = String::new();
                if reader.read_line(&mut trailer)? == 0 || trailer.trim().is_empty() {
                    break;
                }
            }
            break;
        }
        let mut chunk = vec![0u8; size];
        reader.read_exact(&mut chunk)?;
        body.extend_from_slice(&chunk);
        let mut crlf = [0u8; 2];
        let _ = reader.read_exact(&mut crlf);
    }
    Ok(body)
}

fn read_body(reader: &mut BufReader<TcpStream>, content_length: u64, chunked: bool) -> io::Result<Vec<u8>> {
    if chunked {
        return read_chunked(reader);
    }
    const MAX_JSON_BODY: u64 = 128 * 1024 * 1024;
    if content_length > MAX_JSON_BODY {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "request body too large"));
    }
    let mut body = vec![0u8; content_length as usize];
    if content_length > 0 {
        reader.read_exact(&mut body)?;
    }
    Ok(body)
}

fn write_body_to_file(
    reader: &mut BufReader<TcpStream>,
    path: &Path,
    content_length: u64,
    chunked: bool,
) -> io::Result<u64> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static TEMP_ID: AtomicU64 = AtomicU64::new(0);
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let file_name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_else(|| "upload".into());
    let temp = parent.join(format!(
        ".{}.part-{}",
        file_name,
        TEMP_ID.fetch_add(1, Ordering::Relaxed)
    ));
    let write_result = (|| -> io::Result<u64> {
        let mut file = File::create(&temp)?;
        let copied = if chunked {
            let body = read_chunked(reader)?;
            file.write_all(&body)?;
            body.len() as u64
        } else {
            let mut limited = reader.take(content_length);
            let copied = io::copy(&mut limited, &mut file)?;
            if copied != content_length {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    format!("文件未接收完整：期望 {content_length} 字节，实际 {copied} 字节"),
                ));
            }
            copied
        };
        file.flush()?;
        file.sync_all()?;
        drop(file);
        if path.exists() {
            let _ = fs::remove_file(path);
        }
        fs::rename(&temp, path)?;
        Ok(copied)
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    write_result
}

fn serve_file(stream: &mut TcpStream, path: &Path, head_only: bool) -> io::Result<()> {
    let metadata = match fs::metadata(path) {
        Ok(metadata) if metadata.is_file() => metadata,
        _ => return respond(stream, 404, "Not Found", "text/plain", b"", &[]),
    };
    let length = metadata.len();
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Length: {length}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n"
    )?;
    if !head_only {
        let mut file = File::open(path)?;
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 {
                break;
            }
            stream.write_all(&buffer[..read])?;
        }
    }
    stream.flush()
}

fn respond(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    body: &[u8],
    extra_headers: &[(&str, &str)],
) -> io::Result<()> {
    write!(
        stream,
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n",
        body.len()
    )?;
    for (name, value) in extra_headers {
        write!(stream, "{name}: {value}\r\n")?;
    }
    stream.write_all(b"\r\n")?;
    if !body.is_empty() {
        stream.write_all(body)?;
    }
    stream.flush()
}

fn respond_text(stream: &mut TcpStream, status: u16, reason: &str, text: &str) -> io::Result<()> {
    respond(
        stream,
        status,
        reason,
        "text/plain; charset=utf-8",
        text.as_bytes(),
        &[],
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_responder_answers_probe_without_leaking_pairing_code() {
        // 取一个空闲 UDP 端口给应答器用
        let probe_socket = UdpSocket::bind("127.0.0.1:0").unwrap();
        let port = probe_socket.local_addr().unwrap().port();
        drop(probe_socket);
        let stop = Arc::new(AtomicBool::new(false));
        spawn_discovery_responder(port, Arc::clone(&stop));
        thread::sleep(Duration::from_millis(150));

        let client = UdpSocket::bind("127.0.0.1:0").unwrap();
        client.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        // 非探测口令不应得到回应
        client.send_to(b"hello", ("127.0.0.1", port)).unwrap();
        let mut buf = [0u8; 1024];
        assert!(client.recv_from(&mut buf).is_err(), "random datagram must be ignored");

        client.send_to(DISCOVERY_PROBE, ("127.0.0.1", port)).unwrap();
        let (len, _) = client.recv_from(&mut buf).expect("discovery reply");
        let text = String::from_utf8_lossy(&buf[..len]).to_string();
        let value: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(value["app"], "NoteForge");
        assert_eq!(value["port"], port);
        assert_eq!(value["pairingRequired"], true);
        assert!(!text.contains("pairingCode") && !text.contains("pairing_code"));

        stop.store(true, Ordering::SeqCst);
    }

    #[test]
    fn pairing_code_persists_across_restarts_and_recovers_from_corruption() {
        let root = std::env::temp_dir().join(format!("nf-lan-code-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let db_path = root.join("noteforge.db");
        let first = {
            let db = Database::open(&db_path).unwrap();
            load_or_create_pairing_code(&db)
        };
        assert!(is_valid_pairing_code(&first));
        let second = {
            let db = Database::open(&db_path).unwrap();
            load_or_create_pairing_code(&db)
        };
        assert_eq!(first, second, "电脑端重启后必须沿用同一个 6 位配对码");
        store_pairing_code(&Database::open(&db_path).unwrap(), "invalid").unwrap();
        let third = {
            let db = Database::open(&db_path).unwrap();
            load_or_create_pairing_code(&db)
        };
        assert!(is_valid_pairing_code(&third), "损坏的配对码应重新生成");
        assert_ne!(third, "invalid");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn pairing_code_accepts_header_and_basic_password_only() {
        // base64("user:482913") / base64("user:wrong")
        assert!(pairing_ok(Some("482913"), None, "482913"));
        assert!(pairing_ok(None, Some("Basic dXNlcjo0ODI5MTM="), "482913"));
        assert!(!pairing_ok(None, Some("Basic dXNlcjp3cm9uZw=="), "482913"));
        assert!(!pairing_ok(Some("000000"), None, "482913"));
        assert!(!pairing_ok(None, None, "482913"));
        let code = generate_pairing_code();
        assert_eq!(code.len(), 6);
        assert!(code.chars().all(|c| c.is_ascii_digit()));
    }

    #[test]
    fn pairing_guard_locks_client_after_five_wrong_codes() {
        let guard = PairingGuard::new();
        let ip: IpAddr = "192.168.1.50".parse().unwrap();
        assert!(guard.lock_remaining(ip).is_none());
        for _ in 0..4 {
            assert_eq!(guard.record_failure(ip), Duration::ZERO);
        }
        // Four misses stay below the threshold; the fifth trips the lock.
        assert!(guard.lock_remaining(ip).is_none());
        assert_eq!(guard.record_failure(ip), PAIRING_LOCK);
        assert!(guard.lock_remaining(ip).is_some());
        // Other clients on the same Wi-Fi are not punished for this one.
        let other: IpAddr = "192.168.1.51".parse().unwrap();
        assert!(guard.lock_remaining(other).is_none());
        assert_eq!(guard.record_failure(other), Duration::ZERO);
        // A successful pairing (only possible once the lock expired) resets it.
        guard.record_success(ip);
        assert!(guard.lock_remaining(ip).is_none());
    }

    #[test]
    fn pairing_guard_resets_counter_on_success() {
        let guard = PairingGuard::new();
        let ip: IpAddr = "10.0.0.7".parse().unwrap();
        for _ in 0..4 {
            guard.record_failure(ip);
        }
        guard.record_success(ip);
        for _ in 0..4 {
            assert_eq!(guard.record_failure(ip), Duration::ZERO);
        }
        assert!(guard.lock_remaining(ip).is_none());
    }

    #[test]
    fn decodes_utf8_library_names_and_rejects_traversal() {
        assert_eq!(
            percent_decode("/noteforge/library/a%20b%E7%94%B5%E8%B7%AF.pdf"),
            "/noteforge/library/a b电路.pdf"
        );
        assert!(safe_segment("abc_电路.pdf").is_some());
        assert!(safe_segment("").is_none());
        assert!(safe_segment("../secret").is_none());
        assert!(safe_segment("a/b.pdf").is_none());
        assert!(safe_segment("a\\b.pdf").is_none());
        assert!(safe_segment(".hidden").is_none());
    }
}