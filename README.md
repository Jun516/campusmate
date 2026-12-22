# CampusMate TRAE 工作区

本目录用于 TRAE 创造力大赛期间的 CampusMate D 版开发。

## 目录说明

```text
trae/
├─ campusmate/             # TRAE 实际生成和迭代的项目代码
│  ├─ index.html           # 掌机入口（纯静态，双击 file:// 可运行）
│  ├─ js/ css/             # 前端脚本与像素风样式
│  ├─ server/              # 可选本地后端骨架（实验性，仅监听 127.0.0.1）
│  ├─ scripts/             # verify-core / verify-server 零依赖复验脚本
│  ├─ screenshots/         # 各阶段验收截图
│  └─ .env.example         # 本地后端配置占位符（不含真实密钥）
├─ reference/
│  └─ d-version/           # D 版像素掌机 RPG 风参考材料
│     ├─ campusmate-d-product-spec.html
│     ├─ campusmate-d-execution-plan.html
│     ├─ campusmate-d-prototype.html
│     └─ screenshots/
├─ PROGRESS.md             # 总进度、锁定决策、Session 与验收记录
├─ HANDOFF.md              # 当前阶段交接，每个新 TRAE 对话先读它
└─ .gitignore
```

## 参考材料用途

- `campusmate-d-product-spec.html`：产品功能、玩法、技术边界和模块说明。
- `campusmate-d-execution-plan.html`：五阶段拆分、提示词和验收思路。
- `campusmate-d-prototype.html`：可点击前端原型，只作为视觉、交互、字段和状态参考，不整份复制为 TRAE 提交代码。
- `screenshots/`：D 版桌面端和 390px 移动端参考截图。

## 开发规则

1. 每个阶段在独立 TRAE 对话中顺序执行，不并行修改同一工作区。
2. 每个阶段完成并验收后再进行 Git 提交。
3. 新对话开始前先让 TRAE 阅读 `PROGRESS.md` 和 `HANDOFF.md`。
4. 真实 API Key、`.env`、Webhook 地址不得提交到 Git。
5. 外部原型不是 TRAE 赛事期间生成的提交源码；TRAE 生成代码应在赛事会话中从 0 到 1 实现，并保留 Session ID、截图和修改记录。
