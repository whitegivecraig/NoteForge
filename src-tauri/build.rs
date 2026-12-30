use std::fs;
use std::path::Path;

fn extract_json_string_field(content: &str, key: &str) -> Option<String> {
    let needle = format!("\"{key}\"");
    let pos = content.find(&needle)?;
    let after_key = &content[pos + needle.len()..];
    let colon = after_key.find(':')?;
    let after_colon = after_key[colon + 1..].trim_start();
    let rest = after_colon.strip_prefix('"')?;
    let end = rest.find('"')?;
    let value = rest[..end].trim();
    if value.is_empty() {
        None
    } else {
        Some(value.to_string())
    }
}

fn main() {
    println!("cargo::rustc-check-cfg=cfg(desktop)");
    println!("cargo::rustc-check-cfg=cfg(mobile)");
    // 一劳永逸防呆：桌面端 release 必须带 Tauri 的 custom-protocol 特性（由 `tauri build` 自动启用）。
    // 直接 `cargo build --release` 会编出「开发版」exe——内嵌的是 devUrl，打开只连 http://127.0.0.1:1420，
    // 没开 vite dev 时就是「嗯…无法访问此页面 / ERR_CONNECTION_REFUSED」。这里在编译期直接拦住。
    #[cfg(feature = "desktop")]
    {
        let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
        let is_desktop = !matches!(target_os.as_str(), "android" | "ios");
        let is_release = std::env::var("PROFILE").map(|p| p == "release").unwrap_or(false);
        if is_desktop && is_release && tauri_build::is_dev() {
            panic!(
                "检测到桌面端 release 构建没有启用 Tauri 的 custom-protocol 特性（通常是直接执行了 `cargo build --release`）：\
                 这样产出的 exe 会去连接开发服务器 http://127.0.0.1:1420，打包后打开是「拒绝连接」。\n\
                 请改用 `npx tauri build --no-bundle`（只出 exe）或 `npm run tauri -- build`（含安装包）；\
                 只编 headless MCP 服务请加 `--no-default-features --bin noteforge-mcp`。"
            );
        }
    }

    let android_conf = Path::new("tauri.android.conf.json");
    println!("cargo:rerun-if-changed={}", android_conf.display());
    if let Ok(raw) = fs::read_to_string(android_conf) {
        if let Some(version) = extract_json_string_field(&raw, "version") {
            println!("cargo:rustc-env=NOTEFORGE_ANDROID_VERSION={version}");
        }
    }

    #[cfg(feature = "desktop")]
    tauri_build::build()
}
