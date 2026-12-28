use tauri::State;

use crate::db::repo;
use crate::error::AppResult;
use crate::models::{
    CreateNoteInput, Note, NoteSearchHit, SearchNotesInput, SeedResult, UpdateNoteInput,
    WorkspaceHit,
};
use crate::AppState;

#[tauri::command]
pub fn list_notes(
    state: State<'_, AppState>,
    course_id: Option<String>,
    limit: Option<i64>,
) -> AppResult<Vec<Note>> {
    state
        .db
        .with_conn(|conn| repo::list_notes(conn, course_id.as_deref(), limit))
}

#[tauri::command]
pub fn get_note(state: State<'_, AppState>, id: String) -> AppResult<Note> {
    state.db.with_conn(|conn| repo::get_note(conn, &id))
}

#[tauri::command]
pub fn create_note(state: State<'_, AppState>, input: CreateNoteInput) -> AppResult<Note> {
    state.db.with_conn(|conn| repo::create_note(conn, &input))
}

#[tauri::command]
pub fn update_note(state: State<'_, AppState>, input: UpdateNoteInput) -> AppResult<Note> {
    state.db.with_conn(|conn| repo::update_note(conn, &input))
}

#[tauri::command]
pub fn delete_note(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.db.with_conn(|conn| repo::delete_note(conn, &id))
}

#[tauri::command]
pub fn restore_note(state: State<'_, AppState>, id: String) -> AppResult<Note> {
    state.db.with_conn(|conn| repo::restore_note(conn, &id))
}

#[tauri::command]
pub fn search_notes(
    state: State<'_, AppState>,
    input: SearchNotesInput,
) -> AppResult<Vec<NoteSearchHit>> {
    state.db.with_conn(|conn| {
        repo::search_notes(
            conn,
            &input.query,
            input.course_id.as_deref(),
            input.limit,
        )
    })
}

/// Workspace-wide search for the Ctrl+K panel: flashcards, excerpts, document
/// titles and annotation comments (notes keep using `search_notes`).
#[tauri::command]
pub fn search_workspace(
    state: State<'_, AppState>,
    query: String,
    course_id: Option<String>,
    limit: Option<i64>,
) -> AppResult<Vec<WorkspaceHit>> {
    state
        .db
        .with_conn(|conn| repo::search_workspace(conn, &query, course_id.as_deref(), limit))
}

#[tauri::command]
pub fn seed_demo_data(state: State<'_, AppState>) -> AppResult<SeedResult> {
    state.db.with_conn(repo::seed_demo_data)
}
