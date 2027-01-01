-- NoteForge / 知枢 — schema v15
-- 冲突中心「忽略 / 全部忽略（保留当前）」：sync_conflicts.status 允许 dismissed。
-- SQLite 不能修改 CHECK 约束，重建表；脚本可重放（新表已存在时先删）。

DROP TABLE IF EXISTS sync_conflicts_new;
CREATE TABLE sync_conflicts_new (
    id             TEXT PRIMARY KEY NOT NULL,
    entity_type    TEXT NOT NULL,
    entity_id      TEXT NOT NULL,
    entity_label   TEXT NOT NULL DEFAULT '',
    fields_json    TEXT NOT NULL DEFAULT '[]',
    local_json     TEXT NOT NULL,
    remote_json    TEXT NOT NULL,
    local_hlc      TEXT NOT NULL DEFAULT '',
    remote_hlc     TEXT NOT NULL DEFAULT '',
    local_device   TEXT NOT NULL DEFAULT '',
    remote_device  TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'local', 'remote', 'both', 'dismissed')),
    created_at     TEXT NOT NULL,
    resolved_at    TEXT
);

INSERT INTO sync_conflicts_new
    (id, entity_type, entity_id, entity_label, fields_json, local_json, remote_json,
     local_hlc, remote_hlc, local_device, remote_device, status, created_at, resolved_at)
SELECT
    id, entity_type, entity_id, entity_label, fields_json, local_json, remote_json,
    local_hlc, remote_hlc, local_device, remote_device, status, created_at, resolved_at
FROM sync_conflicts;

DROP TABLE sync_conflicts;
ALTER TABLE sync_conflicts_new RENAME TO sync_conflicts;
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status ON sync_conflicts (status, created_at DESC);
