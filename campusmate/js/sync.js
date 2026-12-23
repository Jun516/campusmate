(function () {
  "use strict";

  /*
   * S6 前端同步层：探测本地后端、加载/上传状态、调用 AI / OCR / 群机器人接口。
   *
   * 边界：
   * - 纯静态（file://）与后端未启动时完全降级为 localStorage，不发起任何请求。
   * - 只保存「是否已配置」，不接触 API Key / Webhook；本地令牌由用户写入 localStorage。
   */

  var CM = (window.CM = window.CM || {});

  var TOKEN_KEY = "campusmate_trae_v1_local_token";
  var TIMEOUT_DEFAULT = 8000;
  var TIMEOUT_CHAT = 22000;
  var TIMEOUT_OCR = 40000;
  var TIMEOUT_NOTIFY = 15000;

  var info = {
    supported: false,
    available: false,
    mode: "local",
    checkedAt: "",
    dataDir: "",
    tokenRequired: false,
    hasState: false,
    remoteUpdatedAt: "",
    capabilities: { ai: false, ocr: false, feishu: false, wecom: false },
    lastError: "",
    lastSavedAt: ""
  };

  var saveTimer = null;
  var saveChain = Promise.resolve();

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

  function describeError(err) {
    if (!err) return "未知错误";
    if (err.status === 401) {
      return "本地后端要求令牌：请在浏览器 localStorage 写入 " + TOKEN_KEY + " 后刷新";
    }
    if (err.status === 403) return "本地后端拒绝访问（仅允许本机回环请求）";
    if (err.status === 413) return "请求体过大：" + (err.message || "已超过上限");
    if (err.status === 503) return err.message || "该能力未配置";
    if (err.name === "AbortError") return "请求超时：本地后端无响应";
    return String(err.message || err);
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

  function probe() {
    info.checkedAt = nowIso();

    if (!isSupported()) {
      info.supported = false;
      info.available = false;
      info.mode = "local";
      info.lastError = "file:// 纯静态模式：使用浏览器 localStorage，本地后端未启用。";
      return Promise.resolve({ mode: "local", hasState: false, state: null });
    }

    info.supported = true;
    return request("GET", "/api/health", undefined, 5000).then(function (health) {
      info.available = Boolean(health && health.ok);
      info.mode = health && health.storage && health.storage.mode === "file" ? "file" : "sqlite";
      info.dataDir = health && health.storage ? String(health.storage.dataDir || "") : "";
      info.tokenRequired = Boolean(health && health.tokenRequired);
      info.capabilities = {
        ai: Boolean(health && health.ai && health.ai.configured),
        ocr: Boolean(health && health.ocr && health.ocr.configured),
        feishu: Boolean(health && health.notify && health.notify.feishu && health.notify.feishu.configured),
        wecom: Boolean(health && health.notify && health.notify.wecom && health.notify.wecom.configured)
      };
      info.lastError = "";
      return request("GET", "/api/state", undefined, 5000);
    }).then(function (payload) {
      info.hasState = Boolean(payload && payload.hasState);
      info.remoteUpdatedAt = payload && payload.updatedAt ? payload.updatedAt : "";
      return {
        mode: info.mode,
        hasState: info.hasState,
        state: payload && payload.state ? payload.state : null
      };
    }).catch(function (err) {
      info.available = false;
      info.mode = "local";
      info.lastError = describeError(err);
      return { mode: "local", hasState: false, state: null, error: info.lastError };
    });
  }

  function saveRemote(state) {
    if (!info.available) {
      return Promise.resolve({ ok: false, skipped: true, error: info.lastError || "本地后端不可用" });
    }
    return request("PUT", "/api/state", { state: state }, 12000).then(function (data) {
      info.hasState = true;
      info.lastSavedAt = data && data.savedAt ? data.savedAt : nowIso();
      info.lastError = "";
      return { ok: true, mode: data && data.mode, savedAt: info.lastSavedAt, versions: data && data.versions };
    }).catch(function (err) {
      info.lastError = describeError(err);
      return { ok: false, error: info.lastError };
    });
  }

  // 记账等写入后调用：防抖 + 串行，失败不抛异常（本地存档已经写好）。
  function queueSave(stateSnapshot, onError) {
    if (!info.available) return;
    var snapshot = JSON.stringify(stateSnapshot);
    var notify = typeof onError === "function" ? onError : null;
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(function () {
      saveTimer = null;
      saveChain = saveChain.then(function () {
        return saveRemote(JSON.parse(snapshot)).then(function (res) {
          if (!res.ok && notify) notify(res.error);
          return res;
        });
      });
    }, 400);
  }

  function init(localState) {
    return probe().then(function (result) {
      if (!info.available) return { action: "local", mode: "local", state: null, error: result.error || info.lastError };
      if (result.hasState && result.state) {
        return { action: "remote-loaded", mode: info.mode, state: result.state };
      }
      return saveRemote(localState).then(function (res) {
        return { action: res.ok ? "uploaded" : "upload-failed", mode: info.mode, error: res.error || "" };
      });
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
      capabilities: {
        ai: info.capabilities.ai,
        ocr: info.capabilities.ocr,
        feishu: info.capabilities.feishu,
        wecom: info.capabilities.wecom
      },
      lastError: info.lastError,
      lastSavedAt: info.lastSavedAt
    };
  }

  CM.sync = {
    TOKEN_KEY: TOKEN_KEY,
    probe: probe,
    init: init,
    saveRemote: saveRemote,
    queueSave: queueSave,
    chat: chat,
    receiptOcr: receiptOcr,
    notifyTest: notifyTest,
    notifyBriefing: notifyBriefing,
    getInfo: getInfo
  };
})();
