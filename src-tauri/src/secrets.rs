use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::{AppError, AppResult};

const SECRET_PREFIX: &str = "secret://";
/// File entries produced by the AES-256-GCM store carry this prefix. Legacy entries
/// (bare hex) were obfuscated with XOR and are still readable for one-time migration.
const SEALED_PREFIX: &str = "v2:";
/// Keychain service name (Windows Credential Manager / macOS Keychain).
#[cfg(any(target_os = "windows", target_os = "macos"))]
const KEYRING_SERVICE: &str = "com.noteforge.zhishu";

static MEMORY_SECRETS: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn memory_store() -> &'static Mutex<HashMap<String, String>> {
    MEMORY_SECRETS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn is_in_memory(db_path: &Path) -> bool {
    db_path == Path::new(":memory:") || db_path.as_os_str().is_empty()
}

fn secrets_paths(db_path: &Path) -> Option<(PathBuf, PathBuf)> {
    if is_in_memory(db_path) {
        return None;
    }
    let dir = db_path.parent()?;
    Some((dir.join(".noteforge.secrets"), dir.join(".noteforge.salt")))
}

/// Read the existing salt without ever silently regenerating it.
///
/// A missing file is `Ok(None)`; an existing but empty file is an error, because
/// regenerating it would make every stored secret undecryptable without warning.
fn read_salt(salt_path: &Path) -> AppResult<Option<Vec<u8>>> {
    if !salt_path.exists() {
        return Ok(None);
    }
    let raw = fs::read(salt_path)?;
    if raw.is_empty() {
        return Err(AppError::Validation(
            "凭据盐值文件为空或已损坏，无法解密已保存的凭据；请删除应用数据目录下的 .noteforge.secrets 与 .noteforge.salt 后重新保存 API Key / WebDAV 密码".into(),
        ));
    }
    Ok(Some(raw))
}

fn write_new_salt(salt_path: &Path) -> AppResult<Vec<u8>> {
    if let Some(parent) = salt_path.parent() {
        fs::create_dir_all(parent)?;
    }
    // 256 bits of entropy from two v4 UUIDs.
    let salt = format!("{}{}", Uuid::new_v4(), Uuid::new_v4()).into_bytes();
    let tmp_path = salt_path.with_extension(format!("salt-tmp-{}", Uuid::new_v4()));
    fs::write(&tmp_path, &salt)?;
    if let Err(err) = fs::rename(&tmp_path, salt_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    Ok(salt)
}

fn derive_key(salt: &[u8], provider_id: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(b"noteforge-secret-v2\0");
    hasher.update(salt);
    hasher.update(b"\0");
    hasher.update(provider_id.as_bytes());
    hasher.finalize().into()
}

/// Encrypt with AES-256-GCM. Output layout: `v2:` + hex(12-byte nonce || ciphertext+tag).
fn seal_secret(plain: &str, salt: &[u8], provider_id: &str) -> AppResult<String> {
    let key = derive_key(salt, provider_id);
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
    let random = Uuid::new_v4();
    let mut nonce_bytes = [0u8; 12];
    nonce_bytes.copy_from_slice(&random.as_bytes()[..12]);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plain.as_bytes())
        .map_err(|e| AppError::Validation(format!("加密凭据失败：{e}")))?;
    let mut out = Vec::with_capacity(12 + ciphertext.len());
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(format!("{SEALED_PREFIX}{}", hex_encode(&out)))
}

fn open_secret(sealed_hex: &str, salt: &[u8], provider_id: &str) -> AppResult<Option<String>> {
    let bytes = hex_decode(sealed_hex).ok_or_else(|| {
        AppError::Validation("凭据数据已损坏（无法解码），请重新保存 API Key".into())
    })?;
    if bytes.len() < 12 + 16 {
        return Err(AppError::Validation(
            "凭据数据已损坏（长度不足），请重新保存 API Key".into(),
        ));
    }
    let (nonce_bytes, ciphertext) = bytes.split_at(12);
    let key = derive_key(salt, provider_id);
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
    let plaintext = cipher
        .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
        .map_err(|_| {
            AppError::Validation(
                "凭据解密失败（盐值不匹配或数据被改动），请重新保存 API Key".into(),
            )
        })?;
    Ok(String::from_utf8(plaintext).ok().filter(|s| !s.is_empty()))
}

fn xor_with_key(data: &[u8], salt: &[u8], provider_id: &str) -> Vec<u8> {
    let mut key_material = Vec::with_capacity(salt.len() + provider_id.len());
    key_material.extend_from_slice(salt);
    key_material.extend_from_slice(provider_id.as_bytes());
    if key_material.is_empty() {
        return data.to_vec();
    }
    data.iter()
        .enumerate()
        .map(|(i, b)| b ^ key_material[i % key_material.len()])
        .collect()
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn hex_decode(hex: &str) -> Option<Vec<u8>> {
    let bytes = hex.as_bytes();
    if bytes.len() % 2 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 2);
    for pair in bytes.chunks_exact(2) {
        let hi = (pair[0] as char).to_digit(16)? as u8;
        let lo = (pair[1] as char).to_digit(16)? as u8;
        out.push((hi << 4) | lo);
    }
    Some(out)
}

// ---------------------------------------------------------------------------
// OS credential vault (Windows Credential Manager / macOS Keychain).
// Linux and mobile fall through to the AES-256-GCM file store.
// ---------------------------------------------------------------------------

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn keyring_get(provider_id: &str) -> Option<String> {
    keyring::Entry::new(KEYRING_SERVICE, provider_id)
        .ok()
        .and_then(|entry| entry.get_password().ok())
        .filter(|s| !s.is_empty())
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn keyring_set(provider_id: &str, value: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, provider_id).map_err(|e| e.to_string())?;
    entry.set_password(value).map_err(|e| e.to_string())
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn keyring_delete(provider_id: &str) {
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, provider_id) {
        let _ = entry.delete_credential();
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn keyring_get(_provider_id: &str) -> Option<String> {
    None
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn keyring_set(_provider_id: &str, _value: &str) -> Result<(), String> {
    Err("OS keychain not available on this platform".into())
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn keyring_delete(_provider_id: &str) {}

/// Mask an API key for safe display in UI and logs (e.g. `sk-****1234`).
pub fn mask_api_key(key: &str) -> String {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "****".to_string();
    }
    let prefix: String = chars.iter().take(3).collect();
    let suffix: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{prefix}****{suffix}")
}

/// Encode a safe non-secret reference stored in `ai_providers.api_key_ref`.
pub fn encode_key_ref(mask: &str) -> String {
    if mask.is_empty() {
        String::new()
    } else {
        format!("{SECRET_PREFIX}{mask}")
    }
}

/// Parse `(has_api_key, api_key_masked)` from `ai_providers.api_key_ref`.
pub fn parse_key_ref(raw_ref: Option<&str>) -> (bool, String) {
    let val = raw_ref.unwrap_or("").trim();
    if val.is_empty() {
        return (false, String::new());
    }
    if let Some(masked) = val.strip_prefix(SECRET_PREFIX) {
        return (true, masked.to_string());
    }
    // Legacy plaintext value not yet migrated: never return plaintext!
    (true, mask_api_key(val))
}

fn read_secrets_map(secrets_path: &Path) -> AppResult<HashMap<String, String>> {
    if !secrets_path.exists() {
        return Ok(HashMap::new());
    }
    let raw = fs::read_to_string(secrets_path)?;
    if raw.trim().is_empty() {
        return Ok(HashMap::new());
    }
    serde_json::from_str(&raw)
        .map_err(|e| AppError::Validation(format!("读取凭据存储失败：{e}")))
}

fn write_secrets_map(secrets_path: &Path, map: &HashMap<String, String>) -> AppResult<()> {
    if let Some(parent) = secrets_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(map)
        .map_err(|e| AppError::Validation(format!("序列化凭据存储失败：{e}")))?;
    // Write to a sibling temp file then rename atomically, so a crash mid-write can
    // never leave a truncated (unparseable) secrets file that would brick AI/sync.
    let tmp_path = secrets_path.with_extension(format!("tmp-{}", Uuid::new_v4()));
    fs::write(&tmp_path, json)?;
    if let Err(err) = fs::rename(&tmp_path, secrets_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }
    Ok(())
}

/// Store an API key outside `noteforge.db`.
///
/// Desktop prefers the OS credential vault; if the vault is unavailable (or on
/// Linux/Android/iOS) the key is sealed with AES-256-GCM in `.noteforge.secrets`.
pub fn set_provider_secret(db_path: &Path, provider_id: &str, api_key: &str) -> AppResult<()> {
    let trimmed = api_key.trim();
    let Some((secrets_path, salt_path)) = secrets_paths(db_path) else {
        let mut guard = memory_store().lock().map_err(|_| AppError::Lock)?;
        if trimmed.is_empty() {
            guard.remove(provider_id);
        } else {
            guard.insert(provider_id.to_string(), trimmed.to_string());
        }
        return Ok(());
    };

    if trimmed.is_empty() {
        keyring_delete(provider_id);
        let mut map = read_secrets_map(&secrets_path)?;
        if map.remove(provider_id).is_some() {
            write_secrets_map(&secrets_path, &map)?;
        }
        return Ok(());
    }

    // Preferred path: OS credential vault. On success remove any stale on-disk copy.
    if keyring_set(provider_id, trimmed).is_ok() {
        let mut map = read_secrets_map(&secrets_path)?;
        if map.remove(provider_id).is_some() {
            write_secrets_map(&secrets_path, &map)?;
        }
        return Ok(());
    }

    // Fallback path: AES-256-GCM file store.
    let mut map = read_secrets_map(&secrets_path)?;
    let salt = match read_salt(&salt_path) {
        Ok(Some(salt)) => salt,
        Ok(None) => {
            if !map.is_empty() {
                return Err(AppError::Validation(
                    "凭据盐值文件丢失，无法安全保存新的 API Key；请删除应用数据目录下的 .noteforge.secrets 后重新保存各服务凭据".into(),
                ));
            }
            write_new_salt(&salt_path)?
        }
        Err(err) => {
            // Empty/corrupt salt is only recoverable when no secrets depend on it.
            if map.is_empty() {
                write_new_salt(&salt_path)?
            } else {
                return Err(err);
            }
        }
    };
    let stored = seal_secret(trimmed, &salt, provider_id)?;
    map.insert(provider_id.to_string(), stored);
    write_secrets_map(&secrets_path, &map)
}

/// Retrieve a provider's API key for backend-only request proxying.
pub fn get_provider_secret(db_path: &Path, provider_id: &str) -> AppResult<Option<String>> {
    let Some((secrets_path, salt_path)) = secrets_paths(db_path) else {
        let guard = memory_store().lock().map_err(|_| AppError::Lock)?;
        return Ok(guard.get(provider_id).cloned());
    };

    if let Some(value) = keyring_get(provider_id) {
        return Ok(Some(value));
    }

    let map = read_secrets_map(&secrets_path)?;
    let Some(stored) = map.get(provider_id) else {
        return Ok(None);
    };

    if let Some(sealed_hex) = stored.strip_prefix(SEALED_PREFIX) {
        let salt = read_salt(&salt_path)?.ok_or_else(|| {
            AppError::Validation(
                "凭据盐值文件丢失，无法解密已保存的凭据；请重新保存 API Key".into(),
            )
        })?;
        return open_secret(sealed_hex, &salt, provider_id);
    }

    // Legacy XOR entry written by older builds: decrypt for backward compatibility.
    let salt = read_salt(&salt_path)?.ok_or_else(|| {
        AppError::Validation(
            "凭据盐值文件丢失，旧版保存的凭据无法解密；请重新保存 API Key".into(),
        )
    })?;
    let Some(bytes) = hex_decode(stored) else {
        return Ok(None);
    };
    let plain = xor_with_key(&bytes, &salt, provider_id);
    Ok(String::from_utf8(plain).ok().filter(|s| !s.is_empty()))
}

pub fn delete_provider_secret(db_path: &Path, provider_id: &str) -> AppResult<()> {
    set_provider_secret(db_path, provider_id, "")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sealed_secret_roundtrip_and_tamper_detection() {
        let salt = b"unit-test-salt-0123456789abcdef";
        let sealed = seal_secret("sk-test-1234567890", salt, "provider-a").unwrap();
        assert!(sealed.starts_with(SEALED_PREFIX));
        assert!(!sealed.contains("sk-test"));
        let opened = open_secret(sealed.trim_start_matches(SEALED_PREFIX), salt, "provider-a")
            .unwrap()
            .unwrap();
        assert_eq!(opened, "sk-test-1234567890");

        // Wrong provider id derives a different key.
        assert!(open_secret(sealed.trim_start_matches(SEALED_PREFIX), salt, "provider-b").is_err());

        // Tampered ciphertext fails authentication instead of returning garbage.
        let mut bytes = hex_decode(sealed.trim_start_matches(SEALED_PREFIX)).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 0x01;
        assert!(open_secret(&hex_encode(&bytes), salt, "provider-a").is_err());
    }

    #[test]
    fn empty_salt_file_is_reported_not_silently_regenerated() {
        let dir = std::env::temp_dir().join(format!("nf-secrets-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let salt_path = dir.join(".noteforge.salt");
        fs::write(&salt_path, b"").unwrap();
        let err = read_salt(&salt_path).unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
        assert_eq!(fs::read(&salt_path).unwrap().len(), 0, "salt must not be regenerated");
        assert!(read_salt(&dir.join("missing.salt")).unwrap().is_none());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_xor_entries_still_decrypt() {
        let salt = b"legacy-salt";
        let obf = xor_with_key(b"sk-legacy-key", salt, "p1");
        let plain = String::from_utf8(xor_with_key(&obf, salt, "p1")).unwrap();
        assert_eq!(plain, "sk-legacy-key");
    }
}