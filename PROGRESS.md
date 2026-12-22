# CampusMate D 版开发总进度

- 比赛：TRAE 全国大学生创造力大赛
- 当前日期：2026-12-22
- 建议交稿：2026-12-24 前完成材料，2026-12-25 截止
- 当前视觉基线：D 版像素掌机 RPG 风
- 代码目录：`campusmate/`

## 当前状态

| 项目 | 内容 |
|---|---|
| 当前阶段 | S1：掌机外壳、只读数据渲染与存储基础 |
| 状态 | 完成（待人工验收） |
| 当前存储 Key | `campusmate_trae_v1_state`；损坏备份 `campusmate_trae_v1_state_corrupt_backup`；档位切换备份 `campusmate_trae_v1_state_scenario_backup` |
| 预览方式 | `cd campusmate` 后执行 `python -m http.server 4173`，访问 `http://127.0.0.1:4173/`；也可直接双击 `campusmate/index.html`（无模块和 fetch，file:// 可运行） |
| Git 基线提交 | `440d459 chore: initialize CampusMate D workspace` |
| 最近更新 | 2026-12-22 |

## 已锁定产品与技术决策

1. 采用 D 版五键掌机结构：状态页、道具与任务、冒险日记、传令鸟、存档设置；旧版左侧栏“今天页”方案不再作为视觉基线。
2. 线上演示版使用纯原生 HTML/CSS/JavaScript + localStorage，零构建、无后端、无外部网络依赖。
3. 金额使用整数分；日期使用 ISO 字符串；本月已花、剩余预算、等级、剩余天数等派生值运行时计算。
4. 任务和子任务 XP 首次完成时发放；取消完成不扣回，重新勾选不重复发放。
5. A/B/Y 是高频快捷操作，可一键执行并提供撤销；自然语言记账和模拟小票识别必须先展示确认卡。
6. 学习时长可累计，但学习 XP 需要按日去重或设置每日上限，避免连续点击无限刷级。
7. 删除账单、任务、子任务、订阅、长期规矩，以及重置、导入覆盖、切换演示场景，必须二次确认。
8. 导入 JSON 时区分“JSON 解析失败”和“字段结构不完整”；导入覆盖前确认并保留备份。
9. 订阅使用真实扣费日期或周期字段，剩余天数运行时计算；到期账单后续进入 pending 确认流。
10. 传令鸟、模拟小票、本地规则问答、QQ/微信适配均明确标注为模拟、预览或实验性能力，不描述成真实推送、OCR 或云端同步。
11. 完整周课表暂不进入 S1–S5；考试、作业和截止事件通过任务类型与截止日期表达，后续如需“今日课程”再增量扩展。
12. `memory.daily` 不重复复制账单和任务明细；自动摘要由业务数据派生，手动日记单独存储。
13. 三个顶部档位是“演示场景”，不是长期多账户；切换前确认并自动备份当前数据。
14. TRAE 新实现使用独立存储 Key，避免与参考原型 `campusmate_v4_pixel_state` 的旧字段结构冲突。

## 阶段计划

| 阶段 | 目标 | 状态 | Session ID | Git 提交 | 验收结果 |
|---|---|---|---|---|---|
| S1 | 掌机外壳、五页结构、皮肤与档位、只读 seed、基础存储和自检 | 完成（待验收） | 6b2a93085ba45bbad92af546 | 未提交（建议 `feat(s1): 像素掌机外壳与五页只读渲染`） | 自检 6/6 PASS；1440/390 无横向溢出；损坏 JSON 备份回退通过 |
| S2 | 记账确认、A/B/Y、小票模拟、任务拆解、XP 防刷与预算联动 | 未开始 |  |  |  |
| S3 | 冒险日记、每日摘要、长期规矩、NOW 纸条、统一确认偏好 | 未开始 |  |  |  |
| S4 | 传令鸟预览、防打扰判断、早报去重、订阅待确认、导入导出完善 | 未开始 |  |  |  |
| S5 | 可选本地后端骨架、`.env.example`、Markdown/SQLite、Webhook 实验接口 | 未开始 |  |  |  |

## S1 范围

### 要做

- 无左侧栏的居中像素掌机外壳。
- 顶部演示档位和三套皮肤切换。
- LCD 屏幕、五个页签、底部自然语言框和 A/B/Y 视觉位。
- 使用 seed 数据只读渲染状态页、道具与任务、冒险日记、传令鸟和存档页基础结构。
- 单 localStorage Key、`schemaVersion`、损坏 JSON 备份、基础 normalize。
- 390px 移动端适配，不出现页面级横向滚动。
- 控制台无红色报错，提供基础自检函数。

### 暂不做

- 记账写入、任务勾选、子任务拆解。
- 聊天真实回复、规则增删、消息渠道切换写入。
- JSON 导入业务逻辑、订阅 pending 账单、防打扰算法。
- 本地后端、真实 OCR、大模型和消息推送。

## 验收证据记录

### S1（2026-12-22）

- 完成时间：2026-12-22 23:20（Asia/Shanghai）
- Session ID：6b2a93085ba45bbad92af546
- Git Commit：未提交；建议提交信息 `feat(s1): 像素掌机外壳与五页只读渲染`
- 预览方式：`cd campusmate` 后 `python -m http.server 4173`，访问 `http://127.0.0.1:4173/`；或直接双击 `campusmate/index.html`
- 手动验收结果：
  - `CM.debug.selfCheck()` 在 1440px 与 390px 两个视口下均为 6/6 PASS：重复 ID、整数分金额、派生 NaN、孤儿引用/枚举、存储 Key 与 schemaVersion、页面级横向溢出。
  - 皮肤切到柴犬后刷新仍为 `shiba`，宠物名恢复为「柴柴丸」；页签切到存档设置后刷新仍停留在 `save`。
  - A/B/Y 三键与自然语言提交只做提示：localStorage 原文未变化，账目保持 6 笔、学习时长保持 11.5h，页面显示 S2 提示。
  - 档位从「平时省钱档」切到「期末Boss周」时弹出确认框；确认后预算变为 160000 分、账目 5 笔，旧存档写入 `campusmate_trae_v1_state_scenario_backup`。
  - 向主 Key 写入非法 JSON 后刷新：自动生成 `json-parse-error` 损坏备份（保留原始字符串），回退默认 seed，五页正常渲染，HUD 显示「存档已修复」。
  - 全程收集的浏览器 console error 为 0；页面无红色报错。
- 截图路径：
  - 桌面 1440px 状态页：`campusmate/screenshots/s1-desktop-1440.png`
  - 移动 390px 完整页：`campusmate/screenshots/s1-mobile-390.png`
  - 存档页自检 PASS 证据：`campusmate/screenshots/s1-desktop-save-selfcheck.png`
- 已知问题：
  1. S1 按要求只读；记账、勾选、XP、聊天、规则、导入导出、订阅 pending 均未接入。
  2. 演示档位切换会用 seed 覆盖当前数据（已二次确认并自动备份），但恢复旧档位的 UI 尚未提供，需在 S4 导入导出中补。
  3. 损坏 JSON 回退默认数据后不恢复原皮肤/页签（原始字符串已备份，恢复 UI 未做）。
  4. 390px 下页签字号为 10px 以保证五列完整显示，触控热区偏小。
  5. `file://` 或隐私模式下 localStorage 可能不可用，已做内存回退；此时自检的「本地存档」项会 FAIL 并提示。

## S2 交接（下一轮入口）

- 先读：`PROGRESS.md`、`HANDOFF.md`、`campusmate/js/storage.js`、`campusmate/js/render.js`、`campusmate/js/app.js`。
- 数据约定：金额一律整数分（`amountCents` / `costCents` / `monthlyBudgetCents`）；日期为 ISO 字符串；`dayLeft`、HP、EXP、等级、完成数等全部运行时派生，不落库。
- 存储：保持单 Key `campusmate_trae_v1_state`；若要改结构，先升 `schemaVersion` 并在 `normalize()` 内写迁移，不要新增散落 Key。
- S2 要接的写入路径：
  - 底部自然语言框：解析 → 可编辑确认卡 → 确认后写 `finance.ledger`；取消不写入。
  - A/B/Y：一键记账/加学习时长，写入后提供撤销；学习 XP 需按日去重或每日上限。
  - 道具与任务页：任务勾选、子任务拆解、首次完成发放 XP；`xpGranted` 防重复，取消完成不扣回。
  - 小票模拟：纯本地文本解析，必须标注「模拟识别」，识别结果先进确认卡。
- 需要扩展的自检：XP 幂等（反复取消/勾选后总 XP 不变）、撤销后可回滚、非法金额/空输入拒绝写入、移动端仍无横向溢出。
- 不要在 S2 顺手做 S3 的日记摘要、NOW 编辑、统一确认偏好，或 S4 的传令鸟判定与导入导出。

## 变更日志

- 2026-12-22：从 `C:\Users\28894\Desktop\实现` 复制 D 版三份文档和两张参考截图到 `reference/d-version/`。
- 2026-12-22：初始化 `campusmate/` 代码目录、进度文件、交接文件和 Git 忽略规则。
- 2026-12-22：完成 S1，新增 `campusmate/index.html`、`css/styles.css`、`js/seed.js`、`js/storage.js`、`js/render.js`、`js/app.js` 与三张验收截图；实现五页只读渲染、三皮肤/三档位、单 Key 存储、损坏备份、`CM.debug.selfCheck()`。
