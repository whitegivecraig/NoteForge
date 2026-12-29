import { useEffect, useMemo, useRef, useState } from "react";
import JSZip from "jszip";
import {
  api,
  type Course,
  type ImportPreview,
  type ImportTextFile,
} from "../lib/api";
import { errorMessage } from "../lib/format";
import { saveExportBlob } from "../lib/exportFile";
import { DatabaseIcon, LoaderIcon } from "./Icons";

interface DataTransferPanelProps {
  courses: Course[];
  selectedCourseId: string | null;
  onChanged: () => void | Promise<void>;
}

type PreviewState =
  | { kind: "markdown"; preview: ImportPreview; files: ImportTextFile[] }
  | { kind: "flashcards"; preview: ImportPreview; content: string };

interface NativeFolderBridge {
  pickMarkdownFolder?: (requestId: string) => void;
}

function getNativeFolderBridge(): NativeFolderBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { NoteForgeNative?: NativeFolderBridge }).NoteForgeNative;
}

function safeFileName(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim();
  return cleaned || fallback;
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

function relativePathOf(file: File): string {
  const withPath = file as File & { webkitRelativePath?: string };
  return withPath.webkitRelativePath && withPath.webkitRelativePath.length > 0
    ? withPath.webkitRelativePath
    : file.name;
}

const STATUS_META: Record<string, { label: string; className: string }> = {
  new: { label: "新增", className: "border-emerald-600/30 bg-emerald-600/10 text-emerald-700" },
  duplicate: { label: "重复", className: "border-amber-500/35 bg-amber-400/15 text-amber-800" },
  invalid: { label: "无效", className: "border-vermilion-500/35 bg-vermilion-500/10 text-vermilion-700" },
};

export function DataTransferPanel({
  courses,
  selectedCourseId,
  onChanged,
}: DataTransferPanelProps) {
  const mdFileInputRef = useRef<HTMLInputElement | null>(null);
  const mdFolderInputRef = useRef<HTMLInputElement | null>(null);
  const ankiInputRef = useRef<HTMLInputElement | null>(null);

  const [exportScope, setExportScope] = useState<string>(selectedCourseId ?? "");
  const [importTarget, setImportTarget] = useState<string>(
    selectedCourseId ?? courses[0]?.id ?? "",
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);

  useEffect(() => {
    setExportScope(selectedCourseId ?? "");
    setImportTarget((prev) =>
      prev && courses.some((c) => c.id === prev)
        ? prev
        : selectedCourseId ?? courses[0]?.id ?? "",
    );
  }, [selectedCourseId, courses]);

  const importTargetValid = useMemo(
    () => courses.some((c) => c.id === importTarget),
    [courses, importTarget],
  );

  const handleExportObsidian = async () => {
    if (busy) return;
    setBusy("obsidian");
    setNotice(null);
    try {
      const res = await api.exportWorkspaceObsidian(exportScope || null);
      const zip = new JSZip();
      for (const file of res.files) {
        zip.file(file.path, file.content);
      }
      let attachmentCount = 0;
      let skippedAttachments = 0;
      const MAX_ATTACHMENT_BYTES = 150 * 1024 * 1024;
      let totalBytes = 0;
      try {
        const docs = await api.listDocuments(exportScope || null);
        for (const doc of docs) {
          if (totalBytes >= MAX_ATTACHMENT_BYTES) {
            skippedAttachments += 1;
            continue;
          }
          try {
            const buf = await api.readDocumentBytes(doc.id);
            const bytes = new Uint8Array(buf);
            if (totalBytes + bytes.byteLength > MAX_ATTACHMENT_BYTES) {
              skippedAttachments += 1;
              continue;
            }
            totalBytes += bytes.byteLength;
            const baseName = doc.filePath.split(/[\\/]/).pop() ?? "";
            const name = safeFileName(baseName || doc.title, `附件-${doc.id.slice(0, 8)}`);
            zip.file(`NoteForge/附件/${name}`, bytes);
            attachmentCount += 1;
          } catch {
            skippedAttachments += 1;
          }
        }
      } catch {
        // Attachment export is best-effort; notes are still exported.
      }
      const blob = await zip.generateAsync({ type: "blob" });
      const saved = await saveExportBlob(blob, `noteforge-obsidian-${todayStamp()}.zip`);
      if (saved.cancelled) {
        setNotice({ ok: true, text: "已取消保存 Obsidian 库" });
        return;
      }
      setNotice({
        ok: true,
        text: `已导出 Obsidian 库：${res.courseCount} 门课程、${res.noteCount} 篇笔记、${attachmentCount} 个附件${
          skippedAttachments > 0 ? `（${skippedAttachments} 个附件未能打包，可改用完整备份）` : ""
        }`,
      });
    } catch (error) {
      setNotice({ ok: false, text: `导出 Obsidian 库失败：${errorMessage(error)}` });
    } finally {
      setBusy(null);
    }
  };

  const handleExportAnki = async () => {
    if (busy) return;
    setBusy("anki-export");
    setNotice(null);
    try {
      const res = await api.exportFlashcardsAnkiCsv(exportScope || null);
      if (res.cardCount === 0) {
        setNotice({ ok: false, text: "当前范围内没有可导出的闪卡" });
        return;
      }
      const blob = new Blob([res.content], { type: "text/csv;charset=utf-8" });
      const saved = await saveExportBlob(blob, `noteforge-anki-${todayStamp()}.csv`);
      if (saved.cancelled) {
        setNotice({ ok: true, text: "已取消保存闪卡 CSV" });
        return;
      }
      setNotice({
        ok: true,
        text: `已导出 ${res.cardCount} 张闪卡（Anki CSV：正面, 背面, 标签）；在 Anki 中选择「文件 → 导入」并启用 HTML 即可`,
      });
    } catch (error) {
      setNotice({ ok: false, text: `导出闪卡失败：${errorMessage(error)}` });
    } finally {
      setBusy(null);
    }
  };

  const handleMarkdownFilesPicked = async (fileList: FileList | null) => {
    if (busy) return;
    const picked = Array.from(fileList ?? []).filter((f) =>
      /\.(md|markdown|txt)$/i.test(f.name),
    );
    if (picked.length === 0) {
      setNotice({ ok: false, text: "没有找到 .md / .markdown / .txt 文件" });
      return;
    }
    if (!importTargetValid) {
      setNotice({ ok: false, text: "请先选择要导入到的课程" });
      return;
    }
    setBusy("markdown");
    setNotice(null);
    setPreview(null);
    try {
      const files: ImportTextFile[] = [];
      for (const file of picked.slice(0, 500)) {
        files.push({ name: relativePathOf(file), content: await file.text() });
      }
      const result = await api.previewMarkdownImport(importTarget, files);
      setPreview({ kind: "markdown", preview: result, files });
      if (picked.length > 500) {
        setNotice({ ok: false, text: "单次最多导入 500 个 Markdown 文件，已截取前 500 个" });
      }
    } catch (error) {
      setNotice({ ok: false, text: `读取 Markdown 失败：${errorMessage(error)}` });
    } finally {
      setBusy(null);
    }
  };

  const handleMarkdownFolderClick = () => {
    if (busy || !importTargetValid) return;
    const bridge = getNativeFolderBridge();
    if (!bridge?.pickMarkdownFolder) {
      mdFolderInputRef.current?.click();
      return;
    }
    const requestId = `folder-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setBusy("markdown");
    setNotice(null);
    setPreview(null);
    const win = window as unknown as {
      __onNativeFolderPicked?: (id: string, rawJson: string) => void;
    };
    const prev = win.__onNativeFolderPicked;
    win.__onNativeFolderPicked = (id: string, rawJson: string) => {
      if (id !== requestId) {
        prev?.(id, rawJson);
        return;
      }
      if (prev) win.__onNativeFolderPicked = prev;
      else delete win.__onNativeFolderPicked;
      void (async () => {
        try {
          const parsed = JSON.parse(rawJson) as {
            ok?: boolean;
            cancelled?: boolean;
            error?: string;
            files?: ImportTextFile[];
          };
          if (parsed.cancelled) {
            return;
          }
          if (!parsed.ok) {
            setNotice({ ok: false, text: parsed.error || "读取文件夹失败" });
            return;
          }
          const files = Array.isArray(parsed.files) ? parsed.files : [];
          if (files.length === 0) {
            setNotice({ ok: false, text: "该文件夹下没有找到 .md / .markdown 文件" });
            return;
          }
          const result = await api.previewMarkdownImport(importTarget, files);
          setPreview({ kind: "markdown", preview: result, files });
        } catch (error) {
          setNotice({ ok: false, text: `读取 Markdown 文件夹失败：${errorMessage(error)}` });
        } finally {
          setBusy(null);
        }
      })();
    };
    try {
      bridge.pickMarkdownFolder(requestId);
    } catch (error) {
      if (prev) win.__onNativeFolderPicked = prev;
      else delete win.__onNativeFolderPicked;
      setBusy(null);
      setNotice({ ok: false, text: `打开文件夹选择器失败：${errorMessage(error)}` });
    }
  };

  const handleAnkiFilePicked = async (file: File | undefined) => {
    if (busy || !file) return;
    if (!importTargetValid) {
      setNotice({ ok: false, text: "请先选择要导入到的课程" });
      return;
    }
    setBusy("anki-import");
    setNotice(null);
    setPreview(null);
    try {
      const content = await file.text();
      const result = await api.previewFlashcardImport(importTarget, content);
      setPreview({ kind: "flashcards", preview: result, content });
    } catch (error) {
      setNotice({ ok: false, text: `读取闪卡文件失败：${errorMessage(error)}` });
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview || busy) return;
    const current = preview;
    setBusy("confirm");
    setNotice(null);
    try {
      const report =
        current.kind === "markdown"
          ? await api.importMarkdownFiles(importTarget, current.files)
          : await api.importFlashcardsText(importTarget, current.content);
      const firstErrors = report.messages.slice(0, 2).join("；");
      setNotice({
        ok: report.failed === 0,
        text: `导入完成：新增 ${report.inserted} 条，跳过重复 ${report.skipped} 条，失败 ${report.failed} 条${
          firstErrors ? `（${firstErrors}${report.messages.length > 2 ? "…" : ""}）` : ""
        }`,
      });
      setPreview(null);
      if (report.inserted > 0) await onChanged();
    } catch (error) {
      setNotice({ ok: false, text: `导入失败：${errorMessage(error)}` });
    } finally {
      setBusy(null);
    }
  };

  const busyLabel =
    busy === "obsidian"
      ? "正在打包 Obsidian 库…"
      : busy === "anki-export"
        ? "正在导出闪卡 CSV…"
        : busy === "markdown"
          ? "正在读取 Markdown 文件…"
          : busy === "anki-import"
            ? "正在读取闪卡文本…"
            : busy === "confirm"
              ? "正在写入导入内容…"
              : "处理中…";

  return (
    <section className="card p-4 sm:p-5" aria-labelledby="transfer-heading">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ocean-500/10 text-ocean-700">
          <DatabaseIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h2 id="transfer-heading" className="font-display text-lg font-bold leading-tight text-ink-900">
            开放格式导入 / 导出
          </h2>
          <p className="mt-0.5 text-xs text-ink-400">
            导出到 Obsidian 与 Anki，或从 Markdown 文件夹 / Anki 文本批量导入（导入前先预览去重）
          </p>
        </div>
      </div>

      <div className="mt-3 grid gap-2 rounded-xl border border-ink-900/[0.07] bg-paper-50/50 px-3 py-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-meta text-ink-500">
          <span className="font-semibold text-ink-700">导出范围</span>
          <select
            value={exportScope}
            disabled={busy !== null}
            onChange={(event) => setExportScope(event.target.value)}
            className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1.5 text-meta font-semibold text-ink-700"
            aria-label="导出范围"
          >
            <option value="">全部课程</option>
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-meta text-ink-500">
          <span className="font-semibold text-ink-700">导入到课程</span>
          <select
            value={importTarget}
            disabled={busy !== null || courses.length === 0}
            onChange={(event) => setImportTarget(event.target.value)}
            className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1.5 text-meta font-semibold text-ink-700"
            aria-label="导入目标课程"
          >
            {courses.length === 0 && <option value="">请先创建课程</option>}
            {courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => void handleExportObsidian()}
          disabled={busy !== null}
          className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
        >
          {busy === "obsidian" ? "打包中…" : "导出 Obsidian 库（zip）"}
        </button>
        <button
          type="button"
          onClick={() => void handleExportAnki()}
          disabled={busy !== null}
          className="rounded-lg border border-ink-900/15 bg-paper-50 px-2.5 py-1 text-meta font-semibold text-ink-700 transition hover:bg-ink-900/[0.04] disabled:opacity-60"
        >
          {busy === "anki-export" ? "导出中…" : "导出闪卡（Anki CSV）"}
        </button>
        <button
          type="button"
          onClick={() => mdFileInputRef.current?.click()}
          disabled={busy !== null || !importTargetValid}
          className="rounded-lg border border-emerald-600/30 bg-emerald-600/10 px-2.5 py-1 text-meta font-semibold text-emerald-700 transition hover:bg-emerald-600/15 disabled:opacity-60"
        >
          {busy === "markdown" ? "读取中…" : "导入 Markdown 文件"}
        </button>
        <button
          type="button"
          onClick={handleMarkdownFolderClick}
          disabled={busy !== null || !importTargetValid}
          className="rounded-lg border border-emerald-600/30 bg-emerald-600/10 px-2.5 py-1 text-meta font-semibold text-emerald-700 transition hover:bg-emerald-600/15 disabled:opacity-60"
        >
          导入 Markdown 文件夹
        </button>
        <button
          type="button"
          onClick={() => ankiInputRef.current?.click()}
          disabled={busy !== null || !importTargetValid}
          className="rounded-lg border border-amber-500/35 bg-amber-400/15 px-2.5 py-1 text-meta font-semibold text-amber-800 transition hover:bg-amber-400/25 disabled:opacity-60"
        >
          {busy === "anki-import" ? "读取中…" : "导入 Anki CSV / TSV"}
        </button>
        <input
          ref={mdFileInputRef}
          type="file"
          multiple
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          className="hidden"
          onChange={(event) => {
            const files = event.target.files;
            void handleMarkdownFilesPicked(files);
            event.target.value = "";
          }}
        />
        <input
          ref={mdFolderInputRef}
          type="file"
          multiple
          className="hidden"
          {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          onChange={(event) => {
            const files = event.target.files;
            void handleMarkdownFilesPicked(files);
            event.target.value = "";
          }}
        />
        <input
          ref={ankiInputRef}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            void handleAnkiFilePicked(file);
            event.target.value = "";
          }}
        />
      </div>

      {busy && (
        <div className="mt-2 flex items-center gap-1.5 text-meta text-ink-400">
          <LoaderIcon className="h-3.5 w-3.5 animate-spin" />
          {busyLabel}
        </div>
      )}

      {notice && (
        <p
          className={`mt-2 rounded-lg border px-2.5 py-1.5 text-meta ${
            notice.ok
              ? "border-emerald-600/25 bg-emerald-600/[0.06] text-emerald-800"
              : "border-vermilion-500/30 bg-vermilion-500/[0.07] text-vermilion-700"
          }`}
        >
          {notice.text}
        </p>
      )}

      {preview && (
        <div className="mt-3 rounded-xl border border-ink-900/10 bg-paper-50/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-ink-600">
              <strong className="text-ink-800">
                {preview.kind === "markdown" ? "Markdown 导入预览" : "闪卡导入预览"}
              </strong>
              ：新增 <span className="font-semibold text-emerald-700">{preview.preview.newCount}</span>
              ，重复 <span className="font-semibold text-amber-700">{preview.preview.duplicateCount}</span>
              ，无效 <span className="font-semibold text-vermilion-600">{preview.preview.invalidCount}</span>
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleConfirmImport()}
                disabled={busy !== null || preview.preview.newCount === 0}
                className="rounded-lg border border-ocean-500/35 bg-ocean-500/10 px-2.5 py-1 text-meta font-semibold text-ocean-700 hover:bg-ocean-500/20 disabled:opacity-60"
              >
                {busy === "confirm" ? "导入中…" : `确认导入 ${preview.preview.newCount} 条`}
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                disabled={busy !== null}
                className="rounded-lg border border-ink-900/15 bg-paper-50 px-2 py-1 text-meta font-semibold text-ink-600"
              >
                取消
              </button>
            </div>
          </div>
          <ul className="mt-2 max-h-52 space-y-1 overflow-y-auto pr-1">
            {preview.preview.items.slice(0, 80).map((item, index) => {
              const meta = STATUS_META[item.status] ?? STATUS_META.new;
              return (
                <li
                  key={`${item.fileName}-${index}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-ink-900/[0.06] bg-paper-50/70 px-2 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="truncate text-meta font-semibold text-ink-700">
                      {item.title || item.fileName}
                    </div>
                    <div className="truncate text-meta text-ink-400">
                      {item.fileName}
                      {item.detail ? ` · ${item.detail}` : ""}
                    </div>
                  </div>
                  <span className={`chip shrink-0 border text-meta ${meta.className}`}>
                    {meta.label}
                  </span>
                </li>
              );
            })}
          </ul>
          {preview.preview.items.length > 80 && (
            <p className="mt-1.5 text-meta text-ink-400">
              仅展示前 80 条，其余 {preview.preview.items.length - 80} 条仍按上方统计处理。
            </p>
          )}
        </div>
      )}
    </section>
  );
}