/** 报名表按单位批量导出（zip/xlsx、动态项目列、接力 Sheet、超报标红）与新模板导入回归 */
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

const baseMeet = {
  version: 2, currentMeetId: 'm1',
  meets: [{
    id: 'm1', name: '2026秋季校运会', startDate: '2026-10-10', endDate: '2026-10-11',
    rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
    events: [
      { id: 'e1', name: '100米', type: 'track', participation: 'individual' },
      { id: 'e2', name: '跳远', type: 'field', participation: 'individual' },
      { id: 'e3', name: '4×100米接力', type: 'track', participation: 'team' },
    ],
    groups: [{ id: 'g1', name: '一二年级' }],
    units: [
      { id: 'u1', name: '一年级一班', groupId: 'g1' },
      { id: 'u2', name: '一年级二班', groupId: 'g1' },
    ],
    athletes: [
      { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', studentNo: '20260101', groupId: 'g1' },
      { id: 'a2', name: '李四', gender: 'female', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', studentNo: '20260102', groupId: 'g1' },
    ],
    registrations: [], heats: [], referees: {}, schedule: null,
  }],
};

function createEnv(initial = {}) {
  const storage = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  const Store = {
    read: (key, fallback = null) => (storage.has(key) ? JSON.parse(storage.get(key)) : fallback),
    write: (key, value) => { storage.set(key, JSON.stringify(value)); return value; },
    patchMemory: (key, value) => { storage.set(key, JSON.stringify(value)); return value; },
    onReady: cb => { cb(); return () => {}; },
  };
  const downloads = [];
  const linkStub = { click() { downloads.push(this.download); }, remove() {} };
  const ctx = vm.createContext({
    console, Store, Date, Math, JSON, Object, Array, String, Number, Set, Map, Promise, Error,
    URLSearchParams, TextEncoder, TextDecoder, Uint8Array, Uint32Array, DataView, Blob,
    setTimeout,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
    addEventListener() {},
    document: {
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement: () => ({ ...linkStub, style: {} }),
      body: { appendChild() {}, addEventListener() {} },
    },
  });
  ctx.globalThis = ctx;
  ctx.window = ctx;
  ctx.alert = msg => { ctx.__alerts = ctx.__alerts || []; ctx.__alerts.push(msg); };
  ctx.showToast = msg => { ctx.__toasts = ctx.__toasts || []; ctx.__toasts.push(msg); };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/meet-model.js'), 'utf8'), ctx, { filename: 'meet-model.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/registration-template.js'), 'utf8'), ctx, { filename: 'registration-template.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/registration-manager.js'), 'utf8'), ctx, { filename: 'registration-manager.js' });
  const elements = {};
  const getEl = id => {
    if (!elements[id]) elements[id] = { id, value: '', innerHTML: '', hidden: false, style: {}, focus() {}, remove() {}, appendChild() {} };
    return elements[id];
  };
  getEl('registrationManagerModalRoot');
  getEl('regTreeMenuRoot');
  ctx.document.getElementById = id => getEl(id);
  ctx.document.createElement = () => ({ ...linkStub, style: {}, appendChild() {} });
  return { ctx, Store, storage, downloads, getEl };
}

await test('① 单单位工作簿：标题/规则/参赛单位/动态项目列/条件格式/接力 Sheet', () => {
  const { ctx } = createEnv({ pe_sports_meet_v1: baseMeet });
  const meet = ctx.MeetModel.getCurrentMeet();
  const workbook = ctx.buildUnitRegistrationWorkbook({ meet, unit: meet.units[0], events: meet.events, athletes: meet.athletes });
  assert.equal(workbook.sheets.length, 2);
  const personal = workbook.sheets[0];
  assert.equal(personal.name, '个人项目');
  assert.match(personal.rows[0][0], /2026秋季校运会.*每人限报 2 项.*每项限报 3 人.*每单位每项限报 1 队/);
  assert.equal(personal.rows[1][0], '参赛单位：一年级一班');
  assert.equal(personal.rows[2].slice(0, 6).join('|'), '姓名|参赛类别|学号|100米|跳远');
  assert.equal(personal.rows[3][0], '张三');
  assert.equal(personal.rows[4][0], '李四');
  assert.ok(personal.conditionalFormattings.length >= 3, '包含超人数与超项数标红规则');
  assert.ok(personal.conditionalFormattings.some(rule => rule.formula.includes('>3')));
  assert.ok(personal.conditionalFormattings.some(rule => rule.formula.includes('>2')));
  const relay = workbook.sheets[1];
  assert.equal(relay.name, '接力与集体');
  assert.equal(relay.rows[2].join('|'), '项目|运动员1|运动员2|运动员3|运动员4');
  assert.equal(relay.rows[3][0], '4×100米接力');
});

await test('② 批量导出：多单位打包 zip，单单位直接下载 xlsx，文件名清晰', () => {
  const { ctx, downloads } = createEnv({ pe_sports_meet_v1: baseMeet });
  const meet = ctx.MeetModel.getCurrentMeet();
  const all = ctx.downloadUnitRegistrationSheets({ meet, units: meet.units, events: meet.events });
  assert.equal(all.ok, true);
  assert.equal(all.count, 2);
  assert.match(all.fileName, /2026秋季校运会_报名表_2份\.zip$/);
  assert.equal(downloads[0], all.fileName);
  const single = ctx.downloadUnitRegistrationSheets({ meet, units: [meet.units[0]], events: meet.events });
  assert.equal(single.count, 1);
  assert.equal(single.fileName, '2026秋季校运会_一年级一班_报名表.xlsx');
});

await test('③ 新模板导入：标题+参赛单位+表头+参赛类别+接力 Sheet，含限报校验', () => {
  const { ctx } = createEnv({ pe_sports_meet_v1: baseMeet });
  const personalRows = [
    ['2026秋季校运会 · 报名表（每人限报 2 项，每项限报 3 人，每单位每项限报 1 队）'],
    ['参赛单位：一年级一班'],
    ['姓名', '参赛类别', '学号', '100米', '跳远'],
    ['王五', '男', '20260105', '1', '1'],
    ['赵六', '女', '20260106', '√', ''],
  ];
  const relayRows = [
    ['2026秋季校运会 · 报名表'], ['参赛单位：一年级一班'],
    ['项目', '1队', '2队', '3队'], ['4×100米接力', '一年级一班', '', ''],
  ];
  const report = ctx.RegistrationManager.parseRegistrationSheet(personalRows, { relayRows });
  assert.equal(report.errors.length, 0);
  assert.equal(report.athletes.length, 4, '保留原有 2 人并新增 2 人');
  const wangwu = report.athletes.find(a => a.name === '王五');
  assert.equal(wangwu.gender, 'male');
  assert.equal(wangwu.unitName, '一年级一班');
  assert.equal(report.registrations.filter(r => r.eventName === '100米' && !r.isTeamEvent).length, 2);
  assert.equal(report.registrations.filter(r => r.eventName === '跳远' && !r.isTeamEvent).length, 1);
  assert.equal(report.registrations.filter(r => r.eventName === '4×100米接力' && r.isTeamEvent).length > 0, true);
});

await test('④ 静态资源：报名页引入模板/管理脚本，两栏与弹窗样式齐全', () => {
  const html = fs.readFileSync(path.join(ROOT, 'registration.html'), 'utf8');
  assert.match(html, /js\/registration-template\.js/);
  assert.match(html, /js\/registration-manager\.js/);
  const css = fs.readFileSync(path.join(ROOT, 'css/sports-meet.css'), 'utf8');
  for (const selector of ['.reg-two-col', '.reg-tree-panel', '.reg-tree-scroll', '.reg-tree-footer', '.meet-modal-backdrop', '.reg-athlete-table']) {
    assert.ok(css.includes(selector), `缺少样式 ${selector}`);
  }
});

await test('⑤ 标红公式：只按「超过」判断且不重复计数 1，接力按队数', () => {
  const { ctx } = createEnv({ pe_sports_meet_v1: baseMeet });
  const meet = ctx.MeetModel.getCurrentMeet();
  const wb = ctx.buildUnitRegistrationWorkbook({ meet, unit: meet.units[0], events: meet.events, athletes: meet.athletes });
  const cf = wb.sheets[0].conditionalFormattings.map(r => r.formula).join(' || ');
  assert.ok(cf.includes('>3'), '每单位每项超过 3 人才标红');
  assert.ok(cf.includes('>2'), '每人超过 2 项才标红');
  assert.ok(!cf.includes('"1.0"'), '不能重复计数 1 与 1.0');
  const relayCf = wb.sheets[1].conditionalFormattings.map(r => r.formula).join(' || ');
  assert.ok(relayCf.includes('COUNTA(') && relayCf.includes('>4'), '接力按每队 4 名运动员，超过才标红');
});

await test('⑥ 从已有运动员自动识别单位，按当前赛事隔离且兼容多种字段', () => {
  const otherMeet = { ...baseMeet.meets[0], id: 'm2', name: '另一届', units: [], athletes: [
    { id: 'ox', name: '别校同学', className: '别校班级' },
  ] };
  const m1 = { ...baseMeet.meets[0], units: [{ id: 'u1', name: '一年级一班', groupId: 'g1' }], athletes: [
    { id: 'a1', name: '张三', unit: '二年级1班' },
    { id: 'a2', name: '李四', team: '三年级2班' },
    { id: 'a3', name: '王五', schoolClass: '二年级1班' },
    { id: 'a4', name: '赵六', class: '四年级3班' },
    { id: 'a5', name: '钱七', unitName: '一年级一班' },
  ] };
  const { ctx, Store } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [m1, otherMeet] } });
  const units = ctx.RegistrationManager.ensureDiscoveredUnits();
  const names = units.map(u => u.name);
  assert.ok(names.includes('一年级一班') && names.includes('二年级1班') && names.includes('三年级2班') && names.includes('四年级3班'));
  assert.equal(names.filter(n => n === '二年级1班').length, 1, '去重');
  assert.equal(Store.read('pe_sports_meet_v1').meets[1].units.length, 0, '不影响其它赛事');
});

await test('⑦ 导入校验：2 项/3 人通过，3 项/4 人拦截，接力不占个人名额', () => {
  const meetWith3Events = {
    ...baseMeet.meets[0],
    events: [
      { name: '100米', participation: 'individual' },
      { name: '跳远', participation: 'individual' },
      { name: '垒球', participation: 'individual' },
      { name: '4×100米接力', participation: 'team' },
    ],
    athletes: [
      { id: 'a1', name: '张三', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', gender: 'male' },
      { id: 'a2', name: '李四', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', gender: 'male' },
      { id: 'a3', name: '王五', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', gender: 'male' },
      { id: 'a4', name: '赵六', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', gender: 'male' },
    ],
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meetWith3Events] } });
  const rows = [
    ['姓名', '参赛类别', '学号', '100米', '跳远', '垒球'],
    ['张三', '男', '1', '1', '1', '1'],  // 个人第 3 项应拦截，仅记 2 项
    ['李四', '男', '2', '1', '', ''],
    ['王五', '男', '3', '1', '', ''],
    ['赵六', '男', '4', '1', '', ''],    // 100 米第 4 人应拦截，仅记 3 人
  ];
  const relayRows = [
    ['项目', '1队', '2队'],
    ['4×100米接力', '一年级一班', '一年级一班'], // 超过 1 队，仅记 1 队
  ];
  const report = ctx.RegistrationManager.parseRegistrationSheet(rows, { relayRows });
  const individual100 = report.registrations.filter(r => r.eventName === '100米' && !r.isTeamEvent).length;
  const zhangsanIndividual = report.registrations.filter(r => r.athleteId === 'a1' && !r.isTeamEvent).length;
  const relayTeams = new Set(report.registrations.filter(r => r.eventName === '4×100米接力' && r.isTeamEvent)
    .map(r => r.athleteId)).size;
  assert.equal(individual100, 3, '每项 3 人通过，第 4 人拦截');
  assert.equal(zhangsanIndividual, 2, '每人 2 项通过，第 3 项拦截');
  assert.ok(relayTeams > 0 && relayTeams <= 6, '接力按队数记录，不占个人名额');
  assert.ok(report.issues.some(msg => msg.includes('超过限报 2 项')));
  assert.ok(report.issues.some(msg => msg.includes('超过每单位限报 3 人')));
});

await test('⑧ 固定布局与居中弹窗样式', () => {
  const css = fs.readFileSync(path.join(ROOT, 'css/sports-meet.css'), 'utf8');
  assert.match(css, /\.topbar\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /\.sports-meet-tabs\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /\.reg-top-toolbar\s*\{[^}]*position:\s*sticky/);
  assert.match(css, /\.meet-modal\s*\{[^}]*position:\s*fixed[^}]*top:\s*50%[^}]*left:\s*50%[^}]*transform:\s*translate\(-50%,\s*-50%\)/);
});

await test('⑨ 单位名称规范化与组别归属推断', () => {
  const { ctx } = createEnv({ pe_sports_meet_v1: baseMeet });
  const { normalizeUnitName: norm, inferGroupId } = ctx.RegistrationManager;
  assert.equal(norm('二年级1班'), norm('二年级1'));
  assert.equal(norm('一年级一班'), norm('一年级1班'));
  const groups = [{ id: 'g1', name: '一二年级' }, { id: 'g2', name: '三四年级' }, { id: 'g3', name: '五六年级' }];
  assert.equal(inferGroupId('二年级1班', groups), 'g1');
  assert.equal(inferGroupId('四年级2班', groups), 'g2');
  assert.equal(inferGroupId('六年级1班', groups), 'g3');
});

await test('⑩ 导入校验：规范单位名下每项目 3 人通过、4 人拦截', () => {
  const meet = {
    ...baseMeet.meets[0],
    athletes: [
      { id: 'a1', name: '甲', unitName: '二年级1班', className: '二年级1班' },
      { id: 'a2', name: '乙', unitName: '二年级1', className: '二年级1' },
      { id: 'a3', name: '丙', unitName: '二年级1班', className: '二年级1班' },
      { id: 'a4', name: '丁', unitName: '二年级1', className: '二年级1' },
    ],
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  const rows = [
    ['姓名', '参赛类别', '学号', '100米'],
    ['甲', '男', '1', '1'], ['乙', '男', '2', '1'],
    ['丙', '男', '3', '1'], ['丁', '男', '4', '1'],
  ];
  const report = ctx.RegistrationManager.parseRegistrationSheet(rows);
  assert.equal(report.registrations.filter(r => r.eventName === '100米' && !r.isTeamEvent).length, 3);
  assert.ok(report.issues.some(msg => msg.includes('超过每单位限报 3 人')));
});

await test('⑪ 编辑单位弹窗与 fixed 菜单：字段与定位', () => {
  const { ctx } = createEnv({ pe_sports_meet_v1: baseMeet });
  ctx.RegistrationManager.openUnitModal(baseMeet.meets[0].units[0].id);
  const modal = ctx.document.getElementById('registrationManagerModalRoot').innerHTML;
  assert.match(modal, /<h2>编辑单位<\/h2>/);
  assert.match(modal, /简称（用于秩序册）/);
  assert.match(modal, /name="regUnitGroups"/);
  assert.match(modal, /取消<\/button>/);
  assert.match(modal, /保存<\/button>/);
  const fakeButton = { getBoundingClientRect: () => ({ left: 20, right: 48, top: 300, bottom: 328 }), getAttribute: k => k === 'data-kind' ? 'unit' : 'u1' };
  ctx.RegistrationManager.openTreeMenu(fakeButton);
  const menu = ctx.document.getElementById('regTreeMenuRoot').innerHTML;
  assert.match(menu, /position|left:|top:/);
  assert.match(menu, /编辑单位/);
  assert.match(menu, /删除单位/);
  assert.ok(!menu.includes('重命名'));
});

await test('⑫ 旧版报名页已移除，仅保留新版单套实现与分页/固定弹窗', () => {
  const entry = fs.readFileSync(path.join(ROOT, 'js/registration.js'), 'utf8');
  for (const legacy of ['全校班级数', '撤销该班报名', '径赛预赛分组', 'Store.onReady', 'registrationFile']) {
    assert.ok(!entry.includes(legacy), `registration.js 仍残留旧版: ${legacy}`);
  }
  assert.match(entry, /id="registrationManager"/);
  const mgr = fs.readFileSync(path.join(ROOT, 'js/registration-manager.js'), 'utf8');
  assert.match(mgr, /PAGE_SIZE\s*=\s*50/);
  assert.match(mgr, /function renderTableBody/);
  assert.match(mgr, /clearTimeout\(queryTimer\)/);
  assert.ok((mgr.match(/addEventListener\('click'/g) || []).length <= 2, 'click 监听只绑定一次');
  assert.match(mgr, /if \(delegated\) return;/);
  const css = fs.readFileSync(path.join(ROOT, 'css/sports-meet.css'), 'utf8');
  assert.match(css, /\.meet-modal\s*\{[^}]*position:\s*fixed[^}]*top:\s*50%[^}]*left:\s*50%[^}]*transform:\s*translate\(-50%,\s*-50%\)/);
  assert.match(css, /\.meet-modal-backdrop\s*\{[^}]*position:\s*fixed/);
  assert.match(css, /\.reg-pagination/);
  assert.match(css, /\.sports-meet-panel\[hidden\]\s*\{\s*display:\s*none/);
});

await test('⑬ 运动员弹窗报名项目来自项目设置：性别过滤 / 查看全部 / 团队禁用 / 回填 / 限报', () => {
  const meet = JSON.parse(JSON.stringify(baseMeet));
  meet.events = [
    { id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'male', group: '径赛' },
    { id: 'e2', name: '200米', type: 'track', participation: 'individual', gender: 'female', group: '径赛' },
    { id: 'e3', name: '跳远', type: 'field', participation: 'individual', gender: 'both', group: '田赛' },
    { id: 'e4', name: '4×100米接力', type: 'track', participation: 'team', gender: 'both', group: '径赛' },
  ];
  meet.registrations = [
    { id: 'r1', athleteId: 'a1', eventName: '100米', projectName: '100米', projectId: 'e1' },
    { id: 'r2', athleteId: 'a1', events: ['跳远'] }, // 旧数组结构
  ];
  const { ctx, Store, getEl } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  const mgr = ctx.RegistrationManager;
  assert.deepEqual(mgr.getEventOptions().map(e => e.name), ['100米', '200米', '跳远', '4×100米接力'],
    '项目列表必须来自当前赛事项目设置');

  // 男子运动员：默认显示男子 + 混合，女子项目隐藏；团队项目可勾选；已报名回填选中
  getEl('regAthleteGender').value = 'male';
  mgr.openAthleteModal('a1');
  let html = getEl('regAthleteEventsBox').innerHTML;
  assert.ok(html.includes('100米') && html.includes('跳远') && html.includes('4×100米接力（团队）'),
    '男子视图应含男子项目、混合项目与团队项目');
  assert.ok(!html.includes('value="200米"'), '男子视图不应出现女子项目');
  assert.ok(/value="100米"[^>]*checked/.test(html) && /value="跳远"[^>]*checked/.test(html),
    '旧报名结构（projectName/events 数组）应回填为选中');
  assert.ok(/value="4×100米接力"[^>]*data-team="1"/.test(html) && !/value="4×100米接力"[^>]*disabled/.test(html)
    && html.includes('不占个人名额'),
  '团队/接力项目在运动员弹窗中应可手动勾选且不占个人名额');

  // 查看全部项目：显示女子项目
  getEl('regAthleteShowAllEvents').checked = true;
  mgr.renderAthleteEventPicker();
  html = getEl('regAthleteEventsBox').innerHTML;
  assert.ok(html.includes('value="200米"'), '勾选查看全部项目后应显示女子项目');

  // 保存：限报 2 项、团队不占名额、隐藏报名保留
  getEl('regAthleteGender').value = 'male';
  getEl('regAthleteName').value = '张三';
  getEl('regAthleteUnit').value = 'u1';
  getEl('regAthleteClass').value = '一年级一班';
  getEl('regAthleteNo').value = '20260101';
  getEl('regAthleteBib').value = '101';
  getEl('regAthleteGroup').value = 'g1';
  mgr.submitAthlete({ preventDefault() {} });
  const saved = Store.read('pe_sports_meet_v1').meets[0];
  const regs = saved.registrations.filter(r => r.athleteId === 'a1');
  assert.deepEqual(new Set(regs.map(r => r.eventName)), new Set(['100米', '跳远']),
    '保存后原报名项目（含旧结构回填）不得丢失');
  assert.ok(regs.every(r => r.projectName && r.eventName), '保存应写入统一字段名兼容旧结构');
  const toasts = ctx.__toasts || [];
  assert.ok(!toasts.some(t => t.includes('限报')), '未超限不应报限错');

  // 超限：已选 2 项个人项目，再勾选 200米 应被拦截并提示具体项目
  getEl('regAthleteGender').value = 'male';
  mgr.openAthleteModal('a1');
  const blocked = { value: '200米', checked: true, dataset: { team: '0' } };
  mgr.toggleAthleteProject(blocked);
  assert.equal(blocked.checked, false, '超过每人限报项数应禁止勾选');
  assert.ok((ctx.__toasts || []).some(t => t.includes('限报 2 项') && t.includes('100米')),
    '超限时提示应列出已选具体项目');
});

await test('⑬b 性别筛选隐藏视图下的已报名项目保存不丢失，且兼容改名/删除项目', () => {
  const meet = JSON.parse(JSON.stringify(baseMeet));
  meet.events = [
    { id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'male', group: '径赛' },
    { id: 'e2', name: '200米', type: 'track', participation: 'individual', gender: 'female', group: '径赛' },
  ];
  meet.registrations = [
    { id: 'r1', athleteId: 'a1', eventName: '100米', projectId: 'e1' },
    { id: 'r2', athleteId: 'a1', eventName: '200米', projectId: 'e2' }, // 女子项目，男子视图隐藏
    { id: 'r3', athleteId: 'a1', eventName: '已删除的旧项目', projectName: '已删除的旧项目' },
  ];
  const { ctx, Store, getEl } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  const mgr = ctx.RegistrationManager;
  getEl('regAthleteGender').value = 'male';
  mgr.openAthleteModal('a1');
  const html = getEl('regAthleteEventsBox').innerHTML;
  assert.ok(html.includes('已报名 · 当前性别筛选未显示') && /value="200米"[^>]*checked/.test(html),
    '性别筛选隐藏的已报名项目应显示为可取消勾选的复选框');
  assert.ok(html.includes('已报名 · 已删除项目') && html.includes('已删除项目')
    && /value="已删除的旧项目"[^>]*checked/.test(html),
    '已删除项目应显示为「已删除项目」标签且可取消勾选');
  const fillBase = () => {
    getEl('regAthleteName').value = '张三';
    getEl('regAthleteUnit').value = 'u1';
    getEl('regAthleteClass').value = '一年级一班';
    getEl('regAthleteNo').value = '20260101';
    getEl('regAthleteBib').value = '101';
    getEl('regAthleteGroup').value = 'g1';
  };
  fillBase();
  mgr.submitAthlete({ preventDefault() {} });
  const names = Store.read('pe_sports_meet_v1').meets[0].registrations
    .filter(r => r.athleteId === 'a1').map(r => r.eventName);
  assert.ok(names.includes('100米') && names.includes('200米') && names.includes('已删除的旧项目'),
    `隐藏视图与已删除项目的旧报名都应在未取消时保留：${names.join('、')}`);
  assert.ok(!(ctx.__toasts || []).some(t => t.includes('限报')),
    '已删除项目不参与个人限报校验');

  // 取消已删除项目后保存：应从报名记录中移除，有效项目仍保留
  mgr.openAthleteModal('a1');
  mgr.toggleAthleteProject({ value: '已删除的旧项目', checked: false, dataset: { team: '0' } });
  fillBase();
  mgr.submitAthlete({ preventDefault() {} });
  const afterCancel = Store.read('pe_sports_meet_v1').meets[0].registrations
    .filter(r => r.athleteId === 'a1').map(r => r.eventName);
  assert.deepEqual(new Set(afterCancel), new Set(['100米', '200米']),
    `取消勾选的已删除项目应被移除：${afterCancel.join('、')}`);
});

await test('⑭ 云端同步：首轮核心表、启动保护、后端截断/旧写拒绝与日志均覆盖 pe_sports_meet_v1', () => {
  const storeSrc = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
  const supaSrc = fs.readFileSync(path.join(ROOT, 'lib/supabase.js'), 'utf8');
  const sportsMeetSrc = fs.readFileSync(path.join(ROOT, 'js/sports-meet.js'), 'utf8');
  const schema = require(path.join(ROOT, 'lib/store-schema.js'));
  assert.equal(schema.STORE_SCHEMA.pe_sports_meet_v1.table, 'sports_meet',
    'pe_sports_meet_v1 必须映射到云端表');
  assert.match(storeSrc, /BOOT_GUARDED_KEYS\s*=\s*\[[^\]]*'pe_sports_meet_v1'/s,
    '启动保护应包含主赛事键，空本地先等云端');
  assert.match(supaSrc, /CORE_READ_KEYS\s*=\s*\[[^\]]*'pe_sports_meet_v1'/s,
    '首轮 core 同步必须拿到云端赛事版本仲裁');
  assert.match(supaSrc, /function meetIsTruncated/);
  assert.match(supaSrc, /拒绝旧版本写入 \$\{key\}（采用云端，不覆盖）/);
  assert.match(supaSrc, /本地 rev=\$\{versionCheck\.incoming\.rev\} \$\{ip\.meets\} 场赛事 \/ \$\{ip\.registrations\} 条报名/);
  assert.match(supaSrc, /云端 rev=\$\{versionCheck\.cloud\.rev\} \$\{cp\.meets\} 场赛事 \/ \$\{cp\.registrations\} 条报名/,
    '后端拒绝日志应打印 key、本地/云端赛事/报名条数与采用来源');
  assert.match(storeSrc, /_syncVersionLog\(key, localValue, cloudValue, source\)[\s\S]{0,600}场赛事/,
    '前端版本仲裁日志应打印赛事/报名条数与采用来源');
  assert.match(sportsMeetSrc, /overview\.html\?embed=1&meet=/);
  assert.match(sportsMeetSrc, /registration\.html\?embed=1&meet=/);
  assert.match(sportsMeetSrc, /print-center\.html\?embed=1&meet=/);

  const db = require(path.join(ROOT, 'lib/supabase.js'));
  const cloud = { version: 2, currentMeetId: 'm1', meets: [{ id: 'm1', athletes: [{ id: 'a1' }, { id: 'a2' }], registrations: [{ id: 'r1' }, { id: 'r2' }] }] };
  const stale = { version: 2, currentMeetId: 'm1', meets: [{ id: 'm1', athletes: [], registrations: [] }] };
  const meta = { rev: 5, updatedAt: '2026-12-25T09:00:00.000Z', deviceId: 'dev-A' };
  assert.equal(db.meetProfile(cloud).registrations, 2, '容器画像应统计报名条数');
  assert.ok(db.meetIsTruncated(stale, cloud), '同版本旧快照丢报名应判为截断');
  const verdict = db.versionStale(meta, meta, cloud, stale);
  assert.ok(verdict.stale && verdict.reason === 'truncated', '后端应拒绝被截断的旧快照');
});

await test('⑮ 按单位宽表：参赛单位/性别/学号/组别/20 名运动员与报名摘要全量导入', () => {
  const meet = {
    ...baseMeet.meets[0],
    rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 30, maxTeamsPerEvent: 1 },
    events: [
      { id: 'e1', name: '50米', type: 'track', participation: 'individual' },
      { id: 'e2', name: '100米', type: 'track', participation: 'individual' },
      { id: 'e3', name: '沙包掷远', type: 'field', participation: 'individual' },
    ],
    groups: [
      { id: 'g1', name: '一二年级' }, { id: 'g2', name: '三四年级' }, { id: 'g3', name: '五六年级' },
    ],
    units: [], athletes: [], registrations: [],
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  const rows = [
    ['2026秋季校运会 · 报名表（每人限报 2 项，每项限报 30 人）'],
    ['参赛单位：二年级1'],
    ['姓名', '参赛类别', '学号', '50米', '100米', '沙包掷远'],
  ];
  for (let i = 1; i <= 20; i++) {
    rows.push([`学生${i}`, i % 2 ? '男' : '女', `20260${String(i).padStart(2, '0')}`, '1', '1', '']);
  }
  const full = rows.slice(2);
  full.preamble = rows.slice(0, 2);
  full.prefilledUnit = '二年级1';
  full.meetTitle = rows[0][0];
  const report = ctx.RegistrationManager.parseUploadedRegistrationSheet(full, []);
  assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
  assert.equal(report.athletes.length, 20);
  assert.equal(report.registrations.length, 40, '每人 2 项，共 40 条报名');
  assert.equal(report.units.length, 1);
  assert.equal(report.units[0].name, '二年级1');
  assert.equal(report.units[0].groupId, 'g1', '自动归入「一二年级」');
  assert.ok(report.athletes.every(a => a.unit === '二年级1' && a.teamName === '二年级1'
    && a.unitName === '二年级1' && a.className === '二年级1' && a.class === '二年级1'));
  assert.equal(report.athletes[0].gender, 'male');
  assert.equal(report.athletes[1].gender, 'female');
  assert.equal(report.athletes[0].studentNo, '2026001');
  assert.ok(!report.warnings.some(w => w.includes('未匹配到组别')), '组别应自动识别：' + report.warnings.join('；'));
});

await test('⑯ 性别分项「男子50米/女子50米」按性别匹配，未知项目给出提示', () => {
  const meet = {
    ...baseMeet.meets[0],
    events: [
      { id: 'em', name: '男子50米', type: 'track', participation: 'individual', gender: 'male' },
      { id: 'ef', name: '女子50米', type: 'track', participation: 'individual', gender: 'female' },
      { id: 'e3', name: '100米', type: 'track', participation: 'individual', gender: 'mixed' },
      { id: 'e4', name: '女子跳远', type: 'field', participation: 'individual', gender: 'female' },
    ],
    units: [{ id: 'u1', name: '二年级1班', groupId: 'g1' }],
    groups: [{ id: 'g1', name: '一二年级' }],
    athletes: [], registrations: [],
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  const rows = [
    ['姓名', '参赛类别', '学号', '50米', '100米', '未知项目', '女子跳远'],
    ['张三', '男', '1', '1', '1', '1', '1'],
    ['李四', '女', '2', '1', '1', '', '1'],
  ];
  const report = ctx.RegistrationManager.parseRegistrationSheet(rows);
  assert.equal(report.errors.length, 0);
  const zs = report.registrations.filter(r => r.athleteId === report.athletes[0].id);
  const ls = report.registrations.filter(r => r.athleteId === report.athletes[1].id);
  assert.ok(zs.some(r => r.eventName === '男子50米' && r.projectId === 'em' && r.genderGroup === 'male'));
  assert.ok(ls.some(r => r.eventName === '女子50米' && r.projectId === 'ef' && r.genderGroup === 'female'));
  assert.ok(zs.some(r => r.eventName === '100米' && r.projectId === 'e3'));
  assert.ok(!zs.some(r => r.eventName === '女子跳远'), '男运动员不能报女子项目');
  assert.ok(report.issues.some(msg => msg.includes('不能报名')), '性别错配应给出提示');
  assert.ok(report.warnings.some(msg => msg.includes('未知项目') && msg.includes('不存在')), '未知项目列应提示');
});

await test('⑰ 重新导出该单位报名表再导入：运动员、单位、性别、学号、报名与接力完全一致', () => {
  const meet = {
    ...baseMeet.meets[0],
    events: [
      ...baseMeet.meets[0].events,
      { id: 'e4', name: '跳远', type: 'field', participation: 'individual' },
    ],
    rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
    units: [{ id: 'u1', name: '二年级1', groupId: 'g1' }],
    groups: [{ id: 'g1', name: '一二年级' }],
    athletes: [
      { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '二年级1', className: '二年级1', studentNo: '20260101', groupId: 'g1' },
      { id: 'a2', name: '李四', gender: 'female', unitId: 'u1', unitName: '二年级1', className: '二年级1', studentNo: '20260102', groupId: 'g1' },
      { id: 'a3', name: '王五', gender: 'male', unitId: 'u1', unitName: '二年级1', className: '二年级1', studentNo: '20260103', groupId: 'g1' },
    ],
    registrations: [],
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  const RM = ctx.RegistrationManager;
  const workbook = ctx.buildUnitRegistrationWorkbook({
    meet, unit: meet.units[0], events: meet.events, athletes: meet.athletes,
  });
  const personal = workbook.sheets[0];
  const nameCol = personal.rows[2].indexOf('姓名');
  const categoryCol = personal.rows[2].indexOf('参赛类别');
  const studentCol = personal.rows[2].indexOf('学号');
  const m100 = personal.rows[2].indexOf('100米');
  const longJump = personal.rows[2].indexOf('跳远');
  // 模拟老师填写：张三报 100米+跳远，李四报 100米，王五报 跳远
  personal.rows[3][m100] = '1'; personal.rows[3][longJump] = '1';
  personal.rows[4][m100] = '√';
  personal.rows[5][longJump] = '1';
  assert.equal(personal.rows[1][0], '参赛单位：二年级1');
  assert.equal(personal.rows[2][nameCol], '姓名');
  const detected = RM.detectDataStartRow(personal.rows, '姓名');
  const rows = personal.rows.slice(detected.index);
  rows.headerRow = detected.index;
  rows.preamble = personal.rows.slice(0, detected.index);
  const meta = RM.extractSheetPreamble(rows.preamble);
  rows.prefilledUnit = meta.prefilledUnit;
  rows.meetTitle = meta.meetTitle;
  const relay = workbook.sheets[1];
  const relayDetected = RM.detectDataStartRow(relay.rows, '项目');
  const relayRows = relay.rows.slice(relayDetected.index);
  relayRows.headerRow = relayDetected.index;
  relayRows[1][1] = '二年级1'; // 接力与集体：1队填二年级1
  const report = RM.parseUploadedRegistrationSheet(rows, relayRows);
  assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
  assert.equal(report.athletes.length, 3);
  assert.ok(report.athletes.every(a => a.unitName === '二年级1' && a.className === '二年级1' && ['male', 'female'].includes(a.gender)));
  assert.equal(report.athletes[0].studentNo, '20260101');
  assert.equal(report.registrations.filter(r => r.eventName === '100米' && !r.isTeamEvent).length, 2);
  assert.equal(report.registrations.filter(r => r.eventName === '跳远' && !r.isTeamEvent).length, 2);
  assert.ok(report.registrations.some(r => r.eventName === '4×100米接力' && r.isTeamEvent && r.teamName === '二年级1'));
  assert.ok(report.registrations.every(r => !r.isTeamEvent || r.eventName === '4×100米接力'), '接力单独标记，不混入个人项目');
});

await test('⑱ 旧版扁平模板仍兼容：班级/项目/组别/选手1..6 正常解析并写入单位与报名', () => {
  const emptyMeet = { ...baseMeet.meets[0], units: [], groups: [], athletes: [], registrations: [] };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [emptyMeet] } });
  const rows = [
    ['班级', '教练/班主任', '项目', '组别', '选手1', '选手2', '选手3'],
    ['二年级1班', '王老师', '100米', '男子', '张三', '李四', ''],
    ['二年级1班', '王老师', '100米', '女子', '王五', '', ''],
    ['二年级1班', '王老师', '跳远', '男子', '张三', '', ''],
  ];
  rows.headerRow = 0;
  rows.preamble = [];
  const report = ctx.RegistrationManager.parseUploadedRegistrationSheet(rows, []);
  assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
  assert.equal(report.athletes.length, 3);
  assert.ok(report.athletes.every(a => a.className === '二年级1班' && a.unitName === '二年级1班'));
  assert.equal(report.athletes.find(a => a.name === '王五').gender, 'female');
  assert.equal(report.registrations.filter(r => r.eventName === '100米').length, 3);
  assert.equal(report.registrations.filter(r => r.eventName === '跳远').length, 1);
});

await test('⑲ 已删除单位「2.1」残留在接力表时不得复活成幽灵单位', () => {
  const meet = {
    ...baseMeet.meets[0],
    events: [
      ...baseMeet.meets[0].events,
      { id: 'e4', name: '4×100米接力', type: 'track', participation: 'team' },
    ],
    rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
    units: [{ id: 'u1', name: '二年级1', groupId: 'g1' }],
    groups: [{ id: 'g1', name: '一二年级' }],
    athletes: [
      { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '二年级1', className: '二年级1', groupId: 'g1' },
    ],
    registrations: [],
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  const RM = ctx.RegistrationManager;
  const workbook = ctx.buildUnitRegistrationWorkbook({
    meet, unit: meet.units[0], events: meet.events, athletes: meet.athletes,
  });
  const personal = workbook.sheets[0];
  const detected = RM.detectDataStartRow(personal.rows, '姓名');
  const rows = personal.rows.slice(detected.index);
  rows.headerRow = detected.index;
  rows.preamble = personal.rows.slice(0, detected.index);
  const meta = RM.extractSheetPreamble(rows.preamble);
  rows.prefilledUnit = meta.prefilledUnit;
  const relay = workbook.sheets[1];
  const relayDetected = RM.detectDataStartRow(relay.rows, '项目');
  const relayRows = relay.rows.slice(relayDetected.index);
  relayRows[1][1] = '2.1'; // 已删除单位残留在接力「4×100米接力」1队
  const report = RM.parseUploadedRegistrationSheet(rows, relayRows);
  assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
  assert.ok(!report.units.some(u => u.name === '2.1'), '已删除单位不得被接力表重建');
  assert.ok(report.issues.some(msg => msg.includes('2.1') && msg.includes('未找到对应运动员')),
    `应给出接力单位无对应运动员的提醒：${JSON.stringify(report.issues)}`);
  assert.ok(!report.registrations.some(r => r.isTeamEvent && r.teamName === '2.1'));
});

await test('⑳ 新接力模板：运动员1~4 填姓名，2 人不标红/可导入，超 4 人只记前 4 人', () => {
  const meet = {
    ...baseMeet.meets[0],
    events: [
      ...baseMeet.meets[0].events,
      { id: 'e4', name: '4×100米接力', type: 'track', participation: 'team' },
    ],
    rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
    units: [{ id: 'u1', name: '四年级2', groupId: 'g1' }],
    groups: [{ id: 'g1', name: '四年级' }],
    athletes: ['张三', '李四', '王五', '赵六', '钱七'].map((name, i) => ({
      id: `a${i + 1}`, name, gender: 'male', unitId: 'u1', unitName: '四年级2', className: '四年级2', groupId: 'g1',
    })),
    registrations: [],
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  const RM = ctx.RegistrationManager;
  const workbook = ctx.buildUnitRegistrationWorkbook({
    meet, unit: meet.units[0], events: meet.events, athletes: meet.athletes,
  });
  const personal = workbook.sheets[0];
  const detected = RM.detectDataStartRow(personal.rows, '姓名');
  const rows = personal.rows.slice(detected.index);
  rows.headerRow = detected.index;
  rows.preamble = personal.rows.slice(0, detected.index);
  rows.prefilledUnit = RM.extractSheetPreamble(rows.preamble).prefilledUnit;
  const relay = workbook.sheets[1];
  assert.equal(relay.rows[2].join('|'), '项目|运动员1|运动员2|运动员3|运动员4');
  assert.ok(relay.conditionalFormattings.every(rule => rule.formula.includes('>4')),
    '4×100米接力只在超过 4 名运动员时标红，2 个名字不标红');
  const relayDetected = RM.detectDataStartRow(relay.rows, '项目');
  const relayRows = relay.rows.slice(relayDetected.index);
  relayRows[1][1] = '张三'; relayRows[1][2] = '李四'; // 仅 2 人，合法可导入
  const two = RM.parseUploadedRegistrationSheet(rows, relayRows);
  assert.equal(two.errors.length, 0, JSON.stringify(two.errors));
  assert.equal(two.registrations.filter(r => r.eventName === '4×100米接力' && r.isTeamEvent).length, 2);
  assert.ok(!two.issues.some(msg => msg.includes('未找到对应运动员')), '2 名队员不应报无对应运动员');
  relayRows[1][3] = '王五'; relayRows[1][4] = '赵六、钱七'; // 第 4 列填 2 人，共 5 人超过每队 4 人
  const five = RM.parseUploadedRegistrationSheet(rows, relayRows);
  assert.equal(five.registrations.filter(r => r.eventName === '4×100米接力' && r.isTeamEvent).length, 4,
    '超过每队 4 人按前 4 人记录');
  assert.ok(five.issues.some(msg => msg.includes('超过每队 4 人')));
});

await test('㉑ 运动员弹窗可手动勾选团队项目且不占个人限报名额', () => {
  const { ctx, Store, getEl } = createEnv({ pe_sports_meet_v1: baseMeet });
  const mgr = ctx.RegistrationManager;
  mgr.openAthleteModal('a1');
  const teamInput = { value: '4×100米接力', checked: true, dataset: { team: '1', key: '4×100米接力' } };
  mgr.toggleAthleteProject(teamInput);
  assert.equal(teamInput.checked, true, '团队项目应可勾选');
  mgr.toggleAthleteProject({ value: '100米', checked: true, dataset: { team: '0', key: '100米' } });
  mgr.toggleAthleteProject({ value: '跳远', checked: true, dataset: { team: '0', key: '跳远' } });
  getEl('regAthleteName').value = '张三';
  getEl('regAthleteUnit').value = 'u1';
  getEl('regAthleteClass').value = '一年级一班';
  mgr.submitAthlete({ preventDefault() {} });
  const regs = Store.read('pe_sports_meet_v1').meets[0].registrations.filter(r => r.athleteId === 'a1');
  assert.ok(regs.some(r => r.eventName === '4×100米接力' && r.isTeamEvent === true),
    '手动勾选的团队项目必须写入报名记录');
  assert.equal(regs.filter(r => !r.isTeamEvent).length, 2, '团队项目不占每人限报 2 项名额');
});

if (results.some(r => !r.ok)) process.exit(1);
console.log(`报名表导出回归 ${results.length} 项全部通过`);
