# 当前交接：S6.3 渠道调整已完成并通过独立复验

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `campusmate/README.md`。

## 一句话状态

S1–S6.3 已完成；S6.2 已提交为 `3ea0ed4`，S6.3 改动在提交前位于工作区。主助手复跑核心 211/211、后端 88/88，并在 390px 视口复跑浏览器自检 36/36（console error 0）。

## 当前基线

- Git 父提交：`3ea0ed4`（S6.2）；S6.3 为本轮待提交改动。
- 存档：单 Key `campusmate_trae_v1_state`，当前 `schemaVersion=6`（`finance.learnedRules` + `preferences.confirmChatWrites`）；S6.3 未改 schema。
- 真实推送渠道：**飞书 / QQ**；企业微信已从当前版本移除（旧 `notifyChannel=wecom` 读取时回退飞书）。
- 自动化基线：
  - `node campusmate/scripts/verify-core.cjs` → **211/211 PASS**
  - `node campusmate/scripts/verify-server.cjs` → **88/88 PASS**（临时端口、临时数据库、mock `fetch`；启动前清空真实 LLM / Webhook / QQ 环境变量）
  - 浏览器 `CM.debug.selfCheck()` → **36/36 PASS**（1440×900 与 390×844，console error 0，无横向溢出）
- 纯静态仍可通过 `file://` 或 `python -m http.server 4173` 运行；后端是增强，不是硬依赖。
- 更新后端代码后必须重启 `node server/index.js`；4180 被旧进程占用时先 `Get-NetTCPConnection -LocalPort 4180` 查 PID 并 `Stop-Process`，再启动。

## S6 已实现内容

1. **配置与密钥**：`.env.example` 覆盖 LLM / Vision / 飞书 / QQ / Token / 数据目录；`GET /api/health` 只返回各能力 `configured` 布尔值、存储模式与数据目录名。
2. **SQLite 状态**：`GET/PUT /api/state`，仅回环访问；服务端复用前端 `normalize()` 并硬校验必填字段与版本；每次覆盖前保留上一版，最多 10 版（`state_versions` 或 `server/data/backups/`）。
3. **前端同步**：启动探测 health/state → 有远端则加载、远端为空则上传当前存档、后端不可用保持 localStorage 并显示「本地模式」；保存失败提示但不丢本地数据；存档页提供「立即保存到后端」。
4. **大模型代理**：`POST /api/ai/chat`；未配置/超时/上游非 2xx/非法 JSON/网络失败统一 `fallback: true`；模型建议金额转整数分后进入确认卡。
5. **小票 OCR**：`POST /api/ai/receipt-ocr`；仅 PNG/JPEG/WEBP Data URL、解码 ≤ 4MB、Body ≤ 8MB；结果经 `parseOcrResult()` 校验，确认卡可改条目/金额/分类，来源仍为 `receipt`；图片不落盘。
6. **群机器人**：`POST /api/notify/test`、`POST /api/notify/briefing`；飞书测试消息用文本、摘要用 Markdown 卡片（可选 timestamp+secret 签名）；QQ 使用官方 access token + 群文本消息；标题含 CampusMate；未配置 503，上游失败 502 且不回显 Webhook / 凭证。
7. **学习规则**：确认时修正分类/商户 → `finance.learnedRules`；parser 优先命中启用规则，停用/删除回退内置关键词；取消确认/写入失败不学习；存档页可启停（可撤销）、删除（二次确认 + 撤销）。

## S6.1 已实现内容

1. **聊天确认拆分**：`schemaVersion` v6，新增 `preferences.confirmChatWrites`（默认 true）；对话确认卡可勾选「以后普通对话直接写入」，取消不改偏好；存档页新增「普通对话写入前确认」独立开关。
2. **确认策略集中**：`model.confirmPolicy(state, kind)` 为唯一事实来源；账务/删除/导入/恢复/订阅永远 `mandatory`，非账务受 `confirmOptionalWrites`，聊天额外受 `confirmChatWrites`；AI 回退本地问答复用同一偏好。
3. **聊天滚动**：渲染前记录 `scrollTop/scrollHeight/是否接近底部`，渲染后恢复；只有刚发送/刚写入或原本接近底部才吸底；切回冒险日记定位最新消息。
4. **传令鸟文案**：长期规矩区明确「这里保存的是提醒规则文本，不会自动定时执行；当前群推送需手动点击按钮」，示例改为「每周日复盘本周支出（仅记录规则）」，S6 卡片保持「单向 · 手动触发」。
5. **测试**：核心 170、后端 58、浏览器 31；新增 5 张 S6.1 截图。自检「聊天吸底与滚动保持」使用 16 条临时长对话夹具（可滚动 > 200px），`finally` 中还原原 messages 并重新渲染，不写 localStorage、不影响导出；产品 nearBottom 吸底策略保持不变。

## S6.2 已实现内容（待提交）

1. **冲突决策**：`js/sync.js` 纯函数 `decideConflict()`；本地较新不自动上传/覆盖，远端较新且内容不同才备份后载入；时间非法、同时间不同内容进入人工选择；同时间 schema 不同且内容一致按同内容迁移并回写升级。
2. **远端时间口径**：优先使用远端 `state.updatedAt`（业务时间），缺失时才回退 `/api/state` 外层 `updatedAt`，避免「旧内容刚写入」被误判为更新。
3. **状态机与重试**：`idle / saving / saved / error / schema-rejected`；网络/超时/5xx/429 自动有限重试（0.8s / 1.6s / 3.2s），成功后清除错误与一次性提示锁；400 schema 不重试，持续显示横幅 +「立即重试」并提示重启后端。
4. **防丢补存**：`pagehide` / `visibilitychange=hidden` 使用 `keepalive` fetch 补 PUT 一次；无法确认成功时保留「仍有未同步内容」提示。
5. **覆盖前备份**：远端覆盖与人工载入前调用 `backupOverwrite(..., "remote-overwrite")`；新增 `readOverwriteState()` 与存档页「恢复该备份」按钮，恢复前再次备份当前存档。
6. **后端版本可观测**：`GET /api/health`、`GET/PUT /api/state` 返回服务端 `schemaVersion` v6；服务端低于前端或 400 校验错误时显示「后端进程可能仍是旧版本，请在 campusmate 目录重启 node server/index.js；重启前不会用旧远端覆盖本地」。
7. **测试**：核心 194（新增 24）、后端 62（新增 4）、浏览器自检 34（新增 3）；S6.2 截图共 8 张。`verify-core.cjs` 使用 mock fetch 覆盖 400 schema、网络失败后重试成功、5xx 重试耗尽、keepalive 补存与旧远端时间戳，未访问真实模型或群机器人。
8. **错误文案复验小修**：`render.syncErrorView()` 拆分原因/建议；仅 `schema-rejected` / `schemaMismatch` 显示且只显示一次重启指引；网络、超时、429、5xx 显示「同步暂时失败（可重试）」并提示自动/立即重试，401/403 保留令牌/回环说明。核心断言 194 → 199（新增 5 项文案断言），后端 62 与自检总数 34 不变；新增 `s6.2-retryable-error-390.png`。

## S6.3 已实现内容（待提交）

1. **移除企业微信**：删除 `server/notify.js` 企微 payload / errcode / wecom 分支，删除 `server/config.js` 的 `CAMPUSMATE_WECOM_WEBHOOK` 与 `notify.wecom`，`server/index.js` 渠道校验改为 `feishu / qq`；前端推送下拉、说明、cap-grid 与 `.env.example` / `README.md` 均不再出现企微当前配置。旧 `.env` 中的 `CAMPUSMATE_WECOM_WEBHOOK` 会被忽略，可删除。
2. **旧选择安全回退**：`js/sync.js` 新增 `PUSH_CHANNEL_KEY`、`normalizePushChannel()`、`readPushChannel()`、`setPushChannel()`。读到旧 `wecom` 或未知值时返回并改写为 `feishu`，不触碰单 Key 存档、账目、任务或 `seed.messenger.channel` 的 `qq/wechat` 演示值。
3. **QQ 官方机器人出站**：`server/notify.js` 先用 `POST https://api.bot.qq.com/app/getAppAccessToken`（body `{appId, clientSecret}`）取 token，内存缓存并按 `expires_in` 提前 120s 刷新；再 `POST https://api.bot.qq.com/v2/groups/{group_openid}/messages`，头 `Authorization: QQBot <access_token>`，body `{msg_type:0, content}`。AppSecret 只存服务端。
4. **QQ 错误矩阵**：未配置 503（列出三项环境变量）；token HTTP 401 / 业务码 / 非 JSON / 超时 / 网络失败；消息非 2xx、200 业务码非 0、401/403、频控、主动消息额度/群主未开启主动发言。消息失败响应统一解析 JSON，错误码按 `err_code` → `code` → `errcode` 兼容读取；HTTP 429 与非 2xx 尽量解析 QQ 错误体；分类优先依据 HTTP 状态与错误码，message 正则仅兜底。只有 HTTP 成功且无非 0 业务错误码才返回 `ok/delivered`。全部返回中文原因，频控与额度错误不自动重试、不提示「重启 node」，并标注「本地账目未受影响」。成功响应不回显 token / AppSecret / 接口地址。
5. **前端诚实说明**：真实渠道只显示「飞书 / QQ」；QQ 未配置显示 `CAMPUSMATE_QQ_APP_ID` / `CAMPUSMATE_QQ_APP_SECRET` / `CAMPUSMATE_QQ_GROUP_OPENID` 与重启步骤；QQ 已配置时说明主动消息受频控/额度限制，不承诺稳定每日推送；微信仅保留传令鸟演示态并标注「双向微信网关计划在下一阶段 S6.4 接入」。
6. **测试**：核心 199 → 211（+12 渠道回退与文案）；后端 62 → 88（+26 QQ 出站 / err_code 兼容 / 错误矩阵 / 企微移除 / 健康检查脱敏 / 飞书摘要）；浏览器自检 34 → 36（+2 渠道回退与下拉、QQ 文案）。新增 4 张 S6.3 截图。
7. **修改文件清单**：`campusmate/server/{notify,config,index}.js`、`campusmate/js/{sync,app,render}.js`、`campusmate/scripts/{verify-core,verify-server}.cjs`、`campusmate/.env.example`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`、4 张 `screenshots/s6.3-*.png`。未改 `js/seed.js`、`js/model.js`、`js/storage.js`、SQLite schema、同步冲突策略。
8. **QQ 真机联调还缺**：真实 `CAMPUSMATE_QQ_APP_ID`、`CAMPUSMATE_QQ_APP_SECRET`、目标群 `CAMPUSMATE_QQ_GROUP_OPENID`，以及机器人已加入目标群并具备主动发言权限（或近期有用户交互）。当前环境没有任何真实 QQ 凭证。
9. **mock 与真机边界**：自动化覆盖 token 获取/缓存/刷新、消息载荷与鉴权头、401/403、频控、额度、超时、网络错误、非 JSON、未配置与健康检查脱敏，全部使用注入 `mock fetch`；**未做**真实 QQ API 请求、真实平台频控回包、真实群消息送达、真实飞书群推送。
10. **S6.4 边界**：下一阶段才做微信 iLink 扫码、长轮询、配对与双向对话；本轮不做 QQ WebSocket/Webhook 入站、@机器人回复、AI 对话、扫码绑定，不引入 QQ SDK，不新增 npm 依赖。

## 数据与安全红线（继续遵守）

- 金额一律整数分；日期 ISO；派生值不落库；XP 首次发放且 `xpGranted` 去重。
- 所有账务写入、删除、订阅确认/忽略、导入覆盖、恢复备份仍强制确认；`preferences.confirmOptionalWrites` 只影响非账务写入，`confirmChatWrites` 只影响普通对话。
- 模型/OCR 不得绕过确认卡直接调用 `addLedger()`；服务端只返回草稿。
- 健康检查与前端配置快照只返回布尔值，不返回 Key、完整 Webhook、QQ AppSecret / access token / group openid、Authorization 或服务器绝对路径。
- 自动化测试 mock 外部 `fetch`，不得真实消耗模型额度或向真实群发送消息；`verify-server.cjs` 会在启动前清空真实 LLM / Webhook / QQ 环境变量。
- 不提交 `.env`、`server/data/`、`server/out/`、`*.sqlite3`、上传临时图片和真实 Webhook / QQ 凭证。
- 不执行 `git add -A`、`git push --force`、`reset --hard`、删分支或 `--no-verify`；Git 提交由主助手复验后显式添加文件完成。
- 不实现每分钟推送、定时任务或浏览器 `setInterval` 假推送；S6 推送仍为手动单向。
- S6.2 同步红线：本地较新时不得自动用旧远端覆盖；远端覆盖前必须写 `overwrite_backup`；400 schema 错误不得无限重试；同步错误文案不得包含 API Key、完整 Webhook 或 Token；仍为单用户最后写入优先，不做字段合并/CRDT/账号系统。
- S6.3 渠道红线：真实推送只有飞书 / QQ；旧 `notifyChannel=wecom` 必须静默回退飞书且不得清空存档；QQ 频控/额度错误不得自动盲目重试、不得提示重启 Node；微信不得显示为「已可推送」。

## 常用命令

```powershell
# 前端核心逻辑（211 项）
node campusmate/scripts/verify-core.cjs

# 后端接口（88 项，mock fetch）
node campusmate/scripts/verify-server.cjs

# 启动完整本地服务（SQLite 同步 + AI/OCR/飞书/QQ 推送）
cd campusmate
node server/index.js
# http://127.0.0.1:4180/
```

浏览器自检：打开页面后在控制台执行 `CM.debug.selfCheck()`；移动端使用 390×844 视口验证。

## 仍需用户手动完成

1. 复制 `.env.example` → `.env`，填入真实 LLM / Vision / 飞书 Webhook（若开签名再填 Secret），以及 QQ 的 `CAMPUSMATE_QQ_APP_ID` / `CAMPUSMATE_QQ_APP_SECRET` / `CAMPUSMATE_QQ_GROUP_OPENID`。
2. 重启 `node server/index.js`，按 `campusmate/README.md` 第 10 节完成：真实模型问答、真实小票 OCR 入账、真实飞书/QQ 推送、重启后数据仍在。
3. S6.1 手动验收：打开对话确认卡勾选「以后普通对话直接写入」并确认 → 存档页开关应变灰/关闭；再次发送普通问答应直接写入并滚动到底部；点取消时开关不应变化。
4. S6.2 手动验收：制造一份旧远端存档后刷新，确认出现冲突横幅且本地未被覆盖 → 点「保留本地并上传」；再模拟 400，确认错误横幅与「立即重试」；确认存档页可恢复覆盖前备份。
5. S6.3 手动验收：分别选飞书 / QQ 发送测试消息；QQ 未配置时确认按钮禁用且提示三项环境变量；如 QQ 平台拒绝主动消息，确认页面显示具体原因与「本地账目未受影响」，且不提示重启 Node。
6. 核对提交树：不应包含 `.env`、`server/data/`、`server/out/`、`*.sqlite3` 与临时图片。
7. S6/S6.3 截图中 AI/OCR/推送成功态与 QQ 平台错误由本地 mock 数据生成；真实凭证效果需以用户本机截图补充。

## 建议下一步（非本轮承诺）

- 若赛事材料需要，可补一段 S6.2 录屏：旧远端刷新 → 冲突横幅 → 保留本地并上传 → 400 错误与立即重试。
- S6.4：微信 iLink 扫码 / 长轮询 / 配对 / 双向对话；在此之前不把传令鸟的微信演示态当作真实能力。
- 赛后 Backlog：多用户账号、云端部署、订阅扣费日自动顺延、真正的定时任务与「本地/云端定时自动推送」、多端实时字段合并、Markdown 双向同步、QQ 入站事件与个人微信通道。

## 已知延后项

撤销栈刷新失效；订阅确认后不顺延扣费日；静默时段不能 UI 编辑；任务无 `doneAt`；390px 触控热区偏小；toast 可能短暂遮挡；NOW/日记重渲染会丢失未保存草稿；状态同步为整体覆盖而非字段合并；学习规则只做关键词包含匹配；QQ 仅做单向出站且主动消息受官方频控/额度限制；微信双向网关尚未接入（S6.4）。
