import { reportUserStateWrite } from "./userStateBus.ts";

export type WebSiteCategory = "course" | "drive" | "academic" | "ai" | "custom";

export interface WebSiteBookmark {
  id: string;
  name: string;
  url: string;
  category: WebSiteCategory;
  description?: string;
  defaultCourseId?: string | null;
  builtIn?: boolean;
  /** 为 true 时默认用系统浏览器打开（避免内嵌 WebView 触发 Google OAuth / Cloudflare 拦截）。 */
  openExternal?: boolean;
}

export const WEB_HUB_STORAGE_KEY = "noteforge:web-hub:v1";

export const WEB_CATEGORY_META: Array<{ value: WebSiteCategory; label: string }> = [
  { value: "course", label: "网课平台" },
  { value: "drive", label: "常用网盘" },
  { value: "academic", label: "学术与教务" },
  { value: "ai", label: "免费网页 AI" },
  { value: "custom", label: "自定义" },
];

/** 内置精选学习导航（纯本地书签，不包含任何账号凭据）。 */
export const DEFAULT_WEB_BOOKMARKS: WebSiteBookmark[] = [
  {
    id: "builtin-bilibili",
    name: "B 站学习区",
    url: "https://www.bilibili.com/v/knowledge/",
    category: "course",
    description: "公开课、考研与技能学习视频",
    builtIn: true,
  },
  {
    id: "builtin-icourse163",
    name: "中国大学 MOOC",
    url: "https://www.icourse163.org/",
    category: "course",
    description: "高校课程与慕课堂",
    builtIn: true,
  },
  {
    id: "builtin-xuetangx",
    name: "学堂在线",
    url: "https://www.xuetangx.com/",
    category: "course",
    description: "清华大学发起的中文慕课平台",
    builtIn: true,
  },
  {
    id: "builtin-chaoxing",
    name: "超星学习通",
    url: "https://i.chaoxing.com/",
    category: "course",
    description: "课程资料、作业与考试",
    builtIn: true,
  },
  {
    id: "builtin-mit-ocw",
    name: "MIT OCW",
    url: "https://ocw.mit.edu/",
    category: "course",
    description: "MIT 开放课程与讲义",
    builtIn: true,
  },
  {
    id: "builtin-quark",
    name: "夸克网盘",
    url: "https://pan.quark.cn/",
    category: "drive",
    description: "网课视频与资料分享",
    builtIn: true,
  },
  {
    id: "builtin-baidu-pan",
    name: "百度网盘",
    url: "https://pan.baidu.com/",
    category: "drive",
    description: "学习资料与电子书",
    builtIn: true,
  },
  {
    id: "builtin-alipan",
    name: "阿里云盘",
    url: "https://www.alipan.com/",
    category: "drive",
    description: "大容量资料与 PDF 下载",
    builtIn: true,
  },
  {
    id: "builtin-onedrive",
    name: "OneDrive",
    url: "https://onedrive.live.com/",
    category: "drive",
    description: "个人或学校 OneDrive 文件",
    builtIn: true,
  },
  {
    id: "builtin-arxiv",
    name: "arXiv",
    url: "https://arxiv.org/",
    category: "academic",
    description: "预印本论文与最新研究",
    builtIn: true,
  },
  {
    id: "builtin-scholar",
    name: "Google Scholar",
    url: "https://scholar.google.com/",
    category: "academic",
    description: "学术文献检索",
    builtIn: true,
  },
  {
    id: "builtin-cnki",
    name: "中国知网",
    url: "https://www.cnki.net/",
    category: "academic",
    description: "中文期刊与学位论文",
    builtIn: true,
  },
  // v1.3 Batch 4：免费网页 AI（仅做书签跳转，不提取 Cookie、不代理、不注入脚本）
  {
    id: "builtin-ai-deepseek",
    name: "DeepSeek",
    url: "https://chat.deepseek.com/",
    category: "ai",
    description: "免费网页 AI · 写作批改与学习复盘",
    builtIn: true,
  },
  {
    id: "builtin-ai-kimi",
    name: "Kimi",
    url: "https://kimi.moonshot.cn/",
    category: "ai",
    description: "免费网页 AI · 长文阅读与润色",
    builtIn: true,
  },
  {
    id: "builtin-ai-doubao",
    name: "豆包",
    url: "https://www.doubao.com/chat/",
    category: "ai",
    description: "免费网页 AI · 对话与批改",
    builtIn: true,
  },
  {
    id: "builtin-ai-qianwen",
    name: "通义千问",
    url: "https://tongyi.aliyun.com/qianwen/",
    category: "ai",
    description: "免费网页 AI · 写作与翻译",
    builtIn: true,
  },
  {
    id: "builtin-ai-gemini",
    name: "Gemini",
    url: "https://gemini.google.com/",
    category: "ai",
    description: "Google Gemini（默认用系统浏览器打开，避免 OAuth 拦截）",
    builtIn: true,
    openExternal: true,
  },
  {
    id: "builtin-ai-chatgpt",
    name: "ChatGPT",
    url: "https://chatgpt.com/",
    category: "ai",
    description: "ChatGPT（默认用系统浏览器打开，避免 Cloudflare 拦截）",
    builtIn: true,
    openExternal: true,
  },
];

function cloneDefaults(): WebSiteBookmark[] {
  return DEFAULT_WEB_BOOKMARKS.map((bookmark) => ({ ...bookmark }));
}

function webStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
}

export function webHostname(url: string): string {
  return hostnameOf(url);
}

/**
 * 规范化用户输入 / 原生回传的网址：自动补全 https://，仅允许 http / https，
 * 拒绝 javascript: / file: / data: 等危险协议。
 */
export function normalizeWebUrl(raw: string): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (/^(javascript|file|data|vbscript|blob|about|chrome|ftp|mailto|tel):/i.test(trimmed)) {
    return null;
  }
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    // Reject other schemes (e.g. `foo:bar`) while still allowing host:port.
    if (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^[^:]+:\d+(\/|$)/.test(candidate)) {
      return null;
    }
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function sanitizeBookmark(raw: unknown): WebSiteBookmark | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const url = normalizeWebUrl(typeof obj.url === "string" ? obj.url : "");
  if (!url) return null;
  const categoryRaw = typeof obj.category === "string" ? obj.category : "custom";
  const category: WebSiteCategory =
    categoryRaw === "course" || categoryRaw === "drive" || categoryRaw === "academic" || categoryRaw === "ai"
      ? categoryRaw
      : "custom";
  const name =
    (typeof obj.name === "string" && obj.name.trim()) || hostnameOf(url);
  const id =
    (typeof obj.id === "string" && obj.id.trim()) ||
    `web-${category}-${Math.random().toString(36).slice(2, 8)}`;
  const description =
    typeof obj.description === "string" && obj.description.trim()
      ? obj.description.trim()
      : undefined;
  const defaultCourseId =
    typeof obj.defaultCourseId === "string" && obj.defaultCourseId.trim()
      ? obj.defaultCourseId.trim()
      : null;
  return {
    id,
    name,
    url,
    category,
    ...(description ? { description } : {}),
    defaultCourseId,
    builtIn: obj.builtIn === true,
    ...(obj.openExternal === true ? { openExternal: true } : {}),
  };
}

export function loadWebBookmarks(): WebSiteBookmark[] {
  const storage = webStorage();
  if (!storage) return cloneDefaults();
  try {
    const raw = storage.getItem(WEB_HUB_STORAGE_KEY);
    if (raw === null) return cloneDefaults();
    const parsed = JSON.parse(raw) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { bookmarks?: unknown }).bookmarks)
        ? ((parsed as { bookmarks: unknown[] }).bookmarks)
        : null;
    if (!list) return cloneDefaults();
    return list
      .map((item) => sanitizeBookmark(item))
      .filter((item): item is WebSiteBookmark => Boolean(item));
  } catch {
    return cloneDefaults();
  }
}

export function saveWebBookmarks(list: WebSiteBookmark[]): WebSiteBookmark[] {
  const clean = list
    .map((item) => sanitizeBookmark(item))
    .filter((item): item is WebSiteBookmark => Boolean(item));
  const storage = webStorage();
  if (storage) {
    try {
      const serialized = JSON.stringify(clean);
      if (storage.getItem(WEB_HUB_STORAGE_KEY) !== serialized) {
        storage.setItem(WEB_HUB_STORAGE_KEY, serialized);
        if (storage === webStorage()) reportUserStateWrite("web-hub");
      }
    } catch {
      // localStorage 不可用或已满时仍返回整理后的列表，内存态继续可用。
    }
  }
  return clean;
}

export interface WebBookmarkInput {
  id?: string;
  name: string;
  url: string;
  category?: WebSiteCategory;
  description?: string;
  defaultCourseId?: string | null;
}

export function upsertWebBookmark(
  list: WebSiteBookmark[],
  input: WebBookmarkInput,
): WebSiteBookmark[] {
  const url = normalizeWebUrl(input.url);
  if (!url) return list.slice();
  const existing = input.id ? list.find((item) => item.id === input.id) : undefined;
  const id =
    existing?.id ||
    (input.id && input.id.trim()) ||
    `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const bookmark: WebSiteBookmark = {
    id,
    name: input.name.trim() || hostnameOf(url),
    url,
    category: input.category ?? existing?.category ?? "custom",
    description:
      (input.description ?? existing?.description ?? "").trim() || undefined,
    defaultCourseId:
      input.defaultCourseId !== undefined
        ? input.defaultCourseId
        : existing?.defaultCourseId ?? null,
    builtIn: existing?.builtIn ?? false,
    ...(existing?.openExternal ? { openExternal: true } : {}),
  };
  if (existing) {
    return list.map((item) => (item.id === existing.id ? bookmark : item));
  }
  return [...list, bookmark];
}

export function deleteWebBookmark(list: WebSiteBookmark[], id: string): WebSiteBookmark[] {
  return list.filter((item) => item.id !== id);
}

export function resetDefaultBookmarks(): WebSiteBookmark[] {
  const defaults = cloneDefaults();
  saveWebBookmarks(defaults);
  return defaults;
}

export function filterWebBookmarks(
  list: WebSiteBookmark[],
  category: WebSiteCategory | "all" | null = "all",
  query = "",
): WebSiteBookmark[] {
  const q = query.trim().toLowerCase();
  return list.filter((item) => {
    if (category && category !== "all" && item.category !== category) return false;
    if (!q) return true;
    return `${item.name} ${item.url} ${item.description ?? ""}`.toLowerCase().includes(q);
  });
}

export interface WebCapturePayload {
  kind: "screenshot" | "text" | "download";
  action?: "note" | "mistake" | "harness";
  courseId?: string | null;
  courseName?: string | null;
  fileName?: string | null;
  imagePath?: string | null;
  localPath?: string | null;
  pageUrl?: string | null;
  pageTitle?: string | null;
  note?: string | null;
  text?: string | null;
  reason?: string | null;
}

/** 校验 Android StudyWebActivity 通过 SharedPreferences 回传的 JSON。 */
export function parseWebCapturePayload(raw: string): WebCapturePayload | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const obj = data as Record<string, unknown>;
  const kind = typeof obj.kind === "string" ? obj.kind : "";
  if (kind !== "screenshot" && kind !== "text" && kind !== "download") return null;

  const str = (value: unknown): string | null =>
    typeof value === "string" && value.trim() ? value.trim() : null;
  const pageUrlRaw = str(obj.pageUrl);
  const pageUrl = pageUrlRaw ? normalizeWebUrl(pageUrlRaw) : null;
  const base = {
    courseId: str(obj.courseId),
    courseName: str(obj.courseName),
    pageUrl,
    pageTitle: str(obj.pageTitle),
    note: str(obj.note),
  };

  if (kind === "screenshot") {
    const fileName = str(obj.fileName);
    const imagePath = str(obj.imagePath);
    if (!fileName && !imagePath) return null;
    const actionRaw = typeof obj.action === "string" ? obj.action : "note";
    const action: "note" | "mistake" | "harness" =
      actionRaw === "mistake" || actionRaw === "harness" ? actionRaw : "note";
    return {
      kind,
      action,
      ...base,
      fileName,
      imagePath,
      reason: str(obj.reason),
    };
  }

  if (kind === "text") {
    const text = typeof obj.text === "string" ? obj.text.trim() : "";
    if (!text) return null;
    return { kind, ...base, text: text.slice(0, 50000) };
  }

  const localPath = str(obj.localPath);
  if (!localPath) return null;
  return { kind, ...base, fileName: str(obj.fileName), localPath };
}
