# NoteForge（知枢）Linux 版部署指南：云端 24/7 无头 MCP 服务 & 桌面客户端

从 **v2.1.0** 起，NoteForge 正式提供两种 Linux 形态：

1. **无头 MCP 服务（`noteforge-mcp`）**：纯 Rust 编译，**零 GTK / WebKit 图形依赖**，体积极小、内存占用极低，适合长期运行在 Linux 云服务器（Ubuntu / Debian / CentOS 等）上。可选同时开启内置同步 Hub（`--sync-port`），**不需要家里电脑一直开着**，平板/PC 随时同步题目与笔记，Gemini 网页版 / Claude / Cursor 等随时通过 MCP 读写与解题。
2. **Linux 桌面客户端（`.deb` / `.AppImage`）**：完整 Tauri GUI 学习工作台。

---

## 一、云端无头部署拓扑

```text
Gemini 网页版 / Claude / Cursor / 远程 AI Harness
                  │  HTTPS POST /mcp (Streamable HTTP)
                  ▼
       云服务器 Nginx (Let's Encrypt HTTPS)
         - /nf-mcp-<random>/mcp  ──▶  127.0.0.1:8766/mcp (自动注入 Bearer Token)
         - / (同步站点，可选)     ──▶  127.0.0.1:8765 (6 位配对码鉴权)
                  │
                  ▼
       noteforge-mcp --http [--sync-port 8765]
                  │
                  ▼
       /var/lib/noteforge (noteforge.db + clips/ + library/ + noteforge_ink/)
                  ▲
                  │  平板 / PC 随时同步（电脑可关机）
```

---

## 二、方式 A：使用预编译二进制 + systemd（推荐 VPS）

### 1. 下载并安装二进制

从 GitHub Releases 下载 `noteforge-mcp-<version>-linux-x86_64.tar.gz` 并解压：

```bash
tar -xzf noteforge-mcp-*-linux-x86_64.tar.gz
sudo install -m 0755 noteforge-mcp /usr/local/bin/noteforge-mcp
noteforge-mcp --version
```

### 2. 创建系统用户与数据目录

```bash
sudo useradd --system --create-home --home-dir /var/lib/noteforge --shell /usr/sbin/nologin noteforge
sudo mkdir -p /var/lib/noteforge
sudo chown -R noteforge:noteforge /var/lib/noteforge
```

### 3. 配置环境变量

```bash
sudo cp noteforge-mcp.env.example /etc/noteforge-mcp.env
sudo chmod 600 /etc/noteforge-mcp.env
sudo nano /etc/noteforge-mcp.env
```

必填项：
- `NOTEFORGE_MCP_TOKEN`：用 `openssl rand -hex 32` 生成强随机密钥。
- 如果希望平板/PC 直接同步到这台云服务器（无需开电脑），取消注释 `NOTEFORGE_SYNC_PORT=8765`（推荐配合 `NOTEFORGE_SYNC_BIND=127.0.0.1` + Nginx HTTPS 反代）。

### 4. 启动 systemd 服务

```bash
sudo cp noteforge-mcp.service /etc/systemd/system/noteforge-mcp.service
sudo systemctl daemon-reload
sudo systemctl enable --now noteforge-mcp
sudo journalctl -u noteforge-mcp -f
```

如果启用了同步 Hub 且未手动指定 `NOTEFORGE_SYNC_CODE`，首次启动日志会打印自动生成的 6 位配对码：

```text
[noteforge-sync] Sync Hub ready at http://127.0.0.1:8765 (pairing code = 482910, data = /var/lib/noteforge)
[noteforge-mcp] HTTP MCP ready at http://127.0.0.1:8766/mcp (db = /var/lib/noteforge/noteforge.db)
```

---

## 三、方式 B：使用 Docker Compose

```bash
cd deploy/linux
export NOTEFORGE_MCP_TOKEN="$(openssl rand -hex 32)"
docker compose up -d --build
docker compose logs -f
```

如需同时启用内置同步 Hub，在 `docker-compose.yml` 中取消 `NOTEFORGE_SYNC_PORT`、`NOTEFORGE_SYNC_BIND` 和 `8765` 端口映射的注释后执行 `docker compose up -d`。

---

## 四、Nginx HTTPS 反向代理（接入 Gemini 网页版等远程 MCP）

在已有正式 CA 证书（如 Let's Encrypt）的 `server { listen 443 ssl; ... }` 块中添加：

```nginx
# MCP Streamable HTTP 端点（高熵随机路径 + 自动注入 Bearer Token）
location = /nf-mcp-<YOUR_RANDOM_HEX>/mcp {
    proxy_pass http://127.0.0.1:8766/mcp;
    proxy_http_version 1.1;
    proxy_set_header Connection "close";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Authorization "Bearer <YOUR_NOTEFORGE_MCP_TOKEN>";
    proxy_buffering off;
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
    client_max_body_size 32m;
}

# （可选）内置云端同步 Hub 反代：在平板/PC「设置 → 同步 → 局域网直连/云端 Hub」填入对应地址与 6 位配对码
location /noteforge/ {
    proxy_pass http://127.0.0.1:8765/noteforge/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
    client_max_body_size 512m;
}
```

更多关于 Gemini 网页版「自定义关联应用」的配置细节与避坑点，见 [mcp-gemini-web.md](./mcp-gemini-web.md)。

---

## 五、命令行参数速查

| 参数 | 环境变量 | 默认值 | 说明 |
|---|---|---|---|
| `--http` | — | stdio | 启动 Streamable HTTP MCP 服务 |
| `--bind <ip>` | `NOTEFORGE_MCP_BIND` | `127.0.0.1` | MCP 监听地址（非回环地址强制要求 token） |
| `--port <port>` | `NOTEFORGE_MCP_PORT` | `8766` | MCP 监听端口 |
| `--token <secret>` | `NOTEFORGE_MCP_TOKEN` | 空 | Bearer 鉴权密钥 |
| `--sync` | — | 关闭 | 启用内置同步 Hub（默认端口 8765） |
| `--sync-port <port>` | `NOTEFORGE_SYNC_PORT` | — | 指定同步 Hub 端口（设置即启用） |
| `--sync-bind <ip>` | `NOTEFORGE_SYNC_BIND` | `127.0.0.1` | 同步 Hub 监听地址 |
| `--sync-code <6位>` | `NOTEFORGE_SYNC_CODE` | 自动生成 | 6 位数字配对码 |
| — | `NOTEFORGE_DATA_DIR` | `~/.local/share/com.noteforge.zhishu` | 数据目录 |

---

## 六、Linux 桌面客户端（GUI）

从 GitHub Releases 下载：
- **Debian / Ubuntu**：`NoteForge_<version>_amd64.deb`
  ```bash
  sudo apt install ./NoteForge_*_amd64.deb
  ```
- **通用发行版**：`NoteForge_<version>_amd64.AppImage`
  ```bash
  chmod +x NoteForge_*_amd64.AppImage
  ./NoteForge_*_amd64.AppImage
  ```

桌面版默认数据目录同样位于 `~/.local/share/com.noteforge.zhishu`。

> 提示：若在精简 Linux 或 WSL 环境中中文显示为方块，请先安装中文字体：
> ```bash
> sudo apt install fonts-noto-cjk
> ```
