/**
 * 侧边栏导航回归测试
 * node tests/layout-sidebar-smoke.mjs 直接跑
 *
 * 覆盖：
 *   ① 旧的 pe_sidebar_collapsed 被忽略并清理，刷新永远全展开
 *   ② ☰ 只在本次会话内折叠 / 展开，不再写回 localStorage
 *   ③ 分组标题渲染为纯文本，子菜单常驻展开，没有箭头/按钮
 *   ④ 折叠态鼠标悬停图标 → 弹出黑色提示框
 *   ⑤ 展开态不弹提示框
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LAYOUT_SOURCE = fs.readFileSync(path.join(ROOT, 'js/layout.js'), 'utf8');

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

/* ------------------------------ 沙箱 ------------------------------ */

/** 极简元素替身：够 Layout 用就行 */
function makeElement(tag = 'div') {
  const listeners = {};
  const classes = new Set();
  return {
    tagName: tag,
    innerHTML: '',
    textContent: '',
    title: '',
    attributes: {},
    listeners,
    style: {},
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      toggle: (name, force) => {
        const shouldAdd = force === undefined ? !classes.has(name) : !!force;
        if (shouldAdd) classes.add(name); else classes.delete(name);
        return shouldAdd;
      },
      contains: name => classes.has(name),
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    getAttribute(name) { return this.attributes[name] ?? null; },
    hasAttribute(name) { return name in this.attributes; },
    addEventListener(type, handler) { (listeners[type] = listeners[type] || []).push(handler); },
    removeEventListener() {},
    dispatch(type, event = {}) { (listeners[type] || []).forEach(handler => handler(event)); },
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ top: 100, left: 0, right: 64, bottom: 140, width: 64, height: 40 }),
    closest: () => null,
    parent: null,
    appendChild(child) { child.parent = this; this.children = this.children || []; this.children.push(child); return child; },
    remove() {
      if (this.parent?.children) {
        const index = this.parent.children.indexOf(this);
        if (index >= 0) this.parent.children.splice(index, 1);
      }
    },
  };
}

/**
 * @param {object} initialStore 初始存储（localStorage 镜像）
 */
function createEnv(initialStore = {}) {
  const storeData = { ...initialStore };
  const writes = [];

  const body = makeElement('body');
  body.children = [];
  const bodyChildren = body.children;

  const toggle = makeElement('button');
  const sidebar = makeElement('aside');
  const navItem = makeElement('a');
  navItem.setAttribute('data-tip', '体测数据');
  const groupTitle = makeElement('div');
  groupTitle.setAttribute('data-tip', '教学管理');

  const root = makeElement('div');
  root.querySelector = selector => {
    if (selector === '#sidebarCollapseToggle') return toggle;
    if (selector === '.sidebar') return sidebar;
    if (selector === '.brand-text') return null;
    if (selector === '.sidebar-footer .user-name') return null;
    if (selector === '#dashboardGreetingName') return null;
    return null;
  };
  root.querySelectorAll = selector => {
    if (selector === '.nav-item, .nav-group-title') return [navItem, groupTitle];
    return [];
  };

  const documentStub = {
    readyState: 'complete',
    title: '体育老师工作台 - 体测数据',
    body,
    getElementById: id => {
      if (id === 'app') return root;
      if (id === 'sidebarCollapseToggle') return toggle;
      return null;
    },
    querySelector: selector => (selector === '.sidebar' ? sidebar : null),
    querySelectorAll: () => [],
    createElement: tag => makeElement(tag),
    addEventListener() {},
  };

  const context = vm.createContext({
    document: documentStub,
    console,
    Promise, Object, Array, String, Number, Boolean, Set, Map, Date, Error, JSON, Math, URLSearchParams,
    setTimeout, clearTimeout,
    window: {
      location: { search: '' },
      addEventListener() {},
      removeEventListener() {},
      innerWidth: 1440,
    },
    localStorage: {
      getItem: key => (key in storeData ? JSON.stringify(storeData[key]) : null),
      setItem: (key, value) => { storeData[key] = JSON.parse(value); },
      removeItem: key => { delete storeData[key]; },
    },
    Store: {
      read: (key, fallback = null) => (key in storeData ? storeData[key] : fallback),
      write: (key, value) => { storeData[key] = value; writes.push({ key, value }); return value; },
      onReady: () => () => {},
    },
    showToast: () => {},
    showModal: () => {},
    closeModal: () => {},
  });
  context.globalThis = context;
  context.parent = context;

  new vm.Script(LAYOUT_SOURCE, { filename: 'js/layout.js' }).runInContext(context);
  // const Layout = {...} 不会挂到 globalThis 上，要单独取出来
  new vm.Script('globalThis.__Layout = Layout;', { filename: 'extract.js' }).runInContext(context);
  new vm.Script('globalThis.__GuestPermissions = GuestPermissions;', { filename: 'extract-guest.js' }).runInContext(context);

  return {
    context,
    Layout: context.__Layout,
    GuestPermissions: context.__GuestPermissions,
    body,
    bodyChildren,
    toggle,
    navItem,
    groupTitle,
    storeData,
    writes,
    documentStub,
  };
}

/* ------------------------------ 用例 ------------------------------ */

console.log('\n🧪 侧边栏导航（分类标题常驻展开）回归测试\n');

await test('① 旧折叠状态被忽略并清理，刷新永远全展开', () => {
  const env = createEnv({ pe_sidebar_collapsed: true });
  equal(env.Layout.isSidebarCollapsed(), false, '不再读取旧折叠状态');
  env.Layout.init('fitness', '体测数据', '教学管理');
  equal(env.body.classList.contains('sidebar-collapsed'), false, '即使旧值是 true，刷新也应全展开');
  equal(env.storeData.pe_sidebar_collapsed, undefined, '旧键应被清掉');
});

await test('② ☰ 只在本次会话折叠 / 展开，不再写回 localStorage', () => {
  const env = createEnv({});
  env.Layout.init('fitness', '体测数据', '教学管理');
  equal(env.body.classList.contains('sidebar-collapsed'), false, '初始是展开的');

  env.Layout.toggleSidebar();
  equal(env.body.classList.contains('sidebar-collapsed'), true, '点一下本次会话内折叠');
  equal(env.storeData.pe_sidebar_collapsed, undefined, '绝不写回本地存储');
  equal(env.toggle.getAttribute('aria-expanded'), 'false', '按钮的 aria-expanded 跟着变');

  env.Layout.toggleSidebar();
  equal(env.body.classList.contains('sidebar-collapsed'), false, '再点一下展开');
  equal(env.storeData.pe_sidebar_collapsed, undefined, '展开也不写回本地');
});

await test('③ 刷新页面（重新 init）→ 不恢复旧折叠状态', () => {
  const env = createEnv({ pe_sidebar_collapsed: true });
  env.Layout.init('fitness', '体测数据', '教学管理');
  equal(env.body.classList.contains('sidebar-collapsed'), false, '刷新后总是全展开');
  equal(env.toggle.getAttribute('aria-expanded'), 'true', '按钮状态也是展开');
});

await test('④ 折叠态悬停图标 → 弹出黑色提示框（写着图标名称）', () => {
  const env = createEnv({});
  env.Layout.init('fitness', '体测数据', '教学管理');
  env.Layout.toggleSidebar();

  env.navItem.dispatch('mouseenter');
  const tip = env.bodyChildren.find(child => child.className === 'sidebar-tip');
  assert(tip, '应该弹出提示框');
  equal(tip.textContent, '体测数据', '提示框里要写图标名称');
  assert(tip.style.left && tip.style.top, '提示框要定位到侧边栏右侧');

  env.navItem.dispatch('mouseleave');
  equal(env.bodyChildren.filter(child => child.className === 'sidebar-tip').length, 0, '移开后提示框要消失');
});

await test('⑤ 展开态不弹提示框', () => {
  const env = createEnv({});
  env.Layout.init('fitness', '体测数据', '教学管理');
  env.navItem.dispatch('mouseenter');
  equal(env.bodyChildren.filter(child => child.className === 'sidebar-tip').length, 0, '展开时不该有提示框');
});

await test('⑥ 导航项都带 data-tip（折叠后才知道图标是什么）', () => {
  const env = createEnv({});
  env.Layout.init('fitness', '体测数据', '教学管理');
  const html = env.context.document.body ? '' : '';
  // 直接检查侧边栏 HTML 里每个导航项都有 data-tip
  const sidebarHtml = env.Layout.sidebarHTML();
  const tipCount = (sidebarHtml.match(/data-tip="/g) || []).length;
  assert(tipCount >= 6, `每个导航项都该有 data-tip（实际 ${tipCount} 个）`);
  assert(sidebarHtml.includes('data-tip="体测数据"'), '体测数据要有 data-tip');
  assert(sidebarHtml.includes('data-tip="教学管理"'), '教学管理标题要有 data-tip');
  assert(sidebarHtml.includes('class="nav-group-title"'), '一级菜单渲染为纯文本标题');
  assert(!sidebarHtml.includes('nav-group-toggle'), '不能再有折叠按钮');
  assert(!sidebarHtml.includes('nav-group-chevron'), '不能再有上下箭头');
  assert(!sidebarHtml.includes('class="nav-submenu" id="navGroup-teaching" hidden'), '二级菜单必须常驻展开');
  assert(!sidebarHtml.includes('local-workspace'), '侧边栏不再包含离线全能工作台入口');
  assert(!sidebarHtml.includes('离线全能工作台'), '侧边栏不再显示离线全能工作台文案');

  const bottomHtml = env.Layout.mobileBottomNavHTML('fitness');
  assert(bottomHtml.includes('mobile-bottom-nav'), '手机端应统一生成底部导航');
  ['首页', '体测', 'AI 助手', '知识库', '更多'].forEach(label => {
    assert(bottomHtml.includes(label), `底部导航应包含「${label}」`);
  });
  assert(bottomHtml.includes('id="mobileMoreBtn"'), '底部导航应有更多按钮');
  assert(bottomHtml.includes('class="mobile-tab nav-item active" data-page="fitness"'), '当前页入口应高亮');

  const drawerHtml = env.Layout.mobileMoreDrawerHTML();
  ['教学管理', '赛事管理', '个人工具', '其他'].forEach(group => {
    assert(drawerHtml.includes(group), `更多抽屉应包含「${group}」分组`);
  });
  assert(drawerHtml.includes('settings.html'), '更多抽屉应包含设置入口');
  assert(!drawerHtml.includes('离线全能工作台'), '更多抽屉不应出现已移除入口');
});

await test('⑦ 游客权限默认配置：只开放首页，缺字段回退默认值', () => {
  const env = createEnv({});
  const config = env.GuestPermissions.get();
  equal(config.enabled, true, '默认启用权限管理');
  equal(config.modules.home, true, '默认开放首页');
  equal(config.modules.knowledgeBase, false, '默认不开放知识库');
  equal(config.allowExport, false, '默认不允许导出');
  equal(config.allowPrint, false, '默认不允许打印');
  equal(config.allowAI, false, '默认不允许 AI');
  equal(config.showHomeStats, false, '默认不显示首页统计');
  equal(Object.keys(config.modules).length, 10, '默认 10 个模块（已移除离线全能工作台）');
  assert(!Object.prototype.hasOwnProperty.call(config.modules, 'localWorkspace'), '默认配置不再包含 localWorkspace');
});

await test('⑧ 游客隐藏未授权模块、守卫页面与能力开关', () => {
  const env = createEnv({
    pe_guest_permissions_v1: {
      enabled: true,
      modules: { home: true, sportsMeet: true },
      allowExport: false, allowPrint: true, allowAI: false, showHomeStats: false,
    },
  });
  env.context.Auth = { isAdmin: () => false };
  env.GuestPermissions.invalidate();
  const nav = env.GuestPermissions.visibleNavigation();
  const ids = nav.map(item => item.id);
  assert(ids.includes('dashboard'), '首页应可见');
  assert(!ids.includes('knowledge-base'), '知识库应隐藏');
  assert(!ids.some(item => item.children?.some(child => child.id === 'fitness')), '体测应隐藏');
  assert(env.GuestPermissions.canView('home') && !env.GuestPermissions.canView('knowledgeBase'), 'canView 模块判断不符');
  assert(env.GuestPermissions.can('print') && !env.GuestPermissions.can('export') && !env.GuestPermissions.can('ai'), '能力开关不符');
  equal(env.GuestPermissions.guard('dashboard'), true, '已授权页面应放行');
  equal(env.GuestPermissions.guard('knowledge-base'), false, '未授权页面应拦截');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exit(1);
