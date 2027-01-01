use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};

use crate::db::migrations;
use crate::db::repo::{in_savepoint, now_iso};
use crate::error::AppResult;
use crate::models::{
    SyncAiConversationRow, SyncAiMessageRow, SyncAiProviderRow, SyncAnnotationRow, SyncBundle,
    SyncCardReviewLogRow, SyncCourseRow, SyncDeadlineRow, SyncDocumentRow, SyncExcerptRow,
    SyncFlashcardRow, SyncHarnessTaskRow, SyncKvRow, SyncMergeReport, SyncNoteRevisionRow,
    SyncNoteRow, SyncReadingArticleRow, SyncReadingTranslationRow, SyncStudyGoalRow,
};
use crate::secrets;

/// 逐行收集导出结果：单行读取/转换失败（典型是文本列里混进了非法 UTF-8 字节，
/// 或列类型与预期不符）只跳过这一行并记一条警告，而不是让整个同步包导出报错——
/// 否则一行坏数据就会把局域网 Hub 的 GET /noteforge/sync-bundle.json 打成 500，
/// 卡住所有设备（手机/平板）的同步。
fn collect_export_rows<T, F>(
    rows: rusqlite::MappedRows<'_, F>,
    table: &str,
    warnings: &mut Vec<String>,
) -> Vec<T>
where
    F: FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
{
    let mut out = Vec::new();
    let mut skipped = 0usize;
    let mut first_error = String::new();
    for row in rows {
        match row {
            Ok(value) => out.push(value),
            Err(err) => {
                if skipped == 0 {
                    first_error = err.to_string();
                }
                skipped += 1;
            }
        }
    }
    if skipped > 0 {
        let note = format!("{table}：跳过 {skipped} 行异常数据（{first_error}）");
        eprintln!("[noteforge-sync] 导出同步包时{note}");
        warnings.push(note);
    }
    out
}

pub fn export_sync_bundle(conn: &Connection, since: Option<&str>) -> AppResult<SyncBundle> {
    let since_filter = since.map(str::trim).filter(|s| !s.is_empty());
    let mut warnings: Vec<String> = Vec::new();

    let mut courses = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, name, semester, color, status, exam_date, sort_order, created_at, updated_at, deleted_at
           FROM courses
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        Ok(SyncCourseRow {
            id: r.get(0)?,
            name: r.get(1)?,
            semester: r.get(2)?,
            color: r.get(3)?,
            status: r.get(4)?,
            exam_date: r.get(5)?,
            sort_order: r.get(6)?,
            created_at: r.get(7)?,
            updated_at: r.get(8)?,
            deleted_at: r.get(9)?,
        })
    })?;
    courses.extend(collect_export_rows(rows, "courses", &mut warnings));

    let mut notes = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, course_id, document_id, parent_id, title, content_md, content_json,
                note_type, tags, created_at, updated_at, deleted_at
           FROM notes
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        Ok(SyncNoteRow {
            id: r.get(0)?,
            course_id: r.get(1)?,
            document_id: r.get(2)?,
            parent_id: r.get(3)?,
            title: r.get(4)?,
            content_md: r.get(5)?,
            content_json: r.get(6)?,
            note_type: r.get(7)?,
            tags: r.get(8)?,
            created_at: r.get(9)?,
            updated_at: r.get(10)?,
            deleted_at: r.get(11)?,
        })
    })?;
    notes.extend(collect_export_rows(rows, "notes", &mut warnings));

    let mut flashcards = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, course_id, note_id, excerpt_id, front_md, back_md, source_type, tags,
                state, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses,
                last_review, created_at, updated_at, deleted_at
           FROM flashcards
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        Ok(SyncFlashcardRow {
            id: r.get(0)?,
            course_id: r.get(1)?,
            note_id: r.get(2)?,
            excerpt_id: r.get(3)?,
            front_md: r.get(4)?,
            back_md: r.get(5)?,
            source_type: r.get(6)?,
            tags: r.get(7)?,
            state: r.get(8)?,
            due: r.get(9)?,
            stability: r.get(10)?,
            difficulty: r.get(11)?,
            elapsed_days: r.get(12)?,
            scheduled_days: r.get(13)?,
            reps: r.get(14)?,
            lapses: r.get(15)?,
            last_review: r.get(16)?,
            created_at: r.get(17)?,
            updated_at: r.get(18)?,
            deleted_at: r.get(19)?,
        })
    })?;
    flashcards.extend(collect_export_rows(rows, "flashcards", &mut warnings));

    let mut card_review_logs = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, card_id, rating, state, due, stability, difficulty, elapsed_days,
                last_elapsed_days, scheduled_days, review, duration_ms, created_at, updated_at, deleted_at
           FROM card_review_logs
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        Ok(SyncCardReviewLogRow {
            id: r.get(0)?,
            card_id: r.get(1)?,
            rating: r.get(2)?,
            state: r.get(3)?,
            due: r.get(4)?,
            stability: r.get(5)?,
            difficulty: r.get(6)?,
            elapsed_days: r.get(7)?,
            last_elapsed_days: r.get(8)?,
            scheduled_days: r.get(9)?,
            review: r.get(10)?,
            duration_ms: r.get(11)?,
            created_at: r.get(12)?,
            updated_at: r.get(13)?,
            deleted_at: r.get(14)?,
        })
    })?;
    card_review_logs.extend(collect_export_rows(rows, "card_review_logs", &mut warnings));

    let mut documents = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, course_id, title, file_path, file_type, page_count, file_hash, created_at, updated_at, deleted_at
           FROM documents
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        let file_path: String = r.get(3)?;
        let p = Path::new(&file_path);
        let in_library = p
            .parent()
            .and_then(|par| par.file_name())
            .and_then(|n| n.to_str())
            == Some("library");
        let library_file_name = if in_library {
            p.file_name().and_then(|n| n.to_str()).map(str::to_string)
        } else {
            None
        };
        Ok(SyncDocumentRow {
            id: r.get(0)?,
            course_id: r.get(1)?,
            title: r.get(2)?,
            file_path,
            library_file_name,
            file_hash: r.get(6)?,
            file_type: r.get(4)?,
            page_count: r.get(5)?,
            created_at: r.get(7)?,
            updated_at: r.get(8)?,
            deleted_at: r.get(9)?,
        })
    })?;
    documents.extend(collect_export_rows(rows, "documents", &mut warnings));

    let mut excerpts = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, document_id, page_number, excerpt_type, content_text, crop_image_path, rect_json, created_at, updated_at, deleted_at
           FROM excerpts
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        Ok(SyncExcerptRow {
            id: r.get(0)?,
            document_id: r.get(1)?,
            page_number: r.get(2)?,
            excerpt_type: r.get(3)?,
            // `content_text` is nullable in the schema (image_crop excerpts carry no
            // text); default to an empty string so legacy rows do not break export.
            content_text: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
            image_path: r.get(5)?,
            rect_json: r.get(6)?,
            created_at: r.get(7)?,
            updated_at: r.get(8)?,
            deleted_at: r.get(9)?,
        })
    })?;
    excerpts.extend(collect_export_rows(rows, "excerpts", &mut warnings));

    let mut annotations = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, document_id, page_number, anno_type, color, geometry_json, comment, created_at, updated_at, deleted_at
           FROM annotations
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        Ok(SyncAnnotationRow {
            id: r.get(0)?,
            document_id: r.get(1)?,
            page_number: r.get(2)?,
            anno_type: r.get(3)?,
            color: r.get(4)?,
            geometry_json: r.get(5)?,
            comment: r.get(6)?,
            created_at: r.get(7)?,
            updated_at: r.get(8)?,
            deleted_at: r.get(9)?,
        })
    })?;
    annotations.extend(collect_export_rows(rows, "annotations", &mut warnings));

    // Fill missing capture file names / SHA-256 hashes so receivers can pull
    // the task screenshot PNGs from the capture relay channel. 补全失败（例如某行
    // 截图路径含非法编码）只记警告，不阻断导出。
    if let Err(err) = crate::db::harness::ensure_capture_metadata(conn) {
        let note = format!("harness_tasks：截图元数据补全失败，已跳过（{err}）");
        eprintln!("[noteforge-sync] 导出同步包时{note}");
        warnings.push(note);
    }
    let mut harness_tasks = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, course_id, title, question_md, source_doc_id, source_page,
                capture_path, capture_file_name, capture_sha256, payload_json, result_json,
                status, error, note_id, claimed_by, lease_expires_at, target_worker, created_at, updated_at, completed_at,
                deleted_at
           FROM harness_tasks
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        Ok(SyncHarnessTaskRow {
            id: r.get(0)?,
            course_id: r.get(1)?,
            title: r.get(2)?,
            question_md: r.get(3)?,
            source_doc_id: r.get(4)?,
            source_page: r.get(5)?,
            capture_path: r.get(6)?,
            capture_file_name: r.get(7)?,
            capture_sha256: r.get(8)?,
            payload_json: r.get(9)?,
            result_json: r.get(10)?,
            status: r.get(11)?,
            error: r.get(12)?,
            note_id: r.get(13)?,
            claimed_by: r.get(14)?,
            lease_expires_at: r.get(15)?,
            target_worker: r.get(16)?,
            created_at: r.get(17)?,
            updated_at: r.get(18)?,
            completed_at: r.get(19)?,
            deleted_at: r.get(20)?,
        })
    })?;
    harness_tasks.extend(collect_export_rows(rows, "harness_tasks", &mut warnings));

    let mut deadlines = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, course_id, title, due_date, done, created_at, updated_at
           FROM deadlines
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let rows = stmt.query_map(params![since_filter], |r| {
        Ok(SyncDeadlineRow {
            id: r.get(0)?,
            course_id: r.get(1)?,
            title: r.get(2)?,
            due_date: r.get(3)?,
            done: r.get(4)?,
            created_at: r.get(5)?,
            updated_at: r.get(6)?,
        })
    })?;
    deadlines.extend(collect_export_rows(rows, "deadlines", &mut warnings));

    let db_path = connection_db_path(conn);
    let mut ai_providers = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, name, provider_type, base_url, model, extra_json, is_default,
                created_at, updated_at, deleted_at
           FROM ai_providers
          WHERE (?1 IS NULL OR updated_at >= ?1)
          ORDER BY updated_at ASC",
    )?;
    let provider_rows: Vec<SyncAiProviderRow> = collect_export_rows(
        stmt.query_map(params![since_filter], |r| {
            Ok(SyncAiProviderRow {
                id: r.get(0)?,
                name: r.get(1)?,
                provider_type: r.get(2)?,
                base_url: r.get(3)?,
                model: r.get(4)?,
                api_key: None,
                extra_json: r.get(5)?,
                is_default: r.get(6)?,
                created_at: r.get(7)?,
                updated_at: r.get(8)?,
                deleted_at: r.get(9)?,
            })
        })?,
        "ai_providers",
        &mut warnings,
    );
    for mut row in provider_rows {
        // API keys live in the per-device encrypted secret store; attach the
        // plaintext only for the wire so the peer can store it in its own store.
        if let Some(path) = db_path.as_deref() {
            if row.deleted_at.is_none() {
                row.api_key = secrets::get_provider_secret(path, &row.id).unwrap_or(None);
            }
        }
        ai_providers.push(row);
    }

    let mut reading_articles = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, title, content, source, cover_url, source_doc_id, source_page,
                    created_at, updated_at, deleted_at
               FROM reading_articles
              ORDER BY updated_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SyncReadingArticleRow {
                id: r.get(0)?,
                title: r.get(1)?,
                content: r.get(2)?,
                source: r.get(3)?,
                cover_url: r.get(4)?,
                source_doc_id: r.get(5)?,
                source_page: r.get(6)?,
                created_at: r.get(7)?,
                updated_at: r.get(8)?,
                deleted_at: r.get(9)?,
            })
        })?;
        reading_articles.extend(collect_export_rows(rows, "reading_articles", &mut warnings));
    }

    let mut reading_translations = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, article_id, text, created_at, updated_at, deleted_at
               FROM reading_translations
              ORDER BY updated_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SyncReadingTranslationRow {
                id: r.get(0)?,
                article_id: r.get(1)?,
                text: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
                deleted_at: r.get(5)?,
            })
        })?;
        reading_translations.extend(collect_export_rows(rows, "reading_translations", &mut warnings));
    }

    let mut study_goals = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, value, updated_at
               FROM study_goals
              ORDER BY updated_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SyncStudyGoalRow {
                id: r.get(0)?,
                value: r.get(1)?,
                updated_at: r.get(2)?,
            })
        })?;
        study_goals.extend(collect_export_rows(rows, "study_goals", &mut warnings));
    }

    let mut kv_states = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, value, updated_at
               FROM sync_kv
              ORDER BY updated_at ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SyncKvRow {
                id: r.get(0)?,
                value: r.get(1)?,
                updated_at: r.get(2)?,
            })
        })?;
        kv_states.extend(collect_export_rows(rows, "sync_kv", &mut warnings));
    }

    let mut ai_conversations = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, course_id, note_id, document_id, provider_id, title,
                    created_at, updated_at, deleted_at
               FROM ai_conversations
              ORDER BY updated_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SyncAiConversationRow {
                id: r.get(0)?,
                course_id: r.get(1)?,
                note_id: r.get(2)?,
                document_id: r.get(3)?,
                provider_id: r.get(4)?,
                title: r.get(5)?,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
                deleted_at: r.get(8)?,
            })
        })?;
        ai_conversations.extend(collect_export_rows(rows, "ai_conversations", &mut warnings));
    }

    let mut ai_messages = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, conversation_id, role, content_md, attachments_json,
                    created_at, updated_at, deleted_at
               FROM ai_messages
              ORDER BY updated_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SyncAiMessageRow {
                id: r.get(0)?,
                conversation_id: r.get(1)?,
                role: r.get(2)?,
                content_md: r.get(3)?,
                attachments_json: r.get(4)?,
                created_at: r.get(5)?,
                updated_at: r.get(6)?,
                deleted_at: r.get(7)?,
            })
        })?;
        ai_messages.extend(collect_export_rows(rows, "ai_messages", &mut warnings));
    }

    let mut note_revisions = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, note_id, course_id, title, content_md, note_type, tags_json, source, created_at
               FROM note_revisions
              ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SyncNoteRevisionRow {
                id: r.get(0)?,
                note_id: r.get(1)?,
                course_id: r.get(2)?,
                title: r.get(3)?,
                content_md: r.get(4)?,
                note_type: r.get(5)?,
                tags_json: r.get(6)?,
                source: r.get(7)?,
                created_at: r.get(8)?,
            })
        })?;
        note_revisions.extend(collect_export_rows(rows, "note_revisions", &mut warnings));
    }

    Ok(SyncBundle {
        schema_version: migrations::current_version(conn)?,
        exported_at: now_iso(),
        since: since_filter.map(str::to_string),
        courses,
        notes,
        flashcards,
        card_review_logs,
        documents,
        excerpts,
        annotations,
        harness_tasks,
        deadlines,
        ai_providers,
        reading_articles,
        reading_translations,
        study_goals,
        kv_states,
        ai_conversations,
        ai_messages,
        note_revisions,
        export_warnings: warnings,
    })
}

/// Resolves the main database file path from `PRAGMA database_list`
/// (`None` for in-memory test connections, where secrets are not persisted).
fn connection_db_path(conn: &Connection) -> Option<PathBuf> {
    let mut stmt = conn.prepare("PRAGMA database_list").ok()?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(2))
        .ok()?
        .filter_map(Result::ok)
        .find(|p| !p.trim().is_empty());
    rows.map(PathBuf::from)
}

/// Merges a remote sync bundle using Last-Write-Wins (LWW) on `updated_at`
/// while preserving `deleted_at` tombstones.
pub fn import_sync_bundle(conn: &Connection, bundle: &SyncBundle) -> AppResult<SyncMergeReport> {
    import_sync_bundle_with_library(conn, bundle, None)
}

pub fn import_sync_bundle_with_library(
    conn: &Connection,
    bundle: &SyncBundle,
    library_dir: Option<&Path>,
) -> AppResult<SyncMergeReport> {
    let mut report = SyncMergeReport {
        courses_inserted: 0,
        courses_updated: 0,
        notes_inserted: 0,
        notes_updated: 0,
        flashcards_inserted: 0,
        flashcards_updated: 0,
        review_logs_inserted: 0,
        harness_tasks_inserted: 0,
        harness_tasks_updated: 0,
        deadlines_inserted: 0,
        deadlines_updated: 0,
        skipped_older: 0,
        changed_rows: 0,
    };

    let db_path = connection_db_path(conn);
    // (provider_id, Some(key) to store, None to delete)
    let mut secret_actions: Vec<(String, Option<String>)> = Vec::new();
    in_savepoint(conn, "sp_import_sync", |tx| {
        // AI provider secrets are applied to the local encrypted store after the
        // savepoint commits (file writes are not rolled back with SQLite).
        secret_actions.clear();
        // Suppress v2 change-log triggers: imported rows are remote changes, not
        // new local writes. Reset before leaving the savepoint (and it rolls back
        // automatically on error).
        tx.execute(
            "UPDATE app_settings SET value = '1' WHERE key = 'sync_suppress'",
            [],
        )?;
        let rows_before = tx.total_changes();
        for c in &bundle.courses {
            let local_updated: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM courses WHERE id = ?1",
                    params![c.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_updated {
                None => {
                    tx.execute(
                        "INSERT INTO courses (id, name, semester, color, status, exam_date, sort_order, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                        params![
                            c.id, c.name, c.semester, c.color, c.status, c.exam_date, c.sort_order,
                            c.created_at, c.updated_at, c.deleted_at
                        ],
                    )?;
                    report.courses_inserted += 1;
                }
                Some(local_ts) if c.updated_at > local_ts => {
                    tx.execute(
                        "UPDATE courses
                            SET name = ?2, semester = ?3, color = ?4, status = ?5, exam_date = ?6,
                                sort_order = ?7, updated_at = ?8, deleted_at = ?9
                          WHERE id = ?1",
                        params![
                            c.id, c.name, c.semester, c.color, c.status, c.exam_date,
                            c.sort_order, c.updated_at, c.deleted_at
                        ],
                    )?;
                    report.courses_updated += 1;
                }
                Some(_) => report.skipped_older += 1,
            }
        }

        // Import order matters because foreign_keys = ON:
        // courses -> documents -> excerpts -> annotations -> notes -> flashcards -> review logs.
        for doc in &bundle.documents {
            if !row_exists(tx, "courses", &doc.course_id)? {
                report.skipped_older += 1;
                continue;
            }
            let resolved_path = resolve_document_path(library_dir, doc);
            let local_ts: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM documents WHERE id = ?1",
                    params![doc.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO documents (id, course_id, title, file_path, file_type, page_count, file_hash, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                        params![
                            doc.id, doc.course_id, doc.title, resolved_path, doc.file_type,
                            doc.page_count, doc.file_hash, doc.created_at, doc.updated_at, doc.deleted_at
                        ],
                    )?;
                }
                Some(ts) if doc.updated_at > ts => {
                    tx.execute(
                        "UPDATE documents
                            SET course_id = ?2, title = ?3, file_path = ?4, file_type = ?5,
                                page_count = ?6, file_hash = ?7, updated_at = ?8, deleted_at = ?9
                          WHERE id = ?1",
                        params![
                            doc.id, doc.course_id, doc.title, resolved_path, doc.file_type,
                            doc.page_count, doc.file_hash, doc.updated_at, doc.deleted_at
                        ],
                    )?;
                }
                Some(_) => {
                    // 附件校验值（file_hash）是本地从文件算出来、不进变更流的附属字段：
                    // 旧版合并只在 updated_at 变新时整行覆盖，导致别的设备（如 Android）
                    // 收到过元数据却永远没有哈希，点「下载」时报「没有附件校验值」。
                    // 这里在时间戳不更新时也把缺失的哈希补上（不改 updated_at，不触发回声）。
                    if let Some(hash) = doc.file_hash.as_deref().map(str::trim).filter(|h| !h.is_empty())
                    {
                        tx.execute(
                            "UPDATE documents SET file_hash = ?2
                              WHERE id = ?1 AND COALESCE(file_hash, '') = ''",
                            params![doc.id, hash],
                        )?;
                    }
                }
            }
        }

        for ex in &bundle.excerpts {
            if !row_exists(tx, "documents", &ex.document_id)? {
                continue;
            }
            // Older bundles lack rectJson -> default to a valid empty object; reject malformed
            // JSON so CHECK(json_valid(rect_json)) can never abort the whole merge.
            let rect_json = ex
                .rect_json
                .as_deref()
                .filter(|s| serde_json::from_str::<serde_json::Value>(s).is_ok())
                .unwrap_or("{}");
            let local_ts: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM excerpts WHERE id = ?1",
                    params![ex.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO excerpts (id, document_id, page_number, excerpt_type, content_text, crop_image_path, rect_json, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                        params![
                            ex.id, ex.document_id, ex.page_number, ex.excerpt_type, ex.content_text,
                            ex.image_path, rect_json, ex.created_at, ex.updated_at, ex.deleted_at
                        ],
                    )?;
                }
                Some(ts) if ex.updated_at > ts => {
                    tx.execute(
                        "UPDATE excerpts
                            SET page_number = ?2, excerpt_type = ?3, content_text = ?4,
                                crop_image_path = ?5, rect_json = ?6, updated_at = ?7, deleted_at = ?8
                          WHERE id = ?1",
                        params![
                            ex.id, ex.page_number, ex.excerpt_type, ex.content_text,
                            ex.image_path, rect_json, ex.updated_at, ex.deleted_at
                        ],
                    )?;
                }
                Some(_) => {}
            }
        }

        for anno in &bundle.annotations {
            if !row_exists(tx, "documents", &anno.document_id)? {
                continue;
            }
            let geometry_json = if serde_json::from_str::<serde_json::Value>(&anno.geometry_json).is_ok() {
                anno.geometry_json.clone()
            } else {
                "{}".to_string()
            };
            let local_ts: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM annotations WHERE id = ?1",
                    params![anno.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO annotations (id, document_id, page_number, anno_type, color, geometry_json, comment, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                        params![
                            anno.id, anno.document_id, anno.page_number, anno.anno_type, anno.color,
                            geometry_json, anno.comment,
                            anno.created_at, anno.updated_at, anno.deleted_at
                        ],
                    )?;
                }
                Some(ts) if anno.updated_at > ts => {
                    tx.execute(
                        "UPDATE annotations
                            SET page_number = ?2, anno_type = ?3, color = ?4,
                                geometry_json = ?5, comment = ?6, updated_at = ?7, deleted_at = ?8
                          WHERE id = ?1",
                        params![
                            anno.id, anno.page_number, anno.anno_type, anno.color,
                            geometry_json, anno.comment,
                            anno.updated_at, anno.deleted_at
                        ],
                    )?;
                }
                Some(_) => {}
            }
        }

        for n in &bundle.notes {
            if !row_exists(tx, "courses", &n.course_id)? {
                report.skipped_older += 1;
                continue;
            }
            let document_id: Option<String> = match n.document_id.as_deref() {
                Some(did) if row_exists(tx, "documents", did)? => Some(did.to_string()),
                _ => None,
            };
            let local_updated: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM notes WHERE id = ?1",
                    params![n.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_updated {
                None => {
                    tx.execute(
                        "INSERT INTO notes (id, course_id, document_id, parent_id, title, content_md, content_json,
                                            note_type, tags, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, NULL, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                        params![
                            n.id, n.course_id, document_id, n.title, n.content_md, n.content_json,
                            n.note_type, n.tags, n.created_at, n.updated_at, n.deleted_at
                        ],
                    )?;
                    report.notes_inserted += 1;
                }
                Some(local_ts) if n.updated_at > local_ts => {
                    tx.execute(
                        "UPDATE notes
                            SET course_id = ?2, document_id = ?3, title = ?4, content_md = ?5,
                                content_json = ?6, note_type = ?7, tags = ?8, updated_at = ?9,
                                deleted_at = ?10
                          WHERE id = ?1",
                        params![
                            n.id, n.course_id, document_id, n.title, n.content_md, n.content_json,
                            n.note_type, n.tags, n.updated_at, n.deleted_at
                        ],
                    )?;
                    report.notes_updated += 1;
                }
                Some(_) => report.skipped_older += 1,
            }
        }

        // Second pass: link parent_id now that every note in the bundle has been inserted.
        for n in &bundle.notes {
            let Some(parent_id) = n.parent_id.as_deref() else {
                continue;
            };
            if parent_id == n.id {
                continue;
            }
            let local_ts: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM notes WHERE id = ?1",
                    params![n.id],
                    |r| r.get(0),
                )
                .optional()?;
            let remote_is_current = local_ts
                .as_deref()
                .is_some_and(|ts| ts <= n.updated_at.as_str());
            if remote_is_current && row_exists(tx, "notes", parent_id)? {
                tx.execute(
                    "UPDATE notes SET parent_id = ?2 WHERE id = ?1",
                    params![n.id, parent_id],
                )?;
            }
        }

        for f in &bundle.flashcards {
            if !row_exists(tx, "courses", &f.course_id)? {
                report.skipped_older += 1;
                continue;
            }
            let note_id: Option<&str> = match f.note_id.as_deref() {
                Some(nid) if row_exists(tx, "notes", nid)? => Some(nid),
                _ => None,
            };
            let excerpt_id: Option<&str> = match f.excerpt_id.as_deref() {
                Some(eid) if row_exists(tx, "excerpts", eid)? => Some(eid),
                _ => None,
            };
            let local_updated: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM flashcards WHERE id = ?1",
                    params![f.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_updated {
                None => {
                    tx.execute(
                        "INSERT INTO flashcards (id, course_id, note_id, excerpt_id, front_md, back_md,
                                                 source_type, tags, state, due, stability, difficulty,
                                                 elapsed_days, scheduled_days, reps, lapses, last_review,
                                                 created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)",
                        params![
                            f.id, f.course_id, note_id, excerpt_id, f.front_md, f.back_md,
                            f.source_type, f.tags, f.state, f.due, f.stability, f.difficulty,
                            f.elapsed_days, f.scheduled_days, f.reps, f.lapses, f.last_review,
                            f.created_at, f.updated_at, f.deleted_at
                        ],
                    )?;
                    report.flashcards_inserted += 1;
                }
                Some(local_ts) if f.updated_at > local_ts => {
                    tx.execute(
                        "UPDATE flashcards
                            SET course_id = ?2, note_id = ?3, excerpt_id = ?4, front_md = ?5,
                                back_md = ?6, source_type = ?7, tags = ?8, state = ?9, due = ?10,
                                stability = ?11, difficulty = ?12, elapsed_days = ?13,
                                scheduled_days = ?14, reps = ?15, lapses = ?16, last_review = ?17,
                                updated_at = ?18, deleted_at = ?19
                          WHERE id = ?1",
                        params![
                            f.id, f.course_id, note_id, excerpt_id, f.front_md, f.back_md,
                            f.source_type, f.tags, f.state, f.due, f.stability, f.difficulty,
                            f.elapsed_days, f.scheduled_days, f.reps, f.lapses, f.last_review,
                            f.updated_at, f.deleted_at
                        ],
                    )?;
                    report.flashcards_updated += 1;
                }
                Some(_) => report.skipped_older += 1,
            }
        }

        for log in &bundle.card_review_logs {
            if !row_exists(tx, "flashcards", &log.card_id)? {
                report.skipped_older += 1;
                continue;
            }
            let exists: Option<String> = tx
                .query_row(
                    "SELECT id FROM card_review_logs WHERE id = ?1",
                    params![log.id],
                    |r| r.get(0),
                )
                .optional()?;
            if exists.is_none() {
                tx.execute(
                    "INSERT INTO card_review_logs (id, card_id, rating, state, due, stability, difficulty,
                                                   elapsed_days, last_elapsed_days, scheduled_days, review,
                                                   duration_ms, created_at, updated_at, deleted_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                    params![
                        log.id, log.card_id, log.rating, log.state, log.due, log.stability,
                        log.difficulty, log.elapsed_days, log.last_elapsed_days, log.scheduled_days,
                        log.review, log.duration_ms, log.created_at, log.updated_at, log.deleted_at
                    ],
                )?;
                report.review_logs_inserted += 1;
            }
        }

        for t in &bundle.harness_tasks {
            let course_id = match t.course_id.as_deref() {
                Some(cid) if row_exists(tx, "courses", cid)? => Some(cid),
                _ => None,
            };
            let local_ts: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM harness_tasks WHERE id = ?1",
                    params![t.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO harness_tasks (
                            id, course_id, title, question_md, source_doc_id, source_page,
                            capture_path, capture_file_name, capture_sha256, payload_json, result_json,
                            status, error, note_id, claimed_by, lease_expires_at, target_worker, created_at, updated_at, completed_at, deleted_at
                         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
                        params![
                            t.id, course_id, t.title, t.question_md, t.source_doc_id, t.source_page,
                            t.capture_path, t.capture_file_name, t.capture_sha256, t.payload_json, t.result_json,
                            t.status, t.error, t.note_id, t.claimed_by, t.lease_expires_at, t.target_worker,
                            t.created_at, t.updated_at, t.completed_at, t.deleted_at
                        ],
                    )?;
                    report.harness_tasks_inserted += 1;
                }
                Some(ts) if t.updated_at > ts => {
                    tx.execute(
                        "UPDATE harness_tasks
                            SET course_id = ?2, title = ?3, question_md = ?4, source_doc_id = ?5,
                                source_page = ?6, capture_path = ?7, capture_file_name = ?8,
                                capture_sha256 = ?9, payload_json = ?10, result_json = ?11,
                                status = ?12, error = ?13, note_id = ?14, claimed_by = ?15,
                                lease_expires_at = ?16, target_worker = ?17, updated_at = ?18, completed_at = ?19,
                                deleted_at = ?20
                          WHERE id = ?1",
                        params![
                            t.id, course_id, t.title, t.question_md, t.source_doc_id, t.source_page,
                            t.capture_path, t.capture_file_name, t.capture_sha256, t.payload_json, t.result_json,
                            t.status, t.error, t.note_id, t.claimed_by, t.lease_expires_at, t.target_worker,
                            t.updated_at, t.completed_at, t.deleted_at
                        ],
                    )?;
                    report.harness_tasks_updated += 1;
                }
                Some(_) => report.skipped_older += 1,
            }
        }

        // Deadlines (DDL checklist): LWW on updated_at. Older bundles have no
        // `deadlines` field at all; serde defaults it to an empty vector.
        for d in &bundle.deadlines {
            // course_id is nullable with ON DELETE SET NULL; if the referenced
            // course is not on this device yet, keep the DDL item but detach it
            // instead of letting the FK abort the whole merge.
            let course_id: Option<&str> = match d.course_id.as_deref() {
                Some(cid) if !cid.is_empty() && row_exists(tx, "courses", cid)? => Some(cid),
                _ => None,
            };
            let local_ts: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM deadlines WHERE id = ?1",
                    params![d.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO deadlines (id, course_id, title, due_date, done, created_at, updated_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                        params![
                            d.id, course_id, d.title, d.due_date, d.done, d.created_at, d.updated_at
                        ],
                    )?;
                    report.deadlines_inserted += 1;
                }
                Some(ts) if d.updated_at > ts => {
                    tx.execute(
                        "UPDATE deadlines
                            SET course_id = ?2, title = ?3, due_date = ?4, done = ?5, updated_at = ?6
                          WHERE id = ?1",
                        params![d.id, course_id, d.title, d.due_date, d.done, d.updated_at],
                    )?;
                    report.deadlines_updated += 1;
                }
                Some(_) => {}
            }
        }

        // AI providers (BYOK endpoints + keys): LWW on updated_at, same rules
        // as the other tables. The raw key travels in the bundle and is stored
        // in this device's own secret store after the merge commits.
        for p in &bundle.ai_providers {
            let local_ts: Option<(String, Option<String>)> = tx
                .query_row(
                    "SELECT updated_at, deleted_at FROM ai_providers WHERE id = ?1",
                    params![p.id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let incoming_key = p
                .api_key
                .as_deref()
                .map(str::trim)
                .filter(|k| !k.is_empty())
                .map(str::to_string);
            let masked_ref = incoming_key
                .as_deref()
                .map(|k| secrets::encode_key_ref(&secrets::mask_api_key(k)));
            let extra_json = if p.extra_json.trim().is_empty() {
                "{}"
            } else {
                p.extra_json.as_str()
            };
            let is_default = if p.is_default != 0 && p.deleted_at.is_none() { 1 } else { 0 };
            let accepted = match &local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO ai_providers (id, name, provider_type, base_url, model, api_key_ref,
                                                   extra_json, is_default, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                        params![
                            p.id, p.name, p.provider_type, p.base_url, p.model, masked_ref,
                            extra_json, is_default, p.created_at, p.updated_at, p.deleted_at
                        ],
                    )?;
                    true
                }
                Some((ts, _)) if p.updated_at > *ts => {
                    tx.execute(
                        "UPDATE ai_providers
                            SET name = ?2, provider_type = ?3, base_url = ?4, model = ?5,
                                api_key_ref = COALESCE(?6, api_key_ref), extra_json = ?7,
                                is_default = ?8, updated_at = ?9, deleted_at = ?10
                          WHERE id = ?1",
                        params![
                            p.id, p.name, p.provider_type, p.base_url, p.model, masked_ref,
                            extra_json, is_default, p.updated_at, p.deleted_at
                        ],
                    )?;
                    true
                }
                Some(_) => false,
            };
            if !accepted {
                continue;
            }
            if p.deleted_at.is_some() {
                secret_actions.push((p.id.clone(), None));
                continue;
            }
            if is_default == 1 {
                tx.execute(
                    "UPDATE ai_providers SET is_default = 0
                      WHERE id <> ?1 AND is_default <> 0 AND deleted_at IS NULL",
                    params![p.id],
                )?;
            }
            if let Some(key) = incoming_key {
                secret_actions.push((p.id.clone(), Some(key)));
            }
        }

        // 英文精读文章：LWW on updatedAt（毫秒整数）。新端首次同步即可拿到文章，
        // 且译文 key 里带文章 id，文章先落库后译文才能对应展示。
        for a in &bundle.reading_articles {
            let local_ts: Option<i64> = tx
                .query_row(
                    "SELECT updated_at FROM reading_articles WHERE id = ?1",
                    params![a.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO reading_articles
                            (id, title, content, source, cover_url, source_doc_id, source_page,
                             created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                        params![
                            a.id,
                            a.title,
                            a.content,
                            a.source,
                            a.cover_url,
                            a.source_doc_id,
                            a.source_page,
                            a.created_at,
                            a.updated_at,
                            a.deleted_at,
                        ],
                    )?;
                }
                Some(ts) if a.updated_at > ts => {
                    tx.execute(
                        "UPDATE reading_articles
                            SET title = ?2, content = ?3, source = ?4, cover_url = ?5,
                                source_doc_id = ?6, source_page = ?7, updated_at = ?8, deleted_at = ?9
                          WHERE id = ?1",
                        params![
                            a.id,
                            a.title,
                            a.content,
                            a.source,
                            a.cover_url,
                            a.source_doc_id,
                            a.source_page,
                            a.updated_at,
                            a.deleted_at,
                        ],
                    )?;
                }
                Some(_) => {}
            }
        }

        // 英文精读译文缓存：每条译文对应「文章 + 段落 + 原文哈希」，LWW on updatedAt。
        for t in &bundle.reading_translations {
            if t.text.trim().is_empty() {
                continue;
            }
            let local_ts: Option<i64> = tx
                .query_row(
                    "SELECT updated_at FROM reading_translations WHERE id = ?1",
                    params![t.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO reading_translations
                            (id, article_id, text, created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                        params![
                            t.id,
                            t.article_id,
                            t.text,
                            t.created_at,
                            t.updated_at,
                            t.deleted_at,
                        ],
                    )?;
                }
                Some(ts) if t.updated_at > ts => {
                    tx.execute(
                        "UPDATE reading_translations
                            SET article_id = ?2, text = ?3, updated_at = ?4, deleted_at = ?5
                          WHERE id = ?1",
                        params![t.id, t.article_id, t.text, t.updated_at, t.deleted_at],
                    )?;
                }
                Some(_) => {}
            }
        }

        // 学习每日目标：LWW on updatedAt（毫秒整数），电脑/平板/手机共用同一份目标。
        for g in &bundle.study_goals {
            let local_ts: Option<i64> = tx
                .query_row(
                    "SELECT updated_at FROM study_goals WHERE id = ?1",
                    params![g.id],
                    |r| r.get(0),
                )
                .optional()?;
            let value = g.value.clamp(5, 200);
            let updated_at = g.updated_at.max(0);
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO study_goals (id, value, updated_at)
                         VALUES (?1, ?2, ?3)",
                        params![g.id, value, updated_at],
                    )?;
                }
                Some(ts) if updated_at > ts => {
                    tx.execute(
                        "UPDATE study_goals
                            SET value = ?2, updated_at = ?3
                          WHERE id = ?1",
                        params![g.id, value, updated_at],
                    )?;
                }
                Some(_) => {}
            }
        }

        // 通用用户状态 KV：LWW on updatedAt（毫秒整数）。
        for kv in &bundle.kv_states {
            let id = kv.id.trim();
            if id.is_empty() || id.len() > 200 {
                continue;
            }
            let local: Option<(i64, String)> = tx
                .query_row(
                    "SELECT updated_at, value FROM sync_kv WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let updated_at = kv.updated_at.max(0);
            match local {
                None => {
                    tx.execute(
                        "INSERT INTO sync_kv (id, value, updated_at) VALUES (?1, ?2, ?3)",
                        params![id, kv.value, updated_at],
                    )?;
                }
                Some((ts, local_value))
                    if updated_at > ts || (updated_at == ts && kv.value != local_value) =>
                {
                    tx.execute(
                        "UPDATE sync_kv SET value = ?2, updated_at = ?3 WHERE id = ?1",
                        params![id, kv.value, updated_at],
                    )?;
                }
                Some(_) => {}
            }
        }

        // AI 对话：含 deleted_at 墓碑，按 updated_at 字符串 LWW。
        for c in &bundle.ai_conversations {
            if c.id.trim().is_empty() {
                continue;
            }
            let course_id = match c.course_id.as_deref() {
                Some(cid) if !cid.is_empty() && row_exists(tx, "courses", cid)? => Some(cid),
                _ => None,
            };
            let note_id = match c.note_id.as_deref() {
                Some(nid) if !nid.is_empty() && row_exists(tx, "notes", nid)? => Some(nid),
                _ => None,
            };
            let document_id = match c.document_id.as_deref() {
                Some(did) if !did.is_empty() && row_exists(tx, "documents", did)? => Some(did),
                _ => None,
            };
            let provider_id = match c.provider_id.as_deref() {
                Some(pid) if !pid.is_empty() && row_exists(tx, "ai_providers", pid)? => Some(pid),
                _ => None,
            };
            let title = if c.title.trim().is_empty() {
                "新学习对话"
            } else {
                c.title.as_str()
            };
            let now = now_iso();
            let created_at = if c.created_at.trim().is_empty() {
                now.as_str()
            } else {
                c.created_at.as_str()
            };
            let updated_at = if c.updated_at.trim().is_empty() {
                now.as_str()
            } else {
                c.updated_at.as_str()
            };
            let local_ts: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM ai_conversations WHERE id = ?1",
                    params![c.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO ai_conversations
                            (id, course_id, note_id, document_id, provider_id, title,
                             created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                        params![
                            c.id,
                            course_id,
                            note_id,
                            document_id,
                            provider_id,
                            title,
                            created_at,
                            updated_at,
                            c.deleted_at,
                        ],
                    )?;
                }
                Some(ts) if updated_at > ts.as_str() => {
                    tx.execute(
                        "UPDATE ai_conversations
                            SET course_id = ?2, note_id = ?3, document_id = ?4, provider_id = ?5,
                                title = ?6, updated_at = ?7, deleted_at = ?8
                          WHERE id = ?1",
                        params![
                            c.id,
                            course_id,
                            note_id,
                            document_id,
                            provider_id,
                            title,
                            updated_at,
                            c.deleted_at,
                        ],
                    )?;
                }
                Some(_) => {}
            }
        }

        // AI 消息：依赖已导入的会话，按 updated_at 字符串 LWW。
        for m in &bundle.ai_messages {
            if m.id.trim().is_empty() || !row_exists(tx, "ai_conversations", &m.conversation_id)? {
                continue;
            }
            let role = match m.role.as_str() {
                "system" | "user" | "assistant" | "tool" => m.role.as_str(),
                _ => "user",
            };
            let attachments_json = if m.attachments_json.trim().is_empty()
                || tx
                    .query_row(
                        "SELECT json_valid(?1)",
                        params![m.attachments_json],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0)
                    != 1
            {
                "[]"
            } else {
                m.attachments_json.as_str()
            };
            let now = now_iso();
            let created_at = if m.created_at.trim().is_empty() {
                now.as_str()
            } else {
                m.created_at.as_str()
            };
            let updated_at = if m.updated_at.trim().is_empty() {
                now.as_str()
            } else {
                m.updated_at.as_str()
            };
            let local_ts: Option<String> = tx
                .query_row(
                    "SELECT updated_at FROM ai_messages WHERE id = ?1",
                    params![m.id],
                    |r| r.get(0),
                )
                .optional()?;
            match local_ts {
                None => {
                    tx.execute(
                        "INSERT INTO ai_messages
                            (id, conversation_id, role, content_md, attachments_json,
                             created_at, updated_at, deleted_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                        params![
                            m.id,
                            m.conversation_id,
                            role,
                            m.content_md,
                            attachments_json,
                            created_at,
                            updated_at,
                            m.deleted_at,
                        ],
                    )?;
                }
                Some(ts) if updated_at > ts.as_str() => {
                    tx.execute(
                        "UPDATE ai_messages
                            SET role = ?2, content_md = ?3, attachments_json = ?4,
                                updated_at = ?5, deleted_at = ?6
                          WHERE id = ?1",
                        params![
                            m.id,
                            role,
                            m.content_md,
                            attachments_json,
                            updated_at,
                            m.deleted_at,
                        ],
                    )?;
                }
                Some(_) => {}
            }
        }

        // 笔记历史版本：只增不改，依赖笔记已存在；重复 id 跳过。
        for rev in &bundle.note_revisions {
            if rev.id.trim().is_empty() || !row_exists(tx, "notes", &rev.note_id)? {
                continue;
            }
            let exists: Option<i64> = tx
                .query_row(
                    "SELECT 1 FROM note_revisions WHERE id = ?1",
                    params![rev.id],
                    |r| r.get(0),
                )
                .optional()?;
            if exists.is_some() {
                continue;
            }
            let note_type = match rev.note_type.as_str() {
                "note" | "outline" | "mistake" | "summary" | "handwriting" => rev.note_type.as_str(),
                _ => "note",
            };
            let source = match rev.source.as_str() {
                "create" | "update" | "restore" => rev.source.as_str(),
                _ => "update",
            };
            let tags_json = if rev.tags_json.trim().is_empty()
                || tx
                    .query_row(
                        "SELECT json_valid(?1)",
                        params![rev.tags_json],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap_or(0)
                    != 1
            {
                "[]"
            } else {
                rev.tags_json.as_str()
            };
            let created_at = if rev.created_at.trim().is_empty() {
                now_iso()
            } else {
                rev.created_at.clone()
            };
            tx.execute(
                "INSERT INTO note_revisions
                    (id, note_id, course_id, title, content_md, note_type, tags_json, source, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    rev.id,
                    rev.note_id,
                    rev.course_id,
                    rev.title,
                    rev.content_md,
                    note_type,
                    tags_json,
                    source,
                    created_at,
                ],
            )?;
        }

        report.changed_rows = tx.total_changes().saturating_sub(rows_before) as usize;
        if report.notes_inserted > 0 || report.notes_updated > 0 {
            tx.execute("INSERT INTO notes_fts(notes_fts) VALUES('rebuild')", [])?;
        }
        tx.execute(
            "UPDATE app_settings SET value = '0' WHERE key = 'sync_suppress' AND value <> '0'",
            [],
        )?;
        Ok(())
    })?;

    if let Some(path) = db_path.as_deref() {
        for (provider_id, key) in &secret_actions {
            match key {
                Some(k) => {
                    let _ = secrets::set_provider_secret(path, provider_id, k);
                }
                None => {
                    let _ = secrets::delete_provider_secret(path, provider_id);
                }
            }
        }
    }

    Ok(report)
}

fn row_exists(conn: &Connection, table: &str, id: &str) -> rusqlite::Result<bool> {
    // `table` is always a hard-coded identifier from this module.
    let sql = format!("SELECT 1 FROM {table} WHERE id = ?1 LIMIT 1");
    let found: Option<i64> = conn
        .query_row(&sql, params![id], |r| r.get(0))
        .optional()?;
    Ok(found.is_some())
}

fn resolve_document_path(library_dir: Option<&Path>, doc: &SyncDocumentRow) -> String {
    match (library_dir, doc.library_file_name.as_deref()) {
        (Some(dir), Some(name)) if !name.contains(['/', '\\']) && !name.contains("..") => {
            dir.join(name).display().to_string()
        }
        _ => doc.file_path.clone(),
    }
}
