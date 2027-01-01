use std::path::{Path, PathBuf};

use chrono::{Duration, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::db::flashcards;
use crate::db::repo::{self, new_id, now_iso};
use crate::db::sync_v2::sha256_file;
use crate::error::{AppError, AppResult};
use crate::models::{
    Course, CreateFlashcardInput, CreateHarnessCardsInput, CreateHarnessTaskInput, CreateNoteInput,
    Flashcard, HarnessFlashcardItem, HarnessPageContext, HarnessPageNoteRef, HarnessTask,
    HarnessTaskResult, HarnessTaskSummary, Note, SaveHarnessNoteInput, UpdateNoteInput,
};

const MAX_QUESTION_CHARS: usize = 8000;
const MAX_TITLE_CHARS: usize = 120;
const TASK_SELECT: &str = "
    SELECT t.id, t.course_id, t.title, t.question_md, t.source_doc_id, t.source_page,
           t.capture_path, t.status, t.payload_json, t.result_json, t.error, t.note_id,
           t.claimed_by, t.target_worker,
           t.created_at, t.updated_at, t.completed_at,
           t.retry_count, t.failure_category, t.lease_expires_at
      FROM harness_tasks t
";

/// Maximum number of manual retries allowed for a failed/canceled task.
pub const MAX_TASK_RETRIES: i64 = 3;

/// Structured failure categories used by the queue UI (plain-language labels)
/// and by retry decisions. Order matters: more specific causes win over generic
/// keywords (e.g. "电脑未开机" is not just "network offline").
pub fn classify_failure_reason(reason: &str) -> &'static str {
    let lower = reason.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|needle| lower.contains(needle));
    if has(&[
        "电脑未开", "电脑没开", "电脑未启动", "电脑没启动", "电脑关机", "电脑睡眠", "电脑休眠",
        "未连接电脑", "电脑不在线", "电脑离线", "computer off", "computer_off", "pc offline",
        "pc not running", "device offline", "device not connected",
    ]) {
        return "computer_off";
    }
    if has(&[
        "额度不足", "余额不足", "配额", "限流", "超出限额", "欠费", "quota", "rate limit",
        "too many requests", "429", "insufficient balance", "billing", "token 不足", "额度用完",
    ]) {
        return "quota";
    }
    if has(&[
        "离线", "断网", "无网络", "网络不可用", "网络错误", "网络超时", "连接失败", "连接超时",
        "offline", "network", "econnrefused", "econnreset", "timeout", "timed out", "dns",
    ]) {
        return "offline";
    }
    if has(&[
        "解析失败", "解析题目", "无法解析", "看不清", "模糊", "截图不清", "识别失败", "ocr",
        "无法识别", "缺少必要信息", "题目缺失", "parse", "unreadable", "blurry", "invalid image",
    ]) {
        return "parse";
    }
    "other"
}

fn parse_flashcards(payload_json: &str) -> Vec<HarnessFlashcardItem> {
    serde_json::from_str(payload_json).unwrap_or_default()
}

fn parse_result(result_json: &str) -> Option<HarnessTaskResult> {
    if result_json.trim().is_empty() {
        None
    } else {
        serde_json::from_str(result_json).ok()
    }
}

fn derive_title(question: &str, fallback: &str) -> String {
    let first = question
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or(fallback);
    let cleaned = first.trim_start_matches('#').trim();
    let chars: Vec<char> = cleaned.chars().collect();
    if chars.is_empty() {
        fallback.to_string()
    } else if chars.len() <= 36 {
        cleaned.to_string()
    } else {
        format!("{}…", chars[..36].iter().collect::<String>())
    }
}

fn row_to_summary(row: &Row) -> rusqlite::Result<HarnessTaskSummary> {
    let payload_json: String = row.get(8)?;
    let result_json: String = row.get(9)?;
    Ok(HarnessTaskSummary {
        id: row.get(0)?,
        course_id: row.get(1)?,
        title: row.get(2)?,
        question_md: row.get(3)?,
        source_doc_id: row.get(4)?,
        source_page: row.get(5)?,
        capture_path: row.get(6)?,
        status: row.get(7)?,
        flashcard_count: parse_flashcards(&payload_json).len(),
        result: parse_result(&result_json),
        error: row.get(10)?,
        note_id: row.get(11)?,
        claimed_by: row.get(12)?,
        target_worker: row.get(13)?,
        retry_count: row.get(17)?,
        failure_category: row.get(18)?,
        lease_expires_at: row.get(19)?,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
        completed_at: row.get(16)?,
    })
}

fn task_by_id(conn: &Connection, id: &str) -> AppResult<Option<HarnessTask>> {
    let summary = conn
        .query_row(
            &format!("{TASK_SELECT} WHERE t.id = ?1 AND t.deleted_at IS NULL"),
            params![id],
            row_to_summary,
        )
        .optional()?;
    let Some(summary) = summary else {
        return Ok(None);
    };
    let (payload_json, course_name, doc_title, claimed_by, lease_expires_at): (String, Option<String>, Option<String>, Option<String>, Option<String>) = conn
        .query_row(
            "SELECT t.payload_json,
                    (SELECT name FROM courses WHERE id = t.course_id),
                    (SELECT title FROM documents WHERE id = t.source_doc_id),
                    t.claimed_by, t.lease_expires_at
               FROM harness_tasks t WHERE t.id = ?1 AND t.deleted_at IS NULL",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
        )?;
    Ok(Some(HarnessTask {
        id: summary.id,
        course_id: summary.course_id,
        course_name,
        title: summary.title,
        question_md: summary.question_md,
        source_doc_id: summary.source_doc_id,
        source_doc_title: doc_title,
        source_page: summary.source_page,
        capture_path: summary.capture_path,
        status: summary.status,
        flashcards: parse_flashcards(&payload_json),
        error: summary.error,
        note_id: summary.note_id,
        result: summary.result,
        claimed_by,
        lease_expires_at,
        target_worker: summary.target_worker,
        retry_count: summary.retry_count,
        failure_category: summary.failure_category,
        created_at: summary.created_at,
        updated_at: summary.updated_at,
        completed_at: summary.completed_at,
    }))
}

fn resolve_course(
    conn: &Connection,
    folder: Option<&str>,
    fallback: Option<&str>,
) -> AppResult<Course> {
    if let Some(raw) = folder.map(str::trim).filter(|value| !value.is_empty()) {
        if let Ok(course) = repo::get_course(conn, raw) {
            return Ok(course);
        }
        let courses = repo::list_courses(conn)?;
        let lower = raw.to_lowercase();
        if let Some(hit) = courses.iter().find(|c| c.name.to_lowercase() == lower) {
            return Ok(hit.clone());
        }
        if let Some(hit) = courses
            .iter()
            .find(|c| c.name.to_lowercase().contains(&lower))
        {
            return Ok(hit.clone());
        }
        return Err(AppError::NotFound(format!(
            "找不到科目文件夹「{raw}」；可用 list_bookshelf 查看课程 id 与名称"
        )));
    }
    if let Some(id) = fallback.map(str::trim).filter(|value| !value.is_empty()) {
        if let Ok(course) = repo::get_course(conn, id) {
            return Ok(course);
        }
    }
    let courses = repo::list_courses(conn)?;
    courses
        .into_iter()
        .next()
        .ok_or_else(|| AppError::Validation("知枢里还没有课程，请先创建课程".into()))
}

pub fn create_task(conn: &Connection, input: &CreateHarnessTaskInput) -> AppResult<HarnessTask> {
    let question = input.question_md.trim();
    if question.chars().count() > MAX_QUESTION_CHARS {
        return Err(AppError::Validation(format!(
            "题目文字过长（最多 {MAX_QUESTION_CHARS} 字）"
        )));
    }
    let source_doc_id = input
        .source_doc_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if let Some(doc_id) = source_doc_id {
        let exists: Option<String> = conn
            .query_row(
                "SELECT id FROM documents WHERE id = ?1 AND deleted_at IS NULL",
                params![doc_id],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(AppError::Validation(format!("来源文档 {doc_id} 不存在或已删除")));
        }
    }

    // Snapshot the selected flashcards (front + current back) so the harness sees
    // exactly what the student selected, even if the card is edited meanwhile.
    let mut cards: Vec<HarnessFlashcardItem> = Vec::new();
    for card_id in &input.flashcard_ids {
        if cards.iter().any(|card| &card.id == card_id) {
            continue;
        }
        let found: Option<HarnessFlashcardItem> = conn
            .query_row(
                "SELECT id, front_md, back_md FROM flashcards
                  WHERE id = ?1 AND deleted_at IS NULL",
                params![card_id],
                |row| {
                    Ok(HarnessFlashcardItem {
                        id: row.get(0)?,
                        front_md: row.get(1)?,
                        back_md: row.get(2)?,
                    })
                },
            )
            .optional()?;
        if let Some(card) = found {
            cards.push(card);
        }
    }
    if !input.flashcard_ids.is_empty() && cards.is_empty() {
        return Err(AppError::Validation(
            "所选闪卡不存在或已删除，请重新选择".into(),
        ));
    }

    let course_id = match input
        .course_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(id) => repo::get_course(conn, id)?.id,
        None => {
            // Derive the course from the first card, then the source document,
            // and only then fall back to the first course.
            let from_card: Option<String> = cards.first().and_then(|card| {
                conn.query_row(
                    "SELECT course_id FROM flashcards WHERE id = ?1",
                    params![card.id],
                    |row| row.get(0),
                )
                .optional()
                .ok()
                .flatten()
            });
            let from_doc: Option<String> = source_doc_id.and_then(|doc_id| {
                conn.query_row(
                    "SELECT course_id FROM documents WHERE id = ?1 AND deleted_at IS NULL",
                    params![doc_id],
                    |row| row.get(0),
                )
                .optional()
                .ok()
                .flatten()
            });
            let resolved = if let Some(id) = from_card.or(from_doc) {
                repo::get_course(conn, &id)?.id
            } else {
                resolve_course(conn, None, None)?.id
            };
            resolved
        }
    };

    if question.is_empty() && cards.is_empty() && source_doc_id.is_none() {
        return Err(AppError::Validation(
            "待整理任务需要至少包含题目、来源页面或闪卡列表之一".into(),
        ));
    }

    let id = new_id();
    let now = now_iso();
    let title = {
        let raw = input.title.trim();
        if raw.is_empty() {
            derive_title(question, "待整理题目")
        } else {
            raw.chars().take(MAX_TITLE_CHARS).collect()
        }
    };
    let payload_json = serde_json::to_string(&cards).unwrap_or_else(|_| "[]".into());
    let raw_capture = input
        .capture_path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let (capture_file_name, capture_sha256) = match raw_capture {
        Some(raw) => capture_meta_for_path(raw, &id),
        None => (None, None),
    };
    let target_worker = input
        .target_worker
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.chars().take(80).collect::<String>());
    conn.execute(
        "INSERT INTO harness_tasks (
            id, course_id, title, question_md, source_doc_id, source_page,
            capture_path, capture_file_name, capture_sha256, payload_json, status,
            target_worker, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'pending', ?11, ?12, ?12)",
        params![
            id,
            course_id,
            title,
            question,
            source_doc_id,
            input.source_page,
            raw_capture,
            capture_file_name,
            capture_sha256,
            payload_json,
            target_worker,
            now,
        ],
    )?;
    task_by_id(conn, &id)?.ok_or_else(|| AppError::NotFound("新建任务后读取失败".into()))
}

pub fn list_tasks(conn: &Connection, limit: Option<i64>) -> AppResult<Vec<HarnessTaskSummary>> {
    let limit = limit.unwrap_or(20).clamp(1, 100);
    let mut stmt = conn.prepare(&format!(
        "{TASK_SELECT} WHERE t.deleted_at IS NULL ORDER BY t.created_at DESC LIMIT ?1"
    ))?;
    let rows = stmt.query_map(params![limit], row_to_summary)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

pub fn get_task(conn: &Connection, id: &str, claim: bool) -> AppResult<HarnessTask> {
    let task = task_by_id(conn, id)?
        .ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))?;
    if claim {
        if let Some(claimed) = claim_task(conn, Some(id), "mcp", 900)? {
            return Ok(claimed);
        }
    }
    Ok(task)
}

/// v2.5.0：手机拍题的离线 OCR 退到后台后，任务可能先以兜底题面入队；
/// OCR 完成后回填真实题面文字。仅 `pending`（尚未被任何 Harness 领取）时生效，
/// 已开始处理 / 已结束的任务保持原样直接返回，空文本也忽略。
pub fn update_task_question(conn: &Connection, id: &str, question_md: &str) -> AppResult<HarnessTask> {
    let question = question_md.trim();
    if question.chars().count() > MAX_QUESTION_CHARS {
        return Err(AppError::Validation(format!(
            "题目文字过长（最多 {MAX_QUESTION_CHARS} 字）"
        )));
    }
    let existing = task_by_id(conn, id)?
        .ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))?;
    if existing.status != "pending" || question.is_empty() {
        return Ok(existing);
    }
    conn.execute(
        "UPDATE harness_tasks SET question_md = ?1, updated_at = ?2 WHERE id = ?3 AND status = 'pending'",
        params![question, now_iso(), id],
    )?;
    task_by_id(conn, id)?.ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))
}

/// Non-destructive listing of tasks a harness may claim right now: `pending`
/// tasks plus `running` tasks whose lease has expired. Never touches status, so
/// merely listing tasks from two harnesses cannot double-claim them.
pub fn pending_tasks(conn: &Connection) -> AppResult<Vec<HarnessTask>> {
    claimable_tasks(conn)
}

pub fn claimable_tasks(conn: &Connection) -> AppResult<Vec<HarnessTask>> {
    let now = now_iso();
    let ids: Vec<String> = {
        let mut stmt = conn.prepare(
            "SELECT id FROM harness_tasks
              WHERE deleted_at IS NULL
                AND (status = 'pending'
                 OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?1))
              ORDER BY created_at ASC
              LIMIT 50",
        )?;
        let rows = stmt.query_map(params![now], |row| row.get::<_, String>(0))?;
        let mut ids = Vec::new();
        for row in rows {
            ids.push(row?);
        }
        ids
    };
    let mut out = Vec::new();
    for id in ids {
        if let Some(task) = task_by_id(conn, &id)? {
            out.push(task);
        }
    }
    Ok(out)
}

fn lease_expiry_iso(lease_seconds: i64) -> String {
    let secs = lease_seconds.clamp(30, 7200);
    (Utc::now() + Duration::seconds(secs)).to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Atomically claims one task (by `task_id` or the oldest claimable task) under
/// a time-limited lease. A task is claimable only when it is `pending` or its
/// previous `running` lease has expired; terminal tasks can never be claimed.
/// Returns `None` when nothing matching is currently claimable.
pub fn claim_task(
    conn: &Connection,
    task_id: Option<&str>,
    claimed_by: &str,
    lease_seconds: i64,
) -> AppResult<Option<HarnessTask>> {
    let tx = conn.unchecked_transaction()?;
    let now = now_iso();
    let expires = lease_expiry_iso(lease_seconds);
    let worker = {
        let w = claimed_by.trim();
        if w.is_empty() { "harness" } else { &w[..w.len().min(120)] }
    };
    let target_id: Option<String> = match task_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(id) => Some(id.to_string()),
        None => tx
            .query_row(
                "SELECT id FROM harness_tasks
                  WHERE deleted_at IS NULL
                    AND (status = 'pending'
                     OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?1))
                    AND (target_worker IS NULL OR TRIM(target_worker) = '' OR LOWER(TRIM(target_worker)) = LOWER(?2))
                  ORDER BY created_at ASC LIMIT 1",
                params![now, worker],
                |row| row.get(0),
            )
            .optional()?,
    };
    let Some(id) = target_id else {
        return Ok(None);
    };
    let changed = tx.execute(
        "UPDATE harness_tasks
            SET status = 'running', claimed_by = ?1, lease_expires_at = ?2, updated_at = ?3
          WHERE id = ?4
            AND deleted_at IS NULL
            AND (status = 'pending'
                 OR (status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?3))
            AND (target_worker IS NULL OR TRIM(target_worker) = '' OR LOWER(TRIM(target_worker)) = LOWER(?1))",
        params![worker, expires, now, id],
    )?;
    tx.commit()?;
    if changed == 0 {
        return Ok(None);
    }
    task_by_id(conn, &id)
}

/// Ensures tasks with a local capture file carry `capture_file_name` and
/// `capture_sha256` so sync channels can relay the PNG bytes. Writes emit normal
/// change-log entries so peers learn the hashes.
pub fn ensure_capture_metadata(conn: &Connection) -> AppResult<usize> {
    let rows: Vec<(String, String, Option<String>, Option<String>)> = {
        let mut stmt = conn.prepare(
            "SELECT id, capture_path, capture_file_name, capture_sha256 FROM harness_tasks
              WHERE deleted_at IS NULL
                AND capture_path IS NOT NULL AND TRIM(capture_path) <> ''
                AND (capture_sha256 IS NULL OR capture_sha256 = '' OR capture_file_name IS NULL OR capture_file_name = '')",
        )?;
        let mapped = stmt.query_map([], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?;
        mapped.collect::<Result<Vec<_>, _>>()?
    };
    let mut updated = 0usize;
    for (id, path, existing_name, existing_sha) in rows {
        let name = existing_name
            .filter(|s| !s.is_empty())
            .or_else(|| safe_capture_name(&path, &id));
        let sha = existing_sha
            .filter(|s| !s.is_empty())
            .or_else(|| sha256_file(Path::new(&path)).ok().map(|(s, _)| s));
        if name.is_some() || sha.is_some() {
            conn.execute(
                "UPDATE harness_tasks SET capture_file_name = ?1, capture_sha256 = ?2 WHERE id = ?3",
                params![name, sha, id],
            )?;
            updated += 1;
        }
    }
    Ok(updated)
}

fn safe_capture_name(raw: &str, fallback_id: &str) -> Option<String> {
    let name = Path::new(raw.trim())
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if is_safe_file_name(&name) {
        Some(name)
    } else {
        let fallback = format!("{}.png", fallback_id.replace(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '_', ""));
        if is_safe_file_name(&fallback) { Some(fallback) } else { None }
    }
}

fn is_safe_file_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && !name.contains(['/', '\\'])
        && !name.contains("..")
        && name.to_ascii_lowercase().ends_with(".png")
}

fn capture_meta_for_path(raw: &str, task_id: &str) -> (Option<String>, Option<String>) {
    let name = safe_capture_name(raw, task_id);
    let sha = sha256_file(Path::new(raw)).ok().map(|(s, _)| s);
    (name, sha)
}

pub struct CaptureUpload {
    pub sha256: String,
    pub file_path: PathBuf,
}

pub struct CaptureDownload {
    pub sha256: String,
    pub file_name: String,
    pub target_path: PathBuf,
}

/// Local capture files for tasks whose hash is known. Used by the WebDAV relay
/// to upload content-addressed PNGs into `/harness-captures/<sha>.png`.
pub fn capture_upload_candidates(conn: &Connection, data_dir: &Path) -> AppResult<Vec<CaptureUpload>> {
    let mut stmt = conn.prepare(
        "SELECT capture_path, capture_file_name, capture_sha256 FROM harness_tasks
          WHERE deleted_at IS NULL
            AND capture_sha256 IS NOT NULL AND capture_sha256 <> ''",
    )?;
    let rows: Vec<(Option<String>, Option<String>, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let mut out: Vec<CaptureUpload> = Vec::new();
    for (raw_path, file_name, sha) in rows {
        if out.iter().any(|u: &CaptureUpload| u.sha256 == sha) {
            continue;
        }
        let direct = raw_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .filter(|p| p.is_file());
        let in_clips = file_name
            .as_deref()
            .filter(|n| is_safe_file_name(n))
            .map(|n| data_dir.join("clips").join(n))
            .filter(|p| p.is_file());
        if let Some(file_path) = direct.or(in_clips) {
            out.push(CaptureUpload { sha256: sha, file_path });
        }
    }
    Ok(out)
}

/// Capture files referenced by synced tasks that are not on this device yet.
/// Stored into `<data_dir>/clips/<capture_file_name>` so MCP `resolve_capture_file`
/// finds them by basename even though `capture_path` holds another device's path.
pub fn capture_download_candidates(conn: &Connection, data_dir: &Path) -> AppResult<Vec<CaptureDownload>> {
    let mut stmt = conn.prepare(
        "SELECT capture_path, capture_file_name, capture_sha256 FROM harness_tasks
          WHERE deleted_at IS NULL
            AND capture_sha256 IS NOT NULL AND capture_sha256 <> ''
            AND capture_file_name IS NOT NULL AND capture_file_name <> ''",
    )?;
    let rows: Vec<(Option<String>, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let mut out: Vec<CaptureDownload> = Vec::new();
    for (raw_path, file_name, sha) in rows {
        if !is_safe_file_name(&file_name) || out.iter().any(|d: &CaptureDownload| d.file_name == file_name) {
            continue;
        }
        let target_path = data_dir.join("clips").join(&file_name);
        let direct_exists = raw_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(Path::new)
            .map(|p| p.is_file())
            .unwrap_or(false);
        if !target_path.is_file() && !direct_exists {
            out.push(CaptureDownload { sha256: sha, file_name, target_path });
        }
    }
    Ok(out)
}

fn merge_result(task_id: &str, conn: &Connection, mutate: impl FnOnce(&mut HarnessTaskResult)) -> AppResult<()> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT result_json FROM harness_tasks WHERE id = ?1 AND deleted_at IS NULL",
            params![task_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(raw) = raw else {
        return Ok(());
    };
    let mut result = parse_result(&raw).unwrap_or_default();
    mutate(&mut result);
    let json = serde_json::to_string(&result).unwrap_or_else(|_| "{}".into());
    conn.execute(
        "UPDATE harness_tasks SET result_json = ?1, updated_at = ?2 WHERE id = ?3",
        params![json, now_iso(), task_id],
    )?;
    Ok(())
}

fn load_optional_task(conn: &Connection, task_id: Option<&str>) -> AppResult<Option<HarnessTask>> {
    let Some(id) = task_id.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let task = task_by_id(conn, id)?
        .ok_or_else(|| AppError::Validation(format!("任务 {id} 不存在")))?;
    if task.status == "canceled" {
        return Err(AppError::Validation(format!("任务 {id} 已取消")));
    }
    Ok(Some(task))
}

/// Resolves and validates the effective write mode for `save_note`.
/// Without `note_id` (or with `mode = "create"`) a new note is created;
/// with `note_id` the default is `"append"` so follow-up answers never
/// accidentally spawn a duplicate note.
pub fn write_mode(input: &SaveHarnessNoteInput) -> AppResult<&'static str> {
    let has_note_id = trimmed_option(input.note_id.as_deref()).is_some();
    let mode = trimmed_option(input.mode.as_deref())
        .unwrap_or(if has_note_id { "append" } else { "create" });
    match mode {
        "create" => Ok("create"),
        "append" => Ok("append"),
        "replace" => Ok("replace"),
        other => Err(AppError::Validation(format!(
            "不支持的笔记写入模式「{other}」，仅支持 create / append / replace"
        ))),
    }
}

fn trimmed_option(raw: Option<&str>) -> Option<&str> {
    raw.map(str::trim).filter(|value| !value.is_empty())
}

fn is_source_footnote(line: &str) -> bool {
    let trimmed = line.trim();
    trimmed.starts_with("来源：[[doc:") && trimmed.ends_with("]]")
}

/// Splits off the trailing `来源：[[doc:...]]` footnote (plus its preceding
/// `---` separator) so it can be re-attached exactly once after a merge.
fn split_trailing_source(content: &str) -> (String, Option<String>) {
    let lines: Vec<&str> = content.lines().collect();
    let mut end = lines.len();
    while end > 0 && lines[end - 1].trim().is_empty() {
        end -= 1;
    }
    let mut marker = None;
    if end > 0 && is_source_footnote(lines[end - 1]) {
        marker = Some(lines[end - 1].trim().to_string());
        end -= 1;
        while end > 0 && lines[end - 1].trim().is_empty() {
            end -= 1;
        }
        if end > 0 && lines[end - 1].trim() == "---" {
            end -= 1;
        }
    }
    (lines[..end].join("\n").trim_end().to_string(), marker)
}

/// Removes standalone `来源：[[doc:...]]` lines from incoming markdown so an
/// append or replace never introduces a second source footnote.
fn strip_source_footnotes(markdown: &str) -> String {
    markdown
        .lines()
        .filter(|line| !is_source_footnote(line))
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn source_marker_for(
    tx: &Connection,
    course_id: &str,
    doc_id: Option<&str>,
    page: Option<i64>,
) -> AppResult<Option<String>> {
    let (Some(doc_id), Some(page)) = (doc_id, page) else {
        return Ok(None);
    };
    let doc_title: Option<String> = tx
        .query_row(
            "SELECT title FROM documents
              WHERE id = ?1 AND course_id = ?2 AND deleted_at IS NULL",
            params![doc_id, course_id],
            |row| row.get(0),
        )
        .optional()?;
    Ok(doc_title.map(|title| {
        let label = format!("{} · 第 {} 页", title, page);
        format!("来源：[[doc:{doc_id}#{page}|{label}]]")
    }))
}

fn link_task_to_note(tx: &Connection, task: &HarnessTask, note: &Note) -> AppResult<()> {
    tx.execute(
        "UPDATE harness_tasks SET note_id = ?1, updated_at = ?2 WHERE id = ?3",
        params![note.id, now_iso(), task.id],
    )?;
    let note_id = note.id.clone();
    let note_title = note.title.clone();
    merge_result(&task.id, tx, |result| {
        result.note_id = Some(note_id);
        result.note_title = Some(note_title);
    })
}

/// Creates a note from the harness, links it to the source document/page and
/// (when `task_id` is given) records the note on the task. The page link is
/// written as `[[doc:<id>#<page>|<label>]]` so the note can jump back to the
/// original PDF page inside NoteForge.
///
/// When `note_id` is given and `mode` is `"append"` / `"replace"`, the existing
/// note is updated in place through `repo::update_note` (which snapshots the
/// previous version into `note_revisions` before overwriting).
pub fn save_note(conn: &Connection, input: &SaveHarnessNoteInput) -> AppResult<Note> {
    let markdown = input.markdown.trim();
    if markdown.is_empty() {
        return Err(AppError::Validation("markdown 不能为空".into()));
    }
    let mode = write_mode(input)?;
    let note_id = trimmed_option(input.note_id.as_deref());
    let tx = conn.unchecked_transaction()?;
    let task = load_optional_task(&tx, input.task_id.as_deref())?;

    if mode != "create" {
        if let Some(target_id) = note_id {
            let current = repo::get_note(&tx, target_id)?;
            let (original_body, original_marker) = split_trailing_source(&current.content_md);
            let incoming_body = strip_source_footnotes(markdown);
            if incoming_body.is_empty() {
                return Err(AppError::Validation("markdown 不能为空".into()));
            }
            let (_, incoming_marker) = split_trailing_source(markdown);
            let input_doc_id = trimmed_option(input.source_doc_id.as_deref())
                .map(str::to_string)
                .or_else(|| task.as_ref().and_then(|t| t.source_doc_id.clone()));
            let input_page = input
                .source_page
                .or_else(|| task.as_ref().and_then(|t| t.source_page));
            let new_marker =
                source_marker_for(&tx, &current.course_id, input_doc_id.as_deref(), input_page)?;
            let marker = new_marker.or(incoming_marker).or(original_marker);

            let content = if mode == "append" {
                let mut merged = original_body;
                if !merged.is_empty() {
                    merged.push_str("\n\n---\n\n");
                }
                merged.push_str(&incoming_body);
                if let Some(marker) = marker {
                    merged.push_str(&format!("\n\n---\n{marker}"));
                }
                merged
            } else {
                let mut replaced = incoming_body;
                if let Some(marker) = marker {
                    replaced.push_str(&format!("\n\n---\n{marker}"));
                }
                replaced
            };
            let title = {
                let raw = input.title.trim();
                if raw.is_empty() {
                    None
                } else {
                    Some(raw.chars().take(80).collect::<String>())
                }
            };
            let note = repo::update_note(
                &tx,
                &UpdateNoteInput {
                    id: current.id.clone(),
                    title,
                    content_md: Some(content),
                    note_type: None,
                    tags: None,
                },
            )?;
            if let Some(task) = &task {
                link_task_to_note(&tx, task, &note)?;
            }
            tx.commit()?;
            return Ok(note);
        }
    }

    let course = resolve_course(
        &tx,
        input.folder.as_deref(),
        task.as_ref().and_then(|t| t.course_id.as_deref()),
    )?;
    let doc_id = input
        .source_doc_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .or_else(|| task.as_ref().and_then(|t| t.source_doc_id.clone()));
    let page = input.source_page.or_else(|| task.as_ref().and_then(|t| t.source_page));
    // Only keep a document that actually exists in this course.
    let mut doc_title: Option<String> = None;
    let doc_id = match doc_id {
        Some(id) => {
            let found: Option<String> = tx
                .query_row(
                    "SELECT title FROM documents
                      WHERE id = ?1 AND course_id = ?2 AND deleted_at IS NULL",
                    params![id, course.id],
                    |row| row.get(0),
                )
                .optional()?;
            if found.is_some() {
                doc_title = found;
                Some(id)
            } else {
                None
            }
        }
        None => None,
    };

    let title = {
        let raw = input.title.trim();
        if raw.is_empty() {
            derive_title(markdown, "Harness 解答笔记")
        } else {
            raw.chars().take(80).collect()
        }
    };
    let mut content = markdown.to_string();
    if let (Some(doc_id), Some(page)) = (doc_id.as_deref(), page) {
        let label = format!(
            "{} · 第 {} 页",
            doc_title.as_deref().unwrap_or("原题"),
            page
        );
        let marker = format!("来源：[[doc:{doc_id}#{page}|{label}]]");
        if !content.contains("来源：[[doc:") {
            content.push_str(&format!("\n\n---\n{marker}"));
        }
    }

    let note = repo::create_note(
        &tx,
        &CreateNoteInput {
            course_id: course.id.clone(),
            title,
            content_md: content,
            note_type: Some("summary".into()),
            tags: None,
            document_id: doc_id,
            parent_id: None,
        },
    )?;
    if let Some(task) = &task {
        link_task_to_note(&tx, task, &note)?;
    }
    tx.commit()?;
    Ok(note)
}

/// Batch-creates flashcards (source_type = "qa") for the harness and records the
/// created ids on the task when `task_id` is given.
pub fn create_cards(conn: &Connection, input: &CreateHarnessCardsInput) -> AppResult<Vec<Flashcard>> {
    if input.cards.is_empty() {
        return Err(AppError::Validation("cards 不能为空".into()));
    }
    let tx = conn.unchecked_transaction()?;
    let task = load_optional_task(&tx, input.task_id.as_deref())?;
    let course = resolve_course(
        &tx,
        input.folder.as_deref(),
        task.as_ref().and_then(|t| t.course_id.as_deref()),
    )?;
    let mut created = Vec::new();
    for card in &input.cards {
        let flashcard = flashcards::create_flashcard(
            &tx,
            &CreateFlashcardInput {
                course_id: course.id.clone(),
                note_id: task.as_ref().and_then(|t| t.note_id.clone()),
                excerpt_id: None,
                front_md: card.front_md.clone(),
                back_md: card.back_md.clone(),
                source_type: Some("qa".into()),
                tags: card.tags.clone(),
            },
        )?;
        created.push(flashcard);
    }
    if let Some(task) = &task {
        let ids: Vec<String> = created.iter().map(|card| card.id.clone()).collect();
        let count = ids.len();
        merge_result(&task.id, &tx, |result| {
            result.card_ids.extend(ids);
            result.cards_created += count;
        })?;
    }
    tx.commit()?;
    Ok(created)
}

pub fn complete_task(conn: &Connection, id: &str, summary: Option<&str>) -> AppResult<HarnessTask> {
    let task = task_by_id(conn, id)?
        .ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))?;
    if task.status == "canceled" {
        return Err(AppError::Validation(format!("任务 {id} 已取消")));
    }
    let now = now_iso();
    conn.execute(
        "UPDATE harness_tasks
            SET status = 'done', error = NULL, failure_category = NULL, completed_at = ?1, updated_at = ?1,
                lease_expires_at = NULL
          WHERE id = ?2",
        params![now, id],
    )?;
    if let Some(summary) = summary.map(str::trim).filter(|value| !value.is_empty()) {
        merge_result(id, conn, |result| {
            result.summary = summary.to_string();
        })?;
    }
    task_by_id(conn, id)?.ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))
}

pub fn fail_task(conn: &Connection, id: &str, reason: &str) -> AppResult<HarnessTask> {
    let reason = reason.trim();
    let category = classify_failure_reason(reason);
    let now = now_iso();
    let changed = conn.execute(
        "UPDATE harness_tasks
            SET status = 'failed', error = ?1, failure_category = ?2, updated_at = ?3, lease_expires_at = NULL
          WHERE id = ?4 AND status NOT IN ('done', 'canceled')",
        params![reason, category, now, id],
    )?;
    if changed == 0 {
        let exists: Option<String> = conn
            .query_row(
                "SELECT id FROM harness_tasks WHERE id = ?1 AND deleted_at IS NULL",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(AppError::NotFound(format!("任务 {id} 不存在")));
        }
    }
    task_by_id(conn, id)?.ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))
}

pub fn cancel_task(conn: &Connection, id: &str) -> AppResult<HarnessTask> {
    let task = task_by_id(conn, id)?
        .ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))?;
    if task.status == "done" || task.status == "failed" || task.status == "canceled" {
        return Err(AppError::Validation("只有等待中或处理中的任务可以取消".into()));
    }
    conn.execute(
        "UPDATE harness_tasks SET status = 'canceled', updated_at = ?1, lease_expires_at = NULL WHERE id = ?2",
        params![now_iso(), id],
    )?;
    task_by_id(conn, id)?.ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))
}

/// Re-queues a failed (or canceled) task so it can be claimed again. Retries
/// are bounded by `MAX_TASK_RETRIES`; the previous error/category is cleared
/// but `retry_count` keeps growing so the UI can show "已重试 N 次".
pub fn retry_task(conn: &Connection, id: &str) -> AppResult<HarnessTask> {
    let task = task_by_id(conn, id)?
        .ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))?;
    if task.status != "failed" && task.status != "canceled" {
        return Err(AppError::Validation(
            "只有失败或已取消的任务可以重试".into(),
        ));
    }
    if task.retry_count >= MAX_TASK_RETRIES {
        return Err(AppError::Validation(format!(
            "该任务已重试 {} 次，仍未成功；请检查题目/截图后重新发送，或切换到其他整理方式",
            MAX_TASK_RETRIES
        )));
    }
    let now = now_iso();
    conn.execute(
        "UPDATE harness_tasks
            SET status = 'pending', error = NULL, failure_category = NULL,
                claimed_by = NULL, lease_expires_at = NULL, completed_at = NULL,
                retry_count = retry_count + 1, updated_at = ?1
          WHERE id = ?2",
        params![now, id],
    )?;
    task_by_id(conn, id)?.ok_or_else(|| AppError::NotFound(format!("任务 {id} 不存在")))
}

/// 软删除：只写 `deleted_at` 墓碑并刷新 `updated_at`，让删除能随整包 / 变更流做 LWW 传播。
/// 已删除的任务不再出现在队列、角标、MCP 可领取列表里，也不能再被领取或完成。
pub fn delete_task(conn: &Connection, id: &str) -> AppResult<()> {
    let now = now_iso();
    let changed = conn.execute(
        "UPDATE harness_tasks
            SET deleted_at = ?1, updated_at = ?1, lease_expires_at = NULL
          WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("任务 {id} 不存在")));
    }
    Ok(())
}

/// Latest captured page image for a document page (stored by the reader when
/// the student marks the page for the harness).
pub fn find_capture(conn: &Connection, doc_id: &str, page: i64) -> AppResult<Option<String>> {
    let path: Option<String> = conn
        .query_row(
            "SELECT capture_path FROM harness_tasks
              WHERE source_doc_id = ?1 AND source_page = ?2 AND deleted_at IS NULL
                AND capture_path IS NOT NULL AND capture_path <> ''
              ORDER BY created_at DESC LIMIT 1",
            params![doc_id, page],
            |row| row.get(0),
        )
        .optional()?;
    Ok(path)
}

/// Text + screenshot context for one document page. Used by the MCP
/// `render_pdf_page` tool so the harness can read the marked question page.
pub fn page_context(conn: &Connection, doc_id: &str, page: i64) -> AppResult<HarnessPageContext> {
    let (doc_title, course_id, page_count): (String, String, i64) = conn
        .query_row(
            "SELECT title, course_id, page_count FROM documents
              WHERE id = ?1 AND deleted_at IS NULL",
            params![doc_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("文档 {doc_id} 不存在或已删除")))?;
    if page < 1 {
        return Err(AppError::Validation("page 必须 >= 1".into()));
    }
    let course_name: Option<String> = conn
        .query_row(
            "SELECT name FROM courses WHERE id = ?1",
            params![course_id],
            |row| row.get(0),
        )
        .optional()?;

    let mut captures: Vec<String> = Vec::new();
    let from_task: Option<String> = find_capture(conn, doc_id, page)?;
    if let Some(path) = from_task {
        captures.push(path);
    }
    {
        let mut stmt = conn.prepare(
            "SELECT crop_image_path FROM excerpts
              WHERE document_id = ?1 AND page_number = ?2
                AND excerpt_type = 'image_crop' AND deleted_at IS NULL
                AND crop_image_path IS NOT NULL AND crop_image_path <> ''
              ORDER BY created_at DESC LIMIT 4",
        )?;
        let rows = stmt.query_map(params![doc_id, page], |row| row.get::<_, String>(0))?;
        for row in rows {
            let path = row?;
            if !captures.iter().any(|existing| existing == &path) {
                captures.push(path);
            }
        }
    }

    let mut excerpts: Vec<String> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT content_text FROM excerpts
              WHERE document_id = ?1 AND page_number = ?2 AND deleted_at IS NULL
                AND content_text IS NOT NULL AND TRIM(content_text) <> ''
              ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![doc_id, page], |row| row.get::<_, String>(0))?;
        for row in rows {
            let text = row?.trim().to_string();
            if !text.is_empty() && !excerpts.contains(&text) {
                excerpts.push(text);
            }
        }
    }

    let mut annotation_notes: Vec<String> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT comment FROM annotations
              WHERE document_id = ?1 AND page_number = ?2 AND deleted_at IS NULL
                AND comment IS NOT NULL AND TRIM(comment) <> ''
              ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![doc_id, page], |row| row.get::<_, String>(0))?;
        for row in rows {
            let text = row?.trim().to_string();
            if !text.is_empty() && !annotation_notes.contains(&text) {
                annotation_notes.push(text);
            }
        }
    }

    let mut existing_notes: Vec<HarnessPageNoteRef> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, title, note_type, updated_at
               FROM notes
              WHERE deleted_at IS NULL AND document_id = ?1
                AND (content_md LIKE '%[[doc:' || ?1 || '#' || ?2 || '|%'
                  OR content_md LIKE '%[[doc:' || ?1 || '#' || ?2 || ']]%'
                  OR title LIKE '%p.' || ?2 || ' %'
                  OR title LIKE '%第 ' || ?2 || ' 页%'
                  OR title LIKE '%第' || ?2 || '页%')
              ORDER BY updated_at DESC LIMIT 8",
        )?;
        let rows = stmt.query_map(params![doc_id, page], |row| {
            Ok(HarnessPageNoteRef {
                id: row.get(0)?,
                title: row.get(1)?,
                note_type: row.get(2)?,
                updated_at: row.get(3)?,
            })
        })?;
        for row in rows {
            existing_notes.push(row?);
        }
    }

    let capture_path = captures.first().cloned();
    Ok(HarnessPageContext {
        doc_id: doc_id.to_string(),
        doc_title,
        course_id,
        course_name,
        page,
        page_count,
        capture_path,
        excerpts,
        annotation_notes,
        has_capture: false,
        existing_notes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::documents;
    use crate::db::Database;
    use crate::models::{CreateCourseInput, CreateDocumentInput, CreateFlashcardInput, HarnessCardInput};

    fn seed(db: &Database) -> (String, String, String) {
        db.with_conn(|conn| {
            let course = repo::create_course(
                conn,
                &CreateCourseInput {
                    name: "高等数学".into(),
                    semester: "2026 秋".into(),
                    color: None,
                    status: None,
                    exam_date: None,
                },
            )?;
            let doc = documents::create_document(
                conn,
                &CreateDocumentInput {
                    course_id: course.id.clone(),
                    title: "高数讲义".into(),
                    file_path: "C:/tmp/hs.pdf".into(),
                    file_type: Some("pdf".into()),
                    page_count: Some(40),
                },
            )?;
            let card = flashcards::create_flashcard(
                conn,
                &CreateFlashcardInput {
                    course_id: course.id.clone(),
                    note_id: None,
                    excerpt_id: None,
                    front_md: "重要极限是什么？".into(),
                    back_md: "lim sin x / x = 1".into(),
                    source_type: Some("manual".into()),
                    tags: None,
                },
            )?;
            Ok((course.id, doc.id, card.id))
        })
        .unwrap()
    }

    #[test]
    fn task_lifecycle_writes_note_and_cards() {
        let db = Database::open_in_memory().unwrap();
        let (course_id, doc_id, card_id) = seed(&db);

        let task = db
            .with_conn(|conn| {
                create_task(
                    conn,
                    &CreateHarnessTaskInput {
                        course_id: None,
                        title: String::new(),
                        question_md: "求极限 lim sin x / x\n并说明理由".into(),
                        source_doc_id: Some(doc_id.clone()),
                        source_page: Some(12),
                        capture_path: Some("C:/tmp/clip.png".into()),
                        flashcard_ids: vec![card_id.clone()],
                        target_worker: None,
                    },
                )
            })
            .unwrap();
        // Course derived from the source document when course_id is omitted.
        assert_eq!(task.course_id.as_deref(), Some(course_id.as_str()));
        assert_eq!(task.title, "求极限 lim sin x / x");
        assert_eq!(task.status, "pending");
        assert_eq!(task.flashcards.len(), 1);
        assert_eq!(task.flashcards[0].front_md, "重要极限是什么？");

        // pending_tasks is non-destructive; claim_task moves pending -> running under a lease
        let open = db.with_conn(pending_tasks).unwrap();
        assert_eq!(open.len(), 1);
        assert_eq!(open[0].status, "pending");
        let claimed = db
            .with_conn(|conn| claim_task(conn, Some(&task.id), "test-harness", 900))
            .unwrap();
        assert_eq!(claimed.unwrap().status, "running");
        let listed = db.with_conn(|conn| list_tasks(conn, None)).unwrap();
        assert_eq!(listed[0].status, "running");

        // save note by folder name, page link appended
        let note = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        folder: Some("高等数学".into()),
                        title: "重要极限".into(),
                        markdown: "## 解答\n\n由夹逼准则可得极限为 1。".into(),
                        source_doc_id: None,
                        source_page: None,
                        task_id: Some(task.id.clone()),
                        note_id: None,
                        mode: None,
                    },
                )
            })
            .unwrap();
        assert_eq!(note.course_id, course_id);
        assert_eq!(note.document_id.as_deref(), Some(doc_id.as_str()));
        assert!(note
            .content_md
            .contains(&format!("来源：[[doc:{doc_id}#12|高数讲义 · 第 12 页]]")));

        // second save keeps a single source marker
        let second = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        folder: None,
                        title: "补充".into(),
                        markdown: "补充说明。".into(),
                        source_doc_id: Some(doc_id.clone()),
                        source_page: Some(12),
                        task_id: Some(task.id.clone()),
                        note_id: None,
                        mode: None,
                    },
                )
            })
            .unwrap();
        assert!(second.content_md.contains("来源：[[doc:"));

        // batch cards linked to task + note
        let cards = db
            .with_conn(|conn| {
                create_cards(
                    conn,
                    &CreateHarnessCardsInput {
                        folder: None,
                        task_id: Some(task.id.clone()),
                        cards: vec![
                            HarnessCardInput {
                                front_md: "lim sin x / x = ?".into(),
                                back_md: "1".into(),
                                tags: Some(vec!["极限".into()]),
                            },
                            HarnessCardInput {
                                front_md: "夹逼准则条件？".into(),
                                back_md: "两边夹中间".into(),
                                tags: None,
                            },
                        ],
                    },
                )
            })
            .unwrap();
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0].source_type, "qa");
        assert_eq!(cards[0].note_id.as_deref(), Some(second.id.as_str()));

        let done = db
            .with_conn(|conn| complete_task(conn, &task.id, Some("完成")))
            .unwrap();
        assert_eq!(done.status, "done");
        assert!(done.completed_at.is_some());
        let result = done.result.expect("result");
        assert_eq!(result.cards_created, 2);
        assert_eq!(result.card_ids.len(), 2);
        assert_eq!(result.note_id.as_deref(), Some(second.id.as_str()));
        assert_eq!(result.summary, "完成");
        assert_eq!(done.note_id.as_deref(), Some(second.id.as_str()));
    }

    #[test]
    fn empty_task_is_rejected_and_validation_holds() {
        let db = Database::open_in_memory().unwrap();
        let _ = seed(&db);
        let err = db
            .with_conn(|conn| {
                create_task(
                    conn,
                    &CreateHarnessTaskInput {
                        course_id: None,
                        title: "空任务".into(),
                        question_md: "   ".into(),
                        source_doc_id: None,
                        source_page: None,
                        capture_path: None,
                        flashcard_ids: vec![],
                        target_worker: None,
                    },
                )
            })
            .unwrap_err();
        assert!(err.to_string().contains("至少包含题目"));

        let err = db
            .with_conn(|conn| {
                create_task(
                    conn,
                    &CreateHarnessTaskInput {
                        source_doc_id: Some("no-such-doc".into()),
                        ..Default::default()
                    },
                )
            })
            .unwrap_err();
        assert!(err.to_string().contains("不存在或已删除"));

        let err = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        folder: Some("不存在的科目".into()),
                        title: "x".into(),
                        markdown: "正文".into(),
                        source_doc_id: None,
                        source_page: None,
                        task_id: None,
                        note_id: None,
                        mode: None,
                    },
                )
            })
            .unwrap_err();
        assert!(err.to_string().contains("找不到科目文件夹"));

        let err = db
            .with_conn(|conn| {
                create_cards(
                    conn,
                    &CreateHarnessCardsInput {
                        folder: None,
                        cards: vec![],
                        task_id: None,
                    },
                )
            })
            .unwrap_err();
        assert!(err.to_string().contains("cards 不能为空"));
    }

    #[test]
    fn cancel_and_page_context() {
        let db = Database::open_in_memory().unwrap();
        let (course_id, doc_id, _) = seed(&db);
        let task = db
            .with_conn(|conn| {
                create_task(
                    conn,
                    &CreateHarnessTaskInput {
                        course_id: Some(course_id.clone()),
                        title: "第 5 页错题".into(),
                        question_md: String::new(),
                        source_doc_id: Some(doc_id.clone()),
                        source_page: Some(5),
                        capture_path: Some("C:/tmp/clip-5.png".into()),
                        flashcard_ids: vec![],
                        target_worker: None,
                    },
                )
            })
            .unwrap();
        let ctx = db.with_conn(|conn| page_context(conn, &doc_id, 5)).unwrap();
        assert_eq!(ctx.doc_title, "高数讲义");
        assert_eq!(ctx.course_name.as_deref(), Some("高等数学"));
        assert_eq!(ctx.page, 5);
        assert_eq!(ctx.page_count, 40);
        assert_eq!(ctx.capture_path.as_deref(), Some("C:/tmp/clip-5.png"));
        assert_eq!(
            db.with_conn(|conn| find_capture(conn, &doc_id, 5)).unwrap().as_deref(),
            Some("C:/tmp/clip-5.png")
        );

        let canceled = db.with_conn(|conn| cancel_task(conn, &task.id)).unwrap();
        assert_eq!(canceled.status, "canceled");
        // canceled tasks are not handed out and cannot be completed
        assert!(db.with_conn(pending_tasks).unwrap().is_empty());
        let err = db
            .with_conn(|conn| complete_task(conn, &task.id, None))
            .unwrap_err();
        assert!(err.to_string().contains("已取消"));
        // but can still be deleted
        db.with_conn(|conn| delete_task(conn, &task.id)).unwrap();
        assert!(db.with_conn(|conn| get_task(conn, &task.id, false)).is_err());

        // failed tasks keep the reason and are excluded from the pending queue
        let task2 = db
            .with_conn(|conn| {
                create_task(
                    conn,
                    &CreateHarnessTaskInput {
                        course_id: Some(course_id.clone()),
                        title: "看不清".into(),
                        question_md: "题目".into(),
                        flashcard_ids: vec![],
                        ..Default::default()
                    },
                )
            })
            .unwrap();
        let failed = db
            .with_conn(|conn| fail_task(conn, &task2.id, "截图模糊"))
            .unwrap();
        assert_eq!(failed.status, "failed");
        assert_eq!(failed.error.as_deref(), Some("截图模糊"));
        assert!(db.with_conn(pending_tasks).unwrap().is_empty());
    }

    #[test]
    fn claim_lease_prevents_double_claim_and_expires() {
        let db = Database::open_in_memory().unwrap();
        let (course_id, _, _) = seed(&db);
        let t1 = db
            .with_conn(|conn| {
                create_task(conn, &CreateHarnessTaskInput {
                    course_id: Some(course_id.clone()),
                    question_md: "第一题".into(),
                    ..Default::default()
                })
            })
            .unwrap();
        let t2 = db
            .with_conn(|conn| {
                create_task(conn, &CreateHarnessTaskInput {
                    course_id: Some(course_id),
                    question_md: "第二题".into(),
                    ..Default::default()
                })
            })
            .unwrap();

        // Listing never claims, so both remain claimable.
        assert_eq!(db.with_conn(claimable_tasks).unwrap().len(), 2);

        // Auto-pick claims oldest first (t1); second auto-pick gets t2.
        let c1 = db.with_conn(|conn| claim_task(conn, None, "w1", 900)).unwrap().unwrap();
        assert_eq!(c1.id, t1.id);
        let c2 = db.with_conn(|conn| claim_task(conn, None, "w2", 900)).unwrap().unwrap();
        assert_eq!(c2.id, t2.id);
        assert!(db.with_conn(|conn| claim_task(conn, None, "w3", 900)).unwrap().is_none());
        assert!(db.with_conn(|conn| claim_task(conn, Some(&t1.id), "w3", 900)).unwrap().is_none());

        // Expired lease becomes claimable again by another worker.
        db.with_conn(|conn| {
            conn.execute(
                "UPDATE harness_tasks SET lease_expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?1",
                params![t1.id],
            )?;
            Ok(())
        })
        .unwrap();
        assert_eq!(db.with_conn(claimable_tasks).unwrap().len(), 1);
        let reclaimed = db.with_conn(|conn| claim_task(conn, Some(&t1.id), "w2", 900)).unwrap().unwrap();
        assert_eq!(reclaimed.status, "running");

        // Completing clears lease and makes the task unclaimable forever.
        db.with_conn(|conn| complete_task(conn, &t1.id, Some("ok"))).unwrap();
        assert!(db.with_conn(|conn| claim_task(conn, Some(&t1.id), "w3", 900)).unwrap().is_none());
    }

    #[test]
    fn save_note_append_preserves_original_and_history() {
        let db = Database::open_in_memory().unwrap();
        let (course_id, doc_id, _) = seed(&db);
        let task = db
            .with_conn(|conn| {
                create_task(
                    conn,
                    &CreateHarnessTaskInput {
                        course_id: Some(course_id.clone()),
                        title: "第 5 页追问".into(),
                        question_md: String::new(),
                        source_doc_id: Some(doc_id.clone()),
                        source_page: Some(5),
                        capture_path: None,
                        flashcard_ids: vec![],
                        target_worker: None,
                    },
                )
            })
            .unwrap();
        let original_md = format!(
            "![题目截图](noteforge-clip://clip-5.png)\n\n---\n来源：[[doc:{doc_id}#5|高数讲义 · 第 5 页]]"
        );
        let original = db
            .with_conn(|conn| {
                repo::create_note(
                    conn,
                    &CreateNoteInput {
                        course_id: course_id.clone(),
                        title: "高数讲义 · p.5 截图".into(),
                        content_md: original_md,
                        note_type: Some("note".into()),
                        tags: Some(vec!["截图".into()]),
                        document_id: Some(doc_id.clone()),
                        parent_id: None,
                    },
                )
            })
            .unwrap();

        // note_id without mode defaults to "append"
        let appended = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        folder: None,
                        title: String::new(),
                        markdown: "## 追问解答\n\n原图是 2x，不是 2。\n\n来源：[[doc:ignored#5|重复尾注]]".into(),
                        source_doc_id: None,
                        source_page: None,
                        task_id: Some(task.id.clone()),
                        note_id: Some(original.id.clone()),
                        mode: None,
                    },
                )
            })
            .unwrap();
        assert_eq!(appended.id, original.id);
        assert_eq!(appended.title, original.title);
        assert_eq!(appended.note_type, "note");
        assert_eq!(appended.tags, vec!["截图".to_string()]);
        assert!(appended.content_md.contains("noteforge-clip://clip-5.png"));
        assert!(appended.content_md.contains("原图是 2x，不是 2。"));
        assert!(appended.content_md.contains("\n\n---\n\n## 追问解答"));
        assert_eq!(appended.content_md.matches("来源：[[doc:").count(), 1);
        assert!(appended
            .content_md
            .ends_with(&format!("来源：[[doc:{doc_id}#5|高数讲义 · 第 5 页]]")));
        assert!(!appended.content_md.contains("重复尾注"));

        // repo::update_note snapshots the pre-append version into note_revisions
        let latest_revision: String = db
            .with_conn(|conn| {
                Ok(conn.query_row::<String, _, _>(
                    "SELECT content_md FROM note_revisions WHERE note_id = ?1
                      ORDER BY created_at DESC, rowid DESC LIMIT 1",
                    params![original.id],
                    |row| row.get(0),
                )?)
            })
            .unwrap();
        assert!(latest_revision.contains("noteforge-clip://clip-5.png"));
        assert!(!latest_revision.contains("原图是 2x，不是 2。"));

        // appended note is written back to the task
        let updated_task = db
            .with_conn(|conn| get_task(conn, &task.id, false))
            .unwrap();
        assert_eq!(updated_task.note_id.as_deref(), Some(original.id.as_str()));
        assert_eq!(
            updated_task.result.unwrap().note_title.as_deref(),
            Some(original.title.as_str())
        );

        // Explicit title updates only when non-empty
        let retitled = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        title: "截图 + 追问解答".into(),
                        markdown: "补充第二问。".into(),
                        note_id: Some(original.id.clone()),
                        mode: Some("append".into()),
                        ..Default::default()
                    },
                )
            })
            .unwrap();
        assert_eq!(retitled.title, "截图 + 追问解答");
        assert_eq!(retitled.note_type, "note");
        assert!(retitled.content_md.contains("原图是 2x，不是 2。"));
        assert!(retitled.content_md.contains("补充第二问。"));
        assert_eq!(retitled.content_md.matches("来源：[[doc:").count(), 1);
    }

    #[test]
    fn save_note_replace_overwrites_and_keeps_history() {
        let db = Database::open_in_memory().unwrap();
        let (course_id, doc_id, _) = seed(&db);
        let wrong = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        folder: Some("高等数学".into()),
                        title: "第 5 页解答".into(),
                        markdown: "错误解答：把 2x 抄成了 2。".into(),
                        source_doc_id: Some(doc_id.clone()),
                        source_page: Some(5),
                        note_id: None,
                        mode: None,
                        task_id: None,
                    },
                )
            })
            .unwrap();
        assert_eq!(wrong.note_type, "summary");

        let task = db
            .with_conn(|conn| {
                create_task(
                    conn,
                    &CreateHarnessTaskInput {
                        course_id: Some(course_id.clone()),
                        title: "勘误".into(),
                        question_md: String::new(),
                        source_doc_id: Some(doc_id.clone()),
                        source_page: Some(5),
                        flashcard_ids: vec![],
                        ..Default::default()
                    },
                )
            })
            .unwrap();

        let fixed = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        markdown: "勘误后：原式为 2x，因此系数为 2。".into(),
                        source_doc_id: Some(doc_id.clone()),
                        source_page: Some(5),
                        task_id: Some(task.id.clone()),
                        note_id: Some(wrong.id.clone()),
                        mode: Some("replace".into()),
                        ..Default::default()
                    },
                )
            })
            .unwrap();
        assert_eq!(fixed.id, wrong.id);
        assert_eq!(fixed.title, wrong.title);
        assert_eq!(fixed.note_type, "summary");
        assert!(!fixed.content_md.contains("错误解答"));
        assert!(fixed.content_md.contains("勘误后：原式为 2x"));
        assert_eq!(fixed.content_md.matches("来源：[[doc:").count(), 1);
        assert!(fixed
            .content_md
            .ends_with(&format!("来源：[[doc:{doc_id}#5|高数讲义 · 第 5 页]]")));

        let old_version: String = db
            .with_conn(|conn| {
                Ok(conn.query_row::<String, _, _>(
                    "SELECT content_md FROM note_revisions WHERE note_id = ?1
                      ORDER BY created_at DESC, rowid DESC LIMIT 1",
                    params![wrong.id],
                    |row| row.get(0),
                )?)
            })
            .unwrap();
        assert!(old_version.contains("错误解答：把 2x 抄成了 2。"));

        let updated_task = db
            .with_conn(|conn| get_task(conn, &task.id, false))
            .unwrap();
        assert_eq!(updated_task.note_id.as_deref(), Some(wrong.id.as_str()));
    }

    #[test]
    fn save_note_rejects_invalid_mode_and_missing_target() {
        let db = Database::open_in_memory().unwrap();
        let _ = seed(&db);
        for note_id in [None, Some("no-such-note".to_string())] {
            let err = db
                .with_conn(|conn| {
                    save_note(
                        conn,
                        &SaveHarnessNoteInput {
                            markdown: "正文".into(),
                            note_id,
                            mode: Some("upsert".into()),
                            ..Default::default()
                        },
                    )
                })
                .unwrap_err();
            assert!(matches!(err, AppError::Validation(_)));
            assert!(err.to_string().contains("不支持的笔记写入模式"));
        }

        let err = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        markdown: "正文".into(),
                        note_id: Some("no-such-note".into()),
                        ..Default::default()
                    },
                )
            })
            .unwrap_err();
        assert!(err.to_string().contains("不存在或已删除"));

        // mode = "create" with a note_id still creates a fresh note
        let created = db
            .with_conn(|conn| {
                save_note(
                    conn,
                    &SaveHarnessNoteInput {
                        markdown: "新建正文".into(),
                        note_id: Some("no-such-note".into()),
                        mode: Some("create".into()),
                        ..Default::default()
                    },
                )
            })
            .unwrap();
        assert_ne!(created.id, "no-such-note");
        assert_eq!(created.content_md, "新建正文");
    }

    #[test]
    fn page_context_returns_existing_notes_for_page() {
        let db = Database::open_in_memory().unwrap();
        let (course_id, doc_id, _) = seed(&db);
        let link_note = db
            .with_conn(|conn| {
                repo::create_note(
                    conn,
                    &CreateNoteInput {
                        course_id: course_id.clone(),
                        title: "讲义摘录".into(),
                        content_md: format!("题目\n\n来源：[[doc:{doc_id}#7|高数讲义 · 第 7 页]]"),
                        note_type: Some("note".into()),
                        tags: None,
                        document_id: Some(doc_id.clone()),
                        parent_id: None,
                    },
                )
            })
            .unwrap();
        let p_title_note = db
            .with_conn(|conn| {
                repo::create_note(
                    conn,
                    &CreateNoteInput {
                        course_id: course_id.clone(),
                        title: "高数讲义 · p.7 笔记".into(),
                        content_md: "![截图](noteforge-clip://clip-7.png)".into(),
                        note_type: Some("note".into()),
                        tags: None,
                        document_id: Some(doc_id.clone()),
                        parent_id: None,
                    },
                )
            })
            .unwrap();
        let cn_title_note = db
            .with_conn(|conn| {
                repo::create_note(
                    conn,
                    &CreateNoteInput {
                        course_id: course_id.clone(),
                        title: "第 7 页解答".into(),
                        content_md: "解答".into(),
                        note_type: Some("summary".into()),
                        tags: None,
                        document_id: Some(doc_id.clone()),
                        parent_id: None,
                    },
                )
            })
            .unwrap();
        let other_page = db
            .with_conn(|conn| {
                repo::create_note(
                    conn,
                    &CreateNoteInput {
                        course_id: course_id.clone(),
                        title: "第 8 页解答".into(),
                        content_md: format!("来源：[[doc:{doc_id}#8|高数讲义 · 第 8 页]]"),
                        note_type: Some("summary".into()),
                        tags: None,
                        document_id: Some(doc_id.clone()),
                        parent_id: None,
                    },
                )
            })
            .unwrap();
        let deleted_note = db
            .with_conn(|conn| {
                repo::create_note(
                    conn,
                    &CreateNoteInput {
                        course_id,
                        title: "第 7 页已删除".into(),
                        content_md: "旧解答".into(),
                        note_type: Some("summary".into()),
                        tags: None,
                        document_id: Some(doc_id.clone()),
                        parent_id: None,
                    },
                )
            })
            .unwrap();
        db.with_conn(|conn| repo::delete_note(conn, &deleted_note.id))
            .unwrap();

        let ctx = db.with_conn(|conn| page_context(conn, &doc_id, 7)).unwrap();
        let ids: Vec<&str> = ctx.existing_notes.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(ids.len(), 3);
        assert!(ids.contains(&link_note.id.as_str()));
        assert!(ids.contains(&p_title_note.id.as_str()));
        assert!(ids.contains(&cn_title_note.id.as_str()));
        assert!(!ids.contains(&other_page.id.as_str()));
        assert!(!ids.contains(&deleted_note.id.as_str()));
        let summary = ctx
            .existing_notes
            .iter()
            .find(|n| n.id == cn_title_note.id)
            .unwrap();
        assert_eq!(summary.title, "第 7 页解答");
        assert_eq!(summary.note_type, "summary");
        assert!(!summary.updated_at.is_empty());
    }

    #[test]
    fn failure_category_is_structured_and_retry_is_bounded() {
        assert_eq!(classify_failure_reason("电脑未开机，请先启动电脑"), "computer_off");
        assert_eq!(classify_failure_reason("API 额度不足"), "quota");
        assert_eq!(classify_failure_reason("network timeout while calling model"), "offline");
        assert_eq!(classify_failure_reason("截图模糊，无法解析题目"), "parse");
        assert_eq!(classify_failure_reason("未知错误"), "other");

        let db = Database::open_in_memory().unwrap();
        let (course_id, _, _) = seed(&db);
        let task = db
            .with_conn(|conn| {
                create_task(
                    conn,
                    &CreateHarnessTaskInput {
                        course_id: Some(course_id.clone()),
                        title: "错题重试".into(),
                        question_md: "求导".into(),
                        ..Default::default()
                    },
                )
            })
            .unwrap();
        let failed = db
            .with_conn(|conn| fail_task(conn, &task.id, "电脑未开机"))
            .unwrap();
        assert_eq!(failed.failure_category.as_deref(), Some("computer_off"));

        // Retry resets state, increments counter, clears error/category.
        let retried = db.with_conn(|conn| retry_task(conn, &task.id)).unwrap();
        assert_eq!(retried.status, "pending");
        assert_eq!(retried.retry_count, 1);
        assert!(retried.error.is_none());
        assert!(retried.failure_category.is_none());
        assert!(db.with_conn(pending_tasks).unwrap().iter().any(|t| t.id == task.id));

        // Pending/running tasks cannot be retried.
        let err = db.with_conn(|conn| retry_task(conn, &task.id)).unwrap_err();
        assert!(err.to_string().contains("失败或已取消"));

        // Bounded by MAX_TASK_RETRIES.
        for _ in 0..2 {
            db.with_conn(|conn| fail_task(conn, &task.id, "网络超时")).unwrap();
            db.with_conn(|conn| retry_task(conn, &task.id)).unwrap();
        }
        db.with_conn(|conn| fail_task(conn, &task.id, "额度不足")).unwrap();
        let err = db.with_conn(|conn| retry_task(conn, &task.id)).unwrap_err();
        assert!(err.to_string().contains("3 次"));
    }
}
