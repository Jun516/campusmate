# CampusMate S6 · 本地完整集成说明

CampusMate 是 TRAE 创造力大赛的像素掌机风校园记账 / 学习 / 待办 Demo。
前端仍是零依赖原生 HTML/CSS/JS：双击 `index.html` 或 `python -m http.server` 即可运行；
S6 增加一个**可选的**本地 Node 后端，用来提供 SQLite 状态同步、大模型代理、小票 OCR 与群机器人手动推送。

- 纯静态（`file://`）模式功能不受影响，继续使用浏览器 localStorage。
- 未配置 AI / OCR / Webhook 时全部自动降级，不会白屏、不会发请求、不会报错。
- 大模型与 OCR 只能生成「待确认草稿」，任何账务写入仍必须经过统一确认卡。

## 1. 环境要求

- Node.js **22.5+**（推荐 22.18+；`node:sqlite` 在 22.x 为实验特性，启动会打印一条 ExperimentalWarning，属正常现象）。
- 无需 `npm install`：后端只用 `http` / `fs` / `path` / `crypto` / `node:sqlite` 内置模块。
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

`/api/health` 与 `GET /api/state` 都返回服务端支持的 `schemaVersion`（当前 `6`）。前端发现服务端版本低于前端，或 `PUT /api/state` 返回 schema 校验错误时，会显示：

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
| `CAMPUSMATE_WECOM_WEBHOOK` | 企业微信群机器人 Webhook |
| `CAMPUSMATE_AI_TIMEOUT_MS` / `CAMPUSMATE_OCR_TIMEOUT_MS` | 可选超时，默认 15s / 25s |

`.env` 已被 `.gitignore` 忽略。`GET /api/health` 只返回 `ai.configured` / `ocr.configured` / `notify.feishu.configured` / `notify.wecom.configured` 等布尔值、存储模式与数据目录名，不返回任何密钥、Webhook 或绝对路径。

## 4. 数据与备份位置

- SQLite：`campusmate/server/data/campusmate.sqlite3`
- 上一版状态：SQLite 表 `state_versions`（保留最近 **10** 个版本；文件模式为 `server/data/backups/state-*.json`）
- S5 导出产物：`server/data/campusmate-export-YYYY-MM-DD.md/.sql/.sqlite3`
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

## 6. 大模型与 OCR 降级行为

- **未配置大模型**：`POST /api/ai/chat` 返回 `fallback: true, reason: "not-configured"`，前端继续使用 `parser.answerLocal()` 本地关键词问答。
- **超时 / 网络失败 / 上游非 2xx / 非法 JSON**：同样返回 `fallback: true`，错误信息经过脱敏（不含 Key、Authorization、URL）。
- **模型给出记账建议**：服务端只把元金额转成整数分并返回 `suggestion`，前端转成可编辑确认卡，确认后才写入账本（来源 `nl`）。
- **未配置视觉模型**：OCR 按钮禁用，接口返回 503。
- **OCR 输入限制**：仅 `image/png` / `image/jpeg` / `image/webp` 的 Data URL，解码后 ≤ 4MB，Body ≤ 8MB；前端先把图片压到最长边 1280px。
- **OCR 输出校验**：必须是 JSON，金额经 `parser.parseOcrResult()` 转为整数分，日期非法回退今日并给出警告；没有可用条目时返回 422，不生成假账目。

## 7. 飞书 / 企业微信群机器人

**创建飞书自定义机器人**
1. 群设置 → 群机器人 → 添加机器人 → 自定义机器人，复制 Webhook。
2. 如开启「签名校验」，把密钥填到 `CAMPUSMATE_FEISHU_SECRET`（签名算法：`timestamp + "\n" + secret` 作为 HmacSHA256 key，空消息体，结果 base64）。
3. 如开启「关键词」安全策略，请把 `CampusMate` 加入关键词（消息标题固定含 CampusMate）。

**创建企业微信群机器人**
1. 群设置 → 群机器人 → 添加机器人，复制 Webhook。
2. 消息为 Markdown 格式，标题与正文同样包含 CampusMate，可直接配合关键词策略。

前端「传令鸟」页提供「发送测试消息」「推送今日摘要」按钮；测试消息使用飞书纯文本、摘要使用 Markdown 卡片，企业微信统一 Markdown。未配置时按钮禁用并提示去 `.env` 配置。本轮只做**手动单向推送**，不接收消息、不注册回调、不做定时任务。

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
node campusmate/scripts/verify-core.cjs      # 前端纯逻辑断言（199 项：v5→v6、学习规则、OCR 草稿、导出、S6.2 冲突策略、mock 重试与错误文案）
node campusmate/scripts/verify-server.cjs    # 后端接口断言（62 项：临时端口 + 临时数据库 + mock fetch + schemaVersion）
```

两组测试都不会访问真实模型、OCR 或群机器人，不消耗任何额度；`verify-server.cjs` 启动前会清空真实 LLM/Webhook 环境变量。结束后自动关闭临时端口并删除临时数据目录。

浏览器侧：

```js
CM.debug.selfCheck()   // 控制台执行，返回全部 34 项检查与通过状态
```

## 11. 演示路径（本地完整闭环）

1. `node server/index.js`，打开 `http://127.0.0.1:4180/`，存档页确认显示「SQLite 同步」。
2. 「道具与任务」→ 小票 OCR：选一张小票图片 → 识别 → 在确认卡修改分类/金额 → 确认入账（来源 `receipt`）。
3. 打开「存档设置」→ 学习规则列表出现刚修正的规则；停用后再次输入同一商户，分类回退内置关键词。
4. 「传令鸟」→ 选择渠道 → 发送测试消息 / 推送今日摘要，页面显示成功或失败原因。
5. 重启 `node server/index.js`，刷新页面，数据从 SQLite 恢复。
6. S6.1：在「冒险日记」发送一句普通问答 → 确认卡勾选「以后普通对话直接写入」→ 再次发送应直接写入并滚到底部；存档设置可重新开启确认。
7. S6.2：先把后端存档改旧（或停掉后端后再启动旧版本），刷新页面应出现「未解决的同步冲突」，本地存档不被覆盖；点「保留本地并上传」后状态变为「已同步」。
8. S6.2：把 `PUT /api/state` 模拟为 400，点「立即保存到后端」应显示「后端版本或存档校验失败」与「立即重试」，并提示重启后端。覆盖前备份可在存档页一键恢复。

## 12. 定时能力说明

「长期规矩」只保存提醒规则文本，**不会自动定时执行**；S6 / S6.1 / S6.2 的群推送均为手动单向触发。每分钟推送、定时任务与「本地/云端自动推送」不在当前范围，属于后续 Backlog，页面不会展示「已开启自动推送」之类没有后端调度支撑的状态。

## 13. S6.2 范围

- 只做**单用户同步安全**：避免旧后端写入失败被静默忽略，避免刷新后旧远端覆盖较新的本地存档。
- 包含：冲突决策表、覆盖前备份与恢复、有限自动重试、400 schema 错误横幅、`keepalive` 补存、服务端 `schemaVersion` 可观测。
- **不包含**：云端定时任务、多端实时字段合并、CRDT、多用户账号 / 权限体系；仍为最后写入优先。

## 13. 已知限制

1. 单用户本地模式，无账号体系、无云端部署、无多端冲突合并。
2. 学习规则只按关键词包含匹配，不做分词、模糊匹配或上下文推断。
3. OCR 依赖视觉模型质量；低质图片可能只识别出部分条目，需在确认卡手动补齐。
4. `node:sqlite` 在 Node 22 为实验特性；低版本自动退化为 JSON 文件存储。
5. 群机器人推送为单向手动触发，没有重试队列、投递状态机与定时调度。
6. 聊天吸底按「距底部 ≤ 24px」判定；停在历史中间时，普通状态刷新会保持原位，需要发送新消息或手动滚到底部。
7. 未实现 QQ、个人微信、公众号、飞书双向机器人、Markdown 双向同步、支付与爬虫。
