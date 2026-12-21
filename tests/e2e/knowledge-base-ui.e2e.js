/* 体育知识库 UI 浏览器验收 */
const puppeteer = require('puppeteer');
const fs = require('fs');

const DOWNLOAD_DIR = '/tmp/pe-test-downloads';
fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
process.on('exit', () => {
  try { fs.rmSync(DOWNLOAD_DIR, { recursive: true, force: true }); } catch (error) { /* 忽略 */ }
});

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const SHOT = 'tests/e2e/knowledge-base-ui-pass.png';
const MOBILE_SHOT = 'tests/e2e/knowledge-base-ui-mobile-pass.png';
const ADD_CHILD_SHOT = 'tests/e2e/knowledge-base-add-child-modal.png';
const ADD_ROOT_SHOT = 'tests/e2e/knowledge-base-add-root-modal.png';
const MANUAL_MENU_SHOT = 'tests/e2e/knowledge-base-manual-new-menu.png';
const MANUAL_SIDEBAR_SHOT = 'tests/e2e/knowledge-base-manual-sidebar.png';
const MANUAL_BASIC_MODAL_SHOT = 'tests/e2e/knowledge-base-manual-basic-modal.png';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitModal(page) {
  await page.waitForSelector('.modal-overlay.show .modal', { timeout: 6000 });
  await new Promise(resolve => setTimeout(resolve, 350));
}

async function waitModalClosed(page) {
  await page.waitForFunction(() => !document.querySelector('.modal-overlay'), { timeout: 6000 });
}

async function clickByText(page, selector, text) {
  const clicked = await page.evaluate((selector, text) => {
    const node = [...document.querySelectorAll(selector)].find(item => item.textContent.includes(text));
    if (!node) return false;
    node.click();
    return true;
  }, selector, text);
  assert(clicked, `找不到按钮：${text}`);
}

async function openManualType(page, type) {
  await clickByText(page, '.kb-header-actions .kb-btn', '＋ 新建 ▾');
  await page.waitForFunction(() => document.querySelector('#kbNewMenu')?.classList.contains('open'), { timeout: 4000 });
  const opened = await page.evaluate(type => {
    const node = [...document.querySelectorAll('#kbNewMenu [data-type]')].find(item => item.dataset.type === type);
    if (!node) return false;
    node.click();
    return true;
  }, type);
  assert(opened, `找不到工作手册新建类型：${type}`);
  await waitModal(page);
}

async function saveManual(page) {
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '保存');
  await waitModalClosed(page);
}

(async () => {
  const errors = [];
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const client = await page.createCDPSession();
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOAD_DIR });
  page.on('dialog', dialog => dialog.accept());
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  await page.setRequestInterception(true);
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/api/data')) {
      if (request.method() === 'GET') {
        request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: {}, partial: false, phase: 'core' }) });
      } else {
        request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      }
      return;
    }
    if (url.includes('/api/ai')) {
      let prompt = '';
      try { prompt = JSON.parse(request.postData() || '').prompt || ''; } catch (error) { /* 忽略 */ }
      let content = '练习建议草稿';
      if (prompt.includes('知识体系')) {
        content = '排球垫球\n  准备姿势与手型\n  AI测试体系\n    击球点与安全';
      } else if (prompt.includes('知识卡片')) {
        content = '### 动作要领｜AI测试卡片\n双臂夹紧，前臂击球，注意安全。';
      }
      const frame = `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`;
      request.respond({ status: 200, contentType: 'text/event-stream', body: frame });
      return;
    }
    request.continue();
  });

  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pe_ai_settings_v1', JSON.stringify({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test' }));
    localStorage.setItem('pe_fitness_records', JSON.stringify([
      { id: 'r1', studentId: 's1', studentName: '张小明', gender: '男', grade: '三年级', class: '2班', testType: 'standingJump', value: 90, testDate: '2026-06-01' },
      { id: 'r2', studentId: 's2', studentName: '李小红', gender: '女', grade: '三年级', class: '2班', testType: 'standingJump', value: 160, testDate: '2026-06-01' },
    ]));
    localStorage.setItem('pe_team_training_v1', JSON.stringify({
      players: [{ id: 'p1', name: '王队员', gradeClass: '五年级1班', position: '二传', records: [{ id: 'g1', content: '自垫40个' }] }],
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
  });

  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(`${BASE}/knowledge-base.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.SportsKB && document.querySelector('.kb-page'));
  await new Promise(resolve => setTimeout(resolve, 500));
  /* 应用启动不再自动注入示例：E2E 显式准备一份测试数据 */
  await page.evaluate(() => {
    if (!SportsKB.state.nodes.length) {
      SportsKB.state = SportsKB.defaults();
      SportsKB.save();
      SportsKB.render();
    }
  });

  const initial = await page.evaluate(() => ({
    title: document.querySelector('.kb-header h1')?.textContent,
    subtitle: document.querySelector('.kb-header p')?.textContent,
    tabs: [...document.querySelectorAll('.kb-tab')].map(node => node.dataset.tab),
    nav: [...document.querySelectorAll('.sidebar .nav-item')].some(node => node.textContent.includes('体育知识库')),
    treeText: document.getElementById('kbTabContent')?.textContent || '',
    treeRows: document.querySelectorAll('#kbTree .kb-tree-row').length,
    nodes: SportsKB.state.nodes.length,
    cards: SportsKB.state.cards.length,
  }));
  assert(initial.title === '体育知识库', '标题不符');
  assert(initial.subtitle.includes('动作技术、体能、体测、校队训练、教研与安全资料'), '副标题不符');
  assert(initial.tabs.join(',') === 'system,cards,mastery,manual', '四个页签不符');
  assert(initial.nav, '左侧导航缺少体育知识库');
  assert(initial.treeText.includes('水平二（3-4年级）'), '预置顶层未显示');
  assert(initial.treeRows < initial.nodes, `默认不应全部展开：${initial.treeRows}/${initial.nodes}`);
  await page.screenshot({ path: SHOT, fullPage: true });

  // 折叠/展开：标题切换、底部展开/收起
  const firstParentId = await page.evaluate(() => {
    const parent = SportsKB.state.nodes.find(node =>
      SportsKB.state.nodes.some(child => child.parentId === node.id));
    return parent.id;
  });
  await page.evaluate(id => document.querySelector(`.kb-tree-row[data-node-id="${id}"] .kb-tree-title`).click(), firstParentId);
  await new Promise(resolve => setTimeout(resolve, 160));
  const expandedRows = await page.evaluate(() => document.querySelectorAll('#kbTree .kb-tree-row').length);
  assert(expandedRows > initial.treeRows, '点击父节点标题未展开下级');
  assert(await page.evaluate(id => SportsKB.ui.selectedNode === id, firstParentId), '点击标题未选中节点');
  assert(await page.evaluate(id => document.querySelector('.kb-detail-head')?.textContent.includes(SportsKB.state.nodes.find(node => node.id === id).title), firstParentId), '点击标题后详情未切换');
  await page.evaluate(id => document.querySelector(`.kb-tree-row[data-node-id="${id}"] .kb-tree-title`).click(), firstParentId);
  await new Promise(resolve => setTimeout(resolve, 160));
  assert(await page.evaluate(() => document.querySelectorAll('#kbTree .kb-tree-row').length) === initial.treeRows, '再次点击标题未收起下级');

  await clickByText(page, '.kb-tree-footer-actions .kb-tree-action', '展开');
  await new Promise(resolve => setTimeout(resolve, 180));
  assert(await page.evaluate(() => document.querySelectorAll('#kbTree .kb-tree-row').length) === initial.nodes, '展开按钮未展开全部');
  await clickByText(page, '.kb-tree-footer-actions .kb-tree-action', '收起');
  await new Promise(resolve => setTimeout(resolve, 180));
  const collapsedAllRows = await page.evaluate(() => document.querySelectorAll('#kbTree .kb-tree-row').length);
  assert(collapsedAllRows === initial.treeRows, '收起按钮未只保留顶层');
  await clickByText(page, '.kb-tree-footer-actions .kb-tree-action', '展开');
  await new Promise(resolve => setTimeout(resolve, 180));

  // 左侧树滚动位置：点击底部节点、整页重绘都不应回顶
  const scrollSetup = await page.evaluate(() => {
    const tree = document.getElementById('kbTree');
    tree.scrollTop = tree.scrollHeight;
    const rows = [...tree.querySelectorAll('.kb-tree-row')];
    return {
      scrollable: tree.scrollHeight > tree.clientHeight + 20,
      top: tree.scrollTop,
      ids: rows.slice(-3).map(row => row.dataset.nodeId),
    };
  });
  assert(scrollSetup.scrollable && scrollSetup.top > 0, '知识树不够长或未滚动到底部');
  for (const id of scrollSetup.ids) {
    const before = await page.evaluate(() => document.getElementById('kbTree').scrollTop);
    const clicked = await page.evaluate(nodeId => {
      const row = [...document.querySelectorAll('#kbTree .kb-tree-row')].find(node => node.dataset.nodeId === nodeId);
      if (!row) return false;
      row.click();
      return true;
    }, id);
    assert(clicked, '底部节点不存在');
    await new Promise(resolve => setTimeout(resolve, 80));
    const after = await page.evaluate(nodeId => ({
      scrollTop: document.getElementById('kbTree').scrollTop,
      selected: SportsKB.ui.selectedNode,
      active: [...document.querySelectorAll('#kbTree .kb-tree-row.active')].map(row => row.dataset.nodeId),
      detail: document.querySelector('.kb-detail-head')?.textContent || '',
      title: SportsKB.state.nodes.find(node => node.id === nodeId)?.title || '',
    }), id);
    assert(Math.abs(after.scrollTop - before) <= 2, `点击底部节点后回顶：${before} -> ${after.scrollTop}`);
    assert(after.selected === id && after.active.length === 1 && after.active[0] === id, '底部节点未选中');
    assert(after.detail.includes(after.title), '底部节点详情未同步');
  }
  const beforeRedrawScroll = await page.evaluate(() => document.getElementById('kbTree').scrollTop);
  await clickByText(page, '.kb-tree-footer-actions .kb-tree-action', '展开');
  await new Promise(resolve => setTimeout(resolve, 180));
  const afterRedrawScroll = await page.evaluate(() => document.getElementById('kbTree').scrollTop);
  assert(afterRedrawScroll > 0 && Math.abs(afterRedrawScroll - beforeRedrawScroll) <= 2, '展开整树重绘后未保留滚动位置');

  // 树节点“...”菜单：事件委托、外部点击/Esc 关闭、属性编辑、添加下级、删除
  const menuNodeId = await page.evaluate(() => document.querySelector('#kbTree .node-more').dataset.nodeId);
  await page.evaluate(() => document.querySelector('#kbTree .node-more').click());
  await new Promise(resolve => setTimeout(resolve, 120));
  const menuState = await page.evaluate(() => ({
    open: Boolean(document.querySelector('.kb-node-menu-popover')),
    items: document.querySelectorAll('.kb-node-menu-popover [data-action]').length,
    hasDemote: Boolean(document.querySelector('.kb-node-menu-popover [data-action="demote"]')),
  }));
  assert(menuState.open && menuState.items >= 10 && menuState.hasDemote, '节点上下文菜单未正确弹出');
  await page.mouse.click(1000, 500);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert(!(await page.evaluate(() => Boolean(document.querySelector('.kb-node-menu-popover')))), '点击空白未关闭菜单');
  await page.evaluate(() => document.querySelector('#kbTree .node-more').click());
  await page.keyboard.press('Escape');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert(!(await page.evaluate(() => Boolean(document.querySelector('.kb-node-menu-popover')))), 'Esc 未关闭菜单');

  await page.evaluate(id => document.querySelector(`.kb-tree-row[data-node-id="${id}"] .node-more`).click(), menuNodeId);
  await new Promise(resolve => setTimeout(resolve, 100));
  await page.evaluate(() => document.querySelector('.kb-node-menu-popover [data-action="edit"]').click());
  await waitModal(page);
  await page.evaluate(() => { document.getElementById('kbNodeGoal').value = '浏览器测试学习目标'; });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '保存');
  await waitModalClosed(page);
  assert(await page.evaluate(id => SportsKB.state.nodes.find(node => node.id === id)?.goal === '浏览器测试学习目标', menuNodeId), '属性编辑未保存');

  await page.evaluate(id => document.querySelector(`.kb-tree-row[data-node-id="${id}"] .node-more`).click(), menuNodeId);
  await new Promise(resolve => setTimeout(resolve, 100));
  await page.evaluate(() => document.querySelector('.kb-node-menu-popover [data-action="child"]').click());
  await waitModal(page);
  const addModal = await page.evaluate(() => ({
    title: document.querySelector('.kb-modal .modal-header')?.textContent || '',
    textarea: Boolean(document.getElementById('kbNodeNames')),
    oldInput: Boolean(document.getElementById('kbNodeTitle')),
    hint: document.querySelector('.kb-add-node-body .kb-hint')?.textContent || '',
  }));
  assert(addModal.title.includes('下面添加') && addModal.textarea && !addModal.oldInput, '添加下级弹窗结构不符');
  assert(addModal.hint.includes('重点') && addModal.hint.includes('校队专项'), '说明文字缺少体育标签');
  await page.screenshot({ path: ADD_CHILD_SHOT });
  await page.evaluate(() => {
    document.getElementById('kbNodeNames').value = '准备姿势（重点）\n正面双手垫球\n移动垫球（难点）';
  });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '添加');
  await waitModalClosed(page);
  const childState = await page.evaluate(id => {
    const first = SportsKB.state.nodes.find(node => node.title === '准备姿势');
    return {
      id: first?.id,
      parentId: first?.parentId,
      tags: first?.tags,
      selected: SportsKB.ui.selectedNode,
      expandedParent: SportsKB.isExpanded(id),
      stored: Boolean((window.Store?.read('pe_sports_kb_v1', {})?.nodes || []).some(node => node.id === first?.id)),
      domVisible: Boolean(document.querySelector(`.kb-tree-row[data-node-id="${first?.id}"]`)),
    };
  }, menuNodeId);
  assert(childState.id && childState.parentId === menuNodeId, '添加下级未绑定当前节点');
  assert(childState.selected === childState.id && childState.expandedParent, '新节点未选中或父节点未展开');
  assert(childState.tags.includes('重点') && childState.stored && childState.domVisible, '新节点标签/持久化/树渲染失败');
  const childId = childState.id;

  // 筛选/搜索状态下新增后应清空并定位显示
  await page.evaluate(id => {
    SportsKB.ui.search = '不存在的关键词';
    SportsKB.ui.tag = '安全';
    SportsKB.render();
    SportsKB.openAddChildModal(id);
  }, menuNodeId);
  await waitModal(page);
  await page.evaluate(() => { document.getElementById('kbNodeNames').value = '筛选后新增节点'; });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '添加');
  await waitModalClosed(page);
  assert(await page.evaluate(() => SportsKB.ui.search === '' && SportsKB.ui.tag === '全部'), '新增后未清空筛选/搜索');
  assert(await page.evaluate(() => Boolean(document.querySelector('.kb-tree-row[data-node-id="' + SportsKB.ui.selectedNode + '"]'))), '新增后未在树中定位显示');

  await page.evaluate(id => document.querySelector(`.kb-tree-row[data-node-id="${id}"] .node-more`).click(), childId);
  await new Promise(resolve => setTimeout(resolve, 100));
  await page.evaluate(() => document.querySelector('.kb-node-menu-popover [data-action="delete"]').click());
  await new Promise(resolve => setTimeout(resolve, 200));
  assert(!(await page.evaluate(() => SportsKB.state.nodes.some(node => node.title === '菜单新增子节点'))), '删除节点未刷新');

  // 标签筛选与彩色徽章
  await page.click('.kb-tag-filter[data-tag="难点"]');
  await new Promise(resolve => setTimeout(resolve, 200));
  const filterState = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('#kbTree .kb-tree-row')].map(row => row.dataset.nodeId);
    return {
      count: ids.length,
      allHard: ids.every(id => SportsKB.state.nodes.find(node => node.id === id)?.tags.includes('难点')),
      hardBadges: document.querySelectorAll('#kbTree .kb-tag-badge.hard').length,
      filterDot: getComputedStyle(document.querySelector('.kb-tag-filter.tag-hard .kb-tag-dot')).backgroundColor,
    };
  });
  assert(filterState.count > 0 && filterState.allHard, '难点筛选显示了非难点节点');
  assert(filterState.hardBadges > 0, '难点徽章未显示');
  assert(filterState.filterDot && filterState.filterDot !== 'rgba(0, 0, 0, 0)', '筛选项色点未显示');
  await page.click('.kb-tag-filter[data-tag="全部"]');
  await new Promise(resolve => setTimeout(resolve, 200));

  // 新建一册：图1弹窗字段 + 根级节点即时出现并选中
  await page.evaluate(() => {
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'test-admin');
    Auth.refresh();
  });
  await clickByText(page, '.kb-panel-body .kb-btn', '新建一册 / 一个模块');
  await waitModal(page);
  const rootModalUI = await page.evaluate(() => ({
    title: document.querySelector('.kb-modal .modal-header')?.textContent || '',
    close: Boolean(document.querySelector('.kb-modal .modal-close')),
    rootClass: Boolean(document.querySelector('.kb-modal.kb-add-root-modal')),
    subjectLabel: document.querySelector('label[for="kbSubject"]')?.textContent || '',
    subjectValue: document.getElementById('kbSubject')?.value || '',
    editionLabel: document.querySelector('label[for="kbEdition"]')?.textContent || '',
    editionPlaceholder: document.getElementById('kbEdition')?.placeholder || '',
    nameLabel: document.querySelector('label[for="kbNodeNames"]')?.textContent || '',
    textarea: Boolean(document.getElementById('kbNodeNames')),
    outlinePlaceholder: document.getElementById('kbNodeNames')?.placeholder || '',
    hint: document.querySelector('.kb-add-root-body .kb-hint')?.textContent || '',
    footer: [...document.querySelectorAll('.modal-overlay.show .modal-footer .btn')].map(node => node.textContent.trim()),
    footerVisible: [...document.querySelectorAll('.modal-overlay.show .modal-footer .btn')].map(node => getComputedStyle(node).display !== 'none'),
  }));
  assert(rootModalUI.title.includes('新建一册 / 一个模块') && rootModalUI.close && rootModalUI.rootClass, '新建一册弹窗标题/关闭按钮/样式类不符');
  assert(rootModalUI.subjectLabel === '学科' && rootModalUI.subjectValue === '体育', '学科字段不符');
  assert(rootModalUI.editionLabel.includes('教材版本（选填）') && rootModalUI.editionPlaceholder === '如：人教版', '教材版本字段不符');
  assert(rootModalUI.nameLabel === '名称 *' && rootModalUI.textarea, '名称多行框不符');
  assert(rootModalUI.outlinePlaceholder.includes('第一行写册名') && rootModalUI.outlinePlaceholder.includes('水平一（1-2年级）') && rootModalUI.outlinePlaceholder.includes('14.1'), '目录占位示例不符');
  assert(rootModalUI.hint.includes('用缩进') && rootModalUI.hint.includes('第X章、14.1、（1）') && rootModalUI.hint.includes('校队专项'), '灰色说明文字不符');
  assert(rootModalUI.footer.join(',') === '取消,添加' && rootModalUI.footerVisible.every(Boolean), '底部按钮不符或未显示');
  await page.screenshot({ path: ADD_ROOT_SHOT });
  await page.evaluate(() => {
    localStorage.removeItem('isAdmin');
    localStorage.removeItem('pe_admin_password');
    Auth.refresh();
  });
  await page.evaluate(() => {
    document.getElementById('kbSubject').value = '体育';
    document.getElementById('kbEdition').value = '人教版';
    document.getElementById('kbNodeNames').value = '水平一（1-2年级）\n基本运动技能\n游戏与课堂常规';
  });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '添加');
  await waitModalClosed(page);
  const rootState = await page.evaluate(() => {
    const root = SportsKB.state.nodes.find(node => node.id === SportsKB.ui.selectedNode);
    const childIds = SportsKB.state.nodes.filter(node => node.parentId === root?.id).map(node => node.id);
    return {
      id: root?.id, parentId: root?.parentId, type: root?.type,
      subject: root?.subject, edition: root?.edition,
      selected: SportsKB.ui.selectedNode,
      expanded: Boolean(root && SportsKB.ui.expanded[root.id]),
      domVisible: Boolean(root && document.querySelector(`.kb-tree-row[data-node-id="${root.id}"]`)),
      childrenVisible: childIds.length === 2 && childIds.every(id => Boolean(document.querySelector(`.kb-tree-row[data-node-id="${id}"]`))),
      stored: Boolean((window.Store?.read('pe_sports_kb_v1', {})?.nodes || []).some(node => node.id === root?.id)),
      detail: document.querySelector('.kb-detail')?.textContent || '',
    };
  });
  assert(rootState.id && rootState.parentId === null && rootState.type === 'level', '新建一册未创建顶级节点');
  assert(rootState.subject === '体育' && rootState.edition === '人教版', '新建一册未保存学科/教材版本');
  assert(rootState.selected === rootState.id && rootState.expanded && rootState.domVisible && rootState.childrenVisible, '新建一册未即时显示、展开或定位');
  assert(rootState.stored && rootState.detail.includes('学科：体育') && rootState.detail.includes('教材版本：人教版'), '新建一册未持久化或右侧详情未同步');

  // 单独新建一个模块：立即显示、选中且 ID 不重复
  await clickByText(page, '.kb-panel-body .kb-btn', '新建一册 / 一个模块');
  await waitModal(page);
  await page.evaluate(() => {
    document.getElementById('kbNodeNames').value = '浏览器测试独立模块\n短跑练习';
  });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '添加');
  await waitModalClosed(page);
  const moduleState = await page.evaluate(() => {
    const module = SportsKB.state.nodes.find(node => node.id === SportsKB.ui.selectedNode);
    return {
      id: module?.id,
      title: module?.title,
      parentId: module?.parentId,
      domVisible: Boolean(module && document.querySelector(`.kb-tree-row[data-node-id="${module.id}"]`)),
      uniqueIds: new Set(SportsKB.state.nodes.map(node => node.id)).size === SportsKB.state.nodes.length,
    };
  });
  assert(moduleState.title === '浏览器测试独立模块' && moduleState.parentId === null, '单独新建模块未创建顶级节点');
  assert(moduleState.domVisible && moduleState.uniqueIds, '单独新建模块未即时显示或 ID 重复');

  // AI 生成体系并导入草稿
  await clickByText(page, '.kb-header-actions .kb-btn', '搭建体系');
  await clickByText(page, '#kbBuildMenu .kb-menu-item', '从资料生成体系');
  await waitModal(page);
  await page.evaluate(() => {
    document.getElementById('kbAIMaterial').value = '校本教材';
    document.getElementById('kbAIUnit').value = '排球垫球';
    document.getElementById('kbAIParent').value = 'kb-level2';
  });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '开始生成');
  await page.waitForFunction(() => document.getElementById('kbAIStream')?.textContent.includes('AI测试体系'), { timeout: 8000 });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '导入为草稿');
  await waitModalClosed(page);
  assert(await page.evaluate(() => SportsKB.state.nodes.some(node => node.title === 'AI测试体系' && node.review === '待核对')), 'AI 体系草稿未导入');

  // 卡片新建弹窗（图3布局）
  await page.click('[data-tab="cards"]');
  await new Promise(resolve => setTimeout(resolve, 250));
  await clickByText(page, '.kb-panel-head .kb-btn', '新建卡片');
  await waitModal(page);
  const form = await page.evaluate(() => {
    const pills = [...document.querySelectorAll('#kbCardTypes .kb-card-type-pill')];
    const active = pills.find(node => node.classList.contains('active'));
    return {
      title: document.querySelector('.kb-card-form-modal .modal-title')?.textContent,
      pills: pills.length,
      dots: pills.filter(node => node.querySelector('.kb-type-dot')).length,
      activeBg: active ? getComputedStyle(active).backgroundColor : '',
      fields: ['kbCardTitle', 'kbCardNode', 'kbCardBody', 'kbCardPoints', 'kbCardTags', 'kbCardSource', 'kbCardSafety', 'kbCardKeepOpen']
        .filter(id => document.getElementById(id)).length,
      strayFav: Boolean(document.getElementById('kbCardFav')),
      strayReview: Boolean(document.getElementById('kbCardReview')),
      hint: document.getElementById('kbCardTypeHint')?.textContent || '',
      placeholder: document.getElementById('kbCardBody')?.placeholder || '',
    };
  });
  assert(form.title === '新建知识卡片', '弹窗标题不符');
  assert(form.pills === 11 && form.dots === 11, '类型胶囊或圆点缺失');
  assert(form.activeBg === 'rgb(17, 18, 24)', '选中类型未黑底');
  assert(form.fields === 8, `表单字段缺失：${form.fields}`);
  assert(!form.strayFav && !form.strayReview, '弹窗仍有孤立收藏/待核对复选框');
  assert(form.hint.includes('一行一条') && form.placeholder.includes('如：'), '类型说明或占位缺失');
  await page.screenshot({ path: 'tests/e2e/knowledge-base-card-form.png', fullPage: true });

  const beforeType = await page.evaluate(() => ({
    placeholder: document.getElementById('kbCardBody').placeholder,
    hint: document.getElementById('kbCardTypeHint').textContent,
  }));
  await page.evaluate(() => {
    [...document.querySelectorAll('#kbCardTypes .kb-card-type-pill')]
      .find(node => node.dataset.type === '安全提示')?.click();
  });
  const afterType = await page.evaluate(() => ({
    placeholder: document.getElementById('kbCardBody').placeholder,
    hint: document.getElementById('kbCardTypeHint').textContent,
    active: document.querySelector('#kbCardTypes .kb-card-type-pill.active')?.dataset.type,
  }));
  assert(afterType.active === '安全提示'
    && afterType.placeholder !== beforeType.placeholder && afterType.hint !== beforeType.hint,
  '切换类型未更新占位与说明');

  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '保存');
  assert(await page.evaluate(() => Boolean(document.querySelector('.kb-card-form-modal'))), '必填校验不应关闭弹窗');

  const nodeId = await page.evaluate(() => document.querySelector('#kbCardNode option')?.value || '');
  await page.evaluate(id => {
    document.getElementById('kbCardTitle').value = '浏览器测试卡片';
    document.getElementById('kbCardBody').value = '垫球时双臂夹紧，注意保持安全间隔。';
    document.getElementById('kbCardNode').value = id;
    document.getElementById('kbCardPoints').value = '两人一组练习';
    document.getElementById('kbCardSource').value = '教材 P108';
  }, nodeId);
  await page.evaluate(() => { document.getElementById('kbCardKeepOpen').checked = true; });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '保存');
  const kept = await page.evaluate(() => ({
    stillOpen: Boolean(document.querySelector('.kb-card-form-modal')),
    title: document.getElementById('kbCardTitle')?.value,
    body: document.getElementById('kbCardBody')?.value,
    node: document.getElementById('kbCardNode')?.value,
    type: document.querySelector('#kbCardTypes .kb-card-type-pill.active')?.dataset.type,
    card: SportsKB.state.cards.find(card => card.title === '浏览器测试卡片'),
  }));
  assert(kept.stillOpen && !kept.title && !kept.body, '连续新建未清空字段或弹窗被关闭');
  assert(kept.node === nodeId && kept.type === '安全提示', '连续新建未保留知识点与类型');
  assert(kept.card && !kept.card.favorite && kept.card.type === '安全提示', '新卡片未保存或默认状态错误');

  await page.evaluate(() => {
    document.getElementById('kbCardTitle').value = '浏览器测试卡片二';
    document.getElementById('kbCardBody').value = '垫球练习两分钟。';
    document.getElementById('kbCardKeepOpen').checked = false;
  });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '保存');
  await waitModalClosed(page);
  assert(await page.evaluate(() => SportsKB.state.cards.some(card => card.title === '浏览器测试卡片二')), '第二张卡片未保存');

  const starBefore = await page.evaluate(() => {
    const card = SportsKB.state.cards.find(item => item.title === '浏览器测试卡片');
    return { id: card.id, favorite: card.favorite };
  });
  await page.evaluate(() => {
    const article = [...document.querySelectorAll('.kb-card')]
      .find(node => node.querySelector('.kb-card-title')?.textContent === '浏览器测试卡片');
    article?.querySelector('.kb-card-star')?.click();
  });
  const starAfter = await page.evaluate(id => ({
    favorite: SportsKB.state.cards.find(card => card.id === id)?.favorite,
    active: Boolean([...document.querySelectorAll('.kb-card')]
      .find(node => node.querySelector('.kb-card-title')?.textContent === '浏览器测试卡片')
      ?.querySelector('.kb-card-star.active')),
  }), starBefore.id);
  assert(!starBefore.favorite && starAfter.favorite && starAfter.active, '卡片右上角星标收藏失败');

  await page.evaluate(() => {
    const card = SportsKB.state.cards.find(item => item.title === '浏览器测试卡片二');
    SportsKB.openCardModal(card.id);
  });
  await waitModal(page);
  const editForm = await page.evaluate(() => ({
    title: document.querySelector('.kb-card-form-modal .modal-title')?.textContent,
    cardTitle: document.getElementById('kbCardTitle')?.value,
    points: document.getElementById('kbCardPoints')?.value,
    source: document.getElementById('kbCardSource')?.value,
    keepOpen: Boolean(document.getElementById('kbCardKeepOpen')),
  }));
  assert(editForm.title === '编辑知识卡片' && editForm.cardTitle === '浏览器测试卡片二', '编辑未回填');
  assert(!editForm.keepOpen, '编辑弹窗不应显示连续新建');
  await page.evaluate(() => { document.getElementById('kbCardTitle').value = '浏览器测试卡片二已编辑'; });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '保存');
  await waitModalClosed(page);
  assert(await page.evaluate(() => SportsKB.state.cards.some(card => card.title === '浏览器测试卡片二已编辑')), '编辑保存失败');

  await page.evaluate(() => {
    const card = SportsKB.state.cards.find(item => item.title === '浏览器测试卡片');
    SportsKB.openCard(card.id);
  });
  await waitModal(page);
  const cardDetail = await page.evaluate(() => ({
    text: document.querySelector('.kb-card-detail-modal .modal-body')?.textContent || '',
    actions: [...document.querySelectorAll('.kb-card-detail-modal .modal-footer *')].map(node => node.textContent).join('|'),
    overlays: document.querySelectorAll('.modal-overlay').length,
    detailModals: document.querySelectorAll('.kb-card-detail-modal').length,
  }));
  assert(cardDetail.text.includes('浏览器测试卡片'), '卡片详情未显示');
  assert(cardDetail.actions.includes('拿去备课') && cardDetail.actions.includes('关联训练计划'), '卡片联动按钮缺失');
  assert(cardDetail.overlays === 1 && cardDetail.detailModals === 1, '详情弹窗应只有一个');
  await page.click('.kb-card-detail-modal .modal-close');
  await waitModalClosed(page);

  // 从第一张开始验证单例弹窗翻页
  const totalCards = await page.evaluate(() => SportsKB.filteredCards().length);
  await page.evaluate(() => SportsKB.openCard(SportsKB.filteredCards()[0].id));
  await waitModal(page);
  const firstPage = await page.evaluate(() => ({
    overlays: document.querySelectorAll('.modal-overlay').length,
    page: document.querySelector('.kb-card-page')?.textContent.trim(),
    prevDisabled: document.querySelector('[data-card-step="-1"]')?.disabled,
    nextDisabled: document.querySelector('[data-card-step="1"]')?.disabled,
    title: document.querySelector('.kb-card-detail-title')?.textContent,
  }));
  assert(firstPage.overlays === 1, '首张详情弹窗应只有一个');
  assert(firstPage.page === `1 / ${totalCards}`, `首页页码不符：${firstPage.page}`);
  assert(firstPage.prevDisabled === true && firstPage.nextDisabled === false, '首页边界按钮状态不符');

  for (let i = 0; i < 3; i += 1) {
    await page.click('[data-card-step="1"]:not([disabled])');
  }
  const afterNext = await page.evaluate(() => ({
    overlays: document.querySelectorAll('.modal-overlay').length,
    detailModals: document.querySelectorAll('.kb-card-detail-modal').length,
    title: document.querySelector('.kb-card-detail-title')?.textContent,
    body: document.querySelector('.kb-card-detail-body')?.textContent,
    page: document.querySelector('.kb-card-page')?.textContent.trim(),
    cardId: SportsKB.cardDetail?.cardId,
    footerHasCurrentId: document.querySelector('.kb-card-detail-modal .modal-footer')?.innerHTML.includes(SportsKB.cardDetail.cardId),
  }));
  assert(afterNext.overlays === 1 && afterNext.detailModals === 1, '翻页后不应叠加新弹窗');
  assert(afterNext.page === `4 / ${totalCards}`, `翻页页码不符：${afterNext.page}`);
  assert(afterNext.title !== firstPage.title && Boolean(afterNext.body), '标题与正文应在同一弹窗内变化');
  assert(afterNext.footerHasCurrentId, '底部按钮未绑定当前卡片 id');
  await page.screenshot({ path: 'tests/e2e/knowledge-base-card-detail-single.png', fullPage: true });

  await page.click('[data-card-step="-1"]:not([disabled])');
  const afterPrev = await page.evaluate(() => document.querySelector('.kb-card-page')?.textContent.trim());
  assert(afterPrev === `3 / ${totalCards}`, `上一张页码未同步：${afterPrev}`);

  await page.keyboard.press('ArrowRight');
  const afterKey = await page.evaluate(() => ({
    page: document.querySelector('.kb-card-page')?.textContent.trim(),
    overlays: document.querySelectorAll('.modal-overlay').length,
  }));
  assert(afterKey.page === `4 / ${totalCards}` && afterKey.overlays === 1, '键盘右翻页异常');

  await page.evaluate(() => {
    for (let guard = 0; guard < 100; guard += 1) {
      const button = document.querySelector('[data-card-step="1"]');
      if (!button || button.disabled) break;
      button.click();
    }
  });
  const atLast = await page.evaluate(() => ({
    page: document.querySelector('.kb-card-page')?.textContent.trim(),
    nextDisabled: document.querySelector('[data-card-step="1"]')?.disabled,
    overlays: document.querySelectorAll('.modal-overlay').length,
  }));
  assert(atLast.page === `${totalCards} / ${totalCards}` && atLast.nextDisabled, '末页边界状态不符');
  assert(atLast.overlays === 1, '翻到末页仍应只有一个弹窗');

  const favBefore = await page.evaluate(() => {
    const id = SportsKB.cardDetail.cardId;
    return { id, favorite: SportsKB.state.cards.find(card => card.id === id).favorite };
  });
  await page.evaluate(() => {
    [...document.querySelectorAll('.kb-card-detail-modal .modal-footer .kb-btn')]
      .find(button => button.textContent.includes('收藏'))?.click();
  });
  const favAfter = await page.evaluate(id => ({
    favorite: SportsKB.state.cards.find(card => card.id === id)?.favorite,
    overlays: document.querySelectorAll('.modal-overlay').length,
    label: [...document.querySelectorAll('.kb-card-detail-modal .modal-footer .kb-btn')]
      .find(button => button.textContent.includes('收藏'))?.textContent,
  }), favBefore.id);
  assert(favAfter.favorite !== favBefore.favorite, '收藏按钮未作用于当前卡片');
  assert(favAfter.overlays === 1, '收藏后不应新建弹窗');
  assert(favAfter.label.includes(favAfter.favorite ? '取消收藏' : '收藏'), '收藏状态文案未同步');

  await page.click('.kb-card-detail-modal .modal-close');
  await waitModalClosed(page);
  assert(await page.evaluate(() => SportsKB.cardDetail === null), '关闭后应清理卡片详情状态');
  await page.evaluate(() => SportsKB.openCard(SportsKB.filteredCards()[0].id));
  await waitModal(page);
  const reopened = await page.evaluate(() => ({
    overlays: document.querySelectorAll('.modal-overlay').length,
    page: document.querySelector('.kb-card-page')?.textContent.trim(),
  }));
  assert(reopened.overlays === 1 && reopened.page === `1 / ${totalCards}`, '关闭重开详情异常');
  await page.click('.kb-card-detail-modal .modal-close');
  await waitModalClosed(page);

  // 左侧树搜索：连续输入不丢焦点
  await page.click('[data-tab="system"]');
  await new Promise(resolve => setTimeout(resolve, 200));
  await page.click('#kbSearch');
  await page.type('#kbSearch', '排球');
  await new Promise(resolve => setTimeout(resolve, 320));
  const treeSearch = await page.evaluate(() => {
    const input = document.getElementById('kbSearch');
    return {
      value: input?.value,
      focused: document.activeElement === input,
      caret: input?.selectionStart,
      rows: document.querySelectorAll('#kbTree .kb-tree-row').length,
    };
  });
  assert(treeSearch.value === '排球' && treeSearch.focused, '左侧搜索框连续输入后焦点丢失');
  assert(treeSearch.caret === 2, `左侧搜索框光标位置异常：${treeSearch.caret}`);
  assert(treeSearch.rows > 0, '搜索后树无匹配节点');
  await page.screenshot({ path: 'tests/e2e/knowledge-base-tree-search.png', fullPage: true });

  await page.evaluate(() => {
    const input = document.getElementById('kbSearch');
    input.value = '';
    SportsKB.updateSearch('search', '');
  });
  await new Promise(resolve => setTimeout(resolve, 300));
  const treeRestored = await page.evaluate(() => ({
    rows: document.querySelectorAll('#kbTree .kb-tree-row').length,
    focused: document.activeElement === document.getElementById('kbSearch'),
    value: document.getElementById('kbSearch')?.value,
  }));
  assert(treeRestored.rows > 0 && treeRestored.focused && treeRestored.value === '', '清空搜索后树或焦点未恢复');

  // 顶部搜索按钮：事件委托 + 全局搜索弹窗
  const searchBtn = await page.evaluate(() => {
    const btn = document.querySelector('[data-action="global-search"]');
    const rect = btn?.getBoundingClientRect();
    const at = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
    return {
      exists: Boolean(btn),
      disabled: Boolean(btn?.disabled),
      hit: Boolean(at && (at === btn || btn.contains(at))),
    };
  });
  assert(searchBtn.exists && !searchBtn.disabled && searchBtn.hit, '顶部搜索按钮不可点击或被遮挡');
  await page.click('[data-action="global-search"]');
  await waitModal(page);
  const globalSearch = await page.evaluate(() => ({
    title: document.querySelector('.kb-global-search-modal .modal-title')?.textContent,
    hasInput: Boolean(document.getElementById('kbGlobalSearchInput')),
    empty: document.getElementById('kbGlobalSearchResults')?.textContent || '',
  }));
  assert(globalSearch.title === '搜索知识库' && globalSearch.hasInput, '全局搜索弹窗未打开');
  assert(globalSearch.empty.includes('输入关键词'), '全局搜索初始提示缺失');
  await page.type('#kbGlobalSearchInput', '垫球');
  const globalResults = await page.evaluate(() => document.querySelectorAll('.kb-global-item').length);
  assert(globalResults > 0, '全局搜索无结果');
  await page.screenshot({ path: 'tests/e2e/knowledge-base-global-search.png', fullPage: true });
  await page.click('.kb-global-search-modal .modal-close');
  await waitModalClosed(page);

  // 掌握情况：真实体测汇总 + 抽查记录
  await page.click('[data-tab="mastery"]');
  await new Promise(resolve => setTimeout(resolve, 250));
  const masteryText = await page.evaluate(() => document.getElementById('kbTabContent').textContent);
  assert(masteryText.includes('三年级2班'), '未读取班级体测数据');
  assert(masteryText.includes('立定跳远'), '未显示弱项项目');
  assert(masteryText.includes('王队员'), '未读取校队队员');
  await clickByText(page, '.kb-panel-head .kb-btn', '课堂技能抽查');
  await waitModal(page);
  await page.evaluate(() => {
    document.getElementById('kbCheckDate').value = SportsKB.today();
    document.getElementById('kbCheckType').value = 'class';
    document.getElementById('kbCheckTarget').value = '三年级2班';
    document.getElementById('kbCheckItem').value = '立定跳远';
    document.getElementById('kbCheckStatus').value = '未达标';
    document.getElementById('kbCheckNote').value = '落地缓冲需加强';
  });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '保存');
  await waitModalClosed(page);
  assert(await page.evaluate(() => SportsKB.state.checks.length === 1), '抽查记录未保存');

  // 工作手册：统一新建入口与类型表单
  await page.click('[data-tab="manual"]');
  await new Promise(resolve => setTimeout(resolve, 250));
  const manualEntry = await page.evaluate(() => ({
    headerNew: [...document.querySelectorAll('.kb-header-actions button')].filter(node => node.textContent.includes('新建')).length,
    headNew: [...document.querySelectorAll('.kb-manual-head button')].filter(node => node.textContent.includes('新建')).length,
    headerCard: [...document.querySelectorAll('.kb-header-actions button')].some(node => node.textContent.includes('新建卡片')),
  }));
  assert(manualEntry.headerNew === 1 && manualEntry.headNew === 0 && !manualEntry.headerCard, '工作手册新建入口未统一');
  const sidebar = await page.evaluate(() => ({
    titles: [...document.querySelectorAll('.kb-side-group-title')].map(node => node.textContent.trim()),
    categories: [...document.querySelectorAll('.kb-manual-side .kb-side-item')].map(node => node.textContent.trim()),
  }));
  assert(sidebar.titles.join(',') === '记录和文稿,资料', '左侧分组标题不符');
  assert(sidebar.categories.some(text => text.includes('家校沟通记录')) && sidebar.categories.some(text => text.includes('职称评审/继续教育')), '体育适配分类缺失');
  await page.screenshot({ path: MANUAL_SIDEBAR_SHOT });
  await page.evaluate(() => SportsKB.setManualCategory('我的成果'));
  assert(await page.evaluate(() => SportsKB.ui.manualCategory === '我的成果'), '分类点击未生效');
  await page.evaluate(() => SportsKB.setManualCategory('全部资料'));

  await clickByText(page, '.kb-header-actions .kb-btn', '＋ 新建 ▾');
  await page.waitForFunction(() => document.querySelector('#kbNewMenu')?.classList.contains('open'), { timeout: 4000 });
  const typeMenu = await page.evaluate(() => ({
    title: document.querySelector('#kbNewMenu .kb-menu-group-title')?.textContent || '',
    special: [...document.querySelectorAll('#kbNewMenu .kb-menu-group-title')].some(node => node.textContent.includes('专项记录')),
    items: [...document.querySelectorAll('#kbNewMenu [data-type]')].map(node => node.dataset.type),
    formOpen: Boolean(document.querySelector('.modal-overlay.show')),
  }));
  assert(typeMenu.title.includes('基础类型') && typeMenu.special && !typeMenu.formOpen, '类型选择菜单不符');
  assert(typeMenu.items.join(',') === '要点,流程,清单,模板,文稿,记录,计划/总结,成果', '类型菜单缺少专项类型');
  await page.screenshot({ path: MANUAL_MENU_SHOT });
  await page.keyboard.press('Escape');
  await new Promise(resolve => setTimeout(resolve, 80));
  assert(!(await page.evaluate(() => document.querySelector('#kbNewMenu')?.classList.contains('open'))), 'Esc 未关闭新建菜单');

  await page.evaluate(() => {
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'test-admin');
    Auth.refresh();
  });
  await openManualType(page, '要点');
  const basicModal = await page.evaluate(() => ({
    title: document.querySelector('.kb-modal .modal-title')?.textContent || '',
    pills: [...document.querySelectorAll('#kbManualFormTypes .kb-pill')].map(node => node.dataset.type),
    active: document.querySelector('#kbManualFormTypes .kb-pill.active')?.dataset.type || '',
    activeBlack: getComputedStyle(document.querySelector('#kbManualFormTypes .kb-pill.active')).backgroundColor,
    hint: document.querySelector('.kb-type-hint')?.textContent || '',
    noFavCheckbox: !document.querySelector('.kb-check-row, #kbManualFav'),
    footer: [...document.querySelectorAll('.kb-manual-modal .modal-footer .btn')].map(node => node.textContent.trim()),
  }));
  assert(basicModal.title === '新建资料', '基础类型弹窗标题不符');
  assert(basicModal.pills.join(',') === '要点,流程,清单,模板,文稿' && basicModal.active === '要点', '类型胶囊不符');
  assert(basicModal.activeBlack.includes('17, 18, 24'), '选中类型不是黑底');
  assert(basicModal.hint.includes('要求、条件、注意事项'), '类型说明不符');
  assert(basicModal.noFavCheckbox, '工作手册弹窗仍有收藏复选框');
  assert(basicModal.footer.join(',') === '取消,保存', `底部按钮不符：${basicModal.footer.join(',')}`);
  await page.screenshot({ path: MANUAL_BASIC_MODAL_SHOT });
  await page.evaluate(() => {
    localStorage.removeItem('isAdmin');
    localStorage.removeItem('pe_admin_password');
    Auth.refresh();
  });
  await page.evaluate(() => {
    document.getElementById('kbManualTitle').value = '切换测试标题';
    document.getElementById('kbManualCategory').value = '器材场地检查';
    [...document.querySelectorAll('#kbManualFormTypes .kb-pill')].find(node => node.dataset.type === '流程')?.click();
  });
  await waitModal(page);
  const switched = await page.evaluate(() => ({
    type: document.getElementById('kbManualType')?.value,
    title: document.getElementById('kbManualTitle')?.value,
    category: document.getElementById('kbManualCategory')?.value,
    placeholder: document.getElementById('kbManualContent')?.placeholder || '',
  }));
  assert(switched.type === '流程' && switched.title === '切换测试标题' && switched.category === '器材场地检查', '弹窗内切换类型未保留字段');
  assert(switched.placeholder.includes('步骤名'), '切换类型后占位符未更新');
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '取消');
  await waitModalClosed(page);

  await openManualType(page, '清单');
  await page.evaluate(() => {
    document.getElementById('kbManualTitle').value = '浏览器测试清单';
    document.getElementById('kbManualCategory').value = '器材场地检查';
    document.getElementById('kbManualContent').value = Array.from({ length: 12 }, (_, index) => `- 检查项 ${index + 1}`).join('\n');
    document.getElementById('kbManualDue').value = SportsKB.today(3);
  });
  await saveManual(page);
  const checklistState = await page.evaluate(() => {
    const item = SportsKB.state.manual.find(entry => entry.title === '浏览器测试清单');
    return { id: item?.id, type: item?.type, items: item?.items?.length || 0, progress: item?.progress };
  });
  assert(checklistState.type === '清单' && checklistState.items === 12 && checklistState.progress === 0, '清单未按条保存');

  const manualFavBefore = await page.evaluate(() => SportsKB.manualCounts('收藏'));
  assert(await page.evaluate(id => {
    const item = SportsKB.state.manual.find(entry => entry.id === id);
    const row = [...document.querySelectorAll('.kb-manual-row')]
      .find(node => node.querySelector('.kb-manual-title')?.textContent === '浏览器测试清单');
    return item && !item.favorite && row?.querySelector('.kb-manual-star')?.textContent.trim() === '☆';
  }, checklistState.id), '新建资料默认未收藏且星标为空心');
  await page.evaluate(id => {
    const row = [...document.querySelectorAll('.kb-manual-row')]
      .find(node => node.querySelector('.kb-manual-title')?.textContent === '浏览器测试清单');
    row?.querySelector('.kb-manual-star')?.click();
  }, checklistState.id);
  assert(await page.evaluate((id, before) => {
    const item = SportsKB.state.manual.find(entry => entry.id === id);
    const row = [...document.querySelectorAll('.kb-manual-row')]
      .find(node => node.querySelector('.kb-manual-title')?.textContent === '浏览器测试清单');
    const stored = window.Store?.read('pe_sports_kb_v1', {})?.manual || [];
    return item?.favorite && row?.querySelector('.kb-manual-star')?.textContent.trim() === '★'
      && SportsKB.manualCounts('收藏') === before + 1
      && stored.some(entry => entry.id === id && entry.favorite);
  }, checklistState.id, manualFavBefore), '星标收藏、计数与 Store 持久化失败');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.SportsKB);
  await page.evaluate(() => SportsKB.setTab('manual'));
  assert(await page.evaluate(id => {
    const item = SportsKB.state.manual.find(entry => entry.id === id);
    const row = [...document.querySelectorAll('.kb-manual-row')]
      .find(node => node.querySelector('.kb-manual-title')?.textContent === '浏览器测试清单');
    return item?.favorite && row?.querySelector('.kb-manual-star')?.textContent.trim() === '★';
  }, checklistState.id), '刷新后收藏状态未保留');
  await page.evaluate(id => SportsKB.toggleManualFav(id), checklistState.id);

  await page.evaluate(id => {
    for (let index = 0; index < 4; index += 1) SportsKB.toggleManualItem(id, index);
  }, checklistState.id);
  assert(await page.evaluate(id => {
    const item = SportsKB.state.manual.find(entry => entry.id === id);
    const stored = window.Store?.read('pe_sports_kb_v1', {})?.manual || [];
    return item?.progress === 33 && item.items.filter(entry => entry.done).length === 4
      && stored.some(entry => entry.id === id && entry.items.filter(row => row.done).length === 4);
  }, checklistState.id), '清单勾选状态未持久化');
  await page.evaluate(id => {
    document.getElementById(`kbManualBody-${id}`).style.display = 'block';
  }, checklistState.id);
  const checklistDetail = await page.evaluate(id => ({
    progressText: document.querySelector(`#kbManualBody-${id} .kb-manual-progress-label`)?.textContent || '',
    doneRows: document.querySelectorAll(`#kbManualBody-${id} .kb-check-item.done`).length,
    barWidth: document.querySelector(`#kbManualBody-${id} .kb-progress span`)?.style.width || '',
    actions: document.querySelector(`#kbManualBody-${id} .kb-check-actions`)?.textContent || '',
  }), checklistState.id);
  assert(checklistDetail.progressText.includes('4/12') && checklistDetail.doneRows === 4 && checklistDetail.barWidth === '33%', '清单详情进度不符');
  assert(checklistDetail.actions.includes('全部重置') && checklistDetail.actions.includes('办完了'), '清单快捷操作缺失');

  for (const [type, title, content] of [
    ['要点', '浏览器测试要点', '第一条\n第二条'],
    ['流程', '浏览器测试流程',
      '看文件：读当年的评审通知和标准，对照条件逐条自查\n个人申报：提交申报表和业绩材料\n学校推荐：述职、民主测评、校内公示\n主管部门审核：教育、人社部门审核材料\n评审：有问题要说课、答辩，然后评委会评审\n公示：评审结果公示\n发文聘任：下发任职资格文件，学校按岗位聘任'],
    ['模板', '浏览器测试模板', '# 模板标题\n- 模板条目'],
    ['文稿', '浏览器测试文稿', '# 文稿\n一、班级情况\n- 列表项\n**重点**'],
  ]) {
    await openManualType(page, type);
    await page.evaluate((title, content) => {
      document.getElementById('kbManualTitle').value = title;
      document.getElementById('kbManualContent').value = content;
    }, title, content);
    await saveManual(page);
    assert(await page.evaluate(title => SportsKB.state.manual.some(item => item.title === title), title), `${type} 未保存`);
  }
  const flowDetail = await page.evaluate(() => {
    const item = SportsKB.state.manual.find(entry => entry.title === '浏览器测试流程');
    const html = SportsKB.manualDetailHTML(item);
    return {
      steps: item?.steps?.length || 0,
      firstDesc: item?.steps?.[0]?.desc || '',
      markers: (html.match(/kb-timeline-index/g) || []).length,
      hasTimeline: html.includes('kb-timeline'),
    };
  });
  assert(flowDetail.steps === 7 && flowDetail.firstDesc.includes('读当年的评审通知'), '流程未解析为步骤数组');
  assert(flowDetail.hasTimeline && flowDetail.markers === 7, '流程详情未显示 1→7 时间线');

  const rowDisplay = await page.evaluate(() => {
    const titleOf = name => [...document.querySelectorAll('.kb-manual-row')]
      .find(row => row.querySelector('.kb-manual-title')?.textContent === name);
    const titles = ['浏览器测试要点', '浏览器测试流程', '浏览器测试模板', '浏览器测试文稿'];
    return {
      nonChecklistBars: titles.map(title => titleOf(title)?.querySelectorAll('.kb-manual-summary .kb-progress').length || 0),
      flowSteps: titleOf('浏览器测试流程')?.querySelector('.kb-manual-steps')?.textContent || '',
      checklistBars: titleOf('浏览器测试清单')?.querySelectorAll('.kb-manual-summary .kb-progress').length || 0,
      checklistText: titleOf('浏览器测试清单')?.querySelector('.kb-manual-progress-text')?.textContent || '',
    };
  });
  assert(rowDisplay.nonChecklistBars.every(count => count === 0), '非清单列表行仍显示进度条');
  assert(rowDisplay.flowSteps.includes('7 步'), '流程列表行未显示 N 步');
  assert(rowDisplay.checklistBars === 1 && rowDisplay.checklistText.includes('4/12'), `清单进度条或完成比例缺失：${JSON.stringify(rowDisplay)}`);

  const fontSizes = await page.evaluate(() => {
    const docRow = [...document.querySelectorAll('.kb-manual-row')]
      .find(row => row.querySelector('.kb-manual-title')?.textContent === '浏览器测试文稿');
    const markdown = docRow?.querySelector('.kb-markdown');
    const heading = markdown?.querySelector('h4');
    const timeline = document.querySelector('.kb-timeline-body p');
    const check = document.querySelector('.kb-check-item');
    return {
      markdown: markdown ? getComputedStyle(markdown).fontSize : '',
      markdownLine: markdown ? getComputedStyle(markdown).lineHeight : '',
      heading: heading ? getComputedStyle(heading).fontSize : '',
      headingText: heading?.textContent || '',
      timeline: timeline ? getComputedStyle(timeline).fontSize : '',
      check: check ? getComputedStyle(check).fontSize : '',
    };
  });
  assert(fontSizes.markdown === '15px' && parseFloat(fontSizes.markdownLine) >= 26, '文稿正文字号或行高未放大');
  assert(fontSizes.heading === '16px' && fontSizes.headingText.includes('一、班级情况'), '中文小标题未放大渲染');
  assert(fontSizes.timeline === '14px' && fontSizes.check === '14px', '步骤/要点/清单文字未放大');

  await openManualType(page, '计划/总结');
  assert((await page.evaluate(() => document.querySelector('.kb-modal .modal-title')?.textContent || '')).includes('新建计划 / 总结'), '计划/总结弹窗标题不符');
  await page.evaluate(() => {
    [...document.querySelectorAll('#kbManualSubTypes .kb-pill')].find(node => node.dataset.value === '总结')?.click();
    document.getElementById('kbManualTerm').value = '2026—2027 学年 第一学期';
    document.getElementById('kbManualTitle').value = '浏览器测试学期总结';
    document.getElementById('kbManualContent').value = '# 学期总结\n- 完成校队训练';
  });
  await saveManual(page);
  assert(await page.evaluate(() => SportsKB.state.manual.some(item => item.title === '浏览器测试学期总结' && item.subType === '总结' && item.term.includes('2026'))), '计划/总结未保存');

  await openManualType(page, '成果');
  assert((await page.evaluate(() => document.querySelector('.kb-modal .modal-title')?.textContent || '')).includes('记一项成果'), '成果弹窗标题不符');
  await page.evaluate(() => {
    [...document.querySelectorAll('#kbManualAchievementCategories .kb-pill')].find(node => node.dataset.value === '校队成果')?.click();
    [...document.querySelectorAll('#kbManualLevels .kb-pill')].find(node => node.dataset.value === '市级')?.click();
    document.getElementById('kbManualTitle').value = '浏览器测试成果';
    document.getElementById('kbManualAchievementTime').value = '2026-12';
    document.getElementById('kbManualRank').value = '二等奖';
    document.getElementById('kbManualIssuer').value = '市教育局';
    document.getElementById('kbCertificateData').value = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  });
  await saveManual(page);
  assert(await page.evaluate(() => SportsKB.state.manual.some(item => item.title === '浏览器测试成果'
    && item.achievementCategory === '校队成果' && item.level === '市级' && item.image.startsWith('data:image/'))), '成果或证书图片未保存');

  // 编辑成果 → 移除照片 → 保存
  const achievementId = await page.evaluate(() =>
    SportsKB.state.manual.find(item => item.title === '浏览器测试成果').id);
  await page.evaluate(id => SportsKB.openManualModal(id), achievementId);
  await waitModal(page);
  assert(await page.evaluate(() => Boolean(document.querySelector('.kb-certificate-preview img'))),
    '编辑弹窗未回填证书照片');
  await clickByText(page, '.kb-certificate-upload .kb-btn', '移除图片');
  assert(await page.evaluate(() => !document.querySelector('.kb-certificate-preview img')
    && document.getElementById('kbCertificateData').value === ''), '移除照片未清空表单字段');
  await saveManual(page);
  assert(await page.evaluate(id => {
    const item = SportsKB.state.manual.find(entry => entry.id === id);
    return item && !item.image && !item.photo && !item.photoDataUrl;
  }, achievementId), '保存后成果照片字段未清空');
  await page.evaluate(() => SportsKB.setManualCategory('我的成果'));
  await new Promise(resolve => setTimeout(resolve, 180));
  assert(await page.evaluate(() => {
    const row = [...document.querySelectorAll('.kb-achievement-table tbody tr')]
      .find(node => node.textContent.includes('浏览器测试成果'));
    return row && !row.querySelector('.kb-achievement-thumb');
  }), '列表仍显示旧证书照片');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.SportsKB && document.querySelector('.kb-page'));
  await page.evaluate(() => SportsKB.setManualCategory('我的成果'));
  await new Promise(resolve => setTimeout(resolve, 200));
  const afterReload = await page.evaluate(id => {
    const item = SportsKB.state.manual.find(entry => entry.id === id);
    const row = [...document.querySelectorAll('.kb-achievement-table tbody tr')]
      .find(node => node.textContent.includes('浏览器测试成果'));
    return {
      exists: Boolean(item), image: item?.image || '', photo: item?.photo || '',
      rowFound: Boolean(row), thumb: row?.querySelector('.kb-achievement-thumb')?.getAttribute('src') || '',
    };
  }, achievementId);
  assert(afterReload.exists && !afterReload.image && !afterReload.photo
    && (!afterReload.rowFound || !afterReload.thumb),
  `刷新后旧证书照片复活：${JSON.stringify(afterReload)}`);

  await page.evaluate(() => SportsKB.setTab('manual'));
  await new Promise(resolve => setTimeout(resolve, 120));
  await openManualType(page, '记录');
  await page.evaluate(() => {
    document.getElementById('kbManualRecordDate').value = SportsKB.today();
    document.getElementById('kbManualRecordTarget').value = '五年级2班 王队员';
    document.getElementById('kbManualRecordTopic').value = '训练状态反馈';
    document.getElementById('kbManualContent').value = '垫球稳定性有进步。';
    document.getElementById('kbManualRecordFollowup').value = '下周增加移动垫球。';
  });
  await saveManual(page);
  assert(await page.evaluate(() => SportsKB.state.manual.some(item => item.type === '记录' && item.recordTarget.includes('王队员'))), '记录未保存');

  // 专项页：我的成果
  await page.evaluate(() => SportsKB.setManualCategory('我的成果'));
  await new Promise(resolve => setTimeout(resolve, 160));
  const achievementView = await page.evaluate(() => ({
    table: Boolean(document.querySelector('.kb-achievement-table')),
    buttons: [...document.querySelectorAll('.kb-special-actions .kb-btn')].map(node => node.textContent.trim()),
    pills: [...document.querySelectorAll('.kb-special-filters .kb-filter-pill')].map(node => node.textContent.trim()),
  }));
  assert(achievementView.table && achievementView.buttons.join(',') === '复制表格,打印,用这些成果写材料,＋ 记一项', '成果表格视图不符');
  assert(achievementView.pills.includes('全部类别') && achievementView.pills.includes('校队成果') && achievementView.pills.includes('近3年'), '成果筛选胶囊不符');
  await clickByText(page, '.kb-special-actions .kb-btn', '＋ 记一项');
  await waitModal(page);
  await page.evaluate(() => {
    [...document.querySelectorAll('#kbManualAchievementCategories .kb-pill')].find(node => node.dataset.value === '校队成果')?.click();
    document.getElementById('kbManualTitle').value = '专项页成果';
    document.getElementById('kbManualAchievementTime').value = '2026-10';
    document.getElementById('kbManualRank').value = '金牌';
  });
  await saveManual(page);
  assert(await page.evaluate(() => Boolean([...document.querySelectorAll('.kb-achievement-table tbody tr')]
    .find(row => row.textContent.includes('专项页成果')))), '专项页成果未出现在表格');
  await page.evaluate(() => SportsKB.setManualFilter('manualAchievementCategory', '教学比赛'));
  await new Promise(resolve => setTimeout(resolve, 120));
  assert(await page.evaluate(() => [...document.querySelectorAll('.kb-achievement-table tbody tr')]
    .every(row => row.textContent.includes('教学比赛') || row.textContent.includes('暂无成果'))), '成果类别筛选未生效');
  await page.evaluate(() => SportsKB.setManualFilter('manualAchievementCategory', '全部类别'));

  // 专项页：计划总结
  await page.evaluate(() => SportsKB.setManualCategory('计划总结'));
  await new Promise(resolve => setTimeout(resolve, 160));
  const planView = await page.evaluate(() => ({
    title: document.querySelector('.kb-special-head h2')?.textContent || '',
    aiCards: document.querySelectorAll('.kb-ai-card').length,
    button: [...document.querySelectorAll('.kb-special-actions .kb-btn')].map(node => node.textContent.trim()).join(','),
  }));
  assert(planView.title === '计划总结' && planView.aiCards === 2 && planView.button === '＋ 自己写一篇', `计划总结专用视图不符：${JSON.stringify(planView)}`);
  await clickByText(page, '.kb-ai-card', '教学工作总结 / 计划');
  await waitModal(page);
  assert((await page.evaluate(() => document.querySelector('.kb-modal .modal-title')?.textContent || '')).includes('AI 写教学总结'), '计划AI入口未打开');
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', '取消');
  await waitModalClosed(page);
  await clickByText(page, '.kb-special-actions .kb-btn', '＋ 自己写一篇');
  await waitModal(page);
  await page.evaluate(() => {
    document.getElementById('kbManualTerm').value = '2026—2027 学年 第一学期';
    document.getElementById('kbManualTitle').value = '专项页学期计划';
    document.getElementById('kbManualContent').value = '# 学期计划\n- 完成校队训练';
  });
  await saveManual(page);
  assert(await page.evaluate(() => SportsKB.state.manual.some(item => item.title === '专项页学期计划' && item.category === '计划总结')), '专项页计划未保存');

  // 专项页：谈心谈话 / 训练谈话
  await page.evaluate(() => SportsKB.setManualCategory('学生谈心/训练谈话'));
  await new Promise(resolve => setTimeout(resolve, 160));
  const talkView = await page.evaluate(() => ({
    title: document.querySelector('.kb-special-head h2')?.textContent || '',
    buttons: [...document.querySelectorAll('.kb-special-actions .kb-btn')].map(node => node.textContent.trim()).join(','),
    rows: document.querySelectorAll('.kb-record-row').length,
  }));
  assert(talkView.title.includes('谈心谈话') && talkView.buttons === '打印记录表,导出 Word,＋ 写一条', '谈话记录专用视图不符');
  await clickByText(page, '.kb-special-actions .kb-btn', '＋ 写一条');
  await waitModal(page);
  const talkForm = await page.evaluate(() => ({
    title: document.querySelector('.kb-modal .modal-title')?.textContent || '',
    target: Boolean(document.getElementById('kbManualRecordTarget')),
    notes: Boolean(document.getElementById('kbManualRecordAINotes')),
    aiButton: [...document.querySelectorAll('.modal-overlay.show .modal-footer .btn')].some(node => node.textContent.includes('AI 整理成记录')),
  }));
  assert(talkForm.title.includes('写一条谈心谈话记录') && talkForm.target && talkForm.notes && talkForm.aiButton, '谈话记录表单不符');
  await page.evaluate(() => {
    document.getElementById('kbManualRecordClass').value = '五年级2班';
    document.getElementById('kbManualRecordTarget').value = '测试队员';
    document.getElementById('kbManualRecordDate').value = SportsKB.today();
    document.getElementById('kbManualRecordAINotes').value = '训练出勤不足';
    document.getElementById('kbManualContent').value = '沟通了训练出勤。';
  });
  await clickByText(page, '.modal-overlay.show .modal-footer .btn', 'AI 整理成记录');
  await new Promise(resolve => setTimeout(resolve, 500));
  assert(await page.evaluate(() => document.getElementById('kbRecordAIStream')?.textContent.includes('草稿')), 'AI 整理未生成草稿');
  await saveManual(page);
  assert(await page.evaluate(() => SportsKB.state.manual.some(item => item.recordKind === 'talk' && item.recordTarget === '测试队员')), '专项页谈话记录未保存');

  // 专项页：家校沟通
  await page.evaluate(() => SportsKB.setManualCategory('家校沟通记录'));
  await new Promise(resolve => setTimeout(resolve, 160));
  const contactView = await page.evaluate(() => ({
    title: document.querySelector('.kb-special-head h2')?.textContent || '',
    buttons: [...document.querySelectorAll('.kb-special-actions .kb-btn')].map(node => node.textContent.trim()).join(','),
  }));
  assert(contactView.title.includes('家校沟通') && contactView.buttons === '打印记录表,导出 Word,＋ 记一条', '家校沟通专用视图不符');
  await clickByText(page, '.kb-special-actions .kb-btn', '＋ 记一条');
  await waitModal(page);
  await page.evaluate(() => {
    document.getElementById('kbManualRecordClass').value = '五年级2班';
    document.getElementById('kbManualRecordTarget').value = '测试学生';
    document.getElementById('kbManualRecordDate').value = SportsKB.today();
    document.getElementById('kbManualRecordMethod').value = '电话';
    document.getElementById('kbManualRecordTopic').value = '作业习惯';
    document.getElementById('kbManualContent').value = '电话沟通作业安排。';
    document.getElementById('kbManualRecordFollowup').value = '下周回访';
  });
  await saveManual(page);
  assert(await page.evaluate(() => SportsKB.state.manual.some(item => item.recordKind === 'contact' && item.recordMethod === '电话')), '专项页家校沟通未保存');

  // 刷新持久化
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.SportsKB && document.querySelector('.kb-page'));
  await new Promise(resolve => setTimeout(resolve, 500));
  const persisted = await page.evaluate(rootId => ({
    module: SportsKB.state.nodes.some(node => node.id === rootId),
    moduleFields: (() => {
      const node = SportsKB.state.nodes.find(item => item.id === rootId);
      return node?.subject === '体育' && node?.edition === '人教版';
    })(),
    ai: SportsKB.state.nodes.some(node => node.title === 'AI测试体系'),
    card: SportsKB.state.cards.some(card => card.title === '浏览器测试卡片'),
    check: SportsKB.state.checks.length,
    manual: SportsKB.state.manual.some(item => item.title === '浏览器测试清单'),
    manualTypes: ['要点', '流程', '清单', '模板', '文稿', '计划/总结', '成果', '记录']
      .every(type => SportsKB.state.manual.some(item => item.type === type)),
    checklistDone: (() => {
      const item = SportsKB.state.manual.find(entry => entry.title === '浏览器测试清单');
      return item?.items?.filter(entry => entry.done).length === 4;
    })(),
    specialPages: ['专项页成果', '专项页学期计划']
      .every(title => SportsKB.state.manual.some(item => item.title.includes(title)))
      && SportsKB.state.manual.some(item => item.recordTarget === '测试队员')
      && SportsKB.state.manual.some(item => item.recordTarget === '测试学生'),
  }), rootState.id);
  assert(Object.values(persisted).every(Boolean), `刷新后数据丢失：${JSON.stringify(persisted)}`);

  // 删除后强一致落库：刷新不应恢复
  await page.evaluate(() => {
    window.__kbDeleteWrites = [];
    const original = Store.writeCritical.bind(Store);
    Store.writeCritical = (key, value, options) => {
      window.__kbDeleteWrites.push({ key, options });
      return original(key, value, options);
    };
    window.confirm = () => true;
  });
  const deleted = await page.evaluate(() => {
    const card = SportsKB.state.cards.find(item => item.title === '浏览器测试卡片');
    const manual = SportsKB.state.manual.find(item => item.title === '浏览器测试清单');
    SportsKB.deleteCard(card.id);
    SportsKB.deleteManual(manual.id);
    return { cardId: card.id, manualId: manual.id };
  });
  const deleteWrites = await page.evaluate(() => window.__kbDeleteWrites);
  assert(deleteWrites.length === 2 && deleteWrites.every(item => item.key === 'pe_sports_kb_v1' && item.options?.label),
    `删除未走强一致写入：${JSON.stringify(deleteWrites)}`);
  await new Promise(resolve => setTimeout(resolve, 150));
  const beforeReload = await page.evaluate(ids => ({
    card: SportsKB.state.cards.some(item => item.id === ids.cardId),
    manual: SportsKB.state.manual.some(item => item.id === ids.manualId),
    rawCardCount: JSON.parse(localStorage.getItem('pe_sports_kb_v1') || '{}').cards?.length,
  }), deleted);
  assert(!beforeReload.card && !beforeReload.manual, `删除后内存数据未移除：${JSON.stringify(beforeReload)}`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.SportsKB && document.querySelector('.kb-page'));
  await new Promise(resolve => setTimeout(resolve, 400));
  const afterDelete = await page.evaluate(ids => ({
    card: SportsKB.state.cards.some(item => item.id === ids.cardId),
    manual: SportsKB.state.manual.some(item => item.id === ids.manualId),
    rawCardCount: JSON.parse(localStorage.getItem('pe_sports_kb_v1') || '{}').cards?.length,
    rawManualCount: JSON.parse(localStorage.getItem('pe_sports_kb_v1') || '{}').manual?.length,
  }), deleted);
  assert(!afterDelete.card && !afterDelete.manual, `删除后刷新又被恢复：${JSON.stringify(afterDelete)}`);

  // 导出知识包（不抛错即可，下载由浏览器处理）
  const exportOk = await page.evaluate(() => {
    try { SportsKB.exportPackage(); return true; } catch (error) { return false; }
  });
  assert(exportOk, '导出知识包失败');

  // 导入知识包恢复
  const importText = JSON.stringify({
    type: 'sports-kb-package', version: 1,
    nodes: [{ id: 'IMPORT-NODE', parentId: null, title: '导入恢复节点', type: 'module', tags: [], goal: '', aliases: [] }],
    cards: [], checks: [], manual: [],
  });
  await page.evaluate(text => {
    const input = document.getElementById('kbImportFile');
    const file = new File([text], 'kb.json', { type: 'application/json' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, importText);
  await page.waitForFunction(() => SportsKB.state.nodes.some(node => node.title === '导入恢复节点'), { timeout: 5000 });

  // 窄屏
  await page.setViewport({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.SportsKB && document.querySelector('.kb-page'));
  await new Promise(resolve => setTimeout(resolve, 400));
  const mobile = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    shellRight: Math.round(document.querySelector('.kb-page').getBoundingClientRect().right),
    scrollWidth: document.documentElement.scrollWidth,
    cards: document.querySelectorAll('.kb-tab').length,
  }));
  assert(mobile.shellRight <= mobile.innerWidth + 1, '知识库窄屏溢出');
  assert(mobile.scrollWidth <= mobile.innerWidth + 16, '整页窄屏溢出偏大');
  await page.screenshot({ path: MOBILE_SHOT, fullPage: true });

  // ===== 跨设备同步模拟：设备 A 写入 → 设备 B 从云端读取 =====
  const cloudSnapshot = await page.evaluate(() => {
    const kb = Store.read('pe_sports_kb_v1', null) || {
      version: 1,
      nodes: SportsKB.state.nodes,
      cards: SportsKB.state.cards,
      checks: SportsKB.state.checks,
      manual: SportsKB.state.manual,
      settings: {},
    };
    kb.nodes.push({
      id: 'kb-cross-device-node', parentId: null, title: '跨设备测试节点',
      type: 'level', goal: '验证跨设备', keyPoints: '', tags: [], aliases: [],
    });
    kb.cards.push({
      id: 'kb-cross-device-card', nodeId: 'kb-cross-device-node', type: '动作要领',
      title: '跨设备测试卡片', body: '设备 A 新增，验证云端同步。', tags: [],
    });
    Store.write('pe_sports_kb_v1', kb);
    return JSON.parse(localStorage.getItem('pe_sports_kb_v1'));
  });

  const contextB = await browser.createBrowserContext();
  const pageB = await contextB.newPage();
  await pageB.setViewport({ width: 1280, height: 900 });
  // 无痕设备 B：把设备 A 写入的云端快照作为同步结果注入本地缓存
  await pageB.evaluateOnNewDocument(snapshot => {
    localStorage.setItem('pe_sports_kb_v1', JSON.stringify(snapshot));
    localStorage.setItem('pe_guest_permissions_v1', JSON.stringify({
      enabled: true,
      modules: {
        home: true, sportsMeet: true, fitness: true, lessons: true, unitDesign: true,
        teamTraining: true, offlineResources: true, knowledgeBase: true,
        fitnessAssistant: true, aiAssistant: true, localWorkspace: true,
      },
      allowExport: true, allowPrint: true, allowAI: true, showHomeStats: true,
    }));
  }, cloudSnapshot);
  await pageB.goto(`${BASE}/knowledge-base.html`, { waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 800));
  const deviceB = await pageB.evaluate(() => ({
    node: SportsKB.state.nodes.some(node => node.id === 'kb-cross-device-node'),
    card: SportsKB.state.cards.some(card => card.id === 'kb-cross-device-card'),
    store: Boolean(Store.read('pe_sports_kb_v1', null)?.cards?.some(card => card.id === 'kb-cross-device-card')),
  }));
  assert(deviceB.node && deviceB.card && deviceB.store, '设备 B 未看到设备 A 的云端知识库数据');

  await pageB.goto(`${BASE}/ai-assistant.html`, { waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 800));
  const aiReport = await pageB.evaluate(() => AIAssistant.contextSourceReport());
  assert(aiReport.viaStore && aiReport.knowledge.nodes > 0 && aiReport.knowledge.cards > 0,
    '设备 B 的 AI 助手未读到知识库上下文');
  await pageB.screenshot({ path: 'tests/e2e/knowledge-base-cross-device.png', fullPage: true });
  await contextB.close();

  // 新设备 C：云端只有带 clearedAt 的空快照，不应出现默认/示例数据
  const contextC = await browser.createBrowserContext();
  const pageC = await contextC.newPage();
  let clearedPostPayload = '';
  let clearedCloudValue = {
    version: 1, nodes: [], cards: [], checks: [], manual: [], settings: {},
    meta: { clearedAt: Date.now() - 1000 },
  };
  await pageC.setRequestInterception(true);
  pageC.on('request', request => {
    if (request.url().includes('/api/data')) {
      if (request.method() === 'GET') {
        request.respond({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ mode: 'supabase', data: { pe_sports_kb_v1: clearedCloudValue }, partial: false }),
        });
      } else {
        clearedPostPayload = request.postData() || '';
        try {
          const body = JSON.parse(clearedPostPayload);
          if (body.key === 'pe_sports_kb_v1' && body.value) clearedCloudValue = body.value;
        } catch (error) { /* 忽略 */ }
        request.respond({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
      }
      return;
    }
    request.continue();
  });
  await pageC.evaluateOnNewDocument(() => {
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', 'x');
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
  await pageC.goto(`${BASE}/knowledge-base.html`, { waitUntil: 'domcontentloaded' });
  await pageC.waitForFunction(() => window.SportsKB && document.querySelector('.kb-page'));
  await new Promise(resolve => setTimeout(resolve, 600));
  const clearedState = await pageC.evaluate(() => ({
    nodes: SportsKB.state.nodes.length,
    cards: SportsKB.state.cards.length,
    manual: SportsKB.state.manual.length,
    clearedAt: SportsKB.state.meta?.clearedAt || 0,
    sampleTitles: SportsKB.state.manual.map(item => item.title),
  }));
  assert(clearedState.nodes === 0 && clearedState.cards === 0 && clearedState.manual === 0,
    `跨设备 clearedAt 后仍出现数据：${JSON.stringify(clearedState)}`);
  assert(clearedState.clearedAt > 0, '跨设备未读到云端 clearedAt');
  assert(!clearedState.sampleTitles.some(title => title.includes('优质课')), '跨设备出现了示例资料');

  await pageC.evaluate(() => {
    SportsKB.state.nodes.push(SportsKB.normalizeNode({ id: 'kb-after-clear', title: '清空后新建的节点' }));
    SportsKB.save();
  });
  await new Promise(resolve => setTimeout(resolve, 300));
  const afterNew = await pageC.evaluate(() => ({
    meta: SportsKB.state.meta?.clearedAt || 0,
    stored: Store.read('pe_sports_kb_v1', {})?.meta?.clearedAt || 0,
    marker: localStorage.getItem('pe_store_cleared_v1::pe_sports_kb_v1'),
  }));
  assert(!afterNew.meta && !afterNew.stored && !afterNew.marker, `新建后 clearedAt 未清除：${JSON.stringify(afterNew)}`);
  assert(!clearedPostPayload.includes('clearedAt'), '新建后云端快照仍携带 clearedAt');
  await pageC.reload({ waitUntil: 'domcontentloaded' });
  await pageC.waitForFunction(() => window.SportsKB);
  assert(await pageC.evaluate(() => SportsKB.state.nodes.some(node => node.id === 'kb-after-clear')),
    '新建节点刷新后未保留');
  await contextC.close();

  assert(errors.length === 0, `页面报错：${errors.join(' | ')}`);
  console.log(JSON.stringify({ initial: { tabs: initial.tabs, nodes: initial.nodes, cards: initial.cards }, persisted, mobile, errors }, null, 2));
  await browser.close();
})().catch(error => {
  console.error(error);
  process.exit(1);
});
