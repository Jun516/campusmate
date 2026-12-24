(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var app = {
    state: null,
    meta: null,
    selfCheckResult: null,
    undo: null,
    syncConflict: null,
    // S7.3：账本月份浏览（null 表示跟随真实当前月），只存在前端会话内存。
    ledgerMonth: null,
    // S7.7：规矩识别中状态与手动检查结果，只存在前端会话内存，不写入存档。
    rules: { busy: false, busyId: "", results: null, resultsCollapsed: false, patrolHint: "" }
  };

  // S7.3：任务折叠状态只保存在前端会话内存，不写入存档，刷新后默认展开。
  var collapsedTasks = Object.create(null);

  var toastTimer = null;
  var confirmState = null;

  function qs(id) {
    return document.getElementById(id);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function todayIso() {
    return seed.todayISO(0);
  }

  function money(cents) {
    return CM.render.money(cents);
  }

  function dueText(days) {
    if (days < 0) return "已到期 " + Math.abs(days) + " 天";
    if (days === 0) return "今天扣费";
    return days + " 天后扣款";
  }

  function cloneState(state) {
    return JSON.parse(JSON.stringify(state));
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
    syncRemote();
  }

  // S6：本地后端可用时防抖同步；失败只提示，不阻塞本地写入。
  var syncWarned = false;

  // S6.5：把同步层的 409 冲突转成横幅需要的结构。
  function syncConflictFromLayer() {
    var conflict = CM.sync && typeof CM.sync.getConflict === "function" ? CM.sync.getConflict() : null;
    if (!conflict) return null;
    return {
      kind: "conflict",
      conflict: true,
      state: conflict.state,
      revision: conflict.revision,
      updatedAt: conflict.updatedAt,
      issues: [],
      decision: {
        reason: conflict.reason || "stale-revision",
        remoteUpdatedAt: conflict.updatedAt || ""
      },
      serverMessage: conflict.serverMessage || ""
    };
  }

  function showSyncConflictFromLayer() {
    var conflict = syncConflictFromLayer();
    if (!conflict) return;
    var same = app.syncConflict && app.syncConflict.kind === "conflict" &&
      app.syncConflict.revision === conflict.revision;
    app.syncConflict = conflict;
    render();
    if (same) return;
    toast("后端账本已被更新：本次保存被拒绝");
    showNlNote("服务端账本已被微信网关或其他写入更新（revision " + conflict.revision +
      "）。本页自动保存已停止（HTTP 409），后端账本没有被修改；请在上方冲突横幅选择保留哪一份。");
  }

  function syncRemote() {
    if (!CM.sync || typeof CM.sync.getInfo !== "function") return;
    if (!CM.sync.getInfo().available) return;
    CM.sync.queueSave(app.state, function (error, res) {
      if (res && (res.kind === "conflict" || res.conflict)) {
        showSyncConflictFromLayer();
        return;
      }
      if (syncWarned) return;
      syncWarned = true;
      toast("后端同步失败：" + error + "（本地存档已保留）");
      showNlNote("后端同步失败：" + error + "。浏览器本地存档完好，可稍后点「立即保存到后端」重试。");
      render();
    }, function () {
      // 成功后清除「只提示一次」锁，后续再次失败仍会提示。
      syncWarned = false;
    });
  }

  function setUndo(label, ops) {
    app.undo = { label: label, ops: ops };
    syncUndoBar();
  }

  function syncUndoBar() {
    var bar = qs("undoBar");
    var text = qs("undoText");
    if (!bar || !text) return;
    if (!app.undo) {
      bar.hidden = true;
      text.textContent = "";
      return;
    }
    text.textContent = app.undo.label;
    bar.hidden = false;
  }

  function applyUndo() {
    if (!app.undo) {
      toast("没有可撤销的操作");
      return;
    }
    var record = app.undo;
    var result = CM.model.undo(app.state, record);
    app.undo = null;
    syncUndoBar();
    if (!result.ok) {
      toast("撤销失败：" + result.error);
      return;
    }
    saveState();
    render();
    showNlNote("已撤销：" + record.label);
    toast("已撤销：" + record.label);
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
          : "存档结构已按 v" + CM.storage.SCHEMA_VERSION + " 修复 " + (meta.issues ? meta.issues.length : 0) + " 项";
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

  /* ---------- S6.1: 聊天窗口滚动位置保持 ---------- */

  var chatScroll = null;
  var chatFollow = false;

  function chatPanelHidden() {
    var panel = qs("panel-diary");
    return Boolean(panel && panel.hidden);
  }

  function captureChatScroll() {
    var win = document.querySelector(".chat-window");
    if (!win || chatPanelHidden()) return;
    chatScroll = {
      top: win.scrollTop,
      height: win.scrollHeight,
      nearBottom: win.scrollHeight - win.scrollTop - win.clientHeight <= 24
    };
  }

  // 只有「刚发送/写入新一轮对话」或原本就在底部时才吸底，避免打断上滑看历史。
  function restoreChatScroll(force) {
    var win = document.querySelector(".chat-window");
    if (!win || chatPanelHidden()) return;
    if (force || !chatScroll || chatScroll.nearBottom) {
      win.scrollTop = win.scrollHeight;
      return;
    }
    var max = Math.max(0, win.scrollHeight - win.clientHeight);
    win.scrollTop = Math.min(chatScroll.top, max);
  }

  /* ---------- S7.2: 长列表滚动位置保持 ---------- */

  var LIST_SCROLL_KEYS = ["renewal", "pending", "ledger", "tasks", "diary", "rules"];
  var listScroll = Object.create(null);

  // 重新渲染前记录每个长列表的滚动位置；新增条目时才由调用方显式滚到新位置。
  function captureListScroll() {
    LIST_SCROLL_KEYS.forEach(function (key) {
      var node = document.querySelector('[data-scroll-key="' + key + '"]');
      if (node) listScroll[key] = node.scrollTop;
    });
  }

  // revealKey：本列表刚新增一条成功，滚到底部（日记新条目在最上方，滚到顶部）。
  // revealSelector：精准定位到新行（订阅按到期日排序、子步骤在任务内部时用），只动最近的滚动容器。
  function restoreListScroll(revealKey, revealSelector) {
    LIST_SCROLL_KEYS.forEach(function (key) {
      var node = document.querySelector('[data-scroll-key="' + key + '"]');
      if (!node) return;
      if (!revealSelector && key === revealKey) {
        node.scrollTop = key === "diary" ? 0 : node.scrollHeight;
        return;
      }
      if (Object.prototype.hasOwnProperty.call(listScroll, key)) {
        var max = Math.max(0, node.scrollHeight - node.clientHeight);
        node.scrollTop = Math.min(listScroll[key], max);
      }
    });
    if (revealSelector) revealScrollTarget(revealSelector);
  }

  // 仅当目标行不在容器可视区内时调整容器 scrollTop，保留 10px 间距；不改外层页面滚动。
  function revealScrollTarget(selector) {
    var target = document.querySelector(selector);
    if (!target || !target.closest) return false;
    var container = target.closest("[data-scroll-key]");
    if (!container || !container.clientHeight) return false;
    var pad = 10;
    var box = target.getBoundingClientRect();
    var area = container.getBoundingClientRect();
    if (box.top < area.top + pad) {
      container.scrollTop -= area.top + pad - box.top;
    } else if (box.bottom > area.bottom - pad) {
      container.scrollTop += box.bottom - (area.bottom - pad);
    }
    return true;
  }

  function render(options) {
    var opts = options || {};
    var follow = Boolean(opts.forceChatBottom || chatFollow);
    chatFollow = false;
    captureChatScroll();
    captureListScroll();
    CM.render.renderAll(app.state, {
      selfCheck: app.selfCheckResult,
      syncConflict: app.syncConflict,
      ledgerMonth: app.ledgerMonth,
      collapsedTasks: collapsedTasks,
      ruleUi: app.rules,
      integrationUi: CM.sync && CM.sync.getIntegrationUi ? CM.sync.getIntegrationUi() : null
    });
    syncChrome();
    syncUndoBar();
    restoreChatScroll(follow);
    restoreListScroll(opts.revealInList || null, opts.revealSelector || null);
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

    // S6.1：切回冒险日记时定位到最新消息（有对话才滚动）。
    if (tab === "diary") {
      var chatWin = document.querySelector(".chat-window");
      if (chatWin) chatWin.scrollTop = chatWin.scrollHeight;
    }

    if (!options || !options.silent) {
      saveState();
      syncChrome();
    }
  }

  /* ---------- confirm dialog ---------- */

  function openConfirm(options) {
    var opts = options || {};
    return new Promise(function (resolve) {
      var backdrop = qs("confirmBackdrop");
      if (!backdrop) {
        resolve(null);
        return;
      }
      confirmState = {
        resolve: resolve,
        opener: document.activeElement,
        collect: typeof opts.collect === "function" ? opts.collect : null
      };
      qs("confirmTitle").textContent = opts.title || "管家的确认请求";
      var body = qs("confirmBody");
      body.textContent = opts.body || "";
      body.hidden = !opts.body;
      qs("confirmOk").textContent = opts.okText || "确认执行";

      var fields = qs("confirmFields");
      fields.innerHTML = opts.fields || "";
      fields.hidden = !opts.fields;

      var error = qs("confirmError");
      error.textContent = "";
      error.hidden = true;

      backdrop.hidden = false;
      document.addEventListener("keydown", onConfirmKeydown);
      qs("confirmOk").focus();
    });
  }

  function closeConfirm(value) {
    if (!confirmState) return;
    var pending = confirmState;
    confirmState = null;
    qs("confirmBackdrop").hidden = true;
    document.removeEventListener("keydown", onConfirmKeydown);
    pending.resolve(value);
    if (pending.opener && typeof pending.opener.focus === "function" && document.contains(pending.opener)) {
      pending.opener.focus();
    }
  }

  function showConfirmError(message) {
    var node = qs("confirmError");
    if (!node) return;
    node.textContent = message || "填写内容不合法，请修改后重试";
    node.hidden = false;
  }

  function acceptConfirm() {
    var pending = confirmState;
    if (!pending) return;
    if (!pending.collect) {
      closeConfirm(true);
      return;
    }
    var result = pending.collect(qs("confirmFields"));
    if (!result || !result.ok) {
      showConfirmError(result && result.error);
      return;
    }
    closeConfirm(result.value);
  }

  function onConfirmKeydown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeConfirm(null);
      return;
    }
    if (event.key === "Enter" && event.target && event.target.closest && event.target.closest("#confirmFields")) {
      event.preventDefault();
      acceptConfirm();
    }
  }

  /* ---------- 统一确认与撤销管道（S3 沉淀 S2 模式） ---------- */

  // 非账务写入可按统一确认偏好跳过确认卡；账务写入与删除必须 mandatory。
  // S6.1：普通对话额外受 preferences.confirmChatWrites 控制（kind="chat"）。
  function askConfirm(options) {
    var opts = options || {};
    if (!opts.mandatory) {
      var policy = CM.model.confirmPolicy(app.state, opts.kind || "optional");
      if (policy.skip) return Promise.resolve(true);
    }
    return openConfirm(opts);
  }

  function commitWrite(config) {
    var cfg = config || {};
    if (cfg.undo && Array.isArray(cfg.undo.ops) && cfg.undo.ops.length) {
      setUndo(cfg.undo.label, cfg.undo.ops);
    }
    saveState();
    render({ revealInList: cfg.revealInList || null, revealSelector: cfg.revealSelector || null });
    if (cfg.note) showNlNote(cfg.note);
    if (cfg.toast) toast(cfg.toast);
  }

  // S7.3：账本日期只能是合法且不晚于今天的 YYYY-MM-DD，其余回退今天。
  function pickLedgerDate(value) {
    var today = todayIso();
    if (!isIsoDate(value)) return today;
    return value > today ? today : value;
  }

  // S7.3：新增账目后自动切到该账目所在月份，并精准定位到新行。
  function focusLedgerEntry(entry) {
    if (!entry) {
      render({ revealInList: "ledger" });
      return;
    }
    app.ledgerMonth = String(entry.date || "").slice(0, 7) || null;
    render({ revealSelector: '[data-ledger-row="' + entry.id + '"]' });
  }

  /* ---------- shell actions ---------- */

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
    app.undo = null;
    CM.storage.save(nextState);
    render();

    toast("已载入「" + seed.SCENARIOS[next] + "」" + (backup.ok ? "，旧存档已备份" : "，旧存档暂存内存"));
  }

  function onScenarioChange(event) {
    var select = event.target;
    var next = select.value;
    var previous = app.state.settings.scenario;
    if (next === previous) return;

    askConfirm({
      mandatory: true,
      title: "切换演示档位",
      body: "将载入「" + seed.SCENARIOS[next] + "」的 seed 演示数据，并覆盖当前本地存档。切换前会自动备份当前存档。",
      okText: "确认切换"
    }).then(function (ok) {
      if (!ok) {
        select.value = previous;
        return;
      }
      loadScenario(next);
    });
  }

  function pressKey(button) {
    if (!button) return;
    button.classList.add("is-pressed");
    window.setTimeout(function () {
      button.classList.remove("is-pressed");
    }, 150);
  }

  /* ---------- S2: ledger writes ---------- */

  // S7.3：所有用户可选分类的位置统一使用「内置 + 自定义」。
  function categoryOptionList(selected) {
    return CM.model.listCategories(app.state).map(function (name) {
      return '<option value="' + CM.render.esc(name) + '"' + (name === selected ? " selected" : "") + ">" +
        CM.render.esc(name) + "</option>";
    }).join("");
  }

  function expenseFieldsHtml(draft, hintText) {
    var options = categoryOptionList(draft.category);

    return '<div class="confirm-field"><label for="cfNote">事由</label>' +
        '<input type="text" class="px-input" id="cfNote" maxlength="40" value="' + CM.render.esc(draft.note) + '"></div>' +
      '<div class="confirm-field"><label for="cfAmount">金额（元）</label>' +
        '<input type="text" class="px-input" id="cfAmount" inputmode="decimal" value="' + (draft.amountCents / 100).toFixed(2) + '"></div>' +
      '<div class="confirm-field"><label for="cfCategory">分类</label>' +
        '<select class="px-select" id="cfCategory">' + options + "</select></div>" +
      '<div class="confirm-field"><label for="cfDate">日期</label>' +
        '<input type="date" class="px-input" id="cfDate" value="' + CM.render.esc(draft.date) + '"></div>' +
      '<p class="confirm-hint">' + CM.render.esc(hintText || "来源：自然语言解析（本地规则，无网络）· 确认后写入道具账本。") + "</p>";
  }

  function collectExpenseFields(root) {
    var noteEl = root.querySelector("#cfNote");
    var amountEl = root.querySelector("#cfAmount");
    var catEl = root.querySelector("#cfCategory");
    var dateEl = root.querySelector("#cfDate");

    var note = noteEl ? noteEl.value.trim() : "";
    if (!note) return { ok: false, error: "事由不能为空" };

    var amount = CM.parser.amountToCents(amountEl ? amountEl.value : "");
    if (!amount.ok) return { ok: false, error: amount.error };

    return {
      ok: true,
      value: {
        note: note,
        amountCents: amount.cents,
        category: catEl ? catEl.value : "",
        date: dateEl ? dateEl.value : ""
      }
    };
  }

  function studyFieldsHtml(hours) {
    return '<div class="confirm-field"><label for="cfHours">学习时长</label>' +
        '<input type="text" class="px-input" id="cfHours" inputmode="decimal" value="' + hours + '"></div>' +
      '<p class="confirm-hint">按每小时 ' + seed.STUDY_XP_PER_HOUR + 'XP 发放，每日学习 XP 上限 ' +
        seed.STUDY_XP_DAILY_CAP + '，超限部分只累计时长。</p>';
  }

  function collectStudyFields(root) {
    var el = root.querySelector("#cfHours");
    var hours = Number(el ? el.value : "");
    if (!Number.isFinite(hours) || hours <= 0) return { ok: false, error: "学习时长必须大于 0" };
    if (hours > 12) return { ok: false, error: "单次学习时长不要超过 12 小时" };
    return { ok: true, value: { hours: hours } };
  }

  function commitStudy(hours, label) {
    var result = CM.model.addStudy(app.state, hours);
    if (!result.ok) {
      toast("记录失败：" + result.error);
      return;
    }
    setUndo(label, [{ kind: "study-revert", hours: result.hours, xp: result.xp }]);
    saveState();
    render();

    var tail = result.capped
      ? "；今日学习 XP 已达 " + result.cap + " 上限，本次只累计时长"
      : "";
    showNlNote("学习 +" + result.hours + "h，XP +" + result.xp + tail + "。可在下方撤销。");
    toast("学习 +" + result.hours + "h" + (result.xp ? " · XP +" + result.xp : " · 今日 XP 已满"));
  }

  /* ---------- S6: 学习规则沉淀 ---------- */

  // 只有最终确认写入成功后才调用；取消确认 / 写入失败不会生成规则。
  function applyLearnedRule(built, ops) {
    if (!built || !built.ok || !built.rule) return "";
    var added = CM.model.addLearnedRule(app.state, built.rule);
    if (!added.ok || added.unchanged) return "";
    if (added.updated) {
      ops.push({ kind: "learned-rule-replace", rule: added.prev });
      return "（已更新学习规则「" + added.rule.matchText + "」→ " + added.rule.category + "）";
    }
    ops.push({ kind: "learned-rule-remove", id: added.rule.id });
    return "（已学习「" + added.rule.matchText + "」→ " + added.rule.category + "）";
  }

  function bumpLearnedRuleUsage(ruleId, ops) {
    if (!ruleId) return;
    if (CM.model.bumpLearnedRuleUsage(app.state, ruleId, 1).ok) {
      ops.push({ kind: "learned-rule-usage", id: ruleId, delta: -1 });
    }
  }

  function handleNlSubmit(text) {
    var learnedRules = app.state.finance.learnedRules;
    var categories = CM.model.listCategories(app.state);
    var parsed = CM.parser.parseNl(text, { learnedRules: learnedRules, categories: categories });

    if (parsed.kind === "unknown") {
      showNlNote("未写入：" + parsed.message);
      toast("没有识别到可记账内容，未写入");
      return;
    }

    if (parsed.kind === "study") {
      askConfirm({
        mandatory: true,
        title: "确认学习记录",
        body: "识别为「学习 " + parsed.hours + " 小时」。确认后累计学习时长，并按每日上限发放 XP。",
        okText: "确认记录",
        fields: studyFieldsHtml(parsed.hours),
        collect: collectStudyFields
      }).then(function (value) {
        if (!value) return;
        var input = qs("nlInput");
        if (input) input.value = "";
        commitStudy(value.hours, "自然语言 · 学习 +" + value.hours + "h");
      });
      return;
    }

    askConfirm({
      mandatory: true,
      title: "确认这笔支出",
      body: "从「" + text + "」识别出一笔支出，可先修改事由、金额与分类，确认后才写入账本。",
      okText: "确认记账",
      fields: expenseFieldsHtml(parsed.draft),
      collect: collectExpenseFields
    }).then(function (value) {
      if (!value) {
        showNlNote("已取消：「" + text + "」没有写入账本，也没有生成学习规则。");
        return;
      }
      var builtRule = CM.model.buildLearnedRule({
        originalNote: parsed.draft.note,
        finalNote: value.note,
        originalCategory: parsed.draft.category,
        finalCategory: value.category,
        categories: categories
      });
      var result = CM.model.addLedger(app.state, {
        note: value.note,
        amountCents: value.amountCents,
        category: value.category,
        date: value.date,
        source: "nl"
      });
      if (!result.ok) {
        toast("记账失败：" + result.error);
        return;
      }

      var ops = [{ kind: "ledger-remove", id: result.entry.id }];
      var learned = applyLearnedRule(builtRule, ops);
      if (!learned && value.category === parsed.draft.category) {
        bumpLearnedRuleUsage(parsed.draft.learnedRuleId, ops);
      }

      setUndo("自然语言 · " + result.entry.note + " " + money(result.entry.amountCents), ops);
      saveState();
      focusLedgerEntry(result.entry);
      var input = qs("nlInput");
      if (input) input.value = "";
      showNlNote("已写入账本：" + result.entry.note + " " + money(result.entry.amountCents) +
        " · " + result.entry.category + learned + "。可在下方撤销。");
      toast("已记一笔 " + money(result.entry.amountCents) + (learned ? " · 已学习规则" : "（可撤销）"));
    });
  }

  function onManualSubmit(event) {
    event.preventDefault();
    var noteEl = qs("manualNote");
    var amountEl = qs("manualAmount");
    var catEl = qs("manualCategory");
    var dateEl = qs("manualDate");

    var note = noteEl ? noteEl.value.trim() : "";
    if (!note) {
      toast("先填写事由，未写入");
      showNlNote("手动记账被拦截：事由不能为空。");
      if (noteEl) noteEl.focus();
      return;
    }

    var amount = CM.parser.amountToCents(amountEl ? amountEl.value : "");
    if (!amount.ok) {
      toast("金额无效：" + amount.error);
      showNlNote("手动记账被拦截：" + amount.error);
      if (amountEl) amountEl.focus();
      return;
    }

    // S7.4：日期必须合法且不晚于今天（留空用今天）；任一项不合法都不创建分类、不写账。
    var dateRaw = dateEl ? String(dateEl.value || "").trim() : "";
    if (dateRaw && (!isIsoDate(dateRaw) || dateRaw > todayIso())) {
      toast("日期不合法：未写入");
      showNlNote("手动记账被拦截：日期必须是合法且不晚于今天的 YYYY-MM-DD。");
      if (dateEl) dateEl.focus();
      return;
    }
    var date = dateRaw || todayIso();

    // S7.4：分类支持直接输入。空值按「餐饮」；已存在直接复用；不存在且合法时先创建再记账。
    var resolved = CM.model.resolveCategoryInput(app.state, catEl ? catEl.value : "");
    if (!resolved.ok) {
      toast("分类无效：" + resolved.error);
      showNlNote("手动记账被拦截：" + resolved.error + "（未创建分类，也未写账）。");
      if (catEl) catEl.focus();
      return;
    }
    var category = resolved.name;

    var categories = CM.model.listCategories(app.state);
    var detected = CM.parser.detectCategory(note, app.state.finance.learnedRules, categories);
    var builtRule = CM.model.buildLearnedRule({
      originalNote: note,
      finalNote: note,
      originalCategory: detected,
      finalCategory: category,
      categories: categories.indexOf(category) >= 0 ? categories : categories.concat([category])
    });

    // 先在副本上校验分类创建与写账，避免半截写入。
    var probe = cloneState(app.state);
    if (resolved.created) {
      var createProbe = CM.model.addCustomCategory(probe, category);
      if (!createProbe.ok) {
        toast("分类无效：" + createProbe.error);
        showNlNote("手动记账被拦截：" + createProbe.error + "（未创建分类，也未写账）。");
        return;
      }
    }
    var ledgerProbe = CM.model.addLedger(probe, {
      note: note,
      amountCents: amount.cents,
      category: category,
      date: date,
      source: "manual"
    });
    if (!ledgerProbe.ok) {
      toast("记账失败：" + ledgerProbe.error);
      showNlNote("手动记账被拦截：" + ledgerProbe.error + "（未创建分类，也未写账）。");
      return;
    }

    var createdNow = false;
    if (resolved.created) {
      var created = CM.model.addCustomCategory(app.state, category);
      if (!created.ok) {
        toast("新增分类失败：" + created.error);
        return;
      }
      createdNow = true;
    }

    var result = CM.model.addLedger(app.state, {
      note: note,
      amountCents: amount.cents,
      category: category,
      date: date,
      source: "manual"
    });
    if (!result.ok) {
      toast("记账失败：" + result.error);
      return;
    }

    var ops = [{ kind: "ledger-remove", id: result.entry.id }];
    var learned = applyLearnedRule(builtRule, ops);
    setUndo("手动 · " + result.entry.note + " " + money(result.entry.amountCents), ops);
    saveState();
    focusLedgerEntry(result.entry);
    var createdNote = createdNow ? "，并新增分类「" + category + "」" : "";
    showNlNote("手动记账：" + result.entry.note + " " + money(result.entry.amountCents) + " 已写入道具账本" + createdNote + learned + "。");
    toast("已记一笔" + createdNote + (learned ? " · 已学习规则" : "（可撤销）"));
  }

  function onDeleteLedger(id) {
    var entry = null;
    app.state.finance.ledger.forEach(function (item) {
      if (item.id === id) entry = item;
    });
    if (!entry) return;

    askConfirm({
      mandatory: true,
      title: "删除这笔账目",
      body: "「" + entry.note + "」" + money(entry.amountCents) + "（" + entry.date + "）将从此账本移除，本月已花与 HP 会同步刷新。",
      okText: "确认删除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeLedger(app.state, id);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      setUndo("删除账目 · " + result.entry.note, [
        { kind: "ledger-restore", entry: result.entry, index: result.index }
      ]);
      saveState();
      render();
      toast("已删除账目（可撤销）");
    });
  }

  /* ---------- S6: 小票确认卡（模拟文本 / 视觉 OCR 共用，条目可编辑） ---------- */

  function receiptFieldsHtml(items, metaText) {
    var rows = items.map(function (item, index) {
      var options = categoryOptionList(item.category);
      return '<div class="confirm-item" data-item-row="' + index + '" data-orig-note="' + CM.render.esc(item.note) +
          '" data-orig-cat="' + CM.render.esc(item.category) + '">' +
        '<label class="confirm-item-check"><input type="checkbox" class="cf-keep" checked aria-label="写入第 ' + (index + 1) + ' 条"></label>' +
        '<input type="text" class="px-input cf-note" maxlength="40" value="' + CM.render.esc(item.note) + '" aria-label="第 ' + (index + 1) + ' 条事由">' +
        '<input type="text" class="px-input cf-amount" inputmode="decimal" value="' + (item.amountCents / 100).toFixed(2) + '" aria-label="第 ' + (index + 1) + ' 条金额（元）">' +
        '<select class="px-select cf-cat" aria-label="第 ' + (index + 1) + ' 条分类">' + options + "</select>" +
      "</div>";
    }).join("");

    return '<div class="confirm-list is-editable">' + rows + "</div>" +
      (metaText ? '<p class="confirm-hint">' + CM.render.esc(metaText) + "</p>" : "") +
      '<p class="confirm-hint">可修改条目名称、金额与分类；取消勾选则不写入该条。修改后确认会沉淀学习规则。</p>';
  }

  function collectReceiptFields(root) {
    var rows = root.querySelectorAll("[data-item-row]");
    var items = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var keep = row.querySelector(".cf-keep");
      if (keep && !keep.checked) continue;
      var noteEl = row.querySelector(".cf-note");
      var amountEl = row.querySelector(".cf-amount");
      var catEl = row.querySelector(".cf-cat");
      var note = noteEl ? noteEl.value.trim() : "";
      if (!note) return { ok: false, error: "第 " + (i + 1) + " 条事由不能为空（或取消勾选跳过）" };
      var amount = CM.parser.amountToCents(amountEl ? amountEl.value : "");
      if (!amount.ok) return { ok: false, error: "第 " + (i + 1) + " 条金额无效：" + amount.error };
      items.push({
        originalNote: row.getAttribute("data-orig-note") || note,
        originalCategory: row.getAttribute("data-orig-cat") || "",
        note: note,
        amountCents: amount.cents,
        category: catEl ? catEl.value : "订阅其他"
      });
    }
    if (!items.length) return { ok: false, error: "至少保留一条要写入的小票条目" };
    return { ok: true, value: { items: items } };
  }

  function openReceiptWrite(items, options) {
    var opts = options || {};
    var total = items.reduce(function (sum, item) { return sum + item.amountCents; }, 0);

    askConfirm({
      mandatory: true,
      title: opts.title || "小票识别确认",
      body: "共识别 " + items.length + " 笔，合计 " + money(total) + "。" + (opts.body || ""),
      okText: "确认写入",
      fields: receiptFieldsHtml(items, opts.meta),
      collect: collectReceiptFields
    }).then(function (value) {
      if (!value) {
        showNlNote("已取消：小票结果没有写入账本，也没有生成学习规则。");
        return;
      }

      var written = [];
      var builtRules = [];
      var categories = CM.model.listCategories(app.state);
      value.items.forEach(function (item) {
        var built = CM.model.buildLearnedRule({
          originalNote: item.originalNote,
          finalNote: item.note,
          originalCategory: item.originalCategory,
          finalCategory: item.category,
          categories: categories
        });
        var result = CM.model.addLedger(app.state, {
          note: item.note,
          amountCents: item.amountCents,
          category: item.category,
          date: opts.date || todayIso(),
          source: "receipt"
        });
        if (!result.ok) return;
        written.push(result.entry);
        if (built.ok && built.rule) builtRules.push(built.rule);
      });

      if (!written.length) {
        toast("小票写入失败：全部条目被拒绝");
        return;
      }

      var ops = written.map(function (entry) { return { kind: "ledger-remove", id: entry.id }; });
      var learnedCount = 0;
      builtRules.forEach(function (rule) {
        var added = CM.model.addLearnedRule(app.state, rule);
        if (!added.ok || added.unchanged) return;
        learnedCount += 1;
        ops.push(added.updated
          ? { kind: "learned-rule-replace", rule: added.prev }
          : { kind: "learned-rule-remove", id: added.rule.id });
      });

      var totalWritten = written.reduce(function (sum, entry) { return sum + entry.amountCents; }, 0);
      setUndo("小票 · " + written.length + " 笔 " + money(totalWritten), ops);
      saveState();
      focusLedgerEntry(written[0]);
      var box = qs("receiptInput");
      if (box) box.value = "";
      var ocrFile = qs("ocrFile");
      if (ocrFile) ocrFile.value = "";
      showNlNote("小票已写入 " + written.length + " 笔，合计 " + money(totalWritten) +
        (learnedCount ? "，并沉淀 " + learnedCount + " 条学习规则" : "") + "。可在下方撤销。");
      toast("小票已写入 " + written.length + " 笔" + (learnedCount ? " · 已学习规则" : ""));
    });
  }

  function onReceiptParse() {
    var input = qs("receiptInput");
    var parsed = CM.parser.parseReceipt(input ? input.value : "", { learnedRules: app.state.finance.learnedRules });

    if (!parsed.ok) {
      showNlNote("小票模拟识别失败：" + parsed.error);
      toast(parsed.error);
      return;
    }

    var rejected = parsed.rejected.length
      ? "；" + parsed.rejected.length + " 行未识别（不会写入）：" + parsed.rejected.slice(0, 3).join(" / ")
      : "";
    openReceiptWrite(parsed.items, {
      title: "小票模拟识别确认",
      body: rejected,
      meta: "模拟识别：纯本地文本解析，不是真实 OCR，也不会访问网络。"
    });
  }

  /* ---------- S6: 小票视觉 OCR ---------- */

  function setOcrHint(text) {
    var node = qs("ocrHint");
    if (!node) return;
    node.textContent = text;
  }

  function compressReceiptImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var maxSide = 1280;
          var scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          var width = Math.max(1, Math.round((img.width || 1) * scale));
          var height = Math.max(1, Math.round((img.height || 1) * scale));
          var canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          var ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          var dataUrl = canvas.toDataURL("image/jpeg", 0.72);
          URL.revokeObjectURL(url);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("图片加载失败"));
      };
      img.src = url;
    });
  }

  function onOcrStart() {
    var input = qs("ocrFile");
    var file = input && input.files ? input.files[0] : null;
    if (!file) {
      toast("先选择一张小票图片");
      setOcrHint("请先选择 PNG / JPEG / WEBP 小票图片。");
      return;
    }
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      toast("只支持 PNG / JPEG / WEBP 图片");
      setOcrHint("只支持 PNG / JPEG / WEBP 图片。");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast("图片过大，请先压缩到 8MB 以内");
      setOcrHint("图片超过 8MB：请先裁剪或压缩。");
      return;
    }

    var info = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    if (!info || !info.available || !info.capabilities.ocr) {
      toast("OCR 不可用：请先启动本地后端并配置视觉模型");
      showNlNote("OCR 不可用：需要 node server/index.js 与 CAMPUSMATE_VISION_MODEL 配置。");
      return;
    }

    setOcrHint("正在压缩图片并请求视觉模型…");
    toast("正在识别小票…");

    compressReceiptImage(file).then(function (dataUrl) {
      return CM.sync.receiptOcr(dataUrl, CM.model.listCategories(app.state));
    }).then(function (res) {
      if (!res.ok || !res.data || !res.data.ok) {
        var reason = (res.data && res.data.error) || res.error || "OCR 失败";
        setOcrHint("OCR 失败：" + reason);
        showNlNote("OCR 失败：" + reason + "（未生成任何账目）");
        toast("OCR 失败");
        return;
      }
      var receipt = res.data.receipt;
      if (!receipt || !receipt.items || !receipt.items.length) {
        setOcrHint("OCR 未返回可用条目");
        showNlNote("OCR 未返回可用条目，未生成任何账目。");
        return;
      }
      setOcrHint("识别到 " + receipt.items.length + " 笔，合计 " + money(receipt.totalCents) + "，请在确认卡中核对。");
      var warn = receipt.warnings && receipt.warnings.length ? "；提示：" + receipt.warnings.join("；") : "";
      openReceiptWrite(receipt.items, {
        title: "小票 OCR 确认",
        body: (receipt.merchant ? "商户「" + receipt.merchant + "」· " : "") + "日期 " + receipt.date + warn,
        meta: "OCR 草稿：视觉模型识别并已由服务端校验为整数分，确认后才入账（来源仍为小票）。",
        date: receipt.date
      });
    }).catch(function (err) {
      var reason = err && err.message ? err.message : "未知错误";
      setOcrHint("OCR 失败：" + reason);
      showNlNote("OCR 失败：" + reason + "（未生成任何账目）");
      toast("OCR 失败");
    });
  }

  /* ---------- S2: quick keys ---------- */

  function quickExpense(key, button) {
    var preset = seed.QUICK_ACTIONS[key];
    if (!preset) return;
    pressKey(button);

    var result = CM.model.addLedger(app.state, {
      note: preset.note,
      amountCents: preset.amountCents,
      category: preset.category,
      date: todayIso(),
      source: "quick"
    });
    if (!result.ok) {
      toast("记账失败：" + result.error);
      return;
    }

    setUndo(key + " 键 · " + result.entry.note + " " + money(result.entry.amountCents), [
      { kind: "ledger-remove", id: result.entry.id }
    ]);
    saveState();
    focusLedgerEntry(result.entry);
    showNlNote(key + " 键已记一笔：" + result.entry.note + " " + money(result.entry.amountCents) + "。可在下方撤销。");
    toast(key + " 键：已记录 " + money(result.entry.amountCents) + "（可撤销）");
  }

  function quickStudy(button) {
    pressKey(button);
    commitStudy(1, "Y 键 · 学习 +1h");
  }

  /* ---------- S2: tasks ---------- */

  function onTaskToggle(taskId, done) {
    var result = CM.model.setTaskDone(app.state, taskId, done);
    if (!result.ok) {
      toast(result.error);
      return;
    }
    saveState();
    render();
    if (!done) {
      toast("已取消完成（已发 XP 不回收）");
      return;
    }
    toast(result.xpAwarded ? "任务完成 · XP +" + result.xpAwarded : "任务完成（XP 已发放过）");
  }

  function onStepToggle(taskId, stepId, done) {
    var result = CM.model.setStepDone(app.state, taskId, stepId, done);
    if (!result.ok) {
      toast(result.error);
      return;
    }
    saveState();
    render();
    if (!done) {
      toast("已取消子步骤（已发 XP 不回收）");
      return;
    }
    toast(result.xpAwarded ? "子步骤完成 · XP +" + result.xpAwarded : "子步骤完成（XP 已发放过）");
  }

  function onSplitTask(taskId) {
    var result = CM.model.addSubsteps(app.state, taskId);
    if (!result.ok) {
      toast(result.error);
      return;
    }
    if (!result.added) {
      toast("已按「" + result.name + "」拆解过，未重复添加");
      return;
    }
    saveState();
    // S7.3：新增步骤后自动展开该任务并定位到任务行。
    delete collapsedTasks[taskId];
    render({ revealSelector: '[data-task-row="' + taskId + '"]' });
    toast("已拆解 " + result.added + " 个子任务（每个 +" + seed.SUBSTEP_XP + "XP）");
  }

  // S7.3：任务折叠只在前端内存切换，不写存档、不触发撤销。
  function onTaskCollapse(taskId) {
    if (!taskId) return;
    if (collapsedTasks[taskId]) delete collapsedTasks[taskId];
    else collapsedTasks[taskId] = true;
    render();
  }

  /* ---------- S7.2: 任务 / 自定义子步骤录入与删除 ---------- */

  function findTaskById(id) {
    var found = null;
    app.state.tasks.forEach(function (task) {
      if (task.id === id) found = task;
    });
    return found;
  }

  function onTaskAdd(event) {
    if (event) event.preventDefault();
    var input = qs("taskTitle");
    var title = input ? input.value.trim() : "";

    var probe = cloneState(app.state);
    var check = CM.model.addTask(probe, { title: title });
    if (!check.ok) {
      toast(check.error);
      showNlNote("新增任务未写入：" + check.error);
      if (input) input.focus();
      return;
    }

    var result = CM.model.addTask(app.state, { title: title });
    if (!result.ok) {
      toast("新增任务失败：" + result.error);
      return;
    }

    commitWrite({
      undo: { label: "任务 · " + result.task.title, ops: [{ kind: "task-remove", id: result.task.id }] },
      revealSelector: '[data-task-row="' + result.task.id + '"]',
      note: "已新增任务「" + result.task.title + "」（+" + result.task.xp + "XP），可在下方撤销。",
      toast: "已添加任务（可撤销）"
    });
  }

  function onTaskDelete(id) {
    var task = findTaskById(id);
    if (!task) return;

    askConfirm({
      mandatory: true,
      title: "删除任务",
      body: "「" + task.title + "」及其 " + task.substeps.length + " 个子步骤将一并移除；已发放的 XP 不回收，删除后可单步撤销并恢复原位置。",
      okText: "确认删除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeTask(app.state, id);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "删除任务 · " + result.task.title,
          ops: [{ kind: "task-restore", task: result.task, index: result.index }]
        },
        note: "已删除任务「" + result.task.title + "」，可在下方撤销恢复。",
        toast: "已删除任务（可撤销）"
      });
    });
  }

  function onStepAdd(event) {
    if (event) event.preventDefault();
    var form = event ? event.target : null;
    var taskId = form ? form.getAttribute("data-step-task") : "";
    var input = form ? form.querySelector("input") : null;
    var text = input ? input.value : "";

    var probe = cloneState(app.state);
    var check = CM.model.addStep(probe, taskId, text);
    if (!check.ok) {
      toast(check.error);
      showNlNote("新增子步骤未写入：" + check.error);
      if (input) input.focus();
      return;
    }

    var result = CM.model.addStep(app.state, taskId, text);
    if (!result.ok) {
      toast("新增子步骤失败：" + result.error);
      return;
    }

    // S7.3：新增步骤后自动展开该任务，并精准定位到新步骤行。
    delete collapsedTasks[taskId];
    commitWrite({
      undo: {
        label: "子步骤 · " + result.step.text,
        ops: [{ kind: "step-remove", taskId: result.taskId, id: result.step.id }]
      },
      revealSelector: '[data-step-row="' + result.step.id + '"]',
      note: "已新增子步骤「" + result.step.text + "」（+" + result.step.xp + "XP），可在下方撤销。",
      toast: "已添加子步骤（可撤销）"
    });
  }

  function onStepDelete(taskId, stepId) {
    var task = findTaskById(taskId);
    if (!task) return;
    var step = null;
    task.substeps.forEach(function (item) {
      if (item.id === stepId) step = item;
    });
    if (!step) return;

    askConfirm({
      mandatory: true,
      title: "删除子步骤",
      body: "「" + step.text + "」将从任务「" + task.title + "」中移除；已发放的 XP 不回收，删除后可单步撤销并恢复原位置。",
      okText: "确认删除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeStep(app.state, taskId, stepId);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "删除子步骤 · " + result.step.text,
          ops: [{ kind: "step-restore", taskId: result.taskId, step: result.step, index: result.index }]
        },
        note: "已删除子步骤「" + result.step.text + "」，可在下方撤销恢复。",
        toast: "已删除子步骤（可撤销）"
      });
    });
  }

  /* ---------- S7.3: 账本月份浏览与自定义分类 ---------- */

  // 月份切换只影响账本列表与该月小计；不允许切到未来月份。
  function onLedgerMonth(targetMonth) {
    var currentMonth = todayIso().slice(0, 7);
    var next = typeof targetMonth === "string" ? targetMonth : currentMonth;
    if (!/^\d{4}-\d{2}$/.test(next) || next > currentMonth) next = currentMonth;
    app.ledgerMonth = next === currentMonth ? null : next;
    render();
  }

  function onCatAdd(event) {
    if (event) event.preventDefault();
    var input = qs("catName");
    var name = input ? input.value : "";

    var probe = cloneState(app.state);
    var check = CM.model.addCustomCategory(probe, name);
    if (!check.ok) {
      toast(check.error);
      showNlNote("新增分类未写入：" + check.error);
      if (input) input.focus();
      return;
    }

    var result = CM.model.addCustomCategory(app.state, name);
    if (!result.ok) {
      toast("新增分类失败：" + result.error);
      return;
    }

    commitWrite({
      undo: { label: "分类 · " + result.name, ops: [{ kind: "custom-category-remove", name: result.name }] },
      note: "已新增自定义分类「" + result.name + "」，记账分类下拉已同步，可在下方撤销。",
      toast: "已新增分类（可撤销）"
    });
  }

  function onCatDelete(name) {
    askConfirm({
      mandatory: true,
      title: "删除自定义分类",
      body: "「" + name + "」将从自定义分类列表移除；若仍被账目或学习规则引用，模型会拒绝删除。删除后可单步撤销。",
      okText: "确认删除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeCustomCategory(app.state, name);
      if (!result.ok) {
        toast(result.error);
        showNlNote("删除分类失败：" + result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "删除分类 · " + result.name,
          ops: [{ kind: "custom-category-restore", name: result.name, index: result.index }]
        },
        note: "已删除自定义分类「" + result.name + "」，可在下方撤销恢复。",
        toast: "已删除分类（可撤销）"
      });
    });
  }

  /* ---------- S3: NOW 纸条 / 手动日记 / 长期规矩 ---------- */

  function syncNowCount() {
    var input = qs("nowNoteInput");
    var counter = qs("nowCount");
    if (!input || !counter) return;
    counter.textContent = input.value.length + " / " + seed.NOW_NOTE_MAX;
  }

  function onNowSave() {
    var input = qs("nowNoteInput");
    var text = input ? input.value : "";

    var probe = cloneState(app.state);
    var check = CM.model.setNowNote(probe, text);
    if (!check.ok) {
      toast(check.error);
      showNlNote("NOW 纸条未保存：" + check.error);
      if (input) input.focus();
      return;
    }
    if (check.unchanged) {
      toast("NOW 纸条内容没有变化");
      return;
    }

    askConfirm({
      title: "保存 NOW 纸条",
      body: "确认把本周主线纸条更新为：「" + check.note + "」。保存后写入本地存档，并提供单步撤销。",
      okText: "保存并落库"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：NOW 纸条没有保存。");
        return;
      }
      var result = CM.model.setNowNote(app.state, text);
      if (!result.ok) {
        toast("保存失败：" + result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "NOW 纸条 · 更新",
          ops: [{ kind: "now-note-revert", text: result.prev, prevUpdatedAt: result.prevUpdatedAt }]
        },
        note: "NOW 纸条已落库（" + result.note.length + " 字），可在下方撤销。",
        toast: "NOW 纸条已保存（可撤销）"
      });
    });
  }

  function onDiarySubmit(event) {
    if (event) event.preventDefault();
    var textEl = qs("diaryText");
    var moodEl = qs("diaryMood");
    var dateEl = qs("diaryDate");
    var text = textEl ? textEl.value : "";
    var mood = moodEl ? moodEl.value : "记";
    var date = pickLedgerDate(dateEl ? dateEl.value : "");

    var probe = cloneState(app.state);
    var check = CM.model.addDiaryEntry(probe, { text: text, mood: mood, date: date });
    if (!check.ok) {
      toast(check.error);
      showNlNote("手动日记未写入：" + check.error);
      if (textEl) textEl.focus();
      return;
    }

    var dateNote = check.entry.date === todayIso() ? "" : "日期 " + check.entry.date + " · ";
    askConfirm({
      title: "写入手动日记",
      body: dateNote + "心情「" + check.entry.mood + "」：" + check.entry.text + "（" + check.entry.text.length +
        " 字，仅存手动日记，不复制账目明细）",
      okText: "写入日记"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：手动日记没有写入。");
        return;
      }
      var result = CM.model.addDiaryEntry(app.state, { text: text, mood: mood, date: date });
      if (!result.ok) {
        toast("日记写入失败：" + result.error);
        return;
      }
      commitWrite({
        undo: { label: "手动日记 · " + result.entry.mood, ops: [{ kind: "diary-remove", id: result.entry.id }] },
        revealInList: "diary",
        note: "手动日记已写入（心情「" + result.entry.mood + "」），可在下方撤销。",
        toast: "已写一条手动日记（可撤销）"
      });
    });
  }

  function onDiaryDelete(id) {
    var entry = null;
    app.state.diary.entries.forEach(function (item) {
      if (item.id === id) entry = item;
    });
    if (!entry) return;

    askConfirm({
      mandatory: true,
      title: "删除这条手动日记",
      body: "「" + entry.text + "」（" + entry.date + "）将从日记中移除，删除后又可单步撤销恢复。",
      okText: "确认删除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeDiaryEntry(app.state, id);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      commitWrite({
        undo: { label: "删除日记 · " + result.entry.mood, ops: [{ kind: "diary-restore", entry: result.entry, index: result.index }] },
        note: "已删除一条手动日记，可在下方撤销恢复。",
        toast: "已删除日记（可撤销）"
      });
    });
  }

  /* ---------- S7.4.1: 日记心情候选管理 ---------- */

  function onMoodAdd(event) {
    if (event) event.preventDefault();
    var input = qs("moodName");
    var name = input ? input.value : "";

    var probe = cloneState(app.state);
    var check = CM.model.addMoodCandidate(probe, name);
    if (!check.ok) {
      toast(check.error);
      showNlNote("新增心情候选未写入：" + check.error);
      if (input) input.focus();
      return;
    }

    var result = CM.model.addMoodCandidate(app.state, name);
    if (!result.ok) {
      toast("新增心情候选失败：" + result.error);
      return;
    }

    commitWrite({
      undo: { label: "心情候选 · " + result.name, ops: [{ kind: "mood-remove", name: result.name }] },
      note: "已新增心情候选「" + result.name + "」，datalist 已同步，可在下方撤销。",
      toast: "已新增心情候选（可撤销）"
    });
  }

  function onMoodDelete(name) {
    askConfirm({
      mandatory: true,
      title: "移除心情候选",
      body: "只移除后续输入候选，不会删除或修改已有日记；以后手动输入仍可使用。",
      okText: "确认移除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeMoodCandidate(app.state, name);
      if (!result.ok) {
        toast(result.error);
        showNlNote("移除心情候选失败：" + result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "移除心情候选 · " + result.name,
          ops: [{ kind: "mood-restore", name: result.name, index: result.index }]
        },
        note: "已移除心情候选「" + result.name + "」，历史日记保持不变，可在下方撤销恢复。",
        toast: "已移除心情候选（可撤销）"
      });
    });
  }

  function findRuleById(id) {
    var found = null;
    app.state.messenger.rules.forEach(function (rule) {
      if (rule.id === id) found = rule;
    });
    return found;
  }

  function onRuleToggle(id, enabled) {
    var rule = findRuleById(id);
    if (!rule) return;

    askConfirm({
      title: enabled ? "启用长期规矩" : "停用长期规矩",
      body: "「" + rule.text + "」将" + (enabled ? "重新启用，传令鸟预览会再次纳入该规矩。" : "停用，预览与后续判定不再使用该规矩。"),
      okText: enabled ? "确认启用" : "确认停用"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.setRuleEnabled(app.state, id, enabled);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      if (result.unchanged) {
        toast("规矩状态没有变化");
        return;
      }
      commitWrite({
        undo: { label: "规矩 · " + (enabled ? "启用" : "停用"), ops: [{ kind: "rule-toggle", id: id, prev: result.prev }] },
        note: "长期规矩已" + (enabled ? "启用" : "停用") + "，可在下方撤销。",
        toast: "已" + (enabled ? "启用" : "停用") + "该规矩（可撤销）"
      });
    });
  }

  // S7.7：把解析结果映射成规矩的识别字段；不支持 / 失败都不丢原文。
  function ruleParseFieldsFromResult(res) {
    if (res && res.ok && res.draft) {
      return {
        parseStatus: "ready",
        condition: {
          metric: res.draft.metric,
          operator: res.draft.operator,
          threshold: res.draft.threshold,
          unit: res.draft.unit,
          severity: res.draft.severity,
          summary: res.draft.summary || ""
        },
        parseMessage: "已识别为可检查条件",
        parsedAt: new Date().toISOString()
      };
    }
    if (res && res.code === "unsupported") {
      return {
        parseStatus: "note",
        condition: null,
        parseMessage: "暂不支持自动判断，已作为备注保存",
        parsedAt: ""
      };
    }
    return {
      parseStatus: "failed",
      condition: null,
      parseMessage: "识别失败，已先保存为备注",
      parsedAt: ""
    };
  }

  function onRuleAdd(event) {
    if (event) event.preventDefault();
    var input = qs("ruleText");
    var text = input ? input.value : "";

    var probe = cloneState(app.state);
    var check = CM.model.addRule(probe, { text: text });
    if (!check.ok) {
      toast(check.error);
      showNlNote("新增规矩未写入：" + check.error);
      if (input) input.focus();
      return;
    }

    askConfirm({
      title: "新增规矩",
      body: "「" + check.rule.text + "」将保存为规矩（默认启用）。如果这句话能转成可检查条件，会标记为「可触发」。",
      okText: "保存规矩"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：没有新增规矩。");
        return;
      }
      // 识别期间禁用按钮，避免重复提交；此时还没有写入任何规矩。
      app.rules.busy = true;
      render();
      CM.sync.parseAlertRule(check.rule.text).then(function (res) {
        app.rules.busy = false;
        var fields = ruleParseFieldsFromResult(res);
        var result = CM.model.addRule(app.state, {
          text: check.rule.text,
          parseStatus: fields.parseStatus,
          condition: fields.condition,
          parseMessage: fields.parseMessage,
          parsedAt: fields.parsedAt
        });
        if (!result.ok) {
          toast("新增失败：" + result.error);
          render();
          return;
        }
        if (input) input.value = "";
        var suffix = fields.parseStatus === "ready"
          ? "，已识别为可触发条件"
          : fields.parseStatus === "failed" ? "，识别失败已先保存为备注" : "，已作为备注保存";
        // S7.8.5：新增可触发规则后的一次性提示（仅内存，刷新不恢复）。
        app.rules.patrolHint = CM.render.newRulePatrolHint(CM.sync.getAlertPatrolUi(), fields.parseStatus);
        commitWrite({
          undo: { label: "规矩 · 新增", ops: [{ kind: "rule-remove", id: result.rule.id }] },
          revealInList: "rules",
          note: "规矩已保存" + suffix + "，可在下方撤销。",
          toast: "已保存规矩（可撤销）"
        });
      });
    });
  }

  // S7.7：重新识别——只更新识别字段，不新增规矩；失败时保留原有 ready 条件。
  function onRuleReparse(id) {
    var rule = findRuleById(id);
    if (!rule || app.rules.busy) return;
    app.rules.busy = true;
    app.rules.busyId = id;
    render();
    CM.sync.parseAlertRule(rule.text).then(function (res) {
      app.rules.busy = false;
      app.rules.busyId = "";
      var fields = ruleParseFieldsFromResult(res);
      var prev = {
        parseStatus: rule.parseStatus === "ready" ? "ready" : rule.parseStatus === "failed" ? "failed" : "note",
        condition: rule.condition || null,
        parseMessage: rule.parseMessage || "",
        parsedAt: rule.parsedAt || ""
      };
      if (prev.condition) {
        // 原本可触发的规矩，重试失败时保留旧条件。
        fields.condition = prev.condition;
        fields.parseStatus = "ready";
        if (!(res && res.ok && res.draft)) fields.parseMessage = "重新识别失败，已保留原条件";
      }
      var result = CM.model.setRuleParseResult(app.state, id, fields);
      if (!result.ok) {
        toast("重新识别未保存：" + result.error);
        render();
        return;
      }
      app.rules.results = null;
      var tone = fields.parseStatus === "ready" ? "已识别为可触发条件"
        : fields.parseStatus === "failed" ? "识别失败，已保留原文" : "已作为备注保存";
      commitWrite({
        undo: { label: "规矩识别结果", ops: [{ kind: "rule-parse", id: id, prev: prev }] },
        note: "规矩识别结果已更新（" + tone + "），可在下方撤销。",
        toast: "已更新识别结果（可撤销）"
      });
    });
  }

  function onRuleDelete(id) {
    var rule = findRuleById(id);
    if (!rule) return;

    askConfirm({
      mandatory: true,
      title: "删除长期规矩",
      body: "「" + rule.text + "」将被永久移除（可单步撤销）。删除长期规矩属于破坏性操作，必须二次确认。",
      okText: "确认删除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeRule(app.state, id);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      commitWrite({
        undo: { label: "删除规矩 · " + result.rule.text, ops: [{ kind: "rule-restore", rule: result.rule, index: result.index }] },
        note: "长期规矩已删除，可在下方撤销恢复。",
        toast: "已删除长期规矩（可撤销）"
      });
    });
  }

  // S7.7：手动检查统一读取规矩里的可触发条件；纯前端计算，不写存档、不发推送。
  function onAlertCheck() {
    // 首次出结果默认展开；之后重新检查保留用户当前的折叠选择。
    if (app.rules.results === null) app.rules.resultsCollapsed = false;
    app.rules.results = CM.model.evaluateAlertRules(app.state);
    render();
    var hits = app.rules.results.filter(function (item) { return item.matched; }).length;
    toast(hits ? "本次检查命中 " + hits + " 条可触发条件" : "本次检查没有命中可触发条件");
  }

  function onAlertResultsToggle() {
    app.rules.resultsCollapsed = !app.rules.resultsCollapsed;
    render();
  }

  /* ---------- S7.8 静默时段编辑 + 飞书自动巡检 ---------- */

  function loadAlertPatrol() {
    if (!CM.sync || typeof CM.sync.getAlertPatrol !== "function") return;
    CM.sync.getAlertPatrol().then(function (res) {
      if (!res.ok && res.available) {
        CM.sync.setAlertPatrolNotice("读取自动巡检状态失败：" + res.error, "error");
      }
      render();
    });
  }

  function onBudgetSave(form) {
    var input = form && form.querySelector ? form.querySelector("#budgetAmount") : null;
    var result = CM.model.setMonthlyBudget(app.state, input ? input.value : "");
    if (!result.ok) {
      toast(result.error);
      render();
      return;
    }
    if (result.unchanged) {
      toast("预算没有变化");
      return;
    }
    commitWrite({
      undo: { label: "本月预算", ops: [{ kind: "budget-change", prevCents: result.prev }] },
      note: "本月生活费预算已更新为 " + (result.budgetCents / 100).toFixed(2) + " 元，可在下方撤销。",
      toast: "预算已保存"
    });
  }

  function onDndSave(form) {
    var start = form && form.querySelector ? form.querySelector("#dndStart") : null;
    var end = form && form.querySelector ? form.querySelector("#dndEnd") : null;
    var result = CM.model.setDnd(app.state, start ? start.value : "", end ? end.value : "");
    if (!result.ok) {
      toast(result.error);
      render();
      return;
    }
    commitWrite({
      undo: { label: "静默时段", ops: [{ kind: "dnd-change", prev: result.prev }] },
      note: "静默时段已保存为 " + result.dnd.start + " — " + result.dnd.end + "，可在下方撤销。",
      toast: "静默时段已保存"
    });
  }

  function onPatrolToggle(checked) {
    if (!CM.sync || typeof CM.sync.setAlertPatrolEnabled !== "function") return;
    CM.sync.setAlertPatrolEnabled(Boolean(checked)).then(function (res) {
      if (!res.ok) {
        CM.sync.setAlertPatrolNotice("开关未生效：" + res.error, "error");
        toast("自动巡检开关保存失败");
      } else {
        CM.sync.setAlertPatrolNotice(
          checked ? "自动巡检已开启：每 5 分钟检查一次，需要本机 Node 服务保持运行。" : "自动巡检已关闭。",
          "ok"
        );
        toast(checked ? "已开启飞书自动巡检" : "已关闭飞书自动巡检");
      }
      render();
    });
  }

  function onPatrolRunNow() {
    if (!CM.sync || typeof CM.sync.runAlertPatrolNow !== "function") return;
    askConfirm({
      mandatory: true,
      title: "立即巡检并推送",
      body: "会立刻用最新可触发规矩检查一次，命中时真实发送飞书消息。发送仍受 30 分钟冷却与静默时段限制。",
      okText: "确认巡检并发送"
    }).then(function (ok) {
      if (!ok) return;
      CM.sync.runAlertPatrolNow().then(function (res) {
        if (!res.ok) {
          CM.sync.setAlertPatrolNotice("巡检未完成：" + res.error, "error");
          toast("巡检失败（未影响本地账目）");
          render();
          return;
        }
        var summary = res.data && res.data.patrol ? res.data.patrol : {};
        var counts = summary.counts || {};
        CM.sync.setAlertPatrolNotice(
          "本次巡检：命中 " + (counts.matched || 0) + " 条，发送 " + (counts.sent || 0) +
            " 条，静默暂缓 " + (counts.deferred || 0) + " 条，跳过 " + (counts.skipped || 0) + " 条。",
          "ok"
        );
        toast(summary.error ? "巡检已执行，但飞书发送失败" : "巡检已完成");
        render();
      });
    });
  }

  // S7.8.2：巡检间隔 / 冷却只在点击保存后提交；前端先拦截非法值，服务端 400 原样展示。
  function onPatrolConfigSave(form) {
    if (!CM.sync || typeof CM.sync.saveAlertPatrol !== "function") return;
    var intervalInput = form && form.querySelector ? form.querySelector("#patrolInterval") : null;
    var cooldownInput = form && form.querySelector ? form.querySelector("#patrolCooldown") : null;
    var repeatInput = form && form.querySelector ? form.querySelector("#patrolRepeat") : null;
    var interval = CM.model.parsePatrolMinutes(intervalInput ? intervalInput.value : "");
    var cooldown = CM.model.parsePatrolMinutes(cooldownInput ? cooldownInput.value : "");
    if (interval === null || cooldown === null) {
      CM.sync.setAlertPatrolNotice("巡检间隔和冷却都必须是 1–1440 之间的整数分钟。", "error");
      toast("频率设置不合法，未提交");
      render();
      return;
    }
    CM.sync.saveAlertPatrol(interval, cooldown, Boolean(repeatInput && repeatInput.checked)).then(function (res) {
      if (!res.ok) {
        CM.sync.setAlertPatrolNotice("频率设置未保存：" + res.error, "error");
        toast("频率设置保存失败");
        // 失败后拉取服务端实际值，避免页面停留在用户刚输入的未保存值。
        loadAlertPatrol();
        render();
        return;
      }
      var ui = CM.sync.getAlertPatrolUi();
      CM.sync.setAlertPatrolNotice(
        "已保存：每 " + ui.intervalMinutes + " 分钟巡检、冷却 " + ui.cooldownMinutes + " 分钟" +
          (ui.repeatWhileMatched ? "、持续命中重复提醒已开启。" : "、持续命中不重复提醒。"),
        "ok"
      );
      toast("频率设置已保存");
      render();
    });
  }

  function onPatrolReset() {
    if (!CM.sync || typeof CM.sync.resetAlertPatrolDedupe !== "function") return;
    askConfirm({
      mandatory: true,
      title: "重置巡检去重状态",
      body: "只清理自动巡检的去重记录与待发送项，不会删除任何规矩、账目或日记。重置后下一次巡检会重新建立基线。",
      okText: "确认重置"
    }).then(function (ok) {
      if (!ok) return;
      CM.sync.resetAlertPatrolDedupe().then(function (res) {
        if (!res.ok) {
          CM.sync.setAlertPatrolNotice("重置失败：" + res.error, "error");
          toast("重置巡检状态失败");
          render();
          return;
        }
        CM.sync.setAlertPatrolNotice("巡检去重状态已重置（规矩与账本未受影响）。", "ok");
        toast("已重置巡检去重状态");
        render();
      });
    });
  }

  function onPrefChange(checked) {
    var result = CM.model.setPreference(app.state, "confirmOptionalWrites", Boolean(checked));
    if (!result.ok) {
      toast("偏好更新失败：" + result.error);
      return;
    }
    saveState();
    render();
    toast(checked ? "已开启：非账务写入先弹确认卡" : "已关闭：非账务写入直接落库（仍可撤销）");
  }

  // S6.1：普通对话写入前确认（独立开关，仅影响聊天）。
  function onChatPrefChange(checked) {
    var result = CM.model.setPreference(app.state, "confirmChatWrites", Boolean(checked));
    if (!result.ok) {
      toast("偏好更新失败：" + result.error);
      return;
    }
    saveState();
    render();
    toast(checked ? "已开启：普通对话写入前确认" : "已关闭：普通对话直接写入（仍可撤销）");
  }

  /* ---------- S4: 传令鸟（渠道 / 早报 / 静默 / 本地问答） ---------- */

  function briefingLines(d) {
    var firstUrgent = d.subscriptions.filter(function (sub) { return sub.daysLeft <= 3; })[0];
    return [
      "本月生活费剩余 " + money(d.remaining) + "（预算 " + money(d.budget) + "）",
      firstUrgent
        ? "临期扣费：" + firstUrgent.name + " " + money(firstUrgent.costCents) + "，" + dueText(firstUrgent.daysLeft)
        : "3 天内暂无订阅扣费",
      "本周学习 " + d.studyHours + "h / " + d.weeklyGoal + "h，累计完成 " + d.completed + " 项"
    ];
  }

  function onBriefing() {
    var briefing = app.state.messenger.briefing || {};
    if (briefing.date === todayIso()) {
      toast("今日早报已生成，已按日期去重");
      showNlNote("今日早报已生成（" + briefing.date + "），同一天不重复落库。");
      return;
    }

    var d = CM.render.derive(app.state);
    var lines = briefingLines(d);
    var clock = seed.nowTime();
    var silent = CM.model.isSilentTime(app.state.messenger.dnd.start, app.state.messenger.dnd.end, clock);

    askConfirm({
      title: "生成今日早报并落库",
      body: "将把 3 条简报写入对话记录 chat.messages。" +
        (silent ? "当前 " + clock + " 处于静默时段，只落库不推送。" : "当前 " + clock + " 不在静默时段，落库后标注可推送（仍为本地模拟）。") +
        "早报按日期去重，同一天只生成一次。",
      okText: "生成并落库"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：今日早报没有落库。");
        return;
      }
      var result = CM.model.addBriefing(app.state, { lines: lines, time: clock });
      if (!result.ok) {
        toast("早报未写入：" + result.error);
        showNlNote("早报未写入：" + result.error);
        return;
      }
      chatFollow = true;
      commitWrite({
        undo: {
          label: "早报 · 落库",
          ops: [{ kind: "briefing-revert", id: result.message.id, prev: result.prev, trimmed: result.trimmed }]
        },
        note: "今日早报已落库（" + (result.silent ? "静默时段仅落库，不推送" : "标注可推送") + "），可在下方撤销。",
        toast: result.silent ? "早报已落库（静默时段不推送）" : "早报已落库（模拟推送）"
      });
    });
  }

  function onChannelSwitch(key) {
    if (!seed.CHANNELS[key]) return;
    var current = app.state.messenger.channel;
    if (key === current) {
      toast("当前已是「" + seed.CHANNELS[key] + "」渠道");
      return;
    }

    askConfirm({
      title: "切换消息渠道",
      body: "传令鸟预览与早报记录将从「" + seed.CHANNELS[current] + "」切到「" + seed.CHANNELS[key] +
        "」。仅影响本地预览与落库渠道，不会真的发送消息。",
      okText: "确认切换"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.setChannel(app.state, key);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      if (result.unchanged) {
        toast("渠道没有变化");
        return;
      }
      commitWrite({
        undo: { label: "渠道 · " + seed.CHANNELS[key], ops: [{ kind: "channel-revert", channel: result.prev }] },
        note: "消息渠道已切到「" + seed.CHANNELS[key] + "」（模拟，不发送），可在下方撤销。",
        toast: "已切换到「" + seed.CHANNELS[key] + "」渠道（可撤销）"
      });
    });
  }

  function chatFacts() {
    var d = CM.render.derive(app.state);
    var top = d.categories.slice().sort(function (a, b) { return b.cents - a.cents; })[0];
    var subs = d.subscriptions.slice().sort(function (a, b) { return a.daysLeft - b.daysLeft; });
    var urgent = d.subscriptions.filter(function (sub) { return sub.daysLeft <= 3; });
    var next = subs[0];

    return {
      budget: money(d.budget),
      spent: money(d.spent),
      remaining: money(d.remaining),
      hpPct: Math.round(d.hpPct),
      hasSpend: d.spent > 0,
      topCategory: top ? top.name : "暂无",
      topCents: top ? money(top.cents) : "¥0.00",
      topPct: top ? (Math.round(top.pct * 10) / 10) + "%" : "0%",
      urgentCount: urgent.length,
      urgentName: urgent.length ? urgent[0].name : "暂无",
      urgentText: urgent.length ? money(urgent[0].costCents) + "，" + dueText(urgent[0].daysLeft) : "",
      nextSubName: next ? next.name : "暂无订阅",
      nextSubText: next ? money(next.costCents) + "，" + dueText(next.daysLeft) : "",
      studyHours: Math.round(d.studyHours * 10) / 10 + "h",
      weeklyGoal: Math.round(d.weeklyGoal * 10) / 10 + "h",
      xpToday: app.state.study.xpToday,
      xpCap: seed.STUDY_XP_DAILY_CAP,
      tasksDone: d.summary.tasksDone,
      tasksTotal: d.summary.tasksTotal,
      stepsDone: d.summary.stepsDone,
      stepsTotal: d.summary.stepsTotal
    };
  }

  function chatSummary() {
    var d = CM.render.derive(app.state);
    var top = d.categories.slice().sort(function (a, b) { return b.cents - a.cents; })[0];
    return {
      today: todayIso(),
      budgetCents: d.budget,
      spentCents: d.spent,
      remainingCents: d.remaining,
      topCategory: top ? top.name : "暂无",
      urgentCount: d.urgentCount,
      pendingCount: d.pendingCount,
      studyHours: Math.round(d.studyHours * 10) / 10,
      weeklyGoalHours: Math.round(d.weeklyGoal * 10) / 10,
      tasksDone: d.summary.tasksDone,
      tasksTotal: d.summary.tasksTotal,
      ledgerCount: app.state.finance.ledger.length
    };
  }

  function chatConfirmFields() {
    return '<label class="pref-label confirm-check" for="cfChatNoAsk">' +
        '<input type="checkbox" id="cfChatNoAsk">' +
        "<span>以后普通对话直接写入，不再逐次确认；可在存档设置重新开启。</span>" +
      "</label>" +
      '<p class="confirm-hint">只影响普通聊天问答；大模型记账建议、小票、删除、导入覆盖与订阅入账仍然强制确认。</p>';
  }

  function collectChatConfirmFields(root) {
    var box = root.querySelector("#cfChatNoAsk");
    return { ok: true, value: { skipNext: Boolean(box && box.checked) } };
  }

  function disableChatConfirm() {
    var result = CM.model.setPreference(app.state, "confirmChatWrites", false);
    if (!result.ok) return;
    saveState();
  }

  function writeChatExchange(userText, botText, note) {
    var result = CM.model.addChatExchange(app.state, { userText: userText, botText: botText });
    if (!result.ok) {
      toast("对话写入失败：" + result.error);
      return false;
    }
    chatFollow = true;
    commitWrite({
      undo: {
        label: "对话 · " + userText.slice(0, 10),
        ops: [{ kind: "messages-remove", ids: result.messages.map(function (msg) { return msg.id; }) }]
      },
      note: note,
      toast: "已写入 1 轮对话（可撤销）"
    });
    var input = qs("chatInput");
    if (input) input.value = "";
    return true;
  }

  function handleAiReply(userText, data) {
    var suggestion = data.suggestion;
    if (suggestion) {
      askConfirm({
        mandatory: true,
        title: "确认大模型建议的支出",
        body: "模型回答：" + data.reply + "。已转成待确认草稿，确认后才写入账本。",
        okText: "确认记账",
        fields: expenseFieldsHtml(suggestion, "来源：大模型建议（本地服务代理）· 金额已由服务端转整数分 · 确认后写入道具账本。"),
        collect: collectExpenseFields
      }).then(function (value) {
        if (!value) {
          showNlNote("已取消：大模型建议没有写入账本，也没有生成学习规则。");
          return;
        }
        var built = CM.model.buildLearnedRule({
          originalNote: suggestion.note,
          finalNote: value.note,
          originalCategory: suggestion.category,
          finalCategory: value.category
        });
        var written = CM.model.addLedger(app.state, {
          note: value.note,
          amountCents: value.amountCents,
          category: value.category,
          date: value.date,
          source: "nl"
        });
        if (!written.ok) {
          toast("记账失败：" + written.error);
          return;
        }

        var ops = [{ kind: "ledger-remove", id: written.entry.id }];
        var learned = applyLearnedRule(built, ops);
        var chat = CM.model.addChatExchange(app.state, {
          userText: userText,
          botText: data.reply + "（建议已确认入账）"
        });
        if (chat.ok) {
          ops.push({ kind: "messages-remove", ids: chat.messages.map(function (msg) { return msg.id; }) });
        }

        chatFollow = true;
        commitWrite({
          undo: {
            label: "AI 记账 · " + written.entry.note + " " + money(written.entry.amountCents),
            ops: ops
          },
          note: "大模型建议已确认入账：" + written.entry.note + " " + money(written.entry.amountCents) + learned + "。可在下方撤销。",
          toast: "大模型建议已入账" + (learned ? " · 已学习规则" : "（可撤销）")
        });
        var input = qs("chatInput");
        if (input) input.value = "";
      });
      return;
    }

    askConfirm({
      kind: "chat",
      title: "写入对话记录",
      body: "「" + userText + "」→ " + data.reply + "（大模型回复，经本地服务代理；确认后追加到 chat.messages）",
      okText: "写入对话",
      fields: chatConfirmFields(),
      collect: collectChatConfirmFields
    }).then(function (value) {
      if (!value) {
        showNlNote("已取消：这句话没有写入对话，聊天偏好未修改。");
        return;
      }
      if (value.skipNext) disableChatConfirm();
      writeChatExchange(userText, data.reply, "已写入 1 轮大模型问答，可在下方撤销。");
    });
  }

  function submitLocalChat(value) {
    var answer = CM.parser.answerLocal(value, chatFacts());
    if (!answer.ok) {
      toast(answer.error);
      showNlNote("本地问答：" + answer.error);
      return;
    }

    askConfirm({
      kind: "chat",
      title: "写入对话记录",
      body: "「" + value + "」→ " + answer.reply + "（本地关键词规则，无网络；确认后追加到 chat.messages）",
      okText: "写入对话",
      fields: chatConfirmFields(),
      collect: collectChatConfirmFields
    }).then(function (result) {
      if (!result) {
        showNlNote("已取消：这句话没有写入对话，聊天偏好未修改。");
        return;
      }
      if (result.skipNext) disableChatConfirm();
      writeChatExchange(value, answer.reply, "已写入 1 轮本地问答对话，可在下方撤销。");
    });
  }

  function submitChat(text) {
    var value = typeof text === "string" ? text.trim() : "";
    if (!value) {
      toast("先输入问题，例如「还剩多少钱」");
      return;
    }
    if (value.length > seed.CHAT_TEXT_MAX) {
      toast("单条消息最多 " + seed.CHAT_TEXT_MAX + " 字");
      return;
    }

    var info = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    if (info && info.available && info.capabilities.ai) {
      showNlNote("正在请求大模型（本地服务代理）…");
      CM.sync.chat(value, chatSummary(), CM.model.listCategories(app.state)).then(function (res) {
        if (res.ok && res.data && res.data.ok && !res.data.fallback) {
          handleAiReply(value, res.data);
          return;
        }
        var reason = res.ok ? (res.data && res.data.error) : res.error;
        showNlNote("已回退本地规则问答：" + (reason || "模型不可用"));
        submitLocalChat(value);
      });
      return;
    }

    submitLocalChat(value);
  }

  /* ---------- S4: 订阅待确认账单 ---------- */

  function findPendingItem(id) {
    var found = null;
    app.state.finance.pending.forEach(function (item) {
      if (item.id === id) found = item;
    });
    return found;
  }

  function askPendingSync() {
    askConfirm({
      title: "检查到期订阅",
      body: "把扣费日 ≤ 今天、且尚未进入待确认的订阅加入待确认账单。不会直接写入账本，仍需逐笔确认入账。",
      okText: "检查并加入"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.addDuePending(app.state);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      if (!result.added.length) {
        toast(result.skipped ? "到期订阅都已在待确认列表" : "当前没有到期订阅");
        showNlNote(result.skipped
          ? "到期订阅已在待确认列表，未重复加入。"
          : "当前没有已到期订阅，待确认列表未变化。");
        return;
      }
      commitWrite({
        undo: {
          label: "待确认 · 新增 " + result.added.length + " 笔",
          ops: result.added.map(function (item) { return { kind: "pending-remove", id: item.id }; })
        },
        revealInList: "pending",
        note: "已加入 " + result.added.length + " 笔待确认订阅账单，可在下方撤销。",
        toast: "已加入 " + result.added.length + " 笔待确认账单（可撤销）"
      });
    });
  }

  function askPendingAdd(subId) {
    var sub = null;
    app.state.subscriptions.forEach(function (item) {
      if (item.id === subId) sub = item;
    });
    if (!sub) {
      toast("未找到该订阅");
      return;
    }

    askConfirm({
      title: "加入待确认账单",
      body: "「" + sub.name + "」" + money(sub.costCents) + "（扣费日 " + sub.nextChargeDate +
        "）将进入待确认列表，确认入账后才写入账本。",
      okText: "加入待确认"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.addPendingCharge(app.state, subId);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      commitWrite({
        undo: { label: "待确认 · " + result.pending.name, ops: [{ kind: "pending-remove", id: result.pending.id }] },
        revealInList: "pending",
        note: "已加入 1 笔待确认订阅账单，可在下方撤销。",
        toast: "已加入待确认账单（可撤销）"
      });
    });
  }

  function onPendingConfirm(id) {
    var item = findPendingItem(id);
    if (!item) return;

    askConfirm({
      mandatory: true,
      title: "确认订阅入账",
      body: "「" + item.name + "」" + money(item.costCents) + " 将写入道具账本（来源「订阅扣费」），并从待确认列表移除；" +
        "确认后会把该订阅的下次扣费日推进一个周期，本月已花与 HP 同步刷新。",
      okText: "确认入账"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.confirmPending(app.state, id);
      if (!result.ok) {
        toast("入账失败：" + result.error);
        return;
      }
      // 撤销顺序：删除新写入账本 → 恢复待确认账单 → 回滚订阅扣费日。
      var ops = [
        { kind: "ledger-remove", id: result.entry.id },
        { kind: "pending-restore", pending: result.pending, index: result.index }
      ];
      if (result.advanced && result.subId && result.prevChargeDate) {
        ops.push({ kind: "subscription-date-revert", id: result.subId, date: result.prevChargeDate });
      }
      commitWrite({
        undo: { label: "订阅入账 · " + result.entry.note, ops: ops },
        note: "订阅「" + result.pending.name + "」" + money(result.entry.amountCents) + " 已入账" +
          (result.advanced ? "，下次扣费日推进到 " + result.nextChargeDate : "") + "，可在下方撤销。",
        toast: "订阅已入账 " + money(result.entry.amountCents) + "（可撤销）"
      });
    });
  }

  function onPendingDismiss(id) {
    var item = findPendingItem(id);
    if (!item) return;

    askConfirm({
      mandatory: true,
      title: "忽略待确认账单",
      body: "「" + item.name + "」" + money(item.costCents) + " 将从待确认列表移除，不会写入账本（可单步撤销）。忽略属于破坏性操作，必须二次确认。",
      okText: "确认忽略"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.dismissPending(app.state, id);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "忽略待确认 · " + result.pending.name,
          ops: [{ kind: "pending-restore", pending: result.pending, index: result.index }]
        },
        note: "已忽略 1 笔待确认账单，可在下方撤销恢复。",
        toast: "已忽略待确认账单（可撤销）"
      });
    });
  }

  /* ---------- S7.2: 订阅录入 / 删除 ---------- */

  function findSubscriptionById(id) {
    var found = null;
    app.state.subscriptions.forEach(function (sub) {
      if (sub.id === id) found = sub;
    });
    return found;
  }

  function onSubAdd(event) {
    if (event) event.preventDefault();
    var nameEl = qs("subName");
    var amountEl = qs("subAmount");
    var dateEl = qs("subDate");
    var cycleEl = qs("subCycle");

    var name = nameEl ? nameEl.value.trim() : "";
    if (!name) {
      toast("先填写订阅名称，未写入");
      showNlNote("新增订阅被拦截：名称不能为空。");
      if (nameEl) nameEl.focus();
      return;
    }

    var amount = CM.parser.amountToCents(amountEl ? amountEl.value : "");
    if (!amount.ok) {
      toast("金额无效：" + amount.error);
      showNlNote("新增订阅被拦截：" + amount.error);
      if (amountEl) amountEl.focus();
      return;
    }

    var draft = {
      name: name,
      costCents: amount.cents,
      nextChargeDate: dateEl ? dateEl.value : "",
      cycle: cycleEl ? cycleEl.value : "month"
    };

    var probe = cloneState(app.state);
    var check = CM.model.addSubscription(probe, draft);
    if (!check.ok) {
      toast(check.error);
      showNlNote("新增订阅未写入：" + check.error);
      return;
    }

    var result = CM.model.addSubscription(app.state, draft);
    if (!result.ok) {
      toast("新增订阅失败：" + result.error);
      return;
    }

    // 订阅属于低风险规划数据：直接写入并提供单步撤销。
    commitWrite({
      undo: { label: "订阅 · " + result.sub.name, ops: [{ kind: "subscription-remove", id: result.sub.id }] },
      revealSelector: '[data-sub-row="' + result.sub.id + '"]',
      note: "已新增订阅「" + result.sub.name + "」" + money(result.sub.costCents) + "（" +
        (result.sub.cycle === "year" ? "每年" : "每月") + "），可在下方撤销。",
      toast: "已添加订阅（可撤销）"
    });
  }

  function onSubDelete(id) {
    var sub = findSubscriptionById(id);
    if (!sub) return;

    var blocked = false;
    app.state.finance.pending.forEach(function (item) {
      if (item.subId === id) blocked = true;
    });
    if (blocked) {
      toast("请先确认入账或忽略该待确认账单");
      showNlNote("该订阅存在于待确认账单中，先确认入账或忽略后才能删除。");
      return;
    }

    askConfirm({
      mandatory: true,
      title: "删除订阅",
      body: "「" + sub.name + "」" + money(sub.costCents) + "（下次扣费 " + sub.nextChargeDate +
        "）将从续费预警卷轴移除，删除后可单步撤销并恢复原位置。",
      okText: "确认删除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeSubscription(app.state, id);
      if (!result.ok) {
        toast(result.error);
        showNlNote("删除订阅失败：" + result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "删除订阅 · " + result.sub.name,
          ops: [{ kind: "subscription-restore", sub: result.sub, index: result.index }]
        },
        note: "已删除订阅「" + result.sub.name + "」，可在下方撤销恢复。",
        toast: "已删除订阅（可撤销）"
      });
    });
  }

  /* ---------- S4: 导入导出与档位恢复 ---------- */

  function onExport() {
    var textarea = qs("ioText");
    if (!textarea) return;
    textarea.value = CM.storage.exportText(app.state);
    textarea.focus();
    toast("已导出到文本框（" + textarea.value.length + " 字符）");
  }

  function onDownload() {
    try {
      var text = CM.storage.exportText(app.state);
      var blob = new Blob([text], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = "campusmate-" + todayIso() + ".json";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      toast("已生成 JSON 下载");
    } catch (err) {
      toast("下载失败：" + (err && err.message ? err.message : "浏览器不支持"));
    }
  }

  function onImport() {
    var textarea = qs("ioText");
    var check = CM.storage.validateImport(textarea ? textarea.value : "");

    if (!check.ok) {
      if (check.kind === "parse-error") {
        showNlNote("导入失败：JSON 解析失败（格式问题，不是字段缺失）。" + check.error);
        toast("导入失败：JSON 解析失败");
      } else if (check.kind === "structure-incomplete") {
        showNlNote("导入失败：结构不完整，缺少 " + (check.missing || []).join("、") + "。");
        toast("导入失败：字段结构不完整");
      } else {
        showNlNote("导入失败：" + check.error);
        toast(check.error);
      }
      return;
    }

    var s = check.summary;
    askConfirm({
      mandatory: true,
      title: "导入覆盖当前存档",
      body: "将用导入内容覆盖当前存档（账目 " + s.ledger + " 笔、任务 " + s.tasks + " 项、订阅 " + s.subscriptions +
        " 项、待确认 " + s.pending + " 笔、日记 " + s.diary + " 条、对话 " + s.messages + " 条、档位「" + s.scenario +
        "」）。覆盖前会先备份当前存档到 " + CM.storage.OVERWRITE_KEY + "。",
      okText: "确认覆盖导入"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：导入没有覆盖当前存档。");
        return;
      }
      var backup = CM.storage.backupOverwrite(app.state, "import-overwrite");
      app.state = check.state;
      app.meta = {
        initialized: false,
        corrupted: false,
        repaired: check.issues.length > 0,
        issues: check.issues
      };
      app.undo = null;
      app.selfCheckResult = null;
      CM.storage.save(app.state);
      render();
      showNlNote("导入完成：" + s.ledger + " 笔账目、结构修复 " + check.issues.length + " 项；旧存档" +
        (backup.ok ? "已备份到 " + CM.storage.OVERWRITE_KEY : "仅备份到内存") + "。");
      toast("导入成功，旧存档已备份");
    });
  }

  function onRestoreScenario() {
    var backup = CM.storage.readScenarioBackup();
    if (!backup) {
      toast("暂无档位备份，先切换一次演示档位");
      return;
    }

    askConfirm({
      mandatory: true,
      title: "恢复旧档位存档",
      body: "将恢复" + (backup.savedAt ? " " + backup.savedAt + " " : "最近一次") + "切换档位前的存档（档位「" +
        (seed.SCENARIOS[backup.state.settings.scenario] || backup.state.settings.scenario) + "」，账目 " +
        backup.state.finance.ledger.length + " 笔，手动日记 " + backup.state.diary.entries.length +
        " 条）。当前存档会先备份到 " + CM.storage.OVERWRITE_KEY + "。",
      okText: "确认恢复"
    }).then(function (ok) {
      if (!ok) return;
      var saved = CM.storage.backupOverwrite(app.state, "before-restore-scenario");
      app.state = backup.state;
      app.meta = {
        initialized: false,
        corrupted: false,
        repaired: backup.issues.length > 0,
        issues: backup.issues
      };
      app.undo = null;
      app.selfCheckResult = null;
      CM.storage.save(app.state);
      render();
      toast(saved.ok ? "已恢复旧档位，当前存档已备份" : "已恢复旧档位（备份仅存内存）");
    });
  }

  /* ---------- S5: Markdown / SQLite 导出与实验 Webhook 载荷 ---------- */

  function downloadText(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function onExportMarkdown() {
    try {
      var text = CM.exporters.buildMarkdown(app.state, { source: "浏览器本地导出" });
      downloadText("campusmate-" + todayIso() + ".md", text, "text/markdown;charset=utf-8");
      showNlNote("已生成 Markdown（" + text.length + " 字符）：概览、账本、订阅、任务、日记与规矩；纯本地生成，无网络请求。");
      toast("已生成 Markdown 下载");
    } catch (err) {
      toast("Markdown 导出失败：" + (err && err.message ? err.message : "未知错误"));
    }
  }

  function onExportSql() {
    try {
      var text = CM.exporters.buildSqlDump(app.state);
      downloadText("campusmate-" + todayIso() + ".sql", text, "application/sql;charset=utf-8");
      showNlNote("已生成 SQLite 建库脚本：金额字段为整数分（*_cents），可在本地用 sqlite3 导入。");
      toast("已生成 SQLite 脚本下载");
    } catch (err) {
      toast("SQLite 导出失败：" + (err && err.message ? err.message : "未知错误"));
    }
  }

  function onWebhookPreview() {
    var pre = qs("webhookPreview");
    try {
      var payload = CM.exporters.buildWebhookPayload(app.state);
      if (pre) {
        pre.textContent = JSON.stringify(payload, null, 2);
        pre.hidden = false;
      }
      showNlNote("Webhook 载荷仅为实验性本地预览：不会发起网络请求，也不接第三方推送。");
      toast("已生成实验性 Webhook 载荷（本地预览）");
    } catch (err) {
      toast("Webhook 载荷生成失败：" + (err && err.message ? err.message : "未知错误"));
    }
  }

  /* ---------- S6: 后端同步 / 群机器人推送 / 学习规则管理 ---------- */

  function syncModeLabel() {
    var info = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    if (!info || !info.available) return "浏览器本地模式";
    return info.mode === "file" ? "JSON 文件同步" : "SQLite 同步";
  }

  function onSyncSave() {
    var info = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    if (!info || !info.available) {
      toast("本地后端未连接：先运行 node server/index.js");
      showNlNote("保存到后端失败：本地后端未连接，继续使用浏览器本地存档。");
      return;
    }

    CM.sync.saveRemote(app.state).then(function (res) {
      if (!res.ok) {
        if (res.conflict || res.kind === "conflict") {
          // S6.5：手动保存同样走乐观锁，409 时显示冲突横幅而不是只弹提示。
          showSyncConflictFromLayer();
          toast("后端账本已被更新：保存被拒绝");
          return;
        }
        toast("保存失败：" + res.error);
        showNlNote("保存到后端失败：" + res.error + "（浏览器本地存档未受影响）。");
        render();
        return;
      }
      syncWarned = false;
      if (app.syncConflict) app.syncConflict = null;
      toast("已保存到后端（" + syncModeLabel() + "）");
      showNlNote("已保存到本地后端：" + syncModeLabel() + "，" + (res.versions || 0) +
        " 个历史版本可用（自动保留最近 10 个）。");
      render();
    });
  }

  function notifyChannelValue() {
    var select = qs("notifyChannel");
    if (select && select.value && CM.sync && CM.sync.normalizePushChannel) {
      return CM.sync.normalizePushChannel(select.value);
    }
    return CM.sync && CM.sync.readPushChannel ? CM.sync.readPushChannel() : "feishu";
  }

  function notifyChannelLabel(channel) {
    return channel === "qq" ? "QQ" : "飞书";
  }

  function notifySuccessMessage(channel, kind, lineCount) {
    var label = notifyChannelLabel(channel);
    if (kind === "briefing") return "今日摘要已推送（" + lineCount + " 条 · " + label + "）";
    return "测试消息已发送：" + label + "（标题含 CampusMate）";
  }

  function notifyFailureMessage(channel, res) {
    var reason = (res && res.data && res.data.error) || (res && res.error) || "未知错误";
    var text = "发送失败：" + reason;
    if (channel === "qq" && text.indexOf("本地账目未受影响") < 0) {
      text += "（本地账目未受影响）";
    }
    return text;
  }

  function showNotifyResult(message, tone) {
    var node = qs("notifyResult");
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
    node.classList.toggle("is-error", tone === "error");
    node.classList.toggle("is-ok", tone === "ok");
  }

  function onNotifyTest() {
    var channel = notifyChannelValue();
    var info = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    if (!info || !info.available) {
      showNotifyResult("本地后端未连接：先运行 node server/index.js", "error");
      return;
    }

    showNotifyResult("正在发送测试消息…", "");
    CM.sync.notifyTest(channel).then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        showNotifyResult(notifySuccessMessage(channel, "test"), "ok");
        toast("测试消息已发送");
        return;
      }
      showNotifyResult(notifyFailureMessage(channel, res), "error");
      toast("测试消息发送失败");
    });
  }

  function onNotifyBriefing() {
    var channel = notifyChannelValue();
    var info = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    if (!info || !info.available) {
      showNotifyResult("本地后端未连接：先运行 node server/index.js", "error");
      return;
    }

    var lines = briefingLines(CM.render.derive(app.state));
    showNotifyResult("正在推送今日摘要…", "");
    CM.sync.notifyBriefing(channel, "CampusMate · 今日摘要", lines).then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        showNotifyResult(notifySuccessMessage(channel, "briefing", lines.length), "ok");
        toast("今日摘要已推送");
        return;
      }
      showNotifyResult(notifyFailureMessage(channel, res), "error");
      toast("今日摘要推送失败");
    });
  }

  /* ---------- S7.1 飞书每日定时主动推送（配置在前端，调度在本机 Node 后端） ---------- */

  function loadNotifySchedule() {
    if (!CM.sync || typeof CM.sync.getNotifySchedule !== "function") return;
    CM.sync.getNotifySchedule().then(function (res) {
      if (!res.ok && res.available) {
        CM.sync.setNotifyScheduleNotice("读取定时推送状态失败：" + res.error, "error");
      }
      render();
    });
  }

  function onScheduleToggle(checked) {
    if (CM.sync && CM.sync.setNotifyScheduleDraft) CM.sync.setNotifyScheduleDraft({ enabled: checked });
  }

  function onScheduleTime(value) {
    if (CM.sync && CM.sync.setNotifyScheduleDraft) CM.sync.setNotifyScheduleDraft({ time: String(value || "") });
  }

  function scheduleUnavailable() {
    CM.sync.setNotifyScheduleNotice("本地后端未连接：先运行 node server/index.js，定时推送由本机后端执行", "error");
    render();
  }

  function onScheduleSave() {
    var ui = CM.sync && CM.sync.getNotifyScheduleUi ? CM.sync.getNotifyScheduleUi() : null;
    if (!ui || !ui.available) {
      scheduleUnavailable();
      return;
    }
    var enabledNode = qs("scheduleEnabled");
    var timeNode = qs("scheduleTime");
    var enabled = enabledNode ? enabledNode.checked : ui.draftEnabled;
    var time = timeNode ? timeNode.value : ui.draftTime;
    CM.sync.setNotifyScheduleNotice("正在保存定时设置…", "");
    render();
    CM.sync.saveNotifySchedule(enabled, time).then(function (res) {
      if (res.ok) {
        CM.sync.setNotifyScheduleNotice(enabled
          ? "已开启：每天 " + time + " 由本机 node server/index.js 发送飞书简报；关闭终端 / 电脑休眠后不会发送。"
          : "已关闭每日定时推送；「立即发送今日简报」仍可手动试发。", "ok");
        toast("定时推送设置已保存");
        render();
        return;
      }
      CM.sync.setNotifyScheduleNotice("保存失败：" + res.error, "error");
      toast("定时推送设置保存失败");
      render();
    });
  }

  function onScheduleRunNow() {
    var ui = CM.sync && CM.sync.getNotifyScheduleUi ? CM.sync.getNotifyScheduleUi() : null;
    if (!ui || !ui.available) {
      scheduleUnavailable();
      return;
    }
    if (!ui.feishuConfigured) {
      CM.sync.setNotifyScheduleNotice("飞书未配置：先填写 CAMPUSMATE_FEISHU_WEBHOOK 后重启 node server/index.js", "error");
      render();
      return;
    }
    CM.sync.setNotifyScheduleNotice("正在生成并发送今日简报…", "");
    render();
    CM.sync.runNotifySchedule().then(function (res) {
      var data = res.data || {};
      if (res.ok && data.ok) {
        CM.sync.setNotifyScheduleNotice("已发送今日简报（" + (data.lines || 0) +
          " 条）到飞书；本次手动试发不影响当天定时是否已发送。", "ok");
        toast("今日简报已发送");
        render();
        return;
      }
      CM.sync.setNotifyScheduleNotice("发送失败：" + (data.error || res.error || "未知错误") +
        "（本地账目未受影响）", "error");
      toast("今日简报发送失败");
      render();
    });
  }

  // S7.5.1：解锁今日定时——先保存未提交的时间草稿，再二次确认重置调度锁。
  function onScheduleReset() {
    var ui = CM.sync && CM.sync.getNotifyScheduleUi ? CM.sync.getNotifyScheduleUi() : null;
    if (!ui || !ui.available) {
      scheduleUnavailable();
      return;
    }
    var enabledNode = qs("scheduleEnabled");
    var timeNode = qs("scheduleTime");
    var plan = CM.sync.scheduleResetPlan(ui,
      enabledNode ? enabledNode.checked : ui.draftEnabled,
      timeNode ? timeNode.value : ui.draftTime);
    if (!plan.allowed) {
      CM.sync.setNotifyScheduleNotice(plan.reason + "，再解锁今日定时。", "error");
      render();
      return;
    }

    var ready = Promise.resolve({ ok: true });
    if (plan.saveFirst) {
      CM.sync.setNotifyScheduleNotice("正在保存定时设置…", "");
      render();
      ready = CM.sync.saveNotifySchedule(plan.enabled, plan.time);
    }

    ready.then(function (saved) {
      if (!saved.ok) {
        CM.sync.setNotifyScheduleNotice("保存失败，已中止解锁：" + (saved.error || "未知错误"), "error");
        toast("定时设置保存失败");
        render();
        return;
      }
      askConfirm({
        mandatory: true,
        title: "解锁今日定时（测试）",
        body: "将清除今天的定时成功/失败计数，允许调度器按当前设定时间再真实发送一次飞书简报。\n\n" +
          "请确认推送时间是未来 1–2 分钟；如果时间已经过去，今天不会补发。\n\n" +
          "该操作不会删除账目、日记或历史发送时间。",
        okText: "解锁并等待定时发送"
      }).then(function (ok) {
        if (!ok) {
          render();
          return;
        }
        CM.sync.setNotifyScheduleNotice("正在重置今日调度状态…", "");
        render();
        CM.sync.resetNotifyScheduleToday().then(function (res) {
          var data = res.data || {};
          if (res.ok && data.reset) {
            var message = "今日定时锁已重置。请保持服务运行并等待到点自动发送；历史发送时间仍保留。";
            if (data.warning || res.warning) message += " " + (data.warning || res.warning);
            CM.sync.setNotifyScheduleNotice(message, "ok");
            toast(data.warning || res.warning ? "已重置，但今天不会补发" : "今日定时锁已重置");
            render();
            return;
          }
          CM.sync.setNotifyScheduleNotice("重置失败：" + (data.error || res.error || "未知错误") +
            "（本地账目未受影响）", "error");
          toast("重置失败");
          render();
        });
      });
    });
  }

  function wechatResult(res, successText) {
    if (!res || !res.ok) {
      var message = (res && res.error) || "微信网关请求失败";
      CM.sync.setWechatNotice(message, "error");
      render();
      return false;
    }
    CM.sync.setWechatNotice(successText ? successText(res.data || {}) : "操作完成", "ok");
    render();
    // S6.5：微信网关状态刷新后，无未提交写入就拉取服务端最新账本（微信刚记的账立即可见）。
    refreshFromServer();
    return true;
  }

  function onWechatPairCode() {
    CM.sync.setWechatNotice("正在生成配对码…", "");
    render();
    CM.sync.wechatPairCode().then(function (res) {
      wechatResult(res, function (data) {
        return "配对码已生成：" + (data.code || "") + "（10 分钟内有效，只能使用一次）。";
      });
    });
  }

  function onWechatQrStart() {
    CM.sync.setWechatNotice("正在向微信 iLink 申请二维码…", "");
    render();
    CM.sync.wechatQrStart().then(function (res) {
      wechatResult(res, function (data) {
        return data.hasImage
          ? "二维码已生成：请用微信扫码，然后点击「查询扫码状态」。"
          : "未能本地生成二维码图片，已展示接口返回的原始扫码内容；也可在 .env 手动填写 botToken。";
      });
    });
  }

  function onWechatQrPoll() {
    CM.sync.setWechatNotice("正在查询扫码状态…", "");
    render();
    CM.sync.wechatQrPoll().then(function (res) {
      var label = CM.render && CM.render.wechatPhaseLabel
        ? CM.render.wechatPhaseLabel(res && res.data ? res.data.status : "")
        : "等待扫码";
      var ok = wechatResult(res, function () { return "扫码状态：" + label + "。"; });
      if (ok && res.data && res.data.status === "confirmed") {
        CM.sync.wechatSessions().then(function () { render(); });
      }
    });
  }

  function onWechatStart() {
    CM.sync.setWechatNotice("正在启动本机长轮询…", "");
    render();
    CM.sync.wechatGatewayStart().then(function (res) {
      wechatResult(res, function () { return "网关已启动：长轮询中，只处理已配对会话。"; });
    });
  }

  function onWechatStop() {
    CM.sync.setWechatNotice("正在停止网关…", "");
    render();
    CM.sync.wechatGatewayStop().then(function (res) {
      wechatResult(res, function () { return "网关已停止：不再接收微信消息，本地账目未受影响。"; });
    });
  }

  function onWechatSessions() {
    CM.sync.setWechatNotice("正在刷新已配对会话…", "");
    render();
    CM.sync.wechatSessions().then(function (res) {
      wechatResult(res, function (data) {
        return "已刷新会话：" + ((data.sessions || []).length) + " 个（脱敏显示）。";
      });
    });
  }

  function onWechatUnpair(id) {
    if (!id) return;
    askConfirm({
      mandatory: true,
      title: "解绑微信会话",
      body: "解绑后该微信用户的消息将不再处理，待确认草稿会取消；不会删除本地账本或其他存档。",
      okText: "确认解绑"
    }).then(function (ok) {
      if (!ok) return;
      CM.sync.setWechatNotice("正在解除绑定…", "");
      render();
      CM.sync.wechatUnpair(id).then(function (res) {
        wechatResult(res, function () { return "已解绑该微信会话，旧会话不再处理消息。"; });
      });
    });
  }

  function findLearnedRule(id) {
    var found = null;
    (app.state.finance.learnedRules || []).forEach(function (rule) {
      if (rule.id === id) found = rule;
    });
    return found;
  }

  function onLearnedToggle(id, enabled) {
    var rule = findLearnedRule(id);
    if (!rule) return;

    var result = CM.model.setLearnedRuleEnabled(app.state, id, enabled);
    if (!result.ok) {
      toast(result.error);
      return;
    }
    if (result.unchanged) {
      toast("学习规则状态没有变化");
      return;
    }

    commitWrite({
      undo: {
        label: "学习规则 · " + (enabled ? "启用" : "停用"),
        ops: [{ kind: "learned-rule-toggle", id: id, prev: result.prev }]
      },
      note: "学习规则「" + rule.matchText + "」已" + (enabled ? "启用" : "停用，解析时回退内置关键词") + "，可在下方撤销。",
      toast: "已" + (enabled ? "启用" : "停用") + "学习规则（可撤销）"
    });
  }

  function onLearnedDelete(id) {
    var rule = findLearnedRule(id);
    if (!rule) return;

    askConfirm({
      mandatory: true,
      title: "删除学习规则",
      body: "「" + rule.matchText + "」→ " + rule.category + " 将被移除，之后的解析会回退内置关键词。删除后可单步撤销。",
      okText: "确认删除"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.removeLearnedRule(app.state, id);
      if (!result.ok) {
        toast(result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "删除学习规则 · " + result.rule.matchText,
          ops: [{ kind: "learned-rule-restore", rule: result.rule, index: result.index }]
        },
        note: "学习规则已删除，可在下方撤销恢复。",
        toast: "已删除学习规则（可撤销）"
      });
    });
  }

  /* ---------- self check ---------- */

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

    function clone() {
      return cloneState(state);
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
    (state.finance.pending || []).forEach(function (item) { idPairs.push(["待确认", item.id]); });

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
    (state.finance.pending || []).forEach(function (item) { checkAmount("待确认 " + item.id, item.costCents); });

    var numericIssues = [];
    if (!Number.isInteger(state.pet.xp) || state.pet.xp < 0) numericIssues.push("pet.xp=" + state.pet.xp);
    if (!Number.isFinite(state.study.weeklyGoalHours) || state.study.weeklyGoalHours <= 0) {
      numericIssues.push("weeklyGoalHours=" + state.study.weeklyGoalHours);
    }
    if (!Number.isFinite(state.study.studyHours) || state.study.studyHours < 0) {
      numericIssues.push("studyHours=" + state.study.studyHours);
    }
    if (!Number.isInteger(state.study.xpToday) || state.study.xpToday < 0 ||
      state.study.xpToday > seed.STUDY_XP_DAILY_CAP) {
      numericIssues.push("study.xpToday=" + state.study.xpToday);
    }
    push(
      "金额与数值（整数分）",
      amountIssues.length === 0 && numericIssues.length === 0,
      amountIssues.length || numericIssues.length
        ? "异常：" + amountIssues.concat(numericIssues).join("、")
        : "预算、账目、订阅、XP、学习时长与今日 XP 均为合法数值"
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
    var allowedCategoryNames = CM.model.listCategories(state);
    state.finance.ledger.forEach(function (item) {
      if (allowedCategoryNames.indexOf(item.category) < 0) refIssues.push("账目分类非法：" + item.id);
      if (!isIsoDate(item.date)) refIssues.push("账目日期非法：" + item.id);
      if (!seed.SOURCES[item.source]) refIssues.push("账目来源非法：" + item.id);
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
    var subIds = Object.create(null);
    state.subscriptions.forEach(function (sub) { subIds[sub.id] = true; });
    (state.finance.pending || []).forEach(function (item) {
      if (!isIsoDate(item.dueDate)) refIssues.push("待确认到期日期非法：" + item.id);
      if (item.subId && !subIds[item.subId]) refIssues.push("待确认订阅引用缺失：" + item.id);
    });
    state.chat.messages.forEach(function (msg) {
      if (msg.kind !== "chat" && msg.kind !== "briefing") refIssues.push("对话类型非法：" + msg.id);
    });
    if (state.messenger.briefing.date && !isIsoDate(state.messenger.briefing.date)) {
      refIssues.push("早报去重日期非法");
    }
    push(
      "孤儿引用与枚举",
      refIssues.length === 0,
      refIssues.length ? refIssues.join("；") : "页签、皮肤、档位、分类、来源、渠道与日期均可解析"
    );

    var guard = clone();
    var beforeCount = guard.finance.ledger.length;
    var rejections = 0;
    if (!CM.model.addLedger(guard, { note: "", amountCents: 1200 }).ok) rejections += 1;
    if (!CM.model.addLedger(guard, { note: "自检", amountCents: -100 }).ok) rejections += 1;
    if (!CM.model.addLedger(guard, { note: "自检", amountCents: 12.5 }).ok) rejections += 1;
    var added = CM.model.addLedger(guard, { note: "自检测试账目", amountCents: 1234, category: "餐饮" });
    var grew = added.ok && guard.finance.ledger.length === beforeCount + 1;
    push(
      "记账写入校验",
      rejections === 3 && grew,
      "空事由 / 负金额 / 小数分均被拒绝（" + rejections + "/3），合法金额写入" + (grew ? "成功" : "失败")
    );

    var nlEmpty = CM.parser.parseNl("");
    var nlNoAmount = CM.parser.parseNl("今天心情还不错");
    var nlExpense = CM.parser.parseNl("食堂晚饭 18");
    var nlStudy = CM.parser.parseNl("学习 1.5h");
    var nlOk = nlEmpty.kind === "unknown" &&
      nlNoAmount.kind === "unknown" &&
      nlExpense.kind === "expense" &&
      nlExpense.draft.amountCents === 1800 &&
      nlExpense.draft.category === "餐饮" &&
      nlStudy.kind === "study" &&
      nlStudy.hours === 1.5;
    push(
      "自然语言解析",
      nlOk,
      nlOk
        ? "空输入与无金额被拦截；「食堂晚饭 18」→ 1800 分 · 餐饮；「学习 1.5h」→ 1.5h"
        : "解析异常：" + [nlEmpty.kind, nlNoAmount.kind, nlExpense.kind, nlStudy.kind].join("/")
    );

    var idem = clone();
    var idemTask = idem.tasks[0];
    var idemOk = false;
    var idemDetail = "没有任务可用于 XP 幂等测试";
    if (idemTask) {
      var xpStart = idem.pet.xp;
      idemTask.done = false;
      idemTask.xpGranted = false;
      CM.model.setTaskDone(idem, idemTask.id, true);
      var xpFirst = idem.pet.xp;
      CM.model.setTaskDone(idem, idemTask.id, false);
      CM.model.setTaskDone(idem, idemTask.id, true);
      idemOk = xpFirst === xpStart + idemTask.xp && idem.pet.xp === xpFirst;
      idemDetail = idemOk
        ? "首次 +" + idemTask.xp + "XP，取消再勾选后仍为 " + idem.pet.xp + "XP"
        : "XP 异常：" + xpStart + " → " + xpFirst + " → " + idem.pet.xp;
    }
    push("任务 XP 幂等", idemOk, idemDetail);

    var studyGuard = clone();
    studyGuard.study.xpDay = seed.todayISO(0);
    studyGuard.study.xpToday = 0;
    var hoursStart = studyGuard.study.studyHours;
    var xpBeforeStudy = studyGuard.pet.xp;
    var grantedTotal = 0;
    var cappedSeen = false;
    for (var i = 0; i < 6; i++) {
      var studyResult = CM.model.addStudy(studyGuard, 1);
      grantedTotal += studyResult.xp;
      if (studyResult.capped) cappedSeen = true;
    }
    var studyOk = grantedTotal === seed.STUDY_XP_DAILY_CAP &&
      cappedSeen &&
      Math.abs(studyGuard.study.studyHours - (hoursStart + 6)) < 1e-9 &&
      studyGuard.pet.xp === xpBeforeStudy + grantedTotal;
    push(
      "学习 XP 每日上限",
      studyOk,
      "连按 6 次 +1h：时长 +6h，XP +" + grantedTotal + "（上限 " + seed.STUDY_XP_DAILY_CAP + "）" +
        (cappedSeen ? "，超限只累计时长" : "")
    );

    var undoGuard = clone();
    var spentStart = CM.render.derive(undoGuard).spent;
    var countStart = undoGuard.finance.ledger.length;
    var quickAdd = CM.model.addLedger(undoGuard, { note: "自检撤销", amountCents: 1500, category: "餐饮", source: "quick" });
    var spentAfterAdd = CM.render.derive(undoGuard).spent;
    var undoResult = CM.model.undo(undoGuard, quickAdd.ok ? {
      label: "自检",
      ops: [{ kind: "ledger-remove", id: quickAdd.entry.id }]
    } : null);
    var spentBack = CM.render.derive(undoGuard).spent;
    var undoOk = quickAdd.ok && undoResult.ok &&
      spentAfterAdd === spentStart + 1500 &&
      spentBack === spentStart &&
      undoGuard.finance.ledger.length === countStart;
    push(
      "撤销回滚",
      undoOk,
      "快捷记账后已花 +" + money(1500) + "，撤销后回到 " + money(spentBack) + "，账目 " + undoGuard.finance.ledger.length + " 笔"
    );

    var splitGuard = clone();
    var splitTarget = null;
    for (var t = 0; t < splitGuard.tasks.length; t++) {
      if (!splitGuard.tasks[t].substeps.length) {
        splitTarget = splitGuard.tasks[t];
        break;
      }
    }
    var splitOk = false;
    var splitDetail = "没有空子任务的任务可测";
    if (splitTarget) {
      var firstSplit = CM.model.addSubsteps(splitGuard, splitTarget.id);
      var stepCount = splitTarget.substeps.length;
      var secondSplit = CM.model.addSubsteps(splitGuard, splitTarget.id);
      splitOk = firstSplit.ok && firstSplit.added > 0 &&
        secondSplit.ok && secondSplit.added === 0 &&
        splitTarget.substeps.length === stepCount;
      splitDetail = "首次 +" + (firstSplit.added || 0) + " 个子任务，重复拆解 +" + (secondSplit.added || 0) +
        "，子任务总数 " + splitTarget.substeps.length;
    }
    push("子任务拆解去重", splitOk, splitDetail);

    var diaryGuard = clone();
    var diarySummary = CM.render.derive(diaryGuard).summary;
    var todayItems = diaryGuard.finance.ledger.filter(function (item) { return item.date === todayIso(); });
    var todaySpendSum = todayItems.reduce(function (sum, item) { return sum + item.amountCents; }, 0);
    var ledgerCountBeforeDiary = diaryGuard.finance.ledger.length;
    var spentBeforeDiary = CM.render.derive(diaryGuard).spent;
    var diaryAdded = CM.model.addDiaryEntry(diaryGuard, { text: "自检：手动日记与账目明细分离", mood: "稳" });
    var diaryAfter = CM.render.derive(diaryGuard);
    var diarySepOk = diarySummary.date === todayIso() &&
      diarySummary.spendCents === todaySpendSum &&
      diarySummary.count === todayItems.length &&
      diaryAdded.ok &&
      diaryAfter.spent === spentBeforeDiary &&
      diaryAfter.summary.spendCents === todaySpendSum &&
      diaryAfter.summary.manualCount === diarySummary.manualCount + 1 &&
      diaryGuard.finance.ledger.length === ledgerCountBeforeDiary;
    push(
      "日记摘要与手动分离",
      diarySepOk,
      "今日支出 " + money(diarySummary.spendCents) + " · " + diarySummary.count + " 笔由账本派生；写入手动日记后账本 " +
        diaryGuard.finance.ledger.length + " 笔、已花 " + money(diaryAfter.spent) + " 不变，今日日记 " + diaryAfter.summary.manualCount + " 条"
    );

    var nowGuard = clone();
    var nowPrev = nowGuard.diary.nowNote;
    var nowEmpty = CM.model.setNowNote(nowGuard, "   ");
    var nowTooLong = CM.model.setNowNote(nowGuard, new Array(seed.NOW_NOTE_MAX + 2).join("字"));
    var nowWrite = CM.model.setNowNote(nowGuard, "S3 自检 NOW 纸条：本周先刷完两套阅读真题。");
    var nowStored = nowGuard.diary.nowNote;
    var nowUndo = CM.model.undo(nowGuard, {
      label: "自检",
      ops: [{ kind: "now-note-revert", text: nowWrite.prev, prevUpdatedAt: nowWrite.prevUpdatedAt }]
    });
    var nowOk = !nowEmpty.ok && !nowTooLong.ok && nowWrite.ok &&
      nowStored.indexOf("S3 自检 NOW 纸条") === 0 &&
      nowUndo.ok && nowGuard.diary.nowNote === nowPrev;
    push(
      "NOW 纸条校验与落库",
      nowOk,
      "空值与超 " + seed.NOW_NOTE_MAX + " 字被拒绝；合法写入后可撤销回原纸条（" + nowPrev.length + " 字）"
    );

    var ruleGuard = clone();
    var ruleCountBefore = ruleGuard.messenger.rules.length;
    var ruleEmpty = CM.model.addRule(ruleGuard, { text: "   " });
    var ruleAdded = CM.model.addRule(ruleGuard, { text: "自检规矩：每周日复盘本周支出" });
    var ruleDup = CM.model.addRule(ruleGuard, { text: "自检规矩：每周日复盘本周支出" });
    var ruleOff = CM.model.setRuleEnabled(ruleGuard, ruleAdded.rule.id, false);
    var ruleRemoved = CM.model.removeRule(ruleGuard, ruleAdded.rule.id);
    var ruleUndo = CM.model.undo(ruleGuard, {
      label: "自检",
      ops: [{ kind: "rule-restore", rule: ruleRemoved.rule, index: ruleRemoved.index }]
    });
    var restoredRule = null;
    ruleGuard.messenger.rules.forEach(function (rule) {
      if (ruleAdded.ok && rule.id === ruleAdded.rule.id) restoredRule = rule;
    });
    var ruleOk = !ruleEmpty.ok && ruleAdded.ok && !ruleDup.ok &&
      ruleOff.ok && ruleOff.prev === true && ruleRemoved.ok && ruleUndo.ok &&
      Boolean(restoredRule) && restoredRule.enabled === false &&
      ruleGuard.messenger.rules.length === ruleCountBefore + 1;
    push(
      "长期规矩增删启停",
      ruleOk,
      "空规矩与重复规矩被拒绝；新增 → 停用 → 删除 → 撤销恢复后共 " + ruleGuard.messenger.rules.length +
        " 条，恢复项状态为「停用」"
    );

    var prefGuard = clone();
    var prefDefaultOn = prefGuard.preferences.confirmOptionalWrites === true;
    var prefSet = CM.model.setPreference(prefGuard, "confirmOptionalWrites", false);
    var prefReject = CM.model.setPreference(prefGuard, "unknownPreference", true);
    var prefNormalized = CM.storage.normalize(JSON.parse(JSON.stringify(prefGuard)));
    var legacyPref = clone();
    delete legacyPref.preferences;
    legacyPref.schemaVersion = 2;
    var migratedPref = CM.storage.normalize(legacyPref);
    var prefOk = prefDefaultOn && prefSet.ok && !prefReject.ok &&
      prefNormalized.state.preferences.confirmOptionalWrites === false &&
      prefNormalized.state.schemaVersion === CM.storage.SCHEMA_VERSION &&
      migratedPref.state.preferences.confirmOptionalWrites === true &&
      migratedPref.state.schemaVersion === CM.storage.SCHEMA_VERSION;
    push(
      "统一确认偏好与 v3 迁移",
      prefOk,
      "默认开启；未知偏好被拒绝；关闭后可被 normalize 保留；v2 存档缺偏好时回退默认并升到 v" + CM.storage.SCHEMA_VERSION
    );

    var briefGuard = clone();
    briefGuard.messenger.briefing = { date: "", at: "", silent: false, channel: briefGuard.messenger.channel };
    briefGuard.messenger.dnd = { start: "23:00", end: "07:30" };
    var msgStart = briefGuard.chat.messages.length;
    var silentNight = CM.model.isSilentTime("23:00", "07:30", "23:30");
    var silentNoon = CM.model.isSilentTime("23:00", "07:30", "12:00");
    var brief1 = CM.model.addBriefing(briefGuard, { lines: ["自检早报：余额与学习进度"], time: "23:30" });
    var brief2 = CM.model.addBriefing(briefGuard, { lines: ["自检早报：余额与学习进度"], time: "23:30" });
    var briefUndo = CM.model.undo(briefGuard, brief1.ok ? {
      label: "自检",
      ops: [{ kind: "briefing-revert", id: brief1.message.id, prev: brief1.prev, trimmed: brief1.trimmed }]
    } : null);
    var briefOk = silentNight && !silentNoon && brief1.ok && brief1.silent && !brief2.ok &&
      brief1.message.kind === "briefing" &&
      briefGuard.chat.messages.length === msgStart &&
      briefUndo.ok && briefGuard.messenger.briefing.date === "";
    push(
      "传令鸟早报落库与去重",
      briefOk,
      "跨零点 23:30 判定静默、12:00 不静默；首次落库 " + (brief1.ok ? "成功" : "失败") +
        "、同日二次" + (brief2.ok ? "重复写入" : "被去重拒绝") + "；撤销后对话回到 " + briefGuard.chat.messages.length + " 条"
    );

    var channelGuard = clone();
    var channelPrev = channelGuard.messenger.channel;
    var channelNext = channelPrev === "qq" ? "wechat" : "qq";
    var channelSet = CM.model.setChannel(channelGuard, channelNext);
    var channelBad = CM.model.setChannel(channelGuard, "telegram");
    var channelUndo = CM.model.undo(channelGuard, {
      label: "自检",
      ops: [{ kind: "channel-revert", channel: channelSet.prev }]
    });
    var channelOk = channelSet.ok && channelSet.prev === channelPrev && !channelBad.ok &&
      channelUndo.ok && channelGuard.messenger.channel === channelPrev;
    push(
      "消息渠道切换与撤销",
      channelOk,
      "渠道 " + seed.CHANNELS[channelPrev] + " → " + seed.CHANNELS[channelNext] + " 已写入，未知渠道被拒绝，撤销后回到 " +
        seed.CHANNELS[channelGuard.messenger.channel]
    );

    var pendingGuard = clone();
    pendingGuard.finance.pending = [];
    if (pendingGuard.subscriptions[0]) pendingGuard.subscriptions[0].nextChargeDate = seed.todayISO(-1);
    var dueResult = CM.model.addDuePending(pendingGuard);
    var firstPending = dueResult.added[0] || null;
    var dupPending = firstPending ? CM.model.addPendingCharge(pendingGuard, firstPending.subId) : null;
    var ledgerBeforePending = pendingGuard.finance.ledger.length;
    var confirmedPending = firstPending ? CM.model.confirmPending(pendingGuard, firstPending.id) : null;
    var confirmedOk = Boolean(confirmedPending && confirmedPending.ok &&
      confirmedPending.entry.source === "subscription" &&
      pendingGuard.finance.ledger.length === ledgerBeforePending + 1 &&
      pendingGuard.finance.pending.length === 0);
    var pendingUndo = confirmedOk ? CM.model.undo(pendingGuard, {
      label: "自检",
      ops: [
        { kind: "ledger-remove", id: confirmedPending.entry.id },
        { kind: "pending-restore", pending: confirmedPending.pending, index: confirmedPending.index }
      ]
    }) : null;
    var pendingOk = dueResult.ok && dueResult.added.length === 1 && Boolean(dupPending) && !dupPending.ok &&
      confirmedOk && Boolean(pendingUndo) && pendingUndo.ok &&
      pendingGuard.finance.pending.length === 1 &&
      pendingGuard.finance.ledger.length === ledgerBeforePending;
    push(
      "订阅待确认账单",
      pendingOk,
      "到期订阅加入待确认（重复加入被拒绝）→ 确认后账本 +1 笔（来源订阅扣费）→ 撤销同时回滚账本与待确认"
    );

    var parseErr = CM.storage.validateImport('{"finance": ');
    var structErr = CM.storage.validateImport(JSON.stringify({
      finance: { monthlyBudgetCents: 1000 },
      tasks: []
    }));
    var goodImport = CM.storage.validateImport(JSON.stringify(clone()));
    var legacyGuard = clone();
    delete legacyGuard.finance.pending;
    delete legacyGuard.messenger.briefing;
    legacyGuard.schemaVersion = 3;
    legacyGuard.chat.messages.forEach(function (msg) { delete msg.kind; delete msg.silent; });
    var migratedGuard = CM.storage.normalize(legacyGuard);
    var scenarioBackupInfo = CM.storage.readScenarioBackup();
    var backupGuardOk = !scenarioBackupInfo ||
      (scenarioBackupInfo.state && scenarioBackupInfo.state.schemaVersion === CM.storage.SCHEMA_VERSION);
    var importOk = parseErr.kind === "parse-error" &&
      structErr.kind === "structure-incomplete" &&
      goodImport.ok && goodImport.state.schemaVersion === CM.storage.SCHEMA_VERSION &&
      Array.isArray(migratedGuard.state.finance.pending) &&
      migratedGuard.state.messenger.briefing.date === "" &&
      migratedGuard.state.schemaVersion === CM.storage.SCHEMA_VERSION &&
      migratedGuard.issues.length > 0;
    push(
      "导入分流、v4 迁移与档位备份",
      importOk && backupGuardOk,
      "解析失败 / 结构不完整 / 合法导入三类分流；v3 存档补齐 pending 与 briefing 并升到 v" +
        CM.storage.SCHEMA_VERSION + "；旧档位备份" + (scenarioBackupInfo ? "可读并可恢复" : "暂未生成")
    );

    var info = CM.storage.getInfo();
    var schemaOk = state.schemaVersion === CM.storage.SCHEMA_VERSION && info.schemaVersion === CM.storage.SCHEMA_VERSION;    var storageOk = schemaOk && info.hasState && info.bytes > 0 && !info.memory;
    push(
      "本地存档与 schemaVersion",
      storageOk,
      (info.memory ? "localStorage 不可用，当前为内存回退；" : "") +
        info.key + " · schema v" + info.schemaVersion + " · " + info.bytes + " B"
    );

    var learnGuard = clone();
    learnGuard.finance.learnedRules = [];
    var learnAdd = CM.model.addLearnedRule(learnGuard, { matchText: "瑞幸", category: "学习书本", matchType: "merchant" });
    var learnHit = CM.parser.detectCategory("瑞幸咖啡 9.9", learnGuard.finance.learnedRules);
    var learnHitOk = learnAdd.ok && learnHit === "学习书本";
    var learnOff = learnAdd.ok ? CM.model.setLearnedRuleEnabled(learnGuard, learnAdd.rule.id, false) : null;
    var learnMiss = CM.parser.detectCategory("瑞幸咖啡 9.9", learnGuard.finance.learnedRules);
    var learnOn = learnAdd.ok ? CM.model.setLearnedRuleEnabled(learnGuard, learnAdd.rule.id, true) : null;
    var learnBack = CM.parser.detectCategory("瑞幸咖啡 9.9", learnGuard.finance.learnedRules);
    var learnDup = learnAdd.ok ? CM.model.addLearnedRule(learnGuard, { matchText: "瑞幸", category: "学习书本" }) : null;
    var learnBadAmount = CM.model.addLearnedRule(learnGuard, { matchText: "18.50", category: "餐饮" });
    var learnBadLong = CM.model.addLearnedRule(learnGuard, { matchText: "一二三四五六七八九十一二三", category: "餐饮" });
    var learnRemoved = learnAdd.ok ? CM.model.removeLearnedRule(learnGuard, learnAdd.rule.id) : null;
    var learnFallback = CM.parser.detectCategory("瑞幸咖啡 9.9", learnGuard.finance.learnedRules);
    var learnOk = learnHitOk &&
      Boolean(learnOff && learnOff.ok) && learnMiss === "饮品零食" &&
      Boolean(learnOn && learnOn.ok) && learnBack === "学习书本" &&
      Boolean(learnDup && learnDup.ok && learnDup.unchanged) &&
      !learnBadAmount.ok && !learnBadLong.ok &&
      Boolean(learnRemoved && learnRemoved.ok) && learnFallback === "饮品零食";
    push(
      "学习规则优先级与回退",
      learnOk,
      learnOk
        ? "「瑞幸」学习规则优先命中「学习书本」，停用/删除后回退内置「饮品零食」；纯金额与超长关键词被拒绝"
        : "学习规则优先级或校验异常"
    );

    var unchangedBuild = CM.model.buildLearnedRule({
      originalNote: "食堂晚饭",
      finalNote: "食堂晚饭",
      originalCategory: "餐饮",
      finalCategory: "餐饮"
    });
    var noKeywordBuild = CM.model.buildLearnedRule({
      originalNote: "",
      finalNote: "18.50",
      originalCategory: "餐饮",
      finalCategory: "交通社交"
    });
    var validBuild = CM.model.buildLearnedRule({
      originalNote: "瑞幸拿铁",
      finalNote: "瑞幸拿铁",
      originalCategory: "饮品零食",
      finalCategory: "学习书本"
    });
    var rulesBeforeCancel = state.finance.learnedRules.length;
    var cancelLearnOk = unchangedBuild.ok && unchangedBuild.rule === null &&
      noKeywordBuild.ok && noKeywordBuild.rule === null &&
      validBuild.ok && Boolean(validBuild.rule) &&
      validBuild.rule.matchText === "瑞幸拿铁" && validBuild.rule.category === "学习书本" &&
      state.finance.learnedRules.length === rulesBeforeCancel;
    push(
      "取消确认不学习",
      cancelLearnOk,
      cancelLearnOk
        ? "未修改分类/事由或关键词只剩金额时不产生规则；取消确认不调用学习入口，规则仍为 " + rulesBeforeCancel + " 条"
        : "学习判定异常"
    );

    var syncInfo = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    var syncModeOk = Boolean(syncInfo) &&
      ["sqlite", "file", "local"].indexOf(syncInfo.mode) >= 0 &&
      Boolean(syncInfo.capabilities) && typeof syncInfo.capabilities.ai === "boolean";
    push(
      "后端同步模式",
      syncModeOk,
      syncModeOk
        ? (syncInfo.available
            ? "已连接本地后端 · " + (syncInfo.mode === "file" ? "JSON 文件同步" : "SQLite 同步")
            : "本地模式（未连接后端，继续使用 localStorage，功能不降级）")
        : "同步模块未加载或状态非法"
    );

    var syncSnapshot = syncInfo ? JSON.stringify(syncInfo) : "";
    var secretPattern = /(api[_-]?key|authorization|bearer|webhook|secret)/i;
    var urlPattern = /https?:\/\//i;
    var ocrDraft = CM.parser.parseOcrResult({
      merchant: "瑞幸咖啡",
      date: seed.todayISO(0),
      totalYuan: "34.40",
      items: [{ name: "生椰拿铁", amountYuan: "9.9" }, { name: "打印真题", amount: "24.50" }]
    });
    var ocrBad = CM.parser.parseOcrResult({ items: [{ name: "乱码", amountYuan: "abc" }] });
    var ocrDraftOk = ocrDraft.ok && ocrDraft.items.length === 2 &&
      ocrDraft.items[0].amountCents === 990 && ocrDraft.items[1].amountCents === 2450 &&
      Number.isInteger(ocrDraft.totalCents) && ocrDraft.totalCents === 3440 && !ocrBad.ok;
    var secretOk = Boolean(syncInfo) && !secretPattern.test(syncSnapshot) && !urlPattern.test(syncSnapshot) && ocrDraftOk;
    push(
      "配置脱敏与 OCR 整数分",
      secretOk,
      secretOk
        ? "前端配置快照只有布尔状态，不含 Key/Webhook/地址；OCR 草稿金额为整数分（3440），非法金额被拒绝"
        : "脱敏或 OCR 校验异常"
    );

    var chatPolicyGuard = clone();
    chatPolicyGuard.preferences.confirmOptionalWrites = true;
    chatPolicyGuard.preferences.confirmChatWrites = true;
    var chatDefaultNeeds = CM.model.chatNeedsConfirm(chatPolicyGuard);
    var chatSetOff = CM.model.setPreference(chatPolicyGuard, "confirmChatWrites", false);
    var chatOffNeeds = CM.model.chatNeedsConfirm(chatPolicyGuard);
    var ledgerPolicy = CM.model.confirmPolicy(chatPolicyGuard, "ledger");
    var deletePolicy = CM.model.confirmPolicy(chatPolicyGuard, "delete");
    var optionalOffGuard = clone();
    optionalOffGuard.preferences.confirmOptionalWrites = false;
    optionalOffGuard.preferences.confirmChatWrites = true;
    var nowPolicyOff = CM.model.confirmPolicy(optionalOffGuard, "now");
    var chatNeedsWhenGlobalOff = CM.model.chatNeedsConfirm(optionalOffGuard);
    var ledgerWhenGlobalOff = CM.model.confirmPolicy(optionalOffGuard, "ledger");
    var v5PrefGuard = clone();
    delete v5PrefGuard.preferences.confirmChatWrites;
    v5PrefGuard.schemaVersion = 5;
    var v5PrefMigrated = CM.storage.normalize(v5PrefGuard).state;
    var badChatGuard = clone();
    badChatGuard.preferences.confirmChatWrites = "yes";
    var badChatNorm = CM.storage.normalize(badChatGuard).state;
    var chatPolicyOk = chatDefaultNeeds === true && chatSetOff.ok && chatOffNeeds === false &&
      ledgerPolicy.mandatory === true && ledgerPolicy.skip === false &&
      deletePolicy.mandatory === true && deletePolicy.skip === false &&
      nowPolicyOff.skip === true && chatNeedsWhenGlobalOff === false && ledgerWhenGlobalOff.mandatory === true &&
      v5PrefMigrated.preferences.confirmChatWrites === true &&
      v5PrefMigrated.schemaVersion === CM.storage.SCHEMA_VERSION &&
      badChatNorm.preferences.confirmChatWrites === true;
    push(
      "聊天确认偏好与存档迁移",
      chatPolicyOk,
      chatPolicyOk
        ? "默认开启；关闭后仅聊天跳过确认；全局偏好关闭时非账务全部跳过；账务/删除始终强制；v5 缺字段回退开启；非法值回退开启"
        : "聊天确认策略或迁移异常"
    );

    var chatSkipGuard = clone();
    CM.model.setPreference(chatSkipGuard, "confirmChatWrites", false);
    var chatSkipNeeds = CM.model.chatNeedsConfirm(chatSkipGuard) === false;
    var chatSkipWrite = CM.model.addChatExchange(chatSkipGuard, { userText: "自检：还剩多少钱", botText: "自检回答：余额充足" });
    var chatSkipUndo = chatSkipWrite.ok
      ? CM.model.undo(chatSkipGuard, {
          label: "自检",
          ops: [{ kind: "messages-remove", ids: chatSkipWrite.messages.map(function (msg) { return msg.id; }) }]
        })
      : null;
    var chatSkipOk = chatSkipNeeds && chatSkipWrite.ok && Boolean(chatSkipUndo && chatSkipUndo.ok);
    push(
      "对话直接写入与撤销",
      chatSkipOk,
      chatSkipOk
        ? "关闭聊天确认后可直接追加 user/bot 消息，并通过 messages-remove 整轮回滚"
        : "对话直接写入或撤销异常"
    );

    var diaryPanel = document.getElementById("panel-diary");
    var diaryWasHidden = diaryPanel ? diaryPanel.hidden : true;
    var scrollOk = false;
    var scrollDetail = "未找到聊天窗口";
    var chatWinStart = document.querySelector(".chat-window");
    if (chatWinStart) {
      var originalMessages = state.chat.messages;
      var originalTop = chatWinStart.scrollTop;
      var originalFollow = chatFollow;
      // 自检夹具：临时拼足够长的对话，保证可滚动距离 > 200px；
      // 只替换内存数组，不写 localStorage / 不调用 saveState，finally 中整体还原。
      var tempMessages = [];
      for (var mi = 0; mi < 16; mi += 1) {
        tempMessages.push({
          id: "selfcheck_scroll_" + mi,
          role: mi % 2 === 0 ? "user" : "bot",
          text: "自检临时对话 " + (mi + 1) + "：用于验证聊天窗口滚动位置的夹具文本，仅存在于本次自检内存中，不会写入存档或导出。",
          time: "自检"
        });
      }
      try {
        if (diaryPanel) diaryPanel.hidden = false;
        state.chat.messages = tempMessages;
        chatScroll = null;
        chatFollow = false;
        render();
        var winStart = document.querySelector(".chat-window");
        var scrollable = winStart ? winStart.scrollHeight - winStart.clientHeight : 0;
        if (winStart) winStart.scrollTop = 0;
        render();
        var winKeep = document.querySelector(".chat-window");
        var keptTop = winKeep ? winKeep.scrollTop : -1;
        CM.debug.followChatAndRender();
        var winFollow = document.querySelector(".chat-window");
        var bottomed = winFollow
          ? winFollow.scrollHeight - winFollow.scrollTop - winFollow.clientHeight <= 2
          : false;
        scrollOk = scrollable > 200 && keptTop === 0 && bottomed;
        scrollDetail = scrollOk
          ? "临时 " + tempMessages.length + " 条对话（可滚动 " + Math.round(scrollable) +
            "px）：顶部重渲染保持 scrollTop=0，强制吸底后距底部 ≤ 2px"
          : "滚动保持/吸底异常：scrollable=" + Math.round(scrollable) +
            " keep=" + keptTop + " bottomed=" + bottomed;
      } finally {
        state.chat.messages = originalMessages;
        chatFollow = originalFollow;
        chatScroll = null;
        render();
        var winRestore = document.querySelector(".chat-window");
        if (winRestore) winRestore.scrollTop = originalTop;
        if (diaryPanel) diaryPanel.hidden = diaryWasHidden;
      }
    } else {
      scrollDetail = "未找到 .chat-window，无法验证滚动";
    }
    push("聊天吸底与滚动保持", scrollOk, scrollDetail);

    var messengerPanel = document.getElementById("panel-messenger");
    var messengerText = messengerPanel ? messengerPanel.textContent : "";
    var ruleInput = document.getElementById("ruleText");
    var rulePlaceholder = ruleInput ? String(ruleInput.getAttribute("placeholder") || "") : "";
    var timerCopyOk = messengerText.indexOf("「可触发」当前只支持手动检查") >= 0 &&
      messengerText.indexOf("单向 · 手动触发") >= 0 &&
      messengerText.indexOf("每分钟") < 0 &&
      messengerText.indexOf("飞书自动巡检") >= 0 &&
      Boolean(document.getElementById("patrolEnabled")) &&
      Boolean(document.getElementById("patrolRunBtn")) &&
      rulePlaceholder.indexOf("本月生活费余额低于 300 元") >= 0;
    push(
      "传令鸟推送边界说明",
      timerCopyOk,
      timerCopyOk
        ? "规矩区明确标注可触发条件只做手动检查、不自动巡检；群机器人保持「单向 · 手动触发」"
        : "传令鸟仍存在定时误导文案或缺少手动推送标注"
    );

    var root = document.documentElement;
    var overflow = root.scrollWidth - root.clientWidth;
    push(
      "页面级横向溢出",
      overflow <= 1,
      "scrollWidth " + root.scrollWidth + " / clientWidth " + root.clientWidth + " px"
    );

    var mdText = "";
    var mdError = "";
    try {
      mdText = CM.exporters.buildMarkdown(clone(), { source: "自检" });
    } catch (err) {
      mdError = err && err.message ? err.message : "unknown error";
    }
    var firstLedgerNote = state.finance.ledger.length ? state.finance.ledger[0].note : "";
    var mdOk = mdText.length > 200 &&
      mdText.indexOf("## 2. 本月账本（" + state.finance.ledger.length + " 笔）") >= 0 &&
      mdText.indexOf("## 10. 长期规矩") >= 0 &&
      /¥\d[\d,]*\.\d{2}/.test(mdText) &&
      (!firstLedgerNote || mdText.indexOf(firstLedgerNote) >= 0);
    push(
      "Markdown 导出完整性",
      mdOk,
      mdOk
        ? "含概览/账本/任务/订阅/日记/规矩，" + state.finance.ledger.length + " 笔账目均为两位小数金额"
        : "Markdown 导出一致性异常" + (mdError ? "：" + mdError : "")
    );

    var sqlGuard = clone();
    CM.model.addLedger(sqlGuard, { note: "自检'引号测试", amountCents: 1234, category: "餐饮" });
    var sqlDump = "";
    try {
      sqlDump = CM.exporters.buildSqlDump(sqlGuard);
    } catch (err) {
      sqlDump = "";
    }
    var ledgerInserts = (sqlDump.match(/INSERT INTO ledger/g) || []).length;
    var sqlEscaped = sqlDump.indexOf("自检''引号测试") >= 0;
    var sqlOk = sqlDump.indexOf("CREATE TABLE IF NOT EXISTS ledger") >= 0 &&
      sqlDump.indexOf("amount_cents INTEGER NOT NULL") >= 0 &&
      ledgerInserts === sqlGuard.finance.ledger.length &&
      sqlEscaped;
    push(
      "SQLite 脚本与整数分",
      sqlOk,
      "账本 INSERT " + ledgerInserts + " 条 / 账目 " + sqlGuard.finance.ledger.length +
        " 笔，金额为整数分字段；单引号转义" + (sqlEscaped ? "通过" : "失败")
    );

    var hookPayload = null;
    try {
      hookPayload = CM.exporters.buildWebhookPayload(clone());
    } catch (err) {
      hookPayload = null;
    }
    var hookJson = hookPayload ? JSON.stringify(hookPayload) : "";
    var hookOk = Boolean(hookPayload) &&
      hookPayload.experimental === true &&
      hookPayload.delivery === "local-preview-only" &&
      hookPayload.summary.budgetCents === state.finance.monthlyBudgetCents &&
      Array.isArray(hookPayload.digest) && hookPayload.digest.length >= 2 &&
      hookJson.indexOf("http") < 0;
    push(
      "Webhook 实验载荷",
      hookOk,
      hookOk
        ? "标记 experimental · local-preview-only，摘要 " + hookPayload.digest.length + " 条；载荷不含外部地址，仅本地预览"
        : "Webhook 载荷异常"
    );

    // S6.2：冲突策略（本地较新 / 远端较新 / 时间非法 / 同内容迁移 / 待同步写入）
    var policyOk = false;
    var policyDetail = "冲突策略不可用";
    try {
      var localNew = clone();
      localNew.updatedAt = "2026-12-23T10:00:00.000Z";
      var remoteOlder = clone();
      remoteOlder.updatedAt = "2026-12-23T09:00:00.000Z";
      remoteOlder.finance.monthlyBudgetCents = localNew.finance.monthlyBudgetCents + 12300;
      var dLocalNewer = CM.sync.decideConflict(localNew, {
        state: remoteOlder, updatedAt: remoteOlder.updatedAt, schemaVersion: CM.storage.SCHEMA_VERSION
      });

      var remoteSameNewer = clone();
      remoteSameNewer.updatedAt = "2026-12-23T11:00:00.000Z";
      var dRemoteSame = CM.sync.decideConflict(localNew, {
        state: remoteSameNewer, updatedAt: remoteSameNewer.updatedAt, schemaVersion: CM.storage.SCHEMA_VERSION
      });

      var remoteDiffNewer = clone();
      remoteDiffNewer.updatedAt = "2026-12-23T12:00:00.000Z";
      remoteDiffNewer.finance.monthlyBudgetCents = localNew.finance.monthlyBudgetCents + 12300;
      var dRemoteDiff = CM.sync.decideConflict(localNew, {
        state: remoteDiffNewer, updatedAt: remoteDiffNewer.updatedAt, schemaVersion: CM.storage.SCHEMA_VERSION
      });

      var badLocal = clone();
      badLocal.updatedAt = "not-a-time";
      var dInvalid = CM.sync.decideConflict(badLocal, {
        state: remoteOlder, updatedAt: remoteOlder.updatedAt, schemaVersion: CM.storage.SCHEMA_VERSION
      });

      var remoteOldSchema = clone();
      remoteOldSchema.updatedAt = localNew.updatedAt;
      remoteOldSchema.schemaVersion = 5;
      var dMigrate = CM.sync.decideConflict(localNew, {
        state: remoteOldSchema, updatedAt: remoteOldSchema.updatedAt, schemaVersion: 5
      });

      var dPending = CM.sync.decideConflict(localNew, {
        state: remoteDiffNewer, updatedAt: remoteDiffNewer.updatedAt, schemaVersion: CM.storage.SCHEMA_VERSION
      }, { hasPendingLocalWrites: true });

      policyOk = dLocalNewer.action === "upload-local" && dLocalNewer.reason === "local-newer" &&
        dRemoteSame.action === "load-remote" && dRemoteSame.needsBackup === false &&
        dRemoteDiff.action === "load-remote" && dRemoteDiff.needsBackup === true &&
        dInvalid.action === "ask-user" && dInvalid.reason === "invalid-time" &&
        dMigrate.action === "load-remote" && dMigrate.migrateRemote === true &&
        dPending.action !== "in-sync" && dPending.reason === "pending-local-writes";
      policyDetail = "本地较新=" + dLocalNewer.action + " / 远端同内容=" + dRemoteSame.action +
        "（备份 " + (dRemoteSame.needsBackup ? "是" : "否") + "） / 远端不同内容备份=" +
        (dRemoteDiff.needsBackup ? "是" : "否") + " / 非法时间=" + dInvalid.action +
        " / 同内容迁移=" + (dMigrate.migrateRemote ? "是" : "否") + " / 待同步=" + dPending.action;
    } catch (err) {
      policyDetail = "冲突策略异常：" + err.message;
    }
    push("同步冲突策略", policyOk, policyDetail);

    // S6.2：覆盖前备份可写可读可恢复（读写后还原真实备份，避免影响用户存档）
    var backupOk = false;
    var backupDetail = "覆盖前备份不可用";
    var rawOverwrite = null;
    try {
      rawOverwrite = window.localStorage ? window.localStorage.getItem(CM.storage.OVERWRITE_KEY) : null;
      var wrote = CM.storage.backupOverwrite(clone(), "selfcheck-s6.2");
      var readBack = CM.storage.readOverwriteState ? CM.storage.readOverwriteState() : null;
      backupOk = Boolean(wrote.ok && readBack && readBack.state &&
        readBack.reason === "selfcheck-s6.2" &&
        readBack.state.finance.ledger.length === state.finance.ledger.length &&
        readBack.state.tasks.length === state.tasks.length);
      backupDetail = backupOk
        ? "备份写入/读取通过（账目 " + readBack.state.finance.ledger.length + " 笔、任务 " +
          readBack.state.tasks.length + " 项），可恢复到覆盖前存档"
        : "备份读取失败";
    } catch (err) {
      backupDetail = "覆盖前备份异常：" + err.message;
    } finally {
      try {
        if (!window.localStorage) {
          /* 内存模式无需还原 */
        } else if (rawOverwrite === null) {
          window.localStorage.removeItem(CM.storage.OVERWRITE_KEY);
        } else {
          window.localStorage.setItem(CM.storage.OVERWRITE_KEY, rawOverwrite);
        }
      } catch (err) {
        /* 还原失败不影响当前状态 */
      }
    }
    push("覆盖前备份可恢复", backupOk, backupDetail);

    // S6.2：失败状态分类与同步状态字段（400 不重试、5xx/超时可重试、无敏感信息）
    var failureOk = false;
    var failureDetail = "失败状态不可用";
    try {
      var cSchema = CM.sync.classifyError({ status: 400, message: "schemaVersion 非法（支持 1–6）" });
      var cServer = CM.sync.classifyError({ status: 503, message: "backend busy" });
      var cTimeout = CM.sync.classifyError({ name: "AbortError", message: "请求超时" });
      var sInfo = CM.sync.getInfo();
      var retryView = CM.render.syncErrorView({
        lastFailureKind: "retryable",
        lastError: "请求超时：本地后端无响应",
        nextRetryAt: ""
      }, "error");
      var schemaView = CM.render.syncErrorView({
        lastFailureKind: "schema",
        lastError: "后端版本或存档校验失败：请在 campusmate 目录重启 node server/index.js；重启前不会用旧远端覆盖本地。",
        serverSchemaVersion: CM.storage.SCHEMA_VERSION
      }, "schema-rejected");
      var authView = CM.render.syncErrorView({
        lastFailureKind: "fatal",
        lastError: "本地后端要求令牌：请在浏览器 localStorage 写入 " + CM.sync.TOKEN_KEY + " 后刷新"
      }, "error");
      function countText(text, needle) {
        return String(text || "").split(needle).length - 1;
      }
      var retryText = retryView ? retryView.title + retryView.reason + retryView.action : "";
      var schemaText = schemaView ? schemaView.title + schemaView.reason + schemaView.action : "";
      var authText = authView ? authView.title + authView.reason + authView.action : "";
      var copyOk = Boolean(retryView) && retryText.indexOf("重启") < 0 &&
        Boolean(schemaView) && countText(schemaText, "重启") === 1 &&
        countText(schemaText, "node server/index.js") === 1 &&
        Boolean(authView) && authText.indexOf("令牌") >= 0 && authText.indexOf("重启") < 0;
      failureOk = cSchema.kind === "schema" && cSchema.retryable === false &&
        cServer.kind === "retryable" && cServer.retryable === true &&
        cTimeout.kind === "retryable" && cTimeout.retryable === true &&
        ["idle", "saving", "saved", "error", "conflict", "schema-rejected"].indexOf(sInfo.status) >= 0 &&
        typeof sInfo.pendingWrite === "boolean" &&
        typeof sInfo.unflushed === "boolean" &&
        sInfo.lastError.indexOf("Bearer") < 0 &&
        sInfo.lastError.indexOf("http://") < 0 &&
        sInfo.lastError.indexOf("https://") < 0 &&
        copyOk;
      failureDetail = "400=" + cSchema.kind + "（不重试） / 5xx=" + cServer.kind +
        "（重试） / 超时=" + cTimeout.kind + " / 可重试文案无重启=" + (retryText.indexOf("重启") < 0) +
        " / schema 重启指引=" + countText(schemaText, "重启") + " 次 / 当前状态=" + sInfo.status +
        " / 待同步=" + (sInfo.pendingWrite ? "有" : "无");
    } catch (err) {
      failureDetail = "失败状态异常：" + err.message;
    }
    push("同步失败状态", failureOk, failureDetail);

    // S6.3：旧 wecom 推送选择安全回退飞书；下拉只保留飞书/QQ；账目与演示渠道不受影响
    var channelFallbackOk = false;
    var channelFallbackDetail = "推送渠道回退不可用";
    try {
      var pushKey = CM.sync.PUSH_CHANNEL_KEY;
      var rawPush = window.localStorage ? window.localStorage.getItem(pushKey) : null;
      var ledgerBefore = state.finance.ledger.length;
      var tasksBefore = state.tasks.length;
      var messengerChannelBefore = state.messenger.channel;
      if (window.localStorage) window.localStorage.setItem(pushKey, "wecom");
      var fallback = CM.sync.readPushChannel();
      var rewritten = window.localStorage ? window.localStorage.getItem(pushKey) : "feishu";
      var notifySelect = qs("notifyChannel");
      var optionValues = notifySelect
        ? Array.prototype.map.call(notifySelect.options, function (opt) { return opt.value; })
        : [];
      var optionText = notifySelect ? String(notifySelect.textContent || "") : "";
      var optionsOk = optionValues.length === 2 && optionValues[0] === "feishu" && optionValues[1] === "qq" &&
        optionText.indexOf("企业微信") < 0 && optionText.indexOf("飞书") >= 0 && optionText.indexOf("QQ") >= 0;
      channelFallbackOk = fallback === "feishu" && rewritten === "feishu" && optionsOk &&
        state.finance.ledger.length === ledgerBefore && state.tasks.length === tasksBefore &&
        state.messenger.channel === messengerChannelBefore;
      channelFallbackDetail = "wecom → " + fallback + "（存储改写=" + rewritten + "） / 下拉选项=" +
        optionValues.join("/") + " / 企业微信出现=" + (optionText.indexOf("企业微信") >= 0 ? "是" : "否") +
        " / 账目 " + state.finance.ledger.length + " 笔、任务 " + state.tasks.length + " 项未变";
      try {
        if (window.localStorage) {
          if (rawPush === null) window.localStorage.removeItem(pushKey);
          else window.localStorage.setItem(pushKey, rawPush);
        }
      } catch (err) {
        /* 还原失败不影响自检结果 */
      }
    } catch (err) {
      channelFallbackDetail = "推送渠道回退异常：" + err.message;
    }
    push("推送渠道回退与下拉", channelFallbackOk, channelFallbackDetail);

    // S6.3：QQ 未配置 / 受限说明 / mock 成功 / 凭证失效 / 频控 / 额度错误文案
    var notifyCopyOk = false;
    var notifyCopyDetail = "推送文案不可用";
    try {
      var qqMissingHint = CM.render.notifyHintText("qq", { available: true, capabilities: { feishu: true, qq: false } });
      var qqReadyHint = CM.render.notifyHintText("qq", { available: true, capabilities: { feishu: true, qq: true } });
      var feishuMissingHint = CM.render.notifyHintText("feishu", { available: true, capabilities: { feishu: false, qq: true } });
      var successText = notifySuccessMessage("qq", "test");
      var tokenFailure = notifyFailureMessage("qq", {
        data: { ok: false, error: "QQ 凭证或权限被拒绝（HTTP 401）：请检查 AppID/AppSecret 是否有效" }
      });
      var rateFailure = notifyFailureMessage("qq", {
        data: { ok: false, error: "QQ 平台限制发送频率（code=40054）：请稍后再试；本次不会自动重试" }
      });
      var quotaFailure = notifyFailureMessage("qq", {
        data: { ok: false, error: "QQ 主动消息被限制（code=304003）：可能是主动消息额度不足" }
      });
      var scopeNote = CM.render.WECHAT_CARD_NOTE;
      var failureTexts = [tokenFailure, rateFailure, quotaFailure];
      notifyCopyOk =
        qqMissingHint.indexOf("CAMPUSMATE_QQ_APP_ID") >= 0 &&
        qqMissingHint.indexOf("CAMPUSMATE_QQ_APP_SECRET") >= 0 &&
        qqMissingHint.indexOf("CAMPUSMATE_QQ_GROUP_OPENID") >= 0 &&
        qqMissingHint.indexOf("未配置") >= 0 &&
        qqReadyHint.indexOf("频控") >= 0 && qqReadyHint.indexOf("额度") >= 0 &&
        qqReadyHint.indexOf("飞书") >= 0 &&
        feishuMissingHint.indexOf("CAMPUSMATE_FEISHU_WEBHOOK") >= 0 &&
        successText.indexOf("测试消息已发送") >= 0 && successText.indexOf("QQ") >= 0 &&
        tokenFailure.indexOf("凭证") >= 0 && tokenFailure.indexOf("本地账目未受影响") >= 0 &&
        rateFailure.indexOf("频率") >= 0 && rateFailure.indexOf("本地账目未受影响") >= 0 &&
        quotaFailure.indexOf("额度") >= 0 && quotaFailure.indexOf("本地账目未受影响") >= 0 &&
        failureTexts.every(function (text) { return text.indexOf("重启") < 0; }) &&
        scopeNote.indexOf("实验") >= 0 && scopeNote.indexOf("企业微信") >= 0 &&
        scopeNote.indexOf("iLink") >= 0 && scopeNote.indexOf("context_token") >= 0;
      notifyCopyDetail = "QQ 未配置变量=" + (qqMissingHint.indexOf("CAMPUSMATE_QQ_APP_ID") >= 0) +
        " / 受限说明=" + (qqReadyHint.indexOf("频控") >= 0 && qqReadyHint.indexOf("额度") >= 0) +
        " / mock 成功=" + successText +
        " / 凭证错误=" + (tokenFailure.indexOf("本地账目未受影响") >= 0) +
        " / 频控错误=" + (rateFailure.indexOf("频率") >= 0) +
        " / 额度错误=" + (quotaFailure.indexOf("额度") >= 0) +
        " / 无重启提示=" + failureTexts.every(function (text) { return text.indexOf("重启") < 0; }) +
        " / 微信实验边界=" + (scopeNote.indexOf("iLink") >= 0);
    } catch (err) {
      notifyCopyDetail = "推送文案异常：" + err.message;
    }
    push("QQ 配置与平台错误文案", notifyCopyOk, notifyCopyDetail);

    // S6.4：微信双向网关卡片、阶段文案与实验性边界
    var wechatUiOk = false;
    var wechatUiDetail = "微信网关卡片不可用";
    try {
      var wechatCard = qs("wechatGatewayCard");
      var wechatHintNode = qs("wechatHint");
      var wechatResultNode = qs("wechatResult");
      var wechatButtons = wechatCard ? wechatCard.querySelectorAll("button").length : 0;
      var phaseOk =
        CM.render.wechatPhaseLabel("disabled") === "未启用" &&
        CM.render.wechatPhaseLabel("waiting-qr") === "等待扫码" &&
        CM.render.wechatPhaseLabel("scaned") === "已扫码" &&
        CM.render.wechatPhaseLabel("need-verify") === "需验证" &&
        CM.render.wechatPhaseLabel("confirmed") === "已确认" &&
        CM.render.wechatPhaseLabel("expired") === "已过期" &&
        CM.render.wechatPhaseLabel("polling") === "长轮询中" &&
        CM.render.wechatPhaseLabel("session-expired") === "会话失效" &&
        CM.render.wechatPhaseLabel("network-error") === "网络错误";
      var offlineHint = CM.render.wechatHintText({ available: false });
      var noCredHint = CM.render.wechatHintText({ available: true, enabled: true, configured: false });
      var expiredHint = CM.render.wechatHintText({ available: true, enabled: true, configured: true, phase: "session-expired" });
      var disabledHint = CM.render.wechatHintText({ available: true, enabled: false });
      var uiSnapshot = CM.sync.getWechatUi();
      wechatUiOk = Boolean(wechatCard) && Boolean(wechatHintNode) && Boolean(wechatResultNode) &&
        wechatButtons >= 6 && phaseOk &&
        offlineHint.indexOf("本地后端未连接") >= 0 &&
        noCredHint.indexOf("扫码登录") >= 0 &&
        expiredHint.indexOf("会话已失效") >= 0 &&
        disabledHint.indexOf("CAMPUSMATE_WECHAT_ILINK_ENABLED") >= 0 &&
        CM.render.WECHAT_CARD_NOTE.indexOf("仅在本机") >= 0 &&
        CM.render.WECHAT_CARD_NOTE.indexOf("企业微信") >= 0 &&
        CM.render.WECHAT_CARD_NOTE.indexOf("context_token") >= 0 &&
        Boolean(uiSnapshot) && typeof uiSnapshot.phase === "string";
      wechatUiDetail = "卡片=" + Boolean(wechatCard) + " / 按钮=" + wechatButtons +
        " / 阶段文案=" + phaseOk + " / 未启用提示=" + (disabledHint.indexOf("CAMPUSMATE_WECHAT_ILINK_ENABLED") >= 0) +
        " / 未登录提示=" + (noCredHint.indexOf("扫码登录") >= 0) +
        " / 会话失效提示=" + (expiredHint.indexOf("会话已失效") >= 0) +
        " / 当前阶段=" + (uiSnapshot && uiSnapshot.phase);
    } catch (err) {
      wechatUiDetail = "微信网关卡片异常：" + err.message;
    }
    push("微信网关卡片与状态文案", wechatUiOk, wechatUiDetail);

    // S6.4：网关状态不落主存档、不含 botToken / context_token / 原始用户 ID
    var wechatSafeOk = false;
    var wechatSafeDetail = "微信网关脱敏检查不可用";
    try {
      var wechatSnapshot = CM.sync.getWechatUi();
      var forbiddenKeys = ["botToken", "contextToken", "userId", "ilinkBotId", "accessToken", "qrcode"];
      var leakedKeys = forbiddenKeys.filter(function (key) {
        return Object.prototype.hasOwnProperty.call(wechatSnapshot, key);
      });
      var localWechatKeys = [];
      if (window.localStorage && typeof window.localStorage.key === "function") {
        for (var li = 0; li < window.localStorage.length; li += 1) {
          var keyName = window.localStorage.key(li);
          if (keyName && /wechat|bot_?token|context_token/i.test(keyName)) localWechatKeys.push(keyName);
        }
      }
      var maskedLabel = CM.render.wechatSessionLabel({ displayId: "微信用户 · abc123" });
      var rawLabel = CM.render.wechatSessionLabel({ userId: "raw-user-id-123456" });
      wechatSafeOk = leakedKeys.length === 0 && localWechatKeys.length === 0 &&
        maskedLabel === "微信用户 · abc123" && rawLabel === "微信用户" &&
        typeof CM.sync.wechatPairCode === "function" && typeof CM.sync.wechatUnpair === "function" &&
        wechatSnapshot.sessions.length === 0;
      wechatSafeDetail = "敏感字段=" + (leakedKeys.join("/") || "无") +
        " / localStorage 微信键=" + localWechatKeys.length +
        " / 会话脱敏=" + (rawLabel === "微信用户") +
        " / 解绑接口=" + (typeof CM.sync.wechatUnpair === "function");
    } catch (err) {
      wechatSafeDetail = "微信网关脱敏异常：" + err.message;
    }
    push("微信网关脱敏与本地存储", wechatSafeOk, wechatSafeDetail);

    // S6.5：乐观锁 revision、409 分类、冲突横幅与补存备份
    var lockOk = false;
    var lockDetail = "乐观锁状态不可用";
    try {
      var cConflict = CM.sync.classifyError({ status: 409, message: "服务端存档已被更新" });
      var lockInfo = CM.sync.getInfo();
      var hasConflictApi = typeof CM.sync.getConflict === "function" &&
        typeof CM.sync.forceOverwrite === "function" &&
        typeof CM.sync.acceptRemote === "function" &&
        typeof CM.sync.refreshRemote === "function";
      var conflictViewIsSeparate = CM.render.syncErrorView({ lastFailureKind: "conflict", lastError: "服务端存档已被更新" }, "conflict") === null;
      lockOk = cConflict.kind === "conflict" && cConflict.retryable === false &&
        hasConflictApi && conflictViewIsSeparate &&
        typeof lockInfo.remoteRevision === "number" &&
        typeof lockInfo.revisionKnown === "boolean" &&
        CM.sync.getConflict() === null &&
        typeof CM.sync.UNFLUSHED_KEY === "string" && CM.sync.UNFLUSHED_KEY.length > 0;
      lockDetail = "409=" + cConflict.kind + "（不重试） / revision=" + lockInfo.remoteRevision +
        "（已知=" + lockInfo.revisionKnown + "） / 冲突 API=" + (hasConflictApi ? "有" : "无") +
        " / 冲突横幅独立=" + conflictViewIsSeparate +
        " / 未保存快照键=" + CM.sync.UNFLUSHED_KEY;
    } catch (err) {
      lockDetail = "乐观锁自检异常：" + err.message;
    }
    push("乐观锁与冲突处理", lockOk, lockDetail);

    // S6.6：微信受限模型问答的能力边界必须诚实标注
    var wechatAiOk = false;
    var wechatAiDetail = "微信问答说明不可用";
    try {
      var wechatNote = String(CM.render.WECHAT_CARD_NOTE || "");
      var wechatUiNow = CM.sync.getWechatUi();
      var noAiSecrets = ["botToken", "contextToken", "userId", "apiKey", "accessToken", "chatHistory", "messages"]
        .every(function (key) { return !Object.prototype.hasOwnProperty.call(wechatUiNow, key); });
      wechatAiOk = wechatNote.indexOf("大模型") >= 0 && wechatNote.indexOf("草稿") >= 0 &&
        wechatNote.indexOf("context_token") >= 0 && wechatNote.indexOf("删除") >= 0 &&
        wechatNote.indexOf("确认 编号") >= 0 && noAiSecrets;
      wechatAiDetail = "说明含大模型=" + (wechatNote.indexOf("大模型") >= 0) +
        " / 只出草稿=" + (wechatNote.indexOf("草稿") >= 0) +
        " / 禁止删除等写操作=" + (wechatNote.indexOf("删除") >= 0) +
        " / 展示态无模型密钥或聊天历史=" + noAiSecrets;
    } catch (err) {
      wechatAiDetail = "微信问答自检异常：" + err.message;
    }
    push("微信受限模型问答说明", wechatAiOk, wechatAiDetail);

    // S7.1：飞书定时推送卡片、共用简报纯函数与「本机调度 / 不补发 / 非 cron」说明
    var scheduleOk = false;
    var scheduleDetail = "定时推送卡片不可用";
    try {
      var scheduleCard = qs("notifyScheduleCard");
      var scheduleTimeNode = qs("scheduleTime");
      var scheduleHintNode = qs("scheduleHint");
      var scheduleHintCopy = String(scheduleHintNode ? scheduleHintNode.textContent : "");
      var briefSample = CM.render.briefLines ? CM.render.briefLines(state) : [];
      var briefJoined = briefSample.join("|");
      var briefShapeOk = Array.isArray(briefSample) && briefSample.length >= 4 &&
        briefJoined.indexOf("本月生活费剩余") >= 0 &&
        briefJoined.indexOf("今日支出") >= 0 &&
        briefJoined.indexOf("任务完成") >= 0 &&
        briefJoined.indexOf("本周学习") >= 0 &&
        /(3 天内暂无订阅扣费|临期扣费)/.test(briefJoined);
      var scheduleCopyOk = scheduleHintCopy.indexOf("本机 Node 后端执行") >= 0 &&
        scheduleHintCopy.indexOf("不会发送") >= 0 &&
        scheduleHintCopy.indexOf("不会自动补发") >= 0 &&
        scheduleHintCopy.indexOf("cron") >= 0;
      var scheduleCardOk = Boolean(scheduleCard) && Boolean(scheduleTimeNode) &&
        scheduleTimeNode.getAttribute("type") === "time" &&
        Boolean(qs("scheduleSaveBtn")) && Boolean(qs("scheduleRunBtn"));
      var scheduleUiNow = CM.sync.getNotifyScheduleUi();
      var scheduleApiOk = ["getNotifySchedule", "saveNotifySchedule", "runNotifySchedule"]
        .every(function (name) { return typeof CM.sync[name] === "function"; });
      scheduleOk = scheduleCardOk && scheduleCopyOk && briefShapeOk && scheduleApiOk &&
        typeof scheduleUiNow.enabled === "boolean" &&
        typeof scheduleUiNow.time === "string" &&
        typeof scheduleUiNow.feishuConfigured === "boolean";
      scheduleDetail = "卡片=" + scheduleCardOk + " / 时间输入=" +
        (scheduleTimeNode ? scheduleTimeNode.getAttribute("type") : "无") +
        " / 简报 " + briefSample.length + " 条（共用 briefLines）" +
        " / 本机调度说明=" + scheduleCopyOk +
        " / 定时接口=" + scheduleApiOk +
        " / 当前状态=" + (scheduleUiNow.enabled ? "已开启" : "已关闭") + " " + scheduleUiNow.time;
    } catch (err) {
      scheduleDetail = "定时推送自检异常：" + err.message;
    }
    push("飞书定时推送卡片与简报", scheduleOk, scheduleDetail);

    // S7.2：长列表滚动容器、订阅/任务/子步骤录入与删除入口、本月账目口径、NOW 双向跳转
    var listOk = false;
    var listDetail = "长列表与录入入口不可用";
    try {
      var scrollKeys = ["renewal", "pending", "ledger", "tasks", "diary", "rules"];
      var scrolled = scrollKeys.filter(function (key) {
        return Boolean(document.querySelector('[data-scroll-key="' + key + '"]'));
      });
      var monthScope = CM.render.derive(state);
      var monthItems = state.finance.ledger.filter(function (item) {
        return String(item.date || "").slice(0, 7) === monthScope.monthKey;
      });
      var scopeOk = monthScope.monthCount === monthItems.length &&
        monthScope.spent === monthItems.reduce(function (sum, item) { return sum + item.amountCents; }, 0);
      var formsOk = Boolean(qs("subForm")) && Boolean(qs("subName")) && Boolean(qs("subAmount")) &&
        Boolean(qs("subDate")) && Boolean(qs("subCycle")) && Boolean(qs("taskForm")) && Boolean(qs("taskTitle")) &&
        document.querySelectorAll(".step-add-form[data-step-task]").length === state.tasks.length;
      var delOk = document.querySelectorAll("[data-del-sub]").length +
        document.querySelectorAll("[data-del-task]").length > 0 &&
        document.querySelectorAll("[data-del-step]").length >= 0;
      var gotoTabs = Array.prototype.map.call(document.querySelectorAll("[data-goto-tab]"), function (node) {
        return node.getAttribute("data-goto-tab");
      });
      var gotoOk = gotoTabs.indexOf("status") >= 0 && gotoTabs.indexOf("diary") >= 0;
      var modelOk = typeof CM.model.addSubscription === "function" &&
        typeof CM.model.advanceChargeDate === "function" &&
        typeof CM.model.addTask === "function" && typeof CM.model.addStep === "function";
      listOk = scrolled.length === scrollKeys.length && scopeOk && formsOk && delOk && gotoOk && modelOk;
      listDetail = "滚动容器 " + scrolled.length + "/6 / 本月口径=" + (scopeOk ? "一致" : "不一致") +
        "（" + monthScope.monthCount + " 笔） / 录入表单=" + formsOk +
        " / 删除入口=" + delOk + " / NOW 跳转=" + gotoTabs.join(",") +
        " / 模型接口=" + modelOk;
    } catch (err) {
      listDetail = "长列表自检异常：" + err.message;
    }
    push("长列表与订阅任务录入", listOk, listDetail);

    // S7.3：自定义分类 / 补记日期与月份浏览 / 任务折叠 / 日记自定义心情 / NOW 星标与传令鸟诚实文案
    var s73Ok = false;
    var s73Detail = "能力不可用";
    try {
      var probe73 = clone();
      // 自检用副本：挑一个当前不存在的分类名，避免真实存档已有同名分类时误判失败。
      var probeName73 = "自检分类";
      for (var p73 = 1; p73 <= 9 && CM.model.listCategories(probe73).indexOf(probeName73) >= 0; p73++) {
        probeName73 = "自检分类" + p73;
      }
      var catAdd73 = CM.model.addCustomCategory(probe73, probeName73);
      var catDup73 = CM.model.addCustomCategory(probe73, "餐饮");
      var catLong73 = CM.model.addCustomCategory(probe73, "一二三四五六七八九");
      var catLedger73 = CM.model.addLedger(probe73, {
        note: "S7.3 自检", amountCents: 100, category: probeName73, date: seed.todayISO(-2)
      });
      var catBlocked73 = CM.model.removeCustomCategory(probe73, probeName73);
      var moodBad73 = CM.model.addDiaryEntry(probe73, { text: "S7.3 自检", mood: "超长心情文本" });
      var moodNew73 = CM.model.addDiaryEntry(probe73, { text: "S7.3 自检", mood: "乐", date: seed.todayISO(-2) });
      var model73Ok = catAdd73.ok && !catDup73.ok && !catLong73.ok && catLedger73.ok &&
        !catBlocked73.ok && !moodBad73.ok && moodNew73.ok &&
        CM.model.listCategories(probe73).indexOf(probeName73) >= 0;
      var ui73Ok = Boolean(document.querySelector("#manualDate")) &&
        Boolean(document.querySelector("#diaryDate")) &&
        Boolean(document.querySelector("datalist#moodOptions")) &&
        document.querySelectorAll("[data-ledger-month]").length >= 2 &&
        Boolean(document.querySelector("[data-task-collapse]")) &&
        Boolean(document.querySelector(".now-star")) &&
        Boolean(document.querySelector('[data-goto-tab="save"]'));
      var messengerNode = qs("panel-messenger");
      var messengerText = messengerNode ? String(messengerNode.textContent || "") : "";
      var copy73Ok = messengerText.indexOf("规矩备注与静默时段") >= 0 &&
        messengerText.indexOf("「可触发」当前只支持手动检查") >= 0 &&
        messengerText.indexOf("静默时段作用于本地早报与自动预警") >= 0 &&
        messengerText.indexOf("每日定时简报不读取该静默设置") >= 0;
      s73Ok = model73Ok && ui73Ok && copy73Ok;
      s73Detail = "自定义分类=" + model73Ok + " / 补记日期与月份条=" + ui73Ok +
        " / 传令鸟诚实文案=" + copy73Ok + " / NOW 星标=" + Boolean(document.querySelector(".now-star"));
    } catch (err) {
      s73Detail = "自检异常：" + err.message;
    }
    push("自定义分类与补记日期", s73Ok, s73Detail);

    // S8.1：集成配置中心（后端不可用时只要求显示降级提示）。
    var s81Ok = false;
    var s81Detail = "未找到集成配置卡片";
    try {
      var integrationCard = qs("integrationCard");
      var syncInfo81 = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
      if (integrationCard && (!syncInfo81 || !syncInfo81.available)) {
        var unavailableNode = qs("integrationUnavailable");
        var unavailableText = unavailableNode ? String(unavailableNode.textContent || "") : "";
        s81Ok = unavailableText.indexOf(CM.render.INTEGRATION_UNAVAILABLE_NOTE) >= 0;
        s81Detail = "本地后端不可用 → 显示 .env 写入降级提示";
      } else if (integrationCard) {
        var groups81 = document.querySelectorAll("[data-integration-group]").length;
        var entries81 = document.querySelectorAll("[data-integration-goto]").length;
        var secretOk81 = true;
        Array.prototype.forEach.call(document.querySelectorAll("[data-integration-secret='1']"), function (input) {
          if (String(input.value || "") !== "") secretOk81 = false;
        });
        s81Ok = groups81 === 4 && entries81 >= 4 && secretOk81 &&
          String(integrationCard.textContent || "").indexOf("集成配置") >= 0;
        s81Detail = "分组 " + groups81 + " / 上下文入口 " + entries81 + " / 密钥输入框不含真实值 " + secretOk81;
      }
    } catch (err) {
      s81Detail = "自检异常：" + err.message;
    }
    push("集成配置中心", s81Ok, s81Detail);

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

  /* ---------- S8.1 本机集成配置中心（只写 .env，不写入前端存档） ---------- */

  function loadIntegrationConfig() {
    if (!CM.sync || typeof CM.sync.loadIntegrationConfig !== "function") return;
    CM.sync.loadIntegrationConfig().then(function (res) {
      if (!res.ok && res.available) {
        CM.sync.setIntegrationNotice("", "读取集成配置失败：" + res.error, "error");
      }
      render();
    });
  }

  function showIntegrationNotice(group, text, tone) {
    var node = document.getElementById("integrationNotice-" + group);
    if (!node) return;
    node.textContent = text || "";
    node.hidden = !text;
    node.classList.toggle("is-ok", tone === "ok");
    node.classList.toggle("is-error", tone === "error");
  }

  function setIntegrationBusy(group, busy) {
    var form = document.querySelector('[data-integration-form="' + group + '"]');
    var btn = form ? form.querySelector('[data-integration-save="' + group + '"]') : null;
    if (!btn) return;
    btn.disabled = Boolean(busy);
    btn.textContent = busy ? "保存中…" : "保存本组配置";
  }

  // 只调整对应面板滚动，不调用 scrollIntoView，避免整页跳动。
  function jumpToIntegration(group) {
    setTab("save");
    render();
    var node = document.getElementById("integration-" + group);
    var panel = qs("panel-save");
    if (!node || !panel) return;
    var nodeBox = node.getBoundingClientRect();
    var panelBox = panel.getBoundingClientRect();
    panel.scrollTop += nodeBox.top - panelBox.top - 8;
    node.classList.add("is-highlight");
    window.setTimeout(function () {
      node.classList.remove("is-highlight");
    }, 2000);
  }

  function onIntegrationClear(group, field) {
    var ui = CM.sync && CM.sync.getIntegrationUi ? CM.sync.getIntegrationUi() : null;
    if (!ui) return;
    var list = (ui.clear && ui.clear[group]) || [];
    CM.sync.setIntegrationClear(group, field, list.indexOf(field) < 0);
    render();
  }

  // S8.1.1：密钥框重新输入新值时，只更新该字段的清除状态与提示，不整页渲染（避免密码框失焦）。
  function updateIntegrationClearUi(group, field) {
    var form = document.querySelector('[data-integration-form="' + group + '"]');
    if (!form) return;
    var btn = form.querySelector('[data-integration-clear-field="' + field + '"]');
    if (btn) {
      btn.textContent = "清除";
      btn.setAttribute("aria-pressed", "false");
      btn.classList.remove("is-cleared");
    }
    var hint = form.querySelector('[data-integration-hint-field="' + field + '"]');
    if (hint) {
      hint.textContent = "";
      hint.hidden = true;
    }
    var input = form.querySelector('[data-integration-field="' + field + '"]');
    if (!input) return;
    var hasFlags = {
      llm: { apiKey: "hasApiKey" },
      feishu: { webhook: "hasWebhook", secret: "hasSecret" },
      qq: { appSecret: "hasAppSecret" }
    };
    var data = CM.sync && CM.sync.integrationGroupData ? CM.sync.integrationGroupData(group) : null;
    var flag = hasFlags[group] && hasFlags[group][field];
    input.placeholder = data && flag && data[flag] ? "已配置，留空表示不修改" : "未配置";
  }

  function onIntegrationSave(group) {
    var ui = CM.sync && CM.sync.getIntegrationUi ? CM.sync.getIntegrationUi() : null;
    var form = document.querySelector('[data-integration-form="' + group + '"]');
    if (!ui || !ui.available) {
      toast("需启动本机 Node 服务后才能写入 .env");
      return;
    }
    if (!form) return;

    var values = {};
    var inputs = form.querySelectorAll("[data-integration-field]");
    Array.prototype.forEach.call(inputs, function (input) {
      var field = input.getAttribute("data-integration-field");
      if (!field || input.disabled) return;
      values[field] = input.type === "checkbox" ? input.checked : input.value;
    });
    var clear = ui.clear && Array.isArray(ui.clear[group]) ? ui.clear[group].slice() : [];

    CM.sync.setIntegrationNotice(group, "正在写入 campusmate/.env…", "");
    showIntegrationNotice(group, "正在写入 campusmate/.env…", "");
    setIntegrationBusy(group, true);
    CM.sync.saveIntegrationConfig(group, values, clear).then(function (res) {
      if (res.ok) {
        toast("集成配置已写入 .env，重启 Node 后生效");
        render();
        return;
      }
      var message = (res.data && res.data.error) || res.error || "保存失败";
      CM.sync.setIntegrationNotice(group, "保存失败：" + message, "error");
      // 失败时不整页重渲染，保留用户刚输入的非密钥字段。
      showIntegrationNotice(group, "保存失败：" + message, "error");
      setIntegrationBusy(group, false);
      toast("集成配置保存失败");
    });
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
        handleNlSubmit(value);
      });
    }

    var keyA = qs("keyA");
    var keyB = qs("keyB");
    var keyY = qs("keyY");
    if (keyA) keyA.addEventListener("click", function () { quickExpense("A", keyA); });
    if (keyB) keyB.addEventListener("click", function () { quickExpense("B", keyB); });
    if (keyY) keyY.addEventListener("click", function () { quickStudy(keyY); });

    var undoBtn = qs("undoBtn");
    if (undoBtn) undoBtn.addEventListener("click", applyUndo);

    var statusPanel = qs("panel-status");
    if (statusPanel) {
      statusPanel.addEventListener("click", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;

        var addBtn = target.closest("[data-pending-add]");
        if (addBtn) {
          event.preventDefault();
          askPendingAdd(addBtn.getAttribute("data-pending-add"));
          return;
        }

        var confirmBtn = target.closest("[data-pending-confirm]");
        if (confirmBtn) {
          event.preventDefault();
          onPendingConfirm(confirmBtn.getAttribute("data-pending-confirm"));
          return;
        }

        var dismissBtn = target.closest("[data-pending-dismiss]");
        if (dismissBtn) {
          event.preventDefault();
          onPendingDismiss(dismissBtn.getAttribute("data-pending-dismiss"));
          return;
        }

        var delSubBtn = target.closest("[data-del-sub]");
        if (delSubBtn) {
          event.preventDefault();
          onSubDelete(delSubBtn.getAttribute("data-del-sub"));
          return;
        }

        var gotoBtn = target.closest("[data-goto-tab]");
        if (gotoBtn) {
          event.preventDefault();
          setTab(gotoBtn.getAttribute("data-goto-tab"));
          return;
        }

        if (target.closest("#pendingSyncBtn")) {
          event.preventDefault();
          askPendingSync();
        }
      });

      statusPanel.addEventListener("submit", function (event) {
        if (event.target && event.target.id === "subForm") onSubAdd(event);
        if (event.target && event.target.id === "budgetForm") {
          event.preventDefault();
          onBudgetSave(event.target);
        }
      });
    }

    var questsPanel = qs("panel-quests");
    if (questsPanel) {
      questsPanel.addEventListener("submit", function (event) {
        var form = event.target;
        if (!form) return;
        if (form.id === "manualForm") {
          onManualSubmit(event);
          return;
        }
        if (form.id === "taskForm") {
          onTaskAdd(event);
          return;
        }
        if (form.id === "catForm") {
          onCatAdd(event);
          return;
        }
        if (form.classList && form.classList.contains("step-add-form")) {
          onStepAdd(event);
        }
      });

      questsPanel.addEventListener("change", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;
        var taskToggle = target.closest("[data-task-toggle]");
        if (taskToggle) {
          onTaskToggle(taskToggle.getAttribute("data-task-toggle"), taskToggle.checked);
          return;
        }
        var stepToggle = target.closest("[data-step-toggle]");
        if (stepToggle) {
          onStepToggle(stepToggle.getAttribute("data-step-task"), stepToggle.getAttribute("data-step-toggle"), stepToggle.checked);
        }
      });

      questsPanel.addEventListener("click", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;

        var monthBtn = target.closest("[data-ledger-month]");
        if (monthBtn) {
          event.preventDefault();
          onLedgerMonth(monthBtn.getAttribute("data-ledger-month"));
          return;
        }

        var collapseBtn = target.closest("[data-task-collapse]");
        if (collapseBtn) {
          event.preventDefault();
          onTaskCollapse(collapseBtn.getAttribute("data-task-collapse"));
          return;
        }

        var delCatBtn = target.closest("[data-del-cat]");
        if (delCatBtn) {
          event.preventDefault();
          onCatDelete(delCatBtn.getAttribute("data-del-cat"));
          return;
        }

        var delBtn = target.closest("[data-del-ledger]");
        if (delBtn) {
          event.preventDefault();
          onDeleteLedger(delBtn.getAttribute("data-del-ledger"));
          return;
        }

        var splitBtn = target.closest("[data-split-task]");
        if (splitBtn) {
          event.preventDefault();
          onSplitTask(splitBtn.getAttribute("data-split-task"));
          return;
        }

        var delTaskBtn = target.closest("[data-del-task]");
        if (delTaskBtn) {
          event.preventDefault();
          onTaskDelete(delTaskBtn.getAttribute("data-del-task"));
          return;
        }

        var delStepBtn = target.closest("[data-del-step]");
        if (delStepBtn) {
          event.preventDefault();
          onStepDelete(delStepBtn.getAttribute("data-step-task"), delStepBtn.getAttribute("data-del-step"));
          return;
        }

        if (target.closest("#receiptParseBtn")) {
          event.preventDefault();
          onReceiptParse();
          return;
        }

        if (target.closest("#ocrBtn")) {
          event.preventDefault();
          onOcrStart();
        }
      });
    }

    var diaryPanel = qs("panel-diary");
    if (diaryPanel) {
      diaryPanel.addEventListener("submit", function (event) {
        if (!event.target) return;
        if (event.target.id === "diaryForm") {
          event.preventDefault();
          onDiarySubmit(event);
          return;
        }
        if (event.target.id === "moodForm") {
          event.preventDefault();
          onMoodAdd(event);
          return;
        }
        if (event.target.id === "chatForm") {
          event.preventDefault();
          var chatInput = qs("chatInput");
          submitChat(chatInput ? chatInput.value : "");
        }
      });

      diaryPanel.addEventListener("input", function (event) {
        if (event.target && event.target.id === "nowNoteInput") syncNowCount();
      });

      diaryPanel.addEventListener("click", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;

        if (target.closest("#nowSaveBtn")) {
          event.preventDefault();
          onNowSave();
          return;
        }

        var gotoBtn = target.closest("[data-goto-tab]");
        if (gotoBtn) {
          event.preventDefault();
          setTab(gotoBtn.getAttribute("data-goto-tab"));
          return;
        }

        var chip = target.closest("[data-chat-chip]");
        if (chip) {
          event.preventDefault();
          submitChat(chip.getAttribute("data-chat-chip"));
          return;
        }

        var moodDelBtn = target.closest("[data-del-mood]");
        if (moodDelBtn) {
          event.preventDefault();
          onMoodDelete(moodDelBtn.getAttribute("data-del-mood"));
          return;
        }

        var delBtn = target.closest("[data-del-entry]");
        if (delBtn) {
          event.preventDefault();
          onDiaryDelete(delBtn.getAttribute("data-del-entry"));
        }
      });
    }

    var messengerPanel = qs("panel-messenger");
    if (messengerPanel) {
      messengerPanel.addEventListener("submit", function (event) {
        if (event.target && event.target.id === "ruleForm") {
          event.preventDefault();
          onRuleAdd(event);
          return;
        }
        if (event.target && event.target.id === "dndForm") {
          event.preventDefault();
          onDndSave(event.target);
          return;
        }
        if (event.target && event.target.id === "patrolConfigForm") {
          event.preventDefault();
          onPatrolConfigSave(event.target);
        }
      });

      messengerPanel.addEventListener("change", function (event) {
        if (!event.target) return;
        if (event.target.id === "patrolEnabled") {
          onPatrolToggle(event.target.checked);
          return;
        }
        if (event.target.id === "scheduleEnabled") {
          onScheduleToggle(event.target.checked);
          return;
        }
        if (event.target.id === "scheduleTime") {
          onScheduleTime(event.target.value);
          return;
        }
        if (event.target.id !== "notifyChannel") return;
        if (CM.sync && CM.sync.setPushChannel) CM.sync.setPushChannel(event.target.value);
        render();
      });

      messengerPanel.addEventListener("click", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;

        // S7.3：传令鸟面板补上 data-goto-tab 页签跳转（去存档设置看分类规则）。
        var gotoIntegration = target.closest("[data-integration-goto]");
        if (gotoIntegration) {
          event.preventDefault();
          jumpToIntegration(gotoIntegration.getAttribute("data-integration-goto"));
          return;
        }

        var gotoBtn = target.closest("[data-goto-tab]");
        if (gotoBtn) {
          event.preventDefault();
          setTab(gotoBtn.getAttribute("data-goto-tab"));
          return;
        }

        var channelBtn = target.closest("[data-channel]");
        if (channelBtn) {
          event.preventDefault();
          onChannelSwitch(channelBtn.getAttribute("data-channel"));
          return;
        }

        if (target.closest("#briefingBtn")) {
          event.preventDefault();
          onBriefing();
          return;
        }

        var toggleBtn = target.closest("[data-rule-toggle]");
        if (toggleBtn) {
          event.preventDefault();
          onRuleToggle(toggleBtn.getAttribute("data-rule-toggle"), toggleBtn.getAttribute("data-rule-next") === "1");
          return;
        }

        var delBtn = target.closest("[data-del-rule]");
        if (delBtn) {
          event.preventDefault();
          onRuleDelete(delBtn.getAttribute("data-del-rule"));
          return;
        }

        var reparseBtn = target.closest("[data-rule-reparse]");
        if (reparseBtn) {
          event.preventDefault();
          onRuleReparse(reparseBtn.getAttribute("data-rule-reparse"));
          return;
        }

        if (target.closest("#alertCheckBtn")) {
          event.preventDefault();
          onAlertCheck();
          return;
        }

        if (target.closest("#alertResultsToggle")) {
          event.preventDefault();
          onAlertResultsToggle();
          return;
        }

        if (target.closest("#patrolHintDismiss")) {
          event.preventDefault();
          app.rules.patrolHint = "";
          render();
          return;
        }

        if (target.closest("#patrolRunBtn")) {
          event.preventDefault();
          onPatrolRunNow();
          return;
        }

        if (target.closest("#patrolResetBtn")) {
          event.preventDefault();
          onPatrolReset();
          return;
        }

        if (target.closest("#notifyTestBtn")) {
          event.preventDefault();
          onNotifyTest();
          return;
        }

        if (target.closest("#notifyBriefingBtn")) {
          event.preventDefault();
          onNotifyBriefing();
          return;
        }

        if (target.closest("#scheduleSaveBtn")) {
          event.preventDefault();
          onScheduleSave();
          return;
        }

        if (target.closest("#scheduleRunBtn")) {
          event.preventDefault();
          onScheduleRunNow();
          return;
        }

        if (target.closest("#scheduleResetBtn")) {
          event.preventDefault();
          onScheduleReset();
          return;
        }

        if (target.closest("#wechatPairCodeBtn")) {
          event.preventDefault();
          onWechatPairCode();
          return;
        }

        if (target.closest("#wechatQrStartBtn")) {
          event.preventDefault();
          onWechatQrStart();
          return;
        }

        if (target.closest("#wechatQrPollBtn")) {
          event.preventDefault();
          onWechatQrPoll();
          return;
        }

        if (target.closest("#wechatStartBtn")) {
          event.preventDefault();
          onWechatStart();
          return;
        }

        if (target.closest("#wechatStopBtn")) {
          event.preventDefault();
          onWechatStop();
          return;
        }

        if (target.closest("#wechatSessionsBtn")) {
          event.preventDefault();
          onWechatSessions();
          return;
        }

        var wechatUnpairBtn = target.closest("[data-wechat-unpair]");
        if (wechatUnpairBtn) {
          event.preventDefault();
          onWechatUnpair(wechatUnpairBtn.getAttribute("data-wechat-unpair"));
          return;
        }
      });
    }

    var savePanel = qs("panel-save");
    if (savePanel) {
      savePanel.addEventListener("click", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;

        if (target.closest("#selfCheckBtn")) {
          app.selfCheckResult = runSelfCheck();
          render();
          var nextBtn = qs("selfCheckBtn");
          if (nextBtn) nextBtn.focus();
          toast(app.selfCheckResult.ok ? "自检通过：全部检查 PASS" : "自检发现问题，请查看 FAIL 项");
          return;
        }

        var integrationClearBtn = target.closest("[data-integration-clear]");
        if (integrationClearBtn) {
          event.preventDefault();
          onIntegrationClear(integrationClearBtn.getAttribute("data-integration-clear"),
            integrationClearBtn.getAttribute("data-integration-clear-field"));
          return;
        }

        if (target.closest("#integrationReloadBtn")) {
          event.preventDefault();
          loadIntegrationConfig();
          toast("正在重新读取 campusmate/.env");
          return;
        }

        if (target.closest("#exportBtn")) {
          event.preventDefault();
          onExport();
          return;
        }

        if (target.closest("#downloadBtn")) {
          event.preventDefault();
          onDownload();
          return;
        }

        if (target.closest("#importBtn")) {
          event.preventDefault();
          onImport();
          return;
        }

        if (target.closest("#restoreScenarioBtn")) {
          event.preventDefault();
          onRestoreScenario();
          return;
        }

        if (target.closest("#exportMdBtn")) {
          event.preventDefault();
          onExportMarkdown();
          return;
        }

        if (target.closest("#exportSqlBtn")) {
          event.preventDefault();
          onExportSql();
          return;
        }

        if (target.closest("#webhookPreviewBtn")) {
          event.preventDefault();
          onWebhookPreview();
          return;
        }

        if (target.closest("#syncSaveBtn") || target.closest("#syncRetryBtn")) {
          event.preventDefault();
          onSyncSave();
          return;
        }

        if (target.closest("#syncConflictKeep")) {
          event.preventDefault();
          onConflictKeepLocal();
          return;
        }

        if (target.closest("#syncConflictLoad")) {
          event.preventDefault();
          onConflictLoadRemote();
          return;
        }

        if (target.closest("#syncConflictDownload")) {
          event.preventDefault();
          onConflictDownloadBackup();
          return;
        }

        if (target.closest("#syncConflictForce")) {
          event.preventDefault();
          onConflictForceOverwrite();
          return;
        }

        if (target.closest("#syncConflictLater")) {
          event.preventDefault();
          onConflictLater();
          return;
        }

        if (target.closest("#restoreOverwriteBtn")) {
          event.preventDefault();
          onRestoreOverwrite();
          return;
        }

        var learnedToggle = target.closest("[data-learned-toggle]");
        if (learnedToggle) {
          event.preventDefault();
          onLearnedToggle(learnedToggle.getAttribute("data-learned-toggle"), learnedToggle.getAttribute("data-learned-next") === "1");
          return;
        }

        var learnedDel = target.closest("[data-del-learned]");
        if (learnedDel) {
          event.preventDefault();
          onLearnedDelete(learnedDel.getAttribute("data-del-learned"));
        }
      });

      savePanel.addEventListener("input", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;
        var form = target.closest("[data-integration-form]");
        if (!form) return;
        var group = form.getAttribute("data-integration-form");
        var field = target.getAttribute("data-integration-field");
        if (!field) return;
        // 密钥只停留在输入框里，不进入前端内存草稿。
        if (target.getAttribute("data-integration-secret") === "1") {
          // S8.1.1：清除后又输入新值 → 取消 clear 标记；不整页 render，避免密码框失焦。
          if (String(target.value || "") === "") return;
          var ui = CM.sync && CM.sync.getIntegrationUi ? CM.sync.getIntegrationUi() : null;
          var clearList = ui && ui.clear && Array.isArray(ui.clear[group]) ? ui.clear[group] : [];
          if (clearList.indexOf(field) >= 0) {
            CM.sync.setIntegrationClear(group, field, false);
            updateIntegrationClearUi(group, field);
          }
          return;
        }
        if (target.type === "checkbox") return;
        CM.sync.setIntegrationDraft(group, field, target.value);
      });

      savePanel.addEventListener("submit", function (event) {
        var form = event.target;
        if (!form || !form.getAttribute) return;
        var group = form.getAttribute("data-integration-form");
        if (!group) return;
        event.preventDefault();
        onIntegrationSave(group);
      });

      savePanel.addEventListener("change", function (event) {
        if (event.target && event.target.id === "prefConfirm") onPrefChange(event.target.checked);
        if (event.target && event.target.id === "prefChatConfirm") onChatPrefChange(event.target.checked);
      });
    }

    var backdrop = qs("confirmBackdrop");
    if (backdrop) {
      backdrop.addEventListener("click", function (event) {
        if (event.target === backdrop) closeConfirm(null);
      });
    }
    var cancel = qs("confirmCancel");
    if (cancel) cancel.addEventListener("click", function () { closeConfirm(null); });
    var closeX = qs("confirmX");
    if (closeX) closeX.addEventListener("click", function () { closeConfirm(null); });
    var ok = qs("confirmOk");
    if (ok) ok.addEventListener("click", acceptConfirm);
  }

  /* ---------- S6.2 同步冲突与失败重试 ---------- */

  function stampText(value) {
    if (!value) return "时间未知";
    var ms = CM.sync.parseTimestamp ? CM.sync.parseTimestamp(value) : Date.parse(value);
    if (ms === null) return "时间无法解析";
    return new Date(ms).toLocaleString("zh-CN", { hour12: false });
  }

  function applyRemoteState(nextState, issues) {
    app.state = nextState;
    app.meta = {
      initialized: false,
      corrupted: false,
      repaired: Boolean(issues && issues.length),
      issues: issues || []
    };
    app.undo = null;
    app.selfCheckResult = null;
    CM.storage.save(app.state);
  }

  function syncConflictReason(conflict) {
    var decision = conflict && conflict.decision ? conflict.decision : {};
    if (decision.reason === "local-newer") {
      return "本地存档比后端新（本地 " + stampText(decision.localUpdatedAt) + " / 后端 " +
        stampText(decision.remoteUpdatedAt) + "），已保留本地，不会用旧远端覆盖。";
    }
    if (decision.reason === "invalid-time") {
      return "本地或后端的时间戳无法解析，无法自动判断新旧，请手动选择保留哪一份。";
    }
    if (decision.reason === "same-time-different-content") {
      return "本地与后端时间相同但业务内容不同，无法自动判断，请手动选择。";
    }
    if (decision.reason === "schema-mismatch-content") {
      return "本地（v" + decision.localSchemaVersion + "）与后端（v" + decision.remoteSchemaVersion +
        "）schema 不同且内容不一致，请手动选择。";
    }
    if (decision.reason === "pending-local-writes") {
      return "本地仍有未同步的写入，后端存档也更新，不能判定为已同步；请确认保留哪一份。";
    }
    return "检测到本地与后端存档不一致，请手动选择保留哪一份。";
  }

  function clearSyncConflict() {
    app.syncConflict = null;
    syncWarned = false;
  }

  function onConflictKeepLocal() {
    if (!app.syncConflict) return;
    var decision = app.syncConflict.decision || {};
    // S6.5：基于服务端最新 revision 强制上传，避免再次静默覆盖未知的新写入。
    CM.sync.forceOverwrite(app.state).then(function (res) {
      if (!res.ok) {
        if (res.conflict) {
          showSyncConflictFromLayer();
          toast("服务端又更新了：上传被安全拦截");
          showNlNote("服务端账本再次更新（revision " + res.revision + "），本次上传未执行，请重新选择。");
          return;
        }
        toast("上传失败：" + res.error);
        showNlNote("仍保留浏览器本地存档；" + res.error);
        render();
        return;
      }
      clearSyncConflict();
      toast("已保留本地并上传到后端");
      showNlNote("冲突已解决：以本地存档为准，已上传到 " + syncModeLabel() + "（revision " +
        (res.revision != null ? res.revision : "?") + "，" + (res.versions || 0) + " 个历史版本）。");
      render();
    });
    if (decision.reason) syncWarned = false;
  }

  function onConflictLoadRemote(options) {
    var opts = options || {};
    var conflict = app.syncConflict;
    if (!conflict || !conflict.state) return;
    var remoteState = conflict.state;
    var prompt = opts.skipConfirm
      ? Promise.resolve(true)
      : askConfirm({
          mandatory: true,
          title: "载入后端存档",
          body: "将用后端存档覆盖当前浏览器存档（后端时间 " + stampText((conflict.decision || {}).remoteUpdatedAt) +
            "）。覆盖前会先把当前存档备份到 " + CM.storage.OVERWRITE_KEY + "，可在存档页恢复。",
          okText: "载入后端存档"
        });
    prompt.then(function (ok) {
      if (!ok) {
        showNlNote("已取消：继续保留浏览器本地存档，冲突仍未解决。");
        return;
      }
      var backup = CM.storage.backupOverwrite(app.state, "remote-overwrite");
      // 接受服务端版本：清除 409 冲突标记并采用服务端 revision。
      if (CM.sync && typeof CM.sync.acceptRemote === "function") CM.sync.acceptRemote();
      applyRemoteState(remoteState, conflict.issues);
      clearSyncConflict();
      render();
      toast(backup.ok ? "已载入后端存档，旧存档已备份" : "已载入后端存档（备份仅存内存）");
      showNlNote("已载入后端存档；覆盖前备份" + (backup.ok ? "已保存到 " + CM.storage.OVERWRITE_KEY : "仅存于内存") + "。");
    });
  }

  // S6.5：先导出当前浏览器本地快照，再载入服务端版本。
  function onConflictDownloadBackup() {
    var conflict = app.syncConflict;
    if (!conflict) return;
    var backup = CM.storage.backupOverwrite(app.state, "conflict-local-backup");
    var payload = {
      reason: "conflict-local-backup",
      savedAt: nowIso(),
      serverRevision: conflict.revision != null ? conflict.revision : null,
      serverUpdatedAt: conflict.updatedAt || (conflict.decision || {}).remoteUpdatedAt || "",
      note: "本文件是冲突发生时的浏览器本地存档备份，可直接在存档页导入恢复。",
      state: app.state
    };
    downloadText(
      "campusmate-conflict-backup-" + todayIso() + ".json",
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8"
    );
    showNlNote("已下载本地存档备份" + (backup.ok ? "（同时写入 " + CM.storage.OVERWRITE_KEY + "）" : "") +
      "，接下来载入服务端最新账本。");
    onConflictLoadRemote({ skipConfirm: true });
  }

  function onConflictForceOverwrite() {
    var conflict = app.syncConflict;
    if (!conflict) return;
    askConfirm({
      mandatory: true,
      title: "仍用本页覆盖服务端",
      body: "服务端账本已被微信网关或其他写入更新（revision " +
        (conflict.revision != null ? conflict.revision : "未知") + "，时间 " + stampText(conflict.updatedAt) +
        "）。确认后会用当前浏览器存档覆盖服务端账本，微信刚记的账可能丢失。建议先「下载本地备份后刷新」。",
      okText: "确认覆盖服务端"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消覆盖：继续保留浏览器本地存档，冲突仍未解决。");
        return;
      }
      CM.sync.forceOverwrite(app.state).then(function (res) {
        if (!res.ok) {
          if (res.conflict) {
            app.syncConflict = syncConflictFromLayer() || app.syncConflict;
            render();
            toast("服务端又更新了：覆盖未执行");
            showNlNote("服务端账本再次更新（revision " + res.revision + "），为安全起见本次覆盖已取消，请重新选择。");
            return;
          }
          toast("覆盖失败：" + res.error);
          showNlNote("覆盖失败：" + res.error + "（浏览器本地存档仍保留）");
          render();
          return;
        }
        app.syncConflict = null;
        syncWarned = false;
        render();
        toast("已用本页存档覆盖服务端");
        showNlNote("已按你的确认覆盖服务端账本（revision " + (res.revision != null ? res.revision : "?") + "）。");
      });
    });
  }

  function onConflictLater() {
    if (!app.syncConflict) return;
    toast("冲突未解决：继续使用浏览器本地存档");
    showNlNote("冲突仍未解决：本地存档保持不变，自动保存已暂停。可稍后选择「保留服务端版本并刷新」「下载本地备份后刷新」或二次确认「仍用本页覆盖」。");
  }

  function onRestoreOverwrite() {
    var backup = CM.storage.readOverwriteState ? CM.storage.readOverwriteState() : null;
    if (!backup) {
      toast("暂无覆盖前备份");
      return;
    }
    askConfirm({
      mandatory: true,
      title: "恢复覆盖前存档",
      body: "将恢复 " + stampText(backup.savedAt) + " 的覆盖前备份（账目 " + backup.state.finance.ledger.length +
        " 笔、任务 " + backup.state.tasks.length + " 项）。当前存档会再次备份到 " + CM.storage.OVERWRITE_KEY + "。",
      okText: "确认恢复"
    }).then(function (ok) {
      if (!ok) return;
      var saved = CM.storage.backupOverwrite(app.state, "before-restore-overwrite");
      applyRemoteState(backup.state, backup.issues);
      render();
      toast(saved.ok ? "已恢复覆盖前备份" : "已恢复（当前存档备份仅存内存）");
    });
  }

  /*
   * S6.5：页面重新可见 / 窗口聚焦 / 微信网关状态刷新时拉取服务端最新状态。
   * - 没有未提交写入：直接载入服务端较新的账本（载入前备份本地）；
   * - 有 pending writes 或未解决冲突：进入冲突决策，绝不自动 PUT 覆盖。
   */
  function refreshFromServer() {
    if (!CM.sync || typeof CM.sync.refreshRemote !== "function") return;
    var info = CM.sync.getInfo();
    if (!info || !info.available || !info.supported) return;
    CM.sync.refreshRemote(app.state).then(function (res) {
      if (!res || !res.ok) return;
      if (res.action === "conflict") {
        if (res.conflict) {
          showSyncConflictFromLayer();
          return;
        }
        app.syncConflict = {
          kind: "conflict",
          conflict: true,
          state: res.state,
          revision: res.revision,
          updatedAt: res.updatedAt,
          issues: res.issues || [],
          decision: {
            reason: res.reason || "same-time-different-content",
            remoteUpdatedAt: res.remoteUpdatedAt || res.updatedAt || ""
          }
        };
        render();
        toast("后端存档与本页不一致，需要你手动选择");
        return;
      }
      if (res.action === "diverged") {
        if (!app.syncConflict) {
          app.syncConflict = {
            kind: "conflict",
            conflict: true,
            state: res.state,
            revision: res.revision,
            updatedAt: res.updatedAt,
            issues: res.issues || [],
            decision: {
              reason: "pending-local-writes",
              remoteUpdatedAt: res.remoteUpdatedAt || res.updatedAt || ""
            }
          };
          render();
          toast("本页仍有未提交写入，后端也已更新");
          showNlNote("检测到未提交的本地写入与后端新状态并存，自动保存已暂停，等待你选择保留哪一份。");
        }
        return;
      }
      if (res.action === "remote-newer") {
        CM.storage.backupOverwrite(app.state, "remote-overwrite");
        if (typeof CM.sync.acceptRemote === "function") CM.sync.acceptRemote();
        app.syncConflict = null;
        applyRemoteState(res.state, res.issues);
        render();
        toast("已拉取后端最新账本");
        showNlNote("页面重新可见/聚焦时已拉取服务端最新存档（revision " + res.revision + "）。");
        return;
      }
      if (res.action === "in-sync") render();
    }).catch(function (err) {
      if (window.console && window.console.warn) {
        window.console.warn("[CampusMate] refresh remote failed", err && err.message ? err.message : err);
      }
    });
  }

  function bindSyncLifecycle() {
    if (!CM.sync || typeof CM.sync.flushBeforeUnload !== "function") return;
    window.addEventListener("pagehide", function () {
      CM.sync.flushBeforeUnload();
    });
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") {
        CM.sync.flushBeforeUnload();
      } else {
        refreshFromServer();
      }
    });
    window.addEventListener("focus", function () {
      refreshFromServer();
    });
  }

  function initSync() {
    bindSyncLifecycle();
    if (!CM.sync || typeof CM.sync.init !== "function") return;
    CM.sync.init(app.state).then(function (result) {
      if (result.action === "remote-loaded" && result.state) {
        // 只在远端确实更新时载入；业务内容不同则先备份当前本地存档。
        if (result.needsBackup) CM.storage.backupOverwrite(app.state, "remote-overwrite");
        applyRemoteState(result.state, result.issues);
        app.syncConflict = null;
        render();
        var label = result.mode === "file" ? "JSON 文件" : "SQLite";
        toast("已从本地后端加载 " + label + " 存档");
        showNlNote("已载入本地后端存档（" + label + "）" + (result.needsBackup
          ? "；载入前已把浏览器旧存档备份到 " + CM.storage.OVERWRITE_KEY
          : "；与本地业务内容一致") + "。");
        if (result.migrateRemote) {
          CM.sync.saveRemote(app.state).then(function (res) {
            if (res.ok) showNlNote("已把后端存档迁移为当前 schema（v" + CM.storage.SCHEMA_VERSION + "）。");
          });
        }
        return;
      }
      if (result.action === "in-sync") {
        app.syncConflict = null;
        render();
        return;
      }
      if (result.action === "conflict") {
        var syncInfoNow = CM.sync.getInfo();
        app.syncConflict = {
          state: result.state,
          issues: result.issues || [],
          revision: syncInfoNow.remoteRevision,
          updatedAt: result.updatedAt || (result.decision && result.decision.remoteUpdatedAt) || "",
          decision: result.decision
        };
        render();
        toast(result.decision && result.decision.reason === "local-newer" ? "本地存档较新，已阻止远端覆盖" : "存在同步冲突，需手动选择");
        showNlNote(syncConflictReason(result) + "（本地存档未被修改）");
        return;
      }
      if (result.action === "uploaded") {
        app.syncConflict = null;
        render();
        showNlNote("已把当前浏览器存档初始化到本地后端，后续保存自动同步。");
        toast("本地后端已初始化同步");
        return;
      }
      if (result.action === "upload-failed") {
        render();
        showNlNote("本地后端可用但初始上传失败：" + result.error + "（继续使用浏览器本地存档）");
        return;
      }
      render();
      if (result.error && CM.sync.getInfo().supported) {
        showNlNote("本地模式：" + result.error);
      }
    }).catch(function (err) {
      // 同步层异常不应导致白屏：保留本地状态并提示。
      if (window.console && window.console.warn) {
        window.console.warn("[CampusMate] sync init failed", err);
      }
      render();
    }).then(function () {
      // S7.1：探测完成后拉取一次定时推送配置（失败只提示，不影响主流程）。
      loadNotifySchedule();
      loadAlertPatrol();
      // S8.1：拉取集成配置脱敏状态（配置本身只写服务端 .env）。
      loadIntegrationConfig();
    });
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
      window.console.info("[CampusMate] S6 ready · storage=" + CM.storage.KEY + " · schema=v" + CM.storage.SCHEMA_VERSION);
      window.console.info("[CampusMate] 运行 CM.debug.selfCheck() 可执行自检");
    }

    if (app.meta.corrupted) {
      toast("检测到损坏存档：已自动备份并回退默认数据");
    } else if (app.meta.repaired) {
      toast("存档结构已修复 " + app.meta.issues.length + " 项，页面已恢复");
    }

    initSync();
  }

  CM.debug = {
    selfCheck: runSelfCheck,
    render: render,
    followChatAndRender: function () {
      chatFollow = true;
      render();
    },
    getState: function () { return app.state; },
    getUndo: function () { return app.undo; },
    getSync: function () { return CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null; },
    getSummary: function () { return CM.render.derive(app.state).summary; },
    getInfo: function () {
      var info = CM.storage.getInfo();
      info.meta = app.meta;
      info.derived = CM.render.derive(app.state);
      info.undo = app.undo;
      info.sync = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
      return info;
    }
  };

  CM.app = app;

  init();
})();
