-- NoteForge / 知枢 — schema v16
-- 学习每日目标（单词本每日词量 + 闪卡每日目标）进入跨端同步：
-- 1) 新建 study_goals 表（id 固定为 vocab_daily_goal / flashcard_daily_goal，updated_at 为毫秒整数，LWW）。
-- 2) sync_changes CHECK 约束追加 'study_goal' 并重建（原表数据保留）。
-- 3) 重建既有同步触发器 + 新增 study_goals 的三个触发器。

CREATE TABLE IF NOT EXISTS study_goals (
    id         TEXT PRIMARY KEY NOT NULL,
    value      INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

DROP TABLE IF EXISTS sync_changes_new;
CREATE TABLE sync_changes_new (
    seq          INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id    TEXT NOT NULL,
    entity_type  TEXT NOT NULL CHECK (entity_type IN ('course', 'note', 'flashcard', 'document', 'excerpt', 'annotation', 'review_log', 'harness_task', 'deadline', 'ai_provider', 'reading_article', 'reading_translation', 'study_goal')),
    entity_id    TEXT NOT NULL,
    op           TEXT NOT NULL CHECK (op IN ('upsert', 'purge')),
    hlc          TEXT NOT NULL,
    created_at   TEXT NOT NULL
);
INSERT INTO sync_changes_new (seq, device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT seq, device_id, entity_type, entity_id, op, hlc, created_at FROM sync_changes;
DROP TRIGGER IF EXISTS sync_courses_ai;
DROP TRIGGER IF EXISTS sync_courses_au;
DROP TRIGGER IF EXISTS sync_courses_ad;
DROP TRIGGER IF EXISTS sync_notes_ai;
DROP TRIGGER IF EXISTS sync_notes_au;
DROP TRIGGER IF EXISTS sync_notes_ad;
DROP TRIGGER IF EXISTS sync_flashcards_ai;
DROP TRIGGER IF EXISTS sync_flashcards_au;
DROP TRIGGER IF EXISTS sync_flashcards_ad;
DROP TRIGGER IF EXISTS sync_documents_ai;
DROP TRIGGER IF EXISTS sync_documents_au;
DROP TRIGGER IF EXISTS sync_documents_ad;
DROP TRIGGER IF EXISTS sync_excerpts_ai;
DROP TRIGGER IF EXISTS sync_excerpts_au;
DROP TRIGGER IF EXISTS sync_excerpts_ad;
DROP TRIGGER IF EXISTS sync_annotations_ai;
DROP TRIGGER IF EXISTS sync_annotations_au;
DROP TRIGGER IF EXISTS sync_annotations_ad;
DROP TRIGGER IF EXISTS sync_review_logs_ai;
DROP TRIGGER IF EXISTS sync_review_logs_au;
DROP TRIGGER IF EXISTS sync_review_logs_ad;
DROP TRIGGER IF EXISTS sync_harness_tasks_ai;
DROP TRIGGER IF EXISTS sync_harness_tasks_au;
DROP TRIGGER IF EXISTS sync_harness_tasks_ad;
DROP TRIGGER IF EXISTS sync_deadlines_ai;
DROP TRIGGER IF EXISTS sync_deadlines_au;
DROP TRIGGER IF EXISTS sync_deadlines_ad;
DROP TRIGGER IF EXISTS sync_ai_providers_ai;
DROP TRIGGER IF EXISTS sync_ai_providers_au;
DROP TRIGGER IF EXISTS sync_ai_providers_ad;
DROP TRIGGER IF EXISTS sync_reading_articles_ai;
DROP TRIGGER IF EXISTS sync_reading_articles_au;
DROP TRIGGER IF EXISTS sync_reading_articles_ad;
DROP TRIGGER IF EXISTS sync_reading_translations_ai;
DROP TRIGGER IF EXISTS sync_reading_translations_au;
DROP TRIGGER IF EXISTS sync_reading_translations_ad;
DROP TRIGGER IF EXISTS sync_study_goals_ai;
DROP TRIGGER IF EXISTS sync_study_goals_au;
DROP TRIGGER IF EXISTS sync_study_goals_ad;
DROP TRIGGER IF EXISTS sync_sync_kv_ai;
DROP TRIGGER IF EXISTS sync_sync_kv_au;
DROP TRIGGER IF EXISTS sync_sync_kv_ad;
DROP TRIGGER IF EXISTS sync_ai_conversations_ai;
DROP TRIGGER IF EXISTS sync_ai_conversations_au;
DROP TRIGGER IF EXISTS sync_ai_conversations_ad;
DROP TRIGGER IF EXISTS sync_ai_messages_ai;
DROP TRIGGER IF EXISTS sync_ai_messages_au;
DROP TRIGGER IF EXISTS sync_ai_messages_ad;
DROP TRIGGER IF EXISTS sync_note_revisions_ai;
DROP TRIGGER IF EXISTS sync_note_revisions_ad;
DROP TABLE sync_changes;
ALTER TABLE sync_changes_new RENAME TO sync_changes;
CREATE INDEX IF NOT EXISTS idx_sync_changes_entity ON sync_changes (entity_type, entity_id, seq DESC);
-- Recreate all existing sync triggers so they point at the rebuilt table.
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

CREATE TRIGGER IF NOT EXISTS sync_harness_tasks_ai AFTER INSERT ON harness_tasks
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'harness_task', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_harness_tasks_au AFTER UPDATE ON harness_tasks
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'harness_task', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_harness_tasks_ad AFTER DELETE ON harness_tasks
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'harness_task' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'harness_task', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_deadlines_ai AFTER INSERT ON deadlines
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'deadline', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_deadlines_au AFTER UPDATE ON deadlines
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'deadline', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_deadlines_ad AFTER DELETE ON deadlines
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'deadline' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'deadline', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_ai_providers_ai AFTER INSERT ON ai_providers
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'ai_provider', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_ai_providers_au AFTER UPDATE ON ai_providers
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'ai_provider', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_ai_providers_ad AFTER DELETE ON ai_providers
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    DELETE FROM sync_changes WHERE entity_type = 'ai_provider' AND entity_id = OLD.id;
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'ai_provider', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_reading_articles_ai AFTER INSERT ON reading_articles
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'reading_article', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_reading_articles_au AFTER UPDATE ON reading_articles
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'reading_article', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_reading_articles_ad AFTER DELETE ON reading_articles
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    DELETE FROM sync_changes WHERE entity_type = 'reading_article' AND entity_id = OLD.id;
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'reading_article', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

CREATE TRIGGER IF NOT EXISTS sync_reading_translations_ai AFTER INSERT ON reading_translations
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'reading_translation', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_reading_translations_au AFTER UPDATE ON reading_translations
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'reading_translation', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_reading_translations_ad AFTER DELETE ON reading_translations
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    DELETE FROM sync_changes WHERE entity_type = 'reading_translation' AND entity_id = OLD.id;
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'reading_translation', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_study_goals_ai AFTER INSERT ON study_goals
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'study_goal', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_study_goals_au AFTER UPDATE ON study_goals
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'study_goal', NEW.id, 'upsert',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;
CREATE TRIGGER IF NOT EXISTS sync_study_goals_ad AFTER DELETE ON study_goals
WHEN COALESCE((SELECT value FROM app_settings WHERE key = 'sync_suppress'), '0') <> '1'
BEGIN
    DELETE FROM sync_changes WHERE entity_type = 'study_goal' AND entity_id = OLD.id;
    UPDATE app_settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'sync_local_counter';
    INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
    SELECT (SELECT value FROM app_settings WHERE key = 'sync_device_id'), 'study_goal', OLD.id, 'purge',
           printf('%020d-%010d-%s',
                  MAX(CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST((SELECT value FROM app_settings WHERE key = 'sync_hlc_floor') AS INTEGER)),
                  CAST((SELECT value FROM app_settings WHERE key = 'sync_local_counter') AS INTEGER),
                  (SELECT value FROM app_settings WHERE key = 'sync_device_id')),
           strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
END;

