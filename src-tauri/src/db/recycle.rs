use std::path::Path;

use chrono::{Duration, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension};

use crate::error::{AppError, AppResult};
use crate::models::{RecycleBinView, RecycleItem};

use super::repo::{self, in_savepoint, now_iso};

pub const RETENTION_SETTING_KEY: &str = "recycle_retention_days";
pub const DEFAULT_RETENTION_DAYS: i64 = 30;

/// Mirrors the Kotlin `docId.replace(Regex("[^a-zA-Z0-9_-]"), "_")` naming used
/// by the Android native ink canvas, plus the same sanitisation Rust uses for
/// cached file names. Kept ASCII-only so desktop and Android agree.
fn safe_doc_id(id: &str) -> String {
    id.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// Captures the on-disk files owned by a document (or all documents of a course)
/// BEFORE their database rows are deleted, so purging can release both the
/// imported library copy and Android native handwriting JSON files.
fn collect_document_artifacts(
    conn: &Connection,
    kind: &str,
    id: &str,
) -> AppResult<Vec<(String, String)>> {
    let mut artifacts = Vec::new();
    match kind {
        "document" => {
            let mut stmt = conn.prepare(
                "SELECT id, file_path FROM documents WHERE id = ?1 AND deleted_at IS NOT NULL",
            )?;
            let rows = stmt.query_map(params![id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            for row in rows {
                artifacts.push(row?);
            }
        }
        "course" => {
            let mut stmt =
                conn.prepare("SELECT id, file_path FROM documents WHERE course_id = ?1")?;
            let rows = stmt.query_map(params![id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            for row in rows {
                artifacts.push(row?);
            }
        }
        _ => {}
    }
    Ok(artifacts)
}

/// Best-effort removal of orphaned document files. Only deletes files inside
/// our own `<data_dir>/library` directory (never arbitrary user paths), and
/// removes native handwriting JSON files whose doc-id prefix matches.
pub fn cleanup_document_artifacts(data_dir: &Path, artifacts: &[(String, String)]) {
    if artifacts.is_empty() {
        return;
    }
    let library_dir = data_dir.join("library");
    for (_doc_id, raw_path) in artifacts {
        if raw_path.starts_with("scratch://") {
            continue;
        }
        let path = Path::new(raw_path);
        if !path.starts_with(&library_dir) {
            continue;
        }
        if let Ok(meta) = std::fs::symlink_metadata(path) {
            if meta.file_type().is_file() {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    let ink_dir = data_dir.join("noteforge_ink");
    let mut prefixes: Vec<String> = artifacts
        .iter()
        .map(|(doc_id, _)| format!("{}_", safe_doc_id(doc_id)))
        .collect();
    prefixes.sort();
    prefixes.dedup();
    if let Ok(entries) = std::fs::read_dir(&ink_dir) {
        for entry in entries.flatten() {
            let name_os = entry.file_name();
            let Some(name) = name_os.to_str() else {
                continue;
            };
            if !name.ends_with(".json") || !prefixes.iter().any(|p| name.starts_with(p)) {
                continue;
            }
            if entry
                .file_type()
                .map(|t| t.is_file())
                .unwrap_or(false)
            {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

fn get_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![key],
            |r| r.get(0),
        )
        .optional()?)
}

fn set_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now_iso()],
    )?;
    Ok(())
}

/// Retention days before soft-deleted items are purged automatically. `0` disables auto-purge.
pub fn get_retention_days(conn: &Connection) -> AppResult<i64> {
    let days = get_setting(conn, RETENTION_SETTING_KEY)?
        .and_then(|v| v.trim().parse::<i64>().ok())
        .unwrap_or(DEFAULT_RETENTION_DAYS)
        .clamp(0, 3650);
    Ok(days)
}

pub fn set_retention_days(conn: &Connection, days: i64) -> AppResult<i64> {
    if !(0..=3650).contains(&days) {
        return Err(AppError::Validation(
            "回收站保留天数必须在 0–3650 之间（0 表示永不自动清理）".into(),
        ));
    }
    set_setting(conn, RETENTION_SETTING_KEY, &days.to_string())?;
    Ok(days)
}

fn purge_course(conn: &Connection, id: &str) -> AppResult<()> {
    in_savepoint(conn, "sp_purge_course", |tx| {
        tx.execute(
            "DELETE FROM ai_messages
              WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE course_id = ?1)",
            params![id],
        )?;
        tx.execute("DELETE FROM ai_conversations WHERE course_id = ?1", params![id])?;
        // notes / documents / excerpts / annotations / relations / flashcards / review logs /
        // note_links / note_revisions all cascade via foreign keys.
        let changed = tx.execute(
            "DELETE FROM courses WHERE id = ?1 AND deleted_at IS NOT NULL",
            params![id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("课程 {id} 不在回收站中")));
        }
        Ok(())
    })
}

fn purge_note(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute(
        "DELETE FROM notes WHERE id = ?1 AND deleted_at IS NOT NULL",
        params![id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("笔记 {id} 不在回收站中")));
    }
    Ok(())
}

fn purge_document(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute(
        "DELETE FROM documents WHERE id = ?1 AND deleted_at IS NOT NULL",
        params![id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("文档 {id} 不在回收站中")));
    }
    Ok(())
}

fn purge_flashcard(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute(
        "DELETE FROM flashcards WHERE id = ?1 AND deleted_at IS NOT NULL",
        params![id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("闪卡 {id} 不在回收站中")));
    }
    Ok(())
}

/// NF-057: excerpts are soft-deleted by `delete_excerpt` and now flow through
/// the recycle bin like notes / cards / documents; purging removes the row for
/// good (the excerpt's owning document is already gone or alive independently).
fn purge_excerpt(conn: &Connection, id: &str) -> AppResult<()> {
    let changed = conn.execute(
        "DELETE FROM excerpts WHERE id = ?1 AND deleted_at IS NOT NULL",
        params![id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("摘录 {id} 不在回收站中")));
    }
    Ok(())
}

fn purge_by_kind(conn: &Connection, kind: &str, id: &str) -> AppResult<()> {
    match kind {
        "course" => purge_course(conn, id),
        "note" => purge_note(conn, id),
        "document" => purge_document(conn, id),
        "flashcard" => purge_flashcard(conn, id),
        "excerpt" => purge_excerpt(conn, id),
        other => Err(AppError::Validation(format!("未知的回收站项目类型：{other}"))),
    }
}

fn purge_by_kind_with_dir(
    conn: &Connection,
    kind: &str,
    id: &str,
    data_dir: Option<&Path>,
) -> AppResult<()> {
    let artifacts = if data_dir.is_some() {
        collect_document_artifacts(conn, kind, id)?
    } else {
        Vec::new()
    };
    purge_by_kind(conn, kind, id)?;
    if let Some(dir) = data_dir {
        cleanup_document_artifacts(dir, &artifacts);
    }
    Ok(())
}

/// Removes items that have been in the recycle bin longer than the configured retention.
/// Only top-level items are considered: children cascaded by a soft-deleted course are
/// removed together with their parent when the parent expires.
pub fn purge_expired(conn: &Connection) -> AppResult<usize> {
    purge_expired_with_dir(conn, None)
}

pub fn purge_expired_with_dir(conn: &Connection, data_dir: Option<&Path>) -> AppResult<usize> {
    let days = get_retention_days(conn)?;
    if days == 0 {
        return Ok(0);
    }
    let cutoff = (Utc::now() - Duration::days(days)).to_rfc3339_opts(SecondsFormat::Millis, true);
    let mut victims: Vec<(String, String)> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT 'course', id FROM courses WHERE deleted_at IS NOT NULL AND deleted_at < ?1
             UNION ALL
             SELECT 'note', n.id FROM notes n
               JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
              WHERE n.deleted_at IS NOT NULL AND n.deleted_at < ?1
             UNION ALL
             SELECT 'document', d.id FROM documents d
               JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
              WHERE d.deleted_at IS NOT NULL AND d.deleted_at < ?1
             UNION ALL
             SELECT 'flashcard', f.id FROM flashcards f
               JOIN courses c ON c.id = f.course_id AND c.deleted_at IS NULL
              WHERE f.deleted_at IS NOT NULL AND f.deleted_at < ?1
             UNION ALL
             SELECT 'excerpt', e.id FROM excerpts e
               JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
               JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
              WHERE e.deleted_at IS NOT NULL AND e.deleted_at < ?1",
        )?;
        let rows = stmt.query_map(params![cutoff], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?;
        for row in rows {
            victims.push(row?);
        }
    }
    let mut purged = 0usize;
    for (kind, id) in victims {
        if purge_by_kind_with_dir(conn, &kind, &id, data_dir).is_ok() {
            purged += 1;
        }
    }
    Ok(purged)
}

pub fn list_recycle_bin(conn: &Connection) -> AppResult<RecycleBinView> {
    list_recycle_bin_with_dir(conn, None)
}

pub fn list_recycle_bin_with_dir(
    conn: &Connection,
    data_dir: Option<&Path>,
) -> AppResult<RecycleBinView> {
    // Houseskeeping is best-effort; listing must still work even if a purge row fails.
    let _ = purge_expired_with_dir(conn, data_dir);
    let retention_days = get_retention_days(conn)?;

    let mut stmt = conn.prepare(
        "SELECT kind, id, title, subtitle, deleted_at FROM (
             SELECT 'course' AS kind, c.id AS id, c.name AS title,
                    CASE WHEN c.semester <> '' THEN c.semester ELSE '课程' END AS subtitle,
                    c.deleted_at AS deleted_at
               FROM courses c
              WHERE c.deleted_at IS NOT NULL
             UNION ALL
             SELECT 'note', n.id, n.title, c.name, n.deleted_at
               FROM notes n
               JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
              WHERE n.deleted_at IS NOT NULL
             UNION ALL
             SELECT 'document', d.id, d.title, c.name, d.deleted_at
               FROM documents d
               JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
              WHERE d.deleted_at IS NOT NULL
             UNION ALL
             SELECT 'flashcard', f.id,
                    CASE WHEN length(trim(f.front_md)) > 0
                         THEN substr(replace(f.front_md, char(10), ' '), 1, 80)
                         ELSE '（空白闪卡）' END,
                    c.name, f.deleted_at
               FROM flashcards f
               JOIN courses c ON c.id = f.course_id AND c.deleted_at IS NULL
              WHERE f.deleted_at IS NOT NULL
             UNION ALL
             SELECT 'excerpt', e.id,
                    CASE WHEN length(trim(coalesce(e.content_text, ''))) > 0
                         THEN substr(
                                replace(replace(replace(trim(e.content_text), char(10), ' '), char(13), ' '), '  ', ' '),
                                1, 80)
                         ELSE '（图片摘录）' END,
                    c.name || ' · 第 ' || e.page_number || ' 页',
                    e.deleted_at
               FROM excerpts e
               JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
               JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
              WHERE e.deleted_at IS NOT NULL
         )
         ORDER BY deleted_at DESC
         LIMIT 500",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(RecycleItem {
            kind: r.get(0)?,
            id: r.get(1)?,
            title: r.get(2)?,
            subtitle: r.get(3)?,
            deleted_at: r.get(4)?,
        })
    })?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(RecycleBinView { retention_days, items })
}

pub fn restore_item(conn: &Connection, kind: &str, id: &str) -> AppResult<()> {
    match kind {
        "course" => {
            repo::restore_course(conn, id)?;
            Ok(())
        }
        "note" => {
            repo::restore_note(conn, id)?;
            Ok(())
        }
        "document" => {
            super::documents::restore_document(conn, id)?;
            Ok(())
        }
        "flashcard" => {
            super::flashcards::restore_flashcard(conn, id)?;
            Ok(())
        }
        "excerpt" => {
            super::documents::restore_excerpt(conn, id)?;
            Ok(())
        }
        other => Err(AppError::Validation(format!("未知的回收站项目类型：{other}"))),
    }
}

pub fn purge_item(conn: &Connection, kind: &str, id: &str) -> AppResult<()> {
    purge_by_kind(conn, kind, id)
}

pub fn purge_item_with_dir(
    conn: &Connection,
    kind: &str,
    id: &str,
    data_dir: Option<&Path>,
) -> AppResult<()> {
    purge_by_kind_with_dir(conn, kind, id, data_dir)
}

pub fn empty_recycle_bin(conn: &Connection) -> AppResult<usize> {
    empty_recycle_bin_with_dir(conn, None)
}

pub fn empty_recycle_bin_with_dir(
    conn: &Connection,
    data_dir: Option<&Path>,
) -> AppResult<usize> {
    let items = list_recycle_bin_with_dir(conn, data_dir)?.items;
    let mut purged = 0usize;
    for item in items {
        if purge_by_kind_with_dir(conn, &item.kind, &item.id, data_dir).is_ok() {
            purged += 1;
        }
    }
    Ok(purged)
}