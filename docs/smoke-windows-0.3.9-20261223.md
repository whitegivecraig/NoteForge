# NoteForge 0.3.9 Windows 桌面实机冒烟记录

- 日期：2026-12-23 20:53 – 21:20（本地时间）
- 机器：A123（Windows 10.0.26300），release 包 `src-tauri/target/release/noteforge.exe`（19:28 构建，0.3.9）
- 真实数据目录：`%APPDATA%\com.noteforge.zhishu`（DB 450 KB，library 25 个附件 2.79 GB，backups 8 条旧备份）
- 驱动方式：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 --remote-allow-origins=*` 启动 release 包，CDP 连 `http://tauri.localhost/`
- 截图：`D:\notebook\.box-agent-scratch\desktop-smoke\shots\`

## 结论

release 0.3.9 真机冷启动、备份/恢复、单实例、设置四个分组、诊断自检均通过，**无数据丢失**。
发现 4 个低优先级观察项（见文末），没有 P0/P1。

## 逐项结果

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 冷启动（真实数据） | ✅ 窗口 `NoteForge · 知枢` 正常，首页渲染 7 门课程 / 1 篇笔记 / 阅读·手写 (21)，无启动失败弹窗 | `shots\01-home.png` |
| 设置四个分组 | ✅ 同步 / 备份与导出 / 数据与回收站 / 诊断 均正常渲染，真实壳无样式错位 | `02/03/05/08/09/11-*.png` |
| 数据与回收站 | ✅ 11 项已删内容，可恢复/彻底删除 | `08-settings-data.png` |
| 诊断自检 | ✅ 7/7 通过（SQLite 3.55.0 · WAL · FTS5 trigram · 软删隔离 · 事务回滚），课程 7 / 笔记 1 不变 | `10-selftest-result.png` |
| 完整备份 | ✅ 生成 `noteforge-backup-2026-12-23T12-59-10-107Z`：manifest schema 5，25 个附件 2.79 GB，db 647 KB，与源一致 | `04-after-backup.png`、`05-backup-list.png` |
| 恢复完整备份 | ✅ 先自动生成安全快照 `…-2026-12-23T13-01-01-357Z`（含改库后的 2 篇笔记），再从 12:59 备份恢复 | — |
| 备份 → 改库 → 恢复 | ✅ 备份后新建「冒烟测试-临时笔记-20261223」→ 笔记 2 篇；恢复后回到 1 篇，临时笔记消失，21 个文档、25 个附件（2.79 GB）完好 | `06-note-created.png`、`12-after-reload.png` |
| 恢复后重载 | ✅ 刷新页面无 console error / exception，首页数据正确 | — |
| 重复启动（正常启动） | ✅ 第二个实例弹出原生对话框「NoteForge 知枢已经在运行中。请切换到已打开的窗口继续使用，无需重复启动。」并退出；首实例不受影响 | — |
| 凭据重启检查 | ✅ 在 WebDAV 密码框保存测试密码 → Windows 凭据管理器出现 `__webdav__.com.noteforge.zhishu`；重启后密码框占位符变为「已保存密码（留空不改）」，说明已读回。测试后已用 `cmdkey /delete` 还原 | — |

## 观察项（均 P3，已登记 known-issues：NF-041 ~ NF-044）

1. **备份列表大小单位**：2.79 GB 的完整备份显示为 `Schema v5 · 2927425.3 KB · 含 25 个附件`（`SelfTestPanel.tsx` 用 `(b.bytes/1024).toFixed(1) KB` 固定 KB）。→ v0.3.10 已修，见下节。
2. **第二个实例先闪一下空白窗口**：窗口配置在 setup 钩子之前创建，第二实例约 0.7s 时已出现可见的 `NoteForge · 知枢` 空窗口，随后才弹「已经在运行中」对话框。→ v0.3.10 已修，见下节。
3. **自动同步状态长时间停在「正在同步…」**：本机 `app_settings.webdav_config` 指向不可达的 `http://192.168.2.103:8765`，`webdavSync.ts` 原生同步超时 30 分钟，期间同步面板一直显示「正在同步…」，无超时提示。→ v0.3.10 已修，见下节。
4. **带 WebView2 远程调试参数时单实例保护不生效**：第一实例带 `--remote-debugging-port` 启动时，第二实例在 setup 之前就因 WebView2 `0x8007139F` panic（`Failed to setup app: failed to create webview`），不会弹提示。仅影响调试场景，正常启动无此问题。→ v0.3.10 已修，见下节。
5. （已知问题）全部课程视图下「写笔记」默认保存到「线性代数」，已复现，与 known-issues #2 一致。

## v0.3.10 修复复测（2026-12-23 21:25 – 21:35）

改动：单实例锁检查从 `setup` 提前到 `run()`（`src-tauri/src/lib.rs`，桌面端新增 `dirs = "7"`）；`formatBytes()` 补 GB 档并在备份列表使用；`webdav_sync_with_storage` 首个 `MKCOL` 兼作连通性探测、`humanize_curl_error` 补「连接失败」分支、自动同步失败后 60 秒退避；新增 `errorDetail()` 去掉「参数无效：」前缀。版本号同步为 0.3.10（Android versionCode 3010）。

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 第二实例（第一实例正常启动） | ✅ 全程只出现 `#32770` 原生提示框「NoteForge 知枢已经在运行中。…」，未创建任何 Tauri 窗口；退出码 0；第一实例存活 | `single-instance-v2.ps1` 输出 `windows ever seen: #32770 …` |
| 第二实例（第一实例带 `--remote-debugging-port=9333`） | ✅ 同上，只弹提示框，无 `0x8007139F` panic | 同上 |
| 备份列表大小 | ✅ `Schema v5 · 2.79 GB · 含 25 个附件`；旧版 `.db` 仍为 `612 KB` / `464 KB` | `shots\15-backup-size-gb.png` |
| 自动同步（不可达地址） | ✅ 约 2 秒转红：「无法连接 WebDAV 服务器：连接失败，请确认地址和端口正确且服务已启动（服务器地址：http://192.168.2.103:8765）（1 分钟后重试）」；12 秒后复查仍是该错误，不再闪回「正在同步…」 | `shots\14-sync-error-fast.png` |
| 校验 | ✅ `npx tsc --noEmit`、`npm run build`、`npm run qa` 28/28、`cargo test --locked`（单测 20 + 集成 36）、`npm run check:licenses` | — |
| 安装包 | ✅ `npm run tauri build` → `target/release/bundle/msi/NoteForge_0.3.10_x64_en-US.msi`（7.06 MiB）、`bundle/nsis/NoteForge_0.3.10_x64-setup.exe`（4.72 MiB）；用打包后的 exe 复测单实例通过 | — |

## 环境备注

- 上一轮卡在 WebView2 创建阶段（日志只有 `run() entered`）的原因：残留 `msedgewebview2.exe` 占用用户数据目录/调试端口。清理残留进程后，原始 `EBWebView` 与新建的配置都能正常启动，未再复现。
- 启动方式：本会话的 shell 会随命令结束回收子进程，需要用 `Invoke-CimMethod Win32_Process Create` 以脱离进程树的方式启动，进程才能跨命令存活。
- 测试产生的残留（待确认是否删除）：
  - `%APPDATA%\com.noteforge.zhishu\backups\noteforge-backup-2026-12-23T12-59-10-107Z`（2.86 GB，本次测试备份）
  - `%APPDATA%\com.noteforge.zhishu\backups\noteforge-backup-2026-12-23T13-01-01-357Z`（2.86 GB，恢复前自动快照）
  - `%LOCALAPPDATA%\com.noteforge.zhishu\EBWebView.testnew-205724`（42 MB，测试期间新建的 WebView 配置；原 `EBWebView` 已还原）
  - `D:\notebook\.box-agent-scratch\desktop-smoke\profile-backup-20261223-192957`（5.6 GB，上一轮的整目录备份）
- 测试结束后 NoteForge 已退出，未留下运行中的进程。

## 可复用的脚本

- `drive.mjs`：CDP 驱动（eval / evalfile / click / clicktestid / shot）
- `console-check.mjs`：重载页面并收集 console error / exception
- `single-instance-normal.ps1`：正常启动下验证第二实例弹窗并自动关闭
- `single-instance-v2.ps1`：v0.3.10 复测用——记录第二实例（含其 powershell 子进程）出现过的所有可见窗口类名/标题，确认只有 `#32770` 提示框、无 Tauri 窗口，并读退出码
- `q.py` / `q3.py`：只读查库计数
