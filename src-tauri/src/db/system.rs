use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};

use rusqlite::{params, Connection, OpenFlags};
use serde::{Deserialize, Serialize};

use crate::db::repo::{in_savepoint, list_courses, list_notes, now_iso};
use crate::error::{AppError, AppResult};
use crate::models::{
    BackupEntry, BackupResult, BackupVerifyReport, ExportResult, PrunedBackup, PruneReport,
    RestoreResult, SystemInfo,
};

use super::migrations;
use super::Database;

/// Asset directories inside the app data dir that must travel with a full backup.
/// `covers/` is intentionally excluded: it is a regenerable thumbnail cache.
const BUNDLE_ASSET_DIRS: [&str; 3] = ["library", "clips", "noteforge_ink"];
/// v1 manifests stored `rel_path` relative to `library/`; v2+ store paths
/// relative to the bundle root (`library/...`, `clips/...`, `noteforge_ink/...`).
const MANIFEST_VERSION: u32 = 2;
const PREMIGRATE_PREFIX: &str = "noteforge-backup-premigrate-";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupManifestFile {
    rel_path: String,
    bytes: u64,
    checksum: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupManifest {
    version: u32,
    created_at: String,
    schema_version: i64,
    db_bytes: u64,
    db_checksum: String,
    files: Vec<BackupManifestFile>,
}

fn fnv1a_file_hex(path: &Path) -> io::Result<(u64, String)> {
    let mut file = fs::File::open(path)?;
    let mut hash: u64 = 0xcbf29ce484222325;
    let mut total: u64 = 0;
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        for &b in &buf[..n] {
            hash ^= b as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
    }
    Ok((total, format!("{hash:016x}")))
}

fn is_safe_rel_path(rel: &str) -> bool {
    let p = Path::new(rel);
    if p.is_absolute() {
        return false;
    }
    p.components()
        .all(|c| matches!(c, Component::Normal(_)))
}

/// Resolves a manifest entry to its on-disk path inside the backup bundle.
/// Returns `None` for unsafe paths or unknown top-level directories.
fn manifest_entry_bundle_path(
    bundle_dir: &Path,
    manifest_version: u32,
    rel_path: &str,
) -> Option<PathBuf> {
    if !is_safe_rel_path(rel_path) {
        return None;
    }
    if manifest_version <= 1 {
        return Some(bundle_dir.join("library").join(rel_path));
    }
    let first = rel_path.split('/').next().unwrap_or("");
    if BUNDLE_ASSET_DIRS.contains(&first) {
        Some(bundle_dir.join(rel_path))
    } else {
        None
    }
}

/// Resolves a manifest entry to its destination path relative to the data dir.
fn manifest_entry_data_rel(manifest_version: u32, rel_path: &str) -> Option<String> {
    if !is_safe_rel_path(rel_path) {
        return None;
    }
    if manifest_version <= 1 {
        return Some(format!("library/{rel_path}"));
    }
    let first = rel_path.split('/').next().unwrap_or("");
    if BUNDLE_ASSET_DIRS.contains(&first) {
        Some(rel_path.to_string())
    } else {
        None
    }
}

struct ManifestCheck {
    problems: Vec<String>,
    checked_files: usize,
    checked_bytes: u64,
}

/// Verifies the backup database and every manifest-listed asset (library PDFs,
/// screenshot clips and handwritten ink). Collects all problems so the "verify"
/// action can report more than the first failure; restore treats any problem as fatal.
fn check_manifest(bundle_dir: &Path, manifest: &BackupManifest) -> ManifestCheck {
    let mut out = ManifestCheck {
        problems: Vec::new(),
        checked_files: 0,
        checked_bytes: 0,
    };
    let backup_db_path = bundle_dir.join("noteforge.db");
    if !backup_db_path.is_file() {
        out.problems.push("备份包缺少 noteforge.db".to_string());
    } else {
        match fnv1a_file_hex(&backup_db_path) {
            Ok((db_bytes, db_checksum)) => {
                out.checked_files += 1;
                out.checked_bytes += db_bytes;
                if db_bytes != manifest.db_bytes || db_checksum != manifest.db_checksum {
                    out.problems
                        .push("备份数据库校验值不匹配，文件可能已损坏".to_string());
                }
            }
            Err(e) => out.problems.push(format!("无法读取备份数据库：{e}")),
        }
    }
    for f in &manifest.files {
        if !is_safe_rel_path(&f.rel_path) {
            out.problems
                .push(format!("备份清单包含非法路径：{}", f.rel_path));
            continue;
        }
        let Some(file_path) = manifest_entry_bundle_path(bundle_dir, manifest.version, &f.rel_path)
        else {
            out.problems
                .push(format!("备份清单包含非法路径：{}", f.rel_path));
            continue;
        };
        if !file_path.is_file() {
            out.problems.push(format!("备份包缺少附件：{}", f.rel_path));
            continue;
        }
        match fnv1a_file_hex(&file_path) {
            Ok((bytes, checksum)) => {
                out.checked_files += 1;
                out.checked_bytes += bytes;
                if bytes != f.bytes || checksum != f.checksum {
                    out.problems
                        .push(format!("附件校验值不匹配：{}", f.rel_path));
                }
            }
            Err(e) => out
                .problems
                .push(format!("无法读取附件 {}：{e}", f.rel_path)),
        }
    }
    out
}

fn inspect_backup_db(path: &Path) -> (i64, Vec<String>) {
    let mut problems = Vec::new();
    let mut version = 0i64;
    match Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY) {
        Ok(conn) => {
            match conn.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0)) {
                Ok(res) if res == "ok" => {}
                Ok(res) => problems.push(format!("SQLite 完整性校验失败：{res}")),
                Err(e) => problems.push(format!("SQLite 完整性校验出错：{e}")),
            }
            match conn.query_row(
                "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
                [],
                |r| r.get::<_, i64>(0),
            ) {
                Ok(v) => version = v,
                Err(e) => problems.push(format!("读取 Schema 版本失败：{e}")),
            }
        }
        Err(e) => problems.push(format!("无法打开备份数据库：{e}")),
    }
    (version, problems)
}

/// Index of assets already stored in earlier backup bundles, keyed by
/// (bytes, checksum). Identical assets are hard-linked into the new bundle
/// instead of copied, so repeated backups stop multiplying multi-GB PDFs.
struct ReuseIndex {
    by_hash: HashMap<(u64, String), PathBuf>,
    verified: HashSet<PathBuf>,
    rejected: HashSet<PathBuf>,
}

impl ReuseIndex {
    fn from_existing_backups(backup_dir: &Path, exclude: &Path) -> Self {
        let mut index = ReuseIndex {
            by_hash: HashMap::new(),
            verified: HashSet::new(),
            rejected: HashSet::new(),
        };
        let Ok(read) = fs::read_dir(backup_dir) else {
            return index;
        };
        let mut bundles: Vec<PathBuf> = read
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_dir()
                    && p != exclude
                    && p.file_name()
                        .and_then(|s| s.to_str())
                        .map(|n| n.starts_with("noteforge-backup-"))
                        .unwrap_or(false)
            })
            .collect();
        bundles.sort();
        for dir in bundles {
            let Ok(raw) = fs::read_to_string(dir.join("manifest.json")) else {
                continue;
            };
            let Ok(manifest) = serde_json::from_str::<BackupManifest>(&raw) else {
                continue;
            };
            for f in manifest.files {
                if let Some(p) = manifest_entry_bundle_path(&dir, manifest.version, &f.rel_path) {
                    if p.is_file() {
                        index.by_hash.entry((f.bytes, f.checksum)).or_insert(p);
                    }
                }
            }
        }
        index
    }

    /// Attempts to hard-link a verified identical file from an older bundle.
    /// Falls back to `false` (caller copies) when the candidate is missing,
    /// fails verification or lives on another volume.
    fn try_link(&mut self, key: &(u64, String), dst: &Path) -> bool {
        let Some(src) = self.by_hash.get(key).cloned() else {
            return false;
        };
        if self.rejected.contains(&src) {
            return false;
        }
        if !self.verified.contains(&src) {
            let ok = match fnv1a_file_hex(&src) {
                Ok((bytes, checksum)) => bytes == key.0 && checksum == key.1,
                Err(_) => false,
            };
            if ok {
                self.verified.insert(src.clone());
            } else {
                self.rejected.insert(src.clone());
                return false;
            }
        }
        if dst.exists() {
            let _ = fs::remove_file(dst);
        }
        fs::hard_link(&src, dst).is_ok()
    }
}

struct CopyStats {
    reused_count: usize,
    reused_bytes: u64,
    clip_count: usize,
    ink_count: usize,
}

#[allow(clippy::too_many_arguments)]
fn copy_asset_dir_recursive(
    root: &Path,
    dir_name: &str,
    current: &Path,
    bundle_dir: &Path,
    reuse: &mut ReuseIndex,
    manifest_files: &mut Vec<BackupManifestFile>,
    total_bytes: &mut u64,
    stats: &mut CopyStats,
) -> AppResult<()> {
    if !current.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            copy_asset_dir_recursive(
                root,
                dir_name,
                &path,
                bundle_dir,
                reuse,
                manifest_files,
                total_bytes,
                stats,
            )?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| AppError::Validation(format!("附件路径异常：{e}")))?;
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            let rel_path = format!("{dir_name}/{rel_str}");
            if !is_safe_rel_path(&rel_path) {
                continue;
            }
            let dst = bundle_dir.join(dir_name).join(rel);
            if let Some(parent) = dst.parent() {
                fs::create_dir_all(parent)?;
            }
            let (bytes, checksum) = fnv1a_file_hex(&path)?;
            let key = (bytes, checksum.clone());
            if reuse.try_link(&key, &dst) {
                stats.reused_count += 1;
                stats.reused_bytes += bytes;
            } else {
                fs::copy(&path, &dst)?;
            }
            *total_bytes += bytes;
            match dir_name {
                "clips" => stats.clip_count += 1,
                "noteforge_ink" => stats.ink_count += 1,
                _ => {}
            }
            manifest_files.push(BackupManifestFile {
                rel_path,
                bytes,
                checksum,
            });
        }
    }
    Ok(())
}

fn copy_dir_plain(src_root: &Path, current: &Path, dst_root: &Path) -> AppResult<usize> {
    let mut copied = 0usize;
    if !current.exists() {
        return Ok(0);
    }
    for entry in fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            copied += copy_dir_plain(src_root, &path, dst_root)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(src_root)
                .map_err(|e| AppError::Validation(format!("附件路径异常：{e}")))?;
            let dst = dst_root.join(rel);
            if let Some(parent) = dst.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(&path, &dst)?;
            copied += 1;
        }
    }
    Ok(copied)
}

fn raw_dir_bytes(path: &Path) -> u64 {
    let Ok(meta) = fs::metadata(path) else {
        return 0;
    };
    if meta.is_dir() {
        let mut total = 0u64;
        if let Ok(read) = fs::read_dir(path) {
            for entry in read.flatten() {
                total += raw_dir_bytes(&entry.path());
            }
        }
        total
    } else if meta.is_file() {
        meta.len()
    } else {
        0
    }
}

pub fn collect_system_info(db: &Database) -> AppResult<SystemInfo> {
    db.with_conn(|conn| {
        let sqlite_version: String = conn.query_row("SELECT sqlite_version()", [], |row| row.get(0))?;
        let journal_mode: String = conn.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
        let foreign_keys: i64 = conn.query_row("PRAGMA foreign_keys", [], |row| row.get(0))?;
        let fts5: i64 = conn.query_row(
            "SELECT sqlite_compileoption_used('ENABLE_FTS5')",
            [],
            |row| row.get(0),
        )?;

        // Exclude SQLite internals, FTS5 shadow tables and migration bookkeeping.
        let table_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master
              WHERE type = 'table'
                AND name NOT LIKE 'sqlite_%'
                AND name NOT LIKE 'notes_fts%'
                AND name <> 'schema_migrations'",
            [],
            |row| row.get(0),
        )?;

        let course_count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM courses WHERE deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?;

        let note_count: i64 = conn.query_row(
            "SELECT COUNT(*)
               FROM notes n
               JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
              WHERE n.deleted_at IS NULL",
            [],
            |row| row.get(0),
        )?;

        let schema_version = migrations::current_version(conn)?;
        let db_size_bytes = fs::metadata(db.path()).map(|meta| meta.len()).unwrap_or(0);

        #[cfg(feature = "desktop")]
        let app_version = crate::updater::current_app_version().to_string();
        #[cfg(not(feature = "desktop"))]
        let app_version = env!("CARGO_PKG_VERSION").to_string();

        Ok(SystemInfo {
            app_version,
            platform: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
            db_path: db.path().display().to_string(),
            sqlite_version,
            wal_enabled: journal_mode.eq_ignore_ascii_case("wal"),
            journal_mode,
            foreign_keys: foreign_keys == 1,
            schema_version,
            migration_count: migrations::MIGRATIONS.len(),
            table_count,
            fts5_enabled: fts5 == 1,
            course_count,
            note_count,
            db_size_bytes,
        })
    })
}

pub fn backup_database(db: &Database) -> AppResult<BackupResult> {
    if db.path() == Path::new(":memory:") {
        return Err(AppError::Validation("内存数据库不支持本地文件备份".into()));
    }
    let data_dir = db.path().parent().unwrap_or_else(|| Path::new("."));
    let backup_dir = data_dir.join("backups");
    fs::create_dir_all(&backup_dir)?;

    let created_at = now_iso();
    let safe_ts = created_at.replace([':', '.'], "-");
    let mut bundle_dir = backup_dir.join(format!("noteforge-backup-{safe_ts}"));
    // Two backups requested within the same millisecond (rapid double-click, or the
    // auto safety snapshot taken right after a manual backup) must not collide — VACUUM INTO
    // refuses to overwrite an existing file.
    if bundle_dir.exists() {
        let suffix: String = uuid::Uuid::new_v4().simple().to_string().chars().take(8).collect();
        bundle_dir = backup_dir.join(format!("noteforge-backup-{safe_ts}-{suffix}"));
    }
    // Build the reuse index from earlier bundles before creating this one.
    let mut reuse = ReuseIndex::from_existing_backups(&backup_dir, &bundle_dir);
    fs::create_dir_all(&bundle_dir)?;

    let db_target_path = bundle_dir.join("noteforge.db");
    let target = db_target_path.to_string_lossy().to_string();

    let schema_version = db.with_conn(|conn| {
        conn.execute("VACUUM INTO ?1", params![target])?;
        migrations::current_version(conn)
    })?;

    let (db_bytes, db_checksum) = fnv1a_file_hex(&db_target_path)?;
    let mut total_bytes = db_bytes;
    let mut manifest_files = Vec::new();
    let mut stats = CopyStats {
        reused_count: 0,
        reused_bytes: 0,
        clip_count: 0,
        ink_count: 0,
    };

    // Bundle every asset directory: library PDFs/images, screenshot clips and
    // handwritten ink. Unchanged files are hard-linked from earlier bundles.
    for dir_name in BUNDLE_ASSET_DIRS {
        let src_root = data_dir.join(dir_name);
        if !src_root.is_dir() {
            continue;
        }
        copy_asset_dir_recursive(
            &src_root,
            dir_name,
            &src_root,
            &bundle_dir,
            &mut reuse,
            &mut manifest_files,
            &mut total_bytes,
            &mut stats,
        )?;
    }

    let attachment_count = manifest_files.len();
    let manifest = BackupManifest {
        version: MANIFEST_VERSION,
        created_at: created_at.clone(),
        schema_version,
        db_bytes,
        db_checksum,
        files: manifest_files,
    };
    let manifest_json = serde_json::to_string_pretty(&manifest)
        .map_err(|e| AppError::Validation(format!("写入备份清单失败：{e}")))?;
    let manifest_path = bundle_dir.join("manifest.json");
    fs::write(&manifest_path, manifest_json.as_bytes())?;
    total_bytes += manifest_json.len() as u64;

    Ok(BackupResult {
        path: bundle_dir.display().to_string(),
        bytes: total_bytes,
        created_at,
        attachment_count,
        clip_count: stats.clip_count,
        ink_count: stats.ink_count,
        reused_count: stats.reused_count,
        reused_bytes: stats.reused_bytes,
    })
}

fn backup_dir_for(db: &Database) -> AppResult<PathBuf> {
    if db.path() == Path::new(":memory:") {
        return Err(AppError::Validation("内存数据库不支持本地文件备份与恢复".into()));
    }
    Ok(db
        .path()
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("backups"))
}

fn resolve_backup_file(db: &Database, file_name: &str) -> AppResult<(PathBuf, bool)> {
    let trimmed = file_name.trim();
    if trimmed.is_empty()
        || trimmed.contains(['/', '\\'])
        || trimmed.contains("..")
        || !trimmed.starts_with("noteforge-backup-")
    {
        return Err(AppError::Validation("无效的备份文件名".into()));
    }
    let path = backup_dir_for(db)?.join(trimmed);
    if path.is_dir() && path.join("noteforge.db").is_file() {
        return Ok((path, true));
    }
    if path.is_file() && trimmed.ends_with(".db") {
        return Ok((path, false));
    }
    Err(AppError::NotFound(format!("备份文件不存在：{trimmed}")))
}

fn scan_backups(dir: &Path) -> AppResult<Vec<BackupEntry>> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if !name.starts_with("noteforge-backup-") {
            continue;
        }
        let premigrate = name.starts_with(PREMIGRATE_PREFIX);

        if path.is_dir() {
            let db_path = path.join("noteforge.db");
            if !db_path.is_file() {
                continue;
            }
            let manifest_opt: Option<BackupManifest> = fs::read_to_string(path.join("manifest.json"))
                .ok()
                .and_then(|raw| serde_json::from_str(&raw).ok());
            let (bytes, schema_version, attachment_count, created_at, clip_count, ink_count) =
                if let Some(m) = manifest_opt {
                    let files_bytes: u64 = m.files.iter().map(|f| f.bytes).sum();
                    let clip_count = m
                        .files
                        .iter()
                        .filter(|f| m.version >= 2 && f.rel_path.starts_with("clips/"))
                        .count();
                    let ink_count = m
                        .files
                        .iter()
                        .filter(|f| m.version >= 2 && f.rel_path.starts_with("noteforge_ink/"))
                        .count();
                    (
                        m.db_bytes + files_bytes,
                        m.schema_version,
                        m.files.len(),
                        m.created_at,
                        clip_count,
                        ink_count,
                    )
                } else {
                    let db_len = fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
                    let ver = Connection::open_with_flags(&db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
                        .ok()
                        .and_then(|c| {
                            c.query_row(
                                "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
                                [],
                                |r| r.get::<_, i64>(0),
                            )
                            .ok()
                        })
                        .unwrap_or(0);
                    let ts = name.trim_start_matches("noteforge-backup-").to_string();
                    (db_len, ver, 0, ts, 0, 0)
                };
            entries.push(BackupEntry {
                file_name: name.to_string(),
                path: path.display().to_string(),
                kind: "bundle".to_string(),
                bytes,
                created_at,
                schema_version,
                attachment_count,
                clip_count,
                ink_count,
            });
            continue;
        }

        if !path.is_file() || !name.ends_with(".db") {
            continue;
        }
        let meta = entry.metadata()?;
        let bytes = meta.len();
        let schema_version = Connection::open_with_flags(&path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .ok()
            .and_then(|c| {
                c.query_row(
                    "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .ok()
            })
            .unwrap_or(0);
        let created_at = name
            .trim_start_matches("noteforge-backup-")
            .trim_end_matches(".db")
            .to_string();
        entries.push(BackupEntry {
            file_name: name.to_string(),
            path: path.display().to_string(),
            kind: if premigrate { "premigrate" } else { "legacy" }.to_string(),
            bytes,
            created_at,
            schema_version,
            attachment_count: 0,
            clip_count: 0,
            ink_count: 0,
        });
    }
    entries.sort_by(|a, b| b.file_name.cmp(&a.file_name));
    Ok(entries)
}

pub fn list_backups(db: &Database) -> AppResult<Vec<BackupEntry>> {
    let dir = backup_dir_for(db)?;
    scan_backups(&dir)
}

/// Non-destructive integrity check for a single backup: database checksum +
/// SQLite integrity, and every manifest-listed asset (library/clips/ink).
pub fn verify_backup(db: &Database, file_name: &str) -> AppResult<BackupVerifyReport> {
    let (resolved_path, is_bundle) = resolve_backup_file(db, file_name)?;
    let trimmed = file_name.trim();
    let kind = if is_bundle {
        "bundle"
    } else if trimmed.starts_with(PREMIGRATE_PREFIX) {
        "premigrate"
    } else {
        "legacy"
    };
    let backup_db_path = if is_bundle {
        resolved_path.join("noteforge.db")
    } else {
        resolved_path.clone()
    };

    let mut problems: Vec<String> = Vec::new();
    let mut checked_files = 0usize;
    let mut checked_bytes = 0u64;

    if is_bundle {
        let manifest_path = resolved_path.join("manifest.json");
        if manifest_path.is_file() {
            let parsed = fs::read_to_string(&manifest_path)
                .map_err(|e| e.to_string())
                .and_then(|raw| serde_json::from_str::<BackupManifest>(&raw).map_err(|e| e.to_string()));
            match parsed {
                Ok(manifest) => {
                    let check = check_manifest(&resolved_path, &manifest);
                    problems.extend(check.problems);
                    checked_files += check.checked_files;
                    checked_bytes += check.checked_bytes;
                }
                Err(e) => problems.push(format!("备份清单格式损坏：{e}")),
            }
        } else {
            problems.push("备份包缺少 manifest.json，无法校验附件完整性".to_string());
        }
    }

    if checked_files == 0 {
        // No manifest-listed db was counted (legacy .db, or unreadable manifest);
        // still report the database file itself.
        if let Ok(meta) = fs::metadata(&backup_db_path) {
            checked_files += 1;
            checked_bytes += meta.len();
        }
    }

    let (schema_version, db_problems) = inspect_backup_db(&backup_db_path);
    problems.extend(db_problems);

    Ok(BackupVerifyReport {
        ok: problems.is_empty(),
        file_name: trimmed.to_string(),
        kind: kind.to_string(),
        checked_files,
        checked_bytes,
        schema_version,
        problems,
    })
}

/// Deletes older backups beyond the newest `keep_n` (pre-migration snapshots are
/// always preserved). With `dry_run = true` nothing is deleted and the report
/// previews what would be removed and how much disk space it would free.
pub fn prune_backups(db: &Database, keep_n: u32, dry_run: bool) -> AppResult<PruneReport> {
    let dir = backup_dir_for(db)?;
    let keep_n = keep_n.max(1) as usize;
    let entries = scan_backups(&dir)?;
    let mut skipped_premigrate = 0usize;
    let mut kept = 0usize;
    let mut candidates: Vec<&BackupEntry> = Vec::new();
    // Hashes still referenced by kept bundles stay on disk via hard links.
    let mut kept_hashes: HashSet<(u64, String)> = HashSet::new();
    for entry in &entries {
        if entry.kind == "premigrate" {
            skipped_premigrate += 1;
            continue;
        }
        if kept < keep_n {
            kept += 1;
            if let Some(manifest) = manifest_of_bundle(entry) {
                for f in manifest.files {
                    kept_hashes.insert((f.bytes, f.checksum));
                }
            }
            continue;
        }
        candidates.push(entry);
    }

    let mut removed = Vec::new();
    let mut freed_bytes = 0u64;
    let mut freed_hashes: HashSet<(u64, String)> = HashSet::new();
    let mut problems = Vec::new();
    for entry in candidates {
        let path = Path::new(&entry.path);
        let safe_name = entry.file_name.starts_with("noteforge-backup-")
            && !entry.file_name.contains(['/', '\\'])
            && !entry.file_name.contains("..");
        if !safe_name || path.parent() != Some(dir.as_path()) {
            problems.push(format!("跳过异常备份路径：{}", entry.file_name));
            continue;
        }
        let freed = if path.is_dir() {
            if let Some(manifest) = manifest_of_bundle(entry) {
                let mut freed = fs::metadata(path.join("noteforge.db"))
                    .map(|m| m.len())
                    .unwrap_or(0)
                    + fs::metadata(path.join("manifest.json"))
                        .map(|m| m.len())
                        .unwrap_or(0);
                for f in &manifest.files {
                    let key = (f.bytes, f.checksum.clone());
                    if kept_hashes.contains(&key) {
                        continue;
                    }
                    if freed_hashes.insert(key) {
                        freed += f.bytes;
                    }
                }
                freed
            } else {
                raw_dir_bytes(path)
            }
        } else {
            fs::metadata(path).map(|m| m.len()).unwrap_or(0)
        };
        if !dry_run {
            let result = if path.is_dir() {
                fs::remove_dir_all(path)
            } else {
                fs::remove_file(path)
            };
            if let Err(e) = result {
                problems.push(format!("删除 {} 失败：{e}", entry.file_name));
                continue;
            }
        }
        freed_bytes += freed;
        removed.push(PrunedBackup {
            file_name: entry.file_name.clone(),
            kind: entry.kind.clone(),
            bytes: entry.bytes,
            freed_bytes: freed,
        });
    }

    Ok(PruneReport {
        dry_run,
        keep_n,
        kept,
        skipped_premigrate,
        removed,
        freed_bytes,
        problems,
    })
}

fn manifest_of_bundle(entry: &BackupEntry) -> Option<BackupManifest> {
    if entry.kind != "bundle" {
        return None;
    }
    let raw = fs::read_to_string(Path::new(&entry.path).join("manifest.json")).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Returns the ordered column names of `schema`.`table` via `PRAGMA table_info`.
///
/// `schema` and `table` are internal constants (never user input), so the
/// statement is built directly instead of being parameterised.
fn table_columns(conn: &Connection, schema: &str, table: &str) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(&format!("PRAGMA {schema}.table_info({table})"))?;
    let cols = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(cols)
}

/// Copies every verified manifest asset back into the live data directory.
/// Bundles without a manifest (very old) fall back to copying known asset dirs.
fn copy_bundle_assets_to_data_dir(
    bundle_dir: &Path,
    manifest: Option<&BackupManifest>,
    data_dir: &Path,
) -> AppResult<usize> {
    let mut restored = 0usize;
    if let Some(manifest) = manifest {
        for f in &manifest.files {
            let Some(rel_to_data) = manifest_entry_data_rel(manifest.version, &f.rel_path) else {
                continue;
            };
            let Some(src) = manifest_entry_bundle_path(bundle_dir, manifest.version, &f.rel_path)
            else {
                continue;
            };
            if !src.is_file() {
                continue;
            }
            let dst = data_dir.join(&rel_to_data);
            if let Some(parent) = dst.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(&src, &dst)?;
            restored += 1;
        }
    } else {
        for dir_name in BUNDLE_ASSET_DIRS {
            let src_root = bundle_dir.join(dir_name);
            if src_root.is_dir() {
                restored += copy_dir_plain(&src_root, &src_root, &data_dir.join(dir_name))?;
            }
        }
    }
    Ok(restored)
}

pub fn restore_backup(db: &Database, file_name: &str) -> AppResult<RestoreResult> {
    let (resolved_path, is_bundle) = resolve_backup_file(db, file_name)?;
    let backup_db_path = if is_bundle {
        resolved_path.join("noteforge.db")
    } else {
        resolved_path.clone()
    };

    let meta = fs::metadata(&backup_db_path)?;
    if meta.len() == 0 {
        return Err(AppError::Validation("备份文件为空，无法恢复".into()));
    }

    // 0. If this is a migration bundle with manifest.json, verify db & every attachment first.
    let manifest_opt: Option<BackupManifest> = if is_bundle {
        let manifest_path = resolved_path.join("manifest.json");
        if manifest_path.is_file() {
            let raw = fs::read_to_string(&manifest_path)?;
            let manifest: BackupManifest = serde_json::from_str(&raw)
                .map_err(|e| AppError::Validation(format!("备份清单格式损坏：{e}")))?;
            let check = check_manifest(&resolved_path, &manifest);
            if let Some(first) = check.problems.into_iter().next() {
                return Err(AppError::Validation(first));
            }
            Some(manifest)
        } else {
            None
        }
    } else {
        None
    };

    // 1. Integrity & schema version check on backup file
    let backup_version = {
        let bconn = Connection::open_with_flags(&backup_db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let integrity: String =
            bconn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        if integrity != "ok" {
            return Err(AppError::Validation(format!(
                "备份文件完整性校验失败：{integrity}"
            )));
        }
        let ver: i64 = bconn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
                [],
                |r| r.get(0),
            )
            .map_err(|e| AppError::Validation(format!("备份文件缺少有效 Schema 版本：{e}")))?;
        ver
    };

    let current_version = db.with_conn(migrations::current_version)?;
    if backup_version > current_version {
        return Err(AppError::Validation(format!(
            "备份文件 Schema 版本 ({backup_version}) 高于当前应用版本 ({current_version})，请先升级应用"
        )));
    }

    // 2. Auto safety snapshot before overwriting live database
    let safety = backup_database(db)?;
    let backup_path_str = backup_db_path.to_string_lossy().to_string();

    // 3. Transactional restore inside savepoint
    db.with_conn(|conn| {
        conn.execute("PRAGMA foreign_keys = OFF", [])?;
        let res = in_savepoint(conn, "sp_restore_backup", |tx| {
            // Remember this device's sync identity & cursor state; restoring a
            // workspace backup must not clone another device's ID onto this machine.
            let sync_keys = [
                "sync_device_id",
                "sync_hlc_floor",
                "sync_local_counter",
                "sync_last_feed_seq",
                "sync_last_sync_at",
            ];
            let mut preserved_sync: Vec<(String, String, String)> = Vec::new();
            for key in sync_keys {
                let row: Option<(String, String)> = tx
                    .query_row(
                        "SELECT value, updated_at FROM app_settings WHERE key = ?1",
                        params![key],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .ok();
                if let Some((value, updated_at)) = row {
                    preserved_sync.push((key.to_string(), value, updated_at));
                }
            }
            let before_entities = super::sync_v2::collect_all_entity_ids(tx).unwrap_or_default();
            tx.execute("UPDATE app_settings SET value = '1' WHERE key = 'sync_suppress'", [])?;
            tx.execute("ATTACH DATABASE ?1 AS restore_src", params![backup_path_str])?;
            let tables = [
                "note_revisions",
                "card_review_logs",
                "flashcards",
                "annotations",
                "excerpts",
                "document_relations",
                "note_links",
                "ai_messages",
                "ai_conversations",
                "ai_providers",
                "reading_articles",
                "reading_translations",
                "sync_kv",
                "study_goals",
                "notes",
                "documents",
                "courses",
                "app_settings",
                "workspace_layouts",
            ];
            for tbl in tables {
                let exists_in_src: i64 = tx.query_row(
                    "SELECT COUNT(*) FROM restore_src.sqlite_master WHERE type = 'table' AND name = ?1",
                    params![tbl],
                    |r| r.get(0),
                )?;
                tx.execute(&format!("DELETE FROM main.{tbl}"), [])?;
                if exists_in_src > 0 {
                    let main_cols = table_columns(tx, "main", tbl)?;
                    let src_cols = table_columns(tx, "restore_src", tbl)?;
                    // Only copy columns present on both sides so a backup made by
                    // an older schema (lacking newly-added columns) still restores
                    // instead of failing because `SELECT *` returns the wrong arity.
                    let common_cols: Vec<String> = main_cols
                        .into_iter()
                        .filter(|col| src_cols.contains(col))
                        .collect();
                    if !common_cols.is_empty() {
                        let cols = common_cols.join(", ");
                        tx.execute(
                            &format!(
                                "INSERT INTO main.{tbl} ({cols}) SELECT {cols} FROM restore_src.{tbl}"
                            ),
                            [],
                        )?;
                    }
                }
            }
            tx.execute("INSERT INTO notes_fts(notes_fts) VALUES('rebuild')", [])?;
            for (key, value, updated_at) in preserved_sync {
                tx.execute(
                    "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                    params![key, value, updated_at],
                )?;
            }
            // Propagate the restored state to peers: every surviving row gets a new
            // change entry, and rows that vanished become hard purges.
            super::sync_v2::mark_missing_as_purged(tx, &before_entities)?;
            super::sync_v2::mark_all_changed(tx)?;
            tx.execute(
                "UPDATE app_settings SET value = '0', updated_at = ?1 WHERE key = 'sync_suppress'",
                params![super::repo::now_iso()],
            )?;
            Ok(())
        });
        let _ = conn.execute("DETACH DATABASE restore_src", []);
        let _ = conn.execute("PRAGMA foreign_keys = ON", []);
        res?;
        if backup_version < current_version {
            migrations::run(conn)?;
        }
        Ok(())
    })?;

    // 4. Restore assets (library/, clips/, noteforge_ink/) from the bundle into the data dir.
    let restored_attachments = if is_bundle {
        let data_dir = db.path().parent().unwrap_or_else(|| Path::new("."));
        copy_bundle_assets_to_data_dir(&resolved_path, manifest_opt.as_ref(), data_dir)?
    } else {
        0
    };

    Ok(RestoreResult {
        restored_from: resolved_path.display().to_string(),
        safety_backup_path: safety.path,
        schema_version: current_version,
        attachment_count: restored_attachments,
    })
}

pub fn export_workspace_markdown(
    conn: &Connection,
    course_id: Option<&str>,
) -> AppResult<ExportResult> {
    let courses = list_courses(conn)?;
    let selected_courses: Vec<_> = match course_id {
        Some(id) => courses.into_iter().filter(|c| c.id == id).collect(),
        None => courses,
    };

    let mut md = String::from("# NoteForge · 知枢导出笔记\n\n");
    let mut note_count = 0usize;

    for course in &selected_courses {
        let notes = list_notes(conn, Some(&course.id), Some(500))?;
        note_count += notes.len();
        md.push_str(&format!("## {}\n", course.name));
        if !course.semester.trim().is_empty() {
            md.push_str(&format!("- 学期：{}\n", course.semester));
        }
        md.push_str(&format!("- 状态：{}\n\n", course.status));

        for note in notes {
            md.push_str(&format!("### {}\n", note.title));
            if !note.tags.is_empty() {
                let tags = note
                    .tags
                    .iter()
                    .map(|t| format!("#{t}"))
                    .collect::<Vec<_>>()
                    .join(" ");
                md.push_str(&format!("> 类型：{} · 标签：{tags}\n\n", note.note_type));
            } else {
                md.push_str(&format!("> 类型：{}\n\n", note.note_type));
            }
            if !note.content_md.trim().is_empty() {
                md.push_str(note.content_md.trim());
                md.push_str("\n\n");
            }
        }
    }

    Ok(ExportResult {
        markdown: md,
        course_count: selected_courses.len(),
        note_count,
    })
}

/// Generates a focused pre-exam sprint pack containing mistake notes,
/// questions, summaries, and high-lapse flashcards.
pub fn export_exam_sprint_pack(
    conn: &Connection,
    course_id: Option<&str>,
) -> AppResult<ExportResult> {
    use crate::db::flashcards::list_flashcards;

    let courses = list_courses(conn)?;
    let selected_courses: Vec<_> = match course_id {
        Some(id) => courses.into_iter().filter(|c| c.id == id).collect(),
        None => courses,
    };

    let mut md = String::from("# NoteForge · 考前急救包（错题与高频遗忘考点汇总）\n\n");
    let mut note_count = 0usize;

    for course in &selected_courses {
        let notes = list_notes(conn, Some(&course.id), Some(500))?;
        let focus_notes: Vec<_> = notes
            .into_iter()
            .filter(|n| matches!(n.note_type.as_str(), "mistake" | "summary" | "outline"))
            .collect();
        let cards = list_flashcards(conn, Some(&course.id), false, Some(500))?;
        let hard_cards: Vec<_> = cards
            .into_iter()
            .filter(|c| c.lapses > 0 || c.state == 1 || c.state == 3)
            .collect();

        if focus_notes.is_empty() && hard_cards.is_empty() {
            continue;
        }

        note_count += focus_notes.len();
        md.push_str(&format!("## {}\n", course.name));
        if let Some(date) = &course.exam_date {
            md.push_str(&format!("- 目标考试日期：{date}\n"));
        }
        md.push('\n');

        if !focus_notes.is_empty() {
            md.push_str("### 错题 / 疑难 / 核心摘要\n\n");
            for note in focus_notes {
                md.push_str(&format!("#### [{}] {}\n\n", note.note_type, note.title));
                if !note.content_md.trim().is_empty() {
                    md.push_str(note.content_md.trim());
                    md.push_str("\n\n");
                }
            }
        }

        if !hard_cards.is_empty() {
            md.push_str("### 高频遗忘闪卡\n\n");
            for (idx, card) in hard_cards.iter().enumerate() {
                md.push_str(&format!(
                    "{}. **问**：{}\n   - **答**：{}（遗忘 {} 次）\n\n",
                    idx + 1,
                    card.front_md.replace('\n', " "),
                    card.back_md.replace('\n', " "),
                    card.lapses
                ));
            }
        }
    }

    Ok(ExportResult {
        markdown: md,
        course_count: selected_courses.len(),
        note_count,
    })
}
