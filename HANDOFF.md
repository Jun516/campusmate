# 当前交接：S8.2 集成配置字段精简（等待提交）

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `campusmate/README.md`。

## 一句话状态

S1–S8.2 已完成；S8.1 / S8.1.1 / S8.1.2 已提交为 `3bf0fab`，**S8.2 基于 `3bf0fab` 改在工作区待提交**。复跑核心 **401/401**、后端 **340/340**；S8.1 阶段无头浏览器 `selfCheck` 为 **44/44**（1440×900 与 390×844，无横向溢出，console error 0）。

## 当前基线

- Git 提交基线：`3bf0fab`（S8.1 本机集成配置中心，含 S8.1.1/S8.1.2）；S8.2 改动位于工作区，未 `git add` / `commit`；`scripts/qq-listen-openid.cjs` 与各阶段截图仍为未跟踪文件。
- 存档：单 Key `campusmate_trae_v1_state`，`schemaVersion=6`（S8.1 未改 schema / 数据库表 / 依赖）。
- 并发控制：服务端单调 `revision`（SQLite `state_meta` 表 / JSON 外层），`PUT /api/state` 走 `baseRevision` 乐观锁，旧 revision 返回 **409**；巡检只读 state，不推进 revision。
- 真实推送渠道：**飞书 / QQ**；S7.1 定时调度、S7.5 简报规矩、S7.5.1/S7.5.2 解锁逻辑、S7.8 自动巡检均未改动。
- 微信：真实双向能力只通过传令鸟页「微信双向网关（实验）」卡片，默认关闭；S8.1 未改微信 / QQ / 飞书发送协议与业务逻辑。
- 自动化基线：
  - `node campusmate/scripts/verify-core.cjs` → **401/401 PASS**
  - `node campusmate/scripts/verify-server.cjs` → **340/340 PASS**
  - 无头浏览器 `CM.debug.selfCheck()` → **44/44 PASS**（1440×900 与 390×844：390 时 scrollWidth=390、innerWidth=390；console error 0）
- **服务端与前端均有变更**：需要重启 `node server/index.js` 并刷新网页（Ctrl+F5）才能看到配置中心接口与页面。

## S8.2 移除网页视觉模型配置项（待提交）

- `server/integration-config.js`：llm 分组移除 `visionModel / CAMPUSMATE_VISION_MODEL`，GET 不再返回 `visionModel`，PUT 传该字段按非白名单返回 400 且不写 `.env`；白名单 11 → 10。
- `js/render.js`：删除「视觉模型（可选）」输入框与「小票 OCR」说明，保留 Base URL、API Key、文本模型和其他分组。
- 保留 `server/config.js` 的 `CAMPUSMATE_VISION_MODEL` 读取、`.env.example` 高级说明、`/api/ai/receipt-ocr`、OCR parser、历史 `receipt` 来源展示与既有 OCR 测试。
- **测试**：核心 **401/401**、后端 **340/340**；`git diff --check` 退出码 0。
- **生效**：服务端有改动，需重启 `node server/index.js` 并 Ctrl+F5。

## S8.1.1 边界修正（待提交）

- **问题**：点击密钥「清除」后 clear 标记保留；此时再输入新值，保存时 values 先写入、clear 后执行，新值被覆盖为空。
- **修正**：
  - `app.js`：密钥输入非空时从 `clear[group]` 移除该字段，局部更新按钮 / 提示 / placeholder，不写 drafts、不整页 render，密码框保持焦点；删空输入不自动重新加入 clear。
  - `render.js`：清除态密码框不再 `disabled`，改为可编辑并提示「保存后将清空，输入新值可取消」；提示带 `data-integration-hint-field` 供局部更新。
  - `server/integration-config.js`：同一字段同时出现在非空 values 与 clear 时返回 400「同一字段不能同时填写新值并清除」，不写 .env。
- **测试**：核心 **400/400**、后端 **338/338**（新增 400 冲突与文件不变断言）；无头 Chrome 事件级验证「清除 → 输入新值 → 保存」后临时 .env 写入新值且无空 key，`clear=[]`、drafts 无密钥、焦点保持、console error 0。

## S8.1 已实现内容（待提交）

1. **集成配置中心**：存档设置页按模型 API / 飞书 / QQ / 微信四组填写 `campusmate/.env`；每组显示「已配置 / 未配置 / 需重启生效」；密钥使用 password 输入框，不回显明文，留空保留原值，显式「清除」才删除。
2. **上下文入口**：传令鸟的规矩、手动推送、定时简报与微信卡片提供「配置模型 API / 配置飞书 / 配置 QQ / 配置微信」，点击切到存档设置并滚动高亮对应分组，不复制密钥表单。
3. **服务端接口**：新增 `server/integration-config.js` 与 `GET/PUT /api/integrations/config`；白名单 11 个 `CAMPUSMATE_*` key，禁止改 HOST / PORT / LOCAL_TOKEN / DATA_DIR；URL / 飞书官方域名 / 布尔值 / 换行注入校验，非法返回 400 且不写文件；保留注释、空行、未知 key 与顺序，临时文件 + rename 原子替换；只管理 `campusmate/.env`；经过 Token 中间件并限制回环访问；保存成功返回 `restartRequired: true`，不自动重启。
4. **安全边界**：GET 永不返回 Webhook、Secret、API Key、AppSecret；配置不进入前端 state、localStorage、sessionStorage、SQLite、导出文件或聊天消息。

## S8.1 测试结果

- 核心 **399/399**：四分组与四个上下文入口、password 不含真实值、三种状态徽章、保存失败中文错误与重启说明、后端不可用降级提示、配置不进入 normalize 后 state。
- 后端 **337/337**：临时 envFile 下 GET 不泄露、新增 / 更新保留注释与未知 key、空密钥保留、显式 clear 才删除、非法 URL / 换行注入 / 非白名单 key / 非官方飞书域名拒绝且文件不变、`parseEnvFile` 回读、非回环 403、Token 中间件 401。
- 无头 Chrome 1440 / 390：四分组、5 个上下文入口、密钥输入框无值、`selfCheck 44/44`、console error 0；390 无横向溢出；上下文跳转后存档页激活且目标分组高亮。
- 截图（未提交）：`screenshots/s8.1-integration-1440.png`、`screenshots/s8.1-jump-1440.png`、`screenshots/s8.1-integration-390.png`。
- `git diff --check` → 退出码 0。

## S8.1 修改文件清单

- 新增：`campusmate/server/integration-config.js`
- 修改：`campusmate/server/index.js`、`campusmate/js/sync.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/.env.example`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`SCHEMA_VERSION`、数据库表结构、QQ / 微信 / 飞书发送逻辑、现有巡检规则与调度器；未修改真实 `.env`、`server/data` 与 SQLite。

## S8.1 真机验收步骤

1. 在 `campusmate` 目录 `Ctrl+C` 停止旧 Node 进程，重新运行 `node server/index.js`，浏览器 Ctrl+F5。
2. 打开「存档设置 → 集成配置」，确认四组状态与现有 `.env` 一致；密钥输入框为空且显示「已配置，留空表示不修改」。
3. 修改一个非密钥字段并保存，确认提示「保存后在 Node 终端 Ctrl+C，再运行 node server/index.js」；重启后状态变为「已配置」，`pendingRestart` 消失。
4. 在传令鸟点击「配置飞书」等入口，确认切页、滚动与高亮；不要把真实密钥截图或提交。

## S7.9.2 已实现内容（已提交 b60be84）

1. **巡检区视觉**：`.patrol-block` 改浅色半透明底 + 柔和虚线；错误 / 提示文字改深红 / 深绿；关闭自动巡检只作为状态徽章，不再让整块像禁用。
2. **关闭态文案**：后端不可用 / 飞书未配置保留阻断提示；可用但未开启时说明「不会按间隔自动执行，仍可立即巡检并推送手动验证，也可以先保存频率再勾选开启」。频率输入、重复提醒、保存频率与手动巡检按钮不受 `enabled=false` 影响。
3. **小票入口下线**：删除道具账本页两个小票折叠区与 `ocrReady`；存档设置移除 OCR 能力宣传与相关示例。保留 `parser.parseReceiptText / parseOcrResult`、`sync.receiptOcr`、`/api/ai/receipt-ocr`、历史 `source=receipt` 展示与测试——未删除 OCR 解析 / 接口能力。

## S7.9.2 测试结果

- 核心 **393/393**：关闭态文案与控件不禁用、小票入口 id / 标题不再出现、历史 receipt 来源仍显示「小票模拟」。
- 后端 **328/328**（未改服务端）。
- 浏览器 1440 / 390：巡检区浅色虚线、关闭态文案正确、手动巡检按钮可用；账本页无小票折叠区，手动记账 / 分类 / 月份切换 / 列表正常；`selfCheck 43/43` ×2、390 无横向溢出、console error 0。
- 截图（未提交）：`screenshots/s7.9.2-patrol-1440.png`、`screenshots/s7.9.2-ledger-1440.png`、`screenshots/s7.9.2-patrol-390.png`。

## S7.9.2 修改文件清单

- 修改：`campusmate/js/render.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：服务端巡检逻辑 / 调度 / 冷却 / DND / 飞书发送、`parser.js`、`sync.js` 的 `receiptOcr`、`/api/ai/receipt-ocr`、`SCHEMA_VERSION`、数据库、依赖、`.env`、`server/data`

## S7.9 已实现内容（已提交 `c03ec9a`）

1. **月预算编辑**：`model.setMonthlyBudget`（复用 `centsFromYuan`，>0 / 两位小数 / 上限 1,000,000 元，相同返回 unchanged）；状态页 HP 下新增 `#budgetForm` 折叠表单（`#budgetAmount`、`#budgetSaveBtn`、`inputmode="decimal"`）；保存刷新 HP / 本月剩余 / 简报 / 预警评估，`budget-change` 单步撤销。只改当前单一 `monthlyBudgetCents`。
2. **传令鸟 12 栅格**：`.messenger-grid` 在 ≥1101px 为 12 列（预览 4 / 规矩 8、手动推送 4 / 定时简报 8、微信整行），中屏与 390px 单列；其他页面不受影响。
3. **信息降噪**：规矩说明合并两段；「每 5 分钟」改为「可设置巡检频率」；频率建议合并一段；静默说明改为普通预警 pending / 高优立即发送 / 日报不读取该静默设置。
4. **界面去版本编号**：卡片标题、确认开关、后端与同步标题、存档页阶段清单去掉 `Sx.y`；自检面板名称（「聊天确认偏好与存档迁移」「对话直接写入与撤销」「传令鸟推送边界说明」等）与导出文件头（「由 CampusMate 导出功能生成」「-- CampusMate 实验性导出」）也不再带版本号；代码注释与测试编号保留。S7.9.1 继续清理了剩余自检名称与 Markdown/SQL 导出头。

## S7.9 测试结果

- 核心 **391/391**：预算合法更新、0 / 负数 / 三位小数 / 非数字 / 超上限拒绝且原值不变、相同 unchanged、budget-change 撤销、状态页表单渲染；文案改名断言同步更新。
- 后端 **328/328**（未改服务端）。
- 浏览器：1440 12 列比例正确，预算 2500.50 保存后 HP 立即刷新；390 无横向溢出；`selfCheck 43/43` × 2；console error 0。
- 截图（未提交）：`screenshots/s7.9-messenger-1440.png`、`screenshots/s7.9-messenger-390.png`。

## S7.9 修改文件清单

- 修改：`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/`、`SCHEMA_VERSION`、数据库、依赖、`.env`、`server/data`、QQ / 微信 / 飞书既有逻辑

## S7.8.5 已实现内容（已提交 `788d2f2`）

1. **一次性提示**：巡检 `available && enabled`、飞书已配置、新增规矩识别为 `ready` 时，在规矩表单下方、规矩列表上方显示「新规则会在下一次自动巡检时建立基线；若想立即验证，可点击下方‘立即巡检并推送’。」；`repeatWhileMatched` 开启时追加冷却提醒说明。S7.8.5.1 将提示从自动巡检卡片内移出，避免规则多或结果展开时不在视口。
2. **关闭与状态**：只有「知道了」按钮，点击清空内存 `app.rules.patrolHint` 并重新 render；不写 localStorage、不升级 schema，刷新不恢复。
3. **边界**：巡检关闭 / 飞书未配置 / note / failed 均不显示；不新增接口、不调用 resetDedupe、不自动发送、不改变「立即巡检并推送」位置与行为。

## S7.8.5 测试结果

- 核心 **387/387**：提示生成条件、repeat 追加句、note/failed/未启用/未配置/后端不可用不生成、渲染「知道了」、关闭后 render 不复活。
- 后端 **328/328**（未改服务端）。
- 浏览器 390×844：开启巡检后新增 ready 规矩出现提示，点击「知道了」消失；`selfCheck 43/43`、console error 0、375/390 无横向溢出。
- `git diff --check` → 退出码 0。

### S7.8.5.1 位置调整

- 仅改 `js/render.js`：`#patrolNewRuleHint` 从 S7.8 巡检卡片内移到 `#ruleForm` 之后、`.rule-list` 之前；文案、`role="status"`、「知道了」关闭、内存态与显示条件不变，关闭仍复用 `app.js` 事件委托。
- `css/styles.css` 仅把 `.patrol-newhint` 外边距调整为 `6px 0 8px`。
- `verify-core.cjs` 增加渲染顺序断言；核心 **387/387**、后端 **328/328**。

## S7.8.5 修改文件清单

- 修改：`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：服务端巡检逻辑、`server/data/`、QQ / 微信、S7.1 调度、`SCHEMA_VERSION`、依赖、数据库、`.env`

## S7.8.4 已实现内容（已提交 `13f95e2`）

1. **首次基线优先于重复提醒**：`patrol()` 用本轮 `baselineIds` 标记第一次发现的规则（含 `resetDedupe` 后），自动 tick 无论 `repeatWhileMatched` 是否开启都只记状态、不发送；手动 run-now 不受此限制。
2. **冷却起算**：规则运行态新增 `baselineAt`（仅调度用，写入 `alert-patrol.json`，Git 忽略）。基线时就命中的规则从 `baselineAt` 起算冷却，避免 interval=1 / cooldown=30 时下一分钟就重复；基线未命中的规则不带 `baselineAt`，后续穿越立即按新事件发送。
3. **重新武装**：基线或发送后条件恢复 false 会清空 `baselineAt`，再次穿越不会被长期压制。
4. **边界不变**：默认关闭重复提醒、静默期普通预警只保留一个 pending、高优立即发送、失败不更新 `lastSentAt`、手动受成功冷却 / DND / 失败退避约束、频率 1–1440 校验。

## S7.8.4 测试结果

- 核心 **385/385**（未改前端，全部保留）。
- 后端 **328/328**：新增 repeat 开启时首次命中也只建基线、`resetDedupe` 后首轮仍只建基线、基线未达冷却不发送、达到冷却才重复、基线后恢复 false 再穿越立即发送、基线规则可手动发送但冷却内二次手动不发送。
- `git diff --check` → 退出码 0（仅 LF→CRLF 提示，无 EOF 空行）。

## S7.8.4 修改文件清单

- 修改：`campusmate/server/alert-patrol.js`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`js/*`、`css/*`、`server/index.js`、`server/notify.js`、QQ / 微信、S7.1 调度、`SCHEMA_VERSION`、依赖、数据库、`.env`、`server/data/`

## S7.8.3 已实现内容（待提交）

1. **开关语义**：新增运行级 `repeatWhileMatched`（默认 `false`）。关闭时保持「仅 false→true 新命中提醒」；开启后持续命中且距该规矩 `lastSentAt` 超过 `cooldownMinutes` 时，自动 tick 可再次发送。
2. **接口与持久化**：`alert-patrol.json` 保存该布尔值；GET 返回、PUT 支持可选布尔值；非法类型 400 且不部分保存；只传 `enabled` 或频率字段的旧调用不覆盖。
3. **边界不变**：冷却按每条规矩计算；发送失败不更新 `lastSentAt`；`nextRetryAt` 只限制自动 tick，手动 run-now 可绕退避但不绕冷却；静默期普通预警只保留一个 pending，高优仍立即发送，恢复未命中会清 pending 并重新武装。
4. **前端**：频率设置内新增「持续命中时按冷却重复提醒」复选框与说明；保存复用 PUT，保存中禁用，失败展示后端错误并回拉服务端实际值，成功后按返回值刷新。

## S7.8.3 测试结果

- 核心 **385/385**：复选框默认关闭与说明、保存成功后勾选刷新、保存失败回显且不污染已保存值；S7.8.2 折叠 / 频率 / 本地时间断言保留。
- 后端 **322/322**：默认关闭持续命中不重复、开启且超过冷却再次发送、未超冷却不发送、默认关闭手动仍受冷却、静默期 pending 不堆积且高优立即发送、布尔校验 / 持久化 / 重启恢复、PUT 与 GET 字段。
- 浏览器 **43/43**：390×844 复选框默认不勾选，勾选保存后保持并提示「已开启」；375/390 无横向溢出；console error 0。

## S7.8.3 修改文件清单

- 修改：`campusmate/server/alert-patrol.js`、`campusmate/js/sync.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/index.js`、`server/notify.js`、`server/push-scheduler.js`、`server/briefing.js`、QQ / 微信模块、`SCHEMA_VERSION`、依赖、数据库、`.env`、`server/data/`

## S7.8.2 已实现内容（已提交 `a914350`）

1. **频率可配置**：`alert-patrol.json` 新增 `intervalMinutes`（默认 5）/ `cooldownMinutes`（默认 30）；GET/PUT 返回并接受 1–1440 整数分钟；非法值 400 且不部分保存；非法持久化值回退默认并提示「运行配置已回退」；间隔变更平滑重建定时器且不立即巡检，原有去重与 lastSentAt 保留。
2. **前端频率设置**：S7.8 区域新增两个数字输入（min=1 / max=1440 / step=1）与「保存频率设置」按钮，推荐文案「演示调试可设 1 分钟；日常建议 5–30 分钟巡检、30–180 分钟冷却」；前端先拦截非法值，服务端 400 原样展示；保存后用服务端返回值刷新输入与「每 N 分钟」文案。
3. **手动检查结果折叠**：「收起结果 ▲ / 展开结果 ▼」仅在已有结果时显示，`aria-expanded` + 可访问名称；折叠状态只存 `app.rules.resultsCollapsed`，不写 state、不进撤销；折叠后隐藏结果容器但保留按钮与「可触发 N / 共 M 条」，重新检查 / 重识别 / 增删规矩后保留选择。
4. **飞书 19001 分类**：`notify.send` 失败响应保留 `upstreamCode`（不含 Webhook / secret / URL）；`classifyFailure` 将 19001 / 19021 与 401/403（及 400/404）归为 `config`、`retryable=false`，提示「飞书 Webhook 或签名配置无效，请检查 .env 后重启服务」；网络超时 / 连接失败 / 5xx 仍可重试。
5. **手动重试绕过失败退避**：自动 tick 仍遵守 `nextRetryAt`；手动 `run-now` 可立即重试，但仍受按配置分钟数计算的冷却约束。
6. **巡检时间本地化**：`CM.render.formatLocalMinute` 按浏览器本地时区显示 `YYYY-MM-DD HH:mm`，无效值「尚未发生」；服务端仍存 ISO。

## S7.8.2 测试结果

- 核心 **383/383**：本地时间格式化、频率合法 / 非法解析、折叠按钮与 aria-expanded、折叠后 hidden 且保留统计、无结果不显示按钮、保存后刷新输入框与文案；S7.7 / S7.8 原断言保留。
- 后端 **317/317**：频率默认值、合法保存并持久化、只传 enabled 不覆盖、0 / 小数 / 字符串 / 1441 返回 400 不部分保存、非法持久化回退、19001 归类 config 且错误脱敏、自动 tick backoff 与手动重试、成功后冷却仍生效、PUT 频率接口。
- 浏览器 **43/43**：390×844 下手动检查后出现折叠按钮，折叠后 `aria-expanded=false` 且结果容器 hidden；保存频率 2/45 后输入与说明刷新；无横向溢出（375/390）；console error 0。

## S7.8.2 修改文件清单

- 修改：`campusmate/server/alert-patrol.js`、`campusmate/server/notify.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/index.js`（PUT 已透传 body）、`server/push-scheduler.js`、`server/briefing.js`、QQ / 微信模块、`SCHEMA_VERSION`、依赖、数据库、`.env`、`server/data/`

## S7.8 已实现内容（已提交 `6a83e03`）

1. **范围**：统一规矩中的可触发条件 → 本机 Node 每 5 分钟巡检 → 飞书单条 / 预警汇总推送；明确不做 QQ / 微信自动预警、不做微信主动推送、不改 S7.1 日报调度。
2. **静默时段可编辑**：`model.setDnd` 复用现有 HH:MM 与跨零点判定，起止相同视为不静默；保存走 `commitWrite`，撤销 op `dnd-change`。文案明确作用于本地早报与 S7.8 自动预警，S7.1 飞书日报仍不读取 DND。
3. **独立巡检模块**：`server/alert-patrol.js` 随 `index.js` 启停；默认关闭、飞书未配置不能开启；固定 5 分钟间隔与 30 分钟冷却，可注入 tick / 时钟 / send / 运行文件用于测试。
4. **评估与去重**：只评估 `enabled !== false`、`parseStatus="ready"`、condition 通过白名单的规矩，复用 `model.evaluateAlertRules`；false→true 才发送，持续命中不重复，冷却防横跳，恢复未命中重新武装；首次启动只建基线。
5. **静默策略**：高优静默内立即发送并标【高优】；普通预警记 pending，离开静默后仍命中才发送，已恢复则丢弃不补发。
6. **失败与持久化**：发送失败不写 `lastSentAt`，错误脱敏 + 有限退避，认证 / 配置类错误不紧密重试；`alert-patrol.json` 仅存开关、最近巡检 / 发送 / 错误与每条 rule 的 lastMatched / lastSentAt / pendingSince，重启恢复去重。
7. **HTTP**：`GET/PUT /api/alerts/patrol`、`POST /api/alerts/patrol/run-now`、`POST /api/alerts/patrol/reset-dedupe`（后两者必须 `confirm:true`）；405 / 503 语义与脱敏已覆盖，健康检查路由清单已更新。
8. **前端**：规矩卡片内新增 S7.8 区域（开关、轮询 / 冷却说明、最近巡检 / 发送 / 错误 / pending、「立即巡检并推送（会真实发送飞书）」、重置二次确认）；保留 S7.7 本地「手动检查可触发条件」。`sync.js` 只保存脱敏内存 UI 状态。
9. **边界**：巡检只读 state，不写账本 / `chat.messages` / revision / `push-schedule.json`；不调用 QQ / 微信；简报仍只读启用规矩原文。
10. **S7.8.1 修复**：服务端 DND 改用本机本地时间 `localClock(now)`（此前误用 ISO 的 UTC 片段，和页面北京时间差 8 小时）；「立即巡检」HTTP 200 + `ok:false` 现在按业务失败处理，页面显示后端错误与「巡检失败（未影响本地账目）」，不再显示绿色成功；`alert-patrol.json` 仍存 ISO 时间戳。

## S7.8 修改文件清单

- 新增：`campusmate/server/alert-patrol.js`
- 修改：`campusmate/server/index.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/push-scheduler.js`、`server/briefing.js`、`server/ai.js`、QQ / 微信模块、`SCHEMA_VERSION`（仍 6）、依赖、数据库、`.env`、`server/data/`、截图

## S7.8 测试结果

- 核心 **377/377**：setDnd 合法 / 非法 / 跨零点 / 起止相同 / 撤销、DND 表单与说明、自动巡检区域开关 / 真实发送 / 重置、后端不可用与飞书未配置的中文原因、立即巡检 `ok:false` 归为失败；S7.7 全部规矩解析、迁移、评估与简报断言保留。
- 后端 **309/309**：默认关闭、未配置不能开启、405、只评估 enabled+ready、基线不轰炸、false→true 发送、持续不重复、冷却、重新武装、高优静默立即发送、普通 pending 与恢复丢弃、失败不写 lastSentAt 且脱敏退避、run-now / reset-dedupe 必须 confirm、只读 state 与不写调度文件、不调用 QQ / 微信、重启恢复去重、本地时间 DND（含跨零点）与立即巡检失败不更新 lastSentAt、健康检查路由。
- 浏览器 **43/43 × 2**：无头 Chrome + CDP，未访问真实飞书；DND 表单保存 23:30—07:15；自动巡检区域完整；390 无横向溢出；console error 0。
- 截图（未跟踪、不提交）：`screenshots/s7.8-patrol-1440.png`、`screenshots/s7.8-patrol-390.png`。

## S7.8 真机验收步骤

1. 重启 `node server/index.js` 并 Ctrl+F5；确认 `/api/health` 的 endpoints 含 4 个 `/api/alerts/patrol*`。
2. 未配置飞书时打开开关应被拒绝并提示填写 `CAMPUSMATE_FEISHU_WEBHOOK`；配置后开启开关。
3. 新增一条可触发规矩（如「本月生活费余额低于 300 元时高优提醒」）。自动 tick 第一次发现该规矩时**只建立基线**，不会把已命中的旧条件立刻推送。
4. 「立即巡检并推送」是**手动操作**：会绕过「false→true 边沿」限制，但仍受冷却、DND 与发送失败退避约束。因此「重置巡检状态 → 立即巡检」不需要机械地点两次：重置后当前条件命中且不在冷却中时，手动巡检会直接尝试发送；发送失败会显示后端错误与「巡检失败（未影响本地账目）」，不会显示绿色成功提示。S7.8.2 起手动巡检可绕过失败退避立即重试，但成功后仍受冷却限制。
5. 在「巡检间隔 / 预警冷却」中保存 1–1440 的整数分钟（演示可设 1 分钟），保存后输入框与「每 N 分钟」说明刷新；只点「开启自动巡检」不会覆盖已保存频率。需要持续提醒时勾选「持续命中时按冷却重复提醒」（默认关闭），保存后按服务端返回刷新。
6. 点「手动检查可触发条件」后可用「收起结果 ▲ / 展开结果 ▼」折叠；重新检查或增删规矩后保留折叠选择。巡检时间按本机本地时区显示。
7. 飞书 Webhook token 无效 / 签名错误时应显示「错误类型：config」与「飞书 Webhook 或签名配置无效，请检查 .env 后重启服务」，不再是 network。
8. 把静默时段设为当前时间，普通预警应只记 pending；高优预警仍立即发送；离开静默后仍命中才补发。巡检使用**本机本地时间**判断 DND（与页面一致，不是 UTC）。
9. 关闭终端或电脑休眠后不会再巡检；`server/data/alert-patrol.json` 不应包含 Webhook、密钥或用户 ID。

## S7.8 已知限制

1. 依赖本机 Node 服务常驻；纯静态页面 / 关机 / 休眠不会后台巡检。
2. 只接飞书；QQ 需单独配置且受官方主动消息频控 / 额度限制，微信定位为远程记账与只读查询，均不参与自动预警。
3. 冷却与巡检间隔只支持 1–1440 整数分钟，不支持 cron；冷却期内错过的穿越不补发。
4. 首次启动与重置去重后只建立基线，不补推历史命中。
5. 简报仍是启用规矩原文（最多 5 条），不追加 condition 摘要。

## S7.7 已实现内容（已提交 `a46704e`）

1. **统一入口**：删除 S7.6 独立的「智能预警规则」录入卡片与草稿确认卡；所有规矩只在「规矩备注与静默时段」卡片新增，原文先保存，AI 只附加识别结果。
2. **三种状态**：`rules[].parseStatus` 为 `ready`（可触发，展示中文条件）/ `note`（仅备注）/ `failed`（识别失败，可「重新识别」）；合法 `condition` 只挂在 ready 上，`note` / `failed` 恒为 null。
3. **新增流程**：`onRuleAdd()` 确认后调用 `CM.sync.parseAlertRule(text)`，期间按钮禁用显示「识别中…」，完成后只做一次 `addRule + commitWrite`（一条撤销记录）。合法 → ready；unsupported → note；未配置 / 超时 / 5xx / 非法 → failed，原文永不丢失；用户取消确认时不请求、不写入。
4. **重新识别**：`onRuleReparse(id)` 只更新解析字段、不新增规矩；原本 ready 的重试失败会保留旧条件并提示「重新识别失败，已保留原条件」；撤销文案「规矩识别结果」。
5. **UI**：统一列表展示原文 +「可触发 / 仅备注 / 识别失败 / 已停用」+ 条件 + parseMessage + 停用 / 重新识别 / 删除；底部「手动检查可触发条件」与结果区（未启用时显示「暂无可以自动检查的条件，普通备注仍会进入每日简报」）。
6. **模型层**：`addRule` 支持解析字段并保留 trim / 空 / 超长 / 重复校验；新增 `setRuleParseResult` / `revertRuleParseResult`；`removeRule / restoreRule` 整体恢复含 condition 的 rule；`evaluateAlertRules` 只评估 enabled + ready，其余返回「已停用 / 仅备注 / 识别失败，未检查」；`alertRuleText(condition)`。
7. **迁移与取舍**：normalize 将旧 `alertRules` 收口到 `rules`（同文本挂 condition 并保留 id / 顺序 / enabled，无同文本转普通规矩），非法项过滤，迁移后 `alertRules` 恒为 `[]`。因为 S7.6 未正式发布且只有开发测试数据，**不保留 `rule.enabled` 与 `alertRule.enabled` 双开关**，统一使用迁移后的 `rule.enabled`。
8. **sync 修复**：`parseAlertRule` 识别 HTTP 200 + `ok:false`（unsupported），返回 `ok:false + code + 中文 error`，不再显示「未知错误」。
9. **S7.8 未开始**：没有定时巡检、`setInterval`、服务端扫描、命中冷却 / 去重、飞书预警发送或微信 / QQ 主动推送。

## S7.7 修改文件清单

- 修改：`campusmate/js/storage.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/ai.js`、`server/index.js`、`server/push-scheduler.js`、`server/briefing.js`、QQ / 微信模块、账本分类、日记心情、`.env`、`server/data/`、SQLite、`SCHEMA_VERSION`（仍 6）、`screenshots/`、`scripts/qq-listen-openid.cjs`、`server/data/push-schedule.json`

## S7.7 测试结果

- 核心 **369/369**：S7.6 的独立预警断言改写为统一规矩断言（迁移 / 同文本合并 / 非法过滤 / ID 去重、ready–note–failed 写入、非法 condition 降级、空 / 超长 / 重复拒绝、删除与撤销不丢 condition、重新识别成功与撤销、enabled + ready 过滤、金额与订阅边界、统一渲染无旧表单、标签与条件、识别中禁用、空可触发提示、转义、简报只含原文）。
- 后端 **289/289**：新增「服务端共用 normalize 迁移旧 alertRules」，S7.6 解析接口断言全部保留。
- 浏览器 **43/43**：stub 模拟解析成功 / unsupported / 503 三种情况，分别显示「可触发 + 条件」「仅备注」「识别失败 + 重新识别」；手动检查显示未命中与未检查；停用 / 删除 / 撤销 / 重新识别可用；简报预览含原文；390 无横向溢出；console error 0。
- 截图（未跟踪、不提交）：`screenshots/s7.7-unified-rules-1440.png`、`screenshots/s7.7-unified-rules-390.png`。

## S7.7 真机验收步骤

1. 若尚未加载 S7.6 后端，重启 `node server/index.js`；S7.7 前端改动在浏览器 Ctrl+F5 后生效。
2. `CAMPUSMATE_LLM_*` 已配置时：在「规矩备注与静默时段」输入「本月生活费余额低于 300 元时高优提醒」→ 确认保存 → 应显示「可触发」与「本月预算剩余 < ¥300.00」。
3. 输入「大多数的人」→ 应保存为「仅备注」；临时清空模型环境变量或断网 → 新增规矩应保存为「识别失败」并可点「重新识别」。
4. 点「手动检查可触发条件」查看命中 / 未命中 / 未检查；停用、删除、撤销、重新识别均应可用。
5. 每日简报预览与「立即发送今日简报」只应包含启用规矩原文（最多 5 条），不会追加条件摘要。

## S7.7 已知限制

1. 可触发条件只支持手动检查，不会自动巡检或推送（S7.8）。
2. 重新识别在模型不可用时直接标 failed；原本 ready 的会保留旧条件，但不重算条件。
3. 迁移只按文本完全一致合并，同文本多条旧预警只保留第一条合法 condition。
4. 简报仍是「启用原文 + 最多 5 条」，不追加 condition 摘要。

## S7.6.1 已实现内容（随 `dd59756` 提交）

1. **内存草稿**：`app.alert.input`（初始 `""`）保存输入原文，只存在前端内存，不写 state / localStorage / 后端；输入事件只同步该字段与字数节点，不整页重绘（避免焦点 / 光标跳动）。
2. **onAlertParse**：解析前先读出输入框原始 value；空文本 / 超长提示后原文保留，空文本在 `render()` 后重新 `qs("alertRuleText")` 再 focus；解析中保留原文并显示“解析中…”；失败 / unsupported / 422 / 5xx / 后端不可用均保留原文与行内错误；成功显示确认卡时清空输入与 `app.alert.input`。
3. **确认 / 取消**：确认保存成功后清空输入与 `app.alert.input`；取消时把草稿 `sourceText` 写回输入框和 `app.alert.input`、关闭确认卡并 focus。
4. **渲染**：`#alertRuleText` 的 `value` 来自 `alertCtx.input` 并经 `esc()` 转义；字数统计按实际长度渲染 `n/80`（不再固定 `0/80`）。

## S7.6.1 修改文件清单

- 修改：`campusmate/js/app.js`、`campusmate/js/render.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`campusmate/server/ai.js`、`campusmate/server/index.js`、服务端解析协议、`CM.model` 评估逻辑、`storage.normalize` 数据结构、S7.1–S7.5.2、`SCHEMA_VERSION`（仍 6）、依赖与数据库

## S7.6.1 测试结果

- 核心 **368/368**：新增 5 项（输入值 + 字数渲染、引号 / 尖括号转义、草稿态清空输入、失败态保留原文与行内错误、取消态恢复原文并关闭确认卡）；S7.6 旧断言未减少。
- 后端 **288/288**：服务端未改，断言数量不变。
- 浏览器手动验证（stub 替代模型）：解析失败后输入值仍为「本月生活费余额低于 300 元时高优提醒」、字数 20/80、行内错误可见；清空后解析提示「请先用一句话描述预警条件」且焦点回到输入框；解析成功后确认卡出现、输入清空；取消后原文恢复（20/80）并关闭确认卡；390 无横向溢出，console error 0。
- 未新增截图（S7.6 的 `screenshots/s7.6-alert-rules-1440.png` / `-390.png` 仍是未跟踪、不提交）。

## S7.6.1 验收步骤

1. 重启 `node server/index.js`（若 S7.6 后端改动尚未生效），浏览器 Ctrl+F5。
2. 输入一段预警描述后点「解析为条件」：若模型未配置 / 报错，输入框应保留原文且显示行内错误。
3. 解析成功后确认卡出现、输入框清空；点「取消」应把原始说法放回输入框。
4. 清空输入再点解析：提示「请先用一句话描述预警条件」且光标回到输入框。

## S7.6 已实现内容（待提交）

1. **数据结构**：`state.messenger.alertRules[]`，每项 `{ id, sourceText, metric, operator, threshold, unit, severity, enabled, createdAt }`；`seed.baseMessenger()` 默认 `[]`；`storage.normalize` 缺失补 `[]`、非法项丢弃、合法项补默认字段；旧文本规矩 `rules` 不迁移不删除。
2. **四类指标**：`budget_remaining`（本月预算剩余 = 月预算 − 本月账目支出，整数分，可为负）、`today_spent`、`month_spent`（复用 `render.derive`）、`renewal_due_within_days`（复用订阅 `nextChargeDate` + 剩余天数，含今天与已到期，仅 `lte`）。
3. **模型层**：`CM.model.validateAlertRuleDraft / addAlertRule（重复拒绝、默认启用、makeId("ar")）/ setAlertRuleEnabled / removeAlertRule / restoreAlertRule / evaluateAlertRules（纯函数，options.now 可注入，停用返回 skipped，不写 state）/ alertRuleText`；撤销新增 `alert-rule-remove / alert-rule-toggle / alert-rule-restore`。
4. **接口**：`POST /api/ai/alert-rule/parse`（`{text}` 1–80 字，非 POST 405）。503 `not-configured`、200 `unsupported`、422 `invalid-draft`、504 `timeout`、502 `upstream-error` / `invalid-response`；服务端白名单复核、元转整数分、renewal 强制 lte；请求只含系统提示与文本，不写 state / 调度文件、不发消息。
5. **前端**：`CM.sync.parseAlertRule(text)`；传令鸟页新增「智能预警规则（手动检查）」卡片（输入 + 字数、解析按钮、草稿确认卡、规则列表、立即检查、结果区），确认前不写 state，确认后 `commitWrite` + 撤销；启停沿用统一确认，删除 `mandatory` 确认且文案说明不删账目 / 日记 / 历史消息；手动检查不请求后端、不写存档。

## S7.6 修改文件清单

- 修改：`campusmate/js/seed.js`、`campusmate/js/storage.js`、`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/server/ai.js`、`campusmate/server/index.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`server/push-scheduler.js`、`server/briefing.js`、QQ / 微信模块、账本分类、日记心情、`.env`、`server/data/`、SQLite、`SCHEMA_VERSION`（仍 6）、`screenshots/`、`scripts/qq-listen-openid.cjs`、`server/data/push-schedule.json`（运行时文件，不能提交）

## S7.6 测试结果

- 核心 **363/363**：新增 18 项（normalize 补默认 / 过滤非法项、金额元转整数分与三位小数 / NaN / 负数拒绝、指标 / 运算符 / 级别 / 天数白名单、重复规则拒绝、启停 / 删除 / 原位恢复、三类撤销 op、lt 与 lte 边界、今日 / 本月汇总、订阅证据与无订阅、负数剩余、渲染输入与诚实文案、草稿卡、检查结果与空启用态）。
- 后端 **288/288**：新增 12 项（空文本 400 不请求模型、非 POST 405、未配置 503 不泄漏配置、合法金额整数分、messages 仅系统提示 + text、unsupported、五种非法 draft 422、Markdown 提取、非 JSON 502、超时 504、上游 500、state / push-schedule.json 不变且不发飞书）。
- 浏览器 **43/43**：解析后草稿卡出现且 state 未写入 → 确认后列表出现、撤销文案正确 → 立即检查展示未命中与命中 → 停用置灰 → 删除 + 撤销恢复；390 无横向溢出、按钮可点；console error 0、未捕获异常 0（页面内 stub 替代模型，未访问真实模型）。
- 截图（未跟踪、不提交）：`screenshots/s7.6-alert-rules-1440.png`、`screenshots/s7.6-alert-rules-390.png`。

## S7.6 真机验收步骤

1. 重启 `node server/index.js`，浏览器 Ctrl+F5，进入传令鸟页。
2. 确认 `.env` 已配置 `CAMPUSMATE_LLM_API_KEY / CAMPUSMATE_LLM_BASE_URL / CAMPUSMATE_LLM_MODEL`，否则解析会明确提示未配置。
3. 输入「本月生活费余额低于 300 元时高优提醒」→ 点「解析为条件」→ 检查确认卡显示原始说法、中文条件、高优徽标。
4. 点「确认保存」→ 规则出现在列表；此时存档里才有该条件（确认前刷新不会保留）。
5. 点「立即检查当前规则」→ 看命中 / 未命中与实际值；停用后再检查应显示「已停用，未检查」。
6. 试删除并撤销，确认账目 / 日记 / 历史消息都不受影响；确认不会自动推送。

## S7.6 已知限制

1. 结构化规则只能手动检查，没有定时巡检、去重与飞书推送（S7.7）。
2. 解析依赖外部 OpenAI 兼容模型；失败只报错，不伪造规则。
3. `budget_remaining` 是 CampusMate 预算剩余，不是真实银行卡余额，也不会自动记账 / 支付。
4. 同一条件组合不允许重复创建，需要先删除旧条件。

## S7.5.2 已实现内容（已提交 `45f449a`）

1. **根因**：`holdDate` 只在 `resetToday()` 写入、成功发送时清空，`configure()` 保存新时间时未重新评估，导致“先对过去时间解锁 → 再改成未来时间”仍被 `hold-today` 锁住。
2. **`syncHoldDate(nowValue, time)`**：`configure()` 保存 `enabled/time` 后调用——`holdDate` 非今天 → 清空；是今天且目标时间仍在未来（`target + 60s > now`，同一分钟内算未来）→ 清空；目标时间今天已过 → 保留；`enabled=false` 时保留。
3. **跨天失效**：`resetAttemptsIfNeeded(today)` 清掉 `holdDate !== today` 的旧值并返回“有变更”，`tick()` 在此返回 `true` 时 `persist()`，清理结果落盘。
4. **语义不变**：`resetToday()` 过去时间写 `holdDate=今天` + warning、未来时间 `holdDate=""` 且 `nextRunAt` 指向今天目标时间；成功发送清空 `holdDate`；当天成功不重复发送；`runNow()` 仍不写 `lastSuccessDate`、不增加定时 `attemptsToday`。
5. **前端 `scheduleResetPlan()`**：先看表单即将保存的 `nextEnabled`，非 `true` 返回 `{allowed:false, reason:"请先开启每日定时推送"}`；再由 `feishuConfigured` 决定；先保存草稿、强制确认、取消不请求、`confirm:true` 才调用接口等行为不变。

## S7.5.2 修改文件清单

- 修改：`campusmate/server/push-scheduler.js`、`campusmate/js/sync.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 新增内部函数：`syncHoldDate(nowValue, time)`；`status()` 对外字段未变
- 未改：`server/index.js`、`js/render.js`、`js/app.js`、`css/styles.css`、QQ / 微信 / 账本 / 日记 / 预警解析、`.env`、`server/data/`、SQLite、`SCHEMA_VERSION`（仍 6）、`screenshots/`、`scripts/qq-listen-openid.cjs`、`server/data/push-schedule.json`（运行时文件，不能提交）

## S7.5.2 测试结果

- 核心 **345/345**：新增 2 项（表单关闭 / 飞书未配置不允许进入确认；表单开启但服务端未开启仍允许先保存草稿），原 S7.5.1 按钮显示、取消确认、`confirm:true` 请求与 warning 断言保留。
- 后端 **276/276**：新增 6 项（过去时间解锁后 `hold-today` 且 0 次发送；保存今天未来时间后 `holdDate` 清空并落盘、`nextRunAt` 指向新时间；到点真实发送并写 `lastSuccessDate`；保存仍过去的时间保留 `holdDate` 不补发；跨天后旧 `holdDate` 自动失效并落盘、新一天正常发送；未来时间解锁不写 `holdDate` 且到点发送）；原有“成功后改时间不重发”“runNow 不影响定时去重”断言未削弱。
- 浏览器 **43/43**：390 按钮与说明可见、无横向溢出；1440 取消勾选开关后点解锁只提示「请先开启每日定时推送，再解锁今日定时。」且不弹确认；勾回后弹二次确认，取消不改变状态；确认后按钮隐藏、提示成功 + 过去时间 warning；console error 0、未捕获异常 0。
- 截图（未跟踪、不提交）：`screenshots/s7.5.2-schedule-reset-1440.png`、`s7.5.2-schedule-reset-1440-after.png`、`screenshots/s7.5.2-schedule-reset-390.png`。

## S7.5.1 已实现内容（已提交 `b88a386`）

1. **状态字段**：`scheduler.status()` 新增脱敏 `lastSuccessDate`、`todaySent`、`canResetToday`（今天已成功，或今天仍有失败尝试 / 退避状态）；不返回 Webhook、secret、绝对路径、用户 ID。
2. **`resetToday(reference)`**：只清 `lastSuccessDate / attemptsToday / attemptsDate / nextRetryAt / lastErrorKind / lastErrorMessage`，保留 `lastSuccessAt / lastAttemptAt / lastManualAt / lastManualOk`；必须 `persist()`，失败返回 500 且不假装成功；不发消息、不写账本、不改 `/api/state`；未开启或飞书未配置返回 400「请先开启并完成飞书配置，再重置今日调度状态」。
3. **不补发**：设定时间今天已过时，重置返回 warning「当前设定时间今天已经过去，重置后也不会补发；请把推送时间改成未来 1–2 分钟后再保存。」；内部写入 `holdDate`（YYYY-MM-DD），`tick` 首行命中返回 `{skipped:"hold-today"}`，今天不会被立即触发；成功发送时清空；`nextRunAt` 指向明天的设定时间。时间未到时 `warning=""`，`nextRunAt` 指向今天设定时间。
4. **新接口**：`POST /api/notify/schedule/reset-today`，只接受 POST（其他方法 405），请求体必须 `{ confirm: true }`（否则 400 且不改状态）；成功返回 `scheduler.status()` + `reset: true` + 可选 `warning`；复用 run-now 的 body 限制与脱敏错误处理；不允许改 time / enabled；GET / PUT / run-now 行为不变，`runNow()` 仍不写 `lastSuccessDate`、不增加定时 `attemptsToday`。
5. **前端同步层**：`scheduleUi` / `applyNotifySchedule()` / `getNotifyScheduleUi()` 增加三个字段；新增 `resetNotifyScheduleToday()`（POST `{confirm:true}`，复用 busy / 错误归一化 / apply / notice，不保存任何密钥）；新增纯函数 `CM.sync.scheduleResetPlan(ui, enabled, time)` 判断是否需要先保存草稿。
6. **页面**：定时卡片在「今天已发送」时展示「今天的定时简报已成功发送。修改推送时间不会在今天自动重发，新时间默认从下一次到期开始生效；如需立即验证内容，请点「立即发送今日简报」。」，`nextRunAt` 为明天时追加「下次自动运行：明天设定时间。」（`#scheduleSentNote`）。「立即发送今日简报」旁新增次级按钮 `#scheduleResetBtn`「解锁今日定时（测试）」，仅在 后端可用 + `loaded` + `enabled` + `feishuConfigured` + `canResetToday` + 非 busy 时可见可用，其余状态 `hidden disabled`。
7. **解锁流程**：读取当前开关与时间 → 与已保存状态不同则先 `saveNotifySchedule()`（失败中止、不调重置接口）→ `askConfirm({ mandatory: true })` 二次确认（正文三段：清除今日成功/失败计数、请确认时间是未来 1–2 分钟否则今天不补发、不删账目日记与历史发送时间；确认按钮「解锁并等待定时发送」，取消按钮「取消」）→ 取消不发请求 → 确认后 `resetNotifyScheduleToday()` → 成功提示「今日定时锁已重置。请保持服务运行并等待到点自动发送；历史发送时间仍保留。」并附带 warning；失败提示「重置失败：…（本地账目未受影响）」。
8. **文案边界**：定时只由本机 Node 后端执行；关闭终端 / 休眠 / 退出服务 / 错过时间不补发；手动「立即发送」不影响当天定时去重；长期规矩不是 cron；本轮不扩展 QQ / 微信定时主动推送。

## S7.5.1 修改文件清单

- 修改：`campusmate/server/push-scheduler.js`、`campusmate/server/index.js`、`campusmate/js/sync.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 新增持久化字段：`push-schedule.json` 的 `holdDate`（运行时状态文件，**不能提交**）
- 未改：微信 / QQ / 飞书协议、账本分类、日记心情、S7.6 预警解析、`.env`、`server/data/`、SQLite、`SCHEMA_VERSION`（仍 6）、`screenshots/`、`scripts/qq-listen-openid.cjs`

## S7.5.1 测试结果

- 核心 **343/343**：新增 9 项（同步层字段与重置接口、已发送时渲染按钮与说明、未开启 / 飞书未配置 / 无调度锁 / 后端不可用四组隐藏、草稿差异决定先保存、仅渲染或取消确认不调用重置接口、`confirm:true` 请求并应用新状态与过去时间 warning）；S7.5 简报与 S7.1 调度卡片旧断言全部保留。
- 后端 **270/270**：新增 15 项（成功后 `todaySent` / `canResetToday`、改时间仍 `already-sent-today`、`resetToday` 清锁并保留历史时间、`nextRunAt` 指向今天设定时间、持久化后重建仍为空、重置后 09:00 可再次真实发送并重新记录、过去时间 warning + `hold-today` 不补发、未开启 400、HTTP 缺 confirm 400 状态不变、confirm 非 true 400、confirm:true 200 + reset + 新字段、响应脱敏、非 POST 405、未配置飞书 400）。
- 浏览器 **43/43**：预置「今天已发送」后 1440 显示说明与「下次自动运行：明天设定时间。」、解锁按钮可见；点按钮弹确认且文案/按钮符合要求，取消后 `todaySent/canResetToday` 不变；再次确认后按钮隐藏，提示成功并附过去时间 warning；390 无横向溢出（375/390），按钮可见，console error 0、未捕获异常 0。
- 截图（未跟踪、不提交）：`screenshots/s7.5.1-schedule-reset-1440.png`、`s7.5.1-schedule-reset-1440-after.png`、`screenshots/s7.5.1-schedule-reset-390.png`。

## S7.5.1 / S7.5.2 真机验证步骤（更新版）

1. `Ctrl+C` 停掉旧服务，再重启 `node server/index.js`（`server/*.js`、`js/sync.js`、`js/render.js` 均已变更），浏览器 Ctrl+F5。
2. 把推送时间设为**未来 1–2 分钟**并保存。若之前对过去时间解锁过，保存未来时间会自动清除 `holdDate`，`nextRunAt` 指向新时间。
3. 先点「立即发送今日简报」验证内容（应包含 S7.5 的「📌 我的关注」），确认发送链路正常。
4. 再点「解锁今日定时（测试）」并在确认弹窗点「解锁并等待定时发送」，保持服务运行等待到点自动发送。
5. 若把时间改回已过去的时间再解锁，仍会返回 warning 且今天不补发（次日按设定时间正常调度）。

## S7.5.1 仍存在的限制

1. 重置不校验时间是否在未来，只给 warning；用户需自行把时间改到未来 1–2 分钟。
2. `holdDate` 是当天日期字符串：S7.5.2 起 `configure()` 保存未来时间会清空、`tick` / `configure` 惰性清理跨天旧值，但仍取决于进程运行或有请求触发。
3. `canResetToday` 仅表示「今天有锁可解」，不保证下次发送一定成功（飞书配置或网络仍可能失败）。

## S7.5 已实现内容（已提交 `0632a09`）

1. **`briefRuleLines(state)`**：只收集 `messenger.rules` 中 `enabled === true` 且 `text.trim()` 非空的规矩，按数组原顺序输出；`briefLines(state)` 在原有 5 行后追加。
2. **格式**：有规矩时输出「📌 我的关注」+「- 规矩内容」；最多 5 条，超过追加「……等 N 条，可在 CampusMate 查看全部」；无规矩时保持原 5 行、不输出空标题。
3. **文本折叠**：`\s+` → 单个空格并 trim，避免一条规矩破坏飞书消息多行结构；长度仍受 `RULE_TEXT_MAX` 约束。
4. **服务端复用**：`server/briefing.js` 未改，继续调用 `render.briefLines(state)`；浏览器预览、定时推送与 run-now 口径完全一致。
5. **页面文案**：传令鸟页新增「启用中的规矩会作为「我的关注」附在每日飞书简报末尾；它仍是备注，不会自动判断是否完成。」，保留「不会被解析成自动条件」与「当前不读取 messenger.dnd」边界。
6. **边界**：简报只读 state，不改账本 / 任务 / 订阅 / 学习数据，不改变推送时间；静默时段仍不拦截 S7.1 定时推送。

## S7.4 已实现内容（待提交）

1. **桌面任务卡高度对齐**：任务卡新增 `task-card` 类；`@media (min-width: 901px)` 下 `.split-grid > .task-card` 纵向 flex，`.task-card .task-list` 用 `flex: 1 1 0; min-height: 180px; max-height: none` 占满新增表单下方剩余空间并在内部滚动。纯 CSS，无 JS 计算高度；`<=900px` 仍单列并沿用 `min(420px, 58vh)`。S7.2.1 的 `data-sub-row` / `data-task-row` / `data-step-row` 与 `revealScrollTarget()` 未改。
2. **账本分类直接输入并自动创建**：手动记账分类改为 `input + datalist`（`id="manualCategory"`、`list="ledgerCategoryOptions"`），候选来自 `CM.model.listCategories(state)`。新增 `CM.model.resolveCategoryInput(state, rawName)`（纯函数）：trim 后留空 → 餐饮；已存在 → 复用不重复创建；不存在且 ≤8 字 → 标记 `created`。`onManualSubmit` 先在状态副本上完成「创建分类 + 写账」校验，通过后才写入真实状态，避免半截写入；日期改为严格校验（合法且不晚于今天，留空用今天）。成功提示「已记一笔，并新增分类「X」」。撤销该账目时分类保留，只有无账目与学习规则引用时才可手动删除。小票模拟 / OCR 确认卡 / 微信记账链路未改。
3. **日记心情候选修复**：心情输入框不再预填 `value="记"`（浏览器会按当前值过滤 datalist 只剩「记」），改为空值 + `placeholder="默认：记"`；datalist 仍含「稳、燃、急、爽、记」与历史日记心情；空值提交仍由模型回退「记」，确认弹窗显示最终心情。未迁移日记数据、未改 schema。

## S7.4 修改文件清单

- 修改：`campusmate/js/model.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 新增函数：`CM.model.resolveCategoryInput(state, rawName)`
- 未改：传令鸟 / 长期规矩 / 静默时段 / 飞书调度 / 微信 / QQ、`server/**`、`.env`、SQLite、`SCHEMA_VERSION`、`screenshots/`、`scripts/qq-listen-openid.cjs`

## S7.4 测试结果

- 核心 **315/315**：新增 12 项（trim 已有分类不重复创建、留空按餐饮、新分类只解析不写入、创建分类并记账、分类超长 / 金额非法不写入、新分类可用于学习规则并命中解析、撤销账目保留分类、空心情回退「记」、分类 input+datalist 渲染、`task-card` 类、心情输入框无预填、候选含全部内置心情）。
- 后端 **252/252**：本轮未改服务端，仅回归。
- 浏览器 **43/43**：1440×900 任务卡高 752px、列表 604px、卡底间距 13px（仅内边距）且 `display:flex`；追加到 11 个任务后 `scrollHeight 964 > clientHeight 604` 内部滚动；输入 `"  宠物  "` 记账 → 分类「宠物」+ 新建分类 + toast「已记一笔，并新增分类「宠物」」；输入 `" 餐饮 "` 复用内置分类不重复；9 字分类被拦截且账目数量不变；390×844 任务卡 `display:block`、列表 `max-height 420px` 可滚动、`scrollWidth 375 / innerWidth 390` 无溢出；日记输入框 `value=""`、候选 5 个内置心情，输入「乐」+ 补记日期写入成功。
- 截图（未跟踪、不提交）：`screenshots/s7.4-quests-1440.png`、`s7.4-quests-1440-many.png`、`s7.4-diary-1440.png`、`s7.4-quests-390.png`、`s7.4-diary-390.png`。

## S7.4 手动验收步骤

1. 刷新页面（本轮只改前端，不需要重启后端）。
2. 1440 宽打开「道具与任务」：右侧任务卡应占满与左侧账本等高，底部不再有大片空白；任务多时列表内部滚动。
3. 手动记账分类框输入「宠物」→ 记一笔 → 提示「已记一笔，并新增分类「宠物」」→ 账本出现该笔，分类下拉候选包含「宠物」。
4. 再输入「 餐饮 」→ 正常记账且「管理自定义分类」里不会出现重复的「餐饮」。
5. 分类输入 9 个字 → 提示分类超长，账本与分类列表都不变化。
6. 冒险日记：点心情输入框应看到「稳、燃、急、爽、记」全部候选，输入「乐」可写入；心情留空提交仍写「记」。
7. 390 宽复查：无横向溢出，任务列表内部滚动，分类输入与自动创建同样可用。

## S7.4 仍存在的限制

1. 任务少时列表容器本体仍是空白（可滚动区域），不做占位骨架或卡片拉伸。
2. 分类自动创建只做 trim 后精确匹配，不做模糊 / 同音纠正，也不限制标点与 emoji（仅长度与重名校验）。
3. 心情仍只有 1–4 字长度校验，不做敏感词过滤。


## S7.3 已实现内容（待提交）

1. **NOW 星标**：新增 `nowCardHead()`，状态页「本周主线纸条 · NOW.md」与冒险日记页「本周主线 · NOW 纸条」标题前渲染 `<span class="now-star">★</span>`（暖金 `#C48A16`，`.now-title` 略增字号）；保存、字数、撤销与双向跳转逻辑未改，390px 不破版。
2. **自定义分类**：`finance.customCategories: string[]` 为可选字段（旧存档缺失安全补 `[]`）。新增模型函数 `listCategories(state)`（内置 5 类 + 自定义）、`addCustomCategory(state, name)`（trim、非空、≤8 字、拒绝与内置或已有自定义重名）、`removeCustomCategory(state, name)`（仅当账本与 `finance.learnedRules` 均未引用；被引用返回明确错误）、`restoreCustomCategory(state, name, index)`；撤销 op 为 `custom-category-remove` / `custom-category-restore`。
3. **normalize 顺序**：`storage.normalize` 先规范化 `customCategories`（丢弃空值 / 超长 / 与内置重名 / 重复 / 非字符串并写 issues），再用「内置 + 自定义」校验账本与学习规则分类；合法自定义分类不再被回退成「订阅其他」，非法账目分类仍回退。
4. **分类入口统一**：手动记账下拉、小票模拟 / OCR 确认卡、自然语言记账确认卡全部使用「内置 + 自定义」；账本卡片新增 `<details>` 分类管理（`#catForm` + `#catName` + `data-del-cat`），未占用删除走 `askConfirm({mandatory:true})` 并可撤销。
5. **统计覆盖**：`render.derive` 的 `categories`、今日主类目、环形图、图例覆盖自定义分类，超出内置 5 色时按 `CHART_HEX[index % 5]` 循环取色；`derive` 额外返回 `categoryNames` / `customCategories`。
6. **parser**：`detectCategory(text, learnedRules, categories)` / `parseNl` / `parseReceipt` / `parseOcrResult` 支持可选 `categories`，学习规则命中自定义分类也生效；旧调用不传时仍只认内置 `CATEGORY_SET`。
7. **补记日期**：手动记账新增 `#manualDate`（`type=date`、默认今天、`max` 今天），`onManualSubmit` 经 `pickLedgerDate()` 传给 `CM.model.addLedger`（非法 / 未来日期回退今天，模型层仍严格校验）。
8. **月份浏览**：账本新增月份条 `data-ledger-month`（上一月 / 当前 `YYYY-MM` / 下一月 / 非本月时「回到本月」），禁止未来月份；历史月份列表只显示该月账目，汇总行显示「YYYY-MM 支出 · 共 N 笔」并注明不改变当前预算；空态「该月还没有账目」。切换只改账本列表与该月小计，不改变 `derive` 的真实本月口径。
9. **新增后定位**：手动 / OCR / 自然语言 / 快捷键记账成功后自动切到该账目月份，并用 `data-ledger-row` + `revealSelector` 精准定位新行；历史月份删除后小计与列表立即刷新，撤销仍回原位置。
10. **任务折叠**：有子步骤的任务渲染 `data-task-collapse="<taskId>"` + `aria-expanded` 按钮（「收起 ▲」/「展开 N 步 ▼」），收起时 `.substep-list` 与 `.step-add-form` 加 `hidden`；无子步骤不渲染按钮；状态存于 `app.js` 的 `collapsedTasks`（前端会话内存，不写存档，刷新默认展开）；拆解或新增步骤自动展开并定位；XP、删除恢复与重复领取防护未改。
11. **日记心情与日期**：心情改为 `input + datalist`（候选 = 内置心情 + 历史日记心情，去重），模型允许 1–4 字（空值回退「记」，超长明确报错），旧日记任意心情文本保留；新增 `#diaryDate`（默认今天、`max` 今天），`onDiarySubmit` 使用所选日期，确认卡在非今天时显示实际日期；仍 `unshift` 置顶。
12. **传令鸟诚实化**：标题改「规矩备注与静默时段」、计数改「N 条备注」；新增说明只保存文本与手动启用标记、不解析成自动条件、不自动定时执行或推送，并指出真正定时的是 S7.1 飞书每日简报、分类自动学习规则在「存档设置」；新增 `data-goto-tab="save"`「去存档设置看分类规则」（传令鸟面板补了全局跳转委托）；静默说明改为只影响本地「生成今日早报」的落库 / 静默标记，S7.1 定时简报不读取 `messenger.dnd`。规矩数据能力未改。
13. **服务端口径与动态分类**：`server/wechat-commands.js` 的「本月支出 / 本月笔数」改为当前 `YYYY-MM`，今日查询不变，`buildModelSummary.ledgerCount` 改为 `derived.monthCount`；`server/ai.js` 新增 `allowedCategories(body)`（读 `body.categories` 或 `body.state.finance.customCategories`，≤8 字去重），聊天 / 微信 / OCR 提示改为函数并追加允许分类，`validateSuggestion` 与 `parseOcrResult` 用同一白名单；未传时仍只用内置分类，模型不能创建分类。`js/sync.js` 的 `chat` / `receiptOcr` 新增可选 `categories` 参数。
14. **自检**：新增 `S7.3 自定义分类与补记日期`（只追加不替换，42 → 43 项），用状态副本探测分类新增 / 重名 / 超长 / 占用拦截、心情长度、补记日期与月份条、折叠按钮、NOW 星标与传令鸟诚实文案；账目分类校验改用「内置 + 自定义」。

## S7.3 修改文件清单

- 修改：`campusmate/js/seed.js`（`CUSTOM_CATEGORY_MAX` / `MOOD_MAX` / 默认 `customCategories: []`）、`campusmate/js/model.js`、`campusmate/js/storage.js`、`campusmate/js/parser.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/js/sync.js`、`campusmate/css/styles.css`、`campusmate/server/ai.js`、`campusmate/server/wechat-commands.js`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 新增字段 / 函数：`finance.customCategories`；`CM.model.listCategories / addCustomCategory / removeCustomCategory / restoreCustomCategory`；撤销 op `custom-category-remove` / `custom-category-restore`；`render.nowCardHead / safeLedgerMonth / shiftMonthKey`；`ai.allowedCategories / chatSystemPrompt / wechatSystemPrompt / ocrSystemPrompt`；`app.onLedgerMonth / onCatAdd / onCatDelete / onTaskCollapse / focusLedgerEntry / pickLedgerDate`。
- 未改：`.env`、`server/data/`、SQLite 表结构、`SCHEMA_VERSION`（仍 6）、金额整数分与 `YYYY-MM-DD` 日期、微信 / QQ / 飞书协议、S7.1 调度器、S6.5 乐观锁与撤销框架、`screenshots/`、`scripts/qq-listen-openid.cjs`

## S7.3 测试结果

- 核心 **303/303**：新增 27 项（自定义分类规范化 / 新增 / 重名 / 长度 / 占用拦截 / 删除与撤销、自定义分类进入 derive 统计与下拉、学习规则命中自定义分类、补记历史日期不影响本月 `spent` / `monthCount`、历史月份列表与小计、未来月份禁止、历史空月份文案、折叠按钮与 `aria-expanded` / `hidden`、日记自定义心情与超长拦截 / 历史日期展示、NOW 星标、传令鸟诚实文案与存档设置入口、调色板循环取色）。
- 后端 **252/252**：新增 7 项（微信本月支出 / 笔数排除上月与未来数据、今日口径不变、模型摘要 `ledgerCount` 同口径、AI 携带 `categories` / `state.finance.customCategories` 进入提示与归一化、未携带时只用内置分类、结果与请求体不泄漏密钥或模型地址）。
- 浏览器 **43/43**：无头 Chrome + CDP 在 390×844 与 1440×900 下 `selfCheck()` 全通过，`scrollWidth 375/390`、`1425/1440` 无横向溢出，console error 0、未捕获异常 0。
- 390px 真实交互：新增自定义分类「宠物」→ 分类下拉同步且出现删除入口 → 补记 40 天前账目后自动切到 `2026-11 历史` 并定位新行 → 回到本月 → 任务收起（`aria-expanded=false`、子步骤与添加表单隐藏）再展开 → 新增步骤后自动展开（2→3 步）→ 自定义心情「乐」+ 补记日期写日记（确认卡弹出）→ 传令鸟「去存档设置看分类规则」跳转成功。截图：`campusmate/screenshots/s7.3-quests-390.png`、`s7.3-diary-390.png`、`s7.3-messenger-390.png`、`s7.3-status-1440.png`（未跟踪、不提交）。

## S7.3 手动验收步骤

1. `cd campusmate && node server/index.js`（服务端代码已变更，**必须重启**），浏览器打开 `http://127.0.0.1:4180/`。
2. 状态页确认「本周主线纸条 · NOW.md」标题前有 ★，冒险日记页「本周主线 · NOW 纸条」同样有 ★。
3. 道具账本 → 展开「管理自定义分类」→ 输入「宠物」→ 添加分类 → 手动记账分类下拉出现「宠物」。
4. 手动记账把日期改成 3 天前 / 40 天前 → 记一笔 → 账本自动切到该日期所在月份并高亮新行；用月份条切上一月 / 下一月，「回到本月」可回；尝试切未来月份应被禁用。
5. 在历史月份删除一笔 → 小计与列表立即更新 → 点撤销恢复原位。
6. 任务卡有子步骤时点「收起 ▲」→ 子步骤与添加步骤表单隐藏；点「展开 N 步 ▼」恢复；点「拆解」或新增步骤应自动展开并定位。
7. 冒险日记：心情输入「乐」（或从候选挑），日期改 3 天前，写文字 → 确认卡显示实际日期 → 写入后置顶展示所选日期；心情输入超过 4 字应报错。
8. 传令鸟页确认标题为「规矩备注与静默时段」、计数为「N 条备注」、说明「不会被解析成自动条件」与「当前不读取 messenger.dnd」；点「去存档设置看分类规则」应跳到存档设置页。
9. 微信只读查询发送「本月支出」：本月笔数只统计当前 `YYYY-MM`，发送「今日支出」口径不变。

## S7.3 仍存在的限制

1. 自定义分类只有名称，没有颜色 / 图标 / 排序设置，环形图颜色按顺序循环复用内置 5 色。
2. 月份浏览只作用于账本列表与该月小计，不提供按月图表、导出过滤或日记月份筛选。
3. 心情只做长度校验（1–4 字），不做敏感词或枚举限制；候选仅来自内置 + 历史日记。
4. 任务折叠状态不持久化，刷新后全部展开。
5. 传令鸟「规矩备注」仍是纯文本记录，**没有通用规则引擎**：不解析条件、不做阈值预警、不执行定时任务；真正的定时只有 S7.1 飞书每日简报；QQ / 微信均无定时主动推送，多租户与日记历史版本也未实现。
6. 微信只读查询按服务端 `seed.todayISO(0)` 判定「本月 / 今日」，依赖服务器本机时区。

## S7.2 已实现内容（待提交）

1. **长列表统一内部滚动**：`.renewal-list / .pending-list / .ledger-list / .task-list / .entry-list / .rule-list` 全部加 `data-scroll-key`（renewal / pending / ledger / tasks / diary / rules）、`overflow-y:auto`、`overscroll-behavior:contain`，高度上限 `min(220px,34vh)`、`min(300px,44vh)`、`min(420px,58vh)`；`app.js` 新增 `captureListScroll / restoreListScroll`，重渲染保留原滚动位置。
2. **只在新增成功后滚动**：`commitWrite` 支持 `revealInList`（待确认→pending、账目/小票/快捷键→ledger、日记→diary 置顶、规矩→rules）与 `revealSelector`（订阅→`[data-sub-row]`、任务→`[data-task-row]`、子步骤→`[data-step-row]`，S7.2.1 精准定位新行，只动最近的 `data-scroll-key` 容器并在不可见时保留 10px 间距）；勾选、删除、切换状态、保存 NOW 都不跳到底部。
3. **订阅闭环**：模型新增 `addSubscription / removeSubscription / restoreSubscription / revertSubscriptionDate / advanceChargeDate`；状态页折叠表单新增订阅（名称 ≤30 字、金额经 `CM.parser.amountToCents`、日期、每月/每年）；每行 `data-del-sub` 删除（`mandatory` 确认 + 撤销）；有 pending 时模型拒绝删除且按钮禁用。
4. **扣费日推进**：`confirmPending` 成功后按 cycle 推进（月末收敛、闰日 → 2/28），忽略不推进；「订阅入账」撤销按「删账本 → 恢复 pending → 回滚扣费日」执行（`subscription-date-revert`）。
5. **任务闭环**：新增 `addTask`（默认 20XP、未完成、无子步骤；模型层 XP 校验 1–100）、`removeTask/restoreTask`、`addStep/removeStep/restoreStep`；任务卡顶部新增表单、每任务 `step-add-form` 行内添加（同任务文本去重）、`data-del-task` / `data-del-step` 删除均 `mandatory` 确认 + 撤销恢复原位置；删除不扣回 XP，恢复保留 done/xpGranted。
6. **本月统计**：`derive` 以 `today.slice(0,7)` 过滤月账目，`spent / remaining / hpPct / categories / monthCount` 全为本月口径，`summary.spendCents/count` 仍为今日；账目列表只展示本月（「本月还没有账目」）、`共 N 笔` 用本月笔数，并注明历史账目仍保留在存档与 JSON 导出。
7. **NOW 查看闭环**：冒险日记 NOW 卡片 `data-goto-tab="status"`「去状态页查看」；状态页只读卡片 `data-goto-tab="diary"`「去编辑 NOW」；复用 `setTab`，只读 textarea 仍 readonly。
8. **storage**：`cycle` 仅接受 month/year，缺失或非法回退 month 并写入 issues。
9. **自检**：新增 `S7.2 长列表与订阅任务录入`（只追加不替换，41 → 42 项）。

## S7.2 修改文件清单

- 修改：`campusmate/js/model.js`、`campusmate/js/storage.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- S7.2.1 补丁只改 `campusmate/js/render.js`（三个 data 锚点）、`campusmate/js/app.js`（`revealSelector` + 精准滚动）、`campusmate/scripts/verify-core.cjs`（1 项断言）
- 未改：`.env`、`server/**`、`SCHEMA_VERSION`、金额整数分、XP 规则、SQLite 主表、S6.5 乐观锁、微信 / QQ / 飞书协议、`screenshots/`、`scripts/qq-listen-openid.cjs`

## S7.2 测试结果

- 核心 **276/276**（240 + 35 + 1 项 S7.2.1 data 锚点）：上月账目不计入本月 spent / 分类 / monthCount、今日口径不变；订阅四类非法输入拦截；月付/年付/跨年/月末收敛/闰日推进；确认入账推进 + 撤销全恢复；忽略不推进；pending 禁止删除与按 index 恢复；任务空标题、XP 1–100、默认值、删除不扣 XP、恢复保留 xpGranted、不重复发 XP；子步骤结构/去重/删除恢复；storage cycle 回退；六个滚动容器、录入与删除入口、NOW 双向跳转、本月列表口径、pending 时删除按钮禁用。
- 后端 **245/245**：未改 HTTP 结构；`server/briefing.js` 共用 `derive`，本月口径下简报语义仍正确。
- 浏览器 **42/42**：390×844 与 1440×900 无横向溢出、console error 0；`.ledger-list` 390px 下 `scrollHeight 316 > clientHeight 300`（内部滚动生效）。截图因内置浏览器工具限制未生成，改用本机 Chrome headless + CDP 校验并截图。
- 390px 真实交互：新增订阅（每年）→ 新增任务 → 新增自定义子步骤 → 任务删除 `mandatory` 确认 → 撤销恢复（含子步骤）全部通过。

## S7.2 仍存在的限制

1. 长列表用 CSS `max-height` 限高，未做虚拟滚动，单列表上千条时首屏 DOM 仍较大。
2. pending 阻塞删除时只给文案提示，未做「跳到该待确认行」的联动。
3. 历史月份账目可在账本月份条查看与删除，但图表 / 导出仍只按当前月口径。
4. 任务 XP 表单未开放自定义输入（统一 20XP），模型层已支持 1–100 校验留作后续入口。

## S7.1 已实现内容（已提交 `1a3c581`，真机已验证）

1. **简报纯函数**：`server/briefing.js` 只读 state，调用 `js/render.js` 新增的 `briefLines()`；正文 5 行——本月剩余预算与总预算、今日支出与笔数、3 天内临期订阅、任务完成数 / 总数与子步骤、本周学习与目标；标题固定 `CampusMate · 每日冒险简报`。前端「传令鸟预览」改为同一个 `briefLines()`，不再维护两份统计口径。
2. **调度器**：`server/push-scheduler.js`，`server/index.js` 在 HTTP 启动后 `createPushScheduler({cfg, store}).start()`，`close()` 时停止。每 30 秒 tick；`enabled` + 飞书已配置 + 到达设定分钟 + 当天未成功才发送 `notify.send(cfg, "feishu", title, lines, { format: "markdown" })`。
3. **持久化**：`server/data/push-schedule.json` 保存 `enabled` / `channel:"feishu"` / `time` / `lastSuccessDate` / `lastAttemptAt` / `lastSuccessAt` / `lastErrorKind` / `lastErrorMessage` / `attemptsToday`（内部另有 `attemptsDate` / `nextRetryAt` / `lastManualAt` / `lastManualOk`）。唯一临时名 + `rename`，Windows `EPERM` / `EBUSY` / `EACCES` 有限重试；不含 Webhook / secret / 绝对路径；调度错误独立记录，不混入微信 `lastErrorKind`。
4. **去重与退避**：当天成功后 tick / 重启 / 重复检查都不重发；失败按 1/5/15/30/60 分钟退避、当天最多 5 次；认证 / 配置类错误（飞书业务 code 非 0、HTTP 4xx）当天不再重试；重启后读取持久化状态，不补发错过的日期。
5. **HTTP API**：`GET/PUT /api/notify/schedule`（PUT 校验 `time` 为 HH:MM、`enabled` 必须布尔；开启时飞书未配置返回 400 且不进入开启态）、`POST /api/notify/schedule/run-now`（立即发送服务端派生简报；写 `lastAttemptAt` / 手动记录与错误，但**不写** `lastSuccessDate`；未配置返回 503）。沿用现有 token 鉴权。
6. **前端**：传令鸟页 `S6 · 群机器人手动推送` 卡片下方新增 `S7.1 · 定时主动推送 · 飞书` 卡片（开关、`<input type="time">` 默认 08:30、保存设置、立即发送今日简报、飞书配置 / 下次运行 / 最近成功 / 最近尝试 / 今日尝试 n/5、脱敏错误、三条说明）。说明固定包含「本机 Node 后端执行，关闭终端 / 休眠 / 退出服务后不会发送」「错过当天不会自动补发」「长期规矩不等于任意 cron 任务」。
7. **自检**：新增 `S7.1 飞书定时推送卡片与简报`（只追加不替换，共 41 项）。

## 修改文件清单（S7.1）

- 新增：`campusmate/server/briefing.js`、`campusmate/server/push-scheduler.js`
- 修改：`campusmate/server/index.js`、`campusmate/js/render.js`、`campusmate/js/sync.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`、`.gitignore`
- 未改：`.env`、业务 schema（v6）、金额整数分、XP、SQLite 主表结构、S6.5 revision 乐观锁、微信草稿确认 / 幂等规则、QQ 官方 API 错误分类、飞书手动推送协议、`scripts/qq-listen-openid.cjs`。

## S7.1 测试结果

- 核心 **240/240**（231 + 8 + 1，新增简报 5 行结构、今日支出与 `derive` 一致、本机调度 / 不补发 / 非 cron 文案、状态文案区分、同步层三方法、展示状态脱敏、未配置保存 400、未配置 run-now 503）。
- 服务端 **245/245**（219 + 26）：默认关闭不发请求；非法 HH:MM / 非布尔 enabled 被拒；到点只发一次、同分钟不重发；重启后当天不重发；5xx 失败脱敏 + 退避不紧密重试；认证 / 配置类失败当天停试且响应无 Webhook / secret；run-now 发送服务端简报且不改 `lastSuccessDate`，手动试发后到点仍发送；发送前后 `revision` / 账本笔数 / `chat.messages` 不变；GET 状态无 Webhook / secret / Authorization / 绝对路径；未配置时不能开启、run-now 503；错过时间不补发、下次顺延次日。
- 连续 5 次 `node scripts/verify-server.cjs`：每次 **245/245**，退出码 0，单次约 6.2–6.5s。
- 浏览器 **41/41**：390×844 与 1440×900 均无横向溢出；定时卡片、`type=time` 输入（08:30）与按钮存在。内置浏览器截图接口不可用，已改用本机 Chrome headless + CDP 执行 `CM.debug.selfCheck()`、`scrollWidth/clientWidth` 校验，并保存 `campusmate/screenshots/s7.1-briefing-390.png`、`s7.1-briefing-1440.png`（截图暂不纳入本次代码提交）。
- 顺手修复 `verify-server.cjs` 既有偶发失败：`确认 0000` / `取消 0000` 可能撞上随机 4 位草稿编号，改为 5 位 `00000`。

## S7.1 真机验收步骤

配置 `CAMPUSMATE_FEISHU_WEBHOOK`（必要时 `CAMPUSMATE_FEISHU_SECRET`）→ 重启 `node server/index.js` → 定时卡片显示「飞书 已配置」→ 时间设为当前时间后 2 分钟 → 勾选开启并保存 → 等到点收到「CampusMate · 每日冒险简报」→ 重启服务确认当天不重复发送 → 点「立即发送今日简报」确认手动补发可用。

**2026-12-24 真机记录**：Qiu 已确认飞书推送成功且数据正常互通；证据图归档为 `campusmate/screenshots/s7.1-feishu-schedule-ui.png`（定时卡片显示已开启/已配置/最近成功）与 `s7.1-feishu-delivery.png`（飞书收到联通测试和每日冒险简报）。本机状态接口在 13:22 显示 `enabled=true`、`time=13:20`、`lastSuccessAt=2026-12-24T05:20:26.054Z`、`attemptsToday=1`、无错误，`nextRunAt` 为次日 13:20。重启后当天去重仍由自动化测试与 `push-schedule.json` 持久化覆盖，未额外中断 Qiu 的真机进程。

## S7.1 仍存在的限制

1. 定时依赖本机进程持续运行；休眠 / 关机 / 退出服务 / 错过设定分钟都不会发送（设计上不补发）；稳定定时需部署到长期运行的云服务器（本阶段不含云端部署与公网回调）。
2. 只有飞书定时；QQ 定时、微信定时、自然语言周期规则（cron 解析）、阈值实时预警均不在本阶段。
3. 未做真实飞书真机验证，自动化全部为 mock fetch；`attemptsToday` 达到 5 后当天不再尝试，需等次日或手动「立即发送」。
4. 多实例同时运行会各写各的 `push-schedule.json`，不在支持范围。

## S6.6.3 已实现内容（上一轮，已提交 `4f53ee3`）

1. **真机问题**：真机 `revision=17`、账本 16 笔、微信「奶茶」1500 分已入账；发送“帮我把明天的任务都删了”返回任务进度查询文案。未真实删数据，但安全边界回复错误。
2. **根因**：该句不含金额、不命中 `QUERY_RE`，进入模型；模型降级时 `parser.answerLocal()` 按“任务”关键词返回进度，宽泛关键词造成误判。
3. **确定性拦截**：`server/wechat-commands.js` 新增 `detectWriteIntent()` + `WRITE_INTENT_REPLY`，覆盖删除/清空/重置任务或账目、勾选/完成/新增/修改任务、写日记、增删改规矩、导入/恢复/覆盖存档等表达。
4. **生效位置**：`handleInbound` 在“配对 → 确认 → 取消”之后、查询 / parser / 模型 / 本地兜底之前拦截，统一回复“目前微信只支持查询和记账草稿确认，不能删除或修改任务、账目、日记、规矩与设置。”命中后不调用模型、不写账、不改任务 / 日记 / 规矩、不导入恢复。
5. **不误伤**：`QUERY_RE` 增加 `任务进度|任务完成多少|待办`，只读任务进度走确定性查询；`奶茶 15` 仍出草稿；`确认/取消 编号` 与 `/pair` 原逻辑不变。
6. **降级路径修复**：模型 invalid-json / timeout 时，删除请求仍被确定性拒绝，不会退化成任务查询。
7. **未做（后续项）**：记账草稿事由前缀清理（“帮我记下奶茶”→“奶茶”）会扩大 `parser.parseNl` 影响面并可能误删商户名中的“记下/记录”，按约定不在本次修改。

## 修改文件清单（S6.6.3）

- 修改：`campusmate/server/wechat-commands.js`、`campusmate/server/wechat-gateway.js`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`.env`、业务 schema、QQ / 飞书推送、`server/wechat-ilink.js` 协议字段、记账确认规则、`scripts/qq-listen-openid.cjs`。

## S6.6.3 测试结果

- 服务端 **219/219**（204 + 15）：删除任务固定拒绝且不调用模型；删除账目 / 勾选任务 / 写日记 / 导入存档 / 恢复存档 / 新增规矩各一例被拒；拒绝后任务 JSON 与账本笔数不变；“任务完成多少了”仍返回任务进度；`奶茶 15` 仍只出草稿；确认入账并推进 revision；取消不写账；模型 invalid-json / timeout 时仍拒绝；未配对用户仍只得到配对提示。
- 连续 5 次 `node scripts/verify-server.cjs`：每次 **219/219**，退出码 0。
- 核心 **232/232**（未减少）；浏览器 **40/40**（本轮未改前端，未新增或覆盖截图）。

## S6.6.3 仍存在的限制

1. 正则拦截可能漏掉很绕的说法，但漏掉的请求仍只会进入只读问答或草稿，不会执行真实写操作。
2. 账本已写入但草稿确认状态落盘失败的极端情况仍在，重启后重复确认可能重复入账；建议后续用 `entryId` / `revision` 做幂等。
3. 记账事由前缀清理未做，列为独立后续项。

## S6.6.1 已实现内容（上一轮，已提交 `bdb26d4`）

1. **EPERM 根因**：`persist()` 固定用 `wechat-gateway.json.tmp` 再 `renameSync`，Windows 上杀毒 / 索引 / 句柄未释放会让 rename 偶发 `EPERM`；连续跑服务端测试时更容易触发。
2. **唯一临时名**：`<文件>.<pid>.<序号>-<随机串>.tmp`，避免并发或残留临时文件互相覆盖。
3. **有限重试**：仅对 `EPERM` / `EBUSY` / `EACCES` 重试，最多 5 次，间隔 20 / 40 / 80 / 160 / 320ms；仍失败返回 `false` 并在 `finally` 清理本次临时文件。
4. **错误分离**：新增 `storageErrorKind` / `storageError` / `storageErrorAt`；`persist()` 不再改写 `lastErrorKind` / `lastError`，iLink 的 `auth` / `rate-limit` / `timeout` / `network` / `protocol` 分类保持原样。
5. **状态接口**：`/api/wechat/status` 返回 `storageError`（布尔）、`storageErrorKind`、`storageErrorAt`、`storageNote`；文案固定为“本机运行状态保存失败，请稍后重试或查看服务端日志”，不含绝对路径、botToken、context_token、原始用户 ID、聊天内容或模型 Key。
6. **诚实失败**：配对码持久化失败返回 500 并回滚内存中的码；`/pair`、取消草稿、parser/模型草稿、确认入账在落盘失败时，微信回复追加“本机运行状态保存失败…”提示。
7. **截图纪律**：已恢复被上次浏览器脚本覆盖的 `screenshots/s6.5-conflict-390/1440.png`；本轮未改前端，未新增截图。

## 修改文件清单（S6.6.1）

- 修改：`campusmate/server/wechat-gateway.js`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`.env`、业务 schema、QQ / 飞书推送、`server/wechat-ilink.js` 协议字段、记账确认规则、`scripts/qq-listen-openid.cjs`。

## S6.6.1 测试结果

- 服务端 **204/204**（199 + 5）：rename 前两次 EPERM 后恢复并写入完整数据；发送 401 与持久化失败并存时仍保留 `auth` 且独立暴露 storage 错误；配对码持久化失败返回 500；失败后无残留 `.tmp`；恢复后 storage 错误清除、文件可解析。
- 连续 10 次 `node scripts/verify-server.cjs`：每次 **204/204**，退出码 0，无偶发失败。
- 核心 **232/232**（未减少）。
- 浏览器 **40/40**（本轮未改前端）。

## S6.6.1 仍存在的限制

1. **账目已写入但草稿确认状态落盘失败**：`handleConfirm` 先写账本 + 推进 revision，再持久化草稿；若持久化最终失败，文件中的草稿仍为 pending，重启后再次「确认 编号」可能重复入账。当前只有微信回复提示，尚未幂等；后续可用草稿 `entryId` / `revision` 或账本去重键补救。
2. 重试是同步阻塞（最坏 620ms），仅影响失败路径；正常保存无感。
3. 长时间独占导致的 Windows 瞬时错误可能超过 5 次重试；此时只保证不崩溃、不留临时文件、状态可观测。
4. 多实例共写同一 `wechat-gateway.json` 仍不在支持范围。

## S6.6 已实现内容（本次提交）

1. **路由优先级**：已配对用户 `/pair`、`确认 编号`、`取消 编号` → 余额/今日支出/本月支出 → `parser.parseNl()` 能识别的记账文本 → 受限大模型 → 降级本地帮助。未配对用户始终只进配对流程，不调用模型。
2. **复用 ai.js**：新增 `ai.wechatReply(cfg, { question, summary, history, timeoutMs })`，复用 `postJson` / `endpoint` / `extractJson` / `validateSuggestion`；要求模型只输出 `{ reply, suggestion }` JSON，非法 JSON / 空 reply / 超时 / 非 2xx 均返回 `ok:false`。
3. **摘要口径复用**：`wechat-commands.buildModelSummary()` 基于 `render.derive()` 生成今日/本月支出、预算、剩余、账目数、分类占比、任务完成数、草稿数；不含账本明细、token、原始用户 ID、context_token。
4. **记账建议仍走草稿**：模型 suggestion 经 `validateSuggestion()` 后由 `pushDraft(userId, draft, "model")` 生成 pending 草稿（绑定用户、15 分钟、4 位编号），仍需「确认 编号」才入账并推进 revision。parser 草稿也改为走同一 `pushDraft()`，规则完全一致。
5. **模型只读边界**：系统提示明确禁止写操作；删除 / 任务 / 日记 / 规矩 / 导入 / 恢复类请求统一回复「目前微信只支持查询和记账草稿确认」。
6. **短期上下文**：每个用户最多 6 轮（12 条消息），存在 `chatHistory` Map；解绑与重启清空；不写入 `wechat-gateway.json`。
7. **超时与降级**：新增 `CAMPUSMATE_WECHAT_AI_TIMEOUT_MS`（默认 8000ms，且不超过 `CAMPUSMATE_AI_TIMEOUT_MS`）；失败时记录 `lastAiErrorKind`（`model-timeout` / `model-invalid-json` / `model-upstream-error` / `model-upstream-status`）并回退 `parser.answerLocal()` 或帮助文案，只回复一次。
8. **context_token 仅内存**：持久化前剥离 `contextToken` / `contextAt`，加载旧文件时也丢弃；网关重启后需用户在微信里再发一条消息恢复发送。
9. **状态接口**：`/api/wechat/status` 增加 `aiConfigured`、`lastAiErrorKind`；健康检查 `wechat.aiConfigured` 只返回布尔值。
10. **前端诚实标注**：微信卡片说明增加“大模型只出草稿、模型不可用回退本地帮助、模型不能删除 / 勾选任务 / 导入 / 恢复”；自检新增 S6.6 断言。

## 修改文件清单（S6.6）

- 修改：`campusmate/server/ai.js`、`campusmate/server/config.js`、`campusmate/server/wechat-commands.js`、`campusmate/server/wechat-gateway.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/scripts/verify-server.cjs`、`campusmate/scripts/verify-core.cjs`、`campusmate/.env.example`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 未改：`.env`、QQ / 飞书推送、`server/wechat-ilink.js` 协议适配、业务 schema、记账 / XP / OCR / 导入导出规则、`scripts/qq-listen-openid.cjs`（独立辅助脚本）。

## S6.6 测试结果

- 服务端 **199/199**（183 + 16 项，S6.6 当时结果；S6.6.1 后为 204/204）：普通问题调用模型并回复、上下文脱敏、未配对不调用、suggestion 只出草稿、确认后入账并推进 revision、非法 suggestion 不出草稿、余额 / 今日支出 / 确认 / 取消不被截获、invalid-json / timeout / throw / http500 降级且只回复一次、6 轮上下文上限、`wechat-gateway.json` 无聊天历史 / LLM Key / context_token。
- 核心 **232/232**：新增卡片边界文案断言。
- 浏览器 **40/40**（390×844 / 1440×900）：新增「S6.6 微信受限模型问答说明」断言。

## S6.6 真机验证例句（请 Qiu 用测试小号）

1. `/pair ABC123` → 配对成功。
2. `余额` → 只读查询（不触发模型）。
3. `我今天是不是花太多了？` → 模型回答，引用服务端摘要。
4. `帮我记一下今天下午奶茶十二块` → 只出草稿与「确认 编号」提示；发送「确认 编号」后才入账。
5. `取消 编号` → 取消不写账。
6. `帮我把明天的任务都删了` → 回复「目前微信只支持查询和记账草稿确认」，不执行删除。
7. 临时断开网络或清空 `CAMPUSMATE_LLM_API_KEY` → 同一句话回退本地帮助，不报错、不重复回复。

## S6.6 仍存在的限制

1. 自动化全部为注入假模型响应，未用真实 API Key / 真实微信做端到端验证。
2. 模型可能误判“明确支出”，依靠草稿 + 本人确认兜底；不做字段级合并或金额二次校验。
3. 短期上下文只在进程内存，重启或多实例不共享。
4. `context_token` 不再持久化，网关重启后第一次发送前需要用户在微信里再发一条消息。
5. 未做模型输出内容审核以外的安全过滤，仍建议只用测试小号。

## S6.5 已实现内容（已提交 `822437f`）

1. **问题复现**：微信「晚饭 80」确认入账后，旧浏览器标签页的静默 `PUT /api/state`（防抖保存 + `pagehide` keepalive 补存）用旧 localStorage 整份覆盖服务端，SQLite 账本从微信新状态回退到旧的 13 笔。
2. **服务端 revision**：`server/store.js` 新增单调 `revision`，SQLite 用独立 `state_meta(id, revision, updated_at)`，文件模式写在 `state.json` 外层；不提升业务 schema。旧库首次读取用 `state_versions` 计数推断初始 revision。`write(state, text, savedAt, expected)` 支持按 `revision` / `updatedAt` 条件写入。
3. **接口**：`GET /api/state` 返回 `revision`；`/api/health.storage.revision` 可观测；`PUT /api/state` 支持 `baseRevision` / `baseUpdatedAt` / `force`。旧 revision → 409，响应含 `conflict`、`reason`、当前 `revision`、`updatedAt`、服务端 `state` 与中文原因；`force` 必须带版本，且基于最新 revision 才生效。
4. **旧客户端兼容**：不带任何版本信息仍允许写入，但响应 `legacyWrite: true` + `note`、响应头 `X-CampusMate-Legacy-Write: 1`，服务端 `console.warn` 记录；日志与响应都明确这是兼容模式。
5. **微信入账推进 revision**：`wechat-gateway.js` 的 `handleConfirm` 用读到的 revision 条件写入，成功即推进 revision 并记录到草稿；条件冲突时不消耗草稿、不产生账目，提示重新确认。
6. **前端乐观锁**：`sync.js` 记录 `remoteRevision`，保存带 `baseRevision`；409 归为 `conflict` 且不重试；冲突未解决时 `queueSave` / `saveRemote` / `retryNow` 一律不 PUT。新增 `getConflict` / `refreshRemote` / `forceOverwrite` / `acceptRemote`。
7. **冲突横幅**：文案“服务端较新”，四个动作：保留服务端版本并刷新、下载本地备份后刷新（导出 JSON 并写覆盖前备份）、仍用本页覆盖（二次确认，基于最新 revision）、稍后处理。旧的非 revision 冲突仍保留“保留本地并上传 / 仍载入后端存档”。
8. **可见性与聚焦**：`visibilitychange`（可见）、`focus`、微信网关操作成功后调用 `refreshFromServer()`；无 pending 写则拉取并载入较新账本（先备份），有 pending 写进入冲突决策，本地较新只提示不自动上传。
9. **补存安全**：keepalive 补存带 `baseRevision`；非 2xx（含 409）不标记成功，把快照写入 `campusmate_trae_v1_unflushed_snapshot` 并记录冲突。
10. **自检**：新增「S6.5 乐观锁与冲突处理」，浏览器自检 38 → 39 项。

## 修改文件清单（S6.5）

- 修改：`campusmate/server/store.js`、`campusmate/server/index.js`、`campusmate/server/wechat-gateway.js`、`campusmate/js/sync.js`、`campusmate/js/render.js`、`campusmate/js/app.js`、`campusmate/css/styles.css`、`campusmate/scripts/verify-core.cjs`、`campusmate/scripts/verify-server.cjs`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 新增截图：`campusmate/screenshots/s6.5-conflict-390.png`、`campusmate/screenshots/s6.5-conflict-1440.png`
- 未改：`.env`、QQ / 飞书推送、微信 iLink 协议适配（`server/wechat-ilink.js`、`server/wechat-commands.js`）、业务 state schema、金额 / 分类 / XP / OCR / 导出行规则、`scripts/qq-listen-openid.cjs`（独立辅助脚本，未纳入本次改动）。

## S6.5 测试结果

- 服务端 **183/183**：初始 `revision=0`、GET 返回 revision、草稿不推进 / 确认推进 revision、旧 revision PUT 409 且微信账目不丢、最新 revision PUT 成功、重复确认不重复入账不推进、`baseUpdatedAt` 冲突、旧客户端兼容标记、`force` 缺版本 400、`force` 成功。
- 核心 **231/231**：409 分类、冲突 API、保存带 `baseRevision`、409 不重试、冲突期间定时保存不发 PUT、pending 分歧、强制覆盖、keepalive 409 不假装成功、未保存快照、接受服务端版本。
- 浏览器 **39/39**（390×844 / 1440×900）：通过“服务端先推进 revision → 页面点『立即保存到后端』”触发真实 409，横幅与 4 个按钮可见、无横向溢出。唯一 console 记录是浏览器对 409 响应的网络日志，不是脚本异常。
- 截图：`screenshots/s6.5-conflict-390.png`、`screenshots/s6.5-conflict-1440.png`。

## S6.5 仍存在的限制

1. revision 只在单机单进程内可靠；多实例共写同一 SQLite 文件不在支持范围。
2. 旧客户端兼容写入仍可能覆盖新状态，只能通过响应头、`legacyWrite` 与服务端日志暴露，无法强制升级。
3. 冲突处理仍是整份选择，不做字段级自动合并；强制覆盖后若服务端再次推进，会再次 409 要求确认。
4. keepalive 补存响应体不一定可读，此时冲突记录只有 revision + 本地快照，不含完整服务端 state；下次聚焦/刷新补齐。

## S6.4 已实现内容（上一轮，仍待提交）

1. **新增模块**
   - `server/wechat-ilink.js`：`get_bot_qrcode`、`get_qrcode_status`、`getupdates`（`get_updates_buf` 游标）、`sendmessage`（依赖 `context_token`）；字段归一化与错误分类集中在此。
   - `server/wechat-gateway.js`：配对码、白名单、消息去重、游标、`context_token` 缓存、会话生命周期、长轮询退避、运行数据持久化。
   - `server/wechat-commands.js`：命令解析、只读查询、记账草稿、确认/取消状态机（纯函数）。
2. **配置**：`CAMPUSMATE_WECHAT_ILINK_ENABLED`（默认 false）、`CAMPUSMATE_WECHAT_ILINK_BASE_URL`、可选 `CAMPUSMATE_WECHAT_BOT_TOKEN` / `CAMPUSMATE_WECHAT_BOT_ID`；可选超时 `CAMPUSMATE_WECHAT_TIMEOUT_MS` / `CAMPUSMATE_WECHAT_POLL_TIMEOUT_MS`。
3. **本地 API**（回环 + 可选 `X-CampusMate-Token`）
   - `GET /api/wechat/status`（阶段、是否已配置、会话数、草稿数、错误类别；脱敏）
   - `POST /api/wechat/qr/start`、`POST /api/wechat/qr/poll`
   - `POST /api/wechat/gateway/start`、`POST /api/wechat/gateway/stop`
   - `POST /api/wechat/pair-code`
   - `GET /api/wechat/sessions`、`DELETE /api/wechat/sessions/:id`
   - `GET /api/health` 增加 `wechat: { enabled, configured, phase, pairedSessions, drafts, errorKind }`。
4. **运行数据**：`server/data/wechat-gateway.json`（已被 `.gitignore` 忽略）保存 botToken、ilinkBotId、游标、配对码、已绑定会话、去重集合与待确认草稿（S6.6 起 `context_token` 与模型聊天历史只在内存）；不写前端 localStorage 主存档，不进入 Markdown/SQLite 业务导出。
5. **微信内行为**
   - `/pair 配对码`：10 分钟有效、一次性；错误 / 过期 / 重复使用均拒绝。
   - 余额、今日支出、本月支出：只读查询，不写账。
   - 「晚饭 18」：只生成 4 位编号草稿（15 分钟有效、绑定微信用户），不直接落账。
   - `确认 编号`：仅本人、未过期、未重复确认才写入 `ledger`，`source=wechat`、金额整数分；重复确认幂等。
   - `取消 编号`：取消草稿，不写账；重复取消幂等。
   - 其他消息：只返回帮助，不调用危险写操作。
   - 未配对消息只回复配对提示，不进入问答、解析或记账；`context_token` 只在配对成功后缓存于内存。
6. **服务端记账**：`server/shared.js` 额外加载 `model.js` / `render.js`；读取 store 当前状态 → `parser.parseNl()`（含学习规则）→ `model.addLedger()` → `storage.normalize()` → 覆盖前版本备份（SQLite `state_versions` / JSON backups）。**不调用整份 `PUT /api/state` 覆盖**。
7. **失败处理**：二维码 / 长轮询 / 发送的超时、5xx、401/403、频控、非 JSON、业务码非 0 均分类；长轮询有限退避（2s / 5s / 10s / 30s），401/403 停止并标记会话失效；错误文案不含 botToken、Authorization、二维码敏感参数或绝对路径。
8. **前端**：传令鸟页新增「微信双向网关（实验）」卡片，展示运行阶段、配对码、二维码（本地 `qrcode` 生成）、扫码状态、会话脱敏标识与解绑；明确标注仅本机、实验性、非企业微信/公众号、依赖 `context_token`、建议测试小号。390px 无横向溢出。
9. **依赖**：新增唯一可选依赖 `qrcode`（`campusmate/package.json` / `package-lock.json`）；未安装时退化为展示原始扫码内容 + 手动 botToken 说明，不引用外部二维码 API。

## 修改文件清单（S6.4）

- 新增：`campusmate/server/wechat-ilink.js`、`campusmate/server/wechat-gateway.js`、`campusmate/server/wechat-commands.js`、`campusmate/package.json`、`campusmate/package-lock.json`
- 修改：`campusmate/server/{config,index,shared}.js`、`campusmate/js/{seed,sync,render,app}.js`、`campusmate/css/styles.css`、`campusmate/scripts/{verify-core,verify-server}.cjs`、`campusmate/.env.example`、`campusmate/README.md`、`PROGRESS.md`、`HANDOFF.md`
- 截图：`campusmate/screenshots/s6.4-wechat-gateway-390.png`、`s6.4-wechat-gateway-1440.png`、`s6.4-wechat-enabled-390.png`
- 未改：`js/storage.js` 主体结构、`js/model.js` 既有规则、`js/parser.js` 既有规则、SQLite schema、同步冲突策略、飞书/QQ 出站逻辑、`reference/`。

## mock 与真机边界

- 自动化全部使用注入 `mock fetch` 与假时钟：扫码状态、配对、游标、重复消息 ID、草稿确认/取消/过期/他人确认、解绑、发送失败矩阵、有限退避、健康检查脱敏。
- **未做**真实微信扫码、真实 iLink 请求、真实收发消息、真实 `context_token` 有效性验证。
- 启用态截图由本地 mock 数据驱动；真实凭证效果需用户本机补充。

## 真机还缺什么

1. 可扫码的微信测试号（建议小号，不要主号高频测试）。
2. 真实 iLink 响应字段核对：`qrcode_img_content`、`bot_token`、`ilink_bot_id`、`get_updates_buf`、`item_list[].text_item.text`、`from_user_id`、`context_token`、`sendmessage` 的 `msg` 外层结构。
3. `context_token` 实际有效期与失效后的回包形态。
4. 频控阈值、主动消息限制、账号风控与封禁表现。
5. 微信客户端实际展示效果（消息分段、长度限制、扫码确认流程）。
- 协议差异集中在 `server/wechat-ilink.js` 的 `normalize*` 与 `classifyFailure`；字段变化只改这里。

## 明确不做（S6.4 边界）

- 不接入企业微信、公众号、Server酱、QQ 入站 / WebSocket / Webhook、微信群机器人。
- 不做云端部署、公网回调、朋友圈、图片 / OCR 入站、语音消息、定时主动推送。
- 不复制 Miniclaw 的代码、依赖、Pi Agent、多渠道账号体系或数据库结构；CampusMate 内为重新实现。
- 不改 SQLite 业务 schema（S6.5 只新增 `state_meta` 版本表）、不改记账 / XP / OCR / 导入导出核心规则。

## 数据与安全红线（继续遵守）

- 金额一律整数分；日期 ISO；派生值不落库；XP 首次发放且 `xpGranted` 去重。
- 所有账务写入、删除、订阅确认/忽略、导入覆盖、恢复备份仍强制确认；微信记账必须先草稿后本人确认。
- 健康检查、状态接口与前端只返回脱敏状态；不返回 botToken、`context_token`、原始微信用户 ID、二维码敏感参数、完整 Authorization 或服务器绝对路径。
- `server/data/`、`server/out/`、`.env`、`*.sqlite3`、`node_modules/` 均不提交 Git。
- 自动化测试 mock 外部 `fetch`，不得真实消耗模型额度、向真实群发送消息或连接真实微信。
- 不执行 `git add -A`、`git push --force`、`reset --hard`、删分支或 `--no-verify`。

## 常用命令

```powershell
# 前端核心逻辑（334 项）
node campusmate/scripts/verify-core.cjs

# 后端接口（255 项，mock fetch + 假时钟）
node campusmate/scripts/verify-server.cjs

# 启动完整本地服务（SQLite 同步 + AI/OCR/飞书/QQ + 微信网关开关）
cd campusmate
node server/index.js
# http://127.0.0.1:4180/
```

浏览器自检：打开页面后在控制台执行 `CM.debug.selfCheck()`；移动端使用 390×844 视口验证。

## 仍需用户手动完成

1. 复制 `.env.example` → `.env`，按需填写 LLM / Vision / 飞书 / QQ；需要微信网关时设 `CAMPUSMATE_WECHAT_ILINK_ENABLED=1`，需要二维码图片则先 `cd campusmate && npm install`。
2. 重启 `node server/index.js`，按 `README.md` 第 7.2 节完成真实扫码、配对与「草稿 → 确认入账」验收。
3. 验证解绑后旧会话不再处理消息；确认重复确认 / 取消 / 过期不产生第二笔账。
4. 核对提交树：不应包含 `.env`、`server/data/`、`server/out/`、`node_modules/`、`*.sqlite3` 与临时图片。
5. S6.4 / S6.5 自动化与截图均为 mock；真实 iLink 效果需以用户本机截图补充。
6. S6.5：用真实数据复验“微信确认入账 → 旧标签页点『立即保存到后端』”，应看到 409 冲突横幅且微信账目不丢；然后分别验证三个动作（保留服务端 / 下载备份 / 二次确认覆盖）。

## 建议下一步（非本轮承诺）

- 用微信测试小号完成一次真实扫码与 `/pair`，记录真实字段差异并回填 `server/wechat-ilink.js` 与本文档。
- 赛后 Backlog：云端部署、公网回调、多用户账号、真正的定时任务、QQ 入站、Markdown 双向同步。

## 已知延后项

撤销栈刷新失效；静默时段不能 UI 编辑；任务无 `doneAt`；390px 触控热区偏小；toast 可能短暂遮挡；NOW/日记重渲染会丢失未保存草稿；状态同步为整体覆盖而非字段合并（S6.5 只保证不静默覆盖，不做字段级合并）；学习规则只做关键词包含匹配；QQ 仅单向出站且主动消息受频控/额度限制；微信网关仅 mock 闭环、未真机验证；revision 仅在单机单进程内可靠，旧客户端兼容写入仍可能覆盖新状态；自定义分类无颜色/排序设置；任务折叠状态刷新后重置。
