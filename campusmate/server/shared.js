#!/usr/bin/env node
"use strict";

/*
 * 在 Node 里复用浏览器的种子、解析与存档归一化逻辑。
 * 通过 vm 加载 js/seed.js、js/parser.js、js/storage.js（均为无 DOM 依赖的 IIFE），
 * 避免在前端与后端各写一套金额解析 / normalize 实现。
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const JS_DIR = path.join(__dirname, "..", "js");
let cached = null;

function load() {
  if (cached) return cached;

  const store = new Map();
  const window = {};
  window.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };

  const context = {
    window,
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    isNaN,
    parseInt,
    parseFloat,
    setTimeout,
    clearTimeout
  };
  context.globalThis = context;
  vm.createContext(context);

  // model / render 均为无 DOM 依赖的 IIFE：S6.4 服务端微信网关复用其中的记账、
  // normalize 与派生逻辑，避免再写一套金额 / 分类 / XP 规则。
  ["seed.js", "parser.js", "storage.js", "model.js", "render.js"].forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(JS_DIR, file), "utf8"), context, { filename: file });
  });

  const CM = window.CM;
  cached = {
    seed: CM.seed,
    parser: CM.parser,
    storage: CM.storage,
    model: CM.model,
    render: CM.render,
    schemaVersion: CM.seed.SCHEMA_VERSION,
    categories: CM.seed.CATEGORIES
  };
  return cached;
}

module.exports = { load: load };
