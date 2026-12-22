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

for (const file of ['seed.js', 'parser.js', 'model.js', 'render.js', 'storage.js']) {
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

const migrated = CM.storage.normalize(migratedInput);
assert(migrated.state.schemaVersion === 3, '旧存档迁移到 schema v3');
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
assert(prefKept.state.schemaVersion === 3, 'normalize 输出 schema v3');

const v2State = freshState();
delete v2State.preferences;
v2State.schemaVersion = 2;
const v2Norm = CM.storage.normalize(v2State);
assert(
  v2Norm.state.preferences.confirmOptionalWrites === true && v2Norm.state.schemaVersion === 3,
  'v2 存档迁移时补默认确认偏好并升到 v3'
);

console.log(`\n${passed} assertions passed`);
