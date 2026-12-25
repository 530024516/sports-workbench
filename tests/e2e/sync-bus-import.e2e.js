/* 同步总线 + 导入响应 + 云端空不覆盖本地 E2E */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer'));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const KEY = 'pe_sports_meet_v1';

const clone = v => JSON.parse(JSON.stringify(v));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function assert(condition, message) { if (!condition) throw new Error(message); }

function makeContainer(athletes = []) {
  return {
    version: 2, currentMeetId: 'm1',
    meets: [{
      id: 'm1', name: '2026秋季校运会', startDate: '2026-10-10', endDate: '2026-10-11', location: '操场',
      rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
      events: [{ id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'mixed', group: '径赛' }],
      groups: [{ id: 'g1', name: '一二年级' }],
      units: [{ id: 'u1', name: '一年级1班', groupId: 'g1' }],
      athletes,
      registrations: athletes.map((a, i) => ({ id: `r${i}`, athleteId: a.id, eventName: '100米', genderGroup: 'mixed' })),
      heats: [], referees: {}, schedule: null, results: {}, eventFormats: {}, qrTokens: [], qrRegistrationEnabled: true,
    }],
  };
}

const logs = { a: [], b: [] };
const posts = [];
let gets = 0;

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'], protocolTimeout: 30000 });
  const context = await browser.createBrowserContext();
  const csvPath = path.join(os.tmpdir(), `pe-sync-bus-import-${Date.now()}.csv`);
  fs.writeFileSync(csvPath, '\ufeff单位,班级,姓名,性别,学号\n一年级1班,一年级1班,张三,男,20260101\n一年级1班,一年级1班,李四,女,20260102\n', 'utf8');

  let cloud = { value: makeContainer(), meta: { [KEY]: { rev: 1, updatedAt: new Date().toISOString(), deviceId: 'seed' } } };

  async function attachCloud(page) {
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = req.url();
      if (!url.includes('/api/data')) return req.continue();
      if (process.env.PE_DEBUG) console.log('[MOCK]', req.method(), url, (req.postData?.() || '').slice(0, 120));
      if (req.method() === 'GET') {
        gets += 1;
        return req.respond({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({
            mode: 'supabase', configured: true, partial: false,
            data: cloud.value ? { [KEY]: clone(cloud.value) } : {},
            meta: clone(cloud.meta), errors: [],
          }),
        });
      }
      let body;
      try { body = JSON.parse(req.postData?.() || '{}'); } catch { body = {}; }
      const incomingRev = Number(body.meta?.rev) || 0;
      const cloudRev = Number(cloud.meta[KEY]?.rev) || 0;
      if (incomingRev < cloudRev) {
        return req.respond({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ mode: 'supabase', report: [{ key: KEY, skipped: true, reason: 'stale', cloudRev, incomingRev }] }),
        });
      }
      posts.push({ key: body.key, rev: incomingRev, athletes: body.value?.meets?.[0]?.athletes?.length ?? 0 });
      cloud = { value: clone(body.value), meta: clone(body.meta) };
      return req.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ mode: 'supabase', report: [{ key: body.key, ok: true, rev: incomingRev, updatedAt: body.meta?.updatedAt }] }),
      });
    });
  }

  async function newPage(label) {
    const page = await context.newPage();
    await page.setViewport({ width: 1280, height: 820 });
    page.on('console', msg => logs[label].push(msg.text()));
    await page.evaluateOnNewDocument((key, seed, meta) => {
      localStorage.setItem('isAdmin', 'true');
      localStorage.setItem('pe_admin_password', 'e2e-test-password');
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(seed));
      if (!localStorage.getItem('pe_store_meta_v1')) localStorage.setItem('pe_store_meta_v1', JSON.stringify(meta));
    }, KEY, makeContainer(), cloud.meta);
    await attachCloud(page);
    return page;
  }

  const CHECKS = [];
  const check = (name, ok, detail = '') => {
    CHECKS.push({ name, ok });
    console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  try {
    const A = await newPage('a');
    await A.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
    await A.waitForSelector('#registrationManager [data-action="import-roster"]', { timeout: 15000 });
    await A.waitForFunction(() => Store.isReady === true, { timeout: 5000 });

    // ① 点击导入名单：文件选择框必须在用户点击同步上下文弹出；导入后立刻显示人数
    const chooserPromise = A.waitForFileChooser({ timeout: 5000 });
    await A.click('[data-action="import-roster"]');
    const chooser = await chooserPromise;
    await chooser.accept([csvPath]);
    await A.waitForFunction(() => document.querySelectorAll('#registrationManager .reg-athlete-table tbody tr').length >= 2
      && !document.querySelector('#registrationManager .reg-athlete-table tbody tr.meet-empty-row'), { timeout: 15000 });
    const afterImport = await A.evaluate(() => ({
      rows: document.querySelectorAll('#registrationManager .reg-athlete-table tbody tr').length,
      groups: document.querySelectorAll('#registrationManager .reg-tree-group').length,
      athletes: (Store.read('pe_sports_meet_v1', null)?.meets?.[0]?.athletes || []).length,
      rev: Number(Store._meta['pe_sports_meet_v1']?.rev) || 0,
      toast: document.querySelector('.toast')?.textContent || '',
    }));
    check('导入名单点击有反应并立即显示运动员/组别人数',
      afterImport.rows === 2 && afterImport.athletes === 2 && afterImport.groups >= 1,
      JSON.stringify(afterImport));
    check('导入写入 rev 严格递增，不出现 rev 0', afterImport.rev > 1 && posts.some(p => p.rev > 1 && p.athletes === 2),
      `本地 rev=${afterImport.rev}，云端 POST=${JSON.stringify(posts)}`);
    check('导入后无全屏遮罩、无循环跨页日志',
      !logs.a.some(line => line.includes('正在从云端同步数据'))
      && logs.a.filter(line => line.includes('检测到其它页面更新了')).length <= 2,
      `重复更新日志=${logs.a.filter(line => line.includes('检测到其它页面更新了')).length}`);

    // ② 两标签页同步：A 添加组别，B 通过 BroadcastChannel 看到且不把 A 数据覆盖回 0
    const B = await newPage('b');
    await B.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
    await B.waitForSelector('#registrationManager [data-action="add-group"]', { timeout: 15000 });
    await B.waitForFunction(() => Store.isReady === true, { timeout: 5000 });
    const bInitial = await B.evaluate(() => ({
      rows: document.querySelectorAll('#registrationManager .reg-athlete-table tbody tr').length,
      groups: document.querySelectorAll('#registrationManager .reg-tree-group').length,
    }));
    check('标签页 B 打开即看到 A 导入的 2 名运动员与组别', bInitial.rows === 2 && bInitial.groups >= 1,
      JSON.stringify(bInitial));

    // Puppeteer 的 click 内部等待 rAF 完成 scrollIntoView，后台标签页 rAF 会被节流，先切到前台
    await A.bringToFront();
    await A.click('#registrationManager [data-action="add-group"]');
    await A.waitForSelector('#regGroupName', { timeout: 5000 });
    await A.type('#regGroupName', '三四年级');
    await A.click('#registrationManagerModalRoot button[type="submit"]');
    await B.waitForFunction(() => document.querySelectorAll('#registrationManager .reg-tree-group').length >= 2,
      { polling: 100, timeout: 8000 });
    await sleep(600);
    const state = await A.evaluate(() => ({
      athletes: (Store.read('pe_sports_meet_v1', null)?.meets?.[0]?.athletes || []).length,
      groups: (Store.read('pe_sports_meet_v1', null)?.meets?.[0]?.groups || []).length,
    }));
    check('A 添加组别经总线同步到 B，且 B 未把 A 数据覆盖回 0',
      state.athletes === 2 && state.groups >= 2
      && cloud.value.meets[0].athletes.length === 2 && cloud.value.meets[0].groups.length >= 2,
      `A=${JSON.stringify(state)} 云端=${cloud.value.meets[0].athletes.length}人/${cloud.value.meets[0].groups.length}组`);
    check('两标签页无反复拉取/循环日志',
      logs.a.filter(line => line.includes('检测到其它页面更新了')).length <= 3
      && logs.b.filter(line => line.includes('检测到其它页面更新了')).length <= 3,
      `A=${logs.a.filter(line => line.includes('检测到其它页面更新了')).length} B=${logs.b.filter(line => line.includes('检测到其它页面更新了')).length}`);

    // ③ 云端空 + 本地有导入数据：拒绝云端覆盖，并允许把本地数据反推云端
    cloud = { value: makeContainer(), meta: { [KEY]: { rev: 0, updatedAt: '', deviceId: '' } } };
    const postsBefore = posts.length;
    await A.evaluate(() => Store.sync());
    await sleep(1200);
    const afterEmptyCloud = await A.evaluate(() => ({
      athletes: (Store.read('pe_sports_meet_v1', null)?.meets?.[0]?.athletes || []).length,
      groups: (Store.read('pe_sports_meet_v1', null)?.meets?.[0]?.groups || []).length,
    }));
    check('云端空而本地较新时拒绝覆盖并反推本地',
      afterEmptyCloud.athletes === 2 && afterEmptyCloud.groups >= 2
      && posts.slice(postsBefore).some(p => p.athletes === 2),
      `本地=${JSON.stringify(afterEmptyCloud)} 新增POST=${JSON.stringify(posts.slice(postsBefore))}`);

    // ④ 刷新页面后数据仍在
    await A.reload({ waitUntil: 'domcontentloaded' });
    await A.waitForFunction(() => Store.isReady === true, { timeout: 5000 });
    await A.waitForSelector('#registrationManager .reg-athlete-table tbody tr', { timeout: 10000 });
    const afterReload = await A.evaluate(() => ({
      rows: document.querySelectorAll('#registrationManager .reg-athlete-table tbody tr').length,
      groups: document.querySelectorAll('#registrationManager .reg-tree-group').length,
    }));
    check('刷新后导入的运动员与组别仍在', afterReload.rows === 2 && afterReload.groups >= 2,
      JSON.stringify(afterReload));

    // ⑤ 真实运动会工作区（sports-meet.html + 多个 iframe）：导入可点、无读取刷屏、无循环请求
    const wLogs = [];
    const W = await context.newPage();
    await W.setViewport({ width: 1440, height: 900 });
    await W.evaluateOnNewDocument(() => {
      localStorage.setItem('isAdmin', 'true');
      localStorage.setItem('pe_admin_password', 'e2e-test-password');
    });
    await attachCloud(W);
    W.on('console', msg => wLogs.push(msg.text()));
    globalThis.__wLogs = wLogs;
    await W.goto(`${BASE}/sports-meet.html#meet=m1&tab=registration`, { waitUntil: 'domcontentloaded' });
    const regFrame = await W.waitForFrame(frame => frame.url().includes('registration.html'), { timeout: 15000 });
    await regFrame.waitForSelector('#registrationManager [data-action="import-roster"]', { timeout: 10000 });
    await sleep(600);
    const getsBeforeImport = gets;
    const postsBeforeWorkspace = posts.length;
    const chooserW = W.waitForFileChooser({ timeout: 5000 });
    await regFrame.click('#registrationManager [data-action="import-roster"]');
    await (await chooserW).accept([csvPath]);
    // 等待工作区内导入真正完成（共 4 名运动员：原有 2 + 本次 2）
    await regFrame.waitForFunction(() => document.querySelectorAll('#registrationManager .reg-athlete-table tbody tr').length >= 4,
      { polling: 100, timeout: 10000 });
    const workspaceAfter = await regFrame.evaluate(() => ({
      rows: document.querySelectorAll('#registrationManager .reg-athlete-table tbody tr').length,
      groups: document.querySelectorAll('#registrationManager .reg-tree-group').length,
      toast: document.querySelector('.toast')?.textContent || '',
    }));
    const idleGets = gets;
    const idlePosts = posts.length;
    await sleep(1500);
    const readSpam = wLogs.filter(line => line.includes('读取键：pe_sports_meet_v1')).length;
    const crossLoop = wLogs.filter(line => line.includes('检测到其它页面更新了')).length;
    check('工作区 iframe 内导入可点且立即显示结果，无读取刷屏/循环请求',
      workspaceAfter.rows >= 2 && workspaceAfter.groups >= 2
      && readSpam <= 12 && crossLoop <= 3
      && gets === idleGets && posts.length === idlePosts
      && posts.length > postsBeforeWorkspace && getsBeforeImport < gets,
      `结果=${JSON.stringify(workspaceAfter)} 读取日志=${readSpam} 跨页日志=${crossLoop}`
      + ` 空闲 GET=${gets - idleGets} POST=${posts.length - idlePosts}`);
  } finally {
    await browser.close();
    try { fs.unlinkSync(csvPath); } catch (error) { /* 忽略 */ }
  }

  const failed = CHECKS.filter(item => !item.ok);
  console.log(`\n同步总线与导入 E2E：${CHECKS.length - failed.length}/${CHECKS.length} 通过`);
  if (failed.length) process.exitCode = 1;
})().catch(error => {
  console.error('❌ 同步总线与导入 E2E 失败：', error);
  console.error('--- A 日志尾部 ---\n' + logs.a.slice(-40).join('\n'));
  console.error('--- B 日志尾部 ---\n' + logs.b.slice(-40).join('\n'));
  console.error('--- POST ---\n' + JSON.stringify(posts));
  console.error('--- W 日志尾部 ---\n' + (globalThis.__wLogs || []).slice(-30).join('\n'));
  process.exitCode = 1;
});
