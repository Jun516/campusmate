# CampusMate D 版开发总进度

- 比赛：TRAE 全国大学生创造力大赛
- 当前日期：2026-12-23
- 建议交稿：2026-12-24 前完成材料，2026-12-25 截止
- 当前视觉基线：D 版像素掌机 RPG 风
- 代码目录：`campusmate/`

## 当前状态

| 项目 | 内容 |
|---|---|
| 当前阶段 | S5 可选本地后端、导出与实验 Webhook（已完成） |
| 状态 | S1–S5 全部完成并通过人工复验，待提交与材料收尾 |
| 当前存储 Key | `campusmate_trae_v1_state`（schemaVersion v4）；损坏备份 `campusmate_trae_v1_state_corrupt_backup`；档位切换备份 `campusmate_trae_v1_state_scenario_backup`；导入覆盖/恢复前备份 `campusmate_trae_v1_state_overwrite_backup` |
| 预览方式 | 纯静态：`cd campusmate` 后执行 `python -m http.server 4173`，访问 `http://127.0.0.1:4173/`；或直接双击 `campusmate/index.html`（无模块和 fetch，file:// 可运行）。可选本地后端：`node campusmate/server/index.js` 后访问 `http://127.0.0.1:4180/` |
| Git 基线提交 | S5 提交见 Git 历史；上一阶段为 `9679b06 feat(s4): 传令鸟早报落库、订阅待确认与导入恢复` |
| 最近更新 | 2026-12-23 |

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
15. 记账来源写入 `ledger[].source`（`seed` / `manual` / `nl` / `receipt` / `quick`），用于展示与自检，不参与金额计算。
16. 学习 XP 固定「每小时 10XP」，每日上限 30XP；超限后只累计学习时长，不发放 XP（`study.xpDay` + `study.xpToday` 按日重置）。
17. 撤销为单步内存栈（A/B/Y、手动/自然语言/小票写入、删除账单均可回滚），刷新页面后清空；任务勾选不进入撤销栈，靠取消勾选回退且 XP 不回收。
18. schemaVersion 从 v1 升到 v2，新增字段全部在 `normalize()` 内做缺省迁移，不新增散落 Key。
19. 每日冒险摘要由账本/任务/学习实时派生，不写入存档、不复制明细；手动日记只存 `diary.entries`（date/mood/text）。
20. 统一确认偏好 `preferences.confirmOptionalWrites` 只控制非账务写入（NOW 纸条、手动日记、长期规矩启用/停用/新增）；自然语言记账、小票模拟与全部删除操作始终强制确认，不受该开关影响。
21. 所有写入统一走 `askConfirm()` + `commitWrite()`（确认卡 → 模型写入 → 单步撤销记录 → 保存 → 渲染 → 提示），新增功能不再各写一套。
22. 传令鸟早报按日期去重（`messenger.briefing.date`），同一天只落库一次；静默时段由 `model.isSilentTime()` 判定，支持跨零点，静默时消息标记 `silent=true` 且只落库不推送（模拟）。
23. 订阅到期账单先进入 `finance.pending` 待确认流，确认入账才写 `ledger`（`source=subscription`），忽略属破坏性操作需强制确认；两处都提供单步撤销。
24. 导入覆盖与「恢复旧档位」前统一写 `campusmate_trae_v1_state_overwrite_backup`，避免与档位切换备份互相覆盖。
25. 本地规则问答（`parser.answerLocal`）只做关键词匹配并落库到 `chat.messages`，明确标注不联网、不调用大模型。
26. schemaVersion 从 v3 升到 v4，新增 `finance.pending`、`messenger.briefing`、`chat.messages[].kind/silent` 全部在 `normalize()` 内做缺省迁移。
27. S5 全部为可选增强：前端导出由 `js/exporters.js` 纯函数本地生成，不引入构建工具、npm 依赖或 fetch，`file://` 双击运行方式保持不变。
28. 本地后端只使用 Node 内置模块（`http` / `fs` / `path`），默认监听 `127.0.0.1:4180`；不接真实 OCR、大模型或第三方推送，也不发起任何出站网络请求。
29. 导出统一以整数分为金额单位：Markdown 展示两位小数，SQLite 使用 `*_cents INTEGER`；浏览器与后端复用同一份 `js/exporters.js`。
30. Webhook 实验接口默认关闭（`CAMPUSMATE_WEBHOOK_ENABLED=0`），开启后只把载荷追加到本地 `server/out/webhook-outbox.jsonl`，载荷固定标记 `experimental` 与 `local-preview-only`。
31. 自检只追加不替换：S5 在 20 项基础上追加 3 项（Markdown 导出完整性、SQLite 脚本与整数分、Webhook 实验载荷），共 23 项。

## 阶段计划

| 阶段 | 目标 | 状态 | Session ID | Git 提交 | 验收结果 |
|---|---|---|---|---|---|
| S1 | 掌机外壳、五页结构、皮肤与档位、只读 seed、基础存储和自检 | 完成（人工复验通过） | 6b2a93085ba45bbad92af546 | `f3de62c feat(s1): 像素掌机外壳与五页只读渲染` | 自检 6/6 PASS；1440/390 无横向溢出；损坏 JSON 备份回退通过 |
| S2 | 记账确认、A/B/Y、小票模拟、任务拆解、XP 防刷与预算联动 | 完成（人工复验通过） | 6b2a96f65ba45bbad92af5fb | `5e87a57 feat(s2): 记账确认卡、快捷记账撤销与任务 XP 防刷` | 浏览器自检 12/12 PASS；固化核心断言 29/29 PASS；v1→v2 迁移、撤销、非法输入与 XP 幂等通过 |
| S3 | 冒险日记、每日摘要、长期规矩、NOW 纸条、统一确认偏好 | 完成（人工复验通过） | 6b2a9bcb5ba45bbad92af6b8 | `ac36d03 feat(s3): 冒险日记摘要、NOW 纸条与长期规矩统一确认` | 浏览器自检 16/16 PASS；固化核心断言 57/57 PASS；v2→v3 迁移、NOW/日记/规矩增删启停与撤销、偏好开关通过 |
| S4 | 传令鸟早报与静默判定、渠道切换、本地规则问答、订阅待确认、导入导出与档位恢复 | 完成（人工复验通过） | 6b2a9f4b5ba45bbad92af7d2 | `9679b06 feat(s4): 传令鸟早报落库、订阅待确认与导入恢复` | 浏览器自检 20/20 PASS（390 实测）；核心断言 96/96 PASS；v3→v4 迁移、早报去重、静默判定、渠道/订阅撤销、导入分流与档位恢复通过 |
| S5 | 可选本地后端骨架、`.env.example`、Markdown/SQLite、Webhook 实验接口 | 完成（人工复验通过） | `6b2aa2d15ba45bbad92af8a3`（TRAE 标注为附件目录 ID，提交比赛材料前需在会话列表核对） | `feat(s5): 本地后端骨架、Markdown/SQLite 导出与实验 Webhook` | 人工复跑核心 111/111、后端 21/21、390px 浏览器 23/23；导出、目录穿越防护、Webhook 本地 outbox 与产物忽略规则通过 |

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

- 记账写入、任务勾选、子任务拆解（S1 阶段边界，已在 S2 完成）。
- 聊天真实回复、规则增删、消息渠道切换写入。
- JSON 导入业务逻辑、订阅 pending 账单、防打扰算法。
- 本地后端、真实 OCR、大模型和消息推送。

## S2 范围

### 要做

- 底部自然语言框：本地规则解析 → 可编辑确认卡（事由/金额/分类/日期）→ 确认写入 `finance.ledger`；取消、非法金额、空输入一律不写。
- 手动记账表单与模拟小票：金额整数分校验、小票逐行解析（识别/未识别分流）、结果先进确认卡，标注「模拟 · 非 OCR」。
- A/B 快捷记账（食堂 ¥15、奶茶 ¥14）与 Y 学习 +1h，写入后提供单步撤销。
- 学习 XP 防刷：每小时 10XP、每日上限 30XP，按日期重置，超限只累计时长。
- 任务与子任务勾选：首次完成发放 XP 并置 `xpGranted`，取消完成不扣回，重新勾选不重复发放；按本地预设拆解子任务并去重。
- 记账/删账/完成任务后，状态页 HP、分类图、账目流水、累计完成与 LV 同步刷新。
- 删除账单二次确认；扩展自检覆盖写入校验、解析、XP 幂等、每日上限、撤销回滚、拆解去重与移动端溢出。
- schemaVersion v1 → v2 迁移：新增 `ledger[].source`、`study.xpDay`、`study.xpToday`。

### 暂不做

- S3 的三层记忆、每日摘要、长期规矩、NOW 纸条编辑与统一确认偏好。
- S4 的传令鸟防打扰判定、消息落库、早报去重、订阅 pending 账单与完整导入导出。
- S5 的本地后端、真实 OCR、大模型与 Webhook。

## S3 范围

### 要做

- 冒险日记页：今日摘要卡由 `finance.ledger`（按当日）、任务/子步骤完成数、学习时长与今日 XP 实时派生，标注「实时派生 · 不写存档」。
- 手动日记：独立存储在 `diary.entries`（`date` / `mood` / `text`），新增插入列表最前，删除二次确认，两者均可单步撤销。
- NOW 纸条：`diary.nowNote` 开放编辑与落库，字数 200 上限、空值拦截、`diary.nowNoteUpdatedAt` 记录最近更新时间；状态页保留只读预览。
- 长期规矩：新增（默认启用、重复与空值拦截）、启用/停用、删除（二次确认），全部可撤销；静默时段与渠道切换仍标 S4。
- 统一确认偏好：`preferences.confirmOptionalWrites` 开关沉淀到存档页，仅作用于非账务写入；账务与删除始终 mandatory 确认。
- 统一模式复用：`askConfirm()` + `commitWrite()` 管道，S2 的自然语言/小票/删除账目与 S3 三处写入共用同一套确认与撤销实现。
- 自检从 12 项扩展到 16 项：新增「日记摘要与手动分离」「NOW 纸条校验与落库」「长期规矩增删启停」「统一确认偏好与 v3 迁移」，原 12 项不替换。
- schemaVersion v2 → v3：新增 `preferences.confirmOptionalWrites`、`diary.nowNoteUpdatedAt`，全部在 `normalize()` 内做缺省迁移。

### 暂不做

- S4 的传令鸟防打扰判定、消息落库、早报去重、订阅 pending 账单与完整导入导出。
- S5 的本地后端、真实 OCR、大模型与 Webhook。

## S4 范围

### 要做

- 传令鸟消息落库：`model.addBriefing()` 把今日简报追加到 `chat.messages`（`kind=briefing`），并记录 `messenger.briefing`。
- 早报去重：按 `messenger.briefing.date` 判定，同一天二次点击只提示「今日早报已生成」，不再落库。
- 静默时段判定：`model.isSilentTime()` 支持跨零点（默认 23:00—07:30），传令鸟页实时显示「静默中 / 可推送」，静默时早报标记 `silent=true` 且只落库不推送（模拟）。
- 渠道切换：飞书 / QQ / 微信 胶囊按钮写入 `messenger.channel`，未知渠道拒绝，可撤销。
- 本地规则问答：`parser.answerLocal()` 关键词匹配余额、分类占比、续费、学习与任务进度；问答写入 `chat.messages` 并可整轮撤销，明确「不联网、不调用大模型」。
- 订阅待确认：到期（扣费日 ≤ 今天）订阅进入 `finance.pending`，逐笔「确认入账」（写 `ledger`，`source=subscription`）或「忽略」（强制确认），两者均可单步撤销。
- 导入导出：`exportText()` 导出；`validateImport()` 分流「JSON 解析失败」「结构不完整（缺 settings / finance.ledger / 预算 / tasks / subscriptions）」「合法」三类；合法导入仍需二次确认，覆盖前写 `campusmate_trae_v1_state_overwrite_backup`。
- 补回旧档位恢复入口：存档页「恢复旧档位」读取 `campusmate_trae_v1_state_scenario_backup`，二次确认并先备份当前存档。
- 自检从 16 项扩展到 20 项，原 16 项不替换；核心断言从 57 项扩展到 96 项。
- schemaVersion v3 → v4：新增 `finance.pending`、`messenger.briefing`、`chat.messages[].kind/silent`，全部在 `normalize()` 内做缺省迁移。

### 暂不做

- S5 的本地后端、真实 OCR、大模型与 Webhook。
- 订阅确认后自动顺延 `nextChargeDate`（当前仅入账，不推进下一次扣费日期）。
- 静默时段的可视化编辑（当前只判定并展示，时段仍由 seed 提供）。

## S5 范围

### 要做

- 本地后端骨架：新增 `campusmate/server/index.js`，零依赖、只监听 `127.0.0.1`，同时托管静态前端并提供 4 个接口。
- `.env.example`：`CAMPUSMATE_HOST/PORT/LOCAL_TOKEN/DATA_DIR/WEBHOOK_ENABLED` 与 3 个占位符密钥说明，真实 `.env` 被忽略。
- Markdown 导出：`js/exporters.js` 的 `buildMarkdown()` 生成概览、账本、分类占比、学习、待确认、订阅、任务、日记、对话、长期规矩共 10 节。
- SQLite 方案：`buildSqlDump()` 生成幂等 SQL 脚本（9 张表 + 索引 + 元信息），后端在 Node 支持 `node:sqlite` 时同时落 `.sqlite3`。
- Webhook 实验接口：`POST /api/webhook/experimental`，默认 503 关闭；开启后要求 `X-CampusMate-Demo: 1`，只追加本地 outbox，不发起网络请求。
- 存档页新增 S5 区块：下载 Markdown、下载 SQLite 脚本、预览 Webhook 载荷（`<pre>` 展示），并列出后端接口说明。
- 自检 20 → 23 项，追加 Markdown 导出完整性、SQLite 脚本与整数分、Webhook 实验载荷。
- 新增 `scripts/verify-server.cjs`（后端接口复验）并扩展 `scripts/verify-core.cjs`（导出纯函数）。
- 不破坏纯静态运行：`index.html` 仍无模块、无 fetch，双击 `file://` 可运行，导出在客户端本地完成。

### 暂不做

- 真实 OCR、大模型调用、第三方推送、云同步与多端账户体系。
- Webhook 的签名校验、重试队列、投递状态机与真实出站请求。
- 后端持久化存档（存档仍只存浏览器 localStorage），以及后端写入业务数据。
- SQLite 增量同步与迁移工具（当前为只读快照导出）。

## 验收证据记录

### S1（2026-12-22）

- 完成时间：2026-12-22 23:20（Asia/Shanghai）
- Session ID：6b2a93085ba45bbad92af546
- Git Commit：`f3de62c feat(s1): 像素掌机外壳与五页只读渲染`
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

### S2（2026-12-22）

- 完成时间：2026-12-22 23:36（Asia/Shanghai）
- Session ID：6b2a96f65ba45bbad92af5fb
- Git Commit：`5e87a57 feat(s2): 记账确认卡、快捷记账撤销与任务 XP 防刷`
- 修改文件：
  - 新增 `campusmate/js/model.js`（账目/学习/任务/拆解/撤销的纯状态操作）、`campusmate/js/parser.js`（自然语言金额解析、分类识别、模拟小票解析）。
  - 修改 `campusmate/js/seed.js`（schemaVersion v2、`SOURCES`、XP 常量、A/B 快捷档、`study.xpDay/xpToday`、ledger `source`）。
  - 修改 `campusmate/js/storage.js`（v2 归一化：账目来源、今日学习 XP 截断、迁移提示文案）。
  - 修改 `campusmate/js/render.js`（道具账本表单/小票区/删除按钮/来源标签、任务勾选与拆解、存档页新字段与范围文案）。
  - 修改 `campusmate/js/app.js`（确认卡扩展、自然语言/手动/小票写入、A/B/Y、撤销栈、任务与子任务、12 项自检）。
  - 修改 `campusmate/index.html`（引入 model/parser、撤销条、确认卡字段与错误区、S2 提示文案）。
  - 修改 `campusmate/css/styles.css`（手动表单、小票区、行内删除、拆解按钮、撤销条、确认卡字段与错误样式）。
- 预览方式：`cd campusmate` 后 `python -m http.server 4173`，访问 `http://127.0.0.1:4173/`
- 自动化单元测试（Node + vm 加载 seed/model/parser/storage，58 项）：金额解析、自然语言分支、小票解析、非法写入拦截、学习 XP 上限与跨日重置、任务/子任务 XP 幂等、拆解去重、三类撤销回滚、v1→v2 normalize 全部 PASS。
- 浏览器实测（Chromium 1440×900 / 390×844，`agent-browser`）：
  - `CM.debug.selfCheck()` 12/12 PASS，两个视口均为 PASS；`scrollWidth` 与 `clientWidth` 一致，无页面级横向溢出；console error 0。
  - 人工独立复验：TRAE 自报的 58 项测试未在仓库中保留测试文件，已补充 `campusmate/scripts/verify-core.cjs`，从仓库根目录运行 `node campusmate/scripts/verify-core.cjs` 实际为 29/29 PASS；另通过 CDP 在真实 390px 移动模拟下复跑页面自检为 12/12 PASS。
  - 截图人工检查：NL 可编辑确认卡、道具账本、任务拆解/撤销条、390px 移动任务页和 12 项自检页均正常；自检通过浮层可能短暂遮挡存档页底部说明，属于非阻断视觉 polish。
  - 自然语言「食堂晚饭 18」：弹出可编辑确认卡（事由/18.00 元/餐饮/日期），改金额为 20 后确认写入 2000 分 `source=nl`，已花从 ¥127.90 → ¥147.90；取消卡片时账目不变且输入保留。
  - 自然语言空输入、无金额文本「今天心情还不错」、「食堂 -18」均被拦截，未弹确认卡、未写入；确认卡内改成 `abc` 时卡片保持打开并提示「金额只能包含数字和小数点」。
  - 手动记账：空事由、金额 `abc` 均被拦截；「一食堂午饭 18.50」写入 1850 分 `source=manual`，表单自动清空。
  - 小票模拟：4 行文本识别 2 笔（合计 ¥34.40）、1 行合计行自动跳过、1 行未识别在确认卡内标红；确认后写入 2 笔 `source=receipt`，撤销一次同时回滚 2 笔。
  - A 键 ¥15、B 键 ¥14 直接写入并出现撤销条；撤销后账目与已花金额回到原值。Y 键连按 4 次：学习时长 +4h、XP 只 +30（第 4 次只加时长并提示已达上限）；撤销一次回退最后 1h。
  - 任务「操作系统第2章课后题」勾选：XP 80→115（+35）、累计完成 +1；取消勾选 XP 保持 115，再次勾选提示「XP 已发放过」；子步骤勾选 +10XP 同样幂等。
  - 任务「整理本周零花钱账单」点「拆解」新增 3 个「笔记拆解」子任务，再点提示已拆解、不重复添加。
  - 删除账目走二次确认；确认后账目 9→8 且已花同步减少，撤销后按原 index 恢复。
  - 写入 v1 结构存档后刷新：自动迁移为 v2（`source=seed`、`xpDay` 今日、`xpToday=0`），HUD 显示「存档已修复」，自检 12/12 PASS。
- 截图路径：
  - 桌面 1440px 状态页：`campusmate/screenshots/s2-desktop-1440-status.png`
  - 桌面自然语言确认卡：`campusmate/screenshots/s2-desktop-nl-confirm.png`
  - 桌面道具与任务页（表单/来源标签/拆解/撤销条）：`campusmate/screenshots/s2-desktop-quests.png`
  - 桌面存档页 12/12 自检：`campusmate/screenshots/s2-desktop-selfcheck.png`
  - 移动 390px 状态页：`campusmate/screenshots/s2-mobile-390-status.png`
  - 移动 390px 道具与任务页：`campusmate/screenshots/s2-mobile-390-quests.png`
  - 移动 390px 存档页：`campusmate/screenshots/s2-mobile-390-save.png`
- 已知问题：
  1. 撤销为单步内存栈，刷新后清空；任务勾选与拆解故意不进撤销栈（靠取消勾选回退、重拆会去重）。
  2. 自然语言解析是本地关键词规则，未覆盖「十八」「一百二」等中文数字；无金额或无法判定时只提示不写入。
  3. 小票识别按「行尾最后一个数字」取金额，中文大写金额、跨行商品名、折扣行不参与计算。
  4. 学习 XP 每次按整小时折算（0.5h → 5XP），每日上限 30XP 后只累计时长；跨日自动重置依赖 `study.xpDay`。
  5. 390px 下任务「拆解」按钮与 XP 徽标同处一行，长标题会换行，触控热区仍偏小。

### S3（2026-12-22）

- 完成时间：2026-12-22 23:58（Asia/Shanghai）
- Session ID：6b2a9bcb5ba45bbad92af6b8
- Git Commit：`ac36d03 feat(s3): 冒险日记摘要、NOW 纸条与长期规矩统一确认`
- 修改文件：
  - `campusmate/js/seed.js`：schemaVersion 3、`MOODS`、`NOW_NOTE_MAX=200`、`DIARY_TEXT_MAX=120`、`RULE_TEXT_MAX=60`、`preferences.confirmOptionalWrites`、`diary.nowNoteUpdatedAt`。
  - `campusmate/js/storage.js`：v3 归一化（偏好缺省回退、NOW 更新时间缺省、迁移问题提示）。
  - `campusmate/js/model.js`：`setNowNote` / `revertNowNote` / `addDiaryEntry` / `removeDiaryEntry` / `restoreDiaryEntry` / `addRule` / `setRuleEnabled` / `removeRule` / `restoreRule` / `setPreference`，并扩展 `undo()` 的 6 种 S3 撤销 op。
  - `campusmate/js/render.js`：`derive()` 增加 `summary` / `diaryCount` / `ruleEnabled`，重写冒险日记页（摘要卡、NOW 编辑卡、手动日记表单与列表）、传令鸟规矩交互、存档页偏好开关与字段。
  - `campusmate/js/app.js`：新增 `askConfirm()` / `commitWrite()` 统一管道（S2 记账、小票、删除账目、档位切换全部改走该管道）、S3 六个事件处理、自检 12 → 16 项、`CM.debug.getSummary()`。
  - `campusmate/css/styles.css`：摘要格、NOW 编辑区、手动日记表单、规矩操作按钮、偏好块样式与 900/760px 适配。
  - `campusmate/scripts/verify-core.cjs`：加载 `render.js`、v3 迁移断言、追加 S3 用例。
- 预览方式：`cd campusmate` 后 `python -m http.server 4173`，访问 `http://127.0.0.1:4173/`
- 自动化复验：`node campusmate/scripts/verify-core.cjs` 为 57/57 PASS（含 NOW 空值/超长拒绝、日记写入与撤销、摘要派生、规矩增删启停、偏好关闭保留、v2→v3 迁移）。
- 浏览器实测（Chromium 1440×900 / 390×844，`agent-browser`）：
  - `CM.debug.selfCheck()` 16/16 PASS（桌面与移动两个视口），console error 0，`scrollWidth === clientWidth`（390 视口 390/390）。
  - 人工独立复验：从仓库根目录运行 `node campusmate/scripts/verify-core.cjs` 为 57/57 PASS；通过 CDP 在真实 390px 移动模拟下复跑页面自检为 16/16 PASS；已检查桌面日记、传令鸟规矩、移动日记和自检截图。
  - NOW 纸条：改文 54 字后点「保存 NOW」弹确认卡 → 确认后写入 state 与 localStorage，`nowNoteUpdatedAt` 更新、撤销条显示「NOW 纸条 · 更新」；撤销后纸条回到 seed 原文。
  - 手动日记：心情「燃」+ 内容提交弹确认卡 → 确认后 `diary.entries` 3 条、落库 3 条、摘要「手动日记 2 条（今日）」，撤销条「手动日记 · 燃」；空内容提交被拦截且不弹卡。
  - 长期规矩：新增「每周日复盘本周支出并更新 NOW 纸条」→ 4 条且默认启用；点「停用」确认后 `enabled=false` 并落库；删除走强制确认后 3 条，撤销恢复为原位置且保留停用状态；重复规矩与空规矩均被拦截。
  - 统一确认偏好：存档页取消勾选后 `preferences.confirmOptionalWrites=false` 并落库；此时新增规矩直接写入不弹卡（仍可撤销），而自然语言「奶茶 14」仍然强制弹确认卡且未确认前账本不变。
  - v2 → v3 迁移：写入缺 `preferences` 与 `nowNoteUpdatedAt` 的 v2 存档后刷新，HUD 显示「存档结构已按 v3 修复 2 项」，偏好回退默认开启，自检 16/16 PASS。
  - S2 回归：自然语言「食堂晚饭 18」确认后写入 1800 分 `source=nl`，撤销后账本与已花恢复原值。
- 截图路径：
  - 桌面 1440px 冒险日记页：`campusmate/screenshots/s3-desktop-diary.png`
  - 桌面 1440px 传令鸟长期规矩：`campusmate/screenshots/s3-desktop-messenger.png`
  - 桌面统一确认卡（停用规矩）：`campusmate/screenshots/s3-desktop-confirm-rule.png`
  - 桌面 16/16 自检与偏好开关：`campusmate/screenshots/s3-desktop-selfcheck.png`
  - 桌面状态页 NOW 只读预览：`campusmate/screenshots/s3-desktop-status.png`
  - 移动 390px 冒险日记页：`campusmate/screenshots/s3-mobile-390-diary.png`
  - 移动 390px 传令鸟页：`campusmate/screenshots/s3-mobile-390-messenger.png`
  - 移动 390px 状态页：`campusmate/screenshots/s3-mobile-390-status.png`
- 已知问题：
  1. 任务与子步骤完成状态没有时间戳，摘要里的「任务进度」是当前快照而非严格「今日完成数」；如需按日统计，需在 S4 引入 `doneAt`。
  2. 关闭统一确认偏好后，非账务写入直接落库，只靠撤销条回退；刷新页面后单步撤销失效。
  3. NOW 纸条与日记编辑区在写入后会整体重渲染，未保存的输入会被丢弃（无草稿暂存）。
  4. 摘要只统计当日账目与手动日记，跨日历史摘要不保留（派生值不落库的设计取舍）。
  5. 390px 下规矩行的「启用/停用」与删除按钮压缩了规矩文本宽度，长规矩会折成两行。
  6. 自检通过浮层可能短暂遮挡存档页底部说明，建议最终收口阶段调整 toast 位置或缩短停留时间。

### S4（2026-12-23）

- 完成时间：2026-12-23 00:15（Asia/Shanghai）
- Session ID：6b2a9f4b5ba45bbad92af7d2
- Git Commit：`9679b06 feat(s4): 传令鸟早报落库、订阅待确认与导入恢复`
- 修改文件：
  - `campusmate/js/seed.js`：schemaVersion 4、`SOURCES.subscription`、`CHAT_TEXT_MAX`、`CHAT_MESSAGE_CAP`、`finance.pending`、`messenger.briefing`、`chat.messages[].kind/silent`。
  - `campusmate/js/storage.js`：v4 归一化（pending、briefing、消息类型/静默、待确认金额与日期）、`validateImport()` 导入分流、`exportText()`、`backupOverwrite()`、`readScenarioBackup()`、`getInfo()` 扩展备份元信息。
  - `campusmate/js/model.js`：`isSilentTime()`、`addBriefing()` / `revertBriefing()`、`addChatExchange()`、`removeMessage()`、`setChannel()`、`addPendingCharge()` / `addDuePending()` / `confirmPending()` / `dismissPending()` / `restorePending()`，扩展 6 种撤销 op。
  - `campusmate/js/parser.js`：`answerLocal()` 本地关键词问答（余额 / 分类占比 / 续费 / 学习 / 任务）。
  - `campusmate/js/render.js`：传令鸟页（渠道胶囊按钮、静默判定徽标、早报区块）、状态页（到期订阅按钮 + 待确认列表）、冒险日记对话输入与快捷提问、存档页导入导出区块与恢复旧档位入口、`derive()` 增加 `pendingCount` / `briefing`。
  - `campusmate/js/app.js`：渠道切换、早报生成、本地问答、订阅待确认（加入/确认/忽略）、导入导出、恢复旧档位的事件处理；自检 16 → 20 项。
  - `campusmate/css/styles.css`：待确认账单、静默判定、早报区块、导入导出区块、chip 可点击样式与 390px 适配。
  - `campusmate/scripts/verify-core.cjs`：schema 断言升到 v4，追加 S4 用例。
- 自动化复验：`node campusmate/scripts/verify-core.cjs` 为 96/96 PASS。
- 浏览器实测（Chromium headless 1440×900 / 390×844，CDP 驱动）：
  - `CM.debug.selfCheck()` 20/20 PASS：桌面首轮、桌面复跑、390px 移动均为 20/20，FAIL 项为空；390px 下 `scrollWidth === clientWidth === 390`，无页面级横向溢出。
  - 人工独立复验：从仓库根目录运行 `node campusmate/scripts/verify-core.cjs` 为 96/96 PASS；通过 CDP 在真实 390px 移动模拟下复跑页面自检为 20/20 PASS，console error 为 0；已检查移动存档页、桌面自检页、导入覆盖确认卡和移动订阅待确认页。导入校验将 JSON 解析失败、必填结构缺失和可归一化合法对象分开处理，覆盖前使用独立 `overwrite_backup` Key。
  - 传令鸟：渠道「飞书 → QQ」弹确认卡，确认后 `messenger.channel=qq` 且撤销条显示「渠道 · QQ」；早报生成弹确认卡，确认后 `chat.messages` 3 → 4 条、最后一条 `kind=briefing`、`briefing.date=2026-12-23`、`silent=true`（当时 00:10 处于 23:00—07:30 静默时段）；同日再次点击提示「今日早报已生成，已按日期去重」，不弹确认卡也不重复落库。
  - 订阅待确认：把首个订阅扣费日改为昨天后「检查到期订阅」生成 1 笔待确认；「确认入账」二次确认后账本 6 → 7 笔、来源为 `subscription`、待确认 0 笔；撤销可同时回滚账本与待确认（Node 断言覆盖）。
  - 导入分流：粘贴 `{"finance": ` 提示「JSON 解析失败（格式问题，不是字段缺失）」且不弹确认卡；粘贴缺 settings/ledger/subscriptions 的对象提示「结构不完整，缺少 设置 settings、账本 finance.ledger、订阅 subscriptions」；合法 JSON 弹二次确认，确认后覆盖成功并写入 `campusmate_trae_v1_state_overwrite_backup`。
  - 档位恢复：切到「期末Boss周」生成 `campusmate_trae_v1_state_scenario_backup`（`reason=scenario-switch:saver`），存档页「恢复旧档位」由禁用变为可用并显示备份时间/档位；确认恢复后档位回到「平时省钱档」、账目 6 笔，当前存档先写入覆盖备份。
  - 本地问答：390px 下输入「还剩多少钱？」弹确认卡，确认后新增 user + bot 两条消息（3 → 6 含前序早报），回复带出预算/已花/剩余。
- 截图路径：
  - 桌面 1440px 传令鸟页（渠道 + 静默判定 + 早报区块）：`campusmate/screenshots/s4-desktop-messenger.png`
  - 桌面渠道切换确认卡：`campusmate/screenshots/s4-desktop-channel-confirm.png`
  - 桌面早报落库确认卡：`campusmate/screenshots/s4-desktop-briefing-confirm.png`
  - 桌面早报落库后（静默标注）：`campusmate/screenshots/s4-desktop-messenger-after.png`
  - 桌面状态页待确认账单：`campusmate/screenshots/s4-desktop-status-pending.png`
  - 桌面订阅确认入账确认卡：`campusmate/screenshots/s4-desktop-pending-confirm.png`
  - 桌面存档页导入导出区块：`campusmate/screenshots/s4-desktop-save-io.png`
  - 桌面导入覆盖确认卡：`campusmate/screenshots/s4-desktop-import-confirm.png`
  - 桌面档位备份可恢复状态：`campusmate/screenshots/s4-desktop-save-restore.png`
  - 桌面恢复旧档位确认卡：`campusmate/screenshots/s4-desktop-restore-confirm.png`
  - 桌面恢复后存档页：`campusmate/screenshots/s4-desktop-save-restored.png`
  - 桌面 20/20 自检：`campusmate/screenshots/s4-desktop-selfcheck.png`
  - 移动 390px 传令鸟页：`campusmate/screenshots/s4-mobile-390-messenger.png`
  - 移动 390px 状态页待确认：`campusmate/screenshots/s4-mobile-390-status-pending.png`
  - 移动 390px 存档页：`campusmate/screenshots/s4-mobile-390-save.png`
  - 移动 390px 20/20 自检：`campusmate/screenshots/s4-mobile-390-selfcheck.png`
  - 移动 390px 本地问答落库：`campusmate/screenshots/s4-mobile-390-chat.png`
- 已知问题：
  1. 订阅「确认入账」只写账本，不自动顺延 `nextChargeDate`；同一订阅忽略后仍可在下一次「检查到期订阅」重新加入。
  2. 早报去重只按本地日期，没有「已读 / 已推送」状态机；理论上改系统时间可绕过。
  3. 静默时段只做判定与展示，暂不支持在 UI 内编辑 start/end（仍由 seed 提供）。
  4. 本地规则问答是关键词匹配，未覆盖中文数字、多轮上下文与闲聊；未命中关键词时只提示支持范围。
  5. 导入与档位恢复会整体替换 state，不进入单步撤销；回退依赖覆盖备份（存档页 KV 显示备份时间）。
  6. 390px 下存档页 KV 已改两列，但导入导出区块仍偏长；toast 偶发遮挡底部说明（历史遗留）。

### S5（2026-12-23）

- 完成时间：2026-12-23（Asia/Shanghai）
- Session ID：`6b2aa2d15ba45bbad92af8a3`（TRAE 日志标注为“本轮会话附件目录 ID”，不是已核实的比赛 Session ID；提交材料前需在 TRAE 会话列表核对真实会话 ID）
- Git Commit：`feat(s5): 本地后端骨架、Markdown/SQLite 导出与实验 Webhook`（提交哈希以 Git 历史为准）
- 修改文件：
  - 新增 `campusmate/js/exporters.js`：`buildMarkdown()` / `buildSqlDump()` / `buildWebhookPayload()` 纯函数，浏览器挂 `CM.exporters`，Node 走 `module.exports`，前后端复用。
  - 新增 `campusmate/server/index.js`：零依赖本地后端，静态托管 + `GET /api/health`、`POST /api/export/markdown`、`POST /api/export/sqlite`、`POST /api/webhook/experimental`；目录穿越与 `server/`、`scripts/` 源码目录一律拒绝。
  - 新增 `campusmate/.env.example`：主机/端口/本地令牌/输出目录/Webhook 开关 + 3 个未使用占位密钥说明。
  - 新增 `campusmate/scripts/verify-server.cjs`：21 项后端接口断言（临时端口、临时 data 目录、结束后清空）。
  - 修改 `campusmate/index.html`：引入 `js/exporters.js`（仍无 fetch、无模块）。
  - 修改 `campusmate/js/render.js`：存档页新增「S5 · 本地后端与导出」区块（三个按钮 + 载荷预览 + 接口折叠说明），范围清单更新为 S5 已完成。
  - 修改 `campusmate/js/app.js`：新增 `downloadText()` / `onExportMarkdown()` / `onExportSql()` / `onWebhookPreview()` 与事件绑定；自检 20 → 23 项；启动日志改为 S5。
  - 修改 `campusmate/css/styles.css`：`.s5-block`、`.hook-preview`、`.s5-detail` 样式。
  - 修改 `campusmate/scripts/verify-core.cjs`：加载 `exporters.js`，新增 15 项导出断言（96 → 111）。
  - 修改 `.gitignore`：忽略 `campusmate/server/out/` 与 `*.sqlite3`。
- 自动化复验：
  - `node campusmate/scripts/verify-core.cjs`：111/111 PASS（含 Markdown 小节与金额两位小数、SQL 建表/整数分/INSERT 数量/单引号转义、Webhook 实验标记与「载荷不含外部地址」）。
  - `node campusmate/scripts/verify-server.cjs`：21/21 PASS（健康检查、静态托管、源码目录 403、目录穿越拦截、Markdown/SQLite 导出、非法 JSON 400、缺 state 400、非 POST 405、未知接口 404、Webhook 默认 503、令牌 401、`X-CampusMate-Demo` 400、outbox 落盘）。
  - 人工独立复验：从仓库根目录复跑 `verify-core.cjs` 为 111/111、`verify-server.cjs` 为 21/21；通过 CDP 在真实 390px 移动模拟下复跑页面自检为 23/23，console error 为 0。检查后端源码确认仅监听 `127.0.0.1`、API 有 2MB Body 限制与可选 Token、静态服务屏蔽 `server/` 和 `scripts/`、无出站请求；`server/out/` 与 `*.sqlite3` 均被 `.gitignore` 命中，仓库无 `.env` 和密钥文件。
- 浏览器实测（Chromium headless，CDP 驱动，`http://127.0.0.1:4180/`）：
  - 桌面 1440×900：`CM.debug.selfCheck()` 23/23 PASS，FAIL 为空，console error 0，`scrollWidth === clientWidth === 1440`。
  - 移动 390×844：23/23 PASS，`scrollWidth === clientWidth === 390`，无页面级横向溢出。
  - `file://` 纯静态回归（390 视口）：23/23 PASS，console error 0，说明 S5 未破坏双击运行方式；导出全部在客户端本地完成。
  - 生成物长度：Markdown 2112 字符、SQL 脚本 6025 字符（seed 档位）。
- 后端实测（本机 127.0.0.1:4180）：
  - `GET /api/health` 返回 `mode=local-only`、`webhook.enabled=false`。
  - `POST /api/export/markdown` 返回 3678 B Markdown，含概览（预算 ¥1,800.00 / 已花 ¥113.90 / 剩余 ¥1,686.10 / HP 93.7%）、账本、任务等 10 节。
  - `POST /api/export/sqlite` 返回 `format=sqlite3`，同时写出 `server/out/campusmate-export-2026-12-23.sql` 与 `.sqlite3`；用 `node:sqlite` 打开查询：`ledger=6 tasks=3 task_steps=2 subscriptions=3 diary=2 chat=3 rules=3 meta=13`，`amount_cents` 为 `1400 / 990` 等整数分。
  - Webhook 默认关闭返回 503；`verify-server.cjs` 覆盖开启后需 `X-CampusMate-Demo: 1`，载荷只追加 `server/out/webhook-outbox.jsonl`，未发出任何出站请求。
- 截图路径：
  - 桌面 1440px 23/23 自检：`campusmate/screenshots/s5-desktop-selfcheck.png`
  - 桌面 S5 导出区与 Webhook 载荷预览：`campusmate/screenshots/s5-desktop-export.png`
  - 移动 390px 23 项自检：`campusmate/screenshots/s5-mobile-390-selfcheck.png`
  - 移动 390px S5 导出区：`campusmate/screenshots/s5-mobile-390-export.png`
  - 移动 390px 存档页整页：`campusmate/screenshots/s5-mobile-390-save.png`
- 已知问题：
  1. 导出是一次性快照，不含撤销栈、备份 Key 内容和 localStorage 原始字节；需要最新数据要重新导出。
  2. 前端「预览 Webhook 载荷」只渲染 JSON，不调用本地后端；真实落盘需手动 `POST /api/webhook/experimental`。
  3. 后端不做存档持久化与业务写入，刷新或换端仍依赖浏览器 localStorage。
  4. `node:sqlite` 在 Node 22.18 可用但会打印 ExperimentalWarning；低版本 Node 只导出 `.sql` 脚本。
  5. `.env` 解析仅支持简单 `KEY=VALUE`，不支持变量展开、多行值与注释行内注释。
  6. 后端除可选固定令牌外无限流/HTTPS；只应监听 `127.0.0.1`，不要改成 `0.0.0.0`。
  7. 390px 下 Webhook 预览为限高滚动区，长载荷需要内部滚动查看。

## S5 交接（下一轮入口）

- 先读：`PROGRESS.md`、`HANDOFF.md`、`campusmate/js/seed.js`、`campusmate/js/storage.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/exporters.js`、`campusmate/server/index.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`。
- 数据约定：金额一律整数分；日期 ISO；HP、EXP、等级、完成数、日记摘要、剩余天数全部运行时派生；XP 只在首次完成时发放并由 `xpGranted` 去重。
- 存储：单 Key `campusmate_trae_v1_state`，当前 `schemaVersion=4`；再改结构继续升版本并在 `normalize()` 内补迁移。
- 统一写入管道：任何写操作仍走 `askConfirm({ mandatory })` → 模型函数 → `commitWrite({ undo, note, toast })`。
- 导出约定：`js/exporters.js` 是唯一导出实现，浏览器与 Node 共用；新增导出格式只加纯函数，不在页面里另写拼装逻辑。
- 后端约定：`campusmate/server/` 只做本地导出与实验载荷落盘，不持久化存档、不写业务数据、不发起出站请求；默认可不启动。
- 自检基线：`CM.debug.selfCheck()` 必须继续保持 23 项全 PASS；新增功能请追加检查项而不是替换。

## 收尾与提交交接（S6 入口）

- 先读：`PROGRESS.md`、`HANDOFF.md`、`campusmate/js/exporters.js`、`campusmate/server/index.js`、`campusmate/scripts/verify-server.cjs`。
- 数据红线：金额整数分、日期 ISO、派生值不落库、XP 幂等、`preferences.confirmOptionalWrites` 只影响非账务写入；S5 未改 `schemaVersion`，仍为 v4。
- S5 提交文件：`js/exporters.js`、`server/index.js`、`.env.example`、`index.html`、`render.js`、`app.js`、`styles.css`、`scripts/verify-core.cjs`、`scripts/verify-server.cjs`、`.gitignore`、5 张 S5 截图、`PROGRESS.md`、`HANDOFF.md`、`README.md`；不提交 `server/out/`、`*.sqlite3` 或 `.env`。
- 提交前自检：`node campusmate/scripts/verify-core.cjs`（111 项）、`node campusmate/scripts/verify-server.cjs`（21 项）、浏览器 `CM.debug.selfCheck()`（23 项）。
- 提交建议：单次提交 `feat(s5): 本地后端骨架、Markdown/SQLite 导出与实验 Webhook`；不要提交 `.env`、`server/out/`、`*.sqlite3`。
- 材料收尾项：录屏/演示脚本补 S5 导出段落、确认 390px 截图、核对提交树中无密钥与运行产物。

## 变更日志

- 2026-12-22：从 `C:\Users\28894\Desktop\实现` 复制 D 版三份文档和两张参考截图到 `reference/d-version/`。
- 2026-12-22：初始化 `campusmate/` 代码目录、进度文件、交接文件和 Git 忽略规则。
- 2026-12-22：完成 S1，新增 `campusmate/index.html`、`css/styles.css`、`js/seed.js`、`js/storage.js`、`js/render.js`、`js/app.js` 与三张验收截图；实现五页只读渲染、三皮肤/三档位、单 Key 存储、损坏备份、`CM.debug.selfCheck()`。
- 2026-12-22：S1 提交为 `f3de62c feat(s1): 像素掌机外壳与五页只读渲染`。
- 2026-12-22：完成 S2，新增 `campusmate/js/model.js`、`campusmate/js/parser.js` 与七张验收截图；实现自然语言/手动/小票三条记账路径（确认卡 + 撤销）、A/B/Y 快捷操作、学习 XP 每日上限、任务与子任务勾选和本地预设拆解、删除账单二次确认，自检从 6 项扩展到 12 项全 PASS。
- 2026-12-22：schemaVersion v1→v2，`normalize()` 补齐 `ledger[].source`、`study.xpDay`、`study.xpToday`，旧存档刷新后自动迁移并保留原数据。
- 2026-12-22：人工复验 S2，新增 `campusmate/scripts/verify-core.cjs` 固化 29 项核心纯逻辑断言，同步更新 S2 验收状态与 S3 交接。
- 2026-12-22：完成 S3，`schemaVersion` v2→v3，新增 `preferences.confirmOptionalWrites` 与 `diary.nowNoteUpdatedAt`；新增今日冒险摘要（派生）、NOW 纸条编辑落库、手动日记增删、长期规矩增删启停，并沉淀 `askConfirm()` + `commitWrite()` 统一确认/撤销管道；自检 12 → 16 项，核心断言 29 → 57 项，新增 8 张 S3 截图。
- 2026-12-22：S3 实测发现并修复 `model.setNowNote()` 未返回 `note` 导致保存后组装撤销配置抛异常、数据未落库的问题。
- 2026-12-23：人工复验 S3，57 项 Node 断言与 390px 浏览器 16 项自检均通过，更新 S3 验收状态与 S4 交接。
- 2026-12-23：完成 S4，`schemaVersion` v3→v4，新增 `finance.pending`、`messenger.briefing`、`chat.messages[].kind/silent`；实现传令鸟早报落库与按日去重、静默时段判定、渠道切换、本地规则问答、订阅待确认账单、导入三类分流与旧档位恢复；自检 16 → 20 项，核心断言 57 → 96 项，新增 17 张 S4 截图。
- 2026-12-23：S4 实测修复两处问题——自检/截图脚本需在直接改 state 后显式 `CM.render.renderAll()` 才能刷新面板；早报元信息重复显示日期（改为只显示时间）。
- 2026-12-23：人工复验 S4，96 项 Node 断言与真实 390px 浏览器 20 项自检均通过，检查导入覆盖备份、订阅待确认和移动端存档页，更新 S4 验收状态与 S5 交接。
- 2026-12-23：完成 S5（不升 schemaVersion，仍为 v4），新增 `js/exporters.js`、`server/index.js`、`.env.example`、`scripts/verify-server.cjs`；存档页接入 Markdown / SQLite 脚本下载与 Webhook 载荷预览，本地后端提供 health/两个导出接口与默认关闭的实验 Webhook；自检 20 → 23 项，核心断言 96 → 111 项，后端断言 21 项，新增 5 张 S5 截图。
- 2026-12-23：S5 实测：1440 / 390 / `file://` 三种运行方式均 23/23 PASS 且 console error 为 0；`node:sqlite` 导出 `.sqlite3` 后查询 ledger=6、meta=13，验证整数分方案可用；目录穿越与 `server/` 源码目录访问均被拒绝。
- 2026-12-23：S5 依赖边界确认：零 npm 依赖、无 fetch、无 CDN，`file://` 双击运行方式未受影响；未提交任何真实密钥，`.env` 与 `server/out/` 已被忽略。
- 2026-12-23：人工复验 S5，核心 111 项、后端 21 项与真实 390px 浏览器 23 项自检均通过；确认目录穿越防护、本地 Webhook outbox、SQLite 产物忽略和 `.env.example` 占位符安全。
