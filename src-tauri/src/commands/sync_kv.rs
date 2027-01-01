use tauri::State;

use crate::db::sync_kv;
use crate::error::AppResult;
use crate::models::SyncKvRow;
use crate::AppState;

#[tauri::command]
pub fn list_synced_kv(state: State<'_, AppState>) -> AppResult<Vec<SyncKvRow>> {
    state.db.with_conn(|conn| sync_kv::list_rows(conn))
}

#[tauri::command]
pub fn save_synced_kv(state: State<'_, AppState>, row: SyncKvRow) -> AppResult<usize> {
    state.db.with_conn(|conn| sync_kv::upsert_row(conn, &row))
}
