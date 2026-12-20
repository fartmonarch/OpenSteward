# OpenSteward 云服务器部署文档（Ubuntu 24.04 + PM2 + Caddy）

## 1. 架构概览

```text
访客浏览器 --HTTPS/WSS (443)--> [ Caddy 反向代理 ] --HTTP/WS (3000)--> [ OpenSteward (PM2 托管) ]
```

- **服务器规格**：腾讯云轻量应用服务器（2H4G，Ubuntu Server 24.04 LTS 纯系统镜像）
- **公网域名**：`steward.fartmonarch.xyz`（二级域名，不与主站冲突）
- **安全边界**：防火墙仅放行 `TCP 80` / `TCP 443`，禁止公网直连 `3000`；**公网禁止开启 `MINICLAW_DEMO_OPEN=true`**

## 2. 域名与防火墙准备

1. **Cloudflare DNS**：添加 `A` 记录，`steward` → `<服务器公网 IP>`（国内服务器建议灰云「仅 DNS」直连，TTL 自动）。
2. **云防火墙**：放行 `TCP 80`（证书校验与 HTTP 跳转）、`TCP 443`（HTTPS 与 WSS）。
3. **备案提醒**：若域名在阿里云备案且服务器为中国大陆地域，需按要求在腾讯云完成「接入备案」。

## 3. 服务器基础环境安装

```bash
# 基础工具（遇到 keyboard-configuration 弹窗选 English (US)）
sudo apt update && sudo apt upgrade -y
sudo apt install -y git curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https build-essential

# Node.js 24 LTS（系统级官方源，适配 PM2 开机自启）
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs

# PM2 进程守护
sudo npm install -g pm2

# Caddy 自动 HTTPS 反向代理
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy

# 切换 npm 国内镜像
npm config set registry https://registry.npmmirror.com
```

## 4. 拉取源码、安装依赖与构建

```bash
mkdir -p ~/apps && cd ~/apps
git clone --depth 1 https://github.com/fartmonarch/OpenSteward.git
cd OpenSteward

# 跳过桌面端 Electron 二进制下载（云服务器仅运行 Web 服务）
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm install
npm --prefix web install
npm --prefix container/agent-runner install

npm run build:all
```

> 若国内直连 GitHub 断连，可在本机打包排除 `node_modules/`、`dist/`、`data/`、`.git/`、`.env` 后通过 `scp` 上传解压。

## 5. PM2 守护启动

```bash
cd ~/apps/OpenSteward
pm2 start dist/index.js --name opensteward
pm2 save
pm2 startup   # 按终端提示复制执行输出的 sudo env 命令
curl -s http://127.0.0.1:3000/api/health
```

## 6. Caddy 反向代理配置（`/etc/caddy/Caddyfile`）

```caddyfile
steward.fartmonarch.xyz {
    reverse_proxy 127.0.0.1:3000
}
```

应用并查看证书签发状态：

```bash
sudo systemctl reload caddy
sudo journalctl -u caddy -n 30 --no-pager
```

## 7. 日常运维与后续升级

```bash
pm2 status                # 查看运行状态
pm2 logs opensteward      # 查看实时日志
pm2 restart opensteward   # 重启服务
```

- **数据保护**：升级前备份 `~/apps/OpenSteward/data/`；切勿覆盖 `.env` 与 `data/`。
- **GitHub Actions 自动 CI/CD（已启用 `.github/workflows/ci-cd.yml`）**：
  在 GitHub 仓库 `Settings → Secrets and variables → Actions` 添加以下 Secrets，之后每次 `git push origin main` 都会在海外 Runner 自动构建并通过 SCP 推送产物到服务器重启（不覆盖 `.env` 与 `data/`）：
  | Secret 名称 | 必填 | 示例 / 说明 |
  | :--- | :---: | :--- |
  | `DEPLOY_HOST` | 是 | 腾讯云服务器公网 IP |
  | `DEPLOY_USER` | 是 | SSH 登录用户（如 `ubuntu`） |
  | `DEPLOY_SSH_KEY` | 是 | 对应用户的 SSH 私钥内容 |
  | `DEPLOY_PORT` | 否 | SSH 端口（默认 `22`） |
  | `DEPLOY_PATH` | 否 | 服务器项目路径（默认 `~/apps/OpenSteward`） |
- **后续演进方向**：按需补齐根目录 `Dockerfile` 与 `docker-compose.yml` 过渡至容器化部署。