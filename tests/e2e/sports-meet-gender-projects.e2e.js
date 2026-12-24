/* P1–P4 真实浏览器验收：女子组导入编排 / 已删除项目取消 / 人数一致 / 项目属性联动 */
const path = require('node:path');
const puppeteer = require(path.resolve(__dirname, '../../node_modules/puppeteer'));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const KEY = 'pe_sports_meet_v1';
function assert(c, m) { if (!c) throw new Error(m); }

const seedMeet = {
  id: 'm1', name: '2026秋季校运会', startDate: '2026-10-10', endDate: '2026-10-11', location: '操场',
  rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 3, maxTeamsPerEvent: 1 },
  events: [
    { id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'both', group: '径赛' },
    { id: 'e2', name: '200米', type: 'track', participation: 'individual', gender: 'both', group: '径赛' },
    { id: 'e3', name: '跳远', type: 'field', participation: 'individual', gender: 'both', group: '田赛' },
    { id: 'e4', name: '4×100米接力', type: 'track', participation: 'team', gender: 'both', group: '径赛' },
  ],
  groups: [{ id: 'g1', name: '一二年级' }],
  units: [{ id: 'u1', name: '一年级一班', groupId: 'g1' }],
  athletes: [
    { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', grade: 1 },
    { id: 'a2', name: '李四', gender: 'female', unitId: 'u1', unitName: '一年级一班', className: '一年级一班', grade: 1 },
  ],
  registrations: [
    { id: 'r1', athleteId: 'a1', eventName: '100米', eventType: 'track', genderGroup: '男子组' },
    { id: 'r2', athleteId: 'a2', eventName: '100米', eventType: 'track', genderGroup: '女子组' },
    { id: 'r3', athleteId: 'a2', eventName: '200米', eventType: 'track', genderGroup: '女子组' },
  ],
  heats: [], referees: {}, schedule: null, results: {}, eventFormats: {},
};

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
  page.on('console', m => {
    if (m.type() === 'error') errors.push('CONSOLE ' + m.text());
    if (/未知存储键|成绩数据格式不正确/.test(m.text())) errors.push('SYNC ' + m.text());
  });
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url().includes('/api/data')) {
      return req.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ mode: 'local', configured: false, data: null }) });
    }
    req.continue();
  });
  await page.evaluateOnNewDocument((key, meet) => {
    if (!localStorage.getItem('__e2e_seeded')) {
      localStorage.setItem(key, JSON.stringify({ version: 2, currentMeetId: meet.id, meets: [meet] }));
      localStorage.setItem('__e2e_seeded', '1');
    }
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'test-admin');
    window.__toasts = [];
    window.showToast = msg => window.__toasts.push(String(msg));
  }, KEY, seedMeet);

  // ① 导入含「女子组」的报名表 → 编排与排表女运动员只出现在女子项目
  await page.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof RegistrationManager !== 'undefined');
  const importResult = await page.evaluate(() => {
    const rows = [
      ['单位', '班级', '姓名', '性别', '学号', '100米', '跳远'],
      ['一年级一班', '一年级一班', '王芳', '女子组', '20260103', '1', '1'],
      ['一年级一班', '一年级一班', '赵强', '男子组', '20260104', '1', ''],
    ];
    const report = RegistrationManager.parseRegistrationSheet(rows);
    MeetModel.patchCurrent({
      groups: report.groups, units: report.units,
      athletes: report.athletes, registrations: report.registrations,
    });
    const data = MeetModel.readCurrent();
    return {
      errors: report.errors,
      genderGroups: data.registrations.map(r => r.genderGroup),
      athleteNames: data.athletes.map(a => a.name),
      storedNames: (Store.read('pe_sports_meet_v1')?.meets?.[0]?.athletes || []).map(a => a.name),
    };
  });
  assert(importResult.errors.length === 0, `导入报错：${importResult.errors}`);
  assert(importResult.genderGroups.every(g => ['male', 'female', 'mixed'].includes(g)), `性别字段未统一：${importResult.genderGroups}`);
  assert(importResult.athleteNames.includes('王芳'), `导入运动员应包含王芳：${importResult.athleteNames} / stored=${importResult.storedNames}`);

  await page.goto(`${BASE}/schedule.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof MeetArrangeEngine !== 'undefined');
  const arrangeResult = await page.evaluate(() => {
    const data = MeetModel.readCurrent();
    const arranged = MeetArrangeEngine.buildArrangement({
      athletes: data.athletes, registrations: data.registrations, events: data.events,
    }, {});
    const femaleEntries = arranged.entries.filter(e => MeetArrangeEngine.normalizeGenderGroup(e.genderGroup) === 'female');
    const maleEntries = arranged.entries.filter(e => MeetArrangeEngine.normalizeGenderGroup(e.genderGroup) === 'male');
    const wangfang = data.athletes.find(a => a.name === '王芳')?.id || '';
    const zhaoqiang = data.athletes.find(a => a.name === '赵强')?.id || '';
    return {
      athletes: data.athletes.map(a => a.name),
      femaleHasWangfang: femaleEntries.some(e => (e.participantIds || []).includes(wangfang)),
      maleHasWangfang: maleEntries.some(e => (e.participantIds || []).includes(wangfang)),
      maleHasZhaoqiang: maleEntries.some(e => (e.participantIds || []).includes(zhaoqiang)),
      femaleHasZhaoqiang: femaleEntries.some(e => (e.participantIds || []).includes(zhaoqiang)),
    };
  });
  assert(arrangeResult.femaleHasWangfang && !arrangeResult.maleHasWangfang, `导入女子组女运动员不得进入男子项目：${arrangeResult.athletes} / ${JSON.stringify(arrangeResult)}`);
  assert(arrangeResult.maleHasZhaoqiang && !arrangeResult.femaleHasZhaoqiang, '导入男子组男运动员不得进入女子项目');
  await page.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof RegistrationManager !== 'undefined');

  // ② 编辑有已删除项目旧报名的运动员：可见可取消，超限提示具体项目
  const p2 = await page.evaluate(() => {
    const data = MeetModel.readCurrent();
    data.registrations.push({ id: 'r-old', athleteId: 'a1', eventName: '已删除的旧项目', projectName: '已删除的旧项目' });
    MeetModel.writeCurrent(data);
    RegistrationManager.openAthleteModal('a1');
    const html = document.getElementById('regAthleteEventsBox').innerHTML;
    return {
      hasDeletedLabel: html.includes('已删除项目') && /value="已删除的旧项目"[^>]*checked/.test(html),
      hasCheckbox: html.includes('data-action="athlete-event-toggle"'),
    };
  });
  assert(p2.hasDeletedLabel && p2.hasCheckbox, '已删除项目须显示为「已删除项目」且可取消勾选');
  const p2Save = await page.evaluate(() => {
    const fill = () => {
      document.getElementById('regAthleteName').value = '张三';
      document.getElementById('regAthleteUnit').value = 'u1';
      document.getElementById('regAthleteClass').value = '一年级一班';
      document.getElementById('regAthleteNo').value = '20260101';
      document.getElementById('regAthleteBib').value = '101';
      document.getElementById('regAthleteGroup').value = 'g1';
    };
    fill();
    RegistrationManager.submitAthlete({ preventDefault() {} });
    const kept = Store.read('pe_sports_meet_v1').meets[0].registrations.filter(r => r.athleteId === 'a1');
    // 再取消旧项目 + 尝试勾第 3 个有效项目
    RegistrationManager.openAthleteModal('a1');
    const cb = [...document.querySelectorAll('#regAthleteEventsBox input[type="checkbox"]')]
      .find(el => el.value === '已删除的旧项目');
    cb.checked = false;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
    fill();
    RegistrationManager.submitAthlete({ preventDefault() {} });
    const afterCancel = Store.read('pe_sports_meet_v1').meets[0].registrations.filter(r => r.athleteId === 'a1');
    RegistrationManager.openAthleteModal('a1');
    const pick = name => [...document.querySelectorAll('#regAthleteEventsBox input[type="checkbox"]')]
      .find(el => el.value === name && !el.disabled);
    const second = pick('跳远');
    second.checked = true;
    second.dispatchEvent(new Event('change', { bubbles: true }));
    const third = pick('200米');
    third.checked = true;
    third.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      kept: kept.map(r => r.eventName),
      afterCancel: afterCancel.map(r => r.eventName),
      thirdChecked: third.checked,
      toast: document.querySelector('.toast')?.textContent || '',
    };
  });
  assert(p2Save.kept.includes('已删除的旧项目'), '不取消旧项目时保存应保留');
  assert(!p2Save.afterCancel.includes('已删除的旧项目'), '取消旧项目后保存应移除');
  assert(p2Save.thirdChecked === false, '超过限报第 3 个有效项目应被拦截');
  assert(p2Save.toast.includes('限报 2 项') && p2Save.toast.includes('100米') && p2Save.toast.includes('跳远'),
    `超限应提示具体项目：${p2Save.toast}`);

  // ③ 项目设置 / 报名管理 / 总览人数一致，改名按 id 归属
  await page.goto(`${BASE}/events.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof getEventStats === 'function');
  const p3 = await page.evaluate(() => {
    const data = MeetModel.readCurrent();
    data.events[0].name = '100米（改名）';
    data.registrations = data.registrations.map(r =>
      r.eventName === '100米' ? { ...r, projectId: 'e1', eventName: '100米' } : r);
    MeetModel.writeCurrent(data);
    const stats = getCurrentEvents().map(getEventStats);
    const overview = MeetModel.computeOverview(data);
    return {
      stats: stats.map(s => s.registrationCount),
      expectedE1: data.registrations.filter(r => r.projectId === 'e1').length,
      totalAthletes: data.athletes.length,
      overviewRegs: overview.totals.totalRegistrations,
    };
  });
  assert(p3.stats[0] === p3.expectedE1 && p3.stats[0] >= 2,
    `项目改名后按 id 统计人数应等于归属该项目的报名数：${p3.stats} / expected=${p3.expectedE1}`);

  // ④ 修改项目性别/参赛方式后，报名模板与报名弹窗同步
  await page.goto(`${BASE}/registration.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof getTemplateEventOptions === 'function' && typeof RegistrationManager !== 'undefined');
  const p4 = await page.evaluate(() => {
    const data = MeetModel.readCurrent();
    data.events = data.events.map(ev => ev.id === 'e1'
      ? { ...ev, gender: 'female', participation: 'individual' }
      : ev.id === 'e3' ? { ...ev, participation: 'team' } : ev);
    MeetModel.writeCurrent(data);
    const opts = getTemplateEventOptions();
    const picker = RegistrationManager.getEventOptions();
    return {
      e1Template: opts.find(e => e.name === '100米（改名）'),
      e1Picker: picker.find(e => e.name === '100米（改名）'),
      e3Template: opts.find(e => e.name === '跳远'),
      e3Picker: picker.find(e => e.name === '跳远'),
    };
  });
  assert(p4.e1Template?.gender === 'female' && Array.from(p4.e1Template.genders).join(',') === '女子',
    '模板应同步项目设置性别');
  assert(p4.e1Picker?.gender === 'female', '报名弹窗应同步项目设置性别');
  assert(p4.e3Template?.relay === true && p4.e3Picker?.participation === 'team',
    '模板与报名弹窗应同步参赛方式');

  // ⑥ 全子页无报错（报名 / 项目 / 编排 / 日程 / 成绩 / 打印 / 总览）
  for (const pageFile of ['overview.html', 'arrange.html', 'results.html', 'print-center.html', 'referees.html']) {
    await page.goto(`${BASE}/${pageFile}`, { waitUntil: 'domcontentloaded' });
    await new Promise(r => setTimeout(r, 180));
  }
  assert(errors.length === 0, `控制台报错：${errors.join('\n')}`);
  console.log('✅ 女子组导入编排 / 已删除旧项目取消 / 人数一致 / 项目属性联动 / 控制台无报错');
  await browser.close();
})().catch(err => { console.error('❌', err); process.exit(1); });
