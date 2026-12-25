/* 移动端扫码报名启动时序 E2E：无全屏同步提示 / 网络失败重试 / 缓存不误判失效 / 微信 UA */
const path = require('node:path');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer'));
const rules = require(path.resolve(__dirname, '../../lib/meet-mobile-rules.js'));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const KEY = rules.KEY;
function assert(c, m) { if (!c) throw new Error(m); }
const clone = v => JSON.parse(JSON.stringify(v));

const token = 'f'.repeat(32);
const meet = {
  id: 'm1', name: '2026秋季校运会',
  rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
  events: [{ id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'both', group: '径赛' }],
  units: [{ id: 'u1', name: '一年级一班', groupId: 'g1' }], groups: [{ id: 'g1', name: '一二年级' }],
  athletes: [], registrations: [], heats: [], referees: {}, schedule: null, results: {}, eventFormats: {},
  qrRegistrationEnabled: true,
  qrTokens: [{ token, kind: 'unit', unitId: 'u1', eventId: '', label: '一年级一班', active: true }],
};
const cloud = { version: 2, currentMeetId: 'm1', meets: [meet] };
const cloudMeta = { [KEY]: { rev: 20, updatedAt: new Date().toISOString(), deviceId: 'admin' } };
const QR_URL = `${BASE}/meet-mobile.html?meet=m1&unit=u1&token=${token}`;

async function newPage(browser, options = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  if (options.wechat) await page.setUserAgent('Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 MicroMessenger/8.0.40');
  await page.evaluateOnNewDocument((key, data, meta) => {
    localStorage.setItem('pe_store_meta_v1', JSON.stringify(meta));
    if (data) localStorage.setItem(key, JSON.stringify(data));
  }, KEY, options.staleLocal ? { version: 2, currentMeetId: 'm1', meets: [{ ...clone(meet), qrTokens: [], name: '旧缓存赛事' }] } : null, cloudMeta);
  await page.setRequestInterception(true);
  let getCount = 0;
  page.on('request', req => {
    const url = req.url();
    if (url.includes('/api/data')) {
      getCount++;
      const shouldFail = options.failFirst ? getCount <= options.failFirst : options.failAll;
      if (shouldFail) return req.abort('failed');
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({
        mode: 'supabase', configured: true, partial: false,
        data: { [KEY]: cloud }, meta: clone(cloudMeta), errors: [],
      }) });
    }
    if (url.includes('/api/meet-mobile/submit')) {
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({
        ok: true, mode: 'supabase', container: cloud, meta: cloudMeta,
      }) });
    }
    req.continue();
  });
  page.getCount = () => getCount;
  return page;
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });

  // ① 断网 / GET 全部失败：显示「网络异常，数据加载失败」+ 重试，绝不「二维码已失效」
  const offline = await newPage(browser, { failAll: true });
  await offline.goto(QR_URL, { waitUntil: 'domcontentloaded' });
  await offline.waitForSelector('.mm-error-screen', { timeout: 8000 });
  const offlineState = await offline.evaluate(() => ({
    text: document.querySelector('.mm-error-screen')?.textContent || '',
    hasRetry: Boolean(document.getElementById('mmRetryBtn')),
    fullLoading: Boolean(document.getElementById('store-loading')),
    skeleton: Boolean(document.querySelector('.mm-skeleton')),
  }));
  assert(offlineState.text.includes('网络异常，数据加载失败') && offlineState.hasRetry,
    `断网应提示网络异常并给出重试：${JSON.stringify(offlineState)}`);
  assert(!offlineState.text.includes('失效') && !offlineState.fullLoading,
    `断网不得误报失效或全屏同步提示：${JSON.stringify(offlineState)}`);
  assert(offline.getCount() >= 3, `首次应自动重试 2 次（共 3 次 GET）：实际 ${offline.getCount()}`);

  // ② 首次 GET 失败、重试后成功：自动进入表单，无全屏同步提示
  const flaky = await newPage(browser, { failFirst: 1 });
  await flaky.goto(QR_URL, { waitUntil: 'domcontentloaded' });
  await flaky.waitForSelector('#mmSubmit', { timeout: 10000 });
  const flakyState = await flaky.evaluate(() => ({
    fullLoading: Boolean(document.getElementById('store-loading')),
    unit: document.getElementById('mmUnit')?.value,
    hasError: !document.querySelector('.mm-error-screen'),
  }));
  assert(flaky.getCount() >= 2 && flakyState.unit === '一年级一班' && !flakyState.fullLoading && flakyState.hasError,
    `重试后应直接进入表单：${JSON.stringify(flakyState)} attempts=${flaky.getCount()}`);

  // ③ 本地有不含 token 的旧缓存：仍以云端为准，不得误报失效
  const stale = await newPage(browser, { staleLocal: true });
  await stale.goto(QR_URL, { waitUntil: 'domcontentloaded' });
  await stale.waitForSelector('#mmSubmit', { timeout: 8000 });
  const staleState = await stale.evaluate(() => ({
    title: document.querySelector('.mm-header-title')?.textContent || '',
    unit: document.getElementById('mmUnit')?.value,
  }));
  assert(staleState.title === '2026秋季校运会' && staleState.unit === '一年级一班',
    `旧缓存不得盖掉云端 token/赛事：${JSON.stringify(staleState)}`);

  // ④ 微信 UA：提示在浏览器中打开，但不影响正常表单
  const wechat = await newPage(browser, { wechat: true });
  await wechat.goto(QR_URL, { waitUntil: 'domcontentloaded' });
  await wechat.waitForSelector('#mmSubmit', { timeout: 8000 });
  const wechatState = await wechat.evaluate(() => ({
    bar: document.querySelector('.mm-wechat-bar')?.textContent || '',
    hasForm: Boolean(document.getElementById('mmSubmit')),
  }));
  assert(wechatState.bar.includes('在浏览器中打开') && wechatState.hasForm,
    `微信 UA 应提示但不阻断表单：${JSON.stringify(wechatState)}`);

  // ⑤ 初始骨架屏存在，无全屏加载
  const normal = await newPage(browser);
  await normal.goto(QR_URL, { waitUntil: 'domcontentloaded' });
  const skeleton = await normal.evaluate(() => ({
    hasSkeleton: Boolean(document.querySelector('.mm-skeleton')),
    fullLoading: Boolean(document.getElementById('store-loading')),
    loadingText: document.body.textContent.includes('正在从云端同步数据'),
  }));
  assert(!skeleton.fullLoading && !skeleton.loadingText,
    `不得出现全屏「正在从云端同步数据…」：${JSON.stringify(skeleton)}`);
  await normal.waitForSelector('#mmSubmit', { timeout: 8000 });

  console.log('✅ 移动端启动时序：无全屏同步提示 / 断网重试不误判失效 / 旧缓存以云端为准 / 微信 UA 提示');
  await browser.close();
})().catch(err => { console.error('❌', err); process.exit(1); });
