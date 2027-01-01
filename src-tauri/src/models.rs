use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// System / diagnostics
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub app_version: String,
    pub platform: String,
    pub arch: String,
    pub db_path: String,
    pub sqlite_version: String,
    pub journal_mode: String,
    pub wal_enabled: bool,
    pub foreign_keys: bool,
    pub schema_version: i64,
    pub migration_count: usize,
    pub table_count: i64,
    pub fts5_enabled: bool,
    pub course_count: i64,
    pub note_count: i64,
    pub db_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTestStep {
    pub name: String,
    pub ok: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTestReport {
    pub ok: bool,
    pub duration_ms: u64,
    pub steps: Vec<SelfTestStep>,
    pub summary: String,
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Course {
    pub id: String,
    pub name: String,
    pub semester: String,
    pub color: String,
    pub status: String,
    pub exam_date: Option<String>,
    pub sort_order: i64,
    pub note_count: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCourseInput {
    pub name: String,
    #[serde(default)]
    pub semester: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub exam_date: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCourseInput {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub semester: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub exam_date: Option<String>,
    #[serde(default)]
    pub sort_order: Option<i64>,
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub course_id: String,
    pub document_id: Option<String>,
    pub parent_id: Option<String>,
    pub title: String,
    pub content_md: String,
    pub content_json: Option<String>,
    pub note_type: String,
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateNoteInput {
    pub course_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub content_md: String,
    #[serde(default)]
    pub note_type: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub document_id: Option<String>,
    #[serde(default)]
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNoteInput {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub content_md: Option<String>,
    #[serde(default)]
    pub note_type: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchNotesInput {
    pub query: String,
    #[serde(default)]
    pub course_id: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSearchHit {
    pub note: Note,
    pub snippet: String,
    pub score: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedResult {
    pub seeded: bool,
    pub courses: usize,
    pub notes: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Flashcard {
    pub id: String,
    pub course_id: String,
    pub note_id: Option<String>,
    pub excerpt_id: Option<String>,
    pub front_md: String,
    pub back_md: String,
    pub source_type: String,
    pub tags: Vec<String>,
    pub state: i64,
    pub due: Option<String>,
    pub stability: f64,
    pub difficulty: f64,
    pub reps: i64,
    pub lapses: i64,
    pub last_review: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateFlashcardInput {
    pub course_id: String,
    #[serde(default)]
    pub note_id: Option<String>,
    #[serde(default)]
    pub excerpt_id: Option<String>,
    pub front_md: String,
    pub back_md: String,
    #[serde(default)]
    pub source_type: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoFlashcardReviewInput {
    pub id: String,
    pub state: i64,
    pub due: Option<String>,
    pub stability: f64,
    pub difficulty: f64,
    pub reps: i64,
    pub lapses: i64,
    pub last_review: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFlashcardInput {
    pub id: String,
    pub rating: i64,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    /// 可选短时重学步（分钟）：>0 时下次到期改为 N 分钟后（单词本「模糊 / 困难」用），
    /// 稳定度 / 难度仍按本次评分算；缺省为 None，学科闪卡行为不变。
    #[serde(default)]
    pub short_interval_minutes: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFlashcardInput {
    pub id: String,
    pub front_md: String,
    pub back_md: String,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub path: String,
    pub bytes: u64,
    pub created_at: String,
    pub attachment_count: usize,
    pub clip_count: usize,
    pub ink_count: usize,
    pub reused_count: usize,
    pub reused_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub file_name: String,
    pub path: String,
    /// "bundle" (full migration bundle) | "legacy" (old db-only backup) | "premigrate"
    pub kind: String,
    pub bytes: u64,
    pub created_at: String,
    pub schema_version: i64,
    pub attachment_count: usize,
    pub clip_count: usize,
    pub ink_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub restored_from: String,
    pub safety_backup_path: String,
    pub schema_version: i64,
    pub attachment_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupVerifyReport {
    pub ok: bool,
    pub file_name: String,
    pub kind: String,
    pub checked_files: usize,
    pub checked_bytes: u64,
    pub schema_version: i64,
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrunedBackup {
    pub file_name: String,
    pub kind: String,
    pub bytes: u64,
    /// Disk bytes actually released by deleting this backup (files whose only
    /// remaining link lives inside the backup; hard-linked attachments shared
    /// with kept backups count as 0).
    pub freed_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PruneReport {
    pub dry_run: bool,
    pub keep_n: usize,
    pub kept: usize,
    pub skipped_premigrate: usize,
    pub removed: Vec<PrunedBackup>,
    pub freed_bytes: u64,
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub markdown: String,
    pub course_count: usize,
    pub note_count: usize,
}

// ---------------------------------------------------------------------------
// v0.2.0 Data sovereignty: revisions, recycle bin, import/export
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteRevision {
    pub id: String,
    pub note_id: String,
    pub title: String,
    pub content_md: String,
    pub note_type: String,
    pub tags: Vec<String>,
    pub source: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecycleItem {
    /// One of: course | note | document | flashcard | excerpt
    pub kind: String,
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub deleted_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinView {
    pub retention_days: i64,
    pub items: Vec<RecycleItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFile {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ObsidianExportResult {
    pub files: Vec<ExportFile>,
    pub course_count: usize,
    pub note_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlashcardExportResult {
    pub content: String,
    pub card_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportTextFile {
    pub name: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreviewItem {
    pub file_name: String,
    pub title: String,
    /// new | duplicate | invalid
    pub status: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub items: Vec<ImportPreviewItem>,
    pub new_count: usize,
    pub duplicate_count: usize,
    pub invalid_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub inserted: usize,
    pub skipped: usize,
    pub failed: usize,
    pub messages: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCourseRow {
    pub id: String,
    pub name: String,
    pub semester: String,
    pub color: String,
    pub status: String,
    pub exam_date: Option<String>,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncNoteRow {
    pub id: String,
    pub course_id: String,
    pub document_id: Option<String>,
    pub parent_id: Option<String>,
    pub title: String,
    pub content_md: String,
    pub content_json: Option<String>,
    pub note_type: String,
    pub tags: String,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncFlashcardRow {
    pub id: String,
    pub course_id: String,
    pub note_id: Option<String>,
    pub excerpt_id: Option<String>,
    pub front_md: String,
    pub back_md: String,
    pub source_type: String,
    pub tags: String,
    pub state: i64,
    pub due: Option<String>,
    pub stability: f64,
    pub difficulty: f64,
    pub elapsed_days: f64,
    pub scheduled_days: f64,
    pub reps: i64,
    pub lapses: i64,
    pub last_review: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCardReviewLogRow {
    pub id: String,
    pub card_id: String,
    pub rating: i64,
    pub state: i64,
    pub due: String,
    pub stability: f64,
    pub difficulty: f64,
    pub elapsed_days: f64,
    pub last_elapsed_days: f64,
    pub scheduled_days: f64,
    pub review: String,
    pub duration_ms: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDocumentRow {
    pub id: String,
    pub course_id: String,
    pub title: String,
    pub file_path: String,
    #[serde(default)]
    pub library_file_name: Option<String>,
    #[serde(default)]
    pub file_hash: Option<String>,
    pub file_type: String,
    pub page_count: i64,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncExcerptRow {
    pub id: String,
    pub document_id: String,
    pub page_number: i64,
    pub excerpt_type: String,
    pub content_text: String,
    pub image_path: Option<String>,
    /// Mirrors the NOT NULL `rect_json` column; defaults so older bundles without the
    /// field can still be imported (falls back to `{}`).
    #[serde(default)]
    pub rect_json: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAnnotationRow {
    pub id: String,
    pub document_id: String,
    pub page_number: i64,
    pub anno_type: String,
    pub color: String,
    pub geometry_json: String,
    pub comment: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncHarnessTaskRow {
    pub id: String,
    pub course_id: Option<String>,
    pub title: String,
    pub question_md: String,
    pub source_doc_id: Option<String>,
    pub source_page: Option<i64>,
    pub capture_path: Option<String>,
    #[serde(default)]
    pub capture_file_name: Option<String>,
    #[serde(default)]
    pub capture_sha256: Option<String>,
    pub payload_json: String,
    pub result_json: String,
    pub status: String,
    pub error: Option<String>,
    pub note_id: Option<String>,
    #[serde(default)]
    pub claimed_by: Option<String>,
    #[serde(default)]
    pub lease_expires_at: Option<String>,
    #[serde(default)]
    pub target_worker: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub completed_at: Option<String>,
    /// 软删除墓碑：删除任务只打标记，整包 LWW 合并才能把「已删除」传给另一台设备。
    #[serde(default)]
    pub deleted_at: Option<String>,
}

/// DDL checklist row (homework / quizzes / exam dates). `done` mirrors the
/// SQLite INTEGER 0/1 flag; rows without `courseId` belong to no specific course.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncDeadlineRow {
    pub id: String,
    #[serde(default)]
    pub course_id: Option<String>,
    pub title: String,
    pub due_date: String,
    #[serde(default)]
    pub done: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAiProviderRow {
    pub id: String,
    pub name: String,
    pub provider_type: String,
    pub base_url: String,
    pub model: String,
    /// Raw API key (empty/null for keyless providers such as local Ollama).
    /// Carried in the sync bundle so a second device can use the same provider
    /// without retyping it; each device stores it in its own encrypted secret store.
    #[serde(default)]
    pub api_key: Option<String>,
    #[serde(default = "default_extra_json")]
    pub extra_json: String,
    #[serde(default)]
    pub is_default: i64,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub deleted_at: Option<String>,
}

fn default_extra_json() -> String {
    "{}".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBundle {
    pub schema_version: i64,
    pub exported_at: String,
    pub since: Option<String>,
    pub courses: Vec<SyncCourseRow>,
    pub notes: Vec<SyncNoteRow>,
    pub flashcards: Vec<SyncFlashcardRow>,
    pub card_review_logs: Vec<SyncCardReviewLogRow>,
    #[serde(default)]
    pub documents: Vec<SyncDocumentRow>,
    #[serde(default)]
    pub excerpts: Vec<SyncExcerptRow>,
    #[serde(default)]
    pub annotations: Vec<SyncAnnotationRow>,
    #[serde(default)]
    pub harness_tasks: Vec<SyncHarnessTaskRow>,
    /// Older bundles (before deadline sync) omit this field; default to empty.
    #[serde(default)]
    pub deadlines: Vec<SyncDeadlineRow>,
    /// AI provider configs (endpoint / model / key) synced across devices.
    #[serde(default)]
    pub ai_providers: Vec<SyncAiProviderRow>,
    /// 英文精读文章（含原文正文），同步到各端后可直接打开，不必重新导入/剪藏。
    #[serde(default)]
    pub reading_articles: Vec<SyncReadingArticleRow>,
    /// 英文精读译文缓存（key = articleId:paragraphIndex:hash），各端复用后不再重复消耗 AI Token。
    #[serde(default)]
    pub reading_translations: Vec<SyncReadingTranslationRow>,
    /// 学习每日目标（单词本每日词量 / 闪卡每日目标），按 updatedAt 毫秒 LWW 同步。
    #[serde(default)]
    pub study_goals: Vec<SyncStudyGoalRow>,
    /// 通用用户状态 KV（课表、专注记录、高频生词、RSS 源、学习 Web 书签、笔盒、文档书签与阅读进度等）。
    #[serde(default)]
    pub kv_states: Vec<SyncKvRow>,
    /// AI 对话会话（含 deleted_at 墓碑，按 updated_at LWW）。
    #[serde(default)]
    pub ai_conversations: Vec<SyncAiConversationRow>,
    /// AI 对话消息（含 deleted_at 墓碑，按 updated_at LWW）。
    #[serde(default)]
    pub ai_messages: Vec<SyncAiMessageRow>,
    /// 笔记历史版本（只增行，按 created_at 保留；删除随笔记/回收站清理）。
    #[serde(default)]
    pub note_revisions: Vec<SyncNoteRevisionRow>,
    /// 导出端容错提示：某行文本列编码异常（非法 UTF-8）等被跳过时记录在此，
    /// 让对端能给出「电脑端有 N 行异常数据被跳过」的提示。为空时不序列化，旧端忽略该字段。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub export_warnings: Vec<String>,
}

/// 英文精读文章（同步行）。时间戳为毫秒整数，LWW 比较不受时区影响。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReadingArticleRow {
    pub id: String,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub cover_url: Option<String>,
    #[serde(default)]
    pub source_doc_id: Option<String>,
    #[serde(default)]
    pub source_page: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub deleted_at: Option<i64>,
}

/// 英文精读译文缓存（同步行）。`id` 即 translationKey(articleId, 段落序号, 段落原文哈希)。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReadingTranslationRow {
    pub id: String,
    #[serde(default)]
    pub article_id: String,
    pub text: String,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub deleted_at: Option<i64>,
}

/// 学习每日目标（同步行）。`id` 为 vocab_daily_goal / flashcard_daily_goal。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStudyGoalRow {
    pub id: String,
    pub value: i64,
    pub updated_at: i64,
}

/// 通用用户状态 KV 同步行。`id` 对应各端 localStorage 状态键的逻辑名
/// （如 timetable / focus-sessions / word-encounters / rss-feeds / web-hub /
/// pen-box / bookmarks:<docId> / reader-page:<docId> / last-doc:<courseId>）。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncKvRow {
    pub id: String,
    pub value: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAiConversationRow {
    pub id: String,
    #[serde(default)]
    pub course_id: Option<String>,
    #[serde(default)]
    pub note_id: Option<String>,
    #[serde(default)]
    pub document_id: Option<String>,
    #[serde(default)]
    pub provider_id: Option<String>,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAiMessageRow {
    pub id: String,
    pub conversation_id: String,
    pub role: String,
    pub content_md: String,
    #[serde(default = "default_extra_json")]
    pub attachments_json: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncNoteRevisionRow {
    pub id: String,
    pub note_id: String,
    pub course_id: String,
    pub title: String,
    pub content_md: String,
    pub note_type: String,
    #[serde(default = "default_extra_json")]
    pub tags_json: String,
    pub source: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingLibraryView {
    pub articles: Vec<SyncReadingArticleRow>,
    pub translations: Vec<SyncReadingTranslationRow>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavConfigView {
    pub url: String,
    pub username: String,
    pub has_password: bool,
    /// false = 仅同步文字：PDF/图片附件不自动上传或下载，可在书架单本按需传输。
    #[serde(default = "default_true")]
    pub sync_attachments: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavSyncReport {
    pub merge: SyncMergeReport,
    pub uploaded_files: usize,
    pub downloaded_files: usize,
    pub synced_at: String,
    #[serde(default)]
    pub conflicts_detected: usize,
    #[serde(default)]
    pub peers_synced: usize,
    /// Non-fatal problems from this sync run (an unreachable peer, a failed
    /// attachment, etc.) so the UI can report partial success honestly.
    #[serde(default)]
    pub warnings: Vec<String>,
    /// Non-conflicting fields merged automatically across all peers this run.
    #[serde(default)]
    pub auto_merged_fields: usize,
    /// Whether this run was allowed to transfer PDF/image attachments.
    #[serde(default = "default_true")]
    pub sync_attachments: bool,
    /// Attachments skipped because "仅同步文字" mode is on.
    #[serde(default)]
    pub skipped_uploads: usize,
    #[serde(default)]
    pub skipped_downloads: usize,
    /// Harness task screenshots uploaded to / downloaded from harness-captures/.
    #[serde(default)]
    pub harness_captures_uploaded: usize,
    #[serde(default)]
    pub harness_captures_downloaded: usize,
    /// Reader screenshot clips (`clips/clip-*.png`) uploaded to / downloaded from clips/.
    #[serde(default)]
    pub clip_files_uploaded: usize,
    #[serde(default)]
    pub clip_files_downloaded: usize,
    /// Native tablet ink JSON files (`noteforge_ink/*.json`) uploaded to / downloaded from ink/.
    #[serde(default)]
    pub ink_files_uploaded: usize,
    #[serde(default)]
    pub ink_files_downloaded: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentTransferResult {
    pub document_id: String,
    pub file_name: String,
    pub bytes: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncMergeReport {
    pub courses_inserted: usize,
    pub courses_updated: usize,
    pub notes_inserted: usize,
    pub notes_updated: usize,
    pub flashcards_inserted: usize,
    pub flashcards_updated: usize,
    pub review_logs_inserted: usize,
    #[serde(default)]
    pub harness_tasks_inserted: usize,
    #[serde(default)]
    pub harness_tasks_updated: usize,
    #[serde(default)]
    pub deadlines_inserted: usize,
    #[serde(default)]
    pub deadlines_updated: usize,
    pub skipped_older: usize,
    /// Total database rows written by the last bundle import (0 when nothing changed).
    pub changed_rows: usize,
}

// ---------------------------------------------------------------------------
// v0.3.0 Sync engine 2.0
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncChange {
    pub seq: i64,
    pub device_id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub op: String,
    pub hlc: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncFeed {
    pub protocol: u32,
    pub device_id: String,
    pub exported_at: String,
    pub latest_seq: i64,
    pub changes: Vec<SyncChange>,
    pub bundle: SyncBundle,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncFeedMergeReport {
    pub merge: SyncMergeReport,
    pub conflicts_detected: usize,
    pub purged: usize,
    pub applied_changes: usize,
    /// Number of non-conflicting fields combined automatically via three-way merge.
    #[serde(default)]
    pub auto_merged_fields: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPeerInfo {
    pub peer_device_id: String,
    pub last_seq: i64,
    pub last_hlc: String,
    pub last_synced_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConflict {
    pub id: String,
    pub entity_type: String,
    pub entity_id: String,
    pub entity_label: String,
    pub fields: Vec<String>,
    pub local_snapshot: serde_json::Value,
    pub remote_snapshot: serde_json::Value,
    pub local_hlc: String,
    pub remote_hlc: String,
    pub local_device: String,
    pub remote_device: String,
    pub status: String,
    pub created_at: String,
    pub resolved_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveConflictResult {
    pub conflict_id: String,
    pub status: String,
    pub copy_note_id: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusView {
    pub device_id: String,
    pub pending_changes: i64,
    pub latest_seq: i64,
    /// `sync_changes` 表的实际行数（历史行会被清理，`latest_seq` 是 AUTOINCREMENT 高水位，不是条数）。
    pub changes_total: i64,
    pub last_feed_seq: i64,
    pub last_sync_at: Option<String>,
    pub open_conflicts: usize,
    pub peers: Vec<SyncPeerInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityReport {
    pub integrity_ok: bool,
    pub fts_ok: bool,
    pub attachments_checked: usize,
    pub attachments_missing: usize,
    pub attachments_corrupted: usize,
    pub changes_total: i64,
    pub conflicts_open: usize,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentItem {
    pub id: String,
    pub course_id: String,
    pub title: String,
    pub file_path: String,
    pub file_type: String,
    pub page_count: i64,
    pub created_at: String,
    pub updated_at: String,
    /// 本机磁盘上是否真的有这份附件（仅云端模式下同步来的文档为 false）。
    #[serde(default = "default_true")]
    pub local_available: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDocumentInput {
    pub course_id: String,
    pub title: String,
    pub file_path: String,
    #[serde(default)]
    pub file_type: Option<String>,
    #[serde(default)]
    pub page_count: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExcerptItem {
    pub id: String,
    pub document_id: String,
    pub page_number: i64,
    pub excerpt_type: String,
    pub content_text: String,
    pub image_path: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateExcerptInput {
    pub document_id: String,
    #[serde(default)]
    pub page_number: Option<i64>,
    #[serde(default)]
    pub excerpt_type: Option<String>,
    pub content_text: String,
    #[serde(default)]
    pub image_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveReaderClipInput {
    pub document_id: String,
    #[serde(default)]
    pub page_number: Option<i64>,
    pub png_base64: String,
    #[serde(default)]
    pub width: Option<i64>,
    #[serde(default)]
    pub height: Option<i64>,
    #[serde(default)]
    pub caption: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedClip {
    pub file_name: String,
    pub image_path: String,
    pub excerpt: ExcerptItem,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrWord {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrLine {
    pub text: String,
    pub words: Vec<OcrWord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrPageResult {
    pub width: i64,
    pub height: i64,
    pub text: String,
    pub lines: Vec<OcrLine>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotationItem {
    pub id: String,
    pub document_id: String,
    pub page_number: i64,
    pub anno_type: String,
    pub color: String,
    pub geometry_json: String,
    pub comment: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateAnnotationInput {
    pub document_id: String,
    pub page_number: i64,
    #[serde(default)]
    pub anno_type: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    pub geometry_json: String,
    #[serde(default)]
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProvider {
    pub id: String,
    pub name: String,
    pub provider_type: String,
    pub base_url: String,
    pub model: String,
    pub has_api_key: bool,
    pub api_key_masked: String,
    pub is_default: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveAiProviderInput {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub provider_type: String,
    pub base_url: String,
    pub model: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConversation {
    pub id: String,
    pub course_id: Option<String>,
    pub provider_id: Option<String>,
    pub title: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiMessage {
    pub id: String,
    pub conversation_id: String,
    pub role: String,
    pub content_md: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRagContext {
    pub context_text: String,
    pub matched_count: usize,
    pub matched_titles: Vec<String>,
}

/// One non-note hit from the workspace-wide search (`search_workspace`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceHit {
    /// "flashcard" | "excerpt" | "document" | "annotation"
    pub kind: String,
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub course_id: String,
    pub course_name: String,
    pub document_id: Option<String>,
    pub page_number: Option<i64>,
    pub updated_at: String,
}

/// One local calendar day of review activity (see `db::flashcards::review_day_stats`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDayStat {
    pub day: String,
    pub reviews: i64,
    /// Reviews rated 3 (良好) or 4 (简单).
    pub good: i64,
}

// ---------------------------------------------------------------------------
// v0.4.6 SG-06: lightweight deadline checklist (homework / quiz / exam DDL)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deadline {
    pub id: String,
    pub course_id: Option<String>,
    pub title: String,
    /// Local calendar date `YYYY-MM-DD`.
    pub due_date: String,
    pub done: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateDeadlineInput {
    pub title: String,
    pub due_date: String,
    #[serde(default)]
    pub course_id: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDeadlineInput {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub done: Option<bool>,
}

// ---------------------------------------------------------------------------
// Harness MCP bridge (local study task queue)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HarnessFlashcardItem {
    pub id: String,
    pub front_md: String,
    pub back_md: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessTaskResult {
    #[serde(default)]
    pub note_id: Option<String>,
    #[serde(default)]
    pub note_title: Option<String>,
    #[serde(default)]
    pub cards_created: usize,
    #[serde(default)]
    pub card_ids: Vec<String>,
    #[serde(default)]
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessTaskSummary {
    pub id: String,
    pub course_id: Option<String>,
    pub title: String,
    pub question_md: String,
    pub source_doc_id: Option<String>,
    pub source_page: Option<i64>,
    pub capture_path: Option<String>,
    pub status: String,
    pub flashcard_count: usize,
    pub error: Option<String>,
    pub note_id: Option<String>,
    pub result: Option<HarnessTaskResult>,
    #[serde(default)]
    pub claimed_by: Option<String>,
    #[serde(default)]
    pub target_worker: Option<String>,
    #[serde(default)]
    pub retry_count: i64,
    #[serde(default)]
    pub failure_category: Option<String>,
    #[serde(default)]
    pub lease_expires_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessTask {
    pub id: String,
    pub course_id: Option<String>,
    pub course_name: Option<String>,
    pub title: String,
    pub question_md: String,
    pub source_doc_id: Option<String>,
    pub source_doc_title: Option<String>,
    pub source_page: Option<i64>,
    pub capture_path: Option<String>,
    pub status: String,
    pub flashcards: Vec<HarnessFlashcardItem>,
    pub error: Option<String>,
    pub note_id: Option<String>,
    pub result: Option<HarnessTaskResult>,
    #[serde(default)]
    pub claimed_by: Option<String>,
    #[serde(default)]
    pub lease_expires_at: Option<String>,
    #[serde(default)]
    pub target_worker: Option<String>,
    #[serde(default)]
    pub retry_count: i64,
    #[serde(default)]
    pub failure_category: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateHarnessTaskInput {
    #[serde(default)]
    pub course_id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub question_md: String,
    #[serde(default)]
    pub source_doc_id: Option<String>,
    #[serde(default)]
    pub source_page: Option<i64>,
    #[serde(default)]
    pub capture_path: Option<String>,
    #[serde(default)]
    pub flashcard_ids: Vec<String>,
    #[serde(default)]
    pub target_worker: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveHarnessNoteInput {
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub title: String,
    pub markdown: String,
    #[serde(default)]
    pub source_doc_id: Option<String>,
    #[serde(default)]
    pub source_page: Option<i64>,
    #[serde(default)]
    pub task_id: Option<String>,
    /// Existing note id for in-place append / replace (follow-up questions, errata).
    #[serde(default)]
    pub note_id: Option<String>,
    /// Write mode: "create" | "append" | "replace".
    /// Defaults to "create" without note_id, "append" with note_id.
    #[serde(default)]
    pub mode: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessCardInput {
    pub front_md: String,
    pub back_md: String,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateHarnessCardsInput {
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub cards: Vec<HarnessCardInput>,
    #[serde(default)]
    pub task_id: Option<String>,
}

/// Everything the UI needs to wire NoteForge's local MCP server into an
/// external harness (WorkBuddy, DeepSeek Harness, Claude Desktop, …).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessMcpInfo {
    /// Absolute path of the `noteforge-mcp` executable next to the app.
    pub mcp_exe: String,
    pub mcp_exe_exists: bool,
    /// Directory that holds `noteforge.db` (passed to the server via NOTEFORGE_DATA_DIR).
    pub data_dir: String,
    pub db_path: String,
    pub tools: Vec<String>,
    /// Ready-to-paste `mcpServers` entry for WorkBuddy (`~/.workbuddy-ai/mcp.json`).
    pub workbuddy_config: String,
    /// Ready-to-paste block for DeepSeek Harness (`~/.dsh/profiles/<profile>/cordis.patch.yml`).
    pub dsh_config: String,
    /// One-sentence instruction the student can give the harness.
    pub prompt_example: String,
}

/// v2.5.0 P1：一个桌面端 Harness 目标的检测结果（只读探测）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessTargetInfo {
    pub id: String,
    pub name: String,
    /// 配置文件绝对路径。
    pub config_path: String,
    /// `json` / `toml` / `yaml`
    pub format: String,
    /// 本机是否检测到已安装（配置文件或其目录存在）。
    pub detected: bool,
    /// 配置文件里是否已有 `noteforge` 节点。
    pub configured: bool,
    /// 是否支持一键写入（json/toml 为 true，yaml 需手动粘贴）。
    pub can_inject: bool,
}

/// v2.5.0 P1：一键注入结果（含原配置备份路径）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessInjectResult {
    pub id: String,
    pub name: String,
    pub config_path: String,
    pub backup_path: Option<String>,
    /// 配置文件内容是否发生了变化。
    pub changed: bool,
    pub configured: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpHttpStatus {
    pub supported: bool,
    pub running: bool,
    pub bind: String,
    pub port: u16,
    pub allow_lan: bool,
    /// Reachable MCP endpoint URL (e.g. http://192.168.1.5:8766/mcp or http://127.0.0.1:8766/mcp).
    pub url: String,
    pub token: String,
    /// v2.5.0：只读 Token（可调用只读工具，不能写回笔记/闪卡/任务状态）。
    pub readonly_token: String,
    /// 每 IP 每分钟请求上限（限流）。
    pub rate_limit_per_min: u32,
    pub port_setting: u16,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpAuditEntry {
    pub at: String,
    pub remote: String,
    pub role: String,
    pub method: String,
    pub tool: String,
    /// ok / denied / unauthorized / rate_limited
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSelfTestReport {
    pub ok: bool,
    pub mcp_exe: String,
    pub mcp_exe_exists: bool,
    pub stdio_ok: bool,
    pub latency_ms: i64,
    pub server_name: String,
    pub protocol_version: String,
    pub tool_count: usize,
    pub tool_names: Vec<String>,
    pub bookshelf_count: Option<i64>,
    pub http_checked: bool,
    pub http_ok: Option<bool>,
    pub http_detail: Option<String>,
    pub error: Option<String>,
}

/// Lightweight reference to a note already attached to a PDF page, returned as
/// `existingNotes` so a harness can append / replace instead of creating a duplicate.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessPageNoteRef {
    pub id: String,
    pub title: String,
    pub note_type: String,
    pub updated_at: String,
}

/// Text + capture context for one PDF page, returned by the MCP `render_pdf_page` tool.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessPageContext {
    pub doc_id: String,
    pub doc_title: String,
    pub course_id: String,
    pub course_name: Option<String>,
    pub page: i64,
    pub page_count: i64,
    pub capture_path: Option<String>,
    pub excerpts: Vec<String>,
    pub annotation_notes: Vec<String>,
    pub has_capture: bool,
    #[serde(default)]
    pub existing_notes: Vec<HarnessPageNoteRef>,
}
