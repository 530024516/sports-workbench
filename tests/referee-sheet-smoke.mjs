/**
 * 裁判员 + 成绩登记表回归测试（无浏览器依赖，node tests/referee-sheet-smoke.mjs 直接跑）
 *
 * 覆盖两块：
 *   ① js/referee-utils.js —— 裁判员字典：旧格式（按「年级|组别|项目」的单人）
 *      自动迁移成新格式（按项目名的多人组），显示文案正确。
 *   ② js/schedule.js —— 用 vm + 假 DOM 加载赛程页后直接调函数：
 *      筛选（年级/性别/项目）、批量成绩表分页结构、表头信息、性能。
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ---------------- 断言器 ---------------- */
const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✅ ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`  ❌ ${name}\n     ${error.message}`);
  }
}
function assert(condition, message) { if (!condition) throw new Error(message); }
function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}（期望 ${expected}，实际 ${actual}）`);
}

console.log('\n🧪 裁判员安排 + 成绩登记表回归测试\n');

/* ================= 假 DOM / 假 Store ================= */

function makeMeetData(referees) {
  const athletes = [
    { id: 'a1', name: '张一', grade: 3, gender: 'male', className: '三1班', bibNumber: '101' },
    { id: 'a2', name: '李二', grade: 3, gender: 'male', className: '三1班', bibNumber: '102' },
    { id: 'a3', name: '王三', grade: 5, gender: 'female', className: '五2班', bibNumber: '201' },
    { id: 'a4', name: '赵四', grade: 5, gender: 'female', className: '五2班', bibNumber: '202' },
  ];
  const registrations = [
    { id: 'r1', athleteId: 'a1', eventName: '50米', genderGroup: 'male', eventType: 'track' },
    { id: 'r2', athleteId: 'a2', eventName: '50米', genderGroup: 'male', eventType: 'track' },
    { id: 'r3', athleteId: 'a3', eventName: '50米', genderGroup: 'female', eventType: 'track' },
    { id: 'r4', athleteId: 'a4', eventName: '跳远', genderGroup: 'female', eventType: 'field' },
  ];
  const entries = [
    {
      id: 'e1', eventKey: '3|male|50米', eventName: '50米', genderGroup: 'male', grade: 3, eventType: 'track',
      venueKey: 'track', venue: '跑道', dateKey: '2026-05-21', dayIndex: 0, sessionLabel: '上午',
      round: 'final', groupNumber: 1, participantIds: ['a1', 'a2'],
      startAt: '2026-05-21T08:30:00', durationMinutes: 12, checkinMinutes: 15,
    },
    {
      id: 'e2', eventKey: '5|female|50米', eventName: '50米', genderGroup: 'female', grade: 5, eventType: 'track',
      venueKey: 'track', venue: '跑道', dateKey: '2026-05-21', dayIndex: 0, sessionLabel: '上午',
      round: 'final', groupNumber: 1, participantIds: ['a3'],
      startAt: '2026-05-21T08:45:00', durationMinutes: 12, checkinMinutes: 15,
    },
    {
      id: 'e3', eventKey: '5|female|跳远', eventName: '跳远', genderGroup: 'female', grade: 5, eventType: 'field',
      venueKey: 'standingjump', venue: '立定跳远区/平地', dateKey: '2026-05-21', dayIndex: 0, sessionLabel: '上午',
      round: 'final', groupNumber: 1, participantIds: ['a4'],
      startAt: '2026-05-21T09:00:00', durationMinutes: 45, checkinMinutes: 15,
    },
  ];
  return {
    athletes, registrations, heats: [], laneCount: 4,
    referees,
    schedule: {
      version: 1,
      settings: {
        date: '2026-05-21', days: 1, trackDurationMinutes: 12, fieldDurationMinutes: 45,
        laneCount: 4, fieldOrderMode: 'class', morningStart: '08:30', morningEnd: '12:00',
        afternoonStart: '13:30', afternoonEnd: '17:00',
      },
      entries,
    },
  };
}

function createScheduleEnv(referees) {
  const nodes = new Map();
  const makeNode = id => {
    const children = new Map();
    return {
      id, innerHTML: '', textContent: '', value: '', disabled: false, className: '',
      dataset: {}, style: {}, checked: false, scrollTop: 0,
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {}, getAttribute: () => null,
      querySelector(sel) {
        if (!children.has(sel)) children.set(sel, makeNode(`${id}:${sel}`));
        return children.get(sel);
      },
      querySelectorAll: () => [], addEventListener() {}, focus() {},
      closest: () => null, appendChild() {}, remove() {},
      scrollIntoView() {},
    };
  };
  const documentStub = {
    readyState: 'complete',
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, makeNode(id));
      return nodes.get(id);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => makeNode('tmp'),
    body: null,
  };
  const toasts = [];
  const meetData = makeMeetData(referees);
  const context = vm.createContext({
    document: documentStub,
    console,
    Promise, Object, Array, String, Number, Boolean, Set, Map, Date, Error, JSON, Math,
    setTimeout, clearTimeout,
    Layout: { init() {}, centerEmbedModal() { return () => {}; } },
    Store: {
      read: () => JSON.parse(JSON.stringify(meetData)),
      write: () => {},
      onReady: () => () => {},          // 不自动回调，测试里手动初始化
    },
    showToast: (message, type) => toasts.push({ message, type }),
  });
  // 浏览器里 window === globalThis，这里保持一致，页面脚本才能挂到全局对象上
  context.globalThis = context;
  context.window = context;
  context.parent = context;
  context.location = { search: '' };
  context.addEventListener = () => {};
  context.removeEventListener = () => {};
  context.dispatchEvent = () => {};
  ['js/meet-model.js', 'js/referee-utils.js', 'js/meet-arrange-engine.js', 'js/meet-score-sheet.js', 'js/manual-arrange.js', 'js/schedule.js'].forEach(file => {
    new vm.Script(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: file }).runInContext(context);
  });
  const schedulePageHTML = documentStub.getElementById('page-content').innerHTML;
  new vm.Script(fs.readFileSync(path.join(ROOT, 'js/results.js'), 'utf8'), { filename: 'js/results.js' }).runInContext(context);
  documentStub.getElementById('page-content').innerHTML = schedulePageHTML;
  new vm.Script(`globalThis.__api = {
    init: () => initializeSchedulePage(),
    entries: () => filteredScheduleEntries(),
    all: () => currentSchedule,
    projectKeyOf, projectTitleOf, orderedProjectGroups, projectGroupMap, pendingProjectMap,
    openTimeModal, setTimeDraftGradeRandom, toggleTimeDraft, toggleAllTimeDraft, moveTimeDraft,
    expandTimeDraftOrder, computeTimeDraft, draftSessionTimes, previewTimeDraft, saveTimeDraft, renderTimeModal,
    timeDraft: () => timeDraft,
    setTimeDraft: patch => Object.assign(timeDraft, patch),
    setCurrentSchedule: entries => { currentSchedule = entries; },
    manual: () => ManualArrange,
    engine: () => MeetArrangeEngine,
    renderTimeOrderRowsHTML,
    loadResultsData, initResults: () => initializeResultsPage(),
    getResultEvents, setResultsData: data => { resultsData = data; },
    resultsError: () => resultsError,
    lane: entries => renderScheduleLane(entries, {
      eventIds: new Set(),
      recoveryEventIds: new Set(),
      recoveryAthleteIds: new Set(),
      recoveryDetails: [],
    }, VENUE_RESOURCES[0]),
    page: () => pageContent.innerHTML,
    sheets: (list, mode) => buildScoreSheetsHTML(list, mode),
    sheet: (entry, mode) => buildScoreSheetHTML(entry, mode),
    refereeLabel,
    refereeFullLabel,
    refereeOf,
    setFilters: (grade, gender, event) => {
      scheduleGradeFilter = grade;
      scheduleGenderFilter = gender;
      scheduleEventFilter = event;
    },
    filterLabel: () => scheduleFilterLabel(),
  };`, { filename: 'extract.js' }).runInContext(context);
  return { context, api: context.__api, nodes, toasts, node: id => documentStub.getElementById(id) };
}

/* ================= ① 裁判员字典（纯函数） ================= */

require(path.join(ROOT, 'js/referee-utils.js'));
const { RefereeUtils } = globalThis;

await test('① 旧格式（年级|组别|项目）自动迁移成「一个项目、多位裁判」', async () => {
  const legacy = {
    '3|male|50米': { name: '张老师', phone: '13800000000' },
    '5|female|50米': { name: '李老师', phone: '13911112222' },
    '3|male|跳远': { name: '王老师', phone: '' },
  };
  const { dict, migrated } = RefereeUtils.normalize(legacy);
  assert(migrated, '应当识别出旧格式数据');
  equal(Object.keys(dict).length, 2, '迁移后应只剩 2 个项目');
  equal(dict['50米'].length, 2, '两个年级的 50 米应合并成同一组裁判');
  equal(RefereeUtils.namesOf(dict, '50米'), '张老师、李老师', '合并后的姓名串不对');
  equal(RefereeUtils.fullOf(dict, '50米'), '张老师（13800000000）、李老师（13911112222）', '带电话的显示不对');
  equal(RefereeUtils.labelOf(dict, '跳远'), '王老师', '跳远只有一位裁判');
  equal(RefereeUtils.labelOf(dict, '铅球'), '待指派', '没指派的项目应显示待指派');
});

await test('② 新格式（数组）保持原样，且大小写/空格不影响匹配', async () => {
  const fresh = { '50米': [{ name: '张老师', phone: '138' }, { name: '李老师', phone: '' }] };
  const { dict, migrated } = RefereeUtils.normalize(fresh);
  equal(migrated, false, '新格式不该被判定为需要迁移');
  equal(dict['50米'].length, 2, '两个人都要保留');
  equal(RefereeUtils.namesOf(dict, ' 50米 '), '张老师、李老师', '键应忽略大小写与空格');
  equal(Object.keys(RefereeUtils.normalize(null).dict).length, 0, '空数据要安全');
});

/* ================= ② 赛程页：筛选 + 成绩表 ================= */

await test('③ 新格式裁判员在赛程页正确显示（多人 / 待指派）', async () => {
  const env = createScheduleEnv({
    '50米': [{ name: '张老师', phone: '13800000000' }, { name: '李老师', phone: '13911112222' }],
    '跳远': [],
  });
  env.api.init();
  const [e1, e2, e3] = env.api.all();
  equal(env.api.refereeLabel(e1), '张老师、李老师', '50米的裁判名单不对');
  equal(env.api.refereeFullLabel(e1), '张老师（13800000000）、李老师（13911112222）', '带电话的裁判名单不对');
  equal(env.api.refereeLabel(e2), '张老师、李老师', '同一项目的其它年级应共用同一组裁判');
  equal(env.api.refereeLabel(e3), '待指派', '没填裁判的项目应显示待指派');
  equal(env.api.refereeOf(e1).length, 2, '裁判数组长度不对');
});

await test('④ 旧格式数据在赛程页也能显示（不需要手动迁移）', async () => {
  const env = createScheduleEnv({ '3|male|50米': { name: '张老师', phone: '13800000000' } });
  env.api.init();
  const [e1] = env.api.all();
  equal(env.api.refereeLabel(e1), '张老师', '旧数据应折算后照常显示');
});

await test('⑤ 筛选（年级 / 性别 / 项目）结果正确', async () => {
  const env = createScheduleEnv({ '50米': [{ name: '张老师', phone: '138' }] });
  env.api.init();
  equal(env.api.entries().length, 3, '默认应返回全部 3 个场次');
  env.api.setFilters('3', 'all', 'all');
  equal(env.api.entries().length, 1, '三年级只有 1 个场次');
  env.api.setFilters('all', 'female', 'all');
  equal(env.api.entries().length, 2, '女子组有 2 个场次');
  env.api.setFilters('all', 'all', '50米');
  equal(env.api.entries().length, 2, '50米有 2 个场次');
  env.api.setFilters('all', 'all', '跳远');
  equal(env.api.entries().length, 1, '跳远有 1 个场次');
  env.api.setFilters('1', 'all', 'all');
  equal(env.api.entries().length, 0, '一年级没有场次');
  assert(env.api.filterLabel().includes('全部项目'), '筛选条件描述要能说清楚');
});

await test('⑥ 紧凑拼版（省纸版）：2 列网格 + 不强制分页 + 虚线裁剪框 + 防切断', async () => {
  const env = createScheduleEnv({
    '50米': [{ name: '张老师', phone: '13800000000' }, { name: '李老师', phone: '13911112222' }],
    '跳远': [{ name: '王老师', phone: '' }],
  });
  env.api.init();
  const entries = env.api.entries();
  const html = env.api.sheets(entries, 'compact');
  assert(html.includes('class="layout-compact"'), '紧凑版要挂在 layout-compact 下');
  assert(html.includes('<div class="sheet-grid">'), '紧凑版要有 2 列网格容器');
  assert(html.includes('grid-template-columns: repeat(2, minmax(0, 1fr))'), '网格必须是 2 列');
  // 紧凑版【不能】再有强制分页，否则还是一页一张
  assert(!/\.layout-compact[^{]*\{[^}]*page-break-after:\s*always/.test(html), '紧凑版不能强制分页');
  assert(html.includes('break-inside: avoid'), '小表必须防切断（break-inside: avoid）');
  assert(html.includes('page-break-inside: avoid'), '小表必须防切断（page-break-inside: avoid）');
  assert(html.includes('border: 1px dashed #ccc'), '小表四周要有浅灰虚线（方便裁剪）');
  equal((html.match(/<section class="sheet-page">/g) || []).length, 3, '3 个场次应生成 3 张小表');
  // 表头信息一项都不能少：项目名称 / 时间 / 场地 / 裁判
  assert(html.includes('三年级男子组50米成绩登记表'), '标题要带上年级/组别/项目');
  assert(html.includes('时间：'), '紧凑版表头要有时间');
  assert(html.includes('场地：'), '紧凑版表头要有场地');
  assert(html.includes('裁判：'), '紧凑版表头要有裁判');
  assert(html.includes('张老师（13800000000）、李老师（13911112222）'), '表头要带整组裁判名单');
  // 签字栏压成一行
  assert(html.includes('主裁：') && html.includes('检录：') && html.includes('记录：'), '紧凑版签字栏要压成一行');
  assert(html.includes('<td></td>'), '成绩/名次/备注三列要留空');
  equal((html.match(/成绩登记表<\/h1>/g) || []).length, 3, '每张小表都要有标题');
});

await test('⑦ 大字版（一表一页）：强制分页 + 大字号 + 三栏签字', async () => {
  const env = createScheduleEnv({ '50米': [{ name: '张老师', phone: '13800000000' }] });
  env.api.init();
  const html = env.api.sheets(env.api.entries(), 'single');
  assert(html.includes('class="layout-single"'), '大字版要挂在 layout-single 下');
  assert(!html.includes('<div class="sheet-grid">'), '大字版不要网格容器');
  assert(/\.layout-single \.sheet-page\s*\{[^}]*page-break-after:\s*always/.test(html), '大字版必须一表一页');
  assert(html.includes('.layout-single .sheet-page:last-child'), '最后一页不能强制分页');
  assert(html.includes('font-size: 21px'), '大字版标题字号要够大');
  assert(html.includes('比赛时间：') && html.includes('比赛场地：') && html.includes('主裁判：'), '大字版表头信息要齐全');
  assert(html.includes('检录员签字') && html.includes('裁判员签字') && html.includes('记录员签字'), '大字版保留三个签字栏');
});

await test('⑧ 两种排版的表头都带全项目名/时间/裁判（不能因为拼版丢信息）', async () => {
  const env = createScheduleEnv({ '50米': [{ name: '张老师', phone: '138' }] });
  env.api.init();
  const entries = env.api.entries();
  ['compact', 'single'].forEach(mode => {
    const html = env.api.sheets(entries, mode);
    assert(html.includes('三年级男子组50米成绩登记表'), `${mode} 版丢了项目名称`);
    assert(/2026-05-21|2026年5月21日/.test(html), `${mode} 版丢了比赛日期`);
    assert(html.includes('08:30'), `${mode} 版丢了比赛时间`);
    assert(html.includes('跑道'), `${mode} 版丢了场地`);
    assert(html.includes('张老师'), `${mode} 版丢了裁判姓名`);
  });
});

await test('⑨ 批量生成 300 张成绩表够快（不卡死浏览器）', async () => {
  const env = createScheduleEnv({ '50米': [{ name: '张老师', phone: '138' }] });
  env.api.init();
  const base = env.api.all()[0];
  const many = Array.from({ length: 300 }, (_, index) => ({
    ...base,
    id: `x${index}`,
    startAt: new Date(new Date(base.startAt).getTime() + index * 60000).toISOString().slice(0, 19),
  }));
  const started = Date.now();
  const html = env.api.sheets(many);
  const cost = Date.now() - started;
  const pages = html.match(/<section class="sheet-page">/g) || [];
  equal(pages.length, 300, '应生成 300 页');
  assert(cost < 1500, `生成 300 页耗时 ${cost}ms，太慢（应 < 1500ms）`);
  console.log(`     （生成 300 页耗时 ${cost}ms，HTML ${Math.round(html.length / 1024)}KB）`);
});

await test('⑩ 明细卡片已移除【单张打印成绩表】按钮，其它功能原样保留', async () => {
  const env = createScheduleEnv({ '50米': [{ name: '张老师', phone: '138' }] });
  env.api.init();
  const laneHTML = env.api.lane(env.api.all());
  assert(!laneHTML.includes('打印成绩表'), '明细卡片里不应再有单张打印按钮');
  assert(!laneHTML.includes('schedule-event-actions'), '不该再有按钮容器');
  assert(!laneHTML.includes('printScoreSheet('), '不该再调用单张打印函数');
  // 必须保留的功能
  assert(laneHTML.includes('schedule-event-referee'), '裁判信息要保留');
  assert(laneHTML.includes('张老师'), '裁判姓名要显示');
  assert(laneHTML.includes('schedule-roster-details'), '展开看名单要保留');
  assert(laneHTML.includes('运动员 / 出场顺序'), '名单摘要要保留');
  assert(laneHTML.includes('schedule-inline-edit'), '改时间/场地要保留');
  assert(laneHTML.includes('schedule-datetime') && laneHTML.includes('schedule-venue'), '时间与场地输入框要保留');
  assert(laneHTML.includes('schedule-event-head'), '卡片头部（标题 + 裁判同行）要保留');
});

await test('⑪ 日程页移除打印入口，保留已编排/未编排折叠与排时间按钮', async () => {
  const env = createScheduleEnv({ '50米': [{ name: '张老师', phone: '138' }] });
  env.api.init();
  const pageHTML = env.api.page();
  assert(!pageHTML.includes('printFilteredScoreSheets()'), '日程页不该再有按条件打印入口');
  assert(!pageHTML.includes('printAllScoreSheets()'), '日程页不该再有一键打印入口');
  assert(!pageHTML.includes('按条件打印成绩表') && !pageHTML.includes('运动会双赛区秩序册'), '日程页不该出现打印区块');
  assert(pageHTML.includes('openTimeModal()'), '日程页应保留【排时间】按钮');
  assert(pageHTML.includes('clearAllScheduleTimes()'), '日程页应保留【清空时间安排】按钮');
  assert(pageHTML.includes('schedulePlannedFold') && pageHTML.includes('scheduleUnplannedFold'), '已编排/未编排折叠区要保留');
  assert(pageHTML.includes('sheetLayoutMode') === false, '排版选择应移到打印中心');
});

await test('⑫ 打印中心集中六类入口，编排配置收进自动编排弹窗', async () => {
  const printJS = fs.readFileSync(path.join(ROOT, 'js/print-center.js'), 'utf8');
  ['报名表打印', '秩序册打印', '检录单打印', '成绩记录表打印', '成绩册打印', '团体总分打印',
    'printFilteredScoreSheets()', 'printAllScoreSheets()', 'sheetLayoutMode'].forEach(token => {
    assert(printJS.includes(token), `打印中心缺少入口或筛选：${token}`);
  });
  const arrangeJS = fs.readFileSync(path.join(ROOT, 'js/arrange.js'), 'utf8');
  assert(arrangeJS.includes('openArrangeModal()'), '编排页应有【自动编排】按钮');
  assert(arrangeJS.includes('arrangeFieldOrderMode') && arrangeJS.includes('arrangeDayTotal'), '田赛顺序与天数应在弹窗内');
  assert(!/print(FilteredScoreSheets|AllScoreSheets|Schedule)\(/.test(arrangeJS), '编排页不该有打印入口');
  assert(!arrangeJS.includes('第 1 天') && !arrangeJS.includes('第1天'), '编排页不该硬编码比赛日');
  assert(!arrangeJS.includes('scheduleDate'), '编排页不该平铺日期配置');
});

await test('⑬ 自动编排弹窗移除两项分钟字段，编排页含【清空所有编排】', async () => {
  const arrangeJS = fs.readFileSync(path.join(ROOT, 'js/arrange.js'), 'utf8');
  assert(arrangeJS.includes('clearAllArrangements()'), '编排页应有【清空所有编排】按钮');
  assert(arrangeJS.includes('确定清空当前赛事的全部编排分组/出场顺序吗？报名和项目数据会保留'), '清空编排应有指定二次确认文案');
  assert(!arrangeJS.includes('arrangeTrackDuration') && !arrangeJS.includes('arrangeFieldDuration'), '弹窗不该有径赛每组/田赛每项分钟字段');
  assert(!arrangeJS.includes('径赛每组（分钟）') && !arrangeJS.includes('田赛每项（分钟）'), '弹窗不该出现两项分钟文案');
  ['arrangeDayTotal', 'arrangeLaneCount', 'arrangeRecoveryMinutes', 'arrangeFieldOrderMode',
    'arrangeSpreadByUnit', 'arrangeBalanceGroups', 'arrangeGradeRandom'].forEach(id => {
    assert(arrangeJS.includes(id), `弹窗应保留配置项 ${id}`);
  });
});

await test('⑭ 编排主页面按场地只列项目标题，手动详情支持满员交换与拖回未分组', async () => {
  const env = createScheduleEnv({ '50米': [{ name: '张老师', phone: '13800000000' }] });
  const api = env.api;
  const html = api.manual().renderVenueProjectBooks(api.all(), env.context.MeetModel.readCurrent());
  assert(html.includes('男子50米') && html.includes('女子50米'), '按场地应只列项目+性别标题');
  assert(!html.includes('待安排') && !html.includes('组数'), '项目标题不该堆砌人数/组数/时间列');

  const manual = api.manual();
  const data = env.context.MeetModel.readCurrent();
  manual.configure({
    getMeetData: () => data,
    getEntries: () => api.all(),
    getSettings: () => ({}),
    persist: () => true,
  });
  manual.openDetail('50米|male');
  const draft = manual.getDraft();
  assert(draft.capacity === 4 && draft.allIds.length === 2, '手动详情径赛容量应取赛事设置道数 4，不回退 6');
  // 满员场景：容量设为 2，组满员后拖入一名未分组学生，应交换且不丢人
  draft.capacity = 2;
  draft.allIds = ['a1', 'a2', 'a3'];
  draft.groups = [{ id: 'g1', grade: 3, groupNumber: 1, round: 'final', ids: ['a1', 'a2'] }];
  draft.unassigned = ['a3'];
  manual.applyDrop({ athleteId: 'a3', fromGroup: 'unassigned', fromPosition: -1 }, 0, 1);
  assert(draft.groups[0].ids.join(',') === 'a1,a3' && draft.unassigned.join(',') === 'a2',
    '满员拖到指定位置应与原位置学生交换');
  assert(draft.allIds.length === draft.groups.flatMap(g => g.ids).concat(draft.unassigned).length, '拖拽后总人数必须守恒');
  manual.applyDrop({ athleteId: 'a3', fromGroup: 0, fromPosition: 1 }, null, -1);
  assert(draft.groups[0].ids.join(',') === 'a1' && draft.unassigned.includes('a3'), '拖回未分组应移出原组');
  manual.closeDetail();
});

await test('⑮ 日程排时间按【项目+性别】聚合，年级顺序与混合组顺序可切换', async () => {
  const env = createScheduleEnv({});
  const api = env.api;
  api.init();
  assert(api.projectTitleOf({ eventName: '50米', genderGroup: 'male' }) === '男子50米', '标题应为男子50米');
  const groups = api.projectGroupMap(api.all());
  assert(groups.map(item => item.key).join(',') === '50米|male,50米|female,跳远|female',
    '项目聚合不应按年级拆分');
  api.openTimeModal();
  const draft = api.timeDraft();
  assert(draft.order.every(key => !/^\d/.test(key)), '勾选与顺序列表不应出现年级前缀');
  const rowsHTML = env.node('scheduleModalRoot').innerHTML;
  assert(!rowsHTML.includes('决赛·决赛') && !rowsHTML.includes('一年级男子'), '列表不该出现重复轮次或年级拆分');

  const mixed = [
    { id: 'x1', grade: 1, groupNumber: 2, orderSeq: 1 },
    { id: 'x2', grade: 5, groupNumber: 1, orderSeq: 2 },
    { id: 'x3', grade: 2, groupNumber: 1, orderSeq: 3 },
  ];
  assert(api.orderedProjectGroups(mixed, false).map(item => item.id).join(',') === 'x1,x2,x3',
    '未勾选同年级随机编排时按已编排混合组顺序');
  assert(api.orderedProjectGroups(mixed, true).map(item => item.id).join(',') === 'x1,x3,x2',
    '勾选同年级随机编排时按低年级到高年级顺序');
});

await test('⑯ 成绩与排名兼容数组/对象/null 结果，正常生成报名项目列表', async () => {
  const env = createScheduleEnv({});
  const api = env.api;
  api.init();
  api.initResults();
  equal(api.resultsError(), '', '空对象 / 缺省 results 不应报格式错误');
  assert(api.getResultEvents().length >= 3, '正常读取报名项目并生成成绩录入列表');

  // 数组形态成绩（成绩模块写入格式）
  const data = env.context.MeetModel.readCurrent();
  api.setResultsData({ ...data, results: [{ eventKey: '3|male|50米', athleteId: 'a1', bestValue: 8.12, rank: 1, points: 9 }] });
  api.loadResultsData();
  equal(api.resultsError(), '', '数组形态成绩应正常读取');
  assert(api.getResultEvents().some(item => item.key === '3|male|50米'), '成绩项目应映射正确');
});

await test('⑰ 排时间 ↑/↓ 仅增量重绘顺序列表并保留 scrollTop，不重建弹窗', async () => {
  const env = createScheduleEnv({});
  const api = env.api;
  api.init();
  api.openTimeModal();
  const draft = api.timeDraft();
  draft.order = ['50米|male', '50米|female', '跳远|female'];
  draft.selected = [...draft.order];
  const root = env.node('scheduleModalRoot');
  const body = root.querySelector('.ev-modal-body');
  const listEl = root.querySelector('.time-draft-order .time-draft-list');
  body.scrollTop = 240;
  listEl.scrollTop = 66;
  const rootHTMLBefore = root.innerHTML;
  const before = [...api.timeDraft().order];
  api.moveTimeDraft(0, 1);
  const after = [...api.timeDraft().order];
  assert(after[0] === before[1] && after[1] === before[0], '↑/↓ 只交换相邻两项');
  assert(root.innerHTML === rootHTMLBefore, '不应重建整个弹窗');
  assert(body.scrollTop === 240 && listEl.scrollTop === 66, '弹窗与列表 scrollTop 需保持不变');
  assert(listEl.innerHTML.includes('data-order-index="0"'), '顺序列表应增量重绘');
});

await test('⑱ 自动编排：勾选同年级随机组内同年级且组内随机；未勾选跨年级混合', async () => {
  const engine = createScheduleEnv({}).api.engine();
  const data = {
    athletes: [], registrations: [],
  };
  for (let grade = 1; grade <= 3; grade++) {
    for (let i = 1; i <= 12; i++) {
      const className = `${grade}年级${(i % 3) + 1}班`;
      data.athletes.push({ id: `s${grade}-${i}`, grade, gender: 'male', className });
      data.registrations.push({ athleteId: `s${grade}-${i}`, eventName: '50米', eventType: 'track' });
    }
  }
  const settings = {
    days: 2, morningStart: '08:30', morningEnd: '12:00', afternoonStart: '13:30', afternoonEnd: '17:00',
    laneCount: 4, gradeRandom: true, spreadByUnit: true, balanceGroups: true, randomSeed: 'seed-r8',
  };
  const graded = engine.buildArrangement(data, settings).entries;
  const trackGroups = graded.filter(entry => entry.eventName === '50米' && entry.genderGroup === 'male');
  assert(trackGroups.length >= 9, '36 人 4 道应分约 9~12 组');
  assert(trackGroups.every(entry => (entry.participantIds || []).length <= 4), '每组最多 4 人');
  const byId = new Map(data.athletes.map(a => [a.id, a]));
  assert(trackGroups.every(entry => new Set(entry.participantIds.map(id => byId.get(id)?.grade)).size === 1),
    '勾选同年级随机编排时组内年级应一致');
  const gradeSeq = [...new Set(trackGroups.map(entry => entry.grade))];
  assert(gradeSeq.join(',') === '1,2,3', '组顺序应按年级低→高');

  const mixedSettings = { ...settings, gradeRandom: false, randomSeed: 'seed-r8-mixed' };
  const mixed = engine.buildArrangement(data, mixedSettings).entries
    .filter(entry => entry.eventName === '50米' && entry.genderGroup === 'male');
  assert(mixed.some(entry => new Set(entry.participantIds.map(id => byId.get(id)?.grade)).size > 1),
    '未勾选同年级随机时组内应可跨年级混合');
  assert(mixed.every(entry => (entry.participantIds || []).length <= 4), '混合分组同样遵守 4 道容量');
});

await test('⑲ 手动编排页自动编排复用赛事道数 4：45 人分约 12 组、每组 ≤4、满员交换不增员', async () => {
  const env = createScheduleEnv({});
  const api = env.api;
  const manual = api.manual();
  const athletes = [];
  const registrations = [];
  for (let i = 1; i <= 45; i++) {
    const id = `m${i}`;
    athletes.push({ id, name: `学生${i}`, grade: (i % 3) + 1, gender: 'male', className: `${(i % 3) + 1}年级${(i % 4) + 1}班` });
    registrations.push({ athleteId: id, eventName: '50米', eventType: 'track', genderGroup: 'male' });
  }
  const meet = { ...env.context.MeetModel.readCurrent(), athletes, registrations, laneCount: 4 };
  manual.configure({
    getMeetData: () => meet,
    getEntries: () => [],
    getSettings: () => ({ laneCount: 4, gradeRandom: true, spreadByUnit: true, balanceGroups: true, randomSeed: 'manual-r8' }),
    persist: () => true,
  });
  manual.openDetail('50米|male');
  const beforeDraft = manual.getDraft();
  assert(beforeDraft.capacity === 4, '径赛容量应读取赛事设置道数 4');
  manual.autoArrangeCurrent();
  const draft = manual.getDraft();
  assert(draft.groups.length >= 11 && draft.groups.length <= 12, `45 人 4 道应分 11~12 组，实际 ${draft.groups.length}`);
  assert(draft.groups.every(group => group.ids.length <= 4), '每组最多 4 人');
  assert(draft.unassigned.length === 0 && draft.groups.flatMap(g => g.ids).length === 45, '自动编排应覆盖全部学生不丢人');
  assert(draft.groups.every(group => new Set(group.ids.map(id => athletes.find(a => a.id === id).grade)).size === 1),
    '勾选同年级随机时手动自动编排组内年级一致');
  // 构造干净的两组满 4 人 + 一名未分组，验证满员交换与跨组满员交换
  draft.allIds = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'];
  draft.groups = [
    { id: 'g1', grade: 1, groupNumber: 1, round: 'final', ids: ['m1', 'm2', 'm3', 'm4'] },
    { id: 'g2', grade: 1, groupNumber: 2, round: 'final', ids: ['m5', 'm6', 'm7', 'm8'] },
  ];
  draft.unassigned = ['m9'];
  manual.applyDrop({ athleteId: 'm9', fromGroup: 'unassigned', fromPosition: -1 }, 0, 4);
  const afterDraft = manual.getDraft();
  assert(afterDraft.groups[0].ids.length === 4 && afterDraft.groups[0].ids.includes('m9')
    && afterDraft.unassigned.length === 1 && afterDraft.unassigned[0] === 'm4',
    '满 4 人拖入末尾应交换，人数不增加');
  // 从另一组拖入满 4 人组：被挤出学生应回到来源组，不能丢人或调用错误的 splice
  const crossOutsider = afterDraft.groups[1].ids[0];
  const crossDisplaced = afterDraft.groups[0].ids[3];
  manual.applyDrop({ athleteId: crossOutsider, fromGroup: 1, fromPosition: 0 }, 0, 4);
  const afterCross = manual.getDraft();
  assert(afterCross.groups[0].ids.length === 4 && afterCross.groups[0].ids.includes(crossOutsider)
    && afterCross.groups[1].ids.includes(crossDisplaced)
    && afterCross.groups.flatMap(g => g.ids).length + afterCross.unassigned.length === 9,
    '跨组满员拖入应把挤出学生放回来源组，总人数守恒');
  manual.closeDetail();
});

await test('⑳ 文案统一、自动编排移除时段、排时间弹窗含时段/全选/保存并继续', async () => {
  const arrangeJS = fs.readFileSync(path.join(ROOT, 'js/arrange.js'), 'utf8');
  const scheduleJS = fs.readFileSync(path.join(ROOT, 'js/schedule.js'), 'utf8');
  assert(arrangeJS.includes('同年级内随机、按年级组顺序'), '自动编排弹窗应显示新文案');
  assert(scheduleJS.includes('同年级内随机、按年级组顺序'), '排时间弹窗应显示新文案');
  assert(!arrangeJS.includes('arrangeMorningStart') && !arrangeJS.includes('arrangeAfternoonStart'), '自动编排弹窗应移除上午/下午时段');
  assert(scheduleJS.includes('timeDraftMorningStart') && scheduleJS.includes('timeDraftAfternoonStart'), '排时间弹窗应含上午/下午时段');
  assert(scheduleJS.includes('timeDraftSelectAll') && scheduleJS.includes('toggleAllTimeDraft'), '排时间弹窗应含全选复选框');
  assert(scheduleJS.includes('saveTimeDraft(true)') && scheduleJS.includes('已保存当前批次，可继续选择下一批'), '排时间弹窗应含【保存并继续】');
});

await test('㉑ 排时间遵守上午/下午时段、午休与跨天顺延', async () => {
  const env = createScheduleEnv({});
  const api = env.api;
  api.init();
  const entries = [];
  for (let i = 0; i < 40; i++) {
    entries.push({
      id: `t${i}`, eventKey: '3|male|50米', eventName: '50米', genderGroup: 'male', grade: 3,
      eventType: 'track', venueKey: 'track', venue: '跑道', round: 'final', groupNumber: i + 1,
      participantIds: [], orderSeq: i + 1, durationMinutes: 12, checkinMinutes: 15,
    });
  }
  api.setCurrentSchedule(entries);
  api.openTimeModal();
  api.setTimeDraft({
    date: '2026-05-21', time: '08:30', interval: 12,
    morningStart: '08:30', morningEnd: '12:00', afternoonStart: '13:30', afternoonEnd: '17:00',
    days: 2, order: ['50米|male'], selected: ['50米|male'],
  });
  const planned = [...api.computeTimeDraft().values()];
  const toMinutes = date => date.getHours() * 60 + date.getMinutes();
  const inLunch = planned.some(start => {
    const minutes = toMinutes(start);
    return start.getDate() === 21 && minutes >= 12 * 60 && minutes < 13 * 60 + 30;
  });
  const inEvening = planned.some(start => {
    const minutes = toMinutes(start);
    return !(minutes >= 8 * 60 + 30 && minutes < 12 * 60)
      && !(minutes >= 13 * 60 + 30 && minutes < 17 * 60);
  });
  assert(!inLunch && !inEvening, '排时间不得落入午休 12:00-13:30 或晚上');
  assert(planned[0].getHours() === 8 && planned[0].getMinutes() === 30, '首组应从上午开始时间起排');
  const afternoonStart = planned.find(start => start.getDate() === 21 && start.getHours() === 13 && start.getMinutes() === 30);
  assert(Boolean(afternoonStart), '上午排满后应跳到下午 13:30 继续');
  const nextDay = planned.find(start => start.getDate() === 22);
  assert(Boolean(nextDay) && nextDay.getHours() === 8 && nextDay.getMinutes() === 30, '下午排满后应顺延到第二天上午 08:30');
});

await test('㉒ 全选复选框状态与【保存并继续】不关闭弹窗', async () => {
  const env = createScheduleEnv({});
  const api = env.api;
  api.init();
  api.setCurrentSchedule(api.all().map(entry => ({
    ...entry, startAt: '', dateKey: '', dayIndex: null, sessionLabel: '', timePlanned: false,
  })));
  api.openTimeModal();
  const allKeys = api.pendingProjectMap(api.all()).map(item => item.key);
  api.toggleAllTimeDraft(true);
  assert(api.timeDraft().order.length === allKeys.length, '全选应选中所有项目');
  const selectAll = env.node('scheduleModalRoot').querySelector('#timeDraftSelectAll');
  assert(selectAll.checked === true && selectAll.indeterminate === false, '全选时复选框应为选中态');
  api.toggleAllTimeDraft(false);
  assert(api.timeDraft().order.length === 0, '取消全选应清空所有勾选');
  api.toggleTimeDraft(allKeys[0], true);
  assert(env.node('scheduleModalRoot').querySelector('#timeDraftSelectAll').indeterminate === true, '部分选中应显示半选态');

  api.toggleAllTimeDraft(true);
  api.saveTimeDraft(true);
  assert(env.node('scheduleModalRoot').innerHTML.includes('timeModalBackdrop'), '保存并继续不得关闭弹窗');
  assert(api.timeDraft().order.length === 0, '保存并继续后已保存项目应取消勾选便于下一批');
  assert(env.toasts.some(item => item.message.includes('已保存当前批次，可继续选择下一批')), '应弹出批次保存提示');
  assert(api.all().every(entry => !entry.startAt || entry.timePlanned), '保存后日程数据应写回');
});

await test('㉓ 排时间只列未排完项目：部分已排标注「已排 X/Y 组·待安排」，保存并继续即时移除', async () => {
  const env = createScheduleEnv({});
  const api = env.api;
  api.init();
  const makeEntry = (id, eventName, genderGroup, groupNumber, startAt = '') => ({
    id, eventKey: `3|${genderGroup}|${eventName}`, eventName, genderGroup, grade: 3,
    eventType: 'track', venueKey: 'track', venue: '跑道', round: 'final', groupNumber,
    participantIds: [], orderSeq: groupNumber, durationMinutes: 12, checkinMinutes: 15,
    startAt, dateKey: startAt ? startAt.slice(0, 10) : '', dayIndex: startAt ? 0 : null,
    timePlanned: Boolean(startAt), sessionLabel: startAt ? '上午' : '',
  });
  const entries = [
    makeEntry('m1', '50米', 'male', 1, '2026-05-21T08:30:00'),
    makeEntry('m2', '50米', 'male', 2, '2026-05-21T08:45:00'),
    makeEntry('m3', '50米', 'male', 3),
    makeEntry('f1', '50米', 'female', 1),
    makeEntry('f2', '50米', 'female', 2),
    makeEntry('j1', '跳远', 'female', 1, '2026-05-21T09:00:00'),
  ];
  api.setCurrentSchedule(entries);
  api.openTimeModal();
  const draft = api.timeDraft();
  assert(draft.order.join(',') === '50米|male,50米|female', '已排完项目应隐藏，不计入待排顺序');
  const html = env.node('scheduleModalRoot').innerHTML;
  assert(html.includes('共 2'), '全选计数应只统计未排完项目');
  assert(html.includes('已排 2/3 组·待安排'), '部分已排项目应标注「已排 X/Y 组·待安排」');
  assert(html.includes('2 组·待安排'), '全待排项目应标注组数与待安排');
  assert(!html.includes('跳远'), '全部已排项目不应出现在待选列表');
  const expanded = api.expandTimeDraftOrder();
  assert(expanded.length === 3 && expanded.every(entry => !entry.startAt),
    '展开顺序应只包含未排组，已排组不重复排时间');
  api.toggleAllTimeDraft(true);
  assert(api.timeDraft().order.length === 2, '全选只覆盖待排项目');
  api.saveTimeDraft(true);
  const afterHTML = env.node('scheduleModalRoot').innerHTML;
  assert(afterHTML.includes('所有项目均已安排时间'), '全排完后应显示空状态提示');
  assert(api.pendingProjectMap(api.all()).length === 0, '保存并继续后所有项目应为已排完');
  assert(api.timeDraft().order.length === 0, '保存并继续后待排勾选列表应为空');
});

await test('㉔ 手动编排【自动编排】居中配置弹窗：每组人数/规则生效且生成不落库', async () => {
  const env = createScheduleEnv({});
  const api = env.api;
  const manual = api.manual();
  const athletes = [];
  const registrations = [];
  for (let i = 1; i <= 20; i++) {
    const id = `r10-${i}`;
    athletes.push({ id, name: `学生${i}`, grade: (i % 3) + 1, gender: 'male', className: `${(i % 3) + 1}年级${(i % 4) + 1}班` });
    registrations.push({ athleteId: id, eventName: '50米', eventType: 'track', genderGroup: 'male' });
  }
  const meet = { ...env.context.MeetModel.readCurrent(), athletes, registrations, laneCount: 4 };
  let saved = 0;
  manual.configure({
    getMeetData: () => meet,
    getEntries: () => [],
    getSettings: () => ({ laneCount: 4, gradeRandom: true, spreadByUnit: true, balanceGroups: true, randomSeed: 'manual-r10' }),
    persist: () => { saved += 1; return true; },
  });
  manual.openDetail('50米|male');
  assert(env.node('manualDetailRoot').innerHTML.includes('ManualArrange.openAutoArrangeModal()'),
    '手动编排页【自动编排】按钮应打开配置弹窗');
  manual.openAutoArrangeModal();
  const modalHTML = env.node('manualAutoModalRoot').innerHTML;
  ['maAutoGroupSize', 'maAutoOrder', 'maAutoPosition', 'maAutoSpreadByUnit',
    'maAutoBalanceGroups', 'maAutoGradeRandom', '生成', '取消', '才会写入云端'].forEach(token => {
    assert(modalHTML.includes(token), `自动编排配置弹窗应包含 ${token}`);
  });
  assert(/id="maAutoGroupSize"[^>]*max="4"/.test(modalHTML), '径赛每组人数上限应为 4 道');
  Object.assign(env.node('maAutoGroupSize'), { value: '3' });
  Object.assign(env.node('maAutoOrder'), { value: 'mixed' });
  Object.assign(env.node('maAutoPosition'), { value: 'random' });
  Object.assign(env.node('maAutoSpreadByUnit'), { checked: true });
  Object.assign(env.node('maAutoBalanceGroups'), { checked: true });
  Object.assign(env.node('maAutoGradeRandom'), { checked: false });
  manual.submitAutoArrangeForm();
  const draft = manual.getDraft();
  assert(saved === 0, '点击【生成】只更新草稿，不得落库');
  assert(env.node('manualAutoModalRoot').innerHTML === '', '生成后应关闭配置弹窗');
  assert(draft.capacity === 3 && draft.groups.every(group => group.ids.length <= 3),
    '应按弹窗设置的每组人数 3 分组且不超过上限');
  assert(draft.groups.some(group => new Set(group.ids.map(id => athletes.find(a => a.id === id).grade)).size > 1),
    '跨年级混合 + 同年级内随机关闭时组内应可跨年级混合');
  assert(draft.unassigned.length === 0 && draft.groups.flatMap(group => group.ids).length === 20,
    '自动编排应覆盖全部报名学生不丢人');
  manual.autoArrangeCurrent();
  assert(manual.getDraft().capacity === 4 && manual.getDraft().groups.every(group => group.ids.length <= 4),
    '默认自动编排应复用赛事 4 道容量，每组不超过 4 人');
  manual.saveDetail();
  assert(saved === 1, '只有手动编排页【保存】才写入云端');
});

await test('㉕ 总览无大横幅，三列卡片数字/步骤/说明与 computeOverview 一致且可跳转', async () => {
  const env = createScheduleEnv({});
  const data = env.context.MeetModel.readCurrent();
  const richMeet = {
    ...data,
    id: 'm_overview', name: '2026年田径运动会', startDate: '2026-12-01', endDate: '2026-12-03', location: '操场',
    events: [{ name: '50米' }, { name: '800米' }, { name: '跳远' }],
    units: [{ id: 'u1', name: '一年级一班' }, { id: 'u2', name: '二年级二班' }],
  };
  env.context.Store.read = () => JSON.parse(JSON.stringify({ version: 2, currentMeetId: 'm_overview', meets: [richMeet] }));
  new vm.Script(fs.readFileSync(path.join(ROOT, 'js/overview.js'), 'utf8'), { filename: 'js/overview.js' })
    .runInContext(env.context);
  const overview = env.context.MeetModel.computeOverview(richMeet);
  env.context.render();
  const html = env.node('page-content').innerHTML;
  assert(!html.includes('sports-meet-hero') && !html.includes('MEET OVERVIEW'), '总览不得保留顶部大横幅');
  assert(html.includes('meet-overview-columns') && html.includes('赛前') && html.includes('比赛') && html.includes('赛后'),
    '总览应以赛前/比赛/赛后三列展示');
  assert((html.match(/class="meet-step-card/g) || []).length === overview.cards.length, '七项进度卡片应齐全');
  overview.cards.forEach(card => {
    assert(html.includes(card.displayValue), `卡片「${card.label}」应显示实际数字 ${card.displayValue}`);
    assert(html.includes(`navigateTo('${card.target}')`), `卡片「${card.label}」应可跳转 ${card.target}`);
  });
  assert(html.includes('is-next') && html.includes('下一步'), '首个未完成项应高亮为下一步');
  assert(html.includes('轮次已排时间') || html.includes('项目首轮已编排'), '说明文字应来自实际数据');
  assert(!html.includes('打印报名表') && !html.includes('打印秩序册'), '总览不应重复加回打印快捷入口');
});

await test('㉖ 赛事头部含导出不含数据管理；导出 JSON 可无损导入为新赛事', async () => {
  const sportsMeetJS = fs.readFileSync(path.join(ROOT, 'js/sports-meet.js'), 'utf8');
  assert(sportsMeetJS.includes('导出本届运动会') && sportsMeetJS.includes('exportCurrentMeet()'),
    '赛事头部应含【导出本届运动会】');
  assert(!sportsMeetJS.includes('requestMeetPurge()') && !sportsMeetJS.includes('数据管理'),
    '赛事头部应移除【数据管理】按钮及清空入口');
  assert(sportsMeetJS.includes('MeetModel.importMeet(item)') && sportsMeetJS.includes('不会覆盖当前已有的任何赛事'),
    '导入赛事文件应支持完整恢复且不覆盖已有赛事');

  const storage = new Map();
  const Store = {
    read: (key, fallback = null) => (storage.has(key) ? JSON.parse(JSON.stringify(storage.get(key))) : fallback),
    write: (key, value) => { storage.set(key, JSON.parse(JSON.stringify(value))); return value; },
  };
  const ctx = vm.createContext({ console, Store, Date, Math, JSON, Object, Array, String, Number, Set, Map, Promise, URLSearchParams, Error });
  ctx.globalThis = ctx; ctx.window = ctx;
  new vm.Script(fs.readFileSync(path.join(ROOT, 'js/meet-model.js'), 'utf8'), { filename: 'js/meet-model.js' })
    .runInContext(ctx);
  const M = ctx.MeetModel;
  const original = M.createMeet({ name: '2026年田径运动会', startDate: '2026-12-01', endDate: '2026-12-03', location: '操场' }).meet;
  const exported = {
    ...original,
    events: [{ name: '50米' }, { name: '跳远' }],
    units: [{ id: 'u1', name: '一年级一班' }],
    athletes: [{ id: 'a1', name: '张三', className: '一年级一班', gender: 'male' }],
    registrations: [{ id: 'r1', athleteId: 'a1', eventName: '50米' }],
    schedule: { version: 1, settings: { date: '2026-12-01' }, entries: [{ id: 'e1', eventName: '50米', startAt: '2026-12-01T08:30:00' }] },
    results: { '3|male|50米': { entries: [{ athleteId: 'a1', bestValue: '8.2', points: 7 }] } },
    referees: { 总裁判: '李老师' },
  };
  const payload = { version: 2, exportedAt: new Date().toISOString(), meets: [exported] };
  const before = M.listMeets().length;
  const res = M.importMeet(payload);
  assert(res.ok && M.listMeets().length === before + 1, '导入应新增一届赛事，不覆盖原有赛事');
  assert(res.meet.id !== original.id, '导入赛事应分配新的 id');
  const imported = M.getMeet(res.meet.id);
  assert(imported.athletes.length === 1 && imported.registrations.length === 1
    && imported.events.length === 2 && imported.units.length === 1
    && imported.schedule.entries.length === 1 && Object.keys(imported.referees).length === 1
    && imported.results['3|male|50米'].entries[0].bestValue === '8.2',
  '导出 JSON 中的报名/项目/单位/编排日程/成绩/裁判应完整恢复');
  assert(JSON.stringify(M.getMeet(original.id)) === JSON.stringify(original), '其它赛事数据不受导入影响');
});

await test('㉗ 秩序册模板：首页封面、后续小页眉、代表队名单流式、日程按日、分组双栏且仅已编排', async () => {
  const env = createScheduleEnv({});
  const E = env.context.MeetArrangeEngine;
  const data = {
    name: '2026年秋季运动会', startDate: '2026-12-01', endDate: '2026-12-03', location: '田径场',
    events: [{ name: '50米' }, { name: '跳远' }],
    athletes: [
      { id: 'a1', name: '王力', className: '一年级一班', bibNumber: '101', gender: 'male', grade: 1 },
      { id: 'a2', name: '李明', className: '一年级一班', bibNumber: '102', gender: 'male', grade: 1 },
      { id: 'a3', name: '张强', className: '一年级一班', bibNumber: '103', gender: 'female', grade: 1 },
      { id: 'a4', name: '刘洋', className: '一年级二班', bibNumber: '201', gender: 'female', grade: 1 },
    ],
    registrations: [], referees: {},
  };
  const entries = [
    { id: 'e1', eventName: '50米', genderGroup: 'male', grade: 1, eventType: 'track', venueKey: 'track',
      groupNumber: 1, startAt: '2026-12-01T09:15:00', dateKey: '2026-12-01', participantIds: ['a1', 'a2'], lane: [1, 2] },
    { id: 'e2', eventName: '50米', genderGroup: 'male', grade: 1, eventType: 'track', venueKey: 'track',
      groupNumber: 2, startAt: '2026-12-01T09:20:00', dateKey: '2026-12-01', participantIds: ['a1', 'a2'], lane: [1, 2] },
    { id: 'e3', eventName: '跳远', genderGroup: 'female', grade: 1, eventType: 'field', venueKey: 'standingjump',
      groupNumber: 1, startAt: '2026-12-02T10:00:00', dateKey: '2026-12-02', participantIds: ['a3', 'a4'], lane: [] },
    { id: 'e4', eventName: '800米', genderGroup: 'male', grade: 2, eventType: 'track', venueKey: 'track',
      groupNumber: 1, startAt: '', dateKey: '', participantIds: [] },
  ];
  const html = env.context.MeetScoreSheet.buildOrderBookHTML(data, entries);
  assert(html.includes('秩 序 册') && html.includes('2026年秋季运动会') && html.includes('田径场'), '首页应显示赛事名称+秩序册+日期地点');
  assert(html.includes('ob-running-header') && (html.match(/秩 序 册/g) || []).length === 1,
    '仅首页出现大标题，后续页眉只保留小字');
  assert(html.includes('代表队名单') && html.includes('一年级一班') && html.includes('男子') && html.includes('女子')
    && html.includes('ob-name-grid') && !html.includes('page-break-after: always'),
  '代表队名单应按班级+男女多列流式排布，不逐班强制分页');
  assert(html.includes('竞赛日程表') && html.includes('2026-12-01 周二') && html.includes('2026-12-02 周三')
    && ['序号', '时间', '类别', '项目', '轮次', '组数', '人数'].every(col => html.includes(col)),
  '竞赛日程表应按日期分表并包含完整列');
  assert(!html.includes('800米'), '未编排/未排时间项目不应出现在秩序册');
  assert(html.includes('各项目分组名单') && html.includes('ob-heat-grid') && html.includes('ob-heat')
    && ['顺序', '号码', '姓名', '单位'].every(col => html.includes(col))
    && html.includes('break-inside: avoid; page-break-inside: avoid;'),
  '各项目分组名单应双栏并排、含四列表格且块内不分页');
  assert(html.includes('@page { size: A4 portrait') && !html.includes('A4 landscape'), '应使用 A4 纵向打印');
  assert(!E.hasTime(entries[3]), '未排时间项目不应被误判为已排');
});

await test('㉘ 打印样式统一：无 fixed 页眉重叠、@page 边距与分页防截断、隐藏网页 UI', async () => {
  const env = createScheduleEnv({});
  const scoreStyle = env.context.MeetScoreSheet.SCORE_SHEET_STYLE;
  const orderStyle = env.context.MeetScoreSheet.ORDER_BOOK_STYLE;
  const css = fs.readFileSync(path.join(ROOT, 'css/sports-meet.css'), 'utf8');
  const sheetJS = fs.readFileSync(path.join(ROOT, 'js/meet-score-sheet.js'), 'utf8');
  assert(!sheetJS.includes('position: fixed; top: 0;') && !orderStyle.includes('position: fixed'),
    '打印页眉不得用 fixed 定位覆盖每页正文');
  [scoreStyle, orderStyle].forEach((style, index) => {
    assert(style.includes('@page { size: A4 portrait; margin:'), `打印样式 ${index + 1} 应设置页边距`);
    assert(style.includes('padding-top:'), `打印样式 ${index + 1} 正文顶部应留白不顶到页眉`);
    assert(style.includes('break-inside: avoid; page-break-inside: avoid;'), `打印样式 ${index + 1} 应防表格/块跨页截断`);
    assert(style.includes('thead { display: table-header-group; }') || style.includes('break-after: avoid'),
      `打印样式 ${index + 1} 应处理表头与分页`);
  });
  assert(css.includes('@media print') && css.includes('.sports-meet-tabs, .sports-meet-workspace-header')
    && css.includes('.print-center-filters') && css.includes('.btn,'),
  '打印时应隐藏导航、Tab、按钮与筛选器等网页 UI');
  assert(sheetJS.includes('建议在打印预览中取消勾选「页眉和页脚」'), '应提示关闭浏览器默认页眉页脚');
});

await test('㉙ 检录单按组独立块：计划/检录时间、道次或序号、到缺勾选、应到实到与检录员', async () => {
  const env = createScheduleEnv({});
  const data = {
    name: '2026秋季运动会',
    athletes: [
      { id: 'a1', name: '李娜', className: '2.2', bibNumber: '101', gender: 'female' },
      { id: 'a2', name: '孙艳', className: '2.1', bibNumber: '102', gender: 'female' },
    ],
    registrations: [], schedule: { settings: { checkinMinutes: 20 } },
  };
  env.context.MeetScoreSheet.configure({ getMeetData: () => data });
  const entries = [
    { id: 'e1', eventName: '50m', genderGroup: 'female', grade: 2, eventType: 'track', venueKey: 'track',
      round: 'final', groupNumber: 1, startAt: '2026-12-01T09:40:00', dateKey: '2026-12-01',
      checkinMinutes: 20, participantIds: ['a1', 'a2'], lane: [1, 2] },
    { id: 'e2', eventName: '立定跳远', genderGroup: 'female', grade: 2, eventType: 'field', venueKey: 'standingjump',
      round: 'final', groupNumber: 1, startAt: '2026-12-01T10:00:00', dateKey: '2026-12-01',
      checkinMinutes: 20, participantIds: ['a1'], lane: [] },
    { id: 'e3', eventName: '800m', genderGroup: 'male', grade: 2, eventType: 'track', venueKey: 'track',
      round: 'final', groupNumber: 1, startAt: '', dateKey: '', participantIds: [] },
  ];
  const html = env.context.MeetScoreSheet.buildCheckinSheetsHTML(entries);
  assert(html.includes('2026秋季运动会 · 检录单') && html.includes('女子50m 决赛 第1组'),
    '检录单应含赛事名小字与「项目 决赛 第X组」大标题');
  assert(html.includes('计划时间') && html.includes('2026-12-01 09:40') && html.includes('检录时间') && html.includes('09:20'),
    '应按提前检录分钟数显示计划时间与检录时间');
  assert(['道次', '号码', '姓名', '单位', '到', '缺'].every(col => html.includes(col))
    && (html.match(/class="checkin-box">□/g) || []).length === 6,
  '径赛表头应含道次/号码/姓名/单位/到/缺且到缺为手写方框');
  assert(html.includes('应到 2 人，实到') && html.includes('检录员'), '应含应到/实到与检录员签字');
  assert(html.includes('序号') && html.includes('女子立定跳远 决赛 第1组'), '田赛道次应改为序号');
  assert(html.includes('待定'), '未排时间应显示待定');
  assert((html.match(/class="checkin-block"/g) || []).length === 3
    && html.includes('break-inside: avoid; page-break-inside: avoid;'), '每组独立块且块内不分页');
});

await test('㉚ 成绩记录表：田赛三次成绩+最好成绩，径赛保持原列', async () => {
  const env = createScheduleEnv({});
  const data = env.context.MeetModel.readCurrent();
  env.context.MeetScoreSheet.configure({ getMeetData: () => data, getRefereeDict: () => ({}) });
  const sheet = env.api.sheet;
  const trackEntry = {
    id: 't1', eventName: '50米', genderGroup: 'male', grade: 1, eventType: 'track', venueKey: 'track',
    venue: '跑道', round: 'final', groupNumber: 1, startAt: '2026-05-21T08:30:00',
    durationMinutes: 12, participantIds: ['a1', 'a2'],
  };
  const fieldEntry = {
    ...trackEntry, id: 'f1', eventName: '立定跳远', eventType: 'field', venueKey: 'standingjump',
    venue: '立定跳远区', durationMinutes: 45, participantIds: ['a4'],
  };
  const trackHTML = sheet(trackEntry, 'single');
  assert(['道次/序号', '姓名', '班级', '成绩', '名次', '备注'].every(col => trackHTML.includes(col))
    && !trackHTML.includes('第1次') && !trackHTML.includes('最好成绩'),
  '径赛成绩表保持原有六列，不增加多次成绩');
  const fieldHTML = sheet(fieldEntry, 'single');
  assert(['序号/道次', '姓名', '班级', '第1次', '第2次', '第3次', '最好成绩', '名次', '备注']
    .every(col => fieldHTML.includes(col)) && fieldHTML.includes('field-score-table'),
  '田赛成绩表应含第1/2/3次、最好成绩、名次、备注');
  assert((fieldHTML.match(/<td>\s*<\/td>/g) || []).length >= 6 && !fieldHTML.includes('第1次</td>'),
    '田赛三次成绩与最好成绩等记录格应留空供手写');
  const compactHTML = sheet(fieldEntry, 'compact');
  assert(compactHTML.includes('第1次') && compactHTML.includes('最好成绩'), '紧凑拼版也应用田赛列结构');
});

await test('㉛ Word 导出与打印秩序册共用同一套 HTML 生成逻辑', async () => {
  const env = createScheduleEnv({});
  const sheetJS = fs.readFileSync(path.join(ROOT, 'js/meet-score-sheet.js'), 'utf8');
  const printCenterJS = fs.readFileSync(path.join(ROOT, 'js/print-center.js'), 'utf8');
  assert(sheetJS.includes('function exportScheduleWord()'), '应保留导出 Word 入口');
  assert(!sheetJS.includes('运动会秩序册</h1>'), '不应再使用旧版简易 Word 模板');
  assert(sheetJS.includes('const baseHTML = buildOrderBookHTML(data, entries);')
    && sheetJS.includes('WORD_COMPAT_STYLE'), 'Word 导出应复用 buildOrderBookHTML 并附兼容样式');
  assert(sheetJS.includes('_秩序册.doc') && sheetJS.includes('application/msword'),
    '应生成命名清晰的 Word 秩序册文件');
  assert(printCenterJS.includes('exportScheduleWord()'), '打印中心保留导出 Word 按钮');
  assert(env.context.MeetScoreSheet.buildOrderBookHTML
    && env.context.MeetScoreSheet.buildCheckinSheetsHTML
    && env.context.MeetScoreSheet.buildScoreSheetHTML, '打印各模板方法齐备');
});

/* ================= 汇总 ================= */
const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过`);
if (failed.length) {
  failed.forEach(item => console.log(`  ❌ ${item.name}：${item.error.message}`));
  process.exitCode = 1;
}
