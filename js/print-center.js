/**
 * 运动会【打印中心】页：集中所有打印 / 导出入口。
 * 报名表、秩序册、检录单、成绩记录表、成绩册、团体总分统一在此处理；
 * 沿用 MeetScoreSheet 的 A4 排版、紧凑拼版与条件筛选，不散落在编排 / 日程 / 总览页。
 */
'use strict';

Layout.init('sports-meet', '运动会编排 · 打印中心', '运动会编排');

const E = MeetArrangeEngine;
const pageContent = document.getElementById('page-content');

let meetData = null;
let currentEntries = [];
let gradeFilter = 'all';
let genderFilter = 'all';
let eventFilter = 'all';
let unitFilter = 'all';
let syncTimer = 0;

pageContent.classList.add('schedule-page-shell');
pageContent.innerHTML = `
  <section class="print-center-hero">
    <div>
      <p class="sports-meet-eyebrow">PRINT CENTER</p>
      <h1>打印中心</h1>
      <p>报名表、秩序册、检录单、成绩记录表、成绩册与团体总分统一打印 / 导出。</p>
    </div>
  </section>
  <section class="card print-center-filters">
    <div class="card-body">
      <div class="print-filter-grid">
        <label>年级
          <select id="pcGradeFilter" onchange="updatePrintFilters()">
            <option value="all">全部年级</option>
            <option value="1">一年级</option><option value="2">二年级</option>
            <option value="3">三年级</option><option value="4">四年级</option>
            <option value="5">五年级</option><option value="6">六年级</option>
          </select>
        </label>
        <label>性别
          <select id="pcGenderFilter" onchange="updatePrintFilters()">
            <option value="all">全部性别</option>
            <option value="male">男子组</option><option value="female">女子组</option>
          </select>
        </label>
        <label>项目
          <select id="pcEventFilter" onchange="updatePrintFilters()">
            <option value="all">全部项目</option>
          </select>
        </label>
        <label>单位 / 班级
          <select id="pcUnitFilter" onchange="updatePrintFilters()">
            <option value="all">全部单位</option>
          </select>
        </label>
        <label class="sheet-layout-mode">成绩表排版
          <select id="sheetLayoutMode" aria-label="成绩表排版方式" onchange="updateSheetLayoutMode()">
            <option value="compact">紧凑拼版（省纸版，推荐）</option>
            <option value="single">一表一页（大字版）</option>
          </select>
        </label>
      </div>
      <p class="meet-muted" id="sheetPrintHint">成绩表：0 张</p>
    </div>
  </section>
  <div id="printCenterAlert" class="meet-alert" role="alert"></div>
  <section class="print-center-grid">
    <article class="card print-center-card">
      <div class="card-header"><div class="card-title"><span>📝</span> 报名表打印</div></div>
      <div class="card-body">
        <p class="meet-muted">按当前筛选的单位 / 年级打印报名汇总表，或导出每单位一份 Excel 报名表。</p>
        <div class="print-center-actions">
          <button class="btn btn-secondary" type="button" onclick="printRegistration()">🖨️ 打印报名表</button>
          <button class="btn btn-primary" type="button" onclick="exportRegistrationExcel()">📤 导出报名表 Excel</button>
        </div>
      </div>
    </article>
    <article class="card print-center-card">
      <div class="card-header"><div class="card-title"><span>📖</span> 秩序册打印</div></div>
      <div class="card-body">
        <p class="meet-muted">按当前赛事报名、编排与日程输出秩序册（封面、代表队名单、竞赛日程表、各项目分组名单，A4 纵向），或导出 Word 秩序册。</p>
        <div class="print-center-actions">
          <button class="btn btn-primary" type="button" onclick="printOrderBook()">🖨️ 打印 / 导出 PDF</button>
          <button class="btn btn-secondary" type="button" onclick="exportScheduleWord()">📄 导出 Word</button>
        </div>
      </div>
    </article>
    <article class="card print-center-card">
      <div class="card-header"><div class="card-title"><span>✅</span> 检录单打印</div></div>
      <div class="card-body">
        <p class="meet-muted">按场次打印检录时间、场地、裁判与运动员检录名单（A4 纵向）。</p>
        <div class="print-center-actions">
          <button class="btn btn-primary" type="button" onclick="printCheckin()">🖨️ 打印检录单</button>
        </div>
      </div>
    </article>
    <article class="card print-center-card">
      <div class="card-header"><div class="card-title"><span>📋</span> 成绩记录表打印</div></div>
      <div class="card-body">
        <p class="meet-muted">沿用紧凑拼版（省纸）或一表一页（大字）排版，支持按条件筛选与一键全量。</p>
        <div class="print-center-actions">
          <button class="btn btn-secondary" type="button" onclick="printFilteredScoreSheets()">🖨️ 按条件打印成绩表</button>
          <button class="btn btn-primary" type="button" onclick="printAllScoreSheets()">🖨️ 一键打印全部成绩表</button>
        </div>
      </div>
    </article>
    <article class="card print-center-card">
      <div class="card-header"><div class="card-title"><span>🏆</span> 成绩册打印</div></div>
      <div class="card-body">
        <p class="meet-muted">打印已录入并排名的成绩册，或沿用现有逻辑导出前 8 名成绩册 CSV。</p>
        <div class="print-center-actions">
          <button class="btn btn-primary" type="button" onclick="printResultsBook()">🖨️ 打印成绩册</button>
          <button class="btn btn-secondary" type="button" onclick="invokeParentAction('resultsBook')">📤 导出成绩册 CSV</button>
        </div>
      </div>
    </article>
    <article class="card print-center-card">
      <div class="card-header"><div class="card-title"><span>🥇</span> 团体总分打印</div></div>
      <div class="card-body">
        <p class="meet-muted">打印班级团体总分排行与奖项分档，或沿用现有逻辑导出团体总分奖名单。</p>
        <div class="print-center-actions">
          <button class="btn btn-primary" type="button" onclick="printTeamScores()">🖨️ 打印团体总分</button>
          <button class="btn btn-secondary" type="button" onclick="invokeParentAction('teamScore')">📤 导出团体总分 CSV</button>
        </div>
      </div>
    </article>
  </section>
  <iframe id="scoreSheetFrame" class="score-sheet-frame" title="打印区" aria-hidden="true"></iframe>
`;

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function showToastSafe(message, type = 'success') {
  if (typeof showToast === 'function') showToast(message, type);
  else console.log(`[PrintCenter] ${message}`);
}

function showPrintError(message) {
  const box = document.getElementById('printCenterAlert');
  if (box) {
    box.textContent = message;
    box.classList.toggle('visible', Boolean(message));
  }
  if (message) console.warn('[PrintCenter]', message);
}

function readMeetData() {
  try {
    const parsed = MeetModel.readCurrent();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
      || !Array.isArray(parsed.athletes) || !Array.isArray(parsed.registrations)) {
      return { athletes: [], registrations: [], results: [] };
    }
    return { athletes: [], registrations: [], results: [], ...parsed };
  } catch (error) {
    showPrintError(`读取赛事数据失败：${error.message}`);
    return { athletes: [], registrations: [], results: [] };
  }
}

function currentRefereeDict() {
  return RefereeUtils.normalize(meetData?.referees).dict;
}

function configureScoreSheet() {
  return MeetScoreSheet.configure({
    getMeetData: () => meetData || {},
    getEntries: () => currentEntries,
    getFilteredEntries: () => filteredEntries(),
    getFilterLabel: () => filterLabel(),
    getRefereeDict: () => currentRefereeDict(),
    getConflictInfo: () => E.findScheduleConflicts(currentEntries, meetData?.athletes || [],
      E.normalizeRecoveryMinutes(meetData?.schedule?.settings?.longRunRecoveryMinutes)),
    getLayoutSelectNode: () => document.getElementById('sheetLayoutMode'),
    getHintNode: () => document.getElementById('sheetPrintHint'),
    getPrintFrameId: () => 'scoreSheetFrame',
    showToast: showToastSafe,
    showError: showPrintError,
  });
}

function refreshFilterOptions() {
  const eventSelect = document.getElementById('pcEventFilter');
  const eventNames = [...new Set([
    ...(meetData.registrations || []).map(reg => reg.eventName),
    ...currentEntries.map(entry => entry.eventName),
  ].filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), 'zh-CN'));
  if (eventSelect && eventSelect.dataset.signature !== eventNames.join('\u0001')) {
    eventSelect.dataset.signature = eventNames.join('\u0001');
    eventSelect.innerHTML = '<option value="all">全部项目</option>'
      + eventNames.map(name => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('');
  }
  if (eventSelect && !eventNames.includes(eventFilter)) eventFilter = 'all';
  if (eventSelect) eventSelect.value = eventFilter;

  const unitSelect = document.getElementById('pcUnitFilter');
  const units = [...new Set((meetData.athletes || [])
    .map(athlete => String(athlete.className || athlete.unitName || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  if (unitSelect && unitSelect.dataset.signature !== units.join('\u0001')) {
    unitSelect.dataset.signature = units.join('\u0001');
    unitSelect.innerHTML = '<option value="all">全部单位</option>'
      + units.map(name => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('');
  }
  if (unitSelect && !units.includes(unitFilter)) unitFilter = 'all';
  if (unitSelect) unitSelect.value = unitFilter;
}

function updatePrintFilters() {
  gradeFilter = document.getElementById('pcGradeFilter')?.value || 'all';
  genderFilter = document.getElementById('pcGenderFilter')?.value || 'all';
  eventFilter = document.getElementById('pcEventFilter')?.value || 'all';
  unitFilter = document.getElementById('pcUnitFilter')?.value || 'all';
  updateSheetPrintHint();
}

function athleteMatches(athlete) {
  if (!athlete) return false;
  if (gradeFilter !== 'all' && String(athlete.grade || '') !== gradeFilter) return false;
  if (genderFilter !== 'all' && E.normalizeGenderGroup(athlete.gender) !== genderFilter) return false;
  if (unitFilter !== 'all' && String(athlete.className || athlete.unitName || '').trim() !== unitFilter) return false;
  return true;
}

function filteredEntries() {
  return currentEntries.filter(entry => {
    if (gradeFilter !== 'all' && String(entry.grade || '') !== gradeFilter) return false;
    if (genderFilter !== 'all' && E.normalizeGenderGroup(entry.genderGroup) !== genderFilter) return false;
    if (eventFilter !== 'all' && entry.eventName !== eventFilter) return false;
    if (unitFilter !== 'all') {
      const athleteById = new Map((meetData.athletes || []).map(athlete => [athlete.id, athlete]));
      if (!(entry.participantIds || []).some(id => {
        const athlete = athleteById.get(id);
        return athlete && String(athlete.className || athlete.unitName || '').trim() === unitFilter;
      })) return false;
    }
    return true;
  });
}

function filterLabel() {
  return [
    gradeFilter === 'all' ? '全部年级' : `${gradeFilter}年级`,
    genderFilter === 'all' ? '全部性别' : E.normalizeGender(genderFilter),
    eventFilter === 'all' ? '全部项目' : eventFilter,
    unitFilter === 'all' ? '' : unitFilter,
  ].filter(Boolean).join(' · ');
}

/* ---------------- 六个打印入口 ---------------- */

function printRegistration() {
  const units = unitFilter === 'all' ? [] : [unitFilter];
  MeetScoreSheet.printRegistrationSheets(units);
}

function exportRegistrationExcel() {
  try {
    if (typeof downloadUnitRegistrationSheets !== 'function') {
      showPrintError('报名表导出脚本未加载，请刷新页面后重试。');
      return;
    }
    const names = unitFilter === 'all'
      ? [...new Set((meetData.athletes || [])
        .map(athlete => String(athlete.className || athlete.unitName || '').trim()).filter(Boolean))]
      : [unitFilter];
    const units = names.map(name => ({ id: name, name }));
    const res = downloadUnitRegistrationSheets({ meet: meetData, units });
    if (!res?.ok) { showPrintError(res?.reason || '没有可导出的单位'); return; }
    showToastSafe(`已导出 ${res.count} 份报名表（${res.fileName}）`);
  } catch (error) {
    showPrintError(`导出报名表失败：${error.message}`);
  }
}

function printOrderBook() {
  MeetScoreSheet.printOrderBook(filteredEntries());
}

function printCheckin() {
  MeetScoreSheet.printCheckinSheets(filteredEntries());
}

function printFilteredScoreSheets() {
  MeetScoreSheet.printFilteredScoreSheets();
}

function printAllScoreSheets() {
  MeetScoreSheet.printAllScoreSheets();
}

function loadSheetLayoutMode() { return MeetScoreSheet.loadSheetLayoutMode(); }
function updateSheetLayoutMode() { return MeetScoreSheet.updateSheetLayoutMode(); }
function updateSheetPrintHint() { return MeetScoreSheet.updateSheetPrintHint(); }
function exportScheduleWord() { return MeetScoreSheet.exportScheduleWord(); }

function invokeParentAction(action) {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'sports-meet:print-center-action', action }, window.location.origin);
      return;
    }
  } catch (error) { /* 独立打开时直接忽略 */ }
  if (action === 'resultsBook' && typeof exportResultsBook === 'function') exportResultsBook();
  if (action === 'teamScore' && typeof exportTeamAwards === 'function') exportTeamAwards();
  showToastSafe('已请求导出，若未开始请在工作台内打开打印中心。', 'info');
}

/** 兼容 results 为数组（新版成绩写入）或按项目/运动员分组的对象（旧版 / 初始空对象） */
function normalizeResultRows() {
  const raw = meetData?.results;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const rows = [];
    Object.entries(raw).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        rows.push(...value.map(item => (item && typeof item === 'object'
          ? { ...item, eventKey: item.eventKey || key } : null)).filter(Boolean));
      } else if (value && typeof value === 'object') {
        Object.entries(value).forEach(([subKey, item]) => {
          if (item && typeof item === 'object') {
            rows.push({ ...item, eventKey: item.eventKey || key, athleteId: item.athleteId || subKey });
          }
        });
      }
    });
    return rows;
  }
  return [];
}

function printResultsBook() {
  const data = meetData || {};
  const athleteById = new Map((data.athletes || []).map(athlete => [athlete.id, athlete]));
  const events = new Map();
  (data.registrations || []).forEach(reg => {
    if (reg.isTeamEvent || reg.isTeam) return;
    const athlete = athleteById.get(reg.athleteId);
    if (!athlete || !athleteMatches(athlete)) return;
    if (eventFilter !== 'all' && reg.eventName !== eventFilter) return;
    const genderGroup = E.normalizeGenderGroup(athlete.gender || reg.genderGroup);
    const key = E.eventIdentity(reg.eventName, genderGroup, athlete.grade);
    if (!events.has(key)) events.set(key, {
      key, eventName: reg.eventName, genderGroup,
      grade: athlete.grade, eventType: reg.eventType,
    });
  });
  const rows = normalizeResultRows()
    .filter(result => result.rank && Number.isFinite(Number(result.bestValue)) && events.has(result.eventKey))
    .map(result => ({ result, event: events.get(result.eventKey) }))
    .sort((a, b) => (a.event.grade - b.event.grade)
      || String(a.event.genderGroup).localeCompare(String(b.event.genderGroup))
      || String(a.event.eventName).localeCompare(String(b.event.eventName), 'zh-CN')
      || a.result.rank - b.result.rank);
  if (!rows.length) { showPrintError('暂无已排名成绩，无法打印成绩册。'); return; }
  const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>成绩册</title>'
    + `<style>${MeetScoreSheet.SCORE_SHEET_STYLE}</style></head><body class="layout-single"><section class="sheet-page">
      <h1 class="sheet-title">运动会成绩册</h1>
      <div class="sheet-meta"><span>筛选：<b>${escapeHTML(filterLabel())}</b></span><span>成绩记录：<b>${rows.length} 条</b></span></div>
      <table><thead><tr><th style="width:10%;">年级</th><th style="width:10%;">组别</th><th style="width:18%;">项目</th><th style="width:10%;">名次</th><th style="width:16%;">姓名</th><th style="width:18%;">班级</th><th style="width:18%;">成绩</th></tr></thead>
      <tbody>${rows.map(({ result, event }) => {
        const athlete = athleteById.get(result.athleteId);
        return `<tr>
          <td>${escapeHTML(E.gradeTextOf(event.grade))}</td>
          <td>${escapeHTML(E.normalizeGender(event.genderGroup))}</td>
          <td>${escapeHTML(event.eventName)}</td>
          <td>第 ${escapeHTML(result.rank)} 名</td>
          <td>${escapeHTML(athlete?.name || '—')}</td>
          <td>${escapeHTML(athlete?.className || result.classLabel || '')}</td>
          <td>${escapeHTML(result.bestValue)}</td>
        </tr>`;
      }).join('')}</tbody></table>
    </section></body></html>`;
  MeetScoreSheet.writeFrameAndPrint(html, `已生成成绩册（${rows.length} 条记录），请在打印预览里确认…`);
}

function printTeamScores() {
  const data = meetData || {};
  const athleteById = new Map((data.athletes || []).map(athlete => [athlete.id, athlete]));
  const scores = new Map();
  (data.athletes || []).forEach(athlete => {
    const label = String(athlete.className || '').trim() || `${athlete.grade || ''}年级`;
    if (!scores.has(label)) scores.set(label, { label, grade: Number(athlete.grade) || 0, points: 0 });
  });
  normalizeResultRows().forEach(result => {
    const points = Number(result.points) || 0;
    if (!points) return;
    let label = String(result.classLabel || '').trim();
    if (!label) label = String(athleteById.get(result.athleteId)?.className || '').trim();
    if (!label || !scores.has(label)) return;
    scores.get(label).points += points;
  });
  const rows = [...scores.values()].sort((a, b) => b.points - a.points || a.grade - b.grade
    || a.label.localeCompare(b.label, 'zh-CN', { numeric: true }));
  if (!rows.some(row => row.points > 0)) { showPrintError('暂无已获得积分的班级，无法打印团体总分。'); return; }
  const firstTierEnd = Math.ceil(rows.length / 3);
  const secondTierEnd = Math.ceil(rows.length * 2 / 3);
  const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>团体总分</title>'
    + `<style>${MeetScoreSheet.SCORE_SHEET_STYLE}</style></head><body class="layout-single"><section class="sheet-page">
      <h1 class="sheet-title">运动会团体总分</h1>
      <div class="sheet-meta"><span>班级数：<b>${rows.length}</b></span></div>
      <table><thead><tr><th style="width:12%;">排名</th><th style="width:40%;">班级</th><th style="width:18%;">总分</th><th style="width:30%;">奖项</th></tr></thead>
      <tbody>${rows.map((row, index) => `<tr>
        <td>${index + 1}</td><td>${escapeHTML(row.label)}</td><td>${row.points}</td>
        <td>${row.points > 0 ? (index < firstTierEnd ? '一等奖' : index < secondTierEnd ? '二等奖' : '三等奖') : '—'}</td>
      </tr>`).join('')}</tbody></table>
    </section></body></html>`;
  MeetScoreSheet.writeFrameAndPrint(html, `已生成团体总分（${rows.length} 个班级），请在打印预览里确认…`);
}

/* ---------------- 同步与初始化 ---------------- */

function refreshPrintCenter() {
  meetData = readMeetData();
  currentEntries = Array.isArray(meetData.schedule?.entries) ? meetData.schedule.entries : [];
  refreshFilterOptions();
  configureScoreSheet();
  updateSheetPrintHint();
}

function bindCrossModuleMeetSync() {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  window.addEventListener('store:sync', () => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(refreshPrintCenter, 120);
  });
  window.addEventListener('storage', () => {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(refreshPrintCenter, 120);
  });
}

Store.onReady(() => {
  refreshPrintCenter();
  bindCrossModuleMeetSync();
});
