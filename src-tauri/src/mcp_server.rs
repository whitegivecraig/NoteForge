//! NoteForge Study MCP server engine (shared by the `noteforge-mcp` binary and
//! the embedded Tauri Streamable HTTP server).
//!
//! Supports:
//! - stdio: newline-delimited JSON-RPC 2.0 (`serve_stdio`)
//! - Streamable HTTP: POST JSON-RPC over `/mcp` returning `application/json`
//!   (or 202 for notifications), Bearer token auth, `Mcp-Session-Id` echo.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::db::{ai, deadlines, documents, flashcards, harness, repo, Database};
use crate::error::AppResult;
use crate::models::{
    CreateHarnessCardsInput, HarnessCardInput, HarnessTask, SaveHarnessNoteInput,
};

const SERVER_NAME: &str = "noteforge-study";
const DEFAULT_PROTOCOL_VERSION: &str = "2025-06-18";
const MAX_IMAGE_BYTES: usize = 15 * 1024 * 1024;
const MAX_HTTP_HEADERS: usize = 64 * 1024;
const MAX_HTTP_BODY: usize = 32 * 1024 * 1024;
pub const DEFAULT_LEASE_SECONDS: i64 = 900;
/// Per-IP request budget for the embedded Streamable HTTP endpoint (per minute).
pub const DEFAULT_RATE_LIMIT_PER_MIN: u32 = 240;
pub const MAX_AUDIT_ENTRIES: usize = 200;

/// Tools that mutate local study data / task state. A read-only HTTP token may
/// only call the remaining read-only tools.
pub const WRITE_TOOLS: &[&str] = &[
    "save_markdown_note",
    "create_flashcards",
    "complete_study_task",
    "fail_study_task",
    "create_deadline",
    "claim_study_task",
];

pub fn tool_is_write(name: &str) -> bool {
    WRITE_TOOLS.iter().any(|tool| *tool == name)
}

pub const MCP_TOOL_NAMES: &[&str] = &[
    "list_bookshelf",
    "get_course_context",
    "search_notes",
    "read_note",
    "get_learning_digest",
    "get_mistakes",
    "list_due_flashcards",
    "create_deadline",
    "get_pending_study_tasks",
    "claim_study_task",
    "render_pdf_page",
    "save_markdown_note",
    "create_flashcards",
    "complete_study_task",
    "fail_study_task",
];

const INSTRUCTIONS: &str = "NoteForge（知枢）本地学习 MCP 服务。学生在知枢（电脑或平板）把 PDF 题目页、题目文字或闪卡列表放进待整理队列后：\
1) 用 get_pending_study_tasks(worker_id=…) 查看可领取任务（只读列表，不会占用任务；若任务指定了 targetWorker，仅对应 worker_id 可领取）；\
2) 用 claim_study_task(worker_id=…) 原子领取任务（可传 task_id 指定领取，留空则领取最早一条匹配任务；默认 15 分钟租约，lease_seconds 可调）——已领取且租约未过期的任务不会被其他 harness 重复领走；\
3) 【先了解学情再讲解】解题、总结闪卡或讲课前，优先调用 get_course_context（了解该课程近期笔记、错题、薄弱/待复习闪卡与近 7 天复习情况）和 search_notes / read_note（查阅学生已有笔记的符号、表述与易错点），避免盲解；需要看题时调用 render_pdf_page(task_id=… 或 doc_id, page) 获取带手写批注的页面截图、本机 OCR 识别文本（ocrText）、摘录/批注文字以及本页已有笔记 existingNotes（纯文本或弱视觉模型可传 include_image=false 仅取文字上下文）。【以原图为准】：若返回了原图 PNG，所有矩阵元素、系数、变量、上下限与正负号必须直接从原图逐项核对，不得盲信任何 OCR 文本（本机 OCR 常吞字符，如把 2x 误读为 2）；默认附带原图时不返回 ocrText，仅纯文本/弱视觉或显式 include_ocr=true 时附带。【严禁看不清就胡猜】：如果对图中的公式上下限、矩阵元素、正负号或电路节点有任何不确定，禁止瞎编硬解，必须明确标出不确定位置或调用 fail_study_task 提示改用强视觉模型/人工补全题干；\
4) 【禁止重复建笔记 / 原地勘误】拿到 render_pdf_page 返回的 existingNotes（或 get_course_context / search_notes 里的同题笔记）后，先判断本次写入属于哪种情况：若本页已有截图笔记或同题旧解答，且本次是追问、补充解答或结合截图写解析，必须传 note_id=<已有笔记 id> + mode=\"append\" 直接追加到原笔记，严禁另开重复的总结笔记；若发现同题旧解答有计算/抄题错误需要勘误修正，传 note_id=<已有笔记 id> + mode=\"replace\" 原地修正原笔记（系统自动保留修改前历史版本），避免库里留下错误版本；仅当本页是全新的另一道题且没有对应笔记时，才新建笔记（省略 note_id 或 mode=\"create\"）。\
   写回笔记（save_markdown_note，自动关联原 PDF 页码可跳回原题；返回值含 mode: created/appended/replaced）与闪卡（create_flashcards）时，按任务类型自动切换教学模板，严禁空降“注意到/易得/不妨构造”：\
   -【单题解题】（有题目/截图）：按「看题抓信号 → 直觉与试错（先走容易想到的路，说明卡在哪里）→ 关键破局与动机 → 严谨推导（每个关键等号 = / 变形 / 极限 → 或推理节点必须标明依据：数学标定理/变换如【洛必达】【等价替换】【泰勒2阶】，理工科标定律与前提如【KCL】【换路定则】【边界条件】，医农科标机制/规律/原则如【病理生理】【元素移动性】，文科标原理/概念/史料/排除依据）→ 迁移套路（看到 X → 想到 Y）与易错点」组织。\
   -【闪卡批量总结】（flashcards 非空且要求整理/复盘/总结）：禁止逐条复读重写；按「盘点主线与缺口 → 织成知识网（用前置依赖/因果链/对比表串联，并标明关系依据如【推导】【前提】【易混对比】）→ 修补只背结论的烂卡（补触发条件与由来）→ 2 道最小辨析自检」组织。\
   -【专题讲课】（要求讲概念/从头教）：禁止一上来甩教科书定义；按「痛点引入 → 最小直觉/类比（说明类比失效边界）→ 正式定义与拆件（删掉某条件会出什么反例）→ 易混对比与反例 → 1 道入门微练习与下一节钩子」组织。\
   -【单词本近义词与相近词例句对比】（flashcards 含单词本词卡，或任务要求近义词/相近词/形近词例句对比、补全文章生词）：先调用 get_course_context(folder=\"单词本\") 读取学生真实单词本学习记录（重点关注 lapses 遗忘次数高、difficulty 高、或仍标「待补充释义」的词），按「易混词群分组 → 细微差别对比表（核心义项 / 语域与感情色彩 / 常见搭配 / 误用雷区）→ 同场景对比例句（用 2 组真实语境说明为何此处用 A 而不用 B）→ 词根词缀助记」写回辨析笔记（save_markdown_note），并用 create_flashcards 生成配套语境辨析卡（正面给出带语境的二选一/填空，背面精炼写明区分点与例句，标签带 vocab）。\
   用 create_flashcards 生成闪卡时，正面问“看到什么信号/卡在哪一步该怎么办”，背面精炼写出触发条件、依据方法与核心步骤，而不是只贴结论；\
5) 最后调用 complete_study_task 标记完成（失败则 fail_study_task）。写回的笔记/闪卡与任务状态会同步回学生的设备。\
需要精准学情时：get_course_context 返回的 recentNotes / weakOrDueFlashcards 支持 note_offset/card_offset 翻页；\
get_mistakes(folder, include_mastered, limit, offset) 分页查错题；list_due_flashcards(folder, limit, offset) 分页查到期闪卡；create_deadline(title, due_date, folder?) 可替学生记下作业/考试截止提醒（due_date 为 YYYY-MM-DD）。";

pub struct McpServer {
    pub db: Arc<Database>,
    pub data_dir: PathBuf,
}

impl McpServer {
    pub fn new(db: Arc<Database>, data_dir: PathBuf) -> Self {
        Self { db, data_dir }
    }

    pub fn from_connection(db: Database, data_dir: PathBuf) -> Self {
        Self::new(Arc::new(db), data_dir)
    }

    fn resolve_capture_file(&self, raw: &str) -> Option<PathBuf> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return None;
        }
        let direct = PathBuf::from(trimmed);
        if direct.is_absolute() && direct.is_file() {
            return Some(direct);
        }
        if direct.is_file() {
            return Some(direct);
        }
        let name = direct
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_default();
        if name.is_empty() || name.contains("..") {
            return None;
        }
        let in_clips = self.data_dir.join("clips").join(&name);
        if in_clips.is_file() {
            return Some(in_clips);
        }
        None
    }

    fn tool_list_bookshelf(&self, args: &Value) -> ToolOutput {
        let include_documents = args
            .get("include_documents")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let result: AppResult<Value> = self.db.with_conn(|conn| {
            let courses = repo::list_courses(conn)?;
            let docs = documents::list_documents(conn, None)?;
            let mut doc_counts: std::collections::HashMap<String, i64> =
                std::collections::HashMap::new();
            for doc in &docs {
                *doc_counts.entry(doc.course_id.clone()).or_insert(0) += 1;
            }
            let mut pending_counts: std::collections::HashMap<String, i64> =
                std::collections::HashMap::new();
            {
                let mut stmt = conn.prepare(
                    "SELECT course_id, COUNT(*) FROM harness_tasks
                      WHERE status IN ('pending', 'running') AND deleted_at IS NULL AND course_id IS NOT NULL
                      GROUP BY course_id",
                )?;
                let rows = stmt.query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
                })?;
                for row in rows {
                    let (course_id, count) = row?;
                    pending_counts.insert(course_id, count);
                }
            }
            let pending_total: i64 = pending_counts.values().sum();
            let course_items: Vec<Value> = courses
                .iter()
                .map(|course| {
                    json!({
                        "id": course.id,
                        "name": course.name,
                        "semester": course.semester,
                        "status": course.status,
                        "noteCount": course.note_count,
                        "documentCount": doc_counts.get(&course.id).copied().unwrap_or(0),
                        "pendingTaskCount": pending_counts.get(&course.id).copied().unwrap_or(0),
                    })
                })
                .collect();
            let course_names: std::collections::HashMap<&str, &str> = courses
                .iter()
                .map(|course| (course.id.as_str(), course.name.as_str()))
                .collect();
            let document_items: Vec<Value> = if include_documents {
                docs.iter()
                    .map(|doc| {
                        json!({
                            "id": doc.id,
                            "courseId": doc.course_id,
                            "courseName": course_names.get(doc.course_id.as_str()).copied(),
                            "title": doc.title,
                            "fileType": doc.file_type,
                            "pageCount": doc.page_count,
                        })
                    })
                    .collect()
            } else {
                Vec::new()
            };
            Ok(json!({
                "courses": course_items,
                "documents": document_items,
                "pendingTaskCount": pending_total,
                "hint": "写回笔记或闪卡时 folder 可填课程 id 或课程名称。",
            }))
        });
        match result {
            Ok(value) => ToolOutput::json(&value),
            Err(err) => ToolOutput::error(format!("列出书架失败：{err}")),
        }
    }

    fn task_to_json(task: &HarnessTask) -> Value {
        json!({
            "taskId": task.id,
            "title": task.title,
            "courseId": task.course_id,
            "courseName": task.course_name,
            "question": task.question_md,
            "sourceDocId": task.source_doc_id,
            "sourceDocTitle": task.source_doc_title,
            "sourcePage": task.source_page,
            "hasCapture": task.capture_path.as_deref().map(|p| !p.trim().is_empty()).unwrap_or(false),
            "flashcards": task.flashcards.iter().map(|card| json!({
                "id": card.id,
                "front": card.front_md,
                "back": card.back_md,
            })).collect::<Vec<_>>(),
            "status": task.status,
            "targetWorker": task.target_worker,
            "claimedBy": task.claimed_by,
            "createdAt": task.created_at,
            "leaseExpiresAt": task.lease_expires_at,
        })
    }

    fn tool_get_pending_study_tasks(&self, args: &Value) -> ToolOutput {
        let worker_filter = str_arg(args, &["worker_id", "workerId", "worker", "client_name"]);
        let result: AppResult<Vec<HarnessTask>> =
            self.db.with_conn(|conn| harness::claimable_tasks(conn));
        match result {
            Ok(tasks) => {
                let filtered: Vec<HarnessTask> = tasks
                    .into_iter()
                    .filter(|task| {
                        let Some(target) = task
                            .target_worker
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                        else {
                            return true;
                        };
                        match worker_filter.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                            Some(w) => target.eq_ignore_ascii_case(w),
                            None => true,
                        }
                    })
                    .collect();
                if filtered.is_empty() {
                    return ToolOutput::json(&json!({
                        "count": 0,
                        "tasks": [],
                        "message": "当前没有可领取的整理任务（可能队列为空、都在其他 harness 的租约中，或指定了其他 targetWorker）。",
                    }));
                }
                let items: Vec<Value> = filtered.iter().map(Self::task_to_json).collect();
                ToolOutput::json(&json!({
                    "count": items.len(),
                    "tasks": items,
                    "nextSteps": "这只是可领取列表（未占用任务）。请用 claim_study_task(task_id=…, worker_id=…) 领取你要处理的任务；随后 get_course_context / render_pdf_page 看学情与题图、save_markdown_note / create_flashcards 写回、complete_study_task 收尾。",
                }))
            }
            Err(err) => ToolOutput::error(format!("读取待整理任务失败：{err}")),
        }
    }

    fn tool_claim_study_task(&self, args: &Value) -> ToolOutput {
        let task_id = str_arg(args, &["task_id", "taskId"]);
        let worker = str_arg(args, &["worker_id", "workerId", "worker", "client_name"])
            .unwrap_or_else(|| "harness".to_string());
        let lease_seconds = int_arg(args, &["lease_seconds", "leaseSeconds"])
            .unwrap_or(DEFAULT_LEASE_SECONDS);
        let requested = task_id.clone();
        let result: AppResult<(Option<HarnessTask>, Option<String>)> =
            self.db.with_conn(|conn| {
                let claimed = harness::claim_task(conn, task_id.as_deref(), &worker, lease_seconds)?;
                let blocked_reason = if claimed.is_none() {
                    if let Some(id) = task_id.as_deref() {
                        match harness::get_task(conn, id, false) {
                            Ok(t) => Some(match t.status.as_str() {
                                "pending" => {
                                    if let Some(target) = t
                                        .target_worker
                                        .as_deref()
                                        .map(str::trim)
                                        .filter(|s| !s.is_empty())
                                    {
                                        format!(
                                            "该任务已指定由「{target}」处理，当前 worker_id 为「{worker}」，无法越权领取"
                                        )
                                    } else {
                                        "任务当前不可领取".to_string()
                                    }
                                }
                                "running" => format!(
                                    "任务正被其他 harness 领取处理中（租约至 {}），请稍后再试或先处理其他任务",
                                    t.lease_expires_at.as_deref().unwrap_or("未知时间")
                                ),
                                other => format!("任务当前状态为 {other}，不可领取"),
                            }),
                            Err(_) => Some(format!("任务 {id} 不存在")),
                        }
                    } else {
                        None
                    }
                } else {
                    None
                };
                Ok((claimed, blocked_reason))
            });
        match result {
            Ok((Some(task), _)) => ToolOutput::json(&json!({
                "ok": true,
                "claimed": true,
                "task": Self::task_to_json(&task),
                "leaseHint": format!("已领取，租约 {} 秒（lease_seconds 参数可调整）。若到期未完成会被视为可重新领取，请及时调用 complete_study_task 或 fail_study_task。", lease_seconds.clamp(30, 7200)),
            })),
            Ok((None, reason)) => {
                let msg = reason.unwrap_or_else(|| {
                    if requested.is_some() {
                        "任务当前不可领取（可能已在租约中处理，或已完成/取消）".to_string()
                    } else {
                        "当前没有可领取的任务（队列已空，或任务都在其他 harness 的有效租约中）".to_string()
                    }
                });
                if requested.is_some() {
                    ToolOutput::error(msg)
                } else {
                    ToolOutput::json(&json!({ "ok": true, "claimed": false, "message": msg }))
                }
            }
            Err(err) => ToolOutput::error(format!("领取任务失败：{err}")),
        }
    }

    fn tool_render_pdf_page(&self, args: &Value) -> ToolOutput {
        let task_id = str_arg(args, &["task_id", "taskId"]);
        let mut doc_id = str_arg(args, &["doc_id", "docId", "source_doc_id", "sourceDocId"]);
        let mut page = int_arg(args, &["page", "page_number", "pageNumber", "source_page", "sourcePage"]);
        let mut task_capture: Option<String> = None;

        if let Some(task_id) = task_id.as_deref() {
            let task = match self.db.with_conn(|conn| harness::get_task(conn, task_id, false)) {
                Ok(task) => Some(task),
                Err(err) => return ToolOutput::error(format!("读取任务失败：{err}")),
            };
            if let Some(task) = task {
                if doc_id.is_none() {
                    doc_id = task.source_doc_id.clone();
                }
                if page.is_none() {
                    page = task.source_page;
                }
                task_capture = task.capture_path.clone();
            }
        }
        let Some(doc_id) = doc_id else {
            return ToolOutput::error(
                "需要 task_id 或 doc_id。先用 get_pending_study_tasks / claim_study_task 取任务，传 task_id 最方便。",
            );
        };
        let page = page.unwrap_or(1).max(1);

        let ctx = match self.db.with_conn(|conn| harness::page_context(conn, &doc_id, page)) {
            Ok(ctx) => ctx,
            Err(err) => return ToolOutput::error(format!("读取页面信息失败：{err}")),
        };

        let mut candidates: Vec<String> = Vec::new();
        if let Some(cap) = task_capture.filter(|s| !s.trim().is_empty()) {
            candidates.push(cap);
        }
        if let Some(c) = &ctx.capture_path {
            if !candidates.contains(c) {
                candidates.push(c.clone());
            }
        }

        let include_image = args
            .get("include_image")
            .or_else(|| args.get("includeImage"))
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let include_ocr_explicit = args
            .get("include_ocr")
            .or_else(|| args.get("includeOcr"))
            .and_then(Value::as_bool);

        let mut image: Option<Vec<u8>> = None;
        let mut resolved_capture_path: Option<PathBuf> = None;
        for candidate in candidates.iter() {
            if let Some(path) = self.resolve_capture_file(candidate) {
                match std::fs::read(&path) {
                    Ok(bytes)
                        if bytes.len() <= MAX_IMAGE_BYTES
                            && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) =>
                    {
                        resolved_capture_path = Some(path);
                        image = Some(bytes);
                        break;
                    }
                    _ => {}
                }
            }
        }
        let has_capture = image.is_some();
        // When the original PNG is returned to a vision-capable model, omit local
        // OCR by default: Windows OCR drops characters (e.g. `2x` -> `2`) and can
        // actively mislead the model away from the image.
        let include_ocr = include_ocr_explicit.unwrap_or(!(include_image && has_capture));
        let ocr_text: Option<String> = if include_ocr {
            resolved_capture_path
                .as_ref()
                .and_then(|p| documents::ocr_image_local(&p.to_string_lossy()).ok())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        } else {
            None
        };
        let existing_notes: Vec<Value> = ctx
            .existing_notes
            .iter()
            .map(|note| {
                json!({
                    "id": note.id,
                    "title": note.title,
                    "noteType": note.note_type,
                    "updatedAt": note.updated_at,
                })
            })
            .collect();
        let context_json = json!({
            "taskId": task_id,
            "docId": ctx.doc_id,
            "docTitle": ctx.doc_title,
            "courseId": ctx.course_id,
            "courseName": ctx.course_name,
            "page": ctx.page,
            "pageCount": ctx.page_count,
            "hasCapture": has_capture,
            "imageIncluded": has_capture && include_image,
            "captureHint": if has_capture && include_image {
                if include_ocr {
                    "截图已附在本消息的 image 内容中（整页合成图，含手写/高亮批注），并附带本机 ocrText 仅供辅助定位（可能吞字或误读公式）。所有矩阵元素、系数、变量、上下限与正负号必须直接从原图 PNG 逐项核对，不得盲信 OCR 文本；若仍看不清，严禁瞎猜，请标出不确定处或调用 fail_study_task。"
                } else {
                    "截图已附在本消息的 image 内容中（整页合成图，含手写/高亮批注）；为避免本机 OCR 吞字符误导公式识别，本次未附带 ocrText。所有矩阵元素、系数、变量、上下限与正负号必须直接从原图 PNG 逐项核对，不得盲信任何 OCR 文本；若仍看不清，严禁瞎猜，请标出不确定处或调用 fail_study_task。"
                }
            } else if has_capture {
                "已按 include_image=false 省略图片，以下提供本机 ocrText、摘录与批注文字。OCR 可能吞字或误读公式（如 2x 误读为 2），涉及矩阵元素、系数、变量、上下限与正负号时请先核对或交由强视觉模型处理，切勿胡编。"
            } else {
                "这台设备上还没有找到该任务的截图文件：可能任务刚投递、截图还没同步到本机，请稍后重试或触发一次同步；以下仅为文字上下文。"
            },
            "ocrText": ocr_text,
            "excerpts": ctx.excerpts,
            "annotationNotes": ctx.annotation_notes,
            "existingNotes": existing_notes,
        });
        let mut content: Vec<Value> = Vec::new();
        if include_image {
            if let Some(bytes) = image {
                let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
                content.push(json!({
                    "type": "image",
                    "data": encoded,
                    "mimeType": "image/png",
                }));
            }
        }
        content.push(json!({
            "type": "text",
            "text": serde_json::to_string_pretty(&context_json).unwrap_or_default(),
        }));
        ToolOutput {
            content,
            is_error: false,
        }
    }

    fn tool_save_markdown_note(&self, args: &Value) -> ToolOutput {
        let Some(markdown) = str_arg(args, &["markdown", "content", "content_md", "contentMd"]) else {
            return ToolOutput::error("markdown 不能为空：请把解答笔记正文放进 markdown 参数。");
        };
        let input = SaveHarnessNoteInput {
            folder: str_arg(args, &["folder", "course", "course_name", "courseName", "course_id", "courseId"]),
            title: str_arg(args, &["title"]).unwrap_or_default(),
            markdown,
            source_doc_id: str_arg(args, &["source_doc_id", "sourceDocId", "doc_id", "docId"]),
            source_page: int_arg(args, &["source_page", "sourcePage", "page"]),
            task_id: str_arg(args, &["task_id", "taskId"]),
            note_id: str_arg(args, &["note_id", "noteId"]),
            mode: str_arg(args, &["mode"]),
        };
        let effective_mode = match harness::write_mode(&input) {
            Ok(mode) => mode,
            Err(err) => return ToolOutput::error(format!("保存笔记失败：{err}")),
        };
        let has_note_id = input
            .note_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .is_some();
        let result_mode = if !has_note_id || effective_mode == "create" {
            "created"
        } else if effective_mode == "append" {
            "appended"
        } else {
            "replaced"
        };
        match self.db.with_conn(|conn| harness::save_note(conn, &input)) {
            Ok(note) => {
                let source_linked = note.content_md.contains("来源：[[doc:");
                let message = match result_mode {
                    "appended" => "已追加到原笔记，界面会实时刷新。",
                    "replaced" => "已原地修正原笔记（修改前版本已自动存档），界面会实时刷新。",
                    _ => "笔记已写入知枢笔记库，界面会实时刷新。",
                };
                ToolOutput::json(&json!({
                    "ok": true,
                    "mode": result_mode,
                    "note": {
                        "id": note.id,
                        "title": note.title,
                        "courseId": note.course_id,
                        "noteType": note.note_type,
                        "documentId": note.document_id,
                        "sourceLinked": source_linked,
                    },
                    "taskId": input.task_id,
                    "message": message,
                }))
            }
            Err(err) => ToolOutput::error(format!("保存笔记失败：{err}")),
        }
    }

    fn tool_create_flashcards(&self, args: &Value) -> ToolOutput {
        let Some(raw_cards) = args.get("cards").and_then(Value::as_array) else {
            return ToolOutput::error("cards 必须是数组：[{ \"front_md\": \"…\", \"back_md\": \"…\" }]。");
        };
        if raw_cards.is_empty() {
            return ToolOutput::error("cards 不能为空。");
        }
        let mut cards: Vec<HarnessCardInput> = Vec::new();
        for (index, raw) in raw_cards.iter().enumerate() {
            let front = str_arg(raw, &["front_md", "frontMd", "front", "question"]);
            let back = str_arg(raw, &["back_md", "backMd", "back", "answer"]);
            let (Some(front), Some(back)) = (front, back) else {
                return ToolOutput::error(format!(
                    "第 {} 张闪卡缺少 front_md 或 back_md。",
                    index + 1
                ));
            };
            let tags = raw
                .get("tags")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(Value::as_str)
                        .map(|tag| tag.trim().to_string())
                        .filter(|tag| !tag.is_empty())
                        .collect::<Vec<_>>()
                })
                .filter(|tags| !tags.is_empty());
            cards.push(HarnessCardInput {
                front_md: front,
                back_md: back,
                tags,
            });
        }
        let input = CreateHarnessCardsInput {
            folder: str_arg(args, &["folder", "course", "course_name", "courseName", "course_id", "courseId"]),
            cards,
            task_id: str_arg(args, &["task_id", "taskId"]),
        };
        match self.db.with_conn(|conn| harness::create_cards(conn, &input)) {
            Ok(created) => {
                let items: Vec<Value> = created
                    .iter()
                    .map(|card| {
                        json!({
                            "id": card.id,
                            "frontMd": card.front_md,
                            "backMd": card.back_md,
                            "courseId": card.course_id,
                            "noteId": card.note_id,
                            "sourceType": card.source_type,
                        })
                    })
                    .collect();
                ToolOutput::json(&json!({
                    "ok": true,
                    "count": items.len(),
                    "created": items,
                    "taskId": input.task_id,
                    "message": "闪卡已写入复习队列，界面会实时刷新。",
                }))
            }
            Err(err) => ToolOutput::error(format!("创建闪卡失败：{err}")),
        }
    }

    fn tool_complete_study_task(&self, args: &Value) -> ToolOutput {
        let Some(task_id) = str_arg(args, &["task_id", "taskId", "id"]) else {
            return ToolOutput::error("需要 task_id。");
        };
        let summary = str_arg(args, &["summary", "message", "note"]);
        match self.db.with_conn(|conn| harness::complete_task(conn, &task_id, summary.as_deref())) {
            Ok(task) => {
                let note_saved = task
                    .result
                    .as_ref()
                    .map(|result| result.note_id.is_some())
                    .unwrap_or(false);
                let cards = task
                    .result
                    .as_ref()
                    .map(|result| result.cards_created)
                    .unwrap_or(0);
                let mut value = json!({
                    "ok": true,
                    "task": {
                        "id": task.id,
                        "title": task.title,
                        "status": task.status,
                        "noteId": task.result.as_ref().and_then(|r| r.note_id.clone()),
                        "noteTitle": task.result.as_ref().and_then(|r| r.note_title.clone()),
                        "cardsCreated": cards,
                        "summary": task.result.as_ref().map(|r| r.summary.clone()).unwrap_or_default(),
                        "completedAt": task.completed_at,
                    },
                });
                if !note_saved && cards == 0 {
                    value["warning"] = json!("任务已标记完成，但还没有保存解答笔记或闪卡；如果还没写回，请先调用 save_markdown_note / create_flashcards。");
                }
                ToolOutput::json(&value)
            }
            Err(err) => ToolOutput::error(format!("更新任务失败：{err}")),
        }
    }

    fn tool_fail_study_task(&self, args: &Value) -> ToolOutput {
        let Some(task_id) = str_arg(args, &["task_id", "taskId", "id"]) else {
            return ToolOutput::error("需要 task_id。");
        };
        let reason = str_arg(args, &["reason", "error", "message"])
            .unwrap_or_else(|| "Harness 未能完成该任务".to_string());
        match self.db.with_conn(|conn| harness::fail_task(conn, &task_id, &reason)) {
            Ok(task) => ToolOutput::json(&json!({
                "ok": true,
                "task": {
                    "id": task.id,
                    "title": task.title,
                    "status": task.status,
                    "error": task.error,
                },
            })),
            Err(err) => ToolOutput::error(format!("更新任务失败：{err}")),
        }
    }

    fn resolve_optional_course_id(
        conn: &rusqlite::Connection,
        folder: Option<&str>,
    ) -> AppResult<Option<String>> {
        let Some(raw) = folder.map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        let courses = repo::list_courses(conn)?;
        if let Some(found) = courses
            .iter()
            .find(|c| c.id == raw || c.name.eq_ignore_ascii_case(raw))
        {
            return Ok(Some(found.id.clone()));
        }
        Err(crate::error::AppError::NotFound(format!(
            "未找到课程/文件夹：{raw}"
        )))
    }

    fn tool_get_course_context(&self, args: &Value) -> ToolOutput {
        let folder = str_arg(
            args,
            &["folder", "course", "course_name", "courseName", "course_id", "courseId"],
        );
        let note_limit = int_arg(args, &["note_limit", "noteLimit"]).unwrap_or(12).clamp(1, 50) as usize;
        let note_offset = int_arg(args, &["note_offset", "noteOffset"]).unwrap_or(0).max(0) as usize;
        let card_limit = int_arg(args, &["card_limit", "cardLimit"]).unwrap_or(20).clamp(1, 50) as usize;
        let card_offset = int_arg(args, &["card_offset", "cardOffset"]).unwrap_or(0).max(0) as usize;
        let result: AppResult<Value> = self.db.with_conn(|conn| {
            let course_id = Self::resolve_optional_course_id(conn, folder.as_deref())?;
            let summary_text = ai::build_study_profile_text(conn, course_id.as_deref())?;
            let notes = repo::list_notes(conn, course_id.as_deref(), None)?;
            let notes_total = notes.len();
            let recent_notes: Vec<Value> = notes
                .iter()
                .skip(note_offset)
                .take(note_limit)
                .map(|n| {
                    json!({
                        "id": n.id,
                        "courseId": n.course_id,
                        "title": n.title,
                        "noteType": n.note_type,
                        "tags": n.tags,
                        "updatedAt": n.updated_at,
                    })
                })
                .collect();
            let weak_cards_all: Vec<Value> = {
                let sql = if course_id.is_some() {
                    "SELECT id, front_md, back_md, state, due, reps, lapses, difficulty, tags
                       FROM flashcards
                      WHERE course_id = ?1 AND deleted_at IS NULL
                      ORDER BY lapses DESC, difficulty DESC, due ASC LIMIT 500"
                } else {
                    "SELECT id, front_md, back_md, state, due, reps, lapses, difficulty, tags
                       FROM flashcards
                      WHERE deleted_at IS NULL
                      ORDER BY lapses DESC, difficulty DESC, due ASC LIMIT 500"
                };
                let mut stmt = conn.prepare(sql)?;
                let mapper = |row: &rusqlite::Row<'_>| {
                    let front: String = row.get(1)?;
                    let back: String = row.get(2)?;
                    let state: i64 = row.get(3)?;
                    let state_label = match state {
                        0 => "new",
                        1 => "learning",
                        2 => "review",
                        3 => "relearning",
                        _ => "review",
                    };
                    let tags_raw: String = row.get::<_, Option<String>>(8)?.unwrap_or_default();
                    let tags: Vec<String> = serde_json::from_str(&tags_raw).unwrap_or_default();
                    Ok(json!({
                        "id": row.get::<_, String>(0)?,
                        "front": front.chars().take(120).collect::<String>(),
                        "back": back.chars().take(160).collect::<String>(),
                        "state": state,
                        "stateLabel": state_label,
                        "due": row.get::<_, Option<String>>(4)?,
                        "reps": row.get::<_, i64>(5)?,
                        "lapses": row.get::<_, i64>(6)?,
                        "difficulty": row.get::<_, f64>(7)?,
                        "tags": tags,
                    }))
                };
                let rows = if let Some(id) = course_id.as_deref() {
                    stmt.query_map(rusqlite::params![id], mapper)?
                } else {
                    stmt.query_map([], mapper)?
                };
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            };
            let cards_total = weak_cards_all.len();
            let weak_cards: Vec<Value> = weak_cards_all
                .into_iter()
                .skip(card_offset)
                .take(card_limit)
                .collect();
            Ok(json!({
                "courseId": course_id,
                "summaryText": summary_text,
                "recentNotes": recent_notes,
                "recentNotesTotal": notes_total,
                "recentNotesHasMore": note_offset + recent_notes.len() < notes_total,
                "weakOrDueFlashcards": weak_cards,
                "weakOrDueFlashcardsTotal": cards_total,
                "weakOrDueFlashcardsHasMore": card_offset + weak_cards.len() < cards_total,
                "paging": {
                    "noteLimit": note_limit,
                    "noteOffset": note_offset,
                    "cardLimit": card_limit,
                    "cardOffset": card_offset,
                    "hint": "列表过长时用 note_offset / card_offset 翻页；完整错题/到期闪卡分别用 get_mistakes / list_due_flashcards。"
                },
                "hint": "可用 search_notes(query=…) 按关键词检索笔记，或 read_note(note_id=…) 读取完整正文。",
            }))
        });
        match result {
            Ok(value) => ToolOutput::json(&value),
            Err(err) => ToolOutput::error(format!("读取课程学情失败：{err}")),
        }
    }

    fn tool_search_notes(&self, args: &Value) -> ToolOutput {
        let Some(query) = str_arg(args, &["query", "q", "keyword"]) else {
            return ToolOutput::error("缺少必需参数 query".to_string());
        };
        let folder = str_arg(
            args,
            &["folder", "course", "course_name", "courseName", "course_id", "courseId"],
        );
        let limit = int_arg(args, &["limit"]).unwrap_or(8).clamp(1, 20);
        let result: AppResult<Value> = self.db.with_conn(|conn| {
            let course_id = Self::resolve_optional_course_id(conn, folder.as_deref())?;
            let hits = repo::search_notes(conn, &query, course_id.as_deref(), Some(limit))?;
            let items: Vec<Value> = hits
                .iter()
                .map(|hit| {
                    let snippet: String = hit.note.content_md.chars().take(400).collect();
                    json!({
                        "id": hit.note.id,
                        "courseId": hit.note.course_id,
                        "title": hit.note.title,
                        "noteType": hit.note.note_type,
                        "tags": hit.note.tags,
                        "snippet": snippet,
                    })
                })
                .collect();
            Ok(json!({
                "count": items.len(),
                "query": query,
                "notes": items,
            }))
        });
        match result {
            Ok(value) => ToolOutput::json(&value),
            Err(err) => ToolOutput::error(format!("检索笔记失败：{err}")),
        }
    }

    fn tool_read_note(&self, args: &Value) -> ToolOutput {
        let Some(note_id) = str_arg(args, &["note_id", "noteId", "id"]) else {
            return ToolOutput::error("缺少必需参数 note_id".to_string());
        };
        let result: AppResult<Value> = self.db.with_conn(|conn| {
            let note = repo::get_note(conn, &note_id)?;
            Ok(json!({
                "id": note.id,
                "courseId": note.course_id,
                "title": note.title,
                "noteType": note.note_type,
                "tags": note.tags,
                "contentMd": note.content_md,
                "updatedAt": note.updated_at,
            }))
        });
        match result {
            Ok(value) => ToolOutput::json(&value),
            Err(err) => ToolOutput::error(format!("读取笔记失败：{err}")),
        }
    }

    fn tool_get_learning_digest(&self, args: &Value) -> ToolOutput {
        let days = args
            .get("days")
            .and_then(Value::as_i64)
            .unwrap_or(7)
            .clamp(1, 30);
        let now = chrono::Utc::now();
        let now_iso = now.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let since = (now - chrono::Duration::days(days))
            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let today = now.date_naive();
        let result: AppResult<Value> = self.db.with_conn(|conn| {
            let courses = repo::list_courses(conn)?;
            let notes = repo::list_notes(conn, None, Some(500))?;
            let cards = flashcards::list_flashcards(conn, None, false, Some(500))?;
            let deadline_rows = deadlines::list_deadlines(conn, None, false)?;

            let mut course_names: HashMap<String, String> = HashMap::new();
            for course in &courses {
                course_names.insert(course.id.clone(), course.name.clone());
            }

            let mut note_card_states: HashMap<String, Vec<i64>> = HashMap::new();
            for card in &cards {
                if let Some(note_id) = &card.note_id {
                    note_card_states
                        .entry(note_id.clone())
                        .or_default()
                        .push(card.state);
                }
            }

            let mut per_course: HashMap<String, (i64, i64, i64, i64)> = HashMap::new();
            let mut mistake_total = 0i64;
            let mut mistake_unmastered = 0i64;
            let mut reason_counts: HashMap<String, i64> = HashMap::new();
            for note in &notes {
                let entry = per_course.entry(note.course_id.clone()).or_default();
                entry.0 += 1;
                if note.note_type == "mistake" {
                    entry.1 += 1;
                    mistake_total += 1;
                    for tag in &note.tags {
                        let trimmed = tag.trim();
                        if let Some(reason) = trimmed
                            .strip_prefix("错因：")
                            .or_else(|| trimmed.strip_prefix("错因:"))
                        {
                            let reason = reason.trim();
                            if !reason.is_empty() {
                                *reason_counts.entry(reason.to_string()).or_insert(0) += 1;
                            }
                        }
                    }
                    let mastered = note_card_states
                        .get(&note.id)
                        .map(|states| !states.is_empty() && states.iter().all(|state| *state == 2))
                        .unwrap_or(false);
                    if !mastered {
                        entry.2 += 1;
                        mistake_unmastered += 1;
                    }
                }
            }
            for card in &cards {
                per_course.entry(card.course_id.clone()).or_default().3 += 1;
            }

            let due_cards = cards
                .iter()
                .filter(|card| {
                    card.due
                        .as_deref()
                        .map(|due| due <= now_iso.as_str())
                        .unwrap_or(true)
                })
                .count() as i64;
            let high_lapse = cards
                .iter()
                .filter(|card| card.lapses >= 2 || card.difficulty >= 7.0)
                .count() as i64;

            let mut upcoming: Vec<Value> = Vec::new();
            for deadline in &deadline_rows {
                if deadline.done {
                    continue;
                }
                let Ok(date) = chrono::NaiveDate::parse_from_str(deadline.due_date.trim(), "%Y-%m-%d")
                else {
                    continue;
                };
                let days_left = (date - today).num_days();
                if days_left > days {
                    continue;
                }
                upcoming.push(json!({
                    "id": deadline.id,
                    "title": deadline.title,
                    "dueDate": deadline.due_date,
                    "daysLeft": days_left,
                    "courseId": deadline.course_id,
                    "courseName": deadline.course_id.as_ref().and_then(|id| course_names.get(id)).cloned().unwrap_or_default(),
                }));
            }
            upcoming.sort_by_key(|item| item["daysLeft"].as_i64().unwrap_or(0));

            let mut exams: Vec<Value> = Vec::new();
            for course in &courses {
                let Some(exam_date) = &course.exam_date else {
                    continue;
                };
                let Ok(date) = chrono::NaiveDate::parse_from_str(exam_date.trim(), "%Y-%m-%d") else {
                    continue;
                };
                let days_left = (date - today).num_days();
                if days_left > days {
                    continue;
                }
                exams.push(json!({
                    "courseId": course.id,
                    "courseName": course.name,
                    "examDate": exam_date,
                    "daysLeft": days_left,
                }));
            }
            exams.sort_by_key(|item| item["daysLeft"].as_i64().unwrap_or(0));

            let course_items: Vec<Value> = courses
                .iter()
                .map(|course| {
                    let (note_count, mistake_count, unmastered_count, card_count) =
                        per_course.get(&course.id).copied().unwrap_or_default();
                    json!({
                        "id": course.id,
                        "name": course.name,
                        "semester": course.semester,
                        "status": course.status,
                        "examDate": course.exam_date,
                        "noteCount": note_count,
                        "mistakeCount": mistake_count,
                        "unmasteredMistakeCount": unmastered_count,
                        "flashcardCount": card_count,
                    })
                })
                .collect();

            let recent_notes: Vec<Value> = notes
                .iter()
                .filter(|note| note.updated_at.as_str() >= since.as_str())
                .take(10)
                .map(|note| {
                    json!({
                        "id": note.id,
                        "title": note.title,
                        "courseId": note.course_id,
                        "courseName": course_names.get(&note.course_id).cloned().unwrap_or_default(),
                        "noteType": note.note_type,
                        "tags": note.tags,
                        "updatedAt": note.updated_at,
                    })
                })
                .collect();

            let mut reasons: Vec<(String, i64)> = reason_counts.into_iter().collect();
            reasons.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
            let top_reasons: Vec<Value> = reasons
                .into_iter()
                .take(5)
                .map(|(reason, count)| json!({ "reason": reason, "count": count }))
                .collect();

            Ok(json!({
                "windowDays": days,
                "generatedAt": now_iso,
                "courses": course_items,
                "mistakes": {
                    "total": mistake_total,
                    "unmastered": mistake_unmastered,
                    "topReasons": top_reasons,
                },
                "flashcards": {
                    "total": cards.len(),
                    "due": due_cards,
                    "highLapse": high_lapse,
                },
                "deadlines": {
                    "open": deadline_rows.iter().filter(|item| !item.done).count(),
                    "upcoming": upcoming,
                },
                "exams": exams,
                "recentNotes": recent_notes,
            }))
        });
        match result {
            Ok(value) => ToolOutput::json(&value),
            Err(err) => ToolOutput::error(format!("汇总学习摘要失败：{err}")),
        }
    }

    fn tool_get_mistakes(&self, args: &Value) -> ToolOutput {
        let folder = str_arg(
            args,
            &["folder", "course", "course_name", "courseName", "course_id", "courseId"],
        );
        let include_mastered = args
            .get("include_mastered")
            .or_else(|| args.get("includeMastered"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let limit = int_arg(args, &["limit"]).unwrap_or(20).clamp(1, 50) as usize;
        let offset = int_arg(args, &["offset"]).unwrap_or(0).max(0) as usize;
        let result: AppResult<Value> = self.db.with_conn(|conn| {
            let course_id = Self::resolve_optional_course_id(conn, folder.as_deref())?;
            let courses = repo::list_courses(conn)?;
            let mut course_names: HashMap<String, String> = HashMap::new();
            for course in &courses {
                course_names.insert(course.id.clone(), course.name.clone());
            }
            let notes = repo::list_notes(conn, course_id.as_deref(), Some(1000))?;
            let cards = flashcards::list_flashcards(conn, course_id.as_deref(), false, Some(20_000))?;
            let mut note_card_states: HashMap<String, Vec<i64>> = HashMap::new();
            for card in &cards {
                if let Some(note_id) = &card.note_id {
                    note_card_states
                        .entry(note_id.clone())
                        .or_default()
                        .push(card.state);
                }
            }
            let mut items: Vec<Value> = Vec::new();
            for note in notes.iter().filter(|n| n.note_type == "mistake") {
                let mastered = note_card_states
                    .get(&note.id)
                    .map(|states| !states.is_empty() && states.iter().all(|state| *state == 2))
                    .unwrap_or(false);
                if mastered && !include_mastered {
                    continue;
                }
                let reasons: Vec<String> = note
                    .tags
                    .iter()
                    .filter_map(|tag| {
                        let trimmed = tag.trim();
                        trimmed
                            .strip_prefix("错因：")
                            .or_else(|| trimmed.strip_prefix("错因:"))
                            .map(|value| value.trim().to_string())
                            .filter(|value| !value.is_empty())
                    })
                    .collect();
                items.push(json!({
                    "id": note.id,
                    "title": note.title,
                    "courseId": note.course_id,
                    "courseName": course_names.get(&note.course_id).cloned().unwrap_or_default(),
                    "tags": note.tags,
                    "reasons": reasons,
                    "mastered": mastered,
                    "snippet": note.content_md.chars().take(300).collect::<String>(),
                    "updatedAt": note.updated_at,
                }));
            }
            let total = items.len();
            let page: Vec<Value> = items.into_iter().skip(offset).take(limit).collect();
            Ok(json!({
                "total": total,
                "offset": offset,
                "limit": limit,
                "hasMore": offset + page.len() < total,
                "mistakes": page,
                "hint": "用 read_note(note_id=…) 查看完整错题；用 search_notes 检索同类题。",
            }))
        });
        match result {
            Ok(value) => ToolOutput::json(&value),
            Err(err) => ToolOutput::error(format!("读取错题失败：{err}")),
        }
    }

    fn tool_list_due_flashcards(&self, args: &Value) -> ToolOutput {
        let folder = str_arg(
            args,
            &["folder", "course", "course_name", "courseName", "course_id", "courseId"],
        );
        let limit = int_arg(args, &["limit"]).unwrap_or(20).clamp(1, 50) as usize;
        let offset = int_arg(args, &["offset"]).unwrap_or(0).max(0) as usize;
        let now_iso = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
        let result: AppResult<Value> = self.db.with_conn(|conn| {
            let course_id = Self::resolve_optional_course_id(conn, folder.as_deref())?;
            let cards = flashcards::list_flashcards(conn, course_id.as_deref(), true, Some(20_000))?;
            let total = cards.len();
            let state_label = |state: i64| match state {
                0 => "new",
                1 => "learning",
                2 => "review",
                3 => "relearning",
                _ => "review",
            };
            let page: Vec<Value> = cards
                .iter()
                .skip(offset)
                .take(limit)
                .map(|card| {
                    json!({
                        "id": card.id,
                        "courseId": card.course_id,
                        "noteId": card.note_id,
                        "front": card.front_md.chars().take(160).collect::<String>(),
                        "back": card.back_md.chars().take(240).collect::<String>(),
                        "state": card.state,
                        "stateLabel": state_label(card.state),
                        "due": card.due,
                        "reps": card.reps,
                        "lapses": card.lapses,
                        "difficulty": card.difficulty,
                        "tags": card.tags,
                    })
                })
                .collect();
            Ok(json!({
                "asOf": now_iso,
                "total": total,
                "offset": offset,
                "limit": limit,
                "hasMore": offset + page.len() < total,
                "flashcards": page,
                "hint": "可用 create_flashcards 为高频遗忘卡补充变式/辨析卡（自动进入复习队列）。",
            }))
        });
        match result {
            Ok(value) => ToolOutput::json(&value),
            Err(err) => ToolOutput::error(format!("读取到期闪卡失败：{err}")),
        }
    }

    fn tool_create_deadline(&self, args: &Value) -> ToolOutput {
        let Some(title) = str_arg(args, &["title", "name"]).map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) else {
            return ToolOutput::error("缺少必需参数 title（截止事项名称）".to_string());
        };
        let Some(due_date) = str_arg(args, &["due_date", "dueDate"]).map(|v| v.trim().to_string()) else {
            return ToolOutput::error("缺少必需参数 due_date（格式 YYYY-MM-DD）".to_string());
        };
        if chrono::NaiveDate::parse_from_str(&due_date, "%Y-%m-%d").is_err() {
            return ToolOutput::error(format!("due_date 格式应为 YYYY-MM-DD，收到：{due_date}"));
        }
        let folder = str_arg(
            args,
            &["folder", "course", "course_name", "courseName", "course_id", "courseId"],
        );
        let result: AppResult<Value> = self.db.with_conn(|conn| {
            let course_id = Self::resolve_optional_course_id(conn, folder.as_deref())?;
            let deadline = deadlines::create_deadline(
                conn,
                &crate::models::CreateDeadlineInput {
                    title: title.clone(),
                    due_date: due_date.clone(),
                    course_id,
                },
            )?;
            Ok(json!({
                "ok": true,
                "deadline": {
                    "id": deadline.id,
                    "title": deadline.title,
                    "dueDate": deadline.due_date,
                    "courseId": deadline.course_id,
                    "done": deadline.done,
                },
                "message": "截止提醒已加入知枢，首页与学习摘要会同步显示。",
            }))
        });
        match result {
            Ok(value) => ToolOutput::json(&value),
            Err(err) => ToolOutput::error(format!("创建截止提醒失败：{err}")),
        }
    }

    fn call_tool(&self, name: &str, args: &Value) -> ToolOutput {
        let empty = json!({});
        let args = if args.is_object() { args } else { &empty };
        match name {
            "list_bookshelf" => self.tool_list_bookshelf(args),
            "get_course_context" => self.tool_get_course_context(args),
            "search_notes" => self.tool_search_notes(args),
            "read_note" => self.tool_read_note(args),
            "get_learning_digest" => self.tool_get_learning_digest(args),
            "get_mistakes" => self.tool_get_mistakes(args),
            "list_due_flashcards" => self.tool_list_due_flashcards(args),
            "create_deadline" => self.tool_create_deadline(args),
            "get_pending_study_tasks" => self.tool_get_pending_study_tasks(args),
            "claim_study_task" => self.tool_claim_study_task(args),
            "render_pdf_page" => self.tool_render_pdf_page(args),
            "save_markdown_note" => self.tool_save_markdown_note(args),
            "create_flashcards" => self.tool_create_flashcards(args),
            "complete_study_task" => self.tool_complete_study_task(args),
            "fail_study_task" => self.tool_fail_study_task(args),
            other => ToolOutput::error(format!(
                "未知工具：{other}。可用工具见 tools/list（{}）。",
                MCP_TOOL_NAMES.join(" / ")
            )),
        }
    }

    /// Handles one JSON-RPC message. Returns `None` for notifications.
    pub fn handle_message(&self, message: &Value) -> Option<Value> {
        let method = message.get("method").and_then(Value::as_str);
        let id = message.get("id").cloned();
        let is_notification = id.is_none();
        let Some(method) = method else {
            if is_notification {
                return None;
            }
            return Some(json!({
                "jsonrpc": "2.0",
                "id": id.unwrap_or(Value::Null),
                "error": { "code": -32600, "message": "Invalid Request: missing method" },
            }));
        };
        if method.starts_with("notifications/") || is_notification {
            return None;
        }
        let id = id.unwrap_or(Value::Null);
        let params = message.get("params").cloned().unwrap_or_else(|| json!({}));
        match method {
            "initialize" => {
                let protocol = params
                    .get("protocolVersion")
                    .and_then(Value::as_str)
                    .unwrap_or(DEFAULT_PROTOCOL_VERSION);
                Some(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "protocolVersion": protocol,
                        "capabilities": { "tools": { "listChanged": false } },
                        "serverInfo": {
                            "name": SERVER_NAME,
                            "title": "NoteForge 知枢学习 MCP",
                            "version": env!("CARGO_PKG_VERSION"),
                        },
                        "instructions": self.instructions_text(),
                    },
                }))
            }
            "ping" => Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
            "tools/list" => Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "tools": tool_definitions() },
            })),
            "tools/call" => {
                let name = params.get("name").and_then(Value::as_str).unwrap_or("");
                let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                let output = self.call_tool(name, &args);
                Some(json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": {
                        "content": output.content,
                        "isError": output.is_error,
                    },
                }))
            }
            "resources/list" => Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "resources": [] },
            })),
            "prompts/list" => Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "prompts": [] },
            })),
            "shutdown" => Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
            other => Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Method not found: {other}") },
            })),
        }
    }

    fn instructions_text(&self) -> String {
        let suffix = self
            .db
            .with_conn(|conn| Ok(crate::prompt_templates::instructions_suffix(conn)))
            .unwrap_or_default();
        if suffix.trim().is_empty() {
            INSTRUCTIONS.to_string()
        } else {
            format!("{INSTRUCTIONS}\n\n{suffix}")
        }
    }

    pub fn handle_payload(&self, payload: &Value) -> Option<Value> {
        if let Some(batch) = payload.as_array() {
            let responses: Vec<Value> = batch
                .iter()
                .filter_map(|item| self.handle_message(item))
                .collect();
            if responses.is_empty() {
                None
            } else {
                Some(Value::Array(responses))
            }
        } else {
            self.handle_message(payload)
        }
    }
}

struct ToolOutput {
    content: Vec<Value>,
    is_error: bool,
}

impl ToolOutput {
    fn text(text: impl Into<String>) -> Self {
        Self {
            content: vec![json!({ "type": "text", "text": text.into() })],
            is_error: false,
        }
    }

    fn json(value: &Value) -> Self {
        Self::text(serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string()))
    }

    fn error(message: impl Into<String>) -> Self {
        Self {
            content: vec![json!({ "type": "text", "text": message.into() })],
            is_error: true,
        }
    }
}

fn str_arg(args: &Value, keys: &[&str]) -> Option<String> {
    for key in keys {
        match args.get(*key) {
            Some(Value::String(text)) => {
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
            Some(Value::Number(num)) => return Some(num.to_string()),
            _ => {}
        }
    }
    None
}

fn int_arg(args: &Value, keys: &[&str]) -> Option<i64> {
    for key in keys {
        match args.get(*key) {
            Some(Value::Number(num)) => {
                if let Some(value) = num.as_i64() {
                    return Some(value);
                }
                if let Some(value) = num.as_f64() {
                    return Some(value.round() as i64);
                }
            }
            Some(Value::String(text)) => {
                if let Ok(value) = text.trim().parse::<i64>() {
                    return Some(value);
                }
            }
            _ => {}
        }
    }
    None
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "list_bookshelf",
            "description": "列出知枢的科目文件夹（课程）与文档（PDF / 手写本等）。写回笔记或闪卡时，folder 可以填课程 id 或课程名称。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "include_documents": {
                        "type": "boolean",
                        "description": "是否同时返回文档列表，默认 true"
                    }
                }
            }
        },
        {
            "name": "get_course_context",
            "description": "只读获取某课程（或全部课程）的学情快照：近期笔记标题与类型（分页，默认 12 条）、错题数、薄弱/待复习闪卡（含错误次数与练习次数，分页，默认 20 条）、近 7 天复习活跃度、文档清单。解题、总结闪卡或讲课前优先调用，避免不知道学生学过什么。列表过长时用 note_offset/card_offset 翻页，返回中含 *Total 与 *HasMore。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": {
                        "type": "string",
                        "description": "可选：科目文件夹（课程 id 或名称）；省略则返回全部课程汇总"
                    },
                    "note_limit": { "type": "integer", "description": "可选：近期笔记每页条数（1–50），默认 12" },
                    "note_offset": { "type": "integer", "description": "可选：近期笔记分页偏移，默认 0" },
                    "card_limit": { "type": "integer", "description": "可选：薄弱/待复习闪卡每页条数（1–50），默认 20" },
                    "card_offset": { "type": "integer", "description": "可选：薄弱/待复习闪卡分页偏移，默认 0" }
                }
            }
        },
        {
            "name": "search_notes",
            "description": "只读检索学生已有笔记（FTS5 全文检索），返回匹配的笔记标题、类型、标签与正文片段，用于复用学生自己的符号、定义和错题记录。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": {
                        "type": "string",
                        "description": "检索关键词"
                    },
                    "folder": {
                        "type": "string",
                        "description": "可选：限定科目文件夹（课程 id 或名称）"
                    },
                    "limit": {
                        "type": "integer",
                        "description": "返回条数上限（1–20），默认 8"
                    }
                },
                "required": ["query"]
            }
        },
        {
            "name": "read_note",
            "description": "只读获取单篇笔记的完整 Markdown 正文（配合 get_course_context 或 search_notes 使用）。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "note_id": {
                        "type": "string",
                        "description": "笔记 id"
                    }
                },
                "required": ["note_id"]
            }
        },
        {
            "name": "get_learning_digest",
            "description": "只读汇总学习摘要：各课程笔记 / 错题（含未掌握数与错因 Top）/ 闪卡到期与高频遗忘 / 近 N 天临近 DDL 与考试 / 最近更新笔记。适合周报复盘与考前冲刺计划，不会修改任何数据。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "days": {
                        "type": "integer",
                        "description": "可选：统计窗口天数（1–30），默认 7；用于筛选最近更新的笔记与临近 DDL / 考试"
                    }
                }
            }
        },
        {
            "name": "get_mistakes",
            "description": "只读分页查看学生的错题笔记（noteType=mistake）：标题、错因标签、是否已掌握（关联闪卡全部进入复习状态视为已掌握）与正文摘要。默认只返回未掌握错题；可用 folder 限定课程，limit（1–50，默认 20）与 offset 翻页。配合 read_note 读取完整题干与解答。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": { "type": "string", "description": "可选：科目文件夹（课程 id 或名称）" },
                    "include_mastered": { "type": "boolean", "description": "可选：是否包含已掌握错题，默认 false" },
                    "limit": { "type": "integer", "description": "每页条数（1–50），默认 20" },
                    "offset": { "type": "integer", "description": "可选：分页偏移，默认 0" }
                }
            }
        },
        {
            "name": "list_due_flashcards",
            "description": "只读分页查看当前到期的闪卡（按到期时间从早到晚）：正面/背面摘要、状态、到期时间、错误次数与难度。可用 folder 限定课程，limit（1–50，默认 20）与 offset 翻页。用于考前复习规划或生成变式卡。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": { "type": "string", "description": "可选：科目文件夹（课程 id 或名称）" },
                    "limit": { "type": "integer", "description": "每页条数（1–50），默认 20" },
                    "offset": { "type": "integer", "description": "可选：分页偏移，默认 0" }
                }
            }
        },
        {
            "name": "create_deadline",
            "description": "在知枢里创建一条截止提醒（作业/论文/考试等），会出现在首页与学习摘要中。due_date 格式必须为 YYYY-MM-DD；可选 folder/course 关联课程。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "截止事项名称" },
                    "due_date": { "type": "string", "description": "截止日期，格式 YYYY-MM-DD" },
                    "folder": { "type": "string", "description": "可选：关联的科目文件夹（课程 id 或名称）" }
                },
                "required": ["title", "due_date"]
            }
        },
        {
            "name": "get_pending_study_tasks",
            "description": "只读查看当前可领取的学习任务（pending 或租约已过期的 running），不会占用任务。可传 worker_id 仅筛选分配给自己或未指定目标的任务。要真正开始处理请接着调用 claim_study_task。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "worker_id": { "type": "string", "description": "可选：当前 harness 标识，传入后只返回未指定 targetWorker 或匹配该标识的任务" }
                }
            }
        },
        {
            "name": "claim_study_task",
            "description": "原子领取一条任务并获得租约（默认 900 秒），防止多个 harness 重复处理同一任务。若任务指定了 targetWorker，仅匹配的 worker_id 可领取。可传 task_id 领取指定任务，省略则自动领取最早的可领取任务。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "task_id": { "type": "string", "description": "可选：指定要领取的任务 id；省略则自动取最早可领取任务" },
                    "lease_seconds": { "type": "integer", "description": "可选：租约秒数（30~7200），默认 900（15 分钟）" },
                    "worker_id": { "type": "string", "description": "可选：领取者标识（如 workbuddy / claude-code / gemini-cli / codex），用于匹配 targetWorker 与记录来源" }
                }
            }
        },
        {
            "name": "render_pdf_page",
            "description": "获取某份文档某一页的题目页面截图（image/png）、文字上下文（摘录文字、批注备注）以及本页已有笔记 existingNotes（含 id/title/noteType/updatedAt，用于追问追加或勘误时定位原笔记）。纯文本或弱视觉模型可传 include_image=false 仅取文字，省 Token 也不报错；附带原图 PNG 时默认不返回本机 OCR 文本，避免 OCR 吞字误导公式识别。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "doc_id": { "type": "string", "description": "文档 id（任务里的 sourceDocId）" },
                    "page": { "type": "integer", "description": "页码，从 1 开始" },
                    "task_id": { "type": "string", "description": "可选：任务 id，自动读取任务的 doc_id/page 与任务截图" },
                    "include_image": { "type": "boolean", "description": "可选：是否附带 PNG 图片，默认 true；纯文本模型可传 false" },
                    "include_ocr": { "type": "boolean", "description": "可选：是否附带本机 OCR 文本；include_image=true 且找到截图时默认 false（防止 OCR 误读公式），无图片或显式传 true 时才附带" }
                }
            }
        },
        {
            "name": "save_markdown_note",
            "description": "把解答/整理好的 Markdown 笔记写入知枢笔记库，并关联原 PDF 页码（末尾会自动保留唯一一份「来源：[[doc:<id>#<page>|…]]」，在知枢里点击可跳回原题）。folder 可填课程 id 或名称；带 task_id 时笔记会记到该任务上。支持原地更新：同题追问/补充解答/结合截图写解析请传 note_id + mode=\"append\" 追加到原笔记，勘误修正请传 note_id + mode=\"replace\" 原地覆盖（自动保留修改前历史版本），严禁重复新建总结笔记；仅全新题目才新建。返回值包含 mode（created/appended/replaced）。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": { "type": "string", "description": "科目文件夹（课程 id 或名称）；省略则用任务所属课程（仅新建时生效）" },
                    "title": { "type": "string", "description": "笔记标题；省略则取 Markdown 首行（原地更新时省略则保持原标题）" },
                    "markdown": { "type": "string", "description": "笔记正文（Markdown，可含 LaTeX 公式；append 模式追加到原文末尾，replace 模式替换原文）" },
                    "source_doc_id": { "type": "string", "description": "来源文档 id；省略则用任务的来源文档" },
                    "source_page": { "type": "integer", "description": "来源页码；省略则用任务的来源页码" },
                    "task_id": { "type": "string", "description": "可选：关联的待整理任务 id" },
                    "note_id": { "type": "string", "description": "可选：已有笔记 id（来自 render_pdf_page 的 existingNotes 或 get_course_context / search_notes）。传了才做原地更新；省略则新建笔记" },
                    "mode": { "type": "string", "enum": ["create", "append", "replace"], "description": "可选：写入模式。append=保留原正文并追加本次 markdown（默认，当传了 note_id）；replace=用本次 markdown 原地替换原正文并保留历史快照；create=始终新建笔记（默认，当未传 note_id）。未知值报错" }
                },
                "required": ["markdown"]
            }
        },
        {
            "name": "create_flashcards",
            "description": "批量创建问答闪卡并写入艾宾浩斯（FSRS）复习队列。每张卡包含 front_md（正面/问题）与 back_md（背面/答案），可带 tags；带 task_id 时会关联到任务及其解答笔记。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "folder": { "type": "string", "description": "科目文件夹（课程 id 或名称）；省略则用任务所属课程" },
                    "cards": {
                        "type": "array",
                        "description": "闪卡列表",
                        "items": {
                            "type": "object",
                            "properties": {
                                "front_md": { "type": "string", "description": "正面：问题 / 概念 / 挖空" },
                                "back_md": { "type": "string", "description": "背面：答案 / 解析" },
                                "tags": { "type": "array", "items": { "type": "string" } }
                            },
                            "required": ["front_md", "back_md"]
                        }
                    },
                    "task_id": { "type": "string", "description": "可选：关联的待整理任务 id" }
                },
                "required": ["cards"]
            }
        },
        {
            "name": "complete_study_task",
            "description": "把待整理任务标记为已完成（done），释放租约，可附一句总结。保存完解答笔记与闪卡后调用。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "task_id": { "type": "string", "description": "任务 id" },
                    "summary": { "type": "string", "description": "可选：一句话总结本次整理结果" }
                },
                "required": ["task_id"]
            }
        },
        {
            "name": "fail_study_task",
            "description": "把待整理任务标记为失败（failed）并说明原因，释放租约，例如题目截图看不清或缺少必要信息。",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "task_id": { "type": "string", "description": "任务 id" },
                    "reason": { "type": "string", "description": "失败原因" }
                },
                "required": ["task_id"]
            }
        }
    ])
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn default_data_dir() -> PathBuf {
    if let Ok(raw) = std::env::var("NOTEFORGE_DATA_DIR") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    dirs::data_dir()
        .map(|dir| dir.join("com.noteforge.zhishu"))
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Blocking newline-delimited JSON-RPC loop on stdin/stdout.
pub fn serve_stdio(server: McpServer) {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = io::BufWriter::new(stdout.lock());
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(line) => line,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let response = match serde_json::from_str::<Value>(trimmed) {
            Ok(payload) => server.handle_payload(&payload),
            Err(err) => Some(json!({
                "jsonrpc": "2.0",
                "id": Value::Null,
                "error": { "code": -32700, "message": format!("Parse error: {err}") },
            })),
        };
        if let Some(response) = response {
            let text = serde_json::to_string(&response).unwrap_or_else(|_| "{}".into());
            if writeln!(out, "{text}").is_err() || out.flush().is_err() {
                break;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Streamable HTTP transport (stateless JSON responses + session id header)
// ---------------------------------------------------------------------------

fn tokens_match(expected: &str, provided: &str) -> bool {
    let a = Sha256::digest(expected.as_bytes());
    let b = Sha256::digest(provided.as_bytes());
    a.iter().zip(b.iter()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HttpRole {
    ReadWrite,
    ReadOnly,
}

impl HttpRole {
    pub fn as_str(self) -> &'static str {
        match self {
            HttpRole::ReadWrite => "read_write",
            HttpRole::ReadOnly => "read_only",
        }
    }
}

#[derive(Debug, Clone)]
pub struct HttpAuth {
    pub read_write_token: String,
    pub read_only_token: String,
}

impl HttpAuth {
    /// Legacy single-token setup (read-write only).
    pub fn single(token: String) -> Self {
        Self {
            read_write_token: token,
            read_only_token: String::new(),
        }
    }
}

pub type HttpAuditLog = Arc<Mutex<Vec<crate::models::McpAuditEntry>>>;

pub fn new_audit_log() -> HttpAuditLog {
    Arc::new(Mutex::new(Vec::new()))
}

fn push_audit(log: &HttpAuditLog, remote: &str, role: &str, method: &str, tool: &str, status: &str) {
    let entry = crate::models::McpAuditEntry {
        at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        remote: remote.to_string(),
        role: role.to_string(),
        method: method.to_string(),
        tool: tool.to_string(),
        status: status.to_string(),
    };
    if let Ok(mut guard) = log.lock() {
        guard.push(entry);
        if guard.len() > MAX_AUDIT_ENTRIES {
            let drop_count = guard.len() - MAX_AUDIT_ENTRIES;
            guard.drain(0..drop_count);
        }
    }
}

fn provided_token(headers: &HashMap<String, String>) -> Option<&str> {
    headers
        .get("authorization")
        .and_then(|v| v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")))
        .map(|v| v.trim())
        .or_else(|| headers.get("x-noteforge-token").map(|v| v.trim()))
}

fn authorize_role(headers: &HashMap<String, String>, auth: &HttpAuth) -> Option<HttpRole> {
    if auth.read_write_token.is_empty() {
        return Some(HttpRole::ReadWrite);
    }
    let provided = provided_token(headers)?;
    if tokens_match(&auth.read_write_token, provided) {
        return Some(HttpRole::ReadWrite);
    }
    if !auth.read_only_token.is_empty() && tokens_match(&auth.read_only_token, provided) {
        return Some(HttpRole::ReadOnly);
    }
    None
}

/// Fixed per-minute window, keyed by client IP.
pub type HttpRateWindows = Arc<Mutex<HashMap<String, (Instant, u32)>>>;

pub fn new_rate_windows() -> HttpRateWindows {
    Arc::new(Mutex::new(HashMap::new()))
}

fn rate_limited(windows: &HttpRateWindows, key: &str, limit: u32) -> bool {
    if limit == 0 {
        return false;
    }
    let Ok(mut guard) = windows.lock() else {
        return false;
    };
    let now = Instant::now();
    let entry = guard.entry(key.to_string()).or_insert((now, 0));
    if now.duration_since(entry.0) >= Duration::from_secs(60) {
        entry.0 = now;
        entry.1 = 0;
    }
    entry.1 = entry.1.saturating_add(1);
    entry.1 > limit
}

fn payload_rpc_summary(payload: &Value) -> (String, String, bool) {
    let items: Vec<&Value> = match payload.as_array() {
        Some(list) => list.iter().collect(),
        None => vec![payload],
    };
    let mut methods: Vec<String> = Vec::new();
    let mut tools: Vec<String> = Vec::new();
    let mut calls_write = false;
    for item in items {
        let method = item.get("method").and_then(Value::as_str).unwrap_or("").to_string();
        if method == "tools/call" {
            if let Some(name) = item
                .get("params")
                .and_then(|p| p.get("name"))
                .and_then(Value::as_str)
            {
                tools.push(name.to_string());
                if tool_is_write(name) {
                    calls_write = true;
                }
            }
        }
        if !method.is_empty() && !methods.contains(&method) {
            methods.push(method);
        }
    }
    (methods.join(","), tools.join(","), calls_write)
}

fn http_response(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    body: &[u8],
    content_type: &str,
    extra_headers: &[(&str, &str)],
) -> io::Result<()> {
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: POST, GET, DELETE, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, Authorization, Mcp-Session-Id, X-NoteForge-Token\r\nAccess-Control-Expose-Headers: Mcp-Session-Id\r\n",
        body.len()
    );
    for (k, v) in extra_headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    if !body.is_empty() {
        stream.write_all(body)?;
    }
    stream.flush()
}

fn http_json(stream: &mut TcpStream, status: u16, reason: &str, value: &Value, extra: &[(&str, &str)]) -> io::Result<()> {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    http_response(stream, status, reason, &body, "application/json", extra)
}

fn read_chunked_body(reader: &mut BufReader<TcpStream>) -> io::Result<Option<Vec<u8>>> {
    let mut out = Vec::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 {
            return Ok(None);
        }
        let size_hex = line.trim().split(';').next().unwrap_or("0").trim();
        let Ok(size) = usize::from_str_radix(size_hex, 16) else {
            return Ok(None);
        };
        if size == 0 {
            // consume trailing CRLF / trailers until blank line
            loop {
                let mut tail = String::new();
                if reader.read_line(&mut tail)? == 0 || tail == "\r\n" || tail == "\n" {
                    break;
                }
            }
            return Ok(Some(out));
        }
        if out.len() + size > MAX_HTTP_BODY {
            return Ok(None);
        }
        let mut buf = vec![0u8; size];
        reader.read_exact(&mut buf)?;
        out.extend_from_slice(&buf);
        let mut crlf = [0u8; 2];
        reader.read_exact(&mut crlf)?;
    }
}

fn handle_http_client(
    stream: TcpStream,
    peer: String,
    server: Arc<McpServer>,
    auth: HttpAuth,
    rate_windows: HttpRateWindows,
    rate_limit: u32,
    audit: HttpAuditLog,
) {
    let mut stream = stream;
    // Windows Winsock inherits non-blocking mode from the listening socket;
    // switch accepted client sockets back to blocking so read_line/read_exact
    // don't fail immediately with WSAEWOULDBLOCK before network bytes arrive.
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(60)));
    let Ok(cloned) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(cloned);

    let mut request_line = String::new();
    match reader.read_line(&mut request_line) {
        Ok(0) | Err(_) => return,
        Ok(_) => {}
    }
    if request_line.len() > 16 * 1024 {
        let _ = http_json(&mut stream, 431, "Request Header Fields Too Large", &json!({"error":"header too large"}), &[]);
        return;
    }
    let mut parts = request_line.trim().split_whitespace();
    let method = parts.next().unwrap_or("").to_ascii_uppercase();
    let target = parts.next().unwrap_or("/").to_string();

    let mut headers: HashMap<String, String> = HashMap::new();
    let mut header_bytes = 0usize;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => return,
            Ok(n) => {
                header_bytes += n;
                if header_bytes > MAX_HTTP_HEADERS {
                    let _ = http_json(&mut stream, 431, "Request Header Fields Too Large", &json!({"error":"headers too large"}), &[]);
                    return;
                }
            }
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }

    let raw_path = target.split(['?', '#']).next().unwrap_or("/");
    let path_ok = matches!(raw_path, "/mcp" | "/mcp/" | "/");

    if method == "OPTIONS" {
        let _ = http_response(&mut stream, 204, "No Content", b"", "application/json", &[("Allow", "POST, GET, DELETE, OPTIONS")]);
        return;
    }
    if !path_ok {
        let _ = http_json(&mut stream, 404, "Not Found", &json!({"error":"MCP endpoint is /mcp"}), &[]);
        return;
    }
    if method != "OPTIONS" && rate_limited(&rate_windows, &peer, rate_limit) {
        push_audit(&audit, &peer, "unknown", &method, "", "rate_limited");
        let _ = http_json(
            &mut stream,
            429,
            "Too Many Requests",
            &json!({"error":"rate limit exceeded","retryAfterSeconds":60}),
            &[("Retry-After", "60")],
        );
        return;
    }
    let Some(role) = authorize_role(&headers, &auth) else {
        push_audit(&audit, &peer, "anonymous", &method, "", "unauthorized");
        let _ = http_json(&mut stream, 401, "Unauthorized", &json!({"error":"invalid or missing bearer token"}), &[("WWW-Authenticate", "Bearer")]);
        return;
    };

    match method.as_str() {
        "GET" => {
            // Stateless server: no standalone SSE channel offered (405 is explicitly
            // allowed by the Streamable HTTP spec; clients fall back to POST-only).
            push_audit(&audit, &peer, role.as_str(), "GET", "", "ok");
            let _ = http_json(&mut stream, 405, "Method Not Allowed", &json!({"error":"standalone SSE not supported; use POST"}), &[("Allow", "POST, DELETE, OPTIONS")]);
        }
        "DELETE" => {
            push_audit(&audit, &peer, role.as_str(), "DELETE", "", "ok");
            let _ = http_json(&mut stream, 200, "OK", &json!({"ok":true}), &[]);
        }
        "POST" => {
            let content_length: usize = headers
                .get("content-length")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(0);
            let chunked = headers
                .get("transfer-encoding")
                .map(|v| v.to_ascii_lowercase().contains("chunked"))
                .unwrap_or(false);
            if content_length > MAX_HTTP_BODY {
                let _ = http_json(&mut stream, 413, "Payload Too Large", &json!({"error":"body too large"}), &[]);
                return;
            }
            if headers
                .get("expect")
                .map(|v| v.to_ascii_lowercase().contains("100-continue"))
                .unwrap_or(false)
            {
                let _ = stream.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
                let _ = stream.flush();
            }
            let body: Option<Vec<u8>> = if chunked {
                read_chunked_body(&mut reader).unwrap_or(None)
            } else if content_length > 0 {
                let mut buf = vec![0u8; content_length];
                reader.read_exact(&mut buf).ok().map(|_| buf)
            } else {
                Some(Vec::new())
            };
            let Some(bytes) = body else {
                let _ = http_json(&mut stream, 400, "Bad Request", &json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"invalid body"}}), &[]);
                return;
            };
            let payload: Value = match serde_json::from_slice(&bytes) {
                Ok(v) => v,
                Err(err) => {
                    let _ = http_json(&mut stream, 400, "Bad Request", &json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":format!("Parse error: {err}")}}), &[]);
                    return;
                }
            };
            let session_id = headers
                .get("mcp-session-id")
                .cloned()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
            let (rpc_method, tool_names, calls_write) = payload_rpc_summary(&payload);
            if role == HttpRole::ReadOnly && calls_write {
                push_audit(&audit, &peer, role.as_str(), &rpc_method, &tool_names, "denied");
                let id = payload
                    .get("id")
                    .cloned()
                    .or_else(|| {
                        payload
                            .as_array()
                            .and_then(|items| items.iter().find_map(|item| item.get("id").cloned()))
                    })
                    .unwrap_or(Value::Null);
                let response = json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": {
                        "code": -32001,
                        "message": format!("只读 Token 不能调用写工具：{}（请使用读写 Token）", tool_names),
                    },
                });
                let _ = http_json(&mut stream, 200, "OK", &response, &[("Mcp-Session-Id", session_id.as_str())]);
                return;
            }
            match server.handle_payload(&payload) {
                None => {
                    push_audit(&audit, &peer, role.as_str(), &rpc_method, &tool_names, "ok");
                    let _ = http_response(&mut stream, 202, "Accepted", b"", "application/json", &[("Mcp-Session-Id", session_id.as_str())]);
                }
                Some(response) => {
                    push_audit(&audit, &peer, role.as_str(), &rpc_method, &tool_names, "ok");
                    let _ = http_json(&mut stream, 200, "OK", &response, &[("Mcp-Session-Id", session_id.as_str())]);
                }
            }
        }
        _ => {
            let _ = http_json(&mut stream, 405, "Method Not Allowed", &json!({"error":"method not allowed"}), &[("Allow", "POST, GET, DELETE, OPTIONS")]);
        }
    }
}

/// Runs the Streamable HTTP server until `stop` is set to true.
/// Legacy entry point: single read-write token, default rate limit, fresh audit log.
pub fn serve_http(
    server: Arc<McpServer>,
    listener: TcpListener,
    token: String,
    stop: Arc<AtomicBool>,
) -> io::Result<()> {
    serve_http_with(
        server,
        listener,
        HttpAuth::single(token),
        stop,
        DEFAULT_RATE_LIMIT_PER_MIN,
        new_audit_log(),
    )
}

/// Streamable HTTP server with token role grading, per-IP rate limiting and an
/// in-memory audit log shared with the caller.
pub fn serve_http_with(
    server: Arc<McpServer>,
    listener: TcpListener,
    auth: HttpAuth,
    stop: Arc<AtomicBool>,
    rate_limit_per_min: u32,
    audit: HttpAuditLog,
) -> io::Result<()> {
    let rate_windows = new_rate_windows();
    listener.set_nonblocking(true)?;
    while !stop.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((stream, addr)) => {
                let srv = Arc::clone(&server);
                let auth = auth.clone();
                let windows = Arc::clone(&rate_windows);
                let audit = Arc::clone(&audit);
                let peer = addr.ip().to_string();
                thread::spawn(move || {
                    handle_http_client(stream, peer, srv, auth, windows, rate_limit_per_min, audit)
                });
            }
            Err(ref err) if err.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(25));
            }
            Err(err) => return Err(err),
        }
    }
    Ok(())
}

/// Convenience helper used by tests and tools: sends one JSON-RPC POST to a
/// Streamable HTTP MCP endpoint and returns `(status, session_id, body)`.
pub fn http_post_rpc(addr: &str, path: &str, token: &str, session: Option<&str>, payload: &Value) -> io::Result<(u16, Option<String>, String)> {
    let body = serde_json::to_vec(payload)?;
    let mut stream = TcpStream::connect(addr)?;
    stream.set_read_timeout(Some(Duration::from_secs(15)))?;
    stream.set_write_timeout(Some(Duration::from_secs(15)))?;
    let mut req = format!(
        "POST {path} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nAccept: application/json, text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    if !token.is_empty() {
        req.push_str(&format!("Authorization: Bearer {token}\r\n"));
    }
    if let Some(s) = session {
        req.push_str(&format!("Mcp-Session-Id: {s}\r\n"));
    }
    req.push_str("\r\n");
    stream.write_all(req.as_bytes())?;
    stream.write_all(&body)?;
    stream.flush()?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw)?;
    let text = String::from_utf8_lossy(&raw).to_string();
    let (head, body_str) = text.split_once("\r\n\r\n").unwrap_or((text.as_str(), ""));
    let mut lines = head.lines();
    let status = lines
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    let mut sid = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.eq_ignore_ascii_case("mcp-session-id") {
                sid = Some(v.trim().to_string());
            }
        }
    }
    Ok((status, sid, body_str.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::CreateCourseInput;

    fn test_server() -> McpServer {
        McpServer::from_connection(
            Database::open_in_memory().expect("in-memory db"),
            std::env::temp_dir().join("noteforge-mcp-test"),
        )
    }

    fn seed_course(server: &McpServer, name: &str) -> String {
        server
            .db
            .with_conn(|conn| {
                let course = repo::create_course(
                    conn,
                    &CreateCourseInput {
                        name: name.into(),
                        semester: "2026 秋".into(),
                        color: None,
                        status: None,
                        exam_date: None,
                    },
                )?;
                Ok(course.id)
            })
            .expect("create course")
    }

    fn call(server: &McpServer, name: &str, args: Value) -> (Value, bool) {
        let response = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": { "name": name, "arguments": args },
            }))
            .expect("response");
        let result = response.get("result").cloned().expect("result");
        let is_error = result.get("isError").and_then(Value::as_bool).unwrap_or(false);
        let text = result
            .get("content")
            .and_then(Value::as_array)
            .and_then(|items| items.iter().find(|item| item["type"] == "text"))
            .and_then(|item| item.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        (serde_json::from_str(&text).unwrap_or(Value::String(text)), is_error)
    }

    #[test]
    fn initialize_and_list_tools() {
        let server = test_server();
        let init = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "t" } },
            }))
            .unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(init["result"]["serverInfo"]["name"], SERVER_NAME);
        assert!(server
            .handle_message(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
            .is_none());
        let list = server
            .handle_message(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .unwrap();
        let names: Vec<&str> = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect();
        for expected in MCP_TOOL_NAMES {
            assert!(names.contains(expected), "missing tool {expected}");
        }
        let unknown = server
            .handle_message(&json!({ "jsonrpc": "2.0", "id": 3, "method": "nope" }))
            .unwrap();
        assert_eq!(unknown["error"]["code"], -32601);
    }

    #[test]
    fn claim_flow_prevents_two_clients_from_taking_same_task() {
        let server = test_server();
        let course_id = seed_course(&server, "高等数学");
        let task_id = server
            .db
            .with_conn(|conn| {
                let task = harness::create_task(
                    conn,
                    &crate::models::CreateHarnessTaskInput {
                        course_id: Some(course_id.clone()),
                        title: "求极限".into(),
                        question_md: "求 lim_{x→0} sin x / x".into(),
                        ..Default::default()
                    },
                )?;
                Ok(task.id)
            })
            .unwrap();

        // Listing does not claim.
        let (tasks, is_error) = call(&server, "get_pending_study_tasks", json!({}));
        assert!(!is_error, "{tasks}");
        assert_eq!(tasks["count"], 1);
        assert_eq!(tasks["tasks"][0]["status"], "pending");

        // First claim wins, second claim of the same task fails with isError.
        let (c1, err1) = call(&server, "claim_study_task", json!({ "task_id": task_id, "worker_id": "cli-a" }));
        assert!(!err1, "{c1}");
        assert_eq!(c1["claimed"], true);
        assert_eq!(c1["task"]["status"], "running");

        let (_, err2) = call(&server, "claim_study_task", json!({ "task_id": task_id, "worker_id": "cli-b" }));
        assert!(err2, "second claim must fail while lease is active");

        let (tasks_after, _) = call(&server, "get_pending_study_tasks", json!({}));
        assert_eq!(tasks_after["count"], 0);

        let (saved, is_error) = call(
            &server,
            "save_markdown_note",
            json!({ "folder": "高等数学", "title": "重要极限", "markdown": "## 解答\n\n极限为 1。", "task_id": task_id }),
        );
        assert!(!is_error, "{saved}");
        let (cards, is_error) = call(
            &server,
            "create_flashcards",
            json!({
                "task_id": task_id,
                "cards": [{ "front": "lim sin x / x = ?", "back": "1", "tags": ["极限"] }]
            }),
        );
        assert!(!is_error, "{cards}");
        assert_eq!(cards["count"], 1);

        let (done, is_error) = call(
            &server,
            "complete_study_task",
            json!({ "task_id": task_id, "summary": "已整理 1 张闪卡" }),
        );
        assert!(!is_error, "{done}");
        assert_eq!(done["task"]["status"], "done");
        assert_eq!(done["task"]["cardsCreated"], 1);
    }

    #[test]
    fn render_page_without_capture_returns_text_context() {
        let server = test_server();
        let course_id = seed_course(&server, "线性代数");
        let doc_id = server
            .db
            .with_conn(|conn| {
                let doc = documents::create_document(
                    conn,
                    &crate::models::CreateDocumentInput {
                        course_id,
                        title: "教材".into(),
                        file_path: "C:/tmp/none.pdf".into(),
                        file_type: Some("pdf".into()),
                        page_count: Some(20),
                    },
                )?;
                Ok(doc.id)
            })
            .unwrap();
        let response = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": { "name": "render_pdf_page", "arguments": { "doc_id": doc_id, "page": 3 } },
            }))
            .unwrap();
        let content = response["result"]["content"].as_array().unwrap();
        assert!(content.iter().all(|item| item["type"] == "text"));
        let context: Value = serde_json::from_str(content[0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(context["hasCapture"], false);
        assert_eq!(context["page"], 3);
        assert_eq!(context["pageCount"], 20);
    }

    #[test]
    fn save_markdown_note_returns_mode_for_append_and_replace() {
        let server = test_server();
        let _course_id = seed_course(&server, "高等数学");
        let (created, is_error) = call(
            &server,
            "save_markdown_note",
            json!({ "folder": "高等数学", "title": "第 5 页", "markdown": "初版答案" }),
        );
        assert!(!is_error, "{created}");
        assert_eq!(created["mode"], "created");
        let note_id = created["note"]["id"].as_str().unwrap().to_string();

        // camelCase noteId + omitted mode -> append
        let (appended, is_error) = call(
            &server,
            "save_markdown_note",
            json!({ "noteId": note_id, "markdown": "追问补充" }),
        );
        assert!(!is_error, "{appended}");
        assert_eq!(appended["mode"], "appended");
        assert_eq!(appended["note"]["id"], note_id);

        let (replaced, is_error) = call(
            &server,
            "save_markdown_note",
            json!({ "note_id": note_id, "mode": "replace", "markdown": "勘误答案" }),
        );
        assert!(!is_error, "{replaced}");
        assert_eq!(replaced["mode"], "replaced");
        assert_eq!(replaced["note"]["id"], note_id);

        let (_, is_error) = call(
            &server,
            "save_markdown_note",
            json!({ "note_id": note_id, "mode": "unknown", "markdown": "正文" }),
        );
        assert!(is_error);
    }

    #[test]
    fn render_pdf_page_exposes_existing_notes_and_skips_ocr_with_image() {
        let server = test_server();
        let course_id = seed_course(&server, "线性代数");
        // 1x1 transparent PNG
        let png_bytes = base64::engine::general_purpose::STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==")
            .unwrap();
        let capture_path = std::env::temp_dir().join(format!(
            "noteforge-mcp-render-{}.png",
            std::process::id()
        ));
        std::fs::write(&capture_path, &png_bytes).unwrap();

        let (doc_id, task_id) = server
            .db
            .with_conn(|conn| {
                let doc = documents::create_document(
                    conn,
                    &crate::models::CreateDocumentInput {
                        course_id: course_id.clone(),
                        title: "线代讲义".into(),
                        file_path: "C:/tmp/la.pdf".into(),
                        file_type: Some("pdf".into()),
                        page_count: Some(20),
                    },
                )?;
                let task = harness::create_task(
                    conn,
                    &crate::models::CreateHarnessTaskInput {
                        course_id: Some(course_id.clone()),
                        title: "矩阵题".into(),
                        question_md: String::new(),
                        source_doc_id: Some(doc.id.clone()),
                        source_page: Some(4),
                        capture_path: Some(capture_path.to_string_lossy().to_string()),
                        ..Default::default()
                    },
                )?;
                Ok((doc.id, task.id))
            })
            .unwrap();
        let note = server
            .db
            .with_conn(|conn| {
                repo::create_note(
                    conn,
                    &crate::models::CreateNoteInput {
                        course_id,
                        title: "线代讲义 · p.4 截图".into(),
                        content_md: "![截图](noteforge-clip://clip-4.png)".into(),
                        note_type: Some("note".into()),
                        tags: None,
                        document_id: Some(doc_id),
                        parent_id: None,
                    },
                )
            })
            .unwrap();

        let response = server
            .handle_message(&json!({
                "jsonrpc": "2.0",
                "id": 11,
                "method": "tools/call",
                "params": { "name": "render_pdf_page", "arguments": { "task_id": task_id } },
            }))
            .unwrap();
        let content = response["result"]["content"].as_array().unwrap();
        assert!(content.iter().any(|item| item["type"] == "image"));
        let ctx: Value = serde_json::from_str(content.iter().find(|item| item["type"] == "text").unwrap()["text"].as_str().unwrap()).unwrap();
        assert_eq!(ctx["hasCapture"], true);
        assert_eq!(ctx["existingNotes"].as_array().unwrap().len(), 1);
        assert_eq!(ctx["existingNotes"][0]["id"], note.id);
        assert_eq!(ctx["existingNotes"][0]["noteType"], "note");
        assert!(ctx["ocrText"].is_null());
        assert!(ctx["captureHint"].as_str().unwrap().contains("必须直接从原图 PNG 逐项核对"));

        // Explicit include_ocr=true re-enables OCR text even with the image attached.
        let (ctx2, is_error) = call(
            &server,
            "render_pdf_page",
            json!({ "task_id": task_id, "include_ocr": true }),
        );
        assert!(!is_error, "{ctx2}");
        assert!(ctx2["captureHint"].as_str().unwrap().contains("附带本机 ocrText"));

        let _ = std::fs::remove_file(&capture_path);
    }

    #[test]
    fn learning_digest_tool_summarizes_courses_mistakes_flashcards_and_deadlines() {
        let server = test_server();
        let course_id = seed_course(&server, "高等数学");
        let note_id = server
            .db
            .with_conn(|conn| {
                let note = repo::create_note(
                    conn,
                    &crate::models::CreateNoteInput {
                        course_id: course_id.clone(),
                        title: "极限错题".into(),
                        content_md: "## 题干\n\n求极限".into(),
                        note_type: Some("mistake".into()),
                        tags: Some(vec!["错因：概念不清".into()]),
                        document_id: None,
                        parent_id: None,
                    },
                )?;
                flashcards::create_flashcard(
                    conn,
                    &crate::models::CreateFlashcardInput {
                        course_id: course_id.clone(),
                        note_id: Some(note.id.clone()),
                        excerpt_id: None,
                        front_md: "求极限".into(),
                        back_md: "用等价无穷小".into(),
                        source_type: None,
                        tags: None,
                    },
                )?;
                let due_date = (chrono::Utc::now().date_naive() + chrono::Duration::days(2))
                    .format("%Y-%m-%d")
                    .to_string();
                deadlines::create_deadline(
                    conn,
                    &crate::models::CreateDeadlineInput {
                        title: "高数期中".into(),
                        due_date,
                        course_id: Some(course_id.clone()),
                    },
                )?;
                Ok(note.id)
            })
            .expect("seed digest data");
        assert!(!note_id.is_empty());

        let (digest, is_error) = call(&server, "get_learning_digest", json!({ "days": 7 }));
        assert!(!is_error, "{digest}");
        assert_eq!(digest["windowDays"], 7);
        assert_eq!(digest["courses"][0]["name"], "高等数学");
        assert_eq!(digest["courses"][0]["mistakeCount"], 1);
        assert_eq!(digest["courses"][0]["unmasteredMistakeCount"], 1);
        assert_eq!(digest["mistakes"]["total"], 1);
        assert_eq!(digest["mistakes"]["unmastered"], 1);
        assert_eq!(digest["mistakes"]["topReasons"][0]["reason"], "概念不清");
        assert_eq!(digest["flashcards"]["total"], 1);
        assert_eq!(digest["deadlines"]["upcoming"][0]["title"], "高数期中");
        assert_eq!(digest["recentNotes"][0]["title"], "极限错题");
    }

    #[test]
    fn mistakes_due_flashcards_deadline_and_pagination_tools() {
        let server = test_server();
        let course_id = seed_course(&server, "线性代数");
        server
            .db
            .with_conn(|conn| {
                let mistake = repo::create_note(
                    conn,
                    &crate::models::CreateNoteInput {
                        course_id: course_id.clone(),
                        title: "特征值错题".into(),
                        content_md: "## 题干\n\n求特征值".into(),
                        note_type: Some("mistake".into()),
                        tags: Some(vec!["错因：计算失误".into()]),
                        document_id: None,
                        parent_id: None,
                    },
                )?;
                for i in 0..2 {
                    repo::create_note(
                        conn,
                        &crate::models::CreateNoteInput {
                            course_id: course_id.clone(),
                            title: format!("笔记 {i}"),
                            content_md: "普通笔记".into(),
                            note_type: Some("note".into()),
                            tags: None,
                            document_id: None,
                            parent_id: None,
                        },
                    )?;
                }
                flashcards::create_flashcard(
                    conn,
                    &crate::models::CreateFlashcardInput {
                        course_id: course_id.clone(),
                        note_id: Some(mistake.id.clone()),
                        excerpt_id: None,
                        front_md: "特征值怎么求".into(),
                        back_md: "解特征方程".into(),
                        source_type: None,
                        tags: None,
                    },
                )?;
                Ok(())
            })
            .expect("seed study data");

        let (mistakes, err) = call(&server, "get_mistakes", json!({ "folder": "线性代数", "limit": 1 }));
        assert!(!err, "{mistakes}");
        assert_eq!(mistakes["total"], 1);
        assert_eq!(mistakes["hasMore"], false);
        assert_eq!(mistakes["mistakes"][0]["title"], "特征值错题");
        assert_eq!(mistakes["mistakes"][0]["reasons"][0], "计算失误");
        assert_eq!(mistakes["mistakes"][0]["mastered"], false);

        let (cards, err) = call(&server, "list_due_flashcards", json!({ "folder": "线性代数", "limit": 1 }));
        assert!(!err, "{cards}");
        assert!(cards["total"].as_i64().unwrap() >= 1);
        assert_eq!(cards["flashcards"][0]["front"], "特征值怎么求");
        assert_eq!(cards["flashcards"].as_array().unwrap().len(), 1);

        // Course context pagination reports totals and hasMore.
        let (ctx, err) = call(&server, "get_course_context", json!({ "folder": "线性代数", "note_limit": 1, "note_offset": 1 }));
        assert!(!err, "{ctx}");
        assert_eq!(ctx["recentNotesTotal"], 3);
        assert_eq!(ctx["recentNotes"].as_array().unwrap().len(), 1);
        assert_eq!(ctx["recentNotesHasMore"], true);
        assert!(ctx["weakOrDueFlashcardsTotal"].as_i64().unwrap() >= 1);

        // create_deadline validates date and writes a real deadline.
        let (_, bad) = call(&server, "create_deadline", json!({ "title": "线代作业", "due_date": "2027/01/05" }));
        assert!(bad);
        let (created, err) = call(&server, "create_deadline", json!({ "title": "线代作业", "due_date": "2027-01-05", "folder": "线性代数" }));
        assert!(!err, "{created}");
        assert_eq!(created["ok"], true);
        assert_eq!(created["deadline"]["title"], "线代作业");
        assert_eq!(created["deadline"]["courseId"], course_id);
    }

    #[test]
    fn errors_are_reported_as_tool_errors() {
        let server = test_server();
        let (_, is_error) = call(&server, "save_markdown_note", json!({ "markdown": "  " }));
        assert!(is_error);
        let (_, is_error) = call(&server, "create_flashcards", json!({ "cards": [] }));
        assert!(is_error);
        let (_, is_error) = call(&server, "render_pdf_page", json!({}));
        assert!(is_error);
        let (_, is_error) = call(&server, "complete_study_task", json!({ "task_id": "missing" }));
        assert!(is_error);
        let (_, is_error) = call(&server, "no_such_tool", json!({}));
        assert!(is_error);
    }

    #[test]
    fn http_readonly_token_write_denied_rate_limit_and_audit() {
        let db = Database::open_in_memory().unwrap();
        let server = Arc::new(McpServer::from_connection(db, std::env::temp_dir()));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let stop = Arc::new(AtomicBool::new(false));
        let audit = new_audit_log();
        let auth = HttpAuth {
            read_write_token: "rw-secret".into(),
            read_only_token: "ro-secret".into(),
        };
        let handle = {
            let stop = Arc::clone(&stop);
            let audit = Arc::clone(&audit);
            thread::spawn(move || serve_http_with(server, listener, auth, stop, 5, audit).unwrap())
        };

        // 1) Wrong token -> 401 and audited.
        let ping = json!({"jsonrpc":"2.0","id":1,"method":"ping"});
        let (code, _, _) = http_post_rpc(&addr, "/mcp", "wrong-token", None, &ping).unwrap();
        assert_eq!(code, 401);

        // 2) Read-only token can call read tools.
        let read_call = json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_bookshelf","arguments":{}}});
        let (code, _, body) = http_post_rpc(&addr, "/mcp", "ro-secret", None, &read_call).unwrap();
        assert_eq!(code, 200);
        let parsed: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["result"]["isError"], false);

        // 3) Read-only token cannot call write tools.
        let write_call = json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_deadline","arguments":{"title":"线代作业","due_date":"2027-01-05"}}});
        let (code, _, body) = http_post_rpc(&addr, "/mcp", "ro-secret", None, &write_call).unwrap();
        assert_eq!(code, 200);
        let parsed: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["error"]["code"], -32001);
        assert!(parsed["error"]["message"].as_str().unwrap().contains("只读 Token"));

        // 4) Read-write token can call the same write tool.
        let (code, _, body) = http_post_rpc(&addr, "/mcp", "rw-secret", None, &write_call).unwrap();
        assert_eq!(code, 200);
        let parsed: Value = serde_json::from_str(&body).unwrap();
        assert!(parsed.get("result").is_some(), "{parsed}");

        // 5) Fifth request in the minute is allowed, sixth hits the rate limit.
        let (code, _, _) = http_post_rpc(&addr, "/mcp", "rw-secret", None, &ping).unwrap();
        assert_eq!(code, 200);
        let (code, _, body) = http_post_rpc(&addr, "/mcp", "rw-secret", None, &ping).unwrap();
        assert_eq!(code, 429);
        assert!(body.contains("rate limit exceeded"));

        let entries = audit.lock().unwrap().clone();
        assert!(entries.iter().any(|e| e.status == "unauthorized"));
        assert!(entries
            .iter()
            .any(|e| e.status == "denied" && e.role == "read_only" && e.tool == "create_deadline"));
        assert!(entries.iter().any(|e| e.status == "ok" && e.role == "read_only" && e.tool == "list_bookshelf"));
        assert!(entries.iter().any(|e| e.status == "ok" && e.role == "read_write" && e.tool == "create_deadline"));
        assert!(entries.iter().any(|e| e.status == "rate_limited"));
        assert!(entries.len() <= MAX_AUDIT_ENTRIES);

        stop.store(true, Ordering::SeqCst);
        handle.join().unwrap();
    }

    #[test]
    fn streamable_http_roundtrip_auth_notifications_and_session() {
        let db = Database::open_in_memory().unwrap();
        let server = Arc::new(McpServer::from_connection(db, std::env::temp_dir()));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap().to_string();
        let stop = Arc::new(AtomicBool::new(false));
        let stop2 = Arc::clone(&stop);
        let handle = thread::spawn(move || serve_http(server, listener, "secret-token".into(), stop2).unwrap());

        // Missing token -> 401.
        let (code, _, _) = http_post_rpc(&addr, "/mcp", "", None, &json!({"jsonrpc":"2.0","id":1,"method":"ping"})).unwrap();
        assert_eq!(code, 401);

        // Initialize -> 200 + session id.
        let init = json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}});
        let (code, sid, body) = http_post_rpc(&addr, "/mcp", "secret-token", None, &init).unwrap();
        assert_eq!(code, 200);
        assert!(sid.is_some());
        let parsed: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["result"]["serverInfo"]["name"], SERVER_NAME);
        let sid_str = sid.clone().unwrap();

        // Notification -> 202.
        let note = json!({"jsonrpc":"2.0","method":"notifications/initialized"});
        let (ncode, _, nbody) = http_post_rpc(&addr, "/mcp", "secret-token", Some(&sid_str), &note).unwrap();
        assert_eq!(ncode, 202);
        assert!(nbody.is_empty());

        // GET standalone SSE -> 405 allowed by spec.
        {
            use std::io::Read as _;
            let mut s = TcpStream::connect(&addr).unwrap();
            s.write_all(b"GET /mcp HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer secret-token\r\nConnection: close\r\n\r\n").unwrap();
            let mut buf = String::new();
            s.read_to_string(&mut buf).unwrap();
            assert!(buf.starts_with("HTTP/1.1 405"), "{buf}");
        }

        stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(&addr);
        handle.join().unwrap();
    }
}
