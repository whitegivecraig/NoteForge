//! 通用用户状态 KV 存储（课表 / 专注记录 / 高频生词 / RSS 源 / 学习 Web 书签 /
//! 笔盒预设 / 文档书签与阅读进度）。
//!
//! 各端原本只写 localStorage，跨端无法共享；现在统一落到 SQLite 的 `sync_kv`
//! 表并接入 sync-v2 变更流与同步包，按 `updated_at` 毫秒 LWW 合并。

use rusqlite::{params, Connection};

use crate::error::AppResult;
use crate::models::SyncKvRow;

const MAX_KV_ID_LEN: usize = 200;

/// 列出全部用户状态 KV 行。
pub fn list_rows(conn: &Connection) -> AppResult<Vec<SyncKvRow>> {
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
    let mut out = Vec::new();
    for row in rows {
        out.push(row?);
    }
    Ok(out)
}

/// 读取单条 KV 值。
pub fn get_value(conn: &Connection, id: &str) -> AppResult<Option<String>> {
    let id = id.trim();
    if id.is_empty() {
        return Ok(None);
    }
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM sync_kv WHERE id = ?1",
            params![id],
            |r| r.get(0),
        )
        .ok();
    Ok(value)
}

/// 保存单条用户状态 KV：按 updated_at 做 LWW（同一时间戳值不同也覆盖）。
/// 正常写入会触发 sync-v2 触发器，自动记入同步变更流。
pub fn upsert_row(conn: &Connection, row: &SyncKvRow) -> AppResult<usize> {
    let id = row.id.trim();
    if id.is_empty() || id.len() > MAX_KV_ID_LEN {
        return Ok(0);
    }
    let updated_at = row.updated_at.max(0);
    let affected = conn.execute(
        "INSERT INTO sync_kv (id, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET
            value = excluded.value,
            updated_at = excluded.updated_at
         WHERE excluded.updated_at > sync_kv.updated_at
            OR (excluded.updated_at = sync_kv.updated_at
                AND excluded.value <> sync_kv.value)",
        params![id, row.value, updated_at],
    )?;
    Ok(affected)
}
