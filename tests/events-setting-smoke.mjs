/** 项目设置：事件委托、居中弹窗、常用项目带出、田赛隐藏、按当前赛事写入的回归 */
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

const baseMeet = {
  version: 2, currentMeetId: 'm1',
  meets: [{
    id: 'm1', name: '2027春季校运会', startDate: '2027-04-20', endDate: '2027-04-21',
    events: [], athletes: [], registrations: [], heats: [], referees: {}, schedule: null, results: {},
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
  const elements = {};
  const listeners = [];
  const getEl = (id, tag = 'DIV') => {
    if (!elements[id]) elements[id] = { id, tagName: tag, value: '', innerHTML: '', hidden: false, focus() {}, remove() {}, appendChild() {} };
    return elements[id];
  };
  const ctx = vm.createContext({
    console, Store, Date, Math, JSON, Object, Array, String, Number, Set, Map, Promise, Error,
    URLSearchParams, setTimeout,
    Layout: { init() {} },
    showToast() {},
    window: null,
  });
  ctx.globalThis = ctx;
  ctx.window = ctx;
  ctx.alert = () => {};
  ctx.confirm = () => true;
  getEl('app').addEventListener = (type, fn) => listeners.push({ target: 'app', type, fn });
  getEl('eventModalRoot');
  ctx.document = {
    readyState: 'complete',
    getElementById: id => elements[id] || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener(type, fn) { listeners.push({ target: 'document', type, fn }); },
    createElement: tag => getEl(`__created_${tag}_${Object.keys(elements).length}`, tag.toUpperCase()),
    body: { appendChild() {} },
  };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/meet-model.js'), 'utf8'), ctx, { filename: 'meet-model.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/events-setting.js'), 'utf8'), ctx, { filename: 'events-setting.js' });
  // 模拟弹窗 HTML 渲染完成后的表单控件默认值
  const seedModalForm = () => {
    getEl('eventName').value = '';
    getEl('eventDisplayName').value = '';
    getEl('eventType').value = 'track';
    getEl('event-participation').value = 'individual';
    getEl('event-startMode').value = 'lanes';
    getEl('eventLanes').value = '4';
    getEl('eventFormat').value = '预决赛';
    getEl('event-gender').value = 'both';
    getEl('eventGroup').value = '';
    getEl('eventTrackFields').hidden = false;
  };
  return { ctx, Store, storage, elements, listeners, getEl, seedModalForm };
}

await test('① 事件委托绑定在页面根容器，覆盖 click/change/submit', () => {
  const { listeners } = createEnv({ pe_sports_meet_v1: baseMeet });
  const types = listeners.filter(l => l.target === 'app').map(l => l.type);
  assert.ok(types.includes('click') && types.includes('change') && types.includes('submit'));
});

await test('② 弹窗结构：分段按钮、常用项目、两列字段、三个底部按钮', () => {
  const { ctx, getEl } = createEnv({ pe_sports_meet_v1: baseMeet });
  ctx.openEventModal();
  const html = getEl('eventModalRoot').innerHTML;
  assert.match(html, /class="ev-modal-backdrop"/);
  assert.match(html, /id="eventModalTitle">添加项目/);
  assert.match(html, /data-segment="gender"/);
  assert.match(html, /data-segment="participation"/);
  assert.match(html, /data-segment="startMode"/);
  assert.match(html, /placeholder="100m"/);
  assert.match(html, /data-action="save-continue"/);
  assert.match(html, /type="submit">保存/);
});

await test('③ 常用项目自动带出属性，田赛隐藏起跑方式与道数', () => {
  const { ctx, getEl, seedModalForm } = createEnv({ pe_sports_meet_v1: baseMeet });
  ctx.openEventModal();
  seedModalForm();
  ctx.applyEventCatalog('跳远');
  assert.equal(getEl('eventName').value, '跳远');
  assert.equal(getEl('eventType').value, 'field');
  assert.equal(getEl('event-participation').value, 'individual');
  assert.equal(getEl('eventTrackFields').hidden, true);
  const item = ctx.readEventForm();
  assert.equal(item.type, 'field');
  assert.equal(item.startMode, '');
  assert.equal(item.lanes, 0);
  assert.equal(item.format, '三次取最好');
});

await test('④ 径赛常用项目带出分道与道数', () => {
  const { ctx, getEl, seedModalForm } = createEnv({ pe_sports_meet_v1: baseMeet });
  ctx.openEventModal();
  seedModalForm();
  ctx.applyEventCatalog('100米');
  assert.equal(getEl('eventName').value, '100米');
  assert.equal(getEl('eventType').value, 'track');
  assert.equal(getEl('event-startMode').value, 'lanes');
  assert.equal(String(getEl('eventLanes').value), '4');
  assert.equal(getEl('eventTrackFields').hidden, false);
});

await test('⑤ 保存按当前 meetId 写入容器且不影响其它赛事', () => {
  const other = { ...baseMeet.meets[0], id: 'm2', name: '另一场赛事', events: [] };
  const container = { ...baseMeet, meets: [baseMeet.meets[0], other] };
  const { ctx, Store, getEl, seedModalForm } = createEnv({ pe_sports_meet_v1: container });
  ctx.openEventModal();
  seedModalForm();
  ctx.applyEventCatalog('50米');
  getEl('eventGroup').value = '高年级组';
  ctx.submitEventForm({ preventDefault() {} }, false);
  const saved = Store.read('pe_sports_meet_v1');
  assert.equal(saved.meets[0].events.length, 1);
  assert.equal(saved.meets[0].events[0].name, '50米');
  assert.equal(saved.meets[0].events[0].group, '高年级组');
  assert.equal(saved.meets[1].events.length, 0);
});

await test('⑥ 静态资源：页面引入模型与样式，模态弹窗样式齐全', () => {
  const html = fs.readFileSync(path.join(ROOT, 'events.html'), 'utf8');
  assert.match(html, /js\/meet-model\.js/);
  assert.match(html, /js\/events-setting\.js/);
  assert.match(html, /css\/sports-meet\.css/);
  const css = fs.readFileSync(path.join(ROOT, 'css/sports-meet.css'), 'utf8');
  for (const selector of [
    '.ev-modal-backdrop', '.ev-modal {', '.ev-field-row', '.ev-segment-btn',
    '.events-toolbar-primary', '.events-toolbar-batch', '.meet-icon-btn.is-danger',
  ]) assert.ok(css.includes(selector), `缺少样式 ${selector}`);
});

if (results.some(r => !r.ok)) process.exit(1);
console.log(`项目设置回归 ${results.length} 项全部通过`);
