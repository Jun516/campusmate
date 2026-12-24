# CampusMate D 版开发总进度

- 比赛：TRAE 全国大学生创造力大赛
- 当前日期：2026-12-24
- 建议交稿：2026-12-24 前完成材料，2026-12-25 截止
- 当前视觉基线：D 版像素掌机 RPG 风
- 代码目录：`campusmate/`

## 当前状态

| 项目 | 内容 |
|---|---|
| 当前阶段 | S7.1 飞书每日定时主动推送已通过本机真机验收；下一步云部署/稳定定时与参赛材料 |
| 状态 | S1–S7.2 已完成；S6.4 `1f0b46a`、S6.5 `822437f`、S6.6 + S6.6.1 `bdb26d4`、S6.6.3 `4f53ee3`、S7.1 `1a3c581` 已提交，S7.2 待提交（基线 `fc24b7c`）。S7.2 复跑核心 **276/276**、后端 **245/245**、浏览器自检 **42/42**（390×844 与 1440×900）；2026-12-24 13:17 手动飞书简报成功，13:20:26 定时发送成功，Qiu 确认数据正常互通 |
| 当前存储 Key | `campusmate_trae_v1_state`（schemaVersion v6，含 `preferences.confirmChatWrites` 与 `finance.learnedRules`）；损坏备份 `campusmate_trae_v1_state_corrupt_backup`；档位切换备份 `campusmate_trae_v1_state_scenario_backup`；导入/档位恢复/远端覆盖前备份 `campusmate_trae_v1_state_overwrite_backup`；S6.5 补存失败快照 `campusmate_trae_v1_unflushed_snapshot` |
| 预览方式 | 纯静态：`cd campusmate` 后执行 `python -m http.server 4173`，访问 `http://127.0.0.1:4173/`；或直接双击 `campusmate/index.html`。完整集成模式：`node campusmate/server/index.js` 后访问 `http://127.0.0.1:4180/`（SQLite 同步 + AI/OCR/推送代理） |
| Git 基线提交 | `1a3c581`（S7.1 已提交；父提交 `4f53ee3`） |
| 最近更新 | 2026-12-24 |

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
32. S6 冻结为“可现场演示的真实集成闭环”：SQLite 状态持久化、OpenAI 兼容大模型代理、视觉小票 OCR、飞书/企微手动推送、用户修正后的记账分类规则学习；不做多用户账号。
33. 大模型与 OCR 只能生成建议或结构化草稿，不能绕过确认卡直接写账；所有账务、删除、导入覆盖和订阅确认仍走既有 `askConfirm()` + `commitWrite()` 管道。
34. 第三方密钥、模型地址和群 Webhook 只允许存在于服务端 `.env` 或服务端配置；前端只能获得“是否已配置”的布尔状态，不能读取完整密钥/Webhook。
35. S6 消息通道只做飞书自定义机器人与企业微信群机器人的单向手动推送；QQ、个人微信、公众号订阅通知、双向应用机器人和常驻定时任务不进入本轮。
36. Markdown 双向同步、夜间自动整理、订阅扣费日自动顺延、多用户账号、完整 Agent/MCP/技能系统、支付/银行/爬虫均进入赛后 Backlog，不默认承诺为 S7。
37. schemaVersion 从 v4 升到 v5：新增 `finance.learnedRules`，全部在 `normalize()` 内做缺省迁移；学习规则只记关键词（2–12 字），不记金额、日期和长整句。
38. S6 前后端共用同一份业务纯函数：`server/shared.js` 用 `vm` 加载 `js/seed.js` / `js/parser.js` / `js/storage.js`，服务端写入前复用 `normalize()` 并额外硬校验必填字段与版本，避免两套金额/存档逻辑。
39. SQLite 存储优先 `node:sqlite`（数据文件 `server/data/campusmate.sqlite3`），不可用时回退 JSON 文件；每次覆盖前保留上一版，最多保留 10 个版本（`state_versions` 表或 `server/data/backups/`）。
40. 后端密钥只在服务端：`GET /api/health` 仅返回各能力 `configured` 布尔值、存储模式与数据目录名；AI/OCR/通知错误信息统一脱敏（不含 Key、Authorization、Webhook URL）。
41. 大模型/OCR 只能返回文本或待确认草稿：`/api/ai/chat` 的 `suggestion` 与 `/api/ai/receipt-ocr` 的 `receipt` 都经 `amountToCents` / `parseOcrResult` 转整数分，前端必须走确认卡与 `commitWrite()` 才能落账。
42. S6 自动化测试全部 mock `fetch`（`start({ fetchImpl })`），不访问真实模型、OCR 或群机器人；截图所需的成功态由本地 mock 服务提供，真实凭证由用户手动验收。
43. 自检继续只追加不替换：S6 在 23 项基础上追加 4 项（学习规则优先级与回退、取消确认不学习、S6 后端同步模式、配置脱敏与 OCR 整数分），共 27 项。
44. schemaVersion 从 v5 升到 v6：新增 `preferences.confirmChatWrites`（默认 `true`），v5→v6 迁移、缺失与非法值回退都在 `normalize()` 内完成，旧存档不动其他字段。
45. 确认策略集中在 `model.confirmPolicy(state, kind)`：账务 / 删除 / 导入 / 恢复 / 订阅恒定 `mandatory`，非账务写入受 `confirmOptionalWrites` 控制，普通对话额外受 `confirmChatWrites` 控制，禁止在调用点各写一套判断。
46. 聊天滚动采用「渲染前记录 + 渲染后恢复 + 显式吸底标记」：只有刚发送/刚写入新一轮或原本接近底部才滚到底；普通状态刷新保持用户上滑位置；切回冒险日记定位最新消息。
47. 传令鸟长期规矩只保存文本，不实现每分钟推送、浏览器 `setInterval` 假推送或前端定时器；S6 群推送仍为手动单向触发。
48. S6.4 微信网关默认关闭（`CAMPUSMATE_WECHAT_ILINK_ENABLED=0`），不自动连接真实微信；只有显式启动 `/api/wechat/gateway/start` 才长轮询，停止或退出进程即结束。
49. 微信 iLink 字段差异集中在 `server/wechat-ilink.js`；`botToken` / `ilinkBotId` / 游标 / 配对码 / 会话 / `context_token` / 去重集合 / 草稿统一写 `server/data/wechat-gateway.json`，不进入前端主存档、业务导出或 Git。
50. 微信记账先出草稿（4 位编号、15 分钟过期、绑定微信用户），只有本人「确认 编号」才经服务端 `model.addLedger()` 写入；确认 / 取消 / 重复消息 ID 均幂等，不产生第二笔账。
51. 微信只读查询复用 `render.derive()` 与 `parser.answerLocal()`；记账解析复用 `parser.parseNl()` 与学习规则；服务端写账前 `normalize()` 并保留覆盖前版本备份，不新增一套金额 / 分类 / XP 规则。
52. 未配对消息只回复配对提示，不进入问答、解析或记账；`context_token` 只在配对成功后缓存，缺少时明确提示「会话凭证已过期」而不伪造成功。
53. 长轮询超时 / 5xx / 401 / 403 / 频控使用有限退避（2s / 5s / 10s / 30s）；401/403 停止轮询并标记会话失效；错误文案与健康检查不含 botToken、Authorization、二维码敏感参数或绝对路径。
54. 二维码优先由服务端本地 `qrcode` 依赖渲染成图片；未安装时退化为展示接口原始扫码内容与手动 botToken 说明，不引用外部二维码 API。

## 阶段计划

| 阶段 | 目标 | 状态 | Session ID | Git 提交 | 验收结果 |
|---|---|---|---|---|---|
| S1 | 掌机外壳、五页结构、皮肤与档位、只读 seed、基础存储和自检 | 完成（人工复验通过） | 6b2a93085ba45bbad92af546 | `f3de62c feat(s1): 像素掌机外壳与五页只读渲染` | 自检 6/6 PASS；1440/390 无横向溢出；损坏 JSON 备份回退通过 |
| S2 | 记账确认、A/B/Y、小票模拟、任务拆解、XP 防刷与预算联动 | 完成（人工复验通过） | 6b2a96f65ba45bbad92af5fb | `5e87a57 feat(s2): 记账确认卡、快捷记账撤销与任务 XP 防刷` | 浏览器自检 12/12 PASS；固化核心断言 29/29 PASS；v1→v2 迁移、撤销、非法输入与 XP 幂等通过 |
| S3 | 冒险日记、每日摘要、长期规矩、NOW 纸条、统一确认偏好 | 完成（人工复验通过） | 6b2a9bcb5ba45bbad92af6b8 | `ac36d03 feat(s3): 冒险日记摘要、NOW 纸条与长期规矩统一确认` | 浏览器自检 16/16 PASS；固化核心断言 57/57 PASS；v2→v3 迁移、NOW/日记/规矩增删启停与撤销、偏好开关通过 |
| S4 | 传令鸟早报与静默判定、渠道切换、本地规则问答、订阅待确认、导入导出与档位恢复 | 完成（人工复验通过） | 6b2a9f4b5ba45bbad92af7d2 | `9679b06 feat(s4): 传令鸟早报落库、订阅待确认与导入恢复` | 浏览器自检 20/20 PASS（390 实测）；核心断言 96/96 PASS；v3→v4 迁移、早报去重、静默判定、渠道/订阅撤销、导入分流与档位恢复通过 |
| S5 | 可选本地后端骨架、`.env.example`、Markdown/SQLite、Webhook 实验接口 | 完成（人工复验通过） | `6b2aa2d15ba45bbad92af8a3`（TRAE 标注为附件目录 ID，提交比赛材料前需在会话列表核对） | `caeb181 feat(s5): 本地后端骨架、Markdown/SQLite 导出与实验 Webhook` | 人工复跑核心 111/111、后端 21/21、390px 浏览器 23/23；导出、目录穿越防护、Webhook 本地 outbox 与产物忽略规则通过 |
| S6 | SQLite 同步、AI/OCR 代理、飞书/企微推送、记账规则学习 | 完成（人工复验通过） | `6b2b7ec577828a95927f98ab`（TRAE 会话附件目录 ID，提交材料前需在会话列表核对） | `69bcaa3 feat(s6): SQLite 状态同步、AI/OCR 代理、群机器人推送与记账规则学习` | 主助手复跑核心 148/148、后端 57/57、真实 390px CDP 自检 27/27；确认写接口鉴权、密钥脱敏、AI/OCR 不直接写账、`.env`/`server/data` 忽略；真实凭证由用户本地验收 |
| S6.1 | 普通对话确认偏好、聊天滚动吸底、传令鸟定时误导文案 | 完成（人工复验通过） | `6b2b7ec577828a95927f98ab`（同一会话续跑） | `fix(s6.1): 拆分聊天确认偏好、修复聊天滚动并澄清无定时推送` | 主助手复跑核心 170/170、后端 58/58、390px CDP 整体 31/31；临时滚动夹具清理后存档仍为 3 条消息/2750B，无横向溢出、console error 0；未新增定时调度 |
| S6.2 | 同步冲突决策、覆盖前备份、有限重试、keepalive 补存与错误文案 | 完成（人工复验通过） | 同会话续跑 | `3ea0ed4`（S6.2 提交） | 核心 199/199、后端 62/62、浏览器自检 34/34；旧远端不覆盖本地、400 不无限重试、重启指引只出现一次 |
| S6.3 | 移除企业微信，飞书 / QQ 单向推送，QQ err_code 兼容 | 完成（人工复验通过） | 同会话续跑 | `b96214a`（S6.3 提交） | 核心 211/211、后端 88/88、浏览器自检 36/36；旧 wecom 回退飞书、QQ 频控/额度不提示重启 |
| S6.4 | 微信 iLink 实验性双向网关（mock 闭环） | 完成，独立复验通过 | 同会话续跑 | `1f0b46a` | 核心 218/218、后端 164/164、浏览器自检 38/38（390/1440）；扫码/配对/草稿/确认/解绑与错误分类全部 mock 验证 |
| S6.5 | 单用户状态乐观锁：revision + 409，阻止旧标签页覆盖微信新账 | 完成，本地复验通过 | 同会话续跑 | `822437f` | 核心 231/231、后端 183/183、浏览器自检 39/39（390/1440）；旧 revision PUT 返回 409 且微信账目不丢，最新 revision 写入成功，重复确认不重复入账 |
| S6.6 | 微信受限大模型问答与记账意图草稿 | 完成，独立复验通过 | 同会话续跑 | `bdb26d4` | 核心 232/232、后端 204/204（含 S6.6.1）、浏览器自检 40/40（390/1440）；命令/查询/parser 优先，模型只回复或给 suggestion，非法 JSON/超时/网络错误均降级且只回复一次；上下文 6 轮内存上限；`context_token` 改为仅内存 |
| S6.6.1 | 微信网关原子写入重试 + 协议/存储错误分离 | 完成，连续 10 次服务端测试通过 | 同会话续跑 | `bdb26d4` | 后端 204/204 × 10 次、核心 232/232；EPERM/EBUSY/EACCES 最多重试 5 次（20/40/80/160/320ms），临时文件名含 pid+序号+随机串；storage 错误独立暴露，不再覆盖 auth / rate-limit / timeout |
| S6.6.3 | 微信“不支持写操作意图”确定性拦截（真机验收修复） | 完成，独立复验通过 | 同会话续跑 | `4f53ee3` | 后端 219/219 × 5 次、核心 232/232；“删除任务”等返回固定拒绝，不再被 answerLocal 的“任务”关键词误判；只读任务进度、记账草稿、确认/取消、配对均不受影响 |
| S7.1 | 飞书每日定时简报：本机调度、页面开关/时间/状态/立即试发 | 完成，独立复验与真机验收通过 | 同会话续跑 | `1a3c581` | 核心 240/240、后端 245/245 × 5 次、浏览器 41/41；2026-12-24 13:17 手动发送成功、13:20:26 定时发送成功；默认关闭、当天成功去重、失败退避、错误脱敏、只读业务存档，手动试发不影响当天定时去重 |
| S7.2 | 前端长列表内部滚动、订阅/任务/子步骤录入与删除闭环、本月统计口径、NOW 双向跳转（含 S7.2.1 精准滚动定位） | 完成，待独立复验 | 同会话续跑 | 待提交（基线 `fc24b7c`） | 核心 276/276、后端 245/245、浏览器自检 42/42（390×844 与 1440×900 无横向溢出、console error 0）；390px 实测新增订阅/任务/子步骤 + 删除二次确认 + 撤销恢复全部通过；S7.2.1 新行精准定位且外层页面不跳动 |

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

### S6（2026-12-23）

- 完成时间：2026-12-23（Asia/Shanghai）
- Session ID：`6b2b7ec577828a95927f98ab`（TRAE 标注为“本轮会话附件目录 ID”，不是已核实的比赛 Session ID；提交材料前需在 TRAE 会话列表核对真实会话 ID）
- Git Commit：待主助手复验后提交（建议 `feat(s6): SQLite 同步、AI/OCR 代理、群机器人推送与记账规则学习`）
- 修改/新增文件：
  - 新增 `campusmate/js/sync.js`：前端同步层（health/state 探测、远端加载与初始化上传、防抖保存、AI/OCR/通知调用、`file://` 与后端不可用降级）。
  - 新增 `campusmate/server/config.js`：`.env` 解析与服务端配置（强制回环监听、能力布尔状态、超时与 Body 上限）。
  - 新增 `campusmate/server/shared.js`：用 `vm` 加载 `js/seed.js` / `parser.js` / `storage.js`，前后端共用 `normalize` / 金额解析 / OCR 草稿校验。
  - 新增 `campusmate/server/store.js`：`node:sqlite` 优先、JSON 文件回退的状态存储，覆盖前保留最近 10 版。
  - 新增 `campusmate/server/ai.js`：OpenAI 兼容 `/chat/completions` 代理（对话 + 视觉 OCR）、超时、脱敏与 `fallback` 降级。
  - 新增 `campusmate/server/notify.js`：飞书文本 / Markdown 卡片（含可选签名）与企业微信 Markdown 群机器人适配、失败处理。
  - 重写 `campusmate/server/index.js`：新增 `GET/PUT /api/state`、`POST /api/ai/chat`、`POST /api/ai/receipt-ocr`、`POST /api/notify/test`、`POST /api/notify/briefing`；保留 S5 导出与实验 Webhook；健康检查脱敏。
  - 修改 `campusmate/js/seed.js`：schemaVersion 5、`LEARNED_MATCH_MIN/MAX`、`LEARNED_RULE_CAP`、`LEARNED_MATCH_TYPES`、`finance.learnedRules` 默认值。
  - 修改 `campusmate/js/storage.js`：v5 归一化学习规则（长度/分类/类型/启用/计数），迁移问题提示。
  - 修改 `campusmate/js/parser.js`：`matchLearnedRule()` / `detectCategory(text, rules)` 学习规则优先、`parseNl/parseReceipt` 支持规则与 `learnedRuleId`、新增 `parseOcrResult()`（整数分 / 日期 / 警告）。
  - 修改 `campusmate/js/model.js`：`buildLearnedRule()` / `addLearnedRule()` / 启停 / 删除 / 恢复 / 替换 / 命中计数，新增 5 种撤销 op。
  - 修改 `campusmate/js/render.js`：存档页 S6 区块（同步状态、立即保存、能力配置、学习规则列表）、道具页 OCR 上传、传令鸟页推送按钮与结果区、范围清单。
  - 修改 `campusmate/js/app.js`：启动同步探测与远端加载、保存防抖同步、AI 优先问答与本地回退、OCR 压缩上传 + 可编辑确认卡、推送/学习规则事件、自检 23 → 27 项。
  - 修改 `campusmate/index.html`：引入 `js/sync.js`。
  - 修改 `campusmate/css/styles.css`：S6 同步区块、能力网格、学习规则、OCR、推送结果与可编辑确认卡样式（含 420px 适配）。
  - 修改 `campusmate/.env.example`：补全 LLM/Vision/飞书/企微/Token/数据目录与可选超时说明。
  - 修改 `campusmate/scripts/verify-core.cjs`：schema 断言升 v5，新增 37 项 S6 断言（111 → 148）。
  - 修改 `campusmate/scripts/verify-server.cjs`：新增状态 API/备份/脱敏/AI 降级/OCR 校验/通知 payload 等 36 项（21 → 57）。
  - 新增 `campusmate/README.md`：Node 要求、启动命令、`.env` 说明、备份位置、降级行为、飞书/企微注意事项、测试与演示路径。
  - 修改 `README.md`：目录说明与快速开始指向 `campusmate/README.md`。
- 自动化复验：
  - `node campusmate/scripts/verify-core.cjs`：**148/148 PASS**（含 v4→v5 迁移与默认值、学习规则优先/停用/删除回退、取消确认不学习、重复与非法关键词拒绝、OCR 草稿整数分与非法金额拒绝、金额仍为整数分）。
  - `node campusmate/scripts/verify-server.cjs`：**57/57 PASS**（含状态保存/读取/非法拒绝、覆盖前备份与版本表、health 脱敏、AI 未配置/超时/上游 5xx/非法 JSON/网络失败降级、OCR 非图片/超大/非法 JSON、飞书签名与企微 Markdown payload、未配置 503、上游失败 502 且不回显 Webhook、临时目录清理）。
  - 主助手独立复验：从仓库根目录复跑上述两组测试分别为 148/148、57/57；通过 CDP 在真实 390px 移动模拟下复跑 `CM.debug.selfCheck()` 为 27/27，`scrollWidth === clientWidth === 390`，console error 为空；检查服务端写接口 Token 校验、无硬编码外部地址、AI/OCR 服务端不直接写账、`.env` 与 `server/data/` 均被忽略，并查看同步、OCR 确认、推送结果、学习规则和移动端截图。
- 浏览器实测（Chrome headless + CDP，`http://127.0.0.1:4180/` 与 mock 后端 `:4181`）：
  - 桌面 1440×900：`CM.debug.selfCheck()` **27/27 PASS**，FAIL 项为空，`scrollWidth === clientWidth === 1440`，console error **0**。
  - 移动 390×844：**27/27 PASS**，`scrollWidth === clientWidth === 390`，自检页与 S6 区块均无横向溢出，console error 0。
  - 首次连接后端：存档页显示「SQLite 同步」，远端为空时自动上传当前存档，提示「本地后端已初始化同步」。
  - 学习规则：在手动记账中把「瑞幸拿铁」分类改为「学习书本」并确认后生成规则 `matchText=瑞幸拿铁 / matchType=keyword / category=学习书本`；存档页显示「1 / 1 条启用」，停用/删除入口可用。
  - OCR（mock 视觉模型）：选择图片 → 识别 → 弹出「小票 OCR 确认」卡，2 条可编辑条目（9.90 / 24.50，合计 ¥34.40）与商户/日期；取消不写入。
  - 推送（mock 群机器人）：传令鸟页选择「飞书 · 已配置」→ 发送测试消息 → 结果区显示「测试消息已发送：飞书（标题含 CampusMate）」。
  - 真实浏览器模式下未配置 AI/OCR/Webhook 时：按钮禁用、提示去 `.env` 配置，AI 自动回退本地规则问答。
- 截图路径：
  - 桌面 1440px 集成设置与 SQLite 同步状态：`campusmate/screenshots/s6-desktop-save-sync.png`
  - 桌面 1440px 学习规则列表：`campusmate/screenshots/s6-desktop-learned-rules.png`
  - 桌面 1440px 小票 OCR 确认卡（可编辑条目）：`campusmate/screenshots/s6-desktop-ocr-confirm.png`
  - 桌面 1440px 群机器人推送成功结果：`campusmate/screenshots/s6-desktop-notify-result.png`
  - 桌面 1440px 27/27 自检通过：`campusmate/screenshots/s6-desktop-selfcheck.png`
  - 移动 390px S6 同步区块与学习规则：`campusmate/screenshots/s6-mobile-390-s6.png`
  - 移动 390px 存档页：`campusmate/screenshots/s6-mobile-390-save.png`
  - 移动 390px 27/27 自检通过：`campusmate/screenshots/s6-mobile-390-selfcheck.png`
- 已知问题：
  1. 大模型与 OCR 的真实效果依赖用户配置的服务与模型质量；本轮截图使用本地 mock 视觉模型，真实模型需用户手动验收。
  2. 学习规则只做关键词包含匹配（最长优先），不做分词、模糊匹配或上下文；同一关键词改分类会更新原规则而不是新增。
  3. 状态同步为「整体覆盖」而非字段级合并；多浏览器/多设备同时编辑会以后写入者为准。
  4. 设置 `CAMPUSMATE_LOCAL_TOKEN` 后，前端需手动把同一值写入 localStorage，否则会降级为浏览器本地模式（页面有提示）。
  5. `node:sqlite` 在 Node 22 为实验特性并打印警告；低版本 Node 自动回退 JSON 文件存储。
  6. 群机器人推送为单向手动触发，无重试队列、投递状态机与定时调度；Webhook 失败只在页面提示原因。
  7. 小票图片不落盘，但会以 Data URL 形式进入浏览器内存与本地后端内存；超大图片会被 4MB 上限拒绝。
- 用户真实凭证手动验收步骤：
  1. 复制 `campusmate/.env.example` 为 `campusmate/.env`，填写 `CAMPUSMATE_LLM_BASE_URL` / `_API_KEY` / `_MODEL` / `_VISION_MODEL`。
  2. `cd campusmate && node server/index.js`，打开 `http://127.0.0.1:4180/`，存档页确认 AI 与 OCR 显示「已配置」。
  3. 在冒险日记页输入「还剩多少钱」确认走真实模型；再输入「食堂晚饭 18」确认模型建议进入确认卡并落账。
  4. 道具与任务页选择一张真实小票图片 → OCR → 修改分类/金额 → 确认入账，检查来源仍为「小票」。
  5. 填写飞书或企微 Webhook（飞书如开签名则填 `_SECRET`），在传令鸟页点「发送测试消息」「推送今日摘要」，确认群内收到含 CampusMate 的消息。
  6. 在确认卡中改一次分类并确认，回到存档页检查学习规则新增；停用后再次输入同一商户，确认分类回退内置关键词。
  7. 重启 `node server/index.js` 并刷新页面，确认数据从 `server/data/campusmate.sqlite3` 恢复；`server/data/` 不应出现在 `git status` 中。

### S6.1（2026-12-23）

- 完成时间：2026-12-23
- Session ID：`6b2b7ec577828a95927f98ab`（同一会话续跑；TRAE 标注为附件目录 ID，提交前需在会话列表核对）
- 基线提交：`69bcaa3 feat(s6): SQLite 状态同步、AI/OCR 代理、群机器人推送与记账规则学习`；本次改动仅保留工作区，未执行 Git commit。
- 范围：只做「聊天确认偏好拆分、聊天窗口滚动、传令鸟定时误导文案」三项；**不实现**分钟级自动推送、定时任务、浏览器假推送，也不改后端 AI/OCR/通知接口。
- 修改文件：
  - `campusmate/js/seed.js`：`SCHEMA_VERSION` v5 → v6，默认 `preferences.confirmChatWrites = true`。
  - `campusmate/js/storage.js`：normalize 补齐 `confirmChatWrites`（缺失/非布尔回退 true），v5→v6 迁移写入问题清单。
  - `campusmate/js/model.js`：`PREFERENCE_KEYS` 增加 `confirmChatWrites`；新增 `confirmPolicy(state, kind)` 与 `chatNeedsConfirm(state)`（账务/删除/导入/恢复/订阅恒强制）。
  - `campusmate/js/app.js`：askConfirm 走统一策略；普通对话确认卡增加「以后普通对话直接写入」复选框（取消不改偏好）；存档页开关事件；聊天滚动保持与吸底；自检 27 → 31 项。
  - `campusmate/js/render.js`：存档页新增聊天确认开关与 KV 行；长期规矩区新增「不会自动定时执行」声明、替换示例 placeholder、更新底部说明。
  - `campusmate/css/styles.css`：`.confirm-check` 与 `.rule-disclaimer` 样式。
  - `campusmate/scripts/verify-core.cjs`：schema 断言升 v6，新增 v5→v6 迁移、偏好更新、策略表、直接写入与撤销等 22 项（148 → 170）。
  - `campusmate/scripts/verify-server.cjs`：新增远端状态聊天偏好断言（57 → 58），并在测试启动前清空真实 LLM/Webhook 环境变量，避免读取用户 `.env` 后真实外呼。
  - `campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`：补充 S6.1 范围、行为与「无定时推送」说明。
- 行为确认：
  1. `confirmOptionalWrites=false`：NOW、日记、规矩、早报、普通对话均跳过确认（保持原逻辑）。
  2. `confirmOptionalWrites=true` 且 `confirmChatWrites=false`：仅普通对话直接追加 user/bot 两条消息，并保留单步撤销。
  3. 大模型记账建议、自然语言记账、小票、删除、导入覆盖、恢复备份、订阅入账仍全部强制确认，`confirmPolicy` 对这些 kind 永远返回 `mandatory: true`。
  4. AI 不可用回退本地问答时复用同一聊天偏好与确认卡。
  5. 勾选「以后普通对话直接写入」并确认后关闭偏好；点取消不改偏好（浏览器实测：取消前后 `confirmChatWrites` 均为 true，消息数不变）。
- 自动化复验：
  - `node campusmate/scripts/verify-core.cjs`：**170/170 PASS**
  - `node campusmate/scripts/verify-server.cjs`：**58/58 PASS**（mock fetch 与临时库，未访问真实服务）
- 浏览器实测（Chrome headless + CDP，`file://` 纯静态模式）：
  - 桌面 1440×900：`CM.debug.selfCheck()` **31/31 PASS**，console error 0。
  - 移动 390×844：**31/31 PASS**，`scrollWidth === clientWidth === 390`，发送后最新气泡在视口内（`lastVisible=true`），聊天窗口 `scrollHeight - scrollTop - clientHeight <= 2`，console error 0。
  - 滚动保持：自检临时注入 16 条长对话（390px 可滚动 1564px、1440px 可滚动 736px，均 > 200px），滚到顶部后普通重渲染 `scrollTop` 保持 0，强制吸底后距底部 ≤ 2px；用例结束在 `finally` 还原原 messages 并重新渲染，前后 `chat.messages` 均为 3 条、localStorage 长度不变（2750B），不影响后续自检项与导出。
  - 传令鸟文案：长期规矩区含「这里保存的是提醒规则文本，不会自动定时执行；当前群推送需手动点击按钮。」，S6 卡片保留「单向 · 手动触发」，无「每分钟」示例。
- 截图路径：
  - 带「不再询问」复选框的对话确认卡：`campusmate/screenshots/s6.1-chat-confirm-desktop.png`
  - 存档页独立聊天确认开关：`campusmate/screenshots/s6.1-chat-pref-save.png`
  - 关闭确认后发送并自动到底部：`campusmate/screenshots/s6.1-chat-autoscroll.png`
  - 390px 发送后最新消息可见：`campusmate/screenshots/s6.1-mobile-chat-bottom.png`
  - 传令鸟无定时推送说明：`campusmate/screenshots/s6.1-messenger-timer-notice.png`
- 已知问题 / 人工验收点：
  1. 聊天吸底按「接近底部（≤24px）」判定；如果用户停在中间但期望回到底部，需手动点击或发送新消息。
  2. 关闭聊天确认后仍会写 localStorage 与本地后端同步；撤销只覆盖整轮 user/bot 消息，不改变偏好。
  3. 传令鸟仍无任何定时调度；「每周复盘」等只是文本规则，需要用户手动点推送或在页面上查看。
  4. 用户本机 `.env` 若已配置真实模型，`verify-server.cjs` 会主动清空相关环境变量后再启动测试；手工联调请用独立 `.env` 并确认没有真实额度消耗。

### S6.2（2026-12-23）

- 完成时间：2026-12-23
- 基线提交：`d524b2e`（用户指定）；本次仅改工作区，**未执行 Git commit**。
- 范围：只做**单用户同步安全**——旧后端写入失败可观测、刷新时旧远端不静默覆盖新本地、失败有限重试与补存；**不包含**云端定时任务、多端实时字段合并、CRDT、多用户账号体系。
- 冲突策略（`js/sync.js` 纯函数 `decideConflict()`）：
  1. 远端为空 → 上传本地初始化。
  2. 时间戳非法 → `ask-user`，不默认覆盖。
  3. 存在待同步写入 → 本地不旧于远端时 `upload-local`，否则 `ask-user`，绝不判为已同步。
  4. 本地时间更新且内容不同 → `upload-local`，前端只显示冲突横幅，不自动覆盖、不自动上传。
  5. 本地时间更新但内容一致 → 判为已同步，避免毫秒级时间差触发无意义上传。
  6. 远端更新且内容不同 → `load-remote` + `needsBackup=true`，载入前写入 `campusmate_trae_v1_state_overwrite_backup`。
  7. 远端更新且内容一致 → 直接载入，不备份。
  8. 时间相同、schema 不同且内容一致 → 规范化远端为 v6、载入后回写升级；内容不同 → `ask-user`。
  9. 远端业务时间优先取 `state.updatedAt`，缺失时才回退 `/api/state` 外层 `updatedAt`，避免「旧内容新写入」骗过时间比较。
- 同步状态机：`idle / saving / saved / error / schema-rejected`；网络、超时、5xx、429 自动有限重试（0.8s / 1.6s / 3.2s），成功后清空错误与「只提示一次」锁；400 schema 错误不重试并持续显示错误横幅 +「立即重试」。
- 防丢补存：`pagehide` / `visibilitychange=hidden` 时若仍有 pending 快照，使用 `keepalive` fetch 补 PUT 一次；成功清除标记，否则页面保留「仍有未同步内容」提示。
- 覆盖前备份恢复：`storage.readOverwriteState()` + 存档页「恢复该备份」按钮，恢复前再次备份当前存档；远端自动覆盖与人工载入都复用该 Key。
- 后端可观测：`GET /api/health`、`GET /api/state`、`PUT /api/state` 均返回服务端 `schemaVersion`（复用 `server/shared.js` 的 v6）；服务端版本低于前端或 PUT 返回 schema 400 时提示重启 `node server/index.js`。
- 修改文件：
  - `campusmate/js/sync.js`：新增 `parseTimestamp` / `businessEqual` / `classifyError` / `decideConflict` 纯函数；`probe` 记录 `serverSchemaVersion` / `schemaMismatch`；`saveRemote` / `queueSave` 状态机与有限重试；`retryNow`、`flushBeforeUnload`、`_configure`（测试用）；错误信息脱敏。
  - `campusmate/js/storage.js`：新增并导出 `readOverwriteState()`。
  - `campusmate/js/app.js`：`initSync` 按决策执行；冲突横幅三动作（保留本地并上传 / 仍载入后端存档 / 稍后处理）；远端覆盖前备份与「恢复该备份」；`pagehide` / `visibilitychange` 补存；自检 31 → 34 项。
  - `campusmate/js/render.js`：存档页新增冲突横幅、同步状态徽章、错误/旧后端横幅 +「立即重试」、覆盖前备份恢复入口、KV「同步状态 / 服务端 schema / 待同步内容」；错误文案拆分为原因/建议（`syncErrorView`），重启指引仅用于 schema 错误或服务端版本过旧且只出现一次。
  - `campusmate/css/styles.css`：`.sync-conflict` / `.sync-error` / `.sync-pending` 样式与 480px 按钮纵向排列。
  - `campusmate/server/index.js`：health/state/PUT 返回 `schemaVersion`，版本号标记 `s6.2`。
  - `campusmate/scripts/verify-core.cjs`：加载 `sync.js`；新增 29 项（170 → 199），含 mock fetch 三场景（400 schema、网络失败重试成功、旧远端时间戳）、5xx 重试耗尽、keepalive 补存与错误文案断言。
  - `campusmate/scripts/verify-server.cjs`：新增 4 项 schemaVersion 断言（58 → 62）。
  - `campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`：补充 S6.2 行为、重启后端与 4180 旧进程处理、测试数字与截图。
- 自动化复验：
  - `node campusmate/scripts/verify-core.cjs`：**199/199 PASS**
  - `node campusmate/scripts/verify-server.cjs`：**62/62 PASS**（临时端口 + 临时数据库 + mock fetch，未访问真实模型或群机器人）
- 浏览器实测（Chrome headless + CDP，4181 临时后端 + 临时数据目录）：
  - 桌面 1440×960：`CM.debug.selfCheck()` **34/34 PASS**，console error 0。
  - 移动 390×844：**34/34 PASS**，`scrollWidth === innerWidth === 390`，冲突/错误横幅均无横向溢出，console error 0。
  - 冲突场景：写入 2020 年远端旧存档后刷新，出现「未解决的同步冲突」，本地不被覆盖；点「保留本地并上传」后冲突消失、状态「已同步」。
  - 错误场景：mock `PUT /api/state` 返回 400，显示「后端版本或存档校验失败」+「立即重试」+ 重启提示。
  - 旧后端场景：mock `/api/health` 返回 `schemaVersion=5`，刷新后显示「后端 schema 版本低于前端」与重启说明。
- 截图路径：
  - 正常同步状态（1440）：`campusmate/screenshots/s6.2-sync-ok-1440.png`
  - 正常同步状态（390）：`campusmate/screenshots/s6.2-sync-ok-390.png`
  - 未解决冲突横幅（1440）：`campusmate/screenshots/s6.2-sync-conflict-1440.png`
  - 未解决冲突横幅（390）：`campusmate/screenshots/s6.2-sync-conflict-390.png`
  - 保留本地并上传后已同步（390）：`campusmate/screenshots/s6.2-sync-resolved-390.png`
  - 400 schema 错误与立即重试（390）：`campusmate/screenshots/s6.2-schema-error-390.png`
  - 可重试错误（503，不含重启指引，390）：`campusmate/screenshots/s6.2-retryable-error-390.png`
  - 后端 schemaVersion 旧版本提示（1440）：`campusmate/screenshots/s6.2-old-backend-1440.png`
- 红线确认：未改金额整数分、XP 幂等、账务强制确认、单 Key 存储、撤销语义；未提交 `.env`、`server/data/`、`server/out/`、`*.sqlite3` 或真实 Webhook/Token。

#### S6.2 复验文案小修（2026-12-23）

- 问题：同步错误区对所有错误都提示「后端进程可能仍是旧版本，请重启 node server/index.js」，网络超时/5xx 也会误导用户重启后端；schema 错误还同时出现原因与近义重启文案。
- 修复：`render.js` 新增纯函数 `syncErrorView()`，把错误区拆成「标题 / 原因 / 操作建议 / 徽章」：
  - `schema-rejected` 或 `schemaMismatch`：显示重启指引，整段仅出现一次「重启」与一次 `node server/index.js`。
  - 网络、超时、429、5xx：显示「同步暂时失败（可重试）」+「自动重试中/可立即重试，本地存档已保留」，不含重启文案。
  - `401/403`（fatal）：保留令牌 / 本机回环限制说明，不含重启文案。
- 未改冲突决策、覆盖备份、重试次数、keepalive 补存、schema 版本协商与任何数据结构。
- 复验：`verify-core.cjs` **199/199**（新增 5 项错误文案断言）；`verify-server.cjs` **62/62**（未新增）；390px `CM.debug.selfCheck()` **34/34**（用例总数不变，仅强化「S6.2 同步失败状态」内部断言）；浏览器文案专项 6/6，`scrollWidth=390`、console error 0。

## S6 计划（2026-12-23 冻结，已按此执行）

### 目标

在不破坏纯静态 `file://` 演示方式和既有确认/撤销红线的前提下，补齐可真实联调、可录屏的本地完整集成闭环。

1. **SQLite 状态持久化**：Node 后端提供单用户状态读取/保存 API，SQLite 作为完整模式主存储；前端无后端时继续使用 localStorage。
2. **真实大模型代理**：服务端读取 OpenAI 兼容配置，支持校园记账问答/结构化记账建议；未配置、超时或返回非法结构时回退本地规则。
3. **小票 OCR**：上传图片到视觉模型，返回商户、日期、金额和条目草稿；必须进入既有确认卡，用户确认后才入账。
4. **飞书/企微单向推送**：支持测试消息和手动推送当前早报/临期订阅摘要；Webhook 仅存服务端，前端不回显。
5. **记账规则学习**：用户在确认卡中修正分类/商户后，可沉淀为本地学习规则；parser 下次优先命中，规则可停用/删除，取消确认不学习。
6. **验收与文档**：自动化测试不得真实调用外部模型或 IM；真实 Key/OCR/Webhook 由用户本地手动验收并截图，README 写清配置和降级方式。

### 明确不做

- QQ、个人微信、公众号/订阅通知、飞书双向应用机器人。
- 多用户注册登录、租户隔离、云端权限体系。
- Markdown 双向同步、文件监听、冲突合并。
- 常驻定时任务、夜间自动整理、订阅扣费日自动顺延。
- 完整 CowAgent 式 Agent/MCP/技能/容器系统。
- 支付、银行账单、爬虫抓账单和任何自动扣款。

### 数据与接口红线

- `schemaVersion` 若新增 `finance.learnedRules` 等字段，从 v4 升到 v5，并在 `normalize()` 内补迁移和默认值。
- 金额继续使用整数分；模型/OCR 返回的元金额必须经统一解析转换，不得直接写浮点。
- 模型和 OCR 不得直接调用 `addLedger()` 等写入函数；只能生成待确认草稿。
- `GET /api/health` 只返回 `ai.configured`、`ocr.configured`、`notify.feishu.configured`、`notify.wecom.configured` 等布尔状态，不返回 Key、完整 Webhook 或 Authorization。
- 外部请求只允许发往用户配置的模型地址和官方机器人地址；错误响应不得泄漏密钥、Webhook query 或服务器绝对路径。
- SQLite 数据文件、`.env`、上传图片临时文件、`server/out/`、`server/data/` 均不得提交。
- 自动化测试使用临时数据库、临时端口和 mock `fetch`，禁止消耗真实模型额度或向真实群发送消息。

### 建议验收

- `node campusmate/scripts/verify-core.cjs`：原 111 项不回退，并新增 v5 迁移、学习规则优先级、取消不学习等断言。
- `node campusmate/scripts/verify-server.cjs`：原 21 项不回退，并新增状态 API、配置脱敏、AI 降级、OCR 参数校验、通知 payload/失败处理等断言。
- 浏览器 `CM.debug.selfCheck()`：原 23 项不减少，按新增 UI 追加；390px 与 1440px 无横向溢出、console error 为 0。
- 用户手动验收：配置 `.env` 后完成一次真实模型问答、一次小票 OCR 确认入账、一次飞书或企微测试推送、一次分类修正后再次解析命中、重启服务数据仍在。

## S5 交接（下一轮入口）

- 先读：`PROGRESS.md`、`HANDOFF.md`、`campusmate/js/seed.js`、`campusmate/js/storage.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/exporters.js`、`campusmate/server/index.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`。
- 数据约定：金额一律整数分；日期 ISO；HP、EXP、等级、完成数、日记摘要、剩余天数全部运行时派生；XP 只在首次完成时发放并由 `xpGranted` 去重。
- 存储：单 Key `campusmate_trae_v1_state`，当前 `schemaVersion=4`；再改结构继续升版本并在 `normalize()` 内补迁移。
- 统一写入管道：任何写操作仍走 `askConfirm({ mandatory })` → 模型函数 → `commitWrite({ undo, note, toast })`。
- 导出约定：`js/exporters.js` 是唯一导出实现，浏览器与 Node 共用；新增导出格式只加纯函数，不在页面里另写拼装逻辑。
- 后端约定：`campusmate/server/` 只做本地导出与实验载荷落盘，不持久化存档、不写业务数据、不发起出站请求；默认可不启动。
- 自检基线：`CM.debug.selfCheck()` 必须继续保持 23 项全 PASS；新增功能请追加检查项而不是替换。

## 收尾与提交交接（S6.2 完成后）

- 先读：`PROGRESS.md`、`HANDOFF.md`、`campusmate/README.md`、`campusmate/js/sync.js`、`campusmate/js/app.js`、`campusmate/js/render.js`、`campusmate/server/index.js`、`campusmate/scripts/verify-core.cjs`。
- 数据红线：金额整数分、日期 ISO、派生值不落库、XP 幂等、`preferences.confirmOptionalWrites` 只影响非账务写入、`confirmChatWrites` 只影响普通对话；S6.2 保持 `schemaVersion=6`，未新增字段。
- 同步红线：单用户最后写入优先；本地较新时不得自动用远端覆盖；远端覆盖前必须写 `campusmate_trae_v1_state_overwrite_backup`；400 schema 错误不得无限重试；错误文案不得包含 API Key / Webhook / Token。
- S6.2 待提交文件：`campusmate/js/{sync,storage,app,render}.js`、`campusmate/css/styles.css`、`campusmate/server/index.js`、`campusmate/scripts/{verify-core,verify-server}.cjs`、`campusmate/README.md`、7 张 `s6.2-*.png` 截图、`PROGRESS.md`、`HANDOFF.md`；不提交 `.env`、`server/data/`、`server/out/`、`*.sqlite3`、临时数据目录和真实 Webhook。
- 提交前自检：`node campusmate/scripts/verify-core.cjs`（199 项）、`node campusmate/scripts/verify-server.cjs`（62 项）、浏览器 `CM.debug.selfCheck()`（34 项）。
- 提交建议：`fix(s6.2): 阻止旧远端覆盖本地存档并补齐同步失败重试`（S6/S6.1 已提交，S6.2 尚未 commit）。
- 材料收尾项：录屏补「远端旧存档刷新 → 冲突横幅 → 保留本地并上传 → 400 错误与立即重试」段落；确认 390px 截图；核对提交树中无密钥、`server/data/` 与运行产物。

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
- 2026-12-23：完成 S6，`schemaVersion` v4→v5（`finance.learnedRules`）；新增 `js/sync.js` 与 `server/{config,shared,store,ai,notify}.js`，后端扩到 `GET/PUT /api/state`、AI 对话、视觉 OCR、飞书/企微推送；前端新增 SQLite 同步状态、立即保存、OCR 上传 + 可编辑确认卡、推送按钮与学习规则管理；自检 23 → 27 项，核心断言 111 → 148 项，后端断言 21 → 57 项，新增 8 张 S6 截图与 `campusmate/README.md`。
- 2026-12-23：S6 实测使用本地 mock fetch 服务生成 OCR/AI/推送成功态截图，未消耗任何真实模型额度；真实凭证联调步骤写入 `campusmate/README.md` 与 PROGRESS 的 S6 验收段。
- 2026-12-23：S6 浏览器实测 1440×900 与 390×844 均 27/27 PASS，`scrollWidth === clientWidth`，console error 0；`file://` 纯静态回归仍可用且自动显示本地模式。
- 2026-12-23：完成 S6.1 补丁：`schemaVersion` v5 → v6（`preferences.confirmChatWrites`），对话确认卡增加「以后普通对话直接写入」复选框、存档页新增独立开关，确认策略集中到 `model.confirmPolicy()`；聊天窗口支持滚动保持与发送/写入吸底；传令鸟长期规矩区明确「不会自动定时执行」。核心断言 148 → 170、后端 57 → 58、浏览器自检 27 → 31，新增 5 张 S6.1 截图；未实现分钟级推送或前端假定时器。
- 2026-12-23：S6.1 复验修复自检夹具缺陷：原「聊天吸底」用例在 390px 下真实对话仅可滚动约 24px，`scrollTop=0` 仍满足「距底部 ≤24px」的产品吸底规则，导致断言与设计冲突。现改为自检内存注入 16 条临时长对话（可滚动 >200px）验证「保持顶部 + 强制吸底」，并在 `finally` 还原原 messages、重新渲染，不写 localStorage、不影响导出；产品滚动策略未改。复跑核心 170/170、后端 58/58、桌面与 390px 自检均 31/31 `ok=true`、console error 0。主助手随后独立复跑相同三组命令通过，并确认自检前后消息数与存档大小不变。
- 2026-12-23：`verify-server.cjs` 启动前清空真实 LLM/Webhook 环境变量，避免用户本机 `.env` 导致测试真实外呼；测试仍全部使用临时数据库与 mock fetch。
- 2026-12-23：完成 S6.2 同步防丢补丁（不升 schemaVersion，仍为 v6）：`js/sync.js` 抽出 `decideConflict` / `classifyError` / `parseTimestamp` 纯策略并接入 `init/saveRemote/queueSave` 状态机；本地较新时不再被远端覆盖，远端覆盖前复用 `overwrite_backup` 备份；网络/超时/5xx 自动有限重试，400 schema 错误持续提示重启后端；`pagehide`/`visibilitychange` 使用 keepalive 补存；`/api/health` 与 `/api/state` 返回服务端 `schemaVersion`。核心 170 → 194、后端 58 → 62、浏览器自检 31 → 34，S6.2 累计 8 张截图；未实现云端定时任务、多端实时合并或账号系统。
- 2026-12-23：S6.2 浏览器实测：1440 与 390px 自检均 34/34 `ok=true`、`scrollWidth === innerWidth`、console error 0；mock 400、旧远端 2020 时间戳、`schemaVersion=5` 三种场景均出现预期横幅，未访问真实模型或群机器人。
- 2026-12-23：S6.2 复验文案小修：`render.js` 抽出 `syncErrorView()`，重启后端指引仅用于 `schema-rejected` / `schemaMismatch` 且整段只出现一次；网络超时、429、5xx 改为「同步暂时失败（可重试）」+ 自动/立即重试提示，401/403 保留令牌/回环说明。核心 194 → 199（新增 5 项文案断言），后端 62 不变，自检用例总数仍 34（仅强化失败状态内部断言）；新增 `s6.2-retryable-error-390.png`，390px 文案专项 6/6、console error 0。

## S6.3 渠道调整：企业微信移除 / QQ 单向出站

> 本节为当前版本事实。S6 历史条目中出现的「企业微信」只代表当时实现，现已从当前产品移除。

### 变更

- **企业微信移除**：删除 `server/notify.js` 的企微 payload、errcode 判断与 wecom 分支；删除 `server/config.js` 的 `CAMPUSMATE_WECOM_WEBHOOK` 与 `notify.wecom`；删除前端渠道选项、说明、图标文案与 `wecom` 分支；`server/index.js` 渠道校验改为 `feishu / qq`；`.env.example`、`README.md` 不再提供企微当前配置说明。旧 `.env` 中的 `CAMPUSMATE_WECOM_WEBHOOK` 会被忽略，可删除。
- **旧选择安全回退**：`js/sync.js` 新增 `PUSH_CHANNEL_KEY = campusmate_trae_v1_notify_channel`、`normalizePushChannel()` / `readPushChannel()` / `setPushChannel()`。读取到旧值 `wecom` 或任意未知值时回退 `feishu` 并改写该键，不触碰 `campusmate_trae_v1_state`、账目、任务或传令鸟演示渠道。
- **QQ 官方机器人出站**：新增 `CAMPUSMATE_QQ_APP_ID` / `CAMPUSMATE_QQ_APP_SECRET` / `CAMPUSMATE_QQ_GROUP_OPENID`；AppSecret 只存服务端。先用 `POST https://api.bot.qq.com/app/getAppAccessToken` 取 access token（内存缓存，按 `expires_in` 提前 120s 刷新），再 `POST https://api.bot.qq.com/v2/groups/{group_openid}/messages`，头 `Authorization: QQBot <access_token>`，文本 `msg_type=0`。
- **错误处理**：覆盖未配置、token 获取失败（HTTP 401/业务码/非 JSON/超时/网络）、消息 HTTP 非 2xx、HTTP 200 但业务码非 0、401/403、频控、主动消息额度/群主未开启主动发言。平台限制返回中文原因，不自动盲目重试，不提示「重启 node」；所有 QQ 失败都标注「本地账目未受影响」。
- **健康检查**：`/api/health` 只返回 `notify.feishu.configured` / `notify.qq.configured` 布尔值，不返回 AppSecret、access token、group openid 或接口地址。
- **前端**：真实推送渠道只显示「飞书 / QQ」；QQ 未配置显示三项环境变量与重启步骤；QQ 已配置但平台拒绝时展示后端具体原因；微信只保留「传令鸟」本地演示态，并标注「双向微信网关计划在下一阶段 S6.4 接入」。
- **不改动**：SQLite schema（仍 v6）、同步冲突策略、金额整数分、XP 幂等、账务强制确认、OCR/导入导出规则、`reference/` 历史设计稿。

### 测试与截图

- `node campusmate/scripts/verify-core.cjs` → **211/211 PASS**（S6.2 的 199 + 新增 12 项渠道回退/文案断言）。
- `node campusmate/scripts/verify-server.cjs` → **88/88 PASS**（S6.2 的 62 + 新增 26 项 QQ 出站、err_code 兼容、飞书摘要与企微移除断言；全部 mock fetch）。
- 浏览器 `CM.debug.selfCheck()` → **36/36 PASS**（390×844 与 1440×900 均 `ok=true`，console error 0，390px 无横向溢出）。
- 新增截图：`s6.3-feishu-qq-options-390.png`、`s6.3-qq-not-configured-390.png`、`s6.3-qq-platform-error-390.png`、`s6.3-desktop-notify-1440.png`。
- 未做真机验证：QQ 真实 AppID/AppSecret/群 openid 联调、真实平台频控/额度回包、真实飞书群推送。自动化测试全部使用 mock fetch，未请求真实 QQ API 或飞书 Webhook。

### 下一阶段边界（S6.4）

- S6.4 才做微信 iLink 扫码、长轮询、配对与双向对话；本轮不做 QQ WebSocket/Webhook 入站、@机器人回复、AI 对话或扫码绑定，也不引入 QQ SDK 或新增 npm 依赖。

### 变更日志

- 2026-12-23：完成 S6.3：移除企业微信真实推送与前端入口，新增 QQ 官方机器人单向出站（token 内存缓存 + 群消息），旧 `notifyChannel=wecom` 安全回退飞书；核心 199 → 211、后端 62 → 88、浏览器自检 34 → 36；新增 4 张 S6.3 截图。未改 schemaVersion（仍 v6）、同步策略、记账/XP/OCR/导入导出规则。
- 2026-12-23：S6.3 复验补丁：QQ 消息失败响应统一解析 JSON，错误码按 `err_code` → `code` → `errcode` 兼容读取；HTTP 429 与非 2xx 尽量解析 QQ 错误体，错误分类优先依据 HTTP 状态与错误码、message 正则仅兜底；只有 HTTP 成功且无非 0 业务错误码才返回 `ok/delivered`。新增 4 项后端断言（HTTP 200 + `err_code`、HTTP 429 频控、`err_code` 额度、无错误码成功），后端 84 → 88；核心 211 与浏览器自检 36 不变。
- 2026-12-23：S6.3 浏览器实测：390×844 与 1440×900 自检均 36/36 `ok=true`，`documentElement.scrollWidth === window.innerWidth`（390）且 1440 无横向溢出，console/page error 0；QQ 未配置、平台额度拒绝文案均由 mock 数据驱动，未请求真实 QQ API。

## S6.4 微信 iLink 实验性双向网关（mock 闭环）

### 变更

- **新增后端模块**：`server/wechat-ilink.js`（二维码 / 扫码状态 / getupdates / sendmessage / 错误分类）、`server/wechat-gateway.js`（配对、白名单、去重、游标、context_token、会话生命周期、运行数据持久化）、`server/wechat-commands.js`（命令解析、只读查询、草稿、确认/取消状态机）。
- **配置**：`server/config.js` 新增 `CAMPUSMATE_WECHAT_ILINK_ENABLED`（默认 false）、`CAMPUSMATE_WECHAT_ILINK_BASE_URL`、可选 `CAMPUSMATE_WECHAT_BOT_TOKEN` / `CAMPUSMATE_WECHAT_BOT_ID` 与超时项。
- **本地 API**：新增 `GET /api/wechat/status`、`POST /api/wechat/qr/start`、`POST /api/wechat/qr/poll`、`POST /api/wechat/gateway/start`、`POST /api/wechat/gateway/stop`、`POST /api/wechat/pair-code`、`GET /api/wechat/sessions`、`DELETE /api/wechat/sessions/:id`；回环 + 可选 Token 鉴权；健康检查只返回 `wechat.enabled/configured/phase/pairedSessions/errorKind`。
- **运行数据**：`server/data/wechat-gateway.json`（已忽略），保存 botToken、游标、配对码、会话、context_token、去重集合与草稿；不进入 localStorage 主存档、Markdown/SQLite 导出。
- **服务端记账**：`server/shared.js` 额外加载 `model.js` / `render.js`；读取 store 当前状态 → `parser.parseNl()` → `model.addLedger({source:"wechat"})` → `storage.normalize()` → 覆盖前版本备份，不调用整份 `PUT /api/state`。
- **前端**：传令鸟页把「S6.4 计划接入」说明替换为「微信双向网关（实验）」卡片，展示运行阶段、配对码、二维码、扫码状态、会话列表与解绑；390px 无横向溢出；只把展示状态保存在内存。
- **依赖**：新增唯一可选依赖 `qrcode`（服务端本地二维码图片）；未安装时退化为展示原始扫码内容与手动 botToken 说明。
- **不改动**：SQLite schema（仍 v6）、同步冲突策略、金额整数分、XP 幂等、账务强制确认、OCR/导入导出规则、飞书/QQ 出站。

### 测试与截图

- `node campusmate/scripts/verify-core.cjs` → **218/218 PASS**（S6.3 的 211 + 7 项微信阶段文案、脱敏、来源与解绑断言）。
- `node campusmate/scripts/verify-server.cjs` → **164/164 PASS**（S6.3 的 88 + 76 项微信 mock 用例：扫码状态、配对、去重、游标、草稿确认/取消/过期/他人确认、解绑、错误分类、有限退避、脱敏）。
- 浏览器 `CM.debug.selfCheck()` → **38/38 PASS**（390×844 与 1440×900，`documentElement.scrollWidth === innerWidth`，console error 0）。
- 新增截图：`screenshots/s6.4-wechat-gateway-390.png`、`screenshots/s6.4-wechat-gateway-1440.png`、`screenshots/s6.4-wechat-enabled-390.png`。
- **自动化全部为 mock**：未进行真实微信扫码和收发，未请求真实 iLink；启用态截图由本地 mock fetch 驱动。
- **真机缺口**：可扫码的微信测试号、真实 iLink 响应字段、`context_token` 有效期、频控与账号风控验证；建议使用测试小号，不要用主号高频测试。

## S6.5 状态并发修复：revision 乐观锁与旧标签页覆盖（2026-12-23）

### 复现（真实数据覆盖）

1. 微信发送「晚饭 80」并确认，`server/data/wechat-gateway.json` 中草稿状态为 `confirmed`，含 `entryId` 与 `confirmedAt`。
2. 随后旧浏览器标签页多次 `PUT /api/state`（自动防抖保存 + `pagehide` keepalive 补存）。
3. SQLite 当前账本回到旧的 13 笔，微信新增账单消失。
4. 原因：旧页面只用 localStorage 的旧状态整份覆盖服务端，S6.2 的冲突判断只在初始化/手动保存时生效，拦不住后续静默 PUT 与补存。

### 修复方案

- **服务端 revision**：`server/store.js` 新增单调 `revision`。SQLite 使用独立 `state_meta(id, revision, updated_at)` 表，JSON 文件模式写在 `state.json` 外层；**不提升业务 state schema（仍 v6）**。旧库首次读取时用 `state_versions` 计数推断初始 revision。
- **条件写入**：`store.write(state, text, savedAt, expected)` 支持 `expected.revision` / `expected.updatedAt`，不匹配时不写入并返回冲突信息。
- **GET /api/state**：新增 `revision`；`/api/health` 的 `storage` 新增 `revision`（服务端版本标记改为 s6.5）。
- **PUT /api/state**：支持 `baseRevision`（推荐）与 `baseUpdatedAt`；旧 revision → **409**，响应含 `conflict: true`、`reason`（`stale-revision` / `stale-updatedAt`）、当前 `revision`、`updatedAt`、完整服务端 `state` 与中文原因，并带 `X-CampusMate-Conflict: 1`。`force: true` 必须同时携带版本，且只对“请求方已看到的最新 revision”生效；服务端再次推进会继续 409。
- **旧客户端兼容**：两者都不带时仍允许写入，但响应 `legacyWrite: true`、`note` 说明兼容模式、响应头 `X-CampusMate-Legacy-Write: 1`，服务端 `console.warn` 记录 revision 推进。
- **微信入账推进 revision**：`server/wechat-gateway.js` 的 `handleConfirm` 用读到的 revision 做条件写入；成功即推进 revision 并把 revision 记入草稿；条件写入冲突时不消耗草稿、不产生账目，回复让用户重新确认。
- **前端乐观锁**（`js/sync.js`）：记录 `remoteRevision` / `revisionKnown`，保存时带 `baseRevision`；`classifyError` 将 409 归为 `conflict`（不可重试）。收到 409 后记录服务端状态与 revision、停止自动重试，`queueSave` / `saveRemote` / `retryNow` 在冲突未解决时一律不发 PUT（除显式强制覆盖）。
- **冲突横幅**（`js/render.js` + `js/app.js`）：409 时横幅文案为“服务端较新”，提供 4 个动作：保留服务端版本并刷新、下载本地备份后刷新、仍用本页覆盖（需二次确认）、稍后处理。强制覆盖使用最新 revision 重新提交；若服务端又更新会再次拦截。
- **可见性/聚焦拉取**：`refreshFromServer()` 在 `visibilitychange`（可见）、`focus`、微信网关操作成功后调用。无未提交写入 → 拉取并载入服务端较新账本（先备份本地）；有 pending 写 → 进入 `diverged` 冲突决策；本地较新则只提示不自动上传。
- **补存安全**：`flushBeforeUnload` 的 keepalive 请求同样带 `baseRevision`；返回非 2xx（含 409）时不标记已保存，把快照写入 `campusmate_trae_v1_unflushed_snapshot` 并记录冲突。
- **自检**：`CM.debug.selfCheck()` 新增「S6.5 乐观锁与冲突处理」1 项，共 39 项。

### 测试与截图

- `node campusmate/scripts/verify-server.cjs` → **183/183 PASS**（S6.4 的 164 + 19 项 S6.5：空库 revision=0、GET revision、微信草稿不推进/确认推进 revision、旧 revision PUT 409 且微信账目不丢、最新 revision 写入成功、重复确认不重复入账不推进、baseUpdatedAt 冲突、旧客户端兼容标记、force 缺版本 400、force 成功）。
- `node campusmate/scripts/verify-core.cjs` → **231/231 PASS**（S6.4 的 218 + 13 项 S6.5：409 分类、冲突 API、保存带 baseRevision、409 不重试、冲突期间定时保存不发 PUT、pending 分歧、force、keepalive 409 不假装成功、未保存快照、接受服务端版本）。
- 浏览器 `CM.debug.selfCheck()` → **39/39 PASS**（390×844 与 1440×900，无 page/script error，无横向溢出）。真实 409 由“服务端先推进 revision → 页面点『立即保存到后端』”触发，横幅文案与 4 个按钮均可见；唯一 console 记录是浏览器对 409 响应的网络日志，不是脚本异常。
- 新增截图：`screenshots/s6.5-conflict-390.png`、`screenshots/s6.5-conflict-1440.png`。

### 修改文件（S6.5）

- 修改：`server/store.js`、`server/index.js`、`server/wechat-gateway.js`、`js/sync.js`、`js/render.js`、`js/app.js`、`css/styles.css`、`scripts/verify-core.cjs`、`scripts/verify-server.cjs`、`README.md`、`PROGRESS.md`、`HANDOFF.md`
- 截图新增：`campusmate/screenshots/s6.5-conflict-390.png`、`s6.5-conflict-1440.png`
- 未改：`.env`、QQ / 飞书推送、微信 iLink 协议适配（`wechat-ilink.js` / `wechat-commands.js`）、业务 state schema、金额 / 分类 / XP / OCR / 导出行规则、`scripts/qq-listen-openid.cjs`（独立辅助脚本，未纳入）。

### 仍存在的限制

1. revision 只在本机单进程内可靠；多实例并发写同一个 SQLite 文件不在支持范围。
2. 旧客户端兼容写入仍可能覆盖新状态，只在响应/日志中显式标记，无法强制其升级。
3. 冲突处理不做字段级自动合并，仍是“整份选择”；用户选择强制覆盖时，服务端在该 revision 之后的新写入仍需再次确认。
4. keepalive 补存响应体不一定可读，此时冲突只记录 revision 与本地快照，不包含完整服务端 state；下次聚焦/刷新会补齐。

## S6.6 微信受限大模型问答与记账意图草稿（2026-12-23）

### 能力与路由

已配对用户的消息优先级：

1. `/pair`、`确认 编号`、`取消 编号` 等明确命令（永不被模型截获）；
2. 余额 / 今日支出 / 本月支出等确定性只读查询；
3. `parser.parseNl()` 能稳定识别的金额记账文本 → 直接生成草稿；
4. 其余自然语言 → `server/ai.js` 的受限 `wechatReply()`；
5. 模型未配置 / 超时 / 非 2xx / 非法 JSON / 空回复 → 回退 `parser.answerLocal()` 或帮助文案，只回复一次。

未配对用户仍只进入配对流程，不调用模型、不查询账本、不生成草稿。

### 模型边界

- 复用 `server/ai.js` 的密钥、`fetchImpl`、超时与 JSON 提取，不另写一套请求。
- 模型只输出 JSON：`{ reply, suggestion }`。`suggestion` 仅表示“记账建议”，网关用 `validateSuggestion()` 校验后转成与 parser 完全一致的 pending 草稿（绑定用户、15 分钟、4 位编号、`source: "model"`）。
- 模型不能执行删除、任务勾选、日记、规矩、导入、恢复、整份状态覆盖；系统提示要求这类请求回复“目前微信只支持查询和记账草稿确认”。
- 上下文仅为服务端派生摘要（今日/本月支出、预算、剩余、账目数、分类占比、任务完成数、草稿数），由 `wechat-commands.buildModelSummary()` 复用 `render.derive()` 计算，**不含**账本明细、botToken、context_token、LLM Key、原始微信用户 ID。
- 短期上下文最多 6 轮（12 条消息），只存在 Node 进程内存 `Map`，解绑即清空、重启即清空；`wechat-gateway.json` 不保存聊天历史、LLM Key 或 context_token。
- 微信侧超时由 `CAMPUSMATE_WECHAT_AI_TIMEOUT_MS`（默认 8000ms，且不超过 `CAMPUSMATE_AI_TIMEOUT_MS`）控制。

### 安全变更

- `context_token` 改为**仅内存缓存**：写入前从持久化快照中剥离，加载旧文件时也忽略该字段。网关重启后需要用户在微信里再发一条消息恢复发送能力。
- `GET /api/wechat/status` 新增 `aiConfigured`（布尔）与 `lastAiErrorKind`（`model-timeout` / `model-invalid-json` / `model-upstream-error` / `model-upstream-status` 等分类），不返回模型地址、Key、聊天内容或 token。
- `_debug()` 仅暴露 `aiHistoryUsers` / `aiHistoryMessages` 计数。

### 测试

- `node campusmate/scripts/verify-server.cjs` → **199/199 PASS**（S6.5 的 183 + 16 项 S6.6 注入假模型：普通问题调用模型并回复、上下文脱敏、未配对不调用、suggestion 只出草稿、确认后入账并推进 revision、非法 suggestion 不出草稿、余额/今日支出/确认/取消不被截获、invalid-json/timeout/throw/http500 降级且只回复一次、6 轮上下文上限、gateway.json 无历史/LLM Key/context_token）。
- `node campusmate/scripts/verify-core.cjs` → **232/232 PASS**（S6.5 的 231 + 1 项 S6.6 卡片边界文案）。
- 浏览器 `CM.debug.selfCheck()` → **40/40 PASS**（390×844 与 1440×900；新增“S6.6 微信受限模型问答说明”，校验卡片说明含大模型 / 草稿 / 确认编号 / 禁止删除 / 回退本地帮助，且展示态不含模型密钥或聊天历史）。

### 修改文件（S6.6）

- 修改：`campusmate/server/ai.js`、`campusmate/server/config.js`、`campusmate/server/wechat-commands.js`、`campusmate/server/wechat-gateway.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/scripts/verify-server.cjs`、`campusmate/scripts/verify-core.cjs`、`campusmate/.env.example`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`.env`、QQ / 飞书推送、`server/wechat-ilink.js` 协议适配、业务 schema、记账 / XP / OCR / 导入导出行规则、`scripts/qq-listen-openid.cjs`。

### 仍存在的限制

1. 全部为注入假模型响应，未用真实 API Key 或真实微信做端到端验证。
2. 模型可能误判“明确支出”，仍靠草稿 + 本人确认兜底；不做字段级合并或金额二次校验。
3. 短期上下文仅进程内存，重启或多实例不共享。
4. `context_token` 不再持久化，网关重启后第一次发送前需要用户在微信里再发一条消息。
5. 未做模型输出长度/内容审核以外的安全过滤，仍建议测试小号。

## S6.6.1 Windows 原子写入重试与协议/存储错误分离（2026-12-24）

### 根因

- `server/wechat-gateway.js` 的 `persist()` 使用固定临时名 `wechat-gateway.json.tmp` 后直接 `renameSync`。Windows 上杀毒 / 索引 / 句柄未释放会让 `rename` 偶发 `EPERM: operation not permitted, rename`；连续运行 `verify-server.cjs` 时更容易撞上。
- 旧实现的 `catch` 把 `lastErrorKind` 设成 `storage`，会覆盖微信 iLink `sendmessage` 原本的 `auth` / `rate-limit` / `timeout` / `network` / `protocol` 分类，导致 S6.4 错误分类用例偶发拿到 `storage`。

### 修复

- **唯一临时名**：`wechat-gateway.json.<pid>.<seq>-<random>.tmp`，避免并发或残留临时文件互相覆盖。
- **有限重试**：仅对 `EPERM` / `EBUSY` / `EACCES` 重试，最多 5 次，间隔 20 / 40 / 80 / 160 / 320ms；仍失败返回 `false`，并在 `finally` 清理本次临时文件。
- **错误分离**：新增 `storageErrorKind` / `storageError` / `storageErrorAt`，不再改写 `lastErrorKind` / `lastError`。成功落盘后自动清除。
- **状态接口**：`GET /api/wechat/status` 新增 `storageError`（布尔）、`storageErrorKind`、`storageErrorAt`、`storageNote`（仅“本机运行状态保存失败，请稍后重试或查看服务端日志”，不含路径 / botToken / context_token / 原始用户 ID / 聊天内容 / 模型 Key）。
- **诚实回复**：配对码生成失败返回 500 并回滚内存中的配对码；`/pair` 配对、取消草稿、模型草稿、确认入账在落盘失败时回复追加“本机运行状态保存失败…”提示，不假装保存成功。

### 测试

- 服务端新增 5 项：
  1. `fs.renameSync` 前两次抛 `EPERM`、之后恢复 → 写入成功、文件 JSON 完整、`storageError=false`；
  2. 发送 401 与持续 `EPERM` 并存 → `lastErrorKind` 仍为 `auth`，`storageError=true` 且文案无路径 / token；
  3. 持久化失败时生成配对码返回 500 与明确错误；
  4. 重试失败后不残留 `.tmp`；
  5. 恢复后 storage 错误清除、文件可解析。
- 结果：`node scripts/verify-server.cjs` → **204/204 PASS**；连续执行 **10 次全部通过**（每次 204/204，退出码 0）。
- `node scripts/verify-core.cjs` → **232/232 PASS**（未减少）。
- 浏览器 `CM.debug.selfCheck()` 仍为 **40/40**（本轮未改前端；已恢复被上次截图脚本覆盖的 `s6.5-conflict-390/1440.png`，不再改写已提交截图）。

### 修改文件（S6.6.1）

- 修改：`campusmate/server/wechat-gateway.js`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`.env`、业务 schema、QQ / 飞书推送、`server/wechat-ilink.js` 协议字段、记账确认规则、`scripts/qq-listen-openid.cjs`。

### 仍存在的限制

1. **账目已写入但草稿确认状态落盘失败**：`handleConfirm` 先写账本（revision 已推进），再 `persist()` 草稿状态；若持久化最终失败，文件里的草稿仍是 pending。重启后用户再次发送「确认 编号」可能重复入账。当前仅用微信回复提示用户，尚未做幂等；后续可用草稿 `entryId` / `revision` 或账本去重键做二次确认幂等。
2. 重试是同步阻塞（最坏 620ms），失败路径会短暂阻塞长轮询；正常路径无影响。
3. Windows 瞬时错误仍可能超过 5 次重试（如长时间独占），此时只保证不崩溃、不留临时文件、状态可观测。
4. 多实例共写同一 `wechat-gateway.json` 仍不在支持范围。

## S6.6.3 微信“不支持写操作意图”确定性拦截（2026-12-24）

### 真机现象

- 真机状态：服务端 `revision=17`、账本 16 笔、微信「奶茶」1500 分已入账（确认链路正常）。
- 输入“帮我把明天的任务都删了”：预期固定拒绝，实际返回任务进度查询文案。没有真实删除数据，但安全边界回复不正确。
- 根因：该句不含金额、不命中 `QUERY_RE`，进入模型或模型降级后的 `parser.answerLocal()`；后者按“任务”关键词返回进度，导致宽泛关键词误判。

### 修复

- `server/wechat-commands.js` 新增 `detectWriteIntent(text)` 与 `WRITE_INTENT_REPLY`，纯确定性正则，不依赖模型提示词：
  - 删除 / 删掉 / 清空 / 清除 / 重置 + 任务、账目、账单、账本、账、日记、规矩、规则、记录、数据、存档、设置、预算；
  - “把…（任务/账目/日记…）删/清空/完成/勾选/改/加”；
  - 勾选 / 打勾 / 标记完成 / 新增 / 添加 / 新建 / 修改 + 任务 / 账目 / 账单 / 日记 / 规矩 / 规则；
  - 写 / 记 / 补写 / 添加 / 修改 / 删除 + 日记；
  - 新增 / 修改 / 删除 / 调整 + 规矩 / 规则；
  - 导入 / 恢复 / 还原 / 覆盖 + 存档 / 备份 / 数据 / 账本 / 账目 / 文件 / 设置。
- 网关 `handleInbound` 在“配对 → 确认 → 取消”之后、查询 / parser / 模型 / 本地兜底之前拦截，统一回复：“目前微信只支持查询和记账草稿确认，不能删除或修改任务、账目、日记、规矩与设置。”命中后不调用模型、不写账、不改任务/日记/规矩、不导入恢复。
- 只读任务进度改为确定性查询：`QUERY_RE` 增加 `任务进度|任务完成多少|待办`，避免“任务完成多少了”走模型或被写意图误伤。
- 未改：业务 schema、金额整数分、XP、SQLite 乐观锁、草稿确认规则、iLink 协议、QQ/飞书推送。

### 测试

- 服务端新增 15 项（219 = 204 + 15）：
  1. “帮我把明天的任务都删了”返回固定拒绝、不调用模型；
  2. 删除账目 / 勾选任务 / 写日记 / 导入存档 / 恢复存档 / 新增规矩 各至少一例被拒；
  3. 拒绝后任务 JSON 与账本笔数完全不变；
  4. “任务完成多少了”仍返回任务进度且不触发模型；
  5. “奶茶 15”仍只出 pending 草稿，`¥15.00`；
  6. “确认 编号”仍入账并推进 revision；“取消 编号”仍不写账；
  7. 模型 `invalid-json` / `timeout` 时删除请求仍被确定性拒绝，不变任务查询；
  8. 未配对用户发送“删除任务”仍只得到配对提示、不调用模型。
- 结果：`node scripts/verify-core.cjs` → **232/232 PASS**；`node scripts/verify-server.cjs` → **219/219 PASS**，连续 5 次全部通过（退出码 0）。
- 本轮未改前端，浏览器自检保持 40/40；未新增或覆盖截图。

### 修改文件（S6.6.3）

- 修改：`campusmate/server/wechat-commands.js`、`campusmate/server/wechat-gateway.js`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`.env`、业务 schema、QQ / 飞书推送、`server/wechat-ilink.js` 协议字段、记账确认规则、`scripts/qq-listen-openid.cjs`。

### 仍存在的限制 / 后续项

1. 写意图拦截是正则规则，可能漏掉很绕的说法（如“别让它出现在任务列表里”），但漏掉的请求仍只会进入只读问答或草稿，不会执行真实写操作。
2. 未做“记账草稿事由前缀清理”（把“帮我记下奶茶”清洗为“奶茶”）：会扩大 `parser.parseNl` 影响面并可能误删商户名里的“记下/记录”，按约定单独列为后续项。
3. S6.6.1 记录的极端情况仍在：账本已写入但草稿确认状态落盘失败时，重启后重复确认可能重复入账，仍建议后续用 `entryId` / `revision` 做幂等。

---

## S7.1 飞书每日定时主动推送（本机 Node 调度，已提交 `1a3c581`，真机已验收）

- 日期：2026-12-24
- 目标：在传令鸟页提供可配置的飞书每日定时简报，明确它是**本机 Node 调度，不是云端定时任务**。

### 已实现

- 新增 `server/briefing.js`（纯函数）：只读 state，调用 `js/render.js` 的 `briefLines()` 生成简报；标题固定 `CampusMate · 每日冒险简报`。
- `js/render.js` 抽出 `briefLines(state)`：浏览器「传令鸟预览」与服务端定时推送共用同一套 `derive()` 统计口径（预算剩余 / 今日支出与笔数 / 3 天内临期订阅 / 任务与子步骤 / 本周学习），不再维护两份金额计算。
- 新增 `server/push-scheduler.js`：
  - 每 30 秒 tick 一次本机时间；`enabled` + 飞书已配置 + 到达设定分钟 + 当天未成功才发送 `notify.send(..., "feishu", ..., { format: "markdown" })`。
  - 配置与运行状态写入 `server/data/push-schedule.json`（`enabled` / `channel:"feishu"` / `time` / `lastSuccessDate` / `lastAttemptAt` / `lastSuccessAt` / `lastErrorKind` / `lastErrorMessage` / `attemptsToday` + 内部 `attemptsDate` / `nextRetryAt` / `lastManualAt` / `lastManualOk`）。
  - 当天成功后 tick、重启、重复检查都不再发送；重启读取持久化状态；不补发昨天或服务关闭期间错过的任务。
  - 失败退避 1 / 5 / 15 / 30 / 60 分钟，当天最多 5 次；认证 / 配置类错误（飞书返回业务 code、HTTP 4xx）当天不再重试。
  - 原子写：唯一临时名 + `rename`，对 Windows `EPERM` / `EBUSY` / `EACCES` 有限重试；调度错误独立记录，不混入微信 `lastErrorKind`。
  - 简报生成与发送全程只读：不写账本、不写 `chat.messages`、不推进 `revision`。
- HTTP API：`GET /api/notify/schedule`（脱敏状态 + `nextRunAt`）、`PUT /api/notify/schedule`（`{enabled, time}` 校验；飞书未配置时 400 且不进入开启态）、`POST /api/notify/schedule/run-now`（立即发送，记录尝试但不写 `lastSuccessDate`；未配置 503）。均沿用现有 token 鉴权中间件。
- `server/index.js`：HTTP 启动后创建并 `start()` 调度器，`close()` 时停止；健康检查 `version` 升为 `s7.1`，`endpoints` 补三条新接口。
- 前端：`js/sync.js` 新增 `getNotifySchedule` / `saveNotifySchedule` / `runNotifySchedule` 与脱敏展示状态（含表单草稿）；`js/render.js` 新增「S7.1 · 定时主动推送 · 飞书」卡片（开关、`<input type="time">` 默认 08:30、保存、立即发送、飞书配置 / 下次运行 / 最近成功 / 最近尝试 / 今日尝试次数 / 脱敏错误、三条诚实说明）；`js/app.js` 加载、保存、立即发送、按钮禁用与结果提示，页面初始化后拉取一次状态。**不使用浏览器 setInterval 做定时推送**。
- 自检新增 `S7.1 飞书定时推送卡片与简报`（只追加不替换，共 41 项）。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **240/240 PASS**（新增 8 项：简报 5 行结构、今日支出与 derive 一致、本机调度/不补发/非 cron 文案、状态文案区分、同步层三方法、展示状态脱敏、未配置保存 400、未配置 run-now 503）。
- `node campusmate/scripts/verify-server.cjs` → **245/245 PASS**，连续 5 次全部通过（退出码 0，单次约 6.3s）。新增 26 项覆盖：默认关闭不发请求、非法 HH:MM / 非布尔 enabled 被拒、到点只发一次且同分钟不重发、重启后当天不重发、5xx 失败脱敏 + 退避不紧密重试、认证/配置类错误当天停试、run-now 发送服务端简报且不改 `lastSuccessDate`、手动试发后到点仍发送、发送前后 `revision` / 账本笔数 / `chat.messages` 不变、状态接口无 Webhook/secret/Authorization/绝对路径、未配置时不能开启与 run-now 503、错过时间不补发且下次顺延次日。
- 浏览器 `CM.debug.selfCheck()` → **41/41 PASS**：390×844 下 `scrollWidth 390 / clientWidth 390`，1440×900 下 `scrollWidth 1425 / clientWidth 1425`，均无横向溢出；定时卡片标题、`type=time` 输入（默认 08:30）、保存 / 立即发送按钮与说明文案均存在。
- 顺手修复 `verify-server.cjs` 一处**既有偶发失败**：`确认 0000` / `取消 0000` 可能撞上随机生成的 4 位草稿编号，改为 5 位 `00000`（网关草稿编号固定 4 位，不可能命中）。不改产品逻辑。

### 修改文件（S7.1）

- 新增：`campusmate/server/briefing.js`、`campusmate/server/push-scheduler.js`
- 修改：`campusmate/server/index.js`、`campusmate/js/render.js`、`campusmate/js/sync.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`、`.gitignore`（显式忽略 `push-schedule.json`）
- 未改：`.env`、业务 schema（仍 v6）、金额整数分、XP、SQLite 主表结构、S6.5 revision 乐观锁、微信草稿确认 / 幂等规则、QQ 官方 API 错误分类、飞书手动推送协议、`scripts/qq-listen-openid.cjs`。

### 仍存在的限制 / 后续项

1. 定时依赖本机进程持续运行；休眠 / 关机 / 退出服务 / 错过设定分钟都不会发送（设计上不补发），稳定定时需部署到长期运行的云服务器。
2. 调度器只做飞书；QQ 定时、微信定时、自然语言周期规则（cron 解析）、阈值实时预警均不在本阶段。
3. 未做真实飞书真机验证：自动化全部使用 mock fetch，真机需按 README 第 7.4 / 11 节步骤自测。
4. 多实例同时运行会各写各的 `push-schedule.json`，不在支持范围。

---

## S7.2 前端长列表闭环、订阅/任务录入与本月统计修复（待提交）

- 日期：2026-12-24；基线 `fc24b7c`
- 目标：长列表不再随数据无限撑长页面；补齐订阅、任务、自定义子步骤的新增/删除闭环；NOW 纸条保存后有明确查看路径；「本月已花」只统计本月账目。**未升级 SCHEMA_VERSION（仍 v6），未新增依赖，未改 .env / server/data / 微信网关 / QQ / S7.1 飞书调度。**

### 已实现

- **统一长列表滚动**：`.renewal-list`（renewal）/`.pending-list`（pending）/`.ledger-list`（ledger）/`.task-list`（tasks）/`.entry-list`（diary）/`.rule-list`（rules）全部加 `data-scroll-key` + `overflow-y:auto` + `overscroll-behavior:contain`，上限分别为 `min(220px,34vh)`、`min(300px,44vh)`、`min(420px,58vh)`；`app.js` 新增 `captureListScroll` / `restoreListScroll`，重渲染保留原滚动位置。
- **只有新增一条成功才滚动**：`commitWrite` 新增 `revealInList`（订阅→renewal、待确认→pending、账目/小票/快捷键→ledger、任务/子步骤→tasks、日记→diary（置顶）、规矩→rules）；勾选、删除、切换状态、保存 NOW 都不跳到底部。S7.2.1 起订阅 / 任务 / 子步骤改为 `revealSelector` 精准定位到新行（见下方补丁说明）。- **订阅闭环**：新增 `CM.model.addSubscription / removeSubscription / restoreSubscription / revertSubscriptionDate / advanceChargeDate`；页面「续费预警卷轴」内 `<details>` 折叠表单（名称 30 字、金额走 `CM.parser.amountToCents`、日期、每月/每年）；每行 `data-del-sub` 删除，`mandatory` 二次确认 + 单步撤销；存在 pending 时模型层拒绝删除、按钮禁用。
- **扣费日推进**：`confirmPending` 成功后按 cycle 推进 `nextChargeDate`（月末收敛、闰日 2/29 → 2/28），忽略不推进；「订阅入账」撤销按「删账本 → 恢复 pending → 回滚扣费日」顺序执行（`subscription-date-revert`）。
- **任务闭环**：新增 `addTask`（默认 20XP、未完成、无子步骤，可选 XP 限制 1–100）、`removeTask/restoreTask`、`addStep/removeStep/restoreStep`；任务顶部新增表单、每任务 `step-add-form` 行内添加（同任务文本去重）、`data-del-task` / `data-del-step` 删除均 `mandatory` 确认 + 撤销恢复原位置；删除不扣回已发 XP，恢复保留 done/xpGranted。
- **本月统计**：`derive` 先按 `today.slice(0,7)` 过滤出月账目，`spent / remaining / hpPct / categories / monthCount` 全部改为本月口径；`summary.spendCents / count` 仍为今日；账目列表只展示本月、文案「本月还没有账目」、`共 N 笔` 用本月笔数，并注明历史账目仍保留在存档与 JSON 导出。
- **NOW 查看闭环**：冒险日记 NOW 卡片新增 `data-goto-tab="status"`「去状态页查看」，状态页只读卡片新增 `data-goto-tab="diary"`「去编辑 NOW」，复用 `setTab`；只读 textarea 仍为 readonly。
- **storage**：`cycle` 仅接受 month/year，缺失或非法回退 month 并写入规范化 issues。
- **自检**：新增 `S7.2 长列表与订阅任务录入`（只追加不替换，41 → 42 项）。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **276/276 PASS**（新增 36 项：上月账目不计入本月 spent / 分类 / monthCount、今日口径不变、订阅四类非法输入拦截、月付/年付/跨年/月末收敛/闰日推进、确认入账推进 + 撤销全恢复、忽略不推进、pending 禁止删除与按 index 恢复、任务空标题/XP 边界/默认值/删除不扣 XP/恢复保留 xpGranted/不重复发 XP、子步骤结构/去重/空值/删除恢复、storage cycle 回退、6 个滚动容器与录入删除入口、NOW 双向跳转、本月列表口径、pending 时删除按钮禁用、S7.2.1 data 定位锚点）。
- `node campusmate/scripts/verify-server.cjs` → **245/245 PASS**（未改 HTTP 结构；`server/briefing.js` 共用 `derive`，本月口径变更后简报语义仍正确）。
- 浏览器 `CM.debug.selfCheck()` → **42/42 PASS**：390×844 `scrollWidth 390 / clientWidth 390`，1440×900 `1425 / 1425`，console error 0；`.ledger-list` 在 390px 下 `scrollHeight 316 > clientHeight 300`（内部滚动生效，页面不再无限变长）。
- 390px 真实交互：新增订阅（每年）→ 新增任务 → 新增自定义子步骤 → 任务删除 `mandatory` 确认 → 撤销恢复（含子步骤）全部通过；`.renewal-list`/`.task-list` 横向溢出 0。

### 修改文件（S7.2）

- 修改：`campusmate/js/model.js`、`campusmate/js/storage.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`.env`、`server/**`、`SCHEMA_VERSION`、金额整数分、XP 规则、SQLite 主表、S6.5 乐观锁、微信/QQ/飞书协议、`scripts/qq-listen-openid.cjs`、`screenshots/`

### 仍存在的限制

1. 长列表上限是 CSS `max-height`，未做虚拟滚动；单列表上千条时首次渲染仍会一次性生成 DOM。
2. 订阅删除被 pending 阻塞时只提示「请先确认入账或忽略该待确认账单」，未提供一键跳转到该待确认行。
3. 历史月份账目只能通过存档 / JSON / Markdown 导出查看，前端没有「按月切换」视图（本阶段明确不做）。
4. 任务 XP 表单未开放自定义输入，统一使用默认 20XP（模型层已支持 1–100 校验，留给后续入口）。

### S7.2.1 新增条目精准滚动定位（补丁，随 S7.2 一起提交）

- 订阅行 `data-sub-row`、任务行 `data-task-row`、子步骤行 `data-step-row`（保留 `data-step-task`）作为稳定定位锚点。
- `render` / `commitWrite` 在 `revealInList` 之外新增可选 `revealSelector`；原有调用点不受影响。
- `restoreListScroll(revealKey, revealSelector)` + `revealScrollTarget(selector)`：先用 `getBoundingClientRect` 判断目标行是否落在最近 `data-scroll-key` 容器的可视区内，只在不可见时调整该容器的 `scrollTop`（保留 10px 间距），不改外层页面滚动；不使用 `scrollIntoView`。
- 新增订阅 / 任务 / 子步骤改为精准定位新行（订阅按到期日排序、子步骤位于任务内部时也能正确定位）；账目/小票/快捷记账仍到底部，日记到顶部，规矩与待确认账单到底部；勾选、删除、撤销、切换状态仍保持原滚动位置。
- 测试：`verify-core.cjs` 新增 1 项 data 锚点断言（276/276）；`verify-server.cjs` 不受影响（245/245）。390×844 实测：新增订阅（排序不在底部）后新行可见且 `window.scrollY` 保持 0；12 条订阅溢出时容器 `scrollTop 512 < 最大 573`（未跳到底部）且新行可见；新增任务/子步骤同样只滚动容器。

---

## S7.3 补记日期、自定义分类 / 心情、任务折叠与规则边界修正

- 日期：2026-12-24；基线 `1d3673b`（工作区仅未跟踪 `screenshots/*.png` 与 `scripts/qq-listen-openid.cjs`）
- 目标：账本支持补记历史日期与月份浏览；分类支持用户自建并在所有选择处生效；日记心情可自定义并补记日期；任务子步骤可收起/展开；NOW 标题视觉强化；传令鸟规矩区文案诚实化；修正微信只读「本月支出/笔数」口径。**未升级 SCHEMA_VERSION（仍 v6），未新增 SQLite 表，未引入依赖或 CDN，未改 .env / server/data / 微信·QQ·飞书协议 / S7.1 调度器 / S6.5 乐观锁与撤销框架。**

### 已实现

- **NOW 星标**：新增 `nowCardHead()`，状态页与冒险日记页 NOW 标题前渲染 `<span class="now-star">★</span>`（暖金 `#C48A16`，`.now-title` 略增字号），保存 / 字数 / 撤销 / 双向跳转逻辑未改，390px 布局正常。
- **自定义分类**：`finance.customCategories: string[]`（可选字段，旧存档安全补 `[]`）。模型新增 `listCategories / addCustomCategory / removeCustomCategory / restoreCustomCategory`（trim、非空、≤8 字、拒绝与内置或已有自定义重名；被账本或 `finance.learnedRules` 引用时拒绝删除并返回明确错误）；撤销新增 `custom-category-remove` / `custom-category-restore`。`storage.normalize` 先规范化 `customCategories`（丢弃空值 / 超长 / 重名 / 重复 / 非字符串并写 issues），再用「内置 + 自定义」校验账本与学习规则分类，合法自定义分类不再被回退成「订阅其他」。手动记账、小票模拟 / OCR 确认卡、自然语言记账确认卡都使用「内置 + 自定义」；账本卡片新增 `<details>` 分类管理与 `data-del-cat` 删除入口（未占用删除需 `mandatory` 确认 + 撤销）。`render.derive` 的分类统计、今日主类目、环形图、图例覆盖自定义分类，超出内置色板时循环取色。`parser.detectCategory / parseNl / parseReceipt / parseOcrResult` 新增可选 `categories`，学习规则命中自定义分类也生效，旧调用仍只认内置分类。
- **补记日期与月份浏览**：手动记账新增 `#manualDate`（`type=date`，默认今天、`max` 今天），`onManualSubmit` 经 `pickLedgerDate()` 传给 `addLedger`（模型层仍严格校验，非法日期回退今天）。账本新增月份条（`data-ledger-month` 上一月 / 当前 `YYYY-MM` / 下一月 / 非本月时「回到本月」），禁止未来月份；查看历史月份时列表只显示该月账目，汇总行显示「YYYY-MM 支出 · 共 N 笔」并注明不改变当前预算；空态「该月还没有账目」。新增手动 / OCR / 自然语言 / 快捷键记账后自动切到该账目月份并用 `data-ledger-row` 精准定位新行；删除后小计与列表实时刷新，撤销仍回原位置。月份只存前端内存，不写存档、不改 `derive` 的真实本月口径。
- **微信本月口径**：`server/wechat-commands.js` 的「本月支出 / 本月笔数」改为只统计当前 `YYYY-MM`，今日查询不变；`buildModelSummary` 的 `ledgerCount` 改为 `derived.monthCount`，与本月支出同口径。
- **任务折叠**：有子步骤的任务渲染 `data-task-collapse` + `aria-expanded` 按钮（「收起 ▲」/「展开 N 步 ▼」），收起时给 `.substep-list` 与 `.step-add-form` 加 `hidden`；无子步骤不渲染按钮。折叠状态保存在 `app.js` 的 `collapsedTasks`（前端会话内存，不写存档，刷新默认展开）；勾选 / 删除 / 撤销 / 切页签保持各自状态；预设拆解或新增步骤自动展开并定位。XP、删除恢复与重复领取防护未改。
- **日记自定义心情与补记日期**：心情改为 `input + datalist`（候选 = 内置心情 + 历史日记心情，去重），模型允许 1–4 字（空值回退「记」，超长返回明确错误），旧日记任意心情文本继续保留；新增 `#diaryDate`（默认今天、`max` 今天），`onDiarySubmit` 使用所选日期，确认卡在非今天时显示实际日期；仍 `unshift` 置顶、条目展示所选日期。
- **传令鸟诚实化**：标题改「规矩备注与静默时段」，计数改「N 条备注」；新增说明「只保存个人规矩文本与手动启用标记，不会被解析成自动条件、不会自动定时执行或推送」「真正的定时推送是 S7.1 飞书每日简报」「分类自动学习规则在存档设置」，并提供 `data-goto-tab="save"`「去存档设置看分类规则」（传令鸟面板补了全局跳转委托）。静默说明改为只作用于本地「生成今日早报」的落库 / 静默标记，S7.1 定时简报不读取 `messenger.dnd`。规矩新增 / 启停 / 删除 / 撤销数据能力未改。
- **服务端 AI/OCR 动态分类**：`server/ai.js` 新增 `allowedCategories(body)`（读取 `body.categories` 或 `body.state.finance.customCategories`，≤8 字、去重），聊天 / 微信 / OCR 提示词改为函数并追加允许分类，`validateSuggestion`、`parseOcrResult` 用同一白名单归一化；未传时仍只用内置分类，模型不能创建分类。`js/sync.js` 的 `chat` / `receiptOcr` 支持可选 `categories` 参数，前端传入 `CM.model.listCategories(state)`。
- **自检**：新增 `S7.3 自定义分类与补记日期`（只追加不替换，42 → 43 项），用副本探测分类新增/重名/超长/占用拦截、心情长度、补记日期与月份条、折叠按钮、NOW 星标与传令鸟诚实文案；账目分类校验改用「内置 + 自定义」。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **303/303 PASS**（新增 27 项：自定义分类规范化 / 新增 / 重名 / 长度 / 占用拦截 / 删除与撤销、自定义分类进入 derive 与下拉、学习规则命中自定义分类、补记历史日期不影响本月 spent/monthCount、历史月份列表与小计、未来月份禁止、历史空月份文案、折叠按钮与 aria-expanded / hidden、日记自定义心情与超长拦截 / 历史日期展示、NOW 星标、传令鸟诚实文案与存档设置入口、调色板循环取色）。
- `node campusmate/scripts/verify-server.cjs` → **252/252 PASS**（新增 7 项：微信本月支出 / 笔数排除上月与未来数据、今日口径不变、模型摘要 `ledgerCount` 同口径、AI 请求携带 `categories` / `state.finance.customCategories` 进入提示与归一化、未携带时只用内置分类、结果与请求体不泄漏密钥或模型地址）。
- 浏览器（无头 Chrome + CDP，390×844 与 1440×900）：`CM.debug.selfCheck()` → **43/43 PASS**；`scrollWidth 375 / innerWidth 390`、`1425 / 1440`，无横向溢出；console error 0、未捕获异常 0。390px 真实交互：新增自定义分类「宠物」→ 分类下拉同步且出现删除入口 → 补记 40 天前账目后自动切到 `2026-11 历史` 并定位新行 → 回到本月 → 任务收起（`aria-expanded=false`、子步骤与添加表单隐藏）再展开 → 新增步骤后自动展开（步骤 2→3）→ 自定义心情「乐」+ 补记日期写日记（确认卡弹出）→ 传令鸟「去存档设置看分类规则」跳转成功。截图：`screenshots/s7.3-quests-390.png`、`s7.3-diary-390.png`、`s7.3-messenger-390.png`、`s7.3-status-1440.png`（未跟踪、不提交）。

### 修改文件（S7.3）

- 修改：`campusmate/js/seed.js`、`js/model.js`、`js/storage.js`、`js/parser.js`、`js/render.js`、`js/app.js`、`js/sync.js`、`css/styles.css`、`server/ai.js`、`server/wechat-commands.js`、`scripts/verify-core.cjs`、`scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`.env`、`server/data/`、SQLite 表结构、微信 / QQ / 飞书协议、S7.1 调度器、S6.5 乐观锁、撤销框架、`scripts/qq-listen-openid.cjs`、`screenshots/`（保持未跟踪）

### 仍存在的限制

1. 自定义分类只有名称，没有颜色 / 图标 / 排序设置；色板按顺序循环复用。
2. 月份浏览只作用于账本列表与小计，不提供按月的图表、导出过滤或日记月份筛选。
3. 心情只做长度校验（1–4 字），不做敏感词或枚举限制；候选仅来自内置 + 历史日记。
4. 任务折叠状态不持久化，刷新后全部展开。
5. 传令鸟「规矩备注」仍是纯文本记录，**没有**通用规则引擎：不解析条件、不做阈值预警、不执行定时任务；真正的定时只有 S7.1 飞书每日简报。
6. 微信只读查询按服务端 `seed.todayISO(0)` 判定「本月 / 今日」，依赖服务器本机时区。

---

## S7.4 任务卡弹性布局 / 分类直接输入自动创建 / 日记心情候选修复

- 日期：2026-12-24；基线 `67b170a`（S7.3 已提交；工作区仅未跟踪截图与 `scripts/qq-listen-openid.cjs`）
- 范围：只修 3 个人工验收问题。**未改传令鸟 / 长期规矩 / 静默时段 / 飞书调度 / 微信 / QQ 逻辑，未升级 `SCHEMA_VERSION`（仍 6），未加依赖或 CDN，未执行任何 Git 写操作。**

### 已实现

1. **桌面任务卡高度对齐**：`renderQuests` 给右侧任务卡加 `task-card` 类；新增 `@media (min-width: 901px)` 规则：`.split-grid > .task-card { display:flex; flex-direction:column; min-height:0 }`，`.task-card .task-list { flex:1 1 0; min-height:180px; max-height:none }`。任务列表占据新增表单下方的剩余空间并在内部滚动，任务较少时不再在右下方留大片空白；纯 CSS，无 JS 计算高度。`<=900px` 仍单列并沿用 S7.2 的 `min(420px, 58vh)` 上限。`data-task-row` / `data-step-row` / `data-sub-row` 与 `revealScrollTarget()` 未改。
2. **账本分类直接输入并自动创建**：手动记账分类由 `select` 改为 `input + datalist`（保留 `id="manualCategory"`，新增 `list="ledgerCategoryOptions"`），候选来自 `CM.model.listCategories(state)`。新增纯函数 `CM.model.resolveCategoryInput(state, rawName)`：trim 后留空按「餐饮」、已存在直接复用且不重复创建、不存在且 ≤8 字标记 `created`。`onManualSubmit` 先在状态副本上校验「创建分类 + 写账」，两者都通过才写入真实状态，避免半截写入；同时把日期改成严格校验（合法且不晚于今天，留空用今天）。成功提示明确「已记一笔，并新增分类「X」」。撤销该账目时分类保留（撤销 op 仍只有 `ledger-remove`），分类只有在无账目与学习规则引用后才可手动删除。小票模拟 / OCR 确认卡 / 微信记账链路未改。
3. **日记心情候选修复**：心情输入框去掉 `value="记"` 预填（浏览器会按当前值过滤 datalist 导致只剩「记」），改为空值 + `placeholder="默认：记"`；datalist 仍包含 `seed.MOODS` 的「稳、燃、急、爽、记」与历史日记心情。空心情提交仍由 `model.addDiaryEntry` 回退为「记」，确认弹窗展示最终心情；自定义日期、历史日期校验、撤销与列表渲染未改，未迁移日记数据。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **315/315 PASS**（新增 12 项：trim 已有分类不重复创建、留空按餐饮、新分类只解析不写入、创建分类并记账、分类超长 / 金额非法不写入、新分类可用于学习规则并命中解析、撤销账目保留分类、空心情回退「记」、分类 input+datalist 渲染、`task-card` 类、心情输入框无预填且候选含全部内置心情）。
- `node campusmate/scripts/verify-server.cjs` → **252/252 PASS**（本轮未改服务端）。
- 浏览器（无头 Chrome + CDP，1440×900 与 390×844）：`CM.debug.selfCheck()` **43/43 PASS**，console error 0、未捕获异常 0。
  - 1440：任务卡高 752px、任务列表 604px、卡底间距 13px（仅内边距），`display:flex`；追加到 11 个任务后 `scrollHeight 964 > clientHeight 604`，列表内部滚动且卡片不产生大片空白。
  - 分类：输入 `"  宠物  "` 记账 → 账目分类「宠物」、新增自定义分类「宠物」、toast「已记一笔，并新增分类「宠物」」；输入 `" 餐饮 "` → 复用内置分类，自定义分类未重复；输入 9 字分类 → 账目数量与分类列表均未变化。
  - 390：任务卡 `display:block`、列表 `max-height 420px` 且内部可滚动，`scrollWidth 375 / innerWidth 390` 无横向溢出；移动端输入「文具」同样自动创建并记账。
  - 日记心情：输入框 `value=""`、`placeholder="默认：记"`、候选 `["稳","燃","急","爽","记"]`；输入「乐」+ 补记日期写入成功。
  - 截图（未跟踪、不提交）：`screenshots/s7.4-quests-1440.png`、`s7.4-quests-1440-many.png`、`s7.4-diary-1440.png`、`s7.4-quests-390.png`、`s7.4-diary-390.png`。

### 修改文件（S7.4）

- 修改：`campusmate/js/model.js`（`resolveCategoryInput`）、`campusmate/js/render.js`（分类 input+datalist、`task-card` 类、心情无预填）、`campusmate/js/app.js`（`onManualSubmit` 严格校验 + 副本写前校验 + 自动创建分类提示）、`campusmate/css/styles.css`（桌面任务卡 flex）、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：传令鸟 / 长期规矩 / 静默时段 / 飞书调度 / 微信 / QQ、`.env`、`server/**`、SQLite、`SCHEMA_VERSION`、`screenshots/`（保持未跟踪）、`scripts/qq-listen-openid.cjs`

### 已知限制

1. 桌面任务列表的剩余空间在任务少时仍是空白区域（属于列表容器本体，可滚动），不做骨架占位或拉伸卡片。
2. 自动创建分类不做模糊匹配或同音字纠正，仅 trim 后精确匹配。
3. 分类输入为自由文本，非法字符（标点、emoji）不做额外限制，只有长度与重名校验。
4. 心情仍只有 1–4 字长度校验，不做敏感词过滤。

---

## S7.4.1 日记心情候选管理

- 日期：2026-12-24；基线 `0acb7e4`（S7.4 已提交；工作区仅未跟踪截图与 `scripts/qq-listen-openid.cjs`）
- 范围：只做手动日记的心情候选管理。**未改账本分类、传令鸟、飞书、微信、QQ 与服务端接口；未升级 `SCHEMA_VERSION`（仍 6）；未加依赖；未执行任何 Git 写操作。**

### 已实现

1. **数据结构**：新增可选字段 `diary.customMoods`（用户候选）与 `diary.hiddenMoods`（已移除候选），`seed.buildScenario` 默认 `[]`；`storage.normalize` 缺失时安全补空数组。
2. **旧存档迁移**：`normalize` 先规范化两个数组（trim、1–4 字、排除内置、去重），再从 `diary.entries` 提取非内置、未隐藏、未重复的心情补进 `customMoods`；已在 `hiddenMoods` 的历史心情不会被重新加回。
3. **模型函数**：`listMoodCandidates(state)`、`addMoodCandidate(state, rawName)`、`removeMoodCandidate(state, name)`、`restoreMoodCandidate(state, name, index)`；`addDiaryEntry` 写入非内置心情时自动沉淀为候选并从 `hiddenMoods` 移除（空心情仍回退「记」，不产生空候选）。
4. **删除语义**：删除候选只从 `customMoods` 移除并加入 `hiddenMoods`，**不修改历史日记**；被日记引用也允许删除；内置心情不显示删除按钮。
5. **撤销**：新增 op `mood-remove`（撤销新增，仅移除候选、不写 hidden）与 `mood-restore`（撤销删除，恢复原位置并从 hidden 移除）。
6. **界面**：手动日记表单下方新增「管理心情候选」`<details class="cat-box mood-box">`（`#moodForm` + `#moodName` + `data-del-mood`），删除前 `askConfirm({mandatory:true})`，文案为“只移除后续输入候选，不会删除或修改已有日记；以后手动输入仍可使用。”；datalist 候选改为「内置 + `customMoods`」。
7. **脚本层**：`onMoodAdd` / `onMoodDelete` 先在状态副本校验再写真实状态，`commitWrite` 统一保存与撤销；取消确认不会产生候选。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **328/328 PASS**（新增 13 项：新存档含两个空数组、旧日记心情迁移去重排除内置、hidden 不回流、trim/空值/超长/内置/重复拦截、写入新心情自动沉淀、空心情回退「记」且无空候选、删除已用心情保留日记、再次 normalize 不加回、重新添加移出 hidden、新增/删除撤销、渲染管理表单与删除按钮且内置无删除按钮）。
- `node campusmate/scripts/verify-server.cjs` → **252/252 PASS**（本轮未改服务端）。
- 浏览器（无头 Chrome + CDP，1440×900 与 390×844）：`CM.debug.selfCheck()` **43/43 PASS**，console error 0、未捕获异常 0。
  - 1440：管理区摘要「管理心情候选 0 个」→ 写一条「郭德纲」心情日记后候选出现 → 输入 `"  平静  "` 新增成功且 datalist 出现 → 删除确认文案完全匹配 → 删除后 `customMoods` 移除、`hiddenMoods` 记录，撤销后恢复 → 删除已被使用的「郭德纲」后候选消失但日记仍显示该心情标签 → 刷新后隐藏心情未回流、历史标签仍在 → 写「满足」后自动进入候选。
  - 390：`scrollWidth 375 / innerWidth 390` 无横向溢出，管理区宽 263px 可点击。
  - 截图（未跟踪、不提交）：`screenshots/s7.4.1-diary-1440.png`、`s7.4.1-diary-390.png`。

### 修改文件（S7.4.1）

- 修改：`campusmate/js/seed.js`、`campusmate/js/storage.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：账本分类逻辑、传令鸟 / 长期规矩 / 静默时段 / 飞书调度 / 微信 / QQ、`server/**`、`.env`、SQLite、`SCHEMA_VERSION`、`screenshots/`、`scripts/qq-listen-openid.cjs`

### 已知限制

1. 心情没有颜色、排序、使用次数统计与分组。
2. `hiddenMoods` 只会阻止 normalize 自动回流；用户手动输入被隐藏的心情时仍会写入日记并重新沉淀为候选（这是预期行为）。
3. 服务端 / 微信端没有日记阅读或心情管理能力。

---

## S7.5 启用中的长期规矩进入每日简报

- 日期：2026-12-24；基线 `bf29dd7`（S7.4.1 已提交）；改动前 core 328、server 252
- 范围：只做「启用规矩追加到每日简报」这一个小闭环。**未做阈值预警、自然语言规则解析、推送频率扩展、静默延迟队列、QQ/微信定时推送；未改 S7.1 调度时间 / 去重 / 退避 / run-now 语义；未升级 `SCHEMA_VERSION`；未加依赖、表、环境变量或接口；未执行任何 Git 写操作。**

### 已实现

1. **纯函数**：`js/render.js` 新增 `briefRuleLines(state)`（随 `CM.render` 导出），只收集 `messenger.rules` 中 `enabled === true` 且 `text.trim()` 非空的规矩，按原顺序输出；`briefLines(state)` 在原有 5 行后 `concat` 该结果。
2. **格式**：有可展示规矩时输出「📌 我的关注」+ 每条「- 规矩内容」；最多 5 条，超过时追加「……等 N 条，可在 CampusMate 查看全部」（N 为启用总数）；无可用规矩时保持原 5 行、不输出空标题。
3. **文本折叠**：`text.replace(/\s+/g, " ").trim()` 折叠连续换行与多余空白，避免一条规矩破坏飞书消息多行结构；长度仍受既有 `RULE_TEXT_MAX` 约束，不新增业务字段。
4. **服务端复用**：`server/briefing.js` 未改逻辑，仍调用 `render.briefLines(state)`，因此定时推送与「立即发送」自动带上规矩；未另写筛选 / 截断 / 金额统计。
5. **页面文案**：传令鸟「规矩备注与静默时段」新增一句「启用中的规矩会作为「我的关注」附在每日飞书简报末尾；它仍是备注，不会自动判断是否完成。」，并保留「不会被解析成自动条件」「当前不读取 messenger.dnd」等诚实边界；未改名、未新增阈值 / 频率 / 静默队列 / AI 解析入口。
6. **边界**：简报生成只读 state，不改账本 / 任务 / 订阅 / 学习数据，也不改变推送时间。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **334/334 PASS**（S7.1 原「简报恰好 5 行」用例改为「无启用规矩」状态继续保留；新增 6 项：无启用规矩保持 5 行且无「我的关注」、启用 2 条 + 停用 1 条按序展示、换行/连续空格折叠且空白文本不出条目、超过 5 条只展示前 5 并提示总数、前 5 行仍为预算/今日支出/订阅/任务/学习且与无规矩状态一致、传令鸟文案说明进入简报并保留边界）。
- `node campusmate/scripts/verify-server.cjs` → **255/255 PASS**（新增 3 项：`briefing.build` 含启用规矩与「我的关注」、停用规矩不进入服务端简报、定时发送请求体含启用规矩且不含停用规矩；原有发送次数、revision 不变、run-now 不写 `lastSuccessDate` 等断言未改动）。
- 浏览器（无头 Chrome + CDP，1440×900 与 390×844）：`CM.debug.selfCheck()` **43/43 PASS**，console error 0、未捕获异常 0。
  - 1440：默认 3 条启用规矩时预览为 9 行（5 行统计 + 标题 + 3 条）；新增「S7.5 浏览器规矩 C」并确认后预览出现该条；停用后预览不再出现该条。
  - 390：`scrollWidth 375 / innerWidth 390` 无横向溢出，预览包含「我的关注」。
  - 截图（未跟踪、不提交）：`screenshots/s7.5-messenger-1440.png`、`screenshots/s7.5-messenger-390.png`。

### 修改文件（S7.5）

- 修改：`campusmate/js/render.js`（`briefLines` 追加 + `briefRuleLines` + 传令鸟文案）、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/briefing.js`、S7.1 调度器、微信 / QQ / 飞书协议、账本分类、日记心情、任务折叠、`.env`、SQLite、`SCHEMA_VERSION`、`screenshots/`、`scripts/qq-listen-openid.cjs`

### 已知限制

1. 规矩只是文本展示，不做条件解析、阈值预警或完成状态判断。
2. 超过 5 条只显示前 5 条 + 总数提示，不提供分页或详情链接。
3. 静默时段仍不拦截 S7.1 定时推送；QQ / 微信没有定时主动推送。

---

## S7.5.1 今日定时锁状态解释与测试解锁

- 日期：2026-12-24；基线 `bf29dd7`（S7.4.1）+ S7.5（提交 `0632a09`）；改动前 core 334、server 255
- 范围：只解决「今天已成功后改时间不重发，用户以为定时坏了」的提示问题，并提供显式二次确认的本机测试解锁入口。**未改变「默认不允许同一天重复定时发送」的产品规则，未改 QQ / 微信 / 账本 / 日记 / 预警相关模块，未升级 `SCHEMA_VERSION`（仍 6），未加依赖或数据库表，未执行任何 Git 写操作。**

### 已实现

1. **状态字段**：`scheduler.status()` 新增脱敏 `lastSuccessDate`、`todaySent`、`canResetToday`（今天已成功，或今天仍有失败尝试 / 退避状态）；不返回 Webhook、secret、绝对路径或用户 ID。
2. **`resetToday(reference)`**：仅清 `lastSuccessDate / attemptsToday / attemptsDate / nextRetryAt / lastErrorKind / lastErrorMessage`，保留 `lastSuccessAt / lastAttemptAt / lastManualAt / lastManualOk`；必须 `persist()`，失败返回 500 且不假装成功；不发消息、不写账本、不改 `/api/state`；未开启或飞书未配置返回 400。
3. **不补发**：设定时间今天已过时，重置返回 warning「当前设定时间今天已经过去，重置后也不会补发；请把推送时间改成未来 1–2 分钟后再保存。」，并写入内部 `holdDate` 让 `tick` 返回 `hold-today`，今天不会立即发送；`nextRunAt` 指向明天设定时间。
4. **新接口**：`POST /api/notify/schedule/reset-today`，只接受 POST（其他方法 405），请求体必须 `{ confirm: true }`（否则 400 且不改状态）；成功返回最新状态 + `reset: true` + 可选 `warning`；复用既有 body 限制与错误处理；GET / PUT / run-now 行为不变，`runNow()` 仍不写 `lastSuccessDate`。
5. **前端同步层**：`scheduleUi` / `applyNotifySchedule` / `getNotifyScheduleUi` 增加三个字段；新增 `resetNotifyScheduleToday()`（POST `{confirm:true}`，复用 busy / 错误归一化 / apply / notice）；新增纯函数 `scheduleResetPlan(ui, enabled, time)` 判断是否先保存草稿。
6. **页面**：今天已发送时展示「今天的定时简报已成功发送。修改推送时间不会在今天自动重发……如需立即验证内容，请点「立即发送今日简报」。」，`nextRunAt` 为明天时追加「下次自动运行：明天设定时间。」；新增次级按钮 `#scheduleResetBtn`「解锁今日定时（测试）」，仅在 后端可用 + 已开启 + 飞书已配置 + `canResetToday` + 非 busy 时可见可用；点击后先保存未提交草稿，再用 `askConfirm({ mandatory: true })` 二次确认（文案与按钮「解锁并等待定时发送」完全按要求），取消不发请求，确认后调用重置接口，成功提示并附带 warning。
7. **文案边界**：定时只由本机 Node 后端执行、关闭/休眠/退出不补发、手动「立即发送」不影响当天去重、长期规矩不是 cron、QQ / 微信无定时推送，均保留。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **343/343 PASS**（新增 9 项：同步层字段与重置接口、已发送时渲染按钮与说明、未开启 / 飞书未配置 / 无调度锁 / 后端不可用时隐藏按钮、草稿差异决定先保存、仅渲染或取消不调用重置接口、confirm:true 请求并应用 warning）。
- `node campusmate/scripts/verify-server.cjs` → **270/270 PASS**（新增 15 项：成功后 todaySent / canResetToday、改时间不重发、resetToday 清锁保留历史时间、nextRunAt 指向今天设定时间、持久化后重建仍为空、重置后再次真实发送、过去时间 warning 且 tick 不补发、未开启 400、reset-today 缺少 confirm / confirm 非 true / 非 POST / 未配置 400·405 / 脱敏）。
- 浏览器（无头 Chrome + CDP，1440×900 与 390×844）：`CM.debug.selfCheck()` **43/43 PASS**，console error 0、未捕获异常 0。
  - 1440：预置「今天已发送」状态后，卡片显示已发送说明 +「下次自动运行：明天设定时间。」+ 解锁按钮；点按钮弹确认（文案与「解锁并等待定时发送」符合要求），取消后 `todaySent/canResetToday` 不变；再次确认后按钮隐藏，提示「今日定时锁已重置……历史发送时间仍保留。」并附带过去时间 warning。
  - 390：`scrollWidth 375 / innerWidth 390` 无横向溢出，按钮可见可点。
  - 截图（未跟踪、不提交）：`screenshots/s7.5.1-schedule-reset-1440.png`、`s7.5.1-schedule-reset-1440-after.png`、`s7.5.1-schedule-reset-390.png`。

### 修改文件（S7.5.1）

- 修改：`campusmate/server/push-scheduler.js`、`campusmate/server/index.js`、`campusmate/js/sync.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：QQ / 微信 / 账本分类 / 日记心情 / 预警解析、`.env`、SQLite、`SCHEMA_VERSION`、`screenshots/`、`scripts/qq-listen-openid.cjs`

### 已知限制

1. `holdDate` 只在内存与 `push-schedule.json` 中保存日期字符串；跨天自动失效，不做额外清理。
2. 重置不校验「设定时间是否在未来」，只给 warning；用户需要自行把时间改到未来 1–2 分钟。
3. `canResetToday` 仅代表「今天有锁可解」，不保证一定能发送成功（飞书配置或网络仍可能导致失败）。

---

## S7.5.2 修复解锁后保存未来时间仍不触发

- 日期：2026-12-24；基线 S7.5.1（提交 `b88a386`）；改动前 core 343、server 270、浏览器 43/43
- 范围：只修 `holdDate` 生命周期与 `scheduleResetPlan()` 的开启判定；未改当天去重主规则、`runNow()` 语义、QQ / 微信 / 账本 / 日记 / S7.6 预警解析，`SCHEMA_VERSION` 仍 6，未加依赖或数据库表，未执行任何 Git 写操作。

### 根因

`holdDate` 只在 `resetToday()` 写入、成功发送时清空，`configure()` 保存新时间时未重新评估。因此“先对已过去时间解锁 → 再改成未来时间”后，`tick()` 仍在开头返回 `hold-today`，到点也不发送。

### 修复

1. **`syncHoldDate(nowValue, time)`**：`configure()` 保存 `enabled/time` 后调用——`holdDate` 非今天 → 清空；是今天且目标时间仍在未来（`target + 60s > now`，同一分钟内算未来，避免几十秒误差误判）→ 清空；目标时间今天已过 → 保留；`enabled=false` 时保留不清。
2. **跨天失效**：`resetAttemptsIfNeeded(today)` 发现 `holdDate !== today` 时清空并返回“有变更”；`tick()` 在它返回 `true` 时 `persist()`，清理结果落盘。
3. **语义不变**：`resetToday()` 过去时间写 `holdDate=今天` + warning、未来时间 `holdDate=""` 且 `nextRunAt` 指向今天目标时间；成功发送清空 `holdDate`；当天成功不重复发送；`runNow()` 仍不写 `lastSuccessDate`、不增加定时 `attemptsToday`。
4. **前端**：`scheduleResetPlan()` 先看表单即将保存的 `nextEnabled`——非 `true` 返回 `{allowed:false, reason:"请先开启每日定时推送"}`；再要求服务端 `feishuConfigured`；其余（先保存草稿、强制确认、取消不请求、`confirm:true` 才调用重置接口）不变。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **345/345 PASS**（新增 2 项：表单关闭 / 飞书未配置不允许进入确认；表单开启但服务端未开启仍允许先保存草稿。原草稿差异断言保留）。
- `node campusmate/scripts/verify-server.cjs` → **276/276 PASS**（新增 6 项：过去时间解锁后 `hold-today` 且 0 次发送；保存今天未来时间后 `holdDate` 清空并落盘、`nextRunAt` 指向新时间；到点可真实发送并写 `lastSuccessDate`；保存仍过去的时间保留 `holdDate` 不补发；跨天后旧 `holdDate` 自动失效并落盘、新一天正常发送；未来时间解锁不写 `holdDate` 且到点发送）。
- 浏览器（无头 Chrome + CDP，1440×900 与 390×844，本地临时数据目录 + 预置“今天已发送”）：
  - 390：selfCheck **43/43**、按钮与说明可见、`scrollWidth 375 / innerWidth 390` 无横向溢出。
  - 1440：说明与「下次自动运行：明天设定时间。」正常；取消勾选「开启每日定时推送」后点解锁 → 只提示「请先开启每日定时推送，再解锁今日定时。」且不弹确认；勾回后点解锁弹二次确认（文案与「解锁并等待定时发送」符合要求），取消不改变 `todaySent/canResetToday`；确认后按钮隐藏，提示「今日定时锁已重置……历史发送时间仍保留。」并附过去时间 warning；console error 0、未捕获异常 0。
  - 截图（未跟踪、不提交）：`screenshots/s7.5.2-schedule-reset-1440.png`、`s7.5.2-schedule-reset-1440-after.png`、`screenshots/s7.5.2-schedule-reset-390.png`。

### 修改文件（S7.5.2）

- 修改：`campusmate/server/push-scheduler.js`、`campusmate/js/sync.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 新增内部函数：`syncHoldDate(nowValue, time)`（不改变 `status()` 对外字段）
- 未改：`server/index.js`（接口与字段不变）、`js/render.js`、`js/app.js`、QQ / 微信 / 账本 / 日记 / 预警解析、`.env`、`server/data/`、SQLite、`SCHEMA_VERSION`、`screenshots/`、`scripts/qq-listen-openid.cjs`、`server/data/push-schedule.json`（运行时文件，不提交）

### 真机验收路径（更新）

1. 重启 `node server/index.js`，浏览器 Ctrl+F5。
2. 把推送时间设为**未来 1–2 分钟**并保存。若之前对过去时间解锁过，保存未来时间会自动清空 `holdDate`，`nextRunAt` 指向新时间。
3. 再点「立即发送今日简报」验证内容，或直接点「解锁今日定时（测试）」并确认，然后保持服务运行等待到点自动发送。
4. 若把时间改成另一个过去时间并解锁，仍会返回 warning 且今天不补发。

### 已知限制

1. 同一分钟内保存算“未来”，但若保存时该分钟只剩几秒，仍可能错过触发（需等下一次手动解锁或次日）。
2. `holdDate` 只按日期比较，跨天靠 `tick` / `configure` 惰性清理，不做定时任务。

---

## S7.6 自然语言预警规则解析、确认保存与手动检查

- 日期：2026-12-24；基线 S7.5.2（提交 `45f449a`）；改动前 core 345、server 276、浏览器 43/43
- 范围：只做「解析 → 确认 → 结构化规则 → 本地手动评估」。**不做定时巡检、自动轮询、飞书预警发送、微信 / QQ 主动推送（留给 S7.7）；不改 S7.1/S7.5/S7.5.1/S7.5.2 定时与简报逻辑；未迁移或删除旧 `messenger.rules`；`SCHEMA_VERSION` 仍 6；无新依赖、无数据库迁移；未执行任何 Git 写操作。**

### 已实现

1. **数据结构**：`state.messenger.alertRules[]`（`{ id, sourceText, metric, operator, threshold, unit, severity, enabled, createdAt }`）；`seed.baseMessenger()` 默认 `[]`，不预置规则。`storage.normalize` 对缺失 / 非数组补 `[]`，逐项校验 metric / operator / unit / threshold / sourceText，非法项直接丢弃，合法项补 `id / severity / enabled / createdAt`，旧 `rules / dnd / briefing` 与调度字段不变。
2. **模型层 `js/model.js`**：`validateAlertRuleDraft`（四指标白名单、运算符白名单、renewal 仅 lte、金额元→整数分且最多两位小数、天数 0–365 整数、sourceText 1–80）、`addAlertRule`（重复条件拒绝、默认启用、`makeId("ar")`）、`setAlertRuleEnabled / removeAlertRule / restoreAlertRule`、`evaluateAlertRules`（纯函数，支持 `options.now`，停用规则返回 `skipped`，金额比较全用整数分，订阅证据复用 `nextChargeDate` + 剩余天数口径）、`alertRuleText`；撤销新增 `alert-rule-remove / alert-rule-toggle / alert-rule-restore`。
3. **服务端**：`server/ai.js` 新增 `alertRuleParse(cfg, body)` 与 `alertRuleSystemPrompt()`，`server/index.js` 注册 `POST /api/ai/alert-rule/parse`（非 POST 405，复用 body 限制与脱敏错误处理）。text 1–80 字；未配置 503 `not-configured`；unsupported 200 + `code:"unsupported"`；字段非法 422 `invalid-draft`；超时 504 / 上游 502 / 非 JSON 502 `invalid-response`；金额转整数分、天数整数、指标与单位匹配、renewal 强制 lte；`summary` sanitize + 40 字截断，`sourceText` 用原始 text。请求只含系统提示与 `{text}`，不写 state / 调度文件、不发消息。
4. **前端**：`js/sync.js` 新增 `parseAlertRule(text)`；`js/render.js` 在长期规矩卡片后新增「智能预警规则（手动检查）」卡片（`#alertRuleText`、`#alertParseBtn`、`#alertDraftCard`、`#alertDraftConfirm`、`#alertDraftCancel`、`data-alert-toggle`、`data-del-alert`、`#alertCheckBtn`、`#alertCheckResults`），并保留「AI 只负责翻译，点击确认后才保存；当前仅支持手动检查，不会自动轮询或推送」「不是真实银行卡余额」等说明；`js/app.js` 新增解析（草稿不落库）、确认保存（先 clone 校验再 `commitWrite` + 撤销）、取消、启停、删除（`mandatory` 确认）与手动检查（不写存档、不请求后端）；`css/styles.css` 增加预警卡片样式与 560px 以下按钮换行。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **363/363 PASS**（新增 18 项：normalize 补默认与过滤非法项、金额 300 元→30000 分与三位小数 / NaN / 负数拒绝、指标 / 运算符 / 级别 / 天数白名单、addAlertRule 重复与非法不写入、启停 / 删除 / 恢复、三类撤销 op、lt 与 lte 边界、今日 / 本月支出、订阅证据与无订阅、负数剩余、渲染输入与诚实文案、草稿卡、检查结果与空启用态）。
- `node campusmate/scripts/verify-server.cjs` → **288/288 PASS**（新增 12 项：空文本 400 不请求模型、非 POST 405、未配置 503 且不泄漏配置、合法金额返回整数分、messages 只含系统提示与 text、unsupported、五种非法 draft、Markdown 提取、非 JSON 502、超时 504、上游 500、state / push-schedule.json 不变且不发飞书）。
- 浏览器（无头 Chrome + CDP，1440×900 与 390×844，本地临时数据目录，模型未配置并通过页面内 stub 提供 draft，不访问真实模型）：
  - 1440：selfCheck **43/43**；解析后草稿卡出现但 `alertRules` 仍为空 → 确认后列表出现规则、撤销文案「预警规则 · 新增」→ 立即检查显示「当前未命中 / ¥1,686.10」→ 停用后列表置灰、撤销文案「预警规则 · 启停」→ 删除后列表为空、撤销后规则按原位恢复；另用阈值 ¥5,000 的规则验证「当前命中」。
  - 390：selfCheck **43/43**，`scrollWidth 375 / innerWidth 390` 无横向溢出，解析与检查按钮可见可点；console error 0、未捕获异常 0。
  - 截图（未跟踪、不提交）：`screenshots/s7.6-alert-rules-1440.png`、`screenshots/s7.6-alert-rules-390.png`。

### 修改文件（S7.6）

- 修改：`campusmate/js/seed.js`、`campusmate/js/storage.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/server/ai.js`、`campusmate/server/index.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/push-scheduler.js`、`server/briefing.js`、QQ / 微信模块、账本分类、日记心情、`.env`、`server/data/`、SQLite、`SCHEMA_VERSION`、`screenshots/`、`scripts/qq-listen-openid.cjs`

### 已知限制

1. 结构化规则只能手动检查；没有定时巡检、去重与飞书推送（S7.7）。
2. 解析依赖外部 OpenAI 兼容模型；未配置或超时只能得到明确错误，不会伪造规则。
3. `budget_remaining` 是 CampusMate 预算剩余，不读取真实银行余额；不会自动记账或支付。
4. 同一条件（sourceText + metric + operator + threshold + severity）不允许重复创建，需先删除旧条件。

---

## S7.6.1 修复预警规则解析时输入被清空

- 日期：2026-12-24；基线 S7.6（工作区未提交，服务端 288 / 核心 363）；本轮只修前端输入草稿保留
- 根因：`onAlertParse()` 在请求前 / 校验失败时调用 `render()`，而 `renderMessenger()` 的 `#alertRuleText` 没有绑定临时输入值，整页重绘后输入框被重置为空。

### 修复

1. **临时 UI 状态**：`app.alert.input`（初始 `""`）保存输入原文，只存在内存，不写 state / localStorage / 后端；输入事件只同步该字段与字数节点，不整页重绘（避免焦点与光标跳动）。
2. **`onAlertParse()`**：每次解析先读取输入框原始 value 并写入 `app.alert.input`；空文本 / 超长提示后输入框仍显示原文，空文本提示在 `render()` 之后重新 `qs("alertRuleText")` 再 focus；解析中（`busy`）保留原文并显示“解析中…”；解析失败 / unsupported / 422 / 5xx / 后端不可用均保留原文与行内错误；解析成功显示确认卡时清空输入与 `app.alert.input`。
3. **确认 / 取消**：确认保存成功后继续清空输入与 `app.alert.input`；取消时把草稿 `sourceText` 写回输入框和 `app.alert.input`，关闭确认卡并 focus，方便修改后重新解析。
4. **渲染**：`#alertRuleText` 的 `value` 来自 `alertCtx.input` 并用现有 `esc()` 转义（引号 / 尖括号不会破坏属性）；字数统计按 `alertCtx.input` 长度渲染为 `n/80`，不再固定 `0/80`。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **368/368 PASS**（新增 5 项：输入值 + 字数渲染、引号 / 尖括号转义、草稿态清空输入、失败态保留原文与行内错误、取消态恢复原文并关闭确认卡）。
- `node campusmate/scripts/verify-server.cjs` → **288/288 PASS**（服务端未改，断言数量不变）。
- 浏览器手动验证（无头 Chrome + CDP，1440×900；stub 替代模型，不访问真实模型）：`selfCheck 43/43`；解析失败后输入框仍为「本月生活费余额低于 300 元时高优提醒」、字数 20/80、显示「解析失败：未配置大模型，无法解析预警规则。」；清空后点解析显示「请先用一句话描述预警条件」且焦点回到 `#alertRuleText`；解析成功确认卡出现、输入清空；点取消后原文恢复到输入框（20/80）并关闭确认卡；390 视口 `scrollWidth 375 / innerWidth 390`；console error 0、未捕获异常 0。

### 修改文件（S7.6.1）

- 修改：`campusmate/js/app.js`（`app.alert.input`、onAlertParse / onAlertDraftConfirm / onAlertDraftCancel / input 事件）、`campusmate/js/render.js`（输入 value 与字数来自 alertCtx.input）、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：服务端解析协议、评估规则、数据结构、S7.1–S7.5.2、`SCHEMA_VERSION`（仍 6）、依赖与数据库

---

## S7.7 统一规矩录入、AI 解析标签与手动检查收口

- 日期：2026-12-24；基线 S7.6 + S7.6.1（提交 `dd59756`）；改动前 core 368、server 288
- 范围调整：取消 S7.6 的独立「智能预警规则」录入卡片，规矩只在「规矩备注与静默时段」里新增；**自动巡检、定时评估、命中推送全部顺延到 S7.8**，本轮未实现。未升级 `SCHEMA_VERSION`（仍 6），无新依赖、无数据库表，未改 S7.1 调度器 / holdDate / reset-today / QQ / 微信 / 简报拼接。

### 已实现

1. **规矩字段**：`rules[]` 每项增加 `parseStatus`（ready / note / failed）、`condition`、`parseMessage`、`parsedAt`；旧数据缺字段按 `note`；`note` / `failed` 的 condition 恒为 null；condition 只保留通过白名单的字段。
2. **统一录入**：`onRuleAdd()` 在用户确认后先调 `CM.sync.parseAlertRule(text)`，期间按钮禁用并显示「识别中…」，解析完成后只执行一次 `addRule + commitWrite`。合法 draft → ready；unsupported → note；未配置 / 超时 / 5xx / 非法 → failed，原文照常保存。取消确认时不请求解析、不写入。
3. **重新识别**：新增 `onRuleReparse(id)`，只更新解析字段、不新增规矩；失败时若原有 condition 则保留为 ready 并提示「重新识别失败，已保留原条件」，否则标记 failed；撤销文案「规矩识别结果」。
4. **UI 收口**：删除独立预警卡片与 S7.6 草稿卡；统一列表展示原文 + 「可触发 / 仅备注 / 识别失败 / 已停用」标签 + 条件 + parseMessage + 停用 / 重新识别 / 删除；底部「手动检查可触发条件」与结果区；卡片文案说明原文先保存、可触发只支持手动检查、S7.8 才做巡检、启用原文仍进简报。
5. **模型层**：`addRule` 支持解析字段并执行 trim / 空文本 / 超长 / 重复校验；新增 `setRuleParseResult` / `revertRuleParseResult`；`removeRule / restoreRule` 整体保存包含 condition 的 rule；`evaluateAlertRules` 改读 `rules[].condition`，只评估 enabled + ready，其余返回「已停用 / 仅备注 / 识别失败，未检查」；`alertRuleText(condition)` 入参改为 condition。
6. **数据迁移**：normalize 读取旧 `alertRules`，文本相同的挂到原规矩（保留 id / text / 顺序 / enabled），无同文本的转成普通规矩并保留 enabled / condition / 创建时间；非法项过滤；迁移后 `alertRules` 恒为 `[]`。**取舍**：S7.6 未正式发布，只保留迁移后的 `rule.enabled` 单一开关，不做双开关兼容。
7. **sync 修复**：`parseAlertRule` 现在判断 `data.ok === false`，unsupported 返回 `ok:false + code + 中文 error`，不再显示「未知错误」。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **369/369 PASS**（S7.6 独立预警断言改写为统一规矩断言：normalize 迁移与 ID 去重、ready/note/failed 写入、非法 condition 降级、空/超长/重复拒绝、删除恢复不丢 condition、重新识别与撤销、enabled/ready 过滤、金额与订阅边界、统一渲染与旧表单消失、标签与条件、识别中禁用、空可触发提示、转义、简报只含原文不重复摘要）。
- `node campusmate/scripts/verify-server.cjs` → **289/289 PASS**（新增 1 项：服务端共用 normalize 迁移旧 alertRules；S7.6 解析接口的 400/405/503/合法 draft/unsupported/422/超时/上游错误/不写 state/不发飞书断言全部保留）。
- 浏览器（无头 Chrome + CDP，1440×900 与 390×844，stub 模拟解析，不访问真实模型）：`selfCheck 43/43`；stub 成功 → 「可触发」+「本月预算剩余 < ¥300.00」；unsupported → 「仅备注」；503 → 「识别失败」+ 重新识别按钮；手动检查显示未命中与未检查项；停用、删除、撤销、重新识别均可用；简报预览含规矩原文；390 `scrollWidth 375 / innerWidth 390` 无横向溢出；console error 0、未捕获异常 0。
- 截图（未跟踪、不提交）：`screenshots/s7.7-unified-rules-1440.png`、`screenshots/s7.7-unified-rules-390.png`。

### 修改文件（S7.7）

- 修改：`campusmate/js/storage.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/ai.js`、`server/index.js`、`server/push-scheduler.js`、`server/briefing.js`、QQ / 微信模块、`SCHEMA_VERSION`、依赖、数据库、`.env`、`server/data/`

### 已知限制

1. 可触发条件只做手动检查；没有定时巡检、命中冷却、去重与飞书推送（S7.8）。
2. 重新识别没有模型配置时会直接标 failed（若原本 ready 则保留旧条件），不会伪造结果。
3. 简报仍是「启用规矩原文 + 最多 5 条」，不追加 condition 摘要。
4. 迁移只按文本完全一致匹配；同文本多条旧预警只合并第一条合法 condition。

---

## S7.8 飞书自动巡检预警最小闭环

### 范围调整

- 只做「统一规矩中的可触发条件 → 本机 Node 定时巡检 → 飞书单条 / 汇总推送」；S7.7 的「可触发只支持手动检查」边界在本轮正式打开自动巡检。
- 明确不做：QQ / 微信自动预警、微信主动推送、自动巡检去重之外的真实推送渠道、S7.1 日报调度改动、`SCHEMA_VERSION` 升级、新增依赖或数据库表。

### 已实现

1. **静默时段可编辑**：`model.setDnd(state, start, end)` 复用现有 HH:MM 校验与跨零点 `isSilentTime`，起止相同仍视为不静默；保存走 `commitWrite`，撤销 op `dnd-change`。卡片内新增开始 / 结束时间与保存按钮，文案明确该设置作用于本地早报与 S7.8 自动预警，S7.1 飞书日报仍不读取 DND。
2. **独立巡检调度**：新增 `server/alert-patrol.js`，随 `server/index.js` 启动 / 停止；默认关闭，飞书未配置时拒绝开启；固定 5 分钟 tick，30 分钟冷却；可注入 tick 间隔、时钟、send 与运行文件。
3. **触发与去重**：只评估 `enabled !== false` 且 `parseStatus="ready"` 且 condition 通过白名单的规矩；`false→true` 才发送，持续命中不重复，冷却阻止阈值边缘轰炸，恢复未命中后重新武装；首次启动只建立基线，不启动轰炸。
4. **静默策略**：高优预警静默期内立即发送并标【高优】；普通预警记 pending，离开静默后仍命中才发送，已恢复则丢弃。
5. **失败与持久化**：发送失败不写 `lastSentAt`，错误脱敏并按有限退避重试，认证 / 配置类错误不紧密重试；运行态写 `server/data/alert-patrol.json`（Git 忽略），重启后恢复去重。
6. **HTTP 接口**：`GET/PUT /api/alerts/patrol`、`POST /api/alerts/patrol/run-now`、`POST /api/alerts/patrol/reset-dedupe`；后两者必须 `confirm: true`；非 GET/PUT 返回 405，未配置飞书开启返回 503；健康检查路由清单已更新。
7. **前端交互**：规矩卡片内新增 S7.8 区域（开关、5 分钟 / 冷却说明、最近巡检 / 发送 / 错误 / pending、「立即巡检并推送（会真实发送飞书）」、重置二次确认）；保留 S7.7「手动检查可触发条件」。`sync.js` 新增封装与内存 UI 状态，不把 Webhook / 密钥写入前端。
8. **边界**：巡检只读 state，不写账本、`chat.messages`、revision 或 `push-schedule.json`；不调用 QQ / 微信发送模块；简报仍只读启用规矩原文。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **376/376 PASS**（新增：setDnd 合法 / 非法 / 跨零点 / 起止相同 / 撤销；DND 表单渲染与说明；自动巡检区域开关 / 真实发送 / 重置按钮；后端不可用与飞书未配置中文原因；旧 S7.7 文案断言同步更新；S7.7 解析、迁移、评估与简报断言全部保留）。
- `node campusmate/scripts/verify-server.cjs` → **307/307 PASS**（新增 18 项：默认关闭、未配置不能开启、405、只评估 enabled+ready、基线不轰炸、false→true 发送、持续不重复、冷却、重新武装、高优静默立即发送、普通 pending 与恢复丢弃、失败不写 lastSentAt 且脱敏退避、run-now / reset-dedupe 必须 confirm、只读 state 与不写调度文件、不调用 QQ / 微信、重启恢复去重、健康检查路由）。
- 浏览器（无头 Chrome + CDP，1440×900 与 390×844，未访问真实飞书）：`selfCheck 43/43`；DND 表单保存为 23:30—07:15；自动巡检区域显示开关、真实发送按钮与重置；390 `scrollWidth 375 / innerWidth 390` 无横向溢出；console error 0、未捕获异常 0。
- 截图（未跟踪、不提交）：`screenshots/s7.8-patrol-1440.png`、`screenshots/s7.8-patrol-390.png`。

### 修改文件（S7.8）

- 新增：`campusmate/server/alert-patrol.js`
- 修改：`campusmate/server/index.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/push-scheduler.js`、`server/briefing.js`、`server/ai.js`、QQ / 微信模块、`SCHEMA_VERSION`（仍 6）、依赖、数据库、`.env`、`server/data/`、截图

### 已知限制

1. 自动巡检依赖本机 Node 服务常驻；关闭终端、电脑关机或休眠不会有后台巡检。
2. 只接飞书：QQ 需单独配置且受主动消息频控 / 额度限制，微信定位为远程记账与只读查询，均不参与自动预警。
3. 冷却固定 30 分钟，不支持自定义 cron / 频率；冷却期间错过的穿越不会补发。
4. 首次启动只建立基线；重置去重后同样会重新建立基线，不会立刻补推历史命中。
5. 静默期 pending 汇总目前按单条命中信息合并到同一条消息，不拼完整每日简报。

### S7.8.1 修复（静默时区与失败提示）

- 服务端 `alert-patrol.js` 新增 `localClock(date)`（`getHours()/getMinutes()` 补零），`patrol()` 用本机本地 HH:MM 调用 `model.isSilentTime`，与页面北京时间一致；`alert-patrol.json` 的 `lastRunAt / lastSentAt / nextRetryAt` 仍为 ISO。
- `verify-server.cjs` 的 DND 用例改为 `new Date(2026, 4, 20, 7, 10)` 等本地时间构造，并直接断言 `localClock` 与跨零点（23:00–07:30 / 12:10）判定，不再依赖测试机时区。
- `js/sync.js` 的 `patrolRequest` 在 HTTP 200 + `body.ok === false` 时返回 `{ ok:false, error, data }`，并继续 `applyAlertPatrol` 更新错误态；`js/app.js` 失败分支显示后端错误与「巡检失败（未影响本地账目）」，不再出现绿色「发送 0 条」成功提示。`reset-dedupe / configure / GET status` 协议保持 `ok:true`。
- 新增断言：立即巡检业务失败返回 `ok:false`、接口返回 `ok:false` 且 `lastSentAt` 不更新、错误不含 Webhook；服务端 DND 使用本地时间与跨零点。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **377/377 PASS**
- `node campusmate/scripts/verify-server.cjs` → **309/309 PASS**
- `git diff --check` → 通过（仅 LF→CRLF 提示，无 EOF 空行）。

---

## S7.8.2 频率可配置、手动结果折叠与错误分类修复

### 已实现

1. **巡检频率 / 冷却可配置**：运行态新增 `intervalMinutes`（默认 5）与 `cooldownMinutes`（默认 30），保存到 `server/data/alert-patrol.json`；`GET/PUT /api/alerts/patrol` 返回并接受这两个字段，只传 `{enabled}` 的旧调用不覆盖；只接受 1–1440 整数分钟，非法值 400 且不部分保存；非法持久化值回退默认并在状态中说明「运行配置已回退」；间隔变化时平滑重建 setInterval，不立即触发，原有去重与 lastSentAt 保留。
2. **手动检查结果折叠**：按钮同排新增「收起结果 ▲ / 展开结果 ▼」，状态仅存前端 `app.rules.resultsCollapsed`，含 `aria-expanded` 与可访问名称；无结果不显示按钮，首次出结果默认展开，折叠后隐藏结果容器但保留检查按钮与「可触发 N / 共 M 条」，重新检查 / 重识别 / 增删规矩后保留用户选择。
3. **飞书配置错误分类**：`notify.send` 失败响应新增 `upstreamCode`（不含 Webhook / secret / URL）；`classifyFailure` 将 19001 / 19021 与 HTTP 401/403、400/404 归为 `config`、`retryable=false`，提示「飞书 Webhook 或签名配置无效，请检查 .env 后重启服务」；网络超时 / 连接失败 / 5xx 仍可重试。
4. **手动重试绕过失败退避**：自动 tick 继续遵守 `nextRetryAt`，手动 `run-now` 绕过退避可立即重试，但仍受成功发送后的冷却（按配置分钟数）约束，避免连续点击轰炸。
5. **巡检时间本地化**：`CM.render.formatLocalMinute` 用 `new Date(value)` 按浏览器本地时区输出 `YYYY-MM-DD HH:mm`，无效值显示「尚未发生」；服务端仍存 ISO。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **383/383 PASS**（新增：本地时间格式化、频率合法 / 非法解析、折叠按钮与 aria-expanded、折叠后 hidden 且保留统计、无结果不显示按钮、保存后刷新输入框与文案）。
- `node campusmate/scripts/verify-server.cjs` → **317/317 PASS**（新增：频率默认值、合法保存并持久化、只传 enabled 不覆盖、0/小数/字符串/1441 返回 400 不部分保存、非法持久化回退、19001 归类 config 且脱敏、自动 tick backoff 与手动重试、成功后冷却仍生效、PUT 频率接口）。
- 浏览器（390×844，无头 Chrome，未真实请求飞书）：`selfCheck 43/43`；手动检查后出现折叠按钮，折叠后 `aria-expanded=false` 且结果容器 hidden；保存频率 2/45 后输入框与说明刷新为「每 2 分钟巡检、冷却 45 分钟」；`scrollWidth 375 / innerWidth 390`；console error 0。
- 截图未新增，沿用 `screenshots/s7.8-patrol-*.png`（未跟踪、不提交）。

### 修改文件（S7.8.2）

- 修改：`campusmate/server/alert-patrol.js`、`campusmate/server/notify.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/index.js`（PUT 已透传 body）、`server/push-scheduler.js`、`server/briefing.js`、QQ / 微信模块、`SCHEMA_VERSION`、依赖、数据库、`.env`、`server/data/`

### 已知限制

1. 频率配置只接受整数分钟，最小 1 分钟；不支持 cron 表达式。
2. 手动 run-now 绕过的是失败退避，不绕过冷却；冷却期内仍不会重复发送。
3. 折叠状态只存在当前页面内存，刷新后恢复默认展开。

---

## S7.8.3 持续命中时按冷却重复提醒

### 已实现

1. **运行级开关**：`alert-patrol.json` 新增 `repeatWhileMatched`（默认 `false`）；GET 返回，PUT 支持可选布尔值，非法类型 400 且不部分保存；只传 `enabled` 或只传频率字段的旧调用保持兼容。
2. **触发语义**：关闭时仍只在新命中边沿发送；开启后持续命中且距 `lastSentAt` 超过 `cooldownMinutes` 时自动 tick 可再次发送。冷却按每条规矩计算，失败不更新 `lastSentAt`，`nextRetryAt` 仍只限制自动 tick；手动 run-now 绕过边沿与失败退避，但不绕过成功冷却。
3. **静默边界**：普通预警静默期只记录一个 `pendingSince`，即使开启重复提醒也不会逐分钟入队；高优仍立即发送；离开静默沿用 pending 发送；静默期内恢复未命中会丢弃 pending 并重新武装。
4. **前端**：S7.8 频率设置内新增「持续命中时按冷却重复提醒」复选框与说明；保存复用 PUT，保存中禁用控件，失败显示后端错误并回拉服务端实际值，成功后按返回值刷新。
5. **持久化与脱敏**：运行文件继续 Git 忽略；GET 状态包含该字段且不含 Webhook / secret / 用户 ID。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **385/385 PASS**（新增：复选框默认关闭与说明、保存成功后勾选刷新、保存失败回显且不污染已保存值）。
- `node campusmate/scripts/verify-server.cjs` → **322/322 PASS**（新增：默认关闭持续命中不重复、开启且超过冷却再次发送、未超冷却不发送、默认关闭手动仍受冷却、静默期 pending 不堆积且高优立即发送、repeatWhileMatched 布尔校验 / 持久化 / 重启恢复、PUT 与 GET 字段）。
- 浏览器（390×844，无头 Chrome，未真实请求飞书）：`selfCheck 43/43`；复选框默认不勾选，勾选保存后保持勾选并提示「已开启」；`scrollWidth 375 / innerWidth 390`；console error 0。

### 修改文件（S7.8.3）

- 修改：`campusmate/server/alert-patrol.js`、`campusmate/js/sync.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/index.js`、`server/notify.js`、`server/push-scheduler.js`、`server/briefing.js`、QQ / 微信模块、`SCHEMA_VERSION`、依赖、数据库、`.env`、`server/data/`

### 已知限制

1. 重复提醒仍受冷却与静默策略约束，不会在冷却内连续轰炸。
2. 默认关闭，用户需显式勾选「持续命中时按冷却重复提醒」。
3. 开关只影响自动巡检，不影响 S7.1 日报或手动简报。

---

## S7.8.4 修复持续重复提醒绕过首次基线

### 问题与修复

- 问题：`repeatWhileMatched=true` 会绕过「持续命中不重复」拦截，导致本轮的首次基线规则也可能被自动发送；首次启动、新增可触发规则或 `resetDedupe` 后不满足「只建立基线、不补发旧命中」。
- 修复：`patrol()` 记录本轮新建的 `baselineIds`，自动 tick 对这些规则只记状态、不发送（手动 run-now 不受限）；规则运行态新增仅用于调度的 `baselineAt`（写入 `alert-patrol.json`，Git 忽略，不升级 schema，不写前端 state）。
- 冷却：基线时就命中的规则用 `baselineAt` 起算冷却，避免 interval=1 / cooldown=30 时下一分钟就重复；基线未命中的规则不带 `baselineAt`，后续穿越立即按新事件发送；基线或发送后恢复未命中会清空 `baselineAt`，新穿越不被长期压制。
- 保持不变：默认关闭重复提醒、普通预警静默期只保留一个 pending、高优立即发送、失败不更新 `lastSentAt`、手动受成功冷却限制、频率 1–1440 校验。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **385/385 PASS**
- `node campusmate/scripts/verify-server.cjs` → **328/328 PASS**（新增：repeat 开启时首次命中也只建基线、resetDedupe 后首轮仍只建基线、基线未达冷却不发送、达到冷却才重复、基线后恢复 false 再穿越立即发送、基线规则可手动发送但冷却内二次手动不发送）
- `git diff --check` → 退出码 0（仅 LF→CRLF 提示，无 EOF 空行）

### 修改文件（S7.8.4）

- 修改：`campusmate/server/alert-patrol.js`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`js/*`、`css/*`、`server/index.js`、`server/notify.js`、QQ / 微信、S7.1 调度、`SCHEMA_VERSION`、依赖、数据库、`.env`、`server/data/`

### 已知限制

1. `baselineAt` 只用于冷却起算，不改变「首次基线不发送」的语义。
2. 手动 run-now 仍受成功冷却、DND 与失败退避限制，不能用于绕过冷却连续轰炸。

---

## S7.8.5 新增可触发规则后的巡检提示

### 已实现

1. **一次性提示**：`CM.render.newRulePatrolHint(ui, parseStatus)` 仅在自动巡检 `available && enabled`、`feishuConfigured` 且新增规矩 `parseStatus="ready"` 时返回文案；开启 `repeatWhileMatched` 时追加「持续命中重复提醒开启时，达到冷却后也会自动提醒。」
2. **前端展示**：提示渲染在规矩表单与列表之间（`#patrolNewRuleHint`，S7.8.5.1 从巡检卡片内移出），只有「知道了」关闭入口；关闭仅清空内存 `app.rules.patrolHint`，重新 render 不复活，刷新不恢复。
3. **边界**：巡检关闭、飞书未配置或规则为 `note` / `failed` 时不显示；不新增接口、不调用 `resetDedupe`、不自动发送飞书、不改变「立即巡检并推送」按钮位置与行为，不写 localStorage、不升级 `SCHEMA_VERSION`。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **387/387 PASS**（新增：ready + 巡检可用才生成提示、repeat 追加句、note / failed / 未启用 / 未配置 / 后端不可用均不生成、渲染含「知道了」、关闭后重新 render 不复活）。
- `node campusmate/scripts/verify-server.cjs` → **328/328 PASS**（本轮未改服务端）。
- 浏览器（390×844，无头 Chrome，未真实请求飞书）：开启巡检后新增 ready 规矩出现提示与「知道了」，点击后消失；`selfCheck 43/43`、console error 0、`scrollWidth 375 / innerWidth 390`。
- `git diff --check` → 退出码 0（仅 LF→CRLF 提示，无 EOF 空行）。

### 修改文件（S7.8.5）

- 修改：`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：服务端巡检逻辑、`server/data/`、QQ / 微信、S7.1 调度、`SCHEMA_VERSION`、依赖、数据库、`.env`

### 已知限制

1. 提示只在当前页面内存，刷新或关闭标签页后不恢复。
2. 提示不自动触发巡检，也不替代「立即巡检并推送」的手动操作。

---

## S7.8.5.1 调整新规则巡检提示位置

- 只改 `js/render.js` 的挂载位置：`#patrolNewRuleHint` 从 S7.8 自动巡检卡片内移出，放到 `#ruleForm` 之后、`.rule-list` 之前，规则多或手动检查结果展开时新增后也能立即看到。
- 文案、`role="status"`、`#patrolHintDismiss`、「知道了」关闭、内存态与显示条件均不变；关闭仍复用 `app.js` 事件委托，不新增按钮、不改服务端。
- 样式复用 `.patrol-newhint`，仅把外边距调整为表单下方（`margin: 6px 0 8px`）。
- 测试：`verify-core.cjs` 增加渲染顺序断言（`#ruleForm` < `#patrolNewRuleHint` < `.rule-list`），关闭后仍不复活；核心 **387/387**、后端 **328/328**、`git diff --check` 通过。

---

## S7.9 传令鸟排版、月预算编辑与界面去版本号

### 已实现

1. **本月生活费预算可编辑**：`model.setMonthlyBudget(state, yuan)` 复用 `centsFromYuan`，只接受 > 0、最多两位小数、上限 1,000,000 元；相同返回 `unchanged`；非法不改原值。状态页 HP 进度条下新增 `<details id="budgetFormWrap">` 与 `#budgetForm`（`#budgetAmount` / `#budgetSaveBtn`，`inputmode="decimal"`），保存立即刷新 HP、本月剩余、简报与预警评估派生数据；撤销 op `budget-change` 恢复原 `monthlyBudgetCents`。只改当前单一预算，不新增历史月份预算表。
2. **传令鸟响应式排版**：最外层加 `messenger-grid` 修饰类；≥1101px 使用 12 栅格（预览 4 / 规矩 8、手动推送 4 / 定时简报 8、微信网关整行）；中屏与 390px 单列，表单与按钮可换行，无横向溢出。其他页面继续使用原 `.split-grid`。
3. **规矩卡片降噪**：三段说明合并两段；写死的「每 5 分钟」改为「可设置巡检频率」；频率建议合并一段；静默说明改为用户语言（普通预警 pending、高优立即发送、日报不读取该静默设置）。
4. **界面去版本编号**：卡片标题、确认开关、后端与同步标题、存档页阶段清单去掉 `Sx.y` 前缀；自检面板检查名称与详情去前缀（如「聊天确认偏好与存档迁移」「对话直接写入与撤销」「传令鸟推送边界说明」）；导出文件头改为「由 CampusMate 导出功能生成」「-- CampusMate 实验性导出」。代码注释与测试编号保留。
5. **边界**：未改 `server/`、`SCHEMA_VERSION`、数据库结构、依赖、`.env`、`server/data`、QQ / 微信 / 飞书业务逻辑；现有元素 id 与事件委托保持不变。

### 测试

- `node campusmate/scripts/verify-core.cjs` → **391/391 PASS**（新增预算合法更新、0 / 负数 / 三位小数 / 非数字 / 超上限拒绝且原值不变、相同金额 unchanged、budget-change 撤销、状态页预算表单与当前值渲染；同步更新文案改名断言）。
- `node campusmate/scripts/verify-server.cjs` → **328/328 PASS**（服务端未改）。
- 浏览器：1440×900 下 `messenger-grid` 为 12 列，预览/规矩约 4:8、定时简报 8 列、微信整行；预算改为 2500.50 后 HP 立即显示新预算；390×844 `scrollWidth 375 / innerWidth 390`；`selfCheck 43/43`（两种宽度）、console error 0。
- 截图（未跟踪、不提交）：`screenshots/s7.9-messenger-1440.png`、`screenshots/s7.9-messenger-390.png`。
- `git diff --check` → 退出码 0（仅 LF→CRLF 提示）。

### 修改文件（S7.9）

- 修改：`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/`、`SCHEMA_VERSION`、数据库、依赖、`.env`、`server/data`、QQ / 微信 / 飞书既有逻辑

### 已知限制

1. 预算只改当前单一 `monthlyBudgetCents`，历史月份统计口径不变。
2. 12 栅格仅作用于 `messenger-grid`，其他页面布局不变。
3. 自检面板只去掉了名称前缀，内部测试描述与用例编号保留。

---

## S7.9.1 继续清理用户可见版本号

- 自检面板剩余名称去前缀：「S6.1 聊天确认偏好与 v5→v6 迁移」→「聊天确认偏好与存档迁移」；「S6.1 对话直接写入与撤销」→「对话直接写入与撤销」；「S6.1 传令鸟定时说明」→「传令鸟推送边界说明」。
- 导出文件头去前缀：「由 CampusMate S5 导出功能生成」→「由 CampusMate 导出功能生成」；「-- CampusMate S5 实验性导出」→「-- CampusMate 实验性导出」（Markdown / SQL）。
- 复查 `render.js`、`app.js`、`exporters.js` 中普通用户可见文本，未再发现 `Sx.y` 功能前缀；代码注释、测试编号、开发日志与历史文档保留。
- 未改业务逻辑、服务端、schema、样式、接口、存储字段与事件 id。
- 测试：核心 **391/391**、后端 **328/328**、`git diff --check` 退出码 0。

---

## S7.9.2 修正自动巡检区视觉误导，下线小票识别入口

### 巡检关闭态不再像禁用灰块

- `.patrol-block` 改为浅色半透明底 + 柔和虚线描边；`.patrol-error` / `.patrol-notice` 改为浅色主题下可读的深红 / 深绿，不再用整区灰遮罩表达「自动巡检关闭」。
- 说明文案按状态区分：后端不可用保留启动 Node 提示；飞书未配置保留 `.env` 提示；可用且飞书已配置但 `enabled=false` 时显示「自动巡检当前关闭，不会按间隔自动执行；仍可点击「立即巡检并推送」手动验证，也可以先保存频率，再勾选开启自动巡检。」；开启时保留本机调度与 QQ / 微信不参与说明。
- 频率输入、重复提醒复选框、保存频率与手动巡检按钮仍只受 `available` / `feishuConfigured` / `busy` 约束，「自动巡检已关闭」只作为状态徽章。

### 小票识别入口从界面下线

- 道具账本表单下方删除「小票模拟识别」与「小票 OCR 识别」两个折叠区（`#receiptInput` / `#receiptParseBtn` / `#ocrFile` / `#ocrBtn` / `#ocrHint`）及仅为它们服务的 `ocrReady` 变量。
- 存档设置页移除「小票 OCR」能力项、OCR 按钮说明、底部清单里的「小票模拟」「小票视觉 OCR」表述；确认偏好示例改为「自然语言记账、订阅确认入账」。
- 保留：`seed.SOURCES.receipt`、`exporters.js` 的 receipt →「小票模拟」映射、历史账目来源展示、`parser.parseReceiptText / parseOcrResult`、`sync.receiptOcr`、服务端 `/api/ai/receipt-ocr` 与相关测试；`app.js` 中对应事件分支保留为 null-safe 逻辑。
- 未删除 OCR 解析与接口能力，仅下线界面入口。

### 测试与验收

- `node campusmate/scripts/verify-core.cjs` → **393/393 PASS**（新增：关闭态文案与控件不禁用；小票入口 id 与标题不再出现，历史 `source=receipt` 仍显示「小票模拟」）。
- `node campusmate/scripts/verify-server.cjs` → **328/328 PASS**（服务端未改）。
- 浏览器 1440×900 / 390×844：巡检区背景 `rgba(255,255,255,0.52)` + dashed、关闭态文案正确、手动巡检按钮可用；道具账本页无小票折叠区，手动记账 / 分类 / 月份切换 / 列表正常；`selfCheck 43/43` ×2；390 `scrollWidth 375 / innerWidth 390`；console error 0。
- 截图（未跟踪、不提交）：`screenshots/s7.9.2-patrol-1440.png`、`screenshots/s7.9.2-ledger-1440.png`、`screenshots/s7.9.2-patrol-390.png`。
- `git diff --check` → 退出码 0。

### 修改文件（S7.9.2）

- 修改：`campusmate/js/render.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：服务端巡检逻辑 / 调度 / 冷却 / DND / 飞书发送、`parser.js`、`sync.js` 的 `receiptOcr`、`/api/ai/receipt-ocr`、`SCHEMA_VERSION`、数据库、依赖、`.env`、`server/data`

---

## S8.1 本机集成配置中心（网页写入 .env）

### 产品形态

- 存档设置页新增「集成配置」卡片，按模型 API、飞书机器人、QQ 机器人、微信网关四个分组填写；每组显示「已配置 / 未配置 / 需重启生效」状态。
- 传令鸟卡片新增上下文入口：「配置模型 API」「配置飞书」「配置 QQ」「配置微信」，点击后切换到存档设置页、滚动并高亮对应分组，不复制多份密钥表单。
- 密钥字段使用 `password` 输入框，不预填明文；留空表示保留原值，只有显式点击「清除」才在保存时清空。
- 后端不可用或 `file://` 静态打开时只显示「需启动本机 Node 服务后才能写入 .env」，不写 localStorage 冒充已保存。

### 服务端

- 新增零依赖模块 `campusmate/server/integration-config.js`：GET 返回脱敏状态（`hasApiKey / hasWebhook / hasSecret / hasAppSecret` 与非敏感字段），PUT 按 `{ group, values, clear }` 保存。
- 白名单 key 限定为 11 个 `CAMPUSMATE_*` 配置项，禁止修改 `HOST / PORT / LOCAL_TOKEN / DATA_DIR`。
- 校验 URL、飞书官方域名、http 仅本机、布尔值 1/0/true/false、禁止换行与未知字段；任一非法返回 400 且不写文件。
- 保留原注释、空行、未知 key 与顺序；临时文件 + rename 原子替换，Windows 瞬时 EPERM/EBUSY/EACCES 有限重试；只管理 `campusmate/.env`。
- `GET / PUT /api/integrations/config` 经过现有 `X-CampusMate-Token` 中间件，并限制回环访问；保存成功返回 `{ ok: true, restartRequired: true }`，不自动重启。

### 测试与验收

- `node campusmate/scripts/verify-core.cjs` → **399/399 PASS**（四分组与四个上下文入口、password 不含真实值、三种状态徽章、失败中文错误与重启说明、后端不可用降级、配置不进入 normalize 后 state）。
- `node campusmate/scripts/verify-server.cjs` → **337/337 PASS**（临时 envFile：GET 不泄露密钥、新增/更新保留注释与未知 key、空密钥保留、显式 clear 才删除、非法 URL/换行/非白名单/非官方域名拒绝且文件不变、parseEnvFile 回读、非回环 403、Token 中间件 401）。
- 无头 Chrome 1440×900 / 390×844：四分组与 5 个上下文入口存在，密钥输入框无值，`selfCheck 44/44`，console error 0；390 下 `innerWidth 390 / document.scrollWidth 390`，表单单列、按钮换行、无横向溢出；上下文跳转后存档页激活且目标分组高亮。
- 截图（未跟踪、不提交）：`screenshots/s8.1-integration-1440.png`、`screenshots/s8.1-jump-1440.png`、`screenshots/s8.1-integration-390.png`。
- `git diff --check` → 退出码 0。

### 修改文件（S8.1）

- 新增：`campusmate/server/integration-config.js`
- 修改：`campusmate/server/index.js`、`campusmate/js/sync.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/.env.example`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`SCHEMA_VERSION`、数据库表结构、QQ / 微信 / 飞书发送逻辑、现有巡检规则与调度器；未执行 Git add / commit。

### 已知限制

- 网页配置仅本机自部署可用，不支持公网多租户；保存后必须手动重启 Node 进程才生效。
- 当前进程仍使用旧配置，因此页面会持续提示重启；重启后 `pendingRestart` 才会消失。
- 上级目录 `.env` 不在本配置中心管理范围内。

---

## S8.1.1 集成配置「清除后又输入新值」状态冲突修正

### 问题

点击密钥字段「清除」后，clear 标记会一直保留；如果用户又在密码框输入新值，保存时服务端先应用 values 再应用 clear，同一字段的新值会被 clear 覆盖为空。

### 修正

- `campusmate/js/app.js`：savePanel 的 input 委托监听 `data-integration-secret="1"` 输入框；值非空时从 `CM.sync` 的 `clear[group]` 移除该字段，并直接更新当前字段的「清除 / 取消清除」按钮、清空提示与 placeholder；不写 drafts，不整页 render，密码框保持焦点。删空输入不自动重新加入 clear，空值仍表示保留原密钥。
- `campusmate/js/render.js`：清除态密钥框不再 `disabled`（否则无法重新输入），改为可编辑并提示「保存后将清空，输入新值可取消」；清空提示带稳定 `data-integration-hint-field`，供局部更新。
- `campusmate/server/integration-config.js`：防御校验——同一字段同时出现在非空 values 与 clear 列表时返回 400「同一字段不能同时填写新值并清除」，且不写 .env。
- 前端正常交互（输入新值即取消 clear）不会触发该 400，该错误仅用于 API 层防歧义。

### 测试与验收

- `node campusmate/scripts/verify-core.cjs` → **400/400 PASS**（新增：清除态密钥框非禁用、显示取消清除与清空提示）。
- `node campusmate/scripts/verify-server.cjs` → **338/338 PASS**（新增：同一字段同时传新值与 clear 返回 400 且临时 .env 文件不变）。
- 无头 Chrome 事件级验证（临时 envFile）：
  - 点击清除后：`clear=["apiKey"]`、按钮「取消清除」、提示可见、输入框可用；
  - 输入新值后：`clear=[]`、`drafts.llm` 无 apiKey、按钮恢复「清除」、提示隐藏、placeholder 恢复「已配置，留空表示不修改」、密码框保持焦点；
  - 保存后：临时 .env 写入新值且没有空的 `CAMPUSMATE_LLM_API_KEY=`，提示重启；console error 0。
- `git diff --check` → 退出码 0。

### 修改文件（S8.1.1）

- 修改：`campusmate/js/app.js`、`campusmate/js/render.js`、`campusmate/server/integration-config.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`PROGRESS.md`、`HANDOFF.md`
- 未改：其他配置校验与白名单、SCHEMA_VERSION、数据库、QQ / 微信 / 飞书发送逻辑、巡检规则；未执行 Git 写操作。

---

## S8.1.2 集成配置文档计数与交互说明修正

- `campusmate/README.md`：第 10 节核心断言计数更新为 **400**，后端计数更新为 **338**；测试范围补上「S8.1.1 清除密钥与输入新值冲突处理」；7.16 节补充「点击清除后直接输入新密钥会自动取消清除标记；同一字段不能同时提交非空新值和 clear，后端返回 400」。
- `PROGRESS.md` 追加本记录；`HANDOFF.md` 已是 400/338，无需重复修改。
- 未改任何 `.js`、样式、测试或服务端逻辑；未执行 Git 写操作。

---

## S8.2 移除集成配置中心的视觉模型配置项

- `campusmate/server/integration-config.js`：llm 分组字段移除 `visionModel / CAMPUSMATE_VISION_MODEL`；GET 的 llm 快照不再返回 `visionModel`；PUT 传 `values.visionModel` 按非白名单字段返回 400，且不写 `.env`。网页白名单由 11 个减为 10 个。
- `campusmate/js/render.js`：删除 LLM 分组的「视觉模型（可选）」输入框，以及「视觉模型用于小票 OCR，留空则 OCR 不可用」说明；保留 Base URL、API Key、文本模型与其他三个分组。
- 保留：`server/config.js` 对 `CAMPUSMATE_VISION_MODEL` 的读取、`.env.example` 高级手动配置说明、`/api/ai/receipt-ocr`、OCR parser、历史 `receipt` 来源展示及既有 OCR 测试。
- 文档：README 7.16 更新可管理字段与 10 个白名单、补充视觉模型仅 `.env` 手动配置；演示路径改为「网页 OCR 入口已下线，接口仅保留兼容与测试」；`.env.example` 注释标注「高级手动配置；网页集成配置中心不展示」。
- 测试：`verify-core.cjs` **401/401 PASS**（新增 LLM 区域无 visionModel / 视觉模型 / 小票 OCR 提示，文本模型仍存在）；`verify-server.cjs` **340/340 PASS**（新增 GET llm 无 visionModel、PUT visionModel 返回 400 且文件不变；既有 OCR 200/422/503 测试继续通过）。
- `git diff --check` → 退出码 0；未改 SCHEMA_VERSION、数据库、同步协议、推送 / 巡检逻辑与整体样式；未执行 Git 写操作。
