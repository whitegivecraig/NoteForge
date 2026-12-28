//! 手动真机联调用的局域网同步服务 harness（默认 #[ignore]，不参与常规 CI）。
//!
//! 用途：在不动用户真实数据库的前提下，起一个可被真机连接的 LAN 同步端点，
//! 用来验证平板侧的配对码 / 429 文案 / 同步中心回写等真实链路。
//!
//! 环境变量：
//!   NF_HUB_DB        复制出来的数据库路径（必填）
//!   NF_HUB_DATA_DIR  资料库所在目录（必填，只读取 library/ 里的文件）
//!   NF_HUB_PORT      监听端口，默认 8765
//!   NF_HUB_SECONDS   运行时长，默认 900 秒
//!
//! 运行：
//!   cargo test --test lan_hub_harness lan_hub_manual -- --ignored --nocapture

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use noteforge_lib::db::Database;
use noteforge_lib::lan_sync;

#[test]
#[ignore]
fn lan_hub_manual() {
    let db_path = std::env::var("NF_HUB_DB").expect("NF_HUB_DB is required");
    let data_dir = std::env::var("NF_HUB_DATA_DIR").expect("NF_HUB_DATA_DIR is required");
    let port: u16 = std::env::var("NF_HUB_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(8765);
    let seconds: u64 = std::env::var("NF_HUB_SECONDS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(900);

    let db = Arc::new(Database::open(std::path::Path::new(&db_path)).expect("open db copy"));
    let listener = std::net::TcpListener::bind(("0.0.0.0", port)).expect("bind lan hub port");
    let imports = Arc::new(Mutex::new(Vec::new()));
    let imports_for_cb = Arc::clone(&imports);
    let code = std::env::var("NF_HUB_CODE").unwrap_or_else(|_| "482915".to_string());
    let server = lan_sync::spawn_server(
        listener,
        db,
        std::path::PathBuf::from(&data_dir),
        Arc::new(move |report| imports_for_cb.lock().unwrap().push(report)),
        code,
    );

    println!("HUB_PORT={port}");
    println!("HUB_CODE={}", server.pairing_code);
    println!("HUB_SECONDS={seconds}");
    println!("HUB_READY");

    let started = Instant::now();
    let mut last_reports = 0usize;
    while started.elapsed() < Duration::from_secs(seconds) {
        std::thread::sleep(Duration::from_secs(2));
        let count = imports.lock().unwrap().len();
        if count != last_reports {
            last_reports = count;
            println!("HUB_IMPORT_COUNT={count}");
        }
    }
    println!("HUB_DONE");
}
