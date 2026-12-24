#!/usr/bin/env node
"use strict";

/*
 * S7.1 服务端每日简报（纯函数）。
 *
 * - 只读 state，不写账本、不写 chat.messages、不推进 revision。
 * - 统计口径复用 js/render.js 的 briefLines（与浏览器预览完全一致），
 *   不在这里另写金额 / 笔数 / 学习时长的计算规则。
 */

const shared = require("./shared.js");

// 标题固定包含 CampusMate，兼容飞书群机器人关键词安全设置。
const BRIEFING_TITLE = "CampusMate · 每日冒险简报";

function briefLines(state) {
  const lib = shared.load();
  const render = lib && lib.render;
  if (!render || typeof render.briefLines !== "function") {
    throw new Error("js/render.js 未提供 briefLines");
  }
  return render.briefLines(state);
}

function build(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    return { ok: false, error: "缺少可用的 state：请先在 CampusMate 页面保存一次状态" };
  }
  let lines = [];
  try {
    lines = briefLines(state);
  } catch (err) {
    return { ok: false, error: "生成简报失败：" + (err && err.message ? err.message : "未知错误") };
  }
  if (!Array.isArray(lines) || lines.length === 0) {
    return { ok: false, error: "生成简报失败：正文为空" };
  }
  return {
    ok: true,
    title: BRIEFING_TITLE,
    lines: lines,
    generatedAt: new Date().toISOString()
  };
}

module.exports = {
  BRIEFING_TITLE: BRIEFING_TITLE,
  briefLines: briefLines,
  build: build
};
