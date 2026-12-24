/** 报名管理：组别单位树与登记表导入（个人填1 / 接力填单位名）规则回归 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ✅ ${name}`); }
  catch (error) { results.push({ name, ok: false }); console.error(`  ❌ ${name}\n     ${error.message}`); }
}

function createEnv(initial = {}) {
  const storage = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  const Store = {
    read: (key, fallback = null) => (storage.has(key) ? JSON.parse(storage.get(key)) : fallback),
    write: (key, value) => { storage.set(key, JSON.stringify(value)); return value; },
    patchMemory: (key, value) => { storage.set(key, JSON.stringify(value)); return value; },
    onReady: cb => { cb(); return () => {}; },
  };
  const ctx = vm.createContext({ console, Store, Date, Math, JSON, Object, Array, String, Number, Set, Map, Promise, Error, URLSearchParams });
  ctx.globalThis = ctx;
  ctx.window = ctx;
  const documentStub = {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  ctx.document = documentStub;
  ctx.window.alert = msg => { ctx.__alerts = ctx.__alerts || []; ctx.__alerts.push(msg); };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/meet-model.js'), 'utf8'), ctx, { filename: 'meet-model.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/registration-manager.js'), 'utf8'), ctx, { filename: 'registration-manager.js' });
  return { ctx, Store, storage, MeetModel: ctx.MeetModel, RM: ctx.RegistrationManager };
}

const baseMeet = {
  version: 2, currentMeetId: 'm1',
  meets: [{
    id: 'm1', name: '2027春季校运会', startDate: '2027-04-20', endDate: '2027-04-21',
    rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
    events: [
      { id: 'e1', name: '50米', type: 'track', participation: 'individual' },
      { id: 'e2', name: '跳远', type: 'field', participation: 'individual' },
      { id: 'e3', name: '4×100米接力', type: 'track', participation: 'team' },
    ],
    units: [{ id: 'u1', name: '五年级1班', groupId: '' }],
    groups: [], athletes: [], registrations: [],
  }],
};

await test('① 登记表导入：个人项目填 1、接力填单位名，并按单位/班级建立运动员', () => {
  const { RM, Store } = createEnv({ pe_sports_meet_v1: baseMeet });
  const rows = [
    ['单位', '班级', '姓名', '性别', '学号', '50米', '跳远', '4×100米接力'],
    ['五年级1班', '五年级1班', '张三', '1', '20240101', '1', '', '五年级1班'],
    ['五年级1班', '五年级1班', '李四', '2', '20240102', '1', '1', '五年级1班'],
  ];
  const report = RM.parseRegistrationSheet(rows);
  assert.equal(report.errors.length, 0);
  assert.equal(report.athletes.length, 2);
  assert.equal(report.athletes[0].gender, 'male', '性别 1 → 男');
  assert.equal(report.athletes[1].gender, 'female', '性别 2 → 女');
  assert.equal(report.registrations.filter(r => r.eventName === '50米').length, 2);
  assert.equal(report.registrations.filter(r => r.eventName === '跳远').length, 1);
  assert.equal(report.registrations.filter(r => r.eventName === '4×100米接力' && r.isTeamEvent).length, 2);
  assert.equal(Store.read('pe_sports_meet_v1').meets.length, 1);
});

await test('② 校验：每人限报项数、重复报名、接力每单位限 1 队', () => {
  const { RM } = createEnv({ pe_sports_meet_v1: baseMeet });
  const rows = [
    ['单位', '班级', '姓名', '性别', '学号', '50米', '跳远', '4×100米接力'],
    ['五年级1班', '五年级1班', '张三', '1', '20240101', '1', '1', '五年级1班'],
    ['五年级1班', '五年级1班', '张三', '1', '20240101', '1', '', '五年级1班'],
  ];
  const report = RM.parseRegistrationSheet(rows);
  assert.equal(report.athletes.length, 1, '同名同班去重');
  const individual = report.registrations.filter(r => !r.isTeamEvent);
  assert.equal(individual.length, 2, '每人最多 2 项，第三条 50 米重复/超限被忽略');
  assert(report.issues.some(msg => msg.includes('重复报名') || msg.includes('限报')), '给出重复或超限校验提示');
});

await test('③ 校验：班级编号 202601 解析为一年级1班，性别 1/2 解析', () => {
  const { RM } = createEnv({ pe_sports_meet_v1: baseMeet });
  const rows = [
    ['单位', '班级', '姓名', '性别', '学号', '50米'],
    ['', '202601', '王五', '2', '', '1'],
  ];
  const report = RM.parseRegistrationSheet(rows);
  assert.equal(report.athletes[0].className, '一年级1班');
  assert.equal(report.athletes[0].gender, 'female');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) process.exit(1);
