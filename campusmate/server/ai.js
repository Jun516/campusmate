#!/usr/bin/env node
"use strict";

/*
 * S6 大模型与视觉 OCR 代理。
 *
 * 安全与降级：
 * - Key 只存在于服务端 cfg.llm.apiKey，绝不写进请求体、日志或错误信息。
 * - 未配置 / 网络失败 / 超时 / 上游非 2xx / 非法 JSON 一律返回 fallback:true，由前端回退 parser.answerLocal()。
 * - 模型输出只能变成「回复文本 + 待确认草稿」，不会在服务端写入任何账目。
 * - 小票图片只在内存中转发给视觉模型，不落盘。
 */

const shared = require("./shared.js");

// S7.3：允许分类 = 内置分类 + 请求携带的自定义分类（只做白名单，模型不能创建新分类）。
function allowedCategories(body) {
  const base = shared.load().categories.slice();
  const custom = [];
  if (body && Array.isArray(body.categories)) custom.push.apply(custom, body.categories);
  if (body && body.state && body.state.finance && Array.isArray(body.state.finance.customCategories)) {
    custom.push.apply(custom, body.state.finance.customCategories);
  }
  custom.forEach((name) => {
    if (typeof name !== "string") return;
    const value = name.trim();
    if (!value || value.length > 8) return;
    if (base.indexOf(value) < 0) base.push(value);
  });
  return base;
}

function chatSystemPrompt(categories) {
  return [
    "你是 CampusMate 校园记账与学习管家。",
    "只输出一个 JSON 对象，不要 Markdown 代码块、不要额外解释。",
    '格式：{"reply":"不超过 120 字的回答","suggestion":null}',
    '或：{"reply":"回答","suggestion":{"note":"事由","amountYuan":"18.50","category":"餐饮","date":"YYYY-MM-DD"}}',
    "分类只能从以下已有分类中选择，不能新建分类：" + categories.join("、") + "。",
    "只有用户明确表达一笔支出时才给 suggestion；金额是元的字符串，最多两位小数；不确定就用 null。",
    "不要输出密钥、银行卡号、完整链接或与校园记账/学习无关的隐私信息。"
  ].join("\n");
}

// S6.6 微信受限问答：只做只读回答 + 记账建议，明确禁止执行任何写操作。
function wechatSystemPrompt(categories) {
  return [
    "你是 CampusMate 微信助手，只服务校园记账与学习相关的只读问答。",
    "你不能执行任何写操作：记账、删除、任务勾选、导入、恢复、修改设置都不行，也不能声称已经写入账本。",
    "如果用户要求任务、日记、规矩、删除、导入、恢复等写操作，必须回答“目前微信只支持查询和记账草稿确认”。",
    "只输出一个 JSON 对象，不要 Markdown 代码块、不要额外解释：",
    '{"reply":"不超过 100 字的回答","suggestion":null}',
    '或 {"reply":"回答","suggestion":{"note":"事由","amountYuan":"18.50","category":"餐饮","date":"YYYY-MM-DD"}}',
    "分类只能从以下已有分类中选择，不能新建分类：" + categories.join("、") + "。",
    "只有用户明确表达一笔支出时才给 suggestion；金额是元的字符串，最多两位小数；不确定就用 null。",
    "suggestion 只是待用户确认的草稿，必须提醒用户在微信里发送「确认 编号」才会入账。",
    "不要输出密钥、token、用户 ID、context_token、银行卡号、完整链接或与校园记账/学习无关的隐私信息。"
  ].join("\n");
}

function ocrSystemPrompt(categories) {
  return [
    "你是小票 OCR 结构化助手。只输出一个 JSON 对象，不要 Markdown 代码块。",
    '格式：{"merchant":"商户名或 null","date":"YYYY-MM-DD 或 null","totalYuan":"28.50 或 null",',
    '"items":[{"name":"商品名","amountYuan":"9.90","category":"餐饮"}],"confidence":0.0到1.0,"warnings":[]}',
    "金额一律用元的字符串，最多两位小数；看不清就不要编造，无法识别时输出 {\"items\":[]}。",
    "分类只能从以下已有分类中选择，不能新建分类：" + categories.join("、") + "。"
  ].join("\n");
}

const SUMMARY_KEYS = [
  "today",
  "budgetCents",
  "spentCents",
  "spentTodayCents",
  "remainingCents",
  "topCategory",
  "urgentCount",
  "pendingCount",
  "draftCount",
  "studyHours",
  "weeklyGoalHours",
  "tasksDone",
  "tasksTotal",
  "ledgerCount"
];

function sanitize(message) {
  return String(message == null ? "" : message)
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, "Bearer ***")
    .replace(/\bsk-[A-Za-z0-9_\-]{8,}\b/g, "sk-***")
    .replace(/https?:\/\/[^\s"']+/gi, "[已隐藏地址]")
    .slice(0, 240);
}

function pickSummary(raw) {
  const output = {};
  SUMMARY_KEYS.forEach((key) => {
    const value = raw && raw[key];
    if (typeof value === "number" && Number.isFinite(value)) output[key] = value;
    else if (typeof value === "string" && value.length <= 40) output[key] = value;
  });
  return output;
}

function endpoint(baseUrl, suffix) {
  const base = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!base) return "";
  if (/\/chat\/completions$/i.test(base)) return base;
  return base + suffix;
}

function withTimeout(promise, ms, onTimeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const error = new Error("timeout");
      error.code = "timeout";
      reject(error);
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
    if (typeof onTimeout === "function") onTimeout(timer);
  });
}

async function postJson(cfg, url, payload, timeoutMs) {
  const impl = cfg.fetchImpl || (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null);
  if (typeof impl !== "function") {
    const error = new Error("no-fetch");
    error.code = "no-fetch";
    throw error;
  }

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const request = impl(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + cfg.llm.apiKey
    },
    body: JSON.stringify(payload),
    signal: controller ? controller.signal : undefined
  });

  let timer = null;
  try {
    const response = await withTimeout(request, timeoutMs, (handle) => {
      timer = handle;
    });
    const text = await withTimeout(response.text(), timeoutMs, () => {});
    return { response: response, text: text };
  } catch (err) {
    if (controller && err && err.code === "timeout") {
      try {
        controller.abort();
      } catch (abortErr) {
        /* 忽略中断异常 */
      }
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function extractJson(text) {
  let raw = String(text == null ? "" : text).trim();
  if (!raw) return null;
  raw = raw.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch (err) {
    return null;
  }
}

function validateSuggestion(raw, categories) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const note = String(raw.note || raw.merchant || "").trim().slice(0, 40);
  if (!note) return null;

  const amountSource = raw.amountYuan != null ? raw.amountYuan : (raw.amount != null ? raw.amount : "");
  const amount = shared.load().parser.amountToCents(String(amountSource));
  if (!amount.ok) return null;

  const lib = shared.load();
  const allowed = Array.isArray(categories) && categories.length ? categories : lib.categories;
  const category = allowed.indexOf(raw.category) >= 0
    ? raw.category
    : lib.parser.detectCategory(note, null, allowed);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || "")) ? raw.date : lib.seed.todayISO(0);

  return {
    note: note,
    amountCents: amount.cents,
    category: category,
    date: date
  };
}

function fallback(reason, message) {
  return {
    ok: true,
    fallback: true,
    reason: reason,
    error: sanitize(message),
    reply: "",
    suggestion: null
  };
}

async function chat(cfg, body) {
  if (!cfg.llm.configured) {
    return {
      status: 200,
      data: fallback("not-configured", "未配置大模型（CAMPUSMATE_LLM_API_KEY / BASE_URL / MODEL），已回退本地规则问答。")
    };
  }

  const message = String((body && body.message) || "").trim();
  if (!message) return { status: 400, data: { ok: false, error: "message 不能为空" } };
  if (message.length > 200) return { status: 400, data: { ok: false, error: "单条消息最多 200 字" } };

  // S7.3：带 state / categories 时把自定义分类追加到提示与归一化白名单。
  const categories = allowedCategories(body);
  const payload = {
    model: cfg.llm.model,
    temperature: 0.3,
    max_tokens: 400,
    messages: [
      { role: "system", content: chatSystemPrompt(categories) },
      {
        role: "user",
        content: JSON.stringify({ question: message, context: pickSummary(body && body.summary) })
      }
    ]
  };

  let result;
  try {
    result = await postJson(cfg, endpoint(cfg.llm.baseUrl, "/chat/completions"), payload, cfg.aiTimeoutMs);
  } catch (err) {
    if (err && (err.code === "timeout" || err.name === "AbortError")) {
      return { status: 200, data: fallback("timeout", "模型调用超时，已回退本地规则问答。") };
    }
    return { status: 200, data: fallback("upstream-error", "模型请求失败（网络不可用或地址不可达），已回退本地规则问答。") };
  }

  if (!result.response || !result.response.ok) {
    const status = result.response ? result.response.status : 0;
    return { status: 200, data: fallback("upstream-status", "上游模型返回 HTTP " + status + "，已回退本地规则问答。") };
  }

  // OpenAI 兼容响应：choices[0].message.content
  let rawContent = "";
  if (result.text) {
    const envelope = (() => {
      try {
        return JSON.parse(result.text);
      } catch (err) {
        return null;
      }
    })();
    if (envelope && Array.isArray(envelope.choices) && envelope.choices[0] && envelope.choices[0].message) {
      rawContent = String(envelope.choices[0].message.content || "");
    }
  }

  if (!rawContent.trim()) {
    return { status: 200, data: fallback("invalid-response", "模型未返回可用内容，已回退本地规则问答。") };
  }

  const modelJson = extractJson(rawContent);
  let reply = "";
  let suggestion = null;

  if (modelJson && typeof modelJson === "object") {
    reply = String(modelJson.reply || "").trim();
    suggestion = validateSuggestion(modelJson.suggestion || modelJson.expense || null, categories);
  }
  if (!reply) reply = rawContent.trim();
  if (!reply) {
    return { status: 200, data: fallback("invalid-response", "模型返回内容为空，已回退本地规则问答。") };
  }

  return {
    status: 200,
    data: {
      ok: true,
      fallback: false,
      source: "llm",
      model: cfg.llm.model,
      reply: sanitize(reply),
      suggestion: suggestion
    }
  };
}

/*
 * S6.6 微信侧受限问答：复用同一套密钥 / 请求 / 超时处理，只返回
 * { ok, reply, suggestion }，绝不写入任何账目。
 * - 强制 JSON 响应；非法 JSON、空回复、超时、网络错误都返回 ok:false，由网关降级为本地帮助。
 * - 上下文只接受调用方传入的派生摘要和短期历史（不含账本明细、token、原始用户 ID）。
 */
async function wechatReply(cfg, options) {
  const opts = options || {};
  if (!cfg.llm.configured) {
    return { ok: false, fallback: true, reason: "not-configured", error: "未配置大模型，已回退微信本地帮助。" };
  }

  const question = String(opts.question || "").trim();
  if (!question) return { ok: false, fallback: true, reason: "empty", error: "消息为空，已回退本地帮助。" };
  const trimmed = question.length > 200 ? question.slice(0, 200) : question;

  const categories = allowedCategories(opts);
  const messages = [{ role: "system", content: wechatSystemPrompt(categories) }];
  const history = Array.isArray(opts.history) ? opts.history.slice(-12) : [];
  history.forEach((item) => {
    const role = item && item.role === "assistant" ? "assistant" : "user";
    const content = String((item && item.content) || "").slice(0, 240);
    if (content) messages.push({ role: role, content: content });
  });
  messages.push({
    role: "user",
    content: JSON.stringify({ question: trimmed, context: pickSummary(opts.summary) })
  });

  const payload = {
    model: cfg.llm.model,
    temperature: 0.2,
    max_tokens: 300,
    messages: messages
  };

  const configuredTimeout = Number(cfg.wechatAiTimeoutMs) || 8000;
  const hardCap = Number(cfg.aiTimeoutMs) || 15000;
  const requested = Number(opts.timeoutMs) || configuredTimeout;
  const timeoutMs = Math.max(1500, Math.min(requested, hardCap));

  let result;
  try {
    result = await postJson(cfg, endpoint(cfg.llm.baseUrl, "/chat/completions"), payload, timeoutMs);
  } catch (err) {
    const timedOut = Boolean(err && (err.code === "timeout" || err.name === "AbortError"));
    return {
      ok: false,
      fallback: true,
      reason: timedOut ? "timeout" : "upstream-error",
      error: timedOut ? "微信问答模型超时，已回退本地帮助。" : "微信问答模型请求失败，已回退本地帮助。"
    };
  }

  if (!result.response || !result.response.ok) {
    return {
      ok: false,
      fallback: true,
      reason: "upstream-status",
      error: "微信问答模型返回 HTTP " + (result.response ? result.response.status : 0) + "，已回退本地帮助。"
    };
  }

  let envelope = null;
  try {
    envelope = JSON.parse(result.text);
  } catch (err) {
    envelope = null;
  }
  const content = envelope && Array.isArray(envelope.choices) && envelope.choices[0] && envelope.choices[0].message
    ? String(envelope.choices[0].message.content || "")
    : "";
  const modelJson = extractJson(content);
  if (!modelJson || typeof modelJson !== "object" || Array.isArray(modelJson)) {
    return { ok: false, fallback: true, reason: "invalid-json", error: "模型返回的不是合法 JSON，已回退本地帮助。" };
  }

  const reply = sanitize(String(modelJson.reply || "").trim()).slice(0, 200);
  if (!reply) {
    return { ok: false, fallback: true, reason: "empty-reply", error: "模型未返回可用回复，已回退本地帮助。" };
  }

  // 模型只能给出建议，真正入账仍由网关走草稿 + 确认 + revision 条件写入。
  const suggestion = validateSuggestion(modelJson.suggestion || null, categories);
  return { ok: true, fallback: false, reply: reply, suggestion: suggestion };
}

function parseImage(cfg, body) {
  const raw = body && (body.image || body.imageDataUrl || body.imageBase64);
  if (!raw || typeof raw !== "string") {
    return { ok: false, status: 400, error: "缺少 image 字段（PNG/JPEG/WEBP 的 Data URL）" };
  }

  let mime = "";
  let base64 = "";
  const dataUrl = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (dataUrl) {
    mime = dataUrl[1].toLowerCase();
    base64 = dataUrl[2];
  } else if (/^[A-Za-z0-9+/=\s]+$/.test(raw) && body && typeof body.mimeType === "string") {
    const declared = body.mimeType.toLowerCase();
    if (["image/png", "image/jpeg", "image/jpg", "image/webp"].indexOf(declared) < 0) {
      return { ok: false, status: 415, error: "只接受 PNG / JPEG / WEBP 图片" };
    }
    mime = declared;
    base64 = raw;
  } else {
    return { ok: false, status: 415, error: "只接受 PNG / JPEG / WEBP 的 Data URL 图片" };
  }

  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length) return { ok: false, status: 400, error: "图片内容为空" };
  if (bytes.length > cfg.ocrImageLimit) {
    return {
      ok: false,
      status: 413,
      error: "图片超过 " + Math.round(cfg.ocrImageLimit / (1024 * 1024)) + "MB 上限，请压缩后再上传"
    };
  }
  return { ok: true, mime: mime, base64: base64.replace(/\s+/g, ""), bytes: bytes.length };
}

async function receiptOcr(cfg, body) {
  if (!cfg.ocr.configured) {
    return {
      status: 503,
      data: {
        ok: false,
        configured: false,
        fallback: true,
        error: "未配置视觉模型（CAMPUSMATE_VISION_MODEL / CAMPUSMATE_LLM_API_KEY），OCR 不可用。"
      }
    };
  }

  const image = parseImage(cfg, body);
  if (!image.ok) return { status: image.status, data: { ok: false, error: image.error } };

  const categories = allowedCategories(body);
  const payload = {
    model: cfg.llm.visionModel,
    temperature: 0,
    max_tokens: 900,
    messages: [
      { role: "system", content: ocrSystemPrompt(categories) },
      {
        role: "user",
        content: [
          { type: "text", text: "请识别这张校园小票，按约定 JSON 返回商户、日期、条目与合计。" },
          { type: "image_url", image_url: { url: "data:" + image.mime + ";base64," + image.base64 } }
        ]
      }
    ]
  };

  let result;
  try {
    result = await postJson(cfg, endpoint(cfg.llm.baseUrl, "/chat/completions"), payload, cfg.ocrTimeoutMs);
  } catch (err) {
    if (err && (err.code === "timeout" || err.name === "AbortError")) {
      return { status: 504, data: { ok: false, error: "视觉模型调用超时，未生成任何账目" } };
    }
    return { status: 502, data: { ok: false, error: "视觉模型请求失败（网络不可用或地址不可达）" } };
  }

  if (!result.response || !result.response.ok) {
    return {
      status: 502,
      data: { ok: false, error: "上游视觉模型返回 HTTP " + (result.response ? result.response.status : 0) }
    };
  }

  let envelope = null;
  try {
    envelope = JSON.parse(result.text);
  } catch (err) {
    envelope = null;
  }
  const content = envelope && Array.isArray(envelope.choices) && envelope.choices[0] && envelope.choices[0].message
    ? String(envelope.choices[0].message.content || "")
    : "";
  const modelJson = extractJson(content);
  if (!modelJson) {
    return { status: 422, data: { ok: false, error: "视觉模型返回的不是合法 JSON，未生成任何账目" } };
  }

  const receipt = shared.load().parser.parseOcrResult(modelJson, { categories: categories });
  if (!receipt.ok) {
    return { status: 422, data: { ok: false, error: "OCR 结果校验失败：" + receipt.error } };
  }

  return {
    status: 200,
    data: {
      ok: true,
      fallback: false,
      source: "vision-model",
      model: cfg.llm.visionModel,
      receipt: {
        merchant: receipt.merchant,
        date: receipt.date,
        totalCents: receipt.totalCents,
        items: receipt.items,
        warnings: receipt.warnings,
        confidence: receipt.confidence
      }
    }
  };
}

module.exports = {
  chat: chat,
  wechatReply: wechatReply,
  receiptOcr: receiptOcr,
  sanitize: sanitize,
  validateSuggestion: validateSuggestion,
  allowedCategories: allowedCategories,
  pickSummary: pickSummary,
  extractJson: extractJson
};
