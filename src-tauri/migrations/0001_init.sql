-- NoteForge / 知枢 — schema v1
-- -----------------------------------------------------------------------------
-- Design rules:
--   * Every primary key is an application-generated UUID (TEXT).
--   * Every business table carries created_at / updated_at / deleted_at (soft delete)
--     so rows can be incrementally synced across devices by updated_at.
--   * All timestamps are UTC ISO-8601 strings.
--   * API keys are NEVER stored here: ai_providers.api_key_ref points to a
--     Keychain / Android Keystore entry that is resolved in Rust at call time.
-- -----------------------------------------------------------------------------

-- 1. Course workspaces ---------------------------------------------------------
CREATE TABLE IF NOT EXISTS courses (
    id          TEXT PRIMARY KEY NOT NULL,
    name        TEXT NOT NULL,
    semester    TEXT NOT NULL DEFAULT '',
    color       TEXT NOT NULL DEFAULT '#3d5d82',
    status      TEXT NOT NULL DEFAULT 'active'
                CHECK (status IN ('active', 'exam_sprint', 'archived')),
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_courses_status
    ON courses (status, sort_order)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_courses_updated
    ON courses (updated_at);

-- 2. Documents (course slides, textbooks, problem sets) ------------------------
CREATE TABLE IF NOT EXISTS documents (
    id              TEXT PRIMARY KEY NOT NULL,
    course_id       TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    title           TEXT NOT NULL,
    file_type       TEXT NOT NULL DEFAULT 'pdf'
                    CHECK (file_type IN ('pdf', 'epub', 'markdown', 'other')),
    file_path       TEXT NOT NULL,
    file_hash       TEXT,
    page_count      INTEGER NOT NULL DEFAULT 0 CHECK (page_count >= 0),
    last_read_page  INTEGER NOT NULL DEFAULT 0 CHECK (last_read_page >= 0),
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_documents_course
    ON documents (course_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_documents_hash
    ON documents (file_hash);

CREATE INDEX IF NOT EXISTS idx_documents_updated
    ON documents (updated_at);

-- 3. Related-book bindings -----------------------------------------------------
CREATE TABLE IF NOT EXISTS document_relations (
    id              TEXT PRIMARY KEY NOT NULL,
    course_id       TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    primary_doc_id  TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    related_doc_id  TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    relation_label  TEXT NOT NULL DEFAULT '参考教材',
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at      TEXT,
    CHECK (primary_doc_id <> related_doc_id)
);

CREATE INDEX IF NOT EXISTS idx_document_relations_primary
    ON document_relations (primary_doc_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_document_relations_related
    ON document_relations (related_doc_id)
    WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_document_relations_active
    ON document_relations (primary_doc_id, related_doc_id, relation_label)
    WHERE deleted_at IS NULL;

-- 4. Excerpts pulled from PDF (text selection or image crop) -------------------
-- rect_json stores normalized coordinates in 0.0..=1.0:
--   {"x":0.12,"y":0.34,"w":0.56,"h":0.08} or {"x1":..,"y1":..,"x2":..,"y2":..}
CREATE TABLE IF NOT EXISTS excerpts (
    id               TEXT PRIMARY KEY NOT NULL,
    document_id      TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    page_number      INTEGER NOT NULL CHECK (page_number >= 1),
    excerpt_type     TEXT NOT NULL CHECK (excerpt_type IN ('text', 'image_crop')),
    content_text     TEXT,
    crop_image_path  TEXT,
    rect_json        TEXT NOT NULL CHECK (json_valid(rect_json)),
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at       TEXT,
    CHECK (
        (excerpt_type = 'text' AND content_text IS NOT NULL)
        OR (excerpt_type = 'image_crop' AND crop_image_path IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_excerpts_document_page
    ON excerpts (document_id, page_number)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_excerpts_updated
    ON excerpts (updated_at);

-- 5. PDF annotations & normalized handwriting ----------------------------------
CREATE TABLE IF NOT EXISTS annotations (
    id             TEXT PRIMARY KEY NOT NULL,
    document_id    TEXT NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    page_number    INTEGER NOT NULL CHECK (page_number >= 1),
    anno_type      TEXT NOT NULL DEFAULT 'ink'
                   CHECK (anno_type IN ('ink', 'highlight', 'underline', 'note', 'shape')),
    color          TEXT NOT NULL DEFAULT '#142238',
    geometry_json  TEXT NOT NULL CHECK (json_valid(geometry_json)),
    comment        TEXT,
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at     TEXT
);

CREATE INDEX IF NOT EXISTS idx_annotations_document_page
    ON annotations (document_id, page_number)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_annotations_updated
    ON annotations (updated_at);

-- 6. Notes & knowledge cards ---------------------------------------------------
CREATE TABLE IF NOT EXISTS notes (
    id            TEXT PRIMARY KEY NOT NULL,
    course_id     TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    document_id   TEXT REFERENCES documents (id) ON DELETE SET NULL,
    parent_id     TEXT REFERENCES notes (id) ON DELETE SET NULL,
    title         TEXT NOT NULL DEFAULT '',
    content_md    TEXT NOT NULL DEFAULT '',
    content_json  TEXT,
    note_type     TEXT NOT NULL DEFAULT 'note'
                  CHECK (note_type IN ('note', 'outline', 'mistake', 'summary', 'handwriting')),
    tags          TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_notes_course
    ON notes (course_id, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notes_document
    ON notes (document_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notes_parent
    ON notes (parent_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notes_updated
    ON notes (updated_at);

-- 7. Bidirectional links & AI-generated relations ------------------------------
CREATE TABLE IF NOT EXISTS note_links (
    id              TEXT PRIMARY KEY NOT NULL,
    source_note_id  TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    target_note_id  TEXT NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    link_type       TEXT NOT NULL DEFAULT 'wikilink'
                    CHECK (link_type IN ('wikilink', 'outline', 'mermaid', 'related')),
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at      TEXT,
    CHECK (source_note_id <> target_note_id)
);

CREATE INDEX IF NOT EXISTS idx_note_links_source
    ON note_links (source_note_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_note_links_target
    ON note_links (target_note_id)
    WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_note_links_active
    ON note_links (source_note_id, target_note_id, link_type)
    WHERE deleted_at IS NULL;

-- 8. FSRS flashcards & review logs --------------------------------------------
-- state: 0 = New, 1 = Learning, 2 = Review, 3 = Relearning (ts-fsrs / fsrs-rs)
CREATE TABLE IF NOT EXISTS flashcards (
    id              TEXT PRIMARY KEY NOT NULL,
    course_id       TEXT NOT NULL REFERENCES courses (id) ON DELETE CASCADE,
    note_id         TEXT REFERENCES notes (id) ON DELETE SET NULL,
    excerpt_id      TEXT REFERENCES excerpts (id) ON DELETE SET NULL,
    front_md        TEXT NOT NULL DEFAULT '',
    back_md         TEXT NOT NULL DEFAULT '',
    source_type     TEXT NOT NULL DEFAULT 'manual'
                    CHECK (source_type IN ('manual', 'qa', 'cloze', 'excerpt')),
    tags            TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
    state           INTEGER NOT NULL DEFAULT 0 CHECK (state BETWEEN 0 AND 3),
    due             TEXT,
    stability       REAL NOT NULL DEFAULT 0,
    difficulty      REAL NOT NULL DEFAULT 0,
    elapsed_days    REAL NOT NULL DEFAULT 0,
    scheduled_days  REAL NOT NULL DEFAULT 0,
    reps            INTEGER NOT NULL DEFAULT 0 CHECK (reps >= 0),
    lapses          INTEGER NOT NULL DEFAULT 0 CHECK (lapses >= 0),
    last_review     TEXT,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_flashcards_due
    ON flashcards (course_id, due)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_flashcards_note
    ON flashcards (note_id)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_flashcards_updated
    ON flashcards (updated_at);

CREATE TABLE IF NOT EXISTS card_review_logs (
    id                 TEXT PRIMARY KEY NOT NULL,
    card_id            TEXT NOT NULL REFERENCES flashcards (id) ON DELETE CASCADE,
    rating             INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),
    state              INTEGER NOT NULL CHECK (state BETWEEN 0 AND 3),
    due                TEXT NOT NULL,
    stability          REAL NOT NULL DEFAULT 0,
    difficulty         REAL NOT NULL DEFAULT 0,
    elapsed_days       REAL NOT NULL DEFAULT 0,
    last_elapsed_days  REAL NOT NULL DEFAULT 0,
    scheduled_days     REAL NOT NULL DEFAULT 0,
    review             TEXT NOT NULL,
    duration_ms        INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
    created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at         TEXT
);

CREATE INDEX IF NOT EXISTS idx_card_review_logs_card
    ON card_review_logs (card_id, review DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_card_review_logs_updated
    ON card_review_logs (updated_at);

-- 9. Workspace layout presets --------------------------------------------------
CREATE TABLE IF NOT EXISTS workspace_layouts (
    id                TEXT PRIMARY KEY NOT NULL,
    name              TEXT NOT NULL,
    device_type       TEXT NOT NULL DEFAULT 'desktop'
                      CHECK (device_type IN ('desktop', 'tablet', 'mobile')),
    layout_tree_json  TEXT NOT NULL CHECK (json_valid(layout_tree_json)),
    is_default        INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
    created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at        TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_workspace_layouts_active
    ON workspace_layouts (name, device_type)
    WHERE deleted_at IS NULL;

-- 10. BYOK AI gateway metadata (secrets live in OS secure storage) --------------
CREATE TABLE IF NOT EXISTS ai_providers (
    id             TEXT PRIMARY KEY NOT NULL,
    name           TEXT NOT NULL,
    provider_type  TEXT NOT NULL
                   CHECK (provider_type IN ('openai_compatible', 'gemini', 'claude', 'ollama')),
    base_url       TEXT NOT NULL,
    model          TEXT NOT NULL,
    api_key_ref    TEXT,               -- keychain / keystore reference, never the raw key
    extra_json     TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(extra_json)),
    is_default     INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at     TEXT
);

CREATE INDEX IF NOT EXISTS idx_ai_providers_updated
    ON ai_providers (updated_at);

CREATE TABLE IF NOT EXISTS ai_conversations (
    id             TEXT PRIMARY KEY NOT NULL,
    course_id      TEXT REFERENCES courses (id) ON DELETE SET NULL,
    note_id        TEXT REFERENCES notes (id) ON DELETE SET NULL,
    document_id    TEXT REFERENCES documents (id) ON DELETE SET NULL,
    provider_id    TEXT REFERENCES ai_providers (id) ON DELETE SET NULL,
    title          TEXT NOT NULL DEFAULT '新对话',
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at     TEXT
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_course
    ON ai_conversations (course_id, updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_ai_conversations_updated
    ON ai_conversations (updated_at);

CREATE TABLE IF NOT EXISTS ai_messages (
    id               TEXT PRIMARY KEY NOT NULL,
    conversation_id  TEXT NOT NULL REFERENCES ai_conversations (id) ON DELETE CASCADE,
    role             TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant', 'tool')),
    content_md       TEXT NOT NULL DEFAULT '',
    attachments_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(attachments_json)),
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    deleted_at       TEXT
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conversation
    ON ai_messages (conversation_id, created_at)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_ai_messages_updated
    ON ai_messages (updated_at);

-- 11. Local app settings (active course, sync cursor, etc.) --------------------
CREATE TABLE IF NOT EXISTS app_settings (
    key         TEXT PRIMARY KEY NOT NULL,
    value       TEXT NOT NULL,
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- 12. FTS5 full-text index over notes (external content + sync triggers) -------
-- trigram tokenizer is used because unicode61 cannot segment Chinese text.
-- Queries shorter than 3 characters fall back to LIKE in Rust.
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    title,
    content_md,
    tags,
    content = 'notes',
    content_rowid = 'rowid',
    tokenize = 'trigram'
);

CREATE TRIGGER IF NOT EXISTS notes_fts_ai
AFTER INSERT ON notes
BEGIN
    INSERT INTO notes_fts (rowid, title, content_md, tags)
    VALUES (new.rowid, new.title, new.content_md, new.tags);
END;

CREATE TRIGGER IF NOT EXISTS notes_fts_ad
AFTER DELETE ON notes
BEGIN
    INSERT INTO notes_fts (notes_fts, rowid, title, content_md, tags)
    VALUES ('delete', old.rowid, old.title, old.content_md, old.tags);
END;

CREATE TRIGGER IF NOT EXISTS notes_fts_au
AFTER UPDATE OF title, content_md, tags ON notes
BEGIN
    INSERT INTO notes_fts (notes_fts, rowid, title, content_md, tags)
    VALUES ('delete', old.rowid, old.title, old.content_md, old.tags);
    INSERT INTO notes_fts (rowid, title, content_md, tags)
    VALUES (new.rowid, new.title, new.content_md, new.tags);
END;

-- Populate the index for rows that may exist when this migration is applied.
INSERT INTO notes_fts (notes_fts) VALUES ('rebuild');
