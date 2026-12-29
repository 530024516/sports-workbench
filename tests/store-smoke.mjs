/**
 * Store 数据丢失防线回归测试（无浏览器依赖，node tests/store-smoke.mjs 直接跑）
 *
 * 复现的是线上那个「刷新后 pe_sports_meet_v1 从 216 条变成 0 条」的 Bug：
 *   ① 报名页 / 赛程页按 F5，主数据瞬间空
 *   ② 两个页面表现不一致（赛程能靠备份拉起来，报名拉不起来）
 *   ③ 云端被污染成 0 条后，本地不反推，还打印「本次无差异」
 *
 * 做法：把 js/store.js 塞进 vm 沙箱，用假的 localStorage / window / fetch 驱动 Store.start()，
 *       再断言「读到的条数」「有没有把本地数据反推回云端」「有没有被兄弟页面的空值冲掉」。
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE_SOURCE = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');

const MEET_KEY = 'pe_sports_meet_v1';
const BACKUP_KEY = 'pe_sports_meet_backup_v1';
const ATHLETE_COUNT = 216;

/* ------------------------------ 测试用假环境 ------------------------------ */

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

function makeAthletes(count = ATHLETE_COUNT) {
  return Array.from({ length: count }, (_, index) => ({
    id: `a-${index}`, name: `学生${index}`, gender: index % 2 ? '男' : '女', className: '三年级1班', grade: '三年级',
  }));
}

function makeMeetData(count = ATHLETE_COUNT) {
  return {
    athletes: makeAthletes(count),
    registrations: makeAthletes(count).map((a, i) => ({ id: `r-${i}`, athleteId: a.id, eventName: '60米', genderGroup: '男子组' })),
    heats: [],
    laneCount: 4,
  };
}

const EMPTY_MEET = { athletes: [], registrations: [], heats: [], laneCount: 4 };

class FakeStorageEvent extends CustomEvent {
  constructor(init) {
    super('storage');
    this.key = init.key;
    this.newValue = init.newValue ?? null;
    this.oldValue = init.oldValue ?? null;
  }
}

/**
 * @param {object} options
 * @param {Record<string, string>} options.seed localStorage 初始内容（值给对象会自动 JSON 化）
 * @param {(request: {url:string, method:string, body:any}) => any} options.cloud
 *        决定 /api/data 的返回值；返回 pending 可以让请求永远挂着（用来验「不等云端」）
 */
function createStore(options = {}) {
  const { seed = {}, cloud = () => ({ mode: 'supabase', data: {} }), post = null } = options;
  const storage = makeStorage(seed);
  const calls = [];
  const events = [];
  const logs = [];
  const pendingTimers = new Map();
  let timerId = 0;

  const win = new EventTarget();
  win.parent = win;
  win.top = win;
  win.CustomEvent = CustomEvent;
  win.addEventListener('store:sync', event => events.push(event.detail));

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

  const fetchStub = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body });
    if (method === 'POST') {
      // post 钩子可以返回一个自定义响应（用来模拟 502 / 主键冲突）
      if (typeof post === 'function') {
        const custom = await post({ url, method, body });
        if (custom) return custom;
      }
      return { ok: true, status: 200, json: async () => ({ mode: 'supabase', ok: true, report: [] }) };
    }
    const payload = await cloud({ url, method, body });
    if (!payload) return new Promise(() => {});          // 故意挂着：模拟「云端很慢」
    if (typeof payload === 'object' && 'ok' in payload) return payload;   // 直接给一个响应（模拟 4xx/5xx）
    return { ok: true, status: 200, json: async () => payload };
  };

  const silentConsole = ['log', 'warn', 'error'].reduce((acc, level) => {
    acc[level] = (...args) => logs.push(`[${level}] ${args.map(String).join(' ')}`);
    return acc;
  }, {});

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
    __storage: storage,
  };
  sandbox.globalThis = sandbox;

  const context = vm.createContext(sandbox);
  // 追加导出：Store 是脚本顶层 const，沙箱里拿不到，得手动挂出来
  new vm.Script(`${STORE_SOURCE}\n;globalThis.__Store = Store;`, { filename: 'js/store.js' }).runInContext(context);
  const Store = sandbox.__Store;

  const microtasks = async (times = 30) => {
    for (let i = 0; i < times; i += 1) await Promise.resolve();
  };

  /** 跑干 sparing：把 Store 里排的 setTimeout（重试 / 补推）逐个触发 */
  const pump = async (rounds = 40) => {
    for (let i = 0; i < rounds; i += 1) {
      await microtasks();
      if (!timers.pending()) return;
      timers.runNext();
    }
  };

  const meetFromStorage = key => {
    const raw = storage.getItem(key === 'backup' ? BACKUP_KEY : MEET_KEY);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  };
  const athletesIn = value => (value && Array.isArray(value.athletes) ? value.athletes.length
    : Array.isArray(value?.data?.athletes) ? value.data.athletes.length : 0);
  const postsToCloud = () => calls.filter(call => call.method === 'POST' && call.body?.key === MEET_KEY);
  global.__lastLogs = logs;   // --debug 时打印沙箱日志，定位卡死的用例

  return {
    Store,
    window: win,
    storage,
    calls,
    events,
    logs,
    pump,
    meetFromStorage,
    athletesIn,
    postsToCloud,
    /** 模拟「另一个 iframe 把某个键改写成空值」 */
    siblingWriteEmpty(key = MEET_KEY) {
      const event = new FakeStorageEvent({ key, newValue: JSON.stringify(EMPTY_MEET) });
      win.dispatchEvent(event);
    },
    siblingRemove(key = MEET_KEY) {
      win.dispatchEvent(new FakeStorageEvent({ key, newValue: null }));
    },
  };
}

/* ------------------------------ 断言器 ------------------------------ */

const results = [];
async function test(name, fn) {
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('用例超时（可能存在死等/死锁）')), 4000));
  const debug = process.argv.includes('--debug');
  try {
    await Promise.race([fn(), timeout]);
    results.push({ name, ok: true });
    console.log(`  ✅ ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`  ❌ ${name}\n     ${error.message}`);
    if (debug) console.log('     ---- 沙箱日志 ----\n     ' + (global.__lastLogs || []).join('\n     '));
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}（期望 ${expected}，实际 ${actual}）`);
}

/* ------------------------------ 用例 ------------------------------ */

console.log('\n🧪 Store 数据防线回归测试\n');

await test('① 启动第一原则：主数据为空时，不等云端就同步从备份拉起 216 条', async () => {
  const env = createStore({
    seed: { [MEET_KEY]: EMPTY_MEET, [BACKUP_KEY]: { savedAt: Date.now(), key: MEET_KEY, count: ATHLETE_COUNT, data: makeMeetData() } },
    cloud: () => null,                 // 云端永远挂着，任何"等云端"的实现都会挂在这里
  });
  const ready = env.Store.start();
  await env.pump();
  await ready.catch(() => {});
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, 'start() 后应立刻读到备份里的 216 条');
  equal(env.athletesIn(env.meetFromStorage()), ATHLETE_COUNT, 'localStorage 主数据应立刻回写成 216 条');
  assert(env.events.some(detail => Array.isArray(detail?.changed) && detail.changed.includes(MEET_KEY)),
    '应派发 store:sync 事件让页面重绘');
});

await test('② 报名页冷启动：连 read() 之前都没 load 过的场景也能自愈（不等 start）', async () => {
  const env = createStore({
    seed: { [BACKUP_KEY]: { savedAt: Date.now(), key: MEET_KEY, count: ATHLETE_COUNT, data: makeMeetData() } },
    cloud: () => null,
  });
  // 报名页 registration.js 在脚本顶层就 Store.read()，那时 Store.start() 还没被调度起来
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, 'read() 之前未 start 也应命中备份');
});

await test('③ 云端返回 0 条 + 本地有 216 条 → 保住本地且登记手动上传，绝不自动反推', async () => {
  const env = createStore({
    seed: { [MEET_KEY]: makeMeetData() },
    cloud: () => ({ mode: 'supabase', data: { [MEET_KEY]: EMPTY_MEET } }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, '本地 216 条不能被云端 0 条覆盖');
  assert(env.Store.getManualUploadCandidates().includes(MEET_KEY), '应登记为手动「上传本地」候选');
  const repairs = env.postsToCloud().filter(call => env.athletesIn(call.body?.value) === ATHLETE_COUNT);
  equal(repairs.length, 0, '禁止自动反推云端；只有用户手动上传才推');
});

await test('④ 云端返回 0 条 + 本地也是 0 条 → 从备份拉起保住本地，不自动反推云端（不再打印"本次无差异"）', async () => {
  const env = createStore({
    seed: { [MEET_KEY]: EMPTY_MEET, [BACKUP_KEY]: { savedAt: Date.now(), key: MEET_KEY, count: ATHLETE_COUNT, data: makeMeetData() } },
    cloud: () => ({ mode: 'supabase', data: { [MEET_KEY]: EMPTY_MEET } }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, '本地+云端都是空时必须由备份救回来');
  equal(env.athletesIn(env.meetFromStorage()), ATHLETE_COUNT, '恢复后要写回 localStorage');
  equal(env.postsToCloud().some(call => env.athletesIn(call.body?.value) === ATHLETE_COUNT), false,
    '禁止自动反推云端，只有用户手动上传才推');
  assert(!env.logs.some(line => line.includes('本次无差异')), '不能出现「本次无差异」的假成功日志');
});

await test('⑤ 兄弟 iframe 传来空的主数据 → 本页直接无视，保留自己的 216 条', async () => {
  const env = createStore({ seed: { [MEET_KEY]: makeMeetData() }, cloud: () => null });
  await env.Store.start();
  await env.pump();
  env.siblingWriteEmpty();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, '兄弟页面的空状态不许覆盖本地');
  env.siblingRemove();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, '兄弟页面删键（storage newValue=null）也不许清空本地');
});

await test('⑥ 明确的清空指令（一键清空）例外：本页必须真的清空，且不被备份复活', async () => {
  const env = createStore({
    seed: { [MEET_KEY]: makeMeetData(), [BACKUP_KEY]: { savedAt: Date.now(), key: MEET_KEY, count: ATHLETE_COUNT, data: makeMeetData() } },
    cloud: () => ({ mode: 'supabase', data: {} }),
  });
  const step = process.argv.includes('--debug') ? message => console.log(`     [step] ${message}`) : () => {};
  await env.Store.start();
  step('start done');
  await env.pump();
  step('pump done');
  await Promise.race([
    env.Store.purgeMeetData(),
    new Promise((_, reject) => setTimeout(() => reject(new Error('purgeMeetData 卡死')), 1500)),
  ]);
  step('purge done');
  await env.pump();
  step('after purge pump done');
  equal(env.athletesIn(env.meetFromStorage()), 0, '一键清空后 localStorage 主数据应为空');
  assert(!env.storage.getItem(BACKUP_KEY), '一键清空必须连备份一起删');
  // 兄弟页面（另一个 iframe）收到"被清空"的 storage 事件时必须跟着清空，且不能从备份复活
  const sibling = createStore({ seed: Object.fromEntries(env.storage.map), cloud: () => ({ mode: 'supabase', data: {} }) });
  await sibling.Store.start();
  await sibling.pump();
  equal(sibling.athletesIn(sibling.Store.read(MEET_KEY, null)), 0, '清空后新开的页面不能从备份复活');
  sibling.siblingWriteEmpty();
  equal(sibling.athletesIn(sibling.Store.read(MEET_KEY, null)), 0, '清空指令之后传来的空值是要生效的，不能再被防污染拦住');
});

await test('⑦ 云端有 216 条、本地为空且无备份 → 正常采用云端（防线不能误伤正常拉取）', async () => {
  const env = createStore({
    seed: {},
    cloud: () => ({ mode: 'supabase', data: { [MEET_KEY]: makeMeetData() } }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, '云端有数据时应正常落到本地');
});

await test('⑧ 空数据不得写进云端：本地空 + 没有清空意图时，绝不 POST 0 条', async () => {
  const env = createStore({ seed: {}, cloud: () => ({ mode: 'supabase', data: {} }) });
  await env.Store.start();
  await env.pump();
  // 模拟"某页面内存里是空数据却要整个写回"（这正是把云端洗成 0 条的元凶之一）
  env.Store.write(MEET_KEY, EMPTY_MEET);
  await env.pump();
  const posted = env.postsToCloud().filter(call => env.athletesIn(call.body?.value) === 0);
  equal(posted.length, 0, '本机本来就没数据时，不能把空数据推上去污染云端');
});

await test('⑨ 用户亲手点的清空要能写进云端（上面的防线不能误伤真实意图）', async () => {
  const env = createStore({ seed: { [MEET_KEY]: makeMeetData() }, cloud: () => ({ mode: 'supabase', data: { [MEET_KEY]: makeMeetData() } }) });
  await env.Store.start();
  await env.pump();
  await env.Store.writeCritical(MEET_KEY, EMPTY_MEET, { label: '清空全部报名', force: true });
  await env.pump();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), 0, '用户清空后本地应为空');
  assert(env.postsToCloud().some(call => env.athletesIn(call.body?.value) === 0), '用户亲手清空必须真的写到云端');
});

await test('⑩ 备份按存储键分槽：写过项目库 / 模板配置后，报名数据的备份仍在（刷新能自愈）', async () => {
  const env = createStore({
    seed: { [MEET_KEY]: makeMeetData(), [BACKUP_KEY]: { savedAt: Date.now(), key: MEET_KEY, count: ATHLETE_COUNT, data: makeMeetData() } },
    cloud: () => ({ mode: 'supabase', data: {} }),
  });
  await env.Store.start();
  await env.pump();
  env.Store.write('pe_sports_meet_events_v1', [{ name: '60米' }]);
  env.Store.write('pe_meet_template_config_v1', { gradeLimit: false });
  await env.pump();
  // 兄弟 iframe 把 main key 洗成了 0 条（没有清空意图）
  env.storage.setItem(MEET_KEY, JSON.stringify(EMPTY_MEET));
  env.siblingWriteEmpty();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, '本页有数据时，兄弟页面的空快照一律无视');
  // 然后再按 F5：新 Store 实例从盘上读到的已经是 0 条，此时必须还能被备份拉起来
  const reloaded = createStore({
    seed: { ...Object.fromEntries(env.storage.map), [MEET_KEY]: EMPTY_MEET },
    cloud: () => ({ mode: 'supabase', data: { [MEET_KEY]: EMPTY_MEET } }),
  });
  await reloaded.Store.start();
  await reloaded.pump();
  equal(reloaded.athletesIn(reloaded.Store.read(MEET_KEY, null)), ATHLETE_COUNT,
    '刷新后本地+云端都是 0 条，备份必须还能把 216 条拉回来（备份没被别的键顶掉）');
});

await test('⑪ 过期的清空指令不得生效：残留的世代号不能抹掉之后新导入的数据', async () => {
  const env = createStore({
    seed: {
      [MEET_KEY]: makeMeetData(),
      // 模拟"很久以前做过一次一键清空"，世代号一直留在 localStorage 里
      [ 'pe_meet_purge_epoch_v1']: JSON.stringify({ epoch: 3, at: Date.now() - 3600 * 1000 }),
    },
    cloud: () => ({ mode: 'supabase', data: {} }),
  });
  await env.Store.start();
  await env.pump();
  env.siblingWriteEmpty();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, '一小时前清空的世代号不能清掉今天的 216 条');
});

await test('⑫ read() 早于 start() 时必须从 localStorage 取到数据（不能返回 null 让 UI 空白）', async () => {
  const env = createStore({ seed: { [MEET_KEY]: makeMeetData() }, cloud: () => null });
  // 报名页 registration.js 顶层就是 pageData = loadMeetData()，那时 Store.start() 还没跑
  const value = env.Store.read(MEET_KEY, null);
  equal(env.athletesIn(value), ATHLETE_COUNT, 'start() 之前 read() 也必须是 216 条');
});

await test('⑬ window.forceRecover()：暂停云端 → 备份强行写回主键 → 云端再也盖不动', async () => {
  const env = createStore({
    seed: { [MEET_KEY]: makeMeetData(), [BACKUP_KEY]: { savedAt: Date.now(), key: MEET_KEY, count: ATHLETE_COUNT, data: makeMeetData() } },
    cloud: () => ({ mode: 'supabase', data: { [MEET_KEY]: EMPTY_MEET } }),   // 云端是 0 条
  });
  await env.Store.start();
  await env.pump();
  // 模拟"刷新一瞬间主数据被谁写成了 0"
  env.Store.cache.set(MEET_KEY, EMPTY_MEET);
  env.storage.setItem(MEET_KEY, JSON.stringify(EMPTY_MEET));
  const report = env.Store.forceRecover();
  assert(report.ok, 'forceRecover 应报告恢复成功');
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, 'forceRecover 后立刻能读到 216 条');
  equal(env.athletesIn(env.meetFromStorage()), ATHLETE_COUNT, 'forceRecover 必须写回 localStorage');
  assert(env.Store._cloudPaused === true, 'forceRecover 必须暂停云端同步');
  // 暂停之后再同步：云端的 0 条一个键都不许改
  await env.Store.sync();
  await env.pump();
  equal(env.athletesIn(env.Store.read(MEET_KEY, null)), ATHLETE_COUNT, '暂停期间云端 0 条绝不能再覆盖本地');
  // 派发了 store:sync，页面靠它重绘
  assert(env.events.some(detail => Array.isArray(detail?.changed) && detail.changed.includes(MEET_KEY)),
    'forceRecover 必须派发 store:sync 让页面重绘');
});

await test('⑭ forceRecover 之后可以手动把数据推回云端修好被污染的云表', async () => {
  const env = createStore({
    seed: { [MEET_KEY]: EMPTY_MEET, [BACKUP_KEY]: { savedAt: Date.now(), key: MEET_KEY, count: ATHLETE_COUNT, data: makeMeetData() } },
    cloud: () => ({ mode: 'supabase', data: { [MEET_KEY]: EMPTY_MEET } }),
  });
  await env.Store.start();
  await env.pump();
  env.Store.forceRecover();
  env.Store.pushLocalToCloud();
  await env.pump();
  assert(env.postsToCloud().some(call => env.athletesIn(call.body?.value) === ATHLETE_COUNT),
    'pushLocalToCloud() 必须把 216 条推回云端');
});

/* ---------- 体测数据这场灾难的专项防线 ---------- */

const FITNESS_KEY = 'pe_fitness_records';
const FITNESS_ROWS = [
  { id: 'F1', studentId: 's1', value: 7.2 },
  { id: 'F2', studentId: 's2', value: 8.1 },
  { id: 'F3', studentId: 's3', value: 6.5 },
];

/* ---------- 「云端教案被反向清空」这场灾难的专项防线 ---------- */

const LESSON_KEY = 'pe_lesson_plans';
const LESSON_ROWS = [
  { id: 'L1', title: '水平四·篮球行进间投篮', content: '第 1 课时' },
  { id: 'L2', title: '水平四·蹲踞式起跑', content: '第 2 课时' },
];
const LOCK_PREFIX = 'pe_store_unconfirmed_v1::';

await test('⑮ 云端接口 5xx：本地体测数据必须原样保留，一个字都不能改', async () => {
  const env = createStore({
    seed: { [FITNESS_KEY]: FITNESS_ROWS },
    cloud: () => ({ ok: false, status: 502, json: async () => ({ error: '读写 Supabase 失败' }) }),
  });
  await env.Store.start();
  await env.pump();
  const value = env.Store.read(FITNESS_KEY, []);
  equal(value.length, 3, '云端 502 时本地体测数据必须完整保留');
  equal(JSON.stringify(value), JSON.stringify(FITNESS_ROWS), '内容不能被改动');
  equal(JSON.parse(env.storage.getItem(FITNESS_KEY)).length, 3, 'localStorage 镜像也不能被洗掉');
});

await test('⑯ 云端返回空数组 + 本地有体测数据 → 拒绝覆盖，登记手动上传不自动反推', async () => {
  const env = createStore({
    seed: { [FITNESS_KEY]: FITNESS_ROWS },
    cloud: () => ({ mode: 'supabase', data: { [FITNESS_KEY]: [] } }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.Store.read(FITNESS_KEY, []).length, 3, '云端空数组不许覆盖本地体测数据');
  equal(JSON.parse(env.storage.getItem(FITNESS_KEY)).length, 3, 'localStorage 镜像也要保住');
  assert(env.Store.getManualUploadCandidates().includes(FITNESS_KEY), '应登记为手动上传候选');
  const posts = env.calls.filter(call => call.method === 'POST' && call.body?.key === FITNESS_KEY);
  equal(posts.length, 0, '禁止自动反推云端');
});

await test('⑰ 连续写云端失败 3 次 → 熔断：停止重试 + 红色错误，数据仍在本机', async () => {
  const env = createStore({
    seed: { [FITNESS_KEY]: FITNESS_ROWS },
    cloud: () => ({ mode: 'supabase', data: { [FITNESS_KEY]: FITNESS_ROWS } }),
    post: () => ({ ok: false, status: 502, json: async () => ({ error: 'duplicate key value violates unique constraint "fitness_records_pkey"' }) }),
  });
  await env.Store.start();
  await env.pump();
  env.Store.write(FITNESS_KEY, [...FITNESS_ROWS, { id: 'F4', studentId: 's4', value: 9.0 }]);
  await env.pump();
  // 反复同步：每一次补推都会再失败一次
  for (let round = 0; round < 4; round += 1) {
    await env.Store.sync();
    await env.pump();
  }
  const failed = env.Store.getFailedWrites();
  equal(failed.length, 1, '失败的键要被熔断（出队、不再重试）');
  equal(failed[0].key, FITNESS_KEY, '熔断的是体测数据这个键');
  assert(failed[0].attempts >= 3, `至少失败 3 次才熔断（实际 ${failed[0].attempts}）`);
  assert(env.logs.some(line => line.includes('数据同步失败，可能是数据结构冲突')),
    '必须打印红色错误「数据同步失败，可能是数据结构冲突」');
  equal(env.Store.read(FITNESS_KEY, []).length, 4, '熔断后本地数据一条都不能少');
  // 熔断后不再重试：再同步几次，POST 次数不再增长
  const postsBefore = env.calls.filter(call => call.method === 'POST').length;
  for (let round = 0; round < 3; round += 1) {
    await env.Store.sync();
    await env.pump();
  }
  const postsAfter = env.calls.filter(call => call.method === 'POST').length;
  equal(postsAfter, postsBefore, '熔断后不得继续重试（否则就是无限重试死循环）');
});

await test('⑱ 熔断之后：云端再返回空数据，本地依然原封不动', async () => {
  const env = createStore({
    seed: { [FITNESS_KEY]: FITNESS_ROWS },
    cloud: () => ({ mode: 'supabase', data: { [FITNESS_KEY]: [] } }),
    post: () => ({ ok: false, status: 502, json: async () => ({ error: 'boom' }) }),
  });
  await env.Store.start();
  await env.pump();
  env.Store.write(FITNESS_KEY, [...FITNESS_ROWS, { id: 'F9' }]);
  await env.pump();
  for (let round = 0; round < 4; round += 1) {
    await env.Store.sync();
    await env.pump();
  }
  equal(env.Store.getFailedWrites().length, 1, '已熔断');
  equal(env.Store.read(FITNESS_KEY, []).length, 4, '熔断的键绝不能被云端空数据覆盖');
  equal(JSON.parse(env.storage.getItem(FITNESS_KEY)).length, 4, 'localStorage 也不能被洗空');
});

await test('⑲ 本地本来就是空 → 空快照绝不能推上云端（推上去就把表洗成 0 条）', async () => {
  const env = createStore({ seed: {}, cloud: () => ({ mode: 'supabase', data: {} }) });
  await env.Store.start();
  await env.pump();
  env.Store.write(FITNESS_KEY, []);
  await env.pump();
  const emptyPush = env.calls.find(call => call.method === 'POST' && call.body?.key === FITNESS_KEY
    && Array.isArray(call.body.value) && call.body.value.length === 0);
  assert(!emptyPush, '空数组不能被推上云端');
});

await test('⑳ 用户亲手清空 → 必须【显式声明】clearIntent 才推空，并带上 clear 标记', async () => {
  // ① 没有清空声明的"从有变无" → 一律不推云端
  //    （这正是「手机端刷新 → 云端教案凭空消失」的元凶：页面初始化把空快照写回去，
  //      旧逻辑把它当成"用户主动清空"，带着 clear=true 推上云端）
  const env = createStore({
    seed: { [FITNESS_KEY]: FITNESS_ROWS },
    cloud: () => ({ mode: 'supabase', data: { [FITNESS_KEY]: FITNESS_ROWS } }),
  });
  await env.Store.start();
  await env.pump();
  env.Store.write(FITNESS_KEY, []);
  await env.pump();
  const silentPush = env.calls.find(call => call.method === 'POST' && call.body?.key === FITNESS_KEY);
  assert(!silentPush, '没有清空声明时，绝不能把空数据推上云端');

  // ② 显式声明 clearIntent → 才允许推空，并带 clear / clearIntent 标记
  const env2 = createStore({
    seed: { [FITNESS_KEY]: FITNESS_ROWS },
    cloud: () => ({ mode: 'supabase', data: { [FITNESS_KEY]: FITNESS_ROWS } }),
  });
  await env2.Store.start();
  await env2.pump();
  env2.Store.write(FITNESS_KEY, [], { clearIntent: true });
  await env2.pump();
  const clearPush = env2.calls.find(call => call.method === 'POST' && call.body?.key === FITNESS_KEY);
  assert(clearPush, '用户亲手清空要真的推到云端');
  equal(clearPush.body.clear, true, '清空必须带 clear=true 标记');
  equal(clearPush.body.clearIntent, true, '清空必须带 clearIntent=true 标记');
  assert(clearPush.body.snapshotAt, '推送必须带上本地快照时间（两端同时在线时的并发保护依据）');
});

/* ---------- 「云端教案被手机端反向清空」这场灾难的专项防线 ---------- */

await test('㉓ 手机端：本地是空的 + 盘上留着一把"空值锁" → 云端的教案必须能落地并重绘', async () => {
  const env = createStore({
    seed: {
      [LESSON_KEY]: [],
      // 旧版留下的保护锁：护的是一份空数据（页面初始化时写回的空快照）
      [`${LOCK_PREFIX}${LESSON_KEY}`]: JSON.stringify({ at: Date.now(), critical: false, clear: false, attempts: 0 }),
    },
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: LESSON_ROWS } }),
  });
  await env.Store.start();
  await env.pump();
  const local = env.Store.read(LESSON_KEY, []);
  equal(local.length, LESSON_ROWS.length, '本地必须拿到云端的教案（空值锁不能把它挡在门外）');
  assert(env.events.some(detail => Array.isArray(detail?.changed) && detail.changed.includes(LESSON_KEY)),
    '必须派发 store:sync 事件让页面重绘');
  assert(env.storage.getItem(`${LOCK_PREFIX}${LESSON_KEY}`) === null, '空值锁必须被作废（它护不住任何东西）');
});

await test('㉔ 云端有有效数据 + 本地是空的 → 强制用云端覆盖本地，且绝不把空推回云端', async () => {
  const env = createStore({
    seed: { [LESSON_KEY]: [] },
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: LESSON_ROWS } }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.Store.read(LESSON_KEY, []).length, LESSON_ROWS.length, '云端有数据时，本地空缓存必须被覆盖');
  const emptyPush = env.calls.find(call => call.method === 'POST'
    && call.body?.key === LESSON_KEY && Array.isArray(call.body?.value) && call.body.value.length === 0);
  assert(!emptyPush, '绝不允许把空数组推回云端（这就是云端被反向清空的元凶）');
});

await test('㉕ 刷新后：盘上的空值锁被作废，且不会被当成"待补推"把空推回云端', async () => {
  const env = createStore({
    seed: {
      [LESSON_KEY]: [],
      [`${LOCK_PREFIX}${LESSON_KEY}`]: JSON.stringify({ at: Date.now(), critical: false, clear: false, attempts: 0 }),
    },
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: LESSON_ROWS } }),
  });
  await env.Store.start();
  await env.pump();
  const emptyPush = env.calls.find(call => call.method === 'POST'
    && call.body?.key === LESSON_KEY && Array.isArray(call.body?.value) && call.body.value.length === 0);
  assert(!emptyPush, '陈旧的空值锁不得被补推成一次"把云端清空"的 POST');
  equal(env.Store.getPendingWrites().filter(item => item.key === LESSON_KEY).length, 0,
    '空值锁不得留在待写队列里');
});

await test('㉖ restoreCloudData()：把本地缓存里的数据推回云端（云端被洗空后的抢救脚本）', async () => {
  const env = createStore({
    seed: { [LESSON_KEY]: LESSON_ROWS },
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: [] } }),
  });
  await env.Store.start();
  await env.pump();
  const before = env.calls.length;
  const report = await env.Store.restoreCloudData([LESSON_KEY]);
  const done = report.find(item => item.key === LESSON_KEY && item.status === 'ok');
  assert(done, '应该成功把本地数据推回云端');
  const push = env.calls.slice(before).find(call => call.method === 'POST' && call.body?.key === LESSON_KEY);
  assert(push, '必须真的发出 POST');
  equal(push.body.value.length, LESSON_ROWS.length, '推回云端的条数要对');
  equal(push.body.clear !== true, true, '抢救动作绝不能带清空标记');
  equal(push.body.clearIntent !== true, true, '抢救动作绝不能带清空意图');
});

await test('㉗ 抢救脚本只用"更全"的那份覆盖云端（云端更全时不动它）', async () => {
  const env = createStore({
    seed: { [LESSON_KEY]: LESSON_ROWS.slice(0, 1) },   // 本地只有 1 条
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: LESSON_ROWS } }), // 云端有 2 条
  });
  await env.Store.start();
  await env.pump();
  const before = env.calls.length;
  const report = await env.Store.restoreCloudData([LESSON_KEY]);
  const item = report.find(entry => entry.key === LESSON_KEY);
  equal(item.status, 'skipped', '云端更全时不该用本地那份去覆盖');
  const push = env.calls.slice(before).find(call => call.method === 'POST' && call.body?.key === LESSON_KEY);
  assert(!push, '不该发出任何覆盖云端的 POST');
});

await test('㉘ 空载荷永远不发：连 clearIntent 也不行，清空只走专属通道', async () => {
  const env = createStore({
    seed: { [LESSON_KEY]: LESSON_ROWS },
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: LESSON_ROWS } }),
  });
  await env.Store.start();
  await env.pump();
  env.Store.write(LESSON_KEY, [], { clearIntent: true });
  await env.pump();
  const arrayPush = env.calls.find(call => call.method === 'POST' && Array.isArray(call.body?.value));
  assert(!arrayPush, '绝不允许发出 value 是数组的请求（哪怕带 clearIntent）');
  const clearPush = env.calls.find(call => call.method === 'POST' && call.body?.clearIntent === true);
  assert(clearPush, '清空必须走专属通道（clearIntent:true）');
  equal(clearPush.body.value, null, '清空请求的 value 必须是 null');
});

await test('㉙ 过期的"清空锁"绝不再执行（防止几天前的删除把今天的云端删光）', async () => {
  const oldAt = Date.now() - 60 * 60 * 1000;          // 一小时前
  const env = createStore({
    seed: {
      [LESSON_KEY]: [LESSON_ROWS[0]],                  // 本地还留着一条旧的
      [`${LOCK_PREFIX}${LESSON_KEY}`]: JSON.stringify({ at: oldAt, critical: true, clear: true, attempts: 0 }),
    },
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: LESSON_ROWS } }),
  });
  await env.Store.start();
  await env.pump();
  const clears = env.calls.filter(call => call.method === 'POST' && call.body?.clearIntent === true);
  equal(clears.length, 0, '过期的清空指令绝不能执行');
  equal(env.Store.read(LESSON_KEY, []).length, LESSON_ROWS.length, '云端的数据必须落到本地');
});

await test('㉚ 待补推队列里的空数组也绝不发送（_flushPending 的死规则）', async () => {
  const env = createStore({
    seed: { [LESSON_KEY]: LESSON_ROWS },
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: LESSON_ROWS } }),
  });
  await env.Store.start();
  await env.pump();
  const before = env.calls.length;
  const sent = await env.Store._persistEntry(LESSON_KEY, { value: [], at: Date.now(), clear: false });
  equal(sent, false, '空数组必须被拦下');
  const posts = env.calls.slice(before).filter(call => call.method === 'POST');
  equal(posts.length, 0, '绝不允许发出任何请求');
});

await test('㉛ pullCloudOnly()：只拉不推（零 POST），且无视未确认锁强制用云端覆盖本地', async () => {
  const env = createStore({
    seed: {
      [LESSON_KEY]: [],
      [`${LOCK_PREFIX}${LESSON_KEY}`]: JSON.stringify({ at: Date.now(), critical: true, clear: false, attempts: 0 }),
    },
    cloud: () => ({ mode: 'supabase', data: { [LESSON_KEY]: LESSON_ROWS } }),
  });
  await env.Store.start();
  await env.pump();
  const before = env.calls.length;
  const changed = await env.Store.pullCloudOnly([LESSON_KEY]);
  assert(Array.isArray(changed), '应返回变更的键列表');
  equal(env.Store.read(LESSON_KEY, []).length, LESSON_ROWS.length, '必须强制用云端数据覆盖本地');
  const posts = env.calls.slice(before).filter(call => call.method === 'POST');
  equal(posts.length, 0, '纯拉取：绝对不许发出任何 POST');
});

/* ============ 🏠 架构解耦：pe_big_unit_design_v1 是「仅本机草稿」 ============ */
const UNIT_KEY_LOCAL = 'pe_big_unit_design_v1';
const RESOURCES_KEY = 'pe_offline_resources_v1';
const LOCAL_DRAFT = {
  meta: { unitTitle: '篮球大单元' }, objectives: '运动能力：能完成急停急起变向运球。',
  lessons: [{ no: 1, objectives: '能说出屈膝含胸的发力顺序。', content: '', method: '' }],
};

function postsAbout(env, key) {
  return env.calls.filter(call => call.method === 'POST'
    && (call.body?.key === key
      || (call.body?.values && Object.prototype.hasOwnProperty.call(call.body.values, key))
      || JSON.stringify(call.body || {}).includes(key)));
}

await test('㉜ 仅本地白名单：write() 只落 localStorage，一个 POST 都不发', async () => {
  const env = createStore({
    seed: { [UNIT_KEY_LOCAL]: LOCAL_DRAFT },
    cloud: () => ({ mode: 'supabase', data: {} }),
  });
  await env.Store.start();
  await env.pump();
  const before = env.calls.length;
  env.Store.write(UNIT_KEY_LOCAL, { ...LOCAL_DRAFT, objectives: '改过的本机草稿' });
  await env.pump();
  equal(postsAbout(env, UNIT_KEY_LOCAL).length, 0, '主键绝不产生任何云端写请求');
  equal(env.calls.slice(before).filter(call => call.method === 'POST').length, 0, '连其它 POST 都不该因它触发');
  equal(env.Store.read(UNIT_KEY_LOCAL).objectives, '改过的本机草稿', '内存缓存已更新');
  equal(JSON.parse(env.storage.getItem(UNIT_KEY_LOCAL)).objectives, '改过的本机草稿', 'localStorage 已落盘');
  equal(env.Store.isLocalOnly(UNIT_KEY_LOCAL), true, '白名单认得这个键');
  equal(env.Store.isLocalOnly(RESOURCES_KEY), false, '离线资源库必须仍走云端');
});

await test('㉝ _applyCloud 碰到云端旧草稿：不覆盖本地、也不反推云端', async () => {
  const env = createStore({
    seed: { [UNIT_KEY_LOCAL]: LOCAL_DRAFT },
    // 模拟旧服务端 / 历史脏数据仍把这个键带回来
    cloud: () => ({ mode: 'supabase', data: { [UNIT_KEY_LOCAL]: { meta: {}, objectives: '' } } }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.Store.read(UNIT_KEY_LOCAL).objectives, LOCAL_DRAFT.objectives, '本机草稿原封不动');
  equal(postsAbout(env, UNIT_KEY_LOCAL).length, 0, '不会把本地草稿反推回云端');
  equal(env.Store.isViewPinned(UNIT_KEY_LOCAL), false, '该键的视图优先级锁已失效');
});

await test('㉞ writeCritical / clearKey 遇到该键也不发任何云端请求', async () => {
  const env = createStore({
    seed: { [UNIT_KEY_LOCAL]: LOCAL_DRAFT },
    cloud: () => ({ mode: 'supabase', data: {} }),
  });
  await env.Store.start();
  await env.pump();
  const before = env.calls.length;
  const critical = await env.Store.writeCritical(UNIT_KEY_LOCAL, { ...LOCAL_DRAFT, assessment: '达标' });
  equal(critical.ok, true, '返回保存成功（指本机保存成功）');
  equal(critical.localOnly, true, '明确标记只存本机');
  await env.pump();
  equal(postsAbout(env, UNIT_KEY_LOCAL).length, 0, 'writeCritical 不发 POST');
  const cleared = await env.Store.clearKey(UNIT_KEY_LOCAL);
  equal(cleared.cloudCleared, false, '清空不涉及云端');
  equal(cleared.cloudSkipped, true, '明确标记云端跳过');
  await env.pump();
  equal(env.calls.slice(before).filter(call => call.method === 'POST').length, 0, '整段零 POST');
  equal(env.storage.getItem(UNIT_KEY_LOCAL), null, '本机主键已清掉');
});

await test('㉟ 启动不等云端：GET 一直挂着，本地草稿也能立刻读到', async () => {
  const env = createStore({
    seed: { [UNIT_KEY_LOCAL]: LOCAL_DRAFT },
    cloud: () => null,                 // 故意让云端请求永远 pending
  });
  await env.Store.start();             // 有本地缓存 → 立即 _finishStart()，不等云端
  equal(env.Store.isReady, true, '首屏已就绪，没有被云端拖住');
  equal(env.Store.read(UNIT_KEY_LOCAL).objectives, LOCAL_DRAFT.objectives, '直接从本地读到草稿');
});

await test('㊱ hardResetAll 连本机草稿 / 分步备份 / 云端锁一起清干净', async () => {
  const env = createStore({
    seed: {
      [UNIT_KEY_LOCAL]: LOCAL_DRAFT,
      [`${UNIT_KEY_LOCAL}__step_backup`]: { savedAt: Date.now(), data: LOCAL_DRAFT },
      [`${UNIT_KEY_LOCAL}__local_backup`]: LOCAL_DRAFT,
      [`${LOCK_PREFIX}${UNIT_KEY_LOCAL}`]: JSON.stringify({ at: Date.now(), clear: false }),
      'pe_store_view_pin_v1': JSON.stringify({ [UNIT_KEY_LOCAL]: { epoch: 1, at: Date.now() } }),
    },
    cloud: () => ({ mode: 'supabase', data: {} }),
  });
  await env.Store.start();
  await env.pump();
  env.Store.hardResetAll({ reload: false });
  equal(env.storage.getItem(UNIT_KEY_LOCAL), null, '主键已清');
  equal(env.storage.getItem(`${UNIT_KEY_LOCAL}__step_backup`), null, '分步备份已清');
  equal(env.storage.getItem(`${UNIT_KEY_LOCAL}__local_backup`), null, '镜像备份已清');
  equal(env.storage.getItem('pe_store_view_pin_v1'), null, '旧视图锁摘要已清');
  equal(env.Store.read(UNIT_KEY_LOCAL, null), null, '读出来是干净的空值');
});

await test('㊲ 离线资源库仍是唯一云端入口：写它会正常 POST', async () => {
  const env = createStore({
    seed: {},
    cloud: () => ({ mode: 'supabase', data: {} }),
  });
  await env.Store.start();
  await env.pump();
  const before = env.calls.length;
  env.Store.write(RESOURCES_KEY, [{ id: 'ur1', content: '篮球大单元', modules_json: LOCAL_DRAFT }]);
  await env.pump();
  const posts = env.calls.slice(before).filter(call => call.method === 'POST');
  assert(posts.length > 0, '离线资源库必须照常推云端');
  assert(JSON.stringify(posts[0].body || {}).includes(RESOURCES_KEY), 'POST 里带的是资源库键');
  equal(env.Store.isLocalOnly(RESOURCES_KEY), false, '资源库不在仅本地白名单里');
});

/* ============ 🗑️ pe_students 彻底退役：不再拉、不再存、不再推 ============ */
const RETIRED_STUDENTS_KEY = 'pe_students';

await test('㊳ 启动即清掉 pe_students 全套本地残留；云端就算下发也不落本地、不反推', async () => {
  const legacy = Array.from({ length: 300 }, (_, i) => ({ id: `S${i}`, name: `学生${i}` }));
  const env = createStore({
    seed: {
      [MEET_KEY]: makeMeetData(2),
      [RETIRED_STUDENTS_KEY]: legacy,
      [`${RETIRED_STUDENTS_KEY}__local_backup`]: legacy,
      [`${RETIRED_STUDENTS_KEY}__step_backup`]: legacy,
      [`${LOCK_PREFIX}${RETIRED_STUDENTS_KEY}`]: JSON.stringify({ at: Date.now(), critical: true }),
      [`pe_sports_meet_backup_v1::${RETIRED_STUDENTS_KEY}`]: legacy,
      'pe_store_view_pin_v1': JSON.stringify({
        [RETIRED_STUDENTS_KEY]: { epoch: 1, at: Date.now() },
        [MEET_KEY]: { epoch: 2, at: Date.now() },
      }),
    },
    // 老后端仍把废弃学生数据下发：前端必须完全无视
    cloud: () => ({ mode: 'supabase', data: { [RETIRED_STUDENTS_KEY]: legacy, [MEET_KEY]: makeMeetData(2) } }),
  });
  await env.Store.start();
  await env.pump();

  equal(env.Store.isRetiredKey(RETIRED_STUDENTS_KEY), true, '退役名单认得它');
  equal(env.Store.isLocalOnly(RETIRED_STUDENTS_KEY), false, '它不是「仅本机草稿」—— 是完全不存在');
  assert(!env.window.CLOUD_KEYS.includes(RETIRED_STUDENTS_KEY), 'CLOUD_KEYS 里绝不能有它');
  assert(env.window.RETIRED_LOCAL_KEYS.includes(RETIRED_STUDENTS_KEY), '退役名单要暴露给自检');
  [
    RETIRED_STUDENTS_KEY,
    `${RETIRED_STUDENTS_KEY}__local_backup`,
    `${RETIRED_STUDENTS_KEY}__step_backup`,
    `${LOCK_PREFIX}${RETIRED_STUDENTS_KEY}`,
    `pe_sports_meet_backup_v1::${RETIRED_STUDENTS_KEY}`,
  ].forEach(key => equal(env.storage.getItem(key), null, `${key} 已从 localStorage 释放`));
  const pins = JSON.parse(env.storage.getItem('pe_store_view_pin_v1') || '{}');
  equal(pins[RETIRED_STUDENTS_KEY], undefined, '视图锁摘要里的退役键条目被抹掉');
  assert(pins[MEET_KEY], '其它键的视图锁摘要不受影响');
  equal(env.Store.read(RETIRED_STUDENTS_KEY, []).length, 0, '云端下发的废数据没有落到本地');
  equal(env.calls.filter(call => call.method === 'POST'
    && JSON.stringify(call.body || {}).includes(RETIRED_STUDENTS_KEY)).length, 0,
  '没有任何一次 POST 把它推回云端');
  equal(env.Store.read(MEET_KEY).athletes.length, 2, '正常业务数据照常可用');
});

await test('㊴ 退役键所有写入通道零请求（write / writeCritical / _persist / clearKey）', async () => {
  const env = createStore({
    seed: { [MEET_KEY]: makeMeetData(2) },
    cloud: () => ({ mode: 'supabase', data: { [MEET_KEY]: makeMeetData(2) } }),
  });
  await env.Store.start();
  await env.pump();
  const before = env.calls.length;

  env.Store.write(RETIRED_STUDENTS_KEY, [{ id: 'S9' }]);
  const critical = await env.Store.writeCritical(RETIRED_STUDENTS_KEY, [{ id: 'S8' }]);
  const persisted = await env.Store._persist(RETIRED_STUDENTS_KEY, [{ id: 'S7' }]);
  const clearPushed = await env.Store._persistClear(RETIRED_STUDENTS_KEY);
  const cleared = await env.Store.clearKey(RETIRED_STUDENTS_KEY);
  await env.pump();

  equal(critical.retired, true, 'writeCritical 明确回 retired');
  equal(critical.ok, false, '不能谎报云端保存成功');
  equal(persisted, false, '_persist 直接短路');
  equal(clearPushed, false, '_persistClear 直接短路');
  equal(cleared.retired, true, 'clearKey 明确回 retired');
  equal(cleared.cloudCleared, false, '没有云端行可清');
  equal(env.storage.getItem(RETIRED_STUDENTS_KEY), null, '本地不许复活');
  equal(env.calls.slice(before).filter(call => call.method === 'POST').length, 0, '整段零 POST');
});

const KB_KEY = 'pe_sports_kb_v1';
const kbSnapshot = (nodes = [], clearedAt) => ({
  version: 1,
  nodes,
  cards: [],
  checks: [],
  manual: [],
  settings: {},
  meta: clearedAt ? { clearedAt } : {},
});

await test('㊵ 本地空 + 旧 clearedAt + 云端有数据 → 采用云端，不反推空数据', async () => {
  const oldClearedAt = Date.now() - 30 * 60 * 1000;   // 30 分钟前，已过期
  const cloudNodes = Array.from({ length: 6 }, (_, i) => ({ id: `n-${i}`, title: `成果${i}` }));
  const env = createStore({
    seed: {
      [KB_KEY]: kbSnapshot([], oldClearedAt),
      [`pe_store_cleared_v1::${KB_KEY}`]: JSON.stringify({ at: oldClearedAt }),
    },
    cloud: () => ({ mode: 'supabase', partial: false, data: { [KB_KEY]: kbSnapshot(cloudNodes) } }),
  });
  await env.Store.start();
  await env.pump();
  const stored = env.Store.read(KB_KEY, null);
  equal(stored?.nodes?.length, 6, '必须拉取云端 6 条成果，而不是保持本地空');
  const posts = env.calls.filter(call => call.method === 'POST' && call.body?.key === KB_KEY);
  equal(posts.length, 0, '不得把本地空数据 POST 上云覆盖线上数据');
  assert(env.logs.some(line => line.includes('采用云端，取消本地空反推')),
    '应打印「云端有数据，采用云端，取消本地空反推」诊断');
});

await test('㊶ clearedAt 超过 10 分钟自动失效，新鲜标记仍有效', async () => {
  const env = createStore({ seed: {} });
  const stale = Date.now() - 20 * 60 * 1000;
  const fresh = Date.now() - 1000;
  env.Store.markCleared(KB_KEY, stale);
  equal(env.Store.isCleared(KB_KEY), 0, '过期清空标记必须自动失效');
  env.Store.markCleared(KB_KEY, fresh);
  equal(env.Store.isCleared(KB_KEY), fresh, '10 分钟内的清空标记仍应有效');
});

await test('㊷ 本地有数据、云端空 → 全站统一禁止启动自动补推，登记手动上传候选', async () => {
  const localNodes = [{ id: 'n-local', title: '本地成果' }];
  const env = createStore({
    seed: {
      [KB_KEY]: kbSnapshot(localNodes),
      pe_lesson_plans: { items: [{ id: 'l-1', title: '本地教案' }] },
    },
    cloud: () => ({ mode: 'supabase', partial: false, data: {} }),
  });
  await env.Store.start();
  await env.pump();
  const lessonPosts = env.calls.filter(call => call.method === 'POST'
    && call.body?.key === 'pe_lesson_plans');
  equal(lessonPosts.length, 0, '非知识库键也禁止启动自动补推，避免旧缓存反向覆盖云端');
  const kbPosts = env.calls.filter(call => call.method === 'POST' && call.body?.key === KB_KEY);
  equal(kbPosts.length, 0, '知识库禁止启动自动补推，避免旧浏览器覆盖云端');
  assert(env.Store.getManualUploadCandidates().length > 0, '应登记手动上传候选供用户确认');
});

await test('㊸ 校队/课表/教案本地空时同样不反推，采用云端数据', async () => {
  for (const key of ['pe_team_training_v1', 'pe_schedule_v1', 'pe_lesson_plans']) {
    const cloudValue = { items: [{ id: 'cloud-1', title: '云端数据' }] };
    const env = createStore({
      seed: { [key]: {} },
      cloud: () => ({ mode: 'supabase', partial: false, data: { [key]: cloudValue } }),
    });
    await env.Store.start();
    await env.pump();
    const stored = env.Store.read(key, null);
    assert(stored?.items?.length === 1, `${key} 应采用云端数据`);
    const posts = env.calls.filter(call => call.method === 'POST' && call.body?.key === key);
    equal(posts.length, 0, `${key} 本地空时不得反推上云`);
  }
});

function kbFullSnapshot() {
  return {
    version: 1,
    nodes: [{ id: 'n1', title: '节点1' }, { id: 'n2', title: '节点2' }],
    cards: [{ id: 'c1', title: '卡片1' }],
    checks: [],
    manual: [
      ...Array.from({ length: 6 }, (_, index) => ({
        id: `M_RESULT_${index}`, type: '成果', title: `成果${index}`, category: '我的成果',
      })),
      { id: 'M_DOC', type: '文稿', title: '文稿', content: '正文', category: '课题教研' },
      { id: 'M_PROC', type: '流程', title: '流程', steps: [{ title: '步骤1' }], category: '运动会/大课间方案与安全预案' },
    ],
    settings: {}, meta: { rev: 3, updatedAt: '2026-12-23T10:00:00.000Z', deviceId: 'dev-new' },
  };
}

function kbTruncatedSnapshot(full) {
  return {
    ...full, nodes: [], cards: [], manual: full.manual.slice(0, 6),
    meta: { rev: 1, updatedAt: '2026-12-22T10:00:00.000Z', deviceId: 'dev-old' },
  };
}

await test('㊹ 知识库完整性画像：只拦整类/多条/卡片节点丢失，不误伤正常删 1 条', () => {
  const full = kbFullSnapshot();
  const truncated = kbTruncatedSnapshot(full);
  const lessOneResult = { ...full, manual: [...full.manual.slice(0, 5), ...full.manual.slice(6)] };
  const env = createStore();
  assert(env.Store._kbIsTruncated(truncated, full), '6 条成果相对完整 8 条应判为截断');
  assert(!env.Store._kbIsTruncated(full, truncated), '完整副本不应判为截断');
  assert(!env.Store._kbIsTruncated(lessOneResult, full), '删 1 条成果（类型不变）不应被误判为截断');
  assert(env.Store._kbIsTruncated({ ...full, manual: full.manual.slice(0, 7) }, full),
    '删掉整类「流程」仍应判为截断并受保护');
  equal(env.Store._kbProfile(full).types, 3, '完整副本含 3 种类型');
  equal(env.Store._kbProfile(truncated).types, 1, '截断副本只剩 1 种类型');
});

await test('㊺ 本地用户编辑过（rev 更高）且更完整：保留 8 条并推送修复云端 6 条', async () => {
  const full = kbFullSnapshot();
  const truncated = kbTruncatedSnapshot(full);
  const env = createStore({
    seed: { [KB_KEY]: full },
    cloud: () => ({ mode: 'supabase', partial: false, data: { [KB_KEY]: truncated } }),
  });
  env.Store._markUnconfirmed(KB_KEY, full);
  await env.Store.start();
  await env.pump();
  const stored = env.Store.read(KB_KEY, null);
  equal(stored?.manual?.length, 8, '本地 rev 更高且更完整，不得被云端 6 条覆盖');
  equal(stored?.cards?.length, 1, '本地卡片不被清空');
  const posts = env.calls.filter(call => call.method === 'POST'
    && call.body?.key === KB_KEY && call.body?.value?.manual?.length === 8);
  assert(posts.length > 0, '应将本地完整副本推送回云端修复');
  assert(env.logs.some(line => line.includes('版本仲裁')), '应打印版本仲裁诊断');
});

await test('㊻ 本地旧 6 条（rev 低）遇到云端 8 条：采用云端并阻止旧写覆盖', async () => {
  const full = kbFullSnapshot();
  const truncated = kbTruncatedSnapshot(full);
  const env = createStore({
    seed: { [KB_KEY]: truncated },
    cloud: () => ({ mode: 'supabase', partial: false, data: { [KB_KEY]: full } }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.Store.read(KB_KEY, null)?.manual?.length, 8, '云端 rev 更高且更完整，以云端为准');
  env.Store.write(KB_KEY, truncated);
  await env.pump();
  equal(env.Store.read(KB_KEY, null)?.manual?.length, 8, '旧 6 条写入不得覆盖本地完整副本');
  const posts = env.calls.filter(call => call.method === 'POST'
    && call.body?.key === KB_KEY && call.body?.value?.manual?.length === 6);
  equal(posts.length, 0, '旧 6 条写入不得 POST 覆盖云端完整数据');
  assert(env.logs.some(line => line.includes('版本仲裁')), '应打印版本仲裁拦截诊断');
});

await test('㊼ 旧浏览器 6 条旧锁 + 云端 8 条：作废旧锁、采用云端、零 POST', async () => {
  const full = kbFullSnapshot();
  const truncated = kbTruncatedSnapshot(full);
  const env = createStore({
    seed: {
      [KB_KEY]: truncated,
      ['pe_store_unconfirmed_v1::' + KB_KEY]: { at: Date.now(), attempts: 0, label: '旧浏览器快照' },
    },
    cloud: () => ({ mode: 'supabase', partial: false, data: { [KB_KEY]: full } }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.Store.read(KB_KEY, null)?.manual?.length, 8, '旧浏览器必须拉取云端 8 条覆盖本地 6 条');
  const posts = env.calls.filter(call => call.method === 'POST' && call.body?.key === KB_KEY);
  equal(posts.length, 0, '旧浏览器绝不能反向覆盖云端');
  assert(env.logs.some(line => line.includes('本地待同步锁版本不新于云端')), '应打印旧锁作废诊断');
});

await test('㊽ 后端 writeData 版本仲裁：旧 rev 拒绝 skipped:stale，新 rev 放行并返回新版本', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const supabase = req(path.join(ROOT, 'lib/supabase.js'));
  const rows = new Map();
  rows.set(KB_KEY, {
    id: KB_KEY,
    data: { manual: Array.from({ length: 8 }, (_, i) => ({ id: `M${i}`, type: '成果' })),
      meta: { rev: 3, updatedAt: '2026-12-23T10:00:00.000Z' } },
  });
  const client = {
    from: () => ({
      select: () => ({
        eq: (_col, id) => ({ maybeSingle: async () => ({ data: rows.get(id) || null, error: null }) }),
      }),
      upsert: async incoming => {
        incoming.forEach(row => rows.set(row.id, row));
        return { error: null };
      },
    }),
  };
  const stored = () => rows.get(KB_KEY);
  const stale = await supabase.writeData(KB_KEY, {
    manual: Array.from({ length: 6 }, (_, i) => ({ id: `M${i}`, type: '成果' })),
    meta: { rev: 1, updatedAt: '2026-12-22T10:00:00.000Z' },
  }, { client });
  equal(stale.skipped, true, '旧 rev 写入应返回 skipped');
  equal(stale.reason, 'stale', '拒绝原因为 stale');
  equal(stored().data.meta.rev, 3, '云端完整 8 条未被旧写覆盖');

  const fresh = await supabase.writeData(KB_KEY, {
    manual: Array.from({ length: 9 }, (_, i) => ({ id: `M${i}`, type: '成果' })),
    meta: { rev: 4, updatedAt: '2026-12-23T12:00:00.000Z' },
  }, { client });
  equal(fresh.skipped, undefined, '新 rev 写入应放行');
  equal(fresh.rev, 4, '写入成功返回新 rev');
  equal(rows.get('pe_store_meta_v1')?.data?.[KB_KEY]?.rev, 4, '云端版本元数据更新到新版本');

  /* 旧浏览器本地 rev=0 编辑后撞成 rev=1，虽与云端 rev 相同，但设备不同且内容被截断 → 仍须拒绝 */
  rows.set(KB_KEY, {
    id: KB_KEY,
    data: {
      manual: [
        ...Array.from({ length: 6 }, (_, i) => ({ id: `M${i}`, type: '成果' })),
        { id: 'M_DOC', type: '文稿' }, { id: 'M_PROC', type: '流程' },
      ],
      cards: [{ id: 'c1' }], nodes: [{ id: 'n1' }],
      meta: { rev: 1, updatedAt: '2026-12-23T05:03:32.853Z', deviceId: 'restore' },
    },
  });
  rows.set('pe_store_meta_v1', {
    id: 'pe_store_meta_v1',
    data: { [KB_KEY]: { rev: 1, updatedAt: '2026-12-23T05:03:32.853Z', deviceId: 'restore' } },
  });
  const collision = await supabase.writeData(KB_KEY, {
    manual: Array.from({ length: 6 }, (_, i) => ({ id: `M${i}`, type: '成果' })),
    cards: [], nodes: [],
    meta: { rev: 1, updatedAt: '2026-12-23T06:00:00.000Z', deviceId: 'dev-old-browser' },
  }, { client });
  equal(collision.skipped, true, '旧浏览器 rev=0 编辑撞成同 rev=1 也应拒绝');
  equal(collision.reason, 'stale', '同版本截断覆盖拒绝原因为 stale');
  equal(stored().data.manual.length, 8, '云端 8 条未被同 rev 旧写覆盖');
  assert(supabase.CORE_READ_KEYS.includes(KB_KEY), '知识库必须在核心同步阶段就拿到云端版本');
});

await test('㊾ 跨设备覆盖事故：设备 A 改 28 节并删 1 条，设备 B 旧缓存 14 节不得反推且被删不得复活', async () => {
  const { createRequire } = await import('node:module');
  const req = createRequire(import.meta.url);
  const supabase = req(path.join(ROOT, 'lib/supabase.js'));
  const BUILD_28 = Array.from({ length: 28 }, (_, i) => ({ key: `s${i}`, title: `课 ${i}` }));
  const BUILD_14 = BUILD_28.slice(0, 14);
  const TODOS_A = [{ id: 't1', text: '保留' }, { id: 't2', text: '将被删' }];
  const TODOS_B = [{ id: 't1', text: '保留' }, { id: 't2', text: '将被删' }, { id: 't3', text: '旧缓存待办' }];

  // 共享云端：meta 行 + 业务行（模拟设备 A 保存后的云端状态，rev=2）
  const cloudRows = new Map();
  cloudRows.set('pe_store_meta_v1', { id: 'pe_store_meta_v1', data: {
    pe_schedule_v1: { rev: 2, updatedAt: '2026-12-23T10:00:00.000Z', deviceId: 'dev-office', deletedIds: ['t3'], clearedAt: 0 },
    pe_todos_v1: { rev: 2, updatedAt: '2026-12-23T10:00:00.000Z', deviceId: 'dev-office', deletedIds: ['t3'], clearedAt: 0 },
  } });
  cloudRows.set('pe_schedule_v1', { id: 'pe_schedule_v1', data: BUILD_28 });
  cloudRows.set('pe_todos_v1', { id: 'pe_todos_v1', data: TODOS_A });
  const client = {
    from: () => ({
      select: () => ({ eq: (_col, id) => ({ maybeSingle: async () => ({ data: cloudRows.get(id) || null, error: null }) }) }),
      upsert: async incoming => { incoming.forEach(row => cloudRows.set(row.id, row)); return { error: null }; },
    }),
  };

  /* ① 设备 B 旧缓存 14 节 + 旧待办（含已删 t3），版本 rev=1 < 云端 rev=2，尝试自动推送 */
  const staleWrite = await supabase.writeData('pe_schedule_v1', BUILD_14, {
    client, meta: { rev: 1, updatedAt: '2026-12-23T09:00:00.000Z', deviceId: 'dev-home' },
  });
  equal(staleWrite.skipped, true, '后端拒绝设备 B 旧 14 节覆盖云端 28 节');
  equal(staleWrite.reason, 'stale', '拒绝原因为 stale');
  equal(cloudRows.get('pe_schedule_v1').data.length, 28, '云端 28 节保持不变');
  const staleTodo = await supabase.writeData('pe_todos_v1', TODOS_B, {
    client, meta: { rev: 1, updatedAt: '2026-12-23T09:00:00.000Z', deviceId: 'dev-home' },
  });
  equal(staleTodo.skipped, true, '后端拒绝设备 B 旧待办把已删 t3 推回云端');
  equal(cloudRows.get('pe_todos_v1').data.length, 2, '云端已删待办不复活');

  /* ② 设备 B 打开：先 GET 云端，版本仲裁采用云端 28 节 / 2 待办，零 POST 反推 */
  const env = createStore({
    seed: {
      pe_schedule_v1: BUILD_14,
      pe_todos_v1: TODOS_B,
      'pe_store_meta_v1': {
        pe_schedule_v1: { rev: 1, updatedAt: '2026-12-23T09:00:00.000Z', deviceId: 'dev-home' },
        pe_todos_v1: { rev: 1, updatedAt: '2026-12-23T09:00:00.000Z', deviceId: 'dev-home' },
      },
    },
    cloud: () => ({
      mode: 'supabase', partial: false,
      data: { pe_schedule_v1: BUILD_28, pe_todos_v1: TODOS_A },
      meta: cloudRows.get('pe_store_meta_v1').data,
    }),
  });
  await env.Store.start();
  await env.pump();
  equal(env.Store.read('pe_schedule_v1', []).length, 28, '设备 B 拉取云端 28 节覆盖本地 14 节');
  equal(env.Store.read('pe_todos_v1', []).length, 2, '设备 B 拉取云端 2 条待办，已删 t3 不复活');
  const posts = env.calls.filter(call => call.method === 'POST'
    && ['pe_schedule_v1', 'pe_todos_v1'].includes(call.body?.key));
  equal(posts.length, 0, '设备 B 零自动 POST 反推云端');
  assert(env.logs.some(line => line.includes('版本仲裁')), '打印了版本仲裁日志');

  /* ③ 设备 B 真正编辑一条并保存 → rev 递增后才允许推送 */
  env.Store.write('pe_schedule_v1', BUILD_28.map((item, i) => i === 0 ? { ...item, title: '家里改' } : item));
  await env.pump();
  const pushed = env.calls.filter(call => call.method === 'POST'
    && call.body?.key === 'pe_schedule_v1' && call.body?.value?.length === 28);
  assert(pushed.length > 0, '设备 B 编辑后允许推送 28 节');
  assert(pushed.some(call => call.body?.meta?.rev > 2), '推送携带递增后的新 rev');
});

await test('㊿ 用户批量删除 20 名运动员：本地 rev 更新时不得被旧云端快照按结构缺失回盖', async () => {
  const oldUnits = ['二年级1', '二年级2', '一年级1班', '一年级2班', '五年级1'].map((name, i) => ({ id: `u${i + 1}`, name }));
  const cloudValue = {
    version: 2, currentMeetId: 'm1',
    meets: [{
      id: 'm1', name: '2026年田径运动会',
      units: oldUnits, groups: [{ id: 'g1', name: '一二年级' }],
      events: [{ id: 'e1', name: '50米' }],
      athletes: Array.from({ length: 81 }, (_, i) => ({ id: `a${i + 1}`, name: `学生${i + 1}` })),
      registrations: [{ id: 'r1', athleteId: 'a1', eventName: '50米' }],
    }],
    meta: { rev: 223, updatedAt: '2026-12-29T08:00:00.000Z', deviceId: 'dev-other' },
  };
  const localValue = {
    ...cloudValue,
    meets: [{
      ...cloudValue.meets[0],
      units: oldUnits.filter(u => u.name !== '二年级2'),   // 本地少一个单位设置
      athletes: cloudValue.meets[0].athletes.slice(20),   // 已删除二年级2班 20 人
      registrations: [],
    }],
    meta: { rev: 224, updatedAt: '2026-12-29T09:00:00.000Z', deviceId: 'dev-me' },
  };
  const env = createStore({
    seed: { [MEET_KEY]: localValue, pe_store_meta_v1: { [MEET_KEY]: localValue.meta } },
    cloud: () => ({ mode: 'supabase', partial: false, meta: { [MEET_KEY]: cloudValue.meta }, data: { [MEET_KEY]: cloudValue } }),
  });
  // 模拟本会话写入凭据已过期，但本地 rev 仍明确高于云端
  env.Store._localWrites.delete(MEET_KEY);
  await env.Store.start();
  await env.pump();
  const stored = env.Store.read(MEET_KEY, null);
  equal(stored.meets[0].athletes.length, 61, '批量删除的 20 人不得被旧云端快照复活');
  equal(stored.meets[0].units.length, 5, '云端较全的单位设置应补回，不丢单位字典');
  assert(env.logs.some(line => line.includes('版本仲裁') && line.includes('采用本地')),
    '本地版本更新时必须采用本地，不得因单位数少判结构缺失');
});

const failed = results.filter(result => !result.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exitCode = 1;
