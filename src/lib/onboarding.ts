/**
 * v1.1.1 first-run onboarding — lightweight 4-step cards shown only on the
 * first launch (localStorage flag), reopenable from 设置 → 偏好.
 * Pure data + storage helpers live here so qa/pure.mjs can assert them.
 */
export const ONBOARDING_STORAGE_KEY = "noteforge:onboarding:v1";

export type OnboardingIconKey = "course" | "note" | "review" | "ai";

export interface OnboardingStep {
  id: string;
  title: string;
  body: string;
  tips: string[];
  icon: OnboardingIconKey;
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: "course",
    title: "新建课程与导入 PDF",
    icon: "course",
    body: "先点顶栏左上角的「课程空间」按钮展开课程列表（电脑端固定在左侧栏），新建一门课后到「阅读 / 手写」导入 PDF、Markdown，或直接新建手写本。",
    tips: [
      "平板与窄屏上，顶栏左上角的「课程空间」就是课程列表入口",
      "支持 PDF / Markdown / 手写本，文件只保存在本机，手写层可跨端叠加",
      "设置 → 同步可按需开启局域网直连或 WebDAV",
    ],
  },
  {
    id: "note",
    title: "划词 / 截图 / 手写记笔记",
    icon: "note",
    body: "打开文档后，点阅读器顶部的「划词」拖选页面文字，即可高亮、存为摘录或问 AI；「查找」搜全书关键词，「手写」切换到笔迹批注，长按页面可截图记笔记或框选发给电脑整理。",
    tips: [
      "截图保存后自动做本机 OCR，之后可以全文检索",
      "新建笔记内置康奈尔 / 错题复盘 / 实验报告 / 论文精读模板",
    ],
  },
  {
    id: "review",
    title: "一键转闪卡，用 FSRS 复习",
    icon: "review",
    body: "摘录、笔记和错题都能一键转成闪卡，系统按 FSRS 记忆曲线安排每日复习队列。",
    tips: [
      "首页「今日」看板显示到期张数、每日计划与连续天数",
      "错题集可一键生成 A4 复习卷，直接打印或导出 PDF",
    ],
  },
  {
    id: "ai",
    title: "AI 助教与整理方式（三选一）",
    icon: "ai",
    body: "在「AI 助教」配置本地或在线模型随时答疑；需要批量整理题目时，可以把题目发给电脑整理，让电脑上的工具写回笔记与闪卡。下面三种上手方式任选一种即可。",
    tips: [
      "AI 回答支持公式与 Markdown 渲染，可存为笔记或转为闪卡",
      "三种方式：复用电脑上的订阅工具（0 额外 API 费）/ 填一枚通用 API Key / 纯本地与免费网页 AI（零配置）",
    ],
  },
];

export function isOnboardingDone(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === "1";
  } catch {
    // Storage blocked: treat as done so the guide never blocks every launch.
    return true;
  }
}

export function markOnboardingDone(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, "1");
    }
  } catch {
    // storage unavailable: the guide only closes for this session
  }
}

/** Removes the first-run flag so the next open shows the guide again. */
export function resetOnboarding(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(ONBOARDING_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function clampOnboardingStep(index: number, total: number = ONBOARDING_STEPS.length): number {
  if (!Number.isFinite(index) || total <= 0) return 0;
  const rounded = Math.trunc(index);
  return Math.min(Math.max(rounded, 0), total - 1);
}