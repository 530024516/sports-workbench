/* 手机端布局：底部导航、更多抽屉、单列适配、无横向溢出、桌面端不受影响 */
const puppeteer = require('puppeteer');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5123';
const MOBILE = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
function assert(condition, message) { if (!condition) throw new Error(message); }

async function newPage(browser, viewport) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pe_guest_permissions_v1', JSON.stringify({
      enabled: true,
      modules: {
        home: true, sportsMeet: true, fitness: true, lessons: true, unitDesign: true,
        teamTraining: true, offlineResources: true, knowledgeBase: true,
        fitnessAssistant: true, aiAssistant: true,
      },
      allowExport: true, allowPrint: true, allowAI: true, showHomeStats: true,
    }));
  });
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.url().includes('/api/data')) {
      request.respond({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ mode: 'supabase', partial: false, data: {}, errors: [] }),
      });
      return;
    }
    request.continue();
  });
  return page;
}

(async () => {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const results = [];

  /* ① 首页：底部导航固定、侧边栏隐藏、内容留白、无横向溢出 */
  const home = await newPage(browser, MOBILE);
  await home.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await home.waitForSelector('#mobileBottomNav');
  const homeLayout = await home.evaluate(() => {
    const nav = document.getElementById('mobileBottomNav');
    const sidebar = document.querySelector('.sidebar');
    const main = document.querySelector('.main-area');
    const content = document.querySelector('.page-content');
    const style = getComputedStyle(nav);
    return {
      navPosition: style.position,
      navBottom: style.bottom,
      navZ: Number(style.zIndex),
      navDisplay: style.display,
      sidebarDisplay: getComputedStyle(sidebar).display,
      mainMarginLeft: getComputedStyle(main).marginLeft,
      contentPaddingBottom: parseFloat(getComputedStyle(content).paddingBottom),
      tabLabels: [...nav.querySelectorAll('.mobile-tab-label')].map(el => el.textContent.trim()),
      activeLabel: nav.querySelector('.mobile-tab.active .mobile-tab-label')?.textContent.trim(),
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
    };
  });
  assert(homeLayout.navDisplay === 'flex', '手机端应显示底部导航');
  assert(homeLayout.navPosition === 'fixed', '底部导航必须 fixed');
  assert(homeLayout.navBottom === '0px', '底部导航应贴底');
  assert(homeLayout.navZ >= 1000, '底部导航层级不足');
  assert(homeLayout.sidebarDisplay === 'none', '手机端应隐藏桌面侧边栏');
  assert(homeLayout.mainMarginLeft === '0px', '主内容区 margin-left 应为 0');
  assert(homeLayout.contentPaddingBottom >= 56, '内容区底部预留不足，会被导航遮挡');
  assert(homeLayout.tabLabels.join(',') === '首页,体测,AI 助手,知识库,更多', `底部入口不符：${homeLayout.tabLabels}`);
  assert(homeLayout.activeLabel === '首页', '首页底部入口应高亮');
  assert(homeLayout.docScrollWidth <= homeLayout.docClientWidth + 1, '首页出现横向溢出');
  results.push('① 首页底部导航固定、无横向溢出');

  /* ② 更多抽屉：打开、分组、关闭、跳转 */
  await home.click('#mobileMoreBtn');
  await home.waitForFunction(() => !document.getElementById('mobileMoreDrawer').hidden);
  const drawer = await home.evaluate(() => {
    const el = document.getElementById('mobileMoreDrawer');
    return {
      groups: [...el.querySelectorAll('.mobile-drawer-group-title')].map(node => node.textContent.trim()),
      links: [...el.querySelectorAll('.mobile-drawer-link')].map(node => ({
        text: node.textContent.trim(), href: node.getAttribute('href'),
      })),
      backdropDisplay: getComputedStyle(document.getElementById('mobileMoreBackdrop')).display,
      ariaExpanded: document.getElementById('mobileMoreBtn').getAttribute('aria-expanded'),
    };
  });
  assert(drawer.groups.join(',') === '教学管理,赛事管理,个人工具,其他', `抽屉分组不符：${drawer.groups}`);
  assert(drawer.backdropDisplay === 'block', '抽屉打开时应有遮罩');
  assert(drawer.ariaExpanded === 'true', '更多按钮 aria-expanded 未更新');
  assert(drawer.links.some(item => item.text.includes('设置') && item.href.includes('settings.html')), '抽屉缺少设置入口');
  assert(drawer.links.some(item => item.text.includes('运动会编排')), '抽屉缺少运动会编排');
  assert(drawer.links.some(item => item.text.includes('校队训练计划')), '抽屉缺少校队训练计划');
  assert(!drawer.links.some(item => item.text.includes('离线全能工作台')), '抽屉不应出现已移除的离线全能工作台');
  results.push('② 更多抽屉分组与跳转入口');

  await home.click('#mobileMoreClose');
  await home.waitForFunction(() => document.getElementById('mobileMoreDrawer').hidden);
  results.push('③ 更多抽屉可关闭');

  /* ④ 弹窗：94vw、86vh、输入字号 16px */
  await home.evaluate(() => showModal('手机端弹窗', '<input class="form-control" id="mobileTestInput" value="测试"><p>' + '占位内容'.repeat(60) + '</p>', '<button class="btn btn-primary">确定</button>'));
  await home.waitForSelector('.modal-overlay.show .modal');
  const modal = await home.evaluate(() => {
    const el = document.querySelector('.modal-overlay.show .modal');
    const input = document.getElementById('mobileTestInput');
    const rect = el.getBoundingClientRect();
    return {
      width: rect.width,
      innerWidth: window.innerWidth,
      maxHeight: parseFloat(getComputedStyle(el).maxHeight),
      innerHeight: window.innerHeight,
      bodyOverflow: getComputedStyle(el.querySelector('.modal-body')).overflowY,
      inputFontSize: getComputedStyle(input).fontSize,
      footerVisible: Boolean(el.querySelector('.modal-footer')),
    };
  });
  assert(modal.width <= modal.innerWidth * 0.95 + 1, '弹窗宽度应不超过 94vw');
  assert(modal.maxHeight <= modal.innerHeight * 0.87, '弹窗高度应不超过 86vh');
  assert(modal.bodyOverflow === 'auto', '弹窗内容区应可滚动');
  assert(modal.inputFontSize === '16px', '输入框字号应≥16px，避免 iOS 聚焦放大');
  assert(modal.footerVisible, '弹窗底部按钮区应存在');
  results.push('④ 弹窗尺寸与输入框字号');
  await home.close();

  /* ⑤ 知识库：树默认折叠，点按钮展开，选中节点后收起 */
  const kb = await newPage(browser, MOBILE);
  await kb.goto(`${BASE}/knowledge-base.html`, { waitUntil: 'domcontentloaded' });
  await kb.waitForSelector('.kb-page');
  const kbBefore = await kb.evaluate(() => ({
    btnDisplay: getComputedStyle(document.querySelector('.kb-mobile-tree-toggle')).display,
    bodyDisplay: getComputedStyle(document.querySelector('.kb-tree-panel-body')).display,
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert(kbBefore.btnDisplay !== 'none', '手机端应显示「知识体系」按钮');
  assert(kbBefore.bodyDisplay === 'none', '手机端知识体系树应默认折叠');
  assert(kbBefore.scrollWidth <= kbBefore.clientWidth + 1, '知识库出现横向溢出');
  await kb.click('.kb-mobile-tree-toggle');
  await kb.waitForFunction(() => document.querySelector('.kb-page').classList.contains('mobile-tree-open'));
  const kbOpened = await kb.evaluate(() => getComputedStyle(document.querySelector('.kb-tree-panel-body')).display);
  assert(kbOpened === 'block', '点按钮后知识体系树应展开');
  const firstRow = await kb.$('.kb-tree-row');
  if (firstRow) {
    await firstRow.click();
    await kb.waitForFunction(() => !document.querySelector('.kb-page').classList.contains('mobile-tree-open'));
  }
  results.push('⑤ 知识库树折叠与选中后收起');
  await kb.close();

  /* ⑥ 底部导航跳转：点体测入口应跳到体测页并高亮 */
  const nav = await newPage(browser, MOBILE);
  await nav.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await nav.waitForSelector('#mobileBottomNav');
  await nav.click('.mobile-tab[data-page="fitness"]');
  await nav.waitForFunction(() => location.pathname.endsWith('fitness.html'));
  await nav.waitForSelector('#mobileBottomNav');
  const fitnessActive = await nav.evaluate(() =>
    document.querySelector('#mobileBottomNav .mobile-tab.active .mobile-tab-label')?.textContent.trim());
  assert(fitnessActive === '体测', `跳转后应高亮体测，实际 ${fitnessActive}`);
  results.push('⑥ 底部导航可直接跳转并高亮');
  await nav.close();

  /* ⑦ 重点页面：体测 / AI 助手 / 运动会 / 设置均无横向溢出 */
  for (const [file, label] of [
    ['fitness.html', '体测'],
    ['ai-assistant.html', 'AI 助手'],
    ['sports-meet.html', '运动会'],
    ['settings.html', '设置'],
  ]) {
    const page = await newPage(browser, MOBILE);
    await page.goto(`${BASE}/${file}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#mobileBottomNav');
    const width = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    assert(width.scroll <= width.client + 1, `${label}页出现横向溢出：${width.scroll} > ${width.client}`);
    await page.close();
  }
  results.push('⑦ 体测/AI助手/运动会/设置无横向溢出');

  /* ⑧ 桌面端：侧边栏恢复，底部导航隐藏 */
  const desktop = await newPage(browser, { width: 1440, height: 900 });
  await desktop.goto(`${BASE}/index.html`, { waitUntil: 'domcontentloaded' });
  await desktop.waitForSelector('.sidebar');
  const desktopLayout = await desktop.evaluate(() => ({
    sidebarDisplay: getComputedStyle(document.querySelector('.sidebar')).display,
    navDisplay: getComputedStyle(document.getElementById('mobileBottomNav')).display,
    mainMarginLeft: parseFloat(getComputedStyle(document.querySelector('.main-area')).marginLeft),
  }));
  assert(desktopLayout.sidebarDisplay !== 'none', '桌面端应恢复侧边栏');
  assert(desktopLayout.navDisplay === 'none', '桌面端应隐藏手机端底部导航');
  assert(desktopLayout.mainMarginLeft > 0, '桌面端主内容区应保持左侧 margin');
  results.push('⑧ 桌面端布局不受影响');
  await desktop.close();

  await browser.close();
  console.log('\n📱 手机端布局验收\n');
  results.forEach(item => console.log(`  ✅ ${item}`));
  console.log(`\n✅ ${results.length}/${results.length} 通过\n`);
})().catch(error => {
  console.error(error);
  process.exit(1);
});
