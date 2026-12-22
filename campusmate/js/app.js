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

  /* ---------- 统一确认与撤销管道（S3 沉淀 S2 模式） ---------- */

  // 非账务写入可按统一确认偏好跳过确认卡；账务写入与删除必须 mandatory。
  function askConfirm(options) {
    var opts = options || {};
    var prefs = app.state && app.state.preferences ? app.state.preferences : {};
    if (!opts.mandatory && prefs.confirmOptionalWrites === false) {
      return Promise.resolve(true);
    }
    return openConfirm(opts);
  }

  function commitWrite(config) {
    var cfg = config || {};
    if (cfg.undo && Array.isArray(cfg.undo.ops) && cfg.undo.ops.length) {
      setUndo(cfg.undo.label, cfg.undo.ops);
    }
    saveState();
    render();
    if (cfg.note) showNlNote(cfg.note);
    if (cfg.toast) toast(cfg.toast);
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

    askConfirm({
      mandatory: true,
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
    var text = textEl ? textEl.value : "";
    var mood = moodEl ? moodEl.value : "记";

    var probe = cloneState(app.state);
    var check = CM.model.addDiaryEntry(probe, { text: text, mood: mood, date: todayIso() });
    if (!check.ok) {
      toast(check.error);
      showNlNote("手动日记未写入：" + check.error);
      if (textEl) textEl.focus();
      return;
    }

    askConfirm({
      title: "写入手动日记",
      body: "心情「" + check.entry.mood + "」：" + check.entry.text + "（" + check.entry.text.length + " 字，仅存手动日记，不复制账目明细）",
      okText: "写入日记"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：手动日记没有写入。");
        return;
      }
      var result = CM.model.addDiaryEntry(app.state, { text: text, mood: mood, date: todayIso() });
      if (!result.ok) {
        toast("日记写入失败：" + result.error);
        return;
      }
      commitWrite({
        undo: { label: "手动日记 · " + result.entry.mood, ops: [{ kind: "diary-remove", id: result.entry.id }] },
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
      title: "新增长期规矩",
      body: "「" + check.rule.text + "」将加入长期规矩列表（默认启用）。",
      okText: "添加规矩"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：没有新增长期规矩。");
        return;
      }
      var result = CM.model.addRule(app.state, { text: text });
      if (!result.ok) {
        toast("新增失败：" + result.error);
        return;
      }
      commitWrite({
        undo: { label: "规矩 · 新增", ops: [{ kind: "rule-remove", id: result.rule.id }] },
        note: "长期规矩已新增并默认启用，可在下方撤销。",
        toast: "已新增长期规矩（可撤销）"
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

  function submitChat(text) {
    var value = typeof text === "string" ? text.trim() : "";
    if (!value) {
      toast("先输入问题，例如「还剩多少钱」");
      return;
    }

    var answer = CM.parser.answerLocal(value, chatFacts());
    if (!answer.ok) {
      toast(answer.error);
      showNlNote("本地问答：" + answer.error);
      return;
    }

    askConfirm({
      title: "写入对话记录",
      body: "「" + value + "」→ " + answer.reply + "（本地关键词规则，无网络；确认后追加到 chat.messages）",
      okText: "写入对话"
    }).then(function (ok) {
      if (!ok) {
        showNlNote("已取消：这句话没有写入对话。");
        return;
      }
      var result = CM.model.addChatExchange(app.state, { userText: value, botText: answer.reply });
      if (!result.ok) {
        toast("对话写入失败：" + result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "对话 · " + value.slice(0, 10),
          ops: [{ kind: "messages-remove", ids: [result.messages[0].id, result.messages[1].id] }]
        },
        note: "已写入 1 轮本地问答对话，可在下方撤销。",
        toast: "已写入 1 轮对话（可撤销）"
      });
      var input = qs("chatInput");
      if (input) input.value = "";
    });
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
      body: "「" + item.name + "」" + money(item.costCents) + " 将写入道具账本（来源「订阅扣费」），并从待确认列表移除；本月已花与 HP 同步刷新。",
      okText: "确认入账"
    }).then(function (ok) {
      if (!ok) return;
      var result = CM.model.confirmPending(app.state, id);
      if (!result.ok) {
        toast("入账失败：" + result.error);
        return;
      }
      commitWrite({
        undo: {
          label: "订阅入账 · " + result.entry.note,
          ops: [
            { kind: "ledger-remove", id: result.entry.id },
            { kind: "pending-restore", pending: result.pending, index: result.index }
          ]
        },
        note: "订阅「" + result.pending.name + "」" + money(result.entry.amountCents) + " 已入账，可在下方撤销。",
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

        if (target.closest("#pendingSyncBtn")) {
          event.preventDefault();
          askPendingSync();
        }
      });
    }

    var questsPanel = qs("panel-quests");    if (questsPanel) {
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

    var diaryPanel = qs("panel-diary");
    if (diaryPanel) {
      diaryPanel.addEventListener("submit", function (event) {
        if (!event.target) return;
        if (event.target.id === "diaryForm") {
          event.preventDefault();
          onDiarySubmit(event);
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

        var chip = target.closest("[data-chat-chip]");
        if (chip) {
          event.preventDefault();
          submitChat(chip.getAttribute("data-chat-chip"));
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
        }
      });

      messengerPanel.addEventListener("click", function (event) {
        var target = event.target;
        if (!target || !target.closest) return;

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
        }
      });

      savePanel.addEventListener("change", function (event) {
        if (event.target && event.target.id === "prefConfirm") onPrefChange(event.target.checked);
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
      window.console.info("[CampusMate] S5 ready · storage=" + CM.storage.KEY + " · schema=v" + CM.storage.SCHEMA_VERSION);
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
    getSummary: function () { return CM.render.derive(app.state).summary; },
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
