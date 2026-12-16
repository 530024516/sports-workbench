/**
 * 数据库读取预算 / 冷启动重试 / 分级熔断回归测试
 * （node tests/db-read-budget-smoke.mjs 直接跑）
 *
 * 用短超时环境变量在几秒内模拟 Vercel 冷启动首连慢，
 * 避免把 15s / 30s 的真实预算带进单元测试。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

process.env.SUPABASE_READ_TIMEOUT_MS = '40';
process.env.SUPABASE_READ_TOTAL_BUDGET_MS = '30';
process.env.SUPABASE_READ_HARD_STOP_MS = '500';
process.env.SUPABASE_COLD_START_RETRY_DELAY_MS = '10';
process.env.SUPABASE_SKIP_TABLES = '';
process.env.SUPABASE_AUTO_SKIP_SLOW = '0';
delete process.env.DB_TYPE;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.CLOUDBASE_ENV_ID;

const db = require(path.join(ROOT, 'lib/supabase.js'));
const STORE_SOURCE = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
const SUPABASE_SOURCE = fs.readFileSync(path.join(ROOT, 'lib/supabase.js'), 'utf8');
const DATA_API_SOURCE = fs.readFileSync(path.join(ROOT, 'lib/data-api.js'), 'utf8');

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

/** 假客户端：可按表配置前 N 次 SELECT 超时，并记录访问轨迹 */
function makeFakeClient({ failTimes = {}, slowFailMs = 0, tableRows = {} } = {}) {
  const accesses = [];
  const selectSeen = new Map();
  const client = {
    from(table) {
      const rows = tableRows[table] || [];
      let pendingRange = null;
      const fail = async () => {
        if (slowFailMs) await wait(slowFailMs);
        const error = new Error('cold start timeout');
        error.name = 'AbortError';
        throw error;
      };
      let failing = false;
      const failQuery = {
        eq() { return failQuery; }, in() { return failQuery; }, order() { return failQuery; },
        limit() { return failQuery; }, range() { return failQuery; }, delete() { return failQuery; },
        maybeSingle() { return fail(); },
        then(resolve, reject) { fail().then(() => resolve({ data: [], error: null }), reject); },
        catch(reject) { return fail().catch(reject); },
      };
      const api = {
        select() {
          accesses.push(table);
          pendingRange = null;
          const seen = (selectSeen.get(table) || 0) + 1;
          selectSeen.set(table, seen);
          failing = seen <= (failTimes[table] || 0);
          return failing ? failQuery : api;
        },
        eq() { return api; },
        in() { return api; },
        order() { return api; },
        limit() { return api; },
        range(start, end) { pendingRange = [start, end]; return api; },
        delete() { return api; },
        maybeSingle: async () => ({ data: rows[0] || null, error: null }),
        then(resolve) {
          const page = Array.isArray(pendingRange) ? rows.slice(pendingRange[0], pendingRange[1] + 1) : rows;
          resolve({ data: page, error: null, count: rows.length });
        },
        catch() { return api; },
      };
      return api;
    },
  };
  return { client, accesses, selectSeen };
}

console.log('\n🧪 数据库读取预算回归测试\n');

await test('① 默认读取预算 30s / 单表 15s，写入仍是 30s，并发 3', () => {
  assert(/SUPABASE_READ_TIMEOUT_MS\) \|\| 15000/.test(SUPABASE_SOURCE), '单表读取超时默认 15000ms');
  assert(/SUPABASE_READ_TOTAL_BUDGET_MS\) \|\| 30000/.test(SUPABASE_SOURCE), '读取总预算默认 30000ms');
  assert(/SUPABASE_WRITE_TIMEOUT_MS\) \|\| 30000/.test(SUPABASE_SOURCE), '写入超时保持 30000ms');
  equal(db.WRITE_TIMEOUT_MS, 30000, '写入超时未被读取预算影响');
  equal(db.MAX_CONSECUTIVE_TIMEOUTS, 3, '熔断需要连续 3 张表超时');
  equal(db.READ_CONCURRENCY, 3, '启动读取并发上限为 3');
  equal(db.COLD_START_RETRY_DELAY_MS, 10, '测试环境冷启动重试间隔覆盖生效');
  equal(db.READ_TOTAL_BUDGET_MS, 30, '测试环境读取预算覆盖生效');
});

await test('② 核心表 / 其余表分组明确，部分读取带 partial 标记', () => {
  const all = db.resolveReadKeys({});
  const core = db.resolveReadKeys({ phase: 'core' });
  const rest = db.resolveReadKeys({ phase: 'rest' });
  assert(!all.partial, '全量读取不是 partial');
  equal(core.partial, true, '核心表读取标记为 partial');
  equal(rest.partial, true, '补齐读取标记为 partial');
  equal(core.keys.length + rest.keys.length, all.keys.length, '两组相加应覆盖全部表');
  core.keys.forEach(key => assert(db.CORE_READ_KEYS.includes(key), 'core 只读核心键'));
  rest.keys.forEach(key => assert(!db.CORE_READ_KEYS.includes(key), 'rest 不含核心键'));
  assert(all.keys.includes('pe_team_training_v1'), '校队训练计划属于核心表');
});

await test('③ 冷启动首连失败：短暂等待后重试一次，不再直接熔断', async () => {
  const firstKey = db.resolveReadKeys({ phase: 'core' }).keys[0];
  const firstTable = db.STORE_SCHEMA[firstKey].table;
  const fake = makeFakeClient({
    failTimes: { [firstTable]: 1 },
    tableRows: { [firstTable]: [{ id: firstKey, data: { ok: true } }] },
  });
  const result = await db.readAllData({ client: fake.client, phase: 'core' });
  assert(result && result.data, '重试后必须返回结果');
  assert(fake.selectSeen.get(firstTable) >= 2, '冷启动失败的表应被重试一次');
  equal(result.errors.filter(item => item.timedOut).length, 0, '重试成功后不应留下超时错误');
  equal(result.circuitOpen, false, '冷启动首连失败不能打开熔断');
});

await test('④ 1-2 张表超时只记 errors，继续读其它表', async () => {
  await db.readAllData({ client: makeFakeClient().client, phase: 'core' }); // 消耗冷启动标记
  const keys = db.resolveReadKeys({ phase: 'core' }).keys;
  assert(keys.length >= 3, '核心表至少 3 张才能验证分级熔断');
  const table0 = db.STORE_SCHEMA[keys[0]].table;
  const table1 = db.STORE_SCHEMA[keys[1]].table;
  const fake = makeFakeClient({ failTimes: { [table0]: 1, [table1]: 1 } });
  const result = await db.readAllData({ client: fake.client, phase: 'core' });
  equal(result.errors.filter(item => item.timedOut).length, 2, '两张表超时各记一条 error');
  assert(keys.slice(2).every(key => fake.accesses.includes(db.STORE_SCHEMA[key].table)), '后续表仍要继续读取');
  equal(result.circuitOpen, false, '2 张表超时不得打开熔断');
});

await test('⑤ 多表连续超时场景会打开熔断并跳过剩余表', async () => {
  const keys = db.resolveReadKeys({ phase: 'core' }).keys;
  const tables = keys.slice(0, 3).map(key => db.STORE_SCHEMA[key].table);
  const fake = makeFakeClient({
    failTimes: { [tables[0]]: 99, [tables[1]]: 99, [tables[2]]: 99 },
    slowFailMs: 60,
  });
  const result = await db.readAllData({ client: fake.client, phase: 'core' });
  equal(result.circuitOpen, true, '满足双条件后必须打开熔断');
  assert(result.errors.some(item => item.circuitOpen === true), '被跳过的表要带 circuitOpen 标记');
  assert(fake.accesses.length <= 3, '熔断后不再访问剩余表');
});

await test('⑥ 分阶段 GET、60s 超时与前端静默重试都已接入', () => {
  assert(/params\.get\('phase'\)/.test(DATA_API_SOURCE), '接口支持 phase 参数');
  assert(/partial: result\.partial/.test(DATA_API_SOURCE), '接口下发 partial 标记');
  assert(/READ_REQUEST_TIMEOUT = 60000/.test(STORE_SOURCE), '前端读取超时放宽到 60 秒');
  assert(/REQUEST_TIMEOUT = 60000/.test(STORE_SOURCE), '普通 /api/data 超时同样 60 秒');
  assert(!/项数据读取失败/.test(STORE_SOURCE), '不再弹红色“云端 N 项数据读取失败”提示');
  assert(/_schedulePartialRetry\(failedKeys, payload\.phase\)/.test(STORE_SOURCE), '部分失败静默延迟重试');
  assert(/\/api\/data\?phase=core/.test(STORE_SOURCE), '首次同步只拉核心表');
  assert(/_scheduleRestSync\(\)/.test(STORE_SOURCE), '其余表空闲期补齐');
  assert(/options\.partial && !Object\.prototype\.hasOwnProperty\.call\(data, key\)/.test(STORE_SOURCE),
    '部分读取时未返回的键不能当成云端空数据');
});

await test('⑦ 总预算耗尽（即使不足 3 个超时）也打开熔断', async () => {
  const keys = db.resolveReadKeys({ phase: 'core' }).keys;
  const fake = makeFakeClient({
    failTimes: {
      [db.STORE_SCHEMA[keys[0]].table]: 99,
      [db.STORE_SCHEMA[keys[1]].table]: 99,
    },
    slowFailMs: 130,
  });
  const result = await db.readAllData({ client: fake.client, phase: 'core' });
  equal(result.circuitOpen, true, '总预算耗尽后必须熔断');
  assert(result.errors.some(item => item.circuitOpen === true), '剩余表带 circuitOpen 标记');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exitCode = 1;
