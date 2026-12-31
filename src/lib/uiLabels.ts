/**
 * v2.5.0 双模式集中文案映射：
 * - developer = false（默认学习模式）：面向普通学生，不出现 MCP / Harness / Hub / worker_id 等技术黑话；
 * - developer = true（Developer 模式）：完整保留原有技术文案。
 * 纯模块（不依赖 React / Tauri），qa/pure 可直接 import 断言两种模式文案。
 */

export type HarnessTaskStatusKey = "pending" | "running" | "done" | "failed" | "canceled";

// ---------------------------------------------------------------------------
// 顶栏入口
// ---------------------------------------------------------------------------
export function harnessEntryLabel(developer: boolean): string {
  return developer ? "Harness" : "待整理";
}

export function harnessEntryMenuLabel(developer: boolean): string {
  return developer ? "Harness 队列" : "待整理";
}

export function harnessEntryTitle(developer: boolean): string {
  return developer
    ? "交给 Harness 整理：待整理队列与 MCP 接入"
    : "待整理：查看等电脑整理的题目、页面截图与闪卡";
}

export function harnessEntryAria(developer: boolean): string {
  return developer ? "交给 Harness 整理" : "待整理";
}

// ---------------------------------------------------------------------------
// 电脑整理队列（HarnessPanel）
// ---------------------------------------------------------------------------
export function harnessPanelTitle(developer: boolean): string {
  return developer ? "交给 Harness 整理" : "电脑整理队列";
}

export function harnessPanelSubtitle(developer: boolean): string {
  return developer
    ? "把题目 / 页面截图 / 闪卡列表放进队列（平板与电脑自动同步），电脑上的 WorkBuddy、Gemini CLI 等 MCP 客户端领取后写回解答笔记与闪卡。"
    : "手机拍的题、页面截图和闪卡会先放在这里，电脑开机后自动整理成笔记和闪卡。";
}

export function harnessQueueTabLabel(openCount: number): string {
  const suffix = openCount > 0 ? ` (${openCount})` : "";
  return `待整理队列${suffix}`;
}

export function harnessFlashcardsTabLabel(developer: boolean): string {
  return developer ? "发送闪卡" : "闪卡整理";
}

export function harnessConnectTabLabel(developer: boolean): string {
  return developer ? "接入 Harness" : "连接电脑";
}

const DEV_TASK_STATUS_LABELS: Record<HarnessTaskStatusKey, string> = {
  pending: "等待 Harness",
  running: "Harness 处理中",
  done: "已完成",
  failed: "失败",
  canceled: "已取消",
};

const STUDENT_TASK_STATUS_LABELS: Record<HarnessTaskStatusKey, string> = {
  pending: "等待处理",
  running: "整理中",
  done: "已整理好",
  failed: "整理失败",
  canceled: "已取消",
};

export function taskStatusLabel(status: HarnessTaskStatusKey, developer: boolean): string {
  const table = developer ? DEV_TASK_STATUS_LABELS : STUDENT_TASK_STATUS_LABELS;
  return table[status] ?? table.pending;
}

export function harnessQueueEmptyHint(developer: boolean): string {
  return developer
    ? "在阅读器点「交给 Harness」把当前页（含手写批注的整页截图）放进队列；在 AI 助教点「交给 Harness 整理」发送题目；或到「发送闪卡」勾选闪卡列表。然后在 WorkBuddy / DeepSeek Harness 里说一句「帮我整理待整理任务」，解答笔记与闪卡会自动写回知枢。"
    : "在阅读器点「发给电脑整理」把当前页（含手写批注）放进队列；在 AI 助教点「发给电脑整理」发送题目；或到「闪卡整理」勾选闪卡。电脑上的整理工具领取后，解答笔记与闪卡会自动写回知枢。";
}

export function harnessQueueEmptyConnectLabel(developer: boolean): string {
  return developer ? "查看接入方式" : "连接电脑";
}

export function harnessFlashcardsEmptyHint(developer: boolean): string {
  return developer
    ? "还没有闪卡。先到「闪卡」标签新建几张，再回来发送给 Harness 补充背面或整理成体系。"
    : "还没有闪卡。先到「闪卡」标签新建几张，再回来整理背面或梳理成体系。";
}

export function harnessFlashcardsLead(developer: boolean): string {
  return developer
    ? "勾选需要 Harness 处理的闪卡（正面、背面与学习记录会一起提供给 Harness），可一键选用「近义词/相近词例句对比」或自定义要求。"
    : "勾选需要整理的闪卡（正面、背面与学习记录会一起提供），可一键选用「近义词/相近词例句对比」或自定义要求。";
}

export function harnessWorkerAnyLabel(developer: boolean): string {
  return developer ? "任意 Harness（不指定）" : "任意（不指定）";
}

export function harnessPickCardsHint(developer: boolean): string {
  return developer ? "先勾选要交给 Harness 整理的闪卡" : "先勾选要整理的闪卡";
}

export function harnessCardsQueuedToast(
  developer: boolean,
  count: number,
  targetWorker?: string | null,
): string {
  if (developer) {
    return targetWorker
      ? `已把 ${count} 张闪卡指派给「${targetWorker}」`
      : `已把 ${count} 张闪卡放入待整理队列`;
  }
  return `已把 ${count} 张闪卡加入待整理队列`;
}

export function harnessQuestionQueuedToast(
  developer: boolean,
  targetWorker?: string | null,
): string {
  return developer
    ? `已放入待整理队列${targetWorker ? `（目标：${targetWorker}）` : ""}，在 Harness 里说「帮我整理待整理任务」即可`
    : "已加入待整理队列，电脑开机后会自动整理";
}

// ---------------------------------------------------------------------------
// 手机拍题（PhoneCapturePanel）
// ---------------------------------------------------------------------------
export function captureTitle(developer: boolean): string {
  return developer ? "拍题 · 直投 MCP 队列" : "拍题存错题";
}

export function captureSubtitle(developer: boolean): string {
  return developer
    ? "拍照或选图 → 离线 OCR → 立刻推给云端 / 局域网 Hub"
    : "框选题目发送，电脑自动整理成错题笔记与闪卡";
}

export function captureSubmitLabel(developer: boolean): string {
  return developer ? "直投云端 MCP 队列" : "发给电脑整理";
}

export function captureSubmittingLabel(developer: boolean): string {
  return developer ? "正在直投云端 MCP 队列…" : "正在发送…";
}

export function captureFootnote(developer: boolean): string {
  return developer
    ? "提交后会生成一条 Harness 待整理任务：已配局域网电脑时优先局域网快传，否则走 WebDAV 云端 Hub；电脑端的 MCP 直接处理这条队列。"
    : "原图直传视觉模型解析，无需手动改字。";
}

// ---------------------------------------------------------------------------
// 阅读器 / 划词（DocumentReader · ReaderOverlays）
// ---------------------------------------------------------------------------
export function readerSendLabel(developer: boolean): string {
  return developer ? "交给 Harness" : "发给电脑整理";
}

export function readerSendTitle(developer: boolean): string {
  return developer
    ? "交给 Harness 整理：把当前页（含手写批注的整页截图与文字）放进待整理队列，由电脑上的 WorkBuddy / DeepSeek Harness 解题并写回笔记与闪卡；仅作为 Harness 任务截图，不写入你的摘录"
    : "发给电脑整理：把当前页（含手写批注的整页截图与文字）放进待整理队列，电脑开机后自动整理并写回笔记与闪卡；不写入你的摘录";
}

export function readerClipPrompt(developer: boolean): string {
  return developer
    ? "框选发给 Harness：拖拽框选区域（只作为 Harness 任务截图，不写入摘录；长按页面或 Ctrl+Shift+S 也可进入；按 Esc 取消）"
    : "框选发给电脑整理：拖拽框选区域（不写入摘录；长按页面或 Ctrl+Shift+S 也可进入；按 Esc 取消）";
}

export function readerClipTargetTitle(developer: boolean): string {
  return developer
    ? "交给 Harness：只创建待整理任务截图，不写入摘录"
    : "发给电脑整理：只创建待整理任务截图，不写入摘录";
}

export function readerClipTargetLabel(developer: boolean): string {
  return developer ? "交给 Harness" : "发给电脑整理";
}

export function readerClipWholePageLabel(developer: boolean): string {
  return developer ? "整页交给 Harness" : "整页发给电脑整理";
}

export function readerClipNoteTitle(developer: boolean): string {
  return developer
    ? "截图记笔记：点此拖拽框选（存为图片摘录 + 插入笔记），或长按页面 / Ctrl+Shift+S 进入；只存档为摘录，不会发给 Harness"
    : "截图记笔记：点此拖拽框选（存为图片摘录 + 插入笔记），或长按页面 / Ctrl+Shift+S 进入；只存档为摘录，不会发给电脑整理";
}

export function readerQueuedNotice(
  developer: boolean,
  pageNum: number,
  kind: "page" | "clip",
): string {
  const subject = kind === "page" ? "（含手写批注的整页截图）" : "的区域截图";
  if (developer) {
    return `已把第 ${pageNum} 页${subject}交给 Harness，待整理队列 +1（不写入摘录）`;
  }
  return `已把第 ${pageNum} 页${subject}发给电脑，等电脑整理后写回笔记与闪卡（不写入摘录）`;
}

export function readerQueuedToast(developer: boolean, kind: "page" | "clip"): string {
  const subject = kind === "page" ? "页面截图" : "区域截图";
  if (developer) {
    return `已交给 Harness：${subject}进入待整理队列（不写入摘录），在 Harness 里说「帮我整理待整理任务」即可`;
  }
  return `已发给电脑整理：${subject}已进入待整理队列（不写入摘录），电脑开机后会自动整理`;
}

export function readerSendFailedPrefix(developer: boolean): string {
  return developer ? "交给 Harness 失败" : "发送失败";
}

export function readerDragHarnessPrompt(
  developer: boolean,
  kind: "page" | "ink" | "image",
): string {
  const thing = kind === "ink" ? "手写区域" : kind === "image" ? "图片区域" : "区域";
  return developer ? `拖拽框选要发给 Harness 的${thing}` : `拖拽框选要发给电脑整理的${thing}`;
}

// ---------------------------------------------------------------------------
// AI 助教（AiPanel）
// ---------------------------------------------------------------------------
export function aiSendLabel(developer: boolean): string {
  return developer ? "交给 Harness 整理" : "发给电脑整理";
}

export function aiSendTitle(developer: boolean): string {
  return developer
    ? "把这道题放进待整理队列，交给电脑上的 Harness（WorkBuddy / Claude Code / Gemini CLI 等）解题并写回笔记与闪卡"
    : "把这道题发给电脑整理：电脑开机后自动解题，并写回笔记与闪卡";
}

export function aiModeToggleLabel(developer: boolean): string {
  return developer ? "切到 Harness 引擎" : "切到电脑整理";
}

export function aiQueueOptionLabel(developer: boolean): string {
  return developer ? "外部 Harness 队列 · 交给 WorkBuddy 等处理" : "电脑整理队列 · 由电脑上的 AI 工具处理";
}

export function aiHarnessHint(developer: boolean): string {
  return developer
    ? "Harness 模式：提问与自动检索到的相关笔记标题/摘要将放入本机待整理队列，由电脑端 Harness 处理并写回笔记与闪卡。"
    : "电脑整理模式：提问与自动检索到的相关笔记标题/摘要会放进待整理队列，电脑开机后自动处理并写回笔记与闪卡。";
}

export function aiHarnessPlaceholder(developer: boolean): string {
  return developer ? "输入题目或问题，交给 Harness 队列处理…" : "输入题目或问题，发给电脑整理…";
}

export function aiSendSubmitLabel(developer: boolean): string {
  return developer ? "交给 Harness" : "发给电脑整理";
}

export function aiSendFailedMessage(developer: boolean): string {
  return developer ? "提交 Harness 队列失败，请检查本地服务或目标 Worker 设置" : "发送失败，请稍后再试";
}

export function aiStatusRoleLabel(developer: boolean): string {
  return developer ? "Harness 队列" : "整理队列";
}

export function aiStatusText(developer: boolean, workerLabel: string): string {
  return developer
    ? `已放入 Harness 待整理队列（目标：${workerLabel}），电脑端 Harness 处理完并同步后将生成笔记与闪卡`
    : "已加入待整理队列，电脑开机后会自动整理成笔记与闪卡";
}
