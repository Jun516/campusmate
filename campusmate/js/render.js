(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var CHART_HEX = ["#E2725B", "#E3A93E", "#4C8FC4", "#8A6BB1", "#2E8B6E"];

  var MASCOTS = {
    cat: { name: "小团子猫", fur: "#63B08D", furDark: "#2C6B51", light: "#EBF8F0", cheek: "#F0A6A0", outline: "#20342A" },
    shiba: { name: "柴柴丸", fur: "#E39A5C", furDark: "#B96F34", light: "#FFF1E1", cheek: "#F0BC9A", outline: "#3A2618" },
    owl: { name: "夜枭", fur: "#6E9FBE", furDark: "#3F6C8A", light: "#EDF6FB", cheek: "#E8B03C", outline: "#1F3140" }
  };

  function esc(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function money(cents) {
    var n = Number(cents);
    if (!Number.isFinite(n)) return "¥—";
    var negative = n < 0;
    var text = (Math.abs(Math.round(n)) / 100).toLocaleString("zh-CN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    return (negative ? "-¥" : "¥") + text;
  }

  function hours(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) return "0";
    return (Math.round(n * 10) / 10).toString();
  }

  function clampPct(value) {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(100, value));
  }

  function pctText(value) {
    if (!Number.isFinite(value)) return "0%";
    return (Math.round(value * 10) / 10).toString() + "%";
  }

  function shortDate(iso) {
    if (typeof iso !== "string" || iso.length < 10) return "--";
    return iso.slice(5, 10);
  }

  function formatStamp(value) {
    var d = value ? new Date(value) : new Date();
    if (Number.isNaN(d.getTime())) return "未知";
    function p(n) { return String(n).padStart(2, "0"); }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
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
    var ledger = state.finance.ledger;
    var today = seed.todayISO(0);
    // S7.2：本月统计只汇总 date 以当月 YYYY-MM 开头的账目，历史月份仍保留在存档里。
    var monthKey = today.slice(0, 7);
    var monthLedger = ledger.filter(function (item) {
      return String(item.date || "").slice(0, 7) === monthKey;
    });
    var spent = monthLedger.reduce(function (sum, item) { return sum + item.amountCents; }, 0);
    var budget = state.finance.monthlyBudgetCents;
    var remaining = budget - spent;
    var hpPct = budget > 0 ? clampPct((remaining / budget) * 100) : 0;
    var hpClass = hpPct < 20 ? "hp-low" : hpPct < 40 ? "hp-warn" : "";

    var doneTasks = state.tasks.filter(function (t) { return t.done; }).length;
    var doneSubsteps = state.tasks.reduce(function (sum, t) {
      return sum + t.substeps.filter(function (s) { return s.done; }).length;
    }, 0);

    var xp = state.pet.xp;
    var level = 1 + Math.floor(xp / 100);
    var goal = state.study.weeklyGoalHours;
    var expPct = goal > 0 ? clampPct((state.study.studyHours / goal) * 100) : 0;

    var subs = state.subscriptions
      .map(function (sub) {
        return {
          id: sub.id,
          name: sub.name,
          costCents: sub.costCents,
          nextChargeDate: sub.nextChargeDate,
          cycle: sub.cycle === "year" ? "year" : "month",
          daysLeft: dayDiff(sub.nextChargeDate)
        };
      })
      .sort(function (a, b) { return a.daysLeft - b.daysLeft; });

    var urgent = subs.filter(function (sub) { return sub.daysLeft <= 3; }).length;

    // S7.3：分类统计覆盖「内置 + 自定义」，超出内置调色板时循环取色。
    var customCategories = Array.isArray(state.finance.customCategories) ? state.finance.customCategories : [];
    var categoryNames = seed.CATEGORIES.slice();
    customCategories.forEach(function (name) {
      var value = typeof name === "string" ? name.trim() : "";
      if (value && categoryNames.indexOf(value) < 0) categoryNames.push(value);
    });

    var categories = categoryNames.map(function (name, index) {
      var cents = monthLedger.reduce(function (sum, item) {
        return item.category === name ? sum + item.amountCents : sum;
      }, 0);
      return {
        name: name,
        color: CHART_HEX[index % CHART_HEX.length],
        cents: cents,
        pct: spent > 0 ? (cents / spent) * 100 : 0
      };
    });

    var todayItems = ledger.filter(function (item) { return item.date === today; });
    var todaySpend = todayItems.reduce(function (sum, item) { return sum + item.amountCents; }, 0);
    var todayTop = "暂无";
    var todayTopCents = 0;
    categoryNames.forEach(function (name) {
      var cents = todayItems.reduce(function (sum, item) {
        return item.category === name ? sum + item.amountCents : sum;
      }, 0);
      if (cents > todayTopCents) {
        todayTopCents = cents;
        todayTop = name;
      }
    });
    var totalSteps = state.tasks.reduce(function (sum, task) { return sum + task.substeps.length; }, 0);

    var summary = {
      date: today,
      spendCents: todaySpend,
      count: todayItems.length,
      topCategory: todayTop,
      topCategoryCents: todayTopCents,
      tasksDone: doneTasks,
      tasksTotal: state.tasks.length,
      stepsDone: doneSubsteps,
      stepsTotal: totalSteps,
      studyHours: state.study.studyHours,
      xpToday: Math.max(0, Number(state.study.xpToday) || 0),
      manualCount: state.diary.entries.filter(function (entry) { return entry.date === today; }).length,
      nowUpdatedAt: state.diary.nowNoteUpdatedAt || ""
    };

    return {
      spent: spent,
      budget: budget,
      remaining: remaining,
      hpPct: hpPct,
      hpClass: hpClass,
      monthKey: monthKey,
      monthCount: monthLedger.length,
      ledgerTotal: ledger.length,
      completed: doneTasks + doneSubsteps,
      level: level,
      xp: xp,
      weeklyGoal: goal,
      studyHours: state.study.studyHours,
      expPct: expPct,
      subscriptions: subs,
      urgentCount: urgent,
      categories: categories,
      categoryNames: categoryNames,
      customCategories: customCategories,
      summary: summary,
      diaryCount: state.diary.entries.length,
      ruleTotal: state.messenger.rules.length,
      ruleEnabled: state.messenger.rules.filter(function (rule) { return rule.enabled; }).length,
      pendingCount: Array.isArray(state.finance.pending) ? state.finance.pending.length : 0,
      learnedRules: Array.isArray(state.finance.learnedRules) ? state.finance.learnedRules : [],
      learnedRuleTotal: Array.isArray(state.finance.learnedRules) ? state.finance.learnedRules.length : 0,
      learnedRuleEnabled: Array.isArray(state.finance.learnedRules)
        ? state.finance.learnedRules.filter(function (rule) { return rule.enabled; }).length
        : 0,
      briefing: state.messenger.briefing || { date: "", at: "", silent: false, channel: state.messenger.channel }
    };
  }

  /*
   * S7.1 每日简报正文（纯函数）：浏览器预览与服务端定时推送共用同一套统计口径。
   * 所有金额 / 笔数 / 进度都来自 derive(state)，不另写金额计算规则。
   */
  function briefLines(state) {
    var d = derive(state);
    var s = d.summary;
    var urgent = d.subscriptions.filter(function (sub) { return sub.daysLeft <= 3; });
    var urgentLine = "3 天内暂无订阅扣费";
    if (urgent.length === 1) {
      urgentLine = "临期扣费：" + urgent[0].name + " " + money(urgent[0].costCents) + "，" + dueText(urgent[0].daysLeft);
    } else if (urgent.length > 1) {
      urgentLine = "临期扣费 " + urgent.length + " 项：" + urgent.slice(0, 3).map(function (sub) {
        return sub.name + " " + dueText(sub.daysLeft);
      }).join("；") + (urgent.length > 3 ? " 等" : "");
    }
    return [
      "本月生活费剩余 " + money(d.remaining) + "（总预算 " + money(d.budget) + "）",
      "今日支出 " + money(s.spendCents) + " · " + s.count + " 笔",
      urgentLine,
      "任务完成 " + s.tasksDone + "/" + s.tasksTotal + " 项，子步骤 " + s.stepsDone + "/" + s.stepsTotal,
      "本周学习 " + hours(s.studyHours) + "h / " + hours(d.weeklyGoal) + "h"
    ].concat(briefRuleLines(state));
  }

  // S7.5：启用中的长期规矩作为「我的关注」追加在简报末尾；纯展示，不做条件执行。
  var BRIEF_RULE_LIMIT = 5;

  function briefRuleLines(state) {
    var rules = state && state.messenger && Array.isArray(state.messenger.rules) ? state.messenger.rules : [];
    var enabled = [];
    rules.forEach(function (rule) {
      if (!rule || rule.enabled !== true) return;
      // 折叠连续换行与多余空白，避免一条规矩破坏飞书消息的多行结构。
      var text = typeof rule.text === "string" ? rule.text.replace(/\s+/g, " ").trim() : "";
      if (!text) return;
      enabled.push(text);
    });
    if (!enabled.length) return [];

    var lines = ["📌 我的关注"];
    enabled.slice(0, BRIEF_RULE_LIMIT).forEach(function (text) {
      lines.push("- " + text);
    });
    if (enabled.length > BRIEF_RULE_LIMIT) {
      lines.push("……等 " + enabled.length + " 条，可在 CampusMate 查看全部");
    }
    return lines;
  }

  function mascotSvg(skin) {
    var p = MASCOTS[skin] || MASCOTS.cat;
    var rects = [];

    function add(x, y, w, h, fill) {
      rects.push('<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + fill + '"/>');
    }

    if (skin === "owl") {
      add(3, 2, 4, 4, p.outline);
      add(17, 2, 4, 4, p.outline);
      add(4, 4, 16, 15, p.outline);
      add(5, 5, 14, 13, p.fur);
      add(2, 12, 3, 6, p.furDark);
      add(19, 12, 3, 6, p.furDark);
      add(6, 8, 5, 5, p.light);
      add(13, 8, 5, 5, p.light);
      add(7, 9, 2, 2, p.outline);
      add(14, 9, 2, 2, p.outline);
      add(7, 9, 1, 1, "#FFFFFF");
      add(14, 9, 1, 1, "#FFFFFF");
      add(11, 13, 2, 2, p.cheek);
      add(11, 15, 2, 1, "#B57C18");
      add(8, 18, 3, 2, p.cheek);
      add(13, 18, 3, 2, p.cheek);
    } else if (skin === "shiba") {
      add(3, 1, 2, 3, p.outline);
      add(2, 4, 3, 3, p.outline);
      add(2, 7, 5, 2, p.outline);
      add(19, 1, 2, 3, p.outline);
      add(19, 4, 3, 3, p.outline);
      add(17, 7, 5, 2, p.outline);
      add(4, 2, 1, 3, p.fur);
      add(3, 5, 1, 2, p.fur);
      add(19, 2, 1, 3, p.fur);
      add(20, 5, 1, 2, p.fur);
      add(3, 7, 18, 13, p.outline);
      add(4, 8, 16, 11, p.fur);
      add(6, 14, 12, 5, p.light);
      add(8, 10, 2, 3, p.outline);
      add(14, 10, 2, 3, p.outline);
      add(8, 10, 1, 1, "#FFFFFF");
      add(14, 10, 1, 1, "#FFFFFF");
      add(11, 14, 3, 2, p.outline);
      add(12, 16, 1, 2, p.outline);
      add(4, 14, 2, 2, p.cheek);
      add(18, 14, 2, 2, p.cheek);
      add(7, 9, 2, 1, p.light);
      add(15, 9, 2, 1, p.light);
    } else {
      add(3, 1, 5, 5, p.outline);
      add(16, 1, 5, 5, p.outline);
      add(4, 2, 3, 4, p.fur);
      add(17, 2, 3, 4, p.fur);
      add(3, 6, 18, 14, p.outline);
      add(4, 7, 16, 12, p.fur);
      add(4, 13, 3, 5, p.furDark);
      add(17, 13, 3, 5, p.furDark);
      add(8, 15, 8, 4, p.light);
      add(8, 10, 3, 4, p.outline);
      add(13, 10, 3, 4, p.outline);
      add(9, 11, 1, 1, "#FFFFFF");
      add(14, 11, 1, 1, "#FFFFFF");
      add(11, 14, 2, 2, p.cheek);
      add(11, 16, 2, 1, p.outline);
      add(0, 14, 3, 1, p.furDark);
      add(21, 14, 3, 1, p.furDark);
      add(0, 16, 3, 1, p.furDark);
      add(21, 16, 3, 1, p.furDark);
    }

    return '<svg viewBox="0 0 24 24" role="img" aria-label="' + esc(p.name) + '" shape-rendering="crispEdges" focusable="false">' +
      rects.join("") +
      "</svg>";
  }

  function donutSvg(categories) {
    var offset = 0;
    var segments = categories.filter(function (cat) { return cat.cents > 0; }).map(function (cat) {
      var seg = '<circle cx="21" cy="21" r="15.9155" fill="none" stroke="' + cat.color +
        '" stroke-width="8" pathLength="100" stroke-dasharray="' + cat.pct.toFixed(3) + " " + (100 - cat.pct).toFixed(3) +
        '" stroke-dashoffset="' + (-offset).toFixed(3) + '" transform="rotate(-90 21 21)"></circle>';
      offset += cat.pct;
      return seg;
    }).join("");

    return '<svg viewBox="0 0 42 42" role="img" aria-label="本月支出分类占比">' +
      '<circle cx="21" cy="21" r="15.9155" fill="none" style="stroke: var(--screen-tint)" stroke-width="8"></circle>' +
      segments +
      "</svg>";
  }

  function badge(text, tone) {
    return '<span class="px-badge' + (tone ? " " + tone : "") + '">' + esc(text) + "</span>";
  }

  function cardHead(title, badgeHtml) {
    return '<div class="card-head"><h2 class="card-title">' + esc(title) + "</h2>" + (badgeHtml || "") + "</div>";
  }

  // S7.3：NOW 纸条标题前加暖金星标，比普通卡片标题更醒目（不改保存 / 字数 / 撤销逻辑）。
  function nowCardHead(title, badgeHtml) {
    return '<div class="card-head"><h2 class="card-title now-title">' +
      '<span class="now-star" aria-hidden="true">★</span>' + esc(title) + "</h2>" + (badgeHtml || "") + "</div>";
  }

  function renderStatus(state, d) {
    var pet = MASCOTS[state.settings.skin] || MASCOTS.cat;
    var pendingList = Array.isArray(state.finance.pending) ? state.finance.pending : [];
    var pendingSubIds = Object.create(null);
    pendingList.forEach(function (item) { pendingSubIds[item.subId] = true; });

    var renewalRows = d.subscriptions.map(function (sub) {
      var urgent = sub.daysLeft <= 3;
      var due = sub.daysLeft <= 0;
      var inPending = Boolean(pendingSubIds[sub.id]);
      var cycleLabel = sub.cycle === "year" ? "每年" : "每月";
      var tail = inPending
        ? badge("待确认", "warn")
        : due
          ? '<button type="button" class="mini-btn" data-pending-add="' + esc(sub.id) + '" aria-label="把订阅加入待确认：' + esc(sub.name) + '">加入待确认</button>'
          : badge(urgent ? "≤3天" : "已排期", urgent ? "warn" : "muted");
      // S7.2：有待确认账单时禁用删除，避免产生孤儿待确认账单。
      var delBtn = inPending
        ? '<button type="button" class="row-x" disabled aria-label="该订阅有待确认账单，请先确认入账或忽略">×</button>'
        : '<button type="button" class="row-x" data-del-sub="' + esc(sub.id) + '" aria-label="删除订阅：' + esc(sub.name) + '">×</button>';
      return '<li class="sub-row' + (due ? " is-due" : urgent ? " is-urgent" : "") + '" data-sub-row="' + esc(sub.id) + '">' +
        '<span class="sub-main">' +
          '<span class="sub-name">' + esc(sub.name) + "</span>" +
          '<span class="sub-meta">' + esc(money(sub.costCents)) + " · " + esc(cycleLabel) + " · " +
            esc(dueText(sub.daysLeft)) + ' · <span class="sub-date">' + esc(shortDate(sub.nextChargeDate)) + "</span></span>" +
        "</span>" +
        '<span class="sub-side">' + tail + delBtn + "</span>" +
      "</li>";
    }).join("");

    var pendingRows = pendingList.map(function (item) {
      return '<li class="pending-row">' +
        '<span class="pending-main">' +
          '<span class="pending-name">' + esc(item.name) + "</span>" +
          '<span class="pending-meta">' + esc(money(item.costCents)) + " · 到期 " + esc(shortDate(item.dueDate)) + " · 待确认</span>" +
        "</span>" +
        '<span class="pending-actions">' +
          '<button type="button" class="mini-btn" data-pending-confirm="' + esc(item.id) + '" aria-label="确认入账：' + esc(item.name) + '">确认入账</button>' +
          '<button type="button" class="row-x" data-pending-dismiss="' + esc(item.id) + '" aria-label="忽略待确认账单：' + esc(item.name) + '">×</button>' +
        "</span>" +
      "</li>";
    }).join("");

    var legendRows = d.categories.map(function (cat) {
      return '<li class="legend-item">' +
        '<span class="legend-left"><span class="dot" style="background:' + cat.color + '"></span>' +
        '<span class="legend-name">' + esc(cat.name) + "</span></span>" +
        '<span class="legend-right"><span class="legend-amount">' + esc(money(cat.cents)) + "</span>" +
        '<span class="legend-pct">' + (d.spent > 0 ? pctText(cat.pct) : "—") + "</span></span>" +
      "</li>";
    }).join("");

    var urgentBadge = badge(d.urgentCount + " 项 ≤3天", d.urgentCount > 0 ? "warn" : "ok");

    return '<div class="status-grid">' +
      '<article class="hero-card">' +
        '<div class="hero-top">' +
          '<div class="mascot-frame">' + mascotSvg(state.settings.skin) + "</div>" +
          '<div class="hero-stats">' +
            '<div class="hero-head">' +
              '<h2 class="hero-name">' + esc(pet.name) + "</h2>" +
              '<span class="lv-badge">LV.' + d.level + " · " + d.xp + "XP</span>" +
              '<span class="done-badge">累计完成 ' + d.completed + " 项</span>" +
            "</div>" +
            '<div class="bar-row">' +
              '<div class="bar-label"><span>HP · 本月剩余生活费</span>' +
              '<span class="bar-value">' + esc(money(d.remaining)) + " / " + esc(money(d.budget)) + "</span></div>" +
              '<div class="bar-track" role="progressbar" aria-label="本月剩余生活费" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(d.hpPct) + '">' +
                '<div class="bar-fill ' + d.hpClass + '" style="width:' + d.hpPct.toFixed(2) + '%"></div>' +
              "</div>" +
            "</div>" +
            '<details class="budget-edit" id="budgetFormWrap">' +
              '<summary class="mini-btn">修改本月生活费预算</summary>' +
              '<form class="budget-form" id="budgetForm" autocomplete="off">' +
                '<label class="form-label" for="budgetAmount">预算金额（元）</label>' +
                '<input type="text" class="px-input" id="budgetAmount" inputmode="decimal" value="' +
                  esc((d.budget / 100).toFixed(2)) + '" aria-label="本月生活费预算金额">' +
                '<button type="submit" class="px-btn" id="budgetSaveBtn">保存预算</button>' +
              "</form>" +
              '<p class="card-note">保存后立即影响 HP、本月剩余、每日简报与预警评估；只修改当前单一月预算，可在下方撤销一步。</p>' +
            "</details>" +
            '<div class="bar-row">' +
              '<div class="bar-label"><span>EXP · 本周学习进度</span>' +
              '<span class="bar-value">' + esc(hours(d.studyHours)) + "h / " + esc(hours(d.weeklyGoal)) + "h</span></div>" +
              '<div class="bar-track" role="progressbar" aria-label="本周学习进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(d.expPct) + '">' +
                '<div class="bar-fill exp" style="width:' + d.expPct.toFixed(2) + '%"></div>' +
              "</div>" +
            "</div>" +
          "</div>" +
        "</div>" +
        '<div class="rpg-dialogue">' +
          '<span class="dialogue-speaker">' + esc(pet.name) + "</span>" +
          '<p class="dialogue-text">' + esc(state.pet.greeting) + '<span class="dialogue-cursor" aria-hidden="true">▼</span></p>' +
        "</div>" +
      "</article>" +

      '<article class="px-card">' +
        cardHead("续费预警卷轴", urgentBadge) +
        '<ul class="renewal-list" data-scroll-key="renewal">' + (renewalRows || '<li class="empty-note">暂无订阅</li>') + "</ul>" +
        '<details class="sub-add-box">' +
          "<summary>新增订阅 " + badge("规划数据 · 可撤销", "honest") + "</summary>" +
          '<form class="sub-add-form" id="subForm" autocomplete="off">' +
            '<div class="form-field is-note">' +
              '<label class="form-label" for="subName">名称</label>' +
              '<input type="text" class="px-input" id="subName" maxlength="' + CM.model.SUB_NAME_MAX +
                '" placeholder="例：视频平台学生会员">' +
            "</div>" +
            '<div class="form-field is-amount">' +
              '<label class="form-label" for="subAmount">金额（元）</label>' +
              '<input type="text" class="px-input" id="subAmount" inputmode="decimal" placeholder="15.00">' +
            "</div>" +
            '<div class="form-field is-date">' +
              '<label class="form-label" for="subDate">下次扣费日</label>' +
              '<input type="date" class="px-input" id="subDate" value="' + esc(seed.todayISO(7)) + '">' +
            "</div>" +
            '<div class="form-field is-cat">' +
              '<label class="form-label" for="subCycle">周期</label>' +
              '<select class="px-select" id="subCycle">' +
                '<option value="month">每月</option><option value="year">每年</option>' +
              "</select>" +
            "</div>" +
            '<button type="submit" class="px-btn primary" id="subSubmit">添加订阅</button>' +
          "</form>" +
        "</details>" +
        '<div class="pending-block">' +
          '<div class="pending-head"><span class="pending-title">订阅待确认账单</span>' +
            badge(pendingList.length + " 笔待确认", pendingList.length ? "warn" : "muted") + "</div>" +
          '<p class="card-note">到期订阅先进待确认流，确认后才写入账本（来源「订阅扣费」）并推进下次扣费日；忽略属破坏性操作，可单步撤销且不推进日期。</p>' +
          '<ul class="pending-list" data-scroll-key="pending">' + (pendingRows || '<li class="empty-note">暂无待确认账单</li>') + "</ul>" +
          '<div class="pending-foot">' +
            '<button type="button" class="px-btn" id="pendingSyncBtn">检查到期订阅</button>' +
            '<span class="pending-hint">本地规则判定，不连接真实支付。</span>' +
          "</div>" +
        "</div>" +
      "</article>" +

      '<article class="px-card">' +
        cardHead("本月支出分布", badge("已花 " + money(d.spent), "ok")) +
        '<div class="chart-row">' +
          '<div class="donut-wrap">' + donutSvg(d.categories) +
            '<div class="donut-center"><span class="donut-caption">本月已花</span>' +
            '<span class="donut-total">' + esc(money(d.spent)) + "</span></div>" +
          "</div>" +
          '<ul class="legend-list">' + legendRows + "</ul>" +
        "</div>" +
      "</article>" +

      '<article class="px-card span-all">' +
        nowCardHead("本周主线纸条 · NOW.md", badge("只读预览 · 冒险日记可编辑", "muted")) +
        '<textarea class="now-textarea" readonly aria-readonly="true" aria-label="本周主线纸条，只读预览">' + esc(state.diary.nowNote) + "</textarea>" +
        '<div class="now-foot">' +
          '<span class="now-stamp">最近更新：' + esc(d.summary.nowUpdatedAt ? formatStamp(d.summary.nowUpdatedAt) : "尚未在本次存档中编辑") + "</span>" +
          '<button type="button" class="px-btn" data-goto-tab="diary">去编辑 NOW</button>' +
        "</div>" +
        '<p class="card-note now-foot">编辑与最近更新时间见「冒险日记」页，修改后立即落库。</p>' +
      "</article>" +
    "</div>";
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  // S7.3：账本月份切换（YYYY-MM）。禁止未来月份，默认跟随真实当前月。
  function safeLedgerMonth(ctx, currentMonth) {
    var view = ctx && typeof ctx.ledgerMonth === "string" ? ctx.ledgerMonth : "";
    if (!/^\d{4}-\d{2}$/.test(view) || view > currentMonth) return currentMonth;
    return view;
  }

  function shiftMonthKey(key, delta) {
    var parts = String(key || "").split("-");
    var probe = new Date(Number(parts[0]), Number(parts[1]) - 1 + delta, 1);
    if (Number.isNaN(probe.getTime())) return key;
    return probe.getFullYear() + "-" + pad2(probe.getMonth() + 1);
  }

  function renderQuests(state, d, ctx) {
    // S7.3：月份切换只影响账本列表与该月小计，不改变状态页 / 预算 / 环形图使用的真实本月口径。
    var currentMonth = d.monthKey;
    var viewMonth = safeLedgerMonth(ctx, currentMonth);
    var isHistoryMonth = viewMonth !== currentMonth;
    var monthItems = state.finance.ledger.filter(function (item) {
      return String(item.date || "").slice(0, 7) === viewMonth;
    });
    var viewSpent = monthItems.reduce(function (sum, item) { return sum + item.amountCents; }, 0);
    var prevMonth = shiftMonthKey(viewMonth, -1);
    var nextMonth = shiftMonthKey(viewMonth, 1);
    var canNext = nextMonth <= currentMonth;
    var monthBar = '<div class="month-bar" aria-label="账本月份切换">' +
        '<button type="button" class="mini-btn" data-ledger-month="' + esc(prevMonth) + '" aria-label="查看上一月账目">‹ 上一月</button>' +
        '<span class="month-label">' + esc(viewMonth) + (isHistoryMonth ? ' <span class="month-tag">历史</span>' : "") + "</span>" +
        '<button type="button" class="mini-btn" data-ledger-month="' + esc(nextMonth) + '"' +
          (canNext ? "" : " disabled") + ' aria-label="查看下一月账目">下一月 ›</button>' +
        (isHistoryMonth
          ? '<button type="button" class="mini-btn" data-ledger-month="' + esc(currentMonth) + '">回到本月</button>'
          : "") +
      "</div>";
    var ledgerRows = monthItems.map(function (item) {
      var source = seed.SOURCES[item.source] || "示例";
      return '<li class="ledger-row" data-ledger-row="' + esc(item.id) + '">' +
        '<span class="ledger-cat">' + esc(item.category) + "</span>" +
        '<span class="ledger-main"><span class="ledger-note">' + esc(item.note) + "</span>" +
        '<span class="ledger-date">' + esc(item.date) + " · " + esc(source) + "</span></span>" +
        '<span class="ledger-amt">' + esc(money(item.amountCents)) + "</span>" +
        '<button type="button" class="row-x" data-del-ledger="' + esc(item.id) + '" aria-label="删除账目：' + esc(item.note) + '">×</button>' +
      "</li>";
    }).join("");

    // S7.3：分类下拉统一使用「内置 + 自定义」。
    var categoryOptions = d.categoryNames.map(function (name) {
      return '<option value="' + esc(name) + '">' + esc(name) + "</option>";
    }).join("");

    // S7.3：任务折叠状态只存在于前端会话内存（ctx.collapsedTasks），刷新后默认展开。
    var collapsedMap = ctx && ctx.collapsedTasks ? ctx.collapsedTasks : {};
    var taskRows = state.tasks.map(function (task) {
      var hasSteps = task.substeps.length > 0;
      var collapsed = hasSteps && Boolean(collapsedMap[task.id]);
      var steps = task.substeps.map(function (step) {
        return '<div class="substep-row" data-step-row="' + esc(step.id) + '" data-step-task="' + esc(task.id) + '">' +
          '<input type="checkbox" data-step-toggle="' + esc(step.id) + '" data-step-task="' + esc(task.id) + '"' +
            (step.done ? " checked" : "") + ' aria-label="子步骤：' + esc(step.text) + '">' +
          '<span class="substep-text' + (step.done ? " task-done" : "") + '">' + esc(step.text) + "</span>" +
          '<span class="substep-xp">' + (step.xpGranted ? "已领XP" : "+" + step.xp + "XP") + "</span>" +
          '<button type="button" class="row-x" data-del-step="' + esc(step.id) + '" data-step-task="' + esc(task.id) +
            '" aria-label="删除子步骤：' + esc(step.text) + '">×</button>' +
        "</div>";
      }).join("");

      return '<li class="task-row' + (task.done ? " is-done" : "") + '" data-task-row="' + esc(task.id) + '">' +
        '<div class="task-head">' +
          '<label class="task-check-label">' +
            '<input type="checkbox" data-task-toggle="' + esc(task.id) + '"' + (task.done ? " checked" : "") + ' aria-label="任务：' + esc(task.title) + '">' +
            '<span class="task-title' + (task.done ? " task-done" : "") + '">' + esc(task.title) + "</span>" +
          "</label>" +
          '<span class="task-side">' +
            badge(task.xpGranted ? "已领XP" : "+" + task.xp + "XP", task.xpGranted ? "ok" : "") +
            (hasSteps
              ? '<button type="button" class="mini-btn task-collapse" data-task-collapse="' + esc(task.id) +
                '" aria-expanded="' + (collapsed ? "false" : "true") + '" aria-label="' +
                (collapsed ? "展开任务子步骤：" : "收起任务子步骤：") + esc(task.title) + '">' +
                (collapsed ? "展开 " + task.substeps.length + " 步 ▼" : "收起 ▲") + "</button>"
              : "") +
            '<button type="button" class="mini-btn" data-split-task="' + esc(task.id) + '" aria-label="按本地预设拆解任务：' + esc(task.title) + '">拆解</button>' +
            '<button type="button" class="row-x" data-del-task="' + esc(task.id) + '" aria-label="删除任务：' + esc(task.title) + '">×</button>' +
          "</span>" +
        "</div>" +
        (steps ? '<div class="substep-list"' + (collapsed ? " hidden" : "") + ">" + steps + "</div>" : "") +
        '<form class="step-add-form" data-step-task="' + esc(task.id) + '" autocomplete="off"' + (collapsed ? " hidden" : "") + ">" +
          '<input type="text" class="px-input" maxlength="' + CM.model.STEP_TEXT_MAX +
            '" placeholder="添加自定义步骤" aria-label="为任务添加自定义步骤">' +
          '<button type="submit" class="mini-btn">添加步骤</button>' +
        "</form>" +
      "</li>";
    }).join("");

    var studyXp = Math.max(0, Number(state.study.xpToday) || 0);
    var studyBadge = badge("今日学习 XP " + studyXp + "/" + seed.STUDY_XP_DAILY_CAP, studyXp >= seed.STUDY_XP_DAILY_CAP ? "warn" : "ok");

    // S7.3：自定义分类管理入口（删除被占用分类时由模型层拒绝）。
    var customCatRows = d.customCategories.map(function (name) {
      return '<li class="cat-row"><span class="cat-name">' + esc(name) + "</span>" +
        '<button type="button" class="row-x" data-del-cat="' + esc(name) + '" aria-label="删除自定义分类：' + esc(name) + '">×</button></li>';
    }).join("");
    var catBox = '<details class="cat-box">' +
        "<summary>管理自定义分类 " + badge(d.customCategories.length + " 个", d.customCategories.length ? "ok" : "muted") + "</summary>" +
        '<form class="cat-add-form" id="catForm" autocomplete="off">' +
          '<input type="text" class="px-input" id="catName" maxlength="' + seed.CUSTOM_CATEGORY_MAX +
            '" placeholder="新分类名，最多 ' + seed.CUSTOM_CATEGORY_MAX + ' 字" aria-label="新增自定义分类">' +
          '<button type="submit" class="mini-btn">添加分类</button>' +
        "</form>" +
        '<ul class="cat-list">' + (customCatRows || '<li class="empty-note">还没有自定义分类</li>') + "</ul>" +
        '<p class="disabled-hint">自定义分类只保存名称；仍被账目或学习规则引用时不能删除。</p>' +
      "</details>";

    var ledgerSummary = isHistoryMonth
      ? '<div class="summary-line"><span>' + esc(viewMonth) + " 支出 <b>" + esc(money(viewSpent)) + "</b></span>" +
        "<span>共 " + monthItems.length + " 笔</span></div>" +
        '<p class="disabled-hint">历史月份只影响账本列表与该月小计，不改变状态页、预算和环形图的当前月口径。</p>'
      : '<div class="summary-line"><span>本月已花 <b>' + esc(money(d.spent)) + "</b></span>" +
        "<span>共 " + d.monthCount + " 笔 · 预算 " + esc(money(d.budget)) + "</span></div>";

    return '<div class="split-grid">' +
      '<article class="px-card">' +
        cardHead("道具账本", badge((isHistoryMonth ? "当前月已花 " : "已花 ") + money(d.spent), "ok")) +
        '<form class="manual-form" id="manualForm" autocomplete="off">' +
          '<div class="form-field is-note">' +
            '<label class="form-label" for="manualNote">事由</label>' +
            '<input type="text" class="px-input" id="manualNote" maxlength="40" placeholder="例：一食堂午饭">' +
          "</div>" +
          '<div class="form-field is-amount">' +
            '<label class="form-label" for="manualAmount">金额（元）</label>' +
            '<input type="text" class="px-input" id="manualAmount" inputmode="decimal" placeholder="18.50">' +
          "</div>" +
          '<div class="form-field is-cat">' +
            '<label class="form-label" for="manualCategory">分类</label>' +
            '<input type="text" class="px-input" id="manualCategory" list="ledgerCategoryOptions" autocomplete="off" maxlength="' +
              seed.CUSTOM_CATEGORY_MAX + '" placeholder="留空按「餐饮」，可输入新分类" aria-label="记账分类，可选择或输入新分类名">' +
            '<datalist id="ledgerCategoryOptions">' + categoryOptions + "</datalist>" +
          "</div>" +
          '<div class="form-field is-date">' +
            '<label class="form-label" for="manualDate">日期</label>' +
            '<input type="date" class="px-input" id="manualDate" value="' + esc(seed.todayISO(0)) +
              '" max="' + esc(seed.todayISO(0)) + '">' +
          "</div>" +
          '<button type="submit" class="px-btn primary" id="manualSubmit">记一笔</button>' +
        "</form>" +
        catBox +
        monthBar +
        ledgerSummary +
        '<ul class="ledger-list" data-scroll-key="ledger">' +
          (ledgerRows || '<li class="empty-note">' + (isHistoryMonth ? "该月还没有账目" : "本月还没有账目") + "</li>") +
        "</ul>" +
        '<p class="disabled-hint">' + (isHistoryMonth ? "仅展示 " + esc(viewMonth) + " 账目" : "仅展示本月账目") +
          "，历史数据仍保留在存档和 JSON 导出中。</p>" +
      "</article>" +

      '<article class="px-card task-card">' +
        cardHead("任务与 Boss 拆解", studyBadge) +
        '<p class="card-note">勾选首次完成即发放 XP；取消完成不扣回，重新勾选不重复发放。学习 XP 每日上限 ' + seed.STUDY_XP_DAILY_CAP + '。</p>' +
        '<form class="task-add-form" id="taskForm" autocomplete="off">' +
          '<input type="text" class="px-input" id="taskTitle" maxlength="' + CM.model.TASK_TITLE_MAX +
            '" placeholder="新增任务，例：整理操作系统错题" aria-label="新增任务标题">' +
          '<button type="submit" class="px-btn primary" id="taskSubmit">添加任务</button>' +
        "</form>" +
        '<ul class="task-list" data-scroll-key="tasks">' + (taskRows || '<li class="empty-note">暂无任务</li>') + "</ul>" +
      "</article>" +
    "</div>";
  }

  function renderDiary(state, d) {
    var summary = d.summary;

    var summaryCells = [
      ["今日支出", money(summary.spendCents) + " · " + summary.count + " 笔"],
      ["今日主类目", summary.topCategory + (summary.topCategoryCents > 0 ? " " + money(summary.topCategoryCents) : "")],
      ["任务进度", summary.tasksDone + "/" + summary.tasksTotal + " 项 · 子步骤 " + summary.stepsDone + "/" + summary.stepsTotal],
      ["学习与 XP", hours(summary.studyHours) + "h · 今日 XP " + summary.xpToday + "/" + seed.STUDY_XP_DAILY_CAP],
      ["手动日记", summary.manualCount + " 条（今日）"],
      ["临期扣费", d.urgentCount + " 项 ≤3 天"]
    ].map(function (pair) {
      return '<div class="summary-cell"><span class="summary-k">' + esc(pair[0]) + "</span>" +
        '<span class="summary-v">' + esc(pair[1]) + "</span></div>";
    }).join("");

    var nowStamp = summary.nowUpdatedAt ? formatStamp(summary.nowUpdatedAt) : "尚未在本次存档中编辑";

    // S7.4.1：心情候选 = 内置心情 + diary.customMoods（normalize 会把旧日记里的非内置心情迁移进来）。
    var moodCandidates = CM.model.listMoodCandidates(state);
    var moodOptions = moodCandidates.map(function (mood) {
      return '<option value="' + esc(mood) + '">' + esc(mood) + "</option>";
    }).join("");
    var customMoodNames = moodCandidates.filter(function (mood) {
      return seed.MOODS.indexOf(mood) < 0;
    });
    var moodRows = customMoodNames.map(function (mood) {
      return '<li class="cat-row"><span class="cat-name">' + esc(mood) + "</span>" +
        '<button type="button" class="row-x" data-del-mood="' + esc(mood) +
          '" aria-label="删除心情候选：' + esc(mood) + '（不会删除已有日记）">×</button></li>';
    }).join("");
    var moodBox = '<details class="cat-box mood-box">' +
        "<summary>管理心情候选 " + badge(customMoodNames.length + " 个", customMoodNames.length ? "ok" : "muted") + "</summary>" +
        '<form class="cat-add-form" id="moodForm" autocomplete="off">' +
          '<input type="text" class="px-input" id="moodName" maxlength="' + seed.MOOD_MAX +
            '" placeholder="新心情，1–' + seed.MOOD_MAX + ' 字" aria-label="新增心情候选">' +
          '<button type="submit" class="mini-btn">添加心情</button>' +
        "</form>" +
        '<ul class="cat-list">' + (moodRows || '<li class="empty-note">还没有自定义心情</li>') + "</ul>" +
        '<p class="disabled-hint">删除只移除后续输入候选，不会删除或修改已有日记；以后手动输入仍可使用。</p>' +
      "</details>";

    var entries = state.diary.entries.map(function (entry) {
      return '<li class="entry-row">' +
        '<div class="entry-head"><span class="entry-date">' + esc(entry.date) + "</span>" +
        '<span class="entry-tools"><span class="entry-mood">' + esc(entry.mood) + "</span>" +
        '<button type="button" class="row-x" data-del-entry="' + esc(entry.id) + '" aria-label="删除日记：' + esc(entry.text) + '">×</button></span></div>' +
        '<p class="entry-text">' + esc(entry.text) + "</p>" +
      "</li>";
    }).join("");

    var bubbles = state.chat.messages.map(function (msg) {
      var isUser = msg.role === "user";
      var marks = [];
      if (msg.kind === "briefing") marks.push("早报");
      if (msg.silent) marks.push("静默");
      return '<div class="bubble-row ' + (isUser ? "user" : "bot") + '">' +
        (!isUser ? '<span class="bubble-avatar" aria-hidden="true">管</span>' : "") +
        '<div class="bubble">' + esc(msg.text) +
          '<div class="bubble-time">' + esc(msg.time) + (marks.length ? " · " + marks.join(" · ") : "") + "</div></div>" +
        (isUser ? '<span class="bubble-avatar" aria-hidden="true">我</span>' : "") +
      "</div>";
    }).join("");

    return '<div class="diary-grid">' +
      '<article class="px-card span-all">' +
        cardHead("今日冒险摘要", badge("实时派生 · 不写存档", "honest")) +
        '<div class="summary-grid">' + summaryCells + "</div>" +
        '<p class="card-note">摘要由账本、任务与学习数据实时派生，不复制明细到日记，也不占用额外存储字段。</p>' +
      "</article>" +

      '<article class="px-card">' +
        nowCardHead("本周主线 · NOW 纸条", badge("可编辑 · 落库", "ok")) +
        '<label class="now-label" for="nowNoteInput">本周主线（最多 ' + seed.NOW_NOTE_MAX + ' 字）</label>' +
        '<textarea id="nowNoteInput" class="now-textarea now-editor" maxlength="' + seed.NOW_NOTE_MAX +
          '" aria-label="本周主线 NOW 纸条，可编辑">' + esc(state.diary.nowNote) + "</textarea>" +
        '<div class="now-foot">' +
          '<span class="now-count" id="nowCount">' + state.diary.nowNote.length + " / " + seed.NOW_NOTE_MAX + "</span>" +
          '<span class="now-stamp">最近更新：' + esc(nowStamp) + "</span>" +
          '<button type="button" class="px-btn primary" id="nowSaveBtn">保存 NOW</button>' +
          '<button type="button" class="px-btn" data-goto-tab="status">去状态页查看</button>' +
        "</div>" +
      "</article>" +

      '<article class="px-card">' +
        cardHead("手动日记", badge(state.diary.entries.length + " 条", "muted")) +
        '<form class="diary-form" id="diaryForm" autocomplete="off">' +
          '<div class="form-field is-mood">' +
            '<label class="form-label" for="diaryMood">心情</label>' +
            '<input type="text" class="px-input" id="diaryMood" list="moodOptions" maxlength="' + seed.MOOD_MAX +
              '" placeholder="默认：记" aria-label="心情，可输入 1–' + seed.MOOD_MAX + ' 个字符，留空默认记">' +
            '<datalist id="moodOptions">' + moodOptions + "</datalist>" +
          "</div>" +
          '<div class="form-field is-date">' +
            '<label class="form-label" for="diaryDate">日期</label>' +
            '<input type="date" class="px-input" id="diaryDate" value="' + esc(seed.todayISO(0)) +
              '" max="' + esc(seed.todayISO(0)) + '">' +
          "</div>" +
          '<div class="form-field is-text">' +
            '<label class="form-label" for="diaryText">日记内容</label>' +
            '<textarea class="diary-input" id="diaryText" rows="3" maxlength="' + seed.DIARY_TEXT_MAX +
              '" placeholder="例：晚自习把 PV 同步题刷完，错因记在备忘录"></textarea>' +
          "</div>" +
          '<button type="submit" class="px-btn primary" id="diarySubmit">写一条</button>' +
        "</form>" +
        moodBox +
        '<ul class="entry-list" data-scroll-key="diary">' + (entries || '<li class="empty-note">还没有手动日记</li>') + "</ul>" +
      "</article>" +

      '<article class="px-card span-all">' +
        cardHead("刚才聊的（短期对话）", badge("本地规则问答 · 落库", "honest")) +
        '<div class="quick-chips" aria-label="快捷提问">' +
          '<button type="button" class="chip" data-chat-chip="还剩多少钱？">还剩多少钱？</button>' +
          '<button type="button" class="chip" data-chat-chip="哪项花得最多？">哪项花得最多？</button>' +
          '<button type="button" class="chip" data-chat-chip="最近续费？">最近续费？</button>' +
          '<button type="button" class="chip" data-chat-chip="学习进度怎么样？">学习进度建议</button>' +
        "</div>" +
        '<div class="chat-window" aria-label="对话预览">' + (bubbles || '<p class="empty-note">还没有对话</p>') + "</div>" +
        '<form class="inline-form" id="chatForm" autocomplete="off">' +
          '<input type="text" class="px-input" id="chatInput" maxlength="' + seed.CHAT_TEXT_MAX +
            '" placeholder="问问余额、分类占比、续费或学习进度…" aria-label="本地规则问答输入">' +
          '<button type="submit" class="px-btn primary" id="chatSendBtn">发送</button>' +
        "</form>" +
        '<p class="disabled-hint">本地关键词规则问答：不联网、不调用大模型；问答会追加到 chat.messages 并可撤销。</p>' +
      "</article>" +
    "</div>";
  }

  var WECHAT_CARD_NOTE = "微信双向网关（实验）：基于微信 iLink 非公开能力，仅在本机运行；不是企业微信、公众号或稳定生产服务，不能保证离线主动推送，回复依赖近期会话 context_token。已配对后的普通自然语言会尝试调用本机配置的大模型生成只读回答或记账建议（只出草稿，仍需发送「确认 编号」才入账）；模型不可用时回退本地帮助。模型不能删除、勾选任务、导入或恢复数据。建议使用测试小号，不要用主号高频测试。";

  var WECHAT_PHASE_LABELS = {
    disabled: "未启用",
    idle: "已就绪（未启动）",
    "waiting-qr": "等待扫码",
    scaned: "已扫码",
    "need-verify": "需验证",
    confirmed: "已确认",
    expired: "已过期",
    polling: "长轮询中",
    "session-expired": "会话失效",
    "network-error": "网络错误",
    stopped: "已停止",
    error: "失败"
  };

  function wechatPhaseLabel(phase) {
    return WECHAT_PHASE_LABELS[String(phase || "")] || "未启用";
  }

  function wechatSessionLabel(session) {
    var value = session && session.displayId ? String(session.displayId) : "微信用户";
    return value.length > 24 ? value.slice(0, 24) + "…" : value;
  }

  function wechatHintText(ui) {
    var state = ui || {};
    if (!state.available) {
      return "本地后端未连接：先运行 node server/index.js（仅本机回环）。网关默认关闭，不会自动连接微信。";
    }
    if (!state.enabled) {
      return "微信网关未启用：在 campusmate/.env 设置 CAMPUSMATE_WECHAT_ILINK_ENABLED=1 后重启 node server/index.js；默认不会自动连接真实微信。";
    }
    if (!state.configured) {
      return "还没有微信凭证：点击「扫码登录」并查询状态，或在 .env 填写 CAMPUSMATE_WECHAT_BOT_TOKEN / CAMPUSMATE_WECHAT_BOT_ID。";
    }
    if (state.running || state.phase === "polling") {
      return "网关长轮询中：只处理已配对会话；网络错误会有限退避，不会无限快速重试。";
    }
    if (state.phase === "session-expired") {
      return "微信会话已失效：请重新扫码登录后再启动；旧会话不会再处理消息。";
    }
    return "微信凭证已就绪：点击「启动网关」开始本机长轮询；停止后不再接收消息。";
  }

  // S6.3：真实推送只支持飞书 / QQ；QQ 未配置时明确列出环境变量，不伪造成功。
  function notifyHintText(channel, syncInfo) {
    var active = Boolean(syncInfo && syncInfo.available);
    var caps = (syncInfo && syncInfo.capabilities) || {};
    if (!active) {
      if (channel === "qq") {
        return "本地后端未连接：先运行 node server/index.js；QQ 还需在 campusmate/.env 填写 CAMPUSMATE_QQ_APP_ID、" +
          "CAMPUSMATE_QQ_APP_SECRET、CAMPUSMATE_QQ_GROUP_OPENID。";
      }
      return "本地后端未连接：先运行 node server/index.js，并在 campusmate/.env 配置飞书 Webhook 或 QQ 机器人凭证。";
    }
    if (channel === "qq") {
      if (!caps.qq) {
        return "QQ 未配置：在 campusmate/.env 填写 CAMPUSMATE_QQ_APP_ID、CAMPUSMATE_QQ_APP_SECRET、" +
          "CAMPUSMATE_QQ_GROUP_OPENID，保存后重启 node server/index.js；AppSecret 只存服务端。";
      }
      return "QQ 官方机器人主动消息受平台频控与额度限制，适合测试通知或有额度的提醒，不承诺像飞书 Webhook 一样稳定每日推送；仍为手动单向。";
    }
    if (!caps.feishu) {
      return "飞书未配置：在 campusmate/.env 填写 CAMPUSMATE_FEISHU_WEBHOOK（开启签名校验时再填 CAMPUSMATE_FEISHU_SECRET），保存后重启 node server/index.js。";
    }
    return "推送为手动单向操作，标题固定包含 CampusMate，兼容群机器人关键词安全设置；不接收消息、不做定时任务。";
  }

  /* ---------- S7.1 飞书每日定时主动推送（本机 Node 调度，不是云端 cron） ---------- */

  function scheduleStatusText(ui) {
    var s = ui || {};
    if (!s.available) return "本地后端未连接";
    if (!s.loaded) return "正在读取定时状态…";
    if (!s.enabled) return "已关闭";
    if (!s.feishuConfigured) return "飞书未配置";
    return "已开启 · 每天 " + (s.time || "08:30");
  }

  function scheduleHintText(ui) {
    var s = ui || {};
    var parts = [];
    if (!s.available) {
      parts.push("本地后端未连接：先运行 node server/index.js；定时推送由本机后端执行，不是浏览器定时器。");
    } else if (!s.feishuConfigured) {
      parts.push("飞书未配置：在 campusmate/.env 填写 CAMPUSMATE_FEISHU_WEBHOOK（开启签名校验时再填 CAMPUSMATE_FEISHU_SECRET），保存后重启 node server/index.js 才能开启。");
    }
    parts.push("定时任务由本机 Node 后端执行：关闭终端、电脑休眠或退出服务后不会发送。");
    parts.push("错过当天时间不会自动补发，可点「立即发送今日简报」手动演示。");
    parts.push("手动「立即发送」不影响当天定时去重；「解锁今日定时（测试）」只清除今天的调度锁，需要二次确认。");
    parts.push("长期规矩文本仍是规则记录，不等于任意 cron 任务。");
    return parts.join("");
  }

  function scheduleStamp(value) {
    if (!value) return "尚未记录";
    return formatStamp(value);
  }


  function renderMessenger(state, d, ctx) {
    var channel = seed.CHANNELS[state.messenger.channel] || "飞书";
    var syncInfo = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    var notifyFeishuReady = Boolean(syncInfo && syncInfo.available && syncInfo.capabilities && syncInfo.capabilities.feishu);
    var notifyQqReady = Boolean(syncInfo && syncInfo.available && syncInfo.capabilities && syncInfo.capabilities.qq);
    var notifyChannel = CM.sync && CM.sync.readPushChannel ? CM.sync.readPushChannel() : "feishu";
    var notifySelectedReady = notifyChannel === "qq" ? notifyQqReady : notifyFeishuReady;
    var notifyHint = notifyHintText(notifyChannel, syncInfo);
    var wechatUi = CM.sync && CM.sync.getWechatUi ? CM.sync.getWechatUi() : {
      available: false, enabled: false, configured: false, phase: "disabled",
      pairedSessions: 0, drafts: 0, sessions: [], notice: "", noticeTone: ""
    };
    var wechatReady = Boolean(wechatUi.available && wechatUi.enabled);
    var wechatCanPoll = wechatReady && Boolean(wechatUi.qrStatus || wechatUi.qrImage || wechatUi.qrText);
    var wechatNoticeClass = "notify-result" +
      (wechatUi.noticeTone === "ok" ? " is-ok" : wechatUi.noticeTone === "error" ? " is-error" : "");
    var wechatSessionRows = (wechatUi.sessions || []).map(function (session) {
      var when = session && session.pairedAt ? String(session.pairedAt).replace("T", " ").slice(0, 16) : "已配对";
      return '<li class="wechat-session-row">' +
        '<span class="wechat-session-id">' + esc(wechatSessionLabel(session)) + "</span>" +
        '<span class="wechat-session-meta">' + esc(when) + " · 待确认草稿 " + (session && session.drafts ? session.drafts : 0) + "</span>" +
        '<button type="button" class="mini-btn" data-wechat-unpair="' + esc(session && session.id ? session.id : "") + '">解绑</button>' +
      "</li>";
    }).join("");
    var clock = seed.nowTime();
    var silentNow = CM.model.isSilentTime(state.messenger.dnd.start, state.messenger.dnd.end, clock);

    // S7.1：预览与飞书定时简报共用 briefLines，避免两套统计口径。
    var previewLines = briefLines(state);

    var previewRows = previewLines.map(function (line) {
      return '<p class="msg-line">· ' + esc(line) + "</p>";
    }).join("");

    // S7.7：统一规矩列表——原文、识别状态、条件与操作都收在同一张卡片里。
    var ruleUi = ctx && ctx.ruleUi ? ctx.ruleUi : {};
    var ruleBusyId = String(ruleUi.busyId || "");
    var ruleBusy = Boolean(ruleUi.busy);
    var ruleResults = Array.isArray(ruleUi.results) ? ruleUi.results : null;
    // S7.8.2：手动检查结果折叠只存在前端内存。
    var resultsCollapsed = Boolean(ruleUi.resultsCollapsed);
    // S7.8.5：新增可触发规矩后的一次性巡检提示（仅当前页面内存）。
    var patrolNewHint = ruleUi.patrolHint ? String(ruleUi.patrolHint) : "";
    // S7.8：自动巡检只展示脱敏运行态（不含 Webhook / 密钥）。
    var patrolUi = CM.sync && CM.sync.getAlertPatrolUi ? CM.sync.getAlertPatrolUi() : {
      available: false, loaded: false, enabled: false, feishuConfigured: false,
      intervalMinutes: 5, cooldownMinutes: 30, lastRunAt: "", lastSentAt: "",
      lastErrorKind: "", lastErrorMessage: "", nextRetryAt: "", pendingCount: 0,
      busy: false, notice: "", noticeTone: ""
    };
    var patrolBadge = !patrolUi.available ? badge("本地后端不可用", "warn")
      : !patrolUi.feishuConfigured ? badge("飞书未配置", "muted")
        : patrolUi.enabled ? badge("自动巡检已开启", "ok") : badge("自动巡检已关闭", "muted");
    var patrolTime = function (value) {
      var text = formatLocalMinute(value);
      return text ? esc(text) : "尚未发生";
    };
    var patrolHint = !patrolUi.available
      ? "本地 Node 后端不可用：自动巡检由 node server/index.js 执行，请启动服务并保持终端窗口不关闭（仅刷新页面不能恢复）。"
      : !patrolUi.feishuConfigured
        ? "飞书 Webhook 未配置：自动巡检无法开启。请先在 campusmate/.env 填写 CAMPUSMATE_FEISHU_WEBHOOK 并重启 node server/index.js。"
        : !patrolUi.enabled
          ? "自动巡检当前关闭，不会按间隔自动执行；仍可点击「立即巡检并推送」手动验证，也可以先保存频率，再勾选开启自动巡检。"
          : "每 " + patrolUi.intervalMinutes + " 分钟由本机 Node 进程巡检一次，冷却 " +
            patrolUi.cooldownMinutes + " 分钟；关闭终端、电脑关机或休眠后不会后台巡检（纯静态页面无法定时预警）。QQ 与微信不参与自动预警。";
    var readyCount = 0;

    var ruleRows = state.messenger.rules.map(function (rule) {
      var status = rule.parseStatus === "ready" && rule.condition ? "ready"
        : rule.parseStatus === "failed" ? "failed" : "note";
      if (status === "ready" && rule.enabled !== false) readyCount += 1;
      var conditionText = status === "ready" ? CM.model.alertRuleText(rule.condition) : "";
      var stateBadge = rule.enabled === false
        ? badge("已停用", "muted")
        : status === "ready" ? badge("可触发", "ok")
          : status === "failed" ? badge("识别失败", "warn") : badge("仅备注", "muted");
      var reparseBusy = ruleBusyId === rule.id;
      return '<li class="rule-row rule-row-rich' + (rule.enabled === false ? " is-off" : "") + '">' +
        '<span class="rule-dot" aria-hidden="true"></span>' +
        '<div class="rule-body">' +
          '<div class="rule-main"><span class="rule-text">' + esc(rule.text) + "</span>" + stateBadge + "</div>" +
          (conditionText
            ? '<p class="rule-cond"' +
              (rule.condition && rule.condition.summary ? ' title="' + esc(rule.condition.summary) + '"' : "") + ">" +
              esc(conditionText) +
              (rule.condition && rule.condition.severity === "high" ? " " + badge("高优", "warn") : "") + "</p>"
            : "") +
          (rule.parseMessage ? '<p class="rule-msg">' + esc(rule.parseMessage) + "</p>" : "") +
        "</div>" +
        '<div class="rule-actions">' +
          '<button type="button" class="mini-btn" data-rule-toggle="' + esc(rule.id) + '" data-rule-next="' +
            (rule.enabled ? "0" : "1") + '" aria-label="' + (rule.enabled ? "停用规矩：" : "启用规矩：") +
            esc(rule.text) + '">' + (rule.enabled ? "停用" : "启用") + "</button>" +
          '<button type="button" class="mini-btn" data-rule-reparse="' + esc(rule.id) + '"' +
            (ruleBusy || reparseBusy ? " disabled" : "") + ' aria-label="重新识别规矩：' + esc(rule.text) + '">' +
            (reparseBusy ? "识别中…" : "重新识别") + "</button>" +
          '<button type="button" class="row-x" data-del-rule="' + esc(rule.id) +
            '" aria-label="删除规矩：' + esc(rule.text) + '">×</button>' +
        "</div>" +
      "</li>";
    }).join("");

    var ruleResultHtml = "";
    if (ruleResults) {
      var ruleById = {};
      state.messenger.rules.forEach(function (rule) { ruleById[rule.id] = rule; });
      var ruleResultRows = ruleResults.map(function (result) {
        var rule = ruleById[result.ruleId];
        var title = rule ? rule.text : "已删除的规矩";
        var tone = result.skipped ? "muted" : result.matched ? "warn" : "ok";
        var label = result.skipped ? "未检查" : result.matched ? "当前命中" : "当前未命中";
        var condition = rule && rule.condition ? CM.model.alertRuleText(rule.condition) : "";
        return '<li class="alert-result' + (result.skipped ? " is-off" : result.matched ? " is-hit" : " is-ok") + '">' +
          '<div class="alert-result-head"><span class="alert-result-cond">' + esc(title) + "</span>" +
            badge(label, tone) + "</div>" +
          (condition ? '<p class="alert-result-reason">条件：' + esc(condition) + "</p>" : "") +
          '<p class="alert-result-meta">' + esc(result.actualText || "") + "</p>" +
          (result.reason ? '<p class="alert-result-reason">' + esc(result.reason) + "</p>" : "") +
        "</li>";
      }).join("");
      ruleResultHtml = '<div class="alert-results" id="alertCheckResults" role="status"' +
        (resultsCollapsed ? " hidden" : "") + ">" +
        (readyCount
          ? '<ul class="alert-result-list" data-scroll-key="alertResults">' + ruleResultRows + "</ul>"
          : '<p class="empty-note">暂无可以自动检查的条件，普通备注仍会进入每日简报</p>') +
        '<p class="disabled-hint">以上为本次页面内的手动计算结果，不写存档、不发推送，刷新后不保留。</p>' +
      "</div>";
    }

    // S7.7：S7.6 的独立「智能预警规则」录入卡片已收口到上面的统一规矩列表。

    var pills = Object.keys(seed.CHANNELS).map(function (key) {      var active = key === state.messenger.channel;
      return '<button type="button" class="channel-pill' + (active ? " is-active" : "") +
        '" data-channel="' + esc(key) + '" aria-pressed="' + (active ? "true" : "false") +
        '" aria-label="切换到' + esc(seed.CHANNELS[key]) + '渠道">' +
        esc(seed.CHANNELS[key]) + "</button>";
    }).join("");

    // S7.1：定时推送卡片状态只来自本地后端，前端不自行计时（不做浏览器 setInterval）。
    var scheduleUi = CM.sync && CM.sync.getNotifyScheduleUi ? CM.sync.getNotifyScheduleUi() : {
      available: false, loaded: false, enabled: false, time: "08:30", feishuConfigured: false,
      nextRunAt: "", serverTime: "", lastSuccessDate: "", todaySent: false, canResetToday: false,
      lastSuccessAt: "", lastAttemptAt: "",
      lastErrorKind: "", lastErrorMessage: "", attemptsToday: 0,
      notice: "", noticeTone: "", busy: false, draftEnabled: false, draftTime: "08:30"
    };
    var scheduleReady = Boolean(scheduleUi.available);
    var scheduleDraftEnabled = scheduleUi.loaded ? Boolean(scheduleUi.draftEnabled) : Boolean(scheduleUi.enabled);
    var scheduleDraftTime = scheduleUi.draftTime || scheduleUi.time || "08:30";
    // S7.5.1：今天已成功 / 可解锁今日调度锁。
    var scheduleTodaySent = Boolean(scheduleUi.todaySent && scheduleUi.enabled && scheduleUi.feishuConfigured);
    var scheduleCanReset = Boolean(scheduleReady && scheduleUi.loaded && scheduleUi.enabled &&
      scheduleUi.feishuConfigured && scheduleUi.canResetToday && !scheduleUi.busy);
    var scheduleNextDay = "";
    if (scheduleUi.nextRunAt) {
      var scheduleNextDate = new Date(scheduleUi.nextRunAt);
      if (!Number.isNaN(scheduleNextDate.getTime())) {
        scheduleNextDay = scheduleNextDate.getFullYear() + "-" +
          pad2(scheduleNextDate.getMonth() + 1) + "-" + pad2(scheduleNextDate.getDate());
      }
    }
    var scheduleNextTomorrow = Boolean(scheduleNextDay && scheduleNextDay > seed.todayISO(0));
    var scheduleNoticeClass = "notify-result" +
      (scheduleUi.noticeTone === "ok" ? " is-ok" : scheduleUi.noticeTone === "error" ? " is-error" : "");

    var briefing = d.briefing;
    var briefingToday = briefing.date === seed.todayISO(0);
    var briefingMeta = briefing.date
      ? "最近：" + briefing.date + (briefing.at ? " " + formatStamp(briefing.at).slice(11) : "") + " · " +
        (seed.CHANNELS[briefing.channel] || "飞书") + (briefing.silent ? " · 静默仅落库" : " · 允许推送")
      : "尚无早报记录";

    return '<div class="split-grid messenger-grid">' +
      '<article class="px-card messenger-preview">' +
        cardHead("传令鸟预览", badge("本地渲染 · 不发送", "honest")) +
        '<div class="channel-pills">' + pills + "</div>" +
        '<div class="phone-mock">' +
          '<div class="phone-notch" aria-hidden="true"></div>' +
          '<div class="phone-screen">' +
            '<div class="phone-app-head"><span>' + esc(channel) + " · 校园管家</span><span>模拟</span></div>" +
            '<div class="phone-body"><div class="msg-preview-card">' +
              '<p class="msg-preview-title">今日冒险简报</p>' + previewRows +
            "</div></div>" +
          "</div>" +
        "</div>" +
        '<p class="phone-caption">仅本地渲染消息样式预览，不描述真实推送，也不会访问网络。</p>' +
        '<div class="briefing-block">' +
          '<div class="briefing-head"><span class="briefing-title">今日早报 · 落库到对话</span>' +
            badge(briefingToday ? "今日已生成" : "待生成", briefingToday ? "ok" : "muted") + "</div>" +
          '<p class="briefing-meta">' + esc(briefingMeta) + "</p>" +
          '<button type="button" class="px-btn primary" id="briefingBtn">' +
            (briefingToday ? "今日已生成（点击查看）" : "生成今日早报") + "</button>" +
          '<p class="disabled-hint">早报按日期去重，同一天只落库一次；静默时段内只写入对话不推送（模拟）。</p>' +
        "</div>" +
      "</article>" +

      '<article class="px-card messenger-rules">' +
        cardHead("规矩备注与静默时段", badge(d.ruleTotal + " 条规矩", d.ruleTotal ? "ok" : "muted")) +
        '<p class="card-note rule-disclaimer">所有规矩都会先保存原文；能被程序判断的会额外标记「可触发」，其余标记「仅备注」或「识别失败」，原文不会丢。启用中的规矩原文仍会作为「我的关注」进入每日飞书简报。</p>' +
        '<p class="card-note rule-disclaimer">「可触发」当前只支持手动检查；需要自动巡检时在下方开启「飞书自动巡检」（可设置巡检频率，需本机 Node 服务保持运行）。可触发条件目前只覆盖本月预算剩余、今日支出、本月支出、未来 N 天内订阅扣费。</p>' +
        '<div class="io-actions rule-goto"><button type="button" class="px-btn" data-goto-tab="save">去存档设置看分类规则</button>' +
          integrationJumpButton("llm") + "</div>" +
        '<div class="dnd-summary">' +
          '<span class="dnd-block"><span class="dnd-label">静默时段判定</span>' +
            '<span class="dnd-time">' + esc(state.messenger.dnd.start) + " — " + esc(state.messenger.dnd.end) + "</span></span>" +
          '<span class="dnd-state">' + badge("当前 " + clock + " · " + (silentNow ? "静默中（仅落库）" : "非静默时段"), silentNow ? "warn" : "ok") + "</span>" +
        "</div>" +
        '<form class="dnd-form" id="dndForm" autocomplete="off">' +
          '<label class="form-label" for="dndStart">开始</label>' +
          '<input type="time" class="px-input dnd-input" id="dndStart" value="' + esc(state.messenger.dnd.start) + '" aria-label="静默开始时间">' +
          '<label class="form-label" for="dndEnd">结束</label>' +
          '<input type="time" class="px-input dnd-input" id="dndEnd" value="' + esc(state.messenger.dnd.end) + '" aria-label="静默结束时间">' +
          '<button type="submit" class="px-btn" id="dndSaveBtn">保存静默时段</button>' +
        "</form>" +
        '<p class="card-note">静默时段作用于本地早报与自动预警：普通预警在静默期内只记 pending、不发送；高优预警仍立即发送。每日定时简报不读取该静默设置。跨零点同样判定为静默，起止相同视为不静默。</p>' +
        '<form class="rule-add-form" id="ruleForm" autocomplete="off">' +
          '<input type="text" class="px-input" id="ruleText" maxlength="' + seed.RULE_TEXT_MAX +
            '" placeholder="新增规矩，例：本月生活费余额低于 300 元时高优提醒" aria-label="新增规矩">' +
          '<button type="submit" class="px-btn" id="ruleAddBtn"' + (ruleBusy ? " disabled" : "") + ">" +
            (ruleBusy ? "识别中…" : "添加") + "</button>" +
        "</form>" +
        (patrolNewHint
          ? '<div class="patrol-newhint" id="patrolNewRuleHint" role="status">' +
            "<span>" + esc(patrolNewHint) + "</span>" +
            '<button type="button" class="mini-btn" id="patrolHintDismiss" aria-label="关闭新规则巡检提示">知道了</button>' +
            "</div>"
          : "") +
        '<ul class="rule-list" data-scroll-key="rules">' + (ruleRows || '<li class="empty-note">暂无规矩</li>') + "</ul>" +
        '<div class="alert-actions"><button type="button" class="px-btn" id="alertCheckBtn">手动检查可触发条件</button>' +
          (ruleResults
            ? '<button type="button" class="mini-btn" id="alertResultsToggle" aria-expanded="' +
              (resultsCollapsed ? "false" : "true") + '" aria-controls="alertCheckResults" aria-label="' +
              (resultsCollapsed ? "展开手动检查结果" : "收起手动检查结果") + '">' +
              (resultsCollapsed ? "展开结果 ▼" : "收起结果 ▲") + "</button>"
            : "") +
          '<span class="alert-count">可触发 ' + readyCount + " / 共 " + state.messenger.rules.length + " 条</span></div>" +
        ruleResultHtml +
        '<div class="patrol-block" id="alertPatrolBlock">' +
          '<div class="patrol-head"><span class="patrol-title">飞书自动巡检</span>' + patrolBadge + "</div>" +
          '<p class="card-note">' + esc(patrolHint) + "</p>" +
          '<label class="schedule-check" for="patrolEnabled">' +
            '<input type="checkbox" id="patrolEnabled"' + (patrolUi.enabled ? " checked" : "") +
              (patrolUi.available && patrolUi.feishuConfigured && !patrolUi.busy ? "" : " disabled") + ">" +
            "<span>开启自动巡检（仅飞书 · 每 " + patrolUi.intervalMinutes + " 分钟 · 冷却 " + patrolUi.cooldownMinutes + " 分钟）</span>" +
          "</label>" +
          '<div class="patrol-actions">' +
            '<button type="button" class="px-btn primary" id="patrolRunBtn"' +
              (patrolUi.available && !patrolUi.busy ? "" : " disabled") + ">" +
              (patrolUi.busy ? "巡检中…" : "立即巡检并推送（会真实发送飞书）") + "</button>" +
            '<button type="button" class="px-btn" id="patrolResetBtn"' +
              (patrolUi.available && !patrolUi.busy ? "" : " disabled") + ">重置巡检状态</button>" +
          "</div>" +
          '<form class="patrol-config" id="patrolConfigForm" autocomplete="off">' +
            '<label class="form-label" for="patrolInterval">巡检间隔（分钟）</label>' +
            '<input type="number" class="px-input patrol-num" id="patrolInterval" min="1" max="1440" step="1" value="' +
              patrolUi.intervalMinutes + '" aria-label="巡检间隔分钟数">' +
            '<label class="form-label" for="patrolCooldown">预警冷却（分钟）</label>' +
            '<input type="number" class="px-input patrol-num" id="patrolCooldown" min="1" max="1440" step="1" value="' +
              patrolUi.cooldownMinutes + '" aria-label="预警冷却分钟数">' +
            '<label class="schedule-check patrol-repeat" for="patrolRepeat">' +
              '<input type="checkbox" id="patrolRepeat"' + (patrolUi.repeatWhileMatched ? " checked" : "") +
                (patrolUi.available && !patrolUi.busy ? "" : " disabled") + ">" +
              "<span>持续命中时按冷却重复提醒</span>" +
            "</label>" +
            '<button type="submit" class="px-btn" id="patrolConfigBtn"' +
              (patrolUi.available && !patrolUi.busy ? "" : " disabled") + ">保存频率设置</button>" +
          "</form>" +
          '<p class="card-note">关闭时仅在新命中时提醒；开启后条件持续成立也会按冷却重复发送。演示调试可设 1 分钟，日常建议 5–30 分钟巡检、30–180 分钟冷却；保存后由服务端返回值刷新。</p>' +
          '<p class="patrol-status">最近巡检：' + patrolTime(patrolUi.lastRunAt) +
            " · 最近发送：" + patrolTime(patrolUi.lastSentAt) +
            " · 待发送：" + patrolUi.pendingCount + " 条" +
            (patrolUi.lastErrorKind ? " · 错误类型：" + esc(patrolUi.lastErrorKind) : "") + "</p>" +
          (patrolUi.lastErrorMessage ? '<p class="patrol-error">' + esc(patrolUi.lastErrorMessage) + "</p>" : "") +
          (patrolUi.notice ? '<p class="patrol-notice">' + esc(patrolUi.notice) + "</p>" : "") +
        "</div>" +
        '<p class="disabled-hint">新增时原文先保存，AI 只附加可触发条件；识别失败也不会丢原文。新增、启停、删除、重新识别均可撤销，删除二次确认，且不会删除账目、日记或历史消息。</p>' +
      "</article>" +

      '<article class="px-card messenger-manual">' +
        cardHead("群机器人手动推送", badge("单向 · 手动触发", "honest")) +
        '<p class="card-note">飞书自定义机器人 / QQ 官方机器人单向推送。Webhook、签名密钥与 QQ AppSecret 只存在服务端 .env，前端只能看到是否已配置。</p>' +
        '<div class="io-actions integration-entries">' + integrationJumpButtons(["feishu", "qq"]) + "</div>" +
        '<div class="notify-row">' +
          '<label class="form-label" for="notifyChannel">推送渠道</label>' +
          '<select class="px-select" id="notifyChannel" aria-label="选择推送渠道">' +
            '<option value="feishu"' + (notifyChannel === "feishu" ? " selected" : "") + ">飞书" +
              (notifyFeishuReady ? " · 已配置" : " · 未配置") + "</option>" +
            '<option value="qq"' + (notifyChannel === "qq" ? " selected" : "") + ">QQ" +
              (notifyQqReady ? " · 已配置" : " · 未配置") + "</option>" +
          "</select>" +
          '<button type="button" class="px-btn" id="notifyTestBtn"' + (notifySelectedReady ? "" : " disabled") + ">发送测试消息</button>" +
          '<button type="button" class="px-btn primary" id="notifyBriefingBtn"' + (notifySelectedReady ? "" : " disabled") + ">推送今日摘要</button>" +
        "</div>" +
        '<p class="notify-result" id="notifyResult" role="status" hidden></p>' +
        '<p class="disabled-hint" id="notifyHint">' + esc(notifyHint) + "</p>" +
      "</article>" +

      '<article class="px-card messenger-schedule" id="notifyScheduleCard">' +
        cardHead("每日定时简报 · 飞书", badge(scheduleStatusText(scheduleUi),
          scheduleUi.enabled && scheduleUi.feishuConfigured ? "ok" : "muted")) +
        '<p class="card-note">只做飞书每日简报：到点由本机 Node 后端生成并发送一次。QQ 仍为手动推送，微信网关不做定时主动推送。</p>' +
        '<div class="schedule-row">' +
          '<label class="schedule-check" for="scheduleEnabled">' +
            '<input type="checkbox" id="scheduleEnabled"' + (scheduleDraftEnabled ? " checked" : "") +
              (scheduleReady && !scheduleUi.busy ? "" : " disabled") + ">" +
            "<span>开启每日定时推送</span>" +
          "</label>" +
          '<label class="form-label" for="scheduleTime">推送时间</label>' +
          '<input type="time" class="px-input px-time" id="scheduleTime" value="' + esc(scheduleDraftTime) + '"' +
            (scheduleReady && !scheduleUi.busy ? "" : " disabled") + ">" +
          '<button type="button" class="px-btn" id="scheduleSaveBtn"' +
            (scheduleReady && !scheduleUi.busy ? "" : " disabled") + ">" +
            (scheduleUi.busy ? "处理中…" : "保存设置") + "</button>" +
          '<button type="button" class="px-btn primary" id="scheduleRunBtn"' +
            (scheduleReady && !scheduleUi.busy && scheduleUi.feishuConfigured ? "" : " disabled") +
            ">立即发送今日简报</button>" +
          '<button type="button" class="px-btn" id="scheduleResetBtn"' +
            (scheduleCanReset ? "" : " hidden disabled") +
            ">解锁今日定时（测试）</button>" +
        "</div>" +
        (scheduleTodaySent
          ? '<p class="card-note schedule-sent-note" id="scheduleSentNote">' +
            "今天的定时简报已成功发送。修改推送时间不会在今天自动重发，新时间默认从下一次到期开始生效；" +
            "如需立即验证内容，请点「立即发送今日简报」。" +
            (scheduleNextTomorrow ? " 下次自动运行：明天设定时间。" : "") +
            "</p>"
          : "") +
        '<div class="schedule-meta">' +
          '<span class="schedule-meta-item">飞书 ' +
            badge(scheduleUi.feishuConfigured ? "已配置" : "未配置", scheduleUi.feishuConfigured ? "ok" : "muted") + "</span>" +
          '<span class="schedule-meta-item">下次运行 ' + esc(scheduleUi.nextRunAt ? scheduleStamp(scheduleUi.nextRunAt) : "—") + "</span>" +
          '<span class="schedule-meta-item">最近成功 ' + esc(scheduleStamp(scheduleUi.lastSuccessAt)) + "</span>" +
          '<span class="schedule-meta-item">最近尝试 ' + esc(scheduleStamp(scheduleUi.lastAttemptAt)) + "</span>" +
          '<span class="schedule-meta-item">今日尝试 ' + (Number(scheduleUi.attemptsToday) || 0) + " / 5</span>" +
        "</div>" +
        '<p class="' + scheduleNoticeClass + '" id="scheduleResult" role="status"' +
          (scheduleUi.notice ? "" : " hidden") + ">" + esc(scheduleUi.notice || "") + "</p>" +
        (scheduleUi.lastErrorKind
          ? '<p class="disabled-hint" id="scheduleError">最近错误（' + esc(scheduleUi.lastErrorKind) + "）：" +
            esc(scheduleUi.lastErrorMessage || "已脱敏，不包含 Webhook 或密钥") + "</p>"
          : "") +
        '<p class="disabled-hint" id="scheduleHint">' + esc(scheduleHintText(scheduleUi)) + "</p>" +
        '<div class="io-actions integration-entries">' + integrationJumpButton("feishu") + "</div>" +
      "</article>" +

      '<article class="px-card span-all messenger-wechat" id="wechatGatewayCard">' +
        cardHead("微信双向网关（实验）", badge("仅本机 · 实验性", "honest")) +
        '<p class="card-note" id="wechatCardNote">' + esc(WECHAT_CARD_NOTE) + "</p>" +
        '<div class="io-actions integration-entries">' + integrationJumpButton("wechat") + "</div>" +
        '<div class="wechat-status-row">' +
          '<span class="wechat-status-item">运行阶段 ' +
            badge(wechatPhaseLabel(wechatUi.phase), wechatUi.phase === "polling" ? "ok" :
              (["session-expired", "network-error", "error", "expired"].indexOf(wechatUi.phase) >= 0 ? "warn" : "muted")) +
          "</span>" +
          '<span class="wechat-status-item">已配对会话 ' + (Number(wechatUi.pairedSessions) || 0) + "</span>" +
          '<span class="wechat-status-item">待确认草稿 ' + (Number(wechatUi.drafts) || 0) + "</span>" +
          '<span class="wechat-status-item">凭证 ' +
            badge(wechatUi.configured ? "已就绪" : "未就绪", wechatUi.configured ? "ok" : "muted") +
          "</span>" +
        "</div>" +
        (wechatUi.qrImage
          ? '<div class="wechat-qr"><img class="wechat-qr-img" id="wechatQrImage" alt="微信 iLink 登录二维码" src="' + esc(wechatUi.qrImage) + '"></div>'
          : "") +
        (!wechatUi.qrImage && wechatUi.qrText
          ? '<pre class="wechat-qr-raw" id="wechatQrRaw" aria-label="二维码原始内容">' + esc(wechatUi.qrText) + "</pre>"
          : "") +
        (wechatUi.qrStatus
          ? '<p class="disabled-hint" id="wechatQrStatus">扫码状态：' + esc(wechatPhaseLabel(wechatUi.qrStatus)) +
            "（已扫码 / 需验证 / 已确认 / 已过期由服务端返回）</p>"
          : "") +
        (wechatUi.pairCode
          ? '<p class="wechat-pair" id="wechatPairCode">配对码 <code>' + esc(wechatUi.pairCode) +
            "</code>：在微信里发送「/pair " + esc(wechatUi.pairCode) + "」，10 分钟内有效且只能使用一次。</p>"
          : "") +
        '<div class="notify-row">' +
          '<button type="button" class="px-btn" id="wechatPairCodeBtn"' + (wechatReady ? "" : " disabled") + ">生成配对码</button>" +
          '<button type="button" class="px-btn" id="wechatQrStartBtn"' + (wechatReady ? "" : " disabled") + ">扫码登录</button>" +
          '<button type="button" class="px-btn" id="wechatQrPollBtn"' + (wechatCanPoll ? "" : " disabled") + ">查询扫码状态</button>" +
          '<button type="button" class="px-btn primary" id="wechatStartBtn"' +
            (wechatReady && wechatUi.configured && !wechatUi.running ? "" : " disabled") + ">启动网关</button>" +
          '<button type="button" class="px-btn" id="wechatStopBtn"' + (wechatUi.running ? "" : " disabled") + ">停止网关</button>" +
          '<button type="button" class="px-btn" id="wechatSessionsBtn"' + (wechatReady ? "" : " disabled") + ">刷新会话</button>" +
        "</div>" +
        '<p class="' + wechatNoticeClass + '" id="wechatResult" role="status"' + (wechatUi.notice ? "" : " hidden") + ">" +
          esc(wechatUi.notice || "") + "</p>" +
        '<p class="disabled-hint" id="wechatHint">' + esc(wechatHintText(wechatUi)) + "</p>" +
        (wechatUi.lastError
          ? '<p class="disabled-hint" id="wechatError">最后错误：' + esc(wechatUi.lastError) + "</p>"
          : "") +
        '<ul class="wechat-session-list">' +
          (wechatSessionRows || '<li class="empty-note">还没有已配对的微信会话</li>') +
        "</ul>" +
        '<p class="disabled-hint">微信里可发送：/pair 配对码、余额 / 今日支出（只读）、记账文本（先出草稿）、确认 编号、取消 编号。其他自然语言会尝试调用大模型生成只读回答或记账建议（只出草稿）；模型不可用时回退帮助，不会执行删除、任务、导入等写操作。</p>' +
      "</article>" +
    "</div>";
  }

  function renderSelfCheck(result) {
    if (!result) {
      return '<div class="selfcheck">' +
        '<div class="selfcheck-head"><span>自检面板</span>' + badge("待运行", "muted") + "</div>" +
        '<p class="card-note">点击「运行自检」检查重复 ID、非法金额、NaN、孤儿引用与横向溢出。</p>' +
      "</div>";
    }

    var rows = result.checks.map(function (check) {
      return '<div class="check-row">' +
        '<span class="check-name">' + esc(check.name) + "</span>" +
        '<span class="check-detail">' + esc(check.detail) + "</span>" +
        badge(check.pass ? "PASS" : "FAIL", check.pass ? "ok" : "danger") +
      "</div>";
    }).join("");

    return '<div class="selfcheck ' + (result.ok ? "is-ok" : "is-fail") + '">' +
      '<div class="selfcheck-head"><span>自检结果</span>' +
        badge(result.ok ? "全部通过" : "存在问题", result.ok ? "ok" : "danger") +
        '<span class="selfcheck-time">' + esc(formatStamp(result.checkedAt)) + "</span>" +
      "</div>" + rows +
    "</div>";
  }

  /*
   * S6.2 同步错误文案：重启后端指引只用于 schema 错误 / 服务端版本过旧；
   * 网络、超时、429、5xx 等可重试错误只提示自动重试，401/403 保留鉴权与回环说明。
   */
  function syncErrorView(syncInfo, syncStatus) {
    if (!syncInfo) return null;
    if (!(syncStatus === "error" || syncStatus === "schema-rejected" || syncInfo.schemaMismatch)) {
      return null;
    }
    var needsRestart = syncStatus === "schema-rejected" || Boolean(syncInfo.schemaMismatch);
    var failureKind = String(syncInfo.lastFailureKind || "");
    var view = { title: "", reason: "", action: "", badge: "", needsRestart: needsRestart };

    if (needsRestart) {
      view.title = syncStatus === "schema-rejected" ? "后端版本或存档校验失败" : "后端 schema 版本低于前端";
      if (syncInfo.schemaMismatch) {
        view.reason = "后端服务端 schemaVersion=v" + (syncInfo.serverSchemaVersion || "?") +
          "，低于前端 v" + CM.storage.SCHEMA_VERSION + "。当前浏览器存档未被覆盖。";
      } else {
        view.reason = "后端返回 schema 校验错误（HTTP 400），本次存档未写入远端；本地存档已保留。";
      }
      view.action = "修复方式：在 campusmate 目录重启 node server/index.js；在此之前不会用旧远端覆盖本地。";
      view.badge = syncStatus === "saved" ? "需重启后端" : "校验失败";
      return view;
    }

    if (failureKind === "fatal") {
      view.title = "同步被后端拒绝";
      view.reason = syncInfo.lastError || "后端拒绝了本次请求。";
      view.action = "本地存档未被修改；请按上面的原因处理后点「立即重试」。";
      view.badge = "被拒绝";
      return view;
    }

    view.title = "同步暂时失败（可重试）";
    view.reason = syncInfo.lastError || "网络超时或后端暂时不可用。";
    view.action = (syncInfo.nextRetryAt
      ? "已保留最新待保存内容，正在自动重试；"
      : "已保留最新待保存内容，可立即重试；") + "本地存档未被修改。";
    view.badge = syncInfo.nextRetryAt ? "自动重试中" : "可立即重试";
    return view;
  }

  /* ---------- S8.1 本机集成配置中心（只渲染脱敏状态，不接触密钥值） ---------- */

  var INTEGRATION_ORDER = ["llm", "feishu", "qq", "wechat"];
  var INTEGRATION_LABELS = {
    llm: "模型 API",
    feishu: "飞书机器人",
    qq: "QQ 机器人",
    wechat: "微信网关"
  };
  var INTEGRATION_ENTRY_LABELS = {
    llm: "配置模型 API",
    feishu: "配置飞书",
    qq: "配置 QQ",
    wechat: "配置微信"
  };
  var INTEGRATION_DOCS = {
    llm: [
      { href: "https://api-docs.deepseek.com/zh-cn/quick_start/your_first_api_call.md", text: "DeepSeek 快速开始" },
      { href: "https://platform.deepseek.com/api_keys", text: "获取 API Key" }
    ],
    feishu: [
      { href: "https://open.larkoffice.com/document/client-docs/bot-v3/add-custom-bot?lang=zh-CN", text: "飞书自定义机器人文档" }
    ],
    qq: [
      { href: "https://bot.q.qq.com/wiki/develop/api-v2/", text: "QQ 机器人开放文档" }
    ],
    wechat: []
  };
  var INTEGRATION_UNAVAILABLE_NOTE = "需启动本机 Node 服务后才能写入 .env";
  var INTEGRATION_RESTART_NOTE = "保存后在 Node 终端 Ctrl+C，再运行 node server/index.js；重启后再用现有测试推送。";

  function integrationStatus(data) {
    if (data && data.pendingRestart) return { text: "需重启生效", tone: "warn" };
    if (data && data.configured) return { text: "已配置", tone: "ok" };
    return { text: "未配置", tone: "muted" };
  }

  function integrationJumpButton(key, label) {
    return '<button type="button" class="mini-btn integration-jump" data-integration-goto="' +
      esc(key) + '">' + esc(label || INTEGRATION_ENTRY_LABELS[key] || "打开配置") + "</button>";
  }

  function integrationJumpButtons(keys) {
    return (Array.isArray(keys) ? keys : INTEGRATION_ORDER).map(function (key) {
      return integrationJumpButton(key);
    }).join("");
  }

  function integrationDocsHtml(group) {
    var docs = INTEGRATION_DOCS[group] || [];
    var links = docs.map(function (doc) {
      return '<a href="' + esc(doc.href) + '" target="_blank" rel="noopener noreferrer">' + esc(doc.text) + "</a>";
    }).join(" · ");
    var lines = [];
    if (group === "llm") {
      lines.push("兼容 OpenAI 的 /chat/completions 服务；也可填写其他兼容服务地址。");
    }
    if (group === "feishu") {
      lines.push("安全设置可使用签名或关键词；若使用关键词，请包含 CampusMate。");
    }
    if (group === "qq") {
      lines.push("AppID / AppSecret 来自 QQ 开放平台；group_openid 仍需通过现有一次性监听脚本或官方事件获取，网页不会自动换取。");
    }
    if (group === "wechat") {
      lines.push("这里只配置实验开关与服务地址，不提供非官方申请链接；扫码、配对和 context_token 仍由现有微信网关页面管理，登录态保存在 server/data/wechat-gateway.json。");
    }
    return '<p class="io-hint integration-docs">' +
      (links ? "获取配置：" + links + "。" : "") +
      esc(lines.join(" ")) + "</p>";
  }

  function integrationPlaceholder(has, secret) {
    if (secret) return has ? "已配置，留空表示不修改" : "未配置";
    return "";
  }

  function integrationFieldHtml(group, name, label, value, options) {
    var opts = options || {};
    var id = "integration-" + group + "-" + name;
    var cleared = Boolean(opts.cleared);
    var placeholder = cleared ? "保存后将清空，输入新值可取消" : (opts.placeholder || "");
    var attrs = ' class="px-input" id="' + id + '" data-integration-field="' + esc(name) + '"';
    if (opts.secret) {
      attrs += ' type="password" autocomplete="new-password" data-integration-secret="1"';
    } else {
      attrs += ' type="' + esc(opts.type || "text") + '" value="' + esc(value == null ? "" : value) + '"';
    }
    attrs += ' placeholder="' + esc(placeholder) + '"';
    var control = '<input' + attrs + ">";
    var clearBtn = opts.secret
      ? '<button type="button" class="mini-btn integration-clear' + (cleared ? " is-cleared" : "") +
        '" data-integration-clear="' + esc(group) + '" data-integration-clear-field="' + esc(name) +
        '" aria-pressed="' + (cleared ? "true" : "false") + '">' +
        (cleared ? "取消清除" : "清除") + "</button>"
      : "";
    var clearHint = opts.secret
      ? '<span class="integration-field-hint" data-integration-hint-field="' + esc(name) + '"' +
        (cleared ? "" : " hidden") + ">" + (cleared ? "保存后将清空该字段" : "") + "</span>"
      : "";
    return '<label class="integration-field" for="' + id + '">' +
      '<span class="form-label">' + esc(label) + "</span>" +
      '<span class="integration-control">' + control + clearBtn + "</span>" +
      clearHint +
    "</label>";
  }

  function integrationDraftValue(ui, group, name, fallback) {
    var drafts = ui && ui.drafts && ui.drafts[group];
    if (drafts && Object.prototype.hasOwnProperty.call(drafts, name)) return drafts[name];
    return fallback == null ? "" : fallback;
  }

  function integrationGroupHtml(group, ui) {
    var data = ui && ui.groups ? ui.groups[group] : null;
    var status = integrationStatus(data);
    var busy = ui && ui.busyGroup === group;
    var clearedList = (ui && ui.clear && ui.clear[group]) || [];
    var notice = ui && ui.notice && ui.notice.group === group ? ui.notice : null;
    var noticeClass = "integration-notice" +
      (notice && notice.tone === "ok" ? " is-ok" : notice && notice.tone === "error" ? " is-error" : "");
    var fields = [];

    if (group === "llm") {
      fields.push(integrationFieldHtml("llm", "baseUrl", "BASE URL",
        integrationDraftValue(ui, "llm", "baseUrl", data && data.baseUrl),
        { placeholder: "https://api.deepseek.com/v1" }));
      fields.push(integrationFieldHtml("llm", "apiKey", "API Key", "",
        { secret: true, cleared: clearedList.indexOf("apiKey") >= 0,
          placeholder: integrationPlaceholder(data && data.hasApiKey, true) }));
      fields.push(integrationFieldHtml("llm", "model", "文本模型",
        integrationDraftValue(ui, "llm", "model", data && data.model),
        { placeholder: "deepseek-chat" }));
    }

    if (group === "feishu") {
      fields.push(integrationFieldHtml("feishu", "webhook", "Webhook", "",
        { secret: true, cleared: clearedList.indexOf("webhook") >= 0,
          placeholder: integrationPlaceholder(data && data.hasWebhook, true) }));
      fields.push(integrationFieldHtml("feishu", "secret", "签名密钥（可选）", "",
        { secret: true, cleared: clearedList.indexOf("secret") >= 0,
          placeholder: integrationPlaceholder(data && data.hasSecret, true) }));
    }

    if (group === "qq") {
      fields.push(integrationFieldHtml("qq", "appId", "AppID",
        integrationDraftValue(ui, "qq", "appId", data && data.appId),
        { placeholder: "来自 QQ 开放平台" }));
      fields.push(integrationFieldHtml("qq", "appSecret", "AppSecret", "",
        { secret: true, cleared: clearedList.indexOf("appSecret") >= 0,
          placeholder: integrationPlaceholder(data && data.hasAppSecret, true) }));
      fields.push(integrationFieldHtml("qq", "groupOpenId", "群 OpenID",
        integrationDraftValue(ui, "qq", "groupOpenId", data && data.groupOpenId),
        { placeholder: "group_openid（需现有监听脚本或官方事件获取）" }));
    }

    if (group === "wechat") {
      fields.push('<label class="schedule-check integration-check" for="integration-wechat-enabled">' +
        '<input type="checkbox" id="integration-wechat-enabled" data-integration-field="enabled"' +
        (data && data.enabled ? " checked" : "") + ">" +
        "<span>启用微信 iLink 网关（实验性，默认关闭）</span></label>");
      fields.push(integrationFieldHtml("wechat", "baseUrl", "服务地址",
        integrationDraftValue(ui, "wechat", "baseUrl", data && data.baseUrl),
        { placeholder: "https://ilinkai.weixin.qq.com" }));
    }

    return '<section class="integration-group" id="integration-' + esc(group) +
      '" data-integration-group="' + esc(group) + '" aria-label="' + esc(INTEGRATION_LABELS[group]) + '">' +
      '<div class="integration-head">' +
        '<span class="integration-title">' + esc(INTEGRATION_LABELS[group]) + "</span>" +
        badge(status.text, status.tone) +
      "</div>" +
      '<form class="integration-form" data-integration-form="' + esc(group) + '" autocomplete="off" novalidate>' +
        fields.join("") +
        '<div class="io-actions integration-actions">' +
          '<button type="submit" class="px-btn primary" data-integration-save="' + esc(group) + '"' +
            (busy ? " disabled" : "") + ">" + (busy ? "保存中…" : "保存本组配置") + "</button>" +
          '<span class="io-hint">密钥留空表示保留原值；只有点「清除」才会删除。</span>' +
        "</div>" +
      "</form>" +
      integrationDocsHtml(group) +
      '<p class="' + noticeClass + '" id="integrationNotice-' + esc(group) + '" role="status"' +
        (notice && notice.text ? "" : " hidden") + ">" + esc(notice && notice.text ? notice.text : "") + "</p>" +
    "</section>";
  }

  function integrationSectionHtml(ui) {
    var state = ui || {};
    var available = Boolean(state.available);
    var globalNotice = state.notice && !state.notice.group && state.notice.text ? state.notice : null;
    var globalNoticeHtml = globalNotice
      ? '<p class="integration-notice' + (globalNotice.tone === "error" ? " is-error" : globalNotice.tone === "ok" ? " is-ok" : "") +
        '" role="status">' + esc(globalNotice.text) + "</p>"
      : "";
    var headerBadge = !available ? badge("需本机后端", "muted")
      : state.restartRequired ? badge("有待生效配置", "warn") : badge("仅写入 campusmate/.env", "honest");
    var head = cardHead("集成配置", headerBadge);
    var intro = '<p class="card-note">统一填写模型 API、飞书、QQ 与微信网关的基础配置，保存后写入本机 campusmate/.env。' +
      "密钥只存在服务端文件中，网页不会回显明文；配置不会写入浏览器存档、localStorage、sessionStorage、SQLite 或导出文件。</p>";

    if (!available) {
      return '<article class="px-card integration-card" id="integrationCard">' + head + intro +
        globalNoticeHtml +
        '<p class="integration-unavailable" id="integrationUnavailable">' + esc(INTEGRATION_UNAVAILABLE_NOTE) +
          "。纯静态 file:// 或后端不可用时，这里不会把配置写进 localStorage 冒充已保存。</p>" +
        '<p class="io-hint">启动方式：在 campusmate 目录运行 <code>node server/index.js</code>，再用 http://127.0.0.1:4180/ 打开本页。</p>' +
        '<p class="io-hint source-inline" id="integrationSourceHint">真实保存 .env、飞书/QQ/微信配置和 SQLite 同步需要下载本机完整版：' +
          sourceLink(SOURCE_LINKS.zip, "下载源码 ZIP", "source-text-link") + " · " +
          sourceLink(SOURCE_LINKS.readme, "本机部署说明", "source-text-link") + "。</p>" +
      "</article>";
    }

    return '<article class="px-card integration-card" id="integrationCard">' + head + intro +
      globalNoticeHtml +
      '<div class="io-actions integration-toolbar">' +
        '<button type="button" class="px-btn" id="integrationReloadBtn">重新读取 .env</button>' +
        '<span class="io-hint">' + esc(INTEGRATION_RESTART_NOTE) + "</span>" +
      "</div>" +
      '<div class="integration-grid">' + INTEGRATION_ORDER.map(function (group) {
        return integrationGroupHtml(group, state);
      }).join("") + "</div>" +
      '<p class="io-hint">网页配置仅本机自部署可用，不提供公网或多租户配置；.env 已被 .gitignore 忽略，不要提交真实密钥。' +
        "保存后本机 Node 进程仍使用旧配置，需要手动重启才会生效。</p>" +
    "</article>";
  }

  /* ---------- S8.3 静态演示源码与本机完整版入口（只做外链展示，不改业务） ---------- */
  var SOURCE_LINKS = {
    repo: "https://github.com/Jun516/campusmate",
    zip: "https://github.com/Jun516/campusmate/archive/refs/heads/main.zip",
    readme: "https://github.com/Jun516/campusmate/blob/main/campusmate/README.md"
  };

  function sourceLink(href, text, className) {
    return '<a class="' + esc(className) + '" href="' + esc(href) +
      '" target="_blank" rel="noopener noreferrer">' + esc(text) + "</a>";
  }

  function sourceEntryHtml(syncActive) {
    var intro = syncActive
      ? "浏览器存档不会上传到 GitHub，也不会包含在下载包里；需要 SQLite 同步、真实 .env 与飞书/QQ/微信配置时，可下载源码在本机运行。"
      : "当前是纯静态演示：数据只保存在浏览器 localStorage，不会上传到 GitHub，也不会包含在下载包里。" +
        "真实保存 .env、飞书/QQ/微信配置和 SQLite 同步需要下载本机完整版。";
    return '<article class="px-card source-card" id="sourceCard">' +
      cardHead("源码与本机完整版", badge("GitHub 开源", "honest")) +
      '<p class="card-note">' + esc(intro) + "</p>" +
      '<div class="io-actions source-actions">' +
        sourceLink(SOURCE_LINKS.repo, "GitHub 源码", "px-btn source-link primary") +
        sourceLink(SOURCE_LINKS.zip, "下载源码 ZIP", "px-btn source-link") +
        sourceLink(SOURCE_LINKS.readme, "本机部署说明", "px-btn source-link") +
      "</div>" +
      '<p class="io-hint">ZIP 是源码包，不是 exe 安装包；完整本机运行需要 Node.js 22.5+，部署步骤看 README。' +
        "不提供 Windows 安装包、云端演示、公网多用户版或一键部署。</p>" +
    "</article>";
  }

  function renderSave(state, ctx) {
    var info = CM.storage.getInfo();
    var backupText = info.backup ? formatStamp(info.backup.savedAt) : "无";
    var storageMode = info.memory ? "内存回退（localStorage 不可用）" : "localStorage";
    var syncInfo = CM.sync && CM.sync.getInfo ? CM.sync.getInfo() : null;
    var syncActive = Boolean(syncInfo && syncInfo.available);
    var syncModeText = syncActive
      ? (syncInfo.mode === "file" ? "JSON 文件同步" : "SQLite 同步")
      : "浏览器本地模式";
    var learned = Array.isArray(state.finance.learnedRules) ? state.finance.learnedRules : [];
    var learnedEnabled = learned.filter(function (rule) { return rule.enabled; }).length;

    var syncHint = !syncInfo || !syncInfo.supported
      ? "file:// 纯静态模式：数据只存浏览器 localStorage，本地后端未启用（功能不受影响）。"
      : syncActive
        ? "后端可用（" + (syncInfo.dataDir || "server/data") + "）：账务写入后自动防抖同步；失败时本地数据仍保留。"
        : "本地后端未连接：" + (syncInfo.lastError || "请运行 node server/index.js") + "。当前继续使用浏览器本地存档。";

    var syncStatusLabels = {
      idle: "未同步",
      saving: "正在保存",
      saved: "已同步",
      error: "同步失败",
      conflict: "同步冲突",
      "schema-rejected": "后端版本/校验失败"
    };
    var syncStatus = syncInfo ? String(syncInfo.status || "idle") : "idle";
    var syncStatusText = syncStatusLabels[syncStatus] || "未同步";
    var syncStatusTone = syncStatus === "saved"
      ? "ok"
      : (syncStatus === "error" || syncStatus === "schema-rejected" || syncStatus === "conflict" ? "danger" : "muted");
    var syncPending = Boolean(syncInfo && (syncInfo.pendingWrite || syncInfo.unflushed));

    var conflict = ctx && ctx.syncConflict ? ctx.syncConflict : null;
    var conflictReason = conflict && conflict.decision ? String(conflict.decision.reason || "") : "";
    // S6.5：乐观锁 409 冲突（服务端已被微信网关或其他标签页推进）使用独立文案与操作。
    var revisionConflict = Boolean(conflict) && (
      conflictReason === "stale-revision" ||
      conflictReason === "stale-updatedAt" ||
      conflict.kind === "conflict" ||
      conflict.conflict === true
    );
    var conflictText = "";
    if (revisionConflict) {
      var conflictRevision = conflict.revision != null ? String(conflict.revision) : "未知";
      var conflictTime = conflict.updatedAt || (conflict.decision && conflict.decision.remoteUpdatedAt) || "";
      conflictText = "服务端账本已被微信网关或其他写入更新（服务端 revision " + conflictRevision +
        "，时间 " + formatStamp(conflictTime) + "）。本页基于旧版本，保存已被拒绝（HTTP 409），后端账本没有被修改。";
    } else if (conflictReason === "local-newer") {
      conflictText = "本地存档比后端新（本地 " + formatStamp(conflict.decision.localUpdatedAt) + " / 后端 " +
        formatStamp(conflict.decision.remoteUpdatedAt) + "），已阻止旧远端覆盖。";
    } else if (conflictReason === "invalid-time") {
      conflictText = "本地或后端时间戳无法解析，不能自动判断新旧，需要你手动选择。";
    } else if (conflictReason === "same-time-different-content") {
      conflictText = "本地与后端时间相同但业务内容不同，不能自动合并。";
    } else if (conflictReason === "schema-mismatch-content") {
      conflictText = "本地 schema v" + conflict.decision.localSchemaVersion + " 与后端 v" +
        conflict.decision.remoteSchemaVersion + " 不同且内容不一致。";
    } else if (conflictReason === "pending-local-writes") {
      conflictText = "本地仍有未同步写入，后端存档也变化，不能判定为已同步。";
    } else if (conflict) {
      conflictText = "本地与后端存档不一致，需要你手动选择保留哪一份。";
    }

    var conflictIntro = revisionConflict
      ? "未解决的同步冲突（服务端较新）"
      : "未解决的同步冲突";
    var conflictHint = revisionConflict
      ? "推荐先「保留服务端版本并刷新」，这样能看到微信刚记的新账；如确需保留本页内容，请先下载本地备份，再二次确认覆盖。"
      : "推荐保留浏览器本地存档并立即上传；只有你确认后才载入后端存档。";
    var conflictActions = revisionConflict
      ? '<button type="button" class="px-btn primary" id="syncConflictLoad">保留服务端版本并刷新</button>' +
        '<button type="button" class="px-btn" id="syncConflictDownload">下载本地备份后刷新</button>' +
        '<button type="button" class="px-btn danger" id="syncConflictForce">仍用本页覆盖（需确认）</button>' +
        '<button type="button" class="px-btn" id="syncConflictLater">稍后处理</button>'
      : '<button type="button" class="px-btn primary" id="syncConflictKeep">保留本地并上传</button>' +
        '<button type="button" class="px-btn" id="syncConflictLoad">仍载入后端存档</button>' +
        '<button type="button" class="px-btn" id="syncConflictLater">稍后处理</button>';
    var conflictFootnote = revisionConflict
      ? "「保留服务端版本」会先把当前浏览器存档备份到 " + esc(CM.storage.OVERWRITE_KEY) +
        " 再载入后端账本；「仍用本页覆盖」必须二次确认，并基于刚拉取到的最新 revision 提交。"
      : "选择「仍载入后端存档」前会先备份当前本地存档到 " + esc(CM.storage.OVERWRITE_KEY) + "。";

    var syncNotices = "";
    if (conflict) {
      syncNotices += '<div class="sync-conflict" role="alert">' +
        '<div class="briefing-head"><span class="briefing-title">' + esc(conflictIntro) + "</span>" +
          badge(revisionConflict ? "服务端较新" : "本地优先", "danger") + "</div>" +
        '<p class="io-hint">' + esc(conflictText) + " " + esc(conflictHint) + "</p>" +
        '<div class="io-actions">' + conflictActions + "</div>" +
        '<p class="io-hint">' + conflictFootnote + "</p>" +
      "</div>";
    }

    var errorView = syncErrorView(syncInfo, syncStatus);
    if (errorView) {
      syncNotices += '<div class="sync-error" role="alert">' +
        '<div class="briefing-head"><span class="briefing-title">' + esc(errorView.title) + "</span>" +
          badge(errorView.badge, "danger") + "</div>" +
        '<p class="io-hint">' + esc(errorView.reason) + "</p>" +
        '<p class="io-hint sync-action">' + esc(errorView.action) + "</p>" +
        '<div class="io-actions">' +
          '<button type="button" class="px-btn primary" id="syncRetryBtn">立即重试</button>' +
          '<span class="io-hint">最近尝试：' + esc(syncInfo.nextRetryAt ? formatStamp(syncInfo.nextRetryAt) : formatStamp(syncInfo.checkedAt)) + "</span>" +
        "</div>" +
      "</div>";
    } else if (syncPending && !conflict) {
      syncNotices += '<p class="sync-pending">仍有未同步内容：浏览器本地存档已保留，刷新后请确认远端没有覆盖本地。</p>';
    }

    if (info.overwrite) {
      syncNotices += '<div class="io-actions">' +
        '<span class="io-hint">覆盖前备份：' + esc(formatStamp(info.overwrite.savedAt)) +
          "（" + esc(info.overwrite.reason || "overwrite") + "）</span>" +
        '<button type="button" class="px-btn" id="restoreOverwriteBtn">恢复该备份</button>' +
      "</div>";
    }

    var capItems = [
      ["AI 对话", "ai", "未配置时回退本地规则问答"],
      ["飞书推送", "feishu", "自定义机器人 Webhook"],
      ["QQ 推送", "qq", "官方机器人主动消息（受限）"]
    ].map(function (row) {
      var ready = Boolean(syncActive && syncInfo.capabilities && syncInfo.capabilities[row[1]]);
      return '<div class="cap-item">' +
        '<span class="cap-name">' + esc(row[0]) + "</span>" +
        badge(ready ? "已配置" : "未配置", ready ? "ok" : "muted") +
        '<span class="cap-note">' + esc(row[2]) + "</span>" +
      "</div>";
    }).join("");

    var learnedRows = learned.map(function (rule) {
      return '<li class="learned-row' + (rule.enabled ? "" : " is-off") + '">' +
        '<span class="learned-key">' + esc(rule.matchText) + "</span>" +
        '<span class="learned-meta">→ ' + esc(rule.category) +
          (rule.merchant ? " · " + esc(rule.merchant) : "") +
          " · 命中 " + (Number(rule.usageCount) || 0) + " 次</span>" +
        badge(rule.enabled ? "启用" : "停用", rule.enabled ? "ok" : "muted") +
        '<button type="button" class="mini-btn" data-learned-toggle="' + esc(rule.id) + '" data-learned-next="' +
          (rule.enabled ? "0" : "1") + '" aria-label="' + (rule.enabled ? "停用学习规则：" : "启用学习规则：") + esc(rule.matchText) + '">' +
          (rule.enabled ? "停用" : "启用") + "</button>" +
        '<button type="button" class="row-x" data-del-learned="' + esc(rule.id) + '" aria-label="删除学习规则：' + esc(rule.matchText) + '">×</button>' +
      "</li>";
    }).join("");

    var kv = [
      ["存储 Key", info.key],
      ["schemaVersion", "v" + info.schemaVersion],
      ["当前档位", seed.SCENARIOS[state.settings.scenario]],
      ["皮肤", seed.SKINS[state.settings.skin]],
      ["数据大小", info.bytes + " B"],
      ["最近保存", formatStamp(state.updatedAt)],
      ["今日学习 XP", state.study.xpToday + " / " + seed.STUDY_XP_DAILY_CAP],
      ["NOW 纸条更新", state.diary.nowNoteUpdatedAt ? formatStamp(state.diary.nowNoteUpdatedAt) : "未编辑"],
      ["手动日记 / 规矩", state.diary.entries.length + " 条 / " + state.messenger.rules.length + " 条"],
      ["待确认订阅账单", state.finance.pending.length + " 笔"],
      ["最近早报", state.messenger.briefing.date
        ? state.messenger.briefing.date + (state.messenger.briefing.silent ? " · 静默" : " · 推送")
        : "未生成"],
      ["损坏 JSON 备份", backupText],
      ["导入覆盖备份", info.overwrite ? formatStamp(info.overwrite.savedAt) : "无"],
      ["档位切换备份", info.scenarioBackup ? formatStamp(info.scenarioBackup.savedAt) : "无"],
      ["学习规则", learnedEnabled + " / " + learned.length + " 条启用"],
      ["普通对话确认", state.preferences.confirmOptionalWrites === false
        ? "随全局偏好跳过"
        : (state.preferences.confirmChatWrites === false ? "已关闭（直接写入）" : "开启")],
      ["后端同步", syncModeText],
      ["同步状态", syncStatusText],
      ["服务端 schema", syncInfo && syncInfo.serverSchemaVersion
        ? "v" + syncInfo.serverSchemaVersion + (syncInfo.schemaMismatch ? "（低于前端 v" + CM.storage.SCHEMA_VERSION + "）" : "")
        : "未知（未连接或旧版）"],
      ["待同步内容", syncPending ? "有（刷新后需确认）" : "无"],
      ["存储模式", storageMode]
    ].map(function (pair) {
      return '<div class="kv-box' + (pair[0] === "存储 Key" ? " is-wide" : "") + '"><div class="kv-k">' + esc(pair[0]) + "</div>" +
        '<div class="kv-v">' + esc(pair[1]) + "</div></div>";
    }).join("");

    var confirmPref = state.preferences.confirmOptionalWrites !== false;
    var chatPref = state.preferences.confirmChatWrites !== false;
    var scenarioBackup = info.scenarioBackup;

    return sourceEntryHtml(syncActive) + '<article class="px-card">' +
      cardHead("存档与自检", badge("schemaVersion: " + info.schemaVersion)) +
      '<div class="kv-grid">' + kv + "</div>" +
      '<div class="pref-block">' +
        '<label class="pref-label" for="prefConfirm">' +
          '<input type="checkbox" id="prefConfirm"' + (confirmPref ? " checked" : "") + ">" +
          "<span>统一确认偏好：非账务写入（NOW 纸条 / 手动日记 / 长期规矩 / 早报 / 对话）先弹确认卡</span>" +
        "</label>" +
        '<p class="pref-hint">账务写入（自然语言记账、订阅确认入账）与所有删除/忽略操作始终强制确认，不受此开关影响；每次写入都提供单步撤销。</p>' +
      "</div>" +
      '<div class="pref-block">' +
        '<label class="pref-label" for="prefChatConfirm">' +
          '<input type="checkbox" id="prefChatConfirm"' + (chatPref ? " checked" : "") + ">" +
          "<span>普通对话写入前确认</span>" +
        "</label>" +
        '<p class="pref-hint">关闭后普通问答（本地规则或大模型普通回复）直接追加 user/bot 消息并可撤销；大模型记账建议、删除与导入仍强制确认。仅在「统一确认偏好」开启时生效。</p>' +
      "</div>" +
      '<div class="io-block">' +
        '<div class="briefing-head"><span class="briefing-title">导入 / 导出 JSON</span>' +
          badge("覆盖前自动备份", "honest") + "</div>" +
        '<textarea class="io-input" id="ioText" rows="4" aria-label="导入导出的 JSON 文本" placeholder="点「导出到文本框」查看当前存档，或粘贴备份 JSON 后点「校验并导入」"></textarea>' +
        '<div class="io-actions">' +
          '<button type="button" class="px-btn" id="exportBtn">导出到文本框</button>' +
          '<button type="button" class="px-btn" id="downloadBtn">下载 .json</button>' +
          '<button type="button" class="px-btn" id="importBtn">校验并导入</button>' +
        "</div>" +
        '<p class="io-hint">导入先分流「JSON 解析失败」与「结构不完整（缺少 settings / finance.ledger / tasks / subscriptions）」，通过校验后仍需二次确认；覆盖前写入 ' +
          esc(info.overwriteKey) + '。</p>' +
        '<div class="io-actions">' +
          '<button type="button" class="px-btn" id="restoreScenarioBtn"' + (scenarioBackup ? "" : " disabled") + ">恢复旧档位</button>" +
          '<span class="io-hint">' + (scenarioBackup
            ? "档位备份：" + esc(formatStamp(scenarioBackup.savedAt)) + " · " + esc(seed.SCENARIOS[scenarioBackup.scenario] || scenarioBackup.scenario) + "（恢复前会先备份当前存档）"
            : "暂无档位备份：切换一次演示档位后即可恢复") + "</span>" +
        "</div>" +
      "</div>" +
      '<div class="io-block s5-block">' +
        '<div class="briefing-head"><span class="briefing-title">本地后端与导出</span>' +
          badge("实验性 · 不接外部推送", "honest") + "</div>" +
        '<p class="io-hint">导出内容由浏览器本地生成，双击 index.html（file://）同样可用；本地后端只监听 127.0.0.1，' +
          "不接真实 OCR、大模型或第三方推送，也不会发起出站网络请求。</p>" +
        '<div class="io-actions">' +
          '<button type="button" class="px-btn" id="exportMdBtn">下载 Markdown</button>' +
          '<button type="button" class="px-btn" id="exportSqlBtn">下载 SQLite 脚本</button>' +
          '<button type="button" class="px-btn" id="webhookPreviewBtn">预览 Webhook 载荷</button>' +
        "</div>" +
        '<pre class="hook-preview" id="webhookPreview" hidden></pre>' +
        '<details class="s5-detail">' +
          "<summary>本地后端骨架与接口（可选，需手动启动）</summary>" +
          "<ul>" +
            "<li><code>node server/index.js</code> → http://127.0.0.1:4180/（同时托管本页静态文件）</li>" +
            "<li><code>GET /api/health</code> 健康检查与开关状态</li>" +
            "<li><code>POST /api/export/markdown</code> 传入 <code>{\"state\": {...}}</code> 返回 Markdown</li>" +
            "<li><code>POST /api/export/sqlite</code> 生成 SQL 脚本；Node 支持时同时落 .sqlite3</li>" +
            "<li><code>POST /api/webhook/experimental</code> 默认关闭，仅追加本地 outbox，不真实推送</li>" +
            "<li>配置参考 <code>.env.example</code>（占位符，真实 .env 已被忽略，不提交密钥）</li>" +
          "</ul>" +
        "</details>" +
      "</div>" +
      '<div class="io-block s6-block">' +
        '<div class="briefing-head"><span class="briefing-title">状态同步与真实能力</span>' +
          badge(syncModeText, syncActive ? "ok" : "muted") + "</div>" +
        '<p class="io-hint">' + esc(syncHint) + "</p>" +
        syncNotices +
        '<div class="io-actions">' +
          '<button type="button" class="px-btn primary" id="syncSaveBtn"' + (syncActive ? "" : " disabled") + ">立即保存到后端</button>" +
          badge(syncStatusText, syncStatusTone) +
          '<span class="io-hint">' + (syncInfo && syncInfo.lastSavedAt
            ? "最近远端保存：" + esc(formatStamp(syncInfo.lastSavedAt))
            : "尚未向本地后端保存") + "</span>" +
        "</div>" +
        '<div class="cap-grid">' + capItems + "</div>" +
        '<p class="io-hint">API Key / 模型地址 / Webhook 只存在服务端 .env；未配置 AI 时自动回退本地规则问答，未配置群机器人时对应按钮禁用。' +
          "本地后端只有在你手动启动时才会同步。</p>" +
        '<div class="learned-block">' +
          '<div class="briefing-head"><span class="briefing-title">学习规则（修正分类/商户后沉淀）</span>' +
            badge(learnedEnabled + " / " + learned.length + " 条启用", learned.length ? "ok" : "muted") + "</div>" +
          '<p class="io-hint">只有你修改并确认了分类或商户时才学习，且只记关键词（2–' + seed.LEARNED_MATCH_MAX +
            " 字），不学金额、日期和长整句；停用或删除后自动回退内置关键词。</p>" +
          '<ul class="learned-list">' + (learnedRows || '<li class="empty-note">还没有学习规则：在确认卡里改一次分类或事由试试</li>') + "</ul>" +
          '<p class="disabled-hint">停用/启用可撤销；删除为破坏性操作，需二次确认并可单步撤销。</p>' +
        "</div>" +
      "</div>" +
      '<div class="action-row">' +
        '<button type="button" class="px-btn primary" id="selfCheckBtn">运行自检</button>' +
      "</div>" +
      renderSelfCheck(ctx && ctx.selfCheck) +
      '<div class="scope-list">' +
        "<div><b>掌机外壳与基础存档：</b>三皮肤/三档位、五页结构、单 Key 存储、损坏备份、自检。</div>" +
        "<div><b>日常记录：</b>自然语言确认卡、手动记账、A/B/Y 快捷与撤销、任务勾选与拆解、XP 幂等与每日上限。</div>" +
        "<div><b>游戏化与长期规矩：</b>今日冒险摘要（派生）、NOW 纸条编辑落库、手动日记增删、长期规矩增删启停、统一确认与撤销复用。</div>" +
        "<div><b>传令鸟：</b>早报落库与按日去重、静默时段判定、渠道切换、本地规则问答、订阅待确认账单、导入分流与旧档位恢复。</div>" +
        "<div><b>本地后端与导出：</b>可选本地后端骨架与 .env.example、Markdown/SQLite 导出、实验性 Webhook 载荷（仅本地预览，不接真实推送）。</div>" +
        "<div><b>状态同步与真实能力：</b>SQLite 状态同步（覆盖前留 10 版备份）、大模型问答代理（失败回退本地）、飞书/QQ 单向手动推送、修正分类后的记账规则学习。</div>" +
      "</div>" +
    "</article>" +
    integrationSectionHtml(ctx && ctx.integrationUi);
  }

  function renderAll(state, ctx) {
    var d = derive(state);
    var panels = {
      status: document.getElementById("panel-status"),
      quests: document.getElementById("panel-quests"),
      diary: document.getElementById("panel-diary"),
      messenger: document.getElementById("panel-messenger"),
      save: document.getElementById("panel-save")
    };
    var html = {
      status: renderStatus(state, d),
      quests: renderQuests(state, d, ctx),
      diary: renderDiary(state, d),
      messenger: renderMessenger(state, d, ctx),
      save: renderSave(state, ctx)
    };

    Object.keys(panels).forEach(function (key) {
      var node = panels[key];
      if (!node) return;
      node.innerHTML = html[key];
      node.setAttribute("aria-busy", "false");
    });

    return d;
  }

  // S7.8.2：后端 ISO 时间按浏览器本地时区展示为 YYYY-MM-DD HH:mm。
  function formatLocalMinute(value) {
    if (typeof value !== "string" || !value.trim()) return "";
    var ms = Date.parse(value);
    if (!Number.isFinite(ms)) return "";
    var d = new Date(ms);
    var pad = function (num) { return String(num).padStart(2, "0"); };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  // S7.8.5：新增 ready 规则且自动巡检可用时，显示一次性巡检提示文案。
  function newRulePatrolHint(ui, parseStatus) {
    if (!ui || !ui.available || !ui.enabled || !ui.feishuConfigured) return "";
    if (parseStatus !== "ready") return "";
    var text = "新规则会在下一次自动巡检时建立基线；若想立即验证，可点击下方‘立即巡检并推送’。";
    if (ui.repeatWhileMatched) text += " 持续命中重复提醒开启时，达到冷却后也会自动提醒。";
    return text;
  }

  CM.render = {
    renderAll: renderAll,
    syncErrorView: syncErrorView,
    notifyHintText: notifyHintText,
    scheduleHintText: scheduleHintText,
    scheduleStatusText: scheduleStatusText,
    briefLines: briefLines,
    briefRuleLines: briefRuleLines,
    formatLocalMinute: formatLocalMinute,
    newRulePatrolHint: newRulePatrolHint,
    integrationSectionHtml: integrationSectionHtml,
    integrationJumpButtons: integrationJumpButtons,
    integrationStatus: integrationStatus,
    SOURCE_LINKS: SOURCE_LINKS,
    INTEGRATION_ORDER: INTEGRATION_ORDER,
    INTEGRATION_UNAVAILABLE_NOTE: INTEGRATION_UNAVAILABLE_NOTE,
    INTEGRATION_RESTART_NOTE: INTEGRATION_RESTART_NOTE,
    WECHAT_CARD_NOTE: WECHAT_CARD_NOTE,
    wechatPhaseLabel: wechatPhaseLabel,
    wechatHintText: wechatHintText,
    wechatSessionLabel: wechatSessionLabel,
    derive: derive,
    mascot: mascotSvg,
    money: money,
    esc: esc
  };
})();
