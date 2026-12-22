# 当前交接：S3 开工

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `reference/d-version/README.md`。

## S2 验收结论

S2 已完成并通过人工复验：

- TRAE 自报 Node 单元测试 58/58 PASS；其测试文件未保留在工作区，因此已补充零依赖复验脚本 `campusmate/scripts/verify-core.cjs`，覆盖金额解析、自然语言分支、小票解析、非法写入、学习 XP 上限与跨日重置、任务/子任务 XP 幂等、拆解去重、撤销回滚和 v1→v2 normalize，实际 29/29 PASS。
- `CM.debug.selfCheck()` 在真实 390px 移动模拟下为 12/12 PASS，`scrollWidth === clientWidth`，console error 为 0；TRAE 另报告 1440×900 同样通过。
- 已查看 NL 确认卡、道具与任务页、390px 任务页和自检页截图；撤销、非法输入拦截、XP 幂等、二次确认删除均有实现与证据。

预览方式：

```powershell
cd C:\Users\28894\Desktop\trae\campusmate
python -m http.server 4173
```

访问 `http://127.0.0.1:4173/`；无模块、无 fetch、无 CDN，也可直接双击 `index.html`。

## 当前代码结构

| 文件 | 职责 |
|---|---|
| `js/seed.js` | schemaVersion v2、枚举/`SOURCES`/XP 常量/快捷档、三档 seed、日期工具 |
| `js/storage.js` | 单 Key 读写、损坏备份、`normalize()` v2 迁移 |
| `js/model.js` | 纯状态操作：`addLedger` / `removeLedger` / `restoreLedger` / `setTaskDone` / `setStepDone` / `splitPreset` / `addSubsteps` / `addStudy` / `revertStudy` / `undo` |
| `js/parser.js` | `amountToCents`、`detectCategory`、`parseNl`、`parseReceipt`（本地规则，无网络） |
| `js/render.js` | 五页渲染、`derive()` 派生、道具账本表单/小票/任务/自检面板 |
| `js/app.js` | 事件委托、确认卡、撤销栈、A/B/Y、任务交互、`CM.debug.selfCheck()` |
| `scripts/verify-core.cjs` | 零依赖 Node 核心逻辑复验脚本：`node campusmate/scripts/verify-core.cjs` |

## S3 开始前必读代码

- `js/storage.js`：状态结构、`normalize()` 与备份逻辑。
- `js/model.js`：所有写入都应走这里，保持可测、可撤销。
- `js/parser.js`：S3 若加规则问答/摘要，不要在这里塞业务写入。
- `js/render.js`：冒险日记页与存档页渲染位置。
- `js/app.js`：`openConfirm()`、`collect*/commit*` 模式与自检结构。

## 本轮只做 S3

1. 冒险日记：基于账单/任务/学习派生每日摘要；手动日记独立存储，不复制明细。
2. NOW 纸条（`diary.nowNote`）开放编辑并落库，保留字数与空值校验。
3. 长期规矩：规则启用/停用、新增规则；删除/覆盖保持二次确认。
4. 统一确认偏好：把 S2 的「确认卡 + 单步撤销」沉淀为可复用模式，避免每处重复实现。
5. 日记页与状态页在新增写入后同步刷新；`CM.debug.selfCheck()` 追加检查项，不替换既有检查。

## S3 不做

- S4 的传令鸟防打扰判定、消息落库、早报去重、订阅 pending 账单与完整导入导出。
- S5 的本地后端、真实 OCR、大模型和 Webhook。

## 数据红线

- 金额继续使用整数分，不回退为浮点元。
- 日期使用 ISO 字符串，剩余天数、HP、EXP、等级、完成数运行时派生。
- 继续使用单 Key `campusmate_trae_v1_state`；改结构必须升 `schemaVersion` 并在 `normalize()` 内补迁移。
- XP 只在首次完成时发放，`xpGranted` 去重；学习 XP 每小时 10XP、每日上限 30XP。
- 不提交 `.env`、真实 Webhook、API Key 或 `.trae-html-share-packages/`。

## 已知延后项

- 撤销为单步内存栈，刷新即失效；如需持久化撤销历史，放到 S4 导入导出阶段评估。
- 自然语言与模拟小票均为本地规则/文本解析，未覆盖中文数字、大写金额、跨行商品名与折扣行。
- 演示档位备份已有数据，但暂无「恢复旧档位」UI；损坏 JSON 回退后不恢复原皮肤/页签。
- 390px 页签与任务「拆解」按钮触控热区偏小，移动端收口阶段再优化。

## S3 完成后输出

文件树、修改文件、预览方式、实际自检结果、日记/NOW/规矩验证步骤、截图、Session ID、Git 提交建议和 S4 交接，并更新 `PROGRESS.md`。
