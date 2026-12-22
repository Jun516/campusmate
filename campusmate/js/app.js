(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var app = {
    state: null,
    meta: null,
    selfCheckResult: null,
    undo: null
  };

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

  function render() {
    CM.render.renderAll(app.state, { selfCheck: app.selfCheckResult });
    syncChrome();
    syncUndoBar();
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

    openConfirm({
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

  function expenseFieldsHtml(draft) {
    var options = seed.CATEGORIES.map(function (name) {
      return '<option value="' + CM.render.esc(name) + '"' + (name === draft.category ? " selected" : "") + ">" +
        CM.render.esc(name) + "</option>";
    }).join("");

    return '<div class="confirm-field"><label for="cfNote">事由</label>' +
        '<input type="text" class="px-input" id="cfNote" maxlength="40" value="' + CM.render.esc(draft.note) + '"></div>' +
      '<div class="confirm-field"><label for="cfAmount">金额（元）</label>' +
        '<input type="text" class="px-input" id="cfAmount" inputmode="decimal" value="' + (draft.amountCents / 100).toFixed(2) + '"></div>' +
      '<div class="confirm-field"><label for="cfCategory">分类</label>' +
        '<select class="px-select" id="cfCategory">' + options + "</select></div>" +
      '<div class="confirm-field"><label for="cfDate">日期</label>' +
        '<input type="date" class="px-input" id="cfDate" value="' + CM.render.esc(draft.date) + '"></div>' +
      '<p class="confirm-hint">来源：自然语言解析（本地规则，无网络）· 确认后写入道具账本。</p>';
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

  function handleNlSubmit(text) {
    var parsed = CM.parser.parseNl(text);

    if (parsed.kind === "unknown") {
      showNlNote("未写入：" + parsed.message);
      toast("没有识别到可记账内容，未写入");
      return;
    }

    if (parsed.kind === "study") {
      openConfirm({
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

    openConfirm({
      title: "确认这笔支出",
      body: "从「" + text + "」识别出一笔支出，可先修改事由、金额与分类，确认后才写入账本。",
      okText: "确认记账",
      fields: expenseFieldsHtml(parsed.draft),
      collect: collectExpenseFields
    }).then(function (value) {
      if (!value) {
        showNlNote("已取消：「" + text + "」没有写入账本。");
        return;
      }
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
      setUndo("自然语言 · " + result.entry.note + " " + money(result.entry.amountCents), [
        { kind: "ledger-remove", id: result.entry.id }
      ]);
      saveState();
      render();
      var input = qs("nlInput");
      if (input) input.value = "";
      showNlNote("已写入账本：" + result.entry.note + " " + money(result.entry.amountCents) +
        " · " + result.entry.category + "。可在下方撤销。");
      toast("已记一笔 " + money(result.entry.amountCents) + "（可撤销）");
    });
  }

  function onManualSubmit(event) {
    event.preventDefault();
    var noteEl = qs("manualNote");
    var amountEl = qs("manualAmount");
    var catEl = qs("manualCategory");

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

    var result = CM.model.addLedger(app.state, {
      note: note,
      amountCents: amount.cents,
      category: catEl ? catEl.value : "",
      date: todayIso(),
      source: "manual"
    });
    if (!result.ok) {
      toast("记账失败：" + result.error);
      return;
    }

    setUndo("手动 · " + result.entry.note + " " + money(result.entry.amountCents), [
      { kind: "ledger-remove", id: result.entry.id }
    ]);
    saveState();
    render();
    showNlNote("手动记账：" + result.entry.note + " " + money(result.entry.amountCents) + " 已写入道具账本。");
    toast("已记一笔 " + money(result.entry.amountCents) + "（可撤销）");
  }

  function onDeleteLedger(id) {
    var entry = null;
    app.state.finance.ledger.forEach(function (item) {
      if (item.id === id) entry = item;
    });
    if (!entry) return;

    openConfirm({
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

  function onReceiptParse() {
    var input = qs("receiptInput");
    var parsed = CM.parser.parseReceipt(input ? input.value : "");

    if (!parsed.ok) {
      showNlNote("小票模拟识别失败：" + parsed.error);
      toast(parsed.error);
      return;
    }

    var rows = parsed.items.map(function (item) {
      return '<div class="confirm-list-row">' +
        '<span class="confirm-list-note">' + CM.render.esc(item.note) + '<br><span class="confirm-hint">' + CM.render.esc(item.category) + "</span></span>" +
        '<span class="confirm-list-amt">' + CM.render.esc(money(item.amountCents)) + "</span></div>";
    }).concat(parsed.rejected.map(function (line) {
      return '<div class="confirm-list-row is-reject">' +
        '<span class="confirm-list-note">未识别：' + CM.render.esc(line) + "</span>" +
        '<span class="confirm-list-amt">—</span></div>';
    })).join("");

    openConfirm({
      title: "小票模拟识别确认",
      body: "共识别 " + parsed.items.length + " 笔，合计 " + money(parsed.totalCents) +
        (parsed.rejected.length ? "；" + parsed.rejected.length + " 行未识别（不会写入）" : "") + "。",
      okText: "确认写入",
      fields: '<div class="confirm-list">' + rows + "</div>" +
        '<p class="confirm-hint">模拟识别：纯本地文本解析，不是真实 OCR，也不会访问网络。</p>'
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：小票模拟识别结果没有写入账本。");
        return;
      }
      var ids = [];
      var total = 0;
      parsed.items.forEach(function (item) {
        var result = CM.model.addLedger(app.state, {
          note: item.note,
          amountCents: item.amountCents,
          category: item.category,
          date: todayIso(),
          source: "receipt"
        });
        if (result.ok) {
          ids.push(result.entry.id);
          total += result.entry.amountCents;
        }
      });

      if (!ids.length) {
        toast("小票写入失败：全部条目被拒绝");
        return;
      }

      setUndo("小票模拟 · " + ids.length + " 笔 " + money(total), ids.map(function (id) {
        return { kind: "ledger-remove", id: id };
      }));
      saveState();
      render();
      var box = qs("receiptInput");
      if (box) box.value = "";
      showNlNote("模拟识别已写入 " + ids.length + " 笔，合计 " + money(total) + "。可在下方撤销。");
      toast("模拟识别：已写入 " + ids.length + " 笔");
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
    render();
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
    render();
    toast("已拆解 " + result.added + " 个子任务（每个 +" + seed.SUBSTEP_XP + "XP）");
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
    state.finance.ledger.forEach(function (item) {
      if (seed.CATEGORIES.indexOf(item.category) < 0) refIssues.push("账目分类非法：" + item.id);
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

    var questsPanel = qs("panel-quests");
    if (questsPanel) {
      questsPanel.addEventListener("submit", function (event) {
        if (event.target && event.target.id === "manualForm") onManualSubmit(event);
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

        if (target.closest("#receiptParseBtn")) {
          event.preventDefault();
          onReceiptParse();
        }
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

  function init() {
    var loaded = CM.storage.load();
    app.state = loaded.state;
    app.meta = loaded.meta;

    document.body.setAttribute("data-skin", app.state.settings.skin);
    bindEvents();
    setTab(app.state.settings.activeTab, { silent: true });
    render();

    if (window.console && window.console.info) {
      window.console.info("[CampusMate] S2 ready · storage=" + CM.storage.KEY + " · schema=v" + CM.storage.SCHEMA_VERSION);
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
    getUndo: function () { return app.undo; },
    getInfo: function () {
      var info = CM.storage.getInfo();
      info.meta = app.meta;
      info.derived = CM.render.derive(app.state);
      info.undo = app.undo;
      return info;
    }
  };

  CM.app = app;

  init();
})();
