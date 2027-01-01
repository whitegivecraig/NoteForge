# NoteForge / 知枢 发版检查清单

适用：每个版本（补丁 / 次版本）发布前逐项确认。

## 0. 一键发版（Windows / Android 独立双轨流水线）

Windows 安装包与 Android APK 共享同一仓库 `main` 主干，但**版本号、发版 tag、GitHub Actions 流水线与应用内更新轨道已完全拆分**，两边可以按各自节奏独立发版，互不阻塞、互不误报更新：

- **Windows（EXE / MSI）**：`.github/workflows/release-windows.yml`，监听 `v*` / `win-v*`（`make_latest: true` 兼容旧版桌面端）。
- **Android（APK）**：`.github/workflows/release-android.yml`，监听 `android-v*`（`make_latest: false`，不抢桌面端 `/releases/latest`）。
- **应用内更新**：`src-tauri/src/updater.rs` 拉取 `/releases?per_page=30` 并按平台过滤（Windows 只看 `v*` / `win-v*` + `.msi/.exe`；Android 只看 `android-v*` + `.apk`，过渡期兼认带 `.apk` 的旧 `v*`）。

### 应用内更新推送策略（silent / notice，同 Starlore 约定）

客户端启动 2 秒后会在后台静默调用一次 `check_app_update`（失败静默忽略，不打扰启动；新手引导打开时等引导关闭后再计时），并读取所选 Release 正文里的 HTML 注释标记决定是否主动弹窗：

- `<!-- noteforge:policy=silent -->`：**静默更新**，启动不弹窗，只在「设置 → 诊断 → 检查更新」手动检查时可见；
- `<!-- noteforge:policy=notice -->`：**提醒更新**，后台检查发现新版本时自动弹一次「发现新版本」提醒；用户点「稍后再说 / 忽略此版本 / 前往下载」或关闭后记住该版本（`localStorage: noteforge:seen-update-version`），同一版本不再自动弹，出现更高版本时重新提醒；已被「忽略此版本」的新版本同样跳过；
- 正文没有标记、标记值无法识别时按 `notice` 处理（与 Starlore 的 `normalizePolicy` 兜底一致）；标记不会出现在更新说明里（Rust 与前端 `formatReleaseNotes` 都会剔除）；
- 三条发布 workflow 的 `workflow_dispatch` 都新增 `policy` 选项（`silent` / `notice`，默认 `silent`；tag 推送按 `silent` 写入，`body` 会被 GitHub 拼在自动生成的更新说明前面）；
- 用 `gh release edit <tag> --notes-file <md>` 覆盖最终中文说明时，记得把对应标记放在正文第一行（GitHub 页面不显示 HTML 注释）；Windows 客户端读 `v*` / `win-*` 页面标记，Android 客户端读 `android-v*`（或过渡期统一 `v*`）页面标记，两端可各自选择 silent / notice。

### 仅发 Windows 新版

```bash
# 1. 仅更新 Windows 版本号（package.json / Cargo.toml / tauri.conf.json / package-lock.json）
npm run version:windows -- x.y.z

# 2. 刷新 Cargo.lock 并在 CHANGELOG.md 补充条目
cargo check --manifest-path src-tauri/Cargo.toml
git commit -am "release(windows): vx.y.z"

# 3. 推送 Windows tag（触发 release-windows.yml）
git tag vx.y.z
git push && git push --tags
```

### 仅发 Android 新版

```bash
# 1. 仅更新 Android 版本号（src-tauri/tauri.android.conf.json 及本地 tauri.properties）
npm run version:android -- x.y.z

# 2. 在 CHANGELOG.md 补充条目并提交
git commit -am "release(android): android-vx.y.z"

# 3. 推送 Android tag（触发 release-android.yml）
git tag android-vx.y.z
git push && git push --tags
```

> 若两边同期升到同一版本号，也可运行 `npm run version:set -- x.y.z` 一次性同步两端的版本文件，再按需推送 `vx.y.z` 与 `android-vx.y.z`。
> Android 发版需在仓库 Settings → Secrets and variables → Actions 配置签名 secrets（`ANDROID_KEY_BASE64` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`），或配置仓库变量 `ALLOW_ANDROID_DEBUG=true` / 手动触发时勾选 `allow_android_debug` 构建 debug APK。

## 1. 版本号与记录
- [ ] Windows 发版用 `npm run version:windows -- x.y.z`；Android 发版用 `npm run version:android -- x.y.z`（双端同步用 `npm run version:set -- x.y.z`）
- [ ] 运行 `cargo check` 更新 `src-tauri/Cargo.lock` 中的包版本
- [ ] 在 `CHANGELOG.md` 顶部补充本版本条目
- [ ] Release 正文按 `docs/release-template.md` 填写：先「30 秒看懂」结果，再亮点与修复，MCP / Harness 等进阶原理后置；演示口径见 `docs/demo-script-v2.5.md`
- [ ] 更新 `docs/roadmap.md` 中对应版本的状态与勾选
- [ ] 更新 `docs/known-issues.md` 中已复测通过的问题状态（未实测不得标「已复测通过」）

## 2. 自动化校验（全部必须通过）
- [ ] GitHub Actions CI（`.github/workflows/ci.yml`）全绿：`frontend-qa`（Windows + headless Edge 跑 `npm run qa` 与许可证检查）与 `rust-tests`（`cargo test --locked`）
- [ ] `npx tsc -p tsconfig.json --noEmit`
- [ ] `npm run build`（含 `tsc -p tsconfig.node.json` 与 `vite build`，不应出现 chunk 体积警告）
- [ ] `cd src-tauri && cargo test`（单测 + 集成测试全绿；`lan_hub_harness` 为手动 `#[ignore]`）
- [ ] `npm run qa`（先 `npm run build`，再 `qa/pure.mjs` 纯函数断言 10 条，再 `qa/smoke.mjs` 全部断言通过，当前 32 条）
- [ ] 本版本新增的纯函数（文本清洗 / 标题提炼等）已补进 `qa/pure.mjs` 并用 `node --experimental-strip-types` 跑通
- [ ] `npm run check:licenses`

## 3. 打包与真机冒烟
- [ ] Android 真机包：`cargo build --lib --target aarch64-linux-android --features tauri/custom-protocol`（NDK r29 + API 24 clang）后 `gradlew assembleArm64Debug -x rustBuildArm64Debug`；不带 `custom-protocol` 装到真机会停在「Failed to request http://127.0.0.1:1420/」
- [ ] `npm run tauri build` 生成安装包，冷启动正常、无启动失败弹窗
- [ ] 安装后安装目录含 `noteforge-mcp.exe`（与 `noteforge.exe` 同目录），「接入 Harness」显示「已就绪」且复制片段中的 `command` / `NOTEFORGE_DATA_DIR` 为本机实际路径（MSI 与 NSIS 各验一次）
- [ ] 重复启动第二个实例：提示已在运行并退出，不产生第二个窗口
- [ ] 桌面端导入文件（PDF / 图片 / Markdown）：走 raw 字节导入正常落库、可打开阅读
- [ ] 升级安装（旧版本数据）：首次启动自动生成 `backups/noteforge-backup-premigrate-*` 快照且数据完整
- [ ] 保存 AI Provider / WebDAV 密码后重启：凭据可正常读取（Windows 凭据管理器可见 `com.noteforge.zhishu`）
- [ ] Windows 桌面 + Android 平板各过一遍：笔记、阅读/手写、闪卡、AI 助教、备份与迁移弹窗、Toast 与弹窗层级
- [ ] 粗指针设备抽查：无小于 12px 的文字，可点控件宽高 ≥ 44px
- [ ] 无数据丢失：备份 → 改库 → 恢复后课程 / 笔记 / 附件 / 文档关系完整
- [ ] 真机复测后：测试用临时条目已清除，数据库与 localStorage 回到基线（或明确说明保留的改动），`integrity_check = ok`

## 4. 问题台账
- [ ] 无未处理的 P0
- [ ] P1 要么已修复并复测，要么在 `docs/known-issues.md` 中写明原因、Owner、目标版本与降级依据
- [ ] 台账每条都有 `Owner / 目标版本 / 关闭时间`；关闭时间只写实际复测通过日期，开放项写 `—`
- [ ] 本版评审新发现的问题已登记进 `docs/known-issues.md`；上一版遗留 backlog 只有「当版新增问题」可继续开放，其余已复测关单或降级排期