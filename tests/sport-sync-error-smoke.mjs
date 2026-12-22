/* 运动训练助手同步错误修复：schema 映射 / 未知键 400 / 前端不无限重试 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

const SCHEMA = read('lib/store-schema.js');
const SUPABASE = read('lib/supabase.js');
const DATA_API = read('lib/data-api.js');
const STORE = read('js/store.js');
const SPORT = read('js/fitness-assistant.js');

const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (error) { results.push({ name, ok: false }); console.error(`  ❌ ${name}: ${error.message}`); }
}
function assert(condition, message) { if (!condition) throw new Error(message); }
function includes(source, needle, message) { assert(source.includes(needle), message); }

await test('① 后端 schema 注册三键且进入 CLOUD_KEYS', () => {
  const schema = require(path.join(ROOT, 'lib/store-schema.js'));
  ['pe_sport_plans_v1', 'pe_sport_checkins_v1', 'pe_sport_analysis_v1'].forEach(key => {
    assert(Object.prototype.hasOwnProperty.call(schema.STORE_SCHEMA, key), `${key} 在 STORE_SCHEMA 中`);
    assert(schema.STORE_KEYS.includes(key), `${key} 在 STORE_KEYS（即云端键清单）中`);
    assert(schema.STORE_SCHEMA[key].table === 'app_settings', `${key} 映射到 app_settings`);
    assert(schema.STORE_SCHEMA[key].singleton === true, `${key} 为 singleton`);
  });
  includes(SCHEMA, 'pe_sport_plans_v1: { table: \'app_settings\'', 'pe_sport_plans_v1 显式映射');
});

await test('② 未知存储键返回 400 UNKNOWN_KEY，而非 502', () => {
  includes(SUPABASE, 'class UnknownKeyError extends Error', '定义 UnknownKeyError');
  includes(SUPABASE, 'this.status = 400', '错误带 400 状态码');
  includes(SUPABASE, "this.code = 'UNKNOWN_KEY'", '错误带 UNKNOWN_KEY 码');
  includes(SUPABASE, 'if (!config) throw new UnknownKeyError(key);', 'writeData 未知键抛 400');
  includes(DATA_API, "if (error?.code === 'UNKNOWN_KEY'", 'data-api 识别 UNKNOWN_KEY');
  includes(DATA_API, "sendJson(res, 400, {\n          error: message,\n          code: 'UNKNOWN_KEY'", 'data-api 回 400 UNKNOWN_KEY');
  const sup = require(path.join(ROOT, 'lib/supabase.js'));
  assert(typeof sup.UnknownKeyError === 'function', '导出 UnknownKeyError');
  const err = new sup.UnknownKeyError('pe_sport_plans_v1');
  assert(err.status === 400 && err.code === 'UNKNOWN_KEY', '错误实例属性正确');
});

await test('③ 前端 400 业务错误立即熔断，不无限重试', () => {
  includes(STORE, 'function isNonRetryableBusinessError(error)', '定义不可重试业务错误判定');
  includes(STORE, "error.code === 'UNKNOWN_KEY'", '识别 UNKNOWN_KEY');
  includes(STORE, 'isNonRetryableBusinessError(error)', '_persistSafely/_flushPending 使用该判定');
  includes(STORE, "error?.code === 'UNKNOWN_KEY'", '_markPersistFailed 给出准确诊断');
});

await test('④ 运动训练助手写入三键走 Store', () => {
  includes(SPORT, "Store.write(key, value, { label })", '计划/打卡统一通过 persistSportStore 写 Store');
  includes(SPORT, "Store.write(SPORT_ANALYSIS_KEY", '分析结果写入 Store');
  includes(SPORT, "Store.read(key, null)", '计划/打卡从 Store 读取');
  includes(SPORT, "Store.onReady", 'Store 就绪/同步后刷新');
});

const failed = results.filter(item => !item.ok);
console.log(`\n🔧 运动训练助手同步错误修复测试：${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exit(1);
