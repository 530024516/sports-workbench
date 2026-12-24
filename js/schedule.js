/**
 * 运动会【日程】页：统一安排日期与时间。
 * - 【已编排】/【未编排】两个可折叠区，顶部统计已排 / 总轮次 / 未排数量；
 * - 【排时间】弹窗支持轮次开始 / 逐组排时间、勾选项目、上下调序、预览并保存；
 * - 点击项目后在下方查看顺序与道次并修改每组时间；
 * - 清空时间安排后项目回到【未编排】。所有打印入口已收拢到【打印中心】。
 */
'use strict';

Layout.init('sports-meet', '运动会编排 · 日程', '运动会编排');

const E = MeetArrangeEngine;
const VENUE_RESOURCES = E.VENUE_RESOURCES;
const MEET_STORAGE_KEY = 'pe_sports_meet_v1';
const pageContent = document.getElementById('page-content');

let meetData = null;
let currentSchedule = [];
let arrangeSettings = {};
let storageError = '';
let persistedAt = 0;
let syncTimer = 0;
let scheduleGradeFilter = 'all';
let scheduleGenderFilter = 'all';
let scheduleEventFilter = 'all';
let scheduleDayFilter = 'all';
let activeProjectKey = '';
let timeDraft = null;

pageContent.classList.add('schedule-page-shell');
pageContent.innerHTML = `
  <section class="schedule-hero">
    <div>
      <p class="sports-meet-eyebrow">SCHEDULE</p>
      <h1>日程</h1>
      <p>统一安排日期、时间与每组间隔；未排时间的项目留在【未编排】，排好后移入【已编排】。</p>
    </div>
    <div class="meet-toolbar-actions">
      <button data-admin-only class="btn btn-primary" type="button" onclick="openTimeModal()">🕒 排时间</button>
      <button data-admin-only class="btn btn-secondary" type="button" onclick="clearAllScheduleTimes()">清空时间安排</button>
    </div>
  </section>
  <div id="scheduleAlert" class="meet-alert" role="alert"></div>
  <section id="scheduleStats" class="schedule-stats"></section>
  <section class="card schedule-days-card">
    <div class="card-header">
      <div>
        <div class="card-title"><span>📅</span> 比赛日程</div>
        <div class="card-subtitle" id="scheduleSummary">尚未编排</div>
      </div>
      <div class="meet-toolbar-actions schedule-filters">
        <label>年级
          <select id="scheduleGradeFilter" aria-label="筛选赛程年级" onchange="updateScheduleFilters()">
            <option value="all">全部年级</option>
            <option value="1">一年级</option><option value="2">二年级</option>
            <option value="3">三年级</option><option value="4">四年级</option>
            <option value="5">五年级</option><option value="6">六年级</option>
          </select>
        </label>
        <label>性别
          <select id="scheduleGenderFilter" aria-label="筛选赛程性别" onchange="updateScheduleFilters()">
            <option value="all">全部性别</option><option value="male">男子组</option><option value="female">女子组</option>
          </select>
        </label>
        <label>项目
          <select id="scheduleEventFilter" aria-label="筛选赛程项目" onchange="updateScheduleFilters()">
            <option value="all">全部项目</option>
          </select>
        </label>
      </div>
    </div>
    <div class="card-body">
      <details class="schedule-fold" id="schedulePlannedFold" open>
        <summary>已编排 <span id="schedulePlannedCount">0 轮次</span></summary>
        <div id="schedulePlannedList" class="schedule-fold-body"></div>
      </details>
      <details class="schedule-fold" id="scheduleUnplannedFold" open>
        <summary>未编排 <span id="scheduleUnplannedCount">0 组</span></summary>
        <div id="scheduleUnplannedList" class="schedule-fold-body"></div>
      </details>
    </div>
  </section>
  <div id="scheduleDetailRoot"></div>
  <div id="scheduleConflictSummary" class="schedule-conflicts" role="status" aria-live="polite"></div>
  <div id="scheduleModalRoot"></div>
  <iframe id="scoreSheetFrame" class="score-sheet-frame" title="打印区" aria-hidden="true"></iframe>
`;

function escapeScheduleHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function showToastSafe(message, type = 'success') {
  if (typeof showToast === 'function') showToast(message, type);
  else console.log(`[Schedule] ${message}`);
}

function showScheduleError(message) {
  const box = document.getElementById('scheduleAlert');
  if (box) {
    box.textContent = message;
    box.classList.toggle('visible', Boolean(message));
  }
  if (message) console.warn('[Schedule]', message);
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

function persistSchedule(nextEntries, settings = arrangeSettings) {
  if (storageError) { showScheduleError(storageError); return false; }
  try {
    const updated = {
      ...freshMeetData(),
      schedule: { version: 1, settings: settings || {}, entries: nextEntries },
    };
    persistedAt = Date.now();
    MeetModel.writeCurrent(updated);
    meetData = updated;
    currentSchedule = nextEntries;
    arrangeSettings = settings || {};
    renderSchedule();
    showScheduleError('');
    return true;
  } catch (error) {
    showScheduleError(`保存日程失败：${error.message}`);
    return false;
  }
}

/* ---------------- 裁判字典（沿用 RefereeUtils） ---------------- */

let refereeDictCache = { source: null, dict: {} };
function currentRefereeDict() {
  const source = meetData?.referees;
  if (refereeDictCache.source === source) return refereeDictCache.dict;
  refereeDictCache = { source, dict: RefereeUtils.normalize(source).dict };
  return refereeDictCache.dict;
}
function refereeOf(entry) {
  if (!entry?.eventName) return [];
  return RefereeUtils.membersOf(currentRefereeDict(), entry.eventName);
}
function refereeLabel(entry) {
  return RefereeUtils.labelOf(currentRefereeDict(), entry?.eventName);
}
function refereeFullLabel(entry) {
  return RefereeUtils.fullOf(currentRefereeDict(), entry?.eventName) || '待指派';
}

/* ---------------- 筛选（与打印中心共用同一套条件） ---------------- */

function refreshEventFilterOptions() {
  const select = document.getElementById('scheduleEventFilter');
  if (!select) return;
  const names = [...new Set(currentSchedule.map(entry => entry.eventName).filter(Boolean))]
    .sort((a, b) => String(a).localeCompare(String(b), 'zh-CN'));
  const signature = names.join('\u0001');
  if (select.dataset.signature === signature) {
    if (scheduleEventFilter !== 'all' && !names.includes(scheduleEventFilter)) scheduleEventFilter = 'all';
    return;
  }
  select.dataset.signature = signature;
  select.innerHTML = `<option value="all">全部项目</option>`
    + names.map(name => `<option value="${escapeScheduleHTML(name)}">${escapeScheduleHTML(name)}</option>`).join('');
  if (!names.includes(scheduleEventFilter)) scheduleEventFilter = 'all';
  select.value = scheduleEventFilter;
}

function updateScheduleFilters() {
  scheduleGradeFilter = document.getElementById('scheduleGradeFilter')?.value || 'all';
  scheduleGenderFilter = document.getElementById('scheduleGenderFilter')?.value || 'all';
  scheduleEventFilter = document.getElementById('scheduleEventFilter')?.value || 'all';
  renderSchedule();
}

function filteredScheduleEntries() {
  return currentSchedule
    .filter(entry => (scheduleGradeFilter === 'all' || String(entry.grade || '') === scheduleGradeFilter)
      && (scheduleGenderFilter === 'all' || E.normalizeGenderGroup(entry.genderGroup) === scheduleGenderFilter)
      && (scheduleEventFilter === 'all' || entry.eventName === scheduleEventFilter))
    .sort((a, b) => {
      const ta = E.hasTime(a) ? new Date(a.startAt).getTime() : Number.MAX_SAFE_INTEGER;
      const tb = E.hasTime(b) ? new Date(b.startAt).getTime() : Number.MAX_SAFE_INTEGER;
      return ta - tb || (a.orderSeq || 0) - (b.orderSeq || 0);
    });
}

function scheduleFilterLabel() {
  const grade = scheduleGradeFilter === 'all' ? '全部年级' : `${scheduleGradeFilter}年级`;
  const gender = scheduleGenderFilter === 'all' ? '全部性别' : E.normalizeGender(scheduleGenderFilter);
  const event = scheduleEventFilter === 'all' ? '全部项目' : scheduleEventFilter;
  return `${grade} · ${gender} · ${event}`;
}

/** 日程按【项目 + 性别】聚合：男子50米 / 女子50米，不按年级拆分 */
function projectKeyOf(entry) {
  return `${String(entry?.eventName ?? '').trim()}|${E.normalizeGenderGroup(entry?.genderGroup)}`;
}

function projectTitleOf(entry) {
  const gender = E.normalizeGenderGroup(entry?.genderGroup) === 'female' ? '女子' : '男子';
  return `${gender}${String(entry?.eventName ?? '').trim()}`;
}

/** 同一项目+性别的组顺序：勾选同年级随机编排时低年级在前，否则按已编排混合组顺序 */
function orderedProjectGroups(entries, gradeRandom = Boolean(arrangeSettings.gradeRandom)) {
  const list = [...(entries || [])];
  if (gradeRandom) {
    return list.sort((a, b) => (Number(a.grade) || 0) - (Number(b.grade) || 0)
      || (a.groupNumber || 0) - (b.groupNumber || 0)
      || (a.orderSeq || 0) - (b.orderSeq || 0));
  }
  return list.sort((a, b) => (a.orderSeq || 0) - (b.orderSeq || 0)
    || (a.groupNumber || 0) - (b.groupNumber || 0));
}

function projectGroupMap(entries) {
  const map = new Map();
  (entries || []).forEach(entry => {
    const key = projectKeyOf(entry);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  });
  return [...map.entries()].map(([key, list]) => ({ key, entries: list }));
}

/** 【排时间】弹窗专用：只保留尚未排完时间的项目和待排组，已排组不参与勾选、计数与排序 */
function pendingProjectMap(entries) {
  return projectGroupMap(entries)
    .map(({ key, entries: list }) => {
      const pending = list.filter(entry => !E.hasTime(entry));
      return { key, entries: pending, total: list.length, timed: list.length - pending.length };
    })
    .filter(item => item.entries.length > 0);
}

function groupShortLabel(entry, index) {
  const num = entry.groupNumber || index + 1;
  return `${entry.grade ? `${entry.grade}年级` : ''}第${num}组`;
}

/* ---------------- 项目卡片与明细 ---------------- */

function renderParticipantList(entry, recoveryAthleteIds) {
  const athleteById = new Map((meetData.athletes || []).map(athlete => [athlete.id, athlete]));
  if (!entry.participantIds?.length) return escapeScheduleHTML(entry.participantLabel || '晋级名单待定');
  return entry.participantIds.map((id, index) => {
    const athlete = athleteById.get(id);
    if (!athlete) return '';
    const lane = Array.isArray(entry.lane) && entry.lane[index] ? `第${entry.lane[index]}道` : `顺序${index + 1}`;
    const label = `${lane} ${athlete.bibNumber || '—'} ${athlete.name}（${athlete.className}）`;
    const risky = recoveryAthleteIds?.has(id);
    return `<span class="schedule-participant${risky ? ' recovery' : ''}"${risky ? ' title="刚跑完长距离径赛，休息不够"' : ''}>`
      + `${escapeScheduleHTML(label)}${risky ? ' 💤体能恢复不足' : ''}</span>`;
  }).join('');
}

function renderConflictSummary(conflicts) {
  const container = document.getElementById('scheduleConflictSummary');
  if (!container) return;
  const overlapList = conflicts.overlapDetails || [];
  const recoveryList = conflicts.recoveryDetails || [];
  if (!overlapList.length && !recoveryList.length) {
    container.classList.remove('visible');
    container.innerHTML = '';
    return;
  }
  const athleteName = conflict => `${escapeScheduleHTML(conflict.athlete?.name || '未知运动员')}（${escapeScheduleHTML(conflict.athlete?.className || '')}）`;
  const entryLine = conflict => conflict.entries
    .slice()
    .sort((a, b) => new Date(a.startAt) - new Date(b.startAt))
    .map(entry => `${escapeScheduleHTML(entry.eventName)} ${escapeScheduleHTML(E.roundLabel(entry))}（${E.formatClock(new Date(entry.startAt))}）`)
    .join(' → ');
  container.classList.add('visible');
  container.innerHTML = [
    overlapList.length ? `<div class="schedule-conflict-group overlap">
      <strong>⚠ 时间重合冲突（共 ${overlapList.length} 人）</strong>
      <ul>${overlapList.map(conflict => `<li>${athleteName(conflict)}：${entryLine(conflict)}</li>`).join('')}</ul>
    </div>` : '',
    recoveryList.length ? `<div class="schedule-conflict-group recovery">
      <strong>💤 体能恢复不足 ${conflicts.recoveryMinutes} 分钟（共 ${recoveryList.length} 人）</strong>
      <ul>${recoveryList.map(conflict => `<li>${athleteName(conflict)}：${entryLine(conflict)} —— 仅间隔 ${conflict.gapMinutes} 分钟，还需再休息 ${conflict.neededMinutes} 分钟</li>`).join('')}</ul>
    </div>` : '',
  ].join('');
}

function projectCardHTML(key, entries, planMode) {
  const first = entries[0];
  const startTimes = entries.filter(E.hasTime).map(entry => new Date(entry.startAt).getTime());
  const timeLabel = planMode === 'planned' && startTimes.length
    ? `${E.formatClock(new Date(Math.min(...startTimes)))} – ${E.formatClock(new Date(Math.max(...startTimes) + (entries.find(e => new Date(e.startAt).getTime() === Math.max(...startTimes))?.durationMinutes || 0) * 60000))}`
    : '待安排';
  const athleteCount = new Set(entries.flatMap(entry => entry.participantIds || [])).size;
  const venues = [...new Set(entries.map(entry => entry.venue || E.venueByKey(E.venueKeyOf(entry)).name))].join('、');
  const active = activeProjectKey === key ? ' active' : '';
  return `<button type="button" class="schedule-project-card${active}" data-project-key="${escapeScheduleHTML(key)}"
    onclick="openProjectDetail('${escapeScheduleHTML(key)}')">
    <span class="schedule-project-time${planMode === 'unplanned' ? ' pending' : ''}">${escapeScheduleHTML(timeLabel)}</span>
    <span class="schedule-project-title">${escapeScheduleHTML(projectTitleOf(first))}</span>
    <span class="schedule-project-meta">${entries.length} 组 · ${athleteCount} 人 · ${escapeScheduleHTML(venues)} · 裁判 ${escapeScheduleHTML(refereeLabel(first))}</span>
    <span class="schedule-project-rounds">${escapeScheduleHTML(entries.map((entry, index) => groupShortLabel(entry, index)).join('、'))}</span>
  </button>`;
}

function renderPlannedList(entries) {
  const byDay = new Map();
  entries.forEach(entry => {
    const key = entry.dateKey || String(entry.startAt).slice(0, 10);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(entry);
  });
  const dayKeys = [...byDay.keys()].sort();
  return dayKeys.map(dayKey => {
    const dayEntries = byDay.get(dayKey);
    const byProject = new Map();
    dayEntries.forEach(entry => {
      const key = projectKeyOf(entry);
      if (!byProject.has(key)) byProject.set(key, []);
      byProject.get(key).push(entry);
    });
    const label = scheduleDayFilter !== 'all' && scheduleDayFilter !== dayKey ? '' : '';
    const sessions = [...new Set(dayEntries.map(entry => entry.sessionLabel).filter(Boolean))].join(' / ');
    return `<section class="schedule-day-group">
      <header class="schedule-day-head"><h3>${escapeScheduleHTML(dayKey)}${label}</h3><span>${dayEntries.length} 组${sessions ? ` · ${escapeScheduleHTML(sessions)}` : ''}</span></header>
      <div class="schedule-project-list">${[...byProject.entries()]
        .map(([key, list]) => projectCardHTML(key, list, 'planned')).join('')}</div>
    </section>`;
  }).join('') || '<div class="meet-empty">当前筛选下还没有排定时间的项目。</div>';
}

function renderUnplannedList(entries) {
  const byProject = new Map();
  entries.forEach(entry => {
    const key = projectKeyOf(entry);
    if (!byProject.has(key)) byProject.set(key, []);
    byProject.get(key).push(entry);
  });
  return `<div class="schedule-project-list">${[...byProject.entries()]
    .map(([key, list]) => projectCardHTML(key, list, 'unplanned')).join('')}</div>`;
}

function renderSchedule() {
  const plannedBox = document.getElementById('schedulePlannedList');
  const unplannedBox = document.getElementById('scheduleUnplannedList');
  if (!plannedBox || !unplannedBox) return;
  refreshEventFilterOptions();
  const filtered = filteredScheduleEntries();
  const planned = filtered.filter(E.hasTime);
  const unplanned = filtered.filter(entry => !E.hasTime(entry));
  const conflictInfo = E.findScheduleConflicts(planned, meetData.athletes || [], E.normalizeRecoveryMinutes(arrangeSettings.longRunRecoveryMinutes));
  renderConflictSummary(conflictInfo);

  document.getElementById('scheduleStats').innerHTML = `
    <div class="schedule-stat"><strong>${planned.length}</strong><span>已排时间（轮次）</span></div>
    <div class="schedule-stat"><strong>${filtered.length}</strong><span>共编排轮次</span></div>
    <div class="schedule-stat"><strong>${unplanned.length}</strong><span>未排时间（组）</span></div>
  `;
  document.getElementById('schedulePlannedCount').textContent = `${planned.length} 轮次`;
  document.getElementById('scheduleUnplannedCount').textContent = `${unplanned.length} 组`;
  plannedBox.innerHTML = renderPlannedList(planned);
  unplannedBox.innerHTML = renderUnplannedList(unplanned);
  document.getElementById('scheduleSummary').textContent =
    `${scheduleFilterLabel()} · 已排 ${planned.length} / 共 ${filtered.length} 轮次 · 未排 ${unplanned.length} 个`;
  updateSheetPrintHint();
  if (activeProjectKey && filtered.some(entry => projectKeyOf(entry) === activeProjectKey)) {
    renderProjectDetail(activeProjectKey, conflictInfo);
  } else {
    activeProjectKey = '';
    document.getElementById('scheduleDetailRoot').innerHTML = '';
  }
}

/** 兼容旧版按场地明细卡片渲染（保留时间/场地输入、名单展开、裁判信息） */
function renderScheduleLane(entries, conflictInfo, venue = E.VENUE_RESOURCES[0]) {
  if (!entries?.length) return '<div class="meet-empty">该场地暂无编排项目。</div>';
  const info = conflictInfo || { eventIds: new Set(), recoveryEventIds: new Set(), recoveryAthleteIds: new Set(), recoveryDetails: [] };
  const recoveryNotes = new Map();
  (info.recoveryDetails || []).forEach(detail => {
    const note = `${detail.athlete?.name || '未知运动员'} 刚跑完长距离径赛，仅间隔 ${detail.gapMinutes} 分钟，还需再休息 ${detail.neededMinutes} 分钟`;
    detail.entries.forEach(entry => recoveryNotes.set(entry.id, [...(recoveryNotes.get(entry.id) || []), note]));
  });
  return `<div class="schedule-timeline">${entries.map(entry => {
    const hasTime = E.hasTime(entry);
    const startTime = new Date(entry.startAt);
    const checkinTime = E.addMinutes(startTime, -(Number(entry.checkinMinutes) || 15));
    const conflicted = info.eventIds?.has(entry.id);
    const recoveryRisk = info.recoveryEventIds?.has(entry.id);
    const modeLabel = venue.key === 'track' ? E.roundLabel(entry)
      : `出场顺序${entry.fieldOrderMode === 'random' ? '（随机）' : '（按班级轮流）'}`;
    return `<article class="schedule-event-card ${conflicted ? 'schedule-conflict-card' : ''}${recoveryRisk ? ' schedule-recovery-card' : ''}">
      <div class="schedule-event-time">
        <span class="schedule-time-range">${hasTime ? `${escapeScheduleHTML(E.formatClock(startTime))}–${escapeScheduleHTML(E.formatClock(E.addMinutes(startTime, entry.durationMinutes)))}` : '待安排'}</span>
        ${hasTime ? `<span class="schedule-checkin">检录 ${escapeScheduleHTML(E.formatClock(checkinTime))}</span>` : ''}
      </div>
      <div class="schedule-event-content">
        <div class="schedule-event-head">
          <div class="schedule-event-title">
            <strong>${escapeScheduleHTML(entry.eventName)}</strong>
            <span class="meet-muted">${entry.grade ? `${entry.grade}年级 · ` : ''}${escapeScheduleHTML(E.normalizeGender(entry.genderGroup))} · ${escapeScheduleHTML(modeLabel)}</span>
          </div>
          <div class="schedule-event-referee" title="裁判组：${escapeScheduleHTML(refereeFullLabel(entry))}">👨‍⚖️ 裁判：${escapeScheduleHTML(refereeLabel(entry))}</div>
        </div>
        ${conflicted ? '<span class="schedule-warning">⚠ 需要手动调整</span>' : ''}
        ${(recoveryNotes.get(entry.id) || []).map(note => `<span class="schedule-warning schedule-recovery">💤 ${escapeScheduleHTML(note)}</span>`).join('')}
        ${entry.needsFlex ? '<span class="schedule-warning schedule-flex">🕒 需插空进行（兼项避让不开，请现场机动）</span>' : ''}
        <label class="schedule-inline-edit">开始时间
          <input class="schedule-datetime" aria-label="${escapeScheduleHTML(entry.eventName)}比赛时间"
            type="datetime-local" value="${hasTime ? escapeScheduleHTML(entry.startAt) : ''}"
            onchange="updateScheduleEntry('${escapeScheduleHTML(entry.id)}','startAt',this.value)">
          <span class="schedule-print-value">${hasTime ? escapeScheduleHTML(E.formatTimelineMoment(startTime)) : '待安排'}</span>
        </label>
        <label class="schedule-inline-edit">场地
          <input class="schedule-venue" aria-label="${escapeScheduleHTML(entry.eventName)}比赛场地"
            value="${escapeScheduleHTML(entry.venue || '')}"
            onchange="updateScheduleEntry('${escapeScheduleHTML(entry.id)}','venue',this.value)">
          <span class="schedule-print-value">${escapeScheduleHTML(entry.venue || '')}</span>
        </label>
        <details class="schedule-roster-details">
          <summary>运动员 / 出场顺序（${entry.participantIds?.length || '待定'}）</summary>
          <div class="schedule-participants">${renderParticipantList(entry, info.recoveryAthleteIds)}</div>
        </details>
      </div>
    </article>`;
  }).join('')}</div>`;
}

/* ---------------- 项目时间/顺序明细（点击项目后在下方展示） ---------------- */

function openProjectDetail(key) {
  activeProjectKey = key;
  renderSchedule();
  scrollToProjectDetail(key);
}

/** 点击项目卡片后展开并滚动到下方该项目的时间/顺序手动调整区，同时高亮当前项目 */
function scrollToProjectDetail(key) {
  const scroll = () => {
    const card = document.querySelector('#scheduleDetailRoot .schedule-project-detail');
    if (!card) return;
    card.classList.add('is-focused');
    document.querySelectorAll('.schedule-project-card.active').forEach(el => el.classList.add('is-focused'));
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      if (window.parent && window.parent !== window) {
        const frame = [...window.parent.document.querySelectorAll('iframe.sports-meet-frame')]
          .find(item => item.contentWindow === window);
        if (frame) {
          const top = frame.getBoundingClientRect().top + card.getBoundingClientRect().top
            + window.parent.scrollY - 12;
          window.parent.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        }
      }
    } catch (error) { /* 跨域时忽略，依赖 iframe 内 scrollIntoView */ }
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(scroll));
  else setTimeout(scroll, 0);
}

function renderProjectDetail(key, conflictInfo) {
  const root = document.getElementById('scheduleDetailRoot');
  if (!root || !key) return;
  const entries = orderedProjectGroups(currentSchedule.filter(entry => projectKeyOf(entry) === key));
  if (!entries.length) { root.innerHTML = ''; return; }
  const first = entries[0];
  const timed = entries.filter(E.hasTime);
  const firstStart = timed[0] ? String(timed[0].startAt) : '';
  const firstDate = firstStart ? firstStart.slice(0, 10) : (arrangeSettings.date || E.formatDateKey(new Date()));
  const firstTime = firstStart ? firstStart.slice(11, 16) : '08:30';
  const interval = Math.max(1, (timed.length > 1
    ? Math.round((new Date(timed[1].startAt) - new Date(timed[0].startAt)) / 60000)
    : (arrangeSettings.trackDurationMinutes || E.DEFAULT_TRACK_DURATION)));
  const info = conflictInfo || E.findScheduleConflicts(currentSchedule, meetData.athletes || [], E.normalizeRecoveryMinutes(arrangeSettings.longRunRecoveryMinutes));
  root.innerHTML = `
    <section class="card schedule-project-detail">
      <div class="card-header">
        <div>
          <div class="card-title"><span>🗓️</span> ${escapeScheduleHTML(projectTitleOf(first))}</div>
          <div class="card-subtitle">设置首组时间后保存，或逐组修改时间；清空单组时间即回到【未编排】</div>
        </div>
        <button class="btn btn-secondary" type="button" onclick="closeProjectDetail()">收起明细</button>
      </div>
      <div class="card-body">
        <div class="schedule-project-form">
          <label>首组日期 <input id="projectFirstDate" type="date" value="${escapeScheduleHTML(firstDate)}"></label>
          <label>首组时间 <input id="projectFirstTime" type="time" value="${escapeScheduleHTML(firstTime)}"></label>
          <label>每组间隔 / 用时（分钟） <input id="projectInterval" type="number" min="1" max="480" value="${interval}"></label>
          <button data-admin-only class="btn btn-primary" type="button" onclick="saveProjectTime('${escapeScheduleHTML(key)}')">保存本项目时间</button>
          <button data-admin-only class="btn btn-secondary" type="button" onclick="clearProjectTime('${escapeScheduleHTML(key)}')">清空本项目时间</button>
        </div>
        <div class="schedule-project-groups">
          ${entries.map((entry, index) => {
            const hasTime = E.hasTime(entry);
            return `<div class="schedule-group-row">
              <span class="schedule-group-index">${index + 1}. ${escapeScheduleHTML(groupShortLabel(entry, index))} · ${entry.participantIds?.length || 0} 人</span>
              <input class="schedule-datetime" type="datetime-local" aria-label="第${index + 1}组时间"
                value="${hasTime ? escapeScheduleHTML(entry.startAt) : ''}"
                onchange="updateScheduleEntry('${escapeScheduleHTML(entry.id)}','startAt',this.value)">
              <input class="schedule-venue" value="${escapeScheduleHTML(entry.venue || '')}" aria-label="第${index + 1}组场地"
                onchange="updateScheduleEntry('${escapeScheduleHTML(entry.id)}','venue',this.value)">
              <details class="schedule-roster-details">
                <summary>道次 / 名单（${entry.participantIds?.length || '待定'}）</summary>
                <div class="schedule-participants">${renderParticipantList(entry, info.recoveryAthleteIds)}</div>
              </details>
            </div>`;
          }).join('')}
        </div>
      </div>
    </section>`;
}

function closeProjectDetail() {
  activeProjectKey = '';
  const root = document.getElementById('scheduleDetailRoot');
  if (root) root.innerHTML = '';
  renderSchedule();
}

function saveProjectTime(key) {
  const entries = currentSchedule.filter(entry => projectKeyOf(entry) === key);
  if (!entries.length) return;
  const date = document.getElementById('projectFirstDate')?.value || arrangeSettings.date || E.formatDateKey(new Date());
  const time = document.getElementById('projectFirstTime')?.value || '08:30';
  const interval = Number(document.getElementById('projectInterval')?.value) || 15;
  const ids = entries.map(entry => entry.id);
  const updated = E.assignTimes(currentSchedule, { date, time, interval, order: ids }, arrangeSettings);
  if (persistSchedule(updated, arrangeSettings)) showToastSafe('本项目时间已保存', 'success');
}

function clearProjectTime(key) {
  const entries = currentSchedule.filter(entry => projectKeyOf(entry) === key);
  if (!entries.length) return;
  if (!window.confirm('确定清空本项目所有组的时间吗？清空后将移入【未编排】。')) return;
  if (persistSchedule(E.clearTimes(currentSchedule, entries.map(entry => entry.id)), arrangeSettings)) {
    showToastSafe('本项目时间已清空', 'info');
  }
}

function updateScheduleEntry(entryId, field, value) {
  const entry = currentSchedule.find(item => item.id === entryId);
  if (!entry) return;
  const next = currentSchedule.map(item => ({ ...item }));
  const target = next.find(item => item.id === entryId);
  if (field === 'startAt') {
    if (!value) {
      Object.assign(target, { startAt: '', dateKey: '', dayIndex: null, sessionLabel: '', timePlanned: false });
    } else if (Number.isNaN(new Date(value).getTime())) {
      showScheduleError('比赛时间格式无效，未保存修改。');
      renderSchedule();
      return;
    } else {
      const date = new Date(value);
      const morningEnd = arrangeSettings.morningEnd || '12:00';
      const [mh, mm] = morningEnd.split(':').map(Number);
      target.startAt = value;
      target.dateKey = E.formatDateKey(date);
      target.dayIndex = Math.max(0, Math.round((date - new Date(`${arrangeSettings.date || target.dateKey}T00:00:00`)) / 86400000));
      target.sessionLabel = date.getHours() < mh || (date.getHours() === mh && date.getMinutes() < mm) ? '上午' : '下午';
      target.timePlanned = true;
    }
  } else if (field === 'venue') {
    const venue = String(value || '').trim();
    if (!venue) { showScheduleError('比赛场地不能为空，未保存修改。'); renderSchedule(); return; }
    target.venue = venue;
    const matched = E.VENUE_RESOURCES.find(item => item.name === venue);
    if (matched) target.venueKey = matched.key;
  }
  persistSchedule(next, arrangeSettings);
}

/* ---------------- 【排时间】弹窗：勾选 / 调序 / 预览 / 保存 ---------------- */

function openTimeModal() {
  if (!currentSchedule.length) {
    showScheduleError('请先在【编排】页点击【自动编排】生成分组，再来排时间。');
    return;
  }
  const root = document.getElementById('scheduleModalRoot');
  if (!root) return;
  const date = arrangeSettings.date || E.formatDateKey(new Date());
  const times = E.defaultSessionTimes(arrangeSettings);
  const pendingKeys = pendingProjectMap(currentSchedule).map(item => item.key);
  timeDraft = {
    mode: 'round',
    date,
    time: times.morningStart,
    interval: E.normalizeDuration(arrangeSettings.trackDurationMinutes, E.DEFAULT_TRACK_DURATION, 1, 600),
    morningStart: times.morningStart,
    morningEnd: times.morningEnd,
    afternoonStart: times.afternoonStart,
    afternoonEnd: times.afternoonEnd,
    days: E.normalizeDayTotal(arrangeSettings.days),
    gradeRandom: Boolean(arrangeSettings.gradeRandom),
    selected: [...pendingKeys],
    order: [...pendingKeys],
    previewed: false,
    previewHTML: '',
  };
  renderTimeModal();
}

function closeTimeModal() {
  const root = document.getElementById('scheduleModalRoot');
  if (root) root.innerHTML = '';
  timeDraft = null;
}

function setTimeDraftMode(mode) {
  if (!timeDraft) return;
  timeDraft.mode = mode === 'group' ? 'group' : 'round';
  timeDraft.previewed = false;
  renderTimeModal();
}

function setTimeDraftGradeRandom(checked) {
  if (!timeDraft) return;
  timeDraft.gradeRandom = Boolean(checked);
  timeDraft.previewed = false;
  renderTimeModal();
}

function syncTimeDraftOrder(selected) {
  if (!timeDraft) return;
  const oldOrder = timeDraft.order;
  const set = new Set(selected);
  const next = oldOrder.filter(key => set.has(key));
  pendingProjectMap(currentSchedule).forEach(({ key }) => {
    if (set.has(key) && !next.includes(key)) next.push(key);
  });
  timeDraft.selected = next;
  timeDraft.order = next;
  timeDraft.previewed = false;
  renderTimeModal();
}

function toggleTimeDraft(key, checked) {
  if (!timeDraft) return;
  syncTimeDraftOrder(checked
    ? [...timeDraft.selected, key]
    : timeDraft.selected.filter(item => item !== key));
}

/** 全选 / 清空所有待排项目勾选（已排完项目不参与） */
function toggleAllTimeDraft(checked) {
  if (!timeDraft) return;
  const allKeys = pendingProjectMap(currentSchedule).map(item => item.key);
  syncTimeDraftOrder(checked ? allKeys : []);
}

function renderTimeOrderRowsHTML(byKey) {
  return timeDraft.order.length ? timeDraft.order.map((key, index) => {
    const list = byKey.get(key) || [];
    const title = list[0] ? projectTitleOf(list[0]) : String(key).split('|')[0];
    return `<div class="time-draft-row" data-order-index="${index}">
      <span>${index + 1}. ${escapeScheduleHTML(title)}（${list.length} 组待排）</span>
      <button type="button" title="上移" onclick="moveTimeDraft(${index},-1,event)"${index === 0 ? ' disabled' : ''}>↑</button>
      <button type="button" title="下移" onclick="moveTimeDraft(${index},1,event)"${index === timeDraft.order.length - 1 ? ' disabled' : ''}>↓</button>
    </div>`;
  }).join('') : '<p class="meet-muted">请先在左侧勾选项目。</p>';
}

function moveTimeDraft(index, delta, event) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  if (!timeDraft) return;
  const order = [...timeDraft.order];
  const target = index + delta;
  if (target < 0 || target >= order.length) return;
  // 只交换顺序数组中的相邻两项，增量重绘顺序列表，不重建整个弹窗、不改动外层滚动容器
  [order[index], order[target]] = [order[target], order[index]];
  timeDraft.order = order;
  timeDraft.previewed = false;
  const root = document.getElementById('scheduleModalRoot');
  const body = root?.querySelector('.ev-modal-body');
  const listEl = root?.querySelector('.time-draft-order .time-draft-list');
  const bodyScrollTop = body?.scrollTop || 0;
  const listScrollTop = listEl?.scrollTop || 0;
  if (listEl) {
    const byKey = new Map(pendingProjectMap(currentSchedule).map(item => [item.key, item.entries]));
    listEl.innerHTML = renderTimeOrderRowsHTML(byKey);
    listEl.scrollTop = listScrollTop;
    const movedRow = listEl.querySelector(`[data-order-index="${target}"]`);
    if (movedRow) movedRow.classList.add('is-moved');
  }
  if (body) body.scrollTop = bodyScrollTop;
  const previewBox = root?.querySelector('#timePreviewBox');
  if (previewBox) previewBox.innerHTML = '<p class="meet-muted">顺序已调整，点击【预览】查看每个项目 / 组的新时间安排。</p>';
}

function updateDraftField(field, value) {
  if (!timeDraft) return;
  timeDraft[field] = value;
  timeDraft.previewed = false;
  const box = document.getElementById('timePreviewBox');
  if (box) box.innerHTML = '<p class="meet-muted">参数已修改，请重新点击【预览】。</p>';
}

/** 按勾选的【项目 + 性别】顺序展开待排组：按年级从低到高（同年级随机）或按已有混合组顺序 */
function expandTimeDraftOrder() {
  const byKey = new Map(pendingProjectMap(currentSchedule).map(item => [item.key, item.entries]));
  const expanded = [];
  timeDraft.order.forEach(key => {
    orderedProjectGroups(byKey.get(key), timeDraft.gradeRandom).forEach(entry => expanded.push(entry));
  });
  return expanded;
}

function clockToMinutes(value, fallback) {
  return E.TIME_PATTERN.test(String(value || ''))
    ? String(value).split(':').reduce((total, part) => total * 60 + Number(part), 0)
    : fallback;
}

/** 排时间弹窗的上午 / 下午时段（默认 08:30–12:00 / 13:30–17:00） */
function draftSessionTimes() {
  return {
    morningStart: E.TIME_PATTERN.test(String(timeDraft.morningStart || '')) ? timeDraft.morningStart : '08:30',
    morningEnd: E.TIME_PATTERN.test(String(timeDraft.morningEnd || '')) ? timeDraft.morningEnd : '12:00',
    afternoonStart: E.TIME_PATTERN.test(String(timeDraft.afternoonStart || '')) ? timeDraft.afternoonStart : '13:30',
    afternoonEnd: E.TIME_PATTERN.test(String(timeDraft.afternoonEnd || '')) ? timeDraft.afternoonEnd : '17:00',
  };
}

/**
 * 从首轮时间按间隔顺排，并严格遵守上午/下午时段与午休：
 * - 下一组会超过上午结束时间 → 跳到下午开始时间（留出中午休息）；
 * - 下午排满且比赛天数还有 → 顺延到第二天上午开始；
 * - 若组数超过配置天数容量，自动扩展天数，绝不跨过午休或排到晚上。
 */
function computeTimeDraft() {
  const date = String(timeDraft.date || '').slice(0, 10);
  const times = draftSessionTimes();
  const time = E.TIME_PATTERN.test(String(timeDraft.time || '')) ? timeDraft.time : times.morningStart;
  const interval = E.normalizeDuration(timeDraft.interval, 15, 1, 600);
  const expanded = expandTimeDraftOrder();
  const morningSpan = Math.max(0, clockToMinutes(times.morningEnd, 720) - clockToMinutes(times.morningStart, 510));
  const afternoonSpan = Math.max(0, clockToMinutes(times.afternoonEnd, 1020) - clockToMinutes(times.afternoonStart, 810));
  const slotsPerDay = Math.max(2, Math.floor(morningSpan / interval) + Math.floor(afternoonSpan / interval));
  const baseDays = Math.max(1, Math.ceil(E.normalizeDayTotal(timeDraft.days || arrangeSettings.days || 2)));
  const neededDays = Math.max(baseDays, Math.ceil(expanded.length / slotsPerDay) + 1);
  const sessions = E.buildSessions(date, E.buildSessionPlan(neededDays, times));
  if (!sessions.length) return new Map();

  const [yy, mm, dd] = date.split('-').map(Number);
  const [hh, mi] = time.split(':').map(Number);
  let cursor = new Date(yy, mm - 1, dd, hh, mi);
  let sessionIndex = 0;
  while (sessionIndex < sessions.length - 1 && cursor >= sessions[sessionIndex].end) sessionIndex += 1;
  if (cursor < sessions[sessionIndex].start) cursor = new Date(sessions[sessionIndex].start);
  const planned = new Map();
  expanded.forEach((entry, index) => {
    if (index > 0) {
      const candidate = E.addMinutes(cursor, interval);
      if (candidate >= sessions[sessionIndex].end) {
        sessionIndex += 1;
        if (sessionIndex >= sessions.length) {
          planned.set(entry.id, new Date(sessions[sessions.length - 1].end));
          return;
        }
        cursor = new Date(sessions[sessionIndex].start);
      } else {
        cursor = candidate;
      }
    }
    let guard = 0;
    while (cursor >= sessions[sessionIndex].end && sessionIndex < sessions.length - 1 && guard++ < 100) {
      sessionIndex += 1;
      cursor = new Date(sessions[sessionIndex].start);
    }
    planned.set(entry.id, new Date(cursor));
  });
  return planned;
}

function previewTimeDraft() {
  if (!timeDraft) return;
  if (!timeDraft.order.length) {
    showScheduleError('请至少勾选一个需要排时间的项目 / 组。');
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(timeDraft.date || ''))) {
    showScheduleError('请选择有效的首轮日期。');
    return;
  }
  const expanded = expandTimeDraftOrder();
  const planned = computeTimeDraft();
  const rows = expanded.map((entry, index) => {
    const start = planned.get(entry.id);
    return `<tr>
      <td>${escapeScheduleHTML(E.formatTimelineMoment(start))}</td>
      <td>${escapeScheduleHTML(projectTitleOf(entry))}</td>
      <td>${escapeScheduleHTML(groupShortLabel(entry, index))}</td>
      <td>${escapeScheduleHTML(entry.venue || '')}</td>
      <td>${entry.participantIds?.length || 0} 人</td>
    </tr>`;
  }).join('');
  timeDraft.previewed = true;
  timeDraft.previewHTML = `<table class="schedule-preview-table"><thead><tr>
    <th>新时间</th><th>项目</th><th>轮次 / 组别</th><th>场地</th><th>人数</th>
  </tr></thead><tbody>${rows}</tbody></table>`;
  renderTimeModal();
}

function saveTimeDraft(keepOpen = false) {
  if (!timeDraft) return;
  if (!timeDraft.order.length) { showScheduleError('请至少勾选一个需要排时间的项目。'); return; }
  const expanded = expandTimeDraftOrder();
  const planned = computeTimeDraft();
  const overrides = {};
  const orderedIds = [];
  expanded.forEach(entry => {
    orderedIds.push(entry.id);
    const start = planned.get(entry.id);
    if (start) overrides[entry.id] = { date: E.formatDateKey(start), time: E.formatClock(start) };
  });
  if (!orderedIds.length) { showScheduleError('所选项目下没有可排时间的分组。'); return; }
  const sessionSettings = { ...arrangeSettings, ...draftSessionTimes(), days: timeDraft.days || arrangeSettings.days };
  const assigned = E.assignTimes(currentSchedule, {
    date: timeDraft.date, time: timeDraft.time, interval: timeDraft.interval,
    order: orderedIds, overrides,
  }, sessionSettings);
  // 未勾选的分组保持原状态（原本无时间的仍留在【未编排】）
  const plannedIdSet = new Set(orderedIds);
  const originalById = new Map(currentSchedule.map(entry => [entry.id, entry]));
  const updated = assigned.map(entry => {
    if (plannedIdSet.has(entry.id)) return entry;
    const original = originalById.get(entry.id);
    return E.hasTime(original) ? original
      : { ...entry, startAt: '', dateKey: '', dayIndex: null, sessionLabel: '', timePlanned: false };
  });
  const count = orderedIds.length;
  if (!persistSchedule(updated, sessionSettings)) return;
  if (keepOpen) {
    // 保存当前批次但不关闭弹窗：已排完项目即时移除，部分已排项目保留并更新标注，自动取消勾选便于下一批
    const remainingKeys = pendingProjectMap(currentSchedule).map(item => item.key);
    const remainingSet = new Set(remainingKeys);
    timeDraft.order = timeDraft.order.filter(key => remainingSet.has(key));
    timeDraft.selected = [...timeDraft.order];
    timeDraft.previewed = false;
    timeDraft.previewHTML = '';
    renderTimeModal();
    showToastSafe('已保存当前批次，可继续选择下一批');
    return;
  }
  closeTimeModal();
  showToastSafe(`已为 ${count} 个组安排时间，已移入【已编排】`);
}

function renderTimeModal() {
  const root = document.getElementById('scheduleModalRoot');
  if (!root || !timeDraft) return;
  // 重建弹窗时保留弹窗 body 与各列表的滚动位置，避免页面 / 弹窗跳到最上方
  const scrollSnapshot = {
    body: root.querySelector('.ev-modal-body')?.scrollTop || 0,
    select: root.querySelector('.time-draft-select .time-draft-list')?.scrollTop || 0,
    order: root.querySelector('.time-draft-order .time-draft-list')?.scrollTop || 0,
    preview: root.querySelector('#timePreviewBox')?.scrollTop || 0,
  };
  const selectedSet = new Set(timeDraft.order);
  const projects = pendingProjectMap(currentSchedule);
  const byKey = new Map(projects.map(item => [item.key, item.entries]));
  root.innerHTML = `
    <div class="ev-modal-backdrop" id="timeModalBackdrop" onclick="if(event.target===this)closeTimeModal()">
      <div class="ev-modal" role="dialog" aria-modal="true" aria-labelledby="timeModalTitle">
        <div class="ev-modal-header">
          <h2 id="timeModalTitle">排时间</h2>
          <button class="ev-modal-close" type="button" aria-label="关闭" onclick="closeTimeModal()">✕</button>
        </div>
        <div class="ev-modal-body">
          <div class="meet-segment" role="group" aria-label="排时间模式">
            <button type="button" class="ev-segment-btn${timeDraft.mode === 'round' ? ' is-active' : ''}" onclick="setTimeDraftMode('round')">轮次开始时间</button>
            <button type="button" class="ev-segment-btn${timeDraft.mode === 'group' ? ' is-active' : ''}" onclick="setTimeDraftMode('group')">逐组排时间</button>
          </div>
          <div class="ev-field-row ev-field-row-3">
            <label class="ev-field"><span>首轮日期</span>
              <input id="timeDraftDate" type="date" value="${escapeScheduleHTML(timeDraft.date)}" onchange="updateDraftField('date',this.value)"></label>
            <label class="ev-field"><span>首轮时间</span>
              <input id="timeDraftTime" type="time" value="${escapeScheduleHTML(timeDraft.time)}" onchange="updateDraftField('time',this.value)"></label>
            <label class="ev-field"><span>间隔（分钟）</span>
              <input id="timeDraftInterval" type="number" min="1" max="600" value="${timeDraft.interval}" onchange="updateDraftField('interval',Number(this.value))"></label>
          </div>
          <div class="ev-field-row">
            <label class="ev-field"><span>上午时段</span>
              <span class="schedule-time-pair">
                <input id="timeDraftMorningStart" type="time" value="${escapeScheduleHTML(timeDraft.morningStart)}" aria-label="上午开始时间" onchange="updateDraftField('morningStart',this.value)">
                <span class="schedule-time-dash">–</span>
                <input id="timeDraftMorningEnd" type="time" value="${escapeScheduleHTML(timeDraft.morningEnd)}" aria-label="上午结束时间" onchange="updateDraftField('morningEnd',this.value)">
              </span>
            </label>
            <label class="ev-field"><span>下午时段</span>
              <span class="schedule-time-pair">
                <input id="timeDraftAfternoonStart" type="time" value="${escapeScheduleHTML(timeDraft.afternoonStart)}" aria-label="下午开始时间" onchange="updateDraftField('afternoonStart',this.value)">
                <span class="schedule-time-dash">–</span>
                <input id="timeDraftAfternoonEnd" type="time" value="${escapeScheduleHTML(timeDraft.afternoonEnd)}" aria-label="下午结束时间" onchange="updateDraftField('afternoonEnd',this.value)">
              </span>
            </label>
          </div>
          <label class="time-grade-toggle">
            <input type="checkbox"${timeDraft.gradeRandom ? ' checked' : ''} onchange="setTimeDraftGradeRandom(this.checked)">
            同年级内随机、按年级组顺序（勾选后各组按低年级到高年级顺序排时间；未勾选按已编排混合组顺序）
          </label>
          <div class="time-draft-columns">
            <section class="time-draft-select">
              <h3><label class="time-select-all"><input id="timeDraftSelectAll" type="checkbox" onchange="toggleAllTimeDraft(this.checked)"> 全选</label>勾选项目（按项目 + 性别，共 ${projects.length}）</h3>
              ${projects.length ? `<div class="time-draft-list">${projects.map(({ key, entries, timed, total }) => {
                const first = entries[0];
                return `<label class="time-draft-item">
                  <input type="checkbox"${selectedSet.has(key) ? ' checked' : ''} data-key="${escapeScheduleHTML(key)}"
                    onchange="toggleTimeDraft(this.dataset.key,this.checked)">
                  <span>${escapeScheduleHTML(projectTitleOf(first))}</span>
                  <em>${timed ? `已排 ${timed}/${total} 组·待安排` : `${entries.length} 组·待安排`}</em>
                </label>`;
              }).join('')}</div>` : '<div class="time-draft-empty">所有项目均已安排时间</div>'}
            </section>
            <section class="time-draft-order">
              <h3>先后顺序（勾选顺序，可上下调整）</h3>
              <div class="time-draft-list">${renderTimeOrderRowsHTML(byKey)}</div>
            </section>
          </div>
          <div id="timePreviewBox" class="time-preview-box">
            ${timeDraft.previewed ? timeDraft.previewHTML : '<p class="meet-muted">调整好顺序后点击【预览】查看每个项目 / 组的新时间安排。</p>'}
          </div>
        </div>
        <div class="ev-modal-footer">
          <button class="btn btn-secondary" type="button" onclick="closeTimeModal()">取消</button>
          <button class="btn btn-secondary" type="button" onclick="previewTimeDraft()">预览</button>
          <button data-admin-only class="btn btn-secondary" type="button" onclick="saveTimeDraft(true)"${projects.length ? '' : ' disabled'}>保存并继续</button>
          <button data-admin-only class="btn btn-primary" type="button" onclick="saveTimeDraft(false)"${projects.length ? '' : ' disabled'}>保存</button>
        </div>
      </div>
    </div>
  `;
  const body = root.querySelector('.ev-modal-body');
  const selectList = root.querySelector('.time-draft-select .time-draft-list');
  const orderList = root.querySelector('.time-draft-order .time-draft-list');
  const previewBox = root.querySelector('#timePreviewBox');
  const selectAll = root.querySelector('#timeDraftSelectAll');
  if (selectAll) {
    const selectedCount = timeDraft.order.length;
    selectAll.checked = projects.length > 0 && selectedCount === projects.length;
    selectAll.indeterminate = selectedCount > 0 && selectedCount < projects.length;
  }
  if (body) body.scrollTop = scrollSnapshot.body;
  if (selectList) selectList.scrollTop = scrollSnapshot.select;
  if (orderList) orderList.scrollTop = scrollSnapshot.order;
  if (previewBox) previewBox.scrollTop = scrollSnapshot.preview;
  Layout.centerEmbedModal(root.querySelector('#timeModalBackdrop'), root.querySelector('.ev-modal'));
}

function clearAllScheduleTimes() {
  if (!currentSchedule.some(E.hasTime)) { showToastSafe('当前没有已安排的时间。', 'info'); return; }
  if (!window.confirm('确定清空所有已安排的时间吗？所有项目将回到【未编排】，分组与顺序不会丢失。')) return;
  if (persistSchedule(E.clearTimes(currentSchedule), arrangeSettings)) showToastSafe('已清空全部时间安排', 'info');
}

/* ---------------- 打印核心兼容包装（入口在【打印中心】） ---------------- */

function configureScoreSheet() {
  return MeetScoreSheet.configure({
    getMeetData: () => meetData || {},
    getEntries: () => currentSchedule,
    getFilteredEntries: () => filteredScheduleEntries(),
    getFilterLabel: () => scheduleFilterLabel(),
    getRefereeDict: () => currentRefereeDict(),
    getConflictInfo: () => E.findScheduleConflicts(currentSchedule, meetData?.athletes || [], E.normalizeRecoveryMinutes(arrangeSettings.longRunRecoveryMinutes)),
    getLayoutSelectNode: () => document.getElementById('sheetLayoutMode'),
    getHintNode: () => document.getElementById('sheetPrintHint'),
    getPrintFrameId: () => 'scoreSheetFrame',
    showToast: showToastSafe,
    showError: showScheduleError,
  });
}
function buildScoreSheetHTML(entry, mode) { return MeetScoreSheet.buildScoreSheetHTML(entry, mode); }
function buildScoreSheetsHTML(entries, mode) { return MeetScoreSheet.buildScoreSheetsHTML(entries, mode); }
function loadSheetLayoutMode() { return MeetScoreSheet.loadSheetLayoutMode(); }
function updateSheetLayoutMode() { return MeetScoreSheet.updateSheetLayoutMode(); }
function updateSheetPrintHint() { return MeetScoreSheet.updateSheetPrintHint(); }
function printFilteredScoreSheets() { return MeetScoreSheet.printFilteredScoreSheets(); }
function printAllScoreSheets() { return MeetScoreSheet.printAllScoreSheets(); }
function exportScheduleWord() { return MeetScoreSheet.exportScheduleWord(); }

/* ---------------- 同步与初始化 ---------------- */

function bindCrossModuleMeetSync() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  const refresh = () => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      if (Date.now() - persistedAt < 600) return;
      const latest = readMeetData();
      const changed = JSON.stringify(latest.schedule?.entries) !== JSON.stringify(currentSchedule);
      const refereesChanged = JSON.stringify(latest.referees || {}) !== JSON.stringify(meetData?.referees || {});
      meetData = latest;
      arrangeSettings = latest.schedule?.settings || {};
      currentSchedule = Array.isArray(latest.schedule?.entries) ? latest.schedule.entries : [];
      if (changed || refereesChanged) renderSchedule();
    }, 120);
  };
  window.addEventListener('store:sync', refresh);
  window.addEventListener('storage', refresh);
  window.addEventListener('store:recovered', refresh);
}

function initializeSchedulePage() {
  meetData = readMeetData();
  currentSchedule = Array.isArray(meetData.schedule?.entries) ? meetData.schedule.entries : [];
  arrangeSettings = meetData.schedule?.settings || {};
  configureScoreSheet();
  document.getElementById('scheduleGradeFilter').value = scheduleGradeFilter;
  document.getElementById('scheduleGenderFilter').value = scheduleGenderFilter;
  renderSchedule();
  bindCrossModuleMeetSync();
  if (storageError) showScheduleError(storageError);
}

Store.onReady(initializeSchedulePage);

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && document.getElementById('timeModalBackdrop')) closeTimeModal();
});
