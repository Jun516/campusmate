"use strict";

const fs = require("fs");
const path = require("path");
const notify = require("./notify.js");
const shared = require("./shared.js");

const DATA_FILE = "alert-patrol.json";
const TITLE = "CampusMate · 预警提醒";
const DEFAULT_TICK_MS = 5 * 60 * 1000;
const DEFAULT_COOLDOWN_MS = 30 * 60 * 1000;
const RETRYABLE_FS_CODES = ["EPERM", "EBUSY", "EACCES"];
const RENAME_RETRY_DELAYS = [15, 40, 90];
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";

let tmpSeq = 0;

function sleepSync(ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    /* 有限自旋，只用于 Windows 瞬时文件锁 */
  }
}

// 脱敏：去掉 URL、Webhook、token 等疑似敏感片段，只保留可展示的中文摘要。
function sanitizeMessage(message) {
  const text = String(message == null ? "" : message)
    .replace(/https?:\/\/\S+/gi, "[链接已隐藏]")
    .replace(/(webhook|secret|token|authorization|bearer)\s*[:=]\s*\S+/gi, "$1=[已隐藏]")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 120 ? text.slice(0, 120) + "…" : text;
}

// 本机本地 HH:MM：与前端 isSilentTime 使用同一时区口径，不能拿 ISO 的 UTC 片段。
function localClock(date) {
  const value = date instanceof Date ? date : new Date(date);
  const hours = String(value.getHours()).padStart(2, "0");
  const minutes = String(value.getMinutes()).padStart(2, "0");
  return hours + ":" + minutes;
}

// 巡检频率 / 冷却只接受 1–1440 的整数分钟；非法持久化值回退默认。
function parseMinutes(value) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 1440) return null;
  return value;
}

function emptyData() {
  return {
    version: 1,
    updatedAt: "",
    enabled: false,
    intervalMinutes: 5,
    cooldownMinutes: 30,
    repeatWhileMatched: false,
    lastRunAt: "",
    lastSentAt: "",
    lastErrorKind: "",
    lastErrorMessage: "",
    nextRetryAt: "",
    rules: {}
  };
}

function createAlertPatrol(options) {
  const opts = options || {};
  const cfg = opts.cfg || {};
  const store = opts.store;
  const nowFn = typeof opts.now === "function" ? opts.now : Date.now;
  const sendImpl = typeof opts.send === "function" ? opts.send : notify.send;
  const lib = opts.lib || shared.load();
  const dataFile = opts.dataFile || path.join(cfg.dataDir || path.join(__dirname, "data"), DATA_FILE);

  let configFallback = false;
  let data = loadData();
  if (Number.isFinite(opts.tickMs) && opts.tickMs > 0) {
    data.intervalMinutes = Math.max(1, Math.min(1440, Math.round(opts.tickMs / 60000)));
  }
  if (Number.isFinite(opts.cooldownMs) && opts.cooldownMs >= 0) {
    data.cooldownMinutes = Math.max(1, Math.min(1440, Math.round(opts.cooldownMs / 60000)));
  }
  let timer = null;
  let ticking = false;
  let storageErrorKind = "";

  function intervalMs() {
    return data.intervalMinutes * 60000;
  }

  function cooldownValueMs() {
    return data.cooldownMinutes * 60000;
  }

  function nowMs() {
    return Number(nowFn());
  }

  function iso(ms) {
    return new Date(ms === undefined ? nowMs() : ms).toISOString();
  }

  function feishuConfigured() {
    return Boolean(cfg.notify && cfg.notify.feishu && cfg.notify.feishu.configured);
  }

  function randomSuffix() {
    let output = "";
    for (let i = 0; i < 6; i += 1) {
      output += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    return output;
  }

  function loadRules(raw) {
    const output = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return output;
    Object.keys(raw).forEach((id) => {
      const item = raw[id];
      if (!item || typeof item !== "object" || Array.isArray(item)) return;
      if (!/^[a-z]{1,4}_[A-Za-z0-9_-]{1,40}$/.test(id)) return;
      output[id] = {
        lastMatched: item.lastMatched === true,
        lastSentAt: String(item.lastSentAt || "").slice(0, 40),
        pendingSince: String(item.pendingSince || "").slice(0, 40),
        baselineAt: String(item.baselineAt || "").slice(0, 40)
      };
    });
    return output;
  }

  function loadData() {
    const base = emptyData();
    try {
      if (!fs.existsSync(dataFile)) return base;
      const parsed = JSON.parse(fs.readFileSync(dataFile, "utf8"));
      if (!parsed || typeof parsed !== "object") return base;
      const interval = parseMinutes(parsed.intervalMinutes);
      const cooldown = parseMinutes(parsed.cooldownMinutes);
      if (interval === null || cooldown === null) configFallback = true;
      return {
        version: 1,
        updatedAt: String(parsed.updatedAt || ""),
        enabled: parsed.enabled === true,
        intervalMinutes: interval === null ? 5 : interval,
        cooldownMinutes: cooldown === null ? 30 : cooldown,
        repeatWhileMatched: parsed.repeatWhileMatched === true,
        lastRunAt: String(parsed.lastRunAt || "").slice(0, 40),
        lastSentAt: String(parsed.lastSentAt || "").slice(0, 40),
        lastErrorKind: String(parsed.lastErrorKind || ""),
        lastErrorMessage: sanitizeMessage(parsed.lastErrorMessage || ""),
        nextRetryAt: String(parsed.nextRetryAt || "").slice(0, 40),
        rules: loadRules(parsed.rules)
      };
    } catch (err) {
      try {
        fs.renameSync(dataFile, dataFile + ".corrupt-" + Date.now());
      } catch (renameErr) {
        /* 忽略备份失败 */
      }
      return base;
    }
  }

  // 临时文件 + rename；只对 Windows 瞬时文件锁做有限重试，失败写 storageErrorKind。
  function persist() {
    let temp = "";
    try {
      fs.mkdirSync(path.dirname(dataFile), { recursive: true });
      data.updatedAt = iso();
      const snapshot = {
        version: 1,
        updatedAt: data.updatedAt,
        enabled: data.enabled,
        intervalMinutes: data.intervalMinutes,
        cooldownMinutes: data.cooldownMinutes,
        repeatWhileMatched: data.repeatWhileMatched,
        lastRunAt: data.lastRunAt,
        lastSentAt: data.lastSentAt,
        lastErrorKind: data.lastErrorKind,
        lastErrorMessage: data.lastErrorMessage,
        nextRetryAt: data.nextRetryAt,
        rules: data.rules
      };
      tmpSeq += 1;
      temp = dataFile + "." + process.pid + "." + tmpSeq + "-" + randomSuffix() + ".tmp";
      fs.writeFileSync(temp, JSON.stringify(snapshot, null, 2), "utf8");
      for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS.length; attempt += 1) {
        try {
          fs.renameSync(temp, dataFile);
          storageErrorKind = "";
          return true;
        } catch (err) {
          const code = String((err && err.code) || "");
          if (RETRYABLE_FS_CODES.indexOf(code) < 0 || attempt >= RENAME_RETRY_DELAYS.length) break;
          sleepSync(RENAME_RETRY_DELAYS[attempt]);
        }
      }
      storageErrorKind = "storage-rename";
      return false;
    } catch (err) {
      storageErrorKind = "storage-write";
      return false;
    } finally {
      if (temp) {
        try {
          if (fs.existsSync(temp)) fs.rmSync(temp, { force: true });
        } catch (err) {
          /* 清理临时文件失败不阻断 */
        }
      }
    }
  }

  function ruleStates() {
    return Object.keys(data.rules).map((id) => ({
      id: id,
      lastMatched: data.rules[id].lastMatched,
      lastSentAt: data.rules[id].lastSentAt,
      pendingSince: data.rules[id].pendingSince
    }));
  }

  function status(reference) {
    const now = reference instanceof Date ? reference : new Date(reference === undefined ? nowMs() : reference);
    const pendingCount = Object.keys(data.rules).filter((id) => data.rules[id].pendingSince).length;
    return {
      ok: true,
      enabled: data.enabled,
      channel: "feishu",
      feishuConfigured: feishuConfigured(),
      serverTime: iso(now.getTime()),
      intervalMinutes: data.intervalMinutes,
      cooldownMinutes: data.cooldownMinutes,
      repeatWhileMatched: data.repeatWhileMatched,
      lastRunAt: data.lastRunAt,
      lastSentAt: data.lastSentAt,
      lastErrorKind: configFallback && !data.lastErrorKind ? "config-fallback" : data.lastErrorKind,
      lastErrorMessage: configFallback && !data.lastErrorMessage
        ? "巡检运行配置无效，已回退默认：每 5 分钟巡检 / 30 分钟冷却"
        : data.lastErrorMessage,
      nextRetryAt: data.nextRetryAt,
      pendingCount: pendingCount,
      rules: ruleStates(),
      localOnly: true,
      storageError: Boolean(storageErrorKind),
      note: "自动巡检由本机 Node 进程每 " + data.intervalMinutes + " 分钟执行，冷却 " +
        data.cooldownMinutes + " 分钟；关闭终端 / 电脑休眠后不会在后台巡检。只推送飞书，QQ 与微信不参与自动预警。"
    };
  }

  function restartTimer() {
    if (!timer) return;
    stop();
    start();
  }

  function configure(body) {
    const input = body || {};
    if (Object.prototype.hasOwnProperty.call(input, "enabled") && typeof input.enabled !== "boolean") {
      return { status: 400, data: { ok: false, error: "enabled 必须是布尔值" } };
    }
    const hasInterval = Object.prototype.hasOwnProperty.call(input, "intervalMinutes");
    const hasCooldown = Object.prototype.hasOwnProperty.call(input, "cooldownMinutes");
    const hasRepeat = Object.prototype.hasOwnProperty.call(input, "repeatWhileMatched");
    const interval = hasInterval ? parseMinutes(input.intervalMinutes) : null;
    const cooldown = hasCooldown ? parseMinutes(input.cooldownMinutes) : null;
    if (hasInterval && interval === null) {
      return { status: 400, data: { ok: false, error: "巡检间隔必须是 1–1440 之间的整数分钟" } };
    }
    if (hasCooldown && cooldown === null) {
      return { status: 400, data: { ok: false, error: "预警冷却必须是 1–1440 之间的整数分钟" } };
    }
    if (hasRepeat && typeof input.repeatWhileMatched !== "boolean") {
      return { status: 400, data: { ok: false, error: "repeatWhileMatched 必须是布尔值" } };
    }
    const nextEnabled = typeof input.enabled === "boolean" ? input.enabled : data.enabled;
    if (nextEnabled && !feishuConfigured()) {
      return {
        status: 503,
        data: {
          ok: false,
          configured: false,
          error: "飞书 Webhook 未配置：请先在 campusmate/.env 填写 CAMPUSMATE_FEISHU_WEBHOOK 并重启 node server/index.js，再开启自动巡检"
        }
      };
    }
    const intervalChanged = hasInterval && interval !== data.intervalMinutes;
    data.enabled = nextEnabled;
    if (hasInterval) data.intervalMinutes = interval;
    if (hasCooldown) data.cooldownMinutes = cooldown;
    if (hasRepeat) data.repeatWhileMatched = input.repeatWhileMatched;
    configFallback = false;
    if (!persist()) {
      return {
        status: 500,
        data: {
          ok: false,
          error: "自动巡检设置已在内存中更新，但本机运行状态保存失败：重启后可能丢失，请稍后重试或查看服务端日志"
        }
      };
    }
    // 只重建定时器，不立即触发巡检；已有去重状态与 lastSentAt 保持不变。
    if (intervalChanged) restartTimer();
    return { status: 200, data: status() };
  }

  function resetDedupe() {
    data.rules = {};
    data.lastSentAt = "";
    data.lastErrorKind = "";
    data.lastErrorMessage = "";
    data.nextRetryAt = "";
    if (!persist()) {
      return {
        status: 500,
        data: { ok: false, error: "巡检去重状态已在内存中重置，但本机运行状态保存失败：请稍后重试" }
      };
    }
    const payload = status();
    payload.reset = true;
    return { status: 200, data: payload };
  }

  function readState() {
    const current = store && typeof store.read === "function" ? store.read() : null;
    return current ? current.state : null;
  }

  function conditionOf(rule) {
    if (!rule || rule.parseStatus !== "ready" || !rule.condition) return null;
    const c = rule.condition;
    const metrics = ["budget_remaining", "today_spent", "month_spent", "renewal_due_within_days"];
    const operators = ["lt", "lte", "gt", "gte"];
    if (metrics.indexOf(c.metric) < 0 || operators.indexOf(c.operator) < 0) return null;
    if (c.metric === "renewal_due_within_days" && c.operator !== "lte") return null;
    if (!Number.isInteger(c.threshold)) return null;
    return c;
  }

  // 飞书业务码 19001（token 无效）/ 19021（签名校验失败）与 HTTP 401/403 都属于配置错误，不做网络重试。
  const FEISHU_CONFIG_CODES = [19001, 19021];
  const CONFIG_ERROR_TEXT = "飞书 Webhook 或签名配置无效，请检查 .env 后重启服务";

  function classifyFailure(result) {
    const status = Number(result && result.status) || 0;
    const upstream = Number(result && result.data && result.data.upstreamCode) || 0;
    if (FEISHU_CONFIG_CODES.indexOf(upstream) >= 0 || status === 401 || status === 403) {
      return { kind: "config", retryable: false, message: CONFIG_ERROR_TEXT };
    }
    if (status === 400 || status === 404) {
      return { kind: "config", retryable: false, message: CONFIG_ERROR_TEXT };
    }
    return { kind: "network", retryable: true, message: "" };
  }

  function buildLines(items) {
    return items.map((item) => {
      const prefix = item.high ? "【高优】" : "";
      const conditionText = lib.model.alertRuleText(item.condition);
      const actual = item.result && item.result.actualText ? item.result.actualText : "";
      return prefix + item.rule.text + "（条件：" + conditionText + (actual ? "；当前：" + actual : "") + "）";
    });
  }

  // 一次巡检验证 + 发送；manual=true 时绕过「必须从未命中变为命中」的边沿限制。
  async function patrol(reference, patrolOpts) {
    const options = patrolOpts || {};
    const manual = options.manual === true;
    const now = reference instanceof Date ? reference : new Date(reference === undefined ? nowMs() : reference);
    const nowValue = now.getTime();

    if (!data.enabled && !manual) return { skipped: "disabled" };
    if (!feishuConfigured()) return { skipped: "not-configured" };
    // 自动 tick 遵守失败退避；手动 run-now 允许修复配置后立即重试（仍受冷却约束）。
    if (!manual && data.nextRetryAt) {
      const retryMs = Date.parse(data.nextRetryAt);
      if (Number.isFinite(retryMs) && retryMs > nowValue) return { skipped: "backoff" };
    }

    const state = readState();
    if (!state) {
      data.lastErrorKind = "no-state";
      data.lastErrorMessage = "本地还没有同步存档：请先在 CampusMate 页面保存一次状态";
      persist();
      return { skipped: "no-state" };
    }

    const rules = state.messenger && Array.isArray(state.messenger.rules) ? state.messenger.rules : [];
    const results = lib.model.evaluateAlertRules(state, { now: now });
    const resultById = {};
    results.forEach((item) => { resultById[item.ruleId] = item; });

    const candidateIds = rules
      .filter((rule) => rule.enabled !== false && conditionOf(rule))
      .map((rule) => rule.id);
    const ruleById = {};
    rules.forEach((rule) => { ruleById[rule.id] = rule; });

    // 第一次看到某条规矩时只建立基线，避免启动即轰炸（repeatWhileMatched 也不能绕过）。
    let baselineOnly = false;
    const baselineIds = {};
    candidateIds.forEach((id) => {
      if (data.rules[id]) return;
      const result = resultById[id];
      data.rules[id] = {
        lastMatched: Boolean(result && result.matched),
        lastSentAt: "",
        pendingSince: "",
        // 只有基线时就命中的规则需要从基线开始算冷却；基线未命中时后续穿越属于新事件。
        baselineAt: result && result.matched ? iso(nowValue) : ""
      };
      baselineIds[id] = true;
      baselineOnly = true;
    });

    const dnd = state.messenger && state.messenger.dnd ? state.messenger.dnd : {};
    const silent = lib.model.isSilentTime(dnd.start, dnd.end, localClock(now));
    const counts = { matched: 0, sent: 0, deferred: 0, skipped: 0, cooldown: 0, baseline: baselineOnly ? candidateIds.length : 0 };
    const outbound = [];

    candidateIds.forEach((id) => {
      const rule = ruleById[id];
      const condition = conditionOf(rule);
      const result = resultById[id];
      const tracker = data.rules[id];
      const matched = Boolean(result && result.matched);
      // 本轮刚建立的基线：自动 tick 无论是否开启重复提醒都只记状态，不发送。
      if (baselineIds[id] && !manual) {
        counts.skipped += 1;
        if (matched) counts.matched += 1;
        return;
      }
      if (!matched) {
        // 恢复未命中：清 pending 并重新武装；首次基线未发送时清掉 baselineAt，让新穿越按新事件处理。
        tracker.lastMatched = false;
        tracker.pendingSince = "";
        if (!tracker.lastSentAt) tracker.baselineAt = "";
        counts.skipped += 1;
        return;
      }
      counts.matched += 1;
      const high = condition.severity === "high";
      const lastSentMs = tracker.lastSentAt ? Date.parse(tracker.lastSentAt) : 0;
      const baselineMs = tracker.baselineAt ? Date.parse(tracker.baselineAt) : 0;
      // 自动 tick 对「从未发送过」的基线规则从 baselineAt 开始算冷却；手动只认 lastSentAt，保证基线规则可立即手测。
      const readySince = manual ? lastSentMs : lastSentMs || baselineMs;
      const cooldownOk = !readySince || !Number.isFinite(readySince) || nowValue - readySince >= cooldownValueMs();
      const edge = !tracker.lastMatched || Boolean(tracker.pendingSince);
      if (!cooldownOk) {
        counts.cooldown += 1;
        return;
      }
      // S7.8.3：开启 repeatWhileMatched 后，持续命中且已过冷却也允许自动重复提醒。
      if (!manual && !edge && !data.repeatWhileMatched) {
        counts.skipped += 1;
        return;
      }
      if (silent && !high) {
        tracker.pendingSince = tracker.pendingSince || iso(nowValue);
        counts.deferred += 1;
        return;
      }
      outbound.push({ rule: rule, condition: condition, result: result, high: high });
    });

    let sentOk = true;
    let sendStatus = 0;
    let sendError = "";
    if (outbound.length) {
      const lines = buildLines(outbound);
      let result;
      try {
        result = await sendImpl(cfg, "feishu", TITLE, lines, { format: "markdown" });
      } catch (err) {
        result = { status: 502, data: { ok: false, error: sanitizeMessage(err && err.message) } };
      }
      sentOk = Boolean(result && result.status === 200 && result.data && result.data.ok);
      sendStatus = Number(result && result.status) || 0;
      if (sentOk) {
        outbound.forEach((item) => {
          const tracker = data.rules[item.rule.id];
          tracker.lastSentAt = iso(nowValue);
          tracker.lastMatched = true;
          tracker.pendingSince = "";
          tracker.baselineAt = "";
        });
        data.lastSentAt = iso(nowValue);
        data.lastErrorKind = "";
        data.lastErrorMessage = "";
        data.nextRetryAt = "";
        counts.sent = outbound.length;
      } else {
        const classified = classifyFailure(result);
        data.lastErrorKind = classified.kind;
        data.lastErrorMessage = classified.message ||
          sanitizeMessage((result && result.data && result.data.error) || "飞书预警推送失败");
        // 发送失败不更新 lastSentAt；认证 / 配置类错误不紧密重试。
        data.nextRetryAt = classified.retryable ? iso(nowValue + intervalMs()) : iso(nowValue + cooldownValueMs());
        sendError = data.lastErrorMessage;
      }
    }

    data.lastRunAt = iso(nowValue);
    persist();
    return {
      ok: sentOk,
      skipped: "",
      manual: manual,
      baseline: baselineOnly,
      silent: silent,
      counts: counts,
      sent: counts.sent,
      status: sendStatus,
      error: sendError,
      lines: outbound.length ? buildLines(outbound) : []
    };
  }

  async function tick(reference) {
    return patrol(reference, { manual: false });
  }

  async function runNow(reference) {
    return patrol(reference, { manual: true });
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      if (ticking) return;
      ticking = true;
      tick().catch(() => {
        /* 单次巡检失败不影响后续调度，错误已记录 */
      }).then(() => {
        ticking = false;
      });
    }, intervalMs());
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return {
    dataFile: dataFile,
    status: status,
    configure: configure,
    resetDedupe: resetDedupe,
    tick: tick,
    runNow: runNow,
    start: start,
    stop: stop,
    close: stop,
    _debug: function () {
      return {
        enabled: data.enabled,
        intervalMinutes: data.intervalMinutes,
        cooldownMinutes: data.cooldownMinutes,
        repeatWhileMatched: data.repeatWhileMatched,
        lastRunAt: data.lastRunAt,
        lastSentAt: data.lastSentAt,
        lastErrorKind: data.lastErrorKind,
        lastErrorMessage: data.lastErrorMessage,
        nextRetryAt: data.nextRetryAt,
        rules: ruleStates()
      };
    }
  };
}

module.exports = {
  createAlertPatrol: createAlertPatrol,
  localClock: localClock,
  DATA_FILE: DATA_FILE,
  TITLE: TITLE,
  DEFAULT_TICK_MS: DEFAULT_TICK_MS,
  DEFAULT_COOLDOWN_MS: DEFAULT_COOLDOWN_MS
};
