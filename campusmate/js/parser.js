(function () {
  "use strict";

  var CM = (window.CM = window.CM || {});
  var seed = CM.seed;

  var CATEGORY_KEYWORDS = [
    { category: "餐饮", words: ["食堂", "早饭", "午饭", "晚饭", "早餐", "午餐", "晚餐", "盖饭", "套餐", "快餐", "面", "馄饨", "饺子", "米饭", "外卖", "夜宵", "麻辣烫", "烧烤", "小炒", "菜"] },
    { category: "饮品零食", words: ["奶茶", "咖啡", "拿铁", "美式", "果茶", "可乐", "饮料", "零食", "面包", "蛋糕", "冰淇淋", "瑞幸", "蜜雪", "雪糕", "酸奶"] },
    { category: "学习书本", words: ["书", "教材", "参考书", "打印", "复印", "文具", "笔", "本子", "题库", "真题卷", "网课", "作业本"] },
    { category: "交通社交", words: ["公交", "地铁", "打车", "高铁", "车票", "聚餐", "火锅", "AA", "请客", "理发", "健身", "电影", "门票", "话费"] },
    { category: "订阅其他", words: ["会员", "订阅", "续费", "月卡", "云盘", "网盘", "空间", "流量", "快递", "充值"] }
  ];

  var MAX_CENTS = 100000000;

  function amountToCents(rawText) {
    var text = String(rawText == null ? "" : rawText).trim();
    if (!text) return { ok: false, error: "先输入金额，例如 18 或 18.50" };

    var cleaned = text.replace(/[¥￥\s]/g, "").replace(/(元|块钱|块|人民币|rmb|RMB)/g, "");
    if (!cleaned) return { ok: false, error: "先输入金额，例如 18 或 18.50" };
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return { ok: false, error: "金额只能包含数字和小数点" };

    var decimals = cleaned.split(".")[1];
    if (decimals && decimals.length > 2) return { ok: false, error: "金额最多两位小数" };

    var value = Number(cleaned);
    if (!Number.isFinite(value)) return { ok: false, error: "金额无法解析" };
    if (value <= 0) return { ok: false, error: "金额必须大于 0" };

    var cents = Math.round(value * 100);
    if (cents > MAX_CENTS) return { ok: false, error: "金额超过上限 ¥1,000,000" };
    return { ok: true, cents: cents };
  }

  function detectCategory(text) {
    var value = String(text || "");
    for (var i = 0; i < CATEGORY_KEYWORDS.length; i++) {
      var group = CATEGORY_KEYWORDS[i];
      for (var j = 0; j < group.words.length; j++) {
        if (value.indexOf(group.words[j]) >= 0) return group.category;
      }
    }
    return "订阅其他";
  }

  function parseNl(rawText) {
    var text = String(rawText == null ? "" : rawText).trim();
    if (!text) {
      return { kind: "unknown", reason: "empty", message: "先输入一句指令，例如「食堂晚饭 18」或「学习 1.5h」。" };
    }

    var hourMatch = text.match(/(\d+(?:\.\d{1,2})?)\s*(?:个)?\s*(?:小时|钟头|h|H)/);
    var hasMoneyUnit = /(?:[¥￥]\s*\d)|(?:\d+(?:\.\d{1,2})?\s*(?:元|块))/.test(text);
    var studyVerb = /学习|自习|刷题|看书|背单词/.test(text);

    if (studyVerb && (hourMatch || !hasMoneyUnit)) {
      var hoursText = hourMatch ? hourMatch[1] : "1";
      var hours = Number(hoursText);
      if (!Number.isFinite(hours) || hours <= 0) {
        return { kind: "unknown", reason: "bad-hours", message: "学习时长必须大于 0，例如「学习 1.5h」。" };
      }
      if (hours > 12) {
        return { kind: "unknown", reason: "bad-hours", message: "单次学习时长不要超过 12 小时。" };
      }
      return {
        kind: "study",
        hours: Math.round(hours * 100) / 100,
        note: text,
        source: "nl"
      };
    }

    var token = "";
    var explicit = text.match(/(?:[¥￥]\s*(\d+(?:\.\d{1,2})?))|(?:(\d+(?:\.\d{1,2})?)\s*(?:元|块))/);
    if (explicit) token = explicit[1] || explicit[2] || "";
    if (!token) {
      var all = text.match(/-?\d+(?:\.\d{1,2})?/g);
      if (all && all.length) token = all[all.length - 1];
    }
    if (!token) {
      return { kind: "unknown", reason: "no-amount", message: "没识别到金额，试试「食堂晚饭 18」或「奶茶 14.5」。" };
    }

    var amount = amountToCents(token);
    if (!amount.ok) {
      return { kind: "unknown", reason: "bad-amount", message: amount.error };
    }

    var note = text.split(token).join(" ").replace(/[¥￥]/g, " ").replace(/(元|块钱|块)/g, " ").replace(/\s+/g, " ").trim();
    if (!note) note = "随手记账";

    return {
      kind: "expense",
      source: "nl",
      draft: {
        note: note,
        amountCents: amount.cents,
        category: detectCategory(text),
        date: seed.todayISO(0)
      }
    };
  }

  function parseReceipt(rawText) {
    var lines = String(rawText == null ? "" : rawText)
      .split(/\r?\n/)
      .map(function (line) { return line.trim(); })
      .filter(Boolean);

    if (!lines.length) {
      return { ok: false, error: "先输入小票文本，每行一条，例如「美式咖啡 9.9」。" };
    }

    var items = [];
    var rejected = [];
    var skipped = [];

    lines.forEach(function (line) {
      if (/合计|总计|应付|实收|实付|找零|优惠|折扣|会员|订单编号|单号|人数/.test(line)) {
        skipped.push(line);
        return;
      }
      var numbers = line.match(/-?\d+(?:\.\d{1,2})?/g);
      if (!numbers || !numbers.length) {
        rejected.push(line);
        return;
      }
      var token = numbers[numbers.length - 1];
      var amount = amountToCents(token);
      if (!amount.ok) {
        rejected.push(line);
        return;
      }
      var note = line.split(token).join(" ").replace(/[¥￥]/g, " ").replace(/[元块钱:：xX*·]/g, " ").replace(/\s+/g, " ").trim();
      items.push({
        note: note || "小票项目",
        amountCents: amount.cents,
        category: detectCategory(line)
      });
    });

    if (!items.length) {
      return { ok: false, error: "没有识别到可用金额，请检查每行是否带数字金额。" };
    }

    var total = items.reduce(function (sum, item) { return sum + item.amountCents; }, 0);
    return { ok: true, items: items, rejected: rejected, skipped: skipped, totalCents: total };
  }

  // 本地规则问答：只做关键词匹配，不联网、不调用大模型；facts 由调用方从派生值组装。
  function answerLocal(rawText, facts) {
    var text = String(rawText == null ? "" : rawText).trim();
    if (!text) return { ok: false, error: "先输入一句问题，例如「还剩多少钱」。" };
    if (text.length > seed.CHAT_TEXT_MAX) {
      return { ok: false, error: "单条消息最多 " + seed.CHAT_TEXT_MAX + " 字" };
    }
    var f = facts || {};

    if (/还剩|余额|剩多少|多少钱|生活费|预算/.test(text)) {
      return {
        ok: true,
        topic: "balance",
        reply: "本月预算 " + f.budget + "，已花 " + f.spent + "，还剩 " + f.remaining + "（HP " + f.hpPct + "%）。"
      };
    }

    if (/最多|哪项|分类|占比|花哪/.test(text)) {
      if (!f.hasSpend) {
        return { ok: true, topic: "category", reply: "本月还没有账目，先记一笔再来看分类占比喵。" };
      }
      return {
        ok: true,
        topic: "category",
        reply: "本月花得最多的是「" + f.topCategory + "」" + f.topCents + "，占已花 " + f.topPct + "。"
      };
    }

    if (/续费|订阅|扣费|到期/.test(text)) {
      if (!f.urgentCount) {
        return {
          ok: true,
          topic: "subscription",
          reply: "3 天内没有订阅扣费；最近一笔是「" + f.nextSubName + "」" + f.nextSubText + "。"
        };
      }
      return {
        ok: true,
        topic: "subscription",
        reply: f.urgentCount + " 项订阅将在 3 天内扣费，最急的是「" + f.urgentName + "」" + f.urgentText +
          "，可在状态页加入待确认账单。"
      };
    }

    if (/学习|进度|XP|经验|自习/.test(text)) {
      return {
        ok: true,
        topic: "study",
        reply: "本周学习 " + f.studyHours + "，目标 " + f.weeklyGoal + "；今日学习 XP " + f.xpToday + "/" + f.xpCap + "。"
      };
    }

    if (/任务|Boss|待办|拆解/i.test(text)) {
      return {
        ok: true,
        topic: "task",
        reply: "任务完成 " + f.tasksDone + "/" + f.tasksTotal + " 项，子步骤 " + f.stepsDone + "/" + f.stepsTotal +
          "；先挑一项点「拆解」再开始喵。"
      };
    }

    return { ok: false, error: "本地规则只支持余额、分类占比、续费、学习进度与任务进度。" };
  }

  CM.parser = {
    amountToCents: amountToCents,
    detectCategory: detectCategory,
    parseNl: parseNl,
    parseReceipt: parseReceipt,
    answerLocal: answerLocal
  };
})();
