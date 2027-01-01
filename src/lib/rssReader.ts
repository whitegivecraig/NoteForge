/**
 * v2.0 Batch 3：每日英文外刊 RSS 纯解析与订阅源管理。
 *
 * 合规原则：
 * - 仓库不内置任何版权外刊原文，只预置官方免费公开、无付费墙的 RSS 地址；
 * - 解析在本地完成（不依赖 DOM），抓取复用 Rust 侧安全 URL 抓取（仅 http/https、带超时与大小上限）；
 * - 用户点击文章时再按需抓取该文章公开网页并清洗为 Markdown 进入英文精读。
 */

export type RssCategory = "news" | "learning" | "tech";

import { reportUserStateWrite } from "./userStateBus.ts";

export interface RssFeedSource {
  id: string;
  name: string;
  url: string;
  category: RssCategory;
  directInCn?: boolean;
  enabled: boolean;
  builtIn?: boolean;
}

export interface RssArticleItem {
  title: string;
  link: string;
  summary: string;
  publishedAt: string;
  feedName: string;
  coverUrl?: string;
}

export const RSS_FEEDS_STORAGE_KEY = "noteforge:rss-feeds:v1";
export const RSS_MAX_ITEMS_PER_FEED = 25;
export const RSS_MAX_SUMMARY_CHARS = 320;

/** 预置官方公开 RSS 源（免费、无付费墙，均经实测国内直连可用）。 */
export const DEFAULT_RSS_FEEDS: RssFeedSource[] = [
  {
    id: "sciencedaily-top",
    name: "ScienceDaily 科学新闻",
    url: "https://www.sciencedaily.com/rss/top/science.xml",
    category: "news",
    directInCn: true,
    enabled: true,
    builtIn: true,
  },
  {
    id: "aeon-essays",
    name: "Aeon 深度长文",
    url: "https://aeon.co/essays.rss",
    category: "learning",
    directInCn: true,
    enabled: true,
    builtIn: true,
  },
  {
    id: "github-blog",
    name: "GitHub Blog 技术博客",
    url: "https://github.blog/feed/",
    category: "tech",
    directInCn: true,
    enabled: true,
    builtIn: true,
  },
  {
    id: "arxiv-cs-ai",
    name: "arXiv CS.AI 最新论文",
    url: "https://export.arxiv.org/api/query?search_query=cat:cs.AI&sortBy=submittedDate&sortOrder=descending&max_results=15",
    category: "tech",
    directInCn: true,
    enabled: true,
    builtIn: true,
  },
];

/** 历史上内置但已失效或国内默认不可达的旧预置源 ID（仅迁移 builtIn 项，不触碰用户自定义源）。 */
const RETIRED_BUILTIN_RSS_IDS = new Set([
  "china-daily-world",
  "guardian-world",
  "voa-learning-english",
  "bbc-world",
  "phys-org",
]);

export interface RssKeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStore(): RssKeyValueStore | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    // ignore
  }
  return null;
}

export function createDefaultRssFeeds(): RssFeedSource[] {
  return DEFAULT_RSS_FEEDS.map((feed) => ({ ...feed }));
}

function normalizeHttpUrl(raw: string): string | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeCategory(raw: unknown): RssCategory {
  return raw === "learning" || raw === "tech" || raw === "news" ? raw : "news";
}

/** 归一化订阅源列表：过滤非法项、去重（按 id 与 URL）。 */
export function normalizeRssFeeds(raw: unknown): RssFeedSource[] {
  if (!Array.isArray(raw)) return [];
  const out: RssFeedSource[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<RssFeedSource>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    const url = normalizeHttpUrl(typeof obj.url === "string" ? obj.url : "");
    if (!id || !name || !url) continue;
    if (seenIds.has(id) || seenUrls.has(url)) continue;
    seenIds.add(id);
    seenUrls.add(url);
    out.push({
      id,
      name: name.slice(0, 48),
      url,
      category: normalizeCategory(obj.category),
      directInCn: obj.directInCn === true ? true : undefined,
      enabled: obj.enabled !== false,
      builtIn: obj.builtIn === true ? true : undefined,
    });
  }
  return out;
}

/** 读取订阅源：首次返回默认源；历史存储自动迁移已失效内置源、同步更新地址并补齐新预置源（保留用户自定义源与开关状态）。 */
export function loadRssFeeds(store?: RssKeyValueStore | null): RssFeedSource[] {
  const kv = store ?? browserStore();
  let stored: RssFeedSource[] = [];
  if (kv) {
    try {
      const raw = kv.getItem(RSS_FEEDS_STORAGE_KEY);
      if (raw) stored = normalizeRssFeeds(JSON.parse(raw) as unknown);
    } catch {
      stored = [];
    }
  }
  if (stored.length === 0) return createDefaultRssFeeds();

  const defaultById = new Map(DEFAULT_RSS_FEEDS.map((feed) => [feed.id, feed]));
  const migrated: RssFeedSource[] = [];
  for (const feed of stored) {
    if (feed.builtIn && RETIRED_BUILTIN_RSS_IDS.has(feed.id)) {
      continue;
    }
    const latestDefault = feed.builtIn ? defaultById.get(feed.id) : undefined;
    if (latestDefault) {
      migrated.push({
        ...latestDefault,
        enabled: feed.enabled,
      });
    } else {
      migrated.push(feed);
    }
  }

  const urls = new Set(migrated.map((feed) => feed.url));
  const ids = new Set(migrated.map((feed) => feed.id));
  const merged = [...migrated];
  for (const builtIn of DEFAULT_RSS_FEEDS) {
    if (!ids.has(builtIn.id) && !urls.has(builtIn.url)) merged.push({ ...builtIn });
  }
  return merged;
}

export function saveRssFeeds(feeds: RssFeedSource[], store?: RssKeyValueStore | null): boolean {
  const kv = store ?? browserStore();
  if (!kv) return false;
  try {
    const serialized = JSON.stringify(normalizeRssFeeds(feeds));
    if (kv.getItem(RSS_FEEDS_STORAGE_KEY) === serialized) return true;
    kv.setItem(RSS_FEEDS_STORAGE_KEY, serialized);
    if (store === undefined || kv === browserStore()) reportUserStateWrite("rss-feeds");
    return true;
  } catch {
    return false;
  }
}

function shortUrlHash(url: string): string {
  let hash = 2166136261;
  for (let i = 0; i < url.length; i += 1) {
    hash ^= url.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** 追加自定义 RSS 源（仅 http/https、URL 不重复）。 */
export function appendCustomRssFeed(
  feeds: RssFeedSource[],
  name: string,
  rawUrl: string,
): { feeds: RssFeedSource[]; source?: RssFeedSource; error?: string } {
  const url = normalizeHttpUrl(rawUrl);
  if (!url) return { feeds, error: "请输入 http:// 或 https:// 开头的 RSS / Atom 地址" };
  if (feeds.some((feed) => feed.url === url)) {
    return { feeds, error: "这个 RSS 地址已经在订阅列表里了" };
  }
  let fallbackName = "自定义订阅源";
  try {
    fallbackName = new URL(url).hostname.replace(/^www\./, "") || fallbackName;
  } catch {
    // ignore
  }
  const baseId = `custom-${shortUrlHash(url)}`;
  let id = baseId;
  let suffix = 2;
  while (feeds.some((feed) => feed.id === id)) {
    id = `${baseId}-${suffix}`;
    suffix += 1;
  }
  const source: RssFeedSource = {
    id,
    name: (name.trim() || fallbackName).slice(0, 48),
    url,
    category: "news",
    enabled: true,
    builtIn: false,
  };
  return { feeds: [...feeds, source], source };
}

/** 恢复默认订阅源（保留顺序与默认启用状态）。 */
export function resetRssFeeds(): RssFeedSource[] {
  return createDefaultRssFeeds();
}

// ---------------------------------------------------------------------------
// XML / RSS 2.0 / Atom 纯解析
// ---------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  bull: "•",
  copy: "©",
};

function decodeXmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g, (match, body: string) => {
    if (body.startsWith("#")) {
      const isHex = body[1] === "x" || body[1] === "X";
      const code = Number.parseInt(isHex ? body.slice(2) : body.slice(1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named !== undefined ? named : match;
  });
}

function unwrapCdata(raw: string): string {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function stripTags(html: string): string {
  const withoutBlocks = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  return withoutBlocks.replace(/<[^>]+>/g, " ");
}

/** 标题 / 摘要统一清洗：解包 CDATA、解码实体、去 HTML 标签、折叠空白。 */
function cleanText(raw: string): string {
  if (!raw) return "";
  let text = unwrapCdata(raw);
  text = decodeXmlEntities(text);
  text = stripTags(text);
  text = decodeXmlEntities(text);
  return text.replace(/\s+/g, " ").trim();
}

function escapeTagName(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pickTagBlock(block: string, tags: string[]): string {
  for (const tag of tags) {
    const escaped = escapeTagName(tag);
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
    const match = re.exec(block);
    if (match && match[1].trim()) return match[1];
  }
  return "";
}

function sanitizeHttpLink(raw: string): string {
  let value = cleanText(raw).trim();
  if (!value) return "";
  if (value.startsWith("//")) value = `https:${value}`;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString();
  } catch {
    return "";
  }
}

function extractAtomLink(block: string): string {
  const tagMatches = block.match(/<link\b[^>]*>/gi) ?? [];
  let fallback = "";
  for (const tag of tagMatches) {
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (!hrefMatch) continue;
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? "").trim().toLowerCase();
    const href = decodeXmlEntities(hrefMatch[1] ?? hrefMatch[2] ?? "").trim();
    if (!href) continue;
    if (!rel || rel === "alternate") return href;
    if (!fallback) fallback = href;
  }
  if (fallback) return fallback;
  return cleanText(pickTagBlock(block, ["link"]));
}

function extractFeedTitle(xml: string): string {
  const channelTitle = pickTagBlock(xml, ["title"]);
  if (channelTitle) return cleanText(channelTitle).slice(0, 60);
  return "";
}

function normalizePublishedAt(raw: string): string {
  const text = cleanText(raw).trim();
  if (!text) return "";
  const timestamp = Date.parse(text);
  if (Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
  return text.slice(0, 64);
}

function publishedTimestamp(item: RssArticleItem): number {
  const ts = Date.parse(item.publishedAt);
  return Number.isFinite(ts) ? ts : 0;
}

function extractRssCoverUrl(block: string, baseLink: string): string | undefined {
  const mediaMatch =
    /<media:(?:content|thumbnail)\b[^>]*\burl\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(block);
  const enclosureMatch =
    /<enclosure\b[^>]*\btype\s*=\s*["']image\/[^"']+["'][^>]*\burl\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(
      block,
    ) ??
    /<enclosure\b[^>]*\burl\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*\btype\s*=\s*["']image\/[^"']+["']/i.exec(
      block,
    );
  const rawHtml = unwrapCdata(pickTagBlock(block, ["content:encoded", "description", "summary", "content"]));
  const imgMatch = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(decodeXmlEntities(rawHtml));
  const candidate =
    mediaMatch?.[1] ??
    mediaMatch?.[2] ??
    enclosureMatch?.[1] ??
    enclosureMatch?.[2] ??
    imgMatch?.[1] ??
    imgMatch?.[2] ??
    "";
  if (!candidate.trim()) return undefined;
  try {
    const resolved = new URL(decodeXmlEntities(candidate).trim(), baseLink || undefined);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return undefined;
    return resolved.toString();
  } catch {
    return undefined;
  }
}

function parseFeedBlock(block: string, isAtom: boolean, feedName: string): RssArticleItem | null {
  const title = cleanText(pickTagBlock(block, ["title"]));
  if (!title) return null;
  const rawLink = isAtom ? extractAtomLink(block) : pickTagBlock(block, ["link"]);
  let link = sanitizeHttpLink(rawLink);
  if (!link && isAtom) link = sanitizeHttpLink(pickTagBlock(block, ["link"]));
  if (!link) return null;
  const coverUrl = extractRssCoverUrl(block, link);
  const summaryRaw = pickTagBlock(block, [
    "description",
    "summary",
    "content:encoded",
    "content",
  ]);
  let summary = cleanText(summaryRaw);
  if (summary.length > RSS_MAX_SUMMARY_CHARS) {
    summary = `${summary.slice(0, RSS_MAX_SUMMARY_CHARS - 1).trimEnd()}…`;
  }
  const dateRaw = pickTagBlock(block, ["pubDate", "published", "updated", "dc:date", "date"]);
  return {
    title: title.slice(0, 200),
    link,
    summary,
    publishedAt: normalizePublishedAt(dateRaw),
    feedName,
    ...(coverUrl ? { coverUrl } : {}),
  };
}

/**
 * 解析 RSS 2.0（<item>）或 Atom（<entry>）XML：
 * 解包 CDATA、去 HTML 标签与反转义实体、只保留 http/https 链接、按时间倒序并限流每源最多 25 条。
 */
export function parseRssOrAtomXml(xml: string, feedName?: string): RssArticleItem[] {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const feedLabel = (feedName ?? "").trim() || extractFeedTitle(xml) || "RSS";
  const itemMatches = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  const isAtom = itemMatches.length === 0;
  const blocks = isAtom
    ? [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map((match) => match[1])
    : itemMatches.map((match) => match[1]);
  if (blocks.length === 0) return [];

  const seenLinks = new Set<string>();
  const items: RssArticleItem[] = [];
  for (const block of blocks) {
    const parsed = parseFeedBlock(block, isAtom, feedLabel);
    if (!parsed) continue;
    if (seenLinks.has(parsed.link)) continue;
    seenLinks.add(parsed.link);
    items.push(parsed);
  }
  items.sort((a, b) => publishedTimestamp(b) - publishedTimestamp(a));
  return items.slice(0, RSS_MAX_ITEMS_PER_FEED);
}

/** 合并多个订阅源的解析结果：按发布时间倒序（无效时间排后），供每日外刊列表展示。 */
export function mergeRssFeedItems(feeds: Array<{ items: RssArticleItem[] }>): RssArticleItem[] {
  const seen = new Set<string>();
  const merged: RssArticleItem[] = [];
  for (const feed of feeds) {
    for (const item of feed.items) {
      if (seen.has(item.link)) continue;
      seen.add(item.link);
      merged.push(item);
    }
  }
  merged.sort((a, b) => publishedTimestamp(b) - publishedTimestamp(a));
  return merged;
}

/**
 * 将底层通用网页抓取报错映射为 RSS / 外刊文章 / 网页剪藏语境，
 * 避免混入「课表网页 / 教务系统 / .ics」等无关提示。
 */
export function formatRssFetchError(
  err: unknown,
  context: "feed" | "article" | "clip" = "feed",
): string {
  const raw = (err instanceof Error ? err.message : String(err ?? "")).trim();
  const label = context === "feed" ? "订阅源" : context === "article" ? "文章网页" : "目标网页";
  if (!raw) return `${label}获取失败，请检查网络后重试`;

  const httpMatch = /HTTP\s+(\d{3})/i.exec(raw);
  if (httpMatch) {
    const code = Number(httpMatch[1]);
    if (code === 404) return `${label}地址不存在或已变更（HTTP 404）`;
    if (code === 401 || code === 403) return `${label}拒绝访问或需要登录权限（HTTP ${code}）`;
    if (code === 429) return `${label}请求过于频繁，请稍后再试（HTTP 429）`;
    if (code >= 500) return `${label}服务器暂时不可用（HTTP ${code}），请稍后重试`;
    return `${label}返回异常状态（HTTP ${code}）`;
  }

  const lower = raw.toLowerCase();
  if (lower.includes("timed out") || lower.includes("timeout") || raw.includes("请求超时")) {
    return `${label}请求超时，当前网络可能无法直连，请稍后重试`;
  }
  if (lower.includes("dns") || lower.includes("failed to lookup") || raw.includes("域名无法解析")) {
    return `${label}域名无法解析，请检查网络或链接是否正确`;
  }
  if (
    lower.includes("unreachable") ||
    lower.includes("connection refused") ||
    lower.includes("connection reset") ||
    lower.includes("broken pipe")
  ) {
    return `${label}当前网络无法访问，请检查网络或更换其他源`;
  }
  if (raw.includes("超过 4 MB 上限")) {
    return `${label}内容超过 4 MB 上限，建议改用手动粘贴正文`;
  }

  return raw
    .replace(/课表网页/g, label)
    .replace(/课表抓取/g, `${label}抓取`)
    .replace(/，可能需要先在浏览器中登录教务系统/g, "")
    .replace(/，请改用\s*\.ics\s*订阅链接或粘贴课表文本/g, "，建议改用手动粘贴正文");
}