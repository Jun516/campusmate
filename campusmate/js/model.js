(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var MAX_AMOUNT_CENTS = 100000000;
  var MAX_STUDY_HOURS = 12;
  var MAX_NOTE_LEN = 40;
  var PREFERENCE_KEYS = ["confirmOptionalWrites", "confirmChatWrites"];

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
  function buildLearnedRule(input) {
    var src = input || {};
    var originalNote = typeof src.originalNote === "string" ? src.originalNote : "";
    var finalNote = typeof src.finalNote === "string" ? src.finalNote : originalNote;
    var originalCategory = src.originalCategory;
    var finalCategory = src.finalCategory;

    if (seed.CATEGORIES.indexOf(finalCategory) < 0) {
      return { ok: false, error: "目标分类非法，不生成学习规则" };
    }
    var categoryChanged = seed.CATEGORIES.indexOf(originalCategory) >= 0 && originalCategory !== finalCategory;
    var noteChanged = originalNote.trim() !== finalNote.trim();
    if (!categoryChanged && !noteChanged) return { ok: true, rule: null, reason: "unchanged" };

    var matchText = cleanMatchText(finalNote);
    if (!matchText) {
      return { ok: true, rule: null, reason: "no-keyword" };
    }
    if (matchText.length < seed.LEARNED_MATCH_MIN || matchText.length > seed.LEARNED_MATCH_MAX) {
      return { ok: true, rule: null, reason: "keyword-length" };
    }
    if (seed.CATEGORIES.indexOf(matchText) >= 0) {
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
    if (seed.CATEGORIES.indexOf(matchText) >= 0) return fail("分类名本身不生成学习规则");
    if (seed.CATEGORIES.indexOf(input.category) < 0) return fail("学习规则分类非法");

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
    return { ok: true, entry: ledger.entry, pending: found.pending, index: found.index };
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
      } else if (op.kind === "rule-toggle") {
        result = setRuleEnabled(state, op.id, op.prev);
      } else if (op.kind === "rule-remove") {
        result = removeRule(state, op.id);
      } else if (op.kind === "rule-restore") {
        result = restoreRule(state, op.rule, op.index);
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
    undo: undo
  };
})();
