use chrono::NaiveDate;
use rusqlite::{params, Connection, OptionalExtension, Row};

use crate::db::repo::{new_id, now_iso};
use crate::error::{AppError, AppResult};
use crate::models::{CreateDeadlineInput, Deadline, UpdateDeadlineInput};

const MAX_TITLE_CHARS: usize = 120;

fn clean_title(value: &str) -> AppResult<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("截止事项标题不能为空".into()));
    }
    if trimmed.chars().count() > MAX_TITLE_CHARS {
        return Err(AppError::Validation(format!(
            "截止事项标题不能超过 {MAX_TITLE_CHARS} 个字符"
        )));
    }
    Ok(trimmed.to_string())
}

/// Accepts only a real calendar date in `YYYY-MM-DD` form (rejects 2026-02-30).
fn clean_due_date(value: &str) -> AppResult<String> {
    let trimmed = value.trim();
    let valid = trimmed.len() == 10
        && NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
            .map(|date| date.format("%Y-%m-%d").to_string() == trimmed)
            .unwrap_or(false);
    if !valid {
        return Err(AppError::Validation(
            "截止日期必须是有效的 YYYY-MM-DD 日期".into(),
        ));
    }
    Ok(trimmed.to_string())
}

fn clean_course_id(conn: &Connection, course_id: Option<&str>) -> AppResult<Option<String>> {
    let Some(raw) = course_id.map(str::trim).filter(|id| !id.is_empty()) else {
        return Ok(None);
    };
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            params![raw],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Err(AppError::Validation("所选课程不存在或已删除".into()));
    }
    Ok(Some(raw.to_string()))
}

const DEADLINE_SELECT: &str = "SELECT id, course_id, title, due_date, done, created_at, updated_at
   FROM deadlines";

fn map_deadline(row: &Row<'_>) -> rusqlite::Result<Deadline> {
    let done: i64 = row.get(4)?;
    Ok(Deadline {
        id: row.get(0)?,
        course_id: row.get(1)?,
        title: row.get(2)?,
        due_date: row.get(3)?,
        done: done != 0,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
    })
}

fn get_deadline(conn: &Connection, id: &str) -> AppResult<Deadline> {
    let sql = format!("{DEADLINE_SELECT} WHERE id = ?1");
    conn.query_row(&sql, params![id], map_deadline)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("截止事项 {id} 不存在")))
}

/// Lists deadlines ordered by `done` (open first), then nearest due date.
pub fn list_deadlines(
    conn: &Connection,
    course_id: Option<&str>,
    include_done: bool,
) -> AppResult<Vec<Deadline>> {
    let course_filter = course_id.map(str::trim).filter(|id| !id.is_empty());
    let sql = format!(
        "{DEADLINE_SELECT}
          WHERE (?1 IS NULL OR course_id = ?1)
            AND (?2 = 1 OR done = 0)
          ORDER BY done ASC, due_date ASC, created_at ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(
        params![course_filter, if include_done { 1 } else { 0 }],
        map_deadline,
    )?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn create_deadline(conn: &Connection, input: &CreateDeadlineInput) -> AppResult<Deadline> {
    let title = clean_title(&input.title)?;
    let due_date = clean_due_date(&input.due_date)?;
    let course_id = clean_course_id(conn, input.course_id.as_deref())?;
    let id = new_id();
    let now = now_iso();
    conn.execute(
        "INSERT INTO deadlines (id, course_id, title, due_date, done, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)",
        params![id, course_id, title, due_date, now],
    )?;
    get_deadline(conn, &id)
}

pub fn update_deadline(conn: &Connection, input: &UpdateDeadlineInput) -> AppResult<Deadline> {
    let current = get_deadline(conn, &input.id)?;
    let title = match input.title.as_deref() {
        Some(value) => clean_title(value)?,
        None => current.title,
    };
    let due_date = match input.due_date.as_deref() {
        Some(value) => clean_due_date(value)?,
        None => current.due_date,
    };
    let done = input.done.unwrap_or(current.done);
    let now = now_iso();
    conn.execute(
        "UPDATE deadlines SET title = ?1, due_date = ?2, done = ?3, updated_at = ?4 WHERE id = ?5",
        params![title, due_date, if done { 1 } else { 0 }, now, input.id],
    )?;
    get_deadline(conn, &input.id)
}

pub fn delete_deadline(conn: &Connection, id: &str) -> AppResult<()> {
    let affected = conn.execute("DELETE FROM deadlines WHERE id = ?1", params![id])?;
    if affected == 0 {
        return Err(AppError::NotFound(format!("截止事项 {id} 不存在")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn due_date_validation_rejects_impossible_dates() {
        assert_eq!(clean_due_date(" 2026-12-31 ").unwrap(), "2026-12-31");
        assert!(clean_due_date("2026-02-30").is_err());
        assert!(clean_due_date("2026-1-5").is_err());
        assert!(clean_due_date("2026-12-31T10:00").is_err());
        assert!(clean_due_date("").is_err());
    }

    #[test]
    fn title_validation_trims_and_rejects_blank() {
        assert_eq!(clean_title("  交作业  ").unwrap(), "交作业");
        assert!(clean_title("   ").is_err());
        assert!(clean_title(&"长".repeat(121)).is_err());
    }
}
