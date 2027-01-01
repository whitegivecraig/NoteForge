# NoteForge / 知枢 版本路线图

> 基线：v0.1.0（2026-12-21）
> 版本原则：只修问题和做体验打磨时只升补丁位；真正有新能力落地才升次版本号。任何版本都不直接跳大版本。
> 质量红线：每个版本发布前必须通过 `npx tsc -p tsconfig.json --noEmit`、`npm run build`、`cargo test`、`npm run qa` 与真机冒烟（Windows + Android 平板）。
> **2026-12-31 路线校准（响应真实用户可用性反馈）**：暂停盲目横向堆新功能，以**「做减法、降门槛、藏底层、倒叙事」**为核心重排后续版本——在继续扩展网课伴学与智能调度前，先用 `v2.5.0`（P0+P1）彻底拆分「默认学习模式 / Developer 模式」、重构拍题采集摩擦并补齐一键上手兜底，再用 `v2.6.0`（P2+自动化）打通拍题「快慢双轨」与后台自动整理；对外传播与 README 全面改为「先抛 30 秒结果、再按需亮架构底牌」。详见文末「路线校准：2026-12-31 真实用户可用性反馈复盘」。

## 版本总览

| 版本 | 主题 | 目标 | 预计周期 | 状态 |
|---|---|---|---|---|
| v0.1.1 | 稳定收口 | 遗留 P1/P2 清零，建立质量基线 | 约 1 周 | 自动化完成，待真机冒烟 |
| v0.2.0 | 数据主权 | 版本历史、回收站、完整导入导出 | 2–3 周 | 自动化完成，待真机冒烟（笔记版本历史 / 回收站 / 开放格式导入导出） |
| v0.3.0 | 同步引擎 2.0 | 增量同步、冲突可见、附件同步 | 3–4 周 | 自动化完成，待真实 WebDAV / 真机联调（字段级合并、附件分块续传、墓碑 GC 留待 v0.3.1） |
| v0.3.1 | 同步加固 + PC 阅读器止血 | 弱网 / 续传 / 错误白话 / 冲突字段对照 / 扫描版 PDF OCR 划词 | 1–2 周 | 已发布（自动化通过；字段级自动合并、上传分块、墓碑 GC、真实 WebDAV 联调转 v0.3.2） |
| v0.3.2 | 字段级自动合并 + 同步日志 GC | schema v5 基线快照 / 三路字段合并 / 冲突收窄 / `sync_changes` 压缩 | 1–2 周 | 已发布（自动化通过；上传分块、正文行级三路合并、真实 WebDAV 回归、传输抽象转 v0.3.3） |
| v0.3.3 | 正文行级合并与行内 diff | 正文按行三路合并 / 冲突行内高亮 / v4→v5 自动化升级回归 | 1–2 周 | 已发布（自动化通过；上传分块、真实 WebDAV 回归、传输抽象转 v0.3.4） |
| v0.3.4 | 同步传输收尾 | 附件上传分块/断点续传、同步传输抽象层、断网恢复回归 | 1–2 周 | 已发布（自动化通过；真实外部 WebDAV 实机联调待办） |
| v0.3.5 | 真实 HTTP 联调回归 | 修复 Nextcloud PROPFIND 命名空间；本地 HTTP WebDAV + 真实 curl 分块失败续传全链路回归 | 1 周 | 已发布（自动化通过；真实外部 WebDAV 账号与真机联调待办） |
| v0.3.6 | 真机联调与稳定性收口 | Android 真机冷启动 / v2→v5 实机升级 / 主链路走查；Android 版本同步修复 | 1 周 | 已发布（Android 真机冒烟通过；真实外部 WebDAV 与断网重连转 v0.3.7） |
| v0.3.7 | Android 真机回归与缺陷修复 | 非 WebDAV 功能真机复测；回收站彻底删除清理附件/手写文件；原生手写手指模式提示；移动端 AI 文案 | 1 周 | 已发布（真机复测通过；真实外部 WebDAV 与断网重联转 v0.3.8） |
| v0.3.8 | 局域网直连同步 + 实机回归 | PC 内置局域网同步服务；同一 Wi-Fi 下平板自动双向同步（含 PDF 附件与手写）；真实 WebDAV / 断网等实机演练 | 1 周 | 已发布（局域网直连实机联调通过；外部 WebDAV / 断网 / 完整恢复实机项转后续） |
| v0.3.9 | 评审响应与体验治理 | 局域网配对码安全 / 设置四分组 / 今日反馈条 / 字号 token / 整卡可点 + AI 未配置态 / 台账三列 + CI | 1 周 | 版本号与记录已就绪（0.3.9）；待自动化复跑、打包与真机冒烟 |
| v0.3.10 | Windows 实机冒烟 P3 修复 | 单实例检查前置 / 备份大小 GB / WebDAV 不可达快速失败 | 1 天 | 已发布（0.3.10 msi/nsis 产出并实机复测；Android 真机复跑待办） |
| v0.3.11 | 体验补丁（学生视角评审顺手项） | 闪卡列表徽标降噪 / 课程删除按钮悬停显示 + 学生视角缺口清单 | 1 天 | 已产出（见 `docs/student-gaps-2026-12-23.md`） |
| v0.4.0 | 学习闭环补缺（学生视角） | 每日目标与复习计划 / 学习统计 / PDF 搜索·目录·书签 / 全库检索 / 本地使用计数 | 2–3 周 | 已发布（0.4.0，SG-01/02/03/04/13 第一批；续项见 v0.4.x） |
| v0.4.1 | 体验补丁（v0.4.0 体验复测响应） | AI 标题 / 转闪卡预览 / 摘录进回收站 / 任务项文字可点 / 零闪卡空态 / 弹窗关闭折行 / PDF 查找清洗与页内高亮（NF-056 ~ NF-062） | 1 天 | 已发布（0.4.1，7 条真机复测关单；NF-054 待产品决策） |
| v0.4.2 | 体验补丁（书架封面卡顿与缺失反馈） | 大 PDF 按需读字节 + 封面磁盘缓存 + 后台单队列 + 3:4 画布 letterbox + 空白首页向后看 4 页（NF-063 / NF-064） | 1 天 | 已发布（0.4.2，真机复测关单；账号与 E2EE 顺延 v0.4.3） |
| v0.4.3 | 体验补丁（书架封面每次进入重载） | 封面 localStorage 同步镜像 + 批量磁盘读取（1 次 IPC）+ 进入首帧直出封面（NF-065） | 1 天 | 已发布（0.4.3，真机复测关单；账号与 E2EE 顺延 v0.4.4） |
| v0.4.4 | 体验补丁（全流程走查发现） | AI 回答 Markdown/LaTeX 渲染（`##` / 列表 / `\[…\]` / `\(…\)`）/ PDF 页内查找缓存与进度 / 自动同步默认关闭（NF-066 ~ NF-068） | 1 天 | 已发布（0.4.4，真机复测关单；账号与 E2EE 顺延 v0.4.5） |
| v0.4.5 | 学生补缺（截图 / 手写笔记检索） | 截图保存即本地 OCR 写回笔记与摘录、诊断页一键为历史截图补文字（NF-069） | 1 天 | 已发布（0.4.5，真机复测关单；账号与 E2EE 顺延 v0.4.7） |
| v0.4.6 | 学生补缺第二批（SG-05 ~ SG-09） | 错题错因与只看未掌握 / 摘录·笔记转闪卡 / DDL 清单 / 每日复习提醒 / 暗色模式 | 1 天 | Windows 真机验收 18/18 通过（MSI / NSIS 已产出；Android 平板暗色与提醒条待测；账号与 E2EE 顺延 v0.4.8） |
| v0.4.7 | 加固存档（备份补全 + 校验 / 瘦身 + 轮转） | 完整备份纳入 `clips/` 截图与 `noteforge_ink/` 手写、单项校验、未变附件硬链接复用、保留最近 N 份 + 清理旧备份 | 1 天 | 已发布（0.4.7，Windows 真机验收 8/8 通过，MSI / NSIS 已产出；Android 未实测；账号与 E2EE 顺延 v0.4.8） |
| v0.4.8 | 云同步省流量（仅文字同步 + 单本附件按需传输） | WebDAV 同步新增「同步 PDF / 图片附件」开关（关闭 = 仅同步文字）、设置 → 同步单本附件「传云」/「下载」列表、书架「仅云端」徽章与点击下载（适配坚果云免费版 1 GB/月上传额度） | 1 天 | 已发布（0.4.8，Windows 真机验收通过，MSI / NSIS 已产出） |
| v1.0.0 | 开源初版（MIT） | 纯 Rust AI 助教与推理思考折叠、MCP Harness 队列与 Streamable HTTP、横/竖版混排 PDF、Android 原生手写框选截图、跨端同步 `deadlines` 与 `clips/`、MIT 开源合规 | — | 已发布（1.0.0） |
| v1.1 | 拉通已有功能 & 多端统一 | 桌面 ↔ 平板手写层双向互通渲染、WebDAV 补齐 `noteforge_ink/` 同步、笔记模板（SG-10）、复习卷/错题卷打印与导出 PDF（SG-11） | 进行中 | 核心功能已落地，UX 收口见 v1.1.1 |
| v1.1.1 | 体验收口（补丁版） | 双击删除键快捷删除 / 首屏新手引导 / 全局字号三档（标准·偏大·超大）/ 平板入口 + 抽屉层级 + 同步修复（AI 配置跨端同步） | 1 天 | 自动化完成（`npm run qa` pure 45 + smoke 60、`cargo test` 46 + 52 通过）；Android 已重打包推送平板 |
| v1.1.2 | 划词阅读器修复（补丁版） | pdf.js 6.5 运行时 polyfill（Android WebView < Chromium 140 缺 `Uint8Array.toHex/toBase64/fromBase64` 与 `Math.sumPrecise`）；「划词 · 查找」入口强制进入划词模式 + 用法提示条 | 0.5 天 | 自动化完成（`npm run qa` pure 46 + smoke 61、`cargo test` 46 + 52 通过）；Android 已重打包推送平板 |
| v1.1.3 | 划词工具栏与返回键（补丁版） | 划词阅读器工具栏统一 40px 高度与图标居中（平板图标按钮 40×40 方块）；Android 返回键逐层返回（阅读器 → 书架 → 首页 → 浮层 → 后台） | 0.5 天 | 自动化完成（`npm run qa` pure 47 + smoke 62、`cargo test` 46 + 52 通过）；Android 已重打包推送平板 |
| v1.1.4 | 体验收口（补丁版） | Windows OCR 隐藏 PowerShell 黑窗；PDF 空白页修复（离线 CMap/字体/wasm/ICC + 渲染失败占位与重试 + 当前页 ±2 必渲染）；Android 移除划词入口/切换、直接手写并带笔型/颜色/粗细/橡皮擦；顶栏与阅读器右上角按钮统一并修复粗指针下不居中；返回键逐层；摘录/书签面板内置「手写页」Tab；区分截图记笔记与 Harness 任务截图（不写入摘录） | 0.5 天 | 自动化完成（`npm run qa` pure 55/55 + smoke 65/65、`cargo test --offline` 通过）；待真机复核 |
| v1.1.5 | 应用内更新（补丁版） | 设置 → 诊断新增「检查更新」：后端请求 GitHub Releases（User-Agent + 超时）、严格 SemVer 比较与平台资产匹配、系统浏览器打开下载链接、可忽略版本；不新增 TopBar 主 Tab、不影响离线启动 | 0.5 天 | 自动化完成（`npm run qa` pure 50 + smoke 63、`cargo test --offline` 56 单测 + 52 集成通过） |
| v1.1.6 | CI 自动校验与 Release 发版流水线（补丁版） | 保留并加固 `ci.yml`（`frontend-qa` 补 Rust 工具链确保 Cargo 许可证审计不被跳过）；新增 `release.yml`：tag 版本一致性校验 → `npm run qa` / `check:licenses` / `cargo test --locked` → Windows MSI/NSIS + `noteforge-mcp.exe` + `SHA256SUMS.txt` → 可选 Android APK → 自动创建 GitHub Release；补齐一键发版步骤 | 0.5 天 | 自动化完成（`npm run qa` pure 55 + smoke 65 通过、`cargo test --offline` 56 单测 + 52 集成通过）；待推送 tag 验证远端 Release 流水线 |
| v1.2.0 | 平台骨架成型 | 三层极简导航与默认首页、学期课表中枢（作息/导入/绑定）、单词本双轨与互动英文精读、EXE/APK 双端拉通、Release R8 瘦身与双轨发版 | — | 已发布（`v1.2.0` & `android-v1.2.0`） |
| v1.3.0 | 个人学习集中平台（驾驶舱、错题、学习 Web 与外语进阶） | 顶栏/书架 UI 瘦身与首页学习驾驶舱（专注计时/今日时间线）、错题本闭环（双端截图收错题 → FSRS 重刷 → 题干/解析卷分离导出）、双端内置学习 Web 空间、外语精听听写/写作批改/高频生词、URL 剪藏、0 元本地学习周报与考前冲刺、阅读器悬浮层与书内三合一协同侧栏 | — | 已完成全量校验（Rust 63+52 / pure 111 / smoke 132），发版 `v1.3.0` & `android-v1.3.0` |
| v2.0.0 | 知识网络 & AI 费曼考官 | 课程知识地图（四色掌握度热力 / 三视图 / 盲区联动）、AI 费曼考官（流式 + 0 API 费免费网页 AI 双通道 / 漏洞转卡与复盘回流）、PDF 双栏/OCR 精读、独立离线词典 `offline_dict.db`、每日免费英文外刊 RSS、20,000 词批量导入与单词本解耦、10 秒一键开局与 9 个大文件架构重构 | — | 已完成全量校验与双端真机验收（Rust 69+52 / pure 135 / smoke 167），发版 `v2.0.0` & `android-v2.0.0` |
| v2.1.0 | 瘦身 & 无头 MCP 初步落地 | 构建瘦身、0 API 错题卡同步、纯 Rust 无头 `noteforge-mcp` 与可选云端同步 Hub、三端统一 `vX.Y.Z` 发版流水线 | — | 已发布（`v2.1.0`） |
| v2.2.0 | Linux 版正式打磨 | Linux 云端无头 MCP（systemd / Docker / Nginx 反代实测）+ Linux 桌面 GUI（`.deb` / `.AppImage`、`fonts-noto-cjk` 中文字体引导、WSLg/Ubuntu 桌面验证） | — | 已发布 Linux 桌面 GUI 侧能力：毛玻璃改为按 WebKitGTK 运行时版本判定（2.52+ 真糊，新增 `webview_engine_version()` 命令）+ emoji/中文字体栈兜底 + `.deb` 打包 + WSLg 实机全流程验收（自检 7/7、局域网同步、MCP 自检、跨 OS 双向同步）；余下：systemd / Docker / Nginx 反代实测（需 root 环境）、本地 WSL 打包 AppImage 时 tauri 工具下载超时（CI 已正常产出 83 MB AppImage）；Android APK 线按计划 2.3 起主推，本次 v2.2.0 不带 APK（通用 `v*` tag 会尝试 Android 构建并因 `tauri.android.conf.json` 仍为 2.1.1 而失败，属预期） |
| v2.3.0 | 手机版（同源 APK 口袋精简模式） | 补齐 Android 局域网 / 云端 Hub `syncNativeAll` 的「仅文字同步」开关（防止自动拉取全量 PDF 占满手机存储）；`isPhoneLayout`（`< 640px`）自动切至底部单手 Tab 栏（今日 / 复习 / 单词 / 拍题 / 我的），默认隐藏手写工具栏、分屏与复杂力导向图谱；拍题/剪藏直投云端 MCP 队列 | — | 手机端三批已落地（Android 先发 `android-v2.3.0`）：`pure` 147/147、`smoke` 196/196；APK 2.3.0（16.81 MB，arm64，桌面图标已换 NoteForge LOGO）已在 vivo V2527A 真机（1216×2640 / 560dpi ≈ 347px 宽）实装走查通过（底栏 5 Tab、拍题→系统相机→离线 OCR→直投队列 toast + 更多角标 1、设置→同步「仅文字同步」开关、知识地图隐藏图谱）；实装另修 360dp 窄屏三处（今日反馈 / 笔记与知识卡标题行 / 设置分组页签居中）。**2026-12-31 收口**：桌面端版本号同步升 2.3.0，以统一 `v2.3.0` tag 三端同页发布（Windows MSI / NSIS + `noteforge-mcp.exe`、Linux `.deb` / `.AppImage` / 无头 MCP、Android universal APK 16.8 MB）。T3 / T4 / T6 / T9（NF-037）/ T14 未动 |
| v2.4.0 | 体验收口 | 当前正在做的一批体验打磨、同步加固与阅读器重疾收口：英文精读文章与译文 AI 缓存落库并接入跨端同步（schema v12 / sync-v2）、Harness 软删墓碑（schema v13）、同步基线 `base_hlc` 加固与冲突忽略（schema v14–v15）、RSS 与网页剪藏封面、单词本与学科闪卡统计口径分离及词性分行释义、知识地图过滤空教材、自动同步提示静默、本地词书（CET4 / CET6 / 考研）导入；**阅读器三项收口**：① WebView/PC 切「划词↔手写」与缩窗卡顿根治（视口回收 + 笔栏悬浮 + 防抖限流）及高分屏 DPR 清晰度；② Android 平板原生 PDF 局部视口高清切片渲染（放大不糊）；③ Android 原生手写 ↔ 划词无闪屏交接与同页直回原生手写 | — | 已收口（2027-01-01）：pure 169/169、smoke 200/200、cargo 73 单测 + 66 集成；Windows MSI/NSIS + noteforge-mcp + Android arm64 release APK 已产出，PC 已安装 2.4.0 |
| v2.5.0 | 产品减法与上手重构（P0 + P1 + Harness 自动化并入 + 外语泛化 · 最高优先级） | **P0 渐进式披露**：拆分「默认学习模式」与「Developer 模式」（默认全面去技术黑话、报错场景化引导；MCP 端点 / Hub / 状态机 / 租约 / `worker_id` / 日志退入设置开关）；**P0 拍题重构**：拍照/选图后前置极速框选裁剪（一刀切掉状态栏与按钮），默认隐藏分辨率/文件名/OCR 编辑框，离线 OCR 后台静默建索引不阻塞提交；**P1 上手兜底**：桌面端主流 Harness 自动检测 + MCP 一键注入向导（零手改 JSON），同时提供直连通用 API Key 极简退路；**Harness 自动化（原 v2.6.0 并入）**：队列自动触发器（Watcher / Webhook）、任务可观测性与可靠性（租约提醒/重试上限/失败分类/结果直达）、高频 MCP 工具补齐（`get_mistakes`、`list_due_flashcards`、`create_deadline`）与分页、公网 Token 权限分级/审计/限流、提示词模板外置（Developer 模式）；**外语泛化（顺带，零 schema 变更）**：「英语学习」→「外语学习」，新增按设备「学习语种」设置（默认英语行为不变），入口/文案/朗读语种/查词判语种随语种档案走，日语/俄语/德语先降级可用；**叙事反转**：README / 新手引导 / 发版文案改为「先抛结果，再亮底牌」 | — | 代码已全部并入 `main`（Batch 0–9、原生 PDF 划词与首页词书计数修复，版本号已升至 2.5.0），待打 tag 发版与发版前验收 |
| v2.6.0 | 拍题快慢双轨与空间/动效可视化结果协议（P2 + P3） | **P2 快慢双轨**：拍题提交按场景分流——急着看思路走轻量「即时解析」（10–20 秒流式返回思路，一键收错题+闪卡），纯存错题和刷记忆曲线走静默「后台整理队列」；**P3 可视化结果协议（`nf-viz`）**：化学反应 / 物理现象 / 电磁 / 电路 / 多重积分 / 空间几何类题，由 MCP 引导 Harness 在解答笔记里附声明式 `nf-viz` JSON，NoteForge 内置 6 个 SVG/Canvas 模板（`motion` / `circuit` / `field` / `optics` / `solid` / `chem`）+ 6–8 条示例笔记示范；零新增依赖、零 schema 变更、纯文本随笔记同步、打印降级静态首帧（直出动画 SVG 仅 Developer 通道，视频/GIF 附件不做）；原「后台整理自动化与可靠性巩固」已并入 v2.5.0 | — | 规划中（紧接 v2.5.0） |
| v2.7.0 | 网课 AI 伴学（StudyWeb + 后台整理协同，原 v2.5.0 顺延） | 合规替代方案（不做自动挂机/代考/绕验证）：正常看课时一键投递字幕/讲义/截图进后台整理队列 → 自动生成时间轴结构化笔记并关联原网课 URL、配套 FSRS 闪卡与费曼微抽查；看课时间自动记入专注计时与首页时间线 | — | 规划中 |
| v2.8.0 | 智能复习调度与考前冲刺自动化（原 v2.6.0 顺延） | 结合课表空闲时段、DDL 与 FSRS 遗忘曲线动态重排每日复习量；考前 14/7/3 天自动切策略（清积压 → 攻错题/盲区 → 纯题干模拟卷）；云端 Linux 无头服务定时生成每日/每周复盘简报 | — | 规划中 |
| v2.9.0 | 数据安全与课程包分享（原 v2.7.0 顺延） | 可选 E2EE 端到端加密同步（VPS/WebDAV 服务端零明文）；云端 Linux 无头服务定时校验快照与轮转清理；开放课程学习包 `.nfpack` 导入/导出（不含个人复习进度与凭据，方便同学间分享） | — | 规划中 |
| v2.10.0 | 生态补齐与免安装访问（原 v2.8.0 顺延） | Chrome / Edge 轻量剪藏扩展（一键投递网页/字幕/截图到云端同步或后台整理队列）；云端 Linux 无头服务可选托管轻量 Web/PWA 端（Mac / iPad / iPhone / 图书馆电脑免装浏览器直接查笔记、刷闪卡）；macOS 桌面端按社区需求/真机条件暂缓 | — | 规划中 |
| v3.0.0 | 个人知识操作系统（AI 原生学习 OS，大版本） | 纯本地混合 RAG 与可溯源 AI 导师（强制带 `[[doc:id#page]]` 原文引用）；跨学科全局知识网络与错题根因追踪；多模态语音费曼 & 拍照板书转 LaTeX；双向 MCP（兼作 MCP Host 接入学术检索/公式验算等工具）与轻量插件/模板生态；个性化 FSRS 参数本地拟合与考前风险预测；开放标准永久归档格式 | — | 远期规划 |

## v0.1.1 稳定收口（补丁版，只修不增）

- [x] 关闭 known-issues 台账待办：NF-009（并入 NF-019）/ NF-019 / NF-022 / NF-023 / NF-024 / NF-025 / NF-026 / NF-027（NF-005 窄屏单列堆叠保留为 P2 跟踪）
- [x] NF-017：固化 `qa/` 夹具与 `npm run qa` 冒烟断言（`qa/smoke.mjs`，9 项断言通过）
- [x] 单实例锁：双开时第二个进程提示并退出，避免两个进程写同一个 SQLite 库（`.noteforge.instance.lock` 文件咨询锁）
- [x] 凭据存储：桌面端接入系统凭据库（Windows Credential Manager / macOS Keychain），其余平台 AES-256-GCM 加密文件，保留旧 XOR 兼容读取；空 salt 不静默重生
- [x] `import_document_bytes_raw` 实机验证 + 回归测试（`percent_decode` 单测已加；命令在 `src-tauri/src/lib.rs` 注册、`commands/documents.rs` 实现，前端 `src/lib/api.ts` 调用；2026-12-30 核对：Android 递归 Markdown 导入与书架 PDF 导入已在 0.3.6~2.0.0 多轮真机跑通）
- [x] 数据库迁移前自动快照，迁移失败可回退（`VACUUM INTO` → `backups/noteforge-backup-premigrate-*`，集成测试覆盖）
- [x] 前端构建拆包（pdfjs / KaTeX / JSZip / React 独立 chunk + 阅读器懒加载），消除 500 kB chunk 警告（主包 1.29 MB → 159 kB）
- [x] 发版机制：`package.json` / `Cargo.toml` / `tauri.conf.json` 版本号统一（`npm run version:set -- x.y.z`）+ `CHANGELOG.md` + `docs/release-checklist.md`；版本号已升至 0.1.1
- [x] 出口：五项校验全绿 + 真机冒烟（自动化自 0.1.1 起持续全绿；Windows 冷启动、单实例、凭据重启与 Android 冷启动 / 主链路冒烟已在 0.3.6~2.0.0 各版本真机验收中完成）

## v0.2.0 数据主权（次版本，自动化完成 / 待真机冒烟）

- [x] 笔记版本历史：创建与每次编辑前自动快照（连续相同内容去重，每篇最多保留 30 版），列表 + 行级文本 diff，二次确认后一键恢复；恢复前先把当前内容存为新快照，恢复本身也可撤销。
- [ ] 批注 / 闪卡版本历史：本轮未做，留待 v0.2.x 或后续版本按需补充。
- [x] 回收站：软删除的课程、笔记、文档、闪卡统一视图（随课程级联删除的子项归并在课程条目下），支持单项恢复、彻底删除（含外键清理与 FTS 重建）与清空；保留期 7 / 30 / 90 天或永不自动清理（默认 30 天，打开回收站时顺带清理过期项）。
- [x] 导出 Obsidian 兼容 Markdown 目录（前端 JSZip 打包）：`Noteforge/<课程>/<标题>.md`，含 YAML frontmatter、保留 `[[双链]]`，可读取的附件尽力打入 `Noteforge/附件/`（单次上限约 150 MB，失败/超限跳过并在结果中提示）。
- [x] 导出闪卡 Anki CSV：`#separator:Comma` / `#html:true` / `#columns:Front,Back,Tags`，自动 CSV 转义与换行转 `<br>`，可直接经 Anki「导入文件」。
- [~] 单篇 / 整库 PDF 导出：单篇与复习卷 / 错题卷已固化（`NotePrintModal.tsx`：完整笔记 / 纯题干卷 / 答案解析卷，v1.1 SG-11 打印另存 PDF，v1.3 拆三卷分离排版）；**整库导出仍未做**。
- [ ] Anki `.apkg` 二进制导入/导出：未做（需要额外 Rust 依赖或前端解包）；当前请使用 Anki 文本 CSV/TSV 作为通用中转格式，导入 `.apkg` 会给出明确提示。
- [x] 导入：Markdown 多文件 / 整个文件夹批量导入（解析 frontmatter 标题与标签、回退首个 H1 与文件名）；Anki CSV / TSV（自动识别 `#separator`，支持引号、转义引号与多行单元格，`<br>` 还原为换行）；写入前展示预览（新增 / 重复 / 无效计数与明细），同名笔记、同正反面闪卡在预览与写入时双重去重。
- [x] 出口 round-trip：新增集成测试覆盖笔记版本历史（去重快照 + 恢复留痕）、回收站（恢复 / 彻底删除 / 级联清理 / 保留期过期清理）、Obsidian 导出内容、Markdown 导入预览与去重、Anki CSV 导出 → 导入 → 再导入全部跳过、TSV 多行引号字段及 `.apkg` 拒绝提示。
- [x] 真机冒烟：安装包冷启动、旧库自动迁移前快照、Obsidian 实际打开 zip、Anki 实际导入 CSV、大附件导出耗时（0.3.6 真机完成 v2 → v5 迁移并生成 `noteforge-backup-premigrate-v2-to-v5-*` 快照；0.3.7 真机复测导出 Markdown / Obsidian zip / Anki 全通过）

## v0.3.0 同步引擎 2.0（次版本，自动化完成 / 待真实 WebDAV 与真机联调）

- [x] 数据层：schema v4 新增 `sync_changes`（seq 自增、device_id、entity_type、op ∈ upsert/purge、HLC、created_at）、`sync_conflicts`、`sync_peer_cursors`、`sync_attachments`；每设备独立 `device_id`（随机 32 位十六进制）+ 本地递增 `seq` + HLC（毫秒时间戳取 max(墙钟, hlc_floor) + 本地计数器 + device_id，接收远端后抬高 floor，不依赖本机时钟回拨）；按设备游标只应用 `seq > last_seq` 的增量；同步协议单独编版本（`protocol: 2`，高于本机协议直接拒绝并提示升级）；迁移时回填存量数据、写入/更新/硬删触发器自动记变更（导入/恢复备份期间用 `sync_suppress` 抑制），硬删除触发器先清理该实体的旧 pending 再记 purge。
- [x] 墓碑与定期 GC：软删除墓碑随整行 LWW 传播；`compact_sync_changes`（`src-tauri/src/db/sync_v2.rs`）已在 v0.3.2 落地，每实体只保留最新变更（含 purge 墓碑），长期离线设备重连仍能收到 purge 并清掉旧行。
- [x] 合并策略：并发修改检测基于 HLC（本地最新变更 HLC 晚于该 peer 上次同步游标 HLC 且与远端内容不同 → 记冲突），课程 / 笔记 / 闪卡按字段列出冲突字段；冲突写入 `sync_conflicts` 保留本机 / 远端两份完整快照，冲突中心支持「采用本机 / 采用远端 / 双方都保留」（笔记生成「冲突副本 · 原标题」）；后续已在 v0.3.2 补齐字段级自动合并、v0.3.3 补齐正文行级三路合并与行内 diff 高亮。
- [x] 附件：`documents.file_hash` 写入 SHA-256，`sync_attachments` 作为本地内容清单；同步前刷新本地库内文档哈希，按 `/noteforge/blobs/<sha256>` 直传（先 HEAD 去重，内容寻址天然去重），与文字变更流分开；接收端缺失附件按哈希下载并校验 SHA-256，不匹配即删除；旧版 `/noteforge/library/<文件名>` 仍作为兼容回退。
- [x] 附件分块与断点续传：v0.3.4 交付（Nextcloud / ownCloud 分块上传 v2 + PROPFIND 跳过已完成分块 + `.file` 原子提交 + 失败保留分块下次续传，不支持时回退整文件 PUT）；下载侧 `.part` + `curl -C -` 断点续传 + SHA-256 校验。
- [x] 传输：WebDAV 作为第一传输改为 `/noteforge/sync-v2/<device_id>.json` 每设备一条变更流：PROPFIND 列出其他设备流 → 逐台按游标增量导入 → 本机流导出为临时文件 PUT `.tmp.json` 再 MOVE 原子改名（不支持 MOVE 时回退直接 PUT）；同时接收其他设备导入的中继数据（沿用原 HLC、本地已有同 HLC 不重复记，避免设备间回声），第三台设备可只连任一在线设备完成冷启动。
- [x] 传输抽象层：v0.3.4 已抽出 `WebDavStorage` trait + `CurlWebDavStorage`（`src-tauri/src/commands/sync.rs`），内存存储替身可驱动整轮同步。
- [x] 体验：数据工具弹窗新增「同步中心 2.0」面板：本机设备 ID、待同步变更/日志总数、最近同步时间、已同步设备列表（含拉取游标与时间）、冲突中心（双方版本摘要 + 三种处理）、全量校验（SQLite integrity_check + FTS5 integrity-check + 附件 SHA-256 缺失/损坏统计）、一键重建全文索引；WebDAV 同步结果提示冲突数与合并设备数并自动刷新主界面。
- [x] 兼容：远端存在旧版 `sync-bundle.json` 时首次 v2 同步自动一次性导入（含旧 `/library` 附件回退下载），随后 `sync_legacy_imported=1` 不再重复；旧版整包导出/导入命令保留可用；老客户端只读旧文件不会报错但收不到 v2 新变更（安全降级，不破坏本地数据）。
- [x] 备份恢复与同步协调：恢复备份时保留本机 `sync_device_id` / HLC 状态；恢复后为所有现存实体记新变更、为消失的实体记 purge，使其他设备收敛到恢复后的状态。
- [x] 出口（自动化）：新增 5 个集成测试覆盖变更日志/HLC 与抑制、双端并发改同一笔记（冲突记录 + 冲突副本 + 采用远端）、软删墓碑传播、硬删 purge 传播、第三设备经中继冷启动且不回声、SHA-256 附件校验与损坏检测、状态视图、10,000 条笔记同步与游标幂等重放（全量 27 个集成测试通过）；**未做**：真实 WebDAV 服务器端到端联调、真实断网重连、v4 迁移真实旧库（自动化覆盖 v1→最新与内存迁移）。

## v0.3.1 同步加固与 PC 阅读器止血（补丁版，已发布）

- [x] 弱网超时：附件上传 / 下载按文件大小动态放宽 `curl --max-time`（60 秒基础 + 约每 128 KiB 1 秒，上限 900 秒）；控制请求保持 60 秒。
- [x] 单 peer 失败隔离：从设备流拉取、解析到合并的失败都降级为本轮告警，不阻断其他设备同步与本机变更流上传；旧版同步包损坏不再阻塞 v2。
- [x] 附件续传边界（下载侧）：附件下载写入 `.part`，`curl -C -` 断点续传，SHA-256 校验通过后原子替换；网络失败保留断点，校验失败丢弃损坏文件；上传失败（5xx / 网络错误）立即重试一次并入告警清单。
- [x] 字段级合并：v0.3.1 已做字段级并排差异对照（只显示不同字段；本机 / 远端两列）；v0.3.2 已补齐基于 `sync_peer_bases` 基线快照的字段级三路自动合并（只有一方改动的字段自动采用，双方改成不同值才进冲突中心）。
- [x] 墓碑 GC 时机：已随 v0.3.2 `compact_sync_changes` 落地（每实体保留最新变更含 purge 墓碑，`AUTOINCREMENT` 不复用旧 seq；软删除物理清理沿用回收站保留期）。
- [x] 同步错误信息白话化：网络 / 认证 / 权限 / 空间不足 / 协议版本 / HTTP 状态统一为中文可操作提示。
- [x] 索引损坏一键重建引导：全量校验报告直接提示重建；全文索引异常时高亮「一键重建全文索引」按钮并在重建后刷新状态；附件缺失 / 损坏给出补齐与重新同步建议。
- [~] 扩充多端一致性回归：弱网超时计算、错误白话化、peer 标签 / `.part` 路径、`curl -C -` 断点续传本地 HTTP 回归均已补；真实 WebDAV 服务与真实断网重连仍未演练（T1 / T2）。
- [x] 本轮同时包含 PC 阅读器止血：划词默认模式 / 选区快照、截图记笔记、PDF 缩略图、扫描版 PDF 离线 OCR 透明文字层、侧边笔记编辑 / 预览切换与图片直显。

## v0.3.2 字段级自动合并与同步日志 GC（补丁版，已发布）

- [x] schema v5 新增 `sync_peer_bases`（peer / entity 维度基线快照）；导入成功后写入合并后的本机快照，硬删除时清理。
- [x] 字段级自动合并（三路）：只有一方改动的字段自动采用；双方改成相同值直接收敛；双方改成不同值才进冲突中心。覆盖课程（名称 / 学期 / 颜色 / 状态 / 考试日期）、笔记（标题 / 正文 / 类型 / 标签）、闪卡（正面 / 背面 / 标签）。
- [x] 冲突收窄与快照保真：`sync_conflicts.fields` 只记录真正冲突字段；本机 / 远端冲突快照都包含自动合并后的非冲突字段，冲突中心的并排差异表仍然只列冲突字段；`采用本机 / 采用远端 / 双方保留` 不再丢掉对方的干净字段改动。
- [x] 合并结果回写设备流：合并后与导入结果不同的行会写入一条新的本地 `sync_changes` 并回传，其他设备不会停留在旧字段；`auto_merged_fields` 返回并在 WebDAV 同步完成提示里展示。
- [x] 墓碑与变更日志 GC：新增 `compact_sync_changes`，设备流上传成功后只保留每个实体的最新变更（含 purge 墓碑），`AUTOINCREMENT` 不复用旧 `seq`；长期离线设备重连仍能收到 purge 并清掉旧行；软删除物理清理沿用回收站保留期策略。
- [x] 正文三路合并：v0.3.3 已交付同一 `contentMd` 字段内的行级 LCS 三路自动合并 + 冲突中心逐行 diff 高亮（超限回退整字段冲突 / 整段并排）。
- [x] 附件上传分块 / 断点续传：原计划转 v0.3.3，实际随 v0.3.4 一并交付（分块探测 + 整文件回退 + 跨轮续传）。
- [~] 真实 WebDAV 服务端到端与真实断网重连仍未演练（T1 / T2）；旧库 v4 → v5 升级回归与同步传输抽象层已分别随 v0.3.3 / v0.3.4 完成。
- [x] 回归测试：新增 `sync_v2_field_level_auto_merge_and_narrow_conflict`、`sync_v2_change_log_compaction_keeps_latest_and_tombstones`；迁移/备份测试更新到 schema v5。

## v0.3.3 正文行级三路合并与行内 diff（补丁版，已发布）

- [x] 正文行级三路合并（笔记 `contentMd`）：基于 peer 基线做行级 LCS 对齐，双方改不同行自动合并、仅重叠改动片段进冲突；单次 LCS 上限 600 万单元格，超限回退整字段冲突；冲突快照与回传结果包含已自动合并的干净行。
- [x] 冲突中心正文行内 diff 高亮：冲突字段中的 `contentMd` 按行左右对照，本机改动行 / 远端改动行分别高亮，相同行普通显示；前端 60 万单元格上限超限回退整段并排。
- [x] 回归测试：`sync_v2_note_line_level_three_way_merge_and_partial_conflict`；旧库 v4 → v5 自动化升级回归 `sync_v2_v4_database_upgrades_to_v5_with_snapshot_and_data`（验证升级前自动快照、v5 表创建与存量数据保持）。
- [x] 附件上传分块 / 断点续传（含 WebDAV 服务端分块能力探测与回退）：v0.3.4 已交付。
- [~] 真实 WebDAV 服务（坚果云 / Nextcloud）端到端、真实断网重连仍未演练（T1 / T2）；安装包实机升级已随 v0.3.4 之后的 release 安装包覆盖。
- [x] 同步传输抽象层（WebDAV 抽为 storage trait，为对象存储 / 自建服务留口）：v0.3.4 已抽出 `WebDavStorage` trait。

## v0.3.4 同步传输收尾（补丁版，已发布）

- [x] 附件上传分块 / 断点续传：> 4 MiB 附件在 Nextcloud / ownCloud（`status.php` 探测）走分块上传 v2，PROPFIND 跳过已完成分块，MOVE `.file` + `OC-Total-Length` 原子提交；失败保留分块下次续传；不支持时自动回退整文件 PUT + 重试；坚果云等普通 WebDAV 继续整文件 PUT。
- [x] 同步传输抽象层：`WebDavStorage` trait + `CurlWebDavStorage` 实现，`webdav_sync_with_storage` 与全部 WebDAV 调用解耦，内存替身可驱动整轮同步。
- [x] 断网恢复回归：内存存储替身模拟 PUT 全部断网（两轮重试失败后返回错误），恢复后重试成功上传设备流；MOVE 不支持时回退直传 PUT 成功。
- [x] 修复 `origin_of` 绝对 URL 拼接多斜杠缺陷（`https:///host`）。
- [~] 真实外部 WebDAV：已用真实远端 WebDAV（自建服务）跑通整轮同步（v2.0.0 双端真机：上传 / 校验 21 个 PDF、counts 9/1/0/21/27）；**坚果云 / Nextcloud 账号端到端、真实拔网 / 切网重连、旧库 v4 → v5 包内手动升级仍未在外部账号环境实测**（统一收敛到文末「遗留待办总表」T1 / T2）。

## v0.3.5 真实 HTTP 联调回归（补丁版，已发布）

- [x] 修复 `extract_hrefs` 不兼容 Nextcloud / SabreDAV 带命名空间 `<d:href>` 的缺陷（此前远端设备流列表为空、分块续传识别不到已完成分块）。
- [x] 测试内本地 HTTP WebDAV 服务端（MKCOL / PROPFIND / GET Range / HEAD / PUT / MOVE / DELETE / status.php / 分块 `.file` 组装）+ 真实 `curl` 驱动 `CurlWebDavStorage` 跑通整轮同步。
- [x] 真实 curl 分块失败续传回归：4 MiB+ 附件分块 1 与整文件回退均失败 → 首轮告警且保留分块 → 次轮跳过已完成分块、补传缺失分块、MOVE `.file` 原子提交、远端 blob 与源文件逐字节一致。
- [~] 真实外部 WebDAV 账号端到端、真实断网 / 切网重连、旧库手动升级：仍开放（安装包真机冷启动已由 0.3.6 / 2.0.0 覆盖），统一见文末 T1 / T2。

## v0.3.6 真机联调与稳定性收口（补丁版，已发布）

- [x] Android 真机（PA2473，Android 16，arm64-v8a）安装 v0.3.6 debug APK，冷启动正常，无崩溃。
- [x] 旧库实机升级：v2 数据库首次启动自动迁移到 v5，生成 `noteforge-backup-premigrate-v2-to-v5-*` 快照；迁移后 schema v5、5 条迁移记录、完整性 ok，存量课程 / 笔记 / 文档 / 手写文件保留，56 条 `sync_changes` 回填。
- [x] 主链路真机走查：笔记列表、文档架缩略图、451 页 PDF 阅读（第 13 页 / 194% 缩放）、手写工具栏、闪卡、AI 助教空态、备份与迁移弹窗 / 同步中心状态。
- [x] 修复 Android 版本号长期停在 0.1.0：`scripts/sync-version.mjs` 同时写 `gen/android/app/tauri.properties`（versionName 0.3.6 / versionCode 3006）。
- [~] 真实外部 WebDAV（坚果云 / Nextcloud）端到端与桌面安装包升级回归：仍开放（T1 / T2）；桌面安装包升级已随 0.3.10 / 0.4.x / 2.0.0 打包与冷启动覆盖。
- [x] Android 真机上完成非 WebDAV 功能复测（转 v0.3.7）。

## v0.3.7 Android 真机回归与缺陷修复（补丁版，已发布）

- [x] 真机复测：笔记新建/编辑/版本历史恢复/删除、闪卡新建/复习评分/删除、AI 空态与移动端配置提示、分屏、备份迁移弹窗、复制诊断信息、完整备份生成、全量校验、一键重建全文索引、导出 Markdown、导出 Obsidian zip、无闪卡导出 Anki 提示、存储与读写自检 7 项、原生手写本绘制/撤销重做/翻页/重开恢复。
- [x] 修复回收站彻底删除 / 清空 / 过期清理时残留库内附件与 Android 原生手写 JSON 文件的问题；严格只清理 `<data_dir>/library` 与 `noteforge_ink/<docId>_*.json`，并加集成测试。
- [x] 修复 Android 原生手写本纯手指书写无提示：首次进入且单指模式为「拖拽画布」时弹一次性提示，设置项标题直白化。
- [x] 修复移动端 AI 助教空态 / 引导仍提示「一键填入本地 Ollama」的文案不一致。
- [~] 真实外部 WebDAV、真实断网 / 切网重连：仍开放（T1 / T2）；真实 AI 模型请求已通过（本地 Ollama，2.0.0 r2 #16）；**恢复完整备份实机演练与旧包数据迁移引导仍未做**（T3）。

## v0.3.8 局域网直连同步与实机恢复演练（补丁版，已发布）

- [x] PC 桌面端内置局域网 HTTP 同步服务（`0.0.0.0:8765`，可由 `NOTEFORGE_LAN_PORT` 覆盖）：`/health`、`/noteforge/sync-bundle.json`（GET 实时导出 / PUT 双向合并并回写 LWW）、`/noteforge/library/<文件名>` 与 `/noteforge/ink/*`（HEAD/GET/PUT，64KB 流式、临时文件原子落盘、路径穿越校验）；仅在数据库确有行变更时触发 `nf-lan-imported` 事件，避免空转刷新。
- [x] Android 原生同步桥修正：`syncNativeAll` 先拉取 PC 实时同步包，再同时按本地与远端文档名同步 `library/` 附件（缺什么传/拉什么，PC 同名不同大小以 PC 为准，`.part` 校验完整性后原子替换），随后同步手写 JSON，最后上传本地同步包；所有请求补 Basic Auth 与 HTTP 状态码校验，连接类错误给出中文引导。
- [x] 前端共享同步模块 `webdavSync.ts`：统一 Android 原生桥与桌面端 WebDAV 的同步入口，模块级单飞互斥；应用前台每 15 秒自动双向同步（可在「备份与迁移」关闭），保存的同步地址为空时静默待命，成功后刷新课程/笔记/闪卡/文档并显示状态与时间；桌面端监听平板推送事件刷新界面并提示合并条数。
- [x] 「备份与迁移」面板新增「局域网直连同步（同一 Wi-Fi，双向自动）」卡片：桌面显示本机可填给平板的同步地址或端口占用错误；平板显示操作指引；提供自动同步开关与最近同步状态。
- [x] Rust 集成测试 `lan_sync_hub_serves_and_merges_bundles_and_library_files`：覆盖 `/health`、实时同步包导出、附件 HEAD/GET/PUT、平板同步包合并、文档路径重映射到 PC `library/`、重复推送不重复触发事件与路径穿越拒绝；另加 `sync_export_handles_null_excerpt_content_text` 覆盖历史图片摘录 `content_text` 为 NULL 的导出。全套 Rust 测试（34 项）、前端构建、QA 冒烟（13/13）通过。
- [x] 同步包合并报告新增 `changed_rows` 字段（统计本次实际写入行数，排除 FTS 重建与内部抑制开关），用于判断是否需要触发界面刷新与提示；导入结束时仅在 `sync_suppress` 非 `0` 时重置，避免无谓写库。
- [x] 实机联调验收：Windows 新包启动后确认 8765 监听与防火墙放行；平板连接同一 Wi-Fi 安装新 APK 后完成首轮自动同步（7 门课程 / 1 篇笔记 / 21 份 PDF 约 2.7GB / 7 份手写 JSON 双向对齐），状态显示「已是最新」。
- [~] 实机补测：断开电脑端后的错误提示、恢复后的自动续同步、平板新建数据反向写入电脑 —— 2.0.0 只验到「已是最新」，**断连 / 恢复 / 反写仍未演练**（T2）。
- [~] 真实外部 WebDAV（坚果云 / Nextcloud）端到端（分块上传、下载续传、多设备合并）：仍开放（T1）。
- [~] 真实物理断网 / 切网重连演练：仍开放（T2）。
- [x] Windows 桌面安装包冷启动、重复启动单实例与凭据重启检查（2026-12-23 实机冒烟通过：release 0.3.9 冷启动、设置四组、诊断自检 7/7、完整备份 → 改库 → 恢复无数据丢失、单实例弹窗、WebDAV 密码进 Windows 凭据管理器且重启可读回；见 `docs/smoke-windows-0.3.9-20261223.md`；4 条 P3 观察项已登记 NF-041~NF-044）。
- [~] Android 端补测：AI 真实请求已通过（平板本地 Ollama，2.0.0 r2 #16）；**恢复完整备份实机、旧包 `com.noteforge.app` → `com.noteforge.zhishu` 迁移引导仍未做**（T3）。
- [x] 修复并验证 Android 硬件返回键在 WebView 弹窗中直接退出应用：v1.1.3 新增 `src/lib/backStack.ts`（`pushBackHandler` / `runBackHandlers`）逐层返回（阅读器 / 浮层 / 弹窗 → 书架 → 首页 → 后台）；`useAndroidNativeBridge.ts` 的 `__noteforgeHandleBack` 统一调度，v2.0.0 平板实测返回键逐层通过（学习 Web → 主界面）。

## v0.3.9 评审响应与体验治理（补丁版，待发布验收）

- [x] 局域网同步安全（P0-1）：默认关闭 + 开启前风险确认 + 一次性 6 位配对码（`X-NoteForge-Pairing` / Basic 密码）+ 按 IP 连错 5 次锁 60 秒（429 + `Retry-After`）+ 停止服务释放端口；Rust 单测 / 集成测试、qa 3b-1~3b-4、Android 真机配对与 429 复测通过。
- [x] 设置中心重构（P0-2）：顶栏入口与弹窗标题统一为「设置」，拆为 同步 / 备份与导出 / 数据与回收站 / 诊断 四组（`SettingsModal.tsx`，桌面左侧导航、平板顶部横向 tab）；qa 3a-1/3a-2、5b。
- [x] 首页「今日」反馈条（P1-2）：到期 / 已复习 / 连续天数 / 最弱课程 + 一键沉浸复习；新增只读命令 `list_review_days`；qa 1b-1~1b-3 与 Rust 集成测试。
- [x] 字号 token 化（P1-3）：`--text-meta / label / body / lead / card-title`，236 处任意字号替换、源码 `text-[Npx]` 归零；PC 与平板界面文字 ≥12px；qa 4/4b。
- [x] 笔记整卡可点 + AI 助教未配置态（P2-1 / P1-1）：整卡点击进入编辑且交互子元素不误触；AI 未配置时输入禁用、两个配置 CTA、3 条示例问答、快捷标签去 `==`；qa 5a/5b/5c。
- [x] 台账治理与 CI（PM-1 / PM-2）：`known-issues.md` 加 Owner / 目标版本 / 关闭时间三列并补齐 40 条；新增 `.github/workflows/ci.yml`；`qa/smoke.mjs` 扩至 28 条（补触控尺寸 / 弹窗 Esc / 无横向溢出）。
- [x] 版本号与发布记录：`package.json` / `Cargo.toml` / `tauri.conf.json` / `package-lock.json` / Android `tauri.properties` 统一为 `0.3.9`（versionCode 3009）；`CHANGELOG.md` 顶部写入 v0.3.9 条目。
- [~] 发布验收：自动化复跑与桌面安装包产出已由 0.3.10 / 0.3.11 完成，Android 冷启动 / 单实例 / 凭据重启 / 备份恢复 / 平板新 UI 已被 0.4.x ~ 2.0.0 真机走查覆盖；仅缺 0.3.9 单版本的专属存档（记录项 T13）。
- [x] Android 新包补测：整包同步后平板同步中心待同步变更归零 / 最近同步时间（`mark_sync_feed_uploaded`）—— 2.0.0 r2 双端实测计数稳定 9/1/0/21/27 且显示「已是最新」；旧包 `list_review_days` 回退分支随 0.4.0 起双端版本号统一（versionCode 3010 起）已无旧包在线。
- [~] 真实 Ollama / 兼容网关联调：桌面与平板均已实测「本地 Ollama · deepseek-flash」保存 → 测试连通性 → 提问（`docs/verify-v2.0.0-r2-20261230/report.md` #16）；`qa/smoke.mjs` 未自动化的 PDF 页锚点 35 项手工回归未再单独存档（记录项 T13）。
- [~] 评审遗留：NF-036 已在 v0.3.11 关单、NF-040 已由 v0.4.0 SG-13（`UsageCounters.tsx` 本地使用计数）落地；**NF-033 闪卡薄弱标签 Top3 仍未做、NF-037 的局域网二维码与「连不上？自检」未做**（只做了默认关闭、风险提示、复制地址与配对码、停止服务）。

## v0.3.10 Windows 实机冒烟 P3 修复（补丁版，2026-12-23）

- [x] 单实例检查前置（NF-042 / NF-044）：锁检查从 `setup` 钩子提前到 `run()`，先于 Tauri 创建任何窗口；第二实例不再闪空白窗口，第一实例带 WebView2 远程调试参数时也不再 panic（实机复测全程只出现 `#32770` 提示框，退出码 0，第一实例存活）。
- [x] 备份列表大小按 MB / GB（NF-041）：`formatBytes()` 补 GB 档，备份列表改用 `formatBytes`，2.79 GB 完整备份显示「2.79 GB」，旧 `.db` 仍 612 KB。
- [x] WebDAV 不可达快速失败（NF-043）：首个 `MKCOL` 兼作连通性探测，约 2 秒返回带服务器地址的可读错误；`humanize_curl_error` 补「连接失败」分支；自动同步失败后 60 秒退避，状态条稳定显示错误 +「1 分钟后重试」。
- [x] 校验：`npx tsc --noEmit`、`npm run build`、`npm run qa`（28/28）、`cargo test --locked`（单测 20 + 集成 36）、`npm run check:licenses`；`npm run tauri build` 产出 `NoteForge_0.3.10_x64_en-US.msi` / `NoteForge_0.3.10_x64-setup.exe` 并复测单实例。
- [x] 发布验收（Android 侧）：平板新 UI 与整包同步游标回写已在 0.4.x ~ 2.0.0 真机走查中通过（2.0.0 r2：双端同步计数稳定、显示「已是最新」）；仅 3010 单一版本包未单独留存证据。

## v0.3.11 体验补丁与学生视角评审（补丁版，2026-12-23）

- [x] 闪卡列表徽标降噪（第 5 轮评审 P2-2 遗留）：卡片头部只留「课程 chip + 到期色标」，类型 / 状态并入一行灰色元信息；到期 chip 改为语义化文案（待首次复习 / 今天到期 / 已逾期 N 天 / N 天后到期），hover 显示到期时间。
- [x] 课程删除按钮桌面端改为悬停或键盘聚焦才显示（触屏与平板仍常显），不再每张课程卡常驻一个红色删除图标。
- [x] 校验：`npx tsc -p tsconfig.json --noEmit`、`npm run build`、`npm run qa`（28/28）；`npm run tauri build` 产出 `NoteForge_0.3.11_x64_en-US.msi` / `NoteForge_0.3.11_x64-setup.exe`，实机核对卡片头部新徽标（`shots/r6-06-flashcard-header.png`）与课程卡删除图标不再常显。
- [x] 学生视角功能差距评审落档：`docs/student-gaps-2026-12-23.md`（SG-01 ~ SG-14，含现状证据、最小方案、工作量与建议落版）。

## v0.4.0 学习闭环补缺（学生视角，次版本）

> 详细论证与证据见 `docs/student-gaps-2026-12-23.md`。延续第 5 轮评审 PM-3：v0.4 起把 60% 配额给学习闭环。

- [x] SG-01 每日目标与复习计划（2026-12-23 第一批）：`computeStudyStats` 增 `dailyGoal/todayPlan/todayRemaining/todayProgress/daysToClear/nextExam/onTrack`；今日条第二行显示「今日计划 N 张 · 已完成 M 张 + 进度条 + 积压按每天 G 张约 D 天清完」，右侧最近考试倒排 chip（考前清不完转朱红）与「每天 30 张 · 改」内联改目标（`localStorage: noteforge:daily-goal`，5–200，默认 30）。
- [x] SG-02 学习统计视图（2026-12-23 第一批，最小版）：新命令 `review_day_stats(limit_days)` 按天聚合 `card_review_logs`（复习量 + 良好数），今日条第三行「近 4 周」28 格热力图 + 「28 天复习 N 张 · 良好率 X%」。折线/平均难度面板待补。
- [x] SG-03 页内查找 + 书签（2026-12-23 第一批）：`DocumentReader` 顶栏加「查找」「书签」；查找对 PDF 用 pdf.js `getTextContent` 逐页扫描（上限 600 页 / 200 处，文本与 Markdown 文档直接搜 `textPages`），结果列表「第 N 页 + 摘要」点击跳页，上一处/下一处循环；书签存 `localStorage: noteforge:bookmarks:<docId>`（页码列表，可加/删/跳页），面板显示当前页是否已加书签。原条目（PDF 页内搜索 + 目录面板 + 书签）：复用已有文本层逐页检索并跳页；书签落 `app_settings` 或新表；目录面板 EPUB 复用、PDF 先给书签 + 页码跳转。
- [x] SG-04 全库检索（2026-12-23 第一批）：新命令 `search_workspace(query, course_id, limit)` 并联 LIKE 覆盖闪卡 / 摘录 / 文档标题 / 批注，按 `updated_at` 倒序并支持课程过滤；`NotePanel` 在笔记命中下方渲染「其他命中」分组（类型 chip + 课程 + 页码 + 摘要），点击 `handleOpenExtraHit` 清空搜索、切工作区并选中课程。
- [x] SG-13 本地使用计数（2026-12-23 第一批）：`localStorage` 记复习 / 检索 / 新建笔记 / 新建闪卡 / 导入文档 / 新建摘录 / 导出备份的次数，设置 → 诊断里「本地使用计数」卡片展示，可两步确认清空；不上传、不参与同步。
- [x] SG-13 本地功能使用计数（第 5 轮 PM-4）：纯本地、可清空，诊断页可见，为后续取舍提供依据。（已在 v0.4.0 第一批落地）
- [x] 出口：打开软件能看到「今天做多少、离考试几天、这周学了多少」，并能从 PDF 里直接搜到那句话 —— `TodayBar.tsx` + `computeStudyStats`（今日计划 / 进度 / 考前倒排 / 28 天热力图）与 PDF 页内查找高亮（`src/lib/pdfText.ts` + DocumentReader）均已落地并真机复测。

## v0.4.1 体验补丁（补丁版，2026-12-24，响应 `docs/ux-review-2026-12-24/REVIEW.md`）

> 真机复测证据见 `docs/verify-0.4.1-2026-12-24/VERIFY.md`；台账见 `docs/known-issues.md`。NF-054（PM 场景术语绑定）仍待产品决策，未改动。

- [x] NF-056 AI「存为笔记」标题：`aiAnswerNoteTitle()` 取首个 Markdown 标题整行或首句纯文本，去掉 `##` / 列表 / 加粗 / `$`，超长句在逗号处或外显省略号截断。
- [x] NF-058 AI「转为闪卡」先编辑：弹窗（`role="dialog"`）可改正反面；默认正面 = 提问，背面 = `distillAiFlashcardAnswer()` 提炼的要点小节或首段正文，可一键「恢复完整回答（N 字）」。
- [x] NF-057 摘录进回收站：`recycle.rs` 列表 / 恢复 / 彻底删除 / 过期清理 / 清空接入 `excerpt`（标题取正文首行或「（图片摘录）」，副标题「课程 · 第 N 页」）；前端徽标与文案同步，删除 toast 提示可恢复。
- [x] NF-059 任务项文字可勾选：非背诵模式下 checklist 行整体为 `<label data-testid="note-checklist-row">`，点文字 / 方框都切换且不进入编辑；不再要求先「展开全文」。
- [x] NF-060 零闪卡空态与直达新建：0 张显示「还没有闪卡」并直接展开新建表单；「有卡但不到期」保留「当前范围没有到期卡片」+「查看全部闪卡」。
- [x] NF-061 摘录弹窗「关闭」加 `shrink-0 whitespace-nowrap`，长标题 `truncate` 不再把按钮挤成两行。
- [x] NF-062 PDF 查找：`src/lib/pdfText.ts` 清洗私有区字形 / 控制字符 / U+A3AC→「，」并折叠空白；CSS Custom Highlight API 在 pdf.js 文本层做跨 span 页内高亮（当前命中深琥珀）并平滑滚动到位（远距离跳页即时落页、2.2 秒内多次复核居中，用户操作即交还控制），重渲后自动重画，收起即清除。
- [x] 校验：`npx tsc --noEmit`、`npm run qa`（`qa/pure.mjs` 10/10 + `qa/smoke.mjs` 32/32）、`cargo test --locked`（22 单测 + 38 集成）、`npm run check:licenses`；`npm run tauri build` 产出 `NoteForge_0.4.1_x64_en-US.msi` / `NoteForge_0.4.1_x64-setup.exe`；真机 release 0.4.1 逐条复测 NF-056 ~ NF-062 通过并回滚基线数据。

## v0.4.2 体验补丁（补丁版，2026-12-24，响应用户反馈「软件卡卡的，而且封面有的没有加载出来」）

> 真机复测证据见 `docs/verify-0.4.2-2026-12-24/VERIFY.md`；台账见 `docs/known-issues.md`（NF-063 / NF-064）。

- [x] NF-063 书架封面加载卡顿：Rust 新增 `read_file_range` 与命令 `document_file_size` / `read_document_range` / `read_document_cover` / `write_document_cover`（`<app_data_dir>/covers/<docId>-v3-<updatedAt>.jpg`，删除文档时清理）；前端 `pdfThumb.ts` 改 pdf.js `PDFDataRangeTransport` 按需拉 256 KB 区间，内存 LRU 64 条 + 模块级后台单队列；`App` 启动预热。冷缓存 21 张 26 s→10.2 s 全部出图，长任务 13 个 3491 ms→5 个 756 ms；热缓存 124 ms 21/21、0 长任务。
- [x] NF-064 部分封面不显示 / 空白：去掉每轮 12 张上限与 `thumbTriedRef`（中断不再丢封面）；封面固定 240×320（3:4）画布、页面按比例置入，横向 / 小尺寸页不再被 `object-cover` 裁白；首页墨迹 < 3% 时向后最多看 4 页取墨迹最多的一页。
- [x] 校验：`npx tsc --noEmit`、`npm run qa`（pure 10/10 + smoke 32/32）、`cargo test --locked`（24 单测 + 38 集成 + 1 ignored）；`npm run tauri build` 产出 `NoteForge_0.4.2_x64_en-US.msi` / `NoteForge_0.4.2_x64-setup.exe`；真机 release 0.4.2 冷 / 热缓存复测通过并回滚基线数据、清理 `covers` 缓存。

## v0.4.3 体验补丁（补丁版，2026-12-24，响应用户反馈「每次进去都要重新加载缩略图封面」）

> 真机复测证据见 `docs/verify-0.4.3-2026-12-24/VERIFY.md`；台账见 `docs/known-issues.md`（NF-065）。

- [x] NF-065 进入书架不再重读封面：`pdfThumb.ts` 增加 localStorage 同步镜像 `noteforge:covers:v3`（按 `docId:updatedAt` 校验，上限 80 条 / 1.5M 字符），`getCachedDocThumbnail` / 新增 `collectCachedDocThumbnails` 同步取图；`DocumentPanel` 挂载 `useState` 初始值与渲染时都直接读镜像（首帧即有封面，无骨架闪烁）；Rust 新增批量命令 `read_document_covers(document_ids, updated_ats)`（一次 IPC 读回整架封面并回填镜像），`App` 启动预热改走该批读。热缓存进入书架 ≤ 16 ms 21/21、0 长任务、rAF ≤ 14 ms；清空 localStorage 镜像仅靠磁盘缓存仍 ≤ 16 ms 21/21。
- [x] 校验：`npx tsc --noEmit`、`npm run qa`（pure 10/10 + smoke 32/32）、`cargo test --locked`（24 单测 + 38 集成 + 1 ignored）；`npm run tauri build` 产出 `NoteForge_0.4.3_x64_en-US.msi` / `NoteForge_0.4.3_x64-setup.exe`；真机 release 0.4.3 复测（热缓存启动 / 重载 / 清镜像 / 冷缓存）通过；测试前后数据库逐表比对 0 差异（无测试写入），`covers` 缓存与封面镜像保留。

## v0.4.4 体验补丁（补丁版，2026-12-24，响应真实用户全流程走查）

> 走查报告见 `docs/ux-review-2026-12-24-r2/REVIEW.md`（v0.4.3 release 按学生 / 项目经理视角走完整主流程）；真机复测证据见 `docs/verify-0.4.4-2026-12-24/VERIFY.md`；台账见 `docs/known-issues.md`（NF-066 ~ NF-068）。

- [x] NF-066 AI 助教回答渲染 Markdown 与 LaTeX：`AiPanel` 的助手消息与流式输出改用与笔记一致的 `MarkdownBody`（`##` 标题、`-` / `1.` 列表、表格、分隔线、代码块、`**加粗**`），`NotePanel` 的 `MarkdownBody` 新增可选 `className` 供非卡片场景复用字号；`MathRichText.tsx` 的 `RichText` 新增 `\[…\]`（块级居中）与 `\(…\)`（行内）两种 LaTeX 定界符（LLM 常用写法），KaTeX 渲染。真机：同题重问，回答里 8 个标题 / 4 条列表 / 20 处 KaTeX（12 处块级，含 pmatrix 矩阵与行变换箭头）正常渲染，正文不再出现 `## ` 与 `\[` 源码。
- [x] NF-067 PDF 页内查找不再每次全量重扫：`DocumentReader` 为每个文档维护页面文本缓存 `pdfFindTextRef`（按 `document.id` 隔离、文档重载时清空），`runFind` 只提取缺失页且按 12 页一批并行提取，重复 / 换词查询直接复用缓存；新增 `findRunRef` 让后发查询作废旧扫描；首次扫描显示「已扫描 N/总页数 页」进度（`data-testid="reader-find-progress"`）。真机 185 页《线性代数》：0.4.3 每次查找 1.5–5.2 s → 0.4.4 首次冷扫描 4.42 s（进度 0→180/185 可见），之后换词 13–20 ms（二次型 111 处 / 行列式 200 处 / 矩阵的秩 39 处）；点第 5 处命中跳到第 6 页并页内高亮。
- [x] NF-068 「自动同步（每 15 秒）」默认值改为关闭：`webdavSync.getAutoSyncEnabled()` 旧实现 `!== "0"` 让默认值为开启（与设置文案「两者默认都不开启…默认关闭」相反），只要曾保存过 WebDAV 地址（如 2026-12-23 局域网联调遗留的 `http://192.168.2.103:8765`），启动后就会每 15 秒（失败后退避 60 秒）访问并在设置页常驻红色「无法连接 WebDAV 服务器…（1 分钟后重试）」；现改为只有显式勾选（写入 `"1"`）才开启，`SyncSettingsPanel` 默认 prop 同步改为 `false`。真机：旧本地库未写开关时设置页「自动同步」未勾选、无报错行、启动后不再后台重试。
- [x] 校验：`npx tsc --noEmit`、`npm run qa`（pure 10/10 + smoke 32/32）、`cargo test --locked`（24 单测 + 38 集成 + 1 ignored）、`npm run tauri build` 产出 `NoteForge_0.4.4_x64_en-US.msi` / `NoteForge_0.4.4_x64-setup.exe`；真机 release 0.4.4 复测通过；走查与复测结束后数据库逐表比对 0 差异（从走查前快照还原），localStorage 还原（`reader-page:b7acd83d…=84`、`usage-counters={"search":4}`、删除体验书签 key），`covers` 缓存与封面镜像保留。

## v0.4.5 学生补缺（补丁版，2026-12-24，响应用户追问「手写笔记呢？截图的笔记，怎么检索？」）

> 真机复测证据见 `docs/verify-0.4.5-2026-12-24/VERIFY.md`；台账见 `docs/known-issues.md`（NF-069）。

- [x] NF-069 截图笔记可被全库检索：新增 `ocr_clip_text(image_path)`（本机离线 OCR + `normalize_ocr_text` 归一化，去掉中日韩字符之间的空格、保留 `秩 rank(A)` 类混排）、`set_excerpt_text(excerpt_id, text)`、`backfill_clip_ocr()`（无文字图片摘录补 `content_text`；含 `noteforge-clip://` 的笔记逐个 OCR 追加 `> 图内文字（OCR）：…`，单块 ≤ 1200 字）；`DocumentReader` 截图保存后立即 OCR 并回写，`canOcrLocally()` 只探测一次能力；设置 → 诊断新增「截图笔记可检索 / 为截图笔记补文字」。
- [x] 能力边界（如实告知）：手写墨迹（`annotations.geometry_json`，`anno_type='ink'`）本身不含文字、无法直接文本检索；可行路径是「手写页截图 → OCR」间接索引，且本机 Windows OCR 对中文手写识别率有限，印刷体截图效果好。OCR 失败一律 best-effort：不写 OCR 块、不影响截图与笔记保存。
- [x] 校验：`npx tsc --noEmit`、`npm run qa`（pure 10/10 + smoke 32/32）、`cargo test --offline`（24 单测 + 40 集成 + 1 ignored）、`npm run tauri build` 产出 `NoteForge_0.4.5_x64_en-US.msi` / `NoteForge_0.4.5_x64-setup.exe`；真机 release 0.4.5 复测（回填 3.69 s → 搜「复合映射」命中；新截图 5 s 内含 OCR 块 → 搜「强调矩阵的行数和列数」笔记 + 摘录双命中）通过；临时截图 / 笔记 / 摘录已清理，库里回到 notes 1 条 live / excerpts 2 条 live，改动前快照保留在 `.box-agent-scratch/ux8/v45/state-before/`。

## v0.4.6 学生补缺第二批（补丁版，2026-12-26，Windows 真机验收通过 / Android 平板待测）

> 响应「完善功能」：按 `docs/student-gaps-2026-12-23.md` 的 SG-05 ~ SG-09 落地；自动化证据见 `CHANGELOG.md` v0.4.6（`npm run qa` pure 19/19 + smoke 47/47、`cargo test --offline` 26 单测 + 41 集成）。

- [x] SG-07 摘录 / 笔记 → 闪卡：共用预览弹窗 `FlashcardDraftModal`（可改正反面，校验非空）；`DocumentPanel` 摘录弹窗每条「生成闪卡」（`source_type=excerpt`、`excerpt_id` 关联），`NotePanel` 卡片操作区「生成闪卡」（`source_type=manual`、`note_id` 关联）；默认草稿由 `src/lib/flashcardDrafts.ts` 纯函数生成（摘录正面取首句、背面保留全文并清掉截图行与 OCR 前缀；笔记正面取标题、背面取清理后的正文）。AI 挖空仍走 AI 助教既有「转为闪卡」。
- [x] SG-05 错题闭环（轻量版）：错因以 `错因：概念不清 / 计算失误 / 审题偏差 / 记忆遗忘 / 方法不会` 形式存进既有 `notes.tags`（零 schema 改动，随笔记同步 / 检索）；新建与编辑错题笔记时显示错因多选；卡片显示错因 chip 与掌握状态（未掌握 · 尚无闪卡 / 未掌握 · 复习中 N 张 / 已掌握 · N 张闪卡，按关联闪卡是否全部处于 Review 判定）；「错题」类型筛选下新增「只看未掌握 (N)」；错题一键生成闪卡后掌握状态即时刷新。错题「重练」通过关联闪卡进入闪卡复习完成。
- [x] SG-06 作业 / 考试 DDL 清单：schema v6 新增 `deadlines`（`0006_deadlines.sql`），Rust `db::deadlines` 校验标题 / `YYYY-MM-DD` 真实日期 / 课程存在且未删除，命令 `list_deadlines / create_deadline / update_deadline / delete_deadline`；首页笔记 tab 今日条下方新增 `DeadlineStrip`：逾期红 / 今天 / 3 天内黄 / 以后中性，可添加（标题 / 课程可选 / 日期）、勾选完成、查看已完成、展开超过 3 项、二次确认删除。边界：`deadlines` 目前仅本机，不参与 sync-v2 变更流；硬删除不进回收站；随 SQLite 备份 / 恢复整体保留。
- [x] SG-08 每日复习提醒：`src/lib/reminder.ts`（localStorage `noteforge:reminder`，默认关闭 20:00）；设置新增「偏好」分组（`PreferencesPanel`）；到点且今日计划未完成时顶部显示提醒条（剩余张数 +「去复习」直达今日队列 +「今天不再提醒」只忽略当天，localStorage `noteforge:reminder-dismissed:<日期>`），30 秒轮询。边界：仅应用打开时生效的页内提醒，不发送系统通知。
- [x] SG-09 暗色模式：`tailwind.config.js` 调色板改为 CSS 变量（`src/index.css` 的 `:root` 亮色 / `html.dark` 暗色两套，paper 与 ink 角色互换、强调色提亮但实心按钮底色保持以保白字可读）；`bg-white` 与阅读器 / 手写 / Toast 等硬编码浅色背景统一改为 `paper-*` token，ink 深底上的白字改为 `text-paper-50`；`src/lib/theme.ts`（浅色 / 深色 / 跟随系统，localStorage `noteforge:theme`），`main.tsx` 首帧前应用，顶栏月亮 / 太阳快捷切换 + 设置 → 偏好三选一。边界：PDF 页面本身为白底内容；`ocean-*` 类原本未在 Tailwind 配置中定义，本轮未改动其既有表现。
- [x] 其他：`TopBar` 激活 tab 增加 `aria-current="page"`；设置分组由 4 组变 5 组（新增「偏好」）；`restore_backup` / 迁移测试更新到 schema v6。
- [x] Windows 真机验收（2026-12-26，release 0.4.6 + 真实本地库 schema v5）：18 项全部通过，证据 `docs/verify-0.4.6-2026-12-26/VERIFY.md` 与 `shots/50–65`——冷启动 v5 → v6 迁移与迁移前快照 `noteforge-backup-premigrate-v5-to-v6-2026-12-26T14-09-50-823Z.db`；截止事项增删改查 / 着色 / 展开 / 已完成 / 空标题校验 / 不写 sync_changes；错题错因多选与编辑、只看未掌握、转闪卡后掌握态刷新；摘录转闪卡 `source_type=excerpt` + `excerpt_id`；提醒条到点出现 / 未到点不出现 / 今天不再提醒 / 去复习；暗色切换与持久化 + 首页 / 设置 / 闪卡 / 书架 / 阅读器逐页目检；浅色无回归。测试数据已全部还原（DB 三文件与快照逐字节一致、localStorage 还原）。
- [~] 待测：**Android 平板暗色模式与提醒条布局真机实测仍未做**（2.0.0 平板走查未覆盖暗色与提醒条，见 T3）；桌面双击启动已由后续 release 冷启动覆盖。

## v0.4.7 加固存档（补丁版，2026-12-26，Windows 真机验收通过）

> 响应用户指令「加固存档」，确认范围：备份补全 + 校验、备份瘦身 + 轮转；自动化证据见 `CHANGELOG.md` v0.4.7（`npm run qa` pure 19/19 + smoke 48/48、`cargo test --offline` 26 单测 + 45 集成）。

- [x] 完整备份补全：`backup_database` 打包 `library/` + `clips/`（截图笔记原图）+ `noteforge_ink/`（手写墨迹），`manifest.json` 升 `version: 2`（`rel_path` 相对备份包根目录）；`covers/` 可重建缓存不入包；`BackupResult` / `BackupEntry` 增加 `clipCount / inkCount / kind`；`restore_backup` 按清单校验并还原三类目录；`version: 1` 旧包与无 manifest 极旧包向后兼容。
- [x] 单项校验：新增 `verify_backup(file_name)`（数据库校验值 + SQLite `integrity_check` + 清单路径安全 + 每个附件存在性 / 字节数 / FNV-1a 校验值，一次收集全部问题、只读不改文件）；备份列表每行「校验」按钮与行内结果；恢复复用同一 `check_manifest`。
- [x] 备份瘦身：备份前按已有包清单建立 `(bytes, checksum) → 文件` 索引，新附件命中候选先校验候选内容再 `fs::hard_link`，失败回退复制；恢复前安全快照同样复用硬链接。实测 25 个未变 PDF 共享 inode，实际新增占用约 3 MB 而非 2.8 GB。
- [x] 轮转清理：新增 `prune_backups(keepN, dryRun)`；按文件名倒序保留最近 `keepN` 份（最小 1），迁移前快照始终保留；`dryRun` 返回待删清单与预计释放量（共享硬链接附件计 0）；设置 → 备份与导出新增「保留最近 N 份（1/2/3/5/10）+ 清理旧备份」→ 预览确认 → 确认 / 取消，确认后刷新列表并 toast。
- [x] 真机验收（2026-12-26，release 0.4.7 + 真实本地库 schema v5 → v6）：8 项全部通过，证据 `docs/verify-0.4.7-2026-12-26/VERIFY.md` 与 `shots/66–71`——列表分类展示与旧版兼容；旧 v1 大包 17 s / 旧 `.db` / 迁移前快照校验通过；新包 37 附件（library 27 + 截图 2 + 手写 8）复用 25 个未变文件；新包校验 38 文件 4 s 通过；清理预览（保留 2 份 → 删 7 份 / 释放约 2.9 MB，取消未删）；从新包恢复生成安全快照且 11 个抽样资产哈希一致。测试后数据库三文件与快照逐字节一致、localStorage 还原、本轮产生的备份已清理（`backups/` 回到原有 11 项）。
- [~] 待测 / 边界：**Android 端备份 / 恢复仍未实测**（T3）；桌面双击启动已被后续 release 冷启动覆盖；硬链接依赖同卷（否则回退复制）、真实目录删除仍只由集成测试覆盖。

## v0.4.8 云同步省流量（补丁版，2026-12-27，Windows 真机验收通过）

> 响应用户提问「怎么直接让 NOTE 上传云？」与坚果云免费版 1 GB/月上传额度限制，确认选择「文字走坚果云 + PDF 不上云」；自动化证据见 `CHANGELOG.md` v0.4.8（`npm run qa` pure 19/19 + smoke 49/49、`cargo test --offline` 27 单测 + 45 集成）。

- [x] 同步开关：`app_settings.webdav_sync_attachments`（`"0"` = 仅同步文字；缺省 / `"1"` = 同步附件）；命令 `set_webdav_sync_attachments(enabled)`；`WebDavConfigView.sync_attachments`。
- [x] 仅文字同步：`webdav_sync_with_storage` 照常合并设备流（课程 / 笔记 / 文档元数据等文字），跳过附件上传 / 下载并计数 `skipped_uploads / skipped_downloads`；前端同步结果文案提示跳过数量与单本入口。
- [x] 单本附件按需传输：`webdav_upload_document(document_id)`（SHA-256 → `sync_attachments` + `documents.file_hash` → HEAD 去重 → 分块 / 整文件 PUT）与 `webdav_download_document(document_id)`（`.part` 校验后原子替换，blob 404 回退旧版路径，都 404 给出「先在存有该 PDF 的设备上传」提示）。
- [x] 仅云端文档：`DocumentItem.local_available`；书架卡片「仅云端」徽章与「点击从云端下载」浮层，点击先下载成功再打开；`App.tsx` `handleDownloadDocument`。
- [x] 设置 → 同步面板：标题随开关显示「文字 + PDF / 图片附件」/「仅同步文字」；「单本附件（按需上传 / 下载）· 本机 N 本 / 仅云端 M 本」列表，本机「传云」、仅云端「下载」。
- [x] 真机验收（2026-12-27，release 0.4.8 + 真实本地库 schema v5 → v6）：证据 `docs/verify-0.4.8-2026-12-27/VERIFY.md` 与 `shots/72–75`——迁移到 v6；仅云端演示文档书架徽章与点击下载链路（遗留不可达地址 → toast 报错、徽章保留、未生成文件）；同步开关默认开启、关闭后标题与提示变化并写库 `'0'`；单本附件列表 22 行（本机 21 / 仅云端 1）。测试后数据库三文件与快照逐字节一致、localStorage 还原、本轮迁移前快照已删除。
- [~] 待测 / 边界（2026-12-30 复核）：真实云端单本「传云 / 下载」仍未单点实测（但 v2.0.0 已用真实远端 WebDAV 完成整轮同步与 21 个 PDF 附件上传校验）；`clips/` 与 `noteforge_ink/` 已分别纳入 WebDAV / 局域网同步（`commands/sync.rs` 的 `clip_files_uploaded` / `clip_files_downloaded`，`webdavSync.ts` 展示计数）；仍待：真实云端单本「传云 / 下载」单点真机实测（错误文案与地址校验已按 T11 于 2026-12-31 补齐）。

## v1.0.0 开源初版（MIT，2026-12-28，已发布）

- 详见 [CHANGELOG.md](../CHANGELOG.md) v1.0.0 条目（纯 Rust `attohttpc` 全平台 AI 助教、MCP Harness 跨设备中继与 Streamable HTTP、横/竖版混排 PDF 适配、Android 原生手写框选截图、跨端同步 `deadlines` 与 `clips/`、MIT 开源合规）。

## v1.1 拉通已有功能 & 多端统一（次版本，核心功能已落地）

- [x] **桌面端 ↔ Android 平板手写层双向互通渲染**：PC 阅读器叠加渲染平板 `noteforge_ink/*.json` 笔迹（含「截图记笔记」与「交给 Harness」合成图）；Android 原生画布 `InkCanvasView` 叠加渲染桌面 SQLite `annotations` 手写笔迹与荧光高亮。
- [x] **WebDAV 同步补齐 `noteforge_ink/` 增量同步**：与局域网 `/noteforge/ink/` 统一路径及 `_index.json` 索引格式，支持 SHA-256 / `mtimeMs` 双向增量同步，不受「仅同步文字」大 PDF 开关阻断。
- [x] **笔记模板（SG-10）**：新建笔记内置常用模板一键填充（康奈尔笔记 / 错题复盘 / 实验报告 / 论文精读）。
- [x] **复习卷 / 错题卷打印与导出 PDF（SG-11）**：支持对当前课程/筛选笔记、错题集打开纯净 A4 打印预览（支持「挖空留白自测卷」模式、保留 KaTeX 公式与截图，直接系统打印或另存为 PDF）。
- [x] **后续收口 & UX 体验补齐（已落 v1.1.1）**：双击删除键直接删除、首屏新手教程、全局字号大小调节（偏好设置）→ 见下节 v1.1.1，均已交付。
- [ ] **v1.1 残留**：Android 真机复测暗色模式与提醒条（并入 T3）；桌面端 CSP 已随 v2.1.1 收紧（见 T10）。

## v1.1.1 体验收口（补丁版，2026-12-28，自动化通过）

- [x] **双击删除键快捷删除**：新增纯状态机 `src/lib/confirmDelete.ts`（`nextConfirmState`，2 秒窗口）与 `useDoubleConfirmDelete` hook；课程 / 笔记 / 闪卡 / 截止事项 / 资料 / 摘录列表项的删除按钮首次点击点亮确认态，2 秒内再点同一按钮直接删除（无需移动鼠标找另一个「确认删除」）；原有「确认删除」按钮、取消与回收站 / 提示栏撤销全部保留；确认态按钮 `title` 提示「2 秒内再点一次直接删除」，确认条附一行说明。
- [x] **首屏新手引导（Onboarding）**：新增 `src/lib/onboarding.ts`（4 步内容 + `noteforge:onboarding:v1` 标记）与 `OnboardingModal.tsx`；仅首次启动展示（建课导入 PDF → 划词/截图/手写记笔记 → 转闪卡 FSRS 复习 → AI 助教与 MCP Harness），支持上一步 / 下一步 / 步骤圆点跳转 / 跳过引导 / Esc；设置 → 偏好新增「新手引导 → 重新打开新手引导」。
- [x] **全局字号可调**：`src/lib/fontScale.ts`（`noteforge:font-scale`）+ `index.css` 在 `html[data-font-scale="large" | "xlarge"]` 覆盖 `--text-meta / label / body / lead / card-title`（标准 12/13/14/15/17；偏大 13/15/16/17/19；超大 15/17/18/20/22，全部 ≥12px）；`main.tsx` 首帧前应用；设置 → 偏好「界面字号」三档切换（`data-testid="font-scale-standard|large|xlarge"`）。
- [x] **平板反馈修复（同日二次打包）**：① 平板 / 窄屏（`sidebarShouldOverlay`）顶栏隐藏 `NoteForge` 字样、左上角按钮显示「课程空间」，引导第 1 步点明入口位置；② 浮层抽屉遮罩改为 `fixed z-[35] bg-ink-900/50 backdrop-blur-sm`、抽屉 `fixed z-40`，不再被卡片 `z-10`「查找/划词模式」按钮穿透；③ 桌面局域网 Hub 开启状态持久化（`app_settings.lan_hub_enabled`，`auto_start_if_enabled` 启动时恢复，`stop_lan_sync` 清除），并按 0011 迁移把 `ai_providers`（含 API Key）纳入 `SyncBundle` 与 `sync_changes` 变更日志，局域网 / WebDAV 双向同步模型配置；AiPanel 在同步后自动刷新模型列表。
- [x] 校验：`npx tsc -p tsconfig.json --noEmit`、`npm run qa`（pure 45/45 + smoke 60/60：新增平板顶栏「课程空间」入口 + 抽屉遮罩盖住「查找/划词模式」按钮断言）、`cargo test --offline`（52 集成 + 46 单测全通过）。

## v1.1.2 划词阅读器修复（补丁版，2026-12-28）

- [x] **平板打开 PDF 阅读器报错「a.toHex is not a function」**：根因是 pdf.js 6.5 依赖 `Uint8Array.prototype.toHex / toBase64`、`Uint8Array.fromBase64 / fromHex`、`Math.sumPrecise` 与 `Map / WeakMap.prototype.getOrInsert[Computed]`，而 Android WebView（Chromium 138）尚未提供（先报 `a.toHex is not a function`，补齐后渲染页又报 `getOrInsertComputed is not a function`），导致 reader 加载 PDF 失败只显示空白的「自由手写与公式推导区」占位。新增 `src/lib/pdfPolyfills.ts`（按需补齐上述 API），`main.tsx` 在首帧前加载；新增 `src/lib/pdfWorker.ts` 包裹 polyfill 后再引入 `pdfjs-dist/build/pdf.worker.min.mjs`，`vite.config.ts` 设 `worker.format = "es"`，`DocumentReader` 与 `pdfThumb` 均改用该包裹 worker。
- [x] **「划词 · 查找」入口语义清晰化**：卡片角落按钮文案改为「划词 · 查找」并补充完整 `title`；点击后通过 `initialTool="select"` 强制进入划词模式（此前平板默认落在手写模式），顶部显示一次性的用法提示条（「拖选文字 → 高亮标注 / 存为摘录 / 问 AI；查找搜全文关键词、手写切笔迹批注」，可点「知道了」关闭）；新手引导第 2 步与文案同步更新。
- [x] 校验：`npm run qa`（pure 46/46 + smoke 61/61，新增 polyfill 断言与「划词 · 查找」入口默认划词 + 提示条断言）、`cargo test --offline`（46 单测 + 52 集成）通过；Android 平板真机实测打开 PDF 正常渲染。

## v1.1.3 划词工具栏对齐与返回键（补丁版，2026-12-28）

- [x] **阅读器工具栏统一高度与居中**：zoom / 查找 / 书签 / 翻页 / 划词·手写 / 截图 / Harness / 分屏笔记全部统一 `h-10`，内部按钮 `h-9` 并 `inline-flex items-center justify-center`；平板（`lg` 以下）仅图标按钮为 `h-10 w-10` 居中方块，与首页右上角图标按钮一致。
- [x] **Android 返回键逐层返回**：新增纯模块 `src/lib/backStack.ts`（`pushBackHandler` / `runBackHandlers`，LIFO 且异常隔离）；`DocumentPanel` 在阅读器打开时注册返回处理器（先关阅读器回书架）；`App.__noteforgeHandleBack` 顺序：新手引导 → 设置 → Harness → 返回栈（阅读器/弹窗）→ 浮层侧栏 → 非首页标签回首页 → 返回 false 交由原生退到后台。
- [x] 校验：`npx tsc -p tsconfig.json --noEmit`、`npm run qa`（pure 47/47 + smoke 62/62，新增返回栈单测与返回键逐层返回断言）、`cargo test --offline`（46 + 52）全通过。

## v1.1.4 体验收口（补丁版，2026-12-28，不新增 TopBar 主 Tab）

- [x] **Windows OCR 隐藏黑窗**：`src-tauri/src/db/documents.rs` 的 `ocr_image_local` 与 `ocr_reader_page` 调用 `powershell.exe` 处补 `#[cfg(target_os = "windows")]` 的 `.creation_flags(0x0800_0000)`（`CREATE_NO_WINDOW`，与 `pick_and_import_document` 一致），识别截图 / 扫描页时不再闪 PowerShell 控制台；新增 `decode_clip_png` 单测。
- [x] **PDF 整页空白修复**：新增 `src/lib/pdfResources.ts`（`pdfjsAssetPaths` / `pdfjsDocumentOptions`），把 `pdfjs-dist` 的 `cmaps` / `standard_fonts` / `wasm` / `iccs` 离线复制到 `public/pdfjs/`，`DocumentReader` 与 `pdfThumb` 的 `getDocument` 统一带 `cMapUrl` / `cMapPacked` / `standardFontDataUrl` / `wasmUrl` / `iccUrl`（本地相对路径，断网可用）；移除 `PdfPageItem` 静默吞异常，改为 `console.error` 记录 + 可读失败占位（`pdf-page-error-N`）与「重试渲染」按钮；跳页恢复时序改为等 `containerWidth > 0` 后 rAF 重试滚动到目标页，`PdfPageItem` 新增 `activePage`，`Math.abs(pageNumber - activePage) <= 2` 必定渲染（修复恢复第 9/173 页白屏）。
- [x] **Android 移除划词模式**：删除书架卡片右下角「划词 · 查找」入口（`open-reader-*`）；Android 点击 PDF 直接进原生手写/阅读；`isAndroidPenOnlyEnv`（原生桥或 Android UA/平台）下 WebView 阅读器隐藏「划词/手写」切换与用法提示、强制手写模式，并提供 PDF 手写工具栏（钢笔 / 荧光笔 / 橡皮擦 / 线宽 2·4·8 / 4 色）。
- [x] **右上角图标居中 & 返回键逐层**：首页 `TopBar` 与阅读器工具栏右上角按钮统一 `inline-flex items-center justify-center`、40px 基准（粗指针 ≥44×44 触控目标，`pointer: coarse` 下 `nf-compact-btn` 仅用于阅读器内嵌小控件与页码输入），图标统一 `h-4 w-4`；阅读器返回/翻页图标改用 SVG Chevron；`MainActivity` 返回回调显式 `isEnabled=true`，`DocumentReader` 注册自身浮层返回处理（截图框选 → 查找/书签面板 → 分屏笔记 → 选中文字），`DocumentPanel` 注册模态浮层（闪卡草稿 / 摘录弹窗 / 新建手写本 / FAB 菜单 / 删除确认）逐层收起，之后才退出阅读器 → 首页。
- [x] **手写页索引 & 截图记笔记 / Harness 区分**：新增 `src/lib/handwritingIndex.ts`（`collectHandwritingPages` 汇总 `annotations` 与 `noteforge_ink` 页码）；摘录弹窗新增 `摘录 | 手写页` Tab（懒加载批注 + 原生墨迹页码，点击直达该页），阅读器书签面板新增 `书签 | 手写页` Tab（点击跳转并必渲染）；后端新增 `save_harness_capture` 命令（只落盘 PNG，不创建摘录），阅读器 Harness 整页/框选改用该命令并提示「不写入摘录」，旧版「交给 Harness 整理」截图在摘录弹窗自动隐藏并显示隐藏条数（`isLegacyHarnessCaptureText`）。
- [x] **校验**：`npm run qa`（pure 55/55 + smoke 65/65，新增 Android 纯手写 / PDF 离线渲染文字层 / 手写页 Tab / 返回键逐层 / 旧版 Harness 截图隐藏断言）、`cargo test --manifest-path src-tauri/Cargo.toml --offline` 通过（56 单测 + 52 集成 + 1 ignored）；`npm run version:set -- 1.1.4`（同步 `package.json` / `Cargo.toml` / `tauri.conf.json` / `package-lock.json` / Android `tauri.properties`）。

## v1.1.5 应用内更新（补丁版，2026-12-28，自动化通过）

- [x] **后端检查更新**：新增 `src-tauri/src/updater.rs` 与命令 `check_app_update` / `open_external_url`（`commands/system.rs`，`lib.rs` 注册）；在 blocking 线程里用 `attohttpc` GET `https://api.github.com/repos/whitegivecraig/NoteForge/releases/latest`，带 `User-Agent: NoteForge/<版本>`、`Accept: application/vnd.github+json`、`X-GitHub-Api-Version` 与 5 秒连接 / 10 秒总超时；解析 `tag_name`、`name`、`body`、`html_url` 与平台资产（Windows 优先 `.msi` 否则 `.exe`，Android `.apk`，macOS `.dmg`/`.pkg`，Linux `.AppImage`/`.deb`/`.rpm`）。403/429 限流、404 无正式版本、5xx、超时、DNS / TLS 失败均转成中文可读提示。
- [x] **严格 SemVer 2.0.0 比较（纯函数 + 单测）**：`parse_version` / `compare_versions` / `is_newer_version` 支持 `v1.1.5` vs `1.1.4`、预发布优先级（`alpha < alpha.1 < alpha.beta < beta < beta.2 < beta.11 < rc.1 < 正式版`）、忽略构建元数据、拒绝非法字符串（`1.2`、`01.2.3`、`1.2.3-` 等）；`select_asset_for_platform` 覆盖 `.msi` 优先 / `.exe` 回退 / `.apk` / 大小写 / 空链接 / 未知平台；新增 9 个 Rust 单测。
- [x] **设置页 UI（零主界面按钮）**：新增 `src/components/UpdatePanel.tsx` 与纯函数 `src/lib/appUpdate.ts`，挂在「设置 → 诊断」分组（`SettingsModal.tsx`），不新增 TopBar 主 Tab；显示当前版本、手动点「检查更新」、发现新版本时展示版本号 / 说明 / 安装包大小，更新说明折叠可展开，点「前往下载」经系统默认浏览器（Windows `rundll32` / macOS `open` / Linux `xdg-open` / Android `NoteForgeNative.openExternalUrl`）打开资产链接（无匹配资产回退 Release 页）；支持「忽略此版本」（`localStorage: noteforge:ignored-update-version`）与取消忽略；离线 / 限流 / 404 只就地提示，启动时不联网、不弹窗。
- [x] **校验**：`npm run qa`（pure 50/50 + smoke 63/63，新增检查更新面板冒烟：点击才调用后端、更新说明展开、前往下载 URL、忽略 / 取消忽略、无主 Tab）、`cargo test --offline`（56 单测 + 52 集成 + 1 ignored）；版本号升至 1.1.5（`npm run version:set -- 1.1.5`）。

## v1.1.6 CI 自动校验与 Release 发版流水线（补丁版，2026-12-28）

- [x] **CI 核查与加固**：保留 `.github/workflows/ci.yml` 的 `push` / `pull_request` / `workflow_dispatch` 触发与 `frontend-qa`（`npm run qa` + `npm run check:licenses`）、`rust-tests`（`cargo test --locked`）两个 job；`frontend-qa` 增加 `dtolnay/rust-toolchain@stable`，避免 `check:licenses` 因缺少 `cargo` 静默跳过 Cargo 许可证审计。
- [x] **新增 `.github/workflows/release.yml`**：`v*` tag 推送或 `workflow_dispatch` 手动触发；`prepare` job 解析 tag 并调用 `scripts/check-release-tag.mjs` 校验与 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json` 一致（不一致直接失败并提示先跑 `npm run version:set -- x.y.z`）；`verify` job 串行跑 `npm run qa`、`npm run check:licenses`、`cargo test --manifest-path src-tauri/Cargo.toml --locked`；`build-windows`（`windows-latest`）执行 `npm run tauri -- build` 产出 MSI / NSIS，并附 `noteforge-mcp.exe` 与 `SHA256SUMS.txt`（上传 artifact）；可选 `build-android`（`ubuntu-latest`）在配置 `ANDROID_KEY_BASE64` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` secrets 时构建签名 release APK，或 `ALLOW_ANDROID_DEBUG=true` / 手动触发勾选 `allow_android_debug` 时构建 debug APK，否则清晰跳过并在 job summary 说明、不阻断 Release；`publish-release` job 申请 `contents: write`，合并全部资产与统一 `SHA256SUMS.txt` 后用 `softprops/action-gh-release@v2` 创建 GitHub Release（`generate_release_notes: true`、`make_latest: true`），与 A2 应用内更新读取 `/releases/latest` 的 `tag_name` 及 `.msi` / `.exe` / `.apk` 资产约定对齐。
- [x] **发版说明**：`docs/release-checklist.md` 新增「0. 一键发版（GitHub Actions Release 流水线）」：`npm run version:set -- x.y.z` → 更新 `CHANGELOG.md` / `docs/roadmap.md` → `git commit` → `git tag vx.y.z` → `git push && git push --tags`，并说明 Android secrets / 变量与手动触发用法。
- [x] **版本号**：`npm run version:set -- 1.1.6` 同步 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json` / `package-lock.json` / Android `tauri.properties`（versionName 1.1.6 / versionCode 11006），`src-tauri/Cargo.lock` 同步为 1.1.6。
- [x] 校验：`node scripts/check-release-tag.mjs v1.1.6` 通过；`npm run qa`（pure 55/55 + smoke 65/65）、`cargo test --manifest-path src-tauri/Cargo.toml --offline`（56 单测 + 52 集成 + 1 ignored）通过。

## v1.2 背单词与语音复习（次版本，第一批 2026-12-29 落地）

- [x] **单词本模式**：在「闪卡」工作区内支持「学科闪卡 / 单词本」双轨模式（`FlashcardPanel` 内 `noteforge:flashcard-track` 记住上次轨道；刷新按钮、沉浸复习队列、快捷键与空态都按当前轨道取数），复用 FSRS 引擎但独立计算每日词量目标与复习队列（`src/lib/vocab.ts`：`clampVocabDailyGoal` / `buildVocabQueue` / `computeVocabToday`，词量目标单独存 `noteforge:vocab-daily-goal`）。单词本卡片用标签而不是新增 `source_type` 区分：写入统一为 `vocab`，读取互认「单词 / 生词 / vocab / vocabulary / wordbook」，Rust `FLASHCARD_SOURCE_TYPES` 仍只有 4 种。
- [x] **单词表独立成课**：单词卡统一归属独立课程「单词本」（`VOCAB_COURSE_NAME` / `isVocabCourse` / `ensureVocabCourse`），导入与新建不再选择学科课程；单词本轨道按全量单词读取，不随左侧学科课程筛选变化。
- [x] **开源词库 / 粘贴词单 / 英文文章提词导入（不内置版权词库，MIT 合规）**：`src/lib/vocabImport.ts` 支持三类入口——① 词表文件（JSON / CSV / TSV / Anki 文本）；② 自由粘贴词单（`buildPastedVocabPreview`，支持每行一词、`word - 释义`、`word /音标/ 释义` 与结构化文本）；③ 英文文章提词（`extractArticleVocab`，支持粘贴文章或读取 `.txt/.md`，自动去停用词与已有词、保留原文语境例句，勾选后批量写入独立课程「单词本」）。
- [x] **Harness 基于学习记录的近义词 / 相近词例句对比**：`HarnessPanel`「发送闪卡」支持「全部 / 单词本」筛选、展示每张卡的遗忘/复习次数、提供「按学习记录选易忘词做近义词对比」一键勾选与快捷指令模板；MCP `get_course_context` 暴露 `lapses / difficulty / reps / tags`（修复新词 `due IS NULL` 读取）并在 `INSTRUCTIONS` 内置【单词本近义词与相近词例句对比】教学模板，自动产出对比表、同场景对比例句与语境辨析闪卡。
- [x] **导入后与词书解析互认**：导入卡正面固定「单词 + 换行音标」、背面「释义 + `> 例句`」，`vocabWordFromFront` / `parseVocabEntry` 能直接读回，重复导入同一份文件会全部判重复。
- [x] **PDF 划词生词本与回跳原文闭环**：阅读器内置「加入生词本」草稿面板（支持 AI 补全音标/语境释义/词根、离线试听发音、可编辑语境例句与已有词查重提示），入库自动归属独立课程「单词本」并附带 `[[doc:<id>#<page>]]`；单词本列表、沉浸复习与 `WordbookPanel` 练习台均可一键「回到原文 · 第 N 页」。
- [x] **单词本搜索与离线语音朗读（SG-12）**：`src/lib/tts.ts` + `SpeakButton.tsx` 提供 Markdown 清洗、本地语音挑选与无语音包静默降级；`WordbookPanel` 新增可选「自动朗读」开关（`noteforge:vocab-auto-speak`）；单词本列表支持按单词/音标/释义/例句/标签多词实时搜索（`filterVocabCards`）。
- [x] **速刷 / 挖空 / 拼写默写界面**：`FlashcardPanel.tsx` 单词本轨道接入「速刷 / 例句挖空 / 拼写默写」练习台（逐字标出多写/漏写/错位并回写 FSRS 评分），真机验证通过。
- [x] **APK 左侧笔列表「划词」按钮**：`NativeInkActivity` 左侧 48dp 笔栏顶部新增「划词」（仅 PDF 可见，笔栏包 `ScrollView` 适配短屏）；点击落盘笔迹后经 `noteforge_ink_prefs/pending_select_reader_json` → `MainActivity.onResume` → `window.__noteforgeNativeOpenSelect` 回到 WebView 阅读器，以划词模式打开同一文档、同一页（`DocumentReader` 仅对 `initialTool="select"` 的 Android 请求放开划词，其余 PDF 仍为手写；划词结果复用高亮 / 摘录 / 生词本 / 问 AI）。
- [x] **统一左侧笔栏（PDF 原生手写页 ↔ TXT / Markdown WebView 阅读器）**：`HandwritingCanvas` 的 `railMode` 重写为与 `NativeInkActivity.buildToolRail()` 同一套顺序与视觉（划词 → 笔/荧/擦 → 线宽 → 颜色 → 撤销/重做/清空，48px 竖栏、36px 单字粗体按钮、`nf-compact-btn` 保持粗指针下 36px）；新增 `selectMode` 让「划词」在划词模式高亮、点笔工具自动切回手写；`DocumentReader` 抽出 `enterSelectMode`/`enterInkMode` 共用，WebView PDF 手写工具栏也补上「划词」（`penOnly` 下隐藏）；原生笔栏底部补撤销/重做/清空按钮。`qa/smoke.mjs` 新增「v1.2.0 统一笔栏」断言。
- [x] **校验**：`npx tsc -p tsconfig.json --noEmit`、`npm run qa`（pure 78/78 + smoke 67/67）、`cargo test --manifest-path src-tauri/Cargo.toml --offline`（56 单测 + 52 集成 + 1 ignored）全通过；`npm run version:set -- 1.2.0` 同步 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json` / `package-lock.json` / Android `tauri.properties`（versionName 1.2.0 / versionCode 12000），`src-tauri/Cargo.lock` 同步 1.2.0。

## v1.3 学期与课表中枢（次版本）

- [x] **课表多方式导入**（实际随 v1.2.0 交付）：`.ics`（iCalendar）导入 / 导出、WakeUp / CSV / JSON 文件与粘贴、AI 课表截图识图（带可编辑预览确认）—— `src/lib/timetable.ts` 的 `parseIcsTimetable` / `exportTimetableToIcs` / `parseWakeUpOrCsvTimetable` / `parseAiTimetableJson`，`TimetableModal.tsx` 的「文件导入 / 网页导入 / AI 识图」三 Tab；另加网页直连导入（后端 `fetch_timetable_url`）。
- [x] **周课表视图与一键建课**（实际随 v1.2.0 交付）：周一~周日 × 1~12 节网格、起止周与单双周（`isSlotActiveInWeek`）、3 套作息时间预设（`PERIOD_PRESETS` / `applyPeriodPreset`）；导入时 `onEnsureCourses` 自动批量建课并把 `courseId` 回绑到每个时段。
- [x] **首页「今日下节课」联动**：`getNextClassToday`（`timetable.ts`）→ `HomePage` / `TodayBar` 显示课程、时间与教室（`@地点`），点击直达对应课程资料视图；2026-12-31 补齐「恢复上次阅读的教材」（`src/lib/readerMemory.ts` 按课程记忆，命中即带 `readerRequest` 打开原书原页）。

## v1.4 数据安全与外延采集（次版本）

- [ ] **端到端加密与可选应用锁**：口令 → Argon2id 主密钥 → WebDAV 加密目录与密文变更流；系统钥匙串与应用锁。
- [ ] **浏览器剪藏扩展（Chrome / Edge MV3）与桌面全局快速记**：一键把网页/论文摘录归入指定课程。
- [ ] **分享与协作雏形**：只读学习包分享链接、CRDT 块级协同预研。

## v2.3.0 手机版（同源 APK 口袋精简模式）任务清单（2026-12-31）

> 口径：只动手机端（`< 640px`）与 Android 原生桥；不新增 TopBar 主 Tab，不改桌面端既有行为。版本号先只升 Android 侧（`node scripts/sync-version.mjs --target android 2.3.0`）发布 `android-v2.3.0`；收口时桌面端同步升 2.3.0（`node scripts/sync-version.mjs --target windows 2.3.0`），以统一 `v2.3.0` tag 三端同页发布。T3 / T4 / T6 / T9（NF-037）/ T14 属平板与真机补测项，不在此清单。

- [x] **B1 仅文字同步开关**：`src/lib/format.ts` 新增 `describeLanSyncDocs(payload, syncAttachments)`（关闭时回执「仅同步文字（本次跳过书籍/附件 N 本…）」，开启沿用「书籍/附件 上传 X / 下载 Y」）；`src/lib/webdavSync.ts` 的 `NativeSyncBridge.syncNativeAll` 增第 5 参 `syncAttachments`，同步前读 `getWebDavConfig().syncAttachments`（读取失败按开启兜底）；`MainActivity.kt` 的 `@JavascriptInterface syncNativeAll(..., syncAttachments: Boolean)` 关闭时跳过书籍/附件整段并回传 `skippedDocs`（`syncNativeInk` 调用点补 `true`）；`SelfTestPanel.tsx` Android 局域网客户端区块新增 `lan-sync-attachments` 开关，与 WebDAV 开关 `dav-sync-attachments` 共用同一 DB 设置。
- [x] **B2 手机底栏与默认精简**：`layoutMode.ts` 新增 `PHONE_LAYOUT_MAX_WIDTH = 640` / `isPhoneLayout(width)` / `PhoneTabId` / `phoneTabActive(input)`，`useMediaQuery.ts` 新增 `useIsPhoneLayout()`；新建 `PhoneTabBar.tsx`（今日 / 复习 / 单词 / 拍题 / 我的，键高 ≥ 52px、贴底适配安全区）；`App.tsx` 手机端自动退出分屏并接管五个 Tab（回首页 / 全部到期闪卡 / 单词本中心 / 拍题面板 / 设置弹层），`FocusTimerDock` 与 `Toast` 上移避开底栏（`nf-toast-layer`）；`TopBar.tsx` 手机端隐藏「更多」里的分屏项；`KnowledgeMapPanel.tsx` 手机端强制知识树，图谱位替换为「关系图谱（大屏可用）」；`DocumentReader.tsx` / `HandwritingCanvas.tsx` 手机端 PDF 手写工具栏默认收起，左下角「笔栏 / 收起笔栏」切换（`reader-ink-rail-toggle`）。
- [x] **B3 拍题直投云端 MCP 队列**：`MainActivity.kt` 新增 `pickQuestionImage(source)`（FileProvider + `ACTION_IMAGE_CAPTURE` 拍照 / `ACTION_GET_CONTENT` 选图，最长边压到 1600 存 `clips/clip-question-<ts>.png`，回调 `window.__onNativeQuestionCaptured`），`AndroidManifest.xml` `<queries>` 补 `IMAGE_CAPTURE` / `GET_CONTENT(image/*)`；新建 `src/lib/phoneCapture.ts`（`captureQuestionImage` / `buildQuestionTaskTitle` / `buildQuestionMarkdown` / `describeQuestionDelivery`）与 `src/components/PhoneCapturePanel.tsx`（拍照或选图 → `ocrClipText` 离线 OCR 回填题面 → 选归属课程 → `createHarnessTask` 带截图路径 → `runHarnessRelaySyncNow()` 立刻中继 → toast 回报）。
- [x] **真机实装补齐（vivo V2527A，≈347px 宽）**：`TodayBar.tsx` 今日反馈卡窄屏改为「日期 + 按钮一行、文案独占一行」（`order-2/3` + `basis-full sm:basis-auto`，原先是文案被挤成一字一行）；`NotePanel.tsx` 笔记与知识卡标题行改为可换行（`flex-wrap` + 标题块 `flex-1 basis-[13rem]`，原先三枚按钮把标题挤成竖排）；`SettingsModal.tsx` 设置分组页签在手机上居中（`mx-auto`，原先左对齐右侧留白；桌面 `lg:` 竖排侧栏不变）；Android 桌面图标换成与 EXE 同源的 NoteForge LOGO（`src-tauri/icons/icon.png` 生成全部 mipmap 方形/圆形/自适应前景 + `mipmap-anydpi-v26` 自适应图标 + `android:roundIcon`，`src-tauri/icons/android/` 同步）。
- [x] **自动化**：`qa/pure/v23.mjs` 7 条（回执文案 / 手机判定与 Tab 映射 / 拍题标题与题面）→ `pure` 147/147；`qa/smoke/v23_phone.mjs`（390×844 底栏 5 项与触控高度、复习/单词/今日/我的切换、更多菜单隐藏分屏、拍题 mock 流程与 toast、Android 设置仅文字开关、知识地图与阅读器笔栏、639/640/1440 断点）→ `smoke` 196/196。
- [ ] **留待后续**：T3 / T4 / T6 / T9（NF-037）/ T14 平板与真机补测项。

## 路线校准：2026-12-31 真实用户可用性反馈复盘

> 这次外部真实讨论是一次高含金量的免费可用性测试：即便懂 Cursor / Agent / Skill 的半极客，第一眼看到拍题截图也没 Get 到核心爽点，反而被「直投 MCP 队列 / 局域网 Hub」、分辨率文件名和带状态栏乱码的 OCR 框带偏——这说明我们把**「发动机零件摊在了方向盘上」**。

### 客观优劣势锚定

- **必须守住的核心护城河**：
  1. **算力与软件解耦，零边际 API 成本**：纯本地数据与工具底座，通过 MCP 复用桌面端现有订阅制 Harness 或本机模型，直击备考群体「刷题量大、不想交 API 税」痛点。
  2. **真正的有状态学习闭环**：区别于通用 Agent「问完就忘」的无状态对话框，打通「轻量采集 → 后台整理 → 带原题回链的 Markdown 笔记 → FSRS 定时复习闪卡」完整流水线。
  3. **生态切入点精准**：填补国内庞大的 **Windows / Linux + Android** 学习群体缺乏本地优先、开源免费学习工作台的空白。
- **必须优先拆除的四道破圈阻力**：
  1. **认知与配置门槛高**：默认界面暴露过多开发黑话（MCP / Harness / Hub / `worker_id`），且外部 Harness 强依赖手动改 JSON，劝退普通学生、也让半极客误以为流程繁琐。
  2. **移动端采集有脏数据与心理负担**：整图直传把手机状态栏、倒计时与做题软件按钮一并送进离线 OCR，再把杂乱的 OCR 编辑框、分辨率和临时文件名摊在前端，让用户误以为每次拍题都得手改错字。
  3. **异步队列割裂即时求解心流**：批量复盘好用，但在刷题卡壳、十几秒内想看思路的高频场景下显得太重。
  4. **链路受上游牵制且受众交集偏窄**：强绑外部 Harness 额度/接口且同时满足「Win + 安卓 + 重度刷题 + 懂 MCP 配置」的人群池偏小，需要极简退路拓宽漏斗。

### 后续迭代与对外传播总原则

- **迭代顺序重排（先减法、再双轨、后扩张）**：`v2.4.0` 当前体验收口收尾后，原 `v2.5.0+` 的网课伴学、智能调度、E2EE、浏览器扩展全部顺延两档，把 **P0 + P1 产品减法与上手重构（`v2.5.0`）** 和 **P2 快慢双轨 + 后台整理自动化（`v2.6.0`）** 提到最高优先级。
- **聚焦核心受众，不为非受众内耗**：反馈收集与体验打磨聚焦考研、考公及工科重度刷题学习者；用户只为第一眼的爽点买单，不为开发者的工程量或底层复杂度买单。
- **对外传播叙事倒置（结果先行，底牌后置）**：群聊、GitHub README、Release 公告与 B 站介绍视频一律**不要先亮架构**——前 30 秒直接呈现痛点结果（**「手机随手一拍，0 API 费自动变成带原题跳链的本地错题本 + 定时复习闪卡」**）；等观众好奇反问「凭什么不花 API 钱还能自动整理？」时，再亮出 MCP 复用桌面端算力的设计，把「显得复杂」转化为「显得巧妙」。

## v2.4.0 体验收口（次版本，2027-01-01 已收口）

> 口径：完成本轮已动工的阅读/词书体验打磨与同步引擎加固，不将未动工的 P0 大重构硬塞入本批次导致拖期；发版时可同步按「先抛结果、再亮底牌」先行刷新首屏文案。

- [x] **英文精读文章与译文跨端同步（schema v12）**：`0012_sync_reading_library.sql` 落库 `reading_articles` / `reading_translations` 并接入 `sync-v2` 与 `SyncBundle`，电脑翻译过的精读文章同步到手机/平板直接复用 AI 缓存，不再重复烧 Token；补齐 RSS 与网页剪藏封面。
- [x] **同步引擎加固与墓碑治理（schema v13–v15）**：`0013_harness_soft_delete.sql` 为 Harness 任务补软删墓碑（防止局域网同步复活已删任务）；`0014_sync_v2_hardening.sql` 加固 `sync_peer_bases.base_hlc` 单调推进；`0015_sync_conflict_dismissed.sql` 支持冲突中心「忽略 / 全部忽略（保留当前）」。
- [x] **单词本、知识地图与词书体验打磨**：单词本与学科闪卡统计口径彻底分离、词性分行释义与开源本地词书（CET4 / CET6 / 考研）导入；知识地图过滤空教材；课程 / 阅读器内自动同步提示静默降噪。
- [x] **阅读器收口 #1（WebView / PC 卡顿根治 + DPR 高清 + Android 直回原生手写）**：`PdfPageItem.tsx` 改为视口窗口双向回收（离开视口自动释放 canvas / TextLayer / HandwritingCanvas，保留精确占位高度）+ 新建 `pdfRenderQueue.ts` 限制并发渲染并按 `min(dpr, 2)` 提升高分屏清晰度 + `React.memo`；`DocumentReader.tsx` 左侧手写笔栏改为悬浮覆盖不挤压 `containerWidth`、`ResizeObserver` 160ms 防抖，彻底根治切「划词↔手写」与缩放 Windows 窗口卡死 ~1 分钟；Android 划词页顶栏「手写」改为直回原生压感手写页（调用 `NoteForgeNative.openInkWithPdf` 并关闭 WebView 划词层）。
- [x] **阅读器收口 #2（Android 平板原生 PDF 局部视口高清切片渲染）**：`AndroidManifest.xml` 开启 `largeHeap="true"`；`InkCanvasView.kt` 在整页防白屏底图之上新增视口局部高清切片层（`PdfRenderer.Page.render` 传 `Matrix` 按 1:1 屏幕物理像素矢量重绘当前可见区域）+ `Paint(FILTER_BITMAP_FLAG)` 抗锯齿，解决高分平板看教材及双指放大 2×–5× 发糊问题；`restoreViewportState()` 兼容一次性 `pending_force_page_*` 契约精准落页。
- [x] **阅读器收口 #3（Android 原生手写 ↔ 划词无闪屏交接与页码闭环）**：`NativeInkActivity.kt` 与 `MainActivity.kt` 取消切换 Activity 抽屉动画并写入一次性强制落页契约；`DocumentPanel.tsx` / `useAndroidNativeBridge.ts` 预加载 `DocumentReader` 懒加载 chunk、严格确保 `tool: "select"` 走划词模式并用轻过渡遮罩消除「退出闪回书架再重进」的视觉割裂。
- [x] **每日目标与用户状态跨端同步（schema v16–v17）**：`0016_sync_study_goals.sql` 新增 `study_goals`；`0017_sync_user_state.sql` 新增通用 `sync_kv`（课表 / 专注记录 / 高频生词 / RSS 源 / 学习 Web 书签 / 笔盒 / 书签 / 阅读进度 / 上次阅读教材）并把 AI 对话与笔记版本历史纳入变更捕获；前端 `studyGoalSync.ts` / `userStateSync.ts`（合并纯函数 `userStateMerge.ts`）接入 sync-v2，Android 原生手写页笔盒 / 书签 / 页码经 `MainActivity.kt` 桥双向对齐。
- [x] **Android 完整备份 SAF 导入 / 导出**：`androidBackup.ts` + `MainActivity.kt` 经系统文件选择器实现「从文件夹恢复… / 从压缩包恢复… / 导出完整备份到…」，原生流式拷贝 / 打包 `.zip`，导入后沿用 `verify_backup` / `restore_backup` 校验与恢复流程；`qa/smoke/v24_android_backup.mjs` 回归。
- [x] **体验复验（r2）缺陷修复**：单词本速览死胡同（全量词卡兜底 + 可点「再来一轮」）、书签删除墓碑合并、高频生词汇合收敛、Harness 删除确认不超时、同步中心日志行数 `changes_total`、dev favicon 404；自动化 tsc 0 / pure 180/180 / smoke 207/207 / cargo 73 单测 + 68 集成（1 ignored）。

## v2.5.0 产品减法与上手重构（次版本 · P0 + P1 + Harness 自动化并入 + 外语泛化 · 最高优先级）

> 2027-01-01 实现状态：Batch 0–9、原生 PDF 划词（`PdfTextLayer`）与首页词书计数修复已全部并入 `main`（HEAD `47d40c3`），v2.5.0 尚未打 tag 发版；下方勾选框保留为发版前验收清单。
> 紧接 `v2.4.0` 启动，所有后续新功能扩张为其让路。以**「做减法」**为核心，彻底拿掉默认界面的技术零件，把普通学生的首次拍题与整理上手压到 30 秒内。
> 2027-01-01 范围调整：原 v2.6.0「后台整理自动化与可靠性巩固」（Harness 自动化）整体并入本版本；另顺带把「英语学习」泛化为「外语学习」（视觉减法、零 schema 变更、默认英语行为不变，不算功能加法；覆盖英语 / 日语 / 俄语 / 德语等，非英语语种首期降级可用）。

### P0 · 拆分「默认学习模式」与「Developer 模式」（渐进式披露）

- [ ] **全局模式开关（零 schema 变更）**：新增纯模块 `src/lib/developerMode.ts`（`localStorage: noteforge:developer-mode`，默认关闭 `false`，仅按设备生效、不参与同步）；在「设置 → 偏好」（`PreferencesPanel.tsx`）提供「开发者视图（Developer 模式）」开关与明确说明。
- [ ] **默认学习视图全面去技术化**：
  - 手机拍题面板（`PhoneCapturePanel.tsx` / `src/lib/phoneCapture.ts`）：标题「拍题 · 直投 MCP 队列」→「拍题存错题」；副标题改为「框选题目发送，电脑自动整理成错题笔记与闪卡」；提交按钮「直投云端 MCP 队列」→「发给电脑整理」；删除底部「Harness / WebDAV Hub / MCP」技术说明。
  - 顶栏与阅读器入口（`TopBar.tsx` / `DocumentReader.tsx` / `ReaderOverlays.tsx`）：「Harness」「Harness 队列」「交给 Harness」在默认模式下统一改为「待整理」「待整理错题」「发给电脑整理」。
  - 队列面板（`HarnessPanel.tsx`）：标题改为「电脑整理队列」；状态徽标去技术黑话（「等待 Harness / Harness 处理中」→「等待处理 / 整理中 / 已整理好 / 整理失败」）；默认隐藏 `worker_id` 指定、`claimedBy` 处理者字段，以及「接入 Harness」里的裸 JSON / TOML / stdio 路径与 12 个工具名清单，替换为图形化连接向导。
  - 报错与投递回执场景化白话化（`phoneCapture.ts` / `SelfTestPanel.tsx` / `SyncCenterPanel.tsx`）：电脑离线或暂未连通时，不再抛「未配置同步通道 / 暂未投递成功 / WebDAV 错误」，改为场景化引导（如「电脑未开启，已暂存本机，开机后自动整理」「还未连接电脑，点此 1 分钟配对」）。
- [ ] **Developer 模式完整能力保留**：开启后在对应页面完整展示 MCP stdio/HTTP 端点与 Token、局域网/云端 Hub 配置细节、任务状态机原始状态（`pending` / `running` / `done` / `failed` / `canceled`）、租约倒计时、指定 `worker_id`、拍题 OCR 文本手改框与分辨率/文件名、MCP 一键自检与原始错误日志。

### P0 · 重构拍题前端，砍掉采集摩擦

- [ ] **拍照 / 选图前置极速框选裁剪**：Android 拍题链路（`MainActivity.kt` + `PhoneCapturePanel.tsx`）在拍照或从相册选图后立即进入**极速框选裁剪**（单指拖四边/四角，一刀切掉状态栏、倒计时、悬浮窗与做题软件按钮，提供「原图跳过」兜底），裁剪确认后再压缩落盘 `clips/clip-question-*.png`，从源头根治脏数据并节省视觉模型开销。
- [ ] **默认模式隐藏技术参数与 OCR 编辑框**：`PhoneCapturePanel.tsx` 默认视图彻底隐藏 `${width}×${height} · ${fileName}` 与 `题面文字（离线 OCR，可修改）` 文本框，仅展示裁剪后的清晰题目预览、归属课程选择与一行安心提示「**原图直传视觉模型解析，无需手动改字**」（仅 Developer 模式开放手改 OCR 文本与查看尺寸/文件名）。
- [ ] **离线 OCR 退至后台静默建索引（零等待提交）**：解除提交按钮对 `ocrBusy` 的阻塞；裁剪确认并选好课程后可瞬间提交，离线 ML Kit OCR 在后台静默完成并异步回写检索索引（供 FTS5 全库搜索），彻底消除「等 OCR 转圈 + 看到乱码被迫手改」的心理负担。

### P1 · 补齐上手兜底（消除手改 JSON 与强绑 Harness 门槛）

- [ ] **桌面端主流 Harness 自动检测与 MCP 一键注入向导**：后端（`src-tauri/src/commands/harness.rs`）自动探测本机已安装的 **Claude Code** / **Cursor** / **Gemini CLI** / **Codex CLI** / **WorkBuddy** 等配置文件路径；点击「一键连接」前自动 `.bak` 备份，仅安全合并 `noteforge` 节点（不破坏已有其它 MCP 配置），完成后自动触发 `run_harness_mcp_self_test()` 展示绿灯状态，普通用户全程零手改 JSON/TOML。
- [ ] **直连通用 API Key 极简退路**：保留「MCP 复用桌面算力 · 0 边际 API 费」核心招牌的同时，打通现有 `ai_providers`（DeepSeek / 阿里百炼 Qwen-VL / OpenRouter / 硅基流动 / 本机 Ollama）与拍题/错题整理流程——不想折腾 MCP 联动的小白只需填一枚通用视觉 API Key 即可开箱即用；在设置与首次引导中提供清晰三选一卡片（① 复用电脑订阅工具 · 0 额外 API 费 / ② 填一枚通用 API Key · 1 分钟开箱 / ③ 纯本地与免费网页 AI · 零配置）。
- [ ] **顺手收口连接体验（视真机排期吸收 NF-037）**：局域网配对补充扫码二维码与「连不上？一键自检」，进一步压低手机/平板连电脑的摩擦。

### 后台整理自动化与可靠性巩固（原 v2.6.0 Harness 联动巩固并入）

- [ ] **队列自动触发器（Watcher / Webhook）**：解决外部 Harness 仍需人工开口唤醒的痛点；桌面端开机或云端无头服务收到新任务时支持自动触发绑定 Worker 消费队列，让默认视图承诺的「电脑开机后自动整理」名副其实。
- [ ] **任务可观测性与可靠性加固**：补齐租约过期提醒与倒计时、重试上限、失败原因结构化分类（离线 / 电脑未开 / 额度不足 / 解析失败）与完成后通知/结果直达；默认学习视图仅展示白话提示与「重试」，Developer 模式展示完整状态机、租约倒计时与原始日志。
- [ ] **MCP 工具补齐与上下文分页**：新增 `get_mistakes`、`list_due_flashcards`、`create_deadline` 等高频工具，大课程列表补齐分页与摘要裁切。
- [ ] **公网安全与提示词定制（Developer / 云端部署）**：云端无头服务公网 Token 支持只读/读写权限分级、审计日志与限流；错题解析 / 复盘 / 变式题提示词模板外置可定制。

### 顺带项 · 「英语学习」泛化为「外语学习」（零 schema 变更 · 默认英语行为不变）

- [ ] **学习语种设置与语种档案**：新增纯模块 `src/lib/learningLanguage.ts`（`localStorage: noteforge:learning-language`，默认 `en`，仅按设备生效、不写库、不参与同步）；集中定义各语种的 TTS lang、查词/判语种规则、词典源、词频表、外刊源、写作评分标准与 AI 提示词；「设置 → 偏好」（`PreferencesPanel.tsx`）新增「学习语种」下拉（英语 / 日语 / 俄语 / 德语 …，首期至少覆盖这四类）。
- [ ] **入口与文案随语种走**：`App.tsx`「英语学习」子页签与 `aria-label` →「外语学习」，`HomePage.tsx`「进入英语学习」、`FlashcardPanel.tsx`、`ArticleReaderPanel.tsx`「英文精读 / 英文写作批改 / 离线英语语音包」等文案改由语种档案渲染；`en` 时界面文案与当前完全一致。
- [ ] **朗读语种泛化**：`src/lib/tts.ts` 的 `speechLangCandidates` 补齐 `ja` / `ru` / `de` 等语种候选，`resolveSpeechLang` 按文本字符集扩展识别；`ArticleReaderPanel.tsx` 写死的 `"en-US"`（句朗读 / 语法 / 面板 `lang`）与 `ReaderOverlays.tsx` 的 `lang="en-US"` 改为读语种档案；无对应离线语音包时保持静默降级并给白话提示。
- [ ] **查词 / 判语种入口泛化**：`wordLookup.ts` 的 `isSingleEnglishWord` / `looksEnglishText` / `WORD_RE`（只认 `[A-Za-z]`）与 `webClipper.ts` 的 `detectMostlyEnglish`、`ArticleReaderPanel.tsx` 的「非英文为主」拦截，改为按目标语判定（德语 / 俄语仍按空白分词，需支持变音符号；日语无空格先按整词/假名块降级）；`en` 路径保持原正则不变。
- [ ] **非英语语种先做「降级可用」**：AI 查词 / 语境释义 / 写作批改提示词按语种切换（如日语假名读音、俄语重音、德语变音符号归一化）；离线词典 `offline_dict.db`（英汉）与 `wordFrequencyData.ts` 英语词频、本地词书（CET4 / CET6 / 考研）仅英语可用，其它语种走 AI / 在线词典并诚实提示「暂无本地词典」。
- [ ] **不在本批次做（另立后续版本）**：日语分词器、俄/德语词形还原、多语离线词典与词频表、多语 RSS 源、JLPT / Goethe 等词书、`reading_articles` 加语种字段——这些属功能加法，不进 v2.5.0。
- [ ] **出口验收**：`qa/pure` 断言 `learningLanguage` 缺省为 `en`、四语种 TTS lang 映射、`en` 下查词判定与文案与原实现逐字一致；`qa/smoke` 断言切到 `ja` / `de` 后入口标题、朗读 lang 生效且无「英语」残留，切回 `en` 完全还原；不新增 npm 依赖、入口 gzip 预算不变。

### 对外传播与首次印象叙事反转

- [ ] **README、发版说明与新手引导去黑话**：重构 [README.md](../README.md) 首屏结构、GitHub Release 模板与 `src/lib/onboarding.ts`（`OnboardingModal.tsx`）文案——先用 30 秒呈现「手机一拍，0 API 费变成带原题跳链的本地错题本 + FSRS 复习闪卡」的直观结果，把 MCP / Harness / 离线 OCR / 租约锁等底层架构后置到「进阶原理」区，同步准备同口径的 B 站/群聊演示脚本。
- [ ] **出口验收**：`qa/pure` 覆盖默认/Developer 模式文案映射、裁剪区域归一化与 MCP 配置文件无损合并；`qa/smoke` 断言默认模式手机拍题界面不出现分辨率、文件名、OCR 文本框与 `MCP`/`Hub`/`Harness` 字样，切到 Developer 模式后完整恢复；Windows + Android 真机走查 30 秒拍题闭环、主流 Harness 一键注入自检与直连 API Key 退路。

## v2.6.0 拍题快慢双轨与空间/动效可视化结果协议（次版本 · P2 + P3）

> 在 `v2.5.0` 拆除认知与上手门槛后，本版本补齐「刷题当下急着看思路」的即时心流，并让化学反应、物理现象、电磁、电路、多重积分、空间几何这类题能给出带空间或动效的结果。原「后台整理自动化与可靠性巩固」（Harness 自动化）已并入 v2.5.0。

### P2 · 打通拍题与解题「快慢双轨」

- [ ] **拍题提交双轨分流**：裁剪完题目后提供两个直白选项，按当下学习场景分流：
  - **快轨 · 立刻看思路（即时解析）**：适用于刷题卡壳、十几秒内想看提示的场景。扩展 Rust 侧多模态流式能力（基于 `src-tauri/src/commands/ai.rs` 现有视觉传输补齐流式 `stream_ai_vision_chat`），直连用户已配的视觉 API Key 或局域网/本机 Ollama 视觉模型，快速流式输出「思路提示 → 关键公式 → 完整解答（默认折叠防剧透）」，看完一键「收入错题本 + 生成 FSRS 闪卡」。
  - **慢轨 · 发给电脑整理（静默后台队列）**：适用于整套刷题、纯存错题与刷记忆曲线场景；提交后立即回到刷题流不打断节奏，由电脑端或云端异步深度整理、补齐举一反三变式题并写回错题笔记与闪卡。
- [ ] **双轨平滑兜底与升级**：未配置视觉 API Key 时点「立刻看思路」提供一键引导（填 Key 开通 / 切 0 费网页 AI 复制提示词 / 改走后台整理队列），不弹生硬报错；快轨已看过思路的错题仍可一键「让电脑深度整理」送入慢轨。

### P3 · 空间 / 动效可视化结果协议（`nf-viz` · 声明式 · 零新增依赖）

> 目标：对化学反应、物理现象、电磁、电路、多重积分、空间几何这类题，由 MCP 引导外部 Harness 在解答笔记里附带**带空间或动效的结果**，NoteForge 负责渲染并内置简单示范。只走「声明式数据 + 内置渲染」路线——CSP `script-src 'self'` 禁止内联脚本，且不能让 Harness 产出的代码在笔记里执行；自带动画的 SVG 直出仅作 Developer 通道备选，视频 / GIF 附件（Harness 本地渲染 mp4）首期不做。

- [ ] **协议与解析（零 schema 变更）**：笔记 Markdown 新增 ```` ```nf-viz ```` 代码围栏，内容为 JSON（`{ "template": "...", "params": {...} }`）；`src/components/notes/MarkdownBody.tsx` 的围栏解析保留语言标记，`nf-viz` 走可视化渲染，解析/校验失败自动降级为普通代码块、不阻塞解题正文；新增纯模块 `src/lib/visualSpec.ts` 负责 schema 校验、参数归一化与默认值（`qa/pure` 可直接 import）。
- [ ] **内置渲染器（React + SVG / Canvas 2D，无第三方库）**：新增 `src/components/notes/NoteVisual.tsx`，按模板画图并提供播放 / 暂停 / 步进 / 重播；尊重 `prefers-reduced-motion`，离开视口自动暂停（IntersectionObserver）；纯文本随笔记同步，不走附件通道、不占 WebDAV 额度。
- [ ] **首期 6 个示范模板（数值由内置公式计算，Harness 只填参数与枚举，避免 AI 算错坐标）**：
  - `motion` 运动 / 受力：平抛、斜面、单摆、弹簧振子、匀速圆周（力矢量 + 轨迹 + 时间轴）
  - `circuit` 电路：串并联、开关开合、滑动变阻器、RC 暂态（电流路径高亮 + u(t) / i(t) 曲线）
  - `field` 电磁：电场线 / 磁感线、带电粒子在匀强磁场中的圆周 / 螺旋轨迹、导体棒切割磁感线
  - `optics` 光与波：折射 / 反射 / 透镜光路、波的叠加与干涉
  - `solid` 空间几何与多重积分：立体线框（简单透视投影）+ 截面 / 旋转 / 展开动画；积分区域 + 累次积分切片扫描
  - `chem` 化学反应步骤：分步时间轴高亮（断键成键、电子转移箭头、沉淀 / 气体标记）；机理变体太多，只做通用步骤模板
- [ ] **MCP 引导 Harness 输出**：`src-tauri/src/mcp_server.rs` 的 `INSTRUCTIONS` 增加【可视化结果】模板——命中上述题型时在解答正文之后附一个 `nf-viz` 块，「不确定就不画」；`save_markdown_note` 返回 `visualWarnings`（或新增只读校验工具）让 Harness 自查自纠；模板忽略/参数错误时正文照常可读。
- [ ] **「简单示范」与演示**：内置 6–8 条示例笔记（覆盖六类题型），笔记编辑器提供「插入可视化示例」，空态 / 首次使用可一键插入；含 `nf-viz` 的笔记卡片显示「看动效」入口。
- [ ] **降级路径**：打印 / 复习卷 / 错题卷 PDF 导出（`NotePrintModal`）对 `nf-viz` 取静态首帧 + 模板标题；Android 手机端动画自动节流；不引入视频 / GIF 附件通道（外部 Harness 本地渲染 mp4 的路线留作后续 Developer 模式扩展，若要做需另立版本处理附件同步）。
- [ ] **出口验收**：`qa/pure` 覆盖 `visualSpec` 校验与归一化、`nf-viz` 围栏解析、非法 JSON 降级；`qa/smoke` 断言笔记里 `nf-viz` 渲染出图形、离屏暂停、打印预览降级为静态；`npm run check:budget` 入口 gzip 预算（≤94.0KB）不破；Windows 实机核对 6 类模板动画，Android 平板抽 2 类。

## 近期明确不做（长期红线）

内置版权词库/题库、社交打卡排行榜、高校教务系统账号密码托管爬虫、实时多人协同编辑；**同时明确不做**面向非受众的泛通用 Agent 壳子，也不在默认学习界面为证明工程量而平铺底层协议与运维参数。本地优先、数据主权与低摩擦学习闭环是底线。

## 遗留待办总表（v2.1 之前未完成项，2026-12-30 重梳）

> 口径：`[x]` = 代码已落地且自动化 / 真机证据齐全；`[~]` = 部分完成，缺口写在该行。v0.1.1 ~ v2.0.0 各节里反复「转 vX」的同一件事在此合并成一行，原章节条目保留为历史记录、不再单独跟踪。

| 编号 | 事项 | 来源（原条目） | 现状 / 剩余缺口 | 建议落版 | 优先级 |
|---|---|---|---|---|---|
| T1 | 真实外部 WebDAV 账号端到端（坚果云 / Nextcloud：分块上传、下载续传、多设备合并） | v0.3.4 / 0.3.5 / 0.3.7 / 0.3.8 | 自建远端 WebDAV 已在 v2.0.0 双端跑通整轮（21 个 PDF 上传并校验）；缺坚果云 / Nextcloud 账号环境实测 | v2.2.0 | P1 |
| T2 | 真实断网 / 切网重连演练（局域网断开提示、恢复续同步、平板反写电脑） | v0.3.7 / 0.3.8 | 协议层由本地 HTTP + 内存存储替身覆盖，物理断网未演练 | v2.2.0 | P1 |
| T3 | Android 平板补测：暗色模式与提醒条布局、完整备份恢复实机、旧包 `com.noteforge.app` → `com.noteforge.zhishu` 迁移引导 | v0.4.6 / 0.4.7 / 0.3.8 / v1.1 | 2.0.0 平板走查未覆盖这三项 | v2.3.0 | P1 |
| T4 | 局域网 Hub 首次 6 位配对码配对 + 平板↔桌面双向写入；平板端「检查更新」入口定位 | v2.0.0 r2 §6 | 只验到「已配对 + 已是最新」 | v2.3.0 | P2 |
| T5 | 「今日下节课」点击后恢复上次阅读的教材 | v1.3 #371 | **2026-12-31 已实现**：`src/lib/readerMemory.ts` 按课程记 `noteforge:last-doc:<courseId>`（打开文档时写入），`App.handleJumpToTimetableCourse` 命中后带 `readerRequest` 直接打开该书并回到原页码；无记录 / 文档已删只停书架。自动化：tsc、pure 139/139、smoke 185/185 通过；真机走查并入 v2.2.0 验收 | v2.2.0 | ✅ 完成 |
| T6 | 整库 PDF 导出（单篇 / 复习卷 / 错题卷已可导出） | v0.2.0 #74 | `NotePrintModal` 已覆盖单篇三类卷 | v2.3.0 | P2 |
| T7 | Anki `.apkg` 二进制导入 / 导出 | v0.2.0 #75 | 仍只支持 CSV / TSV，`.apkg` 明确拒绝 | 按需 | P3 |
| T8 | 批注 / 闪卡版本历史 | v0.2.0 #70 | 只有笔记版本历史（`NoteHistoryModal`） | 按需 | P3 |
| T9 | 评审遗留：NF-033 闪卡薄弱标签 Top3；NF-037 局域网二维码 +「连不上？自检」 | v0.3.9 #187、台账 | **NF-033 已完成（2026-12-31）**：新增 `src/lib/weakTags.ts`（difficulty + 逾期 + lapses 聚合、排除单词本标签、Top3），闪卡页 chip 可点选过滤与一键清除；pure 140/140、smoke 186/186 覆盖。NF-037 二维码与自检仍未做（需平板端说明卡位） | v2.3.0 | 部分完成 |
| T10 | 桌面端 CSP 逐步收紧 | v1.1 #307 | **2026-12-31 已完成**：`tauri.conf.json` 从 `"csp": null` 改为 `script-src 'self'`（无 `unsafe-eval`）+ `style-src 'unsafe-inline'` + `img-src data:/blob:` + `connect-src http(s)/ws(s)/ipc:` 白名单，并把 pdf.js 的 `isEvalSupported` 关掉走解释器路径；安装版实测 IPC 正常、CSP 违规 0 条、451 页 PDF 第 11 页画布深色像素 2.1% 出图正常（见 `docs/verify-v2.1.1-20261231/report.md`） | v2.2.0 | ✅ 完成 |
| T11 | WebDAV 错误文案白话化收尾、`load_webdav_settings` 校验 `http(s)` | v0.4.8 #295 | **2026-12-31 已实现**：新增 `sanitize_webdav_url`，读取时把非 `http(s)` 地址（只剩主机名 / 历史残留）视为未配置并走「请先配置 WebDAV 服务器地址」，局域网客户端地址同样清洗；「仅云端」文档下载失败时 toast 补一句可操作指引（检查地址与网络 / 在存有该 PDF 的设备点「传云」）。Rust 单测 70 通过（含新增 `stored_sync_urls_are_sanitized_before_use`） | v2.2.0 | ✅ 完成 |
| T12 | 账号体系与可选 E2EE + 应用锁（Argon2id 主密钥、加密变更流） | v0.4.2~v0.4.8 连续顺延、v1.4、原 v2.7.0 | 无任何代码 | v2.9.0 | P1 |
| T13 | 证据缺口补档：0.3.9 单版本发布验收、NF-028 的 35 项 PDF 页锚点手工回归 | v0.3.9 #184 / #186 | 实质已被后续版本覆盖，只缺存档；**2026-12-31 新增 `docs/verify-v2.1.1-20261231/report.md`（含 2.1.1 门禁与安装版 CDP 证据）**，0.3.9 与 NF-028 两份历史档案仍未归档 | 随手补 | 部分完成 |
| T14 | 手写笔迹写入互通真机验证（安卓写→桌面可擦 / 桌面批注→安卓擦除回写） | v2.0.0 r2 §6 | adb 无法模拟笔落笔；存量笔迹跨端可见已验证 | v2.3.0 | P2 |
| T15 | Linux 侧实测：systemd / Docker / Nginx 反代、WSLg / Ubuntu 桌面 GUI | v2.2.0 行 | 部署资产与发布流水线已就绪，缺实机实测 | v2.2.0 | P2 |

**排期建议（不新增版本号）**

- **2026-12-31 已随 v2.1.1（补丁版，安装包已实测）交付**：T5、T10、T11、T9 的 NF-033 部分 —— 自动化门禁 tsc 0 错 / pure 140 / smoke 186 / cargo 70，Windows MSI + NSIS 已构建并静默安装验证。
- v2.2.0 吸收 T1、T2、T15 —— 剩「外部 WebDAV 账号、真实断网、Linux 实机」三项，都卡外部环境。
- v2.3.0 吸收 T3、T4、T6、T9（NF-037）、T14 —— 手机版已先行交付，余下平板与真机补测项随 v2.4.0 / v2.5.0 真机回归顺带收口（其中 NF-037 局域网二维码与「连不上？自检」可并入 v2.5.0 P1 上手兜底）。
- v2.9.0（原 v2.7.0 顺延）已规划 E2EE，T12 直接并入；T7、T8 暂不排期，等真实需求再评估。

**不列入欠账**：内置版权词库/题库、社交打卡排行榜、高校教务账号密码托管爬虫、实时多人协同编辑（见「近期明确不做」）；浏览器 MV3 剪藏扩展、分享协作、macOS 桌面端仍按 v1.4 / v2.10.0（原 v2.8.0）规划挂远期。