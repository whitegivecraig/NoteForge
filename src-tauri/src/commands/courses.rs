use tauri::State;

use crate::db::repo;
use crate::error::AppResult;
use crate::models::{Course, CreateCourseInput, UpdateCourseInput};
use crate::AppState;

#[tauri::command]
pub fn list_courses(state: State<'_, AppState>) -> AppResult<Vec<Course>> {
    state.db.with_conn(repo::list_courses)
}

#[tauri::command]
pub fn create_course(state: State<'_, AppState>, input: CreateCourseInput) -> AppResult<Course> {
    state.db.with_conn(|conn| repo::create_course(conn, &input))
}

#[tauri::command]
pub fn update_course(state: State<'_, AppState>, input: UpdateCourseInput) -> AppResult<Course> {
    state.db.with_conn(|conn| repo::update_course(conn, &input))
}

#[tauri::command]
pub fn delete_course(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.db.with_conn(|conn| repo::delete_course(conn, &id))
}

#[tauri::command]
pub fn restore_course(state: State<'_, AppState>, id: String) -> AppResult<Course> {
    state.db.with_conn(|conn| repo::restore_course(conn, &id))
}
