#!/usr/bin/env node
/**
 * CampusMate 核心纯逻辑复验脚本（S2 + S3）。
 * 运行：node campusmate/scripts/verify-core.cjs
 * 零依赖：通过 Node vm 加载浏览器 IIFE 脚本，并提供最小 localStorage mock。
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const jsDir = path.join(__dirname, '..', 'js');
const store = new Map();
const window = {};

window.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key)
};
window.setTimeout = setTimeout;
window.clearTimeout = clearTimeout;
window.location = { protocol: 'http:', host: '127.0.0.1:4180' };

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

for (const file of ['seed.js', 'parser.js', 'model.js', 'render.js', 'storage.js', 'exporters.js', 'sync.js']) {
  vm.runInContext(fs.readFileSync(path.join(jsDir, file), 'utf8'), context, { filename: file });
}

const CM = window.CM;
let passed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
  console.log('PASS', message);
}

function freshState() {
  return CM.seed.buildScenario('saver');
}

// 金额与自然语言解析
assert(CM.parser.amountToCents('18.50').cents === 1850, '18.50 元解析为 1850 分');
assert(CM.parser.amountToCents('abc').ok === false, '非法金额被拒绝');

const nl = CM.parser.parseNl('食堂晚饭 18');
assert(nl.kind === 'expense' && nl.draft.amountCents === 1800, '自然语言晚饭 18 解析为支出');
assert(nl.draft.category === '餐饮', '食堂关键词归类为餐饮');
assert(CM.parser.parseNl('今天心情还不错').kind === 'unknown', '无金额文本不生成账单');
assert(CM.parser.parseNl('食堂 -18').kind === 'unknown', '负数金额不生成账单');

// 小票解析
const receipt = CM.parser.parseReceipt([
  '美式咖啡 9.9',
  '食堂晚饭 18.5',
  '合计 28.4'
].join('\n'));
assert(receipt.ok && receipt.items.length === 2, '小票识别两笔并跳过合计行');
assert(receipt.totalCents === 2840, '小票合计为 2840 分');
assert(receipt.skipped.length === 1, '合计行进入跳过列表');

// 写入校验与撤销
let state = freshState();
const beforeCount = state.finance.ledger.length;

const emptyNote = CM.model.addLedger(state, { note: '  ', amountCents: 100 });
assert(!emptyNote.ok && state.finance.ledger.length === beforeCount, '空事由不写入');

const fractionalCents = CM.model.addLedger(state, { note: '测试', amountCents: 18.5 });
assert(!fractionalCents.ok && state.finance.ledger.length === beforeCount, '非整数分不写入');

const added = CM.model.addLedger(state, { note: '食堂晚饭', amountCents: 2000, source: 'nl' });
assert(
  added.ok && added.entry.source === 'nl' && state.finance.ledger.length === beforeCount + 1,
  '合法 NL 账单写入且来源为 nl'
);

const undoAdd = CM.model.undo(state, {
  ops: [{ kind: 'ledger-remove', id: added.entry.id }]
});
assert(undoAdd.ok && state.finance.ledger.length === beforeCount, '撤销新增账单成功');

const removed = CM.model.removeLedger(state, state.finance.ledger[0].id);
assert(removed.ok && state.finance.ledger.length === beforeCount - 1, '删除账单成功');

const undoRemove = CM.model.undo(state, {
  ops: [{ kind: 'ledger-restore', entry: removed.entry, index: removed.index }]
});
assert(undoRemove.ok && state.finance.ledger.length === beforeCount, '按原位置恢复删除账单');

// 学习 XP 上限、撤销与跨日重置
state = freshState();
state.study.xpDay = CM.seed.todayISO(0);
state.study.xpToday = CM.seed.STUDY_XP_DAILY_CAP;
const xpBeforeCap = state.pet.xp;
const capped = CM.model.addStudy(state, 1);
assert(capped.ok && capped.xp === 0 && state.pet.xp === xpBeforeCap, '达到每日上限后只加时长不加 XP');

const undoStudy = CM.model.revertStudy(state, capped.hours, capped.xp);
assert(undoStudy.ok && state.study.studyHours >= 0, '学习撤销可回退时长与 XP');

state.study.xpDay = '2000-01-01';
state.study.xpToday = 30;
const crossDay = CM.model.addStudy(state, 1);
assert(crossDay.xp === 10 && state.study.xpToday === 10, '跨日后学习 XP 额度重置');

// 任务与子任务 XP 幂等
state = freshState();
const task = state.tasks.find((item) => item.xp > 0);
task.done = false;
task.xpGranted = false;

const xp0 = state.pet.xp;
const first = CM.model.setTaskDone(state, task.id, true);
const xp1 = state.pet.xp;
CM.model.setTaskDone(state, task.id, false);
const redo = CM.model.setTaskDone(state, task.id, true);

assert(first.xpAwarded === task.xp && xp1 === xp0 + task.xp, '首次完成任务发放 XP');
assert(state.pet.xp === xp1, '取消完成不扣回 XP');
assert(redo.xpAwarded === 0 && state.pet.xp === xp1, '重新完成不重复发放 XP');

const split1 = CM.model.addSubsteps(state, task.id, ['步骤A', '步骤B']);
const split2 = CM.model.addSubsteps(state, task.id, ['步骤A', '步骤B']);
assert(split1.added === 2 && split2.added === 0, '重复拆解不重复添加子任务');

const step = task.substeps[0];
step.done = false;
step.xpGranted = false;
const stepXp0 = state.pet.xp;
CM.model.setStepDone(state, task.id, step.id, true);
const stepXp1 = state.pet.xp;
CM.model.setStepDone(state, task.id, step.id, false);
const stepRedo = CM.model.setStepDone(state, task.id, step.id, true);

assert(stepXp1 === stepXp0 + step.xp, '子任务首次完成发放 XP');
assert(stepRedo.xpAwarded === 0 && state.pet.xp === stepXp1, '子任务 XP 同样只发一次');

// v1 -> v3 normalize
const migratedInput = freshState();
migratedInput.settings.skin = 'shiba';
migratedInput.settings.activeTab = 'quests';
migratedInput.schemaVersion = 1;
migratedInput.finance.ledger.forEach((item) => delete item.source);
delete migratedInput.study.xpDay;
delete migratedInput.study.xpToday;
delete migratedInput.preferences;
delete migratedInput.diary.nowNoteUpdatedAt;
delete migratedInput.finance.learnedRules;

const migrated = CM.storage.normalize(migratedInput);
assert(migrated.state.schemaVersion === 6, '旧存档迁移到 schema v6');
assert(
  migrated.state.settings.skin === 'shiba' && migrated.state.settings.activeTab === 'quests',
  '迁移保留皮肤和页签'
);
assert(
  migrated.state.finance.ledger.every((item) => item.source === 'seed'),
  '缺失 source 的旧账目补为 seed'
);
assert(
  typeof migrated.state.study.xpDay === 'string' && migrated.state.study.xpToday === 0,
  '缺失学习 XP 日字段时安全初始化'
);
assert(
  migrated.state.preferences.confirmOptionalWrites === true,
  '缺失确认偏好时回退默认开启'
);
assert(migrated.state.diary.nowNoteUpdatedAt === '', '缺失 NOW 更新时间时安全初始化');
assert(Array.isArray(migrated.state.finance.learnedRules), '缺失学习规则时按 v6 补空数组');
assert(migrated.issues.length > 0, '迁移问题被记录，页面可提示修复');

// ---------- S3：NOW 纸条 ----------
state = freshState();
const nowEmpty = CM.model.setNowNote(state, '   ');
assert(!nowEmpty.ok && state.diary.nowNote.length > 0, '空 NOW 纸条被拒绝且不落库');

const nowTooLong = CM.model.setNowNote(state, '字'.repeat(CM.seed.NOW_NOTE_MAX + 1));
assert(!nowTooLong.ok, '超过字数上限的 NOW 纸条被拒绝');

const nowBefore = state.diary.nowNote;
const nowWrite = CM.model.setNowNote(state, 'S3 验收：本周主线先刷完两套阅读真题');
assert(
  nowWrite.ok && state.diary.nowNote === 'S3 验收：本周主线先刷完两套阅读真题',
  '合法 NOW 纸条写入 state 并落库'
);
assert(typeof state.diary.nowNoteUpdatedAt === 'string' && state.diary.nowNoteUpdatedAt.length > 0, 'NOW 纸条记录最近更新时间');
assert(nowWrite.prev === nowBefore, 'NOW 纸条保留上一版内容用于撤销');

const nowUndo = CM.model.undo(state, {
  ops: [{ kind: 'now-note-revert', text: nowWrite.prev, prevUpdatedAt: nowWrite.prevUpdatedAt }]
});
assert(nowUndo.ok && state.diary.nowNote === nowBefore, '撤销 NOW 纸条回到上一版');

// ---------- S3：手动日记与派生摘要 ----------
state = freshState();
const ledgerCountBefore = state.finance.ledger.length;
const entriesBefore = state.diary.entries.length;
const spentBeforeDiary = CM.render.derive(state).spent;

const diaryEmpty = CM.model.addDiaryEntry(state, { text: '   ', mood: '稳' });
assert(!diaryEmpty.ok && state.diary.entries.length === entriesBefore, '空日记被拒绝且不写入');

const diaryAdd = CM.model.addDiaryEntry(state, { text: '手动日记：PV 同步题刷完', mood: '燃' });
assert(
  diaryAdd.ok && diaryAdd.entry.mood === '燃' && state.diary.entries[0].id === diaryAdd.entry.id,
  '手动日记写入后位于列表最前'
);

const diaryTooLong = CM.model.addDiaryEntry(state, { text: '字'.repeat(CM.seed.DIARY_TEXT_MAX + 1) });
assert(!diaryTooLong.ok, '超过字数上限的手动日记被拒绝');

const diaryDerived = CM.render.derive(state);
assert(
  diaryDerived.spent === spentBeforeDiary && state.finance.ledger.length === ledgerCountBefore,
  '写手动日记不影响账本与已花金额'
);
assert(
  diaryDerived.summary.date === CM.seed.todayISO(0) &&
    diaryDerived.summary.spendCents === spentBeforeDiary &&
    diaryDerived.summary.count === state.finance.ledger.filter((item) => item.date === CM.seed.todayISO(0)).length,
  '今日摘要支出由账本实时派生'
);
assert(
  diaryDerived.summary.manualCount ===
    state.diary.entries.filter((entry) => entry.date === CM.seed.todayISO(0)).length,
  '今日摘要统计手动日记条数'
);

const diaryRemoved = CM.model.removeDiaryEntry(state, diaryAdd.entry.id);
const diaryUndo = CM.model.undo(state, {
  ops: [{ kind: 'diary-restore', entry: diaryRemoved.entry, index: diaryRemoved.index }]
});
assert(
  diaryUndo.ok && state.diary.entries[0].id === diaryAdd.entry.id,
  '删除日记后撤销按原位置恢复'
);

// ---------- S3：长期规矩 ----------
state = freshState();
const rulesBefore = state.messenger.rules.length;
const ruleEmpty = CM.model.addRule(state, { text: '  ' });
assert(!ruleEmpty.ok && state.messenger.rules.length === rulesBefore, '空规矩被拒绝');

const ruleAdd = CM.model.addRule(state, { text: '每周日复盘本周支出' });
assert(
  ruleAdd.ok && ruleAdd.rule.enabled === true && state.messenger.rules.length === rulesBefore + 1,
  '新增规矩默认启用并写入'
);

const ruleDup = CM.model.addRule(state, { text: '每周日复盘本周支出' });
assert(!ruleDup.ok && state.messenger.rules.length === rulesBefore + 1, '重复规矩被拒绝');

const ruleOff = CM.model.setRuleEnabled(state, ruleAdd.rule.id, false);
assert(
  ruleOff.ok && ruleOff.prev === true && state.messenger.rules.find((rule) => rule.id === ruleAdd.rule.id).enabled === false,
  '规矩可停用并记录原状态'
);

const ruleOn = CM.model.setRuleEnabled(state, ruleAdd.rule.id, true);
assert(ruleOn.ok && state.messenger.rules.find((rule) => rule.id === ruleAdd.rule.id).enabled === true, '规矩可重新启用');

const ruleRemoved = CM.model.removeRule(state, ruleAdd.rule.id);
assert(ruleRemoved.ok && state.messenger.rules.length === rulesBefore, '规矩可删除');

const ruleUndo = CM.model.undo(state, {
  ops: [{ kind: 'rule-restore', rule: ruleRemoved.rule, index: ruleRemoved.index }]
});
assert(
  ruleUndo.ok && state.messenger.rules[ruleRemoved.index].id === ruleAdd.rule.id,
  '撤销删除后规矩按原位置恢复'
);

// ---------- S3：统一确认偏好 ----------
state = freshState();
assert(state.preferences.confirmOptionalWrites === true, '新存档默认开启非账务写入确认');

const prefOff = CM.model.setPreference(state, 'confirmOptionalWrites', false);
assert(prefOff.ok && state.preferences.confirmOptionalWrites === false, '统一确认偏好可关闭');
assert(!CM.model.setPreference(state, 'notExistPreference', true).ok, '未知偏好项被拒绝');

const prefKept = CM.storage.normalize(JSON.parse(JSON.stringify(state)));
assert(prefKept.state.preferences.confirmOptionalWrites === false, 'normalize 保留用户关闭的确认偏好');
assert(prefKept.state.schemaVersion === 6, 'normalize 输出 schema v6');

const v2State = freshState();
delete v2State.preferences;
v2State.schemaVersion = 2;
const v2Norm = CM.storage.normalize(v2State);
assert(
  v2Norm.state.preferences.confirmOptionalWrites === true && v2Norm.state.schemaVersion === 6,
  'v2 存档迁移时补默认确认偏好并升到 v6'
);

// ---------- S4：静默判定与早报落库 ----------
state = freshState();
assert(CM.model.isSilentTime('23:00', '07:30', '23:30'), '跨零点静默时段判定：23:30 属静默');
assert(CM.model.isSilentTime('23:00', '07:30', '06:00'), '跨零点静默时段判定：06:00 属静默');
assert(!CM.model.isSilentTime('23:00', '07:30', '12:00'), '跨零点静默时段判定：12:00 不静默');
assert(!CM.model.isSilentTime('09:00', '09:00', '09:00'), '起止相同视为不静默');
assert(!CM.model.isSilentTime('bad', '07:30', '12:00'), '非法时段格式不判静默');

state.messenger.briefing = { date: '', at: '', silent: false, channel: 'feishu' };
state.messenger.dnd = { start: '23:00', end: '07:30' };
const msgsBefore = state.chat.messages.length;
const brief1 = CM.model.addBriefing(state, { lines: ['余额充足', '本周学习 2h'], time: '23:30' });
assert(brief1.ok && brief1.silent === true, '静默时段生成的早报标记为静默');
assert(state.chat.messages.length === msgsBefore + 1, '早报追加到 chat.messages');
assert(state.chat.messages[state.chat.messages.length - 1].kind === 'briefing', '早报消息类型为 briefing');
assert(state.messenger.briefing.date === CM.seed.todayISO(0), '早报记录当天日期用于去重');

const brief2 = CM.model.addBriefing(state, { lines: ['余额充足'], time: '23:30' });
assert(!brief2.ok && state.chat.messages.length === msgsBefore + 1, '同日早报被去重，不重复落库');

const briefUndo = CM.model.undo(state, {
  ops: [{ kind: 'briefing-revert', id: brief1.message.id, prev: brief1.prev, trimmed: brief1.trimmed }]
});
assert(
  briefUndo.ok && state.chat.messages.length === msgsBefore && state.messenger.briefing.date === '',
  '撤销早报后消息与去重日期均回滚'
);

const briefNoon = CM.model.addBriefing(state, { lines: ['午后早报'], time: '12:00' });
assert(briefNoon.ok && briefNoon.silent === false, '非静默时段早报标记为可推送');

// ---------- S4：渠道切换 ----------
state = freshState();
const channelPrev = state.messenger.channel;
const channelSet = CM.model.setChannel(state, 'qq');
assert(channelSet.ok && channelSet.prev === channelPrev && state.messenger.channel === 'qq', '渠道切换写入并记录原渠道');
assert(!CM.model.setChannel(state, 'telegram').ok, '未知渠道被拒绝');
const channelSame = CM.model.setChannel(state, 'qq');
assert(channelSame.ok && channelSame.unchanged === true, '重复切换同一渠道视为未变化');
const channelUndo = CM.model.undo(state, { ops: [{ kind: 'channel-revert', channel: channelSet.prev }] });
assert(channelUndo.ok && state.messenger.channel === channelPrev, '撤销后渠道回到原值');

// ---------- S4：本地规则问答 ----------
const facts = {
  budget: '¥1,800.00',
  spent: '¥113.90',
  remaining: '¥1,686.10',
  hpPct: 94,
  hasSpend: true,
  topCategory: '餐饮',
  topCents: '¥35.00',
  topPct: '30.7%',
  urgentCount: 1,
  urgentName: '视频平台学生会员',
  urgentText: '¥15.00，2 天后扣款',
  nextSubName: '视频平台学生会员',
  nextSubText: '¥15.00，2 天后扣款',
  studyHours: '11.5h',
  weeklyGoal: '20h',
  xpToday: 0,
  xpCap: 30,
  tasksDone: 1,
  tasksTotal: 3,
  stepsDone: 1,
  stepsTotal: 2
};
const ansBalance = CM.parser.answerLocal('还剩多少钱？', facts);
assert(ansBalance.ok && ansBalance.reply.indexOf('¥1,686.10') >= 0, '问答：余额命中并带出剩余金额');
const ansCategory = CM.parser.answerLocal('哪项花得最多？', facts);
assert(ansCategory.ok && ansCategory.reply.indexOf('餐饮') >= 0, '问答：分类占比命中');
const ansSub = CM.parser.answerLocal('最近续费？', facts);
assert(ansSub.ok && ansSub.reply.indexOf('1 项') >= 0, '问答：续费命中');
const ansStudy = CM.parser.answerLocal('学习进度怎么样？', facts);
assert(ansStudy.ok && ansStudy.reply.indexOf('11.5h') >= 0, '问答：学习进度命中');
assert(!CM.parser.answerLocal('今天天气如何', facts).ok, '问答：未命中关键词时拒绝');

const chatState = freshState();
const chatBefore = chatState.chat.messages.length;
const chatExchange = CM.model.addChatExchange(chatState, {
  userText: '还剩多少钱？',
  botText: '本月还剩 ¥1,686.10。',
  time: '12:00'
});
assert(
  chatExchange.ok && chatState.chat.messages.length === chatBefore + 2,
  '一轮问答写入两条消息（用户 + 管家）'
);
const chatUndo = CM.model.undo(chatState, {
  ops: [{ kind: 'messages-remove', ids: chatExchange.messages.map((msg) => msg.id) }]
});
assert(chatUndo.ok && chatState.chat.messages.length === chatBefore, '撤销对话后两条消息都被移除');

// ---------- S4：订阅待确认账单 ----------
state = freshState();
state.finance.pending = [];
state.subscriptions[0].nextChargeDate = CM.seed.todayISO(-1);
const dueRes = CM.model.addDuePending(state);
assert(dueRes.ok && dueRes.added.length === 1, '到期订阅加入待确认列表');
const duePendingId = dueRes.added[0].id;
assert(!CM.model.addPendingCharge(state, state.subscriptions[0].id).ok, '同一订阅不重复进入待确认');

const ledgerBeforeConfirm = state.finance.ledger.length;
const pendingConfirmed = CM.model.confirmPending(state, duePendingId);
assert(
  pendingConfirmed.ok && pendingConfirmed.entry.source === 'subscription' &&
    state.finance.ledger.length === ledgerBeforeConfirm + 1 && state.finance.pending.length === 0,
  '确认待确认账单后写入账本且来源为订阅扣费'
);

const pendingUndoAll = CM.model.undo(state, {
  ops: [
    { kind: 'ledger-remove', id: pendingConfirmed.entry.id },
    { kind: 'pending-restore', pending: pendingConfirmed.pending, index: pendingConfirmed.index }
  ]
});
assert(
  pendingUndoAll.ok && state.finance.ledger.length === ledgerBeforeConfirm && state.finance.pending.length === 1,
  '撤销订阅入账同时回滚账本与待确认列表'
);

const dismissed = CM.model.dismissPending(state, duePendingId);
assert(dismissed.ok && state.finance.pending.length === 0, '待确认账单可忽略');
const dismissUndo = CM.model.undo(state, {
  ops: [{ kind: 'pending-restore', pending: dismissed.pending, index: dismissed.index }]
});
assert(dismissUndo.ok && state.finance.pending.length === 1, '忽略待确认账单可撤销恢复');

// ---------- S4：导入分流 / 导出 / 备份 / v3 → v4 ----------
const parseError = CM.storage.validateImport('{"finance": ');
assert(parseError.kind === 'parse-error' && !parseError.ok, '导入分流：JSON 解析失败单独识别');

const structureError = CM.storage.validateImport(JSON.stringify({
  finance: { monthlyBudgetCents: 1000 },
  tasks: []
}));
assert(
  structureError.kind === 'structure-incomplete' && !structureError.ok && structureError.missing.length > 0,
  '导入分流：字段结构不完整单独识别并列出缺失项'
);

const goodImport = CM.storage.validateImport(CM.storage.exportText(freshState()));
assert(
  goodImport.ok && goodImport.state.schemaVersion === 6 && goodImport.summary.ledger > 0,
  '合法 JSON 可导入并输出摘要'
);

const v3State = freshState();
delete v3State.finance.pending;
delete v3State.messenger.briefing;
v3State.schemaVersion = 3;
v3State.chat.messages.forEach((msg) => { delete msg.kind; delete msg.silent; });
const v3Norm = CM.storage.normalize(v3State);
assert(Array.isArray(v3Norm.state.finance.pending), 'v3 存档迁移补齐待确认账单数组');
assert(v3Norm.state.messenger.briefing.date === '', 'v3 存档迁移补齐早报去重结构');
assert(
  v3Norm.state.chat.messages.every((msg) => msg.kind === 'chat' && msg.silent === false),
  'v3 对话消息补齐 kind / silent 缺省值'
);
assert(v3Norm.issues.length > 0, 'v3 → v4 迁移问题被记录');

const scenarioSource = freshState();
scenarioSource.settings.scenario = 'boss';
const backupSaved = CM.storage.backupCurrent(scenarioSource, 'scenario-switch:saver');
assert(backupSaved.ok, '切换档位前备份写入成功');
const scenarioRestore = CM.storage.readScenarioBackup();
assert(
  scenarioRestore && scenarioRestore.state.settings.scenario === 'boss' && scenarioRestore.savedAt,
  '旧档位备份可读并可用于恢复'
);

const overwriteBackup = CM.storage.backupOverwrite(freshState(), 'verify-import');
assert(overwriteBackup.ok && CM.storage.getInfo().overwrite.savedAt, '导入覆盖前备份可写入并读取');

// ---------- S5：Markdown / SQLite / Webhook 导出 ----------
const exportState = freshState();
const md = CM.exporters.buildMarkdown(exportState);
assert(md.indexOf('# CampusMate 存档导出') === 0, 'Markdown 导出以标题开头');
assert(
  md.indexOf('## 2. 本月账本（' + exportState.finance.ledger.length + ' 笔）') >= 0,
  'Markdown 账本小节与账目数量一致'
);
assert(/¥\d[\d,]*\.\d{2}/.test(md), 'Markdown 金额统一两位小数');
assert(md.indexOf(exportState.finance.ledger[0].note) >= 0, 'Markdown 含账目明细事由');
assert(md.indexOf('## 10. 长期规矩') >= 0 && md.indexOf('## 8. 冒险日记') >= 0, 'Markdown 含日记与长期规矩小节');

const sqlDump = CM.exporters.buildSqlDump(exportState);
assert(sqlDump.indexOf('CREATE TABLE IF NOT EXISTS ledger') >= 0, 'SQL 脚本包含账本建表');
assert(sqlDump.indexOf('amount_cents INTEGER NOT NULL') >= 0, 'SQL 金额字段为整数分');
assert(
  (sqlDump.match(/INSERT INTO ledger/g) || []).length === exportState.finance.ledger.length,
  'SQL 账本 INSERT 数量与账目一致'
);
const stepTotal = exportState.tasks.reduce((sum, task) => sum + task.substeps.length, 0);
assert((sqlDump.match(/INSERT INTO task_steps/g) || []).length === stepTotal, 'SQL 子步骤 INSERT 数量一致');
assert(sqlDump.indexOf('INSERT INTO campusmate_meta') >= 0, 'SQL 含元信息写入（概览与档位）');

const quoteState = freshState();
CM.model.addLedger(quoteState, { note: "自检'引号", amountCents: 999, category: '餐饮' });
assert(CM.exporters.buildSqlDump(quoteState).indexOf("自检''引号") >= 0, 'SQL 单引号按 SQLite 规则转义');

const hook = CM.exporters.buildWebhookPayload(exportState);
assert(hook.experimental === true && hook.delivery === 'local-preview-only', 'Webhook 载荷标记实验性与本地预览');
assert(hook.summary.budgetCents === exportState.finance.monthlyBudgetCents, 'Webhook 摘要预算取整数分');
assert(Array.isArray(hook.digest) && hook.digest.length >= 2, 'Webhook 摘要包含多条本地派生简报');
assert(JSON.stringify(hook).indexOf('http') < 0, 'Webhook 载荷不含任何外部地址');

// ---------- S6：v4 → v6 迁移与学习规则默认值 ----------
const v4State = freshState();
delete v4State.finance.learnedRules;
delete v4State.preferences.confirmChatWrites;
v4State.schemaVersion = 4;
const v4Norm = CM.storage.normalize(v4State);
assert(Array.isArray(v4Norm.state.finance.learnedRules), 'v4 存档迁移补齐 finance.learnedRules 数组');
assert(v4Norm.state.finance.learnedRules.length === 0, '学习规则默认值为空数组');
assert(v4Norm.state.preferences.confirmChatWrites === true, 'v4 存档迁移补齐 confirmChatWrites 默认开启');
assert(v4Norm.state.schemaVersion === 6, 'v4 存档迁移到 schema v6');
assert(v4Norm.issues.some((issue) => issue.indexOf('学习规则') >= 0), 'v4 → v6 迁移问题被记录');
assert(v4Norm.issues.some((issue) => issue.indexOf('普通对话确认偏好') >= 0), 'v4 → v6 迁移补聊天偏好问题被记录');

const ruleShape = freshState();
const shaped = CM.model.addLearnedRule(ruleShape, { matchText: '瑞幸', category: '学习书本', matchType: 'merchant' });
assert(
  shaped.ok && shaped.rule.source === 'learned' && shaped.rule.enabled === true &&
    shaped.rule.usageCount === 0 && typeof shaped.rule.createdAt === 'string' && shaped.rule.id,
  '学习规则包含 id/matchText/category/source/enabled/createdAt/usageCount 完整字段'
);

// ---------- S6：学习规则优先于内置关键词 ----------
const learnedState = freshState();
const learnedRule = CM.model.addLearnedRule(learnedState, { matchText: '瑞幸', category: '学习书本', matchType: 'merchant' });
const nlLearned = CM.parser.parseNl('瑞幸生椰拿铁 9.9', { learnedRules: learnedState.finance.learnedRules });
assert(
  nlLearned.kind === 'expense' && nlLearned.draft.category === '学习书本' &&
    nlLearned.draft.learnedRuleId === learnedRule.rule.id,
  'parser 分类时优先命中启用的学习规则'
);
assert(nlLearned.draft.amountCents === 990 && Number.isInteger(nlLearned.draft.amountCents), '学习规则命中后金额仍为整数分');
assert(CM.parser.detectCategory('瑞幸生椰拿铁 9.9') === '饮品零食', '不带学习规则时仍按内置关键词归类');

const nlDefault = CM.parser.parseNl('食堂晚饭 18');
assert(nlDefault.draft.category === '餐饮' && nlDefault.draft.learnedRuleId === '', '未配置学习规则时行为不变');

// ---------- S6：停用 / 删除规则后回退 ----------
const learnedOff = CM.model.setLearnedRuleEnabled(learnedState, learnedRule.rule.id, false);
const nlOff = CM.parser.parseNl('瑞幸生椰拿铁 9.9', { learnedRules: learnedState.finance.learnedRules });
assert(learnedOff.ok && learnedOff.prev === true && nlOff.draft.category === '饮品零食', '停用学习规则后回退内置分类');
assert(nlOff.draft.learnedRuleId === '', '停用后不再返回学习规则 ID');

CM.model.setLearnedRuleEnabled(learnedState, learnedRule.rule.id, true);
const learnedRemoved = CM.model.removeLearnedRule(learnedState, learnedRule.rule.id);
const nlRemoved = CM.parser.parseNl('瑞幸生椰拿铁 9.9', { learnedRules: learnedState.finance.learnedRules });
assert(
  learnedRemoved.ok && learnedState.finance.learnedRules.length === 0 && nlRemoved.draft.category === '饮品零食',
  '删除学习规则后回退内置分类'
);

// ---------- S6：学习规则校验与去重 ----------
const guardState = freshState();
assert(!CM.model.addLearnedRule(guardState, { matchText: '18.50', category: '餐饮' }).ok, '纯金额关键词不生成学习规则');
assert(!CM.model.addLearnedRule(guardState, { matchText: 'A', category: '餐饮' }).ok, '过短关键词被拒绝');
assert(
  !CM.model.addLearnedRule(guardState, { matchText: '一二三四五六七八九十一二三', category: '餐饮' }).ok,
  '过长整句不生成学习规则'
);
assert(!CM.model.addLearnedRule(guardState, { matchText: '食堂', category: '不存在的分类' }).ok, '非法分类被拒绝');

const dupFirst = CM.model.addLearnedRule(guardState, { matchText: '瑞幸', category: '学习书本' });
const dupSame = CM.model.addLearnedRule(guardState, { matchText: '瑞幸', category: '学习书本' });
const dupMove = CM.model.addLearnedRule(guardState, { matchText: '瑞幸', category: '交通社交' });
assert(
  dupFirst.ok && dupSame.ok && dupSame.unchanged === true && guardState.finance.learnedRules.length === 1,
  '相同关键词与分类不重复新增'
);
assert(
  dupMove.ok && dupMove.updated === true && dupMove.prev.category === '学习书本' &&
    guardState.finance.learnedRules[0].category === '交通社交',
  '同一关键词修正分类时更新原有规则并保留上一版用于撤销'
);

const dupUndo = CM.model.undo(guardState, { ops: [{ kind: 'learned-rule-replace', rule: dupMove.prev }] });
assert(dupUndo.ok && guardState.finance.learnedRules[0].category === '学习书本', '撤销学习规则更新后回到原分类');

// ---------- S6：取消确认不学习 ----------
const cancelState = freshState();
assert(cancelState.finance.learnedRules.length === 0, '新存档默认没有学习规则');
const unchangedBuild = CM.model.buildLearnedRule({
  originalNote: '食堂晚饭',
  finalNote: '食堂晚饭',
  originalCategory: '餐饮',
  finalCategory: '餐饮'
});
const noKeywordBuild = CM.model.buildLearnedRule({
  originalNote: '',
  finalNote: '18.50',
  originalCategory: '餐饮',
  finalCategory: '交通社交'
});
const validBuild = CM.model.buildLearnedRule({
  originalNote: '瑞幸拿铁',
  finalNote: '瑞幸拿铁',
  originalCategory: '饮品零食',
  finalCategory: '学习书本'
});
assert(unchangedBuild.ok && unchangedBuild.rule === null, '未修改分类或事由时不产生学习草稿');
assert(noKeywordBuild.ok && noKeywordBuild.rule === null, '关键词只剩金额时不产生学习草稿');
assert(
  validBuild.ok && validBuild.rule && validBuild.rule.matchText === '瑞幸拿铁' &&
    validBuild.rule.category === '学习书本' && validBuild.rule.matchType === 'keyword',
  '修正分类时给出关键词学习草稿'
);
assert(cancelState.finance.learnedRules.length === 0, '取消确认（未调用学习入口）不会生成规则');

const renameBuild = CM.model.buildLearnedRule({
  originalNote: '瑞幸咖啡 9.9',
  finalNote: '瑞幸生椰拿铁',
  originalCategory: '饮品零食',
  finalCategory: '饮品零食'
});
assert(
  renameBuild.ok && renameBuild.rule && renameBuild.rule.matchType === 'merchant' &&
    renameBuild.rule.matchText === '瑞幸生椰拿铁',
  '仅修正商户时按 merchant 类型学习清洗后的关键词'
);

// ---------- S6：学习规则删除撤销与命中计数 ----------
const undoLearnState = freshState();
const undoRule = CM.model.addLearnedRule(undoLearnState, { matchText: '瑞幸拿铁', category: '学习书本' });
const undoRemoved = CM.model.removeLearnedRule(undoLearnState, undoRule.rule.id);
const undoRestored = CM.model.undo(undoLearnState, {
  ops: [{ kind: 'learned-rule-restore', rule: undoRemoved.rule, index: undoRemoved.index }]
});
assert(
  undoRestored.ok && undoLearnState.finance.learnedRules[0].id === undoRule.rule.id,
  '删除学习规则可撤销并按原位置恢复'
);
const usageBump = CM.model.bumpLearnedRuleUsage(undoLearnState, undoRule.rule.id, 1);
const usageUndo = CM.model.undo(undoLearnState, { ops: [{ kind: 'learned-rule-usage', id: undoRule.rule.id, delta: -1 }] });
assert(usageBump.ok && usageBump.usageCount === 1 && usageUndo.ok && undoLearnState.finance.learnedRules[0].usageCount === 0, '学习规则命中计数可随撤销回退');

// ---------- S6：OCR 草稿校验（整数分 / 日期 / 非法金额） ----------
const ocrDraft = CM.parser.parseOcrResult({
  merchant: '瑞幸咖啡',
  date: CM.seed.todayISO(0),
  totalYuan: '34.40',
  items: [
    { name: '生椰拿铁', amountYuan: '9.9' },
    { name: '打印真题', amount: '24.50' }
  ]
});
assert(
  ocrDraft.ok && ocrDraft.items.length === 2 && ocrDraft.items[0].amountCents === 990 &&
    ocrDraft.items[1].amountCents === 2450,
  'OCR 草稿把模型返回的元金额解析为整数分'
);
assert(ocrDraft.totalCents === 3440 && ocrDraft.merchant === '瑞幸咖啡', 'OCR 合计由条目整数分求和');
assert(!CM.parser.parseOcrResult({ items: [{ name: '乱码', amountYuan: 'abc' }] }).ok, 'OCR 金额非法时拒绝生成账目');
assert(!CM.parser.parseOcrResult({ items: [] }).ok, 'OCR 空条目时拒绝生成账目');
assert(!CM.parser.parseOcrResult(null).ok, 'OCR 非对象结果被拒绝');

const ocrBadDate = CM.parser.parseOcrResult({
  date: '2026-13-40',
  items: [{ name: '食堂晚饭', amountYuan: '15' }]
});
assert(
  ocrBadDate.ok && ocrBadDate.date === CM.seed.todayISO(0) && ocrBadDate.warnings.length > 0,
  'OCR 非法日期回退今日并给出警告'
);
const ocrMismatch = CM.parser.parseOcrResult({
  totalYuan: '99.00',
  items: [{ name: '食堂晚饭', amountYuan: '15' }]
});
assert(
  ocrMismatch.ok && ocrMismatch.totalCents === 1500 &&
    ocrMismatch.warnings.some((item) => item.indexOf('合计') >= 0),
  'OCR 合计与条目不一致时以条目为准并给出警告'
);

// ---------- S6：normalize 丢弃非法学习规则 ----------
const badRulesState = freshState();
badRulesState.finance.learnedRules = [
  { id: 'lr_bad', matchText: '9', category: '餐饮' },
  { id: 'lr_ok', matchText: '瑞幸', category: '学习书本', matchType: 'merchant' }
];
const badRulesNorm = CM.storage.normalize(badRulesState);
assert(
  badRulesNorm.state.finance.learnedRules.length === 1 &&
    badRulesNorm.state.finance.learnedRules[0].matchText === '瑞幸',
  'normalize 丢弃过短/非法学习规则'
);
assert(
  badRulesNorm.state.finance.learnedRules[0].enabled === true &&
    badRulesNorm.state.finance.learnedRules[0].source === 'learned' &&
    Number.isInteger(badRulesNorm.state.finance.learnedRules[0].usageCount),
  'normalize 为学习规则补齐默认字段'
);

// ---------- S6.1：普通对话确认偏好 v5 → v6 ----------
const v6Default = freshState();
assert(v6Default.preferences.confirmChatWrites === true, 'v6 默认开启普通对话写入前确认');
assert(CM.seed.SCHEMA_VERSION === 6 && CM.storage.SCHEMA_VERSION === 6, 'schemaVersion 升到 v6');

const v5State = freshState();
delete v5State.preferences.confirmChatWrites;
v5State.schemaVersion = 5;
const v5Norm = CM.storage.normalize(v5State);
assert(v5Norm.state.schemaVersion === 6, 'v5 存档迁移到 schema v6');
assert(v5Norm.state.preferences.confirmChatWrites === true, 'v5 缺 confirmChatWrites 时回退默认开启');
assert(v5Norm.state.preferences.confirmOptionalWrites === true, 'v5 → v6 迁移保留统一确认偏好');
assert(
  v5Norm.issues.some((issue) => issue.indexOf('普通对话确认偏好') >= 0),
  'v5 → v6 迁移问题被记录'
);

const badChatState = freshState();
badChatState.preferences.confirmChatWrites = 'yes';
const badChatNorm = CM.storage.normalize(badChatState);
assert(badChatNorm.state.preferences.confirmChatWrites === true, '非法聊天确认偏好回退为开启');

const keptChatOff = freshState();
keptChatOff.preferences.confirmChatWrites = false;
const keptChatNorm = CM.storage.normalize(keptChatOff);
assert(keptChatNorm.state.preferences.confirmChatWrites === false, '显式关闭的聊天确认偏好被保留');

const prefModel = freshState();
assert(CM.model.setPreference(prefModel, 'confirmChatWrites', false).ok, 'setPreference 支持 confirmChatWrites');
assert(prefModel.preferences.confirmChatWrites === false, '偏好更新写入 state');
assert(!CM.model.setPreference(prefModel, 'confirmChatWrites', 'no').ok, '聊天偏好只接受布尔值');
assert(!CM.model.setPreference(prefModel, 'confirmChatWrites2', true).ok, '未知偏好项仍被拒绝');

// ---------- S6.1：确认策略表 ----------
const policyDefault = freshState();
const chatNeedsDefault = CM.model.chatNeedsConfirm(policyDefault);
CM.model.setPreference(policyDefault, 'confirmChatWrites', false);
const chatNeedsOff = CM.model.chatNeedsConfirm(policyDefault);
const ledgerPolicyChatOff = CM.model.confirmPolicy(policyDefault, 'ledger');
const deletePolicyChatOff = CM.model.confirmPolicy(policyDefault, 'delete');
const importPolicyChatOff = CM.model.confirmPolicy(policyDefault, 'import');
const restorePolicyChatOff = CM.model.confirmPolicy(policyDefault, 'restore');
const subscriptionPolicyChatOff = CM.model.confirmPolicy(policyDefault, 'subscription');
const nowPolicyChatOff = CM.model.confirmPolicy(policyDefault, 'now');
assert(chatNeedsDefault === true && chatNeedsOff === false, '仅关闭聊天偏好后普通对话跳过确认');
assert(
  ledgerPolicyChatOff.mandatory === true && ledgerPolicyChatOff.skip === false &&
    deletePolicyChatOff.mandatory === true && deletePolicyChatOff.skip === false &&
    importPolicyChatOff.mandatory === true && restorePolicyChatOff.mandatory === true &&
    subscriptionPolicyChatOff.mandatory === true,
  '聊天偏好关闭后账务/删除/导入/恢复/订阅仍强制确认'
);
assert(nowPolicyChatOff.skip === false, '聊天偏好不影响 NOW 等其他非账务写入');

const policyGlobalOff = freshState();
CM.model.setPreference(policyGlobalOff, 'confirmOptionalWrites', false);
CM.model.setPreference(policyGlobalOff, 'confirmChatWrites', true);
assert(
  CM.model.confirmPolicy(policyGlobalOff, 'now').skip === true &&
    CM.model.confirmPolicy(policyGlobalOff, 'diary').skip === true &&
    CM.model.confirmPolicy(policyGlobalOff, 'rule').skip === true &&
    CM.model.confirmPolicy(policyGlobalOff, 'briefing').skip === true &&
    CM.model.chatNeedsConfirm(policyGlobalOff) === false,
  '统一确认偏好关闭时非账务写入与普通对话全部跳过确认'
);
assert(
  CM.model.confirmPolicy(policyGlobalOff, 'ledger').mandatory === true &&
    CM.model.confirmPolicy(policyGlobalOff, 'delete').mandatory === true,
  '统一确认偏好关闭也不降低账务与删除确认强度'
);

// ---------- S6.1：聊天直接写入仍可撤销 ----------
const chatSkipState = freshState();
CM.model.setPreference(chatSkipState, 'confirmChatWrites', false);
const chatSkipBefore = chatSkipState.chat.messages.length;
const chatWritten = CM.model.addChatExchange(chatSkipState, {
  userText: '还剩多少钱',
  botText: '本月还剩 ¥1,686.10'
});
const chatWrittenOk = chatWritten.ok && chatSkipState.chat.messages.length === chatSkipBefore + 2;
const chatSkipUndo = chatWrittenOk
  ? CM.model.undo(chatSkipState, {
      label: '自检',
      ops: [{ kind: 'messages-remove', ids: chatWritten.messages.map((msg) => msg.id) }]
    })
  : null;
assert(chatWrittenOk, '关闭聊天确认后可一次追加 user/bot 两条消息');
assert(chatSkipUndo && chatSkipUndo.ok && chatSkipState.chat.messages.length === chatSkipBefore, '直接写入的对话轮次可整体撤销');
assert(
  chatWritten.messages.every((msg) => typeof msg.text === 'string' && msg.text.length > 0),
  '聊天消息仍为合法结构'
);

// ---------- S6.2：冲突策略、失败分类、mock fetch 三场景 ----------
function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function remoteOf(state, updatedAt, schemaVersion) {
  const copy = cloneJson(state);
  copy.updatedAt = updatedAt;
  return { state: copy, updatedAt, schemaVersion };
}

function jsonResponse(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(payload))
  };
}

const s62Local = freshState();
s62Local.updatedAt = '2026-12-23T10:00:00.000Z';
s62Local.schemaVersion = CM.storage.SCHEMA_VERSION;

// 1. 远端旧时间戳：本地较新，不能自动用远端覆盖
const olderRemote = remoteOf(s62Local, '2026-12-23T09:00:00.000Z', CM.storage.SCHEMA_VERSION);
const olderChangedState = cloneJson(s62Local);
olderChangedState.finance.monthlyBudgetCents = s62Local.finance.monthlyBudgetCents + 9900;
const olderChangedRemote = remoteOf(olderChangedState, '2026-12-23T09:00:00.000Z', CM.storage.SCHEMA_VERSION);
const dLocalNewer = CM.sync.decideConflict(s62Local, olderChangedRemote);
assert(dLocalNewer.action === 'upload-local' && dLocalNewer.reason === 'local-newer', '本地较新：保留本地并上传（远端旧时间戳不回写）');
assert(dLocalNewer.needsBackup === false && dLocalNewer.migrateRemote === false, '本地较新时不备份也不迁移远端');
const dLocalNewerSame = CM.sync.decideConflict(s62Local, olderRemote);
assert(dLocalNewerSame.action === 'in-sync', '本地较新但内容一致：判定为已同步，不做无意义上传');

// 2. 远端较新且内容相同：直接载入，不需要备份
const sameRemote = remoteOf(s62Local, '2026-12-23T11:00:00.000Z', CM.storage.SCHEMA_VERSION);
const dRemoteSame = CM.sync.decideConflict(s62Local, sameRemote);
assert(dRemoteSame.action === 'load-remote' && dRemoteSame.sameContent === true && dRemoteSame.needsBackup === false, '远端较新且内容相同：载入远端且无需备份');

// 3. 远端较新且业务内容不同：载入前必须备份本地
const changedRemoteState = cloneJson(s62Local);
changedRemoteState.finance.monthlyBudgetCents = s62Local.finance.monthlyBudgetCents + 12300;
const changedRemote = remoteOf(changedRemoteState, '2026-12-23T12:00:00.000Z', CM.storage.SCHEMA_VERSION);
const dRemoteDiff = CM.sync.decideConflict(s62Local, changedRemote);
assert(dRemoteDiff.action === 'load-remote' && dRemoteDiff.sameContent === false && dRemoteDiff.needsBackup === true, '远端较新且内容不同：载入前备份本地存档');

// 4. 时间相同、schema 不同（远端 v5）：按同内容迁移
const oldSchemaRemote = remoteOf(s62Local, s62Local.updatedAt, 5);
const dMigrate = CM.sync.decideConflict(s62Local, oldSchemaRemote);
assert(dMigrate.action === 'load-remote' && dMigrate.migrateRemote === true && dMigrate.remoteSchemaVersion === 5, '时间相同 schema 不同：规范化远端且不丢字段');

// 5. 时间相同 schema 不同但内容不同：人工选择
const oldSchemaChanged = remoteOf(changedRemoteState, s62Local.updatedAt, 5);
const dSchemaConflict = CM.sync.decideConflict(s62Local, oldSchemaChanged);
assert(dSchemaConflict.action === 'ask-user' && dSchemaConflict.reason === 'schema-mismatch-content', 'schema 不同且内容不同：进入人工选择');

// 6. 时间非法：人工选择，不默认覆盖
const invalidLocal = cloneJson(s62Local);
invalidLocal.updatedAt = 'not-a-time';
const dInvalid = CM.sync.decideConflict(invalidLocal, olderRemote);
assert(dInvalid.action === 'ask-user' && dInvalid.reason === 'invalid-time', '时间非法：要求人工选择，不默认覆盖');

// 7. 存在待重试保存：不能判定为已同步
const dPending = CM.sync.decideConflict(s62Local, sameRemote, { hasPendingLocalWrites: true });
assert(dPending.action !== 'in-sync' && dPending.reason === 'pending-local-writes', '存在待同步写入时不能判定为已同步');

// 8. 时间相同、内容相同：已同步
const dInSync = CM.sync.decideConflict(s62Local, remoteOf(s62Local, s62Local.updatedAt, CM.storage.SCHEMA_VERSION));
assert(dInSync.action === 'in-sync' && dInSync.sameContent === true, '时间与内容一致：判定为已同步');

// 9. 错误分类：400 schema 不重试，5xx / 超时可重试
const cSchema = CM.sync.classifyError({ status: 400, message: 'schemaVersion 非法（支持 1–6）' });
const cServer = CM.sync.classifyError({ status: 503, message: 'backend busy' });
const cTimeout = CM.sync.classifyError({ name: 'AbortError', message: '请求超时' });
assert(cSchema.kind === 'schema' && cSchema.retryable === false, '400 schema 错误标记为不可重试');
assert(cServer.kind === 'retryable' && cServer.retryable === true, '5xx 错误标记为可重试');
assert(cTimeout.kind === 'retryable' && cTimeout.retryable === true, '超时错误标记为可重试');

// 10. 同步错误文案：重启指引只用于 schema / 旧后端，可重试错误不提示重启
function countOf(text, needle) {
  return String(text).split(needle).length - 1;
}
const retryView = CM.render.syncErrorView({
  lastFailureKind: 'retryable',
  lastError: '请求超时：本地后端无响应',
  nextRetryAt: '2026-12-23T12:00:05.000Z'
}, 'error');
const retryViewText = retryView ? retryView.title + retryView.reason + retryView.action : '';
assert(
  Boolean(retryView) && /自动重试/.test(retryView.action) && countOf(retryViewText, '重启') === 0,
  '可重试错误提示自动重试且不包含重启后端'
);
const exhaustedView = CM.render.syncErrorView({
  lastFailureKind: 'retryable',
  lastError: 'HTTP 503',
  nextRetryAt: ''
}, 'error');
assert(
  Boolean(exhaustedView) && /可立即重试/.test(exhaustedView.action) &&
    countOf(exhaustedView.title + exhaustedView.reason + exhaustedView.action, '重启') === 0,
  '重试耗尽的网络/5xx 错误不提示重启后端'
);
const schemaView = CM.render.syncErrorView({
  lastFailureKind: 'schema',
  lastError: '后端版本或存档校验失败：请在 campusmate 目录重启 node server/index.js；重启前不会用旧远端覆盖本地。',
  serverSchemaVersion: 6
}, 'schema-rejected');
const schemaViewText = schemaView ? schemaView.title + schemaView.reason + schemaView.action : '';
assert(
  Boolean(schemaView) && schemaView.needsRestart === true &&
    countOf(schemaViewText, '重启') === 1 &&
    countOf(schemaViewText, 'node server/index.js') === 1 &&
    schemaViewText.indexOf('重启前') < 0,
  'schema-rejected 只出现一次明确重启指引且不重复近义文案'
);
const oldBackendView = CM.render.syncErrorView({
  lastFailureKind: '',
  lastError: '',
  schemaMismatch: true,
  serverSchemaVersion: 5
}, 'saved');
const oldBackendText = oldBackendView ? oldBackendView.title + oldBackendView.reason + oldBackendView.action : '';
assert(
  Boolean(oldBackendView) && countOf(oldBackendText, '重启') === 1 &&
    countOf(oldBackendText, 'node server/index.js') === 1 && /schemaVersion=v5/.test(oldBackendText),
  '服务端 schema 过旧时只出现一次重启指引'
);
const authView = CM.render.syncErrorView({
  lastFailureKind: 'fatal',
  lastError: '本地后端要求令牌：请在浏览器 localStorage 写入 campusmate_trae_v1_local_token 后刷新'
}, 'error');
const authViewText = authView ? authView.title + authView.reason + authView.action : '';
assert(
  Boolean(authView) && /令牌/.test(authView.reason) && countOf(authViewText, '重启') === 0,
  '401/403 保留令牌/回环说明且不提示重启后端'
);

(async function runS62FetchScenarios() {
  // 场景 A：旧后端返回 schema 400 —— 不重试、状态为 schema-rejected、提示重启后端
  let schemaCalls = 0;
  window.fetch = () => {
    schemaCalls += 1;
    return Promise.resolve(jsonResponse(400, { ok: false, error: 'schemaVersion 非法（支持 1–6）' }));
  };
  CM.sync._configure({ available: true, retryDelays: [0, 0, 0], resetStatus: true });
  const schemaRes = await CM.sync.saveRemote(s62Local);
  const schemaInfo = CM.sync.getInfo();
  assert(schemaRes.ok === false && schemaRes.kind === 'schema', '旧后端 400：保存失败并归类为 schema 错误');
  assert(schemaCalls === 1 && schemaInfo.status === 'schema-rejected', '旧后端 400：只请求一次，不无限重试');
  assert(/重启 node server\/index\.js/.test(schemaInfo.lastError) && schemaInfo.pendingWrite === true, '旧后端 400：持续提示重启后端且保留待同步标记');

  // 场景 B：网络失败后有限重试成功 —— 清除错误与待同步标记
  let networkCalls = 0;
  window.fetch = () => {
    networkCalls += 1;
    if (networkCalls === 1) return Promise.reject(new Error('network down'));
    return Promise.resolve(jsonResponse(200, {
      ok: true,
      mode: 'sqlite',
      savedAt: '2026-12-23T12:00:00.000Z',
      versions: 2,
      schemaVersion: CM.storage.SCHEMA_VERSION
    }));
  };
  CM.sync._configure({ available: true, retryDelays: [0], resetStatus: true });
  const retryRes = await CM.sync.saveRemote(s62Local);
  const retryInfo = CM.sync.getInfo();
  assert(retryRes.ok === true && networkCalls === 2, '网络失败一次后自动重试成功');
  assert(retryInfo.status === 'saved' && retryInfo.pendingWrite === false && retryInfo.lastError === '', '重试成功后清除错误与待同步标记');
  assert(retryInfo.lastSavedAt === '2026-12-23T12:00:00.000Z', '重试成功后记录最近保存时间');

  // 场景 B2：5xx 重试耗尽 —— 保留待保存状态，标记为 error
  window.fetch = () => Promise.resolve(jsonResponse(503, { ok: false, error: 'backend busy' }));
  CM.sync._configure({ available: true, retryDelays: [0], resetStatus: true });
  const exhausted = await CM.sync.saveRemote(s62Local);
  const exhaustedInfo = CM.sync.getInfo();
  assert(exhausted.ok === false && exhausted.kind === 'retryable' && exhausted.retries === 1, '5xx 有限重试后仍失败并报告次数');
  assert(exhaustedInfo.status === 'error' && exhaustedInfo.pendingWrite === true, '重试耗尽后保留最新待保存状态');

  // 场景 C：防抖请求未发出就隐藏页面 —— keepalive 补存
  let keepaliveUsed = false;
  window.fetch = (url, init) => {
    keepaliveUsed = Boolean(init && init.keepalive);
    return Promise.resolve(jsonResponse(200, { ok: true, savedAt: '2026-12-23T12:30:00.000Z' }));
  };
  CM.sync._configure({ available: true, retryDelays: [0], resetStatus: true });
  CM.sync.queueSave(freshState(), null, null);
  assert(CM.sync.getInfo().pendingWrite === true, '入队后立即标记存在待同步内容');
  const flushed = CM.sync.flushBeforeUnload();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert(flushed === true && keepaliveUsed === true, 'pagehide 时使用 keepalive fetch 补存');
  assert(CM.sync.getInfo().pendingWrite === false, 'keepalive 成功后清除待同步标记');

  // ---------- S6.3：真实推送仅飞书 / QQ，旧 wecom 安全回退 ----------
  assert(
    CM.sync.normalizePushChannel('wecom') === 'feishu' &&
      CM.sync.normalizePushChannel('WECHAT') === 'feishu' &&
      CM.sync.normalizePushChannel('qq') === 'qq' &&
      CM.sync.normalizePushChannel('') === 'feishu',
    'S6.3 旧 wecom / 未知渠道归一化为飞书，QQ 保留'
  );

  window.localStorage.setItem('campusmate_demo_guard', 'keep-me');
  const ledgerBeforePush = s62Local.finance.ledger.length;
  window.localStorage.setItem(CM.sync.PUSH_CHANNEL_KEY, 'wecom');
  const fallbackChannel = CM.sync.readPushChannel();
  assert(fallbackChannel === 'feishu', 'S6.3 旧推送渠道 wecom 读取时回退飞书');
  assert(
    window.localStorage.getItem(CM.sync.PUSH_CHANNEL_KEY) === 'feishu' &&
      window.localStorage.getItem('campusmate_demo_guard') === 'keep-me' &&
      s62Local.finance.ledger.length === ledgerBeforePush,
    'S6.3 回退只改写推送渠道，不清空其他本地状态或账目'
  );

  window.localStorage.removeItem(CM.sync.PUSH_CHANNEL_KEY);
  window.localStorage.setItem('notifyChannel', 'wecom');
  assert(
    CM.sync.readPushChannel() === 'feishu' &&
      window.localStorage.getItem('notifyChannel') === 'feishu',
    'S6.3 兼容旧 notifyChannel 键并改写为 feishu'
  );
  window.localStorage.removeItem('notifyChannel');

  assert(
    CM.sync.setPushChannel('qq') === 'qq' && CM.sync.readPushChannel() === 'qq',
    'S6.3 QQ 选择可持久化并读取'
  );
  assert(
    CM.sync.setPushChannel('wecom') === 'feishu' && CM.sync.readPushChannel() === 'feishu',
    'S6.3 写入 wecom 同样被归一化为飞书'
  );
  window.localStorage.removeItem(CM.sync.PUSH_CHANNEL_KEY);
  window.localStorage.removeItem('campusmate_demo_guard');

  const qqMissingHint = CM.render.notifyHintText('qq', { available: true, capabilities: { feishu: true, qq: false } });
  assert(
    qqMissingHint.indexOf('CAMPUSMATE_QQ_APP_ID') >= 0 &&
      qqMissingHint.indexOf('CAMPUSMATE_QQ_APP_SECRET') >= 0 &&
      qqMissingHint.indexOf('CAMPUSMATE_QQ_GROUP_OPENID') >= 0 &&
      qqMissingHint.indexOf('未配置') >= 0,
    'S6.3 QQ 未配置时列出三项环境变量与配置步骤'
  );
  const qqReadyHint = CM.render.notifyHintText('qq', { available: true, capabilities: { feishu: true, qq: true } });
  assert(
    qqReadyHint.indexOf('频控') >= 0 && qqReadyHint.indexOf('额度') >= 0 &&
      qqReadyHint.indexOf('飞书') >= 0 && qqReadyHint.indexOf('手动单向') >= 0,
    'S6.3 QQ 已配置时诚实说明主动消息频控/额度限制'
  );
  const feishuMissingHint = CM.render.notifyHintText('feishu', { available: true, capabilities: { feishu: false, qq: true } });
  assert(
    feishuMissingHint.indexOf('CAMPUSMATE_FEISHU_WEBHOOK') >= 0 &&
      feishuMissingHint.indexOf('CAMPUSMATE_FEISHU_SECRET') >= 0,
    'S6.3 飞书未配置时提示 Webhook 与可选 Secret'
  );
  assert(
    CM.render.notifyHintText('feishu', { available: false, capabilities: {} }).indexOf('node server/index.js') >= 0,
    'S6.3 本地后端未连接时提示启动服务'
  );
  assert(
    CM.render.WECHAT_CARD_NOTE.indexOf("实验") >= 0 &&
      CM.render.WECHAT_CARD_NOTE.indexOf("仅在本机") >= 0 &&
      CM.render.WECHAT_CARD_NOTE.indexOf("企业微信") >= 0 &&
      CM.render.WECHAT_CARD_NOTE.indexOf("context_token") >= 0,
    'S6.4 微信网关卡片标注实验性、仅本机与非企业微信边界'
  );
  assert(
    CM.render.WECHAT_CARD_NOTE.indexOf("大模型") >= 0 &&
      CM.render.WECHAT_CARD_NOTE.indexOf("草稿") >= 0 &&
      CM.render.WECHAT_CARD_NOTE.indexOf("确认 编号") >= 0 &&
      CM.render.WECHAT_CARD_NOTE.indexOf("删除") >= 0 &&
      CM.render.WECHAT_CARD_NOTE.indexOf("回退本地帮助") >= 0,
    'S6.6 微信卡片说明受限模型只出草稿、禁止删除等写操作并会回退本地帮助'
  );
  assert(
    CM.seed.CHANNELS.qq === 'QQ' && CM.seed.CHANNELS.wechat === '微信' &&
      CM.seed.buildScenario('saver').messenger.channel === 'feishu',
    'S6.3 传令鸟演示渠道 qq/wechat 未被误删'
  );
  assert(
    CM.seed.SOURCES.wechat === '微信网关' &&
      CM.model.addLedger({ finance: { ledger: [] } }, { note: '微信测试', amountCents: 1800, source: 'wechat' }).entry.source === 'wechat',
    'S6.4 微信来源可在账本中识别且金额仍为整数分'
  );

  // ---------- S6.4：微信网关阶段文案、脱敏与提示 ----------
  assert(
    CM.render.wechatPhaseLabel('disabled') === '未启用' &&
      CM.render.wechatPhaseLabel('waiting-qr') === '等待扫码' &&
      CM.render.wechatPhaseLabel('scaned') === '已扫码' &&
      CM.render.wechatPhaseLabel('need-verify') === '需验证' &&
      CM.render.wechatPhaseLabel('confirmed') === '已确认' &&
      CM.render.wechatPhaseLabel('expired') === '已过期' &&
      CM.render.wechatPhaseLabel('polling') === '长轮询中' &&
      CM.render.wechatPhaseLabel('session-expired') === '会话失效' &&
      CM.render.wechatPhaseLabel('network-error') === '网络错误',
    'S6.4 微信网关覆盖未启用/等待/扫码/验证/确认/过期/轮询/失效/网络错误文案'
  );
  assert(
    CM.render.wechatHintText({ available: false }).indexOf('本地后端未连接') >= 0 &&
      CM.render.wechatHintText({ available: true, enabled: false }).indexOf('CAMPUSMATE_WECHAT_ILINK_ENABLED') >= 0 &&
      CM.render.wechatHintText({ available: true, enabled: true, configured: false }).indexOf('扫码登录') >= 0 &&
      CM.render.wechatHintText({ available: true, enabled: true, configured: true, phase: 'session-expired' }).indexOf('会话已失效') >= 0,
    'S6.4 微信网关提示覆盖未连接/未启用/未登录/会话失效'
  );

  const wechatUi0 = CM.sync.getWechatUi();
  const forbiddenWechatKeys = ['botToken', 'contextToken', 'userId', 'ilinkBotId', 'accessToken', 'qrcode'];
  assert(
    typeof wechatUi0.phase === 'string' && Array.isArray(wechatUi0.sessions) &&
      forbiddenWechatKeys.every((key) => !Object.prototype.hasOwnProperty.call(wechatUi0, key)),
    'S6.4 微信网关展示状态不含 botToken / context_token / 原始用户 ID'
  );
  assert(
    CM.render.wechatSessionLabel({ displayId: '微信用户 · abc123' }) === '微信用户 · abc123' &&
      CM.render.wechatSessionLabel({ userId: 'raw-user-id-123456' }) === '微信用户',
    'S6.4 微信会话只展示脱敏标识'
  );
  CM.sync.setWechatNotice('测试提示', 'ok');
  assert(
    CM.sync.getWechatUi().notice === '测试提示' && CM.sync.getWechatUi().noticeTone === 'ok',
    'S6.4 微信网关提示只保存在内存展示状态'
  );
  const emptyUnpair = await CM.sync.wechatUnpair('');
  assert(
    emptyUnpair.ok === false && emptyUnpair.error.indexOf('缺少微信会话') >= 0,
    'S6.4 缺少会话 ID 时解绑被拒绝且不发起请求'
  );

  // ---------- S6.5：revision 乐观锁 / 409 冲突 / 补存备份 ----------
  assert(
    CM.sync.classifyError({ status: 409, message: '服务端存档已被更新' }).kind === 'conflict' &&
      CM.sync.classifyError({ status: 409 }).retryable === false,
    'S6.5 409 归类为冲突且不自动重试'
  );
  const lockInfo0 = CM.sync.getInfo();
  assert(
    typeof CM.sync.refreshRemote === 'function' && typeof CM.sync.forceOverwrite === 'function' &&
      typeof CM.sync.acceptRemote === 'function' && typeof CM.sync.getConflict === 'function' &&
      lockInfo0.conflict === null && typeof lockInfo0.revisionKnown === 'boolean' &&
      typeof CM.sync.UNFLUSHED_KEY === 'string',
    'S6.5 暴露冲突决策 API 且初始无冲突'
  );

  const remoteConflictState = cloneJson(s62Local);
  remoteConflictState.finance.monthlyBudgetCents += 800;
  remoteConflictState.updatedAt = '2026-12-23T12:10:00.000Z';
  let conflictCalls = 0;
  let lastSaveBody = null;
  window.fetch = (url, init) => {
    conflictCalls += 1;
    lastSaveBody = JSON.parse(init.body);
    return Promise.resolve(jsonResponse(409, {
      ok: false,
      conflict: true,
      reason: 'stale-revision',
      revision: 5,
      updatedAt: '2026-12-23T12:10:00.000Z',
      state: remoteConflictState,
      error: '服务端存档已被更新'
    }));
  };
  CM.sync._configure({
    available: true,
    retryDelays: [0, 0, 0],
    resetStatus: true,
    revisionKnown: true,
    remoteRevision: 4
  });
  const conflictRes = await CM.sync.saveRemote(s62Local);
  const conflictInfoNow = CM.sync.getInfo();
  assert(
    conflictRes.ok === false && conflictRes.conflict === true && conflictCalls === 1,
    'S6.5 旧 revision 保存收到 409 后立即停止，不自动重试'
  );
  assert(
    Boolean(lastSaveBody) && lastSaveBody.baseRevision === 4,
    'S6.5 保存请求携带最近一次服务端 revision'
  );
  assert(
    conflictInfoNow.status === 'conflict' && conflictInfoNow.pendingWrite === true &&
      conflictInfoNow.conflict && conflictInfoNow.conflict.revision === 5 &&
      conflictInfoNow.conflict.state.finance.ledger.length === remoteConflictState.finance.ledger.length,
    'S6.5 409 记录服务端状态与 revision，并保留待保存标记'
  );

  const callsBeforeBlocked = conflictCalls;
  CM.sync.queueSave(freshState(), null, null);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert(
    conflictCalls === callsBeforeBlocked,
    'S6.5 冲突未解决时定时保存不会 PUT 旧状态'
  );

  window.fetch = () => Promise.reject(new Error('network down'));
  CM.sync._configure({
    available: true,
    retryDelays: [],
    resetStatus: true,
    revisionKnown: true,
    remoteRevision: 5
  });
  const failedSave = await CM.sync.saveRemote(s62Local);
  assert(
    failedSave.ok === false && CM.sync.getInfo().pendingWrite === true,
    'S6.5 网络失败时保留待同步状态（为冲突决策做准备）'
  );
  window.fetch = () => Promise.resolve(jsonResponse(200, {
    ok: true,
    hasState: true,
    revision: 5,
    updatedAt: '2026-12-23T12:10:00.000Z',
    schemaVersion: CM.storage.SCHEMA_VERSION,
    state: remoteConflictState
  }));
  const diverged = await CM.sync.refreshRemote(s62Local);
  assert(
    diverged.ok === true && diverged.action === 'diverged' && diverged.diverge === true,
    'S6.5 有未提交写入且远端不同：进入冲突决策而不是覆盖'
  );

  let forceBody = null;
  window.fetch = (url, init) => {
    forceBody = JSON.parse(init.body);
    return Promise.resolve(jsonResponse(200, {
      ok: true,
      revision: 6,
      savedAt: '2026-12-23T12:20:00.000Z',
      versions: 3,
      schemaVersion: CM.storage.SCHEMA_VERSION
    }));
  };
  CM.sync._configure({ available: true, resetStatus: true, revisionKnown: true, remoteRevision: 5 });
  const forcedRes = await CM.sync.forceOverwrite(s62Local);
  assert(
    forcedRes.ok === true && Boolean(forceBody) && forceBody.force === true && forceBody.baseRevision === 5,
    'S6.5 显式强制覆盖基于最新 revision 并带 force 标记'
  );
  assert(
    CM.sync.getInfo().remoteRevision === 6 && CM.sync.getInfo().conflict === null,
    'S6.5 强制覆盖成功后采用服务端新 revision 并清除冲突'
  );

  window.fetch = () => Promise.resolve(jsonResponse(409, {
    ok: false,
    conflict: true,
    reason: 'stale-revision',
    revision: 9,
    updatedAt: '2026-12-23T12:30:00.000Z',
    state: remoteConflictState,
    error: '服务端存档已被更新'
  }));
  CM.sync._configure({ available: true, resetStatus: true, revisionKnown: true, remoteRevision: 8 });
  CM.sync.queueSave(freshState(), null, null);
  const flushedConflict = CM.sync.flushBeforeUnload();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert(
    flushedConflict === true && CM.sync.getInfo().pendingWrite === true &&
      CM.sync.getInfo().status === 'conflict',
    'S6.5 keepalive 补存收到 409 时不会假装保存成功'
  );
  const unflushedSnapshot = CM.sync.readUnflushedSnapshot();
  assert(
    Boolean(unflushedSnapshot) && Boolean(unflushedSnapshot.state) &&
      unflushedSnapshot.state.schemaVersion === CM.storage.SCHEMA_VERSION,
    'S6.5 补存失败时把未保存本地快照留在 localStorage'
  );
  const accepted = CM.sync.acceptRemote();
  assert(
    Boolean(accepted) && accepted.revision === 8 && CM.sync.getInfo().conflict === null &&
      CM.sync.getInfo().pendingWrite === false,
    'S6.5 接受服务端版本后清除冲突与待同步标记'
  );
  window.localStorage.removeItem(CM.sync.UNFLUSHED_KEY);

  // S7.1：简报纯函数与飞书定时推送卡片文案 / 前端接口
  // S7.5 起启用规矩会追加到简报末尾，这里用「无启用规矩」的状态验证原始 5 行不变。
  const briefBaseState = freshState();
  briefBaseState.messenger.rules.forEach(function (rule) { rule.enabled = false; });
  const briefSample = CM.render.briefLines(briefBaseState);
  const briefJoined = briefSample.join('|');
  assert(
    Array.isArray(briefSample) && briefSample.length === 5 &&
      briefJoined.indexOf('本月生活费剩余') >= 0 &&
      briefJoined.indexOf('今日支出') >= 0 &&
      briefJoined.indexOf('任务完成') >= 0 &&
      briefJoined.indexOf('本周学习') >= 0 &&
      /(3 天内暂无订阅扣费|临期扣费)/.test(briefJoined),
    'S7.1 简报纯函数按预算 / 今日支出 / 临期订阅 / 任务 / 学习输出 5 行'
  );
  const briefState = freshState();
  const briefSpendBefore = CM.render.derive(briefState).summary.spendCents;
  briefState.finance.ledger.push({
    id: 'l_s71_today', note: 'S7.1 简报测试', amountCents: 1234, category: '餐饮',
    date: CM.seed.todayISO(0), source: 'manual'
  });
  const briefSummary = CM.render.derive(briefState).summary;
  const briefAfter = CM.render.briefLines(briefState);
  assert(
    briefAfter[1] === '今日支出 ' + CM.render.money(briefSummary.spendCents) + ' · ' + briefSummary.count + ' 笔' &&
      briefSummary.spendCents === briefSpendBefore + 1234,
    'S7.1 简报今日支出与 derive 统计口径一致（整数分）'
  );
  const scheduleOfflineHint = CM.render.scheduleHintText({ available: false });
  const scheduleNoFeishuHint = CM.render.scheduleHintText({ available: true, feishuConfigured: false });
  assert(
    scheduleOfflineHint.indexOf('node server/index.js') >= 0 &&
      scheduleOfflineHint.indexOf('本机 Node 后端执行') >= 0 &&
      scheduleOfflineHint.indexOf('不会发送') >= 0 &&
      scheduleOfflineHint.indexOf('不会自动补发') >= 0 &&
      scheduleOfflineHint.indexOf('cron') >= 0,
    'S7.1 定时卡片说明本机调度、不补发且不等于任意 cron'
  );
  assert(
    scheduleNoFeishuHint.indexOf('CAMPUSMATE_FEISHU_WEBHOOK') >= 0 &&
      CM.render.scheduleStatusText({ available: true, loaded: true, enabled: false }) === '已关闭' &&
      CM.render.scheduleStatusText({ available: true, loaded: true, enabled: true, feishuConfigured: false }) === '飞书未配置' &&
      CM.render.scheduleStatusText({ available: true, loaded: true, enabled: true, feishuConfigured: true, time: '08:30' })
        .indexOf('每天 08:30') >= 0,
    'S7.1 定时状态文案区分关闭 / 飞书未配置 / 已开启'
  );
  assert(
    typeof CM.sync.getNotifySchedule === 'function' &&
      typeof CM.sync.saveNotifySchedule === 'function' &&
      typeof CM.sync.runNotifySchedule === 'function' &&
      typeof CM.sync.getNotifyScheduleUi === 'function',
    'S7.1 同步层提供定时推送读取 / 保存 / 立即发送接口'
  );
  const scheduleUiShape = CM.sync.getNotifyScheduleUi();
  assert(
    typeof scheduleUiShape.enabled === 'boolean' && typeof scheduleUiShape.time === 'string' &&
      typeof scheduleUiShape.feishuConfigured === 'boolean' &&
      Object.prototype.hasOwnProperty.call(scheduleUiShape, 'nextRunAt') &&
      !/webhook|secret|authorization|bearer/i.test(JSON.stringify(scheduleUiShape)),
    'S7.1 定时推送前端状态只含布尔 / 时间，不含 Webhook 或密钥'
  );
  window.fetch = () => Promise.resolve(jsonResponse(400, {
    ok: false,
    enabled: false,
    feishuConfigured: false,
    error: '飞书未配置：请先在 campusmate/.env 填写 CAMPUSMATE_FEISHU_WEBHOOK'
  }));
  CM.sync._configure({ available: true, resetStatus: true });
  const scheduleSaveFail = await CM.sync.saveNotifySchedule(true, '08:30');
  assert(
    scheduleSaveFail.ok === false && scheduleSaveFail.status === 400 &&
      CM.sync.getNotifyScheduleUi().feishuConfigured === false,
    'S7.1 飞书未配置时保存被拒绝且不进入开启态'
  );
  window.fetch = () => Promise.resolve(jsonResponse(503, { ok: false, error: '飞书 Webhook 未配置' }));
  const scheduleRunFail = await CM.sync.runNotifySchedule();
  assert(
    scheduleRunFail.ok === false && scheduleRunFail.status === 503,
    'S7.1 未配置飞书时立即发送返回 503 并由前端展示错误'
  );

  /* ---------- S7.2 本月统计口径 / 订阅 / 任务与子步骤 / 长列表 ---------- */

  const monthState = freshState();
  const todayKey = CM.seed.todayISO(0);
  const monthKey = todayKey.slice(0, 7);
  const lastMonthEntry = {
    id: 'l_s72_prev',
    note: 'S7.2 上月聚餐',
    amountCents: 5000,
    category: '交通社交',
    date: CM.seed.todayISO(-40),
    source: 'manual'
  };
  assert(lastMonthEntry.date.slice(0, 7) < monthKey, 'S7.2 测试数据的上月日期确实落在更早月份');
  monthState.finance.ledger.push(lastMonthEntry);

  const monthD = CM.render.derive(monthState);
  const monthItems = monthState.finance.ledger.filter((item) => item.date.slice(0, 7) === monthKey);
  const monthSpent = monthItems.reduce((sum, item) => sum + item.amountCents, 0);
  const allSpent = monthState.finance.ledger.reduce((sum, item) => sum + item.amountCents, 0);
  assert(
    monthD.monthKey === monthKey && monthD.monthCount === monthItems.length &&
      monthD.spent === monthSpent && monthD.spent !== allSpent &&
      monthD.remaining === monthD.budget - monthSpent,
    'S7.2 上月账目不计入本月 spent / monthCount / HP 剩余'
  );
  const transportCat = monthD.categories.find((cat) => cat.name === '交通社交');
  const transportThisMonth = monthItems
    .filter((item) => item.category === '交通社交')
    .reduce((sum, item) => sum + item.amountCents, 0);
  const catSum = monthD.categories.reduce((sum, cat) => sum + cat.cents, 0);
  assert(
    transportCat.cents === transportThisMonth && catSum === monthSpent,
    'S7.2 分类金额与占比只统计本月账目'
  );
  const todayItems = monthState.finance.ledger.filter((item) => item.date === todayKey);
  const todaySpend = todayItems.reduce((sum, item) => sum + item.amountCents, 0);
  assert(
    monthD.summary.spendCents === todaySpend && monthD.summary.count === todayItems.length &&
      monthD.summary.date === todayKey,
    'S7.2 今日支出与笔数仍按今日口径，未被本月筛选影响'
  );

  let subState = freshState();
  const subCountBefore = subState.subscriptions.length;
  assert(
    CM.model.addSubscription(subState, {
      name: '  ', costCents: 1000, nextChargeDate: todayKey, cycle: 'month'
    }).ok === false,
    'S7.2 订阅空名称被拒绝'
  );
  assert(
    CM.model.addSubscription(subState, {
      name: '测试', costCents: 0, nextChargeDate: todayKey, cycle: 'month'
    }).ok === false &&
      CM.model.addSubscription(subState, {
        name: '测试', costCents: 12.5, nextChargeDate: todayKey, cycle: 'month'
      }).ok === false,
    'S7.2 订阅金额必须为正整数「分」'
  );
  assert(
    CM.model.addSubscription(subState, {
      name: '测试', costCents: 990, nextChargeDate: '2026-02-30', cycle: 'month'
    }).ok === false &&
      CM.model.addSubscription(subState, {
        name: '测试', costCents: 990, nextChargeDate: '2026/03/01', cycle: 'month'
      }).ok === false,
    'S7.2 订阅非法日期被拒绝（含溢出日期）'
  );
  assert(
    CM.model.addSubscription(subState, {
      name: '测试', costCents: 990, nextChargeDate: todayKey, cycle: 'week'
    }).ok === false,
    'S7.2 订阅非法周期被拒绝'
  );
  const newSub = CM.model.addSubscription(subState, {
    name: '  S7.2 测试订阅  ', costCents: 1990, nextChargeDate: '2026-03-31', cycle: 'year'
  });
  assert(
    newSub.ok && newSub.sub.name === 'S7.2 测试订阅' && newSub.sub.costCents === 1990 &&
      newSub.sub.cycle === 'year' && newSub.index === subCountBefore &&
      subState.subscriptions.length === subCountBefore + 1 &&
      String(newSub.sub.id).indexOf('sub_') === 0,
    'S7.2 合法订阅写入并生成 sub 前缀 id、trim 名称'
  );

  assert(
    CM.model.advanceChargeDate('2026-01-15', 'month') === '2026-02-15' &&
      CM.model.advanceChargeDate('2026-12-15', 'month') === '2027-01-15',
    'S7.2 月付推进一个月并正确跨年'
  );
  assert(
    CM.model.advanceChargeDate('2026-01-31', 'month') === '2026-02-28' &&
      CM.model.advanceChargeDate('2026-08-31', 'month') === '2026-09-30',
    'S7.2 月付遇到目标月无对应日期时收敛到月末'
  );
  assert(
    CM.model.advanceChargeDate('2026-03-15', 'year') === '2027-03-15' &&
      CM.model.advanceChargeDate('2024-02-29', 'year') === '2025-02-28',
    'S7.2 年付推进一年，闰日 2 月 29 日收敛到 2 月 28 日'
  );

  const chargeState = freshState();
  const chargeSub = chargeState.subscriptions[0];
  const chargeSubId = chargeSub.id;
  const chargeDateBefore = chargeSub.nextChargeDate;
  const chargeLedgerBefore = chargeState.finance.ledger.length;
  const chargePending = CM.model.addPendingCharge(chargeState, chargeSubId);
  const confirmed = CM.model.confirmPending(chargeState, chargePending.pending.id);
  assert(
    confirmed.ok && chargeState.finance.ledger.length === chargeLedgerBefore + 1 &&
      chargeState.finance.pending.length === 0 &&
      chargeSub.nextChargeDate === CM.model.advanceChargeDate(chargeDateBefore, chargeSub.cycle) &&
      confirmed.advanced === true && confirmed.prevChargeDate === chargeDateBefore &&
      confirmed.entry.source === 'subscription',
    'S7.2 确认订阅入账写入账本、移除待确认并推进扣费日'
  );
  const chargeUndo = CM.model.undo(chargeState, {
    ops: [
      { kind: 'ledger-remove', id: confirmed.entry.id },
      { kind: 'pending-restore', pending: confirmed.pending, index: confirmed.index },
      { kind: 'subscription-date-revert', id: chargeSubId, date: confirmed.prevChargeDate }
    ]
  });
  assert(
    chargeUndo.ok && chargeState.finance.ledger.length === chargeLedgerBefore &&
      chargeState.finance.pending.length === 1 &&
      chargeState.subscriptions[0].nextChargeDate === chargeDateBefore,
    'S7.2 撤销订阅入账后账本、待确认与扣费日全部恢复'
  );

  const dismissState = freshState();
  const dismissSub = dismissState.subscriptions[1];
  const dismissDate = dismissSub.nextChargeDate;
  const dismissPending = CM.model.addPendingCharge(dismissState, dismissSub.id);
  CM.model.dismissPending(dismissState, dismissPending.pending.id);
  assert(
    dismissState.subscriptions[1].nextChargeDate === dismissDate &&
      dismissState.finance.pending.length === 0,
    'S7.2 忽略待确认账单不推进扣费日'
  );

  const subDelState = freshState();
  const subDelTarget = subDelState.subscriptions[1];
  const subDelTotal = subDelState.subscriptions.length;
  const blockingPending = CM.model.addPendingCharge(subDelState, subDelTarget.id);
  const blockedRemove = CM.model.removeSubscription(subDelState, subDelTarget.id);
  assert(
    blockedRemove.ok === false && blockedRemove.error.indexOf('待确认') >= 0 &&
      subDelState.subscriptions.length === subDelTotal,
    'S7.2 有待确认账单时模型层禁止删除订阅'
  );
  CM.model.dismissPending(subDelState, blockingPending.pending.id);
  const removedSub = CM.model.removeSubscription(subDelState, subDelTarget.id);
  assert(
    removedSub.ok && removedSub.index === 1 && subDelState.subscriptions.length === subDelTotal - 1,
    'S7.2 处理待确认后可删除订阅并返回原 index'
  );
  CM.model.restoreSubscription(subDelState, removedSub.sub, removedSub.index);
  assert(
    subDelState.subscriptions[1].id === subDelTarget.id &&
      subDelState.subscriptions.length === subDelTotal,
    'S7.2 撤销删除后订阅恢复原位置'
  );

  const taskState = freshState();
  const taskTotalBefore = taskState.tasks.length;
  assert(
    CM.model.addTask(taskState, { title: '   ' }).ok === false,
    'S7.2 空任务标题被拒绝'
  );
  assert(
    CM.model.addTask(taskState, { title: 'XP 越界', xp: 0 }).ok === false &&
      CM.model.addTask(taskState, { title: 'XP 越界', xp: 101 }).ok === false,
    'S7.2 任务 XP 必须限制在 1–100'
  );
  const newTask = CM.model.addTask(taskState, { title: '  S7.2 新任务  ' });
  assert(
    newTask.ok && newTask.task.title === 'S7.2 新任务' && newTask.task.xp === 20 &&
      newTask.task.done === false && newTask.task.xpGranted === false &&
      Array.isArray(newTask.task.substeps) && newTask.task.substeps.length === 0 &&
      taskState.tasks.length === taskTotalBefore + 1,
    'S7.2 新增任务默认 20XP、未完成且无子步骤'
  );
  CM.model.setTaskDone(taskState, newTask.task.id, true);
  const xpAfterDone = taskState.pet.xp;
  const removedTask = CM.model.removeTask(taskState, newTask.task.id);
  assert(
    removedTask.ok && taskState.pet.xp === xpAfterDone &&
      taskState.tasks.length === taskTotalBefore,
    'S7.2 删除任务不扣回已发 XP'
  );
  CM.model.restoreTask(taskState, removedTask.task, removedTask.index);
  const restoredTask = taskState.tasks[removedTask.index];
  assert(
    restoredTask.id === newTask.task.id && restoredTask.done === true &&
      restoredTask.xpGranted === true && taskState.tasks.length === taskTotalBefore + 1,
    'S7.2 恢复任务保留原位置与 done / xpGranted'
  );
  CM.model.setTaskDone(taskState, restoredTask.id, false);
  const reCompleted = CM.model.setTaskDone(taskState, restoredTask.id, true);
  assert(
    reCompleted.ok && reCompleted.xpAwarded === 0 && taskState.pet.xp === xpAfterDone,
    'S7.2 已领过 XP 的项目重新勾选不重复发放'
  );

  const stepState = freshState();
  const stepTask = stepState.tasks[0];
  const stepCountBefore = stepTask.substeps.length;
  const newStep = CM.model.addStep(stepState, stepTask.id, '  S7.2 自定义步骤  ');
  assert(
    newStep.ok && newStep.step.text === 'S7.2 自定义步骤' && newStep.step.done === false &&
      newStep.step.xpGranted === false && newStep.step.xp === CM.seed.SUBSTEP_XP &&
      stepTask.substeps.length === stepCountBefore + 1 &&
      String(newStep.step.id).indexOf('ss_') === 0,
    'S7.2 新增自定义子步骤结构与预设步骤一致'
  );
  assert(
    CM.model.addStep(stepState, stepTask.id, 'S7.2 自定义步骤').ok === false &&
      CM.model.addStep(stepState, stepTask.id, '   ').ok === false,
    'S7.2 同一任务重复子步骤与空子步骤被拒绝'
  );
  const removedStep = CM.model.removeStep(stepState, stepTask.id, newStep.step.id);
  assert(
    removedStep.ok && removedStep.index === stepCountBefore &&
      stepTask.substeps.length === stepCountBefore,
    'S7.2 删除子步骤返回原 index'
  );
  CM.model.restoreStep(stepState, stepTask.id, removedStep.step, removedStep.index);
  assert(
    stepTask.substeps[stepCountBefore].id === newStep.step.id &&
      stepTask.substeps.length === stepCountBefore + 1,
    'S7.2 撤销删除后子步骤恢复到原位置'
  );

  const legacyState = freshState();
  legacyState.subscriptions[0].cycle = 'week';
  delete legacyState.subscriptions[1].cycle;
  const legacyNorm = CM.storage.normalize(legacyState);
  assert(
    legacyNorm.state.subscriptions[0].cycle === 'month' &&
      legacyNorm.state.subscriptions[1].cycle === 'month' &&
      legacyNorm.issues.some((issue) => issue.indexOf('周期') >= 0),
    'S7.2 storage 对非法 / 缺失 cycle 回退 month 并记录规范化问题'
  );

  // 渲染层：用最小 document stub 捕获五个面板 HTML
  const fakePanels = Object.create(null);
  context.document = {
    getElementById: (id) => {
      if (!fakePanels[id]) {
        fakePanels[id] = { id, innerHTML: '', hidden: false, setAttribute: () => {} };
      }
      return fakePanels[id];
    }
  };
  const renderState = freshState();
  renderState.finance.ledger.push(lastMonthEntry);
  CM.render.renderAll(renderState, { syncConflict: null });
  const statusHtml = fakePanels['panel-status'].innerHTML;
  const questsHtml = fakePanels['panel-quests'].innerHTML;
  const diaryHtml = fakePanels['panel-diary'].innerHTML;
  const messengerHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    statusHtml.includes('data-scroll-key="renewal"') &&
      statusHtml.includes('data-scroll-key="pending"') &&
      questsHtml.includes('data-scroll-key="ledger"') &&
      questsHtml.includes('data-scroll-key="tasks"') &&
      diaryHtml.includes('data-scroll-key="diary"') &&
      messengerHtml.includes('data-scroll-key="rules"'),
    'S7.2 六个长列表都带 data-scroll-key 滚动容器'
  );
  assert(
    statusHtml.includes('id="subForm"') && statusHtml.includes('id="subName"') &&
      statusHtml.includes('id="subAmount"') && statusHtml.includes('id="subDate"') &&
      statusHtml.includes('id="subCycle"') && statusHtml.includes('data-del-sub="') &&
      questsHtml.includes('id="taskForm"') && questsHtml.includes('id="taskTitle"') &&
      questsHtml.includes('class="step-add-form"') && questsHtml.includes('data-step-task="') &&
      questsHtml.includes('data-del-task="') && questsHtml.includes('data-del-step="'),
    'S7.2 render 输出包含订阅/任务/子步骤录入表单与删除按钮'
  );
  assert(
    statusHtml.includes('data-goto-tab="diary"') && diaryHtml.includes('data-goto-tab="status"'),
    'S7.2 NOW 卡片提供「去状态页查看 / 去编辑 NOW」双向跳转'
  );
  const renderMonthItems = renderState.finance.ledger.filter((item) => item.date.slice(0, 7) === monthKey);
  assert(
    questsHtml.indexOf('S7.2 上月聚餐') < 0 &&
      questsHtml.includes('共 ' + renderMonthItems.length + ' 笔') &&
      questsHtml.includes('仅展示本月账目，历史数据仍保留在存档和 JSON 导出中。') &&
      renderState.finance.ledger.length === renderMonthItems.length + 1,
    'S7.2 账目列表只展示本月账目，历史账目仍保留在存档'
  );
  const subDeleteCount = (statusHtml.match(/data-del-sub="/g) || []).length;
  assert(
    statusHtml.includes('每月') && statusHtml.includes('· 每月 ·') &&
      subDeleteCount === renderState.subscriptions.length,
    'S7.2 订阅行展示扣费周期并提供删除按钮'
  );

  const pendingRenderState = freshState();
  CM.model.addPendingCharge(pendingRenderState, pendingRenderState.subscriptions[0].id);
  CM.render.renderAll(pendingRenderState, { syncConflict: null });
  const pendingStatusHtml = fakePanels['panel-status'].innerHTML;
  const enabledSubDeletes = (pendingStatusHtml.match(/data-del-sub="/g) || []).length;
  assert(
    pendingStatusHtml.includes('disabled aria-label="该订阅有待确认账单，请先确认入账或忽略"') &&
      enabledSubDeletes === pendingRenderState.subscriptions.length - 1,
    'S7.2 有 pending 时该订阅删除按钮禁用，其余订阅仍可删除'
  );
  assert(
    statusHtml.includes('data-sub-row="' + renderState.subscriptions[0].id + '"') &&
      questsHtml.includes('data-task-row="' + renderState.tasks[0].id + '"') &&
      questsHtml.includes('data-step-row="' + renderState.tasks[0].substeps[0].id + '"') &&
      questsHtml.includes('data-step-task="' + renderState.tasks[0].id + '"'),
    'S7.2 订阅 / 任务 / 子步骤行带稳定 data 定位属性（S7.2.1 精准滚动）'
  );

  /* ---------- S7.3 自定义分类 / 补记日期与月份浏览 / 任务折叠 / 日记心情 / 展示诚实化 ---------- */

  const catState = freshState();
  assert(
    Array.isArray(catState.finance.customCategories) && catState.finance.customCategories.length === 0,
    'S7.3 新存档默认带有空的 customCategories 数组'
  );
  const customAdd = CM.model.addCustomCategory(catState, '  宠物  ');
  assert(
    customAdd.ok && customAdd.name === '宠物' && catState.finance.customCategories[0] === '宠物' &&
      CM.model.listCategories(catState).indexOf('宠物') >= 0,
    'S7.3 新增自定义分类 trim 后写入并进入「内置 + 自定义」列表'
  );
  assert(
    CM.model.addCustomCategory(catState, '餐饮').ok === false &&
      CM.model.addCustomCategory(catState, '宠物').ok === false,
    'S7.3 与内置分类或已有自定义分类重名被拒绝'
  );
  assert(
    CM.model.addCustomCategory(catState, '一二三四五六七八九').ok === false &&
      CM.model.addCustomCategory(catState, '   ').ok === false,
    'S7.3 自定义分类为空或超过 8 字被拒绝'
  );

  const customLedger = CM.model.addLedger(catState, {
    note: 'S7.3 宠物用品', amountCents: 3200, category: '宠物', date: CM.seed.todayISO(0), source: 'manual'
  });
  assert(
    customLedger.ok && customLedger.entry.category === '宠物' &&
      customLedger.entry.date === CM.seed.todayISO(0),
    'S7.3 自定义分类可直接用于记账，补记日期原样写入'
  );
  const blockedCat = CM.model.removeCustomCategory(catState, '宠物');
  assert(
    blockedCat.ok === false && blockedCat.error.indexOf('账目') >= 0,
    'S7.3 被账目引用的自定义分类禁止删除并返回明确错误'
  );

  CM.model.removeLedger(catState, customLedger.entry.id);
  const catRule = CM.model.addLearnedRule(catState, { matchText: '宠物店', category: '宠物' });
  assert(catRule.ok && catRule.rule.category === '宠物', 'S7.3 学习规则可使用自定义分类');
  const customNl = CM.parser.parseNl('宠物店买猫粮 66', {
    learnedRules: catState.finance.learnedRules,
    categories: CM.model.listCategories(catState)
  });
  assert(
    customNl.kind === 'expense' && customNl.draft.category === '宠物',
    'S7.3 学习规则命中自定义分类（不再只认内置 CATEGORY_SET）'
  );
  assert(
    CM.parser.parseNl('食堂晚饭 18').draft.category === '餐饮',
    'S7.3 parseNl 旧调用方式仍按内置分类解析'
  );
  assert(
    CM.model.removeCustomCategory(catState, '宠物').ok === false,
    'S7.3 被学习规则引用的自定义分类禁止删除'
  );
  CM.model.removeLearnedRule(catState, catRule.rule.id);
  const removedCat = CM.model.removeCustomCategory(catState, '宠物');
  assert(
    removedCat.ok && catState.finance.customCategories.length === 0,
    'S7.3 未被占用时可删除自定义分类'
  );
  const undoCatRemove = CM.model.undo(catState, {
    ops: [{ kind: 'custom-category-restore', name: removedCat.name, index: removedCat.index }]
  });
  assert(
    undoCatRemove.ok && catState.finance.customCategories[0] === '宠物',
    'S7.3 撤销删除后自定义分类恢复到原位置'
  );
  const undoCatAdd = CM.model.undo(catState, { ops: [{ kind: 'custom-category-remove', name: '宠物' }] });
  assert(
    undoCatAdd.ok && catState.finance.customCategories.length === 0,
    'S7.3 撤销新增自定义分类'
  );

  const normState73 = freshState();
  normState73.finance.customCategories = ['宠物', '  ', '餐饮', '宠物', '一二三四五六七八九', 42];
  normState73.finance.ledger.push({
    id: 'l_s73_custom', note: 'S7.3 自定义分类账目', amountCents: 500, category: '宠物',
    date: CM.seed.todayISO(0), source: 'manual'
  });
  normState73.finance.ledger.push({
    id: 'l_s73_badcat', note: 'S7.3 非法分类账目', amountCents: 600, category: '不存在的分类',
    date: CM.seed.todayISO(0), source: 'manual'
  });
  normState73.finance.learnedRules.push({
    id: 'lr_s73', matchText: '宠物店', matchType: 'merchant', category: '宠物', merchant: '',
    source: 'learned', enabled: true, createdAt: '', usageCount: 0
  });
  const norm73 = CM.storage.normalize(normState73);
  const norm73Ledger = norm73.state.finance.ledger.find((item) => item.id === 'l_s73_custom');
  const norm73Bad = norm73.state.finance.ledger.find((item) => item.id === 'l_s73_badcat');
  const norm73Rule = norm73.state.finance.learnedRules.find((rule) => rule.id === 'lr_s73');
  assert(
    norm73.state.finance.customCategories.length === 1 && norm73.state.finance.customCategories[0] === '宠物' &&
      norm73.issues.filter((issue) => issue.indexOf('自定义分类') >= 0).length >= 4,
    'S7.3 normalize 丢弃非法 / 重复 / 重名自定义分类并记录 issues'
  );
  assert(
    norm73Ledger && norm73Ledger.category === '宠物' && norm73Rule && norm73Rule.category === '宠物' &&
      norm73Bad && norm73Bad.category === '订阅其他',
    'S7.3 合法自定义分类不再被回退，非法分类仍回退「订阅其他」'
  );

  const s73Render = freshState();
  CM.model.addCustomCategory(s73Render, '宠物');
  const petEntry = CM.model.addLedger(s73Render, {
    note: 'S7.3 宠物粮', amountCents: 2500, category: '宠物', date: CM.seed.todayISO(0), source: 'manual'
  });
  const historyEntry = {
    id: 'l_s73_history', note: 'S7.3 历史账目', amountCents: 9900, category: '宠物',
    date: CM.seed.todayISO(-40), source: 'manual'
  };
  s73Render.finance.ledger.push(historyEntry);
  const historyMonth = historyEntry.date.slice(0, 7);
  const d73 = CM.render.derive(s73Render);
  const petCat = d73.categories.find((cat) => cat.name === '宠物');
  const monthSum73 = s73Render.finance.ledger
    .filter((item) => item.date.slice(0, 7) === d73.monthKey)
    .reduce((sum, item) => sum + item.amountCents, 0);
  assert(
    petCat && petCat.cents === 2500 && d73.categories.length === CM.seed.CATEGORIES.length + 1 &&
      d73.spent === monthSum73 && d73.monthCount === s73Render.finance.ledger.length - 1,
    'S7.3 自定义分类进入本月分类统计，历史月份不改变本月 spent / monthCount'
  );

  CM.render.renderAll(s73Render, { ledgerMonth: historyMonth });
  const historyHtml = fakePanels['panel-quests'].innerHTML;
  assert(
    historyHtml.includes(historyMonth + ' 支出') && historyHtml.includes('S7.3 历史账目') &&
      historyHtml.indexOf('S7.3 宠物粮') < 0 && historyHtml.includes('¥99.00') &&
      historyHtml.includes('不改变状态页、预算和环形图的当前月口径'),
    'S7.3 历史月份列表只统计该月账目并说明不影响当前预算'
  );

  const futureMonth = (function () {
    const parts = d73.monthKey.split('-');
    const probe = new Date(Number(parts[0]), Number(parts[1]) + 2, 1);
    return probe.getFullYear() + '-' + String(probe.getMonth() + 1).padStart(2, '0');
  })();
  CM.render.renderAll(s73Render, { ledgerMonth: futureMonth });
  const futureHtml = fakePanels['panel-quests'].innerHTML;
  assert(
    futureHtml.indexOf(futureMonth + ' 支出') < 0 && futureHtml.includes(d73.monthKey) &&
      futureHtml.includes('id="manualDate"') && futureHtml.includes('max="' + CM.seed.todayISO(0) + '"') &&
      futureHtml.includes('data-ledger-month=') && futureHtml.includes('data-del-cat="宠物"') &&
      futureHtml.includes('<option value="宠物">宠物</option>'),
    'S7.3 月份切换不能进入未来月，账本含补记日期 / 月份条 / 自定义分类入口'
  );

  const emptyHistoryMonth = (function () {
    const parts = d73.monthKey.split('-');
    const probe = new Date(Number(parts[0]), Number(parts[1]) - 3, 1);
    return probe.getFullYear() + '-' + String(probe.getMonth() + 1).padStart(2, '0');
  })();
  CM.render.renderAll(s73Render, { ledgerMonth: emptyHistoryMonth });
  assert(
    fakePanels['panel-quests'].innerHTML.includes('该月还没有账目'),
    'S7.3 历史空月份显示「该月还没有账目」'
  );

  CM.render.renderAll(s73Render, {});
  const taskHtml73 = fakePanels['panel-quests'].innerHTML;
  const taskWithSteps = s73Render.tasks.find((task) => task.substeps.length > 0);
  const taskWithoutSteps = s73Render.tasks.find((task) => task.substeps.length === 0);
  const collapseCount = (taskHtml73.match(/data-task-collapse="/g) || []).length;
  assert(
    taskHtml73.includes('data-task-collapse="' + taskWithSteps.id + '" aria-expanded="true"') &&
      taskHtml73.includes('收起 ▲') && collapseCount === s73Render.tasks.filter((task) => task.substeps.length > 0).length &&
      (taskWithoutSteps ? taskHtml73.indexOf('data-task-collapse="' + taskWithoutSteps.id + '"') < 0 : true),
    'S7.3 有子步骤的任务渲染折叠按钮，无子步骤任务不渲染'
  );
  const collapsedMap = {};
  collapsedMap[taskWithSteps.id] = true;
  CM.render.renderAll(s73Render, { collapsedTasks: collapsedMap });
  const collapsedHtml = fakePanels['panel-quests'].innerHTML;
  assert(
    collapsedHtml.includes('data-task-collapse="' + taskWithSteps.id + '" aria-expanded="false"') &&
      collapsedHtml.includes('展开 ' + taskWithSteps.substeps.length + ' 步 ▼') &&
      collapsedHtml.includes('class="substep-list" hidden') &&
      collapsedHtml.includes('class="step-add-form"') && collapsedHtml.includes(' hidden>'),
    'S7.3 收起后隐藏子步骤列表与添加步骤表单并更新 aria-expanded'
  );

  CM.model.addDiaryEntry(s73Render, { text: 'S7.3 补记日记', mood: '乐', date: CM.seed.todayISO(-3) });
  CM.render.renderAll(s73Render, {});
  const diaryHtml73 = fakePanels['panel-diary'].innerHTML;
  const statusHtml73 = fakePanels['panel-status'].innerHTML;
  const messengerHtml73 = fakePanels['panel-messenger'].innerHTML;
  assert(
    diaryHtml73.includes('list="moodOptions"') && diaryHtml73.includes('<datalist id="moodOptions">') &&
      diaryHtml73.includes('id="diaryDate"') &&
      diaryHtml73.includes('<span class="entry-date">' + CM.seed.todayISO(-3) + '</span>') &&
      diaryHtml73.includes('>乐</span>'),
    'S7.3 日记表单为心情 input+datalist 并展示补记日期与自定义心情'
  );
  assert(
    statusHtml73.includes('class="now-star"') && diaryHtml73.includes('class="now-star"'),
    'S7.3 状态页与冒险日记页 NOW 标题前都有星标'
  );
  assert(
    messengerHtml73.includes('规矩备注与静默时段') && messengerHtml73.includes(d73.ruleTotal + ' 条规矩') &&
      messengerHtml73.includes('「可触发」当前只支持手动检查') && messengerHtml73.includes('data-goto-tab="save"') &&
      messengerHtml73.includes('静默时段作用于本地早报与自动预警') &&
      messengerHtml73.includes('每日定时简报不读取该静默设置'),
    'S7.3 传令鸟规矩区明确不自动执行、不拦截定时推送，并提供存档设置入口（S7.8 更新文案）'
  );

  const moodState = freshState();
  const moodAdd = CM.model.addDiaryEntry(moodState, {
    text: 'S7.3 自定义心情', mood: '乐', date: CM.seed.todayISO(-3)
  });
  assert(
    moodAdd.ok && moodAdd.entry.mood === '乐' && moodAdd.entry.date === CM.seed.todayISO(-3) &&
      moodState.diary.entries[0].id === moodAdd.entry.id,
    'S7.3 日记支持 1–4 字自定义心情与历史日期，仍置顶显示'
  );
  assert(
    CM.model.addDiaryEntry(moodState, { text: '超长心情', mood: '超长心情文本' }).ok === false &&
      CM.model.addDiaryEntry(moodState, { text: '空心情', mood: '  ' }).entry.mood === '记',
    'S7.3 心情超过 4 字被拒绝，空值回退为「记」'
  );

  CM.model.addCustomCategory(s73Render, 'A1');
  CM.model.addCustomCategory(s73Render, 'A2');
  const d73Colors = CM.render.derive(s73Render);
  assert(
    d73Colors.categories.length > CM.seed.CATEGORIES.length + 1 &&
      d73Colors.categories[5].color === d73Colors.categories[0].color,
    'S7.3 分类数量超出内置调色板时循环取色'
  );

  /* ---------- S7.4 手动记账分类直接输入自动创建 / 日记心情候选修复 ---------- */

  const s74State = freshState();
  const trimResolve = CM.model.resolveCategoryInput(s74State, '  餐饮  ');
  assert(
    trimResolve.ok && trimResolve.name === '餐饮' && trimResolve.created === false &&
      s74State.finance.customCategories.length === 0,
    'S7.4 输入带空格的已有分类按 trim 匹配，不重复创建'
  );
  const emptyResolve = CM.model.resolveCategoryInput(s74State, '   ');
  assert(
    emptyResolve.ok && emptyResolve.name === '餐饮' && emptyResolve.created === false,
    'S7.4 分类留空按「餐饮」处理'
  );
  const newResolve = CM.model.resolveCategoryInput(s74State, ' 宠物 ');
  assert(
    newResolve.ok && newResolve.name === '宠物' && newResolve.created === true &&
      s74State.finance.customCategories.length === 0,
    'S7.4 新分类名只做解析，未记账前不产生写入'
  );
  const created74 = CM.model.addCustomCategory(s74State, newResolve.name);
  const ledger74 = CM.model.addLedger(s74State, {
    note: 'S7.4 宠物粮', amountCents: 6600, category: newResolve.name,
    date: CM.seed.todayISO(0), source: 'manual'
  });
  assert(
    created74.ok && ledger74.ok && ledger74.entry.category === '宠物' &&
      s74State.finance.customCategories.indexOf('宠物') >= 0,
    'S7.4 输入新分类时创建分类并完成记账'
  );

  const ledgerLen74 = s74State.finance.ledger.length;
  const catLen74 = s74State.finance.customCategories.length;
  const longResolve74 = CM.model.resolveCategoryInput(s74State, '一二三四五六七八九');
  const badAmount74 = CM.model.addLedger(s74State, {
    note: 'S7.4 非法金额', amountCents: 0, category: '不存在的分类',
    date: CM.seed.todayISO(0), source: 'manual'
  });
  assert(
    longResolve74.ok === false && badAmount74.ok === false &&
      s74State.finance.ledger.length === ledgerLen74 &&
      s74State.finance.customCategories.length === catLen74,
    'S7.4 分类超长或金额非法时不创建分类、不写账'
  );

  const rule74 = CM.model.addLearnedRule(s74State, { matchText: '宠物店', category: '宠物' });
  const nl74 = CM.parser.parseNl('宠物店买罐头 12', {
    learnedRules: s74State.finance.learnedRules,
    categories: CM.model.listCategories(s74State)
  });
  assert(
    rule74.ok && nl74.kind === 'expense' && nl74.draft.category === '宠物',
    'S7.4 自动创建的新分类可用于学习规则并在解析中命中'
  );

  const undo74 = CM.model.undo(s74State, { ops: [{ kind: 'ledger-remove', id: ledger74.entry.id }] });
  assert(
    undo74.ok && s74State.finance.customCategories.indexOf('宠物') >= 0,
    'S7.4 撤销使用新分类的账目时分类本身保留'
  );

  const emptyMood74 = CM.model.addDiaryEntry(s74State, { text: 'S7.4 空心情', mood: '', date: CM.seed.todayISO(0) });
  assert(
    emptyMood74.ok && emptyMood74.entry.mood === '记',
    'S7.4 空心情写入后仍回退为「记」'
  );

  CM.render.renderAll(s74State, {});
  const questsHtml74 = fakePanels['panel-quests'].innerHTML;
  const diaryHtml74 = fakePanels['panel-diary'].innerHTML;
  assert(
    questsHtml74.includes('id="manualCategory"') &&
      questsHtml74.includes('list="ledgerCategoryOptions"') &&
      questsHtml74.includes('<datalist id="ledgerCategoryOptions">') &&
      questsHtml74.includes('<option value="宠物">宠物</option>') &&
      questsHtml74.indexOf('<select class="px-select" id="manualCategory">') < 0,
    'S7.4 手动记账分类改为 input + datalist，候选含内置与自定义分类'
  );
  assert(
    questsHtml74.includes('class="px-card task-card"'),
    'S7.4 任务卡带 task-card 类以启用桌面端纵向 flex'
  );
  assert(
    diaryHtml74.includes('id="diaryMood"') &&
      /id="diaryMood"[^>]*list="moodOptions"/.test(diaryHtml74) &&
      /id="diaryMood"[^>]*placeholder="默认：记"/.test(diaryHtml74) &&
      !/id="diaryMood"[^>]*value="记"/.test(diaryHtml74),
    'S7.4 日记心情输入框不再预填「记」，改为空值与 placeholder'
  );
  assert(
    ['稳', '燃', '急', '爽', '记'].every((mood) => diaryHtml74.includes('<option value="' + mood + '">')),
    'S7.4 日记心情 datalist 仍包含全部内置心情候选'
  );

  /* ---------- S7.4.1 日记心情候选管理 ---------- */

  const s741 = freshState();
  assert(
    Array.isArray(s741.diary.customMoods) && s741.diary.customMoods.length === 0 &&
      Array.isArray(s741.diary.hiddenMoods) && s741.diary.hiddenMoods.length === 0,
    'S7.4.1 新存档包含空的 customMoods 与 hiddenMoods 数组'
  );

  const legacy741 = freshState();
  legacy741.diary.entries.push({ id: 'd_legacy_1', date: CM.seed.todayISO(-5), mood: '郭德纲', text: 'S7.4.1 旧日记一' });
  legacy741.diary.entries.push({ id: 'd_legacy_2', date: CM.seed.todayISO(-6), mood: '手打', text: 'S7.4.1 旧日记二' });
  legacy741.diary.entries.push({ id: 'd_legacy_3', date: CM.seed.todayISO(-7), mood: '郭德纲', text: 'S7.4.1 旧日记三' });
  legacy741.diary.entries.push({ id: 'd_legacy_4', date: CM.seed.todayISO(-8), mood: '稳', text: 'S7.4.1 内置心情不迁移' });
  const norm741 = CM.storage.normalize(legacy741);
  assert(
    norm741.state.diary.customMoods.join(',') === '郭德纲,手打' &&
      norm741.state.diary.hiddenMoods.length === 0,
    'S7.4.1 normalize 从旧日记迁移非内置心情，去重并排除内置心情'
  );

  const hiddenLegacy741 = freshState();
  hiddenLegacy741.diary.entries.push({ id: 'd_hidden_1', date: CM.seed.todayISO(-4), mood: '手打', text: 'S7.4.1 已隐藏旧日记' });
  hiddenLegacy741.diary.hiddenMoods = ['手打'];
  const normHidden741 = CM.storage.normalize(hiddenLegacy741);
  assert(
    normHidden741.state.diary.customMoods.indexOf('手打') < 0 &&
      normHidden741.state.diary.hiddenMoods.indexOf('手打') >= 0,
    'S7.4.1 normalize 不会把 hiddenMoods 中已删除的历史心情重新加回'
  );

  const addMood741 = CM.model.addMoodCandidate(s741, '  开心  ');
  assert(
    addMood741.ok && addMood741.name === '开心' &&
      CM.model.listMoodCandidates(s741).indexOf('开心') >= 0,
    'S7.4.1 新增心情候选 trim 后写入并进入候选列表'
  );
  assert(
    CM.model.addMoodCandidate(s741, '   ').ok === false &&
      CM.model.addMoodCandidate(s741, '一二三四五').ok === false &&
      CM.model.addMoodCandidate(s741, '稳').ok === false &&
      CM.model.addMoodCandidate(s741, '开心').ok === false,
    'S7.4.1 心情空值 / 超过 4 字 / 与内置重复 / 与已有候选重复被拒绝'
  );

  const settled741 = CM.model.addDiaryEntry(s741, {
    text: 'S7.4.1 沉淀心情', mood: '烦躁', date: CM.seed.todayISO(0)
  });
  assert(
    settled741.ok && CM.model.listMoodCandidates(s741).indexOf('烦躁') >= 0,
    'S7.4.1 写入使用新心情的日记后该心情自动进入候选'
  );
  const emptyMood741 = CM.model.addDiaryEntry(s741, {
    text: 'S7.4.1 空心情', mood: '   ', date: CM.seed.todayISO(0)
  });
  assert(
    emptyMood741.ok && emptyMood741.entry.mood === '记' &&
      s741.diary.customMoods.indexOf('') < 0,
    'S7.4.1 空心情回退为「记」且不产生空候选'
  );

  const delUsed741 = CM.model.removeMoodCandidate(s741, '烦躁');
  const usedEntry741 = s741.diary.entries.filter((entry) => entry.id === settled741.entry.id)[0];
  assert(
    delUsed741.ok && s741.diary.customMoods.indexOf('烦躁') < 0 &&
      s741.diary.hiddenMoods.indexOf('烦躁') >= 0 &&
      usedEntry741 && usedEntry741.mood === '烦躁' &&
      CM.model.listMoodCandidates(s741).indexOf('烦躁') < 0,
    'S7.4.1 删除已被日记使用的心情只移除候选，历史日记与 mood 字段不变'
  );

  const normAgain741 = CM.storage.normalize(s741);
  assert(
    normAgain741.state.diary.customMoods.indexOf('烦躁') < 0 &&
      normAgain741.state.diary.hiddenMoods.indexOf('烦躁') >= 0,
    'S7.4.1 再次 normalize 不会把已删除心情加回候选'
  );

  const readd741 = CM.model.addMoodCandidate(s741, '烦躁');
  assert(
    readd741.ok && s741.diary.customMoods.indexOf('烦躁') >= 0 &&
      s741.diary.hiddenMoods.indexOf('烦躁') < 0,
    'S7.4.1 重新添加已删除心情时从 hiddenMoods 移除并恢复候选'
  );

  const undoAddMood741 = CM.model.undo(s741, { ops: [{ kind: 'mood-remove', name: '开心' }] });
  assert(
    undoAddMood741.ok && CM.model.listMoodCandidates(s741).indexOf('开心') < 0 &&
      s741.diary.hiddenMoods.indexOf('开心') < 0,
    'S7.4.1 撤销新增心情候选后不留下隐藏标记'
  );
  const delAgain741 = CM.model.removeMoodCandidate(s741, '烦躁');
  const undoDelMood741 = CM.model.undo(s741, {
    ops: [{ kind: 'mood-restore', name: delAgain741.name, index: delAgain741.index }]
  });
  assert(
    undoDelMood741.ok && s741.diary.customMoods.indexOf('烦躁') === delAgain741.index &&
      s741.diary.hiddenMoods.indexOf('烦躁') < 0,
    'S7.4.1 撤销删除心情候选恢复到原位置'
  );

  CM.render.renderAll(s741, {});
  const diaryHtml741 = fakePanels['panel-diary'].innerHTML;
  assert(
    diaryHtml741.includes('id="moodForm"') && diaryHtml741.includes('id="moodName"') &&
      diaryHtml741.includes('data-del-mood="烦躁"') &&
      diaryHtml741.includes('<option value="烦躁">') &&
      ['稳', '燃', '急', '爽', '记'].every(
        (mood) => diaryHtml741.indexOf('data-del-mood="' + mood + '"') < 0
      ),
    'S7.4.1 渲染心情管理表单与用户候选删除按钮，内置心情没有删除按钮'
  );

  /* ---------- S7.5 启用中的长期规矩进入每日简报 ---------- */

  const briefNoRules75 = freshState();
  briefNoRules75.messenger.rules.forEach(function (rule) { rule.enabled = false; });
  const noRulesLines75 = CM.render.briefLines(briefNoRules75);
  assert(
    noRulesLines75.length === 5 && noRulesLines75.join('|').indexOf('我的关注') < 0 &&
      noRulesLines75.join('|').indexOf('📌') < 0,
    'S7.5 无启用规矩时简报仍为原 5 行且不含「我的关注」'
  );

  const briefRules75 = freshState();
  briefRules75.messenger.rules = [
    { id: 'r_s75_1', text: '每周日复盘本周支出', enabled: true },
    { id: 'r_s75_2', text: '每天 23:00 前整理错题', enabled: true },
    { id: 'r_s75_off', text: '这条已停用不应出现', enabled: false }
  ];
  const ruleLines75 = CM.render.briefLines(briefRules75);
  assert(
    ruleLines75.length === 8 &&
      ruleLines75[5] === '📌 我的关注' &&
      ruleLines75[6] === '- 每周日复盘本周支出' &&
      ruleLines75[7] === '- 每天 23:00 前整理错题' &&
      ruleLines75.join('|').indexOf('这条已停用不应出现') < 0,
    'S7.5 启用规矩按顺序追加到简报末尾，停用规矩不展示'
  );

  const briefFold75 = freshState();
  briefFold75.messenger.rules = [
    { id: 'r_s75_fold', text: '第一行\n\n  第二行   第三段', enabled: true },
    { id: 'r_s75_blank', text: '   \n  ', enabled: true }
  ];
  const foldLines75 = CM.render.briefLines(briefFold75);
  assert(
    foldLines75.length === 7 && foldLines75[5] === '📌 我的关注' &&
      foldLines75[6] === '- 第一行 第二行 第三段',
    'S7.5 规矩文本折叠换行与连续空格，空白文本不产生条目'
  );

  const briefMany75 = freshState();
  briefMany75.messenger.rules = [1, 2, 3, 4, 5, 6].map(function (index) {
    return { id: 'r_s75_many_' + index, text: '规矩 ' + index, enabled: true };
  });
  const manyLines75 = CM.render.briefLines(briefMany75);
  assert(
    manyLines75.length === 5 + 1 + 5 + 1 &&
      manyLines75[5] === '📌 我的关注' &&
      manyLines75.filter(function (line) { return line.indexOf('- 规矩 ') === 0; }).length === 5 &&
      manyLines75[11] === '……等 6 条，可在 CampusMate 查看全部',
    'S7.5 启用规矩超过 5 条时只展示前 5 条并提示总数'
  );

  const briefStatsBase75 = freshState();
  briefStatsBase75.messenger.rules = [];
  const briefStats75 = freshState();
  briefStats75.messenger.rules = [{ id: 'r_s75_stats', text: 'S7.5 统计口径不变', enabled: true }];
  const statsLines75 = CM.render.briefLines(briefStats75);
  const baseLines75 = CM.render.briefLines(briefStatsBase75);
  assert(
    statsLines75.slice(0, 5).join('|') === baseLines75.join('|') &&
      baseLines75[0].indexOf('本月生活费剩余') === 0 &&
      baseLines75[1].indexOf('今日支出') === 0 &&
      /(3 天内暂无订阅扣费|临期扣费)/.test(baseLines75[2]) &&
      baseLines75[3].indexOf('任务完成') === 0 &&
      baseLines75[4].indexOf('本周学习') === 0 &&
      statsLines75[5] === '📌 我的关注',
    'S7.5 追加规矩后前 5 行仍为预算 / 今日支出 / 订阅 / 任务 / 学习且统计口径不变'
  );

  CM.render.renderAll(freshState(), {});
  const messengerHtml75 = fakePanels['panel-messenger'].innerHTML;
  assert(
    messengerHtml75.indexOf('启用中的规矩原文仍会作为「我的关注」进入每日飞书简报') >= 0 &&
      messengerHtml75.indexOf('「可触发」当前只支持手动检查') >= 0 &&
      messengerHtml75.indexOf('飞书自动巡检') >= 0 &&
      messengerHtml75.indexOf('静默时段作用于本地早报与自动预警') >= 0 &&
      messengerHtml75.indexOf('每日定时简报不读取该静默设置') >= 0,
    'S7.5 传令鸟文案说明启用规矩进入每日简报，同时保留不自动巡检与静默边界（S7.8 更新）'
  );

  /* ---------- S7.5.1 今日定时锁状态解释与测试解锁 ---------- */

  const tomorrowIso751 = (function () {
    const probe = new Date();
    probe.setDate(probe.getDate() + 1);
    probe.setHours(8, 30, 0, 0);
    return probe.toISOString();
  })();
  const sentStatus751 = {
    ok: true, enabled: true, channel: 'feishu', time: '08:30', feishuConfigured: true,
    serverTime: new Date().toISOString(), nextRunAt: tomorrowIso751,
    lastSuccessDate: CM.seed.todayISO(0), todaySent: true, canResetToday: true,
    lastSuccessAt: new Date().toISOString(), lastAttemptAt: new Date().toISOString(),
    lastErrorKind: '', lastErrorMessage: '', attemptsToday: 1, nextRetryAt: ''
  };
  let scheduleCalls751 = [];
  function mockSchedule751(payload) {
    window.fetch = (url, options) => {
      scheduleCalls751.push({ url: String(url), method: (options && options.method) || 'GET' });
      return Promise.resolve(jsonResponse(200, payload));
    };
  }
  function resetBtnHidden751(html) {
    return /id="scheduleResetBtn"[^>]*\shidden/.test(html);
  }

  mockSchedule751(sentStatus751);
  CM.sync._configure({ available: true, resetStatus: true });
  await CM.sync.getNotifySchedule();
  const scheduleUi751 = CM.sync.getNotifyScheduleUi();
  assert(
    scheduleUi751.todaySent === true && scheduleUi751.canResetToday === true &&
      scheduleUi751.lastSuccessDate === CM.seed.todayISO(0) &&
      typeof CM.sync.resetNotifyScheduleToday === 'function',
    'S7.5.1 同步层传递 lastSuccessDate / todaySent / canResetToday 并提供重置接口'
  );

  CM.render.renderAll(freshState(), {});
  const messengerHtmlSent751 = fakePanels['panel-messenger'].innerHTML;
  assert(
    messengerHtmlSent751.indexOf('id="scheduleResetBtn"') >= 0 &&
      !resetBtnHidden751(messengerHtmlSent751) &&
      messengerHtmlSent751.indexOf('修改推送时间不会在今天自动重发') >= 0 &&
      messengerHtmlSent751.indexOf('下次自动运行：明天设定时间。') >= 0,
    'S7.5.1 今日已发送时渲染解锁按钮与「不会今天重发」说明'
  );

  mockSchedule751(Object.assign({}, sentStatus751, { enabled: false, todaySent: false, canResetToday: false }));
  await CM.sync.getNotifySchedule();
  CM.render.renderAll(freshState(), {});
  const messengerHtmlOff751 = fakePanels['panel-messenger'].innerHTML;
  assert(
    resetBtnHidden751(messengerHtmlOff751) &&
      messengerHtmlOff751.indexOf('修改推送时间不会在今天自动重发') < 0,
    'S7.5.1 未开启定时推送时隐藏解锁按钮与提示'
  );

  mockSchedule751(Object.assign({}, sentStatus751, { feishuConfigured: false, todaySent: false, canResetToday: false }));
  await CM.sync.getNotifySchedule();
  CM.render.renderAll(freshState(), {});
  assert(
    resetBtnHidden751(fakePanels['panel-messenger'].innerHTML),
    'S7.5.1 飞书未配置时隐藏解锁按钮'
  );

  mockSchedule751(Object.assign({}, sentStatus751, { lastSuccessDate: '', todaySent: false, canResetToday: false }));
  await CM.sync.getNotifySchedule();
  CM.render.renderAll(freshState(), {});
  const messengerHtmlNoLock751 = fakePanels['panel-messenger'].innerHTML;
  assert(
    resetBtnHidden751(messengerHtmlNoLock751) &&
      messengerHtmlNoLock751.indexOf('修改推送时间不会在今天自动重发') < 0,
    'S7.5.1 今天没有调度锁时隐藏解锁按钮与提示'
  );

  CM.sync._configure({ available: false });
  CM.render.renderAll(freshState(), {});
  assert(
    resetBtnHidden751(fakePanels['panel-messenger'].innerHTML),
    'S7.5.1 本地后端不可用时隐藏解锁按钮'
  );
  CM.sync._configure({ available: true, resetStatus: true });

  const planDirty751 = CM.sync.scheduleResetPlan(
    { available: true, enabled: true, feishuConfigured: true, time: '08:30' }, true, '09:10');
  const planClean751 = CM.sync.scheduleResetPlan(
    { available: true, enabled: true, feishuConfigured: true, time: '08:30' }, true, '08:30');
  assert(
    planDirty751.allowed === true && planDirty751.saveFirst === true &&
      planClean751.allowed === true && planClean751.saveFirst === false,
    'S7.5.1 解锁前按草稿差异决定是否先保存'
  );

  const planFormOff752 = CM.sync.scheduleResetPlan(
    { available: true, enabled: true, feishuConfigured: true, time: '08:30' }, false, '08:30');
  const planServerOff752 = CM.sync.scheduleResetPlan(
    { available: true, enabled: false, feishuConfigured: true, time: '08:30' }, true, '08:35');
  const planNoFeishu752 = CM.sync.scheduleResetPlan(
    { available: true, enabled: true, feishuConfigured: false, time: '08:30' }, true, '08:30');
  assert(
    planFormOff752.allowed === false && planFormOff752.reason === '请先开启每日定时推送' &&
      planNoFeishu752.allowed === false,
    'S7.5.2 表单关闭定时开关或飞书未配置时不允许进入解锁确认'
  );
  assert(
    planServerOff752.allowed === true && planServerOff752.saveFirst === true,
    'S7.5.2 表单开启但服务端尚未开启时仍允许先保存草稿再确认'
  );

  mockSchedule751(sentStatus751);
  scheduleCalls751 = [];
  await CM.sync.getNotifySchedule();
  CM.render.renderAll(freshState(), {});
  assert(
    scheduleCalls751.filter((call) => call.url.indexOf('reset-today') >= 0).length === 0,
    'S7.5.1 仅渲染或取消确认时不会调用重置接口'
  );

  let resetRequest751 = null;
  window.fetch = (url, options) => {
    const method = (options && options.method) || 'GET';
    if (String(url).indexOf('/api/notify/schedule/reset-today') >= 0) {
      resetRequest751 = { method: method, body: JSON.parse(options.body) };
      return Promise.resolve(jsonResponse(200, Object.assign({}, sentStatus751, {
        ok: true, reset: true,
        warning: '当前设定时间今天已经过去，重置后也不会补发；请把推送时间改成未来 1–2 分钟后再保存。',
        todaySent: false, canResetToday: false, lastSuccessDate: '', attemptsToday: 0
      })));
    }
    return Promise.resolve(jsonResponse(200, sentStatus751));
  };
  const resetResult751 = await CM.sync.resetNotifyScheduleToday();
  assert(
    resetRequest751 && resetRequest751.method === 'POST' && resetRequest751.body.confirm === true &&
      resetResult751.ok === true && resetResult751.reset === true &&
      resetResult751.warning.indexOf('已经过去') >= 0 &&
      CM.sync.getNotifyScheduleUi().todaySent === false &&
      CM.sync.getNotifyScheduleUi().canResetToday === false,
    'S7.5.1 确认后以 confirm:true 调用重置接口，并应用新状态与过去时间 warning'
  );

  /* ---------- S7.7 统一规矩：识别结果、迁移与手动检查 ---------- */

  const legacyRulesRaw = JSON.parse(JSON.stringify(freshState()));
  delete legacyRulesRaw.messenger.alertRules;
  legacyRulesRaw.messenger.rules = [
    { id: 'r_old_note', text: '每周日复盘本周支出', enabled: true },
    { id: 'r_old_ready', text: '本月生活费余额低于 300 元时高优提醒', enabled: true },
    { id: 'r_old_off', text: '已经停用的旧规矩', enabled: false },
    { id: 'r_dup', text: '重复 ID 一', enabled: true },
    { id: 'r_dup', text: '重复 ID 二', enabled: true }
  ];
  legacyRulesRaw.messenger.alertRules = [
    { id: 'ar_1', sourceText: '本月生活费余额低于 300 元时高优提醒', metric: 'budget_remaining',
      operator: 'lt', threshold: 30000, unit: 'cent', severity: 'high', enabled: true,
      createdAt: '2026-01-02T00:00:00.000Z' },
    { id: 'ar_2', sourceText: '未来 3 天内订阅扣费', metric: 'renewal_due_within_days',
      operator: 'lte', threshold: 3, unit: 'day', severity: 'normal', enabled: false,
      createdAt: '2026-01-03T00:00:00.000Z' },
    { id: 'ar_bad', sourceText: '非法条件', metric: 'bank_balance', operator: 'lt', threshold: 100 }
  ];
  const migratedMessenger = CM.storage.normalize(legacyRulesRaw).state.messenger;
  const migratedRules = migratedMessenger.rules;
  const migratedById = {};
  migratedRules.forEach((rule) => { migratedById[rule.id] = rule; });
  assert(
    migratedMessenger.alertRules.length === 0 &&
      migratedById.r_old_note.parseStatus === 'note' && migratedById.r_old_note.condition === null &&
      migratedById.r_old_off.parseStatus === 'note' && migratedById.r_old_off.enabled === false,
    'S7.7 旧规矩缺少识别字段时补 note，偏好与原文不变'
  );
  const migratedReady = migratedRules.find((rule) => rule.text === '本月生活费余额低于 300 元时高优提醒');
  assert(
    migratedReady.id === 'r_old_ready' && migratedReady.parseStatus === 'ready' &&
      migratedReady.condition.threshold === 30000 && migratedReady.condition.severity === 'high' &&
      migratedRules.indexOf(migratedReady) === 1,
    'S7.7 旧 alertRules 迁移到同文本规矩并保留 id / 顺序 / enabled'
  );
  const migratedNew = migratedRules.find((rule) => rule.text === '未来 3 天内订阅扣费');
  assert(
    Boolean(migratedNew) && migratedNew.parseStatus === 'ready' && migratedNew.enabled === false &&
      migratedNew.condition.unit === 'day' && migratedNew.condition.threshold === 3 &&
      !migratedRules.some((rule) => rule.text === '非法条件'),
    'S7.7 无同文本的旧预警转成普通规矩，非法预警被过滤'
  );
  const migratedIds = migratedRules.map((rule) => rule.id);
  assert(
    new Set(migratedIds).size === migratedIds.length,
    'S7.7 迁移后规矩 ID 不重复'
  );

  const unifiedState = freshState();
  const baseRuleCount77 = unifiedState.messenger.rules.length;
  const readyAdd = CM.model.addRule(unifiedState, {
    text: '本月生活费余额低于 300 元时高优提醒',
    parseStatus: 'ready',
    condition: { metric: 'budget_remaining', operator: 'lt', threshold: 30000, unit: 'cent',
      severity: 'high', summary: '本月预算剩余低于 ¥300.00 时高优提醒' },
    parseMessage: '已识别为可检查条件',
    parsedAt: '2026-01-01T00:00:00.000Z'
  });
  const noteAdd = CM.model.addRule(unifiedState, {
    text: '大多数的人', parseStatus: 'note', parseMessage: '暂不支持自动判断，已作为备注保存'
  });
  const failedAdd = CM.model.addRule(unifiedState, {
    text: '每天提醒我喝水', parseStatus: 'failed', parseMessage: '识别失败，已先保存为备注'
  });
  assert(
    readyAdd.ok && readyAdd.rule.parseStatus === 'ready' && readyAdd.rule.condition.threshold === 30000 &&
      readyAdd.rule.condition.unit === 'cent' && readyAdd.rule.parseMessage === '已识别为可检查条件' &&
      readyAdd.rule.id.indexOf('r_') === 0,
    'S7.7 可触发规矩保存原文与合法 condition'
  );
  assert(
    noteAdd.ok && noteAdd.rule.parseStatus === 'note' && noteAdd.rule.condition === null &&
      failedAdd.ok && failedAdd.rule.parseStatus === 'failed' && failedAdd.rule.condition === null &&
      unifiedState.messenger.rules.length === baseRuleCount77 + 3,
    'S7.7 仅备注与识别失败都写入同一条 rules 且 condition 为 null'
  );

  const badConditionAdd = CM.model.addRule(unifiedState, {
    text: '条件非法但保留原文', parseStatus: 'ready',
    condition: { metric: 'bank_balance', operator: 'lt', threshold: 100 }
  });
  assert(
    badConditionAdd.ok && badConditionAdd.rule.parseStatus === 'note' &&
      badConditionAdd.rule.condition === null && badConditionAdd.rule.text === '条件非法但保留原文',
    'S7.7 非法 condition 降级为仅备注，原文仍保留'
  );

  const rulesBeforeReject = unifiedState.messenger.rules.length;
  const emptyRule = CM.model.addRule(unifiedState, { text: '   ', parseStatus: 'ready' });
  const longRule = CM.model.addRule(unifiedState, { text: '长'.repeat(61), parseStatus: 'note' });
  const dupRule = CM.model.addRule(unifiedState, {
    text: '大多数的人', parseStatus: 'ready',
    condition: { metric: 'today_spent', operator: 'gt', threshold: 5000, unit: 'cent', severity: 'normal' }
  });
  assert(
    emptyRule.ok === false && longRule.ok === false && dupRule.ok === false &&
      unifiedState.messenger.rules.length === rulesBeforeReject,
    'S7.7 空文本 / 超长 / 重复规矩仍被拒绝且不写入'
  );

  const removedReady = CM.model.removeRule(unifiedState, readyAdd.rule.id);
  const restoreReady = CM.model.restoreRule(unifiedState, removedReady.rule, removedReady.index);
  const restoredRule = unifiedState.messenger.rules[removedReady.index];
  assert(
    removedReady.ok && removedReady.rule.condition.threshold === 30000 && restoreReady.ok &&
      restoredRule.parseStatus === 'ready' && restoredRule.condition.threshold === 30000 &&
      restoredRule.parseMessage === '已识别为可检查条件',
    'S7.7 删除与撤销恢复后 condition / parseStatus / parseMessage 不丢失'
  );

  const reparseResult = CM.model.setRuleParseResult(unifiedState, noteAdd.rule.id, {
    parseStatus: 'ready',
    condition: { metric: 'today_spent', operator: 'gt', threshold: 5000, unit: 'cent', severity: 'normal' },
    parseMessage: '已识别为可检查条件',
    parsedAt: '2026-01-04T00:00:00.000Z'
  });
  const noteAfterReparse = unifiedState.messenger.rules.find((rule) => rule.id === noteAdd.rule.id);
  assert(
    reparseResult.ok && reparseResult.prev.parseStatus === 'note' && noteAfterReparse.parseStatus === 'ready' &&
      noteAfterReparse.condition.metric === 'today_spent' && unifiedState.messenger.rules.length === rulesBeforeReject,
    'S7.7 重新识别成功只更新解析字段，不新增规矩'
  );
  const undoReparse = CM.model.undo(unifiedState, {
    ops: [{ kind: 'rule-parse', id: noteAdd.rule.id, prev: reparseResult.prev }]
  });
  const noteAfterUndo = unifiedState.messenger.rules.find((rule) => rule.id === noteAdd.rule.id);
  assert(
    undoReparse.ok && noteAfterUndo.parseStatus === 'note' && noteAfterUndo.condition === null,
    'S7.7 重新识别失败 / 撤销后恢复旧解析状态'
  );

  const alertEvalState = freshState();
  alertEvalState.finance.monthlyBudgetCents = 100000;
  alertEvalState.finance.ledger = [{
    id: 'l_alert_1', note: 'S7.7 测试账目', amountCents: 70000, category: '餐饮',
    date: CM.seed.todayISO(0), source: 'manual'
  }];
  alertEvalState.subscriptions = [
    { id: 'sub_expired', name: '已到期会员', costCents: 1200, nextChargeDate: CM.seed.todayISO(-2), cycle: 'month' },
    { id: 'sub_today', name: '今天扣费', costCents: 900, nextChargeDate: CM.seed.todayISO(0), cycle: 'month' },
    { id: 'sub_3', name: '三天后扣费', costCents: 600, nextChargeDate: CM.seed.todayISO(3), cycle: 'month' },
    { id: 'sub_10', name: '十天后扣费', costCents: 600, nextChargeDate: CM.seed.todayISO(10), cycle: 'month' }
  ];
  function readyRuleEval(id, text, condition, enabled) {
    return {
      id: id, text: text, enabled: enabled !== false, parseStatus: 'ready',
      condition: condition, parseMessage: '已识别为可检查条件', parsedAt: '2026-01-01T00:00:00.000Z'
    };
  }
  alertEvalState.messenger.rules = [
    readyRuleEval('r_lt', '预算严格小于', { metric: 'budget_remaining', operator: 'lt', threshold: 30000, unit: 'cent', severity: 'high' }),
    readyRuleEval('r_lte', '预算小于等于', { metric: 'budget_remaining', operator: 'lte', threshold: 30000, unit: 'cent', severity: 'normal' }),
    readyRuleEval('r_today', '今日支出', { metric: 'today_spent', operator: 'gte', threshold: 70000, unit: 'cent', severity: 'normal' }),
    readyRuleEval('r_month', '本月支出', { metric: 'month_spent', operator: 'gt', threshold: 69999, unit: 'cent', severity: 'normal' }),
    readyRuleEval('r_renew', '订阅临期', { metric: 'renewal_due_within_days', operator: 'lte', threshold: 3, unit: 'day', severity: 'high' }),
    readyRuleEval('r_off', '停用条件', { metric: 'month_spent', operator: 'gt', threshold: 1, unit: 'cent', severity: 'normal' }, false),
    { id: 'r_note', text: '大多数的人', enabled: true, parseStatus: 'note', condition: null, parseMessage: '仅备注', parsedAt: '' },
    { id: 'r_fail', text: '每天提醒我喝水', enabled: true, parseStatus: 'failed', condition: null, parseMessage: '识别失败', parsedAt: '' }
  ];
  const evalBefore = JSON.stringify(alertEvalState);
  const evalResults = CM.model.evaluateAlertRules(alertEvalState);
  const resultById = {};
  evalResults.forEach((item) => { resultById[item.ruleId] = item; });
  assert(
    evalResults.length === 8 && resultById.r_lt.matched === false && resultById.r_lte.matched === true &&
      resultById.r_lt.actual === 30000 && resultById.r_lte.actual === 30000,
    'S7.7 预算剩余等于阈值时 lt 不命中、lte 命中（整数分）'
  );
  assert(
    resultById.r_today.matched === true && resultById.r_today.actual === 70000 &&
      resultById.r_month.matched === true && resultById.r_month.actual === 70000,
    'S7.7 今日支出与本月支出按现有汇总口径评估'
  );
  assert(
    resultById.r_renew.matched === true && resultById.r_renew.evidence.length === 3 &&
      resultById.r_renew.actual === -2 && resultById.r_renew.evidence[0].name === '已到期会员' &&
      resultById.r_renew.actualText.indexOf('已到期会员 已到期') >= 0,
    'S7.7 订阅预警包含已到期与未来 N 天内订阅证据'
  );
  assert(
    resultById.r_off.skipped === true && resultById.r_off.actualText === '已停用，未检查' &&
      resultById.r_note.skipped === true && resultById.r_note.actualText === '仅备注，未检查' &&
      resultById.r_fail.skipped === true && resultById.r_fail.actualText === '识别失败，未检查' &&
      JSON.stringify(alertEvalState) === evalBefore,
    'S7.7 停用 / 仅备注 / 识别失败都不参与命中，评估器不写 state'
  );

  const noSubState = freshState();
  noSubState.subscriptions = [];
  noSubState.messenger.rules = [
    readyRuleEval('r_no_sub', '未来 3 天内订阅扣费', { metric: 'renewal_due_within_days', operator: 'lte', threshold: 3, unit: 'day', severity: 'normal' })
  ];
  const noSubResult = CM.model.evaluateAlertRules(noSubState)[0];
  assert(
    noSubResult.matched === false && noSubResult.actual === null &&
      noSubResult.evidence.length === 0 && noSubResult.actualText === '暂无订阅',
    'S7.7 没有订阅时订阅条件不命中且不报错'
  );

  const negativeState = freshState();
  negativeState.finance.monthlyBudgetCents = 1000;
  negativeState.finance.ledger = [{
    id: 'l_alert_neg', note: 'S7.7 超支', amountCents: 60000, category: '餐饮',
    date: CM.seed.todayISO(0), source: 'manual'
  }];
  negativeState.subscriptions = [];
  negativeState.messenger.rules = [
    readyRuleEval('r_neg', '余额为负', { metric: 'budget_remaining', operator: 'lt', threshold: 100, unit: 'cent', severity: 'normal' })
  ];
  const negativeResult = CM.model.evaluateAlertRules(negativeState)[0];
  assert(
    negativeResult.actual === -59000 && negativeResult.matched === true,
    'S7.7 预算剩余为负数时仍按整数分比较'
  );

  const unifiedRenderState = freshState();
  unifiedRenderState.messenger.rules = [
    readyRuleEval('r_render_1', '本月生活费余额低于 300 元时高优提醒',
      { metric: 'budget_remaining', operator: 'lt', threshold: 30000, unit: 'cent', severity: 'high' }),
    { id: 'r_render_2', text: '大多数的人', enabled: true, parseStatus: 'note', condition: null,
      parseMessage: '暂不支持自动判断，已作为备注保存', parsedAt: '' },
    { id: 'r_render_3', text: '每天提醒我喝水', enabled: true, parseStatus: 'failed', condition: null,
      parseMessage: '识别失败，已先保存为备注', parsedAt: '' }
  ];
  CM.render.renderAll(unifiedRenderState, { ruleUi: { busy: false, busyId: '', results: null } });
  const unifiedHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    unifiedHtml.indexOf('id="ruleText"') >= 0 && unifiedHtml.indexOf('id="ruleAddBtn"') >= 0 &&
      unifiedHtml.indexOf('id="alertRuleText"') < 0 && unifiedHtml.indexOf('id="alertParseForm"') < 0 &&
      unifiedHtml.indexOf('id="alertDraftCard"') < 0,
    'S7.7 只有统一规矩入口，旧独立预警表单不再出现'
  );
  assert(
    unifiedHtml.indexOf('可触发') >= 0 && unifiedHtml.indexOf('仅备注') >= 0 &&
      unifiedHtml.indexOf('识别失败') >= 0 &&
      unifiedHtml.indexOf('本月预算剩余 &lt; ¥300.00') >= 0 &&
      unifiedHtml.indexOf('data-rule-reparse="r_render_3"') >= 0 &&
      unifiedHtml.indexOf('id="alertCheckBtn"') >= 0 &&
      unifiedHtml.indexOf('id="patrolEnabled"') >= 0 &&
      unifiedHtml.indexOf('id="patrolRunBtn"') >= 0 &&
      unifiedHtml.indexOf('「可触发」当前只支持手动检查') >= 0,
    'S7.7 规矩列表渲染可触发 / 仅备注 / 识别失败标签、条件与重新识别按钮'
  );

  const unifiedResults = CM.model.evaluateAlertRules(unifiedRenderState);
  CM.render.renderAll(unifiedRenderState, { ruleUi: { busy: false, busyId: '', results: unifiedResults } });
  const unifiedResultHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    unifiedResultHtml.indexOf('id="alertCheckResults"') >= 0 &&
      unifiedResultHtml.indexOf('未检查') >= 0 && unifiedResultHtml.indexOf('当前未命中') >= 0,
    'S7.7 手动检查结果展示命中 / 未命中 / 未检查状态'
  );

  const unifiedBusyHtmlState = freshState();
  unifiedBusyHtmlState.messenger.rules = [];
  CM.render.renderAll(unifiedBusyHtmlState, { ruleUi: { busy: true, busyId: '', results: null } });
  const busyHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    busyHtml.indexOf('id="ruleAddBtn" disabled') >= 0 && busyHtml.indexOf('识别中…') >= 0,
    'S7.7 识别中禁用添加按钮并显示识别中'
  );
  CM.render.renderAll(unifiedBusyHtmlState, {
    ruleUi: { busy: false, busyId: '', results: CM.model.evaluateAlertRules(unifiedBusyHtmlState) }
  });
  assert(
    fakePanels['panel-messenger'].innerHTML.indexOf('暂无可以自动检查的条件，普通备注仍会进入每日简报') >= 0,
    'S7.7 没有可触发条件时检查结果给出明确提示'
  );

  const escapeRuleState = freshState();
  escapeRuleState.messenger.rules = [{
    id: 'r_escape', text: '余额"低于"<300>元', enabled: true, parseStatus: 'ready',
    condition: { metric: 'budget_remaining', operator: 'lt', threshold: 30000, unit: 'cent',
      severity: 'normal', summary: '摘要<img src=x onerror=alert(1)>' },
    parseMessage: '备注"引号"', parsedAt: ''
  }];
  CM.render.renderAll(escapeRuleState, { ruleUi: { busy: false, busyId: '', results: null } });
  const escapeHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    escapeHtml.indexOf('余额&quot;低于&quot;&lt;300&gt;元') >= 0 &&
      escapeHtml.indexOf('摘要&lt;img src=x onerror=alert(1)&gt;') >= 0 &&
      escapeHtml.indexOf('<img src=x') < 0 &&
      escapeHtml.indexOf('备注&quot;引号&quot;') >= 0,
    'S7.7 规矩原文 / summary / parseMessage 都转义，不产生属性注入'
  );

  const unifiedBriefState = freshState();
  unifiedBriefState.messenger.rules = [
    readyRuleEval('r_brief_ready', '本月生活费余额低于 300 元时高优提醒',
      { metric: 'budget_remaining', operator: 'lt', threshold: 30000, unit: 'cent', severity: 'high' }),
    { id: 'r_brief_note', text: '每周日复盘本周支出', enabled: true, parseStatus: 'note', condition: null, parseMessage: '', parsedAt: '' },
    { id: 'r_brief_off', text: '停用的规矩不该出现', enabled: false, parseStatus: 'note', condition: null, parseMessage: '', parsedAt: '' }
  ];
  const unifiedBriefTexts = CM.render.briefLines(unifiedBriefState);
  const unifiedBriefJoined = unifiedBriefTexts.join('\n');
  const unifiedConditionText = CM.model.alertRuleText(unifiedBriefState.messenger.rules[0].condition);
  assert(
    unifiedBriefJoined.indexOf('本月生活费余额低于 300 元时高优提醒') >= 0 &&
      unifiedBriefJoined.indexOf('每周日复盘本周支出') >= 0 &&
      unifiedBriefJoined.indexOf('停用的规矩不该出现') < 0 &&
      unifiedBriefJoined.indexOf(unifiedConditionText) < 0 &&
      unifiedBriefJoined.split('本月生活费余额低于 300 元时高优提醒').length === 2,
    'S7.7 每日简报仍只包含启用规矩原文，不追加 condition 摘要'
  );

  /* ---------- S7.8 静默时段编辑与飞书自动巡检入口 ---------- */
  const dndState = freshState();
  dndState.messenger.dnd = { start: '22:00', end: '08:00' };
  const dndSaved = CM.model.setDnd(dndState, '23:15', '07:45');
  assert(
    dndSaved.ok === true && dndState.messenger.dnd.start === '23:15' &&
      dndState.messenger.dnd.end === '07:45' && dndSaved.prev.start === '22:00' && dndSaved.prev.end === '08:00',
    'S7.8 setDnd 保存合法时间并返回旧值供撤销'
  );
  assert(
    CM.model.setDnd(dndState, '25:00', '07:45').ok === false &&
      CM.model.setDnd(dndState, '23:15', '7:45').ok === false &&
      dndState.messenger.dnd.start === '23:15',
    'S7.8 setDnd 拒绝非法 HH:MM，原静默时段不变'
  );
  const dndSame = CM.model.setDnd(dndState, '09:00', '09:00');
  assert(
    dndSame.ok === true && CM.model.isSilentTime('09:00', '09:00', '09:00') === false &&
      CM.model.isSilentTime('23:15', '07:45', '02:00') === true &&
      CM.model.isSilentTime('23:15', '07:45', '12:00') === false,
    'S7.8 起止相同视为不静默，跨零点沿用现有判定'
  );
  const dndUndo = CM.model.undo(dndState, { ops: [{ kind: 'dnd-change', prev: dndSaved.prev }] });
  assert(
    dndUndo && dndState.messenger.dnd.start === '22:00' && dndState.messenger.dnd.end === '08:00',
    'S7.8 dnd-change 撤销恢复旧静默时段'
  );

  const patrolRenderState = freshState();
  CM.sync._configure({ available: false });
  CM.render.renderAll(patrolRenderState, { ruleUi: { busy: false, busyId: '', results: null } });
  const patrolHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    patrolHtml.indexOf('id="dndForm"') >= 0 && patrolHtml.indexOf('id="dndStart"') >= 0 &&
      patrolHtml.indexOf('id="dndEnd"') >= 0 && patrolHtml.indexOf('id="dndSaveBtn"') >= 0 &&
      patrolHtml.indexOf('静默时段作用于本地早报与自动预警') >= 0 &&
      patrolHtml.indexOf('每日定时简报不读取该静默设置') >= 0,
    'S7.8 静默时段可编辑，并说明只作用于早报与自动预警（S7.1 日报不变）'
  );
  assert(
    patrolHtml.indexOf('id="patrolEnabled"') >= 0 && patrolHtml.indexOf('id="patrolRunBtn"') >= 0 &&
      patrolHtml.indexOf('id="patrolResetBtn"') >= 0 &&
      patrolHtml.indexOf('立即巡检并推送（会真实发送飞书）') >= 0 &&
      patrolHtml.indexOf('手动检查可触发条件') >= 0 &&
      patrolHtml.indexOf('本地 Node 后端不可用') >= 0 &&
      patrolHtml.indexOf('仅刷新页面不能恢复') >= 0,
    'S7.8 自动巡检区域渲染开关 / 真实发送 / 重置按钮，并在后端不可用时给出中文原因'
  );
  CM.sync._configure({ available: true });
  CM.render.renderAll(patrolRenderState, { ruleUi: { busy: false, busyId: '', results: null } });
  const patrolHtmlReady = fakePanels['panel-messenger'].innerHTML;
  assert(
    patrolHtmlReady.indexOf('飞书 Webhook 未配置') >= 0 &&
      patrolHtmlReady.indexOf('CAMPUSMATE_FEISHU_WEBHOOK') >= 0 &&
      patrolHtmlReady.indexOf('需本机 Node 服务保持运行') >= 0 &&
      patrolHtmlReady.indexOf('>飞书未配置<') >= 0,
    'S7.8 飞书未配置时给出配置提示，并说明自动巡检需本机 Node 服务运行'
  );
  CM.sync._configure({ available: false });

  /* ---------- S7.8.1 立即巡检业务失败不能当作成功 ---------- */
  CM.sync._configure({ available: true });
  window.fetch = () => Promise.resolve(jsonResponse(200, {
    ok: false,
    error: '飞书预警推送失败（本地账目未受影响）',
    patrol: { counts: { matched: 1, sent: 0, deferred: 0, skipped: 0 } }
  }));
  const patrolFailRes = CM.sync.runAlertPatrolNow();
  const patrolFailPayload = await patrolFailRes;
  window.fetch = () => Promise.resolve(jsonResponse(200, {
    ok: true,
    patrol: { counts: { matched: 1, sent: 1, deferred: 0, skipped: 0 } },
    status: { ok: true, enabled: true, feishuConfigured: true, pendingCount: 0, rules: [] }
  }));
  const patrolOkPayload = await CM.sync.runAlertPatrolNow();
  const patrolUiAfterOk = CM.sync.getAlertPatrolUi();
  assert(
    patrolFailPayload.ok === false && patrolFailPayload.data.ok === false &&
      patrolFailPayload.error.indexOf('飞书预警推送失败') >= 0 &&
      patrolOkPayload.ok === true && patrolUiAfterOk.enabled === true,
    'S7.8.1 立即巡检 HTTP 200 + ok:false 归为失败并保留错误文案，真正成功才返回 ok:true'
  );
  CM.sync._configure({ available: false });

  /* ---------- S7.8.2 频率配置、结果折叠与本地时间 ---------- */
  const localStamp = new Date(2026, 4, 20, 7, 10).toISOString();
  assert(
    CM.render.formatLocalMinute(localStamp) === '2026-05-20 07:10' &&
      CM.render.formatLocalMinute('') === '' &&
      CM.render.formatLocalMinute('not-a-date') === '',
    'S7.8.2 巡检 ISO 时间按浏览器本地时间格式化为 YYYY-MM-DD HH:mm'
  );
  assert(
    CM.model.parsePatrolMinutes(1) === 1 && CM.model.parsePatrolMinutes(1440) === 1440 &&
      CM.model.parsePatrolMinutes('7') === 7 && CM.model.parsePatrolMinutes(0) === null &&
      CM.model.parsePatrolMinutes(1.5) === null && CM.model.parsePatrolMinutes('abc') === null &&
      CM.model.parsePatrolMinutes(1441) === null,
    'S7.8.2 巡检间隔 / 冷却前端只接受 1–1440 的整数分钟'
  );

  const collapseState = freshState();
  const collapseResults = CM.model.evaluateAlertRules(collapseState);
  CM.render.renderAll(collapseState, {
    ruleUi: { busy: false, busyId: '', results: collapseResults, resultsCollapsed: false }
  });
  const collapseOpenHtml = fakePanels['panel-messenger'].innerHTML;
  CM.render.renderAll(collapseState, {
    ruleUi: { busy: false, busyId: '', results: collapseResults, resultsCollapsed: true }
  });
  const collapseShutHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    collapseOpenHtml.indexOf('id="alertResultsToggle"') >= 0 &&
      collapseOpenHtml.indexOf('aria-expanded="true"') >= 0 &&
      collapseOpenHtml.indexOf('收起结果 ▲') >= 0 &&
      collapseOpenHtml.indexOf('aria-controls="alertCheckResults"') >= 0 &&
      collapseOpenHtml.indexOf('id="alertCheckResults" role="status">') >= 0,
    'S7.8.2 有检查结果时显示折叠按钮并默认展开'
  );
  assert(
    collapseShutHtml.indexOf('aria-expanded="false"') >= 0 &&
      collapseShutHtml.indexOf('展开结果 ▼') >= 0 &&
      collapseShutHtml.indexOf('id="alertCheckResults" role="status" hidden') >= 0 &&
      collapseShutHtml.indexOf('id="alertCheckBtn"') >= 0 &&
      collapseShutHtml.indexOf('可触发 ') >= 0,
    'S7.8.2 折叠后隐藏结果容器，但保留检查按钮与可触发统计'
  );
  CM.render.renderAll(collapseState, { ruleUi: { busy: false, busyId: '', results: null } });
  assert(
    fakePanels['panel-messenger'].innerHTML.indexOf('id="alertResultsToggle"') < 0,
    'S7.8.2 没有检查结果时不显示折叠按钮'
  );

  CM.render.renderAll(collapseState, { ruleUi: { busy: false, busyId: '', results: null } });
  const defaultRepeatHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    defaultRepeatHtml.indexOf('id="patrolRepeat"') >= 0 &&
      defaultRepeatHtml.indexOf('id="patrolRepeat" checked') < 0 &&
      defaultRepeatHtml.indexOf('持续命中时按冷却重复提醒') >= 0 &&
      defaultRepeatHtml.indexOf('关闭时仅在新命中时提醒；开启后条件持续成立也会按冷却重复发送') >= 0,
    'S7.8.3 持续命中重复提醒复选框默认关闭并带说明'
  );

  CM.sync._configure({ available: true });
  window.fetch = () => Promise.resolve(jsonResponse(200, {
    ok: true, enabled: true, feishuConfigured: true, intervalMinutes: 7, cooldownMinutes: 45,
    repeatWhileMatched: true, pendingCount: 0, rules: []
  }));
  const freqSaveRes = await CM.sync.saveAlertPatrol(7, 45, true);
  const freqUi = CM.sync.getAlertPatrolUi();
  CM.render.renderAll(collapseState, { ruleUi: { busy: false, busyId: '', results: null } });
  const freqHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    freqSaveRes.ok === true && freqUi.intervalMinutes === 7 && freqUi.cooldownMinutes === 45 &&
      freqUi.repeatWhileMatched === true &&
      freqHtml.indexOf('id="patrolInterval"') >= 0 && freqHtml.indexOf('id="patrolCooldown"') >= 0 &&
      freqHtml.indexOf('id="patrolConfigBtn"') >= 0 &&
      freqHtml.indexOf('value="7"') >= 0 && freqHtml.indexOf('value="45"') >= 0 &&
      freqHtml.indexOf('min="1"') >= 0 && freqHtml.indexOf('max="1440"') >= 0 &&
      freqHtml.indexOf('id="patrolRepeat" checked') >= 0 &&
      freqHtml.indexOf('演示调试可设 1 分钟') >= 0 &&
      freqHtml.indexOf('每 7 分钟由本机 Node 进程巡检一次') >= 0,
    'S7.8.2 保存成功后用服务端返回值刷新频率输入框与说明文案'
  );

  window.fetch = () => Promise.resolve(jsonResponse(400, { ok: false, error: 'repeatWhileMatched 必须是布尔值' }));
  const repeatFailRes = await CM.sync.saveAlertPatrol(7, 45, true);
  assert(
    repeatFailRes.ok === false && repeatFailRes.status === 400 &&
      repeatFailRes.error.indexOf('布尔值') >= 0 &&
      CM.sync.getAlertPatrolUi().repeatWhileMatched === true,
    'S7.8.3 重复提醒保存失败返回后端错误，不回滚或污染已保存值'
  );
  CM.sync._configure({ available: false });

  /* ---------- S7.8.5 新增可触发规则后的巡检提示 ---------- */
  const hintUiReady = { available: true, enabled: true, feishuConfigured: true, repeatWhileMatched: false };
  const hintReadyText = CM.render.newRulePatrolHint(hintUiReady, 'ready');
  const hintRepeatText = CM.render.newRulePatrolHint(
    { available: true, enabled: true, feishuConfigured: true, repeatWhileMatched: true }, 'ready'
  );
  assert(
    hintReadyText.indexOf('新规则会在下一次自动巡检时建立基线') >= 0 &&
      hintReadyText.indexOf('立即巡检并推送') >= 0 &&
      hintReadyText.indexOf('持续命中重复提醒') < 0 &&
      hintRepeatText.indexOf('持续命中重复提醒开启时，达到冷却后也会自动提醒') >= 0 &&
      CM.render.newRulePatrolHint(hintUiReady, 'note') === '' &&
      CM.render.newRulePatrolHint(hintUiReady, 'failed') === '' &&
      CM.render.newRulePatrolHint({ available: false, enabled: true, feishuConfigured: true }, 'ready') === '' &&
      CM.render.newRulePatrolHint({ available: true, enabled: false, feishuConfigured: true }, 'ready') === '' &&
      CM.render.newRulePatrolHint({ available: true, enabled: true, feishuConfigured: false }, 'ready') === '',
    'S7.8.5 只有巡检开启、飞书已配置且规则 ready 时才生成一次性提示'
  );

  CM.render.renderAll(collapseState, {
    ruleUi: { busy: false, busyId: '', results: null, patrolHint: hintRepeatText }
  });
  const hintHtml = fakePanels['panel-messenger'].innerHTML;
  CM.render.renderAll(collapseState, {
    ruleUi: { busy: false, busyId: '', results: null, patrolHint: '' }
  });
  const hintDismissedHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    hintHtml.indexOf('id="patrolNewRuleHint"') >= 0 &&
      hintHtml.indexOf('id="patrolHintDismiss"') >= 0 &&
      hintHtml.indexOf('知道了') >= 0 &&
      hintHtml.indexOf('新规则会在下一次自动巡检时建立基线') >= 0 &&
      hintHtml.indexOf('id="ruleForm"') < hintHtml.indexOf('id="patrolNewRuleHint"') &&
      hintHtml.indexOf('id="patrolNewRuleHint"') < hintHtml.indexOf('class="rule-list"') &&
      hintDismissedHtml.indexOf('id="patrolNewRuleHint"') < 0,
    'S7.8.5 提示位于规矩表单之后、列表之前，关闭后重新 render 不复活'
  );

  /* ---------- 本月生活费预算编辑 ---------- */
  const budgetState = freshState();
  const budgetBefore = budgetState.finance.monthlyBudgetCents;
  const budgetSaved = CM.model.setMonthlyBudget(budgetState, '2345.67');
  const budgetSame = CM.model.setMonthlyBudget(budgetState, '2345.67');
  const budgetInvalid = ['0', '-1', '1.234', 'abc', '1000000.01'].map(function (value) {
    return CM.model.setMonthlyBudget(budgetState, value);
  });
  assert(
    budgetSaved.ok === true && budgetSaved.unchanged === false &&
      budgetSaved.prev === budgetBefore && budgetSaved.budgetCents === 234567 &&
      budgetState.finance.monthlyBudgetCents === 234567 &&
      CM.render.derive(budgetState).budget === 234567,
    '预算合法金额可更新，并立即影响派生预算'
  );
  assert(
    budgetSame.ok === true && budgetSame.unchanged === true &&
      budgetInvalid.every(function (item) { return item.ok === false && typeof item.error === 'string'; }) &&
      budgetState.finance.monthlyBudgetCents === 234567,
    '预算 0 / 负数 / 三位小数 / 非数字 / 超上限被拒绝且原值不变'
  );
  CM.model.undo(budgetState, { ops: [{ kind: 'budget-change', prevCents: budgetBefore }] });
  assert(
    budgetState.finance.monthlyBudgetCents === budgetBefore,
    'budget-change 撤销恢复原月预算'
  );
  CM.render.renderAll(budgetState, { ruleUi: { busy: false, busyId: '', results: null } });
  const budgetHtml = fakePanels['panel-status'].innerHTML;
  assert(
    budgetHtml.indexOf('id="budgetForm"') >= 0 &&
      budgetHtml.indexOf('id="budgetAmount"') >= 0 &&
      budgetHtml.indexOf('id="budgetSaveBtn"') >= 0 &&
      budgetHtml.indexOf('inputmode="decimal"') >= 0 &&
      budgetHtml.indexOf('value="' + (budgetBefore / 100).toFixed(2) + '"') >= 0 &&
      budgetHtml.indexOf('修改本月生活费预算') >= 0,
    '状态页渲染预算编辑表单并显示当前元金额'
  );

  /* ---------- S7.9.2 巡检关闭态视觉文案与小票入口下线 ---------- */
  const patrolOffState = freshState();
  CM.sync._configure({ available: true });
  window.fetch = () => Promise.resolve(jsonResponse(200, {
    ok: true, enabled: false, feishuConfigured: true, intervalMinutes: 5, cooldownMinutes: 30,
    repeatWhileMatched: false, pendingCount: 0, rules: []
  }));
  await CM.sync.getAlertPatrol();
  CM.render.renderAll(patrolOffState, { ruleUi: { busy: false, busyId: '', results: null } });
  const patrolOffHtml = fakePanels['panel-messenger'].innerHTML;
  assert(
    patrolOffHtml.indexOf('自动巡检当前关闭，不会按间隔自动执行') >= 0 &&
      patrolOffHtml.indexOf('仍可点击「立即巡检并推送」手动验证') >= 0 &&
      patrolOffHtml.indexOf('先保存频率，再勾选开启自动巡检') >= 0 &&
      patrolOffHtml.indexOf('>自动巡检已关闭<') >= 0 &&
      patrolOffHtml.indexOf('id="patrolRunBtn" disabled') < 0 &&
      patrolOffHtml.indexOf('id="patrolConfigBtn" disabled') < 0,
    'S7.9.2 巡检关闭只作为状态徽章，给出可手动验证文案且不禁用巡检与频率控件'
  );
  CM.sync._configure({ available: false });

  const receiptState = freshState();
  receiptState.finance.ledger.push({
    id: 'l_receipt_history', date: CM.seed.todayISO(0), amountCents: 990,
    category: '餐饮', source: 'receipt', note: '历史小票账目'
  });
  CM.render.renderAll(receiptState, { ruleUi: { busy: false, busyId: '', results: null } });
  const receiptHtml = fakePanels['panel-quests'].innerHTML;
  assert(
    receiptHtml.indexOf('id="receiptParseBtn"') < 0 &&
      receiptHtml.indexOf('id="receiptInput"') < 0 &&
      receiptHtml.indexOf('id="ocrBtn"') < 0 &&
      receiptHtml.indexOf('id="ocrFile"') < 0 &&
      receiptHtml.indexOf('小票模拟识别') < 0 &&
      receiptHtml.indexOf('小票 OCR 识别') < 0 &&
      receiptHtml.indexOf('历史小票账目') >= 0 &&
      receiptHtml.indexOf('小票模拟') >= 0,
    'S7.9.2 道具账本页小票识别入口已下线，历史 receipt 来源仍正常展示'
  );

  /* ---------- S8.1 本机集成配置中心渲染断言 ---------- */
  const integrationGroups = {
    llm: { configured: true, pendingRestart: false, baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', visionModel: '', hasApiKey: true },
    feishu: { configured: false, pendingRestart: true, hasWebhook: true, hasSecret: false },
    qq: { configured: false, pendingRestart: false, appId: '1024', groupOpenId: '', hasAppSecret: true },
    wechat: { configured: false, pendingRestart: false, enabled: false, baseUrl: 'https://ilinkai.weixin.qq.com' }
  };
  const integrationCtx = {
    ruleUi: { busy: false, busyId: '', results: null },
    integrationUi: {
      available: true, loaded: true, busyGroup: '', restartRequired: true,
      groups: integrationGroups, drafts: {}, clear: {},
      notice: { group: 'feishu', text: '保存失败：飞书 Webhook 域名非法', tone: 'error' }
    }
  };
  const integrationState = freshState();
  CM.render.renderAll(integrationState, integrationCtx);
  const integrationSaveHtml = fakePanels['panel-save'].innerHTML;
  const integrationMessengerHtml = fakePanels['panel-messenger'].innerHTML;
  const integrationAllHtml = integrationSaveHtml + integrationMessengerHtml;
  assert(
    CM.render.INTEGRATION_ORDER.length === 4 &&
      CM.render.INTEGRATION_ORDER.every(function (group) {
        return integrationSaveHtml.indexOf('data-integration-group="' + group + '"') >= 0;
      }) &&
      ['llm', 'feishu', 'qq', 'wechat'].every(function (group) {
        return integrationAllHtml.indexOf('data-integration-goto="' + group + '"') >= 0;
      }),
    'S8.1 集成配置渲染四个分组，并在传令鸟卡片提供四个上下文跳转入口'
  );
  assert(
    integrationSaveHtml.indexOf('data-integration-field="visionModel"') < 0 &&
      integrationSaveHtml.indexOf('视觉模型') < 0 &&
      integrationSaveHtml.indexOf('小票 OCR') < 0 &&
      integrationSaveHtml.indexOf('data-integration-field="model"') >= 0 &&
      integrationSaveHtml.indexOf('文本模型') >= 0,
    'S8.2 集成配置 LLM 区域不再展示视觉模型，仍保留文本模型字段'
  );
  const passwordTags = integrationSaveHtml.match(/<input[^>]*type="password"[^>]*>/g) || [];
  assert(
    passwordTags.length >= 4 &&
      passwordTags.every(function (tag) { return tag.indexOf('value=') < 0; }) &&
      integrationSaveHtml.indexOf('已配置，留空表示不修改') >= 0 &&
      integrationSaveHtml.indexOf('未配置') >= 0 &&
      integrationSaveHtml.indexOf('保存本组配置') >= 0,
    'S8.1 密钥输入框为 password 且不含真实值，占位文案区分已配置 / 未配置'
  );
  assert(
    integrationSaveHtml.indexOf('>已配置<') >= 0 &&
      integrationSaveHtml.indexOf('>需重启生效<') >= 0 &&
      integrationSaveHtml.indexOf('>未配置<') >= 0,
    'S8.1 分组状态显示已配置 / 需重启生效 / 未配置'
  );
  assert(
    integrationSaveHtml.indexOf('保存失败：飞书 Webhook 域名非法') >= 0 &&
      integrationSaveHtml.indexOf('is-error') >= 0 &&
      CM.render.INTEGRATION_RESTART_NOTE.indexOf('Ctrl+C') >= 0 &&
      CM.render.INTEGRATION_RESTART_NOTE.indexOf('node server/index.js') >= 0 &&
      integrationSaveHtml.indexOf('target="_blank"') >= 0 &&
      integrationSaveHtml.indexOf('rel="noopener noreferrer"') >= 0,
    'S8.1 保存失败展示服务端中文错误，重启说明与官方引导链接存在'
  );

  CM.render.renderAll(freshState(), {
    ruleUi: { busy: false, busyId: '', results: null },
    integrationUi: {
      available: true, loaded: true, busyGroup: '', restartRequired: false,
      groups: integrationGroups, drafts: {}, clear: { llm: ['apiKey'] },
      notice: { group: '', text: '', tone: '' }
    }
  });
  const clearedSecretHtml = fakePanels['panel-save'].innerHTML;
  const clearedSecretTag = /<input[^>]*id="integration-llm-apiKey"[^>]*>/.exec(clearedSecretHtml);
  assert(
    Boolean(clearedSecretTag) && clearedSecretTag[0].indexOf('disabled') < 0 &&
      clearedSecretHtml.indexOf('placeholder="保存后将清空，输入新值可取消"') >= 0 &&
      clearedSecretHtml.indexOf('>取消清除<') >= 0 &&
      clearedSecretHtml.indexOf('data-integration-hint-field="apiKey">保存后将清空该字段<') >= 0,
    'S8.1.1 清除态密钥框仍可输入（非禁用），并显示取消清除与清空提示'
  );

  CM.render.renderAll(freshState(), {
    ruleUi: { busy: false, busyId: '', results: null },
    integrationUi: { available: false, loaded: true, groups: null, drafts: {}, clear: {}, notice: { group: '', text: '', tone: '' } }
  });
  const integrationOfflineHtml = fakePanels['panel-save'].innerHTML;
  assert(
    integrationOfflineHtml.indexOf('需启动本机 Node 服务后才能写入 .env') >= 0 &&
      integrationOfflineHtml.indexOf('不会把配置写进 localStorage 冒充已保存') >= 0 &&
      integrationOfflineHtml.indexOf('data-integration-group=') < 0,
    'S8.1 后端不可用时显示 .env 写入降级提示，不渲染表单也不写 localStorage'
  );

  /* ---------- S8.3 静态演示源码与本机完整版入口 ---------- */
  assert(
    CM.render.SOURCE_LINKS.repo === 'https://github.com/Jun516/campusmate' &&
      CM.render.SOURCE_LINKS.zip === 'https://github.com/Jun516/campusmate/archive/refs/heads/main.zip' &&
      CM.render.SOURCE_LINKS.readme === 'https://github.com/Jun516/campusmate/blob/main/campusmate/README.md',
    'S8.3 源码仓库、ZIP 下载与本机部署说明地址正确'
  );
  const sourceAnchors = integrationOfflineHtml.match(/<a class="[^"]*source-link[^"]*"[^>]*>/g) || [];
  assert(
    sourceAnchors.length === 3 &&
      integrationOfflineHtml.indexOf('>GitHub 源码</a>') >= 0 &&
      integrationOfflineHtml.indexOf('>下载源码 ZIP</a>') >= 0 &&
      integrationOfflineHtml.indexOf('>本机部署说明</a>') >= 0 &&
      sourceAnchors.every(function (tag) {
        return tag.indexOf('target="_blank"') >= 0 && tag.indexOf('rel="noopener noreferrer"') >= 0;
      }),
    'S8.3 存档设置提供三个源码外链，文案正确且均在新标签页安全打开'
  );
  assert(
    integrationOfflineHtml.indexOf('数据只保存在浏览器 localStorage') >= 0 &&
      integrationOfflineHtml.indexOf('不会上传到 GitHub，也不会包含在下载包里') >= 0 &&
      integrationOfflineHtml.indexOf('ZIP 是源码包，不是 exe 安装包') >= 0 &&
      integrationOfflineHtml.indexOf('Node.js 22.5+') >= 0 &&
      integrationOfflineHtml.indexOf('部署步骤看 README') >= 0 &&
      integrationOfflineHtml.indexOf('不提供 Windows 安装包、云端演示、公网多用户版或一键部署') >= 0,
    'S8.3 明确说明静态数据边界、源码包性质、Node.js 版本要求与能力边界'
  );
  assert(
    integrationOfflineHtml.indexOf('真实保存 .env、飞书/QQ/微信配置和 SQLite 同步需要下载本机完整版') >= 0 &&
      integrationOfflineHtml.indexOf('id="integrationSourceHint"') >= 0 &&
      integrationOfflineHtml.indexOf('>下载源码 ZIP</a>') >= 0 &&
      integrationOfflineHtml.indexOf('>本机部署说明</a>') >= 0,
    'S8.3 集成配置降级提示附近提供轻量本机完整版入口'
  );

  const leakState = freshState();
  leakState.integrationConfig = { apiKey: 'sk-should-not-persist', webhook: 'https://open.feishu.cn/secret' };
  const leakNorm = CM.storage.normalize(leakState);
  assert(
    !Object.prototype.hasOwnProperty.call(leakNorm.state, 'integrationConfig') &&
      JSON.stringify(leakNorm.state).indexOf('sk-should-not-persist') < 0,
    'S8.1 集成配置不进入 normalize 后的业务 state'
  );

  console.log(`\n${passed} assertions passed`);
})().catch((err) => {
  console.error('FAILED', err && err.stack ? err.stack : err);
  process.exit(1);
});
