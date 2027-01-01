import type { ReadingArticleRow, ReadingLibraryView, ReadingTranslationRow } from "../../lib/api";
import { SAMPLE_ARTICLE, type SavedArticle } from "./articleStorage";

/** 本地文章 → 数据库/同步行（时间戳沿用文章自身的毫秒值，保证 LWW 在各端一致）。 */
export function articleToRow(article: SavedArticle): ReadingArticleRow {
  return {
    id: article.id,
    title: article.title,
    content: article.content,
    source: article.source,
    coverUrl: article.coverUrl ?? null,
    sourceDocId: article.sourceDocId ?? null,
    sourcePage: article.sourcePage ?? null,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
    deletedAt: null,
  };
}

/** 数据库行 → 本地文章（调用方需先过滤 deletedAt 墓碑行）。 */
export function rowToArticle(row: ReadingArticleRow): SavedArticle {
  return {
    id: row.id,
    title: row.title || "未命名文章",
    content: row.content,
    source: row.source || "导入",
    createdAt: typeof row.createdAt === "number" ? row.createdAt : Date.now(),
    updatedAt: typeof row.updatedAt === "number" ? row.updatedAt : Date.now(),
    ...(typeof row.coverUrl === "string" && /^https?:\/\//i.test(row.coverUrl.trim())
      ? { coverUrl: row.coverUrl.trim() }
      : {}),
    ...(typeof row.sourceDocId === "string" && row.sourceDocId.trim()
      ? { sourceDocId: row.sourceDocId.trim() }
      : {}),
    ...(typeof row.sourcePage === "number" && row.sourcePage > 0
      ? { sourcePage: Math.floor(row.sourcePage) }
      : {}),
  };
}

export interface PendingTranslationUpload {
  id: string;
  articleId: string;
  text: string;
}

export interface ReadingLibraryMerge {
  articles: SavedArticle[];
  translations: Record<string, string>;
  /** 与数据库一致的同步基线：文章 id → updatedAt、译文 key → 译文文本 */
  syncedArticles: Map<string, number>;
  syncedTranslations: Map<string, string>;
  /** 本地有、但数据库没有或比数据库新的文章 / 译文（需要推送到数据库） */
  articlesToUpload: SavedArticle[];
  translationsToUpload: PendingTranslationUpload[];
}

/**
 * 把本机 localStorage 里的精读文章/译文与 SQLite（多端同步）里的数据合并：
 * - 文章：按 updatedAt 做 LWW，数据库里的删除墓碑（deletedAt）会删除本机较旧的同 id 文章；
 * - 译文：同一段原文的 translationKey 固定，本地已有译文优先保留（不会把刚译的覆盖掉），
 *   数据库里多出来的译文直接合并进来；
 * - 内置示例文章不推送数据库，但示例文章的译文照常同步。
 */
export function mergeReadingLibrary(
  localArticles: SavedArticle[],
  localTranslations: Record<string, string>,
  library: Pick<ReadingLibraryView, "articles" | "translations">,
): ReadingLibraryMerge {
  const dbArticles = Array.isArray(library.articles) ? library.articles : [];
  const dbTranslations = Array.isArray(library.translations) ? library.translations : [];

  const localById = new Map(localArticles.map((item) => [item.id, item]));
  const merged = new Map<string, SavedArticle>();
  const syncedArticles = new Map<string, number>();
  const articlesToUpload: SavedArticle[] = [];
  const tombstonedIds = new Set<string>();

  // 内置示例文章始终保留在本机，不参与数据库推送，但必须留在合并后的文章列表里
  // （否则数据库里一旦有真实文章，示例文章就会从下拉框/书架里消失）。
  syncedArticles.set(SAMPLE_ARTICLE.id, SAMPLE_ARTICLE.updatedAt);
  merged.set(SAMPLE_ARTICLE.id, localById.get(SAMPLE_ARTICLE.id) ?? SAMPLE_ARTICLE);

  for (const row of dbArticles) {
    if (!row || typeof row.id !== "string" || row.id === SAMPLE_ARTICLE.id) continue;
    if (row.deletedAt != null) {
      tombstonedIds.add(row.id);
      const local = localById.get(row.id);
      if (local && local.updatedAt > row.deletedAt) {
        // 本机在删除之后又改过这篇文章：保留本机版本并重新推上去。
        merged.set(row.id, local);
        articlesToUpload.push(local);
      }
      // 墓碑 id 不写入同步基线：本机对应文章被移除后，持久化 effect 不会再重复发删除请求。
      continue;
    }
    const local = localById.get(row.id);
    if (local && local.updatedAt > row.updatedAt) {
      merged.set(row.id, local);
      articlesToUpload.push(local);
      continue;
    }
    merged.set(row.id, rowToArticle(row));
    syncedArticles.set(row.id, row.updatedAt);
  }

  // 本机独有的文章：保留并等待推送（示例文章除外；被数据库墓碑删除的已在上面跳过）。
  for (const local of localArticles) {
    if (local.id === SAMPLE_ARTICLE.id) continue;
    if (merged.has(local.id) || tombstonedIds.has(local.id)) continue;
    merged.set(local.id, local);
    articlesToUpload.push(local);
  }

  // 示例文章放在最后（与 loadArticles 的兜底顺序一致），其余按创建时间倒序。
  const articles = [...merged.values()].sort((a, b) => {
    if (a.id === SAMPLE_ARTICLE.id) return 1;
    if (b.id === SAMPLE_ARTICLE.id) return -1;
    return b.createdAt - a.createdAt;
  });

  const translations: Record<string, string> = {};
  const syncedTranslations = new Map<string, string>();
  const translationsToUpload: PendingTranslationUpload[] = [];
  const dbTranslationMap = new Map<string, string>();
  for (const row of dbTranslations) {
    if (!row || typeof row.id !== "string" || row.deletedAt != null) continue;
    if (typeof row.text !== "string" || !row.text.trim()) continue;
    dbTranslationMap.set(row.id, row.text);
    translations[row.id] = row.text;
    syncedTranslations.set(row.id, row.text);
  }
  for (const [key, text] of Object.entries(localTranslations)) {
    if (typeof text !== "string" || !text.trim()) continue;
    const remoteText = dbTranslationMap.get(key);
    if (remoteText === text) {
      translations[key] = text;
      syncedTranslations.set(key, text);
      continue;
    }
    if (!remoteText) {
      // 数据库里还没有这条译文（例如旧版本只存在 localStorage）：本机翻译直接保留并上传。
      translations[key] = text;
      translationsToUpload.push({ id: key, articleId: key.split(":")[0] ?? "", text });
      continue;
    }
    // 同一段原文两边译文不同：保留本机译文并覆盖数据库（原文哈希相同，译文等价）。
    translations[key] = text;
    translationsToUpload.push({ id: key, articleId: key.split(":")[0] ?? "", text });
  }

  return {
    articles,
    translations,
    syncedArticles,
    syncedTranslations,
    articlesToUpload,
    translationsToUpload,
  };
}

/** 本地译文 → 数据库/同步行。 */
export function translationToRow(
  key: string,
  articleId: string,
  text: string,
  now: number = Date.now(),
): ReadingTranslationRow {
  return {
    id: key,
    articleId,
    text,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
}
