/* 主工作台全局加载体验 E2E：无全屏同步遮罩 / 本地缓存立即渲染 / 后台静默同步 / 弱网降级 */
const path = require('node:path');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer'));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';

const CLOUD_KEY = 'pe_fitness_records';
const CLOUD_ROWS = [{ id: 'cloud-1', name: '云端同步学生', grade: '三年级', gender: '男' }];
const PAGES = [
  'index.html', 'ai-assistant.html', 'team-training.html',
  'fitness.html', 'sports-meet.html', 'knowledge-base.html',
  'lessons.html', 'unit-design.html', 'settings.html',
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function setupPage(browser, { delayGET = 2500, failGET = false } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.evaluateOnNewDocument(() => {
    localStorage.clear();
    localStorage.setItem('isAdmin', 'true');
  });
  await page.setRequestInterception(true);
  let getCount = 0;
  let postCount = 0;
  page.on('request', req => {
    const url = req.url();
    if (url.includes('/api/data')) {
      const isGET = req.method() === 'GET';
      if (isGET) {
        getCount += 1;
        if (failGET) return req.abort('failed');
        return setTimeout(() => {
          req.respond({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              mode: 'supabase', configured: true, partial: false,
              data: { [CLOUD_KEY]: CLOUD_ROWS },
              meta: { [CLOUD_KEY]: { rev: 12, updatedAt: new Date().toISOString(), deviceId: 'cloud' } },
              errors: [],
            }),
          }).catch(() => {});
        }, delayGET);
      }
      postCount += 1;
      return req.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ mode: 'supabase', ok: true, report: [] }),
      });
    }
    req.continue();
  });
  page.stats = () => ({ getCount, postCount });
  return page;
}

/** 断言页面没有被全屏遮罩挡住、且完成首次同步总线版本比对后立刻渲染出本体内容 */
async function assertImmediateRender(page, label) {
  const started = Date.now();
  await page.waitForFunction(() => typeof Store !== 'undefined' && Store.isReady === true,
    { timeout: 1500 });
  const elapsed = Date.now() - started;
  const snapshot = await page.evaluate(() => {
    const content = document.getElementById('page-content');
    const overlay = document.getElementById('store-loading');
    const header = document.querySelector('.topbar, .sidebar, .app-layout');
    return {
      ready: typeof Store !== 'undefined' && Store.isReady === true,
      hasOverlay: Boolean(overlay),
      hasSyncText: document.body.textContent.includes('正在从云端同步数据'),
      hasThinBar: Boolean(document.getElementById('store-sync-progress')),
      contentLen: (content?.textContent || '').trim().length,
      hasLayout: Boolean(header),
      bodyText: (document.body.textContent || '').slice(0, 200),
    };
  });
  assert(snapshot.ready, `${label}：Store 应在启动版本比对后 ready，不等待云端`);
  assert(elapsed < 1200, `${label}：首次版本比对不得阻塞页面（耗时 ${elapsed}ms）`);
  assert(!snapshot.hasOverlay, `${label}：不得出现 #store-loading 全屏遮罩`);
  assert(!snapshot.hasSyncText, `${label}：不得出现「正在从云端同步数据」文案`);
  assert(snapshot.hasLayout && snapshot.contentLen > 0,
    `${label}：页面应立刻渲染出本地/空状态内容：${JSON.stringify(snapshot)}`);
  return snapshot;
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const CHECKS = [];
  const check = (name, ok, detail = '') => {
    CHECKS.push({ name, ok });
    console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    // ① 冷启动（无任何本地缓存）+ 云端慢 3 秒：页面必须立刻出现、不弹全屏遮罩
    const page = await setupPage(browser, { delayGET: 3000 });
    await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    const boot = await assertImmediateRender(page, '冷启动首页');
    check('冷启动立即渲染，无全屏同步遮罩', true,
      `细进度条=${boot.hasThinBar}，正文=${boot.contentLen} 字`);

    // ② 云端慢的时候输入，云端回来后不得重置输入、且必须自动更新数据
    await page.waitForSelector('#dashboard_content, #page-content input', { timeout: 5000 }).catch(() => {});
    await page.evaluate(() => {
      const input = document.querySelector('#page-content input, #page-content textarea');
      if (input) {
        input.dataset.e2eProbe = '1';
        input.value = '用户正在输入的内容';
      }
      window.__syncEvents = 0;
      window.addEventListener('store:sync', () => { window.__syncEvents += 1; });
    });
    await page.waitForFunction(() => typeof Store !== 'undefined' && Store.cloudState === 'on',
      { timeout: 10000 });
    const afterCloud = await page.evaluate(() => ({
      rows: (Store.read('pe_fitness_records', []) || []).length,
      syncEvents: window.__syncEvents,
      progressGone: !document.getElementById('store-sync-progress'),
      overlayGone: !document.getElementById('store-loading'),
      probeValue: document.querySelector('[data-e2e-probe="1"]')?.value || null,
    }));
    check('云端返回后按版本仲裁更新并触发 store:sync 重绘',
      afterCloud.rows === 1 && afterCloud.syncEvents > 0, JSON.stringify(afterCloud));
    check('后台同步结束后细进度条撤掉、输入不被重置',
      afterCloud.progressGone && afterCloud.overlayGone
      && (afterCloud.probeValue === null || afterCloud.probeValue === '用户正在输入的内容'));

    // ③ 连续切换全部主工作台页面：每页都在云端返回前就出现，绝不阻塞
    const slow = await setupPage(browser, { delayGET: 2500 });
    await slow.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    for (const pageName of PAGES) {
      await slow.goto(`${BASE}/${pageName}`, { waitUntil: 'domcontentloaded' });
      await assertImmediateRender(slow, pageName);
    }
    check(`连续切换 ${PAGES.length} 个工作台页面均立即出现、无全屏遮罩`, true);

    // ④ 弱网 / 离线：所有 /api/data 失败，页面仍可用，只静默降级本地缓存
    const offline = await setupPage(browser, { failGET: true });
    await offline.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
    const offlineBoot = await assertImmediateRender(offline, '离线首页');
    await sleep(300);
    const offlineState = await offline.evaluate(() => ({
      offlineBadge: Boolean(document.getElementById('offlineBadge')
        && !document.getElementById('offlineBadge').hidden),
      hasOverlay: Boolean(document.getElementById('store-loading')),
      hasSyncText: document.body.textContent.includes('正在从云端同步数据'),
      navClickable: Boolean(document.querySelector('.nav-item[href="ai-assistant.html"]')),
    }));
    check('弱网/离线静默降级本地缓存，页面可用、无全屏错误',
      !offlineState.hasOverlay && !offlineState.hasSyncText && offlineState.navClickable
      && offlineBoot.contentLen > 0, JSON.stringify(offlineState));

    // ⑤ 启动期不向云端反推本地空数据
    const emptyPOSTs = page.stats().postCount;
    check('启动期零空数据反推', emptyPOSTs === 0, `POST=${emptyPOSTs}`);
  } finally {
    await browser.close();
  }

  const failed = CHECKS.filter(item => !item.ok);
  console.log(`\n全局加载体验 E2E：${CHECKS.length - failed.length}/${CHECKS.length} 通过`);
  if (failed.length) process.exitCode = 1;
})().catch(error => {
  console.error('❌ 全局加载体验 E2E 失败：', error);
  process.exitCode = 1;
});
