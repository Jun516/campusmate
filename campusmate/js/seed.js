(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});

  var SCHEMA_VERSION = 6;
  var CATEGORIES = ["餐饮", "饮品零食", "学习书本", "交通社交", "订阅其他"];
  // S7.3：自定义分类只保存名称（最多 8 字），与账本 / 学习规则分类共用同一校验。
  var CUSTOM_CATEGORY_MAX = 8;
  var MOODS = ["稳", "燃", "急", "爽", "记"];
  var MOOD_MAX = 4;
  var NOW_NOTE_MAX = 200;
  var DIARY_TEXT_MAX = 120;
  var RULE_TEXT_MAX = 60;
  // S7.6：结构化预警规则的原始说法长度上限。
  var ALERT_TEXT_MAX = 80;
  var CHAT_TEXT_MAX = 80;
  var CHAT_MESSAGE_CAP = 60;
  var LEARNED_MATCH_MIN = 2;
  var LEARNED_MATCH_MAX = 12;
  var LEARNED_RULE_CAP = 40;
  var LEARNED_MATCH_TYPES = ["merchant", "keyword"];
  var SOURCES = {
    seed: "示例",
    manual: "手动",
    nl: "自然语言",
    receipt: "小票模拟",
    quick: "快捷键",
    subscription: "订阅扣费",
    wechat: "微信网关"
  };
  var STUDY_XP_PER_HOUR = 10;
  var STUDY_XP_DAILY_CAP = 30;
  var SUBSTEP_XP = 10;
  var QUICK_ACTIONS = {
    A: { note: "食堂套餐（A 键）", amountCents: 1500, category: "餐饮" },
    B: { note: "奶茶（B 键）", amountCents: 1400, category: "饮品零食" }
  };
  var SCENARIOS = {
    saver: "平时省钱档",
    boss: "期末Boss周",
    rich: "月初爆金币档"
  };
  var SKINS = { cat: "猫猫", shiba: "柴犬", owl: "猫头鹰" };
  var TABS = ["status", "quests", "diary", "messenger", "save"];
  var CHANNELS = { feishu: "飞书", qq: "QQ", wechat: "微信" };

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function isoDate(date) {
    return date.getFullYear() + "-" + pad2(date.getMonth() + 1) + "-" + pad2(date.getDate());
  }

  function todayISO(offsetDays) {
    var d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + (offsetDays || 0));
    return isoDate(d);
  }

  function monthKey() {
    var d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }

  function weekKey() {
    var d = new Date();
    d.setHours(12, 0, 0, 0);
    var day = d.getDay() || 7;
    d.setDate(d.getDate() - day + 1);
    return "W" + isoDate(d);
  }

  function nowTime() {
    var d = new Date();
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function yuan(value) {
    return Math.round(value * 100);
  }

  function baseRules() {
    return [
      { id: "r_1", text: "每月生活费余额低于 ¥300 时高优提醒", enabled: true },
      { id: "r_2", text: "自动续费 ≤3 天触发琥珀色预警", enabled: true },
      { id: "r_3", text: "静默时段仅保留紧急账单通知", enabled: true }
    ];
  }

  function baseMessenger() {
    return {
      channel: "feishu",
      dnd: { start: "23:00", end: "07:30" },
      briefing: { date: "", at: "", silent: false, channel: "feishu" },
      rules: baseRules(),
      // S7.6：结构化预警规则。默认空数组，不预置未经用户确认的条件。
      alertRules: []
    };
  }

  var PRESETS = {
    saver: {
      budget: yuan(1800),
      weeklyGoalHours: 20,
      studyHours: 11.5,
      xp: 80,
      greeting: "欢迎回来喵～今天也要稳住生活费和学习进度！",
      nowNote: "【平时省钱档】每日餐饮控制在 35 元内，这周稳步刷完 2 套阅读真题并完成课程小作业。",
      ledger: [
        { id: "l_s1", note: "一食堂快餐两荤一素", amountCents: yuan(14), category: "餐饮", date: todayISO(0) },
        { id: "l_s2", note: "瑞幸生椰拿铁券后", amountCents: yuan(9.9), category: "饮品零食", date: todayISO(0) },
        { id: "l_s3", note: "公交地铁返校充值", amountCents: yuan(25), category: "交通社交", date: todayISO(0) },
        { id: "l_s4", note: "二手专业参考书", amountCents: yuan(32), category: "学习书本", date: todayISO(0) },
        { id: "l_s5", note: "食堂早午饭合计", amountCents: yuan(21), category: "餐饮", date: todayISO(0) },
        { id: "l_s6", note: "云笔记会员学生版", amountCents: yuan(12), category: "订阅其他", date: todayISO(0) }
      ],
      tasks: [
        {
          id: "t_s1",
          title: "操作系统第2章课后题",
          xp: 35,
          done: false,
          xpGranted: false,
          substeps: [
            { id: "ss_s1", text: "回顾线程与进程区别笔记", done: true, xp: 10, xpGranted: true },
            { id: "ss_s2", text: "完成 3 道调度算法手算", done: false, xp: 10, xpGranted: false }
          ]
        },
        { id: "t_s2", title: "英语六级阅读精练 2 篇", xp: 35, done: true, xpGranted: true, substeps: [] },
        { id: "t_s3", title: "整理本周零花钱账单", xp: 20, done: false, xpGranted: false, substeps: [] }
      ],
      subscriptions: [
        { id: "sub_s1", name: "视频平台学生会员", costCents: yuan(15), nextChargeDate: todayISO(2), cycle: "month" },
        { id: "sub_s2", name: "云笔记空间续费", costCents: yuan(12), nextChargeDate: todayISO(3), cycle: "month" },
        { id: "sub_s3", name: "校园洗衣包月", costCents: yuan(28), nextChargeDate: todayISO(18), cycle: "month" }
      ],
      entries: [
        { id: "d_s1", date: todayISO(0), mood: "稳", text: "今天两荤一素只花了 14 元，晚自习前把阅读真题拆成了两个 25 分钟小段。" },
        { id: "d_s2", date: todayISO(-1), mood: "燃", text: "英语六级阅读精练 2 篇完成，XP +35，顺手把错题原因记进了备忘录。" }
      ],
      chat: [
        { id: "m_s1", role: "bot", text: "滴！掌机已开机～今天想查生活费、拆任务，还是先记一笔账？", time: "08:12" },
        { id: "m_s2", role: "user", text: "先看看本月还剩多少生活费。", time: "08:13" },
        { id: "m_s3", role: "bot", text: "本月预算 ¥1,800，已花 ¥113.90，还剩 ¥1,686.10，HP 很健康喵。", time: "08:13" }
      ]
    },
    boss: {
      budget: yuan(1600),
      weeklyGoalHours: 28,
      studyHours: 16.5,
      xp: 120,
      greeting: "Boss 周进入倒计时！先啃 PV 同步题，再守 TCP 拥塞控制。",
      nowNote: "【期末Boss周】主攻操作系统 PV 同步题与计网 TCP 拥塞控制，晚间少点外卖多喝水，冲刺全科高分！",
      ledger: [
        { id: "l_b1", note: "图书馆咖啡续命", amountCents: yuan(16), category: "饮品零食", date: todayISO(0) },
        { id: "l_b2", note: "打印往年真题套卷", amountCents: yuan(24.5), category: "学习书本", date: todayISO(0) },
        { id: "l_b3", note: "夜宵馄饨加蛋", amountCents: yuan(19), category: "餐饮", date: todayISO(0) },
        { id: "l_b4", note: "食堂套餐两份", amountCents: yuan(31), category: "餐饮", date: todayISO(0) },
        { id: "l_b5", note: "云盘扩容月费", amountCents: yuan(12), category: "订阅其他", date: todayISO(0) }
      ],
      tasks: [
        {
          id: "t_b1",
          title: "操作系统期末复习：进程同步",
          xp: 60,
          done: false,
          xpGranted: false,
          substeps: [
            { id: "ss_b1", text: "梳理互斥与同步 PV 模板", done: true, xp: 10, xpGranted: true },
            { id: "ss_b2", text: "手写生产者-消费者完整代码", done: false, xp: 10, xpGranted: false }
          ]
        },
        { id: "t_b2", title: "计算机网络实验报告终稿", xp: 35, done: true, xpGranted: true, substeps: [] },
        { id: "t_b3", title: "微机原理中断向量表速记", xp: 35, done: false, xpGranted: false, substeps: [] }
      ],
      subscriptions: [
        { id: "sub_b1", name: "AI 辅助工具月卡", costCents: yuan(39), nextChargeDate: todayISO(2), cycle: "month" },
        { id: "sub_b2", name: "音乐会员学生包", costCents: yuan(8), nextChargeDate: todayISO(14), cycle: "month" },
        { id: "sub_b3", name: "网盘备份空间", costCents: yuan(12), nextChargeDate: todayISO(3), cycle: "month" }
      ],
      entries: [
        { id: "d_b1", date: todayISO(0), mood: "急", text: "PV 模板梳理完第一遍，手写生产者-消费者还卡在信号量初值，明天先攻这一块。" },
        { id: "d_b2", date: todayISO(-1), mood: "稳", text: "计网实验报告终稿提交，TCP 拥塞窗口图重画了三版，终于对上了。" }
      ],
      chat: [
        { id: "m_b1", role: "bot", text: "Boss 周警报：两项订阅将在 3 天内扣费，记得先确认再扣预算。", time: "07:40" },
        { id: "m_b2", role: "user", text: "今天主要复习什么？", time: "07:41" },
        { id: "m_b3", role: "bot", text: "建议先打「操作系统期末复习：进程同步」这个 60XP Boss，再拆 2 个 25 分钟小段。", time: "07:41" }
      ]
    },
    rich: {
      budget: yuan(2500),
      weeklyGoalHours: 18,
      studyHours: 5.5,
      xp: 65,
      greeting: "月初爆金币也要稳住！先锁储蓄底线，再买刚需书。",
      nowNote: "【月初爆金币档】刚到生活费，先锁死储蓄底线！买两本刚需书，其余克制消费，别月初富翁月末吃土。",
      ledger: [
        { id: "l_r1", note: "舍友聚餐火锅AA", amountCents: yuan(128), category: "交通社交", date: todayISO(0) },
        { id: "l_r2", note: "算法图解新版教材", amountCents: yuan(68), category: "学习书本", date: todayISO(0) },
        { id: "l_r3", note: "果茶加小料", amountCents: yuan(18), category: "饮品零食", date: todayISO(0) },
        { id: "l_r4", note: "校园一卡通食堂", amountCents: yuan(45), category: "餐饮", date: todayISO(0) }
      ],
      tasks: [
        { id: "t_r1", title: "规划本月预算封顶线（餐饮/娱乐）", xp: 20, done: true, xpGranted: true, substeps: [] },
        { id: "t_r2", title: "整理本周课堂笔记", xp: 35, done: false, xpGranted: false, substeps: [] }
      ],
      subscriptions: [
        { id: "sub_r1", name: "视频平台学生会员", costCents: yuan(15), nextChargeDate: todayISO(1), cycle: "month" },
        { id: "sub_r2", name: "运动健身校园卡", costCents: yuan(49), nextChargeDate: todayISO(22), cycle: "month" }
      ],
      entries: [
        { id: "d_r1", date: todayISO(0), mood: "爽", text: "生活费到账，先划出 600 元储蓄底线，再把本月娱乐预算压到 300 元。" },
        { id: "d_r2", date: todayISO(-1), mood: "稳", text: "教材只买刚需两本，其余等图书馆借阅，省下的钱进学习基金。" }
      ],
      chat: [
        { id: "m_r1", role: "bot", text: "生活费到账！要先把储蓄底线锁起来吗？我可以帮你把预算拆成四份。", time: "09:02" },
        { id: "m_r2", role: "user", text: "先看看这个月花了多少。", time: "09:03" },
        { id: "m_r3", role: "bot", text: "本月已花 ¥259.00，预算 ¥2,500，剩余 ¥2,241.00。聚餐占了 49%，接下来清淡一点喵。", time: "09:03" }
      ]
    }
  };

  function buildScenario(id) {
    var preset = PRESETS[id] || PRESETS.saver;
    var scenario = PRESETS[id] ? id : "saver";

    return {
      schemaVersion: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      settings: {
        skin: "cat",
        activeTab: "status",
        scenario: scenario
      },
      preferences: {
        confirmOptionalWrites: true,
        confirmChatWrites: true
      },
      pet: {
        xp: preset.xp,
        greeting: preset.greeting
      },
      finance: {
        monthKey: monthKey(),
        monthlyBudgetCents: preset.budget,
        customCategories: [],
        ledger: preset.ledger.map(function (item) {
          return {
            id: item.id,
            note: item.note,
            amountCents: item.amountCents,
            category: item.category,
            date: item.date,
            source: "seed"
          };
        }),
        pending: [],
        learnedRules: []
      },
      study: {
        weekKey: weekKey(),
        weeklyGoalHours: preset.weeklyGoalHours,
        studyHours: preset.studyHours,
        xpDay: todayISO(0),
        xpToday: 0
      },
      tasks: preset.tasks.map(function (task) {
        return {
          id: task.id,
          title: task.title,
          xp: task.xp,
          done: task.done,
          xpGranted: task.xpGranted,
          substeps: task.substeps.map(function (step) {
            return {
              id: step.id,
              text: step.text,
              done: step.done,
              xp: step.xp,
              xpGranted: step.xpGranted
            };
          })
        };
      }),
      subscriptions: preset.subscriptions.map(function (sub) {
        return {
          id: sub.id,
          name: sub.name,
          costCents: sub.costCents,
          nextChargeDate: sub.nextChargeDate,
          cycle: sub.cycle
        };
      }),
      diary: {
        nowNote: preset.nowNote,
        nowNoteUpdatedAt: "",
        customMoods: [],
        hiddenMoods: [],
        entries: preset.entries.map(function (entry) {
          return {
            id: entry.id,
            date: entry.date,
            mood: entry.mood,
            text: entry.text
          };
        })
      },
      chat: {
        messages: preset.chat.map(function (msg) {
          return {
            id: msg.id,
            role: msg.role,
            text: msg.text,
            time: msg.time,
            kind: "chat",
            silent: false
          };
        })
      },
      messenger: baseMessenger()
    };
  }

  CM.seed = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    CATEGORIES: CATEGORIES,
    CUSTOM_CATEGORY_MAX: CUSTOM_CATEGORY_MAX,
    MOODS: MOODS,
    MOOD_MAX: MOOD_MAX,
    NOW_NOTE_MAX: NOW_NOTE_MAX,
    DIARY_TEXT_MAX: DIARY_TEXT_MAX,
    RULE_TEXT_MAX: RULE_TEXT_MAX,
    ALERT_TEXT_MAX: ALERT_TEXT_MAX,
    CHAT_TEXT_MAX: CHAT_TEXT_MAX,
    CHAT_MESSAGE_CAP: CHAT_MESSAGE_CAP,
    LEARNED_MATCH_MIN: LEARNED_MATCH_MIN,
    LEARNED_MATCH_MAX: LEARNED_MATCH_MAX,
    LEARNED_RULE_CAP: LEARNED_RULE_CAP,
    LEARNED_MATCH_TYPES: LEARNED_MATCH_TYPES,
    SOURCES: SOURCES,
    SCENARIOS: SCENARIOS,
    SKINS: SKINS,
    TABS: TABS,
    CHANNELS: CHANNELS,
    STUDY_XP_PER_HOUR: STUDY_XP_PER_HOUR,
    STUDY_XP_DAILY_CAP: STUDY_XP_DAILY_CAP,
    SUBSTEP_XP: SUBSTEP_XP,
    QUICK_ACTIONS: QUICK_ACTIONS,
    buildScenario: buildScenario,
    todayISO: todayISO,
    monthKey: monthKey,
    weekKey: weekKey,
    nowTime: nowTime,
    yuan: yuan
  };
})();
