/**
 * 田径运动会管理 · 赛事列表 + 赛事工作区外壳
 *
 * 进入模块先展示「赛事列表」（不再直接进入单场赛事）；
 * 点「进入」后展示当前赛事的顶部信息栏与内部导航（总览 / 项目设置 / 报名管理 / 赛程 / 成绩 / 导出 / 裁判员）。
 * 所有子模块 iframe 带 ?embed=1&meet=<id>，按当前赛事 id 读写，存储由 MeetModel 统一仲裁。
 */
'use strict';

Layout.init('sports-meet', '赛事', '运动会编排');

const sportsMeetTabs = [
  { id: 'overview', label: '总览', title: '赛事总览', src: suffix => `overview.html?embed=1&meet=${encodeURIComponent(suffix)}` },
  { id: 'events', label: '项目设置', title: '项目设置', src: suffix => `events.html?embed=1&meet=${encodeURIComponent(suffix)}` },
  { id: 'registration', label: '报名管理', title: '报名管理', src: suffix => `registration.html?embed=1&meet=${encodeURIComponent(suffix)}` },
  { id: 'arrange', label: '编排', title: '编排', src: suffix => `arrange.html?embed=1&meet=${encodeURIComponent(suffix)}` },
  { id: 'schedule', label: '日程', title: '日程', src: suffix => `schedule.html?embed=1&meet=${encodeURIComponent(suffix)}` },
  { id: 'results', label: '成绩与排名', title: '成绩与排名', src: suffix => `results.html?embed=1&meet=${encodeURIComponent(suffix)}` },
  { id: 'export', label: '导出与颁奖', title: '导出与颁奖', src: suffix => `results.html?embed=1&meet=${encodeURIComponent(suffix)}&view=reports` },
  { id: 'print', label: '打印中心', title: '打印中心', src: suffix => `print-center.html?embed=1&meet=${encodeURIComponent(suffix)}` },
  { id: 'referees', label: '裁判员管理', title: '裁判员管理', src: suffix => `referees.html?embed=1&meet=${encodeURIComponent(suffix)}` },
];

const SPORTS_MEET_FRAME_MIN_HEIGHT = 480;
const SPORTS_MEET_FRAME_MAX_HEIGHT = 40000;
const pageContent = document.getElementById('page-content');

let currentMeetId = '';
let activeTabId = 'overview';
let meetBooted = false;

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function parseHash() {
  const hash = window.location.hash.slice(1);
  const params = new URLSearchParams(hash);
  const meet = params.get('meet') || '';
  const tab = params.get('tab') || '';
  return { meet, tab, raw: hash };
}

function buildHash(meetId, tabId) {
  return meetId ? `#meet=${encodeURIComponent(meetId)}&tab=${encodeURIComponent(tabId || 'overview')}` : '#list';
}

function formatDateRange(start, end) {
  const s = String(start || '').trim();
  const e = String(end || '').trim();
  if (!s && !e) return '日期未设置';
  if (s && e && s !== e) return `${s} ～ ${e}`;
  return s || e;
}

/* ================= 赛事列表页 ================= */

function meetRowStatsHint(meet) {
  return `项目 ${meet.eventsCount} · 单位 ${meet.unitsCount} · 运动员 ${meet.athletesCount} · 报名 ${meet.registrationsCount}`;
}

function mountMeetListTopbarActions() {
  const right = document.querySelector('.topbar-right');
  if (!right || document.getElementById('meetTopbarActions')) return;
  const box = document.createElement('div');
  box.id = 'meetTopbarActions';
  box.className = 'meet-topbar-actions';
  box.innerHTML = `
    <button class="btn btn-secondary btn-sm" type="button" onclick="document.getElementById('meetImportFile').click()">导入赛事文件</button>
    <button class="btn btn-primary btn-sm" type="button" onclick="openMeetModal()">＋ 新建赛事</button>
  `;
  right.insertBefore(box, right.firstChild);
  if (!document.getElementById('meetImportFile')) {
    const input = document.createElement('input');
    input.id = 'meetImportFile';
    input.type = 'file';
    input.accept = '.json,.csv';
    input.hidden = true;
    input.onchange = handleMeetImportFile;
    document.body.appendChild(input);
  }
}

function unmountMeetListTopbarActions() {
  document.getElementById('meetTopbarActions')?.remove();
}

function renderMeetList() {
  window.__sportsMeetInWorkspace = false;
  const meets = MeetModel.listMeets();
  pageContent.classList.remove('sports-meet-shell');
  pageContent.innerHTML = `
    <section class="meet-list-page">
      <div class="meet-list-card">
        <div class="meet-list-card-head">
          <h1>赛事</h1>
        </div>
        <div id="meetListBody" class="meet-list-rows">
          ${meets.length ? meets.map(meet => `
            <div class="meet-list-row" data-meet-id="${escapeHTML(meet.id)}"
              role="button" tabindex="0" title="${escapeHTML(meetRowStatsHint(meet))}"
              onclick="enterMeet('${escapeHTML(meet.id)}')"
              onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();enterMeet('${escapeHTML(meet.id)}')}">
              <span class="meet-list-trophy" aria-hidden="true">🏆</span>
              <div class="meet-list-info">
                <div class="meet-list-title">${escapeHTML(meet.name)}${meet.rules?.inheritFrom ? '<span class="meet-badge">沿用</span>' : ''}</div>
                <div class="meet-list-sub">${escapeHTML(formatDateRange(meet.startDate, meet.endDate))} · ${escapeHTML(meet.location || '地点未设置')}</div>
              </div>
              <div class="meet-list-icons" onclick="event.stopPropagation()">
                <button class="meet-icon-btn" type="button" aria-label="编辑赛事" title="编辑"
                  onclick="openMeetModal('${escapeHTML(meet.id)}')">✏️</button>
                <button class="meet-icon-btn" type="button" aria-label="删除赛事" title="删除"
                  onclick="deleteMeetWithConfirm('${escapeHTML(meet.id)}')">🗑️</button>
              </div>
            </div>`).join('') : `
            <div class="meet-empty-state">
              <div class="meet-empty-icon" aria-hidden="true">🏁</div>
              <h3>还没有创建任何赛事</h3>
              <p>点击右上角「＋ 新建赛事」创建第一届运动会，或先创建示例赛事体验完整流程。</p>
              <button class="btn btn-primary" type="button" onclick="openMeetModal()">＋ 新建赛事</button>
            </div>`}
        </div>
      </div>
      <div class="meet-list-footer">
        <button class="btn btn-secondary" type="button" onclick="createSampleMeet()">创建示例赛事</button>
      </div>
    </section>
    <div id="meetModalRoot"></div>
  `;
  mountMeetListTopbarActions();
}

function enterMeet(id) {
  // id 一律按字符串匹配；兼容旧缓存里残留的非规范 id（找不到时仅当 id 为空才报错，
  // 否则尝试按唯一赛事 / currentMeetId 兜底，绝不因 id 类型或迁移差异误报「赛事不存在」）
  const box = MeetModel.readContainer();
  let meet = id ? MeetModel.getMeet(String(id), box) : null;
  if (!meet && box.meets.length === 1) meet = box.meets[0];
  if (!meet) meet = MeetModel.getMeet('', box);
  if (!meet) { showMeetToast('赛事不存在', 'error'); return; }
  currentMeetId = String(meet.id);
  activeTabId = 'overview';
  history.replaceState(null, '', buildHash(currentMeetId, activeTabId));
  renderMeetWorkspace();
}

function returnToMeetList() {
  currentMeetId = '';
  history.replaceState(null, '', '#list');
  renderMeetList();
}

/* ================= 新建 / 编辑赛事弹窗 ================= */

function openMeetModal(editId = '') {
  const editing = editId ? MeetModel.getMeet(editId) : null;
  const meets = MeetModel.listMeets();
  const defaults = editing || {
    name: '', startDate: '', endDate: '', location: '',
    rules: MeetModel.defaultRules(),
  };
  const root = document.getElementById('meetModalRoot') || pageContent;
  root.innerHTML = `
    <div class="meet-modal-backdrop" id="meetModalBackdrop" onclick="if(event.target===this)closeMeetModal()">
      <div class="meet-modal" role="dialog" aria-modal="true" aria-labelledby="meetModalTitle">
        <div class="meet-modal-header">
          <h2 id="meetModalTitle">${editing ? '编辑赛事' : '新建赛事'}</h2>
          <button class="meet-modal-close" type="button" aria-label="关闭" onclick="closeMeetModal()">✕</button>
        </div>
        <form id="meetForm" class="meet-modal-body" onsubmit="submitMeetForm(event)">
          <input type="hidden" id="meetEditId" value="${escapeHTML(editing?.id || '')}">
          <label class="meet-field"><span>赛事名称 <em>*</em></span>
            <input id="meetName" type="text" maxlength="80" required value="${escapeHTML(defaults.name)}" placeholder="如：2027春季校运会"></label>
          <div class="meet-field-row">
            <label class="meet-field"><span>开始日期 <em>*</em></span>
              <input id="meetStartDate" type="date" required value="${escapeHTML(defaults.startDate)}"></label>
            <label class="meet-field"><span>结束日期 <em>*</em></span>
              <input id="meetEndDate" type="date" required value="${escapeHTML(defaults.endDate)}"></label>
          </div>
          <label class="meet-field"><span>地点</span>
            <input id="meetLocation" type="text" maxlength="80" value="${escapeHTML(defaults.location)}" placeholder="如：学校操场"></label>
          ${editing ? '' : `
          <label class="meet-field"><span>沿用项目与赛制</span>
            <select id="meetInheritFrom" onchange="renderInheritNotice()">
              <option value="">不沿用（从零开始）</option>
              ${meets.map(meet => `<option value="${escapeHTML(meet.id)}">沿用「${escapeHTML(meet.name)}」</option>`).join('')}
            </select></label>
          <div id="meetInheritNotice" class="meet-inherit-notice" hidden></div>`}
          <div class="meet-field-row meet-field-row-3">
            <label class="meet-field"><span>每人限报项数</span>
              <input id="meetMaxPerPerson" type="number" min="1" max="10" value="${defaults.rules?.maxEventsPerPerson ?? 2}"></label>
            <label class="meet-field"><span>单位每项限报人数</span>
              <input id="meetMaxPerUnit" type="number" min="1" max="20" value="${defaults.rules?.maxPerUnitPerEvent ?? 3}"></label>
            <label class="meet-field"><span>单位每项限报队数</span>
              <input id="meetMaxTeams" type="number" min="1" max="10" value="${defaults.rules?.maxTeamsPerEvent ?? 1}"></label>
          </div>
          <div class="meet-modal-footer">
            <button class="btn btn-secondary" type="button" onclick="closeMeetModal()">取消</button>
            <button class="btn btn-primary" type="submit">${editing ? '保存修改' : '创建赛事'}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

function renderInheritNotice() {
  const select = document.getElementById('meetInheritFrom');
  const notice = document.getElementById('meetInheritNotice');
  if (!select || !notice) return;
  const source = MeetModel.getMeet(select.value);
  if (!source) { notice.hidden = true; return; }
  const count = MeetModel.deriveEventsFromLegacy(source).length;
  notice.hidden = false;
  notice.innerHTML = `将沿用「${escapeHTML(source.name)}」的 <strong>${count} 个项目</strong>、赛制与限报规则；`
    + '报名、编排、成绩与裁判员数据<strong>不会复制</strong>，新赛事从空白开始。';
}

function closeMeetModal() {
  const backdrop = document.getElementById('meetModalBackdrop');
  if (backdrop) backdrop.remove();
}

function submitMeetForm(event) {
  event.preventDefault();
  const editId = document.getElementById('meetEditId')?.value || '';
  const payload = {
    name: document.getElementById('meetName').value.trim(),
    startDate: document.getElementById('meetStartDate').value,
    endDate: document.getElementById('meetEndDate').value,
    location: document.getElementById('meetLocation').value.trim(),
    inheritFrom: document.getElementById('meetInheritFrom')?.value || '',
    rules: {
      maxEventsPerPerson: Number(document.getElementById('meetMaxPerPerson').value) || 2,
      maxPerUnitPerEvent: Number(document.getElementById('meetMaxPerUnit').value) || 3,
      maxTeamsPerEvent: Number(document.getElementById('meetMaxTeams').value) || 1,
    },
  };
  const res = editId ? MeetModel.updateMeet(editId, payload) : MeetModel.createMeet(payload);
  if (!res.ok) { showMeetToast(res.reason || '保存失败', 'error'); return; }
  closeMeetModal();
  if (!editId) {
    showMeetToast(`赛事「${payload.name}」已创建`);
    enterMeet(res.meet.id);
  } else {
    showMeetToast('赛事信息已更新');
    if (window.__sportsMeetInWorkspace && MeetModel.getMeet(currentMeetId)) renderMeetWorkspace();
    else renderMeetList();
  }
}

async function deleteMeetWithConfirm(id) {
  const meet = MeetModel.getMeet(id);
  if (!meet) return;
  if (!window.confirm(`确定删除赛事「${meet.name}」吗？该赛事的报名、赛程、成绩与裁判员数据将一并删除，其它赛事不受影响。`)) return;
  if (!window.confirm('请再次确认：此操作不可恢复，确定要删除这一届赛事吗？')) return;
  const res = MeetModel.deleteMeet(id, { confirmCloud: true });
  if (!res.ok) { showMeetToast(res.reason || '删除失败', 'error'); return; }
  renderMeetList();
  /* ⛔ 只有云端也确认删除后才提示「已删除」：避免本地删掉、数据库仍在的假成功 */
  const cloudOk = typeof Store !== 'undefined' && typeof Store.clearCloudConfirmed === 'function'
    ? await Store.clearCloudConfirmed(MeetModel.KEY) : true;
  if (cloudOk) showMeetToast(`赛事「${meet.name}」已删除`);
  else showMeetToast(`赛事「${meet.name}」本地已删除，但云端尚未确认删除，请检查网络/版本后重试`, 'error');
}

function createSampleMeet() {
  const year = new Date().getFullYear();
  const res = MeetModel.createMeet({
    name: `${year}年春季田径运动会`,
    startDate: `${year}-04-20`,
    endDate: `${year}-04-21`,
    location: '学校操场',
    rules: MeetModel.defaultRules(),
  });
  if (!res.ok) { showMeetToast(res.reason || '创建失败', 'error'); return; }
  showMeetToast('示例赛事已创建');
  renderMeetList();
}

/** 构造完整赛事导出数据：与【导入赛事文件】兼容，包含基本信息、项目、单位、报名/运动员、编排、日程、成绩、裁判 */
function buildMeetExportPayload(meet) {
  const source = MeetModel.normalizeMeet(meet || {});
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    app: '体育教师工作台 · 运动会',
    meets: [source],
  };
}

function meetExportFileName(meet) {
  const safeName = String(meet?.name || '运动会').replace(/[\\/:*?"<>|\r\n\t]/g, '_').trim() || '运动会';
  return `${safeName}_导出.json`;
}

function exportCurrentMeet() {
  const meet = MeetModel.getMeet(currentMeetId) || MeetModel.getCurrentMeet();
  if (!meet) { showMeetToast('尚未选择赛事，无法导出', 'error'); return; }
  try {
    const payload = buildMeetExportPayload(meet);
    const fileName = meetExportFileName(meet);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showMeetToast(`已导出「${meet.name}」完整数据（${fileName}）`);
  } catch (error) {
    showMeetToast(`导出赛事失败：${error.message}`, 'error');
  }
}

function handleMeetImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result || ''));
      const payloads = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.meets) ? parsed.meets : [parsed]);
      const valid = payloads.filter(item => item && typeof item === 'object'
        && String(item.name || '').trim() && String(item.startDate || item.start || item.date || '').trim());
      if (!valid.length) { showMeetToast('未找到可导入的赛事（需含名称与开始日期）', 'error'); return; }
      if (!window.confirm(`确定导入 ${valid.length} 届赛事吗？导入会新增赛事，不会覆盖当前已有的任何赛事。`)) return;
      if (!window.confirm('请再次确认：导入的赛事将作为新赛事添加，确定继续吗？')) return;
      let created = 0;
      valid.forEach(item => {
        const res = MeetModel.importMeet(item);
        if (res.ok) created += 1;
      });
      if (!created) { showMeetToast('导入失败，请检查赛事文件内容', 'error'); return; }
      showMeetToast(`已导入 ${created} 届赛事（未覆盖其他赛事）`);
      renderMeetList();
    } catch (error) {
      showMeetToast(`赛事文件解析失败：${error.message}`, 'error');
    }
  };
  reader.readAsText(file);
}

function showMeetToast(message, type = 'success') {
  if (typeof showToast === 'function') { showToast(message, type); return; }
  console.log(`[SportsMeet] ${message}`);
}

/* ================= 赛事工作区（内部导航 + iframe） ================= */

function renderMeetWorkspace() {
  const meet = MeetModel.getMeet(currentMeetId);
  if (!meet) { returnToMeetList(); return; }
  window.__sportsMeetInWorkspace = true;
  unmountMeetListTopbarActions();
  pageContent.classList.add('sports-meet-shell');
  pageContent.innerHTML = `
    <section class="sports-meet-workspace-header">
      <div>
        <p class="sports-meet-eyebrow">SPORTS MEET WORKSPACE</p>
        <h1 id="currentMeetTitle">${escapeHTML(meet.name)}</h1>
        <p class="meet-workspace-meta">📅 ${escapeHTML(formatDateRange(meet.startDate, meet.endDate))}　📍 ${escapeHTML(meet.location || '地点未设置')}</p>
      </div>
      <div class="meet-toolbar-actions">
        <button class="btn btn-secondary" type="button" onclick="returnToMeetList()">← 返回赛事列表 / 切换赛事</button>
        <button class="btn btn-secondary" type="button" onclick="openMeetModal('${escapeHTML(meet.id)}')">编辑赛事</button>
        ${meet.qrRegistrationEnabled === false ? '<span class="meet-qr-closed-badge" title="扫码报名已截止">扫码已截止</span>' : ''}
        <button class="btn btn-secondary" type="button" onclick="QrRegistration.openPanel()" data-admin-only>📱 扫码报名</button>
        <button class="btn btn-primary" type="button" onclick="exportCurrentMeet()">📤 导出本届运动会</button>
      </div>
    </section>
    <section class="sports-meet-card">
      <div class="sports-meet-tabs" role="tablist" aria-label="赛事内部导航">
        ${sportsMeetTabs.map((tab, index) => `
          <button id="sportsMeetTab-${tab.id}" class="sports-meet-tab" type="button"
            role="tab" aria-controls="sportsMeetPanel-${tab.id}" aria-selected="${index === 0}"
            tabindex="${index === 0 ? '0' : '-1'}" onclick="selectSportsMeetTab('${tab.id}')">
            ${tab.label}
          </button>`).join('')}
      </div>
      <div class="sports-meet-panels">
        ${sportsMeetTabs.map((tab, index) => `
          <section id="sportsMeetPanel-${tab.id}" class="sports-meet-panel"
            role="tabpanel" aria-labelledby="sportsMeetTab-${tab.id}" ${index === 0 ? '' : 'hidden'}>
            <iframe class="sports-meet-frame" title="${tab.title}"
              src="${index === 0 ? tab.src(currentMeetId) : 'about:blank'}"
              data-tab-src="${escapeHTML(tab.src(currentMeetId))}"
              loading="${index === 0 ? 'eager' : 'lazy'}"></iframe>
          </section>`).join('')}
      </div>
    </section>
    <div id="meetModalRoot"></div>
  `;
  document.querySelectorAll('.sports-meet-frame').forEach(observeSportsMeetFrame);
  document.querySelectorAll('.sports-meet-tab').forEach((tab, index, tabs) => {
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const nextIndex = event.key === 'Home' ? 0
        : event.key === 'End' ? tabs.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      tabs[nextIndex].focus();
      selectSportsMeetTab(sportsMeetTabs[nextIndex].id);
    });
  });
  selectSportsMeetTab(activeTabId, false);
}

function setSportsMeetFrameHeight(frame) {
  if (!frame || !frame.isConnected || !frame.offsetParent) return;
  try {
    const frameBody = frame.contentDocument?.body;
    if (!frameBody) return;
    const measured = Math.max(
      frameBody.scrollHeight || 0,
      frameBody.firstElementChild?.scrollHeight || 0,
      frame.contentDocument.documentElement?.scrollHeight || 0,
    );
    const next = Math.round(Math.min(
      Math.max(measured, SPORTS_MEET_FRAME_MIN_HEIGHT), SPORTS_MEET_FRAME_MAX_HEIGHT,
    ));
    const current = Number(frame.dataset.frameHeight || 0);
    if (Math.abs(next - current) <= 2) return;
    frame.dataset.frameHeight = String(next);
    frame.style.height = `${next}px`;
  } catch (error) {
    console.error('无法读取运动会模块页面高度', error);
  }
}

function observeSportsMeetFrame(frame) {
  frame.addEventListener('load', () => {
    setSportsMeetFrameHeight(frame);
    try {
      const frameBody = frame.contentDocument?.body;
      if (!frameBody) return;
      let pending = 0;
      const observer = new ResizeObserver(() => {
        cancelAnimationFrame(pending);
        pending = requestAnimationFrame(() => setSportsMeetFrameHeight(frame));
      });
      observer.observe(frameBody);
    } catch (error) {
      console.error('无法监测运动会模块页面高度变化', error);
    }
  });
}

function refreshSportsMeetFrameHeight() {
  document.querySelectorAll('.sports-meet-frame').forEach(setSportsMeetFrameHeight);
}

window.addEventListener('resize', () => {
  clearTimeout(window.__sportsMeetResizeTimer);
  window.__sportsMeetResizeTimer = setTimeout(refreshSportsMeetFrameHeight, 120);
});

function selectSportsMeetTab(tabId, updateHash = true) {
  const activeTab = sportsMeetTabs.find(tab => tab.id === tabId) || sportsMeetTabs[0];
  activeTabId = activeTab.id;
  sportsMeetTabs.forEach(tab => {
    const isActive = tab.id === activeTab.id;
    const tabButton = document.getElementById(`sportsMeetTab-${tab.id}`);
    const panel = document.getElementById(`sportsMeetPanel-${tab.id}`);
    if (!tabButton || !panel) return;
    tabButton.setAttribute('aria-selected', String(isActive));
    tabButton.tabIndex = isActive ? 0 : -1;
    panel.hidden = !isActive;
    if (isActive) {
      const frame = panel.querySelector('iframe');
      if (frame && frame.getAttribute('src') === 'about:blank') {
        frame.setAttribute('src', frame.dataset.tabSrc || activeTab.src(currentMeetId));
      }
      if (isActive) {
        setSportsMeetFrameHeight(frame);
        requestAnimationFrame(() => setSportsMeetFrameHeight(frame));
      }
    }
  });
  if (updateHash && currentMeetId && window.location.hash !== buildHash(currentMeetId, activeTabId)) {
    history.replaceState(null, '', buildHash(currentMeetId, activeTabId));
  }
}

/* 打印入口统一指向【打印中心】；成绩册 / 团体总分 CSV 沿用既有导出函数 */
const PRINT_ACTIONS = {
  registrationForm: { tab: 'print', fn: 'printRegistration' },
  orderBook: { tab: 'print', fn: 'printOrderBook' },
  print: { tab: 'print', fn: 'printOrderBook' },
  checkin: { tab: 'print', fn: 'printCheckin' },
  scoreSheet: { tab: 'print', fn: 'printAllScoreSheets' },
  resultsBook: { tab: 'export', fn: 'exportResultsBook' },
  teamScore: { tab: 'export', fn: 'exportTeamAwards' },
  export: { tab: 'registration', fn: 'exportRegistrationTemplateExcel' },
};

/** 在指定 Tab 的 iframe 里执行函数（未加载则先加载），不打断当前页面 */
function runActionInTab(tabId, fnName) {
  const panel = document.getElementById(`sportsMeetPanel-${tabId}`);
  const frame = panel?.querySelector('iframe');
  if (!frame) return;
  const invoke = () => {
    try {
      const fn = frame.contentWindow?.[fnName];
      if (typeof fn === 'function') fn();
    } catch (error) { console.warn('[SportsMeet] 打印动作调用失败', error); }
  };
  if (frame.getAttribute('src') === 'about:blank') {
    frame.setAttribute('src', frame.dataset.tabSrc || sportsMeetTabs.find(tab => tab.id === tabId)?.src(currentMeetId));
    frame.addEventListener('load', invoke, { once: true });
  } else {
    setTimeout(invoke, 120);
  }
}

/* 子 iframe 请求跳转到指定模块（总览卡片）或调用打印 / 导出（打印中心） */
window.addEventListener('message', event => {
  const data = event?.data;
  if (!data) return;
  if (data.type === 'sports-meet:navigate') {
    const target = sportsMeetTabs.some(tab => tab.id === data.tab) ? data.tab : 'overview';
    selectSportsMeetTab(target);
    return;
  }
  if (data.type === 'sports-meet:print-center-action') {
    const action = PRINT_ACTIONS[data.action];
    if (action) runActionInTab(action.tab, action.fn);
    return;
  }
  if (data.type === 'sports-meet:print') {
    const action = PRINT_ACTIONS[data.action] || { tab: 'print', fn: 'printOrderBook' };
    selectSportsMeetTab(action.tab);
    setTimeout(() => runActionInTab(action.tab, action.fn), 500);
  }
});

/* 首次就绪时决定展示列表还是工作区；
   本地优先渲染下 Store.onReady 会先于云端 GET 触发一次，云端带回赛事后必须允许重绘，
   否则会一直停在「还没有创建任何赛事」且永远进不了工作区。
   用「赛事 id 清单 + 当前赛事」签名去重，后续同内容同步不重置用户当前视图。 */
let meetBootSignature = '';
Store.onReady(() => {
  const hash = parseHash();
  const box = MeetModel.readContainer();
  const signature = `${box.currentMeetId}|${box.meets.map(m => m.id).join(',')}|${hash.meet}|${hash.tab}`;
  if (meetBooted && signature === meetBootSignature) return;
  if (meetBooted && box.meets.some(m => String(m.id) === currentMeetId)) return;
  meetBooted = true;
  meetBootSignature = signature;
  const requestedMeet = hash.meet && MeetModel.getMeet(String(hash.meet), box)
    ? String(hash.meet) : '';
  if (requestedMeet) {
    currentMeetId = requestedMeet;
    activeTabId = sportsMeetTabs.some(tab => tab.id === hash.tab) ? hash.tab : 'overview';
    renderMeetWorkspace();
  } else {
    currentMeetId = '';
    renderMeetList();
  }
});
