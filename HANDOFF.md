# 当前交接：S6 已通过人工复验，待提交并进行真实凭证体验

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `campusmate/README.md`。

## 一句话状态

S1–S6 已完成并通过主助手独立复验：**SQLite 状态同步、OpenAI 兼容大模型代理、视觉小票 OCR、飞书/企微单向手动推送、用户修正后的记账规则学习**均已落地；自动化成功态使用 mock，真实模型/OCR/群推送仍需用户在本地 `.env` 配置后验收。

## 当前基线

- Git 最新提交：`caeb181 feat(s5): 本地后端骨架、Markdown/SQLite 导出与实验 Webhook`；S6 改动仍在工作区，等待主助手复验后提交。
- 存档：单 Key `campusmate_trae_v1_state`，当前 `schemaVersion=5`（新增 `finance.learnedRules`）。
- 自动化基线：
  - `node campusmate/scripts/verify-core.cjs` → **148/148 PASS**
  - `node campusmate/scripts/verify-server.cjs` → **57/57 PASS**（临时端口、临时数据库、mock `fetch`）
  - 浏览器 `CM.debug.selfCheck()` → **27/27 PASS**（1440×900 与 390×844，console error 0）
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

## 数据与安全红线（继续遵守）

- 金额一律整数分；日期 ISO；派生值不落库；XP 首次发放且 `xpGranted` 去重。
- 所有账务写入、删除、订阅确认/忽略、导入覆盖、恢复备份仍强制确认；`preferences.confirmOptionalWrites` 只影响非账务写入。
- 模型/OCR 不得绕过确认卡直接调用 `addLedger()`；服务端只返回草稿。
- 健康检查与前端配置快照只返回布尔值，不返回 Key、完整 Webhook、Authorization 或服务器绝对路径。
- 自动化测试 mock 外部 `fetch`，不得真实消耗模型额度或向真实群发送消息。
- 不提交 `.env`、`server/data/`、`server/out/`、`*.sqlite3`、上传临时图片和真实 Webhook。
- 不执行 `git add -A`、`git push --force`、`reset --hard`、删分支或 `--no-verify`；Git 提交由主助手复验后显式添加文件完成。

## 常用命令

```powershell
# 前端核心逻辑（148 项）
node campusmate/scripts/verify-core.cjs

# 后端接口（57 项，mock fetch）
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
3. 核对提交树：不应包含 `.env`、`server/data/`、`server/out/`、`*.sqlite3` 与临时图片。
4. S6 截图中 AI/OCR/推送成功态由本地 mock 服务生成，真实凭证效果需以用户本机截图补充。

## 建议下一步（非本轮承诺）

- 若赛事材料需要，可补一段 S6 录屏：SQLite 同步 → OCR 确认 → 推送成功 → 学习规则命中。
- 赛后 Backlog：多用户账号、云端部署、订阅扣费日自动顺延、定时任务、Markdown 双向同步、QQ/个人微信通道。

## 已知延后项

撤销栈刷新失效；订阅确认后不顺延扣费日；静默时段不能 UI 编辑；任务无 `doneAt`；390px 触控热区偏小；toast 可能短暂遮挡；NOW/日记重渲染会丢失未保存草稿；状态同步为整体覆盖而非字段合并；学习规则只做关键词包含匹配。
