/**
 * 设置中心回归测试（node tests/settings-smoke.mjs 直接跑）
 *
 * 覆盖：
 *   · AI 服务商预设 / 本机保存 / 清除 / 统一请求体 / 隐私脱敏
 *   · 三组敏感配置只存本机，Store 不会把它们 POST 上云
 *   · AI 代理：前端配置优先、环境变量兜底、temperature / reasoning_effort 透传
 *   · 数据库连接测试必须管理员鉴权，且错误里不回显密钥
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE_SOURCE = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
const CONFIG_SOURCE = fs.readFileSync(path.join(ROOT, 'js/ai-config.js'), 'utf8');
const LAYOUT_SOURCE = fs.readFileSync(path.join(ROOT, 'js/layout.js'), 'utf8');
const CSS_SOURCE = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');

const aiCore = require(path.join(ROOT, 'lib/ai-core.js'));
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

/* ------------------------- Store + AIConfig 沙箱 ------------------------- */

function createEnv(seed = {}) {
  const map = new Map(Object.entries(seed).map(([key, value]) => [key,
    typeof value === 'string' ? value : JSON.stringify(value)]));
  const storage = {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: key => { map.delete(key); },
    clear: () => map.clear(),
  };
  const posts = [];
  const win = new EventTarget();
  win.parent = win;
  win.top = win;
  win.CustomEvent = CustomEvent;
  const sandbox = {
    window: win,
    localStorage: storage,
    document: { readyState: 'loading', addEventListener() {}, body: null },
    fetch: async (url, init = {}) => {
      if (String(init.method || 'GET').toUpperCase() === 'POST') posts.push({ url, body: init.body });
      return { ok: true, status: 200, json: async () => ({ ok: true, report: [] }) };
    },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, AbortController, CustomEvent, Event, structuredClone,
  };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  new vm.Script(`${STORE_SOURCE}\n;globalThis.__keys={STORE_KEYS,LOCAL_ONLY_KEYS,CLOUD_KEYS};globalThis.__Store=Store;`,
    { filename: 'js/store.js' }).runInContext(context);
  new vm.Script(`${CONFIG_SOURCE}\n;globalThis.__AIConfig=AIConfig;`,
    { filename: 'js/ai-config.js' }).runInContext(context);
  return {
    Store: sandbox.__Store,
    AIConfig: sandbox.__AIConfig,
    keys: sandbox.__keys,
    storage: map,
    posts,
  };
}

console.log('\n🧪 设置中心回归测试\n');

await test('① 服务商预设覆盖 DeepSeek / 智谱 / Kimi / 通义兼容 / OpenAI 兼容', () => {
  const env = createEnv();
  const ids = env.AIConfig.PROVIDERS.map(item => item.id);
  ['deepseek', 'zhipu', 'moonshot', 'qwen', 'custom'].forEach(id => assert(ids.includes(id), `缺少预设 ${id}`));
  const deepseek = env.AIConfig.PROVIDERS.find(item => item.id === 'deepseek');
  assert(deepseek.baseUrl.startsWith('https://'), '预设地址必须是 HTTPS');
  assert(deepseek.model.includes('deepseek'), '预设模型名要匹配服务商');
});

await test('② AI 配置保存在本机键，清除后回到未配置状态', () => {
  const env = createEnv();
  env.AIConfig.save({ provider: 'deepseek', apiKey: 'sk-test-1234567890', model: 'deepseek-chat', temperature: 0.3 });
  assert(env.storage.has('pe_ai_settings_v1'), '配置写进本机键');
  equal(env.AIConfig.get().apiKey, 'sk-test-1234567890', '读回密钥');
  equal(env.AIConfig.get().temperature, 0.3, '读回温度');
  assert(env.AIConfig.isConfigured(), '已配置');
  assert(env.AIConfig.maskKey('sk-test-1234567890').includes('••••'), 'Key 展示要打码');
  env.AIConfig.clear();
  equal(env.AIConfig.get().apiKey, '', '清除后 Key 为空');
  equal(env.AIConfig.isConfigured(), false, '清除后未配置');
});

await test('③ 三组敏感配置加入 STORE_KEYS 且只在本机，不进入 CLOUD_KEYS', () => {
  const env = createEnv();
  ['pe_ai_settings_v1', 'pe_db_settings_v1', 'pe_github_settings_v1'].forEach(key => {
    assert(env.keys.STORE_KEYS.includes(key), `${key} 要在 STORE_KEYS 中`);
    assert(env.keys.LOCAL_ONLY_KEYS.includes(key), `${key} 必须在 LOCAL_ONLY_KEYS 中`);
    equal(env.keys.CLOUD_KEYS.includes(key), false, `${key} 绝不能进 CLOUD_KEYS`);
  });
});

await test('④ 保存敏感配置不会触发任何云端 POST', () => {
  const env = createEnv();
  env.Store.write('pe_ai_settings_v1', { apiKey: 'sk-secret' });
  env.Store.write('pe_db_settings_v1', { serviceKey: 'db-secret' });
  env.Store.write('pe_github_settings_v1', { token: 'ghp-secret' });
  equal(env.posts.length, 0, '三组配置都必须零云端请求');
});

await test('⑤ 统一请求体携带配置，并支持隐私脱敏', () => {
  const env = createEnv();
  env.AIConfig.save({ apiKey: 'sk-abc', model: 'deepseek-chat', privacyHideNames: true });
  const body = env.AIConfig.buildRequestBody('lesson', {
    grade: '三年级', topic: '学生张三的运球练习：学生李四配合',
  });
  equal(body.type, 'lesson', '请求类型保留');
  equal(body.aiConfig.apiKey, 'sk-abc', '配置随请求传给无状态代理');
  equal(body.aiConfig.model, 'deepseek-chat', '模型来自设置中心');
  assert(!JSON.stringify(body).includes('学生张三'), '学生姓名必须被脱敏');
  assert(!JSON.stringify(body).includes('学生李四'), '学生姓名必须被脱敏');
});

await test('⑥ 关闭隐私开关时原文照发（尊重用户选择）', () => {
  const env = createEnv();
  env.AIConfig.save({ apiKey: 'sk-abc', model: 'deepseek-chat', privacyHideNames: false });
  const body = env.AIConfig.buildRequestBody('unit', { topic: '学生张三运球' });
  assert(body.topic.includes('学生张三'), '关闭开关不应改写正文');
});

await test('⑦ AI 代理：请求配置优先于环境变量，且校验 HTTPS 与白名单字段', () => {
  const previous = process.env.VITE_ZHIPUAI_API_KEY;
  process.env.VITE_ZHIPUAI_API_KEY = 'env-key';
  const fromRequest = aiCore.resolveAIConfig({
    apiKey: 'sk-front', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1/chat/completions',
    temperature: 0.4, reasoningEffort: 'none', evil: 'ignored',
  });
  equal(fromRequest.apiKey, 'sk-front', '请求 Key 优先');
  equal(fromRequest.model, 'deepseek-chat', '请求模型优先');
  equal(fromRequest.temperature, 0.4, '温度透传');
  equal(fromRequest.evil, undefined, '非白名单字段不得进入配置');
  equal(aiCore.normalizeRequestAIConfig({ apiKey: 'x', model: 'm', baseUrl: 'http://insecure.example.com' }), null,
    'HTTP 地址必须拒绝');
  equal(aiCore.resolveAIConfig().apiKey, 'env-key', '没带前端配置时仍回退环境变量');
  if (previous === undefined) delete process.env.VITE_ZHIPUAI_API_KEY;
  else process.env.VITE_ZHIPUAI_API_KEY = previous;
});

await test('⑧ 上游请求体使用设置中心的 temperature / reasoningEffort', () => {
  const built = { messages: [{ role: 'user', content: 'hi' }], max_tokens: 128, temperature: 0.7 };
  const body = JSON.parse(aiCore.buildUpstreamRequestBody(
    { apiKey: 'k', model: 'deepseek-chat', temperature: 0.2, reasoningEffort: 'none' }, built,
  ));
  equal(body.model, 'deepseek-chat', '模型来自请求配置');
  equal(body.temperature, 0.2, '温度来自请求配置');
  equal(body.reasoning_effort, undefined, 'none 时不带该字段');
  equal(body.stream, true, '仍为流式');
});

await test('⑨ 数据库连接测试必须管理员鉴权', async () => {
  const req = { method: 'POST', url: '/api/db-test', headers: {}, on() {} };
  let status = 0;
  let payload = null;
  const res = {
    writeHead(code) { status = code; },
    end(body) { payload = JSON.parse(body); },
  };
  await dbTest.handleDbTestRequest(req, res);
  equal(status, 403, '无管理员密码必须 403');
  equal(payload.code, 'ADMIN_REQUIRED', '返回可识别的错误码');
});

await test('⑩ 侧边栏底部入口与个人信息欢迎语已接入', () => {
  assert(/data-page="settings"[^>]*href="settings\.html\?section=personal"/.test(LAYOUT_SOURCE)
    || /href="settings\.html\?section=personal"[^>]*data-page="settings"/.test(LAYOUT_SOURCE),
  '侧边栏底部必须有设置入口');
  assert(/welcomeMessage/.test(LAYOUT_SOURCE), '布局必须支持欢迎语');
  assert(/formatWelcomeMessage/.test(LAYOUT_SOURCE), '必须提供欢迎语格式化方法');
});

await test('⑪ 清除配置且无环境变量兜底时，返回清晰的「未配置」提示', async () => {
  const keys = ['AI_API_URL', 'AI_API_KEY', 'AI_MODEL', 'ZHIPU_API_URL', 'ZHIPU_API_KEY',
    'ZHIPU_MODEL', 'VITE_ZHIPUAI_API_KEY', 'VITE_ZHIPUAI_MODEL', 'ADMIN_PASSWORD'];
  const saved = new Map(keys.map(key => [key, process.env[key]]));
  keys.forEach(key => { delete process.env[key]; });
  process.env.ADMIN_PASSWORD = 'test-admin';
  try {
    const req = {
      method: 'POST', url: '/api/ai',
      headers: { 'x-admin-password': 'test-admin' },
      body: { type: 'lesson', grade: '三年级', topic: '快速跑', studentCount: 30 },
      socket: { remoteAddress: '127.0.0.1' }, on() {},
    };
    const res = {
      headersSent: false, status: 0, payload: null,
      writeHead(code) { this.status = code; this.headersSent = true; },
      end(body) { this.payload = JSON.parse(body); },
    };
    await aiCore.handleAiRequest(req, res);
    equal(res.status, 503, '未配置必须返回 503');
    assert(res.payload.error.includes('设置'), '错误信息要引导到设置中心');
  } finally {
    keys.forEach(key => {
      if (saved.get(key) === undefined) delete process.env[key];
      else process.env[key] = saved.get(key);
    });
  }
});

await test('⑫ 个人信息欢迎语会替换教师姓名占位符', () => {
  const layoutSource = `${LAYOUT_SOURCE}\n;globalThis.__Layout=Layout;`;
  const sandbox = {
    window: { addEventListener() {} },
    document: { title: '' },
    localStorage: { getItem: () => null, removeItem() {}, setItem() {} },
    Store: { read: () => ({ teacherName: '李老师', welcomeMessage: '你好，{teacherName}！' }) },
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  new vm.Script(layoutSource, { filename: 'js/layout.js' }).runInContext(context);
  equal(sandbox.__Layout.formatWelcomeMessage(), '你好，李老师！', '占位符必须替换成教师姓名');
});

await test('⑬ 设置页有启动入口与白屏兜底', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/settings.js'), 'utf8');
  assert(/bootstrapSettings\(\);/.test(source), '必须有初始化调用（此前遗漏导致白屏）');
  assert(/DOMContentLoaded', bootstrapSettings/.test(source), '必须兼容 DOM 尚未就绪的情况');
  assert(/兜底框架/.test(source), '初始化失败时必须渲染兜底框架，不能只留空 #app');
  assert(/settings-note-warn/.test(source), '兜底提示要可见');
});

await test('⑭ 侧边栏设置入口使用深色主题，没有白色边框', () => {
  const block = CSS_SOURCE.match(/\.sidebar-footer \.settings-entry\s*\{[^}]+\}/);
  assert(block, '必须存在侧边栏设置入口的独立样式');
  assert(/border:\s*none\s*!important/.test(block[0]), '必须移除白色边框');
  assert(/background:\s*transparent/.test(block[0]), '默认背景必须透明');
  assert(/\.sidebar-footer \.settings-entry:hover/.test(CSS_SOURCE), '必须有深色半透明 hover 反馈');
  assert(/\.sidebar-footer \.settings-entry:focus-visible/.test(CSS_SOURCE), '必须有柔和的键盘聚焦反馈');
  assert(/\.sidebar-footer \.settings-entry\.active/.test(CSS_SOURCE), '必须有与其它菜单一致的激活态');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exitCode = 1;
