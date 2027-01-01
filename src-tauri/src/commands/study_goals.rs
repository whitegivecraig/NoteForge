use tauri::State;

use crate::db::study_goals;
use crate::error::AppResult;
use crate::models::SyncStudyGoalRow;
use crate::AppState;

#[tauri::command]
pub fn list_study_goals(state: State<'_, AppState>) -> AppResult<Vec<SyncStudyGoalRow>> {
    state.db.with_conn(|conn| study_goals::list_goals(conn))
}

#[tauri::command]
pub fn save_study_goal(
    state: State<'_, AppState>,
    row: SyncStudyGoalRow,
) -> AppResult<usize> {
    state.db.with_conn(|conn| study_goals::upsert_goal(conn, &row))
}
