/**
 * 双后端数据层回归测试（node tests/db-compat-smoke.mjs 直接跑）
 *
 * 覆盖：
 *   · 配置归一化：Supabase 表单 / CloudBase 表单 / 已归一化配置（幂等）
 *   · 环境变量：Supabase 优先、CloudBase 兜底
 *   · 客户端工厂按类型返回 Supabase SDK / CloudBase REST 客户端
 *   · 设置中心本机配置生成正确的 X-DB-Config（含旧版 CloudBase 兼容）
 *   · 数据库连接测试接口对所有密钥字段脱敏
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const {
  normalizeDBConfig, resolveEnvDBConfig, createRestClient,
  SupabaseRestClient, CloudBaseRestClient,
} = require(path.join(ROOT, 'lib/cloudbase-rest.js'));
const supabase = require(path.join(ROOT, 'lib/supabase.js'));
const dbTest = require(path.join(ROOT, 'lib/db-test.js'));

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

console.log('\n🧪 双后端数据库回归测试\n');

await test('① Supabase 表单配置归一化：anon key 优先，标记 anon_key', () => {
  const config = normalizeDBConfig({
    dbType: 'supabase', url: 'https://abc.supabase.co',
    anonKey: 'anon-123', serviceKey: 'service-456',
  });
  equal(config.type, 'supabase', '识别为 Supabase');
  equal(config.url, 'https://abc.supabase.co', '保留 Project URL');
  equal(config.key, 'anon-123', 'anon key 优先于 service key');
  equal(config.source, 'anon_key', '密钥来源标记正确');
});

await test('② CloudBase 表单配置归一化：生成 REST 端点，旧版 serviceKey 兼容', () => {
  const config = normalizeDBConfig({ dbType: 'cloudbase', envId: 'env-1', serviceKey: 'svc-123' });
  equal(config.type, 'cloudbase', '识别为 CloudBase');
  equal(config.url, 'https://env-1.api.tcloudbasegateway.com/v1/rdb/rest', '生成 CloudBase REST 端点');
  equal(config.key, 'svc-123', '保留 service key');
  equal(config.source, 'service_key', '密钥来源标记正确');
})

await test('③ 已归一化配置幂等：CloudBase 完整 REST 地址不被 envId 重建为空', () => {
  const url = 'https://env-1.api.tcloudbasegateway.com/v1/rdb/rest';
  const config = normalizeDBConfig({ type: 'cloudbase', url, key: 'svc-123', source: 'service_key' });
  equal(config.type, 'cloudbase', '类型保持');
  equal(config.url, url, '完整 REST 地址必须原样保留');
  equal(config.key, 'svc-123', '密钥原样保留');
  equal(config.source, 'service_key', '来源原样保留');
});

await test('④ 环境变量：Supabase 优先，清空后回退 CloudBase', () => {
  const keys = ['DB_TYPE', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_KEY',
    'CLOUDBASE_ENV_ID', 'CLOUDBASE_SERVICE_KEY', 'CLOUDBASE_PUBLISHABLE_KEY'];
  const saved = new Map(keys.map(key => [key, process.env[key]]));
  try {
    keys.forEach(key => { delete process.env[key]; });
    process.env.SUPABASE_URL = 'https://env.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'env-anon';
    process.env.CLOUDBASE_ENV_ID = 'env-cb';
    process.env.CLOUDBASE_SERVICE_KEY = 'env-cb-svc';
    const primary = resolveEnvDBConfig();
    equal(primary.type, 'supabase', 'Supabase 优先');
    equal(primary.key, 'env-anon', '使用 Supabase anon key，不串用 CloudBase key');

    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
    const fallback = resolveEnvDBConfig();
    equal(fallback.type, 'cloudbase', 'Supabase 留空时回退 CloudBase');
    equal(fallback.url, 'https://env-cb.api.tcloudbasegateway.com/v1/rdb/rest', '回退到 CloudBase REST 端点');
    equal(fallback.key, 'env-cb-svc', '使用 CloudBase service key');
  } finally {
    keys.forEach(key => {
      if (saved.get(key) === undefined) delete process.env[key];
      else process.env[key] = saved.get(key);
    });
  }
});

await test('⑤ 客户端工厂按类型返回正确的客户端实现', () => {
  const cloudClient = createRestClient({ dbType: 'cloudbase', envId: 'env-1', serviceKey: 'svc' });
  assert(cloudClient instanceof CloudBaseRestClient, 'CloudBase 使用 REST 客户端');
  equal(cloudClient.__dbType, 'cloudbase', '标记 CloudBase 后端');

  const supabaseClient = createRestClient({
    dbType: 'supabase', url: 'https://abc.supabase.co', anonKey: 'anon',
  });
  assert(supabaseClient instanceof SupabaseRestClient, 'Supabase 使用官方 SDK 客户端');
  equal(supabaseClient.__dbType, 'supabase', '标记 Supabase 后端');
  equal(supabaseClient.__keySource, 'anon_key', '传递密钥来源');
});

await test('⑥ createClientFromConfig 同时接受两种后端，并拒绝非 HTTPS Supabase 地址', () => {
  const sb = supabase.createClientFromConfig({
    dbType: 'supabase', url: 'https://abc.supabase.co', anonKey: 'anon',
  });
  equal(sb.__dbType, 'supabase', '创建 Supabase 客户端');
  const cb = supabase.createClientFromConfig({
    dbType: 'cloudbase', envId: 'env-1', serviceKey: 'svc',
  });
  equal(cb.__dbType, 'cloudbase', '创建 CloudBase 客户端');
  let refused = false;
  try {
    supabase.createClientFromConfig({ dbType: 'supabase', url: 'http://insecure.example.com', anonKey: 'anon' });
  } catch (error) { refused = /HTTPS/i.test(error.message); }
  assert(refused, 'Supabase 必须使用 HTTPS');
});

await test('⑦ 数据库连接测试接口脱敏全部密钥字段', () => {
  const config = {
    anonKey: 'anon-secret-1234', serviceKey: 'service-secret-1234',
    cloudServiceKey: 'cloud-secret-1234', publishableKey: 'publish-secret-1234',
  };
  const original = `连接失败：${config.anonKey} ${config.serviceKey} ${config.cloudServiceKey} ${config.publishableKey}`;
  const sanitized = dbTest.sanitizeError(original, config);
  Object.values(config).forEach(secret => {
    assert(!sanitized.includes(secret), `错误里不得出现 ${secret.slice(0, 6)}…`);
  });
  assert(sanitized.includes('***'), '脱敏后要有可识别的占位符');
});

await test('⑧ 设置中心本机配置生成正确的 X-DB-Config（含旧版兼容）', () => {
  globalThis.Store = {
    read: (key, fallback) => (Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : fallback),
    write: (key, value) => { storage[key] = value; },
  };
  globalThis.Auth = { isAdmin: () => true, getPassword: () => 'pw' };
  const storage = {};
  const settings = require(path.join(ROOT, 'js/settings.js'));

  const decode = header => JSON.parse(Buffer.from(header['X-DB-Config'], 'base64').toString('utf8'));

  storage['pe_db_settings_v1'] = {
    dbType: 'supabase', url: 'https://abc.supabase.co', anonKey: 'anon-1234567890',
  };
  const supabaseHeader = decode(settings.dbHeader());
  equal(supabaseHeader.dbType, 'supabase', '请求头带 Supabase 类型');
  equal(supabaseHeader.url, 'https://abc.supabase.co', '请求头带 Project URL');
  equal(supabaseHeader.anonKey, 'anon-1234567890', '请求头带 Anon Key');

  storage['pe_db_settings_v1'] = {
    dbType: 'cloudbase', envId: 'env-1', cloudServiceKey: 'svc-1234567890',
  };
  const cloudHeader = decode(settings.dbHeader());
  equal(cloudHeader.dbType, 'cloudbase', '请求头带 CloudBase 类型');
  equal(cloudHeader.envId, 'env-1', '请求头带 Env ID');
  equal(cloudHeader.serviceKey, 'svc-1234567890', '请求头带 CloudBase service key');

  storage['pe_db_settings_v1'] = { envId: 'legacy-env', serviceKey: 'legacy-1234567890' };
  const legacyHeader = decode(settings.dbHeader());
  equal(legacyHeader.dbType, 'cloudbase', '旧版配置仍识别为 CloudBase');
  equal(legacyHeader.serviceKey, 'legacy-1234567890', '旧版 serviceKey 被保留');

  storage['pe_db_settings_v1'] = { dbType: 'supabase', url: '', anonKey: '' };
  equal(settings.dbHeader()['X-DB-Config'], undefined, '配置不完整时不带请求头');
});

await test('⑨ 数据库连接面板提供类型选择与两套输入项', () => {
  const settings = require(path.join(ROOT, 'js/settings.js'));
  const html = settings.renderDatabase();
  ['dbType', 'dbUrl', 'dbAnonKey', 'dbServiceKey', 'dbEnvId', 'dbCloudServiceKey', 'dbPublishableKey']
    .forEach(id => assert(html.includes(`id="${id}"`), `面板缺少 #${id}`));
  assert(/Supabase（推荐）/.test(html), '必须有 Supabase 选项');
  assert(/CloudBase（兼容保留）/.test(html), '必须有 CloudBase 选项');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exitCode = 1;
