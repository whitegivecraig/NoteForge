use std::collections::HashSet;

use rusqlite::{params, Connection};

use crate::error::{AppError, AppResult};
use crate::models::{
    CreateFlashcardInput, CreateNoteInput, ExportFile, FlashcardExportResult, ImportPreview,
    ImportPreviewItem, ImportReport, ImportTextFile, ObsidianExportResult,
};

use super::flashcards;
use super::repo;

// ---------------------------------------------------------------------------
// Obsidian-compatible Markdown export
// ---------------------------------------------------------------------------

fn sanitize_path_segment(raw: &str, fallback: &str) -> String {
    let mut out = String::new();
    for ch in raw.trim().chars() {
        if ch == '/' || ch == '\\' || ch == ':' || ch == '*' || ch == '?' || ch == '"' || ch == '<'
            || ch == '>' || ch == '|' || ch.is_control()
        {
            out.push('_');
        } else if ch == '\n' || ch == '\r' || ch == '\t' {
            out.push(' ');
        } else {
            out.push(ch);
        }
    }
    let mut cleaned = out.trim().trim_end_matches('.').trim().to_string();
    if cleaned.is_empty() {
        cleaned = fallback.to_string();
    }
    if cleaned.chars().count() > 80 {
        cleaned = cleaned.chars().take(80).collect::<String>().trim().to_string();
    }
    if cleaned.is_empty() {
        fallback.to_string()
    } else {
        cleaned
    }
}

fn yaml_quoted(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_string())
}

fn unique_file_path(used: &mut HashSet<String>, dir: &str, base: &str) -> String {
    let mut candidate = format!("{dir}/{base}.md");
    let mut index = 2usize;
    while used.contains(&candidate) {
        candidate = format!("{dir}/{base} ({index}).md");
        index += 1;
    }
    used.insert(candidate.clone());
    candidate
}

/// Produces a file tree (path + text) that can be dropped into an Obsidian vault:
/// YAML frontmatter, course folders, `[[wikilinks]]` preserved, per-file titles.
pub fn export_workspace_obsidian(
    conn: &Connection,
    course_id: Option<&str>,
) -> AppResult<ObsidianExportResult> {
    let courses = repo::list_courses(conn)?;
    let selected: Vec<_> = match course_id {
        Some(id) => courses.into_iter().filter(|c| c.id == id).collect(),
        None => courses,
    };

    let mut used = HashSet::new();
    let mut files: Vec<ExportFile> = Vec::new();
    let mut note_count = 0usize;

    for course in &selected {
        let course_folder = sanitize_path_segment(&course.name, "未命名课程");
        let dir = format!("NoteForge/{course_folder}");
        let notes = repo::list_notes(conn, Some(&course.id), Some(500))?;
        for note in notes {
            note_count += 1;
            let base = sanitize_path_segment(&note.title, "未命名笔记");
            let path = unique_file_path(&mut used, &dir, &base);
            let tags_yaml = note
                .tags
                .iter()
                .map(|t| yaml_quoted(t))
                .collect::<Vec<_>>()
                .join(", ");
            let mut content = String::new();
            content.push_str("---\n");
            content.push_str(&format!("title: {}\n", yaml_quoted(&note.title)));
            content.push_str(&format!("course: {}\n", yaml_quoted(&course.name)));
            content.push_str(&format!("note_type: {}\n", yaml_quoted(&note.note_type)));
            content.push_str(&format!("tags: [{tags_yaml}]\n"));
            content.push_str(&format!("created: {}\n", yaml_quoted(&note.created_at)));
            content.push_str(&format!("updated: {}\n", yaml_quoted(&note.updated_at)));
            content.push_str("---\n\n");
            let body = note.content_md.trim();
            if body.is_empty() {
                content.push_str(&format!("# {}\n", note.title));
            } else {
                content.push_str(body);
                if !body.ends_with('\n') {
                    content.push('\n');
                }
            }
            files.push(ExportFile { path, content });
        }
    }

    Ok(ObsidianExportResult {
        files,
        course_count: selected.len(),
        note_count,
    })
}

// ---------------------------------------------------------------------------
// Anki-compatible flashcard CSV / TSV export
// ---------------------------------------------------------------------------

fn csv_escape(field: &str) -> String {
    let mut out = String::with_capacity(field.len() + 2);
    out.push('"');
    for ch in field.chars() {
        if ch == '"' {
            out.push('"');
        }
        out.push(ch);
    }
    out.push('"');
    out
}

fn anki_cell(raw: &str) -> String {
    raw.replace("\r\n", "\n")
        .replace('\r', "\n")
        .replace('\n', "<br>")
}

/// Exports active flashcards in Anki's text-import friendly CSV format
/// (`#separator:Comma`, HTML enabled, front / back / space-separated tags).
pub fn export_flashcards_anki_csv(
    conn: &Connection,
    course_id: Option<&str>,
) -> AppResult<FlashcardExportResult> {
    // Validate a requested course exists so typos fail loudly instead of exporting 0 cards.
    if let Some(id) = course_id {
        repo::get_course(conn, id)?;
    }
    let mut sql = String::from(
        "SELECT f.front_md, f.back_md, f.tags
           FROM flashcards f
           JOIN courses c ON c.id = f.course_id AND c.deleted_at IS NULL
          WHERE f.deleted_at IS NULL",
    );
    if course_id.is_some() {
        sql.push_str(" AND f.course_id = ?1");
    }
    sql.push_str(" ORDER BY c.sort_order ASC, c.created_at ASC, f.created_at ASC");

    let mut stmt = conn.prepare(&sql)?;
    let mut cards: Vec<(String, String, String)> = Vec::new();
    {
        let mapper = |row: &rusqlite::Row<'_>| -> rusqlite::Result<(String, String, String)> {
            let raw_tags: String = row.get(2)?;
            let tags = repo::parse_tags(&raw_tags).join(" ");
            Ok((row.get(0)?, row.get(1)?, tags))
        };
        let rows = match course_id {
            Some(id) => stmt.query_map(params![id], mapper)?,
            None => stmt.query_map([], mapper)?,
        };
        for row in rows {
            cards.push(row?);
        }
    }

    let mut out = String::new();
    out.push_str("#separator:Comma\n");
    out.push_str("#html:true\n");
    out.push_str("#columns:Front,Back,Tags\n");
    for (front, back, tags) in &cards {
        out.push_str(&csv_escape(&anki_cell(front)));
        out.push(',');
        out.push_str(&csv_escape(&anki_cell(back)));
        out.push(',');
        out.push_str(&csv_escape(tags));
        out.push('\n');
    }
    Ok(FlashcardExportResult {
        content: out,
        card_count: cards.len(),
    })
}

// ---------------------------------------------------------------------------
// Markdown batch import (folder export from Obsidian / plain .md files)
// ---------------------------------------------------------------------------

struct ParsedMarkdown {
    title: String,
    content_md: String,
    tags: Vec<String>,
}

fn strip_quotes(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.len() >= 2 {
        let bytes = trimmed.as_bytes();
        if (bytes[0] == b'"' && bytes[bytes.len() - 1] == b'"')
            || (bytes[0] == b'\'' && bytes[bytes.len() - 1] == b'\'')
        {
            return trimmed[1..trimmed.len() - 1].trim().to_string();
        }
    }
    trimmed.to_string()
}

fn parse_tag_value(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    let inner = trimmed
        .strip_prefix('[')
        .and_then(|v| v.strip_suffix(']'))
        .unwrap_or(trimmed);
    inner
        .split([',', ' '])
        .map(|part| strip_quotes(part).trim_start_matches('#').trim().to_string())
        .filter(|tag| !tag.is_empty())
        .collect()
}

fn parse_frontmatter(content: &str) -> (Option<String>, Vec<String>, String) {
    let normalized = content.replace("\r\n", "\n");
    if let Some(rest) = normalized.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let yaml = &rest[..end];
            let body_start = end + "\n---".len();
            let body = rest[body_start..].trim_start_matches('\n').to_string();
            let mut title: Option<String> = None;
            let mut tags: Vec<String> = Vec::new();
            let mut in_tags_list = false;
            for line in yaml.lines() {
                let trimmed = line.trim();
                if let Some(value) = trimmed.strip_prefix("title:") {
                    let t = strip_quotes(value);
                    if !t.is_empty() {
                        title = Some(t);
                    }
                    in_tags_list = false;
                } else if let Some(value) = trimmed.strip_prefix("tags:") {
                    let value = value.trim();
                    if value.is_empty() {
                        in_tags_list = true;
                    } else {
                        tags.extend(parse_tag_value(value));
                        in_tags_list = false;
                    }
                } else if in_tags_list && trimmed.starts_with("- ") {
                    let tag = strip_quotes(&trimmed[2..])
                        .trim_start_matches('#')
                        .trim()
                        .to_string();
                    if !tag.is_empty() {
                        tags.push(tag);
                    }
                } else {
                    in_tags_list = false;
                }
            }
            return (title, tags, body);
        }
    }
    (None, Vec::new(), normalized)
}

fn parse_markdown_file(file: &ImportTextFile) -> ParsedMarkdown {
    let (fm_title, mut tags, body) = parse_frontmatter(&file.content);
    let mut title = fm_title.unwrap_or_default();
    if title.trim().is_empty() {
        // First H1 heading wins; otherwise use the file stem.
        for line in body.lines().take(20) {
            let trimmed = line.trim();
            if let Some(heading) = trimmed.strip_prefix("# ") {
                let candidate = heading.trim().trim_end_matches('#').trim();
                if !candidate.is_empty() {
                    title = candidate.to_string();
                    break;
                }
            }
        }
    }
    if title.trim().is_empty() {
        let stem = file
            .name
            .rsplit('/')
            .next()
            .unwrap_or(&file.name)
            .trim_end_matches(".markdown")
            .trim_end_matches(".md")
            .trim_end_matches(".txt");
        title = stem.trim().to_string();
    }
    tags = repo::normalize_tags(tags).unwrap_or_default();
    ParsedMarkdown {
        title,
        content_md: body.trim().to_string(),
        tags,
    }
}

fn active_note_titles(conn: &Connection, course_id: &str) -> AppResult<HashSet<String>> {
    let mut stmt = conn.prepare(
        "SELECT title FROM notes WHERE course_id = ?1 AND deleted_at IS NULL",
    )?;
    let rows = stmt.query_map(params![course_id], |r| r.get::<_, String>(0))?;
    let mut set = HashSet::new();
    for row in rows {
        set.insert(row?.trim().to_lowercase());
    }
    Ok(set)
}

pub fn preview_markdown_import(
    conn: &Connection,
    course_id: &str,
    files: &[ImportTextFile],
) -> AppResult<ImportPreview> {
    repo::get_course(conn, course_id)?;
    let existing = active_note_titles(conn, course_id)?;
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    let (mut new_count, mut duplicate_count, mut invalid_count) = (0, 0, 0);

    for file in files {
        let parsed = parse_markdown_file(file);
        let title_clean = repo::clean_title(&parsed.title);
        let title_key = match &title_clean {
            Ok(t) => t.trim().to_lowercase(),
            Err(_) => parsed.title.trim().to_lowercase(),
        };
        let (status, detail, title) = match title_clean {
            Err(err) => {
                invalid_count += 1;
                ("invalid".to_string(), err.to_string(), parsed.title.clone())
            }
            Ok(title) => {
                if parsed.content_md.len() > 2_000_000 {
                    invalid_count += 1;
                    ("invalid".to_string(), "正文超过 2 MB 上限".to_string(), title)
                } else if existing.contains(&title_key) || seen.contains(&title_key) {
                    duplicate_count += 1;
                    (
                        "duplicate".to_string(),
                        "已有同名笔记，导入时会跳过".to_string(),
                        title,
                    )
                } else {
                    seen.insert(title_key);
                    new_count += 1;
                    ("new".to_string(), format!("{} 字", parsed.content_md.chars().count()), title)
                }
            }
        };
        items.push(ImportPreviewItem {
            file_name: file.name.clone(),
            title,
            status,
            detail,
        });
    }
    Ok(ImportPreview {
        items,
        new_count,
        duplicate_count,
        invalid_count,
    })
}

pub fn import_markdown_files(
    conn: &Connection,
    course_id: &str,
    files: &[ImportTextFile],
) -> AppResult<ImportReport> {
    repo::get_course(conn, course_id)?;
    let mut inserted = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;
    let mut messages: Vec<String> = Vec::new();

    for file in files {
        let parsed = parse_markdown_file(file);
        let title = match repo::clean_title(&parsed.title) {
            Ok(t) => t,
            Err(err) => {
                failed += 1;
                messages.push(format!("{}：{err}", file.name));
                continue;
            }
        };
        let existing = active_note_titles(conn, course_id)?;
        if existing.contains(&title.trim().to_lowercase()) {
            skipped += 1;
            continue;
        }
        let input = CreateNoteInput {
            course_id: course_id.to_string(),
            title: title.clone(),
            content_md: parsed.content_md,
            note_type: Some("note".to_string()),
            tags: if parsed.tags.is_empty() { None } else { Some(parsed.tags) },
            document_id: None,
            parent_id: None,
        };
        match repo::create_note(conn, &input) {
            Ok(_) => inserted += 1,
            Err(err) => {
                failed += 1;
                messages.push(format!("{}：{err}", file.name));
            }
        }
    }
    Ok(ImportReport {
        inserted,
        skipped,
        failed,
        messages,
    })
}

// ---------------------------------------------------------------------------
// Anki CSV / TSV import
// ---------------------------------------------------------------------------

fn parse_delimited(input: &str, delimiter: char) -> Vec<Vec<String>> {
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = input.chars().peekable();
    let mut field_started = false;

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
        } else if ch == '"' && field.is_empty() {
            in_quotes = true;
            field_started = true;
        } else if ch == delimiter {
            row.push(std::mem::take(&mut field));
            field_started = false;
        } else if ch == '\n' || ch == '\r' {
            if ch == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            if field_started || !field.is_empty() || !row.is_empty() {
                row.push(std::mem::take(&mut field));
                rows.push(std::mem::take(&mut row));
            }
            field_started = false;
        } else {
            field.push(ch);
        }
    }
    if field_started || !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

fn anki_html_to_md(raw: &str) -> String {
    raw.replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .trim()
        .to_string()
}

struct AnkiRow {
    line_no: usize,
    front: String,
    back: String,
    tags: Vec<String>,
}

fn parse_anki_rows(content: &str) -> AppResult<Vec<AnkiRow>> {
    let normalized = content.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let mut delimiter = '\t';
    let mut explicit = false;
    for line in normalized.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("#separator:") {
            explicit = true;
            delimiter = match rest.trim().to_ascii_lowercase().as_str() {
                "tab" => '\t',
                "comma" => ',',
                "semicolon" => ';',
                "pipe" => '|',
                other => {
                    return Err(AppError::Validation(format!(
                        "不支持的 Anki 分隔符：{other}"
                    )))
                }
            };
        }
    }
    if !explicit && !normalized.contains('\t') {
        delimiter = ',';
    }
    let filtered: String = normalized
        .lines()
        .filter(|line| !line.trim_start().starts_with('#'))
        .collect::<Vec<_>>()
        .join("\n");
    let parsed = parse_delimited(&filtered, delimiter);
    let mut rows = Vec::new();
    for (index, fields) in parsed.into_iter().enumerate() {
        let front = anki_html_to_md(fields.first().map(String::as_str).unwrap_or(""));
        let back = anki_html_to_md(fields.get(1).map(String::as_str).unwrap_or(""));
        if front.is_empty() && back.is_empty() {
            continue;
        }
        let raw_tags = fields.get(2).map(String::as_str).unwrap_or("");
        let tags: Vec<String> = raw_tags
            .split(|c: char| c.is_whitespace() || c == ',')
            .map(|t| t.trim_start_matches('#').trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        rows.push(AnkiRow {
            line_no: index + 1,
            front,
            back,
            tags,
        });
    }
    Ok(rows)
}

pub fn preview_flashcard_import(
    conn: &Connection,
    course_id: &str,
    content: &str,
) -> AppResult<ImportPreview> {
    repo::get_course(conn, course_id)?;
    if content.len() >= 2 && content.as_bytes().starts_with(b"PK") {
        return Err(AppError::Validation(
            "暂不支持直接导入 .apkg 二进制包，请在 Anki 中导出为“纯文本 CSV/TSV”后再导入".into(),
        ));
    }
    let rows = parse_anki_rows(content)?;
    if rows.len() > 5000 {
        return Err(AppError::Validation("单次最多导入 5000 张闪卡".into()));
    }
    let existing = flashcards::list_flashcards(conn, Some(course_id), false, Some(500))?;
    let mut seen: HashSet<(String, String)> = existing
        .into_iter()
        .map(|c| (c.front_md.trim().to_string(), c.back_md.trim().to_string()))
        .collect();
    let mut items = Vec::new();
    let (mut new_count, mut duplicate_count, mut invalid_count) = (0, 0, 0);
    for row in rows {
        let key = (row.front.clone(), row.back.clone());
        let status = if row.front.is_empty() || row.back.is_empty() {
            invalid_count += 1;
            "invalid"
        } else if seen.contains(&key) {
            duplicate_count += 1;
            "duplicate"
        } else {
            seen.insert(key);
            new_count += 1;
            "new"
        };
        let detail = match status {
            "invalid" => "正面或背面为空".to_string(),
            "duplicate" => "内容与已有闪卡相同，导入时会跳过".to_string(),
            _ => row.tags.join(" "),
        };
        let preview_title: String = row.front.chars().take(60).collect();
        items.push(ImportPreviewItem {
            file_name: format!("第 {} 行", row.line_no),
            title: preview_title,
            status: status.to_string(),
            detail,
        });
    }
    Ok(ImportPreview {
        items,
        new_count,
        duplicate_count,
        invalid_count,
    })
}

pub fn import_flashcards_text(
    conn: &Connection,
    course_id: &str,
    content: &str,
) -> AppResult<ImportReport> {
    repo::get_course(conn, course_id)?;
    if content.len() >= 2 && content.as_bytes().starts_with(b"PK") {
        return Err(AppError::Validation(
            "暂不支持直接导入 .apkg 二进制包，请在 Anki 中导出为“纯文本 CSV/TSV”后再导入".into(),
        ));
    }
    let rows = parse_anki_rows(content)?;
    if rows.len() > 5000 {
        return Err(AppError::Validation("单次最多导入 5000 张闪卡".into()));
    }
    let existing = flashcards::list_flashcards(conn, Some(course_id), false, Some(500))?;
    let mut seen: HashSet<(String, String)> = existing
        .into_iter()
        .map(|c| (c.front_md.trim().to_string(), c.back_md.trim().to_string()))
        .collect();
    let mut inserted = 0usize;
    let mut skipped = 0usize;
    let mut failed = 0usize;
    let mut messages = Vec::new();
    for row in rows {
        if row.front.is_empty() || row.back.is_empty() {
            skipped += 1;
            continue;
        }
        let key = (row.front.clone(), row.back.clone());
        if !seen.insert(key) {
            skipped += 1;
            continue;
        }
        let input = CreateFlashcardInput {
            course_id: course_id.to_string(),
            note_id: None,
            excerpt_id: None,
            front_md: row.front,
            back_md: row.back,
            source_type: Some("manual".to_string()),
            tags: if row.tags.is_empty() { None } else { Some(row.tags) },
        };
        match flashcards::create_flashcard(conn, &input) {
            Ok(_) => inserted += 1,
            Err(err) => {
                failed += 1;
                messages.push(format!("第 {} 行：{err}", row.line_no));
            }
        }
    }
    Ok(ImportReport {
        inserted,
        skipped,
        failed,
        messages,
    })
}