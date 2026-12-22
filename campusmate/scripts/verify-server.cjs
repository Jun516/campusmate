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
  const state = buildState();
  const dataDirA = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-a-'));
  const dataDirB = fs.mkdtempSync(path.join(os.tmpdir(), 'campusmate-server-b-'));
  const serverA = await start({ port: 0, host: '127.0.0.1', dataDir: dataDirA, webhookEnabled: false, token: '', silent: true });
  const serverB = await start({ port: 0, host: '127.0.0.1', dataDir: dataDirB, webhookEnabled: true, token: 'demo-token', silent: true });

  try {
    let res = await request(serverA.port, 'GET', '/api/health');
    const health = JSON.parse(res.text);
    ok(res.status === 200 && health.ok === true && health.experimental === true, '健康检查返回 200 并标记实验性');
    ok(health.webhook.enabled === false, 'Webhook 默认关闭');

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
  } finally {
    await serverA.close();
    await serverB.close();
    fs.rmSync(dataDirA, { recursive: true, force: true });
    fs.rmSync(dataDirB, { recursive: true, force: true });
  }

  console.log(`\n${passed} server assertions passed`);
}

main().catch((err) => {
  console.error('FAIL', err && err.message ? err.message : err);
  process.exit(1);
});
