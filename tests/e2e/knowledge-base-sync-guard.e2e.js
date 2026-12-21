/* 同步覆盖防线：本地空 + 旧 clearedAt 时，必须拉取云端数据，绝不把空快照 POST 上云 */
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const KB = 'pe_sports_kb_v1';
function assert(condition, message) { if (!condition) throw new Error(message); }

const cloudNodes = Array.from({ length: 6 }, (_, i) => ({
  id: `cloud-n-${i}`, title: `线上成果${i}`, type: 'level', parentId: null,
}));
const cloudKB = { version: 1, nodes: cloudNodes, cards: [], checks: [], manual: [], settings: {}, meta: {} };
const emptyKB = {
  version: 1, nodes: [], cards: [], checks: [], manual: [], settings: {},
  meta: { clearedAt: Date.now() - 30 * 60 * 1000 },
};

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const posts = [];
  const logs = [];
  page.on('console', message => logs.push(message.text()));

  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'test-admin');
  });
  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/api/data')) {
      if (request.method() === 'GET') {
        request.respond({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ mode: 'supabase', partial: false, data: { [KB]: cloudKB }, errors: [] }),
        });
        return;
      }
      posts.push({ method: request.method(), body: request.postData() || '' });
      request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      return;
    }
    request.continue();
  });
  await page.evaluateOnNewDocument((payload, key) => {
    localStorage.setItem(key, JSON.stringify(payload));
  }, emptyKB, KB);
  await page.evaluateOnNewDocument(key => {
    localStorage.setItem(`pe_store_cleared_v1::${key}`, JSON.stringify({ at: Date.now() - 30 * 60 * 1000 }));
  }, KB);

  await page.goto(`${BASE}/knowledge-base.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => {
    const raw = typeof Store !== 'undefined' ? Store.read('pe_sports_kb_v1', null) : null;
    return raw && Array.isArray(raw.nodes) && raw.nodes.length === 6;
  }, { timeout: 10000 });

  const result = await page.evaluate(() => ({
    nodes: Store.read('pe_sports_kb_v1', {}).nodes?.length || 0,
    firstTitle: Store.read('pe_sports_kb_v1', {}).nodes?.[0]?.title || '',
    clearedAt: Store.read('pe_sports_kb_v1', {}).meta?.clearedAt || 0,
  }));
  assert(result.nodes === 6, `应拉取云端 6 条成果，实际 ${result.nodes}`);
  assert(result.firstTitle.includes('线上成果'), '内容应来自云端');
  const emptyPosts = posts.filter(item => {
    try {
      const body = JSON.parse(item.body);
      return body.key === KB && (!body.value?.nodes || body.value.nodes.length === 0);
    } catch (error) { return false; }
  });
  assert(emptyPosts.length === 0, `不应出现 ${KB} 的空 POST，实际 ${emptyPosts.length} 次`);
  assert(logs.some(line => line.includes('采用云端，取消本地空反推')),
    '控制台应打印「采用云端，取消本地空反推」诊断');

  await browser.close();
  console.log('\n🛡️ 同步覆盖防线 E2E\n');
  console.log(`  ✅ 拉取云端 6 条：${result.firstTitle}`);
  console.log(`  ✅ 未出现 ${KB} 空 POST（共 ${posts.length} 次写请求）`);
  console.log('  ✅ 控制台打印采用云端诊断\n');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
