/**
 * P1–P5 回归：性别口径统一、隐藏旧报名取消、项目设置人数兼容、项目权威来源、关联键保护
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ✅ ${name}`); }
  catch (error) { results.push({ name, ok: false }); console.error(`  ❌ ${name}\n     ${error.message}`); }
}

function createEnv(initial = {}, withEventsSetting = false) {
  const storage = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  const Store = {
    read: (key, fallback = null) => (storage.has(key) ? JSON.parse(storage.get(key)) : fallback),
    write: (key, value) => { storage.set(key, JSON.stringify(value)); return value; },
    patchMemory: (key, value) => { storage.set(key, JSON.stringify(value)); return value; },
    onReady: cb => { cb(); return () => {}; },
  };
  const listeners = [];
  const ctx = vm.createContext({
    console, Store, Date, Math, JSON, Object, Array, String, Number, Set, Map, Promise, Error,
    URLSearchParams, TextEncoder, TextDecoder, Uint8Array, Uint32Array, DataView, Blob, setTimeout,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
    addEventListener() {},
    confirm: () => true,
    Layout: { init() {} },
    showToast: msg => { ctx.__toasts = ctx.__toasts || []; ctx.__toasts.push(msg); },
    alert: msg => { ctx.__alerts = ctx.__alerts || []; ctx.__alerts.push(msg); },
  });
  ctx.globalThis = ctx;
  ctx.window = ctx;
  const elements = {};
  const getEl = id => {
    if (!elements[id]) elements[id] = {
      id, value: '', innerHTML: '', hidden: false, style: {}, checked: false,
      focus() {}, remove() {}, appendChild() {}, addEventListener() {},
    };
    return elements[id];
  };
  ctx.document = {
    getElementById: getEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    createElement: () => ({ click() {}, remove() {}, style: {}, appendChild() {} }),
    body: { appendChild() {}, addEventListener() {} },
  };
  const load = (file, filename) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename });
  load('js/meet-model.js', 'meet-model.js');
  load('js/meet-arrange-engine.js', 'meet-arrange-engine.js');
  load('js/registration-template.js', 'registration-template.js');
  load('js/registration-manager.js', 'registration-manager.js');
  if (withEventsSetting) load('js/events-setting.js', 'events-setting.js');
  return { ctx, Store, getEl, listeners };
}

const baseMeet = {
  id: 'm1', name: '2026秋季校运会', startDate: '2026-10-10', endDate: '2026-10-11',
  rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
  events: [
    { id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'male', group: '径赛' },
    { id: 'e2', name: '200米', type: 'track', participation: 'individual', gender: 'female', group: '径赛' },
    { id: 'e3', name: '跳远', type: 'field', participation: 'individual', gender: 'mixed', group: '田赛' },
    { id: 'e4', name: '4×100米接力', type: 'track', participation: 'team', gender: 'mixed', group: '径赛' },
  ],
  groups: [{ id: 'g1', name: '一二年级' }],
  units: [{ id: 'u1', name: '一年级一班', groupId: 'g1' }],
  athletes: [
    { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', className: '一年级一班', grade: 1 },
    { id: 'a2', name: '李四', gender: 'female', unitId: 'u1', className: '一年级一班', grade: 1 },
  ],
  registrations: [], heats: [], referees: {}, schedule: null, results: {}, eventFormats: {},
};
const container = meet => ({ version: 2, currentMeetId: 'm1', meets: [meet] });

await test('① P1 性别口径：normalizeGenderGroup 全别名归一到 male/female/mixed', () => {
  const { ctx } = createEnv();
  const norm = ctx.MeetModel.normalizeGenderGroup;
  ['男', '男子', '男子组', 'male', 'M', 'm', '1', ''].forEach(v => assert.equal(norm(v), 'male', `${v} → male`));
  ['女', '女子', '女子组', 'female', 'F', 'f', '2'].forEach(v => assert.equal(norm(v), 'female', `${v} → female`));
  ['混合', 'both', 'mixed', '男女', '混合组'].forEach(v => assert.equal(norm(v), 'mixed', `${v} → mixed`));
  assert.equal(ctx.MeetArrangeEngine.normalizeGenderGroup('女子组'), 'female');
  assert.equal(ctx.MeetArrangeEngine.normalizeGender('女子组'), '女子组');
  assert.equal(ctx.MeetArrangeEngine.normalizeGender('both'), '混合组');
  assert.equal(ctx.MeetArrangeEngine.eventIdentity('100米', '女子组', 1), '1|female|100米');
});

await test('② P1 导入含「女子组」的报名表 → 编排中女运动员只出现在女子项目', () => {
  const meet = JSON.parse(JSON.stringify(baseMeet));
  meet.rules.maxEventsPerPerson = 3;
  meet.events.forEach(ev => { ev.gender = 'mixed'; });
  const { ctx } = createEnv({ pe_sports_meet_v1: container(meet) });
  const rows = [
    ['单位', '班级', '姓名', '性别', '学号', '100米', '200米', '跳远'],
    ['一年级一班', '一年级一班', '张三', '男子组', '20260101', '1', '', '1'],
    ['一年级一班', '一年级一班', '李四', '女子组', '20260102', '1', '1', '1'],
  ];
  const report = ctx.RegistrationManager.parseRegistrationSheet(rows);
  assert.equal(report.errors.length, 0, `导入不应报错：${report.errors.join('；')}`);
  assert.equal(report.athletes.find(a => a.name === '李四').gender, 'female');
  assert.ok(report.registrations.every(r => ['male', 'female', 'mixed'].includes(r.genderGroup)),
    '导入报名统一写标准性别值');
  const femaleRegs = report.registrations.filter(r => r.genderGroup === 'female');
  assert.equal(femaleRegs.length, 3, '李四的 3 项报名均为 female');

  const arranged = ctx.MeetArrangeEngine.buildArrangement({
    athletes: report.athletes, registrations: report.registrations, events: meet.events,
  }, {});
  const femaleEntries = arranged.entries.filter(e => e.genderGroup === 'female');
  const maleEntries = arranged.entries.filter(e => e.genderGroup === 'male');
  assert.ok(femaleEntries.length > 0 && maleEntries.length > 0, '男女项目应各自独立成组');
  const femaleIds = new Set(femaleEntries.flatMap(e => e.participantIds || []));
  const maleIds = new Set(maleEntries.flatMap(e => e.participantIds || []));
  const lisi = report.athletes.find(a => a.name === '李四').id;
  const zhangsan = report.athletes.find(a => a.name === '张三').id;
  assert.ok(femaleIds.has(lisi) && !maleIds.has(lisi), '女运动员只能出现在女子项目');
  assert.ok(maleIds.has(zhangsan) && !femaleIds.has(zhangsan), '男运动员只能出现在男子项目');
});

await test('③ P1 旧数据 genderGroup="女子组" 读取自动转换，不再被编排进男子项目', () => {
  const meet = JSON.parse(JSON.stringify(baseMeet));
  meet.athletes = [
    { id: 'a1', name: '张三', gender: 'male', grade: 1 },
    { id: 'a2', name: '李四', gender: '', grade: 1 },
  ];
  meet.registrations = [
    { id: 'r1', athleteId: 'a1', eventName: '100米', genderGroup: '男子组', eventType: 'track' },
    { id: 'r2', athleteId: 'a2', eventName: '100米', genderGroup: '女子组', eventType: 'track' },
  ];
  const { ctx } = createEnv({ pe_sports_meet_v1: container(meet) });
  const rosters = ctx.MeetArrangeEngine.getUniqueEventRosters(meet);
  assert.ok(rosters.some(r => r.genderGroup === 'female' && r.athleteIds.includes('a2')),
    '旧「女子组」报名读取时应归一为 female');
  assert.ok(!rosters.some(r => r.genderGroup === 'male' && r.athleteIds.includes('a2')),
    '旧「女子组」报名不得混进男子项目');
});

await test('④ P2 已删除项目可见可取消，不参与限报；有效项目超限提示具体项目', () => {
  const meet = JSON.parse(JSON.stringify(baseMeet));
  meet.registrations = [
    { id: 'r1', athleteId: 'a1', eventName: '100米', projectId: 'e1' },
    { id: 'r2', athleteId: 'a1', eventName: '200米', projectId: 'e2' },
    { id: 'r3', athleteId: 'a1', eventName: '已删除的旧项目', projectName: '已删除的旧项目' },
  ];
  const { ctx, Store, getEl } = createEnv({ pe_sports_meet_v1: container(meet) });
  const mgr = ctx.RegistrationManager;
  getEl('regAthleteGender').value = 'male';
  mgr.openAthleteModal('a1');
  const html = getEl('regAthleteEventsBox').innerHTML;
  assert.ok(html.includes('已报名 · 已删除项目') && html.includes('已删除项目')
    && /value="已删除的旧项目"[^>]*checked/.test(html), '已删除项目必须显示并可取消');
  assert.ok(html.includes('已报名 · 当前性别筛选未显示') && /value="200米"[^>]*checked/.test(html),
    '性别隐藏项目必须显示并可取消');
  const fill = () => {
    getEl('regAthleteName').value = '张三';
    getEl('regAthleteUnit').value = 'u1';
    getEl('regAthleteClass').value = '一年级一班';
    getEl('regAthleteNo').value = '20260101';
    getEl('regAthleteBib').value = '101';
    getEl('regAthleteGroup').value = 'g1';
  };
  fill();
  mgr.submitAthlete({ preventDefault() {} });
  assert.ok(!(ctx.__toasts || []).some(t => t.includes('限报')), '已删除项目不占个人名额');
  let regs = Store.read('pe_sports_meet_v1').meets[0].registrations.filter(r => r.athleteId === 'a1');
  assert.deepEqual(new Set(regs.map(r => r.eventName)), new Set(['100米', '200米', '已删除的旧项目']));

  // 取消已删除项目后保存即移除
  mgr.openAthleteModal('a1');
  mgr.toggleAthleteProject({ value: '已删除的旧项目', checked: false, dataset: { team: '0' } });
  fill();
  mgr.submitAthlete({ preventDefault() {} });
  regs = Store.read('pe_sports_meet_v1').meets[0].registrations.filter(r => r.athleteId === 'a1');
  assert.deepEqual(new Set(regs.map(r => r.eventName)), new Set(['100米', '200米']));

  // 再勾选跳远应被限报拦截，并列出已选具体项目
  mgr.openAthleteModal('a1');
  const blocked = { value: '跳远', checked: true, dataset: { team: '0' } };
  mgr.toggleAthleteProject(blocked);
  assert.equal(blocked.checked, false);
  assert.ok((ctx.__toasts || []).some(t => t.includes('限报 2 项') && t.includes('100米') && t.includes('200米')),
    '超限时提示应列出具体已选项目');
});

await test('⑤ P3 项目设置人数：projectId 改名归属、旧 events[]/projectName 均统计，且与总览/编排一致', () => {
  const meet = JSON.parse(JSON.stringify(baseMeet));
  meet.events = [
    { id: 'e1', name: '100米（已改名）', type: 'track', participation: 'individual', gender: 'mixed', group: '径赛' },
    { id: 'e2', name: '跳远', type: 'field', participation: 'individual', gender: 'mixed', group: '田赛' },
  ];
  meet.registrations = [
    { id: 'r1', athleteId: 'a1', projectId: 'e1', eventName: '100米' },          // 改名后按 id 归属
    { id: 'r2', athleteId: 'a2', projectName: '100米（已改名）' },                 // 旧 projectName
    { id: 'r3', athleteId: 'a2', events: ['跳远'] },                             // 旧 events 数组
    { id: 'r4', athleteId: 'a1', eventName: '已删除的项目' },                      // 已删除项目不计入现有项目
  ];
  const { ctx } = createEnv({ pe_sports_meet_v1: container(meet) }, true);
  const stat = id => ctx.getEventStats(ctx.getCurrentEvents().find(e => e.id === id));
  assert.equal(stat('e1').registrationCount, 2, '改名后按 projectId 应统计 2 人');
  assert.equal(stat('e2').registrationCount, 1, '旧 events[] 结构应统计 1 人');
  const rosters = ctx.MeetArrangeEngine.getUniqueEventRosters(meet);
  assert.ok(rosters.length >= 2, '编排应能识别同样项目');
  const overview = ctx.MeetModel.computeOverview(meet);
  assert.equal(overview.totals.totalEvents, 2, '总览项目数应与项目设置一致');
});

await test('⑥ P4 项目数据源：meet.events 优先，内置库与自定义库仅兜底，修改属性立即同步', () => {
  const meet = JSON.parse(JSON.stringify(baseMeet));
  meet.events = [
    { id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'female', group: '径赛' },
    { id: 'e5', name: '自定义障碍赛', type: 'field', participation: 'team', gender: 'male', group: '田赛' },
  ];
  const { ctx, Store } = createEnv({ pe_sports_meet_v1: container(meet) });
  Store.write('pe_sports_meet_events_v1', [
    { id: 'old1', name: '100米', gender: 'male', relay: false },
    { id: 'old2', name: '旧项目库项目', gender: 'female', relay: false },
  ]);
  const opts = ctx.getTemplateEventOptions();
  const byName = name => opts.find(e => e.name.toLowerCase() === name.toLowerCase());
  assert.equal(byName('100米').gender, 'female', '项目设置性别应覆盖旧项目库和内置库');
  assert.deepEqual(Array.from(byName('100米').genders), ['女子'], '模板导出只出女子行');
  assert.equal(byName('自定义障碍赛').relay, true, '项目设置参赛方式应同步到模板');
  assert.equal(byName('自定义障碍赛').type, 'field', '项目设置类型应同步到模板');
  assert.equal(byName('旧项目库项目'), undefined, '当前赛事有项目时旧项目库不作为并列来源');
  assert.equal(opts.filter(e => e.name === '100米').length, 1, '同名项目不得出现两套属性');
  const picker = ctx.RegistrationManager.getEventOptions();
  assert.equal(picker.find(e => e.name === '100米').gender, 'female', '报名弹窗应与项目设置一致');
  assert.equal(picker.find(e => e.name === '100米').participation, 'individual');
  assert.equal(ctx.RegistrationManager.projectMatchesGender(picker.find(e => e.name === '100米'), 'male'), false);
  assert.equal(ctx.RegistrationManager.projectMatchesGender(picker.find(e => e.name === '100米'), 'female'), true);
});

await test('⑦ P5 关联键纳入首轮 core / 启动保护，且版本仲裁与逐场合并保持有效', () => {
  const supa = require(path.join(ROOT, 'lib/supabase.js'));
  const schema = require(path.join(ROOT, 'lib/store-schema.js'));
  const storeSrc = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
  ['pe_sports_meet_v1', 'pe_sports_meet_events_v1', 'pe_meet_template_config_v1', 'sportsMeetTitle'].forEach(key => {
    assert.ok(supa.CORE_READ_KEYS.includes(key), `${key} 应在首轮 core 读取`);
    assert.ok(schema.STORE_SCHEMA[key], `${key} 应有云端表映射`);
    assert.ok(new RegExp(`'${key}'`).test(storeSrc.slice(storeSrc.indexOf('const BOOT_GUARDED_KEYS'), storeSrc.indexOf('const KB_INTEGRITY_KEY'))),
      `${key} 应在启动保护名单`);
  });
  const cloud = { version: 2, currentMeetId: 'm1', meets: [baseMeet] };
  const stale = { version: 2, currentMeetId: 'm1', meets: [] };
  const meta = { rev: 7, updatedAt: '2026-12-25T09:00:00.000Z', deviceId: 'dev-A' };
  assert.equal(supa.versionStale(meta, meta, cloud, stale).stale, true, '旧缓存不得覆盖云端');
});

const failed = results.filter(r => !r.ok);
console.log(`\n性别与项目统一回归 ${results.length} 项，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项`);
if (failed.length) process.exit(1);
