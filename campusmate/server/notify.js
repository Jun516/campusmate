#!/usr/bin/env node
"use strict";

/*
 * S6 单向出站推送适配层：飞书自定义机器人 + QQ 官方机器人（群消息）。
 *
 * - Webhook / secret / AppSecret 只存在服务端配置，响应与日志都不回显。
 * - 只做手动单向推送，不接收消息、不注册回调、不做定时调度。
 * - 标题与正文固定包含 CampusMate，兼容飞书群机器人关键词安全设置。
 * - QQ 走官方统一 API：先取 access token（内存缓存），再发群消息。
 */

const crypto = require("crypto");

const MAX_LINES = 12;
const MAX_LINE_LEN = 160;
const SUMMARY_TITLE = "CampusMate · 今日摘要";
const TEST_TITLE = "CampusMate · 联通测试";

const QQ_API_BASE = "https://api.bot.qq.com";
const QQ_TOKEN_PATH = "/app/getAppAccessToken";
const QQ_TOKEN_SAFETY_MS = 120 * 1000;

let qqTokenCache = { appId: "", token: "", expiresAt: 0 };

function sanitize(message) {
  return String(message == null ? "" : message)
    .replace(/https?:\/\/[^\s"']+/gi, "[已隐藏地址]")
    .replace(/\bBearer\s+\S+/gi, "Bearer ***")
    .replace(/\bQQBot\s+\S+/gi, "QQBot ***")
    .slice(0, 160);
}

function withTitlePrefix(title) {
  const value = String(title == null ? "" : title).trim() || "消息";
  return /campusmate/i.test(value) ? value.slice(0, 60) : ("CampusMate · " + value).slice(0, 60);
}

function normalizeLines(lines) {
  const output = [];
  (Array.isArray(lines) ? lines : []).forEach((line) => {
    if (typeof line !== "string") return;
    const text = line.trim();
    if (!text) return;
    output.push(text.slice(0, MAX_LINE_LEN));
  });
  return output.slice(0, MAX_LINES);
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000).toString();
}

// 飞书自定义机器人签名：key = timestamp + "\n" + secret，message 为空串，HmacSHA256 后 base64。
function feishuSign(secret, timestamp) {
  return crypto.createHmac("sha256", String(timestamp) + "\n" + String(secret)).update("").digest("base64");
}

function buildFeishuTextPayload(title, lines, secret, timestamp) {
  const payload = {
    msg_type: "text",
    content: {
      text: withTitlePrefix(title) + "\n" + (normalizeLines(lines).join("\n") || "CampusMate 暂无摘要")
    }
  };
  if (secret) {
    const ts = timestamp || nowSeconds();
    payload.timestamp = ts;
    payload.sign = feishuSign(secret, ts);
  }
  return payload;
}

function buildFeishuPayload(title, lines, secret, timestamp) {
  const payload = {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: {
        title: { tag: "plain_text", content: withTitlePrefix(title) }
      },
      elements: [
        {
          tag: "markdown",
          content: normalizeLines(lines).map((line) => "- " + line).join("\n") || "- CampusMate 暂无摘要"
        }
      ]
    }
  };
  if (secret) {
    const ts = timestamp || nowSeconds();
    payload.timestamp = ts;
    payload.sign = feishuSign(secret, ts);
  }
  return payload;
}

function buildQqText(title, lines) {
  return withTitlePrefix(title) + "\n" + (normalizeLines(lines).join("\n") || "CampusMate 暂无摘要");
}

function buildQqPayload(title, lines) {
  return { msg_type: 0, content: buildQqText(title, lines) };
}

function httpJson(method, url, payload, timeoutMs, fetchImpl, headers) {
  const impl = fetchImpl || (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null);
  if (typeof impl !== "function") {
    const error = new Error("no-fetch");
    error.code = "no-fetch";
    return Promise.reject(error);
  }

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const request = impl(url, {
    method: method,
    headers: Object.assign({ "Content-Type": "application/json", Accept: "application/json" }, headers || {}),
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal: controller ? controller.signal : undefined
  });

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (controller) {
        try {
          controller.abort();
        } catch (err) {
          /* 忽略中断异常 */
        }
      }
      const error = new Error("timeout");
      error.code = "timeout";
      reject(error);
    }, timeoutMs);

    request.then(
      (response) => {
        clearTimeout(timer);
        const textPromise = response && typeof response.text === "function" ? response.text() : Promise.resolve("");
        Promise.resolve(textPromise).then(
          (text) => resolve({
            response: response,
            status: response && Number.isFinite(Number(response.status)) ? Number(response.status) : 0,
            ok: Boolean(response && response.ok),
            text: text
          }),
          () => resolve({
            response: response,
            status: response && Number.isFinite(Number(response.status)) ? Number(response.status) : 0,
            ok: Boolean(response && response.ok),
            text: ""
          })
        );
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    return null;
  }
}

function qqNotConfigured() {
  return {
    status: 503,
    data: {
      ok: false,
      channel: "qq",
      configured: false,
      error: "QQ 推送未配置：请在 campusmate/.env 填写 CAMPUSMATE_QQ_APP_ID / CAMPUSMATE_QQ_APP_SECRET / " +
        "CAMPUSMATE_QQ_GROUP_OPENID 后重启 node server/index.js"
    }
  };
}

function qqFailure(status, message) {
  return {
    status: status,
    data: {
      ok: false,
      channel: "qq",
      configured: true,
      error: message + "（本地账目未受影响）"
    }
  };
}

// QQ 消息 OpenAPI 失败时可能返回 err_code / code / errcode，按优先级统一读取。
function readQqErrorCode(body) {
  if (!body || typeof body !== "object") return null;
  const fields = [body.err_code, body.code, body.errcode];
  for (let i = 0; i < fields.length; i += 1) {
    const value = fields[i];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return null;
}

const QQ_RATE_CODES = [22009, 40054, 45009];
const QQ_QUOTA_CODES = [304003, 304004, 304005];

// 错误分类优先依据 HTTP 状态与错误码；中文/英文 message 只作为兜底。
function classifyQqError(status, code, message) {
  const numeric = Number(code);
  const hasCode = code !== undefined && code !== null && Number.isFinite(numeric);
  const detail = sanitize(message);
  const low = String(message == null ? "" : message).toLowerCase();
  const codeText = hasCode ? "err_code=" + String(numeric) : "";
  const statusText = Number(status) === 429 ? "HTTP 429" : "";
  const labels = [codeText, statusText].filter(Boolean).join(" / ");

  if (Number(status) === 429 || (hasCode && QQ_RATE_CODES.indexOf(numeric) >= 0) ||
    /频|rate|too many|too frequent|频率/.test(low)) {
    return {
      kind: "rate-limit",
      text: "QQ 平台限制发送频率" + (labels ? "（" + labels + "）" : "") +
        "：请稍后再试；本次不会自动重试" + (detail ? "（" + detail + "）" : "")
    };
  }
  if ((hasCode && QQ_QUOTA_CODES.indexOf(numeric) >= 0) ||
    /主动|额度|quota|allowance|发言|limit|上限/.test(low)) {
    return {
      kind: "quota",
      text: "QQ 主动消息被限制" + (labels ? "（" + labels + "）" : "") +
        "：可能是主动消息额度不足、群主未开启主动发言，或需要近期交互；" +
        "请稍后再试或改用飞书 Webhook" + (detail ? "（" + detail + "）" : "")
    };
  }
  return {
    kind: "upstream",
    text: "QQ 返回业务错误" + (codeText ? "（" + codeText + "）" : "") + (detail ? "：" + detail : "")
  };
}

function resetQqTokenCache() {
  qqTokenCache = { appId: "", token: "", expiresAt: 0 };
}

function qqTokenState() {
  return {
    appId: qqTokenCache.appId,
    cached: Boolean(qqTokenCache.token),
    expiresAt: qqTokenCache.expiresAt
  };
}

async function qqAccessToken(cfg) {
  const conf = cfg.notify.qq;
  const now = Date.now();
  if (qqTokenCache.appId === conf.appId && qqTokenCache.token && now < qqTokenCache.expiresAt - QQ_TOKEN_SAFETY_MS) {
    return { ok: true, token: qqTokenCache.token, cached: true };
  }

  let result;
  try {
    result = await httpJson("POST", QQ_API_BASE + QQ_TOKEN_PATH, {
      appId: conf.appId,
      clientSecret: conf.appSecret
    }, cfg.notifyTimeoutMs, cfg.fetchImpl);
  } catch (err) {
    if (err && err.code === "timeout") {
      return { ok: false, status: 504, error: "QQ access token 请求超时，请检查网络后重试" };
    }
    if (err && err.code === "no-fetch") {
      return { ok: false, status: 502, error: "当前 Node 环境没有 fetch，无法获取 QQ access token" };
    }
    return { ok: false, status: 502, error: "QQ access token 请求失败（网络不可达）" };
  }

  if (!result.ok) {
    const status = result.status;
    if (status === 401 || status === 403) {
      return {
        ok: false,
        status: 502,
        error: "QQ 凭证被拒绝（HTTP " + status + "）：请检查 CAMPUSMATE_QQ_APP_ID / CAMPUSMATE_QQ_APP_SECRET 是否正确"
      };
    }
    return { ok: false, status: 502, error: "QQ access token 获取失败（HTTP " + status + "）" };
  }

  const body = parseJson(result.text);
  if (!body) {
    return { ok: false, status: 502, error: "QQ access token 返回无法解析的响应（HTTP 200）" };
  }
  if (body.access_token) {
    const expiresIn = Number(body.expires_in);
    const ttl = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 7200;
    qqTokenCache = {
      appId: conf.appId,
      token: String(body.access_token),
      expiresAt: now + ttl * 1000
    };
    return { ok: true, token: qqTokenCache.token, cached: false };
  }

  const code = body.code != null ? body.code : body.errcode;
  return {
    ok: false,
    status: 502,
    error: "QQ access token 返回业务错误（code=" + String(code) + "）：" + sanitize(body.message || body.msg || "")
  };
}

async function sendQq(cfg, title, lines) {
  const conf = cfg.notify.qq;
  if (!conf || !conf.configured) return qqNotConfigured();

  const tokenResult = await qqAccessToken(cfg);
  if (!tokenResult.ok) {
    return {
      status: tokenResult.status,
      data: { ok: false, channel: "qq", configured: true, error: tokenResult.error + "（本地账目未受影响）" }
    };
  }

  const url = QQ_API_BASE + "/v2/groups/" + encodeURIComponent(conf.groupOpenId) + "/messages";
  let result;
  try {
    result = await httpJson("POST", url, buildQqPayload(title, lines), cfg.notifyTimeoutMs, cfg.fetchImpl, {
      Authorization: "QQBot " + tokenResult.token
    });
  } catch (err) {
    if (err && err.code === "timeout") {
      return qqFailure(504, "QQ 接口请求超时，消息未确认送达");
    }
    return qqFailure(502, "QQ 接口网络不可达");
  }

  if (result.status === 401 || result.status === 403) {
    resetQqTokenCache();
    return qqFailure(502, "QQ 凭证或权限被拒绝（HTTP " + result.status +
      "）：请检查 AppID/AppSecret 是否有效、机器人是否已加入目标群并具备发言权限");
  }

  const body = parseJson(result.text);
  const errorCode = readQqErrorCode(body);
  const errorMessage = body ? (body.message || body.msg || body.err_msg || "") : "";

  if (!result.ok) {
    if (result.status === 429) {
      const classified = classifyQqError(429, errorCode, errorMessage);
      return qqFailure(429, classified.text);
    }
    if (errorCode !== null && Number(errorCode) !== 0) {
      const classified = classifyQqError(result.status, errorCode, errorMessage);
      return qqFailure(502, classified.text);
    }
    return qqFailure(502, "QQ 接口返回 HTTP " + result.status);
  }

  if (!body) {
    return qqFailure(502, "QQ 接口返回无法解析的响应（HTTP 200）");
  }

  if (errorCode !== null && Number(errorCode) !== 0) {
    const classified = classifyQqError(result.status, errorCode, errorMessage);
    return qqFailure(502, classified.text);
  }

  const safeLines = normalizeLines(lines);
  return {
    status: 200,
    data: {
      ok: true,
      channel: "qq",
      delivered: true,
      title: withTitlePrefix(title),
      lines: safeLines.length,
      format: "text",
      activeMessage: true,
      upstream: { code: 0 },
      note: "QQ 主动消息受官方频控与额度限制；稳定每日推送请使用飞书 Webhook。"
    }
  };
}

async function send(cfg, channel, title, lines, options) {
  if (channel === "qq") return sendQq(cfg, title, lines);

  const isFeishu = channel === "feishu";
  const conf = isFeishu ? cfg.notify.feishu : null;
  if (!conf || !conf.configured) {
    return {
      status: 503,
      data: {
        ok: false,
        channel: channel,
        configured: false,
        error: (isFeishu ? "飞书" : "该渠道") + " Webhook 未配置（见 campusmate/.env.example）"
      }
    };
  }

  const safeLines = normalizeLines(lines);
  // 飞书同时支持纯文本与 Markdown 卡片：测试消息用文本，摘要用卡片。
  const format = options && options.format === "markdown" ? "markdown" : "text";
  const payload = format === "markdown"
    ? buildFeishuPayload(title, safeLines, conf.secret)
    : buildFeishuTextPayload(title, safeLines, conf.secret);

  let result;
  try {
    result = await httpJson("POST", conf.webhook, payload, cfg.notifyTimeoutMs, cfg.fetchImpl);
  } catch (err) {
    if (err && err.code === "timeout") {
      return { status: 504, data: { ok: false, channel: channel, error: "群机器人请求超时，消息未确认送达" } };
    }
    return { status: 502, data: { ok: false, channel: channel, error: "群机器人请求失败（网络不可用或地址不可达）" } };
  }

  if (!result.ok) {
    return {
      status: 502,
      data: {
        ok: false,
        channel: channel,
        error: "上游群机器人返回 HTTP " + result.status
      }
    };
  }

  const body = parseJson(result.text);
  const code = body ? (body.code != null ? body.code : body.StatusCode) : null;
  if (code !== 0) {
    return {
      status: 502,
      data: {
        ok: false,
        channel: channel,
        upstreamCode: Number.isFinite(Number(code)) ? Number(code) : 0,
        error: "飞书返回错误（code=" + String(code) + "）：" + sanitize(body && (body.msg || body.StatusMessage))
      }
    };
  }

  return {
    status: 200,
    data: {
      ok: true,
      channel: channel,
      delivered: true,
      title: withTitlePrefix(title),
      lines: safeLines.length,
      format: format,
      upstream: { code: 0 }
    }
  };
}

module.exports = {
  send: send,
  feishuSign: feishuSign,
  buildFeishuPayload: buildFeishuPayload,
  buildFeishuTextPayload: buildFeishuTextPayload,
  buildQqPayload: buildQqPayload,
  buildQqText: buildQqText,
  classifyQqError: classifyQqError,
  normalizeLines: normalizeLines,
  resetQqTokenCache: resetQqTokenCache,
  qqTokenState: qqTokenState,
  QQ_API_BASE: QQ_API_BASE,
  SUMMARY_TITLE: SUMMARY_TITLE,
  TEST_TITLE: TEST_TITLE
};
