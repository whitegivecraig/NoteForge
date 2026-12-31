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

// ---------------------------------------------------------------------------
// v2.5.0 Batch 3：连接电脑向导（HarnessPanel connect tab）
// ---------------------------------------------------------------------------
export function connectWizardTitle(developer: boolean): string {
  return developer
    ? "自动检测本机 Harness 并一键注入 MCP 配置"
    : "3 步连上电脑，让电脑自动整理";
}

/** 默认学习模式不出现「Harness」字样，按目标 id 给出白话名称。 */
export function connectTargetName(developer: boolean, id: string, rawName: string): string {
  if (developer) return rawName;
  switch (id) {
    case "dsh":
      return "DeepSeek 整理工具";
    case "workbuddy":
      return "WorkBuddy";
    case "claude_code":
      return "Claude Code";
    case "cursor":
      return "Cursor";
    case "gemini_cli":
      return "Gemini CLI";
    case "codex_cli":
      return "Codex CLI";
    default:
      return rawName.replace(/Harness/gi, "整理工具");
  }
}

export function connectWizardLead(developer: boolean): string {
  return developer
    ? "检测主流 Harness 配置文件（WorkBuddy / Claude Code / Cursor / Gemini CLI / Codex CLI / DeepSeek Harness），一键写入 noteforge MCP 节点：原文件先备份 .bak，仅安全合并 noteforge 节点不破坏其它 MCP 配置，写入后自动自检 stdio。"
    : "电脑上装了下面任意一个整理工具就够了。点「一键连接」，我们会先备份原配置，只把「知枢」加进去，然后自动检查能不能连上。";
}

export function connectStepInstallLabel(developer: boolean): string {
  return developer ? "① 检测已安装的 Harness" : "① 确认电脑上装了整理工具";
}

export function connectStepInjectLabel(developer: boolean): string {
  return developer ? "② 一键注入 MCP 配置（.bak 备份）" : "② 点「一键连接」自动写好配置";
}

export function connectStepVerifyLabel(developer: boolean): string {
  return developer ? "③ 自动自检 stdio 绿灯" : "③ 自动检查，绿灯即可用";
}

export function connectRedetectLabel(developer: boolean): string {
  return developer ? "重新检测" : "重新检测";
}

export function connectTargetStatusLabel(
  developer: boolean,
  target: { detected: boolean; configured: boolean; canInject: boolean },
): string {
  if (target.configured) return developer ? "已注入 noteforge MCP" : "已连接";
  if (!target.detected) return developer ? "未检测到" : "电脑上没装";
  if (!target.canInject) return developer ? "需手动粘贴 YAML patch" : "需手动设置";
  return developer ? "已安装，待注入" : "已安装，待连接";
}

export function connectInjectButtonLabel(developer: boolean, configured: boolean): string {
  if (developer) return configured ? "重新注入" : "一键注入";
  return configured ? "重新连接" : "一键连接";
}

export function connectInjectingLabel(developer: boolean): string {
  return developer ? "正在写入配置…" : "正在连接…";
}

export function connectSelfTestLabel(developer: boolean): string {
  return developer ? "运行 MCP 自检" : "检查连接";
}

export function connectSelfTestingLabel(developer: boolean): string {
  return developer ? "自检中…" : "检查中…";
}

export function connectGreenLabel(developer: boolean): string {
  return developer
    ? "自检通过（MCP stdio 正常）：已可领取待整理队列"
    : "连接成功：电脑可以自动整理你的错题了";
}

export function connectGreenDetail(developer: boolean, report: { toolCount: number; latencyMs: number }): string {
  return developer
    ? `stdio OK · ${report.toolCount} 个工具 · ${report.latencyMs}ms`
    : `已就绪 · ${report.toolCount} 项能力 · 用时 ${report.latencyMs}ms`;
}

export function connectSelfTestFailedLabel(developer: boolean): string {
  return developer ? "自检未通过" : "还没连上，按提示检查一下";
}

export function connectInjectSuccessToast(
  developer: boolean,
  name: string,
  backupPath?: string | null,
): string {
  return developer
    ? `已写入 ${name} 配置${backupPath ? `（原文件已备份为 ${backupPath}）` : "（新建配置文件）"}`
    : `已连上「${name}」，原配置已自动备份`;
}

export function connectInjectFailToast(developer: boolean, name: string, detail: string): string {
  return developer
    ? `写入 ${name} 配置失败：${detail}`
    : `连接「${name}」失败：请确认已安装并重试（${detail}）`;
}

export function connectNoTargetHint(developer: boolean): string {
  return developer
    ? "未检测到已安装的 Harness（WorkBuddy / Claude Code / Cursor / Gemini CLI / Codex CLI）；也可用「直连通用 API Key」退路。"
    : "没检测到整理工具：先安装 WorkBuddy / Claude Code / Cursor / Gemini CLI / Codex CLI 中任意一个再点「重新检测」；也可以到设置里选「填一枚通用 API Key」，或直接用纯本地模式。";
}

export function connectManualTargetHint(developer: boolean, name: string): string {
  return developer
    ? `${name} 为 YAML patch，请复制下方配置手动粘贴到其 profile 配置。`
    : `「${name}」需要在它的设置里粘贴一段配置（点下方「复制配置」后粘贴）。`;
}

export function connectPromptTitle(developer: boolean): string {
  return developer ? "对 Harness 说的一句话" : "怎么让它开始整理";
}

export function connectPromptExample(developer: boolean, rawExample: string): string {
  return developer
    ? rawExample
    : "把「待整理」里的题目和页面截图整理成错题笔记和闪卡，写回知枢。";
}

export function connectReviewedTitle(developer: boolean): string {
  return developer ? "定期复盘指令模板（get_learning_digest）" : "每周复盘模板";
}

export function connectWizardSkipHint(developer: boolean): string {
  return developer
    ? "不想自动写入？下方保留了完整的手动配置块（mcpExe / 数据目录 / HTTP MCP / WorkBuddy / DSH）。"
    : "不需要手动改任何配置文件；如果只用 API Key 或纯本地模式，可以直接跳过这一步。";
}

export function connectMobileGuideTitle(developer: boolean): string {
  return developer ? "移动端接入" : "手机 / 平板如何连上电脑";
}

export function connectMobileGuideBody(developer: boolean): string {
  return developer
    ? "移动端不直接写配置文件：请在电脑端打开设置 → 接入 Harness 完成 MCP 注入或启动 HTTP MCP，再用手机拍题 / 发给电脑整理，任务会经局域网或云端同步到电脑。"
    : "手机 / 平板不用配置任何东西：先在电脑上完成「连接电脑」配置，之后照常拍题、点「发给电脑整理」，题目会经同一 Wi-Fi 或云端同步到电脑自动整理。";
}
