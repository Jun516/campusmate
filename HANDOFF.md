# 当前交接：S5 开工

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `reference/d-version/README.md`。

## S4 完成结论

S4 已完成并通过人工复验：

- 人工复跑 `node campusmate/scripts/verify-core.cjs`：96/96 PASS，覆盖 S2/S3 回归、静默时段跨零点判定、早报落库与按日去重、渠道切换与撤销、本地规则问答落库、订阅待确认（加入 / 确认入账 / 忽略 / 撤销）、导入三类分流、v3→v4 迁移、档位备份写入与读取、导入覆盖备份。
- 人工通过 CDP 在真实 390px 移动模拟下复跑 `CM.debug.selfCheck()`：20/20 PASS，FAIL 为空，console error 为 0，`scrollWidth === clientWidth === 390`；TRAE 另报告桌面 1440×900 与 390×844 通过。
- 已检查移动存档页、桌面自检页、导入覆盖确认卡和移动订阅待确认页；导入解析失败、结构缺失和合法 JSON 分流清晰，覆盖前写独立备份 Key。
- TRAE CDP 实测：渠道飞书→QQ 弹确认并落库；早报生成落库 1 条 `kind=briefing`、`silent=true`（00:10 处于静默时段），同日二次点击被去重；到期订阅「确认入账」账本 6→7 笔、`source=subscription`；合法导入二次确认后写 `campusmate_trae_v1_state_overwrite_backup`；切档位后「恢复旧档位」可用并成功恢复；390px 本地问答落库 2 条消息。

预览方式：

```powershell
cd C:\Users\28894\Desktop\trae\campusmate
python -m http.server 4173
```

访问 `http://127.0.0.1:4173/`；无模块、无 fetch、无 CDN，也可直接双击 `index.html`。

## 当前代码结构

| 文件 | 职责 |
|---|---|
| `js/seed.js` | schemaVersion v4、枚举/`SOURCES`（含 `subscription`）/字数与消息上限、三档 seed、`finance.pending`、`messenger.briefing`、`chat.messages[].kind/silent` |
| `js/storage.js` | 单 Key 读写、损坏备份、`normalize()` v1/v2/v3 → v4 迁移、`validateImport()` / `exportText()` / `backupOverwrite()` / `readScenarioBackup()` |
| `js/model.js` | 纯状态操作：账本、任务、学习、NOW、日记、规矩、偏好、早报与静默判定、渠道、订阅待确认、`undo` |
| `js/parser.js` | `amountToCents`、`detectCategory`、`parseNl`、`parseReceipt`、`answerLocal`（本地关键词问答） |
| `js/render.js` | 五页渲染、`derive()`（含 `summary` / `pendingCount` / `briefing`）、待确认区、早报区、导入导出区、自检面板 |
| `js/app.js` | `askConfirm()` + `commitWrite()` 统一管道、事件委托、A/B/Y、S4 全部写入路径、`CM.debug.selfCheck()`（20 项） |
| `scripts/verify-core.cjs` | 零依赖 Node 核心逻辑复验脚本：`node campusmate/scripts/verify-core.cjs` |

## S5 开始前必读代码

- `js/storage.js`：单 Key 结构、备份 Key（损坏 / 档位 / 导入覆盖）与 `normalize()`；再改结构继续升 v5 并补迁移。
- `js/model.js`：所有写入都在这里，保持可测、可撤销。
- `js/app.js`：`askConfirm()` / `commitWrite()` 是唯一写入管道，不要绕开。
- `js/render.js`：各页渲染与 `derive()` 派生值，新增后端能力时优先复用派生，不要复制明细进存档。

## 本轮只做 S4 的已落地清单（供对照）

1. 传令鸟：早报落库 `chat.messages`、按日去重、静默时段判定、渠道切换、本地规则问答。
2. 订阅：到期账单进入 `finance.pending` 待确认流（确认入账 / 忽略，均可撤销）。
3. 导入导出：解析失败与结构不完整分流提示；合法导入二次确认并写覆盖备份；新增「恢复旧档位」入口。
4. 自检 16 → 20 项（追加，不替换）。

## S5 范围（尚未开工）

- 可选本地后端骨架与 `.env.example`（不提交真实密钥）。
- Markdown / SQLite 导出或存储方案。
- Webhook 实验接口（明确标注实验性，不描述成真实推送）。

## 数据红线

- 金额继续使用整数分，不回退为浮点元。
- 日期使用 ISO 字符串；剩余天数、HP、EXP、等级、完成数、今日摘要全部运行时派生。
- 单 Key `campusmate_trae_v1_state`，当前 `schemaVersion=4`；改结构必须升版本并在 `normalize()` 内补迁移。
- XP 只在首次完成时发放，`xpGranted` 去重；学习 XP 每小时 10XP、每日上限 30XP。
- 自然语言记账、小票模拟、订阅确认入账与所有删除/忽略操作始终强制确认；`preferences.confirmOptionalWrites` 只影响非账务写入。
- 传令鸟、模拟小票、本地规则问答一律标注为模拟/本地能力，不描述成真实推送、OCR 或云端同步。
- 不提交 `.env`、真实 Webhook、API Key 或 `.trae-html-share-packages/`。

## 已知延后项

- 撤销为单步内存栈，刷新即失效；导入与档位恢复整体替换 state，不进撤销栈（依赖覆盖备份回退）。
- 订阅确认入账后不自动顺延 `nextChargeDate`；忽略后可在下一次「检查到期订阅」重新加入。
- 静默时段只判定不编辑；早报去重只按本地日期，没有已读/已推送状态。
- 本地规则问答是关键词匹配，无多轮上下文、无大模型。
- 任务完成状态没有时间戳，摘要「任务进度」仍是当前快照。
- 390px 页签、任务「拆解」、规矩操作按钮触控热区偏小；toast 偶发遮挡底部说明。

## S5 完成后输出

文件树、修改文件、预览方式、实际自检结果、S5 功能验证步骤、截图、Session ID、Git 提交建议和下一阶段交接，并更新 `PROGRESS.md`。
