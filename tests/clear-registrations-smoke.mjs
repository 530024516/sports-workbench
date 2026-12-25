/**
 * 【清空所有报名】回归测试（node tests/clear-registrations-smoke.mjs）
 *
 * 钉死四条红线：
 *   ① 只清当前赛事的 athletes/registrations/heats/schedule/results 等报名派生数据，
 *      保留项目/组别/单位/裁判/二维码/规则/赛事基本信息和其它届赛事；
 *   ② 强一致写入云端：走正常 upsert（带递增 rev 的完整容器），绝不走整键 _persistClear，
 *      允许空报名结构但绝不清空项目库/模板配置/标题；
 *   ③ 清空后本机备份、旧缓存和另一台设备的备份都不许把旧报名复活；
 *   ④ 云端写入失败时返回 ok:false 与具体原因，不误报"清空成功"。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE_SOURCE = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
const MEET_MODEL_SOURCE = fs.readFileSync(path.join(ROOT, 'js/meet-model.js'), 'utf8');
const supabase = require(path.join(ROOT, 'lib/supabase.js'));

const MEET_KEY = 'pe_sports_meet_v1';
const LOCK_PREFIX = 'pe_store_unconfirmed_v1::';
const META_KEY = 'pe_store_meta_v1';
const results = [];

async function test(name, fn) {
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('用例超时（可能存在死等）')), 4000));
  try {
    await Promise.race([fn(), timeout]);
    results.push({ name, ok: true });
    console.log(`  ✅ ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.error(`  ❌ ${name}\n     ${error.message}`);
  }
}

function makeStorage(seed = {}) {
  const map = new Map(Object.entries(seed).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    map,
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    clear: () => map.clear(),
    get length() { return map.size; },
    key: index => [...map.keys()][index] ?? null,
  };
}

function makeEnv({ seed = {}, cloud, post = null } = {}) {
  const storage = makeStorage(seed);
  const calls = [];
  const logs = [];
  const pendingTimers = new Map();
  let timerId = 0;
  const timers = {
    setTimeout(fn, delay = 0) {
      timerId += 1;
      pendingTimers.set(timerId, fn);
      return timerId;
    },
    clearTimeout(id) { pendingTimers.delete(id); },
    pending: () => pendingTimers.size,
    runNext() {
      const entry = pendingTimers.entries().next();
      if (entry.done) return false;
      pendingTimers.delete(entry.value[0]);
      entry.value[1]();
      return true;
    },
  };
  const win = new EventTarget();
  win.parent = win;
  win.top = win;
  win.CustomEvent = CustomEvent;
  const silentConsole = ['log', 'warn', 'error'].reduce((acc, level) => {
    acc[level] = (...args) => logs.push(`[${level}] ${args.map(String).join(' ')}`);
    return acc;
  }, {});
  const fetchStub = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (method === 'POST') {
      if (typeof post === 'function') {
        const custom = await post({ url, method, body });
        if (custom) return custom;
      }
      return { ok: true, status: 200, json: async () => ({ mode: 'supabase', ok: true, report: [] }) };
    }
    const payload = await cloud({ url, method, body });
    return { ok: true, status: 200, json: async () => payload };
  };
  const sandbox = {
    window: win,
    localStorage: storage,
    document: { readyState: 'loading', addEventListener() {}, body: null },
    fetch: fetchStub,
    console: silentConsole,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    AbortController,
    CustomEvent,
    Event,
    structuredClone,
    URLSearchParams,
    Date,
    __storage: storage,
  };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  new vm.Script(`${STORE_SOURCE}\n;globalThis.__Store = Store;\n${MEET_MODEL_SOURCE}`,
    { filename: 'store+meet-model.js' }).runInContext(context);
  const pump = async (rounds = 40) => {
    for (let i = 0; i < rounds; i += 1) {
      for (let j = 0; j < 30; j += 1) await Promise.resolve();
      if (!timers.pending()) return;
      timers.runNext();
    }
  };
  return { Store: sandbox.__Store, MeetModel: win.MeetModel, storage, calls, logs, pump };
}

/** 两届赛事容器：m1 当前赛事有报名 + 完整设置；m2 另一届有报名 */
function twoMeetContainer() {
  return {
    version: 2,
    currentMeetId: 'm1',
    meets: [
      {
        id: 'm1', name: '2026校运会', startDate: '2026-05-01', endDate: '2026-05-02',
        location: '操场', rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3 },
        athletes: [{ id: 'a1', name: '张三', className: '五年级1班', gender: 'male' }],
        registrations: [{ id: 'r1', athleteId: 'a1', eventName: '50米', genderGroup: 'male' }],
        heats: [{ eventName: '50米', round: 1, lanes: ['a1'] }],
        laneCount: 4,
        schedule: { version: 1, settings: {}, entries: [{ eventName: '50米', startAt: '08:00' }] },
        results: { '50米': { entries: [{ athleteId: 'a1', bestValue: '8.2', points: 7 }] } },
        eventFormats: { '50米': { format: '计时' } },
        events: [{ id: 'e1', name: '50米', displayName: '50米', gender: 'male', participation: 'individual', type: 'track' }],
        groups: [{ id: 'g1', name: '高年级组' }],
        units: [{ id: 'u1', name: '五年级1班', groupId: 'g1' }],
        referees: { 总裁判: '李老师' },
        qrTokens: [{ token: 'tk1', active: true, kind: 'all' }],
        qrRegistrationEnabled: true,
      },
      {
        id: 'm2', name: '2025校运会', startDate: '2025-05-01',
        athletes: [{ id: 'a2', name: '李四', className: '六年级1班' }],
        registrations: [{ id: 'r2', athleteId: 'a2', eventName: '跳远' }],
        heats: [],
        schedule: null,
        results: {},
        events: [{ id: 'e2', name: '跳远', gender: 'mixed', participation: 'individual', type: 'field' }],
        groups: [], units: [], referees: {}, qrTokens: [],
      },
    ],
  };
}
const cloudMeta = (rev, value) => ({ mode: 'supabase', meta: { [MEET_KEY]: { rev, updatedAt: new Date().toISOString(), deviceId: 'dev-a' } }, data: { [MEET_KEY]: value } });

console.log('\n🧪 清空所有报名（当前赛事 · 强一致）回归测试\n');

let pushedBody = null;
await test('① 只清当前赛事报名派生数据，保留项目/组别/单位/裁判/二维码/设置与其他赛事', async () => {
  const container = twoMeetContainer();
  const env = makeEnv({
    seed: {
      [MEET_KEY]: container,
      [META_KEY]: { [MEET_KEY]: { rev: 5, updatedAt: new Date().toISOString(), deviceId: 'dev-a' } },
    },
    cloud: () => cloudMeta(5, container),
    post: ({ body }) => {
      if (body?.key === MEET_KEY) pushedBody = body;
      return null;
    },
  });
  await env.Store.start();
  await env.pump();

  const result = await env.MeetModel.clearCurrentRegistrations();
  assert.equal(result.ok, true, `清空应成功：${result.error || ''}`);
  await env.pump();

  const current = env.MeetModel.getCurrentMeet();
  assert.equal(current.athletes.length, 0);
  assert.equal(current.registrations.length, 0);
  assert.equal(current.heats.length, 0);
  assert.equal(current.schedule, null);
  assert.equal(Object.keys(current.results).length, 0);
  assert.equal(current.events.length, 1, '项目设置必须保留');
  assert.equal(current.groups.length, 1, '组别必须保留');
  assert.equal(current.units.length, 1, '单位必须保留');
  assert.equal(current.referees.总裁判, '李老师', '裁判必须保留');
  assert.equal(current.qrTokens.length, 1, '二维码 token 必须保留');
  assert.equal(current.qrRegistrationEnabled, true, '扫码开关必须保留');
  assert.equal(current.rules.maxEventsPerPerson, 2, '限报规则必须保留');
  assert.equal(current.eventFormats['50米'].format, '计时', '项目赛制必须保留');
  assert.equal(current.name, '2026校运会');
  assert.equal(current.id, 'm1');

  const other = env.MeetModel.getMeet('m2');
  assert.equal(other.athletes.length, 1, '另一届赛事运动员不受影响');
  assert.equal(other.registrations.length, 1, '另一届赛事报名不受影响');
  assert.equal(other.events.length, 1);

  assert.ok(pushedBody, '必须向云端强一致写入');
  assert.equal(pushedBody.value.meets.length, 2, '写入完整容器（含两届赛事），不能整键清空');
  assert.ok(!pushedBody.clear, '绝不能带整键清空标记 clear=true');
  assert.ok(pushedBody.meta.rev > 5, `写入版本必须高于云端：${pushedBody.meta?.rev}`);
  assert.equal(pushedBody.meta.clearedAt || 0, 0, '不应留下整键墓碑 clearedAt');
  assert.equal(env.storage.getItem(`${LOCK_PREFIX}${MEET_KEY}`), null, '云端确认后应解除保护锁');
});

await test('② 后端 writeData 接受该空报名容器：不判空载荷、不判版本旧写、不清空关联配置键', async () => {
  assert.ok(pushedBody, '依赖用例 ① 的云端载荷');
  const tables = new Map([
    ['app_settings', new Map([
      [META_KEY, { id: META_KEY, data: { [MEET_KEY]: { rev: 5, updatedAt: new Date().toISOString(), deviceId: 'dev-a' } } }],
      ['pe_sports_meet_events_v1', { id: 'pe_sports_meet_events_v1', data: [{ name: '50米' }] }],
      ['pe_meet_template_config_v1', { id: 'pe_meet_template_config_v1', data: { template: 'x' } }],
      ['sportsMeetTitle', { id: 'sportsMeetTitle', data: '2026校运会' }],
    ])],
    ['sports_meet', new Map([[MEET_KEY, { id: MEET_KEY, data: twoMeetContainer() }]])],
  ]);
  const accesses = [];
  const client = {
    from(name) {
      const rows = tables.get(name) || new Map();
      let pending = { op: 'select' };
      const api = {
        select() { pending = { op: 'select' }; return api; },
        maybeSingle: async () => ({ data: [...rows.values()][0] || null, error: null }),
        upsert(payload) {
          accesses.push({ op: 'upsert', table: name });
          (Array.isArray(payload) ? payload : [payload]).forEach(row => rows.set(row.id, row));
          return Promise.resolve({ data: null, error: null });
        },
        delete() {
          accesses.push({ op: 'delete', table: name });
          const call = { ids: [] };
          pending = { op: 'delete', call };
          return api;
        },
        eq(column, value) {
          const run = () => {
            if (pending.op === 'delete') {
              if (rows.delete(value)) pending.call.ids.push(value);
              return { data: null, error: null, count: pending.call.ids.length };
            }
            return { data: rows.get(value) || null, error: null };
          };
          return { maybeSingle: async () => run(), then: (ok, err) => Promise.resolve().then(run).then(ok, err) };
        },
        in(column, values) {
          if (pending.op === 'delete') values.forEach(id => { if (rows.delete(id)) pending.call.ids.push(id); });
          return { then: (ok) => Promise.resolve({ data: null, error: null, count: pending.call.ids.length }).then(ok) };
        },
        neq() { return api; },
        then(ok) {
          if (pending.op === 'select') return Promise.resolve({ data: [...rows.values()], error: null }).then(ok);
          return Promise.resolve({ data: null, error: null, count: 0 }).then(ok);
        },
      };
      return api;
    },
  };
  const report = await supabase.writeData(MEET_KEY, pushedBody.value, {
    client,
    meta: pushedBody.meta,
    snapshotAt: pushedBody.snapshotAt,
  });
  assert.ok(!report.skipped, `后端不应拒绝本次结构性清空：reason=${report.reason}`);
  const stored = tables.get('sports_meet').get(MEET_KEY).data;
  assert.equal(stored.meets[0].registrations.length, 0, '云端当前赛事报名已清空');
  assert.equal(stored.meets[0].events.length, 1, '云端项目设置仍在');
  assert.equal(stored.meets[1].registrations.length, 1, '云端另一届赛事不受影响');
  assert.equal(accesses.filter(a => a.op === 'delete').length, 0, '绝不能对任何云端表发 DELETE');
  assert.equal(tables.get('app_settings').get('pe_sports_meet_events_v1').id, 'pe_sports_meet_events_v1');
  assert.equal(tables.get('app_settings').get('sportsMeetTitle').data, '2026校运会');
});

await test('③ 旧缓存与备份不复活：另一台设备同步到清空快照后采用云端，旧报名不被推回', async () => {
  const container = twoMeetContainer();
  const cleared = JSON.parse(JSON.stringify(container));
  cleared.meets[0].athletes = [];
  cleared.meets[0].registrations = [];
  cleared.meets[0].heats = [];
  cleared.meets[0].schedule = null;
  cleared.meets[0].results = {};
  const cloud = cloudMeta(6, cleared);
  const backupSlot = `pe_sports_meet_backup_v1::${MEET_KEY}`;
  const env = makeEnv({
    seed: {
      [MEET_KEY]: container,
      [backupSlot]: { savedAt: Date.now(), version: 2, key: MEET_KEY, count: 2, data: container },
    },
    cloud: () => cloud,
  });
  await env.Store.start();
  await env.pump();
  const current = env.Store.read(MEET_KEY, null);
  assert.equal(current.meets[0].athletes.length, 0, '旧设备必须采用云端清空后的快照');
  assert.equal(current.meets[0].registrations.length, 0);
  assert.equal(current.meets[0].events.length, 1, '项目设置仍在');
  assert.equal(env.storage.getItem(backupSlot), null, '旧设备本机备份必须清掉，防下次刷新复活');
  const pushbacks = env.calls.filter(call => call.method === 'POST'
    && call.body?.key === MEET_KEY && call.body?.value?.meets?.[0]?.registrations?.length > 0);
  assert.equal(pushbacks.length, 0, '绝不能把旧缓存报名反推回云端');
});

await test('④ 云端写入失败时返回 ok:false 与原因，不误报清空成功', async () => {
  const container = twoMeetContainer();
  const env = makeEnv({
    seed: {
      [MEET_KEY]: container,
      [META_KEY]: { [MEET_KEY]: { rev: 5, updatedAt: new Date().toISOString(), deviceId: 'dev-a' } },
    },
    cloud: () => cloudMeta(5, container),
    post: () => ({ ok: false, status: 500, json: async () => ({ error: '数据库暂时不可用' }) }),
  });
  await env.Store.start();
  await env.pump();
  const result = await env.MeetModel.clearCurrentRegistrations({ attempts: 1 });
  assert.equal(result.ok, false, '云端未确认时必须返回失败');
  assert.ok(result.error, '必须给出具体失败原因');
  assert.equal(result.localSaved, true, '本地数据仍完整保留');
});

await test('⑤ 旧标签页持旧快照清空报名：写前拉云端最新，绝不丢别人刚加的组别/单位', async () => {
  const oldContainer = twoMeetContainer();
  const cloudContainer = JSON.parse(JSON.stringify(oldContainer));
  cloudContainer.meets[0].groups.push({ id: 'g2', name: '三四年级' });
  cloudContainer.meets[0].units.push({ id: 'u2', name: '三年级一班', groupId: 'g2' });
  const env = makeEnv({
    seed: { [MEET_KEY]: oldContainer },
    cloud: () => cloudMeta(9, cloudContainer),
  });
  await env.Store.start();
  await env.pump();
  // 模拟旧标签页：本地缓存 / 盘 / 版本表都还停在别人新增组别之前
  env.Store._meta[MEET_KEY] = { rev: 8, updatedAt: new Date(Date.now() - 60000).toISOString(), deviceId: 'dev-old' };
  env.Store.cache.set(MEET_KEY, oldContainer);
  env.storage.setItem(MEET_KEY, JSON.stringify(oldContainer));

  const result = await env.MeetModel.clearCurrentRegistrations();
  assert.equal(result.ok, true, `清空应成功：${result.error || ''}`);
  const m = env.MeetModel.getCurrentMeet();
  assert.equal(m.athletes.length, 0);
  assert.equal(m.registrations.length, 0);
  assert.equal(m.groups.length, 2, '云端新组别必须保留');
  assert.ok(m.groups.some(g => g.id === 'g2'), '不得丢失旧标签页没有的组别');
  assert.equal(m.units.length, 2, '云端新单位必须保留');
  assert.equal(m.events.length, 1);
  assert.equal(env.MeetModel.getMeet('m2').athletes.length, 1, '另一届赛事不受影响');
});

await test('⑥ 旧快照写入 groups 时写入前仲裁拒绝覆盖，改用云端最新刷新本地', async () => {
  const oldContainer = twoMeetContainer();
  const cloudContainer = JSON.parse(JSON.stringify(oldContainer));
  cloudContainer.meets[0].groups.push({ id: 'g2', name: '三四年级' });
  const env = makeEnv({
    seed: { [MEET_KEY]: oldContainer },
    cloud: () => cloudMeta(9, cloudContainer),
  });
  await env.Store.start();
  await env.pump();
  env.Store._meta[MEET_KEY] = { rev: 8, updatedAt: new Date(Date.now() - 60000).toISOString(), deviceId: 'dev-old' };
  env.Store.cache.set(MEET_KEY, oldContainer);
  env.storage.setItem(MEET_KEY, JSON.stringify(oldContainer));

  env.MeetModel.patchCurrent({ groups: oldContainer.meets[0].groups });
  const m = env.MeetModel.getCurrentMeet();
  assert.equal(m.groups.length, 2, '写入前仲裁应采用云端最新组别刷新本地');
  assert.equal(env.calls.filter(call => call.method === 'POST').length, 0, '旧快照不得发任何云端 POST');

  // 合法删除（显式声明 allowSettingsRemoval）仍可正常移除组别
  env.MeetModel.patchCurrent({ groups: oldContainer.meets[0].groups }, { allowSettingsRemoval: true });
  assert.equal(env.MeetModel.getCurrentMeet().groups.length, 1, '显式删除组别允许生效');
});

console.log(`\n✅ ${results.filter(r => r.ok).length}/${results.length} 通过\n`);
if (results.some(r => !r.ok)) process.exit(1);
