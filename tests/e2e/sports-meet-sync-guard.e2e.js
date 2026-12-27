/* 报名弹窗项目勾选 + 设备 A/B 旧缓存防覆盖 E2E（需先启动 node server.js） */
const path = require('node:path');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer'));
const db = require(path.resolve(__dirname, '../../lib/supabase.js'));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const KEY = 'pe_sports_meet_v1';
function assert(c, m) { if (!c) throw new Error(m); }
const clone = v => JSON.parse(JSON.stringify(v));

const seedMeet = {
  id: 'm1', name: '2026秋季校运会', startDate: '2026-10-10', endDate: '2026-10-11', location: '操场',
  rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
  events: [
    { id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'male', group: '径赛', startMode: '计时', lanes: 4, format: '预决赛', category: '个人' },
    { id: 'e2', name: '200米', type: 'track', participation: 'individual', gender: 'female', group: '径赛', startMode: '计时', lanes: 4, format: '预决赛', category: '个人' },
    { id: 'e3', name: '跳远', type: 'field', participation: 'individual', gender: 'both', group: '田赛', startMode: '测距', lanes: 0, format: '三次取最好', category: '个人' },
    { id: 'e4', name: '4×100米接力', type: 'track', participation: 'team', gender: 'both', group: '径赛', startMode: '计时', lanes: 4, format: '预决赛', category: '接力' },
  ],
  groups: [{ id: 'g1', name: '一二年级' }],
  units: [{ id: 'u1', name: '一年级一班', groupId: 'g1' }],
  athletes: [
    { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', studentNo: '20260101', bib: '101', groupId: 'g1' },
    { id: 'a2', name: '李四', gender: 'female', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', studentNo: '20260102', bib: '102', groupId: 'g1' },
  ],
  registrations: [
    { id: 'r1', athleteId: 'a1', eventName: '100米', projectName: '100米', projectId: 'e1' },
  ],
  heats: [], referees: {}, schedule: null, results: {}, eventFormats: {},
};

let cloud = { version: 2, currentMeetId: 'm1', meets: [clone(seedMeet)] };
let cloudMeta = { [KEY]: { rev: 10, updatedAt: new Date(Date.now() - 60000).toISOString(), deviceId: 'dev-A', clearedAt: 0, deletedIds: [] } };
const posts = [];
const logs = [];

function attachCloudMock(page) {
  page.on('console', m => logs.push(m.text()));
  return page.setRequestInterception(true).then(() => {
    page.on('request', req => {
      const url = req.url();
      if (!url.includes('/api/data')) return req.continue();
      if (req.method() === 'GET') {
        return req.respond({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            mode: 'supabase', configured: true, partial: false, phase: 'all',
            data: cloud ? { [KEY]: cloud } : {}, meta: clone(cloudMeta), errors: [],
          }),
        });
      }
      let body;
      try { body = JSON.parse(req.postData() || '{}'); } catch { body = {}; }
      posts.push({ key: body.key, meta: body.meta, value: body.value, clear: body.clear });
      if (body.key !== KEY) {
        return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ mode: 'supabase', ok: true, report: [{ key: body.key, status: 'ok', rev: 1 }] }) });
      }
      if (body.clear) {
        cloud = null;
        cloudMeta[KEY] = { rev: (cloudMeta[KEY]?.rev || 0) + 1, updatedAt: new Date().toISOString(), deviceId: body.meta?.deviceId || 'dev-A', clearedAt: Date.now(), deletedIds: [] };
        return req.respond({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ mode: 'supabase', ok: true, report: [{ key: KEY, status: 'ok', rev: cloudMeta[KEY].rev, updatedAt: cloudMeta[KEY].updatedAt }] }),
        });
      }
      const verdict = db.versionStale(cloudMeta[KEY], body.meta, cloud, body.value);
      if (verdict.stale) {
        return req.respond({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ mode: 'supabase', ok: true, report: [{ key: KEY, status: 'ok', skipped: true, reason: verdict.reason, cloudRev: verdict.cloud.rev, incomingRev: verdict.incoming.rev, cloudMeta: clone(cloudMeta[KEY]) }] }),
        });
      }
      cloud = clone(body.value);
      const rev = Math.max(cloudMeta[KEY]?.rev || 0, body.meta?.rev || 0) + 1;
      cloudMeta[KEY] = { rev, updatedAt: new Date().toISOString(), deviceId: body.meta?.deviceId || 'dev-A', clearedAt: 0, deletedIds: body.meta?.deletedIds || [] };
      return req.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ mode: 'supabase', ok: true, report: [{ key: KEY, status: 'ok', rev, updatedAt: cloudMeta[KEY].updatedAt }] }),
      });
    });
  });
}

async function boot(page, localStorageSeed) {
  await page.evaluateOnNewDocument(seed => {
    Object.entries(seed).forEach(([k, v]) => localStorage.setItem(k, v));
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'test-admin');
  }, localStorageSeed);
  await page.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof Store !== 'undefined' && Store.isReady === true, { timeout: 15000 });
  await page.waitForFunction(() => {
    const v = Store.read('pe_sports_meet_v1', null);
    return v && Array.isArray(v.meets) && v.meets.length;
  }, { timeout: 15000 });
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const ctxA = await browser.createBrowserContext();
  const ctxB = await browser.createBrowserContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  await attachCloudMock(pageA);
  await attachCloudMock(pageB);

  // 设备 A：云端已有 rev=10 的种子数据；本地为空，启动应先拉云端且不反推
  await boot(pageA, {});
  let localA = await pageA.evaluate(() => Store.read('pe_sports_meet_v1'));
  assert(localA.meets[0].athletes.length === 2, '设备 A 应拉取云端 2 名运动员');
  assert(posts.filter(p => p.key === KEY && p.meta?.rev <= 10).length === 0, '设备 A 启动不得补推旧缓存');

  // 设备 A：编辑 a1 弹窗勾选项目（跳远），保存应递增 rev 并写云端
  await pageA.evaluate(() => RegistrationManager.openAthleteModal('a1'));
  await pageA.waitForSelector('#regAthleteEventsBox input[value="跳远"]');
  let modalCheck = await pageA.evaluate(() => ({
    hasMale: Boolean(document.querySelector('#regAthleteEventsBox input[value="100米"]')),
    noFemale: !document.querySelector('#regAthleteEventsBox input[value="200米"]'),
    teamDisabled: document.querySelector('#regAthleteEventsBox input[value="4×100米接力"]')?.disabled === true,
    checked100: document.querySelector('#regAthleteEventsBox input[value="100米"]')?.checked === true,
    limitText: document.getElementById('regAthleteEventCounter')?.textContent || '',
  }));
  assert(modalCheck.hasMale && modalCheck.noFemale && modalCheck.teamDisabled && modalCheck.checked100,
    `报名弹窗项目来源/性别过滤/团队禁用/回填异常：${JSON.stringify(modalCheck)}`);
  assert(modalCheck.limitText.includes('每人限报 2 项'), '应显示限报说明');
  await pageA.evaluate(() => {
    const cb = document.querySelector('#regAthleteEventsBox input[value="跳远"]');
    cb.click();
    document.getElementById('regAthleteName').value = '张三改名';
    RegistrationManager.submitAthlete({ preventDefault() {} });
  });
  await new Promise(r => setTimeout(r, 800));
  assert(cloud.meets[0].athletes.find(a => a.id === 'a1')?.name === '张三改名', '设备 A 编辑应上云');
  const a1Regs = cloud.meets[0].registrations.filter(r => r.athleteId === 'a1').map(r => r.eventName);
  assert(a1Regs.includes('100米') && a1Regs.includes('跳远'), `设备 A 勾选项目应上云：${a1Regs}`);
  const revAfterEdit = cloudMeta[KEY].rev;
  assert(revAfterEdit > 10, `保存后 rev 应递增：${revAfterEdit}`);

  // 设备 A 删除 a2（用页面按钮走删除逻辑）
  await pageA.evaluate(() => {
    window.confirm = () => true;
    RegistrationManager.deleteAthlete('a2');
  });
  await new Promise(r => setTimeout(r, 800));
  assert(!cloud.meets[0].athletes.some(a => a.id === 'a2'), '设备 A 删除应上云');
  const revAfterDelete = cloudMeta[KEY].rev;
  assert(revAfterDelete > revAfterEdit, '删除后 rev 应递增');

  // 设备 B：预置旧缓存（含已被 A 删除的 a2，rev 较低），打开页面后不得反向覆盖云端
  const staleLocal = clone(seedMeet);
  staleLocal.meta = { rev: 8, updatedAt: new Date(Date.now() - 120000).toISOString(), deviceId: 'dev-B' };
  const staleContainer = { version: 2, currentMeetId: 'm1', meets: [staleLocal], meta: cloudMeta };
  const postsBeforeB = posts.length;
  await boot(pageB, { [KEY]: JSON.stringify(staleContainer) });
  await new Promise(r => setTimeout(r, 1000));
  const localB = await pageB.evaluate(() => Store.read('pe_sports_meet_v1'));
  assert(!localB.meets[0].athletes.some(a => a.id === 'a2'), '设备 B 旧缓存打开后被删除的 a2 不得复活');
  assert(localB.meets[0].athletes.find(a => a.id === 'a1')?.name === '张三改名', '设备 B 应收敛到云端版本');
  assert(cloudMeta[KEY].rev === revAfterDelete, '设备 B 旧缓存不得递增云端 rev');
  assert(!cloud.meets[0].athletes.some(a => a.id === 'a2'), '云端被删除的 a2 不得复活');
  const bPosts = posts.slice(postsBeforeB).filter(p => p.key === KEY);
  assert(bPosts.length === 0 || bPosts.every(p => p.meta?.rev <= revAfterDelete),
    '设备 B 不得推送旧缓存覆盖云端');

  // 设备 B 真正编辑保存：应递增 rev，设备 A 刷新可见
  await pageB.evaluate(() => RegistrationManager.openAthleteModal('a1'));
  await pageB.waitForSelector('#regAthleteName');
  await pageB.evaluate(() => {
    document.getElementById('regAthleteName').value = 'B端改名';
    RegistrationManager.submitAthlete({ preventDefault() {} });
  });
  await new Promise(r => setTimeout(r, 900));
  assert(cloud.meets[0].athletes.find(a => a.id === 'a1')?.name === 'B端改名', '设备 B 真编辑保存应递增推送到云端');
  assert(cloudMeta[KEY].rev > revAfterDelete, '设备 B 真编辑后 rev 应更高');
  await pageA.reload({ waitUntil: 'domcontentloaded' });
  await pageA.waitForFunction(() => {
    const v = Store.read('pe_sports_meet_v1', null);
    return v?.meets?.[0]?.athletes?.find(a => a.id === 'a1')?.name === 'B端改名';
  }, { timeout: 10000 });
  assert(logs.some(l => l.includes('版本仲裁') && l.includes('pe_sports_meet_v1') && l.includes('场赛事')),
    '控制台应打印赛事与报名条数版本仲裁日志');
  assert(!logs.some(l => l.includes('未知存储键') || l.includes('成绩数据格式不正确')),
    '控制台不得出现未知存储键/成绩数据格式错误');

  console.log('✅ 设备 A 编辑/删除上云、设备 B 旧缓存不反推不复活、B 真编辑递增同步、版本日志齐全');
  await browser.close();
})().catch(err => { console.error('❌', err); process.exit(1); });
