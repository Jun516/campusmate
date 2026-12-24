#!/usr/bin/env node
/**
 * CampusMate S5 本地后端接口复验脚本。
 * 运行：node campusmate/scripts/verify-server.cjs
 * 零依赖：仅在本机回环地址上启动临时服务，不访问任何外部网络。
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const { start, createHandler } = require('../server/index.js');
const { config, parseEnvFile } = require('../server/config.js');
const integrationConfig = require('../server/integration-config.js');
const notify = require('../server/notify.js');
const briefing = require('../server/briefing.js');
const { createWechatGateway } = require('../server/wechat-gateway.js');
const { createPushScheduler } = require('../server/push-scheduler.js');
const SERVER_SCHEMA_VERSION = require('../server/shared.js').load().schemaVersion;
const SHARED_LIB = require('../server/shared.js').load();
const wechatCommands = require('../server/wechat-commands.js');
const ai = require('../server/ai.js');
const { createAlertPatrol, localClock } = require('../server/alert-patrol.js');

const APP_ROOT = path.join(__dirname, '..');
let passed = 0;

function ok(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
  console.log('PASS', message);
}

function request(port, method, urlPath, body, headers) {
  return new Promise((resolve, reject) => {
    const payload = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const finalHeaders = Object.assign(
      payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
      headers || {}
    );
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: finalHeaders }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function resolveArtifact(relOrAbs) {
  return path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(APP_ROOT, relOrAbs);
}

function buildState() {
  const window = {};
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
    parseFloat
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(APP_ROOT, 'js', 'seed.js'), 'utf8'), context, { filename: 'seed.js' });
  return window.CM.seed.buildScenario('saver');
}

async function main() {
  // 测试隔离：清空进程内可能存在的真实模型 / Webhook 配置，避免读取用户 .env 后真实外呼。
  [
    'CAMPUSMATE_LLM_BASE_URL',
    'CAMPUSMATE_LLM_API_KEY',
    'CAMPUSMATE_LLM_MODEL',
    'CAMPUSMATE_VISION_MODEL',
    'CAMPUSMATE_FEISHU_WEBHOOK',
    'CAMPUSMATE_FEISHU_SECRET',
    'CAMPUSMATE_QQ_APP_ID',
    'CAMPUSMATE_QQ_APP_SECRET',
    'CAMPUSMATE_QQ_GROUP_OPENID',
    'CAMPUSMATE_WECHAT_ILINK_ENABLED',
    'CAMPUSMATE_WECHAT_ILINK_BASE_URL',
    'CAMPUSMATE_WECHAT_BOT_TOKEN',
    'CAMPUSMATE_WECHAT_BOT_ID',
    'CAMPUSMATE_LOCAL_TOKEN'
  ].forEach((key) => {
    process.env[key] = '';
  });

  const state = buildState();
  const dataDirA = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-a-'));
  const dataDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-b-'));
  const dataDirC = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-c-'));
  const dataDirD = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-d-'));
  // S8.1：集成配置测试只用临时 .env，绝不触碰真实 campusmate/.env。
  const dataDirE = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-e-'));
  const integrationDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-integration-'));
  const integrationEnvFile = path.join(integrationDir, '.env');
  fs.writeFileSync(integrationEnvFile, [
    '# CampusMate 测试用 .env',
    'CAMPUSMATE_HOST=127.0.0.1',
    '',
    '# 未知 key 与注释必须保留',
    'CAMPUSMATE_UNKNOWN_FLAG=keep-me',
    ''
  ].join('\n'), 'utf8');
  const schedulerDirs = [];
  const serverA = await start({ port: 0, host: '127.0.0.1', dataDir: dataDirA, webhookEnabled: false, token: '', silent: true });
  const serverB = await start({ port: 0, host: '127.0.0.1', dataDir: dataDirB, webhookEnabled: true, token: 'demo-token', silent: true });

  // S6.4：微信 iLink 全部用注入 mock，覆盖扫码、长轮询、发送与错误分类。
  const wechatMock = {
    qrMode: 'ok',
    statusMode: 'wait',
    updateMode: 'ok',
    sendMode: 'ok',
    updates: [],
    sent: [],
    qrImageContent: 'https://weixin.example.invalid/qr-login?ticket=secret-ticket',
    updateCalls: 0,
    cursorSeq: 0,
    nextId: 1000,
    // S6.6：微信受限模型的注入响应；默认关闭，仅在 S6.6 用例中开启。
    aiMode: '',
    aiCalls: 0,
    aiRequests: []
  };

  function wechatMockFetch(url, options, json) {
    const sendFail = (status, data) => Promise.resolve({
      ok: false,
      status: status,
      text: () => Promise.resolve(data ? JSON.stringify(data) : '')
    });
    const textOk = (text) => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(text) });

    // S6.6：微信侧模型请求（OpenAI 兼容 /chat/completions），全部本地注入。
    if (url.indexOf('/chat/completions') >= 0) {
      wechatMock.aiCalls += 1;
      const payload = options && options.body ? JSON.parse(options.body) : null;
      wechatMock.aiRequests.push(payload);
      if (wechatMock.aiMode === 'timeout') return new Promise(() => {});
      if (wechatMock.aiMode === 'throw') return Promise.reject(new Error('network down'));
      if (wechatMock.aiMode === 'http500') return sendFail(500);
      if (wechatMock.aiMode === 'invalid-json') return textOk('不是 JSON 的自由文本');
      const content = (obj) => textOk(JSON.stringify({ choices: [{ message: { content: JSON.stringify(obj) } }] }));
      if (wechatMock.aiMode === 'suggestion') {
        return content({
          reply: '好的，先给你一个饮品草稿，确认后才会入账。',
          suggestion: { note: '奶茶', amountYuan: '12', category: '饮品零食' }
        });
      }
      if (wechatMock.aiMode === 'illegal-suggestion') {
        return content({ reply: '这笔我无法确定金额。', suggestion: { note: '', amountYuan: 'abc' } });
      }
      return content({ reply: '本月还剩 ¥1,700 左右，建议先补记今天的餐饮。', suggestion: null });
    }

    if (url.indexOf('/ilink/bot/get_bot_qrcode') >= 0) {
      if (wechatMock.qrMode === 'timeout') return new Promise(() => {});
      if (wechatMock.qrMode === 'http500') return sendFail(500);
      if (wechatMock.qrMode === 'not-json') return textOk('not-json');
      if (wechatMock.qrMode === 'no-qrcode') return json({ base_resp: { ret: 0 } });
      if (wechatMock.qrMode === 'business-error') return json({ ret: 40001, errmsg: 'invalid app' });
      if (wechatMock.qrMode === 'direct-image') {
        return json({ qrcode: 'qr-ticket-1', qrcode_img: 'data:image/png;base64,ZGlyZWN0LWltYWdl' });
      }
      return json({ qrcode: 'qr-ticket-1', qrcode_img_content: wechatMock.qrImageContent });
    }

    if (url.indexOf('/ilink/bot/get_qrcode_status') >= 0) {
      if (wechatMock.statusMode === 'timeout') return new Promise(() => {});
      if (wechatMock.statusMode === 'http500') return sendFail(500);
      if (wechatMock.statusMode === 'not-json') return textOk('<html>oops</html>');
      if (wechatMock.statusMode === 'confirmed') {
        return json({ status: 'confirmed', bot_token: 'wechat-bot-token-1', ilink_bot_id: 'ilink-bot-1' });
      }
      if (wechatMock.statusMode === 'confirmed-no-token') return json({ status: 'confirmed' });
      if (wechatMock.statusMode === 'need-verify') return json({ status: 'need_verifycode' });
      if (wechatMock.statusMode === 'scaned') return json({ status: 'scaned' });
      if (wechatMock.statusMode === 'expired') return json({ status: 'expired' });
      if (wechatMock.statusMode === 'unknown') return json({ status: 'something_new' });
      return json({ status: 'wait' });
    }

    if (url.indexOf('/ilink/bot/getupdates') >= 0) {
      wechatMock.updateCalls += 1;
      if (wechatMock.updateMode === 'timeout') return new Promise(() => {});
      if (wechatMock.updateMode === 'http401') return sendFail(401, { errcode: -14, errmsg: 'session invalid' });
      if (wechatMock.updateMode === 'http500') return sendFail(500);
      if (wechatMock.updateMode === 'not-json') return textOk('stream closed');
      const batch = wechatMock.updates.shift() || { msgs: [] };
      wechatMock.cursorSeq += 1;
      return json({ get_updates_buf: 'cursor-' + wechatMock.cursorSeq, msgs: batch.msgs || [] });
    }

    if (url.indexOf('/ilink/bot/sendmessage') >= 0) {
      const payload = options && options.body ? JSON.parse(options.body) : null;
      wechatMock.sent.push(payload);
      if (wechatMock.sendMode === 'timeout') return new Promise(() => {});
      if (wechatMock.sendMode === 'http401') return sendFail(401, { errcode: -14, errmsg: 'session invalid' });
      if (wechatMock.sendMode === 'http403') return sendFail(403);
      if (wechatMock.sendMode === 'http429') return sendFail(429, { errcode: 45009, errmsg: 'too frequent' });
      if (wechatMock.sendMode === 'not-json') return textOk('ok');
      if (wechatMock.sendMode === 'business-error') return json({ ret: 40001, errmsg: 'send rejected' });
      if (wechatMock.sendMode === 'throw') return Promise.reject(new Error('network down'));
      return json({ ret: 0 });
    }

    return json({});
  }

  // S6：用 mock fetch 模拟模型 / OCR / 群机器人，全部走本机回环，不消耗真实额度。
  const mock = {
    mode: 'chat-ok',
    tokenMode: 'ok',
    tokenCalls: 0,
    tokenValue: 'qq-test-token',
    tokenExpiresIn: 7200,
    calls: [],
    fetch: (url, options) => {
      const body = options && options.body ? JSON.parse(options.body) : null;
      mock.calls.push({ url: url, options: options || {}, body: body });
      const json = (data) => Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify(data))
      });
      const reply = (content) => json({ choices: [{ message: { content: content } }] });

      // S6.6：只有在显式开启微信模型 mock 时才接管 /chat/completions，避免影响 S6 的 AI 用例。
      if (wechatMock.aiMode && String(url).indexOf('/chat/completions') >= 0) {
        return wechatMockFetch(String(url), options || {}, json);
      }

      if (String(url).indexOf('ilinkai.weixin.qq.com') >= 0) {
        return wechatMockFetch(String(url), options || {}, json);
      }

      // QQ access token 与消息请求分开模拟，便于断言缓存与刷新。
      if (String(url).indexOf('/app/getAppAccessToken') >= 0) {
        mock.tokenCalls += 1;
        if (mock.tokenMode === 'timeout') return new Promise(() => {});
        if (mock.tokenMode === 'throw') return Promise.reject(new Error('network down'));
        if (mock.tokenMode === 'http401') {
          return Promise.resolve({ ok: false, status: 401, text: () => Promise.resolve('') });
        }
        if (mock.tokenMode === 'code-fail') return json({ code: 10001, message: 'appid invalid' });
        if (mock.tokenMode === 'not-json') {
          return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('not-json') });
        }
        return json({ access_token: mock.tokenValue, expires_in: String(mock.tokenExpiresIn) });
      }

      if (mock.mode === 'timeout') return new Promise(() => {});
      if (mock.mode === 'throw') return Promise.reject(new Error('network down'));
      if (mock.mode === 'http500') {
        return Promise.resolve({ ok: false, status: 500, text: () => Promise.resolve('') });
      }
      if (mock.mode === 'not-json') {
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('not-json') });
      }
      if (mock.mode === 'chat-ok') {
        return reply(JSON.stringify({
          reply: '本月还剩 ¥1,686.10，可以再记一笔食堂晚饭。',
          suggestion: { note: '食堂晚饭', amountYuan: '18.5', category: '餐饮', date: state.finance.ledger[0].date }
        }));
      }
      if (mock.mode === 'ocr-ok') {
        return reply(JSON.stringify({
          merchant: '瑞幸咖啡',
          date: state.finance.ledger[0].date,
          totalYuan: '34.40',
          items: [
            { name: '生椰拿铁', amountYuan: '9.9', category: '饮品零食' },
            { name: '打印真题', amountYuan: '24.50', category: '学习书本' }
          ],
          confidence: 0.82,
          warnings: []
        }));
      }
      if (mock.mode === 'ocr-garbage') return reply('我无法识别这张图片');
      // S7.6：预警条件解析的模型 mock（全部走本机回环，不访问真实模型）。
      if (mock.mode === 'alert-ok') {
        return reply(JSON.stringify({
          supported: true, metric: 'budget_remaining', operator: 'lt',
          amountYuan: '300.00', days: null, severity: 'high',
          summary: '本月预算剩余低于 ¥300.00 时高优提醒'
        }));
      }
      if (mock.mode === 'alert-renewal-ok') {
        return reply(JSON.stringify({
          supported: true, metric: 'renewal_due_within_days', operator: 'lte',
          amountYuan: null, days: 3, severity: 'normal', summary: '3 天内有订阅扣费时提醒'
        }));
      }
      if (mock.mode === 'alert-unsupported') {
        return reply(JSON.stringify({ supported: false, reason: '只支持记账类预警，不能设置喝水提醒' }));
      }
      if (mock.mode === 'alert-invalid-metric') {
        return reply(JSON.stringify({
          supported: true, metric: 'bank_balance', operator: 'lt', amountYuan: '300', days: null,
          severity: 'normal', summary: '银行卡余额'
        }));
      }
      if (mock.mode === 'alert-bad-unit') {
        return reply(JSON.stringify({
          supported: true, metric: 'today_spent', operator: 'lt', amountYuan: null, days: 3,
          severity: 'normal', summary: '金额指标却给了天数'
        }));
      }
      if (mock.mode === 'alert-bad-operator') {
        return reply(JSON.stringify({
          supported: true, metric: 'renewal_due_within_days', operator: 'gt', amountYuan: null, days: 3,
          severity: 'normal', summary: '订阅用 gt'
        }));
      }
      if (mock.mode === 'alert-negative') {
        return reply(JSON.stringify({
          supported: true, metric: 'budget_remaining', operator: 'lt', amountYuan: '-1', days: null,
          severity: 'normal', summary: '负金额'
        }));
      }
      if (mock.mode === 'alert-bad-days') {
        return reply(JSON.stringify({
          supported: true, metric: 'renewal_due_within_days', operator: 'lte', amountYuan: null, days: 400,
          severity: 'normal', summary: '天数越界'
        }));
      }
      if (mock.mode === 'alert-markdown') {
        return reply('```json\n{"supported":true,"metric":"month_spent","operator":"gt","amountYuan":"1200.50",' +
          '"days":null,"severity":"normal","summary":"本月支出超过 1200 元"}\n```');
      }
      if (mock.mode === 'alert-garbage') return reply('这段不是 JSON');
      if (mock.mode === 'feishu-ok') {
        return json({ code: 0, msg: 'success' });
      }
      if (mock.mode === 'feishu-fail') {
        return json({ code: 19001, msg: 'param invalid' });
      }
      if (mock.mode === 'qq-ok') return json({ id: 'qq-msg-1', timestamp: 1766000000 });
      if (mock.mode === 'qq-http401') {
        return Promise.resolve({
          ok: false,
          status: 401,
          text: () => Promise.resolve(JSON.stringify({ code: 11244, message: 'token invalid' }))
        });
      }
      if (mock.mode === 'qq-http403') {
        return Promise.resolve({
          ok: false,
          status: 403,
          text: () => Promise.resolve(JSON.stringify({ code: 11253, message: 'permission denied' }))
        });
      }
      if (mock.mode === 'qq-code-fail') return json({ code: 40034, message: 'invalid group_openid' });
      if (mock.mode === 'qq-err-code-200') return json({ err_code: 40001, message: 'invalid request' });
      if (mock.mode === 'qq-http429') {
        return Promise.resolve({
          ok: false,
          status: 429,
          text: () => Promise.resolve(JSON.stringify({ err_code: 40054, message: '请求过于频繁' }))
        });
      }
      if (mock.mode === 'qq-quota-err-code') return json({ err_code: 304003, message: '主动消息额度不足' });
      if (mock.mode === 'qq-rate') return json({ code: 40054, message: '请求过于频繁，请稍后再试' });
      if (mock.mode === 'qq-quota') {
        return json({ code: 304003, message: '主动消息额度不足或群主未开启主动发言' });
      }
      if (mock.mode === 'qq-not-json') {
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('ok') });
      }
      return reply('{}');
    }
  };

  const serverC = await start({
    port: 0,
    host: '127.0.0.1',
    dataDir: dataDirC,
    webhookEnabled: false,
    token: '',
    silent: true,
    fetchImpl: mock.fetch,
    aiTimeoutMs: 80,
    ocrTimeoutMs: 200,
    notifyTimeoutMs: 200,
    llm: {
      baseUrl: 'https://llm.example.invalid/v1',
      apiKey: 'test-key',
      model: 'test-model',
      visionModel: 'test-vision',
      configured: true
    },
    ocr: { configured: true },
    notify: {
      feishu: { webhook: 'https://example.invalid/feishu-hook', secret: 'test-secret', configured: true },
      qq: {
        appId: 'test-app-id',
        appSecret: 'test-app-secret',
        groupOpenId: 'group-openid-1',
        configured: true
      }
    }
  });

  const serverD = await start({
    port: 0,
    host: '127.0.0.1',
    dataDir: dataDirD,
    webhookEnabled: false,
    token: '',
    silent: true,
    fetchImpl: mock.fetch,
    aiTimeoutMs: 150,
    wechatAiTimeoutMs: 60,
    notifyTimeoutMs: 200,
    llm: {
      baseUrl: 'https://llm.example.invalid/v1',
      apiKey: 'test-key',
      model: 'test-model',
      visionModel: 'test-vision',
      configured: true
    },
    wechat: {
      enabled: true,
      baseUrl: 'https://ilinkai.weixin.qq.com',
      botToken: '',
      botId: '',
      timeoutMs: 150,
      pollTimeoutMs: 150,
      qrTimeoutMs: 150
    }
  });
  const wechatGateway = serverD.wechatGateway;

  // S8.1：配置中心 HTTP 测试使用注入的临时 envFile。
  const serverE = await start({
    port: 0,
    host: '127.0.0.1',
    dataDir: dataDirE,
    webhookEnabled: false,
    token: '',
    silent: true,
    integrationEnvFile: integrationEnvFile
  });

  function queueWechat(text, overrides) {
    const msg = Object.assign({
      message_id: wechatMock.nextId++,
      from_user_id: 'wx-user-a',
      context_token: 'ctx-a-1',
      item_list: [{ type: 1, text_item: { text: text } }]
    }, overrides || {});
    wechatMock.updates.push({ msgs: [msg] });
    return msg;
  }

  function lastWechatText() {
    const call = wechatMock.sent[wechatMock.sent.length - 1];
    if (!call || !call.msg || !Array.isArray(call.msg.item_list)) return '';
    return call.msg.item_list[0] && call.msg.item_list[0].text_item
      ? String(call.msg.item_list[0].text_item.text || '')
      : '';
  }

  async function wechatState() {
    const res = await request(serverD.port, 'GET', '/api/state');
    return JSON.parse(res.text);
  }

  try {
    let res = await request(serverA.port, 'GET', '/api/health');
    const health = JSON.parse(res.text);
    ok(res.status === 200 && health.ok === true && health.experimental === true, '健康检查返回 200 并标记实验性');
    ok(health.webhook.enabled === false, 'Webhook 默认关闭');
    ok(
      health.schemaVersion === SERVER_SCHEMA_VERSION && health.schemaVersion === 6,
      'S6.2 健康检查返回服务端 schemaVersion（与前端一致 v6）'
    );

    res = await request(serverA.port, 'GET', '/');
    ok(res.status === 200 && /CAMPUSMATE RPG/.test(res.text), '根路径返回掌机静态页面');

    res = await request(serverA.port, 'GET', '/js/exporters.js');
    ok(res.status === 200 && /javascript/.test(String(res.headers['content-type'])), '静态 JS 正常返回');

    res = await request(serverA.port, 'GET', '/server/index.js');
    ok(res.status === 403, '不对外暴露后端源码目录');

    res = await request(serverA.port, 'GET', '/..%2F.env.example');
    ok(res.status === 403 || res.status === 404, '阻断目录穿越读取配置');

    res = await request(serverA.port, 'POST', '/api/export/markdown', { state });
    ok(
      res.status === 200 && /text\/markdown/.test(String(res.headers['content-type'])) &&
        res.text.indexOf('## 2. 本月账本') >= 0,
      'Markdown 导出接口返回文档'
    );

    res = await request(serverA.port, 'POST', '/api/export/markdown', '{bad json');
    ok(res.status === 400, '非法 JSON 请求体被拒绝');

    res = await request(serverA.port, 'POST', '/api/export/markdown', {});
    ok(res.status === 400, '缺少 state 的 Markdown 请求被拒绝');

    res = await request(serverA.port, 'GET', '/api/export/markdown');
    ok(res.status === 405, 'Markdown 接口拒绝非 POST 方法');

    res = await request(serverA.port, 'POST', '/api/export/sqlite', { state });
    const sqliteBody = JSON.parse(res.text);
    ok(
      res.status === 200 && sqliteBody.ok === true &&
        (sqliteBody.format === 'sqlite3' || sqliteBody.format === 'sql'),
      'SQLite 导出返回脚本或数据库文件'
    );
    ok(fs.existsSync(resolveArtifact(sqliteBody.sql)), 'SQL 建库脚本已写入本地 data 目录');
    ok(sqliteBody.rows.ledger === state.finance.ledger.length, 'SQLite 导出统计账本行数正确');

    res = await request(serverA.port, 'POST', '/api/webhook/experimental', { state });
    ok(res.status === 503, 'Webhook 默认关闭时返回 503 并拒绝写入');

    res = await request(serverA.port, 'GET', '/api/not-exist');
    ok(res.status === 404, '未知接口返回 404 JSON');

    res = await request(serverB.port, 'GET', '/api/health');
    ok(res.status === 200, '配置了本地令牌时健康检查仍可读');

    res = await request(serverB.port, 'POST', '/api/export/markdown', { state });
    ok(res.status === 401, '缺少 X-CampusMate-Token 时写入接口返回 401');

    res = await request(serverB.port, 'POST', '/api/export/markdown', { state }, { 'X-CampusMate-Token': 'demo-token' });
    ok(res.status === 200, '携带正确令牌可正常导出');

    res = await request(serverB.port, 'POST', '/api/webhook/experimental', { state }, { 'X-CampusMate-Token': 'demo-token' });
    ok(res.status === 400, 'Webhook 缺少 X-CampusMate-Demo 头时被拒绝');

    res = await request(serverB.port, 'POST', '/api/webhook/experimental', { state }, {
      'X-CampusMate-Token': 'demo-token',
      'X-CampusMate-Demo': '1'
    });
    const hookBody = JSON.parse(res.text);
    ok(
      res.status === 200 && hookBody.ok === true && hookBody.delivery === 'local-preview-only',
      'Webhook 实验接口仅返回本地预览结果'
    );
    const outbox = resolveArtifact(hookBody.outbox);
    const lines = fs.readFileSync(outbox, 'utf8').trim().split('\n');
    ok(
      lines.length === 1 && JSON.parse(lines[0]).payload.experimental === true &&
        lines[0].indexOf('local-preview-only') >= 0,
      'Webhook 载荷追加到本地 outbox 并标记实验性'
    );
    // ---------- S6：状态持久化与备份 ----------
    res = await request(serverA.port, 'GET', '/api/state');
    const emptyRemote = JSON.parse(res.text);
    ok(
      res.status === 200 && emptyRemote.hasState === false && emptyRemote.state === null,
      'S6 初始远端状态为空'
    );
    ok(
      emptyRemote.schemaVersion === 6, 'S6.2 GET /api/state 返回外层 schemaVersion');
    ok(emptyRemote.revision === 0, 'S6.5 空数据库初始 revision 为 0');

    res = await request(serverA.port, 'PUT', '/api/state', { state });
    const putFirst = JSON.parse(res.text);
    ok(res.status === 200 && putFirst.ok === true && putFirst.bytes > 0, 'S6 合法状态保存成功');
    ok(putFirst.schemaVersion === 6, 'S6.2 PUT /api/state 返回服务端 schemaVersion');

    res = await request(serverA.port, 'GET', '/api/state');
    const gotRemote = JSON.parse(res.text);
    ok(
      gotRemote.hasState === true &&
        gotRemote.state.finance.ledger.length === state.finance.ledger.length &&
        gotRemote.state.schemaVersion === 6 &&
        Array.isArray(gotRemote.state.finance.learnedRules),
      'S6 读取远端状态并归一化为 schema v6'
    );
    ok(gotRemote.schemaVersion === 6, 'S6.2 已保存状态同样返回外层 schemaVersion');
    ok(
      gotRemote.state.preferences.confirmChatWrites === true,
      'S6.1 远端状态补齐普通对话确认偏好（默认开启）'
    );

    const changedState = buildState();
    changedState.finance.monthlyBudgetCents = 190000;
    res = await request(serverA.port, 'PUT', '/api/state', { state: changedState });
    const putSecond = JSON.parse(res.text);
    ok(
      putSecond.ok === true && putSecond.versions >= 1,
      'S6 覆盖前保留上一版状态（版本表计数 ' + putSecond.versions + '）'
    );

    res = await request(serverA.port, 'GET', '/api/state');
    const versionsPayload = JSON.parse(res.text);
    ok(
      Array.isArray(versionsPayload.versions) && versionsPayload.versions.length >= 1 &&
        versionsPayload.versions[0].savedAt,
      'S6 版本表可读且记录保存时间'
    );
    ok(
      fs.readdirSync(dataDirA).some((name) => name === 'campusmate.sqlite3' || name === 'state.json'),
      'S6 状态数据文件落在临时 data 目录'
    );

    res = await request(serverA.port, 'PUT', '/api/state', { state: { schemaVersion: 99 } });
    ok(res.status === 400, 'S6 拒绝非法 schemaVersion');
    res = await request(serverA.port, 'PUT', '/api/state', {
      state: { schemaVersion: 5, settings: {}, finance: { ledger: 'no' }, tasks: [] }
    });
    ok(res.status === 400, 'S6 拒绝缺少必要字段的状态');
    res = await request(serverA.port, 'PUT', '/api/state', '{bad json');
    ok(res.status === 400, 'S6 拒绝无法解析的状态 JSON');

    const legacyState = buildState();
    delete legacyState.finance.learnedRules;
    delete legacyState.preferences.confirmChatWrites;
    legacyState.schemaVersion = 4;
    res = await request(serverA.port, 'PUT', '/api/state', { state: legacyState });
    ok(res.status === 200 && JSON.parse(res.text).ok === true, 'S6 接受 v4 存档并归一化');
    res = await request(serverA.port, 'GET', '/api/state');
    const migratedRemote = JSON.parse(res.text);
    ok(
      migratedRemote.state.schemaVersion === 6 && Array.isArray(migratedRemote.state.finance.learnedRules) &&
        migratedRemote.state.preferences.confirmChatWrites === true,
      'S6 v4 → v6 迁移在服务端复用了 normalize'
    );

    // ---------- S6：AI 降级（未配置） ----------
    res = await request(serverA.port, 'POST', '/api/ai/chat', { message: '还剩多少钱' });
    const aiUnconfigured = JSON.parse(res.text);
    ok(
      res.status === 200 && aiUnconfigured.fallback === true &&
        aiUnconfigured.reason === 'not-configured' && aiUnconfigured.suggestion === null,
      'S6 未配置大模型时返回 fallback 结构'
    );

    // ---------- S6：AI 超时 / 上游错误 / 非法响应 ----------
    mock.mode = 'timeout';
    res = await request(serverC.port, 'POST', '/api/ai/chat', { message: '还剩多少钱' });
    const aiTimeout = JSON.parse(res.text);
    ok(
      res.status === 200 && aiTimeout.fallback === true && aiTimeout.reason === 'timeout',
      'S6 模型超时降级为 fallback'
    );

    mock.mode = 'http500';
    res = await request(serverC.port, 'POST', '/api/ai/chat', { message: '还剩多少钱' });
    const aiStatus = JSON.parse(res.text);
    ok(
      aiStatus.fallback === true && aiStatus.reason === 'upstream-status' &&
        String(aiStatus.error).indexOf('test-key') < 0,
      'S6 上游非 2xx 时降级且不泄漏密钥'
    );

    mock.mode = 'not-json';
    res = await request(serverC.port, 'POST', '/api/ai/chat', { message: '还剩多少钱' });
    ok(JSON.parse(res.text).reason === 'invalid-response', 'S6 模型返回非法结构时降级');

    mock.mode = 'throw';
    res = await request(serverC.port, 'POST', '/api/ai/chat', { message: '还剩多少钱' });
    ok(JSON.parse(res.text).reason === 'upstream-error', 'S6 模型网络失败时降级');

    // ---------- S6：AI 正常回复与结构化建议 ----------
    mock.mode = 'chat-ok';
    mock.calls.length = 0;
    res = await request(serverC.port, 'POST', '/api/ai/chat', {
      message: '食堂晚饭 18',
      summary: { budgetCents: 180000, spentCents: 11390, remainingCents: 168610, apiKey: 'should-be-dropped' }
    });
    const aiOk = JSON.parse(res.text);
    ok(
      res.status === 200 && aiOk.ok === true && aiOk.fallback === false &&
        aiOk.reply.indexOf('1,686.10') >= 0 &&
        aiOk.suggestion && aiOk.suggestion.amountCents === 1850 &&
        Number.isInteger(aiOk.suggestion.amountCents),
      'S6 大模型回复与建议金额转为整数分'
    );
    const chatCall = mock.calls[mock.calls.length - 1];
    ok(
      chatCall.options.headers.Authorization === 'Bearer test-key' &&
        chatCall.body.model === 'test-model' && chatCall.body.max_tokens > 0,
      'S6 代理请求带 Authorization、模型名与最大 token 限制'
    );
    ok(
      JSON.stringify(chatCall.body).indexOf('test-key') < 0 &&
        JSON.stringify(chatCall.body).indexOf('should-be-dropped') < 0,
      'S6 请求体不含 API Key 与未列入白名单的隐私字段'
    );

    // ---------- S6：OCR 参数与结果校验 ----------
    mock.mode = 'ocr-ok';
    const tinyPng = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d]).toString('base64');
    res = await request(serverC.port, 'POST', '/api/ai/receipt-ocr', { image: tinyPng });
    const ocrOk = JSON.parse(res.text);
    ok(
      res.status === 200 && ocrOk.ok === true && ocrOk.receipt.totalCents === 3440 &&
        ocrOk.receipt.items[0].amountCents === 990,
      'S6 OCR 成功返回整数分待确认草稿'
    );

    mock.mode = 'ocr-garbage';
    res = await request(serverC.port, 'POST', '/api/ai/receipt-ocr', { image: tinyPng });
    ok(res.status === 422, 'S6 OCR 模型返回非法 JSON 时拒绝生成账目');

    res = await request(serverC.port, 'POST', '/api/ai/receipt-ocr', { image: 'not-an-image' });
    ok(res.status === 415, 'S6 OCR 拒绝非图片内容');
    res = await request(serverC.port, 'POST', '/api/ai/receipt-ocr', { image: 'data:text/plain;base64,aGVsbG8=' });
    ok(res.status === 415, 'S6 OCR 拒绝非图片 MIME');

    const bigImage = 'data:image/jpeg;base64,' + Buffer.alloc(4 * 1024 * 1024 + 2048, 7).toString('base64');
    res = await request(serverC.port, 'POST', '/api/ai/receipt-ocr', { image: bigImage });
    ok(res.status === 413, 'S6 OCR 拒绝超大图片');

    // ---------- S6：飞书 / QQ 推送 ----------
    mock.mode = 'feishu-ok';
    mock.calls.length = 0;
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'feishu' });
    const feishuOk = JSON.parse(res.text);
    const feishuCall = mock.calls[mock.calls.length - 1];
    ok(
      res.status === 200 && feishuOk.ok === true && feishuOk.delivered === true &&
        feishuCall.url === 'https://example.invalid/feishu-hook',
      'S6 飞书测试消息发往服务端配置的 Webhook'
    );
    ok(
      feishuCall.body.msg_type === 'text' &&
        feishuCall.body.content.text.indexOf('CampusMate') >= 0 &&
        feishuCall.body.content.text.indexOf('联通测试') >= 0,
      'S6 飞书测试消息使用文本格式且标题/正文包含 CampusMate'
    );
    ok(
      Boolean(feishuCall.body.timestamp) &&
        feishuCall.body.sign === notify.feishuSign('test-secret', feishuCall.body.timestamp),
      'S6 飞书签名符合 timestamp + secret 的 HmacSHA256 规则'
    );

    mock.mode = 'feishu-ok';
    mock.calls.length = 0;
    res = await request(serverC.port, 'POST', '/api/notify/briefing', {
      channel: 'feishu',
      title: 'CampusMate · 今日摘要',
      lines: ['本月还剩 ¥1,686.10', '本周学习 11.5h / 20h']
    });
    const feishuBriefCall = mock.calls[mock.calls.length - 1];
    ok(
      res.status === 200 && JSON.parse(res.text).format === 'markdown' &&
        feishuBriefCall.body.msg_type === 'interactive' &&
        feishuBriefCall.body.card.elements[0].content.indexOf('1,686.10') >= 0,
      'S6 飞书摘要使用 Markdown 卡片并包含余额'
    );

    const feishuCardNoSign = notify.buildFeishuPayload('今日摘要', ['a'], '');
    const feishuTextNoSign = notify.buildFeishuTextPayload('今日摘要', ['a'], '');
    ok(
      feishuCardNoSign.card.header.title.content.indexOf('CampusMate') >= 0 &&
        feishuCardNoSign.sign === undefined && feishuTextNoSign.sign === undefined &&
        feishuTextNoSign.content.text.indexOf('CampusMate') >= 0,
      'S6 飞书同时支持文本与 Markdown 卡片，未传 secret 时载荷不带签名'
    );

    mock.mode = 'feishu-fail';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'feishu' });
    const feishuFail = JSON.parse(res.text);
    ok(
      res.status === 502 && feishuFail.ok === false &&
        String(JSON.stringify(feishuFail)).indexOf('example.invalid') < 0,
      'S6 群机器人上游错误时返回失败且不回显 Webhook'
    );

    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'wecom' });
    const removedChannel = JSON.parse(res.text);
    ok(
      res.status === 400 && removedChannel.error.indexOf('feishu') >= 0 &&
        removedChannel.error.indexOf('qq') >= 0,
      'S6.3 企业微信渠道已移除，只接受 feishu / qq'
    );

    // ---------- S6.3：QQ 官方机器人单向出站 ----------
    notify.resetQqTokenCache();
    mock.tokenMode = 'ok';
    mock.tokenCalls = 0;
    mock.calls.length = 0;
    mock.mode = 'qq-ok';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqOk = JSON.parse(res.text);
    const qqTokenCall = mock.calls[0];
    const qqMsgCall = mock.calls[1];
    ok(
      res.status === 200 && qqOk.ok === true && qqOk.delivered === true &&
        qqOk.channel === 'qq' && qqOk.activeMessage === true,
      'S6.3 QQ 测试消息发送成功并标记为主动消息'
    );
    ok(
      qqTokenCall.url === 'https://api.bot.qq.com/app/getAppAccessToken' &&
        qqTokenCall.body.appId === 'test-app-id' &&
        qqTokenCall.body.clientSecret === 'test-app-secret',
      'S6.3 QQ 先用 AppID / AppSecret 在统一域名获取 access token'
    );
    ok(
      qqMsgCall.url === 'https://api.bot.qq.com/v2/groups/group-openid-1/messages' &&
        qqMsgCall.options.headers.Authorization === 'QQBot qq-test-token' &&
        qqMsgCall.body.msg_type === 0 &&
        qqMsgCall.body.content.indexOf('CampusMate') >= 0 &&
        qqMsgCall.body.content.indexOf('联通测试') >= 0,
      'S6.3 QQ 群消息使用 QQBot 鉴权、msg_type=0 且标题含 CampusMate'
    );
    ok(
      JSON.stringify(qqOk).indexOf('qq-test-token') < 0 &&
        JSON.stringify(qqOk).indexOf('test-app-secret') < 0 &&
        JSON.stringify(qqOk).indexOf('api.bot.qq.com') < 0,
      'S6.3 QQ 成功响应不回显 token / AppSecret / 接口地址'
    );

    const tokenCallsAfterFirst = mock.tokenCalls;
    res = await request(serverC.port, 'POST', '/api/notify/briefing', {
      channel: 'qq',
      title: 'CampusMate · 今日摘要',
      lines: ['本月还剩 ¥1,686.10', '本周学习 11.5h / 20h']
    });
    ok(
      res.status === 200 && JSON.parse(res.text).ok === true &&
        mock.tokenCalls === tokenCallsAfterFirst &&
        mock.calls[mock.calls.length - 1].body.content.indexOf('1,686.10') >= 0,
      'S6.3 QQ access token 命中内存缓存且摘要包含余额'
    );
    ok(
      notify.qqTokenState().cached === true && notify.qqTokenState().expiresAt > Date.now(),
      'S6.3 QQ token 缓存记录过期时间'
    );

    notify.resetQqTokenCache();
    mock.tokenCalls = 0;
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      mock.tokenCalls === 1 && JSON.parse(res.text).ok === true,
      'S6.3 QQ token 清空/过期后会重新获取'
    );

    notify.resetQqTokenCache();
    mock.tokenMode = 'http401';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqTokenDenied = JSON.parse(res.text);
    ok(
      res.status === 502 && qqTokenDenied.ok === false &&
        qqTokenDenied.error.indexOf('凭证被拒绝') >= 0 &&
        qqTokenDenied.error.indexOf('test-app-secret') < 0 &&
        qqTokenDenied.error.indexOf('重启') < 0,
      'S6.3 QQ access token 凭证被拒绝时返回中文原因且不泄漏密钥'
    );

    notify.resetQqTokenCache();
    mock.tokenMode = 'code-fail';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 502 && JSON.parse(res.text).error.indexOf('code=10001') >= 0,
      'S6.3 QQ access token 业务错误码被识别'
    );

    notify.resetQqTokenCache();
    mock.tokenMode = 'not-json';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 502 && JSON.parse(res.text).error.indexOf('无法解析') >= 0,
      'S6.3 QQ access token 非 JSON 响应被拒绝'
    );

    notify.resetQqTokenCache();
    mock.tokenMode = 'timeout';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 504 && JSON.parse(res.text).error.indexOf('token 请求超时') >= 0,
      'S6.3 QQ access token 请求超时返回 504'
    );

    notify.resetQqTokenCache();
    mock.tokenMode = 'throw';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 502 && JSON.parse(res.text).error.indexOf('网络不可达') >= 0,
      'S6.3 QQ access token 网络失败返回 502'
    );

    notify.resetQqTokenCache();
    mock.tokenMode = 'ok';

    mock.mode = 'qq-http401';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qq401 = JSON.parse(res.text);
    ok(
      res.status === 502 && qq401.error.indexOf('凭证或权限') >= 0 &&
        qq401.error.indexOf('本地账目未受影响') >= 0 &&
        qq401.error.indexOf('qq-test-token') < 0,
      'S6.3 QQ 消息 401 返回凭证/权限中文原因且不泄漏 token'
    );

    mock.mode = 'qq-http403';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 502 && JSON.parse(res.text).error.indexOf('权限') >= 0,
      'S6.3 QQ 消息 403 返回权限说明'
    );

    mock.mode = 'qq-code-fail';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 502 && JSON.parse(res.text).error.indexOf('code=40034') >= 0,
      'S6.3 QQ HTTP 200 但业务错误码非 0 视为失败'
    );

    mock.mode = 'qq-rate';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqRate = JSON.parse(res.text);
    ok(
      res.status === 502 && qqRate.error.indexOf('频率') >= 0 &&
        qqRate.error.indexOf('不会自动重试') >= 0 && qqRate.error.indexOf('重启') < 0,
      'S6.3 QQ 频控返回中文原因且不提示重启后端'
    );

    mock.mode = 'qq-quota';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqQuota = JSON.parse(res.text);
    ok(
      res.status === 502 && qqQuota.error.indexOf('额度') >= 0 &&
        qqQuota.error.indexOf('主动') >= 0 &&
        qqQuota.error.indexOf('本地账目未受影响') >= 0,
      'S6.3 QQ 主动消息额度/权限限制返回可理解中文'
    );

    mock.mode = 'qq-err-code-200';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqErrCode200 = JSON.parse(res.text);
    ok(
      res.status === 502 && qqErrCode200.ok === false && qqErrCode200.delivered !== true &&
        qqErrCode200.error.indexOf('err_code=40001') >= 0,
      'S6.3 HTTP 200 + err_code 非 0 视为失败且不返回 delivered'
    );

    mock.mode = 'qq-http429';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqHttp429 = JSON.parse(res.text);
    ok(
      res.status === 429 && qqHttp429.ok === false &&
        qqHttp429.error.indexOf('频率') >= 0 &&
        qqHttp429.error.indexOf('稍后') >= 0 &&
        qqHttp429.error.indexOf('本地账目未受影响') >= 0 &&
        qqHttp429.error.indexOf('重启') < 0,
      'S6.3 HTTP 429 带 QQ 错误体时返回频控原因且不提示重启'
    );

    mock.mode = 'qq-quota-err-code';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqQuotaErrCode = JSON.parse(res.text);
    ok(
      res.status === 502 && qqQuotaErrCode.ok === false &&
        qqQuotaErrCode.error.indexOf('额度') >= 0 &&
        qqQuotaErrCode.error.indexOf('本地账目未受影响') >= 0 &&
        qqQuotaErrCode.error.indexOf('重启') < 0,
      'S6.3 err_code 额度/主动消息限制返回中文原因且不提示重启'
    );

    mock.mode = 'qq-ok';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqNoCode = JSON.parse(res.text);
    ok(
      res.status === 200 && qqNoCode.ok === true && qqNoCode.delivered === true,
      'S6.3 成功响应无 code/err_code 时仍判定成功'
    );

    mock.mode = 'qq-not-json';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 502 && JSON.parse(res.text).error.indexOf('无法解析') >= 0,
      'S6.3 QQ 消息 200 非 JSON 视为失败'
    );

    mock.mode = 'timeout';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 504 && JSON.parse(res.text).error.indexOf('超时') >= 0,
      'S6.3 QQ 消息超时返回 504'
    );

    mock.mode = 'throw';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 502 && JSON.parse(res.text).error.indexOf('网络') >= 0,
      'S6.3 QQ 消息网络失败返回 502'
    );

    mock.mode = 'http500';
    res = await request(serverC.port, 'POST', '/api/notify/test', { channel: 'qq' });
    ok(
      res.status === 502 && JSON.parse(res.text).error.indexOf('HTTP 500') >= 0,
      'S6.3 QQ 消息 HTTP 500 返回失败'
    );

    res = await request(serverA.port, 'POST', '/api/notify/test', { channel: 'feishu' });
    const notifyOff = JSON.parse(res.text);
    ok(
      res.status === 503 && notifyOff.configured === false && notifyOff.ok === false,
      'S6 未配置群机器人时返回 503 且不发送'
    );

    res = await request(serverA.port, 'POST', '/api/notify/test', { channel: 'qq' });
    const qqOff = JSON.parse(res.text);
    ok(
      res.status === 503 && qqOff.configured === false &&
        qqOff.error.indexOf('CAMPUSMATE_QQ_APP_ID') >= 0 &&
        qqOff.error.indexOf('CAMPUSMATE_QQ_APP_SECRET') >= 0 &&
        qqOff.error.indexOf('CAMPUSMATE_QQ_GROUP_OPENID') >= 0,
      'S6.3 未配置 QQ 时返回 503 并列出所需环境变量'
    );

    res = await request(serverA.port, 'POST', '/api/ai/receipt-ocr', { image: tinyPng });
    ok(res.status === 503, 'S6 未配置视觉模型时 OCR 返回 503');

    // ---------- S6.4：微信网关默认关闭与状态 ----------
    res = await request(serverA.port, 'GET', '/api/wechat/status');
    const wechatOff = JSON.parse(res.text);
    ok(
      res.status === 200 && wechatOff.ok === true && wechatOff.enabled === false &&
        wechatOff.phase === 'disabled' && wechatOff.pairedSessions === 0,
      'S6.4 默认关闭时微信网关状态只返回未启用且无配对'
    );

    res = await request(serverA.port, 'POST', '/api/wechat/qr/start');
    const wechatOffStart = JSON.parse(res.text);
    ok(
      res.status === 503 && wechatOffStart.ok === false &&
        wechatOffStart.error.indexOf('CAMPUSMATE_WECHAT_ILINK_ENABLED') >= 0,
      'S6.4 未启用时扫码接口返回 503 与开关说明'
    );

    res = await request(serverD.port, 'GET', '/api/wechat/status');
    const wechatIdle = JSON.parse(res.text);
    ok(
      res.status === 200 && wechatIdle.enabled === true && wechatIdle.configured === false &&
        wechatIdle.phase === 'idle' && wechatIdle.running === false,
      'S6.4 启用但未扫码时网关 idle 且未配置凭证'
    );

    res = await request(serverD.port, 'POST', '/api/wechat/gateway/start');
    const wechatNoToken = JSON.parse(res.text);
    ok(
      res.status === 400 && wechatNoToken.ok === false &&
        wechatNoToken.error.indexOf('CAMPUSMATE_WECHAT_BOT_TOKEN') >= 0,
      'S6.4 没有 botToken 时启动网关被拒绝并提示凭证来源'
    );

    // ---------- S6.4：扫码开始、状态轮询与错误分类 ----------
    wechatMock.qrMode = 'ok';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/start');
    const qrStart = JSON.parse(res.text);
    ok(
      res.status === 200 && qrStart.ok === true && qrStart.status === 'wait' && qrStart.hasImage === true,
      'S6.4 扫码登录返回等待状态与本地生成的二维码图片'
    );
    ok(
      String(qrStart.qrImage).indexOf('data:image/png;base64,') === 0 &&
        JSON.stringify(qrStart).indexOf('qr-ticket-1') < 0 &&
        JSON.stringify(qrStart).indexOf('secret-ticket') < 0,
      'S6.4 二维码只返回图片数据，不回显二维码票据与内容'
    );

    wechatMock.statusMode = 'wait';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    ok(res.status === 200 && JSON.parse(res.text).status === 'wait', 'S6.4 扫码状态：等待扫码');

    wechatMock.statusMode = 'scaned';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    ok(res.status === 200 && JSON.parse(res.text).status === 'scaned', 'S6.4 扫码状态：已扫码');

    wechatMock.statusMode = 'need-verify';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    ok(res.status === 200 && JSON.parse(res.text).status === 'need-verify', 'S6.4 扫码状态：需验证');

    wechatMock.statusMode = 'confirmed';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    const qrConfirmed = JSON.parse(res.text);
    ok(
      res.status === 200 && qrConfirmed.status === 'confirmed' && qrConfirmed.configured === true,
      'S6.4 扫码确认后只返回已配置布尔值'
    );
    ok(
      JSON.stringify(qrConfirmed).indexOf('wechat-bot-token-1') < 0 &&
        JSON.stringify(qrConfirmed).indexOf('ilink-bot-1') < 0,
      'S6.4 扫码确认响应不泄漏 botToken 与 ilinkBotId'
    );

    res = await request(serverD.port, 'POST', '/api/wechat/gateway/start');
    const gatewayStarted = JSON.parse(res.text);
    ok(
      res.status === 200 && gatewayStarted.ok === true && gatewayStarted.phase === 'polling',
      'S6.4 凭证就绪后可显式启动长轮询'
    );
    res = await request(serverD.port, 'GET', '/api/wechat/status');
    const gatewayRunning = JSON.parse(res.text);
    ok(gatewayRunning.running === true && gatewayRunning.phase === 'polling', 'S6.4 启动后状态显示长轮询中');

    res = await request(serverD.port, 'POST', '/api/wechat/gateway/stop');
    const gatewayStopped = JSON.parse(res.text);
    ok(
      res.status === 200 && gatewayStopped.ok === true &&
        gatewayStopped.running === false && gatewayStopped.phase === 'stopped',
      'S6.4 停止网关后不再长轮询'
    );

    res = await request(serverD.port, 'POST', '/api/wechat/qr/start');
    wechatMock.statusMode = 'expired';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    const qrExpired = JSON.parse(res.text);
    ok(res.status === 200 && qrExpired.status === 'expired', 'S6.4 扫码状态：二维码过期');

    await request(serverD.port, 'POST', '/api/wechat/qr/start');
    wechatMock.statusMode = 'http500';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    ok(
      res.status === 502 && JSON.parse(res.text).errorKind === 'server',
      'S6.4 扫码状态轮询 5xx 归类为服务端错误'
    );
    await request(serverD.port, 'POST', '/api/wechat/qr/start');
    wechatMock.statusMode = 'not-json';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    ok(
      res.status === 502 && JSON.parse(res.text).errorKind === 'protocol',
      'S6.4 扫码状态轮询非 JSON 归类为协议错误'
    );

    await request(serverD.port, 'POST', '/api/wechat/qr/start');
    wechatMock.statusMode = 'confirmed-no-token';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    const qrNoToken = JSON.parse(res.text);
    ok(
      res.status === 502 && qrNoToken.ok === false &&
        qrNoToken.error.indexOf('bot_token') >= 0,
      'S6.4 已确认但缺少 bot_token 时明确失败而不是伪装成功'
    );

    const qrFailureCases = [
      ['http500', 502, 'server'],
      ['timeout', 502, 'timeout'],
      ['not-json', 502, 'protocol'],
      ['no-qrcode', 502, 'protocol'],
      ['business-error', 502, 'protocol']
    ];
    for (const item of qrFailureCases) {
      wechatMock.qrMode = item[0];
      res = await request(serverD.port, 'POST', '/api/wechat/qr/start');
      const payload = JSON.parse(res.text);
      ok(
        res.status === item[1] && payload.ok === false && payload.errorKind === item[2],
        'S6.4 二维码开始失败分类：' + item[0] + ' → ' + item[2]
      );
    }

    // 恢复可用凭证，继续测试消息链路。
    wechatMock.qrMode = 'direct-image';
    res = await request(serverD.port, 'POST', '/api/wechat/qr/start');
    const directQr = JSON.parse(res.text);
    ok(
      res.status === 200 && directQr.hasImage === true &&
        directQr.qrImage === 'data:image/png;base64,ZGlyZWN0LWltYWdl',
      'S6.4 接口直接返回二维码图片时优先展示图片内容'
    );

    wechatMock.qrMode = 'ok';
    wechatMock.statusMode = 'confirmed';
    await request(serverD.port, 'POST', '/api/wechat/qr/start');
    res = await request(serverD.port, 'POST', '/api/wechat/qr/poll');
    ok(JSON.parse(res.text).status === 'confirmed', 'S6.4 重新扫码可恢复凭证');

    // ---------- S6.4：配对、只读查询、草稿与确认状态机 ----------
    const wechatBase = buildState();
    await request(serverD.port, 'PUT', '/api/state', { state: wechatBase });
    let expectedLedger = wechatBase.finance.ledger.length;

    res = await request(serverD.port, 'POST', '/api/wechat/pair-code');
    const pairA = JSON.parse(res.text);
    ok(
      res.status === 200 && pairA.ok === true && /^[A-Z0-9]{6}$/.test(pairA.code) &&
        Boolean(pairA.expiresAt) && pairA.note.indexOf('/pair ' + pairA.code) >= 0,
      'S6.4 配对码为 6 位短时效码并给出 /pair 用法'
    );

    queueWechat('余额', { from_user_id: 'wx-user-x', context_token: 'ctx-x-1' });
    let poll = await wechatGateway.pollOnce({ manual: true });
    ok(poll.ok && poll.processed === 1, 'S6.4 未配对消息仍会被游标消费');
    ok(lastWechatText().indexOf('配对') >= 0, 'S6.4 未配对消息只回复配对提示，不进入问答或记账');
    let remote = await wechatState();
    ok(
      remote.state.finance.ledger.length === expectedLedger &&
        JSON.parse((await request(serverD.port, 'GET', '/api/wechat/status')).text).pairedSessions === 0,
      'S6.4 未配对消息不写账也不产生配对会话'
    );

    queueWechat('/pair WRONG1', { from_user_id: 'wx-user-x', context_token: 'ctx-x-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(lastWechatText().indexOf('不正确') >= 0, 'S6.4 错误配对码被拒绝');

    queueWechat('/pair ' + pairA.code, { message_id: 2001, context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(lastWechatText().indexOf('配对成功') >= 0, 'S6.4 正确配对码完成会话绑定');
    ok(
      JSON.parse((await request(serverD.port, 'GET', '/api/wechat/status')).text).pairedSessions === 1,
      'S6.4 配对成功后会话数量为 1'
    );
    ok(
      wechatMock.sent[wechatMock.sent.length - 1].msg.context_token === 'ctx-a-1',
      'S6.4 配对成功回复使用入站 context_token'
    );

    queueWechat('/pair ' + pairA.code, { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(lastWechatText().indexOf('使用过') >= 0, 'S6.4 配对码重复使用被拒绝');
    ok(
      JSON.parse((await request(serverD.port, 'GET', '/api/wechat/status')).text).pairedSessions === 1,
      'S6.4 重复配对码不会新增会话'
    );

    queueWechat('余额', { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      lastWechatText().indexOf('本月预算') >= 0 && lastWechatText().indexOf('只读查询') >= 0,
      'S6.4 已配对用户的余额查询直接返回结果且标注只读'
    );

    queueWechat('今日支出', { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(lastWechatText().indexOf('今日支出') >= 0, 'S6.4 今日支出查询只读返回');

    remote = await wechatState();
    ok(remote.state.finance.ledger.length === expectedLedger, 'S6.4 只读查询不增加账目');

    const expenseMsg = queueWechat('晚饭 18', { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    const draftReply = lastWechatText();
    const draftCode = (draftReply.match(/编号\s*([A-Za-z0-9]+)/) || [])[1];
    ok(
      Boolean(draftCode) && draftReply.indexOf('¥18.00') >= 0 && draftReply.indexOf('确认') >= 0,
      'S6.4 记账文本只生成带编号的待确认草稿'
    );
    remote = await wechatState();
    ok(remote.state.finance.ledger.length === expectedLedger, 'S6.4 生成草稿不会直接写入账本');

    wechatMock.updates.push({ msgs: [expenseMsg] });
    const sentBeforeDuplicate = wechatMock.sent.length;
    poll = await wechatGateway.pollOnce({ manual: true });
    ok(
      poll.ok && poll.processed === 0 && poll.skipped === 1 &&
        wechatMock.sent.length === sentBeforeDuplicate,
      'S6.4 重复消息 ID 被去重，不重复回复或生成草稿'
    );

    queueWechat('确认 ' + draftCode, { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(lastWechatText().indexOf('已入账') >= 0, 'S6.4 本人确认后草稿写入账本');
    remote = await wechatState();
    const writtenEntry = remote.state.finance.ledger[remote.state.finance.ledger.length - 1];
    ok(
      remote.state.finance.ledger.length === expectedLedger + 1 &&
        writtenEntry.source === 'wechat' && writtenEntry.amountCents === 1800 &&
        Number.isInteger(writtenEntry.amountCents),
      'S6.4 微信入账来源可识别且金额为整数分'
    );
    ok(
      Array.isArray(remote.versions) && remote.versions.length >= 1 && Boolean(remote.updatedAt),
      'S6.4 微信入账保留版本备份并更新时间'
    );
    expectedLedger += 1;

    queueWechat('确认 ' + draftCode, { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      lastWechatText().indexOf('已经入账') >= 0 &&
        (await wechatState()).state.finance.ledger.length === expectedLedger,
      'S6.4 重复确认幂等，不会产生第二笔账'
    );

    queueWechat('奶茶 14', { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    const cancelDraftReply = lastWechatText();
    const cancelCode = (cancelDraftReply.match(/编号\s*([A-Za-z0-9]+)/) || [])[1];
    queueWechat('取消 ' + cancelCode, { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      lastWechatText().indexOf('已取消') >= 0 &&
        (await wechatState()).state.finance.ledger.length === expectedLedger,
      'S6.4 取消草稿不写账'
    );
    queueWechat('确认 ' + cancelCode, { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      lastWechatText().indexOf('已取消') >= 0 &&
        (await wechatState()).state.finance.ledger.length === expectedLedger,
      'S6.4 已取消草稿再次确认仍不写账'
    );

    res = await request(serverD.port, 'POST', '/api/wechat/pair-code');
    const pairB = JSON.parse(res.text);
    queueWechat('/pair ' + pairB.code, { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    res = await request(serverD.port, 'GET', '/api/wechat/sessions');
    const sessionsPayload = JSON.parse(res.text);
    ok(
      res.status === 200 && sessionsPayload.sessions.length === 2 &&
        sessionsPayload.sessions.every((item) => item.displayId.indexOf('微信用户 ·') === 0) &&
        JSON.stringify(sessionsPayload).indexOf('wx-user-') < 0,
      'S6.4 会话列表只返回脱敏标识'
    );

    queueWechat('打印 2.5', { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    const otherDraftCode = (lastWechatText().match(/编号\s*([A-Za-z0-9]+)/) || [])[1];
    queueWechat('确认 ' + otherDraftCode, { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      lastWechatText().indexOf('不属于') >= 0 &&
        (await wechatState()).state.finance.ledger.length === expectedLedger,
      'S6.4 他人确认被拒绝且不写账'
    );
    queueWechat('确认 ' + otherDraftCode, { context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(lastWechatText().indexOf('已入账') >= 0, 'S6.4 本人仍可确认自己的草稿');
    expectedLedger += 1;

    const sessionAId = sessionsPayload.sessions[0].id;
    res = await request(serverD.port, 'DELETE', '/api/wechat/sessions/' + encodeURIComponent(sessionAId));
    ok(res.status === 200 && JSON.parse(res.text).removed === true, 'S6.4 解绑微信会话返回成功');
    queueWechat('余额', { from_user_id: 'wx-user-a', context_token: 'ctx-a-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      lastWechatText().indexOf('配对') >= 0 &&
        JSON.parse((await request(serverD.port, 'GET', '/api/wechat/status')).text).pairedSessions === 1,
      'S6.4 解绑后旧会话不再处理消息'
    );
    ok(
      (await wechatState()).state.finance.ledger.length === expectedLedger,
      'S6.4 解绑与后续未配对消息都不影响账目'
    );

    // ---------- S6.4：长轮询 / 发送错误分类与脱敏 ----------
    wechatMock.updateMode = 'timeout';
    let updateResult = await wechatGateway.pollOnce({ manual: true });
    ok(
      updateResult.ok === false && updateResult.errorKind === 'timeout' && updateResult.timedOut === true,
      'S6.4 getupdates 超时被归类为可退避错误'
    );
    wechatMock.updateMode = 'http500';
    updateResult = await wechatGateway.pollOnce({ manual: true });
    ok(updateResult.ok === false && updateResult.errorKind === 'server', 'S6.4 getupdates 5xx 归类为服务端错误');
    wechatMock.updateMode = 'http401';
    updateResult = await wechatGateway.pollOnce({ manual: true });
    ok(updateResult.ok === false && updateResult.errorKind === 'auth', 'S6.4 getupdates 401 归类为会话失效');
    wechatMock.updateMode = 'not-json';
    updateResult = await wechatGateway.pollOnce({ manual: true });
    ok(updateResult.ok === false && updateResult.errorKind === 'protocol', 'S6.4 getupdates 非 JSON 归类为协议错误');

    res = await request(serverD.port, 'POST', '/api/wechat/pair-code');
    const pairSend = JSON.parse(res.text);
    queueWechat('/pair ' + pairSend.code, { from_user_id: 'wx-user-s', context_token: 'ctx-s-1' });
    wechatMock.updateMode = 'ok';
    await wechatGateway.pollOnce({ manual: true });

    const sendFailureCases = [
      ['http401', 'auth'],
      ['http403', 'auth'],
      ['http429', 'rate-limit'],
      ['not-json', 'protocol'],
      ['timeout', 'timeout'],
      ['throw', 'network'],
      ['business-error', 'protocol']
    ];
    for (let i = 0; i < sendFailureCases.length; i += 1) {
      const item = sendFailureCases[i];
      wechatMock.sendMode = item[0];
      queueWechat('余额', { from_user_id: 'wx-user-s', context_token: 'ctx-s-1' });
      await wechatGateway.pollOnce({ manual: true });
      res = await request(serverD.port, 'GET', '/api/wechat/status');
      const statusPayload = JSON.parse(res.text);
      ok(
        statusPayload.lastErrorKind === item[1] && Boolean(statusPayload.lastError),
        'S6.4 sendmessage 错误分类：' + item[0] + ' → ' + item[1]
      );
    }
    wechatMock.sendMode = 'ok';
    ok(
      (await wechatState()).state.finance.ledger.length === expectedLedger,
      'S6.4 发送失败不会改动本地账目'
    );

    // ---------- S6.4：健康检查 / 状态 / 导出脱敏 ----------
    res = await request(serverD.port, 'GET', '/api/health');
    const healthD = JSON.parse(res.text);
    const healthDText = JSON.stringify(healthD);
    ok(
      healthD.wechat.enabled === true && healthD.wechat.configured === true &&
        typeof healthD.wechat.phase === 'string' && typeof healthD.wechat.pairedSessions === 'number',
      'S6.4 健康检查只返回微信网关脱敏状态'
    );
    res = await request(serverD.port, 'GET', '/api/wechat/status');
    const statusD = JSON.parse(res.text);
    const statusDText = JSON.stringify(statusD);
    ok(
      healthDText.indexOf('wechat-bot-token-1') < 0 &&
        healthDText.indexOf('ctx-a-1') < 0 && healthDText.indexOf('wx-user-') < 0 &&
        healthDText.indexOf('qr-ticket-1') < 0 && healthDText.indexOf(dataDirD) < 0 &&
        statusDText.indexOf('wechat-bot-token-1') < 0 &&
        statusDText.indexOf('ctx-a-1') < 0 && statusDText.indexOf('wx-user-') < 0 &&
        statusDText.indexOf(dataDirD) < 0,
      'S6.4 健康检查与状态接口不泄漏 botToken、context_token、原始用户 ID 与绝对路径'
    );

    remote = await wechatState();
    res = await request(serverD.port, 'POST', '/api/export/markdown', { state: remote.state });
    ok(
      res.text.indexOf('wechat-bot-token-1') < 0 &&
        res.text.indexOf('ctx-a-1') < 0 && res.text.indexOf('wx-user-') < 0,
      'S6.4 Markdown 业务导出不包含微信网关凭证或原始会话'
    );
    ok(
      fs.existsSync(path.join(dataDirD, 'wechat-gateway.json')),
      'S6.4 网关运行数据单独落在 server/data 的 wechat-gateway.json'
    );

    // ---------- S6.5：revision 乐观锁 / 微信入账推进 / 旧页面 409 不覆盖 ----------
    let revSnapshot = await wechatState();
    ok(
      Number.isInteger(revSnapshot.revision) && revSnapshot.revision >= 1,
      'S6.5 GET /api/state 返回单调 revision（当前 ' + revSnapshot.revision + '）'
    );
    const revBeforeWechat = revSnapshot.revision;
    const ledgerBeforeWechat = revSnapshot.state.finance.ledger.length;

    queueWechat('打印 6.5', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const revDraftCode = (lastWechatText().match(/编号\s*([A-Za-z0-9]+)/) || [])[1];
    ok(Boolean(revDraftCode), 'S6.5 微信记账文本生成待确认草稿');
    ok((await wechatState()).revision === revBeforeWechat, 'S6.5 仅生成草稿不会推进 revision');

    queueWechat('确认 ' + revDraftCode, { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const afterWechatConfirm = await wechatState();
    ok(
      afterWechatConfirm.revision === revBeforeWechat + 1 &&
        afterWechatConfirm.state.finance.ledger.length === ledgerBeforeWechat + 1,
      'S6.5 微信确认入账推进 revision 且账本 +1'
    );

    // 旧标签页基于旧 revision 的 PUT 必须被 409 拒绝，且不能覆盖微信新增账目。
    const staleLocal = buildState();
    staleLocal.finance.monthlyBudgetCents = 123400;
    staleLocal.updatedAt = new Date().toISOString();
    res = await request(serverD.port, 'PUT', '/api/state', { state: staleLocal, baseRevision: revBeforeWechat });
    const staleConflict = JSON.parse(res.text);
    ok(
      res.status === 409 && staleConflict.ok === false && staleConflict.conflict === true &&
        staleConflict.reason === 'stale-revision' && staleConflict.revision === afterWechatConfirm.revision &&
        Boolean(staleConflict.state) && Boolean(staleConflict.updatedAt) &&
        String(staleConflict.error).indexOf('已被更新') >= 0,
      'S6.5 旧 revision 的 PUT 返回 409 且响应含当前 state / revision / updatedAt / 原因'
    );
    const afterStale = await wechatState();
    ok(
      afterStale.state.finance.ledger.length === ledgerBeforeWechat + 1 &&
        afterStale.state.finance.ledger.some((entry) => entry.source === 'wechat' && entry.amountCents === 650),
      'S6.5 旧页面静默 PUT 不会覆盖微信新增账目'
    );

    // 基于最新 revision 的 PUT 成功并推进 revision。
    const latestLocal = JSON.parse(JSON.stringify(afterWechatConfirm.state));
    latestLocal.finance.monthlyBudgetCents = 188800;
    latestLocal.updatedAt = new Date().toISOString();
    res = await request(serverD.port, 'PUT', '/api/state', {
      state: latestLocal,
      baseRevision: afterWechatConfirm.revision
    });
    const latestPut = JSON.parse(res.text);
    ok(
      res.status === 200 && latestPut.ok === true && latestPut.revision === afterWechatConfirm.revision + 1,
      'S6.5 基于最新 revision 的 PUT 成功并推进 revision'
    );

    // 重复确认同一草稿：不重复入账、不推进 revision。
    const revBeforeDuplicate = (await wechatState()).revision;
    queueWechat('确认 ' + revDraftCode, { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const duplicateConfirm = await wechatState();
    ok(
      duplicateConfirm.revision === revBeforeDuplicate &&
        duplicateConfirm.state.finance.ledger.length === ledgerBeforeWechat + 1,
      'S6.5 微信重复确认同一草稿不重复入账也不推进 revision'
    );

    // baseUpdatedAt 过期同样拒绝。
    res = await request(serverD.port, 'PUT', '/api/state', {
      state: latestLocal,
      baseUpdatedAt: '2000-01-01T00:00:00.000Z'
    });
    ok(
      res.status === 409 && JSON.parse(res.text).reason === 'stale-updatedAt',
      'S6.5 baseUpdatedAt 与服务端不一致时返回 409'
    );

    // serverA：旧客户端兼容写入显式标记 + revision 单调 + 显式强制覆盖。
    res = await request(serverA.port, 'GET', '/api/state');
    const revA = JSON.parse(res.text).revision;
    ok(Number.isInteger(revA) && revA >= 1, 'S6.5 serverA 已保存状态返回整数 revision');

    const legacyPutState = buildState();
    res = await request(serverA.port, 'PUT', '/api/state', { state: legacyPutState });
    const legacyPut = JSON.parse(res.text);
    ok(
      res.status === 200 && legacyPut.ok === true && legacyPut.legacyWrite === true &&
        legacyPut.revision === revA + 1 &&
        String(res.headers['x-campusmate-legacy-write']) === '1' &&
        String(legacyPut.note).indexOf('旧客户端') >= 0,
      'S6.5 不带版本信息的旧客户端写入成功但响应明确标记兼容模式'
    );

    const newerState = buildState();
    newerState.finance.monthlyBudgetCents = 175000;
    newerState.updatedAt = new Date().toISOString();
    res = await request(serverA.port, 'PUT', '/api/state', {
      state: newerState,
      baseRevision: legacyPut.revision
    });
    const newerPut = JSON.parse(res.text);
    ok(
      res.status === 200 && newerPut.revision === legacyPut.revision + 1 && newerPut.legacyWrite === false,
      'S6.5 携带最新 revision 的写入成功且不再标记兼容模式'
    );

    res = await request(serverA.port, 'PUT', '/api/state', {
      state: legacyPutState,
      baseRevision: legacyPut.revision
    });
    const staleA = JSON.parse(res.text);
    const afterStaleA = JSON.parse((await request(serverA.port, 'GET', '/api/state')).text);
    ok(
      res.status === 409 && staleA.conflict === true && staleA.revision === newerPut.revision &&
        staleA.state && staleA.state.finance.monthlyBudgetCents === 175000,
      'S6.5 过期 revision 的 PUT 返回 409 并携带服务端当前状态'
    );
    ok(
      afterStaleA.state.finance.monthlyBudgetCents === 175000,
      'S6.5 409 之后服务端状态没有被旧版本覆盖'
    );

    res = await request(serverA.port, 'PUT', '/api/state', { state: newerState, baseRevision: 'abc' });
    ok(res.status === 400, 'S6.5 baseRevision 非整数被拒绝');
    res = await request(serverA.port, 'PUT', '/api/state', { state: newerState, force: true });
    ok(res.status === 400, 'S6.5 强制覆盖缺少 baseRevision 时被拒绝');

    res = await request(serverA.port, 'PUT', '/api/state', {
      state: legacyPutState,
      baseRevision: newerPut.revision,
      force: true
    });
    const forcedPut = JSON.parse(res.text);
    ok(
      res.status === 200 && forcedPut.ok === true && forcedPut.forced === true &&
        forcedPut.revision === newerPut.revision + 1,
      'S6.5 显式强制覆盖（基于最新 revision）才被允许'
    );
    const afterForce = JSON.parse((await request(serverA.port, 'GET', '/api/state')).text);
    ok(
      afterForce.state.finance.monthlyBudgetCents === legacyPutState.finance.monthlyBudgetCents,
      'S6.5 强制覆盖后服务端采用显式提交的本地版本'
    );

    // ---------- S6.6：微信受限大模型问答与记账意图草稿 ----------
    wechatMock.aiMode = 'reply';
    let aiCallsBefore = wechatMock.aiCalls;
    queueWechat('我最近花得有点多，有什么建议吗', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    let aiPoll = await wechatGateway.pollOnce({ manual: true });
    ok(
      aiPoll.ok === true && wechatMock.aiCalls === aiCallsBefore + 1 &&
        lastWechatText().indexOf('本月还剩') >= 0,
      'S6.6 已配对用户的普通问题会调用模型并把 reply 发回微信'
    );

    const firstAiRequest = wechatMock.aiRequests[wechatMock.aiRequests.length - 1];
    const firstAiRequestText = JSON.stringify(firstAiRequest);
    const firstAiContext = (function () {
      try {
        const lastMsg = firstAiRequest.messages[firstAiRequest.messages.length - 1];
        return JSON.parse(lastMsg.content).context;
      } catch (err) {
        return null;
      }
    })();
    ok(
      firstAiRequestText.indexOf('ctx-b-1') < 0 && firstAiRequestText.indexOf('wx-user-') < 0 &&
        firstAiRequestText.indexOf('wechat-bot-token-1') < 0 && firstAiRequestText.indexOf('test-key') < 0 &&
        Boolean(firstAiContext) && Number.isFinite(Number(firstAiContext.remainingCents)) &&
        Number.isFinite(Number(firstAiContext.ledgerCount)) &&
        firstAiContext.topCategory !== undefined,
      'S6.6 模型上下文只含服务端派生摘要，不含 token / 原始用户 ID / 密钥'
    );

    aiCallsBefore = wechatMock.aiCalls;
    queueWechat('帮我看看这周该怎么安排', { from_user_id: 'wx-user-z', context_token: 'ctx-z-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      wechatMock.aiCalls === aiCallsBefore && lastWechatText().indexOf('配对') >= 0,
      'S6.6 未配对用户不会调用模型，只回复配对提示'
    );

    wechatMock.aiMode = 'suggestion';
    const ledgerBeforeAiDraft = (await wechatState()).state.finance.ledger.length;
    queueWechat('帮我记一下今天下午奶茶十二块', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const aiDraftReply = lastWechatText();
    const aiDraftCode = (aiDraftReply.match(/编号\s*([A-Za-z0-9]+)/) || [])[1];
    ok(
      Boolean(aiDraftCode) && aiDraftReply.indexOf('¥12.00') >= 0 && aiDraftReply.indexOf('确认 ' + aiDraftCode) >= 0,
      'S6.6 模型返回记账 suggestion 时只生成待确认草稿并要求确认'
    );
    let aiRemote = await wechatState();
    ok(
      aiRemote.state.finance.ledger.length === ledgerBeforeAiDraft,
      'S6.6 模型建议不会直接写入账本'
    );

    const revBeforeAiConfirm = aiRemote.revision;
    queueWechat('确认 ' + aiDraftCode, { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    aiRemote = await wechatState();
    ok(
      lastWechatText().indexOf('已入账') >= 0 &&
        aiRemote.state.finance.ledger.length === ledgerBeforeAiDraft + 1 &&
        aiRemote.revision === revBeforeAiConfirm + 1,
      'S6.6 用户确认模型草稿后才入账并继续推进 revision'
    );

    wechatMock.aiMode = 'illegal-suggestion';
    const draftsBeforeIllegal = wechatGateway._debug().drafts;
    const ledgerBeforeIllegal = (await wechatState()).state.finance.ledger.length;
    queueWechat('帮我记一笔金额说不清的东西', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      lastWechatText().indexOf('无法确定') >= 0 &&
        wechatGateway._debug().drafts === draftsBeforeIllegal &&
        (await wechatState()).state.finance.ledger.length === ledgerBeforeIllegal,
      'S6.6 模型返回非法 suggestion 时不生成草稿也不写账'
    );

    wechatMock.aiMode = 'reply';
    aiCallsBefore = wechatMock.aiCalls;
    queueWechat('余额', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      wechatMock.aiCalls === aiCallsBefore && lastWechatText().indexOf('只读') >= 0,
      'S6.6 余额只读查询不会被模型 fallback 截获'
    );

    queueWechat('今日支出', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      wechatMock.aiCalls === aiCallsBefore && lastWechatText().indexOf('今日支出') >= 0,
      'S6.6 今日支出查询仍走确定性统计'
    );

    // 用 5 位编号做「不存在的草稿」：网关生成的草稿编号固定 4 位，避免随机撞号导致偶发失败。
    queueWechat('确认 00000', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const confirmMissingReply = lastWechatText();
    queueWechat('取消 00000', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      wechatMock.aiCalls === aiCallsBefore &&
        confirmMissingReply.indexOf('没有找到这个确认编号') >= 0 &&
        lastWechatText().indexOf('没有找到这个确认编号') >= 0,
      'S6.6 确认 / 取消命令优先于模型对话，不会被 fallback 截获'
    );

    const aiFallbackModes = [
      ['invalid-json', 'model-invalid-json'],
      ['timeout', 'model-timeout'],
      ['throw', 'model-upstream-error'],
      ['http500', 'model-upstream-status']
    ];
    for (let i = 0; i < aiFallbackModes.length; i += 1) {
      const item = aiFallbackModes[i];
      wechatMock.aiMode = item[0];
      const sentBeforeFallback = wechatMock.sent.length;
      queueWechat('我今天该省点什么', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
      const fallbackPoll = await wechatGateway.pollOnce({ manual: true });
      const fallbackReply = lastWechatText();
      ok(
        fallbackPoll.ok === true && wechatMock.sent.length === sentBeforeFallback + 1 &&
          fallbackReply.indexOf('CampusMate 微信网关支持') >= 0 &&
          wechatGateway.getStatus().data.lastAiErrorKind === item[1],
        'S6.6 模型 ' + item[0] + ' 时降级为本地帮助且只回复一次：' + item[1]
      );
    }

    wechatMock.aiMode = 'reply';
    for (let i = 0; i < 7; i += 1) {
      queueWechat('第 ' + i + ' 次提问：最近该怎么省钱', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
      await wechatGateway.pollOnce({ manual: true });
    }
    const lastAiRequest = wechatMock.aiRequests[wechatMock.aiRequests.length - 1];
    const historyMessages = lastAiRequest.messages.filter(function (msg) {
      return msg.role === 'user' || msg.role === 'assistant';
    }).slice(0, -1);
    ok(
      historyMessages.length <= 12 && lastAiRequest.messages.length <= 14 &&
        wechatGateway._debug().aiHistoryMessages <= 12,
      'S6.6 短期上下文最多保留 6 轮（12 条消息），不会无限增长'
    );

    const gatewayRaw = fs.readFileSync(path.join(dataDirD, 'wechat-gateway.json'), 'utf8');
    ok(
      gatewayRaw.indexOf('第 0 次提问') < 0 && gatewayRaw.indexOf('chatHistory') < 0 &&
        gatewayRaw.indexOf('test-key') < 0 && gatewayRaw.indexOf('ctx-b-1') < 0 &&
        gatewayRaw.indexOf('contextToken') < 0,
      'S6.6 网关运行数据不保存模型聊天历史、LLM 密钥或 context_token'
    );
    wechatMock.aiMode = '';

    // ---------- S6.6.1：Windows 原子写入重试 + 协议/存储错误分离 ----------
    const gatewayFileD = path.join(dataDirD, 'wechat-gateway.json');
    const realRenameSync = fs.renameSync;
    let renameFailuresLeft = 2;
    fs.renameSync = function (from, to) {
      if (String(from).indexOf('wechat-gateway.json') >= 0 && renameFailuresLeft > 0) {
        renameFailuresLeft -= 1;
        const err = new Error('EPERM: operation not permitted, rename');
        err.code = 'EPERM';
        throw err;
      }
      return realRenameSync.apply(fs, arguments);
    };
    let retryPair = null;
    try {
      retryPair = JSON.parse((await request(serverD.port, 'POST', '/api/wechat/pair-code', {})).text);
    } finally {
      fs.renameSync = realRenameSync;
    }
    const gatewayAfterRetry = JSON.parse(fs.readFileSync(gatewayFileD, 'utf8'));
    ok(
      renameFailuresLeft === 0 && retryPair.ok === true && Boolean(retryPair.code) &&
        Array.isArray(gatewayAfterRetry.pairCodes) &&
        gatewayAfterRetry.pairCodes.some((item) => item.code === retryPair.code) &&
        wechatGateway.getStatus().data.storageError === false,
      'S6.6.1 rename 前两次 EPERM 后有限重试成功，写入数据完整且存储错误已清除'
    );

    // 持续失败：发消息 401 + 持久化失败，协议分类必须保留为 auth。
    fs.renameSync = function (from, to) {
      if (String(from).indexOf('wechat-gateway.json') >= 0) {
        const err = new Error('EPERM: operation not permitted, rename');
        err.code = 'EPERM';
        throw err;
      }
      return realRenameSync.apply(fs, arguments);
    };
    let authStorageStatus = null;
    let pairStorageFail = null;
    try {
      wechatMock.sendMode = 'http401';
      queueWechat('余额', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
      await wechatGateway.pollOnce({ manual: true });
      authStorageStatus = wechatGateway.getStatus().data;
      pairStorageFail = JSON.parse((await request(serverD.port, 'POST', '/api/wechat/pair-code', {})).text);
    } finally {
      wechatMock.sendMode = 'ok';
      fs.renameSync = realRenameSync;
    }
    ok(
      authStorageStatus.lastErrorKind === 'auth' && authStorageStatus.storageError === true &&
        String(authStorageStatus.storageErrorKind).indexOf('storage-') === 0 &&
        String(authStorageStatus.storageNote).indexOf('运行状态保存失败') >= 0 &&
        String(authStorageStatus.storageNote).indexOf('C:') < 0 &&
        String(authStorageStatus.storageNote).indexOf('wechat-gateway.json') < 0 &&
        String(authStorageStatus.storageNote).indexOf('ctx-b-1') < 0,
      'S6.6.1 发送 401 与持久化失败并存时仍保留 auth 分类，并独立暴露 storage 错误（无路径 / token）'
    );
    ok(
      pairStorageFail.ok === false && String(pairStorageFail.error).indexOf('运行状态保存失败') >= 0,
      'S6.6.1 配对码持久化失败时返回明确失败，不让用户误以为已保存'
    );

    const leftoverTmp = fs.readdirSync(dataDirD).filter(function (name) {
      return name.indexOf('wechat-gateway.json') === 0 && name.slice(-4) === '.tmp';
    });
    ok(leftoverTmp.length === 0, 'S6.6.1 重试失败后不残留本次临时文件');

    const recoveredPair = JSON.parse((await request(serverD.port, 'POST', '/api/wechat/pair-code', {})).text);
    const recoveredGateway = JSON.parse(fs.readFileSync(gatewayFileD, 'utf8'));
    ok(
      recoveredPair.ok === true &&
        recoveredGateway.pairCodes.some((item) => item.code === recoveredPair.code) &&
        wechatGateway.getStatus().data.storageError === false,
      'S6.6.1 持久化恢复后 storage 错误清除，文件仍为完整 JSON'
    );

    // ---------- S6.6.3：确定性拦截“不支持的写操作意图” ----------
    wechatMock.aiMode = 'reply';
    const beforeWriteIntent = await wechatState();
    const writeIntentTasks = JSON.stringify(beforeWriteIntent.state.tasks);
    const writeIntentLedger = beforeWriteIntent.state.finance.ledger.length;
    let aiCallsBeforeWriteIntent = wechatMock.aiCalls;

    queueWechat('帮我把明天的任务都删了', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const deleteTaskReply = lastWechatText();
    ok(
      deleteTaskReply.indexOf('目前微信只支持查询和记账草稿确认') >= 0 &&
        deleteTaskReply.indexOf('任务进度') < 0 &&
        wechatMock.aiCalls === aiCallsBeforeWriteIntent,
      'S6.6.3 “帮我把明天的任务都删了”返回固定拒绝且不调用模型'
    );

    const writeIntentCases = [
      ['把今天这笔账删掉', '删除账目'],
      ['勾选第一个任务', '勾选任务'],
      ['写一篇今天的日记', '写日记'],
      ['导入昨天的备份', '导入存档'],
      ['恢复上次的存档', '恢复存档'],
      ['新增一条长期规矩', '新增规矩']
    ];
    for (let i = 0; i < writeIntentCases.length; i += 1) {
      queueWechat(writeIntentCases[i][0], { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
      await wechatGateway.pollOnce({ manual: true });
      ok(
        lastWechatText().indexOf('目前微信只支持查询和记账草稿确认') >= 0 &&
          wechatMock.aiCalls === aiCallsBeforeWriteIntent,
        'S6.6.3 写操作意图被确定性拒绝：' + writeIntentCases[i][1]
      );
    }

    const afterWriteIntent = await wechatState();
    ok(
      JSON.stringify(afterWriteIntent.state.tasks) === writeIntentTasks &&
        afterWriteIntent.state.finance.ledger.length === writeIntentLedger,
      'S6.6.3 拒绝写操作后任务与账本完全不变'
    );

    queueWechat('任务完成多少了', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const taskProgressReply = lastWechatText();
    ok(
      taskProgressReply.indexOf('任务') >= 0 &&
        taskProgressReply.indexOf('目前微信只支持查询') < 0 &&
        wechatMock.aiCalls === aiCallsBeforeWriteIntent,
      'S6.6.3 只读的“任务完成多少了”仍返回任务进度且不触发模型'
    );

    // 记账文本仍生成 pending 草稿，并走原有确认 / 取消状态机。
    queueWechat('奶茶 15', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const ledgerDraftCode = (lastWechatText().match(/编号\s*([A-Za-z0-9]+)/) || [])[1];
    const ledgerAfterDraft = await wechatState();
    ok(
      Boolean(ledgerDraftCode) && lastWechatText().indexOf('¥15.00') >= 0 &&
        ledgerAfterDraft.state.finance.ledger.length === writeIntentLedger,
      'S6.6.3 记账文本仍只生成 pending 草稿，不误伤拦截'
    );

    const revBeforeConfirmDraft = ledgerAfterDraft.revision;
    queueWechat('确认 ' + ledgerDraftCode, { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const afterConfirmDraft = await wechatState();
    ok(
      lastWechatText().indexOf('已入账') >= 0 &&
        afterConfirmDraft.state.finance.ledger.length === writeIntentLedger + 1 &&
        afterConfirmDraft.revision === revBeforeConfirmDraft + 1,
      'S6.6.3 确认 编号 仍按草稿状态机入账并推进 revision'
    );

    queueWechat('夜宵 20', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    const cancelDraftCode = (lastWechatText().match(/编号\s*([A-Za-z0-9]+)/) || [])[1];
    const ledgerBeforeCancel = (await wechatState()).state.finance.ledger.length;
    queueWechat('取消 ' + cancelDraftCode, { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      Boolean(cancelDraftCode) && lastWechatText().indexOf('已取消') >= 0 &&
        (await wechatState()).state.finance.ledger.length === ledgerBeforeCancel,
      'S6.6.3 取消 编号 仍正常且不写账'
    );

    // 模型降级/不可用时，删除请求也不能被 answerLocal 的“任务”关键词误判。
    const degradeModes = ['invalid-json', 'timeout'];
    for (let i = 0; i < degradeModes.length; i += 1) {
      wechatMock.aiMode = degradeModes[i];
      const callsBeforeDegrade = wechatMock.aiCalls;
      queueWechat('删除我的所有任务', { from_user_id: 'wx-user-b', context_token: 'ctx-b-1' });
      await wechatGateway.pollOnce({ manual: true });
      ok(
        lastWechatText().indexOf('目前微信只支持查询和记账草稿确认') >= 0 &&
          lastWechatText().indexOf('任务进度') < 0 &&
          wechatMock.aiCalls === callsBeforeDegrade,
        'S6.6.3 模型 ' + degradeModes[i] + ' 时删除请求仍被确定性拒绝'
      );
    }
    wechatMock.aiMode = 'reply';

    const unpairedCallsBefore = wechatMock.aiCalls;
    queueWechat('删除任务', { from_user_id: 'wx-user-z', context_token: 'ctx-z-1' });
    await wechatGateway.pollOnce({ manual: true });
    ok(
      lastWechatText().indexOf('配对') >= 0 &&
        lastWechatText().indexOf('目前微信只支持查询') < 0 &&
        wechatMock.aiCalls === unpairedCallsBefore,
      'S6.6.3 未配对用户仍只进入配对流程，不触发写操作拦截后的任何逻辑'
    );
    wechatMock.aiMode = '';

    // ---------- S6.4：假时钟覆盖配对码过期、草稿过期、缺 context_token 与有限退避 ----------
    const fakeNowRef = { value: Date.now() };
    let fakeState = buildState();
    const fakeStore = {
      read: () => ({ state: fakeState }),
      write: (next, text) => {
        fakeState = next;
        return { bytes: text.length };
      }
    };
    const fakeDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-e-'));
    const fakeGateway = createWechatGateway({
      cfg: config({
        dataDir: fakeDataDir,
        silent: true,
        fetchImpl: mock.fetch,
        wechat: {
          enabled: true,
          baseUrl: 'https://ilinkai.weixin.qq.com',
          botToken: 'wechat-bot-token-1',
          botId: '',
          timeoutMs: 80,
          pollTimeoutMs: 80,
          qrTimeoutMs: 80
        }
      }),
      store: fakeStore,
      now: () => fakeNowRef.value
    });

    try {
      let fakePair = fakeGateway.createPairCode().data;
      fakeNowRef.value += 11 * 60 * 1000;
      queueWechat('/pair ' + fakePair.code, { from_user_id: 'wx-fake-a', context_token: 'ctx-fake' });
      await fakeGateway.pollOnce({ manual: true });
      ok(lastWechatText().indexOf('已过期') >= 0, 'S6.4 配对码超过 10 分钟后被拒绝');

      fakePair = fakeGateway.createPairCode().data;
      queueWechat('/pair ' + fakePair.code, { from_user_id: 'wx-fake-a', context_token: 'ctx-fake' });
      await fakeGateway.pollOnce({ manual: true });
      ok(lastWechatText().indexOf('配对成功') >= 0, 'S6.4 假时钟下新配对码可用');
      ok(
        String(fakeGateway._debug().cursor).indexOf('cursor-') === 0,
        'S6.4 getupdates 游标在处理后推进'
      );

      queueWechat('晚饭 18', { from_user_id: 'wx-fake-a', context_token: 'ctx-fake' });
      await fakeGateway.pollOnce({ manual: true });
      const fakeDraftCode = (lastWechatText().match(/编号\s*([A-Za-z0-9]+)/) || [])[1];
      fakeNowRef.value += 16 * 60 * 1000;
      const fakeLedgerBefore = fakeState.finance.ledger.length;
      queueWechat('确认 ' + fakeDraftCode, { from_user_id: 'wx-fake-a', context_token: 'ctx-fake' });
      await fakeGateway.pollOnce({ manual: true });
      ok(
        lastWechatText().indexOf('已过期') >= 0 && fakeState.finance.ledger.length === fakeLedgerBefore,
        'S6.4 草稿超过 15 分钟后确认被拒绝且不写账'
      );

      fakePair = fakeGateway.createPairCode().data;
      queueWechat('/pair ' + fakePair.code, { from_user_id: 'wx-fake-nc', context_token: '' });
      await fakeGateway.pollOnce({ manual: true });
      ok(
        fakeGateway.getStatus().data.lastErrorKind === 'missing-context' &&
          fakeGateway.getStatus().data.lastError.indexOf('会话凭证已过期') >= 0,
        'S6.4 缺少 context_token 时返回会话凭证过期提示'
      );
      const fakeSentBefore = wechatMock.sent.length;
      queueWechat('余额', { from_user_id: 'wx-fake-nc', context_token: '' });
      await fakeGateway.pollOnce({ manual: true });
      ok(
        fakeGateway.getStatus().data.lastErrorKind === 'missing-context' &&
          wechatMock.sent.length === fakeSentBefore,
        'S6.4 缺少 context_token 时不伪造发送成功'
      );

      wechatMock.updateMode = 'timeout';
      const updateCallsBefore = wechatMock.updateCalls;
      fakeGateway.startGateway();
      await new Promise((resolve) => setTimeout(resolve, 240));
      const backoffStatus = fakeGateway.getStatus().data;
      ok(
        backoffStatus.running === true && backoffStatus.phase === 'network-error' &&
          wechatMock.updateCalls - updateCallsBefore <= 2,
        'S6.4 长轮询超时进入有限退避，不会无限快速重试'
      );
      fakeGateway.stopGateway();
      wechatMock.updateMode = 'ok';
    } finally {
      fakeGateway.close();
      fs.rmSync(fakeDataDir, { recursive: true, force: true });
    }

    // ---------- S7.1 飞书每日定时主动推送（假时钟 + mock fetch + 临时数据目录） ----------
    function schedulerDir(tag) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-schedule-' + tag + '-'));
      schedulerDirs.push(dir);
      return dir;
    }

    const schedulableState = buildState();
    // S7.5：固定 state 里各加一条启用 / 停用规矩，验证服务端简报只包含启用的。
    schedulableState.messenger.rules.push({
      id: 'r_s75_sched_on', text: 'S7.5 定时简报启用规矩', enabled: true
    });
    schedulableState.messenger.rules.push({
      id: 'r_s75_sched_off', text: 'S7.5 已停用规矩不应出现', enabled: false
    });
    const briefFromServer = briefing.build(schedulableState);
    ok(
      briefFromServer.ok === true &&
        briefFromServer.lines.indexOf('📌 我的关注') >= 0 &&
        briefFromServer.lines.indexOf('- S7.5 定时简报启用规矩') >= 0,
      'S7.5 服务端 briefing.build 的正文包含启用规矩与「我的关注」'
    );
    ok(
      briefFromServer.lines.join('|').indexOf('S7.5 已停用规矩不应出现') < 0,
      'S7.5 停用规矩不会进入服务端简报'
    );
    const scheduleStore = {
      read: () => ({ state: schedulableState, revision: 1, updatedAt: '' })
    };
    let scheduleSendResult = { status: 200, data: { ok: true, channel: 'feishu' } };
    const scheduleSends = [];
    function scheduleSend(channelCfg, channel, title, lines, sendOptions) {
      scheduleSends.push({
        channel: channel,
        title: title,
        lines: lines.slice(),
        format: sendOptions && sendOptions.format
      });
      return Promise.resolve(scheduleSendResult);
    }
    function makeScheduler(dir, clock) {
      return createPushScheduler({
        cfg: config({
          dataDir: dir,
          silent: true,
          notify: {
            feishu: { webhook: 'https://example.invalid/schedule-hook', secret: 'schedule-secret', configured: true }
          }
        }),
        store: scheduleStore,
        now: () => clock.value,
        send: scheduleSend
      });
    }

    const clockA = { value: new Date(2026, 11, 24, 8, 29, 30).getTime() };
    const dirA = schedulerDir('a');
    const schedA = makeScheduler(dirA, clockA);
    const defaultStatus = schedA.status();
    ok(
      defaultStatus.enabled === false && defaultStatus.time === '08:30' &&
        defaultStatus.channel === 'feishu' && scheduleSends.length === 0,
      'S7.1 定时推送默认关闭，未发起任何飞书请求'
    );
    ok(
      (await schedA.tick(new Date(clockA.value))).skipped === 'disabled' && scheduleSends.length === 0,
      'S7.1 关闭状态下 tick 不会自动请求飞书'
    );

    res = await request(serverC.port, 'PUT', '/api/notify/schedule', { enabled: true, time: '8:30' });
    ok(res.status === 400 && JSON.parse(res.text).ok === false, 'S7.1 非法 HH:MM 被拒绝');
    res = await request(serverC.port, 'PUT', '/api/notify/schedule', { enabled: 'yes', time: '08:30' });
    ok(res.status === 400 && JSON.parse(res.text).ok === false, 'S7.1 非布尔 enabled 被拒绝');

    ok(schedA.configure({ enabled: true, time: '08:30' }).status === 200, 'S7.1 开启定时推送保存成功');
    clockA.value = new Date(2026, 11, 24, 8, 30, 5).getTime();
    const firstTick = await schedA.tick(new Date(clockA.value));
    ok(
      firstTick.ok === true && scheduleSends.length === 1 &&
        scheduleSends[0].channel === 'feishu' && scheduleSends[0].format === 'markdown' &&
        scheduleSends[0].title.indexOf('CampusMate') >= 0 && scheduleSends[0].lines.length >= 4,
      'S7.1 到点发送一次飞书 Markdown 简报，标题含 CampusMate'
    );
    ok(
      scheduleSends[0].lines.indexOf('📌 我的关注') >= 0 &&
        scheduleSends[0].lines.indexOf('- S7.5 定时简报启用规矩') >= 0 &&
        scheduleSends[0].lines.join('|').indexOf('S7.5 已停用规矩不应出现') < 0,
      'S7.5 定时发送的飞书请求体包含启用规矩，不含停用规矩'
    );
    clockA.value = new Date(2026, 11, 24, 8, 30, 35).getTime();
    ok(
      (await schedA.tick(new Date(clockA.value))).skipped === 'already-sent-today' && scheduleSends.length === 1,
      'S7.1 同一分钟多次 tick 不重复发送'
    );
    clockA.value = new Date(2026, 11, 24, 12, 0, 0).getTime();
    const schedA2 = makeScheduler(dirA, clockA);
    ok(
      schedA2.status().enabled === true && schedA2.status().time === '08:30' &&
        (await schedA2.tick(new Date(clockA.value))).skipped === 'already-sent-today' &&
        scheduleSends.length === 1,
      'S7.1 重启后加载持久化文件，当天成功过的不重发'
    );

    const clockB = { value: new Date(2026, 11, 25, 8, 30, 1).getTime() };
    const schedB = makeScheduler(schedulerDir('b'), clockB);
    schedB.configure({ enabled: true, time: '08:30' });
    scheduleSendResult = { status: 502, data: { ok: false, channel: 'feishu', error: '上游群机器人返回 HTTP 500' } };
    const failedTick = await schedB.tick(new Date(clockB.value));
    const statusB = schedB.status();
    ok(
      failedTick.ok === false && statusB.lastErrorKind === 'upstream' && statusB.attemptsToday === 1 &&
        Boolean(statusB.nextRetryAt) &&
        statusB.lastErrorMessage.indexOf('example.invalid') < 0 &&
        statusB.lastErrorMessage.indexOf('schedule-secret') < 0 &&
        statusB.lastErrorMessage.indexOf('http') < 0,
      'S7.1 飞书 5xx 失败记录脱敏错误并进入退避'
    );
    const sendsAfterFail = scheduleSends.length;
    ok(
      (await schedB.tick(new Date(clockB.value + 30 * 1000))).skipped === 'backoff' &&
        scheduleSends.length === sendsAfterFail,
      'S7.1 退避窗口内不会每 30 秒紧密重试飞书接口'
    );
    clockB.value += 61 * 1000;
    scheduleSendResult = { status: 200, data: { ok: true, channel: 'feishu' } };
    const retriedTick = await schedB.tick(new Date(clockB.value));
    ok(
      retriedTick.ok === true && scheduleSends.length === sendsAfterFail + 1 &&
        schedB._debug().lastSuccessDate === '2026-12-25',
      'S7.1 退避结束后重试一次并记录当天成功'
    );

    const clockC = { value: new Date(2026, 11, 26, 8, 30, 2).getTime() };
    const schedC = makeScheduler(schedulerDir('c'), clockC);
    schedC.configure({ enabled: true, time: '08:30' });
    scheduleSendResult = { status: 502, data: { ok: false, channel: 'feishu', error: '飞书返回错误（code=19001）：param invalid' } };
    const authFailedTick = await schedC.tick(new Date(clockC.value));
    const sendsAfterAuth = scheduleSends.length;
    clockC.value += 2 * 60 * 60 * 1000;
    const authSecondTick = await schedC.tick(new Date(clockC.value));
    const statusCfg = schedC.status();
    ok(
      authFailedTick.ok === false && statusCfg.lastErrorKind === 'config' &&
        statusCfg.attemptsToday === 5 && statusCfg.nextRetryAt === '' &&
        authSecondTick.skipped === 'attempts-exhausted' && scheduleSends.length === sendsAfterAuth,
      'S7.1 飞书认证 / 配置类失败当天不再无限重试'
    );
    const statusCfgText = JSON.stringify(statusCfg);
    ok(
      statusCfgText.indexOf('example.invalid') < 0 && statusCfgText.indexOf('schedule-secret') < 0 &&
        statusCfgText.indexOf('https://') < 0 && !/authorization|bearer/i.test(statusCfgText),
      'S7.1 失败状态响应不含 Webhook、secret 或 Authorization'
    );

    const clockD = { value: new Date(2026, 11, 27, 7, 0, 0).getTime() };
    const schedD = makeScheduler(schedulerDir('d'), clockD);
    schedD.configure({ enabled: true, time: '08:30' });
    scheduleSendResult = { status: 200, data: { ok: true, channel: 'feishu' } };
    const manualRes = await schedD.runNow();
    const manualDebug = schedD._debug();
    ok(
      manualRes.status === 200 && manualRes.data.ok === true && manualRes.data.manual === true &&
        manualRes.data.lines >= 4 && manualDebug.lastSuccessDate === '' && manualDebug.lastManualOk === true,
      'S7.1 run-now 立即发送服务端派生简报，且不改变定时成功日期'
    );
    clockD.value = new Date(2026, 11, 27, 8, 30, 3).getTime();
    const afterManualTick = await schedD.tick(new Date(clockD.value));
    ok(
      afterManualTick.ok === true && schedD._debug().lastSuccessDate === '2026-12-27',
      'S7.1 手动试发后到点仍会执行真正的定时发送'
    );

    const clockE = { value: new Date(2026, 11, 28, 10, 0, 0).getTime() };
    const schedE = makeScheduler(schedulerDir('e'), clockE);
    schedE.configure({ enabled: true, time: '08:30' });
    const sendsBeforeMissed = scheduleSends.length;
    const missedTick = await schedE.tick(new Date(clockE.value));
    ok(
      missedTick.skipped === 'not-due' && scheduleSends.length === sendsBeforeMissed &&
        schedE._debug().lastSuccessDate === '',
      'S7.1 服务关闭期间错过当天时间不补发'
    );
    const missedNextRun = schedE.status().nextRunAt;
    ok(
      Boolean(missedNextRun) && new Date(missedNextRun).getDate() === 29,
      'S7.1 错过当天后下次运行时间顺延到次日设定时间'
    );

    // ---------- S7.5.1 今日调度锁：状态解释与显式解锁 ----------
    const clockF = { value: new Date(2026, 11, 24, 8, 30, 10).getTime() };
    const dirF = schedulerDir('f');
    const schedF = makeScheduler(dirF, clockF);
    schedF.configure({ enabled: true, time: '08:30' });
    scheduleSendResult = { status: 200, data: { ok: true, channel: 'feishu' } };
    const sendsBeforeF = scheduleSends.length;
    const tickF = await schedF.tick(new Date(clockF.value));
    await schedF.runNow();
    const statusF = schedF.status();
    ok(
      tickF.ok === true && statusF.lastSuccessDate === '2026-12-24' && statusF.todaySent === true &&
        statusF.canResetToday === true && scheduleSends.length === sendsBeforeF + 2,
      'S7.5.1 定时成功后 status 返回 lastSuccessDate / todaySent / canResetToday'
    );

    schedF.configure({ enabled: true, time: '09:00' });
    const sendsBeforeChange = scheduleSends.length;
    const changedTimeTick = await schedF.tick(new Date(clockF.value));
    ok(
      changedTimeTick.skipped === 'already-sent-today' && scheduleSends.length === sendsBeforeChange,
      'S7.5.1 未重置时修改推送时间，今天仍不会重复发送'
    );

    const resetF = schedF.resetToday(new Date(clockF.value));
    const resetFDebug = schedF._debug();
    ok(
      resetF.status === 200 && resetF.data.reset === true && resetF.data.warning === '' &&
        resetF.data.lastSuccessDate === '' && resetF.data.todaySent === false &&
        resetF.data.canResetToday === false && resetFDebug.attemptsToday === 0 &&
        resetFDebug.attemptsDate === '' && resetFDebug.nextRetryAt === '' &&
        resetFDebug.holdDate === '' && Boolean(resetFDebug.lastManualAt),
      'S7.5.1 resetToday 清除调度锁，保留最近成功 / 尝试 / 手动时间'
    );
    ok(
      Boolean(resetF.data.lastSuccessAt) && Boolean(resetF.data.lastAttemptAt) &&
        new Date(resetF.data.nextRunAt).getDate() === 24 && new Date(resetF.data.nextRunAt).getHours() === 9,
      'S7.5.1 重置后 nextRunAt 指向今天的设定时间'
    );

    const schedF2 = makeScheduler(dirF, clockF);
    ok(
      schedF2.status().lastSuccessDate === '' && schedF2.status().todaySent === false &&
        schedF2._debug().attemptsToday === 0 && schedF2._debug().holdDate === '',
      'S7.5.1 重置结果写入 push-schedule.json，重建调度器后仍为空'
    );

    clockF.value = new Date(2026, 11, 24, 9, 0, 5).getTime();
    const sendsAfterReset = scheduleSends.length;
    const retickF = await schedF.tick(new Date(clockF.value));
    ok(
      retickF.ok === true && scheduleSends.length === sendsAfterReset + 1 &&
        schedF._debug().lastSuccessDate === '2026-12-24',
      'S7.5.1 重置后到点可再次真实发送并重新记录当天成功'
    );

    const clockG = { value: new Date(2026, 11, 24, 15, 0, 0).getTime() };
    const schedG = makeScheduler(schedulerDir('g'), clockG);
    schedG.configure({ enabled: true, time: '08:30' });
    const pastReset = schedG.resetToday(new Date(clockG.value));
    const sendsBeforePast = scheduleSends.length;
    const pastTick = await schedG.tick(new Date(clockG.value + 30 * 1000));
    ok(
      pastReset.status === 200 && /已经过去/.test(pastReset.data.warning) &&
        pastTick.skipped === 'hold-today' && scheduleSends.length === sendsBeforePast &&
        new Date(pastReset.data.nextRunAt).getDate() === 25,
      'S7.5.1 设定时间已过时重置返回 warning，不补发也不立即发送'
    );

    const schedH = makeScheduler(schedulerDir('h'), { value: clockG.value });
    const disabledReset = schedH.resetToday();
    ok(
      disabledReset.status === 400 && String(disabledReset.data.error).indexOf('请先开启') >= 0,
      'S7.5.1 未开启定时推送时 resetToday 返回 400'
    );

    // ---------- S7.5.2 保存未来时间时清除过期的当日 holdDate ----------
    const clockI = { value: new Date(2026, 11, 24, 18, 20, 0).getTime() };
    const dirI = schedulerDir('i');
    const schedI = makeScheduler(dirI, clockI);
    schedI.configure({ enabled: true, time: '18:02' });
    const resetI = schedI.resetToday(new Date(clockI.value));
    const sendsBeforeHoldI = scheduleSends.length;
    const holdTickI = await schedI.tick(new Date(clockI.value));
    ok(
      resetI.status === 200 && /已经过去/.test(resetI.data.warning) &&
        schedI._debug().holdDate === '2026-12-24' &&
        holdTickI.skipped === 'hold-today' && scheduleSends.length === sendsBeforeHoldI,
      'S7.5.2 过去时间解锁后 tick 返回 hold-today 且不发送'
    );

    const configureFutureI = schedI.configure({ enabled: true, time: '18:25' });
    const fileI = JSON.parse(fs.readFileSync(path.join(dirI, 'push-schedule.json'), 'utf8'));
    const nextI = new Date(configureFutureI.data.nextRunAt);
    ok(
      configureFutureI.status === 200 && schedI._debug().holdDate === '' &&
        fileI.holdDate === '' && nextI.getDate() === 24 && nextI.getHours() === 18 &&
        nextI.getMinutes() === 25,
      'S7.5.2 保存今天仍未来的时间后 holdDate 清空并持久化，nextRunAt 指向新时间'
    );

    clockI.value = new Date(2026, 11, 24, 18, 25, 6).getTime();
    const sendsBeforeRetryI = scheduleSends.length;
    const retickI = await schedI.tick(new Date(clockI.value));
    ok(
      retickI.ok === true && scheduleSends.length === sendsBeforeRetryI + 1 &&
        schedI._debug().lastSuccessDate === '2026-12-24',
      'S7.5.2 清除 holdDate 后到达新时间可真实发送并记录当天成功'
    );

    const clockJ = { value: new Date(2026, 11, 24, 18, 20, 0).getTime() };
    const dirJ = schedulerDir('j');
    const schedJ = makeScheduler(dirJ, clockJ);
    schedJ.configure({ enabled: true, time: '18:02' });
    schedJ.resetToday(new Date(clockJ.value));
    const pastAgainJ = schedJ.configure({ enabled: true, time: '17:00' });
    const sendsBeforePastJ = scheduleSends.length;
    const pastTickJ = await schedJ.tick(new Date(clockJ.value + 60 * 1000));
    ok(
      pastAgainJ.status === 200 && schedJ._debug().holdDate === '2026-12-24' &&
        pastTickJ.skipped === 'hold-today' && scheduleSends.length === sendsBeforePastJ,
      'S7.5.2 保存仍然已过去的时间时保留 holdDate，不补发'
    );

    clockJ.value = new Date(2026, 11, 25, 17, 0, 5).getTime();
    const sendsBeforeNextDayJ = scheduleSends.length;
    const nextDayTickJ = await schedJ.tick(new Date(clockJ.value));
    const fileJ = JSON.parse(fs.readFileSync(path.join(dirJ, 'push-schedule.json'), 'utf8'));
    ok(
      nextDayTickJ.ok === true && scheduleSends.length === sendsBeforeNextDayJ + 1 &&
        schedJ._debug().holdDate === '' && fileJ.holdDate === '' &&
        schedJ._debug().lastSuccessDate === '2026-12-25',
      'S7.5.2 跨天后旧 holdDate 自动失效并持久化，新一天按设定时间正常调度'
    );

    const clockK = { value: new Date(2026, 11, 24, 8, 40, 0).getTime() };
    const schedK = makeScheduler(schedulerDir('k'), clockK);
    schedK.configure({ enabled: true, time: '08:45' });
    const futureResetK = schedK.resetToday(new Date(clockK.value));
    clockK.value = new Date(2026, 11, 24, 8, 45, 3).getTime();
    const sendsBeforeK = scheduleSends.length;
    const tickK = await schedK.tick(new Date(clockK.value));
    ok(
      futureResetK.status === 200 && futureResetK.data.warning === '' &&
        schedK._debug().holdDate === '' &&
        tickK.ok === true && scheduleSends.length === sendsBeforeK + 1,
      'S7.5.2 未来时间解锁不写 holdDate，到点可正常发送'
    );

    // run-now 走真实 notify.send + mock fetch：确认服务端简报入 payload 且不改状态
    const scheduleStateBefore = JSON.parse((await request(serverC.port, 'GET', '/api/state')).text);
    if (!scheduleStateBefore.hasState) {
      await request(serverC.port, 'PUT', '/api/state', { state: state });
    }
    const runNowBefore = JSON.parse((await request(serverC.port, 'GET', '/api/state')).text);
    const mockModeBefore = mock.mode;
    const callsBeforeRunNow = mock.calls.length;
    mock.mode = 'feishu-ok';
    res = await request(serverC.port, 'POST', '/api/notify/schedule/run-now', {});
    const runNowPayload = JSON.parse(res.text);
    const runNowFeishuCalls = mock.calls.slice(callsBeforeRunNow)
      .filter((call) => String(call.url).indexOf('feishu-hook') >= 0);
    const runNowBody = runNowFeishuCalls.length
      ? JSON.stringify(runNowFeishuCalls[runNowFeishuCalls.length - 1].body)
      : '';
    ok(
      res.status === 200 && runNowPayload.ok === true && runNowPayload.manual === true &&
        runNowPayload.lines >= 4 && String(runNowPayload.title).indexOf('CampusMate') >= 0,
      'S7.1 HTTP run-now 立即发送服务端派生简报'
    );
    ok(
      runNowBody.indexOf('CampusMate') >= 0 && runNowBody.indexOf('本月生活费剩余') >= 0 &&
        runNowBody.indexOf('任务完成') >= 0 && runNowBody.indexOf('本周学习') >= 0,
      'S7.1 run-now 发送正文来自服务端简报（预算 / 任务 / 学习）'
    );
    const runNowAfter = JSON.parse((await request(serverC.port, 'GET', '/api/state')).text);
    ok(
      runNowAfter.revision === runNowBefore.revision &&
        runNowAfter.state.finance.ledger.length === runNowBefore.state.finance.ledger.length &&
        runNowAfter.state.chat.messages.length === runNowBefore.state.chat.messages.length,
      'S7.1 简报发送前后 revision、账本笔数与 chat.messages 数量不变'
    );
    mock.mode = mockModeBefore;

    res = await request(serverC.port, 'GET', '/api/notify/schedule');
    const scheduleStatusText = res.text;
    const scheduleStatus = JSON.parse(scheduleStatusText);
    ok(
      res.status === 200 && scheduleStatus.feishuConfigured === true &&
        typeof scheduleStatus.time === 'string' && typeof scheduleStatus.nextRunAt === 'string',
      'S7.1 GET /api/notify/schedule 返回脱敏状态'
    );
    ok(
      scheduleStatusText.indexOf('example.invalid') < 0 && scheduleStatusText.indexOf('test-secret') < 0 &&
        scheduleStatusText.indexOf('schedule-secret') < 0 && !/authorization|bearer/i.test(scheduleStatusText) &&
        scheduleStatusText.indexOf(dataDirC) < 0,
      'S7.1 状态接口不泄漏 Webhook、secret、Authorization 与绝对路径'
    );

    res = await request(serverA.port, 'GET', '/api/notify/schedule');
    const unconfiguredStatus = JSON.parse(res.text);
    ok(
      res.status === 200 && unconfiguredStatus.feishuConfigured === false && unconfiguredStatus.enabled === false,
      'S7.1 未配置飞书时定时状态保持关闭'
    );
    res = await request(serverA.port, 'PUT', '/api/notify/schedule', { enabled: true, time: '08:30' });
    const unconfiguredPut = JSON.parse(res.text);
    ok(
      res.status === 400 && unconfiguredPut.enabled === false &&
        String(unconfiguredPut.error).indexOf('CAMPUSMATE_FEISHU_WEBHOOK') >= 0,
      'S7.1 未配置飞书时不能开启并返回配置指引'
    );
    ok(
      JSON.parse((await request(serverA.port, 'GET', '/api/notify/schedule')).text).enabled === false,
      'S7.1 未配置飞书时不会进入 enabled=true 运行态'
    );
    res = await request(serverA.port, 'POST', '/api/notify/schedule/run-now', {});
    ok(
      res.status === 503 && JSON.parse(res.text).ok === false,
      'S7.1 未配置飞书时 run-now 返回 503'
    );

    // ---------- S7.5.1 POST /api/notify/schedule/reset-today ----------
    res = await request(serverC.port, 'PUT', '/api/notify/schedule', { enabled: true, time: '03:07' });
    const enableResetStatus = JSON.parse(res.text);
    ok(
      res.status === 200 && enableResetStatus.enabled === true,
      'S7.5.1 测试前先开启定时推送（固定时间 03:07）'
    );
    const scheduleLockBefore = JSON.parse((await request(serverC.port, 'GET', '/api/notify/schedule')).text);
    res = await request(serverC.port, 'POST', '/api/notify/schedule/reset-today', {});
    const noConfirmReset = JSON.parse(res.text);
    const scheduleLockAfter = JSON.parse((await request(serverC.port, 'GET', '/api/notify/schedule')).text);
    ok(
      res.status === 400 && noConfirmReset.ok === false &&
        scheduleLockAfter.nextRunAt === scheduleLockBefore.nextRunAt &&
        scheduleLockAfter.lastSuccessDate === scheduleLockBefore.lastSuccessDate,
      'S7.5.1 缺少 confirm 时 reset-today 返回 400 且不修改调度状态'
    );
    res = await request(serverC.port, 'POST', '/api/notify/schedule/reset-today', { confirm: false });
    ok(res.status === 400, 'S7.5.1 confirm 不是 true 时 reset-today 返回 400');

    res = await request(serverC.port, 'POST', '/api/notify/schedule/reset-today', { confirm: true });
    const resetPayload = JSON.parse(res.text);
    ok(
      res.status === 200 && resetPayload.reset === true &&
        typeof resetPayload.todaySent === 'boolean' &&
        typeof resetPayload.canResetToday === 'boolean' &&
        typeof resetPayload.lastSuccessDate === 'string' &&
        Object.prototype.hasOwnProperty.call(resetPayload, 'warning'),
      'S7.5.1 POST reset-today 带 confirm 返回 reset 与最新脱敏状态'
    );
    const resetPayloadText = JSON.stringify(resetPayload);
    ok(
      resetPayloadText.indexOf('example.invalid') < 0 && resetPayloadText.indexOf('test-secret') < 0 &&
        resetPayloadText.indexOf(dataDirC) < 0 && !/authorization|bearer/i.test(resetPayloadText),
      'S7.5.1 reset-today 响应不泄漏 Webhook、secret 与绝对路径'
    );
    res = await request(serverC.port, 'GET', '/api/notify/schedule/reset-today');
    ok(res.status === 405, 'S7.5.1 reset-today 只接受 POST');
    res = await request(serverA.port, 'POST', '/api/notify/schedule/reset-today', { confirm: true });
    ok(
      res.status === 400 && String(JSON.parse(res.text).error).indexOf('请先开启') >= 0,
      'S7.5.1 未配置飞书的后端 reset-today 返回 400'
    );

    // ---------- S6：健康检查脱敏 ----------
    res = await request(serverC.port, 'GET', '/api/health');
    const healthC = JSON.parse(res.text);
    ok(
      healthC.ai.configured === true && healthC.ocr.configured === true &&
        healthC.notify.feishu.configured === true && healthC.notify.qq.configured === true &&
        healthC.notify.wecom === undefined,
      'S6.3 健康检查只返回已配置布尔值且不再暴露企业微信'
    );
    ok(
      (healthC.storage.mode === 'sqlite' || healthC.storage.mode === 'file') &&
        typeof healthC.storage.dataDir === 'string',
      'S6 健康检查返回存储模式与数据目录名'
    );
    const healthText = JSON.stringify(healthC);
    ok(
      healthText.indexOf('test-key') < 0 && healthText.indexOf('test-secret') < 0 &&
        healthText.indexOf('example.invalid') < 0 && !/authorization/i.test(healthText) &&
        healthText.indexOf('test-app-secret') < 0 && healthText.indexOf('qq-test-token') < 0 &&
        healthText.indexOf('group-openid-1') < 0 && healthText.indexOf(dataDirC) < 0,
      'S6.3 健康检查不泄漏密钥、Webhook、QQ 凭证、Authorization 与绝对路径'
    );

    // ---------- S7.3：微信本月口径与 AI 动态分类提示 ----------
    const today73 = SHARED_LIB.seed.todayISO(0);
    const prevMonthDate73 = (function () {
      const parts = today73.split('-');
      const probe = new Date(Number(parts[0]), Number(parts[1]) - 2, 15);
      return probe.getFullYear() + '-' + String(probe.getMonth() + 1).padStart(2, '0') + '-15';
    })();
    const nextMonthDate73 = (function () {
      const parts = today73.split('-');
      const probe = new Date(Number(parts[0]), Number(parts[1]), 15);
      return probe.getFullYear() + '-' + String(probe.getMonth() + 1).padStart(2, '0') + '-15';
    })();
    const monthState73 = buildState();
    monthState73.finance.ledger = [
      { id: 'l73_now_1', note: 'S7.3 本月餐饮', amountCents: 1200, category: '餐饮', date: today73, source: 'manual' },
      { id: 'l73_now_2', note: 'S7.3 本月饮品', amountCents: 800, category: '饮品零食', date: today73, source: 'manual' },
      { id: 'l73_prev', note: 'S7.3 上月聚餐', amountCents: 5000, category: '交通社交', date: prevMonthDate73, source: 'manual' },
      { id: 'l73_next', note: 'S7.3 下月预留', amountCents: 9900, category: '学习书本', date: nextMonthDate73, source: 'manual' }
    ];
    const monthReply73 = wechatCommands.answerQuery(monthState73, '本月支出');
    ok(
      monthReply73.ok && monthReply73.reply.indexOf('本月支出 ¥20.00') >= 0 &&
        monthReply73.reply.indexOf('共 2 笔') >= 0 &&
        monthReply73.reply.indexOf('¥169.00') < 0 && monthReply73.reply.indexOf('¥119.00') < 0,
      'S7.3 微信本月支出与笔数只统计当前月，排除上月与未来数据'
    );
    const todayReply73 = wechatCommands.answerQuery(monthState73, '今日支出');
    ok(
      todayReply73.ok && todayReply73.reply.indexOf('今日支出 ¥20.00') >= 0 &&
        todayReply73.reply.indexOf('共 2 笔') >= 0,
      'S7.3 微信今日支出口径保持不变'
    );
    const summary73 = wechatCommands.buildModelSummary(monthState73, { drafts: 0 });
    ok(
      summary73.ledgerCount === 2 && summary73.spentCents === 2000,
      'S7.3 微信模型摘要 ledgerCount 与本月支出同口径'
    );

    const captured73 = [];
    const cfg73 = {
      llm: { configured: true, apiKey: 'test-key-s73', baseUrl: 'https://llm.invalid/v1', model: 'test-model' },
      aiTimeoutMs: 3000,
      fetchImpl: (url, options) => {
        captured73.push(JSON.parse(options.body));
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve(JSON.stringify({
            choices: [{
              message: {
                content: JSON.stringify({
                  reply: '已识别到一笔宠物支出',
                  suggestion: { note: '宠物粮', amountYuan: '66.00', category: '宠物', date: today73 }
                })
              }
            }]
          }))
        });
      }
    };
    const chatRes73 = await ai.chat(cfg73, { message: '宠物粮 66', categories: ['宠物'] });
    const prompt73 = captured73[0].messages[0].content;
    ok(
      chatRes73.status === 200 && chatRes73.data.fallback === false &&
        chatRes73.data.suggestion && chatRes73.data.suggestion.category === '宠物' &&
        prompt73.indexOf('宠物') >= 0 && prompt73.indexOf('不能新建分类') >= 0,
      'S7.3 AI 请求携带自定义分类时进入允许分类提示与归一化白名单'
    );
    const chatRes73b = await ai.chat(cfg73, { message: '宠物粮 66' });
    ok(
      captured73[1].messages[0].content.indexOf('宠物') < 0 &&
        SHARED_LIB.categories.indexOf(chatRes73b.data.suggestion.category) >= 0,
      'S7.3 未传自定义分类时模型只能使用内置分类'
    );
    const chatRes73c = await ai.chat(cfg73, {
      message: '宠物粮 66', state: { finance: { customCategories: ['宠物'] } }
    });
    ok(
      captured73[2].messages[0].content.indexOf('宠物') >= 0 &&
        chatRes73c.data.suggestion.category === '宠物',
      'S7.3 请求携带 state.finance.customCategories 时同样追加自定义分类'
    );
    ok(
      JSON.stringify(chatRes73.data).indexOf('test-key-s73') < 0 &&
        JSON.stringify(captured73).indexOf('test-key-s73') < 0 &&
        JSON.stringify(chatRes73.data).indexOf('llm.invalid') < 0,
      'S7.3 AI 动态分类提示与结果不泄漏密钥或模型地址'
    );
    // ---------- S7.6 自然语言预警规则解析 ----------
    const alertCalls76 = () => mock.calls.filter((c) => String(c.url).indexOf('/chat/completions') >= 0);
    const feishuCallsBefore76 = mock.calls.filter((c) => String(c.url).indexOf('example.invalid/feishu-hook') >= 0).length;
    const stateBefore76 = (await request(serverC.port, 'GET', '/api/state')).text;
    const scheduleFile76 = path.join(dataDirC, 'push-schedule.json');
    const scheduleRaw76 = fs.existsSync(scheduleFile76) ? fs.readFileSync(scheduleFile76, 'utf8') : '';
    mock.mode = 'chat-ok';

    const callsBefore76 = alertCalls76().length;
    res = await request(serverC.port, 'POST', '/api/ai/alert-rule/parse', { text: '   ' });
    ok(
      res.status === 400 && JSON.parse(res.text).ok === false && alertCalls76().length === callsBefore76,
      'S7.6 空文本解析返回 400 且不请求模型'
    );

    res = await request(serverC.port, 'GET', '/api/ai/alert-rule/parse');
    ok(res.status === 405, 'S7.6 预警解析接口只接受 POST');

    res = await request(serverA.port, 'POST', '/api/ai/alert-rule/parse', { text: '本月生活费余额低于 300 元' });
    const notConfigured76 = JSON.parse(res.text);
    ok(
      res.status === 503 && notConfigured76.ok === false && notConfigured76.code === 'not-configured' &&
        !/apiKey|baseUrl|Authorization|Bearer/i.test(res.text),
      'S7.6 未配置模型返回 503 not-configured 且不泄漏配置'
    );

    mock.mode = 'alert-ok';
    const alertText76 = '本月生活费余额低于300元时高优提醒';
    res = await request(serverC.port, 'POST', '/api/ai/alert-rule/parse', { text: alertText76 });
    const okDraft76 = JSON.parse(res.text);
    const alertPayload76 = alertCalls76()[alertCalls76().length - 1].body;
    ok(
      res.status === 200 && okDraft76.ok === true && okDraft76.draft.metric === 'budget_remaining' &&
        okDraft76.draft.operator === 'lt' && okDraft76.draft.threshold === 30000 &&
        okDraft76.draft.unit === 'cent' && okDraft76.draft.severity === 'high' &&
        okDraft76.draft.sourceText === alertText76 &&
        okDraft76.draft.summary.length > 0 && okDraft76.draft.summary.length <= 40,
      'S7.6 合法金额 JSON 返回整数分 draft 与 summary'
    );
    const alertPayloadText76 = JSON.stringify(alertPayload76);
    ok(
      Array.isArray(alertPayload76.messages) && alertPayload76.messages.length === 2 &&
        alertPayload76.messages[0].role === 'system' &&
        alertPayload76.messages[1].role === 'user' &&
        JSON.parse(alertPayload76.messages[1].content).text === alertText76 &&
        alertPayloadText76.indexOf('ledger') < 0 && alertPayloadText76.indexOf('test-secret') < 0 &&
        alertPayloadText76.indexOf('webhook') < 0,
      'S7.6 发给模型的 messages 只含规则文本与系统提示'
    );

    mock.mode = 'alert-unsupported';
    res = await request(serverC.port, 'POST', '/api/ai/alert-rule/parse', { text: '每天提醒我喝水' });
    const unsupported76 = JSON.parse(res.text);
    ok(
      res.status === 200 && unsupported76.ok === false && unsupported76.code === 'unsupported' &&
        String(unsupported76.error).length > 0,
      'S7.6 模型返回 supported:false 时返回 unsupported 且不保存规则'
    );

    const invalidCases76 = [
      ['alert-invalid-metric', '未知 metric'],
      ['alert-bad-unit', '金额指标用了天数'],
      ['alert-bad-operator', 'renewal 使用非 lte'],
      ['alert-negative', '负金额'],
      ['alert-bad-days', '天数越界']
    ];
    let invalidAll76 = true;
    for (const [mode, label] of invalidCases76) {
      mock.mode = mode;
      res = await request(serverC.port, 'POST', '/api/ai/alert-rule/parse', { text: '本月生活费余额低于 300 元' });
      const payload = JSON.parse(res.text);
      if (res.status !== 422 || payload.code !== 'invalid-draft' || !payload.error) {
        invalidAll76 = false;
        console.log('S7.6 非法 draft 未按预期拒绝：' + label);
      }
    }
    ok(invalidAll76, 'S7.6 模型返回非法 metric / 单位 / 运算符 / 负金额 / 天数时返回 422 invalid-draft');

    mock.mode = 'alert-markdown';
    res = await request(serverC.port, 'POST', '/api/ai/alert-rule/parse', { text: '本月支出超过 1200 元' });
    const markdown76 = JSON.parse(res.text);
    ok(
      res.status === 200 && markdown76.ok === true && markdown76.draft.metric === 'month_spent' &&
        markdown76.draft.threshold === 120050,
      'S7.6 模型返回 Markdown 代码块时仍能提取 JSON'
    );

    mock.mode = 'alert-garbage';
    res = await request(serverC.port, 'POST', '/api/ai/alert-rule/parse', { text: '本月支出超过 1200 元' });
    ok(
      res.status === 502 && JSON.parse(res.text).code === 'invalid-response',
      'S7.6 模型返回非 JSON 文本时返回 502 invalid-response'
    );

    mock.mode = 'timeout';
    res = await request(serverC.port, 'POST', '/api/ai/alert-rule/parse', { text: '本月支出超过 1200 元' });
    ok(res.status === 504 && JSON.parse(res.text).code === 'timeout', 'S7.6 模型超时返回 504 timeout');

    mock.mode = 'http500';
    res = await request(serverC.port, 'POST', '/api/ai/alert-rule/parse', { text: '本月支出超过 1200 元' });
    ok(res.status === 502 && JSON.parse(res.text).code === 'upstream-error', 'S7.6 上游 500 返回 502 upstream-error');
    mock.mode = 'chat-ok';

    const stateAfter76 = (await request(serverC.port, 'GET', '/api/state')).text;
    const scheduleRawAfter76 = fs.existsSync(scheduleFile76) ? fs.readFileSync(scheduleFile76, 'utf8') : '';
    const feishuCallsAfter76 = mock.calls.filter((c) => String(c.url).indexOf('example.invalid/feishu-hook') >= 0).length;
    ok(
      stateAfter76 === stateBefore76 && scheduleRawAfter76 === scheduleRaw76 &&
        feishuCallsAfter76 === feishuCallsBefore76,
      'S7.6 预警解析不写 state、不改 push-schedule.json、不发送飞书消息'
    );

    // ---------- S7.7 旧 alertRules 收口到统一 rules（服务端共用同一份 normalize） ----------
    const sharedSeed77 = SHARED_LIB.seed.buildScenario('saver');
    sharedSeed77.messenger.rules = [{ id: 'r_srv_1', text: '本月生活费余额低于 300 元时高优提醒', enabled: true }];
    sharedSeed77.messenger.alertRules = [
      { sourceText: '本月生活费余额低于 300 元时高优提醒', metric: 'budget_remaining', operator: 'lt',
        threshold: 30000, unit: 'cent', severity: 'high', enabled: true, createdAt: '2026-01-02T00:00:00.000Z' },
      { sourceText: '未来 3 天内订阅扣费', metric: 'renewal_due_within_days', operator: 'lte',
        threshold: 3, unit: 'day', severity: 'normal', enabled: false, createdAt: '2026-01-03T00:00:00.000Z' },
      { sourceText: '非法预警', metric: 'bank_balance', operator: 'lt', threshold: 100 }
    ];
    const migrated77 = SHARED_LIB.storage.normalize(sharedSeed77).state.messenger;
    const migratedReady77 = migrated77.rules.find((rule) => rule.text === '本月生活费余额低于 300 元时高优提醒');
    const migratedNew77 = migrated77.rules.find((rule) => rule.text === '未来 3 天内订阅扣费');
    ok(
      migrated77.alertRules.length === 0 && migratedReady77.parseStatus === 'ready' &&
        migratedReady77.condition.threshold === 30000 && migratedReady77.id === 'r_srv_1' &&
        migratedNew77.parseStatus === 'ready' && migratedNew77.enabled === false &&
        !migrated77.rules.some((rule) => rule.text === '非法预警'),
      'S7.7 服务端共用 normalize 把旧 alertRules 收口到统一 rules'
    );

    /* ---------- S7.8 飞书自动巡检：模块注入 + HTTP 接口 ---------- */
    const patrolDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-patrol-'));
    const patrolFile = path.join(patrolDir, 'alert-patrol.json');
    const patrolState = buildState();
    patrolState.messenger.dnd = { start: '00:00', end: '00:00' };
    patrolState.messenger.rules = [{
      id: 'r_s78_1', text: '本月支出超过 0 元', enabled: true, parseStatus: 'ready',
      condition: { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' },
      parseMessage: '', parsedAt: ''
    }];
    const patrolStore = { read: () => ({ state: patrolState, revision: 7 }) };
    let patrolClock = new Date(2026, 4, 20, 6, 0).getTime();
    const patrolSent = [];
    const patrolSendOk = (cfg, channel, title, lines, options) => {
      patrolSent.push({ channel, title, lines, options });
      return Promise.resolve({ status: 200, data: { ok: true } });
    };
    const patrolCfg = {
      dataDir: patrolDir,
      notify: { feishu: { configured: true, webhook: 'https://hook.example.invalid/secret', secret: 'hidden' } }
    };
    const patrol = createAlertPatrol({
      cfg: patrolCfg, store: patrolStore, send: patrolSendOk,
      now: () => patrolClock, dataFile: patrolFile, cooldownMs: 30 * 60 * 1000
    });
    const patrolEnabled = patrol.configure({ enabled: true });
    ok(patrolEnabled.status === 200 && patrolEnabled.data.enabled === true, 'S7.8 飞书已配置时可以开启自动巡检');

    const baselineSummary = await patrol.tick();
    ok(
      patrolSent.length === 0 && baselineSummary.baseline === true && baselineSummary.counts.baseline >= 1,
      'S7.8 首次巡检只建立基线，不会把旧条件一次性推送'
    );

    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    const crossSummary = await patrol.tick();
    ok(
      patrolSent.length === 1 && crossSummary.counts.sent === 1 &&
        patrolSent[0].channel === 'feishu' && patrolSent[0].title === 'CampusMate · 预警提醒',
      'S7.8 条件从未命中变为命中时发送一条飞书预警'
    );

    patrolClock += 5 * 60 * 1000;
    await patrol.tick();
    ok(patrolSent.length === 1, 'S7.8 持续命中期间不重复发送');

    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await patrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    patrolClock += 5 * 60 * 1000;
    await patrol.tick();
    ok(patrolSent.length === 1, 'S7.8 冷却时间内即使再次穿越阈值也不发送');

    patrolClock += 26 * 60 * 1000;
    await patrol.tick();
    ok(patrolSent.length === 2, 'S7.8 冷却结束后再次穿越阈值可重新提醒');

    ok(
      localClock(new Date(2026, 4, 20, 7, 10)) === '07:10' &&
        localClock(new Date(2026, 4, 20, 23, 10)) === '23:10' &&
        SHARED_LIB.model.isSilentTime('23:00', '07:30', '23:10') === true &&
        SHARED_LIB.model.isSilentTime('23:00', '07:30', '12:10') === false &&
        SHARED_LIB.model.isSilentTime('07:00', '08:00', '07:10') === true &&
        SHARED_LIB.model.isSilentTime('07:00', '08:00', '12:10') === false,
      'S7.8.1 localClock 按本机本地时间输出 HH:MM，并支持跨零点静默判定'
    );

    patrolState.messenger.dnd = { start: '07:00', end: '08:00' };
    patrolClock = new Date(2026, 4, 20, 7, 10).getTime();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await patrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'high', summary: '' };
    const highSilent = await patrol.tick();
    ok(
      patrolSent.length === 3 && highSilent.counts.sent === 1 &&
        patrolSent[2].lines.join(' ').indexOf('【高优】') >= 0,
      'S7.8 高优预警在静默时段内仍立即发送并标注【高优】'
    );

    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await patrol.tick();
    patrolClock = new Date(2026, 4, 20, 7, 45).getTime();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    const dndPending = await patrol.tick();
    ok(
      patrolSent.length === 3 && dndPending.counts.deferred === 1 && patrol.status().pendingCount === 1,
      'S7.8 普通预警在静默时段内只记 pending，不发送'
    );

    patrolClock = new Date(2026, 4, 20, 8, 10).getTime();
    const dndAfter = await patrol.tick();
    ok(
      patrolSent.length === 4 && dndAfter.counts.sent === 1 && dndAfter.silent === false,
      'S7.8 离开静默时段后仍命中则发送 pending 预警'
    );

    patrolState.messenger.dnd = { start: '09:00', end: '10:00' };
    patrolClock = new Date(2026, 4, 20, 9, 10).getTime();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await patrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    await patrol.tick();
    patrolClock = new Date(2026, 4, 20, 10, 10).getTime();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await patrol.tick();
    ok(
      patrolSent.length === 4 && patrol.status().pendingCount === 0,
      'S7.8 静默期内已恢复未命中的 pending 会被丢弃，不补发'
    );

    patrolState.messenger.dnd = { start: '00:00', end: '00:00' };
    patrolClock = new Date(2026, 4, 20, 12, 0).getTime();
    const failPatrol = createAlertPatrol({
      cfg: patrolCfg, store: patrolStore, now: () => patrolClock,
      dataFile: path.join(patrolDir, 'alert-patrol-fail.json'), cooldownMs: 30 * 60 * 1000,
      send: () => Promise.resolve({ status: 502, data: { ok: false, error: '请求 https://hook.example.invalid/secret 失败 token=abc' } })
    });
    failPatrol.configure({ enabled: true });
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await failPatrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    const failSummary = await failPatrol.tick();
    const failStatus = failPatrol.status();
    const failRetry = await failPatrol.tick();
    ok(
      failSummary.ok === false && failStatus.lastSentAt === '' &&
        failStatus.lastErrorKind === 'network' &&
        failStatus.lastErrorMessage.indexOf('https://') < 0 &&
        failStatus.lastErrorMessage.indexOf('abc') < 0 &&
        failRetry.skipped === 'backoff',
      'S7.8 发送失败不写 lastSentAt，错误脱敏并按退避重试'
    );

    const patrolStatusJson = JSON.stringify(patrol.status());
    ok(
      patrolStatusJson.indexOf('hook.example.invalid') < 0 && patrolStatusJson.indexOf('hidden') < 0 &&
        patrolStatusJson.indexOf('secret') < 0 && patrolStatusJson.indexOf('webhook') < 0,
      'S7.8 巡检状态接口脱敏，不含 Webhook / secret'
    );

    const stateBeforeTick = JSON.stringify(patrolState);
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    const readOnlyTick = await patrol.tick();
    const stateAfterTick = JSON.stringify(patrolState);
    ok(
      stateBeforeTick === stateAfterTick && readOnlyTick.counts.sent === 1 &&
        !fs.existsSync(path.join(patrolDir, 'push-schedule.json')) &&
        patrolSent.every((item) => item.channel === 'feishu'),
      'S7.8 巡检只读 state，不写账本 / 调度文件，也不调用 QQ / 微信'
    );

    // 模拟服务重启：同一运行文件重建调度器应恢复去重状态。
    const restarted = createAlertPatrol({
      cfg: patrolCfg, store: patrolStore, send: patrolSendOk,
      now: () => patrolClock, dataFile: patrolFile, cooldownMs: 30 * 60 * 1000
    });
    const restartedStatus = restarted.status();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    await restarted.tick();
    ok(
      restartedStatus.enabled === true && restartedStatus.lastSentAt !== '' &&
        restartedStatus.rules.some((item) => item.id === 'r_s78_1' && item.lastSentAt !== '') &&
        patrolSent.length === 5,
      'S7.8 重启后读取 alert-patrol.json，恢复去重状态且不立刻重复推送'
    );

    const patrolDisabled = createAlertPatrol({ cfg: patrolCfg, store: patrolStore, send: patrolSendOk, now: () => patrolClock, dataFile: path.join(patrolDir, 'alert-patrol-off.json') });
    const disabledTick = await patrolDisabled.tick();
    ok(disabledTick.skipped === 'disabled', 'S7.8 自动巡检默认关闭，关闭时 tick 直接跳过');

    const statusA = JSON.parse((await request(serverA.port, 'GET', '/api/alerts/patrol')).text);
    const enableA = await request(serverA.port, 'PUT', '/api/alerts/patrol', { enabled: true });
    const deleteA = await request(serverA.port, 'DELETE', '/api/alerts/patrol');
    ok(
      statusA.ok === true && statusA.enabled === false && statusA.feishuConfigured === false &&
        enableA.status === 503 &&
        JSON.parse(enableA.text).error.indexOf('CAMPUSMATE_FEISHU_WEBHOOK') >= 0 &&
        deleteA.status === 405 && deleteA.headers.allow === 'GET, PUT',
      'S7.8 未配置飞书不能开启自动巡检，非 GET / PUT 方法返回 405'
    );

    await request(serverC.port, 'PUT', '/api/state', { state });
    const noConfirmRun = await request(serverC.port, 'POST', '/api/alerts/patrol/run-now', {});
    const patrolResetNoConfirm = await request(serverC.port, 'POST', '/api/alerts/patrol/reset-dedupe', {});
    const enableC = await request(serverC.port, 'PUT', '/api/alerts/patrol', { enabled: true });
    const runC = await request(serverC.port, 'POST', '/api/alerts/patrol/run-now', { confirm: true });
    const resetC = await request(serverC.port, 'POST', '/api/alerts/patrol/reset-dedupe', { confirm: true });
    const runCJson = JSON.parse(runC.text);
    const resetCJson = JSON.parse(resetC.text);
    ok(
      noConfirmRun.status === 400 && patrolResetNoConfirm.status === 400 &&
        enableC.status === 200 && JSON.parse(enableC.text).enabled === true &&
        runC.status === 200 && typeof runCJson.patrol === 'object' &&
        resetC.status === 200 && resetCJson.rules.length === 0,
      'S7.8 立即巡检与重置去重都要求 confirm:true，成功后可清空去重状态'
    );

    const putFreqC = await request(serverC.port, 'PUT', '/api/alerts/patrol', { intervalMinutes: 15, cooldownMinutes: 20, repeatWhileMatched: true });
    const putFreqBadC = await request(serverC.port, 'PUT', '/api/alerts/patrol', { intervalMinutes: 0 });
    const putRepeatBadC = await request(serverC.port, 'PUT', '/api/alerts/patrol', { repeatWhileMatched: 'yes' });
    const statusFreqC = JSON.parse((await request(serverC.port, 'GET', '/api/alerts/patrol')).text);
    ok(
      putFreqC.status === 200 && JSON.parse(putFreqC.text).intervalMinutes === 15 &&
        JSON.parse(putFreqC.text).cooldownMinutes === 20 &&
        JSON.parse(putFreqC.text).repeatWhileMatched === true &&
        putFreqBadC.status === 400 && JSON.parse(putFreqBadC.text).error.indexOf('1–1440') >= 0 &&
        putRepeatBadC.status === 400 &&
        statusFreqC.intervalMinutes === 15 && statusFreqC.cooldownMinutes === 20 &&
        statusFreqC.repeatWhileMatched === true,
      'S7.8.2 PUT 支持频率字段，非法值返回 400 且不覆盖已保存配置'
    );

    await request(serverC.port, 'PUT', '/api/state', { state: patrolState });
    await request(serverC.port, 'POST', '/api/alerts/patrol/reset-dedupe', { confirm: true });
    mock.mode = 'feishu-fail';
    const failRunC = await request(serverC.port, 'POST', '/api/alerts/patrol/run-now', { confirm: true });
    mock.mode = '';
    const failRunJson = JSON.parse(failRunC.text);
    const failStatusC = JSON.parse((await request(serverC.port, 'GET', '/api/alerts/patrol')).text);
    ok(
      failRunJson.ok === false && failStatusC.lastSentAt === '' &&
        failStatusC.lastErrorKind === 'config' &&
        failStatusC.lastErrorMessage.indexOf('飞书 Webhook 或签名配置无效') >= 0 &&
        failRunC.text.indexOf('example.invalid') < 0,
      'S7.8.1 立即巡检发送失败返回 ok:false 且不更新 lastSentAt，错误不含 Webhook'
    );

    /* ---------- S7.8.2 频率配置 / 19001 配置错误 / 手动绕过退避 ---------- */
    const freqFile = path.join(patrolDir, 'alert-patrol-freq.json');
    const freqPatrol = createAlertPatrol({ cfg: patrolCfg, store: patrolStore, send: patrolSendOk, now: () => patrolClock, dataFile: freqFile });
    const freqDefault = freqPatrol.status();
    const badFreqZero = freqPatrol.configure({ intervalMinutes: 0 });
    const badFreqFloat = freqPatrol.configure({ intervalMinutes: 1.5 });
    const badFreqString = freqPatrol.configure({ intervalMinutes: '5' });
    const badFreqBig = freqPatrol.configure({ cooldownMinutes: 1441 });
    const badFreqMulti = freqPatrol.configure({ intervalMinutes: 3, cooldownMinutes: -1 });
    ok(
      freqDefault.intervalMinutes === 5 && freqDefault.cooldownMinutes === 30 &&
        freqDefault.repeatWhileMatched === false &&
        badFreqZero.status === 400 && badFreqFloat.status === 400 &&
        badFreqString.status === 400 && badFreqBig.status === 400 &&
        badFreqMulti.status === 400 &&
        badFreqZero.data.error.indexOf('1–1440') >= 0 &&
        freqPatrol.status().intervalMinutes === 5 && freqPatrol.status().cooldownMinutes === 30,
      'S7.8.2 巡检频率默认 5/30，0 / 小数 / 字符串 / 超限均返回 400 且不部分保存'
    );

    const freqSaved = freqPatrol.configure({ intervalMinutes: 2, cooldownMinutes: 10 });
    const freqAfter = freqPatrol.status();
    const freqReload = createAlertPatrol({ cfg: patrolCfg, store: patrolStore, send: patrolSendOk, now: () => patrolClock, dataFile: freqFile }).status();
    ok(
      freqSaved.status === 200 && freqAfter.intervalMinutes === 2 && freqAfter.cooldownMinutes === 10 &&
        freqReload.intervalMinutes === 2 && freqReload.cooldownMinutes === 10,
      'S7.8.2 合法频率保存后立即生效并持久化到 alert-patrol.json'
    );

    const onlyEnabled = freqPatrol.configure({ enabled: false });
    ok(
      onlyEnabled.status === 200 && onlyEnabled.data.intervalMinutes === 2 && onlyEnabled.data.cooldownMinutes === 10,
      'S7.8.2 只传 enabled 的旧调用不会覆盖已保存的频率'
    );

    /* ---------- S7.8.3 持续命中按冷却重复提醒 ---------- */
    const badRepeat = freqPatrol.configure({ repeatWhileMatched: 'yes' });
    const repeatSaved = freqPatrol.configure({ repeatWhileMatched: true });
    const repeatReload = createAlertPatrol({ cfg: patrolCfg, store: patrolStore, send: patrolSendOk, now: () => patrolClock, dataFile: freqFile });
    ok(
      badRepeat.status === 400 && badRepeat.data.error.indexOf('布尔值') >= 0 &&
        repeatSaved.status === 200 && repeatSaved.data.repeatWhileMatched === true &&
        repeatReload.status().repeatWhileMatched === true &&
        repeatReload.status().intervalMinutes === 2,
      'S7.8.3 repeatWhileMatched 校验布尔值、持久化并在重启后恢复'
    );

    let repeatSends = 0;
    const repeatPatrol = createAlertPatrol({
      cfg: patrolCfg, store: patrolStore, now: () => patrolClock, cooldownMs: 60 * 1000,
      dataFile: path.join(patrolDir, 'alert-patrol-repeat.json'),
      send: () => { repeatSends += 1; return Promise.resolve({ status: 200, data: { ok: true } }); }
    });
    repeatPatrol.configure({ enabled: true, repeatWhileMatched: true });
    patrolClock = new Date(2026, 4, 22, 9, 0).getTime();
    patrolState.messenger.dnd = { start: '00:00', end: '00:00' };
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await repeatPatrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    await repeatPatrol.tick();
    patrolClock += 30 * 1000;
    await repeatPatrol.tick();
    ok(
      repeatSends === 1 && repeatPatrol.status().lastSentAt !== '',
      'S7.8.3 开启重复提醒后，未超过冷却仍不重复发送'
    );

    patrolClock += 40 * 1000;
    await repeatPatrol.tick();
    ok(repeatSends === 2, 'S7.8.3 开启重复提醒后，持续命中且超过冷却会再次发送');

    const noRepeatPatrol = createAlertPatrol({
      cfg: patrolCfg, store: patrolStore, now: () => patrolClock, cooldownMs: 60 * 1000,
      dataFile: path.join(patrolDir, 'alert-patrol-norepeat.json'),
      send: () => { repeatSends += 1; return Promise.resolve({ status: 200, data: { ok: true } }); }
    });
    noRepeatPatrol.configure({ enabled: true });
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await noRepeatPatrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    await noRepeatPatrol.tick();
    const sendsBeforeDefault = repeatSends;
    const defaultManual = await noRepeatPatrol.runNow();
    patrolClock += 5 * 60 * 1000;
    await noRepeatPatrol.tick();
    ok(
      repeatSends === sendsBeforeDefault && defaultManual.counts.sent === 0,
      'S7.8.3 默认关闭时持续命中超过冷却不重复发送，手动仍受成功冷却限制'
    );

    patrolState.messenger.dnd = { start: '10:00', end: '11:00' };
    patrolClock = new Date(2026, 4, 22, 10, 10).getTime();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await repeatPatrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    await repeatPatrol.tick();
    patrolClock += 30 * 1000;
    await repeatPatrol.tick();
    const dndPendingStatus = repeatPatrol.status();
    patrolClock += 40 * 1000;
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'high', summary: '' };
    const highRepeat = await repeatPatrol.tick();
    ok(
      dndPendingStatus.pendingCount === 1 && highRepeat.counts.sent === 1,
      'S7.8.3 普通预警静默期只记一个 pending 不重复堆积，高优仍立即发送'
    );

    /* ---------- S7.8.4 首次基线不被重复提醒绕过 ---------- */
    let baselineSends = 0;
    const baselineSend = () => { baselineSends += 1; return Promise.resolve({ status: 200, data: { ok: true } }); };
    const baselinePatrol = createAlertPatrol({
      cfg: patrolCfg, store: patrolStore, now: () => patrolClock, cooldownMs: 2 * 60000,
      dataFile: path.join(patrolDir, 'alert-patrol-baseline.json'), send: baselineSend
    });
    baselinePatrol.configure({ enabled: true, repeatWhileMatched: true });
    patrolClock = new Date(2026, 4, 23, 9, 0).getTime();
    patrolState.messenger.dnd = { start: '00:00', end: '00:00' };
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    const firstBaseline = await baselinePatrol.tick();
    ok(
      baselineSends === 0 && firstBaseline.baseline === true && firstBaseline.counts.sent === 0,
      'S7.8.4 repeatWhileMatched 开启时，首次命中也只建立基线不发送'
    );

    baselinePatrol.resetDedupe();
    const resetBaseline = await baselinePatrol.tick();
    ok(
      baselineSends === 0 && resetBaseline.baseline === true,
      'S7.8.4 resetDedupe 后第一次自动 tick 仍只建立基线'
    );

    patrolClock += 60 * 1000;
    await baselinePatrol.tick();
    ok(baselineSends === 0, 'S7.8.4 基线规则未达到冷却时间不重复发送');

    patrolClock += 60 * 1000;
    const afterBaselineCooldown = await baselinePatrol.tick();
    ok(
      baselineSends === 1 && afterBaselineCooldown.counts.sent === 1,
      'S7.8.4 基线规则达到冷却且持续命中后才会按冷却重复发送'
    );

    patrolClock += 3 * 60 * 1000;
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await baselinePatrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    await baselinePatrol.tick();
    ok(baselineSends === 2, 'S7.8.4 基线后先恢复 false 再穿越，仍按新事件发送');

    let manualBaselineSends = 0;
    const manualBaselinePatrol = createAlertPatrol({
      cfg: patrolCfg, store: patrolStore, now: () => patrolClock, cooldownMs: 5 * 60000,
      dataFile: path.join(patrolDir, 'alert-patrol-baseline-manual.json'),
      send: () => { manualBaselineSends += 1; return Promise.resolve({ status: 200, data: { ok: true } }); }
    });
    manualBaselinePatrol.configure({ enabled: true, repeatWhileMatched: true });
    patrolClock = new Date(2026, 4, 23, 11, 0).getTime();
    await manualBaselinePatrol.tick();
    const manualBaselineFirst = await manualBaselinePatrol.runNow();
    const manualBaselineSecond = await manualBaselinePatrol.runNow();
    ok(
      manualBaselineFirst.counts.sent === 1 && manualBaselineSecond.counts.sent === 0 &&
        manualBaselineSends === 1,
      'S7.8.4 基线规则可手动立即发送，但冷却内再次手动不发送'
    );

    const corruptFile = path.join(patrolDir, 'alert-patrol-corrupt.json');
    fs.writeFileSync(corruptFile, JSON.stringify({ enabled: true, intervalMinutes: 0, cooldownMinutes: 'abc' }), 'utf8');
    const corruptPatrol = createAlertPatrol({ cfg: patrolCfg, store: patrolStore, send: patrolSendOk, now: () => patrolClock, dataFile: corruptFile });
    const corruptStatus = corruptPatrol.status();
    ok(
      corruptStatus.intervalMinutes === 5 && corruptStatus.cooldownMinutes === 30 &&
        corruptStatus.lastErrorKind === 'config-fallback' &&
        corruptStatus.lastErrorMessage.indexOf('已回退默认') >= 0,
      'S7.8.2 非法持久化频率回退默认值并给出运行配置回退说明'
    );

    let flakyMode = 'fail';
    let flakySends = 0;
    const flakyPatrol = createAlertPatrol({
      cfg: patrolCfg, store: patrolStore, now: () => patrolClock,
      dataFile: path.join(patrolDir, 'alert-patrol-flaky.json'), cooldownMs: 10 * 60000,
      send: () => {
        flakySends += 1;
        if (flakyMode === 'fail') {
          return Promise.resolve({ status: 502, data: { ok: false, upstreamCode: 19001, error: 'token invalid https://hook.example.invalid/x' } });
        }
        return Promise.resolve({ status: 200, data: { ok: true } });
      }
    });
    flakyPatrol.configure({ enabled: true });
    patrolClock = new Date(2026, 4, 21, 9, 0).getTime();
    patrolState.messenger.dnd = { start: '00:00', end: '00:00' };
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 99999999, unit: 'cent', severity: 'normal', summary: '' };
    await flakyPatrol.tick();
    patrolState.messenger.rules[0].condition = { metric: 'month_spent', operator: 'gt', threshold: 100, unit: 'cent', severity: 'normal', summary: '' };
    const configFail = await flakyPatrol.tick();
    const configStatus = flakyPatrol.status();
    ok(
      flakySends === 1 && configFail.ok === false && configStatus.lastErrorKind === 'config' &&
        configStatus.lastErrorMessage.indexOf('飞书 Webhook 或签名配置无效') >= 0 &&
        configStatus.lastErrorMessage.indexOf('hook.example.invalid') < 0 &&
        configStatus.lastSentAt === '' && configStatus.nextRetryAt !== '',
      'S7.8.2 飞书 19001 归类为 config 且错误脱敏，不更新 lastSentAt'
    );

    patrolClock += 60 * 1000;
    const autoBackoff = await flakyPatrol.tick();
    const manualRetry = await flakyPatrol.runNow();
    ok(
      autoBackoff.skipped === 'backoff' && flakySends === 2 && manualRetry.manual === true && manualRetry.ok === false,
      'S7.8.2 失败退避只拦自动 tick，手动 run-now 可立即重试'
    );

    flakyMode = 'ok';
    patrolClock += 60 * 1000;
    const manualOk = await flakyPatrol.runNow();
    const manualCool = await flakyPatrol.runNow();
    ok(
      manualOk.counts.sent === 1 && flakySends === 3 && manualCool.counts.sent === 0 &&
        flakyPatrol.status().lastSentAt !== '',
      'S7.8.2 手动重试成功后可发送，但紧接着再次手点仍受 10 分钟冷却限制'
    );

    const health78 = JSON.parse((await request(serverA.port, 'GET', '/api/health')).text);
    ok(
      health78.endpoints.indexOf('GET /api/alerts/patrol') >= 0 &&
        health78.endpoints.indexOf('PUT /api/alerts/patrol') >= 0 &&
        health78.endpoints.indexOf('POST /api/alerts/patrol/run-now') >= 0 &&
        health78.endpoints.indexOf('POST /api/alerts/patrol/reset-dedupe') >= 0,
      'S7.8 健康检查路由清单包含自动巡检接口'
    );

    /* ---------- S8.1 本机集成配置中心 ---------- */
    const integrationGet = await request(serverE.port, 'GET', '/api/integrations/config');
    const integrationGetData = JSON.parse(integrationGet.text);
    ok(
      integrationGet.status === 200 && integrationGetData.ok === true &&
        integrationGetData.envFile === '.env' &&
        integrationGetData.groups && integrationGetData.groups.llm &&
        typeof integrationGetData.groups.llm.configured === 'boolean' &&
        !('apiKey' in integrationGetData.groups.llm),
      'S8.1 GET /api/integrations/config 返回脱敏分组状态且不含密钥字段'
    );

    ok(
      !Object.prototype.hasOwnProperty.call(integrationGetData.groups.llm, 'visionModel'),
      'S8.2 GET 集成配置 llm 快照不再返回 visionModel'
    );

    const fileBeforeVision = fs.readFileSync(integrationEnvFile, 'utf8');
    const visionRejected = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'llm', values: { visionModel: 'deepseek-vl' }
    });
    const fileAfterVision = fs.readFileSync(integrationEnvFile, 'utf8');
    ok(
      visionRejected.status === 400 &&
        JSON.parse(visionRejected.text).error.indexOf('不支持字段') >= 0 &&
        fileBeforeVision === fileAfterVision &&
        fileAfterVision.indexOf('CAMPUSMATE_VISION_MODEL') < 0,
      'S8.2 PUT llm.values.visionModel 按非白名单字段拒绝，返回 400 且不写 .env'
    );

    const llmSave = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'llm',
      values: {
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-live-secret-123',
        model: 'deepseek-chat'
      }
    });
    const llmSaveData = JSON.parse(llmSave.text);
    const envAfterLlm = fs.readFileSync(integrationEnvFile, 'utf8');
    ok(
      llmSave.status === 200 && llmSaveData.ok === true && llmSaveData.changed === true &&
        llmSaveData.restartRequired === true &&
        llmSaveData.message.indexOf('Ctrl+C') >= 0 &&
        envAfterLlm.indexOf('CAMPUSMATE_LLM_API_KEY=sk-live-secret-123') >= 0 &&
        envAfterLlm.indexOf('# 未知 key 与注释必须保留') >= 0 &&
        envAfterLlm.indexOf('CAMPUSMATE_UNKNOWN_FLAG=keep-me') >= 0,
      'S8.1 PUT 新增模型配置，保留注释与未知 key，并返回重启说明'
    );

    const integrationGetSecret = await request(serverE.port, 'GET', '/api/integrations/config');
    const integrationGetSecretData = JSON.parse(integrationGetSecret.text);
    ok(
      integrationGetSecret.text.indexOf('sk-live-secret-123') < 0 &&
        integrationGetSecretData.groups.llm.hasApiKey === true &&
        integrationGetSecretData.groups.llm.baseUrl === 'https://api.deepseek.com/v1' &&
        integrationGetSecretData.groups.llm.pendingRestart === true,
      'S8.1 GET 不泄露 API Key，只返回 hasApiKey、baseUrl 与需重启状态'
    );

    const retainSave = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'llm', values: { apiKey: '', model: 'deepseek-reasoner' }
    });
    const envAfterRetain = fs.readFileSync(integrationEnvFile, 'utf8');
    ok(
      retainSave.status === 200 &&
        envAfterRetain.indexOf('CAMPUSMATE_LLM_API_KEY=sk-live-secret-123') >= 0 &&
        envAfterRetain.indexOf('CAMPUSMATE_LLM_MODEL=deepseek-reasoner') >= 0,
      'S8.1 密钥留空保留原值，只更新非密钥字段'
    );

    const feishuSave = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'feishu',
      values: { webhook: 'https://open.feishu.cn/open-apis/bot/v2/hook/test-token', secret: 'feishu-sign-secret-xyz' }
    });
    const envAfterFeishu = fs.readFileSync(integrationEnvFile, 'utf8');
    const feishuClear = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'feishu', values: {}, clear: ['secret']
    });
    const envAfterClear = fs.readFileSync(integrationEnvFile, 'utf8');
    ok(
      feishuSave.status === 200 && feishuClear.status === 200 &&
        envAfterFeishu.indexOf('CAMPUSMATE_FEISHU_SECRET=feishu-sign-secret-xyz') >= 0 &&
        envAfterClear.indexOf('CAMPUSMATE_FEISHU_SECRET=') >= 0 &&
        envAfterClear.indexOf('feishu-sign-secret-xyz') < 0 &&
        envAfterClear.indexOf('CAMPUSMATE_FEISHU_WEBHOOK=https://open.feishu.cn/') >= 0,
      'S8.1 显式 clear 才清空密钥，Webhook 等未清除字段保持原值'
    );

    const fileBeforeInvalid = fs.readFileSync(integrationEnvFile, 'utf8');
    const conflictSave = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'llm', values: { apiKey: 'sk-new-value-456' }, clear: ['apiKey']
    });
    const conflictBody = JSON.parse(conflictSave.text);
    const fileAfterConflict = fs.readFileSync(integrationEnvFile, 'utf8');
    ok(
      conflictSave.status === 400 &&
        conflictBody.error.indexOf('同一字段不能同时填写新值并清除') >= 0 &&
        fileBeforeInvalid === fileAfterConflict,
      'S8.1.1 同一密钥字段同时传新值与 clear 返回 400 且文件不变'
    );

    const badHttp = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'llm', values: { baseUrl: 'http://example.com/v1' }
    });
    const badNewline = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'llm', values: { model: 'deepseek-chat\nCAMPUSMATE_PORT=9999' }
    });
    const badKey = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'llm', values: { port: '9999' }
    });
    const badHost = await request(serverE.port, 'PUT', '/api/integrations/config', {
      group: 'feishu', values: { webhook: 'https://evil.example.invalid/hook' }
    });
    const fileAfterInvalid = fs.readFileSync(integrationEnvFile, 'utf8');
    ok(
      badHttp.status === 400 && badNewline.status === 400 && badKey.status === 400 && badHost.status === 400 &&
        fileBeforeInvalid === fileAfterInvalid &&
        fileAfterInvalid.indexOf('CAMPUSMATE_PORT=9999') < 0,
      'S8.1 非法 URL / 换行注入 / 非白名单 key / 非官方飞书域名被拒绝且文件不变'
    );

    delete process.env.CAMPUSMATE_LLM_MODEL;
    parseEnvFile(integrationEnvFile);
    const parsedModel = process.env.CAMPUSMATE_LLM_MODEL;
    process.env.CAMPUSMATE_LLM_MODEL = '';
    ok(parsedModel === 'deepseek-reasoner', 'S8.1 写入值可被 parseEnvFile 重新读取');

    const integrationHandler = createHandler(serverE.cfg, null, null, null, null);
    const remoteCall = await new Promise((resolve) => {
      const req = { method: 'GET', url: '/api/integrations/config', headers: {}, socket: { remoteAddress: '10.9.8.7' } };
      const res = {
        statusCode: 0,
        writeHead(code) { this.statusCode = code; },
        end(body) { resolve({ status: this.statusCode, text: Buffer.isBuffer(body) ? body.toString('utf8') : String(body || '') }); }
      };
      integrationHandler(req, res);
    });
    const remoteBody = JSON.parse(remoteCall.text);
    ok(remoteCall.status === 403 && remoteBody.error.indexOf('回环') >= 0,
      'S8.1 集成配置接口拒绝非回环请求');

    const tokenBlocked = await request(serverB.port, 'GET', '/api/integrations/config');
    ok(tokenBlocked.status === 401, 'S8.1 集成配置接口经过 X-CampusMate-Token 中间件');

    fs.rmSync(patrolDir, { recursive: true, force: true });

  } finally {
    await serverA.close();
    await serverB.close();
    await serverC.close();
    await serverD.close();
    await serverE.close();
    fs.rmSync(dataDirA, { recursive: true, force: true });
    fs.rmSync(dataDirB, { recursive: true, force: true });
    fs.rmSync(dataDirC, { recursive: true, force: true });
    fs.rmSync(dataDirD, { recursive: true, force: true });
    fs.rmSync(dataDirE, { recursive: true, force: true });
    fs.rmSync(integrationDir, { recursive: true, force: true });
    schedulerDirs.forEach((dir) => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
  }

  console.log(`\n${passed} server assertions passed`);
}

main().catch((err) => {
  console.error('FAIL', err && err.message ? err.message : err);
  process.exit(1);
});
