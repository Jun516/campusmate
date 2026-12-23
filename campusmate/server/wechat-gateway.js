#!/usr/bin/env node
"use strict";

/*
 * S6.4 微信 iLink 网关运行层。
 *
 * 职责：
 * - 配对码、已绑定会话、context_token、去重集合、getupdates 游标与待确认草稿
 * - 长轮询生命周期（显式启动 / 停止，有限退避，不无限快速重试）
 * - 入站消息路由：未配对拦截 → 只读查询 / 记账草稿 / 确认 / 取消
 * - 账务写入走服务端 store：读取当前状态 → 复用 model.addLedger → normalize → 覆盖前备份
 *
 * 运行数据只写 server/data/wechat-gateway.json（已被 .gitignore 忽略），
 * 不进入前端 localStorage 主存档、Markdown/SQLite 业务导出，也不返回给健康检查。
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const shared = require("./shared.js");
const commands = require("./wechat-commands.js");
const { createIlink } = require("./wechat-ilink.js");

const DATA_FILE = "wechat-gateway.json";
const SEEN_LIMIT = 300;
const DRAFT_LIMIT = 30;
const BACKOFF_MS = [2000, 5000, 10000, 30000];
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

let qrcodeLib = null;
try {
  qrcodeLib = require("qrcode");
} catch (err) {
  qrcodeLib = null;
}

function sha1(value) {
  return crypto.createHash("sha1").update(String(value)).digest("hex");
}

function randomCode(length) {
  const bytes = crypto.randomBytes(length);
  let output = "";
  for (let i = 0; i < length; i += 1) {
    output += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return output;
}

function makeSessionId(userId) {
  return "wxs_" + sha1(userId).slice(0, 10);
}

function makeDisplayId(userId) {
  return "微信用户 · " + sha1(userId).slice(0, 6);
}

function emptyData() {
  return {
    version: 1,
    updatedAt: "",
    botToken: "",
    ilinkBotId: "",
    cursor: "",
    sessions: [],
    pairCodes: [],
    seen: [],
    drafts: []
  };
}

function createWechatGateway(options) {
  const cfg = options && options.cfg ? options.cfg : {};
  const store = options.store;
  const nowFn = typeof options.now === "function" ? options.now : Date.now;
  const conf = cfg.wechat || {};
  const enabled = Boolean(conf.enabled);
  const ilink = createIlink(cfg);

  const dataFile = path.join(cfg.dataDir || path.join(__dirname, "data"), DATA_FILE);

  let data = loadData();
  let phase = enabled ? "idle" : "disabled";
  let lastError = "";
  let lastErrorKind = "";
  let running = false;
  let timer = null;
  let failures = 0;
  const qr = { qrcode: "", image: "", text: "", status: "", expiresAt: "" };

  function iso(value) {
    const ms = value === undefined ? nowFn() : value;
    return new Date(ms).toISOString();
  }

  function loadData() {
    const base = emptyData();
    try {
      if (!fs.existsSync(dataFile)) return base;
      const parsed = JSON.parse(fs.readFileSync(dataFile, "utf8"));
      if (!parsed || typeof parsed !== "object") return base;
      return {
        version: 1,
        updatedAt: String(parsed.updatedAt || ""),
        botToken: String(parsed.botToken || ""),
        ilinkBotId: String(parsed.ilinkBotId || ""),
        cursor: String(parsed.cursor || ""),
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        pairCodes: Array.isArray(parsed.pairCodes) ? parsed.pairCodes : [],
        seen: Array.isArray(parsed.seen) ? parsed.seen.slice(-SEEN_LIMIT) : [],
        drafts: Array.isArray(parsed.drafts) ? parsed.drafts : []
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

  function persist() {
    try {
      fs.mkdirSync(path.dirname(dataFile), { recursive: true });
      data.updatedAt = iso();
      const temp = dataFile + ".tmp";
      fs.writeFileSync(temp, JSON.stringify(data), "utf8");
      fs.renameSync(temp, dataFile);
      return true;
    } catch (err) {
      lastErrorKind = "storage";
      lastError = "微信网关运行数据写入失败（本地账目未受影响）";
      return false;
    }
  }

  function effectiveToken() {
    return String(data.botToken || conf.botToken || "");
  }

  function activeSessions() {
    return data.sessions.filter(function (session) { return session && session.active; });
  }

  function pendingDrafts() {
    const nowMs = nowFn();
    return data.drafts.filter(function (draft) {
      return draft && draft.status === "pending" && Number(draft.expiresAt) > nowMs;
    });
  }

  function prune(nowMs) {
    const nowValue = nowMs === undefined ? nowFn() : nowMs;
    data.pairCodes = data.pairCodes.filter(function (item) {
      return item && (item.expiresAt > nowValue || !item.usedAt);
    }).slice(-5);
    // 过期草稿保留到被新草稿挤出，便于「确认 编号」时明确回复「已过期」而不是「找不到」。
    data.drafts = data.drafts.slice(-DRAFT_LIMIT);
    data.seen = data.seen.slice(-SEEN_LIMIT);
  }

  function isSeen(key) {
    return data.seen.indexOf(key) >= 0;
  }

  function markSeen(key) {
    data.seen.push(key);
    if (data.seen.length > SEEN_LIMIT) data.seen = data.seen.slice(-SEEN_LIMIT);
  }

  function readState() {
    const current = store.read();
    return current ? current.state : null;
  }

  function notEnabled() {
    return {
      status: 503,
      data: {
        ok: false,
        enabled: false,
        error: "微信 iLink 网关未启用：在 campusmate/.env 设置 CAMPUSMATE_WECHAT_ILINK_ENABLED=1 后重启 node server/index.js"
      }
    };
  }

  function health() {
    return {
      enabled: enabled,
      configured: Boolean(effectiveToken()),
      phase: phase,
      pairedSessions: activeSessions().length,
      drafts: pendingDrafts().length,
      errorKind: lastErrorKind || ""
    };
  }

  function getStatus() {
    return {
      status: 200,
      data: {
        ok: true,
        enabled: enabled,
        configured: Boolean(effectiveToken()),
        phase: phase,
        running: running,
        pairedSessions: activeSessions().length,
        drafts: pendingDrafts().length,
        qr: {
          status: qr.status || "",
          hasImage: Boolean(qr.image),
          expiresAt: qr.expiresAt || ""
        },
        lastErrorKind: lastErrorKind || "",
        lastError: lastError || "",
        note: "仅本机、实验性；依赖微信 iLink 非公开能力；不能保证离线主动推送，回复依赖近期会话 context_token。"
      }
    };
  }

  async function renderQr(content) {
    if (!qrcodeLib || !content) return "";
    try {
      return await qrcodeLib.toDataURL(String(content), {
        width: 320,
        margin: 1,
        errorCorrectionLevel: "M"
      });
    } catch (err) {
      return "";
    }
  }

  async function startQr() {
    if (!enabled) return notEnabled();
    const result = await ilink.startQr();
    if (!result.ok) {
      phase = "error";
      lastErrorKind = result.errorKind || "protocol";
      lastError = result.error || "微信二维码获取失败";
      return { status: 502, data: { ok: false, enabled: true, errorKind: lastErrorKind, error: lastError } };
    }

    qr.qrcode = result.qrcode;
    qr.status = "wait";
    qr.text = result.imageContent || "";
    if (result.image) {
      qr.image = String(result.image);
    } else if (/^data:image\//i.test(qr.text) ||
      /^https?:\/\/[^\s]+\.(png|jpe?g|webp|gif)(\?[^\s]*)?$/i.test(qr.text)) {
      // iLink 直接返回图片内容时优先展示，不再二次编码。
      qr.image = qr.text;
    } else {
      qr.image = await renderQr(qr.text);
    }
    qr.expiresAt = "";
    phase = "waiting-qr";
    lastError = "";
    lastErrorKind = "";

    const payload = {
      ok: true,
      enabled: true,
      status: "wait",
      hasImage: Boolean(qr.image),
      expiresAt: qr.expiresAt,
      note: qr.image
        ? "二维码已生成：请在微信中扫码，然后点击「查询扫码状态」。"
        : "未能本地生成二维码图片，已返回接口原始扫码内容；也可在 .env 手动填写 CAMPUSMATE_WECHAT_BOT_TOKEN 后启动网关。"
    };
    if (!qr.image && qr.text) payload.qrText = qr.text;
    if (qr.image) payload.qrImage = qr.image;
    return { status: 200, data: payload };
  }

  async function pollQr() {
    if (!enabled) return notEnabled();
    if (!qr.qrcode) {
      return { status: 400, data: { ok: false, error: "还没有开始扫码登录：请先点击「扫码登录」" } };
    }
    const result = await ilink.pollQr(qr.qrcode);
    if (!result.ok) {
      phase = "error";
      lastErrorKind = result.errorKind || "protocol";
      lastError = result.error || "扫码状态查询失败";
      return { status: 502, data: { ok: false, enabled: true, errorKind: lastErrorKind, error: lastError } };
    }

    qr.status = result.status;
    if (result.status === "confirmed") {
      data.botToken = result.botToken;
      if (result.ilinkBotId) data.ilinkBotId = result.ilinkBotId;
      persist();
      phase = "confirmed";
      lastError = "";
      lastErrorKind = "";
    } else if (result.status === "expired") {
      phase = "expired";
    } else if (result.status === "scaned") {
      phase = "scaned";
    } else if (result.status === "need-verify") {
      phase = "need-verify";
    } else if (result.status === "unknown") {
      phase = "error";
      lastErrorKind = "protocol";
      lastError = "微信返回了未识别的扫码状态，请稍后重试或重新生成二维码";
    } else {
      phase = "waiting-qr";
    }

    return {
      status: 200,
      data: {
        ok: true,
        enabled: true,
        status: result.status,
        configured: Boolean(effectiveToken()),
        pairedSessions: activeSessions().length,
        note: result.status === "confirmed"
          ? "已确认登录，凭证只保存在服务端运行数据中，现在可以启动网关。"
          : result.status === "expired"
            ? "二维码已过期：请重新点击「扫码登录」生成新的二维码。"
            : result.status === "need-verify"
              ? "微信要求额外验证：请在手机端完成验证后继续查询。"
              : "仍在等待扫码或确认，可继续点击「查询扫码状态」。"
      }
    };
  }

  function createPairCode() {
    if (!enabled) return notEnabled();
    prune();
    let code = "";
    do {
      code = randomCode(6);
    } while (data.pairCodes.some(function (item) { return item.code === code; }));
    const expiresAtMs = nowFn() + commands.PAIR_CODE_TTL_MS;
    data.pairCodes.push({ code: code, createdAt: iso(), expiresAt: expiresAtMs, usedAt: "" });
    data.pairCodes = data.pairCodes.slice(-5);
    persist();
    return {
      status: 200,
      data: {
        ok: true,
        code: code,
        expiresAt: iso(expiresAtMs),
        note: "在微信里发送「/pair " + code + "」完成配对；10 分钟内有效、只能使用一次。"
      }
    };
  }

  function listSessions() {
    const sessions = activeSessions().map(function (session) {
      return {
        id: session.id,
        displayId: session.displayId,
        pairedAt: session.pairedAt || "",
        active: true,
        drafts: pendingDrafts().filter(function (draft) { return draft.userId === session.userId; }).length
      };
    });
    return { status: 200, data: { ok: true, sessions: sessions } };
  }

  function unpair(id) {
    const session = data.sessions.find(function (item) {
      return item && item.id === id && item.active;
    });
    if (!session) {
      return { status: 404, data: { ok: false, error: "未找到该微信会话（可能已解绑）" } };
    }

    const at = iso();
    session.active = false;
    session.contextToken = "";
    session.unpairedAt = at;
    data.drafts.forEach(function (draft) {
      if (draft.userId === session.userId && draft.status === "pending") {
        draft.status = "cancelled";
        draft.cancelledAt = at;
      }
    });
    persist();
    return {
      status: 200,
      data: { ok: true, id: id, removed: true, note: "已解绑；旧会话不会继续处理消息，待确认草稿已取消。" }
    };
  }

  async function deliver(msg, text) {
    const session = data.sessions.find(function (item) {
      return item && item.active && item.userId === msg.userId;
    });
    const contextToken = (session && session.contextToken) || msg.contextToken || "";
    const result = await ilink.sendMessage({
      botToken: effectiveToken(),
      toUserId: msg.userId,
      contextToken: contextToken,
      text: text
    });
    if (!result.ok) {
      lastErrorKind = result.errorKind || "send-failed";
      lastError = result.error || "微信回复发送失败";
      if (result.errorKind === "auth") phase = "session-expired";
      return false;
    }
    if (lastErrorKind === "missing-context" || lastErrorKind === "send-failed") {
      lastErrorKind = "";
      lastError = "";
    }
    return true;
  }

  async function pairSession(msg, code) {
    prune();
    const nowMs = nowFn();
    const entry = data.pairCodes.find(function (item) { return item.code === code; });
    if (!entry) {
      await deliver(msg, "配对码不正确，请检查后重试；配对码在传令鸟页生成。");
      return;
    }
    if (entry.usedAt) {
      await deliver(msg, "该配对码已经使用过，请重新生成一个配对码。");
      return;
    }
    if (Number(entry.expiresAt) <= nowMs) {
      await deliver(msg, "配对码已过期，请重新生成一个配对码。");
      return;
    }

    entry.usedAt = iso();
    let session = data.sessions.find(function (item) { return item.userId === msg.userId; });
    if (!session) {
      session = {
        id: makeSessionId(msg.userId),
        userId: msg.userId,
        displayId: makeDisplayId(msg.userId),
        active: true,
        pairedAt: iso(),
        contextToken: "",
        contextAt: ""
      };
      data.sessions.push(session);
    } else {
      session.active = true;
      session.pairedAt = iso();
    }
    if (msg.contextToken) {
      session.contextToken = msg.contextToken;
      session.contextAt = iso();
    }
    persist();
    if (!running) phase = "idle";
    await deliver(
      msg,
      "配对成功。可以发送：余额 / 今日支出（只读），或「晚饭 18」（先出草稿，再发送「确认 编号」才入账）。"
    );
  }

  async function handleConfirm(session, msg, code) {
    const nowMs = nowFn();
    const draft = data.drafts.find(function (item) { return item.code === code; });
    const checked = commands.checkDraft(draft, session.userId, nowMs);
    if (!checked.ok) {
      await deliver(msg, checked.reply);
      return;
    }

    const current = store.read();
    const state = current ? current.state : null;
    if (!state) {
      await deliver(msg, "本地还没有同步存档：请先在 CampusMate 页面保存一次状态，再确认入账。");
      return;
    }

    const lib = shared.load();
    const added = lib.model.addLedger(state, {
      note: draft.note,
      amountCents: draft.amountCents,
      category: draft.category,
      date: draft.date,
      source: "wechat"
    });
    if (!added.ok) {
      await deliver(msg, "写入失败：" + added.error + "（本地账目未受影响）");
      return;
    }

    const savedAt = iso();
    state.updatedAt = savedAt;
    const normalized = lib.storage.normalize(state);
    normalized.state.updatedAt = savedAt;

    // S6.5：微信入账是服务端独立写入，必须推进 revision；
    // 同时用读到的 revision 做条件写入，避免与前端 PUT 并发时互相覆盖。
    const expected = current && current.revision !== undefined ? { revision: current.revision } : null;
    let written;
    try {
      written = store.write(normalized.state, JSON.stringify(normalized.state), savedAt, expected);
    } catch (err) {
      await deliver(msg, "写入账本失败，未产生新账目（本地账目未受影响）。");
      return;
    }
    if (!written || written.ok === false) {
      // 条件写入冲突：不消耗草稿、不产生账目，让用户重新确认。
      await deliver(msg, "写入未完成：服务端账本刚被其他写入更新，本次没有产生新账目（本地账目未受影响），请重新发送「确认 " +
        draft.code + "」。");
      return;
    }

    draft.status = "confirmed";
    draft.confirmedAt = savedAt;
    draft.entryId = added.entry.id;
    if (written && Number.isFinite(Number(written.revision))) draft.revision = Number(written.revision);
    persist();
    await deliver(msg, commands.confirmReply(added.entry, normalized.state));
  }

  async function handleCancel(session, msg, code) {
    const draft = data.drafts.find(function (item) { return item.code === code; });
    const checked = commands.checkDraft(draft, session.userId, nowFn());
    if (!checked.ok) {
      await deliver(msg, checked.reply);
      return;
    }
    draft.status = "cancelled";
    draft.cancelledAt = iso();
    persist();
    await deliver(msg, commands.cancelReply(draft));
  }

  function nextDraftCode() {
    let code = "";
    do {
      code = String(crypto.randomBytes(3).readUIntBE(0, 3) % 10000).padStart(4, "0");
    } while (data.drafts.some(function (item) { return item.code === code && item.status === "pending"; }));
    return code;
  }

  async function handleInbound(msg) {
    const text = String(msg.text || "").trim();
    if (!text) return;

    const session = data.sessions.find(function (item) {
      return item && item.active && item.userId === msg.userId;
    });

    if (!session) {
      const cmd = commands.classify(text);
      if (cmd.kind === "pair") {
        await pairSession(msg, cmd.code);
        return;
      }
      // 未配对用户不进入查询、解析或记账。
      await deliver(msg, commands.pairingHelpText());
      return;
    }

    // context_token 只在配对成功后缓存。
    if (msg.contextToken) {
      session.contextToken = msg.contextToken;
      session.contextAt = iso();
    }

    const cmd = commands.classify(text);
    if (cmd.kind === "pair") {
      await deliver(msg, "当前微信已经配对，无需重复配对；如需换号请先在传令鸟页解除绑定。");
      return;
    }
    if (cmd.kind === "confirm") {
      await handleConfirm(session, msg, cmd.code);
      return;
    }
    if (cmd.kind === "cancel") {
      await handleCancel(session, msg, cmd.code);
      return;
    }

    const state = readState();
    if (!state) {
      await deliver(msg, "本地还没有同步存档：请先在 CampusMate 页面保存一次状态，再使用微信查询与记账。");
      return;
    }

    if (cmd.kind === "query") {
      const answer = commands.answerQuery(state, text);
      await deliver(msg, answer.reply);
      return;
    }

    if (cmd.kind === "text") {
      const made = commands.makeDraft(state, text);
      if (!made.ok) {
        await deliver(msg, made.reply);
        return;
      }
      const nowMs = nowFn();
      const draft = {
        id: "wd_" + sha1(msg.userId + "|" + nowMs + "|" + randomCode(4)).slice(0, 12),
        code: nextDraftCode(),
        userId: msg.userId,
        note: made.draft.note,
        amountCents: made.draft.amountCents,
        category: made.draft.category,
        date: made.draft.date,
        status: "pending",
        createdAt: iso(nowMs),
        expiresAt: nowMs + commands.DRAFT_TTL_MS
      };
      data.drafts.push(draft);
      prune(nowMs);
      persist();
      await deliver(msg, commands.describeDraft(draft, nowMs));
      return;
    }

    await deliver(msg, commands.helpText());
  }

  async function pollOnce(options) {
    const opts = options || {};
    const token = effectiveToken();
    if (!token) {
      return { ok: false, errorKind: "not-configured", error: "微信网关没有 botToken：请先扫码登录" };
    }

    const timeoutMs = opts.timeoutMs
      || (opts.manual ? conf.timeoutMs : conf.pollTimeoutMs)
      || 15000;
    const previousCursor = data.cursor;
    const result = await ilink.getUpdates(data.cursor, token, { timeoutMs: timeoutMs });
    if (!result.ok) return result;

    let processed = 0;
    let skipped = 0;
    try {
      for (let i = 0; i < result.messages.length; i += 1) {
        const msg = result.messages[i];
        if (!msg.userId) {
          skipped += 1;
          continue;
        }
        const key = msg.id || sha1(msg.userId + "|" + msg.text).slice(0, 20);
        if (isSeen(key)) {
          skipped += 1;
          continue;
        }
        markSeen(key);
        await handleInbound(msg);
        processed += 1;
      }
    } catch (err) {
      return {
        ok: false,
        errorKind: "internal",
        error: "处理微信消息失败：本轮游标未推进（不会静默丢消息）"
      };
    }

    data.cursor = result.cursor;
    persist();
    return {
      ok: true,
      processed: processed,
      skipped: skipped,
      cursorChanged: result.cursor !== previousCursor
    };
  }

  function schedule(delay) {
    if (!running) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(runLoop, delay);
    if (timer && typeof timer.unref === "function") timer.unref();
  }

  async function runLoop() {
    timer = null;
    if (!running) return;
    const result = await pollOnce({});
    if (!running) return;

    if (!result.ok) {
      failures += 1;
      lastErrorKind = result.errorKind || "network";
      lastError = result.error || "微信长轮询失败";
      if (result.errorKind === "auth") {
        running = false;
        phase = "session-expired";
        return;
      }
      phase = ["timeout", "network", "server", "rate-limit"].indexOf(result.errorKind) >= 0
        ? "network-error"
        : "error";
      schedule(BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)]);
      return;
    }

    failures = 0;
    lastError = "";
    lastErrorKind = "";
    phase = "polling";
    schedule(80);
  }

  function startGateway() {
    if (!enabled) return notEnabled();
    if (!effectiveToken()) {
      return {
        status: 400,
        data: {
          ok: false,
          error: "微信凭证尚未就绪：先扫码登录并确认，或在 .env 填写 CAMPUSMATE_WECHAT_BOT_TOKEN / CAMPUSMATE_WECHAT_BOT_ID"
        }
      };
    }
    if (running) {
      return { status: 200, data: { ok: true, phase: "polling", alreadyRunning: true } };
    }
    running = true;
    failures = 0;
    phase = "polling";
    lastError = "";
    lastErrorKind = "";
    schedule(0);
    return {
      status: 200,
      data: {
        ok: true,
        phase: "polling",
        note: "已启动本机长轮询；停止网关或退出进程后不再接收消息。"
      }
    };
  }

  function stopGateway() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    phase = enabled ? "stopped" : "disabled";
    return { status: 200, data: { ok: true, phase: phase, running: false } };
  }

  function close() {
    running = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  return {
    dataFile: dataFile,
    health: health,
    getStatus: getStatus,
    startQr: startQr,
    pollQr: pollQr,
    createPairCode: createPairCode,
    listSessions: listSessions,
    unpair: unpair,
    startGateway: startGateway,
    stopGateway: stopGateway,
    pollOnce: pollOnce,
    close: close,
    // 测试辅助：读取脱敏后的内部计数，不暴露 token / 原始用户 ID。
    _debug: function () {
      return {
        phase: phase,
        running: running,
        cursor: data.cursor,
        sessions: data.sessions.length,
        drafts: data.drafts.length,
        seen: data.seen.length
      };
    }
  };
}

module.exports = {
  createWechatGateway: createWechatGateway,
  DATA_FILE: DATA_FILE
};
