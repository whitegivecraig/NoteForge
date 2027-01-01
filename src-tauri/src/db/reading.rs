//! 英文精读文章 + 译文缓存（AI 翻译缓存）的 SQLite 存储。
//!
//! 之前这两块数据只存在 WebView 的 localStorage 里，换端/同步后看不到；
//! 现在落到 SQLite 并接入 sync-v2 变更日志与同步包，电脑上翻译一遍，
//! 手机 / 平板同步后直接复用译文，不再重复消耗 AI Token。

use rusqlite::{params, Connection};

use crate::db::repo::in_savepoint;
use crate::error::AppResult;
use crate::models::{
    ReadingLibraryView, SyncReadingArticleRow, SyncReadingTranslationRow,
};

/// 列出全部精读文章与译文（含 deleted_at 墓碑行，前端据此完成跨端合并与删除）。
pub fn list_library(conn: &Connection) -> AppResult<ReadingLibraryView> {
    let mut articles = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT id, title, content, source, cover_url, source_doc_id, source_page,
                    created_at, updated_at, deleted_at
               FROM reading_articles
              ORDER BY created_at DESC",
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
        for row in rows {
            articles.push(row?);
        }
    }

    let mut translations = Vec::new();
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
        for row in rows {
            translations.push(row?);
        }
    }

    Ok(ReadingLibraryView {
        articles,
        translations,
    })
}

/// 批量保存（新增/更新）精读文章。`updated_at` 更新的写入才会覆盖旧行（LWW）。
/// 正常写入会触发 sync-v2 触发器，自动记入同步变更流。
pub fn upsert_articles(conn: &Connection, rows: &[SyncReadingArticleRow]) -> AppResult<usize> {
    if rows.is_empty() {
        return Ok(0);
    }
    let mut changed = 0usize;
    in_savepoint(conn, "sp_upsert_reading_articles", |tx| {
        for row in rows {
            let title = if row.title.trim().is_empty() {
                "未命名文章".to_string()
            } else {
                row.title.trim().to_string()
            };
            let affected = tx.execute(
                "INSERT INTO reading_articles
                    (id, title, content, source, cover_url, source_doc_id, source_page,
                     created_at, updated_at, deleted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    content = excluded.content,
                    source = excluded.source,
                    cover_url = excluded.cover_url,
                    source_doc_id = excluded.source_doc_id,
                    source_page = excluded.source_page,
                    updated_at = excluded.updated_at,
                    deleted_at = NULL
                 WHERE excluded.updated_at >= reading_articles.updated_at",
                params![
                    row.id,
                    title,
                    row.content,
                    row.source,
                    row.cover_url,
                    row.source_doc_id,
                    row.source_page,
                    row.created_at,
                    row.updated_at,
                ],
            )?;
            changed += affected;
        }
        Ok(())
    })?;
    Ok(changed)
}

/// 删除精读文章：写 deleted_at 墓碑（软删除），由 sync-v2 触发器记为 upsert 同步到其它端，
/// 其它端的合并逻辑看到墓碑后会同步移除本地文章；比墓碑更新的本机修改仍可把它“救回”。
pub fn delete_article(conn: &Connection, id: &str) -> AppResult<usize> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let affected = conn.execute(
        "UPDATE reading_articles
            SET deleted_at = ?1, updated_at = MAX(updated_at, ?1)
          WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;
    Ok(affected)
}

/// 批量保存（新增/更新）译文缓存。译文 key 由文章 id + 段落序号 + 原文哈希组成，
/// 同一段原文只会缓存一次；各端复用后不再重复调用 AI 翻译。
pub fn upsert_translations(
    conn: &Connection,
    rows: &[SyncReadingTranslationRow],
) -> AppResult<usize> {
    if rows.is_empty() {
        return Ok(0);
    }
    let mut changed = 0usize;
    in_savepoint(conn, "sp_upsert_reading_translations", |tx| {
        for row in rows {
            let text = row.text.trim();
            if text.is_empty() {
                continue;
            }
            let affected = tx.execute(
                "INSERT INTO reading_translations
                    (id, article_id, text, created_at, updated_at, deleted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, NULL)
                 ON CONFLICT(id) DO UPDATE SET
                    article_id = excluded.article_id,
                    text = excluded.text,
                    updated_at = excluded.updated_at,
                    deleted_at = NULL
                 WHERE excluded.updated_at >= reading_translations.updated_at",
                params![
                    row.id,
                    row.article_id,
                    text,
                    row.created_at,
                    row.updated_at,
                ],
            )?;
            changed += affected;
        }
        Ok(())
    })?;
    Ok(changed)
}
