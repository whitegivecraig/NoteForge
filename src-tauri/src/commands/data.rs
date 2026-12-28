use tauri::State;

use crate::db::{history, recycle, transfer};
use crate::error::AppResult;
use crate::models::{
    FlashcardExportResult, ImportPreview, ImportReport, ImportTextFile, Note, NoteRevision,
    ObsidianExportResult, RecycleBinView,
};
use crate::AppState;

// ---------------------------------------------------------------------------
// Note revision history
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_note_revisions(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<NoteRevision>> {
    state.db.with_conn(|conn| history::list_note_revisions(conn, &id))
}

#[tauri::command]
pub fn restore_note_revision(
    state: State<'_, AppState>,
    revision_id: String,
) -> AppResult<Note> {
    state
        .db
        .with_conn(|conn| history::restore_note_revision(conn, &revision_id))
}

// ---------------------------------------------------------------------------
// Recycle bin
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn list_recycle_bin(state: State<'_, AppState>) -> AppResult<RecycleBinView> {
    let data_dir = state.db.path().parent().map(|p| p.to_path_buf());
    state
        .db
        .with_conn(|conn| recycle::list_recycle_bin_with_dir(conn, data_dir.as_deref()))
}

#[tauri::command]
pub fn restore_recycle_item(
    state: State<'_, AppState>,
    kind: String,
    id: String,
) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| recycle::restore_item(conn, &kind, &id))
}

#[tauri::command]
pub fn purge_recycle_item(
    state: State<'_, AppState>,
    kind: String,
    id: String,
) -> AppResult<()> {
    let data_dir = state.db.path().parent().map(|p| p.to_path_buf());
    state
        .db
        .with_conn(|conn| recycle::purge_item_with_dir(conn, &kind, &id, data_dir.as_deref()))
}

#[tauri::command]
pub fn empty_recycle_bin(state: State<'_, AppState>) -> AppResult<usize> {
    let data_dir = state.db.path().parent().map(|p| p.to_path_buf());
    state
        .db
        .with_conn(|conn| recycle::empty_recycle_bin_with_dir(conn, data_dir.as_deref()))
}

#[tauri::command]
pub fn set_recycle_retention_days(state: State<'_, AppState>, days: i64) -> AppResult<i64> {
    state
        .db
        .with_conn(|conn| recycle::set_retention_days(conn, days))
}

// ---------------------------------------------------------------------------
// Export / import
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn export_workspace_obsidian(
    state: State<'_, AppState>,
    course_id: Option<String>,
) -> AppResult<ObsidianExportResult> {
    state
        .db
        .with_conn(|conn| transfer::export_workspace_obsidian(conn, course_id.as_deref()))
}

#[tauri::command]
pub async fn export_flashcards_anki_csv(
    state: State<'_, AppState>,
    course_id: Option<String>,
) -> AppResult<FlashcardExportResult> {
    state
        .db
        .with_conn(|conn| transfer::export_flashcards_anki_csv(conn, course_id.as_deref()))
}

#[tauri::command]
pub async fn preview_markdown_import(
    state: State<'_, AppState>,
    course_id: String,
    files: Vec<ImportTextFile>,
) -> AppResult<ImportPreview> {
    state
        .db
        .with_conn(|conn| transfer::preview_markdown_import(conn, &course_id, &files))
}

#[tauri::command]
pub async fn import_markdown_files(
    state: State<'_, AppState>,
    course_id: String,
    files: Vec<ImportTextFile>,
) -> AppResult<ImportReport> {
    state
        .db
        .with_conn(|conn| transfer::import_markdown_files(conn, &course_id, &files))
}

#[tauri::command]
pub async fn preview_flashcard_import(
    state: State<'_, AppState>,
    course_id: String,
    content: String,
) -> AppResult<ImportPreview> {
    state
        .db
        .with_conn(|conn| transfer::preview_flashcard_import(conn, &course_id, &content))
}

#[tauri::command]
pub async fn import_flashcards_text(
    state: State<'_, AppState>,
    course_id: String,
    content: String,
) -> AppResult<ImportReport> {
    state
        .db
        .with_conn(|conn| transfer::import_flashcards_text(conn, &course_id, &content))
}