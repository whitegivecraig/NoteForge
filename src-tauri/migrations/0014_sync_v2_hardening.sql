-- NoteForge / 知枢 — schema v14
-- 同步引擎加固（Phase 1）：
-- 1) sync_peer_bases 记录「我们确认对端实际持有」的快照及对应 HLC。
--    base_hlc 只在观察到对端的新版本时单调推进；旧版数据迁移后 base_hlc 为空字符串，
--    表示该基线来源不明（不能作为可靠三方合并的共同祖先，直到下一次观察刷新）。
--    这里用重建表而不是 ALTER ADD COLUMN，使迁移被重放时也保持幂等。

CREATE TABLE sync_peer_bases_new (
    peer_device_id  TEXT NOT NULL,
    entity_type     TEXT NOT NULL CHECK (entity_type IN ('course', 'note', 'flashcard')),
    entity_id       TEXT NOT NULL,
    snapshot_json   TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    base_hlc        TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (peer_device_id, entity_type, entity_id)
);

INSERT INTO sync_peer_bases_new
    (peer_device_id, entity_type, entity_id, snapshot_json, updated_at, base_hlc)
SELECT peer_device_id, entity_type, entity_id, snapshot_json, updated_at, ''
FROM sync_peer_bases;

DROP TABLE sync_peer_bases;
ALTER TABLE sync_peer_bases_new RENAME TO sync_peer_bases;
CREATE INDEX IF NOT EXISTS idx_sync_peer_bases_entity ON sync_peer_bases (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_sync_peer_bases_entity_hlc
    ON sync_peer_bases (entity_type, entity_id, peer_device_id);
