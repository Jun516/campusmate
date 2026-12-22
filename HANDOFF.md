# 当前交接：S4 开工

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `reference/d-version/README.md`。

## S3 完成结论

S3 已完成并通过人工复验：

- 人工复跑 `node campusmate/scripts/verify-core.cjs`：57/57 PASS，覆盖 S2 回归、NOW 纸条校验与撤销、手动日记增删与撤销、摘要派生、长期规矩增删启停、统一确认偏好保留、v2→v3 迁移。
- 人工通过 CDP 在真实 390px 移动模拟下复跑 `CM.debug.selfCheck()`：16/16 PASS，console error 0，`scrollWidth === clientWidth`；TRAE 另报告 1440×900 与 390×844 均通过。
- 已查看桌面日记页、传令鸟规矩页、390px 日记页和 16/16 自检截图；统一确认管道中账务、删除和档位切换仍为强制确认。
- TRAE 实测覆盖：NOW 保存 → 撤销；手动日记写入 → 撤销；规矩新增/停用/删除 → 撤销；偏好关闭后非账务写入免确认但仍强制账务确认；v2 存档刷新自动升 v3 并提示修复。

预览方式：

```powershell
cd C:\Users\28894\Desktop\trae\campusmate
python -m http.server 4173
```

访问 `http://127.0.0.1:4173/`；无模块、无 fetch、无 CDN，也可直接双击 `index.html`。

## 当前代码结构

| 文件 | 职责 |
|---|---|
| `js/seed.js` | schemaVersion v3、枚举/`MOODS`/字数上限/`SOURCES`/XP 常量、三档 seed、`preferences` |
| `js/storage.js` | 单 Key 读写、损坏备份、`normalize()` v1/v2 → v3 迁移 |
| `js/model.js` | 纯状态操作：账本、任务/子步骤、学习、NOW 纸条、手动日记、长期规矩、偏好、`undo` |
| `js/parser.js` | `amountToCents`、`detectCategory`、`parseNl`、`parseReceipt`（本地规则，无网络） |
| `js/render.js` | 五页渲染、`derive()`（含 `summary` 今日摘要）、道具账本/日记/规矩/自检面板 |
| `js/app.js` | `askConfirm()` + `commitWrite()` 统一管道、事件委托、A/B/Y、`CM.debug.selfCheck()` |
| `scripts/verify-core.cjs` | 零依赖 Node 核心逻辑复验脚本：`node campusmate/scripts/verify-core.cjs` |

## S4 开始前必读代码

- `js/storage.js`：状态结构、`normalize()` 与备份逻辑（S4 加字段继续升 v4 并补迁移）。
- `js/model.js`：所有写入都走这里，保持可测、可撤销。
- `js/app.js`：`askConfirm()` / `commitWrite()` 是唯一写入管道，新增功能不要各写一套确认与撤销。
- `js/render.js`：传令鸟页（`chat.messages` 预览、`messenger.channel/dnd`）、存档页（导入导出按钮当前 disabled）。

## 本轮只做 S4

1. 传令鸟：消息预览落库（追加 `chat.messages`）、渠道切换写入、静默时段判定与早报去重。
2. 订阅：到期账单进入 pending 确认流（新增结构须升 `schemaVersion` 并在 `normalize()` 内迁移）。
3. 导入导出：JSON 解析失败与结构不完整分别提示；导入覆盖前确认并保留备份；补「恢复旧档位」入口。
4. 自检继续追加检查项，不替换既有 16 项。

## S4 不做

- S5 的本地后端、真实 OCR、大模型和 Webhook。

## 数据红线

- 金额继续使用整数分，不回退为浮点元。
- 日期使用 ISO 字符串，剩余天数、HP、EXP、等级、完成数、今日摘要运行时派生。
- 继续使用单 Key `campusmate_trae_v1_state`；改结构必须升 `schemaVersion` 并在 `normalize()` 内补迁移。
- XP 只在首次完成时发放，`xpGranted` 去重；学习 XP 每小时 10XP、每日上限 30XP。
- 自然语言记账、小票模拟与所有删除操作始终强制确认；`preferences.confirmOptionalWrites` 只影响非账务写入。
- 不提交 `.env`、真实 Webhook、API Key 或 `.trae-html-share-packages/`。

## 已知延后项

- 撤销为单步内存栈，刷新即失效；如需持久化撤销历史，放到 S4 导入导出阶段评估。
- 任务完成状态没有时间戳，摘要的「任务进度」是当前快照；如需按日统计，S4 可加 `doneAt`。
- 自然语言与模拟小票均为本地规则/文本解析，未覆盖中文数字、大写金额、跨行商品名与折扣行。
- 演示档位备份已有数据，但暂无「恢复旧档位」UI；损坏 JSON 回退后不恢复原皮肤/页签。
- 390px 页签、任务「拆解」、规矩操作按钮的触控热区仍偏小，移动端收口阶段再优化。
- 自检通过 toast 可能短暂遮挡存档页底部说明，最终收口阶段调整位置或停留时间。

## S4 完成后输出

文件树、修改文件、预览方式、实际自检结果、传令鸟/订阅/导入导出验证步骤、截图、Session ID、Git 提交建议和 S5 交接，并更新 `PROGRESS.md`。
