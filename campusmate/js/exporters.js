(function () {
  "use strict";

  /*
   * S5 导出与实验载荷（纯函数，无网络、无文件系统依赖）。
   * - 浏览器：挂到 window.CM.exporters，存档页可直接下载 Markdown / SQL 脚本。
   * - Node：server/index.js 通过 require 复用同一套实现，避免前后端两套逻辑。
   */

  var SCENARIO_LABELS = { saver: "平时省钱档", boss: "期末Boss周", rich: "月初爆金币档" };
  var SOURCE_LABELS = {
    seed: "示例",
    manual: "手动",
    nl: "自然语言",
    receipt: "小票模拟",
    quick: "快捷键",
    subscription: "订阅扣费"
  };
  var CHANNEL_LABELS = { feishu: "飞书", qq: "QQ", wechat: "微信" };

  function arr(value) {
    return Array.isArray(value) ? value : [];
  }

  function num(value, fallback) {
    var n = Number(value);
    return Number.isFinite(n) ? n : (Number.isFinite(fallback) ? fallback : 0);
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function stamp(value) {
    var d = value ? new Date(value) : new Date();
    if (Number.isNaN(d.getTime())) d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) +
      " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function localDate(value) {
    var d = value ? new Date(value) : new Date();
    if (Number.isNaN(d.getTime())) d = new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function money(cents) {
    var n = Math.round(num(cents));
    var negative = n < 0;
    var abs = Math.abs(n);
    var whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (negative ? "-¥" : "¥") + whole + "." + pad2(abs % 100);
  }

  function pctText(value) {
    return String(Math.round(num(value) * 10) / 10) + "%";
  }

  function cell(value) {
    return String(value == null ? "" : value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  }

  function dayDiff(iso) {
    if (typeof iso !== "string") return 0;
    var target = new Date(iso + "T12:00:00");
    if (Number.isNaN(target.getTime())) return 0;
    var today = new Date();
    today.setHours(12, 0, 0, 0);
    return Math.round((target.getTime() - today.getTime()) / 86400000);
  }

  function dueText(days) {
    if (days < 0) return "已到期 " + Math.abs(days) + " 天";
    if (days === 0) return "今天扣费";
    return days + " 天后扣款";
  }

  function derive(state) {
    var ledger = arr(state && state.finance && state.finance.ledger);
    var budget = num(state && state.finance && state.finance.monthlyBudgetCents);
    var spent = ledger.reduce(function (sum, item) { return sum + num(item && item.amountCents); }, 0);
    var remaining = budget - spent;
    var hpPct = budget > 0 ? Math.max(0, Math.min(100, (remaining / budget) * 100)) : 0;
    var xp = num(state && state.pet && state.pet.xp);
    var weeklyGoal = num(state && state.study && state.study.weeklyGoalHours);
    var studyHours = num(state && state.study && state.study.studyHours);
    var tasks = arr(state && state.tasks);
    var categories = [];

    ["餐饮", "饮品零食", "学习书本", "交通社交", "订阅其他"].forEach(function (name) {
      var cents = ledger.reduce(function (sum, item) {
        return item && item.category === name ? sum + num(item.amountCents) : sum;
      }, 0);
      categories.push({ name: name, cents: cents, pct: spent > 0 ? (cents / spent) * 100 : 0 });
    });

    return {
      budget: budget,
      spent: spent,
      remaining: remaining,
      hpPct: hpPct,
      level: 1 + Math.floor(Math.max(0, xp) / 100),
      xp: xp,
      weeklyGoal: weeklyGoal,
      studyHours: studyHours,
      expPct: weeklyGoal > 0 ? Math.max(0, Math.min(100, (studyHours / weeklyGoal) * 100)) : 0,
      tasksDone: tasks.filter(function (task) { return task && task.done; }).length,
      tasksTotal: tasks.length,
      categories: categories
    };
  }

  function buildMarkdown(state, opts) {
    var options = opts || {};
    var s = state || {};
    var d = derive(s);
    var generatedAt = options.generatedAt || new Date().toISOString();
    var sourceLabel = options.source || "本地存档 campusmate_trae_v1_state";
    var scenario = (s.settings && s.settings.scenario) || "saver";
    var lines = [];

    lines.push("# CampusMate 存档导出（Markdown）");
    lines.push("");
    lines.push("- 生成时间：" + stamp(generatedAt));
    lines.push("- 数据来源：" + sourceLabel + " · schemaVersion v" + (s.schemaVersion || "未知"));
    lines.push("- 演示档位：" + (SCENARIO_LABELS[scenario] || scenario));
    lines.push("- 说明：金额统一按整数分导出为两位小数；HP、等级、占比、剩余天数均在导出时重新派生，不写回存档。");
    lines.push("- 边界：本地演示数据，不含真实账号、真实推送或云端同步。");
    lines.push("");

    lines.push("## 1. 概览");
    lines.push("");
    lines.push("| 项目 | 数值 |");
    lines.push("| --- | --- |");
    lines.push("| 本月预算 | " + money(d.budget) + " |");
    lines.push("| 本月已花 | " + money(d.spent) + " |");
    lines.push("| 本月剩余 | " + money(d.remaining) + " |");
    lines.push("| HP | " + pctText(d.hpPct) + " |");
    lines.push("| 等级 / EXP | LV " + d.level + " / " + d.xp + " EXP |");
    lines.push("| 本周学习 | " + d.studyHours + "h / " + d.weeklyGoal + "h（" + pctText(d.expPct) + "） |");
    lines.push("| 任务完成 | " + d.tasksDone + " / " + d.tasksTotal + " 项 |");
    lines.push("| 待确认订阅账单 | " + arr(s.finance && s.finance.pending).length + " 笔 |");
    lines.push("| 手动日记 | " + arr(s.diary && s.diary.entries).length + " 条 |");
    lines.push("| 对话记录 | " + arr(s.chat && s.chat.messages).length + " 条 |");
    lines.push("");

    var ledger = arr(s.finance && s.finance.ledger);
    lines.push("## 2. 本月账本（" + ledger.length + " 笔）");
    lines.push("");
    lines.push("| # | 日期 | 事由 | 分类 | 金额 | 来源 |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    ledger.forEach(function (item, index) {
      lines.push("| " + (index + 1) + " | " + cell(item && item.date) + " | " + cell(item && item.note) + " | " +
        cell(item && item.category) + " | " + money(item && item.amountCents) + " | " +
        cell(SOURCE_LABELS[item && item.source] || item.source) + " |");
    });
    if (!ledger.length) lines.push("| - | - | 本月暂无账目 | - | - | - |");
    lines.push("");

    lines.push("## 3. 分类占比");
    lines.push("");
    lines.push("| 分类 | 金额 | 占比 |");
    lines.push("| --- | --- | --- |");
    d.categories.forEach(function (cat) {
      lines.push("| " + cat.name + " | " + money(cat.cents) + " | " + pctText(cat.pct) + " |");
    });
    lines.push("");

    lines.push("## 4. 学习与等级");
    lines.push("");
    lines.push("- 本周学习：" + d.studyHours + "h / 目标 " + d.weeklyGoal + "h");
    lines.push("- 今日学习 XP：" + num(s.study && s.study.xpToday) + "（每日上限 30）");
    lines.push("- EXP：" + d.xp + " · 等级 LV " + d.level);
    lines.push("");

    var pending = arr(s.finance && s.finance.pending);
    lines.push("## 5. 待确认订阅账单（" + pending.length + " 笔）");
    lines.push("");
    if (pending.length) {
      lines.push("| 事由 | 金额 | 扣费日 | 加入时间 |");
      lines.push("| --- | --- | --- | --- |");
      pending.forEach(function (item) {
        lines.push("| " + cell(item && item.name) + " | " + money(item && item.costCents) + " | " +
          cell(item && item.dueDate) + " | " + cell(stamp(item && item.createdAt)) + " |");
      });
    } else {
      lines.push("暂无待确认账单。");
    }
    lines.push("");

    var subs = arr(s.subscriptions).slice().sort(function (a, b) {
      return String(a && a.nextChargeDate).localeCompare(String(b && b.nextChargeDate));
    });
    lines.push("## 6. 订阅扣费计划（" + subs.length + " 项）");
    lines.push("");
    if (subs.length) {
      lines.push("| 订阅 | 金额 | 下次扣费 | 剩余天数 |");
      lines.push("| --- | --- | --- | --- |");
      subs.forEach(function (sub) {
        var days = dayDiff(sub && sub.nextChargeDate);
        lines.push("| " + cell(sub && sub.name) + " | " + money(sub && sub.costCents) + " | " +
          cell(sub && sub.nextChargeDate) + " | " + dueText(days) + " |");
      });
    } else {
      lines.push("暂无订阅。");
    }
    lines.push("");

    lines.push("## 7. 任务与子步骤");
    lines.push("");
    var tasks = arr(s.tasks);
    if (!tasks.length) {
      lines.push("暂无任务。");
    }
    tasks.forEach(function (task, index) {
      lines.push("### 7." + (index + 1) + " " + cell(task && task.title) + "（" +
        (task && task.done ? "已完成" : "进行中") + " · " + num(task && task.xp) + "XP）");
      lines.push("");
      var steps = arr(task && task.substeps);
      if (!steps.length) {
        lines.push("- 暂无子步骤");
      } else {
        steps.forEach(function (step) {
          lines.push("- [" + (step && step.done ? "x" : " ") + "] " + cell(step && step.text) +
            "（+" + num(step && step.xp) + "XP）");
        });
      }
      lines.push("");
    });

    lines.push("## 8. 冒险日记");
    lines.push("");
    lines.push("### 8.1 NOW 纸条");
    lines.push("");
    lines.push("> " + cell(s.diary && s.diary.nowNote));
    lines.push("");
    lines.push("最近更新：" + (s.diary && s.diary.nowNoteUpdatedAt ? stamp(s.diary.nowNoteUpdatedAt) : "未编辑"));
    lines.push("");
    lines.push("### 8.2 手动日记（" + arr(s.diary && s.diary.entries).length + " 条）");
    lines.push("");
    var entries = arr(s.diary && s.diary.entries);
    if (!entries.length) lines.push("暂无手动日记。");
    entries.forEach(function (entry) {
      lines.push("- " + cell(entry && entry.date) + " · 心情「" + cell(entry && entry.mood) + "」：" + cell(entry && entry.text));
    });
    lines.push("");

    var messages = arr(s.chat && s.chat.messages);
    var briefing = (s.messenger && s.messenger.briefing) || {};
    lines.push("## 9. 对话与早报（本地模拟）");
    lines.push("");
    lines.push("- 消息渠道：" + (CHANNEL_LABELS[(s.messenger && s.messenger.channel) || "feishu"] || "飞书") + "（仅本地预览，不真实发送）");
    lines.push("- 最近早报：" + (briefing.date ? briefing.date + (briefing.silent ? " · 静默仅落库" : " · 标注可推送") : "未生成"));
    lines.push("");
    if (messages.length) {
      lines.push("| 时间 | 角色 | 类型 | 内容 |");
      lines.push("| --- | --- | --- | --- |");
      messages.forEach(function (msg) {
        lines.push("| " + cell(msg && msg.time) + " | " + (msg && msg.role === "user" ? "我" : "管家") + " | " +
          (msg && msg.kind === "briefing" ? "早报" : "对话") + " | " + cell(msg && msg.text) + " |");
      });
    } else {
      lines.push("暂无对话记录。");
    }
    lines.push("");

    var rules = arr(s.messenger && s.messenger.rules);
    lines.push("## 10. 长期规矩（" + rules.length + " 条）");
    lines.push("");
    rules.forEach(function (rule) {
      lines.push("- [" + (rule && rule.enabled ? "启用" : "停用") + "] " + cell(rule && rule.text));
    });
    if (!rules.length) lines.push("暂无长期规矩。");
    lines.push("");

    lines.push("---");
    lines.push("");
    lines.push("由 CampusMate S5 导出功能生成（客户端纯本地生成，无网络请求）。");
    lines.push("");

    return lines.join("\n");
  }

  function sqlText(value) {
    return "'" + String(value == null ? "" : value)
      .replace(/\u0000/g, "")
      .replace(/'/g, "''") + "'";
  }

  function sqlInt(value) {
    return String(Math.round(num(value)));
  }

  function buildSqlDump(state, opts) {
    var options = opts || {};
    var s = state || {};
    var d = derive(s);
    var generatedAt = options.generatedAt || new Date().toISOString();
    var lines = [];

    lines.push("-- CampusMate S5 实验性导出：SQLite 建库脚本");
    lines.push("-- 生成时间：" + stamp(generatedAt) + " · schemaVersion v" + (s.schemaVersion || "未知"));
    lines.push("-- 金额字段统一为整数分（_cents INTEGER），日期字段为 ISO 字符串（TEXT）。");
    lines.push("-- 用法：sqlite3 campusmate.sqlite3 < campusmate-export.sql");
    lines.push("-- 脚本可重复执行：先清空业务表，再写入当前快照。");
    lines.push("");
    lines.push("PRAGMA foreign_keys = ON;");
    lines.push("BEGIN TRANSACTION;");
    lines.push("");

    lines.push("CREATE TABLE IF NOT EXISTS campusmate_meta (");
    lines.push("  key TEXT PRIMARY KEY,");
    lines.push("  value TEXT NOT NULL");
    lines.push(");");
    lines.push("");
    lines.push("CREATE TABLE IF NOT EXISTS ledger (");
    lines.push("  id TEXT PRIMARY KEY,");
    lines.push("  note TEXT NOT NULL,");
    lines.push("  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),");
    lines.push("  category TEXT NOT NULL,");
    lines.push("  spent_on TEXT NOT NULL,");
    lines.push("  source TEXT NOT NULL");
    lines.push(");");
    lines.push("");
    lines.push("CREATE TABLE IF NOT EXISTS tasks (");
    lines.push("  id TEXT PRIMARY KEY,");
    lines.push("  title TEXT NOT NULL,");
    lines.push("  xp INTEGER NOT NULL,");
    lines.push("  done INTEGER NOT NULL DEFAULT 0,");
    lines.push("  xp_granted INTEGER NOT NULL DEFAULT 0");
    lines.push(");");
    lines.push("");
    lines.push("CREATE TABLE IF NOT EXISTS task_steps (");
    lines.push("  id TEXT PRIMARY KEY,");
    lines.push("  task_id TEXT NOT NULL REFERENCES tasks(id),");
    lines.push("  text TEXT NOT NULL,");
    lines.push("  xp INTEGER NOT NULL,");
    lines.push("  done INTEGER NOT NULL DEFAULT 0,");
    lines.push("  xp_granted INTEGER NOT NULL DEFAULT 0");
    lines.push(");");
    lines.push("");
    lines.push("CREATE TABLE IF NOT EXISTS subscriptions (");
    lines.push("  id TEXT PRIMARY KEY,");
    lines.push("  name TEXT NOT NULL,");
    lines.push("  cost_cents INTEGER NOT NULL CHECK (cost_cents > 0),");
    lines.push("  next_charge_on TEXT NOT NULL,");
    lines.push("  cycle TEXT NOT NULL");
    lines.push(");");
    lines.push("");
    lines.push("CREATE TABLE IF NOT EXISTS pending_charges (");
    lines.push("  id TEXT PRIMARY KEY,");
    lines.push("  sub_id TEXT,");
    lines.push("  name TEXT NOT NULL,");
    lines.push("  cost_cents INTEGER NOT NULL CHECK (cost_cents > 0),");
    lines.push("  due_on TEXT NOT NULL,");
    lines.push("  created_at TEXT NOT NULL");
    lines.push(");");
    lines.push("");
    lines.push("CREATE TABLE IF NOT EXISTS diary_entries (");
    lines.push("  id TEXT PRIMARY KEY,");
    lines.push("  entry_on TEXT NOT NULL,");
    lines.push("  mood TEXT NOT NULL,");
    lines.push("  text TEXT NOT NULL");
    lines.push(");");
    lines.push("");
    lines.push("CREATE TABLE IF NOT EXISTS chat_messages (");
    lines.push("  id TEXT PRIMARY KEY,");
    lines.push("  role TEXT NOT NULL,");
    lines.push("  text TEXT NOT NULL,");
    lines.push("  time_label TEXT NOT NULL,");
    lines.push("  kind TEXT NOT NULL,");
    lines.push("  silent INTEGER NOT NULL DEFAULT 0");
    lines.push(");");
    lines.push("");
    lines.push("CREATE TABLE IF NOT EXISTS messenger_rules (");
    lines.push("  id TEXT PRIMARY KEY,");
    lines.push("  text TEXT NOT NULL,");
    lines.push("  enabled INTEGER NOT NULL DEFAULT 1");
    lines.push(");");
    lines.push("");
    lines.push("CREATE INDEX IF NOT EXISTS idx_ledger_date ON ledger(spent_on);");
    lines.push("CREATE INDEX IF NOT EXISTS idx_pending_due ON pending_charges(due_on);");
    lines.push("CREATE INDEX IF NOT EXISTS idx_steps_task ON task_steps(task_id);");
    lines.push("");
    lines.push("DELETE FROM campusmate_meta;");
    lines.push("DELETE FROM task_steps;");
    lines.push("DELETE FROM tasks;");
    lines.push("DELETE FROM ledger;");
    lines.push("DELETE FROM pending_charges;");
    lines.push("DELETE FROM subscriptions;");
    lines.push("DELETE FROM diary_entries;");
    lines.push("DELETE FROM chat_messages;");
    lines.push("DELETE FROM messenger_rules;");
    lines.push("");

    var meta = [
      ["schema_version", String(s.schemaVersion || "")],
      ["exported_at", generatedAt],
      ["scenario", (s.settings && s.settings.scenario) || "saver"],
      ["monthly_budget_cents", sqlInt(d.budget)],
      ["spent_cents", sqlInt(d.spent)],
      ["remaining_cents", sqlInt(d.remaining)],
      ["pet_xp", sqlInt(d.xp)],
      ["pet_level", sqlInt(d.level)],
      ["study_hours", String(num(s.study && s.study.studyHours))],
      ["weekly_goal_hours", String(num(s.study && s.study.weeklyGoalHours))],
      ["now_note", (s.diary && s.diary.nowNote) || ""],
      ["messenger_channel", (s.messenger && s.messenger.channel) || "feishu"],
      ["briefing_date", (s.messenger && s.messenger.briefing && s.messenger.briefing.date) || ""]
    ];
    meta.forEach(function (pair) {
      lines.push("INSERT INTO campusmate_meta (key, value) VALUES (" + sqlText(pair[0]) + ", " + sqlText(pair[1]) + ");");
    });
    lines.push("");

    arr(s.tasks).forEach(function (task) {
      lines.push("INSERT INTO tasks (id, title, xp, done, xp_granted) VALUES (" +
        sqlText(task && task.id) + ", " + sqlText(task && task.title) + ", " + sqlInt(task && task.xp) + ", " +
        (task && task.done ? 1 : 0) + ", " + (task && task.xpGranted ? 1 : 0) + ");");
      arr(task && task.substeps).forEach(function (step) {
        lines.push("INSERT INTO task_steps (id, task_id, text, xp, done, xp_granted) VALUES (" +
          sqlText(step && step.id) + ", " + sqlText(task && task.id) + ", " + sqlText(step && step.text) + ", " +
          sqlInt(step && step.xp) + ", " + (step && step.done ? 1 : 0) + ", " + (step && step.xpGranted ? 1 : 0) + ");");
      });
    });
    lines.push("");

    arr(s.finance && s.finance.ledger).forEach(function (item) {
      lines.push("INSERT INTO ledger (id, note, amount_cents, category, spent_on, source) VALUES (" +
        sqlText(item && item.id) + ", " + sqlText(item && item.note) + ", " + sqlInt(item && item.amountCents) + ", " +
        sqlText(item && item.category) + ", " + sqlText(item && item.date) + ", " + sqlText(item && item.source) + ");");
    });
    lines.push("");

    arr(s.finance && s.finance.pending).forEach(function (item) {
      lines.push("INSERT INTO pending_charges (id, sub_id, name, cost_cents, due_on, created_at) VALUES (" +
        sqlText(item && item.id) + ", " + sqlText(item && item.subId) + ", " + sqlText(item && item.name) + ", " +
        sqlInt(item && item.costCents) + ", " + sqlText(item && item.dueDate) + ", " + sqlText(item && item.createdAt) + ");");
    });
    lines.push("");

    arr(s.subscriptions).forEach(function (sub) {
      lines.push("INSERT INTO subscriptions (id, name, cost_cents, next_charge_on, cycle) VALUES (" +
        sqlText(sub && sub.id) + ", " + sqlText(sub && sub.name) + ", " + sqlInt(sub && sub.costCents) + ", " +
        sqlText(sub && sub.nextChargeDate) + ", " + sqlText(sub && sub.cycle) + ");");
    });
    lines.push("");

    arr(s.diary && s.diary.entries).forEach(function (entry) {
      lines.push("INSERT INTO diary_entries (id, entry_on, mood, text) VALUES (" +
        sqlText(entry && entry.id) + ", " + sqlText(entry && entry.date) + ", " + sqlText(entry && entry.mood) + ", " +
        sqlText(entry && entry.text) + ");");
    });
    lines.push("");

    arr(s.chat && s.chat.messages).forEach(function (msg) {
      lines.push("INSERT INTO chat_messages (id, role, text, time_label, kind, silent) VALUES (" +
        sqlText(msg && msg.id) + ", " + sqlText(msg && msg.role) + ", " + sqlText(msg && msg.text) + ", " +
        sqlText(msg && msg.time) + ", " + sqlText(msg && msg.kind) + ", " + (msg && msg.silent ? 1 : 0) + ");");
    });
    lines.push("");

    arr(s.messenger && s.messenger.rules).forEach(function (rule) {
      lines.push("INSERT INTO messenger_rules (id, text, enabled) VALUES (" +
        sqlText(rule && rule.id) + ", " + sqlText(rule && rule.text) + ", " + (rule && rule.enabled ? 1 : 0) + ");");
    });
    lines.push("");

    lines.push("COMMIT;");
    lines.push("");

    return lines.join("\n");
  }

  function buildWebhookPayload(state, opts) {
    var options = opts || {};
    var s = state || {};
    var d = derive(s);
    var channel = (s.messenger && s.messenger.channel) || "feishu";
    var pending = arr(s.finance && s.finance.pending);
    var subs = arr(s.subscriptions);
    var urgent = subs.filter(function (sub) { return dayDiff(sub && sub.nextChargeDate) <= 3; });
    var digest = [
      "本月生活费剩余 " + money(d.remaining) + "（预算 " + money(d.budget) + "，已花 " + money(d.spent) + "）",
      urgent.length
        ? "临期扣费 " + urgent.length + " 项，最近一笔「" + urgent[0].name + "」" + money(urgent[0].costCents) + "，" + dueText(dayDiff(urgent[0].nextChargeDate))
        : "3 天内暂无订阅扣费",
      "任务完成 " + d.tasksDone + "/" + d.tasksTotal + " 项，本周学习 " + d.studyHours + "h / " + d.weeklyGoal + "h"
    ];

    return {
      experimental: true,
      event: "campusmate.digest.experimental",
      delivery: "local-preview-only",
      note: "实验性接口：仅生成本地预览载荷，不接第三方推送，也不会发起任何网络请求。",
      generatedAt: options.generatedAt || new Date().toISOString(),
      schemaVersion: s.schemaVersion || null,
      channel: channel,
      channelLabel: CHANNEL_LABELS[channel] || channel,
      summary: {
        budgetCents: d.budget,
        spentCents: d.spent,
        remainingCents: d.remaining,
        hpPct: Math.round(d.hpPct),
        level: d.level,
        xp: d.xp,
        tasksDone: d.tasksDone,
        tasksTotal: d.tasksTotal,
        studyHours: d.studyHours,
        weeklyGoalHours: d.weeklyGoal,
        pendingCharges: pending.length,
        urgentSubscriptions: urgent.length
      },
      digest: digest,
      signature: "<未配置签名密钥 · 仅占位>"
    };
  }

  var api = {
    money: money,
    derive: derive,
    buildMarkdown: buildMarkdown,
    buildSqlDump: buildSqlDump,
    buildWebhookPayload: buildWebhookPayload,
    localDate: localDate
  };

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined") {
    var CM = (window.CM = window.CM || {});
    CM.exporters = api;
  }
})();
