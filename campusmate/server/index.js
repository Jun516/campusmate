#!/usr/bin/env node
"use strict";

/*
 * CampusMate S5 可选本地后端骨架（实验性）。
 *
 * 定位：
 * - 零依赖、只监听 127.0.0.1，用于本地导出与 Webhook 载荷落盘，不参与业务写入。
 * - 存档仍然只存在浏览器 localStorage；前端在 file:// 下不依赖本服务。
 * - 不接真实 OCR、大模型或第三方推送，也不发起任何出站网络请求。
 *
 * 启动：node server/index.js
 * 配置：参考 campusmate/.env.example（占位符，不提交真实密钥）
 */

const http = require("http");
const fs = require("fs");
const path = require("path");

const exporters = require("../js/exporters.js");

const APP_ROOT = path.join(__dirname, "..");
const BODY_LIMIT = 2 * 1024 * 1024;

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

function parseEnvFile(file) {
  if (!fs.existsSync(file)) return 0;
  let loaded = 0;
  const text = fs.readFileSync(file, "utf8");
  text.split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const at = trimmed.indexOf("=");
    if (at <= 0) return;
    const key = trimmed.slice(0, at).trim();
    let value = trimmed.slice(at + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
      process.env[key] = value;
      loaded += 1;
    }
  });
  return loaded;
}

// 先读 campusmate/.env，再读工作区根目录 .env；已存在的环境变量优先。
parseEnvFile(path.join(APP_ROOT, ".env"));
parseEnvFile(path.join(APP_ROOT, "..", ".env"));

function resolveDataDir(raw) {
  const value = String(raw || "").trim() || "server/out";
  return path.isAbsolute(value) ? value : path.join(APP_ROOT, value);
}

function config(overrides) {
  const base = {
    host: process.env.CAMPUSMATE_HOST || "127.0.0.1",
    port: Number(process.env.CAMPUSMATE_PORT || 4180),
    token: String(process.env.CAMPUSMATE_LOCAL_TOKEN || "").trim(),
    dataDir: resolveDataDir(process.env.CAMPUSMATE_DATA_DIR),
    webhookEnabled: /^(1|true|yes|on)$/i.test(String(process.env.CAMPUSMATE_WEBHOOK_ENABLED || "").trim()),
    silent: false
  };
  return Object.assign(base, overrides || {});
}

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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new Error("请求体超过 2MB 限制"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function readJsonBody(req) {
  return readBody(req).then((text) => {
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

function stateOf(body) {
  if (!body || typeof body !== "object") return null;
  if (body.state && typeof body.state === "object") return body.state;
  return null;
}

function serveStatic(req, res, pathname) {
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

function healthPayload(cfg) {
  return {
    ok: true,
    service: "campusmate-local-backend",
    mode: "local-only",
    experimental: true,
    host: cfg.host,
    dataDir: relFromApp(cfg.dataDir),
    tokenRequired: Boolean(cfg.token),
    webhook: {
      enabled: cfg.webhookEnabled,
      experimental: true,
      delivery: "local-preview-only",
      note: "仅写入本地 outbox 文件，不接第三方推送，也不发起网络请求。"
    },
    endpoints: [
      "GET /api/health",
      "POST /api/export/markdown",
      "POST /api/export/sqlite",
      "POST /api/webhook/experimental"
    ]
  };
}

function createHandler(cfg) {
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
      sendJson(res, 200, healthPayload(cfg));
      return;
    }

    if (pathname.startsWith("/api/")) {
      if (!requireToken(cfg, req)) {
        sendJson(res, 401, { ok: false, error: "缺少或错误的 X-CampusMate-Token（见 .env.example）" });
        return;
      }

      if (pathname === "/api/export/markdown") {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "只接受 POST" }, { Allow: "POST" });
          return;
        }
        readJsonBody(req).then((body) => {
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
        readJsonBody(req).then((body) => {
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
        readJsonBody(req).then((body) => {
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

      sendJson(res, 404, { ok: false, error: "未知接口", endpoints: healthPayload(cfg).endpoints });
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "静态资源只接受 GET / HEAD" }, { Allow: "GET, HEAD" });
      return;
    }
    serveStatic(req, res, pathname);
  };
}

function start(overrides) {
  const cfg = config(overrides);
  const server = http.createServer(createHandler(cfg));

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(cfg.port, cfg.host, () => {
      const port = server.address().port;
      if (!cfg.silent) {
        console.log("");
        console.log("CampusMate S5 本地后端骨架（实验性 · 仅本机）");
        console.log("  前端页面：http://" + cfg.host + ":" + port + "/");
        console.log("  健康检查：GET  /api/health");
        console.log("  Markdown：POST /api/export/markdown  body: {\"state\": {...}}");
        console.log("  SQLite ：POST /api/export/sqlite    body: {\"state\": {...}}");
        console.log("  Webhook：POST /api/webhook/experimental" +
          (cfg.webhookEnabled ? "（已开启，仅写本地 outbox）" : "（默认关闭，CAMPUSMATE_WEBHOOK_ENABLED=1 可开启）"));
        console.log("  输出目录：" + relFromApp(cfg.dataDir));
        console.log("  说明：不接真实 OCR / 大模型 / 第三方推送，也不会发起任何出站网络请求。");
        console.log("");
      }
      resolve({
        cfg: cfg,
        port: port,
        server: server,
        close: () => new Promise((done) => server.close(done))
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

module.exports = { start: start, config: config, createHandler: createHandler };
