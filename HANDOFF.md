# 当前交接：S1 开工

> 每个新 TRAE 对话开始时，先让 TRAE 完整阅读 `PROGRESS.md`、本文件和 `reference/d-version/README.md`。

## 上一轮完成情况

- 已确定 D 版像素掌机 RPG 风为最终视觉方向。
- 已建立参考材料目录和代码目录。
- TRAE 尚未生成项目代码，`campusmate/` 当前为空目录占位。

## 本轮只做 S1

在 `campusmate/` 内实现：

1. 居中的像素掌机外壳，不使用旧版左侧栏。
2. 顶部三个演示档位和猫猫 / 柴犬 / 猫头鹰三套皮肤。
3. 五个页签：状态页、道具与任务、冒险日记、传令鸟、存档设置。
4. 状态页包含宠物、HP、EXP、LV、累计完成、RPG 对话框、续费卷轴、支出图和 NOW 纸条的只读结构。
5. 底部自然语言输入框与 A/B/Y 按钮在 S1 只做按压反馈，不写入业务数据。
6. 使用 seed 数据渲染，刷新后皮肤和基础设置保留。
7. 使用独立 localStorage Key，建议为 `campusmate_trae_v1_state`，包含 `schemaVersion`。
8. 损坏 JSON 自动备份并回退默认数据，页面不能白屏。
9. 桌面端和 390px 移动端均不能出现页面级横向滚动。
10. 提供 `CM.debug.selfCheck()` 或等价自检入口，检查重复 ID、非法金额、NaN 和孤儿引用。

## S1 不做

记账写入、任务勾选、XP 发放、小票解析、聊天回复、规则判定、导入业务、订阅账单流、真实推送和后端。

## 参考文件

- 产品规则：`reference/d-version/campusmate-d-product-spec.html`
- 阶段思路：`reference/d-version/campusmate-d-execution-plan.html`
- 视觉与交互参考：`reference/d-version/campusmate-d-prototype.html`
- 桌面截图：`reference/d-version/screenshots/campusmate-d-desktop-overview.png`
- 移动截图：`reference/d-version/screenshots/campusmate-d-mobile-390.png`

参考 HTML 只用于理解效果，不要整份复制源码作为 TRAE 赛事提交实现。

## S1 完成后必须输出

1. 文件树和每个文件职责。
2. 本地预览命令或打开方式。
3. 实际自检结果，不能编造。
4. 桌面端和 390px 截图保存位置。
5. 修改过的文件列表。
6. 已知问题和 S2 入口。
7. 更新 `PROGRESS.md` 的 S1 状态、Session ID、验收结果和 Git 提交建议。

## 下一轮提示词位置

S1 验收通过后，再根据 `PROGRESS.md` 的 S2 范围开启新对话；不要在 S1 对话中一次性生成 S2–S5。
