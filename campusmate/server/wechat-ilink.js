#!/usr/bin/env node
"use strict";

/*
 * S6.4 微信 iLink 协议适配层（实验性，非官方稳定 API）。
 *
 * 只负责 HTTP 与字段归一化，不保存任何凭证：
 * - 二维码：POST /ilink/bot/get_bot_qrcode?bot_type=3
 * - 扫码状态：GET /ilink/bot/get_qrcode_status?qrcode=...
 * - 长轮询：POST /ilink/bot/getupdates（get_updates_buf 游标）
 * - 发消息：POST /ilink/bot/sendmessage（依赖最近入站 context_token）
 *
 * 真实字段可能与我方假设不同：所有差异集中在 normalize* 函数里，
 * 未真机验证的字段记录在 HANDOFF.md。错误信息统一脱敏，不含 botToken、
 * Authorization、完整 URL 或服务器绝对路径。
 */

const crypto = require("crypto");

const DEFAULT_BASE_URL = "https://ilinkai.weixin.qq.com";
const ILINK_APP_ID = "bot";
const ILINK_CLIENT_VERSION = "1.0.0";
const MESSAGE_TYPE_BOT = 2;
const TEXT_ITEM_TYPE = 1;
const MESSAGE_STATE_FINISH = 2;

const QR_STATUS_MAP = {
  wait: "wait",
  waiting: "wait",
  pending: "wait",
  scaned: "scaned",
  scanned: "scaned",
  scan: "scaned",
  scaned_but_redirect: "scaned",
  need_verifycode: "need-verify",
  verify_code_blocked: "need-verify",
  binded_redirect: "confirmed",
  confirmed: "confirmed",
  confirm: "confirmed",
  success: "confirmed",
  expired: "expired",
  timeout: "expired"
};

function sanitize(value, limit) {
  return String(value == null ? "" : value)
    .replace(/https?:\/\/[^\s"']+/gi, "[已隐藏地址]")
    .replace(/\bBearer\s+\S+/gi, "Bearer ***")
    .replace(/[A-Za-z]:\\[^\s"']+/g, "[已隐藏路径]")
    .replace(/\s+/g, " ")
    .slice(0, limit || 120);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    return null;
  }
}

function randomUin() {
  const value = crypto.randomBytes(4).readUInt32BE(0);
  return Buffer.from(String(value), "utf8").toString("base64");
}

function headersFor(botToken) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "iLink-App-Id": ILINK_APP_ID,
    "iLink-App-ClientVersion": ILINK_CLIENT_VERSION,
    "X-WECHAT-UIN": randomUin()
  };
  if (botToken) {
    headers.AuthorizationType = "ilink_bot_token";
    headers.Authorization = "Bearer " + String(botToken);
  }
  return headers;
}

// 业务失败码可能出现在多个字段；只把非 0 值视为失败。
function readBusinessCode(body) {
  if (!body || typeof body !== "object") return null;
  const pairs = [
    ["ret", body.ret],
    ["errcode", body.errcode],
    ["error_code", body.error_code],
    ["errno", body.errno],
    ["code", body.code]
  ];
  if (body.base_resp && typeof body.base_resp === "object") {
    pairs.push(["base_resp.ret", body.base_resp.ret]);
    pairs.push(["base_resp.errcode", body.base_resp.errcode]);
  }
  for (let i = 0; i < pairs.length; i += 1) {
    const value = pairs[i][1];
    if (value === undefined || value === null || String(value).trim() === "") continue;
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric === 0) continue;
    return { field: pairs[i][0], value: value };
  }
  return null;
}

function readBusinessMessage(body) {
  if (!body || typeof body !== "object") return "";
  return body.errmsg || body.error_msg || body.message ||
    (body.base_resp && body.base_resp.errmsg) || "";
}

const RATE_HINTS = /频控|频率|过于频繁|too many|too frequent|rate.?limit/i;

// 分类只依赖 HTTP 状态与错误码；message 仅作补充说明。
function classifyFailure(status, code, message) {
  const labels = [];
  if (code && code.field) labels.push(code.field + "=" + String(code.value));
  if (status) labels.push("HTTP " + status);
  const label = labels.join(" / ");
  const detail = sanitize(message, 90);

  if (status === 401 || status === 403 || (code && Number(code.value) === -14)) {
    return {
      kind: "auth",
      retryable: false,
      error: "微信 iLink 凭证或会话已失效" + (label ? "（" + label + "）" : "") +
        "：请重新扫码登录后再启动网关" + (detail ? "；" + detail : "")
    };
  }
  if (status === 429 || (code && RATE_HINTS.test(String(message || "") + " " + String(code.value)))) {
    return {
      kind: "rate-limit",
      retryable: true,
      error: "微信 iLink 触发频控" + (label ? "（" + label + "）" : "") +
        "：网关会有限退避后重试，不会无限快速重试" + (detail ? "；" + detail : "")
    };
  }
  if (status >= 500) {
    return {
      kind: "server",
      retryable: true,
      error: "微信 iLink 服务暂时不可用" + (label ? "（" + label + "）" : "") +
        "：网关会有限退避后重试" + (detail ? "；" + detail : "")
    };
  }
  return {
    kind: "protocol",
    retryable: false,
    error: "微信 iLink 返回未识别结果" + (label ? "（" + label + "）" : "") +
      (detail ? "：" + detail : "")
  };
}

function normalizeQrStatus(raw) {
  const value = String(raw == null ? "" : raw).trim().toLowerCase();
  if (!value) return "wait";
  return QR_STATUS_MAP[value] || "unknown";
}

function textOfItem(item) {
  if (!item || typeof item !== "object") return "";
  if (item.text_item && typeof item.text_item.text === "string") return item.text_item.text;
  if (typeof item.text === "string") return item.text;
  if (item.voice_item && typeof item.voice_item.text === "string") return item.voice_item.text;
  return "";
}

function normalizeMessage(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (Number(raw.message_type) === MESSAGE_TYPE_BOT) return null;

  const text = (function () {
    if (typeof raw.text === "string") return raw.text;
    if (typeof raw.content === "string") return raw.content;
    if (raw.content && typeof raw.content.text === "string") return raw.content.text;
    const items = Array.isArray(raw.item_list) ? raw.item_list : (Array.isArray(raw.items) ? raw.items : []);
    for (let i = 0; i < items.length; i += 1) {
      if (Number(items[i] && items[i].type) === TEXT_ITEM_TYPE) {
        const value = textOfItem(items[i]);
        if (value) return value;
      }
    }
    for (let i = 0; i < items.length; i += 1) {
      const value = textOfItem(items[i]);
      if (value) return value;
    }
    return "";
  })();

  const userId = raw.from_user_id || raw.from_user || raw.from || raw.user_id || "";
  const id = raw.message_id || raw.msgid || raw.msg_id || raw.client_id || "";
  const contextToken = raw.context_token || raw.contextToken || "";

  return {
    id: id === undefined || id === null ? "" : String(id),
    userId: String(userId || ""),
    contextToken: String(contextToken || ""),
    text: String(text || "").slice(0, 500)
  };
}

function normalizeMessages(body) {
  if (!body || typeof body !== "object") return [];
  const list = Array.isArray(body.msgs) ? body.msgs
    : Array.isArray(body.updates) ? body.updates
      : Array.isArray(body.messages) ? body.messages
        : [];
  return list.map(normalizeMessage).filter(Boolean);
}

function createIlink(cfg) {
  const conf = (cfg && cfg.wechat) || {};
  const baseUrl = String(conf.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");

  function fetchImpl() {
    if (typeof cfg.fetchImpl === "function") return cfg.fetchImpl;
    return typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null;
  }

  function httpJson(method, pathname, payload, timeoutMs, botToken) {
    const impl = fetchImpl();
    if (!impl) {
      return Promise.resolve({ ok: false, errorKind: "no-fetch", error: "当前 Node 环境没有 fetch，无法访问微信 iLink" });
    }

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timer = null;
    let request;
    try {
      request = impl(baseUrl + pathname, {
        method: method,
        headers: headersFor(botToken),
        body: payload === undefined ? undefined : JSON.stringify(payload),
        signal: controller ? controller.signal : undefined
      });
    } catch (err) {
      return Promise.resolve({ ok: false, errorKind: "network", error: "微信 iLink 请求无法发出（网络或运行环境限制）" });
    }

    return new Promise((resolve) => {
      timer = setTimeout(() => {
        if (controller) {
          try {
            controller.abort();
          } catch (err) {
            /* 忽略中断异常 */
          }
        }
        resolve({ ok: false, errorKind: "timeout", error: "微信 iLink 请求超时，未确认收到响应" });
      }, timeoutMs);

      request.then(
        (response) => {
          const status = response && Number.isFinite(Number(response.status)) ? Number(response.status) : 0;
          const textPromise = response && typeof response.text === "function" ? response.text() : Promise.resolve("");
          Promise.resolve(textPromise).then(
            (text) => {
              clearTimeout(timer);
              resolve({ ok: true, status: status, httpOk: Boolean(response && response.ok), text: text });
            },
            () => {
              clearTimeout(timer);
              resolve({ ok: true, status: status, httpOk: Boolean(response && response.ok), text: "" });
            }
          );
        },
        () => {
          clearTimeout(timer);
          resolve({ ok: false, errorKind: "network", error: "微信 iLink 网络不可达或连接被中断" });
        }
      );
    });
  }

  function failure(result) {
    const code = result.body ? readBusinessCode(result.body) : null;
    const classified = classifyFailure(result.status || 0, code, result.body ? readBusinessMessage(result.body) : "");
    return {
      ok: false,
      errorKind: classified.kind,
      retryable: classified.retryable,
      error: classified.error
    };
  }

  async function startQr() {
    const result = await httpJson("POST", "/ilink/bot/get_bot_qrcode?bot_type=3", {
      local_token_list: []
    }, conf.qrTimeoutMs || 35000, "");
    if (!result.ok) {
      return { ok: false, errorKind: result.errorKind, retryable: true, error: result.error };
    }
    if (!result.httpOk) {
      result.body = parseJson(result.text);
      return failure(result);
    }
    const body = parseJson(result.text);
    if (!body) {
      return { ok: false, errorKind: "protocol", retryable: false, error: "微信 iLink 二维码响应不是合法 JSON（字段名可能已变化）" };
    }
    const code = readBusinessCode(body);
    if (code) {
      result.body = body;
      return failure(result);
    }
    const qrcode = body.qrcode || body.qr_code || body.qrcode_id || "";
    if (!qrcode) {
      return { ok: false, errorKind: "protocol", retryable: false, error: "微信 iLink 二维码响应缺少 qrcode 字段" };
    }
    // qrcode_img_content 在这版 iLink 中是「要被编码进二维码的文本」；
    // 若服务端直接返回图片字段，则优先使用图片本身。
    const imageContent = body.qrcode_img_content || body.qr_img_content || body.qrcode_content || "";
    const directImage = body.qrcode_img || body.qr_image || body.qrcode_image || "";
    return {
      ok: true,
      qrcode: String(qrcode),
      imageContent: String(imageContent || ""),
      image: String(directImage || "")
    };
  }

  async function pollQr(qrcode) {
    if (!qrcode) return { ok: false, errorKind: "protocol", retryable: false, error: "缺少二维码标识，请先开始扫码登录" };
    const result = await httpJson(
      "GET",
      "/ilink/bot/get_qrcode_status?qrcode=" + encodeURIComponent(String(qrcode)),
      undefined,
      conf.qrTimeoutMs || 35000,
      ""
    );
    if (!result.ok) {
      // 扫码状态轮询超时可视为「仍在等待」，不当作故障。
      if (result.errorKind === "timeout") {
        return { ok: true, status: "wait", timedOut: true };
      }
      return { ok: false, errorKind: result.errorKind, retryable: true, error: result.error };
    }
    if (!result.httpOk) {
      result.body = parseJson(result.text);
      return failure(result);
    }
    const body = parseJson(result.text);
    if (!body) {
      return { ok: false, errorKind: "protocol", retryable: false, error: "微信 iLink 扫码状态响应不是合法 JSON" };
    }
    const code = readBusinessCode(body);
    if (code) {
      result.body = body;
      return failure(result);
    }
    const status = normalizeQrStatus(body.status || body.state || body.qrcode_status);
    const botToken = body.bot_token || body.botToken || "";
    const ilinkBotId = String(body.ilink_bot_id || body.ilinkBotId || body.bot_id || "").replace(/[^a-zA-Z0-9@._-]/g, "");
    if (status === "confirmed" && !botToken) {
      return {
        ok: false,
        errorKind: "protocol",
        retryable: false,
        error: "微信已确认登录，但响应里没有 bot_token：iLink 字段名可能已变化，请查看 HANDOFF 的真机字段说明"
      };
    }
    return { ok: true, status: status, botToken: String(botToken || ""), ilinkBotId: ilinkBotId };
  }

  async function getUpdates(cursor, botToken, options) {
    const opts = options || {};
    if (!botToken) {
      return { ok: false, errorKind: "not-configured", retryable: false, error: "微信网关没有 botToken：请先扫码登录" };
    }
    const result = await httpJson("POST", "/ilink/bot/getupdates", {
      get_updates_buf: String(cursor || ""),
      base_info: { channel_version: ILINK_CLIENT_VERSION }
    }, opts.timeoutMs || conf.pollTimeoutMs || 35000, botToken);

    if (!result.ok) {
      return {
        ok: false,
        errorKind: result.errorKind,
        retryable: true,
        timedOut: result.errorKind === "timeout",
        error: result.error
      };
    }
    if (!result.httpOk) {
      result.body = parseJson(result.text);
      return failure(result);
    }
    const body = parseJson(result.text);
    if (!body) {
      return { ok: false, errorKind: "protocol", retryable: false, error: "微信 iLink 长轮询响应不是合法 JSON" };
    }
    const code = readBusinessCode(body);
    if (code) {
      result.body = body;
      return failure(result);
    }
    const nextCursor = body.get_updates_buf !== undefined && body.get_updates_buf !== null
      ? String(body.get_updates_buf)
      : String(cursor || "");
    return { ok: true, messages: normalizeMessages(body), cursor: nextCursor };
  }

  async function sendMessage(input) {
    const payload = input || {};
    const text = String(payload.text || "").trim();
    if (!payload.contextToken) {
      return {
        ok: false,
        errorKind: "missing-context",
        retryable: false,
        error: "会话凭证已过期，请先在微信里发一条消息后再试"
      };
    }
    if (!payload.toUserId) {
      return {
        ok: false,
        errorKind: "missing-context",
        retryable: false,
        error: "缺少微信会话标识，无法发送消息"
      };
    }
    if (!payload.botToken) {
      return { ok: false, errorKind: "not-configured", retryable: false, error: "微信网关没有 botToken：请先扫码登录" };
    }
    if (!text) {
      return { ok: false, errorKind: "protocol", retryable: false, error: "回复内容为空，未发送" };
    }

    const result = await httpJson("POST", "/ilink/bot/sendmessage", {
      msg: {
        to_user_id: payload.toUserId,
        context_token: payload.contextToken,
        item_list: [{ type: TEXT_ITEM_TYPE, text_item: { text: text.slice(0, 600) } }],
        message_type: 2,
        message_state: MESSAGE_STATE_FINISH,
        client_id: String(crypto.randomBytes(4).readUInt32BE(0))
      },
      base_info: { channel_version: ILINK_CLIENT_VERSION }
    }, conf.timeoutMs || 15000, payload.botToken);

    if (!result.ok) {
      return { ok: false, errorKind: result.errorKind, retryable: true, error: result.error };
    }
    if (!result.httpOk) {
      result.body = parseJson(result.text);
      return failure(result);
    }
    const body = parseJson(result.text);
    if (!body) {
      return { ok: false, errorKind: "protocol", retryable: false, error: "微信 iLink 发送响应不是合法 JSON，未确认送达" };
    }
    const code = readBusinessCode(body);
    if (code) {
      result.body = body;
      return failure(result);
    }
    return { ok: true, delivered: true };
  }

  return {
    baseUrl: baseUrl,
    startQr: startQr,
    pollQr: pollQr,
    getUpdates: getUpdates,
    sendMessage: sendMessage
  };
}

module.exports = {
  createIlink: createIlink,
  sanitize: sanitize,
  normalizeQrStatus: normalizeQrStatus,
  normalizeMessages: normalizeMessages,
  classifyFailure: classifyFailure,
  readBusinessCode: readBusinessCode,
  DEFAULT_BASE_URL: DEFAULT_BASE_URL
};
