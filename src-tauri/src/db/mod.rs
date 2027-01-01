pub mod ai;
pub mod deadlines;
pub mod documents;
pub mod flashcards;
pub mod harness;
pub mod history;
pub mod migrations;
pub mod reading;
pub mod recycle;
pub mod repo;
pub mod selftest;
pub mod study_goals;
pub mod sync_kv;
pub mod sync;
pub mod sync_v2;
pub mod system;
pub mod transfer;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use rusqlite::{params, Connection};

use crate::error::{AppError, AppResult};

/// Thread-safe SQLite handle shared through Tauri managed state.
///
/// SQLite WAL allows concurrent readers, but for Phase 1 a single serialized
/// connection behind a mutex keeps writes deterministic and trivially safe on
/// both desktop and Android. Heavy/async workloads can move to a small pool
/// later without changing the command surface.
pub struct Database {
    conn: Mutex<Connection>,
    path: PathBuf,
}

impl Database {
    /// Opens (or creates) the database file, applies connection pragmas and
    /// runs every pending migration before returning.
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let existed_with_data = fs::metadata(path).map(|meta| meta.len() > 0).unwrap_or(false);
        let conn = Connection::open(path)?;
        configure(&conn)?;
        if existed_with_data {
            // Snapshot an existing database before applying any pending migration, so a
            // failed upgrade can always be rolled back from `<data>/backups/`.
            let latest = migrations::latest_version();
            let current = migrations::existing_version(&conn)?.unwrap_or(0);
            if current < latest {
                snapshot_before_migration(&conn, path, current, latest)?;
            }
        }
        migrations::run(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
            path: path.to_path_buf(),
        })
    }

    /// In-memory database used by unit/integration tests.
    pub fn open_in_memory() -> AppResult<Self> {
        let conn = Connection::open_in_memory()?;
        configure(&conn)?;
        migrations::run(&conn)?;
        Ok(Self {
            conn: Mutex::new(conn),
            path: PathBuf::from(":memory:"),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Runs `f` with exclusive access to the connection.
    pub fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> AppResult<T>) -> AppResult<T> {
        let guard = self.conn.lock().map_err(|_| AppError::Lock)?;
        f(&guard)
    }
}

/// Writes a `VACUUM INTO` snapshot of the database before a schema migration runs.
///
/// The snapshot lands in `<data_dir>/backups/` using the `noteforge-backup-*` prefix
/// so it also shows up in the in-app backup list for one-click rollback. If the
/// snapshot cannot be written the migration is aborted rather than risk data loss.
fn snapshot_before_migration(
    conn: &Connection,
    db_path: &Path,
    from_version: i64,
    to_version: i64,
) -> AppResult<PathBuf> {
    let data_dir = db_path.parent().unwrap_or_else(|| Path::new("."));
    let backups_dir = data_dir.join("backups");
    fs::create_dir_all(&backups_dir)?;
    let stamp = crate::db::repo::now_iso().replace([':', '.'], "-");
    let snapshot_path = backups_dir.join(format!(
        "noteforge-backup-premigrate-v{from_version}-to-v{to_version}-{stamp}.db"
    ));
    let target = snapshot_path.to_string_lossy().to_string();
    conn.execute("VACUUM INTO ?1", params![target])
        .map_err(|err| {
            AppError::Migration(format!(
                "升级前自动备份失败（未执行 v{to_version} 迁移）：{err}"
            ))
        })?;
    Ok(snapshot_path)
}

/// Applies pragmas that are required for every connection.
///
/// `journal_mode = WAL` must run outside a transaction; on in-memory databases
/// SQLite answers `memory` instead, which is fine for tests.
pub fn configure(conn: &Connection) -> AppResult<()> {
    conn.busy_timeout(Duration::from_secs(5))?;
    let _mode: String = conn.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    conn.pragma_update(None, "temp_store", "MEMORY")?;
    Ok(())
}
