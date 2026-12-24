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
const ai = require("./ai.js");
const { createIlink } = require("./wechat-ilink.js");

const DATA_FILE = "wechat-gateway.json";
const SEEN_LIMIT = 300;
const DRAFT_LIMIT = 30;
const BACKOFF_MS = [2000, 5000, 10000, 30000];
// S6.6：每个已配对用户的短期上下文最多 6 轮（user + assistant 各一条），只在内存中。
const AI_HISTORY_TURNS = 6;
const AI_HISTORY_MAX_MESSAGES = AI_HISTORY_TURNS * 2;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
// S6.6.1：Windows 上 rename 会偶发 EPERM/EBUSY（杀毒/索引/句柄未释放），做有限同步重试。
const RENAME_RETRY_DELAYS = [20, 40, 80, 160, 320];
const RETRYABLE_FS_CODES = ["EPERM", "EBUSY", "EACCES"];
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  try {
    Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
  } catch (err) {
    const until = Date.now() + ms;
    while (Date.now() < until) { /* 兜底自旋 */ }
  }
}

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
  let lastAiErrorKind = "";
  // S6.6.1：本地持久化错误独立记录，绝不覆盖 iLink 协议 / 发送错误分类。
  let storageErrorKind = "";
  let storageError = "";
  let storageErrorAt = "";
  let tmpSeq = 0;
  let running = false;
  let timer = null;
  let failures = 0;
  // S6.6 模型聊天历史：只在内存，不落盘、不进业务导出，网关重启即清空。
  const chatHistory = new Map();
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
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions.map(function (session) {
          const copy = Object.assign({}, session);
          // S6.6：context_token 只允许留在内存，旧文件里残留的字段在加载时丢弃。
          copy.contextToken = "";
          copy.contextAt = "";
          return copy;
        }) : [],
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

  function storageMark(kind) {
    storageErrorKind = kind;
    // 只给简短原因，不含路径、token、用户 ID 或聊天内容。
    storageError = "本机运行状态保存失败，请稍后重试或查看服务端日志";
    storageErrorAt = iso();
  }

  function storageClear() {
    if (!storageErrorKind) return;
    storageErrorKind = "";
    storageError = "";
    storageErrorAt = "";
  }

  function persist() {
    let temp = "";
    try {
      fs.mkdirSync(path.dirname(dataFile), { recursive: true });
      data.updatedAt = iso();
      // S6.6：持久化前剥离 context_token，运行数据文件不再保存会话凭证。
      const snapshot = JSON.parse(JSON.stringify(data));
      snapshot.sessions = (snapshot.sessions || []).map(function (session) {
        const copy = Object.assign({}, session);
        delete copy.contextToken;
        delete copy.contextAt;
        return copy;
      });

      // S6.6.1：临时文件名加入 pid + 序号 + 随机串，避免并发/残留 .tmp 互相覆盖。
      tmpSeq += 1;
      temp = dataFile + "." + process.pid + "." + tmpSeq + "-" + randomCode(6) + ".tmp";
      fs.writeFileSync(temp, JSON.stringify(snapshot), "utf8");

      for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS.length; attempt += 1) {
        try {
          fs.renameSync(temp, dataFile);
          storageClear();
          return true;
        } catch (err) {
          const code = String((err && err.code) || "");
          const retryable = RETRYABLE_FS_CODES.indexOf(code) >= 0;
          if (!retryable || attempt >= RENAME_RETRY_DELAYS.length) break;
          sleepSync(RENAME_RETRY_DELAYS[attempt]);
        }
      }
      // 不覆盖 lastErrorKind / lastError：协议与本地存储错误分开暴露。
      storageMark("storage-rename");
      return false;
    } catch (err) {
      storageMark("storage-write");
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
      errorKind: lastErrorKind || "",
      // S6.6：只暴露是否配置了模型，绝不返回模型地址、Key 或聊天内容。
      aiConfigured: Boolean(cfg.llm && cfg.llm.configured)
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
        aiConfigured: Boolean(cfg.llm && cfg.llm.configured),
        lastAiErrorKind: lastAiErrorKind || "",
        // S6.6.1：本地持久化错误与 iLink 协议错误分开暴露，且不含路径 / token / 用户 ID。
        storageError: Boolean(storageErrorKind),
        storageErrorKind: storageErrorKind || "",
        storageErrorAt: storageErrorAt || "",
        storageNote: storageError || "",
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
    let tokenSaved = true;
    if (result.status === "confirmed") {
      data.botToken = result.botToken;
      if (result.ilinkBotId) data.ilinkBotId = result.ilinkBotId;
      tokenSaved = persist();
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
          ? (tokenSaved
            ? "已确认登录，凭证只保存在服务端运行数据中，现在可以启动网关。"
            : "已确认登录，但本机运行状态保存失败：重启后需要重新扫码，请查看服务端日志后重试。")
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
    if (!persist()) {
      // 未落盘就不让前端误以为配对码已保存。
      data.pairCodes = data.pairCodes.filter(function (item) { return item.code !== code; });
      return {
        status: 500,
        data: {
          ok: false,
          error: "本机运行状态保存失败，配对码未保存，请稍后重试或查看服务端日志。"
        }
      };
    }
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
    // S6.6：解绑即清空该用户的短期模型上下文。
    chatHistory.delete(session.userId);
    data.drafts.forEach(function (draft) {
      if (draft.userId === session.userId && draft.status === "pending") {
        draft.status = "cancelled";
        draft.cancelledAt = at;
      }
    });
    const removedSaved = persist();
    if (!removedSaved) {
      return {
        status: 500,
        data: {
          ok: false,
          id: id,
          removed: true,
          error: "已在内存中解绑，但本机运行状态保存失败：重启后可能恢复旧会话，请重试或查看服务端日志。"
        }
      };
    }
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
    const pairedSaved = persist();
    if (!running) phase = "idle";
    await deliver(
      msg,
      pairedSaved
        ? "配对成功。可以发送：余额 / 今日支出（只读），或「晚饭 18」（先出草稿，再发送「确认 编号」才入账）。"
        : "配对已在内存中生效，但本机运行状态保存失败：重启后会丢失配对，请查看服务端日志或稍后重新发送 /pair 配对码。"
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
    const confirmSaved = persist();
    await deliver(
      msg,
      commands.confirmReply(added.entry, normalized.state) +
        (confirmSaved ? "" : "\n注意：本机运行状态保存失败：账单已写入，但草稿确认状态可能没有落盘，请查看服务端日志。")
    );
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
    const cancelSaved = persist();
    await deliver(
      msg,
      commands.cancelReply(draft) +
        (cancelSaved ? "" : "\n注意：本机运行状态保存失败：取消状态可能没有落盘，请查看服务端日志。")
    );
  }

  function nextDraftCode() {
    let code = "";
    do {
      code = String(crypto.randomBytes(3).readUIntBE(0, 3) % 10000).padStart(4, "0");
    } while (data.drafts.some(function (item) { return item.code === code && item.status === "pending"; }));
    return code;
  }

  // 草稿统一入口：parser 文本与模型 suggestion 共用同一套绑定 / 过期 / 编号规则。
  function pushDraft(userId, draftData, source, nowMs) {
    const draft = {
      id: "wd_" + sha1(userId + "|" + nowMs + "|" + randomCode(4)).slice(0, 12),
      code: nextDraftCode(),
      userId: userId,
      note: draftData.note,
      amountCents: draftData.amountCents,
      category: draftData.category,
      date: draftData.date,
      status: "pending",
      source: source || "parser",
      createdAt: iso(nowMs),
      expiresAt: nowMs + commands.DRAFT_TTL_MS
    };
    data.drafts.push(draft);
    prune(nowMs);
    const saved = persist();
    return { draft: draft, saved: saved };
  }

  function aiHistory(userId) {
    return chatHistory.get(userId) || [];
  }

  function rememberExchange(userId, question, reply) {
    const list = aiHistory(userId).concat([
      { role: "user", content: String(question || "").slice(0, 200) },
      { role: "assistant", content: String(reply || "").slice(0, 240) }
    ]);
    chatHistory.set(userId, list.slice(-AI_HISTORY_MAX_MESSAGES));
  }

  /*
   * S6.6：确定性命令与 parser 记账都处理不了时，才调用受限模型。
   * - 只能返回自然语言或记账 suggestion；suggestion 仍走草稿 + 确认 + revision 条件写入。
   * - 模型不可用 / 超时 / 非法 JSON：降级为本地规则问答或帮助文案，只回复一次。
   */
  async function handleModelFallback(session, msg, text, state) {
    const summary = commands.buildModelSummary(state, {
      drafts: pendingDrafts().filter(function (draft) { return draft.userId === session.userId; }).length
    });

    let result = null;
    try {
      result = await ai.wechatReply(cfg, {
        question: text,
        summary: summary,
        history: aiHistory(session.userId),
        timeoutMs: cfg.wechatAiTimeoutMs
      });
    } catch (err) {
      result = { ok: false, reason: "internal", error: "微信问答模型内部错误，已回退本地帮助。" };
    }

    if (!result || !result.ok) {
      lastAiErrorKind = "model-" + String((result && result.reason) || "unavailable");
      const local = commands.answerQuery(state, text);
      const reply = local.ok ? local.reply : commands.helpText();
      rememberExchange(session.userId, text, reply);
      await deliver(msg, reply);
      return;
    }

    lastAiErrorKind = "";
    if (result.suggestion) {
      const nowMs = nowFn();
      const madeDraft = pushDraft(session.userId, result.suggestion, "model", nowMs);
      const reply = commands.describeDraft(madeDraft.draft, nowMs) +
        (madeDraft.saved ? "" : "\n注意：本机运行状态保存失败，草稿可能无法在重启后恢复，请查看服务端日志。");
      rememberExchange(session.userId, text, reply);
      await deliver(msg, reply);
      return;
    }

    rememberExchange(session.userId, text, result.reply);
    await deliver(msg, result.reply);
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

    // S6.6.3：确定性拦截不支持的自然语言写操作意图。必须在查询 / parser / 模型 / 本地兜底之前，
    // 且不依赖模型提示词；命中后不写账、不改任务 / 日记 / 规矩、不导入恢复，也不调用模型。
    if (commands.detectWriteIntent(text)) {
      await deliver(msg, commands.WRITE_INTENT_REPLY);
      return;
    }

    const state = readState();
    if (!state) {
      await deliver(msg, "本地还没有同步存档：请先在 CampusMate 页面保存一次状态，再使用微信查询与记账。");
      return;
    }

    if (cmd.kind === "query") {
      const answer = commands.answerQuery(state, text);
      if (answer.ok) {
        await deliver(msg, answer.reply);
        return;
      }
      // 确定性只读查询处理不了，再交给受限模型（仍然只读）。
      await handleModelFallback(session, msg, text, state);
      return;
    }

    if (cmd.kind === "text") {
      const made = commands.makeDraft(state, text);
      if (made.ok) {
        const nowMs = nowFn();
        const madeDraft = pushDraft(session.userId, made.draft, "parser", nowMs);
        await deliver(
          msg,
          commands.describeDraft(madeDraft.draft, nowMs) +
            (madeDraft.saved ? "" : "\n注意：本机运行状态保存失败，草稿可能无法在重启后恢复，请查看服务端日志。")
        );
        return;
      }
      // parser 稳定识别不了的自然语言才进入模型（优先级最低）。
      await handleModelFallback(session, msg, text, state);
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
    // 测试辅助：读取脱敏后的内部计数，不暴露 token / 原始用户 ID / 聊天内容。
    _debug: function () {
      let historyMessages = 0;
      chatHistory.forEach(function (list) { historyMessages += list.length; });
      return {
        phase: phase,
        running: running,
        cursor: data.cursor,
        sessions: data.sessions.length,
        drafts: data.drafts.length,
        seen: data.seen.length,
        aiHistoryUsers: chatHistory.size,
        aiHistoryMessages: historyMessages,
        lastAiErrorKind: lastAiErrorKind || "",
        storageErrorKind: storageErrorKind || ""
      };
    }
  };
}

module.exports = {
  createWechatGateway: createWechatGateway,
  DATA_FILE: DATA_FILE
};
