// NoteForge QA smoke test (NF-017)
// -----------------------------------------------------------------------------
// Drives the production build (`dist/`) in a headless Edge/Chrome via raw CDP with a
// mocked Tauri IPC backend, then asserts the UI behaviours that kept regressing in
// UX reviews. No Playwright dependency: uses Node 22's built-in WebSocket + fetch.
//
// Usage: `npm run qa` (builds first) or `node qa/smoke.mjs` (uses existing dist/).

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist");
const VIEWPORT = { width: 768, height: 1024 };

const BROWSER_CANDIDATES = [
  process.env.QA_BROWSER,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/microsoft-edge",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
].filter(Boolean);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findBrowser() {
  for (const candidate of BROWSER_CANDIDATES) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  throw new Error("No Chromium-based browser found. Set QA_BROWSER to Edge/Chrome path.");
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
        let filePath = path.join(DIST, urlPath === "/" ? "index.html" : urlPath);
        if (!filePath.startsWith(DIST)) {
          res.writeHead(403);
          res.end();
          return;
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(DIST, "index.html");
        }
        res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
        fs.createReadStream(filePath).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttp(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // not ready yet
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    ws.addEventListener("open", () => {
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            const id = ++nextId;
            pending.set(id, { res, rej });
            ws.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          ws.close();
        },
      });
    });
    ws.addEventListener("error", (err) => reject(err));
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(`${msg.error.message} (${msg.error.code})`));
        else res(msg.result);
      }
    });
  });
}

// The mocked backend: enough data and command coverage for the notes, documents,
// tools modal and delete-toast flows exercised below.
const MOCK_BACKEND = `
(() => {
  const now = "2026-12-21T10:00:00.000Z";
  const localDate = (offsetDays) => { const d = new Date(); d.setDate(d.getDate() + offsetDays); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  const longBody = [
    "## 泰勒公式",
    "函数在某一点附近可以用多项式逼近，这就是泰勒展开的核心思想。",
    "一阶导数的几何意义是切线斜率，二阶导数刻画凹凸性，三阶及以上反映更精细的局部形状。",
    "带拉格朗日余项的泰勒公式：f(x)=f(a)+f'(a)(x-a)+f''(a)/2!(x-a)^2+…+R_n(x)。",
    "常见麦克劳林展开要背熟：e^x、sin x、cos x、ln(1+x)、(1+x)^α。",
    "做题时先判断展开点与阶数，再选择直接展开还是间接代入，最后检查余项符号。",
    "易错点：把等价无穷小替换用在加减法中，或者在非零展开点套用 0 点展开。",
    "复习建议：把常用展开式抄成一张表，每天默写一遍，并配两道求极限题巩固。",
    "![插图](noteforge-clip://clip-qa.png)",
  ].join("\\n\\n");
  // Minimal valid 3-page PDF used only when a test sets __qaState.tinyPdf = true
  // (exercises real pdf.js canvas + text-layer rendering in the reader).
  const buildQaPdf = () => {
    const contents = [
      "BT /F1 24 Tf 72 700 Td (Page one text) Tj ET",
      "BT /F1 24 Tf 72 700 Td (Page two text) Tj ET",
      "BT /F1 24 Tf 72 700 Td (Page three text) Tj ET",
    ];
    const streamObj = (s) => "<< /Length " + s.length + " >>\\nstream\\n" + s + "\\nendstream";
    const objs = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents 4 0 R >>",
      streamObj(contents[0]),
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents 6 0 R >>",
      streamObj(contents[1]),
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents 8 0 R >>",
      streamObj(contents[2]),
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    let out = "%PDF-1.4\\n";
    const offsets = [0];
    for (let i = 0; i < objs.length; i++) {
      offsets.push(out.length);
      out += (i + 1) + " 0 obj\\n" + objs[i] + "\\nendobj\\n";
    }
    const xrefPos = out.length;
    out += "xref\\n0 " + (objs.length + 1) + "\\n0000000000 65535 f \\n";
    for (let i = 1; i <= objs.length; i++) out += String(offsets[i]).padStart(10, "0") + " 00000 n \\n";
    out += "trailer\\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\\nstartxref\\n" + xrefPos + "\\n%%EOF";
    return new TextEncoder().encode(out);
  };
  const state = {
    lanRunning: false,
    webdavUrl: "",
    webdavUser: "",
    syncAttachments: true,
    aiProviders: [],
    backups: [
      { fileName: "noteforge-backup-2026-12-26T10-00-00-000Z", path: "/mock/backups/noteforge-backup-2026-12-26T10-00-00-000Z", kind: "bundle", bytes: 2900000000, createdAt: "2026-12-26T10:00:00.000Z", schemaVersion: 6, attachmentCount: 25, clipCount: 2, inkCount: 4 },
      { fileName: "noteforge-backup-2026-12-25T10-00-00-000Z", path: "/mock/backups/noteforge-backup-2026-12-25T10-00-00-000Z", kind: "bundle", bytes: 2800000000, createdAt: "2026-12-25T10:00:00.000Z", schemaVersion: 6, attachmentCount: 25, clipCount: 1, inkCount: 4 },
      { fileName: "noteforge-backup-2026-12-24T10-00-00-000Z", path: "/mock/backups/noteforge-backup-2026-12-24T10-00-00-000Z", kind: "bundle", bytes: 2800000000, createdAt: "2026-12-24T10:00:00.000Z", schemaVersion: 6, attachmentCount: 24, clipCount: 0, inkCount: 0 },
      { fileName: "noteforge-backup-2026-12-20T10-00-00-000Z.db", path: "/mock/backups/noteforge-backup-2026-12-20T10-00-00-000Z.db", kind: "legacy", bytes: 640000, createdAt: "2026-12-20T10:00:00.000Z", schemaVersion: 5, attachmentCount: 0, clipCount: 0, inkCount: 0 },
      { fileName: "noteforge-backup-premigrate-v5-to-v6-2026-12-19T00-00-00-000Z.db", path: "/mock/backups/noteforge-backup-premigrate-v5-to-v6-2026-12-19T00-00-00-000Z.db", kind: "premigrate", bytes: 749568, createdAt: "2026-12-19T00:00:00.000Z", schemaVersion: 5, attachmentCount: 0, clipCount: 0, inkCount: 0 },
    ],
    courses: [
      { id: "c1", name: "高等数学", semester: "2026 秋", color: "#3d5d82", status: "active", examDate: null, sortOrder: 0, noteCount: 2, createdAt: now, updatedAt: now, deletedAt: null },
      { id: "c2", name: "数据结构与算法", semester: "2026 秋", color: "#4a7c59", status: "active", examDate: null, sortOrder: 1, noteCount: 0, createdAt: now, updatedAt: now, deletedAt: null },
    ],
    // Today-bar fixture: dates are relative to the real clock so "today" matches
    // the browser's local day. Due now: f1 f2 f3 f5 f6 (5). Reviewed today: f4.
    // Review days: today, -1, -2, -4 → streak 3. Weakest: 高等数学 (high difficulty).
    reviewDays: [0, 1, 2, 4].map((n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }),
    // Heatmap fixture: 3+5+2+4 = 14 reviews, 2+4+1+3 = 10 rated good → 71%.
    reviewDayStats: [0, 1, 2, 4].map((n, i) => { const d = new Date(); d.setDate(d.getDate() - n); return { day: d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"), reviews: [3, 5, 2, 4][i], good: [2, 4, 1, 3][i] }; }),
    flashcards: (() => {
      const DAY = 86400000;
      const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
      const card = (id, courseId, frontMd, due, difficulty, reps, lapses, lastReview, stability) => ({
        id, courseId, noteId: null, excerptId: null, frontMd, backMd: "答案：" + frontMd,
        sourceType: "manual", tags: [], state: reps > 0 ? 2 : 0, due, stability, difficulty, reps, lapses,
        lastReview, createdAt: iso(-20 * DAY), updatedAt: iso(-DAY),
      });
      return [
        card("f1", "c1", "泰勒公式展开到三阶", iso(-2 * DAY), 7.5, 4, 2, iso(-3 * DAY), 3.2),
        card("f2", "c1", "导数的定义", iso(-1 * DAY), 6.5, 2, 1, iso(-2 * DAY), 2.1),
        card("f3", "c1", "拉格朗日中值定理", iso(-1000), 5.5, 1, 0, iso(-1 * DAY), 1.4),
        card("f4", "c1", "麦克劳林展开", iso(2 * DAY), 4.0, 3, 0, iso(-60 * 1000), 4.8),
        card("f5", "c2", "二叉树中序遍历", iso(-1 * DAY), 3.0, 2, 0, iso(-2 * DAY), 2.6),
        card("f6", "c2", "堆排序的稳定性", iso(-1 * DAY), 3.5, 1, 0, iso(-1 * DAY), 1.8),
      ];
    })(),
    notes: [
      { id: "n1", courseId: "c1", documentId: null, parentId: null, title: "长笔记：泰勒公式", contentMd: longBody, contentJson: null, noteType: "note", tags: ["高数"], createdAt: now, updatedAt: now, deletedAt: null },
      { id: "n2", courseId: "c1", documentId: null, parentId: null, title: "短笔记：导数定义", contentMd: "导数表示函数在某点的瞬时变化率。", contentJson: null, noteType: "note", tags: ["高数"], createdAt: now, updatedAt: now, deletedAt: null },
    ],
    documents: [{ id: "d1", courseId: "c1", title: "线代讲义", filePath: "/tmp/noteforge/library/linear.pdf", localAvailable: true, fileType: "pdf", pageCount: 12, createdAt: now, updatedAt: now, deletedAt: null }],
    /** Optional plain-text document contents keyed by document id (for TXT / Markdown reader checks). */
    textDocs: {},
    excerpts: [
      { id: "e1", documentId: "d1", pageNumber: 9, excerptType: "text", contentText: "由复合映射的定义可知，线性变换是特殊的线性映射。后面还有更多说明。", imagePath: null, createdAt: now, updatedAt: now },
    ],
    deadlines: [
      { id: "dl1", courseId: "c1", title: "第三章习题", dueDate: localDate(2), done: false, createdAt: now, updatedAt: now },
      { id: "dl2", courseId: "c2", title: "课程设计", dueDate: localDate(-1), done: false, createdAt: now, updatedAt: now },
    ],
    revisions: [
      { id: "r1", noteId: "n1", title: "长笔记：泰勒公式", contentMd: "## 泰勒公式\\n旧版正文：只写到一阶展开。", noteType: "note", tags: ["高数"], source: "update", createdAt: "2026-12-20T10:00:00.000Z" },
    ],
    harnessTasks: [
      { id: "ht-done", courseId: "c1", title: "线代讲义 · 第 9 页", questionMd: "求矩阵的秩", sourceDocId: "d1", sourcePage: 9, capturePath: "C:/mock/clips/clip-1.png", status: "done", flashcardCount: 0, error: null, noteId: "n-h1", result: { noteId: "n-h1", noteTitle: "矩阵的秩：解答", cardsCreated: 2, cardIds: ["f-h1", "f-h2"], summary: "已整理" }, createdAt: "2026-12-27T09:00:00.000Z", updatedAt: "2026-12-27T09:01:00.000Z", completedAt: "2026-12-27T09:01:00.000Z" },
      { id: "ht-pending", courseId: "c2", title: "整理 2 张闪卡", questionMd: "补全背面推导", sourceDocId: null, sourcePage: null, capturePath: null, status: "pending", flashcardCount: 2, error: null, noteId: null, result: null, createdAt: "2026-12-27T09:05:00.000Z", updatedAt: "2026-12-27T09:05:00.000Z", completedAt: null },
    ],
    recycled: [
      { kind: "note", id: "n-old", title: "回收站里的旧笔记", subtitle: "高等数学", deletedAt: now },
    ],
    conflicts: [
      {
        id: "conf-1", entityType: "note", entityId: "n1", entityLabel: "待决冲突笔记",
        fields: ["contentMd"],
        localSnapshot: { title: "待决冲突笔记", contentMd: "本机版本内容" },
        remoteSnapshot: { title: "待决冲突笔记", contentMd: "远端版本内容" },
        localHlc: "00000000000000000001-0000000001-device-a",
        remoteHlc: "00000000000000000002-0000000002-device-b",
        localDevice: "device-a-123456", remoteDevice: "device-b-654321",
        status: "open", createdAt: now, resolvedAt: null,
      },
    ],
  };
  window.__qaState = state;
  const info = {
    appVersion: "0.3.0", platform: "windows", arch: "x86_64", dbPath: "/tmp/noteforge.db",
    sqliteVersion: "3.53.1", journalMode: "wal", walEnabled: true, foreignKeys: true,
    schemaVersion: 5, migrationCount: 5, tableCount: 21, fts5Enabled: true,
    courseCount: 1, noteCount: 2, dbSizeBytes: 131072,
  };
  window.__qaCalls = [];
  window.__qaErrors = [];
  window.addEventListener("error", (e) => window.__qaErrors.push(String(e.message || e.error)));
  window.addEventListener("unhandledrejection", (e) => window.__qaErrors.push("unhandledrejection: " + String(e.reason)));
  const invoke = async (cmd, args) => {
    window.__qaCalls.push(cmd);
    switch (cmd) {
      case "get_system_info": return info;
      case "check_app_update": return {
        currentVersion: info.appVersion, latestVersion: "1.1.5", updateAvailable: true,
        releaseName: "v1.1.5 — 应用内更新",
        releaseNotes: "## v1.1.5\\n- 设置 → 诊断 新增「检查更新」\\n- 支持 Windows .msi / Android .apk",
        releaseUrl: "https://github.com/whitegivecraig/NoteForge/releases/tag/v1.1.5",
        assetName: "NoteForge_1.1.5_x64_en-US.msi",
        assetUrl: "https://github.com/whitegivecraig/NoteForge/releases/download/v1.1.5/NoteForge_1.1.5_x64_en-US.msi",
        assetSize: 11000000, publishedAt: "2026-12-28T08:00:00Z", platform: "windows",
      };
      case "open_external_url": {
        state.openedUrls = (state.openedUrls || []).concat([String(args?.url || "")]);
        return null;
      }
      case "open_study_web_window": {
        state.openedStudyWeb = (state.openedStudyWeb || []).concat([{ url: String(args?.url || ""), title: String(args?.title || "") }]);
        return null;
      }
      case "fetch_timetable_url": {
        const url = String(args?.url || "");
        state.fetchedUrls = (state.fetchedUrls || []).concat([url]);
        return '<!doctype html><html><head><title>Deliberate Practice Guide</title></head><body><nav>Nav</nav><article><h1>Deliberate Practice Guide</h1><p>Learning a language requires deliberate practice and curiosity. See <a href="https://example.com/more">more</a>.</p><ul><li>Focus on weakness</li><li>Get feedback</li></ul><script>alert(1)</script></article><footer>Footer</footer></body></html>';
      }
      case "ocr_clip_text": return "网课截图 OCR 文本";
      case "list_courses": return state.courses;
      case "list_notes": return state.notes.filter((n) => !n.deletedAt);
      case "list_flashcards": {
        const list = state.flashcards.filter((c) => !args?.courseId || c.courseId === args.courseId);
        return args?.dueOnly ? list.filter((c) => !c.due || new Date(c.due).getTime() <= Date.now()) : list;
      }
      case "list_review_days": return state.reviewDays;
      case "review_day_stats": return state.reviewDayStats;
      case "review_flashcard": {
        const c = state.flashcards.find((x) => x.id === args?.input?.id);
        if (c) { c.reps += 1; c.state = 2; c.lastReview = new Date().toISOString(); c.due = new Date(Date.now() + 86400000).toISOString(); }
        return c || null;
      }
      case "list_documents": return state.documents.filter((d) => !d.deletedAt).map((d) => ({ ...d, localAvailable: d.localAvailable !== false }));
      case "search_notes": return [];
      case "search_workspace": {
        const q = String(args?.query || "");
        return q.includes("泰勒")
          ? [{ kind: "flashcard", id: "f1", title: "泰勒公式的展开点？", snippet: "在 x0 处展开", courseId: "c1", courseName: "高等数学", documentId: null, pageNumber: null, updatedAt: now }]
          : [];
      }
      case "delete_note": { const n = state.notes.find((x) => x.id === args?.id); if (n) n.deletedAt = now; return null; }
      case "restore_note": { const n = state.notes.find((x) => x.id === args?.id); if (n) n.deletedAt = null; return n; }
      case "get_webdav_config": return { url: state.webdavUrl || "", username: state.webdavUser || "", hasPassword: false, syncAttachments: state.syncAttachments !== false };
      case "save_webdav_config": {
        state.webdavUrl = args?.url || "";
        state.webdavUser = args?.username || "";
        return { url: state.webdavUrl, username: state.webdavUser, hasPassword: Boolean(args?.password), syncAttachments: state.syncAttachments !== false };
      }
      case "set_webdav_sync_attachments": {
        state.syncAttachments = Boolean(args?.enabled);
        return { url: state.webdavUrl || "", username: state.webdavUser || "", hasPassword: false, syncAttachments: state.syncAttachments };
      }
      case "webdav_upload_document": {
        const d = state.documents.find((x) => x.id === args?.documentId);
        if (!d) throw new Error("文档不存在");
        return { documentId: d.id, fileName: "book.pdf", bytes: 1024, message: "已上传「" + d.title + "」到云端（1.0 KB）" };
      }
      case "webdav_download_document": {
        const d = state.documents.find((x) => x.id === args?.documentId);
        if (!d) throw new Error("文档不存在");
        d.localAvailable = true;
        return { documentId: d.id, fileName: "book.pdf", bytes: 1024, message: "已从云端下载「" + d.title + "」（1.0 KB）" };
      }
      case "webdav_sync_now": return {
        merge: { coursesInserted: 0, coursesUpdated: 0, notesInserted: 0, notesUpdated: 0, flashcardsInserted: 0, flashcardsUpdated: 0, reviewLogsInserted: 0, skippedOlder: 0, changedRows: 0 },
        uploadedFiles: 0, downloadedFiles: 0, syncedAt: now, conflictsDetected: 0, peersSynced: 0, warnings: [], autoMergedFields: 0,
        syncAttachments: state.syncAttachments !== false, skippedUploads: state.syncAttachments === false ? 1 : 0, skippedDownloads: 0,
      };
      case "get_lan_sync_info": return { running: state.lanRunning, port: 8765, urls: state.lanRunning ? ["http://192.168.1.20:8765"] : [], error: null, requirePairing: state.lanRunning, pairingCode: state.lanRunning ? "482913" : null };
      case "start_lan_sync": state.lanRunning = true; return { running: true, port: 8765, urls: ["http://192.168.1.20:8765"], error: null, requirePairing: true, pairingCode: "482913" };
      case "stop_lan_sync": state.lanRunning = false; return { running: false, port: 8765, urls: [], error: null, requirePairing: false, pairingCode: null };
      case "list_backups": return state.backups.slice();
      case "verify_backup": {
        const b = state.backups.find((x) => x.fileName === args?.fileName);
        if (!b) throw new Error("备份文件不存在");
        if (String(b.fileName).includes("broken")) {
          return { ok: false, fileName: b.fileName, kind: b.kind, checkedFiles: b.attachmentCount + 1, checkedBytes: b.bytes, schemaVersion: b.schemaVersion, problems: ["附件校验值不匹配：clips/clip-1.png"] };
        }
        return { ok: true, fileName: b.fileName, kind: b.kind, checkedFiles: b.attachmentCount + 1, checkedBytes: b.bytes, schemaVersion: b.schemaVersion, problems: [] };
      }
      case "prune_backups": {
        const keepN = Math.max(1, Number(args?.keepN) || 3);
        const dryRun = Boolean(args?.dryRun);
        const ordered = state.backups.filter((b) => b.kind !== "premigrate").slice().sort((a, b) => b.fileName.localeCompare(a.fileName));
        const keep = ordered.slice(0, keepN);
        const removed = ordered.slice(keepN);
        const freedOf = (b) => (b.kind === "bundle" ? 700000 : b.bytes);
        const report = {
          dryRun, keepN, kept: keep.length,
          skippedPremigrate: state.backups.filter((b) => b.kind === "premigrate").length,
          removed: removed.map((b) => ({ fileName: b.fileName, kind: b.kind, bytes: b.bytes, freedBytes: freedOf(b) })),
          freedBytes: removed.reduce((sum, b) => sum + freedOf(b), 0),
          problems: [],
        };
        if (!dryRun) {
          const gone = new Set(removed.map((b) => b.fileName));
          state.backups = state.backups.filter((b) => !gone.has(b.fileName));
        }
        return report;
      }
      case "list_ai_providers": return state.aiProviders;
      case "lookup_word_online": {
        const w = String(args?.word || "word");
        return JSON.stringify([{ word: w, phonetic: "/ˈkjuːriəsəti/", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "a strong desire to know or learn something", example: "Curiosity drives memory." }] }] }]);
      }
      case "ai_chat_completion": {
        const msgs = Array.isArray(args?.messages) ? args.messages : [];
        const all = msgs.map((m) => String(m.content || "")).join("\\n");
        if (all.includes("英译中")) {
          const user = msgs.find((m) => m.role === "user");
          return "【QA译文】" + String(user?.content || "").slice(0, 18) + "…";
        }
        return JSON.stringify({ phonetic: "/ˈkjuːriəsəti/", partOfSpeech: "n.", meaning: "语境释义：好奇心", exampleTranslation: "好奇心是持久记忆的引擎。" });
      }
      case "list_ai_conversations": return [];
      case "list_ai_messages": return [];
      case "save_ai_provider": {
        const input = args?.input || {};
        const saved = {
          id: input.id || "p1", name: input.name || "", providerType: input.providerType || "ollama",
          baseUrl: input.baseUrl || "", model: input.model || "", hasApiKey: Boolean(input.apiKey),
          apiKeyMasked: input.apiKey ? "••••" : "", isDefault: input.isDefault !== false,
          createdAt: now, updatedAt: now,
        };
        state.aiProviders = [...state.aiProviders.filter((p) => p.id !== saved.id), saved];
        return saved;
      }
      case "delete_ai_provider": { state.aiProviders = state.aiProviders.filter((p) => p.id !== args?.id); return null; }
      case "list_note_revisions": return state.revisions;
      case "restore_note_revision": return state.notes.find((n) => !n.deletedAt) || state.notes[0];
      case "list_recycle_bin": return { retentionDays: 30, items: state.recycled };
      case "restore_recycle_item": { state.recycled = state.recycled.filter((i) => !(i.id === args?.id && i.kind === args?.kind)); return null; }
      case "purge_recycle_item": { state.recycled = state.recycled.filter((i) => !(i.id === args?.id && i.kind === args?.kind)); return null; }
      case "empty_recycle_bin": { const n = state.recycled.length; state.recycled = []; return n; }
      case "set_recycle_retention_days": return args?.days ?? 30;
      case "export_workspace_obsidian": return { files: [], courseCount: 1, noteCount: 2 };
      case "export_flashcards_anki_csv": return { content: "#separator:Comma\\n", cardCount: 0 };
      case "get_sync_status": return {
        deviceId: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4", pendingChanges: 3, latestSeq: 12,
        lastFeedSeq: 9, lastSyncAt: "2026-12-21T09:00:00.000Z", openConflicts: state.conflicts.length,
        peers: [{ peerDeviceId: "peer-device-abcdef12", lastSeq: 5, lastHlc: "00000000000000000001-0000000001-peer", lastSyncedAt: "2026-12-21T09:00:00.000Z" }],
      };
      case "list_sync_conflicts": return state.conflicts;
      case "resolve_sync_conflict": {
        state.conflicts = state.conflicts.filter((c) => c.id !== args?.conflictId);
        return { conflictId: args?.conflictId, status: args?.resolution ?? "local", copyNoteId: null, message: "已采用本机版本：待决冲突笔记" };
      }
      case "verify_sync_integrity": return {
        integrityOk: true, ftsOk: true, attachmentsChecked: 1, attachmentsMissing: 0, attachmentsCorrupted: 0,
        changesTotal: 12, conflictsOpen: state.conflicts.length, detail: "数据库、全文索引与附件校验均通过",
      };
      case "rebuild_search_index": return 2;
      case "read_clip_image": return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==";
      case "read_document_bytes": {
        const textDoc = state.textDocs && args?.documentId ? state.textDocs[args.documentId] : null;
        if (typeof textDoc === "string") return new TextEncoder().encode(textDoc);
        return state.tinyPdf === true ? buildQaPdf() : new Uint8Array(0);
      }
      case "list_deadlines": {
        let list = state.deadlines.filter((d) => !args?.courseId || d.courseId === args.courseId);
        if (!args?.includeDone) list = list.filter((d) => !d.done);
        return list.slice().sort((a, b) => (a.done === b.done ? a.dueDate.localeCompare(b.dueDate) : (a.done ? 1 : -1)));
      }
      case "create_deadline": {
        const input = args?.input || {};
        const item = { id: "dl-" + (state.deadlines.length + 1), courseId: input.courseId || null, title: input.title || "", dueDate: input.dueDate || "", done: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        state.deadlines.push(item);
        return item;
      }
      case "update_deadline": {
        const input = args?.input || {};
        const item = state.deadlines.find((d) => d.id === input.id);
        if (!item) return null;
        if (typeof input.title === "string") item.title = input.title;
        if (typeof input.dueDate === "string") item.dueDate = input.dueDate;
        if (typeof input.done === "boolean") item.done = input.done;
        item.updatedAt = new Date().toISOString();
        return item;
      }
      case "delete_deadline": { state.deadlines = state.deadlines.filter((d) => d.id !== args?.id); return null; }
      case "create_note": {
        const input = args?.input || {};
        const note = { id: "n-" + (state.notes.length + 1), courseId: input.courseId || "c1", documentId: input.documentId || null, parentId: input.parentId || null, title: input.title || "未命名笔记", contentMd: input.contentMd || "", contentJson: null, noteType: input.noteType || "note", tags: input.tags || [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null };
        state.notes.push(note);
        return note;
      }
      case "create_course": {
        const input = args?.input || {};
        const course = { id: "c-" + (state.courses.length + 1), name: input.name || "新课程", semester: input.semester || "长期", color: input.color || "#3a6e7c", status: "active", examDate: null, noteCount: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null };
        state.courses.push(course);
        return course;
      }
      case "create_flashcard": {
        const input = args?.input || {};
        const card = { id: "f-" + (state.flashcards.length + 1), courseId: input.courseId || "c1", noteId: input.noteId || null, excerptId: input.excerptId || null, frontMd: input.frontMd || "", backMd: input.backMd || "", sourceType: input.sourceType || "manual", tags: input.tags || [], state: 0, due: new Date().toISOString(), stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReview: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        state.flashcards.push(card);
        return card;
      }
      case "list_excerpts": return state.excerpts.filter((e) => e.documentId === args?.documentId);
      case "list_harness_tasks": return state.harnessTasks;
      case "harness_mcp_info": return {
        mcpExe: "C:/mock/noteforge-mcp.exe", mcpExeExists: true, dataDir: "C:/mock/data", dbPath: "C:/mock/data/noteforge.db",
        tools: ["list_bookshelf", "get_pending_study_tasks", "claim_study_task", "render_pdf_page", "save_markdown_note", "create_flashcards", "complete_study_task", "fail_study_task"],
        workbuddyConfig: JSON.stringify({ mcpServers: { noteforge: { type: "stdio", command: "C:/mock/noteforge-mcp.exe", args: [], env: { NOTEFORGE_DATA_DIR: "C:/mock/data" } } } }, null, 2),
        dshConfig: "- insert:\\n    - id: mcp-noteforge\\n      name: dsh-mcp-client",
        promptExample: "请用 noteforge 的 MCP 工具查看待整理任务",
      };
      case "get_harness_mcp_http_status": {
        const running = Boolean(state.mcpHttpRunning);
        return {
          supported: true, running, bind: running ? "127.0.0.1" : "", port: state.mcpHttpPort || 8766, allowLan: false,
          url: "http://127.0.0.1:" + (state.mcpHttpPort || 8766) + "/mcp", token: "mock-token-123",
          portSetting: state.mcpHttpPort || 8766,
        };
      }
      case "start_harness_mcp_http_server": {
        state.mcpHttpRunning = true;
        if (args?.port) state.mcpHttpPort = args.port;
        return { supported: true, running: true, bind: args?.allowLan ? "0.0.0.0" : "127.0.0.1", port: state.mcpHttpPort || 8766, allowLan: Boolean(args?.allowLan), url: "http://127.0.0.1:" + (state.mcpHttpPort || 8766) + "/mcp", token: "mock-token-123", portSetting: state.mcpHttpPort || 8766 };
      }
      case "stop_harness_mcp_http_server": {
        state.mcpHttpRunning = false;
        return { supported: true, running: false, bind: "", port: state.mcpHttpPort || 8766, allowLan: false, url: "http://127.0.0.1:" + (state.mcpHttpPort || 8766) + "/mcp", token: "mock-token-123", portSetting: state.mcpHttpPort || 8766 };
      }
      case "run_harness_mcp_self_test": {
        return {
          ok: true, mcpExe: "C:/mock/noteforge-mcp.exe", mcpExeExists: true, stdioOk: true, latencyMs: 42,
          serverName: "noteforge", protocolVersion: "2024-11-05", toolCount: 8,
          toolNames: ["list_bookshelf", "get_pending_study_tasks", "claim_study_task", "render_pdf_page", "save_markdown_note", "create_flashcards", "complete_study_task", "fail_study_task"],
          bookshelfCount: 2, httpChecked: Boolean(state.mcpHttpRunning), httpOk: Boolean(state.mcpHttpRunning), httpDetail: state.mcpHttpRunning ? "ok" : "not running", error: null,
        };
      }
      case "create_harness_task": {
        const input = args?.input || {};
        const task = { id: "ht-" + (state.harnessTasks.length + 1), courseId: input.courseId || "c1", title: input.title || "新任务", questionMd: input.questionMd || "", sourceDocId: input.sourceDocId || null, sourcePage: input.sourcePage ?? null, capturePath: input.capturePath || null, status: "pending", flashcardCount: (input.flashcardIds || []).length, error: null, noteId: null, result: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), completedAt: null };
        state.harnessTasks.unshift(task);
        return task;
      }
      case "cancel_harness_task": {
        const task = state.harnessTasks.find((t) => t.id === args?.id);
        if (task) task.status = "canceled";
        return task || null;
      }
      case "delete_harness_task": {
        state.harnessTasks = state.harnessTasks.filter((t) => t.id !== args?.id);
        return null;
      }
      case "plugin:event|listen": return 1;
      case "plugin:event|unlisten": return null;
      case "list_annotations": return state.annotations || [];
case "delete_annotation": {
  state.annotations = (state.annotations || []).filter((a) => a.id !== args?.id);
  return null;
}
      case "ocr_capability": return false;
      case "read_document_range": return new Uint8Array(0);
      case "read_native_ink_strokes": return state.nativeInk ?? null;
      case "save_harness_capture": {
        const input = args?.input || {};
        state.harnessCaptures = state.harnessCaptures || [];
        const cap = { fileName: "clip-qa-harness.png", imagePath: "/tmp/noteforge/clips/clip-qa-harness.png", pageNumber: input.pageNumber ?? 1 };
        state.harnessCaptures.push(cap);
        return { fileName: cap.fileName, imagePath: cap.imagePath };
      }
      case "document_file_size": return 0;
      default: return null;
    }
  };
  let callbackId = 1;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  window.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback: () => callbackId++,
    unregisterCallback: () => {},
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
  };
})();
`;

const failures = [];
const results = [];

function check(name, condition, detail = "") {
  if (condition) {
    results.push({ name, ok: true });
    console.log(`  PASS  ${name}`);
  } else {
    failures.push({ name, detail });
    results.push({ name, ok: false, detail });
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

async function run() {
  if (!fs.existsSync(path.join(DIST, "index.html"))) {
    throw new Error("dist/index.html not found — run `npm run build` first.");
  }
  const browserPath = findBrowser();
  const { server, url } = await startStaticServer();
  const debugPort = await freePort();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "nf-qa-"));
  const browser = spawn(
    browserPath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--hide-scrollbars",
      "--mute-audio",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let cdp;
  try {
    await waitForHttp(`http://127.0.0.1:${debugPort}/json/version`);
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === "page");
    if (!pageTarget) throw new Error("No page target in headless browser");
    cdp = await connectCdp(pageTarget.webSocketDebuggerUrl);

    const evaluate = async (expression) => {
      const res = await cdp.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
      }
      return res.result?.value;
    };
    const waitFor = async (expression, label, timeoutMs = 6000) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await evaluate(`Boolean(${expression})`)) return;
        await sleep(80);
      }
      const diag = await evaluate(`JSON.stringify({
        text: (document.body?.innerText || "").replace(/\\s+/g, " ").slice(0, 400),
        errors: (window.__qaErrors || []).slice(-5),
      })`).catch(() => "");
      throw new Error(`Timed out waiting for: ${label} | ${diag}`);
    };
    // v1.5 三层导航：进入 course 工作区后切到「全部课程」范围，保持既有跨课程测试数据口径。
    const selectAllCourses = async (label) => {
      if (!(await evaluate(`Boolean(document.querySelector("aside"))`))) {
        await evaluate(`document.querySelector('[data-testid="sidebar-toggle"]')?.click()`);
        await waitFor(`document.querySelector("aside")`, `${label}: sidebar open`);
      }
      await evaluate(`(() => {
        const btn = [...document.querySelectorAll("aside button")].find((b) => (b.textContent || "").includes("全部课程"));
        btn?.click();
      })()`);
      await sleep(180);
      if (await evaluate(`Boolean(document.querySelector('[data-testid="sidebar-backdrop"]'))`)) {
        await evaluate(`document.querySelector('[data-testid="sidebar-backdrop"]')?.click()`);
        await waitFor(`!document.querySelector('[data-testid="sidebar-backdrop"]')`, `${label}: sidebar closed`);
      }
    };
    const enterCourseAll = async (label) => {
      await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
      await waitFor(`document.querySelector('nav[aria-label="主工作区切换"]')`, `${label}: course nav`);
      await selectAllCourses(label);
    };

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: MOCK_BACKEND });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home page to render");
    const homeBoot = await evaluate(`({
      timetableCard: Boolean(document.querySelector('[data-testid="home-timetable-card"]')),
      courseSpace: Boolean(document.querySelector('[data-testid="home-course-space"]')),
      wordbook: Boolean(document.querySelector('[data-testid="home-wordbook"]')),
      text: (document.querySelector('[data-testid="home-page"]')?.innerText || "").replace(/\\s+/g, " ").slice(0, 160),
    })`);
    check(
      "v1.4 默认首屏为首页：今日课表 / 课程空间快捷选课 / 单词书入口",
      homeBoot.timetableCard && homeBoot.courseSpace && homeBoot.wordbook,
      JSON.stringify(homeBoot),
    );
    const homeChrome = await evaluate(`({
      hasNav: Boolean(document.querySelector('nav[aria-label="主工作区切换"]')),
      sidebarToggle: Boolean(document.querySelector('[data-testid="sidebar-toggle"]')),
      logo: (document.querySelector("header")?.innerText || "").includes("NoteForge"),
      theme: Boolean(document.querySelector('[data-testid="theme-toggle"]')),
      search: Boolean(document.querySelector('button[aria-label="快速检索笔记"]')),
      timetable: Boolean(document.querySelector('[data-testid="timetable-open-btn"]')),
      settings: Boolean(document.querySelector('button[aria-label="设置"]')),
    })`);
    check(
      "v1.5 三层导航 · home 干净首页：顶栏仅保留 Logo + 全局工具，隐藏 4 个课程 Tab 与课程侧栏开关",
      !homeChrome.hasNav && !homeChrome.sidebarToggle && homeChrome.logo && homeChrome.theme
        && homeChrome.search && homeChrome.timetable && homeChrome.settings,
      JSON.stringify(homeChrome),
    );
    const homeCompactTopbar = await evaluate(`(() => {
      const header = document.querySelector("header");
      const visible = (el) => {
        if (!el) return false;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const buttons = [...header.querySelectorAll("button")].filter(visible);
      return {
        moreVisible: visible(document.querySelector('[data-testid="topbar-more"]')),
        searchVisible: buttons.some((b) => b.getAttribute("aria-label") === "快速检索笔记"),
        visibleLabels: buttons.map((b) => (b.getAttribute("aria-label") || b.textContent || "").replace(/\\s+/g, " ").trim()),
        overflow: Math.max(document.documentElement.scrollWidth - window.innerWidth, document.body.scrollWidth - window.innerWidth),
      };
    })()`);
    check(
      "v1.3 顶栏瘦身 · 平板/窄屏只露出 检索 + 更多，顶栏不溢出",
      homeCompactTopbar.moreVisible && homeCompactTopbar.searchVisible
        && homeCompactTopbar.visibleLabels.length === 2
        && homeCompactTopbar.overflow <= 1,
      JSON.stringify(homeCompactTopbar),
    );
    await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="topbar-more-menu"]')`, "home topbar more menu");
    const homeMoreMenu = await evaluate(`(() => {
      const menu = document.querySelector('[data-testid="topbar-more-menu"]');
      const items = [...(menu?.querySelectorAll("button") || [])];
      return {
        count: items.length,
        web: Boolean(menu?.querySelector('[data-testid="topbar-more-web"]')),
        timetable: Boolean(menu?.querySelector('[data-testid="timetable-open-btn"]')),
        theme: Boolean(menu?.querySelector('[data-testid="theme-toggle"]')),
        settings: items.some((b) => b.getAttribute("aria-label") === "设置"),
        text: (menu?.innerText || "").replace(/\\s+/g, " ").trim(),
      };
    })()`);
    check(
      "v1.3 顶栏更多菜单（home）：收纳 学习 Web / 课表 / 深色浅色模式 / 设置",
      homeMoreMenu.count === 4 && homeMoreMenu.web
        && homeMoreMenu.timetable && homeMoreMenu.theme && homeMoreMenu.settings,
      JSON.stringify(homeMoreMenu),
    );
    await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="topbar-more-menu"]')`, "home topbar more menu closed");

    // v1.1.1 首屏新手引导：仅首次启动展示，4 步可前进 / 后退 / 跳步，随时可跳过。
    await waitFor(`document.querySelector('[data-testid="onboarding-modal"]')`, "first-run onboarding");
    const onboardingStep1 = await evaluate(`(() => {
      const m = document.querySelector('[data-testid="onboarding-modal"]');
      const norm = (v) => (v || "").replace(/\\s+/g, " ").trim();
      return {
        isDialog: m?.getAttribute("role") === "dialog" && m?.getAttribute("aria-modal") === "true",
        indicator: norm(m?.querySelector('[data-testid="onboarding-step-indicator"]')?.innerText),
        title: norm(m?.querySelector('[data-testid="onboarding-title"]')?.innerText),
        hasSkip: Boolean(m?.querySelector('[data-testid="onboarding-skip"]')),
        hasNext: Boolean(m?.querySelector('[data-testid="onboarding-next"]')),
        hasPrev: Boolean(m?.querySelector('[data-testid="onboarding-prev"]')),
        dots: m?.querySelectorAll('[data-testid^="onboarding-dot-"]').length || 0,
        fontSmall: (() => {
          const r = m?.querySelector('[data-testid="onboarding-step-indicator"]');
          return r ? parseFloat(getComputedStyle(r).fontSize) : 0;
        })(),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-next"]')?.click()`);
    await sleep(120);
    const onboardingStep2 = await evaluate(`(() => {
      const m = document.querySelector('[data-testid="onboarding-modal"]');
      const norm = (v) => (v || "").replace(/\\s+/g, " ").trim();
      return {
        indicator: norm(m?.querySelector('[data-testid="onboarding-step-indicator"]')?.innerText),
        title: norm(m?.querySelector('[data-testid="onboarding-title"]')?.innerText),
        hasPrev: Boolean(m?.querySelector('[data-testid="onboarding-prev"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-prev"]')?.click()`);
    await sleep(120);
    const onboardingBackTitle = await evaluate(`(document.querySelector('[data-testid="onboarding-title"]')?.innerText || "").replace(/\\s+/g, " ").trim()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-dot-3"]')?.click()`);
    await sleep(120);
    const onboardingLast = await evaluate(`(() => {
      const m = document.querySelector('[data-testid="onboarding-modal"]');
      const norm = (v) => (v || "").replace(/\\s+/g, " ").trim();
      return {
        indicator: norm(m?.querySelector('[data-testid="onboarding-step-indicator"]')?.innerText),
        title: norm(m?.querySelector('[data-testid="onboarding-title"]')?.innerText),
        nextText: norm(m?.querySelector('[data-testid="onboarding-next"]')?.innerText),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-skip"]')?.click()`);
    await sleep(180);
    const onboardingClosed = await evaluate(`({
      gone: !document.querySelector('[data-testid="onboarding-modal"]'),
      stored: localStorage.getItem("noteforge:onboarding:v1"),
    })`);
    check(
      "v1.1.1 首屏新手引导：首次启动展示 4 步卡片（建课导入 → 划词截图手写 → 闪卡 FSRS → AI 与 Harness），可前进/后退/跳步/跳过",
      onboardingStep1.isDialog && onboardingStep1.indicator === "第 1 / 4 步"
        && onboardingStep1.title === "新建课程与导入 PDF" && onboardingStep1.hasSkip && onboardingStep1.hasNext
        && !onboardingStep1.hasPrev && onboardingStep1.dots === 4 && onboardingStep1.fontSmall >= 12
        && onboardingStep2.indicator === "第 2 / 4 步" && onboardingStep2.title === "划词 / 截图 / 手写记笔记" && onboardingStep2.hasPrev
        && onboardingBackTitle === onboardingStep1.title
        && onboardingLast.indicator === "第 4 / 4 步" && onboardingLast.title === "AI 助教与 MCP Harness" && onboardingLast.nextText === "开始使用"
        && onboardingClosed.gone && onboardingClosed.stored === "1",
      JSON.stringify({ onboardingStep1, onboardingStep2, onboardingBackTitle, onboardingLast, onboardingClosed }),
    );

    // v1.3 首页学习驾驶舱：今日行动流 + 专注计时器 + 本周学习统计
    const homeCockpit = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="home-focus-card"]');
      const flow = document.querySelector('[data-testid="home-action-flow"]');
      return {
        flow: Boolean(flow),
        flowItems: flow ? flow.querySelectorAll('[data-testid^="home-action-go-"]').length : 0,
        flowText: (flow?.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 160),
        focusCard: Boolean(card),
        clock: document.querySelector('[data-testid="focus-clock"]')?.textContent?.trim() || "",
        start: Boolean(document.querySelector('[data-testid="focus-start"]')),
        modePomodoro: Boolean(document.querySelector('[data-testid="focus-mode-pomodoro"]')),
        modeStopwatch: Boolean(document.querySelector('[data-testid="focus-mode-stopwatch"]')),
        preset25: Boolean(document.querySelector('[data-testid="focus-preset-25"]')),
        courseSelect: Boolean(document.querySelector('[data-testid="focus-course-select"]')),
        todayTotal: document.querySelector('[data-testid="focus-today-total"]')?.textContent?.trim() || "",
        weekTotal: document.querySelector('[data-testid="focus-week-total"]')?.textContent?.trim() || "",
      };
    })()`);
    check(
      "v1.3 首页学习驾驶舱：今日行动流（DDL / 到期复习）+ 专注计时器（番茄钟/正计时/课程绑定）+ 本周统计",
      homeCockpit.flow && homeCockpit.flowItems >= 2 && homeCockpit.flowText.includes("DDL")
        && homeCockpit.focusCard && homeCockpit.clock === "25:00" && homeCockpit.start
        && homeCockpit.modePomodoro && homeCockpit.modeStopwatch && homeCockpit.preset25
        && homeCockpit.courseSelect && homeCockpit.todayTotal === "0m" && homeCockpit.weekTotal === "0m",
      JSON.stringify(homeCockpit),
    );
    await evaluate(`document.querySelector('[data-testid="focus-mode-stopwatch"]')?.click()`);
    await evaluate(`document.querySelector('[data-testid="focus-start"]')?.click()`);
    await sleep(1250);
    const focusRunning = await evaluate(`(() => ({
      clock: document.querySelector('[data-testid="focus-clock"]')?.textContent?.trim() || "",
      pause: Boolean(document.querySelector('[data-testid="focus-pause"]')),
      runningText: (document.querySelector('[data-testid="home-focus-card"]')?.innerText || "").includes("专注中"),
      modePressed: document.querySelector('[data-testid="focus-mode-stopwatch"]')?.getAttribute("aria-pressed") || "",
    }))()`);
    await evaluate(`document.querySelector('[data-testid="focus-pause"]')?.click()`);
    await sleep(120);
    const focusPaused = await evaluate(`(() => ({
      resume: Boolean(document.querySelector('[data-testid="focus-resume"]')),
      pausedText: (document.querySelector('[data-testid="home-focus-card"]')?.innerText || "").includes("已暂停"),
      saveEarly: Boolean(document.querySelector('[data-testid="focus-save-early"]')),
      finish: Boolean(document.querySelector('[data-testid="focus-finish"]')),
    }))()`);
    await evaluate(`document.querySelector('[data-testid="focus-finish"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="focus-start"]')`, "focus timer reset after finish");
    check(
      "v1.3 专注计时器交互：正计时开始 / 暂停 / 结束，运行期间大号计时醒目显示",
      focusRunning.pause && focusRunning.runningText && focusRunning.modePressed === "true"
        && focusRunning.clock !== "00:00"
        && focusPaused.resume && focusPaused.pausedText && focusPaused.saveEarly && focusPaused.finish,
      JSON.stringify({ focusRunning, focusPaused }),
    );

    // 状态锁：番茄钟在切到课程视图后继续走，全局浮窗实时走秒，可一键回首页且仍专注中
    await evaluate(`document.querySelector('[data-testid="focus-mode-pomodoro"]')?.click()`);
    await evaluate(`document.querySelector('[data-testid="focus-start"]')?.click()`);
    await sleep(1250);
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`document.querySelector('nav[aria-label="主工作区切换"]')`, "course workspace nav to render");
    const focusDockCourse = await evaluate(`(() => ({
      dock: Boolean(document.querySelector('[data-testid="focus-dock"]')),
      clock: document.querySelector('[data-testid="focus-dock-clock"]')?.textContent?.trim() || "",
      text: (document.querySelector('[data-testid="focus-dock"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
    }))()`);
    await sleep(1100);
    const focusDockTicked = await evaluate(
      `document.querySelector('[data-testid="focus-dock-clock"]')?.textContent?.trim() || ""`,
    );
    await evaluate(`document.querySelector('[data-testid="focus-dock-home"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="home-focus-card"]')`, "back to home focus card");
    const focusAfterReturn = await evaluate(`(() => ({
      running: Boolean(document.querySelector('[data-testid="focus-pause"]')),
      clock: document.querySelector('[data-testid="focus-clock"]')?.textContent?.trim() || "",
      runningText: (document.querySelector('[data-testid="home-focus-card"]')?.innerText || "").includes("专注中"),
    }))()`);
    check(
      "v1.3 专注计时状态锁：切到课程视图番茄钟不中断（浮窗继续走秒），回首页仍是专注中",
      focusDockCourse.dock && focusDockCourse.clock !== "" && focusDockCourse.clock !== "25:00"
        && focusDockCourse.text.includes("专注中")
        && focusDockTicked !== focusDockCourse.clock
        && focusAfterReturn.running && focusAfterReturn.runningText
        && focusAfterReturn.clock !== "25:00",
      JSON.stringify({ focusDockCourse, focusDockTicked, focusAfterReturn }),
    );
    await evaluate(`document.querySelector('[data-testid="focus-finish"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="focus-start"]')`, "focus timer reset after state-lock check");

    // 1. 从首页点课程卡片进入 course 工作区，再切到笔记验证列表与三层导航。
    await evaluate(`document.querySelector('[data-testid="home-course-c1"]')?.click()`);
    await waitFor(`document.querySelector('nav[aria-label="主工作区切换"]')`, "course workspace nav to render");
    const courseChrome = await evaluate(`({
      backHome: Boolean(document.querySelector('[data-testid="course-back-home"]')),
      sidebarToggle: Boolean(document.querySelector('[data-testid="sidebar-toggle"]')),
      courseName: document.querySelector('[data-testid="topbar-course-name"]')?.textContent?.trim() || "",
      tabs: [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].map((b) => b.textContent.trim().split(" (")[0]),
      split: Boolean(document.querySelector('button[aria-label="分屏"], button[aria-label="退出分屏"]')),
    })`);
    check(
      "v1.5 / v1.3 三层导航 · course 课程工作区：← 首页 + 课程名下拉胶囊（合并课程侧栏开关），中间 4 个课程 Tab（阅读精简）",
      courseChrome.backHome && courseChrome.sidebarToggle && courseChrome.courseName === "高等数学"
        && courseChrome.tabs.join("|") === "笔记|阅读|闪卡|AI 助教" && courseChrome.split,
      JSON.stringify(courseChrome),
    );
    await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="topbar-more-menu"]')`, "course topbar more menu");
    const courseMoreMenu = await evaluate(`(() => {
      const menu = document.querySelector('[data-testid="topbar-more-menu"]');
      const items = [...(menu?.querySelectorAll("button") || [])];
      return {
        count: items.length,
        split: Boolean(menu?.querySelector('[data-testid="topbar-more-split"]')),
        timetable: Boolean(menu?.querySelector('[data-testid="timetable-open-btn"]')),
        harness: Boolean(menu?.querySelector('[data-testid="harness-open-btn"]')),
        harnessBadge: menu?.querySelector('[data-testid="harness-badge"]')?.textContent?.trim() || "",
        theme: Boolean(menu?.querySelector('[data-testid="theme-toggle"]')),
        settings: items.some((b) => b.getAttribute("aria-label") === "设置"),
      };
    })()`);
    check(
      "v1.3 顶栏更多菜单（course）：收纳 分屏 / 课表 / Harness 队列（带徽章）/ 主题 / 设置",
      courseMoreMenu.count === 5 && courseMoreMenu.split && courseMoreMenu.timetable
        && courseMoreMenu.harness && courseMoreMenu.harnessBadge === "1"
        && courseMoreMenu.theme && courseMoreMenu.settings,
      JSON.stringify(courseMoreMenu),
    );
    await evaluate(`document.querySelector('[data-testid="topbar-more"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="topbar-more-menu"]')`, "course topbar more menu closed");
    await selectAllCourses("boot");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(
      `document.body && document.body.innerText.includes("长笔记：泰勒公式")`,
      "notes list to render",
    );
    const boot = await evaluate(`({
      coarse: matchMedia("(pointer: coarse)").matches,
      hasLong: document.body.innerText.includes("长笔记：泰勒公式"),
      hasShort: document.body.innerText.includes("短笔记：导数定义"),
      errors: window.__qaErrors.slice(),
      called: Array.from(new Set(window.__qaCalls)),
    })`);
    check("1. 启动加载笔记列表且无运行时报错", boot.hasLong && boot.hasShort && boot.errors.length === 0 && boot.coarse, JSON.stringify(boot));

    // 1b. P1-2（第③条）: 首页「今日」反馈条 — 今天到期 / 今日已复习 / 连续天数 /
    // 最弱课程，纯前端聚合 FSRS 字段；点按钮直达沉浸复习，评一张后回首页数字即时更新。
    await waitFor(`document.querySelector('[data-testid="today-due"]')`, "today bar");
    const todayBar = await evaluate(`(() => {
      const bar = document.querySelector('[data-testid="today-bar"]');
      const text = (id) => (bar?.querySelector('[data-testid="' + id + '"]')?.innerText || "").replace(/\\s+/g, " ").trim();
      return {
        due: text("today-due"),
        reviewed: text("today-reviewed"),
        streak: text("today-streak"),
        weakest: text("today-weakest"),
        cta: (bar?.querySelector('[data-testid="today-start-review"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
        goal: text("today-goal"),
        progress: Number(bar?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") ?? -1),
      };
    })()`);
    check(
      "1b-1. 首页「今日」条：今天到期 5 张 · 今日已复习 1 张 · 连续 3 天 · 高等数学最弱，按钮直达复习",
      todayBar.due.includes("今天到期 5 张") && todayBar.reviewed.includes("今日已复习 1 张")
        && todayBar.streak.includes("连续 3 天") && todayBar.weakest.includes("高等数学 最弱")
        && todayBar.cta.includes("复习今日 5 张")
        && todayBar.goal.includes("今日计划 6 张") && todayBar.goal.includes("已完成 1 张")
        && todayBar.progress === 17,
      JSON.stringify(todayBar),
    );
    await waitFor(`document.querySelector('[data-testid="today-heatmap"]')`, "today heatmap");
    const heat = await evaluate(`(() => {
      const el = document.querySelector('[data-testid="today-heatmap"]');
      return { text: (el?.innerText || "").replace(/\\s+/g, " ").trim(), cells: el ? el.querySelectorAll('[role="img"] > span').length : 0 };
    })()`);
    check(
      "1b-4. 今日条「近 4 周」热力图：28 格 + 汇总（28 天复习 14 张 · 良好率 71%）",
      heat.cells === 28 && heat.text.includes("28 天复习 14 张") && heat.text.includes("良好率 71%"),
      JSON.stringify(heat),
    );
    await evaluate(`document.querySelector('[data-testid="today-start-review"]')?.click()`);
    await waitFor(`document.querySelector('[aria-label="沉浸复习"]')`, "immersive review from today bar");
    const immersive = await evaluate(`(() => {
      const dlg = document.querySelector('[aria-label="沉浸复习"]');
      return { text: (dlg?.innerText || "").replace(/\\s+/g, " ").slice(0, 90), hasFive: /第 1 \\/ 5 张/.test(dlg?.innerText || "") };
    })()`);
    check(
      "1b-2. 点「复习今日 5 张」切到闪卡页并直接进入沉浸复习队列（第 1 / 5 张）",
      immersive.hasFive,
      JSON.stringify(immersive),
    );
    // 显示答案 → 评「良好」→ 退出沉浸复习 → 回笔记首页，今日条应即时更新。
    await evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label="沉浸复习"] button')].find((x) => x.innerText.includes("显示答案")); b?.click(); })()`);
    await sleep(180);
    await evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label="沉浸复习"] button')].find((x) => x.innerText.includes("良好")); b?.click(); })()`);
    await sleep(400);
    await evaluate(`(() => { const b = [...document.querySelectorAll('[aria-label="沉浸复习"] button')].find((x) => x.innerText.includes("退出沉浸复习")); b?.click(); })()`);
    await sleep(250);
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="today-bar"]')`, "today bar after review");
    await waitFor(`document.querySelector("#note-card-n1")`, "notes list after returning home");
    await sleep(450);
    const todayAfter = await evaluate(`(() => {
      const bar = document.querySelector('[data-testid="today-bar"]');
      const text = (id) => (bar?.querySelector('[data-testid="' + id + '"]')?.innerText || "").replace(/\\s+/g, " ").trim();
      return {
        due: text("today-due"),
        reviewed: text("today-reviewed"),
        cta: (bar?.querySelector('[data-testid="today-start-review"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
        goal: text("today-goal"),
        progress: Number(bar?.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") ?? -1),
      };
    })()`);
    check(
      "1b-3. 复习 1 张后回首页：今日已复习 2 张、今天到期 4 张，计划 6 张进度 33%（不再提前 100%）",
      todayAfter.reviewed.includes("今日已复习 2 张") && todayAfter.due.includes("今天到期 4 张") && todayAfter.cta.includes("复习今日 4 张")
        && todayAfter.goal.includes("今日计划 6 张") && todayAfter.goal.includes("已完成 2 张")
        && todayAfter.progress === 33,
      JSON.stringify(todayAfter),
    );

    // 2. NF-019: "展开全文" only appears for the note whose preview truly overflows.
    const expandBefore = await evaluate(`(() => {
      const btns = [...document.querySelectorAll("button")].filter((b) => b.textContent.trim() === "展开全文");
      const shortCard = document.querySelector("#note-card-n2");
      const longCard = document.querySelector("#note-card-n1");
      return {
        count: btns.length,
        longHasButton: longCard ? longCard.innerText.includes("展开全文") : null,
        shortHasButton: shortCard ? shortCard.innerText.includes("展开全文") : null,
      };
    })()`);
    check(
      "2a. 展开全文仅出现在真正溢出的长笔记（1/2）",
      expandBefore.count === 1 && expandBefore.shortHasButton === false && expandBefore.longHasButton === true,
      JSON.stringify(expandBefore),
    );
    const expanded = await evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "展开全文");
      if (!btn) return { ok: false, reason: "button missing" };
      btn.click();
      return { ok: true };
    })()`);
    await sleep(120);
    const expandAfter = await evaluate(`(() => {
      const collapse = [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "收起全文");
      const card = document.querySelector("#note-card-n1");
      const full = card ? card.innerText.includes("易错点：把等价无穷小替换") : false;
      return { collapse, full };
    })()`);
    check("2b. 点击展开后显示全文并提供收起全文", expanded.ok && expandAfter.collapse && expandAfter.full, JSON.stringify({ expanded, expandAfter }));

    // 2b2. PC 截图记笔记插入的 noteforge-clip:// 图片在 Markdown 中可正常加载。
    await waitFor(`document.querySelector('#note-card-n1 img[alt="插图"]')`, "clip image in expanded note", 4000);
    const clipRender = await evaluate(`(() => {
      const img = document.querySelector('#note-card-n1 img[alt="插图"]');
      return { hasImg: Boolean(img), loaded: Boolean(img && img.complete && img.naturalWidth > 0), called: window.__qaCalls.includes("read_clip_image") };
    })()`);
    check("2b2. 截图记笔记的图片在 Markdown 笔记中渲染", clipRender.hasImg && clipRender.loaded && clipRender.called, JSON.stringify(clipRender));

    // 2c. v0.2.0: version history opens from the note card, shows a diff and asks to confirm restore.
    await evaluate(`(() => {
      const btn = document.querySelector('[aria-label="版本历史 长笔记：泰勒公式"]');
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[role="dialog"][aria-label="版本历史 长笔记：泰勒公式"]')`, "history modal");
    await sleep(150);
    const historyUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-label="版本历史 长笔记：泰勒公式"]');
      const text = dialog ? dialog.innerText : "";
      const hasOldLine = text.includes("旧版正文");
      const diffAdded = [...dialog.querySelectorAll("pre div")].some((el) => el.textContent.includes("旧版正文") && el.textContent.trim().startsWith("+"));
      const restoreBtn = [...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === "恢复此版本");
      restoreBtn?.click();
      return { hasOldLine, diffAdded, hadRestoreBtn: Boolean(restoreBtn) };
    })()`);
    await sleep(100);
    const historyConfirm = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-label="版本历史 长笔记：泰勒公式"]');
      const confirmBtn = dialog ? [...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("确认恢复")) : null;
      const closeBtn = dialog ? [...dialog.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "关闭版本历史") : null;
      const hasConfirm = Boolean(confirmBtn);
      closeBtn?.click();
      return { hasConfirm };
    })()`);
    await sleep(120);
    check(
      "2c. 版本历史弹窗：展示与当前版本的差异，恢复需二次确认",
      historyUi.hasOldLine && historyUi.diffAdded && historyUi.hadRestoreBtn && historyConfirm.hasConfirm,
      JSON.stringify({ historyUi, historyConfirm }),
    );

    // 3. NF-023 + P0-2: entry renamed to 设置, modal title is 设置, grouped into
    // 4 tabs (同步 / 备份与导出 / 数据与回收站 / 诊断); diagnostics button is
    // visible on its group's first screen, outside any <details>.
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置"));
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[role="dialog"][aria-modal="true"]')`, "tools modal");
    const settingsUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const entry = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置"));
      const h2 = dialog?.querySelector("h2")?.textContent.trim() || "";
      const labels = ["sync", "backup", "data", "preferences", "diagnostics"].map((id) => dialog?.querySelector('[data-testid="settings-tab-' + id + '"] span')?.textContent.trim() || "");
      const visiblePanels = [...(dialog?.querySelectorAll('[role="tabpanel"]') || [])].filter((p) => p.getBoundingClientRect().height > 0).map((p) => p.id);
      const bodyText = dialog?.innerText || "";
      return {
        h2,
        entryText: entry ? entry.innerText.trim() : "",
        entryAria: entry ? entry.getAttribute("aria-label") : "",
        labels,
        visiblePanels,
        hasOldTitle: bodyText.includes("数据同步、备份与存储诊断"),
        hasOldEntry: bodyText.includes("备份与迁移"),
      };
    })()`);
    check(
      "3a-1. 入口与弹窗都叫「设置」，按 同步 / 备份与导出 / 数据与回收站 / 偏好 / 诊断 五个分组展示，同时只显示一组",
      settingsUi.h2 === "设置" && settingsUi.entryText === "设置" && settingsUi.entryAria === "设置"
        && JSON.stringify(settingsUi.labels) === JSON.stringify(["同步", "备份与导出", "数据与回收站", "偏好", "诊断"])
        && settingsUi.visiblePanels.length === 1 && settingsUi.visiblePanels[0] === "settings-panel-sync"
        && !settingsUi.hasOldTitle && !settingsUi.hasOldEntry,
      JSON.stringify(settingsUi),
    );

    const firstScreen = {};
    const groups = [
      ["sync", "sync", '[data-testid="lan-start-button"]'],
      ["backup", "backup", null],
      ["data", "data", null],
      ["preferences", "preferences", null],
      ["diagnostics", "diagnostics", null],
    ];
    for (const [id] of groups) {
      await evaluate(`document.querySelector('[data-testid="settings-tab-${id}"]')?.click()`);
      await sleep(150);
      firstScreen[id] = await evaluate(`(() => {
        const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
        const panel = dialog?.querySelector('#settings-panel-${id}');
        if (!panel) return { visible: false, reason: "missing panel" };
        const pr = panel.getBoundingClientRect();
        let target = null;
        if ("${id}" === "sync") target = panel.querySelector('[data-testid="lan-start-button"]');
        else if ("${id}" === "backup") target = [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "完整备份");
        else if ("${id}" === "data") target = [...panel.querySelectorAll("li")].find((li) => li.innerText.includes("回收站里的旧笔记"));
        else if ("${id}" === "preferences") target = panel.querySelector('[data-testid="theme-mode-light"]');
        else target = [...panel.querySelectorAll("button")].find((b) => b.textContent.trim() === "复制诊断信息");
        if (!target) return { visible: false, reason: "missing target" };
        const r = target.getBoundingClientRect();
        return { visible: r.height > 0 && r.top >= pr.top - 1 && r.bottom <= pr.bottom + 1, top: Math.round(r.top), bottom: Math.round(r.bottom), panelBottom: Math.round(pr.bottom) };
      })()`);
    }
    check(
      "3a-2. 五个分组首屏都能直接看到主操作（开启同步 / 完整备份 / 回收站条目 / 主题选项 / 复制诊断信息），无需滚动",
      Object.values(firstScreen).every((item) => item.visible),
      JSON.stringify(firstScreen),
    );

    const usagePanel = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const panel = dialog?.querySelector('#settings-panel-diagnostics');
      const card = panel?.querySelector('[data-testid="usage-counters"]');
      return { exists: Boolean(card), text: card ? card.innerText.replace(/\\s+/g, " ").trim().slice(0, 120) : "" };
    })()`);
    check(
      "3a-2b. 诊断分组内有「本地使用计数」卡片（只存本机、可清空）",
      usagePanel.exists && /本地使用计数/.test(usagePanel.text),
      JSON.stringify(usagePanel),
    );

    const modalInfo = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const overlay = dialog;
      const h2 = dialog.querySelector("h2");
      const sub = h2 && h2.parentElement ? h2.parentElement.querySelector("p")?.textContent || "" : "";
      const copyBtn = [...dialog.querySelectorAll("button")].find((b) => b.textContent.trim() === "复制诊断信息");
      const visible = copyBtn ? copyBtn.getBoundingClientRect().height > 0 && getComputedStyle(copyBtn).visibility !== "hidden" : false;
      const insideDetails = copyBtn ? Boolean(copyBtn.closest("details")) : null;
      copyBtn?.click();
      return { sub, visible, insideDetails, overlayZ: getComputedStyle(overlay).zIndex };
    })()`);
    await sleep(350);
    const diagFeedback = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      return dialog ? /已复制诊断信息|复制失败/.test(dialog.innerText) : false;
    })()`);
    check(
      "3. 诊断信息：副标题白话、入口常驻可见、点击后就地反馈",
      !/SQLite|Schema|WAL|sqlite/i.test(modalInfo.sub) && modalInfo.visible && modalInfo.insideDetails === false && diagFeedback,
      JSON.stringify({ ...modalInfo, diagFeedback }),
    );

    // 3b. P0: LAN sync is off by default, shows a risk notice before starting,
    // requires the pairing code while running, and can be stopped again.
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await sleep(150);
    const lanDefault = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const chip = dialog?.querySelector('[data-testid="lan-status-chip"]');
      const startBtn = dialog?.querySelector('[data-testid="lan-start-button"]');
      return {
        chip: chip ? chip.textContent.trim() : "",
        hasStart: Boolean(startBtn),
        riskVisibleBefore: Boolean(dialog?.querySelector('[data-testid="lan-risk-notice"]')),
      };
    })()`);
    check(
      "3b-1. 局域网同步默认关闭，不自动监听端口",
      lanDefault.chip.includes("已关闭") && lanDefault.hasStart && !lanDefault.riskVisibleBefore,
      JSON.stringify(lanDefault),
    );
    await evaluate(`document.querySelector('[data-testid="lan-start-button"]')?.click()`);
    await sleep(120);
    const lanRisk = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const notice = dialog?.querySelector('[data-testid="lan-risk-notice"]');
      return {
        riskVisible: Boolean(notice),
        mentionsWifi: /同一 Wi-Fi|同一网段/.test(notice?.textContent || ""),
        mentionsCode: /配对码/.test(notice?.textContent || ""),
        mentionsPlainHttp: /明文/.test(notice?.textContent || ""),
        startedBeforeConfirm: window.__qaCalls.includes("start_lan_sync"),
      };
    })()`);
    check(
      "3b-2. 开启前先展示风险提示（同网段 / 配对码 / 明文），确认前不启动服务",
      lanRisk.riskVisible && lanRisk.mentionsWifi && lanRisk.mentionsCode && lanRisk.mentionsPlainHttp && !lanRisk.startedBeforeConfirm,
      JSON.stringify(lanRisk),
    );
    await evaluate(`document.querySelector('[data-testid="lan-confirm-start-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="lan-pairing-code"]')`, "lan pairing code");
    const lanRunning = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const chip = dialog?.querySelector('[data-testid="lan-status-chip"]');
      const code = dialog?.querySelector('[data-testid="lan-pairing-code"]');
      return {
        chip: chip ? chip.textContent.trim() : "",
        code: code ? code.textContent.trim() : "",
        hasStop: Boolean(dialog?.querySelector('[data-testid="lan-stop-button"]')),
        hasCopyUrl: Boolean(dialog?.querySelector('[data-testid="lan-copy-url"]')),
        hasCopyCode: Boolean(dialog?.querySelector('[data-testid="lan-copy-code"]')),
        riskGone: !dialog?.querySelector('[data-testid="lan-risk-notice"]'),
      };
    })()`);
    check(
      "3b-3. 确认后显示「已开启 · 仅限同一 Wi-Fi · 需配对码」、6 位配对码、复制按钮与停止按钮",
      lanRunning.chip.includes("需配对码") && lanRunning.chip.includes("已开启") && /^\d{6}$/.test(lanRunning.code) && lanRunning.hasStop && lanRunning.hasCopyUrl && lanRunning.hasCopyCode && lanRunning.riskGone,
      JSON.stringify(lanRunning),
    );
    await evaluate(`document.querySelector('[data-testid="lan-stop-button"]')?.click()`);
    await waitFor(
      `document.querySelector('[data-testid="lan-start-button"]')`,
      "lan stopped state",
    );
    const lanStopped = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const chip = dialog?.querySelector('[data-testid="lan-status-chip"]');
      return {
        chip: chip ? chip.textContent.trim() : "",
        stopCalled: window.__qaCalls.includes("stop_lan_sync"),
        codeGone: !dialog?.querySelector('[data-testid="lan-pairing-code"]'),
      };
    })()`);
    check(
      "3b-4. 停止服务后回到已关闭状态，配对码不再显示",
      lanStopped.chip.includes("已关闭") && lanStopped.stopCalled && lanStopped.codeGone,
      JSON.stringify(lanStopped),
    );

    // 4. NF-024: on coarse pointers no visible text is rendered below 12px.
    const smallText = await evaluate(`(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const small = [];
      let node;
      while ((node = walker.nextNode())) {
        const text = (node.textContent || "").trim();
        if (!text) continue;
        const el = node.parentElement;
        if (!el) continue;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue;
        if (el.closest('[aria-hidden="true"]')) continue;
        const fs = parseFloat(cs.fontSize);
        if (fs < 11.95) small.push({ text: text.slice(0, 18), fs, cls: typeof el.className === "string" ? el.className.slice(0, 60) : "" });
      }
      return { count: small.length, sample: small.slice(0, 6) };
    })()`);
    check("4. 粗指针 768 视口无小于 12px 的可见文字", smallText.count === 0, JSON.stringify(smallText));

    // 4a (NF-020 / review core assertion): on coarse 768 pointers every visible
    // enabled button is >= 44x44 and form controls are >= 44px tall.
    const touchTargets = await evaluate(`(() => {
      const isVisible = (el) => {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false;
        return true;
      };
      const small = [];
      for (const el of document.querySelectorAll("button, select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=range])")) {
        if (!isVisible(el) || el.disabled) continue;
        const r = el.getBoundingClientRect();
        const isButton = el.tagName === "BUTTON";
        const w = Math.round(r.width), h = Math.round(r.height);
        if (h < 43.5 || (isButton && w < 43.5)) {
          small.push({ tag: el.tagName, text: (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || "").trim().slice(0, 16), w, h });
        }
      }
      return { count: small.length, sample: small.slice(0, 8) };
    })()`);
    check(
      "4a. 768 粗指针：可见可点按钮宽高 ≥44px，输入/下拉高 ≥44px",
      touchTargets.count === 0,
      JSON.stringify(touchTargets),
    );

    // 4c (review core assertion): the settings modal closes on Escape and neither
    // the modal nor the notes home introduces horizontal overflow at 768.
    const beforeEsc = await evaluate(`({
      hasModal: Boolean(document.querySelector('[role="dialog"][aria-modal="true"]')),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    })`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(150);
    const afterEsc = await evaluate(`({
      modalGone: !document.querySelector('[role="dialog"][aria-modal="true"]'),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      bodyOverflow: document.body.scrollWidth - window.innerWidth,
    })`);
    check(
      "4c. 设置弹窗可按 Esc 关闭；768 首页与弹窗均无横向溢出",
      beforeEsc.hasModal && beforeEsc.overflow <= 1 && afterEsc.modalGone && afterEsc.overflow <= 1 && afterEsc.bodyOverflow <= 1,
      JSON.stringify({ beforeEsc, afterEsc }),
    );

    // 5. NF-026: while a modal is open, the toast sits below the modal backdrop.
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(120);
    await evaluate(`(() => {
      const del = document.querySelector('[aria-label="删除笔记 短笔记：导数定义"]');
      del?.click();
    })()`);
    await waitFor(
      `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "确认删除")`,
      "delete confirm",
    );
    await evaluate(`(() => {
      const confirmBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "确认删除");
      confirmBtn?.click();
    })()`);
    await waitFor(
      `[...document.querySelectorAll('[role="status"]')].some((el) => el.textContent.includes("已删除笔记"))`,
      "delete toast",
    );
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置"));
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[role="dialog"][aria-modal="true"]')`, "tools modal after delete");
    const zOrder = await evaluate(`(() => {
      const toast = [...document.querySelectorAll('[role="status"]')].find((el) => el.textContent.includes("已删除笔记"));
      const fixedToast = toast ? toast.closest(".fixed") : null;
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      return {
        toastZ: fixedToast ? Number(getComputedStyle(fixedToast).zIndex) : null,
        modalZ: dialog ? Number(getComputedStyle(dialog).zIndex) : null,
      };
    })()`);
    check(
      "5. 弹窗打开时 Toast 层级低于弹窗遮罩（不压住弹窗内容）",
      zOrder.toastZ !== null && zOrder.modalZ !== null && zOrder.toastZ < zOrder.modalZ,
      JSON.stringify(zOrder),
    );
    // 5b. v0.2.0 + P0-2: 备份与导出 group hosts open-format import/export;
    // 数据与回收站 group hosts the recycle bin and restores single items in place.
    await evaluate(`document.querySelector('[data-testid="settings-tab-backup"]')?.click()`);
    await sleep(200);
    const backupUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const panel = dialog?.querySelector("#settings-panel-backup");
      const text = panel ? panel.innerText : "";
      return {
        hasBackupActions: text.includes("完整备份") && text.includes("导出 Markdown"),
        hasTransfer: text.includes("开放格式导入 / 导出"),
        hasRecycleInBackup: text.includes("回收站里的旧笔记"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="settings-tab-data"]')?.click()`);
    await sleep(200);
    const transferUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const panel = dialog?.querySelector("#settings-panel-data");
      const text = panel ? panel.innerText : "";
      const hasRecycleSection = text.includes("回收站");
      const hasRecycleItem = text.includes("回收站里的旧笔记");
      const restoreBtn = panel
        ? [...panel.querySelectorAll("li")].find((li) => li.innerText.includes("回收站里的旧笔记"))?.querySelector("button")
        : null;
      restoreBtn?.click();
      return { hasRecycleSection, hasRecycleItem, clickedRestore: Boolean(restoreBtn) };
    })()`);
    await sleep(350);
    const recycleAfter = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const text = dialog ? dialog.innerText : "";
      const restoredNotice = text.includes("已恢复") && text.includes("回收站里的旧笔记");
      const remainingItems = [...dialog.querySelectorAll("li")].filter((li) => li.innerText.includes("回收站里的旧笔记")).length;
      return { restoredNotice, itemGone: remainingItems === 0 };
    })()`);
    check(
      "5b. 备份与导出组含完整备份/开放格式，数据与回收站组可单项恢复并即时刷新（互不串组）",
      backupUi.hasBackupActions && backupUi.hasTransfer && !backupUi.hasRecycleInBackup
        && transferUi.hasRecycleSection && transferUi.hasRecycleItem && transferUi.clickedRestore
        && recycleAfter.restoredNotice && recycleAfter.itemGone,
      JSON.stringify({ backupUi, transferUi, recycleAfter }),
    );
    // 5b-2. v0.4.7 加固存档：备份列表显示截图/手写分类，可单项校验，可预览并清理旧备份。
    await evaluate(`document.querySelector('[data-testid="settings-tab-backup"]')?.click()`);
    await sleep(200);
    await evaluate(`(() => {
      const panel = document.querySelector("#settings-panel-backup");
      const btn = [...(panel?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "恢复完整备份");
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="backup-list"]')`, "backup list");
    const backupListUi = await evaluate(`(() => {
      const list = document.querySelector('[data-testid="backup-list"]');
      const text = list ? list.innerText : "";
      return {
        rows: list ? list.querySelectorAll("li").length : 0,
        hasClipInk: text.includes("含 25 个附件（附件 19 · 截图 2 · 手写 4）"),
        hasLegacy: text.includes("旧版仅数据库"),
        hasPremigrate: text.includes("迁移前快照"),
        hasVerifyBtn: Boolean(document.querySelector('[data-testid="backup-verify-noteforge-backup-2026-12-26T10-00-00-000Z"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="backup-verify-noteforge-backup-2026-12-26T10-00-00-000Z"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="backup-verify-result-noteforge-backup-2026-12-26T10-00-00-000Z"]')?.innerText.includes("校验通过")`, "verify result");
    const verifyUi = await evaluate(`(() => {
      const el = document.querySelector('[data-testid="backup-verify-result-noteforge-backup-2026-12-26T10-00-00-000Z"]');
      const toast = document.body.innerText;
      return { result: el ? el.innerText : "", hasToast: toast.includes("备份校验通过") };
    })()`);
    await evaluate(`(() => {
      const select = document.querySelector('[data-testid="backup-keep-n"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, "2");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(100);
    await evaluate(`document.querySelector('[data-testid="backup-prune-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="backup-prune-preview"]')`, "prune preview");
    const prunePreviewUi = await evaluate(`(() => {
      const box = document.querySelector('[data-testid="backup-prune-preview"]');
      const text = box ? box.innerText : "";
      return {
        text,
        hasConfirm: Boolean(document.querySelector('[data-testid="backup-prune-confirm"]')),
        rowsBefore: document.querySelectorAll('[data-testid="backup-list"] li').length,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="backup-prune-cancel"]')?.click()`);
    await sleep(100);
    const pruneCancelled = await evaluate(`!document.querySelector('[data-testid="backup-prune-preview"]') && document.querySelectorAll('[data-testid="backup-list"] li').length === 5`);
    await evaluate(`document.querySelector('[data-testid="backup-prune-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="backup-prune-confirm"]')`, "prune confirm");
    await evaluate(`document.querySelector('[data-testid="backup-prune-confirm"]')?.click()`);
    await waitFor(`document.querySelectorAll('[data-testid="backup-list"] li').length === 3`, "backup list after prune");
    const pruneDoneUi = await evaluate(`(() => {
      const list = document.querySelector('[data-testid="backup-list"]');
      const text = list ? list.innerText : "";
      return {
        rows: list ? list.querySelectorAll("li").length : 0,
        legacyGone: !text.includes("noteforge-backup-2026-12-20T10-00-00-000Z.db"),
        premigrateKept: text.includes("迁移前快照"),
        toast: document.body.innerText.includes("已清理 2 份旧备份"),
      };
    })()`);
    check(
      "5b-2. 备份列表展示附件分类并可单项校验；清理旧备份先预览再确认（保留最近 N 份与迁移前快照）",
      backupListUi.rows === 5 && backupListUi.hasClipInk && backupListUi.hasLegacy && backupListUi.hasPremigrate && backupListUi.hasVerifyBtn
        && verifyUi.result.includes("校验通过") && verifyUi.result.includes("26 个文件") && verifyUi.hasToast
        && prunePreviewUi.hasConfirm && prunePreviewUi.text.includes("将删除 2 份较旧备份") && prunePreviewUi.text.includes("保留最近 2 份") && prunePreviewUi.text.includes("1 份迁移前快照")
        && pruneCancelled && pruneDoneUi.rows === 3 && pruneDoneUi.legacyGone && pruneDoneUi.premigrateKept && pruneDoneUi.toast,
      JSON.stringify({ backupListUi, verifyUi, prunePreviewUi, pruneCancelled, pruneDoneUi }),
    );
    // 5b-3. v0.4.8: 仅文字同步开关 + 单本附件按需上传/下载；书架对仅云端文档显示下载提示。
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await sleep(250);
    const attachToggleUi = await evaluate(`(() => {
      const toggle = document.querySelector('[data-testid="webdav-sync-attachments"]');
      const panel = document.querySelector('#settings-panel-sync');
      const text = panel ? panel.innerText : "";
      return {
        hasToggle: Boolean(toggle),
        checked: Boolean(toggle && toggle.checked),
        hasCopy: text.includes("关闭后只同步笔记、闪卡、摘录、批注等文字") && text.includes("坚果云免费版"),
        hasUpload: Boolean(document.querySelector('[data-testid="webdav-doc-upload-d1"]')),
        hasDocRow: text.includes("线代讲义") && text.includes("本机已有"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="webdav-sync-attachments"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="webdav-attach-notice"]')?.innerText.includes("仅同步文字")`, "text-only notice");
    const attachOffUi = await evaluate(`(() => {
      const toggle = document.querySelector('[data-testid="webdav-sync-attachments"]');
      const notice = document.querySelector('[data-testid="webdav-attach-notice"]');
      const panel = document.querySelector('#settings-panel-sync');
      return {
        checked: Boolean(toggle && toggle.checked),
        notice: notice ? notice.innerText : "",
        called: window.__qaCalls.includes("set_webdav_sync_attachments"),
        header: panel ? panel.innerText.includes("仅同步文字") : false,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="webdav-doc-upload-d1"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="webdav-attach-notice"]')?.innerText.includes("已上传")`, "doc upload notice");
    const docUploadUi = await evaluate(`(() => {
      const notice = document.querySelector('[data-testid="webdav-attach-notice"]');
      return { notice: notice ? notice.innerText : "", called: window.__qaCalls.includes("webdav_upload_document") };
    })()`);
    // 另一台设备只同步文字后，本机出现「仅云端」文档：重开设置让列表重新加载
    await evaluate(`window.__qaState.documents.push({ id: "d2", courseId: "c1", title: "仅云端教材", filePath: "/tmp/noteforge/library/book-b.pdf", localAvailable: false, fileType: "pdf", pageCount: 30, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null })`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(200);
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-sync"]')`, "settings reopened");
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await sleep(350);
    const cloudOnlyRow = await evaluate(`(() => {
      const list = document.querySelector('[data-testid="webdav-doc-list"]');
      const text = list ? list.innerText : "";
      const panelText = document.querySelector('#settings-panel-sync')?.innerText || "";
      const toggle = document.querySelector('[data-testid="webdav-sync-attachments"]');
      return {
        hasCloudRow: text.includes("仅云端教材") && text.includes("仅云端 · 本机未下载"),
        hasDownload: Boolean(document.querySelector('[data-testid="webdav-doc-download-d2"]')),
        toggleStillOff: Boolean(toggle && !toggle.checked),
        summary: panelText.includes("本机 1 本 / 仅云端 1 本"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="webdav-doc-download-d2"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="webdav-attach-notice"]')?.innerText.includes("已从云端下载")`, "doc download notice");
    const docDownloadUi = await evaluate(`(() => {
      const notice = document.querySelector('[data-testid="webdav-attach-notice"]');
      const list = document.querySelector('[data-testid="webdav-doc-list"]');
      return {
        notice: notice ? notice.innerText : "",
        called: window.__qaCalls.includes("webdav_download_document"),
        rowNowLocal: Boolean(list && list.innerText.includes("仅云端教材") && !list.innerText.includes("仅云端 · 本机未下载")),
      };
    })()`);
    // 书架：另一台设备只同步文字带来的文档（本机没有 PDF）显示「仅云端」与下载提示
    await evaluate(`window.__qaState.documents.push({ id: "d3", courseId: "c1", title: "仅云端高数", filePath: "/tmp/noteforge/library/book-c.pdf", localAvailable: false, fileType: "pdf", pageCount: 20, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null })`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(150);
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.includes("阅读")); tab?.click(); })()`);
    await sleep(200);
    await evaluate(`window.dispatchEvent(new Event("noteforge:refresh-docs"))`);
    await sleep(350);
    const shelfCloudUi = await evaluate(`(() => {
      const badge = document.querySelector('[data-testid="cloud-only-d3"]');
      const card = badge ? badge.closest("button") : null;
      const text = card ? card.innerText : "";
      return {
        hasBadge: Boolean(badge),
        badgeText: badge ? badge.innerText.trim() : "",
        hasHint: text.includes("点击从云端下载"),
        titleShown: document.body.innerText.includes("仅云端高数"),
      };
    })()`);
    check(
      "5b-3. 仅文字同步：关闭「同步 PDF/图片附件」后单本可「传云」/「下载」，书架对仅云端文档显示下载提示",
      attachToggleUi.hasToggle && attachToggleUi.checked && attachToggleUi.hasCopy && attachToggleUi.hasUpload && attachToggleUi.hasDocRow
        && !attachOffUi.checked && attachOffUi.called && attachOffUi.notice.includes("仅同步文字") && attachOffUi.header
        && docUploadUi.called && docUploadUi.notice.includes("已上传「线代讲义」")
        && cloudOnlyRow.hasCloudRow && cloudOnlyRow.hasDownload && cloudOnlyRow.toggleStillOff && cloudOnlyRow.summary
        && docDownloadUi.called && docDownloadUi.notice.includes("已从云端下载「仅云端教材」") && docDownloadUi.rowNowLocal
        && shelfCloudUi.hasBadge && shelfCloudUi.badgeText === "仅云端" && shelfCloudUi.hasHint && shelfCloudUi.titleShown,
      JSON.stringify({ attachToggleUi, attachOffUi, docUploadUi, cloudOnlyRow, docDownloadUi, shelfCloudUi }),
    );
    // 回到设置弹窗，供 5c 检查同步中心。
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-sync"]')`, "settings reopened for sync center");
    // 5c. v0.3.0: sync center lives in the 同步 group and resolves conflicts in place.
    await evaluate(`document.querySelector('[data-testid="settings-tab-sync"]')?.click()`);
    await sleep(250);
    const syncCenterUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const text = dialog ? dialog.innerText : "";
      const hasSection = text.includes("同步中心 2.0") && text.includes("待同步变更") && text.includes("已同步设备");
      const hasConflict = text.includes("待决冲突笔记") && text.includes("本机版本") && text.includes("远端版本")
        && text.includes("差异字段") && text.includes("正文")
        && text.includes("本机版本内容") && text.includes("远端版本内容");
      const hasLineDiff = Boolean(dialog && dialog.querySelector('[data-nf-conflict-diff]'))
        && text.includes("本机改动行") && text.includes("远端改动行");
      const btn = dialog
        ? [...dialog.querySelectorAll("button")].find((b) => b.innerText.trim() === "采用本机")
        : null;
      if (btn) btn.click();
      return { hasSection, hasConflict, hasLineDiff, clicked: Boolean(btn) };
    })()`);
    await sleep(250);
    const syncCenterAfter = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      const text = dialog ? dialog.innerText : "";
      return {
        resolvedNotice: text.includes("已采用本机版本：待决冲突笔记"),
        conflictGone: text.includes("没有待处理的冲突") && !text.includes("1 个待处理"),
      };
    })()`);
    check(
      "5c. 同步中心展示设备/变更/冲突，处理冲突后即时刷新",
      syncCenterUi.hasSection && syncCenterUi.hasConflict && syncCenterUi.hasLineDiff && syncCenterUi.clicked && syncCenterAfter.resolvedNotice && syncCenterAfter.conflictGone,
      JSON.stringify({ syncCenterUi, syncCenterAfter }),
    );
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(120);

    // 6. NF-025 + NF-027: plain-language import button and rename dialog for new scratchpad.
    await evaluate(`(() => {
      const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.includes("阅读"));
      tab?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="documents-header"]')`, "documents tab");
    // v1.3 书架页头瘦身：本地路径入口收进「导入」下拉菜单
    await evaluate(`document.querySelector('[data-testid="docs-import-more"]')?.click()`);
    await waitFor(
      `[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "输入本地路径")`,
      "local path menu item",
    );
    const docsUi = await evaluate(`(() => {
      const texts = [...document.querySelectorAll("button")].map((b) => b.textContent.trim());
      const hasOldLabel = texts.some((t) => t === "填路径");
      const newBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "输入本地路径");
      newBtn?.click();
      return { hasOldLabel, clicked: Boolean(newBtn) };
    })()`);
    await sleep(150);
    const placeholder = await evaluate(`(() => {
      const labels = [...document.querySelectorAll("label")].filter((l) => l.textContent.includes("本地文件路径"));
      const input = labels[0]?.parentElement?.querySelector("input");
      return input ? input.getAttribute("placeholder") || "" : "";
    })()`);
    check(
      "6a. 文档页使用「输入本地路径」且示例路径按平台显示",
      docsUi.clicked && !docsUi.hasOldLabel && placeholder.includes("D:\\study"),
      JSON.stringify({ docsUi, placeholder }),
    );
    const scratchDialog = await evaluate(`(() => {
      const btns = [...document.querySelectorAll("button")].filter((b) => b.textContent.trim() === "新建手写本");
      // click the first enabled one
      const btn = btns.find((b) => !b.disabled);
      btn?.click();
      return { found: Boolean(btn) };
    })()`);
    await waitFor(`document.querySelector('[role="dialog"][aria-label="新建手写本"]')`, "scratchpad dialog");
    const scratchInfo = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-label="新建手写本"]');
      const input = dialog.querySelector("input#nf-scratch-title");
      const submit = [...dialog.querySelectorAll("button")].find((b) => b.textContent.includes("创建并打开"));
      return { value: input?.value || "", hasSubmit: Boolean(submit), named: Boolean(input) };
    })()`);
    check(
      "6b. 新建手写本先弹出命名确认对话框（带默认名称与创建按钮）",
      scratchDialog.found && scratchInfo.named && scratchInfo.value.startsWith("手写演算本") && scratchInfo.hasSubmit,
      JSON.stringify({ scratchDialog, scratchInfo }),
    );

    // 4b (P1-3 / 第④条): PC 1440×900 — no rendered text below 12px on the notes
    // home or the flashcards page; font sizes come from tokens (--text-meta), and
    // the coarse-pointer font override hack is gone from index.css.
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home at 1440");
    await enterCourseAll("1440");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(
      `document.body && document.body.innerText.includes("长笔记：泰勒公式") && document.querySelector('[data-testid="today-bar"]')`,
      "notes home at 1440",
    );
    await sleep(350);
    const smallTextAt1440 = async (label) =>
      evaluate(`(() => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const small = [];
        let node;
        while ((node = walker.nextNode())) {
          const text = (node.textContent || "").trim();
          if (!text) continue;
          const el = node.parentElement;
          if (!el) continue;
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (el.closest('[aria-hidden="true"]')) continue;
          const fs = parseFloat(cs.fontSize);
          if (fs < 11.95) small.push({ text: text.slice(0, 18), fs, cls: typeof el.className === "string" ? el.className.slice(0, 60) : "" });
        }
        const chip = document.querySelector(".chip");
        return {
          label: "${label}",
          count: small.length,
          sample: small.slice(0, 6),
          coarse: matchMedia("(pointer: coarse)").matches,
          metaVar: getComputedStyle(document.documentElement).getPropertyValue("--text-meta").trim(),
          chipPx: chip ? parseFloat(getComputedStyle(chip).fontSize) : null,
          metaPx: (() => { const el = document.querySelector(".text-meta"); return el ? parseFloat(getComputedStyle(el).fontSize) : null; })(),
          overflow: Math.max(document.documentElement.scrollWidth - window.innerWidth, document.body.scrollWidth - window.innerWidth),
        };
      })()`);
    const pcNotesSmall = await smallTextAt1440("notes");
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.includes("闪卡")); tab?.click(); })()`);
    await waitFor(`document.body.innerText.includes("闪卡工作区")`, "flashcards tab at 1440");
    await sleep(350);
    const pcCardsSmall = await smallTextAt1440("flashcards");
    check(
      "4b. PC 1440×900：笔记首页与闪卡页无小于 12px 的文字、无横向溢出，字号来自 --text-meta token（无粗指针兜底）",
      pcNotesSmall.count === 0 && pcCardsSmall.count === 0
        && pcNotesSmall.overflow <= 1 && pcCardsSmall.overflow <= 1
        && pcNotesSmall.coarse === false && pcNotesSmall.metaVar === "12px"
        && pcNotesSmall.metaPx === 12 && pcNotesSmall.chipPx === 12,
      JSON.stringify({ pcNotesSmall, pcCardsSmall }),
    );

    // 5a (P2-1 / 第⑤条): clicking anywhere on a note card opens the inline editor,
    // while icon buttons, tag chips and the delete confirm stay independent.
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`document.querySelector("#note-card-n2")`, "notes tab for card click");
    await sleep(200);
    const cardTitleClick = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      if (!card) return { ok: false };
      const cursor = getComputedStyle(card).cursor;
      card.querySelector("h3")?.click();
      return { ok: true, cursor };
    })()`);
    await sleep(150);
    const cardEditing = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const titleInput = card?.querySelector("form input");
      const submit = card ? [...card.querySelectorAll('button[type="submit"]')].find((b) => b.textContent.includes("保存修改")) : null;
      const cancel = card ? [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "取消") : null;
      const info = {
        hasForm: Boolean(titleInput && submit),
        title: titleInput?.value || "",
        cursorWhileEditing: card ? getComputedStyle(card).cursor : "",
      };
      cancel?.click();
      return info;
    })()`);
    await sleep(150);
    const cardTagClick = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const tagBtn = card ? [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "#高数") : null;
      tagBtn?.click();
      return { clicked: Boolean(tagBtn) };
    })()`);
    await sleep(150);
    const cardTagResult = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const filterBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "#高数" && !b.closest("#note-card-n2"));
      const active = filterBtn ? filterBtn.className.includes("bg-amber-400/25") : false;
      const tagBtn = card ? [...card.querySelectorAll("button")].find((b) => b.textContent.trim() === "#高数") : null;
      tagBtn?.click();
      return { hasForm: Boolean(card?.querySelector("form input")), filterActive: active };
    })()`);
    await sleep(150);
    const cardIconClick = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const editBtn = card?.querySelector('[aria-label="编辑笔记 短笔记：导数定义"]');
      editBtn?.click();
      return { clicked: Boolean(editBtn) };
    })()`);
    await sleep(150);
    const cardIconOpen = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const hasForm = Boolean(card?.querySelector("form input"));
      card?.querySelector('[aria-label="编辑笔记 短笔记：导数定义"]')?.click();
      return { hasForm };
    })()`);
    await sleep(150);
    const cardIconClosed = await evaluate(`!document.querySelector("#note-card-n2 form input")`);
    const cardDeleteClick = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const delBtn = card?.querySelector('[aria-label="删除笔记 短笔记：导数定义"]');
      delBtn?.click();
      return { clicked: Boolean(delBtn) };
    })()`);
    await sleep(150);
    const cardDeleteResult = await evaluate(`(() => {
      const card = document.querySelector("#note-card-n2");
      const confirmVisible = Boolean(card && card.innerText.includes("确认删除"));
      const hasForm = Boolean(card?.querySelector("form input"));
      card?.querySelector('[aria-label="删除笔记 短笔记：导数定义"]')?.click();
      return { confirmVisible, hasForm };
    })()`);
    check(
      "5a. 笔记卡片整卡可点：点标题进入编辑，图标/标签/删除确认互不误触",
      cardTitleClick.ok && cardTitleClick.cursor === "pointer"
        && cardEditing.hasForm && cardEditing.title === "短笔记：导数定义"
        && cardEditing.cursorWhileEditing !== "pointer"
        && cardTagClick.clicked && cardTagResult.filterActive && !cardTagResult.hasForm
        && cardIconClick.clicked && cardIconOpen.hasForm && cardIconClosed
        && cardDeleteClick.clicked && cardDeleteResult.confirmVisible && !cardDeleteResult.hasForm,
      JSON.stringify({ cardTitleClick, cardEditing, cardTagClick, cardTagResult, cardIconClick, cardIconOpen, cardIconClosed, cardDeleteClick, cardDeleteResult }),
    );

    // 5b (P1-1 / 第⑤条): AI assistant tab before any model is configured — input is
    // disabled, only two setup CTAs, example Q&A instead of a setup wall, and no
    // raw `==` cloze syntax exposed on quick-prompt labels.
    await evaluate(`(() => { const tab = [...document.querySelectorAll("nav button")].find((b) => b.textContent.trim() === "AI 助教"); tab?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="ai-unconfigured"]')`, "ai unconfigured state");
    await sleep(200);
    const aiUnconfigured = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const hero = document.querySelector('[data-testid="ai-unconfigured"]');
      const input = document.querySelector('input[aria-label="向 AI 助教提问"]');
      const sendBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "发送");
      const quick = [...document.querySelectorAll("button")].filter((b) => ["出 3 道自测题", "提炼挖空要点", "总结易错点"].includes(b.textContent.trim()));
      const text = section ? section.innerText : "";
      return {
        hero: Boolean(hero),
        heroText: hero ? hero.innerText.replace(/\\s+/g, " ") : "",
        examples: hero ? hero.querySelectorAll("li").length : 0,
        inputDisabled: Boolean(input && input.disabled),
        inputPlaceholder: input?.getAttribute("placeholder") || "",
        sendDisabled: Boolean(sendBtn && sendBtn.disabled),
        quickCount: quick.length,
        quickAllDisabled: quick.length === 3 && quick.every((b) => b.disabled),
        quickLabels: quick.map((b) => b.textContent.trim()),
        hasSetupWall: text.includes("三步开始使用") || text.includes("先完成上方配置") || text.includes("当前模型："),
        exposesClozeSyntax: text.includes("=="),
        hasNewConversation: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "新对话"),
      };
    })()`);
    check(
      "5b. AI 未配置态：输入框禁用、只留两个配置 CTA、3 条示例问答，快捷标签不暴露 == 语法",
      aiUnconfigured.hero && aiUnconfigured.examples === 3
        && aiUnconfigured.heroText.includes("一键配置本地 Ollama") && aiUnconfigured.heroText.includes("我有网关地址")
        && aiUnconfigured.inputDisabled && aiUnconfigured.inputPlaceholder.includes("配置模型后")
        && aiUnconfigured.sendDisabled && aiUnconfigured.quickCount === 3 && aiUnconfigured.quickAllDisabled
        && aiUnconfigured.quickLabels.includes("提炼挖空要点")
        && !aiUnconfigured.hasSetupWall && !aiUnconfigured.exposesClozeSyntax
        && !aiUnconfigured.hasNewConversation,
      JSON.stringify(aiUnconfigured),
    );

    // 5c: the two CTAs prefill the form; saving switches to the normal ready state.
    await evaluate(`document.querySelector('[data-testid="ai-setup-ollama"]')?.click()`);
    await sleep(200);
    const aiPresetOllama = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const inputs = [...section.querySelectorAll("form input")];
      const byPlaceholder = (p) => inputs.find((i) => (i.getAttribute("placeholder") || "").includes(p));
      return {
        name: byPlaceholder("配置名称")?.value || "",
        model: byPlaceholder("模型名")?.value || "",
        baseUrl: byPlaceholder("Base URL")?.value || "",
        hint: section.innerText.includes("已填入本地 Ollama 默认配置"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="ai-setup-gateway"]')?.click()`);
    await sleep(150);
    const aiPresetGateway = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const inputs = [...section.querySelectorAll("form input")];
      const byPlaceholder = (p) => inputs.find((i) => (i.getAttribute("placeholder") || "").includes(p));
      return {
        name: byPlaceholder("配置名称")?.value || "",
        baseUrl: byPlaceholder("Base URL")?.value || "",
        hint: section.innerText.includes("已填入网关示例"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="ai-setup-ollama"]')?.click()`);
    await sleep(150);
    const aiSaveClick = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const saveBtn = [...section.querySelectorAll("form button")].find((b) => b.textContent.trim() === "保存配置");
      saveBtn?.click();
      return { clicked: Boolean(saveBtn) };
    })()`);
    await waitFor(`!document.querySelector('[data-testid="ai-unconfigured"]')`, "ai configured state");
    await sleep(250);
    const aiConfigured = await evaluate(`(() => {
      const section = document.querySelector("section[aria-labelledby='ai-heading']");
      const input = document.querySelector('input[aria-label="向 AI 助教提问"]');
      const sendBtn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "发送");
      const quick = [...document.querySelectorAll("button")].filter((b) => ["出 3 道自测题", "提炼挖空要点", "总结易错点"].includes(b.textContent.trim()));
      const select = section?.querySelector("select");
      const text = section ? section.innerText : "";
      return {
        inputDisabled: Boolean(input && input.disabled),
        inputPlaceholder: input?.getAttribute("placeholder") || "",
        sendDisabledWhenEmpty: Boolean(sendBtn && sendBtn.disabled),
        quickEnabled: quick.length === 3 && quick.every((b) => !b.disabled),
        modelText: select ? select.options[select.selectedIndex]?.textContent || "" : "",
        hasConfigBtn: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "配置模型 / 网关"),
        hasNewConversation: [...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "新对话"),
        hasModelBar: text.includes("当前模型：") && text.includes("测试连通性"),
        callsSaved: window.__qaCalls.includes("save_ai_provider"),
      };
    })()`);
    check(
      "5c. AI 配置流程：两个 CTA 预填表单，保存后输入框恢复可用并显示当前模型",
      aiPresetOllama.name === "本地 Ollama" && aiPresetOllama.model === "qwen2.5:7b"
        && aiPresetOllama.baseUrl === "http://localhost:11434/v1" && aiPresetOllama.hint
        && aiPresetGateway.name === "订阅兼容网关" && aiPresetGateway.baseUrl === "http://localhost:8080/v1" && aiPresetGateway.hint
        && aiSaveClick.clicked
        && !aiConfigured.inputDisabled && aiConfigured.inputPlaceholder.includes("例如")
        && aiConfigured.sendDisabledWhenEmpty && aiConfigured.quickEnabled
        && aiConfigured.modelText.includes("本地 Ollama") && aiConfigured.modelText.includes("qwen2.5:7b")
        && aiConfigured.hasConfigBtn && aiConfigured.hasNewConversation && aiConfigured.hasModelBar
        && aiConfigured.callsSaved,
      JSON.stringify({ aiPresetOllama, aiPresetGateway, aiSaveClick, aiConfigured }),
    );

    // SG-04: Ctrl+K 检索的「其他命中」——闪卡 / 摘录 / 文档 / 批注，点击跳到对应工作区。
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(`document.querySelector('#note-search-input')`, "note search input");
    await evaluate(`(() => {
      const input = document.querySelector('#note-search-input');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '泰勒');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="search-extra-hits"]')`, "workspace extra hits");
    const extra = await evaluate(`(() => {
      const box = document.querySelector('[data-testid="search-extra-hits"]');
      return {
        text: (box?.innerText || "").replace(/\\s+/g, " ").trim(),
        hasFlashcard: Boolean(box?.querySelector('[data-testid="search-extra-flashcard"]')),
      };
    })()`);
    check(
      "8a. 全库检索「其他命中」：闪卡 / 摘录 / 文档 / 批注，带类型与课程标签",
      extra.hasFlashcard && extra.text.includes("其他命中") && extra.text.includes("闪卡")
        && extra.text.includes("高等数学") && extra.text.includes("泰勒公式的展开点"),
      JSON.stringify(extra),
    );
    await evaluate(`document.querySelector('[data-testid="search-extra-flashcard"]')?.click()`);
    await sleep(450);
    const jumped = await evaluate(`(() => {
      const nav = document.querySelector('nav[aria-label="主工作区切换"]');
      const active = nav ? [...nav.querySelectorAll('button')].find((b) => b.getAttribute("aria-current") === "page") : null;
      return { active: active ? active.textContent.trim() : "", query: document.querySelector('#note-search-input')?.value ?? "gone" };
    })()`);
    check(
      "8b. 点「其他命中」里的闪卡：切到闪卡工作区并清空搜索框",
      jumped.active.startsWith("闪卡") && (jumped.query === "gone" || jumped.query === ""),
      JSON.stringify(jumped),
    );
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await sleep(300);

    // SG-06: deadline checklist on the notes home (mock has one overdue + one due in 2 days).
    await waitFor(`document.querySelector('[data-testid="deadline-strip"]')`, "deadline strip");
    await waitFor(`document.querySelectorAll('[data-testid="deadline-item"]').length === 2`, "deadline rows");
    const deadlineBoot = await evaluate(`(() => {
      const strip = document.querySelector('[data-testid="deadline-strip"]');
      const items = [...strip.querySelectorAll('[data-testid="deadline-item"]')];
      return {
        count: items.length,
        text: strip.innerText.replace(/\\s+/g, " ").trim(),
        firstBadge: items[0]?.querySelector('[data-testid="deadline-badge"]')?.textContent.trim() || "",
        secondBadge: items[1]?.querySelector('[data-testid="deadline-badge"]')?.textContent.trim() || "",
      };
    })()`);
    check(
      "SG-06 首页截止事项条：逾期标红、3 天内标黄并显示相对文案",
      deadlineBoot.count === 2 && deadlineBoot.text.includes("课程设计") && deadlineBoot.text.includes("第三章习题")
        && deadlineBoot.firstBadge === "已逾期 1 天" && deadlineBoot.secondBadge === "2 天后截止",
      JSON.stringify(deadlineBoot),
    );

    await evaluate(`document.querySelector('[data-testid="deadline-add-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="deadline-form"]')`, "deadline form");
    const futureDate = await evaluate(`(() => { const d = new Date(); d.setDate(d.getDate() + 5); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); })()`);
    await evaluate(`(() => {
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="deadline-title-input"]'), "期中考试");
      setValue(document.querySelector('[data-testid="deadline-date-input"]'), ${JSON.stringify(futureDate)});
      setValue(document.querySelector('[data-testid="deadline-course-select"]'), "c1");
    })()`);
    await sleep(80);
    await evaluate(`document.querySelector('[data-testid="deadline-submit"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("期中考试"))`, "new deadline row");
    const deadlineAdded = await evaluate(`(() => {
      const item = window.__qaState.deadlines.find((d) => d.title === "期中考试");
      const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("期中考试"));
      return { saved: Boolean(item), courseId: item?.courseId || "", dueDate: item?.dueDate || "", badge: row?.querySelector('[data-testid="deadline-badge"]')?.textContent.trim() || "" };
    })()`);
    check(
      "SG-06 新增截止事项：标题 / 课程 / 日期落库并显示「5 天后」",
      deadlineAdded.saved && deadlineAdded.courseId === "c1" && deadlineAdded.dueDate === futureDate && deadlineAdded.badge === "5 天后",
      JSON.stringify(deadlineAdded),
    );

    await evaluate(`(() => { const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("第三章习题")); row?.querySelector('[data-testid="deadline-toggle"]')?.click(); })()`);
    await waitFor(`![...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("第三章习题"))`, "done deadline hidden from open list");
    const deadlineDone = await evaluate(`(() => {
      const strip = document.querySelector('[data-testid="deadline-strip"]');
      const item = window.__qaState.deadlines.find((d) => d.id === "dl1");
      return { done: Boolean(item?.done), text: strip.innerText.replace(/\\s+/g, " ") };
    })()`);
    check(
      "SG-06 勾选完成后从未完成列表移除并出现「已完成」入口",
      deadlineDone.done && deadlineDone.text.includes("已完成 (1)"),
      JSON.stringify(deadlineDone),
    );

    await evaluate(`(() => { const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("期中考试")); row?.querySelector('[data-testid="deadline-delete"]')?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="deadline-delete-confirm"]')`, "deadline delete confirm");
    await evaluate(`document.querySelector('[data-testid="deadline-delete-confirm"]')?.click()`);
    await waitFor(`![...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("期中考试"))`, "deadline removed");
    const deadlineDeleted = await evaluate(`window.__qaState.deadlines.some((d) => d.title === "期中考试")`);
    check("SG-06 二次确认后删除截止事项", deadlineDeleted === false, String(deadlineDeleted));

    // v1.1.1 双击删除键快捷删除：第一次点击点亮确认态，2 秒内再点同一个删除按钮直接删除。
    await evaluate(`document.querySelector('[data-testid="deadline-add-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="deadline-form"]')`, "deadline form for double delete");
    await evaluate(`(() => {
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="deadline-title-input"]'), "双击删除测试");
      setValue(document.querySelector('[data-testid="deadline-date-input"]'), ${JSON.stringify(futureDate)});
    })()`);
    await sleep(80);
    await evaluate(`document.querySelector('[data-testid="deadline-submit"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("双击删除测试"))`, "double-click deadline row");
    await evaluate(`(() => { const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("双击删除测试")); row?.querySelector('[data-testid="deadline-delete"]')?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="deadline-delete-confirm"]')`, "first click arms deadline delete");
    const doubleClickArmed = await evaluate(`(() => {
      const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("双击删除测试"));
      const del = row?.querySelector('[data-testid="deadline-delete"]');
      return {
        stillThere: Boolean(row),
        hasConfirm: Boolean(row?.querySelector('[data-testid="deadline-delete-confirm"]')),
        expanded: del?.getAttribute("aria-expanded") || "",
        title: del?.getAttribute("title") || "",
      };
    })()`);
    await evaluate(`(() => { const row = [...document.querySelectorAll('[data-testid="deadline-item"]')].find((el) => el.innerText.includes("双击删除测试")); row?.querySelector('[data-testid="deadline-delete"]')?.click(); })()`);
    await waitFor(`![...document.querySelectorAll('[data-testid="deadline-item"]')].some((el) => el.innerText.includes("双击删除测试"))`, "deadline removed by second click");
    const doubleClickDone = await evaluate(`({
      removed: !window.__qaState.deadlines.some((d) => d.title === "双击删除测试"),
      confirmGone: !document.querySelector('[data-testid="deadline-delete-confirm"]'),
      toast: [...document.querySelectorAll('[role="status"]')].some((el) => el.textContent.includes("截止事项")),
    })`);
    check(
      "v1.1.1 双击删除键：首击点亮确认态（不删除），2 秒内再点同一按钮直接删除并保留提示",
      doubleClickArmed.stillThere && doubleClickArmed.hasConfirm && doubleClickArmed.expanded === "true"
        && doubleClickArmed.title.includes("再点一次直接删除")
        && doubleClickDone.removed && doubleClickDone.confirmGone,
      JSON.stringify({ doubleClickArmed, doubleClickDone }),
    );

    // SG-05 + SG-07: mistake note with 错因 tag → 只看未掌握 → 生成闪卡.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "写笔记"); btn?.click(); })()`);
    await waitFor(`document.querySelector('#create-note-form')`, "create note form");
    await evaluate(`(() => {
      const form = document.querySelector('#create-note-form');
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      const inputs = [...form.querySelectorAll("input")];
      setValue(inputs[0], "错题：矩阵的秩求错");
      setValue(form.querySelector("textarea"), "把行阶梯形的非零行数数错了，正确做法是先做初等行变换再数非零行。");
      setValue(form.querySelectorAll("select")[1], "mistake");
    })()`);
    await waitFor(`document.querySelector('[data-testid="mistake-reason-picker"]')`, "mistake reason picker");
    await evaluate(`document.querySelector('[data-testid="mistake-reason-计算失误"]')?.click()`);
    await sleep(80);
    await evaluate(`document.querySelector('#create-note-form button[type="submit"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('article')].some((el) => el.innerText.includes("错题：矩阵的秩求错"))`, "mistake note card");
    const mistakeCard = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => n.title === "错题：矩阵的秩求错");
      const card = [...document.querySelectorAll("article")].find((el) => el.innerText.includes("错题：矩阵的秩求错"));
      const mastery = card?.querySelector('[data-testid="mistake-mastery"]');
      return { id: note?.id || "", tags: note?.tags || [], text: (card?.innerText || "").replace(/\\s+/g, " "), mastery: mastery?.textContent.trim() || "", state: mastery?.getAttribute("data-state") || "" };
    })()`);
    check(
      "SG-05 错题笔记：保存错因标签，卡片显示「错因：计算失误」与「未掌握 · 尚无闪卡」",
      mistakeCard.id && mistakeCard.tags.includes("错因：计算失误") && mistakeCard.text.includes("错因：计算失误")
        && mistakeCard.mastery.includes("未掌握 · 尚无闪卡") && mistakeCard.state === "none",
      JSON.stringify(mistakeCard),
    );

    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("错题 (")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="mistake-unmastered-toggle"]')`, "unmastered toggle");
    await evaluate(`document.querySelector('[data-testid="mistake-unmastered-toggle"]')?.click()`);
    await sleep(120);
    const mistakeFilter = await evaluate(`(() => {
      const toggle = document.querySelector('[data-testid="mistake-unmastered-toggle"]');
      return {
        pressed: toggle?.getAttribute("aria-pressed") || "",
        label: toggle?.textContent.trim() || "",
        visible: [...document.querySelectorAll('article')].some((el) => el.innerText.includes("错题：矩阵的秩求错")),
      };
    })()`);
    check(
      "SG-05 「错题」筛选下可切「只看未掌握 (1)」，未掌握错题保持可见",
      mistakeFilter.pressed === "true" && mistakeFilter.label.includes("只看未掌握 (1)") && mistakeFilter.visible,
      JSON.stringify(mistakeFilter),
    );

    await evaluate(`document.querySelector('[data-testid="note-to-flashcard-${mistakeCard.id}"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="flashcard-draft-dialog"]')`, "flashcard draft dialog");
    const noteDraft = await evaluate(`(() => ({
      front: document.querySelector('[data-testid="flashcard-draft-front"]')?.value || "",
      back: document.querySelector('[data-testid="flashcard-draft-back"]')?.value || "",
      source: document.querySelector('[data-testid="flashcard-draft-dialog"]')?.innerText.includes("笔记《错题：矩阵的秩求错》") || false,
    }))()`);
    check(
      "SG-07 笔记生成闪卡：预览弹窗默认正面为标题、背面为正文",
      noteDraft.front === "错题：矩阵的秩求错" && noteDraft.back.includes("正确做法是先做初等行变换") && noteDraft.source,
      JSON.stringify(noteDraft),
    );
    await evaluate(`document.querySelector('[data-testid="flashcard-draft-save"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="flashcard-draft-dialog"]')`, "draft dialog closed");
    await waitFor(`(() => { const card = [...document.querySelectorAll("article")].find((el) => el.innerText.includes("错题：矩阵的秩求错")); return card?.querySelector('[data-testid="mistake-mastery"]')?.getAttribute("data-state") === "learning"; })()`, "mistake mastery refreshed");
    const noteToCard = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => n.title === "错题：矩阵的秩求错");
      const card = window.__qaState.flashcards.find((c) => c.noteId === note?.id);
      const mastery = [...document.querySelectorAll("article")].find((el) => el.innerText.includes("错题：矩阵的秩求错"))?.querySelector('[data-testid="mistake-mastery"]');
      return { cardExists: Boolean(card), sourceType: card?.sourceType || "", front: card?.frontMd || "", mastery: mastery?.textContent.trim() || "" };
    })()`);
    check(
      "SG-07 笔记生成闪卡：保存后落库（noteId 关联、manual），错题掌握状态变为「复习中 1 张」",
      noteToCard.cardExists && noteToCard.sourceType === "manual" && noteToCard.front === "错题：矩阵的秩求错"
        && noteToCard.mastery.includes("未掌握 · 复习中 1 张"),
      JSON.stringify(noteToCard),
    );

    // v1.3 Batch 2: structured mistake note → cover solution → reveal → FSRS rating.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "写笔记"); btn?.click(); })()`);
    await waitFor(`document.querySelector('#create-note-form')`, "create note form for structured mistake");
    await evaluate(`(() => {
      const form = document.querySelector('#create-note-form');
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      const inputs = [...form.querySelectorAll("input")];
      setValue(inputs[0], "错题：极限未定式");
      setValue(form.querySelector("textarea"), "## 题干\\n\\n求极限：当 x 趋近 0 时，sin x / x 的极限是多少？\\n\\n## 解析\\n\\n用等价无穷小：sin x ~ x，所以极限为 1。");
      setValue(form.querySelectorAll("select")[1], "mistake");
    })()`);
    await waitFor(`document.querySelector('[data-testid="mistake-reason-picker"]')`, "mistake reason picker for structured note");
    await evaluate(`document.querySelector('[data-testid="mistake-reason-概念不清"]')?.click()`);
    await sleep(80);
    await evaluate(`document.querySelector('#create-note-form button[type="submit"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('article')].some((el) => el.innerText.includes("错题：极限未定式"))`, "structured mistake note card");
    const structuredMistake = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => n.title === "错题：极限未定式");
      return { id: note?.id || "", contentMd: note?.contentMd || "", tags: note?.tags || [] };
    })()`);

    const practiceEntry = await evaluate(`(() => {
      const practice = document.querySelector('[data-testid="mistake-practice-open"]');
      const print = document.querySelector('[data-testid="mistake-print-open"]');
      return { practiceText: practice?.textContent?.trim() || "", hasPrint: Boolean(print) };
    })()`);
    check(
      "v1.3 错题重刷入口：存在错题时顶部显示「错题重刷 (N)」与「导出错题卷」",
      practiceEntry.practiceText.includes("错题重刷 (2)") && practiceEntry.hasPrint,
      JSON.stringify(practiceEntry),
    );

    await evaluate(`document.querySelector('[data-testid="mistake-practice-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="mistake-practice-modal"]')`, "mistake practice modal");
    const practiceStage1 = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      const text = modal?.innerText || "";
      return {
        progress: document.querySelector('[data-testid="mistake-practice-progress"]')?.textContent?.trim() || "",
        course: document.querySelector('[data-testid="mistake-practice-course"]')?.textContent?.trim() || "",
        reason: modal?.querySelector('[data-testid="mistake-practice-reason"]')?.textContent?.trim() || "",
        mastery: document.querySelector('[data-testid="mistake-practice-mastery"]')?.textContent?.trim() || "",
        hasStem: text.includes("求极限：当 x 趋近 0 时"),
        hidesSolution: !text.includes("等价无穷小：sin x ~ x"),
        hasReveal: Boolean(document.querySelector('[data-testid="mistake-reveal-btn"]')),
      };
    })()`);
    check(
      "v1.3 错题重刷阶段 1：遮盖解析只渲染题干，顶部展示进度 / 课程 / 错因 / 掌握状态",
      practiceStage1.progress.includes("第 1 / 2 题") && practiceStage1.course === "高等数学"
        && practiceStage1.reason.includes("错因：概念不清") && practiceStage1.mastery.includes("尚无闪卡")
        && practiceStage1.hasStem && practiceStage1.hidesSolution && practiceStage1.hasReveal,
      JSON.stringify(practiceStage1),
    );

    await evaluate(`document.querySelector('[data-testid="mistake-draft-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="mistake-draft-input"]')`, "mistake draft textarea");
    await evaluate(`(() => {
      const area = document.querySelector('[data-testid="mistake-draft-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(area, "用重要极限或等价无穷小");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }))`);
    await waitFor(`document.querySelector('[data-testid="mistake-practice-solution"]')`, "solution revealed by Space");
    const practiceStage2 = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      return {
        solution: document.querySelector('[data-testid="mistake-solution-body"]')?.innerText || "",
        ratingButtons: modal?.querySelectorAll('[data-testid^="mistake-rate-"]').length || 0,
        draftKept: modal?.querySelector('[data-testid="mistake-draft-input"]')?.value || "",
      };
    })()`);
    check(
      "v1.3 错题重刷阶段 2：Space 揭晓解析，展示 1–4 评分按钮且保留自测草稿",
      practiceStage2.solution.includes("等价无穷小") && practiceStage2.ratingButtons === 4
        && practiceStage2.draftKept === "用重要极限或等价无穷小",
      JSON.stringify(practiceStage2),
    );

    await evaluate(`document.querySelector('[data-testid="mistake-rate-3"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="mistake-practice-progress"]')?.textContent || "").includes("第 2 / 2 题")`, "advance to second mistake after rating");
    const autoCard = await evaluate(`(() => {
      const cards = window.__qaState.flashcards.filter((c) => c.noteId === ${JSON.stringify(structuredMistake.id)});
      return { count: cards.length, state: cards[0]?.state ?? -1, reps: cards[0]?.reps ?? 0, back: cards[0]?.backMd || "" };
    })()`);
    check(
      "v1.3 错题重刷评分：无关联闪卡时自动建卡（noteId 关联）并立即写入 FSRS 调度",
      autoCard.count === 1 && autoCard.state === 2 && autoCard.reps >= 1 && autoCard.back.includes("等价无穷小"),
      JSON.stringify(autoCard),
    );

    await evaluate(`document.querySelector('[data-testid="mistake-reveal-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="mistake-supplement-input"]')`, "supplement input for empty solution");
    const emptySolutionUi = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      return {
        hasInput: Boolean(modal?.querySelector('[data-testid="mistake-supplement-input"]')),
        hasSave: Boolean(modal?.querySelector('[data-testid="mistake-supplement-save"]')),
      };
    })()`);
    check(
      "v1.3 错题重刷：解析为空时提供行内「补充解析」输入框与保存按钮",
      emptySolutionUi.hasInput && emptySolutionUi.hasSave,
      JSON.stringify(emptySolutionUi),
    );
    await evaluate(`document.querySelector('[data-testid="mistake-rate-4"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="mistake-practice-summary"]')`, "mistake practice summary");
    const practiceSummary = await evaluate(`(() => {
      const modal = document.querySelector('[data-testid="mistake-practice-modal"]');
      return {
        count: document.querySelector('[data-testid="mistake-practice-count"]')?.textContent?.trim() || "",
        improved: document.querySelector('[data-testid="mistake-practice-improved"]')?.textContent?.replace(/\\s+/g, " ").trim() || "",
        text: modal?.innerText || "",
      };
    })()`);
    check(
      "v1.3 错题重刷总结：展示刷题数 / 掌握提升与返回按钮",
      practiceSummary.count === "2 / 2" && practiceSummary.improved.includes("+")
        && practiceSummary.improved.includes("已掌握") && practiceSummary.text.includes("返回错题本"),
      JSON.stringify(practiceSummary),
    );
    await evaluate(`document.querySelector('[data-testid="mistake-practice-done"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="mistake-practice-modal"]')`, "practice modal closed");

    // v1.3 Batch 2: print mode tabs — 纯题干卷（带答题留白） / 答案解析卷 / 完整笔记.
    await evaluate(`document.querySelector('[data-testid="mistake-unmastered-toggle"]')?.click()`);
    await sleep(120);
    await evaluate(`document.querySelector('[data-testid="mistake-print-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="note-print-modal"]')`, "mistake print modal");
    const printStem = await evaluate(`(() => {
      const sheet = document.querySelector('.nf-print-sheet');
      const text = sheet?.innerText || "";
      const boxes = [...document.querySelectorAll('[data-testid^="print-answer-box-"]')];
      return {
        hasTabs: Boolean(document.querySelector('[data-testid="print-mode-tabs"]')),
        stemPressed: document.querySelector('[data-testid="print-mode-stem"]')?.getAttribute("aria-pressed") || "",
        boxes: boxes.length,
        boxClass: boxes[0]?.className || "",
        hasStem: text.includes("求极限：当 x 趋近 0 时"),
        hidesSolution: !text.includes("等价无穷小：sin x ~ x"),
      };
    })()`);
    check(
      "v1.3 错题卷打印：纯题干卷仅输出题干并附带 min-h-[140px] 答题留白框",
      printStem.hasTabs && printStem.stemPressed === "true" && printStem.boxes >= 2
        && printStem.boxClass.includes("min-h-[140px]") && printStem.hasStem && printStem.hidesSolution,
      JSON.stringify(printStem),
    );
    await evaluate(`document.querySelector('[data-testid="print-mode-solution"]')?.click()`);
    await waitFor(`(document.querySelector('.nf-print-sheet')?.innerText || "").includes("等价无穷小：sin x ~ x")`, "solution print mode rendered");
    const printSolution = await evaluate(`(() => {
      const text = document.querySelector('.nf-print-sheet')?.innerText || "";
      return {
        pressed: document.querySelector('[data-testid="print-mode-solution"]')?.getAttribute("aria-pressed") || "",
        hasSolution: text.includes("等价无穷小：sin x ~ x"),
        hasNoSolution: text.includes("暂无解析"),
        hidesStem: !text.includes("求极限：当 x 趋近 0 时"),
      };
    })()`);
    check(
      "v1.3 错题卷打印：答案解析卷按题号输出解析，无解析显示「暂无解析」",
      printSolution.pressed === "true" && printSolution.hasSolution && printSolution.hasNoSolution && printSolution.hidesStem,
      JSON.stringify(printSolution),
    );
    await evaluate(`document.querySelector('[data-testid="print-mode-full"]')?.click()`);
    await sleep(120);
    const printFull = await evaluate(`(() => {
      const text = document.querySelector('.nf-print-sheet')?.innerText || "";
      return {
        pressed: document.querySelector('[data-testid="print-mode-full"]')?.getAttribute("aria-pressed") || "",
        hasStem: text.includes("求极限：当 x 趋近 0 时"),
        hasSolution: text.includes("等价无穷小：sin x ~ x"),
      };
    })()`);
    check(
      "v1.3 错题卷打印：可切回「完整笔记」模式恢复题干 + 解析同页输出",
      printFull.pressed === "true" && printFull.hasStem && printFull.hasSolution,
      JSON.stringify(printFull),
    );
    await evaluate(`document.querySelector('button[aria-label="关闭打印预览"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="note-print-modal"]')`, "mistake print modal closed");

    // SG-07: excerpt → flashcard from the document excerpt dialog.
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("阅读")); tab?.click(); })()`);
    await waitFor(`document.querySelector('button[aria-label="查看摘录 线代讲义"]')`, "document excerpt button");
    await evaluate(`document.querySelector('button[aria-label="查看摘录 线代讲义"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="excerpt-to-flashcard-e1"]')`, "excerpt flashcard button");
    await evaluate(`document.querySelector('[data-testid="excerpt-to-flashcard-e1"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="flashcard-draft-dialog"]')`, "excerpt draft dialog");
    const excerptDraft = await evaluate(`(() => ({
      front: document.querySelector('[data-testid="flashcard-draft-front"]')?.value || "",
      back: document.querySelector('[data-testid="flashcard-draft-back"]')?.value || "",
      source: document.querySelector('[data-testid="flashcard-draft-dialog"]')?.innerText.includes("摘录 · 线代讲义 · 第 9 页") || false,
    }))()`);
    check(
      "SG-07 摘录生成闪卡：默认正面取首句、背面为完整摘录并标注来源",
      excerptDraft.front === "由复合映射的定义可知，线性变换是特殊的线性映射。"
        && excerptDraft.back.includes("后面还有更多说明。") && excerptDraft.source,
      JSON.stringify(excerptDraft),
    );
    await evaluate(`document.querySelector('[data-testid="flashcard-draft-save"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="flashcard-draft-dialog"]')`, "excerpt draft closed");
    const excerptToCard = await evaluate(`(() => {
      const card = window.__qaState.flashcards.find((c) => c.excerptId === "e1");
      return { exists: Boolean(card), sourceType: card?.sourceType || "", back: card?.backMd || "" };
    })()`);
    check(
      "SG-07 摘录生成闪卡：保存后落库（excerptId 关联、source_type=excerpt）",
      excerptToCard.exists && excerptToCard.sourceType === "excerpt" && excerptToCard.back.includes("线性变换是特殊的线性映射"),
      JSON.stringify(excerptToCard),
    );
    await evaluate(`document.querySelector('[data-testid="excerpt-dialog-close"]')?.click()`);
    await sleep(150);

    // SG-09: dark mode toggle (top bar + settings preference), persisted to localStorage.
    await evaluate(`document.querySelector('[data-testid="theme-toggle"]')?.click()`);
    await sleep(150);
    const darkOn = await evaluate(`({
      dark: document.documentElement.classList.contains("dark"),
      stored: localStorage.getItem("noteforge:theme"),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      textColor: getComputedStyle(document.body).color,
    })`);
    check(
      "SG-09 顶栏主题按钮切到深色：html.dark 生效、配色翻转并写入本地偏好",
      darkOn.dark && darkOn.stored === "dark" && darkOn.bodyBg === "rgb(20, 28, 43)" && darkOn.textColor === "rgb(242, 246, 251)",
      JSON.stringify(darkOn),
    );

    // SG-08: enable reminder in 设置 → 偏好, set 00:00 so it is already due, banner appears; dismiss hides it.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置"); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-preferences"]')`, "preferences tab");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="theme-panel"]')`, "theme panel");
    const prefUi = await evaluate(`(() => {
      const dialog = document.querySelector('[role="dialog"][aria-modal="true"]');
      return {
        darkPressed: dialog?.querySelector('[data-testid="theme-mode-dark"]')?.getAttribute("aria-pressed") || "",
        hasReminder: Boolean(dialog?.querySelector('[data-testid="reminder-panel"]')),
        reminderChecked: dialog?.querySelector('[data-testid="reminder-enabled"]')?.checked ?? null,
      };
    })()`);
    check(
      "SG-09/SG-08 设置 → 偏好：深色选项处于选中态，含每日复习提醒面板",
      prefUi.darkPressed === "true" && prefUi.hasReminder && prefUi.reminderChecked === false,
      JSON.stringify(prefUi),
    );

    // v1.1.1 全局字号：设置 → 偏好 三档切换，写入 localStorage 与 html[data-font-scale]，
    // 切换后仍满足 ≥12px 与无横向溢出。
    const fontScaleUi = await evaluate(`(() => {
      const panel = document.querySelector("#settings-panel-preferences");
      const btns = ["standard", "large", "xlarge"].map((key) => panel?.querySelector('[data-testid="font-scale-' + key + '"]'));
      const labels = btns.map((b) => (b?.innerText || "").trim());
      const snapshot = () => {
        const root = document.documentElement;
        const meta = document.querySelector("#settings-panel-preferences .text-meta") || document.querySelector(".text-meta");
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let small = 0;
        let node;
        while ((node = walker.nextNode())) {
          const text = (node.textContent || "").trim();
          if (!text) continue;
          const el = node.parentElement;
          if (!el) continue;
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (el.closest('[aria-hidden="true"]')) continue;
          if (parseFloat(cs.fontSize) < 11.95) small += 1;
        }
        return {
          attr: root.dataset.fontScale || "",
          stored: localStorage.getItem("noteforge:font-scale"),
          metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
          metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
          overflow: Math.max(root.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
          small,
        };
      };
      const result = {
        labels,
        hasGroup: Boolean(panel?.querySelector('[role="group"][aria-labelledby="settings-font-scale-heading"]')),
        initialPressed: btns[0]?.getAttribute("aria-pressed") || "",
        initial: snapshot(),
      };
      btns[1]?.click();
      return result;
    })()`);
    await sleep(180);
    const fontLarge = await evaluate(`(() => {
      const root = document.documentElement;
      const meta = document.querySelector("#settings-panel-preferences .text-meta") || document.querySelector(".text-meta");
      return {
        attr: root.dataset.fontScale || "",
        stored: localStorage.getItem("noteforge:font-scale"),
        metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
        metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
        pressed: document.querySelector('[data-testid="font-scale-large"]')?.getAttribute("aria-pressed") || "",
        overflow: Math.max(root.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="font-scale-xlarge"]')?.click()`);
    await sleep(180);
    const fontXlarge = await evaluate(`(() => {
      const root = document.documentElement;
      const meta = document.querySelector("#settings-panel-preferences .text-meta") || document.querySelector(".text-meta");
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let small = 0;
      let node;
      while ((node = walker.nextNode())) {
        const text = (node.textContent || "").trim();
        if (!text) continue;
        const el = node.parentElement;
        if (!el) continue;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (el.closest('[aria-hidden="true"]')) continue;
        if (parseFloat(cs.fontSize) < 11.95) small += 1;
      }
      return {
        attr: root.dataset.fontScale || "",
        stored: localStorage.getItem("noteforge:font-scale"),
        metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
        metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
        overflow: Math.max(root.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
        small,
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="font-scale-standard"]')?.click()`);
    await sleep(180);
    const fontBack = await evaluate(`(() => {
      const root = document.documentElement;
      const meta = document.querySelector("#settings-panel-preferences .text-meta") || document.querySelector(".text-meta");
      return {
        attr: root.dataset.fontScale || "",
        stored: localStorage.getItem("noteforge:font-scale"),
        metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
        metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
      };
    })()`);
    check(
      "v1.1.1 全局字号：设置 → 偏好 标准 / 偏大 / 超大切换生效并持久化，768 无横向溢出且文字仍 ≥12px",
      JSON.stringify(fontScaleUi.labels) === JSON.stringify(["标准", "偏大", "超大"])
        && fontScaleUi.hasGroup && fontScaleUi.initialPressed === "true"
        && fontScaleUi.initial.attr === "standard" && fontScaleUi.initial.metaVar === "12px" && fontScaleUi.initial.metaPx === 12
        && fontLarge.attr === "large" && fontLarge.stored === "large" && fontLarge.metaVar === "13px" && fontLarge.metaPx === 13
        && fontLarge.pressed === "true" && fontLarge.overflow <= 1
        && fontXlarge.attr === "xlarge" && fontXlarge.stored === "xlarge" && fontXlarge.metaVar === "15px"
        && fontXlarge.metaPx === 15 && fontXlarge.overflow <= 1 && fontXlarge.small === 0
        && fontBack.attr === "standard" && fontBack.stored === "standard" && fontBack.metaVar === "12px" && fontBack.metaPx === 12,
      JSON.stringify({ fontScaleUi, fontLarge, fontXlarge, fontBack }),
    );
    await evaluate(`(() => {
      const box = document.querySelector('[data-testid="reminder-enabled"]');
      box?.click();
      const time = document.querySelector('[data-testid="reminder-time"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(time, "00:00");
      time.dispatchEvent(new Event("input", { bubbles: true }));
      time.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await sleep(200);
    const reminderStored = await evaluate(`localStorage.getItem("noteforge:reminder")`);
    await evaluate(`(() => { const dialog = document.querySelector('[role="dialog"][aria-modal="true"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="reminder-banner"]')`, "reminder banner");
    const reminderUi = await evaluate(`(() => {
      const banner = document.querySelector('[data-testid="reminder-banner"]');
      return { text: (banner?.innerText || "").replace(/\\s+/g, " ").trim(), hasStart: Boolean(banner?.querySelector('[data-testid="reminder-start"]')), hasDismiss: Boolean(banner?.querySelector('[data-testid="reminder-dismiss"]')) };
    })()`);
    check(
      "SG-08 到点且今日计划未完成：顶部出现提醒条（剩余张数 + 去复习 / 今天不再提醒）",
      Boolean(reminderStored && reminderStored.includes("00:00")) && reminderUi.text.includes("到复习时间了") && reminderUi.text.includes("没完成")
        && reminderUi.hasStart && reminderUi.hasDismiss,
      JSON.stringify({ reminderStored, reminderUi }),
    );
    await evaluate(`document.querySelector('[data-testid="reminder-dismiss"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reminder-banner"]')`, "reminder banner dismissed");
    const dismissed = await evaluate(`(() => { const d = new Date(); const key = "noteforge:reminder-dismissed:" + d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); return localStorage.getItem(key); })()`);
    check("SG-08 点「今天不再提醒」后提醒条消失并只忽略当天", dismissed === "1", String(dismissed));

    // Back to light theme via settings preference.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置"); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-preferences"]')`, "preferences tab reopen");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="theme-mode-light"]')`, "light option");
    await evaluate(`document.querySelector('[data-testid="theme-mode-light"]')?.click()`);
    await sleep(150);
    const lightBack = await evaluate(`({ dark: document.documentElement.classList.contains("dark"), stored: localStorage.getItem("noteforge:theme") })`);
    check("SG-09 设置里切回浅色：html.dark 移除并持久化 light", lightBack.dark === false && lightBack.stored === "light", JSON.stringify(lightBack));

    // v1.1.1 新手引导可从 设置 → 偏好 重新打开，并在完成（开始使用）后再次关闭。
    const replayEntry = await evaluate(`(() => {
      const panel = document.querySelector("#settings-panel-preferences");
      return {
        hasPanel: Boolean(panel?.querySelector('[data-testid="onboarding-panel"]')),
        hasReplay: Boolean(panel?.querySelector('[data-testid="replay-onboarding"]')),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="replay-onboarding"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="onboarding-modal"]')`, "onboarding reopened from preferences");
    const replayOpened = await evaluate(`(() => {
      const m = document.querySelector('[data-testid="onboarding-modal"]');
      return {
        settingsClosed: !document.querySelector('[data-testid="settings-modal"]'),
        indicator: (m?.querySelector('[data-testid="onboarding-step-indicator"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
        title: (m?.querySelector('[data-testid="onboarding-title"]')?.innerText || "").replace(/\\s+/g, " ").trim(),
        storedBeforeFinish: localStorage.getItem("noteforge:onboarding:v1"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-dot-3"]')?.click()`);
    await sleep(120);
    const replayLastNext = await evaluate(`(document.querySelector('[data-testid="onboarding-next"]')?.innerText || "").trim()`);
    await evaluate(`document.querySelector('[data-testid="onboarding-next"]')?.click()`);
    await sleep(180);
    const replayFinished = await evaluate(`({
      gone: !document.querySelector('[data-testid="onboarding-modal"]'),
      stored: localStorage.getItem("noteforge:onboarding:v1"),
    })`);
    check(
      "v1.1.1 新手引导可重新打开：设置 → 偏好入口关闭设置并回到第 1 步，「开始使用」完成并保持已读标记",
      replayEntry.hasPanel && replayEntry.hasReplay
        && replayOpened.settingsClosed && replayOpened.indicator === "第 1 / 4 步" && replayOpened.title === "新建课程与导入 PDF"
        && replayOpened.storedBeforeFinish === "1" && replayLastNext === "开始使用"
        && replayFinished.gone && replayFinished.stored === "1",
      JSON.stringify({ replayEntry, replayOpened, replayLastNext, replayFinished }),
    );
    await evaluate(`(() => { const dialog = document.querySelector('[role="dialog"][aria-modal="true"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await sleep(200);

    // Harness bridge: queue panel, sending flashcards, MCP connect info, cancel.
    await evaluate(`document.querySelector('[data-testid="harness-open-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="harness-panel"]')`, "harness panel");
    await sleep(250);
    const harnessUi = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="harness-panel"]');
      const rows = [...(panel?.querySelectorAll('[data-testid="harness-task-row"]') || [])];
      const doneRow = rows.find((row) => row.getAttribute("data-status") === "done");
      const pendingRow = rows.find((row) => row.getAttribute("data-status") === "pending");
      return {
        badge: document.querySelector('[data-testid="harness-badge"]')?.textContent || "",
        rows: rows.map((row) => row.getAttribute("data-status")),
        doneText: doneRow?.innerText || "",
        hasOpenNote: Boolean(doneRow?.querySelector('[data-testid="harness-open-note"]')),
        pendingHasCancel: Boolean(pendingRow?.querySelector('[data-testid="harness-task-cancel"]')),
      };
    })()`);
    check(
      "H1 Harness 面板：顶栏徽标显示等待数，队列区分已完成/等待中并展示写回结果",
      harnessUi.badge === "1" && harnessUi.rows.length === 2 && harnessUi.rows.includes("done") && harnessUi.rows.includes("pending")
        && harnessUi.hasOpenNote && harnessUi.doneText.includes("矩阵的秩：解答") && harnessUi.doneText.includes("新增 2 张闪卡") && harnessUi.pendingHasCancel,
      JSON.stringify(harnessUi),
    );
    await evaluate(`document.querySelector('[data-testid="harness-tab-flashcards"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="harness-card-checkbox"]')`, "harness flashcard list");
    const cardCount = await evaluate(`document.querySelectorAll('[data-testid="harness-card-checkbox"]').length`);
    await evaluate(`(() => {
      document.querySelector('[data-testid="harness-card-checkbox"]')?.click();
      const area = document.querySelector('[data-testid="harness-instruction"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(area, "补全背面推导");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await sleep(150);
    await evaluate(`document.querySelector('[data-testid="harness-send-cards"]')?.click()`);
    await waitFor(`window.__qaState.harnessTasks.length === 3`, "harness task created");
    await waitFor(`document.querySelector('[data-testid="harness-task-list"]')`, "queue after send");
    const createdTask = await evaluate(`(() => { const t = window.__qaState.harnessTasks[0]; return { title: t.title, questionMd: t.questionMd, flashcardCount: t.flashcardCount, status: t.status }; })()`);
    check(
      "H2 发送闪卡到待整理队列：勾选闪卡 + 补充要求生成任务并回到队列",
      cardCount >= 6 && createdTask.status === "pending" && createdTask.flashcardCount === 1 && createdTask.questionMd === "补全背面推导" && createdTask.title.includes("整理 1 张闪卡"),
      JSON.stringify({ cardCount, createdTask }),
    );
    await evaluate(`document.querySelector('[data-testid="harness-tab-connect"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="harness-copy-workbuddy"]')`, "harness connect tab");
    const connectUi = await evaluate(`(() => {
      const panel = document.querySelector('[data-testid="harness-panel"]');
      const text = panel?.innerText || "";
      return {
        hasWorkbuddy: Boolean(panel?.querySelector('[data-testid="harness-copy-workbuddy"]')),
        hasDsh: Boolean(panel?.querySelector('[data-testid="harness-copy-dsh"]')),
        hasPrompt: Boolean(panel?.querySelector('[data-testid="harness-copy-prompt"]')),
        hasExe: text.includes("noteforge-mcp.exe"),
        hasTools: text.includes("save_markdown_note") && text.includes("create_flashcards") && text.includes("render_pdf_page"),
        hasSelfTest: Boolean(panel?.querySelector('[data-testid="harness-self-test"]')),
        hasHttpCard: Boolean(panel?.querySelector('[data-testid="harness-http-card"]')),
      };
    })()`);
    check(
      "H3 接入 Harness 页：展示 MCP 可执行文件、核心工具与 WorkBuddy / DeepSeek Harness 可复制配置",
      connectUi.hasWorkbuddy && connectUi.hasDsh && connectUi.hasPrompt && connectUi.hasExe && connectUi.hasTools && connectUi.hasSelfTest && connectUi.hasHttpCard,
      JSON.stringify(connectUi),
    );
    await evaluate(`document.querySelector('[data-testid="harness-http-toggle"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="harness-copy-http-gemini"]'))`, "http mcp configs after start");
    await evaluate(`document.querySelector('[data-testid="harness-self-test"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="harness-self-test-result"]')?.innerText || "").length > 0`, "mcp self test result");
    const httpUi = await evaluate(`(() => ({
      selfTestText: document.querySelector('[data-testid="harness-self-test-result"]')?.innerText || "",
      hasWb: Boolean(document.querySelector('[data-testid="harness-copy-http-workbuddy"]')),
      hasGemini: Boolean(document.querySelector('[data-testid="harness-copy-http-gemini"]')),
      hasClaude: Boolean(document.querySelector('[data-testid="harness-copy-http-claude"]')),
    }))()`);
    check(
      "H3b MCP 自检与 Streamable HTTP：自检结果渲染，启动 HTTP 后展示 WorkBuddy / Gemini CLI / Claude Code 配置",
      httpUi.selfTestText.includes("通过") && httpUi.hasWb && httpUi.hasGemini && httpUi.hasClaude,
      JSON.stringify(httpUi),
    );
    await evaluate(`document.querySelector('[data-testid="harness-tab-queue"]')?.click()`);
    await sleep(150);
    await evaluate(`(() => { const buttons = [...document.querySelectorAll('[data-testid="harness-task-row"][data-status="pending"] [data-testid="harness-task-cancel"]')]; buttons[buttons.length - 1]?.click(); })()`);
    await waitFor(`window.__qaState.harnessTasks.find((t) => t.id === "ht-pending")?.status === "canceled"`, "harness task canceled");
    await sleep(300);
    const canceledUi = await evaluate(`(() => {
      const row = document.querySelector('[data-testid="harness-task-row"][data-status="canceled"]');
      return { exists: Boolean(row), badge: document.querySelector('[data-testid="harness-badge"]')?.textContent || "" };
    })()`);
    check(
      "H4 取消等待中的任务：状态变为已取消且顶栏等待数随之减少",
      canceledUi.exists && canceledUi.badge === "1",
      JSON.stringify(canceledUi),
    );
    await evaluate(`document.querySelector('[data-testid="harness-close"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="harness-panel"]')`, "harness panel closed");

    // v1.1.1 字号持久化：设置 → 偏好 切到超大后刷新页面，首帧前即以超大档渲染，无溢出且 ≥12px。
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-modal"]')`, "settings for font persistence");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="font-scale-xlarge"]')`, "font scale option for persistence");
    await evaluate(`document.querySelector('[data-testid="font-scale-xlarge"]')?.click()`);
    await sleep(150);
    await evaluate(`(() => { const dialog = document.querySelector('[data-testid="settings-modal"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, "settings closed before reload");
    await cdp.send("Page.navigate", { url });
    await waitFor(
      `document.querySelector('[data-testid="home-page"]') && document.documentElement.dataset.fontScale === "xlarge"`,
      "reload with persisted xlarge font scale",
    );
    await enterCourseAll("xlarge-reload");
    await evaluate(`(() => { const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.trim().startsWith("笔记")); tab?.click(); })()`);
    await waitFor(
      `document.body && document.body.innerText.includes("长笔记：泰勒公式")`,
      "notes home after reload with xlarge font scale",
    );
    await sleep(300);
    const fontReloaded = await evaluate(`(() => {
      const root = document.documentElement;
      const meta = document.querySelector(".text-meta");
      const chip = document.querySelector(".chip");
      return {
        attr: root.dataset.fontScale || "",
        stored: localStorage.getItem("noteforge:font-scale"),
        metaVar: getComputedStyle(root).getPropertyValue("--text-meta").trim(),
        metaPx: meta ? parseFloat(getComputedStyle(meta).fontSize) : null,
        chipPx: chip ? parseFloat(getComputedStyle(chip).fontSize) : null,
        overflow: Math.max(root.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth),
        onboardingStaysClosed: !document.querySelector('[data-testid="onboarding-modal"]'),
      };
    })()`);
    // Restore standard scale so the test profile is left on defaults.
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="settings-modal"]')`, "settings to reset font scale");
    await evaluate(`document.querySelector('[data-testid="settings-tab-preferences"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="font-scale-standard"]')`, "standard font option");
    await evaluate(`document.querySelector('[data-testid="font-scale-standard"]')?.click()`);
    await sleep(120);
    const fontReset = await evaluate(`({ attr: document.documentElement.dataset.fontScale || "", stored: localStorage.getItem("noteforge:font-scale") })`);
    await evaluate(`(() => { const dialog = document.querySelector('[data-testid="settings-modal"]'); const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭"); close?.click(); })()`);
    await sleep(150);
    check(
      "v1.1.1 字号持久化：刷新后首帧即按超大档应用（无需再点设置），已读引导不重复弹出，可切回标准",
      fontReloaded.attr === "xlarge" && fontReloaded.stored === "xlarge"
        && fontReloaded.metaVar === "15px" && fontReloaded.metaPx === 15 && fontReloaded.chipPx === 15
        && fontReloaded.overflow <= 1 && fontReloaded.onboardingStaysClosed
        && fontReset.attr === "standard" && fontReset.stored === "standard",
      JSON.stringify({ fontReloaded, fontReset }),
    );

    // 平板反馈修复：顶栏「课程空间」入口 + 抽屉遮罩必须盖住内容区（含卡片上的「查找/划词模式」按钮）。
    // Switch back to the emulated tablet viewport (768 coarse → overlay sidebar).
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: true });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await cdp.send("Page.navigate", { url });
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "tablet reload before drawer check");
    await sleep(250);
    await enterCourseAll("tablet-drawer");
    await evaluate(`(() => {
      window.NoteForgeNative = window.NoteForgeNative || { openInkWithPdf: () => {} };
      const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.includes("阅读"));
      tab?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="doc-card-d1"]')`, "documents tab with doc card");
    // Normalise drawer state first: earlier tests may have left the overlay open.
    if (await evaluate(`Boolean(document.querySelector('[data-testid="sidebar-backdrop"]'))`)) {
      await evaluate(`document.querySelector('[data-testid="sidebar-backdrop"]')?.click()`);
      await waitFor(`!document.querySelector('[data-testid="sidebar-backdrop"]')`, "drawer closed before layer check");
    }
    const sidebarClosedBefore = await evaluate(`!document.querySelector('[data-testid="sidebar-backdrop"]')`);
    await evaluate(`document.querySelector('[data-testid="sidebar-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="sidebar-backdrop"]')`, "course drawer backdrop");
    await sleep(120);
    const drawerLayer = await evaluate(`(() => {
      const header = document.querySelector("header");
      const toggle = document.querySelector('[data-testid="sidebar-toggle"]');
      const entry = document.querySelector('[data-testid="doc-card-d1"]');
      const er = entry.getBoundingClientRect();
      const cx = er.left + er.width / 2;
      const cy = er.top + er.height / 2;
      const topEl = document.elementFromPoint(cx, cy);
      const entryCovered = !topEl || !entry.contains(topEl);
      const topElLabel = topEl ? (topEl.getAttribute("data-testid") || topEl.tagName) : "";
      const hitIsOverlay = Boolean(topEl && (topEl.closest('[data-testid="sidebar-backdrop"]') || topEl.closest("aside")));
      const toggleText = (toggle?.textContent || "").trim();
      const headerText = (header?.innerText || "").replace(/\\s+/g, " ").trim();
      const aside = document.querySelector("aside");
      const ar = aside?.getBoundingClientRect();
      return {
        overlay: matchMedia("(pointer: coarse)").matches || innerWidth < 1280,
        toggleText,
        headerHasWordmark: headerText.includes("NoteForge"),
        entryCovered,
        hitIsOverlay,
        topElLabel,
        asideOnTop: Boolean(ar && ar.left === 0 && ar.width > 200 && ar.height > 200),
        docTitle: document.body.innerText.includes("线代讲义"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="sidebar-backdrop"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="sidebar-backdrop"]')`, "drawer closed via backdrop");
    await evaluate(`(() => {
      delete window.NoteForgeNative;
      const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.includes("笔记"));
      tab?.click();
    })()`);
    await sleep(120);
    check(
      "v1.1.1 / v1.3 平板修正：顶栏显示可点击课程名胶囊（去掉 NoteForge 字样），抽屉遮罩盖住卡片「查找/划词模式」按钮，点遮罩关闭",
      sidebarClosedBefore
        && drawerLayer.overlay
        && drawerLayer.toggleText.includes("▾")
        && drawerLayer.toggleText.length > 1
        && !drawerLayer.toggleText.includes("课程空间")
        && drawerLayer.headerHasWordmark === false
        && drawerLayer.entryCovered
        && drawerLayer.hitIsOverlay
        && drawerLayer.asideOnTop
        && drawerLayer.docTitle,
      JSON.stringify({ sidebarClosedBefore, drawerLayer }),
    );

    // v1.1.4：Android 端移除「划词 · 查找」入口，点击 PDF 直接进手写/阅读（原生手写页）。
    await evaluate(`(() => {
      window.__qaInkOpens = [];
      window.NoteForgeNative = { openInkWithPdf: (...a) => window.__qaInkOpens.push(a) };
      const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.includes("阅读"));
      tab?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="doc-card-d1"]')`, "documents tab for Android shelf check");
    const androidShelf = await evaluate(`(() => {
      const corner = document.querySelector('[data-testid="open-reader-d1"]');
      const hasSelectWord = [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("划词 · 查找"));
      document.querySelector('[data-testid="doc-card-d1"]')?.click();
      return { hasCorner: Boolean(corner), hasSelectWord };
    })()`);
    await sleep(150);
    const androidTap = await evaluate(`({ opens: window.__qaInkOpens || [], readerOpen: Boolean(document.querySelector('[data-testid="reader-back-btn"]')) })`);
    check(
      "v1.1.4 Android 书架：卡片右下角「划词 · 查找」已移除；点击 PDF 直接进入原生手写/阅读（带页型/颜色/粗细/橡皮擦）",
      androidShelf.hasCorner === false
        && androidShelf.hasSelectWord === false
        && androidTap.opens.length === 1
        && androidTap.opens[0][0] === "d1"
        && androidTap.opens[0][2] === 1
        && androidTap.readerOpen === false,
      JSON.stringify({ androidShelf, androidTap }),
    );

    // v1.1.4：Android（无原生桥时降级到 WebView 阅读器）隐藏划词切换，直接进入手写模式并显示笔/荧光笔/橡皮擦/粗细/颜色工具栏；
    // 同时验证 pdf.js 用离线本地 CMap/字体渲染出真实 PDF 文字层、书签面板「手写页」Tab 与返回键逐层收起。
    await evaluate(`(() => {
      delete window.NoteForgeNative;
      window.__qaState.tinyPdf = true;
      window.__qaState.annotations = [
        { id: "a-ink-2", documentId: "d1", pageNumber: 2, annoType: "ink", color: "#142238", geometryJson: "{}", comment: "", createdAt: "2026-12-21T10:00:00.000Z", updatedAt: "2026-12-21T10:00:00.000Z" },
      ];
    })()`);
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    });
    await evaluate(`document.querySelector('[data-testid="doc-card-d1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]'))`, "Android WebView reader opened");
    await waitFor(`Boolean(document.getElementById("nf-pdf-page-1")) && Boolean(document.querySelector('#nf-pdf-page-1 canvas'))`, "pdf page 1 mounted");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "pdf page 1 text layer rendered");
    await waitFor(`Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]'))`, "Android pen toolbar visible");
    const penOnlyState = await evaluate(`(() => {
      const modeGroup = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === "阅读交互模式");
      const rail = document.querySelector('aside[aria-label="PDF 手写工具栏"]');
      const railTitles = [...(rail?.querySelectorAll("button") || [])].map((b) => b.title || "");
      const canvas = document.querySelector("#nf-pdf-page-1 canvas");
      return {
        hasModeGroup: Boolean(modeGroup),
        hasSelectHint: Boolean(document.querySelector('[data-testid="reader-select-hint"]')),
        hasSelectButton: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").trim() === "划词"),
        railTitles,
        canvasWidth: canvas ? canvas.width : 0,
      };
    })()`);
    check(
      "v1.1.4 Android 阅读器：隐藏无 OCR 的「划词」切换与提示，默认手写并提供笔型/颜色/粗细/橡皮擦工具栏；pdf.js 离线资源正常渲染文字层",
      penOnlyState.hasModeGroup === false
        && penOnlyState.hasSelectHint === false
        && penOnlyState.hasSelectButton === false
        && penOnlyState.canvasWidth > 100
        && ["钢笔", "荧光笔", "橡皮擦", "线宽 2", "线宽 4", "线宽 8", "#142238"].every((t) => penOnlyState.railTitles.includes(t)),
      JSON.stringify(penOnlyState),
    );

    // 书签面板新增「书签 | 手写页」Tab：汇总有 annotations 的页码，点击直达第 2 页并必渲染；返回键先收面板再退阅读器。
    const openBookmarkPanel = async () => {
      await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => (b.title || "").includes("书签 / 手写页索引")); btn?.click(); })()`);
      await waitFor(`document.querySelector('[data-testid="reader-bookmark-panel"]')`, "bookmark panel opened");
    };
    await openBookmarkPanel();
    await evaluate(`document.querySelector('[data-testid="reader-bookmark-tab-ink"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-ink-page-2"]')`, "handwriting page index lists page 2");
    await evaluate(`document.querySelector('[data-testid="reader-ink-page-2"]')?.click()`);
    await waitFor(`document.querySelector('input[aria-label="跳转页码"]')?.value === "2"`, "jump to handwriting page 2");
    await waitFor(`Boolean(document.querySelector("#nf-pdf-page-2 canvas")) && (document.getElementById("nf-pdf-page-2")?.textContent || "").includes("Page two text")`, "jump target page 2 rendered");
    await openBookmarkPanel();
    const backClosePanel = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`!document.querySelector('[data-testid="reader-bookmark-panel"]')`, "back closes bookmark panel");
    const readerStillOpenAfterPanel = await evaluate(`Boolean(document.querySelector('[data-testid="reader-back-btn"]'))`);
    const backCloseReader = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d1"]')) && !document.querySelector('[data-testid="reader-back-btn"]')`, "back closes reader to shelf");
    const backToHome = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`document.body && document.body.innerText.includes("长笔记：泰勒公式")`, "back from documents tab lands on notes home");
    const notesHomeVisible = await evaluate(`!document.querySelector('[data-testid="doc-card-d1"]')`);
    check(
      "v1.1.4 书签面板「手写页」Tab：汇总批注/手写页码并直达渲染；返回键逐层（面板 → 阅读器 → 首页）不会直接退出",
      backClosePanel === true
        && readerStillOpenAfterPanel
        && backCloseReader === true
        && backToHome === true
        && notesHomeVisible,
      JSON.stringify({ backClosePanel, readerStillOpenAfterPanel, backCloseReader, backToHome, notesHomeVisible }),
    );

    // 摘录弹窗新增「摘录 | 手写页」Tab；旧版 Harness 任务截图不再混入用户摘录。
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    await evaluate(`(() => {
      const tab = [...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].find((b) => b.textContent.includes("阅读"));
      tab?.click();
      window.__qaState.excerpts.push({ id: "e-h", documentId: "d1", pageNumber: 9, excerptType: "image_crop", contentText: "交给 Harness 整理 · 第 9 页", imagePath: "/tmp/x.png", createdAt: "2026-12-21T10:00:00.000Z", updatedAt: "2026-12-21T10:00:00.000Z" });
    })()`);
    await waitFor(`document.querySelector('[data-testid="doc-card-d1"]')`, "docs tab for excerpt dialog");
    await evaluate(`(() => { const btn = [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") || "").startsWith("查看摘录")); btn?.click(); })()`);
    await waitFor(`document.querySelector('[data-testid="excerpt-tab-ink"]')`, "excerpt dialog with tabs");
    const excerptDialogState = await evaluate(`(() => {
      const dialogText = document.body.innerText;
      return {
        hasHiddenNote: dialogText.includes("已隐藏 1 条旧版 Harness 任务截图"),
        countsExcerptOnly: dialogText.includes("共 1 条摘录"),
        leakedHarnessRow: dialogText.includes("交给 Harness 整理 · 第 9 页"),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="excerpt-tab-ink"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="doc-ink-page-2"]')`, "excerpt dialog handwriting page 2");
    await evaluate(`document.querySelector('[data-testid="doc-ink-page-2"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]')) && document.querySelector('input[aria-label="跳转页码"]')?.value === "2"`, "handwriting page opens reader directly at page 2");
    const backFromInkJump = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d1"]')) && !document.querySelector('[data-testid="reader-back-btn"]')`, "reader closed back to shelf after ink jump");
    await evaluate(`(() => { window.__qaState.tinyPdf = false; window.__qaState.annotations = []; })()`);
    check(
      "v1.1.4 摘录弹窗「摘录 | 手写页」Tab：旧版 Harness 任务截图自动隐藏并提示，不混入摘录；点击手写页直达阅读器第 2 页",
      excerptDialogState.hasHiddenNote
        && excerptDialogState.countsExcerptOnly
        && excerptDialogState.leakedHarnessRow === false
        && backFromInkJump === true,
      JSON.stringify({ excerptDialogState, backFromInkJump }),
    );

    // 单独摘录页面「摘录汇总」与原文页码直达：不用点进书架卡片下方，也能看全部摘录并一键跳到 PDF 对应页。
    await evaluate(`document.querySelector('[data-testid="docs-subtab-excerpts"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="excerpt-page-jump-e1"]')`, "dedicated excerpts page with jump button");
    const excerptsPageText = await evaluate(`document.querySelector('[data-testid="excerpts-page"]')?.innerText || ""`);
    await evaluate(`document.querySelector('[data-testid="excerpt-page-jump-e1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]')) && document.querySelector('input[aria-label="跳转页码"]')?.value === "9"`, "excerpt jump opens reader directly at page 9");
    const backFromExcerptJump = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="excerpts-page"]'))`, "back to excerpts page after closing reader");
    await evaluate(`document.querySelector('[data-testid="docs-subtab-shelf"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d1"]'))`, "back to shelf subtab");
    check(
      "单独摘录页面「摘录汇总」：汇总摘录且点击「原文 P.9」直达对应 PDF 页",
      excerptsPageText.includes("线代讲义") && excerptsPageText.includes("由复合映射的定义可知") && backFromExcerptJump === true,
      JSON.stringify({ hasTitle: excerptsPageText.includes("线代讲义"), backFromExcerptJump }),
    );

    // v1.2.0 APK 左侧笔列表「划词」：原生手写页把 {docId, page} 交给前端（MainActivity.onResume →
    // window.__noteforgeNativeOpenSelect），前端切到资料页并以划词模式打开同一 PDF 的 WebView 阅读器。
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    });
    await evaluate(`(() => { window.__qaState.tinyPdf = true; })()`);
    await evaluate(`window.__noteforgeNativeOpenSelect(JSON.stringify({ docId: "d1", page: 1 }))`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]'))`, "Android 划词 reader opened from native rail handoff");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "Android 划词 reader loads PDF text layer");
    const androidSelectState = await evaluate(`(() => {
      const modeGroup = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === "阅读交互模式");
      const selectBtn = [...(modeGroup?.querySelectorAll("button") || [])].find((b) => (b.textContent || "").trim() === "划词");
      return {
        hasModeGroup: Boolean(modeGroup),
        selectActive: Boolean(selectBtn && selectBtn.getAttribute("aria-pressed") === "true"),
        hasSelectHint: Boolean(document.querySelector('[data-testid="reader-select-hint"]')),
        hasPenToolbar: Boolean(document.querySelector('aside[aria-label="PDF 手写工具栏"]')),
        page: document.querySelector('input[aria-label="跳转页码"]')?.value || "",
      };
    })()`);
    const backFromSelect = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "Android 划词 reader closed after check");
    await evaluate(`(() => { window.__qaState.tinyPdf = false; })()`);
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    check(
      "v1.2.0 APK 划词：原生手写页左侧「划词」回调 → WebView 阅读器以划词模式打开同一 PDF（划词/手写切换 + 用法提示，非手写工具栏）",
      androidSelectState.hasModeGroup
        && androidSelectState.selectActive
        && androidSelectState.hasSelectHint
        && androidSelectState.hasPenToolbar === false
        && androidSelectState.page === "1"
        && backFromSelect === true,
      JSON.stringify({ androidSelectState, backFromSelect }),
    );

    // v1.2.0 统一笔栏：APK 文本（TXT / Markdown）阅读器与原生手写页使用同一套左侧笔栏
    // （划词 → 笔 / 荧 / 擦 → 线宽 → 颜色 → 撤销 / 重做 / 清空），划词模式下点笔工具自动切回手写。
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
    });
    await evaluate(`(() => {
      window.__qaState.textDocs = { "d-txt": "A Chip Only Atoms Thick\\n\\nFor the first time, scientists have created a fully functional memory chip.\\n" };
      window.__qaState.documents.push({ id: "d-txt", courseId: "c1", title: "英文泛读", filePath: "/tmp/noteforge/library/reading.txt", localAvailable: true, fileType: "txt", pageCount: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null });
      window.dispatchEvent(new Event("noteforge:refresh-docs"));
    })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="doc-card-d-txt"]'))`, "TXT doc card visible");
    await evaluate(`document.querySelector('[data-testid="doc-card-d-txt"]')?.click()`);
    await waitFor(`document.body.innerText.includes("fully functional memory chip")`, "TXT reader rendered text");
    // 划词模式下不渲染左侧笔栏（避免遮挡划词条与正文）；点顶栏「手写」后出现统一笔栏，点笔栏「划词」切回划词并隐藏笔栏。
    const txtSelectInitial = await evaluate(`(() => {
      const modeGroup = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === "阅读交互模式");
      const selectBtn = [...(modeGroup?.querySelectorAll("button") || [])].find((b) => (b.textContent || "").includes("划词"));
      return {
        noRailInSelect: !document.querySelector('aside[aria-label="手写工具栏"]'),
        topSelectActive: Boolean(selectBtn && selectBtn.getAttribute("aria-pressed") === "true"),
      };
    })()`);
    await evaluate(`(() => {
      const modeGroup = [...document.querySelectorAll('[role="group"]')].find((g) => g.getAttribute("aria-label") === "阅读交互模式");
      [...(modeGroup?.querySelectorAll("button") || [])].find((b) => (b.textContent || "").includes("手写"))?.click();
    })()`);
    await waitFor(`Boolean(document.querySelector('aside[aria-label="手写工具栏"]'))`, "TXT reader unified pen rail visible in hand mode");
    const txtRailState = await evaluate(`(() => {
      const rail = document.querySelector('aside[aria-label="手写工具栏"]');
      const buttons = [...(rail?.querySelectorAll("button") || [])];
      const label = (b) => (b.textContent || "").trim() || b.title || "";
      const find = (text) => buttons.find((b) => (b.title || "") === text || label(b) === text);
      const selectBtn = find("划词");
      const penBtn = find("钢笔");
      return {
        hasRail: Boolean(rail),
        hasSelect: Boolean(selectBtn),
        selectInactive: Boolean(selectBtn && selectBtn.getAttribute("aria-pressed") === "false"),
        order: buttons.map((b) => label(b)),
        hasTools: Boolean(find("钢笔")) && Boolean(find("荧光笔")) && Boolean(find("橡皮擦")),
        hasWidths: ["线宽 2", "线宽 4", "线宽 8"].every((t) => Boolean(buttons.find((b) => (b.title || "") === t))),
        hasColors: buttons.filter((b) => (b.getAttribute("aria-label") || "").includes("#")).length >= 4,
        hasHistory: ["撤销", "重做", "清空本页"].every((t) => Boolean(buttons.find((b) => (b.title || "") === t))),
        penActive: Boolean(penBtn && penBtn.getAttribute("aria-pressed") === "true"),
      };
    })()`);
    await evaluate(`(() => { const rail = document.querySelector('aside[aria-label="手写工具栏"]'); [...(rail?.querySelectorAll("button") || [])].find((b) => (b.textContent || "").trim() === "划词")?.click(); })()`);
    await waitFor(`!document.querySelector('aside[aria-label="手写工具栏"]')`, "rail 划词 switches TXT reader back to 划词 mode and hides rail");
    const backFromTxt = await evaluate(`window.__noteforgeHandleBack()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "TXT reader closed after rail check");
    await evaluate(`(() => { window.__qaState.textDocs = {}; window.__qaState.documents = window.__qaState.documents.filter((d) => d.id !== "d-txt"); window.dispatchEvent(new Event("noteforge:refresh-docs")); })()`);
    await cdp.send("Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    check(
      "v1.2.0 统一笔栏：APK 文本阅读器默认划词不残留笔栏，切手写后显示与原生同款左侧笔栏（划词 → 笔/荧/擦 → 线宽 → 颜色 → 撤销/重做/清空），点「划词」切回划词并隐藏笔栏",
      txtSelectInitial.noRailInSelect
        && txtSelectInitial.topSelectActive
        && txtRailState.hasRail
        && txtRailState.hasSelect
        && txtRailState.selectInactive
        && txtRailState.hasTools
        && txtRailState.hasWidths
        && txtRailState.hasColors
        && txtRailState.hasHistory
        && txtRailState.penActive
        && txtRailState.order[0] === "划词"
        && txtRailState.order.slice(1, 4).join("/") === "笔/荧/擦"
        && backFromTxt === true,
      JSON.stringify({ txtSelectInitial, txtRailState, backFromTxt }),
    );

    // v1.1.5 设置 → 诊断 → 检查更新：只在点击时调用后端；可展开更新说明、打开下载链接、忽略 / 取消忽略版本。
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "设置" || (b.title || "").startsWith("设置"));
      btn?.click();
    })()`);
    await waitFor(`document.querySelector('[data-testid="settings-tab-diagnostics"]')`, "settings open for update check");
    await evaluate(`document.querySelector('[data-testid="settings-tab-diagnostics"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="app-update-panel"]')`, "update panel in diagnostics tab");
    const updateIdle = await evaluate(`(() => {
      const p = document.querySelector('[data-testid="app-update-panel"]');
      return {
        current: (p?.innerText || "").includes("当前版本 v0.3.0"),
        idle: Boolean(p?.querySelector('[data-testid="update-idle-hint"]')),
        noAutoCall: !window.__qaCalls.includes("check_app_update"),
        noTopTab: ![...document.querySelectorAll('nav[aria-label="主工作区切换"] button')].some((b) => (b.textContent || "").includes("更新")),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="check-update-button"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="update-available"]')`, "update available card");
    const updateCard = await evaluate(`(() => {
      const p = document.querySelector('[data-testid="app-update-panel"]');
      const toggle = p?.querySelector('[data-testid="update-notes-toggle"]');
      const initiallyOpen = Boolean(p?.querySelector('[data-testid="update-notes"]'));
      if (!initiallyOpen) toggle?.click();
      const download = p?.querySelector('[data-testid="update-download-button"]');
      return {
        hasNotesToggle: Boolean(toggle),
        notesInitiallyOpen: initiallyOpen,
        downloadText: (download?.textContent || "").trim(),
        url: p?.querySelector('[data-testid="update-download-url"]')?.textContent || "",
      };
    })()`);
    await sleep(150);
    const updateNotesShown = await evaluate(`Boolean(document.querySelector('[data-testid="update-notes"]'))`);
    await evaluate(`document.querySelector('[data-testid="update-download-button"]')?.click()`);
    await sleep(200);
    const updateOpened = await evaluate(`window.__qaState.openedUrls || []`);
    await evaluate(`document.querySelector('[data-testid="update-ignore-button"]')?.click()`);
    await sleep(150);
    const updateIgnored = await evaluate(`({ stored: localStorage.getItem("noteforge:ignored-update-version"), shown: Boolean(document.querySelector('[data-testid="update-ignored"]')) })`);
    await evaluate(`document.querySelector('[data-testid="update-unignore-button"]')?.click()`);
    await sleep(150);
    const updateUnignored = await evaluate(`({ stored: localStorage.getItem("noteforge:ignored-update-version"), back: Boolean(document.querySelector('[data-testid="update-available"]')) })`);
    check(
      "v1.1.5 设置 → 诊断「检查更新」：点击才联网检查、更新说明可展开、前往下载调用系统浏览器、可忽略 / 取消忽略版本（不新增主 Tab）",
      updateIdle.current && updateIdle.idle && updateIdle.noAutoCall && updateIdle.noTopTab
        && updateCard.hasNotesToggle && updateCard.downloadText.includes("前往下载") && updateCard.url.endsWith(".msi")
        && updateNotesShown && updateOpened.length === 1 && updateOpened[0].endsWith(".msi")
        && updateIgnored.stored === "1.1.5" && updateIgnored.shown
        && updateUnignored.stored === null && updateUnignored.back,
      JSON.stringify({ updateIdle, updateCard, updateNotesShown, updateOpened, updateIgnored, updateUnignored }),
    );
    await evaluate(`(() => {
      const dialog = document.querySelector('[data-testid="settings-modal"]');
      const close = [...(dialog?.querySelectorAll("button") || [])].find((b) => b.textContent.trim() === "关闭");
      close?.click();
    })()`);
    await waitFor(`!document.querySelector('[data-testid="settings-modal"]')`, "settings closed after update check");

    // v1.2.0 EXE 单词本功能闭环：列表搜索过滤、练习台自动朗读开关持久化、点击「原文 P.N」直达阅读器对应页码。
    await evaluate(`(() => {
      const now = new Date().toISOString();
      window.__qaState.flashcards.push(
        {
          id: "fc-vocab-1",
          courseId: "c1",
          noteId: null,
          excerptId: null,
          frontMd: "eigenvalue",
          backMd: "释义：特征值\\n音标：/ˈaɪɡənˌvæljuː/\\n例句：Every square matrix has at least one complex eigenvalue.\\n回跳：[[doc:d1#2]]",
          sourceType: "manual",
          tags: ["vocab", "math"],
          state: 0,
          due: null,
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          lastReview: null,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "fc-vocab-2",
          courseId: "c1",
          noteId: null,
          excerptId: null,
          frontMd: "orthogonal",
          backMd: "释义：正交的\\n例句：Two vectors are orthogonal if their dot product is zero.",
          sourceType: "manual",
          tags: ["vocab"],
          state: 0,
          due: null,
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          lastReview: null,
          createdAt: now,
          updatedAt: now,
        },
      );
    })()`);
    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "back to home before vocab");
    await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-center"]')`, "vocab center open");
    const vocabChrome = await evaluate(`({
      backHome: Boolean(document.querySelector('[data-testid="vocab-back-home"]')),
      hasNav: Boolean(document.querySelector('nav[aria-label="主工作区切换"]')),
      sidebarToggle: Boolean(document.querySelector('[data-testid="sidebar-toggle"]')),
      tabs: [...document.querySelectorAll('[data-testid="vocab-center"] [role="tablist"][aria-label="单词本子页签"] button')].map((b) => b.textContent.trim()),
      trackSwitchHidden: !document.querySelector('[data-testid="flashcard-track"]'),
      headerTitle: (document.querySelector('[data-testid="vocab-center"] h2')?.textContent || "").trim(),
    })`);
    check(
      "v1.5 三层导航 · vocab 纯单词本：← 返回首页 + 单词本标题，子页签背单词/英文精读，隐藏课程 Tab 与侧栏",
      vocabChrome.backHome && !vocabChrome.hasNav && !vocabChrome.sidebarToggle
        && vocabChrome.tabs.join("|") === "背单词|英文精读"
        && vocabChrome.trackSwitchHidden && vocabChrome.headerTitle === "单词本中心",
      JSON.stringify(vocabChrome),
    );
    await waitFor(`document.querySelector('[data-testid="vocab-search-input"]')`, "vocab search input visible");
    const beforeAuto = await evaluate(`document.querySelector('[data-testid="wordbook-auto-speak"]')?.getAttribute("aria-pressed")`);
    await evaluate(`document.querySelector('[data-testid="wordbook-auto-speak"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="wordbook-auto-speak"]')?.getAttribute("aria-pressed") === "true"`, "auto-speak enabled");
    const vocabCheck = await evaluate(`(() => {
      const autoBtn = document.querySelector('[data-testid="wordbook-auto-speak"]');
      const afterAuto = autoBtn?.getAttribute("aria-pressed");
      const storedAuto = localStorage.getItem("noteforge:vocab-auto-speak");
      autoBtn?.click();
      return { beforeAuto: ${JSON.stringify("false")}, afterAuto, storedAuto, hasSourceBtn: Boolean(document.querySelector('[data-testid="vocab-card-source-fc-vocab-1"]')) };
    })()`);
    vocabCheck.beforeAuto = beforeAuto;
    // Filter by Chinese meaning
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="vocab-search-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "正交");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="vocab-search-count"]')?.textContent?.includes("1 / 2")`, "vocab search filtered to 1/2");
    const vocabFilteredIds = await evaluate(`[...document.querySelectorAll('article[data-card-id]')].map((el) => el.getAttribute("data-card-id"))`);
    // Clear search and click source link to jump back to document reader
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="vocab-search-input"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, "");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="vocab-card-source-fc-vocab-1"]')`, "vocab source button restored");
    await evaluate(`document.querySelector('[data-testid="vocab-card-source-fc-vocab-1"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-back-btn"]')`, "jumped from vocab card back to reader");
    const readerJump = await evaluate(`({
      title: document.querySelector('h3')?.textContent?.trim() || "",
      pageInput: document.querySelector('input[aria-label="跳转页码"]')?.value || "",
      inCourseMode: Boolean(document.querySelector('[data-testid="course-back-home"]'))
        && Boolean(document.querySelector('nav[aria-label="主工作区切换"]')),
    })`);
    await evaluate(`document.querySelector('[data-testid="reader-back-btn"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "closed reader after vocab jump");
    check(
      "v1.2.0 EXE 单词本增强：列表按释义/单词搜索过滤、练习台自动朗读开关持久化、生词「原文 P.2」一键回跳对应课程阅读器",
      vocabCheck.beforeAuto === "false"
        && vocabCheck.afterAuto === "true"
        && vocabCheck.storedAuto === "1"
        && vocabCheck.hasSourceBtn
        && vocabFilteredIds.length === 1
        && vocabFilteredIds[0] === "fc-vocab-2"
        && readerJump.title.includes("线代讲义")
        && readerJump.pageInput === "2"
        && readerJump.inCourseMode,
      JSON.stringify({ vocabCheck, vocabFilteredIds, readerJump }),
    );

    // v1.6 阅读器层级与分屏体验：功能面板独立悬浮（零页面跳动）+ 书内协同侧栏（笔记 | AI 助教 | 闪卡）
    // + 书外分屏 embedded 工具栏完整可见不裁切。
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await evaluate(`(() => {
      window.__qaState.tinyPdf = true;
      window.__qaState.annotations = [
        {
          id: "hl-rm-1",
          documentId: "d1",
          pageNumber: 1,
          annoType: "highlight",
          color: "#f59e0b",
          geometryJson: JSON.stringify({ rects: [{ x: 0.1, y: 0.12, w: 0.3, h: 0.06 }, { x: 0.12, y: 0.2, w: 0.24, h: 0.05 }] }),
          comment: "Page one",
          createdAt: "2026-12-29T10:00:00.000Z",
          updatedAt: "2026-12-29T10:00:00.000Z",
        },
      ];
      window.dispatchEvent(new Event("noteforge:refresh-docs"));
    })()`);
    await waitFor(`document.querySelector('[data-testid="doc-card-d1"]')`, "doc card visible before reader float check");
    await evaluate(`document.querySelector('[data-testid="doc-card-d1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]')) && Boolean(document.querySelector('[data-testid="reader-scroll"]'))`, "desktop reader opened for float check");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "pdf text layer ready for float check");
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-highlight-remove-hl-rm-1"]'))`, "highlight remove badge rendered on pdf page");
    const highlightBeforeRemove = await evaluate(`(() => {
      const badge = document.querySelector('[data-testid="reader-highlight-remove-hl-rm-1"]');
      const page = document.getElementById("nf-pdf-page-1");
      return {
        hadBadge: Boolean(badge),
        rectCount: page ? page.querySelectorAll(".mix-blend-multiply").length : 0,
        badgeLabel: badge?.getAttribute("aria-label") || "",
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-highlight-remove-hl-rm-1"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-highlight-remove-hl-rm-1"]') && (window.__qaState.annotations || []).length === 0`, "highlight annotation removed after clicking badge");
    const highlightAfterRemove = await evaluate(`(() => {
      const page = document.getElementById("nf-pdf-page-1");
      return {
        remaining: (window.__qaState.annotations || []).filter((a) => a.annoType === "highlight").length,
        rectCount: page ? page.querySelectorAll(".mix-blend-multiply").length : 0,
      };
    })()`);
    check(
      "v1.6 文字高亮可移除：PDF 高亮批注右上角显示移除角标，点击后从本地状态与后端删除批注，页面高亮层同步消失",
      highlightBeforeRemove.hadBadge
        && highlightBeforeRemove.rectCount >= 2
        && highlightBeforeRemove.badgeLabel === "移除高亮批注"
        && highlightAfterRemove.remaining === 0
        && highlightAfterRemove.rectCount === 0,
      JSON.stringify({ highlightBeforeRemove, highlightAfterRemove }),
    );

    const readerTopBefore = await evaluate(`document.querySelector('[data-testid="reader-scroll"]').getBoundingClientRect().top`);
    await evaluate(`document.querySelector('[data-testid="reader-find-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-find-panel"]')`, "find floating panel opened");
    const findFloat = await evaluate(`(() => {
      const scroll = document.querySelector('[data-testid="reader-scroll"]');
      const panel = document.querySelector('[data-testid="reader-find-panel"]');
      const host = panel?.closest('[data-nf-reader-float]');
      return {
        top: scroll.getBoundingClientRect().top,
        floating: Boolean(host) && getComputedStyle(host).position === "absolute",
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-bookmark-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-bookmark-panel"]') && !document.querySelector('[data-testid="reader-find-panel"]')`, "bookmark floating panel replaces find panel");
    const bookmarkFloat = await evaluate(`(() => {
      const scroll = document.querySelector('[data-testid="reader-scroll"]');
      const panel = document.querySelector('[data-testid="reader-bookmark-panel"]');
      const host = panel?.closest('[data-nf-reader-float]');
      const card = panel?.parentElement;
      return {
        top: scroll.getBoundingClientRect().top,
        floating: Boolean(host) && getComputedStyle(host).position === "absolute",
        maxHeight: card ? getComputedStyle(card).maxHeight : "",
        overflowY: card ? getComputedStyle(card).overflowY : "",
      };
    })()`);
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await waitFor(`!document.querySelector('[data-testid="reader-bookmark-panel"]')`, "Escape closes floating bookmark panel");
    const readerAliveAfterEsc = await evaluate(`Boolean(document.querySelector('[data-testid="reader-back-btn"]'))`);
    check(
      "v1.6 阅读器浮层：查找 / 书签面板位于独立绝对定位浮层，打开时阅读滚动区 top 不变（零页面跳动），查找/书签互斥，Esc 逐层收起不退出阅读器",
      findFloat.floating && bookmarkFloat.floating
        && Math.abs(findFloat.top - readerTopBefore) <= 1
        && Math.abs(bookmarkFloat.top - readerTopBefore) <= 1
        && bookmarkFloat.overflowY === "auto"
        && bookmarkFloat.maxHeight !== "none"
        && readerAliveAfterEsc,
      JSON.stringify({ readerTopBefore, findFloat, bookmarkFloat, readerAliveAfterEsc }),
    );

    // 书内协同侧栏：笔记 | AI 助教 | 闪卡
    await evaluate(`document.querySelector('[data-testid="reader-side-pane-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-pane"]')`, "collaborative side pane opened");
    const sideDefault = await evaluate(`(() => {
      const pane = document.querySelector('[data-testid="reader-side-pane"]');
      return {
        tabs: [...document.querySelectorAll('[data-testid="reader-side-pane"] [role="tab"]')].map((b) => b.textContent.trim()),
        notesSelected: document.querySelector('[data-testid="reader-side-tab-notes"]')?.getAttribute("aria-selected") === "true",
        notesEditor: Boolean(document.querySelector('[data-testid="reader-side-notes"]')),
        width: Math.round(pane.getBoundingClientRect().width),
      };
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-side-tab-ai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-ai"]') && document.getElementById("ai-heading")`, "AI tab rendered in side pane");
    const aiTab = await evaluate(`({
      selected: document.querySelector('[data-testid="reader-side-tab-ai"]')?.getAttribute("aria-selected") === "true",
      hasPanel: Boolean(document.querySelector('[data-testid="reader-side-ai"] #ai-heading')),
    })`);
    await evaluate(`document.querySelector('[data-testid="reader-side-tab-flashcards"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-flashcards"]')`, "flashcards tab rendered in side pane");
    const fcTab = await evaluate(`(() => {
      const pane = document.querySelector('[data-testid="reader-side-flashcards"]');
      const text = pane?.innerText || "";
      return {
        selected: document.querySelector('[data-testid="reader-side-tab-flashcards"]')?.getAttribute("aria-selected") === "true",
        hasCourseCards: text.includes("泰勒公式展开到三阶") && text.includes("导数的定义"),
        hasNewBtn: Boolean(document.querySelector('[data-testid="reader-side-flashcard-new"]')),
        hasReviewBtn: Boolean(document.querySelector('[data-testid="reader-side-flashcard-review"]')),
      };
    })()`);
    // 快捷新建闪卡：自动绑定当前文档页码 [[doc:d1#1]]
    await evaluate(`document.querySelector('[data-testid="reader-side-flashcard-new"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-flashcard-front"]')`, "quick flashcard form opened");
    await evaluate(`(() => {
      const setValue = (el, value) => {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="reader-side-flashcard-front"]'), "协同侧栏测试卡");
      setValue(document.querySelector('[data-testid="reader-side-flashcard-back"]'), "答案内容");
    })()`);
    await evaluate(`document.querySelector('[data-testid="reader-side-flashcard-save"]')?.click()`);
    await waitFor(`(window.__qaState.flashcards || []).some((c) => c.frontMd === "协同侧栏测试卡")`, "quick flashcard created from side pane");
    const quickCard = await evaluate(`(() => {
      const card = window.__qaState.flashcards.find((c) => c.frontMd === "协同侧栏测试卡");
      return { back: card?.backMd || "", courseId: card?.courseId || "", sourceType: card?.sourceType || "" };
    })()`);
    // 一键沉浸复习进入侧栏复习台
    await evaluate(`document.querySelector('[data-testid="reader-side-flashcard-review"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-review-card"]')`, "immersive review opened in side pane");
    await evaluate(`document.querySelector('[data-testid="reader-side-review-exit"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-flashcard-list"]')`, "review exited back to card list");
    // 工具栏「问 AI」入口已移除（与协同分屏的 AI 助教重复），AI 助教统一从协同分屏进入
    await evaluate(`document.querySelector('[data-testid="reader-side-tab-ai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="reader-side-ai"] input[aria-label="向 AI 助教提问"]')`, "AI tab input ready");
    const aiTabAfter = await evaluate(`({
      selected: document.querySelector('[data-testid="reader-side-tab-ai"]')?.getAttribute("aria-selected") === "true",
      noToolbarAsk: !document.querySelector('[data-testid="reader-ask-ai-page"]'),
      hasInput: Boolean(document.querySelector('[data-testid="reader-side-ai"] input[aria-label="向 AI 助教提问"]')),
    })`);
    check(
      "v1.6 书内协同侧栏：笔记 | AI 助教 | 闪卡 三段切换正常；闪卡页签列出本课闪卡并支持快捷新建（自动绑定 [[doc:d1#1]]）与一键沉浸复习；工具栏不再重复出现「问 AI」按钮，AI 助教仅从协同分屏进入",
      sideDefault.tabs.join("|") === "笔记|AI 助教|闪卡"
        && sideDefault.notesSelected && sideDefault.notesEditor && sideDefault.width >= 400
        && aiTab.selected && aiTab.hasPanel
        && fcTab.selected && fcTab.hasCourseCards && fcTab.hasNewBtn && fcTab.hasReviewBtn
        && quickCard.courseId === "c1" && quickCard.sourceType === "manual"
        && quickCard.back.includes("[[doc:d1#1]]")
        && aiTabAfter.selected && aiTabAfter.noToolbarAsk && aiTabAfter.hasInput,
      JSON.stringify({ sideDefault, aiTab, fcTab, quickCard, aiTabAfter }),
    );

    await evaluate(`document.querySelector('[data-testid="reader-back-btn"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "reader closed before split check");
    await evaluate(`(() => {
      window.__qaState.flashcards = window.__qaState.flashcards.filter((c) => c.frontMd !== "协同侧栏测试卡");
    })()`);

    // 书外分屏：开启时自动收起左侧课程栏；embedded 阅读器工具栏完整可见不被裁切
    await evaluate(`document.querySelector('[data-testid="sidebar-toggle"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('aside[aria-label="课程侧边栏"]'))`, "sidebar opened before split check");
    await evaluate(`document.querySelector('button[aria-label="分屏"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('button[aria-label="退出分屏"]'))`, "split mode enabled");
    await sleep(150);
    const splitCollapsed = await evaluate(`({
      sidebarHidden: !document.querySelector('aside[aria-label="课程侧边栏"]'),
      rightPanel: document.body.innerText.includes("右侧协同面板"),
    })`);
    await evaluate(`document.querySelector('[data-testid="doc-card-d1"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="reader-back-btn"]')) && Boolean(document.querySelector('[data-testid="reader-scroll"]'))`, "embedded reader opened in split mode");
    await waitFor(`(document.getElementById("nf-pdf-page-1")?.textContent || "").includes("Page one text")`, "embedded pdf text layer ready");
    const embeddedToolbar = await evaluate(`(() => {
      const root = document.querySelector('[data-testid="reader-scroll"]')?.closest('.rounded-2xl');
      const rect = root?.getBoundingClientRect();
      const check = (name, sel) => {
        const el = document.querySelector(sel);
        if (!el) return { name, exists: false };
        const r = el.getBoundingClientRect();
        return {
          name,
          exists: true,
          width: Math.round(r.width),
          height: Math.round(r.height),
          inReader: Boolean(rect && r.left >= rect.left - 1 && r.right <= rect.right + 1 && r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1),
          inViewport: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
          visible: r.width > 0 && r.height > 0,
        };
      };
      const bar = document.querySelector('[data-testid="reader-back-btn"]')?.closest('.border-b');
      return {
        readerRect: rect ? { left: Math.round(rect.left), right: Math.round(rect.right), top: Math.round(rect.top), bottom: Math.round(rect.bottom) } : null,
        viewport: innerWidth,
        buttons: [
          check("zoom", 'button[title="放大"]'),
          check("find", '[data-testid="reader-find-toggle"]'),
          check("bookmark", '[data-testid="reader-bookmark-toggle"]'),
          check("pageInput", 'input[aria-label="跳转页码"]'),
          check("prevPage", 'button[aria-label="上一页"]'),
          check("nextPage", 'button[aria-label="下一页"]'),
          check("modeGroup", '[role="group"][aria-label="阅读交互模式"]'),
          check("clip", 'button[aria-label="截图记笔记"]'),
          check("harness", '[data-testid="reader-send-harness"]'),
        ],
        sidePaneToggleHidden: !document.querySelector('[data-testid="reader-side-pane-toggle"]'),
        askAiToolbarRemoved: !document.querySelector('[data-testid="reader-ask-ai-page"]'),
        toolbarOverflow: bar ? bar.scrollWidth - bar.clientWidth : -1,
      };
    })()`);
    const allEmbeddedButtonsOk = embeddedToolbar.buttons.every(
      (b) => b.exists && b.visible && b.inReader && b.inViewport,
    );
    check(
      "v1.6 书外分屏：开启分屏自动收起左侧课程栏，宽度留给左书+右协同面板；embedded 阅读器隐藏书内分屏按钮与重复的「问 AI」，缩放/查找/书签/翻页/划词手写/截图/Harness 全部完整可见且不被裁切",
      splitCollapsed.sidebarHidden && splitCollapsed.rightPanel
        && embeddedToolbar.readerRect
        && embeddedToolbar.readerRect.right <= embeddedToolbar.viewport + 1
        && embeddedToolbar.sidePaneToggleHidden
        && embeddedToolbar.askAiToolbarRemoved
        && allEmbeddedButtonsOk
        && embeddedToolbar.toolbarOverflow <= 1,
      JSON.stringify({ splitCollapsed, embeddedToolbar }),
    );

    // 收尾：关闭分屏阅读器与分屏模式，恢复平板视口，避免影响后续首页 / 单词本用例。
    await evaluate(`document.querySelector('[data-testid="reader-back-btn"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="reader-back-btn"]')`, "embedded reader closed after split check");
    await evaluate(`document.querySelector('button[aria-label="退出分屏"]')?.click()`);
    await waitFor(`Boolean(document.querySelector('button[aria-label="分屏"]'))`, "split mode exited after check");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: true });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await evaluate(`(() => { window.__qaState.tinyPdf = false; })()`);

    // v1.2.0 词卡自由导入（粘贴词单 / 文章提词）+ Harness 按学习记录选易忘词做近义词/相近词例句对比。
    await evaluate(`document.querySelector('[data-testid="course-back-home"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "back to home before vocab import");
    await evaluate(`document.querySelector('[data-testid="home-start-vocab"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-center"]')`, "vocab center reopened for import");
    await waitFor(`document.querySelector('[data-testid="vocab-import-open"]')`, "vocab import button visible");
    await evaluate(`document.querySelector('[data-testid="vocab-import-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-import-tab-article"]')`, "article import tab visible");
    await evaluate(`document.querySelector('[data-testid="vocab-import-tab-article"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-article-textarea"]')`, "article textarea visible");
    await evaluate(`(() => {
      const area = document.querySelector('[data-testid="vocab-article-textarea"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setter.call(area, "Quantum algorithms accelerate combinatorial optimization across logistics.");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="vocab-article-extract"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="vocab-article-preview"]')`, "article candidates extracted");
    const articleExtractCount = await evaluate(`document.querySelectorAll('[data-testid="vocab-article-preview"] li').length`);
    await evaluate(`document.querySelector('[data-testid="vocab-article-confirm"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="vocab-article-preview"]')`, "article vocab imported");
    // Open Harness → click "按学习记录选易忘词做近义词对比"
    await evaluate(`document.querySelector('[data-testid="flashcards-open-harness"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="harness-pick-weak-vocab"]')`, "harness weak vocab button visible");
    await evaluate(`document.querySelector('[data-testid="harness-pick-weak-vocab"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="harness-instruction"]')?.value || "").includes("近义词")`, "harness synonym preset filled");
    const harnessVocabCheck = await evaluate(`({
      checkedCount: [...document.querySelectorAll('[data-testid="harness-card-checkbox"]')].filter((el) => el.checked).length,
      instruction: document.querySelector('[data-testid="harness-instruction"]')?.value || "",
    })`);
    await evaluate(`(() => {
      const close = [...document.querySelectorAll('button')].find((b) => b.getAttribute("aria-label") === "关闭" || (b.textContent || "").trim() === "关闭");
      close?.click();
    })()`);
    await waitFor(`!document.querySelector('[data-testid="harness-pick-weak-vocab"]')`, "harness closed after vocab check");
    check(
      "v1.2.0 文章提词入库 + Harness 按学习记录选易忘词做近义词/相近词例句对比",
      articleExtractCount >= 4
        && harnessVocabCheck.checkedCount >= 2
        && harnessVocabCheck.instruction.includes("近义词")
        && harnessVocabCheck.instruction.includes("例句"),
      JSON.stringify({ articleExtractCount, harnessVocabCheck }),
    );

    // v1.5 扇贝式英文精读：点词查释义、TTS、自动带例句入生词本、AI 语境详解、段落/全文翻译与课程笔记导入。
    await evaluate(`document.querySelector('[data-testid="vocab-tab-reading"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-reader"]')`, "article reader open");
    const articleInit = await evaluate(`({
      paragraphs: document.querySelectorAll('[data-testid^="article-paragraph-"]').length,
      hasCuriosityWord: Boolean(document.querySelector('[data-testid="article-word-curiosity"]')),
      selectedTitle: document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent?.trim() || "",
      speakBtn: Boolean(document.querySelector('[data-testid="article-word-curiosity"]')),
      bilingualTab: Boolean(document.querySelector('[data-testid="article-mode-bilingual"]')),
      translateAll: Boolean(document.querySelector('[data-testid="article-translate-all"]')),
    })`);
    check(
      "v1.5 英文精读：内置示例文章渲染段落与可点击单词，提供纯英文/中英双语切换与一键翻译全文",
      articleInit.paragraphs === 4 && articleInit.hasCuriosityWord && articleInit.selectedTitle.includes("Deliberate Practice")
        && articleInit.bilingualTab && articleInit.translateAll,
      JSON.stringify(articleInit),
    );

    // 未配置 AI 模型时，段落翻译给出友好引导
    await evaluate(`document.querySelector('[data-testid="article-translate-para-0"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-translation-error"]')`, "friendly AI missing message");
    const noAiMessage = await evaluate(`document.querySelector('[data-testid="article-translation-error"]')?.textContent || ""`);
    check(
      "v1.5 英文精读：未配置 AI 模型时段落翻译给出友好引导提示",
      noAiMessage.includes("还没配置 AI 模型"),
      noAiMessage,
    );

    // 点词查释义（在线词典返回英文释义，未命中中文时提示可配置 AI 增强）
    await evaluate(`document.querySelector('[data-testid="article-word-curiosity"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-popover-def-0"]')`, "word popover online result");
    const onlineLookup = await evaluate(`({
      word: document.querySelector('[data-testid="article-popover-word"]')?.textContent?.trim() || "",
      phonetic: document.querySelector('[data-testid="article-popover-phonetic"]')?.textContent?.trim() || "",
      def: document.querySelector('[data-testid="article-popover-def-0"]')?.textContent || "",
      notice: document.querySelector('[data-testid="article-word-popover"]')?.textContent || "",
      addText: document.querySelector('[data-testid="article-add-vocab"]')?.textContent?.trim() || "",
      hasSpeak: Boolean(document.querySelector('[data-testid="article-word-popover"] button[aria-label^="朗读"]')),
    })`);
    check(
      "v1.5 英文精读点词：展示单词、音标、词性释义与朗读按钮，并提供加入生词本/AI 语境详解",
      onlineLookup.word === "curiosity" && onlineLookup.phonetic === "/ˈkjuːriəsəti/"
        && onlineLookup.def.includes("strong desire to know") && onlineLookup.notice.includes("配置 AI 模型")
        && onlineLookup.addText.includes("加入生词本") && onlineLookup.hasSpeak,
      JSON.stringify(onlineLookup),
    );

    // 一键加入生词本：自动带上所在原句例句
    await evaluate(`document.querySelector('[data-testid="article-add-vocab"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="article-add-vocab"]')?.textContent || "").includes("已在生词本")`, "word added to vocab");
    const addedVocabCard = await evaluate(`(() => {
      const list = window.__qaState.flashcards;
      const card = [...list].reverse().find((c) => String(c.frontMd || "").toLowerCase() === "curiosity");
      return card ? { frontMd: card.frontMd, backMd: card.backMd, tags: card.tags, courseName: window.__qaState.courses.find((c) => c.id === card.courseId)?.name || "" } : null;
    })()`);
    check(
      "v1.5 英文精读加入生词本：自动填入所在原句例句，并归入独立「单词本」占位课程",
      Boolean(addedVocabCard)
        && addedVocabCard.backMd.includes("Curiosity is the engine of durable memory.")
        && addedVocabCard.backMd.includes("例句：")
        && (addedVocabCard.tags || []).includes("vocab")
        && addedVocabCard.courseName === "单词本",
      JSON.stringify(addedVocabCard),
    );

    // 配置 AI 后：AI 语境详解 + 段落翻译 + 一键翻译全文（带本地缓存）
    await evaluate(`window.__qaState.aiProviders.push({ id: "p-qa", name: "QA 模型", isDefault: true })`);
    await evaluate(`document.querySelector('[data-testid="article-ai-context"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="article-popover-chinese"]')?.textContent || "").includes("语境释义")`, "AI context explanation shown");
    const aiContextText = await evaluate(`document.querySelector('[data-testid="article-word-popover"]')?.textContent || ""`);
    await evaluate(`document.querySelector('[data-testid="article-translate-para-0"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-translation-0"]')`, "paragraph translation shown");
    await evaluate(`document.querySelector('[data-testid="article-translate-all"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-translation-3"]')`, "full article translated");
    const translationCheck = await evaluate(`({
      count: document.querySelectorAll('[data-testid^="article-translation-"]').length,
      first: document.querySelector('[data-testid="article-translation-0"]')?.textContent || "",
      cached: Object.keys(JSON.parse(localStorage.getItem("noteforge:reading_translations:v1") || "{}")).length,
      cachedDict: Object.keys(JSON.parse(localStorage.getItem("noteforge:dict_cache:v1") || "{}")).length,
    })`);
    check(
      "v1.5 英文精读：AI 语境详解 + 段落翻译 + 一键翻译全文，译文/词典写入本地缓存",
      aiContextText.includes("语境释义：好奇心") && translationCheck.count === 4
        && translationCheck.first.includes("【QA译文】") && translationCheck.cached >= 4
        && translationCheck.cachedDict >= 1,
      JSON.stringify({ aiContextText: aiContextText.slice(0, 120), translationCheck }),
    );

    // 导入英文文章：生词本已有词自动淡琥珀色下划线高亮
    await evaluate(`document.querySelector('[data-testid="article-import-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-import-textarea"]')`, "article import panel");
    await evaluate(`(() => {
      const title = document.querySelector('input[aria-label="文章标题"]');
      const setInput = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setInput.call(title, "Linear Algebra Reading");
      title.dispatchEvent(new Event("input", { bubbles: true }));
      const area = document.querySelector('[data-testid="article-import-textarea"]');
      const setArea = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      setArea.call(area, "Eigenvalue and orthogonal vectors are central to spectral theory.\\n\\nCuriosity drives memory.");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="article-import-save"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-word-eigenvalue"]')`, "imported article rendered");
    const importCheck = await evaluate(`({
      title: document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent?.trim() || "",
      paragraphs: document.querySelectorAll('[data-testid^="article-paragraph-"]').length,
      eigenvalueClass: document.querySelector('[data-testid="article-word-eigenvalue"]')?.className || "",
      curiosityClass: document.querySelector('[data-testid="article-word-curiosity"]')?.className || "",
      storedArticles: JSON.parse(localStorage.getItem("noteforge:reading_articles:v1") || "[]").length,
    })`);
    check(
      "v1.5 英文精读导入：粘贴文章保存并阅读，生词本已有词（eigenvalue/curiosity）自动高亮，文章列表持久化",
      importCheck.title === "Linear Algebra Reading" && importCheck.paragraphs === 2
        && importCheck.eigenvalueClass.includes("border-amber") && importCheck.curiosityClass.includes("border-amber")
        && importCheck.storedArticles >= 2,
      JSON.stringify(importCheck),
    );

    // 从课程空间选择已导入的笔记加载阅读
    await evaluate(`document.querySelector('[data-testid="article-picker-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid^="article-pick-note-"]')`, "course note picker options");
    const pickerCount = await evaluate(`document.querySelectorAll('[data-testid^="article-pick-note-"]').length`);
    await evaluate(`document.querySelector('[data-testid^="article-pick-note-"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="article-course-picker"]')`, "note loaded as article");
    const noteArticle = await evaluate(`({
      title: document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent?.trim() || "",
      paragraphs: document.querySelectorAll('[data-testid^="article-paragraph-"]').length,
    })`);
    check(
      "v1.5 英文精读课程联动：可从课程空间选择已导入的文本笔记加载为阅读文章",
      pickerCount >= 1 && noteArticle.title.length > 0 && noteArticle.paragraphs >= 1,
      JSON.stringify({ pickerCount, noteArticle }),
    );
    // 关闭查词浮窗，保持后续课表测试界面干净
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    await sleep(120);

    // v1.3 学期课表中枢：打开课表弹窗 → 导入 CSV 课表并自动建课 → 周课表网格展示 + 首页「今日下节课」联动
    await evaluate(`document.querySelector('[data-testid="timetable-open-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="timetable-modal"]')`, "timetable modal opened");
    await evaluate(`document.querySelector('[data-testid="timetable-import-btn"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="timetable-modal"] textarea')`, "timetable import textarea");
    await evaluate(`(() => {
      const area = document.querySelector('[data-testid="timetable-modal"] textarea');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
      const jsDay = new Date().getDay();
      const todayWd = jsDay === 0 ? 7 : jsDay;
      setter.call(area, "课程名称,星期,开始节次,结束节次,起始周,结束周,单双周,教室,老师\\n离散数学," + todayWd + ",11,12,1,18,all,教三-401,王老师");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await waitFor(`[...document.querySelectorAll('[data-testid="timetable-modal"] button')].some((b) => b.textContent?.includes("确认导入"))`, "timetable import confirm button");
    await evaluate(`([...document.querySelectorAll('[data-testid="timetable-modal"] button')].find((b) => b.textContent?.includes("确认导入")))?.click()`);
    await waitFor(`document.querySelector('[data-testid^="timetable-slot-"]')`, "timetable slot rendered in grid");
    const gridSlotText = await evaluate(`document.querySelector('[data-testid^="timetable-slot-"]')?.innerText || ""`);
    await evaluate(`document.querySelector('[aria-label="关闭课表"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="timetable-modal"]')`, "timetable modal closed");
    check(
      "v1.3 学期课表中枢：CSV 导入并自动建课、周课表网格展示与导出入口正常",
      gridSlotText.includes("离散数学") && gridSlotText.includes("教三-401"),
      JSON.stringify({ gridSlotText }),
    );

    // 返回首页，验证 v1.3 Batch 3 学习 Web 空间（首页入口 → web 极简顶栏 → 分类筛选 → 自定义书签增删 → 截图粘贴入库）
    for (let backStep = 0; backStep < 3; backStep += 1) {
      const atHome = await evaluate(`Boolean(document.querySelector('[data-testid="home-page"]'))`);
      if (atHome) break;
      await evaluate(`(() => {
        const back = document.querySelector('[data-testid="vocab-back-home"]')
          || document.querySelector('[data-testid="course-back-home"]')
          || document.querySelector('[data-testid="web-back-home"]');
        back?.click();
      })()`);
      await sleep(220);
    }
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "back to home before web hub checks");
    // v1.3 Batch 3: 学习 Web 空间（首页入口 → web 极简顶栏 → 分类筛选 → 自定义书签增删 → 截图粘贴入库）
    const homeWebCard = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="home-web-card"]');
      const text = (card?.innerText || "").replace(/\\s+/g, " ");
      return {
        exists: Boolean(card),
        hasOpen: Boolean(document.querySelector('[data-testid="home-web-open"]')),
        chips: card ? card.querySelectorAll('[data-testid^="home-web-chip-"]').length : 0,
        text,
      };
    })()`);
    check(
      "v1.3 学习 Web 首页入口：显眼卡片展示常用站点芯片并进入完整空间",
      homeWebCard.exists && homeWebCard.hasOpen && homeWebCard.chips >= 4
        && homeWebCard.text.includes("学习 Web") && homeWebCard.text.includes("B 站学习区"),
      JSON.stringify(homeWebCard),
    );
    await evaluate(`document.querySelector('[data-testid="home-web-open"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-hub-panel"]')`, "web hub panel");
    const webChrome = await evaluate(`(() => {
      const header = document.querySelector("header");
      return {
        back: Boolean(document.querySelector('[data-testid="web-back-home"]')),
        headerText: (header?.innerText || "").replace(/\\s+/g, " "),
        hasCourseNav: Boolean(document.querySelector('nav[aria-label="主工作区切换"]')),
        hasSidebarToggle: Boolean(document.querySelector('[data-testid="sidebar-toggle"]')),
        hasUrlInput: Boolean(document.querySelector('[data-testid="web-url-input"]')),
        hasTargetCourse: Boolean(document.querySelector('[data-testid="web-target-course"]')),
        targetValue: document.querySelector('[data-testid="web-target-course"]')?.value || "",
      };
    })()`);
    check(
      "v1.3 学习 Web 极简顶栏：← 首页 + 学习 Web，隐藏课程 4 Tab，地址栏与目标课程就绪",
      webChrome.back && webChrome.headerText.includes("学习 Web")
        && !webChrome.hasCourseNav && !webChrome.hasSidebarToggle
        && webChrome.hasUrlInput && webChrome.hasTargetCourse && webChrome.targetValue === "c1",
      JSON.stringify(webChrome),
    );

    await evaluate(`document.querySelector('[data-testid="web-category-drive"]')?.click()`);
    await sleep(120);
    const webDrive = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="web-bookmarks-card"]');
      const text = card?.innerText || "";
      return {
        pressed: document.querySelector('[data-testid="web-category-drive"]')?.getAttribute("aria-selected") || "",
        hasQuark: text.includes("夸克网盘"),
        hasBaidu: text.includes("百度网盘"),
        hasAlipan: text.includes("阿里云盘"),
        hasOneDrive: text.includes("OneDrive"),
        hidesBilibili: !text.includes("B 站学习区"),
      };
    })()`);
    check(
      "v1.3 学习 Web 分类筛选：常用网盘分类仅显示 4 个网盘书签",
      webDrive.pressed === "true" && webDrive.hasQuark && webDrive.hasBaidu
        && webDrive.hasAlipan && webDrive.hasOneDrive && webDrive.hidesBilibili,
      JSON.stringify(webDrive),
    );
    await evaluate(`document.querySelector('[data-testid="web-category-all"]')?.click()`);
    await sleep(100);

    // 自定义书签新增 / 编辑 / 删除 + 危险协议拦截
    await evaluate(`document.querySelector('[data-testid="web-add-bookmark-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-bookmark-form"]')`, "web bookmark form");
    await evaluate(`(() => {
      const setValue = (el, value) => {
        const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
        el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="web-bookmark-name"]'), "学校教务系统");
      setValue(document.querySelector('[data-testid="web-bookmark-url"]'), "jw.example.edu.cn");
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-bookmark-save"]')?.click()`);
    await waitFor(`[...document.querySelectorAll('[data-testid^="web-bookmark-"]')].some((el) => (el.innerText || "").includes("学校教务系统"))`, "custom bookmark added");
    const customAdded = await evaluate(`(() => {
      const list = JSON.parse(localStorage.getItem("noteforge:web-hub:v1") || "[]");
      const item = list.find((b) => b.name === "学校教务系统");
      return { id: item?.id || "", url: item?.url || "", category: item?.category || "", builtIn: item?.builtIn };
    })()`);
    check(
      "v1.3 学习 Web 自定义书签：自动补全 https:// 并写入 localStorage",
      customAdded.id.startsWith("web-") && customAdded.url === "https://jw.example.edu.cn/"
        && customAdded.category === "custom" && customAdded.builtIn === false,
      JSON.stringify(customAdded),
    );

    // 危险协议拦截提示
    await evaluate(`document.querySelector('[data-testid="web-add-bookmark-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-bookmark-form"]')`, "web bookmark form for invalid url");
    await evaluate(`(() => {
      const setValue = (el, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setValue(document.querySelector('[data-testid="web-bookmark-name"]'), "危险链接");
      setValue(document.querySelector('[data-testid="web-bookmark-url"]'), "javascript:alert(1)");
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-bookmark-save"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-bookmark-error"]')`, "invalid url rejected");
    const invalidUrlBlocked = await evaluate(`({
      error: document.querySelector('[data-testid="web-bookmark-error"]')?.textContent?.trim() || "",
      stillOpen: Boolean(document.querySelector('[data-testid="web-bookmark-form"]')),
      count: JSON.parse(localStorage.getItem("noteforge:web-hub:v1") || "[]").length,
    })`);
    check(
      "v1.3 学习 Web 书签安全：拒绝 javascript: 等危险协议并保留表单提示",
      invalidUrlBlocked.error.includes("http") && invalidUrlBlocked.stillOpen && invalidUrlBlocked.count === 19,
      JSON.stringify(invalidUrlBlocked),
    );
    await evaluate(`document.querySelector('[data-testid="web-bookmark-form"] button[type="button"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="web-bookmark-form"]')`, "bookmark form closed");

    // 删除自定义书签
    await evaluate(`document.querySelector('[data-testid="web-bookmark-delete-${customAdded.id}"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="web-bookmark-${customAdded.id}"]')`, "custom bookmark deleted");
    const afterDelete = await evaluate(`JSON.parse(localStorage.getItem("noteforge:web-hub:v1") || "[]").length`);
    check("v1.3 学习 Web 自定义书签删除：从列表与 localStorage 同步移除", afterDelete === 18, `count=${afterDelete}`);

    // 地址栏打开：调用原生独立学习窗口命令并自动补全协议
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="web-url-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "www.icourse163.org");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-open-url"]')?.click()`);
    await waitFor(`(window.__qaState.openedStudyWeb || []).some((item) => item.url === "https://www.icourse163.org/")`, "study web window invoked");
    const openedWeb = await evaluate(`window.__qaState.openedStudyWeb || []`);
    check(
      "v1.3 学习 Web 打开网址：自动补全 https 并调用原生学习窗口（桌面 open_study_web_window / Android StudyWebActivity）",
      openedWeb.some((item) => item.url === "https://www.icourse163.org/"),
      JSON.stringify(openedWeb),
    );

    // 网课截图粘贴 / 选择图片 → 收入错题本（OCR + 错题笔记 + FSRS 闪卡）
    await evaluate(`(() => {
      const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==";
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const file = new File([bytes], "web-course.png", { type: "image/png" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('[data-testid="web-clip-file-input"]');
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await waitFor(`document.querySelector('[data-testid="web-clip-preview"]')`, "web clip preview after paste/select");
    const clipEntry = await evaluate(`(() => ({
      preview: Boolean(document.querySelector('[data-testid="web-clip-preview"]')),
      modeNote: Boolean(document.querySelector('[data-testid="web-clip-mode-note"]')),
      modeMistake: Boolean(document.querySelector('[data-testid="web-clip-mode-mistake"]')),
      modeHarness: Boolean(document.querySelector('[data-testid="web-clip-mode-harness"]')),
      importEnabled: !document.querySelector('[data-testid="web-clip-import-btn"]')?.disabled,
    }))()`);
    check(
      "v1.3 网课截图快速导入区：粘贴 / 选择截图即时预览，支持 笔记 / 错题本 / Harness 三种入库方式",
      clipEntry.preview && clipEntry.modeNote && clipEntry.modeMistake
        && clipEntry.modeHarness && clipEntry.importEnabled,
      JSON.stringify(clipEntry),
    );
    await evaluate(`document.querySelector('[data-testid="web-clip-mode-mistake"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-clip-reason"]')`, "web clip mistake reason selector");
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="web-clip-note"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "网课极限题");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-clip-import-btn"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="web-clip-status"]')?.textContent || "").includes("错题本")`, "web clip imported as mistake");
    const clipImported = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => n.title === "网课极限题");
      const card = note ? window.__qaState.flashcards.find((c) => c.noteId === note.id) : null;
      return {
        noteId: note?.id || "",
        noteType: note?.noteType || "",
        tags: note?.tags || [],
        hasStem: (note?.contentMd || "").includes("## 题干"),
        hasSolution: (note?.contentMd || "").includes("## 解析"),
        hasClip: (note?.contentMd || "").includes("noteforge-clip://"),
        hasOcr: (note?.contentMd || "").includes("OCR"),
        cardLinked: card?.noteId === note?.id,
        cardFront: card?.frontMd || "",
        captures: (window.__qaState.harnessCaptures || []).length,
      };
    })()`);
    check(
      "v1.3 网课截图收入错题本：复用本地 OCR 生成结构化错题笔记 + 关联 FSRS 重刷闪卡",
      clipImported.noteType === "mistake" && clipImported.tags.includes("错因：概念不清")
        && clipImported.hasStem && clipImported.hasSolution && clipImported.hasClip
        && clipImported.hasOcr && clipImported.cardLinked && clipImported.cardFront.includes("noteforge-clip://")
        && clipImported.captures >= 1,
      JSON.stringify(clipImported),
    );

    // v1.3 Batch 4: 免费网页 AI 分组 + openExternal 标记 + URL 一键剪藏
    await evaluate(`document.querySelector('[data-testid="web-category-ai"]')?.click()`);
    await sleep(120);
    const aiCategory = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="web-bookmarks-card"]');
      const text = card?.innerText || "";
      return {
        pressed: document.querySelector('[data-testid="web-category-ai"]')?.getAttribute("aria-selected") || "",
        hasDeepSeek: text.includes("DeepSeek"),
        hasGemini: text.includes("Gemini"),
        hasChatGPT: text.includes("ChatGPT"),
        externalButtons: card ? card.querySelectorAll('[data-testid^="web-bookmark-external-"]').length : 0,
        hidesBilibili: !text.includes("B 站学习区"),
      };
    })()`);
    check(
      "v1.3 Batch 4 免费网页 AI 分组：内置 6 个 AI 书签并标记系统浏览器打开",
      aiCategory.pressed === "true" && aiCategory.hasDeepSeek && aiCategory.hasGemini
        && aiCategory.hasChatGPT && aiCategory.externalButtons >= 6 && aiCategory.hidesBilibili,
      JSON.stringify(aiCategory),
    );
    await evaluate(`document.querySelector('[data-testid="web-bookmark-external-builtin-ai-deepseek"]')?.click()`);
    await waitFor(`(window.__qaState.openedUrls || []).some((url) => url === "https://chat.deepseek.com/")`, "deepseek external browser opened");
    const openedUrls = await evaluate(`window.__qaState.openedUrls || []`);
    check(
      "v1.3 Batch 4 免费网页 AI 系统浏览器打开：调用 open_external_url 而非代理/注入",
      openedUrls.includes("https://chat.deepseek.com/"),
      JSON.stringify(openedUrls),
    );
    await evaluate(`document.querySelector('[data-testid="web-category-all"]')?.click()`);
    await sleep(80);

    // URL 一键剪藏：抓取 → 清洗 Markdown 预览 → 送入英文精读
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="web-url-clip-input"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      setter.call(input, "https://example.com/deliberate-practice");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="web-url-clip-fetch"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="web-url-clip-preview"]')`, "web url clip preview");
    const webClipPreview = await evaluate(`(() => {
      const preview = document.querySelector('[data-testid="web-url-clip-preview"]');
      const text = preview?.innerText || "";
      return {
        hasTitle: text.includes("Deliberate Practice Guide"),
        hasLink: text.includes("原文链接：https://example.com/deliberate-practice"),
        hasList: text.includes("- Focus on weakness"),
        hidesScript: !text.includes("alert(1)"),
        hasSaveNote: Boolean(document.querySelector('[data-testid="web-url-clip-save-note"]')),
        hasSendReading: Boolean(document.querySelector('[data-testid="web-url-clip-send-reading"]')),
        fetched: (window.__qaState.fetchedUrls || []).includes("https://example.com/deliberate-practice"),
      };
    })()`);
    check(
      "v1.3 Batch 4 URL 一键剪藏（学习 Web）：后端抓取清洗为干净 Markdown 并提供存笔记 / 送入精读入口",
      webClipPreview.hasTitle && webClipPreview.hasLink && webClipPreview.hasList
        && webClipPreview.hidesScript && webClipPreview.hasSaveNote
        && webClipPreview.hasSendReading && webClipPreview.fetched,
      JSON.stringify(webClipPreview),
    );
    await evaluate(`document.querySelector('[data-testid="web-url-clip-send-reading"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-reader"]')`, "clipped article sent to reading");
    const sentReading = await evaluate(`(() => ({
      title: document.querySelector('[data-testid="article-select"]')?.selectedOptions?.[0]?.textContent || "",
      hasClippedContent: (document.querySelector('[data-testid="article-reader"]')?.innerText || "").toLowerCase().includes("deliberate practice"),
    }))()`);
    check(
      "v1.3 Batch 4 网页剪藏送入英文精读：自动写入文章列表并切换到精读页面",
      sentReading.title.includes("Deliberate Practice Guide") && sentReading.hasClippedContent,
      JSON.stringify(sentReading),
    );

    // 精听 / 写作批改模式切换 + 阅读器 URL 剪藏入口
    await evaluate(`document.querySelector('[data-testid="article-study-listening"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-listening-panel"]')`, "listening panel");
    const listeningUi = await evaluate(`(() => ({
      panel: Boolean(document.querySelector('[data-testid="article-listening-panel"]')),
      sentences: document.querySelectorAll('[data-testid^="article-sentence-"]').length,
      play: Boolean(document.querySelector('[data-testid="article-listen-play-0"]')),
      speed075: Boolean(document.querySelector('[data-testid="article-listen-speed-0.75"]')),
      speed1: Boolean(document.querySelector('[data-testid="article-listen-speed-1"]')),
      speed125: Boolean(document.querySelector('[data-testid="article-listen-speed-1.25"]')),
      loop: Boolean(document.querySelector('[data-testid="article-listen-loop"]')),
      masked: (document.querySelector('[data-testid="article-sentence-text-0"]')?.innerText || "").includes("•"),
      input: Boolean(document.querySelector('[data-testid="article-dictation-input-0"]')),
      checkBtn: Boolean(document.querySelector('[data-testid="article-dictation-check-0"]')),
    }))()`);
    check(
      "v1.3 Batch 4 精听 / 听写模式：逐句切分、单句播放、循环、0.75x/1.0x/1.25x 倍速与默认遮盖原文",
      listeningUi.panel && listeningUi.sentences >= 2 && listeningUi.play
        && listeningUi.speed075 && listeningUi.speed1 && listeningUi.speed125
        && listeningUi.loop && listeningUi.masked && listeningUi.input && listeningUi.checkBtn,
      JSON.stringify(listeningUi),
    );
    await evaluate(`(() => {
      const input = document.querySelector('[data-testid="article-dictation-input-0"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(input, "Learning a language requires deliberate");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="article-dictation-check-0"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-dictation-diff-0"]')`, "dictation diff rendered");
    const dictationDiff = await evaluate(`(() => {
      const diff = document.querySelector('[data-testid="article-dictation-diff-0"]');
      const text = diff?.innerText || "";
      return {
        rendered: Boolean(diff),
        hasHint: text.includes("漏写") || text.includes("多写") || text.includes("拼写") || text.includes("未写完") || text.length > 10,
        hasWrongWords: Boolean(document.querySelector('[data-testid="article-dictation-wrong-0"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 听写核对：复用 spellDiff 逐字标错并支持错词加入单词本",
      dictationDiff.rendered && dictationDiff.hasHint && dictationDiff.hasWrongWords,
      JSON.stringify(dictationDiff),
    );

    await evaluate(`document.querySelector('[data-testid="article-study-writing"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-writing-panel"]')`, "writing panel");
    const writingUi = await evaluate(`(() => {
      const level = document.querySelector('[data-testid="article-writing-level"]');
      return {
        panel: Boolean(document.querySelector('[data-testid="article-writing-panel"]')),
        input: Boolean(document.querySelector('[data-testid="article-writing-input"]')),
        levels: level ? level.options.length : 0,
        hasAiCorrect: Boolean(document.querySelector('[data-testid="article-writing-ai-correct"]')),
        hasWebAiSelect: Boolean(document.querySelector('[data-testid="article-writing-webai-select"]')),
        hasCopyOpen: Boolean(document.querySelector('[data-testid="article-writing-copy-open"]')),
        hasPaste: Boolean(document.querySelector('[data-testid="article-writing-paste"]')),
        hasRender: Boolean(document.querySelector('[data-testid="article-writing-render"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 写作批改模式：四档目标 + 自带 AI 一键批改与免费网页 AI 复制/回填双通道",
      writingUi.panel && writingUi.input && writingUi.levels === 4 && writingUi.hasAiCorrect
        && writingUi.hasWebAiSelect && writingUi.hasCopyOpen && writingUi.hasPaste && writingUi.hasRender,
      JSON.stringify(writingUi),
    );
    await evaluate(`(() => {
      const paste = document.querySelector('[data-testid="article-writing-paste"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(paste, "## 总评\\n\\n整体不错\\n\\n## 地道表达\\n- **be fond of**：喜欢");
      paste.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="article-writing-render"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-writing-result"]')`, "writing result rendered");
    const writingRendered = await evaluate(`(() => {
      const result = document.querySelector('[data-testid="article-writing-result"]');
      const text = result?.innerText || "";
      return {
        rendered: text.includes("整体不错"),
        phraseChip: Boolean(document.querySelector('[data-testid="article-writing-add-phrase-be fond of"]')),
        saveNote: Boolean(document.querySelector('[data-testid="article-writing-save-note"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 写作批改回填：粘贴网页 AI 回复渲染 Markdown 并提取地道表达一键加词本",
      writingRendered.rendered && writingRendered.phraseChip && writingRendered.saveNote,
      JSON.stringify(writingRendered),
    );

    // 阅读器内 URL 一键剪藏入口
    await evaluate(`document.querySelector('[data-testid="article-study-reading"]')?.click()`);
    await evaluate(`document.querySelector('[data-testid="article-clip-toggle"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="article-clip-panel"]')`, "article clip panel");
    const articleClipEntry = await evaluate(`(() => ({
      input: Boolean(document.querySelector('[data-testid="article-clip-url-input"]')),
      fetch: Boolean(document.querySelector('[data-testid="article-clip-fetch"]')),
      panel: Boolean(document.querySelector('[data-testid="article-clip-panel"]')),
    }))()`);
    check(
      "v1.3 Batch 4 阅读器 URL 一键剪藏入口：抓取预览后支持存为课程笔记 / 送入英文精读",
      articleClipEntry.panel && articleClipEntry.input && articleClipEntry.fetch,
      JSON.stringify(articleClipEntry),
    );

    // 返回首页：0 元本地周报 + 免费网页 AI 通道
    await evaluate(`document.querySelector('[data-testid="vocab-back-home"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "back to home from vocab after clipping");

    const digestCard = await evaluate(`(() => {
      const card = document.querySelector('[data-testid="home-digest-card"]');
      return {
        exists: Boolean(card),
        hasWeekly: Boolean(document.querySelector('[data-testid="home-digest-weekly"]')),
        hasSprint: Boolean(document.querySelector('[data-testid="home-digest-sprint"]')),
        hasAutoWeekly: Boolean(document.querySelector('[data-testid="home-digest-auto-weekly"]')),
        text: (card?.innerText || "").replace(/\\s+/g, " "),
      };
    })()`);
    check(
      "v1.3 Batch 4 首页学习周报 & 考前冲刺入口：0 元本地默认 + 每周自动刷新开关",
      digestCard.exists && digestCard.hasWeekly && digestCard.hasSprint && digestCard.hasAutoWeekly
        && digestCard.text.includes("学习周报") && digestCard.text.includes("0 元"),
      JSON.stringify(digestCard),
    );

    await evaluate(`document.querySelector('[data-testid="home-digest-weekly"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="digest-drawer"]')`, "digest drawer opened");
    const localWeekly = await evaluate(`(() => {
      const markdown = document.querySelector('[data-testid="digest-markdown"]');
      const text = markdown?.innerText || "";
      const title = document.querySelector('[data-testid="digest-title"]')?.textContent?.trim() || "";
      return {
        title,
        hasOverview: text.includes("本周概览"),
        hasFocusTable: text.includes("分科专注时长"),
        hasAction: text.includes("下周行动建议"),
        hasLocalNote: Boolean(document.querySelector('[data-testid="digest-local-note"]')),
        hasSaveNote: Boolean(document.querySelector('[data-testid="digest-save-note"]')),
        hasHarness: Boolean(document.querySelector('[data-testid="digest-send-harness"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 首页 0 元本地周报：纯本地算法秒出完整 Markdown 周报并可存笔记 / 交 Harness",
      localWeekly.title.includes("本周学习复盘") && localWeekly.hasOverview && localWeekly.hasFocusTable
        && localWeekly.hasAction && localWeekly.hasLocalNote && localWeekly.hasSaveNote && localWeekly.hasHarness,
      JSON.stringify(localWeekly),
    );

    await evaluate(`document.querySelector('[data-testid="digest-channel-webai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="digest-webai-panel"]')`, "digest web ai panel");
    const webAiChannel = await evaluate(`(() => {
      const select = document.querySelector('[data-testid="digest-webai-select"]');
      const options = select ? Array.from(select.options).map((o) => o.textContent || "") : [];
      return {
        options: options.length,
        hasDeepSeek: options.some((o) => o.includes("DeepSeek")),
        hasGeminiExternal: options.some((o) => o.includes("Gemini") && o.includes("系统浏览器")),
        hasCopyOpen: Boolean(document.querySelector('[data-testid="digest-copy-open-webai"]')),
        hasPaste: Boolean(document.querySelector('[data-testid="digest-paste-reply"]')),
        hasApply: Boolean(document.querySelector('[data-testid="digest-apply-reply"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 首页免费网页 AI 通道：内置 DeepSeek / Gemini 选项，复制 Prompt 打开网页并粘贴写回（零风控）",
      webAiChannel.options >= 6 && webAiChannel.hasDeepSeek && webAiChannel.hasGeminiExternal
        && webAiChannel.hasCopyOpen && webAiChannel.hasPaste && webAiChannel.hasApply,
      JSON.stringify(webAiChannel),
    );
    await evaluate(`(() => {
      const paste = document.querySelector('[data-testid="digest-paste-reply"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      setter.call(paste, "## AI 深度复盘\\n\\n- 本周保持节奏，优先重刷错题。");
      paste.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await evaluate(`document.querySelector('[data-testid="digest-apply-reply"]')?.click()`);
    await waitFor(`(document.querySelector('[data-testid="digest-markdown"]')?.innerText || "").includes("AI 深度复盘")`, "digest reply applied");
    const replyApplied = await evaluate(`({
      applied: (document.querySelector('[data-testid="digest-markdown"]')?.innerText || "").includes("AI 深度复盘"),
      stored: (localStorage.getItem("noteforge:latest-digest:v1") || "").includes("AI 深度复盘"),
    })`);
    check(
      "v1.3 Batch 4 复盘粘贴写回：网页 AI 回复渲染进复盘并持久化到 localStorage",
      replyApplied.applied && replyApplied.stored,
      JSON.stringify(replyApplied),
    );

    await evaluate(`document.querySelector('[data-testid="digest-channel-ai"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="digest-ai-panel"]')`, "digest ai panel");
    const aiChannel = await evaluate(`({
      hasGenerate: Boolean(document.querySelector('[data-testid="digest-ai-generate"]')),
      hasHarness: Boolean(document.querySelector('[data-testid="digest-send-harness"]')),
    })`);
    check(
      "v1.3 Batch 4 进阶 AI 通道：已配置模型 / Ollama 一键生成入口 + Harness 深度复盘入队",
      aiChannel.hasGenerate && aiChannel.hasHarness,
      JSON.stringify(aiChannel),
    );

    await evaluate(`document.querySelector('[data-testid="digest-save-note"]')?.click()`);
    await waitFor(`(window.__qaState.notes || []).some((n) => (n.tags || []).includes("学习复盘"))`, "digest saved as note");
    const digestSavedNote = await evaluate(`(() => {
      const note = window.__qaState.notes.find((n) => (n.tags || []).includes("学习复盘"));
      return { title: note?.title || "", content: (note?.contentMd || "").includes("AI 深度复盘") };
    })()`);
    check(
      "v1.3 Batch 4 复盘一键存为课程笔记：写入笔记库并附带学习复盘标签",
      digestSavedNote.title.includes("本周学习复盘") && digestSavedNote.content,
      JSON.stringify(digestSavedNote),
    );

    await evaluate(`document.querySelector('[data-testid="digest-close"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="digest-drawer"]')`, "digest drawer closed");
    await evaluate(`document.querySelector('[data-testid="home-digest-sprint"]')?.click()`);
    await waitFor(`document.querySelector('[data-testid="digest-drawer"]')`, "sprint digest opened");
    const sprintDigest = await evaluate(`(() => {
      const text = document.querySelector('[data-testid="digest-markdown"]')?.innerText || "";
      const title = document.querySelector('[data-testid="digest-title"]')?.textContent?.trim() || "";
      return {
        title,
        hasOverview: text.includes("冲刺总览"),
        hasDaily: text.includes("每日冲刺清单"),
        hasMistakeTask: text.includes("错题重刷"),
        hasFlashcardTask: text.includes("闪卡复习"),
        hasCourseSelect: Boolean(document.querySelector('[data-testid="digest-sprint-course"]')),
      };
    })()`);
    check(
      "v1.3 Batch 4 首页 0 元考前冲刺：本地算法按剩余天数（最多 7 天）拆出每日错题重刷 + 闪卡 + DDL 清单",
      sprintDigest.title.includes("考前冲刺计划") && sprintDigest.hasOverview && sprintDigest.hasDaily
        && sprintDigest.hasMistakeTask && sprintDigest.hasFlashcardTask && sprintDigest.hasCourseSelect,
      JSON.stringify(sprintDigest),
    );
    await evaluate(`document.querySelector('[data-testid="digest-close"]')?.click()`);
    await waitFor(`!document.querySelector('[data-testid="digest-drawer"]')`, "sprint digest closed");

    // v1.6.x 首页 Bento 重排（xl+ 12 列等高网格三行，<xl 单列堆叠，无横向溢出）
    const homeLayoutProbe = async (label) =>
      evaluate(`(() => {
        const page = document.querySelector('[data-testid="home-page"]');
        if (!page) return { label: "${label}", missing: true };
        const rect = (sel) => {
          const el = document.querySelector('[data-testid="' + sel + '"]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height) };
        };
        const wrap = page.parentElement;
        const main = wrap ? wrap.parentElement : null;
        const tracks = (el) => (el ? getComputedStyle(el).gridTemplateColumns.split(" ").filter((t) => t && t !== "none").length : 0);
        const cardIds = ["home-hero", "home-timetable-card", "home-action-flow", "home-course-space", "home-focus-card", "home-wordbook", "home-quick-bar", "home-web-card", "home-digest-card"];
        const cardOverflow = {};
        for (const id of cardIds) {
          const card = document.querySelector('[data-testid="' + id + '"]');
          if (!card) { cardOverflow[id] = -1; continue; }
          const cr = card.getBoundingClientRect();
          let worst = 0;
          for (const el of card.querySelectorAll("*")) {
            const cs = getComputedStyle(el);
            if (cs.display === "none" || cs.visibility === "hidden") continue;
            const er = el.getBoundingClientRect();
            if (er.width === 0 || er.height === 0) continue;
            const d = Math.max(er.right - cr.right, cr.left - er.left);
            if (d > worst) worst = d;
          }
          cardOverflow[id] = Math.round(worst);
        }
        const primaries = {};
        for (const id of ["home-hero", "home-course-space", "home-focus-card", "home-wordbook", "home-quick-bar"]) {
          const sec = document.querySelector('[data-testid="' + id + '"]');
          primaries[id] = sec ? sec.querySelectorAll(".btn-primary").length : -1;
        }
        const tinyText = [];
        for (const el of page.querySelectorAll("p, span, a, button, li, b")) {
          if (!el.childNodes.length || !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const fs = parseFloat(cs.fontSize);
          if (el.getAttribute("aria-hidden") === "true" || el.closest('[aria-hidden="true"]')) continue;
          if (fs < 11.9) tinyText.push((el.textContent || "").trim().slice(0, 12) + "@" + fs);
        }
        return {
          label: "${label}",
          viewport: window.innerWidth,
          display: getComputedStyle(page).display,
          gridTracks: tracks(page),
          wrapWidth: wrap ? Math.round(wrap.getBoundingClientRect().width) : 0,
          cards: {
            hero: rect("home-hero"),
            timetable: rect("home-timetable-card"),
            timeline: rect("home-action-flow"),
            course: rect("home-course-space"),
            focus: rect("home-focus-card"),
            wordbook: rect("home-wordbook"),
            quick: rect("home-quick-bar"),
            web: rect("home-web-card"),
            digest: rect("home-digest-card"),
            heroCta: rect("home-hero-cta"),
            slot: rect("home-hero-slot"),
          },
          primaries,
          tinyText: tinyText.slice(0, 8),
          courseCols: (() => { const g = document.querySelector('[data-testid="home-course-space"] .grid-cols-2'); return g ? tracks(g) : 0; })(),
          cardOverflow,
          maxCardOverflow: Math.max(...Object.values(cardOverflow)),
          overflow: Math.max(
            document.documentElement.scrollWidth - window.innerWidth,
            document.body.scrollWidth - window.innerWidth,
            main ? main.scrollWidth - main.clientWidth : 0,
          ),
        };
      })()`);
    // 桌面 xl+：12 列等高网格 —— 第一行 Hero（span 12），第二行课程空间(8) + 右栏专注/单词书(4) 底部对齐，第三行细快捷条（span 12）
    const wideHomeOk = (probe, minWrap, maxWrap) => {
      if (probe.missing) return false;
      const k = probe.cards || {};
      if (!k.hero || !k.course || !k.focus || !k.wordbook || !k.quick || !k.web || !k.digest || !k.timeline) return false;
      return probe.display === "grid" && probe.gridTracks === 12
        && k.hero.left === k.quick.left && k.hero.right === k.quick.right
        && k.course.left === k.hero.left
        && k.focus.left >= k.course.right && k.focus.right === k.hero.right
        && k.focus.top === k.course.top
        && Math.abs(k.course.height - (k.focus.height + 16 + k.wordbook.height)) <= 3
        && Math.abs(k.wordbook.bottom - k.course.bottom) <= 3
        && k.quick.top >= k.course.bottom
        && k.timeline.left > k.hero.left + Math.round(k.hero.width * 0.5)
        && k.web.left >= k.quick.left && k.digest.left >= k.web.right
        && probe.courseCols >= 2
        && probe.primaries["home-hero"] <= 1 && probe.primaries["home-course-space"] === 0
        && probe.primaries["home-focus-card"] <= 1 && probe.primaries["home-wordbook"] <= 1
        && probe.primaries["home-quick-bar"] <= 1
        && probe.tinyText.length === 0
        && probe.wrapWidth >= minWrap && probe.wrapWidth <= maxWrap
        && probe.maxCardOverflow <= 1
        && probe.overflow <= 1;
    };
    // 平板/窄屏（<xl）：单列堆叠 —— Hero → 课程空间 → 专注 → 单词书 → 快捷条，无横向溢出
    const stackedHomeOk = (probe) => {
      if (probe.missing) return false;
      const k = probe.cards || {};
      if (!k.hero || !k.course || !k.focus || !k.wordbook || !k.quick) return false;
      const sameCol = (a, b) => Math.abs(a.left - b.left) <= 1 && Math.abs(a.width - b.width) <= 1;
      return probe.display === "grid" && probe.gridTracks === 1
        && sameCol(k.hero, k.course) && sameCol(k.course, k.focus) && sameCol(k.focus, k.wordbook) && sameCol(k.wordbook, k.quick)
        && k.hero.bottom <= k.course.top && k.course.bottom <= k.focus.top
        && k.focus.bottom <= k.wordbook.top && k.wordbook.bottom <= k.quick.top
        && probe.tinyText.length === 0
        && probe.maxCardOverflow <= 1
        && probe.overflow <= 1;
    };

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await sleep(320);
    await waitFor(`document.querySelector('[data-testid="home-page"]')`, "home ready for widescreen layout probe 1440");
    const home1440 = await homeLayoutProbe("1440");
    check(
      "v1.6.x 宽屏 1440 首页 Bento 三行布局：Hero(12) → 课程空间(8)+专注/单词书(4) 底部对齐 → 细快捷条(12)，每区 ≤1 主按钮、无越界、无横向溢出",
      wideHomeOk(home1440, 1380, 1400),
      JSON.stringify(home1440),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await sleep(320);
    const home1920 = await homeLayoutProbe("1920");
    check(
      "v1.6.x 宽屏 1920 首页 Bento 布局：内容容器 1640px 铺满，三行比例均衡、无越界、无横向溢出",
      wideHomeOk(home1920, 1632, 1640),
      JSON.stringify(home1920),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(320);
    const home1280 = await homeLayoutProbe("1280");
    check(
      "v1.6.x 最窄宽屏 1280 首页 Bento 布局：xl 断点刚触发时三行仍等比落位、各行底部对齐、无横向溢出",
      wideHomeOk(home1280, 1228, 1234),
      JSON.stringify(home1280),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
    await sleep(320);
    const home1024 = await homeLayoutProbe("1024");
    check(
      "v1.6.x 平板竖屏 1024 首页：xl 以下自动收拢为单列堆叠（Hero → 课程空间 → 专注 → 单词书 → 快捷条），无越界无溢出",
      stackedHomeOk(home1024),
      JSON.stringify(home1024),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 1, mobile: true });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await sleep(320);
    const home768 = await homeLayoutProbe("768");
    check(
      "v1.6.x 平板 768 首页：单列堆叠、卡片无越界、无横向溢出",
      stackedHomeOk(home768),
      JSON.stringify(home768),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await sleep(320);
    const home390 = await homeLayoutProbe("390");
    check(
      "v1.6.x 手机 390 首页：单列流式堆叠，卡片无越界、无横向溢出",
      stackedHomeOk(home390),
      JSON.stringify(home390),
    );

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await sleep(320);
    await sleep(220);
    // Final: no runtime errors accumulated during the whole flow.
    const finalErrors = await evaluate(`window.__qaErrors.slice()`);
    check("7. 全流程无未捕获运行时报错", finalErrors.length === 0, JSON.stringify(finalErrors));

    const invoked = await evaluate(`Array.from(new Set(window.__qaCalls))`);
    console.log(`\nMocked IPC commands used: ${invoked.join(", ")}`);
  } finally {
    try {
      cdp?.close();
    } catch {
      // ignore
    }
    browser.kill();
    server.close();
    await sleep(250);
    try {
      fs.rmSync(profileDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }

  console.log(`\nQA smoke: ${results.length - failures.length}/${results.length} passed`);
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("QA smoke crashed:", err);
  process.exitCode = 1;
});
