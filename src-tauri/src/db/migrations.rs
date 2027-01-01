use std::collections::HashSet;

use rusqlite::{params, Connection};

use crate::error::{AppError, AppResult};

pub struct Migration {
    pub version: i64,
    pub name: &'static str,
    pub sql: &'static str,
}

/// Ordered, append-only list of schema migrations.
///
/// Each entry is embedded into the binary at compile time, so upgrading the app
/// never depends on loose SQL files being present on the user's device.
pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "0001_init",
        sql: include_str!("../../migrations/0001_init.sql"),
    },
    Migration {
        version: 2,
        name: "0002_exam_prep",
        sql: include_str!("../../migrations/0002_exam_prep.sql"),
    },
    Migration {
        version: 3,
        name: "0003_data_sovereignty",
        sql: include_str!("../../migrations/0003_data_sovereignty.sql"),
    },
    Migration {
        version: 4,
        name: "0004_sync_v2",
        sql: include_str!("../../migrations/0004_sync_v2.sql"),
    },
    Migration {
        version: 5,
        name: "0005_sync_field_bases",
        sql: include_str!("../../migrations/0005_sync_field_bases.sql"),
    },
    Migration {
        version: 6,
        name: "0006_deadlines",
        sql: include_str!("../../migrations/0006_deadlines.sql"),
    },
    Migration {
        version: 7,
        name: "0007_harness_tasks",
        sql: include_str!("../../migrations/0007_harness_tasks.sql"),
    },
    Migration {
        version: 8,
        name: "0008_harness_sync",
        sql: include_str!("../../migrations/0008_harness_sync.sql"),
    },
    Migration {
        version: 9,
        name: "0009_harness_target_worker",
        sql: include_str!("../../migrations/0009_harness_target_worker.sql"),
    },
    Migration {
        version: 10,
        name: "0010_sync_deadlines",
        sql: include_str!("../../migrations/0010_sync_deadlines.sql"),
    },
    Migration {
        version: 11,
        name: "0011_sync_ai_providers",
        sql: include_str!("../../migrations/0011_sync_ai_providers.sql"),
    },
    Migration {
        version: 12,
        name: "0012_sync_reading_library",
        sql: include_str!("../../migrations/0012_sync_reading_library.sql"),
    },
    Migration {
        version: 13,
        name: "0013_harness_soft_delete",
        sql: include_str!("../../migrations/0013_harness_soft_delete.sql"),
    },
    Migration {
        version: 14,
        name: "0014_sync_v2_hardening",
        sql: include_str!("../../migrations/0014_sync_v2_hardening.sql"),
    },
    Migration {
        version: 15,
        name: "0015_sync_conflict_dismissed",
        sql: include_str!("../../migrations/0015_sync_conflict_dismissed.sql"),
    },
    Migration {
        version: 16,
        name: "0016_sync_study_goals",
        sql: include_str!("../../migrations/0016_sync_study_goals.sql"),
    },
    Migration {
        version: 17,
        name: "0017_sync_user_state",
        sql: include_str!("../../migrations/0017_sync_user_state.sql"),
    },
    Migration {
        version: 18,
        name: "0018_harness_reliability",
        sql: include_str!("../../migrations/0018_harness_reliability.sql"),
    },
];

/// Applies all migrations that are not yet recorded in `schema_migrations`.
///
/// Each migration runs inside its own transaction: either the whole script and
/// its bookkeeping row commit together, or nothing changes.
pub fn run(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_migrations (
            version    INTEGER PRIMARY KEY NOT NULL,
            name       TEXT NOT NULL,
            applied_at TEXT NOT NULL
        );",
    )?;

    let applied = applied_versions(conn)?;

    for migration in MIGRATIONS {
        if applied.contains(&migration.version) {
            continue;
        }
        if migration.version <= current_version(conn)? {
            return Err(AppError::Migration(format!(
                "迁移 {} 的版本号 {} 小于等于当前 schema 版本，迁移列表必须单调递增",
                migration.name,
                migration.version
            )));
        }

        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(migration.sql).map_err(|err| {
            AppError::Migration(format!("{} 执行失败：{err}", migration.name))
        })?;
        tx.execute(
            "INSERT INTO schema_migrations (version, name, applied_at)
             VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
            params![migration.version, migration.name],
        )?;
        tx.pragma_update(None, "user_version", migration.version)?;
        tx.commit()?;
    }

    Ok(())
}

/// Highest schema version known to this build.
pub fn latest_version() -> i64 {
    MIGRATIONS.iter().map(|m| m.version).max().unwrap_or(0)
}

/// Returns the recorded schema version, or `None` when the database has no
/// `schema_migrations` table yet (brand-new or pre-versioning database).
pub fn existing_version(conn: &Connection) -> AppResult<Option<i64>> {
    let has_table: bool = conn.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'
         )",
        [],
        |row| row.get(0),
    )?;
    if has_table {
        Ok(Some(current_version(conn)?))
    } else {
        Ok(None)
    }
}

pub fn current_version(conn: &Connection) -> AppResult<i64> {
    let version: i64 = conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |row| row.get(0),
    )?;
    Ok(version)
}

pub fn applied_versions(conn: &Connection) -> AppResult<HashSet<i64>> {
    let mut stmt = conn.prepare("SELECT version FROM schema_migrations")?;
    let rows = stmt.query_map([], |row| row.get::<_, i64>(0))?;
    let mut versions = HashSet::new();
    for row in rows {
        versions.insert(row?);
    }
    Ok(versions)
}
