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
  var UNFLUSHED_KEY = "campusmate_trae_v1_unflushed_snapshot";
  var TIMEOUT_DEFAULT = 8000;
  var TIMEOUT_CHAT = 22000;
  var TIMEOUT_OCR = 40000;
  var TIMEOUT_NOTIFY = 15000;
  var TIMEOUT_SCHEDULE = 20000;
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
    // S6.5：服务端单调 revision，保存时用 baseRevision 走乐观锁。
    remoteRevision: 0,
    revisionKnown: false,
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
  // 409 冲突详情：非空时禁止任何自动 PUT，必须由用户显式选择。
  var conflictInfo = null;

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

  /*
   * S7.1 飞书定时推送配置：只保存服务端返回的脱敏状态与表单草稿，
   * 不保存 Webhook / secret，也不在浏览器里跑任何定时器。
   */
  var scheduleUi = {
    available: false,
    loaded: false,
    enabled: false,
    time: "08:30",
    feishuConfigured: false,
    nextRunAt: "",
    serverTime: "",
    lastSuccessDate: "",
    todaySent: false,
    canResetToday: false,
    lastSuccessAt: "",
    lastAttemptAt: "",
    lastErrorKind: "",
    lastErrorMessage: "",
    attemptsToday: 0,
    notice: "",
    noticeTone: "",
    busy: false,
    draftEnabled: false,
    draftTime: "08:30",
    dirty: false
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
    if (status === 409) {
      // S6.5：乐观锁冲突不是网络错误，绝不能自动重试覆盖。
      return { kind: "conflict", status: 409, retryable: false };
    }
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

  /* ---------- S6.5 乐观锁：revision / 409 冲突 ---------- */

  function currentBaseRevision() {
    return info.revisionKnown && Number.isInteger(Number(info.remoteRevision)) ? Number(info.remoteRevision) : null;
  }

  function savePayload(state, force) {
    var payload = { state: state };
    var base = currentBaseRevision();
    if (base !== null) payload.baseRevision = base;
    if (force) payload.force = true;
    return payload;
  }

  function recordConflict(payload, fallbackMessage) {
    var data = payload && typeof payload === "object" ? payload : {};
    var revision = Number.isFinite(Number(data.revision)) ? Number(data.revision) : Number(info.remoteRevision);
    if (Number.isFinite(revision)) {
      info.remoteRevision = revision;
      info.revisionKnown = true;
    }
    conflictInfo = {
      kind: "conflict",
      reason: String(data.reason || "stale-revision"),
      state: data.state && typeof data.state === "object" ? data.state : null,
      revision: revision,
      updatedAt: String(data.updatedAt || ""),
      serverMessage: sanitizeMessage(data.error || fallbackMessage || "服务端存档已被更新"),
      at: nowIso()
    };
    info.status = "conflict";
    info.lastFailureKind = "conflict";
    info.lastError = conflictInfo.serverMessage;
    info.retryCount = 0;
    info.nextRetryAt = "";
    info.pendingWrite = true;
    info.unflushed = true;
    return conflictInfo;
  }

  function getConflict() {
    if (!conflictInfo) return null;
    return {
      kind: conflictInfo.kind,
      reason: conflictInfo.reason,
      state: conflictInfo.state,
      revision: conflictInfo.revision,
      updatedAt: conflictInfo.updatedAt,
      serverMessage: conflictInfo.serverMessage,
      at: conflictInfo.at
    };
  }

  function conflictResult(extra) {
    var payload = extra || {};
    return {
      ok: false,
      skipped: payload.skipped === true,
      conflict: true,
      kind: "conflict",
      status: 409,
      error: info.lastError || "存在未解决的同步冲突：请先选择保留服务端版本或显式确认覆盖",
      revision: conflictInfo ? conflictInfo.revision : info.remoteRevision,
      updatedAt: conflictInfo ? conflictInfo.updatedAt : "",
      serverState: conflictInfo ? conflictInfo.state : null,
      reason: conflictInfo ? conflictInfo.reason : ""
    };
  }

  function persistUnflushedSnapshot(snapshot) {
    try {
      if (!window.localStorage || !snapshot) return false;
      window.localStorage.setItem(UNFLUSHED_KEY, JSON.stringify({ savedAt: nowIso(), state: snapshot }));
      return true;
    } catch (err) {
      return false;
    }
  }

  function readUnflushedSnapshot() {
    try {
      if (!window.localStorage) return null;
      var raw = window.localStorage.getItem(UNFLUSHED_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function clearUnflushedSnapshot() {
    try {
      if (window.localStorage) window.localStorage.removeItem(UNFLUSHED_KEY);
    } catch (err) {
      /* 忽略存储异常 */
    }
  }

  function normalizeRemote(payload) {
    var hasState = Boolean(payload && payload.hasState && payload.state);
    var hasRevision = Boolean(payload) && payload.revision !== undefined && payload.revision !== null &&
      Number.isFinite(Number(payload.revision));
    return {
      hasState: hasState,
      state: hasState ? payload.state : null,
      updatedAt: payload && payload.updatedAt ? String(payload.updatedAt) : "",
      revision: hasRevision ? Number(payload.revision) : Number(info.remoteRevision),
      revisionKnown: hasRevision,
      issues: []
    };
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
      // S6.5：旧后端没有 revision 时保持 revisionKnown=false，保存降级为兼容写入。
      if (payload && payload.revision !== undefined && payload.revision !== null &&
        Number.isFinite(Number(payload.revision))) {
        info.remoteRevision = Number(payload.revision);
        info.revisionKnown = true;
      }
      return {
        mode: info.mode,
        hasState: info.hasState,
        state: payload && payload.state ? payload.state : null,
        updatedAt: info.remoteUpdatedAt,
        revision: info.remoteRevision,
        schemaVersion: info.remoteSchemaVersion
      };
    }).catch(function (err) {
      info.available = false;
      info.mode = "local";
      info.lastError = describeError(err);
      return { mode: "local", hasState: false, state: null, updatedAt: "", revision: 0, schemaVersion: null, error: info.lastError };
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

  function attemptSave(state, attempt, options) {
    var opts = options || {};
    info.status = "saving";
    return request("PUT", "/api/state", savePayload(state, opts.force === true), SAVE_TIMEOUT).then(function (data) {
      info.hasState = true;
      info.lastSavedAt = data && data.savedAt ? data.savedAt : nowIso();
      info.status = "saved";
      info.lastError = "";
      info.lastFailureKind = "";
      info.retryCount = 0;
      info.nextRetryAt = "";
      info.pendingWrite = false;
      info.unflushed = false;
      conflictInfo = null;
      if (data && data.revision !== undefined && data.revision !== null &&
        Number.isFinite(Number(data.revision))) {
        info.remoteRevision = Number(data.revision);
        info.revisionKnown = true;
      }
      if (data && Number.isFinite(Number(data.schemaVersion))) {
        info.serverSchemaVersion = Number(data.schemaVersion);
        info.schemaMismatch = info.serverSchemaVersion < CM.storage.SCHEMA_VERSION;
      }
      clearUnflushedSnapshot();
      return {
        ok: true,
        mode: data && data.mode,
        savedAt: info.lastSavedAt,
        revision: info.remoteRevision,
        legacyWrite: Boolean(data && data.legacyWrite),
        forced: Boolean(data && data.forced),
        versions: data && data.versions,
        schemaVersion: data && data.schemaVersion
      };
    }).catch(function (err) {
      // S6.5：409 表示服务端账本已被微信/其他标签页推进，立即停止重试，交给用户决策。
      if (err && err.status === 409) {
        var recorded = recordConflict(err.data, err.message);
        return {
          ok: false,
          conflict: true,
          kind: "conflict",
          status: 409,
          error: info.lastError,
          retries: attempt,
          serverState: recorded.state,
          revision: recorded.revision,
          updatedAt: recorded.updatedAt,
          reason: recorded.reason
        };
      }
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
          return attemptSave(state, attempt + 1, options);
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
    // 未解决的冲突下，除显式强制覆盖外一律不发起 PUT，避免定时/补存再次用旧状态覆盖。
    if (conflictInfo && opts.force !== true) {
      pendingSnapshot = JSON.parse(JSON.stringify(state));
      info.pendingWrite = true;
      info.unflushed = true;
      return Promise.resolve(conflictResult({ skipped: true }));
    }
    pendingSnapshot = JSON.parse(JSON.stringify(state));
    lastNotify = typeof opts.onError === "function" ? opts.onError : lastNotify;
    info.pendingWrite = true;
    info.unflushed = true;
    info.lastError = "";
    info.retryCount = 0;
    info.nextRetryAt = "";
    info.status = "saving";
    return attemptSave(pendingSnapshot, 0, { force: opts.force === true }).then(function (res) {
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
    var notify = typeof onError === "function" ? onError : null;
    var saved = typeof onSaved === "function" ? onSaved : null;
    lastNotify = notify;
    if (!info.available) {
      info.pendingWrite = true;
      info.unflushed = true;
      info.status = "error";
      info.lastError = info.lastError || "本地后端不可用，仍有未同步内容";
      return;
    }
    if (conflictInfo) {
      // 冲突未解决：只更新待保存快照，绝不自动 PUT 旧状态。
      pendingSnapshot = JSON.parse(JSON.stringify(stateSnapshot));
      info.pendingWrite = true;
      info.unflushed = true;
      if (notify) notify(info.lastError, conflictResult({ skipped: true }));
      return;
    }
    pendingSnapshot = JSON.parse(JSON.stringify(stateSnapshot));
    info.pendingWrite = true;
    info.unflushed = true;
    info.status = "saving";
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(function () {
      saveTimer = null;
      saveChain = saveChain.then(function () {
        if (!pendingSnapshot) return { ok: true, skipped: true };
        if (conflictInfo) {
          var blocked = conflictResult({ skipped: true });
          if (notify) notify(blocked.error, blocked);
          return blocked;
        }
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
    if (conflictInfo) {
      return Promise.resolve(conflictResult({ skipped: true }));
    }
    if (!pendingSnapshot) {
      return Promise.resolve({ ok: true, skipped: true, note: "没有待同步内容" });
    }
    return saveRemote(pendingSnapshot, { onError: lastNotify });
  }

  // pagehide / visibilitychange=hidden：尽量补存一次；失败时保留 pending 标记。
  // S6.5：补存同样携带 baseRevision；409 时保留本地快照，绝不假装保存成功。
  function flushBeforeUnload() {
    if (!info.available || !info.pendingWrite || !pendingSnapshot) return false;
    var impl = typeof window.fetch === "function" ? window.fetch : null;
    if (!impl) {
      info.unflushed = true;
      persistUnflushedSnapshot(pendingSnapshot);
      return false;
    }
    var headers = { "Content-Type": "application/json", Accept: "application/json" };
    var token = readToken();
    if (token) headers["X-CampusMate-Token"] = token;
    var snapshot = pendingSnapshot;
    try {
      var task = impl.call(window, "/api/state", {
        method: "PUT",
        headers: headers,
        body: JSON.stringify(savePayload(snapshot, false)),
        keepalive: true
      });
      if (task && typeof task.then === "function") {
        task.then(function (res) {
          if (res && res.ok) {
            info.pendingWrite = false;
            info.unflushed = false;
            info.status = "saved";
            info.lastSavedAt = nowIso();
            conflictInfo = null;
            clearUnflushedSnapshot();
            return null;
          }
          var status = res ? Number(res.status) : 0;
          var bodyPromise = res && typeof res.json === "function"
            ? res.json().catch(function () { return null; })
            : Promise.resolve(null);
          return bodyPromise.then(function (body) {
            info.pendingWrite = true;
            info.unflushed = true;
            info.status = "error";
            persistUnflushedSnapshot(snapshot);
            if (status === 409) {
              recordConflict(body, "页面离开前的补存被拒绝：服务端账本已被更新");
              info.status = "conflict";
            } else {
              info.lastError = "页面离开前补存失败：本地快照已保留在浏览器（" + UNFLUSHED_KEY + "）";
            }
          });
        }).catch(function () {
          info.unflushed = true;
          info.status = "error";
          persistUnflushedSnapshot(snapshot);
        });
      }
      return true;
    } catch (err) {
      info.unflushed = true;
      persistUnflushedSnapshot(snapshot);
      return false;
    }
  }

  function markSynced(updatedAt) {
    info.status = "saved";
    info.pendingWrite = false;
    info.unflushed = false;
    if (updatedAt) info.lastSavedAt = updatedAt;
  }

  /*
   * S6.5 页面重新可见 / 窗口聚焦 / 微信网关状态刷新时调用。
   * - 有未提交本地写入或未解决冲突：进入冲突决策，绝不自动 PUT 覆盖；
   * - 没有本地待写入：只拉取服务端最新状态，供上层决定是否载入。
   */
  function refreshRemote(localState) {
    if (!info.available) {
      return Promise.resolve({ ok: false, available: false, action: "offline", error: info.lastError || "本地后端不可用" });
    }
    if (conflictInfo) {
      return Promise.resolve({
        ok: false,
        available: true,
        action: "conflict",
        conflict: true,
        state: conflictInfo.state,
        revision: conflictInfo.revision,
        updatedAt: conflictInfo.updatedAt,
        reason: conflictInfo.reason
      });
    }
    return request("GET", "/api/state", undefined, 5000).then(function (payload) {
      var remote = normalizeRemote(payload);
      if (remote.revisionKnown) {
        info.remoteRevision = remote.revision;
        info.revisionKnown = true;
      }
      if (!remote.hasState) {
        return { ok: true, action: "empty", revision: info.remoteRevision };
      }
      if (info.pendingWrite || info.unflushed) {
        var pendingLocal = CM.storage.normalize(localState || {}).state;
        var pendingRemote = CM.storage.normalize(remote.state).state;
        var samePending = businessEqual(pendingLocal, pendingRemote);
        return {
          ok: true,
          action: samePending ? "pending" : "diverged",
          pending: true,
          diverge: !samePending,
          state: remote.state,
          issues: [],
          revision: info.remoteRevision,
          updatedAt: remote.updatedAt,
          remoteUpdatedAt: pendingRemote.updatedAt || remote.updatedAt || ""
        };
      }

      var localNorm = CM.storage.normalize(localState || {});
      var remoteNorm = CM.storage.normalize(remote.state);
      var sameContent = businessEqual(localNorm.state, remoteNorm.state);
      var localTime = parseTimestamp(localNorm.state.updatedAt);
      var remoteTime = parseTimestamp(remoteNorm.state.updatedAt);
      if (remoteTime === null) remoteTime = parseTimestamp(remote.updatedAt);
      var base = {
        ok: true,
        state: remoteNorm.state,
        issues: remoteNorm.issues,
        revision: info.remoteRevision,
        updatedAt: remote.updatedAt,
        localUpdatedAt: localNorm.state.updatedAt || "",
        remoteUpdatedAt: remoteNorm.state.updatedAt || remote.updatedAt || ""
      };
      if (sameContent) {
        base.action = "in-sync";
        base.needsBackup = false;
        markSynced(remote.updatedAt);
        return base;
      }
      if (localTime === null || remoteTime === null) {
        base.action = "conflict";
        base.reason = "invalid-time";
        return base;
      }
      if (localTime > remoteTime) {
        // 本地较新且没有未提交写入：只提示，不自动上传，避免再次覆盖新账本。
        base.action = "local-newer";
        return base;
      }
      if (localTime === remoteTime) {
        base.action = "conflict";
        base.reason = "same-time-different-content";
        return base;
      }
      base.action = "remote-newer";
      base.needsBackup = true;
      return base;
    }).catch(function (err) {
      return { ok: false, available: true, action: "error", error: describeError(err) };
    });
  }

  // 显式确认「仍要用本页覆盖」：必须基于已知的最新 revision 发起 force PUT。
  function forceOverwrite(state) {
    if (!info.available) {
      return Promise.resolve({ ok: false, error: info.lastError || "本地后端不可用" });
    }
    var run = function () {
      return saveRemote(state, { force: true }).then(function (res) {
        if (res.ok) conflictInfo = null;
        return res;
      });
    };
    if (!info.revisionKnown) {
      return refreshRemote(state).then(run);
    }
    return run();
  }

  // 用户选择「保留服务端版本并刷新」：接受冲突载荷中的服务端状态。
  function acceptRemote() {
    var conflict = conflictInfo;
    if (!conflict) return null;
    if (Number.isFinite(Number(conflict.revision))) {
      info.remoteRevision = Number(conflict.revision);
      info.revisionKnown = true;
    }
    conflictInfo = null;
    pendingSnapshot = null;
    info.pendingWrite = false;
    info.unflushed = false;
    info.status = "saved";
    info.lastFailureKind = "";
    info.lastError = "";
    info.retryCount = 0;
    info.nextRetryAt = "";
    clearUnflushedSnapshot();
    return conflict;
  }

  // 仅清理冲突标记（例如已用其他方式恢复同步），不写入任何状态。
  function clearConflict() {
    conflictInfo = null;
    if (info.status === "conflict") {
      info.status = info.pendingWrite ? "error" : "idle";
      info.lastFailureKind = "";
      info.lastError = "";
    }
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

  // S7.3：可选 categories 把「内置 + 自定义」分类带给服务端做提示与归一化白名单。
  function chat(message, summary, categories) {
    if (!info.available) return Promise.resolve({ ok: false, available: false, error: info.lastError || "本地后端不可用" });
    var body = { message: message, summary: summary };
    if (Array.isArray(categories) && categories.length) body.categories = categories;
    return request("POST", "/api/ai/chat", body, TIMEOUT_CHAT)
      .then(function (data) { return { ok: true, available: true, data: data }; })
      .catch(function (err) {
        info.lastError = describeError(err);
        return { ok: false, available: true, error: info.lastError, status: err.status || 0 };
      });
  }

  // S7.6：自然语言预警规则解析（POST 经本地 Node 后端，不直连模型，不带 state / 密钥）。
  function parseAlertRule(text) {
    if (!info.available) {
      return Promise.resolve({
        ok: false,
        available: false,
        status: 0,
        code: "offline",
        error: info.lastError || "本地后端不可用：无法解析预警条件",
        data: null
      });
    }
    return request("POST", "/api/ai/alert-rule/parse", { text: String(text == null ? "" : text) }, TIMEOUT_CHAT)
      .then(function (data) {
        // S7.7：HTTP 200 + body.ok=false（如 unsupported）也按业务失败返回，不再是「未知错误」。
        if (data && data.ok === false) {
          return {
            ok: false,
            available: true,
            status: 200,
            code: String(data.code || ""),
            error: String(data.error || "暂不支持这条预警条件。"),
            draft: null,
            data: data
          };
        }
        return {
          ok: true,
          available: true,
          status: 200,
          code: "",
          error: "",
          draft: data && data.draft ? data.draft : null,
          data: data
        };
      })
      .catch(function (err) {
        var payload = err && err.data && typeof err.data === "object" ? err.data : null;
        return {
          ok: false,
          available: true,
          status: err.status || 0,
          code: (payload && payload.code) || "",
          error: (payload && payload.error) || describeError(err),
          data: payload
        };
      });
  }

  function receiptOcr(imageDataUrl, categories) {
    if (!info.available) return Promise.resolve({ ok: false, available: false, error: info.lastError || "本地后端不可用" });
    var body = { image: imageDataUrl };
    if (Array.isArray(categories) && categories.length) body.categories = categories;
    return request("POST", "/api/ai/receipt-ocr", body, TIMEOUT_OCR)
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

  /* ---------- S7.1 飞书每日定时主动推送（配置与展示；调度在 Node 后端） ---------- */

  function applyNotifySchedule(data) {
    var d = data && typeof data === "object" ? data : {};
    if (typeof d.enabled === "boolean") scheduleUi.enabled = d.enabled;
    if (typeof d.time === "string" && /^\d{2}:\d{2}$/.test(d.time)) scheduleUi.time = d.time;
    if (typeof d.feishuConfigured === "boolean") scheduleUi.feishuConfigured = d.feishuConfigured;
    if (typeof d.nextRunAt === "string") scheduleUi.nextRunAt = d.nextRunAt;
    if (typeof d.serverTime === "string") scheduleUi.serverTime = d.serverTime;
    // S7.5.1：今天是否已发送 / 是否可解锁今日调度锁。
    if (typeof d.lastSuccessDate === "string") scheduleUi.lastSuccessDate = d.lastSuccessDate;
    if (typeof d.todaySent === "boolean") scheduleUi.todaySent = d.todaySent;
    if (typeof d.canResetToday === "boolean") scheduleUi.canResetToday = d.canResetToday;
    if (typeof d.lastSuccessAt === "string") scheduleUi.lastSuccessAt = d.lastSuccessAt;
    if (typeof d.lastAttemptAt === "string") scheduleUi.lastAttemptAt = d.lastAttemptAt;
    if (typeof d.lastErrorKind === "string") scheduleUi.lastErrorKind = d.lastErrorKind;
    if (typeof d.lastErrorMessage === "string") scheduleUi.lastErrorMessage = sanitizeMessage(d.lastErrorMessage);
    if (Number.isFinite(Number(d.attemptsToday))) scheduleUi.attemptsToday = Number(d.attemptsToday);
    scheduleUi.loaded = true;
    if (!scheduleUi.dirty) {
      scheduleUi.draftEnabled = scheduleUi.enabled;
      scheduleUi.draftTime = scheduleUi.time;
    }
    return scheduleUi;
  }

  function getNotifyScheduleUi() {
    return {
      available: Boolean(info.available),
      loaded: scheduleUi.loaded,
      enabled: scheduleUi.enabled,
      time: scheduleUi.time,
      feishuConfigured: scheduleUi.feishuConfigured,
      nextRunAt: scheduleUi.nextRunAt,
      serverTime: scheduleUi.serverTime,
      lastSuccessDate: scheduleUi.lastSuccessDate,
      todaySent: scheduleUi.todaySent,
      canResetToday: scheduleUi.canResetToday,
      lastSuccessAt: scheduleUi.lastSuccessAt,
      lastAttemptAt: scheduleUi.lastAttemptAt,
      lastErrorKind: scheduleUi.lastErrorKind,
      lastErrorMessage: scheduleUi.lastErrorMessage,
      attemptsToday: scheduleUi.attemptsToday,
      notice: scheduleUi.notice,
      noticeTone: scheduleUi.noticeTone,
      busy: scheduleUi.busy,
      draftEnabled: scheduleUi.draftEnabled,
      draftTime: scheduleUi.draftTime
    };
  }

  function setNotifyScheduleNotice(text, tone) {
    scheduleUi.notice = String(text == null ? "" : text);
    scheduleUi.noticeTone = tone === "ok" || tone === "error" ? tone : "";
    return scheduleUi.notice;
  }

  function setNotifyScheduleDraft(patch) {
    var p = patch && typeof patch === "object" ? patch : {};
    if (typeof p.enabled === "boolean") scheduleUi.draftEnabled = p.enabled;
    if (typeof p.time === "string") scheduleUi.draftTime = p.time;
    scheduleUi.dirty = true;
  }

  function getNotifySchedule() {
    if (!info.available) {
      return Promise.resolve({
        ok: false,
        available: false,
        status: 0,
        error: info.lastError || "本地后端不可用：定时推送由本机 node server/index.js 执行",
        data: null
      });
    }
    return request("GET", "/api/notify/schedule", undefined, TIMEOUT_SCHEDULE).then(function (data) {
      applyNotifySchedule(data);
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

  function saveNotifySchedule(enabled, time) {
    if (!info.available) {
      return Promise.resolve({
        ok: false,
        available: false,
        status: 0,
        error: info.lastError || "本地后端不可用：无法保存定时设置",
        data: null
      });
    }
    scheduleUi.busy = true;
    return request("PUT", "/api/notify/schedule", {
      enabled: enabled === true,
      time: String(time == null ? "" : time)
    }, TIMEOUT_SCHEDULE).then(function (data) {
      scheduleUi.busy = false;
      scheduleUi.dirty = false;
      applyNotifySchedule(data);
      return { ok: true, available: true, data: data };
    }).catch(function (err) {
      scheduleUi.busy = false;
      if (err && err.data && typeof err.data === "object") applyNotifySchedule(err.data);
      return {
        ok: false,
        available: true,
        error: describeError(err),
        status: err.status || 0,
        data: err.data || null
      };
    });
  }

  function runNotifySchedule() {
    if (!info.available) {
      return Promise.resolve({
        ok: false,
        available: false,
        status: 0,
        error: info.lastError || "本地后端不可用：无法发送简报",
        data: null
      });
    }
    scheduleUi.busy = true;
    return request("POST", "/api/notify/schedule/run-now", {}, TIMEOUT_SCHEDULE).then(function (data) {
      scheduleUi.busy = false;
      applyNotifySchedule(data);
      return { ok: true, available: true, data: data };
    }).catch(function (err) {
      scheduleUi.busy = false;
      if (err && err.data && typeof err.data === "object") applyNotifySchedule(err.data);
      return {
        ok: false,
        available: true,
        error: describeError(err),
        status: err.status || 0,
        data: err.data || null
      };
    });
  }

  // S7.5.1：解锁今日定时的前置判断（纯函数，便于自检与测试）。
  // S7.5.2：以表单里即将保存的开启状态为准，而不是只看服务端已保存的 enabled。
  function scheduleResetPlan(ui, enabled, time) {
    var s = ui || {};
    if (!s.available) return { allowed: false, reason: "本地后端不可用" };
    var nextEnabled = enabled === true;
    if (!nextEnabled) return { allowed: false, reason: "请先开启每日定时推送" };
    if (!s.feishuConfigured) return { allowed: false, reason: "请先完成飞书配置" };
    var nextTime = String(time == null ? "" : time);
    var saveFirst = nextEnabled !== Boolean(s.enabled) || nextTime !== String(s.time || "");
    return { allowed: true, saveFirst: saveFirst, enabled: nextEnabled, time: nextTime };
  }

  // S7.5.1：显式确认后解锁今日定时（只清调度锁，不发消息、不改账本）。
  function resetNotifyScheduleToday() {
    if (!info.available) {
      return Promise.resolve({
        ok: false,
        available: false,
        status: 0,
        error: info.lastError || "本地后端不可用：无法重置今日调度状态",
        data: null
      });
    }
    scheduleUi.busy = true;
    return request("POST", "/api/notify/schedule/reset-today", { confirm: true }, TIMEOUT_SCHEDULE).then(function (data) {
      scheduleUi.busy = false;
      applyNotifySchedule(data);
      return {
        ok: true,
        available: true,
        reset: Boolean(data && data.reset),
        warning: data && typeof data.warning === "string" ? data.warning : "",
        data: data
      };
    }).catch(function (err) {
      scheduleUi.busy = false;
      if (err && err.data && typeof err.data === "object") applyNotifySchedule(err.data);
      return {
        ok: false,
        available: true,
        error: describeError(err),
        status: err.status || 0,
        data: err.data || null
      };
    });
  }

  /* ---------- S7.8 飞书自动巡检（只存脱敏运行态，不含 Webhook） ---------- */
  var patrolUi = {
    loaded: false,
    enabled: false,
    feishuConfigured: false,
    intervalMinutes: 5,
    cooldownMinutes: 30,
    repeatWhileMatched: false,
    lastRunAt: "",
    lastSentAt: "",
    lastErrorKind: "",
    lastErrorMessage: "",
    nextRetryAt: "",
    pendingCount: 0,
    busy: false,
    notice: "",
    noticeTone: ""
  };

  function applyAlertPatrol(payload) {
    var d = payload && typeof payload === "object" ? payload : {};
    if (typeof d.enabled === "boolean") patrolUi.enabled = d.enabled;
    if (typeof d.feishuConfigured === "boolean") patrolUi.feishuConfigured = d.feishuConfigured;
    if (Number.isFinite(Number(d.intervalMinutes))) patrolUi.intervalMinutes = Number(d.intervalMinutes);
    if (Number.isFinite(Number(d.cooldownMinutes))) patrolUi.cooldownMinutes = Number(d.cooldownMinutes);
    if (typeof d.repeatWhileMatched === "boolean") patrolUi.repeatWhileMatched = d.repeatWhileMatched;
    if (typeof d.lastRunAt === "string") patrolUi.lastRunAt = d.lastRunAt;
    if (typeof d.lastSentAt === "string") patrolUi.lastSentAt = d.lastSentAt;
    if (typeof d.lastErrorKind === "string") patrolUi.lastErrorKind = d.lastErrorKind;
    if (typeof d.lastErrorMessage === "string") patrolUi.lastErrorMessage = sanitizeMessage(d.lastErrorMessage);
    if (typeof d.nextRetryAt === "string") patrolUi.nextRetryAt = d.nextRetryAt;
    if (Number.isFinite(Number(d.pendingCount))) patrolUi.pendingCount = Number(d.pendingCount);
    patrolUi.loaded = true;
    return patrolUi;
  }

  function getAlertPatrolUi() {
    return {
      available: Boolean(info.available),
      loaded: patrolUi.loaded,
      enabled: patrolUi.enabled,
      feishuConfigured: patrolUi.feishuConfigured,
      intervalMinutes: patrolUi.intervalMinutes,
      cooldownMinutes: patrolUi.cooldownMinutes,
      repeatWhileMatched: patrolUi.repeatWhileMatched,
      lastRunAt: patrolUi.lastRunAt,
      lastSentAt: patrolUi.lastSentAt,
      lastErrorKind: patrolUi.lastErrorKind,
      lastErrorMessage: patrolUi.lastErrorMessage,
      nextRetryAt: patrolUi.nextRetryAt,
      pendingCount: patrolUi.pendingCount,
      busy: patrolUi.busy,
      notice: patrolUi.notice,
      noticeTone: patrolUi.noticeTone
    };
  }

  function setAlertPatrolNotice(text, tone) {
    patrolUi.notice = String(text == null ? "" : text);
    patrolUi.noticeTone = tone === "ok" || tone === "error" ? tone : "";
    return patrolUi.notice;
  }

  function patrolRequest(method, urlPath, body) {
    if (!info.available) {
      return Promise.resolve({
        ok: false,
        available: false,
        status: 0,
        error: info.lastError || "本地后端不可用：自动巡检由本机 node server/index.js 执行",
        data: null
      });
    }
    patrolUi.busy = true;
    return request(method, urlPath, body, TIMEOUT_SCHEDULE).then(function (data) {
      patrolUi.busy = false;
      if (data && data.status && typeof data.status === "object") applyAlertPatrol(data.status);
      else applyAlertPatrol(data);
      // S7.8.1：HTTP 200 也可能是业务失败（如立即巡检时飞书发送失败），不能当作成功。
      if (data && data.ok === false) {
        return {
          ok: false,
          available: true,
          status: 200,
          error: data.error || "巡检发送失败（本地账目未受影响）",
          data: data
        };
      }
      return { ok: true, available: true, status: 200, error: "", data: data };
    }).catch(function (err) {
      patrolUi.busy = false;
      return {
        ok: false,
        available: true,
        status: err.status || 0,
        error: describeError(err),
        data: err.data || null
      };
    });
  }

  function getAlertPatrol() {
    return patrolRequest("GET", "/api/alerts/patrol");
  }

  function setAlertPatrolEnabled(enabled) {
    return patrolRequest("PUT", "/api/alerts/patrol", { enabled: enabled === true });
  }

  // S7.8.2：频率设置单独提交，非法值由服务端返回 400 原样展示。
  function saveAlertPatrol(intervalMinutes, cooldownMinutes, repeatWhileMatched) {
    return patrolRequest("PUT", "/api/alerts/patrol", {
      intervalMinutes: Number(intervalMinutes),
      cooldownMinutes: Number(cooldownMinutes),
      repeatWhileMatched: repeatWhileMatched === true
    });
  }

  function runAlertPatrolNow() {
    return patrolRequest("POST", "/api/alerts/patrol/run-now", { confirm: true });
  }

  function resetAlertPatrolDedupe() {
    return patrolRequest("POST", "/api/alerts/patrol/reset-dedupe", { confirm: true });
  }

  /* ---------- S8.1 本机集成配置中心（只存脱敏状态与草稿，不存密钥） ---------- */
  var integrationUi = {
    loaded: false,
    busyGroup: "",
    restartRequired: false,
    groups: null,
    // 仅保存非密钥字段的页面草稿，避免重渲染丢失输入；密钥始终只停留在输入框里。
    drafts: Object.create(null),
    // 用户显式点击「清除」的字段，保存成功后清空。
    clear: Object.create(null),
    notice: { group: "", text: "", tone: "" }
  };

  function integrationGroupData(group) {
    return integrationUi.groups && integrationUi.groups[group] ? integrationUi.groups[group] : null;
  }

  function applyIntegrationConfig(data) {
    var d = data && typeof data === "object" ? data : {};
    if (d.groups && typeof d.groups === "object") integrationUi.groups = d.groups;
    integrationUi.restartRequired = d.restartRequired === true;
    integrationUi.loaded = true;
    return integrationUi;
  }

  function getIntegrationUi() {
    return {
      available: Boolean(info.available),
      loaded: integrationUi.loaded,
      busyGroup: integrationUi.busyGroup,
      restartRequired: integrationUi.restartRequired,
      groups: integrationUi.groups,
      drafts: integrationUi.drafts,
      clear: integrationUi.clear,
      notice: {
        group: integrationUi.notice.group,
        text: integrationUi.notice.text,
        tone: integrationUi.notice.tone
      }
    };
  }

  function setIntegrationNotice(group, text, tone) {
    integrationUi.notice = {
      group: String(group == null ? "" : group),
      text: String(text == null ? "" : text),
      tone: tone === "ok" || tone === "error" ? tone : ""
    };
    return integrationUi.notice;
  }

  function setIntegrationDraft(group, field, value) {
    if (!group || !field) return;
    if (!integrationUi.drafts[group]) integrationUi.drafts[group] = Object.create(null);
    integrationUi.drafts[group][field] = String(value == null ? "" : value);
  }

  function setIntegrationClear(group, field, on) {
    if (!group || !field) return;
    if (!integrationUi.clear[group]) integrationUi.clear[group] = [];
    var list = integrationUi.clear[group];
    var index = list.indexOf(field);
    if (on && index < 0) list.push(field);
    if (!on && index >= 0) list.splice(index, 1);
  }

  function clearIntegrationTransient(group) {
    var g = group || "";
    if (g) {
      delete integrationUi.drafts[g];
      delete integrationUi.clear[g];
      return;
    }
    integrationUi.drafts = Object.create(null);
    integrationUi.clear = Object.create(null);
  }

  function loadIntegrationConfig() {
    if (!info.available) {
      integrationUi.loaded = true;
      return Promise.resolve({
        ok: false,
        available: false,
        status: 0,
        error: info.lastError || "本地后端不可用：需启动本机 Node 服务后才能写入 .env"
      });
    }
    return request("GET", "/api/integrations/config", undefined, TIMEOUT_DEFAULT).then(function (data) {
      applyIntegrationConfig(data);
      return { ok: true, available: true, data: data };
    }).catch(function (err) {
      integrationUi.loaded = true;
      return { ok: false, available: true, status: err.status || 0, error: describeError(err), data: err.data || null };
    });
  }

  function saveIntegrationConfig(group, values, clear) {
    if (!info.available) {
      return Promise.resolve({
        ok: false,
        available: false,
        status: 0,
        error: "需启动本机 Node 服务后才能写入 .env"
      });
    }
    integrationUi.busyGroup = String(group || "");
    return request("PUT", "/api/integrations/config", {
      group: String(group || ""),
      values: values && typeof values === "object" ? values : {},
      clear: Array.isArray(clear) ? clear : []
    }, TIMEOUT_DEFAULT).then(function (data) {
      integrationUi.busyGroup = "";
      applyIntegrationConfig(data);
      clearIntegrationTransient(group);
      setIntegrationNotice(group, (data && data.message) ||
        "已写入 .env。保存后在 Node 终端 Ctrl+C，再运行 node server/index.js；重启后再用现有测试推送。", "ok");
      return { ok: true, available: true, data: data };
    }).catch(function (err) {
      integrationUi.busyGroup = "";
      return {
        ok: false,
        available: true,
        status: err.status || 0,
        error: describeError(err),
        data: err.data || null
      };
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
      remoteRevision: info.remoteRevision,
      revisionKnown: info.revisionKnown,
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
      conflict: getConflict(),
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
    if (typeof opts.revisionKnown === "boolean") info.revisionKnown = opts.revisionKnown;
    if (Number.isInteger(Number(opts.remoteRevision))) info.remoteRevision = Number(opts.remoteRevision);
    if (opts.resetStatus) {
      info.status = "idle";
      info.lastFailureKind = "";
      info.lastError = "";
      info.retryCount = 0;
      info.nextRetryAt = "";
      info.pendingWrite = false;
      info.unflushed = false;
      pendingSnapshot = null;
      conflictInfo = null;
    }
  }

  CM.sync = {
    TOKEN_KEY: TOKEN_KEY,
    PUSH_CHANNEL_KEY: PUSH_CHANNEL_KEY,
    UNFLUSHED_KEY: UNFLUSHED_KEY,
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
    refreshRemote: refreshRemote,
    forceOverwrite: forceOverwrite,
    acceptRemote: acceptRemote,
    getConflict: getConflict,
    clearConflict: clearConflict,
    readUnflushedSnapshot: readUnflushedSnapshot,
    persistUnflushedSnapshot: persistUnflushedSnapshot,
    chat: chat,
    parseAlertRule: parseAlertRule,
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
    getNotifySchedule: getNotifySchedule,
    saveNotifySchedule: saveNotifySchedule,
    runNotifySchedule: runNotifySchedule,
    resetNotifyScheduleToday: resetNotifyScheduleToday,
    scheduleResetPlan: scheduleResetPlan,
    getNotifyScheduleUi: getNotifyScheduleUi,
    setNotifyScheduleNotice: setNotifyScheduleNotice,
    setNotifyScheduleDraft: setNotifyScheduleDraft,
    getAlertPatrol: getAlertPatrol,
    setAlertPatrolEnabled: setAlertPatrolEnabled,
    saveAlertPatrol: saveAlertPatrol,
    runAlertPatrolNow: runAlertPatrolNow,
    resetAlertPatrolDedupe: resetAlertPatrolDedupe,
    getAlertPatrolUi: getAlertPatrolUi,
    setAlertPatrolNotice: setAlertPatrolNotice,
    loadIntegrationConfig: loadIntegrationConfig,
    saveIntegrationConfig: saveIntegrationConfig,
    getIntegrationUi: getIntegrationUi,
    setIntegrationNotice: setIntegrationNotice,
    setIntegrationDraft: setIntegrationDraft,
    setIntegrationClear: setIntegrationClear,
    integrationGroupData: integrationGroupData,
    getInfo: getInfo,
    _configure: configureTest
  };
})();
