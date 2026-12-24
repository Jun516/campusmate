#!/usr/bin/env node
"use strict";

/*
 * S6.4 微信消息命令解析与草稿状态机（纯函数，无 IO）。
 *
 * - 只读查询：余额 / 今日支出等，直接用服务端存档派生，不写账。
 * - 记账文本：只生成待确认草稿与编号，绝不直接 addLedger。
 * - 确认 / 取消：由网关在持久化层执行，这里只负责状态校验与文案。
 *
 * 金额、分类、学习规则全部复用 js/parser.js 与 js/model.js，不另写一套规则。
 */

const shared = require("./shared.js");

const PAIR_CODE_TTL_MS = 10 * 60 * 1000;
const DRAFT_TTL_MS = 15 * 60 * 1000;
const MAX_REPLY_LEN = 480;

const QUERY_RE = /余额|还剩|剩多少|多少钱|生活费|预算|今日支出|今天支出|今日花销|今天花销|今天花了|今日花了|本月支出|这个月支出|花了多少|任务进度|任务完成多少|待办/;

// S6.6.3：确定性拦截“不支持的自然语言写操作意图”，不依赖模型提示词。
const WRITE_INTENT_REPLY = "目前微信只支持查询和记账草稿确认，不能删除或修改任务、账目、日记、规矩与设置。";
const WRITE_TARGET = "任务|待办|账目|账单|账本|日记|规矩|规则|记录|数据|存档|设置|预算|账";
const WRITE_INTENT_PATTERNS = [
  // 把…任务/账目/日记…删掉/清空/完成/勾选/改…
  new RegExp("把[^，。！？\\n]{0,12}(" + WRITE_TARGET + ")[^，。！？\\n]{0,10}(删|清空|清除|重置|完成|勾选|打勾|改|加)"),
  // 删除/清空/重置 + 对象
  new RegExp("(删除|删掉|删了|清空|清除|重置)[^，。！？\\n]{0,10}(" + WRITE_TARGET + ")"),
  // 勾选/完成/新增/修改 + 任务等
  new RegExp("(勾选|打勾|标记完成|标记为完成|完成掉|完成了|完成一下|新增|添加|新建|修改|改一下)[^，。！？\\n]{0,8}(任务|账目|账单|日记|规矩|规则)"),
  // 写 / 记 / 修改日记
  new RegExp("(写|记|补写|添加|新增|修改|删除)[^，。！？\\n]{0,6}日记"),
  // 新增 / 修改 / 删除长期规矩
  new RegExp("(新增|添加|新建|修改|删除|调整)[^，。！？\\n]{0,6}(规矩|规则)"),
  // 导入 / 恢复 / 还原 / 覆盖存档或数据
  new RegExp("(导入|恢复|还原|覆盖)[^，。！？\\n]{0,6}(存档|备份|数据|账本|账目|文件|设置)")
];

function detectWriteIntent(text) {
  const raw = String(text == null ? "" : text).trim();
  if (!raw) return false;
  return WRITE_INTENT_PATTERNS.some(function (pattern) { return pattern.test(raw); });
}

function trimReply(text) {
  const value = String(text == null ? "" : text).trim();
  return value.length > MAX_REPLY_LEN ? value.slice(0, MAX_REPLY_LEN - 1) + "…" : value;
}

function money(cents) {
  const render = shared.load().render;
  return render && render.money ? render.money(cents) : "¥" + (Number(cents) / 100).toFixed(2);
}

function helpText() {
  return trimReply(
    "CampusMate 微信网关支持：\n" +
    "· 余额 / 今日支出 / 本月支出（只读）\n" +
    "· 记账文本，例如「晚饭 18」（先出草稿，不直接落账）\n" +
    "· 确认 编号 / 取消 编号\n" +
    "· /pair 配对码\n" +
    "其他消息只返回本帮助，不会触发写操作。"
  );
}

function pairingHelpText() {
  return "还没有完成配对：请在 CampusMate「传令鸟」页生成配对码，然后在微信里发送「/pair 配对码」（10 分钟内有效）。";
}

function classify(text) {
  const raw = String(text == null ? "" : text).trim();
  if (!raw) return { kind: "empty" };

  const pair = raw.match(/^\/pair(?:\s+(.+))?$/i);
  if (pair) return { kind: "pair", code: String(pair[1] || "").trim().toUpperCase() };

  const confirm = raw.match(/^确认\s*#?\s*([A-Za-z0-9]{3,12})$/);
  if (confirm) return { kind: "confirm", code: confirm[1].toUpperCase() };

  const cancel = raw.match(/^取消\s*#?\s*([A-Za-z0-9]{3,12})$/);
  if (cancel) return { kind: "cancel", code: cancel[1].toUpperCase() };

  if (QUERY_RE.test(raw)) return { kind: "query" };

  return { kind: "text" };
}

function buildFacts(state) {
  const derived = shared.load().render.derive(state);
  const categories = derived.categories.slice().sort(function (a, b) { return b.cents - a.cents; });
  const top = categories[0];
  const subscriptions = derived.subscriptions.slice().sort(function (a, b) { return a.daysLeft - b.daysLeft; });
  const urgent = derived.subscriptions.filter(function (sub) { return sub.daysLeft <= 3; });
  const next = subscriptions[0];
  const seed = shared.load().seed;

  return {
    budget: money(derived.budget),
    spent: money(derived.spent),
    remaining: money(derived.remaining),
    hpPct: Math.round(derived.hpPct),
    hasSpend: derived.spent > 0,
    topCategory: top ? top.name : "暂无",
    topCents: top ? money(top.cents) : "¥0.00",
    topPct: top ? (Math.round(top.pct * 10) / 10) + "%" : "0%",
    urgentCount: urgent.length,
    urgentName: urgent.length ? urgent[0].name : "暂无",
    urgentText: urgent.length ? money(urgent[0].costCents) + "，" + derivedText(urgent[0].daysLeft) : "",
    nextSubName: next ? next.name : "暂无订阅",
    nextSubText: next ? money(next.costCents) + "，" + derivedText(next.daysLeft) : "",
    studyHours: Math.round(derived.studyHours * 10) / 10 + "h",
    weeklyGoal: Math.round(derived.weeklyGoal * 10) / 10 + "h",
    xpToday: state.study.xpToday,
    xpCap: seed.STUDY_XP_DAILY_CAP,
    tasksDone: derived.summary.tasksDone,
    tasksTotal: derived.summary.tasksTotal,
    stepsDone: derived.summary.stepsDone,
    stepsTotal: derived.summary.stepsTotal
  };
}

function derivedText(daysLeft) {
  if (daysLeft < 0) return "已到期 " + Math.abs(daysLeft) + " 天";
  if (daysLeft === 0) return "今天扣费";
  return daysLeft + " 天后扣款";
}

/*
 * S6.6：给模型的最小派生摘要（无 DOM，复用 render.derive 的统计口径）。
 * 只含聚合数字与分类名，不含账目明细、原始微信用户 ID、token 或 context_token。
 */
function buildModelSummary(state, extra) {
  const derived = shared.load().render.derive(state);
  const categories = derived.categories.slice().sort(function (a, b) { return b.cents - a.cents; });
  const top = categories[0];
  const draftCount = extra && Number.isFinite(Number(extra.drafts)) ? Number(extra.drafts) : 0;

  return {
    today: derived.summary.date,
    spentTodayCents: derived.summary.spendCents,
    budgetCents: derived.budget,
    spentCents: derived.spent,
    remainingCents: derived.remaining,
    // S7.3：ledgerCount 语义为本月笔数，与 spentCents（本月支出）保持同一口径。
    ledgerCount: derived.monthCount,
    topCategory: top && top.cents > 0
      ? top.name + " " + (Math.round(top.pct * 10) / 10) + "%"
      : "暂无",
    urgentCount: derived.urgentCount,
    pendingCount: derived.pendingCount,
    draftCount: draftCount,
    studyHours: Math.round(derived.studyHours * 10) / 10,
    weeklyGoalHours: Math.round(derived.weeklyGoal * 10) / 10,
    tasksDone: derived.summary.tasksDone,
    tasksTotal: derived.summary.tasksTotal
  };
}

// 只读查询：今日 / 本月支出直接按账本求和；其余复用 parser.answerLocal。
function answerQuery(state, text) {
  const seed = shared.load().seed;
  const ledger = state && state.finance && Array.isArray(state.finance.ledger) ? state.finance.ledger : [];
  const raw = String(text || "");

  if (/今日|今天/.test(raw) && /支出|花销|花了/.test(raw)) {
    const today = seed.todayISO(0);
    const todayLedger = ledger.filter(function (item) { return item.date === today; });
    const total = todayLedger.reduce(function (sum, item) { return sum + item.amountCents; }, 0);
    return {
      ok: true,
      reply: trimReply("今日支出 " + money(total) + "，共 " + todayLedger.length + " 笔（只读查询，未写入账本）。")
    };
  }

  if (/本月|这个月/.test(raw) && /支出|花销|花了/.test(raw)) {
    // S7.3：本月口径只看当前 YYYY-MM，不再汇总全部历史账目。
    const monthKey = seed.todayISO(0).slice(0, 7);
    const monthLedger = ledger.filter(function (item) {
      return String(item.date || "").slice(0, 7) === monthKey;
    });
    const total = monthLedger.reduce(function (sum, item) { return sum + item.amountCents; }, 0);
    return {
      ok: true,
      reply: trimReply("本月支出 " + money(total) + "，共 " + monthLedger.length + " 笔（只读查询，未写入账本）。")
    };
  }

  const answer = shared.load().parser.answerLocal(raw, buildFacts(state));
  if (!answer.ok) {
    return { ok: false, reply: trimReply("只读查询暂不支持这句话。" + helpText()) };
  }
  return { ok: true, reply: trimReply(answer.reply + "（只读查询，未写入账本）") };
}

// 记账文本 → 草稿（不落账）。解析失败或非记账文本返回帮助。
function makeDraft(state, text) {
  const learnedRules = state && state.finance && Array.isArray(state.finance.learnedRules)
    ? state.finance.learnedRules
    : [];
  const parsed = shared.load().parser.parseNl(text, { learnedRules: learnedRules });
  if (parsed.kind !== "expense") {
    return { ok: false, reply: trimReply(helpText()) };
  }
  return {
    ok: true,
    draft: {
      note: parsed.draft.note,
      amountCents: parsed.draft.amountCents,
      category: parsed.draft.category,
      date: parsed.draft.date
    }
  };
}

function describeDraft(draft, now) {
  const remaining = Number(draft.expiresAt) - Number(now || Date.now());
  const ttlMin = Math.max(1, Math.round(remaining / 60000));
  return trimReply(
    "已生成待确认草稿（编号 " + draft.code + "）：" + draft.note + " " + money(draft.amountCents) +
    " · " + draft.category + " · " + draft.date + "\n" +
    "确认才写入账本：发送「确认 " + draft.code + "」；放弃发送「取消 " + draft.code + "」。约 " +
    ttlMin + " 分钟内有效，且只能由你本人确认。"
  );
}

function checkDraft(draft, userId, now) {
  if (!draft) {
    return { ok: false, status: "missing", reply: "没有找到这个确认编号，请重新发送记账文本生成草稿。" };
  }
  if (String(draft.userId) !== String(userId)) {
    return { ok: false, status: "forbidden", reply: "该确认编号不属于当前微信用户，已拒绝写入。" };
  }
  if (draft.status === "confirmed") {
    return { ok: false, status: "confirmed", reply: "该编号已经入账，重复确认不会产生第二笔账。" };
  }
  if (draft.status === "cancelled") {
    return { ok: false, status: "cancelled", reply: "该草稿已取消，未写入账本。" };
  }
  if (Number(draft.expiresAt) <= Number(now || Date.now())) {
    return { ok: false, status: "expired", reply: "草稿已过期（超过 15 分钟），请重新发送记账文本。" };
  }
  return { ok: true, status: "pending" };
}

function confirmReply(entry, state) {
  const derived = shared.load().render.derive(state);
  return trimReply(
    "已入账：" + entry.note + " " + money(entry.amountCents) + "（" + entry.category +
    "，来源：微信网关）。本月还剩 " + money(derived.remaining) + "，可发送「余额」复查。"
  );
}

function cancelReply(draft) {
  return trimReply("已取消草稿 " + draft.code + "：" + draft.note + " " + money(draft.amountCents) + "，未写入账本。");
}

module.exports = {
  PAIR_CODE_TTL_MS: PAIR_CODE_TTL_MS,
  DRAFT_TTL_MS: DRAFT_TTL_MS,
  classify: classify,
  helpText: helpText,
  pairingHelpText: pairingHelpText,
  answerQuery: answerQuery,
  buildModelSummary: buildModelSummary,
  makeDraft: makeDraft,
  describeDraft: describeDraft,
  checkDraft: checkDraft,
  confirmReply: confirmReply,
  cancelReply: cancelReply,
  detectWriteIntent: detectWriteIntent,
  WRITE_INTENT_REPLY: WRITE_INTENT_REPLY
};
