use tauri::State;

use base64::Engine as _;

use crate::db::documents;
use crate::error::{AppError, AppResult};
use crate::models::{
    AnnotationItem, CreateAnnotationInput, CreateDocumentInput, CreateExcerptInput, DocumentItem,
    ExcerptItem, OcrPageResult, SaveReaderClipInput, SavedClip,
};
use crate::AppState;

#[tauri::command]
pub fn list_documents(
    state: State<'_, AppState>,
    course_id: Option<String>,
) -> AppResult<Vec<DocumentItem>> {
    state
        .db
        .with_conn(|conn| documents::list_documents(conn, course_id.as_deref()))
}

#[tauri::command]
pub fn create_document(
    state: State<'_, AppState>,
    input: CreateDocumentInput,
) -> AppResult<DocumentItem> {
    state
        .db
        .with_conn(|conn| documents::create_document(conn, &input))
}

#[tauri::command]
pub fn delete_document(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| documents::delete_document(conn, &id))?;
    // Soft-deleting a document does not need its cached shelf cover any more.
    let dir = cover_cache_dir(&state);
    let prefix = format!("{id}-");
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(prefix.as_str()) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub fn restore_document(state: State<'_, AppState>, id: String) -> AppResult<DocumentItem> {
    state
        .db
        .with_conn(|conn| documents::restore_document(conn, &id))
}

#[tauri::command]
pub fn list_excerpts(state: State<'_, AppState>, document_id: String) -> AppResult<Vec<ExcerptItem>> {
    state
        .db
        .with_conn(|conn| documents::list_excerpts(conn, &document_id))
}

#[tauri::command]
pub fn create_excerpt(
    state: State<'_, AppState>,
    input: CreateExcerptInput,
) -> AppResult<ExcerptItem> {
    state
        .db
        .with_conn(|conn| documents::create_excerpt(conn, &input))
}

#[tauri::command]
pub fn delete_excerpt(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| documents::delete_excerpt(conn, &id))
}

#[tauri::command]
pub fn restore_excerpt(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| documents::restore_excerpt(conn, &id))
}

fn clips_dir(state: &State<'_, AppState>) -> std::path::PathBuf {
    state
        .db
        .path()
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("clips")
}

fn sanitize_clip_file_name(file_name: &str) -> AppResult<String> {
    let trimmed = file_name.trim();
    let valid = trimmed.starts_with("clip-")
        && trimmed.ends_with(".png")
        && trimmed.len() <= 80
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_');
    if !valid {
        return Err(AppError::Validation("截图文件名无效".into()));
    }
    Ok(trimmed.to_string())
}

/// Validate and decode a reader screenshot payload (raw base64 or data URL).
fn decode_clip_png(png_base64: &str) -> AppResult<Vec<u8>> {
    let encoded = png_base64
        .trim()
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(png_base64.trim());
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| AppError::Validation("截图数据不是有效的 PNG 编码".into()))?;
    if bytes.len() < 8 || !bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Err(AppError::Validation("截图数据不是有效的 PNG 图片".into()));
    }
    if bytes.len() > 15 * 1024 * 1024 {
        return Err(AppError::Validation("截图文件过大（最大 15MB）".into()));
    }
    Ok(bytes)
}

fn write_clip_png(state: &State<'_, AppState>, bytes: &[u8]) -> AppResult<(String, std::path::PathBuf)> {
    let clips = clips_dir(state);
    std::fs::create_dir_all(&clips)?;
    let file_name = format!("clip-{}.png", uuid::Uuid::new_v4());
    let image_path = clips.join(&file_name);
    std::fs::write(&image_path, bytes)?;
    Ok((file_name, image_path))
}

/// Persist a reader region screenshot as a PNG under `<data_dir>/clips/` and
/// register it as an `image_crop` excerpt so it shows up in the document's excerpt list.
/// This is the "截图记笔记" path only — Harness task captures use
/// [`save_harness_capture`] so they never pollute the user's excerpts.
#[tauri::command]
pub fn save_reader_clip(
    state: State<'_, AppState>,
    input: SaveReaderClipInput,
) -> AppResult<SavedClip> {
    let bytes = decode_clip_png(&input.png_base64)?;
    let (file_name, image_path) = write_clip_png(&state, &bytes)?;

    let excerpt_input = CreateExcerptInput {
        document_id: input.document_id,
        page_number: Some(input.page_number.unwrap_or(1).max(1)),
        excerpt_type: Some("image_crop".into()),
        content_text: input.caption.unwrap_or_default(),
        image_path: Some(image_path.to_string_lossy().to_string()),
    };
    match state
        .db
        .with_conn(|conn| documents::create_excerpt(conn, &excerpt_input))
    {
        Ok(excerpt) => Ok(SavedClip {
            file_name,
            image_path: image_path.to_string_lossy().to_string(),
            excerpt,
        }),
        Err(err) => {
            // Never leave an orphan image behind when the DB insert fails.
            let _ = std::fs::remove_file(&image_path);
            Err(err)
        }
    }
}

/// Result of a Harness-only page/region capture (no excerpt row is created).
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedHarnessCapture {
    pub file_name: String,
    pub image_path: String,
}

/// Persist a page/region screenshot for a Harness task ("交给 Harness") under
/// `<data_dir>/clips/` WITHOUT creating an excerpt. Keeps Harness task captures
/// clearly separated from excerpts the user saved explicitly.
#[tauri::command]
pub fn save_harness_capture(
    state: State<'_, AppState>,
    input: SaveReaderClipInput,
) -> AppResult<SavedHarnessCapture> {
    let bytes = decode_clip_png(&input.png_base64)?;
    let (file_name, image_path) = write_clip_png(&state, &bytes)?;
    Ok(SavedHarnessCapture {
        file_name,
        image_path: image_path.to_string_lossy().to_string(),
    })
}

/// Read a saved reader screenshot back as a data URL for Markdown / excerpt rendering.
#[tauri::command]
pub fn read_clip_image(state: State<'_, AppState>, file_name: String) -> AppResult<String> {
    let safe_name = sanitize_clip_file_name(&file_name)?;
    let path = clips_dir(&state).join(&safe_name);
    let bytes = std::fs::read(&path)?;
    if bytes.len() > 15 * 1024 * 1024 {
        return Err(AppError::Validation("截图文件过大".into()));
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:image/png;base64,{encoded}"))
}

/// Async: spawns a PowerShell OCR process — must not block the main thread.
#[tauri::command]
pub async fn ocr_image_local(image_path: String) -> AppResult<String> {
    documents::ocr_image_local(&image_path)
}

/// Fill an image excerpt's missing text with OCR output (idempotent).
#[tauri::command]
pub fn set_excerpt_text(
    state: State<'_, AppState>,
    excerpt_id: String,
    text: String,
) -> AppResult<bool> {
    let normalized = condense_ocr_text(&text);
    if normalized.is_empty() {
        return Ok(false);
    }
    state.db.with_conn(|conn| {
        documents::set_excerpt_text_if_empty(conn, &excerpt_id, &normalized)
    })
}

/// Marker wrapped around backfilled OCR text so the pass is idempotent and the
/// user can spot (or delete) machine-recognized text in a note.
const OCR_BLOCK_PREFIX: &str = "> 图内文字（OCR）：";
const OCR_BLOCK_MAX_CHARS: usize = 1200;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipOcrBackfill {
    pub excerpts_filled: usize,
    pub notes_filled: usize,
    pub failed: usize,
}

fn condense_ocr_text(text: &str) -> String {
    let condensed = documents::normalize_ocr_text(text);
    if condensed.chars().count() > OCR_BLOCK_MAX_CHARS {
        let mut clipped: String = condensed.chars().take(OCR_BLOCK_MAX_CHARS).collect();
        clipped.push('…');
        clipped
    } else {
        condensed
    }
}

/// OCR a saved screenshot for the reader's clip flow and return whitespace-
/// normalized text that a normal search query can actually match.
#[tauri::command]
pub async fn ocr_clip_text(image_path: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        documents::ocr_image_local(&image_path).map(|text| condense_ocr_text(&text))
    })
    .await
    .unwrap_or_else(|err| Err(AppError::Validation(format!("OCR 任务失败：{err}"))))
}

/// One-shot OCR pass over screenshot material that has no text yet, so that
/// image excerpts and the screenshot notes derived from them become findable in
/// full-text search (NF-069).
#[tauri::command]
pub async fn backfill_clip_ocr(state: State<'_, AppState>) -> AppResult<ClipOcrBackfill> {
    let (excerpts, notes) = state.db.with_conn(|conn| {
        Ok((
            documents::list_image_excerpts_without_text(conn)?,
            documents::list_notes_with_clip_images(conn)?,
        ))
    })?;
    let clips = clips_dir(&state);
    let mut result = ClipOcrBackfill {
        excerpts_filled: 0,
        notes_filled: 0,
        failed: 0,
    };

    for (excerpt_id, image_path) in excerpts {
        let path = image_path.clone();
        let ocr = tauri::async_runtime::spawn_blocking(move || documents::ocr_image_local(&path))
            .await
            .unwrap_or_else(|err| Err(AppError::Validation(format!("OCR 任务失败：{err}"))));
        match ocr {
            Ok(text) => {
                let filled = state
                    .db
                    .with_conn(|conn| documents::set_excerpt_text_if_empty(conn, &excerpt_id, &text))?;
                if filled {
                    result.excerpts_filled += 1;
                }
            }
            Err(_) => result.failed += 1,
        }
    }

    for (note_id, content_md) in notes {
        if content_md.contains(OCR_BLOCK_PREFIX) {
            continue;
        }
        let clip_names: Vec<String> = content_md
            .match_indices("noteforge-clip://")
            .filter_map(|(idx, marker)| {
                let rest = &content_md[idx + marker.len()..];
                let name: String = rest
                    .chars()
                    .take_while(|c| !matches!(c, ')' | '?' | '#' | '"' | ' '))
                    .collect();
                if name.is_empty() {
                    None
                } else {
                    Some(name)
                }
            })
            .collect();
        if clip_names.is_empty() {
            continue;
        }
        let mut texts: Vec<String> = Vec::new();
        for name in clip_names {
            let Ok(safe_name) = sanitize_clip_file_name(&name) else {
                continue;
            };
            let path = clips.join(safe_name);
            let path_str = path.to_string_lossy().to_string();
            let ocr =
                tauri::async_runtime::spawn_blocking(move || documents::ocr_image_local(&path_str))
                    .await
                    .unwrap_or_else(|err| {
                        Err(AppError::Validation(format!("OCR 任务失败：{err}")))
                    });
            match ocr {
                Ok(text) => {
                    let condensed = condense_ocr_text(&text);
                    if !condensed.is_empty() && !texts.contains(&condensed) {
                        texts.push(condensed);
                    }
                }
                Err(_) => result.failed += 1,
            }
        }
        if texts.is_empty() {
            continue;
        }
        let block = texts
            .iter()
            .map(|text| format!("{OCR_BLOCK_PREFIX}{text}"))
            .collect::<Vec<_>>()
            .join("\n\n");
        let next_content = format!("{}\n\n{}", content_md.trim_end(), block);
        let input = crate::models::UpdateNoteInput {
            id: note_id,
            content_md: Some(next_content),
            ..Default::default()
        };
        match state
            .db
            .with_conn(|conn| crate::db::repo::update_note(conn, &input))
        {
            Ok(_) => result.notes_filled += 1,
            Err(_) => result.failed += 1,
        }
    }

    Ok(result)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipOcrBackfillExcerptTarget {
    pub id: String,
    pub image_path: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipOcrBackfillNoteTarget {
    pub id: String,
    pub content_md: String,
    pub clip_paths: Vec<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipOcrBackfillTargets {
    pub excerpts: Vec<ClipOcrBackfillExcerptTarget>,
    pub notes: Vec<ClipOcrBackfillNoteTarget>,
}

/// Lists image excerpts & screenshot notes that still lack OCR text so platforms
/// with native bridge OCR (e.g. Android ML Kit) can run the exact same backfill loop.
#[tauri::command]
pub fn list_clip_ocr_backfill_targets(
    state: State<'_, AppState>,
) -> AppResult<ClipOcrBackfillTargets> {
    let (raw_excerpts, raw_notes) = state.db.with_conn(|conn| {
        Ok((
            documents::list_image_excerpts_without_text(conn)?,
            documents::list_notes_with_clip_images(conn)?,
        ))
    })?;
    let clips = clips_dir(&state);
    let excerpts = raw_excerpts
        .into_iter()
        .map(|(id, image_path)| ClipOcrBackfillExcerptTarget { id, image_path })
        .collect();
    let mut notes = Vec::new();
    for (id, content_md) in raw_notes {
        if content_md.contains(OCR_BLOCK_PREFIX) {
            continue;
        }
        let clip_paths: Vec<String> = content_md
            .match_indices("noteforge-clip://")
            .filter_map(|(idx, marker)| {
                let rest = &content_md[idx + marker.len()..];
                let name: String = rest
                    .chars()
                    .take_while(|c| !matches!(c, ')' | '?' | '#' | '"' | ' '))
                    .collect();
                let safe = sanitize_clip_file_name(&name).ok()?;
                Some(clips.join(safe).to_string_lossy().to_string())
            })
            .collect();
        if !clip_paths.is_empty() {
            notes.push(ClipOcrBackfillNoteTarget {
                id,
                content_md,
                clip_paths,
            });
        }
    }
    Ok(ClipOcrBackfillTargets { excerpts, notes })
}

#[tauri::command]
pub async fn ocr_reader_page(png_base64: String) -> AppResult<OcrPageResult> {
    documents::ocr_reader_page(&png_base64)
}

#[tauri::command]
pub fn ocr_capability() -> bool {
    documents::ocr_capability()
}

#[tauri::command]
pub fn import_document_path(
    state: State<'_, AppState>,
    course_id: String,
    title: String,
    file_path: String,
    file_type: String,
) -> AppResult<DocumentItem> {
    let library_dir = state
        .db
        .path()
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("library");
    state.db.with_conn(|conn| {
        documents::import_document_path(
            conn,
            &library_dir,
            &course_id,
            &title,
            &file_path,
            &file_type,
        )
    })
}

/// Async: waits on a native file dialog in a child process — must not block the main thread.
#[tauri::command]
pub async fn pick_and_import_document(
    state: State<'_, AppState>,
    course_id: String,
) -> AppResult<Option<DocumentItem>> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let script = r#"
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择要导入的 PDF / 电子书 / 文档'
$dlg.Filter = '学习资料 (*.pdf;*.epub;*.md;*.txt;*.png;*.jpg;*.jpeg;*.webp)|*.pdf;*.epub;*.md;*.txt;*.png;*.jpg;*.jpeg;*.webp|所有文件 (*.*)|*.*'
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dlg.FileName
}
"#;
        let out = Command::new("powershell")
            .args(["-NoProfile", "-STA", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| crate::error::AppError::Validation(format!("打开系统文件选择器失败：{e}")))?;
        let file_path = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if file_path.is_empty() {
            return Ok(None);
        }
        let path_obj = std::path::Path::new(&file_path);
        let file_name = path_obj
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("文档")
            .to_string();
        let ext = path_obj
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        let file_type = match ext.as_str() {
            "pdf" => "pdf",
            "epub" => "epub",
            "md" | "markdown" => "markdown",
            _ => "other",
        };
        let title = path_obj
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&file_name)
            .to_string();

        let library_dir = state
            .db
            .path()
            .parent()
            .unwrap_or_else(|| std::path::Path::new("."))
            .join("library");
        let item = state.db.with_conn(|conn| {
            documents::import_document_path(
                conn,
                &library_dir,
                &course_id,
                &title,
                &file_path,
                file_type,
            )
        })?;
        return Ok(Some(item));
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (state, course_id);
        Ok(None)
    }
}

/// Async because the JSON byte-array payload can be large; keeps the window responsive.
#[tauri::command]
pub async fn import_document_bytes(
    state: State<'_, AppState>,
    course_id: String,
    title: String,
    file_name: String,
    file_type: String,
    bytes: Vec<u8>,
) -> AppResult<DocumentItem> {
    import_document_bytes_impl(&state, course_id, title, file_name, file_type, bytes)
}

/// Raw-binary variant: the frontend posts the file as an `ArrayBuffer` body and passes
/// metadata in headers, avoiding the huge JSON number-array serialization of the command above.
#[tauri::command]
pub async fn import_document_bytes_raw(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> AppResult<DocumentItem> {
    let mut course_id = String::new();
    let mut title = String::new();
    let mut file_name = String::new();
    let mut file_type = "other".to_string();
    for (name, value) in request.headers() {
        let value = value.to_str().unwrap_or("").trim();
        match name.as_str() {
            "x-course-id" => course_id = value.to_string(),
            "x-title" => title = percent_decode(value),
            "x-file-name" => file_name = percent_decode(value),
            "x-file-type" => file_type = value.to_string(),
            _ => {}
        }
    }
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => {
            return Err(crate::error::AppError::Validation(
                "导入请求体格式无效（需要二进制内容）".into(),
            ))
        }
    };
    if course_id.is_empty() {
        return Err(crate::error::AppError::Validation("缺少课程信息".into()));
    }
    import_document_bytes_impl(&state, course_id, title, file_name, file_type, bytes)
}

/// Decodes percent-encoded UTF-8 header values (headers themselves must stay ASCII).
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn import_document_bytes_impl(
    state: &State<'_, AppState>,
    course_id: String,
    title: String,
    file_name: String,
    file_type: String,
    bytes: Vec<u8>,
) -> AppResult<DocumentItem> {
    let library_dir = state
        .db
        .path()
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("library");
    state.db.with_conn(|conn| {
        documents::import_document_bytes(
            conn,
            &library_dir,
            &course_id,
            &title,
            &file_name,
            &file_type,
            &bytes,
        )
    })
}

#[tauri::command]
pub async fn read_document_bytes(
    state: State<'_, AppState>,
    document_id: String,
) -> AppResult<tauri::ipc::Response> {
    let bytes = state
        .db
        .with_conn(|conn| documents::read_document_bytes(conn, &document_id))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Byte length of a document's local file (0 for virtual scratch notebooks).
#[tauri::command]
pub async fn document_file_size(state: State<'_, AppState>, document_id: String) -> AppResult<u64> {
    let (path, is_scratch) = state
        .db
        .with_conn(|conn| documents::document_file_path(conn, &document_id))?;
    if is_scratch {
        return Ok(0);
    }
    let meta = std::fs::metadata(&path)
        .map_err(|_| AppError::NotFound(format!("找不到本地文件：{}", path.display())))?;
    Ok(meta.len())
}

/// Reads a byte range of a document file. pdf.js range transport calls this on
/// demand so cover rendering never ships a 500 MB book across IPC in one piece.
#[tauri::command]
pub async fn read_document_range(
    state: State<'_, AppState>,
    document_id: String,
    offset: u64,
    length: u64,
) -> AppResult<tauri::ipc::Response> {
    let (path, is_scratch) = state
        .db
        .with_conn(|conn| documents::document_file_path(conn, &document_id))?;
    if is_scratch {
        return Ok(tauri::ipc::Response::new(Vec::new()));
    }
    let bytes = documents::read_file_range(&path, offset, length)?;
    Ok(tauri::ipc::Response::new(bytes))
}

const COVER_MAX_BYTES: usize = 2 * 1024 * 1024;

fn cover_cache_dir(state: &State<'_, AppState>) -> std::path::PathBuf {
    state
        .db
        .path()
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."))
        .join("covers")
}

/// Bump when the cover renderer's output changes (size / letterboxing), so
/// older cache entries on disk are ignored and regenerated.
const COVER_FORMAT_VERSION: &str = "v3";

fn cover_file_name(document_id: &str, updated_at: &str) -> String {
    let stamp: String = updated_at
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    format!("{document_id}-{COVER_FORMAT_VERSION}-{stamp}.jpg")
}

fn read_cover_data_url(
    dir: &std::path::Path,
    document_id: &str,
    updated_at: &str,
) -> Option<String> {
    let bytes = std::fs::read(dir.join(cover_file_name(document_id, updated_at))).ok()?;
    if bytes.is_empty() || bytes.len() > COVER_MAX_BYTES {
        return None;
    }
    Some(format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

/// Returns a previously rendered shelf cover for this document revision as a JPEG data URL.
#[tauri::command]
pub fn read_document_cover(
    state: State<'_, AppState>,
    document_id: String,
    updated_at: String,
) -> Option<String> {
    read_cover_data_url(&cover_cache_dir(&state), &document_id, &updated_at)
}

/// One hit returned by `read_document_covers`.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverEntry {
    document_id: String,
    data_url: String,
}

/// Batch variant of `read_document_cover`: reads the whole shelf's cached covers
/// in a single IPC round-trip so a warm launch paints every cover at once.
#[tauri::command]
pub fn read_document_covers(
    state: State<'_, AppState>,
    document_ids: Vec<String>,
    updated_ats: Vec<String>,
) -> Vec<CoverEntry> {
    let dir = cover_cache_dir(&state);
    document_ids
        .into_iter()
        .zip(updated_ats)
        .filter_map(|(document_id, updated_at)| {
            let data_url = read_cover_data_url(&dir, &document_id, &updated_at)?;
            Some(CoverEntry {
                document_id,
                data_url,
            })
        })
        .collect()
}

/// Persists a rendered cover (JPEG data URL) so later launches show shelf covers
/// instantly without parsing PDFs again.
#[tauri::command]
pub fn write_document_cover(
    state: State<'_, AppState>,
    document_id: String,
    updated_at: String,
    data_url: String,
) -> AppResult<()> {
    let encoded = data_url
        .split_once("base64,")
        .map(|(_, tail)| tail)
        .ok_or_else(|| AppError::Validation("封面数据格式不正确".into()))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| AppError::Validation("封面数据格式不正确".into()))?;
    if bytes.is_empty() || bytes.len() > COVER_MAX_BYTES {
        return Err(AppError::Validation("封面数据大小无效".into()));
    }
    let dir = cover_cache_dir(&state);
    std::fs::create_dir_all(&dir)?;
    let file_name = cover_file_name(&document_id, &updated_at);
    let prefix = format!("{document_id}-");
    // Drop stale covers from older revisions of this document (best effort).
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with(prefix.as_str()) && name != file_name {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    std::fs::write(dir.join(file_name), &bytes)?;
    Ok(())
}

#[tauri::command]
pub fn list_annotations(
    state: State<'_, AppState>,
    document_id: String,
    page_number: Option<i64>,
) -> AppResult<Vec<AnnotationItem>> {
    state
        .db
        .with_conn(|conn| documents::list_annotations(conn, &document_id, page_number))
}

#[tauri::command]
pub fn create_annotation(
    state: State<'_, AppState>,
    input: CreateAnnotationInput,
) -> AppResult<AnnotationItem> {
    state
        .db
        .with_conn(|conn| documents::create_annotation(conn, &input))
}

#[tauri::command]
pub fn delete_annotation(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| documents::delete_annotation(conn, &id))
}

#[tauri::command]
pub fn clear_page_annotations(
    state: State<'_, AppState>,
    document_id: String,
    page_number: i64,
) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| documents::clear_page_annotations(conn, &document_id, page_number))
}

/// Reads an Android native ink JSON file (`<data_dir>/noteforge_ink/<safeDoc>_continuous.json`
/// for PDFs or `<safeDoc>_p<page>.json` for scratchbooks) so the desktop reader can
/// overlay tablet handwriting on top of the document.
#[tauri::command]
pub fn read_native_ink_strokes(
    state: State<'_, AppState>,
    document_id: String,
    page_number: Option<i64>,
) -> AppResult<Option<String>> {
    let safe_doc: String = document_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if safe_doc.is_empty() {
        return Ok(None);
    }
    let suffix = match page_number {
        Some(p) if p >= 1 => format!("p{p}"),
        _ => "continuous".to_string(),
    };
    let data_dir = state
        .db
        .path()
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."));
    let path = data_dir
        .join("noteforge_ink")
        .join(format!("{safe_doc}_{suffix}.json"));
    if !path.is_file() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(&path)?;
    Ok(Some(raw))
}

/// Removes specific stroke indices from an Android native ink JSON file so the
/// desktop eraser can erase synced tablet handwriting bidirectionally.
#[tauri::command]
pub fn delete_native_ink_strokes(
    state: State<'_, AppState>,
    document_id: String,
    page_number: Option<i64>,
    indices: Vec<usize>,
) -> AppResult<usize> {
    if indices.is_empty() {
        return Ok(0);
    }
    let safe_doc: String = document_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if safe_doc.is_empty() {
        return Ok(0);
    }
    let suffix = match page_number {
        Some(p) if p >= 1 => format!("p{p}"),
        _ => "continuous".to_string(),
    };
    let data_dir = state
        .db
        .path()
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."));
    let path = data_dir
        .join("noteforge_ink")
        .join(format!("{safe_doc}_{suffix}.json"));
    if !path.is_file() {
        return Ok(0);
    }
    let raw = std::fs::read_to_string(&path)?;
    let mut root: serde_json::Value = serde_json::from_str(&raw)
        .map_err(|e| AppError::Validation(format!("手写笔迹文件格式错误：{e}")))?;
    let remove_set: std::collections::HashSet<usize> = indices.into_iter().collect();
    let removed = if let Some(arr) = root.get_mut("strokes").and_then(|v| v.as_array_mut()) {
        let before = arr.len();
        let mut idx = 0usize;
        arr.retain(|_| {
            let keep = !remove_set.contains(&idx);
            idx += 1;
            keep
        });
        before - arr.len()
    } else {
        0
    };
    if removed > 0 {
        let out = serde_json::to_string(&root)
            .map_err(|e| AppError::Validation(format!("序列化手写笔迹失败：{e}")))?;
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, out)?;
        std::fs::rename(&tmp, &path)?;
    }
    Ok(removed)
}

fn page_ocr_cache_path(
    state: &State<'_, AppState>,
    document_id: &str,
    page_number: i64,
) -> Option<std::path::PathBuf> {
    if page_number < 1 {
        return None;
    }
    let safe_doc: String = document_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if safe_doc.is_empty() {
        return None;
    }
    let data_dir = state
        .db
        .path()
        .parent()
        .unwrap_or_else(|| std::path::Path::new("."));
    Some(
        data_dir
            .join("ocr_cache")
            .join(format!("{safe_doc}_p{page_number}.json")),
    )
}

/// Reads a persisted per-page OCR JSON result from `<data_dir>/ocr_cache/` so
/// scanned PDF pages do not re-run OCR across sessions or overflow WebView localStorage.
#[tauri::command]
pub fn read_page_ocr_cache(
    state: State<'_, AppState>,
    document_id: String,
    page_number: i64,
) -> AppResult<Option<String>> {
    let Some(path) = page_ocr_cache_path(&state, &document_id, page_number) else {
        return Ok(None);
    };
    if !path.is_file() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(&path)?;
    Ok(Some(raw))
}

/// Persists a per-page OCR JSON result under `<data_dir>/ocr_cache/`.
#[tauri::command]
pub fn write_page_ocr_cache(
    state: State<'_, AppState>,
    document_id: String,
    page_number: i64,
    payload_json: String,
) -> AppResult<()> {
    let Some(path) = page_ocr_cache_path(&state, &document_id, page_number) else {
        return Ok(());
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, payload_json.as_bytes())?;
    std::fs::rename(&tmp, &path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{decode_clip_png, percent_decode};

    #[test]
    fn decode_clip_png_accepts_png_data_url_and_rejects_other_payloads() {
        use base64::Engine as _;
        // Minimal valid PNG signature + trailing bytes is enough for format validation.
        let png = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD
                .encode([0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0])
        );
        let bytes = decode_clip_png(&png).expect("valid png data url");
        assert_eq!(&bytes[..8], &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);
        assert!(decode_clip_png("not-base64!!").is_err());
        assert!(decode_clip_png("data:image/png;base64,aGVsbG8=").is_err());
    }

    #[test]
    fn percent_decode_handles_utf8_plus_and_malformed_sequences() {
        // Same encoding the frontend produces with encodeURIComponent for Chinese titles.
        let encoded = "%E7%BA%BF%E6%80%A7%E4%BB%A3%E6%95%B0%20%E7%AC%AC4%E8%AE%B2.pdf";
        assert_eq!(percent_decode(encoded), "线性代数 第4讲.pdf");
        assert_eq!(percent_decode("plain-name.pdf"), "plain-name.pdf");
        assert_eq!(percent_decode("%2B"), "+");
        assert_eq!(percent_decode("%"), "%");
        assert_eq!(percent_decode("%E7%ZZ"), "\u{FFFD}%ZZ");
    }
}
