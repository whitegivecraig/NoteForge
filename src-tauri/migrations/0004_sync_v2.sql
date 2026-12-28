-- NoteForge / 知枢 — schema v4
-- Sync engine 2.0 data layer: local change log with HLC, conflict records,
-- per-peer cursors and content-addressed attachment manifest.
-- Also backfills the change log from existing rows so a fresh device can
-- bootstrap incrementally from device feeds.

CREATE TABLE IF NOT EXISTS sync_changes (
    seq          INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id    TEXT NOT NULL,
    entity_type  TEXT NOT NULL CHECK (entity_type IN ('course', 'note', 'flashcard', 'document', 'excerpt', 'annotation', 'review_log')),
    entity_id    TEXT NOT NULL,
    op           TEXT NOT NULL CHECK (op IN ('upsert', 'purge')),
    hlc          TEXT NOT NULL,
    created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sync_changes_entity ON sync_changes (entity_type, entity_id, seq DESC);

CREATE TABLE IF NOT EXISTS sync_conflicts (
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
    status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'local', 'remote', 'both')),
    created_at     TEXT NOT NULL,
    resolved_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_conflicts_status ON sync_conflicts (status, created_at DESC);

CREATE TABLE IF NOT EXISTS sync_peer_cursors (
    peer_device_id  TEXT PRIMARY KEY NOT NULL,
    last_seq        INTEGER NOT NULL DEFAULT 0,
    last_hlc        TEXT NOT NULL DEFAULT '',
    last_synced_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_attachments (
    file_path   TEXT PRIMARY KEY NOT NULL,
    sha256      TEXT NOT NULL,
    bytes       INTEGER NOT NULL,
    updated_at  TEXT NOT NULL
);

-- Sync device identity and hybrid logical clock state (kept in app_settings so
-- SQL triggers can read/update it atomically with every local write).
INSERT OR IGNORE INTO app_settings (key, value, updated_at)
VALUES ('sync_device_id', lower(hex(randomblob(16))), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
INSERT OR IGNORE INTO app_settings (key, value, updated_at)
VALUES ('sync_hlc_floor', '0', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
INSERT OR IGNORE INTO app_settings (key, value, updated_at)
VALUES ('sync_local_counter', '0', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
INSERT OR IGNORE INTO app_settings (key, value, updated_at)
VALUES ('sync_suppress', '0', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Backfill existing rows as pending changes for this device (bootstrap baseline).
INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'course', id, 'upsert',
       printf('%020d-%010d-%s',
              CAST(strftime('%s', 'now') AS INTEGER) * 1000,
              CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
              (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM courses;
INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'note', id, 'upsert',
       printf('%020d-%010d-%s',
              CAST(strftime('%s', 'now') AS INTEGER) * 1000,
              CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
              (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM notes;
INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'flashcard', id, 'upsert',
       printf('%020d-%010d-%s',
              CAST(strftime('%s', 'now') AS INTEGER) * 1000,
              CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
              (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM flashcards;
INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'document', id, 'upsert',
       printf('%020d-%010d-%s',
              CAST(strftime('%s', 'now') AS INTEGER) * 1000,
              CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
              (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM documents;
INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'excerpt', id, 'upsert',
       printf('%020d-%010d-%s',
              CAST(strftime('%s', 'now') AS INTEGER) * 1000,
              CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
              (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM excerpts;
INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'annotation', id, 'upsert',
       printf('%020d-%010d-%s',
              CAST(strftime('%s', 'now') AS INTEGER) * 1000,
              CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
              (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM annotations;
INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'review_log', id, 'upsert',
       printf('%020d-%010d-%s',
              CAST(strftime('%s', 'now') AS INTEGER) * 1000,
              CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
              (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM card_review_logs;

-- ---------------------------------------------------------------------------
-- Change-capture triggers (skipped while sync_suppress = '1' during imports/restores)
-- ---------------------------------------------------------------------------

CREATE TRIGGER IF NOT EXISTS sync_courses_ai AFTER INSERT ON courses
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'course', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_courses_au AFTER UPDATE ON courses
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'course', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_courses_ad AFTER DELETE ON courses
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'course' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'course', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_notes_ai AFTER INSERT ON notes
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'note', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_notes_au AFTER UPDATE ON notes
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'note', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_notes_ad AFTER DELETE ON notes
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'note' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'note', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_flashcards_ai AFTER INSERT ON flashcards
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'flashcard', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_flashcards_au AFTER UPDATE ON flashcards
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'flashcard', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_flashcards_ad AFTER DELETE ON flashcards
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'flashcard' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'flashcard', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_documents_ai AFTER INSERT ON documents
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'document', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_documents_au AFTER UPDATE ON documents
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'document', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_documents_ad AFTER DELETE ON documents
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'document' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'document', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_excerpts_ai AFTER INSERT ON excerpts
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'excerpt', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_excerpts_au AFTER UPDATE ON excerpts
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'excerpt', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_excerpts_ad AFTER DELETE ON excerpts
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'excerpt' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'excerpt', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_annotations_ai AFTER INSERT ON annotations
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'annotation', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_annotations_au AFTER UPDATE ON annotations
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'annotation', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_annotations_ad AFTER DELETE ON annotations
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'annotation' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'annotation', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_review_logs_ai AFTER INSERT ON card_review_logs
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'review_log', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_review_logs_au AFTER UPDATE ON card_review_logs
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'review_log', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_review_logs_ad AFTER DELETE ON card_review_logs
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'review_log' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'review_log', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;