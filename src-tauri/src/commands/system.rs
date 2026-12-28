use tauri::State;

use crate::db::selftest;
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

/// 应用内检查更新（v1.1.5）：仅在设置 → 诊断 → 「检查更新」手动点击时调用。
/// 在后端请求 GitHub Releases API（带 User-Agent 与超时），避免前端 CORS / 限流报错；
/// 网络不可用、限流或无正式版本时返回中文错误，由设置页就地提示，绝不阻塞启动。
#[tauri::command]
pub async fn check_app_update() -> AppResult<AppUpdateInfo> {
    tauri::async_runtime::spawn_blocking(|| {
        updater::check_for_update_blocking(env!("CARGO_PKG_VERSION"), updater::current_platform())
    })
    .await
    .map_err(|err| AppError::Validation(format!("检查更新任务中断：{err}")))?
}

/// 用系统默认浏览器打开 Release 页或安装包下载链接（仅允许 http / https）。
#[tauri::command]
pub fn open_external_url(url: String) -> AppResult<()> {
    updater::open_external_url(&url)
}
