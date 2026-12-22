(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var app = {
    state: null,
    meta: null,
    selfCheckResult: null
  };

  var toastTimer = null;
  var confirmState = null;

  function qs(id) {
    return document.getElementById(id);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function toast(message) {
    var node = qs("toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("is-show");
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      node.classList.remove("is-show");
    }, 2600);
  }

  function showNlNote(message) {
    var note = qs("nlNote");
    if (!note) return;
    note.textContent = message;
    note.hidden = false;
  }

  function saveState() {
    app.state.updatedAt = nowIso();
    CM.storage.save(app.state);
  }

  function syncChrome() {
    var state = app.state;
    var meta = app.meta || {};

    document.body.setAttribute("data-skin", state.settings.skin);

    var select = qs("scenarioSelect");
    if (select) select.value = state.settings.scenario;

    var skinButtons = document.querySelectorAll("[data-skin-btn]");
    Array.prototype.forEach.call(skinButtons, function (btn) {
      var active = btn.getAttribute("data-skin-btn") === state.settings.skin;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    var slot = qs("hudSlot");
    if (slot) slot.textContent = "SLOT · " + seed.SCENARIOS[state.settings.scenario];

    var clock = qs("hudClock");
    if (clock) {
      var d = new Date();
      clock.textContent = String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") + " · 今日冒险";
    }

    var repair = qs("hudRepair");
    if (repair) {
      var repaired = Boolean(meta.repaired || meta.corrupted);
      repair.hidden = !repaired;
      if (repaired) {
        repair.title = meta.corrupted
          ? "检测到损坏存档，已自动备份并回退默认数据"
          : "存档结构已按 v1 修复 " + (meta.issues ? meta.issues.length : 0) + " 项";
      }
    }

    var storageBadge = qs("hudStorage");
    if (storageBadge) {
      var info = CM.storage.getInfo();
      storageBadge.textContent = info.memory ? "内存存档" : "本地存档";
      storageBadge.classList.toggle("ok", !info.memory);
      storageBadge.classList.toggle("warn", info.memory);
    }
  }

  function render() {
    CM.render.renderAll(app.state, { selfCheck: app.selfCheckResult });
    syncChrome();
  }

  function setTab(tab, options) {
    if (seed.TABS.indexOf(tab) < 0) tab = "status";
    app.state.settings.activeTab = tab;

    var tabs = document.querySelectorAll(".tab-key");
    Array.prototype.forEach.call(tabs, function (btn) {
      var active = btn.getAttribute("data-tab") === tab;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.tabIndex = active ? 0 : -1;
    });

    seed.TABS.forEach(function (key) {
      var panel = qs("panel-" + key);
      if (panel) panel.hidden = key !== tab;
    });

    if (!options || !options.silent) {
      saveState();
      syncChrome();
    }
  }

  function openConfirm(title, body, okText) {
    return new Promise(function (resolve) {
      var backdrop = qs("confirmBackdrop");
      if (!backdrop) {
        resolve(false);
        return;
      }
      confirmState = { resolve: resolve, opener: document.activeElement };
      qs("confirmTitle").textContent = title;
      qs("confirmBody").textContent = body;
      qs("confirmOk").textContent = okText || "确认执行";
      backdrop.hidden = false;
      document.addEventListener("keydown", onConfirmKeydown);
      qs("confirmOk").focus();
    });
  }

  function closeConfirm(result) {
    if (!confirmState) return;
    var pending = confirmState;
    confirmState = null;
    qs("confirmBackdrop").hidden = true;
    document.removeEventListener("keydown", onConfirmKeydown);
    pending.resolve(result);
    if (pending.opener && typeof pending.opener.focus === "function") pending.opener.focus();
  }

  function onConfirmKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeConfirm(false);
    }
  }

  function applySkin(skin) {
    app.state.settings.skin = skin;
    saveState();
    render();
    toast("已切换至「" + seed.SKINS[skin] + "」皮肤与伙伴");
  }

  function loadScenario(next) {
    var previous = app.state.settings.scenario;
    var backup = CM.storage.backupCurrent(app.state, "scenario-switch:" + previous);
    var nextState = seed.buildScenario(next);
    nextState.settings.skin = app.state.settings.skin;
    nextState.settings.activeTab = app.state.settings.activeTab;
    nextState.updatedAt = nowIso();

    app.state = nextState;
    app.meta = { initialized: false, corrupted: false, repaired: false, issues: [] };
    app.selfCheckResult = null;
    CM.storage.save(nextState);
    render();

    toast("已载入「" + seed.SCENARIOS[next] + "」" + (backup.ok ? "，旧存档已备份" : "，旧存档暂存内存"));
  }

  function onScenarioChange(event) {
    var select = event.target;
    var next = select.value;
    var previous = app.state.settings.scenario;
    if (next === previous) return;

    openConfirm(
      "切换演示档位",
      "将载入「" + seed.SCENARIOS[next] + "」的 seed 演示数据，并覆盖当前本地存档。切换前会自动备份当前存档。",
      "确认切换"
    ).then(function (ok) {
      if (!ok) {
        select.value = previous;
        return;
      }
      loadScenario(next);
    });
  }

  function pressKey(button, title, message) {
    if (!button) return;
    button.classList.add("is-pressed");
    window.setTimeout(function () {
      button.classList.remove("is-pressed");
    }, 150);
    toast(message);
    showNlNote(title + " · S1 仅按压反馈，S2 接入写入与撤销。");
  }

  function isIsoDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    return !Number.isNaN(new Date(value + "T12:00:00").getTime());
  }

  function isClock(value) {
    return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  }

  function runSelfCheck() {
    var state = app.state;
    var checks = [];

    function push(name, pass, detail) {
      checks.push({ name: name, pass: Boolean(pass), detail: detail });
    }

    var idPairs = [];
    state.finance.ledger.forEach(function (item) { idPairs.push(["账目", item.id]); });
    state.tasks.forEach(function (task) {
      idPairs.push(["任务", task.id]);
      task.substeps.forEach(function (step) { idPairs.push(["子步骤", step.id]); });
    });
    state.subscriptions.forEach(function (sub) { idPairs.push(["订阅", sub.id]); });
    state.messenger.rules.forEach(function (rule) { idPairs.push(["规则", rule.id]); });
    state.chat.messages.forEach(function (msg) { idPairs.push(["对话", msg.id]); });
    state.diary.entries.forEach(function (entry) { idPairs.push(["日记", entry.id]); });

    var seen = Object.create(null);
    var duplicates = [];
    idPairs.forEach(function (pair) {
      if (seen[pair[1]]) duplicates.push(pair[1]);
      seen[pair[1]] = true;
    });
    push(
      "重复 ID",
      duplicates.length === 0,
      duplicates.length ? "重复：" + duplicates.join("、") : idPairs.length + " 个实体 ID 唯一"
    );

    var amountIssues = [];
    function checkAmount(label, value) {
      if (!Number.isInteger(value) || !Number.isFinite(value) || value <= 0) {
        amountIssues.push(label + "=" + value);
      }
    }
    checkAmount("月预算", state.finance.monthlyBudgetCents);
    state.finance.ledger.forEach(function (item) { checkAmount("账目 " + item.id, item.amountCents); });
    state.subscriptions.forEach(function (sub) { checkAmount("订阅 " + sub.id, sub.costCents); });

    var numericIssues = [];
    if (!Number.isInteger(state.pet.xp) || state.pet.xp < 0) numericIssues.push("pet.xp=" + state.pet.xp);
    if (!Number.isFinite(state.study.weeklyGoalHours) || state.study.weeklyGoalHours <= 0) {
      numericIssues.push("weeklyGoalHours=" + state.study.weeklyGoalHours);
    }
    if (!Number.isFinite(state.study.studyHours) || state.study.studyHours < 0) {
      numericIssues.push("studyHours=" + state.study.studyHours);
    }
    push(
      "金额与数值（整数分）",
      amountIssues.length === 0 && numericIssues.length === 0,
      amountIssues.length || numericIssues.length
        ? "异常：" + amountIssues.concat(numericIssues).join("、")
        : "预算、账目、订阅、XP 与学习时长均为合法数值"
    );

    var derived = null;
    var derivedError = "";
    try {
      derived = CM.render.derive(state);
    } catch (err) {
      derivedError = err && err.message ? err.message : "unknown error";
    }
    if (!derived) {
      push("派生值与 NaN", false, "派生计算异常：" + derivedError);
    } else {
      var numbers = {
        spent: derived.spent,
        remaining: derived.remaining,
        hpPct: derived.hpPct,
        expPct: derived.expPct,
        level: derived.level,
        completed: derived.completed
      };
      derived.subscriptions.forEach(function (sub) { numbers["daysLeft:" + sub.id] = sub.daysLeft; });
      derived.categories.forEach(function (cat) { numbers["pct:" + cat.name] = cat.pct; });
      var badNumbers = Object.keys(numbers).filter(function (key) {
        return !Number.isFinite(numbers[key]);
      });
      push(
        "派生值与 NaN",
        badNumbers.length === 0,
        badNumbers.length ? "NaN/Infinity：" + badNumbers.join("、") : "HP、EXP、余额、剩余天数与占比均为有限数值"
      );
    }

    var refIssues = [];
    if (seed.TABS.indexOf(state.settings.activeTab) < 0) refIssues.push("页签非法：" + state.settings.activeTab);
    if (!qs("panel-" + state.settings.activeTab)) refIssues.push("页签缺少对应面板");
    if (!seed.SKINS[state.settings.skin]) refIssues.push("皮肤非法：" + state.settings.skin);
    if (!seed.SCENARIOS[state.settings.scenario]) refIssues.push("档位非法：" + state.settings.scenario);
    if (!seed.CHANNELS[state.messenger.channel]) refIssues.push("消息渠道非法：" + state.messenger.channel);
    if (!isClock(state.messenger.dnd.start) || !isClock(state.messenger.dnd.end)) refIssues.push("静默时段格式非法");
    state.finance.ledger.forEach(function (item) {
      if (seed.CATEGORIES.indexOf(item.category) < 0) refIssues.push("账目分类非法：" + item.id);
      if (!isIsoDate(item.date)) refIssues.push("账目日期非法：" + item.id);
    });
    state.subscriptions.forEach(function (sub) {
      if (!isIsoDate(sub.nextChargeDate)) refIssues.push("订阅扣费日期非法：" + sub.id);
    });
    state.tasks.forEach(function (task) {
      if (!Array.isArray(task.substeps)) refIssues.push("任务缺少子步骤数组：" + task.id);
    });
    state.messenger.rules.forEach(function (rule) {
      if (!rule.text) refIssues.push("提醒规则缺少文本：" + rule.id);
    });
    push(
      "孤儿引用与枚举",
      refIssues.length === 0,
      refIssues.length ? refIssues.join("；") : "页签、皮肤、档位、分类、渠道与日期均可解析"
    );

    var info = CM.storage.getInfo();
    var schemaOk = state.schemaVersion === CM.storage.SCHEMA_VERSION && info.schemaVersion === CM.storage.SCHEMA_VERSION;
    var storageOk = schemaOk && info.hasState && info.bytes > 0 && !info.memory;
    push(
      "本地存档与 schemaVersion",
      storageOk,
      (info.memory ? "localStorage 不可用，当前为内存回退；" : "") +
        info.key + " · schema v" + info.schemaVersion + " · " + info.bytes + " B"
    );

    var root = document.documentElement;
    var overflow = root.scrollWidth - root.clientWidth;
    push(
      "页面级横向溢出",
      overflow <= 1,
      "scrollWidth " + root.scrollWidth + " / clientWidth " + root.clientWidth + " px"
    );

    var ok = checks.every(function (check) { return check.pass; });
    var result = { ok: ok, checks: checks, checkedAt: nowIso() };

    if (window.console && typeof window.console.table === "function") {
      window.console.table(checks.map(function (check) {
        return { 检查: check.name, 结果: check.pass ? "PASS" : "FAIL", 详情: check.detail };
      }));
      window.console.info("[CM.debug.selfCheck]", ok ? "PASS" : "FAIL", result);
    }
    return result;
  }

  function bindEvents() {
    document.addEventListener("click", function (event) {
      var skinBtn = event.target.closest ? event.target.closest("[data-skin-btn]") : null;
      if (skinBtn) {
        var skin = skinBtn.getAttribute("data-skin-btn");
        if (seed.SKINS[skin] && skin !== app.state.settings.skin) applySkin(skin);
      }
    });

    var nav = document.querySelector(".tab-keys");
    if (nav) {
      nav.addEventListener("click", function (event) {
        var btn = event.target.closest ? event.target.closest(".tab-key") : null;
        if (!btn) return;
        setTab(btn.getAttribute("data-tab"));
      });
      nav.addEventListener("keydown", function (event) {
        var keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
        if (keys.indexOf(event.key) < 0) return;
        event.preventDefault();
        var current = seed.TABS.indexOf(app.state.settings.activeTab);
        var next = current;
        if (event.key === "ArrowLeft") next = (current + seed.TABS.length - 1) % seed.TABS.length;
        if (event.key === "ArrowRight") next = (current + 1) % seed.TABS.length;
        if (event.key === "Home") next = 0;
        if (event.key === "End") next = seed.TABS.length - 1;
        setTab(seed.TABS[next]);
        var target = document.getElementById("tab-" + seed.TABS[next]);
        if (target) target.focus();
      });
    }

    var select = qs("scenarioSelect");
    if (select) select.addEventListener("change", onScenarioChange);

    var nlForm = qs("nlForm");
    if (nlForm) {
      nlForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var input = qs("nlInput");
        var value = input ? input.value.trim() : "";
        if (!value) {
          showNlNote("先输入一句指令，例如「食堂晚饭 18」或「学习 1.5h」。");
          toast("输入为空，没有写入任何数据");
          if (input) input.focus();
          return;
        }
        showNlNote("S2 开放：会先为「" + value + "」弹出可编辑确认卡，确认后才写入账本。");
        toast("S1 仅做输入反馈，不会写入数据");
      });
    }

    var keyA = qs("keyA");
    var keyB = qs("keyB");
    var keyY = qs("keyY");
    if (keyA) {
      keyA.addEventListener("click", function () {
        pressKey(keyA, "A 键 · 食堂 -¥15", "S2 开放：立即记录食堂 ¥15，并提供撤销");
      });
    }
    if (keyB) {
      keyB.addEventListener("click", function () {
        pressKey(keyB, "B 键 · 奶茶 -¥14", "S2 开放：立即记录奶茶 ¥14，并提供撤销");
      });
    }
    if (keyY) {
      keyY.addEventListener("click", function () {
        pressKey(keyY, "Y 键 · 学习 +1h", "S2 开放：学习时长累计与每日 XP 上限");
      });
    }

    var savePanel = qs("panel-save");
    if (savePanel) {
      savePanel.addEventListener("click", function (event) {
        var btn = event.target.closest ? event.target.closest("#selfCheckBtn") : null;
        if (!btn) return;
        app.selfCheckResult = runSelfCheck();
        render();
        var nextBtn = qs("selfCheckBtn");
        if (nextBtn) nextBtn.focus();
        toast(app.selfCheckResult.ok ? "自检通过：全部检查 PASS" : "自检发现问题，请查看 FAIL 项");
      });
    }

    var backdrop = qs("confirmBackdrop");
    if (backdrop) {
      backdrop.addEventListener("click", function (event) {
        if (event.target === backdrop) closeConfirm(false);
      });
    }
    var cancel = qs("confirmCancel");
    if (cancel) cancel.addEventListener("click", function () { closeConfirm(false); });
    var closeX = qs("confirmX");
    if (closeX) closeX.addEventListener("click", function () { closeConfirm(false); });
    var ok = qs("confirmOk");
    if (ok) ok.addEventListener("click", function () { closeConfirm(true); });
  }

  function init() {
    var loaded = CM.storage.load();
    app.state = loaded.state;
    app.meta = loaded.meta;

    document.body.setAttribute("data-skin", app.state.settings.skin);
    bindEvents();
    setTab(app.state.settings.activeTab, { silent: true });
    render();

    if (window.console && window.console.info) {
      window.console.info("[CampusMate] S1 ready · storage=" + CM.storage.KEY + " · schema=v" + CM.storage.SCHEMA_VERSION);
      window.console.info("[CampusMate] 运行 CM.debug.selfCheck() 可执行自检");
    }

    if (app.meta.corrupted) {
      toast("检测到损坏存档：已自动备份并回退默认数据");
    } else if (app.meta.repaired) {
      toast("存档结构已修复 " + app.meta.issues.length + " 项，页面已恢复");
    }
  }

  CM.debug = {
    selfCheck: runSelfCheck,
    getState: function () { return app.state; },
    getInfo: function () {
      var info = CM.storage.getInfo();
      info.meta = app.meta;
      info.derived = CM.render.derive(app.state);
      return info;
    }
  };

  CM.app = app;

  init();
})();
