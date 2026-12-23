#!/usr/bin/env node
"use strict";

/*
 * CampusMate S6 服务端配置加载（零依赖）。
 *
 * 安全边界：
 * - 真实 Key / Webhook 只从服务端 .env（或进程环境变量）读取，日志与 /api/health 只输出是否已配置。
 * - 不在任何日志里打印完整密钥、Webhook 或 Authorization。
 */

const fs = require("fs");
const path = require("path");

const APP_ROOT = path.join(__dirname, "..");
const BODY_LIMIT = 2 * 1024 * 1024;
const OCR_BODY_LIMIT = 8 * 1024 * 1024;
const OCR_IMAGE_LIMIT = 4 * 1024 * 1024;
const LOOPBACK = ["127.0.0.1", "::1", "localhost"];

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
function loadEnvFiles() {
  return parseEnvFile(path.join(APP_ROOT, ".env")) + parseEnvFile(path.join(APP_ROOT, "..", ".env"));
}

function text(value, fallback) {
  const raw = String(value == null ? "" : value).trim();
  return raw || String(fallback == null ? "" : fallback).trim();
}

function resolveDataDir(raw) {
  const value = text(raw, "server/data");
  return path.isAbsolute(value) ? value : path.join(APP_ROOT, value);
}

function number(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function buildBase() {
  const host = text(process.env.CAMPUSMATE_HOST, "127.0.0.1");
  const llmBaseUrl = text(process.env.CAMPUSMATE_LLM_BASE_URL);
  const llmApiKey = text(process.env.CAMPUSMATE_LLM_API_KEY);
  const llmModel = text(process.env.CAMPUSMATE_LLM_MODEL, "gpt-4o-mini");
  const visionModel = text(process.env.CAMPUSMATE_VISION_MODEL, llmModel);
  const feishuWebhook = text(process.env.CAMPUSMATE_FEISHU_WEBHOOK);
  const feishuSecret = text(process.env.CAMPUSMATE_FEISHU_SECRET);
  const qqAppId = text(process.env.CAMPUSMATE_QQ_APP_ID);
  const qqAppSecret = text(process.env.CAMPUSMATE_QQ_APP_SECRET);
  const qqGroupOpenId = text(process.env.CAMPUSMATE_QQ_GROUP_OPENID);
  const wechatBotToken = text(process.env.CAMPUSMATE_WECHAT_BOT_TOKEN);
  const wechatBotId = text(process.env.CAMPUSMATE_WECHAT_BOT_ID);

  return {
    // 只监听回环地址；非回环值会被强制回退，避免误暴露到局域网。
    host: LOOPBACK.indexOf(host) >= 0 ? host : "127.0.0.1",
    port: Number(process.env.CAMPUSMATE_PORT || 4180),
    token: text(process.env.CAMPUSMATE_LOCAL_TOKEN),
    dataDir: resolveDataDir(process.env.CAMPUSMATE_DATA_DIR),
    webhookEnabled: /^(1|true|yes|on)$/i.test(text(process.env.CAMPUSMATE_WEBHOOK_ENABLED)),
    llm: {
      baseUrl: llmBaseUrl,
      apiKey: llmApiKey,
      model: llmModel,
      visionModel: visionModel,
      configured: Boolean(llmBaseUrl && llmApiKey && llmModel)
    },
    ocr: {
      configured: Boolean(llmBaseUrl && llmApiKey && visionModel)
    },
    notify: {
      feishu: { webhook: feishuWebhook, secret: feishuSecret, configured: Boolean(feishuWebhook) },
      // QQ 官方机器人：AppSecret 只留在服务端；三项齐全才算已配置。
      qq: {
        appId: qqAppId,
        appSecret: qqAppSecret,
        groupOpenId: qqGroupOpenId,
        configured: Boolean(qqAppId && qqAppSecret && qqGroupOpenId)
      }
    },
    aiTimeoutMs: number(process.env.CAMPUSMATE_AI_TIMEOUT_MS, 15000),
    ocrTimeoutMs: number(process.env.CAMPUSMATE_OCR_TIMEOUT_MS, 25000),
    notifyTimeoutMs: number(process.env.CAMPUSMATE_NOTIFY_TIMEOUT_MS, 10000),
    // S6.6 微信侧模型超时必须更短：模型慢不能拖住长轮询，降级回本地帮助。
    wechatAiTimeoutMs: number(process.env.CAMPUSMATE_WECHAT_AI_TIMEOUT_MS, 8000),
    // S6.4 微信 iLink 实验性双向网关：默认关闭，只有显式启动才长轮询。
    wechat: {
      enabled: /^(1|true|yes|on)$/i.test(text(process.env.CAMPUSMATE_WECHAT_ILINK_ENABLED)),
      baseUrl: text(process.env.CAMPUSMATE_WECHAT_ILINK_BASE_URL, "https://ilinkai.weixin.qq.com"),
      botToken: wechatBotToken,
      botId: wechatBotId,
      timeoutMs: number(process.env.CAMPUSMATE_WECHAT_TIMEOUT_MS, 15000),
      pollTimeoutMs: number(process.env.CAMPUSMATE_WECHAT_POLL_TIMEOUT_MS, 35000),
      qrTimeoutMs: number(process.env.CAMPUSMATE_WECHAT_QR_TIMEOUT_MS, 35000)
    },
    bodyLimit: BODY_LIMIT,
    ocrBodyLimit: OCR_BODY_LIMIT,
    ocrImageLimit: OCR_IMAGE_LIMIT,
    fetchImpl: null,
    silent: false
  };
}

function mergeDeep(base, patch) {
  if (!patch || typeof patch !== "object") return base;
  const output = Object.assign({}, base);
  Object.keys(patch).forEach((key) => {
    const value = patch[key];
    if (value && typeof value === "object" && !Array.isArray(value) && base[key] && typeof base[key] === "object") {
      output[key] = Object.assign({}, base[key], value);
    } else if (value !== undefined) {
      output[key] = value;
    }
  });
  return output;
}

function config(overrides) {
  loadEnvFiles();
  return mergeDeep(buildBase(), overrides || {});
}

module.exports = {
  APP_ROOT: APP_ROOT,
  LOOPBACK: LOOPBACK,
  config: config,
  loadEnvFiles: loadEnvFiles,
  parseEnvFile: parseEnvFile
};
