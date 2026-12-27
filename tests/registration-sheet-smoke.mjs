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
  const ctx = vm.createContext({ console, Store, Date, Math, JSON, Object, Array, ArrayBuffer, Uint8Array, String, Number, Set, Map, Promise, Error, URLSearchParams });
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
  const teams = report.registrations.filter(r => r.eventName === '4×100米接力' && r.isTeamEvent);
  assert.equal(teams.length, 1, '接力按单位只保留 1 条团队报名，不展开个人报名');
  assert.equal(teams[0].teamName, '五年级1班');
  assert.equal(teams[0].rosterStatus, 'pending');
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

await test('④ detectDataStartRow 自动跳过标题/说明/空行，识别 A3 表头', () => {
  const { RM } = createEnv({ pe_sports_meet_v1: baseMeet });
  const rows = [
    ['2027春季校运会报名登记表'],                       // A1 大标题合并行
    ['填写说明：个人项目填1，接力填单位名'],            // A2 说明行
    [],
    ['单位', '班级', '姓名*', '性别', '学号', '50米', '跳远'], // A4 表头（index 3）
    ['五年级1班', '五年级1班', '张三', '1', '20240101', '1', ''],
  ];
  const detected = RM.detectDataStartRow(rows);
  assert.equal(detected.index, 3, '应跳过标题/说明/空行定位到表头行');
  assert.equal(detected.reason, 'matched');
  assert.equal(RM.normalizeHeaderCell('姓 名*'), '姓名');
  assert.equal(RM.normalizeHeaderCell('姓名（必填）'), '姓名');
  assert.equal(RM.normalizeHeaderCell('NAME'), 'name');
  const report = RM.parseRegistrationSheet(rows.slice(detected.index), { headerRow: detected.index });
  assert.equal(report.errors.length, 0);
  assert.equal(report.athletes[0].name, '张三');
  assert.equal(report.registrations.filter(r => r.eventName === '50米').length, 1);
});

await test('⑤ 表头去空格/大小写/星号兼容，且缺姓名列给出具体行号提示', () => {
  const { RM } = createEnv({ pe_sports_meet_v1: baseMeet });
  const rows = [
    ['2027春季校运会'],
    ['单位', '班 级', '姓 名（必填）', '性别', '学号', '50米'],
    ['五年级1班', '五年级1班', '张三', '1', '20240101', '1'],
  ];
  assert.equal(RM.detectDataStartRow(rows).index, 1);
  const ok = RM.parseRegistrationSheet(rows.slice(1), { headerRow: 1 });
  assert.equal(ok.errors.length, 0, JSON.stringify(ok.errors));
  assert.equal(ok.athletes[0].name, '张三');

  const bad = RM.parseRegistrationSheet(rows.slice(1), { headerRow: 1 });
  const noName = [['2027春季校运会'], ['单位', '班级', '性别'], ['五年级1班', '五年级1班', '1']];
  const err = RM.parseRegistrationSheet(noName.slice(1), { headerRow: 1 });
  assert(err.errors[0].includes('未找到姓名列') && err.errors[0].includes('第2行'), err.errors[0]);
  assert.equal(bad.errors.length, 0);
});

await test('⑥ readSheetRows 对 CSV 前置标题行同样定位表头', () => {
  const { RM } = createEnv({ pe_sports_meet_v1: baseMeet });
  const csv = '\ufeff2027春季校运会报名名单\n填写说明：必填项带星号\n单位,班级,姓名*,性别,学号,50米\n五年级1班,五年级1班,张三,1,20240101,1\n';
  const rows = RM.readSheetRows({ name: 'roster.csv' }, csv);
  assert.equal(rows.headerRow, 2);
  assert.equal(rows[0][2], '姓名*');
  assert.equal(rows.length, 2);
});

await test('⑦ Excel 解析：A3 表头检测后把起始行索引传给 sheet_to_json 的 range', () => {
  const { ctx, RM } = createEnv({ pe_sports_meet_v1: baseMeet });
  const fullRows = [
    ['2027春季校运会报名登记表'],              // A1 大标题合并行
    ['填写说明：个人项目填1'],                 // A2 说明行
    ['单位', '班级', '姓名*', '性别', '学号', '50米'], // A3 表头（index 2）
    ['五年级1班', '五年级1班', '张三', '1', '20240101', '1'],
  ];
  let capturedRange = null;
  ctx.XLSX = {
    read: () => ({ Sheets: { Sheet1: {} }, SheetNames: ['Sheet1'] }),
    utils: {
      sheet_to_json: (_sheet, options = {}) => {
        if (options.range !== undefined) capturedRange = options.range;
        return options.range === undefined ? fullRows : fullRows.slice(options.range);
      },
    },
  };
  const rows = RM.readSheetRows({ name: 'roster.xlsx' }, new ArrayBuffer(8));
  assert.equal(capturedRange, 2, 'range 应为检测到的表头起始行索引 2（Excel 第 3 行）');
  assert.equal(rows.headerRow, 2);
  assert.equal(rows[0][2], '姓名*');
  const report = RM.parseRegistrationSheet(rows, { headerRow: rows.headerRow });
  assert.equal(report.errors.length, 0);
  assert.equal(report.athletes[0].name, '张三');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length) process.exit(1);
