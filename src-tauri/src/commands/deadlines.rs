use tauri::State;

use crate::db::deadlines;
use crate::error::AppResult;
use crate::models::{CreateDeadlineInput, Deadline, UpdateDeadlineInput};
use crate::AppState;

#[tauri::command]
pub fn list_deadlines(
    state: State<'_, AppState>,
    course_id: Option<String>,
    include_done: Option<bool>,
) -> AppResult<Vec<Deadline>> {
    state.db.with_conn(|conn| {
        deadlines::list_deadlines(conn, course_id.as_deref(), include_done.unwrap_or(false))
    })
}

#[tauri::command]
pub fn create_deadline(state: State<'_, AppState>, input: CreateDeadlineInput) -> AppResult<Deadline> {
    state.db.with_conn(|conn| deadlines::create_deadline(conn, &input))
}

#[tauri::command]
pub fn update_deadline(state: State<'_, AppState>, input: UpdateDeadlineInput) -> AppResult<Deadline> {
    state.db.with_conn(|conn| deadlines::update_deadline(conn, &input))
}

#[tauri::command]
pub fn delete_deadline(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.db.with_conn(|conn| deadlines::delete_deadline(conn, &id))
}
