use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::db::ai;
use crate::error::{AppError, AppResult};
use crate::models::{
    AiConversation, AiMessage, AiProvider, AiRagContext, SaveAiProviderInput,
};
use crate::secrets;
use crate::AppState;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessageInput {
    pub role: String,
    pub content: String,
}

#[tauri::command]
pub fn list_ai_providers(state: State<'_, AppState>) -> AppResult<Vec<AiProvider>> {
    state.db.with_conn(|conn| {
        let _ = ai::migrate_legacy_plaintext_keys(conn, state.db.path());
        ai::list_ai_providers(conn)
    })
}

#[tauri::command]
pub fn save_ai_provider(
    state: State<'_, AppState>,
    input: SaveAiProviderInput,
) -> AppResult<AiProvider> {
    let saved = state.db.with_conn(|conn| ai::save_ai_provider(conn, &input))?;
    if !input.api_key.trim().is_empty() {
        secrets::set_provider_secret(state.db.path(), &saved.id, input.api_key.trim())?;
    }
    Ok(saved)
}

#[tauri::command]
pub fn delete_ai_provider(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.db.with_conn(|conn| ai::delete_ai_provider(conn, &id))?;
    let _ = secrets::delete_provider_secret(state.db.path(), &id);
    Ok(())
}

#[tauri::command]
pub fn list_ai_conversations(
    state: State<'_, AppState>,
    course_id: Option<String>,
) -> AppResult<Vec<AiConversation>> {
    state
        .db
        .with_conn(|conn| ai::list_ai_conversations(conn, course_id.as_deref()))
}

#[tauri::command]
pub fn create_ai_conversation(
    state: State<'_, AppState>,
    course_id: Option<String>,
    provider_id: Option<String>,
    title: String,
) -> AppResult<AiConversation> {
    state.db.with_conn(|conn| {
        ai::create_ai_conversation(conn, course_id.as_deref(), provider_id.as_deref(), &title)
    })
}

#[tauri::command]
pub fn list_ai_messages(
    state: State<'_, AppState>,
    conversation_id: String,
) -> AppResult<Vec<AiMessage>> {
    state
        .db
        .with_conn(|conn| ai::list_ai_messages(conn, &conversation_id))
}

#[tauri::command]
pub fn append_ai_message(
    state: State<'_, AppState>,
    conversation_id: String,
    role: String,
    content_md: String,
) -> AppResult<AiMessage> {
    state
        .db
        .with_conn(|conn| ai::append_ai_message(conn, &conversation_id, &role, &content_md))
}

#[tauri::command]
pub fn build_ai_rag_context(
    state: State<'_, AppState>,
    query: String,
    course_id: Option<String>,
    limit: Option<i64>,
) -> AppResult<AiRagContext> {
    state
        .db
        .with_conn(|conn| ai::build_ai_rag_context(conn, &query, course_id.as_deref(), limit))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStreamEvent {
    pub stream_id: String,
    pub delta: String,
    pub done: bool,
    pub error: Option<String>,
    /// Reasoning-model chain-of-thought chunk (`delta.reasoning_content`). Sent as a
    /// separate event so the UI can show a "thinking" state without polluting `full_text`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_delta: Option<String>,
}

/// Extracts `(content, reasoning_content)` from one SSE JSON chunk. Reasoning models
/// (DeepSeek-R1, Qwen3, …) stream chain-of-thought in `choices[0].delta.reasoning_content`
/// before any visible `content`; non-streaming fallbacks live under `choices[0].message`.
fn extract_sse_delta(json: &serde_json::Value) -> (Option<&str>, Option<&str>) {
    let choice = json.get("choices").and_then(|c| c.get(0));
    let delta_obj = choice.and_then(|c| c.get("delta"));
    let reasoning = delta_obj
        .and_then(|d| d.get("reasoning_content"))
        .and_then(|t| t.as_str())
        .filter(|s| !s.is_empty());
    let content = delta_obj
        .and_then(|d| d.get("content"))
        .and_then(|t| t.as_str())
        .or_else(|| {
            choice
                .and_then(|c| c.get("message"))
                .and_then(|m| m.get("content"))
                .and_then(|t| t.as_str())
        });
    (content, reasoning)
}

/// Async so the blocking HTTP call runs off the main thread and never freezes the UI.
#[tauri::command]
pub async fn ai_chat_completion(
    state: State<'_, AppState>,
    provider_id: String,
    messages: Vec<ChatMessageInput>,
    temperature: Option<f64>,
) -> AppResult<String> {
    let provider = state.db.with_conn(|conn| {
        let _ = ai::migrate_legacy_plaintext_keys(conn, state.db.path());
        ai::get_ai_provider(conn, &provider_id)
    })?;
    let api_key = secrets::get_provider_secret(state.db.path(), &provider_id)?.unwrap_or_default();

    let payload = serde_json::json!({
        "model": provider.model,
        "messages": messages.iter().map(|m| serde_json::json!({
            "role": m.role,
            "content": m.content,
        })).collect::<Vec<_>>(),
        "temperature": temperature.unwrap_or(0.4),
    });

    tauri::async_runtime::spawn_blocking(move || {
        ai_http::chat_completion(&provider.base_url, &api_key, &payload)
    })
    .await
    .map_err(|e| AppError::Validation(format!("模型请求异常：{e}")))?
}

#[tauri::command]
pub async fn ai_chat_completion_stream(
    app: AppHandle,
    state: State<'_, AppState>,
    stream_id: String,
    provider_id: String,
    messages: Vec<ChatMessageInput>,
    temperature: Option<f64>,
) -> AppResult<String> {
    let provider = state.db.with_conn(|conn| {
        let _ = ai::migrate_legacy_plaintext_keys(conn, state.db.path());
        ai::get_ai_provider(conn, &provider_id)
    })?;
    let api_key = secrets::get_provider_secret(state.db.path(), &provider_id)?.unwrap_or_default();

    let payload = serde_json::json!({
        "model": provider.model,
        "messages": messages.iter().map(|m| serde_json::json!({
            "role": m.role,
            "content": m.content,
        })).collect::<Vec<_>>(),
        "temperature": temperature.unwrap_or(0.4),
        "stream": true,
    });

    tauri::async_runtime::spawn_blocking(move || {
        ai_http::chat_completion_stream(
            &app,
            &stream_id,
            &provider.base_url,
            &api_key,
            &payload,
        )
    })
    .await
    .map_err(|e| AppError::Validation(format!("流式任务异常：{e}")))?
}

fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((triple >> 6) & 0x3f) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(triple & 0x3f) as usize] as char } else { '=' });
    }
    out
}

/// Async so the blocking HTTP call runs off the main thread and never freezes the UI.
#[tauri::command]
pub async fn ai_ocr_image(
    state: State<'_, AppState>,
    image_path: String,
    provider_id: Option<String>,
) -> AppResult<String> {
    let path = std::path::Path::new(image_path.trim());
    if !path.is_file() {
        return Err(AppError::Validation("图片文件不存在或路径无效".into()));
    }
    let meta = std::fs::metadata(path)?;
    if meta.len() > 10 * 1024 * 1024 {
        return Err(AppError::Validation("AI 识图图片不能超过 10MB".into()));
    }
    let bytes = std::fs::read(path)?;
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => "image/jpeg",
    };
    let data_url = format!("data:{mime};base64,{}", base64_encode(&bytes));

    let provider = state.db.with_conn(|conn| {
        let _ = ai::migrate_legacy_plaintext_keys(conn, state.db.path());
        if let Some(pid) = provider_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            ai::get_ai_provider(conn, pid)
        } else {
            let list = ai::list_ai_providers(conn)?;
            list.into_iter()
                .next()
                .ok_or_else(|| AppError::Validation("请先在「AI 助教」中配置至少一个支持视觉的模型".into()))
        }
    })?;
    let api_key = secrets::get_provider_secret(state.db.path(), &provider.id)?.unwrap_or_default();
    let payload = serde_json::json!({
        "model": provider.model,
        "messages": [{
            "role": "user",
            "content": [
                { "type": "text", "text": "请准确识别并转写这张学习图片/板书中的全部文字与公式（数学公式请用 LaTeX），直接输出转写结果：" },
                { "type": "image_url", "image_url": { "url": data_url } }
            ]
        }],
        "temperature": 0.1
    });

    tauri::async_runtime::spawn_blocking(move || {
        ai_http::ocr_completion(&provider.base_url, &api_key, &payload)
    })
    .await
    .map_err(|e| AppError::Validation(format!("AI 识图任务异常：{e}")))?
}

/// Lists model ids available on an OpenAI-compatible or Ollama provider.
/// Falls back to the saved secret for `provider_id` when `api_key` is empty.
#[tauri::command]
pub async fn list_ai_provider_models(
    state: State<'_, AppState>,
    base_url: String,
    api_key: Option<String>,
    provider_id: Option<String>,
) -> AppResult<Vec<String>> {
    let mut key = api_key.unwrap_or_default();
    if key.trim().is_empty() {
        if let Some(pid) = provider_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            key = secrets::get_provider_secret(state.db.path(), pid)?.unwrap_or_default();
        }
    }
    tauri::async_runtime::spawn_blocking(move || ai_http::list_models(&base_url, &key))
        .await
        .map_err(|e| AppError::Validation(format!("模型列表请求异常：{e}")))?
}

/// Shared HTTP transport for all AI requests on every platform (Windows / macOS /
/// Linux / Android). Pure Rust + `attohttpc` (rustls): no curl subprocess, no
/// temporary payload files, with the same plain-Chinese error wording and the
/// exact same `ai-stream` Tauri events across platforms.
mod ai_http {
    use super::{extract_sse_delta, AiStreamEvent, AppError, AppResult};
    use attohttpc::{Method, RequestBuilder};
    use std::io::{BufRead, BufReader};
    use std::time::{Duration, Instant};
    use tauri::{AppHandle, Emitter};

    const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
    const CHAT_TIMEOUT: Duration = Duration::from_secs(120);
    /// Maximum total duration for streaming chat.
    const STREAM_TIMEOUT: Duration = Duration::from_secs(180);
    /// Idle read timeout while waiting for the next SSE chunk.
    const STREAM_READ_TIMEOUT: Duration = Duration::from_secs(120);
    /// Maximum total duration for vision / OCR.
    const OCR_TIMEOUT: Duration = Duration::from_secs(60);
    /// Maximum total duration for fetching the provider's model list.
    const MODELS_TIMEOUT: Duration = Duration::from_secs(12);

    const DNS_MSG: &str = "无法连接模型服务：域名解析失败，请检查服务地址";
    const CONNECT_MSG: &str = "无法连接模型服务：请确认服务已启动且地址正确";
    const TIMEOUT_MSG: &str = "模型响应超时，请检查网络或稍后重试";
    const TLS_MSG: &str = "模型服务 TLS 证书校验失败，请检查代理或证书";
    const GENERIC_MSG: &str = "模型请求失败，请检查模型服务配置";

    fn endpoint(base_url: &str) -> String {
        format!("{}/chat/completions", base_url.trim_end_matches('/'))
    }

    pub(super) fn humanize_io_error(err: &std::io::Error) -> String {
        match err.kind() {
            std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => {
                TIMEOUT_MSG.to_string()
            }
            std::io::ErrorKind::ConnectionRefused => CONNECT_MSG.to_string(),
            std::io::ErrorKind::ConnectionReset
            | std::io::ErrorKind::BrokenPipe
            | std::io::ErrorKind::UnexpectedEof
            | std::io::ErrorKind::ConnectionAborted => "连接中断或请求超时".to_string(),
            _ => {
                let text = err.to_string().to_lowercase();
                if text.contains("timed out") || text.contains("timeout") {
                    TIMEOUT_MSG.to_string()
                } else {
                    "连接中断或请求超时".to_string()
                }
            }
        }
    }

    /// Translates attohttpc transport / TLS failures into short Chinese hints for
    /// students. Never leaks raw socket details into the UI.
    pub(super) fn humanize_transport_error(err: &attohttpc::Error) -> String {
        if let attohttpc::ErrorKind::Io(io_err) = err.kind() {
            match io_err.kind() {
                std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock => {
                    return TIMEOUT_MSG.to_string();
                }
                std::io::ErrorKind::ConnectionRefused => return CONNECT_MSG.to_string(),
                _ => {}
            }
        }
        let text = err.to_string().to_lowercase();
        if text.contains("invalid dns name")
            || text.contains("certificate")
            || text.contains("tls")
            || text.contains("ssl")
        {
            return TLS_MSG.to_string();
        }
        if text.contains("dns") || text.contains("resolve") || text.contains("lookup") {
            return DNS_MSG.to_string();
        }
        if text.contains("timed out") || text.contains("timeout") {
            return TIMEOUT_MSG.to_string();
        }
        if text.contains("refused")
            || text.contains("failed to connect")
            || text.contains("could not connect")
            || text.contains("connect error")
        {
            return CONNECT_MSG.to_string();
        }
        if text.contains("invalid base url")
            || text.contains("invalid url")
            || text.contains("missing a host")
            || text.contains("missing a port")
        {
            return "模型请求失败：服务地址格式无效，请检查服务地址".to_string();
        }
        GENERIC_MSG.to_string()
    }

    pub(super) fn extract_error_message(body: &str) -> Option<String> {
        let parsed: serde_json::Value = serde_json::from_str(body).ok()?;
        let msg = parsed
            .get("error")
            .and_then(|e| e.get("message").or(Some(e)))
            .and_then(|v| v.as_str())?
            .trim();
        if msg.is_empty() {
            None
        } else {
            Some(msg.to_string())
        }
    }

    /// Plain-Chinese wording for HTTP 401/403/404/429/5xx responses.
    pub(super) fn status_error_message(code: u16, body: &str) -> String {
        let base = match code {
            401 => "模型服务鉴权失败（401），请检查 API Key 是否正确".to_string(),
            403 => "模型服务拒绝访问（403），请检查 API Key 权限或账号状态".to_string(),
            404 => "模型服务地址或模型不存在（404），请检查服务地址与模型名称".to_string(),
            429 => "模型服务请求过于频繁或额度不足（429），请稍后重试".to_string(),
            500..=599 => format!("模型服务暂时不可用（{code}），请稍后重试"),
            _ => format!("模型服务返回错误（HTTP {code}）"),
        };
        match extract_error_message(body) {
            Some(detail) => format!("{base}：{detail}"),
            None => base,
        }
    }

    fn post_json(
        url: &str,
        api_key: &str,
        body: Vec<u8>,
        timeout: Duration,
        read_timeout: Duration,
    ) -> AppResult<RequestBuilder<attohttpc::body::Bytes<Vec<u8>>>> {
        let mut req = RequestBuilder::try_new(Method::POST, url).map_err(|_| {
            AppError::Validation("模型请求失败：服务地址格式无效，请检查服务地址".to_string())
        })?;
        req = req
            .try_header("Content-Type", "application/json")
            .map_err(|_| AppError::Validation(GENERIC_MSG.to_string()))?;
        let key = api_key.trim();
        if !key.is_empty() {
            req = req
                .try_header("Authorization", format!("Bearer {key}"))
                .map_err(|_| {
                    AppError::Validation("模型请求失败：API Key 含有无效字符，请重新填写".to_string())
                })?;
        }
        Ok(req
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(read_timeout)
            .timeout(timeout)
            .bytes(body))
    }

    /// Non-streaming chat completion (also used by the UI's connectivity test).
    pub(super) fn chat_completion(
        base_url: &str,
        api_key: &str,
        payload: &serde_json::Value,
    ) -> AppResult<String> {
        let url = endpoint(base_url);
        let req = post_json(
            &url,
            api_key,
            payload.to_string().into_bytes(),
            CHAT_TIMEOUT,
            CHAT_TIMEOUT,
        )?;
        let resp = req
            .send()
            .map_err(|e| AppError::Validation(humanize_transport_error(&e)))?;
        let status = resp.status().as_u16();
        let bytes = resp
            .bytes()
            .map_err(|e| AppError::Validation(humanize_transport_error(&e)))?;
        let stdout = String::from_utf8_lossy(&bytes);
        if !(200..300).contains(&status) {
            return Err(AppError::Validation(status_error_message(status, &stdout)));
        }

        let parsed: serde_json::Value = serde_json::from_str(&stdout).map_err(|e| {
            let snippet: String = stdout.chars().take(160).collect();
            AppError::Validation(format!("模型响应解析失败：{e} ({snippet})"))
        })?;
        if let Some(err_msg) = parsed
            .get("error")
            .and_then(|e| e.get("message").or(Some(e)))
            .and_then(|v| v.as_str())
        {
            return Err(AppError::Validation(format!("模型服务返回错误：{err_msg}")));
        }
        let reply = parsed
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|t| t.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::Validation("模型未返回有效文本内容".into()))?;
        Ok(reply.to_string())
    }

    /// Streaming chat completion over SSE, emitting `ai-stream` events
    /// (`delta` chunks, `reasoning_delta`, then a final `done: true`).
    pub(super) fn chat_completion_stream(
        app: &AppHandle,
        stream_id: &str,
        base_url: &str,
        api_key: &str,
        payload: &serde_json::Value,
    ) -> AppResult<String> {
        let url = endpoint(base_url);
        let req = post_json(
            &url,
            api_key,
            payload.to_string().into_bytes(),
            STREAM_TIMEOUT,
            STREAM_READ_TIMEOUT,
        )?;
        let resp = req
            .send()
            .map_err(|e| AppError::Validation(humanize_transport_error(&e)))?;
        let status = resp.status().as_u16();
        if !(200..300).contains(&status) {
            let bytes = resp.bytes().unwrap_or_default();
            let body = String::from_utf8_lossy(&bytes);
            return Err(AppError::Validation(status_error_message(status, &body)));
        }

        let started = Instant::now();
        let reader = BufReader::new(resp);
        let mut full_text = String::new();
        let mut raw_non_sse = String::new();
        let mut saw_done = false;
        let mut read_error: Option<std::io::Error> = None;

        for line_res in reader.lines() {
            let line = match line_res {
                Ok(l) => l,
                Err(e) => {
                    read_error = Some(e);
                    break;
                }
            };
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(data) = trimmed.strip_prefix("data:") {
                let data = data.trim();
                if data == "[DONE]" {
                    saw_done = true;
                    break;
                }
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(data) {
                    if let Some(err_msg) = json
                        .get("error")
                        .and_then(|e| e.get("message").or(Some(e)))
                        .and_then(|v| v.as_str())
                    {
                        return Err(AppError::Validation(format!("模型服务返回错误：{err_msg}")));
                    }
                    let (delta, reasoning) = extract_sse_delta(&json);
                    if let Some(think) = reasoning {
                        let _ = app.emit(
                            "ai-stream",
                            AiStreamEvent {
                                stream_id: stream_id.to_string(),
                                delta: String::new(),
                                done: false,
                                error: None,
                                reasoning_delta: Some(think.to_string()),
                            },
                        );
                    }
                    if let Some(chunk) = delta {
                        if !chunk.is_empty() {
                            full_text.push_str(chunk);
                            let _ = app.emit(
                                "ai-stream",
                                AiStreamEvent {
                                    stream_id: stream_id.to_string(),
                                    delta: chunk.to_string(),
                                    done: false,
                                    error: None,
                                    reasoning_delta: None,
                                },
                            );
                        }
                    }
                }
            } else {
                raw_non_sse.push_str(trimmed);
            }
        }

        if full_text.is_empty() && !raw_non_sse.is_empty() {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw_non_sse) {
                if let Some(err_msg) = parsed
                    .get("error")
                    .and_then(|e| e.get("message").or(Some(e)))
                    .and_then(|v| v.as_str())
                {
                    return Err(AppError::Validation(format!("模型服务返回错误：{err_msg}")));
                }
                if let Some(reply) = parsed
                    .get("choices")
                    .and_then(|c| c.get(0))
                    .and_then(|c| c.get("message"))
                    .and_then(|m| m.get("content"))
                    .and_then(|t| t.as_str())
                {
                    full_text.push_str(reply);
                    let _ = app.emit(
                        "ai-stream",
                        AiStreamEvent {
                            stream_id: stream_id.to_string(),
                            delta: reply.to_string(),
                            done: false,
                            error: None,
                            reasoning_delta: None,
                        },
                    );
                }
            }
        }

        if !saw_done {
            // Connection reset / idle read timeout / whole-request timeout before
            // `[DONE]`: never pass off a truncated partial answer as a full reply.
            let timed_out =
                started.elapsed() >= STREAM_TIMEOUT.saturating_sub(Duration::from_secs(1));
            let detail = if let Some(err) = read_error.as_ref() {
                humanize_io_error(err)
            } else if timed_out {
                TIMEOUT_MSG.to_string()
            } else {
                String::new()
            };
            if !detail.is_empty() {
                return Err(AppError::Validation(if full_text.trim().is_empty() {
                    format!("模型请求失败：{detail}")
                } else {
                    format!("模型响应被中断，已生成的内容未保存：{detail}")
                }));
            }
        }

        let final_text = full_text.trim().to_string();
        if final_text.is_empty() {
            return Err(AppError::Validation("模型未返回有效文本内容".into()));
        }

        let _ = app.emit(
            "ai-stream",
            AiStreamEvent {
                stream_id: stream_id.to_string(),
                delta: String::new(),
                done: true,
                error: None,
                reasoning_delta: None,
            },
        );
        Ok(final_text)
    }

    /// Vision / OCR request.
    pub(super) fn ocr_completion(
        base_url: &str,
        api_key: &str,
        payload: &serde_json::Value,
    ) -> AppResult<String> {
        let url = endpoint(base_url);
        let req = post_json(
            &url,
            api_key,
            payload.to_string().into_bytes(),
            OCR_TIMEOUT,
            OCR_TIMEOUT,
        )?;
        let resp = req.send().map_err(|e| {
            AppError::Validation(format!(
                "AI 识图失败：{}",
                humanize_transport_error(&e)
            ))
        })?;
        let status = resp.status().as_u16();
        let bytes = resp.bytes().map_err(|e| {
            AppError::Validation(format!(
                "AI 识图失败：{}",
                humanize_transport_error(&e)
            ))
        })?;
        let stdout = String::from_utf8_lossy(&bytes);
        if !(200..300).contains(&status) {
            return Err(AppError::Validation(format!(
                "AI 识图失败：{}",
                status_error_message(status, &stdout)
            )));
        }

        let parsed: serde_json::Value = serde_json::from_str(&stdout).map_err(|e| {
            let snippet: String = stdout.chars().take(160).collect();
            AppError::Validation(format!("AI 识图响应解析失败：{e} ({snippet})"))
        })?;
        if let Some(err_msg) = parsed
            .get("error")
            .and_then(|e| e.get("message").or(Some(e)))
            .and_then(|v| v.as_str())
        {
            return Err(AppError::Validation(format!("模型服务返回错误：{err_msg}")));
        }
        let reply = parsed
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(|t| t.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::Validation("AI 未返回有效识图文本".into()))?;
        Ok(reply.to_string())
    }

    /// Parses OpenAI `{ data: [{ id }] }` and Ollama `{ models: [{ name }] }`
    /// model lists into a deduplicated, sorted list (capped at 200 entries).
    pub(super) fn extract_model_ids(json: &serde_json::Value) -> Vec<String> {
        let mut ids = std::collections::BTreeSet::new();
        if let Some(data) = json.get("data").and_then(|v| v.as_array()) {
            for item in data {
                if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                    let id = id.trim();
                    if !id.is_empty() {
                        ids.insert(id.to_string());
                    }
                }
            }
        }
        if let Some(models) = json.get("models").and_then(|v| v.as_array()) {
            for item in models {
                if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                    let name = name.trim();
                    if !name.is_empty() {
                        ids.insert(name.to_string());
                    }
                }
            }
        }
        ids.into_iter().take(200).collect()
    }

    /// GET /models for OpenAI-compatible / Ollama providers.
    pub(super) fn list_models(base_url: &str, api_key: &str) -> AppResult<Vec<String>> {
        let url = format!("{}/models", base_url.trim_end_matches('/'));
        let mut req = RequestBuilder::try_new(Method::GET, &url).map_err(|_| {
            AppError::Validation("模型请求失败：服务地址格式无效，请检查服务地址".to_string())
        })?;
        let key = api_key.trim();
        if !key.is_empty() {
            req = req
                .try_header("Authorization", format!("Bearer {key}"))
                .map_err(|_| {
                    AppError::Validation("模型请求失败：API Key 含有无效字符，请重新填写".to_string())
                })?;
        }
        let resp = req
            .connect_timeout(CONNECT_TIMEOUT)
            .read_timeout(MODELS_TIMEOUT)
            .timeout(MODELS_TIMEOUT)
            .send()
            .map_err(|e| AppError::Validation(humanize_transport_error(&e)))?;
        let status = resp.status().as_u16();
        let bytes = resp
            .bytes()
            .map_err(|e| AppError::Validation(humanize_transport_error(&e)))?;
        let body = String::from_utf8_lossy(&bytes);
        if !(200..300).contains(&status) {
            return Err(AppError::Validation(status_error_message(status, &body)));
        }
        let parsed: serde_json::Value = serde_json::from_str(&body).map_err(|e| {
            let snippet: String = body.chars().take(160).collect();
            AppError::Validation(format!("模型列表解析失败：{e} ({snippet})"))
        })?;
        if let Some(err_msg) = parsed
            .get("error")
            .and_then(|e| e.get("message").or(Some(e)))
            .and_then(|v| v.as_str())
        {
            return Err(AppError::Validation(format!("模型服务返回错误：{err_msg}")));
        }
        Ok(extract_model_ids(&parsed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_model_ids_supports_openai_and_ollama() {
        let openai = serde_json::json!({
            "object": "list",
            "data": [
                { "id": "deepseek-reasoner" },
                { "id": "deepseek-chat" },
                { "id": "deepseek-chat" },
                { "id": "  " }
            ]
        });
        assert_eq!(
            ai_http::extract_model_ids(&openai),
            vec!["deepseek-chat", "deepseek-reasoner"]
        );

        let ollama = serde_json::json!({
            "models": [
                { "name": "qwen2.5:7b" },
                { "name": "deepseek-r1:8b" },
                { "name": "qwen2.5:7b" }
            ]
        });
        assert_eq!(
            ai_http::extract_model_ids(&ollama),
            vec!["deepseek-r1:8b", "qwen2.5:7b"]
        );
        assert!(ai_http::extract_model_ids(&serde_json::json!({})).is_empty());
    }

    #[test]
    fn ai_error_messages_are_plain_chinese_without_raw_details() {
        assert_eq!(
            ai_http::status_error_message(401, r#"{"error":{"message":"invalid api key"}}"#),
            "模型服务鉴权失败（401），请检查 API Key 是否正确：invalid api key"
        );
        assert_eq!(
            ai_http::status_error_message(404, "not found"),
            "模型服务地址或模型不存在（404），请检查服务地址与模型名称"
        );
        assert_eq!(
            ai_http::status_error_message(429, r#"{"error":"rate limit"}"#),
            "模型服务请求过于频繁或额度不足（429），请稍后重试：rate limit"
        );
        assert!(ai_http::status_error_message(503, "").contains("模型服务暂时不可用（503）"));
        assert_eq!(
            ai_http::extract_error_message(r#"{"error":{"message":" 配额不足 "}}"#).as_deref(),
            Some("配额不足")
        );
        assert_eq!(ai_http::extract_error_message("ok"), None);

        assert_eq!(
            ai_http::humanize_io_error(&std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "timed out"
            )),
            "模型响应超时，请检查网络或稍后重试"
        );
        assert_eq!(
            ai_http::humanize_io_error(&std::io::Error::new(
                std::io::ErrorKind::ConnectionRefused,
                "refused"
            )),
            "无法连接模型服务：请确认服务已启动且地址正确"
        );
        let invalid_url =
            attohttpc::RequestBuilder::try_new(attohttpc::Method::GET, "not a url").unwrap_err();
        assert_eq!(
            ai_http::humanize_transport_error(&invalid_url),
            "模型请求失败：服务地址格式无效，请检查服务地址"
        );
    }

    #[test]
    fn sse_reasoning_delta_is_separated_from_content() {
        let thinking = serde_json::json!({
            "choices": [{ "delta": { "reasoning_content": "先分析题干", "content": null } }]
        });
        let (content, reasoning) = extract_sse_delta(&thinking);
        assert_eq!(content, None);
        assert_eq!(reasoning, Some("先分析题干"));

        let answer = serde_json::json!({
            "choices": [{ "delta": { "reasoning_content": "", "content": "答案" } }]
        });
        let (content, reasoning) = extract_sse_delta(&answer);
        assert_eq!(content, Some("答案"));
        assert_eq!(reasoning, None);

        let ev = AiStreamEvent {
            stream_id: "s1".into(),
            delta: String::new(),
            done: false,
            error: None,
            reasoning_delta: Some("想".into()),
        };
        let json = serde_json::to_value(&ev).unwrap();
        assert_eq!(json["reasoningDelta"], "想");
        assert_eq!(json["delta"], "");
    }
}
