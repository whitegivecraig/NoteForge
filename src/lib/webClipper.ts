/**
 * v1.3 Batch 4「万物输入 · 网页一键剪藏」纯函数：
 * 把抓取到的 HTML 清洗为干净 Markdown（保留标题 / 段落 / 列表 / 代码块 / 引用 / 链接），
 * 并判断正文是否以英文为主。不依赖 React / Tauri，便于 qa/pure.mjs 直接用 Node 运行。
 */

import {
  isMostlyTargetLanguage,
  type LearningLanguageId,
} from "./learningLanguage.ts";

export interface ClippedWebPage {
  title: string;
  markdown: string;
  isMostlyEnglish: boolean;
  coverUrl?: string;
}

const REMOVE_BLOCK_TAGS = ["script", "style", "noscript", "nav", "footer", "aside", "svg", "iframe", "form", "template"];

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  copy: "©",
  reg: "®",
  trade: "™",
  laquo: "«",
  raquo: "»",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
  middot: "·",
  bull: "•",
};

export function decodeHtmlEntities(raw: string): string {
  return String(raw ?? "")
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => {
      const value = NAMED_ENTITIES[name.toLowerCase()];
      return value !== undefined ? value : match;
    });
}

function stripTags(raw: string): string {
  return decodeHtmlEntities(String(raw ?? "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function stripBoilerplate(html: string): string {
  let text = String(html ?? "");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  text = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, " ");
  for (const tag of REMOVE_BLOCK_TAGS) {
    const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
    text = text.replace(paired, " ");
  }
  // 未闭合的 script/style 也一并去掉，避免脚本内容混入正文。
  text = text.replace(/<(script|style)\b[^>]*>[\s\S]*$/gi, " ");
  return text;
}

function extractTitle(cleanedHtml: string, sourceUrl: string): string {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(cleanedHtml);
  if (titleMatch) {
    const title = stripTags(titleMatch[1]);
    if (title) return title.slice(0, 120);
  }
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(cleanedHtml);
  if (h1Match) {
    const title = stripTags(h1Match[1]);
    if (title) return title.slice(0, 120);
  }
  try {
    const host = new URL(sourceUrl).hostname.replace(/^www\./i, "");
    if (host) return host;
  } catch {
    // ignore invalid source url
  }
  return "网页剪藏";
}

function pickContentHtml(cleanedHtml: string): string {
  const candidates: string[] = [];
  for (const tag of ["article", "main"]) {
    const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, "gi");
    let match: RegExpExecArray | null;
    while ((match = re.exec(cleanedHtml)) !== null) {
      const inner = match[1];
      if (stripTags(inner).length > 0) candidates.push(inner);
    }
  }
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(cleanedHtml);
  const body = bodyMatch ? bodyMatch[1] : "";
  if (candidates.length > 0) {
    // 多个 article 时取文字最多的一个（通常是正文主体）。
    candidates.sort((a, b) => stripTags(b).length - stripTags(a).length);
    const best = candidates[0];
    if (body && stripTags(body).length > stripTags(best).length * 3 && stripTags(best).length < 200) {
      return body;
    }
    return best;
  }
  return body || cleanedHtml;
}

function extractPlaceholders(html: string): { html: string; placeholders: string[] } {
  const placeholders: string[] = [];
  const put = (markdown: string): string => {
    const token = `\u0001NFPH${placeholders.length}\u0002`;
    placeholders.push(markdown);
    return token;
  };
  let text = html;

  // 代码块 <pre>
  text = text.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_match, inner: string) => {
    const code = decodeHtmlEntities(
      String(inner)
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]*>/g, ""),
    )
      .replace(/\r\n?/g, "\n")
      .replace(/^\n+|\n+$/g, "");
    return `\n\n${put(`\`\`\`\n${code}\n\`\`\``)}\n\n`;
  });

  // 行内代码 <code>
  text = text.replace(/<code\b[^>]*>([\s\S]*?)<\/code\s*>/gi, (_match, inner: string) => {
    const code = decodeHtmlEntities(String(inner).replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
    if (!code) return " ";
    return put(`\`${code}\``);
  });

  // 链接 <a href="...">text</a>
  text = text.replace(
    /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi,
    (_match, href: string, inner: string) => {
      const label = stripTags(inner);
      const safeHref = decodeHtmlEntities(href).trim();
      if (!label) return " ";
      if (!/^https?:\/\//i.test(safeHref)) return label;
      return put(`[${label.replace(/\[|\]/g, "")}](${safeHref})`);
    },
  );

  return { html: text, placeholders };
}

function htmlFragmentToMarkdown(html: string): string {
  const { html: withPlaceholders, placeholders } = extractPlaceholders(html);
  const tokens = withPlaceholders.match(/<\/?[a-zA-Z][^>]*>|[^<]+/g) ?? [];
  let out = "";
  let quoteDepth = 0;
  let linkHref: string | null = null;
  let linkText = "";
  const listStack: Array<{ ordered: boolean; index: number }> = [];

  const ensureBlankLine = () => {
    if (!out) return;
    if (!/\n\n$/.test(out)) {
      out = `${out.replace(/[ \t]+$/, "")}\n\n`;
    }
  };
  const newline = () => {
    if (!out.endsWith("\n")) out += "\n";
  };
  const appendText = (raw: string) => {
    let text = decodeHtmlEntities(raw).replace(/[\t\r\n]+/g, " ").replace(/[ ]{2,}/g, " ");
    if (!text.trim() && /^\s+$/.test(text)) {
      if (out && !/[\s\n]$/.test(out)) text = " ";
      else return;
    }
    if (quoteDepth > 0) {
      text = text
        .split("\n")
        .map((line, index) => (index === 0 ? line : `> ${line}`))
        .join("\n");
    }
    out += text;
  };

  for (const token of tokens) {
    if (!token.startsWith("<")) {
      if (linkHref !== null) {
        linkText += decodeHtmlEntities(token).replace(/\s+/g, " ");
      } else {
        appendText(token);
      }
      continue;
    }
    const closing = /^<\//.test(token);
    const selfClosing = /\/>\s*$/.test(token);
    const nameMatch = /^<\/?\s*([a-zA-Z0-9]+)/.exec(token);
    const tag = (nameMatch?.[1] ?? "").toLowerCase();
    if (!tag) continue;
    const attrHref = /\bhref\s*=\s*["']([^"']+)["']/i.exec(token)?.[1] ?? null;

    if (tag === "a") {
      if (!closing) {
        linkHref = attrHref ? decodeHtmlEntities(attrHref).trim() : null;
        linkText = "";
      } else {
        const label = linkText.trim();
        if (linkHref && label && /^https?:\/\//i.test(linkHref)) {
          appendText(`[${label.replace(/\[|\]/g, "")}](${linkHref})`);
        } else if (label) {
          appendText(label);
        }
        linkHref = null;
        linkText = "";
      }
      continue;
    }
    if (linkHref !== null) continue;

    if (/^h[1-4]$/.test(tag)) {
      if (!closing) {
        ensureBlankLine();
        const level = Number(tag[1]);
        out += `${"#".repeat(level)} `;
      } else {
        out = `${out.replace(/[ \t]+$/, "")}\n\n`;
      }
      continue;
    }
    if (tag === "p" || tag === "div" || tag === "section" || tag === "article" || tag === "header" || tag === "figure") {
      if (!closing) ensureBlankLine();
      else ensureBlankLine();
      continue;
    }
    if (tag === "br") {
      newline();
      continue;
    }
    if (tag === "hr") {
      ensureBlankLine();
      out += "---\n\n";
      continue;
    }
    if (tag === "blockquote") {
      if (!closing) {
        ensureBlankLine();
        quoteDepth += 1;
        out += "> ";
      } else {
        quoteDepth = Math.max(0, quoteDepth - 1);
        ensureBlankLine();
      }
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      if (!closing) {
        ensureBlankLine();
        listStack.push({ ordered: tag === "ol", index: 0 });
      } else {
        listStack.pop();
        ensureBlankLine();
      }
      continue;
    }
    if (tag === "li") {
      if (!closing) {
        newline();
        const list = listStack[listStack.length - 1];
        if (list) {
          if (list.ordered) {
            list.index += 1;
            out += `${list.index}. `;
          } else {
            out += "- ";
          }
        } else {
          out += "- ";
        }
      } else {
        newline();
      }
      continue;
    }
    if (tag === "strong" || tag === "b") {
      out += closing ? "**" : "**";
      continue;
    }
    if (tag === "em" || tag === "i") {
      out += closing ? "*" : "*";
      continue;
    }
    if (tag === "del" || tag === "s") {
      out += closing ? "~~" : "~~";
      continue;
    }
    if (tag === "img") {
      const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(token)?.[1] ?? "";
      const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(token)?.[1] ?? "";
      if (src && /^https?:\/\//i.test(src)) {
        appendText(`![${decodeHtmlEntities(alt)}](${src})`);
      }
      continue;
    }
    if (tag === "tr") {
      if (!closing) newline();
      else newline();
      continue;
    }
    if (tag === "td" || tag === "th") {
      out += " | ";
      continue;
    }
    if (selfClosing) continue;
  }

  let markdown = out;
  markdown = markdown.replace(/\u0001NFPH(\d+)\u0002/g, (_match, index: string) => placeholders[Number(index)] ?? "");
  markdown = markdown
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/ {2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\s+|\s+$/g, "");
  return markdown;
}

function detectMostlyEnglish(markdown: string, language: LearningLanguageId = "en"): boolean {
  const plain = markdown
    .replace(/^>.*$/gm, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  return isMostlyTargetLanguage(plain, language, 10);
}

/**
 * 从任意网页 HTML 提取干净 Markdown：
 * - 清除 script / style / nav / footer / aside 与 HTML 注释；
 * - 保留标题（h1–h4）、段落、列表、代码块、引用与链接；
 * - 末尾附 `> 原文链接：<sourceUrl>`；
 * - 返回标题、Markdown 与是否以当前学习语种为主（默认英语，保持原行为）。
 */
function resolveHttpImageUrl(raw: string, baseUrl: string): string | undefined {
  const cleaned = decodeHtmlEntities(String(raw ?? "")).trim();
  if (!cleaned || /^(data:|javascript:|blob:)/i.test(cleaned)) return undefined;
  try {
    const resolved = baseUrl ? new URL(cleaned, baseUrl) : new URL(cleaned);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return undefined;
    if (/\b(?:1x1|pixel|spacer|tracking)\b/i.test(resolved.pathname)) return undefined;
    return resolved.toString();
  } catch {
    return undefined;
  }
}

function extractCoverUrl(rawHtml: string, contentHtml: string, sourceUrl: string): string | undefined {
  const metaMatches = rawHtml.match(/<meta\b[^>]*>/gi) ?? [];
  const metaOrder = ["og:image", "og:image:secure_url", "twitter:image", "twitter:image:src"];
  const found = new Map<string, string>();
  for (const tag of metaMatches) {
    const keyMatch = /\b(?:property|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
    const contentMatch = /\bcontent\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? "").trim().toLowerCase();
    const content = contentMatch?.[1] ?? contentMatch?.[2] ?? "";
    if (!key || !content || !metaOrder.includes(key)) continue;
    const resolved = resolveHttpImageUrl(content, sourceUrl);
    if (resolved && !found.has(key)) found.set(key, resolved);
  }
  for (const key of metaOrder) {
    const hit = found.get(key);
    if (hit) return hit;
  }
  const imgMatches = contentHtml.match(/<img\b[^>]*>/gi) ?? [];
  for (const tag of imgMatches) {
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
    const src = srcMatch?.[1] ?? srcMatch?.[2] ?? "";
    const resolved = resolveHttpImageUrl(src, sourceUrl);
    if (resolved) return resolved;
  }
  return undefined;
}

export function extractReadableMarkdownFromHtml(
  html: string,
  sourceUrl: string,
  language: LearningLanguageId = "en",
): ClippedWebPage {
  const rawHtml = String(html ?? "");
  const source = String(sourceUrl ?? "").trim();
  const cleaned = stripBoilerplate(rawHtml);
  const title = extractTitle(cleaned, source);
  const contentHtml = pickContentHtml(cleaned);
  const coverUrl = extractCoverUrl(rawHtml, contentHtml, source);
  let body = htmlFragmentToMarkdown(contentHtml);

  if (!body) {
    body = stripTags(contentHtml);
  }
  if (body && !/^#\s/.test(body)) {
    body = `# ${title}\n\n${body}`;
  }
  const linkLine = `> 原文链接：${source}`;
  const markdown = body ? `${body}\n\n${linkLine}` : linkLine;

  return {
    title,
    markdown,
    isMostlyEnglish: detectMostlyEnglish(body, language),
    ...(coverUrl ? { coverUrl } : {}),
  };
}

const MONTH_NAME_RE =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DATE_META_LINE_RE = new RegExp(
  `^(?:(?:published|updated|posted|last\\s+updated)\\s*(?:on\\s*)?)?(?:${MONTH_NAME_RE}\\s+\\d{1,2},?\\s+\\d{4}|\\d{1,2}\\s+${MONTH_NAME_RE}\\s+\\d{4}|\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2})(?:\\s*[|·•—–-]\\s*(?:\\d+\\s*min(?:ute)?s?(?:\\s*read)?|by\\s+[^|]+))?$`,
  "i",
);
const READ_TIME_LINE_RE =
  /^(?:(?:estimated\s+)?reading\s+time\s*[:：]\s*)?\d+\s*min(?:ute)?s?(?:\s+(?:read|listen))?$/i;
const SHARE_LINE_RE =
  /^(?:(?:save(?:\s+(?:this|article|essay|video|post))?|share(?:\s+(?:this(?:\s+(?:article|post|story|page|essay|video))?|on\s+x|on|via|to|article|post|essay|video))?|tweet|post\s+on\s+x|facebook|twitter|pinterest|linkedin|reddit|hacker\s+news|copy\s+link|print|bookmark|email|whatsapp|telegram|bluesky|mastodon)(?:\s*[:：|·•,/&-]\s*|\s+))*(?:save(?:\s+(?:this|article|essay|video|post))?|share(?:\s+(?:this(?:\s+(?:article|post|story|page|essay|video))?|on\s+x|on|via|to|article|post|essay|video))?|tweet|post\s+on\s+x|facebook|twitter|pinterest|linkedin|reddit|hacker\s+news|copy\s+link|print|bookmark|email|whatsapp|telegram|bluesky|mastodon)[\s:：|·•,/&-]*$/i;
const NAV_BOILERPLATE_LINE_RE =
  /^(?:tags?|categories|filed\s+under|topics?|related\s+(?:posts|articles|stories)|table\s+of\s+contents|skip\s+to\s+(?:main\s+)?content|back\s+to\s+top|subscribe(?:\s+now)?|sign\s+up|follow\s+us|leave\s+a\s+comment|comments?|author|written\s+by|previous|next|listen\s+to\s+this\s+(?:essay|article|story|post)|prefer\s+aeon\s+on\s+google)\s*[:：]?$/i;

function isReadingBoilerplateLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^[|\s·•—–\-_*~=/\\]+$/.test(trimmed)) return true;
  if (/^[i×‹›»«]+$/.test(trimmed)) return true;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  if (SHARE_LINE_RE.test(trimmed)) return true;
  if (DATE_META_LINE_RE.test(trimmed)) return true;
  if (READ_TIME_LINE_RE.test(trimmed)) return true;
  if (NAV_BOILERPLATE_LINE_RE.test(trimmed)) return true;
  return false;
}

/**
 * 将网页剪藏 / RSS 正文 Markdown 进一步清洗为适合「英文精读」逐词点查的纯段落文本：
 * - 去除 `# ` 标题符、`> 原文链接：...`、图片语法、列表前缀、代码块围栏与行内 Markdown 强调/链接语法；
 * - 过滤常见博客/外刊样板行（如 `- Share:`、`December 29, 2026 | 10 minutes`、`10 min read`、`Tags:` 等）；
 * - 保留清晰可读的英文段落与语义正文。
 */
export function cleanMarkdownForIntensiveReading(markdown: string): string {
  const rawLines = String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n");

  const blocks: string[] = [];
  let currentBlock: string[] = [];

  const flushBlock = () => {
    if (currentBlock.length === 0) return;
    const joined = currentBlock.join("\n").trim();
    if (joined) blocks.push(joined);
    currentBlock = [];
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushBlock();
      continue;
    }
    if (/^```/.test(trimmed)) {
      flushBlock();
      continue;
    }
    if (/^>\s*原文链接\s*[:：]/.test(trimmed)) {
      continue;
    }
    if (/^[-*_]{3,}\s*$/.test(trimmed)) {
      flushBlock();
      continue;
    }

    let line = trimmed;
    // 去标题、引用、列表前缀
    line = line.replace(/^#{1,6}\s+/, "");
    line = line.replace(/^(?:>\s*)+/, "");
    line = line.replace(/^[-*+•]\s+/, "");
    line = line.replace(/^\d+[.)]\s+/, "");

    // 去图片语法，展开 Markdown 链接为可读标签文本
    line = line.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
    line = line.replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|\/|#)[^)]*\)/gi, "$1");
    line = line.replace(/\[\s*\]\([^)]*\)/g, " ");

    // 去行内 Markdown 强调与行内代码符号
    line = line.replace(/\*\*([^*]+)\*\*/g, "$1");
    line = line.replace(/__([^_]+)__/g, "$1");
    line = line.replace(/~~([^~]+)~~/g, "$1");
    line = line.replace(/`([^`]+)`/g, "$1");
    line = line.replace(/(^|[\s([{"'“‘])\*([^*\n]+)\*(?=$|[\s.,;:!?)\]}"'”’])/g, "$1$2");
    line = line.replace(/(^|[\s([{"'“‘])_([^_\n]+)_(?=$|[\s.,;:!?)\]}"'”’])/g, "$1$2");

    // 表格行竖线整理，折叠多余空白
    line = line.replace(/\s*\|\s*/g, " | ").replace(/\s{2,}/g, " ").trim();
    // 去掉仅在首尾遗留的孤立竖线
    line = line.replace(/^\|\s*|\s*\|$/g, "").trim();

    if (isReadingBoilerplateLine(line)) {
      continue;
    }
    currentBlock.push(line);
  }
  flushBlock();

  return blocks.join("\n\n").trim();
}
