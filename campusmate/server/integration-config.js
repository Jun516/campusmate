#!/usr/bin/env node
"use strict";

/*
 * CampusMate 本机集成配置中心（零依赖）。
 *
 * 边界：
 * - 只读写本机 campusmate/.env；不提供公网 / 多租户配置能力。
 * - GET 永不返回 Webhook、Secret、API Key、AppSecret 明文，只返回 hasXxx 与非敏感字段。
 * - 白名单 key，禁止改 HOST / PORT / LOCAL_TOKEN / DATA_DIR，避免误操作锁死服务。
 * - 写入保留原注释、空行、未知 key 与顺序；临时文件 + rename 原子替换。
 * - 不自动重启进程，保存后由用户手动重启 node server/index.js。
 */

const fs = require("fs");
const path = require("path");

const DEFAULT_ENV_FILE = path.join(__dirname, "..", ".env");
const ENV_FILE_LABEL = ".env";

// Windows 上 rename 偶发 EPERM/EBUSY/EACCES，做有限同步重试。
const RENAME_RETRY_DELAYS = [20, 40, 80, 160, 320];
const RETRYABLE_FS_CODES = ["EPERM", "EBUSY", "EACCES"];
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const SECRET_MAX = 4096;
const GENERIC_MAX = 2048;
const MODEL_RE = /^[A-Za-z0-9._:\/-]{1,128}$/;
const QQ_APP_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const QQ_OPENID_RE = /^[A-Za-z0-9_-]{1,256}$/;
const FEISHU_HOST_RE = /(^|\.)(feishu\.cn|larksuite\.com|larkoffice\.com)$/i;
const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "::1", "[::1]"];

// 每个分组只允许自己的字段，避免跨组越权写入。
const GROUPS = {
  llm: {
    label: "模型 API",
    fields: {
      baseUrl: { env: "CAMPUSMATE_LLM_BASE_URL", kind: "url" },
      apiKey: { env: "CAMPUSMATE_LLM_API_KEY", kind: "secret" },
      model: { env: "CAMPUSMATE_LLM_MODEL", kind: "model" },
      visionModel: { env: "CAMPUSMATE_VISION_MODEL", kind: "model" }
    }
  },
  feishu: {
    label: "飞书机器人",
    fields: {
      webhook: { env: "CAMPUSMATE_FEISHU_WEBHOOK", kind: "feishu-webhook" },
      secret: { env: "CAMPUSMATE_FEISHU_SECRET", kind: "secret" }
    }
  },
  qq: {
    label: "QQ 机器人",
    fields: {
      appId: { env: "CAMPUSMATE_QQ_APP_ID", kind: "qq-app-id" },
      appSecret: { env: "CAMPUSMATE_QQ_APP_SECRET", kind: "secret" },
      groupOpenId: { env: "CAMPUSMATE_QQ_GROUP_OPENID", kind: "qq-openid" }
    }
  },
  wechat: {
    label: "微信网关",
    fields: {
      enabled: { env: "CAMPUSMATE_WECHAT_ILINK_ENABLED", kind: "bool" },
      baseUrl: { env: "CAMPUSMATE_WECHAT_ILINK_BASE_URL", kind: "url" }
    }
  }
};

const GROUP_KEYS = Object.keys(GROUPS);

function sleepSync(ms) {
  try {
    Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
  } catch (err) {
    const until = Date.now() + ms;
    while (Date.now() < until) { /* 兜底自旋 */ }
  }
}

function text(value) {
  return String(value == null ? "" : value).trim();
}

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function truthy(value) {
  return /^(1|true|yes|on)$/i.test(text(value));
}

function invalid(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

// 与 config.js 的 parseEnvFile 保持一致的取值规则（去掉成对引号，先出现者优先）。
function parseEnvText(content) {
  const values = Object.create(null);
  const present = Object.create(null);
  String(content == null ? "" : content).split(/\r?\n/).forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return;
    const at = trimmed.indexOf("=");
    if (at <= 0) return;
    const key = trimmed.slice(0, at).trim();
    let value = trimmed.slice(at + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    present[key] = true;
    if (!has(values, key)) values[key] = value;
  });
  return { values: values, present: present };
}

function readEnvFile(file) {
  let content = "";
  try {
    if (fs.existsSync(file)) content = fs.readFileSync(file, "utf8");
  } catch (err) {
    content = "";
  }
  const parsed = parseEnvText(content);
  return { content: content, values: parsed.values, present: parsed.present };
}

function encodeValue(value) {
  const raw = String(value == null ? "" : value);
  if (raw.indexOf('"') < 0 && raw.indexOf("'") < 0) return raw;
  return '"' + raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function lineKey(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed || trimmed.startsWith("#")) return "";
  const at = trimmed.indexOf("=");
  if (at <= 0) return "";
  return trimmed.slice(0, at).trim();
}

function updateEnvText(content, changes) {
  const source = String(content == null ? "" : content);
  const eol = source.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  const lines = source === "" ? [] : source.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();

  const seen = Object.create(null);
  const updated = lines.map((line) => {
    const key = lineKey(line);
    if (!key || !has(changes, key)) return line;
    seen[key] = true;
    return key + "=" + encodeValue(changes[key]);
  });

  Object.keys(changes).forEach((key) => {
    if (!seen[key]) updated.push(key + "=" + encodeValue(changes[key]));
  });

  let output = updated.join(eol);
  if (updated.length) output += eol;
  return output;
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + "." + process.pid + "." + Date.now() + ".tmp";
  try {
    fs.writeFileSync(temp, content, "utf8");
    for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS.length; attempt += 1) {
      try {
        fs.renameSync(temp, file);
        return true;
      } catch (err) {
        const code = String((err && err.code) || "");
        if (RETRYABLE_FS_CODES.indexOf(code) < 0 || attempt >= RENAME_RETRY_DELAYS.length) throw err;
        sleepSync(RENAME_RETRY_DELAYS[attempt]);
      }
    }
    return true;
  } finally {
    try {
      if (fs.existsSync(temp)) fs.rmSync(temp, { force: true });
    } catch (err) {
      /* 清理临时文件失败不阻断 */
    }
  }
}

function validateUrl(value, options) {
  const opts = options || {};
  let parsed;
  try {
    parsed = new URL(value);
  } catch (err) {
    throw invalid("URL 格式不合法：" + value);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw invalid("URL 只支持 https（本机模型可用 http://127.0.0.1 或 http://localhost）");
  }
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.indexOf(parsed.hostname) < 0) {
    throw invalid("http 地址只允许 127.0.0.1 / localhost；其他地址请使用 https");
  }
  if (opts.feishu) {
    if (parsed.protocol !== "https:") throw invalid("飞书 Webhook 必须使用 https");
    if (!FEISHU_HOST_RE.test(parsed.hostname)) {
      throw invalid("飞书 Webhook 域名必须是飞书 / Lark 官方域名（feishu.cn / larksuite.com）");
    }
  }
  if (parsed.username || parsed.password) {
    throw invalid("URL 不能包含账号密码");
  }
  if (value.length > GENERIC_MAX) throw invalid("URL 过长");
  return parsed;
}

function validateBool(value) {
  if (value === true) return "1";
  if (value === false) return "0";
  const raw = text(value).toLowerCase();
  if (raw === "1" || raw === "true") return "1";
  if (raw === "0" || raw === "false") return "0";
  throw invalid("布尔值只接受 1 / 0 / true / false");
}

function validateValue(field, rawValue) {
  const value = text(rawValue);
  if (value.length > SECRET_MAX) throw invalid("配置值过长（最多 " + SECRET_MAX + " 字符）");
  if (/[\r\n]/.test(value) || CONTROL_CHARS.test(value)) {
    throw invalid("配置值不能包含换行符或控制字符（防止注入额外环境变量）");
  }
  if (!value) return "";

  switch (field.kind) {
    case "secret":
      return value;
    case "bool":
      return validateBool(rawValue);
    case "model":
      if (!MODEL_RE.test(value)) throw invalid("模型名只允许字母、数字、点、下划线、冒号、斜杠和短横线");
      return value;
    case "qq-app-id":
      if (!QQ_APP_ID_RE.test(value)) throw invalid("QQ AppID 只允许字母、数字、下划线和短横线（1–128 位）");
      return value;
    case "qq-openid":
      if (!QQ_OPENID_RE.test(value)) throw invalid("QQ 群 OpenID 只允许字母、数字、下划线和短横线（1–256 位）");
      return value;
    case "feishu-webhook":
      validateUrl(value, { feishu: true });
      return value;
    case "url":
      validateUrl(value, { feishu: false });
      return value;
    default:
      throw invalid("未知字段类型");
  }
}

function fieldByEnv(group, envKey) {
  const fields = GROUPS[group].fields;
  const names = Object.keys(fields);
  for (let i = 0; i < names.length; i += 1) {
    if (fields[names[i]].env === envKey) return names[i];
  }
  return "";
}

function groupReady(group, env) {
  const read = (key) => text(env[key]);
  if (group === "llm") {
    return Boolean(read("CAMPUSMATE_LLM_BASE_URL") && read("CAMPUSMATE_LLM_API_KEY") && read("CAMPUSMATE_LLM_MODEL"));
  }
  if (group === "feishu") return Boolean(read("CAMPUSMATE_FEISHU_WEBHOOK"));
  if (group === "qq") {
    return Boolean(read("CAMPUSMATE_QQ_APP_ID") && read("CAMPUSMATE_QQ_APP_SECRET") && read("CAMPUSMATE_QQ_GROUP_OPENID"));
  }
  if (group === "wechat") return truthy(read("CAMPUSMATE_WECHAT_ILINK_ENABLED"));
  return false;
}

function groupPayload(group, file, running) {
  const fields = GROUPS[group].fields;
  const fileValue = (name) => (file.present[fields[name].env] ? text(file.values[fields[name].env]) : "");
  const runningValue = (name) => text(running[fields[name].env]);

  let pendingRestart = false;
  Object.keys(fields).forEach((name) => {
    const envKey = fields[name].env;
    if (!file.present[envKey]) return;
    if (text(file.values[envKey]) !== runningValue(name)) pendingRestart = true;
  });

  if (group === "llm") {
    return {
      configured: groupReady(group, running),
      pendingRestart: pendingRestart,
      baseUrl: fileValue("baseUrl"),
      model: fileValue("model"),
      visionModel: fileValue("visionModel"),
      hasApiKey: Boolean(fileValue("apiKey") || runningValue("apiKey"))
    };
  }
  if (group === "feishu") {
    return {
      configured: groupReady(group, running),
      pendingRestart: pendingRestart,
      hasWebhook: Boolean(fileValue("webhook") || runningValue("webhook")),
      hasSecret: Boolean(fileValue("secret") || runningValue("secret"))
    };
  }
  if (group === "qq") {
    return {
      configured: groupReady(group, running),
      pendingRestart: pendingRestart,
      appId: fileValue("appId"),
      groupOpenId: fileValue("groupOpenId"),
      hasAppSecret: Boolean(fileValue("appSecret") || runningValue("appSecret"))
    };
  }
  return {
    configured: groupReady(group, running),
    pendingRestart: pendingRestart,
    enabled: truthy(file.present[fields.enabled.env] ? fileValue("enabled") : runningValue("enabled")),
    baseUrl: fileValue("baseUrl")
  };
}

function buildSnapshot(file, running) {
  const groups = {};
  let restartRequired = false;
  GROUP_KEYS.forEach((group) => {
    const payload = groupPayload(group, file, running);
    if (payload.pendingRestart) restartRequired = true;
    groups[group] = payload;
  });
  return {
    ok: true,
    envFile: ENV_FILE_LABEL,
    restartRequired: restartRequired,
    groups: groups
  };
}

function createIntegrationConfig(options) {
  const opts = options || {};
  const envFile = opts.envFile ? path.resolve(opts.envFile) : DEFAULT_ENV_FILE;
  const envSource = () => opts.env || process.env;

  function get() {
    return buildSnapshot(readEnvFile(envFile), envSource());
  }

  function update(body) {
    const payload = body && typeof body === "object" && !Array.isArray(body) ? body : {};
    const group = text(payload.group);
    if (GROUP_KEYS.indexOf(group) < 0) {
      throw invalid("未知配置分组：只支持 llm / feishu / qq / wechat");
    }
    const fields = GROUPS[group].fields;
    const values = payload.values == null ? {} : payload.values;
    if (typeof values !== "object" || Array.isArray(values)) {
      throw invalid("values 必须是对象");
    }

    const changes = Object.create(null);
    const filled = Object.create(null);
    Object.keys(values).forEach((name) => {
      if (!has(fields, name)) {
        throw invalid("配置分组 " + group + " 不支持字段：" + name);
      }
      const raw = values[name];
      if (typeof raw === "object" && raw !== null) {
        throw invalid("字段 " + name + " 必须是字符串或布尔值");
      }
      // 空字符串表示保留原值，只有显式 clear 才清空。
      if (text(raw) === "") return;
      changes[fields[name].env] = validateValue(fields[name], raw);
      filled[name] = true;
    });

    const clearList = payload.clear == null ? [] : payload.clear;
    const clears = Array.isArray(clearList) ? clearList : [clearList];
    clears.forEach((item) => {
      const name = text(item);
      if (!name) return;
      const fieldName = has(fields, name) ? name : fieldByEnv(group, name);
      if (!fieldName) {
        throw invalid("配置分组 " + group + " 不支持清除字段：" + name);
      }
      // S8.1.1：同一字段同时有新值和清除意图时拒绝，避免 clear 覆盖新值。
      if (filled[fieldName]) {
        throw invalid("同一字段不能同时填写新值并清除：" + fieldName);
      }
      changes[fields[fieldName].env] = "";
    });

    if (!Object.keys(changes).length) {
      return { status: 200, data: Object.assign(get(), { changed: false }) };
    }

    const current = readEnvFile(envFile);
    const nextText = updateEnvText(current.content, changes);
    try {
      writeAtomic(envFile, nextText);
    } catch (err) {
      return {
        status: 500,
        data: {
          ok: false,
          error: "写入 .env 失败（本地账目未受影响）：" + (err && err.message ? err.message : "未知错误")
        }
      };
    }

    return {
      status: 200,
      data: Object.assign(get(), {
        changed: true,
        restartRequired: true,
        message: "已写入 " + ENV_FILE_LABEL + "。保存后在 Node 终端 Ctrl+C，再运行 node server/index.js；重启后再用现有测试推送。"
      })
    };
  }

  return {
    envFile: envFile,
    get: get,
    update: update
  };
}

module.exports = {
  GROUPS: GROUPS,
  createIntegrationConfig: createIntegrationConfig,
  parseEnvText: parseEnvText,
  updateEnvText: updateEnvText,
  validateValue: validateValue
};
