# Web Billiards 部署指南

本文提供 GitHub Pages、Cloudflare Pages、宝塔/aaPanel、通用 Nginx/Apache 以及可选 Node.js 联机服务的配置方法。所有命令都是部署模板，需按实际域名、仓库名和目录调整；本文不表示任何实例已经上线或经过真机验证。

## 1. 构建前检查

使用 Node.js 22+，在仓库根目录执行：

```bash
npm ci
npm run typecheck
npm test
npm run build
```

只部署静态页面时最后一步也可以是 `npm run build:web`。产物位于 `apps/web/dist`，上传时应把 **dist 内的内容**放进文档根目录，使 `index.html` 位于根目录第一层。

`npm ci` 需要与 `package.json` 同步的 `package-lock.json`。如果源码快照尚无锁文件，应先在开发环境用 `npm install` 生成并提交它，而不是在服务器上随意安装一套未锁定版本。

前端变量必须在构建时确定：

- `VITE_BASE_PATH`：根域部署用 `/`；GitHub 项目页用 `/仓库名/`。

WebSocket 地址由用户在开始页的“LAN 服务地址”中填写，不是构建变量。联机时输入完整的 `ws://` 或 `wss://` 地址，或输入主机和端口让客户端自动补 `/ws`；HTTPS 页面必须使用 `wss://`。

修改 base 后必须重新构建，仅重启 Nginx 或 Node.js 不会改写已经生成的 JS。运行时修改开始页的服务地址则不需要重新构建。

## 2. GitHub Pages

仓库提供 `.github/workflows/pages.yml`，触发条件是推送到 `main` 和手动 `workflow_dispatch`。

1. 在仓库 **Settings → Pages → Build and deployment** 中选择 **GitHub Actions**。
2. 确保工作流具有 `contents: read`、`pages: write`、`id-token: write`，并保留 `pages` concurrency，避免两个发布互相覆盖。
3. 推送到 `main`，或在 Actions 页面手动运行 **Deploy GitHub Pages**。
4. 工作流使用 Node 22、`npm ci` 和 `npm run build:web`，再执行 configure、upload、deploy Pages。
5. 最后的 smoke check 会请求部署 URL、检查 HTML，并请求一个构建后的 JS/CSS 资源。它只验证 HTTP 部署，不验证游戏规则、WebRTC 或手机兼容性。

Base path 自动规则：

- 仓库 `owner/repository`：使用 `/repository/`。
- 用户/组织根站点仓库 `owner/owner.github.io`：使用 `/`，避免错误生成 `/owner.github.io/`。

Pages 只托管静态文件，不提供这里的 Node.js、房间服务、WS 信令、WS 中继或共享排行榜。若开始页使用外部 WSS 地址，该服务需单独部署，并在 `ALLOWED_ORIGINS` 中允许 Pages 的实际页面源。

## 3. Cloudflare Pages

根目录 `wrangler.toml` 已声明：

```toml
pages_build_output_dir = "apps/web/dist"
```

在 Cloudflare Dashboard 创建 Pages 项目并连接仓库，使用：

| 设置                   | 值                            |
| ---------------------- | ----------------------------- |
| Build command          | `npm ci && npm run build:web` |
| Build output directory | `apps/web/dist`               |
| `NODE_VERSION`         | `22`                          |
| `VITE_BASE_PATH`       | `/`                           |

如果使用自定义域名子路径而非 Pages 根路径，应相应调整 base，但推荐根路径。部署前检查构建日志中的实际输出目录，不要同时把根目录误设为 `apps/web/dist` 又在命令中进入该目录。

Cloudflare Pages 在没有顶层 `404.html` 时可按单页应用方式回退到 `/index.html`；部署后仍需检查深层前端路由刷新。如果项目以后增加独立的 `404.html` 或 Functions，应重新确认路由行为。

**Cloudflare Pages 静态部署不会运行 `apps/lan-server`，也不会提供 `/ws`。** 不要把 Node 服务端口当作 Pages 构建步骤启动后就可持续使用。联机服务必须放在独立 Node 主机上，通过 HTTPS/WSS 暴露；用户在开始页输入 `wss://.../ws`，服务端 `ALLOWED_ORIGINS` 必须包含 Pages 域名。

## 4. 通用 Nginx

### 4.1 纯静态

示例文件：`deploy/nginx/billiards-static.conf`。

```bash
sudo install -d /var/www/billiards
# 将 apps/web/dist 内的内容上传到 /var/www/billiards
sudo cp deploy/nginx/billiards-static.conf /etc/nginx/conf.d/billiards.conf
sudo nginx -t
sudo systemctl reload nginx
```

配置包含：

- `root /var/www/billiards` 与 `index index.html`。
- 真实文件优先、其他路径回退 `/index.html`。
- `application/wasm` MIME。
- `/assets/` 内容 hash 文件一年 immutable 缓存，`index.html` 使用 `no-cache`。

如果站点根目录不是 `/var/www/billiards`，必须同步修改 `root`。如果已经存在 `default_server` 或其他使用同一域名的 server，不要直接叠加第二个冲突配置。

### 4.2 静态 + `/ws` 反代

使用 `deploy/nginx/billiards-lan.conf`。它额外提供：

```nginx
location /ws {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
}
```

Node 服务应设置 `HOST=127.0.0.1 PORT=8080`，WebSocket 路径固定为 `/ws`。LAN 配置还把 `/api/` 同源转发到 Node，可使用 `/api/health` 检查服务。公网只开放 Nginx 的 80/443，不要额外暴露 8080。

## 5. 宝塔 / aaPanel

面板界面版本不同，名称可能略有差异，但核心设置相同。

### 5.1 Nginx 站点

1. 新建纯静态/PHP 站点均可，但不需要 PHP；设置域名和文档根目录，例如 `/www/wwwroot/billiards`。
2. 将 `apps/web/dist` 内的 `index.html`、`assets/` 等上传到该目录，确保运行 Nginx 的用户有读取权限。
3. 在 **网站设置 → 配置文件** 中确认 `root` 和 `index index.html`。
4. 在 **伪静态** 中加入以下 location，而不是粘贴完整 `server {}`：

   ```nginx
   location / {
       try_files $uri $uri/ /index.html;
   }
   ```

5. 参考 `billiards-static.conf` 增加 `/assets/` 缓存与 `index.html` no-cache；避免生成两个互相冲突的 `location /` 或 `/assets/`。
6. 检查 MIME 配置中存在 `application/wasm wasm;`。示例 server 配置已有完整 types；若只改面板现有站点，应在 Nginx `http` 的 MIME/types 配置中补充，而不是随意放多个冲突 types 块。
7. 保存前运行 `nginx -t`，面板重载后检查首页、hash 资源、WASM 和前端路由刷新。

若使用 `/ws` 反代，再把 `billiards-lan.conf` 中完整的 `location /ws {}` 和 `location /api/ {}` 放入同一 server。`proxy_pass` 不带末尾 `/`，以保留原始请求路径。

### 5.2 Apache 站点

1. 文档根目录同样上传 dist 内的内容。
2. 将 `deploy/apache/.htaccess` 一并上传到根目录；FTP/面板需显示隐藏文件。
3. 启用 `mod_rewrite`、`mod_mime`、`mod_headers`、`mod_dir`，并允许该目录使用 `.htaccess`。至少需要 `AllowOverride FileInfo`；文件中的 `Options -Indexes` 还要求允许 `Options`，无此权限时应在主配置关闭目录索引并移除该行，避免 HTTP 500。
4. 伪静态的核心为：

   ```apache
   RewriteEngine On
   RewriteCond %{REQUEST_FILENAME} !-f
   RewriteCond %{REQUEST_FILENAME} !-d
   RewriteRule ^ index.html [L]
   ```

5. 检查 `.wasm` 响应为 `application/wasm`，hash 文件长期缓存，而 `index.html` 为 `no-cache`。

Apache 的 WS 反代不能只靠此 `.htaccess` 完成，需在虚拟主机主配置中启用 `mod_proxy`、`mod_proxy_wstunnel`，见下文。

## 6. 可选 Node.js 联机服务

### 6.1 文件与账户

构建 `npm run build:server` 后，把 `apps/lan-server/dist` 及实际运行所需的生产依赖部署到 `/opt/billiards`。不要默认打包结果一定包含所有动态依赖；应以构建产物和启动日志核对。Web 静态文件单独放在 `/var/www/billiards`。

准备专用低权限账户和目录：

```bash
sudo useradd --system --home /opt/billiards --shell /usr/sbin/nologin billiards
sudo install -d /opt/billiards /etc/billiards /var/www/billiards
sudo install -d -o billiards -g billiards -m 0750 /var/lib/billiards
sudo cp deploy/systemd/env.example /etc/billiards/billiards.env
sudo cp deploy/systemd/billiards-lan.service /etc/systemd/system/
```

编辑 `/etc/billiards/billiards.env`：

```text
NODE_ENV=production
HOST=127.0.0.1
PORT=8080
WEB_ROOT=/var/www/billiards
DATA_DIR=/var/lib/billiards
ALLOWED_ORIGINS=https://billiards.example.com
ICE_SERVERS=[]
```

`ALLOWED_ORIGINS` 使用逗号分隔的完整 Origin（协议、主机和端口，不带路径）；留空时允许无 Origin 客户端及与请求 Host 同源的浏览器源，跨源静态站点联机时必须显式包含实际页面源。`ICE_SERVERS` 是服务通过 `/api/config` 发布的 RTCIceServer JSON 数组；部署跨 NAT 的 STUN/TURN 前还需确认客户端确实读取该接口，当前仅有服务端变量不等于 WebRTC 一定会使用它。TURN 凭据应按密钥管理，不要提交到仓库。`MAX_ROOMS`、`MAX_CONNECTIONS`、`MAX_LEADERBOARD_RESULTS` 和消息限流/心跳变量可在 `deploy/systemd/env.example` 中调整。

`WEB_ROOT` 只需读取，`DATA_DIR` 必须由 `billiards` 用户写入。排行榜位于 `DATA_DIR/leaderboard.json`，不要放在 Web 根目录。备份时暂停服务并复制整个 `DATA_DIR`。

### 6.2 systemd 单实例

服务示例中的 `/usr/bin/node` 只是路径示例，必须指向 Node.js 22+。用 `command -v node` 和 `/usr/bin/node --version` 检查；若实际安装在 `/opt/node22/bin/node`，同步修改 `ExecStart`。

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now billiards-lan
sudo systemctl status billiards-lan
journalctl -u billiards-lan -n 100 --no-pager
```

该 unit 使用一个前台 Node 进程和 `Restart=on-failure`。不要再通过 tmux、npm 或第二个相同 unit 启动同一端口/数据目录；需要停止时只用 `sudo systemctl stop billiards-lan`。`ProtectSystem=strict` 配合 `ReadWritePaths=/var/lib/billiards` 限制可写位置，若更改 `DATA_DIR` 必须同步调整 unit。

直接 LAN 模式而不用反代时，可将 `HOST=0.0.0.0`，并只向可信私网放行 TCP 8080。此时用户在开始页填写 `192.168.1.10:8080` 或 `ws://192.168.1.10:8080/ws`；HTTPS 页面不能使用此明文地址。

## 7. HTTPS 与 WSS

公网推荐浏览器只访问 Nginx/Apache 的 443，由反代连接本机 Node 8080。Nginx TLS 框架如下，证书路径应使用面板或 ACME 工具实际签发的路径：

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name billiards.example.com;

    ssl_certificate     /etc/ssl/billiards/fullchain.pem;
    ssl_certificate_key /etc/ssl/billiards/private.key;

    root /var/www/billiards;
    index index.html;

    # 在此合并 billiards-lan.conf 的 types、缓存、/ws、/api 和 SPA location。
}
```

同时把 80 端口跳转 HTTPS，或仅用于 ACME 验证。证书必须覆盖访问域名且受客户端信任；IP、自签名证书和内网域名需要单独处理信任链，不能用 `wss://` 前缀掩盖证书错误。

Apache 虚拟主机示例（不是 `.htaccess` 指令）：

```apache
LoadModule proxy_module modules/mod_proxy.so
LoadModule proxy_wstunnel_module modules/mod_proxy_wstunnel.so

ProxyPass /ws ws://127.0.0.1:8080/ws retry=0
ProxyPassReverse /ws ws://127.0.0.1:8080/ws
ProxyPass /api/ http://127.0.0.1:8080/api/
ProxyPassReverse /api/ http://127.0.0.1:8080/api/
```

实际模块路径和 LoadModule 通常已由发行版配置，不要重复加载。前端根路径构建设置为：

```text
VITE_BASE_PATH=/
```

用户在开始页的 LAN 服务地址中填写 `wss://billiards.example.com/ws`。

GitHub Pages/Cloudflare Pages 上的静态站点也可连接这个独立 WSS 域名，但需由联机服务的来源校验和浏览器网络策略允许。混合内容错误必须通过 WSS 修复，不能建议用户关闭浏览器安全检查。

## 8. 私网访问、PNA 与 WebRTC

- 公网 HTTPS 页面直接访问 `192.168.*`、`10.*`、环回地址等私网目标，可能触发 Private Network Access（PNA）预检、权限或阻止。不同浏览器版本策略会变化。
- 最稳妥的拓扑是页面和 WS 同源：要么都在可信 LAN 中通过 HTTP 使用，要么都经公网 HTTPS/WSS 域名提供，再由反代访问私网服务。
- 不要假定单纯增加 CORS 或 `Access-Control-Allow-Private-Network` 就能解决证书、混合内容和未来强制权限；也不要要求用户全局关闭 PNA。
- WebRTC 需要 WS 信令。DataChannel 直连还受 NAT、UDP、防火墙、AP 客户端隔离及 STUN/TURN 可用性影响；失败时使用 WS 中继或 WS 房间。
- WS 中继不会把 P2P 房主权威升级为服务端权威；房主断线也不应假定会自动迁移。

## 9. 上线验收与备份

至少检查：

1. 首页和实际 JS/CSS/WASM 均返回成功，WASM Content-Type 正确。
2. 项目子路径资源无 404，非文件前端路由刷新能回到 `index.html`。
3. 单人和同机模式无需 Node 服务也能进入对局。
4. 联机时 WebSocket 握手为 101，Upgrade 未被反代移除，空闲时间超过心跳周期仍可操作。
5. HTTPS 页面没有 `ws://` 混合内容；PNA 场景在目标浏览器单独测试。
6. 移动端横竖屏、触控、音频解锁、振动降级和发热需真机验收。
7. `DATA_DIR` 可写且只有服务账户可写，备份文件不在 Web 可下载目录。

自动 smoke check 不等同于以上完整验收，尤其不能替代 WSS、PNA、WebRTC 与移动设备测试。
