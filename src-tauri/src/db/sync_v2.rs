use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::db::repo::{self, in_savepoint, now_iso};
use crate::db::sync::{export_sync_bundle, import_sync_bundle_with_library};
use crate::error::{AppError, AppResult};
use crate::models::{
    IntegrityReport, ResolveConflictResult, SyncBundle, SyncChange, SyncConflict, SyncCourseRow,
    SyncFeed, SyncFeedMergeReport, SyncFlashcardRow, SyncMergeReport, SyncNoteRow, SyncPeerInfo,
    SyncStatusView,
};

pub const FEED_PROTOCOL: u32 = 2;
const SETTING_DEVICE_ID: &str = "sync_device_id";
const SETTING_HLC_FLOOR: &str = "sync_hlc_floor";
const SETTING_COUNTER: &str = "sync_local_counter";
const SETTING_SUPPRESS: &str = "sync_suppress";
const SETTING_LAST_FEED_SEQ: &str = "sync_last_feed_seq";
const SETTING_LAST_SYNC_AT: &str = "sync_last_sync_at";

// ---------------------------------------------------------------------------
// Settings / HLC helpers
// ---------------------------------------------------------------------------

fn read_setting(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![key],
            |r| r.get::<_, String>(0),
        )
        .optional()?)
}

fn write_setting(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, now_iso()],
    )?;
    Ok(())
}

pub fn device_id(conn: &Connection) -> AppResult<String> {
    if let Some(id) = read_setting(conn, SETTING_DEVICE_ID)? {
        let trimmed = id.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    let id = Uuid::new_v4().simple().to_string();
    write_setting(conn, SETTING_DEVICE_ID, &id)?;
    Ok(id)
}

pub fn set_suppress(conn: &Connection, on: bool) -> AppResult<()> {
    write_setting(conn, SETTING_SUPPRESS, if on { "1" } else { "0" })
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn hlc_parts(hlc: &str) -> (i64, i64) {
    let mut parts = hlc.split('-');
    let ms = parts
        .next()
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    let counter = parts
        .next()
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    (ms, counter)
}

fn format_hlc(ms: i64, counter: i64, device: &str) -> String {
    format!("{ms:020}-{counter:010}-{device}")
}

/// Issues a new strictly-increasing HLC for this device and advances the clock state.
pub fn next_hlc(conn: &Connection) -> AppResult<String> {
    let device = device_id(conn)?;
    let floor = read_setting(conn, SETTING_HLC_FLOOR)?
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let counter = read_setting(conn, SETTING_COUNTER)?
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let ms = now_ms().max(floor);
    let next_counter = counter + 1;
    write_setting(conn, SETTING_HLC_FLOOR, &ms.to_string())?;
    write_setting(conn, SETTING_COUNTER, &next_counter.to_string())?;
    Ok(format_hlc(ms, next_counter, &device))
}

/// Moves local HLC state past a remote timestamp so subsequent local writes win.
pub fn bump_hlc_floor(conn: &Connection, remote_hlc: &str) -> AppResult<()> {
    let (remote_ms, remote_counter) = hlc_parts(remote_hlc);
    let floor = read_setting(conn, SETTING_HLC_FLOOR)?
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let counter = read_setting(conn, SETTING_COUNTER)?
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let new_floor = floor.max(remote_ms);
    let new_counter = if remote_ms >= floor {
        counter.max(remote_counter) + 1
    } else {
        counter
    };
    write_setting(conn, SETTING_HLC_FLOOR, &new_floor.to_string())?;
    write_setting(conn, SETTING_COUNTER, &new_counter.to_string())?;
    Ok(())
}

fn latest_local_change(conn: &Connection, entity_type: &str, entity_id: &str) -> AppResult<(String, i64)> {
    let row = conn
        .query_row(
            "SELECT hlc, seq FROM sync_changes
              WHERE entity_type = ?1 AND entity_id = ?2
              ORDER BY seq DESC LIMIT 1",
            params![entity_type, entity_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        )
        .optional()?;
    Ok(row.unwrap_or((String::new(), 0)))
}

pub(crate) fn touch_last_sync(conn: &Connection) -> AppResult<String> {
    let now = now_iso();
    write_setting(conn, SETTING_LAST_SYNC_AT, &now)?;
    Ok(now)
}

/// Compacts the local change log to only the latest change per entity.
/// `export_sync_feed` already ships only the latest row per entity, so older
/// intermediate upserts are dead weight; purge tombstones and the latest state
/// of every live entity are preserved for long-offline devices.
pub fn compact_sync_changes(conn: &Connection) -> AppResult<usize> {
    let removed = conn.execute(
        "DELETE FROM sync_changes
          WHERE EXISTS (
                SELECT 1 FROM sync_changes newer
                 WHERE newer.entity_type = sync_changes.entity_type
                   AND newer.entity_id = sync_changes.entity_id
                   AND newer.seq > sync_changes.seq
          )",
        [],
    )?;
    Ok(removed)
}

/// 最近一次成功上传设备流时本地 change log 的最大 seq；0 表示从未上传过。
/// 自动同步每 15 秒跑一次，用它判断本地没有新变更时不必重复上传设备流。
pub fn last_feed_uploaded_seq(conn: &Connection) -> AppResult<i64> {
    Ok(read_setting(conn, SETTING_LAST_FEED_SEQ)?
        .and_then(|raw| raw.trim().parse::<i64>().ok())
        .unwrap_or(0))
}

pub fn mark_feed_uploaded(conn: &Connection, latest_seq: i64) -> AppResult<()> {
    write_setting(conn, SETTING_LAST_FEED_SEQ, &latest_seq.to_string())?;
    // The feed just uploaded already contains the latest row per entity, so
    // compacting local history now is safe and keeps sync_changes bounded.
    let _ = compact_sync_changes(conn);
    touch_last_sync(conn)?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Feed export (compacted latest change per entity + dependency-closed bundle)
// ---------------------------------------------------------------------------

pub fn export_sync_feed(conn: &Connection) -> AppResult<SyncFeed> {
    let device = device_id(conn)?;
    let mut changes = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT c.seq, c.device_id, c.entity_type, c.entity_id, c.op, c.hlc, c.created_at
           FROM sync_changes c
          WHERE c.seq = (
                SELECT MAX(c2.seq) FROM sync_changes c2
                 WHERE c2.entity_type = c.entity_type AND c2.entity_id = c.entity_id
          )
          ORDER BY c.seq ASC",
    )?;
    for row in stmt.query_map([], |r| {
        Ok(SyncChange {
            seq: r.get(0)?,
            device_id: r.get(1)?,
            entity_type: r.get(2)?,
            entity_id: r.get(3)?,
            op: r.get(4)?,
            hlc: r.get(5)?,
            created_at: r.get(6)?,
        })
    })? {
        changes.push(row?);
    }
    drop(stmt);

    let latest_seq = conn
        .query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_changes", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap_or(0);

    let bundle = build_delta_bundle(conn, &changes)?;
    Ok(SyncFeed {
        protocol: FEED_PROTOCOL,
        device_id: device,
        exported_at: now_iso(),
        latest_seq,
        changes,
        bundle,
    })
}

fn build_delta_bundle(conn: &Connection, changes: &[SyncChange]) -> AppResult<SyncBundle> {
    let full = export_sync_bundle(conn, None)?;

    let mut course_ids: HashSet<String> = HashSet::new();
    let mut note_ids: HashSet<String> = HashSet::new();
    let mut flashcard_ids: HashSet<String> = HashSet::new();
    let mut document_ids: HashSet<String> = HashSet::new();
    let mut excerpt_ids: HashSet<String> = HashSet::new();
    let mut annotation_ids: HashSet<String> = HashSet::new();
    let mut log_ids: HashSet<String> = HashSet::new();
    let mut harness_task_ids: HashSet<String> = HashSet::new();
    let mut deadline_ids: HashSet<String> = HashSet::new();
    let mut ai_provider_ids: HashSet<String> = HashSet::new();

    for ch in changes {
        if ch.op != "upsert" {
            continue;
        }
        match ch.entity_type.as_str() {
            "course" => { course_ids.insert(ch.entity_id.clone()); }
            "note" => { note_ids.insert(ch.entity_id.clone()); }
            "flashcard" => { flashcard_ids.insert(ch.entity_id.clone()); }
            "document" => { document_ids.insert(ch.entity_id.clone()); }
            "excerpt" => { excerpt_ids.insert(ch.entity_id.clone()); }
            "annotation" => { annotation_ids.insert(ch.entity_id.clone()); }
            "review_log" => { log_ids.insert(ch.entity_id.clone()); }
            "harness_task" => { harness_task_ids.insert(ch.entity_id.clone()); }
            "deadline" => { deadline_ids.insert(ch.entity_id.clone()); }
            "ai_provider" => { ai_provider_ids.insert(ch.entity_id.clone()); }
            _ => {}
        }
    }

    // Dependency closure so a fresh device can apply this delta standalone.
    let note_map: HashMap<&str, &SyncNoteRow> =
        full.notes.iter().map(|n| (n.id.as_str(), n)).collect();
    let card_map: HashMap<&str, &SyncFlashcardRow> =
        full.flashcards.iter().map(|c| (c.id.as_str(), c)).collect();

    for log in full.card_review_logs.iter().filter(|l| log_ids.contains(&l.id)) {
        flashcard_ids.insert(log.card_id.clone());
    }

    let mut changed = true;
    while changed {
        changed = false;
        let note_ids_snapshot: Vec<String> = note_ids.iter().cloned().collect();
        for id in note_ids_snapshot {
            if let Some(n) = note_map.get(id.as_str()) {
                if course_ids.insert(n.course_id.clone()) { changed = true; }
                if let Some(d) = &n.document_id {
                    if document_ids.insert(d.clone()) { changed = true; }
                }
                if let Some(p) = &n.parent_id {
                    if !p.is_empty() && note_ids.insert(p.clone()) { changed = true; }
                }
            }
        }
        let card_ids_snapshot: Vec<String> = flashcard_ids.iter().cloned().collect();
        for id in card_ids_snapshot {
            if let Some(c) = card_map.get(id.as_str()) {
                if course_ids.insert(c.course_id.clone()) { changed = true; }
                if let Some(n) = &c.note_id {
                    if !n.is_empty() && note_ids.insert(n.clone()) { changed = true; }
                }
                if let Some(e) = &c.excerpt_id {
                    if !e.is_empty() && excerpt_ids.insert(e.clone()) { changed = true; }
                }
            }
        }
        let doc_ids_snapshot: Vec<String> = document_ids.iter().cloned().collect();
        for d in full.documents.iter().filter(|d| doc_ids_snapshot.contains(&d.id)) {
            if course_ids.insert(d.course_id.clone()) { changed = true; }
        }
        for e in full.excerpts.iter().filter(|e| excerpt_ids.contains(&e.id)) {
            if document_ids.insert(e.document_id.clone()) { changed = true; }
        }
        for a in full.annotations.iter().filter(|a| annotation_ids.contains(&a.id)) {
            if document_ids.insert(a.document_id.clone()) { changed = true; }
        }
        for t in full.harness_tasks.iter().filter(|t| harness_task_ids.contains(&t.id)) {
            if let Some(c) = &t.course_id {
                if !c.is_empty() && course_ids.insert(c.clone()) { changed = true; }
            }
            if let Some(d) = &t.source_doc_id {
                if !d.is_empty() && document_ids.insert(d.clone()) { changed = true; }
            }
        }
        for d in full.deadlines.iter().filter(|d| deadline_ids.contains(&d.id)) {
            if let Some(c) = &d.course_id {
                if !c.is_empty() && course_ids.insert(c.clone()) { changed = true; }
            }
        }
    }

    Ok(SyncBundle {
        schema_version: full.schema_version,
        exported_at: full.exported_at,
        since: full.since,
        courses: full.courses.into_iter().filter(|r| course_ids.contains(&r.id)).collect(),
        notes: full.notes.into_iter().filter(|r| note_ids.contains(&r.id)).collect(),
        flashcards: full.flashcards.into_iter().filter(|r| flashcard_ids.contains(&r.id)).collect(),
        card_review_logs: full.card_review_logs.into_iter().filter(|r| log_ids.contains(&r.id)).collect(),
        documents: full.documents.into_iter().filter(|r| document_ids.contains(&r.id)).collect(),
        excerpts: full.excerpts.into_iter().filter(|r| excerpt_ids.contains(&r.id)).collect(),
        annotations: full.annotations.into_iter().filter(|r| annotation_ids.contains(&r.id)).collect(),
        harness_tasks: full.harness_tasks.into_iter().filter(|r| harness_task_ids.contains(&r.id)).collect(),
        deadlines: full.deadlines.into_iter().filter(|r| deadline_ids.contains(&r.id)).collect(),
        ai_providers: full.ai_providers.into_iter().filter(|r| ai_provider_ids.contains(&r.id)).collect(),
    })
}

// ---------------------------------------------------------------------------
// Conflict detection / snapshots
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct LineHunk {
    /// Starting line index in the base text.
    start: usize,
    /// Number of base lines replaced/removed (0 for a pure insertion).
    len: usize,
    /// Replacement lines (already include their trailing newline when present).
    lines: Vec<String>,
}

struct LineMergeOutcome {
    /// Text preferring the local side on overlapping conflict lines.
    local_text: String,
    /// Text preferring the remote side on overlapping conflict lines.
    remote_text: String,
    /// True when both sides changed the same region to different content.
    had_conflict: bool,
}

fn split_text_lines(text: &str) -> Vec<&str> {
    if text.is_empty() {
        Vec::new()
    } else {
        text.split_inclusive('\n').collect()
    }
}

fn compute_line_hunks(base: &[&str], side: &[&str]) -> Option<Vec<LineHunk>> {
    let n = base.len();
    let m = side.len();
    if n == 0 && m == 0 {
        return Some(Vec::new());
    }
    // Guard against pathological memory/time on huge notes; caller falls back
    // to whole-field conflict when the line diff is too large.
    if (n + 1).checked_mul(m + 1)? > 6_000_000 {
        return None;
    }
    let width = m + 1;
    let mut lcs = vec![0u32; (n + 1) * width];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            lcs[i * width + j] = if base[i] == side[j] {
                lcs[(i + 1) * width + (j + 1)] + 1
            } else {
                lcs[(i + 1) * width + j].max(lcs[i * width + (j + 1)])
            };
        }
    }

    let mut hunks: Vec<LineHunk> = Vec::new();
    let mut current: Option<LineHunk> = None;
    let mut i = 0usize;
    let mut j = 0usize;
    while i < n || j < m {
        if i < n && j < m && base[i] == side[j] {
            if let Some(hunk) = current.take() {
                hunks.push(hunk);
            }
            i += 1;
            j += 1;
        } else if i < n && (j == m || lcs[(i + 1) * width + j] >= lcs[i * width + (j + 1)]) {
            let hunk = current.get_or_insert_with(|| LineHunk {
                start: i,
                len: 0,
                lines: Vec::new(),
            });
            hunk.len += 1;
            i += 1;
        } else {
            let hunk = current.get_or_insert_with(|| LineHunk {
                start: i,
                len: 0,
                lines: Vec::new(),
            });
            hunk.lines.push(side[j].to_string());
            j += 1;
        }
    }
    if let Some(hunk) = current.take() {
        hunks.push(hunk);
    }
    Some(hunks)
}

fn hunks_identical(a: &LineHunk, b: &LineHunk) -> bool {
    a.start == b.start && a.len == b.len && a.lines == b.lines
}

fn hunks_overlap(a: &LineHunk, b: &LineHunk) -> bool {
    let a_end = a.start + a.len;
    let b_end = b.start + b.len;
    if a.len == 0 && b.len == 0 {
        return a.start == b.start;
    }
    if a.len == 0 {
        return a.start > b.start && a.start < b_end;
    }
    if b.len == 0 {
        return b.start > a.start && b.start < a_end;
    }
    a.start < b_end && b.start < a_end
}

fn apply_line_hunks(base: &[&str], hunks: &[LineHunk]) -> String {
    let mut edits: Vec<LineHunk> = hunks.to_vec();
    edits.sort_by(|a, b| {
        a.start
            .cmp(&b.start)
            .then_with(|| (a.len != 0).cmp(&(b.len != 0)))
            .then_with(|| a.len.cmp(&b.len))
    });
    // Drop duplicate edits (both sides made the exact same insertion/replacement).
    edits.dedup_by(|a, b| hunks_identical(a, b));

    let mut out = String::new();
    let mut base_pos = 0usize;
    for edit in &edits {
        let start = edit.start.min(base.len());
        if start < base_pos {
            continue;
        }
        for line in &base[base_pos..start] {
            out.push_str(line);
        }
        for line in &edit.lines {
            out.push_str(line);
        }
        base_pos = (start + edit.len).min(base.len());
    }
    for line in &base[base_pos..] {
        out.push_str(line);
    }
    out
}

/// Line-based three-way merge for note bodies. Non-overlapping line edits from
/// both sides merge automatically; only overlapping edits to the same lines
/// remain as a conflict (and the two returned variants differ only there).
fn merge_note_lines(base_text: &str, local_text: &str, remote_text: &str) -> Option<LineMergeOutcome> {
    if local_text == remote_text {
        return Some(LineMergeOutcome {
            local_text: local_text.to_string(),
            remote_text: remote_text.to_string(),
            had_conflict: false,
        });
    }
    if local_text == base_text {
        return Some(LineMergeOutcome {
            local_text: remote_text.to_string(),
            remote_text: remote_text.to_string(),
            had_conflict: false,
        });
    }
    if remote_text == base_text {
        return Some(LineMergeOutcome {
            local_text: local_text.to_string(),
            remote_text: local_text.to_string(),
            had_conflict: false,
        });
    }

    let base: Vec<&str> = split_text_lines(base_text);
    let local: Vec<&str> = split_text_lines(local_text);
    let remote: Vec<&str> = split_text_lines(remote_text);
    let local_hunks = compute_line_hunks(&base, &local)?;
    let remote_hunks = compute_line_hunks(&base, &remote)?;

    let mut local_conflicted = vec![false; local_hunks.len()];
    let mut remote_conflicted = vec![false; remote_hunks.len()];
    let mut had_conflict = false;
    for (li, lh) in local_hunks.iter().enumerate() {
        for (ri, rh) in remote_hunks.iter().enumerate() {
            if hunks_overlap(lh, rh) && !hunks_identical(lh, rh) {
                local_conflicted[li] = true;
                remote_conflicted[ri] = true;
                had_conflict = true;
            }
        }
    }

    let mut local_pref: Vec<LineHunk> = local_hunks.clone();
    for (ri, rh) in remote_hunks.iter().enumerate() {
        if !remote_conflicted[ri] {
            local_pref.push(rh.clone());
        }
    }
    let mut remote_pref: Vec<LineHunk> = remote_hunks.clone();
    for (li, lh) in local_hunks.iter().enumerate() {
        if !local_conflicted[li] {
            remote_pref.push(lh.clone());
        }
    }

    Some(LineMergeOutcome {
        local_text: apply_line_hunks(&base, &local_pref),
        remote_text: apply_line_hunks(&base, &remote_pref),
        had_conflict,
    })
}

#[derive(Clone)]
enum EntitySnapshot {
    Course(SyncCourseRow),
    Note(SyncNoteRow),
    Flashcard(SyncFlashcardRow),
}

impl EntitySnapshot {
    fn entity_type(&self) -> &'static str {
        match self {
            EntitySnapshot::Course(_) => "course",
            EntitySnapshot::Note(_) => "note",
            EntitySnapshot::Flashcard(_) => "flashcard",
        }
    }

    fn entity_id(&self) -> &str {
        match self {
            EntitySnapshot::Course(r) => &r.id,
            EntitySnapshot::Note(r) => &r.id,
            EntitySnapshot::Flashcard(r) => &r.id,
        }
    }

    fn label(&self) -> String {
        match self {
            EntitySnapshot::Course(r) => r.name.clone(),
            EntitySnapshot::Note(r) => r.title.clone(),
            EntitySnapshot::Flashcard(r) => {
                let head: String = r.front_md.chars().take(24).collect();
                if head.is_empty() { "闪卡".to_string() } else { head }
            }
        }
    }

    fn is_deleted(&self) -> bool {
        match self {
            EntitySnapshot::Course(r) => r.deleted_at.is_some(),
            EntitySnapshot::Note(r) => r.deleted_at.is_some(),
            EntitySnapshot::Flashcard(r) => r.deleted_at.is_some(),
        }
    }

    fn changed_fields(&self, other: &EntitySnapshot) -> Vec<String> {
        let mut fields = Vec::new();
        match (self, other) {
            (EntitySnapshot::Course(a), EntitySnapshot::Course(b)) => {
                if a.name != b.name { fields.push("name".into()); }
                if a.semester != b.semester { fields.push("semester".into()); }
                if a.color != b.color { fields.push("color".into()); }
                if a.status != b.status { fields.push("status".into()); }
                if a.exam_date != b.exam_date { fields.push("examDate".into()); }
            }
            (EntitySnapshot::Note(a), EntitySnapshot::Note(b)) => {
                if a.title != b.title { fields.push("title".into()); }
                if a.content_md != b.content_md { fields.push("contentMd".into()); }
                if a.note_type != b.note_type { fields.push("noteType".into()); }
                if a.tags != b.tags { fields.push("tags".into()); }
            }
            (EntitySnapshot::Flashcard(a), EntitySnapshot::Flashcard(b)) => {
                if a.front_md != b.front_md { fields.push("frontMd".into()); }
                if a.back_md != b.back_md { fields.push("backMd".into()); }
                if a.tags != b.tags { fields.push("tags".into()); }
            }
            _ => {}
        }
        fields
    }

    fn updated_at(&self) -> &str {
        match self {
            EntitySnapshot::Course(r) => &r.updated_at,
            EntitySnapshot::Note(r) => &r.updated_at,
            EntitySnapshot::Flashcard(r) => &r.updated_at,
        }
    }

    /// When both notes changed `contentMd` differently, try a line-level
    /// three-way merge. Returns `None` unless all three snapshots are notes and
    /// both sides edited the body differently.
    fn content_line_merge(&self, base: &EntitySnapshot, remote: &EntitySnapshot) -> Option<LineMergeOutcome> {
        match (self, base, remote) {
            (EntitySnapshot::Note(a), EntitySnapshot::Note(base), EntitySnapshot::Note(b)) => {
                if a.content_md != b.content_md
                    && a.content_md != base.content_md
                    && b.content_md != base.content_md
                {
                    merge_note_lines(&base.content_md, &a.content_md, &b.content_md)
                } else {
                    None
                }
            }
            _ => None,
        }
    }

    fn to_json(&self) -> String {
        match self {
            EntitySnapshot::Course(r) => serde_json::to_string(r).unwrap_or_default(),
            EntitySnapshot::Note(r) => serde_json::to_string(r).unwrap_or_default(),
            EntitySnapshot::Flashcard(r) => serde_json::to_string(r).unwrap_or_default(),
        }
    }

    fn from_json(entity_type: &str, raw: &str) -> Option<EntitySnapshot> {
        match entity_type {
            "course" => serde_json::from_str::<SyncCourseRow>(raw).ok().map(EntitySnapshot::Course),
            "note" => serde_json::from_str::<SyncNoteRow>(raw).ok().map(EntitySnapshot::Note),
            "flashcard" => serde_json::from_str::<SyncFlashcardRow>(raw).ok().map(EntitySnapshot::Flashcard),
            _ => None,
        }
    }

    /// Field-level three-way merge against `base` (the last state shared with
    /// this peer). Non-conflicting changes are merged automatically; fields
    /// changed differently on both sides fall back to the side chosen by
    /// `prefer_remote` (normally the `updated_at` LWW winner).
    fn merged_with(&self, base: &EntitySnapshot, remote: &EntitySnapshot, prefer_remote: bool) -> EntitySnapshot {
        fn pick<T: PartialEq + Clone>(local: &T, remote: &T, base: &T, prefer_remote: bool) -> T {
            if local == remote {
                local.clone()
            } else if local == base {
                remote.clone()
            } else if remote == base {
                local.clone()
            } else if prefer_remote {
                remote.clone()
            } else {
                local.clone()
            }
        }
        match (self, base, remote) {
            (EntitySnapshot::Course(a), EntitySnapshot::Course(base), EntitySnapshot::Course(b)) => {
                let winner = if prefer_remote { b } else { a };
                EntitySnapshot::Course(SyncCourseRow {
                    id: a.id.clone(),
                    name: pick(&a.name, &b.name, &base.name, prefer_remote),
                    semester: pick(&a.semester, &b.semester, &base.semester, prefer_remote),
                    color: pick(&a.color, &b.color, &base.color, prefer_remote),
                    status: pick(&a.status, &b.status, &base.status, prefer_remote),
                    exam_date: pick(&a.exam_date, &b.exam_date, &base.exam_date, prefer_remote),
                    sort_order: winner.sort_order,
                    created_at: winner.created_at.clone(),
                    updated_at: winner.updated_at.clone(),
                    deleted_at: None,
                })
            }
            (EntitySnapshot::Note(a), EntitySnapshot::Note(base), EntitySnapshot::Note(b)) => {
                let winner = if prefer_remote { b } else { a };
                let content_md = if a.content_md == b.content_md {
                    a.content_md.clone()
                } else if a.content_md == base.content_md {
                    b.content_md.clone()
                } else if b.content_md == base.content_md {
                    a.content_md.clone()
                } else if let Some(outcome) = merge_note_lines(&base.content_md, &a.content_md, &b.content_md) {
                    if prefer_remote { outcome.remote_text } else { outcome.local_text }
                } else if prefer_remote {
                    b.content_md.clone()
                } else {
                    a.content_md.clone()
                };
                EntitySnapshot::Note(SyncNoteRow {
                    id: a.id.clone(),
                    course_id: winner.course_id.clone(),
                    document_id: winner.document_id.clone(),
                    parent_id: winner.parent_id.clone(),
                    title: pick(&a.title, &b.title, &base.title, prefer_remote),
                    content_md,
                    content_json: winner.content_json.clone(),
                    note_type: pick(&a.note_type, &b.note_type, &base.note_type, prefer_remote),
                    tags: pick(&a.tags, &b.tags, &base.tags, prefer_remote),
                    created_at: winner.created_at.clone(),
                    updated_at: winner.updated_at.clone(),
                    deleted_at: None,
                })
            }
            (EntitySnapshot::Flashcard(a), EntitySnapshot::Flashcard(base), EntitySnapshot::Flashcard(b)) => {
                let winner = if prefer_remote { b } else { a };
                EntitySnapshot::Flashcard(SyncFlashcardRow {
                    id: a.id.clone(),
                    course_id: winner.course_id.clone(),
                    note_id: winner.note_id.clone(),
                    excerpt_id: winner.excerpt_id.clone(),
                    front_md: pick(&a.front_md, &b.front_md, &base.front_md, prefer_remote),
                    back_md: pick(&a.back_md, &b.back_md, &base.back_md, prefer_remote),
                    source_type: winner.source_type.clone(),
                    tags: pick(&a.tags, &b.tags, &base.tags, prefer_remote),
                    state: winner.state,
                    due: winner.due.clone(),
                    stability: winner.stability,
                    difficulty: winner.difficulty,
                    elapsed_days: winner.elapsed_days,
                    scheduled_days: winner.scheduled_days,
                    reps: winner.reps,
                    lapses: winner.lapses,
                    last_review: winner.last_review.clone(),
                    created_at: winner.created_at.clone(),
                    updated_at: winner.updated_at.clone(),
                    deleted_at: None,
                })
            }
            _ => self.clone(),
        }
    }
}

fn load_peer_base(
    conn: &Connection,
    peer_device_id: &str,
    entity_type: &str,
    entity_id: &str,
) -> AppResult<Option<EntitySnapshot>> {
    let raw: Option<String> = conn
        .query_row(
            "SELECT snapshot_json FROM sync_peer_bases
              WHERE peer_device_id = ?1 AND entity_type = ?2 AND entity_id = ?3",
            params![peer_device_id, entity_type, entity_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(raw.and_then(|json| EntitySnapshot::from_json(entity_type, &json)))
}

fn save_peer_base(conn: &Connection, peer_device_id: &str, snap: &EntitySnapshot) -> AppResult<()> {
    conn.execute(
        "INSERT INTO sync_peer_bases (peer_device_id, entity_type, entity_id, snapshot_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(peer_device_id, entity_type, entity_id) DO UPDATE SET
            snapshot_json = excluded.snapshot_json,
            updated_at = excluded.updated_at",
        params![
            peer_device_id,
            snap.entity_type(),
            snap.entity_id(),
            snap.to_json(),
            now_iso()
        ],
    )?;
    Ok(())
}

fn delete_peer_base(conn: &Connection, peer_device_id: &str, entity_type: &str, entity_id: &str) -> AppResult<()> {
    conn.execute(
        "DELETE FROM sync_peer_bases WHERE peer_device_id = ?1 AND entity_type = ?2 AND entity_id = ?3",
        params![peer_device_id, entity_type, entity_id],
    )?;
    Ok(())
}

fn load_local_snapshot(
    conn: &Connection,
    entity_type: &str,
    entity_id: &str,
) -> AppResult<Option<EntitySnapshot>> {
    match entity_type {
        "course" => Ok(conn
            .query_row(
                "SELECT id, name, semester, color, status, exam_date, sort_order, created_at, updated_at, deleted_at
                   FROM courses WHERE id = ?1",
                params![entity_id],
                |r| {
                    Ok(EntitySnapshot::Course(SyncCourseRow {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        semester: r.get(2)?,
                        color: r.get(3)?,
                        status: r.get(4)?,
                        exam_date: r.get(5)?,
                        sort_order: r.get(6)?,
                        created_at: r.get(7)?,
                        updated_at: r.get(8)?,
                        deleted_at: r.get(9)?,
                    }))
                },
            )
            .optional()?),
        "note" => Ok(conn
            .query_row(
                "SELECT id, course_id, document_id, parent_id, title, content_md, content_json,
                        note_type, tags, created_at, updated_at, deleted_at
                   FROM notes WHERE id = ?1",
                params![entity_id],
                |r| {
                    Ok(EntitySnapshot::Note(SyncNoteRow {
                        id: r.get(0)?,
                        course_id: r.get(1)?,
                        document_id: r.get(2)?,
                        parent_id: r.get(3)?,
                        title: r.get(4)?,
                        content_md: r.get(5)?,
                        content_json: r.get(6)?,
                        note_type: r.get(7)?,
                        tags: r.get(8)?,
                        created_at: r.get(9)?,
                        updated_at: r.get(10)?,
                        deleted_at: r.get(11)?,
                    }))
                },
            )
            .optional()?),
        "flashcard" => Ok(conn
            .query_row(
                "SELECT id, course_id, note_id, excerpt_id, front_md, back_md, source_type, tags,
                        state, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses,
                        last_review, created_at, updated_at, deleted_at
                   FROM flashcards WHERE id = ?1",
                params![entity_id],
                |r| {
                    Ok(EntitySnapshot::Flashcard(SyncFlashcardRow {
                        id: r.get(0)?,
                        course_id: r.get(1)?,
                        note_id: r.get(2)?,
                        excerpt_id: r.get(3)?,
                        front_md: r.get(4)?,
                        back_md: r.get(5)?,
                        source_type: r.get(6)?,
                        tags: r.get(7)?,
                        state: r.get(8)?,
                        due: r.get(9)?,
                        stability: r.get(10)?,
                        difficulty: r.get(11)?,
                        elapsed_days: r.get(12)?,
                        scheduled_days: r.get(13)?,
                        reps: r.get(14)?,
                        lapses: r.get(15)?,
                        last_review: r.get(16)?,
                        created_at: r.get(17)?,
                        updated_at: r.get(18)?,
                        deleted_at: r.get(19)?,
                    }))
                },
            )
            .optional()?),
        _ => Ok(None),
    }
}

fn remote_snapshot_from_bundle(bundle: &SyncBundle, entity_type: &str, entity_id: &str) -> Option<EntitySnapshot> {
    match entity_type {
        "course" => bundle
            .courses
            .iter()
            .find(|r| r.id == entity_id)
            .cloned()
            .map(EntitySnapshot::Course),
        "note" => bundle
            .notes
            .iter()
            .find(|r| r.id == entity_id)
            .cloned()
            .map(EntitySnapshot::Note),
        "flashcard" => bundle
            .flashcards
            .iter()
            .find(|r| r.id == entity_id)
            .cloned()
            .map(EntitySnapshot::Flashcard),
        _ => None,
    }
}

fn record_conflict(
    conn: &Connection,
    local: &EntitySnapshot,
    remote: &EntitySnapshot,
    fields: &[String],
    local_hlc: &str,
    remote_hlc: &str,
    local_device: &str,
    remote_device: &str,
) -> AppResult<bool> {
    let exists: Option<String> = conn
        .query_row(
            "SELECT id FROM sync_conflicts
              WHERE entity_type = ?1 AND entity_id = ?2 AND status = 'open'
                AND local_hlc = ?3 AND remote_hlc = ?4
              LIMIT 1",
            params![local.entity_type(), local.entity_id(), local_hlc, remote_hlc],
            |r| r.get(0),
        )
        .optional()?;
    if exists.is_some() {
        return Ok(false);
    }
    let id = Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO sync_conflicts
            (id, entity_type, entity_id, entity_label, fields_json, local_json, remote_json,
             local_hlc, remote_hlc, local_device, remote_device, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'open', ?12)",
        params![
            id,
            local.entity_type(),
            local.entity_id(),
            local.label(),
            serde_json::to_string(fields).unwrap_or_else(|_| "[]".into()),
            local.to_json(),
            remote.to_json(),
            local_hlc,
            remote_hlc,
            local_device,
            remote_device,
            now_iso()
        ],
    )?;
    Ok(true)
}

// ---------------------------------------------------------------------------
// Purge + feed import
// ---------------------------------------------------------------------------

fn entity_exists(conn: &Connection, entity_type: &str, entity_id: &str) -> AppResult<bool> {
    let table = ALL_CHANGE_TABLES
        .iter()
        .find(|(k, _)| *k == entity_type)
        .map(|(_, t)| *t);
    let table = match table {
        Some(t) => t,
        None => return Ok(false),
    };
    let found: Option<i64> = conn
        .query_row(
            &format!("SELECT 1 FROM {table} WHERE id = ?1"),
            params![entity_id],
            |r| r.get(0),
        )
        .optional()?;
    Ok(found.is_some())
}

fn hard_delete_entity(conn: &Connection, entity_type: &str, entity_id: &str) -> AppResult<usize> {
    let changed = match entity_type {
        "course" => {
            conn.execute(
                "DELETE FROM ai_messages WHERE conversation_id IN
                    (SELECT id FROM ai_conversations WHERE course_id = ?1)",
                params![entity_id],
            )?;
            conn.execute(
                "DELETE FROM ai_conversations WHERE course_id = ?1",
                params![entity_id],
            )?;
            conn.execute("DELETE FROM courses WHERE id = ?1", params![entity_id])?
        }
        "note" => conn.execute("DELETE FROM notes WHERE id = ?1", params![entity_id])?,
        "flashcard" => conn.execute("DELETE FROM flashcards WHERE id = ?1", params![entity_id])?,
        "document" => conn.execute("DELETE FROM documents WHERE id = ?1", params![entity_id])?,
        "excerpt" => conn.execute("DELETE FROM excerpts WHERE id = ?1", params![entity_id])?,
        "annotation" => conn.execute("DELETE FROM annotations WHERE id = ?1", params![entity_id])?,
        "review_log" => conn.execute("DELETE FROM card_review_logs WHERE id = ?1", params![entity_id])?,
        "harness_task" => conn.execute("DELETE FROM harness_tasks WHERE id = ?1", params![entity_id])?,
        "deadline" => conn.execute("DELETE FROM deadlines WHERE id = ?1", params![entity_id])?,
        "ai_provider" => conn.execute("DELETE FROM ai_providers WHERE id = ?1", params![entity_id])?,
        _ => 0,
    };
    conn.execute(
        "DELETE FROM sync_changes WHERE entity_type = ?1 AND entity_id = ?2",
        params![entity_type, entity_id],
    )?;
    Ok(changed)
}

fn filter_bundle_for_changes(bundle: &SyncBundle, active: &[&SyncChange]) -> SyncBundle {
    let mut upsert_ids: HashMap<&str, HashSet<&str>> = HashMap::new();
    let mut purge_ids: HashMap<&str, HashSet<&str>> = HashMap::new();
    for ch in active {
        let target = if ch.op == "purge" {
            purge_ids.entry(ch.entity_type.as_str()).or_default()
        } else {
            upsert_ids.entry(ch.entity_type.as_str()).or_default()
        };
        target.insert(ch.entity_id.as_str());
    }
    let keep = |kind: &str, id: &str| -> bool {
        if purge_ids.get(kind).map_or(false, |s| s.contains(id)) {
            return false;
        }
        upsert_ids.get(kind).map_or(false, |s| s.contains(id))
    };
    SyncBundle {
        schema_version: bundle.schema_version,
        exported_at: bundle.exported_at.clone(),
        since: bundle.since.clone(),
        courses: bundle.courses.iter().filter(|r| keep("course", &r.id)).cloned().collect(),
        notes: bundle.notes.iter().filter(|r| keep("note", &r.id)).cloned().collect(),
        flashcards: bundle.flashcards.iter().filter(|r| keep("flashcard", &r.id)).cloned().collect(),
        card_review_logs: bundle
            .card_review_logs
            .iter()
            .filter(|r| keep("review_log", &r.id))
            .cloned()
            .collect(),
        documents: bundle.documents.iter().filter(|r| keep("document", &r.id)).cloned().collect(),
        excerpts: bundle.excerpts.iter().filter(|r| keep("excerpt", &r.id)).cloned().collect(),
        annotations: bundle.annotations.iter().filter(|r| keep("annotation", &r.id)).cloned().collect(),
        harness_tasks: bundle
            .harness_tasks
            .iter()
            .filter(|r| keep("harness_task", &r.id))
            .cloned()
            .collect(),
        deadlines: bundle
            .deadlines
            .iter()
            .filter(|r| keep("deadline", &r.id))
            .cloned()
            .collect(),
        ai_providers: bundle
            .ai_providers
            .iter()
            .filter(|r| keep("ai_provider", &r.id))
            .cloned()
            .collect(),
    }
}

/// Imports a device feed incrementally (cursor per peer, conflict snapshots, purge
/// propagation). Returns merge counts plus conflict/purge stats.
pub fn import_sync_feed(
    conn: &Connection,
    feed: &SyncFeed,
    library_dir: Option<&Path>,
) -> AppResult<SyncFeedMergeReport> {
    if feed.protocol > FEED_PROTOCOL {
        return Err(AppError::Validation(format!(
            "同步协议版本 {} 高于本机支持的 {}，请升级 NoteForge 后再同步",
            feed.protocol, FEED_PROTOCOL
        )));
    }
    let local_device = device_id(conn)?;
    if feed.device_id == local_device {
        return Ok(SyncFeedMergeReport {
            merge: SyncMergeReport {
                courses_inserted: 0,
                courses_updated: 0,
                notes_inserted: 0,
                notes_updated: 0,
                flashcards_inserted: 0,
                flashcards_updated: 0,

                review_logs_inserted: 0,

                harness_tasks_inserted: 0,

                harness_tasks_updated: 0,
                deadlines_inserted: 0,
                deadlines_updated: 0,
                skipped_older: 0,
                changed_rows: 0,
            },
            conflicts_detected: 0,
            purged: 0,
            applied_changes: 0,
            auto_merged_fields: 0,
        });
    }

    let cursor: Option<(i64, String)> = conn
        .query_row(
            "SELECT last_seq, last_hlc FROM sync_peer_cursors WHERE peer_device_id = ?1",
            params![feed.device_id],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    let (prev_seq, prev_hlc) = cursor.unwrap_or((0, String::new()));

    let active: Vec<&SyncChange> = feed.changes.iter().filter(|c| c.seq > prev_seq).collect();
    if active.is_empty() {
        let next_seq = prev_seq.max(feed.latest_seq);
        conn.execute(
            "INSERT INTO sync_peer_cursors (peer_device_id, last_seq, last_hlc, last_synced_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(peer_device_id) DO UPDATE SET
                last_seq = excluded.last_seq, last_synced_at = excluded.last_synced_at",
            params![feed.device_id, next_seq, prev_hlc, now_iso()],
        )?;
        return Ok(SyncFeedMergeReport {
            merge: SyncMergeReport {
                courses_inserted: 0,
                courses_updated: 0,
                notes_inserted: 0,
                notes_updated: 0,
                flashcards_inserted: 0,
                flashcards_updated: 0,

                review_logs_inserted: 0,

                harness_tasks_inserted: 0,

                harness_tasks_updated: 0,
                deadlines_inserted: 0,
                deadlines_updated: 0,
                skipped_older: 0,
                changed_rows: 0,
            },
            conflicts_detected: 0,
            purged: 0,
            applied_changes: 0,
            auto_merged_fields: 0,
        });
    }

    let filtered = filter_bundle_for_changes(&feed.bundle, &active);
    let mut merge_report: Option<SyncMergeReport> = None;
    let mut conflicts_detected = 0usize;
    let mut purged = 0usize;
    let mut auto_merged_fields = 0usize;
    let mut max_remote_hlc = prev_hlc.clone();

    in_savepoint(conn, "sp_import_sync_feed", |tx| {
        set_suppress(tx, true)?;
        let mut merge_plans: HashMap<(String, String), EntitySnapshot> = HashMap::new();

        // 1) conflict detection & field-level merge planning against pre-merge local state
        for ch in &active {
            if ch.hlc.as_str() > max_remote_hlc.as_str() {
                max_remote_hlc = ch.hlc.clone();
            }
            if ch.op != "upsert" || !matches!(ch.entity_type.as_str(), "course" | "note" | "flashcard") {
                continue;
            }
            let remote = match remote_snapshot_from_bundle(&filtered, &ch.entity_type, &ch.entity_id) {
                Some(r) => r,
                None => continue,
            };
            let local = match load_local_snapshot(tx, &ch.entity_type, &ch.entity_id)? {
                Some(l) => l,
                None => continue,
            };
            if local.is_deleted() || remote.is_deleted() {
                continue;
            }
            let (local_hlc, _) = latest_local_change(tx, &ch.entity_type, &ch.entity_id)?;
            if local_hlc.is_empty() || local_hlc.as_str() <= prev_hlc.as_str() {
                continue;
            }
            let base = load_peer_base(tx, &feed.device_id, &ch.entity_type, &ch.entity_id)?;
            if let Some(base) = base {
                let local_changed = local.changed_fields(&base);
                let remote_changed = remote.changed_fields(&base);
                let differing = local.changed_fields(&remote);
                // A conflict is a field both sides changed differently since the
                // last shared snapshot. Fields only one side touched merge cleanly.
                let mut conflict_fields: Vec<String> = differing
                    .iter()
                    .filter(|field| local_changed.contains(field) && remote_changed.contains(field))
                    .cloned()
                    .collect();
                // If both sides edited the note body on disjoint lines, the
                // line-level merge resolves contentMd cleanly (not a conflict).
                if conflict_fields.iter().any(|field| field == "contentMd") {
                    if let Some(outcome) = local.content_line_merge(&base, &remote) {
                        if !outcome.had_conflict {
                            conflict_fields.retain(|field| field != "contentMd");
                        }
                    }
                }
                let remote_wins = remote.updated_at() > local.updated_at();
                let merged = local.merged_with(&base, &remote, remote_wins);
                let merged_vs_local = merged.changed_fields(&local);
                let merged_non_conflict = merged_vs_local
                    .iter()
                    .filter(|field| !conflict_fields.contains(field))
                    .count();
                auto_merged_fields += merged_non_conflict;
                if !merged_vs_local.is_empty() {
                    merge_plans.insert(
                        (ch.entity_type.clone(), ch.entity_id.clone()),
                        merged.clone(),
                    );
                }
                if conflict_fields.is_empty() {
                    continue;
                }
                // Conflict snapshots both include the auto-merged non-conflicting
                // fields, so resolving "local/remote" never throws away the other
                // side's clean edits.
                let local_choice = local.merged_with(&base, &remote, false);
                let remote_choice = local.merged_with(&base, &remote, true);
                let inserted = record_conflict(
                    tx,
                    &local_choice,
                    &remote_choice,
                    &conflict_fields,
                    &local_hlc,
                    &ch.hlc,
                    &local_device,
                    &feed.device_id,
                )?;
                if inserted {
                    conflicts_detected += 1;
                }
                continue;
            }
            let fields = local.changed_fields(&remote);
            if fields.is_empty() {
                continue;
            }
            let inserted = record_conflict(
                tx,
                &local,
                &remote,
                &fields,
                &local_hlc,
                &ch.hlc,
                &local_device,
                &feed.device_id,
            )?;
            if inserted {
                conflicts_detected += 1;
            }
        }

        // 2) remote hard purges
        for ch in &active {
            if ch.op == "purge" {
                purged += hard_delete_entity(tx, &ch.entity_type, &ch.entity_id)?;
            }
        }

        // 3) LWW merge of the remaining upsert rows
        let report = import_sync_bundle_with_library(tx, &filtered, library_dir)?;
        merge_report = Some(report);

        // import_sync_bundle resets suppress at its end; re-arm for bookkeeping writes
        set_suppress(tx, true)?;

        // 3.5) Apply field-level merged rows. Non-conflicting fields from both
        // sides are combined; conflicting fields use the LWW side until the
        // user resolves them in the conflict center. Each changed row emits one
        // new local change so the merged state reaches other devices.
        if !merge_plans.is_empty() {
            bump_hlc_floor(tx, &max_remote_hlc)?;
            for merged in merge_plans.values() {
                let current = load_local_snapshot(tx, merged.entity_type(), merged.entity_id())?;
                let needs_apply = current
                    .as_ref()
                    .map(|c| !merged.changed_fields(c).is_empty())
                    .unwrap_or(true);
                if !needs_apply {
                    continue;
                }
                match merged {
                    EntitySnapshot::Course(row) => apply_course_snapshot(tx, row)?,
                    EntitySnapshot::Note(row) => apply_note_snapshot(tx, row)?,
                    EntitySnapshot::Flashcard(row) => apply_flashcard_snapshot(tx, row)?,
                }
                let hlc = next_hlc(tx)?;
                tx.execute(
                    "INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
                     VALUES (?1, ?2, ?3, 'upsert', ?4, ?5)",
                    params![
                        local_device,
                        merged.entity_type(),
                        merged.entity_id(),
                        hlc,
                        now_iso()
                    ],
                )?;
            }
        }

        // Relay: make imported/observed state available in this device's own feed so a
        // third device can bootstrap through any online peer. We reuse the original HLC
        // and skip when the local latest change already carries it, which prevents
        // endless echo between devices.
        for ch in &active {
            let (local_hlc, _) = latest_local_change(tx, &ch.entity_type, &ch.entity_id)?;
            if local_hlc == ch.hlc {
                continue;
            }
            if !local_hlc.is_empty() && local_hlc.as_str() > ch.hlc.as_str() {
                continue;
            }
            if ch.op == "upsert" && !entity_exists(tx, &ch.entity_type, &ch.entity_id)? {
                continue;
            }
            if ch.op == "purge" && entity_exists(tx, &ch.entity_type, &ch.entity_id)? {
                continue;
            }
            tx.execute(
                "INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    ch.device_id,
                    ch.entity_type,
                    ch.entity_id,
                    ch.op,
                    ch.hlc,
                    now_iso()
                ],
            )?;
        }

        // Remember the post-merge state as this peer's next common ancestor, so the
// following sync can do a real three-way field merge instead of treating every
// different field as a conflict.
        let mut base_seen: HashSet<(String, String)> = HashSet::new();
        for ch in &active {
            if !matches!(ch.entity_type.as_str(), "course" | "note" | "flashcard") {
                continue;
            }
            if !base_seen.insert((ch.entity_type.clone(), ch.entity_id.clone())) {
                continue;
            }
            if ch.op == "purge" {
                delete_peer_base(tx, &feed.device_id, &ch.entity_type, &ch.entity_id)?;
            } else if let Some(snap) = load_local_snapshot(tx, &ch.entity_type, &ch.entity_id)? {
                save_peer_base(tx, &feed.device_id, &snap)?;
            }
        }

        let next_seq = prev_seq.max(feed.latest_seq).max(
            active.iter().map(|c| c.seq).max().unwrap_or(0),
        );
        tx.execute(
            "INSERT INTO sync_peer_cursors (peer_device_id, last_seq, last_hlc, last_synced_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(peer_device_id) DO UPDATE SET
                last_seq = excluded.last_seq,
                last_hlc = excluded.last_hlc,
                last_synced_at = excluded.last_synced_at",
            params![feed.device_id, next_seq, max_remote_hlc, now_iso()],
        )?;
        bump_hlc_floor(tx, &max_remote_hlc)?;
        set_suppress(tx, false)?;
        Ok(())
    })?;

    Ok(SyncFeedMergeReport {
        merge: merge_report.unwrap_or(SyncMergeReport {
            courses_inserted: 0,
            courses_updated: 0,
            notes_inserted: 0,
            notes_updated: 0,
            flashcards_inserted: 0,
            flashcards_updated: 0,

            review_logs_inserted: 0,

            harness_tasks_inserted: 0,

            harness_tasks_updated: 0,
            deadlines_inserted: 0,
            deadlines_updated: 0,
            skipped_older: 0,
            changed_rows: 0,
        }),
        conflicts_detected,
        purged,
        applied_changes: active.len(),
        auto_merged_fields,
    })
}

// ---------------------------------------------------------------------------
// Conflict center
// ---------------------------------------------------------------------------

fn parse_json_value(raw: &str) -> serde_json::Value {
    serde_json::from_str(raw).unwrap_or(serde_json::Value::Null)
}

pub fn list_conflicts(conn: &Connection) -> AppResult<Vec<SyncConflict>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, entity_type, entity_id, entity_label, fields_json, local_json, remote_json,
                local_hlc, remote_hlc, local_device, remote_device, status, created_at, resolved_at
           FROM sync_conflicts
          WHERE status = 'open'
          ORDER BY created_at DESC",
    )?;
    for row in stmt.query_map([], |r| {
        let fields_raw: String = r.get(4)?;
        Ok(SyncConflict {
            id: r.get(0)?,
            entity_type: r.get(1)?,
            entity_id: r.get(2)?,
            entity_label: r.get(3)?,
            fields: serde_json::from_str(&fields_raw).unwrap_or_default(),
            local_snapshot: parse_json_value(&r.get::<_, String>(5)?),
            remote_snapshot: parse_json_value(&r.get::<_, String>(6)?),
            local_hlc: r.get(7)?,
            remote_hlc: r.get(8)?,
            local_device: r.get(9)?,
            remote_device: r.get(10)?,
            status: r.get(11)?,
            created_at: r.get(12)?,
            resolved_at: r.get(13)?,
        })
    })? {
        out.push(row?);
    }
    Ok(out)
}

pub fn count_open_conflicts(conn: &Connection) -> AppResult<usize> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_conflicts WHERE status = 'open'",
        [],
        |r| r.get(0),
    )?;
    Ok(n as usize)
}

fn apply_note_snapshot(conn: &Connection, row: &SyncNoteRow) -> AppResult<()> {
    let exists: Option<Option<String>> = conn
        .query_row(
            "SELECT deleted_at FROM notes WHERE id = ?1",
            params![row.id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?;
    if exists.is_none() {
        conn.execute(
            "INSERT INTO notes (id, course_id, document_id, parent_id, title, content_md, content_json,
                                note_type, tags, created_at, updated_at, deleted_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL)",
            params![
                row.id, row.course_id, row.document_id, row.parent_id, row.title, row.content_md,
                row.content_json, row.note_type, row.tags, row.created_at, now_iso()
            ],
        )?;
        repo::sync_wikilinks(conn, &row.id, &row.content_md)?;
        return Ok(());
    }
    if exists.flatten().is_some() {
        conn.execute(
            "UPDATE notes SET deleted_at = NULL, updated_at = ?2 WHERE id = ?1",
            params![row.id, now_iso()],
        )?;
    }
    let _ = repo::update_note(
        conn,
        &crate::models::UpdateNoteInput {
            id: row.id.clone(),
            title: Some(row.title.clone()),
            content_md: Some(row.content_md.clone()),
            note_type: Some(row.note_type.clone()),
            tags: Some(repo::parse_tags(&row.tags)),
        },
    )?;
    Ok(())
}

fn apply_course_snapshot(conn: &Connection, row: &SyncCourseRow) -> AppResult<()> {
    let exists: Option<Option<String>> = conn
        .query_row(
            "SELECT deleted_at FROM courses WHERE id = ?1",
            params![row.id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?;
    if exists.is_none() {
        conn.execute(
            "INSERT INTO courses (id, name, semester, color, status, exam_date, sort_order, created_at, updated_at, deleted_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, NULL)",
            params![
                row.id, row.name, row.semester, row.color, row.status, row.exam_date,
                row.sort_order, row.created_at, now_iso()
            ],
        )?;
        return Ok(());
    }
    conn.execute(
        "UPDATE courses
            SET name = ?2, semester = ?3, color = ?4, status = ?5, exam_date = ?6,
                sort_order = ?7, deleted_at = NULL, updated_at = ?8
          WHERE id = ?1",
        params![
            row.id, row.name, row.semester, row.color, row.status, row.exam_date,
            row.sort_order, now_iso()
        ],
    )?;
    Ok(())
}

fn apply_flashcard_snapshot(conn: &Connection, row: &SyncFlashcardRow) -> AppResult<()> {
    let exists: Option<Option<String>> = conn
        .query_row(
            "SELECT deleted_at FROM flashcards WHERE id = ?1",
            params![row.id],
            |r| r.get::<_, Option<String>>(0),
        )
        .optional()?;
    if exists.is_none() {
        conn.execute(
            "INSERT INTO flashcards (id, course_id, note_id, excerpt_id, front_md, back_md, source_type, tags,
                                     state, due, stability, difficulty, elapsed_days, scheduled_days, reps, lapses,
                                     last_review, created_at, updated_at, deleted_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, NULL)",
            params![
                row.id, row.course_id, row.note_id, row.excerpt_id, row.front_md, row.back_md,
                row.source_type, row.tags, row.state, row.due, row.stability, row.difficulty,
                row.elapsed_days, row.scheduled_days, row.reps, row.lapses, row.last_review,
                row.created_at, now_iso()
            ],
        )?;
        return Ok(());
    }
    conn.execute(
        "UPDATE flashcards
            SET front_md = ?2, back_md = ?3, tags = ?4, deleted_at = NULL, updated_at = ?5
          WHERE id = ?1",
        params![row.id, row.front_md, row.back_md, row.tags, now_iso()],
    )?;
    Ok(())
}

pub fn resolve_conflict(
    conn: &Connection,
    conflict_id: &str,
    resolution: &str,
) -> AppResult<ResolveConflictResult> {
    if !matches!(resolution, "local" | "remote" | "both") {
        return Err(AppError::Validation("未知的冲突处理方式".into()));
    }
    let row = conn
        .query_row(
            "SELECT entity_type, entity_id, entity_label, local_json, remote_json, status
               FROM sync_conflicts WHERE id = ?1",
            params![conflict_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                ))
            },
        )
        .optional()?;
    let (entity_type, entity_id, entity_label, local_json, remote_json, status) = match row {
        Some(r) => r,
        None => return Err(AppError::NotFound("冲突记录不存在".into())),
    };
    if status != "open" {
        return Err(AppError::Validation("该冲突已处理".into()));
    }

    let local_snap = parse_json_value(&local_json);
    let remote_snap = parse_json_value(&remote_json);

    let mut copy_note_id: Option<String> = None;
    let message: String;

    if resolution == "both" && entity_type == "note" {
        let local_row: SyncNoteRow = serde_json::from_value(local_snap.clone())
            .map_err(|_| AppError::Validation("冲突快照损坏".into()))?;
        let remote_row: SyncNoteRow = serde_json::from_value(remote_snap.clone())
            .map_err(|_| AppError::Validation("冲突快照损坏".into()))?;
        let current = load_local_snapshot(conn, "note", &entity_id)?;
        let current_row = match current {
            Some(EntitySnapshot::Note(n)) => n,
            _ => local_row.clone(),
        };
        let current_matches_local = current_row.title == local_row.title
            && current_row.content_md == local_row.content_md
            && current_row.note_type == local_row.note_type
            && current_row.tags == local_row.tags;
        let losing = if current_matches_local { &remote_row } else { &local_row };
        let copy = repo::create_note(
            conn,
            &crate::models::CreateNoteInput {
                course_id: losing.course_id.clone(),
                title: format!("冲突副本 · {}", losing.title),
                content_md: losing.content_md.clone(),
                note_type: Some(losing.note_type.clone()),
                tags: Some(repo::parse_tags(&losing.tags)),
                document_id: losing.document_id.clone(),
                parent_id: losing.parent_id.clone(),
            },
        )?;
        copy_note_id = Some(copy.id);
        message = format!("已保留当前版本，并把另一版本另存为「冲突副本 · {}」", losing.title);
    } else {
        let chosen = if resolution == "remote" { &remote_snap } else { &local_snap };
        match entity_type.as_str() {
            "note" => {
                let snap: SyncNoteRow = serde_json::from_value(chosen.clone())
                    .map_err(|_| AppError::Validation("冲突快照损坏".into()))?;
                apply_note_snapshot(conn, &snap)?;
                message = format!("已采用{}版本：{}", if resolution == "remote" { "远端" } else { "本机" }, snap.title);
            }
            "course" => {
                let snap: SyncCourseRow = serde_json::from_value(chosen.clone())
                    .map_err(|_| AppError::Validation("冲突快照损坏".into()))?;
                apply_course_snapshot(conn, &snap)?;
                message = format!("已采用{}版本：{}", if resolution == "remote" { "远端" } else { "本机" }, snap.name);
            }
            "flashcard" => {
                let snap: SyncFlashcardRow = serde_json::from_value(chosen.clone())
                    .map_err(|_| AppError::Validation("冲突快照损坏".into()))?;
                apply_flashcard_snapshot(conn, &snap)?;
                message = "已采用所选闪卡版本".to_string();
            }
            other => {
                return Err(AppError::Validation(format!("暂不支持处理 {other} 类型的冲突")));
            }
        }
        let _ = entity_label;
    }

    let final_status = if resolution == "both" { "both" } else { resolution };
    conn.execute(
        "UPDATE sync_conflicts SET status = ?2, resolved_at = ?3 WHERE id = ?1",
        params![conflict_id, final_status, now_iso()],
    )?;

    Ok(ResolveConflictResult {
        conflict_id: conflict_id.to_string(),
        status: final_status.to_string(),
        copy_note_id,
        message,
    })
}

// ---------------------------------------------------------------------------
// Peers / status
// ---------------------------------------------------------------------------

pub fn list_peers(conn: &Connection) -> AppResult<Vec<SyncPeerInfo>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT peer_device_id, last_seq, last_hlc, last_synced_at
           FROM sync_peer_cursors ORDER BY last_synced_at DESC",
    )?;
    for row in stmt.query_map([], |r| {
        Ok(SyncPeerInfo {
            peer_device_id: r.get(0)?,
            last_seq: r.get(1)?,
            last_hlc: r.get(2)?,
            last_synced_at: r.get(3)?,
        })
    })? {
        out.push(row?);
    }
    Ok(out)
}

pub fn sync_status(conn: &Connection) -> AppResult<SyncStatusView> {
    let device_id = device_id(conn)?;
    let latest_seq: i64 = conn
        .query_row("SELECT COALESCE(MAX(seq), 0) FROM sync_changes", [], |r| r.get(0))?;
    let last_feed_seq = read_setting(conn, SETTING_LAST_FEED_SEQ)?
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let pending_changes: i64 = conn.query_row(
        "SELECT COUNT(*) FROM sync_changes WHERE seq > ?1",
        params![last_feed_seq],
        |r| r.get(0),
    )?;
    Ok(SyncStatusView {
        device_id,
        pending_changes,
        latest_seq,
        last_feed_seq,
        last_sync_at: read_setting(conn, SETTING_LAST_SYNC_AT)?,
        open_conflicts: count_open_conflicts(conn)?,
        peers: list_peers(conn)?,
    })
}

// ---------------------------------------------------------------------------
// Restore-backup change marking
// ---------------------------------------------------------------------------

const ALL_CHANGE_TABLES: &[(&str, &str)] = &[
    ("course", "courses"),
    ("note", "notes"),
    ("flashcard", "flashcards"),
    ("document", "documents"),
    ("excerpt", "excerpts"),
    ("annotation", "annotations"),
    ("review_log", "card_review_logs"),
    ("harness_task", "harness_tasks"),
    ("deadline", "deadlines"),
    ("ai_provider", "ai_providers"),
];

pub fn collect_all_entity_ids(conn: &Connection) -> AppResult<Vec<(String, String)>> {
    let mut out = Vec::new();
    for (kind, table) in ALL_CHANGE_TABLES {
        let mut stmt = conn.prepare(&format!("SELECT id FROM {table}"))?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for id in rows {
            out.push(((*kind).to_string(), id?));
        }
    }
    Ok(out)
}

/// Used after a backup restore or legacy import: logs every current row as changed
/// for this device so peers converge on the restored state.
pub fn mark_all_changed(conn: &Connection) -> AppResult<()> {
    let device = device_id(conn)?;
    for (kind, table) in ALL_CHANGE_TABLES {
        let mut stmt = conn.prepare(&format!("SELECT id FROM {table}"))?;
        let ids: Vec<String> = stmt
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        drop(stmt);
        for id in ids {
            let hlc = next_hlc(conn)?;
            conn.execute(
                "INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
                 VALUES (?1, ?2, ?3, 'upsert', ?4, ?5)",
                params![device, kind, id, hlc, now_iso()],
            )?;
        }
    }
    Ok(())
}

/// Logs purges for entities that existed before a restore but are gone afterwards.
pub fn mark_missing_as_purged(conn: &Connection, before: &[(String, String)]) -> AppResult<()> {
    let device = device_id(conn)?;
    for (kind, id) in before {
        let table = ALL_CHANGE_TABLES
            .iter()
            .find(|(k, _)| k == kind)
            .map(|(_, t)| *t)
            .unwrap_or("");
        if table.is_empty() {
            continue;
        }
        let exists: Option<i64> = conn
            .query_row(
                &format!("SELECT 1 FROM {table} WHERE id = ?1"),
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        if exists.is_none() {
            let hlc = next_hlc(conn)?;
            conn.execute(
                "INSERT INTO sync_changes (device_id, entity_type, entity_id, op, hlc, created_at)
                 VALUES (?1, ?2, ?3, 'purge', ?4, ?5)",
                params![device, kind, id, hlc, now_iso()],
            )?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Reader screenshot clips (clips/clip-*.png)
// ---------------------------------------------------------------------------

/// Same safety contract as `read_clip_image`: only `clip-*.png` names made of
/// ASCII word characters, dots and dashes are accepted, so a filename scanned
/// from a note or excerpt can never escape the `clips/` directory.
pub fn is_syncable_clip_name(name: &str) -> bool {
    name.starts_with("clip-")
        && name.ends_with(".png")
        && name.len() <= 80
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

/// Pulls every `noteforge-clip://<name>` referenced by a Markdown body.
pub fn extract_clip_names_from_markdown(md: &str) -> Vec<String> {
    const SCHEME: &str = "noteforge-clip://";
    let mut out = Vec::new();
    let mut rest = md;
    while let Some(pos) = rest.find(SCHEME) {
        let after = &rest[pos + SCHEME.len()..];
        let end = after
            .bytes()
            .position(|b| !(b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_')))
            .unwrap_or(after.len());
        let name = &after[..end];
        if is_syncable_clip_name(name) && !out.iter().any(|n: &String| n == name) {
            out.push(name.to_string());
        }
        rest = &after[end..];
        if rest.is_empty() {
            break;
        }
        // Skip one byte so we always make progress even on empty matches.
        rest = &rest[rest.char_indices().nth(1).map(|(i, _)| i).unwrap_or(rest.len())..];
    }
    out
}

/// Every clip file referenced by active notes' Markdown or active image
/// excerpts, deduplicated and sorted. Used by the WebDAV relay to decide which
/// clips to upload/download (and by the Android LAN client counterpart).
pub fn collect_referenced_clip_names(conn: &Connection) -> AppResult<Vec<String>> {
    let mut names: BTreeSet<String> = BTreeSet::new();
    {
        let mut stmt = conn.prepare(
            "SELECT n.content_md
               FROM notes n
               JOIN courses c ON c.id = n.course_id AND c.deleted_at IS NULL
              WHERE n.deleted_at IS NULL
                AND n.content_md LIKE '%noteforge-clip://%'",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for md in rows {
            for name in extract_clip_names_from_markdown(&md?) {
                names.insert(name);
            }
        }
    }
    {
        let mut stmt = conn.prepare(
            "SELECT e.crop_image_path
               FROM excerpts e
               JOIN documents d ON d.id = e.document_id AND d.deleted_at IS NULL
              WHERE e.deleted_at IS NULL
                AND e.excerpt_type = 'image_crop'
                AND e.crop_image_path IS NOT NULL
                AND e.crop_image_path <> ''",
        )?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
        for raw in rows {
            let path = raw?;
            let normalized = path.replace('\\', "/");
            let trimmed = normalized
                .strip_prefix("noteforge-clip://")
                .unwrap_or(&normalized);
            let trimmed = trimmed.split(['?', '#']).next().unwrap_or(trimmed);
            let base = trimmed.rsplit('/').next().unwrap_or(trimmed);
            if is_syncable_clip_name(base) {
                names.insert(base.to_string());
            }
        }
    }
    Ok(names.into_iter().collect())
}

fn is_png_bytes(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A])
}

/// Verifies a downloaded clip payload looks like a PNG before it replaces the
/// local copy (protects against HTML error pages or truncated transfers being
/// cached under a clip filename).
pub fn is_valid_clip_png(bytes: &[u8]) -> bool {
    is_png_bytes(bytes)
}

// ---------------------------------------------------------------------------
// Content-addressed attachments (SHA-256, separate channel from text changes)
// ---------------------------------------------------------------------------

pub struct UploadAttachment {
    pub document_id: String,
    pub sha256: String,
    pub bytes: u64,
    pub file_path: PathBuf,
}

pub struct DownloadAttachment {
    pub document_id: String,
    pub file_name: String,
    pub sha256: String,
    pub target_path: PathBuf,
}

pub fn sha256_file(path: &Path) -> AppResult<(String, u64)> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok((hex, total))
}

pub fn sha256_bytes(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

/// One library attachment whose SHA-256 needs to be verified (or can be reused
/// from the manifest when the file size and mtime are unchanged).
pub struct AttachmentHashCandidate {
    pub document_id: String,
    pub file_path: String,
    pub cached_sha: Option<String>,
    pub bytes: u64,
}

#[derive(Clone)]
pub struct AttachmentHashResolved {
    pub document_id: String,
    pub file_path: String,
    pub sha: String,
    pub bytes: u64,
}

fn file_mtime_secs(meta: &std::fs::Metadata) -> Option<i64> {
    meta.modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs() as i64)
}

/// Reads the database state quickly (under the DB lock) and decides which
/// attachments actually need SHA-256 computation. Hashing 2.7 GB of PDFs on
/// every 45-second sync held the single SQLite connection and made every other
/// command — including diagnostics self-test — queue behind it.
pub fn collect_attachment_hash_candidates(
    conn: &Connection,
) -> AppResult<Vec<AttachmentHashCandidate>> {
    let docs: Vec<(String, String, Option<String>)> = {
        let mut stmt = conn.prepare(
            "SELECT id, file_path, file_hash FROM documents
              WHERE deleted_at IS NULL AND file_path NOT LIKE 'scratch://%'",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };
    let mut manifest: HashMap<String, (String, i64, String)> = HashMap::new();
    {
        let mut stmt = conn.prepare("SELECT file_path, sha256, bytes, updated_at FROM sync_attachments")?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?))
        })?;
        for row in rows {
            let (path, sha, bytes, updated_at) = row?;
            manifest.insert(path, (sha, bytes, updated_at));
        }
    }
    let mut out = Vec::new();
    for (document_id, file_path, _existing_hash) in docs {
        let Ok(meta) = std::fs::metadata(&file_path) else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let bytes = meta.len();
        // Reuse the stored hash only when the file size is unchanged and the
        // manifest was written after the file's last modification (2s tolerance
        // for filesystem timestamp granularity).
        let cached_sha = manifest.get(&file_path).and_then(|(sha, recorded_bytes, updated_at)| {
            if *recorded_bytes != bytes as i64 {
                return None;
            }
            let mtime = file_mtime_secs(&meta)?;
            let recorded = chrono::DateTime::parse_from_rfc3339(updated_at).ok()?;
            if recorded.timestamp() + 2 >= mtime {
                Some(sha.clone())
            } else {
                None
            }
        });
        out.push(AttachmentHashCandidate {
            document_id,
            file_path,
            cached_sha,
            bytes,
        });
    }
    Ok(out)
}

/// Computes SHA-256 for candidates without a valid cached hash. Call this
/// OUTSIDE the database lock so heavy disk I/O never blocks other commands.
pub fn resolve_attachment_hashes(
    candidates: Vec<AttachmentHashCandidate>,
) -> AppResult<Vec<AttachmentHashResolved>> {
    let mut out = Vec::with_capacity(candidates.len());
    for cand in candidates {
        let sha = match cand.cached_sha {
            Some(sha) => sha,
            None => sha256_file(Path::new(&cand.file_path))?.0,
        };
        out.push(AttachmentHashResolved {
            document_id: cand.document_id,
            file_path: cand.file_path,
            sha,
            bytes: cand.bytes,
        });
    }
    Ok(out)
}

/// Writes verified hashes back to `documents.file_hash` and `sync_attachments`
/// without emitting change-log noise.
pub fn apply_attachment_hashes(conn: &Connection, resolved: &[AttachmentHashResolved]) -> AppResult<usize> {
    let prev_suppress = read_setting(conn, SETTING_SUPPRESS)?.unwrap_or_else(|| "0".into());
    set_suppress(conn, true)?;
    let result = (|| -> AppResult<usize> {
        for item in resolved {
            let existing_hash: Option<String> = conn.query_row(
                "SELECT file_hash FROM documents WHERE id = ?1",
                params![item.document_id],
                |r| r.get::<_, Option<String>>(0),
            )?;
            let prev_manifest: Option<(String, i64)> = conn
                .query_row(
                    "SELECT sha256, bytes FROM sync_attachments WHERE file_path = ?1",
                    params![item.file_path],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            if prev_manifest.as_ref().map(|(s, b)| s != &item.sha || *b != item.bytes as i64).unwrap_or(true) {
                conn.execute(
                    "INSERT INTO sync_attachments (file_path, sha256, bytes, updated_at)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(file_path) DO UPDATE SET
                        sha256 = excluded.sha256, bytes = excluded.bytes, updated_at = excluded.updated_at",
                    params![item.file_path, item.sha, item.bytes as i64, now_iso()],
                )?;
            }
            if existing_hash.as_deref() != Some(item.sha.as_str()) {
                conn.execute(
                    "UPDATE documents SET file_hash = ?2 WHERE id = ?1",
                    params![item.document_id, item.sha],
                )?;
            }
        }
        Ok(resolved.len())
    })();
    set_suppress(conn, prev_suppress == "1")?;
    result
}

/// Computes/refreshes SHA-256 hashes for local library documents and stores them on
/// `documents.file_hash` + the `sync_attachments` manifest without emitting change-log noise.
pub fn refresh_local_attachment_hashes(conn: &Connection) -> AppResult<usize> {
    let candidates = collect_attachment_hash_candidates(conn)?;
    let to_hash = candidates.iter().filter(|c| c.cached_sha.is_none()).count();
    let resolved = resolve_attachment_hashes(candidates)?;
    apply_attachment_hashes(conn, &resolved)?;
    Ok(to_hash)
}

/// Records the hash of one local attachment (used by per-document manual upload)
/// without hashing every library file, keeping the change log quiet.
pub fn record_local_attachment_hash(
    conn: &Connection,
    document_id: &str,
    file_path: &str,
    sha256: &str,
    bytes: u64,
) -> AppResult<()> {
    let prev_suppress = read_setting(conn, SETTING_SUPPRESS)?.unwrap_or_else(|| "0".into());
    set_suppress(conn, true)?;
    let result = (|| -> AppResult<()> {
        conn.execute(
            "INSERT INTO sync_attachments (file_path, sha256, bytes, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(file_path) DO UPDATE SET
                sha256 = excluded.sha256, bytes = excluded.bytes, updated_at = excluded.updated_at",
            params![file_path, sha256, bytes as i64, now_iso()],
        )?;
        conn.execute(
            "UPDATE documents SET file_hash = ?2 WHERE id = ?1 AND COALESCE(file_hash, '') <> ?2",
            params![document_id, sha256],
        )?;
        Ok(())
    })();
    set_suppress(conn, prev_suppress == "1")?;
    result
}

pub(crate) fn library_file_name_of(file_path: &str) -> Option<String> {
    let p = Path::new(file_path);
    let in_library = p
        .parent()
        .and_then(|par| par.file_name())
        .and_then(|n| n.to_str())
        == Some("library");
    if in_library {
        p.file_name().and_then(|n| n.to_str()).map(str::to_string)
    } else {
        None
    }
}

pub fn upload_candidates(conn: &Connection) -> AppResult<Vec<UploadAttachment>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, file_path, file_hash FROM documents
          WHERE deleted_at IS NULL
            AND file_hash IS NOT NULL AND file_hash <> ''
            AND file_path NOT LIKE 'scratch://%'",
    )?;
    let rows: Vec<(String, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    drop(stmt);
    for (document_id, file_path, sha256) in rows {
        if library_file_name_of(&file_path).is_none() {
            continue;
        }
        let path = PathBuf::from(&file_path);
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.is_file() {
                out.push(UploadAttachment {
                    document_id,
                    sha256,
                    bytes: meta.len(),
                    file_path: path,
                });
            }
        }
    }
    Ok(out)
}

pub fn download_candidates(conn: &Connection, library_dir: &Path) -> AppResult<Vec<DownloadAttachment>> {
    let mut out = Vec::new();
    let mut stmt = conn.prepare(
        "SELECT id, file_path, file_hash FROM documents
          WHERE deleted_at IS NULL
            AND file_hash IS NOT NULL AND file_hash <> ''",
    )?;
    let rows: Vec<(String, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    for (document_id, file_path, sha256) in rows {
        let file_name = match library_file_name_of(&file_path) {
            Some(name) if !name.contains(['/', '\\']) && !name.contains("..") => name,
            _ => continue,
        };
        let target_path = library_dir.join(&file_name);
        if !target_path.is_file() {
            out.push(DownloadAttachment {
                document_id,
                file_name,
                sha256,
                target_path,
            });
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Integrity check
// ---------------------------------------------------------------------------

pub fn verify_integrity(conn: &Connection, library_dir: &Path) -> AppResult<IntegrityReport> {
    let mut details: Vec<String> = Vec::new();
    let integrity_ok = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
        .map(|s| s == "ok")
        .unwrap_or(false);
    if !integrity_ok {
        details.push("SQLite 完整性检查未通过".into());
    }
    let fts_ok = conn
        .execute("INSERT INTO notes_fts(notes_fts) VALUES('integrity-check')", [])
        .is_ok();
    if !fts_ok {
        details.push("全文索引完整性检查未通过".into());
        details.push("可在同步中心点击「一键重建全文索引」修复".into());
    }

    let docs: Vec<(String, String, String, Option<String>)> = {
        let mut stmt = conn.prepare(
            "SELECT id, title, file_path, file_hash FROM documents
              WHERE deleted_at IS NULL AND file_path NOT LIKE 'scratch://%'",
        )?;
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<Result<Vec<_>, _>>()?;
        rows
    };
    let mut attachments_checked = 0usize;
    let mut attachments_missing = 0usize;
    let mut attachments_corrupted = 0usize;
    for (_id, title, file_path, file_hash) in docs {
        let path = PathBuf::from(&file_path);
        if !path.is_file() {
            // Only count library attachments as expected local files.
            if path.starts_with(library_dir) {
                attachments_checked += 1;
                attachments_missing += 1;
                details.push(format!("附件缺失：{title}"));
            }
            continue;
        }
        attachments_checked += 1;
        let (sha, bytes) = sha256_file(&path)?;
        let expected = file_hash.or_else(|| {
            conn.query_row(
                "SELECT sha256 FROM sync_attachments WHERE file_path = ?1",
                params![file_path],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
        });
        if let Some(expected_sha) = expected {
            if expected_sha != sha {
                attachments_corrupted += 1;
                details.push(format!("附件校验不符：{title}（{} 字节）", bytes));
            }
        }
    }

    let changes_total: i64 = conn.query_row("SELECT COUNT(*) FROM sync_changes", [], |r| r.get(0))?;
    let conflicts_open = count_open_conflicts(conn)?;
    if conflicts_open > 0 {
        details.push(format!("还有 {conflicts_open} 个同步冲突待处理"));
    }
    if attachments_missing > 0 {
        details.push("缺失附件联网后同步一次通常会自动补齐".into());
    }
    if attachments_corrupted > 0 {
        details.push("损坏附件需从源设备重新同步或重新导入".into());
    }
    if details.is_empty() {
        details.push("数据库、全文索引与附件校验均通过".into());
    }

    Ok(IntegrityReport {
        integrity_ok,
        fts_ok,
        attachments_checked,
        attachments_missing,
        attachments_corrupted,
        changes_total,
        conflicts_open,
        detail: details.join("；"),
    })
}

pub fn rebuild_search_index(conn: &Connection) -> AppResult<usize> {
    conn.execute("INSERT INTO notes_fts(notes_fts) VALUES('rebuild')", [])?;
    let count: i64 = conn.query_row("SELECT COUNT(*) FROM notes", [], |r| r.get(0))?;
    Ok(count as usize)
}