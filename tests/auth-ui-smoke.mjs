/**
 * 前端权限回归测试（node tests/auth-ui-smoke.mjs 直接跑）
 *
 * 覆盖：
 *   ① 默认游客：isAdmin() 为 false
 *   ② 游客模式下，写操作按钮（保存 / 删除 / 生成 / 清空 / 编辑 / 导入）被隐藏
 *   ③ 游客模式下，读操作按钮（导出 / 打印 / 查看 / 切换视图）继续显示
 *   ④ 登录后写操作按钮恢复，顶栏变成绿色【✓ 已登录 · 管理员】+【退出登录】
 *   ⑤ 请求拦截：游客写请求直接不发（抛「请先登录管理员」）；管理员自动带 X-Admin-Password
 *   ⑥ Store 底层同样拦：游客调用 Store.write() 不会发出任何 POST
 *   ⑦ 登录弹窗：密码显隐 / 空密码不请求 / 加载态「登录中…」/ 失败保留密码
 *   ⑧ 退出登录二次确认：取消保持登录，确认后清除状态
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AUTH_SOURCE = fs.readFileSync(path.join(ROOT, 'js/auth.js'), 'utf8');
const STORE_SOURCE = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');

const results = [];
async function test(name, fn) {
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('用例超时')), 4000));
  try {
    await Promise.race([fn(), timeout]);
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

console.log('\n🧪 前端权限（管理员 / 游客）回归测试\n');

/* ------------------------------ 假 DOM ------------------------------ */

function makeNode(id = '', attrs = {}) {
  const attrMap = new Map(Object.entries(attrs));
  const node = {
    id,
    tagName: (attrs.tag || 'BUTTON').toUpperCase(),
    textContent: '',
    value: '',
    title: '',
    dataset: {},
    style: {
      _props: new Map(),
      setProperty(name, value, priority) { this._props.set(name, value + (priority ? '!' : '')); },
      removeProperty(name) { this._props.delete(name); },
      display: '',
    },
    _classes: new Set(),
    classList: {
      add(...names) { names.forEach(n => node._classes.add(n)); },
      remove(...names) { names.forEach(n => node._classes.delete(n)); },
      toggle(name, on) { if (on) node._classes.add(name); else node._classes.delete(name); },
      contains(name) { return node._classes.has(name); },
    },
    getAttribute: name => (attrMap.has(name) ? attrMap.get(name) : null),
    hasAttribute: name => attrMap.has(name),
    setAttribute(name, value) { attrMap.set(name, value); },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    focus() {},
    closest: () => null,
    appendChild() {},
    remove() {},
  };
  node.style.display = '';
  Object.defineProperty(node, 'hidden', { value: false, writable: true });
  return node;
}

function createEnv({ isAdmin = false, password = 'secret-pw' } = {}) {
  const nodes = new Map();
  const storage = new Map();
  const toasts = [];
  const fetches = [];
  const modals = [];
  let confirmResult = true;
  if (isAdmin) {
    storage.set('isAdmin', 'true');
    storage.set('pe_admin_password', password);
  }

  const localStorageStub = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: key => storage.delete(key),
    clear: () => storage.clear(),
    get length() { return storage.size; },
    key: index => [...storage.keys()][index] ?? null,
  };

  /* 构造待测按钮：写操作 + 读操作混在一起 */
  const buttons = [
    { id: 'btnSave', attrs: { onclick: 'saveRecord()' } },
    { id: 'btnDelete', attrs: { onclick: "deleteRecord('F1')" } },
    { id: 'btnGenerate', attrs: { onclick: 'generateWholeUnit()' } },
    { id: 'btnOpenAdd', attrs: { onclick: 'openAddRecord()' } },
    { id: 'btnPurge', attrs: { onclick: 'requestFitnessPurge()' } },
    { id: 'btnEditRow', attrs: { onclick: 'OfflineResources.edit("R1")' } },
    { id: 'btnTagged', attrs: { onclick: 'someCustomWrite()', 'data-admin-only': '' } },
    { id: 'btnExport', attrs: { onclick: 'exportRankingCsv()' } },
    { id: 'btnPrint', attrs: { onclick: 'printUnitPlan()' } },
    { id: 'btnView', attrs: { onclick: 'openFitnessDayDetail("2026-05-01")' } },
    { id: 'btnSwitch', attrs: { onclick: "switchView('stats')" } },
    { id: 'btnDownload', attrs: { onclick: 'downloadTemplate()' } },
  ].map(item => {
    const node = makeNode(item.id, item.attrs);
    nodes.set(item.id, node);
    return node;
  });

  /* 登录弹窗与顶栏状态节点 */
  [
    { id: 'adminToggleBtn', text: '🔒 管理员登录' },
    { id: 'adminPasswordInput', tag: 'INPUT' },
    { id: 'adminLoginSubmit', text: '登录' },
    { id: 'adminPasswordToggle' },
    { id: 'adminStatus', tag: 'SPAN' },
    { id: 'adminLogoutBtn' },
  ].forEach(item => {
    const node = makeNode(item.id, { tag: item.tag });
    if (item.text) node.textContent = item.text;
    nodes.set(item.id, node);
  });

  const documentStub = {
    readyState: 'complete',
    getElementById: id => nodes.get(id) || null,
    querySelector: () => null,
    querySelectorAll: selector => (selector === '[data-admin-only], [onclick]'
      ? buttons.filter(node => node.hasAttribute('onclick') || node.hasAttribute('data-admin-only'))
      : []),
    addEventListener() {},
    createElement: () => makeNode('tmp'),
    body: {
      querySelectorAll: selector => (selector === '[data-admin-only], [onclick]'
        ? buttons.filter(node => node.hasAttribute('onclick') || node.hasAttribute('data-admin-only'))
        : []),
    },
  };

  const originalFetch = async (url, init = {}) => {
    fetches.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  const win = new EventTarget();
  win.parent = win;
  win.top = win;
  win.CustomEvent = CustomEvent;
  win.fetch = originalFetch;
  win.confirm = () => confirmResult;
  win.addEventListener('storage', () => {});

  const sandbox = {
    window: win,
    document: documentStub,
    localStorage: localStorageStub,
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout,
    CustomEvent, Event, MutationObserver: undefined,
    fetch: (...args) => win.fetch(...args),
    showToast: (message, type) => toasts.push({ message, type }),
    showModal: (title, body, footer) => {
      modals.push({ title, body, footer });
      return makeNode('overlay');
    },
    closeModal: () => {},
  };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  new vm.Script(`${AUTH_SOURCE}\n;globalThis.__Auth = Auth;`, { filename: 'js/auth.js' }).runInContext(context);
  const Auth = sandbox.__Auth;

  return {
    Auth, win, toasts, fetches, modals, buttons, storage,
    setConfirm: value => { confirmResult = value; },
    node: id => nodes.get(id),
    isHidden: id => {
      const node = nodes.get(id);
      const display = node?.style?._props?.get('display');
      return Boolean(display && display.startsWith('none'));
    },
  };
}

/* ------------------------------ 用例 ------------------------------ */

await test('① 默认就是游客：isAdmin() 为 false', () => {
  const env = createEnv();
  equal(env.Auth.isAdmin(), false, '默认必须是游客（只读）');
  equal(env.Auth.getPassword(), '', '游客没有密码');
});

await test('② 游客模式：保存 / 删除 / 生成 / 清空 / 编辑 / 导入 全部隐藏', () => {
  const env = createEnv();
  env.Auth.applyAdminUI();
  ['btnSave', 'btnDelete', 'btnGenerate', 'btnOpenAdd', 'btnPurge', 'btnEditRow', 'btnTagged']
    .forEach(id => assert(env.isHidden(id), `${id} 属于写操作，游客必须隐藏`));
});

await test('③ 游客模式：导出 / 打印 / 查看 / 切换视图 继续显示', () => {
  const env = createEnv();
  env.Auth.applyAdminUI();
  ['btnExport', 'btnPrint', 'btnView', 'btnSwitch', 'btnDownload']
    .forEach(id => assert(!env.isHidden(id), `${id} 属于读操作，游客必须能看`));
});

await test('④ 登录后写操作按钮恢复，顶栏显示绿色已登录 + 独立退出按钮', () => {
  const env = createEnv({ isAdmin: true });
  env.Auth.applyAdminUI();
  ['btnSave', 'btnDelete', 'btnGenerate', 'btnPurge']
    .forEach(id => assert(!env.isHidden(id), `管理员模式下 ${id} 必须显示`));
  env.Auth.refreshTopbar();
  equal(env.node('adminToggleBtn').style.display, 'none', '管理员模式隐藏登录按钮');
  equal(env.node('adminStatus').textContent, '✓ 已登录 · 管理员', '显示绿色已登录状态');
  equal(env.node('adminStatus').style.display, '', '已登录状态必须可见');
  equal(env.node('adminLogoutBtn').textContent, '退出登录', '显示独立退出按钮');
  equal(env.node('adminLogoutBtn').style.display, '', '退出按钮必须可见');
});

await test('④-b 游客顶栏只显示【🔒 管理员登录】', () => {
  const env = createEnv();
  env.Auth.refreshTopbar();
  equal(env.node('adminToggleBtn').textContent, '🔒 管理员登录', '游客保持登录入口');
  equal(env.node('adminToggleBtn').style.display, '', '登录按钮必须可见');
  equal(env.node('adminStatus').style.display, 'none', '游客不显示已登录状态');
  equal(env.node('adminLogoutBtn').style.display, 'none', '游客不显示退出按钮');
});

await test('⑤ 游客发写请求 → 直接拦在发送前（抛「请先登录管理员」）', () => {
  const env = createEnv();
  let blocked = null;
  try {
    env.Auth.withAdminHeader({ method: 'POST', headers: { 'Content-Type': 'application/json' } }, '/api/data');
  } catch (error) {
    blocked = error;
  }
  assert(blocked, '游客的写请求必须被拦下');
  assert(String(blocked.message).includes('请先登录管理员'), '提示语要写清楚');
  equal(env.fetches.length, 0, '一个请求都不许发出去');
});

await test('⑥ 管理员发写请求 → 自动带上 X-Admin-Password', () => {
  const env = createEnv({ isAdmin: true, password: 'my-pw' });
  const result = env.Auth.withAdminHeader({ method: 'POST', headers: { 'Content-Type': 'application/json' } }, '/api/data');
  equal(result.headers['X-Admin-Password'], 'my-pw', '请求头必须带管理员密码');
  equal(result.headers['Content-Type'], 'application/json', '原有请求头不能被冲掉');
  // 读请求不带密码（没必要）
  const get = env.Auth.withAdminHeader({ method: 'GET' }, '/api/data');
  assert(!get.headers['X-Admin-Password'], '读请求不需要带密码');
});

await test('⑦ 游客写请求（Store 底层）→ 不会发出任何 POST', async () => {
  const env = createEnv();
  const storage = new Map();
  const calls = [];
  const win = new EventTarget();
  win.parent = win;
  win.top = win;
  win.CustomEvent = CustomEvent;
  win.Auth = env.Auth;
  const sandbox = {
    window: win,
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
      get length() { return storage.size; },
      key: index => [...storage.keys()][index] ?? null,
    },
    document: { readyState: 'loading', addEventListener() {}, body: null },
    fetch: async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      return { ok: true, status: 200, json: async () => ({ mode: 'supabase', ok: true, report: [] }) };
    },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout,
    AbortController, CustomEvent, Event, structuredClone,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  new vm.Script(`${STORE_SOURCE}\n;globalThis.__Store = Store;`, { filename: 'js/store.js' }).runInContext(ctx);
  const Store = sandbox.__Store;
  Store.cloudState = 'on';

  let rejected = false;
  try {
    await Store._fetchJSON('/api/data', { method: 'POST', body: JSON.stringify({ key: 'pe_attendance' }) });
  } catch (error) {
    rejected = true;
  }
  assert(rejected, '游客的写请求必须被拒');
  equal(calls.length, 0, '绝不能向后端发出任何请求');
});

await test('⑧ 登录弹窗：标题/说明/密码框/取消/登录主按钮 + 显隐按钮', () => {
  const env = createEnv();
  env.Auth.openLoginModal(true);
  equal(env.modals.length, 1, '只弹一个登录框');
  const modal = env.modals[0];
  assert(modal.title.includes('登录工作台'), '保留标题');
  assert(modal.body.includes('请输入管理员密码'), '保留说明');
  assert(modal.body.includes('adminPasswordInput'), '保留密码框');
  assert(modal.body.includes('adminPasswordToggle'), '有密码显隐按钮');
  assert(modal.body.includes("event.key==='Enter'"), 'Enter 提交');
  assert(modal.footer.includes('取消'), '保留取消按钮');
  assert(modal.footer.includes('adminLoginSubmit') && modal.footer.includes('登录'), '有【登录】主按钮');
  equal(env.Auth.isWriteAction('Auth.submitLogin'), false, '登录按钮不能被 submit* 规则当写操作隐藏');
  equal(env.Auth.isWriteAction('Auth.closeLoginModal'), false, '取消按钮不能被误伤');

  const input = env.node('adminPasswordInput');
  const eye = env.node('adminPasswordToggle');
  input.type = 'password';
  input.value = 'secret';
  env.Auth.togglePasswordVisibility();
  equal(input.type, 'text', '点👁后显示明文');
  equal(eye.textContent, '🙈', '显隐图标切换');
  env.Auth.togglePasswordVisibility();
  equal(input.type, 'password', '再点恢复密文');
  equal(input.value, 'secret', '显隐操作不改密码');
});

await test('⑨ 空密码：只提示，不发请求，不进入加载态', async () => {
  const env = createEnv();
  env.node('adminPasswordInput').value = '   ';
  await env.Auth.submitLogin();
  equal(env.fetches.length, 0, '空密码绝不发请求');
  equal(env.node('adminLoginSubmit').textContent, '登录', '空密码不进入加载态');
  assert(env.toasts.some(item => item.message.includes('请输入管理员密码')), '给出空密码提示');
});

await test('⑩ 加载态「登录中…」+ 失败保留密码', async () => {
  const env = createEnv();
  let resolveFetch = null;
  env.win.fetch = (url, init) => {
    env.fetches.push({ url, init });
    return new Promise(resolve => {
      resolveFetch = () => resolve({
        ok: true, status: 200, json: async () => ({ ok: false, error: '密码错误' }),
      });
    });
  };
  const input = env.node('adminPasswordInput');
  const button = env.node('adminLoginSubmit');
  input.value = 'wrong-pw';
  const pending = env.Auth.submitLogin();
  equal(button.textContent, '登录中…', '加载中文案必须是「登录中…」');
  equal(button.disabled, true, '加载中禁用登录按钮');
  resolveFetch();
  await pending;
  equal(button.textContent, '登录', '加载结束恢复文案');
  equal(button.disabled, false, '加载结束恢复可点');
  equal(input.value, 'wrong-pw', '失败不清空密码');
  assert(env.toasts.some(item => item.message.includes('密码错误')), '显示服务端错误提示');
  equal(env.Auth.isAdmin(), false, '失败不进入管理员模式');
});

await test('⑪ 退出登录二次确认：取消保持登录，确认后清除状态', () => {
  const env = createEnv({ isAdmin: true });
  env.setConfirm(false);
  equal(env.Auth.requestLogout(), false, '取消返回 false');
  equal(env.Auth.isAdmin(), true, '取消后仍保持登录');
  env.setConfirm(true);
  equal(env.Auth.requestLogout(), true, '确认返回 true');
  equal(env.Auth.isAdmin(), false, '确认后清除登录状态');
  equal(env.Auth.getPassword(), '', '确认后清除密码');
  assert(env.toasts.some(item => item.message.includes('已退出管理员模式')), '退出后给出提示');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exit(1);
