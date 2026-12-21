/* 首页本周课表：分阶段读取漏掉时按 keys 补拉 + 清空标记不误伤 */
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
function assert(condition, message) { if (!condition) throw new Error(message); }

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const requestedKeys = [];
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pe_guest_permissions_v1', JSON.stringify({
      enabled: true,
      modules: {
        home: true, sportsMeet: true, fitness: true, lessons: true, unitDesign: true,
        teamTraining: true, offlineResources: true, knowledgeBase: true,
        fitnessAssistant: true, aiAssistant: true, localWorkspace: true,
      },
      allowExport: true, allowPrint: true, allowAI: true, showHomeStats: true,
    }));
    /* 即便误写了课表键的清空标记，也不该影响课表读取 */
    localStorage.setItem(`pe_store_cleared_v1::pe_schedule_v1`, JSON.stringify({ at: Date.now() }));
  });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/api/data')) {
      if (request.method() === 'GET') {
        const keysMatch = url.match(/[?&]keys=([^&]+)/);
        if (keysMatch) {
          const keys = decodeURIComponent(keysMatch[1]).split(',');
          requestedKeys.push(...keys);
          request.respond({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({
              mode: 'supabase', partial: true, phase: 'keys',
              data: {
                pe_schedule_v1: {
                  'odd::周一::第1节': { class: '三年级1班', content: '跳绳', location: '操场', type: 'rope' },
                  'odd::周三::第2节': { class: '四年级2班', content: '垫球', location: '体育馆', type: 'technique' },
                },
                pe_week_mode: 'odd',
              },
              errors: [],
            }),
          });
        } else {
          request.respond({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({ mode: 'supabase', partial: true, phase: 'core', data: {}, errors: [] }),
          });
        }
      } else {
        request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      }
      return;
    }
    request.continue();
  });

  await page.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('.lesson-card').length > 0, { timeout: 10000 });
  const result = await page.evaluate(() => ({
    cards: document.querySelectorAll('.lesson-card').length,
    text: document.querySelector('.lesson-card')?.textContent || '',
    rawCount: Object.keys(Store.read('pe_schedule_v1', {}) || {}).length,
    apiDataHasScheduleKey: Boolean((Store.lastKeyPayloads?.pe_schedule_v1 || Store.lastPayload)?.data
      && Object.prototype.hasOwnProperty.call(
        (Store.lastKeyPayloads?.pe_schedule_v1 || Store.lastPayload).data, 'pe_schedule_v1')),
    storeMode: Store.mode,
    cloudState: Store.cloudState,
  }));
  assert(result.cards === 2, `课表应显示 2 节课，实际 ${result.cards}`);
  assert(result.text.includes('跳绳'), '课表内容不符');
  assert(result.apiDataHasScheduleKey, '诊断日志应能看到 /api/data 返回了课表键');
  assert(requestedKeys.includes('pe_schedule_v1'), '未主动按 keys 补拉课表');

  console.log(JSON.stringify({ requestedKeys, result }, null, 2));
  await browser.close();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
