-- Allow routing a Harness study task to a specific worker/harness (optional).
-- NULL or empty means any connected MCP harness may claim the task.
ALTER TABLE harness_tasks ADD COLUMN target_worker TEXT;
