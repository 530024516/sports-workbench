/* 【清空所有报名】真实浏览器验收：危险按钮 + 二次确认 + 强一致上云 + 刷新不复活 */
const path = require('node:path');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer'));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const KEY = 'pe_sports_meet_v1';
function assert(c, m) { if (!c) throw new Error(m); }

const seedContainer = {
  version: 2,
  currentMeetId: 'm1',
  meets: [
    {
      id: 'm1', name: '2026秋季校运会', startDate: '2026-10-10', endDate: '2026-10-11', location: '操场',
      rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
      events: [
        { id: 'e1', name: '100米', displayName: '100米', type: 'track', participation: 'individual', gender: 'mixed' },
        { id: 'e2', name: '跳远', displayName: '跳远', type: 'field', participation: 'individual', gender: 'mixed' },
      ],
      groups: [{ id: 'g1', name: '一二年级' }],
      units: [{ id: 'u1', name: '一年级一班', groupId: 'g1' }],
      referees: { 总裁判: '李老师' },
      qrTokens: [{ token: 'tk-e2e', active: true, kind: 'all' }],
      qrRegistrationEnabled: true,
      athletes: [
        { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '一年级一班', className: '一年级一班' },
        { id: 'a2', name: '李四', gender: 'female', unitId: 'u1', unitName: '一年级一班', className: '一年级一班' },
      ],
      registrations: [
        { id: 'r1', athleteId: 'a1', eventName: '100米', genderGroup: 'male' },
        { id: 'r2', athleteId: 'a2', eventName: '跳远', genderGroup: 'female' },
      ],
      heats: [{ eventName: '100米', round: 1, lanes: ['a1'] }],
      laneCount: 4,
      schedule: { version: 1, settings: {}, entries: [{ eventName: '100米', startAt: '08:00' }] },
      results: { '100米': { entries: [{ athleteId: 'a1', bestValue: '8.2', points: 7 }] } },
      eventFormats: {},
    },
    {
      id: 'm2', name: '2025春季校运会', startDate: '2025-04-10',
      athletes: [{ id: 'b1', name: '王五', className: '六年级一班' }],
      registrations: [{ id: 'rb1', athleteId: 'b1', eventName: '跳远', genderGroup: 'male' }],
      heats: [], schedule: null, results: {}, eventFormats: {},
      events: [{ id: 'e3', name: '跳远', displayName: '跳远', type: 'field', participation: 'individual', gender: 'mixed' }],
      groups: [], units: [], referees: {}, qrTokens: [],
    },
  ],
};

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  const posts = [];
  let cloud = JSON.parse(JSON.stringify(seedContainer));
  let rev = 5;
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
        posts.push(body);
        if (body.key === KEY && !body.clear) {
          cloud = JSON.parse(JSON.stringify(body.value));
          rev = Math.max(rev + 1, Number(body.meta?.rev || 0) + 1);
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
  await page.evaluateOnNewDocument((key, container) => {
    if (!localStorage.getItem('__clear_reg_e2e_seeded')) {
      localStorage.setItem(key, JSON.stringify(container));
      localStorage.setItem('__clear_reg_e2e_seeded', '1');
    }
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'test-admin');
    window.__toasts = [];
    window.showToast = msg => window.__toasts.push(String(msg));
  }, KEY, seedContainer);

  try {
    await page.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof RegistrationManager !== 'undefined'
      && document.querySelector('[data-action="clear-all-registrations"]'));
    await new Promise(r => setTimeout(r, 400));
    const before = await page.evaluate(() => ({
      count: MeetModel.getCurrentMeet().athletes.length,
      other: MeetModel.getMeet('m2').athletes.length,
    }));
    assert(before.count === 2 && before.other === 1, `初始数据应含当前赛事 2 人、另一届 1 人：${JSON.stringify(before)}`);

    // ① 点击危险按钮 → 二次确认弹窗出现，确认按钮默认禁用
    await page.click('[data-action="clear-all-registrations"]');
    await page.waitForSelector('#regClearConfirmInput');
    const modal = await page.evaluate(() => ({
      text: document.querySelector('#registrationManagerModalRoot').textContent,
      disabled: document.querySelector('[data-action="confirm-clear-registrations"]').disabled,
    }));
    assert(modal.text.includes('2026秋季校运会'), '弹窗应显示当前赛事名称');
    assert(modal.text.includes('不可恢复'), '弹窗应有不可恢复提示');
    assert(modal.text.includes('将保留'), '弹窗应说明保留范围');
    assert(modal.disabled === true, '未输入确认词时按钮必须禁用');

    await page.type('#regClearConfirmInput', '随便输入');
    assert(await page.$eval('[data-action="confirm-clear-registrations"]', b => b.disabled), '错误确认词不得启用按钮');
    await page.evaluate(() => {
      const input = document.getElementById('regClearConfirmInput');
      input.value = '清空报名';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert(!(await page.$eval('[data-action="confirm-clear-registrations"]', b => b.disabled)), '正确确认词应启用按钮');

    // ② 点击确认 → 强一致写入，界面与云端同步清空当前赛事报名
    await page.click('[data-action="confirm-clear-registrations"]');
    await page.waitForFunction(() => !document.getElementById('regClearConfirmInput'), { timeout: 8000 });
    await new Promise(r => setTimeout(r, 300));
    const after = await page.evaluate(() => {
      const m = MeetModel.getCurrentMeet();
      const other = MeetModel.getMeet('m2');
      return {
        athletes: m.athletes.length, registrations: m.registrations.length,
        heats: m.heats.length, schedule: m.schedule, results: Object.keys(m.results).length,
        events: m.events.length, groups: m.groups.length, units: m.units.length,
        referees: m.referees.总裁判, qrTokens: m.qrTokens.length, name: m.name,
        rules: m.rules.maxEventsPerPerson,
        otherAthletes: other.athletes.length, otherRegs: other.registrations.length,
        toolbar: document.querySelector('.reg-top-sub')?.textContent || '',
        rows: document.querySelectorAll('.reg-athlete-row').length,
        toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent),
      };
    });
    assert(after.athletes === 0 && after.registrations === 0 && after.heats === 0, `当前赛事报名派生数据未清空：${JSON.stringify(after)}`);
    assert(after.schedule === null && after.results === 0, `日程/成绩未清空：${JSON.stringify(after)}`);
    assert(after.events === 2 && after.groups === 1 && after.units === 1, `项目/组别/单位未保留：${JSON.stringify(after)}`);
    assert(after.referees === '李老师' && after.qrTokens === 1 && after.rules === 2 && after.name === '2026秋季校运会',
      `裁判/二维码/设置未保留：${JSON.stringify(after)}`);
    assert(after.otherAthletes === 1 && after.otherRegs === 1, '另一届赛事报名不得受影响');
    assert(after.toolbar.includes('0 名运动员'), `顶部人数应归零：${after.toolbar}`);
    assert(after.rows === 0, `运动员表格应为空：${after.rows}`);
    assert(after.toasts.some(t => t.includes('已清空')), `应提示清空成功：${after.toasts}`);

    const meetPost = posts.find(p => p.key === KEY && !p.clear);
    assert(meetPost, '必须强一致 POST 完整容器到云端');
    assert(meetPost.value.meets.length === 2, '云端仍是两届赛事容器，未整键清空');
    assert(meetPost.value.meets[0].registrations.length === 0 && meetPost.value.meets[0].events.length === 2,
      '云端当前赛事报名为空且项目仍在');
    assert(!meetPost.clear, '绝不能带整键清空标记');
    assert(Number(meetPost.meta?.rev) > 5, `版本必须递增：${meetPost.meta?.rev}`);

    // ③ 刷新页面：本地备份/旧缓存不得把旧报名复活
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof RegistrationManager !== 'undefined');
    await new Promise(r => setTimeout(r, 500));
    const reloaded = await page.evaluate(() => {
      const m = MeetModel.getCurrentMeet();
      return {
        athletes: m.athletes.length, registrations: m.registrations.length,
        heats: m.heats.length, events: m.events.length, units: m.units.length,
        other: MeetModel.getMeet('m2').athletes.length,
      };
    });
    assert(reloaded.athletes === 0 && reloaded.registrations === 0 && reloaded.heats === 0,
      `刷新后旧报名不得复活：${JSON.stringify(reloaded)}`);
    assert(reloaded.events === 2 && reloaded.units === 1 && reloaded.other === 1,
      `刷新后项目/单位/另一届赛事仍在：${JSON.stringify(reloaded)}`);

    // ④ 总览与编排页面同步反映清空结果
    await page.goto(`${BASE}/sports-meet.html`, { waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 400));
    const overview = await page.evaluate(() => {
      const m = MeetModel.getCurrentMeet();
      const ov = MeetModel.computeOverview(m);
      return {
        athletes: m.athletes.length, events: ov.totals.totalEvents, units: ov.totals.totalUnits,
      };
    });
    assert(overview.athletes === 0 && overview.events === 2 && overview.units === 1,
      `总览应显示 0 报名 / 2 项目 / 1 单位：${JSON.stringify(overview)}`);

    assert(errors.length === 0, `控制台存在报错：${errors.join(' | ')}`);
    console.log('✅ 清空所有报名 E2E 验收通过（二次确认 / 强一致上云 / 保留设置 / 刷新不复活 / 各页同步）');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error('❌ 清空所有报名 E2E 验收失败：', error.message);
  process.exit(1);
});
