//! 学习每日目标（单词本每日词量 + 闪卡每日目标）的 SQLite 存储。
//!
//! 目标值过去只存在各端 localStorage 里，电脑上调好的每日目标同步不到平板/手机；
//! 现在落到 SQLite 并接入 sync-v2 变更流与同步包，跨端按 updated_at 毫秒 LWW 合并。

use rusqlite::{params, Connection};

use crate::error::AppResult;
use crate::models::SyncStudyGoalRow;

const MIN_STUDY_GOAL: i64 = 5;
const MAX_STUDY_GOAL: i64 = 200;

fn normalize_value(value: i64) -> i64 {
    value.clamp(MIN_STUDY_GOAL, MAX_STUDY_GOAL)
}

/// 列出全部每日目标行。
pub fn list_goals(conn: &Connection) -> AppResult<Vec<SyncStudyGoalRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, value, updated_at
           FROM study_goals
          ORDER BY id ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(SyncStudyGoalRow {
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

/// 保存单个每日目标：按 updated_at 做 LWW，同一时间戳下值不同也会更新。
/// 正常写入会触发 sync-v2 触发器，自动记入同步变更流。
pub fn upsert_goal(conn: &Connection, row: &SyncStudyGoalRow) -> AppResult<usize> {
    let id = row.id.trim();
    if id.is_empty() {
        return Ok(0);
    }
    let value = normalize_value(row.value);
    let updated_at = row.updated_at.max(0);
    let affected = conn.execute(
        "INSERT INTO study_goals (id, value, updated_at)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET
            value = excluded.value,
            updated_at = excluded.updated_at
         WHERE excluded.updated_at > study_goals.updated_at
            OR (excluded.updated_at = study_goals.updated_at
                AND excluded.value <> study_goals.value)",
        params![id, value, updated_at],
    )?;
    Ok(affected)
}
