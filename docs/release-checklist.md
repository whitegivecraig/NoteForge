# NoteForge / 知枢 发版检查清单

适用：每个版本（补丁 / 次版本）发布前逐项确认。

## 1. 版本号与记录
- [ ] 用 `npm run version:set -- x.y.z` 同步 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`（存在 Android 工程时同时同步 `src-tauri/gen/android/app/tauri.properties` 的 versionName / versionCode）
- [ ] 运行 `cargo check` 更新 `src-tauri/Cargo.lock` 中的包版本
- [ ] 在 `CHANGELOG.md` 顶部补充本版本条目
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