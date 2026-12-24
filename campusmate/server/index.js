#!/usr/bin/env node
"use strict";

/*
 * CampusMate S7.1 本地完整集成后端（零依赖，只监听 127.0.0.1）。
 *
 * 能力：
 * - 静态托管前端（纯静态 file:// 方式仍然可用，后端只是增强）
 * - GET /api/state / PUT /api/state：SQLite（或 JSON 文件）单用户状态持久化 + 覆盖前备份
 * - POST /api/ai/chat：OpenAI 兼容大模型代理，失败自动标记 fallback
 * - POST /api/ai/receipt-ocr：视觉模型小票 OCR，只返回待确认草稿
 * - POST /api/notify/test、POST /api/notify/briefing：飞书 / QQ 官方机器人单向手动推送
 * - GET/PUT /api/notify/schedule、POST /api/notify/schedule/run-now：飞书每日定时简报（本机调度）
 * - S5 保留：POST /api/export/markdown、POST /api/export/sqlite、POST /api/webhook/experimental
 *
 * 安全：Key / Webhook 只从服务端 .env 读取；健康检查只返回是否已配置。
 */

const http = require("http");
const fs = require("fs");
const path = require("path");

const exporters = require("../js/exporters.js");
const { config, APP_ROOT } = require("./config.js");
const shared = require("./shared.js");
const SCHEMA_VERSION = shared.load().schemaVersion;
const { createStore } = require("./store.js");
const ai = require("./ai.js");
const notify = require("./notify.js");
const { createWechatGateway } = require("./wechat-gateway.js");
const { createPushScheduler } = require("./push-scheduler.js");
const { createAlertPatrol } = require("./alert-patrol.js");
const { createIntegrationConfig } = require("./integration-config.js");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".sql": "application/sql; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const CHANNELS = ["feishu", "qq"];

function send(res, status, body, headers) {
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
  res.writeHead(status, Object.assign({
    "Content-Length": payload.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  }, headers || {}));
  res.end(payload);
}

function sendJson(res, status, data, headers) {
  send(res, status, JSON.stringify(data, null, 2), Object.assign({
    "Content-Type": "application/json; charset=utf-8"
  }, headers || {}));
}

function readBody(req, limit) {
  const max = limit || 2 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > max) {
        const error = new Error("请求体超过 " + Math.round(max / (1024 * 1024)) + "MB 限制");
        error.status = 413;
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function readJsonBody(req, limit) {
  return readBody(req, limit).then((text) => {
    if (!text.trim()) return {};
    try {
      return JSON.parse(text);
    } catch (err) {
      const error = new Error("请求体不是合法 JSON：" + (err && err.message ? err.message : "解析失败"));
      error.status = 400;
      throw error;
    }
  });
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function relFromApp(file) {
  const rel = path.relative(APP_ROOT, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    return file.split(path.sep).join("/");
  }
  return rel.split(path.sep).join("/");
}

// 健康检查 / 状态接口只暴露数据目录名，不泄露服务器绝对路径。
function dataDirName(cfg) {
  const rel = path.relative(APP_ROOT, cfg.dataDir);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return path.basename(cfg.dataDir) || "data";
  return rel.split(path.sep).join("/");
}

function writeArtifact(cfg, filename, text) {
  ensureDir(cfg.dataDir);
  const file = path.join(cfg.dataDir, filename);
  fs.writeFileSync(file, text, "utf8");
  return { file: file, rel: relFromApp(file), bytes: Buffer.byteLength(text, "utf8") };
}

function requireToken(cfg, req) {
  if (!cfg.token) return true;
  const provided = String(req.headers["x-campusmate-token"] || "");
  return provided === cfg.token;
}

function isLoopback(req) {
  const address = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : "";
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1" ||
    address === ""
  );
}

function stateOf(body) {
  if (!body || typeof body !== "object") return null;
  if (body.state && typeof body.state === "object") return body.state;
  return null;
}

// S6.5：revision 是单用户状态的单调版本号（存在 store 的 meta 表 / JSON 外层），
// 与业务 state.schemaVersion 无关，前端仍保持在 v6。
function revisionOf(current) {
  return current && Number.isFinite(Number(current.revision)) ? Number(current.revision) : 0;
}

function conflictPayload(current, reason, baseRevision) {
  const revision = revisionOf(current);
  return {
    ok: false,
    conflict: true,
    reason: reason,
    revision: revision,
    updatedAt: current ? current.updatedAt : "",
    state: current ? current.state : null,
    baseRevision: baseRevision === undefined ? null : baseRevision,
    error: reason === "stale-updatedAt"
      ? "服务端存档已被更新（baseUpdatedAt 与服务端不一致），本次写入被拒绝，避免旧页面覆盖新账本"
      : "服务端存档已被更新（当前 revision " + revision + "，请求基于 revision " +
        (baseRevision === null ? "未知" : baseRevision) + "），本次写入被拒绝，避免旧页面覆盖新账本"
  };
}

// 服务端写入前复用前端 normalize，并额外做「缺字段 / 非法版本 / 无法解析」的硬校验。
function validateStatePayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "state 必须是 JSON 对象" };
  }

  const lib = shared.load();
  const version = Number(raw.schemaVersion);
  if (!Number.isInteger(version) || version < 1 || version > lib.schemaVersion) {
    return { ok: false, error: "schemaVersion 非法（支持 1–" + lib.schemaVersion + "）" };
  }

  const missing = [];
  if (!raw.settings || typeof raw.settings !== "object") missing.push("settings");
  if (!raw.finance || typeof raw.finance !== "object") {
    missing.push("finance");
  } else {
    if (!Array.isArray(raw.finance.ledger)) missing.push("finance.ledger");
    if (!Number.isInteger(Number(raw.finance.monthlyBudgetCents))) missing.push("finance.monthlyBudgetCents");
  }
  if (!Array.isArray(raw.tasks)) missing.push("tasks");
  if (!Array.isArray(raw.subscriptions)) missing.push("subscriptions");
  if (missing.length) return { ok: false, error: "缺少必要字段：" + missing.join("、") };

  try {
    const normalized = lib.storage.normalize(raw);
    return { ok: true, state: normalized.state, issues: normalized.issues };
  } catch (err) {
    return { ok: false, error: "状态无法解析：" + (err && err.message ? err.message : "未知错误") };
  }
}

function serveStatic(cfg, req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: "路径编码非法" });
    return;
  }

  if (decoded.includes("\u0000")) {
    sendJson(res, 400, { ok: false, error: "路径非法" });
    return;
  }

  const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const segments = relative.split("/").filter(Boolean);
  const blocked = segments.some((segment) => (
    segment.startsWith(".") ||
    segment === "node_modules" ||
    segment === "server" ||
    segment === "scripts"
  ));
  if (blocked) {
    sendJson(res, 403, { ok: false, error: "该路径不对外提供（仅开放静态前端资源）" });
    return;
  }

  const target = path.resolve(APP_ROOT, relative);
  const dataRoot = path.resolve(cfg.dataDir);
  if (target === dataRoot || target.startsWith(dataRoot + path.sep)) {
    sendJson(res, 403, { ok: false, error: "数据目录不对外提供" });
    return;
  }
  if (target !== APP_ROOT && !target.startsWith(APP_ROOT + path.sep)) {
    sendJson(res, 404, { ok: false, error: "未找到该资源" });
    return;
  }

  fs.stat(target, (err, stat) => {
    if (err || !stat.isFile()) {
      sendJson(res, 404, { ok: false, error: "未找到该资源" });
      return;
    }
    const type = MIME[path.extname(target).toLowerCase()] || "application/octet-stream";
    fs.readFile(target, (readErr, buffer) => {
      if (readErr) {
        sendJson(res, 500, { ok: false, error: "读取资源失败" });
        return;
      }
      send(res, 200, buffer, { "Content-Type": type });
    });
  });
}

function healthPayload(cfg, store, wechat) {
  const current = store.read();
  return {
    ok: true,
    service: "campusmate-local-backend",
    version: "s7.1",
    schemaVersion: SCHEMA_VERSION,
    mode: "local-only",
    experimental: true,
    host: cfg.host,
    tokenRequired: Boolean(cfg.token),
    dataDir: dataDirName(cfg),
    storage: {
      mode: store.mode,
      dataDir: dataDirName(cfg),
      hasState: Boolean(current),
      updatedAt: current ? current.updatedAt : "",
      revision: revisionOf(current),
      versions: store.versions().length
    },
    ai: {
      configured: cfg.llm.configured,
      model: cfg.llm.configured ? cfg.llm.model : "",
      fallback: "parser.answerLocal"
    },
    ocr: {
      configured: cfg.ocr.configured,
      model: cfg.ocr.configured ? cfg.llm.visionModel : ""
    },
    notify: {
      feishu: { configured: cfg.notify.feishu.configured },
      qq: { configured: cfg.notify.qq.configured }
    },
    // S6.4 微信网关只返回脱敏运行阶段；botToken / context_token / 原始用户 ID 永不进入健康检查。
    wechat: wechat ? wechat.health() : {
      enabled: false,
      configured: false,
      phase: "disabled",
      pairedSessions: 0,
      drafts: 0,
      errorKind: ""
    },
    webhook: {
      enabled: cfg.webhookEnabled,
      experimental: true,
      delivery: "local-preview-only",
      note: "仅写入本地 outbox 文件；真实推送走 /api/notify/*。"
    },
    endpoints: [
      "GET /api/health",
      "GET /api/state",
      "PUT /api/state",
      "GET /api/integrations/config",
      "PUT /api/integrations/config",
      "POST /api/ai/chat",
      "POST /api/ai/alert-rule/parse",
      "POST /api/ai/receipt-ocr",
      "POST /api/notify/test",
      "POST /api/notify/briefing",
      "GET /api/notify/schedule",
      "PUT /api/notify/schedule",
      "POST /api/notify/schedule/run-now",
      "POST /api/notify/schedule/reset-today",
      "GET /api/alerts/patrol",
      "PUT /api/alerts/patrol",
      "POST /api/alerts/patrol/run-now",
      "POST /api/alerts/patrol/reset-dedupe",
      "GET /api/wechat/status",
      "POST /api/wechat/qr/start",
      "POST /api/wechat/qr/poll",
      "POST /api/wechat/gateway/start",
      "POST /api/wechat/gateway/stop",
      "POST /api/wechat/pair-code",
      "GET /api/wechat/sessions",
      "DELETE /api/wechat/sessions/:id",
      "POST /api/export/markdown",
      "POST /api/export/sqlite",
      "POST /api/webhook/experimental"
    ]
  };
}

function channelOf(body) {
  const channel = String((body && body.channel) || "").trim().toLowerCase();
  return CHANNELS.indexOf(channel) >= 0 ? channel : "";
}

function createHandler(cfg, store, wechat, scheduler, patrol) {
  // S8.1：集成配置中心只读写 campusmate/.env；测试可注入临时 envFile。
  const integration = createIntegrationConfig({ envFile: cfg.integrationEnvFile });
  return function handler(req, res) {
    let pathname = "/";
    try {
      pathname = new URL(req.url, "http://127.0.0.1").pathname;
    } catch (err) {
      sendJson(res, 400, { ok: false, error: "请求路径非法" });
      return;
    }

    if (pathname === "/api/health") {
      if (req.method !== "GET" && req.method !== "HEAD") {
        sendJson(res, 405, { ok: false, error: "只接受 GET" }, { Allow: "GET, HEAD" });
        return;
      }
      sendJson(res, 200, healthPayload(cfg, store, wechat));
      return;
    }

    if (pathname.startsWith("/api/")) {
      if (!requireToken(cfg, req)) {
        sendJson(res, 401, { ok: false, error: "缺少或错误的 X-CampusMate-Token（见 .env.example）" });
        return;
      }

      if (pathname === "/api/integrations/config") {
        // 只允许本机回环访问：配置中心会写入 .env，不能暴露给局域网。
        if (!isLoopback(req)) {
          sendJson(res, 403, { ok: false, error: "集成配置接口只允许本机回环访问" });
          return;
        }
        if (req.method === "GET" || req.method === "HEAD") {
          sendJson(res, 200, integration.get());
          return;
        }
        if (req.method !== "PUT") {
          sendJson(res, 405, { ok: false, error: "只接受 GET / PUT" }, { Allow: "GET, PUT" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          try {
            const result = integration.update(body);
            sendJson(res, result.status, result.data);
          } catch (err) {
            sendJson(res, err.status || 500, { ok: false, error: err.message });
          }
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      if (pathname === "/api/state") {
        if (!isLoopback(req)) {
          sendJson(res, 403, { ok: false, error: "状态接口只允许本机回环访问" });
          return;
        }

        if (req.method === "GET" || req.method === "HEAD") {
          const current = store.read();
          sendJson(res, 200, {
            ok: true,
            mode: store.mode,
            schemaVersion: SCHEMA_VERSION,
            dataDir: dataDirName(cfg),
            hasState: Boolean(current),
            state: current ? current.state : null,
            updatedAt: current ? current.updatedAt : "",
            // S6.5：乐观锁版本号；前端保存时用 baseRevision 带回。
            revision: revisionOf(current),
            bytes: current ? current.bytes : 0,
            versions: store.versions()
          });
          return;
        }

        if (req.method !== "PUT") {
          sendJson(res, 405, { ok: false, error: "只接受 GET / PUT" }, { Allow: "GET, PUT" });
          return;
        }

        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const envelope = body && typeof body === "object" && !Array.isArray(body) ? body : {};
          const raw = envelope.state !== undefined ? envelope.state : body;
          const checked = validateStatePayload(raw);
          if (!checked.ok) {
            sendJson(res, 400, { ok: false, error: checked.error });
            return;
          }

          // S6.5：新前端必须带 baseRevision（或 baseUpdatedAt）走乐观锁；
          // 两者都不带的旧客户端仍允许写入，但响应与日志会明确标记兼容模式。
          const hasBaseRevision = envelope.baseRevision !== undefined &&
            envelope.baseRevision !== null && envelope.baseRevision !== "";
          const hasBaseUpdatedAt = envelope.baseUpdatedAt !== undefined &&
            envelope.baseUpdatedAt !== null && envelope.baseUpdatedAt !== "";
          const force = envelope.force === true;

          let baseRevision = null;
          if (hasBaseRevision) {
            baseRevision = Number(envelope.baseRevision);
            if (!Number.isInteger(baseRevision) || baseRevision < 0) {
              sendJson(res, 400, { ok: false, error: "baseRevision 必须是非负整数" });
              return;
            }
          }
          if (force && !hasBaseRevision && !hasBaseUpdatedAt) {
            sendJson(res, 400, {
              ok: false,
              error: "强制覆盖必须携带 baseRevision 或 baseUpdatedAt：请先拉取服务端最新版本再确认覆盖"
            });
            return;
          }

          const expected = hasBaseRevision
            ? { revision: baseRevision }
            : (hasBaseUpdatedAt ? { updatedAt: String(envelope.baseUpdatedAt) } : null);

          const text = JSON.stringify(checked.state);
          const savedAt = new Date().toISOString();
          let saved;
          try {
            saved = store.write(checked.state, text, savedAt, expected);
          } catch (err) {
            sendJson(res, 500, { ok: false, error: "写入状态失败：" + (err && err.message ? err.message : "未知错误") });
            return;
          }

          if (saved && saved.conflict) {
            sendJson(res, 409, conflictPayload(saved.current, saved.reason, baseRevision), {
              "X-CampusMate-Conflict": "1"
            });
            return;
          }

          const legacy = !expected;
          if (legacy && !cfg.silent) {
            console.warn(
              "[CampusMate] PUT /api/state 未携带 baseRevision/baseUpdatedAt（旧客户端兼容写入），revision -> " +
              saved.revision
            );
          }

          sendJson(res, 200, {
            ok: true,
            mode: store.mode,
            schemaVersion: SCHEMA_VERSION,
            dataDir: dataDirName(cfg),
            savedAt: savedAt,
            revision: saved.revision,
            bytes: saved.bytes,
            issues: checked.issues,
            versions: store.versions().length,
            legacyWrite: legacy,
            forced: force,
            note: legacy
              ? "旧客户端未携带版本信息：本次写入按兼容策略覆盖服务端状态，服务端日志已记录"
              : ""
          }, legacy ? { "X-CampusMate-Legacy-Write": "1" } : undefined);
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      if (pathname === "/api/ai/chat") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit)
          .then((body) => ai.chat(cfg, body))
          .then((result) => sendJson(res, result.status, result.data))
          .catch((err) => sendJson(res, err.status || 500, { ok: false, fallback: true, error: err.message }));
        return;
      }

      // S7.6 自然语言预警规则解析：只调用模型做翻译，不写 state / 不发送消息。
      if (pathname === "/api/ai/alert-rule/parse") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit)
          .then((body) => ai.alertRuleParse(cfg, body))
          .then((result) => sendJson(res, result.status, result.data))
          .catch((err) => sendJson(res, err.status || 500, { ok: false, code: "upstream-error", error: err.message }));
        return;
      }

      if (pathname === "/api/ai/receipt-ocr") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        readJsonBody(req, cfg.ocrBodyLimit)
          .then((body) => ai.receiptOcr(cfg, body))
          .then((result) => sendJson(res, result.status, result.data))
          .catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      // ---------- S7.1 飞书每日定时主动推送（本机 Node 调度） ----------
      if (pathname === "/api/notify/schedule") {
        if (!scheduler) {
          sendJson(res, 503, { ok: false, error: "定时调度器未启动（本地后端内部错误）" });
          return;
        }
        if (req.method === "GET" || req.method === "HEAD") {
          // 只返回配置与脱敏状态：不含 Webhook、secret、Authorization 或绝对路径。
          sendJson(res, 200, scheduler.status());
          return;
        }
        if (req.method !== "PUT") {
          sendJson(res, 405, { ok: false, error: "只接受 GET / PUT" }, { Allow: "GET, PUT" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const result = scheduler.configure(body);
          sendJson(res, result.status, result.data);
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      if (pathname === "/api/notify/schedule/run-now") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        if (!scheduler) {
          sendJson(res, 503, { ok: false, error: "定时调度器未启动（本地后端内部错误）" });
          return;
        }
        scheduler.runNow()
          .then((result) => sendJson(res, result.status, result.data))
          .catch(() => sendJson(res, 500, { ok: false, error: "定时推送内部错误（本地账目未受影响）" }));
        return;
      }

      // S7.5.1：显式确认后重置「今天已发送 / 今天尝试 / 退避」等调度锁（不会发送消息）。
      if (pathname === "/api/notify/schedule/reset-today") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        if (!scheduler) {
          sendJson(res, 503, { ok: false, error: "定时调度器未启动（本地后端内部错误）" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const confirmed = body && typeof body === "object" && !Array.isArray(body) && body.confirm === true;
          if (!confirmed) {
            sendJson(res, 400, { ok: false, error: "需要显式确认：请求体必须包含 confirm: true" });
            return;
          }
          const result = scheduler.resetToday();
          sendJson(res, result.status, result.data);
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      // ---------- S7.8 飞书自动巡检预警（本机 Node 每 5 分钟） ----------
      if (pathname === "/api/alerts/patrol") {
        if (!patrol) {
          sendJson(res, 503, { ok: false, error: "预警巡检器未启动（本地后端内部错误）" });
          return;
        }
        if (req.method === "GET" || req.method === "HEAD") {
          sendJson(res, 200, patrol.status());
          return;
        }
        if (req.method !== "PUT") {
          sendJson(res, 405, { ok: false, error: "只接受 GET / PUT" }, { Allow: "GET, PUT" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const result = patrol.configure(body);
          sendJson(res, result.status, result.data);
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      if (pathname === "/api/alerts/patrol/run-now") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        if (!patrol) {
          sendJson(res, 503, { ok: false, error: "预警巡检器未启动（本地后端内部错误）" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const confirmed = body && typeof body === "object" && !Array.isArray(body) && body.confirm === true;
          if (!confirmed) {
            sendJson(res, 400, { ok: false, error: "需要显式确认：请求体必须包含 confirm: true" });
            return null;
          }
          return patrol.runNow().then((summary) => {
            sendJson(res, summary && summary.skipped === "not-configured" ? 503 : 200, {
              ok: Boolean(summary && summary.ok),
              patrol: summary,
              status: patrol.status()
            });
          });
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: "巡检内部错误（本地账目未受影响）" }));
        return;
      }

      // S7.8：只清理巡检去重 / pending 运行态，不删除规矩与账本。
      if (pathname === "/api/alerts/patrol/reset-dedupe") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        if (!patrol) {
          sendJson(res, 503, { ok: false, error: "预警巡检器未启动（本地后端内部错误）" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const confirmed = body && typeof body === "object" && !Array.isArray(body) && body.confirm === true;
          if (!confirmed) {
            sendJson(res, 400, { ok: false, error: "需要显式确认：请求体必须包含 confirm: true" });
            return;
          }
          const result = patrol.resetDedupe();
          sendJson(res, result.status, result.data);
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      if (pathname === "/api/notify/test" || pathname === "/api/notify/briefing") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const channel = channelOf(body);
          if (!channel) {
            sendJson(res, 400, { ok: false, error: "channel 只能是 feishu 或 qq" });
            return;
          }

          const isTest = pathname === "/api/notify/test";
          const lines = isTest
            ? [
                "这是一条手动测试消息，来自 CampusMate 本地服务。",
                "收到即表示群机器人配置可用，本消息不会触发任何记账写入。"
              ]
            : notify.normalizeLines(body && body.lines);

          if (!isTest && !lines.length) {
            sendJson(res, 400, { ok: false, error: "lines 为空：请先在前端生成今日摘要" });
            return;
          }

          const title = isTest ? notify.TEST_TITLE : String((body && body.title) || notify.SUMMARY_TITLE);
          notify.send(cfg, channel, title, lines, { format: isTest ? "text" : "markdown" })
            .then((result) => sendJson(res, result.status, result.data))
            .catch((err) => sendJson(res, 502, { ok: false, channel: channel, error: err.message }));
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      // ---------- S6.4 微信 iLink 实验性双向网关 ----------
      if (pathname === "/api/wechat" || pathname.startsWith("/api/wechat/")) {
        if (!isLoopback(req)) {
          sendJson(res, 403, { ok: false, error: "微信网关只允许本机回环访问" });
          return;
        }

        const requirePost = () => {
          if (req.method === "POST") return true;
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return false;
        };

        if (pathname === "/api/wechat/status") {
          if (req.method !== "GET" && req.method !== "HEAD") {
            sendJson(res, 405, { ok: false, error: "只接受 GET" }, { Allow: "GET, HEAD" });
            return;
          }
          const status = wechat.getStatus();
          sendJson(res, status.status, status.data);
          return;
        }

        if (pathname === "/api/wechat/qr/start") {
          if (!requirePost()) return;
          wechat.startQr().then((result) => sendJson(res, result.status, result.data))
            .catch(() => sendJson(res, 500, { ok: false, error: "微信网关内部错误（本地账目未受影响）" }));
          return;
        }

        if (pathname === "/api/wechat/qr/poll") {
          if (!requirePost()) return;
          wechat.pollQr().then((result) => sendJson(res, result.status, result.data))
            .catch(() => sendJson(res, 500, { ok: false, error: "微信网关内部错误（本地账目未受影响）" }));
          return;
        }

        if (pathname === "/api/wechat/gateway/start") {
          if (!requirePost()) return;
          const result = wechat.startGateway();
          sendJson(res, result.status, result.data);
          return;
        }

        if (pathname === "/api/wechat/gateway/stop") {
          if (!requirePost()) return;
          const result = wechat.stopGateway();
          sendJson(res, result.status, result.data);
          return;
        }

        if (pathname === "/api/wechat/pair-code") {
          if (!requirePost()) return;
          const result = wechat.createPairCode();
          sendJson(res, result.status, result.data);
          return;
        }

        if (pathname === "/api/wechat/sessions") {
          if (req.method !== "GET" && req.method !== "HEAD") {
            sendJson(res, 405, { ok: false, error: "只接受 GET" }, { Allow: "GET, HEAD" });
            return;
          }
          const result = wechat.listSessions();
          sendJson(res, result.status, result.data);
          return;
        }

        const sessionMatch = pathname.match(/^\/api\/wechat\/sessions\/([^/]+)$/);
        if (sessionMatch) {
          if (req.method !== "DELETE") {
            sendJson(res, 405, { ok: false, error: "只接受 DELETE" }, { Allow: "DELETE" });
            return;
          }
          let sessionId = "";
          try {
            sessionId = decodeURIComponent(sessionMatch[1]);
          } catch (err) {
            sendJson(res, 400, { ok: false, error: "会话 ID 编码非法" });
            return;
          }
          const result = wechat.unpair(sessionId);
          sendJson(res, result.status, result.data);
          return;
        }

        sendJson(res, 404, { ok: false, error: "未知微信网关接口" });
        return;
      }

      if (pathname === "/api/export/markdown") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const state = stateOf(body);
          if (!state) {
            sendJson(res, 400, { ok: false, error: "缺少 state 对象" });
            return;
          }
          const markdown = exporters.buildMarkdown(state, {
            generatedAt: new Date().toISOString(),
            source: "POST /api/export/markdown"
          });
          if (body.save === true) {
            const saved = writeArtifact(cfg, "campusmate-export-" + exporters.localDate() + ".md", markdown);
            sendJson(res, 200, {
              ok: true,
              experiment: true,
              file: saved.rel,
              bytes: saved.bytes,
              note: "Markdown 已写入本地 data 目录（实验性），不会上传到任何服务。"
            });
            return;
          }
          send(res, 200, markdown, { "Content-Type": "text/markdown; charset=utf-8" });
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      if (pathname === "/api/export/sqlite") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const state = stateOf(body);
          if (!state) {
            sendJson(res, 400, { ok: false, error: "缺少 state 对象" });
            return;
          }
          const generatedAt = new Date().toISOString();
          const dump = exporters.buildSqlDump(state, { generatedAt: generatedAt, source: "POST /api/export/sqlite" });
          const sqlFile = writeArtifact(cfg, "campusmate-export-" + exporters.localDate() + ".sql", dump);

          let sqlite = null;
          try {
            sqlite = require("node:sqlite");
          } catch (err) {
            sqlite = null;
          }

          const result = {
            ok: true,
            experimental: true,
            format: "sql",
            sql: sqlFile.rel,
            bytes: sqlFile.bytes,
            rows: {
              ledger: (state.finance && state.finance.ledger ? state.finance.ledger.length : 0),
              tasks: (state.tasks ? state.tasks.length : 0),
              subscriptions: (state.subscriptions ? state.subscriptions.length : 0),
              pending: (state.finance && state.finance.pending ? state.finance.pending.length : 0),
              diary: (state.diary && state.diary.entries ? state.diary.entries.length : 0),
              chat: (state.chat && state.chat.messages ? state.chat.messages.length : 0)
            },
            note: "SQL 脚本可直接用 sqlite3 导入；node:sqlite 可用时会同时生成 .sqlite3 文件。"
          };

          if (sqlite && typeof sqlite.DatabaseSync === "function") {
            try {
              ensureDir(cfg.dataDir);
              const dbFile = path.join(cfg.dataDir, "campusmate-export-" + exporters.localDate() + ".sqlite3");
              if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
              const db = new sqlite.DatabaseSync(dbFile);
              db.exec(dump);
              db.close();
              result.format = "sqlite3";
              result.sqlite = relFromApp(dbFile);
            } catch (err) {
              result.sqliteError = "生成 .sqlite3 失败，已保留 SQL 脚本：" + (err && err.message ? err.message : "未知错误");
            }
          } else {
            result.sqliteError = "当前 Node 不支持 node:sqlite，仅导出 SQL 脚本（实验性）。";
          }

          sendJson(res, 200, result);
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      if (pathname === "/api/webhook/experimental") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        if (!cfg.webhookEnabled) {
          sendJson(res, 503, {
            ok: false,
            experimental: true,
            error: "实验接口默认关闭：CAMPUSMATE_WEBHOOK_ENABLED=1 后仅写本地 outbox，不会真的推送。"
          });
          return;
        }
        if (String(req.headers["x-campusmate-demo"] || "") !== "1") {
          sendJson(res, 400, {
            ok: false,
            experimental: true,
            error: "实验接口需要请求头 X-CampusMate-Demo: 1 明确表示这是本地演示请求。"
          });
          return;
        }
        readJsonBody(req, cfg.bodyLimit).then((body) => {
          const state = stateOf(body);
          const payload = state
            ? exporters.buildWebhookPayload(state, { generatedAt: new Date().toISOString() })
            : (body && typeof body.payload === "object" ? body.payload : null);
          if (!payload) {
            sendJson(res, 400, { ok: false, error: "缺少 state 或 payload" });
            return;
          }

          ensureDir(cfg.dataDir);
          const outbox = path.join(cfg.dataDir, "webhook-outbox.jsonl");
          const record = {
            receivedAt: new Date().toISOString(),
            experimental: true,
            delivery: "local-preview-only",
            remote: req.socket && req.socket.remoteAddress,
            payload: payload
          };
          fs.appendFileSync(outbox, JSON.stringify(record) + "\n", "utf8");

          sendJson(res, 200, {
            ok: true,
            experimental: true,
            delivery: "local-preview-only",
            outbox: relFromApp(outbox),
            note: "实验性 Webhook：仅追加到本地 outbox 文件，未调用任何第三方推送服务。"
          });
        }).catch((err) => sendJson(res, err.status || 500, { ok: false, error: err.message }));
        return;
      }

      sendJson(res, 404, { ok: false, error: "未知接口", endpoints: healthPayload(cfg, store, wechat).endpoints });
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "静态资源只接受 GET / HEAD" }, { Allow: "GET, HEAD" });
      return;
    }
    serveStatic(cfg, req, res, pathname);
  };
}

function start(overrides) {
  const cfg = config(overrides);
  const store = createStore(cfg);
  const wechat = createWechatGateway({ cfg: cfg, store: store });
  // S7.1：HTTP 服务启动后创建并 start()；只做飞书每日简报，不含 QQ / 微信定时。
  const scheduler = createPushScheduler({ cfg: cfg, store: store });
  // S7.8：飞书自动巡检预警；只读 state，不写账本 / revision / 简报调度。
  const patrol = createAlertPatrol({ cfg: cfg, store: store });
  const server = http.createServer(createHandler(cfg, store, wechat, scheduler, patrol));

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(cfg.port, cfg.host, () => {
      const port = server.address().port;
      if (!cfg.silent) {
        console.log("");
        console.log("CampusMate S7.1 本地完整集成后端（仅本机 127.0.0.1）");
        console.log("  前端页面：http://" + cfg.host + ":" + port + "/");
        console.log("  数据目录：" + dataDirName(cfg) + "（存储模式：" + store.mode + "）");
        console.log("  大模型  ：" + (cfg.llm.configured ? "已配置（" + cfg.llm.model + "）" : "未配置 → 前端回退本地规则问答"));
        console.log("  小票 OCR：" + (cfg.ocr.configured ? "已配置（" + cfg.llm.visionModel + "）" : "未配置 → OCR 按钮不可用"));
        console.log("  飞书推送：" + (cfg.notify.feishu.configured ? "已配置" : "未配置") +
          " · QQ 推送：" + (cfg.notify.qq.configured ? "已配置" : "未配置"));
        console.log("  微信网关：" + (cfg.wechat.enabled
          ? "已启用（实验性，需在传令鸟页显式扫码/启动，不会自动长轮询）"
          : "未启用（CAMPUSMATE_WECHAT_ILINK_ENABLED=0）"));
        console.log("  定时推送：" + (cfg.notify.feishu.configured
          ? "飞书可用（默认关闭，需在传令鸟页开启；本机进程需保持运行）"
          : "飞书未配置 → 定时推送不可用"));
        console.log("  说明：不会打印 API Key / Webhook / botToken；真实推送只在你点击按钮或定时触发时发生。");
        console.log("");
      }
      scheduler.start();
      patrol.start();
      resolve({
        cfg: cfg,
        port: port,
        server: server,
        store: store,
        wechatGateway: wechat,
        pushScheduler: scheduler,
        alertPatrol: patrol,
        close: () => new Promise((done) => {
          scheduler.stop();
          patrol.stop();
          wechat.close();
          server.close(() => {
            store.close();
            done();
          });
        })
      });
    });
  });
}

if (require.main === module) {
  start().then((handle) => {
    const shutdown = () => {
      handle.close().then(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  }).catch((err) => {
    console.error("本地后端启动失败：" + (err && err.message ? err.message : err));
    process.exit(1);
  });
}

module.exports = { start: start, config: config, createHandler: createHandler, validateStatePayload: validateStatePayload };
