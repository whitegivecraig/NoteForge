use std::collections::HashMap;
use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Cargo 1.100 的新构建目录布局把每个构建单元放进
/// `target/<profile>/build/<pkg>/<hash>/out`，且旧哈希目录从不回收；
/// 每次构建配置/依赖指纹变化都会在旧目录旁再留一整份产物。
/// 这里在每次运行构建脚本时顺带清理整个 profile 的旧缓存：
/// 同一构建单元只保留最新 2 份，incremental 同样每类保留最新 2 份，
/// 且只删出 2 小时以上的旧目录（保住本次构建刚创建的目录，避免并发编译时误删）。
/// 可用 NOTEFORGE_NO_CACHE_PRUNE=1 关闭。
const KEEP_CARGO_UNIT_DIRS: usize = 2;
const KEEP_INCREMENTAL_DIRS: usize = 2;
const MIN_CACHE_AGE: Duration = Duration::from_secs(2 * 60 * 60);

fn dir_mtime(path: &Path) -> SystemTime {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .unwrap_or(SystemTime::UNIX_EPOCH)
}

fn unit_key(dir: &Path) -> String {
    let mut names: Vec<String> = fs::read_dir(dir.join("fingerprint"))
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|e| {
                    let name = e.file_name();
                    let name = name.to_string_lossy();
                    name.strip_suffix(".json").map(|s| s.to_string())
                })
                .collect()
        })
        .unwrap_or_default();
    if names.is_empty() {
        return "unknown".to_string();
    }
    names.sort();
    names.join("+")
}

fn prune_unit_dirs(pkg_dir: &Path, current_name: &str) {
    let Ok(entries) = fs::read_dir(pkg_dir) else {
        return;
    };
    let now = SystemTime::now();
    let mut groups: HashMap<String, Vec<(SystemTime, PathBuf)>> = HashMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        groups
            .entry(unit_key(&path))
            .or_default()
            .push((dir_mtime(&path), path));
    }
    for (_, mut dirs) in groups {
        dirs.sort_by(|a, b| b.0.cmp(&a.0));
        for (mtime, path) in dirs.into_iter().skip(KEEP_CARGO_UNIT_DIRS) {
            let is_current = path.file_name().and_then(|n| n.to_str()) == Some(current_name);
            let old_enough = now
                .duration_since(mtime)
                .map(|age| age >= MIN_CACHE_AGE)
                .unwrap_or(false);
            if !is_current && old_enough {
                let _ = fs::remove_dir_all(&path);
            }
        }
    }
}

fn prune_incremental_dirs(inc_dir: &Path) {
    let Ok(entries) = fs::read_dir(inc_dir) else {
        return;
    };
    let now = SystemTime::now();
    let mut groups: HashMap<String, Vec<(SystemTime, PathBuf)>> = HashMap::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let prefix = name
            .rsplit_once('-')
            .map(|(p, _)| p.to_string())
            .unwrap_or(name);
        groups
            .entry(prefix)
            .or_default()
            .push((dir_mtime(&path), path));
    }
    for (_, mut dirs) in groups {
        dirs.sort_by(|a, b| b.0.cmp(&a.0));
        for (mtime, path) in dirs.into_iter().skip(KEEP_INCREMENTAL_DIRS) {
            let old_enough = now
                .duration_since(mtime)
                .map(|age| age >= MIN_CACHE_AGE)
                .unwrap_or(false);
            if old_enough {
                let _ = fs::remove_dir_all(&path);
            }
        }
    }
}

fn prune_cargo_cache() {
    if std::env::var_os("NOTEFORGE_NO_CACHE_PRUNE").is_some() {
        return;
    }
    let Ok(out_dir) = std::env::var("OUT_DIR") else {
        return;
    };
    let out_dir = PathBuf::from(out_dir);
    let Some(hash_dir) = out_dir.parent() else {
        return;
    };
    let Some(pkg_dir) = hash_dir.parent() else {
        return;
    };
    let Some(build_dir) = pkg_dir.parent() else {
        return;
    };
    if build_dir.file_name() != Some(OsStr::new("build")) {
        return;
    }
    let Some(profile_dir) = build_dir.parent() else {
        return;
    };
    let current = hash_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if let Ok(entries) = fs::read_dir(build_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                prune_unit_dirs(&path, current);
            }
        }
    }
    prune_incremental_dirs(&profile_dir.join("incremental"));
}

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
    prune_cargo_cache();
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
