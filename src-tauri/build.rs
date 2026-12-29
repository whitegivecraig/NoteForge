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
    let android_conf = Path::new("tauri.android.conf.json");
    println!("cargo:rerun-if-changed={}", android_conf.display());
    if let Ok(raw) = fs::read_to_string(android_conf) {
        if let Some(version) = extract_json_string_field(&raw, "version") {
            println!("cargo:rustc-env=NOTEFORGE_ANDROID_VERSION={version}");
        }
    }
    tauri_build::build()
}
