# CampusMate D 版开发总进度

- 比赛：TRAE 全国大学生创造力大赛
- 当前日期：2026-12-23
- 建议交稿：2026-12-24 前完成材料，2026-12-25 截止
- 当前视觉基线：D 版像素掌机 RPG 风
- 代码目录：`campusmate/`

## 当前状态

| 项目 | 内容 |
|---|---|
| 当前阶段 | S4 待开工（传令鸟、订阅 pending、导入导出与档位恢复） |
| 状态 | S3 已完成并通过人工复验，可开启 S4 |
| 当前存储 Key | `campusmate_trae_v1_state`（schemaVersion v3）；损坏备份 `campusmate_trae_v1_state_corrupt_backup`；档位切换备份 `campusmate_trae_v1_state_scenario_backup` |
| 预览方式 | `cd campusmate` 后执行 `python -m http.server 4173`，访问 `http://127.0.0.1:4173/`；也可直接双击 `campusmate/index.html`（无模块和 fetch，file:// 可运行） |
| Git 基线提交 | S3 提交见 Git 历史；上一阶段为 `5e87a57 feat(s2): 记账确认卡、快捷记账撤销与任务 XP 防刷` |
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

## 阶段计划

| 阶段 | 目标 | 状态 | Session ID | Git 提交 | 验收结果 |
|---|---|---|---|---|---|
| S1 | 掌机外壳、五页结构、皮肤与档位、只读 seed、基础存储和自检 | 完成（人工复验通过） | 6b2a93085ba45bbad92af546 | `f3de62c feat(s1): 像素掌机外壳与五页只读渲染` | 自检 6/6 PASS；1440/390 无横向溢出；损坏 JSON 备份回退通过 |
| S2 | 记账确认、A/B/Y、小票模拟、任务拆解、XP 防刷与预算联动 | 完成（人工复验通过） | 6b2a96f65ba45bbad92af5fb | `5e87a57 feat(s2): 记账确认卡、快捷记账撤销与任务 XP 防刷` | 浏览器自检 12/12 PASS；固化核心断言 29/29 PASS；v1→v2 迁移、撤销、非法输入与 XP 幂等通过 |
| S3 | 冒险日记、每日摘要、长期规矩、NOW 纸条、统一确认偏好 | 完成（人工复验通过） | 6b2a9bcb5ba45bbad92af6b8 | `feat(s3): 冒险日记摘要、NOW 纸条与长期规矩统一确认` | 浏览器自检 16/16 PASS；固化核心断言 57/57 PASS；v2→v3 迁移、NOW/日记/规矩增删启停与撤销、偏好开关通过 |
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
- Git Commit：未提交；建议提交信息 `feat(s3): 冒险日记摘要、NOW 纸条与长期规矩统一确认`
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

## S4 交接（下一轮入口）

- 先读：`PROGRESS.md`、`HANDOFF.md`、`campusmate/js/storage.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`。
- 数据约定：金额一律整数分；日期 ISO；`dayLeft`、HP、EXP、等级、完成数、日记摘要全部运行时派生；XP 只在首次完成时发放并由 `xpGranted` 去重。
- 存储：单 Key `campusmate_trae_v1_state`，当前 `schemaVersion=3`；再改结构继续升版本并在 `normalize()` 内补迁移。
- 统一写入管道：新增任何写操作都用 `askConfirm({ mandatory })` → 模型函数 → `commitWrite({ undo, note, toast })`，不要绕开确认/撤销。
- S4 要接的写入路径：
  - 传令鸟：消息预览落库（`chat.messages` 追加）、渠道切换 `messenger.channel`、静默时段判定与早报去重。
  - 订阅：到期账单进入 pending 确认流（新增 pending 结构需升 schemaVersion）。
  - 导入导出：JSON 解析失败与结构不完整分开提示，导入覆盖前确认并备份。
- 不要顺手做 S5 的本地后端、真实 OCR、大模型与 Webhook。
- 自检基线：`CM.debug.selfCheck()` 必须继续保持全部 PASS；新增功能请追加检查项而不是替换。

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
