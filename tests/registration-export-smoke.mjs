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
    write: (key, value, options) => {
      Store.lastWriteOptions = options || {};
      storage.set(key, JSON.stringify(value));
      return value;
    },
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
    if (!elements[id]) elements[id] = { id, value: '', innerHTML: '', hidden: false, style: {},
      classList: { toggle() {}, add() {}, remove() {} }, focus() {}, remove() {}, appendChild() {} };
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
  assert.equal(relay.rows[2].join('|'), '项目||||', '第 3 行表头仅「项目」，其余列留空');
  assert.ok(relay.conditionalFormattings.every(rule => rule.formula.includes('>4')), '超过每队 4 人才标红');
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
  assert.ok(relayCf.includes('COUNTA(') && relayCf.includes('>4'), '接力按每队人数超过才标红');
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
  const relayTeams = report.registrations.filter(r => r.eventName === '4×100米接力' && r.isTeamEvent
    && !r.athleteId).length;
  assert.equal(individual100, 3, '每项 3 人通过，第 4 人拦截');
  assert.equal(zhangsanIndividual, 2, '每人 2 项通过，第 3 项拦截');
  assert.equal(relayTeams, 1, '接力按单位只记 1 条团队报名，不展开个人报名');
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
  assert.ok(html.includes('100米') && html.includes('跳远') && html.includes('4×100米接力（队伍）'),
    '男子视图应含男子项目、混合项目与团队项目');
  assert.ok(!html.includes('value="200米"'), '男子视图不应出现女子项目');
  assert.ok(/value="100米"[^>]*checked/.test(html) && /value="跳远"[^>]*checked/.test(html),
    '旧报名结构（projectName/events 数组）应回填为选中');
  assert.ok(/value="4×100米接力"[^>]*disabled/.test(html) && html.includes('仅单位报名'),
    '团队/接力项目在运动员弹窗中应禁用并说明');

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
  const relayDetected = relay.rows.findIndex(row => row.some(cell => RM.normalizeHeaderCell(cell) === '项目'));
  const relayRows = relay.rows.slice(relayDetected);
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
  const relayDetected = relay.rows.findIndex(row => row.some(cell => RM.normalizeHeaderCell(cell) === '项目'));
  const relayRows = relay.rows.slice(relayDetected);
  relayRows[1][1] = '2.1'; // 已删除单位残留在接力「4×100米接力」1队
  const report = RM.parseUploadedRegistrationSheet(rows, relayRows);
  assert.equal(report.errors.length, 0, JSON.stringify(report.errors));
  assert.ok(!report.units.some(u => u.name === '2.1'), '已删除单位不得被接力表重建');
  assert.ok(report.issues.some(msg => msg.includes('2.1') && (msg.includes('未找到对应单位') || msg.includes('未找到对应运动员'))),
    `应给出接力单位无对应运动员的提醒：${JSON.stringify(report.issues)}`);
  assert.ok(!report.registrations.some(r => r.isTeamEvent && r.teamName === '2.1'));
});

await test('⑳ 按单位宽表团队列：填 1 → 队员待定；填 4 姓名 → 1 条团队记录绑定 4 人', () => {
  const makeMeet = extra => ({
    ...baseMeet.meets[0],
    rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
    events: [
      { id: 'e1', name: '100米', type: 'track', participation: 'individual' },
      { id: 'e4', name: '4×100米接力', type: 'track', participation: 'team' },
    ],
    units: [{ id: 'u1', name: '四年级2', groupId: 'g1' }],
    groups: [{ id: 'g1', name: '四年级' }],
    athletes: ['张三', '李四', '王五', '赵六', '钱七'].map((name, i) => ({
      id: `a${i + 1}`, name, gender: 'male', unitId: 'u1', unitName: '四年级2', className: '四年级2', groupId: 'g1',
    })),
    registrations: [],
    ...extra,
  });
  const wide = relayMark => {
    const rows = [
      ['2026秋季校运会 · 报名表'], ['参赛单位：四年级2'],
      ['姓名', '参赛类别', '学号', '100米', '4×100米接力'],
    ];
    ['张三', '李四', '王五', '赵六', '钱七'].forEach((name, i) => {
      rows.push([name, '男', `20260${i + 1}`, i < 2 ? '1' : '', i === 0 ? relayMark : '']);
    });
    const grid = rows.slice(2);
    grid.headerRow = 0;
    grid.preamble = rows.slice(0, 2);
    grid.prefilledUnit = '四年级2';
    return grid;
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [makeMeet()] } });
  const RM = ctx.RegistrationManager;
  const pending = RM.parseUploadedRegistrationSheet(wide('1'));
  const pendingTeams = pending.registrations.filter(r => r.isTeamEvent);
  assert.equal(pendingTeams.length, 1, '填 1 只生成 1 条团队报名');
  assert.equal(pendingTeams[0].athleteId, '', '不展开成个人报名');
  assert.equal(pendingTeams[0].rosterStatus, 'pending');
  assert.equal(JSON.stringify(pendingTeams[0].athleteIds), '[]');
  assert.equal(pendingTeams[0].teamName, '四年级2');

  const bound = RM.parseUploadedRegistrationSheet(wide('张三、李四、王五、赵六'));
  const boundTeams = bound.registrations.filter(r => r.isTeamEvent);
  assert.equal(boundTeams.length, 1, '填 4 个姓名仍只生成 1 条团队报名');
  assert.equal(boundTeams[0].rosterStatus, 'ready');
  assert.equal(JSON.stringify(boundTeams[0].rosterNames), JSON.stringify(['张三', '李四', '王五', '赵六']));
  assert.equal(bound.registrations.filter(r => !r.isTeamEvent).length, 2, '个人项目不因团队名单重复展开');

  const wrongUnit = RM.parseUploadedRegistrationSheet(wide('张三、李四、王五、外班同学'));
  assert.ok(wrongUnit.issues.some(msg => msg.includes('不属于单位')), '队员归属错误应给出提示');

  const { ctx: ctx2 } = createEnv({
    pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [makeMeet({ deletedUnitNames: ['四年级2'] })] },
  });
  const deleted = ctx2.RegistrationManager.parseUploadedRegistrationSheet(wide('1'));
  assert.equal(deleted.athletes.length, 0, '已删除单位不得因导入复活');
  assert.equal(deleted.registrations.filter(r => r.isTeamEvent).length, 0);
  assert.ok(deleted.warnings.some(msg => msg.includes('已被删除') && msg.includes('跳过')));

  // 接力与集体 Sheet：第 3 行只有「项目」+ 空白列，按第 4 行内容自动判断
  const relaySheet = (row4, row5 = ['4×100米接力', '', '', '', '']) => [
    ['2026秋季校运会 · 报名表'], ['参赛单位：四年级2'],
    ['项目', '', '', '', ''], row4, row5,
  ];
  const relayMark = RM.parseUploadedRegistrationSheet(wide(''), relaySheet(['4×100米接力', '1', '', '', '']));
  assert.ok(!relayMark.warnings.some(w => w.includes('未找到「项目」表头')), '空白列不得导致表头漏检');
  const relayMarkTeams = relayMark.registrations.filter(r => r.isTeamEvent);
  assert.equal(relayMarkTeams.length, 1, '接力 Sheet 填 1 → 1 条待定团队报名');
  assert.equal(relayMarkTeams[0].rosterStatus, 'pending');

  const relayNames = RM.parseUploadedRegistrationSheet(wide(''),
    relaySheet(['4×100米接力', '张三', '李四', '王五', '赵六']));
  const relayNamesTeams = relayNames.registrations.filter(r => r.isTeamEvent);
  assert.equal(relayNamesTeams.length, 1, '接力 Sheet 分列填 4 姓名 → 1 条团队报名');
  assert.equal(JSON.stringify(relayNamesTeams[0].rosterNames), JSON.stringify(['张三', '李四', '王五', '赵六']));
});

await test('㉒ 脏项目名重映射与编排可见团队项目', () => {
  const meet = {
    ...baseMeet.meets[0],
    events: [
      { id: 'e1', name: '100米', type: 'track', participation: 'individual' },
      { id: 'e4', name: '4×100米', type: 'track', participation: 'team' },
    ],
    units: [{ id: 'u1', name: '四年级2', groupId: 'g1' }],
    groups: [{ id: 'g1', name: '四年级' }],
    athletes: [{ id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '四年级2', className: '四年级2' }],
    registrations: [
      { id: 'r1', athleteId: 'a1', eventName: '女子4×100米接力', isTeamEvent: true, teamName: '四年级2' },
      { id: 'r2', athleteId: '', eventName: '4×100米', isTeamEvent: true, teamName: '四年级2', rosterStatus: 'pending', athleteIds: [] },
    ],
    schedule: { version: 1, settings: {}, entries: [
      { eventName: '女子4×100米接力', grade: 0, genderGroup: 'female', participantIds: [] },
      { eventName: '4×100米', grade: 0, genderGroup: 'mixed', participantIds: [] },
    ] },
  };
  const { ctx } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/meet-arrange-engine.js'), 'utf8'), ctx, { filename: 'meet-arrange-engine.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/manual-arrange.js'), 'utf8'), ctx, { filename: 'manual-arrange.js' });
  const current = ctx.MeetModel.getCurrentMeet();
  assert.ok(current.registrations.some(r => r.eventName === '4×100米' && r.isTeamEvent === true));
  assert.ok(!current.registrations.some(r => r.eventName === '女子4×100米接力'), '脏项目名已重映射');
  assert.ok(current.schedule.entries.every(e => e.eventName === '4×100米'), '编排明细不再含脏项目');
  assert.ok(current.schedule.entries.every(e => e.genderGroup === 'mixed'), '团队项目性别归一为混合，不留女子4×100米');
  const arrangeHtml = ctx.ManualArrange.renderVenueProjectBooks(current.schedule.entries, current);
  assert.ok(arrangeHtml.includes('4×100米'), '编排页应可见团队项目');
  assert.ok(!arrangeHtml.includes('女子4×100米'), '编排页不显示脏项目与旧性别前缀');
});

await test('㉑ 团队项目管理：teamSize 解析、待定/已绑定展示与添加团队按钮', () => {
  const { ctx } = createEnv({ pe_sports_meet_v1: baseMeet });
  const RM = ctx.RegistrationManager;
  assert.equal(RM.teamSizeOfEvent('4×100米接力'), 4);
  assert.equal(RM.teamSizeOfEvent('6人集体操'), 6);
  const html = RM.teamRegistrationsHTML();
  assert.equal(html, '', '无团队报名时不显示团队面板');
  const registrationHtml = fs.readFileSync(path.join(ROOT, 'js/registration-manager.js'), 'utf8');
  assert.ok(registrationHtml.includes('data-action="add-team"') && registrationHtml.includes('＋ 添加团队'));
  assert.ok(registrationHtml.includes('已报名，可编辑队员'));
  assert.ok(registrationHtml.includes('队员待定'));
});

await test('㉓ 手动编排团队项目：一道一单位，组容量遵循竞赛设置道次', () => {
  const units = ['二年级1', '六年级1班', '二年级2'].map((name, i) => ({ id: `u${i + 1}`, name, groupId: 'g1' }));
  const athletes = [];
  const registrations = [];
  units.forEach((unit, u) => {
    const ids = [];
    for (let i = 1; i <= 4; i += 1) {
      const id = `a${u + 1}_${i}`;
      athletes.push({ id, name: `${unit}队员${i}`, gender: 'male', unitId: unit.id, unitName: unit.name, className: unit.name });
      ids.push(id);
    }
    registrations.push({
      id: `t${u + 1}`, athleteId: '', eventName: '4×100米', isTeamEvent: true,
      teamName: unit.name, unitName: unit.name, athleteIds: ids, rosterStatus: 'ready',
    });
  });
  const meet = {
    ...baseMeet.meets[0],
    events: [{ id: 'e4', name: '4×100米', type: 'track', participation: 'team', gender: 'mixed' }],
    units, groups: [{ id: 'g1', name: '低年级' }], athletes, registrations, schedule: { version: 1, settings: {}, entries: [] },
  };
  const { ctx, getEl } = createEnv({ pe_sports_meet_v1: { version: 2, currentMeetId: 'm1', meets: [meet] } });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/meet-arrange-engine.js'), 'utf8'), ctx, { filename: 'meet-arrange-engine.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/manual-arrange.js'), 'utf8'), ctx, { filename: 'manual-arrange.js' });
  const MA = ctx.ManualArrange;
  MA.configure({
    getMeetData: () => meet,
    getEntries: () => [],
    getSettings: () => ({ laneCount: 4 }),
    persist: () => true,
  });
  assert.equal(MA.eligibleAthletes('4×100米|mixed', meet).length, 12, '团队报名 athleteIds 应纳入可编排运动员');
  MA.openDetail('4×100米|mixed');
  const draft = MA.getDraft();
  assert.equal(draft.teamMode, true, '团队项目进入一道一单位模式');
  assert.equal(draft.capacity, 4, '每组道数遵循竞赛设置 laneCount=4');
  assert.equal(draft.groups.length, 1, '3 个单位在 4 道设置下应合为第 1 组');
  assert.equal(draft.unassigned.length, 0, '3 个单位全部进入道次');
  assert.equal(draft.groups[0].ids.length, 3, '第 1 组含 3 条道次（一道一单位）');
  const detailHtml = getEl('manualDetailRoot').innerHTML;
  assert.ok(detailHtml.includes('第1道') && detailHtml.includes('第2道') && detailHtml.includes('第3道'));
  assert.ok(detailHtml.includes('二年级1') && detailHtml.includes('六年级1班') && detailHtml.includes('二年级2'));

  let savedEntries = null;
  MA.configure({
    getMeetData: () => meet,
    getEntries: () => [],
    getSettings: () => ({ laneCount: 4 }),
    persist: entries => { savedEntries = entries; return true; },
  });
  MA.openDetail('4×100米|mixed');
  MA.saveDetail();
  assert.equal(savedEntries.length, 1, '保存生成 1 组编排');
  assert.equal(JSON.stringify(savedEntries[0].teamNames), JSON.stringify(['二年级1', '六年级1班', '二年级2']));
  assert.equal(savedEntries[0].teamIds.length, 3);
  assert.equal(savedEntries[0].groupSize, 3, '组容量按单位/道数计，不按队员数');
  assert.equal(savedEntries[0].participantIds.length, 12, '编排条目仍携带全部队员用于检录');
  assert.equal(JSON.stringify(savedEntries[0].lane), JSON.stringify([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]));
  assert.equal(savedEntries[0].laneTeams[1].lane, 2);
  assert.equal(savedEntries[0].laneTeams[1].teamName, '六年级1班');

  // 队员待定的团队也应以单位条目进入道次
  const pendingMeet = { ...meet, registrations: [registrations[0], { ...registrations[1], athleteIds: [], rosterStatus: 'pending' }] };
  MA.configure({ getMeetData: () => pendingMeet, getEntries: () => [], getSettings: () => ({ laneCount: 4 }), persist: () => true });
  MA.openDetail('4×100米|mixed');
  assert.equal(MA.getDraft().groups[0].ids.length, 2, '待定团队也占一条道次');
  assert.ok(getEl('manualDetailRoot').innerHTML.includes('队员待定'));
  MA.closeDetail();
});

await test('㉔ 删除最后一名运动员：放行显式写空并同步删除其报名', () => {
  const { ctx, Store } = createEnv({ pe_sports_meet_v1: baseMeet });
  ctx.window.confirm = () => true;
  const RM = ctx.RegistrationManager;
  const meet = Store.read('pe_sports_meet_v1').meets[0];
  meet.athletes = [{ id: 'a1', name: '测试1', gender: 'male', unitId: 'u1', unitName: '一年级一班', className: '一年级一班' }];
  meet.registrations = [
    { id: 'r1', athleteId: 'a1', eventName: '100米' },
    { id: 'r2', athleteId: 'a1', eventName: '跳远' },
  ];
  Store.write('pe_sports_meet_v1', { version: 2, currentMeetId: 'm1', meets: [meet] });
  RM.deleteAthlete('a1');
  const after = Store.read('pe_sports_meet_v1').meets[0];
  assert.equal(after.athletes.length, 0);
  assert.equal(after.registrations.length, 0);
  assert.equal(Store.lastWriteOptions.allowEmpty, true, '显式删除最后一名运动员必须允许写空');
});

if (results.some(r => !r.ok)) process.exit(1);
console.log(`报名表导出回归 ${results.length} 项全部通过`);
