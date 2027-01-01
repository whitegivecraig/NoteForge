export const ARTICLES_KEY = "noteforge:reading_articles:v1";
export const CURRENT_ARTICLE_KEY = "noteforge:reading_current:v1";
export const TRANSLATIONS_KEY = "noteforge:reading_translations:v1";
export const TRANSLATION_VIEW_KEY = "noteforge:reading_translation_view:v1";

/** 每篇文章的译文显示状态：是否「中英双语」+「纯英文」下已展开译文的段落 key。 */
export interface ArticleTranslationView {
  bilingual: boolean;
  revealed: string[];
}

export interface SavedArticle {
  id: string;
  title: string;
  content: string;
  source: string;
  createdAt: number;
  updatedAt: number;
  /** 可选封面图 URL（http/https），从网页 og:image / RSS media 或正文首图提取。 */
  coverUrl?: string;
  /** v2.0 Batch 3：来自课程书架 PDF 时的原文锚点，加入生词本自动写入 [[doc:<id>#<page>]]。 */
  sourceDocId?: string;
  sourcePage?: number;
}

export type AddArticleTab = "paste" | "pdf" | "rss" | "clip";

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatRssDate(raw: string): string {
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return raw.slice(0, 16);
  const date = new Date(ts);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}


export const SAMPLE_ARTICLE: SavedArticle = {
  id: "sample-deliberate-practice",
  title: "The Art of Deliberate Practice",
  source: "内置示例",
  createdAt: 0,
  updatedAt: 0,
  content: [
    "Learning a language is not merely a matter of accumulating vocabulary. It requires deliberate practice, which means focusing on specific weaknesses instead of repeating what you already know.",
    "When you encounter an unfamiliar word in context, resist the urge to memorize a single translation. Notice how the word behaves in the sentence, what tone it carries, and which other words naturally accompany it.",
    "Curiosity is the engine of durable memory. A reader who pauses to ask why an author chose a particular expression will retain far more than one who rushes through the page.",
    "Over time, these small moments of attention compound into genuine fluency. The goal is not to finish the article quickly, but to leave it with a few phrases that have become truly yours.",
  ].join("\n\n"),
};

export function loadArticles(): SavedArticle[] {
  try {
    const raw = localStorage.getItem(ARTICLES_KEY);
    if (!raw) return [SAMPLE_ARTICLE];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [SAMPLE_ARTICLE];
    const list = parsed
      .filter((item): item is SavedArticle => {
        if (!item || typeof item !== "object") return false;
        const obj = item as Partial<SavedArticle>;
        return (
          typeof obj.id === "string" &&
          typeof obj.title === "string" &&
          typeof obj.content === "string" &&
          obj.content.trim().length > 0
        );
      })
      .map((item) => ({
        id: item.id,
        title: item.title.trim() || "未命名文章",
        content: item.content,
        source: typeof item.source === "string" ? item.source : "导入",
        createdAt: typeof item.createdAt === "number" ? item.createdAt : Date.now(),
        updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : Date.now(),
        ...(typeof item.coverUrl === "string" && /^https?:\/\//i.test(item.coverUrl.trim())
          ? { coverUrl: item.coverUrl.trim() }
          : {}),
        ...(typeof item.sourceDocId === "string" && item.sourceDocId.trim()
          ? { sourceDocId: item.sourceDocId.trim() }
          : {}),
        ...(typeof item.sourcePage === "number" && item.sourcePage > 0
          ? { sourcePage: Math.floor(item.sourcePage) }
          : {}),
      }));
    return list.length > 0 ? list : [SAMPLE_ARTICLE];
  } catch {
    return [SAMPLE_ARTICLE];
  }
}

export function loadTranslations(): Record<string, string> {
  try {
    const raw = localStorage.getItem(TRANSLATIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) out[key] = value;
    }
    return out;
  } catch {
    return {};
  }
}

export function loadTranslationViews(): Record<string, ArticleTranslationView> {
  try {
    const raw = localStorage.getItem(TRANSLATION_VIEW_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, ArticleTranslationView> = {};
    for (const [articleId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      const obj = value as { bilingual?: unknown; revealed?: unknown };
      const revealed = Array.isArray(obj.revealed)
        ? obj.revealed.filter((key): key is string => typeof key === "string" && key.length > 0)
        : [];
      out[articleId] = { bilingual: obj.bilingual === true, revealed };
    }
    return out;
  } catch {
    return {};
  }
}

export function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function translationKey(articleId: string, paragraphIndex: number, text: string): string {
  return `${articleId}:${paragraphIndex}:${hashText(text)}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // WebView 剪贴板权限缺失时回退 execCommand
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function titleFromText(text: string, fallback: string): string {
  const firstLine = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return fallback;
  const clean = firstLine.replace(/^#+\s*/, "").slice(0, 42);
  return clean || fallback;
}

