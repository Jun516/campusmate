# 当前交接：S6.4 微信 iLink 实验性双向网关（mock 闭环）已完成并通过独立复验

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `campusmate/README.md`。

## 一句话状态

S1–S6.4 已完成；S6.3 已提交为 `b96214a`，S6.4 改动在提交前位于工作区。主助手复跑核心 **218/218**、后端 **164/164**，并在 390×844 与 1440×900 复跑浏览器自检 **38/38**（console error 0，无横向溢出）。

## 当前基线

- Git 父提交：`b96214a`（S6.3）；S6.4 为本轮待提交改动，未执行 `git add` / `commit`。
- 存档：单 Key `campusmate_trae_v1_state`，`schemaVersion=6`（`finance.learnedRules` + `preferences.confirmChatWrites`）；S6.4 未改 schema。
- 真实推送渠道：**飞书 / QQ**；企业微信已移除。
- 微信：S4 的 `seed.messenger.channel = wechat` 仍是本地演示态；真实双向能力只通过传令鸟页「微信双向网关（实验）」卡片，默认关闭。
- 自动化基线：
  - `node campusmate/scripts/verify-core.cjs` → **218/218 PASS**
  - `node campusmate/scripts/verify-server.cjs` → **164/164 PASS**（临时端口、临时数据库、mock fetch；启动前清空真实 LLM / Webhook / QQ / 微信环境变量）
  - 浏览器 `CM.debug.selfCheck()` → **38/38 PASS**（390×844 与 1440×900，console error 0）
- 更新后端代码后必须重启 `node server/index.js`；4180 被旧进程占用时先 `Get-NetTCPConnection -LocalPort 4180` 查 PID 并 `Stop-Process`，再启动。

## S6.4 已实现内容（待提交）

1. **新增模块**
   - `server/wechat-ilink.js`：`get_bot_qrcode`、`get_qrcode_status`、`getupdates`（`get_updates_buf` 游标）、`sendmessage`（依赖 `context_token`）；字段归一化与错误分类集中在此。
   - `server/wechat-gateway.js`：配对码、白名单、消息去重、游标、`context_token` 缓存、会话生命周期、长轮询退避、运行数据持久化。
   - `server/wechat-commands.js`：命令解析、只读查询、记账草稿、确认/取消状态机（纯函数）。
2. **配置**：`CAMPUSMATE_WECHAT_ILINK_ENABLED`（默认 false）、`CAMPUSMATE_WECHAT_ILINK_BASE_URL`、可选 `CAMPUSMATE_WECHAT_BOT_TOKEN` / `CAMPUSMATE_WECHAT_BOT_ID`；可选超时 `CAMPUSMATE_WECHAT_TIMEOUT_MS` / `CAMPUSMATE_WECHAT_POLL_TIMEOUT_MS`。
3. **本地 API**（回环 + 可选 `X-CampusMate-Token`）
   - `GET /api/wechat/status`（阶段、是否已配置、会话数、草稿数、错误类别；脱敏）
   - `POST /api/wechat/qr/start`、`POST /api/wechat/qr/poll`
   - `POST /api/wechat/gateway/start`、`POST /api/wechat/gateway/stop`
   - `POST /api/wechat/pair-code`
   - `GET /api/wechat/sessions`、`DELETE /api/wechat/sessions/:id`
   - `GET /api/health` 增加 `wechat: { enabled, configured, phase, pairedSessions, drafts, errorKind }`。
4. **运行数据**：`server/data/wechat-gateway.json`（已被 `.gitignore` 忽略）保存 botToken、ilinkBotId、游标、配对码、已绑定会话、`context_token`、去重集合与待确认草稿；不写前端 localStorage 主存档，不进入 Markdown/SQLite 业务导出。
5. **微信内行为**
   - `/pair 配对码`：10 分钟有效、一次性；错误 / 过期 / 重复使用均拒绝。
   - 余额、今日支出、本月支出：只读查询，不写账。
   - 「晚饭 18」：只生成 4 位编号草稿（15 分钟有效、绑定微信用户），不直接落账。
   - `确认 编号`：仅本人、未过期、未重复确认才写入 `ledger`，`source=wechat`、金额整数分；重复确认幂等。
   - `取消 编号`：取消草稿，不写账；重复取消幂等。
   - 其他消息：只返回帮助，不调用危险写操作。
   - 未配对消息只回复配对提示，不进入问答、解析或记账；`context_token` 只在配对成功后缓存。
6. **服务端记账**：`server/shared.js` 额外加载 `model.js` / `render.js`；读取 store 当前状态 → `parser.parseNl()`（含学习规则）→ `model.addLedger()` → `storage.normalize()` → 覆盖前版本备份（SQLite `state_versions` / JSON backups）。**不调用整份 `PUT /api/state` 覆盖**。
7. **失败处理**：二维码 / 长轮询 / 发送的超时、5xx、401/403、频控、非 JSON、业务码非 0 均分类；长轮询有限退避（2s / 5s / 10s / 30s），401/403 停止并标记会话失效；错误文案不含 botToken、Authorization、二维码敏感参数或绝对路径。
8. **前端**：传令鸟页新增「微信双向网关（实验）」卡片，展示运行阶段、配对码、二维码（本地 `qrcode` 生成）、扫码状态、会话脱敏标识与解绑；明确标注仅本机、实验性、非企业微信/公众号、依赖 `context_token`、建议测试小号。390px 无横向溢出。
9. **依赖**：新增唯一可选依赖 `qrcode`（`campusmate/package.json` / `package-lock.json`）；未安装时退化为展示原始扫码内容 + 手动 botToken 说明，不引用外部二维码 API。

## 修改文件清单（S6.4）

- 新增：`campusmate/server/wechat-ilink.js`、`campusmate/server/wechat-gateway.js`、`campusmate/server/wechat-commands.js`、`campusmate/package.json`、`campusmate/package-lock.json`
- 修改：`campusmate/server/{config,index,shared}.js`、`campusmate/js/{seed,sync,render,app}.js`、`campusmate/css/styles.css`、`campusmate/scripts/{verify-core,verify-server}.cjs`、`campusmate/.env.example`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 截图：`campusmate/screenshots/s6.4-wechat-gateway-390.png`、`s6.4-wechat-gateway-1440.png`、`s6.4-wechat-enabled-390.png`
- 未改：`js/storage.js` 主体结构、`js/model.js` 既有规则、`js/parser.js` 既有规则、SQLite schema、同步冲突策略、飞书/QQ 出站逻辑、`reference/`。

## mock 与真机边界

- 自动化全部使用注入 `mock fetch` 与假时钟：扫码状态、配对、游标、重复消息 ID、草稿确认/取消/过期/他人确认、解绑、发送失败矩阵、有限退避、健康检查脱敏。
- **未做**真实微信扫码、真实 iLink 请求、真实收发消息、真实 `context_token` 有效性验证。
- 启用态截图由本地 mock 数据驱动；真实凭证效果需用户本机补充。

## 真机还缺什么

1. 可扫码的微信测试号（建议小号，不要主号高频测试）。
2. 真实 iLink 响应字段核对：`qrcode_img_content`、`bot_token`、`ilink_bot_id`、`get_updates_buf`、`item_list[].text_item.text`、`from_user_id`、`context_token`、`sendmessage` 的 `msg` 外层结构。
3. `context_token` 实际有效期与失效后的回包形态。
4. 频控阈值、主动消息限制、账号风控与封禁表现。
5. 微信客户端实际展示效果（消息分段、长度限制、扫码确认流程）。
- 协议差异集中在 `server/wechat-ilink.js` 的 `normalize*` 与 `classifyFailure`；字段变化只改这里。

## 明确不做（S6.4 边界）

- 不接入企业微信、公众号、Server酱、QQ 入站 / WebSocket / Webhook、微信群机器人。
- 不做云端部署、公网回调、朋友圈、图片 / OCR 入站、语音消息、定时主动推送。
- 不复制 Miniclaw 的代码、依赖、Pi Agent、多渠道账号体系或数据库结构；CampusMate 内为重新实现。
- 不改 SQLite schema、同步冲突策略、记账 / XP / OCR / 导入导出核心规则。

## 数据与安全红线（继续遵守）

- 金额一律整数分；日期 ISO；派生值不落库；XP 首次发放且 `xpGranted` 去重。
- 所有账务写入、删除、订阅确认/忽略、导入覆盖、恢复备份仍强制确认；微信记账必须先草稿后本人确认。
- 健康检查、状态接口与前端只返回脱敏状态；不返回 botToken、`context_token`、原始微信用户 ID、二维码敏感参数、完整 Authorization 或服务器绝对路径。
- `server/data/`、`server/out/`、`.env`、`*.sqlite3`、`node_modules/` 均不提交 Git。
- 自动化测试 mock 外部 `fetch`，不得真实消耗模型额度、向真实群发送消息或连接真实微信。
- 不执行 `git add -A`、`git push --force`、`reset --hard`、删分支或 `--no-verify`。

## 常用命令

```powershell
# 前端核心逻辑（218 项）
node campusmate/scripts/verify-core.cjs

# 后端接口（164 项，mock fetch + 假时钟）
node campusmate/scripts/verify-server.cjs

# 启动完整本地服务（SQLite 同步 + AI/OCR/飞书/QQ + 微信网关开关）
cd campusmate
node server/index.js
# http://127.0.0.1:4180/
```

浏览器自检：打开页面后在控制台执行 `CM.debug.selfCheck()`；移动端使用 390×844 视口验证。

## 仍需用户手动完成

1. 复制 `.env.example` → `.env`，按需填写 LLM / Vision / 飞书 / QQ；需要微信网关时设 `CAMPUSMATE_WECHAT_ILINK_ENABLED=1`，需要二维码图片则先 `cd campusmate && npm install`。
2. 重启 `node server/index.js`，按 `README.md` 第 7.2 节完成真实扫码、配对与「草稿 → 确认入账」验收。
3. 验证解绑后旧会话不再处理消息；确认重复确认 / 取消 / 过期不产生第二笔账。
4. 核对提交树：不应包含 `.env`、`server/data/`、`server/out/`、`node_modules/`、`*.sqlite3` 与临时图片。
5. S6.4 自动化与截图均为 mock；真实 iLink 效果需以用户本机截图补充。

## 建议下一步（非本轮承诺）

- 用微信测试小号完成一次真实扫码与 `/pair`，记录真实字段差异并回填 `server/wechat-ilink.js` 与本文档。
- 赛后 Backlog：云端部署、公网回调、多用户账号、真正的定时任务、QQ 入站、Markdown 双向同步。

## 已知延后项

撤销栈刷新失效；订阅确认后不顺延扣费日；静默时段不能 UI 编辑；任务无 `doneAt`；390px 触控热区偏小；toast 可能短暂遮挡；NOW/日记重渲染会丢失未保存草稿；状态同步为整体覆盖而非字段合并；学习规则只做关键词包含匹配；QQ 仅单向出站且主动消息受频控/额度限制；微信网关仅 mock 闭环、未真机验证。
