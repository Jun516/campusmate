# D 版参考材料说明

本目录保存 CampusMate D 版像素掌机 RPG 风的设计与验收参考。

| 整理后的文件 | 原始文件 | 用途 |
|---|---|---|
| `campusmate-d-product-spec.html` | 校园管家 CampusMate（D 版像素掌机定稿）— 功能、玩法、技术栈与模块配置方案.html | 产品功能、玩法、技术边界、模块和来源说明 |
| `campusmate-d-execution-plan.html` | 校园管家 CampusMate — TRAE 0→1 落地执行方案（D 版像素掌机 RPG 风）.html | 五阶段拆分、提示词、截图和提交清单 |
| `campusmate-d-prototype.html` | 校园管家 CampusMate · D版 像素掌机RPG风.html | 可点击原型，作为视觉、布局、文案、交互状态参考 |
| `screenshots/campusmate-d-desktop-overview.png` | 本地渲染的桌面端截图 | 桌面视觉参考 |
| `screenshots/campusmate-d-mobile-390.png` | 本地移动模拟渲染截图 | 390px 布局参考 |

## 使用边界

- 可以参考页面结构、配色、组件状态、字段命名思路和验收标准。
- 不建议将原型 HTML/CSS/JS 整份复制给 TRAE 作为赛事期间从 0 到 1 的提交代码。
- TRAE 生成代码应在赛事会话中完成，并保留 Session ID、开发截图、修改记录和可运行版本。
- 原型中的金额单位为元、订阅剩余天数为 `daysLeft`、XP 为直接累计字段；TRAE 实现按 `PROGRESS.md` 中锁定的整数分、动态日期和 XP 防重规则调整。
