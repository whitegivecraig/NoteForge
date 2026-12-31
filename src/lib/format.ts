import type { CourseStatus, NoteType } from "./api";

export const COURSE_COLORS = [
  "#3d5d82",
  "#c97d16",
  "#2f7d6b",
  "#a8422d",
  "#6b4fa3",
  "#3b7ea1",
] as const;

export const STATUS_META: Record<
  CourseStatus,
  { label: string; next: CourseStatus; pill: string; dot: string }
> = {
  active: {
    label: "在修",
    next: "exam_sprint",
    pill: "border-ink-200 bg-ink-50 text-ink-700",
    dot: "bg-ink-500",
  },
  exam_sprint: {
    label: "考前冲刺",
    next: "archived",
    pill: "border-amber-500/30 bg-amber-400/[0.16] text-amber-600",
    dot: "bg-amber-500",
  },
  archived: {
    label: "已结课",
    next: "active",
    pill: "border-ink-900/10 bg-paper-200 text-ink-500",
    dot: "bg-ink-300",
  },
};

export const NOTE_TYPE_META: Record<NoteType, { label: string; pill: string }> = {
  note: { label: "笔记", pill: "border-ink-200 bg-ink-50 text-ink-600" },
  outline: { label: "大纲", pill: "border-sky-600/20 bg-sky-500/[0.08] text-sky-700" },
  mistake: { label: "错题", pill: "border-vermilion-500/25 bg-vermilion-500/[0.08] text-vermilion-600" },
  summary: { label: "总结", pill: "border-emerald-600/20 bg-emerald-500/[0.08] text-emerald-700" },
  handwriting: { label: "手写", pill: "border-violet-600/20 bg-violet-500/[0.08] text-violet-700" },
};

export function formatPlatform(platform: string): string {
  switch (platform.toLowerCase()) {
    case "windows":
      return "Windows";
    case "android":
      return "Android";
    case "macos":
      return "macOS";
    case "linux":
      return "Linux";
    case "ios":
      return "iOS";
    default:
      return platform;
  }
}

export function formatArch(arch: string): string {
  switch (arch.toLowerCase()) {
    case "x86_64":
      return "x64";
    case "aarch64":
      return "arm64";
    case "armv7":
      return "armv7";
    case "i686":
      return "x86";
    default:
      return arch;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatRelativeTime(iso: string): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return "";
  const diff = Date.now() - time;
  if (diff < 0) return "刚刚";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天前`;
  return new Date(time).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

/**
 * Builds a readable note title from an AI answer (NF-056). Prefers the first
 * Markdown heading (kept whole); otherwise takes the first sentence of the
 * first meaningful line with Markdown markers (`##`, bullets, bold, `$`)
 * stripped. Only an over-long sentence is clipped, and then with an explicit
 * ellipsis so the title never ends mid-sentence silently.
 */
export function aiAnswerNoteTitle(
  markdown: string,
  prefix = "AI 解答：",
  maxChars = 28,
): string {
  const stripMarkdown = (raw: string) =>
    raw
      .replace(/^#{1,6}(?:\s+|$)/, "")
      .replace(/^>\s*/, "")
      .replace(/^([-*+]|\d+[.)、])\s+/, "")
      .replace(/^\[[ xX]\]\s+/, "")
      .replace(/(\*\*|__|~~|==|`)/g, "")
      .replace(/\$+/g, "")
      .replace(/\s+/g, " ")
      // Removing a display formula leaves a gap between two Chinese halves
      // ("求矩阵" + "的特征值"); close it so the title reads naturally.
      .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "")
      .trim();

  // Models often split the prompt sentence around a standalone display formula
  // (\[ ... \], $$ ... $$, \begin{...}...\end{...}). Collapse the block together
  // with its own line breaks so the plain-text halves stay on one line; short
  // inline \(...\) keeps its content, long inline math is dropped.
  const stripDisplayMath = (src: string) =>
    src
      .replace(
        /\n?[ \t]*(?:\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\begin\{[a-zA-Z*]+\}[\s\S]*?\\end\{[a-zA-Z*]+\})[ \t]*\n?/g,
        " ",
      )
      .replace(/\\\(([\s\S]*?)\\\)/g, (_, inner: string) =>
        Array.from(String(inner)).length <= 16 ? ` ${inner} ` : " ",
      );

  const lines = stripDisplayMath(markdown).replace(/\r\n?/g, "\n").split("\n");
  // Headings like "## 题目" restate the prompt but say nothing about the topic;
  // using them yields titles such as "AI 解答：题目". Fall through to the first
  // real content line instead.
  const GENERIC_HEADINGS = /^(题目|问题|题干|原题|例题|解答|解析|答案|分析|小结|总结|结论|练习|习题)$/;
  let heading = "";
  let firstLine = "";
  let skipHeadings = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^(`{3,}|~{3,})/.test(line)) continue; // code fence
    if (/^\|?\s*:?-{3,}/.test(line)) continue; // table separator row
    const cleaned = stripMarkdown(line);
    if (!cleaned) continue;
    if (/^#{1,6}(?:\s+|$)/.test(line)) {
      if (!heading && !skipHeadings) {
        if (GENERIC_HEADINGS.test(cleaned)) {
          skipHeadings = true;
        } else {
          heading = cleaned;
        }
      }
      if (heading && firstLine) break;
      continue;
    }
    if (!firstLine) firstLine = cleaned;
    if (heading && firstLine) break;
  }

  const source = heading || firstLine;
  if (!source) return `${prefix}回答`;
  // A heading is already a title; a body line is cut at the first sentence end.
  let candidate = source;
  if (!heading) {
    const sentence = /^(.+?[。！？!?；;])/u.exec(source);
    if (sentence) candidate = sentence[1];
  }
  const chars = Array.from(candidate);
  if (chars.length <= maxChars) return `${prefix}${candidate}`;
  // Prefer breaking at a comma-like pause so the title does not stop mid-phrase.
  const windowText = chars.slice(0, maxChars).join("");
  let breakAt = -1;
  for (const mark of ["，", "、", "；", ",", ";"]) {
    breakAt = Math.max(breakAt, windowText.lastIndexOf(mark));
  }
  if (breakAt >= Math.floor(maxChars * 0.55)) {
    return `${prefix}${windowText.slice(0, breakAt)}…`;
  }
  return `${prefix}${windowText}…`;
}

/**
 * Distills an AI answer into a flashcard-sized back side (NF-058): prefers a
 * section whose heading names the key point (要点 / 结论 / 一句话解释 …),
 * otherwise takes the first body paragraph, and only clips at a sentence
 * boundary. The dialog still offers the full answer as a one-tap restore.
 */
export function distillAiFlashcardAnswer(markdown: string, maxChars = 220): string {
  const normalized = markdown.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return "";

  const clip = (raw: string): string => {
    const text = raw.trim();
    const total = Array.from(text).length;
    if (total <= maxChars) return text;

    const plainClip = (): string => {
      const chars = Array.from(text);
      const windowText = chars.slice(0, maxChars).join("");
      let sentenceEnd = -1;
      for (const mark of ["。", "！", "？", "；", ".", ";", "!", "?"]) {
        sentenceEnd = Math.max(sentenceEnd, windowText.lastIndexOf(mark));
      }
      if (sentenceEnd >= Math.floor(maxChars * 0.5)) {
        return windowText.slice(0, sentenceEnd + 1);
      }
      return `${windowText}…`;
    };

    // NF-075: formula blocks are atomic. Cutting inside \[...\], $$...$$,
    // \(...\) or \begin{...}...\end{...} leaves unbalanced LaTeX that the card
    // then shows as raw source (a "## 结论" made of one boxed formula was cut
    // mid-aligned). Walk complete units instead and only clip plain prose.
    const mathRe =
      /\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\\begin\{([a-zA-Z*]+)\}[\s\S]*?\\end\{\1\}/g;
    const units: Array<{ text: string; math: boolean }> = [];
    let last = 0;
    for (let m = mathRe.exec(text); m; m = mathRe.exec(text)) {
      if (m.index > last) units.push({ text: text.slice(last, m.index), math: false });
      units.push({ text: m[0], math: true });
      last = m.index + m[0].length;
    }
    if (last < text.length) units.push({ text: text.slice(last), math: false });

    let kept = "";
    let keptChars = 0;
    let endsWithMath = false;
    for (const unit of units) {
      const len = Array.from(unit.text).length;
      if (keptChars + len <= maxChars) {
        kept += unit.text;
        keptChars += len;
        endsWithMath = unit.math;
        continue;
      }
      if (keptChars === 0) {
        // A leading formula block (e.g. a boxed 结论) is kept whole when it is
        // not absurdly long; the following prose is what gets dropped.
        if (unit.math && len <= maxChars * 2) return unit.text.trim();
        return plainClip();
      }
      break;
    }
    if (keptChars === 0) return plainClip();
    const trimmed = kept.trimEnd();
    if (endsWithMath) return trimmed;
    // The kept text ends in prose: prefer a sentence boundary, otherwise mark
    // the cut with an ellipsis.
    const chars = Array.from(trimmed);
    let sentenceEnd = -1;
    for (const mark of ["。", "！", "？", "；", ".", ";", "!", "?"]) {
      sentenceEnd = Math.max(sentenceEnd, trimmed.lastIndexOf(mark));
    }
    if (sentenceEnd >= 0 && Array.from(trimmed.slice(0, sentenceEnd + 1)).length >= Math.floor(maxChars * 0.5)) {
      return trimmed.slice(0, sentenceEnd + 1);
    }
    return chars.length <= maxChars ? trimmed : `${chars.slice(0, maxChars).join("")}…`;
  };

  const lines = normalized.split("\n");
  // 1) A named "key point" section, when the answer has one.
  const keyHeading = /^#{1,6}\s+.*(要点|结论|一句话|总结|核心|答案|定义)/;
  const headingIdx = lines.findIndex((line) => keyHeading.test(line.trim()));
  if (headingIdx >= 0) {
    const level = /^(#+)/.exec(lines[headingIdx].trim())?.[1].length ?? 1;
    const body: string[] = [];
    for (let i = headingIdx + 1; i < lines.length; i += 1) {
      const match = /^(#{1,6})\s+/.exec(lines[i].trim());
      if (match && match[1].length <= level) break;
      body.push(lines[i]);
    }
    const text = body
      .join("\n")
      .trim()
      // Drop a trailing horizontal rule that only separated the next section.
      .replace(/(?:\s*\n\s*)?(?:-{3,}|\*{3,}|_{3,})\s*$/u, "")
      .trim();
    if (text) return clip(text);
  }
  // 2) Otherwise prefer the answer's own summary: a boxed result, or the last
  // paragraph that states a conclusion — a solution that opens with "设 A=…"
  // would otherwise turn its setup line into the flashcard back.
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p && !/^#{1,6}\s+/.test(p) && !/^(`{3,}|~{3,})/.test(p));
  const boxed = [...paragraphs].reverse().find((p) => p.includes("\\boxed{"));
  if (boxed) return clip(boxed);
  const conclusion = [...paragraphs]
    .reverse()
    .find((p) => /(综上|因此|所以|结论|答案)/.test(p) && !/^补充[:：]/.test(p));
  if (conclusion) return clip(conclusion);
  if (paragraphs.length > 0) return clip(paragraphs[0]);
  return clip(normalized);
}

/**
 * NF-077: only a loopback endpoint keeps notes on this device. A provider named
 * "本地 Ollama" can still point at a remote gateway, so the privacy hint must
 * follow the actual Base URL instead of the provider type alone.
 */
export function isLocalModelEndpoint(providerType: string, baseUrl: string): boolean {
  if (providerType !== "ollama") return false;
  try {
    const host = new URL(baseUrl.trim()).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

export function parseTagInput(raw: string): string[] {  const seen = new Set<string>();
  const tags: string[] = [];
  for (const piece of raw.split(/[,，、\n]+/u)) {
    const tag = piece.trim().replace(/^#+/, "").trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}

/** Normalizes the string rejections produced by Tauri commands. */
export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return "发生未知错误，请稍后重试";
}

/**
 * `errorMessage` without the generic Rust `AppError::Validation` prefix ("参数无效：").
 * Network/sync failures are wrapped in that variant, and “同步失败：参数无效：无法连接
 * WebDAV 服务器…” reads wrong; the reason itself is already user-facing.
 */
export function errorDetail(error: unknown): string {
  return errorMessage(error).replace(/^(参数无效：)+/, "");
}

/**
 * v2.3.0：Android 局域网 / 云端 Hub 原生同步（syncNativeAll）的书籍附件进度文案。
 * 关闭「同步 PDF / 图片附件」（仅同步文字）时明确告知跳过了多少本附件，
 * 让手机用户知道没有被强行拉取全量教材占满存储。
 */
export function describeLanSyncDocs(
  payload: { uploadedDocs?: number; downloadedDocs?: number; skippedDocs?: number },
  syncAttachments: boolean,
): string {
  if (!syncAttachments) {
    return `仅同步文字（本次跳过书籍/附件 ${payload.skippedDocs ?? 0} 本，可在设置→同步打开「同步 PDF / 图片附件」）`;
  }
  return `书籍/附件 上传 ${payload.uploadedDocs ?? 0} / 下载 ${payload.downloadedDocs ?? 0}`;
}

