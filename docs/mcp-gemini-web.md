# NoteForge MCP 接入 Gemini 网页版实战指南与经验总结

本文总结如何将本地 `noteforge-mcp.exe`（Streamable HTTP 模式）安全接入 **Gemini 网页版（自定义关联应用 / Remote MCP）**，并记录联调过程中的关键避坑点。

---

## 一、核心架构与原理

Gemini 网页版的自定义 MCP 由 Google 云端后端发起请求，因此：
- **不支持**本地 `stdio` 可执行文件路径；
- **不支持** `http://127.0.0.1:...` 或自签名证书，必须提供**公网可访问的正式 `https://` 地址**；
- **传输协议**：`Streamable HTTP`（`POST /mcp` JSON-RPC 2.0，支持 `202 Accepted` 通知与 `Mcp-Session-Id` 会话头）。

推荐拓扑（本机数据不出境、不搬库上云，仅通过加密隧道按需响应 MCP 调用）：

```text
Gemini 云端后端 (HTTPS POST)
        │
        ▼
公网服务器 Nginx (正式 CA 证书，如 Let's Encrypt)
  - 对外暴露高熵随机路径：https://<your-domain>/nf-mcp-<random>/mcp
  - 反向代理时自动注入 Authorization: Bearer <internal-token>
        │  (SSH 反向隧道 127.0.0.1:18766 -> 本机 127.0.0.1:8766)
        ▼
本机 Windows: noteforge-mcp.exe --http --bind 127.0.0.1 --port 8766 --token <internal-token>
        │
        ▼
本地知枢数据库 (%APPDATA%\com.noteforge.zhishu\noteforge.db)
```

---

## 二、部署步骤

### 1. 本机启动 `noteforge-mcp.exe`（Streamable HTTP）

保持绑定 `127.0.0.1`（仅允许本机隧道访问）并设置强随机 `--token`：

```powershell
noteforge-mcp.exe --http --bind 127.0.0.1 --port 8766 --token "<YOUR_STRONG_TOKEN>"
```

### 2. 建立 SSH 反向隧道到公网服务器

```powershell
ssh -i "<PATH_TO_SSH_KEY>" -N `
  -R 127.0.0.1:18766:127.0.0.1:8766 `
  -o ExitOnForwardFailure=yes `
  -o ServerAliveInterval=30 `
  -o ServerAliveCountMax=3 `
  root@<YOUR_SERVER_IP>
```

> 如果没有自建服务器，也可以临时使用 `cloudflared tunnel --url http://127.0.0.1:8766` 生成临时公网 HTTPS 地址（注意未加路径鉴权时用完需立即关闭）。

### 3. 公网服务器 Nginx 反向代理配置

在已有正式 HTTPS（如 Let's Encrypt）的 `server { listen 443 ssl; ... }` 块中增加独立随机路径（建议 12 字节以上十六进制随机串）：

```nginx
location = /nf-mcp-<YOUR_RANDOM_HEX>/mcp {
    proxy_pass http://127.0.0.1:18766/mcp;
    proxy_http_version 1.1;
    proxy_set_header Connection "close";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Authorization "Bearer <YOUR_STRONG_TOKEN>";
    proxy_buffering off;
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
    client_max_body_size 32m;
}
```

重载 Nginx：

```bash
nginx -t && nginx -s reload
```

### 4. 在 Gemini 网页版添加自定义 MCP 服务器

- **MCP 服务器网址**：`https://<your-domain>/nf-mcp-<YOUR_RANDOM_HEX>/mcp`
- **其他设置（OAuth 客户端 ID / 客户端密钥）**：留空即可。

### 5. 在对话中激活调用

连接成功后，**新开一个对话**，在输入框中用 **`@`** 选中刚添加的自定义应用，再发指令，例如：

```text
@<你的自定义应用名> 调用 get_pending_study_tasks 查看待处理学习任务，按流程领取、看图解题并写回笔记和闪卡。
```

---

## 三、联调经验与关键避坑总结

1. **鉴权适配：Gemini 网页版「其他设置」仅提供 OAuth Client ID/Secret，没有自定义 `Authorization` 请求头输入框**
   - 如果 `noteforge-mcp.exe` 直接校验客户端发来的 Bearer Token，Gemini 网页版会因无法填写静态 Header 而报 `401` 并尝试 OAuth 发现（`GET /.well-known/oauth-protected-resource`）。
   - **解法**：利用 Nginx 暴露高熵随机路径作为公网访问凭证，同时由 Nginx 在内网转发时自动注入 `Authorization: Bearer <internal-token>`；这样既不需要实现整套 OAuth 2.1，也避免了公网裸奔 `/mcp` 或本机端口无鉴权。

2. **Windows Winsock 非阻塞套接字继承陷阱（导致 Nginx `502 Bad Gateway`）**
   - `serve_http` 对 `TcpListener` 调用了 `set_nonblocking(true)` 以支持优雅退出。在 Windows 上，`accept()` 返回的客户端 `TcpStream` 会**继承监听 socket 的非阻塞属性**。
   - 跨公网/隧道请求时，连接建立瞬间首字节尚未到达，`BufReader::read_line` / `read_exact` 会立即返回 `WSAEWOULDBLOCK` 并关闭连接，导致 Nginx 报 `upstream prematurely closed connection (502)`；本地客户端发送 `Expect: 100-continue` 时也会触发 `invalid body`。
   - **修复**（已合入 `src-tauri/src/mcp_server.rs`）：在 `handle_http_client` 入口显式调用 `stream.set_nonblocking(false)`，并补齐 `Expect: 100-continue` 响应。

3. **Nginx 转发短连接头**
   - `noteforge-mcp` 的 `handle_http_client` 为单请求短连接处理，Nginx 反向代理需显式配置 `proxy_set_header Connection "close";` 与 `proxy_buffering off;`，防止上游复用已关闭连接。

4. **Gemini 网页版的真实握手序列**
   - 正常连接并刷新工具列表时，Google 后端会依次发出：`POST`（`initialize` → `200`）→ `POST`（`notifications/initialized` → `202`）→ `GET`（独立 SSE 探测 → `405`，Streamable HTTP 规范允许）→ `POST`（`tools/list` → `200`）。
   - 连接界面偶尔会出现 `HEAD /mcp -> 405` 与 `GET /.well-known/oauth-protected-resource -> 404`，属于探测行为，不影响无 OAuth 的 Streamable HTTP 连通。

5. **激活机制差异：MCP 是被动协议**
   - `noteforge-mcp` 无法主动向 Gemini 网页版推送新任务来唤醒对话。
   - 在 Gemini 网页版中必须**新开对话并通过 `@应用名` 显式路由**（普通对话直接提“知枢”可能不会触发自定义应用）；推荐建立专属 **Gem** 固化工作流提示词，或配合 Gemini **定时操作（Scheduled Actions）** 做每日批量整理。
   - 若需要“平板发题 → 秒级全自动解题写回”，更适合在本地用队列监听脚本触发 **Gemini CLI** 或直接调用 **Gemini API**。

6. **安全建议**
   - 随机路径等同于访问密钥，切勿提交到公开仓库或截图泄露；
   - 不使用时及时关闭本机 SSH 隧道，或按需轮换路径随机串与内部 Token。
