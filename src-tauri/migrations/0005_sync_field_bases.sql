-- NoteForge / 知枢 — schema v5
-- Per-peer last-synced entity snapshots, used as the common ancestor for
-- field-level automatic merging during sync (non-conflicting fields merge
-- automatically; only fields changed differently on both sides become conflicts).

CREATE TABLE IF NOT EXISTS sync_peer_bases (
    peer_device_id  TEXT NOT NULL,
    entity_type     TEXT NOT NULL CHECK (entity_type IN ('course', 'note', 'flashcard')),
    entity_id       TEXT NOT NULL,
    snapshot_json   TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (peer_device_id, entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_sync_peer_bases_entity ON sync_peer_bases (entity_type, entity_id);