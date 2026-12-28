use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::db::repo::{in_savepoint, now_iso};
use crate::error::{AppError, AppResult};
use crate::models::{
    AnnotationItem, CreateAnnotationInput, CreateDocumentInput, CreateExcerptInput, DocumentItem,
    ExcerptItem,
};

const DOC_TYPES: [&str; 4] = ["pdf", "epub", "markdown", "other"];
const EXCERPT_TYPES: [&str; 2] = ["text", "image_crop"];
const ANNO_TYPES: [&str; 5] = ["ink", "highlight", "underline", "note", "shape"];

fn map_document(row: &Row<'_>) -> rusqlite::Result<DocumentItem> {
    let file_path: String = row.get(3)?;
    // 仅云端模式下，同步来的文档只有元数据、本机磁盘上还没有 PDF。
    let local_available = file_path.starts_with("scratch://") || Path::new(&file_path).is_file();
    Ok(DocumentItem {
        id: row.get(0)?,
        course_id: row.get(1)?,
        title: row.get(2)?,
        file_path,
        file_type: row.get(4)?,
        page_count: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
        local_available,
    })
}

fn map_excerpt(row: &Row<'_>) -> rusqlite::Result<ExcerptItem> {
    let content: Option<String> = row.get(4)?;
    Ok(ExcerptItem {
        id: row.get(0)?,
        document_id: row.get(1)?,
        page_number: row.get(2)?,
        excerpt_type: row.get(3)?,
        content_text: content.unwrap_or_default(),
        image_path: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
    })
}

pub fn list_documents(conn: &Connection, course_id: Option<&str>) -> AppResult<Vec<DocumentItem>> {
    let mut stmt = conn.prepare(
        "SELECT d.id, d.course_id, d.title, d.file_path, d.file_type, d.page_count, d.created_at, d.updated_at
           FROM documents d
           JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
          WHERE d.deleted_at IS NULL
            AND (?1 IS NULL OR d.course_id = ?1)
          ORDER BY d.updated_at DESC",
    )?;
    let rows = stmt.query_map(params![course_id], map_document)?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn create_document(conn: &Connection, input: &CreateDocumentInput) -> AppResult<DocumentItem> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err(AppError::Validation("文档标题不能为空".into()));
    }
    let file_path = input.file_path.trim();
    if file_path.is_empty() {
        return Err(AppError::Validation("文档路径不能为空".into()));
    }
    let file_type = input.file_type.as_deref().unwrap_or("pdf").trim();
    if !DOC_TYPES.contains(&file_type) {
        return Err(AppError::Validation(format!("不支持的文档类型：{file_type}")));
    }

    let course_exists: Option<String> = conn
        .query_row(
            "SELECT id FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            params![input.course_id],
            |r| r.get(0),
        )
        .optional()?;
    if course_exists.is_none() {
        return Err(AppError::NotFound(format!("课程 {} 不存在或已删除", input.course_id)));
    }

    let id = Uuid::new_v4().to_string();
    let now = now_iso();
    let page_count = input.page_count.unwrap_or(1).max(1);
    conn.execute(
        "INSERT INTO documents (id, course_id, title, file_path, file_type, page_count, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
        params![id, input.course_id, title, file_path, file_type, page_count, now],
    )?;

    conn.query_row(
        "SELECT id, course_id, title, file_path, file_type, page_count, created_at, updated_at
           FROM documents WHERE id = ?1 AND deleted_at IS NULL",
        params![id],
        map_document,
    )
    .map_err(AppError::from)
}

pub fn delete_document(conn: &Connection, id: &str) -> AppResult<()> {
    in_savepoint(conn, "sp_delete_document", |tx| {
        let now = now_iso();
        let changed = tx.execute(
            "UPDATE documents SET deleted_at = ?1, updated_at = ?1
              WHERE id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        if changed == 0 {
            return Err(AppError::NotFound(format!("文档 {id} 不存在或已删除")));
        }
        tx.execute(
            "UPDATE excerpts SET deleted_at = ?1, updated_at = ?1
              WHERE document_id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE annotations SET deleted_at = ?1, updated_at = ?1
              WHERE document_id = ?2 AND deleted_at IS NULL",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE document_relations SET deleted_at = ?1, updated_at = ?1
              WHERE (primary_doc_id = ?2 OR related_doc_id = ?2) AND deleted_at IS NULL",
            params![now, id],
        )?;
        // Leave notes.document_id untouched: soft-deleted documents still satisfy the
        // foreign key, and keeping the link lets `restore_document` fully undo the delete.
        Ok(())
    })
}

pub fn restore_document(conn: &Connection, id: &str) -> AppResult<DocumentItem> {
    in_savepoint(conn, "sp_restore_document", |tx| {
        let prev_deleted_at: Option<String> = tx
            .query_row(
                "SELECT deleted_at FROM documents WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        let prev = prev_deleted_at
            .ok_or_else(|| AppError::NotFound(format!("文档 {id} 未处于已删除状态")))?;

        let now = now_iso();
        tx.execute(
            "UPDATE documents SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
            params![now, id],
        )?;
        tx.execute(
            "UPDATE excerpts SET deleted_at = NULL, updated_at = ?1
              WHERE document_id = ?2 AND deleted_at = ?3",
            params![now, id, prev],
        )?;
        tx.execute(
            "UPDATE annotations SET deleted_at = NULL, updated_at = ?1
              WHERE document_id = ?2 AND deleted_at = ?3",
            params![now, id, prev],
        )?;
        tx.execute(
            "UPDATE document_relations SET deleted_at = NULL, updated_at = ?1
              WHERE (primary_doc_id = ?2 OR related_doc_id = ?2) AND deleted_at = ?3",
            params![now, id, prev],
        )?;
        Ok(())
    })?;
    conn.query_row(
        "SELECT d.id, d.course_id, d.title, d.file_path, d.file_type, d.page_count, d.created_at, d.updated_at
           FROM documents d
           JOIN courses c ON c.id = d.course_id AND c.deleted_at IS NULL
          WHERE d.id = ?1 AND d.deleted_at IS NULL",
        params![id],
        map_document,
    )
    .optional()?
    .ok_or_else(|| AppError::NotFound(format!("文档 {id} 不存在或已删除")))
}

pub fn list_excerpts(conn: &Connection, document_id: &str) -> AppResult<Vec<ExcerptItem>> {
    let mut stmt = conn.prepare(
        "SELECT e.id, e.document_id, e.page_number, e.excerpt_type, e.content_text,
                e.crop_image_path, e.created_at, e.updated_at
           FROM excerpts e
           JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
          WHERE e.deleted_at IS NULL AND e.document_id = ?1
          ORDER BY e.page_number ASC, e.created_at DESC",
    )?;
    let rows = stmt.query_map(params![document_id], map_excerpt)?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn create_excerpt(conn: &Connection, input: &CreateExcerptInput) -> AppResult<ExcerptItem> {
    let content_text = input.content_text.trim();
    let excerpt_type = input.excerpt_type.as_deref().unwrap_or("text").trim();
    if !EXCERPT_TYPES.contains(&excerpt_type) {
        return Err(AppError::Validation(format!("不支持的摘录类型：{excerpt_type}")));
    }
    let image_path = input
        .image_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    // Mirror the table CHECK constraints so bad input yields a Validation error
    // instead of a raw SQLite constraint failure.
    match excerpt_type {
        "text" => {
            if content_text.is_empty() {
                return Err(AppError::Validation("文字摘录必须包含文本内容".into()));
            }
        }
        "image_crop" => {
            if image_path.is_none() {
                return Err(AppError::Validation("图片摘录必须包含裁剪图片路径".into()));
            }
        }
        _ => {
            if content_text.is_empty() && image_path.is_none() {
                return Err(AppError::Validation("摘录文本与图片路径不能同时为空".into()));
            }
        }
    }

    let doc_exists: Option<String> = conn
        .query_row(
            "SELECT id FROM documents WHERE id = ?1 AND deleted_at IS NULL",
            params![input.document_id],
            |r| r.get(0),
        )
        .optional()?;
    if doc_exists.is_none() {
        return Err(AppError::NotFound(format!("文档 {} 不存在或已删除", input.document_id)));
    }

    let id = Uuid::new_v4().to_string();
    let now = now_iso();
    let page_number = input.page_number.unwrap_or(1).max(1);

    conn.execute(
        "INSERT INTO excerpts (id, document_id, page_number, excerpt_type, content_text, crop_image_path, rect_json, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, '{}', ?7, ?7)",
        params![
            id,
            input.document_id,
            page_number,
            excerpt_type,
            if content_text.is_empty() { None } else { Some(content_text) },
            image_path,
            now
        ],
    )?;

    conn.query_row(
        "SELECT id, document_id, page_number, excerpt_type, content_text, crop_image_path, created_at, updated_at
           FROM excerpts WHERE id = ?1 AND deleted_at IS NULL",
        params![id],
        map_excerpt,
    )
    .map_err(AppError::from)
}

pub fn delete_excerpt(conn: &Connection, id: &str) -> AppResult<()> {
    let now = now_iso();
    let changed = conn.execute(
        "UPDATE excerpts SET deleted_at = ?1, updated_at = ?1
          WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("摘录 {id} 不存在或已删除")));
    }
    Ok(())
}

pub fn restore_excerpt(conn: &Connection, id: &str) -> AppResult<()> {
    let now = now_iso();
    let active: Option<String> = conn
        .query_row(
            "SELECT e.id
               FROM excerpts e
               JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
              WHERE e.id = ?1 AND e.deleted_at IS NOT NULL",
            params![id],
            |r| r.get(0),
        )
        .optional()?;
    if active.is_none() {
        return Err(AppError::NotFound(format!("摘录 {id} 不存在或所属文档已删除")));
    }
    conn.execute(
        "UPDATE excerpts SET deleted_at = NULL, updated_at = ?1 WHERE id = ?2",
        params![now, id],
    )?;
    Ok(())
}

/// Store OCR-recognized text on an image excerpt that has no text yet.
/// Returns true when the row was updated (idempotent: never overwrites text the
/// user typed or a previous OCR run produced).
pub fn set_excerpt_text_if_empty(conn: &Connection, id: &str, text: &str) -> AppResult<bool> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(false);
    }
    let changed = conn.execute(
        "UPDATE excerpts SET content_text = ?1, updated_at = ?2
          WHERE id = ?3 AND deleted_at IS NULL
            AND trim(coalesce(content_text, '')) = ''",
        params![text, now_iso(), id],
    )?;
    Ok(changed > 0)
}

/// Image excerpts that still carry no text — the backfill (OCR) work list.
pub fn list_image_excerpts_without_text(conn: &Connection) -> AppResult<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT e.id, e.crop_image_path
           FROM excerpts e
           JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
          WHERE e.deleted_at IS NULL
            AND e.excerpt_type = 'image_crop'
            AND e.crop_image_path IS NOT NULL
            AND trim(coalesce(e.content_text, '')) = ''
          ORDER BY e.updated_at DESC",
    )?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

/// Notes whose Markdown embeds reader screenshots (clip images) — used by the
/// OCR backfill so screenshot notes become full-text searchable.
pub fn list_notes_with_clip_images(conn: &Connection) -> AppResult<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT n.id, n.content_md
           FROM notes n
           JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
          WHERE n.deleted_at IS NULL
            AND n.content_md LIKE '%noteforge-clip://%'
          ORDER BY n.updated_at DESC",
    )?;
    let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

/// Windows OCR puts a space between every CJK glyph ("复 合 映 射"), which makes
/// the recognized text impossible to match with a normal query. Collapse
/// whitespace and drop the spaces that sit between two CJK characters, keeping
/// spaces inside Latin / formula text intact.
pub fn normalize_ocr_text(raw: &str) -> String {
    fn is_cjk(c: char) -> bool {
        matches!(
            c as u32,
            0x3000..=0x303F   // CJK punctuation
            | 0x3400..=0x4DBF // ext A
            | 0x4E00..=0x9FFF // unified ideographs
            | 0xF900..=0xFAFF // compatibility ideographs
            | 0xFE30..=0xFE4F // compatibility forms
            | 0xFF00..=0xFFEF // fullwidth forms
        )
    }

    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = collapsed.chars().collect();
    let mut out = String::with_capacity(collapsed.len());
    for (idx, &current) in chars.iter().enumerate() {
        if current == ' ' {
            let prev = out.chars().last();
            let next = chars.get(idx + 1).copied();
            if let (Some(prev), Some(next)) = (prev, next) {
                // "复 合 映 射", "第 20 页", "（ 1 ）" all come out of OCR with
                // stray spaces; drop those, but keep the space in "秩 rank(A)".
                let between_cjk = is_cjk(prev) && (is_cjk(next) || next.is_ascii_digit());
                let after_digit = is_cjk(next) && prev.is_ascii_digit();
                let before_cjk_punct = is_cjk(next) && prev.is_ascii_punctuation();
                if between_cjk || after_digit || before_cjk_punct {
                    continue;
                }
            }
        }
        out.push(current);
    }
    out.trim().to_string()
}

pub fn ocr_image_local(image_path: &str) -> AppResult<String> {
    let trimmed = image_path.trim();
    if trimmed.is_empty() || !Path::new(trimmed).is_file() {
        return Err(AppError::Validation("图片文件不存在或路径无效".into()));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        // CREATE_NO_WINDOW: keep the OCR PowerShell helper from flashing a console window.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let script = r#"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$path = $env:NF_OCR_IMAGE_PATH
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { throw 'No Windows OCR language pack available' }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
Write-Output $result.Text
"#;
        // WinRT's StorageFile.GetFileFromPathAsync rejects forward slashes; clip
        // paths can arrive with "/" from imported / synced rows, so normalize.
        let native_path = trimmed.replace('/', "\\");
        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("NF_OCR_IMAGE_PATH", &native_path)
            .creation_flags(CREATE_NO_WINDOW)
            .output()?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            let err = err.trim();
            let detail = if err.is_empty() {
                format!("PowerShell 异常退出（退出码 {}）", output.status.code().unwrap_or(-1))
            } else {
                err.to_string()
            };
            return Err(AppError::Validation(format!(
                "Windows OCR 识别失败：{detail}。请确认系统已安装「中文(简体)」OCR 语言包"
            )));
        }
        let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if text.is_empty() {
            return Err(AppError::Validation("未在图片中识别到有效文字".into()));
        }
        Ok(text)
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err(AppError::Validation(
            "UNSUPPORTED_PLATFORM: 当前平台暂未启用原生离线 OCR，请手动录入或使用 AI 转写"
                .into(),
        ))
    }
}

pub fn ocr_capability() -> bool {
    cfg!(target_os = "windows")
}

/// OCR a rendered PDF page image with Windows.Media.Ocr and return word-level
/// bounding boxes so the reader can overlay an invisible selectable text layer
/// for scanned / image-only PDFs.
pub fn ocr_reader_page(png_base64: &str) -> AppResult<crate::models::OcrPageResult> {
    use base64::Engine as _;

    let encoded = png_base64
        .trim()
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(png_base64.trim());
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| AppError::Validation("OCR 图片数据不是有效的 base64 PNG".into()))?;
    if bytes.len() < 8 || !bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Err(AppError::Validation("OCR 图片数据不是有效的 PNG".into()));
    }
    if bytes.len() > 25 * 1024 * 1024 {
        return Err(AppError::Validation("OCR 页面图片过大（最大 25MB）".into()));
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        // CREATE_NO_WINDOW: keep the OCR PowerShell helper from flashing a console window.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let temp_path = std::env::temp_dir().join(format!(
            "noteforge-ocr-{}.png",
            uuid::Uuid::new_v4()
        ));
        std::fs::write(&temp_path, &bytes)?;

        let script = r#"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$path = $env:NF_OCR_IMAGE_PATH
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($WinRtTask, $ResultType) {
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($WinRtTask))
  $netTask.Wait(-1) | Out-Null
  $netTask.Result
}

$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = $null
try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('zh-Hans-CN')) } catch { $engine = $null }
if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if ($null -eq $engine) { throw 'No Windows OCR language pack available' }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines = New-Object System.Collections.ArrayList
foreach ($line in $result.Lines) {
  $words = New-Object System.Collections.ArrayList
  foreach ($w in $line.Words) {
    $r = $w.BoundingRect
    [void]$words.Add([ordered]@{ text = $w.Text; x = [double]$r.X; y = [double]$r.Y; w = [double]$r.Width; h = [double]$r.Height })
  }
  [void]$lines.Add([ordered]@{ text = $line.Text; words = @($words) })
}
$obj = [ordered]@{
  width = [int]$decoder.PixelWidth
  height = [int]$decoder.PixelHeight
  text = $result.Text
  lines = @($lines)
}
Write-Output ($obj | ConvertTo-Json -Depth 6 -Compress)
"#;
        let native_path = temp_path.to_string_lossy().replace('/', "\\");
        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("NF_OCR_IMAGE_PATH", &native_path)
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        let _ = std::fs::remove_file(&temp_path);
        let output = output?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            let err = err.trim();
            let detail = if err.is_empty() {
                format!("PowerShell 异常退出（退出码 {}）", output.status.code().unwrap_or(-1))
            } else {
                err.to_string()
            };
            return Err(AppError::Validation(format!(
                "Windows OCR 识别失败：{detail}。请确认系统已安装「中文(简体)」OCR 语言包"
            )));
        }
        let stdout = String::from_utf8_lossy(&output.stdout);
        let trimmed = stdout.trim().trim_start_matches('\u{feff}');
        if trimmed.is_empty() {
            return Err(AppError::Validation("Windows OCR 未返回结果".into()));
        }
        let parsed: crate::models::OcrPageResult = serde_json::from_str(trimmed)
            .map_err(|e| AppError::Validation(format!("解析 OCR 结果失败：{e}")))?;
        Ok(parsed)
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err(AppError::Validation(
            "UNSUPPORTED_PLATFORM: 扫描版 PDF 的离线 OCR 当前仅支持 Windows".into(),
        ))
    }
}

fn content_fingerprint_hex(bytes: &[u8]) -> String {
    // 64-bit FNV-1a + length for fast, dependency-free deduplication
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}-{}", bytes.len())
}

fn file_fingerprint_hex(path: &Path) -> AppResult<String> {
    use std::io::Read;
    let mut file = std::fs::File::open(path)?;
    let mut hash: u64 = 0xcbf29ce484222325;
    let mut total_len: u64 = 0;
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total_len += n as u64;
        for &b in &buf[..n] {
            hash ^= b as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
    }
    Ok(format!("{hash:016x}-{total_len}"))
}

fn find_existing_by_path(
    conn: &Connection,
    course_id: &str,
    stored_path: &Path,
) -> AppResult<Option<DocumentItem>> {
    let path_str = stored_path.display().to_string();
    conn.query_row(
        "SELECT id, course_id, title, file_path, file_type, page_count, created_at, updated_at
           FROM documents
          WHERE course_id = ?1 AND file_path = ?2 AND deleted_at IS NULL
          LIMIT 1",
        params![course_id, path_str],
        map_document,
    )
    .optional()
    .map_err(AppError::from)
}

pub fn import_document_path(
    conn: &Connection,
    library_dir: &Path,
    course_id: &str,
    title: &str,
    source_path: &str,
    file_type: &str,
) -> AppResult<DocumentItem> {
    let src = Path::new(source_path.trim());
    if !src.is_file() {
        return Err(AppError::Validation("源文件不存在或不是有效文件".into()));
    }
    std::fs::create_dir_all(library_dir)?;
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| !e.is_empty() && e.len() <= 12)
        .unwrap_or("bin");
    let fp = file_fingerprint_hex(src)?;
    let stored_path = library_dir.join(format!("{fp}.{ext}"));

    if let Some(existing) = find_existing_by_path(conn, course_id, &stored_path)? {
        return Ok(existing);
    }

    if !stored_path.exists() {
        // Streaming copy via OS file handles (no full-file buffer in memory)
        std::fs::copy(src, &stored_path)?;
    }

    create_document(
        conn,
        &CreateDocumentInput {
            course_id: course_id.to_string(),
            title: title.to_string(),
            file_path: stored_path.display().to_string(),
            file_type: Some(file_type.to_string()),
            page_count: Some(1),
        },
    )
}

const MAX_IPC_BYTES: usize = 32 * 1024 * 1024;

pub fn import_document_bytes(
    conn: &Connection,
    library_dir: &Path,
    course_id: &str,
    title: &str,
    file_name: &str,
    file_type: &str,
    bytes: &[u8],
) -> AppResult<DocumentItem> {
    if bytes.len() > MAX_IPC_BYTES {
        return Err(AppError::Validation(
            "文件超过 32MB，请使用本地路径导入以避免内存溢出".into(),
        ));
    }
    std::fs::create_dir_all(library_dir)?;
    let ext = Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .filter(|e| !e.is_empty() && e.len() <= 12)
        .unwrap_or("bin");
    let fp = content_fingerprint_hex(bytes);
    let stored_path = library_dir.join(format!("{fp}.{ext}"));

    if let Some(existing) = find_existing_by_path(conn, course_id, &stored_path)? {
        return Ok(existing);
    }
    if !stored_path.exists() {
        std::fs::write(&stored_path, bytes)?;
    }

    create_document(
        conn,
        &CreateDocumentInput {
            course_id: course_id.to_string(),
            title: title.to_string(),
            file_path: stored_path.display().to_string(),
            file_type: Some(file_type.to_string()),
            page_count: Some(1),
        },
    )
}

pub fn read_document_bytes(conn: &Connection, document_id: &str) -> AppResult<Vec<u8>> {
    let (path, is_scratch) = document_file_path(conn, document_id)?;
    if is_scratch {
        return Ok(Vec::new());
    }
    if !path.is_file() {
        return Err(AppError::NotFound(format!(
            "找不到本地文件：{}",
            path.display()
        )));
    }
    Ok(std::fs::read(&path)?)
}

/// Resolves the local file behind a document id. The bool is true for virtual
/// scratch notebooks (`scratch://…`) that have no file on disk.
pub fn document_file_path(conn: &Connection, document_id: &str) -> AppResult<(PathBuf, bool)> {
    let file_path: String = conn
        .query_row(
            "SELECT file_path FROM documents WHERE id = ?1 AND deleted_at IS NULL",
            params![document_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("文档 {document_id} 不存在或已删除")))?;
    let is_scratch = file_path.starts_with("scratch://");
    Ok((PathBuf::from(file_path), is_scratch))
}

/// Reads `length` bytes starting at `offset`, clamped to the file size, without
/// loading the whole file into memory. Used for on-demand PDF cover rendering
/// so a 500 MB textbook never has to cross the IPC boundary in one piece.
pub fn read_file_range(path: &std::path::Path, offset: u64, length: u64) -> AppResult<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};

    let mut file = std::fs::File::open(path).map_err(|_| {
        AppError::NotFound(format!("找不到本地文件：{}", path.display()))
    })?;
    let total = file.metadata()?.len();
    if offset >= total || length == 0 {
        return Ok(Vec::new());
    }
    let take = length.min(total - offset) as usize;
    let mut buf = vec![0u8; take];
    file.seek(SeekFrom::Start(offset))?;
    let mut read = 0usize;
    while read < take {
        let n = file.read(&mut buf[read..])?;
        if n == 0 {
            break;
        }
        read += n;
    }
    buf.truncate(read);
    Ok(buf)
}

fn map_annotation(row: &Row<'_>) -> rusqlite::Result<AnnotationItem> {
    Ok(AnnotationItem {
        id: row.get(0)?,
        document_id: row.get(1)?,
        page_number: row.get(2)?,
        anno_type: row.get(3)?,
        color: row.get(4)?,
        geometry_json: row.get(5)?,
        comment: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

pub fn list_annotations(
    conn: &Connection,
    document_id: &str,
    page_number: Option<i64>,
) -> AppResult<Vec<AnnotationItem>> {
    let mut stmt = conn.prepare(
        "SELECT id, document_id, page_number, anno_type, color, geometry_json, comment, created_at, updated_at
           FROM annotations
          WHERE document_id = ?1
            AND deleted_at IS NULL
            AND (?2 IS NULL OR page_number = ?2)
          ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![document_id, page_number], map_annotation)?;
    let mut items = Vec::new();
    for row in rows {
        items.push(row?);
    }
    Ok(items)
}

pub fn create_annotation(
    conn: &Connection,
    input: &CreateAnnotationInput,
) -> AppResult<AnnotationItem> {
    let anno_type = input.anno_type.as_deref().unwrap_or("ink").trim();
    if !ANNO_TYPES.contains(&anno_type) {
        return Err(AppError::Validation(format!("不支持的批注类型：{anno_type}")));
    }
    let doc_exists: Option<String> = conn
        .query_row(
            "SELECT id FROM documents WHERE id = ?1 AND deleted_at IS NULL",
            params![input.document_id],
            |r| r.get(0),
        )
        .optional()?;
    if doc_exists.is_none() {
        return Err(AppError::NotFound(format!("文档 {} 不存在或已删除", input.document_id)));
    }

    let id = Uuid::new_v4().to_string();
    let now = now_iso();
    let page_number = input.page_number.max(1);
    let color = input
        .color
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("#142238");

    conn.execute(
        "INSERT INTO annotations (id, document_id, page_number, anno_type, color, geometry_json, comment, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
        params![
            id,
            input.document_id,
            page_number,
            anno_type,
            color,
            input.geometry_json,
            input.comment,
            now
        ],
    )?;

    conn.query_row(
        "SELECT id, document_id, page_number, anno_type, color, geometry_json, comment, created_at, updated_at
           FROM annotations WHERE id = ?1",
        params![id],
        map_annotation,
    )
    .map_err(AppError::from)
}

pub fn delete_annotation(conn: &Connection, id: &str) -> AppResult<()> {
    let now = now_iso();
    let changed = conn.execute(
        "UPDATE annotations SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL",
        params![now, id],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound(format!("批注 {id} 不存在或已删除")));
    }
    Ok(())
}

pub fn clear_page_annotations(
    conn: &Connection,
    document_id: &str,
    page_number: i64,
) -> AppResult<()> {
    let now = now_iso();
    conn.execute(
        "UPDATE annotations SET deleted_at = ?1, updated_at = ?1
          WHERE document_id = ?2 AND page_number = ?3 AND deleted_at IS NULL",
        params![now, document_id, page_number],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    #[test]
    fn read_file_range_clamps_and_reads_middle() {
        let path = std::env::temp_dir().join(format!("nf-range-{}.bin", uuid::Uuid::new_v4()));
        std::fs::write(&path, b"0123456789").unwrap();
        assert_eq!(read_file_range(&path, 2, 4).unwrap(), b"2345");
        assert_eq!(read_file_range(&path, 8, 100).unwrap(), b"89");
        assert!(read_file_range(&path, 10, 4).unwrap().is_empty());
        assert!(read_file_range(&path, 0, 0).unwrap().is_empty());
        assert!(read_file_range(&path.join("missing.pdf"), 0, 4).is_err());
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn document_file_path_flags_scratch_books() {
        let conn = Connection::open_in_memory().unwrap();
        crate::db::migrations::run(&conn).unwrap();
        conn.execute(
            "INSERT INTO courses (id, name, created_at, updated_at) VALUES ('c1', '课程', '2026-01-01', '2026-01-01')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO documents (id, course_id, title, file_path, file_type, page_count, created_at, updated_at)
             VALUES ('d-scratch', 'c1', '手写本', 'scratch://1', 'other', 20, '2026-01-01', '2026-01-01'),
                    ('d-pdf', 'c1', '书', 'C:/tmp/book.pdf', 'pdf', 10, '2026-01-01', '2026-01-01')",
            [],
        )
        .unwrap();
        let (_, scratch) = document_file_path(&conn, "d-scratch").unwrap();
        assert!(scratch);
        let (path, scratch2) = document_file_path(&conn, "d-pdf").unwrap();
        assert!(!scratch2);
        assert_eq!(path, PathBuf::from("C:/tmp/book.pdf"));
        assert!(document_file_path(&conn, "nope").is_err());
    }
}
