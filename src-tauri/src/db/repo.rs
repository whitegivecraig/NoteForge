use chrono::{SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::models::{
    Course, CreateCourseInput, CreateNoteInput, Note, NoteSearchHit, SeedResult, UpdateCourseInput,
    UpdateNoteInput, WorkspaceHit,
};

pub const COURSE_STATUSES: [&str; 3] = ["active", "exam_sprint", "archived"];
pub const NOTE_TYPES: [&str; 5] = ["note", "outline", "mistake", "summary", "handwriting"];

const MAX_TITLE_CHARS: usize = 200;
const MAX_CONTENT_BYTES: usize = 2_000_000;
const MAX_TAGS: usize = 20;
const MAX_TAG_CHARS: usize = 40;

pub fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn new_id() -> String {
    Uuid::new_v4().to_string()
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

fn clean_course_name(value: &str) -> AppResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("课程名称不能为空".into()));
    }
    if trimmed.chars().count() > 80 {
        return Err(AppError::Validation("课程名称不能超过 80 个字符".into()));
    }
    Ok(trimmed.to_string())
}

fn clean_semester(value: &str) -> AppResult<String> {
    let trimmed = value.trim();
    if trimmed.chars().count() > 40 {
        return Err(AppError::Validation("学期不能超过 40 个字符".into()));
    }
    Ok(trimmed.to_string())
}

fn clean_color(value: &str) -> AppResult<String> {
    let color = value.trim().to_ascii_lowercase();
    let valid = color.len() == 7
        && color.starts_with('#')
        && color[1..].chars().all(|ch| ch.is_ascii_hexdigit());
    if !valid {
        return Err(AppError::Validation(
            "课程颜色必须是 #RRGGBB 格式".into(),
        ));
    }
    Ok(color)
}

fn clean_status(value: &str) -> AppResult<String> {
    let status = value.trim();
    if COURSE_STATUSES.contains(&status) {
        Ok(status.to_string())
    } else {
        Err(AppError::Validation(format!(
            "课程状态必须是 {} 之一",
            COURSE_STATUSES.join(" / ")
        )))
    }
}

pub(crate) fn clean_title(value: &str) -> AppResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Ok("未命名笔记".to_string());
    }
    if trimmed.chars().count() > MAX_TITLE_CHARS {
        return Err(AppError::Validation(format!(
            "笔记标题不能超过 {MAX_TITLE_CHARS} 个字符"
        )));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn clean_content(value: &str) -> AppResult<String> {
    if value.len() > MAX_CONTENT_BYTES {
        return Err(AppError::Validation(format!(
            "笔记正文不能超过 {} MB",
            MAX_CONTENT_BYTES / 1_000_000
        )));
    }
    Ok(value.to_string())
}

pub(crate) fn clean_note_type(value: &str) -> AppResult<String> {
    let note_type = value.trim();
    if NOTE_TYPES.contains(&note_type) {
        Ok(note_type.to_string())
    } else {
        Err(AppError::Validation(format!(
            "笔记类型必须是 {} 之一",
            NOTE_TYPES.join(" / ")
        )))
    }
}

pub(crate) fn normalize_tags(tags: Vec<String>) -> AppResult<Vec<String>> {
    let mut normalized: Vec<String> = Vec::new();
    for raw in tags {
        let tag = raw.trim().trim_start_matches('#').trim().to_string();
        if tag.is_empty() {
            continue;
        }
        if tag.chars().count() > MAX_TAG_CHARS {
            return Err(AppError::Validation(format!(
                "单个标签不能超过 {MAX_TAG_CHARS} 个字符"
            )));
        }
        if !normalized.contains(&tag) {
            normalized.push(tag);
        }
    }
    if normalized.len() > MAX_TAGS {
        return Err(AppError::Validation(format!(
            "一篇笔记最多添加 {MAX_TAGS} 个标签"
        )));
    }
    Ok(normalized)
}

pub(crate) fn tags_to_json(tags: &[String]) -> String {
    serde_json::to_string(tags).unwrap_or_else(|_| "[]".to_string())
}

pub(crate) fn parse_tags(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------

const COURSE_SELECT: &str = "SELECT c.id, c.name, c.semester, c.color, c.status, c.sort_order,
        c.created_at, c.updated_at, c.deleted_at,
        (SELECT COUNT(*) FROM notes n
          WHERE n.course_id = c.id AND n.deleted_at IS NULL) AS note_count,
        c.exam_date
   FROM courses c";

fn map_course(row: &Row<'_>) -> rusqlite::Result<Course> {
    Ok(Course {
        id: row.get(0)?,
        name: row.get(1)?,
        semester: row.get(2)?,
        color: row.get(3)?,
        status: row.get(4)?,
        sort_order: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        deleted_at: row.get(8)?,
        note_count: row.get(9)?,
        exam_date: row.get(10)?,
    })
}

const NOTE_SELECT: &str = "SELECT n.id, n.course_id, n.document_id, n.parent_id, n.title,
        n.content_md, n.content_json, n.note_type, n.tags, n.created_at, n.updated_at, n.deleted_at
   FROM notes n";

fn map_note(row: &Row<'_>) -> rusqlite::Result<Note> {
    let raw_tags: String = row.get(8)?;
    Ok(Note {
        id: row.get(0)?,
        course_id: row.get(1)?,
        document_id: row.get(2)?,
        parent_id: row.get(3)?,
        title: row.get(4)?,
        content_md: row.get(5)?,
        content_json: row.get(6)?,
        note_type: row.get(7)?,
        tags: parse_tags(&raw_tags),
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        deleted_at: row.get(11)?,
    })
}

// ---------------------------------------------------------------------------
// Courses
// ---------------------------------------------------------------------------

pub fn get_course(conn: &Connection, id: &str) -> AppResult<Course> {
    let sql = format!("{COURSE_SELECT} WHERE c.id = ?1 AND c.deleted_at IS NULL");
    conn.query_row(&sql, params![id], map_course)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("课程 {id} 不存在或已删除")))
}

pub fn list_courses(conn: &Connection) -> AppResult<Vec<Course>> {
    let sql = format!(
        "{COURSE_SELECT} WHERE c.deleted_at IS NULL ORDER BY c.sort_order ASC, c.created_at ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], map_course)?;
    let mut courses = Vec::new();
    for row in rows {
        courses.push(row?);
    }
    Ok(courses)
}

pub fn create_course(conn: &Connection, input: &CreateCourseInput) -> AppResult<Course> {
    let name = clean_course_name(&input.name)?;
    let semester = clean_semester(&input.semester)?;
    let color = match &input.color {
        Some(color) => clean_color(color)?,
        None => "#3d5d82".to_string(),
    };
    let status = match &input.status {
        Some(status) => clean_status(status)?,
        None => "active".to_string(),
    };

    let id = new_id();
    let now = now_iso();
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM courses WHERE deleted_at IS NULL",
        [],
        |row| row.get(0),
    )?;

    let exam_date = input
        .exam_date
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    conn.execute(
        "INSERT INTO courses (id, name, semester, color, status, exam_date, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
        params![id, name, semester, color, status, exam_date, sort_order, now],
    )?;

    get_course(conn, &id)
}

pub fn update_course(conn: &Connection, input: &UpdateCourseInput) -> AppResult<Course> {
    let current = get_course(conn, &input.id)?;

    let name = match &input.name {
        Some(value) => clean_course_name(value)?,
        None => current.name,
    };
    let semester = match &input.semester {
        Some(value) => clean_semester(value)?,
        None => current.semester,
    };
    let color = match &input.color {
        Some(value) => clean_color(value)?,
        None => current.color,
    };
    let status = match &input.status {
        Some(value) => clean_status(value)?,
        None => current.status,
    };
    let exam_date = match &input.exam_date {
        Some(value) => {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        None => current.exam_date,
    };
    let sort_order = input.sort_order.unwrap_or(current.sort_order);
    let now = now_iso();

    let changed = conn.execute(
        "UPDATE courses
            SET name = ?1, semester = ?2, color = ?3, status = ?4, exam_date = ?5, sort_order = ?6, updated_at = ?7
          WHERE id = ?8 AND deleted_at IS NULL",
        params![name, semester, color, status, exam_date, sort_order, now, input.id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("课程 {} 不存在或已删除", input.id)));
    }

    get_course(conn, &input.id)
}

pub(crate) fn in_savepoint<F>(conn: &Connection, name: &str, f: F) -> AppResult<()>
where
    F: FnOnce(&Connection) -> AppResult<()>,
{
    conn.execute_batch(&format!("SAVEPOINT {name}"))?;
    match f(conn) {
        Ok(()) => {
            conn.execute_batch(&format!("RELEASE SAVEPOINT {name}"))?;
            Ok(())
        }
        Err(err) => {
            let _ = conn.execute_batch(&format!(
                "ROLLBACK TO SAVEPOINT {name}; RELEASE SAVEPOINT {name}"
            ));
            Err(err)
        }
    }
}

/// Soft-deletes a course and cascades soft-deletion to its notes, documents,
/// excerpts, annotations, note links, flashcards, review logs, and AI
/// conversations/messages so no active orphan rows remain.
pub fn delete_course(conn: &Connection, id: &str) -> AppResult<()> {
    in_savepoint(conn, "sp_delete_course", |tx| {
        let now = now_iso();
        let changed = tx.execute(
            "UPDATE courses SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("课程 {id} 不存在或已删除")));
        }

        let cascade_queries = [
            "UPDATE ai_messages SET deleted_at = ?1, updated_at = ?1
              WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE course_id = ?2)
                AND deleted_at IS NULL",
            "UPDATE ai_conversations SET deleted_at = ?1, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at IS NULL",
            "UPDATE card_review_logs SET deleted_at = ?1, updated_at = ?1
              WHERE card_id IN (SELECT id FROM flashcards WHERE course_id = ?2)
                AND deleted_at IS NULL",
            "UPDATE flashcards SET deleted_at = ?1, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at IS NULL",
            "UPDATE note_links SET deleted_at = ?1, updated_at = ?1
              WHERE (source_note_id IN (SELECT id FROM notes WHERE course_id = ?2)
                     OR target_note_id IN (SELECT id FROM notes WHERE course_id = ?2))
                AND deleted_at IS NULL",
            "UPDATE notes SET deleted_at = ?1, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at IS NULL",
            "UPDATE annotations SET deleted_at = ?1, updated_at = ?1
              WHERE document_id IN (SELECT id FROM documents WHERE course_id = ?2)
                AND deleted_at IS NULL",
            "UPDATE excerpts SET deleted_at = ?1, updated_at = ?1
              WHERE document_id IN (SELECT id FROM documents WHERE course_id = ?2)
                AND deleted_at IS NULL",
            "UPDATE document_relations SET deleted_at = ?1, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at IS NULL",
            "UPDATE documents SET deleted_at = ?1, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at IS NULL",
        ];
        for sql in cascade_queries {
            tx.execute(sql, params![now, id])?;
        }
        Ok(())
    })
}

pub fn restore_course(conn: &Connection, id: &str) -> AppResult<Course> {
    in_savepoint(conn, "sp_restore_course", |tx| {
        let prev_deleted_at: Option<String> = tx
            .query_row(
                "SELECT deleted_at FROM courses WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let prev = prev_deleted_at
            .ok_or_else(|| AppError::NotFound(format!("课程 {id} 未处于已删除状态")))?;

        let now = now_iso();
        tx.execute(
            "UPDATE courses SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;

        let restore_queries = [
            "UPDATE documents SET deleted_at = NULL, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at = ?3",
            "UPDATE document_relations SET deleted_at = NULL, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at = ?3",
            "UPDATE excerpts SET deleted_at = NULL, updated_at = ?1
              WHERE document_id IN (SELECT id FROM documents WHERE course_id = ?2)
                AND deleted_at = ?3",
            "UPDATE annotations SET deleted_at = NULL, updated_at = ?1
              WHERE document_id IN (SELECT id FROM documents WHERE course_id = ?2)
                AND deleted_at = ?3",
            "UPDATE notes SET deleted_at = NULL, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at = ?3",
            "UPDATE note_links SET deleted_at = NULL, updated_at = ?1
              WHERE (source_note_id IN (SELECT id FROM notes WHERE course_id = ?2)
                     OR target_note_id IN (SELECT id FROM notes WHERE course_id = ?2))
                AND deleted_at = ?3",
            "UPDATE flashcards SET deleted_at = NULL, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at = ?3",
            "UPDATE card_review_logs SET deleted_at = NULL, updated_at = ?1
              WHERE card_id IN (SELECT id FROM flashcards WHERE course_id = ?2)
                AND deleted_at = ?3",
            "UPDATE ai_conversations SET deleted_at = NULL, updated_at = ?1
              WHERE course_id = ?2 AND deleted_at = ?3",
            "UPDATE ai_messages SET deleted_at = NULL, updated_at = ?1
              WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE course_id = ?2)
                AND deleted_at = ?3",
        ];
        for sql in restore_queries {
            tx.execute(sql, params![now, id, prev])?;
        }
        Ok(())
    })?;
    get_course(conn, id)
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

pub fn get_note(conn: &Connection, id: &str) -> AppResult<Note> {
    let sql = format!(
        "{NOTE_SELECT}
           JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
          WHERE n.id = ?1 AND n.deleted_at IS NULL"
    );
    conn.query_row(&sql, params![id], map_note)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("笔记 {id} 不存在或已删除")))
}

pub fn list_notes(
    conn: &Connection,
    course_id: Option<&str>,
    limit: Option<i64>,
) -> AppResult<Vec<Note>> {
    let limit = limit.unwrap_or(200).clamp(1, 500);
    let mut notes = Vec::new();

    match course_id {
        Some(course_id) => {
            let sql = format!(
                "{NOTE_SELECT}
                   JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
                  WHERE n.deleted_at IS NULL AND n.course_id = ?1
                  ORDER BY n.updated_at DESC, n.created_at DESC
                  LIMIT ?2"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![course_id, limit], map_note)?;
            for row in rows {
                notes.push(row?);
            }
        }
        None => {
            let sql = format!(
                "{NOTE_SELECT}
                   JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
                  WHERE n.deleted_at IS NULL
                  ORDER BY n.updated_at DESC, n.created_at DESC
                  LIMIT ?1"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map(params![limit], map_note)?;
            for row in rows {
                notes.push(row?);
            }
        }
    }

    Ok(notes)
}

fn extract_wikilink_titles(content_md: &str) -> Vec<String> {
    let mut titles = Vec::new();
    let mut rest = content_md;
    while let Some(start) = rest.find("[[") {
        let after_start = &rest[start + 2..];
        if let Some(end) = after_start.find("]]") {
            let raw = after_start[..end].trim();
            if !raw.is_empty() && !raw.contains('\n') && !titles.iter().any(|t| t == raw) {
                titles.push(raw.to_string());
            }
            rest = &after_start[end + 2..];
        } else {
            break;
        }
    }
    titles
}

pub(crate) fn sync_wikilinks(conn: &Connection, source_note_id: &str, content_md: &str) -> AppResult<()> {
    in_savepoint(conn, "sp_sync_wikilinks", |tx| {
        let now = now_iso();
        tx.execute(
            "UPDATE note_links SET deleted_at = ?1, updated_at = ?1
              WHERE source_note_id = ?2 AND link_type = 'wikilink' AND deleted_at IS NULL",
            params![now, source_note_id],
        )?;
        for title in extract_wikilink_titles(content_md) {
            let target_id: Option<String> = tx
                .query_row(
                    "SELECT id FROM notes
                      WHERE title = ?1 AND id <> ?2 AND deleted_at IS NULL
                      ORDER BY updated_at DESC
                      LIMIT 1",
                    params![title, source_note_id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(tid) = target_id {
                let link_id = new_id();
                tx.execute(
                    "INSERT INTO note_links (id, source_note_id, target_note_id, link_type, created_at, updated_at)
                     VALUES (?1, ?2, ?3, 'wikilink', ?4, ?4)",
                    params![link_id, source_note_id, tid, now],
                )?;
            }
        }
        Ok(())
    })
}

pub fn create_note(conn: &Connection, input: &CreateNoteInput) -> AppResult<Note> {
    // Ensures the course exists, is not deleted and validates the id format.
    get_course(conn, &input.course_id)?;

    let title = clean_title(&input.title)?;
    let content_md = clean_content(&input.content_md)?;
    let note_type = match &input.note_type {
        Some(value) => clean_note_type(value)?,
        None => "note".to_string(),
    };
    let tags = normalize_tags(input.tags.clone().unwrap_or_default())?;

    if let Some(document_id) = &input.document_id {
        let exists: Option<String> = conn
            .query_row(
                "SELECT id FROM documents
                  WHERE id = ?1 AND course_id = ?2 AND deleted_at IS NULL",
                params![document_id, input.course_id],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(AppError::Validation(
                "关联文档不存在或不属于当前课程".into(),
            ));
        }
    }

    if let Some(parent_id) = &input.parent_id {
        let exists: Option<String> = conn
            .query_row(
                "SELECT id FROM notes
                  WHERE id = ?1 AND course_id = ?2 AND deleted_at IS NULL",
                params![parent_id, input.course_id],
                |row| row.get(0),
            )
            .optional()?;
        if exists.is_none() {
            return Err(AppError::Validation(
                "父笔记不存在或不属于当前课程".into(),
            ));
        }
    }

    let id = new_id();
    let now = now_iso();
    let sort_order: i64 = conn.query_row(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM notes
          WHERE course_id = ?1 AND deleted_at IS NULL",
        params![input.course_id],
        |row| row.get(0),
    )?;

    conn.execute(
        "INSERT INTO notes
            (id, course_id, document_id, parent_id, title, content_md, note_type, tags, sort_order, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
        params![
            id,
            input.course_id,
            input.document_id,
            input.parent_id,
            title,
            content_md,
            note_type,
            tags_to_json(&tags),
            sort_order,
            now
        ],
    )?;

    sync_wikilinks(conn, &id, &content_md)?;
    let note = get_note(conn, &id)?;
    // Keep the initial version so "restore to original" works even before the first edit.
    if let Err(err) = super::history::record_note_revision(conn, &note, "create") {
        // Revision history must never block saving a note; surface it only as a log line.
        eprintln!("[noteforge] snapshot create failed for {}: {err}", note.id);
    }
    Ok(note)
}

pub fn update_note(conn: &Connection, input: &UpdateNoteInput) -> AppResult<Note> {
    let current = get_note(conn, &input.id)?;

    let title = match &input.title {
        Some(value) => clean_title(value)?,
        None => current.title.clone(),
    };
    let content_md = match &input.content_md {
        Some(value) => clean_content(value)?,
        None => current.content_md.clone(),
    };
    let note_type = match &input.note_type {
        Some(value) => clean_note_type(value)?,
        None => current.note_type.clone(),
    };
    let tags = match &input.tags {
        Some(value) => normalize_tags(value.clone())?,
        None => current.tags.clone(),
    };
    let now = now_iso();
    let changed_fields = title != current.title
        || content_md != current.content_md
        || note_type != current.note_type
        || tags != current.tags;

    in_savepoint(conn, "sp_update_note", |tx| {
        if changed_fields {
            // Snapshot the version being replaced before overwriting it.
            super::history::record_note_revision(tx, &current, "update")?;
        }
        let changed = tx.execute(
            "UPDATE notes
                SET title = ?1, content_md = ?2, note_type = ?3, tags = ?4, updated_at = ?5
              WHERE id = ?6 AND deleted_at IS NULL",
            params![title, content_md, note_type, tags_to_json(&tags), now, input.id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("笔记 {} 不存在或已删除", input.id)));
        }
        sync_wikilinks(tx, &input.id, &content_md)
    })?;
    get_note(conn, &input.id)
}

pub fn delete_note(conn: &Connection, id: &str) -> AppResult<()> {
    in_savepoint(conn, "sp_delete_note", |tx| {
        let now = now_iso();
        let changed = tx.execute(
            "UPDATE notes SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("笔记 {id} 不存在或已删除")));
        }
        // Keep child/back-reference foreign keys intact so `restore_note` can undo the
        // deletion completely (soft-deleted rows still satisfy foreign_keys = ON).
        tx.execute(
            "UPDATE note_links SET deleted_at = ?1, updated_at = ?1
              WHERE (source_note_id = ?2 OR target_note_id = ?2) AND deleted_at IS NULL",
            params![now, id],
        )?;
        Ok(())
    })
}

pub fn restore_note(conn: &Connection, id: &str) -> AppResult<Note> {
    in_savepoint(conn, "sp_restore_note", |tx| {
        let prev_deleted_at: Option<String> = tx
            .query_row(
                "SELECT deleted_at FROM notes WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let prev = prev_deleted_at
            .ok_or_else(|| AppError::NotFound(format!("笔记 {id} 未处于已删除状态")))?;

        let now = now_iso();
        tx.execute(
            "UPDATE notes SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE note_links SET deleted_at = NULL, updated_at = ?1
              WHERE (source_note_id = ?2 OR target_note_id = ?2) AND deleted_at = ?3",
            params![now, id, prev],
        )?;
        Ok(())
    })?;
    get_note(conn, id)
}

// ---------------------------------------------------------------------------
// Full-text search (FTS5 trigram + LIKE fallback for 1-2 character queries)
// ---------------------------------------------------------------------------

fn escape_like(query: &str) -> String {
    let mut escaped = String::with_capacity(query.len() + 8);
    for ch in query.chars() {
        match ch {
            '\\' | '%' | '_' => {
                escaped.push('\\');
                escaped.push(ch);
            }
            _ => escaped.push(ch),
        }
    }
    escaped
}

fn map_search_hit(row: &Row<'_>) -> rusqlite::Result<NoteSearchHit> {
    let note = map_note(row)?;
    let snippet: String = row.get(12)?;
    let rank: f64 = row.get(13)?;
    Ok(NoteSearchHit {
        note,
        snippet,
        score: -rank,
    })
}

pub fn search_notes(
    conn: &Connection,
    query: &str,
    course_id: Option<&str>,
    limit: Option<i64>,
) -> AppResult<Vec<NoteSearchHit>> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let terms: Vec<&str> = query.split_whitespace().collect();
    if terms.is_empty() {
        return Ok(Vec::new());
    }
    let limit = limit.unwrap_or(20).clamp(1, 50);
    let mut hits = Vec::new();

    if terms.iter().all(|term| term.chars().count() >= 3) {
        // Wrap each whitespace-separated term as an FTS5 phrase joined by spaces
        // (implicit AND) so operators like AND/OR/NOT stay plain text while
        // multi-keyword queries match across fields.
        let match_query = terms
            .iter()
            .map(|term| format!("\"{}\"", term.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(" ");
        let sql = "SELECT n.id, n.course_id, n.document_id, n.parent_id, n.title,
                          n.content_md, n.content_json, n.note_type, n.tags,
                          n.created_at, n.updated_at, n.deleted_at,
                          COALESCE(
                              NULLIF(snippet(notes_fts, 1, '⟦', '⟧', '…', 18), ''),
                              NULLIF(substr(n.content_md, 1, 180), ''),
                              n.title
                          ) AS snip,
                          bm25(notes_fts) AS rank
                     FROM notes_fts
                     JOIN notes n ON n.rowid = notes_fts.rowid
                     JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
                    WHERE notes_fts MATCH ?1
                      AND n.deleted_at IS NULL
                      AND (?2 IS NULL OR n.course_id = ?2)
                    ORDER BY rank, n.updated_at DESC
                    LIMIT ?3";
        let mut stmt = conn.prepare(sql)?;
        let rows = stmt.query_map(params![match_query, course_id, limit], map_search_hit)?;
        for row in rows {
            hits.push(row?);
        }
    }

    // Fall back to multi-term LIKE AND when any term is <3 chars or FTS5
    // produced no trigram match (e.g. punctuation-heavy terms).
    if hits.is_empty() {
        let mut sql = String::from(
            "SELECT n.id, n.course_id, n.document_id, n.parent_id, n.title,
                    n.content_md, n.content_json, n.note_type, n.tags,
                    n.created_at, n.updated_at, n.deleted_at,
                    COALESCE(NULLIF(substr(n.content_md, 1, 180), ''), n.title) AS snip,
                    0.0 AS rank
               FROM notes n
               JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
              WHERE n.deleted_at IS NULL
                AND (?1 IS NULL OR n.course_id = ?1)",
        );
        let mut values: Vec<rusqlite::types::Value> = Vec::with_capacity(terms.len() + 2);
        values.push(match course_id {
            Some(id) => rusqlite::types::Value::Text(id.to_string()),
            None => rusqlite::types::Value::Null,
        });
        for (idx, term) in terms.iter().enumerate() {
            let param_idx = idx + 2;
            sql.push_str(&format!(
                " AND (n.title LIKE ?{param_idx} ESCAPE '\\'
                       OR n.content_md LIKE ?{param_idx} ESCAPE '\\'
                       OR n.tags LIKE ?{param_idx} ESCAPE '\\')"
            ));
            values.push(rusqlite::types::Value::Text(format!("%{}%", escape_like(term))));
        }
        let limit_idx = terms.len() + 2;
        sql.push_str(&format!(" ORDER BY n.updated_at DESC LIMIT ?{limit_idx}"));
        values.push(rusqlite::types::Value::Integer(limit));

        let mut stmt = conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(values), map_search_hit)?;
        for row in rows {
            hits.push(row?);
        }
    }

    Ok(hits)
}

/// Workspace-wide search across the non-note material: flashcards, excerpts,
/// document titles and annotation comments. Notes keep their dedicated FTS5
/// path (`search_notes`); this one is a simple whole-query LIKE scan meant to
/// sit next to it in the Ctrl+K panel ("其他命中").
pub fn search_workspace(
    conn: &Connection,
    query: &str,
    course_id: Option<&str>,
    limit: Option<i64>,
) -> AppResult<Vec<WorkspaceHit>> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let limit = limit.unwrap_or(12).clamp(1, 50);
    let pattern = format!("%{}%", escape_like(query));
    let sql = "SELECT 'flashcard' AS kind, f.id, f.front_md AS title, f.back_md AS snippet,
                      f.course_id, c.name, NULL AS document_id, NULL AS page_number, f.updated_at AS updated_at
                 FROM flashcards f
                 JOIN courses c ON c.id = f.course_id AND c.deleted_at IS NULL
                WHERE f.deleted_at IS NULL
                  AND (?1 IS NULL OR f.course_id = ?1)
                  AND (f.front_md LIKE ?2 ESCAPE '\\' OR f.back_md LIKE ?2 ESCAPE '\\')
                UNION ALL
               SELECT 'excerpt', e.id, COALESCE(e.content_text, '图片摘录'), COALESCE(d.title, ''),
                      d.course_id, c.name, d.id, e.page_number, e.updated_at AS updated_at
                 FROM excerpts e
                 JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
                 JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
                WHERE e.deleted_at IS NULL
                  AND (?1 IS NULL OR d.course_id = ?1)
                  AND e.content_text LIKE ?2 ESCAPE '\\'
                UNION ALL
               SELECT 'document', d.id, d.title, d.file_type,
                      d.course_id, c.name, d.id, NULL, d.updated_at AS updated_at
                 FROM documents d
                 JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
                WHERE d.deleted_at IS NULL
                  AND (?1 IS NULL OR d.course_id = ?1)
                  AND d.title LIKE ?2 ESCAPE '\\'
                UNION ALL
               SELECT 'annotation', a.id, COALESCE(a.comment, '批注'), COALESCE(d.title, ''),
                      d.course_id, c.name, d.id, a.page_number, a.updated_at AS updated_at
                 FROM annotations a
                 JOIN documents d ON d.id = a.document_id AND d.deleted_at IS NULL
                 JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
                WHERE a.deleted_at IS NULL
                  AND a.comment IS NOT NULL
                  AND (?1 IS NULL OR d.course_id = ?1)
                  AND a.comment LIKE ?2 ESCAPE '\\'
                ORDER BY updated_at DESC
                LIMIT ?3";
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![course_id, pattern, limit], |row| {
        Ok(WorkspaceHit {
            kind: row.get(0)?,
            id: row.get(1)?,
            title: row.get(2)?,
            snippet: row.get(3)?,
            course_id: row.get(4)?,
            course_name: row.get(5)?,
            document_id: row.get(6)?,
            page_number: row.get(7)?,
            updated_at: row.get(8)?,
        })
    })?;
    let mut hits = Vec::new();
    for row in rows {
        hits.push(row?);
    }
    Ok(hits)
}

// ---------------------------------------------------------------------------
// Demo data (idempotent: only seeds an empty workspace)
// ---------------------------------------------------------------------------

pub fn seed_demo_data(conn: &Connection) -> AppResult<SeedResult> {
    let existing: i64 = conn.query_row(
        "SELECT COUNT(*) FROM courses WHERE deleted_at IS NULL",
        [],
        |row| row.get(0),
    )?;
    if existing > 0 {
        return Ok(SeedResult {
            seeded: false,
            courses: 0,
            notes: 0,
            message: "工作区已有课程，未重复写入示例数据".to_string(),
        });
    }

    let tx = conn.unchecked_transaction()?;

    let math = create_course(
        &tx,
        &CreateCourseInput {
            name: "高等数学（上）".into(),
            semester: "2026 秋季学期".into(),
            color: Some("#3d5d82".into()),
            status: Some("active".into()),
            exam_date: None,
        },
    )?;
    let ds = create_course(
        &tx,
        &CreateCourseInput {
            name: "数据结构".into(),
            semester: "2026 秋季学期".into(),
            color: Some("#c97d16".into()),
            status: Some("exam_sprint".into()),
            exam_date: None,
        },
    )?;

    let math_notes = [
        CreateNoteInput {
            course_id: math.id.clone(),
            title: "极限与连续：两个重要极限".into(),
            content_md: "两个重要极限是求极限的起点：\n\n1. lim(x→0) sin x / x = 1\n2. lim(x→∞) (1 + 1/x)^x = e\n\n==等价无穷小替换== 是化简极限的第一工具，但只能在乘除因子中直接替换。\n\n关联阅读：[[导数与微分]]".into(),
            note_type: Some("note".into()),
            tags: Some(vec!["极限".into(), "公式".into()]),
            document_id: None,
            parent_id: None,
        },
        CreateNoteInput {
            course_id: math.id.clone(),
            title: "导数与微分".into(),
            content_md: "导数刻画瞬时变化率：f'(x₀) = lim(Δx→0) [f(x₀+Δx) − f(x₀)] / Δx。\n\n几何意义是曲线在一点处的切线斜率；可导必连续，连续不一定可导。\n\n回看：[[极限与连续：两个重要极限]]".into(),
            note_type: Some("outline".into()),
            tags: Some(vec!["导数".into(), "大纲".into()]),
            document_id: None,
            parent_id: None,
        },
    ];

    let ds_notes = [CreateNoteInput {
        course_id: ds.id.clone(),
        title: "二叉树的四种遍历".into(),
        content_md: "前序：根 → 左 → 右\n中序：左 → 根 → 右\n后序：左 → 右 → 根\n层序：按层从左到右（借助队列）\n\n四种遍历的时间复杂度都是 O(n)，==递归栈深度== 等于树高。\n\n易错点：由前序 + 中序可以唯一确定一棵二叉树，但前序 + 后序不能。".into(),
        note_type: Some("note".into()),
        tags: Some(vec!["树".into(), "遍历".into(), "期末重点".into()]),
        document_id: None,
        parent_id: None,
    }];

    let mut note_count = 0usize;
    for note in math_notes.iter().chain(ds_notes.iter()) {
        create_note(&tx, note)?;
        note_count += 1;
    }

    tx.commit()?;

    Ok(SeedResult {
        seeded: true,
        courses: 2,
        notes: note_count,
        message: format!("已写入 2 门示例课程与 {note_count} 篇笔记"),
    })
}
