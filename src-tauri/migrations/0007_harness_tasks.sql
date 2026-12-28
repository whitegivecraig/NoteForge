-- NoteForge / 知枢 — schema v7
-- Harness MCP bridge: NoteForge acts as a local MCP server exposing the study
-- tools (list_bookshelf / get_pending_study_tasks / render_pdf_page /
-- save_markdown_note / create_flashcards). The user marks a page or a flashcard
-- list in the app; the task lands in this local queue; an MCP-capable harness
-- (WorkBuddy, DeepSeek Harness, …) reads it, solves it and writes back notes and
-- flashcards. Local-only like deadlines: not part of the sync-v2 change log.

CREATE TABLE IF NOT EXISTS harness_tasks (
    id           TEXT PRIMARY KEY NOT NULL,
    course_id    TEXT REFERENCES courses (id) ON DELETE SET NULL,
    title        TEXT NOT NULL DEFAULT '',
    question_md  TEXT NOT NULL DEFAULT '',
    source_doc_id TEXT,
    source_page  INTEGER,
    capture_path TEXT,
    payload_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(payload_json)),
    result_json  TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'running', 'done', 'failed', 'canceled')),
    error        TEXT,
    note_id      TEXT,
    created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_harness_tasks_status
    ON harness_tasks (status, created_at);
CREATE INDEX IF NOT EXISTS idx_harness_tasks_doc
    ON harness_tasks (source_doc_id, source_page);
