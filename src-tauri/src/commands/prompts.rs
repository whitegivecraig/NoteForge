use tauri::State;

use crate::error::AppResult;
use crate::models::McpAuditEntry;
use crate::prompt_templates::{self, PromptTemplates, PromptTemplatesPayload};
use crate::AppState;

use super::harness::HarnessMcpHttpState;

#[tauri::command]
pub fn get_prompt_templates(state: State<'_, AppState>) -> AppResult<PromptTemplatesPayload> {
    state.db.with_conn(|conn| prompt_templates::load_payload(conn))
}

#[tauri::command]
pub fn save_prompt_templates(
    state: State<'_, AppState>,
    input: PromptTemplates,
) -> AppResult<PromptTemplatesPayload> {
    state.db.with_conn(|conn| prompt_templates::save(conn, &input))
}

#[tauri::command]
pub fn reset_prompt_templates(state: State<'_, AppState>) -> AppResult<PromptTemplatesPayload> {
    state.db.with_conn(|conn| prompt_templates::reset(conn))
}

#[tauri::command]
pub fn get_harness_mcp_audit_log(
    http_state: State<'_, HarnessMcpHttpState>,
    limit: Option<usize>,
) -> AppResult<Vec<McpAuditEntry>> {
    Ok(http_state.audit_snapshot(limit.unwrap_or(50)))
}
