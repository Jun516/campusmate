# 当前交接：S5 完成，进入提交与材料收尾

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `reference/d-version/README.md`。

## S5 完成结论

S5（可选本地后端、Markdown/SQLite 导出、实验 Webhook）已完成并通过人工复验：

- 人工复跑 `node campusmate/scripts/verify-core.cjs`：111/111 PASS（S2/S3/S4 全量回归 + 15 项导出断言）。
- 人工复跑 `node campusmate/scripts/verify-server.cjs`：21/21 PASS（健康检查、静态托管、目录穿越拦截、两个导出接口、Webhook 默认关闭/开启、令牌与演示头校验、outbox 落盘）。
- 人工通过 CDP 在真实 390px 移动模拟下复跑 `CM.debug.selfCheck()`：23/23 PASS，console error 0，`scrollWidth === clientWidth === 390`；TRAE 另报告 1440×900、390×844 与 `file://` 均通过。
- 已检查后端安全边界：仅监听 `127.0.0.1`，静态服务屏蔽 `server/`、`scripts/`，API 有 Body 限制和可选 Token，Webhook 开启后也只写本地 outbox；`server/out/`、`*.sqlite3`、`.env` 均不会入库。
- 5 张 S5 截图已落在 `campusmate/screenshots/s5-*.png`。
- 注意：TRAE 提供的 `6b2aa2d15ba45bbad92af8a3` 被标注为“附件目录 ID”，比赛材料使用前需在 TRAE 会话列表核对真实 Session ID。

## 预览方式

纯静态（默认，S5 不依赖后端）：

```powershell
cd C:\Users\28894\Desktop\trae\campusmate
python -m http.server 4173
```

访问 `http://127.0.0.1:4173/`；也可直接双击 `index.html`（无模块、无 fetch、无 CDN）。

可选本地后端（含静态托管）：

```powershell
cd C:\Users\28894\Desktop\trae\campusmate
node server/index.js
```

访问 `http://127.0.0.1:4180/`，接口：

| 接口 | 说明 |
|---|---|
| `GET /api/health` | 服务状态、Webhook 开关、数据目录 |
| `POST /api/export/markdown` | body `{"state": {...}}`，返回 Markdown；`save: true` 时写入 `server/out/` |
| `POST /api/export/sqlite` | 生成 `.sql`，Node 支持 `node:sqlite` 时同时生成 `.sqlite3` |
| `POST /api/webhook/experimental` | 默认 503；`CAMPUSMATE_WEBHOOK_ENABLED=1` 且带 `X-CampusMate-Demo: 1` 时只追加本地 outbox |

配置参考 `campusmate/.env.example`（占位符，真实 `.env` 已被忽略）。

## 当前代码结构

| 文件 | 职责 |
|---|---|
| `js/seed.js` | schemaVersion v4、枚举/`SOURCES`/字数与消息上限、三档 seed |
| `js/storage.js` | 单 Key 读写、损坏备份、`normalize()` v1–v3 → v4 迁移、导入导出与备份 |
| `js/model.js` | 纯状态操作：账本、任务、学习、NOW、日记、规矩、偏好、早报、渠道、订阅待确认、`undo` |
| `js/parser.js` | 金额解析、分类识别、自然语言与小票解析、本地关键词问答 |
| `js/exporters.js` | **S5 新增**：Markdown / SQLite SQL / Webhook 载荷纯函数，浏览器与 Node 共用 |
| `js/render.js` | 五页渲染、`derive()`、存档页 S5 导出区与自检面板 |
| `js/app.js` | `askConfirm()` + `commitWrite()` 管道、全部写入路径、S5 导出事件、自检 23 项 |
| `server/index.js` | **S5 新增**：零依赖本地后端（静态托管 + 4 个接口），仅监听 127.0.0.1 |
| `.env.example` | **S5 新增**：本地后端配置占位符，不含真实密钥 |
| `scripts/verify-core.cjs` | 111 项核心纯逻辑断言 |
| `scripts/verify-server.cjs` | **S5 新增**：21 项后端接口断言（临时端口与临时目录） |

## 数据红线（S5 未改变）

- 金额继续使用整数分，不回退为浮点元；导出同样以整数分为准。
- 日期使用 ISO 字符串；剩余天数、HP、EXP、等级、完成数、今日摘要全部运行时派生。
- 单 Key `campusmate_trae_v1_state`，当前 `schemaVersion=4`；改结构必须升版本并在 `normalize()` 内补迁移。
- XP 只在首次完成时发放，`xpGranted` 去重；学习 XP 每小时 10XP、每日上限 30XP。
- 自然语言记账、小票模拟、订阅确认入账与所有删除/忽略操作始终强制确认；`preferences.confirmOptionalWrites` 只影响非账务写入。
- 传令鸟、小票模拟、本地问答、Webhook 一律标注为模拟/实验性，不描述成真实推送、OCR 或云端同步。
- 不提交 `.env`、真实 Webhook、API Key、`server/out/`、`*.sqlite3`、`.trae-html-share-packages/`。

## S5 边界（重要）

1. 导出是快照：不含撤销栈、备份 Key 内容与 localStorage 原始字节。
2. 本地后端不持久化存档、不写业务数据、不发起任何出站网络请求。
3. Webhook 只有「本地预览 + outbox 落盘」，没有签名、重试、投递状态机。
4. `node:sqlite` 在 Node 22.18 可用但会打印 ExperimentalWarning；低版本只导出 `.sql`。
5. 后端仅建议监听 `127.0.0.1`，不要改成 `0.0.0.0`。

## 已知延后项

- 撤销为单步内存栈，刷新即失效；导入与档位恢复整体替换 state，不进撤销栈。
- 订阅确认入账后不自动顺延 `nextChargeDate`；忽略后可在下一次「检查到期订阅」重新加入。
- 静默时段只判定不编辑；早报去重只按本地日期。
- 本地问答是关键词匹配，无多轮上下文、无大模型。
- 任务完成状态没有时间戳，摘要「任务进度」仍是当前快照。
- 390px 页签、任务「拆解」、规矩操作按钮触控热区偏小；toast 偶发遮挡底部说明。

## 下一步（材料收尾）

1. S5 已通过人工复验并提交；如继续修改，先复跑 `node campusmate/scripts/verify-core.cjs`、`node campusmate/scripts/verify-server.cjs` 和浏览器 `CM.debug.selfCheck()`。
2. 比赛材料中使用 S5 Session ID 前，先在 TRAE 会话列表核对 `6b2aa2d15ba45bbad92af8a3` 是否为真实会话 ID；当前日志将其标注为附件目录 ID。
3. 演示脚本补 S5 段落（下载 Markdown / 预览 Webhook 载荷 / 可选启动本地后端），确认截图与各阶段 Session ID 已入档。
4. 优先完成公网静态访问链接、1–3 分钟演示视频和参赛说明；S5 后端仅作为可选技术亮点，不要求评审本地启动。
