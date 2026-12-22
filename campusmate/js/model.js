(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var MAX_AMOUNT_CENTS = 100000000;
  var MAX_STUDY_HOURS = 12;
  var MAX_NOTE_LEN = 40;
  var PREFERENCE_KEYS = ["confirmOptionalWrites"];

  var SPLIT_RULES = [
    { name: "复习拆解", test: /期末|复习|考试|考点|Boss/i, steps: ["列出本章核心考点", "手写一份知识框架", "做两道典型例题", "整理错因与易混点"] },
    { name: "作业拆解", test: /题|作业|练习|真题/, steps: ["拆成两个 25 分钟小段", "先做有把握的题", "标记卡住的题", "回看错因并记一条笔记"] },
    { name: "阅读拆解", test: /阅读|英语|作文|听力|单词|六级/, steps: ["限时 25 分钟完成一篇", "圈出生词与长难句", "对照解析复盘两处错因", "复述文章主旨"] },
    { name: "报告拆解", test: /报告|实验|论文|PPT/i, steps: ["列提纲与小标题", "补齐数据与图表", "写结论与限制", "检查格式与引用"] },
    { name: "笔记拆解", test: /笔记|整理|总结/, steps: ["按主题分成三组", "补上缺失的例子", "标出三个必记结论"] }
  ];
  var DEFAULT_STEPS = ["拆成 25 分钟小段", "完成第一小段", "休息 5 分钟", "完成剩余部分"];

  var idSeq = 0;

  function makeId(prefix) {
    idSeq += 1;
    return prefix + "_" + Date.now().toString(36) + idSeq.toString(36);
  }

  function fail(error) {
    return { ok: false, error: error };
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function isIsoDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    return !Number.isNaN(new Date(value + "T12:00:00").getTime());
  }

  function findTask(state, taskId) {
    var tasks = state && Array.isArray(state.tasks) ? state.tasks : [];
    for (var i = 0; i < tasks.length; i++) {
      if (tasks[i].id === taskId) return tasks[i];
    }
    return null;
  }

  function findDiaryEntry(state, entryId) {
    var entries = state && state.diary && Array.isArray(state.diary.entries) ? state.diary.entries : [];
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].id === entryId) return entries[i];
    }
    return null;
  }

  function findRule(state, ruleId) {
    var rules = state && state.messenger && Array.isArray(state.messenger.rules) ? state.messenger.rules : [];
    for (var i = 0; i < rules.length; i++) {
      if (rules[i].id === ruleId) return rules[i];
    }
    return null;
  }

  function addLedger(state, draft) {
    if (!state || !state.finance || !Array.isArray(state.finance.ledger)) return fail("账本不可用");
    var input = draft || {};
    var note = typeof input.note === "string" ? input.note.trim() : "";
    if (!note) return fail("事由不能为空");
    if (note.length > MAX_NOTE_LEN) note = note.slice(0, MAX_NOTE_LEN);

    var amount = Number(input.amountCents);
    if (!Number.isFinite(amount) || !Number.isInteger(amount)) return fail("金额必须是最小单位「分」的整数");
    if (amount <= 0) return fail("金额必须大于 0");
    if (amount > MAX_AMOUNT_CENTS) return fail("金额超过上限 ¥1,000,000");

    var category = seed.CATEGORIES.indexOf(input.category) >= 0 ? input.category : "订阅其他";
    var date = isIsoDate(input.date) ? input.date : seed.todayISO(0);
    var source = seed.SOURCES[input.source] ? input.source : "manual";

    var entry = {
      id: input.id || makeId("l"),
      note: note,
      amountCents: amount,
      category: category,
      date: date,
      source: source
    };
    state.finance.ledger.push(entry);
    return { ok: true, entry: entry };
  }

  function removeLedger(state, id) {
    if (!state || !state.finance || !Array.isArray(state.finance.ledger)) return fail("账本不可用");
    var list = state.finance.ledger;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var entry = list[i];
        list.splice(i, 1);
        return { ok: true, entry: entry, index: i };
      }
    }
    return fail("未找到该账目");
  }

  function restoreLedger(state, entry, index) {
    if (!entry || typeof entry !== "object") return fail("没有可恢复的账目");
    var list = state.finance.ledger;
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    list.splice(at, 0, entry);
    return { ok: true };
  }

  function setTaskDone(state, taskId, done) {
    var task = findTask(state, taskId);
    if (!task) return fail("未找到该任务");
    var next = Boolean(done);
    if (task.done === next) return { ok: true, xpAwarded: 0, unchanged: true };
    task.done = next;

    var xp = 0;
    if (next && !task.xpGranted) {
      task.xpGranted = true;
      state.pet.xp = Math.max(0, Number(state.pet.xp) || 0) + task.xp;
      xp = task.xp;
    }
    return { ok: true, xpAwarded: xp };
  }

  function setStepDone(state, taskId, stepId, done) {
    var task = findTask(state, taskId);
    if (!task) return fail("未找到该任务");
    var steps = Array.isArray(task.substeps) ? task.substeps : [];
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].id !== stepId) continue;
      var step = steps[i];
      var next = Boolean(done);
      if (step.done === next) return { ok: true, xpAwarded: 0, unchanged: true };
      step.done = next;
      var xp = 0;
      if (next && !step.xpGranted) {
        step.xpGranted = true;
        state.pet.xp = Math.max(0, Number(state.pet.xp) || 0) + step.xp;
        xp = step.xp;
      }
      return { ok: true, xpAwarded: xp };
    }
    return fail("未找到该子步骤");
  }

  function splitPreset(title) {
    var text = String(title || "");
    for (var i = 0; i < SPLIT_RULES.length; i++) {
      if (SPLIT_RULES[i].test.test(text)) {
        return { name: SPLIT_RULES[i].name, steps: SPLIT_RULES[i].steps.slice() };
      }
    }
    return { name: "通用拆解", steps: DEFAULT_STEPS.slice() };
  }

  function addSubsteps(state, taskId, steps) {
    var task = findTask(state, taskId);
    if (!task) return fail("未找到该任务");
    var preset = Array.isArray(steps) && steps.length ? { name: "预设拆解", steps: steps } : splitPreset(task.title);
    if (!Array.isArray(task.substeps)) task.substeps = [];

    var existing = Object.create(null);
    task.substeps.forEach(function (step) { existing[step.text] = true; });

    var added = 0;
    preset.steps.forEach(function (text) {
      if (existing[text]) return;
      existing[text] = true;
      task.substeps.push({
        id: makeId("ss"),
        text: text,
        done: false,
        xp: seed.SUBSTEP_XP,
        xpGranted: false
      });
      added += 1;
    });

    return { ok: true, added: added, skipped: preset.steps.length - added, name: preset.name };
  }

  function addStudy(state, hours) {
    if (!state || !state.study) return fail("学习数据不可用");
    var h = Number(hours);
    if (!Number.isFinite(h) || h <= 0) return fail("学习时长必须大于 0");
    if (h > MAX_STUDY_HOURS) return fail("单次学习时长不能超过 " + MAX_STUDY_HOURS + " 小时");
    h = round2(h);

    var today = seed.todayISO(0);
    var study = state.study;
    if (study.xpDay !== today) {
      study.xpDay = today;
      study.xpToday = 0;
    }

    var used = Math.max(0, Number(study.xpToday) || 0);
    var room = Math.max(0, seed.STUDY_XP_DAILY_CAP - used);
    var wanted = Math.round(h * seed.STUDY_XP_PER_HOUR);
    var granted = Math.min(wanted, room);

    study.studyHours = round2((Number(study.studyHours) || 0) + h);
    study.xpToday = used + granted;
    state.pet.xp = Math.max(0, Number(state.pet.xp) || 0) + granted;

    return {
      ok: true,
      hours: h,
      xp: granted,
      wantedXp: wanted,
      capped: granted < wanted,
      xpToday: study.xpToday,
      cap: seed.STUDY_XP_DAILY_CAP
    };
  }

  function revertStudy(state, hours, xp) {
    if (!state || !state.study) return fail("学习数据不可用");
    var h = Number(hours);
    var gained = Number(xp);
    state.study.studyHours = round2(Math.max(0, (Number(state.study.studyHours) || 0) - (Number.isFinite(h) ? h : 0)));
    state.pet.xp = Math.max(0, (Number(state.pet.xp) || 0) - (Number.isFinite(gained) ? gained : 0));
    if (state.study.xpDay === seed.todayISO(0)) {
      state.study.xpToday = Math.max(0, (Number(state.study.xpToday) || 0) - (Number.isFinite(gained) ? gained : 0));
    }
    return { ok: true };
  }

  /* ---------- S3: NOW 纸条 / 手动日记 / 长期规矩 ---------- */

  function setNowNote(state, text) {
    if (!state || !state.diary) return fail("日记数据不可用");
    var value = typeof text === "string" ? text.trim() : "";
    if (!value) return fail("NOW 纸条不能为空");
    if (value.length > seed.NOW_NOTE_MAX) return fail("NOW 纸条最多 " + seed.NOW_NOTE_MAX + " 字");

    var prev = state.diary.nowNote;
    var prevUpdatedAt = state.diary.nowNoteUpdatedAt || "";
    if (prev === value) return { ok: true, unchanged: true, prev: prev, prevUpdatedAt: prevUpdatedAt };

    state.diary.nowNote = value;
    state.diary.nowNoteUpdatedAt = new Date().toISOString();
    return { ok: true, prev: prev, prevUpdatedAt: prevUpdatedAt, note: value };
  }

  function revertNowNote(state, prev, prevUpdatedAt) {
    if (!state || !state.diary) return fail("日记数据不可用");
    state.diary.nowNote = typeof prev === "string" && prev ? prev : state.diary.nowNote;
    state.diary.nowNoteUpdatedAt = typeof prevUpdatedAt === "string" ? prevUpdatedAt : "";
    return { ok: true };
  }

  function addDiaryEntry(state, draft) {
    if (!state || !state.diary || !Array.isArray(state.diary.entries)) return fail("日记数据不可用");
    var input = draft || {};
    var text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text) return fail("日记内容不能为空");
    if (text.length > seed.DIARY_TEXT_MAX) return fail("日记最多 " + seed.DIARY_TEXT_MAX + " 字");

    var mood = typeof input.mood === "string" ? input.mood.trim() : "";
    if (seed.MOODS.indexOf(mood) < 0) mood = "记";

    var entry = {
      id: input.id || makeId("d"),
      date: isIsoDate(input.date) ? input.date : seed.todayISO(0),
      mood: mood,
      text: text
    };
    state.diary.entries.unshift(entry);
    return { ok: true, entry: entry, index: 0 };
  }

  function removeDiaryEntry(state, id) {
    if (!state || !state.diary || !Array.isArray(state.diary.entries)) return fail("日记数据不可用");
    var list = state.diary.entries;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var entry = list[i];
        list.splice(i, 1);
        return { ok: true, entry: entry, index: i };
      }
    }
    return fail("未找到该日记");
  }

  function restoreDiaryEntry(state, entry, index) {
    if (!state || !state.diary || !Array.isArray(state.diary.entries)) return fail("日记数据不可用");
    if (!entry || typeof entry !== "object") return fail("没有可恢复的日记");
    var list = state.diary.entries;
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : 0;
    list.splice(at, 0, entry);
    return { ok: true };
  }

  function addRule(state, draft) {
    if (!state || !state.messenger || !Array.isArray(state.messenger.rules)) return fail("提醒规矩不可用");
    var input = draft || {};
    var text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text) return fail("规矩内容不能为空");
    if (text.length > seed.RULE_TEXT_MAX) return fail("规矩最多 " + seed.RULE_TEXT_MAX + " 字");

    var rules = state.messenger.rules;
    for (var i = 0; i < rules.length; i++) {
      if (rules[i].text === text) return fail("已有相同规矩，未重复添加");
    }

    var rule = { id: input.id || makeId("r"), text: text, enabled: true };
    rules.push(rule);
    return { ok: true, rule: rule, index: rules.length - 1 };
  }

  function setRuleEnabled(state, ruleId, enabled) {
    var rule = findRule(state, ruleId);
    if (!rule) return fail("未找到该规矩");
    var next = Boolean(enabled);
    if (rule.enabled === next) return { ok: true, unchanged: true, prev: rule.enabled };
    var prev = rule.enabled;
    rule.enabled = next;
    return { ok: true, prev: prev };
  }

  function removeRule(state, id) {
    if (!state || !state.messenger || !Array.isArray(state.messenger.rules)) return fail("提醒规矩不可用");
    var list = state.messenger.rules;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var rule = list[i];
        list.splice(i, 1);
        return { ok: true, rule: rule, index: i };
      }
    }
    return fail("未找到该规矩");
  }

  function restoreRule(state, rule, index) {
    if (!state || !state.messenger || !Array.isArray(state.messenger.rules)) return fail("提醒规矩不可用");
    if (!rule || typeof rule !== "object") return fail("没有可恢复的规矩");
    var list = state.messenger.rules;
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    list.splice(at, 0, rule);
    return { ok: true };
  }

  function setPreference(state, key, value) {
    if (!state || !state.preferences || typeof state.preferences !== "object") return fail("偏好设置不可用");
    if (PREFERENCE_KEYS.indexOf(key) < 0) return fail("未知偏好项");
    if (typeof value !== "boolean") return fail("偏好值必须是布尔值");
    state.preferences[key] = value;
    return { ok: true };
  }

  function undo(state, record) {
    if (!record || !Array.isArray(record.ops) || !record.ops.length) return fail("没有可撤销的操作");
    var failures = [];

    record.ops.slice().reverse().forEach(function (op) {
      var result;
      if (!op || !op.kind) {
        result = fail("撤销记录损坏");
      } else if (op.kind === "ledger-remove") {
        result = removeLedger(state, op.id);
      } else if (op.kind === "ledger-restore") {
        result = restoreLedger(state, op.entry, op.index);
      } else if (op.kind === "study-revert") {
        result = revertStudy(state, op.hours, op.xp);
      } else if (op.kind === "now-note-revert") {
        result = revertNowNote(state, op.text, op.prevUpdatedAt);
      } else if (op.kind === "diary-remove") {
        result = removeDiaryEntry(state, op.id);
      } else if (op.kind === "diary-restore") {
        result = restoreDiaryEntry(state, op.entry, op.index);
      } else if (op.kind === "rule-toggle") {
        result = setRuleEnabled(state, op.id, op.prev);
      } else if (op.kind === "rule-remove") {
        result = removeRule(state, op.id);
      } else if (op.kind === "rule-restore") {
        result = restoreRule(state, op.rule, op.index);
      } else {
        result = fail("未知撤销类型 " + op.kind);
      }
      if (!result.ok) failures.push(result.error);
    });

    return failures.length ? fail(failures.join("；")) : { ok: true };
  }

  CM.model = {
    MAX_AMOUNT_CENTS: MAX_AMOUNT_CENTS,
    addLedger: addLedger,
    removeLedger: removeLedger,
    restoreLedger: restoreLedger,
    setTaskDone: setTaskDone,
    setStepDone: setStepDone,
    splitPreset: splitPreset,
    addSubsteps: addSubsteps,
    addStudy: addStudy,
    revertStudy: revertStudy,
    setNowNote: setNowNote,
    revertNowNote: revertNowNote,
    addDiaryEntry: addDiaryEntry,
    removeDiaryEntry: removeDiaryEntry,
    restoreDiaryEntry: restoreDiaryEntry,
    addRule: addRule,
    setRuleEnabled: setRuleEnabled,
    removeRule: removeRule,
    restoreRule: restoreRule,
    setPreference: setPreference,
    undo: undo
  };
})();
