/* 校队训练计划：周看板单天查看 / 删除本周 E2E 验收 */
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const SHOT = 'tests/e2e/team-training-week-pass.png';

function assert(condition, message) { if (!condition) throw new Error(message); }

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  page.on('dialog', dialog => dialog.accept());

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
  });
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.url().includes('/api/data')) {
      if (request.method() === 'GET') {
        request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: {}, partial: false, phase: 'core' }) });
      } else {
        request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      }
      return;
    }
    request.continue();
  });

  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${BASE}/team-training.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.TeamTraining && document.querySelector('.tt-layout'));
  await page.evaluate(() => {
    TeamTraining.section = 'week';
    TeamTraining.render();
  });

  const toolbar = await page.evaluate(() => [...document.querySelectorAll('.tt-toolbar .btn')].map(node => node.textContent.trim()));
  assert(toolbar.includes('📅 查看单天计划'), '操作栏缺少查看单天计划按钮');
  assert(toolbar.includes('🗑️ 删除本周'), '操作栏缺少删除本周按钮');

  // 造一周数据：周二有完整课时计划，周三只有周摘要
  const seed = await page.evaluate(() => {
    const start = TeamTraining.state.currentWeekStart;
    const tuesday = TeamTraining.addDays(start, 1);
    const wednesday = TeamTraining.addDays(start, 2);
    TeamTraining.state.weeks.push({
      id: 'W-TEST', weekStart: start, weekEnd: TeamTraining.addDays(start, 6),
      focus: '发球稳定性', summary: { '周三': '发球接力游戏' },
      expectedMinutes: 180, expectedLoad: '中高', note: '周备注',
    });
    TeamTraining.state.lessons.push(TeamTraining.normalizeLesson({
      id: 'L-TEST', date: tuesday, startTime: '16:00', duration: 90,
      theme: '下手发球', goal: '成功率 70%', warmup: '动态拉伸',
      conditioning: '折返跑', scrimmage: '发球接力', cooldown: '放松拉伸',
      equipment: '排球20个', intensity: '中高', safety: '保持间距', coachNote: '分层安排',
      technique: [{ name: '下手发球', sets: '20个×2组', format: '两人一组，易犯错误：击球点过低' }],
    }));
    TeamTraining.render();
    return { start, tuesday, wednesday };
  });

  // 看板日期标题可点开同一天
  await page.evaluate(tuesday => {
    const title = [...document.querySelectorAll('.tt-day-title')].find(node => node.textContent.includes(tuesday.slice(5)));
    title.click();
  }, seed.tuesday);
  await page.waitForSelector('.tt-day-modal.show');
  const dayDetail = await page.evaluate(() => document.querySelector('.tt-day-modal .modal-body').textContent);
  ['下手发球', '成功率 70%', '20个×2组', '保持间距', '发球稳定性', '周备注'].forEach(text => {
    assert(dayDetail.includes(text), `单天弹窗缺少字段：${text}`);
  });
  assert(dayDetail.includes('周二'), '打开的是周二');

  // 弹窗内切到周三，不需要关闭重开
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.tt-day-tab')].find(node => node.textContent.includes('周三'));
    tab.click();
  });
  const wednesdayDetail = await page.evaluate(() => ({
    text: document.querySelector('.tt-day-modal .modal-body').textContent,
    overlays: document.querySelectorAll('.tt-day-modal').length,
  }));
  assert(wednesdayDetail.text.includes('发球接力游戏'), '周三摘要未显示');
  assert(wednesdayDetail.overlays === 1, '切换日期不应叠加弹窗');

  // 空计划日期兜底
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.tt-day-tab')].find(node => node.textContent.includes('周日'));
    tab.click();
  });
  assert(await page.evaluate(() => document.querySelector('.tt-day-modal .modal-body').textContent.includes('该天暂无训练计划')),
    '空计划日期缺少兜底提示');
  await page.evaluate(() => TeamTraining.closeDayModal());

  // 删除本周：取消不变
  await page.evaluate(() => {
    [...document.querySelectorAll('.tt-toolbar .btn')].find(node => node.textContent.includes('删除本周')).click();
  });
  await page.waitForSelector('.tt-delete-week-modal.show');
  const confirmText = await page.evaluate(() => document.querySelector('.tt-delete-week-modal .modal-body').textContent);
  assert(confirmText.includes('第') && confirmText.includes('不可恢复'), '删除确认文案不符');
  await page.evaluate(() => {
    [...document.querySelectorAll('.tt-delete-week-modal .modal-footer .btn')].find(node => node.textContent === '取消').click();
  });
  await new Promise(resolve => setTimeout(resolve, 350));
  assert(await page.evaluate(() => TeamTraining.state.weeks.some(item => item.id === 'W-TEST')), '取消删除后数据仍在');

  // 删除本周：确认后清空并刷新保持
  await page.evaluate(() => {
    [...document.querySelectorAll('.tt-toolbar .btn')].find(node => node.textContent.includes('删除本周')).click();
  });
  await page.waitForSelector('.tt-delete-week-modal.show');
  await page.evaluate(() => {
    [...document.querySelectorAll('.tt-delete-week-modal .modal-footer .btn')].find(node => node.textContent === '确定删除').click();
  });
  await page.waitForFunction(() => !TeamTraining.state.weeks.some(item => item.id === 'W-TEST'), { timeout: 5000 });
  assert(await page.evaluate(() => !TeamTraining.state.lessons.some(item => item.id === 'L-TEST')), '本周每日计划未删除');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.TeamTraining);
  await page.evaluate(() => { TeamTraining.section = 'week'; TeamTraining.render(); });
  assert(await page.evaluate(() => !TeamTraining.state.weeks.some(item => item.id === 'W-TEST')
    && !TeamTraining.state.lessons.some(item => item.id === 'L-TEST')), '刷新后本周计划恢复');

  // 窄屏：看板横向滚动、单天弹窗可纵向滚动
  await page.setViewport({ width: 390, height: 844 });
  await page.evaluate(() => TeamTraining.render());
  const mobile = await page.evaluate(() => ({
    boardOverflow: getComputedStyle(document.querySelector('.tt-week-board')).overflowX,
    boardScrollable: document.querySelector('.tt-week-board').scrollWidth > document.querySelector('.tt-week-board').clientWidth,
  }));
  assert(mobile.boardOverflow === 'auto' && mobile.boardScrollable, '窄屏看板应可横向滚动');

  await page.screenshot({ path: SHOT, fullPage: true });
  console.log(JSON.stringify({ toolbar, seed, mobile, result: 'PASS' }, null, 2));
  await browser.close();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
