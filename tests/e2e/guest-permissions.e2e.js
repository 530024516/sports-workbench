/* 游客权限管理 E2E 验收 */
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const SHOT = 'tests/e2e/guest-permissions-pass.png';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.url().includes('/api/data')) {
      if (request.method() === 'GET') {
        request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: {}, partial: false }) });
      } else {
        request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      }
      return;
    }
    request.continue();
  });

  const login = async () => {
    await page.evaluate(() => {
      localStorage.setItem('isAdmin', 'true');
      localStorage.setItem('pe_admin_password', 'test-admin');
      Auth.refresh();
    });
  };
  const logout = async () => {
    await page.evaluate(() => {
      localStorage.removeItem('isAdmin');
      localStorage.removeItem('pe_admin_password');
      Auth.refresh();
    });
  };

  // 游客态：设置面板提示仅管理员
  await page.goto(`${BASE}/settings.html?section=guest`, { waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 400));
  const guestPanel = await page.evaluate(() => ({
    notice: document.querySelector('#settingsPanel')?.textContent || '',
  }));
  assert(guestPanel.notice.includes('仅管理员可用'), '游客访问游客权限面板应提示仅管理员');

  // 管理员面板
  await login();
  await page.goto(`${BASE}/settings.html?section=guest`, { waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 400));
  const adminPanel = await page.evaluate(() => ({
    title: document.querySelector('#settingsPanel .settings-section-title')?.textContent || '',
    modules: document.querySelectorAll('[data-guest-module]').length,
    save: [...document.querySelectorAll('#settingsPanel button')].some(button => button.textContent.includes('保存')),
    checked: [...document.querySelectorAll('[data-guest-module]')].filter(node => node.checked).map(node => node.dataset.guestModule),
  }));
  assert(adminPanel.title.includes('游客权限') && adminPanel.modules === 11 && adminPanel.save, '管理员游客权限面板不完整');
  assert(adminPanel.checked.join(',') === 'home', `默认应只开放首页，实际：${adminPanel.checked.join(',')}`);

  // 只勾选首页并保存
  await page.evaluate(() => {
    document.querySelectorAll('[data-guest-module]').forEach(node => {
      node.checked = node.dataset.guestModule === 'home';
    });
    Settings.saveGuestPermissions();
  });
  await new Promise(resolve => setTimeout(resolve, 700));
  const saved = await page.evaluate(() => Store.read('pe_guest_permissions_v1', null));
  assert(saved && saved.modules.home === true && saved.modules.knowledgeBase === false, '权限配置未写入 Store');

  // 退出管理：游客导航只显示首页
  await logout();
  const nav = await page.evaluate(() => [...document.querySelectorAll('.nav-item[data-page]')]
    .filter(node => getComputedStyle(node).display !== 'none')
    .map(node => node.dataset.page));
  assert(nav.includes('dashboard') && !nav.includes('knowledge-base') && !nav.includes('fitness'),
    `游客导航不符：${nav.join(',')}`);

  // 直接访问未授权页面：显示无权限，不展示本地缓存
  await page.goto(`${BASE}/knowledge-base.html`, { waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 500));
  const denied = await page.evaluate(() => ({
    text: document.querySelector('#app')?.textContent || '',
    hasCache: Boolean(document.querySelector('.kb-page')),
  }));
  assert(denied.text.includes('游客暂无权限查看此模块'), '未授权页面未显示无权限提示');
  assert(!denied.hasCache, '未授权页面展示了本地缓存内容');

  // 管理员重新登录：勾选运动会 + 允许打印
  await page.goto(`${BASE}/settings.html?section=guest`, { waitUntil: 'domcontentloaded' });
  await login();
  await page.goto(`${BASE}/settings.html?section=guest`, { waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 400));
  await page.evaluate(() => {
    document.querySelectorAll('[data-guest-module]').forEach(node => {
      node.checked = ['home', 'sportsMeet'].includes(node.dataset.guestModule);
    });
    document.getElementById('guestAllowPrint').checked = true;
    Settings.saveGuestPermissions();
  });
  await new Promise(resolve => setTimeout(resolve, 700));

  // 游客访问运动会只读页
  await logout();
  await page.goto(`${BASE}/sports-meet.html`, { waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 600));
  const meet = await page.evaluate(() => ({
    denied: (document.querySelector('#app')?.textContent || '').includes('游客暂无权限查看此模块'),
    writeHidden: [...document.querySelectorAll('[data-admin-only]')].every(node => getComputedStyle(node).display === 'none'),
  }));
  assert(!meet.denied && meet.writeHidden, '运动会模块游客只读状态不符');
  const exportVisible = await page.evaluate(() => [...document.querySelectorAll('button')]
    .filter(button => /导出|下载/i.test(button.textContent || ''))
    .some(button => getComputedStyle(button).display !== 'none'));
  assert(!exportVisible, 'allowExport=false 时导出按钮应隐藏');
  assert(await page.evaluate(() => GuestPermissions.can('print')), 'allowPrint=true 应允许打印');

  // 刷新后配置仍生效
  await page.reload({ waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 500));
  const afterReload = await page.evaluate(() => Store.read('pe_guest_permissions_v1', null));
  assert(afterReload && afterReload.modules.sportsMeet && afterReload.allowPrint, '刷新后权限配置未保持');

  await page.screenshot({ path: SHOT, fullPage: true });
  console.log(JSON.stringify({ saved, afterReload, nav }, null, 2));
  await browser.close();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
