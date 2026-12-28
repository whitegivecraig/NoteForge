use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::db::repo::{in_savepoint, now_iso, search_notes};
use crate::error::{AppError, AppResult};
use crate::models::{
    AiConversation, AiMessage, AiProvider, AiRagContext, SaveAiProviderInput,
};
use crate::secrets;

const PROVIDER_TYPES: [&str; 4] = ["openai_compatible", "gemini", "claude", "ollama"];
const MESSAGE_ROLES: [&str; 4] = ["system", "user", "assistant", "tool"];

fn map_provider(row: &Row<'_>) -> rusqlite::Result<AiProvider> {
    let is_def: i64 = row.get(6)?;
    let key_ref: Option<String> = row.get(5)?;
    let (has_api_key, api_key_masked) = secrets::parse_key_ref(key_ref.as_deref());
    Ok(AiProvider {
        id: row.get(0)?,
        name: row.get(1)?,
        provider_type: row.get(2)?,
        base_url: row.get(3)?,
        model: row.get(4)?,
        has_api_key,
        api_key_masked,
        is_default: is_def == 1,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

pub fn list_ai_providers(conn: &Connection) -> AppResult<Vec<AiProvider>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, provider_type, base_url, model, api_key_ref, is_default, created_at, updated_at
           FROM ai_providers
          WHERE deleted_at IS NULL
          ORDER BY is_default DESC, updated_at DESC",
    )?;
    let rows = stmt.query_map([], map_provider)?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn save_ai_provider(conn: &Connection, input: &SaveAiProviderInput) -> AppResult<AiProvider> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::Validation("模型配置名称不能为空".into()));
    }
    let provider_type = input.provider_type.trim();
    if !PROVIDER_TYPES.contains(&provider_type) {
        return Err(AppError::Validation(format!("不支持的接入类型：{provider_type}")));
    }
    let base_url = input.base_url.trim().trim_end_matches('/');
    if base_url.is_empty() {
        return Err(AppError::Validation("Base URL 不能为空".into()));
    }
    let model = input.model.trim();
    if model.is_empty() {
        return Err(AppError::Validation("模型名称不能为空".into()));
    }

    let id = input
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let now = now_iso();
    let trimmed_key = input.api_key.trim();
    let next_key_ref = if trimmed_key.is_empty() {
        None
    } else {
        Some(secrets::encode_key_ref(&secrets::mask_api_key(trimmed_key)))
    };

    in_savepoint(conn, "sp_save_ai_provider", |tx| {
        if input.is_default {
            tx.execute(
                "UPDATE ai_providers SET is_default = 0, updated_at = ?1 WHERE deleted_at IS NULL",
                params![now],
            )?;
        }
        let exists: Option<Option<String>> = tx
            .query_row(
                "SELECT api_key_ref FROM ai_providers WHERE id = ?1 AND deleted_at IS NULL",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(existing_ref) = exists {
            let final_ref = next_key_ref.clone().unwrap_or_else(|| existing_ref.unwrap_or_default());
            tx.execute(
                "UPDATE ai_providers
                    SET name = ?2, provider_type = ?3, base_url = ?4, model = ?5,
                        api_key_ref = ?6, is_default = ?7, updated_at = ?8
                  WHERE id = ?1",
                params![
                    id,
                    name,
                    provider_type,
                    base_url,
                    model,
                    final_ref,
                    if input.is_default { 1 } else { 0 },
                    now
                ],
            )?;
        } else {
            let final_ref = next_key_ref.clone().unwrap_or_default();
            tx.execute(
                "INSERT INTO ai_providers (id, name, provider_type, base_url, model, api_key_ref, is_default, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
                params![
                    id,
                    name,
                    provider_type,
                    base_url,
                    model,
                    final_ref,
                    if input.is_default { 1 } else { 0 },
                    now
                ],
            )?;
        }
        Ok(())
    })?;

    conn.query_row(
        "SELECT id, name, provider_type, base_url, model, api_key_ref, is_default, created_at, updated_at
           FROM ai_providers WHERE id = ?1 AND deleted_at IS NULL",
        params![id],
        map_provider,
    )
    .map_err(AppError::from)
}

pub fn get_ai_provider(conn: &Connection, id: &str) -> AppResult<AiProvider> {
    conn.query_row(
        "SELECT id, name, provider_type, base_url, model, api_key_ref, is_default, created_at, updated_at
           FROM ai_providers WHERE id = ?1 AND deleted_at IS NULL",
        params![id],
        map_provider,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("模型配置 {id} 不存在或已删除")))
}

/// Migrate any legacy plaintext keys in `ai_providers.api_key_ref` into external secret storage.
pub fn migrate_legacy_plaintext_keys(conn: &Connection, db_path: &std::path::Path) -> AppResult<()> {
    let mut stmt = conn.prepare(
        "SELECT id, api_key_ref
           FROM ai_providers
          WHERE api_key_ref IS NOT NULL
            AND TRIM(api_key_ref) != ''
            AND api_key_ref NOT LIKE 'secret://%'",
    )?;
    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);

    for (id, legacy_key) in rows {
        let trimmed = legacy_key.trim();
        if !trimmed.is_empty() {
            secrets::set_provider_secret(db_path, &id, trimmed)?;
            let safe_ref = secrets::encode_key_ref(&secrets::mask_api_key(trimmed));
            conn.execute(
                "UPDATE ai_providers SET api_key_ref = ?1 WHERE id = ?2",
                params![safe_ref, id],
            )?;
        }
    }
    Ok(())
}

pub fn delete_ai_provider(conn: &Connection, id: &str) -> AppResult<()> {
    let now = now_iso();
    let changed = conn.execute(
        "UPDATE ai_providers SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("模型配置 {id} 不存在或已删除")));
    }
    Ok(())
}

pub fn list_ai_conversations(
    conn: &Connection,
    course_id: Option<&str>,
) -> AppResult<Vec<AiConversation>> {
    let mut stmt = conn.prepare(
        "SELECT id, course_id, provider_id, title, created_at, updated_at
           FROM ai_conversations
          WHERE deleted_at IS NULL
            AND (?1 IS NULL OR course_id = ?1)
          ORDER BY updated_at DESC
          LIMIT 50",
    )?;
    let rows = stmt.query_map(params![course_id], |r| {
        Ok(AiConversation {
            id: r.get(0)?,
            course_id: r.get(1)?,
            provider_id: r.get(2)?,
            title: r.get(3)?,
            created_at: r.get(4)?,
            updated_at: r.get(5)?,
        })
    })?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn create_ai_conversation(
    conn: &Connection,
    course_id: Option<&str>,
    provider_id: Option<&str>,
    title: &str,
) -> AppResult<AiConversation> {
    let id = Uuid::new_v4().to_string();
    let now = now_iso();
    let clean_title = if title.trim().is_empty() {
        "新学习对话"
    } else {
        title.trim()
    };
    conn.execute(
        "INSERT INTO ai_conversations (id, course_id, provider_id, title, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
        params![id, course_id, provider_id, clean_title, now],
    )?;
    conn.query_row(
        "SELECT id, course_id, provider_id, title, created_at, updated_at
           FROM ai_conversations WHERE id = ?1",
        params![id],
        |r| {
            Ok(AiConversation {
                id: r.get(0)?,
                course_id: r.get(1)?,
                provider_id: r.get(2)?,
                title: r.get(3)?,
                created_at: r.get(4)?,
                updated_at: r.get(5)?,
            })
        },
    )
    .map_err(AppError::from)
}

pub fn list_ai_messages(conn: &Connection, conversation_id: &str) -> AppResult<Vec<AiMessage>> {
    let mut stmt = conn.prepare(
        "SELECT id, conversation_id, role, content_md, created_at
           FROM ai_messages
          WHERE conversation_id = ?1 AND deleted_at IS NULL
          ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![conversation_id], |r| {
        Ok(AiMessage {
            id: r.get(0)?,
            conversation_id: r.get(1)?,
            role: r.get(2)?,
            content_md: r.get(3)?,
            created_at: r.get(4)?,
        })
    })?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn append_ai_message(
    conn: &Connection,
    conversation_id: &str,
    role: &str,
    content_md: &str,
) -> AppResult<AiMessage> {
    if !MESSAGE_ROLES.contains(&role) {
        return Err(AppError::Validation(format!("不支持的消息角色：{role}")));
    }
    let id = Uuid::new_v4().to_string();
    let now = now_iso();
    in_savepoint(conn, "sp_append_ai_msg", |tx| {
        tx.execute(
            "INSERT INTO ai_messages (id, conversation_id, role, content_md, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![id, conversation_id, role, content_md, now],
        )?;
        tx.execute(
            "UPDATE ai_conversations SET updated_at = ?1 WHERE id = ?2",
            params![now, conversation_id],
        )?;
        Ok(())
    })?;
    conn.query_row(
        "SELECT id, conversation_id, role, content_md, created_at FROM ai_messages WHERE id = ?1",
        params![id],
        |r| {
            Ok(AiMessage {
                id: r.get(0)?,
                conversation_id: r.get(1)?,
                role: r.get(2)?,
                content_md: r.get(3)?,
                created_at: r.get(4)?,
            })
        },
    )
    .map_err(AppError::from)
}

/// Zero-token local FTS5 retrieval: selects top-K matching note snippets
fn truncate_chars(raw: &str, max_chars: usize) -> String {
    let compact = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = compact.chars();
    let head: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{head}…")
    } else {
        head
    }
}

/// Builds a compact, zero-token study profile for the selected course (or all
/// courses when `course_id` is `None`), covering recent notes, mistakes,
/// flashcard mastery/weak items, review activity, and workbook documents.
/// Shared by the built-in AI prompt (via `build_ai_rag_context`) and the MCP
/// `get_course_context` tool so neither answers blindly without knowing what
/// the student has actually studied.
pub fn build_study_profile_text(conn: &Connection, course_id: Option<&str>) -> AppResult<String> {
    let scope_label = match course_id {
        Some(id) => conn
            .query_row(
                "SELECT name FROM courses WHERE id = ?1 AND deleted_at IS NULL",
                params![id],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .unwrap_or_else(|| "当前课程".to_string()),
        None => "全部课程".to_string(),
    };

    let (note_count, mistake_count): (i64, i64) = match course_id {
        Some(id) => conn.query_row(
            "SELECT COUNT(*),
                    COALESCE(SUM(CASE WHEN note_type = 'mistake' THEN 1 ELSE 0 END), 0)
               FROM notes
              WHERE course_id = ?1 AND deleted_at IS NULL",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?,
        None => conn.query_row(
            "SELECT COUNT(*),
                    COALESCE(SUM(CASE WHEN note_type = 'mistake' THEN 1 ELSE 0 END), 0)
               FROM notes
              WHERE deleted_at IS NULL",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?,
    };

    let now = now_iso();
    let (card_count, due_count, weak_count): (i64, i64, i64) = match course_id {
        Some(id) => conn.query_row(
            "SELECT COUNT(*),
                    COALESCE(SUM(CASE WHEN due <= ?2 THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN lapses > 0 THEN 1 ELSE 0 END), 0)
               FROM flashcards
              WHERE course_id = ?1 AND deleted_at IS NULL",
            params![id, now],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?,
        None => conn.query_row(
            "SELECT COUNT(*),
                    COALESCE(SUM(CASE WHEN due <= ?1 THEN 1 ELSE 0 END), 0),
                    COALESCE(SUM(CASE WHEN lapses > 0 THEN 1 ELSE 0 END), 0)
               FROM flashcards
              WHERE deleted_at IS NULL",
            params![now],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?,
    };

    let (recent_review_days, recent_review_count): (i64, i64) = match course_id {
        Some(id) => conn.query_row(
            "SELECT COUNT(DISTINCT date(r.created_at, 'localtime')), COUNT(*)
               FROM card_review_logs r
               JOIN flashcards f ON f.id = r.card_id
              WHERE r.deleted_at IS NULL
                AND f.course_id = ?1
                AND date(r.created_at, 'localtime') >= date('now', 'localtime', '-6 days')",
            params![id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?,
        None => conn.query_row(
            "SELECT COUNT(DISTINCT date(created_at, 'localtime')), COUNT(*)
               FROM card_review_logs
              WHERE deleted_at IS NULL
                AND date(created_at, 'localtime') >= date('now', 'localtime', '-6 days')",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?,
    };

    let doc_count: i64 = match course_id {
        Some(id) => conn.query_row(
            "SELECT COUNT(*) FROM documents WHERE course_id = ?1 AND deleted_at IS NULL",
            params![id],
            |row| row.get(0),
        )?,
        None => conn.query_row(
            "SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?,
    };

    let mut lines = vec![
        format!(
            "范围：{scope_label}｜笔记 {note_count} 篇（错题 {mistake_count} 篇）｜闪卡 {card_count} 张（待复习 {due_count} 张，易忘 {weak_count} 张）｜文档 {doc_count} 本｜近 7 天复习 {recent_review_days} 天（{recent_review_count} 次）"
        ),
    ];

    // Recent notes so AI knows the student's actual topics/terminology.
    let recent_notes: Vec<(String, String)> = {
        let mut out = Vec::new();
        let sql = if course_id.is_some() {
            "SELECT title, note_type FROM notes
              WHERE course_id = ?1 AND deleted_at IS NULL
              ORDER BY updated_at DESC LIMIT 8"
        } else {
            "SELECT title, note_type FROM notes
              WHERE deleted_at IS NULL
              ORDER BY updated_at DESC LIMIT 8"
        };
        let mut stmt = conn.prepare(sql)?;
        let mapper = |row: &Row<'_>| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?));
        let rows = if let Some(id) = course_id {
            stmt.query_map(params![id], mapper)?
        } else {
            stmt.query_map([], mapper)?
        };
        for row in rows {
            out.push(row?);
        }
        out
    };
    if !recent_notes.is_empty() {
        let items: Vec<String> = recent_notes
            .iter()
            .map(|(title, ntype)| format!("《{}》({})", truncate_chars(title, 32), ntype))
            .collect();
        lines.push(format!("近期笔记：{}", items.join("、")));
    }

    // Weak or due flashcards (prioritize lapses > 0, then earliest due).
    let weak_cards: Vec<(String, i64, i64, i64)> = {
        let mut out = Vec::new();
        let sql = if course_id.is_some() {
            "SELECT front_md, lapses, reps, state FROM flashcards
              WHERE course_id = ?1 AND deleted_at IS NULL
              ORDER BY lapses DESC, due ASC LIMIT 6"
        } else {
            "SELECT front_md, lapses, reps, state FROM flashcards
              WHERE deleted_at IS NULL
              ORDER BY lapses DESC, due ASC LIMIT 6"
        };
        let mut stmt = conn.prepare(sql)?;
        let mapper = |row: &Row<'_>| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
            ))
        };
        let rows = if let Some(id) = course_id {
            stmt.query_map(params![id], mapper)?
        } else {
            stmt.query_map([], mapper)?
        };
        for row in rows {
            out.push(row?);
        }
        out
    };
    if !weak_cards.is_empty() {
        let items: Vec<String> = weak_cards
            .iter()
            .map(|(front, lapses, reps, state)| {
                let state_label = match state {
                    0 => "新卡",
                    1 => "学习中",
                    2 => "复习中",
                    3 => "重学中",
                    _ => "复习中",
                };
                if *lapses > 0 {
                    format!("「{}」(错{lapses}次/练{reps}次)", truncate_chars(front, 28))
                } else {
                    format!("「{}」({state_label}/练{reps}次)", truncate_chars(front, 28))
                }
            })
            .collect();
        lines.push(format!("薄弱/待复习闪卡：{}", items.join("；")));
    }

    // Recent documents/workbooks.
    let docs: Vec<String> = {
        let mut out = Vec::new();
        let sql = if course_id.is_some() {
            "SELECT title FROM documents
              WHERE course_id = ?1 AND deleted_at IS NULL
              ORDER BY updated_at DESC LIMIT 6"
        } else {
            "SELECT title FROM documents
              WHERE deleted_at IS NULL
              ORDER BY updated_at DESC LIMIT 6"
        };
        let mut stmt = conn.prepare(sql)?;
        let mapper = |row: &Row<'_>| row.get::<_, String>(0);
        let rows = if let Some(id) = course_id {
            stmt.query_map(params![id], mapper)?
        } else {
            stmt.query_map([], mapper)?
        };
        for row in rows {
            out.push(row?);
        }
        out
    };
    if !docs.is_empty() {
        let items: Vec<String> = docs.iter().map(|t| truncate_chars(t, 28)).collect();
        lines.push(format!("课程资料/做题本：{}", items.join("、")));
    }

    Ok(lines.join("\n"))
}

/// so the LLM only receives compact relevant context rather than the entire DB.
pub fn build_ai_rag_context(
    conn: &Connection,
    query: &str,
    course_id: Option<&str>,
    limit: Option<i64>,
) -> AppResult<AiRagContext> {
    let profile = build_study_profile_text(conn, course_id).unwrap_or_default();
    let hits = search_notes(conn, query, course_id, Some(limit.unwrap_or(5).clamp(1, 10)))?;
    let mut matched_titles = Vec::with_capacity(hits.len());
    let mut context_text = String::new();

    if !profile.trim().is_empty() {
        context_text.push_str(&format!("【课程学情快照】\n{profile}\n\n"));
    }

    if !hits.is_empty() {
        context_text.push_str("【相关笔记片段】\n");
    }
    for (idx, hit) in hits.iter().enumerate() {
        matched_titles.push(hit.note.title.clone());
        let body: String = hit.note.content_md.chars().take(600).collect();
        context_text.push_str(&format!(
            "[笔记 {}] 标题：{}\n类型：{}\n正文片段：{}\n\n",
            idx + 1,
            hit.note.title,
            hit.note.note_type,
            body.trim()
        ));
    }

    Ok(AiRagContext {
        context_text,
        matched_count: matched_titles.len(),
        matched_titles,
    })
}
