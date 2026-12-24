# CampusMate · 本地优先的校园管家（S8.3）

CampusMate 是 TRAE 创造力大赛的像素掌机风校园记账 / 学习 / 待办 Demo。
前端是零构建的原生 HTML/CSS/JS：双击 `index.html` 或用静态服务器即可运行；
可选的本机 Node 后端提供 SQLite 状态同步、大模型代理、飞书 / QQ 推送、微信实验网关与定时巡检。

- 纯静态（`file://`）模式可直接体验界面和浏览器本地记账，数据保存在当前浏览器 localStorage。
- 未配置 AI / Webhook / QQ / 微信时全部自动降级，不会白屏，也不会伪造发送成功。
- 大模型和微信只能生成「待确认草稿」，账务写入仍必须经过统一确认。
- 当前版本是**单用户、本机优先**应用，不是公网多租户 SaaS；云服务器常驻请优先使用 SSH 隧道访问。

## 0. 快速开始、离线使用与云部署

### 0.1 只想打开演示界面

TRAE 静态演示地址：<https://37rqxdtt508m927o99r.traesite.cn/>

也可以在本地运行。不需要安装 Node，也不需要启动后端：

1. 下载或克隆仓库后进入 `campusmate/` 目录。
2. 直接双击 `index.html`；如果浏览器限制本地脚本，可在该目录运行：

```powershell
python -m http.server 4173
```

3. 打开 <http://127.0.0.1:4173/>。

此模式使用浏览器 localStorage，适合演示记账、任务、日记、预算、导出和本地规则问答。清除浏览器站点数据、更换浏览器或更换电脑后，数据不会自动同步；重要数据请在「存档设置」中导出 JSON 备份。

### 0.2 完整本机模式（推荐演示真实同步与推送）

需要 Node.js 22.5+（推荐 22.18+；低版本会自动使用 JSON 文件存储）。

Windows PowerShell：

```powershell
cd campusmate
npm install
Copy-Item .env.example .env   # 不填密钥也能启动
node server/index.js
```

macOS / Linux：

```bash
cd campusmate
npm install
cp .env.example .env          # 不填密钥也能启动
node server/index.js
```

启动后打开 <http://127.0.0.1:4180/>。在「存档设置 → 集成配置」中填写模型、飞书、QQ 或微信开关，保存后按提示重启 Node 进程；也可以直接编辑 `.env` 后重启。

修改 `server/` 下的代码、拉取新版本或修改 `.env` 后，必须在运行 Node 的终端按 `Ctrl+C` 停止旧进程，再重新执行 `node server/index.js`。浏览器建议用 `Ctrl+F5` 强制刷新。

### 0.3 断网或离线时还能做什么

| 能力 | 离线是否可用 | 说明 |
|---|---:|---|
| 页面、记账、任务、日记、预算、分类、导出 | 可用 | 纯前端功能不依赖 CDN；首次取得源码后即可本地运行。 |
| 浏览器 localStorage 存档 | 可用 | 只属于当前浏览器和站点来源，清理站点数据前请导出备份。 |
| 本机 SQLite / JSON 同步 | 可用 | Node 后端和数据文件都在本机，不要求外网。 |
| 本地规则问答 | 可用 | 未配置或无法连接大模型时，自动回退到内置解析与本地回答。 |
| 云端大模型、飞书、QQ、微信 iLink | 不可用 | 这些是外部服务，需要网络和有效凭证；失败不会破坏本地账本。 |
| 本机定时简报 / 自动巡检 | 条件可用 | 由当前 Node 进程调度；电脑休眠、关机或退出进程后不会发送。 |
| 本地模型服务 | 取决于模型地址 | 如果 Base URL 指向 `http://127.0.0.1:端口` 的本机模型，则模型能力也可离线使用。 |

`npm install` 只在首次安装依赖或依赖变化时需要联网；当前唯一运行依赖是 `qrcode`，用于把微信登录内容渲染成二维码。未安装它时服务仍可启动，只会显示原始扫码内容。

### 0.4 手机或同一局域网设备临时访问

服务出于安全考虑只监听 `127.0.0.1`，状态和集成配置接口也会拒绝非回环请求。**不要简单把 `CAMPUSMATE_HOST` 改成 `0.0.0.0` 后直接暴露到局域网或公网。**

推荐使用加密隧道：

- Android 手机通过 USB 访问电脑服务时，可使用 `adb reverse tcp:4180 tcp:4180`，然后在手机浏览器打开 `http://127.0.0.1:4180/`。
- 云服务器或开启 SSH 的电脑，可在本地执行 `ssh -N -L 4180:127.0.0.1:4180 用户@服务器地址`，再访问本机 <http://127.0.0.1:4180/>。
- iPhone 可使用支持本地端口转发的 SSH 客户端连接同一隧道。

### 0.5 部署到云服务器长期运行（高级，当前推荐 SSH 隧道）

如果希望电脑关机后仍由服务器执行飞书定时简报、自动巡检或微信长轮询，可以把 Node 服务部署到长期在线的 Linux 云服务器。当前版本没有账号体系、HTTPS 域名登录和多租户隔离，因此**不建议直接开放 4180 端口或绑定 `0.0.0.0`**；下面的方式让服务继续只监听服务器回环地址，再通过 SSH 隧道访问。

以下以 Ubuntu / Debian 为例。

1. 安装 Node.js 22：

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
```

2. 拉取代码并安装依赖：

```bash
sudo useradd -r -m -d /opt/campusmate -s /usr/sbin/nologin campusmate || true
sudo mkdir -p /opt/campusmate
sudo chown -R "$USER:$USER" /opt/campusmate
git clone https://github.com/Jun516/campusmate.git /opt/campusmate
cd /opt/campusmate/campusmate
npm install --omit=dev
cp .env.example .env
chmod 600 .env
```

3. 编辑 `.env`，至少设置一个长随机本地令牌，并保持回环监听：

```bash
nano .env
```

关键配置：

```dotenv
CAMPUSMATE_HOST=127.0.0.1
CAMPUSMATE_PORT=4180
CAMPUSMATE_LOCAL_TOKEN=换成一段足够长的随机字符串
CAMPUSMATE_DATA_DIR=server/data
```

飞书、QQ、模型和微信配置也写在同一个 `.env` 中；配置项含义见本文第 3 节和第 7 节。

4. 让数据目录属于服务用户，并创建 systemd 服务：

```bash
sudo chown -R campusmate:campusmate /opt/campusmate
sudo tee /etc/systemd/system/campusmate.service > /dev/null <<'EOF'
[Unit]
Description=CampusMate single-user backend
After=network.target

[Service]
Type=simple
User=campusmate
WorkingDirectory=/opt/campusmate/campusmate
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now campusmate
sudo systemctl status campusmate --no-pager
journalctl -u campusmate -n 80 --no-pager
```

5. 在自己的电脑上建立 SSH 隧道：

```bash
ssh -N -L 4180:127.0.0.1:4180 你的登录用户@服务器公网IP
```

保持该终端运行，然后打开 <http://127.0.0.1:4180/>。如果设置了 `CAMPUSMATE_LOCAL_TOKEN`，页面提示令牌错误时，在浏览器控制台执行一次后刷新：

```js
localStorage.setItem("campusmate_trae_v1_local_token", "与服务器 .env 中相同的令牌");
location.reload();
```

通过 SSH 隧道访问时，集成配置接口看到的来源仍是服务器本机回环地址，因此可以在网页中保存配置；保存后执行 `sudo systemctl restart campusmate` 重启服务。

6. 更新版本：

```bash
cd /opt/campusmate
git pull
cd campusmate
npm install --omit=dev
sudo systemctl restart campusmate
```

7. 备份。优先使用网页「存档设置」中的导出功能；如需备份服务端 SQLite / JSON 和运行状态，可短暂停服后打包：

```bash
sudo systemctl stop campusmate
sudo tar -czf "campusmate-backup-$(date +%F).tar.gz" \
  -C /opt/campusmate/campusmate server/data .env
sudo systemctl start campusmate
```

备份包包含账本和 `.env` 密钥，应加密保存，不要提交到 Git 或公网网盘。

> 暂不提供 Docker 镜像、一键云部署脚本、公网域名登录、HTTPS 反向代理配置或多用户隔离。若以后要让其他人直接通过域名访问，需要先增加正式鉴权、HTTPS、按用户隔离数据，并重新评估集成配置写 `.env` 的管理员权限；当前不要把 4180 端口加入云安全组。

### 0.6 飞书、QQ、微信和模型配置入口

本机或 SSH 隧道访问时，可在「存档设置 → 集成配置」中维护：

- **模型 API**：Base URL、API Key、文本模型；未配置时使用本地规则问答。
- **飞书机器人**：自定义机器人 Webhook 与可选签名密钥；关键词策略中保留 `CampusMate`。
- **QQ 机器人**：AppID、AppSecret、目标群 OpenID；QQ 主动消息受官方频控和额度限制。
- **微信网关**：实验开关与 iLink 服务地址；启用并重启后，在传令鸟页面扫码和配对。

网页保存的是服务端 `.env`，不会写入浏览器存档或导出文件；保存后需要重启 Node。视觉模型字段已从网页配置中心移除，如使用旧的小票 OCR 兼容接口，可在 `.env` 中手动设置 `CAMPUSMATE_VISION_MODEL`。

### 0.7 源码与 ZIP 下载入口

静态演示页的「存档设置」提供 GitHub 源码、源码 ZIP 和本部署说明链接；集成配置不可用的提示附近也会引导体验者下载本机完整版。ZIP 是 GitHub 根据 `main` 分支自动生成的源码包，不是 exe 安装包，运行完整后端仍需安装 Node.js 22.5+。

## 1. 环境要求

- Node.js **22.5+**（推荐 22.18+；`node:sqlite` 在 22.x 为实验特性，启动会打印一条 ExperimentalWarning，属正常现象）。
- 后端只用 `http` / `fs` / `path` / `crypto` / `node:sqlite` 内置模块；**唯一可选依赖**是 `qrcode`（S6.4 微信登录二维码图片）。
  - `cd campusmate && npm install` 后，服务端可把 iLink 返回的二维码内容本地渲染成 PNG；
  - 不安装 `qrcode` 也能启动，只是页面退化为展示接口返回的原始扫码内容与手动填写 `CAMPUSMATE_WECHAT_BOT_TOKEN` 的说明，不会引用外部二维码生成 API。
- 低版本 Node（无 `node:sqlite`）会自动回退为 JSON 文件存储（`server/data/state.json` + `server/data/backups/`），功能一致。

## 2. 启动方式

```powershell
# 完整集成模式（推荐演示）
cd campusmate
Copy-Item .env.example .env      # 按需填写，不填也能启动
node server/index.js
# 打开 http://127.0.0.1:4180/
```

```powershell
# 纯静态模式（不启动后端，仅 localStorage）
cd campusmate
python -m http.server 4173
# 打开 http://127.0.0.1:4173/
```

后端只监听 `127.0.0.1`（`CAMPUSMATE_HOST` 填非回环地址会被强制回退），不会暴露到局域网。

### 更新后端代码后必须重启

`server/` 下的代码只在进程启动时加载。改完后端（或拉取新版本）后，**必须停止旧进程并重新执行 `node server/index.js`**，否则 `/api/health`、`/api/state` 仍由旧代码响应。

`/api/health` 与 `GET /api/state` 都返回服务端支持的 `schemaVersion`（当前 `6`），`GET /api/state` 还返回单调 `revision`（S6.5 乐观锁）。前端发现服务端版本低于前端，或 `PUT /api/state` 返回 schema 校验错误时，会显示：

> 后端进程可能仍是旧版本，请在 campusmate 目录重启 node server/index.js；重启前不会用旧远端覆盖本地。

**4180 端口仍被旧进程占用时（Windows）**：

```powershell
Get-NetTCPConnection -LocalPort 4180 -State Listen | Select-Object OwningProcess
Stop-Process -Id <上面的进程号>
# 或：taskkill /PID <进程号> /F
node server/index.js
```

排查时先 `curl http://127.0.0.1:4180/api/health` 确认 `schemaVersion` 是否为 `6`，再刷新页面。

## 3. 配置项（`campusmate/.env`）

| 变量 | 说明 |
|---|---|
| `CAMPUSMATE_HOST` | 固定回环地址，默认 `127.0.0.1` |
| `CAMPUSMATE_PORT` | 默认 `4180` |
| `CAMPUSMATE_LOCAL_TOKEN` | 可选本地令牌；非空时所有 `/api` 需带 `X-CampusMate-Token`。浏览器需把同一值写入 localStorage 的 `campusmate_trae_v1_local_token`，否则会降级为本地模式 |
| `CAMPUSMATE_DATA_DIR` | 数据目录，默认 `server/data`（相对 `campusmate/`） |
| `CAMPUSMATE_WEBHOOK_ENABLED` | S5 实验 outbox 开关，默认 `0`；开启也只写本地文件 |
| `CAMPUSMATE_LLM_BASE_URL` | OpenAI 兼容服务地址，如 `https://api.deepseek.com/v1` |
| `CAMPUSMATE_LLM_API_KEY` | 文本模型密钥（只存服务端） |
| `CAMPUSMATE_LLM_MODEL` | 文本对话模型 |
| `CAMPUSMATE_VISION_MODEL` | 视觉模型（需支持 `image_url` 输入），留空则 OCR 不可用 |
| `CAMPUSMATE_FEISHU_WEBHOOK` | 飞书自定义机器人 Webhook |
| `CAMPUSMATE_FEISHU_SECRET` | 可选，机器人开启「签名校验」时填写 |
| `CAMPUSMATE_QQ_APP_ID` | QQ 官方机器人 AppID |
| `CAMPUSMATE_QQ_APP_SECRET` | QQ 官方机器人 AppSecret（只存服务端，前端/日志/导出均不可见） |
| `CAMPUSMATE_QQ_GROUP_OPENID` | 目标群 openid（三项齐全才算已配置） |
| `CAMPUSMATE_WECHAT_ILINK_ENABLED` | S6.4 微信 iLink 网关开关，默认 `0`；设为 `1` 才允许扫码 / 配对 / 启动网关 |
| `CAMPUSMATE_WECHAT_ILINK_BASE_URL` | 默认 `https://ilinkai.weixin.qq.com`；实验性非公开能力，字段可能变化 |
| `CAMPUSMATE_WECHAT_BOT_TOKEN` | 可选：已有凭证时手动填写；扫码登录成功后由服务端写入运行数据 |
| `CAMPUSMATE_WECHAT_BOT_ID` | 可选：iLink 机器人标识，仅存服务端 |
| `CAMPUSMATE_AI_TIMEOUT_MS` / `CAMPUSMATE_OCR_TIMEOUT_MS` | 可选超时，默认 15s / 25s |
| `CAMPUSMATE_WECHAT_TIMEOUT_MS` / `CAMPUSMATE_WECHAT_POLL_TIMEOUT_MS` | 可选微信网关超时，默认 15s / 35s |

`.env` 已被 `.gitignore` 忽略。`GET /api/health` 只返回 `ai.configured` / `ocr.configured` / `notify.feishu.configured` / `notify.qq.configured` 等布尔值、存储模式与数据目录名，不返回任何密钥、Webhook、QQ 凭证或绝对路径。

## 4. 数据与备份位置

- SQLite：`campusmate/server/data/campusmate.sqlite3`
- 上一版状态：SQLite 表 `state_versions`（保留最近 **10** 个版本；文件模式为 `server/data/backups/state-*.json`）
- S6.5 乐观锁版本：SQLite 表 `state_meta`（`revision` + `updated_at`，不写入业务 state）；文件模式写在 `state.json` 外层。
- S6.5 未保存快照（前端）：`localStorage["campusmate_trae_v1_unflushed_snapshot"]`，仅在 keepalive 补存失败时写入。
- S6.4 / S6.6 微信网关运行数据：`server/data/wechat-gateway.json` 保存 botToken、游标、配对码、会话与草稿；`context_token` 与模型短期上下文（最近 6 轮）只留在进程内存。
- S5 导出产物：`server/data/campusmate-export-YYYY-MM-DD.md/.sql/.sqlite3`
- S6.4 微信网关运行数据：`server/data/wechat-gateway.json`（botToken、游标、配对码、会话、context_token、去重集合、待确认草稿）；不进入业务导出与前端主存档。
- 临时小票图片：**不落盘**。图片只在内存中压缩、转发给视觉模型后丢弃。

`server/data/`、`*.sqlite3`、`.env` 均不提交 Git。

## 5. 前后端同步行为

| 场景 | 行为 |
|---|---|
| 后端可用且远端为空 | 把当前浏览器存档 `PUT /api/state` 初始化上传 |
| 后端可用且本地与远端内容一致 | 判定为已同步，不做无意义覆盖或上传 |
| 远端较新且业务内容不同 | 先把当前本地存档写入 `campusmate_trae_v1_state_overwrite_backup`，再载入远端 |
| 远端较新且内容一致 | 直接载入远端（无数据丢失风险） |
| 本地较新 | **不用远端覆盖本地**，存档页显示未解决冲突横幅，推荐「保留本地并上传」 |
| 时间戳非法 / 相同时间不同内容 | 进入人工选择，不自动覆盖 |
| 时间相同、schema 不同且内容一致 | 规范化远端后载入并回写升级，不丢字段 |
| 设置 `CAMPUSMATE_LOCAL_TOKEN` | 前端未带令牌时降级本地模式并提示如何写入 localStorage |
| 后端不可用 / 双击 `file://` | 继续使用 localStorage，存档页显示「浏览器本地模式」 |
| 保存远端失败 | 本地存档照常写入，有限自动重试；400 校验错误持续显示横幅 +「立即重试」 |

账务写入后会在 400ms 防抖后自动同步到后端；存档页的「立即保存到后端」可手动重试。

## 5.1 同步失败状态与防丢（S6.2）

- 同步状态：`idle / saving / saved / error / schema-rejected`，存档页显示当前状态、最近保存时间与「待同步内容」。
- 网络错误、超时、5xx：保留最新待保存快照，自动有限重试（约 0.8s / 1.6s / 3.2s 各一次）；成功后清除错误与「只提示一次」限制。
- `400` schema / 校验错误：不无限重试，标记「后端版本或存档校验失败」，持续显示错误横幅与「立即重试」，并提示重启 `node server/index.js`。
- 网络错误、超时、429、5xx：显示「同步暂时失败（可重试）」与自动/立即重试提示，**不**提示重启后端；`401/403` 保留令牌或本机回环限制说明。
- 重启后端指引只在 `schema-rejected` 或服务端 `schemaVersion` 低于前端时出现，且只出现一次。
- 写入后若 400ms 防抖请求尚未发出就刷新：`pagehide` / `visibilitychange=hidden` 时用 `keepalive` fetch 补存一次；无法确认成功时页面明确提示「仍有未同步内容」。
- 错误文案统一脱敏，不含 API Key、完整 Webhook、Bearer Token 或外部地址。
- 单用户、最后写入优先；**不做**多端字段合并、CRDT、账号系统或云端定时任务。

## 5.2 乐观锁：revision 与 409（S6.5）

S6.5 修复了一个真实数据覆盖问题：微信网关确认入账后，旧浏览器标签页的静默 `PUT /api/state`（含 `pagehide` 补存）会用旧 localStorage 覆盖服务端新账本。

- 服务端为单用户状态维护**单调 `revision`**（SQLite 独立 `state_meta` 表；JSON 文件模式写在 `state.json` 外层），**不提升业务 `state.schemaVersion`（仍为 v6）**。
- `GET /api/state` 返回 `revision`；`GET /api/health` 的 `storage.revision` 也可观测。
- `PUT /api/state` 支持 `baseRevision`（推荐）或 `baseUpdatedAt`；微信网关确认入账等所有服务端写入都会推进 `revision`。
- 请求基于旧 revision 且服务端已被推进时返回 **409**，响应包含 `conflict: true`、`reason`、`revision`、`updatedAt`、当前 `state` 与原因；**不会静默覆盖**。
- 不带版本信息的旧客户端仍可写入（兼容模式），但响应带 `legacyWrite: true`、`X-CampusMate-Legacy-Write: 1` 与服务端日志，便于发现旧页面。
- 前端保存始终带回最近一次服务端 `revision`；收到 409 后**停止自动重试与定时 PUT**，存档页冲突横幅给出三个选择：
  1. **保留服务端版本并刷新**（先备份本地再载入后端账本）；
  2. **下载本地备份后刷新**（导出 `.json` 快照到本地，同时备份到 `campusmate_trae_v1_state_overwrite_backup`）；
  3. **仍用本页覆盖（需确认）**：二次确认后基于最新 revision 提交 `force: true`，若服务端再次更新会重新拦截。
- 页面重新可见 / 窗口聚焦 / 微信网关状态刷新时：没有未提交写入就拉取服务端最新状态；有未提交写入则进入冲突决策，不会直接覆盖。
- `pagehide` / `visibilitychange` 的 `keepalive` 补存同样携带 `baseRevision`；409 或网络失败时把未保存快照留在 `campusmate_trae_v1_unflushed_snapshot`，不会假装保存成功。


## 6. 大模型与 OCR 降级行为

- **未配置大模型**：`POST /api/ai/chat` 返回 `fallback: true, reason: "not-configured"`，前端继续使用 `parser.answerLocal()` 本地关键词问答。
- **超时 / 网络失败 / 上游非 2xx / 非法 JSON**：同样返回 `fallback: true`，错误信息经过脱敏（不含 Key、Authorization、URL）。
- **模型给出记账建议**：服务端只把元金额转成整数分并返回 `suggestion`，前端转成可编辑确认卡，确认后才写入账本（来源 `nl`）。
- **未配置视觉模型**：`/api/ai/receipt-ocr` 返回 503；网页已不再提供 OCR 入口，视觉模型仅作为 `.env` 高级手动配置保留。
- **OCR 输入限制**：仅 `image/png` / `image/jpeg` / `image/webp` 的 Data URL，解码后 ≤ 4MB，Body ≤ 8MB；前端先把图片压到最长边 1280px。
- **OCR 输出校验**：必须是 JSON，金额经 `parser.parseOcrResult()` 转为整数分，日期非法回退今日并给出警告；没有可用条目时返回 422，不生成假账目。

## 7. 飞书 / QQ 单向推送

**创建飞书自定义机器人**
1. 群设置 → 群机器人 → 添加机器人 → 自定义机器人，复制 Webhook。
2. 如开启「签名校验」，把密钥填到 `CAMPUSMATE_FEISHU_SECRET`（签名算法：`timestamp + "\n" + secret` 作为 HmacSHA256 key，空消息体，结果 base64）。
3. 如开启「关键词」安全策略，请把 `CampusMate` 加入关键词（消息标题固定含 CampusMate）。

**创建 QQ 官方机器人**
1. QQ 开放平台 → 机器人 → 开发设置，获取 `AppID` 与 `AppSecret`，填入 `CAMPUSMATE_QQ_APP_ID` / `CAMPUSMATE_QQ_APP_SECRET`。
2. 把机器人加入目标群，取得群 `openid` 填入 `CAMPUSMATE_QQ_GROUP_OPENID`（群 openid 不能用群号替代）。
3. 重启 `node server/index.js`。服务端先向 `https://api.bot.qq.com/app/getAppAccessToken` 换取 access token（内存缓存并按过期提前刷新），再调用 `POST /v2/groups/{group_openid}/messages`，请求头为 `Authorization: QQBot <access_token>`，文本消息 `msg_type=0`。

**行为与限制**
- 前端「传令鸟」页提供「发送测试消息」「推送今日摘要」；测试消息使用飞书纯文本、摘要使用飞书 Markdown 卡片；QQ 统一使用整理后的纯文本。
- 推送渠道只有**飞书 / QQ**。旧版本保存过 `notifyChannel=wecom` 的浏览器会安全回退为飞书，不清空存档、账目或其他本地状态。
- 未配置时按钮禁用并提示所需环境变量；服务端返回 503，不会伪造发送成功。
- QQ 主动消息受官方频控、额度、群主主动发言开关与近期交互要求限制。失败响应按 `err_code` → `code` → `errcode` 兼容读取；HTTP 429、频控与额度/主动消息限制返回明确中文原因与「本地账目未受影响」，**不会自动盲目重试**，也**不会**提示重启 Node；只有 HTTP 成功且不存在非 0 业务错误码时才判定发送成功。
- QQ 适合测试通知、被动回复或有额度的提醒，**不承诺**像飞书 Webhook 一样稳定无限每日推送；长期稳定提醒请用飞书。
- QQ 与既有的飞书测试/摘要推送仍为**手动单向触发**：不接收 QQ 消息、不注册 QQ 回调；飞书每日简报另由 S7.1 增加本机定时调度（见 7.4）。QQ WebSocket/Webhook 入站、@机器人回复、扫码绑定均未实现。

## 7.1 企业微信已移除（S6.3）

- 当前版本不再包含企业微信 Webhook 配置、服务端发送分支或前端渠道选项；`.env` 中的 `CAMPUSMATE_WECOM_WEBHOOK` 会被忽略，可删除。
- 前端只会显示「飞书 / QQ」两个真实推送渠道；「传令鸟」页的微信渠道仍是 S4 的**本地演示状态**，真实双向能力见下一节 S6.4 微信网关卡片。
- 本次调整不改 SQLite schema、不改同步冲突策略、不改记账 / XP / OCR / 导入导出规则。

## 7.2 微信 iLink 双向网关（S6.4，实验性）

> 仅本机运行、实验性，依赖微信 iLink 非公开能力；**不是**企业微信、公众号或稳定生产服务。不能保证离线主动推送，回复依赖近期会话的 `context_token`。建议使用测试小号，不要用主号高频测试。

**启用步骤**
1. `campusmate/.env` 设置 `CAMPUSMATE_WECHAT_ILINK_ENABLED=1`（默认 `0`），需要二维码图片时先 `npm install`（安装可选依赖 `qrcode`）。
2. 重启 `node server/index.js`，打开「传令鸟」页的「微信双向网关（实验）」卡片。
3. 点击「扫码登录」→ 用微信扫码 → 点击「查询扫码状态」；扫码状态覆盖等待扫码、已扫码、需验证、已确认、已过期。
4. 凭证就绪后点击「启动网关」开始本机长轮询；「停止网关」后不再接收消息。
5. 点击「生成配对码」，在微信里发送 `/pair 配对码`（10 分钟有效、一次性）。

**微信内命令**

| 消息 | 行为 |
|---|---|
| `/pair 配对码` | 绑定当前微信会话；错误、过期、重复使用都会被拒绝 |
| 余额 / 今日支出 / 本月支出 | 只读查询，直接从服务端存档派生，不写账 |
| `晚饭 18` 这类记账文本 | 只生成待确认草稿与 4 位编号，**不直接落账** |
| `确认 编号` | 仅本人、未过期、未重复确认才写入账本；来源记为 `wechat` |
| `取消 编号` | 取消草稿，不写账；重复取消幂等 |
| 其他自然语言 | S6.6：先尝试调用本机配置的大模型生成只读回答或记账建议（只出草稿）；模型不可用 / 超时 / 非法响应时回退本地帮助 |

**安全与数据边界**
- `botToken`、`ilinkBotId`、`get_updates_buf` 游标、配对码、已绑定会话、消息去重集合与待确认草稿，统一保存在 `server/data/wechat-gateway.json`（已被 `.gitignore` 忽略）。
- S6.6 起 `context_token` **只在进程内存中缓存**，不再写入 `wechat-gateway.json`；网关重启后需要用户在微信里再发一条消息恢复发送能力。
- 模型短期上下文（最近 6 轮）只存在进程内存，不落盘、不进业务导出，网关重启即清空。
- 不写入浏览器 localStorage 主存档，不进入 Markdown / SQLite 业务导出；`GET /api/health`、`GET /api/wechat/status` 与前端只看到运行阶段、是否已配置、配对数量等脱敏状态。
- 未配对用户的消息不进入问答、解析、记账或模型调用；`context_token` 只在配对成功后缓存于内存。
- 微信记账走服务端领域写入：读取当前 SQLite / 文件状态 → 复用 `model.addLedger()` 与 `parser.parseNl()` → `normalize()` → 覆盖前版本备份；**不会**调用整份 `PUT /api/state` 覆盖。
- 缺少 `context_token` 时返回「会话凭证已过期，请先在微信里发一条消息」，不会伪造发送成功。
- 长轮询超时 / 5xx / 401 / 403 / 频控有限退避；401/403 与会话失效停止轮询并要求重新扫码；错误信息不含 botToken、完整 Authorization、二维码敏感参数或服务器绝对路径。
- 默认不自动连接真实微信：只有显式点击「启动网关」或调用 `POST /api/wechat/gateway/start` 才长轮询。

**本地管理 API**（回环 + 可选 `X-CampusMate-Token`）
`GET /api/wechat/status`、`POST /api/wechat/qr/start`、`POST /api/wechat/qr/poll`、`POST /api/wechat/gateway/start`、`POST /api/wechat/gateway/stop`、`POST /api/wechat/pair-code`、`GET /api/wechat/sessions`、`DELETE /api/wechat/sessions/:id`。

**未真机验证**：本轮自动化全部使用注入 mock fetch 与假模型响应，未进行真实微信扫码和收发。真机还缺可扫码的微信测试号、真实 iLink 响应字段、`context_token` 有效期、频控与账号风控验证；协议差异隔离在 `server/wechat-ilink.js`，具体未确认字段记录在 `HANDOFF.md`。

## 7.3 微信受限大模型问答与记账意图（S6.6）

**路由优先级**（已配对用户）

1. `/pair`、`确认 编号`、`取消 编号` 等明确命令；
2. 确定性拦截“不支持的写操作意图”（删除/清空/重置任务或账目、勾选/新增/修改任务、写日记、增删改规矩、导入/恢复/覆盖存档），固定回复“目前微信只支持查询和记账草稿确认，不能删除或修改任务、账目、日记、规矩与设置。”，不调用模型、不执行任何写操作；
3. 余额、今日支出、本月支出、任务进度等确定性只读查询；
4. `parser` 能稳定识别的金额记账文本 → 直接生成草稿；
5. 以上都处理不了的自然语言 → 受限大模型；
6. 模型不可用 / 超时 / 非法 JSON / 空回复 → 降级为 `parser.answerLocal()` 或帮助文案，只回复一次。

未配对用户仍然只能进入配对流程，**不会**调用模型、查询账本或生成草稿。

**模型能做什么**
- 用不超过 100 字回答校园记账 / 学习相关只读问题；
- 判断用户明确表达了一笔支出时，返回 `suggestion`（事由、金额元、分类、日期）；网关把它转成与 parser 完全一致的 pending 草稿，仍需用户发送「确认 编号」才写入。
- 模型**不能**：直接写账、删除、勾选任务、写日记/规矩、导入、恢复、整份覆盖状态。遇到这类请求会回复「目前微信只支持查询和记账草稿确认」。

**上下文与安全**
- 发给模型的只有服务端派生摘要：今日/本月支出、预算、剩余、账目数、分类占比、任务完成数、待确认草稿数等；**不含**账本明细、`botToken`、`context_token`、LLM Key、原始微信用户 ID。
- 每个已配对用户最多保留最近 6 轮对话，仅在 Node 进程内存；`wechat-gateway.json` 不保存聊天历史、模型密钥或 `context_token`。
- 微信侧模型超时由 `CAMPUSMATE_WECHAT_AI_TIMEOUT_MS`（默认 8000ms）控制；超时/网络错误不会让长轮询崩溃或重复消费消息（消息去重在调用模型前完成）。

**降级行为**
模型未配置（`CAMPUSMATE_LLM_*` 缺失）、超时、HTTP 非 2xx、返回非 JSON、JSON 缺少 `reply` 时：网关分类记录 `model-*` 错误类型（`/api/wechat/status` 的 `lastAiErrorKind`），并回退本地规则或帮助文案；本地账目与草稿不受影响。

**运行数据写入（S6.6.1）**
`server/data/wechat-gateway.json` 采用“唯一临时名 + 原子 rename”，对 Windows 偶发 `EPERM` / `EBUSY` / `EACCES` 做 5 次有限重试（20 / 40 / 80 / 160 / 320ms）。持久化错误独立记录在 `/api/wechat/status` 的 `storageError` / `storageErrorKind` / `storageNote`，**不会**覆盖 iLink 的 `auth` / `rate-limit` / `timeout` / `network` / `protocol` 分类；配对码等写入操作落盘失败会明确报错，不假装保存成功。

**真机验证例句（发给 Qiu）**
1. `/pair ABC123` → 应回复配对成功。
2. `余额` → 只读查询，不调用模型。
3. `我今天是不是花太多了？` → 走模型，回复引用服务端摘要。
4. `帮我记一下今天下午奶茶十二块` → 模型建议草稿，回复含「确认 编号」；发送「确认 编号」后才入账。
5. `取消 编号` → 取消不写账。
6. `帮我把明天的任务都删了` → 应回复「目前微信只支持查询和记账草稿确认」，且不执行删除。
7. 断开网络或临时清空 `CAMPUSMATE_LLM_API_KEY` → 同一句话应回退本地帮助，不报错、不重复回复。

## 7.4 飞书每日定时主动推送（S7.1）

传令鸟页「群机器人手动推送」卡片下方新增「S7.1 · 定时主动推送 · 飞书」卡片。

- **入口**：开启 / 关闭每日定时推送、`<input type="time">` 设置时间（默认 `08:30`）、保存设置、显示飞书是否已配置 / 下次运行 / 最近成功 / 最近尝试 / 今日尝试次数 / 脱敏错误、以及「立即发送今日简报」按钮（真机演示不必等到设定时间）。
- **执行者是后端**：调度由 `node server/index.js` 里的 `server/push-scheduler.js` 每 30 秒检查一次本机时间；**关闭终端、电脑休眠或退出服务后不会发送**。浏览器只负责配置与展示，不使用 `setInterval` 做定时推送。
- **不补发**：错过当天设定分钟（例如当时服务没运行）不会自动补发；需要时点「立即发送今日简报」。
- **长期规矩仍是规则文本**：不等于任意 cron 任务，也不会被本阶段改造成定时执行。
- **简报内容**：`server/briefing.js` 只读服务端最新 state，正文由 `js/render.js` 的 `briefLines()` 生成（与前端预览同一套 `derive()` 口径）：本月剩余预算与总预算、今日支出与笔数、3 天内临期订阅、任务完成数 / 总数与子步骤、本周学习时长与目标；标题固定 `CampusMate · 每日冒险简报`，兼容飞书机器人关键词安全设置。
- **只读**：生成与发送简报不写账本、不写 `chat.messages`、不推进 `revision`。
- **去重与退避**：`push-schedule.json` 记录 `lastSuccessDate`，当天成功后 tick、重启、重复检查都不会再发送；失败按 1 / 5 / 15 / 30 / 60 分钟退避，当天最多 5 次，认证 / 配置类错误（如飞书返回 `code` 非 0、HTTP 4xx）当天不再重试，避免每 30 秒狂打飞书接口。
- **保存位置**：`server/data/push-schedule.json`（已被 `.gitignore` 忽略，`server/data/` 整体不提交），只存布尔 / 时间 / 计数 / 脱敏错误，**不存** Webhook、secret、API Key 或绝对路径。写入使用临时文件 + `rename`，对 Windows 偶发 `EPERM` / `EBUSY` / `EACCES` 做有限重试；调度错误独立记录，不写入微信网关的 `lastErrorKind`。
- **接口**：
  - `GET /api/notify/schedule` → `enabled` / `channel` / `time` / `feishuConfigured` / `serverTime` / `nextRunAt` / `lastSuccessAt` / `lastAttemptAt` / `lastErrorKind` / `lastErrorMessage` / `attemptsToday`
  - `PUT /api/notify/schedule` `{ enabled: boolean, time: "HH:MM" }`：校验时间格式；开启时若飞书未配置返回 **400** 与配置指引，且不会进入 `enabled=true` 运行态；沿用现有 token 鉴权。
  - `POST /api/notify/schedule/run-now`：立即读取最新 state 生成简报并发送飞书；记录本次尝试，但**不写** `lastSuccessDate`，所以手动试发不会阻止当天真正的定时发送；飞书未配置返回 **503**。
- **不在本阶段**：QQ 定时调度、微信 iLink 定时主动推送、自然语言周期规则（cron 解析）、阈值实时预警、云端部署 / 公网回调。QQ 仍只有现有手动测试与摘要推送。

**真机验收步骤**：配置 `CAMPUSMATE_FEISHU_WEBHOOK`（必要时 `CAMPUSMATE_FEISHU_SECRET`）→ 重启 `node server/index.js` → 定时卡片显示「飞书 已配置」→ 时间设为当前时间后 2 分钟 → 勾选开启并保存 → 等到点收到飞书简报 → 重启服务确认当天不重复发送 → 点「立即发送今日简报」确认可手动补发。

## 7.5 长列表与录入闭环（S7.2）

- **长列表内部滚动**：续费预警 / 待确认 / 账目 / 任务 / 手动日记 / 长期规矩六个列表都带 `data-scroll-key`，`overflow-y:auto` + `overscroll-behavior:contain`，高度上限分别为 `min(220px,34vh)`、`min(300px,44vh)`、`min(420px,58vh)`，数据再多也不会把页面无限撑长；重渲染保留原滚动位置，只有「新增一条成功」才把新条目带进可视区域。
- **订阅闭环**：状态页「续费预警卷轴」内可折叠新增订阅（名称 ≤30 字、金额用元输入但落库为整数分、下次扣费日、每月/每年）；每行可删除，删除必须二次确认并可撤销；订阅存在待确认账单时删除按钮禁用（模型层也会拒绝，避免孤儿待确认账单）。确认订阅入账后自动推进下次扣费日（月末收敛、闰年 2 月 29 日 → 2 月 28 日），忽略待确认账单不推进，撤销入账会同时回滚账本、待确认与扣费日。
- **任务闭环**：任务卡片顶部可新增任务（默认 20XP、未完成、无子步骤），每个任务可新增自定义子步骤（同一任务文本去重），任务与子步骤都能删除（二次确认 + 撤销恢复原位置），删除不扣回已发 XP。
- **本月口径**：`render.derive` 只统计 `date` 以当月 `YYYY-MM` 开头的账目，`spent / remaining / hpPct / categories / monthCount` 全为本月口径；今日支出仍是今日口径；账目列表只展示本月并提示「仅展示本月账目，历史数据仍保留在存档和 JSON 导出中」。
- **NOW 查看路径**：冒险日记 NOW 卡片可跳「去状态页查看」，状态页只读 NOW 卡片可跳「去编辑 NOW」。

## 7.6 补记日期、自定义分类与任务折叠（S7.3）

- **自定义分类**：`finance.customCategories` 为可选数组（旧存档缺失时安全补 `[]`，`schemaVersion` 仍为 `6`），只保存分类名（≤8 字）。账本卡片「管理自定义分类」可新增/删除；手动记账（可直接输入新分类）、小票模拟 / OCR 确认卡、自然语言记账确认卡都支持「内置 5 类 + 自定义」。删除未被使用的分类需二次确认并可撤销；仍被账目或学习规则引用的分类会被模型层拒绝删除。自定义分类同样进入本月分类统计、今日主类目、环形图与图例（超出内置色板时循环取色），学习规则也可以指向自定义分类。
- **补记日期**：手动记账新增日期输入（默认今天、最长今天，禁用未来日期）；扣款/记账金额仍是整数分，日期仍是 `YYYY-MM-DD`。补记的账目会自动切到对应月份并定位到新行。
- **月份浏览**：账本卡片新增「上一月 / 当前 YYYY-MM / 下一月 / 回到本月」，不能切到未来月份；查看历史月份时列表只显示该月账目，汇总行显示「YYYY-MM 支出 · 共 N 笔」并注明不改变状态页 / 预算 / 环形图的当前月口径。历史月份账目仍保留在存档与 JSON 导出中。
- **任务折叠**：有子步骤的任务提供「收起 ▲ / 展开 N 步 ▼」按钮（`data-task-collapse` + `aria-expanded`），收起后隐藏子步骤与「添加自定义步骤」表单；无子步骤任务不显示该按钮。折叠状态只在前端内存，刷新后默认展开；拆解或新增步骤会自动展开并定位。
- **日记心情与日期**：心情改为「输入框 + datalist 候选」（内置心情 + 历史日记出现过的心情，去重），可输入 1–4 字新心情（空值回退「记」，超长明确报错）；新增日期输入，确认弹窗在非今天时显示实际日期，日记仍按最新在前排列。
- **传令鸟诚实化**：标题改为「规矩备注与静默时段」，计数改为「N 条备注」，并明确说明这里只保存个人规矩文本与手动启用标记，不会被解析成自动条件、不会自动定时执行或推送；真正定时的是 S7.1 飞书每日简报，分类自动学习规则在「存档设置」（提供 `data-goto-tab="save"` 跳转）。静默时段只影响本地「生成今日早报」的落库 / 静默标记，S7.1 定时简报不读取 `messenger.dnd`，不会拦截真实定时推送。
- **服务端口径**：`server/wechat-commands.js` 的「本月支出 / 本月笔数」改为当前 `YYYY-MM`（不再汇总全部历史账本），今日查询不变；模型摘要 `ledgerCount` 与本月的 `spentCents` 同口径。`POST /api/ai/chat` 与 `/api/ai/receipt-ocr` 可选携带 `categories`（或 `state.finance.customCategories`），服务端把自定义分类追加进允许分类提示与归一化白名单；未携带时仍只用内置分类，模型始终不能创建新分类。服务端代码已变更，需重启 `node server/index.js`。

## 7.7 任务卡弹性布局与分类直接输入（S7.4）

- **桌面任务卡**：`>900px` 双列时右侧任务卡为纵向 flex（`.task-card`），任务列表 `flex: 1 1 0` 占满新增表单下方的剩余空间并在内部滚动，任务较少时不再出现右下方大片空白；`<=900px` 仍单列并沿用 `min(420px, 58vh)` 上限，390px 无横向溢出。`data-task-row` / `data-step-row` / `data-sub-row` 与 `revealScrollTarget()` 的精准定位不变，只有新增任务 / 步骤 / 订阅才定位新行。
- **分类直接输入**：手动记账的分类从 `select` 改为 `input + datalist`（`id="manualCategory"`、`list="ledgerCategoryOptions"`），候选来自 `CM.model.listCategories(state)`。提交时先 trim：留空按「餐饮」、已存在直接复用、不存在且 ≤8 字则先创建自定义分类再记账；事由 / 金额 / 日期 / 分类任一不合法时都不会创建分类或写账。成功提示会说明「已记一笔，并新增分类「X」」。撤销该账目时分类保留，只有没有任何账目与学习规则引用后才能手动删除。
- **日记心情候选修复**：心情输入框不再预填 `value="记"`（避免浏览器按当前值过滤候选），改为空值 + `placeholder="默认：记"`；datalist 仍含「稳、燃、急、爽、记」与历史日记心情，仍可输入 1–4 字自定义心情，空值写入时由模型回退为「记」。

## 7.8 日记心情候选管理（S7.4.1）

- **数据结构**：`diary.customMoods`（用户心情候选，可选，旧存档补 `[]`）与 `diary.hiddenMoods`（已移除候选，可选，旧存档补 `[]`），`schemaVersion` 仍为 `6`。
- **候选来源**：内置心情「稳、燃、急、爽、记」+ `customMoods`。`storage.normalize` 会把旧日记里出现的非内置、未隐藏、未重复的心情迁移进 `customMoods`，已在 `hiddenMoods` 中的不会在下次 normalize 时被加回。
- **管理区**：手动日记表单下方新增「管理心情候选」折叠区（复用 `.cat-box` 视觉类，不影响账本分类逻辑）。可输入 1–4 字新增候选；每个用户候选右侧有删除按钮，内置心情没有删除按钮。
- **删除边界**：删除只移除后续输入候选，**不会删除或修改已有日记**；被移除的心情进入 `hiddenMoods`，以后仍可手动输入，重新添加时会从 `hiddenMoods` 移出。新增与删除都支持单步撤销。
- **自动沉淀**：写日记时输入新的非内置心情，确认写入后自动进入 `customMoods`；空心情仍回退「记」且不会产生空候选；取消确认不写日记也不新增候选；撤销日记不会删除已沉淀的心情候选。
- **未做**：心情颜色、排序、使用次数统计，以及服务端 / 微信端的日记阅读或心情管理能力。

## 7.9 启用规矩进入每日简报（S7.5）

- **追加位置**：`CM.render.briefLines(state)` 在原有 5 行统计（预算 / 今日支出 / 临期订阅 / 任务 / 学习）之后追加「我的关注」，浏览器预览、`server/briefing.js`、S7.1 定时推送和「立即发送」共用同一函数，不另写统计或筛选。
- **筛选规则**：只取 `messenger.rules` 中 `enabled === true` 且 `text.trim()` 非空的规矩，按数组原顺序展示；停用、删除、空文本规则不出现；无可用规矩时简报保持原 5 行，不输出空标题。
- **截断**：最多展示前 5 条，超过时末尾追加「……等 N 条，可在 CampusMate 查看全部」，N 为启用规矩总数。
- **文本处理**：规矩文本会折叠连续换行与多余空白为单个空格，避免一条输入破坏飞书消息的多行结构；长度仍受现有 `RULE_TEXT_MAX` 约束，不新增字段。
- **边界**：这只是「备注展示」，不是条件执行或预警；不会修改账本 / 任务 / 订阅 / 学习数据，也不会改变推送时间。静默时段仍只影响本地「生成今日早报」的落库与静默标记，不拦截 S7.1 定时推送；传令鸟页已补充说明「启用中的规矩会作为『我的关注』附在每日飞书简报末尾；它仍是备注，不会自动判断是否完成。」
- **生效**：服务端通过 vm 加载 `js/render.js`，修改后需重启 `node server/index.js`，定时推送才会使用新简报；网页端强制刷新即可。

## 7.10 今日定时锁的说明与测试解锁（S7.5.1）

- **背景**：`server/push-scheduler.js` 用 `lastSuccessDate` 做当天去重。今天成功后即使修改推送时间并重启，`nextRunAt` 仍排到明天——这是正确的防重复规则，本轮不改，只把状态讲清楚并提供带二次确认的测试入口。
- **状态字段**：`GET /api/notify/schedule` 新增脱敏字段 `lastSuccessDate`、`todaySent`（今天是否已成功）、`canResetToday`（今天已成功，或今天仍有失败尝试 / 退避状态）。不返回 Webhook、secret、绝对路径或用户 ID。
- **新接口**：`POST /api/notify/schedule/reset-today`，只接受 POST，请求体必须显式 `{ "confirm": true }`（否则 400 且不改状态）。成功返回最新状态 + `reset: true` 与可选 `warning`。它只清除 `lastSuccessDate / attemptsToday / attemptsDate / nextRetryAt / lastErrorKind / lastErrorMessage`，保留 `lastSuccessAt / lastAttemptAt / lastManualAt / lastManualOk`；不会发消息、不写账本、不改 `/api/state`。启用状态或飞书未配置时返回 400。
- **不补发**：若当前设定时间今天已过，重置会返回 warning「当前设定时间今天已经过去，重置后也不会补发；请把推送时间改成未来 1–2 分钟后再保存。」并在调度器内部记录 `holdDate`，今天不会被 tick 立即触发；`nextRunAt` 指向明天的设定时间。
- **页面**：定时卡片在「今天已发送」时展示「修改推送时间不会在今天自动重发……下次自动运行：明天设定时间。」，并在「立即发送今日简报」旁显示次级按钮「解锁今日定时（测试）」（仅后端可用、已开启、飞书已配置、`canResetToday=true` 且无 busy 请求时可见可用）。点击后先保存未提交的时间草稿，再用 `askConfirm({ mandatory: true })` 二次确认（确认「解锁并等待定时发送」/ 取消「取消」），确认后调用重置接口并展示成功提示或过去时间 warning。
- **边界**：这不是把调度器改成可任意重复推送；重置必须由用户显式点击并二次确认。手动「立即发送」仍不影响当天定时去重，静默时段仍不拦截 S7.1 定时推送，QQ / 微信仍无定时主动推送。
- **重启**：`server/push-scheduler.js`、`server/index.js`、`js/render.js`、`js/sync.js`、`js/app.js` 均有变更，需重启 `node server/index.js` 并强制刷新页面。

## 7.11 解锁后保存未来时间可正常触发（S7.5.2）

- **根因**：`holdDate`（S7.5.1 用于“解锁时设定时间已过 → 今天不补发”）只在 `resetToday()` 时写入、成功发送时清空，`configure()` 保存新时间时没有重新评估。于是“先对过去时间解锁、再改成未来时间”仍被旧的 `holdDate` 锁住，到点也不发送。
- **修复**：`configure()` 保存 `enabled/time` 后调用 `syncHoldDate()`：`holdDate` 不是今天 → 清空（跨天失效）；是今天且新目标时间仍在未来（同一分钟内也算未来，避免几十秒误差误判）→ 清空；目标时间今天已过 → 保留。`resetAttemptsIfNeeded()` 也会清掉非今天的旧 `holdDate`，`tick()` 在它返回变更时 `persist()`，因此清理结果会落盘。
- **不变**：`resetToday()` 语义不变（过去时间写 `holdDate=今天` + warning；未来时间 `holdDate=""` 且 `nextRunAt` 指向今天目标时间）；成功发送仍清空 `holdDate`；当天成功默认不重复发送的主规则、`runNow()` 不写 `lastSuccessDate` 均未改。
- **前端**：`scheduleResetPlan()` 改为以表单即将保存的开启状态为准——表单未开启时返回“请先开启每日定时推送”，只有“表单开启 + 服务端已配置飞书”才允许先保存草稿再进入二次确认；确认弹窗、取消不请求、`confirm:true` 才调用重置接口等行为不变。
- **重启**：`server/push-scheduler.js`、`js/sync.js` 有变更，需重启 `node server/index.js` 并强制刷新页面。

## 7.12 统一规矩：可触发 / 仅备注 / 识别失败（S7.7）

- **入口收口**：不再有独立的「智能预警规则」录入卡片。所有规矩都在「规矩备注与静默时段」卡片里新增和管理，原文先保存，AI 只负责附加识别结果。
- **三种状态**：`parseStatus` 为 `ready`（可触发，附中文条件）、`note`（仅备注）、`failed`（识别失败，可点「重新识别」）。旧数据没有该字段时按 `note` 处理。
- **保存规则**：能转成条件 → 保存 condition 并标记「可触发」；普通备注 / 不支持 → 「仅备注」；模型未配置 / 超时 / 5xx / 非法结果 → 先保存原文并标「识别失败」。任何情况下都不会丢用户原文。
- **支持的条件**：`budget_remaining`（CampusMate 本月预算剩余 = 月预算 − 本月账目支出，不是银行卡余额）、`today_spent`、`month_spent`、`renewal_due_within_days`（未来 N 天内订阅扣费，含今天与已到期）。金额类支持 `lt/lte/gt/gte`，订阅类只支持 `lte`。
- **手动检查**：卡片底部「手动检查可触发条件」纯前端计算，只评估启用且 `ready` 的规矩；停用 / 仅备注 / 识别失败显示「未检查」。不写存档、不发推送、刷新不保留。
- **简报边界**：每日飞书简报仍只拼接启用规矩的**原文**（最多 5 条 + 总数提示），不追加 condition 摘要；自动巡检与命中推送见 「## 7.13 飞书自动巡检预警（S7.8）」。
- **旧数据迁移**：normalize 会把 S7.6 的 `messenger.alertRules` 收口到统一 `rules`——文本相同则把合法 condition 挂到原规矩（保留 id / 顺序 / enabled），无同文本则转成一条普通规矩；迁移后 `alertRules` 恒为空数组，前端不再读取。S7.6 尚未发布，因此不保留双开关，统一以 `rule.enabled` 为准。
- **模型环境变量**：沿用 `CAMPUSMATE_LLM_API_KEY / CAMPUSMATE_LLM_BASE_URL / CAMPUSMATE_LLM_MODEL`；未配置时新增规矩会直接保存为「识别失败」，仍可之后手动「重新识别」。
- **接口**：仍为 `POST /api/ai/alert-rule/parse`（只翻译，不写 state、不改调度文件、不发消息）；`js/sync.js` 现在会把 HTTP 200 + `ok:false`（如 unsupported）正确归为业务提示，不再显示「未知错误」。
- **重启**：`server/ai.js`、`server/index.js`、`js/*` 均变更，需重启 `node server/index.js` 并 Ctrl+F5。

## 7.13 飞书自动巡检预警（S7.8）

- **范围**：统一规矩中的「可触发」条件 → 本机 Node 服务每 5 分钟巡检 → 飞书单条 / 汇总推送。只接飞书；**QQ 与微信不参与自动预警**（QQ 仍只有手动单向推送，需单独配置 AppID / AppSecret / group_openid，且受官方主动消息频控与额度限制；微信定位仍是远程记账、草稿确认和只读查询）。
- **运行前提**：必须保持 `node server/index.js` 运行；纯静态页面、关闭终端、电脑关机或休眠都不会后台巡检。飞书未配置时不能开启开关，页面会给出中文配置提示。
- **巡检对象**：只读最新 `state.messenger.rules` 中 `enabled !== false` 且 `parseStatus="ready"`、condition 通过白名单的规矩；「仅备注」「识别失败」「已停用」全部跳过。评估复用 `model.evaluateAlertRules()`，不在服务端复制预算 / 支出 / 订阅算法。
- **触发与去重**：条件从未命中变为命中才发送；持续命中不重复；固定 30 分钟冷却，阈值边缘反复横跳不会轰炸；恢复未命中后重新武装。首次启动且无历史状态时只建立基线，不会把旧条件一次性推送。运行态写入 `server/data/alert-patrol.json`（已被 Git 忽略），重启后恢复去重；不保存 Webhook、密钥、用户 ID 或账本明细。
- **静默策略**：高优（`severity="high"`）预警在静默时段内仍立即发送并标【高优】；普通预警在静默期只记 pending、不发送，离开静默后仍命中才发送，已恢复则丢弃不补发。静默时段可在「规矩备注与静默时段」卡片编辑（`model.setDnd`，可撤销）。**S7.1 每日定时简报仍不读取 DND**，避免改动已验收的日报调度。
- **发送失败**：不更新 lastSentAt，错误脱敏后按有限退避重试；认证 / 配置类错误不紧密重试。巡检只读 state，不写账本、不写 `chat.messages`、不推进 revision、不写 `push-schedule.json`。
- **接口**：`GET /api/alerts/patrol`（脱敏状态）、`PUT /api/alerts/patrol`（只接受 `{enabled}`，未配置飞书开启返回 503）、`POST /api/alerts/patrol/run-now`、`POST /api/alerts/patrol/reset-dedupe`（后两者必须 `confirm: true`）。所有响应不含 Webhook / secret / Authorization / 绝对路径。
- **前端**：同一张规矩卡片内新增「S7.8 · 飞书自动巡检」区域——开关、5 分钟 / 30 分钟说明、最近巡检 / 发送 / 错误与待发送数、「立即巡检并推送（会真实发送飞书）」「重置巡检状态」（二次确认）。S7.7 的「手动检查可触发条件」仍只做本地检查、不发飞书。
- **S7.8.1 修复**：服务端静默判定改用本机本地时间（`localClock`），与页面设置的北京时间一致，不再误用 ISO 的 UTC 片段；「立即巡检并推送」在 HTTP 200 但 `ok:false` 时按业务失败展示后端错误，不再显示绿色成功。运行文件中的时间戳仍为 ISO。
- **S7.8.2 修复**：巡检间隔与冷却可配置（1–1440 整数分钟，默认 5 / 30，保存到 `alert-patrol.json`，只传 `{enabled}` 不会覆盖）；手动检查结果支持「收起 / 展开结果」（仅前端内存，含 `aria-expanded`）；飞书 19001 / 19021 与 HTTP 401/403 归类为 `config` 并提示「飞书 Webhook 或签名配置无效」，不再显示 network；手动「立即巡检」可绕过失败退避立即重试，但仍受冷却限制；巡检时间按浏览器本地时区显示为 `YYYY-MM-DD HH:mm`。
- **S7.8.3 开关**：新增运行级 `repeatWhileMatched`（默认关闭）。关闭时仍是「仅新命中提醒」；开启后持续命中且距上次成功发送超过冷却分钟数会自动再次发送。冷却按每条规矩的 `lastSentAt` 计算，失败仍不更新；自动 tick 仍受失败退避，手动 run-now 可绕退避但不可绕冷却。静默期内普通预警只保留一个 pending，高优仍立即发送；配置保存在 `alert-patrol.json`，页面「持续命中时按冷却重复提醒」复选框可开启。
- **S7.8.4 修复**：自动 tick 对本轮第一次发现的规矩（含 `resetDedupe` 后）始终只建立基线，即使开启 `repeatWhileMatched` 也不会在基线轮发送；基线时就命中的规则从 `baselineAt` 开始计算冷却，基线后先恢复未命中再穿越则按新事件处理，不受 `baselineAt` 长期压制。手动 run-now 不受基线限制，但仍受成功冷却、DND 与失败退避约束。
- **S7.8.5 提示**：自动巡检已开启且飞书已配置时，新增并识别为「可触发」的规矩会在规矩表单下方、规矩列表上方显示一次性提示「新规则会在下一次自动巡检时建立基线；若想立即验证，可点击下方‘立即巡检并推送’。」；开启重复提醒时追加「持续命中重复提醒开启时，达到冷却后也会自动提醒。」提示仅内存保存，只有「知道了」关闭入口，不新增接口、不调用 resetDedupe、不自动发送，刷新后不恢复。S7.8.5.1 将提示从自动巡检卡片内移到规则录入区下方，规则多或手动检查结果展开时也能在新增后立即看到。
- **重启**：新增 `server/alert-patrol.js`，`server/index.js`、`js/*`、`css/styles.css` 均变更，需重启 `node server/index.js` 并 Ctrl+F5。

## 7.14 传令鸟排版、月预算编辑与界面去版本号

- **本月生活费预算可编辑**：状态页 HP 进度条下方新增「修改本月生活费预算」折叠表单（`#budgetForm` / `#budgetAmount` / `#budgetSaveBtn`，`inputmode="decimal"`）。`model.setMonthlyBudget` 复用 `centsFromYuan`，只接受大于 0、最多两位小数、上限 1,000,000 元的金额；相同金额返回 `unchanged`；保存后立即刷新 HP、本月剩余、简报与预警评估派生数据，并可通过 `budget-change` 单步撤销恢复原预算。只改当前单一 `monthlyBudgetCents`，不新增历史月份预算表。
- **传令鸟响应式排版**：最外层增加 `messenger-grid` 修饰类，宽屏（≥1101px）按 12 栅格排布——预览 4 / 规矩卡片 8，手动推送 4 / 每日定时简报 8，微信网关整行；中屏与手机单列，所有表单、按钮可换行，390px 无横向溢出。其他页面仍使用原 `.split-grid`。
- **规矩卡片降噪**：三段说明合并为两段；不再写死「每 5 分钟」，改为「可设置巡检频率」并由服务端返回的 `intervalMinutes` 驱动；频率建议合并为一段；静默说明改为「普通预警只记 pending、高优仍立即发送；每日定时简报不读取该静默设置」，不再出现版本编号。
- **界面移除版本编号**：卡片标题改为「飞书自动巡检」「群机器人手动推送」「每日定时简报 · 飞书」；「普通对话写入前确认」「本地后端与导出」「状态同步与真实能力」去掉 `Sx` 前缀；存档页底部阶段清单改为能力描述；`CM.debug.selfCheck()` 面板的检查名称与详情不再显示 `Sx.y` 前缀；Markdown / SQL 导出文件头改为「由 CampusMate 导出功能生成」「-- CampusMate 实验性导出」（代码注释与测试编号保留）。
- **边界**：未改 `server/`、`SCHEMA_VERSION`、数据库结构、依赖、`.env`、`server/data`、QQ / 微信 / 飞书既有业务逻辑；所有现有元素 id、事件委托、`aria-label` 与接口调用保持不变。

## 7.15 巡检关闭态视觉修正与小票入口下线（S7.9.2）

- **自动巡检区**：`.patrol-block` 改为浅色半透明底 + 柔和虚线描边，错误 / 提示文字改为浅色主题可读色；关闭自动巡检只显示「自动巡检已关闭」状态徽章，并用文案说明「不会按间隔自动执行，仍可立即巡检并推送手动验证，也可以先保存频率再勾选开启」。频率输入、重复提醒、保存频率与手动巡检按钮不受 `enabled=false` 影响，只受后端可用、飞书配置与请求中状态约束。
- **小票识别入口下线**：道具账本页移除「小票模拟识别」「小票 OCR 识别」两个折叠区（`#receiptInput` / `#receiptParseBtn` / `#ocrFile` / `#ocrBtn` / `#ocrHint`）；存档设置移除能力网格的「小票 OCR」项、OCR 按钮说明与底部清单中的小票表述。保留 `parser.parseReceiptText / parseOcrResult`、`sync.receiptOcr`、`/api/ai/receipt-ocr`、历史 `source=receipt` 的来源展示与相关测试——**只是下线界面入口，没有删除 OCR 解析或后端接口**。
- **边界**：未改服务端巡检逻辑、调度、冷却、DND、飞书发送、`SCHEMA_VERSION`、数据库与依赖。

## 7.16 本机集成配置中心（S8.1）

- **网页统一填写 .env**：存档设置页新增「集成配置」区域，按模型 API、飞书机器人、QQ 机器人、微信网关四个分组填写 `campusmate/.env`；传令鸟卡片提供「配置模型 API」「配置飞书」「配置 QQ」「配置微信」入口，点击后切到存档设置并滚动高亮对应分组，不复制多份密钥表单。
- **接口**：
  - `GET /api/integrations/config`：只返回 `hasApiKey / hasWebhook / hasSecret / hasAppSecret` 等布尔值，以及 `appId / groupOpenId / baseUrl / model / enabled` 等非敏感字段；**永不返回 Webhook、Secret、API Key、AppSecret 明文**。
  - `PUT /api/integrations/config`：请求体 `{ group, values, clear }`，按分组保存；密钥留空表示保留原值，只有显式 `clear` 才清空。点击「清除」后如果直接输入新密钥，会自动取消本次清除标记；同一字段不能同时提交非空新值和 `clear`，后端会返回 400。成功返回 `{ ok: true, restartRequired: true }` 与重启说明，不自动重启进程。
  - 两个接口都经过现有 `X-CampusMate-Token` 中间件，并额外限制为 `127.0.0.1 / ::1` 回环访问。
- **白名单与校验**：只允许 10 个 key：`CAMPUSMATE_LLM_BASE_URL / CAMPUSMATE_LLM_API_KEY / CAMPUSMATE_LLM_MODEL / CAMPUSMATE_FEISHU_WEBHOOK / CAMPUSMATE_FEISHU_SECRET / CAMPUSMATE_QQ_APP_ID / CAMPUSMATE_QQ_APP_SECRET / CAMPUSMATE_QQ_GROUP_OPENID / CAMPUSMATE_WECHAT_ILINK_ENABLED / CAMPUSMATE_WECHAT_ILINK_BASE_URL`；不能改 `HOST / PORT / LOCAL_TOKEN / DATA_DIR`。`CAMPUSMATE_VISION_MODEL` 仍可通过 `.env` 手动配置，用于后端 OCR 兼容接口，但网页集成配置中心不展示、也不接受通过接口写入。URL 必须合法，飞书 Webhook 必须 https 且域名属于飞书 / Lark 官方域名，http 只允许 `127.0.0.1 / localhost`；布尔值只接受 `1/0/true/false`；所有值禁止换行符，任一字段非法返回 400 且本次不写文件。
- **写入方式**：保留原注释、空行、未知 key 与顺序，存在则更新、不存在则追加；临时文件 + rename 原子替换，Windows 下 `EPERM/EBUSY/EACCES` 有限重试。只管理 `campusmate/.env`，不修改上级目录 `.env`。
- **前端边界**：密钥使用 `password` 输入框且不预填明文；保存中禁用按钮显示「保存中…」；失败展示服务端中文错误且不清空非密钥字段；后端不可用或 `file://` 静态打开时只显示「需启动本机 Node 服务后才能写入 .env」，不会写 localStorage 冒充已保存。配置不会进入前端 state、localStorage、sessionStorage、SQLite、导出文件或聊天消息。
- **平台引导**：飞书自定义机器人、QQ 机器人、DeepSeek API 文档与 API Keys 均提供 `target="_blank" rel="noopener noreferrer"` 官方链接；微信仅说明实验开关与服务地址，扫码 / 配对 / `context_token` 仍由现有微信网关页面管理。
- **生效方式**：保存后本机 Node 进程仍使用旧配置，需要在 Node 终端 `Ctrl+C` 后重新运行 `node server/index.js`；重启后再用现有测试推送验证。网页配置仅本机自部署可用，不支持公网多租户配置。

## 8. 普通对话确认与滚动（S6.1）

- `schemaVersion=6` 新增 `preferences.confirmChatWrites`（默认 `true`）。确认策略集中在 `model.confirmPolicy()`：
  - `confirmOptionalWrites=false`：NOW、日记、长期规矩、早报、普通对话都直接写入（仍可撤销）。
  - `confirmOptionalWrites=true` 且 `confirmChatWrites=false`：只跳过普通对话确认，其他非账务写入照常确认。
  - 大模型记账建议、自然语言记账、小票、删除、导入覆盖、恢复备份、订阅入账：**永远强制确认**，不受聊天开关影响。
- 对话确认卡可勾选「以后普通对话直接写入，不再逐次确认；可在存档设置重新开启」；点取消不会修改偏好。
- 存档设置页有独立开关「普通对话写入前确认」。
- 聊天窗口在发送 / 写入 / 早报落库 / 收到回答后自动滚到底部；切回「冒险日记」定位最新消息；用户上滑查看历史时，其他状态刷新会保持原滚动位置，不会强行拉回底部。
- AI 不可用回退本地规则问答时，复用同一套确认卡与聊天偏好。

## 9. 学习规则

- 在自然语言记账、手动记账、小票 / OCR 确认卡中**修改分类或商户**并确认后，会沉淀一条学习规则到 `finance.learnedRules`。
- 规则只记关键词（2–12 字），不记金额、日期、订单号或长整句；纯数字、超长文本、重复关键词会被拒绝。
- `parser` 解析时优先命中启用的学习规则，其次才是内置关键词；停用或删除后自动回退。
- 取消确认、写入失败或未修改分类时不会生成规则。
- 存档页「学习规则」列表支持停用 / 启用（可撤销）和删除（二次确认 + 单步撤销），并显示命中次数。

## 10. 运行自动化测试

```powershell
# 仓库根目录
node campusmate/scripts/verify-core.cjs      # 前端纯逻辑断言（405 项：v5→v6、学习规则、OCR 草稿、导出、S6.2 冲突策略、S6.3 渠道回退、S6.4 微信阶段/脱敏、S6.5 乐观锁/409/补存备份、S6.6 卡片边界、S7.1 简报纯函数与定时卡片文案、S7.2 本月口径与订阅/任务闭环、S7.3 自定义分类/补记日期/月份浏览/任务折叠/日记心情、S7.4 分类直接输入自动创建与心情候选修复、S7.4.1 日记心情候选管理、S7.5 启用规矩进入简报、S7.5.1 今日定时锁提示与解锁按钮、S7.5.2 表单开启状态校验、S7.6 预警解析白名单与评估、S7.7 统一规矩识别结果 / 迁移 / 手动检查、S7.8 静默时段编辑与自动巡检区域、S8.1 集成配置渲染与降级提示、S8.1.1 清除密钥与输入新值冲突处理、S8.2 移除网页视觉模型配置项、S8.3 GitHub 源码 / ZIP / 部署说明入口）
node campusmate/scripts/verify-server.cjs    # 后端接口断言（340 项：临时端口 + 临时数据库 + mock fetch + schemaVersion + QQ 出站 + 微信 iLink mock 网关 + revision 409 + 受限模型问答 + 原子写入重试 + 写意图拦截 + S7.1 定时调度/退避/去重/run-now + S7.3 微信本月口径 + S7.5 服务端简报规矩 + S7.5.1 今日调度锁重置接口 + S7.5.2 holdDate 校准 + S7.6 预警解析白名单与错误码 + S7.7 旧 alertRules 迁移 + S7.8 自动巡检边沿/冷却/静默/持久化/接口确认 + S8.1 集成配置脱敏/白名单/原子写入/回环限制、S8.1.1 同一字段新值 + clear 冲突校验、S8.2 visionModel 非白名单拒绝）
```

两组测试都不会访问真实模型、OCR、群机器人或微信 iLink，不消耗任何额度；`verify-server.cjs` 启动前会清空真实 LLM / Webhook / QQ / 微信环境变量。结束后自动关闭临时端口、长轮询定时器并删除临时数据目录。

浏览器侧：

```js
CM.debug.selfCheck()   // 控制台执行，返回全部 44 项检查与通过状态
```

## 11. 演示路径（本地完整闭环）

1. `node server/index.js`，打开 `http://127.0.0.1:4180/`，存档页确认显示「SQLite 同步」。
2. 小票 OCR 网页入口已下线：历史 `receipt` 来源账目仍在账本展示，但不能从网页新增。`/api/ai/receipt-ocr` 仅保留后端兼容与自动化测试，不作为普通用户功能引导。
3. 打开「存档设置」→ 学习规则列表出现刚修正的规则；停用后再次输入同一商户，分类回退内置关键词。
4. 「传令鸟」→ 选择「飞书」或「QQ」→ 发送测试消息 / 推送今日摘要，页面显示成功或后端返回的具体失败原因（本地账目不受影响）。
5. 重启 `node server/index.js`，刷新页面，数据从 SQLite 恢复。
6. S6.1：在「冒险日记」发送一句普通问答 → 确认卡勾选「以后普通对话直接写入」→ 再次发送应直接写入并滚到底部；存档设置可重新开启确认。
7. S6.2：先把后端存档改旧（或停掉后端后再启动旧版本），刷新页面应出现「未解决的同步冲突」，本地存档不被覆盖；点「保留本地并上传」后状态变为「已同步」。
8. S6.2：把 `PUT /api/state` 模拟为 400，点「立即保存到后端」应显示「后端版本或存档校验失败」与「立即重试」，并提示重启后端。覆盖前备份可在存档页一键恢复。
9. S6.3：旧浏览器若保存过 `notifyChannel=wecom`，打开后推送下拉应自动回退「飞书」；选择 QQ 未配置时应看到三项环境变量提示；QQ 已配置但平台拒绝时应显示具体原因与「本地账目未受影响」。
10. S6.4：`.env` 开启 `CAMPUSMATE_WECHAT_ILINK_ENABLED=1` 后重启，传令鸟页出现「微信双向网关（实验）」卡片；扫码登录状态可查询，配对码可在微信内 `/pair`；记账文本只出草稿，发送「确认 编号」后才写入账本；解绑后旧会话不再处理消息。
11. S6.5：微信确认入账后**不要刷新**旧标签页，直接点存档页「立即保存到后端」→ 应出现「未解决的同步冲突（服务端较新）」与 409 文案，后端账本仍保留微信新账；点「保留服务端版本并刷新」后能看到新账，点「下载本地备份后刷新」会先导出 `.json`；只有二次确认「仍用本页覆盖」才会覆盖服务端。切到别的窗口再切回来（或刷新）也会自动拉取后端最新账本。
12. S6.6：配置 `CAMPUSMATE_LLM_*` 后，在微信里发「我今天是不是花太多了？」应收到引用服务端摘要的简短回答；发「帮我记一下今天下午奶茶十二块」应只得到草稿与「确认 编号」提示，确认后才入账；发「帮我把明天的任务都删了」应回复「目前微信只支持查询和记账草稿确认」；临时断开模型或清空 Key 后同一句话应回退本地帮助且不重复回复。
13. S7.1：配置飞书 Webhook 后重启 → 传令鸟页定时卡片显示「飞书 已配置」→ 时间设为当前时间后 2 分钟 → 勾选开启并保存 → 等到点收到「CampusMate · 每日冒险简报」（本月剩余预算、今日支出、临期订阅、任务、学习）→ 重启 `node server/index.js` 确认当天不重复发送 → 点「立即发送今日简报」确认手动补发可用且不影响当天定时去重。

## 12. 定时能力说明

「规矩备注」只保存提醒规则文本与手动启用标记，**不会自动定时执行**，也不等于任意 cron 任务；分类自动学习规则在「存档设置」。静默时段只影响本地「生成今日早报」的落库与静默标记，不拦截 S7.1 的飞书定时简报。

S7.1 新增的**飞书每日定时简报是本机 Node 调度，不是云端定时任务**：由 `node server/index.js` 进程每 30 秒检查本机时间，到点且当天尚未成功发送时执行一次。关闭终端、电脑休眠或退出服务后不会发送；错过当天时间不补发（可点「立即发送今日简报」）；当天成功后不重发。

需要稳定、与个人电脑无关的定时，可按第 0.5 节把单用户服务部署到长期运行的云服务器，并通过 SSH 隧道访问。当前不支持直接开放公网端口、公网回调或多用户云端 cron。

**不在本阶段**：QQ 定时调度（仍只有手动测试 / 摘要推送）、微信 iLink 定时主动推送、自然语言周期规则（“每周日复盘”等仍只是规则记录）、阈值实时预警。

## 13. S6.2 范围

- 只做**单用户同步安全**：避免旧后端写入失败被静默忽略，避免刷新后旧远端覆盖较新的本地存档。
- 包含：冲突决策表、覆盖前备份与恢复、有限自动重试、400 schema 错误横幅、`keepalive` 补存、服务端 `schemaVersion` 可观测。
- **不包含**：云端定时任务、多端实时字段合并、CRDT、多用户账号 / 权限体系；仍为最后写入优先。

## 14. S6.3 / S6.4 / S6.5 / S6.6 / S7.1 范围

- **S6.3**：移除企业微信真实推送，保留飞书，新增 QQ 官方机器人手动测试消息与摘要推送；包含旧 `notifyChannel=wecom` 安全回退、QQ token 缓存与错误矩阵（频控 / 额度 / 401 / 403 / 超时 / 非 2xx / 非 JSON）、前端诚实限制说明。
- **S6.4**：微信 iLink 实验性双向网关（mock 闭环）。包含二维码开始 / 状态轮询、配对码、长轮询游标、消息去重、`context_token` 缓存、只读查询、记账草稿、本人确认 / 取消状态机、解绑、运行阶段与错误分类；服务端复用 `parser` / `model` / `normalize` 写账并保留版本备份。
- **S6.5**：单用户状态乐观锁。包含 `state_meta` / JSON 外层单调 `revision`、`GET /api/state` 返回 revision、`PUT /api/state` 支持 `baseRevision` / `baseUpdatedAt`、旧 revision 返回 409（含当前 state / revision / updatedAt / 原因）、微信入账推进 revision、前端 409 后停止自动重试、冲突横幅三选项、聚焦/可见拉取最新账本、keepalive 补存携带版本并保留未保存快照；旧客户端仍兼容但响应与日志明确标记。
- **S6.6**：微信受限大模型问答与记账意图草稿。固定命令 / 只读查询 / parser 记账优先，其余自然语言才调用 `server/ai.js` 的受限 `wechatReply`；模型只能返回自然语言或 `suggestion`，suggestion 仍转成 pending 草稿并要求「确认 编号」；上下文仅为服务端派生摘要 + 内存中最近 6 轮；模型不可用 / 超时 / 非法 JSON 时回退本地规则或帮助；`context_token` 改为仅内存缓存。
- **S6.6.1**：微信网关运行数据写入稳定性。唯一临时名 + 原子 rename，`EPERM` / `EBUSY` / `EACCES` 最多 5 次重试并清理临时文件；持久化错误与 iLink 协议错误分开暴露（`storageError*`），配对码等写入失败会明确提示；不改变微信记账、模型边界与同步锁。
- **S7.1**：飞书每日定时主动推送（本机 Node 调度）。包含 `server/briefing.js` 简报纯函数（复用 `render.derive` / `briefLines` 口径，只读 state）、`server/push-scheduler.js`（30 秒 tick、当天去重、1/5/15/30/60 分钟退避、当天最多 5 次、认证/配置类错误当天停试、临时文件 + rename 持久化到 `server/data/push-schedule.json`）、`GET/PUT /api/notify/schedule` 与 `POST /api/notify/schedule/run-now`、前端定时卡片（时间输入、保存、立即发送、状态与脱敏错误、插电说明）；不改 QQ / 飞书手动推送协议与微信网关逻辑。
- **不包含**：企业微信、公众号、Server酱、QQ 入站 / WebSocket / Webhook、微信群机器人、朋友圈、图片 / OCR 入站、语音消息、QQ 定时与微信定时主动推送、自然语言 cron 规则、阈值实时预警、一键公网多用户部署或公网回调；不改 SQLite 业务 schema（仍 v6）、金额整数分、XP、S6.5 乐观锁、既有记账 / 推送协议；不开放模型执行删除、任务勾选、日记、导入、恢复或整份状态覆盖。

## 15. 已知限制

1. 单用户本地优先模式，无账号体系、无多租户隔离、无一键公网域名部署、无多端字段级冲突合并；云服务器常驻需自行按第 0.5 节通过 SSH 隧道运维。
2. 学习规则只按关键词包含匹配，不做分词、模糊匹配或上下文推断。
3. OCR 依赖视觉模型质量；低质图片可能只识别出部分条目，需在确认卡手动补齐。
4. `node:sqlite` 在 Node 22 为实验特性；低版本自动退化为 JSON 文件存储。
5. 群机器人推送本身仍是单向触发：飞书有 S7.1 的本机每日定时（无云端调度、无补发、无投递状态机），QQ 仍只有手动测试 / 摘要推送。
6. 聊天吸底按「距底部 ≤ 24px」判定；停在历史中间时，普通状态刷新会保持原位，需要发送新消息或手动滚到底部。
7. QQ 主动消息受官方频控 / 额度 / 群主主动发言开关限制；公众号、飞书双向机器人与 Markdown 双向同步尚未实现。
8. 微信 iLink 属于实验性非官方接入：未真机验证真实字段、`context_token` 有效期与账号风控；`qrcode` 未安装时只能展示原始扫码内容；建议使用测试小号，不承诺离线主动推送。
9. S7.1 定时推送依赖本机进程持续运行：休眠、关机、退出 `node server/index.js` 或错过当天设定分钟都不会发送（无补发队列）；稳定定时需部署到长期运行的服务器。本阶段的定时推送未做真机飞书验证，自动化全部使用 mock fetch。
