//! NoteForge Study MCP Server CLI.
//!
//! Default mode is stdio (newline-delimited JSON-RPC 2.0) launched by a local
//! MCP host (WorkBuddy, DeepSeek Harness, Claude Desktop, Gemini CLI, …).
//!
//! With `--http` it runs a Streamable HTTP endpoint (`POST /mcp`) with Bearer
//! token authentication so remote harnesses on other machines can connect.

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::net::{IpAddr, TcpListener};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::atomic::AtomicBool;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::Arc;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use noteforge_lib::db::Database;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use noteforge_lib::mcp_server::{default_data_dir, serve_http, serve_stdio, McpServer};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn print_help() {
    println!(
        "noteforge-mcp {} — NoteForge（知枢）学习 MCP 服务\n\n\
用法：\n  noteforge-mcp [选项]\n\n\
模式：默认 stdio（由 MCP 宿主拉起）。加 --http 开启 Streamable HTTP 服务。\n\n\
HTTP 选项：\n  --http               启动 Streamable HTTP 服务（端点 /mcp）\n  --port <端口>        监听端口，默认 8766\n  --bind <地址>        绑定地址，默认 127.0.0.1（仅本机）；0.0.0.0 允许局域网连接（必须带 token）\n  --token <密钥>       Bearer 鉴权 token，也可用环境变量 NOTEFORGE_MCP_TOKEN\n\n\
通用环境变量：\n  NOTEFORGE_DATA_DIR   知枢数据目录（默认 %APPDATA%\\com.noteforge.zhishu）\n\n\
工具：\n  list_bookshelf            列出科目文件夹（课程）与文档\n  get_pending_study_tasks   只读查看可领取任务\n  claim_study_task          原子领取任务（带租约，防重复处理）\n  render_pdf_page           获取题目页面截图与文字上下文\n  save_markdown_note        写回解答笔记并关联原 PDF 页码\n  create_flashcards         批量创建问答闪卡\n  complete_study_task       标记任务完成\n  fail_study_task           标记任务失败",
        env!("CARGO_PKG_VERSION")
    );
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn arg_value(args: &[String], flag: &str) -> Option<String> {
    args.iter()
        .position(|a| a == flag)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        print_help();
        return;
    }
    if args.iter().any(|arg| arg == "--version" || arg == "-V") {
        println!("noteforge-mcp {}", env!("CARGO_PKG_VERSION"));
        return;
    }

    let data_dir = default_data_dir();
    let db_path = data_dir.join("noteforge.db");
    let db = match Database::open(&db_path) {
        Ok(db) => db,
        Err(err) => {
            eprintln!(
                "[noteforge-mcp] 无法打开知枢数据库 {}：{err}",
                db_path.display()
            );
            std::process::exit(1);
        }
    };

    if args.iter().any(|a| a == "--http") {
        let bind_raw = arg_value(&args, "--bind").unwrap_or_else(|| "127.0.0.1".to_string());
        let bind_ip: IpAddr = match bind_raw.parse() {
            Ok(ip) => ip,
            Err(_) => {
                eprintln!("[noteforge-mcp] 无效的 --bind 地址：{bind_raw}");
                std::process::exit(2);
            }
        };
        let port: u16 = arg_value(&args, "--port")
            .and_then(|v| v.parse().ok())
            .unwrap_or(8766);
        let token = arg_value(&args, "--token")
            .or_else(|| std::env::var("NOTEFORGE_MCP_TOKEN").ok())
            .unwrap_or_default()
            .trim()
            .to_string();
        if !bind_ip.is_loopback() && token.is_empty() {
            eprintln!(
                "[noteforge-mcp] 出于安全考虑，绑定非本机地址（{bind_ip}）时必须通过 --token 或 NOTEFORGE_MCP_TOKEN 设置鉴权 token"
            );
            std::process::exit(2);
        }
        let listener = match TcpListener::bind((bind_ip, port)) {
            Ok(l) => l,
            Err(err) => {
                eprintln!("[noteforge-mcp] 无法监听 {bind_ip}:{port}：{err}");
                std::process::exit(1);
            }
        };
        eprintln!(
            "[noteforge-mcp] HTTP MCP ready at http://{bind_ip}:{port}/mcp (db = {})",
            db_path.display()
        );
        let server = Arc::new(McpServer::from_connection(db, data_dir));
        if let Err(err) = serve_http(server, listener, token, Arc::new(AtomicBool::new(false))) {
            eprintln!("[noteforge-mcp] HTTP 服务异常退出：{err}");
            std::process::exit(1);
        }
        return;
    }

    eprintln!(
        "[noteforge-mcp] ready (db = {}, version = {})",
        db_path.display(),
        env!("CARGO_PKG_VERSION")
    );
    serve_stdio(McpServer::from_connection(db, data_dir));
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn main() {
    eprintln!("noteforge-mcp is only supported on desktop platforms");
}
