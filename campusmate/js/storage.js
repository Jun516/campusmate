(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var KEY = "campusmate_trae_v1_state";
  var CORRUPT_KEY = "campusmate_trae_v1_state_corrupt_backup";
  var SCENARIO_BACKUP_KEY = "campusmate_trae_v1_state_scenario_backup";
  var OVERWRITE_KEY = "campusmate_trae_v1_state_overwrite_backup";
  var SCHEMA_VERSION = seed.SCHEMA_VERSION;

  // S7.6：结构化预警规则的白名单（normalize 不依赖 model，避免加载顺序问题）。
  var ALERT_METRICS = {
    budget_remaining: "cent",
    today_spent: "cent",
    month_spent: "cent",
    renewal_due_within_days: "day"
  };
  var ALERT_OPERATORS = ["lt", "lte", "gt", "gte"];
  var ALERT_SEVERITIES = ["high", "normal"];
  var ALERT_MAX_CENT = 1000000000;
  var ALERT_DAYS_MAX = 365;

  var memoryStore = Object.create(null);
  var usingMemory = false;

  function backend() {
    try {
      return window.localStorage || null;
    } catch (err) {
      return null;
    }
  }

  function readRaw(key) {
    try {
      var store = backend();
      if (!store) throw new Error("localStorage unavailable");
      return store.getItem(key);
    } catch (err) {
      usingMemory = true;
      return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null;
    }
  }

  function writeRaw(key, value) {
    try {
      var store = backend();
      if (!store) throw new Error("localStorage unavailable");
      store.setItem(key, value);
      return true;
    } catch (err) {
      usingMemory = true;
      memoryStore[key] = value;
      return false;
    }
  }

  function isObj(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function asString(value, fallback) {
    return typeof value === "string" && value.trim() ? value.trim() : fallback;
  }

  function asInt(value, fallback) {
    var n = Number(value);
    return Number.isInteger(n) ? n : fallback;
  }

  function asPositiveInt(value, fallback) {
    var n = asInt(value, fallback);
    return n > 0 ? n : fallback;
  }

  function asHours(value, fallback) {
    var n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }

  function isIsoDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var parsed = new Date(value + "T12:00:00");
    return !Number.isNaN(parsed.getTime());
  }

  function isClock(value) {
    return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  }

  function normalize(raw) {
    var issues = [];
    var def = seed.buildScenario("saver");

    if (!isObj(raw)) {
      return { state: def, issues: ["根数据结构非法，已回退默认 seed"] };
    }

    var rawSettings = isObj(raw.settings) ? raw.settings : {};
    var scenario = seed.SCENARIOS[rawSettings.scenario] ? rawSettings.scenario : "saver";
    if (!seed.SCENARIOS[rawSettings.scenario]) issues.push("档位字段非法，已回退「平时省钱档」");
    var fallback = seed.buildScenario(scenario);

    var usedIds = Object.create(null);
    function claimId(rawId, prefix, index) {
      var id = asString(rawId, "");
      if (!id || usedIds[id]) {
        if (id) issues.push("发现重复或非法 ID：" + id + "，已重新生成");
        id = prefix + "_fix_" + index;
      }
      usedIds[id] = true;
      return id;
    }

    var skin = seed.SKINS[rawSettings.skin] ? rawSettings.skin : "cat";
    if (!seed.SKINS[rawSettings.skin]) issues.push("皮肤字段非法，已回退猫猫皮肤");
    var activeTab = seed.TABS.indexOf(rawSettings.activeTab) >= 0 ? rawSettings.activeTab : "status";
    if (seed.TABS.indexOf(rawSettings.activeTab) < 0) issues.push("页签字段非法，已回退状态页");

    var rawPet = isObj(raw.pet) ? raw.pet : {};    var pet = {
      xp: Math.max(0, asInt(rawPet.xp, fallback.pet.xp)),
      greeting: asString(rawPet.greeting, fallback.pet.greeting)
    };
    if (!Number.isInteger(Number(rawPet.xp))) issues.push("EXP 字段缺失或非整数，已回退 seed");

    var rawFinance = isObj(raw.finance) ? raw.finance : {};
    var budget = asPositiveInt(rawFinance.monthlyBudgetCents, fallback.finance.monthlyBudgetCents);
    if (budget !== rawFinance.monthlyBudgetCents) issues.push("月预算金额非法，已回退 seed");

    // S7.3：先规范化可选的自定义分类（旧存档缺失时安全补 []），再校验账本与学习规则分类。
    var customCategories = [];
    if (Array.isArray(rawFinance.customCategories)) {
      var seenCustom = Object.create(null);
      rawFinance.customCategories.forEach(function (rawName, index) {
        if (typeof rawName !== "string") {
          issues.push("自定义分类 #" + index + " 不是字符串，已丢弃");
          return;
        }
        var name = rawName.trim();
        if (!name) {
          issues.push("自定义分类 #" + index + " 为空，已丢弃");
          return;
        }
        if (name.length > seed.CUSTOM_CATEGORY_MAX) {
          issues.push("自定义分类「" + name + "」超出 " + seed.CUSTOM_CATEGORY_MAX + " 字，已丢弃");
          return;
        }
        if (seed.CATEGORIES.indexOf(name) >= 0) {
          issues.push("自定义分类「" + name + "」与内置分类重名，已丢弃");
          return;
        }
        if (seenCustom[name]) {
          issues.push("自定义分类「" + name + "」重复，已丢弃");
          return;
        }
        seenCustom[name] = true;
        customCategories.push(name);
      });
    } else if (rawFinance.customCategories !== undefined) {
      issues.push("自定义分类字段非法，已按 v" + SCHEMA_VERSION + " 补空数组");
    }

    var allowedCategories = seed.CATEGORIES.concat(customCategories);

    var ledger;
    if (Array.isArray(rawFinance.ledger)) {
      ledger = rawFinance.ledger.reduce(function (list, item, index) {
        if (!isObj(item)) {
          issues.push("账目 #" + index + " 结构非法，已丢弃");
          return list;
        }
        var amount = Number(item.amountCents);
        if (!Number.isInteger(amount) || amount <= 0) {
          issues.push("账目 #" + index + " 金额非法，已丢弃");
          return list;
        }
        var category = allowedCategories.indexOf(item.category) >= 0 ? item.category : "订阅其他";
        if (category !== item.category) issues.push("账目 #" + index + " 分类非法，已归入订阅其他");
        var date = isIsoDate(item.date) ? item.date : seed.todayISO(0);
        if (date !== item.date) issues.push("账目 #" + index + " 日期非法，已回退今日");
        var source = seed.SOURCES[item.source] ? item.source : "seed";
        list.push({
          id: claimId(item.id, "l", index),
          note: asString(item.note, "未命名支出"),
          amountCents: amount,
          category: category,
          date: date,
          source: source
        });
        return list;
      }, []);
    } else {
      issues.push("账目数组缺失，已回退 seed");
      ledger = fallback.finance.ledger;
    }

    var pending = [];
    if (Array.isArray(rawFinance.pending)) {
      pending = rawFinance.pending.reduce(function (list, item, index) {
        if (!isObj(item)) {
          issues.push("待确认账单 #" + index + " 结构非法，已丢弃");
          return list;
        }
        var cost = Number(item.costCents);
        if (!Number.isInteger(cost) || cost <= 0) {
          issues.push("待确认账单 #" + index + " 金额非法，已丢弃");
          return list;
        }
        var due = isIsoDate(item.dueDate) ? item.dueDate : seed.todayISO(0);
        if (due !== item.dueDate) issues.push("待确认账单 #" + index + " 到期日期非法，已回退今日");
        list.push({
          id: claimId(item.id, "p", index),
          subId: asString(item.subId, ""),
          name: asString(item.name, "未命名订阅"),
          costCents: cost,
          dueDate: due,
          createdAt: asString(item.createdAt, new Date().toISOString())
        });
        return list;
      }, []);
    } else {
      issues.push("待确认订阅账单结构缺失，已按 v" + SCHEMA_VERSION + " 补空数组");
    }

    // S6：用户修正分类/商户后沉淀的学习规则（只学关键词，不学金额与日期）。
    var learnedRules = [];
    if (Array.isArray(rawFinance.learnedRules)) {
      learnedRules = rawFinance.learnedRules.reduce(function (list, rule, index) {
        if (!isObj(rule)) {
          issues.push("学习规则 #" + index + " 结构非法，已丢弃");
          return list;
        }
        var matchText = typeof rule.matchText === "string" ? rule.matchText.trim() : "";
        if (
          !matchText ||
          matchText.length < seed.LEARNED_MATCH_MIN ||
          matchText.length > seed.LEARNED_MATCH_MAX
        ) {
          issues.push("学习规则 #" + index + " 关键词长度非法，已丢弃");
          return list;
        }
        if (allowedCategories.indexOf(rule.category) < 0) {
          issues.push("学习规则 #" + index + " 分类非法，已丢弃");
          return list;
        }
        list.push({
          id: claimId(rule.id, "lr", index),
          matchText: matchText,
          matchType: seed.LEARNED_MATCH_TYPES.indexOf(rule.matchType) >= 0 ? rule.matchType : "keyword",
          category: rule.category,
          merchant: asString(rule.merchant, ""),
          source: "learned",
          enabled: rule.enabled !== false,
          createdAt: asString(rule.createdAt, new Date().toISOString()),
          usageCount: Math.max(0, asInt(rule.usageCount, 0))
        });
        return list;
      }, []);
    } else {
      issues.push("学习规则结构缺失，已按 v" + SCHEMA_VERSION + " 补空数组");
    }

    var rawStudy = isObj(raw.study) ? raw.study : {};
    var xpToday = Math.max(0, asInt(rawStudy.xpToday, 0));
    var study = {
      weekKey: asString(rawStudy.weekKey, fallback.study.weekKey),
      weeklyGoalHours: asHours(rawStudy.weeklyGoalHours, fallback.study.weeklyGoalHours),
      studyHours: asHours(rawStudy.studyHours, fallback.study.studyHours),
      xpDay: isIsoDate(rawStudy.xpDay) ? rawStudy.xpDay : seed.todayISO(0),
      xpToday: Math.min(xpToday, seed.STUDY_XP_DAILY_CAP)
    };
    if (study.xpToday !== xpToday) issues.push("今日学习 XP 超出每日上限，已截断");
    if (!(study.weeklyGoalHours > 0)) {
      study.weeklyGoalHours = fallback.study.weeklyGoalHours;
      issues.push("周学习目标非法，已回退 seed");
    }

    var tasks;
    if (Array.isArray(raw.tasks)) {
      tasks = raw.tasks.reduce(function (list, task, index) {
        if (!isObj(task)) {
          issues.push("任务 #" + index + " 结构非法，已丢弃");
          return list;
        }
        var substeps = [];
        if (Array.isArray(task.substeps)) {
          substeps = task.substeps.reduce(function (steps, step, stepIndex) {
            if (!isObj(step)) {
              issues.push("任务 #" + index + " 的子步骤结构非法，已丢弃");
              return steps;
            }
            steps.push({
              id: claimId(step.id, "ss", index + "_" + stepIndex),
              text: asString(step.text, "子步骤"),
              done: Boolean(step.done),
              xp: asPositiveInt(step.xp, 10),
              xpGranted: Boolean(step.xpGranted)
            });
            return steps;
          }, []);
        } else {
          issues.push("任务 #" + index + " 缺少子步骤数组，已补空数组");
        }
        list.push({
          id: claimId(task.id, "t", index),
          title: asString(task.title, "未命名任务"),
          xp: asPositiveInt(task.xp, 35),
          done: Boolean(task.done),
          xpGranted: Boolean(task.xpGranted),
          substeps: substeps
        });
        return list;
      }, []);
    } else {
      issues.push("任务数组缺失，已回退 seed");
      tasks = fallback.tasks;
    }

    var subscriptions;
    if (Array.isArray(raw.subscriptions)) {
      subscriptions = raw.subscriptions.reduce(function (list, sub, index) {
        if (!isObj(sub)) {
          issues.push("订阅 #" + index + " 结构非法，已丢弃");
          return list;
        }
        var cost = Number(sub.costCents);
        if (!Number.isInteger(cost) || cost <= 0) {
          issues.push("订阅 #" + index + " 金额非法，已丢弃");
          return list;
        }
        var next = isIsoDate(sub.nextChargeDate) ? sub.nextChargeDate : seed.todayISO(7);
        if (next !== sub.nextChargeDate) issues.push("订阅 #" + index + " 扣费日期非法，已回退 7 天后");
        // S7.2：cycle 仅支持 month / year，旧数据缺失或非法时回退按月。
        var cycle = sub.cycle === "year" ? "year" : "month";
        if (cycle !== sub.cycle) issues.push("订阅 #" + index + " 周期缺失或非法，已回退按月扣费");
        list.push({
          id: claimId(sub.id, "sub", index),
          name: asString(sub.name, "未命名订阅"),
          costCents: cost,
          nextChargeDate: next,
          cycle: cycle
        });
        return list;
      }, []);
    } else {
      issues.push("订阅数组缺失，已回退 seed");
      subscriptions = fallback.subscriptions;
    }

    var rawPreferences = isObj(raw.preferences) ? raw.preferences : {};
    var preferences = {
      confirmOptionalWrites: typeof rawPreferences.confirmOptionalWrites === "boolean"
        ? rawPreferences.confirmOptionalWrites
        : true,
      // S6.1：普通对话写入前的独立确认偏好，缺失或非法一律回退为「先确认」。
      confirmChatWrites: typeof rawPreferences.confirmChatWrites === "boolean"
        ? rawPreferences.confirmChatWrites
        : true
    };
    if (typeof rawPreferences.confirmOptionalWrites !== "boolean") {
      issues.push("统一确认偏好缺失，已回退默认（非账务写入先确认）");
    }
    if (typeof rawPreferences.confirmChatWrites !== "boolean") {
      issues.push("普通对话确认偏好缺失，已回退默认（对话写入先确认）");
    }

    var rawDiary = isObj(raw.diary) ? raw.diary : {};
    var entries = [];
    if (Array.isArray(rawDiary.entries)) {
      entries = rawDiary.entries.reduce(function (list, entry, index) {
        if (!isObj(entry)) return list;
        list.push({
          id: claimId(entry.id, "d", index),
          date: isIsoDate(entry.date) ? entry.date : seed.todayISO(0),
          mood: asString(entry.mood, "记"),
          text: asString(entry.text, "（空记录）")
        });
        return list;
      }, []);
    }

    // S7.4.1：心情候选与隐藏标记（可选字段，旧存档缺失时安全补 []）。
    var hiddenMoods = [];
    var hiddenSeen = Object.create(null);
    if (Array.isArray(rawDiary.hiddenMoods)) {
      rawDiary.hiddenMoods.forEach(function (rawMood, index) {
        if (typeof rawMood !== "string") {
          issues.push("隐藏心情 #" + index + " 不是字符串，已丢弃");
          return;
        }
        var value = rawMood.trim();
        if (!value) {
          issues.push("隐藏心情 #" + index + " 为空，已丢弃");
          return;
        }
        if (value.length > seed.MOOD_MAX) {
          issues.push("隐藏心情「" + value + "」超出 " + seed.MOOD_MAX + " 字，已丢弃");
          return;
        }
        if (seed.MOODS.indexOf(value) >= 0) return;
        if (hiddenSeen[value]) return;
        hiddenSeen[value] = true;
        hiddenMoods.push(value);
      });
    } else if (rawDiary.hiddenMoods !== undefined) {
      issues.push("隐藏心情字段非法，已按 v" + SCHEMA_VERSION + " 补空数组");
    }

    var customMoods = [];
    var moodSeen = Object.create(null);
    function collectCustomMood(rawMood, index) {
      if (typeof rawMood !== "string") {
        issues.push("心情候选 #" + index + " 不是字符串，已丢弃");
        return;
      }
      var value = rawMood.trim();
      if (!value) {
        issues.push("心情候选 #" + index + " 为空，已丢弃");
        return;
      }
      if (value.length > seed.MOOD_MAX) {
        issues.push("心情候选「" + value + "」超出 " + seed.MOOD_MAX + " 字，已丢弃");
        return;
      }
      if (seed.MOODS.indexOf(value) >= 0) {
        issues.push("心情候选「" + value + "」与内置心情重复，已丢弃");
        return;
      }
      if (hiddenSeen[value] || moodSeen[value]) return;
      moodSeen[value] = true;
      customMoods.push(value);
    }
    if (Array.isArray(rawDiary.customMoods)) {
      rawDiary.customMoods.forEach(collectCustomMood);
    } else if (rawDiary.customMoods !== undefined) {
      issues.push("心情候选字段非法，已按 v" + SCHEMA_VERSION + " 补空数组");
    }
    // 旧日记里的非内置心情迁移为候选；已在 hiddenMoods 中的不再加回。
    entries.forEach(function (entry) {
      if (seed.MOODS.indexOf(entry.mood) >= 0) return;
      if (hiddenSeen[entry.mood] || moodSeen[entry.mood]) return;
      moodSeen[entry.mood] = true;
      customMoods.push(entry.mood);
    });

    var rawChat = isObj(raw.chat) ? raw.chat : {};
    var messages = [];
    if (Array.isArray(rawChat.messages)) {
      messages = rawChat.messages.reduce(function (list, msg, index) {
        if (!isObj(msg)) return list;
        list.push({
          id: claimId(msg.id, "m", index),
          role: msg.role === "user" ? "user" : "bot",
          text: asString(msg.text, "（空消息）"),
          time: asString(msg.time, "--:--"),
          kind: msg.kind === "briefing" ? "briefing" : "chat",
          silent: Boolean(msg.silent)
        });
        return list;
      }, []);
    }

    var rawMessenger = isObj(raw.messenger) ? raw.messenger : {};
    var rawDnd = isObj(rawMessenger.dnd) ? rawMessenger.dnd : {};
    var rawBriefing = isObj(rawMessenger.briefing) ? rawMessenger.briefing : {};
    if (!isObj(rawMessenger.briefing)) {
      issues.push("早报去重结构缺失，已按 v" + SCHEMA_VERSION + " 补默认");
    }
    var briefingChannel = seed.CHANNELS[rawBriefing.channel]
      ? rawBriefing.channel
      : (seed.CHANNELS[rawMessenger.channel] ? rawMessenger.channel : "feishu");
    var briefing = {
      date: isIsoDate(rawBriefing.date) ? rawBriefing.date : "",
      at: asString(rawBriefing.at, ""),
      silent: Boolean(rawBriefing.silent),
      channel: briefingChannel
    };
    // S7.7：规矩可附带结构化识别结果；condition 只接受现有预警白名单。
    function normalizeRuleCondition(raw) {
      if (!isObj(raw)) return null;
      var metric = asString(raw.metric, "");
      if (!Object.prototype.hasOwnProperty.call(ALERT_METRICS, metric)) return null;
      var unit = ALERT_METRICS[metric];
      var operator = asString(raw.operator, "");
      if (ALERT_OPERATORS.indexOf(operator) < 0) return null;
      if (metric === "renewal_due_within_days" && operator !== "lte") return null;
      if (raw.unit != null && asString(raw.unit, "") !== unit) return null;
      var threshold = raw.threshold;
      if (typeof threshold !== "number" || !Number.isInteger(threshold)) return null;
      if (unit === "cent") {
        if (threshold < 1 || threshold > ALERT_MAX_CENT) return null;
      } else if (threshold < 0 || threshold > ALERT_DAYS_MAX) {
        return null;
      }
      var severity = asString(raw.severity, "");
      return {
        metric: metric,
        operator: operator,
        threshold: threshold,
        unit: unit,
        severity: ALERT_SEVERITIES.indexOf(severity) >= 0 ? severity : "normal",
        summary: asString(raw.summary, "").slice(0, 40)
      };
    }

    function normalizeRuleEntry(rule, index) {
      if (!isObj(rule)) return null;
      var text = asString(rule.text, "").trim();
      if (!text) return null;
      var status = asString(rule.parseStatus, "");
      if (status !== "ready" && status !== "note" && status !== "failed") status = "note";
      var condition = status === "ready" ? normalizeRuleCondition(rule.condition) : null;
      if (status === "ready" && !condition) status = "note";
      return {
        id: claimId(rule.id, "r", index),
        text: text,
        enabled: rule.enabled !== false,
        parseStatus: status,
        condition: condition,
        parseMessage: asString(rule.parseMessage, "").slice(0, 60),
        parsedAt: asString(rule.parsedAt, "").slice(0, 40)
      };
    }

    var rules = [];
    if (Array.isArray(rawMessenger.rules)) {
      rules = rawMessenger.rules.reduce(function (list, rule, index) {
        var entry = normalizeRuleEntry(rule, index);
        if (entry) list.push(entry);
        return list;
      }, []);
    } else {
      rules = fallback.messenger.rules.map(function (rule, index) {
        return normalizeRuleEntry(rule, index);
      }).filter(Boolean);
    }

    // S7.7：把 S7.6 的独立 alertRules 收口到统一 rules；迁移后 alertRules 恒为空数组。
    if (Array.isArray(rawMessenger.alertRules)) {
      var legacyAlerts = [];
      rawMessenger.alertRules.forEach(function (item) {
        if (!isObj(item)) return;
        var sourceText = asString(item.sourceText, "").trim();
        if (!sourceText || sourceText.length > seed.ALERT_TEXT_MAX) return;
        var condition = normalizeRuleCondition(item);
        if (!condition) return;
        legacyAlerts.push({
          sourceText: sourceText,
          condition: condition,
          enabled: item.enabled !== false,
          createdAt: asString(item.createdAt, "").slice(0, 40)
        });
      });
      legacyAlerts.forEach(function (alert) {
        for (var i = 0; i < rules.length; i++) {
          if (rules[i].text !== alert.sourceText) continue;
          if (!rules[i].condition) {
            rules[i].condition = alert.condition;
            rules[i].parseStatus = "ready";
            rules[i].parsedAt = rules[i].parsedAt || alert.createdAt;
          }
          return;
        }
        rules.push({
          id: claimId("", "r", rules.length),
          text: alert.sourceText,
          enabled: alert.enabled,
          parseStatus: "ready",
          condition: alert.condition,
          parseMessage: "已从旧预警规则迁移",
          parsedAt: alert.createdAt
        });
      });
    }

    var state = {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: asString(raw.updatedAt, new Date().toISOString()),
      settings: {
        skin: skin,
        activeTab: activeTab,
        scenario: scenario
      },
      preferences: preferences,
      pet: pet,
      finance: {
        monthKey: asString(rawFinance.monthKey, fallback.finance.monthKey),
        monthlyBudgetCents: budget,
        customCategories: customCategories,
        ledger: ledger,
        pending: pending,
        learnedRules: learnedRules
      },
      study: study,
      tasks: tasks,
      subscriptions: subscriptions,
      diary: {
        nowNote: asString(rawDiary.nowNote, fallback.diary.nowNote),
        nowNoteUpdatedAt: asString(rawDiary.nowNoteUpdatedAt, ""),
        customMoods: customMoods,
        hiddenMoods: hiddenMoods,
        entries: entries
      },
      chat: { messages: messages },
      messenger: {
        channel: seed.CHANNELS[rawMessenger.channel] ? rawMessenger.channel : "feishu",
        dnd: {
          start: isClock(rawDnd.start) ? rawDnd.start : "23:00",
          end: isClock(rawDnd.end) ? rawDnd.end : "07:30"
        },
        briefing: briefing,
        rules: rules,
        // S7.7 起 alertRules 只是兼容旧字段，恒为空数组，前端不再读取。
        alertRules: []
      }
    };

    if (asInt(raw.schemaVersion, -1) !== SCHEMA_VERSION) {
      issues.push("schemaVersion 缺失或非 v" + SCHEMA_VERSION + "，已按 v" + SCHEMA_VERSION + " 结构修复");
    }

    return { state: state, issues: issues };
  }

  function save(state) {
    var text = JSON.stringify(state);
    writeRaw(KEY, text);
    return { text: text, bytes: text.length, memory: usingMemory };
  }

  function backupCorrupt(raw, reason) {
    var payload = {
      savedAt: new Date().toISOString(),
      reason: reason,
      bytes: raw ? raw.length : 0,
      raw: raw
    };
    var ok = writeRaw(CORRUPT_KEY, JSON.stringify(payload));
    return { ok: ok, savedAt: payload.savedAt };
  }

  function backupCurrent(state, reason) {
    var text = JSON.stringify(state);
    var payload = {
      savedAt: new Date().toISOString(),
      reason: reason || "manual-scenario-switch",
      bytes: text.length,
      state: JSON.parse(text)
    };
    var ok = writeRaw(SCENARIO_BACKUP_KEY, JSON.stringify(payload));
    return { ok: ok, savedAt: payload.savedAt };
  }

  // 导入覆盖与「恢复旧档位」都会先写这里，避免互相覆盖。
  function backupOverwrite(state, reason) {
    var text = JSON.stringify(state);
    var payload = {
      savedAt: new Date().toISOString(),
      reason: reason || "overwrite",
      bytes: text.length,
      state: JSON.parse(text)
    };
    var ok = writeRaw(OVERWRITE_KEY, JSON.stringify(payload));
    return { ok: ok, savedAt: payload.savedAt };
  }

  function readOverwriteMeta() {
    var raw = readRaw(OVERWRITE_KEY);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      return {
        savedAt: parsed.savedAt || "",
        reason: parsed.reason || "",
        bytes: parsed.bytes || raw.length
      };
    } catch (err) {
      return { savedAt: "", reason: "backup-unreadable", bytes: raw.length };
    }
  }

  // 读取「覆盖前备份」的完整状态，供导入覆盖 / 档位恢复 / 远端覆盖后回滚。
  function readOverwriteState() {
    var raw = readRaw(OVERWRITE_KEY);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!isObj(parsed) || !isObj(parsed.state)) return null;
      var normalized = normalize(parsed.state);
      return {
        savedAt: parsed.savedAt || "",
        reason: parsed.reason || "",
        state: normalized.state,
        issues: normalized.issues
      };
    } catch (err) {
      return null;
    }
  }

  function readScenarioBackup() {
    var raw = readRaw(SCENARIO_BACKUP_KEY);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!isObj(parsed) || !isObj(parsed.state)) return null;
      var normalized = normalize(parsed.state);
      return {
        savedAt: parsed.savedAt || "",
        reason: parsed.reason || "",
        state: normalized.state,
        issues: normalized.issues
      };
    } catch (err) {
      return null;
    }
  }

  function exportText(state) {
    return JSON.stringify(state, null, 2);
  }

  // 导入分流：解析失败 / 结构不完整 / 合法（合法时再交给 normalize 修复细节）
  function validateImport(rawText) {
    var text = typeof rawText === "string" ? rawText.trim() : "";
    if (!text) {
      return { ok: false, kind: "empty", error: "导入内容为空，请粘贴 JSON 或选择备份文件。" };
    }

    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      return {
        ok: false,
        kind: "parse-error",
        error: "JSON 解析失败：" + (err && err.message ? err.message : "格式不合法")
      };
    }

    if (!isObj(parsed)) {
      return {
        ok: false,
        kind: "structure-incomplete",
        error: "结构不完整：根节点必须是 JSON 对象",
        missing: ["根对象"]
      };
    }

    var missing = [];
    if (!isObj(parsed.settings)) missing.push("设置 settings");
    if (!isObj(parsed.finance)) {
      missing.push("财务 finance");
    } else {
      if (!Array.isArray(parsed.finance.ledger)) missing.push("账本 finance.ledger");
      if (!Number.isInteger(Number(parsed.finance.monthlyBudgetCents))) missing.push("预算 finance.monthlyBudgetCents");
    }
    if (!Array.isArray(parsed.tasks)) missing.push("任务 tasks");
    if (!Array.isArray(parsed.subscriptions)) missing.push("订阅 subscriptions");

    if (missing.length) {
      return {
        ok: false,
        kind: "structure-incomplete",
        error: "结构不完整：缺少 " + missing.join("、"),
        missing: missing
      };
    }

    var normalized = normalize(parsed);
    return {
      ok: true,
      kind: "ok",
      state: normalized.state,
      issues: normalized.issues,
      summary: {
        scenario: seed.SCENARIOS[normalized.state.settings.scenario] || normalized.state.settings.scenario,
        ledger: normalized.state.finance.ledger.length,
        tasks: normalized.state.tasks.length,
        subscriptions: normalized.state.subscriptions.length,
        pending: normalized.state.finance.pending.length,
        diary: normalized.state.diary.entries.length,
        messages: normalized.state.chat.messages.length
      }
    };
  }

  function load() {
    var raw = readRaw(KEY);
    var def = seed.buildScenario("saver");

    if (raw == null) {
      var initial = save(def);
      return {
        state: def,
        meta: {
          initialized: true,
          corrupted: false,
          repaired: false,
          issues: [],
          bytes: initial.bytes,
          memory: usingMemory
        }
      };
    }

    var parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      var backup = backupCorrupt(raw, "json-parse-error");
      var stateAfterError = save(def);
      return {
        state: def,
        meta: {
          initialized: false,
          corrupted: true,
          corruptedReason: "JSON 解析失败",
          backupAt: backup.savedAt,
          backupSaved: backup.ok,
          repaired: false,
          issues: ["损坏 JSON 已备份，已回退默认 seed"],
          bytes: stateAfterError.bytes,
          memory: usingMemory
        }
      };
    }

    if (!isObj(parsed)) {
      var backup2 = backupCorrupt(raw, "root-not-object");
      var stateAfterRoot = save(def);
      return {
        state: def,
        meta: {
          initialized: false,
          corrupted: true,
          corruptedReason: "根数据结构非法",
          backupAt: backup2.savedAt,
          backupSaved: backup2.ok,
          repaired: false,
          issues: ["根数据结构非法，已备份并回退默认 seed"],
          bytes: stateAfterRoot.bytes,
          memory: usingMemory
        }
      };
    }

    var normalized = normalize(parsed);
    if (normalized.issues.length) save(normalized.state);

    return {
      state: normalized.state,
      meta: {
        initialized: false,
        corrupted: false,
        repaired: normalized.issues.length > 0,
        issues: normalized.issues,
        bytes: raw.length,
        memory: usingMemory
      }
    };
  }

  function readBackupMeta() {
    var raw = readRaw(CORRUPT_KEY);
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      return {
        savedAt: parsed.savedAt || "",
        reason: parsed.reason || "",
        bytes: parsed.bytes || raw.length
      };
    } catch (err) {
      return { savedAt: "", reason: "backup-unreadable", bytes: raw.length };
    }
  }

  function getInfo() {
    var raw = readRaw(KEY);
    var backup = readBackupMeta();
    var overwrite = readOverwriteMeta();
    var scenarioBackup = readScenarioBackup();
    return {
      key: KEY,
      corruptKey: CORRUPT_KEY,
      scenarioBackupKey: SCENARIO_BACKUP_KEY,
      overwriteKey: OVERWRITE_KEY,
      schemaVersion: SCHEMA_VERSION,
      bytes: raw ? raw.length : 0,
      hasState: raw != null,
      backup: backup,
      overwrite: overwrite,
      scenarioBackup: scenarioBackup
        ? {
            savedAt: scenarioBackup.savedAt,
            reason: scenarioBackup.reason,
            scenario: scenarioBackup.state.settings.scenario
          }
        : null,
      memory: usingMemory
    };
  }

  CM.storage = {
    KEY: KEY,
    CORRUPT_KEY: CORRUPT_KEY,
    SCENARIO_BACKUP_KEY: SCENARIO_BACKUP_KEY,
    OVERWRITE_KEY: OVERWRITE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    load: load,
    save: save,
    normalize: normalize,
    backupCurrent: backupCurrent,
    backupOverwrite: backupOverwrite,
    readOverwriteState: readOverwriteState,
    readScenarioBackup: readScenarioBackup,
    exportText: exportText,
    validateImport: validateImport,
    getInfo: getInfo
  };
})();
