#!/usr/bin/env node
"use strict";

/*
 * S6 单向群机器人推送适配层：飞书自定义机器人 + 企业微信群机器人。
 *
 * - Webhook / secret 只存在服务端配置，响应与日志都不回显。
 * - 只做手动单向推送，不接收消息、不注册回调、不做定时调度。
 * - 标题与正文固定包含 CampusMate，兼容群机器人关键词安全设置。
 */

const crypto = require("crypto");

const MAX_LINES = 12;
const MAX_LINE_LEN = 160;
const SUMMARY_TITLE = "CampusMate · 今日摘要";
const TEST_TITLE = "CampusMate · 联通测试";

function sanitize(message) {
  return String(message == null ? "" : message)
    .replace(/https?:\/\/[^\s"']+/gi, "[已隐藏地址]")
    .replace(/\bBearer\s+\S+/gi, "Bearer ***")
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

function buildWecomPayload(title, lines) {
  const content = "### " + withTitlePrefix(title) + "\n" +
    (normalizeLines(lines).map((line) => "> " + line).join("\n") || "> CampusMate 暂无摘要");
  return { msgtype: "markdown", markdown: { content: content } };
}

function postJson(url, payload, timeoutMs, fetchImpl) {
  const impl = fetchImpl || (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null);
  if (typeof impl !== "function") {
    const error = new Error("no-fetch");
    error.code = "no-fetch";
    return Promise.reject(error);
  }

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const request = impl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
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
        const textPromise = typeof response.text === "function" ? response.text() : Promise.resolve("");
        Promise.resolve(textPromise).then(
          (text) => resolve({ response: response, text: text }),
          () => resolve({ response: response, text: "" })
        );
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function send(cfg, channel, title, lines, options) {
  const isFeishu = channel === "feishu";
  const conf = isFeishu ? cfg.notify.feishu : cfg.notify.wecom;
  if (!conf || !conf.configured) {
    return {
      status: 503,
      data: {
        ok: false,
        channel: channel,
        configured: false,
        error: (isFeishu ? "飞书" : "企业微信") + " Webhook 未配置（见 campusmate/.env.example）"
      }
    };
  }

  const safeLines = normalizeLines(lines);
  // 飞书同时支持纯文本与 Markdown 卡片：测试消息用文本，摘要用卡片。
  const format = options && options.format === "markdown" ? "markdown" : "text";
  const payload = isFeishu
    ? (format === "markdown"
        ? buildFeishuPayload(title, safeLines, conf.secret)
        : buildFeishuTextPayload(title, safeLines, conf.secret))
    : buildWecomPayload(title, safeLines);

  let result;
  try {
    result = await postJson(conf.webhook, payload, cfg.notifyTimeoutMs, cfg.fetchImpl);
  } catch (err) {
    if (err && err.code === "timeout") {
      return { status: 504, data: { ok: false, channel: channel, error: "群机器人请求超时，消息未确认送达" } };
    }
    return { status: 502, data: { ok: false, channel: channel, error: "群机器人请求失败（网络不可用或地址不可达）" } };
  }

  if (!result.response || !result.response.ok) {
    return {
      status: 502,
      data: {
        ok: false,
        channel: channel,
        error: "上游群机器人返回 HTTP " + (result.response ? result.response.status : 0)
      }
    };
  }

  let body = null;
  try {
    body = JSON.parse(result.text);
  } catch (err) {
    body = null;
  }

  if (isFeishu) {
    const code = body ? (body.code != null ? body.code : body.StatusCode) : null;
    if (code !== 0) {
      return {
        status: 502,
        data: {
          ok: false,
          channel: channel,
          error: "飞书返回错误（code=" + String(code) + "）：" + sanitize(body && (body.msg || body.StatusMessage))
        }
      };
    }
  } else {
    const code = body ? body.errcode : null;
    if (code !== 0) {
      return {
        status: 502,
        data: {
          ok: false,
          channel: channel,
          error: "企业微信返回错误（errcode=" + String(code) + "）：" + sanitize(body && body.errmsg)
        }
      };
    }
  }

  return {
    status: 200,
    data: {
      ok: true,
      channel: channel,
      delivered: true,
      title: withTitlePrefix(title),
      lines: safeLines.length,
      format: isFeishu ? format : "markdown",
      upstream: { code: 0 }
    }
  };
}

module.exports = {
  send: send,
  feishuSign: feishuSign,
  buildFeishuPayload: buildFeishuPayload,
  buildFeishuTextPayload: buildFeishuTextPayload,
  buildWecomPayload: buildWecomPayload,
  normalizeLines: normalizeLines,
  SUMMARY_TITLE: SUMMARY_TITLE,
  TEST_TITLE: TEST_TITLE
};
