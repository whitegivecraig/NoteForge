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
    title: "30 秒上手：手机一拍，变成带原题跳链的错题与闪卡",
    icon: "course",
    body: "打开知枢先点顶栏左上角的「课程空间」展开课程列表（电脑端固定在左侧栏），可以新建课程或选一键开局；之后在手机 / 平板上拍一道题发给电脑整理，就会自动变成带原题跳链的本地错题笔记和 FSRS 复习闪卡，0 API 费。",
    tips: [
      "课程列表入口：平板与窄屏在顶栏左上角的「课程空间」",
      "支持 PDF / Markdown / 手写本，文件只保存在本机，手写层可跨端叠加",
      "30 秒体验：拍题 → 发给电脑整理 → 错题本里点原题跳回那一页",
    ],
  },
  {
    id: "note",
    title: "读 PDF、划词、手写与截图记笔记",
    icon: "note",
    body: "打开文档后，点阅读器顶部的「划词」拖选页面文字，即可高亮、存为摘录或问 AI；「查找」搜全书关键词，「手写」切换到笔迹批注，长按页面可截图记笔记，或框选一道题发给电脑整理。",
    tips: [
      "PDF / 讲义都能分屏读，划词、手写、截图都会自动带上 [[doc:id#page]] 原题跳链",
      "截图保存后自动在本机转成可搜索文字，之后可以全文检索",
      "新建笔记内置康奈尔 / 错题复盘 / 实验报告 / 论文精读模板",
    ],
  },
  {
    id: "review",
    title: "错题与闪卡：按 FSRS 记忆曲线复习",
    icon: "review",
    body: "拍下的题整理完就是带原题跳链的本地错题本；摘录、笔记和错题都能一键转成闪卡，系统按 FSRS 记忆曲线安排每日复习队列，看过就不再忘。",
    tips: [
      "首页「今日」看板显示到期张数、每日计划与连续天数",
      "错题重刷台默认遮盖解析重做，1–4 评分联动记忆曲线",
      "错题集可一键生成 A4 复习卷，直接打印或导出 PDF",
    ],
  },
  {
    id: "ai",
    title: "0 API 费也能用的 AI 助教（三种上手方式任选其一）",
    icon: "ai",
    body: "在「AI 助教」配置本地或在线模型随时答疑；需要批量整理题目时，可以把题目发给电脑整理，让电脑上的工具写回笔记与闪卡。下面三种上手方式任选一种即可，不想折腾就保持默认方式。",
    tips: [
      "AI 回答支持公式与 Markdown 渲染，可存为笔记或转为闪卡",
      "三种方式：① 复用电脑上的订阅工具（0 额外 API 费）/ ② 填一枚通用 API Key（1 分钟开箱）/ ③ 纯本地与免费网页 AI（零配置）",
      "保持默认「复用电脑上的订阅工具」：电脑开机后会自动整理拍下的题",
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