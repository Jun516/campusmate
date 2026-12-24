#!/usr/bin/env node
"use strict";

/*
 * S7.1 飞书每日定时主动推送调度器（本机 Node 调度，不是云端 cron）。
 *
 * 边界：
 * - 只做飞书每日简报：QQ 仍为手动推送，微信网关不做定时主动推送。
 * - 生成简报只读 store 里的 state：不写账本、不写 chat.messages、不推进 revision。
 * - 配置与运行状态只写 server/data/push-schedule.json（已被 .gitignore 忽略），
 *   文件里不保存 Webhook / secret / API Key。
 * - 关闭进程（终端、休眠）或错过当天时间都不会补发；当天成功后不再重发。
 * - 失败按 1/5/15/30/60 分钟退避，当天最多 5 次；认证 / 配置类错误当天不再重试。
 */

const fs = require("fs");
const path = require("path");

const notify = require("./notify.js");
const briefing = require("./briefing.js");

const DATA_FILE = "push-schedule.json";
const DEFAULT_TIME = "08:30";
const CHANNEL = "feishu";
const TICK_MS = 30 * 1000;
const MAX_ATTEMPTS_PER_DAY = 5;
const BACKOFF_MINUTES = [1, 5, 15, 30, 60];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Windows 上 rename 偶发 EPERM/EBUSY/EACCES（杀毒 / 索引 / 句柄未释放），做有限同步重试。
const RENAME_RETRY_DELAYS = [20, 40, 80, 160, 320];
const RETRYABLE_FS_CODES = ["EPERM", "EBUSY", "EACCES"];
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

let tmpSeq = 0;

function sleepSync(ms) {
  try {
    Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
  } catch (err) {
    const until = Date.now() + ms;
    while (Date.now() < until) { /* 兜底自旋 */ }
  }
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

// 本机时区的日期键 / 分钟键：定时按用户电脑本地时间判断。
function dateKey(date) {
  return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
}

function minuteKey(date) {
  return pad2(date.getHours()) + ":" + pad2(date.getMinutes());
}

function atLocalTime(date, hhmm) {
  const parts = String(hhmm || DEFAULT_TIME).split(":");
  const target = new Date(date.getTime());
  target.setHours(Number(parts[0]) || 0, Number(parts[1]) || 0, 0, 0);
  return target;
}

function sanitizeMessage(message) {
  return String(message == null ? "" : message)
    .replace(/https?:\/\/[^\s"']+/gi, "[已隐藏地址]")
    .replace(/\bBearer\s+\S+/gi, "Bearer ***")
    .replace(/\bQQBot\s+\S+/gi, "QQBot ***")
    .slice(0, 160);
}

function emptyData() {
  return {
    version: 1,
    updatedAt: "",
    enabled: false,
    channel: CHANNEL,
    time: DEFAULT_TIME,
    lastSuccessDate: "",
    lastAttemptAt: "",
    lastSuccessAt: "",
    lastErrorKind: "",
    lastErrorMessage: "",
    attemptsToday: 0,
    // 内部字段：尝试计数所属日期、下次允许重试时间、手动试发记录。
    attemptsDate: "",
    nextRetryAt: "",
    // S7.5.1：用户显式「解锁今日定时」且设定时间已过时，记录今天不再触发（不会补发）。
    holdDate: "",
    lastManualAt: "",
    lastManualOk: false
  };
}

function createPushScheduler(options) {
  const opts = options || {};
  const cfg = opts.cfg || {};
  const store = opts.store;
  const nowFn = typeof opts.now === "function" ? opts.now : Date.now;
  const sendImpl = typeof opts.send === "function" ? opts.send : notify.send;
  const buildBriefing = typeof opts.buildBriefing === "function" ? opts.buildBriefing : briefing.build;
  const dataFile = path.join(cfg.dataDir || path.join(__dirname, "data"), DATA_FILE);

  let data = loadData();
  let timer = null;
  let ticking = false;
  let storageErrorKind = "";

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

  function loadData() {
    const base = emptyData();
    try {
      if (!fs.existsSync(dataFile)) return base;
      const parsed = JSON.parse(fs.readFileSync(dataFile, "utf8"));
      if (!parsed || typeof parsed !== "object") return base;
      const attempts = Number(parsed.attemptsToday);
      return {
        version: 1,
        updatedAt: String(parsed.updatedAt || ""),
        enabled: parsed.enabled === true,
        channel: CHANNEL,
        time: TIME_RE.test(String(parsed.time || "")) ? String(parsed.time) : DEFAULT_TIME,
        lastSuccessDate: String(parsed.lastSuccessDate || ""),
        lastAttemptAt: String(parsed.lastAttemptAt || ""),
        lastSuccessAt: String(parsed.lastSuccessAt || ""),
        lastErrorKind: String(parsed.lastErrorKind || ""),
        lastErrorMessage: sanitizeMessage(parsed.lastErrorMessage || ""),
        attemptsToday: Number.isInteger(attempts) && attempts >= 0 && attempts <= MAX_ATTEMPTS_PER_DAY ? attempts : 0,
        attemptsDate: String(parsed.attemptsDate || ""),
        nextRetryAt: String(parsed.nextRetryAt || ""),
        holdDate: String(parsed.holdDate || ""),
        lastManualAt: String(parsed.lastManualAt || ""),
        lastManualOk: parsed.lastManualOk === true
      };
    } catch (err) {
      // 运行数据损坏时保留现场，不影响业务存档。
      try {
        fs.renameSync(dataFile, dataFile + ".corrupt-" + Date.now());
      } catch (renameErr) {
        /* 忽略备份失败 */
      }
      return base;
    }
  }

  // 临时文件 + rename；只重试 Windows 瞬时锁，不覆盖任何协议错误分类。
  function persist() {
    let temp = "";
    try {
      fs.mkdirSync(path.dirname(dataFile), { recursive: true });
      data.updatedAt = iso();
      const snapshot = {
        version: 1,
        updatedAt: data.updatedAt,
        enabled: data.enabled,
        channel: CHANNEL,
        time: data.time,
        lastSuccessDate: data.lastSuccessDate,
        lastAttemptAt: data.lastAttemptAt,
        lastSuccessAt: data.lastSuccessAt,
        lastErrorKind: data.lastErrorKind,
        lastErrorMessage: data.lastErrorMessage,
        attemptsToday: data.attemptsToday,
        attemptsDate: data.attemptsDate,
        nextRetryAt: data.nextRetryAt,
        holdDate: data.holdDate,
        lastManualAt: data.lastManualAt,
        lastManualOk: data.lastManualOk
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

  function resetAttemptsIfNeeded(today) {
    let changed = false;
    // S7.5.2：跨天后旧 holdDate 自动失效，避免运行文件长期残留旧日期。
    if (data.holdDate && data.holdDate !== today) {
      data.holdDate = "";
      changed = true;
    }
    if (data.attemptsDate === today) return changed;
    data.attemptsDate = today;
    data.attemptsToday = 0;
    data.nextRetryAt = "";
    return true;
  }

  // S7.5.2：按当前时间与设定时间校准 holdDate。
  // - holdDate 不是今天：过期，直接清空；
  // - 今天的目标时间仍在之后（同一分钟内也算未来，避免几十秒误差误判）：清空，允许新时间触发；
  // - 目标时间今天已经过去：保留今天，继续不补发。
  function syncHoldDate(nowValue, time) {
    if (!data.holdDate) return false;
    const now = new Date(nowValue);
    const today = dateKey(now);
    if (data.holdDate !== today) {
      data.holdDate = "";
      return true;
    }
    if (!data.enabled) return false;
    const target = atLocalTime(now, time);
    if (target.getTime() + 60000 > nowValue) {
      data.holdDate = "";
      return true;
    }
    return false;
  }

  function nextRunAt(reference) {
    if (!data.enabled) return "";
    const now = reference instanceof Date ? reference : new Date(reference === undefined ? nowMs() : reference);
    const nowValue = now.getTime();
    const today = dateKey(now);

    if (data.nextRetryAt) {
      const retryMs = Date.parse(data.nextRetryAt);
      if (Number.isFinite(retryMs) && retryMs > nowValue) return data.nextRetryAt;
    }

    const target = atLocalTime(now, data.time);
    const tomorrow = new Date(target.getTime() + 86400000);

    // 当天已成功：下一次是明天同一时间。
    if (data.lastSuccessDate === today) return tomorrow.toISOString();
    // 当天尝试次数已用尽（含认证 / 配置类错误）：今天不再尝试。
    if (data.attemptsDate === today && data.attemptsToday >= MAX_ATTEMPTS_PER_DAY) return tomorrow.toISOString();
    // 当天已失败但仍有重试额度：等下一次 tick 立即重试。
    if (data.attemptsDate === today && data.attemptsToday > 0) return iso(nowValue);
    // 还没到点：今天到点运行。
    if (nowValue <= target.getTime()) return target.toISOString();
    // 已过点且未尝试（服务当时没运行）：不补发，等明天。
    return tomorrow.toISOString();
  }

  function status(reference) {
    const now = reference instanceof Date ? reference : new Date(reference === undefined ? nowMs() : reference);
    const today = dateKey(now);
    const todaySent = data.lastSuccessDate === today;
    return {
      ok: true,
      enabled: data.enabled,
      channel: CHANNEL,
      time: data.time,
      feishuConfigured: feishuConfigured(),
      serverTime: iso(),
      nextRunAt: nextRunAt(now),
      lastSuccessDate: data.lastSuccessDate,
      todaySent: todaySent,
      canResetToday: todaySent ||
        (data.attemptsDate === today && (data.attemptsToday > 0 || Boolean(data.nextRetryAt))),
      lastSuccessAt: data.lastSuccessAt,
      lastAttemptAt: data.lastAttemptAt,
      lastErrorKind: data.lastErrorKind,
      lastErrorMessage: data.lastErrorMessage,
      attemptsToday: data.attemptsToday,
      nextRetryAt: data.nextRetryAt,
      localOnly: true,
      storageError: Boolean(storageErrorKind),
      note: "定时任务由本机 Node 后端执行；关闭终端、电脑休眠或退出服务后不会发送，错过当天不补发。"
    };
  }

  function configure(payload) {
    const body = payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
    if (typeof body.enabled !== "boolean") {
      return { status: 400, data: { ok: false, error: "enabled 必须是布尔值（true / false）" } };
    }
    const time = String(body.time == null ? "" : body.time).trim();
    if (!TIME_RE.test(time)) {
      return { status: 400, data: { ok: false, error: "time 必须是 HH:MM（00:00–23:59），例如 08:30" } };
    }
    if (body.enabled && !feishuConfigured()) {
      // 未配置时不进入 enabled=true 的运行态。
      data.enabled = false;
      return {
        status: 400,
        data: {
          ok: false,
          enabled: false,
          feishuConfigured: false,
          error: "飞书未配置：请在 campusmate/.env 填写 CAMPUSMATE_FEISHU_WEBHOOK（开启签名校验时再填 " +
            "CAMPUSMATE_FEISHU_SECRET），保存后重启 node server/index.js 再开启定时推送"
        }
      };
    }

    data.enabled = body.enabled;
    data.time = time;
    data.channel = CHANNEL;
    if (!feishuConfigured()) data.enabled = false;
    // S7.5.2：保存新时间时重新校准 holdDate，避免“改成未来时间仍被上次解锁锁住”。
    syncHoldDate(nowMs(), data.time);

    const saved = persist();
    if (!saved) {
      return {
        status: 500,
        data: {
          ok: false,
          enabled: data.enabled,
          time: data.time,
          error: "设置已在内存中生效，但本机运行状态保存失败：重启后可能丢失，请稍后重试或查看服务端日志"
        }
      };
    }
    return { status: 200, data: status() };
  }

  // S7.5.1：用户显式确认后清除「今天是否已发送 / 今天尝试 / 退避 / 最近错误分类」等调度锁。
  // 只重置调度控制状态，保留 lastSuccessAt / lastAttemptAt / lastManualAt / lastManualOk 供 UI 展示。
  // 不会发送飞书消息，也不写账本或 /api/state。
  function resetToday(reference) {
    if (!data.enabled || !feishuConfigured()) {
      return {
        status: 400,
        data: {
          ok: false,
          enabled: data.enabled,
          feishuConfigured: feishuConfigured(),
          error: "请先开启并完成飞书配置，再重置今日调度状态"
        }
      };
    }

    const now = reference instanceof Date ? reference : new Date(reference === undefined ? nowMs() : reference);
    const today = dateKey(now);
    const target = atLocalTime(now, data.time);
    const passed = target.getTime() <= now.getTime();

    data.lastSuccessDate = "";
    data.attemptsToday = 0;
    data.attemptsDate = "";
    data.nextRetryAt = "";
    data.lastErrorKind = "";
    data.lastErrorMessage = "";
    // 设定时间已过：记录今天不再触发，避免 tick 在同一分钟立即补发。
    data.holdDate = passed ? today : "";

    const saved = persist();
    if (!saved) {
      return {
        status: 500,
        data: {
          ok: false,
          error: "今日调度状态已在内存中重置，但本机运行状态保存失败：重启后可能丢失，请稍后重试或查看服务端日志"
        }
      };
    }

    const payload = status(now);
    payload.reset = true;
    payload.warning = passed
      ? "当前设定时间今天已经过去，重置后也不会补发；请把推送时间改成未来 1–2 分钟后再保存。"
      : "";
    return { status: 200, data: payload };
  }

  function classifyFailure(result) {
    const statusCode = Number(result && result.status) || 0;
    const text = String((result && result.data && result.data.error) || "");
    if (statusCode === 503) return { kind: "not-configured", retryable: false };
    if (/超时/.test(text)) return { kind: "timeout", retryable: true };
    if (/网络不可用|网络不可达|请求失败/.test(text)) return { kind: "network", retryable: true };
    if (/飞书返回错误|签名|校验|参数|code=19/i.test(text)) return { kind: "config", retryable: false };
    if (/HTTP 4\d\d/.test(text)) return { kind: "auth", retryable: false };
    return { kind: "upstream", retryable: true };
  }

  function failureText(result) {
    const text = String((result && result.data && result.data.error) || "");
    return sanitizeMessage(text || ("飞书推送失败（HTTP " + (Number(result && result.status) || 0) + "）"));
  }

  function backoffAt(attempts, baseMs) {
    const minutes = BACKOFF_MINUTES[Math.min(Math.max(attempts - 1, 0), BACKOFF_MINUTES.length - 1)];
    return new Date(baseMs + minutes * 60 * 1000).toISOString();
  }

  async function sendBriefing(state) {
    const built = buildBriefing(state);
    if (!built || !built.ok) {
      return {
        built: built,
        result: { status: 500, data: { ok: false, error: (built && built.error) || "生成简报失败" } }
      };
    }
    let result;
    try {
      result = await sendImpl(cfg, CHANNEL, built.title, built.lines, { format: "markdown" });
    } catch (err) {
      result = {
        status: 502,
        data: { ok: false, channel: CHANNEL, error: "飞书推送内部错误：" + sanitizeMessage(err && err.message) }
      };
    }
    return { built: built, result: result || { status: 502, data: { ok: false, error: "飞书推送失败" } } };
  }

  // 定时尝试：会推进 attemptsToday，成功后写 lastSuccessDate（当天去重依据）。
  async function scheduledAttempt(reference) {
    const now = reference instanceof Date ? reference : new Date(nowMs());
    const nowValue = now.getTime();
    const today = dateKey(now);

    resetAttemptsIfNeeded(today);
    data.attemptsToday += 1;
    data.lastAttemptAt = iso(nowValue);
    data.nextRetryAt = "";

    const current = store && typeof store.read === "function" ? store.read() : null;
    const state = current ? current.state : null;
    if (!state) {
      data.lastErrorKind = "no-state";
      data.lastErrorMessage = "本地还没有同步存档：请先在 CampusMate 页面保存一次状态";
      data.attemptsToday = MAX_ATTEMPTS_PER_DAY;
      persist();
      return {
        ok: false,
        skipped: "no-state",
        attemptsToday: data.attemptsToday,
        lastErrorKind: data.lastErrorKind,
        lastErrorMessage: data.lastErrorMessage,
        nextRetryAt: ""
      };
    }

    const sent = await sendBriefing(state);
    const ok = Boolean(sent.result && sent.result.status === 200 && sent.result.data && sent.result.data.ok);
    let summary;
    if (ok) {
      data.lastSuccessDate = today;
      data.lastSuccessAt = iso(nowValue);
      data.lastErrorKind = "";
      data.lastErrorMessage = "";
      data.nextRetryAt = "";
      data.holdDate = "";
      summary = { ok: true, skipped: "", attemptsToday: data.attemptsToday, lines: sent.built.lines.length };
    } else {
      const classified = classifyFailure(sent.result);
      data.lastErrorKind = classified.kind;
      data.lastErrorMessage = failureText(sent.result);
      if (!classified.retryable || data.attemptsToday >= MAX_ATTEMPTS_PER_DAY) {
        // 认证 / 配置类错误或当天次数用尽：今天不再尝试。
        data.attemptsToday = MAX_ATTEMPTS_PER_DAY;
        data.nextRetryAt = "";
      } else {
        data.nextRetryAt = backoffAt(data.attemptsToday, nowValue);
      }
      summary = {
        ok: false,
        skipped: "",
        status: Number(sent.result && sent.result.status) || 0,
        attemptsToday: data.attemptsToday,
        lastErrorKind: data.lastErrorKind,
        lastErrorMessage: data.lastErrorMessage,
        nextRetryAt: data.nextRetryAt
      };
    }
    persist();
    return summary;
  }

  async function tick(reference) {
    const now = reference instanceof Date ? reference : new Date(reference === undefined ? nowMs() : reference);
    if (!data.enabled) return { skipped: "disabled" };
    if (!feishuConfigured()) return { skipped: "not-configured" };

    const today = dateKey(now);
    const nowValue = now.getTime();
    // S7.5.1：解锁时设定时间已过 → 今天不再触发，避免补发。
    if (data.holdDate === today) return { skipped: "hold-today" };
    if (resetAttemptsIfNeeded(today)) persist();

    if (data.lastSuccessDate === today) return { skipped: "already-sent-today" };
    if (data.attemptsToday >= MAX_ATTEMPTS_PER_DAY) return { skipped: "attempts-exhausted" };
    if (data.nextRetryAt) {
      const retryMs = Date.parse(data.nextRetryAt);
      if (Number.isFinite(retryMs) && retryMs > nowValue) return { skipped: "backoff" };
    }
    // 当天还没有尝试过时，只在设定分钟触发；已尝试过则按退避重试。
    if (data.attemptsToday === 0 && minuteKey(now) !== data.time) return { skipped: "not-due" };

    return scheduledAttempt(now);
  }

  // 手动「立即发送今日简报」：不改 lastSuccessDate，不影响当天定时去重。
  async function runNow() {
    if (!feishuConfigured()) {
      return {
        status: 503,
        data: {
          ok: false,
          configured: false,
          channel: CHANNEL,
          error: "飞书 Webhook 未配置：请在 campusmate/.env 填写 CAMPUSMATE_FEISHU_WEBHOOK 后重启 node server/index.js"
        }
      };
    }
    const current = store && typeof store.read === "function" ? store.read() : null;
    const state = current ? current.state : null;
    if (!state) {
      return {
        status: 400,
        data: { ok: false, error: "本地还没有同步存档：请先在 CampusMate 页面保存一次状态，再发送简报" }
      };
    }

    const now = new Date(nowMs());
    const sent = await sendBriefing(state);
    const ok = Boolean(sent.result && sent.result.status === 200 && sent.result.data && sent.result.data.ok);
    data.lastAttemptAt = iso(now.getTime());
    data.lastManualAt = data.lastAttemptAt;
    data.lastManualOk = ok;
    if (ok) {
      data.lastSuccessAt = data.lastAttemptAt;
      data.lastErrorKind = "";
      data.lastErrorMessage = "";
    } else {
      const classified = classifyFailure(sent.result);
      data.lastErrorKind = classified.kind;
      data.lastErrorMessage = failureText(sent.result);
    }
    persist();

    const payload = status(now);
    payload.ok = ok;
    payload.manual = true;
    payload.lines = ok && sent.built ? sent.built.lines.length : 0;
    payload.title = sent.built && sent.built.title ? sent.built.title : briefing.BRIEFING_TITLE;
    if (!ok) payload.error = data.lastErrorMessage || "飞书推送失败（本地账目未受影响）";
    return { status: ok ? 200 : (Number(sent.result && sent.result.status) || 502), data: payload };
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      if (ticking) return;
      ticking = true;
      tick().catch(() => {
        /* 单次 tick 失败不影响后续调度，错误已记录到 lastErrorKind */
      }).then(() => {
        ticking = false;
      });
    }, TICK_MS);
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
    resetToday: resetToday,
    tick: tick,
    runNow: runNow,
    start: start,
    stop: stop,
    close: stop,
    nextRunAt: nextRunAt,
    // 测试辅助：脱敏后的内部状态（不含 Webhook / secret / 绝对路径）。
    _debug: function () {
      return {
        enabled: data.enabled,
        time: data.time,
        lastSuccessDate: data.lastSuccessDate,
        attemptsToday: data.attemptsToday,
        attemptsDate: data.attemptsDate,
        nextRetryAt: data.nextRetryAt,
        holdDate: data.holdDate,
        lastManualAt: data.lastManualAt,
        lastManualOk: data.lastManualOk,
        storageErrorKind: storageErrorKind || ""
      };
    }
  };
}

module.exports = {
  createPushScheduler: createPushScheduler,
  DATA_FILE: DATA_FILE,
  DEFAULT_TIME: DEFAULT_TIME,
  MAX_ATTEMPTS_PER_DAY: MAX_ATTEMPTS_PER_DAY,
  BACKOFF_MINUTES: BACKOFF_MINUTES
};
