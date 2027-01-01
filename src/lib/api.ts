import { invoke } from "@tauri-apps/api/core";
import type { UpdatePolicy } from "./appUpdate";

// ---------------------------------------------------------------------------
// Types mirroring src-tauri/src/models.rs (camelCase JSON)
// ---------------------------------------------------------------------------

export type CourseStatus = "active" | "exam_sprint" | "archived";
export type NoteType = "note" | "outline" | "mistake" | "summary" | "handwriting";
export type FlashcardSourceType = "manual" | "qa" | "cloze" | "excerpt";

export interface SystemInfo {
  appVersion: string;
  platform: string;
  arch: string;
  dbPath: string;
  sqliteVersion: string;
  journalMode: string;
  walEnabled: boolean;
  foreignKeys: boolean;
  schemaVersion: number;
  migrationCount: number;
  tableCount: number;
  fts5Enabled: boolean;
  courseCount: number;
  noteCount: number;
  dbSizeBytes: number;
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number | null;
  publishedAt: string | null;
  platform: string;
  /** 发布方在 Release 正文声明的推送策略：silent=静默（仅手动检查可见），notice=启动后提醒一次。 */
  policy: UpdatePolicy;
}

export interface SelfTestStep {
  name: string;
  ok: boolean;
  detail: string;
}

export interface SelfTestReport {
  ok: boolean;
  durationMs: number;
  steps: SelfTestStep[];
  summary: string;
}

export interface Course {
  id: string;
  name: string;
  semester: string;
  color: string;
  status: CourseStatus;
  examDate: string | null;
  sortOrder: number;
  noteCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Note {
  id: string;
  courseId: string;
  documentId: string | null;
  parentId: string | null;
  title: string;
  contentMd: string;
  contentJson: string | null;
  noteType: NoteType;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface NoteSearchHit {
  note: Note;
  snippet: string;
  score: number;
}

export interface CreateCourseInput {
  name: string;
  semester: string;
  color?: string;
  status?: CourseStatus;
  examDate?: string | null;
}

export interface UpdateCourseInput {
  id: string;
  name?: string;
  semester?: string;
  color?: string;
  status?: CourseStatus;
  examDate?: string | null;
  sortOrder?: number;
}

export interface CreateNoteInput {
  courseId: string;
  title: string;
  contentMd: string;
  noteType?: NoteType;
  tags?: string[];
  documentId?: string;
  parentId?: string;
}

export interface UpdateNoteInput {
  id: string;
  title?: string;
  contentMd?: string;
  noteType?: NoteType;
  tags?: string[];
}

export interface SearchNotesInput {
  query: string;
  courseId?: string | null;
  limit?: number;
}

export interface SeedResult {
  seeded: boolean;
  courses: number;
  notes: number;
  message: string;
}

export interface BackupResult {
  path: string;
  bytes: number;
  createdAt: string;
  attachmentCount: number;
  clipCount: number;
  inkCount: number;
  reusedCount: number;
  reusedBytes: number;
}

export interface BackupEntry {
  fileName: string;
  path: string;
  kind: "bundle" | "legacy" | "premigrate" | string;
  bytes: number;
  createdAt: string;
  schemaVersion: number;
  attachmentCount: number;
  clipCount: number;
  inkCount: number;
}

export interface BackupVerifyReport {
  ok: boolean;
  fileName: string;
  kind: string;
  checkedFiles: number;
  checkedBytes: number;
  schemaVersion: number;
  problems: string[];
}

export interface PrunedBackup {
  fileName: string;
  kind: string;
  bytes: number;
  freedBytes: number;
}

export interface PruneReport {
  dryRun: boolean;
  keepN: number;
  kept: number;
  skippedPremigrate: number;
  removed: PrunedBackup[];
  freedBytes: number;
  problems: string[];
}

export interface RestoreResult {
  restoredFrom: string;
  safetyBackupPath: string;
  schemaVersion: number;
  attachmentCount: number;
}

export interface ExportResult {
  markdown: string;
  courseCount: number;
  noteCount: number;
}

// ---------------------------------------------------------------------------
// v0.2.0 数据主权：版本历史 / 回收站 / 导入导出
// ---------------------------------------------------------------------------

export interface NoteRevision {
  id: string;
  noteId: string;
  title: string;
  contentMd: string;
  noteType: NoteType;
  tags: string[];
  source: "create" | "update" | "restore";
  createdAt: string;
}

export type RecycleKind = "course" | "note" | "document" | "flashcard" | "excerpt";

export interface RecycleItem {
  kind: RecycleKind;
  id: string;
  title: string;
  subtitle: string;
  deletedAt: string;
}

export interface RecycleBinView {
  retentionDays: number;
  items: RecycleItem[];
}

export interface ExportFile {
  path: string;
  content: string;
}

export interface ObsidianExportResult {
  files: ExportFile[];
  courseCount: number;
  noteCount: number;
}

export interface FlashcardExportResult {
  content: string;
  cardCount: number;
}

export interface ImportTextFile {
  name: string;
  content: string;
}

export interface ImportPreviewItem {
  fileName: string;
  title: string;
  status: "new" | "duplicate" | "invalid";
  detail: string;
}

export interface ImportPreview {
  items: ImportPreviewItem[];
  newCount: number;
  duplicateCount: number;
  invalidCount: number;
}

export interface ImportReport {
  inserted: number;
  skipped: number;
  failed: number;
  messages: string[];
}

// ---------------------------------------------------------------------------
// 课程/笔记/闪卡迁移同步包 (PC <-> Android JSON incremental / full bundle)
// ---------------------------------------------------------------------------

/**
 * 同步包包含课程、笔记、闪卡、复习日志、文档记录、摘录与手写/高亮批注（不含附件文件本体、
 * AI 对话与系统设置）。合并策略为按 updatedAt 比较的行级 LWW；导入时缺失父记录的条目会被跳过。
 */
export interface SyncBundle {
  schemaVersion: number;
  exportedAt: string;
  since: string | null;
  courses: unknown[];
  notes: unknown[];
  flashcards: unknown[];
  cardReviewLogs: unknown[];
  documents?: unknown[];
  excerpts?: unknown[];
  annotations?: unknown[];
  harnessTasks?: unknown[];
  deadlines?: unknown[];
  aiProviders?: unknown[];
  readingArticles?: unknown[];
  readingTranslations?: unknown[];
  studyGoals?: unknown[];
  kvStates?: unknown[];
  aiConversations?: unknown[];
  aiMessages?: unknown[];
  noteRevisions?: unknown[];
  /** 导出端容错提示：对方导出同步包时有异常行（如文本编码非法）被跳过时出现。 */
  exportWarnings?: string[];
}

/** 英文精读文章同步行（时间戳为毫秒整数）。 */
export interface ReadingArticleRow {
  id: string;
  title: string;
  content: string;
  source: string;
  coverUrl?: string | null;
  sourceDocId?: string | null;
  sourcePage?: number | null;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

/** 英文精读译文缓存同步行（id = articleId:段落序号:原文哈希）。 */
export interface ReadingTranslationRow {
  id: string;
  articleId: string;
  text: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

/** 学习每日目标同步行（id = vocab_daily_goal / flashcard_daily_goal）。 */
export interface StudyGoalRow {
  id: string;
  value: number;
  updatedAt: number;
}

/** 通用用户状态 KV 同步行（课表 / 专注记录 / 高频生词 / RSS / Web 书签 / 笔盒 / 书签与页码）。 */
export interface SyncedKvRow {
  id: string;
  value: string;
  updatedAt: number;
}

export interface ReadingLibraryView {
  articles: ReadingArticleRow[];
  translations: ReadingTranslationRow[];
}

/** Merge counters returned by import_sync_bundle. */
export interface SyncMergeReport {
  coursesInserted: number;
  coursesUpdated: number;
  notesInserted: number;
  notesUpdated: number;
  flashcardsInserted: number;
  flashcardsUpdated: number;
  reviewLogsInserted: number;
  harnessTasksInserted?: number;
  harnessTasksUpdated?: number;
  deadlinesInserted?: number;
  deadlinesUpdated?: number;
  skippedOlder: number;
  changedRows?: number;
}

export interface WebDavConfigView {
  url: string;
  username: string;
  hasPassword: boolean;
  /** false = 仅同步文字：PDF/图片附件不自动上传或下载，可在书架单本按需传输。 */
  syncAttachments: boolean;
}

export interface LanSyncInfo {
  running: boolean;
  port: number;
  urls: string[];
  error: string | null;
  /** True while the hub is running: every /noteforge/* request needs the pairing code. */
  requirePairing?: boolean;
  /** One-time 6-digit code generated when the hub was started (desktop only). */
  pairingCode?: string | null;
}

export interface WebDavSyncReport {
  merge: SyncMergeReport;
  uploadedFiles: number;
  downloadedFiles: number;
  syncedAt: string;
  conflictsDetected: number;
  peersSynced: number;
  warnings?: string[];
  autoMergedFields?: number;
  /** 本次是否允许传输 PDF/图片附件（false = 仅同步文字）。 */
  syncAttachments?: boolean;
  /** 仅文字模式下本次跳过的本机待上传 / 云端待下载附件数。 */
  skippedUploads?: number;
  skippedDownloads?: number;
  harnessCapturesUploaded?: number;
  harnessCapturesDownloaded?: number;
  /** 读者截图（clips/clip-*.png）本地上传 / 云端下载数量（不受「仅同步文字」开关影响）。 */
  clipFilesUploaded?: number;
  clipFilesDownloaded?: number;
  /** 平板原生手写笔迹（noteforge_ink/*.json）本地上传 / 云端下载数量（不受「仅同步文字」开关影响）。 */
  inkFilesUploaded?: number;
  inkFilesDownloaded?: number;
}

export interface AttachmentTransferResult {
  documentId: string;
  fileName: string;
  bytes: number;
  message: string;
}

/** 单本附件在云端的存在状态（HEAD 探测 blob）。 */
export interface CloudAttachmentPresence {
  documentId: string;
  inCloud: boolean;
}

export interface SyncChange {
  seq: number;
  deviceId: string;
  entityType: string;
  entityId: string;
  op: string;
  hlc: string;
  createdAt: string;
}

export interface SyncPeerInfo {
  peerDeviceId: string;
  lastSeq: number;
  lastHlc: string;
  lastSyncedAt: string;
}

export interface SyncConflict {
  id: string;
  entityType: string;
  entityId: string;
  entityLabel: string;
  fields: string[];
  localSnapshot: Record<string, unknown>;
  remoteSnapshot: Record<string, unknown>;
  localHlc: string;
  remoteHlc: string;
  localDevice: string;
  remoteDevice: string;
  status: string;
  createdAt: string;
  resolvedAt: string | null;
}

export interface ResolveConflictResult {
  conflictId: string;
  status: string;
  copyNoteId: string | null;
  message: string;
}

export interface SyncStatusView {
  deviceId: string;
  pendingChanges: number;
  latestSeq: number;
  /** `sync_changes` 实际行数（历史行清理后仍准确；latestSeq 只是自增高水位）。 */
  changesTotal: number;
  lastFeedSeq: number;
  lastSyncAt: string | null;
  openConflicts: number;
  peers: SyncPeerInfo[];
}

export interface IntegrityReport {
  integrityOk: boolean;
  ftsOk: boolean;
  attachmentsChecked: number;
  attachmentsMissing: number;
  attachmentsCorrupted: number;
  changesTotal: number;
  conflictsOpen: number;
  detail: string;
}

// ---------------------------------------------------------------------------
// FSRS flashcards
// ---------------------------------------------------------------------------

/** state: 0 = New, 1 = Learning, 2 = Review, 3 = Relearning (mirrors the Rust model). */
export interface Flashcard {
  id: string;
  courseId: string;
  noteId: string | null;
  excerptId: string | null;
  frontMd: string;
  backMd: string;
  sourceType: FlashcardSourceType;
  tags: string[];
  state: number;
  due: string | null;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReview: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateFlashcardInput {
  courseId: string;
  frontMd: string;
  backMd: string;
  sourceType?: FlashcardSourceType;
  noteId?: string | null;
  excerptId?: string | null;
  tags?: string[];
}

export interface UndoFlashcardReviewInput {
  id: string;
  state: number;
  due: string | null;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReview: string | null;
}

/** rating follows the FSRS scale: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy. */
export interface ReviewFlashcardInput {
  id: string;
  rating: 1 | 2 | 3 | 4;
  /**
   * 可选短时重学步（分钟）：>0 时这次评分的下次到期覆盖为 N 分钟后（单词本「模糊 / 困难」用），
   * FSRS 稳定度 / 难度仍按本次评分计算。
   */
  shortIntervalMinutes?: number;
}

export interface UpdateFlashcardInput {
  id: string;
  frontMd: string;
  backMd: string;
  tags?: string[];
}

// ---------------------------------------------------------------------------
// Documents, excerpts and local offline OCR
// ---------------------------------------------------------------------------

export type ExcerptType = "text" | "image_crop";

export interface DocumentItem {
  id: string;
  courseId: string;
  title: string;
  filePath: string;
  fileType: string;
  pageCount: number;
  createdAt: string;
  updatedAt: string;
  /** 本机磁盘上是否真的有这份附件（仅云端模式下同步来的文档为 false）。 */
  localAvailable?: boolean;
}

export interface CreateDocumentInput {
  courseId: string;
  title: string;
  filePath: string;
  fileType?: string;
  pageCount?: number;
}

export interface ExcerptItem {
  id: string;
  documentId: string;
  pageNumber: number;
  excerptType: "text" | "image_crop";
  contentText: string;
  imagePath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateExcerptInput {
  documentId: string;
  pageNumber?: number;
  excerptType?: "text" | "image_crop";
  contentText: string;
  imagePath?: string | null;
}

export interface SaveReaderClipInput {
  documentId: string;
  pageNumber?: number;
  pngBase64: string;
  width?: number;
  height?: number;
  caption?: string | null;
}

export interface SavedClip {
  fileName: string;
  imagePath: string;
  excerpt: ExcerptItem;
}

/** Harness task capture: only writes a PNG under clips/, never creates an excerpt. */
export interface SavedHarnessCapture {
  fileName: string;
  imagePath: string;
}

export interface OcrWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrLine {
  text: string;
  words: OcrWord[];
}

export interface OcrPageResult {
  width: number;
  height: number;
  text: string;
  lines: OcrLine[];
}

// ---------------------------------------------------------------------------
// v2.0 Batch 3：独立本地离线英汉词典（<app_data_dir>/offline_dict.db）
// ---------------------------------------------------------------------------

export interface OfflineDictEntry {
  word: string;
  phonetic: string;
  definition: string;
  translation: string;
  tag: string;
}

export interface OfflineDictImportReport {
  imported: number;
  skipped: number;
  total: number;
}

export interface OfflineDictStats {
  count: number;
  bytes: number;
}

/** Result of the one-shot OCR pass over screenshot excerpts / notes. */
export interface ClipOcrBackfill {
  excerptsFilled: number;
  notesFilled: number;
  failed: number;
}

// ---------------------------------------------------------------------------
// Handwriting annotations (ink / highlight / underline / note / shape)
// ---------------------------------------------------------------------------

export type AnnotationType = "ink" | "highlight" | "underline" | "note" | "shape";

export interface AnnotationItem {
  id: string;
  documentId: string;
  pageNumber: number;
  annoType: AnnotationType;
  color: string;
  geometryJson: string;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAnnotationInput {
  documentId: string;
  pageNumber: number;
  annoType?: AnnotationType;
  color?: string;
  geometryJson: string;
  comment?: string | null;
}

// ---------------------------------------------------------------------------
// AI study assistant (providers, conversations, messages, local FTS5 RAG)
// ---------------------------------------------------------------------------

export type AiProviderType = "openai_compatible" | "gemini" | "claude" | "ollama";

export interface AiProvider {
  id: string;
  name: string;
  providerType: AiProviderType;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SaveAiProviderInput {
  id?: string;
  name: string;
  providerType: AiProviderType;
  baseUrl: string;
  model: string;
  apiKey?: string;
  isDefault?: boolean;
}

export interface AiConversation {
  id: string;
  courseId: string | null;
  providerId: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id: string;
  conversationId: string;
  role: "system" | "user" | "assistant" | "tool";
  contentMd: string;
  createdAt: string;
}

export interface AiRagContext {
  contextText: string;
  matchedCount: number;
  matchedTitles: string[];
}

export interface AiStreamEvent {
  streamId: string;
  delta: string;
  done: boolean;
  error: string | null;
  /** Reasoning-model thought chunk (`delta.reasoning_content`); absent on content events. */
  reasoningDelta?: string | null;
}

// ---------------------------------------------------------------------------
// Tauri command wrappers
// ---------------------------------------------------------------------------

interface NativeOcrBridge {
  isOcrAvailable?: () => boolean;
  ocrImageBase64?: (requestId: string, pngBase64: string) => void;
  ocrImageFile?: (requestId: string, filePath: string) => void;
}

function getNativeOcrBridge(): NativeOcrBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as unknown as { NoteForgeNative?: NativeOcrBridge }).NoteForgeNative;
  if (bridge && bridge.isOcrAvailable?.()) return bridge;
  return null;
}

function callNativeOcr(
  invokeBridge: (bridge: NativeOcrBridge, requestId: string) => void,
): Promise<OcrPageResult> {
  const bridge = getNativeOcrBridge();
  if (!bridge) return Promise.reject(new Error("当前环境未提供原生离线 OCR"));
  const requestId = `ocr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise<OcrPageResult>((resolve, reject) => {
    const win = window as unknown as {
      __onNativeOcrResult?: (id: string, rawJson: string) => void;
    };
    const prev = win.__onNativeOcrResult;
    let settled = false;
    const cleanup = () => {
      if (prev) win.__onNativeOcrResult = prev;
      else delete win.__onNativeOcrResult;
    };
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Android 离线 OCR 超时，请重试"));
    }, 60_000);

    win.__onNativeOcrResult = (id: string, rawJson: string) => {
      if (id !== requestId) {
        prev?.(id, rawJson);
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      try {
        const parsed = JSON.parse(rawJson) as {
          ok?: boolean;
          error?: string;
          width?: number;
          height?: number;
          text?: string;
          lines?: OcrLine[];
        };
        if (!parsed.ok) {
          reject(new Error(parsed.error || "Android 离线 OCR 识别失败"));
          return;
        }
        resolve({
          width: parsed.width ?? 0,
          height: parsed.height ?? 0,
          text: parsed.text ?? "",
          lines: Array.isArray(parsed.lines) ? parsed.lines : [],
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error("解析 Android OCR 结果失败"));
      }
    };

    try {
      invokeBridge(bridge, requestId);
    } catch (err) {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        cleanup();
        reject(err instanceof Error ? err : new Error("调用 Android OCR 失败"));
      }
    }
  });
}

function normalizeClipOcrText(raw: string): string {
  const compact = raw.replace(/\s+/g, " ").trim();
  return compact.length > 1200 ? `${compact.slice(0, 1200)}…` : compact;
}

export interface ClipOcrBackfillTargets {
  excerpts: Array<{ id: string; imagePath: string }>;
  notes: Array<{ id: string; contentMd: string; clipPaths: string[] }>;
}

/** True when running inside the Tauri WebView (desktop or Android). */
export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 与 Rust 侧 `RAW_BYTES_MARKER` 保持一致：后端返回非 UTF-8 页面（如 GBK 教务系统）时的原始字节标记。 */
const RAW_BYTES_MARKER = "__NOTEFORGE_RAW_BYTES__:";

/** 把后端返回的课表网页内容还原为可读文本：UTF-8 直接使用，原始字节按 UTF-8 → GBK 依次尝试。 */
export function decodeTimetableResponse(raw: string): string {
  if (typeof raw !== "string" || !raw.startsWith(RAW_BYTES_MARKER)) return raw;
  const body = raw.slice(RAW_BYTES_MARKER.length);
  const bytes = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i += 1) bytes[i] = body.charCodeAt(i) & 0xff;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("gbk").decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

export const api = {
  systemInfo: () => invoke<SystemInfo>("get_system_info"),
  selfTest: () => invoke<SelfTestReport>("run_db_self_test"),
  /** v1.1.5：手动检查 GitHub Releases 是否有新版本（后端带 User-Agent 与超时）。 */
  checkAppUpdate: () => invoke<AppUpdateInfo>("check_app_update"),
  /** v1.1.5：用系统默认浏览器打开 http / https 链接（Release 页或安装包）。 */
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
  /** v1.3 Batch 3：桌面端独立学习 Web 窗口（Android 走 NativeBridge.openStudyWeb）。 */
  openStudyWebWindow: (url: string, title: string) =>
    invoke<void>("open_study_web_window", { url, title }),
  getTimetable: () => invoke<string | null>("get_timetable"),
  saveTimetable: (payloadJson: string) => invoke<void>("save_timetable", { payloadJson }),
  /** v1.4：直连抓取课表网页（Rust 侧带 15s 超时、4MB 上限与浏览器 UA，规避 WebView CORS）。 */
  fetchTimetableUrl: async (url: string): Promise<string> =>
    decodeTimetableResponse(await invoke<string>("fetch_timetable_url", { url })),
  /** v2.4：打开内置课表登录浏览器窗口（桌面端独立 WebView2，支持统一认证登录态）。 */
  openTimetableWebWindow: (url: string) =>
    invoke<void>("open_timetable_web_window", { url }),
  /** v2.4：直接从已打开的内置课表浏览器窗口读取当前页（含同源 iframe）课表内容。 */
  extractTimetableFromWebWindow: () =>
    invoke<string>("extract_timetable_from_web_window"),
  /** v1.5 英文精读：后端直连免费词典查词，返回原始 JSON 文本（规避 WebView CORS）。 */
  lookupWordOnline: (word: string) => invoke<string>("lookup_word_online", { word }),
  /** v2.0 Batch 3：独立离线词典（offline_dict.db），0 联网 0 API 费秒查音标与中文释义。 */
  lookupOfflineDictionary: (word: string) =>
    invoke<OfflineDictEntry | null>("lookup_offline_dictionary", { word }),
  offlineDictionaryStats: () => invoke<OfflineDictStats>("offline_dictionary_stats"),
  importOfflineDictionaryPath: (path: string) =>
    invoke<OfflineDictImportReport>("import_offline_dictionary_path", { path }),
  importOfflineDictionaryText: (content: string) =>
    invoke<OfflineDictImportReport>("import_offline_dictionary_text", { content }),
  clearOfflineDictionary: () => invoke<OfflineDictStats>("clear_offline_dictionary"),

  listCourses: () => invoke<Course[]>("list_courses"),
  createCourse: (input: CreateCourseInput) => invoke<Course>("create_course", { input }),
  updateCourse: (input: UpdateCourseInput) => invoke<Course>("update_course", { input }),
  deleteCourse: (id: string) => invoke<void>("delete_course", { id }),
  restoreCourse: (id: string) => invoke<Course>("restore_course", { id }),

  listNotes: (courseId?: string | null) =>
    invoke<Note[]>("list_notes", { courseId: courseId ?? null, limit: 300 }),
  getNote: (id: string) => invoke<Note>("get_note", { id }),
  createNote: (input: CreateNoteInput) => invoke<Note>("create_note", { input }),
  updateNote: (input: UpdateNoteInput) => invoke<Note>("update_note", { input }),
  deleteNote: (id: string) => invoke<void>("delete_note", { id }),
  restoreNote: (id: string) => invoke<Note>("restore_note", { id }),
  searchNotes: (input: SearchNotesInput) => invoke<NoteSearchHit[]>("search_notes", { input }),

  /** Ctrl+K 的「其他命中」：闪卡 / 摘录 / 文档标题 / 批注评论。 */
  searchWorkspace: (input: { query: string; courseId?: string | null; limit?: number | null }) =>
    invoke<WorkspaceHit[]>("search_workspace", {
      query: input.query,
      courseId: input.courseId ?? null,
      limit: input.limit ?? null,
    }),

  listFlashcards: (courseId?: string | null, dueOnly?: boolean, limit?: number | null) =>
    invoke<Flashcard[]>("list_flashcards", {
      courseId: courseId ?? null,
      dueOnly: dueOnly ?? false,
      limit: limit ?? null,
    }),
  createFlashcard: (input: CreateFlashcardInput) =>
    invoke<Flashcard>("create_flashcard", { input }),
  /** 单词本整本导入：单事务批量建卡（后端 20,000 条上限）。 */
  createFlashcardsBatch: (inputs: CreateFlashcardInput[]) =>
    invoke<Flashcard[]>("create_flashcards_batch", { inputs }),
  updateFlashcard: (input: UpdateFlashcardInput) =>
    invoke<Flashcard>("update_flashcard", { input }),
  deleteFlashcard: (id: string) => invoke<void>("delete_flashcard", { id }),
  restoreFlashcard: (id: string) => invoke<Flashcard>("restore_flashcard", { id }),
  reviewFlashcard: (input: ReviewFlashcardInput) =>
    invoke<Flashcard>("review_flashcard", { input }),
  undoFlashcardReview: (input: UndoFlashcardReviewInput) =>
    invoke<Flashcard>("undo_flashcard_review", { input }),
  /** Local days (YYYY-MM-DD, newest first) with at least one active review log. */
  listReviewDays: (limitDays?: number | null) =>
    invoke<string[]>("list_review_days", { limitDays: limitDays ?? null }),

  reviewDayStats: (limitDays?: number | null) =>
    invoke<ReviewDayStat[]>("review_day_stats", { limitDays: limitDays ?? null }),

  listDeadlines: (courseId?: string | null, includeDone?: boolean) =>
    invoke<Deadline[]>("list_deadlines", {
      courseId: courseId ?? null,
      includeDone: includeDone ?? false,
    }),
  createDeadline: (input: CreateDeadlineInput) => invoke<Deadline>("create_deadline", { input }),
  updateDeadline: (input: UpdateDeadlineInput) => invoke<Deadline>("update_deadline", { input }),
  deleteDeadline: (id: string) => invoke<void>("delete_deadline", { id }),

  listDocuments: (courseId?: string | null) =>
    invoke<DocumentItem[]>("list_documents", { courseId: courseId ?? null }),
  createDocument: (input: CreateDocumentInput) =>
    invoke<DocumentItem>("create_document", { input }),
  deleteDocument: (id: string) => invoke<void>("delete_document", { id }),
  restoreDocument: (id: string) => invoke<DocumentItem>("restore_document", { id }),

  listExcerpts: (documentId: string) =>
    invoke<ExcerptItem[]>("list_excerpts", { documentId }),
  createExcerpt: (input: CreateExcerptInput) =>
    invoke<ExcerptItem>("create_excerpt", { input }),
  deleteExcerpt: (id: string) => invoke<void>("delete_excerpt", { id }),
  restoreExcerpt: (id: string) => invoke<void>("restore_excerpt", { id }),
  saveReaderClip: (input: SaveReaderClipInput) =>
    invoke<SavedClip>("save_reader_clip", { input }),
  saveHarnessCapture: (input: SaveReaderClipInput) =>
    invoke<SavedHarnessCapture>("save_harness_capture", { input }),
  readClipImage: (fileName: string) =>
    invoke<string>("read_clip_image", { fileName }),
  ocrReaderPage: (pngBase64: string) => {
    const nativeBridge = getNativeOcrBridge();
    if (nativeBridge?.ocrImageBase64) {
      return callNativeOcr((bridge, id) => bridge.ocrImageBase64?.(id, pngBase64));
    }
    return invoke<OcrPageResult>("ocr_reader_page", { pngBase64 });
  },

  importDocumentPath: (input: {
    courseId: string;
    title: string;
    filePath: string;
    fileType: string;
  }) => invoke<DocumentItem>("import_document_path", input),
  pickAndImportDocument: (courseId: string) =>
    invoke<DocumentItem | null>("pick_and_import_document", { courseId }),
  // Posts the file as a raw binary request body (metadata goes in ASCII headers, text values
// percent-encoded) so large files never balloon into a JSON number array.
  importDocumentBytes: (input: {
    courseId: string;
    title: string;
    fileName: string;
    fileType: string;
    bytes: Uint8Array | number[];
  }) => {
    const body = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
    return invoke<DocumentItem>("import_document_bytes_raw", body, {
      headers: {
        "x-course-id": input.courseId,
        "x-title": encodeURIComponent(input.title),
        "x-file-name": encodeURIComponent(input.fileName),
        "x-file-type": input.fileType,
      },
    });
  },
  ocrCapability: async () => {
    if (getNativeOcrBridge()) return true;
    return invoke<boolean>("ocr_capability");
  },
  readDocumentBytes: (documentId: string) =>
    invoke<ArrayBuffer>("read_document_bytes", { documentId }),
  documentFileSize: (documentId: string) => invoke<number>("document_file_size", { documentId }),
  readDocumentRange: (documentId: string, offset: number, length: number) =>
    invoke<ArrayBuffer>("read_document_range", { documentId, offset, length }),
  readDocumentCover: (documentId: string, updatedAt: string) =>
    invoke<string | null>("read_document_cover", { documentId, updatedAt }),
  readDocumentCovers: (documentIds: string[], updatedAts: string[]) =>
    invoke<Array<{ documentId: string; dataUrl: string }>>("read_document_covers", { documentIds, updatedAts }),
  writeDocumentCover: (documentId: string, updatedAt: string, dataUrl: string) =>
    invoke<void>("write_document_cover", { documentId, updatedAt, dataUrl }),

  listAnnotations: (documentId: string, pageNumber?: number | null) =>
    invoke<AnnotationItem[]>("list_annotations", {
      documentId,
      pageNumber: pageNumber ?? null,
    }),
  createAnnotation: (input: CreateAnnotationInput) =>
    invoke<AnnotationItem>("create_annotation", { input }),
  deleteAnnotation: (id: string) => invoke<void>("delete_annotation", { id }),
  clearPageAnnotations: (documentId: string, pageNumber: number) =>
    invoke<void>("clear_page_annotations", { documentId, pageNumber }),
  readNativeInkStrokes: (documentId: string, pageNumber?: number | null) =>
    invoke<string | null>("read_native_ink_strokes", {
      documentId,
      pageNumber: pageNumber ?? null,
    }),
  deleteNativeInkStrokes: (
    documentId: string,
    pageNumber: number | null | undefined,
    indices: number[],
  ) =>
    invoke<number>("delete_native_ink_strokes", {
      documentId,
      pageNumber: pageNumber ?? null,
      indices,
    }),
  readPageOcrCache: (documentId: string, pageNumber: number) =>
    invoke<string | null>("read_page_ocr_cache", { documentId, pageNumber }),
  writePageOcrCache: (documentId: string, pageNumber: number, payloadJson: string) =>
    invoke<void>("write_page_ocr_cache", { documentId, pageNumber, payloadJson }),

  ocrImageLocal: async (imagePath: string) => {
    const nativeBridge = getNativeOcrBridge();
    if (nativeBridge?.ocrImageFile) {
      const res = await callNativeOcr((bridge, id) => bridge.ocrImageFile?.(id, imagePath));
      return res.text;
    }
    return invoke<string>("ocr_image_local", { imagePath });
  },
  ocrClipText: async (imagePath: string) => {
    const nativeBridge = getNativeOcrBridge();
    if (nativeBridge?.ocrImageFile) {
      const res = await callNativeOcr((bridge, id) => bridge.ocrImageFile?.(id, imagePath));
      return normalizeClipOcrText(res.text);
    }
    return invoke<string>("ocr_clip_text", { imagePath });
  },
  setExcerptText: (excerptId: string, text: string) =>
    invoke<boolean>("set_excerpt_text", { excerptId, text }),
  listClipOcrBackfillTargets: () =>
    invoke<ClipOcrBackfillTargets>("list_clip_ocr_backfill_targets"),
  backfillClipOcr: async (): Promise<ClipOcrBackfill> => {
    const nativeBridge = getNativeOcrBridge();
    if (!nativeBridge?.ocrImageFile) {
      return invoke<ClipOcrBackfill>("backfill_clip_ocr");
    }
    const targets = await invoke<ClipOcrBackfillTargets>("list_clip_ocr_backfill_targets");
    const result: ClipOcrBackfill = { excerptsFilled: 0, notesFilled: 0, failed: 0 };
    for (const exc of targets.excerpts) {
      try {
        const res = await callNativeOcr((bridge, id) => bridge.ocrImageFile?.(id, exc.imagePath));
        const text = normalizeClipOcrText(res.text);
        if (text) {
          const filled = await invoke<boolean>("set_excerpt_text", {
            excerptId: exc.id,
            text,
          });
          if (filled) result.excerptsFilled += 1;
        }
      } catch {
        result.failed += 1;
      }
    }
    for (const note of targets.notes) {
      const texts: string[] = [];
      for (const clipPath of note.clipPaths) {
        try {
          const res = await callNativeOcr((bridge, id) => bridge.ocrImageFile?.(id, clipPath));
          const condensed = normalizeClipOcrText(res.text);
          if (condensed && !texts.includes(condensed)) {
            texts.push(condensed);
          }
        } catch {
          result.failed += 1;
        }
      }
      if (texts.length === 0) continue;
      const block = texts.map((t) => `> 图内文字（OCR）：${t}`).join("\n\n");
      const nextContent = `${note.contentMd.trimEnd()}\n\n${block}`;
      try {
        await invoke<Note>("update_note", {
          input: { id: note.id, contentMd: nextContent },
        });
        result.notesFilled += 1;
      } catch {
        result.failed += 1;
      }
    }
    return result;
  },

  seedDemoData: () => invoke<SeedResult>("seed_demo_data"),

  backupDatabase: () => invoke<BackupResult>("backup_database"),
  listBackups: () => invoke<BackupEntry[]>("list_backups"),
  restoreBackup: (fileName: string) => invoke<RestoreResult>("restore_backup", { fileName }),
  verifyBackup: (fileName: string) =>
    invoke<BackupVerifyReport>("verify_backup", { fileName }),
  pruneBackups: (keepN: number, dryRun: boolean) =>
    invoke<PruneReport>("prune_backups", { keepN, dryRun }),
  exportMarkdown: (courseId?: string | null) =>
    invoke<ExportResult>("export_workspace_markdown", { courseId: courseId ?? null }),
  exportExamSprintPack: (courseId?: string | null) =>
    invoke<ExportResult>("export_exam_sprint_pack", { courseId: courseId ?? null }),

  listNoteRevisions: (id: string) =>
    invoke<NoteRevision[]>("list_note_revisions", { id }),
  restoreNoteRevision: (revisionId: string) =>
    invoke<Note>("restore_note_revision", { revisionId }),

  listRecycleBin: () => invoke<RecycleBinView>("list_recycle_bin"),
  restoreRecycleItem: (kind: RecycleKind, id: string) =>
    invoke<void>("restore_recycle_item", { kind, id }),
  purgeRecycleItem: (kind: RecycleKind, id: string) =>
    invoke<void>("purge_recycle_item", { kind, id }),
  emptyRecycleBin: () => invoke<number>("empty_recycle_bin"),
  setRecycleRetentionDays: (days: number) =>
    invoke<number>("set_recycle_retention_days", { days }),

  exportWorkspaceObsidian: (courseId?: string | null) =>
    invoke<ObsidianExportResult>("export_workspace_obsidian", {
      courseId: courseId ?? null,
    }),
  exportFlashcardsAnkiCsv: (courseId?: string | null) =>
    invoke<FlashcardExportResult>("export_flashcards_anki_csv", {
      courseId: courseId ?? null,
    }),
  previewMarkdownImport: (courseId: string, files: ImportTextFile[]) =>
    invoke<ImportPreview>("preview_markdown_import", { courseId, files }),
  importMarkdownFiles: (courseId: string, files: ImportTextFile[]) =>
    invoke<ImportReport>("import_markdown_files", { courseId, files }),
  previewFlashcardImport: (courseId: string, content: string) =>
    invoke<ImportPreview>("preview_flashcard_import", { courseId, content }),
  importFlashcardsText: (courseId: string, content: string) =>
    invoke<ImportReport>("import_flashcards_text", { courseId, content }),

  exportSyncBundle: (since?: string | null) =>
    invoke<SyncBundle>("export_sync_bundle", { since: since ?? null }),
  importSyncBundle: (bundle: SyncBundle) =>
    invoke<SyncMergeReport>("import_sync_bundle", { bundle }),
  listReadingLibrary: () => invoke<ReadingLibraryView>("list_reading_library"),
  saveReadingArticles: (rows: ReadingArticleRow[]) =>
    invoke<number>("save_reading_articles", { rows }),
  deleteReadingArticle: (id: string) => invoke<number>("delete_reading_article", { id }),
  saveReadingTranslations: (rows: ReadingTranslationRow[]) =>
    invoke<number>("save_reading_translations", { rows }),
  listStudyGoals: () => invoke<StudyGoalRow[]>("list_study_goals"),
  saveStudyGoal: (row: StudyGoalRow) => invoke<number>("save_study_goal", { row }),
  listSyncedKv: () => invoke<SyncedKvRow[]>("list_synced_kv"),
  saveSyncedKv: (row: SyncedKvRow) => invoke<number>("save_synced_kv", { row }),
  getWebDavConfig: () => invoke<WebDavConfigView>("get_webdav_config"),
  getWebDavPassword: () => invoke<string | null>("get_webdav_password"),
  saveWebDavConfig: (url: string, username: string, password?: string | null) =>
    invoke<WebDavConfigView>("save_webdav_config", {
      url,
      username,
      password: password ?? null,
    }),
  webdavSyncNow: () => invoke<WebDavSyncReport>("webdav_sync_now"),
  setWebdavSyncAttachments: (enabled: boolean) =>
    invoke<WebDavConfigView>("set_webdav_sync_attachments", { enabled }),
  webdavUploadDocument: (documentId: string) =>
    invoke<AttachmentTransferResult>("webdav_upload_document", { documentId }),
  webdavDownloadDocument: (documentId: string) =>
    invoke<AttachmentTransferResult>("webdav_download_document", { documentId }),
  webdavCloudPresence: () => invoke<CloudAttachmentPresence[]>("webdav_cloud_presence"),
  getLanClientConfig: () =>
    invoke<{ url: string; hasPassword: boolean }>("get_lan_client_config"),
  getLanClientPassword: () => invoke<string | null>("get_lan_client_password"),
  saveLanClientConfig: (url: string, password?: string | null) =>
    invoke<{ url: string; hasPassword: boolean }>("save_lan_client_config", {
      url,
      password: password ?? null,
    }),
  getLanSyncInfo: () => invoke<LanSyncInfo>("get_lan_sync_info"),
  startLanSync: () => invoke<LanSyncInfo>("start_lan_sync"),
  stopLanSync: () => invoke<LanSyncInfo>("stop_lan_sync"),
  resetLanPairingCode: () => invoke<LanSyncInfo>("reset_lan_pairing_code"),
  listSyncConflicts: () => invoke<SyncConflict[]>("list_sync_conflicts"),
  resolveSyncConflict: (conflictId: string, resolution: "local" | "remote" | "both") =>
    invoke<ResolveConflictResult>("resolve_sync_conflict", { conflictId, resolution }),
  dismissSyncConflict: (conflictId: string) =>
    invoke<ResolveConflictResult>("dismiss_sync_conflict", { conflictId }),
  dismissAllSyncConflicts: () => invoke<number>("dismiss_all_sync_conflicts"),
  getSyncStatus: () => invoke<SyncStatusView>("get_sync_status"),
  markSyncFeedUploaded: () => invoke<SyncStatusView>("mark_sync_feed_uploaded"),
  verifySyncIntegrity: () => invoke<IntegrityReport>("verify_sync_integrity"),
  rebuildSearchIndex: () => invoke<number>("rebuild_search_index"),

  listAiProviders: () => invoke<AiProvider[]>("list_ai_providers"),
  saveAiProvider: (input: SaveAiProviderInput) =>
    invoke<AiProvider>("save_ai_provider", { input }),
  deleteAiProvider: (id: string) => invoke<void>("delete_ai_provider", { id }),
  listAiConversations: (courseId?: string | null) =>
    invoke<AiConversation[]>("list_ai_conversations", { courseId: courseId ?? null }),
  createAiConversation: (courseId: string | null, providerId: string | null, title: string) =>
    invoke<AiConversation>("create_ai_conversation", { courseId, providerId, title }),
  listAiMessages: (conversationId: string) =>
    invoke<AiMessage[]>("list_ai_messages", { conversationId }),
  appendAiMessage: (conversationId: string, role: string, contentMd: string) =>
    invoke<AiMessage>("append_ai_message", { conversationId, role, contentMd }),
  buildAiRagContext: (query: string, courseId?: string | null, limit?: number) =>
    invoke<AiRagContext>("build_ai_rag_context", {
      query,
      courseId: courseId ?? null,
      limit,
    }),
  aiChatCompletion: (
    providerId: string,
    messages: Array<{ role: string; content: string }>,
    temperature?: number,
  ) =>
    invoke<string>("ai_chat_completion", {
      providerId,
      messages,
      temperature,
    }),
  aiChatCompletionStream: (
    streamId: string,
    providerId: string,
    messages: Array<{ role: string; content: string }>,
    temperature?: number,
  ) =>
    invoke<string>("ai_chat_completion_stream", {
      streamId,
      providerId,
      messages,
      temperature,
    }),
  aiOcrImage: (imagePath: string, providerId?: string | null) =>
    invoke<string>("ai_ocr_image", {
      imagePath,
      providerId: providerId ?? null,
    }),
  listAiProviderModels: async (
    baseUrl: string,
    apiKey?: string,
    providerId?: string,
  ): Promise<string[]> => {
    const sampleModels = ["deepseek-chat", "deepseek-reasoner", "qwen2.5:7b"];
    // Mock browser / QA mode has no Rust HTTP bridge; return sample models.
    if (!isTauriRuntime() || (typeof window !== "undefined" && "__qaState" in window)) {
      return sampleModels;
    }
    const models = await invoke<string[] | null>("list_ai_provider_models", {
      baseUrl,
      apiKey: apiKey ?? null,
      providerId: providerId ?? null,
    });
    return Array.isArray(models) ? models : sampleModels;
  },

  // --- Harness bridge (local MCP study queue) -------------------------------
  createHarnessTask: (input: CreateHarnessTaskInput) =>
    invoke<HarnessTask>("create_harness_task", { input }),
  listHarnessTasks: (limit?: number | null) =>
    invoke<HarnessTaskSummary[]>("list_harness_tasks", { limit: limit ?? null }),
  getHarnessTask: (id: string) => invoke<HarnessTask>("get_harness_task", { id }),
  completeHarnessTask: (id: string, summary?: string | null) =>
    invoke<HarnessTask>("complete_harness_task", { id, summary: summary ?? null }),
  failHarnessTask: (id: string, reason: string) =>
    invoke<HarnessTask>("fail_harness_task", { id, reason }),
  cancelHarnessTask: (id: string) => invoke<HarnessTask>("cancel_harness_task", { id }),
  /** v2.5.0：把失败/已取消的任务重新放回队列（最多重试 3 次）。 */
  retryHarnessTask: (id: string) => invoke<HarnessTask>("retry_harness_task", { id }),
  /** v2.5.0 拍题：OCR 在提交之后才完成时，回填待整理任务的题面文字（仅 pending 状态生效）。 */
  updateHarnessTaskQuestion: (id: string, questionMd: string) =>
    invoke<HarnessTask>("update_harness_task_question", { id, questionMd }),
  deleteHarnessTask: (id: string) => invoke<void>("delete_harness_task", { id }),
  harnessMcpInfo: () => invoke<HarnessMcpInfo>("harness_mcp_info"),
  /** v2.5.0 P1：只读探测主流 Harness 配置文件是否已安装 / 已接入。 */
  detectHarnessTargets: () => invoke<HarnessTargetInfo[]>("detect_harness_targets"),
  /** v2.5.0 P1：向指定目标无损写入 noteforge MCP 节点（原文件先备份 .bak）。 */
  injectHarnessMcpConfig: (id: string) =>
    invoke<HarnessInjectResult>("inject_harness_mcp_config", { id }),
  getHarnessMcpHttpStatus: () => invoke<McpHttpStatus>("get_harness_mcp_http_status"),
  startHarnessMcpHttpServer: (port?: number | null, allowLan?: boolean | null, resetToken?: boolean | null) =>
    invoke<McpHttpStatus>("start_harness_mcp_http_server", {
      port: port ?? null,
      allowLan: allowLan ?? null,
      resetToken: resetToken ?? null,
    }),
  stopHarnessMcpHttpServer: () => invoke<McpHttpStatus>("stop_harness_mcp_http_server"),
  /** v2.5.0：HTTP 接入审计日志（最近 N 条，内存环形缓冲）。 */
  getHarnessMcpAuditLog: (limit?: number | null) =>
    invoke<McpAuditEntry[]>("get_harness_mcp_audit_log", { limit: limit ?? null }),
  /** v2.5.0：后台整理提示词模板（错题解析 / 复盘 / 变式题）外置可定制。 */
  getPromptTemplates: () => invoke<PromptTemplatesPayload>("get_prompt_templates"),
  savePromptTemplates: (input: PromptTemplates) =>
    invoke<PromptTemplatesPayload>("save_prompt_templates", { input }),
  resetPromptTemplates: () => invoke<PromptTemplatesPayload>("reset_prompt_templates"),
  /** v2.5.0：队列自动触发器（Watcher）状态与配置。 */
  getHarnessWatcherStatus: () => invoke<HarnessWatcherStatus>("get_harness_watcher_status"),
  saveHarnessWatcherConfig: (input: HarnessWatcherConfig) =>
    invoke<HarnessWatcherStatus>("save_harness_watcher_config", { input }),
  startHarnessWatcher: () => invoke<HarnessWatcherStatus>("start_harness_watcher"),
  stopHarnessWatcher: () => invoke<HarnessWatcherStatus>("stop_harness_watcher"),
  triggerHarnessWatcherNow: () => invoke<HarnessWatcherStatus>("trigger_harness_watcher_now"),
  runHarnessMcpSelfTest: () => invoke<McpSelfTestReport>("run_harness_mcp_self_test"),
};

// ---------------------------------------------------------------------------
// Harness bridge: pending study tasks handled by an external MCP harness
// ---------------------------------------------------------------------------

/** v2.5.0：队列自动触发器（Watcher）配置（仅本机，不参与同步）。 */
export interface HarnessWatcherConfig {
  enabled: boolean;
  command: string;
  cooldownSeconds: number;
}

export interface HarnessWatcherStatus extends HarnessWatcherConfig {
  running: boolean;
  workerRunning: boolean;
  pendingCount: number;
  triggerCount: number;
  lastTriggeredAt: string | null;
  lastExitCode: number | null;
  lastError: string | null;
}

export type HarnessTaskStatus = "pending" | "running" | "done" | "failed" | "canceled";

export interface HarnessFlashcardItem {
  id: string;
  frontMd: string;
  backMd: string;
}

export interface HarnessTaskResult {
  noteId?: string | null;
  noteTitle?: string | null;
  cardsCreated?: number;
  cardIds?: string[];
  summary?: string;
}

export interface HarnessTaskSummary {
  id: string;
  courseId: string | null;
  title: string;
  questionMd: string;
  sourceDocId: string | null;
  sourcePage: number | null;
  capturePath: string | null;
  status: HarnessTaskStatus;
  flashcardCount: number;
  error: string | null;
  noteId: string | null;
  result: HarnessTaskResult | null;
  claimedBy?: string | null;
  targetWorker?: string | null;
  /** v2.5.0：手动重试次数（上限 3）与结构化失败类别。 */
  retryCount?: number;
  failureCategory?: string | null;
  leaseExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface HarnessTask {
  id: string;
  courseId: string | null;
  courseName: string | null;
  title: string;
  questionMd: string;
  sourceDocId: string | null;
  sourceDocTitle: string | null;
  sourcePage: number | null;
  capturePath: string | null;
  status: HarnessTaskStatus;
  flashcards: HarnessFlashcardItem[];
  error: string | null;
  noteId: string | null;
  result: HarnessTaskResult | null;
  claimedBy?: string | null;
  leaseExpiresAt?: string | null;
  targetWorker?: string | null;
  retryCount?: number;
  failureCategory?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface CreateHarnessTaskInput {
  courseId?: string | null;
  title?: string;
  questionMd?: string;
  sourceDocId?: string | null;
  sourcePage?: number | null;
  capturePath?: string | null;
  flashcardIds?: string[];
  targetWorker?: string | null;
}

export interface HarnessMcpInfo {
  mcpExe: string;
  mcpExeExists: boolean;
  dataDir: string;
  dbPath: string;
  tools: string[];
  workbuddyConfig: string;
  dshConfig: string;
  promptExample: string;
}

/** v2.5.0 P1：一个桌面端 Harness 目标的检测状态。 */
export interface HarnessTargetInfo {
  id: string;
  name: string;
  configPath: string;
  /** "json" | "toml" | "yaml" */
  format: string;
  detected: boolean;
  configured: boolean;
  canInject: boolean;
}

/** v2.5.0 P1：一键注入结果（含 .bak 备份路径）。 */
export interface HarnessInjectResult {
  id: string;
  name: string;
  configPath: string;
  backupPath: string | null;
  changed: boolean;
  configured: boolean;
  message: string;
}

export interface McpHttpStatus {
  supported: boolean;
  running: boolean;
  bind: string;
  port: number;
  allowLan: boolean;
  url: string;
  token: string;
  /** v2.5.0：只读 Token（只允许只读工具）与每 IP 每分钟请求上限。 */
  readonlyToken?: string;
  rateLimitPerMin?: number;
  portSetting: number;
}

export interface McpAuditEntry {
  at: string;
  remote: string;
  role: string;
  method: string;
  tool: string;
  /** ok / denied / unauthorized / rate_limited */
  status: string;
}

export interface PromptTemplates {
  mistakeAnalysis: string;
  review: string;
  variation: string;
}

export interface PromptTemplatesPayload {
  defaults: PromptTemplates;
  current: PromptTemplates;
  isCustom: boolean;
}

export interface McpSelfTestReport {
  ok: boolean;
  mcpExe: string;
  mcpExeExists: boolean;
  stdioOk: boolean;
  latencyMs: number;
  serverName: string;
  protocolVersion: string;
  toolCount: number;
  toolNames: string[];
  bookshelfCount: number | null;
  httpChecked: boolean;
  httpOk: boolean | null;
  httpDetail: string | null;
  error: string | null;
}

// ---------------------------------------------------------------------------
// v0.4.6 SG-06: lightweight deadline checklist
// ---------------------------------------------------------------------------

export interface Deadline {
  id: string;
  courseId: string | null;
  title: string;
  /** Local calendar date YYYY-MM-DD. */
  dueDate: string;
  done: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDeadlineInput {
  title: string;
  dueDate: string;
  courseId?: string | null;
}

export interface UpdateDeadlineInput {
  id: string;
  title?: string;
  dueDate?: string;
  done?: boolean;
}

/** Per-day review totals returned by the review_day_stats command. */
export interface ReviewDayStat {
  day: string;
  reviews: number;
  good: number;
}
/** One non-note hit from the workspace-wide search (flashcard / excerpt / document / annotation). */
export interface WorkspaceHit {
  kind: string;
  id: string;
  title: string;
  snippet: string;
  courseId: string;
  courseName: string;
  documentId: string | null;
  pageNumber: number | null;
  updatedAt: string;
}
