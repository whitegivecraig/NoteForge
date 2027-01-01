use std::collections::HashSet;

use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::db::repo::{in_savepoint, now_iso};
use crate::error::{AppError, AppResult};
use crate::models::{
    CreateFlashcardInput, Flashcard, ReviewDayStat, ReviewFlashcardInput, UndoFlashcardReviewInput,
    UpdateFlashcardInput,
};

const FLASHCARD_SOURCE_TYPES: [&str; 4] = ["manual", "qa", "cloze", "excerpt"];

const FLASHCARD_SELECT: &str = "
    SELECT f.id, f.course_id, f.note_id, f.excerpt_id, f.front_md, f.back_md,
           f.source_type, f.tags, f.state, f.due, f.stability, f.difficulty,
           f.reps, f.lapses, f.last_review, f.created_at, f.updated_at
      FROM flashcards f
      JOIN courses c ON c.id = f.course_id AND c.deleted_at IS NULL
";

/// 单词本整本导入上限：20,000 词一次读全，供列表分页渲染与筛选。
const MAX_FLASHCARD_LIST_LIMIT: i64 = 20_000;

fn validate_flashcard_text<'a>(front_md: &'a str, back_md: &'a str) -> AppResult<(&'a str, &'a str)> {
    let front = front_md.trim();
    if front.is_empty() {
        return Err(AppError::Validation("闪卡正面内容不能为空".into()));
    }
    let back = back_md.trim();
    if back.is_empty() {
        return Err(AppError::Validation("闪卡背面答案不能为空".into()));
    }
    Ok((front, back))
}

fn validate_source_type(source_type: &str) -> AppResult<()> {
    if FLASHCARD_SOURCE_TYPES.contains(&source_type) {
        Ok(())
    } else {
        Err(AppError::Validation(format!(
            "不支持的闪卡来源类型：{source_type}"
        )))
    }
}

fn normalize_tags(tags: Option<&[String]>) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(items) = tags {
        for item in items {
            let trimmed = item.trim();
            if !trimmed.is_empty() && !out.iter().any(|existing| existing == trimmed) {
                out.push(trimmed.to_string());
            }
        }
    }
    out
}

fn parse_tags(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(raw).unwrap_or_default()
}

fn map_flashcard(row: &Row<'_>) -> rusqlite::Result<Flashcard> {
    let tags_raw: String = row.get(7)?;
    Ok(Flashcard {
        id: row.get(0)?,
        course_id: row.get(1)?,
        note_id: row.get(2)?,
        excerpt_id: row.get(3)?,
        front_md: row.get(4)?,
        back_md: row.get(5)?,
        source_type: row.get(6)?,
        tags: parse_tags(&tags_raw),
        state: row.get(8)?,
        due: row.get(9)?,
        stability: row.get(10)?,
        difficulty: row.get(11)?,
        reps: row.get(12)?,
        lapses: row.get(13)?,
        last_review: row.get(14)?,
        created_at: row.get(15)?,
        updated_at: row.get(16)?,
    })
}

pub fn get_flashcard(conn: &Connection, id: &str) -> AppResult<Flashcard> {
    let sql = format!(
        "{FLASHCARD_SELECT}
          WHERE f.id = ?1 AND f.deleted_at IS NULL"
    );
    conn.query_row(&sql, params![id], map_flashcard)
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("闪卡 {id} 不存在或已删除")))
}

/// Distinct local calendar days (YYYY-MM-DD, newest first) that have at least
/// one non-deleted review log. Powers the home "今日" streak with a tiny read
/// instead of shipping the whole review log to the frontend.
pub fn list_review_days(conn: &Connection, limit_days: Option<i64>) -> AppResult<Vec<String>> {
    let limit = limit_days.unwrap_or(366).clamp(1, 3660);
    let mut stmt = conn.prepare(
        "SELECT DISTINCT date(created_at, 'localtime') AS day
           FROM card_review_logs
          WHERE deleted_at IS NULL
          ORDER BY day DESC
          LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit], |row| row.get::<_, Option<String>>(0))?;
    let mut days = Vec::new();
    for row in rows {
        if let Some(day) = row? {
            if !day.is_empty() {
                days.push(day);
            }
        }
    }
    Ok(days)
}

/// Per-day review totals (newest first) for the "近 4 周" heatmap on the home
/// bar. `good` counts ratings >= 3 (良好/简单) so the frontend can derive a
/// rough recall rate without shipping the raw review log.
pub fn review_day_stats(
    conn: &Connection,
    limit_days: Option<i64>,
) -> AppResult<Vec<ReviewDayStat>> {
    let limit = limit_days.unwrap_or(28).clamp(1, 366);
    let mut stmt = conn.prepare(
        "SELECT date(created_at, 'localtime') AS day,
                COUNT(*) AS reviews,
                SUM(CASE WHEN rating >= 3 THEN 1 ELSE 0 END) AS good
           FROM card_review_logs
          WHERE deleted_at IS NULL
          GROUP BY day
          ORDER BY day DESC
          LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit], |row| {
        Ok(ReviewDayStat {
            day: row.get::<_, Option<String>>(0)?.unwrap_or_default(),
            reviews: row.get::<_, i64>(1)?,
            good: row.get::<_, Option<i64>>(2)?.unwrap_or(0),
        })
    })?;
    let mut out = Vec::new();
    for row in rows {
        let stat = row?;
        if !stat.day.is_empty() {
            out.push(stat);
        }
    }
    Ok(out)
}

pub fn list_flashcards(
    conn: &Connection,
    course_id: Option<&str>,
    due_only: bool,
    limit: Option<i64>,
) -> AppResult<Vec<Flashcard>> {
    let limit = limit.unwrap_or(200).clamp(1, MAX_FLASHCARD_LIST_LIMIT);
    let now = now_iso();
    let sql = if due_only {
        format!(
            "{FLASHCARD_SELECT}
              WHERE f.deleted_at IS NULL
                AND (?1 IS NULL OR f.course_id = ?1)
                AND (f.due IS NULL OR f.due <= ?2)
              ORDER BY COALESCE(f.due, f.created_at) ASC, f.updated_at DESC
              LIMIT ?3"
        )
    } else {
        format!(
            "{FLASHCARD_SELECT}
              WHERE f.deleted_at IS NULL
                AND (?1 IS NULL OR f.course_id = ?1)
              ORDER BY COALESCE(f.due, f.created_at) ASC, f.updated_at DESC
              LIMIT ?2"
        )
    };

    let mut stmt = conn.prepare(&sql)?;
    let rows = if due_only {
        stmt.query_map(params![course_id, now, limit], map_flashcard)?
    } else {
        stmt.query_map(params![course_id, limit], map_flashcard)?
    };
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn create_flashcard(conn: &Connection, input: &CreateFlashcardInput) -> AppResult<Flashcard> {
    let (front_md, back_md) = validate_flashcard_text(&input.front_md, &input.back_md)?;

    let course_exists: Option<String> = conn
        .query_row(
            "SELECT id FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            params![input.course_id],
            |row| row.get(0),
        )
        .optional()?;
    if course_exists.is_none() {
        return Err(AppError::NotFound(format!(
            "课程 {} 不存在或已删除",
            input.course_id
        )));
    }

    let source_type = input
        .source_type
        .as_deref()
        .unwrap_or("manual")
        .trim()
        .to_string();
    validate_source_type(&source_type)?;

    // Resolve optional references up front so dangling ids become a Validation error
    // instead of a raw FOREIGN KEY constraint failure.
    let note_id: Option<&str> = match input.note_id.as_deref() {
        Some(nid) => {
            let exists = conn
                .query_row(
                    "SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL",
                    params![nid],
                    |row| row.get::<_, i64>(0),
                )
                .optional()?
                .is_some();
            if !exists {
                return Err(AppError::Validation(format!("关联笔记 {nid} 不存在或已删除")));
            }
            Some(nid)
        }
        None => None,
    };
    let excerpt_id: Option<&str> = match input.excerpt_id.as_deref() {
        Some(eid) => {
            let exists = conn
                .query_row(
                    "SELECT 1 FROM excerpts WHERE id = ?1 AND deleted_at IS NULL",
                    params![eid],
                    |row| row.get::<_, i64>(0),
                )
                .optional()?
                .is_some();
            if !exists {
                return Err(AppError::Validation(format!("关联摘录 {eid} 不存在或已删除")));
            }
            Some(eid)
        }
        None => None,
    };

    let tags = normalize_tags(input.tags.as_deref());
    let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
    let id = Uuid::new_v4().to_string();
    let now = now_iso();

    conn.execute(
        "INSERT INTO flashcards (
            id, course_id, note_id, excerpt_id, front_md, back_md, source_type,
            tags, state, due, created_at, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, NULL, ?9, ?9)",
        params![
            id,
            input.course_id,
            note_id,
            excerpt_id,
            front_md,
            back_md,
            source_type,
            tags_json,
            now,
        ],
    )?;

    get_flashcard(conn, &id)
}

/// 单词本整本导入：在单个 SQLite 事务里批量插入词卡。
///
/// 几千～两万条词卡一次落盘（耗时百毫秒级），期间逐条触发既有的
/// `sync_flashcards_ai` 触发器写入 `sync_changes`，跨端同步语义不变。
/// 任意一条校验失败时整个事务回滚，不会留下半截导入结果。
pub fn create_flashcards_batch(
    conn: &Connection,
    inputs: Vec<CreateFlashcardInput>,
) -> AppResult<Vec<Flashcard>> {
    if inputs.is_empty() {
        return Ok(Vec::new());
    }
    let tx = conn.unchecked_transaction()?;
    let now = now_iso();
    let mut validated_courses: HashSet<String> = HashSet::new();
    let mut validated_notes: HashSet<String> = HashSet::new();
    let mut validated_excerpts: HashSet<String> = HashSet::new();
    let mut created = Vec::with_capacity(inputs.len());
    {
        let mut stmt = tx.prepare(
            "INSERT INTO flashcards (
                id, course_id, note_id, excerpt_id, front_md, back_md, source_type,
                tags, state, due, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, NULL, ?9, ?9)",
        )?;
        for input in &inputs {
            let (front_md, back_md) = validate_flashcard_text(&input.front_md, &input.back_md)?;

            if !validated_courses.contains(&input.course_id) {
                let exists: Option<String> = tx
                    .query_row(
                        "SELECT id FROM courses WHERE id = ?1 AND deleted_at IS NULL",
                        params![input.course_id],
                        |row| row.get(0),
                    )
                    .optional()?;
                if exists.is_none() {
                    return Err(AppError::NotFound(format!(
                        "课程 {} 不存在或已删除",
                        input.course_id
                    )));
                }
                validated_courses.insert(input.course_id.clone());
            }

            let source_type = input
                .source_type
                .as_deref()
                .unwrap_or("manual")
                .trim()
                .to_string();
            validate_source_type(&source_type)?;

            let note_id: Option<&str> = match input.note_id.as_deref() {
                Some(nid) => {
                    if !validated_notes.contains(nid) {
                        let exists = tx
                            .query_row(
                                "SELECT 1 FROM notes WHERE id = ?1 AND deleted_at IS NULL",
                                params![nid],
                                |row| row.get::<_, i64>(0),
                            )
                            .optional()?
                            .is_some();
                        if !exists {
                            return Err(AppError::Validation(format!(
                                "关联笔记 {nid} 不存在或已删除"
                            )));
                        }
                        validated_notes.insert(nid.to_string());
                    }
                    Some(nid)
                }
                None => None,
            };
            let excerpt_id: Option<&str> = match input.excerpt_id.as_deref() {
                Some(eid) => {
                    if !validated_excerpts.contains(eid) {
                        let exists = tx
                            .query_row(
                                "SELECT 1 FROM excerpts WHERE id = ?1 AND deleted_at IS NULL",
                                params![eid],
                                |row| row.get::<_, i64>(0),
                            )
                            .optional()?
                            .is_some();
                        if !exists {
                            return Err(AppError::Validation(format!(
                                "关联摘录 {eid} 不存在或已删除"
                            )));
                        }
                        validated_excerpts.insert(eid.to_string());
                    }
                    Some(eid)
                }
                None => None,
            };

            let tags = normalize_tags(input.tags.as_deref());
            let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".to_string());
            let id = Uuid::new_v4().to_string();

            stmt.execute(params![
                &id,
                &input.course_id,
                note_id,
                excerpt_id,
                front_md,
                back_md,
                &source_type,
                &tags_json,
                &now,
            ])?;

            created.push(Flashcard {
                id,
                course_id: input.course_id.clone(),
                note_id: note_id.map(|value| value.to_string()),
                excerpt_id: excerpt_id.map(|value| value.to_string()),
                front_md: front_md.to_string(),
                back_md: back_md.to_string(),
                source_type,
                tags,
                state: 0,
                due: None,
                stability: 0.0,
                difficulty: 0.0,
                reps: 0,
                lapses: 0,
                last_review: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            });
        }
    }
    tx.commit()?;
    Ok(created)
}

pub fn update_flashcard(conn: &Connection, input: &UpdateFlashcardInput) -> AppResult<Flashcard> {
    let front = input.front_md.trim();
    if front.is_empty() {
        return Err(AppError::Validation("闪卡正面内容不能为空".into()));
    }
    let back = input.back_md.trim();
    if back.is_empty() {
        return Err(AppError::Validation("闪卡背面答案不能为空".into()));
    }

    let now = now_iso();
    let changed = if let Some(tags) = &input.tags {
        let normalized = normalize_tags(Some(tags.as_slice()));
        let tags_json = serde_json::to_string(&normalized)
            .map_err(|e| AppError::Validation(format!("标签序列化失败：{e}")))?;
        conn.execute(
            "UPDATE flashcards
                SET front_md = ?1, back_md = ?2, tags = ?3, updated_at = ?4
              WHERE id = ?5 AND deleted_at IS NULL",
            params![front, back, tags_json, now, input.id],
        )?
    } else {
        conn.execute(
            "UPDATE flashcards
                SET front_md = ?1, back_md = ?2, updated_at = ?3
              WHERE id = ?4 AND deleted_at IS NULL",
            params![front, back, now, input.id],
        )?
    };
    if changed == 0 {
        return Err(AppError::NotFound(format!("闪卡 {} 不存在或已删除", input.id)));
    }
    get_flashcard(conn, &input.id)
}

pub fn delete_flashcard(conn: &Connection, id: &str) -> AppResult<()> {
    in_savepoint(conn, "sp_delete_flashcard", |tx| {
        let now = now_iso();
        let changed = tx.execute(
            "UPDATE flashcards SET deleted_at = ?1, updated_at = ?1
              WHERE id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("闪卡 {id} 不存在或已删除")));
        }
        tx.execute(
            "UPDATE card_review_logs SET deleted_at = ?1, updated_at = ?1
              WHERE card_id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        Ok(())
    })
}

pub fn restore_flashcard(conn: &Connection, id: &str) -> AppResult<Flashcard> {
    in_savepoint(conn, "sp_restore_flashcard", |tx| {
        let prev_deleted_at: Option<String> = tx
            .query_row(
                "SELECT deleted_at FROM flashcards WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let prev = prev_deleted_at
            .ok_or_else(|| AppError::NotFound(format!("闪卡 {id} 未处于已删除状态")))?;

        let now = now_iso();
        tx.execute(
            "UPDATE flashcards SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE card_review_logs SET deleted_at = NULL, updated_at = ?1
              WHERE card_id = ?2 AND deleted_at = ?3",
            params![now, id, prev],
        )?;
        Ok(())
    })?;
    get_flashcard(conn, id)
}

pub fn review_flashcard(conn: &Connection, input: &ReviewFlashcardInput) -> AppResult<Flashcard> {
    if !(1..=4).contains(&input.rating) {
        return Err(AppError::Validation("复习评分必须在 1 到 4 之间".into()));
    }

    in_savepoint(conn, "sp_review_flashcard", |tx| {
        let card = get_flashcard(tx, &input.id)?;
        let now = now_iso();

        let (prev_elapsed, prev_scheduled): (f64, f64) = tx.query_row(
            "SELECT CASE
                        WHEN last_review IS NOT NULL THEN MAX(0.0, julianday('now') - julianday(last_review))
                        ELSE elapsed_days
                    END,
                    scheduled_days
               FROM flashcards
              WHERE id = ?1",
            params![card.id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;

        let (mut next_state, mut scheduled_days, next_stability, next_difficulty, next_reps, next_lapses) =
            fsrs_schedule(
                card.state,
                card.stability,
                card.difficulty,
                card.reps,
                card.lapses,
                prev_elapsed,
                input.rating,
            );

        // 短时重学步：单词本「模糊 / 困难」在 10 分钟后回到学习队列；
        // FSRS 稳定度 / 难度照常按评分记，只把下次到期压回短间隔并标成学习 / 重学状态。
        let short_minutes = input
            .short_interval_minutes
            .filter(|minutes| *minutes > 0)
            .map(|minutes| minutes.min(24 * 60));
        if short_minutes.is_some() {
            next_state = if card.reps == 0 || card.state == 0 || card.state == 1 {
                1
            } else {
                3
            };
            scheduled_days = 0.0;
        }

        let due_modifier = if let Some(minutes) = short_minutes {
            format!("+{minutes} minutes")
        } else if scheduled_days <= 0.0 {
            "+10 minutes".to_string()
        } else {
            format!("+{} days", scheduled_days as i64)
        };
        let next_due: String = tx.query_row(
            "SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)",
            params![due_modifier],
            |row| row.get(0),
        )?;

        let log_id = Uuid::new_v4().to_string();
        tx.execute(
            "INSERT INTO card_review_logs (
                id, card_id, rating, state, due, stability, difficulty,
                elapsed_days, last_elapsed_days, scheduled_days, review, duration_ms,
                created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?11, ?11)",
            params![
                log_id,
                card.id,
                input.rating,
                next_state,
                next_due,
                next_stability,
                next_difficulty,
                prev_elapsed,
                prev_scheduled,
                scheduled_days,
                now,
                input.duration_ms,
            ],
        )?;

        tx.execute(
            "UPDATE flashcards
                SET state = ?1,
                    due = ?2,
                    stability = ?3,
                    difficulty = ?4,
                    elapsed_days = ?5,
                    scheduled_days = ?6,
                    reps = ?7,
                    lapses = ?8,
                    last_review = ?9,
                    updated_at = ?9
              WHERE id = ?10 AND deleted_at IS NULL",
            params![
                next_state,
                next_due,
                next_stability,
                next_difficulty,
                prev_scheduled,
                scheduled_days,
                next_reps,
                next_lapses,
                now,
                card.id,
            ],
        )?;

        Ok(())
    })?;

    get_flashcard(conn, &input.id)
}

pub fn undo_flashcard_review(
    conn: &Connection,
    input: &UndoFlashcardReviewInput,
) -> AppResult<Flashcard> {
    in_savepoint(conn, "sp_undo_flashcard_review", |tx| {
        let now = now_iso();
        let changed = tx.execute(
            "UPDATE flashcards
                SET state = ?1,
                    due = ?2,
                    stability = ?3,
                    difficulty = ?4,
                    reps = ?5,
                    lapses = ?6,
                    last_review = ?7,
                    updated_at = ?8
              WHERE id = ?9 AND deleted_at IS NULL",
            params![
                input.state,
                input.due,
                input.stability,
                input.difficulty,
                input.reps,
                input.lapses,
                input.last_review,
                now,
                input.id,
            ],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("闪卡 {} 不存在或已删除", input.id)));
        }
        // Soft-delete the most recent review log for this card.
        tx.execute(
            "UPDATE card_review_logs
                SET deleted_at = ?1, updated_at = ?1
              WHERE id = (
                SELECT id FROM card_review_logs
                 WHERE card_id = ?2 AND deleted_at IS NULL
                 ORDER BY created_at DESC, rowid DESC
                 LIMIT 1
              )",
            params![now, input.id],
        )?;
        Ok(())
    })?;
    get_flashcard(conn, &input.id)
}

/// FSRS-4.5 default parameters (17 weights).
const FSRS_W: [f64; 17] = [
    0.4, 0.6, 2.4, 5.8, 4.93, 0.94, 0.86, 0.01, 1.49, 0.14, 0.94, 2.18, 0.05, 0.34, 1.26, 0.29,
    2.61,
];
const FSRS_FACTOR: f64 = 19.0 / 81.0;
const FSRS_DECAY: f64 = -0.5;
const FSRS_REQUEST_RETENTION: f64 = 0.9;
const FSRS_MAX_INTERVAL: f64 = 36500.0;

fn fsrs_forgetting_curve(elapsed_days: f64, stability: f64) -> f64 {
    (1.0 + FSRS_FACTOR * elapsed_days.max(0.0) / stability.max(0.1)).powf(FSRS_DECAY)
}

fn fsrs_next_interval(stability: f64) -> f64 {
    let interval =
        stability.max(0.1) / FSRS_FACTOR * (FSRS_REQUEST_RETENTION.powf(1.0 / FSRS_DECAY) - 1.0);
    interval.round().clamp(1.0, FSRS_MAX_INTERVAL)
}

fn fsrs_init_difficulty(rating: i64) -> f64 {
    (FSRS_W[4] - FSRS_W[5] * (rating as f64 - 3.0)).clamp(1.0, 10.0)
}

/// Pure-Rust FSRS-4.5 scheduler returning
/// `(next_state, scheduled_days, next_stability, next_difficulty, next_reps, next_lapses)`.
fn fsrs_schedule(
    state: i64,
    stability: f64,
    difficulty: f64,
    reps: i64,
    lapses: i64,
    elapsed_days: f64,
    rating: i64,
) -> (i64, f64, f64, f64, i64, i64) {
    let g = rating.clamp(1, 4);
    let next_reps = reps + 1;

    // First review (New card)
    if reps == 0 || state == 0 || stability <= 0.0 {
        let s0 = FSRS_W[(g - 1) as usize].max(0.1);
        let d0 = fsrs_init_difficulty(g);
        return if g == 1 {
            (1, 0.0, s0, d0, next_reps, lapses + 1)
        } else {
            (2, fsrs_next_interval(s0), s0, d0, next_reps, lapses)
        };
    }

    let s = stability.max(0.1);
    let d = difficulty.clamp(1.0, 10.0);
    let retrievability = fsrs_forgetting_curve(elapsed_days, s);
    let d_prime = d - FSRS_W[6] * (g as f64 - 3.0);
    let next_d = (FSRS_W[7] * fsrs_init_difficulty(3) + (1.0 - FSRS_W[7]) * d_prime).clamp(1.0, 10.0);

    if g == 1 {
        let next_s = (FSRS_W[11]
            * next_d.powf(-FSRS_W[12])
            * ((s + 1.0).powf(FSRS_W[13]) - 1.0)
            * ((1.0 - retrievability) * FSRS_W[14]).exp())
        .clamp(0.1, s);
        return (3, 0.0, next_s, next_d, next_reps, lapses + 1);
    }

    let hard_penalty = if g == 2 { FSRS_W[15] } else { 1.0 };
    let easy_bonus = if g == 4 { FSRS_W[16] } else { 1.0 };
    let next_s = (s
        * (1.0
            + FSRS_W[8].exp()
                * (11.0 - next_d)
                * s.powf(-FSRS_W[9])
                * (((1.0 - retrievability) * FSRS_W[10]).exp() - 1.0)
                * hard_penalty
                * easy_bonus))
        .max(0.1);

    (2, fsrs_next_interval(next_s), next_s, next_d, next_reps, lapses)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo;
    use crate::db::Database;
    use crate::models::CreateCourseInput;
    use std::time::Instant;

    #[test]
    fn create_flashcards_batch_inserts_thousand_cards_in_one_transaction() {
        let db = Database::open_in_memory().unwrap();
        let course = db
            .with_conn(|conn| {
                repo::create_course(
                    conn,
                    &CreateCourseInput {
                        name: "单词本".into(),
                        semester: "长期".into(),
                        color: None,
                        status: None,
                        exam_date: None,
                    },
                )
            })
            .unwrap();

        let inputs: Vec<CreateFlashcardInput> = (0..1000)
            .map(|i| CreateFlashcardInput {
                course_id: course.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: format!("word-{i}"),
                back_md: format!("释义-{i}"),
                source_type: Some("manual".into()),
                tags: Some(vec!["单词".into(), "CET-6".into(), " CET-6 ".into()]),
            })
            .collect();

        let started = Instant::now();
        let created = db
            .with_conn(|conn| create_flashcards_batch(conn, inputs))
            .unwrap();
        let elapsed = started.elapsed();

        assert_eq!(created.len(), 1000);
        let unique_ids: HashSet<&str> = created.iter().map(|card| card.id.as_str()).collect();
        assert_eq!(unique_ids.len(), 1000);
        assert!(created.iter().enumerate().all(|(i, card)| {
            card.course_id == course.id
                && card.front_md == format!("word-{i}")
                && card.back_md == format!("释义-{i}")
                && card.source_type == "manual"
                && card.tags == vec!["单词".to_string(), "CET-6".to_string()]
                && card.state == 0
                && card.due.is_none()
        }));
        assert!(
            elapsed.as_secs_f64() < 5.0,
            "单事务批量创建 1000 条词卡耗时过长：{elapsed:?}"
        );

        let (count, sync_count) = db
            .with_conn(|conn| -> AppResult<(i64, i64)> {
                let count: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM flashcards WHERE course_id = ?1 AND deleted_at IS NULL",
                    params![course.id],
                    |row| row.get(0),
                )?;
                let sync_count: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM sync_changes WHERE entity_type = 'flashcard'",
                    [],
                    |row| row.get(0),
                )?;
                Ok((count, sync_count))
            })
            .unwrap();
        assert_eq!(count, 1000);
        assert_eq!(sync_count, 1000, "插入触发器应为每条词卡写入 sync_changes");

        // 回读数据库而不是只看内存里的返回结构：新词卡的 due 必须真的落库为 NULL，
        // 否则前端会按「已排程待复习」处理整本新导入的词书。
        let stored_due = db
            .with_conn(|conn| -> AppResult<(i64, Option<String>)> {
                let non_null: i64 = conn.query_row(
                    "SELECT COUNT(*) FROM flashcards WHERE course_id = ?1 AND due IS NOT NULL",
                    params![course.id],
                    |row| row.get(0),
                )?;
                let first_due: Option<String> = conn.query_row(
                    "SELECT due FROM flashcards WHERE id = ?1",
                    params![&created[0].id],
                    |row| row.get(0),
                )?;
                Ok((non_null, first_due))
            })
            .unwrap();
        assert_eq!(stored_due.0, 0, "批量导入的新词卡 due 应全部为 NULL");
        assert!(stored_due.1.is_none());

        // 任意一条非法时整批回滚，不留下半截导入结果。
        let bad_batch = vec![
            CreateFlashcardInput {
                course_id: course.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "resilient".into(),
                back_md: "有韧性的".into(),
                source_type: Some("manual".into()),
                tags: None,
            },
            CreateFlashcardInput {
                course_id: course.id.clone(),
                note_id: None,
                excerpt_id: None,
                front_md: "   ".into(),
                back_md: "空正面".into(),
                source_type: Some("manual".into()),
                tags: None,
            },
        ];
        let failed = db.with_conn(|conn| create_flashcards_batch(conn, bad_batch));
        assert!(failed.is_err());
        let after: i64 = db
            .with_conn(|conn| -> AppResult<i64> {
                Ok(conn.query_row("SELECT COUNT(*) FROM flashcards", [], |row| row.get(0))?)
            })
            .unwrap();
        assert_eq!(after, 1000, "失败批次不得写入任何词卡");
    }

    #[test]
    fn fsrs_initial_ratings_produce_ordered_stability_and_intervals() {
        let (st1, days1, s1, d1, r1, l1) = fsrs_schedule(0, 0.0, 0.0, 0, 0, 0.0, 1);
        let (st2, days2, s2, d2, _, l2) = fsrs_schedule(0, 0.0, 0.0, 0, 0, 0.0, 2);
        let (st3, days3, s3, d3, _, l3) = fsrs_schedule(0, 0.0, 0.0, 0, 0, 0.0, 3);
        let (st4, days4, s4, d4, _, l4) = fsrs_schedule(0, 0.0, 0.0, 0, 0, 0.0, 4);

        assert_eq!((st1, days1, r1, l1), (1, 0.0, 1, 1));
        assert_eq!((st2, st3, st4), (2, 2, 2));
        assert_eq!((l2, l3, l4), (0, 0, 0));
        assert!(s1 < s2 && s2 < s3 && s3 < s4);
        assert!(days2 <= days3 && days3 < days4);
        assert!(d1 > d2 && d2 > d3 && d3 > d4);
    }

    #[test]
    fn fsrs_review_and_lapse_follow_forgetting_curve() {
        // After 5 days with stability 5.0, Good should increase stability, Again should enter Relearning
        let (st_good, days_good, s_good, _, _, l_good) =
            fsrs_schedule(2, 5.0, 5.0, 2, 0, 5.0, 3);
        assert_eq!(st_good, 2);
        assert_eq!(l_good, 0);
        assert!(s_good > 5.0);
        assert!(days_good >= 5.0);

        let (st_again, days_again, s_again, _, _, l_again) =
            fsrs_schedule(2, 5.0, 5.0, 2, 0, 5.0, 1);
        assert_eq!(st_again, 3);
        assert_eq!(days_again, 0.0);
        assert_eq!(l_again, 1);
        assert!(s_again <= 5.0);
    }
}
