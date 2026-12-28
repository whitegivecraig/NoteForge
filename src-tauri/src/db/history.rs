use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::models::{Note, NoteRevision};

use super::repo::{self, clean_content, clean_note_type, clean_title, in_savepoint, normalize_tags, now_iso, parse_tags, tags_to_json};

/// Maximum number of snapshots kept per note. Older versions are pruned in FIFO order.
pub const MAX_REVISIONS_PER_NOTE: i64 = 30;

fn map_revision(row: &rusqlite::Row<'_>) -> rusqlite::Result<NoteRevision> {
    let raw_tags: String = row.get(6)?;
    Ok(NoteRevision {
        id: row.get(0)?,
        note_id: row.get(1)?,
        title: row.get(2)?,
        content_md: row.get(3)?,
        note_type: row.get(4)?,
        tags: parse_tags(&raw_tags),
        source: row.get(5)?,
        created_at: row.get(7)?,
    })
}

/// Inserts a snapshot of `note`'s editable fields and trims history beyond the cap.
pub fn record_note_revision(conn: &Connection, note: &Note, source: &str) -> AppResult<()> {
    // Skip identical consecutive snapshots (e.g. the "create" snapshot followed by the
    // first update's pre-change snapshot of the exact same content).
    let latest: Option<(String, String, String, String)> = conn
        .query_row(
            "SELECT title, content_md, note_type, tags_json
               FROM note_revisions
              WHERE note_id = ?1
              ORDER BY created_at DESC, rowid DESC
              LIMIT 1",
            params![note.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let tags_json = tags_to_json(&note.tags);
    if let Some((title, content_md, note_type, prev_tags)) = latest {
        if title == note.title
            && content_md == note.content_md
            && note_type == note.note_type
            && prev_tags == tags_json
        {
            return Ok(());
        }
    }
    let id = Uuid::new_v4().to_string();
    let now = now_iso();
    conn.execute(
        "INSERT INTO note_revisions
            (id, note_id, course_id, title, content_md, note_type, tags_json, source, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            id,
            note.id,
            note.course_id,
            note.title,
            note.content_md,
            note.note_type,
            tags_json,
            source,
            now
        ],
    )?;
    conn.execute(
        "DELETE FROM note_revisions
          WHERE note_id = ?1
            AND id NOT IN (
                SELECT id FROM note_revisions
                 WHERE note_id = ?1
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT ?2
            )",
        params![note.id, MAX_REVISIONS_PER_NOTE],
    )?;
    Ok(())
}

/// Newest-first list of a note's snapshots. Soft-deleted notes are still listed so
/// history remains inspectable before a hard purge.
pub fn list_note_revisions(conn: &Connection, note_id: &str) -> AppResult<Vec<NoteRevision>> {
    let exists: Option<String> = conn
        .query_row("SELECT id FROM notes WHERE id = ?1", params![note_id], |r| r.get(0))
        .optional()?;
    if exists.is_none() {
        return Err(AppError::NotFound(format!("笔记 {note_id} 不存在")));
    }
    let mut stmt = conn.prepare(
        "SELECT id, note_id, title, content_md, note_type, source, tags_json, created_at
           FROM note_revisions
          WHERE note_id = ?1
          ORDER BY created_at DESC, rowid DESC",
    )?;
    let rows = stmt.query_map(params![note_id], map_revision)?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

/// Restores a snapshot into the live note. The version being replaced is snapshotted
/// first (source = "restore") so a restore itself can be undone from history.
pub fn restore_note_revision(conn: &Connection, revision_id: &str) -> AppResult<Note> {
    let revision = conn
        .query_row(
            "SELECT id, note_id, title, content_md, note_type, source, tags_json, created_at
               FROM note_revisions WHERE id = ?1",
            params![revision_id],
            map_revision,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("历史版本 {revision_id} 不存在")))?;

    let current = repo::get_note(conn, &revision.note_id)?;
    let title = clean_title(&revision.title)?;
    let content_md = clean_content(&revision.content_md)?;
    let note_type = clean_note_type(&revision.note_type)?;
    let tags = normalize_tags(revision.tags.clone())?;
    let now = now_iso();

    in_savepoint(conn, "sp_restore_revision", |tx| {
        record_note_revision(tx, &current, "restore")?;
        tx.execute(
            "UPDATE notes
                SET title = ?1, content_md = ?2, note_type = ?3, tags = ?4, updated_at = ?5
              WHERE id = ?6 AND deleted_at IS NULL",
            params![title, content_md, note_type, tags_to_json(&tags), now, revision.note_id],
        )?;
        // Keep wikilink graph in sync with the restored body.
        repo::sync_wikilinks(tx, &revision.note_id, &content_md)
    })?;

    repo::get_note(conn, &revision.note_id)
}