//! Customizable prompt templates for background study-task processing
//! (mistake analysis / weekly review / variation questions).
//! Stored locally in `app_settings` (key `prompt_templates_v1`), never synced.

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

pub const SETTING_KEY: &str = "prompt_templates_v1";
pub const MAX_TEMPLATE_CHARS: usize = 4000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptTemplates {
    /// 错题解析模板
    pub mistake_analysis: String,
    /// 复盘模板
    pub review: String,
    /// 变式题模板
    pub variation: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptTemplatesPayload {
    pub defaults: PromptTemplates,
    pub current: PromptTemplates,
    pub is_custom: bool,
}

impl PromptTemplates {
    pub fn defaults() -> Self {
        Self {
            mistake_analysis: "按「看题抓信号 → 直觉与试错 → 关键破局与动机 → 严谨推导（每步标依据）→ 迁移套路与易错点」整理这道错题。\n先用一句话点明这道题考什么，再逐层展开；公式用 LaTeX；看不清的地方明确标出，不要瞎猜。".into(),
            review: "按课程汇总近 7 天学习数据：先给总评与最大问题，再分科列出薄弱点、错因 Top 3、到期与高频遗忘闪卡，最后给出未来 3 天可执行的复习与错题重刷计划。\n只使用工具返回的真实数据，不要编造数字。".into(),
            variation: "基于原题生成 2 道变式题：一道同模型换数字/条件，一道换问法或逆向设问。\n每道题给出：题目、关键突破口、完整解答与易错提醒，并为每道变式题配 1 张问答闪卡。".into(),
        }
    }
}

pub fn sanitize(input: &PromptTemplates) -> AppResult<PromptTemplates> {
    let check = |label: &str, value: &str| -> AppResult<String> {
        let trimmed = value.trim();
        if trimmed.chars().count() > MAX_TEMPLATE_CHARS {
            return Err(AppError::Validation(format!(
                "{label}模板过长（最多 {MAX_TEMPLATE_CHARS} 字）"
            )));
        }
        Ok(trimmed.to_string())
    };
    Ok(PromptTemplates {
        mistake_analysis: check("错题解析", &input.mistake_analysis)?,
        review: check("复盘", &input.review)?,
        variation: check("变式题", &input.variation)?,
    })
}

fn read_raw(conn: &Connection) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![SETTING_KEY],
            |row| row.get::<_, String>(0),
        )
        .optional()?)
}

/// Effective templates (custom fields override defaults field-by-field).
pub fn load_effective(conn: &Connection) -> AppResult<PromptTemplates> {
    let defaults = PromptTemplates::defaults();
    let Some(raw) = read_raw(conn)? else {
        return Ok(defaults);
    };
    let Ok(custom) = serde_json::from_str::<PromptTemplates>(&raw) else {
        return Ok(defaults);
    };
    let pick = |value: &str, fallback: &str| {
        let trimmed = value.trim();
        if trimmed.is_empty() {
            fallback.to_string()
        } else {
            trimmed.chars().take(MAX_TEMPLATE_CHARS).collect()
        }
    };
    Ok(PromptTemplates {
        mistake_analysis: pick(&custom.mistake_analysis, &defaults.mistake_analysis),
        review: pick(&custom.review, &defaults.review),
        variation: pick(&custom.variation, &defaults.variation),
    })
}

pub fn load_payload(conn: &Connection) -> AppResult<PromptTemplatesPayload> {
    let defaults = PromptTemplates::defaults();
    let is_custom = read_raw(conn)?.is_some();
    let current = load_effective(conn)?;
    Ok(PromptTemplatesPayload {
        defaults,
        current,
        is_custom,
    })
}

pub fn save(conn: &Connection, input: &PromptTemplates) -> AppResult<PromptTemplatesPayload> {
    let cleaned = sanitize(input)?;
    let serialized = serde_json::to_string(&cleaned)
        .map_err(|err| AppError::Validation(format!("模板序列化失败：{err}")))?;
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![SETTING_KEY, serialized, crate::db::repo::now_iso()],
    )?;
    load_payload(conn)
}

pub fn reset(conn: &Connection) -> AppResult<PromptTemplatesPayload> {
    conn.execute("DELETE FROM app_settings WHERE key = ?1", params![SETTING_KEY])?;
    load_payload(conn)
}

/// Text appended to the MCP `initialize.instructions` so external harnesses
/// pick up the user's customized templates. Empty when nothing was customized.
pub fn instructions_suffix(conn: &Connection) -> String {
    let Ok(Some(_)) = read_raw(conn) else {
        return String::new();
    };
    let Ok(current) = load_effective(conn) else {
        return String::new();
    };
    format!(
        "【用户自定义提示词模板（可在知枢设置中修改，优先按此执行）】\n- 错题解析模板：{}\n- 复盘模板：{}\n- 变式题模板：{}",
        current.mistake_analysis, current.review, current.variation
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Database;

    #[test]
    fn defaults_roundtrip_and_override_reset() {
        let db = Database::open_in_memory().unwrap();
        let payload = db.with_conn(|conn| load_payload(conn)).unwrap();
        assert!(!payload.is_custom);
        assert_eq!(payload.current, PromptTemplates::defaults());
        assert!(payload.defaults.mistake_analysis.contains("错题"));
        assert!(payload.defaults.review.contains("复盘") || payload.defaults.review.contains("汇总"));
        assert!(payload.defaults.variation.contains("变式"));

        db.with_conn(|conn| {
            let mut next = PromptTemplates::defaults();
            next.variation = "生成 3 道变式题，按难度递进。".into();
            next.review = "  ".into(); // blank falls back to default
            let saved = save(conn, &next)?;
            assert!(saved.is_custom);
            assert_eq!(saved.current.variation, "生成 3 道变式题，按难度递进。");
            assert_eq!(saved.current.review, PromptTemplates::defaults().review);
            let suffix = instructions_suffix(conn);
            assert!(suffix.contains("生成 3 道变式题"));
            assert!(suffix.contains("用户自定义提示词模板"));

            let too_long = PromptTemplates {
                mistake_analysis: "字".repeat(MAX_TEMPLATE_CHARS + 1),
                ..PromptTemplates::defaults()
            };
            assert!(save(conn, &too_long).is_err());

            let reset_payload = reset(conn)?;
            assert!(!reset_payload.is_custom);
            assert_eq!(reset_payload.current, PromptTemplates::defaults());
            assert!(instructions_suffix(conn).is_empty());
            Ok(())
        })
        .unwrap();
    }
}
