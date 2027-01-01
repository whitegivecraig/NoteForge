use tauri::State;

use crate::db::reading;
use crate::error::AppResult;
use crate::models::{
    ReadingLibraryView, SyncReadingArticleRow, SyncReadingTranslationRow,
};
use crate::AppState;

#[tauri::command]
pub fn list_reading_library(state: State<'_, AppState>) -> AppResult<ReadingLibraryView> {
    state.db.with_conn(|conn| reading::list_library(conn))
}

#[tauri::command]
pub fn save_reading_articles(
    state: State<'_, AppState>,
    rows: Vec<SyncReadingArticleRow>,
) -> AppResult<usize> {
    state
        .db
        .with_conn(|conn| reading::upsert_articles(conn, &rows))
}

#[tauri::command]
pub fn delete_reading_article(state: State<'_, AppState>, id: String) -> AppResult<usize> {
    state.db.with_conn(|conn| reading::delete_article(conn, &id))
}

#[tauri::command]
pub fn save_reading_translations(
    state: State<'_, AppState>,
    rows: Vec<SyncReadingTranslationRow>,
) -> AppResult<usize> {
    state
        .db
        .with_conn(|conn| reading::upsert_translations(conn, &rows))
}
