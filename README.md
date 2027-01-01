# 知枢 · NoteForge

<p align="center">
  <strong>手机一拍，0 API 费变成带原题跳链的本地错题本 + FSRS 复习闪卡</strong><br/>
  给「Windows / Linux 电脑 + Android 平板」学习者的本地优先免费学习工作台
</p>

<p align="center">
  <a href="https://github.com/whitegivecraig/NoteForge/releases/latest"><img src="https://img.shields.io/github/v/release/whitegivecraig/NoteForge?label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&color=2563eb" alt="Latest Release"></a>
  <a href="https://github.com/whitegivecraig/NoteForge/releases/latest"><img src="https://img.shields.io/github/downloads/whitegivecraig/NoteForge/total?label=%E6%80%BB%E4%B8%8B%E8%BD%BD&color=16a34a" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Tauri-v2-24C8DB.svg" alt="Tauri v2"></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20Android%20%7C%20Linux-475569" alt="Platforms">
</p>

<p align="center">
  <a href="#-30-秒看懂">⚡ 30 秒看懂</a> ·
  <a href="#-下载与-3-分钟上手">🚀 立即下载</a> ·
  <a href="#-界面预览">🖼️ 界面预览</a> ·
  <a href="#-进阶原理可选">🧠 进阶原理（架构）</a> ·
  <a href="https://github.com/whitegivecraig/NoteForge/discussions">💬 社区讨论</a>
</p>

---

## ⚡ 30 秒看懂

1. **手机拍一道题** — 打开拍题，框掉状态栏和做题软件按钮，点「发给电脑整理」。
2. **电脑自动整理（0 API 费）** — 复用电脑上已有的订阅工具或本机模型，把题目变成：
   - 一篇带 `[[doc:id#page]]` **原题跳链**的本地错题笔记；
   - 自动生成的 **FSRS 复习闪卡**，按记忆曲线排进每日复习队列。
3. **回来只做一件事：复习** — 首页「今日」看看到期闪卡和错题，点一下就能跳回原题那一页。

> 不想连电脑也能用：填一枚通用视觉 API Key 即可 1 分钟开箱；或者纯本地 / 免费网页 AI，零配置零费用。
> 所有数据都保存在本机（SQLite 单库 + 本地附件），不订阅、不上传、不锁账号。

![知枢首页驾驶舱：课表、今日时间线、DDL、专注计时器与课程空间](docs/assets/01-home-cockpit.png)

---

## 💡 为什么做知枢？

很多学生和自学者的日常都很割裂：
- **平板看 PDF 手写**（MarginNote 只绑苹果，安卓平板很难找同级闭环）；
- **电脑记公式笔记**（Obsidian / 思源好用，但和 PDF 原页回跳、错题重刷、FSRS 闪卡得自己折腾插件）；
- **AI 问完就忘**（在网页里问懂了一道题，关掉标签页知识不会沉淀成笔记和复习卡）。

知枢直接把这 4 个环节打通成一条闭环：

1. **读与写在一起**：电脑分屏阅读 PDF / 安卓平板原生压感手写，框选一道错题或知识点，一键带原题锚点存为笔记、收入错题本、生成 FSRS 闪卡。
2. **刷题与背诵在一起**：内置 **FSRS 间隔重复**、**错题重刷台**（默认遮盖解析重做 → 1–4 评分联动记忆曲线）、**自动聚合课程知识地图**与 **独立单词本 + 外语精读点词即查**（英语 / 日语 / 俄语 / 德语）。
3. **0 API 费也能用 AI**：支持自带 DeepSeek / OpenRouter / 阿里百炼 / 硅基流动 / 本机 Ollama，也支持 **0 API 费免费网页 AI 双通道**与 **AI 费曼考官**。
4. **把电脑算力接进学习库**：在平板把难题拍下来发给电脑整理，电脑或云端的 AI 工具自动看原题、写回分步解析、原题回跳链接和 FSRS 闪卡（桌面端可开启队列自动触发器：新任务一到就自动唤起已绑定的工具，无需每次手动发起）。

---

## 🖼️ 界面预览

| PDF 分屏阅读 + 手写批注 + KaTeX 笔记 | 课程知识地图（自动聚合薄弱点 + 原文回跳） |
| :---: | :---: |
| ![PDF 分屏阅读与笔记](docs/assets/02-pdf-split-notes.png) | ![课程知识地图](docs/assets/03-knowledge-map.png) |
| **错题重刷台（遮盖解析重做 + 联动 FSRS）** | **AI 费曼考官（自带模型 / 0 费网页 AI 双通道）** |
| ![错题重刷台](docs/assets/04-mistake-practice.png) | ![AI 费曼考官](docs/assets/05-feynman-examiner.png) |
| **电脑整理队列（多任务异步写回）** | **外语精读与独立单词本（离线词典秒查）** |
| ![电脑整理队列](docs/assets/06-harness-mcp-hub.png) | ![英文精读点词查词](docs/assets/07-english-reading.png) |

<details>
<summary>🌙 查看暗黑模式预览（FSRS 数学闪卡工作区）</summary>

![暗黑模式 FSRS 闪卡](docs/assets/08-flashcards-dark.png)

</details>

---

## 🚀 下载与 3 分钟上手

前往 **[GitHub Releases 最新版本](https://github.com/whitegivecraig/NoteForge/releases/latest)** 按你的设备直接下载（均为 GitHub Actions 公开自动构建，附完整 `SHA256SUMS` 校验）：

| 设备 / 用途 | 推荐下载文件 | 体积参考（v2.4.1） | 说明 |
| :--- | :--- | :--- | :--- |
| **Windows 10/11（推荐）** | `NoteForge_*_x64-setup.exe` | ~6.8 MB | NSIS 安装包（同目录自带整理工具 `noteforge-mcp.exe`） |
| **Android 平板 / 手机** | `NoteForge_*_android_app-universal-release.apk` | ~17.1 MB | 原生 Kotlin 压感手写、原生 PDF 划词 + ML Kit 中文离线识别 |
| **Linux 桌面端（推荐）** | `NoteForge_*_amd64.deb`（首选，靠发行版自带 WebKit 运行时） | ~8.7 MB | 如精简系统中文变方块，安装 `fonts-noto-cjk` / `fonts-noto-color-emoji` 即可 |
| **Linux 桌面端（免装环境备用）** | `NoteForge_*_amd64.AppImage` | ~83.3 MB | 内含完整 WebKitGTK + GTK 运行时（解包约 260 MB），所以体积大；系统没装 WebKit 时用这个 |
| **Linux 云端无头整理服务** | `noteforge-mcp-*-linux-x86_64.tar.gz` | ~1.2 MB | 零 GUI 依赖，可内置 24/7 云端同步 Hub |

> **关于安装提示的坦诚说明**：
> - **Windows**：个人开源项目暂未购买商业代码签名证书，首次运行可能弹出 SmartScreen「Windows 已保护你的电脑」——点击 **「更多信息」→「仍要运行」** 即可（也可对照 Release 页的 `SHA256SUMS.txt` 或源码自行构建）。
> - **Android**：直接下载 APK 侧载安装，系统允许「安装未知来源应用」即可；默认不申请通讯录/定位等无关权限。Android 17（API 37）起首次使用「搜索电脑 / 局域网直连同步」时会弹出系统「本地网络 / 附近设备」权限请求，允许后才能发现电脑并同步。

### 3 步快速开始（免配 API Key、免建服务器）

1. **10 秒一键开局**：首次打开空库直接选择场景模板（**考研冲刺 / 本科理工 / 语言备考**），自动生成课程框架与示例结构，无需从零折腾。
2. **拍一道题试试**：手机 / 平板打开拍题，框好题目点「发给电脑整理」；或者在电脑课程「阅读 · 手写」里导入一份 PDF，划词/框选一键存笔记或「收入错题本」。
3. **跨设备同步（可选）**：在电脑与平板均打开「同步中心」→ 选择 **局域网直连（6 位配对码，可扫二维码一键配对，连不上可点「一键自检」）** 或配置 **WebDAV**。

---

## ✨ 完整功能一览

- **本地优先、数据 100% 归自己**：单文件 `SQLite + FTS5` 全库中英文秒搜；每次编辑自动快照支持版本回滚；内置回收站、校验备份/恢复与系统密钥托管。
- **首页个人学习驾驶舱**：课表导入（`.ics` / WakeUp / CSV / 网页 / AI 识图）+ 今日时间线 + 临近 DDL + 课程绑定专注番茄钟 + 0 元本地算法「学习周报 & 考前 7 天冲刺排程」。
- **PDF 阅读、手写与离线识别**：
  - 桌面端支持横竖混排 PDF 适配、分屏三合一侧栏（笔记 / AI 助教 / 闪卡）、Windows 离线文字识别。
  - Android 端原生 `NativeInkActivity` + `InkCanvasView` 硬件加速无限画布（压感曲线、防误触、侧键校准、长按框选截图直发笔记或电脑整理）+ 原生 PDF 划词（`PdfTextLayer` 直选 PDF 文字层，高亮 / 摘录 / 收错题 / 问 AI）+ ML Kit 中文离线识别。
- **笔记、错题本与 FSRS 闪卡**：Markdown + KaTeX 数学公式 + `==挖空==` 背诵 + `[[双向链接]]`；编辑关联笔记/错题时可 **0 费本地同步更新闪卡内容并完整保留 FSRS 复习进度**；支持导出/打印「纯题干卷（带留白）」与「答案解析卷」。
- **知识地图 & AI 费曼考官**：自动聚合课程薄弱点生成图谱与盲区矩阵；角色反转由你讲给 AI 听，AI 追问找漏洞并一键生成补漏闪卡。
- **独立单词本 & 外语精读**：支持英语 / 日语 / 俄语 / 德语学习语种；导入 JSON / CSV / Anki 词表（单次最高 20,000 词）、导入开源离线词典（如 ECDICT）、PDF/免费外刊 RSS 直接精读、点击查词、听写标错与写作批改。
- **内置「学习 Web」空间**：集中管理网课（B 站 / MOOC / 学堂在线 / MIT OCW）、网盘与学术站点，支持一键截屏入错题/笔记、网页正文剪藏与 PDF 下载自动进书架。
- **AI 学习助教**：全平台纯 Rust `attohttpc + rustls` 流式传输（支持折叠 `reasoning_content`、后台继续生成），内置 DeepSeek / OpenRouter / 阿里百炼 / 硅基流动 / 本地或局域网 Ollama 预设与 FTS5 零 Token 本地 RAG。

---

## 🧠 进阶原理（可选）

> 普通使用完全不需要看这一节。这里说明「手机一拍，电脑整理」背后的实现，方便想接入自己的 AI 工具或云端常驻的人参考。

知枢在默认学习模式下已经隐藏了底层技术词；如果你想让自己的 AI 工具直接读写本地学习库，可以打开 **设置 → 偏好 → 开发者视图（Developer 模式）**，或者在桌面端「待整理 → 连接电脑」里走图形化一键连接向导（自动探测 Claude Code / Cursor / Gemini CLI / Codex CLI / WorkBuddy 等配置，安全合并并自动自检）。

### 接入外部 MCP 工具（Developer 模式）

知枢开源提供独立 `noteforge-mcp`（**stdio JSON-RPC**）与应用内 **Streamable HTTP** 服务，让外部 AI Coding Agent 直接读写你的本地学习库（共 **15 个 MCP 工具**，含 15 分钟原子任务租约与原页截图渲染）：

- **方式一：本地 stdio**（Windows 安装包同目录已自带 `noteforge-mcp.exe`，数据目录默认 `%APPDATA%\com.noteforge.zhishu`）

```json
{
  "mcpServers": {
    "noteforge": {
      "type": "stdio",
      "command": "C:\\Users\\<你>\\AppData\\Local\\NoteForge\\noteforge-mcp.exe",
      "args": [],
      "env": {
        "NOTEFORGE_DATA_DIR": "C:\\Users\\<你>\\AppData\\Roaming\\com.noteforge.zhishu"
      }
    }
  }
}
```

- **方式二：Streamable HTTP（局域网 / 远程 / 手机平板协同）**：在知枢桌面端 Developer 模式「待整理 → 连接电脑」一键开启 `http://<IP>:8766/mcp` + Bearer Token，支持只读 Token、审计日志与每 IP 限流，可直接复制给外部工具并点「一键自检 MCP」。
- **进阶部署指南**：
  - 接入 **Gemini 网页版（Remote HTTPS MCP）**：[docs/mcp-gemini-web.md](docs/mcp-gemini-web.md)
  - **Linux 云服务器 24/7 无头 MCP + 自有同步 Hub**（Docker / systemd / Nginx）：[docs/deploy-linux-mcp.md](docs/deploy-linux-mcp.md)

<details>
<summary>📋 查看全部 MCP 工具列表与 CLI 一行接入命令</summary>

**提供工具**：`list_bookshelf`、`get_course_context`、`search_notes`、`read_note`、`get_learning_digest`、`get_pending_study_tasks`、`claim_study_task`、`render_pdf_page`、`save_markdown_note`（`create` / `append` / `replace`）、`create_flashcards`、`complete_study_task`、`fail_study_task`、`get_mistakes`、`list_due_flashcards`、`create_deadline`。

```bash
# Claude Code (stdio)
claude mcp add noteforge --env NOTEFORGE_DATA_DIR="%APPDATA%\\com.noteforge.zhishu" -- "C:\\Path\\To\\noteforge-mcp.exe"

# Claude Code (Streamable HTTP)
claude mcp add --transport http noteforge http://127.0.0.1:8766/mcp --header "Authorization: Bearer <token>"
```

</details>

---

## 🛠️ 本地开发与构建

<details>
<summary>展开查看技术栈、目录结构与从源码构建命令</summary>

### 技术栈与目录结构
- **前端**：React 19 + TypeScript + Tailwind CSS + Vite + KaTeX + PDF.js
- **后端**：Rust + Tauri v2 + SQLite (`rusqlite` + FTS5) + `attohttpc` (`rustls`)
- **移动端原生壳**：Android Kotlin（`NativeInkActivity` / `InkCanvasView` / `PdfTextLayer` / `StudyWebActivity` + ML Kit OCR）

```text
.
├── src/                        # React 19 + TypeScript + Tailwind 前端
├── src-tauri/                  # Rust + Tauri v2 后端与 Android Kotlin 原生壳
│   ├── migrations/             # SQLite Schema 迁移（0001 ~ 0018）
│   ├── src/bin/noteforge-mcp.rs# 独立 MCP 服务入口（支持 --no-default-features 无头构建）
│   └── gen/android/            # Android Kotlin 原生手写与学习 Web 壳
├── deploy/linux/               # Dockerfile / docker-compose / systemd 部署模板
├── qa/                         # 纯函数单测（pure.mjs）+ 无头浏览器冒烟（smoke.mjs）
├── scripts/                    # 许可证审计、版本号同步、Android 瘦身构建脚本
└── docs/                       # 路线图、已知问题、Linux 部署与 MCP 接入文档
```

### 环境要求与常用命令
- **Node.js** `>= 22`、**Rust** `>= 1.89`、Windows 需 VS C++ Build Tools + WebView2；Android 构建需 JDK 17+ / SDK / NDK 与 `aarch64-linux-android` target。

```bash
# 安装依赖 & 启动桌面开发模式
npm ci
npm run tauri dev

# 质量检查（前端类型 + 构建 + 纯函数单测 + 无头冒烟 + Rust 测试 + 许可证审计）
npm run qa
cargo test --manifest-path src-tauri/Cargo.toml
npm run check:licenses

# 打包桌面端（不要直接对主程序跑 cargo build --release，避免缺失 custom-protocol）
npx tauri build

# 编译 Linux 零 GUI 依赖无头 MCP 二进制
cargo build --manifest-path src-tauri/Cargo.toml --release --no-default-features --bin noteforge-mcp
```

</details>

---

## ⚠️ 当前已知限制（坦诚说明）

- **手写层跨端编辑**：Android 原生画布笔迹（`noteforge_ink/*.json`）与桌面 WebView 手写批注（SQLite `annotations`）现已支持双向同步、互看与互相擦除；平板侧查看桌面手写层以同步回传的渲染图叠加展示。
- **桌面端离线 OCR 范围**：桌面端本地离线 OCR 目前依赖 Windows WinRT OCR（`Windows.Media.Ocr`）；Android 端已内置 ML Kit 中文离线 OCR；Linux 桌面扫描版 PDF 可配合视觉模型或电脑整理解题。
- **签名证书**：Windows 安装包与 Android APK 目前未购买商业签名证书（APK 使用仓库构建签名），均提供 GitHub Actions 公开构建记录与 SHA-256 校验文件。
- **安全策略**：桌面端 `tauri.conf.json` 自 v2.1.1 起已收紧为白名单 CSP（`script-src 'self'` 且不含 `unsafe-eval`、`object-src 'none'`、`base-uri 'self'`，pdf.js 关闭 `isEvalSupported` 走解释器路径）；为兼容本地 KaTeX / PDF Worker 与用户自配的模型接口、WebDAV，`style-src` 仍保留 `'unsafe-inline'`，`connect-src` 放行 `http(s):` / `ws(s):`。
- **局域网直连传输**：电脑端内置的局域网同步服务走明文 HTTP（同一 Wi-Fi 下可被抓包），仅建议在家庭 / 个人可信网络开启；跨公网请使用 WebDAV 或 HTTPS 反向代理。

更多规划与问题追踪请见 [docs/roadmap.md](docs/roadmap.md)、[docs/known-issues.md](docs/known-issues.md) 与 [CHANGELOG.md](CHANGELOG.md)。

---

## 💬 反馈、讨论与开源协议

- 遇到 Bug 或有想要的学习场景？欢迎直接提 **[Issue](https://github.com/whitegivecraig/NoteForge/issues/new/choose)** 或在 **[Discussions](https://github.com/whitegivecraig/NoteForge/discussions)** 分享你的学习流！
- 本项目基于 **[MIT License](LICENSE)** 开源（前端依赖均为宽松协议，Rust 后端含少量未修改的 MPL-2.0 上游库，由 `npm run check:licenses` 全量审计追踪，不影响 MIT 分发与使用）。
