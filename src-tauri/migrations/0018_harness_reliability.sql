-- 知枢 — schema v12
-- Harness study task reliability: structured failure category (offline /
-- computer_off / quota / parse / other) and bounded retry counter.
-- Local-only metadata used by the queue UI and retry command; sync keeps
-- working because inserts/updates list explicit columns and defaults apply.
ALTER TABLE harness_tasks ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE harness_tasks ADD COLUMN failure_category TEXT;
