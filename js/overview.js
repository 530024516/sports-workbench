/**
 * 赛事总览页：赛前 / 比赛 / 赛后三列进度卡片与跳转（无顶部大横幅）。
 * 进度数字与说明全部来自 MeetModel.computeOverview()；打印 / 导出入口统一收拢在【打印中心】。
 */
'use strict';

Layout.init('overview', '赛事总览', '运动会编排');

const COLUMNS = [
  { id: 'pre', label: '赛前' },
  { id: 'during', label: '比赛' },
  { id: 'post', label: '赛后' },
];

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function navigateTo(tab, action = '') {
  if (window.parent && window.parent !== window && typeof window.parent.selectSportsMeetTab === 'function') {
    window.parent.selectSportsMeetTab(tab);
    if (action) {
      setTimeout(() => {
        try {
          window.parent.postMessage({ type: 'sports-meet:print', tab, action }, window.location.origin);
        } catch (error) { /* 忽略 */ }
      }, 350);
    }
    return;
  }
  const meetId = MeetModel.activeMeetId();
  window.location.href = `sports-meet.html#meet=${encodeURIComponent(meetId)}&tab=${encodeURIComponent(tab)}`;
}

function cardHTML(card, isNext) {
  const pct = card.total > 0 ? Math.min(100, Math.round((card.done / card.total) * 100)) : 0;
  const icon = card.complete
    ? '<span class="meet-step-icon is-done" aria-label="已完成">✓</span>'
    : `<span class="meet-step-icon" aria-label="第 ${card.step} 步">${card.step}</span>`;
  const nextTag = isNext ? '<span class="meet-step-next-tag">下一步</span>' : '';
  const showBar = card.id !== 'events' && card.id !== 'units';
  return `
    <button type="button" class="meet-step-card${card.complete ? ' is-complete' : ''}${isNext ? ' is-next' : ''}"
      onclick="navigateTo('${escapeHTML(card.target)}')" title="进入${escapeHTML(card.label)}">
      <div class="meet-step-row">
        ${icon}
        <span class="meet-step-name">${escapeHTML(card.label)}</span>
        ${nextTag}
        <span class="meet-step-count">${escapeHTML(card.displayValue)}</span>
      </div>
      ${card.hint ? `<p class="meet-step-hint">${escapeHTML(card.hint)}</p>` : ''}
      ${showBar ? `<div class="meet-step-bar"><div class="meet-step-fill${card.complete ? ' is-done' : ''}${pct === 0 ? ' is-empty' : ''}" style="width:${pct}%"></div></div>` : ''}
    </button>`;
}

function render() {
  const meet = MeetModel.getCurrentMeet();
  const content = document.getElementById('page-content');
  if (!meet) {
    content.innerHTML = `<div class="card"><div class="card-body"><p>尚未选择赛事，请返回赛事列表创建或进入一场赛事。</p>
      <button class="btn btn-primary" onclick="navigateTo('overview')">返回赛事列表</button></div></div>`;
    return;
  }
  const overview = MeetModel.computeOverview(meet);
  const nextId = overview.firstIncomplete?.id || '';
  content.innerHTML = `
    <section class="meet-overview-columns">
      ${COLUMNS.map(col => `
        <div class="meet-overview-column">
          <h2 class="meet-overview-column-title">${col.label}</h2>
          <div class="meet-column-cards">
            ${overview.cards.filter(card => card.column === col.id).map(card => cardHTML(card, card.id === nextId)).join('')}
          </div>
        </div>`).join('')}
    </section>
  `;
}

Store.onReady(render);
