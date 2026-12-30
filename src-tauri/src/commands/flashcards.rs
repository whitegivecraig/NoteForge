use tauri::State;

use crate::db::flashcards;
use crate::error::AppResult;
use crate::models::{
    CreateFlashcardInput, Flashcard, ReviewDayStat, ReviewFlashcardInput, UndoFlashcardReviewInput,
    UpdateFlashcardInput,
};
use crate::AppState;

#[tauri::command]
pub fn list_flashcards(
    state: State<'_, AppState>,
    course_id: Option<String>,
    due_only: Option<bool>,
    limit: Option<i64>,
) -> AppResult<Vec<Flashcard>> {
    state.db.with_conn(|conn| {
        flashcards::list_flashcards(conn, course_id.as_deref(), due_only.unwrap_or(false), limit)
    })
}

/// Local calendar days (YYYY-MM-DD, newest first) with at least one active
/// review log — used by the home "今日" feedback bar for the streak counter.
#[tauri::command]
pub fn list_review_days(
    state: State<'_, AppState>,
    limit_days: Option<i64>,
) -> AppResult<Vec<String>> {
    state
        .db
        .with_conn(|conn| flashcards::list_review_days(conn, limit_days))
}

/// Per-day review totals for the home "近 4 周" heatmap.
#[tauri::command]
pub fn review_day_stats(
    state: State<'_, AppState>,
    limit_days: Option<i64>,
) -> AppResult<Vec<ReviewDayStat>> {
    state
        .db
        .with_conn(|conn| flashcards::review_day_stats(conn, limit_days))
}

#[tauri::command]
pub fn create_flashcard(
    state: State<'_, AppState>,
    input: CreateFlashcardInput,
) -> AppResult<Flashcard> {
    state
        .db
        .with_conn(|conn| flashcards::create_flashcard(conn, &input))
}

/// 单词本整本导入：单事务批量落库，20,000 词也能一次写完且跨端同步不丢。
#[tauri::command]
pub fn create_flashcards_batch(
    state: State<'_, AppState>,
    inputs: Vec<CreateFlashcardInput>,
) -> AppResult<Vec<Flashcard>> {
    state
        .db
        .with_conn(|conn| flashcards::create_flashcards_batch(conn, inputs))
}

#[tauri::command]
pub fn update_flashcard(
    state: State<'_, AppState>,
    input: UpdateFlashcardInput,
) -> AppResult<Flashcard> {
    state
        .db
        .with_conn(|conn| flashcards::update_flashcard(conn, &input))
}

#[tauri::command]
pub fn delete_flashcard(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| flashcards::delete_flashcard(conn, &id))
}

#[tauri::command]
pub fn restore_flashcard(state: State<'_, AppState>, id: String) -> AppResult<Flashcard> {
    state
        .db
        .with_conn(|conn| flashcards::restore_flashcard(conn, &id))
}

#[tauri::command]
pub fn review_flashcard(
    state: State<'_, AppState>,
    input: ReviewFlashcardInput,
) -> AppResult<Flashcard> {
    state
        .db
        .with_conn(|conn| flashcards::review_flashcard(conn, &input))
}

#[tauri::command]
pub fn undo_flashcard_review(
    state: State<'_, AppState>,
    input: UndoFlashcardReviewInput,
) -> AppResult<Flashcard> {
    state
        .db
        .with_conn(|conn| flashcards::undo_flashcard_review(conn, &input))
}
