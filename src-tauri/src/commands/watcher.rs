//! Queue auto-trigger watcher commands and background loop.

use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use tauri::State;

use crate::db::Database;
use crate::error::{AppError, AppResult};
use crate::harness_watcher::{
    decide_trigger, load_config, merge_status, save_config, should_reset_trigger_marker,
    WatcherConfig, WatcherRuntime, WatcherStatus,
};
use crate::AppState;

const POLL_INTERVAL_MS: u64 = 2000;

struct ActiveLoop {
    stop: Arc<AtomicBool>,
    join: Option<JoinHandle<()>>,
}

pub struct HarnessWatcherState {
    active: Mutex<Option<ActiveLoop>>,
    runtime: Arc<Mutex<WatcherRuntime>>,
    force: Arc<AtomicBool>,
}

impl HarnessWatcherState {
    pub fn stopped() -> Self {
        Self {
            active: Mutex::new(None),
            runtime: Arc::new(Mutex::new(WatcherRuntime::default())),
            force: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn is_running(&self) -> bool {
        self.active
            .lock()
            .map(|guard| guard.is_some())
            .unwrap_or(false)
    }

    fn runtime_snapshot(&self) -> WatcherRuntime {
        self.runtime.lock().map(|rt| rt.clone()).unwrap_or_default()
    }

    fn stop_loop(&self) {
        let taken = self.active.lock().ok().and_then(|mut guard| guard.take());
        if let Some(mut active) = taken {
            active.stop.store(true, Ordering::SeqCst);
            if let Some(join) = active.join.take() {
                let _ = join.join();
            }
        }
        self.force.store(false, Ordering::SeqCst);
        if let Ok(mut rt) = self.runtime.lock() {
            rt.worker_running = false;
        }
    }

    fn start_loop(&self, db: Arc<Database>, cfg: WatcherConfig) {
        self.stop_loop();
        let stop = Arc::new(AtomicBool::new(false));
        let runtime = Arc::clone(&self.runtime);
        let force = Arc::clone(&self.force);
        if let Ok(mut rt) = runtime.lock() {
            *rt = WatcherRuntime::default();
        }
        let thread_stop = Arc::clone(&stop);
        let join = thread::spawn(move || {
            watcher_loop(db, cfg, thread_stop, runtime, force);
        });
        if let Ok(mut guard) = self.active.lock() {
            *guard = Some(ActiveLoop {
                stop,
                join: Some(join),
            });
        }
    }
}

fn count_pending(db: &Database) -> i64 {
    db.with_conn(|conn| {
        let n: i64 = conn.query_row(
            "SELECT COUNT(*) FROM harness_tasks WHERE status = 'pending'",
            [],
            |row| row.get(0),
        )?;
        Ok(n)
    })
    .unwrap_or(0)
}

fn spawn_worker(cfg: &WatcherConfig, db_path: &std::path::Path, pending: i64) -> std::io::Result<Child> {
    let data_dir = db_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = Command::new("cmd");
        c.args(["/C", cfg.command.as_str()]);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", cfg.command.as_str()]);
        c
    };
    cmd.current_dir(&data_dir)
        .env("NOTEFORGE_DATA_DIR", &data_dir)
        .env("NOTEFORGE_DB_PATH", db_path)
        .env("NOTEFORGE_WATCHER_PENDING", pending.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd.spawn()
}

fn watcher_loop(
    db: Arc<Database>,
    cfg: WatcherConfig,
    stop: Arc<AtomicBool>,
    runtime: Arc<Mutex<WatcherRuntime>>,
    force: Arc<AtomicBool>,
) {
    let db_path = db.path().to_path_buf();
    let mut child: Option<Child> = None;
    let mut last_trigger_at: Option<Instant> = None;
    while !stop.load(Ordering::SeqCst) {
        if let Some(c) = child.as_mut() {
            match c.try_wait() {
                Ok(Some(status)) => {
                    if let Ok(mut rt) = runtime.lock() {
                        rt.worker_running = false;
                        rt.last_exit_code = status.code();
                        if !status.success() {
                            rt.last_error = Some(match status.code() {
                                Some(code) => format!("Worker 进程退出码 {code}"),
                                None => "Worker 进程异常退出".into(),
                            });
                        }
                    }
                    child = None;
                }
                Ok(None) => {}
                Err(err) => {
                    if let Ok(mut rt) = runtime.lock() {
                        rt.worker_running = false;
                        rt.last_error = Some(format!("无法获取 Worker 状态：{err}"));
                    }
                    child = None;
                }
            }
        }

        let pending = count_pending(&db);
        let manual = force.swap(false, Ordering::SeqCst);
        let mut spawn_now = false;
        if let Ok(mut rt) = runtime.lock() {
            rt.pending_count = pending;
            if should_reset_trigger_marker(pending, rt.last_trigger_pending) {
                rt.last_trigger_pending = 0;
            }
            let cooldown_ok = last_trigger_at
                .map(|t| t.elapsed() >= Duration::from_secs(cfg.cooldown_seconds))
                .unwrap_or(true);
            let auto = decide_trigger(
                rt.worker_running,
                pending,
                rt.last_trigger_pending,
                cooldown_ok,
            );
            if (auto || manual) && !rt.worker_running {
                spawn_now = true;
                rt.last_trigger_pending = pending;
            }
        }

        if spawn_now {
            match spawn_worker(&cfg, &db_path, pending) {
                Ok(c) => {
                    child = Some(c);
                    last_trigger_at = Some(Instant::now());
                    if let Ok(mut rt) = runtime.lock() {
                        rt.worker_running = true;
                        rt.trigger_count = rt.trigger_count.saturating_add(1);
                        rt.last_triggered_at = Some(crate::db::repo::now_iso());
                        rt.last_error = None;
                        rt.last_exit_code = None;
                    }
                }
                Err(err) => {
                    if let Ok(mut rt) = runtime.lock() {
                        rt.last_error = Some(format!("无法启动 Worker 命令：{err}"));
                    }
                }
            }
        }

        let mut waited = 0u64;
        while waited < POLL_INTERVAL_MS && !stop.load(Ordering::SeqCst) {
            thread::sleep(Duration::from_millis(100));
            waited += 100;
        }
    }
    if let Some(mut c) = child {
        let _ = c.kill();
        let _ = c.wait();
    }
    if let Ok(mut rt) = runtime.lock() {
        rt.worker_running = false;
    }
}

fn status_of(db: &Database, watcher: &HarnessWatcherState) -> AppResult<WatcherStatus> {
    let cfg = db.with_conn(load_config)?;
    let rt = watcher.runtime_snapshot();
    Ok(merge_status(&cfg, watcher.is_running(), &rt))
}

pub fn auto_start_watcher_if_enabled(db: &Arc<Database>, watcher: &HarnessWatcherState) {
    let cfg = db.with_conn(load_config).unwrap_or_default();
    if cfg.enabled && !cfg.command.trim().is_empty() {
        watcher.start_loop(Arc::clone(db), cfg);
    }
}

#[tauri::command]
pub fn get_harness_watcher_status(
    state: State<'_, AppState>,
    watcher: State<'_, HarnessWatcherState>,
) -> AppResult<WatcherStatus> {
    status_of(&state.db, &watcher)
}

#[tauri::command]
pub fn save_harness_watcher_config(
    state: State<'_, AppState>,
    watcher: State<'_, HarnessWatcherState>,
    input: WatcherConfig,
) -> AppResult<WatcherStatus> {
    let cfg = state.db.with_conn(|conn| save_config(conn, &input))?;
    if cfg.enabled {
        watcher.start_loop(Arc::clone(&state.db), cfg);
    } else {
        watcher.stop_loop();
    }
    status_of(&state.db, &watcher)
}

#[tauri::command]
pub fn start_harness_watcher(
    state: State<'_, AppState>,
    watcher: State<'_, HarnessWatcherState>,
) -> AppResult<WatcherStatus> {
    let mut cfg = state.db.with_conn(load_config)?;
    cfg.enabled = true;
    let cfg = state.db.with_conn(|conn| save_config(conn, &cfg))?;
    watcher.start_loop(Arc::clone(&state.db), cfg);
    status_of(&state.db, &watcher)
}

#[tauri::command]
pub fn stop_harness_watcher(
    state: State<'_, AppState>,
    watcher: State<'_, HarnessWatcherState>,
) -> AppResult<WatcherStatus> {
    let mut cfg = state.db.with_conn(load_config)?;
    cfg.enabled = false;
    state.db.with_conn(|conn| save_config(conn, &cfg))?;
    watcher.stop_loop();
    status_of(&state.db, &watcher)
}

#[tauri::command]
pub fn trigger_harness_watcher_now(
    state: State<'_, AppState>,
    watcher: State<'_, HarnessWatcherState>,
) -> AppResult<WatcherStatus> {
    let cfg = state.db.with_conn(load_config)?;
    if cfg.command.trim().is_empty() {
        return Err(AppError::Validation(
            "请先填写并保存 Worker 命令".into(),
        ));
    }
    if !watcher.is_running() {
        return Err(AppError::Validation(
            "请先开启队列自动整理".into(),
        ));
    }
    let rt = watcher.runtime_snapshot();
    if rt.worker_running {
        return Err(AppError::Validation(
            "自动整理任务正在运行，请稍候".into(),
        ));
    }
    watcher.force.store(true, Ordering::SeqCst);
    status_of(&state.db, &watcher)
}
