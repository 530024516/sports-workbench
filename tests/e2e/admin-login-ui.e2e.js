/* 管理员登录交互 E2E 验收 */
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const SHOT = 'tests/e2e/admin-login-ui-pass.png';
const CORRECT_PASSWORD = 'correct-pw';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  let adminRequests = 0;
  const intercept = async target => {
    await target.setRequestInterception(true);
    target.on('request', request => {
      const url = request.url();
      if (url.includes('/api/admin')) {
        if (request.method() === 'POST') {
          adminRequests += 1;
          let password = '';
          try { password = JSON.parse(request.postData() || '{}').password || ''; } catch (error) { /* 忽略 */ }
          if (password === CORRECT_PASSWORD) {
            request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
          } else {
            request.respond({ status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, error: '密码错误' }) });
          }
        } else {
          request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, adminConfigured: true }) });
        }
        return;
      }
      if (url.includes('/api/data')) {
        if (request.method() === 'GET') {
          request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: {}, partial: false }) });
        } else {
          request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
        }
        return;
      }
      request.continue();
    });
  };
  await intercept(page);

  await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.Auth === 'object');

  // 游客顶栏：只有【🔒 管理员登录】
  const guestTopbar = await page.evaluate(() => ({
    login: document.getElementById('adminToggleBtn')?.textContent,
    loginVisible: getComputedStyle(document.getElementById('adminToggleBtn')).display !== 'none',
    statusVisible: getComputedStyle(document.getElementById('adminStatus')).display !== 'none',
    logoutVisible: getComputedStyle(document.getElementById('adminLogoutBtn')).display !== 'none',
  }));
  assert(guestTopbar.login.includes('管理员登录') && guestTopbar.loginVisible, '游客应显示管理员登录按钮');
  assert(!guestTopbar.statusVisible && !guestTopbar.logoutVisible, '游客不应看到已登录状态与退出按钮');

  // 打开登录弹窗
  await page.click('#adminToggleBtn');
  await page.waitForSelector('#adminPasswordInput');
  const modal = await page.evaluate(() => ({
    title: document.querySelector('.modal-title')?.textContent || '',
    tip: document.querySelector('.admin-login-tip')?.textContent || '',
    hasEye: Boolean(document.getElementById('adminPasswordToggle')),
    submit: document.getElementById('adminLoginSubmit')?.textContent,
    hasCancel: [...document.querySelectorAll('.modal-footer button')].some(button => button.textContent.includes('取消')),
  }));
  assert(modal.title.includes('登录工作台'), '弹窗保留标题');
  assert(modal.tip.includes('管理员密码'), '弹窗保留说明');
  assert(modal.hasEye, '密码框有显隐按钮');
  assert(modal.submit === '登录' && modal.hasCancel, '弹窗有【登录】主按钮与取消');

  // 等权限 MutationObserver 跑完，确认两个按钮都没被隐藏 / 截断
  await new Promise(resolve => setTimeout(resolve, 250));
  const footer = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('.modal-footer button')];
    const submit = document.getElementById('adminLoginSubmit');
    const modalRect = document.querySelector('.modal')?.getBoundingClientRect();
    const rect = submit?.getBoundingClientRect();
    return {
      labels: buttons.map(node => node.textContent.trim()),
      displays: buttons.map(node => getComputedStyle(node).display),
      hiddenClass: submit?.classList.contains('admin-only-hidden'),
      inlineDisplay: submit?.style.display || '',
      background: submit ? getComputedStyle(submit).backgroundColor : '',
      withinModal: Boolean(rect && modalRect && rect.top >= modalRect.top && rect.bottom <= modalRect.bottom + 1),
    };
  });
  assert(footer.labels.join(',') === '取消,登录', `底部应同时显示取消与登录，实际：${footer.labels.join(',')}`);
  assert(footer.displays.every(value => value !== 'none') && !footer.hiddenClass && !/none/.test(footer.inlineDisplay),
    `登录按钮被隐藏了：${JSON.stringify(footer)}`);
  assert(footer.withinModal, '登录按钮必须在弹窗可视区域内，不能被截断');
  assert(footer.background && footer.background !== 'rgba(0, 0, 0, 0)', '登录按钮应是实心主按钮');

  // 密码显隐
  await page.click('#adminPasswordToggle');
  assert(await page.$eval('#adminPasswordInput', node => node.type) === 'text', '点👁应显示明文密码');
  await page.click('#adminPasswordToggle');
  assert(await page.$eval('#adminPasswordInput', node => node.type) === 'password', '再点应恢复密文');

  // 空密码：不发请求
  const beforeEmpty = adminRequests;
  await page.click('#adminLoginSubmit');
  await new Promise(resolve => setTimeout(resolve, 200));
  assert(adminRequests === beforeEmpty, '空密码不能发登录请求');

  // 错误密码 + Enter：失败保留密码
  await page.type('#adminPasswordInput', 'wrong-pw');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !Auth.isAdmin(), { timeout: 5000 });
  await new Promise(resolve => setTimeout(resolve, 200));
  const afterWrong = await page.evaluate(() => ({
    value: document.getElementById('adminPasswordInput')?.value || '',
    submit: document.getElementById('adminLoginSubmit')?.textContent || '',
  }));
  assert(afterWrong.value === 'wrong-pw', '登录失败不应清空密码');
  assert(afterWrong.submit === '登录', '登录失败应恢复按钮文案');

  // 改成正确密码 + Enter 登录
  await page.$eval('#adminPasswordInput', node => { node.value = ''; });
  await page.type('#adminPasswordInput', CORRECT_PASSWORD);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => Auth.isAdmin() === true, { timeout: 5000 });
  await new Promise(resolve => setTimeout(resolve, 200));
  const adminTopbar = await page.evaluate(() => ({
    loginVisible: getComputedStyle(document.getElementById('adminToggleBtn')).display !== 'none',
    status: document.getElementById('adminStatus')?.textContent || '',
    statusVisible: getComputedStyle(document.getElementById('adminStatus')).display !== 'none',
    logout: document.getElementById('adminLogoutBtn')?.textContent || '',
    logoutVisible: getComputedStyle(document.getElementById('adminLogoutBtn')).display !== 'none',
  }));
  assert(!adminTopbar.loginVisible, '管理员模式隐藏登录按钮');
  assert(adminTopbar.status.includes('已登录') && adminTopbar.status.includes('管理员') && adminTopbar.statusVisible,
    '管理员显示绿色已登录状态');
  assert(adminTopbar.logout.includes('退出登录') && adminTopbar.logoutVisible, '管理员显示独立退出按钮');

  // 刷新后保持
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Auth.isAdmin() === true);
  assert(await page.evaluate(() => getComputedStyle(document.getElementById('adminStatus')).display !== 'none'),
    '刷新后仍显示已登录状态');

  // 取消退出：保持登录
  await page.evaluate(() => { window.confirm = () => false; });
  await page.click('#adminLogoutBtn');
  await new Promise(resolve => setTimeout(resolve, 150));
  assert(await page.evaluate(() => Auth.isAdmin()), '取消二次确认后应保持登录');

  // 确认退出：清除状态并刷新权限
  await page.evaluate(() => { window.confirm = () => true; });
  await page.click('#adminLogoutBtn');
  await page.waitForFunction(() => Auth.isAdmin() === false);
  const afterLogout = await page.evaluate(() => ({
    loginVisible: getComputedStyle(document.getElementById('adminToggleBtn')).display !== 'none',
    statusVisible: getComputedStyle(document.getElementById('adminStatus')).display !== 'none',
    logoutVisible: getComputedStyle(document.getElementById('adminLogoutBtn')).display !== 'none',
  }));
  assert(afterLogout.loginVisible && !afterLogout.statusVisible && !afterLogout.logoutVisible,
    '退出后顶栏恢复游客态');

  /* 多页面 / 多标签页同步 */
  const topbar = target => target.evaluate(() => ({
    loginVisible: getComputedStyle(document.getElementById('adminToggleBtn')).display !== 'none',
    statusVisible: getComputedStyle(document.getElementById('adminStatus')).display !== 'none',
    logoutVisible: getComputedStyle(document.getElementById('adminLogoutBtn')).display !== 'none',
  }));
  const assertAdmin = state => assert(!state.loginVisible && state.statusVisible && state.logoutVisible,
    `应显示已登录态：${JSON.stringify(state)}`);
  const assertGuest = state => assert(state.loginVisible && !state.statusVisible && !state.logoutVisible,
    `应显示游客态：${JSON.stringify(state)}`);

  // 先在首页登录，再打开 AI 助手 / 资料库 / 设置页
  await page.evaluate(() => { localStorage.setItem('isAdmin', 'true'); localStorage.setItem('pe_admin_password', 'x'); Auth.syncAuthState(); });
  const tabs = [];
  for (const file of ['ai-assistant.html', 'offline-resources.html', 'settings.html']) {
    const tab = await browser.newPage();
    await intercept(tab);
    await tab.goto(`${BASE}/${file}`, { waitUntil: 'domcontentloaded' });
    await new Promise(resolve => setTimeout(resolve, 400));
    assertAdmin(await topbar(tab));
    tabs.push(tab);
  }
  assertAdmin(await topbar(page));

  // 一个标签页退出 → 其它标签页通过 storage 事件同步
  await tabs[0].evaluate(() => Auth.logout());
  await page.waitForFunction(() => !Auth.isAdmin(), { timeout: 5000 });
  await new Promise(resolve => setTimeout(resolve, 200));
  assertGuest(await topbar(page));
  assertGuest(await topbar(tabs[1]));

  // 另一个标签页登录 → 当前标签页同步
  await tabs[1].evaluate(() => { Auth.setAdmin('x'); Auth.syncAuthState(); });
  await page.waitForFunction(() => Auth.isAdmin(), { timeout: 5000 });
  await new Promise(resolve => setTimeout(resolve, 200));
  assertAdmin(await topbar(page));
  assertAdmin(await topbar(tabs[0]));
  for (const tab of tabs) await tab.close();

  await page.screenshot({ path: SHOT, fullPage: true });
  console.log(JSON.stringify({ adminRequests, guestTopbar, adminTopbar, afterLogout, multiPage: 'PASS' }, null, 2));
  await browser.close();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
