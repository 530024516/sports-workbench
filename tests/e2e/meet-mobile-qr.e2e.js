/* 扫码报名全链路 E2E：管理员生成二维码 / 手机端提交 / 校验拦截 / 截止与失效 / 跨端同步 */
const path = require('node:path');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer'));
const db = require(path.resolve(__dirname, '../../lib/supabase.js'));
const rules = require(path.resolve(__dirname, '../../lib/meet-mobile-rules.js'));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const KEY = rules.KEY;
function assert(c, m) { if (!c) throw new Error(m); }
const clone = v => JSON.parse(JSON.stringify(v));

const seedMeet = {
  id: 'm1', name: '2026秋季校运会', startDate: '2026-10-10', endDate: '2026-10-11', location: '操场',
  rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
  events: [
    { id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'both', group: '径赛' },
    { id: 'e2', name: '200米', type: 'track', participation: 'individual', gender: 'female', group: '径赛' },
    { id: 'e3', name: '跳远', type: 'field', participation: 'individual', gender: 'both', group: '田赛' },
    { id: 'e4', name: '垒球掷远', type: 'field', participation: 'individual', gender: 'both', group: '田赛' },
    { id: 'e5', name: '4×100米接力', type: 'track', participation: 'team', gender: 'both', group: '径赛' },
  ],
  groups: [{ id: 'g1', name: '一二年级' }],
  units: [{ id: 'u1', name: '一年级一班', groupId: 'g1' }, { id: 'u2', name: '一年级二班', groupId: 'g1' }],
  athletes: [
    { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '一年级一班', className: '一年级一班' },
    { id: 'a2', name: '李四', gender: 'female', unitId: 'u1', unitName: '一年级一班', className: '一年级一班' },
    { id: 'a3', name: '王五', gender: 'male', unitId: 'u1', unitName: '一年级一班', className: '一年级一班' },
  ],
  registrations: [
    { id: 'r1', athleteId: 'a1', eventName: '垒球掷远', projectId: 'e4', genderGroup: 'male' },
    { id: 'r2', athleteId: 'a2', eventName: '垒球掷远', projectId: 'e4', genderGroup: 'female' },
    { id: 'r3', athleteId: 'a3', eventName: '垒球掷远', projectId: 'e4', genderGroup: 'male' },
  ],
  heats: [], referees: {}, schedule: null, results: {}, eventFormats: {},
  qrTokens: [], qrRegistrationEnabled: true,
};
const otherMeet = { ...clone(seedMeet), id: 'm2', name: '2026春季校运会', qrTokens: [], registrations: [] };
let cloud = { version: 2, currentMeetId: 'm1', meets: [clone(seedMeet), clone(otherMeet)] };
let cloudMeta = { [KEY]: { rev: 10, updatedAt: new Date(Date.now() - 60000).toISOString(), deviceId: 'admin-A' } };

function attachMock(page, errors) {
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
  page.on('console', m => {
    if (m.type() === 'error') errors.push('CONSOLE ' + m.text());
    if (/未知存储键|成绩数据格式不正确/.test(m.text())) errors.push('SYNC ' + m.text());
  });
  return page.setRequestInterception(true).then(() => {
    page.on('request', req => {
      const url = req.url();
      if (!url.includes('/api/')) return req.continue();
      if (url.includes('/api/data') && req.method() === 'GET') {
        return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({
          mode: 'supabase', configured: true, partial: false, data: cloud ? { [KEY]: cloud } : {},
          meta: clone(cloudMeta), errors: [],
        }) });
      }
      let body = {};
      try { body = JSON.parse(req.postData() || '{}'); } catch { /* ignore */ }
      if (url.includes('/api/meet-mobile/submit') && req.method() === 'POST') {
        const meet = cloud.meets.find(m => String(m.id) === String(body.meetId));
        const verdict = rules.validateSubmission(meet, body);
        if (!verdict.ok) return req.respond({ status: 400, contentType: 'application/json', body: JSON.stringify(verdict) });
        const nextMeet = rules.applySubmission(meet, verdict);
        const nextContainer = { ...cloud, meets: cloud.meets.map(m => String(m.id) === String(body.meetId) ? nextMeet : m) };
        const meta = { ...cloudMeta[KEY], rev: cloudMeta[KEY].rev + 1, updatedAt: new Date().toISOString(), deviceId: 'mobile-qr' };
        cloud = nextContainer;
        cloudMeta[KEY] = meta;
        return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({
          ok: true, mode: 'supabase', container: cloud, meta,
          athlete: verdict.athlete, registrations: verdict.registrations,
        }) });
      }
      if (url.includes('/api/data') && req.method() === 'POST') {
        if (body.key !== KEY) return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, report: [{ key: body.key, status: 'ok', rev: 1 }] }) });
        const verdict = db.versionStale(cloudMeta[KEY], body.meta, cloud, body.value);
        if (verdict.stale) return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({
          ok: true, report: [{ key: KEY, status: 'ok', skipped: true, reason: verdict.reason }],
        }) });
        cloud = clone(body.value);
        cloudMeta[KEY] = { ...body.meta, rev: cloudMeta[KEY].rev + 1 };
        return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({
          ok: true, report: [{ key: KEY, status: 'ok', rev: cloudMeta[KEY].rev }],
        }) });
      }
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ mode: 'supabase', configured: true, data: {} }) });
    });
  });
}

async function boot(page, url) {
  await page.evaluateOnNewDocument((key, data, meta) => {
    if (localStorage.getItem('__qr_e2e_seeded')) return;
    localStorage.setItem('__qr_e2e_seeded', '1');
    localStorage.setItem('pe_store_meta_v1', JSON.stringify(meta));
    localStorage.setItem(key, JSON.stringify(data));
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'test-admin');
  }, KEY, { version: 2, currentMeetId: 'm1', meets: [clone(seedMeet)] }, clone(cloudMeta));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof Store !== 'undefined' && Store.isReady === true, { timeout: 15000 });
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const ctxAdmin = await browser.createBrowserContext();
  const ctxMobile = await browser.createBrowserContext();
  const admin = await ctxAdmin.newPage();
  const mobile = await ctxMobile.newPage();
  await mobile.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const errors = [];
  await attachMock(admin, errors);
  await attachMock(mobile, errors);
  await boot(admin, `${BASE}/registration.html?embed=1&meet=m1`);
  await admin.waitForFunction(() => typeof QrRegistration !== 'undefined');

  // ① 管理员按单位生成二维码，token 上云，PNG 本地生成
  const generated = await admin.evaluate(async () => {
    QrRegistration.openPanel();
    QrRegistration.getState().mode = 'unit';
    QrRegistration.getState().selectedUnits.add('u1');
    QrRegistration.renderPanel();
    const items = QrRegistration.generateCodes(false);
    await new Promise(r => setTimeout(r, 120));
    return {
      url: items[0].url, label: items[0].label, png: items[0].png, token: items[0].token,
      httpsSample: QrRegistration.buildMobileUrl('m1', items[0].token, { unitId: 'u1' }, 'https://yingzblog.eu.org/'),
      notice: QrRegistration.originNotice(),
    };
  });
  assert(/^https?:\/\/[^\s]+\/meet-mobile\.html\?/.test(generated.url) && !generated.url.startsWith('/'),
    `二维码必须是完整绝对 URL：${generated.url}`);
  assert(generated.url.includes('meet=m1') && generated.url.includes('unit=u1') && generated.url.includes('token='), `二维码 URL 异常：${generated.url}`);
  assert(/\s/.test(generated.url) === false, '二维码 URL 不得含空格或换行');
  assert(generated.httpsSample === `https://www.yingzblog.eu.org/meet-mobile.html?meet=m1&token=${generated.token}&unit=u1`,
    `线上域名二维码链接异常：${generated.httpsSample}`);
  assert(generated.notice.includes('localhost') && generated.notice.includes('线上域名'), `本地环境应有明确提示：${generated.notice}`);
  assert(generated.png.startsWith('data:image/png'), '二维码 PNG 应在本地生成');
  const printSheet = await admin.evaluate(() => {
    QrRegistration.printQrSheet();
    const html = document.getElementById('qrPrintFrame')?.contentDocument?.body?.innerHTML || '';
    return {
      hasUnit: html.includes('一年级一班'), hasPng: html.includes('data:image/png'),
      hasMeet: html.includes('2026秋季校运会'),
      hasUrl: html.replace(/&amp;/g, '&').includes(QrRegistration.getState().items[0].url),
    };
  });
  assert(printSheet.hasUnit && printSheet.hasPng && printSheet.hasMeet && printSheet.hasUrl,
    `批量打印页应含单位名称、二维码 PNG 与完整链接：${JSON.stringify(printSheet)}`);
  assert(cloud.meets[0].qrTokens.some(t => t.token === generated.token && t.active && t.unitId === 'u1'), 'token 应存入当前赛事并同步云端');
  assert(cloudMeta[KEY].rev > 10, '生成 token 应递增版本');

  // ② 手机扫码：自动带出班级，勾选 2 个个人项目并保存；电脑端立即可见
  await boot(mobile, generated.url);
  await mobile.waitForSelector('#mmSubmit', { timeout: 8000 })
    .catch(async () => { const err = await mobile.evaluate(() => document.querySelector('.mm-error-screen')?.textContent || ''); throw new Error(`移动端启动异常：${err}`); });
  const form0 = await mobile.evaluate(() => ({
    unit: document.getElementById('mmUnit').value,
    readonly: document.getElementById('mmUnit').readOnly,
    eventNames: [...document.querySelectorAll('#mmEvents input[data-event]')].map(i => i.value),
    fullDisabled: [...document.querySelectorAll('#mmEvents input[data-event]')].find(i => i.getAttribute('data-event') === '垒球掷远')?.disabled,
    fullText: [...document.querySelectorAll('.mm-event-quota')].some(el => el.textContent.includes('已满')),
    teamBadge: document.body.textContent.includes('仅单位报名'),
  }));
  assert(form0.unit === '一年级一班' && form0.readonly, `分单位码应自动带出且只读：${JSON.stringify(form0)}`);
  assert(form0.fullDisabled && form0.fullText, `满员项目应禁用并显示已满：${JSON.stringify(form0)}`);
  assert(form0.teamBadge, '接力应标注仅单位报名');

  await mobile.evaluate(() => {
    document.getElementById('mmName').value = '王芳';
    document.getElementById('mmGender').value = 'female';
    const pick = name => {
      const el = [...document.querySelectorAll('#mmEvents input[data-event]')].find(i => i.getAttribute('data-event') === name);
      el.checked = true;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    pick('200米');
    pick('跳远');
  });
  const submitted = await mobile.evaluate(async () => {
    document.getElementById('mmSubmit').click();
    await new Promise(r => setTimeout(r, 350));
    return {
      success: document.body.textContent.includes('报名成功'),
      summary: document.querySelector('.mm-summary')?.textContent || '',
    };
  });
  assert(submitted.success && submitted.summary.includes('王芳') && submitted.summary.includes('200米') && submitted.summary.includes('跳远'),
    `移动端报名成功摘要异常：${submitted.summary}`);
  const wangfang = cloud.meets[0].athletes.find(a => a.name === '王芳');
  assert(wangfang && wangfang.gender === 'female', '手机端新增运动员应写入云端当前赛事');
  const wfRegs = cloud.meets[0].registrations.filter(r => r.athleteId === wangfang.id);
  assert(wfRegs.length === 2 && wfRegs.some(r => r.eventName === '200米') && wfRegs.some(r => r.eventName === '跳远'),
    `手机报名项目应写入云端：${wfRegs.map(r => r.eventName)}`);

  // 电脑端收到 store:sync 后报名管理立即出现该运动员
  const adminSees = await admin.evaluate(async () => {
    await Store.sync();
    return (MeetModel.readCurrent().athletes || []).some(a => a.name === '王芳');
  });
  assert(adminSees, '电脑端应通过同步出现手机报名的运动员');

  // ③ 勾选第 3 个个人项目拦截并提示具体项目
  await mobile.evaluate(() => { document.getElementById('mmAddNext').click(); });
  const third = await mobile.evaluate(() => {
    document.getElementById('mmName').value = '赵敏';
    document.getElementById('mmGender').value = 'female';
    const pick = name => {
      const el = [...document.querySelectorAll('#mmEvents input[data-event]')].find(i => i.getAttribute('data-event') === name);
      el.checked = true;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    pick('100米');
    pick('200米');
    const thirdEl = [...document.querySelectorAll('#mmEvents input[data-event]')].find(i => i.getAttribute('data-event') === '跳远');
    thirdEl.checked = true;
    thirdEl.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      checked: thirdEl?.checked,
      disabled: thirdEl?.disabled,
      error: document.getElementById('mmError')?.textContent || '',
      selected: [...window.MeetMobile.state.selected],
      gender: document.getElementById('mmGender').value,
      rules: window.MeetMobile.state.meet?.rules,
      verdict: window.MeetMobileRules.validateSubmission(window.MeetMobile.state.meet, {
        meetId: 'm1', token: window.MeetMobile.state.token?.token, unitId: 'u1',
        athlete: { name: '赵敏', gender: 'female' }, eventNames: ['100米', '200米', '跳远'],
      }),
    };
  });
  assert(third.checked === false && third.error.includes('限报 2 项') && third.error.includes('100米'),
    `第 3 个个人项目应拦截并提示具体项目：${JSON.stringify(third)}`);

  // ④ 关闭扫码报名开关后扫码页不能提交
  await admin.evaluate(() => QrRegistration.setEnabled(false));
  await new Promise(r => setTimeout(r, 250));
  await mobile.goto(generated.url, { waitUntil: 'domcontentloaded' });
  await new Promise(r => setTimeout(r, 300));
  const closed = await mobile.evaluate(() => ({
    title: document.querySelector('.mm-error-screen h1')?.textContent || '',
    hasSubmit: Boolean(document.getElementById('mmSubmit')),
  }));
  assert(closed.title === '报名已截止' && !closed.hasSubmit, `关闭开关后应提示截止：${JSON.stringify(closed)}`);

  // ⑤ 重新生成使旧 token 失效；另一赛事二维码不能写入当前赛事
  await admin.evaluate(() => QrRegistration.setEnabled(true));
  await admin.evaluate(() => QrRegistration.generateCodes(true));
  await new Promise(r => setTimeout(r, 250));
  await mobile.goto(generated.url, { waitUntil: 'domcontentloaded' });
  await new Promise(r => setTimeout(r, 300));
  const revoked = await mobile.evaluate(() => document.querySelector('.mm-error-screen h1')?.textContent || '');
  assert(revoked === '二维码已失效', `旧 token 应失效：${revoked}`);
  const newToken = cloud.meets[0].qrTokens.find(t => t.active && t.unitId === 'u1').token;
  await mobile.goto(`${BASE}/meet-mobile.html?meet=m2&unit=u1&token=${newToken}`, { waitUntil: 'domcontentloaded' });
  await mobile.waitForSelector('.mm-error-screen', { timeout: 8000 });
  const crossMeet = await mobile.evaluate(() => document.querySelector('.mm-error-screen h1')?.textContent || '');
  assert(crossMeet.includes('赛事'), `另一赛事二维码应提示不匹配：${crossMeet}`);

  // ⑥ 手机端单列无横向溢出，按钮≥44px、字号≥16px
  await mobile.goto(generated.url.replace(generated.token, newToken), { waitUntil: 'domcontentloaded' });
  await mobile.waitForSelector('#mmSubmit');
  const layout = await mobile.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    btnH: Math.round(document.getElementById('mmSubmit').getBoundingClientRect().height),
    inputFont: parseFloat(getComputedStyle(document.getElementById('mmName')).fontSize),
  }));
  assert(layout.overflow <= 1, `手机端横向溢出：${layout.overflow}px`);
  assert(layout.btnH >= 44 && layout.inputFont >= 16, `移动端按钮/字号不达标：${JSON.stringify(layout)}`);
  assert(errors.length === 0, `控制台报错：${errors.join('\n')}`);

  console.log('✅ 扫码报名全链路：按单位生成 / 手机提交同步 / 限报与满员拦截 / 截止与失效 / 跨赛事拒绝 / 移动端适配');
  await browser.close();
})().catch(err => { console.error('❌', err); process.exit(1); });
