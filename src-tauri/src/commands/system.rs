use tauri::State;

use crate::db::selftest;
use crate::db::sync_kv;
use crate::db::system;
use crate::error::{AppError, AppResult};
use crate::models::{
    BackupEntry, BackupResult, BackupVerifyReport, ExportResult, PruneReport, RestoreResult,
    SelfTestReport, SystemInfo,
};
use crate::updater::{self, AppUpdateInfo};
use crate::AppState;

#[tauri::command]
pub fn get_system_info(state: State<'_, AppState>) -> AppResult<SystemInfo> {
    system::collect_system_info(&state.db)
}

/// 渲染引擎版本（只有 Linux/WebKitGTK 有值，其余平台为 None）。
///
/// 前端用它判断 `backdrop-filter` 到底能不能糊：WebKitGTK 2.52 起在 Tauri
/// 窗口里真的会合成毛玻璃，2.50 及更早只回报支持但不绘制（表现为「弹层像
/// 一层平涂」）。UA 里没有这个版本号，所以只能问 Rust。
#[tauri::command]
pub fn webview_engine_version() -> Option<String> {
    platform::webkit_version()
}

#[cfg(all(target_os = "linux", not(any(target_os = "android", target_os = "ios"))))]
mod platform {
    // webkit2gtk 4.1 已经通过 wry 链接进来，这里只借用它的版本号接口。
    #[link(name = "webkit2gtk-4.1")]
    extern "C" {
        fn webkit_get_major_version() -> u32;
        fn webkit_get_minor_version() -> u32;
        fn webkit_get_micro_version() -> u32;
    }

    pub fn webkit_version() -> Option<String> {
        let (major, minor, micro) = unsafe {
            (
                webkit_get_major_version(),
                webkit_get_minor_version(),
                webkit_get_micro_version(),
            )
        };
        if major == 0 {
            return None;
        }
        Some(format!("{major}.{minor}.{micro}"))
    }
}

#[cfg(not(all(target_os = "linux", not(any(target_os = "android", target_os = "ios")))))]
mod platform {
    pub fn webkit_version() -> Option<String> {
        None
    }
}

#[tauri::command]
pub async fn run_db_self_test(state: State<'_, AppState>) -> AppResult<SelfTestReport> {
    // Run on Tauri's blocking pool so the self-test stays responsive even when
    // a high-latency WebDAV sync is in progress.
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.with_conn(selftest::run))
        .await
        .map_err(|err| AppError::Validation(format!("自检任务中断：{err}")))?
}

#[tauri::command]
pub async fn backup_database(state: State<'_, AppState>) -> AppResult<BackupResult> {
    system::backup_database(&state.db)
}

#[tauri::command]
pub fn list_backups(state: State<'_, AppState>) -> AppResult<Vec<BackupEntry>> {
    system::list_backups(&state.db)
}

#[tauri::command]
pub async fn restore_backup(state: State<'_, AppState>, file_name: String) -> AppResult<RestoreResult> {
    system::restore_backup(&state.db, &file_name)
}

#[tauri::command]
pub fn verify_backup(
    state: State<'_, AppState>,
    file_name: String,
) -> AppResult<BackupVerifyReport> {
    system::verify_backup(&state.db, &file_name)
}

#[tauri::command]
pub async fn prune_backups(
    state: State<'_, AppState>,
    keep_n: u32,
    dry_run: bool,
) -> AppResult<PruneReport> {
    system::prune_backups(&state.db, keep_n, dry_run)
}

#[tauri::command]
pub async fn export_workspace_markdown(
    state: State<'_, AppState>,
    course_id: Option<String>,
) -> AppResult<ExportResult> {
    state
        .db
        .with_conn(|conn| system::export_workspace_markdown(conn, course_id.as_deref()))
}

#[tauri::command]
pub async fn export_exam_sprint_pack(
    state: State<'_, AppState>,
    course_id: Option<String>,
) -> AppResult<ExportResult> {
    state
        .db
        .with_conn(|conn| system::export_exam_sprint_pack(conn, course_id.as_deref()))
}

/// 应用内检查更新（v1.1.5）：设置 → 诊断 → 「检查更新」手动点击时调用，
/// 启动后也会由前端延迟 2 秒静默调用一次（仅 `policy=notice` 的版本会弹一次提醒）。
/// 在后端请求 GitHub Releases API（带 User-Agent 与超时），避免前端 CORS / 限流报错；
/// 网络不可用、限流或无正式版本时返回中文错误，由调用方决定就地提示或静默忽略，绝不阻塞启动。
#[tauri::command]
pub async fn check_app_update() -> AppResult<AppUpdateInfo> {
    tauri::async_runtime::spawn_blocking(|| {
        updater::check_for_update_blocking(
            updater::current_app_version(),
            updater::current_platform(),
        )
    })
    .await
    .map_err(|err| AppError::Validation(format!("检查更新任务中断：{err}")))?
}

/// 用系统默认浏览器打开 Release 页或安装包下载链接（仅允许 http / https）。
#[tauri::command]
pub fn open_external_url(url: String) -> AppResult<()> {
    updater::open_external_url(&url)
}

/// v1.3 Batch 3 学习 Web：桌面端打开独立 WebView 窗口（保留 WebView2 持久化 Cookie，
/// 不受 iframe 的 X-Frame-Options / CSP 白屏限制）；Android 由原生 StudyWebActivity 接管。
///
/// 必须使用 `async fn`：在 Windows 上，同步 `#[tauri::command]` 运行在主 STA 线程，
/// 直接调用 `WebviewWindowBuilder::build()` 会与 WebView2 消息泵死锁导致窗口卡死。
#[tauri::command]
pub async fn open_study_web_window(
    app: tauri::AppHandle,
    url: String,
    title: String,
) -> AppResult<()> {
    let safe = updater::validate_external_url(&url)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, safe, title);
        Ok(())
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri::{webview::NewWindowResponse, Manager, WebviewUrl, WebviewWindowBuilder};
        let parsed: tauri::Url = safe
            .parse()
            .map_err(|err| AppError::Validation(format!("链接格式无效：{err}")))?;
        let window_title = if title.trim().is_empty() {
            "学习 Web · NoteForge".to_string()
        } else {
            title.trim().to_string()
        };
        if let Some(window) = app.get_webview_window("study-web") {
            let _ = window.set_title(&window_title);
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            window
                .navigate(parsed)
                .map_err(|err| AppError::Validation(format!("导航学习网页失败：{err}")))?;
            return Ok(());
        }
        let mut builder = WebviewWindowBuilder::new(&app, "study-web", WebviewUrl::External(parsed))
            .title(window_title)
            .inner_size(1200.0, 800.0)
            .min_inner_size(720.0, 520.0)
            .on_new_window(|new_url, _features| {
                // 允许云盘（夸克/百度/阿里）与网课的 target="_blank" / OAuth 弹窗正常打开
                if matches!(new_url.scheme(), "http" | "https" | "about" | "blob") {
                    NewWindowResponse::Allow
                } else {
                    NewWindowResponse::Deny
                }
            });
        // 独立 WebView2 数据目录：隔离浏览器进程与配置锁，防止重型网盘/视频页卡住主窗口
        if let Ok(base) = app.path().app_data_dir() {
            let profile_dir = base.join("study_web_profile");
            if std::fs::create_dir_all(&profile_dir).is_ok() {
                builder = builder.data_directory(profile_dir);
            }
        }
        builder
            .build()
            .map_err(|err| AppError::Validation(format!("创建学习浏览器窗口失败：{err}")))?;
        Ok(())
    }
}

/// 打开内置课表登录浏览器窗口（桌面端独立 WebView2 窗口，保留 Cookie 与统一认证弹窗），
/// 用户登录后可直接由 `extract_timetable_from_web_window` 一键读取课表 DOM，无需按 F12。
#[tauri::command]
pub async fn open_timetable_web_window(
    app: tauri::AppHandle,
    url: String,
) -> AppResult<()> {
    let safe = updater::validate_external_url(&url)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, safe);
        Err(AppError::Validation(
            "移动端暂不支持从内置浏览器窗口直接读取课表，请改用截图识图或复制文字导入".into(),
        ))
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use tauri::{webview::NewWindowResponse, Manager, WebviewUrl, WebviewWindowBuilder};
        let parsed: tauri::Url = safe
            .parse()
            .map_err(|err| AppError::Validation(format!("链接格式无效：{err}")))?;
        let window_title = "教务课表登录 · NoteForge（登录打开课表后回到主窗口点「读取当前页课表」）";
        if let Some(window) = app.get_webview_window("timetable-web") {
            let _ = window.set_title(window_title);
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            window
                .navigate(parsed)
                .map_err(|err| AppError::Validation(format!("导航课表网页失败：{err}")))?;
            return Ok(());
        }
        let mut builder = WebviewWindowBuilder::new(&app, "timetable-web", WebviewUrl::External(parsed))
            .title(window_title)
            .inner_size(1200.0, 800.0)
            .min_inner_size(720.0, 520.0)
            .on_new_window(|new_url, _features| {
                if matches!(new_url.scheme(), "http" | "https" | "about" | "blob") {
                    NewWindowResponse::Allow
                } else {
                    NewWindowResponse::Deny
                }
            });
        if let Ok(base) = app.path().app_data_dir() {
            let profile_dir = base.join("study_web_profile");
            if std::fs::create_dir_all(&profile_dir).is_ok() {
                builder = builder.data_directory(profile_dir);
            }
        }
        builder
            .build()
            .map_err(|err| AppError::Validation(format!("创建课表浏览器窗口失败：{err}")))?;
        Ok(())
    }
}

/// 直接从已打开的内置课表浏览器窗口（`timetable-web`）提取当前页（含同源 iframe）中的课表表格或可见文本。
#[tauri::command]
pub async fn extract_timetable_from_web_window(app: tauri::AppHandle) -> AppResult<String> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
        Err(AppError::Validation(
            "移动端暂不支持从内置浏览器直接读取课表，请使用截图识图或复制文字导入".into(),
        ))
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::sync::mpsc;
        use std::time::{Duration, Instant};
        use tauri::Manager;

        let window = app.get_webview_window("timetable-web").ok_or_else(|| {
            AppError::Validation(
                "尚未打开教务浏览器窗口：请先点击「打开网页登录」，登录并进入课表页面后再点读取".into(),
            )
        })?;

        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|err| AppError::Validation(format!("启动本地回传端口失败：{err}")))?;
        let port = listener
            .local_addr()
            .map_err(|err| AppError::Validation(format!("读取本地端口失败：{err}")))?
            .port();
        listener
            .set_nonblocking(true)
            .map_err(|err| AppError::Validation(format!("配置本地端口失败：{err}")))?;

        let token = uuid::Uuid::new_v4().simple().to_string();
        let expected_path = format!("/collect/{token}");
        let (tx, rx) = mpsc::channel::<Result<String, String>>();

        std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(10);
            while Instant::now() < deadline {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                        let mut buf = Vec::with_capacity(8192);
                        let mut tmp = [0u8; 4096];
                        let mut header_end: Option<usize> = None;
                        let mut content_len: usize = 0;

                        while buf.len() < 4 * 1024 * 1024 {
                            match stream.read(&mut tmp) {
                                Ok(0) => break,
                                Ok(n) => {
                                    buf.extend_from_slice(&tmp[..n]);
                                    if header_end.is_none() {
                                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                                            header_end = Some(pos + 4);
                                            let header_str = String::from_utf8_lossy(&buf[..pos]);
                                            for line in header_str.lines() {
                                                if let Some((k, v)) = line.split_once(':') {
                                                    if k.trim().eq_ignore_ascii_case("content-length") {
                                                        content_len = v.trim().parse::<usize>().unwrap_or(0);
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    if let Some(he) = header_end {
                                        if buf.len() >= he + content_len {
                                            break;
                                        }
                                    }
                                }
                                Err(_) => break,
                            }
                        }

                        let Some(he) = header_end else {
                            continue;
                        };
                        let header_str = String::from_utf8_lossy(&buf[..he]);
                        let first_line = header_str.lines().next().unwrap_or("");
                        let cors = "Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Private-Network: true\r\nConnection: close\r\n\r\n";

                        if first_line.starts_with("OPTIONS ") {
                            let _ = stream.write_all(format!("HTTP/1.1 204 No Content\r\n{cors}").as_bytes());
                            let _ = stream.flush();
                            continue;
                        }

                        let req_path = first_line.split_whitespace().nth(1).unwrap_or("");
                        if first_line.starts_with("POST ") && req_path == expected_path {
                            let body_end = (he + content_len).min(buf.len());
                            let body = String::from_utf8_lossy(&buf[he..body_end]).to_string();
                            let _ = stream.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n{cors}OK").as_bytes());
                            let _ = stream.flush();
                            let _ = tx.send(Ok(body));
                            return;
                        }

                        let _ = stream.write_all(format!("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n{cors}").as_bytes());
                        let _ = stream.flush();
                    }
                    Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(15));
                    }
                    Err(err) => {
                        let _ = tx.send(Err(format!("监听回传失败：{err}")));
                        return;
                    }
                }
            }
            let _ = tx.send(Err(
                "读取网页超时（可能是教务系统启用了严格安全策略拦截本地回传，或页面尚未加载完）：请确认课表已显示，或直接截屏 Ctrl+V 识图导入".into(),
            ));
        });

        let endpoint = format!("http://127.0.0.1:{port}/collect/{token}");
        let script = format!(
            r#"(function(){{
  function collectDocs(win, depth, out){{
    if(!win || depth > 4) return;
    try{{
      if(win.document) out.push(win.document);
      var frames = win.frames;
      for(var i=0;i<frames.length;i++){{ collectDocs(frames[i], depth+1, out); }}
    }}catch(e){{}}
  }}
  function vis(el){{
    try{{
      var r = el.getBoundingClientRect();
      var cs = (el.ownerDocument && el.ownerDocument.defaultView ? el.ownerDocument.defaultView : window).getComputedStyle(el);
      return r.width > 1 && r.height > 1 && cs.display !== 'none' && cs.visibility !== 'hidden';
    }}catch(e){{ return true; }}
  }}
  function score(t){{
    if(!vis(t)) return -1;
    if(t.closest && t.closest('.ui-dialog,.ui-widget,[role="dialog"]')) return -1;
    var cls = typeof t.className === 'string' ? t.className : '';
    if(/ui_(border|dialog|title)/.test(cls)) return -1;
    var txt = (t.innerText || '').replace(/\s+/g, '');
    if(txt.length < 12) return -1;
    var s = 0;
    if(/星期[一二三四五六日天]|周[一二三四五六日天]/.test(txt)) s += 2;
    if(/第?[一二三四五六七八九十\d]+大?节/.test(txt)) s += 1;
    if(/周/.test(txt) && /(节|课|教室|老师|教师|地点)/.test(txt)) s += 1;
    if(/dgListWs|kbtable|kb|kcb|schedule|timetable|course/i.test(t.id || '')) s += 3;
    return s;
  }}
  var docs = [];
  collectDocs(window, 0, docs);
  var scored = [];
  for(var d=0; d<docs.length; d++){{
    var tables = [].slice.call(docs[d].querySelectorAll('table'));
    for(var i=0; i<tables.length; i++){{
      var sc = score(tables[i]);
      if(sc >= 2) scored.push([tables[i], sc]);
    }}
  }}
  scored.sort(function(a,b){{ return b[1]-a[1]; }});
  var picked = scored.slice(0, 3).map(function(p){{ return p[0].outerHTML; }});
  var payload = picked.length ? picked.join('\n') : docs.map(function(doc){{ return (doc.body && doc.body.innerText) || ''; }}).join('\n');
  fetch({endpoint_json}, {{ method: 'POST', mode: 'cors', headers: {{ 'Content-Type': 'text/plain;charset=utf-8' }}, body: payload }}).catch(function(){{}});
}})();"#,
            endpoint_json = serde_json::to_string(&endpoint).unwrap_or_else(|_| "\"\"".to_string()),
        );

        window
            .eval(&script)
            .map_err(|err| AppError::Validation(format!("向教务浏览器窗口注入提取脚本失败：{err}")))?;

        let result = tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(Duration::from_secs(11)).map_err(|_| {
                "读取网页超时：请确认教务浏览器窗口已完整加载课表页面后重试，或直接截图 Ctrl+V 识图".to_string()
            })?
        })
        .await
        .map_err(|err| AppError::Validation(format!("等待网页读取任务异常：{err}")))?;

        result.map_err(AppError::Validation)
    }
}

#[tauri::command]
pub fn get_timetable(state: State<'_, AppState>) -> AppResult<Option<String>> {
    state.db.with_conn(|conn| {
        if let Some(value) = sync_kv::get_value(conn, "timetable")? {
            return Ok(Some(value));
        }
        // 兼容旧库：读取 app_settings.timetable_v1 并顺带迁入 sync_kv 进入同步流。
        let legacy: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'timetable_v1'",
                [],
                |row| row.get(0),
            )
            .ok();
        if let Some(value) = legacy.as_deref().filter(|v| !v.trim().is_empty()) {
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let _ = sync_kv::upsert_row(
                conn,
                &crate::models::SyncKvRow {
                    id: "timetable".to_string(),
                    value: value.to_string(),
                    updated_at: now_ms,
                },
            );
            return Ok(Some(value.to_string()));
        }
        Ok(None)
    })
}

#[tauri::command]
pub fn save_timetable(state: State<'_, AppState>, payload_json: String) -> AppResult<()> {
    state.db.with_conn(|conn| {
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        sync_kv::upsert_row(
            conn,
            &crate::models::SyncKvRow {
                id: "timetable".to_string(),
                value: payload_json,
                updated_at: now_ms,
            },
        )?;
        Ok(())
    })
}

// ---------------------------------------------------------------------------
// 课表网页直连抓取（绕过 WebView 的 CORS 限制）
// ---------------------------------------------------------------------------

use std::io::Read;
use std::time::Duration;

/// 连接超时：10 秒。
const TIMETABLE_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// 读取 / 整体超时：15 秒。
const TIMETABLE_READ_TIMEOUT: Duration = Duration::from_secs(15);
/// 响应体大小上限：4 MB。
const TIMETABLE_MAX_BYTES: usize = 4 * 1024 * 1024;
/// 课表网页地址最大长度。
const TIMETABLE_MAX_URL_LEN: usize = 2048;
/// 常见桌面浏览器 UA，避免教务系统按 UA 拒绝访问。
const TIMETABLE_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 NoteForge/1.3";

/// 校验课表网页地址：只允许 http / https，拒绝空白、控制字符与超长链接。
pub fn validate_timetable_url(url: &str) -> AppResult<String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation(
            "请输入课表网页地址（http:// 或 https://）".to_string(),
        ));
    }
    if trimmed.len() > TIMETABLE_MAX_URL_LEN {
        return Err(AppError::Validation(
            "课表网页地址过长，请检查链接是否完整".to_string(),
        ));
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(AppError::Validation(
            "课表网页地址包含空白或控制字符，请检查链接".to_string(),
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(stripped) = lower.strip_prefix("https://") {
        stripped
    } else if let Some(stripped) = lower.strip_prefix("http://") {
        stripped
    } else {
        return Err(AppError::Validation(
            "仅支持 http:// 或 https:// 开头的课表网页地址".to_string(),
        ));
    };
    if rest.is_empty() || rest.starts_with('/') {
        return Err(AppError::Validation(
            "课表网页地址缺少域名，请检查链接".to_string(),
        ));
    }
    Ok(trimmed.to_string())
}

/// 当响应体不是合法 UTF-8（如 GBK / GB2312 教务系统页面）时，用该前缀标记「原始字节」。
/// 字节以 latin1（0x00-0xFF 一一对应 U+0000-U+00FF）无损编码，前端用 TextDecoder 按 GBK 解码。
pub const RAW_BYTES_MARKER: &str = "__NOTEFORGE_RAW_BYTES__:";

/// 把响应字节转为文本：UTF-8 直接返回；否则返回「标记 + latin1 字节串」交由前端解码。
pub fn decode_timetable_body(bytes: &[u8]) -> String {
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_string(),
        Err(_) => {
            let mut out = String::with_capacity(RAW_BYTES_MARKER.len() + bytes.len());
            out.push_str(RAW_BYTES_MARKER);
            for byte in bytes {
                out.push(*byte as char);
            }
            out
        }
    }
}

fn describe_timetable_fetch_error(err: &attohttpc::Error) -> String {
    let text = err.to_string();
    let lower = text.to_lowercase();
    if lower.contains("timed out") || lower.contains("timeout") {
        "课表网页请求超时（15 秒），请检查网络或稍后重试".to_string()
    } else if lower.contains("dns") {
        "课表网页域名无法解析，请检查链接是否正确".to_string()
    } else {
        format!("课表网页抓取失败：{text}")
    }
}

/// 同步抓取课表网页文本（HTML / ICS / JSON / CSV），限制 15s 超时与 4MB 响应体。
pub fn fetch_timetable_url_blocking(url: &str) -> AppResult<String> {
    let target = validate_timetable_url(url)?;
    let mut req = attohttpc::RequestBuilder::try_new(attohttpc::Method::GET, target.as_str())
        .map_err(|err| AppError::Validation(format!("课表网页地址无效：{err}")))?;
    req = req
        .try_header("User-Agent", TIMETABLE_USER_AGENT)
        .and_then(|r| {
            r.try_header(
                "Accept",
                "text/html,application/xhtml+xml,application/xml;q=0.9,text/calendar,application/json;q=0.8,*/*;q=0.7",
            )
        })
        .and_then(|r| r.try_header("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.6"))
        .map_err(|_| AppError::Validation("课表抓取失败：无法构造请求头".to_string()))?;
    let response = req
        .connect_timeout(TIMETABLE_CONNECT_TIMEOUT)
        .read_timeout(TIMETABLE_READ_TIMEOUT)
        .timeout(TIMETABLE_READ_TIMEOUT)
        .send()
        .map_err(|err| AppError::Validation(describe_timetable_fetch_error(&err)))?;

    let (status, _headers, reader) = response.split();
    let code = status.as_u16();
    if !(200..300).contains(&code) {
        return Err(AppError::Validation(format!(
            "课表网页返回异常状态（HTTP {code}），可能需要先在浏览器中登录教务系统"
        )));
    }

    let mut buf: Vec<u8> = Vec::new();
    let mut limited = reader.take((TIMETABLE_MAX_BYTES + 1) as u64);
    limited
        .read_to_end(&mut buf)
        .map_err(|err| AppError::Validation(format!("读取课表网页内容失败：{err}")))?;
    if buf.len() > TIMETABLE_MAX_BYTES {
        return Err(AppError::Validation(
            "课表网页内容超过 4 MB 上限，请改用 .ics 订阅链接或粘贴课表文本".to_string(),
        ));
    }
    Ok(decode_timetable_body(&buf))
}

/// 直连抓取课表网页文本，供「网页导入」使用（规避 WebView CORS）。
#[tauri::command]
pub async fn fetch_timetable_url(url: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || fetch_timetable_url_blocking(&url))
        .await
        .map_err(|err| AppError::Validation(format!("课表抓取任务中断：{err}")))?
}

// ---------------------------------------------------------------------------
// v1.5 英文精读：在线查词（绕过 WebView CORS，免费词典接口）
// ---------------------------------------------------------------------------

/// 查词请求连接超时。
const LOOKUP_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// 查词请求读取 / 整体超时：10 秒。
const LOOKUP_TIMEOUT: Duration = Duration::from_secs(10);
/// 词典 JSON 响应体上限：512 KB。
const LOOKUP_MAX_BYTES: usize = 512 * 1024;
/// 英文单词最大长度。
const LOOKUP_MAX_WORD_LEN: usize = 48;

/// 清理并校验待查询的英文单词：去首尾标点、转小写，仅允许英文字母与词内连字符 / 撇号。
pub fn normalize_lookup_word(raw: &str) -> AppResult<String> {
    let lower = raw.trim().to_lowercase().replace(['\u{2019}', '\u{2018}'], "'");
    let trimmed = lower.trim_matches(|c: char| !c.is_ascii_alphabetic() && c != '\'' && c != '-');
    if trimmed.is_empty() {
        return Err(AppError::Validation("请输入要查询的英文单词".to_string()));
    }
    if trimmed.len() > LOOKUP_MAX_WORD_LEN {
        return Err(AppError::Validation("单词过长，最多查询 48 个字符".to_string()));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphabetic() || c == '\'' || c == '-')
    {
        return Err(AppError::Validation(
            "仅支持查询英文单词（字母、连字符或撇号）".to_string(),
        ));
    }
    if !trimmed
        .chars()
        .next()
        .map(|c| c.is_ascii_alphabetic())
        .unwrap_or(false)
    {
        return Err(AppError::Validation("请输入有效的英文单词".to_string()));
    }
    Ok(trimmed.to_string())
}

fn percent_encode_path_segment(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

/// 免费词典接口地址（Free Dictionary API）。
pub fn lookup_word_url(word: &str) -> String {
    format!(
        "https://api.dictionaryapi.dev/api/v2/entries/en/{}",
        percent_encode_path_segment(word)
    )
}

fn describe_lookup_error(err: &attohttpc::Error) -> String {
    let text = err.to_string();
    let lower = text.to_lowercase();
    if lower.contains("timed out") || lower.contains("timeout") {
        "查词请求超时（10 秒），请检查网络或稍后重试".to_string()
    } else if lower.contains("dns") {
        "词典服务域名无法解析，请检查网络连接".to_string()
    } else {
        format!("在线查词失败：{text}")
    }
}

/// 同步请求免费词典并返回原始 JSON 文本（10s 超时、512KB 上限）。
pub fn lookup_word_blocking(word: &str) -> AppResult<String> {
    let clean = normalize_lookup_word(word)?;
    let url = lookup_word_url(&clean);
    let mut req = attohttpc::RequestBuilder::try_new(attohttpc::Method::GET, url.as_str())
        .map_err(|err| AppError::Validation(format!("词典请求地址无效：{err}")))?;
    req = req
        .try_header("User-Agent", TIMETABLE_USER_AGENT)
        .and_then(|r| r.try_header("Accept", "application/json"))
        .map_err(|_| AppError::Validation("在线查词失败：无法构造请求头".to_string()))?;
    let response = req
        .connect_timeout(LOOKUP_CONNECT_TIMEOUT)
        .read_timeout(LOOKUP_TIMEOUT)
        .timeout(LOOKUP_TIMEOUT)
        .send()
        .map_err(|err| AppError::Validation(describe_lookup_error(&err)))?;

    let (status, _headers, reader) = response.split();
    let code = status.as_u16();
    if code == 404 {
        return Err(AppError::Validation(format!("词典中未查到「{clean}」")));
    }
    if !(200..300).contains(&code) {
        return Err(AppError::Validation(format!(
            "在线词典返回异常状态（HTTP {code}）"
        )));
    }

    let mut buf: Vec<u8> = Vec::new();
    let mut limited = reader.take((LOOKUP_MAX_BYTES + 1) as u64);
    limited
        .read_to_end(&mut buf)
        .map_err(|err| AppError::Validation(format!("读取词典响应失败：{err}")))?;
    if buf.len() > LOOKUP_MAX_BYTES {
        return Err(AppError::Validation("词典响应过大，已停止解析".to_string()));
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

/// 在线查词，返回词典原始 JSON 文本；失败时由前端回退 AI 语境释义。
#[tauri::command]
pub async fn lookup_word_online(word: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || lookup_word_blocking(&word))
        .await
        .map_err(|err| AppError::Validation(format!("查词任务中断：{err}")))?
}

// ── v2.0 Batch 3：独立本地离线英汉词典（offline_dict.db，与主库隔离） ──────────────

fn offline_dict_path(state: &State<'_, AppState>) -> std::path::PathBuf {
    crate::offline_dict::offline_dict_path_for_db(state.db.path())
}

/// 离线词典统计：未导入过时返回 0，不主动创建空库文件。
#[tauri::command]
pub fn offline_dictionary_stats(
    state: State<'_, AppState>,
) -> AppResult<crate::offline_dict::OfflineDictStats> {
    let path = offline_dict_path(&state);
    if !path.exists() {
        return Ok(crate::offline_dict::OfflineDictStats { count: 0, bytes: 0 });
    }
    crate::offline_dict::OfflineDict::open(&path)?.stats()
}

/// 桌面端大文件按本机路径流式导入（零 IPC 内存拷贝）。
#[tauri::command]
pub async fn import_offline_dictionary_path(
    state: State<'_, AppState>,
    path: String,
) -> AppResult<crate::offline_dict::OfflineDictImportReport> {
    let db_path = offline_dict_path(&state);
    tauri::async_runtime::spawn_blocking(move || {
        crate::offline_dict::import_from_path(std::path::Path::new(&path), &db_path)
    })
    .await
    .map_err(|err| AppError::Validation(format!("离线词典导入任务中断：{err}")))?
}

/// 兼容前端文件选择器与移动端：直接导入词表文本内容。
#[tauri::command]
pub async fn import_offline_dictionary_text(
    state: State<'_, AppState>,
    content: String,
) -> AppResult<crate::offline_dict::OfflineDictImportReport> {
    let db_path = offline_dict_path(&state);
    tauri::async_runtime::spawn_blocking(move || {
        let mut dict = crate::offline_dict::OfflineDict::open(&db_path)?;
        dict.import_csv_str(&content)
    })
    .await
    .map_err(|err| AppError::Validation(format!("离线词典导入任务中断：{err}")))?
}

/// 离线查词：精确命中 + 常见词形回退；未导入词典时返回 None。
#[tauri::command]
pub fn lookup_offline_dictionary(
    state: State<'_, AppState>,
    word: String,
) -> AppResult<Option<crate::offline_dict::OfflineDictEntry>> {
    let path = offline_dict_path(&state);
    if !path.exists() {
        return Ok(None);
    }
    let dict = crate::offline_dict::OfflineDict::open(&path)?;
    Ok(dict.lookup_word(&word))
}

/// 清空离线词典并返回最新统计。
#[tauri::command]
pub async fn clear_offline_dictionary(
    state: State<'_, AppState>,
) -> AppResult<crate::offline_dict::OfflineDictStats> {
    let path = offline_dict_path(&state);
    if !path.exists() {
        return Ok(crate::offline_dict::OfflineDictStats { count: 0, bytes: 0 });
    }
    tauri::async_runtime::spawn_blocking(move || {
        let dict = crate::offline_dict::OfflineDict::open(&path)?;
        dict.clear()?;
        dict.stats()
    })
    .await
    .map_err(|err| AppError::Validation(format!("清空离线词典任务中断：{err}")))?
}

#[cfg(test)]
mod timetable_fetch_tests {
    use super::*;

    #[test]
    fn validate_timetable_url_accepts_http_and_https() {
        assert_eq!(
            validate_timetable_url("  https://jw.example.edu.cn/kb?x=1  ").unwrap(),
            "https://jw.example.edu.cn/kb?x=1"
        );
        assert_eq!(
            validate_timetable_url("http://127.0.0.1:8080/calendar.ics").unwrap(),
            "http://127.0.0.1:8080/calendar.ics"
        );
    }

    #[test]
    fn validate_timetable_url_rejects_unsafe_input() {
        assert!(validate_timetable_url("").is_err());
        assert!(validate_timetable_url("   ").is_err());
        assert!(validate_timetable_url("file:///C:/Windows/win.ini").is_err());
        assert!(validate_timetable_url("ftp://jw.example.edu.cn/kb").is_err());
        assert!(validate_timetable_url("javascript:alert(1)").is_err());
        assert!(validate_timetable_url("https://").is_err());
        assert!(validate_timetable_url("https://jw.example.edu.cn/a b").is_err());
        assert!(validate_timetable_url(&format!("https://a.cn/{}", "x".repeat(2100))).is_err());
    }

    #[test]
    fn decode_timetable_body_keeps_utf8() {
        let body = "<html><body>高等数学</body></html>".as_bytes();
        assert_eq!(decode_timetable_body(body), "<html><body>高等数学</body></html>");
    }

    #[test]
    fn normalize_lookup_word_cleans_and_rejects_unsafe_input() {
        assert_eq!(normalize_lookup_word("  “Resilience,” ").unwrap(), "resilience");
        assert_eq!(normalize_lookup_word("well-being").unwrap(), "well-being");
        assert_eq!(normalize_lookup_word("don't").unwrap(), "don't");
        assert_eq!(normalize_lookup_word("don’t").unwrap(), "don't");
        assert!(normalize_lookup_word("").is_err());
        assert!(normalize_lookup_word("   ").is_err());
        assert!(normalize_lookup_word("高等数学").is_err());
        assert!(normalize_lookup_word("hello world").is_err());
        assert!(normalize_lookup_word("a; rm -rf").is_err());
        assert!(normalize_lookup_word(&"a".repeat(60)).is_err());
        assert_eq!(
            lookup_word_url("don't"),
            "https://api.dictionaryapi.dev/api/v2/entries/en/don%27t"
        );
    }

    #[test]
    fn decode_timetable_body_marks_non_utf8_bytes() {
        // GBK 编码的「课表」
        let body: Vec<u8> = vec![0xBF, 0xCE, 0xB1, 0xED];
        let decoded = decode_timetable_body(&body);
        assert!(decoded.starts_with(RAW_BYTES_MARKER));
        let payload: Vec<u32> = decoded[RAW_BYTES_MARKER.len()..]
            .chars()
            .map(|c| c as u32)
            .collect();
        assert_eq!(payload, vec![0xBF, 0xCE, 0xB1, 0xED]);
    }
}
