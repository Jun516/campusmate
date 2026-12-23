# 当前交接：S6.1 已通过人工复验，准备提交

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `campusmate/README.md`。

## 一句话状态

S1–S6.1 已完成：S6 已提交为 `69bcaa3`；S6.1 已由主助手独立复跑核心 170/170、后端 58/58、390px 浏览器整体 31/31，准备按 `fix(s6.1)` 提交。

## 当前基线

- Git 最新提交：`69bcaa3 feat(s6): SQLite 状态同步、AI/OCR 代理、群机器人推送与记账规则学习`；S6.1 提交信息为 `fix(s6.1): 拆分聊天确认偏好、修复聊天滚动并澄清无定时推送`。
- 存档：单 Key `campusmate_trae_v1_state`，当前 `schemaVersion=6`（`finance.learnedRules` + `preferences.confirmChatWrites`）。
- 自动化基线：
  - `node campusmate/scripts/verify-core.cjs` → **170/170 PASS**
  - `node campusmate/scripts/verify-server.cjs` → **58/58 PASS**（临时端口、临时数据库、mock `fetch`；启动前清空真实 LLM/Webhook 环境变量）
  - 浏览器 `CM.debug.selfCheck()` → **31/31 PASS**（1440×900 与 390×844，console error 0，无横向溢出）
- 纯静态仍可通过 `file://` 或 `python -m http.server 4173` 运行；后端是增强，不是硬依赖。
- 若本机 4180 端口仍有旧版 `node server/index.js` 进程，联调前先停止旧进程再重启。

## S6 已实现内容

1. **配置与密钥**：`.env.example` 覆盖 LLM / Vision / 飞书 / 企微 / Token / 数据目录；`GET /api/health` 只返回各能力 `configured` 布尔值、存储模式与数据目录名。
2. **SQLite 状态**：`GET/PUT /api/state`，仅回环访问；服务端复用前端 `normalize()` 并硬校验必填字段与版本；每次覆盖前保留上一版，最多 10 版（`state_versions` 或 `server/data/backups/`）。
3. **前端同步**：启动探测 health/state → 有远端则加载、远端为空则上传当前存档、后端不可用保持 localStorage 并显示「本地模式」；保存失败提示但不丢本地数据；存档页提供「立即保存到后端」。
4. **大模型代理**：`POST /api/ai/chat`；未配置/超时/上游非 2xx/非法 JSON/网络失败统一 `fallback: true`；模型建议金额转整数分后进入确认卡。
5. **小票 OCR**：`POST /api/ai/receipt-ocr`；仅 PNG/JPEG/WEBP Data URL、解码 ≤ 4MB、Body ≤ 8MB；结果经 `parseOcrResult()` 校验，确认卡可改条目/金额/分类，来源仍为 `receipt`；图片不落盘。
6. **群机器人**：`POST /api/notify/test`、`POST /api/notify/briefing`；飞书测试消息用文本、摘要用 Markdown 卡片（可选 timestamp+secret 签名），企微用 Markdown，标题含 CampusMate；未配置 503，上游失败 502 且不回显 Webhook。
7. **学习规则**：确认时修正分类/商户 → `finance.learnedRules`；parser 优先命中启用规则，停用/删除回退内置关键词；取消确认/写入失败不学习；存档页可启停（可撤销）、删除（二次确认 + 撤销）。

## S6.1 已实现内容（待提交）

1. **聊天确认拆分**：`schemaVersion` v6，新增 `preferences.confirmChatWrites`（默认 true）；对话确认卡可勾选「以后普通对话直接写入」，取消不改偏好；存档页新增「普通对话写入前确认」独立开关。
2. **确认策略集中**：`model.confirmPolicy(state, kind)` 为唯一事实来源；账务/删除/导入/恢复/订阅永远 `mandatory`，非账务受 `confirmOptionalWrites`，聊天额外受 `confirmChatWrites`；AI 回退本地问答复用同一偏好。
3. **聊天滚动**：渲染前记录 `scrollTop/scrollHeight/是否接近底部`，渲染后恢复；只有刚发送/刚写入或原本接近底部才吸底；切回冒险日记定位最新消息。
4. **传令鸟文案**：长期规矩区明确「这里保存的是提醒规则文本，不会自动定时执行；当前群推送需手动点击按钮」，示例改为「每周日复盘本周支出（仅记录规则）」，S6 卡片保持「单向 · 手动触发」。
5. **测试**：核心 170、后端 58、浏览器 31；新增 5 张 S6.1 截图。自检「聊天吸底与滚动保持」使用 16 条临时长对话夹具（可滚动 > 200px），`finally` 中还原原 messages 并重新渲染，不写 localStorage、不影响导出；产品 nearBottom 吸底策略保持不变。

## 数据与安全红线（继续遵守）

- 金额一律整数分；日期 ISO；派生值不落库；XP 首次发放且 `xpGranted` 去重。
- 所有账务写入、删除、订阅确认/忽略、导入覆盖、恢复备份仍强制确认；`preferences.confirmOptionalWrites` 只影响非账务写入，`confirmChatWrites` 只影响普通对话。
- 模型/OCR 不得绕过确认卡直接调用 `addLedger()`；服务端只返回草稿。
- 健康检查与前端配置快照只返回布尔值，不返回 Key、完整 Webhook、Authorization 或服务器绝对路径。
- 自动化测试 mock 外部 `fetch`，不得真实消耗模型额度或向真实群发送消息；`verify-server.cjs` 会在启动前清空真实 LLM/Webhook 环境变量。
- 不提交 `.env`、`server/data/`、`server/out/`、`*.sqlite3`、上传临时图片和真实 Webhook。
- 不执行 `git add -A`、`git push --force`、`reset --hard`、删分支或 `--no-verify`；Git 提交由主助手复验后显式添加文件完成。
- 不实现每分钟推送、定时任务或浏览器 `setInterval` 假推送；S6 群推送仍为手动单向。

## 常用命令

```powershell
# 前端核心逻辑（170 项）
node campusmate/scripts/verify-core.cjs

# 后端接口（58 项，mock fetch）
node campusmate/scripts/verify-server.cjs

# 启动完整本地服务（SQLite 同步 + AI/OCR/推送）
cd campusmate
node server/index.js
# http://127.0.0.1:4180/
```

浏览器自检：打开页面后在控制台执行 `CM.debug.selfCheck()`；移动端使用 390×844 视口验证。

## 仍需用户手动完成

1. 复制 `.env.example` → `.env`，填入真实 LLM / Vision / 飞书或企微 Webhook（飞书若开签名再填 Secret）。
2. 重启 `node server/index.js`，按 `campusmate/README.md` 第 10 节完成：真实模型问答、真实小票 OCR 入账、真实群推送、重启后数据仍在。
3. S6.1 手动验收：打开对话确认卡勾选「以后普通对话直接写入」并确认 → 存档页开关应变灰/关闭；再次发送普通问答应直接写入并滚动到底部；点取消时开关不应变化。
4. 核对提交树：不应包含 `.env`、`server/data/`、`server/out/`、`*.sqlite3` 与临时图片。
5. S6 截图中 AI/OCR/推送成功态由本地 mock 服务生成；S6.1 截图来自 `file://` 纯静态 + CDP，真实凭证效果需以用户本机截图补充。

## 建议下一步（非本轮承诺）

- 若赛事材料需要，可补一段 S6.1 录屏：对话确认卡勾选不再询问 → 存档页开关 → 发送后自动到底部 → 传令鸟无定时说明。
- 赛后 Backlog：多用户账号、云端部署、订阅扣费日自动顺延、真正的定时任务与「本地/云端定时自动推送」、Markdown 双向同步、QQ/个人微信通道。

## 已知延后项

撤销栈刷新失效；订阅确认后不顺延扣费日；静默时段不能 UI 编辑；任务无 `doneAt`；390px 触控热区偏小；toast 可能短暂遮挡；NOW/日记重渲染会丢失未保存草稿；状态同步为整体覆盖而非字段合并；学习规则只做关键词包含匹配。
