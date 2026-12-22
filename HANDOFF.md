# 当前交接：S2 开工

> 每个新 TRAE 对话开始时，先完整阅读 `PROGRESS.md`、本文件和 `reference/d-version/README.md`。

## S1 验收结论

S1 已完成并通过人工复验：

- JS 语法检查通过。
- 390px 真实移动模拟下 `CM.debug.selfCheck()` 为 6/6 PASS。
- `scrollWidth=390`、`clientWidth=390`，无页面级横向溢出。
- 控制台无 error。
- 桌面、移动和自检截图已保存在 `campusmate/screenshots/`。

预览方式：

```powershell
cd C:\Users\28894\Desktop\trae\campusmate
python -m http.server 4173
```

访问 `http://127.0.0.1:4173/`；无模块、无 fetch、无 CDN，也可直接双击 `index.html`。

## S2 开始前必读代码

- `campusmate/js/storage.js`：状态结构、normalize、保存和备份。
- `campusmate/js/seed.js`：金额分、日期、seed 数据和枚举。
- `campusmate/js/render.js`：道具与任务页、状态页和确认区域渲染。
- `campusmate/js/app.js`：事件委托、弹窗、A/B/Y 和自然语言入口。

## 本轮只做 S2

1. 自然语言记账：解析后先展示可编辑确认卡，确认后写入 `finance.ledger`，取消不写入。
2. 手动记账和小票文本模拟：非法金额、空输入必须拦截；小票识别结果先进入确认卡，并保留“模拟识别”标识。
3. A/B 快捷记账：一键写入固定演示账单，并提供撤销上一笔。
4. Y 学习按钮：累计学习时长；学习 XP 按日去重或设置每日上限，不能无限连点刷 XP。
5. 任务与子步骤：
   - 支持勾选完成；
   - 支持按本地预设拆解子任务；
   - 使用 `xpGranted` 保证首次完成发放 XP；
   - 取消完成不扣回 XP，重新勾选不重复发放。
6. 新增账单、删除账单、完成任务后，流水、分类图、HP 余额、累计完成和 LV 必须同步刷新。
7. 扩展自检：XP 幂等、撤销回滚、非法金额拒绝写入、空输入拒绝写入、390px 无横向溢出。

## S2 不做

- S3 的三层记忆、每日摘要、长期规矩和统一确认偏好。
- S4 的传令鸟防打扰算法、消息落库、早报去重、订阅 pending 账单和完整导入导出。
- S5 的本地后端、真实 OCR、大模型和 Webhook。

## 数据红线

- 金额继续使用整数分，不回退为浮点元。
- 日期使用 ISO 字符串，剩余天数和预算指标运行时计算。
- 继续使用单 Key `campusmate_trae_v1_state`；若调整结构，必须提升 `schemaVersion` 并补迁移/归一化。
- 不提交 `.env`、真实 Webhook、API Key 或 `.trae-html-share-packages/`。

## 已知延后项

- 演示档位备份已有数据，但暂未提供“恢复旧档位”UI；可在 S4 导入导出阶段补。
- 损坏 JSON 回退后不恢复原皮肤和页签；原始 JSON 已备份。
- 390px 页签触控热区偏小，可在 S2 或最终移动端收口阶段优化。

## S2 完成后输出

文件树、修改文件、预览方式、实际自检结果、XP/撤销/非法输入验证步骤、截图、Session ID、Git 提交建议和 S3 交接，并更新 `PROGRESS.md`。
