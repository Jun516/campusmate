(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var MAX_AMOUNT_CENTS = 100000000;
  var MAX_STUDY_HOURS = 12;
  var MAX_NOTE_LEN = 40;
  var PREFERENCE_KEYS = ["confirmOptionalWrites", "confirmChatWrites"];

  // S7.2：订阅 / 任务 / 自定义子步骤的录入约束（与页面 maxlength 保持一致）。
  var SUB_NAME_MAX = 30;
  var SUB_CYCLES = ["month", "year"];
  var TASK_TITLE_MAX = 40;
  var STEP_TEXT_MAX = 40;
  var TASK_DEFAULT_XP = 20;
  var TASK_MAX_XP = 100;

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

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function daysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
  }

  // 目标月没有对应日期时收敛到月末；年付 2 月 29 日在非闰年落到 2 月 28 日。
  function dayInMonth(year, monthIndex, day) {
    var probe = new Date(year, monthIndex, 1);
    var y = probe.getFullYear();
    var m = probe.getMonth();
    var max = daysInMonth(y, m);
    var safe = Math.min(Math.max(1, Math.floor(day)), max);
    return y + "-" + pad2(m + 1) + "-" + pad2(safe);
  }

  // 严格日历校验：2026-02-30 这类溢出日期也会被拒绝。
  function isRealDate(value) {
    if (!isIsoDate(value)) return false;
    var parts = value.split("-");
    return dayInMonth(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])) === value;
  }

  // 推进一次订阅扣费日：month → 下个月，year → 明年同月。
  function advanceChargeDate(date, cycle) {
    var base = isIsoDate(date) ? date : seed.todayISO(0);
    var parts = base.split("-");
    var year = Number(parts[0]);
    var monthIndex = Number(parts[1]) - 1;
    var day = Number(parts[2]);
    if (cycle === "year") return dayInMonth(year + 1, monthIndex, day);
    return dayInMonth(year, monthIndex + 1, day);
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

  /* ---------- S7.3: 账本自定义分类（可选字段，旧存档缺失时视为空数组） ---------- */

  function customCategories(state) {
    return state && state.finance && Array.isArray(state.finance.customCategories)
      ? state.finance.customCategories
      : [];
  }

  // 内置分类 + 自定义分类（去重，内置优先）。
  function listCategories(state) {
    var out = seed.CATEGORIES.slice();
    customCategories(state).forEach(function (name) {
      var value = typeof name === "string" ? name.trim() : "";
      if (value && out.indexOf(value) < 0) out.push(value);
    });
    return out;
  }

  function isKnownCategory(state, name) {
    return listCategories(state).indexOf(name) >= 0;
  }

  // S7.4：解析手动记账里输入的分类名（纯函数，不写状态）。
  // 空值按「餐饮」；已存在直接复用；不存在且合法则标记 created，由调用方在账目校验通过后创建。
  function resolveCategoryInput(state, rawName) {
    var name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name) return { ok: true, name: "餐饮", created: false };
    if (isKnownCategory(state, name)) return { ok: true, name: name, created: false };
    if (name.length > seed.CUSTOM_CATEGORY_MAX) {
      return fail("分类名最多 " + seed.CUSTOM_CATEGORY_MAX + " 个字");
    }
    return { ok: true, name: name, created: true };
  }

  function addCustomCategory(state, name) {
    if (!state || !state.finance) return fail("财务数据不可用");
    var value = typeof name === "string" ? name.trim() : "";
    if (!value) return fail("分类名不能为空");
    if (value.length > seed.CUSTOM_CATEGORY_MAX) {
      return fail("分类名最多 " + seed.CUSTOM_CATEGORY_MAX + " 个字");
    }
    if (seed.CATEGORIES.indexOf(value) >= 0) return fail("「" + value + "」是内置分类，无需重复添加");
    if (!Array.isArray(state.finance.customCategories)) state.finance.customCategories = [];
    var list = state.finance.customCategories;
    if (list.indexOf(value) >= 0) return fail("已有同名自定义分类");
    list.push(value);
    return { ok: true, name: value, index: list.length - 1 };
  }

  // 只允许删除未被账本与学习规则引用的自定义分类，避免产生悬空分类。
  function removeCustomCategory(state, name) {
    if (!state || !state.finance) return fail("财务数据不可用");
    var list = Array.isArray(state.finance.customCategories) ? state.finance.customCategories : [];
    var value = typeof name === "string" ? name.trim() : "";
    var at = list.indexOf(value);
    if (at < 0) return fail("未找到该自定义分类");

    var ledger = Array.isArray(state.finance.ledger) ? state.finance.ledger : [];
    for (var i = 0; i < ledger.length; i++) {
      if (ledger[i].category === value) return fail("该分类仍被账目使用，请先修改或删除相关账目");
    }
    var rules = Array.isArray(state.finance.learnedRules) ? state.finance.learnedRules : [];
    for (var j = 0; j < rules.length; j++) {
      if (rules[j].category === value) return fail("该分类仍被学习规则使用，请先删除对应学习规则");
    }

    list.splice(at, 1);
    return { ok: true, name: value, index: at };
  }

  function restoreCustomCategory(state, name, index) {
    if (!state || !state.finance) return fail("财务数据不可用");
    if (!Array.isArray(state.finance.customCategories)) state.finance.customCategories = [];
    var value = typeof name === "string" ? name.trim() : "";
    if (!value) return fail("没有可恢复的分类名");
    if (seed.CATEGORIES.indexOf(value) >= 0) return fail("内置分类无需恢复");
    var list = state.finance.customCategories;
    if (list.indexOf(value) >= 0) return { ok: true, unchanged: true };
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    list.splice(at, 0, value);
    return { ok: true, name: value, index: at };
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

    var category = isKnownCategory(state, input.category) ? input.category : "订阅其他";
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

  /* ---------- S7.2: 任务 / 自定义子步骤录入与删除 ---------- */

  function addTask(state, draft) {
    if (!state || !Array.isArray(state.tasks)) return fail("任务数据不可用");
    var input = draft || {};
    var title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) return fail("任务标题不能为空");
    if (title.length > TASK_TITLE_MAX) return fail("任务标题最多 " + TASK_TITLE_MAX + " 字");

    var xp = input.xp == null ? TASK_DEFAULT_XP : Number(input.xp);
    if (!Number.isInteger(xp) || xp < 1 || xp > TASK_MAX_XP) {
      return fail("任务 XP 必须是 1–" + TASK_MAX_XP + " 的整数");
    }

    var task = {
      id: input.id || makeId("t"),
      title: title,
      xp: xp,
      done: false,
      xpGranted: false,
      substeps: []
    };
    state.tasks.push(task);
    return { ok: true, task: task, index: state.tasks.length - 1 };
  }

  // 删除任务不扣回已发 XP；恢复时保留原 done / xpGranted。
  function removeTask(state, taskId) {
    if (!state || !Array.isArray(state.tasks)) return fail("任务数据不可用");
    var list = state.tasks;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === taskId) {
        var task = list[i];
        list.splice(i, 1);
        return { ok: true, task: task, index: i };
      }
    }
    return fail("未找到该任务");
  }

  function restoreTask(state, task, index) {
    if (!state || !Array.isArray(state.tasks)) return fail("任务数据不可用");
    if (!task || typeof task !== "object") return fail("没有可恢复的任务");
    var list = state.tasks;
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    list.splice(at, 0, task);
    return { ok: true };
  }

  function addStep(state, taskId, text) {
    var task = findTask(state, taskId);
    if (!task) return fail("未找到该任务");
    var value = typeof text === "string" ? text.trim() : "";
    if (!value) return fail("子步骤内容不能为空");
    if (value.length > STEP_TEXT_MAX) return fail("子步骤最多 " + STEP_TEXT_MAX + " 字");
    if (!Array.isArray(task.substeps)) task.substeps = [];

    for (var i = 0; i < task.substeps.length; i++) {
      if (String(task.substeps[i].text || "").trim() === value) return fail("该任务里已有相同子步骤");
    }

    var step = {
      id: makeId("ss"),
      text: value,
      done: false,
      xp: seed.SUBSTEP_XP,
      xpGranted: false
    };
    task.substeps.push(step);
    return { ok: true, step: step, index: task.substeps.length - 1, taskId: taskId };
  }

  function removeStep(state, taskId, stepId) {
    var task = findTask(state, taskId);
    if (!task) return fail("未找到该任务");
    var steps = Array.isArray(task.substeps) ? task.substeps : [];
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].id === stepId) {
        var step = steps[i];
        steps.splice(i, 1);
        return { ok: true, step: step, index: i, taskId: taskId };
      }
    }
    return fail("未找到该子步骤");
  }

  function restoreStep(state, taskId, step, index) {
    var task = findTask(state, taskId);
    if (!task) return fail("未找到该任务");
    if (!step || typeof step !== "object") return fail("没有可恢复的子步骤");
    if (!Array.isArray(task.substeps)) task.substeps = [];
    var steps = task.substeps;
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, steps.length)) : steps.length;
    steps.splice(at, 0, step);
    return { ok: true };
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

    // S7.3：心情支持 1–4 字自定义文本；空值回退「记」，超长明确报错。
    var mood = typeof input.mood === "string" ? input.mood.trim() : "";
    if (!mood) mood = "记";
    if (mood.length > seed.MOOD_MAX) return fail("心情最多 " + seed.MOOD_MAX + " 个字");

    var entry = {
      id: input.id || makeId("d"),
      date: isIsoDate(input.date) ? input.date : seed.todayISO(0),
      mood: mood,
      text: text
    };
    state.diary.entries.unshift(entry);
    // S7.4.1：真正写入日记时把非内置心情沉淀为候选（空心情已回退「记」，不会写入空候选）。
    settleMoodCandidate(state, mood);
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

  /* ---------- S7.4.1: 日记心情候选（可选字段，缺失时视为空数组） ---------- */

  function customMoods(state) {
    return state && state.diary && Array.isArray(state.diary.customMoods) ? state.diary.customMoods : [];
  }

  function hiddenMoods(state) {
    return state && state.diary && Array.isArray(state.diary.hiddenMoods) ? state.diary.hiddenMoods : [];
  }

  // 内置心情 + 用户候选（去重、排除内置，内置优先）。
  function listMoodCandidates(state) {
    var out = seed.MOODS.slice();
    customMoods(state).forEach(function (mood) {
      var value = typeof mood === "string" ? mood.trim() : "";
      if (value && value.length <= seed.MOOD_MAX && out.indexOf(value) < 0) out.push(value);
    });
    return out;
  }

  // 把心情沉淀为候选：非内置且未在候选中时追加，并从 hiddenMoods 移除。
  function settleMoodCandidate(state, mood) {
    if (!state || !state.diary) return;
    if (seed.MOODS.indexOf(mood) >= 0) return;
    if (!Array.isArray(state.diary.customMoods)) state.diary.customMoods = [];
    if (state.diary.customMoods.indexOf(mood) < 0) state.diary.customMoods.push(mood);
    if (Array.isArray(state.diary.hiddenMoods)) {
      var at = state.diary.hiddenMoods.indexOf(mood);
      if (at >= 0) state.diary.hiddenMoods.splice(at, 1);
    }
  }

  function addMoodCandidate(state, rawName) {
    if (!state || !state.diary) return fail("日记数据不可用");
    var name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name) return fail("心情不能为空");
    if (name.length > seed.MOOD_MAX) return fail("心情最多 " + seed.MOOD_MAX + " 个字");
    if (seed.MOODS.indexOf(name) >= 0) return fail("「" + name + "」是内置心情，无需添加");
    if (!Array.isArray(state.diary.customMoods)) state.diary.customMoods = [];
    if (state.diary.customMoods.indexOf(name) >= 0) return fail("已有同名心情候选");
    state.diary.customMoods.push(name);
    if (Array.isArray(state.diary.hiddenMoods)) {
      var at = state.diary.hiddenMoods.indexOf(name);
      if (at >= 0) state.diary.hiddenMoods.splice(at, 1);
    }
    return { ok: true, name: name, index: state.diary.customMoods.length - 1 };
  }

  // 删除候选：只影响后续输入候选，不改历史日记；同时记入 hiddenMoods 防止 normalize 加回。
  function removeMoodCandidate(state, rawName) {
    if (!state || !state.diary) return fail("日记数据不可用");
    var list = Array.isArray(state.diary.customMoods) ? state.diary.customMoods : [];
    var name = typeof rawName === "string" ? rawName.trim() : "";
    if (seed.MOODS.indexOf(name) >= 0) return fail("内置心情不能删除");
    var at = list.indexOf(name);
    if (at < 0) return fail("未找到该心情候选");

    list.splice(at, 1);
    if (!Array.isArray(state.diary.hiddenMoods)) state.diary.hiddenMoods = [];
    if (state.diary.hiddenMoods.indexOf(name) < 0) state.diary.hiddenMoods.push(name);
    return { ok: true, name: name, index: at };
  }

  // 撤销删除：放回原位置，并从 hiddenMoods 移除。
  function restoreMoodCandidate(state, rawName, index) {
    if (!state || !state.diary) return fail("日记数据不可用");
    var name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name) return fail("没有可恢复的心情");
    if (seed.MOODS.indexOf(name) >= 0) return fail("内置心情无需恢复");
    if (!Array.isArray(state.diary.customMoods)) state.diary.customMoods = [];
    var list = state.diary.customMoods;
    if (list.indexOf(name) >= 0) return { ok: true, unchanged: true };
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    list.splice(at, 0, name);
    if (Array.isArray(state.diary.hiddenMoods)) {
      var hi = state.diary.hiddenMoods.indexOf(name);
      if (hi >= 0) state.diary.hiddenMoods.splice(hi, 1);
    }
    return { ok: true, name: name, index: at };
  }

  // 撤销新增：只从候选移除，不写入 hiddenMoods（相当于从未添加过）。
  function dropMoodCandidate(state, rawName) {
    if (!state || !state.diary) return fail("日记数据不可用");
    var list = Array.isArray(state.diary.customMoods) ? state.diary.customMoods : [];
    var name = typeof rawName === "string" ? rawName.trim() : "";
    var at = list.indexOf(name);
    if (at < 0) return { ok: true, unchanged: true };
    list.splice(at, 1);
    return { ok: true, name: name, index: at };
  }

  // S7.7：规矩同时保存原文与可选的结构化识别结果；解析结果只接受白名单 condition。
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

    var parsed = normalizeParseFields(input, text);
    if (!parsed.ok) return parsed;
    var rule = {
      id: input.id || makeId("r"),
      text: text,
      enabled: true,
      parseStatus: parsed.parseStatus,
      condition: parsed.condition,
      parseMessage: parsed.parseMessage,
      parsedAt: parsed.parsedAt
    };
    rules.push(rule);
    return { ok: true, rule: rule, index: rules.length - 1 };
  }

  // 只接受 parseStatus 白名单；condition 必须通过预警白名单校验，否则降级为 note。
  function normalizeParseFields(input, text) {
    var status = String(input && input.parseStatus ? input.parseStatus : "note");
    if (status !== "ready" && status !== "note" && status !== "failed") status = "note";
    var message = typeof input.parseMessage === "string" ? input.parseMessage.trim().slice(0, 60) : "";
    var parsedAt = typeof input.parsedAt === "string" ? input.parsedAt.slice(0, 40) : "";
    var condition = null;
    if (status === "ready") {
      var checked = validateAlertRuleDraft({
        sourceText: text,
        metric: input.condition && input.condition.metric,
        operator: input.condition && input.condition.operator,
        threshold: input.condition && input.condition.threshold,
        unit: input.condition && input.condition.unit,
        severity: input.condition && input.condition.severity
      });
      if (!checked.ok) {
        status = "note";
        message = message || "暂不支持自动判断，已作为备注保存";
        parsedAt = "";
      } else {
        condition = {
          metric: checked.rule.metric,
          operator: checked.rule.operator,
          threshold: checked.rule.threshold,
          unit: checked.rule.unit,
          severity: checked.rule.severity,
          summary: typeof input.condition.summary === "string" ? input.condition.summary.trim().slice(0, 40) : ""
        };
      }
    }
    if (status !== "ready") condition = null;
    return {
      ok: true,
      parseStatus: status,
      condition: condition,
      parseMessage: message,
      parsedAt: parsedAt
    };
  }

  // S7.7：重新识别后更新解析字段；返回旧值供撤销。
  function setRuleParseResult(state, ruleId, result) {
    var rule = findRule(state, ruleId);
    if (!rule) return fail("未找到该规矩");
    var parsed = normalizeParseFields(result || {}, rule.text);
    if (!parsed.ok) return parsed;
    var prev = {
      parseStatus: rule.parseStatus || "note",
      condition: rule.condition || null,
      parseMessage: rule.parseMessage || "",
      parsedAt: rule.parsedAt || ""
    };
    rule.parseStatus = parsed.parseStatus;
    rule.condition = parsed.condition;
    rule.parseMessage = parsed.parseMessage;
    rule.parsedAt = parsed.parsedAt;
    return { ok: true, prev: prev, rule: rule };
  }

  // 撤销「重新识别」：把解析字段整体恢复成旧值。
  function revertRuleParseResult(state, ruleId, prev) {
    var rule = findRule(state, ruleId);
    if (!rule) return fail("未找到该规矩");
    var source = prev && typeof prev === "object" ? prev : {};
    rule.parseStatus = source.parseStatus === "ready" ? "ready" : source.parseStatus === "failed" ? "failed" : "note";
    rule.condition = rule.parseStatus === "ready" && source.condition ? source.condition : null;
    rule.parseMessage = typeof source.parseMessage === "string" ? source.parseMessage : "";
    rule.parsedAt = typeof source.parsedAt === "string" ? source.parsedAt : "";
    return { ok: true };
  }

  // S7.8：静默时段可编辑；非法时间拒绝，起止相同仍按 isSilentTime 语义视为不静默。
  function setDnd(state, start, end) {
    if (!state || !state.messenger) return fail("存档缺少传令鸟数据");
    var s = typeof start === "string" ? start.trim() : "";
    var e = typeof end === "string" ? end.trim() : "";
    if (clockMinutes(s) === null) return fail("静默开始时间格式应为 HH:MM（例如 23:00）");
    if (clockMinutes(e) === null) return fail("静默结束时间格式应为 HH:MM（例如 07:30）");
    var dnd = state.messenger.dnd;
    if (!dnd || typeof dnd !== "object") {
      dnd = { start: s, end: e };
      state.messenger.dnd = dnd;
      return { ok: true, prev: { start: "23:00", end: "07:30" }, dnd: { start: s, end: e } };
    }
    var prev = { start: dnd.start, end: dnd.end };
    dnd.start = s;
    dnd.end = e;
    return { ok: true, prev: prev, dnd: { start: s, end: e } };
  }

  function revertDnd(state, prev) {
    if (!state || !state.messenger) return fail("存档缺少传令鸟数据");
    var source = prev && typeof prev === "object" ? prev : {};
    var dnd = state.messenger.dnd;
    if (!dnd || typeof dnd !== "object") {
      dnd = { start: "23:00", end: "07:30" };
      state.messenger.dnd = dnd;
    }
    dnd.start = clockMinutes(source.start) !== null ? source.start : "23:00";
    dnd.end = clockMinutes(source.end) !== null ? source.end : "07:30";
    return { ok: true, dnd: { start: dnd.start, end: dnd.end } };
  }

  function isValidClock(value) {
    return clockMinutes(value) !== null;
  }

  // 本月生活费预算：复用 centsFromYuan；必须 > 0、最多两位小数、上限 1,000,000 元。
  function setMonthlyBudget(state, yuan) {
    if (!state || !state.finance) return fail("存档缺少财务数据");
    var cents = centsFromYuan(yuan);
    if (cents === null) return fail("预算必须是大于 0 的金额，最多两位小数");
    if (cents <= 0) return fail("预算必须大于 0 元");
    if (cents > 100000000) return fail("预算不能超过 1,000,000 元");
    var prev = Number(state.finance.monthlyBudgetCents) || 0;
    if (cents === prev) return { ok: true, unchanged: true, prev: prev, budgetCents: cents };
    state.finance.monthlyBudgetCents = cents;
    return { ok: true, unchanged: false, prev: prev, budgetCents: cents };
  }

  function revertBudget(state, prevCents) {
    if (!state || !state.finance) return fail("存档缺少财务数据");
    var prev = Number(prevCents);
    if (!Number.isInteger(prev) || prev <= 0) return fail("预算撤销数据无效");
    state.finance.monthlyBudgetCents = prev;
    return { ok: true, budgetCents: prev };
  }

  function parsePatrolMinutes(value) {
    var text = typeof value === "number" ? String(value) : (typeof value === "string" ? value.trim() : "");
    if (!/^\d+$/.test(text)) return null;
    var num = Number(text);
    if (!Number.isInteger(num) || num < 1 || num > 1440) return null;
    return num;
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

  /* ---------- S7.6 结构化预警规则（解析 → 确认 → 本地手动评估） ---------- */

  var ALERT_METRICS = {
    budget_remaining: "cent",
    today_spent: "cent",
    month_spent: "cent",
    renewal_due_within_days: "day"
  };
  var ALERT_METRIC_LABEL = {
    budget_remaining: "本月预算剩余",
    today_spent: "今日支出",
    month_spent: "本月支出",
    renewal_due_within_days: "订阅扣费"
  };
  var ALERT_OPERATORS = ["lt", "lte", "gt", "gte"];
  var ALERT_OPERATOR_TEXT = { lt: "<", lte: "≤", gt: ">", gte: "≥" };
  var ALERT_SEVERITIES = ["high", "normal"];
  var ALERT_MAX_CENT = 1000000000;
  var ALERT_DAYS_MAX = 365;

  // 金额阈值统一转整数分：最多两位小数，NaN / Infinity / 负数 / 三位小数都拒绝。
  function centsFromYuan(value) {
    var raw = typeof value === "string" ? value.replace(/[¥,\s]/g, "") : value;
    var n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    var cents = Math.round(n * 100);
    if (Math.abs(n * 100 - cents) > 1e-6) return null;
    return cents;
  }

  function validateAlertRuleDraft(input) {
    var draft = input && typeof input === "object" && !Array.isArray(input) ? input : null;
    if (!draft) return fail("预警条件格式不正确");
    var metric = typeof draft.metric === "string" ? draft.metric : "";
    if (!Object.prototype.hasOwnProperty.call(ALERT_METRICS, metric)) return fail("暂不支持该预警指标");
    var unit = ALERT_METRICS[metric];
    if (draft.unit != null && draft.unit !== unit) return fail("指标与阈值单位不匹配");
    var operator = typeof draft.operator === "string" ? draft.operator : "";
    if (ALERT_OPERATORS.indexOf(operator) < 0) return fail("暂不支持该比较方式");
    if (metric === "renewal_due_within_days" && operator !== "lte") {
      return fail("订阅扣费条件只支持「N 天内」");
    }
    var severity = draft.severity == null || draft.severity === "" ? "normal" : String(draft.severity);
    if (ALERT_SEVERITIES.indexOf(severity) < 0) return fail("预警级别只支持高优或普通");
    var sourceText = typeof draft.sourceText === "string" ? draft.sourceText.trim() : "";
    if (!sourceText) return fail("原始说法不能为空");
    if (sourceText.length > seed.ALERT_TEXT_MAX) {
      return fail("原始说法最多 " + seed.ALERT_TEXT_MAX + " 字");
    }

    var threshold;
    if (unit === "cent") {
      if (Number.isInteger(draft.threshold)) {
        threshold = draft.threshold;
      } else if (draft.amountYuan != null) {
        threshold = centsFromYuan(draft.amountYuan);
        if (threshold === null) return fail("金额必须是数字，且最多两位小数");
      } else {
        return fail("金额阈值必须是整数分");
      }
      if (!Number.isInteger(threshold) || threshold < 1) return fail("金额阈值必须是大于 0 的整数分");
      if (threshold > ALERT_MAX_CENT) return fail("金额阈值最大 " + (ALERT_MAX_CENT / 100) + " 元");
    } else {
      threshold = draft.threshold != null ? draft.threshold : draft.days;
      if (!Number.isInteger(threshold) || threshold < 0 || threshold > ALERT_DAYS_MAX) {
        return fail("天数阈值必须是 0–" + ALERT_DAYS_MAX + " 的整数");
      }
    }

    return {
      ok: true,
      rule: {
        sourceText: sourceText,
        metric: metric,
        operator: operator,
        threshold: threshold,
        unit: unit,
        severity: severity
      }
    };
  }

  // 与 render.dayDiff 同一口径，只是把「今天」换成可注入的 now，便于测试。
  function alertDaysLeft(iso, now) {
    if (typeof iso !== "string") return null;
    var target = new Date(iso + "T12:00:00");
    if (Number.isNaN(target.getTime())) return null;
    var base = new Date(now.getTime());
    base.setHours(12, 0, 0, 0);
    return Math.round((target.getTime() - base.getTime()) / 86400000);
  }

  // S7.7：入参改为 condition 对象（metric / operator / threshold / unit / severity）。
  function alertRuleText(condition) {
    if (!condition) return "";
    if (condition.metric === "renewal_due_within_days") {
      return "订阅将在 " + condition.threshold + " 天内扣费";
    }
    var label = ALERT_METRIC_LABEL[condition.metric] || "预警指标";
    return label + " " + (ALERT_OPERATOR_TEXT[condition.operator] || "?") + " " + CM.render.money(condition.threshold);
  }

  function compareAlert(actual, operator, threshold) {
    if (operator === "lt") return actual < threshold;
    if (operator === "lte") return actual <= threshold;
    if (operator === "gt") return actual > threshold;
    if (operator === "gte") return actual >= threshold;
    return false;
  }

  // S7.7：只评估 enabled && parseStatus="ready" && condition 合法的规矩；其余返回 skipped。
  function evaluateAlertRules(state, options) {
    var opts = options || {};
    var now = opts.now === undefined ? new Date() : new Date(opts.now);
    if (Number.isNaN(now.getTime())) now = new Date();

    var rules = state && state.messenger && Array.isArray(state.messenger.rules)
      ? state.messenger.rules : [];
    var derived = CM.render.derive(state);

    function skippedResult(rule, text, reason) {
      return {
        ruleId: rule.id,
        matched: false,
        skipped: true,
        skippedReason: text,
        actual: null,
        actualText: text,
        evidence: [],
        reason: reason
      };
    }

    return rules.map(function (rule) {
      if (rule.enabled === false) {
        return skippedResult(rule, "已停用，未检查", "规矩已停用，本次未检查");
      }
      var condition = rule.parseStatus === "ready" && rule.condition ? rule.condition : null;
      if (!condition) {
        var noteText = rule.parseStatus === "failed" ? "识别失败，未检查" : "仅备注，未检查";
        return skippedResult(rule, noteText, "该规矩没有可检查条件，本次未检查");
      }

      if (condition.metric === "renewal_due_within_days") {
        var evidence = [];
        (Array.isArray(state.subscriptions) ? state.subscriptions : []).forEach(function (sub) {
          if (!sub || typeof sub.name !== "string") return;
          var daysLeft = alertDaysLeft(sub.nextChargeDate, now);
          if (daysLeft === null || daysLeft > condition.threshold) return;
          evidence.push({ name: sub.name, daysLeft: daysLeft });
        });
        evidence.sort(function (a, b) { return a.daysLeft - b.daysLeft; });
        var matched = evidence.length > 0;
        var actual = matched ? evidence[0].daysLeft : null;
        var actualText;
        if (!Array.isArray(state.subscriptions) || !state.subscriptions.length) {
          actualText = "暂无订阅";
        } else if (!matched) {
          actualText = "最近 " + condition.threshold + " 天内没有订阅扣费";
        } else {
          var names = evidence.slice(0, 3).map(function (item) {
            return item.name + " " + (item.daysLeft <= 0 ? "已到期" : item.daysLeft + " 天");
          }).join("、");
          actualText = "最近将在 " + condition.threshold + " 天内扣费：" + names +
            (evidence.length > 3 ? " 等 " + evidence.length + " 项" : "");
        }
        return {
          ruleId: rule.id,
          matched: matched,
          skipped: false,
          actual: actual,
          actualText: actualText,
          evidence: evidence,
          reason: matched
            ? "有 " + evidence.length + " 项订阅在 " + condition.threshold + " 天内扣费（含今天与已到期）。"
            : "没有订阅在 " + condition.threshold + " 天内扣费。"
        };
      }

      var value;
      if (condition.metric === "budget_remaining") value = derived.remaining;
      else if (condition.metric === "today_spent") value = derived.summary.spendCents;
      else value = derived.spent;

      var label = ALERT_METRIC_LABEL[condition.metric] || "预警指标";
      var opText = ALERT_OPERATOR_TEXT[condition.operator] || "?";
      var hit = compareAlert(value, condition.operator, condition.threshold);
      return {
        ruleId: rule.id,
        matched: hit,
        skipped: false,
        actual: value,
        actualText: label + " " + CM.render.money(value),
        evidence: [],
        reason: label + " " + CM.render.money(value) + " " + opText + " " + CM.render.money(condition.threshold) +
          "，" + (hit ? "命中。" : "未命中。")
      };
    });
  }

  function setPreference(state, key, value) {
    if (!state || !state.preferences || typeof state.preferences !== "object") return fail("偏好设置不可用");
    if (PREFERENCE_KEYS.indexOf(key) < 0) return fail("未知偏好项");
    if (typeof value !== "boolean") return fail("偏好值必须是布尔值");
    state.preferences[key] = value;
    return { ok: true };
  }

  /*
   * S6.1 确认策略表（单一事实来源，便于 Node 断言）：
   * - 账务与破坏性操作（ledger / delete / import / restore / subscription）永远 mandatory，绝不跳过。
   * - 非账务写入（now / diary / rule / briefing / chat）受 confirmOptionalWrites 控制。
   * - 普通对话额外受 confirmChatWrites 控制，只影响聊天，不影响其他非账务写入。
   */
  var OPTIONAL_WRITE_KINDS = ["chat", "now", "diary", "rule", "briefing"];

  function confirmPolicy(state, kind) {
    var prefs = state && state.preferences ? state.preferences : {};
    var optional = prefs.confirmOptionalWrites !== false;
    var type = String(kind || "optional");

    if (OPTIONAL_WRITE_KINDS.indexOf(type) < 0) {
      return { mandatory: true, skip: false, reason: "always-confirm" };
    }
    if (!optional) {
      return { mandatory: false, skip: true, reason: "optional-writes-off" };
    }
    if (type === "chat" && prefs.confirmChatWrites === false) {
      return { mandatory: false, skip: true, reason: "chat-confirm-off" };
    }
    return { mandatory: false, skip: false, reason: "confirm" };
  }

  function chatNeedsConfirm(state) {
    return !confirmPolicy(state, "chat").skip;
  }

  /* ---------- S6: 用户修正后的记账规则学习 ---------- */

  // 关键词清洗：剔除金额、数字、日期与标点，只保留可用于商户/关键词匹配的文本。
  function cleanMatchText(value) {
    var text = String(value == null ? "" : value).trim();
    if (!text) return "";
    return text
      .replace(/[¥￥]/g, " ")
      .replace(/\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}\s*日?/g, " ")
      .replace(/\d+(?:\.\d{1,2})?\s*(?:元|块钱|块)?/g, " ")
      .replace(/[，。,.;；:：!！?？、()（）\[\]【】{}"'`~@#$%^&*+=|\\/<>《》]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function findLearnedRuleById(state, ruleId) {
    var list = state && state.finance && Array.isArray(state.finance.learnedRules) ? state.finance.learnedRules : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === ruleId) return list[i];
    }
    return null;
  }

  // 只有「用户改了分类或改了商户/事由」且关键词合法时才给出学习草稿；取消确认不会走到这里。
  // S7.3：可选 src.categories 传入「内置 + 自定义」分类，未传时沿用内置分类（旧调用兼容）。
  function buildLearnedRule(input) {
    var src = input || {};
    var allowed = Array.isArray(src.categories) && src.categories.length ? src.categories : seed.CATEGORIES;
    var originalNote = typeof src.originalNote === "string" ? src.originalNote : "";
    var finalNote = typeof src.finalNote === "string" ? src.finalNote : originalNote;
    var originalCategory = src.originalCategory;
    var finalCategory = src.finalCategory;

    if (allowed.indexOf(finalCategory) < 0) {
      return { ok: false, error: "目标分类非法，不生成学习规则" };
    }
    var categoryChanged = allowed.indexOf(originalCategory) >= 0 && originalCategory !== finalCategory;
    var noteChanged = originalNote.trim() !== finalNote.trim();
    if (!categoryChanged && !noteChanged) return { ok: true, rule: null, reason: "unchanged" };

    var matchText = cleanMatchText(finalNote);
    if (!matchText) {
      return { ok: true, rule: null, reason: "no-keyword" };
    }
    if (matchText.length < seed.LEARNED_MATCH_MIN || matchText.length > seed.LEARNED_MATCH_MAX) {
      return { ok: true, rule: null, reason: "keyword-length" };
    }
    if (allowed.indexOf(matchText) >= 0) {
      return { ok: true, rule: null, reason: "category-name" };
    }

    return {
      ok: true,
      rule: {
        matchText: matchText,
        matchType: noteChanged ? "merchant" : "keyword",
        category: finalCategory,
        merchant: finalNote.trim().slice(0, MAX_NOTE_LEN)
      }
    };
  }

  function addLearnedRule(state, draft) {
    if (!state || !state.finance) return fail("学习规则不可用");
    if (!Array.isArray(state.finance.learnedRules)) state.finance.learnedRules = [];

    var input = draft || {};
    var matchText = cleanMatchText(input.matchText);
    if (!matchText) return fail("学习关键词不能为空，也不能只包含金额或数字");
    if (matchText.length < seed.LEARNED_MATCH_MIN) {
      return fail("学习关键词至少 " + seed.LEARNED_MATCH_MIN + " 个字");
    }
    if (matchText.length > seed.LEARNED_MATCH_MAX) {
      return fail("学习关键词最多 " + seed.LEARNED_MATCH_MAX + " 个字，不学习整句");
    }
    if (isKnownCategory(state, matchText)) return fail("分类名本身不生成学习规则");
    if (!isKnownCategory(state, input.category)) return fail("学习规则分类非法");

    var list = state.finance.learnedRules;
    var existing = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].matchText === matchText) existing = list[i];
    }
    if (existing) {
      if (existing.category === input.category && existing.enabled) {
        return { ok: true, unchanged: true, rule: existing };
      }
      var prev = JSON.parse(JSON.stringify(existing));
      existing.category = input.category;
      existing.enabled = true;
      if (seed.LEARNED_MATCH_TYPES.indexOf(input.matchType) >= 0) existing.matchType = input.matchType;
      return { ok: true, updated: true, rule: existing, prev: prev };
    }

    if (list.length >= seed.LEARNED_RULE_CAP) {
      return fail("学习规则已达 " + seed.LEARNED_RULE_CAP + " 条上限，请先删除不用的规则");
    }

    var rule = {
      id: input.id || makeId("lr"),
      matchText: matchText,
      matchType: seed.LEARNED_MATCH_TYPES.indexOf(input.matchType) >= 0 ? input.matchType : "keyword",
      category: input.category,
      merchant: typeof input.merchant === "string" ? input.merchant.trim().slice(0, MAX_NOTE_LEN) : "",
      source: "learned",
      enabled: input.enabled !== false,
      createdAt: new Date().toISOString(),
      usageCount: 0
    };
    list.push(rule);
    return { ok: true, rule: rule, index: list.length - 1 };
  }

  function setLearnedRuleEnabled(state, ruleId, enabled) {
    var rule = findLearnedRuleById(state, ruleId);
    if (!rule) return fail("未找到该学习规则");
    var next = Boolean(enabled);
    if (rule.enabled === next) return { ok: true, unchanged: true, prev: rule.enabled };
    var prev = rule.enabled;
    rule.enabled = next;
    return { ok: true, prev: prev };
  }

  function removeLearnedRule(state, id) {
    var list = state && state.finance && Array.isArray(state.finance.learnedRules) ? state.finance.learnedRules : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var rule = list[i];
        list.splice(i, 1);
        return { ok: true, rule: rule, index: i };
      }
    }
    return fail("未找到该学习规则");
  }

  function restoreLearnedRule(state, rule, index) {
    if (!state || !state.finance) return fail("学习规则不可用");
    if (!rule || typeof rule !== "object") return fail("没有可恢复的学习规则");
    if (!Array.isArray(state.finance.learnedRules)) state.finance.learnedRules = [];
    var list = state.finance.learnedRules;
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    list.splice(at, 0, rule);
    return { ok: true };
  }

  function replaceLearnedRule(state, rule) {
    if (!state || !state.finance) return fail("学习规则不可用");
    if (!rule || !rule.id) return fail("没有可恢复的学习规则");
    var list = Array.isArray(state.finance.learnedRules) ? state.finance.learnedRules : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === rule.id) {
        list[i] = rule;
        return { ok: true };
      }
    }
    list.push(rule);
    return { ok: true };
  }

  function bumpLearnedRuleUsage(state, ruleId, delta) {
    var rule = findLearnedRuleById(state, ruleId);
    if (!rule) return { ok: false };
    var step = Number(delta);
    if (!Number.isFinite(step) || step === 0) step = 1;
    rule.usageCount = Math.max(0, (Number(rule.usageCount) || 0) + step);
    return { ok: true, usageCount: rule.usageCount };
  }

  /* ---------- S4: 传令鸟消息 / 早报 / 渠道 ---------- */

  function clockMinutes(value) {
    if (typeof value !== "string") return null;
    var m = value.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  }

  // 静默时段判定：支持跨零点（如 23:00 — 07:30），起止相同视为不静默。
  function isSilentTime(start, end, clock) {
    var s = clockMinutes(start);
    var e = clockMinutes(end);
    var t = clockMinutes(clock);
    if (s === null || e === null || t === null) return false;
    if (s === e) return false;
    if (s < e) return t >= s && t < e;
    return t >= s || t < e;
  }

  function appendMessage(state, draft) {
    if (!state || !state.chat || !Array.isArray(state.chat.messages)) return null;
    var input = draft || {};
    var text = typeof input.text === "string" ? input.text.trim() : "";
    if (!text) return null;
    var message = {
      id: input.id || makeId("m"),
      role: input.role === "user" ? "user" : "bot",
      text: text,
      time: clockMinutes(input.time) !== null ? input.time : seed.nowTime(),
      kind: input.kind === "briefing" ? "briefing" : "chat",
      silent: Boolean(input.silent)
    };
    state.chat.messages.push(message);
    return message;
  }

  function trimMessages(state) {
    var list = state.chat.messages;
    var removed = [];
    while (list.length > seed.CHAT_MESSAGE_CAP) {
      removed.push({ index: 0, message: list.shift() });
    }
    return removed;
  }

  function restoreTrimmed(state, items) {
    if (!state || !state.chat || !Array.isArray(state.chat.messages)) return fail("对话数据不可用");
    if (!Array.isArray(items) || !items.length) return { ok: true };
    var list = state.chat.messages;
    for (var i = items.length - 1; i >= 0; i--) {
      var item = items[i] || {};
      if (!item.message) continue;
      var at = Number.isInteger(item.index) ? Math.max(0, Math.min(item.index, list.length)) : 0;
      list.splice(at, 0, item.message);
    }
    return { ok: true };
  }

  function removeMessage(state, id) {
    if (!state || !state.chat || !Array.isArray(state.chat.messages)) return fail("对话数据不可用");
    var list = state.chat.messages;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var message = list[i];
        list.splice(i, 1);
        return { ok: true, message: message, index: i };
      }
    }
    return fail("未找到该消息");
  }

  function removeMessages(state, ids) {
    var removed = 0;
    (Array.isArray(ids) ? ids : []).forEach(function (id) {
      if (removeMessage(state, id).ok) removed += 1;
    });
    return { ok: true, removed: removed };
  }

  function addBriefing(state, draft) {
    if (!state || !state.messenger) return fail("传令鸟数据不可用");
    var input = draft || {};
    var lines = Array.isArray(input.lines)
      ? input.lines.filter(function (line) { return typeof line === "string" && line.trim(); })
      : [];
    if (!lines.length) return fail("早报没有可用内容");

    var today = isIsoDate(input.date) ? input.date : seed.todayISO(0);
    var briefing = state.messenger.briefing || { date: "", at: "", silent: false, channel: state.messenger.channel };
    if (briefing.date === today) return fail("今日早报已生成，已按日期去重");

    var clock = clockMinutes(input.time) !== null ? input.time : seed.nowTime();
    var dnd = state.messenger.dnd || {};
    var silent = isSilentTime(dnd.start, dnd.end, clock);
    var text = "【今日早报】" + lines.join(" · ") + (silent ? "（静默时段：仅落库，不推送）" : "");

    var prev = {
      date: briefing.date || "",
      at: briefing.at || "",
      silent: Boolean(briefing.silent),
      channel: briefing.channel || state.messenger.channel
    };
    var message = appendMessage(state, { role: "bot", text: text, time: clock, kind: "briefing", silent: silent });
    if (!message) return fail("对话数据不可用");

    state.messenger.briefing = {
      date: today,
      at: new Date().toISOString(),
      silent: silent,
      channel: seed.CHANNELS[input.channel] ? input.channel : (state.messenger.channel || "feishu")
    };
    var trimmed = trimMessages(state);
    return { ok: true, message: message, silent: silent, prev: prev, trimmed: trimmed, text: text };
  }

  function revertBriefing(state, id, prev, trimmed) {
    if (!state || !state.messenger) return fail("传令鸟数据不可用");
    if (id) {
      var removed = removeMessage(state, id);
      if (!removed.ok) return removed;
    }
    state.messenger.briefing = prev && typeof prev === "object"
      ? {
          date: prev.date || "",
          at: prev.at || "",
          silent: Boolean(prev.silent),
          channel: prev.channel || state.messenger.channel
        }
      : { date: "", at: "", silent: false, channel: state.messenger.channel };
    var back = restoreTrimmed(state, trimmed);
    return back.ok ? { ok: true } : back;
  }

  function addChatExchange(state, draft) {
    if (!state || !state.chat || !Array.isArray(state.chat.messages)) return fail("对话数据不可用");
    var input = draft || {};
    var userText = typeof input.userText === "string" ? input.userText.trim() : "";
    var botText = typeof input.botText === "string" ? input.botText.trim() : "";
    if (!userText) return fail("聊天内容不能为空");
    if (userText.length > seed.CHAT_TEXT_MAX) return fail("单条消息最多 " + seed.CHAT_TEXT_MAX + " 字");
    if (!botText) return fail("没有可写入的本地回复");

    var clock = clockMinutes(input.time) !== null ? input.time : seed.nowTime();
    var user = appendMessage(state, { role: "user", text: userText, time: clock });
    var bot = appendMessage(state, { role: "bot", text: botText, time: clock });
    if (!user || !bot) return fail("对话数据不可用");
    var trimmed = trimMessages(state);
    return { ok: true, messages: [user, bot], trimmed: trimmed };
  }

  function setChannel(state, channel) {
    if (!state || !state.messenger) return fail("传令鸟数据不可用");
    if (!seed.CHANNELS[channel]) return fail("未知消息渠道");
    var prev = state.messenger.channel;
    if (prev === channel) return { ok: true, unchanged: true, prev: prev };
    state.messenger.channel = channel;
    return { ok: true, prev: prev };
  }

  /* ---------- S4: 订阅到期 → 待确认账单 ---------- */

  function findSubscription(state, subId) {
    var list = state && Array.isArray(state.subscriptions) ? state.subscriptions : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === subId) return list[i];
    }
    return null;
  }

  /* ---------- S7.2: 订阅录入 / 删除 / 扣费日推进 ---------- */

  function addSubscription(state, draft) {
    if (!state || !Array.isArray(state.subscriptions)) return fail("订阅数据不可用");
    var input = draft || {};
    var name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) return fail("订阅名称不能为空");
    if (name.length > SUB_NAME_MAX) return fail("订阅名称最多 " + SUB_NAME_MAX + " 字");

    var cost = Number(input.costCents);
    if (!Number.isFinite(cost) || !Number.isInteger(cost)) return fail("金额必须是最小单位「分」的整数");
    if (cost <= 0) return fail("金额必须大于 0");
    if (cost > MAX_AMOUNT_CENTS) return fail("金额超过上限 ¥1,000,000");

    if (!isRealDate(input.nextChargeDate)) return fail("下次扣费日必须是合法日期（YYYY-MM-DD）");
    if (SUB_CYCLES.indexOf(input.cycle) < 0) return fail("扣费周期只支持「每月」或「每年」");

    var sub = {
      id: input.id || makeId("sub"),
      name: name,
      costCents: cost,
      nextChargeDate: input.nextChargeDate,
      cycle: input.cycle
    };
    state.subscriptions.push(sub);
    return { ok: true, sub: sub, index: state.subscriptions.length - 1 };
  }

  // 有待确认账单时拒绝删除，避免产生孤儿待确认账单。
  function removeSubscription(state, id) {
    if (!state || !Array.isArray(state.subscriptions)) return fail("订阅数据不可用");
    var pending = state.finance && Array.isArray(state.finance.pending) ? state.finance.pending : [];
    for (var p = 0; p < pending.length; p++) {
      if (pending[p].subId === id) return fail("请先确认入账或忽略该待确认账单");
    }
    var list = state.subscriptions;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        var sub = list[i];
        list.splice(i, 1);
        return { ok: true, sub: sub, index: i };
      }
    }
    return fail("未找到该订阅");
  }

  function restoreSubscription(state, sub, index) {
    if (!state || !Array.isArray(state.subscriptions)) return fail("订阅数据不可用");
    if (!sub || typeof sub !== "object") return fail("没有可恢复的订阅");
    var list = state.subscriptions;
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    list.splice(at, 0, sub);
    return { ok: true };
  }

  // 撤销「订阅入账」时把扣费日回滚到确认前的值。
  function revertSubscriptionDate(state, subId, date) {
    var sub = findSubscription(state, subId);
    if (!sub) return fail("未找到该订阅");
    if (!isIsoDate(date)) return fail("扣费日期非法");
    sub.nextChargeDate = date;
    return { ok: true };
  }

  function findPending(state, pendingId) {
    var list = state && state.finance && Array.isArray(state.finance.pending) ? state.finance.pending : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === pendingId) return { pending: list[i], index: i };
    }
    return null;
  }

  function addPendingCharge(state, subId) {
    if (!state || !state.finance || !Array.isArray(state.finance.pending)) return fail("待确认账单不可用");
    var sub = findSubscription(state, subId);
    if (!sub) return fail("未找到该订阅");

    var list = state.finance.pending;
    for (var i = 0; i < list.length; i++) {
      if (list[i].subId === subId) return fail("该订阅已在待确认列表");
    }

    var item = {
      id: makeId("p"),
      subId: subId,
      name: sub.name,
      costCents: sub.costCents,
      dueDate: isIsoDate(sub.nextChargeDate) ? sub.nextChargeDate : seed.todayISO(0),
      createdAt: new Date().toISOString()
    };
    list.push(item);
    return { ok: true, pending: item, index: list.length - 1 };
  }

  // 把已到期（含今天）且尚未进入待确认的订阅批量加入 pending。
  function addDuePending(state) {
    if (!state || !Array.isArray(state.subscriptions)) return fail("订阅数据不可用");
    var today = seed.todayISO(0);
    var added = [];
    var skipped = 0;
    state.subscriptions.forEach(function (sub) {
      if (!isIsoDate(sub.nextChargeDate) || sub.nextChargeDate > today) return;
      var result = addPendingCharge(state, sub.id);
      if (result.ok) added.push(result.pending);
      else skipped += 1;
    });
    return { ok: true, added: added, skipped: skipped };
  }

  function confirmPending(state, pendingId) {
    var found = findPending(state, pendingId);
    if (!found) return fail("未找到该待确认账单");

    var ledger = addLedger(state, {
      note: found.pending.name + "（订阅扣费）",
      amountCents: found.pending.costCents,
      category: "订阅其他",
      date: seed.todayISO(0),
      source: "subscription"
    });
    if (!ledger.ok) return ledger;

    state.finance.pending.splice(found.index, 1);

    // S7.2：确认入账后推进订阅扣费日（忽略待确认账单不推进）。
    var sub = findSubscription(state, found.pending.subId);
    var prevChargeDate = "";
    if (sub) {
      prevChargeDate = sub.nextChargeDate;
      sub.nextChargeDate = advanceChargeDate(sub.nextChargeDate, sub.cycle);
    }

    return {
      ok: true,
      entry: ledger.entry,
      pending: found.pending,
      index: found.index,
      subId: found.pending.subId || "",
      advanced: Boolean(sub),
      prevChargeDate: prevChargeDate,
      nextChargeDate: sub ? sub.nextChargeDate : ""
    };
  }

  function dismissPending(state, pendingId) {
    var found = findPending(state, pendingId);
    if (!found) return fail("未找到该待确认账单");
    state.finance.pending.splice(found.index, 1);
    return { ok: true, pending: found.pending, index: found.index };
  }

  function restorePending(state, pending, index) {
    if (!state || !state.finance || !Array.isArray(state.finance.pending)) return fail("待确认账单不可用");
    if (!pending || typeof pending !== "object") return fail("没有可恢复的待确认账单");
    var list = state.finance.pending;
    var at = Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length;
    list.splice(at, 0, pending);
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
      } else if (op.kind === "mood-remove") {
        result = dropMoodCandidate(state, op.name);
      } else if (op.kind === "mood-restore") {
        result = restoreMoodCandidate(state, op.name, op.index);
      } else if (op.kind === "rule-toggle") {
        result = setRuleEnabled(state, op.id, op.prev);
      } else if (op.kind === "rule-remove") {
        result = removeRule(state, op.id);
      } else if (op.kind === "rule-restore") {
        result = restoreRule(state, op.rule, op.index);
      } else if (op.kind === "rule-parse") {
        result = revertRuleParseResult(state, op.id, op.prev);
      } else if (op.kind === "dnd-change") {
        result = revertDnd(state, op.prev);
      } else if (op.kind === "budget-change") {
        result = revertBudget(state, op.prevCents);
      } else if (op.kind === "learned-rule-toggle") {
        result = setLearnedRuleEnabled(state, op.id, op.prev);
      } else if (op.kind === "learned-rule-remove") {
        result = removeLearnedRule(state, op.id);
      } else if (op.kind === "learned-rule-restore") {
        result = restoreLearnedRule(state, op.rule, op.index);
      } else if (op.kind === "learned-rule-replace") {
        result = replaceLearnedRule(state, op.rule);
      } else if (op.kind === "learned-rule-usage") {
        result = bumpLearnedRuleUsage(state, op.id, op.delta);
      } else if (op.kind === "channel-revert") {
        result = setChannel(state, op.channel);
      } else if (op.kind === "message-remove") {
        result = removeMessage(state, op.id);
      } else if (op.kind === "messages-remove") {
        result = removeMessages(state, op.ids);
      } else if (op.kind === "briefing-revert") {
        result = revertBriefing(state, op.id, op.prev, op.trimmed);
      } else if (op.kind === "pending-remove") {
        result = dismissPending(state, op.id);
      } else if (op.kind === "pending-restore") {
        result = restorePending(state, op.pending, op.index);
      } else if (op.kind === "subscription-remove") {
        result = removeSubscription(state, op.id);
      } else if (op.kind === "subscription-restore") {
        result = restoreSubscription(state, op.sub, op.index);
      } else if (op.kind === "subscription-date-revert") {
        result = revertSubscriptionDate(state, op.id, op.date);
      } else if (op.kind === "task-remove") {
        result = removeTask(state, op.id);
      } else if (op.kind === "task-restore") {
        result = restoreTask(state, op.task, op.index);
      } else if (op.kind === "step-remove") {
        result = removeStep(state, op.taskId, op.id);
      } else if (op.kind === "step-restore") {
        result = restoreStep(state, op.taskId, op.step, op.index);
      } else if (op.kind === "custom-category-remove") {
        result = removeCustomCategory(state, op.name);
      } else if (op.kind === "custom-category-restore") {
        result = restoreCustomCategory(state, op.name, op.index);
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
    listMoodCandidates: listMoodCandidates,
    addMoodCandidate: addMoodCandidate,
    removeMoodCandidate: removeMoodCandidate,
    restoreMoodCandidate: restoreMoodCandidate,
    addRule: addRule,
    setRuleEnabled: setRuleEnabled,
    removeRule: removeRule,
    restoreRule: restoreRule,
    validateAlertRuleDraft: validateAlertRuleDraft,
    setRuleParseResult: setRuleParseResult,
    setDnd: setDnd,
    setMonthlyBudget: setMonthlyBudget,
    isValidClock: isValidClock,
    parsePatrolMinutes: parsePatrolMinutes,
    revertRuleParseResult: revertRuleParseResult,
    evaluateAlertRules: evaluateAlertRules,
    alertRuleText: alertRuleText,
    setPreference: setPreference,
    confirmPolicy: confirmPolicy,
    chatNeedsConfirm: chatNeedsConfirm,
    cleanMatchText: cleanMatchText,
    buildLearnedRule: buildLearnedRule,
    addLearnedRule: addLearnedRule,
    setLearnedRuleEnabled: setLearnedRuleEnabled,
    removeLearnedRule: removeLearnedRule,
    restoreLearnedRule: restoreLearnedRule,
    replaceLearnedRule: replaceLearnedRule,
    bumpLearnedRuleUsage: bumpLearnedRuleUsage,
    isSilentTime: isSilentTime,
    addBriefing: addBriefing,
    revertBriefing: revertBriefing,
    addChatExchange: addChatExchange,
    removeMessage: removeMessage,
    setChannel: setChannel,
    addPendingCharge: addPendingCharge,
    addDuePending: addDuePending,
    confirmPending: confirmPending,
    dismissPending: dismissPending,
    restorePending: restorePending,
    addSubscription: addSubscription,
    removeSubscription: removeSubscription,
    restoreSubscription: restoreSubscription,
    revertSubscriptionDate: revertSubscriptionDate,
    advanceChargeDate: advanceChargeDate,
    addTask: addTask,
    removeTask: removeTask,
    restoreTask: restoreTask,
    addStep: addStep,
    removeStep: removeStep,
    restoreStep: restoreStep,
    listCategories: listCategories,
    resolveCategoryInput: resolveCategoryInput,
    addCustomCategory: addCustomCategory,
    removeCustomCategory: removeCustomCategory,
    restoreCustomCategory: restoreCustomCategory,
    SUB_NAME_MAX: SUB_NAME_MAX,
    TASK_TITLE_MAX: TASK_TITLE_MAX,
    STEP_TEXT_MAX: STEP_TEXT_MAX,
    TASK_DEFAULT_XP: TASK_DEFAULT_XP,
    TASK_MAX_XP: TASK_MAX_XP,
    undo: undo
  };
})();
