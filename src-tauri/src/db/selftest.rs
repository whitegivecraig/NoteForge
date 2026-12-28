use std::time::Instant;

use rusqlite::Connection;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::models::{
    CreateCourseInput, CreateNoteInput, SelfTestReport, SelfTestStep, UpdateNoteInput,
};

use super::repo;

/// Runs an end-to-end SQLite read/write/FTS self-test inside a transaction and
/// rolls everything back, leaving zero test data behind.
pub fn run(conn: &Connection) -> AppResult<SelfTestReport> {
    let started = Instant::now();
    let before = counts(conn)?;

    let tx = conn.unchecked_transaction()?;
    let token = format!("nf{}", &Uuid::new_v4().simple().to_string()[..10]);
    let old_marker = format!("旧标记{token}");
    let new_marker = format!("新标记{token}");

    let mut steps: Vec<SelfTestStep> = Vec::new();
    let mut course_id = String::new();
    let mut note_id = String::new();

    let outcome: AppResult<()> = (|| {
        record(
            &mut steps,
            "SQLite / WAL / 外键 / FTS5",
            (|| -> AppResult<String> {
                let version: String = tx.query_row("SELECT sqlite_version()", [], |row| row.get(0))?;
                let journal: String =
                    tx.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
                let foreign_keys: i64 =
                    tx.query_row("PRAGMA foreign_keys", [], |row| row.get(0))?;
                let fts5: i64 = tx.query_row(
                    "SELECT sqlite_compileoption_used('ENABLE_FTS5')",
                    [],
                    |row| row.get(0),
                )?;
                if foreign_keys != 1 {
                    return Err(AppError::Validation("foreign_keys 未开启".into()));
                }
                if fts5 != 1 {
                    return Err(AppError::Validation("SQLite 未编译 FTS5".into()));
                }
                if journal != "wal" && journal != "memory" {
                    return Err(AppError::Validation(format!(
                        "journal_mode={journal}，期望 WAL"
                    )));
                }
                Ok(format!(
                    "SQLite {version} · journal={journal} · foreign_keys=ON · FTS5=ON"
                ))
            })(),
        )?;

        record(
            &mut steps,
            "写入并回读课程",
            (|| -> AppResult<String> {
                let course = repo::create_course(
                    &tx,
                    &CreateCourseInput {
                        name: format!("自检课程 {token}"),
                        semester: "自检".into(),
                        color: Some("#3d5d82".into()),
                        status: Some("active".into()),
                        exam_date: None,
                    },
                )?;
                course_id = course.id.clone();
                let read_back = repo::get_course(&tx, &course_id)?;
                if read_back.name != course.name || read_back.status != "active" {
                    return Err(AppError::Validation("回读课程数据不一致".into()));
                }
                Ok(format!("INSERT + SELECT 通过（id {}…）", &course_id[..8]))
            })(),
        )?;

        record(
            &mut steps,
            "写入并回读笔记",
            (|| -> AppResult<String> {
                let note = repo::create_note(
                    &tx,
                    &CreateNoteInput {
                        course_id: course_id.clone(),
                        title: format!("自检笔记 {token}"),
                        content_md: format!(
                            "{old_marker} 这是一条用于验证 SQLite 读写与全文索引的临时笔记。"
                        ),
                        note_type: Some("note".into()),
                        tags: Some(vec!["自检".into(), "临时".into()]),
                        document_id: None,
                        parent_id: None,
                    },
                )?;
                note_id = note.id.clone();
                let read_back = repo::get_note(&tx, &note_id)?;
                if read_back.content_md != note.content_md || read_back.tags.len() != 2 {
                    return Err(AppError::Validation("回读笔记数据不一致".into()));
                }
                let listed = repo::list_notes(&tx, Some(&course_id), Some(10))?;
                if !listed.iter().any(|item| item.id == note_id) {
                    return Err(AppError::Validation("新建笔记未出现在列表中".into()));
                }
                Ok(format!("INSERT + SELECT + LIST 通过（id {}…）", &note_id[..8]))
            })(),
        )?;

        record(
            &mut steps,
            "FTS5 trigram 全文检索",
            (|| -> AppResult<String> {
                tx.execute(
                    "INSERT INTO notes_fts(notes_fts) VALUES('integrity-check')",
                    [],
                )?;
                let hits = repo::search_notes(&tx, &old_marker, Some(&course_id), Some(5))?;
                if !hits.iter().any(|hit| hit.note.id == note_id) {
                    return Err(AppError::Validation("FTS5 未命中刚写入的笔记".into()));
                }
                let multi_hits = repo::search_notes(
                    &tx,
                    &format!("{old_marker} 索引"),
                    Some(&course_id),
                    Some(5),
                )?;
                if !multi_hits.iter().any(|hit| hit.note.id == note_id) {
                    return Err(AppError::Validation("多词组合检索未命中".into()));
                }
                let short_hits = repo::search_notes(&tx, "自检", Some(&course_id), Some(5))?;
                if !short_hits.iter().any(|hit| hit.note.id == note_id) {
                    return Err(AppError::Validation("短词 LIKE 回退检索未命中".into()));
                }
                Ok(format!(
                    "integrity-check、FTS5 多词与短词回退均通过（命中 {} 条）",
                    hits.len()
                ))
            })(),
        )?;

        record(
            &mut steps,
            "更新笔记并重建索引",
            (|| -> AppResult<String> {
                let updated = repo::update_note(
                    &tx,
                    &UpdateNoteInput {
                        id: note_id.clone(),
                        title: Some(format!("自检笔记 {token}（已更新）")),
                        content_md: Some(format!(
                            "{new_marker} 正文已更新，旧关键词不应再命中。"
                        )),
                        note_type: Some("summary".into()),
                        tags: Some(vec!["自检".into(), "已更新".into()]),
                    },
                )?;
                if updated.note_type != "summary" || !updated.content_md.contains(&new_marker) {
                    return Err(AppError::Validation("更新后的笔记内容不符合预期".into()));
                }
                let old_hits = repo::search_notes(&tx, &old_marker, Some(&course_id), Some(5))?;
                if old_hits.iter().any(|hit| hit.note.id == note_id) {
                    return Err(AppError::Validation("旧关键词在更新后仍然命中".into()));
                }
                let new_hits = repo::search_notes(&tx, &new_marker, Some(&course_id), Some(5))?;
                if !new_hits.iter().any(|hit| hit.note.id == note_id) {
                    return Err(AppError::Validation("新关键词未被 FTS5 索引".into()));
                }
                Ok("UPDATE 通过；旧词 0 命中，新词 1 命中".into())
            })(),
        )?;

        record(
            &mut steps,
            "软删除隔离",
            (|| -> AppResult<String> {
                repo::delete_note(&tx, &note_id)?;
                if repo::get_note(&tx, &note_id).is_ok() {
                    return Err(AppError::Validation("软删除后仍能读取详情".into()));
                }
                let listed = repo::list_notes(&tx, Some(&course_id), Some(10))?;
                if listed.iter().any(|item| item.id == note_id) {
                    return Err(AppError::Validation("软删除后笔记仍在列表中".into()));
                }
                let hits = repo::search_notes(&tx, &new_marker, Some(&course_id), Some(5))?;
                if hits.iter().any(|hit| hit.note.id == note_id) {
                    return Err(AppError::Validation("软删除后笔记仍被 FTS 检索到".into()));
                }
                Ok("deleted_at 生效：详情、列表、FTS 均不再返回".into())
            })(),
        )?;

        Ok(())
    })();

    // Always roll back, whether the test passed or failed mid-way.
    tx.rollback()?;

    let after = counts(conn)?;
    let cleaned = before == after;
    steps.push(SelfTestStep {
        name: "事务回滚清理".into(),
        ok: cleaned,
        detail: if cleaned {
            format!(
                "自检数据已全部回滚，课程 {} 门 / 笔记 {} 篇保持不变",
                after.0, after.1
            )
        } else {
            format!(
                "回滚后计数异常：自检前 {:?}，自检后 {:?}",
                before, after
            )
        },
    });

    let ok = outcome.is_ok() && cleaned;
    let summary = if ok {
        format!("全部 {} 项检查通过，数据库读写与索引工作正常", steps.len())
    } else {
        let reason = outcome
            .err()
            .map(|err| err.to_string())
            .unwrap_or_else(|| "回滚校验失败".to_string());
        format!("自检未通过：{reason}")
    };

    Ok(SelfTestReport {
        ok,
        duration_ms: started.elapsed().as_millis() as u64,
        steps,
        summary,
    })
}

fn record(steps: &mut Vec<SelfTestStep>, name: &str, result: AppResult<String>) -> AppResult<()> {
    match result {
        Ok(detail) => {
            steps.push(SelfTestStep {
                name: name.to_string(),
                ok: true,
                detail,
            });
            Ok(())
        }
        Err(err) => {
            steps.push(SelfTestStep {
                name: name.to_string(),
                ok: false,
                detail: err.to_string(),
            });
            Err(err)
        }
    }
}

fn counts(conn: &Connection) -> AppResult<(i64, i64)> {
    let courses: i64 = conn.query_row(
        "SELECT COUNT(*) FROM courses WHERE deleted_at IS NULL",
        [],
        |row| row.get(0),
    )?;
    let notes: i64 = conn.query_row(
        "SELECT COUNT(*) FROM notes WHERE deleted_at IS NULL",
        [],
        |row| row.get(0),
    )?;
    Ok((courses, notes))
}
