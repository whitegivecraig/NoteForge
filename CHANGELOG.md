# 更新日志

本项目版本号遵循保守递增原则：只修问题/体验打磨升补丁位，新能力落地才升次版本号。版本规划见 `docs/roadmap.md`。

## v2.4.1（2027-01-01）— 错题「暂不选」错因与 PDF 误映射省略号修复（补丁版）

- **「收错题 → 暂不选」不再被写成「错因：概念不清」**：`src/lib/mistake.ts` 新增 `normalizeMistakeReason()`（空白或「暂不选」统一返回空串，其余 `trim`），`buildMistakeNoteDraft()` 空错因时不生成 `错因：…` 标签；`src/hooks/useAndroidNativeBridge.ts` 的 Android 框选截图与学习 Web 网课截图两处收错题、`src/components/DocumentReader.tsx` 的框选截图与划词收错题、`src/components/WebHubPanel.tsx` 的网课截图收错题均改用该函数，删除原来的 `|| MISTAKE_REASONS[0]` 回退；Toast 在无错因时不再拼「（错因：…）」。
- **PDF 误映射省略号归一化**：`src/lib/pdfText.ts` 的 `CHAR_REPLACEMENTS` 新增 `U+1001BA → …`（保留既有 `U+A3AC → ，`），`sanitizePdfText` 改为先替换已知映射、再丢弃未知 PUA/控制字符（否则 `U+1001BA` 会先被丢弃）；`buildPdfCleanText` 同样在丢弃判断前查映射并落图，摘录/错题/高亮/页内查找不再把省略号丢成方框或截断。
- **测试**：`qa/pure/v1_core.mjs` 新增 2 条 v2.4.1 断言（PDF 清洗私有区逗号与省略号、错因规范化与无错因草稿不生成标签）；`qa/pure/env.mjs` 导出 `normalizeMistakeReason`。
- **校验**：`npx tsc -p tsconfig.json --noEmit` 0 错；`npm run qa` pure **182/182**（原 180/180 + 新增 2 条）、smoke **207/207**；`cargo test --offline` **73** 单测 + **68** 集成（1 ignored）；`npm run check:licenses` 通过；`cargo check --offline` 同步刷新 `src-tauri/Cargo.lock` 版本为 2.4.1。
- **范围说明**：仅修复体验走查中仍适用于当前 `main` 的两处问题（错因兜底、PDF 误映射省略号）；2.5 原生 PDF 划词专属问题（单指翻页、PdfBox 回退行尾丢字、文字层 LRU 驱逐等）不在本补丁范围。
- **发布结果（2027-01-01）**：已推送 `main`（`ce301ab`）与注释 tag `v2.4.1`，CI 与 Release Windows / Linux / Android 三条流水线全绿；GitHub Release 已发布 <https://github.com/whitegivecraig/NoteForge/releases/tag/v2.4.1>，正文首行 `<!-- noteforge:policy=notice -->`（提醒更新），中文标题与正文由 `gh release edit --notes-file` 覆盖。
- **产物**（均由 `v2.4.1` tag 的 GitHub Actions 从公开源码构建，SHA-256 见 Release 附件 `SHA256SUMS*.txt`）：Windows `NoteForge_2.4.1_x64-setup.exe`（6.8 MB，`b8bf19349bd8931651509d7df186e578e39d3cbd2a0810b8498a4e9cffda4105`）、`NoteForge_2.4.1_x64_en-US.msi`（8.5 MB，`87344bc846e9d6008dcbb62640570d11471ab6836246bbdd3728e1870c78f207`）、`noteforge-mcp.exe`（2.7 MB，`bb5828f0bd2a1cc9f0c35c70b03259918f86aa736ce3a44a4b0eeaa0e0ff75a0`）；Linux `NoteForge_2.4.1_amd64.deb`（8.7 MB，`7627f5a0458abb49d4694149730b15b141cae56c36982805c0543343cd70fa79`）、`NoteForge_2.4.1_amd64.AppImage`（83.3 MB，`bf4a01eb8c4318cae42ce6ddd2982f7b05eb58f75b36fb031498c7647ebe8d2a`）、`noteforge-mcp-2.4.1-linux-x86_64.tar.gz`（1.2 MB，`fd48359fb56c85dc2ec6a6ffdd5a14a1a134cb1d57279309c76af97df9afb30d`）；Android `NoteForge_2.4.1_android_app-universal-release.apk`（17.1 MB / 17,920,201 字节，`b46cf05fcddb719bb0815632909dd40ed970a522ef60b289ece86b3effcf09c5`）。

## v2.4.0（2027-01-01）— 体验收口：精读同步、同步加固、词书打磨与阅读器三项收口（次版本）

- **英文精读跨端同步（schema v12）**：新增 `reading_articles` / `reading_translations` 落库并接入 `sync-v2` 与 `SyncBundle`，电脑端 AI 译文缓存可同步到手机 / 平板复用；补齐 RSS 与网页剪藏封面。
- **同步引擎加固（schema v13–v15）**：Harness 任务软删墓碑防止同步复活已删任务；`sync_peer_bases.base_hlc` 单调推进；冲突中心支持「忽略 / 全部忽略（保留当前）」。
- **单词本、知识地图与词书体验**：单词本与学科闪卡统计口径分离、词性分行释义、掌握度与词频分档；内置 CET4 / CET6 / 考研本地词书数据与导入；知识地图过滤空教材；课程 / 阅读器自动同步提示静默降噪。
- **阅读器收口**：`PdfPageItem` 视口窗口双向回收 + `pdfRenderQueue` 渲染并发限制 + `min(dpr, 2)` 高清渲染 + `React.memo`；`DocumentReader` 手写笔栏悬浮覆盖与 `ResizeObserver` 160ms 防抖，修复切「划词↔手写」及缩窗卡顿；Android `largeHeap` + `InkCanvasView` 局部视口高清切片渲染；原生手写 ↔ 划词取消 Activity 切换动画、强制落页契约与划词页直回原生手写；笔盒面板与自定义笔参数 / 图标。
- **英文精读 · RSS 预置源精简为 4 个**：移除国内默认不可达的 Phys.org，内置源现为 ScienceDaily / Aeon / GitHub Blog / arXiv CS.AI 4 个；旧内置源 ID `phys-org` 列入 `RETIRED_BUILTIN_RSS_IDS` 自动迁移清理（v2.0.0 条目中「内置 5 个…Phys.org」的表述以本条为准）。
- **每日目标与用户状态跨端同步（schema v16–v17）**：`0016_sync_study_goals.sql` 新增 `study_goals`（单词本每日词量 / 闪卡每日目标）；`0017_sync_user_state.sql` 新增通用 `sync_kv`（课表、专注记录、高频生词、自定义 RSS 源、学习 Web 书签、笔盒预设、文档书签、阅读进度、上次阅读教材），并把 AI 对话（`ai_conversations` / `ai_messages`）与笔记版本历史（`note_revisions`）纳入变更捕获。前端 `studyGoalSync.ts` / `userStateSync.ts` 接入 sync-v2，合并纯函数独立到 `userStateMerge.ts`（结果与参数顺序无关、幂等）；Android 原生手写页的笔盒 / 书签 / 当前页码经 `MainActivity` 桥接带时间戳与 SharedPreferences 双向对齐。
- **Android 完整备份 SAF 导入 / 导出**：`androidBackup.ts` + `MainActivity.kt` 通过系统文件选择器实现「从文件夹恢复… / 从压缩包恢复… / 导出完整备份到…」（原生侧流式拷贝 / 打包 `.zip`，不经过 WebView IPC；导入后沿用 `verify_backup` / `restore_backup` 校验与恢复流程）。
- **体验复验（r2）缺陷修复**：① 单词本「词单速览」点到不在今日队列的词不再死胡同——`WordbookPanel` 全量词卡兜底显示，顶部提示「词单速览 · 不在今日队列」，兜底分支渲染可点的「再来一轮」；② 书签删除不再被同步「复活」——书签按页合并并写删除墓碑 `deletedAt`（重收藏晚于删除则存活，旧版纯 `[]` 按时间戳判显式清空）；③ 高频生词（`word-encounters`）合并输出规范化（`sources` 去重排序、key 排序、超量裁剪），`focus-sessions` 同 id 冲突取确定性结果，两端一次交换即收敛；④ Harness 任务删除二次确认不再 2.6 秒自动取消；⑤ 同步中心「共 N 条日志」改显示 `sync_changes` 实际行数（`SyncStatusView.changes_total`）；⑥ dev 模式 `/favicon.ico` 404：新增 `public/favicon.svg` 并在 `index.html` 声明。
- **校验**：`npx tsc -p tsconfig.json --noEmit` 0 错；`npm run qa` pure **180/180**（新增 `v24_user_state_merge.mjs` 11 条）、smoke **207/207**（新增 `v24_android_backup.mjs` 与单词本速览回归）；`cargo test --offline` **73** 单测 + **68** 集成（1 ignored）；`npm run check:licenses` 通过；`v2.4.0` tag 的 CI（frontend-qa + rust-tests）与 Release Windows / Linux / Android 三条发布流水线全绿。
- **产物**（均由 `v2.4.0` tag 的 GitHub Actions 从公开源码构建，SHA-256 见 Release 附件 `SHA256SUMS*.txt`）：Windows `NoteForge_2.4.0_x64-setup.exe`（6.8 MB，`e244ea21403fe92dd8a2c61802c4657eff3a36fc268462519c1037d2a592992f`）、`NoteForge_2.4.0_x64_en-US.msi`（8.5 MB，`235433ea66ef92f1fdb6d33aec375847b0006f80112722d3c6fda96da9ebf5ac`）、`noteforge-mcp.exe`（2.7 MB，`ad8864acae6def8609fab6b7636d80327678812d17707cb12c4102caf38a939e`）；Linux `NoteForge_2.4.0_amd64.deb`（8.7 MB，`17ba7baa106bff2412d934cea90f85575d05149029e78b6367c6bd02353dafc5`）、`NoteForge_2.4.0_amd64.AppImage`（83.3 MB，`deba16fd13dfae990a49b771c664e9a0b3fc3b779c758b4ff57b734ba0e7a161`）、`noteforge-mcp-2.4.0-linux-x86_64.tar.gz`（1.2 MB，`01f65b9ef5bd66c5febae02e0841a84492a790a4af19f5f1e61bb4c0695b560f`）；Android `NoteForge_2.4.0_android_app-universal-release.apk`（17.1 MB / 17,920,241 字节，`2876d1172f732434e8068fea4bdfaef1fdc279d299b9e2903b2b7b2936e19f48`）。
- **已知边界**：标量型同步数据（`study_goals` 每日目标、非合并型 `sync_kv`）按更新时间静默 LWW 覆盖、不进冲突中心，列表型数据（专注记录 / 高频生词 / 书签）才有合并逻辑；本轮 r2 修复与 v16/v17 原生桥接以纯函数单测、headless smoke 与 Rust 单测 / 集成测试验证，未做真机双设备复测。

## v2.3.0（2026-12-31）— 手机版「同源 APK 口袋精简模式」+ 三端统一版本线（次版本）

- **三端统一 2.3.0**：Android 先以 `android-v2.3.0` 单独发布手机版（CI 正式签名 + R8，`NoteForge_2.3.0_android_app-universal-release.apk` **16.8 MB**，SHA-256 `f3dff13dbb204e88da66a8fcd801e35b79c0d1d671bf411dc48afa36c48434f6`）；随后运行 `node scripts/sync-version.mjs --target windows 2.3.0` 把桌面端版本号升到 2.3.0（`package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json`），以统一 `v2.3.0` tag 在同一发布页发出 Windows MSI / NSIS / `noteforge-mcp.exe`、Linux `.deb` / `.AppImage` / 无头 MCP tarball 与 Android APK —— 桌面端功能与 v2.2.0 一致（共享同一份主线源码，仅随统一版本线重建）。
- **仅文字同步开关（Android 局域网 / 云端 Hub `syncNativeAll`）**：`src/lib/webdavSync.ts` 的 `syncNativeAll` 增第 5 参 `syncAttachments`，同步前读 WebDAV 设置里的 `syncAttachments`（读取失败按开启兜底）；`MainActivity.kt` 关闭时整段跳过书籍/附件并回传 `skippedDocs`；`src/lib/format.ts` 新增 `describeLanSyncDocs` 产出「仅同步文字（本次跳过书籍/附件 N 本…）」回执；设置 → 同步的 Android 局域网客户端区块新增「同步 PDF / 图片附件」开关（`lan-sync-attachments`），与 WebDAV 开关共用同一设置。
- **`isPhoneLayout`（`< 640px`）手机布局**：新增 `PhoneTabBar.tsx` 底部单手 Tab 栏（今日 / 复习 / 单词 / 拍题 / 我的，`phone-tab-bar`）；`App.tsx` 手机端自动退出分屏、由底栏接管五个入口，`FocusTimerDock` 与 `Toast` 上移避开底栏；`TopBar.tsx` 「更多」菜单隐藏分屏项；`KnowledgeMapPanel.tsx` 手机端强制知识树视图、关系图谱位替换为「关系图谱（大屏可用）」；`DocumentReader.tsx` / `HandwritingCanvas.tsx` 手机端 PDF 手写工具栏默认收起，左下角「笔栏 / 收起笔栏」切换（`reader-ink-rail-toggle`）。
- **拍题直投云端 MCP 队列**：`MainActivity.kt` 新增 `pickQuestionImage(source)`（FileProvider + `ACTION_IMAGE_CAPTURE` / `ACTION_GET_CONTENT`，最长边压到 1600 存 `clips/clip-question-<ts>.png`，回调 JS），`AndroidManifest.xml` `<queries>` 补 `IMAGE_CAPTURE` / `GET_CONTENT(image/*)`；新增 `src/lib/phoneCapture.ts` 与 `src/components/PhoneCapturePanel.tsx`：拍题/选图 → 离线 OCR 自动回填题面 → 选归属课程 → `createHarnessTask`（带截图路径）→ `runHarnessRelaySyncNow()` 立刻中继 → toast 回报（已直投 / 未配置通道已入待整理队列 / 失败稍后重试）。
- **真机实装补齐（360dp 窄屏）**：`TodayBar.tsx` 今日反馈卡文案改独占一行（`order-2/3` + `basis-full sm:basis-auto`）；`NotePanel.tsx` 笔记与知识卡标题行改可换行（`flex-wrap` + 标题块 `flex-1 basis-[13rem]`），修复 347px 宽真机上标题与文案被挤成竖排的问题；`SettingsModal.tsx` 手机端设置分组页签（同步 / 备份与导出 / 数据与回收站 / 偏好）改为居中排布（`mx-auto`），桌面 `lg:` 竖排侧栏不变。
- **Android 桌面图标换成 NoteForge LOGO（与 EXE 同源 `src-tauri/icons/icon.png`）**：此前 APK 用的是 Tauri 模板默认图标；现由桌面图标生成 `res/mipmap-{mdpi…xxxhdpi}/ic_launcher.png`（48–192px）、`ic_launcher_round.png`（圆形裁切）、`ic_launcher_foreground.png`（自适应前景 108dp 画布 108–432px），新增 `mipmap-anydpi-v26/ic_launcher.xml` / `ic_launcher_round.xml` 自适应图标（背景色 `#142A4B` 写入 `values/ic_launcher_background.xml`），清单补 `android:roundIcon`，并删除模板遗留的 `drawable/ic_launcher_background.xml`、`drawable-v24/ic_launcher_foreground.xml`；`src-tauri/icons/android/` 同步更新。
- **校验**：`npx tsc -p tsconfig.json --noEmit` 0 错；`qa/pure` **147/147**（新增 `v23.mjs` 7 条）；`qa/smoke` **196/196**（新增 `v23_phone.mjs` 390×844 底栏与断点断言）；`scripts/build-android-slim.ps1` 产出 arm64 release APK **16.81 MB**；vivo V2527A（Android 17，1216×2640 / 560dpi）真机实装走查：底栏 5 Tab 切换、拍题→系统相机→离线 OCR→「已加入待整理队列」toast + 更多角标 1、设置→同步「仅文字同步」开关联动 WebDAV 标题、知识地图隐藏关系图谱、设置分组页签居中、今日反馈 / 笔记与知识卡窄屏不再竖排；CI 发布 APK（正式签名 universal release）**16.8 MB**（17,619,229 字节）；三端统一 `v2.3.0` 发布页含 Windows / Linux / Android 全部资产。

## v2.2.0（2026-12-31）— Linux 桌面版首发：毛玻璃按引擎版本判定 + 字体兜底（次版本）

- **毛玻璃改为按 WebKitGTK 运行时版本判定（`src-tauri/src/commands/system.rs`、`src-tauri/src/lib.rs`、`src/lib/visualEffects.ts`、`src/main.tsx`）**：
  - 新增 Tauri 命令 `webview_engine_version()`，Linux 侧 `#[link(name = "webkit2gtk-4.1")] extern "C"` 直接读 `webkit_get_major/minor/micro_version()`，**不新增任何 crate**；非 Linux 平台返回 `None`。
  - 此前的判定按 UA 猜「Linux → 一律兜底」，会把 2.52+ 真能糊的引擎误降级：WSLg（webkit2gtk **2.52.6**）实测弹层背景真模糊（像素渐变锐度 1.99 / meanRGB 146.4,151.2,157.9），强制兜底时为 10.19 / 100.0,108.0,121.2；云主机 2.50.4 则确实不绘制。
  - 新判定链：`localStorage 覆盖开关 > 引擎自报不支持 > Android/非 Linux 直接 on > Linux 比版本（≥2.52.0 → on，<2.52 或拿不到版本 → off）`；`main.tsx` 首帧先按保守值落地，`invoke("webview_engine_version")` 返回后二次应用，老引擎首帧不会出现半糊状态。
  - 调试覆盖：`localStorage['noteforge:backdrop-blur'] = 'on' | 'off'`，清空即回到自动判定。
- **emoji / 中文字体兜底（`tailwind.config.js`）**：`sans` 字体栈尾部补 `"Segoe UI Emoji" / "Noto Color Emoji" / "Apple Color Emoji"`。根因是 Linux（尤其 WSL 最小安装）`fc-list` 里**没有任何彩色 emoji 字体**（119 个字体 0 个 emoji），应用本身渲染正常；装 `fonts-noto-color-emoji` 后知识地图 chips（🔴🟡🟢📘）立即彩色。Linux 侧同时建议装 `fonts-noto-cjk` 保证中文字形完整。
- **跨平台测试修复（`src-tauri/src/offline_dict.rs`）**：`offline_dict_path_is_isolated_from_main_db` 原先用 Windows 路径字面量，Linux 上 `Path::parent()` 返回空导致失败；改为 `cfg!(windows)` 分支构造 `PathBuf` 并断言 `file_name` / `parent` 关系，双端通过。
- **Linux 桌面版实机验收（WSLg · Ubuntu 26.04.1 · kernel 6.18 · webkit2gtk 2.52.6）**：GUI 全流程点选核对（首页 / 课程书架 / 笔记 / 知识地图 / 闪卡 / 学期课表 / 弹层毛玻璃）；设置 → 诊断「运行自检」**7 项全过 5 ms**（SQLite 3.55.0 / WAL / FTS5 / trigram）；局域网同步 `8765` + 6 位配对码，重启后自动恢复；Harness 接入页「一键自检 MCP」**stdio 正常 3 ms、12 工具、协议 2025-06-18、书架 20 课程**；跨 OS 双向真实同步（Windows peer → WSL `changedRows 3 / notesInserted 1`，WSL → Windows peer `changedRows 3 / notesInserted 1`，Windows `search_notes` 命中双向写入的两条笔记）。
- **校验**：`npx tsc -p tsconfig.json --noEmit` 0 错；`qa/pure` **140/140**（新增版本门槛 / 优先级 / `isVersionAtLeast` 断言）；`qa/smoke` **186/186**；`cargo test --offline --lib` **70 passed**（Windows）/ **69 passed**（Linux lib 测试集）。Linux 产物 `.deb` / `.AppImage` 由 `npx tauri build --bundles deb,appimage` 生成。

## v2.1.1（2026-12-31）— 桌面 CSP 收紧 + 闪卡薄弱标签 + 欠账收口（补丁版）

- **「今日下节课 / 课表上课」回到上次阅读的教材（roadmap T5）**：新增纯模块 `src/lib/readerMemory.ts`（`rememberLastReadDoc` / `loadLastReadDocId` / `forgetLastReadDoc`，按课程存 `noteforge:last-doc:<courseId>`，localStorage 失败静默降级）；`DocumentPanel.openDoc` 在真正打开文档时写入记忆；`App.handleJumpToTimetableCourse` 进入课程后若命中该课上次读的书，直接带 `readerRequest` 打开并沿用阅读器自带的页码记忆回到原页，文档已删 / 无记录时只停课程书架。
- **WebDAV 地址与错误文案清洗（roadmap T11）**：新增 `sanitize_webdav_url`，`load_webdav_settings` 与 `get_lan_client_config` 读取时把非 `http(s)` 地址（只剩主机名、`ftp://`、历史遗留片段）视为未配置，避免把主机名当 URL 拼进 curl 后抛出技术化报错；「仅云端」文档下载失败时 toast 补一句可操作指引（检查 WebDAV 地址与网络，或在存有该 PDF 的设备上点「传云」后再下载）。
- **桌面端 CSP 收紧（roadmap T10）**：`src-tauri/tauri.conf.json` 由 `"csp": null` 改为白名单——`script-src 'self'`（**不带 `unsafe-eval`**）、`style-src 'self' 'unsafe-inline'`、`img-src 'self' data: blob: https: http:`、`font-src 'self' data:`、`connect-src 'self' ipc: http://ipc.localhost https: http: ws: wss:`、`worker-src 'self' blob:`、`object-src 'none'`；配套 `src/lib/pdfResources.ts` 的 `pdfjsDocumentOptions` 加 `isEvalSupported: false`，让 pdf.js 遇到字体/CMap 时走解释器而非 `new Function`。安装版实测：IPC `list_courses` 正常、CSP 违规 0 条、控制台 0 错误、《27张宇强化36讲》第 11 / 87 页画布深色像素 2.1% 正常出图。
- **闪卡「薄弱标签 Top3」（NF-033，roadmap T9 的一半）**：新增纯模块 `src/lib/weakTags.ts`（`weakCardScore` = difficulty 1–10 + 逾期天数×0.3（封顶 30 天）+ lapses×0.5；`rankWeakTags` 按标签聚合，排除单词本标签/空标签/同卡重复标签，取前 3；`cardHasTag` 供 chip 过滤）；闪卡页统计条下方新增 chip 区（`#标签 N 张 / 逾期 M`），点 chip 只看该标签、`只看全部` 一键清除，切到单词本轨道或标签消失自动清过滤。
- **校验**：`npx tsc -p tsconfig.json --noEmit` 0 错；`qa/pure` **140/140**（新增「上次阅读教材」「薄弱标签 Top3」）；`qa/smoke` **186/186**（新增 NF-033 chip 交互断言）；`cargo test --offline --lib` **70 passed**（含新增 `stored_sync_urls_are_sanitized_before_use`）；Windows MSI 9.21 MiB + NSIS 6.58 MiB 已构建并静默安装到本机，验收记录见 `docs/verify-v2.1.1-20261231/report.md`。

## v2.1.0（2026-12-30）— Linux 云端无头 MCP 服务与桌面客户端（次版本）

- **纯 Rust 无头 `noteforge-mcp`（零 GTK / WebKit2GTK 依赖，`src-tauri/Cargo.toml`、`src-tauri/build.rs`、`src-tauri/src/lib.rs`、`src-tauri/src/db/system.rs`）**：
  - 引入 Cargo feature `default = ["desktop"]` / `desktop = ["dep:tauri", "dep:tauri-build"]`，`noteforge` GUI 二进制声明 `required-features = ["desktop"]`；
  - 执行 `cargo build --release --no-default-features --bin noteforge-mcp` 即可在无桌面环境的 Linux 云服务器编译出体积极小、零 GUI 依赖的独立 MCP 服务二进制。
- **可选内置云端同步 Hub（`src-tauri/src/lan_sync.rs`、`src-tauri/src/bin/noteforge-mcp.rs`）**：
  - 解耦 `lan_sync` 核心服务逻辑与 Tauri 命令层，新增 `start_headless_sync_hub`；
  - `noteforge-mcp` 新增 `--sync` / `--sync-port` / `--sync-bind` / `--sync-code`（及对应 `NOTEFORGE_SYNC_*`、`NOTEFORGE_MCP_*` 环境变量），支持云端 24/7 常驻并共享同一份 `noteforge.db` 与 `clips/`、`library/`、`noteforge_ink/`——家庭电脑关机时平板/PC 也能随时同步题目并由云端 MCP 持续处理。
- **Linux 部署资产与文档（`deploy/linux/*`、`docs/deploy-linux-mcp.md`）**：
  - 新增多阶段 `Dockerfile`、`docker-compose.yml`、`noteforge-mcp.service`（systemd 加固单元）、`noteforge-mcp.env.example` 与完整部署指南（含 Nginx HTTPS 反向代理 `/mcp` 与 `/noteforge/` 模板及 `.deb` / `.AppImage` 安装说明）。
- **Linux 发布流水线（`.github/workflows/release-linux.yml`、`scripts/check-release-tag.mjs`）**：
  - 支持 `v*` 与 `linux-v*` tag 自动校验并并行构建：`noteforge-mcp-<ver>-linux-x86_64.tar.gz`（无头零依赖）与 Linux 桌面 `.deb` / `.AppImage`，生成 `SHA256SUMS-linux.txt` 并创建/更新 GitHub Release。
- **错题卡联动（零费本地替换、保留 FSRS 进度，`src/lib/noteFlashcardSync.ts`、`src/components/LinkedFlashcardsSyncModal.tsx`、`src/App.tsx`）**：
  - 编辑并保存已关联闪卡的笔记/错题时（仅当标题或正文有实质改动），自动弹出确认替换弹窗，展示每张关联闪卡当前的 FSRS 进度摘要（已复习次数、遗忘次数、稳定性天数）与新旧内容对照；
  - 默认保留用户原写的正面提问、仅替换背面内容（可勾选同时同步正面标题并逐卡编辑），确认后调用本地 `update_flashcard` 仅更新内容字段，**完整保留全部 FSRS 复习进度**；全程 100% 本地离线、0 API 费、0 联网。
- **前端构建瘦身（`vite.config.ts`）**：
  - 将 `build.emptyOutDir` 改为 `true`，清理堆积的历史哈希 bundle（`dist/` 由 `82.97 MB` / `342` 文件降至 `7.61 MB` / `69` 文件；Windows EXE `29.66 MB → 11.66 MB`、Android `arm64-v8a` Release APK `34.67 MB → 16.68 MB`）。

## v2.0.0（2026-12-30）— 知识地图、AI 费曼考官、PDF/RSS 离线精读与架构模块化（大版本）

- **课程知识地图（`KnowledgeMapPanel.tsx`、`src/lib/knowledgeMap.ts`）**：
  - 自动聚合课程内笔记、`[[双链]]`、教材页码锚点 `[[doc:<id>#<page>]]`、标签主题与 FSRS 掌握度，零手动维护生成课程知识网络；
  - 提供 **图谱 / 列表 / 薄弱盲区** 三视图与四色掌握度热力（已掌握 / 巩固中 / 薄弱 / 只划未学），点击节点直达原文/笔记，并可一键对薄弱点发起费曼抽查。
- **AI 费曼考官（`FeynmanExaminerPanel.tsx`、`src/lib/feynman.ts`）**：
  - 角色反转由用户讲给 AI 听、AI 多轮追问找漏洞；自动复用知识地图与错题本挑出本课 Top 5 薄弱点，也支持自定义主题，内置「温柔引导 / 严格面试 / 考前快检」三种风格；
  - 支持 **已配模型流式对话** 与 **0 API 费免费网页 AI 双通道**（一键生成并复制单段 Prompt → 跳转 DeepSeek / 豆包 / Kimi / ChatGPT 网页版对话 → 粘贴回复回填解析），自动提取 0–100 掌握评分与漏洞清单，一键批量生成补漏 FSRS 闪卡并保存复盘笔记回流知识地图；抽查历史持久化最近 50 次。
- **英文精读全链路升级（`ArticleReaderPanel.tsx`、`src/lib/pdfReading.ts`、`src/lib/rssReader.ts`、`src/lib/webClipper.ts`、`src-tauri/src/offline_dict.rs`）**：
  - **PDF 直接精读**：支持选择课程书架或本地 PDF + 页码范围（单次最多 20 页），支持双栏先左后右重排、行尾连字符拼接、扫描页自动本机离线 OCR，加入生词本自动附带 `[[doc:id#page]]` 原页锚点；
  - **独立离线词典库（`offline_dict.db`）**：与主数据库物理隔离（不拖慢同步与备份），支持用户导入开源 MIT 词典（如 ECDICT CSV/TSV 或任意 2–4 列词表）与自动词形还原，构建 5 级秒查链路（生词本 → 离线词典 0ms → 缓存 → 在线词典 → AI 语境兜底），清空词典后体积归零；
  - **每日免费英文外刊 RSS**：内置 5 个经实测国内直连、无付费墙的官方公开源（ScienceDaily / Aeon / GitHub Blog / Phys.org / arXiv CS.AI Atom）与旧内置源自动迁移，支持自定义源；点开文章自动抓取并深度清洗 Markdown 标记与博客样板行进入逐词点查精读，错误提示统一去课表化。
- **新手 10 秒上手与体验去冗（`starterProfiles.ts`、`timetable.ts`、`OnboardingModal.tsx`、`FlashcardPanel.tsx`、`WordbookPanel.tsx`、`db/flashcards.rs`）**：
  - 空库首屏新增「10 秒一键开局」3 套场景模板（考研冲刺 / 本科理工 / 语言备考），课表内置 3 套国内高校 12 节作息预设，AI 设置支持一键探活本机 Ollama 模型与开源词表 URL 拉取；
  - 彻底解耦「学科闪卡」与独立「单词本」中心，去除冗余归属展示与重复切换；新增单事务批量建卡接口 `create_flashcards_batch`，批量导词上限由 500 词提升至 **20,000 词**；
  - 英文精读 4 种导入入口与课表 3 种导入方式分别收拢为统一弹窗多 Tab；清理全部第三方商业商标词。
- **Android `StudyWebActivity` 体验优化**：
  - 补齐 `windowSoftInputMode="adjustResize"` 与 `WindowInsetsCompat.Type.ime()` 软键盘避让，解决平板多轮网页 AI 对话时键盘遮挡输入框问题；
  - 系统返回键/侧滑手势直接返回 NoteForge 主界面（网页历史后退由顶部「后退」按钮承担）。
- **底层工程重构与全量验证**：
  - 拆分 9 个数千行巨型单文件（`src/components/reader/*`、`src/hooks/useAndroidNativeBridge.ts`、`src/components/home/*`、`src/components/notes/*`、`src/components/ai/aiStreamStore.ts`、`src/components/reading/*`、`src/components/flashcards/*`、`src-tauri/src/commands/sync/tests.rs` 及 `qa/pure/*`、`qa/smoke/*`）；
  - `npm run version:set -- 2.0.0` 双端同步；`npx tsc -p tsconfig.json --noEmit`、`cargo test --offline --locked`（69 单测 + 52 集成 + 1 ignored）、本地与 UTC 时区 `qa/pure.mjs`（135/135）、`qa/smoke.mjs`（167/167）、`npm run check:licenses`、`npm run build`、Android Kotlin Release 编译及 Windows EXE / Android 平板真机全链路实测全部通过。

## v1.3.0（2026-12-29）— 个人学习集中平台：驾驶舱、错题闭环、学习 Web 与外语进阶（次版本）

- **UI 瘦身与首页「个人学习驾驶舱」视觉升级（`TopBar.tsx`、`DocumentPanel.tsx`、`HomePage.tsx`、`FocusTimerDock.tsx`、`src/lib/focusTimer.ts`）**：
  - 顶栏大幅精简：课程工作区合并独立「课程空间」按钮与课程名为可点击下拉胶囊 `高等数学 ▾`（彻底告别平板竖屏截断成 `高…`），窄屏/平板右侧收拢为「检索 + 更多」菜单；书架头部压缩为紧凑一行；
  - 首页重构为宽屏等高驾驶舱：顶部 Hero 聚合下一节课与今日时间线（合并课表、临近 DDL 与到期复习），中区课程空间卡片网格 + 侧栏环形专注计时器（番茄钟/正计时，绑定课程自动记时长并展示周统计）与单词书进度，底部快捷条串联学习 Web 与复盘/冲刺；
  - 清理摘录卡片与弹窗中「确认删除 / 取消 / 删除」并排重复按钮。
- **错题本与刷题闭环（`src/lib/mistake.ts`、`MistakePracticeModal.tsx`、`NotePrintModal.tsx`、`DocumentReader.tsx`、`NativeInkActivity.kt`）**：
  - 桌面阅读器（框选截图与划词）及 Android 原生 PDF 手写页均支持一键 **「收入错题本」**（附错因标签、原页码 `P.N` 回跳并自动生成关联 FSRS 重刷卡）；
  - 新增沉浸式 **「错题重刷」刷题台**：默认遮盖解析重做 → 揭晓解析（支持行内补写解析）→ 按 1–4 评分联动 FSRS 掌握度；
  - 打印/导出预览新增 **`完整笔记 | 纯题干卷（带答题留白） | 答案解析卷`** 分离排版，支持考前一键导出/打印纯题干卷与解析卷。
- **内置「学习 Web」空间（`WebHubPanel.tsx`、`src/lib/webHub.ts`、`StudyWebActivity.kt`、`commands/system.rs`）**：
  - 首页新增独立 `web` 场景入口，内置网课（B 站/中国大学 MOOC/学堂在线/超星/MIT OCW）、网盘（夸克/百度/阿里/OneDrive）、学术文献与免费网页 AI 书签（支持自由增删改与 `openExternal` 系统浏览器标记，零风控、不拦截 Google/Cloudflare 登录）；
  - Windows 桌面端采用异步 `open_study_web_window` + 独立 WebView2 数据目录 + `on_new_window` 放行云盘与网课弹窗（彻底修复打开卡死与云空间点不开问题），并支持 `Ctrl+V` 一键粘贴网课截图入课程笔记/错题/Harness；
  - Android 平板端新增原生 `StudyWebActivity.kt`，支持 Cookie 持久化、桌面/移动 UA 切换、顶栏一键截屏入课程/错题/Harness、抓取网页正文以及拦截 PDF/EPUB 下载自动导入课程书架。
- **外语学习中心进阶 & 网页一键剪藏（`ArticleReaderPanel.tsx`、`src/lib/wordLookup.ts`、`src/lib/webClipper.ts`）**：
  - 英文精读新增 **跨文章高频生词追踪**、**精听/听写模式**（基于离线 TTS 逐句循环与倍速 + `spellDiff` 逐字标错）与 **英文写作/翻译批改**（支持自带 AI 模型与 0 API 费免费网页 AI 双通道）；
  - 新增 **URL 一键剪藏 Markdown**，自动清洗正文一键存为课程笔记或送入英文精读。
- **学习周报 & 考前冲刺（0 服务器 · 0 API 费默认可用，`src/lib/learningDigest.ts`、`src-tauri/src/mcp_server.rs`）**：
  - 纯本地算法秒出「本周学习复盘」与「考前 7 天自动冲刺排程」，支持免费网页 AI 剪贴板零风控润色、可选自带 API / Ollama 与 Harness 队列；MCP 服务端新增只读工具 `get_learning_digest`。
- **阅读器独立悬浮层级与书内多能协同侧栏（`DocumentReader.tsx`、`DocumentPanel.tsx`、`App.tsx`）**：
  - 页内查找、书签/手写页、截图提示条与报错条全部升级为独立悬浮层（`absolute z-30`），开关时零页面跳动；
  - 全屏阅读器右侧分屏升级为 **`笔记 | AI 助教 | 闪卡`** 三合一协同侧栏；书外分屏自动收起课程侧栏并修复工具栏右侧「交给 Harness」等按钮被裁切问题。
- **Android 稳定性加固**：统一 `StudyWebActivity` 截图目录至 `<data_dir>/clips`；Release APK 放行明文 HTTP（确保局域网同步、局域网 Ollama 与校内教务网可用）；`InkCanvasView` 移除独立 SQLite 写连接，橡皮擦除桌面批注改走 SharedPreferences → `MainActivity` → Rust `delete_annotation` 单写入口。
- **版本号与验证**：`npm run version:set -- 1.3.0` 双端同步；`npx tsc -p tsconfig.json --noEmit`、`cargo test --manifest-path src-tauri/Cargo.toml --offline --locked`（63 单测 + 52 集成 + 1 ignored）、UTC 与本地时区 `qa/pure.mjs`（111/111）、`qa/smoke.mjs`（132/132）、`npm run check:licenses`（226 npm + 443 crates）、`npm run build` 及 Kotlin 编译全通过。

## v1.2.0（2026-12-29）— 首页、课表中枢、单词本闭环与双端拉通（次版本）

- **全新三层极简导航与默认「首页」（`HomePage.tsx`、`TopBar.tsx`、`App.tsx`）**：
  - 区分 **干净首页（`home`）/ 独立单词本（`vocab`）/ 课程工作区（`course`）** 三层场景：首页顶栏隐藏课程 4 Tab 与侧栏开关，一屏汇总「今日课表」「课程空间快捷选课」「单词书 · 每日背词」；点进课程才出现课程专属 `笔记 | 阅读·手写 | 闪卡 | AI 助教`；
  - 课程空间列表隐藏内部「单词本」占位课程，彻底消除与《大学英语》等真实英语课的冲突，同时保持划词入词本与「原文 P.N」跨端回跳打通。
- **互动英文精读与多级查词（`ArticleReaderPanel.tsx`、`src/lib/wordLookup.ts`、`lookup_word_online`）**：
  - 纯单词本模式新增「英文精读」子页签，支持导入/粘贴/读取课程英文文章、生词高亮、**点击任意单词即刻弹出释义浮窗**（本地生词本 → 免费在线词典/本地缓存 → AI 语境详解，支持 TTS 发音与自动带原句加入生词本）；
  - 支持**段落翻译与「纯英文 / 中英双语」全文对照切换**（译文按段缓存），并在 PDF/文档划词浮动条补充「查词 / 翻译」快捷入口。
- **学期课表中枢（`src/lib/timetable.ts`、`TimetableModal.tsx`、`commands/system.rs`）**：
  - 周课表网格（周一~周日 × 1~12 节、起止周、单双周），支持 `get_timetable` / `save_timetable` 持久化；
  - 支持**自定义作息时间表**（修改单节起止时间、一键顺延、增删节次，实时同步周课表时间轴与今日课表）；
  - 支持多渠道导入与导出：`.ics`（iCalendar）、WakeUp / CSV / JSON 文件与粘贴、AI 课表截图识图、以及**网页直连导入**（后端 `fetch_timetable_url` 规避 CORS + 浏览器登录提取/HTML 解析）；
  - 课表课程可直接绑定课程空间课程，首页点击「上课」直达对应课程资料/文件夹视图。
- **EXE ↔ APK 双端功能拉通**：
  - Android 接入 ML Kit 中文离线 OCR（`text-recognition-chinese:16.0.1`）与磁盘 OCR 缓存（`read_page_ocr_cache` / `write_page_ocr_cache`），不再翻页重复识别；
  - 双端手写笔迹互看、支持互相擦除（`delete_native_ink_strokes`）；
  - Android 补齐原生 `TextToSpeech` 离线朗读、原生 `PrintManager` 打印、SAF 导出保存与递归 Markdown 目录导入。
- **阅读器、摘录与手势稳定性升级**：
  - 书架顶栏新增独立 **「摘录汇总」** 页面，支持点击 **`原文 P.N`** 直跳对应 PDF 页码（`DocumentPanel.tsx`）；
  - 划词操作条改为独立悬浮层（`z-30`），消除划词时阅读滚动区抖动（`DocumentReader.tsx`）；
  - 修复平板 PDF 高缩放位图缓存循环导致的白屏闪烁，并实现水平滑动死区阈值与松手后不自动回正（`InkCanvasView.kt`）。
- **APK 极限瘦身构建与双平台发版流水线**：
  - 新增 `scripts/build-android-slim.ps1`、Rust `[profile.release]` strip 优化与 Android Release R8 压缩（`isMinifyEnabled` / `isShrinkResources` / `arm64-v8a` / `proguard-rules.pro`）；
  - Release 流水线拆分为 `.github/workflows/release-windows.yml` 与 `.github/workflows/release-android.yml`（支持 `v1.2.0` 与 `android-v1.2.0` 独立发版）。
- **单词本双轨模式（`FlashcardPanel.tsx`、`WordbookPanel.tsx`）**：闪卡工作区新增「学科闪卡 / 单词本」切换（记住上次轨道，存 `noteforge:flashcard-track`），单词本轨道只列带单词本标签的卡片；列表、计数、沉浸复习队列、翻面快捷键、空态与新建表单文案都按当前轨道取数，切到单词本时自动关闭「仅看到期」，避免刚导入的新词看起来没进来。单词本用标签区分而不新增 `source_type`：写入统一 `vocab`，读取互认「单词 / 生词 / vocab / vocabulary / wordbook」，Rust `FLASHCARD_SOURCE_TYPES` 仍只有 4 种。
- **新增 `src/lib/vocabImport.ts`（纯函数，MIT 合规，不内置任何版权词库）**：`detectVocabFormat` 识别 JSON / CSV(TSV、分号) / Anki 文本；`parseVocabJson` 支持对象数组、`{words:[…]}` 包裹、JSONL 与字段别名（含「单词 / 释义 / 音标 / 例句 / 标签」中文键、数组型条目）；`parseVocabCsv` 自带引号 / 转义引号 / 单元格内换行解析，表头列名可乱序，无表头按「单词, 释义, 音标, 例句, 标签」位置取；`parseAnkiText` 认 `#separator:` / `#columns:` / `#html:` / `#notetype` 头，`<br>`、`&nbsp;`、`<b>` 还原为纯文本；`buildVocabPreview` 做去重（小写、去引号与首尾标点，先比单词本已有、再比文件内重复）并给出新增 / 重复 / 无效计数与明细，单次上限 500 词、超过即标 `truncated`；`vocabDraft` 生成正面「单词 + 换行音标」、背面「释义 + `> 例句`」的建卡草稿，自动带 `vocab` 与文件内标签。
- **导入入口（单词本轨道）**：「导入词表」→ 选文件 → 预览（新增 / 重复 / 无效计数 + 前 8 条明细，可展开全部，重复项标注「单词本里已有 / 文件内重复」，无效项标注「缺单词 / 缺释义 / 单词列过长」）→ 确认后批量调用既有 `create_flashcard`；`App.tsx` 新增 `handleCreateFlashcards` 一次落库、只刷一次列表、只弹一次提示（失败会汇总成功 / 失败条数）。没有批量入口时自动退回逐条创建。
- **单词表独立成课**：单词不再塞进线性代数等学科课程——首次导入或手动新建单词时自动确保存在独立课程「单词本」（`vocab.ts`：`VOCAB_COURSE_NAME` / `isVocabCourse`；`App.tsx`：`ensureVocabCourse`，没有就创建、已有就复用），导入/新建表单的归属课程固定显示「单词本 · 独立课程」；单词本轨道改从全量闪卡取单词（不受左侧学科课程筛选影响），并补齐冷启动恢复单词本轨道自动关闭「仅看到期」、手动开「仅看到期」时按全量词库判断空态；`SpeakButton` 朗读降级提示靠近右缘时改右对齐。
- **单测**：`qa/pure.mjs` 新增 5 组断言（JSON 各形态与缺字段、CSV 引号/换行/表头乱序/位置约定、Anki 头与 HTML 还原、按单词去重与大小写/引号归一、上限截断与草稿排版闭环）。
- **导入与词书解析互认**：导入卡正面首行是单词，`vocabWordFromFront` / `parseVocabEntry` 能直接读回单词、音标、释义与例句；同一份词表重复导入会全部判重复。
- **APK 左侧笔列表新增「划词」按钮（Android 原生手写页 → WebView 划词阅读器）**：`NativeInkActivity.buildToolRail()` 在 48dp 笔栏顶部加入「划词」按钮（仅 PDF 显示，空白手写本无文字层不显示；笔栏外层包 `ScrollView`，短屏横屏也能滑到全部控件）。点击先落盘手写笔迹，把 `{docId, title, page}` 写入 `noteforge_ink_prefs / pending_select_reader_json` 并关闭原生页；`MainActivity.onResume` 读取后经 `window.__noteforgeNativeOpenSelect`（未注册时暂存 `window.__pendingNativeOpenSelect`，冷启不丢）交给前端。前端 `readerRequest` 新增 `tool: "select"`：切到资料页并以划词模式打开同一文档、同一页的 WebView 阅读器（`DocumentReader` 在 Android 上只对 `initialTool="select"` 放开划词，其余 PDF 仍保持手写默认；当前课程筛选里找不到文档时全量查一次）。划词结果（高亮标注 / 存为摘录 / 加入生词本 / 问 AI）复用桌面实现。`qa/smoke.mjs` 新增「v1.2.0 APK 划词」断言（Android UA 下经原生回调打开同一 PDF 的划词模式、带划词/手写切换与用法提示且不显示手写工具栏）。
- **APK 左侧笔栏统一（原生手写页 ↔ WebView 文本阅读器）**：TXT / Markdown 在 APK 上用 WebView 阅读器，左侧「手写工具栏」原本是图标风格且没有「划词」；现在与原生手写页像素对齐——同一顺序「划词 → 笔 / 荧 / 擦 → 线宽 → 颜色 → 撤销 / 重做 / 清空」，同为 48px 竖栏 `bg-paper-50`、38×36「划词」蓝底药丸（激活深色）、36×36 单字粗体笔工具（激活深底白字）、24px 细分隔线、34×34 线宽圆点（直径 `min(w×1.8+3,18)`）、26×26 颜色圆点（选中 3px 深色描边），并加 `nf-compact-btn` 让粗指针设备也保持 36px 紧凑（与原生 36dp 一致）。`HandwritingCanvas` 新增 `selectMode`（`active` / `onSelect` / `onEnterInk`）：划词模式下「划词」高亮激活，点笔 / 线宽 / 颜色会先切回手写模式再生效，点「划词」切回划词；`DocumentReader` 抽出 `enterSelectMode` / `enterInkMode` 供顶部「划词 | 手写」切换与左侧笔栏共用，并把「划词」补进 WebView 的 PDF 手写工具栏（Android 纯手写环境 `penOnly` 下仍隐藏）。原生 `NativeInkActivity` 笔栏底部补「撤销 / 重做 / 清空」小按钮（有笔迹后点亮），与 WebView 笔栏完全一致。`qa/smoke.mjs` 新增「v1.2.0 统一笔栏」断言（Android UA 打开 TXT：笔栏顺序、激活态、点「笔」切手写、点「划词」切回划词）。
- **EXE 桌面端 v1.2 单词本与划词闭环完善**：
  - **生词回跳原文页码**：`App.tsx` 向 `FlashcardPanel` 透传 `onOpenDocPage`，补齐单词本列表卡片「原文 P.N」按钮、沉浸复习（`study-vocab-source-link` 与普通闪卡 `<RichText>`）、以及 `WordbookPanel` 速刷/例句挖空/拼写默写揭晓后的「回到原文 · 第 N 页」按钮，点击直达对应 PDF / 文档原页；`MathRichText` 的 wikilink 按钮补 `stopPropagation()` 防止误触翻面。
  - **阅读器「加入生词本」增强（`DocumentReader.tsx`）**：预览面板新增离线「试听发音」按钮（`SpeakButton`，Windows WebView2 可直接调用本机离线语音）、可编辑「语境例句」文本框（支持裁剪/补写抓取到的例句），以及打开草稿时自动查重提示（单词本已有同词时温和提醒）。
  - **单词本列表搜索与练习台自动朗读**：`src/lib/vocab.ts` 新增纯函数 `filterVocabCards`（按单词、音标、释义、例句、标签多词过滤），单词本列表新增实时搜索框与命中计数；`WordbookPanel` 新增「自动朗读」开关（`noteforge:vocab-auto-speak`，默认关闭），开启后在速刷换词或挖空/默写揭晓时自动调用离线 TTS 朗读。
  - **词卡支持自由粘贴词单与英文文章提词（`src/lib/vocabImport.ts` + `FlashcardPanel.tsx`）**：导入面板升级为「词表文件 / 粘贴单词 / 文章提词」三模式——「粘贴单词」支持每行一词、`word - 释义`、`word /音标/ 释义`、CSV/JSON 自由粘贴并自动去重；「文章提词」支持粘贴英文文章或读取 `.txt/.md`，自动过滤常见停用词与已有单词、保留频次与原文语境例句，勾选后一键批量入词卡（默认标「待补充释义」，零内置版权词库）。
  - **Harness 结合学习记录做近义词 / 相近词例句对比（`HarnessPanel.tsx` + `src-tauri/src/mcp_server.rs`）**：Harness「发送闪卡」新增「全部 / 单词本」筛选、展示每张卡的遗忘/复习次数，提供一键「按学习记录选易忘词做近义词对比」按钮与「近义词 / 相近词例句对比」「补全文章生词音标与释义」「闪卡织网与变式题」快捷指令模板；MCP `get_course_context` 修复 `due IS NULL` 新词读取并补齐 `difficulty` / `tags`（上限增至 20 条），`INSTRUCTIONS` 新增【单词本近义词与相近词例句对比】教学模板，指导 Harness 结合真实学习记录写回对比表、同场景对比例句与语境辨析闪卡。
- **版本号**：`npm run version:set -- 1.2.0` 同步 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json` / `package-lock.json` / Android `tauri.properties`（versionName 1.2.0 / versionCode 12000），`src-tauri/Cargo.lock` 同步 1.2.0。
- **验证**：`npx tsc -p tsconfig.json --noEmit`、`npm run qa`（pure 91/91 + smoke 82/82）、`cargo test --manifest-path src-tauri/Cargo.toml --offline --locked`（62 单测 + 52 集成 + 1 ignored）、`npm run check:licenses`（226 npm + 443 crates）、`npm run build` 全通过。

## v1.1.6（2026-12-28）— CI 自动校验与 Release 发版流水线（补丁版）

- **CI 核查与加固（`.github/workflows/ci.yml`）**：保留 `push` / `pull_request` / `workflow_dispatch` 触发与 `frontend-qa`（`npm run qa` + `npm run check:licenses`）、`rust-tests`（`cargo test --manifest-path src-tauri/Cargo.toml --locked`）两个 job；`frontend-qa` 补装 Rust 工具链，确保 `npm run check:licenses` 的 `cargo metadata` 许可证审计不会因缺少 `cargo` 被静默跳过。
- **新增 Release 发版流水线（`.github/workflows/release.yml`）**：推送 `v*` tag 或 `workflow_dispatch` 手动触发；`prepare` 校验 tag 与 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json` 版本一致（不一致直接失败并提示先跑 `npm run version:set -- x.y.z`，校验逻辑见 `scripts/check-release-tag.mjs`）；`verify` 先跑 `npm run qa`、`npm run check:licenses`、`cargo test --locked`；`build-windows` 执行 `npm run tauri -- build` 产出 MSI / NSIS，并附 `noteforge-mcp.exe` 与 `SHA256SUMS.txt`；可选 `build-android` 在配置 Android 签名 secrets 时构建签名 release APK，或允许 debug 时构建 debug APK，未配置时清晰跳过并在 job summary 说明、不阻断 Release；`publish-release` 使用 `contents: write` 权限创建 GitHub Release（`generate_release_notes: true`、`make_latest: true`），上传安装包、APK 与统一 `SHA256SUMS.txt`，供 A2 应用内更新直接识别版本与资产。
- **发版文档**：`docs/release-checklist.md` 新增「0. 一键发版（GitHub Actions Release 流水线）」章节（`npm run version:set -- x.y.z` → 更新 `CHANGELOG.md` / `docs/roadmap.md` → `git commit` → `git tag vx.y.z` → `git push && git push --tags`）及 Android secrets / `ALLOW_ANDROID_DEBUG` 说明。
- **版本号**：`npm run version:set -- 1.1.6` 同步 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json` / `package-lock.json` / Android `tauri.properties`（versionName 1.1.6 / versionCode 11006）；`src-tauri/Cargo.lock` 同步为 1.1.6。
- **验证**：`node scripts/check-release-tag.mjs v1.1.6` 通过；`npm run qa`（pure 55/55 + smoke 65/65）、`cargo test --manifest-path src-tauri/Cargo.toml --offline`（56 单测 + 52 集成 + 1 ignored）通过。

## v1.1.5（2026-12-28）— 应用内更新（补丁版）

- **后端检查更新**：新增命令 `check_app_update`（`src-tauri/src/updater.rs`），在 blocking 线程中用 `attohttpc` 请求 `https://api.github.com/repos/whitegivecraig/NoteForge/releases/latest`（带 `User-Agent: NoteForge/<版本>`、GitHub Accept 头、5 秒连接 / 10 秒总超时，避免前端 CORS 与无 UA 的 403）；解析 `tag_name`、`name`、`body`、`html_url` 与当前平台安装包（Windows 优先 `.msi` 否则 `.exe`，Android `.apk`）。网络不可用、限流（403/429）、无正式版本（404）与服务端异常均转为中文可读提示；新增 `open_external_url` 命令校验仅允许 http / https 后用系统默认浏览器打开链接。
- **严格 SemVer 比较**：`parse_version` / `compare_versions` / `is_newer_version` 为纯函数，支持 `v1.1.5` vs `1.1.4`、预发布优先级、忽略构建元数据，并拒绝非法版本字符串；`select_asset_for_platform` 与 GitHub Release 解析均有离线单测（新增 9 个 Rust 单测）。
- **设置 → 诊断新增「检查更新」区块**：新增 `UpdatePanel.tsx` 与 `src/lib/appUpdate.ts`，显示当前版本，仅在用户点击「检查更新」时联网；发现新版本可就地展开更新说明，点「前往下载」打开匹配安装包（无匹配资产回退 Release 页），支持「忽略此版本」（`localStorage: noteforge:ignored-update-version`）与取消忽略；不新增 TopBar 主 Tab，启动时不联网、不弹窗，离线照常使用。
- **Android 桥接**：`MainActivity.NativeBridge.openExternalUrl` 用系统浏览器打开 http / https 链接。
- **验证**：`npm run qa`（pure 50/50 + smoke 63/63，新增检查更新面板冒烟断言）、`cargo test --offline`（56 单测 + 52 集成通过）；`npm run version:set -- 1.1.5` 同步 `package.json` / `Cargo.toml` / `tauri.conf.json` / Android `tauri.properties`（versionCode 11005）。

## v1.1.4（2026-12-28）— 体验收口（补丁版，不新增 TopBar 主 Tab）

- **Windows OCR 隐藏黑窗**：`src-tauri/src/db/documents.rs` 的 `ocr_image_local` / `ocr_reader_page` 在 Windows 下调用 `powershell.exe` 时统一加 `.creation_flags(0x0800_0000)`（`CREATE_NO_WINDOW`），截图与阅读器 OCR 不再弹出黑色控制台窗口。
- **修复 PDF 整页空白（如《27张宇基础30讲概率.pdf》第 9/173 页）**：把 `pdfjs-dist` 的 `cmaps` / `standard_fonts` / `wasm` / `iccs` 离线复制到 `public/pdfjs/`，阅读器与书架缩略图的 `getDocument` 通过 `pdfjsDocumentOptions` 带上 `cMapUrl` / `cMapPacked` / `standardFontDataUrl` / `wasmUrl` / `iccUrl`（本地路径、断网可用）；移除 `PdfPageItem` 静默吞异常的 `catch {}`，改为记录错误并显示可读失败占位与「重试渲染」按钮；跳页/恢复页码时等待容器宽度就绪后 rAF 重试滚动，并保证当前 `pageNumber` ±2 页必定渲染。
- **Android（APK）移除划词模式**：删除书架卡片右下角「划词 · 查找」按钮；Android 点击 PDF 直接进原生手写/阅读；WebView 阅读器在 Android 上隐藏「划词/手写」切换与提示，强制手写模式并展示钢笔 / 荧光笔 / 橡皮擦 / 线宽 / 颜色工具栏。
- **右上角图标居中 & 返回键逐层**：`TopBar` 与阅读器工具栏右上角图标按钮统一 `inline-flex items-center justify-center`、40px 基准（粗指针下 ≥44×44 触控目标）与 `h-4 w-4` 图标尺寸，修复平板下按钮被拉伸后图标偏心；`MainActivity` 返回回调显式启用，`DocumentReader` 与 `DocumentPanel` 逐层注册返回处理器：阅读器子面板/模态浮层 → 阅读器 → 书架 → 首页 → 退后台。
- **手写页索引 & 区分 Harness 截图与摘录**：摘录弹窗新增 `摘录 | 手写页` Tab，书签面板新增 `书签 | 手写页` Tab，汇总带 `annotations` 或 `noteforge_ink` 笔画的页码并点击直达；新增 `save_harness_capture` 命令，交给 Harness 只保存任务截图不写入摘录，旧版「交给 Harness 整理」摘录自动隐藏并提示隐藏条数。
- **验证**：`npm run qa`（pure 55/55 + smoke 65/65）、`cargo test --manifest-path src-tauri/Cargo.toml --offline` 通过；`npm run version:set -- 1.1.4`。

## v1.1.3（2026-12-28）— 划词工具栏对齐与返回键（补丁版）

- **阅读器工具栏统一高度与居中**：划词阅读器顶部放大/缩小、查找、书签、翻页、划词/手写、截图、Harness、分屏笔记等控件统一为 40px 高（内部按钮 36px），文字与图标一律 `inline-flex items-center justify-center`；平板上仅显示图标的按钮收成 40×40 居中方块（与首页右上角图标按钮一致），桌面宽屏保留文字按钮。
- **Android 返回键逐层返回**：新增返回处理栈 `src/lib/backStack.ts`，修复平板进入划词后按系统返回键直接退出应用的问题 —— 现在先退出阅读器回到书架，再回到首页「笔记」，随后是关闭设置/引导/抽屉等浮层，全部收完后才退到后台；`DocumentPanel` 在阅读器打开期间注册返回处理器，`App` 的 `__noteforgeHandleBack` 按「引导 → 设置 → Harness → 已注册浮层（阅读器）→ 抽屉 → 非首页标签 → 后台」顺序消费返回事件。
- **验证**：`npm run qa`（pure 47/47 + smoke 62/62，新增返回栈单测与「返回键：阅读器 → 书架 → 首页」冒烟断言）、`cargo test --offline`（46 单测 + 52 集成）通过。

## v1.1.2（2026-12-28）— 划词阅读器修复（补丁版）

- **修复平板点「查找/划词模式」打开空白草稿本**：pdf.js 6.5 依赖 `Uint8Array.prototype.toHex / toBase64`、`Uint8Array.fromBase64 / fromHex`、`Math.sumPrecise` 以及 `Map / WeakMap.prototype.getOrInsert[Computed]`，Android WebView（Chromium 138）尚未提供，导致加载 PDF 抛 `a.toHex is not a function`、渲染页遇到 `getOrInsertComputed is not a function`，阅读器退回空白占位页 / 空白画布。新增 `src/lib/pdfPolyfills.ts` 与包裹 worker `src/lib/pdfWorker.ts`（主线程与 worker 同时生效），`vite.config.ts` 设置 `worker.format = "es"`，`DocumentReader` / `pdfThumb` 统一改用包裹 worker；现在平板可正常渲染与划词。
- **「划词 · 查找」入口更易懂**：卡片角落按钮改名为「划词 · 查找」，点开后强制进入「划词」模式（此前平板会默认落在「手写」），并在顶部显示一次性用法提示条（拖选文字 → 高亮标注 / 存为摘录 / 问 AI；查找搜全书关键词，手写切笔迹批注），可点「知道了」关闭；新手引导第 2 步文案同步说明。
- **验证**：`npm run qa`（pure 46/46 + smoke 61/61）、`cargo test --offline`（46 单测 + 52 集成）通过；Android 平板真机复测正常。

## v1.1.1（2026-12-28）— 体验收口（补丁版）

- **双击删除键快捷删除**：课程 / 笔记 / 闪卡 / 截止事项 / 资料 / 摘录的删除按钮支持连续点击两次（2 秒内）直接删除 —— 第一次点击点亮确认态，再点同一位置即可确认，无需移动鼠标去找「确认删除」；原有确认按钮、取消、提示栏撤销与回收站兜底全部保留。状态机抽为 `src/lib/confirmDelete.ts` + `useDoubleConfirmDelete`。
- **首屏新手引导**：仅首次启动展示 4 步轻量引导卡片（新建课程与导入 PDF → 划词 / 截图 / 手写记笔记 → 一键转闪卡用 FSRS 复习 → AI 助教与 MCP Harness），支持前进 / 后退 / 跳步 / 跳过 / Esc；完成后写入 `localStorage: noteforge:onboarding:v1`，可在 设置 → 偏好 → 新手引导 里重新打开。
- **全局字号可调**：设置 → 偏好新增「界面字号」三档（标准 / 偏大 / 超大），在 `src/index.css` 的 `--text-meta / label / body / lead / card-title` token 上按档位覆盖（全部保持 ≥12px），持久化到 `localStorage: noteforge:font-scale` 并在 `main.tsx` 首帧前应用；QA 验证 768 / 1440 均无横向溢出、无小于 12px 文字。
- **平板反馈修复（同日）**：
  - **「课程空间」入口显性化**：平板 / 窄屏（侧栏以抽屉浮层显示）时顶栏去掉 `NoteForge` 字样，把左上角按钮改成带文字的「课程空间」按钮；新手引导第 1 步文案改为「先点顶栏左上角的『课程空间』按钮展开课程列表（电脑端固定在左侧栏）」，桌面端布局不变。
  - **抽屉遮罩盖住内容区**：浮层侧栏与遮罩提升到独立层级（遮罩 `z-[35]` + 半透明毛玻璃、抽屉 `z-40` 固定贴左并适配安全区），修复打开「课程空间」后 PDF 卡片上的「查找/划词模式」悬浮按钮仍清晰压在上层的问题；点遮罩关闭。
  - **同步修复 + AI 模型配置跨端同步**：桌面端局域网 Hub 改为「用户开启后记住状态」，下次启动自动恢复同一配对码（仍默认首次关闭、需风险确认；点「停止服务」后不再自动恢复），解决电脑端重启后平板提示「同步失败（连接被拒绝）」；新增迁移 `0011_sync_ai_providers.sql` 把 `ai_providers` 纳入 `sync_changes` 变更日志（重建表 + 触发器 + 回填），`SyncBundle` 新增 `aiProviders`，局域网与 WebDAV 增量 feed 都会携带模型配置（Base URL / 模型 / 默认标记与 API Key），接收端合并进各自的加密密钥库，一台设备配置即可两端通用；删除也会传播并清除对端 Key。同步设置卡片与 Android 连接失败提示同步补充风险说明（API Key 经同步通道传输，仅限可信 Wi-Fi）。
- **验证**：`npx tsc -p tsconfig.json --noEmit`、`npm run qa`（pure 45/45 + smoke 60/60）、`cargo test --offline`（52 集成 + 46 单测，新增 AI 配置跨设备同步与 Hub 记忆开关用例）全部通过。

## v1.0.0（2026-12-28）— 开源初版（MIT）

- **全平台 AI 助教升级（告别 `curl`，原生支持 Harness）**：
  - 桌面端与 Android APK 统一使用纯 Rust `attohttpc`（内置 `rustls`）处理对话、SSE 流式输出与视觉识图，不再依赖系统 `curl` 子进程或临时 JSON 文件。
  - 支持推理模型 `reasoning_content` 独立流式展示与折叠摘要、切换标签页后台继续生成、消息区智能贴底滚动与更大阅读视野（`max-h-[min(68vh,640px)]`）。
  - 新增多厂商一键预设（DeepSeek / OpenRouter / 阿里百炼 / 硅基流动 / 本地或局域网 Ollama / 自定义网关）、已有配置编辑、`GET /models` 在线拉取模型列表、APK 从局域网同步配置自动推断电脑 IP。
  - AI 助教内原生支持切换至「外部 Harness 队列」模式（可指定 `workbuddy` / `claude-code` / `gemini-cli` / `codex` / `cursor`），自动附带 RAG 相关笔记与讲解模式。
- **MCP 原地追加 / 勘误与高保真看题**：
  - `render_pdf_page` 自动返回同页已有笔记 `existingNotes`，且附带原图 PNG 时默认关闭本机 OCR，防止公式/矩阵被 OCR 误识别干扰视觉模型。
  - `save_markdown_note` 新增 `note_id` 与 `mode`（`create` / `append` / `replace`），追问与勘误直接追加或原地修正已有笔记并自动保留历史快照。
- **横/竖版混排 PDF 与平板手写交互完善**：
  - Android 原生阅读器（`InkCanvasView`）与 WebView 阅读器（`DocumentReader`）均改为多页采样 + 后台逐页扫描真实高宽比（带锚点补偿与等比绘制兜底），彻底修复前几页横版导致后续竖版页压扁或跳页错位；Android 书架封面统一为 240×320 3:4 等比适配。
  - Android 原生画布区分手指双击（固定铺满屏幕）与触控笔笔尖双击（可配置切换橡皮等），补充触控笔侧键/笔杆双击捕获校准，支持长按区域截图后选择「交给 Harness 解题」或「截图记笔记（存为摘录）」；桌面端阅读器同步支持框选区域直接发给 Harness。
  - 跨设备同步补齐 `deadlines`（迁移 0010）与笔记/摘录引用的 `clips/*.png`。
- **界面与渲染细节打磨**：
  - 首页「今日」学习看板跟随左侧选中课程过滤到期卡数与考试倒计时（切回「全部课程」保持全局汇总）。
  - 笔记折叠预览按公式/表格/代码块边界安全截断，不再切断 `$...$`/`$$...$$` 且截断时必显「展开全文」；`RichText` 补齐 CommonMark 标点反转义（修复 `\_\_①\_\_` 露出反斜杠）。
- **开源合规准备**：新增 MIT `LICENSE`、`README.md`，完善 `.gitignore` 与全依赖（226 npm + 443 Cargo）许可证审计。

## 未发布（2026-12-27 晚）— MCP 跨设备中继、任务领取租约、Streamable HTTP 与一键自检

- **跨设备队列中继（LAN 优先，WebDAV 兜底，自动选）**：`SyncBundle` 与 `sync_changes`（迁移 0008，重建表与 21 个原触发器并补 `harness_task` 触发器与回填）支持 `harness_tasks`；平板「发送到 Harness」后自动同步（局域网失败自动回退 WebDAV），电脑 MCP 写回的笔记/闪卡/完成状态经同一通道回到平板。任务截图按内容寻址 PNG 中继（WebDAV `<root>/harness-captures/<sha256>.png`；局域网 `/noteforge/harness-captures/<name>`），按文件名在 `<data_dir>/clips` 解析，不受「仅同步文字」开关影响。
- **MCP 领取租约防重复抢单**：`get_pending_study_tasks` 改为只读；新增第 8 个工具 `claim_study_task`（`task_id` 可选、`lease_seconds` 30~7200 默认 900、`worker_id`），单事务原子 UPDATE 领取，`complete/fail/cancel` 清租约，租约过期可被重新领取。
- **Streamable HTTP 模式**：`noteforge-mcp` 核心抽为共享模块 `src-tauri/src/mcp_server.rs`，CLI 支持 `--http --port 8766 --bind 127.0.0.1 --token ...`；桌面 App 内嵌同一 HTTP 服务（复用同一数据库连接，App 设置持久化端口/开关/Token，支持开机自启，非回环绑定强制 Bearer Token）。
- **接入页增强与一键自检**：Harness 面板「接入」页新增跨设备说明、「一键自检 MCP」（真实拉起 `noteforge-mcp.exe` 测 initialize / tools/list / list_bookshelf，HTTP 开启时附带 Bearer 鉴权与 tools/list 验证）与 HTTP 服务开关/端口/局域网开放/Token 重置，自动生成 WorkBuddy（`type:"http"`）、Gemini CLI（`httpUrl`）与 Claude Code（`claude mcp add --transport http`）可复制配置。
- **自动同步统一局域网优先**：`webdavSync.ts` 抽出共享 `runLanPreferredInner()`（同时配了局域网与 WebDAV 时优先 LAN 快传、失败自动回退 WebDAV），`runSyncNow()` 与 `runHarnessRelaySyncNow()` 均走该策略，电脑写回的结果不再因默认走 WebDAV 而在平板端等上近 2 分钟。
- **安卓原生手写页（NativeInkActivity）支持「交给 Harness」**：原生 PDF 手写页顶栏新增「交给 Harness」按钮，弹窗确认要求后把当前页 PDF 底图 + 手写笔迹合成 PNG 快照（`InkCanvasView.snapshotPagePng`）写入 `clips/`，经 SharedPreferences 桥回主界面由 `App.tsx` 的 `window.__noteforgeNativeHarnessTask` 自动建任务并触发 1.5s 防抖自动中继，补齐原生阅读器无投送入口的缺口。
- **真机闭环验证（vivo PA2473 / DPD2329 平板 ↔ Windows 电脑）**：
  - 链路 1（闪卡文字任务）：平板发送后约 **3.1 秒**经局域网自动到电脑库；电脑通过 Streamable HTTP MCP（`--http`，Bearer 鉴权）完成只读查询、租约领取、重复领取拒绝（`isError:true`）、写回解答笔记 + 2 张闪卡、`complete_study_task`；平板自动拉回（当时走 WebDAV 约 117 秒），队列显示已完成并可点开 KaTeX 渲染的解答笔记。
  - 链路 2（原生手写页整页截图任务）：平板原生手写页点「交给 Harness」后约 **3.1 秒**，任务与截图 PNG 同时到达电脑库和电脑 `clips/`；MCP `render_pdf_page(task_id)` 返回 `hasCapture:true` 原图（字节数一致），电脑算出正确行列式方程根并写回带 PDF 来源关联（`sourceLinked:true`）的笔记与 1 张闪卡，平板约 **3 秒**经局域网自动拉回并正常展示笔记与闪卡。
- **验证**：Rust lib 38 + 集成 46 通过（新增 `harness_tasks_relay_via_feed_with_claim_and_completion` 与租约/HTTP 单测）；前端纯函数 29/29、UI 冒烟 54/54（新增 H3b、H-05）。

## 未发布（2026-12-27）— 模拟体验走查修复：阅读器笔记/摘录计数同步、重复点选课程不清空、OCR 与 AI 错误文案

> 走查报告：`docs/ux-review-2026-12-27/REVIEW.md`（含证据截图）；台账新增 NF-070 ~ NF-077（NF-070~073 为模拟体验走查，NF-074~077 为 AI 助教解题实测）。版本号仍为 0.4.8，待下次发版统一升版并重打安装包。

### 修复（2026-12-27 真实 release 走查发现，均已真机复测）

- **阅读器内保存笔记/摘录后侧栏与设置计数不刷新（NF-070，P1）**：`DocumentReader` 直接调用 `api.createNote / updateNote / createExcerpt`，绕过 `App` 的计数与列表刷新。新增 `onDataChanged?` / `onToast?` props（`DocumentReader` → `DocumentPanel` → `App`）；`persistSideNote`（新建/更新）、`handleSaveExcerpt`、`captureClipRegion` 成功后通知父级；`App.handleReaderDataChanged` 执行 `bumpAll()` 并重新拉取 `listCourses / systemInfo`；摘录与截图保存补 toast。真机复测：分屏笔记保存后侧栏计数当场 5 篇 → 6 篇。
- **重复点击已选中的「全部课程」清空笔记列表（NF-071，P1）**：`App.handleSelectCourse` 在 `id === selectedCourseId` 时只 `setNotesRefreshKey` 触发刷新，不再 `setNotes([])`（此前加载 effect 依赖未变不会重载，列表停在「0 篇 / 这个范围里还没有笔记」）。真机复测：重复点击后 5 篇仍在、无空态。
- **OCR 失败提示不可操作 + 路径分隔符兼容 + 诊断回填无可见反馈（NF-072，P2）**：
  - `src-tauri/src/db/documents.rs`：两处 Windows OCR PowerShell 脚本把 `[Console]::OutputEncoding = UTF8` 移到脚本开头（报错 stderr 不再按 GBK 乱码）；传给 PowerShell 的图片路径统一把 `/` 归一为 `\`（WinRT `GetFileFromPathAsync` 不接受正斜杠，而 `Path::is_file()` 接受）；失败信息带退出码或 stderr，并附「请确认系统已安装『中文(简体)』OCR 语言包」。
  - `DocumentReader` 错误展示统一改用 `errorDetail`（去掉 `参数无效：` 前缀）。
  - `SelfTestPanel` 新增 `handleBackfillOcr`：把「为截图笔记补文字」的返回结果写入诊断区行内提示 `diagNotice`（6 秒），解决 NF-026 下 toast 被弹窗遮罩盖住导致点击像没反应的问题。真机复测：诊断区出现「没有需要补文字的截图」行内提示。
  - 边界（如实记录）：本轮自动化沙箱内，应用进程（noteforge.exe）启动的 PowerShell 恒以退出码 5 结束且 stderr 为空；同一脚本、同一图片由 Node 直接调用可识别 1926 字，GUI 子系统 Rust 探针同样成功——该失败归因于测试沙箱对应用子进程的限制，非 OCR 引擎回归。OCR 识别成功链路（截图自动识别 / 扫描页文字层 / 诊断回填）待在非沙箱真实桌面复测。
- **AI 连通性失败文案重复且技术化（NF-073，P2）**：`commands/ai.rs` 的 `ai_chat_completion` 去掉对 `humanize_ai_curl_error` 结果的二次 `"模型请求失败：{}"` 包装；`humanize_ai_curl_error` 补 curl 退出码 5 / 6 / 7 / 28 的白话映射（代理不可用 / 域名解析失败 / 无法连接 / 超时）；`AiPanel.tsx` 改用 `errorDetail`。真机复测：显示「连通失败：无法连接模型服务：代理服务器不可用，请检查系统代理设置」。
- **AI 助教解题实测（真实模型，2026-12-27 晚；证据见走查报告第六节、截图 90–97）**：
  - **存为笔记标题退化（NF-074，P2）**：`src/lib/format.ts` 的 `aiAnswerNoteTitle` 跳过通用标题（题目 / 解答 / 结论…）、把独立公式块（`\[...\]`、`$$...$$`、`\begin{}...\end{}`）连同换行折叠为空格、短行内 `\(...\)` 还原为文字、去掉中文之间残留空格；`AiPanel`「存为笔记」改用 `prevUserQuestion` 作为标题来源（`maxChars` 48），空提问才回退回答。实测标题由「AI 解答：题目 / 求矩阵 / 求特征值」变为「AI 解答：求矩阵 A = [[2,1,0],[0,2,0],[0,0,3]] 的特征值与特征向量…」。
  - **闪卡背面在公式块中间截断（NF-075，P1）**：`distillAiFlashcardAnswer` 的 `clip` 改为按「完整公式块 / 正文」单元累加，公式块不可切分；结论为整段公式且 ≤ `2×maxChars` 时整块保留，正文+公式则截在公式块之前，仅正文按句末截断。修复前背面 199 字停在 `c\neq 0;`、`\[` 未闭合，复习页显示原始 LaTeX（`.katex`=0）；修复后背面为完整 257 字 `\boxed{\begin{aligned}…\]`，复习页 KaTeX 正常渲染。
  - **无结论小节时闪卡默认背面取到铺垫句（NF-076，P2）**：无「要点 / 结论 / 答案」等小节时优先取最后一个含 `\boxed{` 的段落，其次取最后一个含「综上 / 因此 / 所以 / 结论 / 答案」的段落（排除「补充：」），再回退首段；修复前默认背面是「设 \[A=…\] .」，修复后是完整 boxed 结论。
  - **AI 隐私提示与实际请求地址不符（NF-077，P1）**：新增 `isLocalModelEndpoint(providerType, baseUrl)`，仅当类型为 `ollama` 且 Base URL 主机为 `localhost / 127.0.0.1 / ::1` 时才显示「检索到的笔记片段仅在本机处理，不会离开设备」；真实库「本地 Ollama（type=ollama）→ https://api.deepseek.com」此前误称不出本机，现显示「隐私提示：提问时会将检索到的相关笔记片段发送给当前所选的模型服务。」（截图 97）。
  - **实测通过项**：真实 DeepSeek 流式回答 4.6–5.2 s 完成、KaTeX 45–148 节点且无 Markdown/LaTeX 源码残留、线代题数学结论正确、存为笔记落库 2323 字、转为闪卡草稿（正面=提问、背面=boxed 结论）并保存成功、闪卡页翻面正常渲染。测试条件：沙箱内用最小白名单环境变量启动应用 + 本地 Node 转发 `127.0.0.1:18080 → https://api.deepseek.com`（不改 api_key），转发日志均 200。

### 新增（2026-12-27 晚）— Harness MCP 解题：按最初设计把题目页 / 闪卡列表交给电脑上的 Harness（WorkBuddy / DeepSeek Harness 等）

> 用户指出最初设计：NoteForge 通过 MCP 把题目和闪卡列表发给电脑上的 harness（不限于 DeepSeek，也可以是 WorkBuddy 等），由 harness 处理并写回「闪卡背面 + 解答笔记」。本轮按最初设计从零落地并真机实测（台账 NF-078）。

- **触控设备顶栏图标按钮图标偏左（P2，真机复测）**：`index.css` 粗指针媒体查询 `button:not(.nf-compact-btn)` 强制 `min-width: 44px`，顶栏主题 / 分屏 / 检索 / Harness / 设置 按钮为 `inline-flex items-center` 且无 `justify-center`，34px 内容被撑到 44×44 后贴着左侧、右侧多出约 10px。`TopBar.tsx` 五个按钮补 `justify-center`；平板 PA2473 复测图标与「设置」按钮同高并水平垂直居中，Windows 安装包与 Android arm64 debug 包已重打。
- **安装包内置 MCP 服务（可分发）**：同一 Cargo 包的第二个 bin `noteforge-mcp.exe` 会被 `tauri build` 自动当作 external binary 打进 MSI / NSIS 并安装到 `%ProgramFiles%\NoteForge\`（与 `noteforge.exe` 同目录），无需改 `tauri.conf.json`（实测给 `bundle.resources` 加同源同目标会触发 WiX ICE30 重复组件报错，已撤销）。此前 2026-12-27 上午打制的 0.4.8 安装包早于 MCP bin 加入、不含该文件，现已重打：`NoteForge_0.4.8_x64_en-US.msi`（8.54 MiB）、`NoteForge_0.4.8_x64-setup.exe`（5.10 MiB）。接收方装完后「接入 Harness」即为「已就绪」，片段里的 `command` 与 `NOTEFORGE_DATA_DIR` 由 `harness_mcp_info` 按其本机路径动态生成，无需手改。
- **本地 MCP Server（stdio）`noteforge-mcp.exe`**：新增 bin `src-tauri/src/bin/noteforge-mcp.rs`（JSON-RPC 2.0 按行 JSON，stdout 仅协议、诊断走 stderr；与桌面应用共用 `%APPDATA%\com.noteforge.zhishu\noteforge.db`，可用 `NOTEFORGE_DATA_DIR` 覆盖；支持 `--help` / `--version`）。暴露 7 个工具：`list_bookshelf`（科目文件夹与文档列表）、`get_pending_study_tasks`（取待整理任务并置为 running）、`render_pdf_page`（返回带手写 / 高亮批注的整页合成图 image/png + 摘录 / 批注文字上下文；无截图时给引导提示）、`save_markdown_note`（写回解答笔记并自动附 `来源：[[doc:<id>#<page>|…]]`）、`create_flashcards`（批量写 `source_type=qa` 闪卡进 FSRS 队列）、`complete_study_task`、`fail_study_task`；`initialize` 返回中文 instructions 说明取任务 → 看题 → 写回 → 收尾流程。
- **待整理队列与写回（schema v7）**：新增迁移 `0007_harness_tasks.sql`（`harness_tasks` 表 + 状态索引 + 来源页索引，本地表不进 sync-v2）；新增 `src-tauri/src/db/harness.rs`（`create_task / list_tasks / get_task / pending_tasks / save_note / create_cards / complete_task / fail_task / cancel_task / delete_task / find_capture / page_context`）：任务快照所选闪卡正反面、校验来源文档、按 输入课程 → 首张闪卡 → 来源文档 → 首门课程 解析归属；写笔记时校验文档归属并在正文末尾追加可跳回原题的来源链接；创建闪卡自动关联任务及其笔记；`result_json` 记录 noteId / noteTitle / cardsCreated / cardIds / summary。
- **Tauri 命令与接入信息**：`commands/harness.rs` 注册 `create_harness_task / list_harness_tasks / get_harness_task / complete_harness_task / fail_harness_task / cancel_harness_task / delete_harness_task / harness_mcp_info`（返回 `noteforge-mcp.exe` 路径与是否存在、数据目录、工具列表、可直接粘贴的 WorkBuddy `mcp.json` 片段与 DeepSeek Harness `cordis.patch.yml` 片段、一句话指令）。
- **前端入口**：
  - 阅读器工具栏新增「交给 Harness」：整页合成截图（PDF 位图 + 高亮 + 手写墨迹）保存为截图摘录、本机 OCR 文字（≤4000 字）作为题目上下文，写入待整理队列并 toast 反馈（`composePagePng` 从原截图逻辑抽出，截图记笔记行为不变）。
  - AI 助教回答操作区新增「交给 Harness 整理」：把用户提问（回退回答首行）入队。
  - 闪卡页新增「交给 Harness」→ 打开 Harness 面板「发送闪卡」：勾选闪卡（正反面快照）+ 可选补充要求 → 入队。
  - 顶栏新增「Harness」入口与等待数徽标；新增 `HarnessPanel.tsx` 三个分区：待整理队列（状态、来源页、截图标记、结果笔记可点开、新增闪卡数、取消 / 二次确认删除）、发送闪卡、接入 Harness（可执行文件状态、工具 chips、一键复制 WorkBuddy / DeepSeek Harness 配置与指令）。
  - `App.tsx` 每 2.5 s 轮询 `list_harness_tasks`（页面隐藏时暂停），任务签名变化即 `bumpAll()` + 刷新课程 / 系统计数，任务转 done 时 toast「Harness 已完成「…」：笔记「…」、N 张闪卡已写回」；新增纯函数模块 `src/lib/harness.ts`（`parseDocWikilink / harnessTaskSignature / countOpenHarnessTasks / describeHarnessCompletion`）。
  - 笔记来源链接跳回原题：`MathRichText` 识别 `[[doc:<id>#<page>|<label>]]` 并显示可读标签（title「回到原题：…」），`NotePanel` 经 `onOpenDocPage` 让 `App` 切到「阅读 / 手写」并带页码打开阅读器。
- **真机实测（2026-12-27 晚；证据 REVIEW.md 第七节、截图 10–14）**：真实 release 应用 + 真实库（v5 → v7 自动迁移 + 迁移前快照）；DeepSeek Harness headless 用 `--patch` 临时挂载 `noteforge-mcp.exe`（不改用户 profile 配置），真实模型 47 s 完成 8 次 MCP 工具调用：读第 1 页截图 + OCR 上下文解出行列式例 1.1（答案 `\boxed{2}`）、写回含完整推导与来源链接的笔记 + 2 张闪卡；补全 2 张闪卡背面并写回笔记 + 2 张完善闪卡；应用保持打开，2.5 s 内队列徽标消失、笔记与闪卡列表自动刷新，Harness 面板显示「已完成 + 解答笔记 + 新增 2 张闪卡」，点笔记来源链接回到做题本第 1 页。测试后真实库 / localStorage / clips / backups / dsh 配置全部还原。
- **如实记录的边界**：① `noteforge-mcp.exe` 目前与 `noteforge.exe` 同目录产出（`src-tauri/target/release/`），尚未打进 MSI / NSIS 安装包；「接入 Harness」面板会显示路径与「未找到」提示。② `render_pdf_page` 的截图依赖学生在阅读器点「交给 Harness」或「截图记笔记」生成的整页合成图，服务端不自行栅格化 PDF；没有截图时只返回文字上下文并提示。③ 扫描页的 OCR 文字可能有错字（队列里以 OCR 文字作为题目摘要），实测 Harness 直接读取了页面截图，解题不受影响。④ 在 Git Bash 里用带空格的参数调用 `dsh.cmd` 会因启动器引号问题失败，本轮通过 stdin（`dsh ... -`）传入任务；与产品代码无关。

### 修复（2026-12-27 晚）— 折叠屏 / 平板竖屏尺寸复测发现的两处回归（NF-079）

> 起因：顶栏与阅读器加入「交给 Harness」后，用户要求「再跑一遍折叠屏和平板竖屏尺寸」。用真实 release 应用 + 真实库，在 884×1104（折叠屏展开）、380×882（折叠屏合上，`minWidth=380` 的可达下限）、768×1024、820×1180（平板竖屏）四个触控视口逐个冷启动走查（脚本 `.box-agent-scratch/ux10/sizes.mjs`，报告 `sizes-report.json`，截图 `docs/ux-review-2026-12-27/shots/size-*` 共 28 张），发现两处由新按钮挤占宽度引起的回归并修复。

- **阅读器顶栏溢出，返回按钮被盖住、尾部按钮出屏（NF-079，P1）**：顶栏单行内容宽 895px 且不换行不滚动，右组 `shrink-0` 把左组 `min-w-0` 压成 0 → `返回书架` 在四个尺寸都被缩放控件盖住（x 12+44 与「缩小」x 25 重叠）；884 裁「分屏笔记」11px，820 裁 75px，768 裁「交给 Harness」47px（只剩「交给 H」）与整个「分屏笔记」，380 下「下一页 / 划词·手写 / 截图记笔记 / 交给 Harness / 分屏笔记」全部出屏不可达。修复（`DocumentReader.tsx`）：顶栏改 `min-h-12 flex-wrap`，左组 `flex-1`（返回 + 完整标题），右组 `basis-full lg:basis-auto`（<lg 独占第二行、内部可换行）；`截图记笔记 / 交给 Harness / 分屏笔记` 在 <lg 只显示图标（相机 / 星光 / LayersIcon）并补 `aria-label`，≥lg 恢复文字；「分屏笔记」补图标。
- **顶栏 `NoteForge` 品牌被导航遮挡（NF-079，P1）**：新加的 Harness 按钮（85px）把左组挤到 126px（768）/ 178px（820），品牌右缘 187px 被导航盖住 61px / 9px（截图上只剩「No」/「NoteForg」）。修复（`TopBar.tsx`）：`分屏 / 检索 / Harness` 文字在 <lg 隐藏（保留图标 + `title` + 新增 `aria-label`），`设置` 保留文字；768 下导航左缘回到 203px，品牌完整。
- **复测（修复版 release 19:32 构建）**：四尺寸阅读器顶栏 `scrollWidth == clientWidth`，`返回书架` 可见（x 12 / 10），14 个控件全部在视口内；884/820/768 顶栏高 105px（两行），380 高 211px（四行，极端宽度下换取全部控件可达）；顶栏品牌 `clippedByNav: false`（导航左缘 261 / 203 / 229，品牌右缘 187）；四尺寸首页 / 文档 / 闪卡 / AI / Harness 面板均无横向溢出，UI 文字 <12px 为 0，可点控件 <44×44 为 0；侧栏抽屉 320px + 遮罩可点关；Harness 面板四尺寸完整在视口内；`npm run qa` 28/28 + 53/53。
- **如实记录（未改，备查）**：文档卡标题 `line-clamp-2` 在 884 / 820 / 768 / 380 分别有 6 / 8 / 10 / 21 个长标题需 3 行以上被裁（如超长副标题教材 PDF）；380 下「截止事项」说明文字 `truncate` 被裁 5px、今日卡文案列约 150px 偏窄、资料卡标题可用宽约 60px；380 阅读器 PDF 页宽 284px、文字层中位数 5.0px，只能看轮廓（物理宽度限制）。

### 自动化误报澄清（非缺陷）

- **错因多选**：仅在同一 JS tick 内同步连点两次时闭包读到旧 props 覆盖；真实点击间隔 180 ms 复测「概念不清 + 计算失误」两个 `aria-pressed` 均为 true，保存后数据库两个标签齐全。
- **每日目标 Enter**：`<form onSubmit>` + `type="submit"` 对真实按键生效（CDP `Input.dispatchKeyEvent` 实测输入 45 后按 Enter 保存为「每天 45 张」）；脚本 `dispatchEvent` 不触发隐式提交。

### 测试与构建

- `npm run build`（tsc + vite）0 错；`npm run qa`：`qa/pure.mjs` **24/24**（新增 NF-074 ×2、NF-075、NF-076、NF-077）+ `qa/smoke.mjs` **49/49**；`cargo test --manifest-path src-tauri/Cargo.toml --offline`：**27 单测**（新增退出码 5 断言）+ 45 集成 + 1 ignored 全部通过（AI 实测轮未改 Rust）。
- `npx tauri build --no-bundle` 产出修复版 `noteforge.exe`（15,944,192 字节，2026-12-27 17:26，SHA-256 `f9f1bce041f41d7d013077213b9a8d16d77b335ab9f18a0f14c8c2f268fb90d1`）；未升版本号、未重打 MSI/NSIS。
- 走查后已还原真实库与本地存储：数据库三文件与快照逐字节一致（`bb1b86f6…` / `705460c6…` / `294463fb…`，schema v5、notes live 1、docs live 21、excerpts live 2、flashcards 0、courses live 7、sync_changes 470、integrity ok）；localStorage `leveldb/` 9 文件还原；删除本轮 2 张截图与 2 个迁移前快照，`clips/` 2 张、`backups/` 11 项。AI 解题实测后再次还原（provider `base_url` 回到 `https://api.deepseek.com`，测试期间的笔记 / 闪卡 / 会话 / 消息全部回滚，三文件哈希与快照一致）；本地转发服务已停止、`noteforge.exe` 已退出。
- **Harness MCP 轮（2026-12-27 晚）**：`npm run qa`：`qa/pure.mjs` **28/28**（新增 H-01~H-04：`parseDocWikilink`、任务签名、等待数统计、完成文案）+ `qa/smoke.mjs` **53/53**（新增 H1~H4：Harness 面板队列 / 发送闪卡 / 接入信息 / 取消任务）；`cargo test --manifest-path src-tauri/Cargo.toml --offline`：**30 单测 + 4 个 MCP 服务单测 + 45 集成 + 1 ignored**（新增 `db/harness.rs` 3 个生命周期 / 校验 / 取消与页面上下文单测、`noteforge-mcp` 4 个协议与端到端工具流单测；`tests/db_integration.rs` 的恢复版本断言改为 `migrations::latest_version()`）；`npx tauri build --no-bundle` 产出 `noteforge.exe`（16,127,488 字节，2026-12-27 19:08，SHA-256 `aeecc95f82701c10c28e15196d519abc312bb4362b74f41c939a408c9356cf63`）与 `noteforge-mcp.exe`（2,677,760 字节，SHA-256 `946db2451aaa9e2fd4205754f03fa2f100efa12fbe9ed34d1ad9b781e09d7655`），版本号仍为 0.4.8，未重打 MSI/NSIS。真实库已再次还原：`noteforge.db` 与快照逐字节一致（SHA-256 前缀 `c8cfd55268d4`，schema v5，无 WAL/SHM），localStorage 9 文件、`clips/` 2 张、`backups/` 11 项（v5→v7 迁移前快照已删），`~/.dsh/profiles/headless/cordis.patch.yml` 仍为 `[]`。

## v0.4.8（2026-12-27）— 云同步省流量：仅文字同步开关 + 单本附件按需传云 / 下载

### 新增（2026-12-27 用户提问「怎么直接让 NOTE 上传云？」→ 坚果云免费版仅 1 GB/月上传额度，确认选择「文字走坚果云 + PDF 不上云」）

- **WebDAV 同步新增「同步 PDF / 图片附件」开关**：`app_settings.webdav_sync_attachments`（`"0"` = 仅同步文字；缺省 / `"1"` = 同步附件，保持旧行为）；Rust 新增命令 `set_webdav_sync_attachments(enabled)`（`commands/sync.rs` + `lib.rs` 注册），`get_webdav_config` / `WebDavConfigView` 回传 `sync_attachments`。
- **仅文字同步模式**：`webdav_sync_with_storage` 仍合并设备流（课程 / 笔记 / 文档元数据等文字照常同步），跳过附件上传与下载并计数 `skipped_uploads / skipped_downloads`；`WebDavSyncReport` 新增 `sync_attachments / skipped_uploads / skipped_downloads`；前端 `webdavSync.ts` 在仅文字模式下把同步结果文案改为「仅同步文字（本次跳过本机附件 X 本、云端附件 Y 本，可在设置→同步或书架单本「传云」/「下载」）」。笔记 / 闪卡 / 摘录 / 批注等文字通常仅几百 KB，适合坚果云免费版每月 1 GB 上传额度。
- **单本附件按需传输**：新增 Rust 命令 `webdav_upload_document(document_id)`（算 SHA-256 → `record_local_attachment_hash` 写 `documents.file_hash` 与 `sync_attachments` → MKCOL → HEAD 已存在则「无需重复上传」→ 分块续传 / 整文件 PUT）与 `webdav_download_document(document_id)`（要求 `file_hash`；本机已有且校验一致则「无需下载」；下载到 `.part` 校验 SHA-256 后原子替换；blob 404 回退旧版 `/noteforge/library/<name>`；都 404 提示先在存有该 PDF 的设备上「传云」）；返回 `AttachmentTransferResult { document_id, file_name, bytes, message }`。`api.ts` 增加 `setWebdavSyncAttachments / webdavUploadDocument / webdavDownloadDocument`。
- **仅云端文档识别**：`DocumentItem.local_available`（后端 `map_document` 以 `Path::is_file() || scratch://` 计算）；前端 `isCloudOnlyDoc` = `localAvailable === false && !scratch://`。`DocumentPanel` 对仅云端文档显示「仅云端」徽章与「点击从云端下载」浮层，点击先下载成功再打开；`App.tsx` 新增 `handleDownloadDocument`（toast 结果并刷新书架）。
- **设置 → 同步面板**（`SelfTestPanel.tsx` → `SyncSettingsPanel`）：标题随开关显示「文字 + PDF / 图片附件」或「仅同步文字」；checkbox `webdav-sync-attachments` 与说明（关闭后只同步文字，PDF 可单本「传云」/「下载」）；切换提示位于 checkbox 下方；新增「单本附件（按需上传 / 下载）· 本机 N 本 / 仅云端 M 本」列表，本机行「传云」、仅云端行「下载」，逐行显示「本机已有」/「仅云端 · 本机未下载」。
- **样式**：Tailwind 调色板无 `ocean` 色（`bg-ocean-500/90` 不生成 CSS），书架「仅云端」徽章改用 `bg-ink-900/80 text-paper-50`，同步面板按钮统一中性 ink 样式。

### 测试与构建

- `cargo test --manifest-path src-tauri/Cargo.toml --offline`：**27 单测**（新增 `text_only_mode_skips_attachments_and_single_document_transfer_works_on_demand`：A 设备有 PDF + 开关关 → 不上传 blob、`skipped_uploads == 1`；B 设备空库 → 文字照常同步、`skipped_downloads >= 1`、文档 `local_available == false`；B 下载报「云端没有」；A 手动上传 → blob 落地、重复上传「无需重复上传」且 PUT 仅 1 次；B 手动下载 → 字节一致、`local_available` 变 true、再下载「无需下载」）+ 45 集成 + 1 ignored 全部通过；`FakeStorage::propfind` 修正为返回去 scheme+host 的绝对路径 href。
- `npx tsc -p tsconfig.json --noEmit` 0 错；`npm run build` 通过；`npm run qa`：`qa/pure.mjs` 19/19 + `qa/smoke.mjs` **49/49**（新增 5b-3：开关默认勾选与文案、关闭后标题 / 提示变化、本机「传云」、仅云端行「下载」变本机、书架「仅云端」徽章与浮层；mock 新增 `save_webdav_config / set_webdav_sync_attachments / webdav_upload_document / webdav_download_document / webdav_sync_now` 与仅云端文档夹具）。
- 版本号 0.4.8（`npm run version:set -- 0.4.8`）；`npx tauri build` 产出 `NoteForge_0.4.8_x64_en-US.msi`（6,508,544 字节，SHA-256 `c816c6b7a3b6f24f114c7ec260abdc95bf638e44d0b45724635125fd68b302a3`）与 `NoteForge_0.4.8_x64-setup.exe`（5,043,288 字节，SHA-256 `cc2ce21d76cfe196e75311d2a93f38cadd62e0c32cae799ebf71a4193e83e248`），`noteforge.exe` 15,852,032 字节（2026-12-27 11:07 构建，SHA-256 `f03610437fae4a59446c32fb29f98ddc5479d9310b02daaff44c8649f65506e8`）。
- 真机验收（2026-12-27，release 0.4.8，Windows，真实本地库 schema v5 → 自动迁移 v6）：证据 `docs/verify-0.4.8-2026-12-27/VERIFY.md` 与 `shots/72–75`——冷启动迁移到 v6；插入演示仅云端文档后书架显示「仅云端」徽章与「点击从云端下载」浮层；点击卡片走下载链路，因真实库遗留 WebDAV 地址 `http://192.168.2.103:8765` 不可达而 toast 报错「下载附件失败：…WebDAV 网络错误…」、徽章保留、未生成本机文件；设置 → 同步开关默认勾选、标题「文字 + PDF / 图片附件」、列表 22 行（本机 21 / 仅云端 1）；关闭开关 → 标题「仅同步文字」、提示「已切换为仅同步文字…」、DB `webdav_sync_attachments = '0'`；再开恢复。测试后已还原数据库三文件（与快照逐字节一致：`bb1b86f6…` / `705460c6…` / `294463fb…`，schema v5、docs live 21、演示文档 0、sync_changes 470、integrity ok）、localStorage，并删除本轮迁移前快照，`backups/` 回到原有 11 项。
- 边界（如实记录）：真实云端单本「传云」/「下载」未在真机实测（遗留地址不可达，未改用户真实设置），由 Rust 单测（FakeStorage 整文件 / 分块往返）与 smoke 覆盖；仅云端文档在 WebDAV 不可达 / 未配置时无法打开，错误文案沿用底层「WebDAV 网络错误」偏技术化，`load_webdav_settings` 未校验非 `http(s)` 地址；`clips/` 与 `noteforge_ink/` 仍不走 WebDAV；仅文字同步下远端文档元数据仍导入并显示「仅云端」属预期；Android 端未实测；桌面双击启动未在本轮直接验证。

## v0.4.7（2026-12-26）— 加固存档：备份补全截图/手写并校验、未变附件硬链接复用、保留 N 份 + 清理旧备份

### 修复与加固（2026-12-26 用户指令「加固存档」，确认范围：备份补全 + 校验 / 备份瘦身 + 轮转）

- **完整备份补全 `clips/` 与 `noteforge_ink/`**：此前完整备份只打包 `library/`（PDF/图片），恢复后截图笔记原图（`clips/clip-*.png`）裂图、手写页墨迹（`noteforge_ink/*.json`）丢失。`src-tauri/src/db/system.rs` 的 `backup_database` 现在遍历 `library/`、`clips/`、`noteforge_ink/` 三类目录；`manifest.json` 升级为 `version: 2`，`rel_path` 相对备份包根目录（`library/…` / `clips/…` / `noteforge_ink/…`）；`covers/` 为可重新生成的封面缓存，不入包。`BackupResult` 新增 `clipCount / inkCount / reusedCount / reusedBytes`，备份 toast 显示「含 N 个附件，截图 X，手写 Y，复用 Z 个未变文件」。
- **向后兼容**：`version: 1` 旧备份包仍按 `library/<relPath>` 校验与恢复（旧包本就没有截图/手写，恢复不会删除数据目录中已有的 `clips/`、`noteforge_ink/`）；无 manifest 的极旧包回退为按目录复制。`restore_backup` 按清单校验并还原三类目录；`BackupEntry` 新增 `kind`（`bundle / legacy / premigrate`）与 `clipCount / inkCount`。
- **单项校验**：新增 Rust 命令 `verify_backup(file_name)` → `BackupVerifyReport { ok, kind, checkedFiles, checkedBytes, schemaVersion, problems }`（`commands/system.rs` + `lib.rs` 注册 + `api.ts` 封装）；一次收集全部问题（数据库校验值、SQLite `integrity_check`、清单路径安全、每个附件存在性 / 字节数 / FNV-1a 校验值），只读不改文件；恢复流程复用同一 `check_manifest`。设置 → 备份与导出列表每行新增「校验」按钮与行内结果（通过显示文件数与大小，失败列出前 2 项问题），不再等到恢复时才发现损坏。
- **未变附件硬链接复用（备份瘦身）**：备份前扫描已有备份包清单建立 `(bytes, checksum) → 文件` 索引；新附件先算源文件校验值，命中候选后**先校验候选内容再 `fs::hard_link`**，跨卷 / 不支持 / 候选损坏时回退为复制。真实数据实测：新备份逻辑大小 2.86 GB，但 25 个未变 PDF 与旧包共享同一 inode（`nlink = 2`），备份前后磁盘可用空间变化约 −13.5 MB（此前每次备份整包复制 2.8 GB）；恢复前自动安全快照同样复用硬链接。
- **轮转清理**：新增 Rust 命令 `prune_backups(keepN, dryRun)` → `PruneReport { dryRun, keepN, kept, skippedPremigrate, removed[], freedBytes, problems }`；按文件名（ISO 时间戳）倒序保留最近 `keepN` 份（最小 1），**迁移前快照（`noteforge-backup-premigrate-*`）始终保留**；`dryRun` 只返回待删清单与预计释放量（共享硬链接附件计 0，按清单内容估算）；设置 → 备份与导出新增「保留最近 N 份（1/2/3/5/10）+ 清理旧备份」→ 预览确认框（逐条列出待删项与释放量）→「确认清理 / 取消」，确认后刷新列表并 toast「已清理 N 份旧备份，释放约 X」。
- **界面**：`SelfTestPanel.tsx` 备份说明文案更新为「`library/` 原始 PDF/图片 + `clips/` 截图笔记原图 + `noteforge_ink/` 手写墨迹 + `manifest.json`，未变附件硬链接复用」；`SettingsModal.tsx` 透传 `onVerifyBackup / onPruneBackups`；`App.tsx` 新增 `handleVerifyBackup / handlePruneBackups`。

### 测试与构建

- `cargo test --manifest-path src-tauri/Cargo.toml --offline`：26 单测 + **45 集成**（新增 `backup_bundle_includes_clips_and_ink_and_restores_them`、`second_backup_reuses_unchanged_assets_via_hardlink`、`prune_backups_keeps_newest_n_and_premigrate_snapshots`、`verify_and_restore_accept_v1_manifest_bundles`）+ 1 ignored 全部通过。
- `npx tsc -p tsconfig.json --noEmit` 0 错；`npm run build` 通过；`npm run qa`：`qa/pure.mjs` 19/19 + `qa/smoke.mjs` **48/48**（新增 5b-2：备份列表分类展示、单项校验结果与 toast、清理旧备份预览 / 取消 / 确认 / 列表刷新；mock 新增 `verify_backup / prune_backups` 与 5 条备份夹具）。
- 版本号 0.4.7（`npm run version:set -- 0.4.7`）；`npx tauri build` 产出 `NoteForge_0.4.7_x64_en-US.msi`（6,512,640 字节，SHA-256 `9e74bec85a6dbf5d482a8e2fa129945444ede2355faf6474c115ca6a6b6db7fc`）与 `NoteForge_0.4.7_x64-setup.exe`（5,043,749 字节，SHA-256 `cee01aec0fdfbaaeb618fb8fc85fa5efb2fee8470b12b696d63c025c1f4d37a1`），`noteforge.exe` 15,918,592 字节（2026-12-26 22:45 构建，SHA-256 `80df19280a8febf9e43a2a10b58c8ec8b0b3f31a887b4dd9560c4d4d63f500cb`）。
- 真机验收（2026-12-26，release 0.4.7，Windows，真实本地库 schema v5 → v6）：8 项全部通过，证据 `docs/verify-0.4.7-2026-12-26/VERIFY.md` 与 `shots/66–71`——备份列表 12 项分类展示与旧版兼容；旧 v1 大包 17 s / 旧 `.db` / 迁移前快照单项校验通过；新备份含 37 个附件（library 27 + 截图 2 + 手写 8）、复用 25 个未变 PDF（`nlink = 2`，实际新增占用约 3 MB 而非 2.8 GB）；新包校验 38 个文件 4 s 通过；保留 2 份预览显示将删 7 份 / 释放约 2.9 MB（取消未删）；从新包恢复自动生成安全快照（同样硬链接复用）且 11 个抽样资产哈希与恢复前一致。测试后已还原数据库三文件（与快照逐字节一致：`bb1b86f6…` / `705460c6…` / `294463fb…`，schema v5、integrity ok、sync_changes 470）、localStorage，并清理本轮产生的备份文件，`backups/` 回到原有 11 项、旧包文件 `nlink` 恢复为 1。
- 边界（如实记录）：`covers/` 不入备份（可重建缓存）；旧 v1 包恢复只含 `library/`；清理释放量为按清单估算（共享硬链接附件计 0，旧版独立副本场景可能偏保守）；真实目录只验证了清理预览与取消，实际删除由集成测试覆盖；硬链接依赖同卷且支持硬链接的文件系统（否则回退复制）；Android 端未实测；桌面双击启动未在本轮直接验证（自动化会话驱动 release exe 需 `--no-sandbox`，仅驱动参数）。

## v0.4.6（2026-12-26）— 学生补缺第二批：错题错因与转闪卡、摘录/笔记转闪卡、DDL 清单、每日复习提醒、暗色模式

### 新增（2026-12-26 用户指令「完善功能」，按学生差距评审 SG-05 ~ SG-09 落地）

- **SG-07 摘录 / 笔记一键转闪卡**：新增共用预览弹窗 `src/components/FlashcardDraftModal.tsx`（正面 / 背面可改，空内容拦截，保存中禁用）。
  - `DocumentPanel` 摘录弹窗每条新增「生成闪卡」：默认草稿取摘录首句作正面、完整摘录作背面（自动去掉 `noteforge-clip://` 截图行与 `> 图内文字（OCR）：` 前缀），保存时写 `source_type='excerpt'` 并关联 `excerpt_id`。
  - `NotePanel` 笔记卡片操作区新增「生成闪卡」：正面默认笔记标题（「未命名笔记」时取正文首句）、背面为清理后的正文，保存时写 `source_type='manual'` 并关联 `note_id`，同时复制笔记标签。
  - 纯函数草稿生成位于 `src/lib/flashcardDrafts.ts`（`draftFlashcardFromExcerpt / draftFlashcardFromNote / firstSentence / cleanDraftBody`）；AI 挖空仍走 AI 助教既有「转为闪卡」。
- **SG-05 错题闭环（轻量版）**：错因以 `错因：概念不清 / 计算失误 / 审题偏差 / 记忆遗忘 / 方法不会` 标签存进既有 `notes.tags`（零 schema 改动，随笔记同步 / 全文检索 / 回收站）；`src/lib/mistake.ts` 提供解析 / 切换 / 掌握状态纯函数。
  - 新建与编辑错题笔记时显示错因多选（`MistakeReasonPicker`）；卡片头部显示「错因：…」chip 与掌握状态（`未掌握 · 尚无闪卡` / `未掌握 · 复习中 N 张` / `已掌握 · N 张闪卡`，按关联闪卡是否全部进入 Review 判定），普通标签列表不再混入错因标签。
  - 「错题」类型筛选下新增「只看未掌握 (N)」开关；错题卡片「生成闪卡」保存后掌握状态即时刷新；错题重练通过关联闪卡进入闪卡复习完成。
- **SG-06 作业 / 考试 DDL 清单**：schema v6 新增 `deadlines` 表（`src-tauri/migrations/0006_deadlines.sql`，`course_id` 外键 `ON DELETE SET NULL`）；Rust 新增 `db::deadlines`（标题 ≤120 字、只接受真实存在的 `YYYY-MM-DD` 日期、校验课程存在且未删除）与命令 `list_deadlines / create_deadline / update_deadline / delete_deadline`（`commands/deadlines.rs`，`lib.rs` 注册）；`api.ts` 增加对应封装。
  - 首页笔记 tab 今日条下方新增 `src/components/DeadlineStrip.tsx`：逾期红、今天 / 3 天内黄、以后中性、已完成灰；支持内联添加（标题 / 课程可选 / 日期，默认选中当前课程与一周后）、勾选完成、查看已完成、超过 3 项可展开、二次确认删除。
  - 边界（如实记录）：`deadlines` 目前仅本机，未纳入 sync-v2 变更流；硬删除不进回收站；随 SQLite 备份 / 恢复整体保留。
- **SG-08 每日复习提醒**：`src/lib/reminder.ts`（localStorage `noteforge:reminder`，默认关闭、默认 20:00，非法时间回退 20:00，仅显式 `enabled: true` 生效）；设置新增「偏好」分组（`src/components/PreferencesPanel.tsx`）。
  - 到点且今日计划未完成（`todayRemaining > 0`）时，顶栏下方显示提醒条：剩余张数 +「去复习」（直达今日复习队列）+「今天不再提醒」（`noteforge:reminder-dismissed:<本地日期>` 只忽略当天）；30 秒轮询，修改设置立即重算。
  - 边界：仅应用打开时生效的页内提醒，不发送系统通知（系统通知需引入额外插件，本轮未加依赖）。
- **SG-09 暗色模式**：`tailwind.config.js` 的 paper / ink / amber / vermilion / emerald / violet / sky / red 调色板改为 CSS 变量（`rgb(var(--c-*) / <alpha-value>)`），`src/index.css` 定义 `:root` 亮色与 `html.dark` 暗色两套 token：暗色下 paper 变深色表面、ink 变浅色文字，二者角色互换，既有 `bg-paper-*` / `text-ink-*` 自动适配；强调色文字档提亮，实心按钮底色保持以保白字可读。
  - 全量替换 `bg-white` 与阅读器 / 手写 / Toast / 侧栏等硬编码浅色背景为 `paper-*` token；ink 深底上的 `text-white` 改为 `text-paper-50`；`paper-canvas` 点阵与滚动条颜色改走 `--canvas-dot / --scrollbar-thumb`。
  - `src/lib/theme.ts`（浅色 / 深色 / 跟随系统，localStorage `noteforge:theme`，只影响本机）；`main.tsx` 在首帧前应用避免闪烁；顶栏新增月亮 / 太阳快捷切换（`data-testid="theme-toggle"`），设置 → 偏好提供三选一（`theme-mode-light / dark / system`）。
  - 边界：PDF 页面本身为白底内容；`ocean-*` 类原本未在 Tailwind 配置中定义，本轮未改动其既有表现。
- **其他**：`TopBar` 激活 tab 增加 `aria-current="page"`（可访问性与 QA 选择器更稳）；设置分组由 4 组变为 5 组（同步 / 备份与导出 / 数据与回收站 / 偏好 / 诊断）；`restore_backup` 与迁移测试的 schema 版本断言更新为 v6，v4 升级测试改名 `sync_v2_v4_database_upgrades_to_latest_with_snapshot_and_data`。

### 测试与构建
- `npx tsc -p tsconfig.json --noEmit` 0 错；`npm run build` 通过；`npm run qa`：`qa/pure.mjs` 19/19（新增 SG-05/06/07/08/09 共 9 条纯函数检查）+ `qa/smoke.mjs` 47/47（新增截止事项 4 条、错题 2 条、笔记转闪卡 2 条、摘录转闪卡 2 条、暗色 / 偏好 / 提醒 4 条；mock 后端新增 deadlines / create_note / create_flashcard / list_excerpts）。
- `cargo test --manifest-path src-tauri/Cargo.toml --offline`：26 单测（新增 `db::deadlines` 2 条）+ 41 集成（新增 `deadline_crud_ordering_filter_and_validation`）+ 1 ignored 通过。
- 无头浏览器（768 粗指针 / 1440 桌面）截取浅色与深色首页、文档页截图目检：暗色下顶栏、今日条、截止事项条、笔记卡片、Toast、文档架对比度正常；浅色下 `bg-white → paper-50` 后整体更偏暖白、无布局回归。
- 版本号 0.4.6（`npm run version:set -- 0.4.6` 写入 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json` / android `tauri.properties`）；`npm run tauri build` 产出 `NoteForge_0.4.6_x64_en-US.msi`（6,488,064 字节，SHA-256 `21212a02bac22582e4ed6b4e304188ccf6c2ecc0a5b71b7cd12ee1485ef2df0a`）与 `NoteForge_0.4.6_x64-setup.exe`（5,026,085 字节，SHA-256 `ebe7f6c443b1035e82df1583258326c88a2ff90a49ecc4e5267155749233d6da`），`noteforge.exe` 15,843,840 字节（2026-12-26 21:52 构建，SHA-256 `ca7e0c7e98bbb7bf9cec9ded35f458cec057b29abf76d3d172181b8f6910fd2e`）。
- 真机验收（2026-12-26，release 0.4.6，Windows，真实本地库 schema v5 → v6）：18 项全部通过，证据 `docs/verify-0.4.6-2026-12-26/VERIFY.md` 与 `shots/50–65`——冷启动迁移到 v6 并自动生成迁移前快照 `noteforge-backup-premigrate-v5-to-v6-2026-12-26T14-09-50-823Z.db`（749,568 字节，schema 5，integrity ok）；截止事项 4 条增删改查（逾期红 / 今天与 3 天内黄 / 普通中性 / 已完成灰、展开其余项、二次确认删除、空标题校验、不写 sync_changes）；错题笔记错因多选与编辑、「只看未掌握」、笔记转闪卡后掌握状态变「未掌握 · 复习中 1 张」；摘录转闪卡写 `source_type='excerpt'` + `excerpt_id`；提醒条到点出现（20:00 / 00:01）、未到点（23:59）不出现、「今天不再提醒」写当天 key 且刷新保持、点「去复习」进沉浸复习；暗色切换（顶栏 / 设置三选一 / 跟随系统 / 刷新保持）与首页、设置、闪卡、书架、阅读器逐页目检；浅色无回归。非缺陷观察项 5 条（错因标签仍在标签筛选行、暗色弹窗遮罩呈灰纱、PDF 页面白底、截止表单沿用上次日期、摘录草稿正面取 OCR 首句）。测试数据已全部还原（数据库三文件与快照逐字节一致、WebView2 localStorage 还原）。
- 未做（如实记录）：Android 平板暗色布局与提醒条布局真机实测；自动化会话内驱动 release exe 需额外加 `--no-sandbox` 才能起 WebView2 渲染进程（仅驱动参数，未改产品代码），桌面双击启动 0.4.6 未在本轮直接验证（`explorer.exe <exe>` 在会话隔离下未拉起进程；0.4.5 在 12-24 / 12-25 正常启动，0.4.6 未改启动路径）。

## v0.4.5（2026-12-24）— 学生补缺：截图笔记与手写页可全文检索（本地 OCR 识别图内文字）

### 新增（2026-12-24 用户追问「手写笔记呢？截图的笔记，怎么检索？」，NF-069）
- **NF-069 截图笔记只有图片、正文无文字，全库检索搜不到**：v0.4.3 走查里「搜『复合映射』0 命中」被记为「库内唯一笔记是单张截图、属预期」，实际是缺口——`notes_fts`（fts5 trigram，`content='notes'`）只索引 `title / content_md / tags`，`search_workspace` 只对 `excerpts.content_text`、闪卡正反面、文档标题、批注 `comment` 做 LIKE；截图笔记 = `<APPDATA>/com.noteforge.zhishu/clips/clip-*.png` + `content_md` 里一行 `![…](noteforge-clip://…)`，图片里的字从未进入任何索引；手写是 `annotations.geometry_json` 的墨迹（`anno_type='ink'`），本身无文字。修复：把已有的离线 OCR 能力接到截图链路上。
  - `src-tauri/src/db/documents.rs`：新增 `normalize_ocr_text()`（折叠空白；CJK 与 CJK / 数字 / 中文标点之间的空格去掉，保留 `秩 rank(A)` 这类中英混排可检索性）、`set_excerpt_text_if_empty()`（仅在 `content_text` 为空时写入，幂等）、`list_image_excerpts_without_text()`、`list_notes_with_clip_images()`。
  - `src-tauri/src/commands/documents.rs`：新增 `ocr_clip_text(image_path)`（spawn_blocking 调本机 OCR + 归一化）、`set_excerpt_text(excerpt_id, text)`、`backfill_clip_ocr()`（遍历无文字的图片摘录 → OCR 写 `content_text`；遍历含 `noteforge-clip://` 且尚无 OCR 块的笔记 → 逐个 OCR 并追加引用块，单块上限 1200 字），返回 `ClipOcrBackfill { excerptsFilled, notesFilled, failed }`；`lib.rs` 注册三个新命令。
  - 前端：`api.ts` 加 `ocrClipText / setExcerptText / backfillClipOcr`；`DocumentReader.tsx` 模块级缓存 `canOcrLocally()`（`ocrCapability()` 只探测一次），`insertClipIntoNote()` 支持把识别文字写成 `> 图内文字（OCR）：…` 引用块，`captureClipRegion()` 保存后即调 `ocr_clip_text` 并回写摘录 `content_text`，提示语补「（已识别图内文字，可被检索）」；`SettingsModal` → 诊断新增卡片「截图笔记可检索」+ 按钮「为截图笔记补文字」，`App.tsx` 加 `clipOcrBackfilling` 状态与 toast。
- 测试：`src-tauri/tests/db_integration.rs` 新增 `ocr_text_normalization_keeps_queries_matchable`、`excerpt_text_backfill_fills_only_empty_image_excerpts`。
- 真机（release 0.4.5，真实库）：`ocr_image_local` 对已有截图 1.03 s / 247 字（原文「由 复 合 映 射 的 定 义 可 知」带空格）→ `ocr_clip_text` 0.98 s / 143 字，已归一为「由复合映射的定义可知」；设置 → 诊断点「为截图笔记补文字」3.69 s（按钮「识别中…」期间禁用），toast「已识别 1 篇截图笔记、2 条图片摘录的文字，现在可以检索到」；随后全库搜「复合映射」命中 1 条、摘要「…R）：E X,由复合映射的定义可知，映射…」。新建截图链路复测：第 9 页框选保存后笔记内直接出现 `> 图内文字（OCR）：…`（页面「为一个矩阵…」段），搜「强调矩阵的行数和列数」同时命中笔记（检索命中）与摘录（其他命中 · 摘录 · 第 9 页），搜索耗时 1.2 s 内。OCR 会把公式字母识别成「歹 / 丆 / 孑」等，只影响公式可读性，不影响中文检索；封面级超大标题等极端版面可能识别为空，此时按设计不写 OCR 块、不影响截图本身（截图为 best-effort，失败不阻断）。

### 测试与构建
- `npx tsc --noEmit` 0 错；`npm run qa`：pure 10/10 + smoke 32/32；`cargo test --offline` 24 单测 + 40 集成 + 1 ignored 通过（新增 2 条）。
- 版本号 0.4.5（`package.json` / `package-lock.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json` / android `tauri.properties`）；`npm run tauri build` 产出 `NoteForge_0.4.5_x64_en-US.msi`（6,438,912 字节）与 `NoteForge_0.4.5_x64-setup.exe`（4,992,241 字节），`noteforge.exe` 15,722,496 字节（2026-12-24 18:45 构建，SHA-256 `ADC26DC78F141BB9699688B7E66740371A93980E3143178CE0193BACF02C7109`）。
- **本轮写入真实库**（功能本身要求，非测试污染）：`高等数学…·p.20 笔记` 正文追加 OCR 引用块、该文档 2 条图片摘录补 `content_text`（121 / 247 字）；复测用的 4 张临时截图、1 篇临时截图笔记、4 条临时摘录已全部删除，库里回到 notes 1 条 live / excerpts 2 条 live（均带文字）。改动前快照见 `.box-agent-scratch/ux8/v45/state-before/`（需要彻底还原时可用它覆盖，先退出 NoteForge）。证据见 `docs/verify-0.4.5-2026-12-24/VERIFY.md` 与 `shots`。账号与端到端加密顺延为 v0.4.6。

## v0.4.4（2026-12-24）— 体验补丁：全流程走查发现（AI 回答 Markdown/LaTeX 渲染、PDF 查找缓存与进度、自动同步默认关闭）

### 修复（2026-12-24 真实用户全流程走查，NF-066 ~ NF-068 真机复测关单）
- **NF-066 AI 助教回答把 Markdown / LaTeX 源码原样显示**：`AiPanel` 对助手消息只用行内 `RichText`，而模型回答是完整 Markdown（`## 标题`、`- 列表`、`1.` 步骤、表格、`---` 分隔线）且数学公式用 `\[ … \]` / `\( … \)` 定界——学生看到的是一整段带 `##`、`-`、`\begin{pmatrix}` 的源码，矩阵题基本没法读。修复：`AiPanel` 的助手消息与流式输出改用与笔记一致的 `MarkdownBody`（`expanded`，`className="text-xs leading-relaxed text-ink-800"`）；`NotePanel` 的 `MarkdownBody` 新增可选 `className`（默认样式不变，PDF 文本页 / 笔记卡片不受影响）；`MathRichText.tsx` 的 `RichText` 新增 `\[…\]`（`displayMode` 块级居中、可横向滚动）与 `\(…\)`（行内）两种定界符，KaTeX 渲染；`throwOnError:false` 保证个别未知宏不整段崩。真机（本地 Ollama `deepseek-flash` 同题重问）：回答内 8 个标题、4 条列表、20 处 KaTeX（12 处块级，含 `pmatrix` 矩阵、`\xrightarrow` 行变换、`\operatorname{rank}`），正文无 `## ` / `\[` 源码；流式生成中也按块渲染。
- **NF-067 PDF 页内查找每次全量重扫（185 页教材 1.5–5.2 s / 次）**：`DocumentReader.runFind` 每次查询都从第 1 页起逐页 `getPage + getTextContent` 串行扫描，换一个关键词就要从头再等几秒，且后发查询不会中止前一次扫描。修复：新增 `pdfFindTextRef`（按 `document.id` 隔离的页面文本缓存，文档重载时清空并递增 `findRunRef` 作废旧扫描）；`runFind` 复用已缓存页文本、缺失页按 12 页一批 `Promise.all` 并行提取，每批后更新 `findProgress`；查找面板新增 `data-testid="reader-find-progress"` 的「已扫描 N/总页数 页」进度。真机 185 页《线性代数》：0.4.3 实测 5.19 s（首查）/ 2.92 s / 1.53 s / 2.91 s；0.4.4 首次冷扫描 4.42 s（进度 0→180/185 逐批可见），扫描完成后换词 20 ms（二次型 111 处）、14 ms（行列式 200 处）、13 ms（矩阵的秩 39 处，与 0.4.1 复测的 39 处一致）；点第 5 处命中跳第 6 页并页内高亮、计数「共 39 处 · 第 5 处」。
- **NF-068 「自动同步（每 15 秒）」默认开启与文案相反，且失效 WebDAV 地址每分钟后台重试并常驻报错**：`webdavSync.getAutoSyncEnabled()` 旧实现 `localStorage.getItem(KEY) !== "0"`（未写入即为开启），而设置页文案写「两者默认都不开启…自动同步默认关闭」。本地库 `app_settings.webdav_config` 仍留有 2026-12-23 局域网联调时的 `http://192.168.2.103:8765`，导致每次启动后自动同步按 15 秒节拍（失败后退避 60 秒）访问不可达地址，并在「设置 → 同步」常驻红色「自动同步：无法连接 WebDAV 服务器：连接失败…（服务器地址：http://192.168.2.103:8765）（1 分钟后重试）」。修复：`getAutoSyncEnabled()` 改为仅当存储值为 `"1"` 时开启（异常时 `false`），`SyncSettingsPanel` 的 `autoSyncEnabled` 默认 prop 改为 `false`；用户手动勾选后行为不变（写入 `"1"`，仍 15 秒自动同步 + 失败退避）。真机：旧库（localStorage 无该 key）启动后设置页「自动同步」未勾选、无报错行，等待期间无后台重试；地址与密码等用户配置未改动。

### 测试与构建
- `npx tsc --noEmit` 0 错；`npm run qa`：pure 10/10 + smoke 32/32；`cargo test --locked` 24 单测 + 38 集成 + 1 ignored 通过（本轮未改 Rust）。
- 版本号 0.4.4（`package.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json` / android `tauri.properties`）；`npm run tauri build` 产出 `NoteForge_0.4.4_x64_en-US.msi`（6,414,336 字节，SHA-256 前缀 `c024f42ea368f7b3`）与 `NoteForge_0.4.4_x64-setup.exe`（4,968,593 字节，`dc927c6f45547968`），`noteforge.exe` 15,593,984 字节（2026-12-24 18:07 构建，`1959696c77b82c36`）。
- 走查报告见 `docs/ux-review-2026-12-24-r2/REVIEW.md`（v0.4.3 release 主流程实机走查 + 量化数据 + 截图）；复测证据见 `docs/verify-0.4.4-2026-12-24/VERIFY.md` 与 `shots`；走查与复测后数据库从走查前快照还原（逐表比对 0 差异）、localStorage 还原阅读进度与使用计数、删除体验书签，`covers` 缓存与封面镜像保留。账号与端到端加密顺延为 v0.4.6。

## v0.4.3（2026-12-24）— 体验补丁：每次进入书架不再重新加载封面（localStorage 同步镜像 + 批量读取）

### 修复（2026-12-24 用户反馈「优化速度性能，每次进去都要重新加载缩略图封面」，NF-065 真机复测关单）
- **NF-065 进入书架重新加载封面**：0.4.2 已把封面渲染搬到后台并落盘，但每次进入「阅读 / 手写」时组件封面状态从空开始，由 `requestDocCovers` 逐本调 `read_document_cover`（21 本 = 21 次 IPC 读回 base64），封面到达前先显示骨架卡，观感上就是「每次进去都重新加载一遍」。修复：
  - `src/lib/pdfThumb.ts`：新增 localStorage 同步镜像 `noteforge:covers:v3`（`{ docId: { u: updatedAt, d: dataUrl } }`，按 `docId:updatedAt` 校验失效，上限 80 条 / 1.5M 字符，250 ms 合并写入，配额不足静默忽略、磁盘缓存兜底）；`getCachedDocThumbnail` 命中内存 LRU 或镜像即同步返回；新增 `collectCachedDocThumbnails(docs)`；后台队列改为批量读盘（`readDocumentCovers`），并把读回的封面 `remember` 回填镜像，冷渲染完成同样回填。
  - `src-tauri/src/commands/documents.rs` + `src-tauri/src/lib.rs`：新增命令 `read_document_covers(document_ids, updated_ats) -> Vec<CoverEntry { documentId, dataUrl }>`（一次 IPC 读完整架封面，内部复用 `read_cover_data_url`，单张 ≤ 2 MB）；保留单本 `read_document_cover`；`write_document_cover`、`delete_document` 清理逻辑不变。
  - `src/lib/api.ts`：新增 `readDocumentCovers`。
  - `src/components/DocumentPanel.tsx`：`pdfThumbs` 的 `useState` 初始值改 `collectCachedDocThumbnails(documents)`，渲染每张卡时再 `getCachedDocThumbnail(doc)` 兜底 → 进入书架第一帧就带封面、无骨架闪烁；订阅队列只负责新书 / 冷缓存的增量补齐。
- 真机（release 0.4.3，真实库 21 本 PDF）：热缓存（镜像 + 磁盘缓存）新进程 0.78 s 可交互，点开书架 +16 ms 采样 21/21 封面已加载、0 长任务、rAF 最大 14 ms；清空 localStorage 镜像、仅靠磁盘缓存，进入书架同样 +16 ms 21/21（1 次批量 IPC 读回并回填镜像 21 条 / 219,671 字符，0 长任务 / rAF 12 ms）；彻底冷缓存（镜像与 `covers` 目录都删）21 张约 10 s 出齐、长任务 1 个 71 ms、rAF 最大 90 ms（一次性）。0.4.2 对照：每次进入书架都要逐本读盘，封面到达前是骨架卡。

### 测试与构建
- `npx tsc --noEmit` 0 错；`npm run qa`：pure 10/10 + smoke 32/32；`cargo test --locked` 24 单测 + 38 集成 + 1 ignored 通过。
- 版本号 0.4.3（`package.json` / `src-tauri/Cargo.toml` / `src-tauri/Cargo.lock` / `src-tauri/tauri.conf.json` / android `tauri.properties`）；`npm run tauri build` 产出 `NoteForge_0.4.3_x64_en-US.msi`（6,414,336 字节）与 `NoteForge_0.4.3_x64-setup.exe`（4,970,650 字节），`noteforge.exe` 15,593,984 字节（2026-12-24 15:55 构建，SHA-256 前缀 `68064aaf47319732` / `d433cc47947f44ef` / `cdde4fba49072b4c`）。
- 真机复测证据见 `docs/verify-0.4.3-2026-12-24/VERIFY.md` 与 `shots/90`；测试前后数据库逐表比对 0 差异（未写入测试数据）；`covers` 缓存与封面镜像保留，下次启动仍为热缓存。账号与端到端加密顺延为 v0.4.4。

## v0.4.2（2026-12-24）— 体验补丁：书架封面加载卡顿与部分封面不显示（大 PDF 按需读字节 + 磁盘缓存 + 3:4 封面画布）

### 修复（2026-12-24 用户反馈「软件卡卡的，而且封面有的没有加载出来」，NF-063 / NF-064 真机复测关单）
- **NF-063 书架卡顿**：旧 `src/lib/pdfThumb.ts` 对每本 PDF 调 `readDocumentBytes` 把整本文件一次性跨 IPC 读进 JS 再交 pdf.js 渲染（真实库 21 本 active PDF 共约 2.9 GB，最大一本 527,864 KB），且每次启动都重读、无磁盘缓存。Rust 新增 `db::documents::read_file_range`（seek + 读指定区间并 clamp 到文件尾，2 条单测）与命令 `document_file_size` / `read_document_range`（原始字节 IPC）/ `read_document_cover` / `write_document_cover`（缓存于 `<app_data_dir>/covers/<docId>-v3-<updatedAt>.jpg`，≤ 2 MB，写新删旧；`delete_document` 软删时顺带清理该文档封面）。前端 `pdfThumb.ts` 改为 pdf.js `PDFDataRangeTransport` 按需拉 256 KB 区间（`disableAutoFetch` / `disableStream`），内存 LRU 64 条 + 模块级后台单队列（`requestIdleCallback` 切片）；`DocumentPanel` 订阅队列结果，`App` 启动后预热。真机冷缓存：0.4.1 用 26 s 才出 12 张并停住（长任务 13 个共 3491 ms / 最大 652 ms / rAF 最大间隔 657 ms）→ 0.4.2 10.2 s 内 21/21（长任务 5 个共 756 ms / 最大 292 ms / rAF 295 ms）；热缓存（第二次启动）点开书架 124 ms 内 21/21、0 长任务、rAF 29 ms。
- **NF-064 部分封面不显示 / 空白**：旧实现一次只处理前 12 张（`pending.slice(0, 12)`），且 `thumbTriedRef` 在 await 前就标记、父组件重渲染取消 effect 后不再重试，超过 12 张的封面永不出现；首页为空白页或横向页的扫描做题本又被卡片 `object-cover` 裁成白带。修复：去掉 12 张上限与 `thumbTriedRef`；封面改为固定 240×320（3:4，与书架卡片同比例）画布，页面按比例居中置顶放入（`page.render` 的 `transform` 平移），横向 / 小尺寸页不再被裁白；首页墨迹占比 < 3% 时向后最多再看 4 页取墨迹最多的一页作封面（缓存文件名带版本 `v3`，渲染口径变化时旧缓存自动失效）。真机：21/21 张卡片全部有封面（天然尺寸均为 240×320，墨迹占比 1.05%–94.06%）；4 本扫描做题本自身前几页近乎空白（如某 213 页扫描教材仅 367 KB，阅读器第 2 / 3 / 10 页同样空白），封面按真实页面渲染，不再被裁切或缺失。

### 测试与构建
- `npx tsc --noEmit` 0 错；`npm run qa`：pure 10/10 + smoke 32/32；`cargo test --locked` 24 单测（新增 `read_file_range_clamps_and_reads_middle`、`document_file_path_flags_scratch_books`）+ 38 集成 + 1 ignored 通过。
- 版本号 `npm run version:set -- 0.4.2` 已写入 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json`（`Cargo.lock` 同步为 0.4.2）；`npm run tauri build` 产出 `NoteForge_0.4.2_x64_en-US.msi`（6,410,240 字节）与 `NoteForge_0.4.2_x64-setup.exe`（4,972,125 字节），`noteforge.exe` 15,579,648 字节（2026-12-24 10:14 构建，SHA-256 前缀 `b68d711dfa757df8` / `d8da2116cacf2ba3` / `c593480cdaccb942`）。
- 真机复测（release 0.4.2，Windows 1320×860，真实本地库 21 本 PDF）证据见 `docs/verify-0.4.2-2026-12-24/VERIFY.md` 与 `shots/82`；测试后数据库与 localStorage 回滚基线，`covers` 缓存目录已清理。账号与端到端加密顺延为 v0.4.3。

## v0.4.1（2026-12-24）— 体验补丁：AI 存笔记 / 转闪卡、摘录进回收站、任务文字勾选、零闪卡直达新建、PDF 查找清洗与页内高亮

### 修复（2026-12-24 真实学生 + 项目经理体验评审 NF-056 ~ NF-062，7 条全部复测关单）
- **NF-056 AI「存为笔记」标题清洗**：`src/lib/format.ts` 新增 `aiAnswerNoteTitle()`（优先首个 Markdown 标题整行，否则首段首句；去掉 `##` / 列表 / 引用 / 加粗 / `$` 标记并压空白；超长句在逗号类停顿或句末截断加 `…`；空回答兜底「AI 解答：回答」）。`AiPanel` 存笔记改用该标题。真机：回答「## 一句话理解矩阵的秩 …」→ 笔记标题「AI 解答：一句话理解矩阵的秩」，`note_type=summary`。
- **NF-058 AI「转为闪卡」先预览再保存**：`format.ts` 新增 `distillAiFlashcardAnswer()`（优先「要点 / 结论 / 一句话 / 总结 / 核心 / 答案 / 定义」小节，否则首个非标题正文段，去掉末尾 `---` 分隔线，220 字内句末截断）。`AiPanel` 改为弹窗（`role="dialog"`）：默认正面 = 去标记的提问、背面 = 提炼要点，均可编辑；可点「恢复完整回答（N 字）」换回全文；空内容拦截报错。真机：正面 18 字提问、背面 56 字要点（另一轮 103 字），恢复后为全文 723 / 618 字；编辑后保存入 `flashcards`，`source_type=qa`。
- **NF-057 摘录删除进回收站**：Rust `db/recycle.rs` 的 `purge_excerpt`、`purge_by_kind`、`purge_expired`、`list_recycle_bin_with_dir`、`restore_item` 接入 `excerpts`（kind `excerpt`，标题取正文首行截 80 字或「（图片摘录）」，副标题「课程名 · 第 N 页」）；`models.rs` 注释更新。前端 `api.ts` 的 `RecycleKind`、`RecycleBinPanel` 徽标与说明、`SettingsModal` 提示、`App` 删除 toast（「已删除摘录，可在「设置 → 数据与回收站」恢复」）同步。集成测试增 `recycle_bin_lists_restores_purges_and_expires_excerpts`。真机：删除 → 回收站列出「摘录 ·（图片摘录）· 高等数学 · 第 20 页」→ 恢复 → 再删 → 彻底删除，提示「已彻底删除「（图片摘录）」，此操作无法撤销」。
- **NF-059 任务项文字可点切换**：`NotePanel` 在非背诵模式且传入 `onToggleChecklist` 时 checklist 一律可切换（不再要求先「展开全文」）；勾选框与文字包进 `<label data-testid="note-checklist-row">`（整行可点、hover 琥珀底、不进入编辑；内部链接不触发切换；有文字选区时不切换）。真机：点任务文字 → 勾选并划线且 `editing=false`，`- [x]` 落库；再点取消回落 `- [ ]`。
- **NF-060 零闪卡空态与直达新建**：`FlashcardPanel` 新增 `createRequest / onSubmitCreateRequestHandled / scopeTotalCount / totalCardCount`，空态标题区分「还没有闪卡」「当前范围没有到期卡片」「先创建一门课程」；0 张时提示写第一个问题且不重复显示「新建第一张闪卡」；全库 0 张首次进入自动展开表单，首页「去新建闪卡」切到闪卡页并展开 + 滚动到表单。真机（基线 0 卡）：首页「去新建闪卡」→「还没有闪卡」+ 表单在视口内、无「不到期」误导文案；收起后显示「新建第一张闪卡」；再切回闪卡页自动展开。
- **NF-061 摘录弹窗「关闭」折行**：`DocumentPanel` 摘录弹窗关闭按钮加 `shrink-0 whitespace-nowrap`。真机长标题：「关闭」44×24 单行，标题单行省略。
- **NF-062 PDF 查找摘要乱码与页内高亮**：新增 `src/lib/pdfText.ts`（`sanitizePdfText` 去私有区字形 / 替换符 / 零宽与控制字符、U+A3AC「ꎬ」→「，」并折叠空白；`buildPdfCleanText / findPdfTextRanges` 跨 span 找命中；`applyPdfFindHighlight / clearPdfFindHighlight` 走 CSS Custom Highlight API：`nf-find-hit` 全部、`nf-find-current` 当前）。`DocumentReader` 查找前判 `loading` 不再误报「没有找到」；`index.css` 增加两档琥珀高亮。远距离跳页（查找命中 / 全库检索命中）改为即时落页，近距离翻页仍平滑；跳转到命中后即时居中并在 2.2 秒内多次复核（懒加载页高度校正会让单次滚动越过目标；用户滚轮 / 触摸 / 按键即交还控制），切换文档 / 收起查找 / 重渲文本层均正确重画或清除。真机 185 页《线性代数》查「矩阵的秩」：39 处摘要无私有区字符与「ꎬ」；从第 84 页发起查找后即刻落到第 4 页，页内 4 处高亮 + 当前 1 处在视口内（top≈554）并稳定停留；点第 88 页命中同样 3 处高亮并定位到位；收起后两档高亮均清除。
- **未纳入本轮**：NF-054（PM 场景术语硬绑定）仍待产品决策。

### 测试与构建
- 新增 `qa/pure.mjs`（10 条 Node 纯函数检查：`aiAnswerNoteTitle` 3 条 + 兜底、`distillAiFlashcardAnswer` 3 条含无 `---`、`sanitizePdfText` 2 条），`npm run qa` 改为 `npm run build && node --experimental-strip-types qa/pure.mjs && node qa/smoke.mjs`：10/10 + 32/32 通过；`npx tsc --noEmit` 0 错；`cargo test --locked` 22 单测 + 38 集成通过；`npm run check:licenses` 通过（本机无 `cargo metadata` 时跳过 Rust 审计）。
- 版本号 `npm run version:set -- 0.4.1` 已写入 `package.json` / `src-tauri/Cargo.toml` / `src-tauri/tauri.conf.json`（`Cargo.lock` 同步为 0.4.1）；`npm run tauri build` 产出 `NoteForge_0.4.1_x64_en-US.msi`（6,393,856 字节）与 `NoteForge_0.4.1_x64-setup.exe`（4,961,859 字节），`noteforge.exe` 15,523,328 字节（2026-12-24 01:20 构建，SHA-256 前缀 `94caf0f6338a42de` / `c2298176aeda7200` / `3e37fea6fe90af94`）。
- 真机复测（release 0.4.1，Windows 1320×860，真实本地库 + 真实 AI）：7 条逐条通过，证据见 `docs/verify-0.4.1-2026-12-24/VERIFY.md` 与 `shots/60–73`。测试后数据库与 localStorage 回滚到基线（courses 11 / notes 9 / flashcards 0 / card_review_logs 0 / excerpts 2 / sync_changes 445，`integrity_check = ok`）。

## v0.4.0（2026-12-23）— 学习闭环第一批：每日目标与考试倒排、28 天热力图、全库检索、页内查找与书签、本地使用计数

### 新能力
- **SG-01 每日目标与复习计划**：`src/lib/studyStats.ts` 的 `StudyStats` 增加 `dailyGoal / todayPlan / todayRemaining / todayProgress / daysToClear / nextExam / onTrack`，`computeStudyStats(cards, courses, reviewDays, now, dailyGoal)` 把「到期量 × 每日目标」算成今天的计划；新增 `readDailyGoal()/saveDailyGoal()/clampDailyGoal()`（`localStorage: noteforge:daily-goal`，5–200，默认 30）。`TodayBar` 第二行：今日计划 N 张 · 已完成 M 张 + 进度条 + 百分比，积压超过目标时提示「积压 X 张，按每天 G 张约 D 天清完」；右侧「距《课程》考试 N 天 · 积压约 D 天清完」，考前清不完转朱红并写明「考前清不完」；「每天 G 张 · 改」内联改成数字输入（Enter 保存 / Esc 取消）。
- **SG-02 学习统计（最小版）**：新命令 `review_day_stats(limit_days)`（`db::flashcards::review_day_stats` → 模型 `ReviewDayStat { day, reviews, good }`），按本地日聚合 `card_review_logs`，`good` 统计评分 ≥3；`TodayBar` 第三行「近 4 周」28 格热力图（4 档琥珀深浅，hover 显示当日复习量与良好数）+ 「28 天复习 N 张 · 良好率 X%」，无数据时显示「28 天内还没有复习记录」。前端在旧后端 / mock 缺该命令时静默隐藏该行。

- **SG-04 全库检索**：新命令 `search_workspace(query, course_id, limit)`（`db::repo::search_workspace` → 模型 `WorkspaceHit { kind, id, title, snippet, courseId, courseName, documentId, pageNumber, updatedAt }`），一次 LIKE 扫描覆盖闪卡（正反面）、摘录正文、文档标题、批注评论，按 `updated_at` 倒序，支持课程范围过滤；笔记仍走 FTS5 `search_notes`。`NotePanel` 在笔记命中下方新增「其他命中」分组（类型 chip + 课程 + 页码 + 标题 + 摘要），点击由 `App.handleOpenExtraHit` 清空搜索、切到对应工作区并选中课程；旧后端缺该命令时静默只显示笔记结果。

- **SG-03 页内查找 + 书签**：`DocumentReader` 顶栏新增「查找」「书签」两个开关。查找对 PDF 走 pdf.js `getTextContent` 逐页扫描（上限 600 页、200 处命中，大小写不敏感，摘要带上下文），文本 / Markdown 文档直接搜已分页的 `textPages`；命中列表显示「第 N 页 + 摘要」，点击或上一处 / 下一处跳页循环。书签按文档存 `localStorage: noteforge:bookmarks:<docId>`（页码 + 时间，可加 / 删 / 点击跳页），面板按钮随当前页切换「加书签 / 取消书签」。目录面板未做（EPUB 原有点击跳转保留）。
- **SG-13 本地使用计数**：`src/lib/usageCounters.ts`（`localStorage: noteforge:usage-counters`，`bumpUsage/readUsageCounters/clearUsageCounters`）在复习、全库检索、新建笔记 / 闪卡、导入文档、新建摘录、导出与备份时各记一笔；设置 → 诊断新增「本地使用计数」卡片（`UsageCountersPanel`，七项计数 + 两步确认「清空计数」），只存本机、不上传不同步、清空不影响业务数据。

### 修复（2026-12-23 学生 + 项目经理体验评审 NF-045 ~ NF-055）
- **今日条三连修（NF-045 / NF-047 / NF-048）**：`studyStats.ts` 的 `todayPlan = min(dailyGoal, dueNow + reviewedToday)`，有到期卡时进度不再虚高到 100%；`TodayBar` 无到期时主按钮改为「提前复习 N 张」并按全部卡进入队列，空态文案改为真实存在的 `==挖空==` + 背诵模式并配「去新建闪卡」。`App` 用 `*:1` / `*:0` 区分到期队列与提前复习队列。
- **AI 助教 Windows 修复（NF-046）**：`ai.rs` 的 curl `--data-binary` 改为 `@path`（不再把引号算进文件名），新增 `humanize_ai_curl_error`，非流式 / 流式 / 识图失败统一输出中文可读提示且不泄露 curl stderr 或临时目录；补 2 个单元测试。
- **全库检索直达（NF-049）**：`handleOpenExtraHit` 对文档 / 摘录 / 批注命中打开对应阅读器并跳到命中页（`DocumentReader` 支持 `initialPage`），对闪卡命中切到闪卡列表、必要时关闭「仅看到期」并滚动高亮目标卡（`FlashcardPanel` 支持 `focusCardRequest`）。
- **摘录可删除（NF-050）**：新增 `delete_excerpt` / `restore_excerpt`（软删，写 `deleted_at` 并进入同步变更），摘录面板每条新增「删除 → 确认删除 / 取消」两步入口；Rust 集成测试补充删除、重复删除、恢复、随文档删除后不可恢复断言。
- **笔记类型与卡面公式（NF-051 / NF-052）**：写笔记类型下拉只保留笔记 / 大纲 / 错题 / 总结，下方提示「手写笔记请到『阅读 / 手写 → 新建手写本』」，旧数据仍可显示手写类型；`MathRichText` 中 `$$…$$` 仅当占满整段时才块级渲染，题干里的多处 `$$…$$` 按行内公式同行显示；笔记正文 placeholder 改为公式 / 挖空 / 待办语法提示。
- **阅读器侧栏与任务勾选（NF-053 / NF-055）**：全屏阅读器打开时记录侧栏状态，关闭后恢复进入前状态（收起则保持收起、展开则保持展开，分屏内嵌不触发）；Markdown 任务列表在展开且非背诵模式可直接点勾选框切换 `[ ]` / `[x]`，即时保存且不进入编辑态（`toggleChecklistLine` 保留原始行号）。
- **未纳入本轮（NF-054）**：项目经理场景术语硬绑定属产品定位决策（轻量文案中性化 vs 项目场景立项），本轮不改代码。

### 测试
- `tests/db_integration.rs` 增 `review_day_stats` 聚合断言（同日 2 次复习、1 次良好）与 `search_workspace` 跨类型/课程过滤断言，并补摘录软删 / 恢复断言；`qa/smoke.mjs` 增 `review_day_stats`、`search_workspace` mock 与 `1b-4`、`8a`、`8b`、今日计划 6 张 / 进度 17%→33% 断言，QA 32/32 通过（含 `3a-2b` 诊断分组内「本地使用计数」卡片）；Rust 22 单测 + 37 集成测试通过。
- 真机（release 0.4.0，Windows 1320×860，临时条目验证后已回滚到基线）：空态 TodayBar 文案与「去新建闪卡」；到期 1 张 → 提前排到未来显示「今天没有到期卡片 / 提前复习 1 张」并进入 1/1 沉浸复习；摘录命中直达线性代数第 84 页、闪卡命中切列表高亮目标卡；摘录二次确认删除后重启不回（`deleted_at` 已写且产生 2 条同步变更）；行内 `$$a^2+b^2=c^2$$` 单行渲染、任务项点击直接落库且不误进编辑态；笔记类型下拉无「手写」并提示新建手写本；PDF 阅读器返回书架前后侧栏开 / 关状态双向保持。测试后数据库恢复为基线（courses 11 / notes 9 / flashcards 0 / card_review_logs 0 / excerpts 2 / sync_changes 445，integrity ok）。
- 实机（release 0.3.11 源码 + 新命令）：建 1 张临时卡验证今日条三行渲染（计划 1 张 / 进度 0% / 距线性代数考试 360 天 / 每天 30 张 / 近 4 周空态），截图后删除并彻底清除，`flashcards` 与 `card_review_logs` 均回到 0 行。

## v0.3.11（2026-12-23）— 体验补丁：闪卡列表徽标降噪 + 课程删除按钮悬停显示；附学生视角功能差距评审

### 体验
- **闪卡列表徽标降噪（第 5 轮评审 P2-2 遗留）**：`FlashcardPanel.tsx` 新增 `dueBadge(card)`。卡片头部原先最多挂 4 个 chip（类型 / 状态 / 课程 / 待复习），现在只保留「课程 chip（有课程时）+ 到期色标」，类型与状态并入一行灰色元信息（`手动 · 新卡 · 创建于 3 小时前`），hover 显示来源与状态说明。到期色标改为语义化文案：**待首次复习 / 今天到期 / 已逾期 N 天 / N 天后到期**（逾期用朱红、≤3 天用琥珀、其余中性），hover 显示具体到期时间。
- **课程删除按钮不再常显**：`CoursePanel.tsx` 课程卡加 `group`，删除按钮在桌面端改为悬停或键盘聚焦（`md:group-hover` / `md:group-focus-within` / `md:focus-visible`）才出现，触屏与平板仍常显；进入二次确认后保持可见。

### 评审
- 新增 `docs/student-gaps-2026-12-23.md`：学生视角功能差距评审（SG-01 ~ SG-14），按 P0/P1/P2 给出学生场景、现状证据、最小可行方案、工作量与建议落版。
- `docs/roadmap.md`：新增 v0.3.11 与 **v0.4.0 学习闭环补缺**（SG-01 每日目标与复习计划 / SG-02 学习统计 / SG-03 PDF 搜索·目录·书签 / SG-04 全库检索 / SG-13 本地使用计数）；原 v0.4.0 账号与端到端加密顺延为 v0.4.1；v0.4.x 排入 SG-05 ~ SG-09，v0.5.0 补 SG-11 / SG-12。

### 校验
- `npx tsc -p tsconfig.json --noEmit`、`npm run build`、`npm run qa`（28/28）通过；`npm run tauri build` 产出 `NoteForge_0.3.11_x64_en-US.msi`（7.06 MiB）/ `NoteForge_0.3.11_x64-setup.exe`（4.72 MiB）。
- 实机核对（release 0.3.11，Windows）：临时建一张卡确认卡片头部为「课程 chip + 今天到期 + 手动 · 新卡 · 创建于 刚刚」（截图 `shots/r6-06-flashcard-header.png`），课程侧栏各卡片不再常驻红色删除图标；核对后该临时卡已删除并彻底清除（回收站回到 11 项，`flashcards` 表 0 行）。

## v0.3.10（2026-12-23）— Windows 实机冒烟 4 条 P3 修复：单实例检查前置 + 备份大小按 GB + 自动同步快速失败

> 对应 2026-12-23 release 0.3.9 实机冒烟（`docs/smoke-windows-0.3.9-20261223.md`）登记的 NF-041 ~ NF-044。

### 修复
- **单实例检查提前到窗口创建之前（NF-042 / NF-044）**：Tauri 在调用 `setup` 钩子之前就按 `tauri.conf.json` 创建窗口，锁检查原先写在 `setup` 里，于是第二实例会先闪出一个空白「NoteForge · 知枢」窗口再弹提示；第一实例带 `--remote-debugging-port=9333` 时，第二实例更是在建 WebView 阶段 `0x8007139F` panic。现在 `run()` 先用 `dirs::data_dir().join(identifier)`（与 `app.path().app_data_dir()` 同一套解析）做锁检查，拿不到锁直接弹原生提示并 `exit(0)`，锁对象随后 `app.manage` 持有到进程结束。`src-tauri/Cargo.toml` 增加桌面端依赖 `dirs = "7"`（tauri 自身同版本，原本已在 `Cargo.lock` 中）。
- **备份列表大小按 MB / GB 显示（NF-041）**：`formatBytes()` 补 GB 档（≥1 GB 保留两位小数），`SelfTestPanel.tsx` 备份列表改用 `formatBytes(b.bytes)`，2.79 GB 完整备份不再显示成「2927425.3 KB」；KB / MB 档保持原样。
- **WebDAV 不可达时自动同步快速失败（NF-043）**：
  - `webdav_sync_with_storage()` 的第一个 `MKCOL` 兼作连通性探测：连不上（`Err`）立即返回，不再把 4 个目录 + 旧版包 + 设备列表逐个等一次连接超时；错误信息带上服务器地址。
  - `humanize_curl_error()` 补 `Could not connect to server` / `Failed to connect` 分支 → 「无法连接 WebDAV 服务器：连接失败，请确认地址和端口正确且服务已启动」。
  - `App.tsx` 自动同步失败后 60 秒内不再重试（`retryAfter`），状态条稳定显示错误 +「（1 分钟后重试）」，不再每 15 秒闪回「正在同步…」。
  - 新增 `format.ts` 的 `errorDetail()`：去掉 Rust `AppError::Validation` 的「参数无效：」前缀，自动同步状态与「同步失败：…」提示不再出现「同步失败：参数无效：…」。

### 测试
- 新增 Rust 单测 `sync_fails_fast_when_server_unreachable`：`FakeStorage` 增加 `fail_mkcol` 开关，断言只发出 1 个请求、错误带地址、未上传任何 feed。
- `curl_errors_and_http_codes_are_humanized` 补 curl (7) `Could not connect to server` 断言。
- `npx tsc -p tsconfig.json --noEmit`、`npm run build`、`npm run qa`（28/28）、`cargo test`（单测 20 + 集成 36）均通过。

### 实机复测（2026-12-23，Windows，release 0.3.10）
- 第二实例：只出现 `#32770` 原生提示框（「NoteForge 知枢已经在运行中。…」），全程未创建 Tauri 窗口；退出码 0，第一实例存活。
- 第一实例带 `--remote-debugging-port=9333` 再重复上述：仍只弹提示框，无 panic。
- 备份列表：`Schema v5 · 2.79 GB · 含 25 个附件`（旧版 `.db` 仍为 `612 KB`）。
- 自动同步（本机 WebDAV 地址不可达）：约 2 秒后状态转红「无法连接 WebDAV 服务器：连接失败，请确认地址和端口正确且服务已启动（服务器地址：http://192.168.2.103:8765）（1 分钟后重试）」，12 秒后复查仍是该错误，不再闪回「正在同步…」。
- 截图：`.box-agent-scratch/desktop-smoke/shots/14-sync-error-fast.png`、`15-backup-size-gb.png`。

## v0.3.9（2026-12-23）— 局域网同步安全 + 设置改名分组 + 首页「今日」反馈条 + 字号 token 化 + 整卡可点 + AI 未配置态 + 台账治理与 CI

> 响应 `docs/ux-review-2026-12-22/REVIEW.md` 的 P0-1、P0-2、P1-1、P1-2、P1-3、P2-1 与 PM-1/PM-2，即「两周顺序」里的第 ① 条（局域网同步安全）、第 ② 条（改名并分组）、第 ③ 条（首页「今日」反馈条）、第 ④ 条（字号 token 化）、第 ⑤ 条（整卡可点 + AI 未配置态）和第 ⑥ 条（台账加列 + 接 CI）；①–⑥ 已全部完成。

### 安全与行为变更
- **启动不再拉起同步服务**：`lib.rs` 去掉了开机调用；`LanSyncState::stopped()` 初始为空，只有用户在设置里点「开启局域网同步」并二次确认风险后才启动。关闭软件或点「停止服务」即释放端口，下次启动又是关闭状态。
- **`/noteforge/*` 全部要求配对码**：每次启动生成一次性 6 位数字配对码（来自随机 v4 UUID）。请求需带 `X-NoteForge-Pairing: <code>`，或 HTTP Basic Auth 的密码部分等于配对码（复用安卓原生桥已有的 `syncNativeAll(baseUrl, bundle, username, password)`，`MainActivity.kt` 只改了 401 文案，无需改协议）。`/health` 与 `OPTIONS` 保持开放，`/health` 增加 `pairingRequired: true`。校验失败返回 401 JSON 并固定延迟 350ms 以减缓猜码。
- **猜码锁定（`PairingGuard`）**：350ms 延迟挡不住并发连接，所以按来源 IP 计失败次数——同一 IP 连续错 5 次锁 60 秒，锁定期间即使配对码正确也直接返回 429 + `Retry-After`，只有等待解锁或重启同步服务才恢复；认证成功即清零计数。跟踪表上限 256 个 IP，超限时先清理已解锁条目，避免被大量伪造来源撑爆内存。
- **`LanSyncInfo` 扩展**：新增 `requirePairing`、`pairingCode`（仅运行时有值）。新增 Tauri 命令 `start_lan_sync` / `stop_lan_sync`；`stop` 会置停止标志、回环连接唤醒 `accept`、`join` 监听线程后返回，确保端口立即释放、旧配对码立刻失效。
- **设置卡（局域网直连同步）**：状态条显示「已关闭 / 已开启 · 仅限同一 Wi-Fi · 需配对码」；关闭态只给一个「开启局域网同步」按钮，点击先出现琥珀色风险提示（同网段设备可访问、需配对码但传输是明文 HTTP、只建议在可信 Wi-Fi 使用），确认后才调用 `start_lan_sync`；开启态展示地址、大号 6 位配对码和「停止服务」按钮，地址与配对码各带一个「复制」按钮（复制成功就地提示，剪贴板不可用时提示手动抄写），免去把 6 位码手敲到平板。WebDAV 卡的「填入本机地址」在未开启时禁用，密码栏占位改为「配对码（电脑上显示的 6 位）/ WebDAV 应用密码」。
- **安卓端指引更新**：平板卡片文案改为「电脑端点开启 → 填地址 + 6 位配对码到密码/配对码栏」；401 提示明确指向配对码不一致。
- **真机复测后的修正（2026-12-23）**：
  - 平板端补 `429` 文案：`MainActivity.kt` 的 `httpHint` 原来只映射 401/403/404/5xx，被锁定后只显示「HTTP 429」。现在提示「配对码错误次数过多，已临时锁定（HTTP 429）：请等 1 分钟后再试，或在电脑端点「停止服务」重新开启以生成新配对码」。
  - **首次 429 就带 `Retry-After`**：原来第 5 次失败刚触发锁定时返回 429 但没有 `Retry-After`，客户端要等到第 6 次才知道要等多久；现在触发锁定的那次响应就带上剩余秒数。
  - **整包推送后同步中心不再自相矛盾（两端都补）**：
    - 电脑端：`PUT /noteforge/sync-bundle.json` 导入完成后按 `mark_feed_uploaded(latest_seq)` 推进游标（整包已包含每个实体的最新状态，语义等价于已推送），并刷新同步时间；`SyncCenterPanel` 监听 `nf-lan-imported`，面板开着时也会就地刷新。
    - 平板端：安卓走整包同步、此前不回写自己的变更日志游标，所以平板自己一直显示「待同步变更 60 / 共 73 条日志」「最近同步 尚未同步」。新增 Tauri 命令 `mark_sync_feed_uploaded`（返回最新 `SyncStatusView`），`webdavSync.ts` 的原生整包分支在推送成功后调用它推进游标 + 盖同步时间，并广播 `nf-sync-status-changed`，`SyncCenterPanel` 同时监听该事件就地刷新。

### 测试
- Rust 单元测试 `pairing_code_accepts_header_and_basic_password_only`、`pairing_guard_locks_after_five_wrong_codes`（含「成功即清零」与「其他 IP 不受影响」）；集成测试 `lan_sync_hub_serves_and_merges_bundles_and_library_files` 增加：无码 GET/PUT 附件均 401、错码 401 且不触发导入、配对码头与 Basic 密码两种方式均放行、连错 5 次后即使带正确配对码也返回 429、`shutdown()` 后端口不可再连接。
- 新增集成测试 `mark_feed_uploaded_clears_pending_after_full_bundle_push`：本地有改动时 `pending_changes > 0` 且 `last_sync_at` 为空，整包推送后调用游标回写必须变成 `pending_changes == 0` 且 `last_sync_at` 有值（对应安卓整包同步后的同步中心数字）。
- `qa/smoke.mjs` 的 IPC mock 补齐 `start_lan_sync` / `stop_lan_sync`，新增 4 条断言（默认关闭 / 风险提示先于启动 / 开启后显示状态+配对码+复制按钮+停止按钮 / 停止后恢复关闭）。`npm run build`、`npm run qa`（17/17，含新增 4 条）、`cargo test --lib`（19/19）、`cargo test --test db_integration`（含新增用例）均通过。

### 真机链路实测（2026-12-23，vivo/iQOO PA2473 / Android 16）
- **429 中文文案已在真机复现**：平板上把旧配对码留在密码栏，连点「立即全量同步」触发锁定后，面板显示「同步失败：读取电脑端同步数据失败：配对码错误次数过多，已临时锁定（HTTP 429）：请等 1 分钟后再试，或在电脑端点「停止服务」重新开启以生成新配对码」（截图 `docs/ux-review-2026-12-22/shots/android-02-429-hint.png`）。
- **电脑端游标回写已用真实 HTTP 验证**：用一次性配对码对内置服务做一次「导出整包 → 原样 PUT 回写」，服务端 `sync_last_feed_seq` 从无到 `225`、`sync_last_sync_at` 从 `2026-12-21T16:04:45Z` 更新为当前时间、`sync_changes` 由 225 条压实到 216 条（待同步归零）。第 5 次错码的响应现在带 `Retry-After: 60`，锁定期间即使配对码正确也返回 429。
- **待办（装 0.3.9 新包后补测）**：平板自身「待同步变更 / 最近同步」的回写需要装上新包后再走一次整包同步才能实测（本轮构建完成时平板已锁屏，等解锁后补测）。

### 第 ② 条（2026-12-23）：入口改名「设置」+ 四分组，不再靠滚动找功能
- **一个名字**：顶栏入口由「备份与迁移」改为「设置」（`aria-label="设置"`，title「设置：同步、备份与导出、回收站与存储诊断」）；弹窗标题由「数据同步、备份与存储诊断」改为「设置」，副标题只保留「N 门课程 · N 篇笔记 · 本地数据 xx」。
- **四个分组，左侧导航**：新增 `SettingsModal.tsx`，把原来一锅炖的 6 个板块拆成 `同步`（局域网直连 + WebDAV + 同步中心 2.0）、`备份与导出`（本地备份与导出 + 开放格式导入/导出）、`数据与回收站`（回收站）、`诊断`（存储路径 + 读写自检 + 复制诊断信息）。桌面 / 横屏（≥1024px）左侧竖排列表带一句说明，平板 / 竖屏为顶部横向 tab；同一时刻只显示当前分组的 `role="tabpanel"`，未激活分组用 `hidden` 隐藏但保持挂载（切组不丢备份列表、LAN 确认态）。
- **拆组件**：`SelfTestPanel.tsx` 拆为 `BackupExportPanel` / `SyncSettingsPanel` / `DiagnosticsPanel` 三个导出，各自只保留本组用到的 state 与请求（不再打开弹窗就同时拉 WebDAV 配置 + 局域网状态 + 回收站等）；「复制诊断信息」从备份卡挪到诊断组首屏，仍然不在 `<details>` 里；「存储路径与读写自检」不再是折叠块，进入诊断组直接可见。
- **文案同步**：同步面板副标题「局域网直连和 WebDAV 二选一即可；两者默认都不开启，需要时再临时打开」；平板指引改为「设置 → 同步」；`webdavSync.ts` 未填地址的报错改为「电脑端『设置 → 同步』里查看」。
- **验证**：`npm run build` 通过；`qa/smoke.mjs` 更新入口选择器与分组导航，新增 3a-1（入口/标题/四个分组名/同时只显示一组）、3a-2（四组首屏主操作均无需滚动可见）、改写 5b（备份与导出组含开放格式且不串回收站、回收站组单项恢复即时刷新）；`npm run qa` **19/19 通过**。截图核查 1440×900 / 1024×768 / 768×1024 三种视口下四组布局（脚本在 `.box-agent-scratch/settings-shots/`），无未捕获错误。

### 第 ③ 条（2026-12-23）：首页「今日」学习反馈条（今天到期 / 已复习 / 连续天数 / 最弱课程）
- **新增 `TodayBar.tsx` + `src/lib/studyStats.ts`**：笔记首页顶部一条「今日」条，聚合四件事——`今天到期 N 张`、`今日已复习 N 张`、`连续 N 天`、`<课程> 最弱`，右侧主按钮 `复习今日 N 张`（无到期卡时为 `复习 N 张`）。没有闪卡时显示空态与「去新建闪卡」。口径：到期 = `due` 为空或 `due <= 现在`（与闪卡页 `isDue` / 服务端 `due_only` 一致，保证与沉浸复习队列张数一致）；已复习 = 各卡 `lastReview` 落在本地今天的去重张数；最弱课程 = 已复习卡（`reps > 0 || difficulty > 0`）按课程聚合 `平均 difficulty + 0.3 × 平均逾期天数(单卡封顶 10 天) + 0.4 × 平均 lapses` 取最高，无复习记录时不显示该项。
- **连续天数不靠猜**：只用 `lastReview` 算连续天数会把「每天复习同一批卡」算成 1 天（每张卡只剩今天），所以加了一个只读 Tauri 命令 `list_review_days(limitDays)` → `db::flashcards::list_review_days`，用 `SELECT DISTINCT date(created_at,'localtime') FROM card_review_logs WHERE deleted_at IS NULL ORDER BY day DESC LIMIT ?` 返回有有效复习日志的本地日期（默认最多 366 天）；撤销评分会软删日志，当天没有其他日志时这一天自然消失。前端 `api.listReviewDays` 失败时（旧后端 / mock）回退到 `lastReview` 日期集合，并在注释里写明会低估连续天数。
- **一键直达沉浸复习**：`FlashcardPanel` 新增 `studyRequest?: number`；首页点按钮 → 清空课程筛选、`dueOnly=true`、切到闪卡页并自增请求号。`App.tsx` 记录「全课程 + 仅到期」这份列表实际加载完成的 scope（`flashcardsLoadedScope`），只有该 scope 的列表真的到位后才把请求号交给闪卡面板，避免拿上一门课的旧列表开队列；面板收到请求后在 `loading=false` 时调用 `startStudySession()`（已有沉浸会话则保持不动）。同时修了 `handleStartTodayReview` 在未筛选课程时误清空笔记列表的坑。
- **数据刷新**：`App.tsx` 独立加载全量闪卡（`listFlashcards(null,false)`）与 `listReviewDays(366)`，依赖 `flashcardsRefreshKey` 与 `activeTab`——复习 / 撤销 / 删除 / 同步 / 切回首页后今日条自动更新，切课程不影响今日条。
- **测试**：Rust 集成测试 `review_days_lists_distinct_active_days_and_drops_undone_logs`（同一天多张卡合并为 1 天、撤销 A 后因 B 仍保留、再撤销 B 当天消失）；`qa/smoke.mjs` mock 增加第二门课程、6 张相对当前时间的闪卡、`list_review_days` 与 `review_flashcard`，新增 1b-1（到期 5 / 已复习 1 / 连续 3 天 / 高等数学最弱 / 按钮文案）、1b-2（点按钮进入沉浸复习第 1/5 张）、1b-3（评 1 张后回首页变已复习 2、到期 4）。`npm run qa` **22/22 通过**；1440×900 与 768×1024 截图核查今日条排版。
- **未做 / 已知边界**：闪卡页「薄弱标签 Top3」未做（本轮只做首页今日条）；「已复习」按卡去重而不是复习次数（同一张卡今天反复评只算 1 张）；连续天数依赖电脑本机时区与 `card_review_logs`，从旧版本/其他设备同步来的日志同样计入；今日条只在笔记首页（非分屏）显示。

### 第 ④ 条（2026-12-23）：字号 token 化，PC 端不再有小于 12px 的界面文字
- **字号 token（`src/index.css` `:root` + `tailwind.config.js` `fontSize`）**：`--text-meta: 12px`（标签 / 时间 / 辅助元信息，最小字号）、`--text-label: 13px`（紧凑按钮、Toast、强调数字）、`--text-body: 14px`（正文）、`--text-lead: 15px`（预览标题 / 闪卡正面）、`--text-card-title: 17px`（卡片标题）。Tailwind 对应 `text-meta` / `text-label` / `text-body` / `text-lead` / `text-card-title`，并自带行高（`leading-*` 仍可覆盖）；`.chip` 组件类改用 `text-meta`。
- **全量替换任意字号**：`src/` 下 `text-[10px]`（44 处）与 `text-[11px]`（179 处）全部改为 `text-meta`；`text-[12px]`→`text-meta`、`text-[13px]`→`text-label`、`text-[14px]`→`text-body`、`text-[15px]`→`text-lead`、`text-[17px]`→`text-card-title`，共 236 处、20 个文件，替换后源码里任意 `text-[Npx]` 为 0。
- **删掉粗指针兜底**：`index.css` 末尾 `@media (pointer: coarse) { .text-\[10px\], .text-\[11px\] { font-size: 12px } }` 已移除——12px 从源头统一，PC 与平板同一套字号，不再「平板修了 PC 没修」。触摸目标尺寸、`.kbd-hint` 隐藏等粗指针规则保留。
- **正文提到 14px**：空态说明与阅读型段落由 `text-xs`（12px）改为 `text-body`（14px）：笔记空态、文档空态、摘录空态、闪卡空态与「本轮复习完成」说明、回收站空态、AI 对话空态、课程空态、备份列表空态、自检空态标题、历史版本空态、阅读器页笔记空态、启动失败说明、今日条空态。其余 `text-xs` 保留在按钮、输入框、表单标签、面板副标题等「标签/辅助」位置。
- **顺带**：设置 → 同步里 WebDAV 地址输入框占位符缩短为「同步地址（如 192.168.1.20:8765 或 WebDAV）」，12px 下不再被截成半截。
- **度量（`.box-agent-scratch/settings-shots/` 脚本，1440×900 / 1024×768 / 768×1024）**：闪卡页、资料页、AI 页 <12px 文本占比由 75.7% / 58.3% / 52.3% 降为 **0%**；笔记页原始口径 54.9% → 22.6%，剩余 80 个节点**全部**是 KaTeX 公式内部（上/下标 11.86px、8.47px 与 1px 零宽空格），界面文字为 0（笔记正文里的数学排版字号随公式层级缩放，不强行拉到 12px）。
- **测试**：`qa/smoke.mjs` 新增 `4b`——切到 1440×900 / 非触控后重新加载，遍历笔记首页与闪卡页所有已渲染文本节点，断言无 `font-size < 12px`、`--text-meta` 计算值为 `12px`、`.text-meta` 与 `.chip` 实测 12px、`(pointer: coarse)` 为 false；原有 `4`（768 粗指针无小字）继续通过。`npm run qa` **23/23 通过**；1440/768 截图核查闪卡、AI、设置同步/备份、笔记首页与今日条排版无挤压溢出。

### 第 ⑤ 条（2026-12-23）：笔记整卡可点 + AI 助教未配置态
- **笔记卡片整卡可点（`NotePanel.tsx`）**：笔记卡片 `<article>` 增加点击处理——点卡片任意空白处或标题都会打开该条笔记的内联编辑（与点铅笔图标一致），编辑态下不再显示 `cursor-pointer`；图标按钮、标签筛选、双链、展开全文、删除确认等交互元素通过 `closest("button, a, input, textarea, select, label, summary, [role=button], [contenteditable=true], [data-card-ignore]")` 排除，拖选文字后松手也不会误触编辑；标题带「点击卡片编辑笔记」悬停提示。搜索结果卡片同样整卡可点（等价于点「定位」：切到该课程并清空搜索）。
- **AI 助教未配置态（`AiPanel.tsx`）**：新增 `providersLoaded` 状态，模型列表读取完成后若为空则显示引导卡——标题「先接一个模型，就能开始提问」，只保留两个 CTA：`一键配置本地 Ollama`（平板端为「配置电脑上的 Ollama」）与 `我有网关地址`；点击即打开配置表单并预填对应预设（本地 Ollama：`http://localhost:11434/v1` / `qwen2.5:7b`；网关：示例 Base URL），表单顶部给出「已填入…确认后点保存配置」的就地提示。未配置时输入框 `disabled`、占位符「配置模型后即可在这里提问」，发送按钮与 3 个快捷提示均禁用，隐藏「新对话」「配置模型 / 网关」「当前模型 / 测试连通性」条与旧的三步配置说明，不再出现「一边让你输入一边拦你发送」的矛盾。
- **示例问答替代配置墙**：未配置引导卡内列出 3 条「它能帮你做什么 · 示例」（概念答疑 / 自测出题 / 易错对比），每条带具体问题与回答方式预览；配置保存成功后引导卡消失，恢复模型选择、测试连通性、自动关联笔记与正常对话区。
- **快捷标签去语法**：「提炼 ==挖空== 要点」改为「提炼挖空要点」，快捷提示的预填文本也不再带 `==` 语法，Markdown 挖空语法只在编辑器提示里出现。
- **测试**：`qa/smoke.mjs` 的 IPC mock 增加 `list_ai_providers` / `list_ai_conversations` / `list_ai_messages` / `save_ai_provider` / `delete_ai_provider`，新增 5a（点标题打开编辑、编辑态无 pointer 光标、标签筛选不误触编辑、铅笔图标开/关、删除确认不误触编辑）、5b（未配置态输入框禁用 / 两个 CTA / 3 条示例 / 快捷标签无 `==` / 无配置墙文案 / 无「新对话」）、5c（两个 CTA 分别预填 Ollama 与网关表单，保存后输入框恢复可用、显示当前模型与配置入口）。`npm run qa` **26/26 通过**；1440/1024/768 截图核查未配置态、配置表单、已配置态与卡片编辑态，无未捕获错误。

### 第 ⑥ 条（2026-12-23）：台账加 Owner / 目标版本 / 关闭时间 + `npm run qa` 接入 CI
- **台账三列（`docs/known-issues.md`）**：表格新增 `Owner / 目标版本 / 关闭时间` 三列（现 10 列），28 条历史条目全部补齐。Owner 暂用职责角色（前端 / 桌面端 / Android / QA-工程 / 产品），并写明规则：关闭时间只写实际复测通过日期，开放项写 `—`；目标版本对已关单是修复落版、对开放项是计划版本。表前新增 `## 问题台账（按 ID 排序；v0.3.9 起含 Owner / 目标版本 / 关闭时间）` 标题，顶部新增「v0.3.9 评审响应与台账治理」摘要。
- **待复测清理（有证据才关单）**：原 10 条「待复测」中 9 条关单——NF-009 / NF-019（qa 2a/2b）、NF-016 / NF-023（qa 第 3 项）、NF-024（qa 第 4/4b 项 + 字号 token）、NF-025（qa 6a）、NF-026（qa 第 5 项）、NF-022（源码核查：橡皮擦 `EraserIcon`、清空 `TrashIcon`）、NF-017（qa 扩到 28 条 + CI）；NF-027 部分通过（新建手写本命名由 qa 6b 覆盖，Android 局域网 Ollama 提示待真机），目标版本 v0.3.9。
- **本轮评审入账**：新增 NF-029 ~ NF-040 共 12 条，覆盖 2026-12-22 评审 P0-1 / P0-2 / P1-1 / P1-2（含剩余薄弱标签）/ P1-3 / P2-1 / P2-2 / P2-3、PM-1 / PM-2；v0.3.9 已完成的 NF-029 ~ NF-032、NF-034、NF-035、NF-038、NF-039 标「已关单」并附证据，未做的 NF-033（薄弱标签 Top3）、NF-036（闪卡徽标）、NF-037（二维码/自检，部分处理）、NF-040（学习侧投入 + 本地度量）排入 v0.4.0。
- **CI（`.github/workflows/ci.yml`）**：两个 Windows job —— `frontend-qa` 跑 `npm ci` → `npm run qa`（build + headless Edge 冒烟）→ `npm run check:licenses`；`rust-tests` 装 Node 22 + stable Rust + Cargo 缓存，先 `npm ci && npm run build` 生成 `dist/`，再 `cargo test --manifest-path src-tauri/Cargo.toml --locked`（`lan_hub_harness` 为 `#[ignore]` 手动 harness，自动跳过）。`concurrency` 取消同分支旧运行，`permissions: contents: read`。
- **冒烟补核心断言（`qa/smoke.mjs`，26 → 28 条）**：新增 `4a`（768 粗指针下可见且可用的按钮宽高 ≥44px、输入/下拉高 ≥44px）、`4c`（设置弹窗可 Esc 关闭；768 首页与弹窗无横向溢出）；`4b` 增加 1440 笔记/闪卡页无横向溢出校验。评审点名的 6 条核心断言里，触控尺寸、字号、无横向溢出、弹窗 Esc、同步状态已自动化；PDF 页锚点仍由 NF-028 的 35 项手工回归覆盖，尚未自动化。
- **清单同步（`docs/release-checklist.md`）**：第 2 节要求 CI 全绿并更新 qa 断言数（28）；第 4 节要求台账三列齐全、关闭时间只写实测日期、当版遗留 backlog 必须复测关单或降级排期。
- **验证**：本地 `npm run qa` **28/28 通过**；`cargo test --manifest-path src-tauri/Cargo.toml --locked` 通过（lib 19 + `db_integration` 36，`lan_hub_harness` 1 ignored）；`npm run check:licenses` 通过；`docs/known-issues.md` 40 行表格列数校验全部 10 列、ID 无重复。CI 工作流尚未在 GitHub 远端实跑（仓库当前无远端 / 未 push）。

### 已知边界
- 安卓真机配对复测已通过（2026-12-23，见上「真机链路实测」）；平板端「同步中心」在整包同步后的「待同步变更归零 / 最近同步时间」回写仍需装 0.3.9 新包后实测一次。
- 同步仍是明文 HTTP，配对码只解决「谁能读写」，不解决窃听；可信 Wi-Fi 风险提示已前置。
- `PUT /noteforge/sync-bundle.json` 的服务端二次确认（评审建议 3）未做，配对码 + 失败锁定是目前唯一门槛。
- 设置分组尚未在真实 Windows 桌面壳 + 安卓平板壳里各点一遍（本轮为 `dist` + IPC mock 的 1440/1024/768 截图与冒烟验证）；高频动作「立即备份 / 导出整库」尚未提到顶栏工具区，目前位于「设置 → 备份与导出」首屏。
- 第 ③ 条新增的 `list_review_days` 命令只在本机 `cargo test` + 前端 mock 冒烟中验证，尚未打安卓包真机复测（旧包没有该命令，前端会自动回退到 `lastReview` 口径，不会崩）。
- 第 ④ 条的字号 token 只在 `dist` + IPC mock 下度量与截图核查，未在真实桌面/平板壳里逐页走查；公式内上下标与 PDF 阅读器文字层（按 PDF 原始字号定位的透明文本）不计入「界面文字」，后者字号由 PDF 决定。
- 第 ⑤ 条的 AI 配置流程用 mock 的 `save_ai_provider` 验证，未接真实 Ollama / 网关跑一次「保存 → 测试连通性 → 提问」；整卡点击为鼠标便利路径，键盘用户仍走卡片上的铅笔图标按钮；未在真实桌面/平板壳里复测触屏点卡片是否与滑动滚动手势冲突。
- 第 ⑥ 条的 `.github/workflows/ci.yml` 只做了本地同命令验证（`npm run qa` 28/28、`cargo test --locked`、`npm run check:licenses`），尚未在 GitHub Actions 远端实际运行（仓库当前无远端）；首次远端运行时需确认 windows-latest 上 headless Edge 路径与 Tauri 编译依赖可用。PDF 页锚点仍为 NF-028 的手工 35 项回归，未纳入 `qa/smoke.mjs`。

## v0.3.8 — 局域网直连同步（同一 Wi-Fi 自动双向，无需第三方账号）

### 新增
- **PC 内置局域网同步服务**：桌面端启动时在 `0.0.0.0:8765` 起一个无外部依赖的 HTTP/1.1 同步服务（端口可用环境变量 `NOTEFORGE_LAN_PORT` 覆盖）。提供 `/health`、`/noteforge/sync-bundle.json`（GET 实时导出电脑端数据库快照，PUT 走 LWW 合并并回写同步时间）、`/noteforge/library/<文件名>` 与 `/noteforge/ink/*`（HEAD/GET/PUT，64KB 流式传输，临时文件原子替换，拒绝路径穿越）。只在数据库确有行变更时通知界面，避免空转刷新。
- **平板原生同步桥重写**：Android `syncNativeAll` 先拉取电脑端实时同步包，再同时按本地与远端文档清单同步 `library/` 附件（电脑端已有不同大小则以电脑端为准重新拉取，缺失则上传本地），下载走 `.part` 临时文件并校验 `Content-Length` 后原子替换，避免半截文件反向覆盖电脑原件；随后同步手写 JSON，最后才上传本机同步包。所有请求补上 Basic Auth 与状态码检查，连不上电脑时提示检查同一 Wi-Fi、电脑端运行状态与防火墙。
- **自动双向同步**：新增 `src/lib/webdavSync.ts` 统一同步入口，手动「立即全量同步」与自动同步共享同一次进行中的任务；应用在前台且已配置同步地址时每 15 秒双向同步一次，可在「备份与迁移」中关闭，面板显示最近同步时间/结果或错误原因。同步到新数据后自动刷新课程、笔记、闪卡与文档架。
- **局域网卡片与桌面端实时刷新**：备份与迁移面板新增「局域网直连同步（同一 Wi-Fi，双向自动）」卡片，桌面端显示可直接填到平板的同步地址（或端口被旧脚本占用的提示），平板端显示操作指引；桌面端监听 `nf-lan-imported` 事件，收到平板推送后刷新界面并提示合并条数。
- **Rust 集成测试**：`lan_sync_hub_serves_and_merges_bundles_and_library_files` 覆盖健康检查、同步包实时导出与合并、附件上传下载、文档路径重映射至电脑 `library/`、重复推送不重复触发事件及路径穿越拒绝。
- **修复真实旧数据导出同步包 500**：`excerpts.content_text` 在 schema 中可空（图片摘录 `image_crop` 无文字），此前导出直接按非空 `String` 读取，遇到历史图片摘录会让 `/noteforge/sync-bundle.json` 返回「Invalid column type Null at index: 4, name: content_text」。现导出时把 NULL 回落为空字符串，并新增回归测试 `sync_export_handles_null_excerpt_content_text`。
- **实机联调已验证**：Windows v0.3.8 启动后内置服务监听 `0.0.0.0:8765`，`/health` 与同步包端点正常；平板（vivo/iQOO PA2473，Android 16）安装 v0.3.8 后在同一 Wi-Fi 下自动同步成功：下载电脑端 21 份 PDF（约 2.7GB）、7 份原生手写 JSON，合并后平板显示 7 门课程 / 1 篇笔记 / 21 份文档，状态显示「23:48:58 已是最新」，电脑端同步时间同步更新，两端无崩溃日志。

### 关于此前「平板点了没反应」
- v0.3.7 平板保存的同步地址（`http://192.168.2.103:8765`）本身可用，但电脑端当时没有常驻同步服务监听 8765（旧 `start-sync-server.bat` 未运行），且平板的原生同步流程只上传旧版整包、不会按远端清单下载电脑端的 PDF 附件，也没有自动同步和状态反馈。现在只需让电脑端 NoteForge 保持运行（内置服务会自动监听 8765），平板保持同一 Wi-Fi 即可自动互备。

### 仍待后续
- 真实外部 WebDAV（坚果云 / Nextcloud）账号端到端、真实物理断网/切网重连、真实 AI 模型请求与「恢复完整备份」实机恢复仍待 v0.3.8 实机联调收尾。
- 局域网同步按家庭/校园可信 Wi-Fi 设计，暂未加 PIN / Token 认证；手写笔迹冲突暂按文件修改时间较新者覆盖；截图记笔记的 `clips/` 仍未纳入跨设备同步；同名但内容不同的附件以电脑端为准。
- Android 硬件返回键在 WebView 弹窗打开时会直接退到后台而不是先关闭弹窗，已记录为已知体验问题，待后续统一接入返回键栈。

## v0.3.7 — Android 真机回归与缺陷修复（不含 WebDAV）

### 真机全链路复测（vivo/iQOO PA2473，Android 16）
- 冷启动、v2→v5 升级后主链路复测通过：笔记列表 / 搜索定位 / 展开全文 / 新建 / 编辑保存 / 版本历史行级 diff 与恢复 / 删除与回收站彻底删除；闪卡新建、显示答案、评分（良好）、到期计数、列表状态、删除与回收站彻底删除；AI 助教空态与配置弹窗移动端局域网 IP 提示；分屏模式退出与切换；备份迁移弹窗的复制诊断信息、完整备份生成、全量校验（SQLite / 全文索引 / 附件）、一键重建全文索引、导出 Markdown、导出 Obsidian 库（zip）、无闪卡时导出 Anki CSV 提示、存储路径与读写自检（7 项全部通过）；原生手写本在「手写画笔」模式下绘制、撤销 / 重做、翻页、笔迹落盘与重新打开恢复通过。
- **修复回收站彻底删除残留文件**：清理文档 / 课程 / 空回收站 / 过期自动清理时，同步删除 `<data_dir>/library` 下对应的原始附件与 Android 原生手写 `noteforge_ink/<docId>_*.json` 笔迹文件；严格校验路径必须位于应用自己的 library 内，绝不误删外部路径；新增集成测试 `recycle_purge_cleans_library_and_native_ink_artifacts` 覆盖单文档、整课清理与外部路径保护。
- **修复 Android 原生手写本手指书写无提示**：原生手写默认单指模式是「拖拽画布」（为触控笔防误触保留），纯手指平板用户会误以为笔坏了；现在首次进入且处于拖拽模式时弹出一次性提示，说明可在右上角 ⚙ 切换「手写画笔」，设置项标题也改为更直白的说明。
- **修复移动端 AI 助教空态 / 引导文案**：手机 / 平板不再提示「一键填入本地 Ollama」，改为引导填写电脑上的 Ollama 局域网地址，与配置弹窗的移动端行为一致。

### 仍待后续
- 真实外部 WebDAV（坚果云 / Nextcloud）账号端到端、真实物理断网/切网重连、真实 AI 模型请求与「恢复完整备份」实机恢复转 v0.3.8。
- Android 硬件返回键在 WebView 弹窗打开时会直接退到后台而不是先关闭弹窗，已记录为已知体验问题，待后续统一接入返回键栈。

## v0.3.6 — Android 真机冒烟与旧库实机升级验证

### 真机冒烟（Android 平板）
- 连接真机（vivo/iQOO PA2473，Android 16，arm64-v8a，2064×3096 / 400dpi）安装 v0.3.6 arm64 debug APK，冷启动正常，无崩溃与未捕获 JS 异常。
- 实测旧库升级：设备上原有 v2 数据库首次启动自动迁移到 schema v5，生成升级前快照 `backups/noteforge-backup-premigrate-v2-to-v5-2026-12-21T12-59-10-071Z.db`；迁移后 `PRAGMA user_version = 5`、5 条迁移记录齐全、`integrity_check = ok`，课程 / 笔记 / 文档 / 手写数据保留，`sync_changes` 56 条已回填。
- 主链路点按走查：笔记列表、PDF 文档架（首页封面缩略图）、阅读/手写页打开 451 页 PDF（第 13 页、194% 缩放渲染清晰，左侧手写工具栏正常）、闪卡工作区、AI 助教空态、备份与迁移弹窗（同步中心 2.0 显示设备 ID / 56 条待同步变更 / 0 冲突）均正常，logcat 无 FATAL / 未捕获异常。
- 版本同步脚本 `scripts/sync-version.mjs` 现在同时更新 `src-tauri/gen/android/app/tauri.properties` 的 versionName 与 versionCode（0.3.6 → 3006），避免 Android 安装包版本号长期停留在 0.1.0 / 1000；发版清单同步更新。

### 仍待后续
- 真实外部 WebDAV（坚果云 / Nextcloud）账号端到端、真实物理断网/切网重连尚未实测，转 v0.3.7。
- Windows 安装包 0.3.6 真机冷启动与桌面端重复启动 / 凭据重启检查随本轮桌面构建交付；Android 旧包 `com.noteforge.app`（0.1.0）与新版 `com.noteforge.zhishu`（0.3.6）并存，未自动卸载旧包。

## v0.3.5 — Nextcloud PROPFIND 兼容修复与真实 curl 联调回归

### 修复
- 修复 `extract_hrefs` 只识别无前缀 `<href>` 的问题：Nextcloud / ownCloud（SabreDAV）的 PROPFIND 返回带命名空间的 `<d:href>`，此前会解析出空列表，导致远端设备流列表为空、分块续传也识别不到已完成分块；现按标签本地名校验，同时兼容 `<href>`、`<d:href>`、绝对 URL 与相对路径。
- 回归测试 `extract_hrefs_handles_namespaced_nextcloud_propfind` 覆盖带命名空间响应、分块序号解析、`origin_of` 与绝对路径 href 解析。

### 真实 HTTP + curl 联调回归
- 测试内新增本地 HTTP WebDAV 服务端（支持 MKCOL / PROPFIND / GET（含 Range）/ HEAD / PUT / MOVE / DELETE、`status.php` 与 Nextcloud 分块 `.file` 组装），用真实 `curl` 驱动的 `CurlWebDavStorage` 跑通整轮 `webdav_sync_with_storage`。
- 新增测试 `real_curl_chunked_upload_fails_then_resumes_against_local_http_dav`：4 MiB+ 附件走 Nextcloud 分块上传；首个分块成功、后续分块与整文件回退 PUT 均连续失败时，第一轮给出上传告警并保留已完成分块；第二轮通过 PROPFIND 识别并跳过已完成分块、只补缺失分块，最终经 MOVE `.file` 原子提交，校验远端 blob 内容逐字节一致、设备同步流也经真实 curl 上传成功。
- 该回归覆盖了真实 curl 的 Expect: 100-continue、分块 PUT、MOVE 头与失败重试/跨轮续传链路；真实外部 WebDAV 账号联调与安装包真机冷启动仍待实测。

## v0.3.4 — 附件分块续传与同步传输抽象层

### 附件上传分块 / 断点续传
- 大附件（> 4 MiB）上传前探测服务器能力：Nextcloud / ownCloud 通过 `status.php` 识别后走分块上传 v2（4 MiB 分块，已上传分块经 PROPFIND 识别并跳过，最后 MOVE `.file` + `OC-Total-Length` 原子提交）。
- 分块失败时保留已完成分块，下次同步只补缺失分块并继续提交；单个分块 5xx / 429 / 网络错误立即重试一次；分块协议不可用（MOVE 不支持、服务端不识别等）时自动回退整文件 PUT + 原有重试，失败原因合并进告警清单。
- 普通 WebDAV 服务（如坚果云或不支持分块上传的服务器）能力探测失败时继续走整文件 PUT，行为与之前一致；下载侧 `.part` + `curl -C -` 断点续传保持可用。

### 同步传输抽象层
- 新增 `WebDavStorage` trait（MKCOL / PROPFIND / GET / HEAD / PUT 文件与字节 / MOVE / DELETE / 断点下载），当前桌面实现为 `CurlWebDavStorage`；`webdav_sync_with_storage` 只依赖存储抽象，为对象存储或自建同步服务保留接入点。
- 同步流上传、旧版同步包检查、附件上传下载与逐设备拉取全部改走 trait；WebDAV 命令入口只负责读取配置与构造 curl 实现。
- 修复 `origin_of` 解析绝对 URL 时多出一个斜杠的缺陷（此前会把 `https://host` 拼成 `https:///host`，影响绝对路径 href 解析与 Nextcloud 分块端点探测）。

### 回归测试
- 新增单元测试：`chunk_upload_detects_nextcloud_and_resumes_after_failure`（分块失败保留、下次续传跳过已完成分块、`.file` 组装校验）、`chunk_upload_falls_back_when_move_unsupported_and_sync_uses_storage_trait`（trait 驱动整轮同步 + MOVE 不支持时回退 PUT）、`sync_surfaces_transport_outage_then_recovers_on_retry`（模拟断网报错、恢复后重试成功）。
- 真实外部 WebDAV 服务（坚果云 / Nextcloud）端到端与真实拔网线重连仍待在具备账号的环境下实测；本轮以本地 HTTP 与内存存储替身覆盖协议与恢复路径。

## v0.3.3 — 正文行级三路合并与行内 diff

### 同步合并（正文行级）
- 笔记正文新增行级三路合并：在 `sync_peer_bases` 公共基线之上按行做 LCS 对齐，双方修改**不同行**时自动合并，不再把整篇正文标为冲突；仅当双方改到同一处（重叠行片段）才进入冲突中心，且其余可自动合并的行仍会进入冲突快照与回传结果。
- 行级合并粒度是「改动片段（hunk）」：相邻被改动的行会被对齐成一个片段，若双方都改了该片段内的不同行仍按该片段冲突处理；单次 LCS 单元格上限 600 万，超大正文超限时安全回退为整字段冲突，不会卡死或丢字。
- 冲突中心正文差异改为**逐行并排 + 行内高亮**：本机改动行用琥珀色底、远端改动行用海蓝色底，两侧相同行保持普通样式，便于一眼定位冲突段落；超大文本（超过 60 万单元格）自动回退为左右整段并排显示。
- 回归测试新增 `sync_v2_note_line_level_three_way_merge_and_partial_conflict`（分离改动零冲突自动合并、重叠改动仅冲突行交给用户、非冲突行自动合并）与 `sync_v2_v4_database_upgrades_to_v5_with_snapshot_and_data`（模拟 v4 旧库升级：自动快照 v4 备份、创建 `sync_peer_bases`、存量笔记内容保持不变）。

### 仍待后续
- 附件上传分块 / 断点续传（当前上传仍为整文件 PUT + 失败重试一次并入下轮告警重试）。
- 真实 WebDAV 服务（坚果云 / Nextcloud）端到端联调与真实断网重连回归；旧库 v4 → v5 已完成自动化回归，但尚未在真实安装包上手动升级验证。
- 同步传输抽象层（storage trait）尚未抽出，WebDAV 逻辑仍在 `commands/sync.rs`。

## v0.3.2 — 字段级自动合并与同步日志 GC

### 同步合并（schema v5）
- 新增 `sync_peer_bases` 基线快照表（schema v5）：每次成功导入一台设备的变更流后，按 peer 保存已合并实体的最新快照，作为下次同步的三路合并公共祖先；实体硬删除时同步清理对应基线。
- 三路字段合并：比较「本机 / 远端 / 上次共同基线」，只有一方改动的字段自动采用改动后的值；双方改成相同值直接收敛；只有双方改成**不同值**的字段才进入冲突中心。非冲突字段自动合并，不再因为整行任意字段不同就整篇冲突。
- 冲突记录收窄到真正的冲突字段（例如只改标题与只改正文 → 零冲突；A 改标题+正文、B 只改正文 → 只把 `contentMd` 记冲突）。冲突快照中的本机 / 远端版本都保留自动合并后的非冲突字段，点「采用本机 / 采用远端 / 双方保留」不会丢失另一方已合并的干净改动。
- 自动合并后的整行会生成一条新的本地变更流并回传其他设备，保证合并不只停留在本机；合并计数通过 `auto_merged_fields` 暴露，WebDAV 同步完成提示会显示「自动合并 N 处非冲突字段」。
- 课程、笔记、闪卡都支持字段级三路合并：课程名字 / 学期 / 颜色 / 状态 / 考试日期，笔记标题 / 正文 / 类型 / 标签，闪卡正面 / 背面 / 标签。

### 变更日志与墓碑 GC
- 新增 `compact_sync_changes`：`export_sync_feed` 本来就只发送每个实体的最新变更，因此每次设备流上传成功后立即压缩本地 `sync_changes`，只保留每个实体的最新行（当前状态或 purge 墓碑），避免每次编辑都累积历史变更把库越撑越大；`AUTOINCREMENT` 保证压缩后新变更的 `seq` 仍然单调递增。
- purge 墓碑不会在压缩中被清掉，长期离线设备重新联网后仍能收到硬删除并清掉本地旧行；软删除本身仍由回收站保留期策略在到期后物理清理并自动生成 purge。

## v0.3.1 — PC 阅读器止血与同步加固

### 同步加固（v0.3.1 第一批）
- 弱网超时：附件上传 / 下载按文件大小动态放宽 `curl --max-time`（基础 60 秒，约每 128 KiB 加 1 秒，上限 15 分钟），连接超时仍保持 10 秒；控制类请求维持 60 秒。
- 单设备失败隔离：列出远端设备流后，某台设备的同步流拉取超时、HTTP 失败、解析失败或合并失败只记入本轮告警并继续同步其他设备；旧版同步包损坏 / 旧附件失败同样不再阻断 v2 增量同步。
- 附件传输韧性：下载改为写入 `.part` 临时文件，使用 `curl -C -` 从已有断点续传，校验 SHA-256 通过后才替换正式文件；校验不符立即丢弃损坏文件，网络中断保留断点下次继续。上传失败（5xx / 网络错误）立即重试一次，仍失败则写入告警清单，下次同步自动重试。
- 同步结果新增 `warnings` 告警清单：备份与 WebDAV 面板同步完成后展示本轮未完成的设备 / 附件及原因，不再把部分失败伪装成完全成功；本机同步流上传同样带重试。
- 错误信息白话化：域名解析失败、连接被拒绝、超时、HTTPS 证书、认证失败等网络错误，以及 401 / 403 / 404 / 409 / 413 / 423 / 429 / 507 / 5xx 等 HTTP 状态，统一转换为可操作的中文提示。
- 冲突中心新增字段级并排差异对照：只列出双方不同的标题 / 正文 / 类型 / 标签 / 闪卡正反面 / 课程属性等字段，本机与远端两列并排显示（正文保留换行），处理按钮仍为采用本机 / 采用远端 / 双方都保留。
- 全量校验引导：检测到全文索引异常时提示并高亮「一键重建全文索引」按钮，重建后即时刷新校验状态；缺失 / 损坏附件给出对应的补齐或重新同步建议。

### 阅读器划词与高亮
- PC（精细指针）打开 PDF 默认进入「划词」模式，手写/划词改为显式二选一开关；粗指针平板仍默认手写，手写模式下文字层彻底禁用指针与选择（覆盖 span 的 `pointer-events:auto`）。
- 选区监听改为 `selectionchange` + `mouseup/touchend` 双保险，拖选在页面外松开也能捕获；高亮/摘录在选区时即快照页码与归一化矩形，点击操作按钮不再因浏览器清空选区而丢失位置，跨页可见区域高亮落到真实所在页。
- 高亮/摘录操作按钮 `mousedown` 阻止默认，避免点击时取消拖选。

### 截图记笔记（PC 补齐）
- 阅读器新增「截图记笔记」：工具栏按钮、长按页面约 0.65s、`Ctrl+Shift+S` 三种入口；进入后在 PDF 页 / 图片 / 手写本上拖拽框选，或将当前页整页截图。
- 截图由 Canvas 按当前缩放与 DPR 合成（PDF 位图 + 已存高亮 + 手写墨迹），保存为 `<app_data>/clips/clip-*.png` 并登记 `image_crop` 摘录；同时自动新建或追加到侧边 Markdown 笔记并保存，图片以 `noteforge-clip://<文件名>` 嵌入。
- 新增命令 `save_reader_clip`、`read_clip_image`；笔记 Markdown 支持图片渲染，摘录弹窗支持图片预览与「转为笔记」。
- 侧边笔记新增「编辑 / 预览」切换：截图插入后自动切到预览，右侧直接显示截图图片而不是 `![...](noteforge-clip://...)` 原始 Markdown；打开已含图片的笔记也会优先显示预览，随时可切回编辑。

### 扫描版 PDF 离线 OCR 划词（PC）
- 阅读器检测到当前 PDF 页没有内嵌文字层（纯图片扫描件）时，自动用 Windows 本机离线 OCR 识别当前页，输出词级坐标并叠加透明可选文字层；扫描版教材也能直接拖选、高亮和存摘录。
- 新增后端命令 `ocr_reader_page`：按页 PNG 调用 `Windows.Media.Ocr`（优先简体中文），返回页面尺寸、文本行与每个词框坐标；OCR 结果按文档 + 页码缓存到本机 `localStorage`，再次打开同一页无需重复识别。
- 顶部提示条显示「正在 OCR 识别第 N 页…」或失败原因，失败可手动「重试 OCR」；切到手写/截图模式时 OCR 文字层自动禁用，不抢手势。
- 离线 OCR 边界：扫描件识别可能有错字，复杂公式、上下标与数学符号可能识别不准；识别只针对当前页按需触发，不一次性处理整本扫描书。

### 平板能力迁移
- PC 文档架补齐 PDF 首页封面缩略图（pdf.js 顺序懒加载 + 内存缓存），不再只有灰条骨架卡；与 Android 原生 `getPdfThumbnail` 能力对齐。
- 截图文件目前保存在本机应用数据目录 `clips/`，尚未进入 WebDAV 附件同步通道；跨设备打开含截图的笔记会显示「截图文件不在此设备」占位。

## v0.3.0 — 同步引擎 2.0

### 数据层与协议
- 新增 SQLite schema v4：`sync_changes`（本地变更日志：seq、device_id、实体、op upsert/purge、HLC）、`sync_conflicts`（冲突快照）、`sync_peer_cursors`（每设备游标与上次同步 HLC）、`sync_attachments`（附件 SHA-256 内容清单）。旧库升级前照常自动快照（`noteforge-backup-premigrate-v3-to-v4-*`）。
- 每设备独立 `device_id` + 自增 `seq` + 混合逻辑时钟（HLC，不依赖本机时钟准确）；读写/软删/硬删触发器自动记录变更（导入、恢复备份期间抑制），迁移时回填存量实体；硬删除先清理旧 pending 再记录 `purge`。
- 同步流协议独立编版本（`protocol: 2`），高于本机协议时明确拒绝并提示升级；每次同步只应用 `seq > last_seq` 的增量，重复导入同一流幂等。

### 冲突与合并
- 并发修改按 HLC 判定：本机在上次与某设备同步后改过同一实体，且远端也带来不同内容时，生成冲突记录并保留本机 / 远端两份完整快照，不静默丢失；覆盖课程、笔记、闪卡，按字段列出差异。
- 冲突中心支持「采用本机」「采用远端」「双方都保留」：笔记选「双方都保留」会额外生成「冲突副本 · 原标题」新笔记（写入版本历史），其余类型可直接采用任一方快照并恢复为未删除状态。
- 远端硬删除（彻底删除 / 清空回收站）作为 `purge` 变更传播到其他设备并级联清理所属会话；软删除墓碑继续通过整行同步传播。

### 附件
- 文档附件写入 SHA-256 哈希并维护 `sync_attachments` 清单；附件走独立内容寻址通道 `/noteforge/blobs/<sha256>`，上传前 HEAD 去重，下载后校验哈希，不一致立即删除。
- 兼容旧版 `/noteforge/library/<文件名>` 附件下载回退；旧版整包同步包首次同步自动迁移导入（含旧附件），之后不再重复拉取。

### 传输与多端
- WebDAV 同步升级为每设备一条变更流 `/noteforge/sync-v2/<device_id>.json`：PROPFIND 列出其他设备并逐台增量合并，本机流先 PUT 临时文件再 MOVE 原子改名（不支持 MOVE 时回退直接 PUT）。
- 接收端按原始 HLC 中继已导入实体，第三台设备可只连任一在线设备完成冷启动；同 HLC 不重复记录，避免设备间回声。
- 恢复备份时保留本机同步设备身份与时钟状态，并把恢复后的全量状态（含消失实体的 purge）重新发布给其他设备。

### 体验与新命令
- 数据工具弹窗新增「同步中心 2.0」面板：本机设备 ID、待同步变更数、最近同步时间、已同步设备列表、冲突中心（双方版本摘要与处理按钮）、全量校验（SQLite 完整性 / FTS5 完整性 / 附件缺失与损坏统计）、一键重建全文索引。
- 新增命令：`list_sync_conflicts`、`resolve_sync_conflict`、`get_sync_status`、`verify_sync_integrity`、`rebuild_search_index`；`webdav_sync_now` 返回报告新增 `conflictsDetected` 与 `peersSynced`，同步完成后自动刷新主界面。
- 轻量整包导出 / 导入命令保留作为兼容入口。

### 测试
- 新增 5 个集成测试：变更日志/HLC 单调与导入抑制、双端并发改同一笔记（冲突记录、双方保留副本、采用远端）、软删墓碑与硬删 purge 传播、第三设备经中继冷启动不回声、SHA-256 附件哈希与损坏检测、状态视图、10,000 条笔记同步与幂等重放。
- 全量：Rust 单测 6 + 集成 27、`tsc --noEmit`、`npm run build`、`npm run qa` 12/12（新增同步中心展示与冲突处理断言）。

### 已知边界
- 合并仍为整行 LWW（冲突不静默丢失但非字段级自动合并）；未做正文三路合并 / 并排差异高亮。
- 附件为整文件 PUT/GET，未做分块与断点续传；墓碑未做定期 GC。
- WebDAV 传输未抽 trait，单设备流每次上传的是压缩后的最新实体快照（含依赖闭包），超大数据量时流量仍偏大；真实 WebDAV 服务器 / 真机与旧库 v3 → v4 迁移待联调冒烟。

## v0.2.0 — 数据主权

### 版本历史
- 新增 SQLite schema v3：`note_revisions` 表（每篇笔记独立快照）。旧库启动升级前继续自动生成 `noteforge-backup-premigrate-v2-to-v3-*` 快照；完整备份恢复兼容旧 schema（按公共列复制后自动补迁移）。
- 创建笔记与每次实际内容变更前自动留快照；连续相同内容自动去重，每篇最多保留 30 个版本。
- 笔记卡片新增「版本历史」入口：版本时间线、与当前版本的行级 diff（红删绿增）、确认后恢复；恢复前会把当前内容存为一个 `restore` 快照，因此恢复本身也可再次撤销。
- 新增命令：`list_note_revisions`、`restore_note_revision`。

### 回收站
- 新增统一回收站：课程、笔记、文档、闪卡（随课程级联删除的子项归并在课程条目下），支持单项恢复、彻底删除（按外键级联清理并正确触发 FTS 索引维护）与一键清空。
- 保留期可配（7 / 30 / 90 天或永不，默认 30 天）；打开回收站时自动彻底清理超过保留期的顶层项目。
- 新增命令：`list_recycle_bin`、`restore_recycle_item`、`purge_recycle_item`、`empty_recycle_bin`、`set_recycle_retention_days`。

### 开放格式导入 / 导出
- 导出 Obsidian 库（zip）：按课程分目录生成带 YAML frontmatter 的 Markdown（保留 `[[双链]]`），可读取的文档附件尽力打入 `NoteForge/附件/`，单次附件上限约 150 MB，跳过项会在结果中提示。
- 导出闪卡 Anki CSV：带 `#separator:Comma` / `#html:true` / `#columns:Front,Back,Tags` 头，正确处理引号、逗号与换行。
- 导入 Markdown 多文件 / 文件夹：解析 frontmatter 标题与标签，回退首个 H1 或文件名；导入前预览新增 / 重复 / 无效明细，写入时再次按同名去重。
- 导入 Anki CSV / TSV：识别 `#separator`，支持引号、转义引号和多行单元格，`<br>` 还原为换行；按正反面完全相同去重；直接导入 `.apkg` 二进制包会给出明确提示。
- 新增命令：`export_workspace_obsidian`、`export_flashcards_anki_csv`、`preview_markdown_import`、`import_markdown_files`、`preview_flashcard_import`、`import_flashcards_text`。
- 数据工具弹窗新增「开放格式导入 / 导出」与「回收站」两个面板。

### 测试
- 新增 3 个集成测试：版本历史（去重快照、恢复留痕）、回收站（单项恢复 / 彻底删除 / 级联 / 保留期过期清理）、开放格式 round-trip（Obsidian 目录、Markdown 预览与导入、Anki CSV/TSV 往返去重、`.apkg` 拒绝）。
- 迁移测试升级到 v3（22 个集成测试全过）；`qa/smoke.mjs` 扩展到 11 项断言（新增版本历史差异与二次确认、回收站恢复刷新）。
- 全量：Rust 单测 6 + 集成测试 22、前端 `tsc` + `vite build`、`npm run qa` 11/11。

### 已知边界
- 批注 / 闪卡暂未做版本历史；单篇 / 整库 PDF 导出与 `.apkg` 二进制支持未做。
- 版本历史属于本地数据安全网，不进入轻量同步包；完整备份（v0.2.0 起）会一并备份 `note_revisions`。

## v0.1.1 — 稳定收尾

### 修复与体验
- 笔记列表「展开全文」改为按实际溢出（`scrollHeight > clientHeight`）显示，短笔记不再出现无效按钮（NF-009 / NF-019）。
- 手写工具栏橡皮擦使用独立图标，不再与「清空本页」共用垃圾桶（NF-022）。
- 「复制诊断信息」入口移到面板常驻位置，点击后在按钮旁就地提示「已复制 / 复制失败」，补上剪贴板拒绝处理；备份弹窗副标题改为学生能懂的白话（NF-023）。
- 粗指针（平板 / 手机）下所有 10px / 11px 元信息、标签、筛选芯片字号统一提升到 12px（NF-024）。
- 文档导入：「填路径」改为「输入本地路径」，示例路径按平台显示，并补说明文案；空态按钮统一禁用（NF-025）。
- 弹窗打开时 Toast 自动降到遮罩层之下，不再压住弹窗主按钮和内容（NF-026）。
- 手写本新建改为弹出命名确认对话框（默认名带日期时间，可修改后创建）；平板 / 手机端 AI 配置不再填入不可达的 `localhost`，改为提示填写电脑局域网 IP（NF-027）。

### 工程底座
- 桌面端增加单实例锁：重复启动会提示并退出，避免两个进程同时写同一个 SQLite 库。
- 凭据存储升级：Windows / macOS 优先写入系统凭据库（Credential Manager / Keychain）；其余平台回退为 AES-256-GCM 加密文件（旧 XOR 数据仍可兼容读取）；盐值文件为空时不再静默重建导致已有 Key 失效。
- 数据库迁移前自动用 `VACUUM INTO` 在 `backups/` 生成 `noteforge-backup-premigrate-*` 快照，快照失败则中止迁移。
- 前端拆包：pdf.js、KaTeX、JSZip、React 拆为独立 chunk，文档阅读器改为按需懒加载，主包由约 1.3 MB 降至约 159 kB，消除 500 kB chunk 警告。
- 新增 `npm run qa` 冒烟脚本（`qa/smoke.mjs`，无额外依赖，使用本机 Edge/Chrome + 模拟 Tauri IPC）：覆盖启动渲染、展开全文、诊断信息、粗指针字号、Toast/弹窗层级、输入本地路径与新建手写本命名等 9 项断言。
- 新增 `npm run version:set -- x.y.z` 统一同步 `package.json` / `Cargo.toml` / `tauri.conf.json` 版本号，并补充发版检查清单 `docs/release-checklist.md`。

### 测试
- 新增凭据加解密、篡改检测、空盐值报错、旧 XOR 兼容单测。
- 新增迁移前自动快照集成测试（构造 v1 库 → 打开升级 → 校验快照仍为 v1 且数据完整）。
- 新增 `percent_decode` 单测，覆盖中文、空格、`+` 与畸形百分号序列。
- 全量：Rust 单测 6 + 集成测试 19、前端 `tsc` + `vite build`、`npm run qa` 9/9。

## v0.1.0 — 首个可用版本

- 本地优先学习工作台（Tauri 2 + React + Rust + SQLite/FTS5）：课程管理、Markdown 笔记与双链、PDF / EPUB / Markdown 文档阅读与摘录、手写批注、FSRS 闪卡复习、考期冲刺包、AI 助教（可配置 Ollama / 兼容网关与 RAG）、WebDAV 同步、整包备份与恢复、数据库自检。
- 完成一轮代码审查修复：同步导入完整性、备份恢复补全 `document_relations`、软删除可撤销、异步化耗时命令、AI curl 健壮性、PDF 阅读器资源释放与定位、raw 字节导入等。