/**
 * 运动会【编排】页：只生成分组、出场顺序、道次与场地，不写具体日期/时间。
 * 编排配置全部收进【自动编排】弹窗；时间由【日程】Tab 统一安排。
 */
'use strict';

Layout.init('sports-meet', '运动会编排 · 编排', '运动会编排');

const E = MeetArrangeEngine;
const MEET_STORAGE_KEY = 'pe_sports_meet_v1';
const pageContent = document.getElementById('page-content');

let meetData = null;
let currentEntries = [];
let arrangeSettings = {};
let storageError = '';
let persistedAt = 0;
let syncTimer = 0;

pageContent.classList.add('schedule-page-shell');
pageContent.innerHTML = `
  <section class="arrange-hero">
    <div>
      <p class="sports-meet-eyebrow">ARRANGE</p>
      <h1>编排</h1>
      <p>按报名生成分组、出场顺序、道次与场地分配；具体日期和时间统一在【日程】安排。</p>
    </div>
    <div class="meet-toolbar-actions">
      <button data-admin-only class="btn btn-secondary" type="button" onclick="clearAllArrangements()">🗑️ 清空所有编排</button>
      <button data-admin-only class="btn btn-primary arrange-primary-btn" type="button" onclick="openArrangeModal()">⚡ 自动编排</button>
    </div>
  </section>
  <div id="arrangeAlert" class="meet-alert" role="alert"></div>
  <section id="arrangeSummary" class="arrange-summary"></section>
  <section class="card arrange-book-card">
    <div class="card-header">
      <div>
        <div class="card-title"><span>🏟️</span> 按场地查看明细</div>
        <div class="card-subtitle">按场地展开 / 折叠；时间位置显示「待安排」，日程排好后自动显示实际时间</div>
      </div>
    </div>
    <div class="card-body">
      <div id="arrangeVenueBooks" class="arrange-venue-books"></div>
    </div>
  </section>
  <div id="manualDetailRoot"></div>
  <div id="arrangeModalRoot"></div>
`;

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function showToastSafe(message, type = 'success') {
  if (typeof showToast === 'function') showToast(message, type);
  else console.log(`[Arrange] ${message}`);
}

function showArrangeAlert(message) {
  const box = document.getElementById('arrangeAlert');
  if (!box) return;
  box.textContent = message;
  box.classList.toggle('visible', Boolean(message));
}

function blankMeetData() {
  return { athletes: [], registrations: [], heats: [], laneCount: E.DEFAULT_TRACK_LANES };
}

function readMeetData() {
  try {
    const parsed = MeetModel.readCurrent();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || !Array.isArray(parsed.athletes) || !Array.isArray(parsed.registrations)) {
      return blankMeetData();
    }
    return { ...blankMeetData(), ...parsed };
  } catch (error) {
    storageError = `读取报名数据失败：${error.message}`;
    return blankMeetData();
  }
}

function freshMeetData() {
  const stored = readMeetData();
  const memory = meetData && typeof meetData === 'object' ? meetData : {};
  const merged = { ...memory, ...stored, eventFormats: memory.eventFormats || stored.eventFormats };
  ['athletes', 'registrations', 'heats'].forEach(field => {
    if (Array.isArray(stored[field]) && stored[field].length) return;
    if (Array.isArray(memory[field]) && memory[field].length) merged[field] = memory[field];
  });
  return merged;
}

function persistArrangement(entries, settings) {
  if (storageError) { showArrangeAlert(storageError); return false; }
  try {
    const updated = {
      ...freshMeetData(),
      schedule: { version: 1, settings, entries },
    };
    persistedAt = Date.now();
    MeetModel.writeCurrent(updated);
    meetData = updated;
    currentEntries = entries;
    arrangeSettings = settings;
    renderArrange();
    return true;
  } catch (error) {
    showArrangeAlert(`保存编排失败：${error.message}`);
    return false;
  }
}

function currentRefereeDict() {
  return RefereeUtils.normalize(meetData?.referees).dict;
}

function refereeLabel(entry) {
  return RefereeUtils.labelOf(currentRefereeDict(), entry?.eventName);
}

function refereeFullLabel(entry) {
  return RefereeUtils.fullOf(currentRefereeDict(), entry?.eventName) || '待指派';
}

function trackEventNames() {
  const names = new Set();
  (meetData?.registrations || []).forEach(registration => {
    if (registration.isTeamEvent === true || registration.isTeam === true) return;
    if (/(团体|接力|4\s*[x×]\s*100\s*(?:米|m)?)/i.test(registration.eventName)) return;
    if (E.classifyVenue(registration.eventName, registration.eventType) !== 'track') return;
    names.add(String(registration.eventName).trim());
  });
  return [...names].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/* ---------------- 编排明细渲染 ---------------- */

function participantHTML(entry) {
  const athleteById = new Map((meetData.athletes || []).map(athlete => [athlete.id, athlete]));
  if (!entry.participantIds?.length) {
    return `<div class="arrange-participant-empty">${escapeHTML(entry.participantLabel || '参赛名单待定')}</div>`;
  }
  return entry.participantIds.map((id, index) => {
    const athlete = athleteById.get(id);
    if (!athlete) return '';
    const lane = Array.isArray(entry.lane) && entry.lane[index] ? `第${entry.lane[index]}道` : `顺序${index + 1}`;
    return `<span class="arrange-participant"><em>${escapeHTML(lane)}</em> ${escapeHTML(athlete.bibNumber || '—')} ${escapeHTML(athlete.name)}（${escapeHTML(athlete.className || '')}）</span>`;
  }).join('');
}

function entryCardHTML(entry, index) {
  const timeText = E.hasTime(entry) ? E.formatTimelineMoment(entry.startAt) : '待安排';
  const scope = `${entry.grade ? `${entry.grade}年级 · ` : ''}${E.normalizeGender(entry.genderGroup)}`;
  const groupText = E.roundLabel(entry);
  const count = entry.participantIds?.length || 0;
  const rosterCount = count || entry.qualifyingCount || '待定';
  const modeLabel = entry.eventType === 'track'
    ? '按道次'
    : `出场顺序（${entry.fieldOrderMode === 'random' ? '随机打乱' : '按班级轮流'}）`;
  return `<article class="arrange-card${E.hasTime(entry) ? ' has-time' : ''}">
    <div class="arrange-card-top">
      <span class="arrange-time${E.hasTime(entry) ? '' : ' pending'}">${escapeHTML(timeText)}</span>
      <span class="arrange-seq">#${entry.orderSeq || index + 1}</span>
    </div>
    <div class="arrange-card-head">
      <strong>${escapeHTML(entry.eventName)}</strong>
      <span class="arrange-card-meta">${escapeHTML(scope)} · ${escapeHTML(groupText)}</span>
    </div>
    <div class="arrange-card-stats">
      <span>${escapeHTML(entry.venue || E.venueByKey(E.venueKeyOf(entry)).name)}</span>
      <span>${count || entry.qualifyingCount || 0} 人</span>
      <span>${escapeHTML(modeLabel)}</span>
      <span>裁判：${escapeHTML(refereeLabel(entry))}</span>
    </div>
    ${entry.needsFlex ? '<span class="arrange-flag">🕒 需插空进行</span>' : ''}
    <details class="arrange-roster-details">
      <summary>道次 / 出场顺序（${rosterCount}）</summary>
      <div class="arrange-participants">${participantHTML(entry)}</div>
    </details>
  </article>`;
}

function renderVenueBooks(entries) {
  return `<div class="arrange-lanes">${E.VENUE_RESOURCES.map(venue => {
    const list = entries.filter(entry => E.venueKeyOf(entry) === venue.key);
    const participantTotal = list.reduce((sum, entry) => sum + (entry.participantIds?.length || 0), 0);
    return `<details class="arrange-venue" open>
      <summary class="arrange-venue-header">
        <span class="arrange-venue-title">${venue.icon} ${escapeHTML(venue.name)}</span>
        <span class="arrange-venue-hint">${list.length} 组 · ${participantTotal} 人次 · ${escapeHTML(venue.note)}</span>
      </summary>
      <div class="arrange-venue-body">${list.length
        ? list.map((entry, index) => entryCardHTML(entry, index)).join('')
        : '<div class="meet-empty">该场地暂无编排项目。</div>'}</div>
    </details>`;
  }).join('')}</div>`;
}

function renderArrange() {
  const summaryBox = document.getElementById('arrangeSummary');
  const booksBox = document.getElementById('arrangeVenueBooks');
  if (!summaryBox || !booksBox) return;
  const entries = currentEntries;
  const planned = entries.filter(E.hasTime).length;
  const pending = entries.length - planned;
  const uniqueAthletes = new Set(entries.flatMap(entry => entry.participantIds || [])).size;
  summaryBox.innerHTML = `
    <div class="arrange-stat"><strong>${entries.length}</strong><span>编排组数</span></div>
    <div class="arrange-stat"><strong>${uniqueAthletes}</strong><span>参赛人次去重</span></div>
    <div class="arrange-stat"><strong>${pending}</strong><span>待日程安排</span></div>
    <div class="arrange-stat"><strong>${planned}</strong><span>已排时间（兼容 / 日程）</span></div>
  `;
  const teamEvents = (Array.isArray(meetData?.events) ? meetData.events : [])
    .filter(ev => String(ev?.participation || '') === 'team').length;
  booksBox.innerHTML = (entries.length || meetData?.registrations?.length || teamEvents)
    ? ManualArrange.renderVenueProjectBooks(entries, meetData)
    : '<div class="meet-empty">当前赛事还没有报名数据，请先在【报名管理】导入报名。</div>';
  if (storageError) showArrangeAlert(storageError);
}

/* ---------------- 【自动编排】配置弹窗 ---------------- */

function renderArrangeFormatList() {
  const box = document.getElementById('arrangeFormatList');
  if (!box) return;
  const names = trackEventNames();
  if (!names.length) {
    box.innerHTML = '<div class="meet-empty">还没有径赛报名数据。</div>';
    return;
  }
  const saved = meetData.eventFormats || {};
  const laneLimit = E.normalizeLaneCount(arrangeSettings.laneCount);
  box.innerHTML = names.map(name => {
    const format = E.DEFAULT_EVENT_FORMAT === 'two-round' ? 'two-round' : 'one-shot';
    const current = saved[name] === 'two-round' ? 'two-round' : format;
    const registrations = (meetData.registrations || []).filter(item => String(item.eventName).trim() === name);
    const groups = Math.max(1, Math.ceil(registrations.length / laneLimit));
    return `<div class="arrange-format-row">
      <span class="arrange-format-name">${escapeHTML(name)}</span>
      <span class="arrange-format-meta">${registrations.length} 人 · 约 ${groups} 组</span>
      <select class="arrange-format-select" data-name="${escapeHTML(name)}" aria-label="${escapeHTML(name)}赛制">
        <option value="one-shot"${current === 'one-shot' ? ' selected' : ''}>仅一次决赛（一枪制）</option>
        <option value="two-round"${current === 'two-round' ? ' selected' : ''}>预赛 + 决赛（两枪制）</option>
      </select>
    </div>`;
  }).join('');
}

function closeArrangeModal() {
  const root = document.getElementById('arrangeModalRoot');
  if (root) root.innerHTML = '';
}

function openArrangeModal() {
  const root = document.getElementById('arrangeModalRoot');
  if (!root) return;
  const s = arrangeSettings || {};
  const days = E.normalizeDayTotal(s.days);
  const lanes = E.normalizeLaneCount(s.laneCount);
  const recovery = E.normalizeRecoveryMinutes(s.longRunRecoveryMinutes);
  const orderMode = s.fieldOrderMode === 'random' ? 'random' : 'class';
  root.innerHTML = `
    <div class="ev-modal-backdrop" id="arrangeModalBackdrop" onclick="if(event.target===this)closeArrangeModal()">
      <div class="ev-modal" role="dialog" aria-modal="true" aria-labelledby="arrangeModalTitle">
        <div class="ev-modal-header">
          <h2 id="arrangeModalTitle">自动编排设置</h2>
          <button class="ev-modal-close" type="button" aria-label="关闭" onclick="closeArrangeModal()">✕</button>
        </div>
        <form id="arrangeForm" class="ev-modal-form" onsubmit="submitArrangeForm(event)">
          <div class="ev-modal-body">
            <p class="meet-guidance">以下参数只用于推演场地并行、兼项避让与长跑恢复保护；编排结果<strong>不写具体日期和时间</strong>，只生成分组、出场顺序、道次与场地，时间统一在【日程】安排。</p>
            <div class="ev-field-row">
              <label class="ev-field"><span>比赛天数</span>
                <select id="arrangeDayTotal">
                  ${E.DAY_TOTAL_OPTIONS.map(item => `<option value="${item}"${item === days ? ' selected' : ''}>${item} 天</option>`).join('')}
                </select>
              </label>
              <label class="ev-field"><span>径赛跑道数</span>
                <select id="arrangeLaneCount">
                  ${E.TRACK_LANE_OPTIONS.map(item => `<option value="${item}"${item === lanes ? ' selected' : ''}>${item} 道</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="ev-field-row">
              <label class="ev-field"><span>长跑后休息（分钟）</span>
                <input id="arrangeRecoveryMinutes" type="number" min="0" max="180" step="5" value="${recovery}" title="跑完 400 米及以上至少休息这么久才排下一场；0 = 不限制">
              </label>
              <label class="ev-field"><span>田赛顺序</span>
                <select id="arrangeFieldOrderMode">
                  <option value="class"${orderMode === 'class' ? ' selected' : ''}>按班级轮流</option>
                  <option value="random"${orderMode === 'random' ? ' selected' : ''}>随机打乱</option>
                </select>
              </label>
            </div>
            <fieldset class="arrange-rules">
              <legend>编排规则</legend>
              <label><input id="arrangeSpreadByUnit" type="checkbox"${s.spreadByUnit !== false ? ' checked' : ''}> 同单位分散（按班级轮转穿插，避免同班连排）</label>
              <label><input id="arrangeBalanceGroups" type="checkbox"${s.balanceGroups !== false ? ' checked' : ''}> 均衡人数（按跑道数均分各组）</label>
              <label><input id="arrangeGradeRandom" type="checkbox"${Boolean(s.gradeRandom) ? ' checked' : ''}> 同年级内随机、按年级组顺序</label>
            </fieldset>
            <details class="arrange-format-panel">
              <summary>🏁 赛制设置（一枪制 / 两枪制，按项目自己定）</summary>
              <div class="arrange-format-body">
                <div class="arrange-format-actions">
                  <button class="btn btn-secondary" type="button" onclick="setArrangeAllFormats('one-shot')">全部设为一枪制</button>
                  <button class="btn btn-secondary" type="button" onclick="setArrangeAllFormats('two-round')">全部设为两枪制</button>
                </div>
                <div id="arrangeFormatList" class="arrange-format-list"></div>
              </div>
            </details>
          </div>
          <div class="ev-modal-footer">
            <button class="btn btn-secondary" type="button" onclick="closeArrangeModal()">取消</button>
            <button data-admin-only class="btn btn-primary" type="submit">开始编排</button>
          </div>
        </form>
      </div>
    </div>
  `;
  renderArrangeFormatList();
  Layout.centerEmbedModal(root.querySelector('#arrangeModalBackdrop'), root.querySelector('.ev-modal'));
}

function setArrangeAllFormats(format) {
  document.querySelectorAll('#arrangeFormatList .arrange-format-select').forEach(select => {
    select.value = format;
  });
}

function collectArrangeFormats() {
  const formats = { ...(meetData.eventFormats || {}) };
  document.querySelectorAll('#arrangeFormatList .arrange-format-select').forEach(select => {
    const name = String(select.dataset.name || '').trim();
    if (name) formats[name] = select.value === 'two-round' ? 'two-round' : 'one-shot';
  });
  return formats;
}

function readArrangeForm() {
  const val = id => String(document.getElementById(id)?.value ?? '').trim();
  return {
    days: val('arrangeDayTotal'),
    laneCount: Number(val('arrangeLaneCount')),
    longRunRecoveryMinutes: Number(val('arrangeRecoveryMinutes')),
    fieldOrderMode: val('arrangeFieldOrderMode'),
    spreadByUnit: Boolean(document.getElementById('arrangeSpreadByUnit')?.checked),
    balanceGroups: Boolean(document.getElementById('arrangeBalanceGroups')?.checked),
    gradeRandom: Boolean(document.getElementById('arrangeGradeRandom')?.checked),
  };
}

function submitArrangeForm(event) {
  event.preventDefault();
  if (storageError) { showArrangeAlert(storageError); return; }
  if (!meetData.registrations.length) {
    showArrangeAlert('当前没有可编排的报名记录。请先导入并保存运动员报名数据。');
    return;
  }
  const form = readArrangeForm();
  // 上午 / 下午时段统一在【日程 - 排时间】弹窗设置；编排推演沿用赛事既有时段或默认值
  const times = E.defaultSessionTimes(arrangeSettings);
  const trackDurationMinutes = E.normalizeDuration(
    Number.isInteger(arrangeSettings.trackDurationMinutes) ? arrangeSettings.trackDurationMinutes : E.DEFAULT_TRACK_DURATION,
    E.DEFAULT_TRACK_DURATION, 5, 120);
  const fieldDurationMinutes = E.normalizeDuration(
    Number.isInteger(arrangeSettings.fieldDurationMinutes) ? arrangeSettings.fieldDurationMinutes : E.DEFAULT_FIELD_DURATION,
    E.DEFAULT_FIELD_DURATION, 5, 480);
  const sessions = E.buildSessions(meetData.startDate || E.formatDateKey(new Date()),
    E.buildSessionPlan(form.days, times));
  if (!sessions.length || sessions.some(session => session.end.getHours() > 20)) {
    showArrangeAlert('比赛时段无效：结束时间必须晚于开始时间，且不能排到晚上 20:00 之后。');
    return;
  }
  const settings = {
    version: 1,
    date: meetData.startDate || E.formatDateKey(new Date()),
    days: E.normalizeDayTotal(form.days),
    start: times.morningStart,
    ...times,
    trackDurationMinutes,
    fieldDurationMinutes,
    longRunRecoveryMinutes: E.normalizeRecoveryMinutes(form.longRunRecoveryMinutes),
    laneCount: E.normalizeLaneCount(form.laneCount),
    fieldOrderMode: form.fieldOrderMode,
    spreadByUnit: form.spreadByUnit,
    balanceGroups: form.balanceGroups,
    gradeRandom: form.gradeRandom,
    sessions: sessions.map(session => ({
      key: session.key, label: session.label, dayIndex: session.dayIndex,
      start: E.formatClock(session.start), end: E.formatClock(session.end),
    })),
  };
  const result = E.buildArrangement({ ...meetData, eventFormats: collectArrangeFormats() }, settings, { inheritTimes: true });
  settings.eventFormats = collectArrangeFormats();
  if (!persistArrangement(result.entries, settings)) return;
  closeArrangeModal();
  showArrangeAlert('');
  const pendingCount = result.entries.filter(entry => !E.hasTime(entry)).length;
  showToastSafe(`编排完成：${result.entries.length} 组，其中 ${pendingCount} 组待日程安排${result.unscheduled.length ? `，${result.unscheduled.length} 个项目未能排入推演时段` : ''}`, result.unscheduled.length ? 'info' : 'success');
}

function clearAllArrangements() {
  if (storageError) { showArrangeAlert(storageError); return; }
  const hasHeats = Array.isArray(meetData?.heats) && meetData.heats.length > 0;
  if (!currentEntries.length && !hasHeats) {
    showToastSafe('当前赛事没有编排分组。', 'info');
    return;
  }
  if (!window.confirm('确定清空当前赛事的全部编排分组/出场顺序吗？报名和项目数据会保留。\n（分组清空后，依附于分组的日程时间也会一并清除。）')) return;
  try {
    const updated = {
      ...freshMeetData(),
      heats: [],
      schedule: { version: 1, settings: arrangeSettings || {}, entries: [] },
    };
    persistedAt = Date.now();
    MeetModel.writeCurrent(updated);
    meetData = updated;
    currentEntries = [];
    ManualArrange.closeDetail();
    renderArrange();
    showArrangeAlert('');
    showToastSafe('已清空全部编排，报名与项目数据已保留', 'info');
  } catch (error) {
    showArrangeAlert(`清空编排失败：${error.message}`);
  }
}

/* ---------------- 同步与初始化 ---------------- */

function bindCrossModuleMeetSync() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  const refresh = () => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      if (Date.now() - persistedAt < 600) return;
      const latest = readMeetData();
      meetData = latest;
      currentEntries = Array.isArray(latest.schedule?.entries) ? latest.schedule.entries : [];
      arrangeSettings = latest.schedule?.settings || {};
      renderArrange();
    }, 120);
  };
  window.addEventListener('store:sync', refresh);
  window.addEventListener('storage', refresh);
  window.addEventListener('store:recovered', refresh);
}

function initializeArrangePage() {
  ManualArrange.configure({
    getMeetData: () => meetData,
    getEntries: () => currentEntries,
    getSettings: () => arrangeSettings,
    persist: (entries, settings) => persistArrangement(entries, settings),
  });
  meetData = readMeetData();
  currentEntries = Array.isArray(meetData.schedule?.entries) ? meetData.schedule.entries : [];
  arrangeSettings = meetData.schedule?.settings || {};
  renderArrange();
  bindCrossModuleMeetSync();
}

Store.onReady(initializeArrangePage);

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.getElementById('arrangeModalBackdrop')) closeArrangeModal();
});
