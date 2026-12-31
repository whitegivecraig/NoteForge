# Release 说明模板（v2.5.0 起统一口径）

> 复制以下结构填写每个 Release 正文；**先讲 30 秒能做成什么，再讲变化，最后才放技术原理（进阶区）**。
> 普通学生看完前两段就能决定要不要下载；底层术语只出现在「进阶原理（可选）」区。

---

## ⚡ 30 秒看懂

**手机一拍，0 API 费变成带原题跳链的本地错题本 + FSRS 复习闪卡**：
- 手机拍一道题 → 点「发给电脑整理」→ 电脑自动整理成带原题跳链的本地错题本 + FSRS 复习闪卡（0 API 费）。
- 不想连电脑？填一枚通用 API Key 1 分钟开箱，或纯本地 / 免费网页 AI 零配置使用。
- 数据全部保存在本机，不订阅、不上传。

## 📦 下载

| 设备 | 文件 | 说明 |
| :--- | :--- | :--- |
| Windows 10/11 | `NoteForge_<版本>_x64-setup.exe` | 首次运行如遇 SmartScreen →「更多信息」→「仍要运行」 |
| Android 平板 / 手机 | `NoteForge_<版本>_android_app-universal-release.apk` | 原生手写 + 离线文字识别 |
| Linux | `NoteForge_<版本>_amd64.deb` / `*.AppImage` | 优先 `.deb`；免装环境用 AppImage |
| Linux 无头服务 | `noteforge-mcp-<版本>-linux-x86_64.tar.gz` | 进阶 · 云端 24/7 整理与同步 Hub |

校验文件：同页 `SHA256SUMS.txt`。

## ✨ 本版本亮点

- （用学生能懂的话写 3–5 条，例如：拍题界面更干净了，默认不再出现技术配置）
- （每一条先说用户得到什么，再说改了什么）

## 🔧 修复与打磨

- （修 bug、稳定性、性能）

## 🧠 进阶原理（可选）

> 普通使用不需要看。给想接入自己的 AI 工具或云端常驻的人。

- 开发者视图（设置 → 偏好 → 开发者视图）：恢复 MCP / HTTP 端点、任务状态机原始状态、提示词模板与审计日志。
- 电脑整理队列支持自动触发器、失败分类与重试上限；Streamable HTTP 支持只读 Token、审计日志与限流。
- 完整变更见下方自动生成的 Full Changelog。

## ⚠️ 已知限制

- 桌面端离线 OCR 仅 Windows WinRT；Android 内置 ML Kit；Linux 扫描版 PDF 建议配合视觉模型。
- Windows / Android 安装包暂未购买商业签名证书，构建记录与 SHA-256 均公开可查。

**Full Changelog**: https://github.com/whitegivecraig/NoteForge/compare/<上一版本>...<当前版本>
