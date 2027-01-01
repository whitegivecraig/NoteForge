-- NoteForge / 知枢 — schema v13
-- Harness 任务软删除墓碑：此前删除任务是物理 DELETE，整包 (sync-bundle) 里既没有这一行、
-- 也没有「已删除」标记，局域网同步按 updated_at 做整包 LWW 时，另一端（如电脑端）的旧副本
-- 会在下一轮同步把任务重新插回来。加上 deleted_at 后，删除变成一次带更新时间的墓碑更新，
-- 能随整包与 sync-v2 变更流一起传播；所有 MCP / 队列 / 计数查询排除已删除行。

ALTER TABLE harness_tasks ADD COLUMN deleted_at TEXT;
