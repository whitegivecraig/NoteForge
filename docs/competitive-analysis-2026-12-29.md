# NoteForge（知枢）竞品分析报告

- 分析对象：`D:\notebook` · NoteForge 知枢 v1.2.0（本地优先跨端学习工作台，MIT 开源）
- 分析方法：competitive-analysis 技能框架（定位 / 目标用户 / 核心功能 / 定价 / 宣传话术 / 市场影响力 / 内容策略）
- 数据日期：2026-12-29（定价与市场数据均来自当日检索，竞品随时可能调价）
- 直接竞品（5 个）：Obsidian、思源笔记 SiYuan、RemNote、MarginNote 4/5、Anki（AnkiMobile + AnkiHub 生态）

> 选取标准：与 NoteForge 重叠「本地优先笔记 + PDF 阅读/标注 + 间隔重复闪卡 + AI 辅助」中两项以上的同品类产品。Notion、flomo、Logseq、扇贝/百词斩属于相邻品类（云协作、速记、纯词书），不进入正面对比，仅在「内容/词库」维度作参照。

---

## 1. 竞品速览

| 产品 | 一句话定位 | 目标用户 | 计价（2026-12-29 检索） | 平台 | 市场影响力信号 |
|---|---|---|---|---|---|
| **Obsidian** | 本地 Markdown 可扩展知识库（PKM） | 知识管理爱好者、研究者、写作者、工程师 | 应用免费（含商用）；Sync $4–8/月；Publish $8/月/站；Commercial $50/人/年（非强制）；Catalyst $25 一次 | Win / macOS / Linux / iOS / Android | Google Play 670 万安装、4.6 星；2026 调查 3,785 人 97% 满意、94% 用插件；插件注册表 12,384 条、累计下载 1.77 亿 |
| **思源笔记 SiYuan** | 隐私优先、开源的块级双链本地知识库 | 中文 PKM/双链玩家、开源自托管用户、开发者 | 本地免费（可商用）；自备 S3/WebDAV 同步 ¥80 终身（原价 ¥96）；思源云 ¥148/年（原价 ¥192，8 GB） | Win / macOS / Linux / Android / iOS / 鸿蒙 / Docker | GitHub ≈4.79 万 star、3.2k fork；AGPL-3.0；3.9.0 起带 WorkBuddy 官方连接器 |
| **RemNote** | 「笔记即闪卡」+ AI 导师的备考学习平台 | 医学生/法学生/考试导向大学生（英语世界为主） | Free（无限卡、限 3 篇标注 PDF）；Pro $8/月（年付 $96）；Pro+AI $18/月（年付 $216，2 万 AI credits） | Web / Win / macOS / Linux / iOS / Android | 官方口径「100 万+ 学生」；AI 按月 credits 计费 |
| **MarginNote 4/5** | 卡片轴心：PDF 摘录 = 脑图节点 = 闪卡 | 医/法/考研/语言考试深度阅读者、研究者 | 国区：Basic 免费；Pro 永久 ¥88；Pro→Max ¥298；Max 永久 ¥368；Max 年订 ¥88；国际站 Pro 终身 $12.99、Max $16.99/年、Max 终身 $51.99 | 仅 Apple（iPhone / iPad / Mac），iCloud 同步 | App Store 18.8 万评分、4.6 分；10 年迭代 |
| **Anki** | 开源间隔重复闪卡的事实标准 | 医学/语言等记忆刚需人群，全球 | 桌面/Android/Web 免费；AnkiMobile iOS 一次性 $24.99（部分地区 $29.99）；AnkiHub Core $6/月或 $66/年 | Win / macOS / Linux / Android / iOS / Web | 商店口径「1500 万+ 学习者」；医学教育默认工具；2026-02 起由 AnkiHub 团队维护（第三方报道） |

---

## 2. 逐家拆解

### 2.1 Obsidian —— 生态最强，但学习闭环要自己拼

- **定位**：本地纯文本 Markdown 的「可扩展知识库」，官方几乎不预设场景，一切由社区 1.2 万个插件补齐。
- **目标用户**：个人知识管理（PKM）、研究、写作、工程师；学生只是其中一个子群。2026 调查：个人知识管理排第一，主线库多为 1,000–5,000 篇笔记。
- **核心功能**：本地 vault、双链/图谱、Bases 数据库、Canvas、社区插件与主题；Sync（E2EE）与 Publish 为付费增值；2026 新增 CLI 与 Headless Sync；**无内置 AI、无原生 FSRS 闪卡、无原生平板手写**（均靠插件，如 Spaced Repetition 插件、Ink/Excalidraw 插件）。
- **定价**：应用免费且不强制商用授权；Sync Standard $4/月（年付）仅 1 个 vault、1 GB、单文件 5 MB；Sync Plus $8/月 10 GB、单文件 200 MB；学生/教师/非营利 Sync/Publish 享 40% 折扣。
- **宣传话术**：「Free without limits. No sign-up required. No strings attached.」「100% user-supported.」「Your data stays on your device.」
- **市场影响力**：Google Play 670 万安装；2026 调查显示 97% 满意、85% 桌面+移动双端、94% 用社区插件、约 2/5 用户在笔记旁外挂 AI 工具；官方宣布 2027 年将加协作。
- **相对 NoteForge 的软肋**：
  - 「从读到记再到考」没有一体化闭环：闪卡、手写、AI、OCR 都要装插件并自行调教；
  - 用户抱怨集中在编辑器/Markdown 处理、移动端和 Bases；
  - Sync 按用户按月订阅，Standard 单文件 5 MB 对带 PDF 的学习库不够用（升 Plus 要 $8/月）。

### 2.2 思源笔记 SiYuan —— 中文本地优先里最像的对手，但它是「知识管理」不是「学习」

- **定位**：隐私优先、开源（AGPL-3.0）的块级引用本地知识库；最新仓库口号已转向「开源、隐私优先、自托管的知识工作空间，让人与智能体在此协作」。
- **目标用户**：中文双链/PKM 玩家、自托管与开源偏好者、开发者；学生是溢出人群。
- **核心功能**：块级引用/双链、数据库视图与 SQL 嵌入、PDF 标注双链、间隔重复闪卡（支持 Anki 卡包导入、多行闪卡）、Tesseract OCR、加密笔记本、E2EE 同步、局域网同步加速、Docker 自托管、插件集市、接入 OpenAI 兼容接口的 AI（自备 Key）、3.8.11 工作空间级 AI 长期记忆、3.9.0 WorkBuddy 连接器。
- **定价**：本地功能永久免费（商用也免费）；自备存储（S3/WebDAV）一次性 ¥80（原价 ¥96）；思源云 ¥148/年（原价 ¥192，含 8 GB、同步感知、图床、云端收集箱、微信定时提醒）；首次/续订同价终身有效；学生有教育优惠。
- **宣传话术**：「本地永久免费，同步方式由你选」「隐私优先」「让人类与 AI 智能体在此协作」。
- **市场影响力**：GitHub ≈4.79 万 star、3.2k fork；多平台 + Docker + 应用商店分发；中文独立笔记社区里声量靠前。
- **相对 NoteForge 的软肋**：
  - 闪卡只是「顺带能力」，复习界面、每日目标、错题错因、单词本等学习工作流不是重心；
  - 无原生手写与平板笔迹，PDF 上不能写字；
  - 块编辑、SQL、Docker、代码片段偏极客，学生上手成本高；
  - AGPL-3.0 强著佐权，第三方围绕它做商业生态的动力弱。

### 2.3 RemNote —— 最完整的「学 + 考」商业闭环，但贵且闭源云

- **定位**：「笔记里直接做闪卡」的一体化学习平台 + AI 导师（Remy）。
- **目标用户**：医学院、法学院等考试导向大学生（官网信任墙按大学列出）；英语世界为主。
- **核心功能**：大纲笔记内联闪卡、间隔重复、Exam Scheduler、PDF/幻灯片标注（免费限 3 篇）、Image Occlusion、手写文档、AI 卡片/测验/摘要（来自文本、PDF、PPT）、AI Tutor Chat、Mastery Tracking、Lecture Recorder、多端同步、离线模式。
- **定价**：Free（无限笔记与闪卡、无限设备同步，但只给 3 篇标注 PDF、5 个遮挡图、1 个手写文档、250 AI credits）；Pro $8/月（年付 $96）；Pro+AI $18/月（年付 $216，20,000 credits、约 40 小时/月 AI 辅导、前沿模型）；另有一次性 Life-Long Learner（本地 Pro 功能终身 + 5 年服务端功能）。
- **宣传话术**：「All the tools you need for effective learning」「Trusted by over 1 million students」「AI tutor that learns with you」；第三方常概括为「Notion + Anki」。
- **市场影响力**：官方口径 100 万+ 学生；免费层获客强，AI 订阅是主要变现。
- **相对 NoteForge 的软肋**：
  - AI 重度使用被推向 $18/月（¥1,500+/年），且只能买它的 credits；
  - 免费层 3 篇 PDF 的限制正好卡住「把整学期课件搬进来」的用法；
  - 云优先、闭源、无中国本地服务器，中文场景（考研/四六级/英文精读）非其主攻方向；
  - 大纲与制卡语法学习曲线明显。

### 2.4 MarginNote 4/5 —— 深度阅读最强，但锁死 Apple 且被用户吐槽越做越重

- **定位**：给深度阅读者的「卡片轴心」学习工具——一段摘录同时是 PDF 高亮、脑图节点、闪卡。
- **目标用户**：医/法硕/考研/语言考试/研究人员；USMLE、MCAT、LSAT、GRE、IELTS/TOEFL 人群。
- **核心功能**：PDF/EPUB/MP4/MP3 学习集、脑图（10 种分支样式）+ 概念图/卡片墙/条件脑图、留白、手写图层、双文对照、OCR/AI OCR 模板/AI 翻译/AI 拆书/AI 问答/AI 卡片生成、FSRS、Recall 沉浸模式（4.4，高斯模糊主动回忆）、Apple Intelligence 本地提示、iCloud 同步、Zotero/网盘直读。
- **定价（国区 App Store，2026-12-29）**：Basic 免费；Pro 永久解锁 ¥88（MN3 升级 ¥38）；Pro→Max 永久解锁 ¥298；永久解锁 MAX ¥368；MAX 年订阅 ¥88、3 个月 ¥38；均 14 天试用。国际站：Pro 终身 $12.99、Max $16.99/年、Max 终身 $51.99；Max 每月含 500 AI credits（终身版仅前 3 年）。
- **宣传话术**：「一段摘录同时是 PDF 高亮、脑图节点、闪卡——一次记录三处生效」「AI 作助手而不是替代」「10 年迭代，18.8 万 App Store 评分」。
- **市场影响力**：App Store 18.8 万评分、4.6 分；Apple 生态内口碑稳固。
- **相对 NoteForge 的软肋（来自 2026 年 11 月社区真实吐槽）**：
  - 仅 Apple 三端，无 Windows / Android / 网页；
  - iCloud 同步、备份与导出逻辑混乱，「学习集/卡片组/脑图」层级概念让老用户都分不清；
  - 导出到 Anki 图文顺序错乱、挖空/模板兼容差，用户被迫在外部 AI 里重做卡片；
  - MN5 被老用户批评「外表更新、内里臃肿」；
  - AI 按 credits 计费，Apple Intelligence 之外仍要消耗。

### 2.5 Anki（含 AnkiMobile / AnkiHub）—— 记忆算法标准，但「输入侧」空白

- **定位**：开源间隔重复闪卡的事实标准，只做「复习」这一段。
- **目标用户**：医学生、语言学习者等记忆刚需人群；全球 1500 万+ 学习者（商店口径）。
- **核心功能**：卡片/笔记类型、SM-2 与 FSRS 调度、Image Occlusion、免费 AnkiWeb 同步、10 万+ 卡片库、过滤牌组、LaTeX/MathJax、海量插件与卡模板；**无内置 AI（明确选择不做）**、无笔记编辑、无 PDF 阅读与手写。
- **定价**：桌面 / Android / Web 免费；AnkiMobile iOS 一次性 $24.99（法国等地区 €29.99）；AnkiHub Core $6/月或 $66/年（AnKing 卡组等共享更新，2026-10 口径）；2026-02 起由 AnkiHub 团队负责维护（第三方报道）。
- **宣传话术**：「more than 15 million learners worldwide have loved and trusted for over 20 years」「no subscription, no sync fees」「Your purchase directly supports the open-source project」。
- **市场影响力**：医学教育默认工具；共享卡组生态（AnKing 3 万+ 卡）是护城河。
- **相对 NoteForge 的软肋**：界面陈旧、上手陡峭；卡片来源要自己在外部做（浏览器插件、剪藏、MarginNote 导出）；AI 缺位；移动端不支持插件。

---

## 3. 功能对比矩阵

> ✔ 原生具备　◐ 插件/部分支持　✘ 不具备　注：NoteForge 列以 `D:\notebook\README.md` 与 v1.2.0 CHANGELOG 为准。

| 维度 | NoteForge v1.2.0 | Obsidian | 思源 SiYuan | RemNote | MarginNote 4/5 | Anki |
|---|---|---|---|---|---|---|
| 本地优先 / 离线可用 | ✔ SQLite 单库 | ✔ Markdown 文件夹 | ✔ 工作空间 | ◐ 云优先，含离线 | ✔ + iCloud | ✔ |
| 开放存储 / 数据可带走 | ◐ SQLite + 备份校验（非纯文本） | ✔ 纯 Markdown | ✔ Markdown 导出 | ✘ 闭源格式 | ✘ | ✔ 开源，`.apkg` |
| 笔记 + 双链 | ✔ `[[...]]` | ✔ | ✔ 块级双链 | ◐ 引用/标签 | ◐ 脑图/链接 | ✘ |
| PDF 深读 + OCR | ✔ 连续阅读、Win 离线 OCR / Android ML Kit | ◐ 插件 | ◐ 标注 + Tesseract | ◐ 标注，免费限 3 篇 | ✔ 最强（AI OCR、留白、双文对照） | ✘ |
| 平板原生手写 | ✔ Android 原生画布 + 桌面手写 | ✘（插件） | ✘ | ◐ 手写文档 | ✔ iPad + Apple Pencil | ✘ |
| FSRS 间隔重复 | ✔ | ◐ 社区插件 | ✔ | ✔ | ✔ | ✔（FSRS 默认调度器之一） |
| 单词本 / 英文精读 | ✔ v1.2 新增（点词查义、TTS、词表导入） | ✘ | ✘ | ✘ | ◐ 克漏遮挡 | ◐ 靠外部卡组 |
| 课表 / 学期节奏 | ✔ v1.2 课表网格 + .ics/WakeUp 导入 | ✘ | ✘ | ◐ Exam Scheduler | ✘ | ✘ |
| 内置 AI 助教 | ✔ 5 种教学模式 + FTS5 零 Token 召回 | ✘（40% 用户外挂） | ◐ BYO Key | ✔ credits 计费 | ✔ credits 计费 | ✘ |
| 自带 Key / 本地模型 | ✔ DeepSeek/OpenRouter/百炼/硅基流动/Ollama | ◐ 插件 | ✔ OpenAI 兼容 | ✘ 只能买 credits | ◐ Apple Intelligence 本地 | — |
| 外部 Agent / MCP 协作 | ✔ 11 个 MCP 工具 + 任务租约队列 | ◐ 插件 | ◐ API + WorkBuddy 连接器 | ✘ | ✘ | ✘ |
| 跨端同步 | ✔ 局域网配对码 + WebDAV（暂无 E2EE） | ◐ Sync 付费 $4–8/月 或自建 | ◐ ¥80 终身自备存储 / ¥148 年云 | ✔ 免费云同步 | ◐ iCloud | ✔ AnkiWeb 免费 |
| 平台覆盖 | Win / macOS / Linux / Android（**无 iOS**） | 全平台 | 全平台 + 鸿蒙 + Docker | 全平台 + Web | 仅 Apple | 全平台 |

---

## 4. 定位地图与格局判断

```
                 学习闭环完整度（读→记→考→复习）
                            高
                             │
            MarginNote ●     │     ● RemNote（贵，云，英文）
          （Apple 独占）      │     ● NoteForge（本地、BYOK、开源，无 iOS）
                             │
   ──────────────────────────┼──────────────────────────
   闭源 / 云 / 订阅           │           开放 / 本地 / 免费
                             │
                Anki ●       │   ● 思源 SiYuan（考是配角）
              （只做复习）     │   ● Obsidian（生态强，学习靠拼装）
                             │
                            低
```

三条格局判断：

1. **「本地优先 + 完整学习闭环」没有强势在位者**：Obsidian 与思源强在「记」，Anki 强在「忆」，MarginNote 与 RemNote 强在「读→记→忆」但一个锁 Apple、一个锁云和订阅。
2. **AI 的收费范式正在分化**：RemNote / MarginNote 卖 credits，客观抬高了重度用户的年成本（$96–216 年 vs ¥88–368 一次性/年）；Obsidian 干脆不内置 AI，实测约 2/5 用户在外部自配工具，说明「自带 Key 的 AI」需求真实存在。
3. **Android 平板 + Windows 是明确空位**：MarginNote、GoodNotes、Notability 全部只做 Apple；国内安卓平板（华为/小米/荣耀/联想）保有量大、手写笔生态缺软件。NoteForge 目前是唯一同时具备「原生手写 + PDF OCR + FSRS + AI」的本地优先安卓方案。

---

## 5. 差异化机会（按可攻打的竞品软肋）

| # | 机会点 | 对标竞品的软肋 | NoteForge 现有支点 | 要补的短板 |
|---|---|---|---|---|
| 1 | **「不买 AI 会员也能用 AI 的学习库」** | RemNote 重度 AI 需 $18/月；MarginNote AI 按 credits；Obsidian 无内置 AI | 自带 Key（DeepSeek/OpenRouter/百炼/硅基流动/Ollama）+ FTS5 零 Token 召回 + 5 种教学模式 | 卡面要说得直白：AI 订阅 0 加价、本地模型隐私；补 Ollama 一键配置 |
| 2 | **「把 Claude Code / Codex / Gemini CLI 变成你的错题助教」** | 没有任何同品类产品提供任务队列式 MCP 写回闭环 | 11 个 MCP 工具、15 分钟租约防抢单、`save_markdown_note` 带 `原文 P.N` 回跳、截图解题队列 | 对外呈现要产品化：一页 MCP 教程 + 一键自检（已有）+ 视频演示 |
| 3 | **「安卓平板 + Windows 的 MarginNote 替代」** | MarginNote 只做 Apple、iCloud 同步抱怨多、层级复杂、Anki 导出乱序 | Android 原生笔迹画布 + Win 手写 + PDF OCR + FSRS + 原文回跳 | 做出「从 MarginNote 迁入」指南；补 Anki 导出/字幕顺序正确的亮点 |
| 4 | **「数据是你的：MIT 免费、无订阅、不限 PDF 数、不限卡数」** | RemNote 免费限 3 篇 PDF；Obsidian Sync 年付且 Standard 单文件 5 MB；Anki 生态靠 AnkiHub $66/年 | MIT 开源、局域网配对码同步 0 元、WebDAV、备份校验 | 补纯 Markdown 导出/导入与 Anki `.apkg` 互通；E2EE 排期 |
| 5 | **「中文课堂场景：课表 + 英文精读 + 考研」** | RemNote/Anki/MarginNote 英文中心、界面老旧；扇贝等词库 App 不接笔记与 PDF | v1.2 课表网格 + .ics/WakeUp/截图导入、单词本速刷/挖空/默写、点词查义、TTS | 合规前提下引入开源词表（CET-4/6、考研、雅思）一键导入；避免内置版权词库 |

---

## 6. 行动建议

### P0 · 0–30 天：定位、门面、迁移（不写大功能）

1. **敲定一句话定位**（README 首屏 / GitHub About / Release 页统一），三选一做 A/B：
   - A：「能写字的 Anki，自带 AI 的 Obsidian——一个本地优先的跨端学习库」
   - B：「笔记、PDF、手写、闪卡、AI 助教，一个离线库搞定；AI 用你自己的 Key」
   - C：「安卓平板 + Windows 的 MarginNote 替代，数据 100% 在本地」
2. **上线「从竞品迁入」路径**（把迁移成本打到最低）：
   - Anki：`.apkg`/Anki 文本导入（v1.2 已有 Anki 文本解析）+ 导出回 Anki；
   - Obsidian / 思源：递归 Markdown 目录导入（Android 已有，桌面补齐）+ 导出纯 Markdown；
   - MarginNote：PDF + 摘录/卡片导入说明；
   - 每个入口配 30 秒 GIF。
3. **发布一页「诚实对标」**：直接用第 3 节矩阵做 `docs/compare.md` 或落地页，只列差异不贬低对手，明确写出「我们不占优的地方：无 iOS、暂无 E2EE、单人维护」——这是开源项目最便宜的信任背书。
4. **视觉门面补齐**：GitHub Release 附件（Windows 安装包 + Android APK + `noteforge-mcp.exe`）+ 3–5 张真机截图/GIF（安卓平板手写 + 划词 + 查词；桌面分屏 + AI 助教 + MCP 队列）。

### P1 · 30–90 天：补最痛的转化阻碍

5. **iOS 策略二选一**（当前最大转化漏斗缺口）：(a) 明确定位「Windows + Android 专精」并写进首屏；(b) 用 WebDAV 只读/轻量 WebView 出一个 iPadOS 端。拖延不决会让大量 iPad 学生直接流失。
6. **E2EE 绑定设备同步**（LAN 配对码同步可复用）进入 v1.3 roadmap；在 README「已知限制」里保持透明。
7. **词表/内容补齐**：做「一键导入开源词表 + 社区分享模板」，对抗扇贝/百词斩的内容优势；坚持不内置版权词库。
8. **AI 体验打磨**：卡片生成质量（一卡一知识点）、本地 Ollama 一键启动、错题本/学习记录与 AI 联动（v1.2 已有「按学习记录选易忘词做近义词对比」，把它做成首屏引导）。
9. **可验证质量报告**：把 `npm run qa`（pure 91 + smoke 82）与 `cargo test`（62 + 52）结果写进 Release 说明，用证据替代营销。

### P2 · 90–180 天：增长与社区

10. **渠道**：少数派、知乎、B站、酷安、V2EX、GitHub Trending；内容选题围绕竞品关键词——「MarginNote 免费替代（安卓+Win）」「Obsidian 学习流插件替代」「不用买 RemNote AI 会员」「Anki 卡包导入知枢」。
11. **社区**：GitHub Discussions + 一个 QQ群/微信群；征集 Anki 卡模板、复习计划模板，形成轻量 UGC。
12. **指标看板**：周复习天数、7/30 日留存、PDF 导入→首张卡转化率、AI 助教周使用率、MCP 接入数、GitHub star 与 Release 下载量。目标：90 天内把「PDF 导入→首张闪卡」转化做到可观测。

---

## 7. 内容与传播缺口（Content Gap）

| 内容形式 | Obsidian | 思源 | RemNote | MarginNote | Anki | NoteForge（现状） |
|---|---|---|---|---|---|---|
| 官方博客/年度报告 | ✔ 2026 调查 | ◐ 发布日志 | ✔ 博客 | ◐ 社区 | ◐ 手册 | ✘（只有 README/CHANGELOG） |
| 产品对比页 | ✘ | ✘ | ◐ | ✘ | ◐ | ✘ |
| 迁移教程 | ✔ | ✔ | ◐ | ◐ | ✔ | ✘ |
| 视频/图文演示 | ◐ YouTube | ◐ B站 | ✔ | ✔ | ◐ | ✘ |
| 模板/卡组生态 | ✔ 12k 插件 | ✔ 插件集市 | ✔ 共享卡组 | ✔ 学习集分享 | ✔ AnkiWeb/AnkiHub | ◐ MCP 模板 |
| 社区/论坛 | ✔ 论坛 | ✔ 社区 | ✔ 社区 | ✔ 社区 | ✔ 论坛 | ✘ |

结论：NoteForge 功能面已能与 5 家同台比较，但**内容资产几乎为零**，潜在用户无从比较、无从迁移、无从信任。P0 的实质工作是内容与门面，而非新增功能。

---

## 8. 风险与克制

- **单人 vs 团队**：竞品都是团队 + 多年迭代，NoteForge 应只守「PDF/阅读 → 卡片 → 复习 → AI」主链，不追协作、文档表格（Obsidian 2027 才做协作，不要提前卷）。
- **SQLite 单库 vs 纯文本信仰**：Obsidian/思源受众对 Markdown 有执念，必须用「一键导出纯 Markdown」化解，而非说服。
- **无版权词库**：体验必然弱于扇贝/百词斩的「开箱即背」，叙述应是「词库自由 + 词在原文里」。
- **数据时效**：本报告所有价格为 2026-12-29 检索值，竞品有涨价/促销/版本更迭（如 MN5），建议每季度复核一次。

---

## 9. 信息来源

- Obsidian 定价：https://obsidian.md/pricing.html
- Obsidian 2026 调查：https://obsidian.md/blog/state-of-obsidian-2026/ ；解读：https://softwaredevelopment.hu/articles/obsidian-2026-review/ ；https://themacblog.com/mac/state-of-obsidian-2026/
- Obsidian 安装量：http://www.shturl.cc/e74031d9b01bc78b6b45ead2e44aeeb8 （Google Play 统计页转载，2026-12-22）
- Obsidian 插件下载：https://bulletin.kakiyaga.com/sources/Obsidian
- 思源定价：https://b3log.org/siyuan/pricing.html
- 思源仓库/Star：https://opensourcesoftware.ai/projects/siyuan ；https://mygit.top/repository/291438522 ；https://gitee.com/siyuan-note/siyuan
- 思源 App Store：https://apps.apple.com/cn/app/%E6%80%9D%E6%BA%90%E7%AC%94%E8%AE%B0/id1583226508
- RemNote 定价：https://www.remnote.com/pricing ；核对：https://appbreakup.com/apps/remnote ；https://www.exploreai.directory/tools/remnote
- RemNote 用户口径：https://useaitools.me/blog/remnote-review-notes-that-become-flashcards ；https://premedcc.org/store/
- MarginNote 定价（全球）：https://www.marginnote.com/en/pricing/
- MarginNote 国区 App Store 定价与文案：https://apps.apple.com/cn/app/marginnote-4/id1531657269
- MarginNote 社区吐槽：https://bbs.marginnote.com.cn/t/topic/68827/1 ；https://bbs.marginnote.com.cn/t/topic/68756 ；https://bbs.marginnote.com.cn/t/topic/41576 ；https://forum.marginnote.com/t/feedback-on-marginnotes-current-ai-implementation-limitations-suggestions-for-improvement/12097
- Anki 定价与规模：http://www.shturl.cc/1cf5c16633d538dac77fed76a3a65a2f （AnkiMobile App Store 页转载）；https://activerecalling.com/blog/best-flashcard-app-medical-students
- Anki 维护方变化：https://learnclash.com/fr/blog/anki-vs-quizlet
- NoteForge 自身事实：`D:\notebook\README.md`、`D:\notebook\CHANGELOG.md`（v1.2.0，2026-12-29）
