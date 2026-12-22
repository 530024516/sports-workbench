/* 运动训练助手：计划生成 / 手动打卡动态字段 / 本周看板汇总 / 单日详情 / AI 分析 / 同步键 */
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
function assert(condition, message) { if (!condition) throw new Error(message); }

async function waitModalReady(page) {
  await page.waitForFunction(() => {
    const overlay = document.querySelector('.modal-overlay');
    return overlay && getComputedStyle(overlay).visibility === 'visible';
  });
}

const AI_MARKDOWN = (keyword) => [
  '## 一、热身', '慢跑 8 分钟 + 动态拉伸',
  '## 二、主训练', `围绕「${keyword}」的专项训练安排`,
  '## 三、拉伸放松', '静态拉伸 5 分钟',
  '## 四、安全提示', '疼痛即停',
  '## 五、恢复建议', '补充水分，保证睡眠',
].join('\n');

async function main() {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const aiPrompts = [];
  const dataPosts = [];

  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'test-admin');
  });
  /* 用 fulfill 分片模拟 AI SSE，避免整段丢帧 */
  await page.setRequestInterception(true);
  page.on('request', async request => {
    const url = request.url();
    if (url.includes('/api/ai') && request.method() === 'POST') {
      let payload = {};
      try { payload = JSON.parse(request.postData() || '{}'); } catch (error) { /* 忽略 */ }
      aiPrompts.push(payload);
      const prompt = payload.prompt || '';
      const keyword = prompt.includes('打卡记录') ? '历史数据分析'
        : prompt.includes('跑步') ? '跑步（配速/距离）'
          : prompt.includes('跳绳') ? '跳绳（1分钟计数/失误控制）' : '训练';
      const markdown = AI_MARKDOWN(keyword);
      const chunk = size => `event: delta\ndata: ${JSON.stringify({ choices: [{ delta: { content: markdown.slice(0, size) } }] })}\n\n`;
      const parts = chunk(40) + chunk(200) + chunk(markdown.length);
      await request.respond({ status: 200, contentType: 'text/event-stream', body: parts });
      return;
    }
    if (url.includes('/api/data')) {
      if (request.method() === 'POST') dataPosts.push(request.postData() || '');
      await request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      return;
    }
    await request.continue();
  });

  await page.goto(`${BASE}/fitness-assistant.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#sportTarget');

  /* ① 页面标题与三大能力结构 */
  const title = await page.title();
  assert(title.includes('运动训练助手'), `标题应为运动训练助手，实际 ${title}`);
  const structure = await page.evaluate(() => ({
    hasDemand: Boolean(document.querySelector('#sportDemandForm')),
    hasPlan: Boolean(document.querySelector('#sportPlanList')),
    hasBoard: Boolean(document.querySelector('#sportWeekGrid')),
    hasAnalysis: Boolean(document.querySelector('#sportAnalysisResult')),
    hasQuickEntry: Boolean(document.querySelector('.page-header-actions button')),
    days: document.querySelectorAll('#sportWeekGrid .fitness-day-card').length,
    equipmentCols: getComputedStyle(document.querySelector('#sportEquipmentOptions')).gridTemplateColumns,
    equipmentChipHeight: Math.round(document.querySelector('.fitness-equipment-chip').getBoundingClientRect().height),
  }));
  assert(structure.hasDemand && structure.hasPlan && structure.hasBoard && structure.hasAnalysis,
    '缺少卡片结构');
  assert(structure.hasQuickEntry, '缺少顶部「今日打卡」入口');
  assert(structure.days === 7, '本周看板应有 7 天');
  assert(structure.equipmentCols.split(' ').length === 2, `器械选项应两列，实际 ${structure.equipmentCols}`);
  assert(structure.equipmentChipHeight <= 44, `器械选项应紧凑（≤44px），实际 ${structure.equipmentChipHeight}px`);
  console.log('  ✅ ① 页面结构、7 天看板与器械两列紧凑布局');

  /* ② 输入「跑步」生成含配速/距离的专项计划 */
  await page.type('#sportTarget', '跑步');
  await page.click('#sportGenerateBtn');
  await page.waitForFunction(() => document.querySelector('#sportResult')?.textContent.includes('配速/距离'), { timeout: 10000 });
  assert(aiPrompts.some(item => item.prompt?.includes('跑步') && item.prompt?.includes('配速')),
    '跑步提示词应包含配速/距离要求');
  assert(!aiPrompts.some(item => item.bodyPart), '不应再传 bodyPart 部位限制');
  console.log('  ✅ ② 跑步生成专项计划（含配速/距离，无部位限制）');

  /* ③ 保存后自动折叠：预览清空、列表条目折叠、点击查看展开、再点折叠 */
  await page.click('#sportPlanActions button');
  await page.waitForFunction(() => document.querySelectorAll('#sportPlanList .sport-plan-item').length > 0);
  const afterSave = await page.evaluate(() => ({
    preview: document.getElementById('sportResult')?.textContent.trim() || '',
    actionsHidden: document.getElementById('sportPlanActions')?.hidden,
    detailCount: document.querySelectorAll('#sportPlanList .sport-plan-detail').length,
    itemCount: document.querySelectorAll('#sportPlanList .sport-plan-item').length,
    meta: document.querySelector('#sportPlanList .sport-plan-item-meta')?.textContent || '',
  }));
  assert(afterSave.preview === '', '保存后生成预览大段内容应清空');
  assert(afterSave.actionsHidden === true, '保存后操作条应隐藏');
  assert(afterSave.detailCount === 0, '保存后列表应保持折叠，不展开正文');
  assert(afterSave.itemCount === 1 && afterSave.meta.includes('AI 生成'), '应保留摘要条目与来源标签');
  console.log('  ✅ ③ 保存后预览清空、列表折叠且保留摘要条目');

  /* ③-b 点击条目查看展开、再点折叠；一次只展开一条 */
  await page.evaluate(() => document.querySelector('#sportPlanList .sport-plan-item-main').click());
  await page.waitForFunction(() => document.querySelectorAll('#sportPlanList .sport-plan-detail').length === 1);
  const expanded = await page.evaluate(() => ({
    text: document.querySelector('#sportPlanList .sport-plan-detail')?.textContent || '',
    label: document.querySelector('#sportPlanList .sport-plan-item-actions .btn')?.textContent.trim(),
  }));
  assert(expanded.text.includes('热身') && expanded.text.includes('主训练'), '展开区应显示完整计划内容');
  assert(expanded.label === '收起', '展开后按钮应变为收起');
  await page.evaluate(() => document.querySelector('#sportPlanList .sport-plan-item-main').click());
  await page.waitForFunction(() => document.querySelectorAll('#sportPlanList .sport-plan-detail').length === 0);
  console.log('  ✅ ③-b 点击标题/查看可展开与折叠完整内容');

  /* ③-c 刷新后列表保持折叠 */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#sportPlanList .sport-plan-item');
  const afterReload = await page.evaluate(() => document.querySelectorAll('#sportPlanList .sport-plan-detail').length);
  assert(afterReload === 0, '刷新后计划列表应保持折叠');
  console.log('  ✅ ③-c 刷新后列表默认折叠');

  /* ③-d 一次只展开一条：新增第二条计划后切换查看，前一条自动收起 */
  await page.evaluate(() => {
    const plans = loadSportPlans();
    plans.unshift({ id: 'plan-second', date: toSportDateKey(new Date()), title: '跳绳', goal: '150 次',
      source: 'manual', content: '## 热身\n跳绳热身\n## 主训练\n跳绳 150 次', updatedAt: new Date().toISOString() });
    saveSportPlans(plans);
  });
  await page.evaluate(() => toggleSportPlan('plan-second'));
  await page.waitForFunction(() => document.querySelectorAll('#sportPlanList .sport-plan-detail').length === 1);
  const singleExpand = await page.evaluate(() => ({
    count: document.querySelectorAll('#sportPlanList .sport-plan-detail').length,
    title: document.querySelector('.sport-plan-detail-head strong')?.textContent,
  }));
  assert(singleExpand.count === 1 && singleExpand.title === '跳绳', '一次只展开一条，切换后前一条应收起');
  console.log('  ✅ ③-d 一次只展开一条，切换自动收起上一条');

  /* ④ 手动打卡：跑步 4km 25 分钟自动算配速 */
  await page.click('.page-header-actions button');
  await page.waitForSelector('#sportCheckinSport');
  await waitModalReady(page);
  await page.evaluate(() => {
    document.getElementById('sportCheckinDate').value = toSportDateKey(new Date());
    document.getElementById('sportRunDistance').value = '4';
    document.getElementById('sportRunTime').value = '25:00';
    document.getElementById('sportCheckinDuration').value = '25';
  });
  const autoPace = await page.evaluate(() => {
    const seconds = parseDurationToSeconds('25:00');
    return computePace(4, seconds);
  });
  assert(autoPace === '6:15', `4km 25 分钟配速应为 6:15，实际 ${autoPace}`);
  await page.click('.modal-footer .btn-primary');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay'));
  const afterRun = await page.evaluate(() => loadSportCheckins().length);
  assert(afterRun === 1, `跑步打卡后应有 1 条记录，实际 ${afterRun}`);
  console.log('  ✅ ④ 跑步 4km/25:00 自动配速 6:15 并进入看板');

  /* ⑤ 引体向上 4 组 10,10,10,10 汇总 40 次 */
  await page.click('.page-header-actions button');
  await page.waitForSelector('#sportCheckinSport');
  await waitModalReady(page);
  await page.evaluate(() => {
    const select = document.getElementById('sportCheckinSport');
    select.value = '引体向上'; renderSportDynamicFields();
    document.getElementById('sportSets').value = '4';
    document.getElementById('sportReps').value = '10,10,10,10';
    document.getElementById('sportCheckinDuration').value = '15';
  });
  await page.click('.modal-footer .btn-primary');
  await page.waitForFunction(() => loadSportCheckins().length === 2);
  await page.waitForFunction(() => !document.querySelector('.modal-overlay'));
  const strengthTotal = await page.evaluate(() => {
    const record = loadSportCheckins().find(item => item.sport === '引体向上');
    return record?.metrics?.totalReps;
  });
  assert(strengthTotal === 40, `引体向上应汇总 40 次，实际 ${strengthTotal}`);
  console.log('  ✅ ⑤ 引体向上 4 组汇总 40 次');

  /* ⑥ 跳绳 1 分钟 150 个失误 2 次 */
  await page.click('.page-header-actions button');
  await page.waitForSelector('#sportCheckinSport');
  await waitModalReady(page);
  await page.evaluate(() => {
    const select = document.getElementById('sportCheckinSport');
    select.value = '跳绳'; renderSportDynamicFields();
    document.getElementById('sportRopeOneMin').value = '150';
    document.getElementById('sportRopeMiss').value = '2';
    document.getElementById('sportRopeSets').value = '3';
    document.getElementById('sportCheckinDuration').value = '10';
  });
  await page.click('.modal-footer .btn-primary');
  await page.waitForFunction(() => loadSportCheckins().length === 3);
  await page.waitForFunction(() => !document.querySelector('.modal-overlay'));
  const rope = await page.evaluate(() => loadSportCheckins().find(item => item.sport === '跳绳')?.metrics);
  assert(rope?.oneMinuteCount === 150 && rope?.missCount === 2, '跳绳计数/失误未正确保存');
  console.log('  ✅ ⑥ 跳绳 1 分钟 150 次 / 失误 2 次');

  /* ⑦ 看板汇总与单日详情增删改 */
  const board = await page.evaluate(() => ({
    stats: document.querySelector('#sportBoardStats')?.textContent || '',
    summary: document.querySelector('.sport-sport-summary')?.textContent || '',
  }));
  assert(board.stats.includes('4.0km'), '看板应汇总跑步 4.0km');
  assert(board.stats.includes('40 次'), '看板应汇总引体向上 40 次');
  assert(board.summary.includes('跳绳'), '看板应按项目汇总');
  await page.click('#sportWeekGrid .fitness-day-card.is-today');
  await waitModalReady(page);
  await page.waitForSelector('.sport-day-record');
  const rows = await page.$$eval('.sport-day-record', nodes => nodes.length);
  assert(rows === 3, `单日详情应有 3 条打卡，实际 ${rows}`);
  await page.click('.modal-footer .btn-ghost');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay'));
  console.log('  ✅ ⑦ 看板汇总 + 单日详情 3 条记录');

  /* ⑧ AI 数据分析引用历史数据 */
  await page.select('#sportAnalysisRange', 'all');
  await page.click('button[onclick="analyzeSportData()"]');
  await page.waitForFunction(() => document.querySelector('#sportAnalysisTag')?.textContent === '已完成', { timeout: 10000 });
  const analysisPrompt = aiPrompts.find(item => item.prompt?.includes('打卡记录'));
  assert(analysisPrompt?.mode === 'analysis', '数据分析请求必须显式声明 mode:analysis，不校验训练部位');
  assert(analysisPrompt?.prompt?.includes('4km') && analysisPrompt?.prompt?.includes('150 次')
    && analysisPrompt?.prompt?.includes('40 次'), '分析提示词应包含跑步/引体向上/跳绳历史数据');
  const savedAnalysis = await page.evaluate(() => Store.read('pe_sport_analysis_v1', null));
  assert(savedAnalysis?.markdown?.includes('历史数据分析'), '分析结果应保存并同步');
  console.log('  ✅ ⑧ AI 分析引用跑步/引体向上/跳绳历史并保存');

  /* ⑨ 三个同步键均写入 Store 与云端映射 */
  const syncCheck = await page.evaluate(() => ({
    plans: Store.read('pe_sport_plans_v1', null),
    checkins: Store.read('pe_sport_checkins_v1', null),
    analysis: Store.read('pe_sport_analysis_v1', null),
    inCloudKeys: CLOUD_KEYS.includes('pe_sport_plans_v1')
      && CLOUD_KEYS.includes('pe_sport_checkins_v1')
      && CLOUD_KEYS.includes('pe_sport_analysis_v1'),
  }));
  assert(syncCheck.inCloudKeys && syncCheck.plans && syncCheck.checkins?.records?.length === 3
    && syncCheck.analysis, '三个键应走 Store 并在 CLOUD_KEYS 中');
  console.log('  ✅ ⑨ Store 读写与 CLOUD_KEYS 映射');

  /* ⑩ 无数据时 AI 分析给出提示不编造 */
  await page.evaluate(() => { saveSportCheckins([]); });
  await page.click('button[onclick="analyzeSportData()"]');
  const noDataTip = await page.$eval('#sportAnalysisResult', el => el.textContent);
  assert(noDataTip.includes('暂无打卡数据'), '无数据时应明确提示');
  assert(!aiPrompts.some(item => item.prompt?.includes('打卡记录')
    && item.prompt?.includes('4km') && item.prompt?.includes('暂无')), '不应编造分析');
  console.log('  ✅ ⑩ 无数据明确提示、不编造');

  await browser.close();
  console.log('\n✅ 运动训练助手 E2E 10/10 通过\n');
}

main().catch(error => { console.error(error); process.exit(1); });
