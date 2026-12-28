-- NoteForge / 知枢 — schema v3
-- Data sovereignty: per-note revision history (local snapshots for diff + restore).
-- Recycle-bin retention is stored in app_settings (`recycle_retention_days`),
-- which already exists since v1 and needs no schema change.

CREATE TABLE IF NOT EXISTS note_revisions (
    id          TEXT PRIMARY KEY NOT NULL,
    note_id     TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    course_id   TEXT NOT NULL,
    title       TEXT NOT NULL DEFAULT '',
    content_md  TEXT NOT NULL DEFAULT '',
    note_type   TEXT NOT NULL DEFAULT 'note'
                CHECK (note_type IN ('note', 'outline', 'mistake', 'summary', 'handwriting')),
    tags_json   TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json)),
    source      TEXT NOT NULL DEFAULT 'update'
                CHECK (source IN ('create', 'update', 'restore')),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_note_revisions_note
    ON note_revisions (note_id, created_at DESC);