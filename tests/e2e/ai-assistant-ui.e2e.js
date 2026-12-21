/* 体育 AI 助手 UI 浏览器验收：首屏 / 分类 / 弹窗 / 上下文 / 流式 / 窄屏 */
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const DESKTOP_SHOT = 'tests/e2e/ai-assistant-ui-pass.png';
const MOBILE_SHOT = 'tests/e2e/ai-assistant-ui-mobile-pass.png';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitModal(page) {
  await page.waitForSelector('.modal-overlay.show .modal', { timeout: 5000 });
  await new Promise(resolve => setTimeout(resolve, 350));
}

async function waitModalClosed(page) {
  await page.waitForFunction(() => !document.querySelector('.modal-overlay'), { timeout: 5000 });
}

(async () => {
  const errors = [];
  let aiBody = '';
  let playerAlias = '队员01';
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();

  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/api/data')) {
      if (request.method() === 'GET') {
        request.respond({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: {}, partial: false, phase: 'core' }),
        });
      } else {
        request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      }
      return;
    }
    if (url.includes('/api/ai')) {
      aiBody = request.postData() || '';
      const frame = `data: ${JSON.stringify({
        choices: [{ delta: { content: `学生01 与 ${playerAlias} 测试内容` } }],
      })}\n\ndata: [DONE]\n\n`;
      request.respond({ status: 200, contentType: 'text/event-stream', body: frame });
      return;
    }
    request.continue();
  });

  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pe_ai_settings_v1', JSON.stringify({
      provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test', privacyHideNames: true,
    }));
    localStorage.setItem('pe_fitness_records', JSON.stringify([
      { id: 'r1', studentId: 's1', studentName: '张小明', gender: '男', grade: '三年级', class: '2班', testType: 'standingJump', value: 110, testDate: '2026-06-01' },
      { id: 'r2', studentId: 's2', studentName: '李小红', gender: '女', grade: '三年级', class: '2班', testType: 'standingJump', value: 150, testDate: '2026-06-01' },
    ]));
    localStorage.setItem('pe_team_training_v1', JSON.stringify({
      players: [{ id: 'p1', name: '王队员', gradeClass: '五年级1班', position: '二传', records: [] }],
      lessons: [], weeks: [],
    }));
    localStorage.setItem('pe_guest_permissions_v1', JSON.stringify({
      enabled: true,
      modules: {
        home: true, sportsMeet: true, fitness: true, lessons: true, unitDesign: true,
        teamTraining: true, offlineResources: true, knowledgeBase: true,
        fitnessAssistant: true, aiAssistant: true, localWorkspace: true,
      },
      allowExport: true, allowPrint: true, allowAI: true, showHomeStats: true,
    }));
    localStorage.setItem('pe_sports_kb_v1', JSON.stringify({
      version: 1,
      nodes: [
        { id: 'n1', parentId: null, title: '测试水平一', type: 'level', goal: '测试目标', keyPoints: '测试要点', tags: [], aliases: [] },
        { id: 'n2', parentId: 'n1', title: '测试跳绳', type: 'topic', goal: '跳绳目标', keyPoints: '', tags: [], aliases: [] },
      ],
      cards: [
        { id: 'c1', nodeId: 'n2', type: '动作要领', title: '测试知识卡片', body: '测试卡片正文：并脚跳短绳，手腕摇绳。', tags: [] },
      ],
      checks: [], manual: [], settings: {},
    }));
  });

  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${BASE}/ai-assistant.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.AIAssistant && document.querySelector('.ai-shell'));
  await new Promise(resolve => setTimeout(resolve, 500));

  const initial = await page.evaluate(() => ({
    title: document.querySelector('.ai-hero-copy h1')?.textContent,
    subtitle: document.querySelector('.ai-hero-copy p')?.textContent,
    model: document.getElementById('aiModelBadge')?.textContent,
    tabs: document.querySelectorAll('.ai-category-tab').length,
    cards: document.querySelectorAll('.ai-scene-card').length,
    privacy: document.querySelector('.ai-privacy-note')?.textContent,
    avatar: Boolean(document.querySelector('.ai-avatar')),
    fullscreen: Boolean(document.getElementById('aiFullscreenBtn')),
  }));

  assert(initial.title === '体育教学 · 运动训练 AI 助手', '大标题不符');
  assert(initial.subtitle === '邓老师，备课、体测分析、校队训练、评语总结都可以交给我', '副标题不符');
  assert(initial.model.includes('DeepSeek') && initial.model.includes('deepseek-chat'), '模型标签不符');
  assert(initial.tabs === 7, '分类 Tab 数量不符');
  assert(initial.cards === 13, '推荐卡片数量不符');
  assert(initial.avatar && initial.fullscreen, '头像或全屏按钮缺失');
  assert(initial.privacy.includes('只有你点击发送时'), '隐私说明缺失');

  await page.screenshot({ path: DESKTOP_SHOT, fullPage: true });

  await page.click('[data-category="team"]');
  const teamCards = await page.$$eval('.ai-scene-card', nodes => nodes.length);
  assert(teamCards === 2, '校队训练分类卡片数量不符');
  await page.click('[data-category="recommend"]');

  await page.click('[data-scene="lesson"]');
  await waitModal(page);
  const modal = await page.evaluate(() => ({
    title: document.querySelector('.ai-modal-title')?.textContent,
    pills: document.querySelectorAll('.ai-pill-option').length,
    checkbox: Boolean(document.getElementById('ai_lesson_weak')),
    textarea: Boolean(document.getElementById('ai_lesson_extra')),
    details: Boolean(document.querySelector('.ai-prompt-details')),
  }));
  assert(modal.title.includes('备课教案'), '备课弹窗标题不符');
  assert(modal.pills === 4 && modal.checkbox && modal.textarea && modal.details, '备课弹窗表单不全');
  await page.click('.ai-modal .modal-close');
  await waitModalClosed(page);

  await page.click('[data-context="student"]');
  await waitModal(page);
  await page.waitForSelector('.ai-modal .ai-picker-trigger', { timeout: 5000 });
  await page.click('.ai-picker-trigger');
  const studentOptions = await page.$$eval('.ai-picker-option', nodes => nodes.length);
  await page.click('.ai-picker-option');
  const studentPicked = await page.evaluate(() => ({
    value: document.getElementById('aiCtxStudent')?.value,
    label: document.querySelector('.ai-picker[data-picker="aiCtxStudent"] .ai-picker-value')?.textContent,
  }));
  assert(studentOptions === 2 && Boolean(studentPicked.value) && studentPicked.label.includes('张小明'), '学生下拉列表不符');
  await page.evaluate(() => {
    [...document.querySelectorAll('.ai-modal .modal-footer .btn')].find(button => button.textContent.includes('挂载'))?.click();
  });
  await waitModalClosed(page);

  await page.click('[data-context="player"]');
  await waitModal(page);
  await page.waitForSelector('.ai-modal .ai-picker-trigger', { timeout: 5000 });
  await page.click('.ai-picker-trigger');
  const playerOptions = await page.$$eval('.ai-picker-option', nodes => nodes.length);
  await page.click('.ai-picker-option');
  const playerPicked = await page.evaluate(() => ({
    value: document.getElementById('aiCtxPlayer')?.value,
    label: document.querySelector('.ai-picker[data-picker="aiCtxPlayer"] .ai-picker-value')?.textContent,
  }));
  assert(playerOptions === 1 && playerPicked.value === 'p1', '队员下拉列表不符');
  await page.evaluate(() => {
    [...document.querySelectorAll('.ai-modal .modal-footer .btn')].find(button => button.textContent.includes('挂载'))?.click();
  });
  await waitModalClosed(page);

  playerAlias = await page.evaluate(() => AIAssistant.realAlias['王队员'] || '队员01');

  await page.click('[data-context="knowledge"]');
  await page.waitForSelector('#aiKbTree .ai-kb-row', { timeout: 5000 });
  const kbInitial = await page.evaluate(() => ({
    rows: document.querySelectorAll('#aiKbTree .ai-kb-row').length,
    search: Boolean(document.getElementById('aiKbSearch')),
    visible: getComputedStyle(document.getElementById('aiKnowledgeDropdown')).display,
  }));
  assert(kbInitial.rows === 1 && kbInitial.search && kbInitial.visible === 'block', '知识库树形浮层未正确打开');

  await page.click('#aiKbTree .ai-kb-caret');
  const kbExpanded = await page.$$eval('#aiKbTree .ai-kb-row', nodes => nodes.length);
  assert(kbExpanded === 2, '展开父节点后未显示子节点');

  await page.type('#aiKbSearch', '跳绳');
  const kbSearched = await page.$$eval('#aiKbTree .ai-kb-row', nodes => nodes.map(node => node.textContent));
  assert(kbSearched.length > 0 && kbSearched.some(text => text.includes('测试跳绳')), '树形搜索未过滤出匹配节点');
  await page.evaluate(() => { const input = document.getElementById('aiKbSearch'); input.value = ''; AIAssistant.onKnowledgeSearch(''); });

  const pickKnowledgeRow = () => page.evaluate(() => {
    [...document.querySelectorAll('#aiKbTree .ai-kb-row')]
      .find(node => node.textContent.includes('测试跳绳'))?.click();
  });
  await pickKnowledgeRow();
  const kbSelected = await page.evaluate(() => ({
    count: AIAssistant.selectedKnowledge.length,
    tags: document.querySelectorAll('.ai-kb-tag').length,
    badge: document.querySelector('.ai-kb-capsule-count')?.textContent,
    highlighted: document.querySelectorAll('#aiKbTree .ai-kb-row.selected').length,
    context: AIAssistant.getContextText(),
  }));
  assert(kbSelected.count === 1 && kbSelected.tags === 1 && kbSelected.badge === '1', '知识库多选状态与已选标签不符');
  assert(kbSelected.highlighted === 1, '选中节点未高亮');
  assert(kbSelected.context.includes('测试知识卡片'), '知识库内容未进入上下文');
  await page.screenshot({ path: 'tests/e2e/ai-assistant-kb-dropdown.png', fullPage: true });

  await page.evaluate(() => document.querySelector('.ai-kb-tag-remove')?.click());
  const kbRemoved = await page.evaluate(() => ({
    count: AIAssistant.selectedKnowledge.length,
    tags: document.querySelectorAll('.ai-kb-tag').length,
  }));
  assert(kbRemoved.count === 0 && kbRemoved.tags === 0, '已选知识库标签移除失败');
  await pickKnowledgeRow();
  await page.click('.ai-kb-primary-btn');
  const kbClosed = await page.evaluate(() => getComputedStyle(document.getElementById('aiKnowledgeDropdown')).display);
  assert(kbClosed === 'none', '完成按钮未关闭知识库浮层');

  await page.type('#aiPrompt', '请结合上下文写一段鼓励评语');
  await page.click('.ai-send');
  await page.waitForFunction(() => document.getElementById('aiResultContent')?.textContent.includes('测试内容'));
  const result = await page.evaluate(() => ({
    text: document.getElementById('aiResultContent')?.textContent,
    contextItems: document.querySelectorAll('.ai-context-item').length,
    activeCapsules: document.querySelectorAll('.ai-capsule.active').length,
  }));
  assert(result.text.includes('张小明') && result.text.includes('王队员'), '结果展示层未还原姓名');
  assert(result.contextItems === 2 && result.activeCapsules === 3, '上下文胶囊状态不符（知识库胶囊因选中节点高亮）');
  assert(!aiBody.includes('张小明') && !aiBody.includes('王队员'), '请求体泄露真实姓名');
  assert(aiBody.includes('测试知识卡片') && aiBody.includes('测试卡片正文'), '请求体未包含选中知识库内容');

  await page.setViewport({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.AIAssistant && document.querySelector('.ai-shell'));
  await new Promise(resolve => setTimeout(resolve, 500));
  const mobile = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    shellRight: Math.round(document.querySelector('.ai-shell').getBoundingClientRect().right),
    cards: document.querySelectorAll('.ai-scene-card').length,
    columns: getComputedStyle(document.getElementById('aiSceneGrid')).gridTemplateColumns,
  }));
  assert(mobile.shellRight <= mobile.innerWidth + 1, `AI 页面窄屏溢出：${mobile.shellRight} > ${mobile.innerWidth}`);
  assert(mobile.scrollWidth <= mobile.innerWidth + 16, `整页窄屏溢出偏大：${mobile.scrollWidth} > ${mobile.innerWidth}`);
  assert(mobile.columns.split(' ').length === 1, '窄屏卡片未切到单列');
  await page.screenshot({ path: MOBILE_SHOT, fullPage: true });

  await page.evaluate(() => {
    Store.write('pe_sports_kb_v1', { version: 1, nodes: [], cards: [], checks: [], manual: [], settings: {} });
  });
  await page.click('[data-context="knowledge"]');
  const kbEmpty = await page.evaluate(() => ({
    text: document.querySelector('#aiKnowledgeDropdown .ai-kb-empty')?.textContent || '',
    link: Boolean(document.querySelector('#aiKnowledgeDropdown .ai-kb-empty-link')),
  }));
  assert(kbEmpty.text.includes('知识库还没有内容') && kbEmpty.link, '空知识库友好提示缺失');

  assert(errors.length === 0, `页面报错：${errors.join(' | ')}`);

  console.log(JSON.stringify({ initial, teamCards, modal, studentOptions, studentPicked, playerOptions, playerPicked, result, aiBodyHasRealName: false, mobile, errors }, null, 2));
  await browser.close();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
