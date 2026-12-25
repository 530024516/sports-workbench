/* 【清空所有报名 + 多标签页组别不丢】真实浏览器验收 */
const path = require('node:path');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer'));
const supabase = require(path.resolve(__dirname, '../../lib/supabase.js'));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const KEY = 'pe_sports_meet_v1';
const WAIT = { polling: 100, timeout: 10000 };
function assert(c, m) { if (!c) throw new Error(m); }

function makeContainer() {
  return {
    version: 2,
    currentMeetId: 'm1',
    meets: [{
      id: 'm1', name: '2026秋季校运会', startDate: '2026-10-10', endDate: '2026-10-11', location: '操场',
      rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3 },
      events: [
        { id: 'e1', name: '100米', displayName: '100米', type: 'track', participation: 'individual', gender: 'mixed' },
        { id: 'e2', name: '跳远', displayName: '跳远', type: 'field', participation: 'individual', gender: 'mixed' },
      ],
      groups: [], units: [], referees: { 总裁判: '李老师' },
      qrTokens: [{ token: 'tk-ct', active: true, kind: 'all' }], qrRegistrationEnabled: true,
      athletes: [{ id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '一年级一班', className: '一年级一班' }],
      registrations: [{ id: 'r1', athleteId: 'a1', eventName: '100米', genderGroup: 'male' }],
      heats: [{ eventName: '100米', round: 1, lanes: ['a1'] }], laneCount: 4,
      schedule: { version: 1, settings: {}, entries: [{ eventName: '100米', startAt: '08:00' }] },
      results: { '100米': { entries: [{ athleteId: 'a1', bestValue: '8.2', points: 7 }] } },
      eventFormats: {},
    }],
  };
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'], protocolTimeout: 60000 });
  const errors = [];
  let cloud = makeContainer();
  let rev = 5;
  const clearPosts = [];

  const setupPage = async page => {
    page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
    page.on('console', m => {
      if (m.type() === 'error') errors.push('CONSOLE ' + m.text());
    });
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (req.url().includes('/api/data')) {
        const method = req.method().toUpperCase();
        if (method === 'GET') {
          return req.respond({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({
              mode: 'supabase', configured: true,
              meta: { [KEY]: { rev, updatedAt: new Date().toISOString(), deviceId: 'dev-e2e' } },
              data: { [KEY]: cloud },
            }),
          });
        }
        if (method === 'POST') {
          const body = JSON.parse(req.postData() || '{}');
          const cloudMetaRow = { rev, updatedAt: new Date().toISOString(), deviceId: 'dev-e2e' };
          const verdict = supabase.versionStale(cloudMetaRow, body.meta, cloud, body.value);
          if (verdict.stale) {
            return req.respond({
              status: 200, contentType: 'application/json',
              body: JSON.stringify({
                mode: 'supabase', ok: true,
                report: [{
                  key: body.key, skipped: true, reason: verdict.reason,
                  cloudRev: verdict.cloud.rev, incomingRev: verdict.incoming.rev,
                  cloudMeta: cloudMetaRow,
                }],
              }),
            });
          }
          if (body.key === KEY && !body.clear) {
            cloud = JSON.parse(JSON.stringify(body.value));
            rev = Number(body.meta?.rev) || rev + 1;
            if (!cloud.meets[0].registrations.length) clearPosts.push(body);
          }
          return req.respond({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({
              mode: 'supabase', ok: true,
              report: [{ key: body.key, rev, updatedAt: new Date().toISOString() }],
            }),
          });
        }
      }
      req.continue();
    });
    await page.evaluateOnNewDocument(key => {
      localStorage.setItem('isAdmin', 'true');
      localStorage.setItem('pe_admin_password', 'test-admin');
    }, KEY);
  };

  // 同一 context 两个标签页共享 localStorage 与 storage 事件
  const context = browser.defaultBrowserContext();
  const pageA = await context.newPage();
  await setupPage(pageA);
  const pageB = await context.newPage();
  await setupPage(pageB);
  await pageA.bringToFront();
  await pageA.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
  await pageA.evaluate((key, container) => {
    localStorage.setItem(key, JSON.stringify(container));
  }, KEY, cloud);
  await pageA.reload({ waitUntil: 'domcontentloaded' });
  await pageA.waitForFunction(() => typeof RegistrationManager !== 'undefined', WAIT);
  await new Promise(r => setTimeout(r, 400));

  const addGroup = async (page, name) => {
    await page.bringToFront();
    await page.evaluate(() => document.querySelector('[data-action="add-group"]')?.click());
    await page.waitForSelector('#regGroupName');
    await page.type('#regGroupName', name);
    await page.evaluate(() => document.querySelector('[data-action="group-form"] button[type="submit"]')?.click());
    await page.waitForFunction(() => !document.getElementById('regGroupName'), WAIT);
    await new Promise(r => setTimeout(r, 250));
  };
  const groupNames = page => page.evaluate(() => MeetModel.getCurrentMeet().groups.map(g => g.name));

  try {
    // ① 添加组别「一二年级」，刷新后仍在
    await addGroup(pageA, '一二年级');
    assert((await groupNames(pageA)).includes('一二年级'), '添加后应看到一二年级');
    await pageA.reload({ waitUntil: 'domcontentloaded' });
    await pageA.waitForFunction(() => typeof RegistrationManager !== 'undefined', WAIT);
    await new Promise(r => setTimeout(r, 400));
    assert((await groupNames(pageA)).includes('一二年级'), '刷新后组别必须仍在');

    // ② B 打开后看到 A 的组别
    await pageB.bringToFront();
    await pageB.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
    await pageB.waitForFunction(() => typeof RegistrationManager !== 'undefined', WAIT);
    await new Promise(r => setTimeout(r, 400));
    assert((await groupNames(pageB)).includes('一二年级'), 'B 应看到 A 刚加的组别');

    // ③ 模拟 B 是旧页面（握着未确认锁、停留在加组别前的旧快照）
    await pageB.evaluate(key => {
      const stale = JSON.parse(localStorage.getItem(key));
      stale.meets[0].groups = [{ id: 'g1', name: '一二年级' }];
      Store.cache.set(key, stale);
      Store._markUnconfirmed(key, stale, { critical: true });
    }, KEY);
    await addGroup(pageA, '三四年级');
    assert((await groupNames(pageA)).includes('三四年级'), 'A 添加三四年级应成功');
    // B 用旧快照回写 groups → 必须被写入前仲裁拒绝，改用最新数据（不能覆盖 A 的新组别）
    await pageB.bringToFront();
    const patchRes = await pageB.evaluate(key => {
      const stale = JSON.parse(localStorage.getItem(key));
      stale.meets[0].groups = [{ id: 'g1', name: '一二年级' }];
      const res = MeetModel.patchCurrent({ groups: stale.meets[0].groups });
      return res?.meets?.[0]?.groups?.map(g => g.name);
    }, KEY);
    assert(patchRes.includes('三四年级'), `B 旧快照写入应被仲裁改用最新数据：${patchRes}`);
    await new Promise(r => setTimeout(r, 1000));
    const bGroups = await groupNames(pageB);
    assert(bGroups.includes('一二年级') && bGroups.includes('三四年级'),
      `B 旧页面不得覆盖 A 新加的组别：${bGroups}`);
    assert(cloud.meets[0].groups.length === 2,
      `云端组别必须保持 2 个：${cloud.meets[0].groups.map(g => g.name)}`);
    await pageB.evaluate(key => Store._clearUnconfirmed(key), KEY);
    await pageB.reload({ waitUntil: 'domcontentloaded' });
    await pageB.waitForFunction(() => typeof RegistrationManager !== 'undefined', WAIT);
    await new Promise(r => setTimeout(r, 400));
    assert((await groupNames(pageB)).length === 2, 'B 刷新后应看到两个组别');

    // ④ 点击【清空所有报名】：清报名派生数据，保留组别/单位/项目/裁判/设置
    await pageA.bringToFront();
    await pageA.evaluate(() => document.querySelector('[data-action="clear-all-registrations"]')?.click());
    await pageA.waitForSelector('#regClearConfirmInput');
    await pageA.type('#regClearConfirmInput', '清空报名');
    await pageA.evaluate(() => document.querySelector('[data-action="confirm-clear-registrations"]')?.click());
    await pageA.waitForFunction(() => !document.getElementById('regClearConfirmInput'), WAIT);
    await new Promise(r => setTimeout(r, 300));
    const after = await pageA.evaluate(() => {
      const m = MeetModel.getCurrentMeet();
      return {
        athletes: m.athletes.length, regs: m.registrations.length, heats: m.heats.length,
        schedule: m.schedule, results: Object.keys(m.results).length,
        events: m.events.length, groups: m.groups.map(g => g.name),
        units: m.units.length, referees: m.referees.总裁判,
        qrTokens: m.qrTokens.length, rules: m.rules.maxEventsPerPerson,
        treeText: document.querySelector('.reg-tree-panel')?.textContent || '',
      };
    });
    assert(after.athletes === 0 && after.regs === 0 && after.heats === 0
      && after.schedule === null && after.results === 0, `报名派生数据未清空：${JSON.stringify(after)}`);
    assert(after.groups.includes('一二年级') && after.groups.includes('三四年级'),
      `清空报名后组别必须全部保留：${after.groups}`);
    assert(after.events === 2 && after.units === 1 && after.referees === '李老师'
      && after.qrTokens === 1 && after.rules === 2, `项目/单位/裁判/设置未保留：${JSON.stringify(after)}`);
    assert(after.treeText.includes('一二年级') && after.treeText.includes('三四年级'), '左侧组别树不得消失');

    // 刷新 A、B 后组别与空报名都稳定
    for (const page of [pageA, pageB]) {
      await page.bringToFront();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => typeof RegistrationManager !== 'undefined', WAIT);
      await new Promise(r => setTimeout(r, 400));
      const state = await page.evaluate(() => {
        const m = MeetModel.getCurrentMeet();
        return { regs: m.registrations.length, groups: m.groups.map(g => g.name) };
      });
      assert(state.regs === 0 && state.groups.length === 2,
        `刷新后旧报名不得复活、组别不得丢失：${JSON.stringify(state)}`);
    }
    assert(clearPosts.length === 1, `只有明确点清空报名时才把报名写成 0 条：${clearPosts.length} 次`);
    assert(errors.length === 0, `控制台存在报错：${errors.join(' | ')}`);
    console.log('✅ 多标签页组别不丢 + 清空报名 E2E 验收通过');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error('❌ 多标签页组别不丢 + 清空报名 E2E 验收失败：', error.message);
  process.exit(1);
});
