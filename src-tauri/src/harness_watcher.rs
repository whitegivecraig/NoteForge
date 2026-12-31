//! Queue auto-trigger (Watcher): when a new pending study task arrives and
//! no worker is running, spawn the user-configured worker command.
//! Config is stored locally in `app_settings` (key `harness_watcher_v1`),
//! never synced. Pure helpers live here so they can be unit-tested.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const SETTING_KEY: &str = "harness_watcher_v1";
pub const MAX_COMMAND_CHARS: usize = 2000;
pub const MIN_COOLDOWN_SECS: u64 = 5;
pub const MAX_COOLDOWN_SECS: u64 = 3600;
pub const DEFAULT_COOLDOWN_SECS: u64 = 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatcherConfig {
    pub enabled: bool,
    /// Shell command to spawn when a new task arrives, e.g. `claude -p "整理 NoteForge 待处理任务"`.
    pub command: String,
    /// Minimum seconds between two automatic triggers (clamped to 5..=3600).
    pub cooldown_seconds: u64,
}

impl Default for WatcherConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            command: String::new(),
            cooldown_seconds: DEFAULT_COOLDOWN_SECS,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatcherStatus {
    pub enabled: bool,
    /// Watcher loop is currently alive.
    pub running: bool,
    pub command: String,
    pub cooldown_seconds: u64,
    /// Spawned worker process is still running.
    pub worker_running: bool,
    pub pending_count: i64,
    pub trigger_count: u32,
    pub last_triggered_at: Option<String>,
    pub last_exit_code: Option<i32>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct WatcherRuntime {
    pub worker_running: bool,
    pub pending_count: i64,
    pub trigger_count: u32,
    pub last_triggered_at: Option<String>,
    pub last_exit_code: Option<i32>,
    pub last_error: Option<String>,
    /// Pending count at the moment of the last automatic trigger (0 = none).
    pub last_trigger_pending: i64,
}

pub fn sanitize_config(input: &WatcherConfig) -> AppResult<WatcherConfig> {
    let command = input.command.trim().to_string();
    if command.chars().count() > MAX_COMMAND_CHARS {
        return Err(AppError::Validation(format!(
            "Worker 命令过长（最多 {MAX_COMMAND_CHARS} 字）"
        )));
    }
    if input.enabled && command.is_empty() {
        return Err(AppError::Validation(
            "请先填写要自动运行的 Worker 命令".into(),
        ));
    }
    let cooldown_seconds = input
        .cooldown_seconds
        .clamp(MIN_COOLDOWN_SECS, MAX_COOLDOWN_SECS);
    Ok(WatcherConfig {
        enabled: input.enabled,
        command,
        cooldown_seconds,
    })
}

/// Decides whether a tick should trigger the worker.
/// - never while a worker is already running
/// - never when the queue is empty (also resets the last triggered pending count)
/// - respects cooldown
/// - only triggers again automatically when pending grew beyond the last trigger
pub fn decide_trigger(
    worker_running: bool,
    pending: i64,
    last_trigger_pending: i64,
    cooldown_ok: bool,
) -> bool {
    if worker_running || pending <= 0 || !cooldown_ok {
        return false;
    }
    if last_trigger_pending > 0 && pending <= last_trigger_pending {
        return false;
    }
    true
}

/// True when the queue drained after the last trigger, so the marker resets.
pub fn should_reset_trigger_marker(pending: i64, last_trigger_pending: i64) -> bool {
    pending <= 0 && last_trigger_pending > 0
}

pub fn load_config(conn: &Connection) -> AppResult<WatcherConfig> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![SETTING_KEY],
            |row| row.get(0),
        )
        .optional()?;
    let Some(raw) = raw else {
        return Ok(WatcherConfig::default());
    };
    match serde_json::from_str::<WatcherConfig>(&raw) {
        Ok(cfg) => Ok(sanitize_config(&cfg).unwrap_or_else(|_| WatcherConfig {
            enabled: false,
            command: cfg.command.trim().chars().take(MAX_COMMAND_CHARS).collect(),
            cooldown_seconds: cfg
                .cooldown_seconds
                .clamp(MIN_COOLDOWN_SECS, MAX_COOLDOWN_SECS),
        })),
        Err(_) => Ok(WatcherConfig::default()),
    }
}

pub fn save_config(conn: &Connection, input: &WatcherConfig) -> AppResult<WatcherConfig> {
    let cfg = sanitize_config(input)?;
    let json = serde_json::to_string(&cfg)
        .map_err(|e| AppError::Validation(format!("保存队列自动整理配置失败：{e}")))?;
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![SETTING_KEY, json, crate::db::repo::now_iso()],
    )?;
    Ok(cfg)
}

pub fn merge_status(cfg: &WatcherConfig, running: bool, rt: &WatcherRuntime) -> WatcherStatus {
    WatcherStatus {
        enabled: cfg.enabled,
        running,
        command: cfg.command.clone(),
        cooldown_seconds: cfg.cooldown_seconds,
        worker_running: rt.worker_running,
        pending_count: rt.pending_count,
        trigger_count: rt.trigger_count,
        last_triggered_at: rt.last_triggered_at.clone(),
        last_exit_code: rt.last_exit_code,
        last_error: rt.last_error.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decides_trigger_on_new_queue_growth_with_cooldown() {
        assert!(!decide_trigger(false, 0, 0, true));
        assert!(decide_trigger(false, 2, 0, true));
        assert!(!decide_trigger(true, 2, 0, true));
        assert!(!decide_trigger(false, 2, 0, false));
        // Same pending count after a trigger → wait for new tasks instead of looping.
        assert!(!decide_trigger(false, 2, 2, true));
        // New task arrived → trigger again.
        assert!(decide_trigger(false, 3, 2, true));
        // Queue drained → marker resets.
        assert!(should_reset_trigger_marker(0, 2));
        assert!(!should_reset_trigger_marker(0, 0));
    }

    #[test]
    fn sanitizes_config_and_validates_command() {
        let off = sanitize_config(&WatcherConfig {
            enabled: false,
            command: "  ".into(),
            cooldown_seconds: 0,
        })
        .unwrap();
        assert!(!off.enabled);
        assert_eq!(off.cooldown_seconds, MIN_COOLDOWN_SECS);

        let on = sanitize_config(&WatcherConfig {
            enabled: true,
            command: "  claude -p hi  ".into(),
            cooldown_seconds: 999_999,
        })
        .unwrap();
        assert_eq!(on.command, "claude -p hi");
        assert_eq!(on.cooldown_seconds, MAX_COOLDOWN_SECS);

        assert!(sanitize_config(&WatcherConfig {
            enabled: true,
            command: "   ".into(),
            cooldown_seconds: 60,
        })
        .is_err());
    }
}
