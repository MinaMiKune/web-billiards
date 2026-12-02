# Web Billiards

一个面向桌面与移动浏览器的 3D 八球台球项目。渲染使用 Three.js，物理使用 Rapier 2D，界面使用 Preact；同一套领域状态、规则、物理与协议代码由单人、同机双人和局域网对局复用。

## 功能

- 单人对抗 AI、同机双人、局域网 WebSocket 对局，以及 WebRTC DataChannel 对局。
- 完整击球流程：瞄准、力度控制、自由球摆放、八球指袋、开球处理、犯规与胜负结算。
- 可暂停、继续、认输和再来一局；界面显示回合、组别、犯规和比赛统计。
- 简单、中等、困难三档 AI。
- 局域网排行榜、断线重连令牌、房间码和 WebSocket 保活。
- 程序化 3D 模型、贴图与音效，可选振动反馈，不依赖外部素材 CDN。
- 可构建为纯静态站点，也可与可选 Node.js 联机服务一起部署。

## 环境要求与安装

- Node.js **22 或更高版本**，npm 随 Node.js 提供；仓库根目录的 `.nvmrc` 固定为 22。
- 使用 npm workspaces，必须在仓库根目录执行安装和脚本。
- 局域网联机需要现代浏览器；WebRTC、音频和振动能力因浏览器及操作系统而异。

```bash
nvm install 22
nvm use
npm ci
```

`npm ci` 要求提交过且与 `package.json` 一致的 `package-lock.json`，也是 CI 和托管平台应使用的可复现安装方式。仅在尚无锁文件、或明确需要更新依赖时使用：

```bash
npm install
```

随后将生成或更新锁文件，应把锁文件一并提交。不要为了“修复”一次失败而混用不同包管理器。

## 本地开发

打开两个终端，均在项目根目录执行：

```bash
# 终端 1：可选联机服务，默认示例为 0.0.0.0:8080，WebSocket 路径 /ws
npm run dev:server

# 终端 2：Vite 开发服务器，默认监听 0.0.0.0:5173
npm run dev:web
```

本机打开 `http://localhost:5173`。仅运行 `dev:web` 即可开发单人和同机模式；房间、WebRTC 信令及服务端排行榜需要 `dev:server`。

`.env.example` 汇总了服务变量和前端构建变量。它不是密钥文件，也不保证被所有启动方式自动读取：systemd 示例通过 `EnvironmentFile=` 注入，shell 启动时应显式导出变量。`VITE_BASE_PATH` 是**构建时**值，修改后必须重启 Vite 或重新构建。

联机服务地址不从这个文件读取，而是在开始页的“LAN 服务地址”中输入。默认可用 `127.0.0.1:8080`；也接受 `ws://127.0.0.1:8080/ws`、`wss://域名/ws` 等完整地址。只给主机和端口时会自动补 `/ws`，无需重新构建前端。

Vite 的 5173 与服务的 8080 是不同 Origin，开发联机前需允许页面源。Bash 示例：

```bash
export ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
npm run dev:server
```

PowerShell 可先执行 `$env:ALLOWED_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"`，再运行 `npm run dev:server`。使用 `.env.example` 的其他值时也应由 shell 或进程管理器显式注入。

### 常用脚本

| 命令                   | 用途                                         |
| ---------------------- | -------------------------------------------- |
| `npm run dev:web`      | 启动 Web 开发服务器，并监听局域网接口        |
| `npm run dev:server`   | 以 watch 模式启动局域网服务                  |
| `npm run build`        | 依次构建 Web 与 LAN 服务                     |
| `npm run build:web`    | 生成静态站点 `apps/web/dist`                 |
| `npm run build:server` | 生成服务入口 `apps/lan-server/dist/index.js` |
| `npm run start:server` | 以 Node.js 运行已构建服务                    |
| `npm test`             | 运行 Vitest 单元/集成测试                    |
| `npm run typecheck`    | 执行 TypeScript 严格类型检查，不产出文件     |
| `npm run lint`         | 执行 ESLint                                  |
| `npm run test:e2e`     | 在存在 Playwright 配置与测试时执行 E2E       |

E2E 首次运行前需要安装浏览器，例如 `npx playwright install --with-deps chromium`。CI 只有在仓库存在 `playwright.config.ts` 时才运行 E2E；Playwright 的 `webServer` 应自行启动被测应用，不依赖外部神秘服务。

## 局域网访问与防火墙

1. 将手机和电脑连接到同一局域网，关闭访客网络或 AP 的“客户端隔离”。
2. 在电脑上用 `ipconfig`（Windows）或 `ip addr`（Linux/macOS）查到局域网地址，以下以 `192.168.1.10` 为例。
3. 启动服务时保持 `HOST=0.0.0.0`，并在 `ALLOWED_ORIGINS` 中加入 `http://192.168.1.10:5173`（多个 Origin 用逗号分隔）。
4. 其他设备访问 `http://192.168.1.10:5173`，不要用设备自身的 `localhost` 代替电脑地址。
5. 选择房间联机或 P2P，在“LAN 服务地址”填写 `192.168.1.10:8080`（自动补 `/ws`），再创建或加入房间。
6. 仅在可信的“专用网络”放行所需 TCP 端口。开发默认是 5173 和 8080；生产反向代理通常只需对外开放 80/443，8080 应绑定 `127.0.0.1`。

Windows 管理员终端示例（将网段改成自己的网段）：

```bat
netsh advfirewall firewall add rule name="Web Billiards Web 5173" dir=in action=allow protocol=TCP localport=5173 profile=private remoteip=192.168.1.0/24
netsh advfirewall firewall add rule name="Web Billiards WS 8080" dir=in action=allow protocol=TCP localport=8080 profile=private remoteip=192.168.1.0/24
```

Linux UFW 示例：

```bash
sudo ufw allow from 192.168.1.0/24 to any port 5173 proto tcp
sudo ufw allow from 192.168.1.0/24 to any port 8080 proto tcp
```

不再使用时删除对应规则。不要把开发端口直接映射到公网；公网部署应使用 HTTPS/WSS、反向代理和访问控制。

## 对局权威与连接回退

### WebSocket 房间（`lan-ws`）

Node.js 服务是权威方：验证消息 schema、房间成员、回合、命令序号和状态 revision，运行物理与规则，再广播快照。浏览器只发送击球、摆球等命令并渲染结果，不能通过篡改本地快照直接决定胜负。

### WebRTC 房间（`lan-p2p`）

WebSocket 服务负责建房、加入、信令及 SDP/ICE 交换。**房主浏览器**是物理和规则权威方，访客通过 DataChannel 发送命令，房主校验后分发快照。服务端的 P2P 成绩接收不等于服务端重新裁判整局比赛。

DataChannel 建连失败或中断时，可经 `/ws` 中继命令和状态；此时**仍由房主裁决**，不会把权威悄然转移给 Node.js。房主持久断线会终止该 P2P 对局，不应假定支持房主迁移。WebRTC 仍依赖 WebSocket 信令；没有可用的 STUN/TURN 或受 NAT、防火墙影响时，直接使用 WebSocket 房间通常更可靠。

## 静态托管能力边界

GitHub Pages、Cloudflare Pages、普通 Nginx/Apache 静态站点只提供 HTML、JS、CSS 和 WASM：

| 能力                       | 纯静态托管 | 静态站点 + Node.js 服务 |
| -------------------------- | ---------- | ----------------------- |
| 单人 AI、同机双人          | 支持       | 支持                    |
| WebSocket 房间与服务端裁决 | 不支持     | 支持                    |
| WebRTC 建房、信令、WS 中继 | 不支持     | 支持                    |
| 跨设备共享排行榜           | 不支持     | 支持                    |
| 服务端备份                 | 不适用     | 备份 `DATA_DIR`         |

纯静态页面不能自行运行 `apps/lan-server`，也不能把 `/ws` 伪装成静态文件。若需要联机，请在开始页把 LAN 服务地址设为单独部署的 `wss://.../ws`，并让服务的 `ALLOWED_ORIGINS` 包含页面源；Cloudflare Pages 和 GitHub Pages 本身都不是这里的 Node.js/WebSocket 宿主。

## 规则实现版本

- 规则标识：`wpa8-common-v1`。
- 网络协议版本：`1`；比赛结果 `schemaVersion` 为 `1`。
- 采用常见 WPA 八球规则子集：开球后开放球桌，合法击球后确定全色/花色；检查先碰球、碰球后库边或入球、母球落袋、球飞出球桌等犯规。
- 自由球按局面限制在开球线后或全台摆放；非法开球和八球开球入袋通过接受、重摆或八球重置等选项处理。
- 清空本组后进入八球阶段，需要指袋；过早打进八球、八球进错袋或带犯规打进八球判负，认输按结束原因结算。

该标识用于本项目内快照、回放和结果兼容，**不表示覆盖全部 WPA 裁判细则或获得官方认证**。跨版本升级时应保留规则标识，不能无提示地改变旧快照的解释。

## 操作说明

只有在可操作的瞄准或自由球阶段，击球/摆球输入才会生效；球仍在运动时不会重复出杆。页面上的按钮是快捷键不可用时的最终入口。

### 鼠标

| 操作                                         | 效果                                                       |
| -------------------------------------------- | ---------------------------------------------------------- |
| 在球桌上按住左键拖动                         | 以母球指向当前台面位置，调整球杆方向                       |
| 按住“蓄力”按钮，达到所需力度后松开           | 按按住时长蓄力并出杆，约 1.45 秒达到满力；不是拖动距离控制 |
| 蓄力时按 `Esc`                               | 取消本次蓄力，不出杆                                       |
| 自由球阶段按住左键拖动母球，再点击“确认摆球” | 确认合法摆球位置；重叠、入袋或越界位置不会被接受           |
| 八球阶段点击六个目标袋按钮之一               | 指定目标袋，击球前可重新选择                               |
| 右键或中键拖动球桌                           | 旋转观察视角，不会出杆                                     |
| 滚轮                                         | 缩放视角                                                   |
| 点击视角按钮                                 | 在瞄准、俯视、自由视角间切换                               |

### 键盘

| 按键                    | 效果                                                          |
| ----------------------- | ------------------------------------------------------------- |
| `←` / `→` / `↑` / `↓`   | 微调瞄准方向；左/上向一个方向，右/下向另一个方向              |
| 按住 `Shift` 再按方向键 | 以更细步长瞄准                                                |
| 按住并松开 `Space`      | 按按住时长蓄力并出杆；输入框、下拉框等编辑控件聚焦时不触发    |
| `C`                     | 在瞄准、俯视、自由视角间循环切换                              |
| `Esc`                   | 取消当前手势/蓄力，并请求暂停或继续；联机暂停遵循对手确认流程 |

选袋、确认摆球、开球处理、音乐/音效和振动设置均使用页面控件，不依赖额外数字键或字母键。

### 触屏

| 手势                                   | 效果                                                 |
| -------------------------------------- | ---------------------------------------------------- |
| 单指在球桌上拖动                       | 调整瞄准方向                                         |
| 按住“蓄力”按钮后抬指                   | 按按住时长蓄力并出杆                                 |
| 自由球阶段单指拖动母球，再点“确认摆球” | 确认合法自由球位置                                   |
| 点击目标袋按钮                         | 为八球指袋                                           |
| 双指拖动、双指捏合                     | 旋转观察视角、缩放；开始多点触控会取消蓄力，不会出杆 |
| 点击屏幕按钮                           | 暂停、继续、确认摆球、开球处理、画质、声音和振动设置 |

发生 `pointercancel`、窗口失焦或页面转入后台时，当前手势和蓄力会取消，避免恢复页面后意外出杆。横屏通常能获得更宽的球桌视野；浏览器手势、地址栏收缩和安全区可能改变可用尺寸，页面控件不依赖悬停。

## AI 难度

| 难度                    | 行为侧重                                                                |
| ----------------------- | ----------------------------------------------------------------------- |
| 简单 / 轻松（`easy`）   | 最多保留 12 个候选，瞄准与力度误差较大，并从前 6 个候选中随机选择。     |
| 中等 / 职业（`medium`） | 最多保留 48 个候选，误差较小，从前 3 个候选中选择，兼顾击球线路与力度。 |
| 困难 / 大师（`hard`）   | 最多保留 120 个候选，误差最小，选择评分最高线路，并更严厉地惩罚遮挡。   |

AI 根据合法目标球、虚拟母球（ghost ball）几何、目标袋、线路遮挡、距离和力度评分选择击球，并处理自由球和八球指袋。难度只改变候选数量、评分倾向与随机误差，不篡改物理结果或无视犯规；计算耗时也受设备性能影响。

## 排行榜位置与备份

服务端结果默认保存在 **`DATA_DIR/leaderboard.json`**；未设置 `DATA_DIR` 时默认路径为 `apps/lan-server/data/leaderboard.json`，随附 `.env.example` 也显式使用该目录。每次写入前还会保留上一份 `leaderboard.json.bak`。随附 systemd 配置使用：

```text
/var/lib/billiards/leaderboard.json
```

因此应备份整个 `DATA_DIR`（包括 `.bak`），而不是只备份 `apps/web/dist`。纯静态模式使用浏览器 IndexedDB 数据库 `obsidian-billiards` 的 `match-results` 对象仓库；不可用时回退到 `localStorage` 键 `billiards:match-results:v1`，最后才退到当前会话内存。它们都按“源（origin）”隔离，清理站点数据、换域名或换设备会丢失，不能替代服务端备份。

一致性备份示例：

```bash
sudo systemctl stop billiards-lan
sudo cp -a /var/lib/billiards "/var/lib/billiards.backup-$(date +%Y%m%d-%H%M%S)"
sudo systemctl start billiards-lan
```

恢复时同样先停服务，确认 JSON 和 `schemaVersion` 兼容，再恢复目录及 `billiards:billiards` 所有者。不要把备份目录暴露为 Web 可下载目录。

## 音频、振动与降级

- Web Audio 通常必须在首次点击、触摸或按键后才能创建/恢复；自动播放被拦截时，下一次明确用户操作会再次尝试解锁。
- 切到后台、系统静音、蓝牙设备切换或浏览器暂停 AudioContext 时，声音可能中断。音频失败不应阻塞物理、计时或规则结算；可在设置面板调整音乐与音效音量，或在下一次用户操作时重试解锁。
- 振动依赖 `navigator.vibrate`、系统触觉开关和浏览器策略。iOS 等环境可能完全不支持；不支持或调用返回失败时静默降级为视觉/声音反馈，不反复请求权限。
- 浏览器通常不显示传统“振动权限”弹窗。音频恢复仍需要用户手势；拒绝自动播放或不支持振动不影响基本对局。

## 目录结构

```text
.
├── apps/
│   ├── web/                 # Preact + Three.js 客户端，Vite 构建到 dist/
│   └── lan-server/          # Node.js + ws 房间、信令、中继和静态文件服务
├── packages/
│   ├── domain/              # 状态、常量、规则/协议标识与随机数
│   ├── protocol/            # Zod 消息校验和协议类型
│   ├── rules/               # 八球规则与犯规结算
│   ├── physics/             # Rapier 固定步长物理
│   ├── session/             # 权威比赛会话与命令处理
│   ├── ai/                  # 三档 AI 决策
│   └── leaderboard/         # 结果校验和持久化
├── tests/                   # 浏览器/E2E 测试
├── deploy/                  # Nginx、Apache、systemd 与部署指南
├── .github/workflows/       # CI 与 GitHub Pages 工作流
├── .env.example             # 环境变量清单
└── wrangler.toml            # Cloudflare Pages 静态输出目录
```

## 素材与许可

运行时球、球桌、袋口等模型，以及贴图和音频均由项目代码程序化生成/合成；没有引入外部未授权模型、图片、字体文件或音频。生成素材按 CC0 1.0 提供，第三方库仍使用各自许可，详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

项目代码采用 [MIT License](./LICENSE)，Copyright (c) 2026 Web Billiards contributors。分发第三方依赖时应保留其版权和许可文本。

## 故障排查

### 构建后资源 404、刷新 404

- 项目页必须使用 `VITE_BASE_PATH=/仓库名/`；用户/组织站点根仓库 `<owner>.github.io` 使用 `/`。
- 该变量在构建时生效，改值后重新执行 `npm run build:web`。
- Nginx/Apache 必须保留实际静态文件，并将其他前端路由回退到 `index.html`。
- WASM 应返回 `application/wasm`，不能返回 HTML 错误页。

### HTTPS 页面无法连接 WS：Mixed Content

`https://` 页面不能连接 `ws://`。为联机服务配置有效证书，并在开始页把 LAN 服务地址改为 `wss://域名/ws`；不要在生产环境靠关闭浏览器安全设置绕过。反向代理必须支持 HTTP/1.1 Upgrade，并正确转发 `/ws`。详见 [deploy/DEPLOYMENT.md](./deploy/DEPLOYMENT.md)。

### 公网页面访问私网服务被拦截（PNA）

浏览器可能把“公网安全页面访问局域网/环回地址”识别为 Private Network Access，触发预检、权限提示或直接阻止；自签名证书还会先造成证书错误。优先把页面和 WS 放在同一私网源下，或通过同一公网 HTTPS 域名反向代理到内网服务。不要假定添加一个响应头就能绕过所有浏览器版本，也不要关闭 PNA 安全策略。

### WebRTC 一直连接或频繁回退

- 检查 `/ws` 信令是否先连接成功，以及 SDP offer/answer 和 ICE candidate 是否双向到达。
- 企业网、对称 NAT、UDP 限制和客户端隔离会阻断直连；当前 P2P 传输使用空 ICE 列表，优先局域网主机候选。没有客户端读取 STUN/TURN 配置的能力时，不要承诺跨 NAT 或公网直连，直接使用 WebSocket 房间。
- 同机可测试两个浏览器配置文件；移动网络与局域网混合测试不等于 LAN 直连测试。
- 若 WS 中继可用，可继续由房主权威对局；若 WS 也断开，应检查服务、反代超时和网络，而非反复刷新丢失房间状态。

### 联机断开、502 或排行榜不可写

- 检查防火墙、AP 隔离、端口及 `HOST`/`PORT`，再用 `journalctl -u billiards-lan` 查看服务日志。握手返回 403 时检查 `ALLOWED_ORIGINS` 是否包含页面完整源（含协议和端口）。
- 反代应转发 Upgrade/Connection，读超时需覆盖心跳间隔；`proxy_read_timeout` 示例为 3600 秒。
- 确认运行用户对 `DATA_DIR` 有写权限，磁盘未满载，并避免同时运行两个写同一排行榜的实例。

### 移动端发热、掉帧或触控异常

- 关闭后台高负载应用，优先使用横屏和较新的浏览器；在“画质”中选择“低”，或保留“自动”让渲染器在低帧率时自动降档。
- 低功耗模式可能限制帧率；设备发热降频后应降低画质，而不是增加物理模拟频率。
- 双指手势只控制相机，击球使用独立的“蓄力”按钮，避免浏览器滚动与误出杆。
- 振动不可用时属于正常降级；音频被自动播放策略拦截时先完成一次用户点击。

更多部署步骤见 [deploy/DEPLOYMENT.md](./deploy/DEPLOYMENT.md)。工作流和 smoke check 只能检查构建与 HTTP 可用性，不能替代目标 HTTPS、局域网、WebRTC 和真机验收。
