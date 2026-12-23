(function () {
  "use strict";

  /*
   * S6/S6.2 前端同步层：探测本地后端、冲突决策、加载/上传状态、调用 AI / OCR / 群机器人接口。
   *
   * 边界：
   * - 纯静态（file://）与后端未启动时完全降级为 localStorage，不发起任何请求。
   * - 只保存「是否已配置」，不接触 API Key / Webhook；本地令牌由用户写入 localStorage。
   * - 单用户最后写入优先，但旧远端绝不静默覆盖较新的本地存档。
   */

  var CM = (window.CM = window.CM || {});

  var TOKEN_KEY = "campusmate_trae_v1_local_token";
  var PUSH_CHANNEL_KEY = "campusmate_trae_v1_notify_channel";
  var TIMEOUT_DEFAULT = 8000;
  var TIMEOUT_CHAT = 22000;
  var TIMEOUT_OCR = 40000;
  var TIMEOUT_NOTIFY = 15000;
  var TIMEOUT_WECHAT = 15000;
  var TIMEOUT_WECHAT_QR = 45000;
  var SAVE_TIMEOUT = 12000;

  var retryDelays = [800, 1600, 3200];
  var debounceMs = 400;

  var info = {
    supported: false,
    available: false,
    mode: "local",
    checkedAt: "",
    dataDir: "",
    tokenRequired: false,
    hasState: false,
    remoteUpdatedAt: "",
    remoteSchemaVersion: null,
    serverSchemaVersion: null,
    schemaMismatch: false,
    status: "idle",
    lastFailureKind: "",
    lastError: "",
    lastSavedAt: "",
    retryCount: 0,
    nextRetryAt: "",
    pendingWrite: false,
    unflushed: false,
    capabilities: { ai: false, ocr: false, feishu: false, qq: false }
  };

  var saveTimer = null;
  var saveChain = Promise.resolve();
  var pendingSnapshot = null;
  var lastNotify = null;

  // S6.4 微信网关只保存展示状态（内存），不写 localStorage 主存档：
  // 不保存 botToken、context_token、配对码或原始微信用户 ID。
  var wechatUi = {
    available: false,
    enabled: false,
    configured: false,
    phase: "disabled",
    running: false,
    pairedSessions: 0,
    drafts: 0,
    lastError: "",
    lastErrorKind: "",
    qrStatus: "",
    qrImage: "",
    qrText: "",
    qrExpiresAt: "",
    pairCode: "",
    pairCodeExpiresAt: "",
    sessions: [],
    notice: "",
    noticeTone: ""
  };

  function nowIso() {
    return new Date().toISOString();
  }

  function isSupported() {
    var loc = window.location || {};
    return loc.protocol === "http:" || loc.protocol === "https:";
  }

  function readToken() {
    try {
      return window.localStorage ? String(window.localStorage.getItem(TOKEN_KEY) || "") : "";
    } catch (err) {
      return "";
    }
  }

  // S6.3：真实推送只支持飞书 / QQ。旧版本保存过 wecom 或其他值时必须安全回退飞书。
  function normalizePushChannel(value) {
    return String(value == null ? "" : value).trim().toLowerCase() === "qq" ? "qq" : "feishu";
  }

  function readPushChannel() {
    var raw = null;
    try {
      if (!window.localStorage) return "feishu";
      raw = window.localStorage.getItem(PUSH_CHANNEL_KEY);
      if (raw === null) raw = window.localStorage.getItem("notifyChannel");
    } catch (err) {
      return "feishu";
    }

    var channel = normalizePushChannel(raw);
    if (raw !== null && raw !== channel) {
      try {
        window.localStorage.setItem(PUSH_CHANNEL_KEY, channel);
        if (window.localStorage.getItem("notifyChannel") !== null) {
          window.localStorage.setItem("notifyChannel", channel);
        }
      } catch (err) {
        /* 本地存储不可用时只做内存回退，不影响存档 */
      }
    }
    return channel;
  }

  function setPushChannel(value) {
    var channel = normalizePushChannel(value);
    try {
      if (window.localStorage) window.localStorage.setItem(PUSH_CHANNEL_KEY, channel);
    } catch (err) {
      /* 忽略存储异常 */
    }
    return channel;
  }

  // 统一脱敏：错误信息绝不带 Token / Key / 完整 Webhook / URL。
  function sanitizeMessage(message) {
    return String(message == null ? "" : message)
      .replace(/https?:\/\/[^\s"']+/gi, "[已隐藏地址]")
      .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, "Bearer ***")
      .replace(/\bsk-[A-Za-z0-9_\-]{6,}\b/g, "sk-***")
      .slice(0, 240);
  }

  function describeError(err) {
    if (!err) return "未知错误";
    if (err.status === 401) {
      return "本地后端要求令牌：请在浏览器 localStorage 写入 " + TOKEN_KEY + " 后刷新";
    }
    if (err.status === 403) return "本地后端拒绝访问（仅允许本机回环请求）";
    if (err.status === 413) return "请求体过大：" + sanitizeMessage(err.message || "已超过上限");
    if (err.status === 503) return sanitizeMessage(err.message || "该能力未配置");
    if (err.name === "AbortError") return "请求超时：本地后端无响应";
    return sanitizeMessage(err.message || err);
  }

  function request(method, urlPath, body, timeoutMs) {
    var impl = typeof window.fetch === "function" ? window.fetch : null;
    if (!impl) return Promise.reject(new Error("当前浏览器不支持 fetch，已回退本地模式"));

    var controller = typeof window.AbortController === "function" ? new window.AbortController() : null;
    var headers = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    var token = readToken();
    if (token) headers["X-CampusMate-Token"] = token;

    var limit = timeoutMs || TIMEOUT_DEFAULT;
    var timer = null;

    var timeoutPromise = new Promise(function (resolve, reject) {
      timer = window.setTimeout(function () {
        if (controller) {
          try {
            controller.abort();
          } catch (err) {
            /* 忽略中断异常 */
          }
        }
        reject(new Error("请求超时"));
      }, limit);
    });

    var fetchPromise = impl.call(window, urlPath, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try {
          data = text ? JSON.parse(text) : null;
        } catch (err) {
          data = null;
        }
        if (!res.ok) {
          var error = new Error((data && data.error) || ("HTTP " + res.status));
          error.status = res.status;
          error.data = data;
          throw error;
        }
        return data;
      });
    });

    return Promise.race([fetchPromise, timeoutPromise]).then(function (data) {
      window.clearTimeout(timer);
      return data;
    }, function (err) {
      window.clearTimeout(timer);
      throw err;
    });
  }

  /* ---------- S6.2 纯策略函数（可在 Node 中断言） ---------- */

  function parseTimestamp(value) {
    if (typeof value !== "string" || !value.trim()) return null;
    var ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }

  function canonicalState(state) {
    var copy = JSON.parse(JSON.stringify(state || {}));
    delete copy.updatedAt;
    return JSON.stringify(copy);
  }

  function businessEqual(a, b) {
    return canonicalState(a) === canonicalState(b);
  }

  function classifyError(err, data) {
    var status = Number(err && err.status ? err.status : (err && err.statusCode ? err.statusCode : 0));
    var message = String((err && err.message) || "");
    var payload = data || (err && err.data) || null;
    if (status === 400 || /schemaVersion|存档校验|缺少必要字段/i.test(message)) {
      return { kind: "schema", status: status || 400, retryable: false };
    }
    if (status === 401 || status === 403 || status === 404 || status === 413) {
      return { kind: "fatal", status: status, retryable: false };
    }
    if (!status || status >= 500 || status === 429 || err && (err.name === "AbortError" || err.code === "timeout")) {
      return { kind: "retryable", status: status, retryable: true };
    }
    return { kind: "retryable", status: status, retryable: true };
  }

  /*
   * 冲突决策表：单用户最后写入优先，但旧远端不得静默覆盖较新的本地。
   * 返回 action: upload-local | load-remote | ask-user | in-sync | no-remote
   */
  function decideConflict(localState, remote, options) {
    var opts = options || {};
    var local = CM.storage.normalize(localState || {}).state;
    var remoteState = remote && remote.state ? remote.state : null;
    var localTime = parseTimestamp(local.updatedAt);
    // 业务时间优先取远端 state.updatedAt（真正的内容时间）；
    // 旧存档缺少该字段时回退到 /api/state 外层 updatedAt（服务端保存时间）。
    var remoteStateTime = remoteState ? parseTimestamp(remoteState.updatedAt) : null;
    var remoteOuterTime = remote ? parseTimestamp(remote.updatedAt) : null;
    var remoteTime = remoteStateTime !== null ? remoteStateTime : remoteOuterTime;
    var rawRemoteSchema = remote
      ? Number(
          remote.schemaVersion != null
            ? remote.schemaVersion
            : (remoteState && remoteState.schemaVersion)
        )
      : null;
    if (!Number.isFinite(rawRemoteSchema) || rawRemoteSchema <= 0) rawRemoteSchema = null;

    var decision = {
      action: "no-remote",
      reason: "no-remote",
      localUpdatedAt: local.updatedAt || "",
      remoteUpdatedAt: (remoteState && remoteState.updatedAt) || (remote && remote.updatedAt) || "",
      remoteOuterUpdatedAt: (remote && remote.updatedAt) || "",
      localSchemaVersion: local.schemaVersion,
      remoteSchemaVersion: rawRemoteSchema,
      sameContent: false,
      needsBackup: false,
      migrateRemote: false
    };

    if (!remoteState) return decision;

    decision.sameContent = businessEqual(local, CM.storage.normalize(remoteState).state);

    if (localTime === null || remoteTime === null) {
      decision.action = "ask-user";
      decision.reason = "invalid-time";
      return decision;
    }

    if (opts.hasPendingLocalWrites) {
      decision.action = localTime >= remoteTime ? "upload-local" : "ask-user";
      decision.reason = "pending-local-writes";
      return decision;
    }

    if (localTime > remoteTime) {
      // 内容完全一致时没有丢失风险，不因毫秒级时间差触发无意义上传或冲突。
      if (decision.sameContent) {
        decision.action = "in-sync";
        decision.reason = "same-content";
        return decision;
      }
      decision.action = "upload-local";
      decision.reason = "local-newer";
      return decision;
    }

    if (remoteTime > localTime) {
      decision.action = "load-remote";
      decision.reason = "remote-newer";
      decision.needsBackup = !decision.sameContent;
      return decision;
    }

    // 时间相同：schema 不同按「同内容迁移」处理，内容不同则交给用户。
    var schemaDiffers = rawRemoteSchema !== null && rawRemoteSchema !== local.schemaVersion;
    if (schemaDiffers) {
      if (decision.sameContent) {
        decision.action = "load-remote";
        decision.reason = "migrate-remote";
        decision.migrateRemote = true;
        return decision;
      }
      decision.action = "ask-user";
      decision.reason = "schema-mismatch-content";
      return decision;
    }

    if (decision.sameContent) {
      decision.action = "in-sync";
      decision.reason = "same-content";
      return decision;
    }

    decision.action = "ask-user";
    decision.reason = "same-time-different-content";
    return decision;
  }

  /* ---------- 探测 / 保存 / 重试 ---------- */

  function probe() {
    info.checkedAt = nowIso();

    if (!isSupported()) {
      info.supported = false;
      info.available = false;
      info.mode = "local";
      info.lastError = "file:// 纯静态模式：使用浏览器 localStorage，本地后端未启用。";
      return Promise.resolve({ mode: "local", hasState: false, state: null, updatedAt: "", schemaVersion: null });
    }

    info.supported = true;
    return request("GET", "/api/health", undefined, 5000).then(function (health) {
      info.available = Boolean(health && health.ok);
      info.mode = health && health.storage && health.storage.mode === "file" ? "file" : "sqlite";
      info.dataDir = health && health.storage ? String(health.storage.dataDir || "") : "";
      info.tokenRequired = Boolean(health && health.tokenRequired);
      info.serverSchemaVersion = health && Number.isFinite(Number(health.schemaVersion))
        ? Number(health.schemaVersion)
        : (health && health.storage && Number.isFinite(Number(health.storage.schemaVersion))
            ? Number(health.storage.schemaVersion)
            : null);
      info.schemaMismatch = Boolean(
        info.serverSchemaVersion !== null && info.serverSchemaVersion < CM.storage.SCHEMA_VERSION
      );
      info.capabilities = {
        ai: Boolean(health && health.ai && health.ai.configured),
        ocr: Boolean(health && health.ocr && health.ocr.configured),
        feishu: Boolean(health && health.notify && health.notify.feishu && health.notify.feishu.configured),
        qq: Boolean(health && health.notify && health.notify.qq && health.notify.qq.configured),
        wechat: Boolean(health && health.wechat && health.wechat.enabled)
      };
      applyWechatHealth(health);
      info.lastError = "";
      return request("GET", "/api/state", undefined, 5000);
    }).then(function (payload) {
      info.hasState = Boolean(payload && payload.hasState);
      info.remoteUpdatedAt = payload && payload.updatedAt ? payload.updatedAt : "";
      info.remoteSchemaVersion = payload && Number.isFinite(Number(payload.schemaVersion))
        ? Number(payload.schemaVersion)
        : info.serverSchemaVersion;
      return {
        mode: info.mode,
        hasState: info.hasState,
        state: payload && payload.state ? payload.state : null,
        updatedAt: info.remoteUpdatedAt,
        schemaVersion: info.remoteSchemaVersion
      };
    }).catch(function (err) {
      info.available = false;
      info.mode = "local";
      info.lastError = describeError(err);
      return { mode: "local", hasState: false, state: null, updatedAt: "", schemaVersion: null, error: info.lastError };
    });
  }

  function wait(ms) {
    return new Promise(function (resolve) {
      (window.setTimeout || setTimeout)(resolve, ms);
    });
  }

  function schemaFailureMessage() {
    return "后端版本或存档校验失败：请在 campusmate 目录重启 node server/index.js；在此之前不会用旧远端覆盖本地。";
  }

  function markFailure(kind, message, attemptCount) {
    info.lastFailureKind = kind;
    info.lastError = sanitizeMessage(message);
    info.retryCount = attemptCount;
    if (kind === "schema") {
      info.status = "schema-rejected";
      info.nextRetryAt = "";
    } else {
      info.status = "error";
    }
    info.pendingWrite = true;
    info.unflushed = true;
  }

  function attemptSave(state, attempt) {
    info.status = "saving";
    return request("PUT", "/api/state", { state: state }, SAVE_TIMEOUT).then(function (data) {
      info.hasState = true;
      info.lastSavedAt = data && data.savedAt ? data.savedAt : nowIso();
      info.status = "saved";
      info.lastError = "";
      info.lastFailureKind = "";
      info.retryCount = 0;
      info.nextRetryAt = "";
      info.pendingWrite = false;
      info.unflushed = false;
      if (data && Number.isFinite(Number(data.schemaVersion))) {
        info.serverSchemaVersion = Number(data.schemaVersion);
        info.schemaMismatch = info.serverSchemaVersion < CM.storage.SCHEMA_VERSION;
      }
      return { ok: true, mode: data && data.mode, savedAt: info.lastSavedAt, versions: data && data.versions, schemaVersion: data && data.schemaVersion };
    }).catch(function (err) {
      var classified = classifyError(err, err && err.data);
      var message = classified.kind === "schema" ? schemaFailureMessage() : describeError(err);
      var canRetry = classified.kind === "retryable" && attempt < retryDelays.length;
      if (canRetry) {
        var delay = retryDelays[attempt];
        info.lastFailureKind = classified.kind;
        info.lastError = sanitizeMessage(message);
        info.status = "error";
        info.retryCount = attempt + 1;
        info.nextRetryAt = new Date(Date.now() + delay).toISOString();
        info.pendingWrite = true;
        info.unflushed = true;
        return wait(delay).then(function () {
          return attemptSave(state, attempt + 1);
        });
      }
      markFailure(classified.kind, message, attempt);
      return {
        ok: false,
        kind: classified.kind,
        status: classified.status,
        error: info.lastError,
        retries: attempt
      };
    });
  }

  function saveRemote(state, options) {
    var opts = options || {};
    if (!info.available) {
      info.pendingWrite = true;
      info.unflushed = true;
      return Promise.resolve({ ok: false, skipped: true, error: info.lastError || "本地后端不可用" });
    }
    pendingSnapshot = JSON.parse(JSON.stringify(state));
    lastNotify = typeof opts.onError === "function" ? opts.onError : lastNotify;
    info.pendingWrite = true;
    info.unflushed = true;
    info.lastError = "";
    info.retryCount = 0;
    info.nextRetryAt = "";
    info.status = "saving";
    return attemptSave(pendingSnapshot, 0).then(function (res) {
      if (!res.ok && opts.onError) opts.onError(res.error, res);
      if (res.ok) {
        pendingSnapshot = null;
        if (opts.clearConflict && typeof opts.clearConflict === "function") opts.clearConflict();
      }
      return res;
    });
  }

  // 记账等写入后调用：防抖 + 串行，失败不抛异常（本地存档已经写好）。
  function queueSave(stateSnapshot, onError, onSaved) {
    if (!info.available) {
      info.pendingWrite = true;
      info.unflushed = true;
      info.status = "error";
      info.lastError = info.lastError || "本地后端不可用，仍有未同步内容";
      return;
    }
    pendingSnapshot = JSON.parse(JSON.stringify(stateSnapshot));
    info.pendingWrite = true;
    info.unflushed = true;
    info.status = "saving";
    var notify = typeof onError === "function" ? onError : null;
    var saved = typeof onSaved === "function" ? onSaved : null;
    lastNotify = notify;
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(function () {
      saveTimer = null;
      saveChain = saveChain.then(function () {
        if (!pendingSnapshot) return { ok: true, skipped: true };
        var snapshot = pendingSnapshot;
        return attemptSave(snapshot, 0).then(function (res) {
          if (res.ok) {
            pendingSnapshot = null;
            if (saved) saved(res);
          } else if (notify) {
            notify(res.error, res);
          }
          return res;
        });
      });
    }, debounceMs);
  }

  function retryNow() {
    if (!pendingSnapshot) {
      return Promise.resolve({ ok: true, skipped: true, note: "没有待同步内容" });
    }
    return saveRemote(pendingSnapshot, { onError: lastNotify });
  }

  // pagehide / visibilitychange=hidden：尽量补存一次；失败时保留 pending 标记。
  function flushBeforeUnload() {
    if (!info.available || !info.pendingWrite || !pendingSnapshot) return false;
    var impl = typeof window.fetch === "function" ? window.fetch : null;
    if (!impl) {
      info.unflushed = true;
      return false;
    }
    var headers = { "Content-Type": "application/json", Accept: "application/json" };
    var token = readToken();
    if (token) headers["X-CampusMate-Token"] = token;
    try {
      var task = impl.call(window, "/api/state", {
        method: "PUT",
        headers: headers,
        body: JSON.stringify({ state: pendingSnapshot }),
        keepalive: true
      });
      if (task && typeof task.then === "function") {
        task.then(function (res) {
          if (res && res.ok) {
            info.pendingWrite = false;
            info.unflushed = false;
            info.status = "saved";
            info.lastSavedAt = nowIso();
          }
        }).catch(function () {
          info.unflushed = true;
        });
      }
      return true;
    } catch (err) {
      info.unflushed = true;
      return false;
    }
  }

  function markSynced(updatedAt) {
    info.status = "saved";
    info.pendingWrite = false;
    info.unflushed = false;
    if (updatedAt) info.lastSavedAt = updatedAt;
  }

  function init(localState) {
    return probe().then(function (result) {
      if (!info.available) {
        return { action: "local", mode: "local", state: null, error: result.error || info.lastError };
      }
      if (!result.hasState || !result.state) {
        return saveRemote(localState).then(function (res) {
          return { action: res.ok ? "uploaded" : "upload-failed", mode: info.mode, error: res.error || "" };
        });
      }

      var remoteNorm = CM.storage.normalize(result.state);
      var decision = decideConflict(localState, {
        state: result.state,
        updatedAt: result.updatedAt,
        schemaVersion: result.schemaVersion
      }, { hasPendingLocalWrites: info.pendingWrite });

      if (decision.action === "in-sync") {
        markSynced(result.updatedAt);
        return {
          action: "in-sync",
          mode: info.mode,
          state: remoteNorm.state,
          issues: remoteNorm.issues,
          decision: decision
        };
      }
      if (decision.action === "load-remote") {
        markSynced(result.updatedAt);
        return {
          action: "remote-loaded",
          mode: info.mode,
          state: remoteNorm.state,
          issues: remoteNorm.issues,
          decision: decision,
          needsBackup: decision.needsBackup,
          migrateRemote: decision.migrateRemote
        };
      }
      if (decision.action === "upload-local") {
        return {
          action: "conflict",
          mode: info.mode,
          state: remoteNorm.state,
          issues: remoteNorm.issues,
          decision: decision
        };
      }
      return {
        action: "conflict",
        mode: info.mode,
        state: remoteNorm.state,
        issues: remoteNorm.issues,
        decision: decision
      };
    });
  }

  function chat(message, summary) {
    if (!info.available) return Promise.resolve({ ok: false, available: false, error: info.lastError || "本地后端不可用" });
    return request("POST", "/api/ai/chat", { message: message, summary: summary }, TIMEOUT_CHAT)
      .then(function (data) { return { ok: true, available: true, data: data }; })
      .catch(function (err) {
        info.lastError = describeError(err);
        return { ok: false, available: true, error: info.lastError, status: err.status || 0 };
      });
  }

  function receiptOcr(imageDataUrl) {
    if (!info.available) return Promise.resolve({ ok: false, available: false, error: info.lastError || "本地后端不可用" });
    return request("POST", "/api/ai/receipt-ocr", { image: imageDataUrl }, TIMEOUT_OCR)
      .then(function (data) { return { ok: true, available: true, data: data }; })
      .catch(function (err) {
        info.lastError = describeError(err);
        return { ok: false, available: true, error: info.lastError, status: err.status || 0 };
      });
  }

  function notifyTest(channel) {
    if (!info.available) return Promise.resolve({ ok: false, available: false, error: info.lastError || "本地后端不可用" });
    return request("POST", "/api/notify/test", { channel: channel }, TIMEOUT_NOTIFY)
      .then(function (data) { return { ok: true, available: true, data: data }; })
      .catch(function (err) {
        return {
          ok: false,
          available: true,
          error: describeError(err),
          status: err.status || 0,
          data: err.data || null
        };
      });
  }

  function notifyBriefing(channel, title, lines) {
    if (!info.available) return Promise.resolve({ ok: false, available: false, error: info.lastError || "本地后端不可用" });
    return request("POST", "/api/notify/briefing", {
      channel: channel,
      title: title,
      lines: lines
    }, TIMEOUT_NOTIFY).then(function (data) {
      return { ok: true, available: true, data: data };
    }).catch(function (err) {
      return {
        ok: false,
        available: true,
        error: describeError(err),
        status: err.status || 0,
        data: err.data || null
      };
    });
  }

  /* ---------- S6.4 微信 iLink 实验性双向网关 ---------- */

  function applyWechatHealth(health) {
    var w = health && health.wechat;
    wechatUi.available = Boolean(info.available);
    if (!w || typeof w !== "object") {
      wechatUi.enabled = false;
      wechatUi.phase = "disabled";
      return;
    }
    wechatUi.enabled = Boolean(w.enabled);
    wechatUi.configured = Boolean(w.configured);
    wechatUi.phase = String(w.phase || (wechatUi.enabled ? "idle" : "disabled"));
    wechatUi.pairedSessions = Number.isFinite(Number(w.pairedSessions)) ? Number(w.pairedSessions) : 0;
    wechatUi.drafts = Number.isFinite(Number(w.drafts)) ? Number(w.drafts) : 0;
    wechatUi.lastErrorKind = String(w.errorKind || "");
  }

  function mergeWechat(data) {
    if (!data || typeof data !== "object") return;
    if (typeof data.enabled === "boolean") wechatUi.enabled = data.enabled;
    if (typeof data.configured === "boolean") wechatUi.configured = data.configured;
    if (typeof data.phase === "string" && data.phase) wechatUi.phase = data.phase;
    if (typeof data.running === "boolean") wechatUi.running = data.running;
    if (Number.isFinite(Number(data.pairedSessions))) wechatUi.pairedSessions = Number(data.pairedSessions);
    if (Number.isFinite(Number(data.drafts))) wechatUi.drafts = Number(data.drafts);
    if (typeof data.lastError === "string") wechatUi.lastError = sanitizeMessage(data.lastError);
    if (typeof data.lastErrorKind === "string" && data.lastErrorKind) wechatUi.lastErrorKind = data.lastErrorKind;
    if (typeof data.qrImage === "string") wechatUi.qrImage = data.qrImage;
    if (typeof data.qrText === "string") wechatUi.qrText = data.qrText;
    if (data.qr && typeof data.qr === "object") {
      wechatUi.qrStatus = String(data.qr.status || "");
      wechatUi.qrExpiresAt = String(data.qr.expiresAt || "");
      if (!data.qr.hasImage && !wechatUi.qrImage) wechatUi.qrImage = "";
    }
    if (typeof data.status === "string" && data.status) wechatUi.qrStatus = data.status;
    if (typeof data.code === "string" && data.code) {
      wechatUi.pairCode = data.code;
      wechatUi.pairCodeExpiresAt = String(data.expiresAt || "");
    }
    if (Array.isArray(data.sessions)) wechatUi.sessions = data.sessions;
  }

  function setWechatNotice(text, tone) {
    wechatUi.notice = String(text == null ? "" : text);
    wechatUi.noticeTone = tone === "ok" || tone === "error" ? tone : "";
    return wechatUi.notice;
  }

  function getWechatUi() {
    return {
      available: wechatUi.available,
      enabled: wechatUi.enabled,
      configured: wechatUi.configured,
      phase: wechatUi.phase,
      running: wechatUi.running,
      pairedSessions: wechatUi.pairedSessions,
      drafts: wechatUi.drafts,
      lastError: wechatUi.lastError,
      lastErrorKind: wechatUi.lastErrorKind,
      qrStatus: wechatUi.qrStatus,
      qrImage: wechatUi.qrImage,
      qrText: wechatUi.qrText,
      qrExpiresAt: wechatUi.qrExpiresAt,
      pairCode: wechatUi.pairCode,
      pairCodeExpiresAt: wechatUi.pairCodeExpiresAt,
      sessions: wechatUi.sessions.slice(),
      notice: wechatUi.notice,
      noticeTone: wechatUi.noticeTone
    };
  }

  function wechatCall(method, urlPath, timeoutMs) {
    if (!info.available) {
      var offline = info.lastError || "本地后端不可用：微信网关只在本地后端运行时可用";
      wechatUi.available = false;
      return Promise.resolve({ ok: false, available: false, error: offline, status: 0, data: null });
    }
    return request(method, urlPath, undefined, timeoutMs || TIMEOUT_WECHAT).then(function (data) {
      mergeWechat(data);
      return { ok: true, available: true, data: data };
    }).catch(function (err) {
      var message = describeError(err);
      wechatUi.lastError = message;
      wechatUi.lastErrorKind = err.status ? "http-" + err.status : "network";
      mergeWechat(err.data);
      return {
        ok: false,
        available: true,
        error: message,
        status: err.status || 0,
        data: err.data || null
      };
    });
  }

  function wechatStatus() {
    return wechatCall("GET", "/api/wechat/status", 8000);
  }

  function wechatQrStart() {
    return wechatCall("POST", "/api/wechat/qr/start", TIMEOUT_WECHAT_QR);
  }

  function wechatQrPoll() {
    return wechatCall("POST", "/api/wechat/qr/poll", TIMEOUT_WECHAT_QR);
  }

  function wechatGatewayStart() {
    return wechatCall("POST", "/api/wechat/gateway/start", TIMEOUT_WECHAT);
  }

  function wechatGatewayStop() {
    return wechatCall("POST", "/api/wechat/gateway/stop", TIMEOUT_WECHAT);
  }

  function wechatPairCode() {
    return wechatCall("POST", "/api/wechat/pair-code", TIMEOUT_WECHAT);
  }

  function wechatSessions() {
    return wechatCall("GET", "/api/wechat/sessions", TIMEOUT_WECHAT).then(function (res) {
      if (res.ok && res.data && Array.isArray(res.data.sessions)) {
        wechatUi.sessions = res.data.sessions;
      }
      return res;
    });
  }

  function wechatUnpair(id) {
    var sessionId = String(id == null ? "" : id).trim();
    if (!sessionId) return Promise.resolve({ ok: false, available: info.available, error: "缺少微信会话 ID", status: 0 });
    return wechatCall("DELETE", "/api/wechat/sessions/" + encodeURIComponent(sessionId), TIMEOUT_WECHAT)
      .then(function (res) {
        if (res.ok) {
          wechatUi.sessions = wechatUi.sessions.filter(function (item) { return item.id !== sessionId; });
        }
        return res;
      });
  }

  function getInfo() {
    return {
      supported: info.supported,
      available: info.available,
      mode: info.mode,
      checkedAt: info.checkedAt,
      dataDir: info.dataDir,
      tokenRequired: info.tokenRequired,
      hasState: info.hasState,
      remoteUpdatedAt: info.remoteUpdatedAt,
      remoteSchemaVersion: info.remoteSchemaVersion,
      serverSchemaVersion: info.serverSchemaVersion,
      schemaMismatch: info.schemaMismatch,
      status: info.status,
      lastFailureKind: info.lastFailureKind,
      lastError: info.lastError,
      lastSavedAt: info.lastSavedAt,
      retryCount: info.retryCount,
      nextRetryAt: info.nextRetryAt,
      pendingWrite: info.pendingWrite,
      unflushed: info.unflushed,
      capabilities: {
        ai: info.capabilities.ai,
        ocr: info.capabilities.ocr,
        feishu: info.capabilities.feishu,
        qq: info.capabilities.qq,
        wechat: info.capabilities.wechat
      },
      wechat: getWechatUi()
    };
  }

  // 仅测试使用：调整重试/防抖与可用性，不进入 UI。
  function configureTest(patch) {
    var opts = patch || {};
    if (Array.isArray(opts.retryDelays)) retryDelays = opts.retryDelays.slice();
    if (Number.isFinite(Number(opts.debounceMs))) debounceMs = Number(opts.debounceMs);
    if (typeof opts.available === "boolean") info.available = opts.available;
    if (opts.resetStatus) {
      info.status = "idle";
      info.lastFailureKind = "";
      info.lastError = "";
      info.retryCount = 0;
      info.nextRetryAt = "";
      info.pendingWrite = false;
      info.unflushed = false;
      pendingSnapshot = null;
    }
  }

  CM.sync = {
    TOKEN_KEY: TOKEN_KEY,
    PUSH_CHANNEL_KEY: PUSH_CHANNEL_KEY,
    normalizePushChannel: normalizePushChannel,
    readPushChannel: readPushChannel,
    setPushChannel: setPushChannel,
    parseTimestamp: parseTimestamp,
    businessEqual: businessEqual,
    classifyError: classifyError,
    decideConflict: decideConflict,
    probe: probe,
    init: init,
    saveRemote: saveRemote,
    queueSave: queueSave,
    retryNow: retryNow,
    flushBeforeUnload: flushBeforeUnload,
    chat: chat,
    receiptOcr: receiptOcr,
    notifyTest: notifyTest,
    notifyBriefing: notifyBriefing,
    wechatStatus: wechatStatus,
    wechatQrStart: wechatQrStart,
    wechatQrPoll: wechatQrPoll,
    wechatGatewayStart: wechatGatewayStart,
    wechatGatewayStop: wechatGatewayStop,
    wechatPairCode: wechatPairCode,
    wechatSessions: wechatSessions,
    wechatUnpair: wechatUnpair,
    getWechatUi: getWechatUi,
    setWechatNotice: setWechatNotice,
    getInfo: getInfo,
    _configure: configureTest
  };
})();
