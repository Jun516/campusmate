# CampusMate 校园管家

像素掌机 RPG 风的大学生活助手：记账、预算、任务、日记、订阅提醒、每日简报和消息推送。前端为零构建原生 HTML/CSS/JS，可纯静态运行；可选 Node 后端提供 SQLite 同步、模型代理、飞书 / QQ 推送、微信实验网关与定时巡检。

- 在线体验形态：静态页面 + 浏览器 localStorage，无需安装后端。
- 完整形态：本机 Node 服务 + SQLite / JSON 存储 + 可选第三方集成。
- 安全边界：单用户、本机优先；密钥只保存在服务端 `.env`，不进入前端存档和 Git。
- 重要写入均需确认：大模型、OCR 和微信消息只能生成草稿，确认后才会记账或改数据。

## 在线演示

TRAE 静态部署地址：<https://37rqxdtt508m927o99r.traesite.cn/>

在线版仅使用浏览器 localStorage，不提供服务端同步、真实推送、微信网关或网页写 `.env`；需要完整能力时请下载源码在本机运行。

## 快速开始

```bash
git clone https://github.com/Jun516/campusmate.git
cd campusmate/campusmate
npm install
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env
node server/index.js
```

打开 <http://127.0.0.1:4180/>。不配置 `.env` 也能启动，未配置的模型、推送和微信能力会自动降级。

只想看前端界面时，可以直接双击 `campusmate/index.html`，或运行：

```bash
cd campusmate
python -m http.server 4173
```

然后打开 <http://127.0.0.1:4173/>。

## 文档导航

完整说明位于 [`campusmate/README.md`](campusmate/README.md)：

- [快速开始、离线使用、手机访问与云服务器部署](campusmate/README.md)
- [环境变量与集成配置](campusmate/README.md)
- [数据存储、备份与同步冲突处理](campusmate/README.md)
- [飞书、QQ 与微信 iLink 配置](campusmate/README.md)
- [自动化测试与完整演示路径](campusmate/README.md)
- [已知限制与当前版本边界](campusmate/README.md)

常用配置也可以在启动服务后，通过网页「存档设置 → 集成配置」填写并保存；保存后需要重启 Node 进程生效。

## 离线与云部署简述

- 页面、本地记账、任务、日记、预算、导出和本地规则问答可离线使用。
- 云端大模型、飞书、QQ、微信 iLink 和定时推送需要网络或持续运行的 Node 进程。
- 当前服务默认只监听 `127.0.0.1`，不建议直接绑定 `0.0.0.0` 或开放公网端口。
- 云服务器常驻推荐使用 systemd 运行服务，并通过 SSH 端口转发访问；具体命令见完整 README 的「0.5 部署到云服务器长期运行」。

## 目录结构

```text
campusmate/
├─ index.html           # 掌机入口，支持纯静态打开
├─ js/ css/             # 前端脚本与像素风样式
├─ server/              # 可选 Node 后端、同步、推送、AI 与微信网关
├─ scripts/             # verify-core / verify-server 复验脚本
├─ screenshots/         # 阶段验收截图
├─ README.md            # 完整使用、配置、部署、测试与演示说明
└─ .env.example         # 配置模板，不含真实密钥
reference/d-version/    # D 版视觉与产品参考材料
PROGRESS.md             # 阶段进度与验收记录
HANDOFF.md              # 开发交接记录
```

## 本地验证

```bash
node campusmate/scripts/verify-core.cjs
node campusmate/scripts/verify-server.cjs
```

测试使用临时数据库和 mock 外部请求，不会访问真实模型、群机器人或微信服务。

## 开发说明

1. 每个阶段完成并独立复验后再提交 Git。
2. 显式添加本次改动文件，不使用 `git add -A` 混入运行数据。
3. 真实 `.env`、API Key、Webhook、SQLite、`server/data/`、微信运行状态和个人辅助脚本不提交。
4. `reference/` 中的外部原型仅作为视觉与产品参考，不是直接搬运的提交源码。
