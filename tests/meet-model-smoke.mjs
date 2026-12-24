/** 多赛事数据模型、迁移、沿用、总览与 Store 容器仲裁回归测试 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ✅ ${name}`); }
  catch (error) { results.push({ name, ok: false, error }); console.error(`  ❌ ${name}\n     ${error.message}`); }
}

function createEnv(initial = null) {
  const storage = new Map();
  if (initial !== null) storage.set('pe_sports_meet_v1', initial);
  const Store = {
    read: (key, fallback = null) => (storage.has(key) ? JSON.parse(JSON.stringify(storage.get(key))) : fallback),
    write: (key, value) => { storage.set(key, JSON.parse(JSON.stringify(value))); return value; },
    writeCritical: async (key, value) => { storage.set(key, JSON.parse(JSON.stringify(value))); return { ok: true }; },
    patchMemory: (key, value) => { storage.set(key, JSON.parse(JSON.stringify(value))); return value; },
    onReady: cb => { cb(); return () => {}; },
  };
  const ctx = vm.createContext({ console, Store, Date, Math, JSON, Object, Array, String, Number, Set, Map, Promise, URLSearchParams, Error });
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/meet-model.js'), 'utf8'), ctx, { filename: 'meet-model.js' });
  return { ctx, Store, storage, MeetModel: ctx.MeetModel };
}

const legacyMeet = () => ({
  athletes: [{ id: 'a1', name: '张三', className: '五年级1班', gender: 'male' }],
  registrations: [{ id: 'r1', athleteId: 'a1', eventName: '50米' }],
  heats: [{ eventName: '50米', round: 1 }],
  laneCount: 4,
  referees: { 总裁判: '李老师' },
  schedule: { version: 1, settings: { date: '2026-05-01' }, entries: [{ eventName: '50米', startAt: '08:00' }] },
  results: { '50米': { entries: [{ athleteId: 'a1', bestValue: '8.2', points: 7 }] } },
  eventFormats: {},
});

await test('① 旧单场数据自动迁移为默认赛事，报名/编排/日程/成绩/裁判零丢失', () => {
  const { MeetModel, storage } = createEnv(legacyMeet());
  const container = MeetModel.readContainer();
  assert.equal(container.version, 2);
  assert.equal(container.meets.length, 1);
  const m = container.meets[0];
  assert.equal(m.athletes.length, 1);
  assert.equal(m.registrations.length, 1);
  assert.equal(m.heats.length, 1);
  assert.equal(m.referees.总裁判, '李老师');
  assert.equal(m.schedule.entries.length, 1);
  assert.equal(m.results['50米'].entries[0].bestValue, '8.2');
  assert.equal(storage.has('pe_sports_meet_v1'), true, '读取迁移不能写回 Store');
  assert.deepEqual(storage.get('pe_sports_meet_v1'), legacyMeet(), '磁盘上的旧数据未被读取改写');
});

await test('② 新建赛事并进入，返回列表可见多届；切换赛事按 id 读写互不串场', () => {
  const { MeetModel } = createEnv(legacyMeet());
  const created = MeetModel.createMeet({ name: '2027春季校运会', startDate: '2027-04-20', endDate: '2027-04-21', location: '操场' });
  assert.equal(created.ok, true);
  assert.equal(MeetModel.listMeets().length, 2);
  assert.equal(MeetModel.getCurrentMeet().name, '2027春季校运会');
  assert.equal(MeetModel.getCurrentMeet().athletes.length, 0, '新赛事报名为空');

  MeetModel.writeCurrent({ athletes: [{ id: 'b1', name: '李四', className: '六年级1班' }] });
  assert.equal(MeetModel.getCurrentMeet().athletes.length, 1);

  const oldId = MeetModel.listMeets().find(m => m.name !== '2027春季校运会').id;
  MeetModel.selectMeet(oldId);
  assert.equal(MeetModel.getCurrentMeet().athletes[0].name, '张三', '切回旧赛事读到旧报名');
  assert.equal(MeetModel.getCurrentMeet().registrations.length, 1);
  MeetModel.selectMeet(created.meet.id);
  assert.equal(MeetModel.getCurrentMeet().athletes[0].name, '李四', '切回新赛事读到新报名');
});

await test('③ 沿用历史赛事只复制项目/赛制/限报规则，不复制报名编排成绩裁判', () => {
  const { MeetModel } = createEnv({
    ...legacyMeet(),
    id: 'm_prev', name: '2026校运会', startDate: '2026-05-01', endDate: '2026-05-02',
    events: [{ name: '50米', type: 'track', participation: 'individual' }, { name: '跳远', type: 'field', participation: 'individual' }],
    rules: { maxEventsPerPerson: 3, maxPerUnitPerEvent: 4, maxTeamsPerEvent: 2 },
  });
  const inherited = MeetModel.createMeet({
    name: '2027春季校运会', startDate: '2027-04-20', endDate: '2027-04-21',
    inheritFrom: 'm_prev', rules: { maxEventsPerPerson: 3, maxPerUnitPerEvent: 4, maxTeamsPerEvent: 2 },
  });
  assert.equal(inherited.ok, true);
  const next = inherited.meet;
  assert.equal(next.events.length, 2, '带出 2 个项目');
  assert.equal(next.rules.maxEventsPerPerson, 3, '带出限报规则');
  assert.equal(next.rules.inheritFrom, 'm_prev');
  assert.equal(next.athletes.length, 0);
  assert.equal(next.registrations.length, 0);
  assert.equal(next.heats.length, 0);
  assert.equal(Object.keys(next.results).length, 0);
  assert.equal(Object.keys(next.referees).length, 0);
});

await test('④ 删除一届赛事不影响另一届数据', () => {
  const { MeetModel } = createEnv(legacyMeet());
  const created = MeetModel.createMeet({ name: '2027春季校运会', startDate: '2027-04-20', endDate: '2027-04-21' });
  MeetModel.writeCurrent({ athletes: [{ id: 'b1', name: '李四' }] });
  const removed = MeetModel.deleteMeet(created.meet.id);
  assert.equal(removed.ok, true);
  assert.equal(MeetModel.listMeets().length, 1);
  const remaining = MeetModel.getCurrentMeet();
  assert.equal(remaining.athletes[0].name, '张三', '另一届报名仍完整');
  assert.equal(remaining.registrations.length, 1);
});

await test('⑤ 总览进度数字与实际项目/单位/报名/编排/成绩一致', () => {
  const { MeetModel } = createEnv({
    events: [{ name: '50米' }, { name: '跳远' }],
    groups: [], units: [{ id: 'u1', name: '五年级1班' }, { id: 'u2', name: '五年级2班' }],
    athletes: [
      { id: 'a1', name: '张三', className: '五年级1班' },
      { id: 'a2', name: '李四', className: '五年级2班' },
    ],
    registrations: [{ id: 'r1', athleteId: 'a1', eventName: '50米' }],
    schedule: { version: 1, settings: {}, entries: [
      { eventName: '50米', startAt: '08:00', round: 1 },
    ] },
    heats: [],
    results: {},
  });
  const o = MeetModel.computeOverview(MeetModel.getCurrentMeet());
  const card = id => o.cards.find(c => c.id === id);
  assert.equal(card('events').done, 2);
  assert.equal(card('units').done, 2);
  assert.equal(card('registration').done, 2, '两班均有报名');
  assert.equal(card('schedule').done, 1);
  assert.equal(card('schedule').total, 1);
  assert.equal(card('heats').done, 1, '50米已编排');
  assert.equal(card('heats').total, 2);
  assert.equal(card('results').done, 0);
  assert.equal(o.firstIncomplete.id, 'heats', '按赛前→比赛→赛后顺序，最先未完成为首轮编排');
});

await test('⑥ Store 多赛事容器逐场合并：禁止旧缓存抹掉整场赛事或清空某场报名', () => {
  // 用真实 js/store.js 的 _mergeMeetData / _mergeMeetContainer 验证
  const storage = new Map();
  const fakeLocal = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
  };
  const ctx = vm.createContext({
    console, Promise, Object, Array, String, Number, Boolean, Set, Map, Date, Error, JSON, Math,
    setTimeout, clearTimeout, localStorage: fakeLocal,
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    EventTarget: class EventTarget { addEventListener() {} dispatchEvent() {} },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    location: { origin: 'http://localhost', search: '', hash: '', href: 'http://localhost/' },
    navigator: { onLine: true },
    document: { addEventListener() {}, visibilityState: 'visible' },
  });
  ctx.globalThis = ctx;
  ctx.window = ctx;
  ctx.self = ctx;
  ctx.dispatchEvent = () => {};
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8'), ctx, { filename: 'store.js' });
  const Store = ctx.Store;
  const m1 = { ...legacyMeet(), id: 'm1', name: '2026校运会' };
  const m2 = { ...legacyMeet(), id: 'm2', name: '2027校运会', athletes: [{ id: 'x', name: '王五' }] };
  Store.cache.set('pe_sports_meet_v1', { version: 2, currentMeetId: 'm2', meets: [m1, m2] });
  const merged = Store._mergeMeetData('pe_sports_meet_v1', { version: 2, currentMeetId: 'm1', meets: [m1] });
  assert.equal(merged.meets.length, 2, '旧缓存只含 1 场，不能抹掉另一场');
  assert.equal(Store._countOf(merged), 2);
  assert.throws(() => Store._mergeMeetData('pe_sports_meet_v1', {
    version: 2, currentMeetId: 'm1',
    meets: [{ ...m1, athletes: [] }, m2],
  }), /已阻止用空数据覆盖/, '不能把某场已有报名写成空');
});

await test('⑦ 旧单场数据迁移 id 稳定可复现，点击「进入」不再误报赛事不存在', () => {
  const { MeetModel } = createEnv(legacyMeet());
  const ids = new Set();
  for (let i = 0; i < 5; i++) {
    ids.add(MeetModel.listMeets()[0].id);
  }
  assert.equal(ids.size, 1, '多次读取旧数据得到同一个赛事 id');
  const id = [...ids][0];
  assert.equal(typeof id, 'string', 'id 为字符串');
  assert(MeetModel.getMeet(id), '按列表 id 可查到赛事');
  assert.equal(MeetModel.getMeet(id).id, id, 'getMeet 返回同一赛事');
});

await test('⑧ 云端真实旧数据兼容：日期/地点缺省不报错，反推项目列表不显示项目 0', () => {
  const raw = {
    heats: [], results: [], laneCount: 4, schedule: null,
    athletes: [{ id: 'a1', name: '张三', className: '二年级1', gender: 'male' }],
    registrations: [
      { id: 'r1', athleteId: 'a1', eventName: '50米', genderGroup: 'male' },
      { id: 'r2', athleteId: 'a1', eventName: '跳远', genderGroup: 'male' },
    ],
    referees: { '50米': [{ name: '邓老师' }] },
  };
  const { MeetModel } = createEnv(raw);
  const listed = MeetModel.listMeets()[0];
  assert(listed.eventsCount >= 2, `从报名反推出 ${listed.eventsCount} 个项目，不显示项目 0`);
  assert.equal(listed.athletesCount, 1);
  assert.equal(listed.registrationsCount, 2);
  assert.equal(listed.unitsCount, 1, '从班级反推单位数');
  const meet = MeetModel.getMeet(listed.id);
  assert.equal(meet.referees['50米'][0].name, '邓老师', '裁判数据原样保留');
  assert.equal(meet.startDate, '');  // 无日期字段不臆造
  assert.equal(meet.location, '');
});

await test('⑨ 旧字段别名映射：start/end/date/projectList/judges 兼容', () => {
  const raw = {
    start: '2026-10-20', end: '2026-10-21', date: '2026-10-20', place: '操场',
    title: '2026年秋季校运会',
    projectList: ['50米', '跳远'],
    judges: { '50米': ['王老师'] },
    athletes: [], registrations: [],
  };
  const { MeetModel } = createEnv(raw);
  const meet = MeetModel.getCurrentMeet();
  assert.equal(meet.name, '2026年秋季校运会');
  assert.equal(meet.startDate, '2026-10-20');
  assert.equal(meet.endDate, '2026-10-21');
  assert.equal(meet.location, '操场');
  assert.equal(meet.events.length, 2, 'projectList 映射到项目列表');
  assert.deepEqual(meet.referees, { '50米': ['王老师'] }, 'judges 映射到裁判');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) process.exit(1);
