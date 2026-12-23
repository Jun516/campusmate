# 当前交接：S6.5 单用户状态乐观锁（revision + 409）已完成，等待复验提交

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `campusmate/README.md`。

## 一句话状态

S1–S6.5 已完成；S6.3 已提交为 `b96214a`，S6.4 与 S6.5 改动都在提交前的工作区。主助手复跑核心 **231/231**、后端 **183/183**，并在 390×844 与 1440×900 复跑浏览器自检 **39/39**（无 page/script error，无横向溢出）。

## 当前基线

- Git 父提交：`b96214a`（S6.3）；S6.4 + S6.5 为本轮待提交改动，未执行 `git add` / `commit`。
- 存档：单 Key `campusmate_trae_v1_state`，`schemaVersion=6`（`finance.learnedRules` + `preferences.confirmChatWrites`）；S6.4 / S6.5 均未改业务 schema。
- 并发控制：服务端单调 `revision`（SQLite `state_meta` 表 / JSON 外层），`PUT /api/state` 走 `baseRevision` 乐观锁，旧 revision 返回 **409**。
- 真实推送渠道：**飞书 / QQ**；企业微信已移除。
- 微信：S4 的 `seed.messenger.channel = wechat` 仍是本地演示态；真实双向能力只通过传令鸟页「微信双向网关（实验）」卡片，默认关闭。
- 自动化基线：
  - `node campusmate/scripts/verify-core.cjs` → **231/231 PASS**
  - `node campusmate/scripts/verify-server.cjs` → **183/183 PASS**（临时端口、临时数据库、mock fetch；启动前清空真实 LLM / Webhook / QQ / 微信环境变量）
  - 浏览器 `CM.debug.selfCheck()` → **39/39 PASS**（390×844 与 1440×900，无 page/script error）
- 更新后端代码后必须重启 `node server/index.js`；启动旧进程会让 `GET /api/state` 不返回 `revision`，前端会退化为兼容模式（仍能写入，但没有 409 保护）。4180 被旧进程占用时先 `Get-NetTCPConnection -LocalPort 4180` 查 PID 并 `Stop-Process`，再启动。

## S6.5 已实现内容（待提交）

1. **问题复现**：微信「晚饭 80」确认入账后，旧浏览器标签页的静默 `PUT /api/state`（防抖保存 + `pagehide` keepalive 补存）用旧 localStorage 整份覆盖服务端，SQLite 账本从微信新状态回退到旧的 13 笔。
2. **服务端 revision**：`server/store.js` 新增单调 `revision`，SQLite 用独立 `state_meta(id, revision, updated_at)`，文件模式写在 `state.json` 外层；不提升业务 schema。旧库首次读取用 `state_versions` 计数推断初始 revision。`write(state, text, savedAt, expected)` 支持按 `revision` / `updatedAt` 条件写入。
3. **接口**：`GET /api/state` 返回 `revision`；`/api/health.storage.revision` 可观测；`PUT /api/state` 支持 `baseRevision` / `baseUpdatedAt` / `force`。旧 revision → 409，响应含 `conflict`、`reason`、当前 `revision`、`updatedAt`、服务端 `state` 与中文原因；`force` 必须带版本，且基于最新 revision 才生效。
4. **旧客户端兼容**：不带任何版本信息仍允许写入，但响应 `legacyWrite: true` + `note`、响应头 `X-CampusMate-Legacy-Write: 1`，服务端 `console.warn` 记录；日志与响应都明确这是兼容模式。
5. **微信入账推进 revision**：`wechat-gateway.js` 的 `handleConfirm` 用读到的 revision 条件写入，成功即推进 revision 并记录到草稿；条件冲突时不消耗草稿、不产生账目，提示重新确认。
6. **前端乐观锁**：`sync.js` 记录 `remoteRevision`，保存带 `baseRevision`；409 归为 `conflict` 且不重试；冲突未解决时 `queueSave` / `saveRemote` / `retryNow` 一律不 PUT。新增 `getConflict` / `refreshRemote` / `forceOverwrite` / `acceptRemote`。
7. **冲突横幅**：文案“服务端较新”，四个动作：保留服务端版本并刷新、下载本地备份后刷新（导出 JSON 并写覆盖前备份）、仍用本页覆盖（二次确认，基于最新 revision）、稍后处理。旧的非 revision 冲突仍保留“保留本地并上传 / 仍载入后端存档”。
8. **可见性与聚焦**：`visibilitychange`（可见）、`focus`、微信网关操作成功后调用 `refreshFromServer()`；无 pending 写则拉取并载入较新账本（先备份），有 pending 写进入冲突决策，本地较新只提示不自动上传。
9. **补存安全**：keepalive 补存带 `baseRevision`；非 2xx（含 409）不标记成功，把快照写入 `campusmate_trae_v1_unflushed_snapshot` 并记录冲突。
10. **自检**：新增「S6.5 乐观锁与冲突处理」，浏览器自检 38 → 39 项。

## 修改文件清单（S6.5）

- 修改：`campusmate/server/store.js`、`campusmate/server/index.js`、`campusmate/server/wechat-gateway.js`、`campusmate/js/sync.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 新增截图：`campusmate/screenshots/s6.5-conflict-390.png`、`campusmate/screenshots/s6.5-conflict-1440.png`
- 未改：`.env`、QQ / 飞书推送、微信 iLink 协议适配（`server/wechat-ilink.js`、`server/wechat-commands.js`）、业务 state schema、金额 / 分类 / XP / OCR / 导出行规则、`scripts/qq-listen-openid.cjs`（独立辅助脚本，未纳入本次改动）。

## S6.5 测试结果

- 服务端 **183/183**：初始 `revision=0`、GET 返回 revision、草稿不推进 / 确认推进 revision、旧 revision PUT 409 且微信账目不丢、最新 revision PUT 成功、重复确认不重复入账不推进、`baseUpdatedAt` 冲突、旧客户端兼容标记、`force` 缺版本 400、`force` 成功。
- 核心 **231/231**：409 分类、冲突 API、保存带 `baseRevision`、409 不重试、冲突期间定时保存不发 PUT、pending 分歧、强制覆盖、keepalive 409 不假装成功、未保存快照、接受服务端版本。
- 浏览器 **39/39**（390×844 / 1440×900）：通过“服务端先推进 revision → 页面点『立即保存到后端』”触发真实 409，横幅与 4 个按钮可见、无横向溢出。唯一 console 记录是浏览器对 409 响应的网络日志，不是脚本异常。
- 截图：`screenshots/s6.5-conflict-390.png`、`screenshots/s6.5-conflict-1440.png`。

## S6.5 仍存在的限制

1. revision 只在单机单进程内可靠；多实例共写同一 SQLite 文件不在支持范围。
2. 旧客户端兼容写入仍可能覆盖新状态，只能通过响应头、`legacyWrite` 与服务端日志暴露，无法强制升级。
3. 冲突处理仍是整份选择，不做字段级自动合并；强制覆盖后若服务端再次推进，会再次 409 要求确认。
4. keepalive 补存响应体不一定可读，此时冲突记录只有 revision + 本地快照，不含完整服务端 state；下次聚焦/刷新补齐。

## S6.4 已实现内容（上一轮，仍待提交）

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
- 不改 SQLite 业务 schema（S6.5 只新增 `state_meta` 版本表）、不改记账 / XP / OCR / 导入导出核心规则。

## 数据与安全红线（继续遵守）

- 金额一律整数分；日期 ISO；派生值不落库；XP 首次发放且 `xpGranted` 去重。
- 所有账务写入、删除、订阅确认/忽略、导入覆盖、恢复备份仍强制确认；微信记账必须先草稿后本人确认。
- 健康检查、状态接口与前端只返回脱敏状态；不返回 botToken、`context_token`、原始微信用户 ID、二维码敏感参数、完整 Authorization 或服务器绝对路径。
- `server/data/`、`server/out/`、`.env`、`*.sqlite3`、`node_modules/` 均不提交 Git。
- 自动化测试 mock 外部 `fetch`，不得真实消耗模型额度、向真实群发送消息或连接真实微信。
- 不执行 `git add -A`、`git push --force`、`reset --hard`、删分支或 `--no-verify`。

## 常用命令

```powershell
# 前端核心逻辑（231 项）
node campusmate/scripts/verify-core.cjs

# 后端接口（183 项，mock fetch + 假时钟）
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
5. S6.4 / S6.5 自动化与截图均为 mock；真实 iLink 效果需以用户本机截图补充。
6. S6.5：用真实数据复验“微信确认入账 → 旧标签页点『立即保存到后端』”，应看到 409 冲突横幅且微信账目不丢；然后分别验证三个动作（保留服务端 / 下载备份 / 二次确认覆盖）。

## 建议下一步（非本轮承诺）

- 用微信测试小号完成一次真实扫码与 `/pair`，记录真实字段差异并回填 `server/wechat-ilink.js` 与本文档。
- 赛后 Backlog：云端部署、公网回调、多用户账号、真正的定时任务、QQ 入站、Markdown 双向同步。

## 已知延后项

撤销栈刷新失效；订阅确认后不顺延扣费日；静默时段不能 UI 编辑；任务无 `doneAt`；390px 触控热区偏小；toast 可能短暂遮挡；NOW/日记重渲染会丢失未保存草稿；状态同步为整体覆盖而非字段合并（S6.5 只保证不静默覆盖，不做字段级合并）；学习规则只做关键词包含匹配；QQ 仅单向出站且主动消息受频控/额度限制；微信网关仅 mock 闭环、未真机验证；revision 仅在单机单进程内可靠，旧客户端兼容写入仍可能覆盖新状态。
