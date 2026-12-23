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

const { start } = require('../server/index.js');
const notify = require('../server/notify.js');
const SERVER_SCHEMA_VERSION = require('../server/shared.js').load().schemaVersion;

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
    'CAMPUSMATE_LOCAL_TOKEN'
  ].forEach((key) => {
    process.env[key] = '';
  });

  const state = buildState();
  const dataDirA = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-a-'));
  const dataDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-b-'));
  const dataDirC = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-c-'));
  const serverA = await start({ port: 0, host: '127.0.0.1', dataDir: dataDirA, webhookEnabled: false, token: '', silent: true });
  const serverB = await start({ port: 0, host: '127.0.0.1', dataDir: dataDirB, webhookEnabled: true, token: 'demo-token', silent: true });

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
    ok(emptyRemote.schemaVersion === 6, 'S6.2 GET /api/state 返回外层 schemaVersion');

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
  } finally {
    await serverA.close();
    await serverB.close();
    await serverC.close();
    fs.rmSync(dataDirA, { recursive: true, force: true });
    fs.rmSync(dataDirB, { recursive: true, force: true });
    fs.rmSync(dataDirC, { recursive: true, force: true });
  }

  console.log(`\n${passed} server assertions passed`);
}

main().catch((err) => {
  console.error('FAIL', err && err.message ? err.message : err);
  process.exit(1);
});
