-- NoteForge / 知枢 — schema v6
-- Lightweight deadline checklist (SG-06): homework / quizzes / exam dates the
-- student wants to be reminded of. Kept local-only for now; it does not take
-- part in the sync-v2 change log yet.

CREATE TABLE IF NOT EXISTS deadlines (
    id          TEXT PRIMARY KEY NOT NULL,
    course_id   TEXT REFERENCES courses (id) ON DELETE SET NULL,
    title       TEXT NOT NULL,
    due_date    TEXT NOT NULL CHECK (length(due_date) = 10),
    done        INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_deadlines_due ON deadlines (done, due_date);
CREATE INDEX IF NOT EXISTS idx_deadlines_course ON deadlines (course_id);
