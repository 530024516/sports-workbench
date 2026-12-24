/**
 * 运动会打印核心（成绩登记表 / 秩序册 / 检录单 / Word 导出）
 *
 * 由【日程】页与【打印中心】共用，保留原 A4 排版、紧凑拼版（2 列网格 + 虚线裁切）
 * 与一表一页（大字版）逻辑；调用方通过 configure() 注入当前赛事数据与提示接口。
 */
'use strict';

const MeetScoreSheet = (() => {
  const SHEET_LAYOUT_STORAGE_KEY = 'pe_sports_meet_sheet_layout';
  let ctx = {};
  let sheetLayoutMode = 'compact';

  function configure(context = {}) {
    ctx = context;
    loadSheetLayoutMode();
    return sheetLayoutMode;
  }

  const E = () => globalThis.MeetArrangeEngine;
  const getMeetData = () => ctx.getMeetData?.() || {};
  const showToast = (message, type) => (ctx.showToast || console.log)(message, type);
  const showError = message => (ctx.showError || console.warn)(message);

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  }

  function formatClock(date) {
    return E().formatClock(date);
  }

  function addMinutes(date, minutes) {
    return E().addMinutes(date, minutes);
  }

  function scheduleEnd(entry) {
    return addMinutes(new Date(entry.startAt), Number(entry.durationMinutes) || 0);
  }

  function normalizeGender(value) {
    return E().normalizeGender(value);
  }

  function gradeTextOf(grade) {
    return E().gradeTextOf(grade);
  }

  function roundLabel(entry) {
    return E().roundLabel(entry);
  }

  /** 田赛项目：跳远/跳高/垒球/实心球/沙包掷远等（成绩记录含三次试跳/试掷 + 最好成绩） */
  function isFieldEntry(entry) {
    if (!entry) return false;
    if (String(entry.eventType) === 'field') return true;
    if (E().venueKeyOf(entry) !== 'track') return true;
    return /跳远|跳高|垒球|实心球|沙包|铅球|铁饼|标枪|掷远|投掷/.test(String(entry.eventName || ''));
  }

  function refereeOf(entry) {
    const dict = ctx.getRefereeDict?.() || {};
    if (!entry?.eventName || !globalThis.RefereeUtils) return [];
    return RefereeUtils.membersOf(dict, entry.eventName);
  }

  function refereeFullLabel(entry) {
    const dict = ctx.getRefereeDict?.() || {};
    if (!entry?.eventName || !globalThis.RefereeUtils) return '待指派';
    return RefereeUtils.fullOf(dict, entry.eventName) || '待指派';
  }

  /* ---------------- A4 成绩登记表样式（与旧版一致） ---------------- */

  const SCORE_SHEET_STYLE = `
  @page { size: A4 portrait; margin: 14mm 10mm 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding-top: 2mm;
    color: #111;
    background: #fff;
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, sans-serif;
  }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  .sheet { width: 100%; }
  .sheet-title {
    text-align: center;
    font-weight: 800;
    margin: 0 0 6px;
  }
  .sheet-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 14px;
    margin-bottom: 5px;
  }
  .sheet-meta b { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td {
    border: 1px solid #333;
    text-align: center;
  }
  th { background: #f0f0f0; font-weight: 700; }
  td.left { text-align: left; }
  td.bib { color: #555; }
  .sheet-sign {
    display: flex;
    justify-content: space-between;
    gap: 6px;
  }
  .sheet-sign div { flex: 1; text-align: center; }
  .sheet-sign span {
    display: inline-block;
    border-bottom: 1px solid #333;
    vertical-align: bottom;
  }
  .sheet-tip { margin: 8px 0 0; font-size: 11px; color: #555; line-height: 1.6; }

  /* 大字版：一表一页 */
  .layout-single { font-size: 13px; }
  .layout-single .sheet-page {
    page-break-after: always;
    break-after: page;
    page-break-inside: avoid;
  }
  .layout-single .sheet-page:last-child {
    page-break-after: auto;
    break-after: auto;
  }
  .layout-single .sheet-title { font-size: 21px; letter-spacing: 2px; margin: 0 0 12px; }
  .layout-single .sheet-meta { font-size: 13px; gap: 6px 24px; margin-bottom: 8px; }
  .layout-single th, .layout-single td { padding: 5px 4px; font-size: 13px; height: 30px; }
  .layout-single td.left { padding-left: 8px; }
  .layout-single td.bib { font-size: 11px; }
  .layout-single .sheet-sign { margin-top: 26px; font-size: 13px; }
  .layout-single .sheet-sign span { min-width: 130px; height: 26px; }
  .layout-single .sheet-tip { margin-top: 16px; font-size: 11px; line-height: 1.7; }

  /* 紧凑拼版（省纸版，默认）：A4 内 2 列网格 */
  .layout-compact { font-size: 10px; }
  .layout-compact .sheet-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4mm;
    align-items: start;
  }
  .layout-compact .sheet-page {
    border: 1px dashed #ccc;
    padding: 3mm 3.5mm;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .layout-compact .sheet-title { font-size: 13px; letter-spacing: 0; margin: 0 0 3px; line-height: 1.3; }
  .layout-compact .sheet-meta { font-size: 9.5px; gap: 1px 8px; margin-bottom: 3px; line-height: 1.45; }
  .layout-compact th, .layout-compact td { padding: 1px 3px; font-size: 9.5px; height: 18px; line-height: 1.3; }
  .layout-compact td.left { padding-left: 5px; }
  .layout-compact td.bib { font-size: 8.5px; }
  .layout-compact .sheet-sign { margin-top: 4px; font-size: 9.5px; }
  .layout-compact .sheet-sign span { min-width: 34px; height: 14px; }
  .layout-compact .sheet-tip { display: none; }

  /* 田赛成绩记录表：三次成绩 + 最好成绩，手写格留空 */
  .layout-single .field-score-table th, .layout-single .field-score-table td { padding: 4px 2px; font-size: 11px; height: 32px; }
  .layout-compact .field-score-table th, .layout-compact .field-score-table td { padding: 1px 1px; font-size: 8.5px; height: 20px; }

  /* 检录单：每组独立块，A4 纵向，手写勾选 */
  .checkin-block {
    break-inside: avoid; page-break-inside: avoid;
    margin: 0 0 10mm;
  }
  .checkin-block:last-child { margin-bottom: 0; }
  .checkin-eyebrow { font-size: 10px; color: #555; margin-bottom: 4px; }
  .checkin-title {
    margin: 0 0 7px; padding-bottom: 5px; border-bottom: 1.5px solid #222;
    font-size: 18px; font-weight: 800; letter-spacing: 1px;
  }
  .checkin-time-row {
    display: flex; flex-wrap: wrap; gap: 4px 22px;
    margin-bottom: 6px; font-size: 12px;
  }
  .checkin-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .checkin-table th, .checkin-table td {
    border: 1px solid #999; padding: 4px 5px; font-size: 12px; line-height: 1.3;
    text-align: center; height: 26px;
  }
  .checkin-table th { background: #f1f4f8; font-weight: 700; }
  .checkin-table td.left { text-align: left; padding-left: 7px; }
  .checkin-box { font-size: 14px; line-height: 1; }
  .checkin-foot {
    display: flex; justify-content: space-between; align-items: center; gap: 12px;
    margin-top: 7px; padding-top: 6px; border-top: 1px solid #999; font-size: 12px;
  }
  .checkin-foot .checkin-sign-line { display: inline-block; min-width: 110px; border-bottom: 1px solid #333; }
`;

  function buildScoreSheetHTML(entry, mode = 'compact') {
    const compact = mode !== 'single';
    const data = getMeetData();
    const athleteById = new Map((data.athletes || []).map(athlete => [athlete.id, athlete]));
    const roster = (entry.participantIds || [])
      .map(id => athleteById.get(id))
      .filter(Boolean);
    const referees = refereeOf(entry);
    const mainReferee = referees[0] || null;
    const start = new Date(entry.startAt);
    const end = E().hasTime(entry) ? scheduleEnd(entry) : null;
    const dateFull = Number.isFinite(start.getTime())
      ? `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日`
      : '';
    const dateShort = Number.isFinite(start.getTime()) ? E().formatDateKey(start) : '';
    const timeText = Number.isFinite(start.getTime())
      ? (end ? `${formatClock(start)}–${formatClock(end)}` : formatClock(start))
      : '待安排';
    const title = `${gradeTextOf(entry.grade)}${normalizeGender(entry.genderGroup)}${entry.eventName}成绩登记表`;
    const roundText = entry.round === 'preliminary'
      ? `（预赛第${entry.groupNumber}组）`
      : entry.round === 'final' && entry.groupNumber > 1
        ? `（决赛第${entry.groupNumber}组）`
        : '';

    const field = isFieldEntry(entry);
    const blankCells = field ? '<td></td><td></td><td></td><td></td><td></td><td></td>' : '<td></td><td></td><td></td>';
    const emptyColspan = field ? 9 : 6;
    const rows = roster.length
      ? roster.map((athlete, index) => `
        <tr>
          <td>${index + 1}</td>
          <td class="left">${escapeHTML(athlete.name)}${athlete.bibNumber ? `<span class="bib">（${escapeHTML(athlete.bibNumber)}号）</span>` : ''}</td>
          <td>${escapeHTML(athlete.className || '')}</td>
          ${blankCells}
        </tr>`).join('')
      : `<tr><td colspan="${emptyColspan}"${compact ? '' : ' style="height:60px;"'}>参赛名单待定</td></tr>`;

    const signHTML = compact
      ? `<div class="sheet-sign">
        <div>主裁：<span></span></div><div>检录：<span></span></div><div>记录：<span></span></div>
      </div>`
      : `<div class="sheet-sign">
        <div>检录员签字：<span></span></div><div>裁判员签字：<span></span></div><div>记录员签字：<span></span></div>
      </div>`;

    const metaHTML = compact
      ? `<div class="sheet-meta">
        <span>时间：<b>${escapeHTML(dateShort)} ${escapeHTML(timeText)}</b></span>
        <span>场地：<b>${escapeHTML(entry.venue || '待定')}</b></span>
        <span>裁判：<b>${escapeHTML(referees.length ? refereeFullLabel(entry) : '待指派')}</b></span>
      </div>`
      : `<div class="sheet-meta">
        <span>比赛时间：<b>${escapeHTML(dateFull)} ${escapeHTML(timeText)}</b></span>
        <span>比赛场地：<b>${escapeHTML(entry.venue || '待定')}</b></span>
        <span>主裁判：<b>${escapeHTML(mainReferee ? mainReferee.name || '待指派' : '待指派')}</b></span>
        ${mainReferee && mainReferee.phone ? `<span>联系电话：<b>${escapeHTML(mainReferee.phone)}</b></span>` : ''}
        ${referees.length > 1 ? `<span>裁判组：<b>${escapeHTML(refereeFullLabel(entry))}</b></span>` : ''}
      </div>`;

    const headHTML = field
      ? `<tr>
          <th style="width:8%;">序号/道次</th>
          <th style="width:15%;">姓名</th>
          <th style="width:14%;">班级</th>
          <th style="width:9%;">第1次</th>
          <th style="width:9%;">第2次</th>
          <th style="width:9%;">第3次</th>
          <th style="width:11%;">最好成绩</th>
          <th style="width:10%;">名次</th>
          <th style="width:15%;">备注</th>
        </tr>`
      : `<tr>
          <th style="width:9%;">道次/序号</th>
          <th style="width:20%;">姓名</th>
          <th style="width:19%;">班级</th>
          <th style="width:18%;">成绩</th>
          <th style="width:14%;">名次</th>
          <th style="width:20%;">备注</th>
        </tr>`;
    const tipText = field
      ? '说明：本表由「打印中心」自动生成；田赛项目请现场手写记录第1次、第2次、第3次成绩，取最好成绩并填写名次、备注。'
      : '说明：本表由「打印中心」自动生成；成绩、名次、备注三列请现场手写填写。';

    return `
    <div class="sheet">
      <h1 class="sheet-title">${escapeHTML(title)}${escapeHTML(roundText)}</h1>
      ${metaHTML}
      <table${field ? ' class="field-score-table"' : ''}>
        <thead>${headHTML}</thead>
        <tbody>${rows}</tbody>
      </table>
      ${signHTML}
      <p class="sheet-tip">${tipText}
        裁判员信息来自「裁判员管理」，如需变更请先在该页保存。
      </p>
    </div>`;
  }

  function buildScoreSheetPage(entry, mode = 'compact') {
    return `<section class="sheet-page">${buildScoreSheetHTML(entry, mode)}</section>`;
  }

  function buildScoreSheetsHTML(entries, mode = 'compact') {
    const layout = mode === 'single' ? 'single' : 'compact';
    const pages = (entries || []).map(entry => buildScoreSheetPage(entry, layout)).join('');
    const body = layout === 'compact' ? `<div class="sheet-grid">${pages}</div>` : pages;
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">`
      + `<title>成绩登记表（${(entries || []).length} 张 · ${layout === 'compact' ? '紧凑拼版' : '一表一页'}）</title>`
      + `<style>${SCORE_SHEET_STYLE}</style></head>`
      + `<body class="layout-${layout}">${body}</body></html>`;
  }

  /** 检录单：每个项目每一组独立一块，含计划时间、检录时间、到/缺手写勾选与签字 */
  function buildCheckinSheetsHTML(entries) {
    const data = getMeetData();
    const athletes = Array.isArray(data.athletes) ? data.athletes : [];
    const athleteById = new Map(athletes.map(athlete => [athlete.id, athlete]));
    const meetingName = String(data.name || '运动会');
    const checkinMinutes = Number(data.schedule?.settings?.checkinMinutes) || 15;
    const list = [...(entries || [])].filter(Boolean);
    const items = list.length ? list : (() => {
      // 无编排分组时：按报名名单按【项目 + 性别】各生成一张检录单
      const groups = new Map();
      (Array.isArray(data.registrations) ? data.registrations : []).forEach(reg => {
        const athlete = athleteById.get(reg.athleteId);
        if (!athlete) return;
        const key = `${reg.eventName || ''}|${reg.genderGroup || athlete.gender || ''}`;
        if (!groups.has(key)) groups.set(key, {
          eventName: reg.eventName, genderGroup: reg.genderGroup || athlete.gender,
          grade: athlete.grade, eventType: reg.eventType, round: 'final', groupNumber: 1,
          participantIds: [], startAt: '',
        });
        groups.get(key).participantIds.push(athlete.id);
      });
      return [...groups.values()];
    })();

    const cards = items.map(entry => {
      const hasTime = E().hasTime(entry);
      const start = new Date(entry.startAt);
      const lead = Number(entry.checkinMinutes) || checkinMinutes;
      const checkin = hasTime ? addMinutes(start, -lead) : null;
      const planText = hasTime ? `${E().formatDateKey(start)} ${formatClock(start)}` : '待定';
      const checkinText = checkin ? formatClock(checkin) : '待定';
      const stage = entry.round === 'preliminary' ? '预赛' : '决赛';
      const groupNo = entry.groupNumber || 1;
      const genderLabel = E().normalizeGenderGroup(entry.genderGroup) === 'female' ? '女子' : '男子';
      const title = `${genderLabel}${entry.eventName} ${stage} 第${groupNo}组`;
      const field = isFieldEntry(entry);
      const roster = (entry.participantIds || []).map(id => athleteById.get(id)).filter(Boolean);
      const rows = roster.length
        ? roster.map((athlete, index) => `<tr>
          <td>${field ? index + 1 : (Array.isArray(entry.lane) && entry.lane[index] ? entry.lane[index] : index + 1)}</td>
          <td>${escapeHTML(athlete.bibNumber || '—')}</td>
          <td class="left">${escapeHTML(athlete.name)}</td>
          <td class="left">${escapeHTML(athlete.className || athlete.unitName || '')}</td>
          <td class="checkin-box">□</td><td class="checkin-box">□</td>
        </tr>`).join('')
        : `<tr><td colspan="6">${escapeHTML(entry.participantLabel || '参赛名单待定')}</td></tr>`;
      return `<section class="checkin-block">
        <div class="checkin-eyebrow">${escapeHTML(meetingName)} · 检录单</div>
        <h1 class="checkin-title">${escapeHTML(title)}</h1>
        <div class="checkin-time-row"><span>计划时间 <b>${escapeHTML(planText)}</b></span><span>检录时间 <b>${escapeHTML(checkinText)}</b></span></div>
        <table class="checkin-table"><thead><tr>
          <th style="width:9%;">${field ? '序号' : '道次'}</th>
          <th style="width:15%;">号码</th>
          <th style="width:22%;">姓名</th>
          <th style="width:36%;">单位</th>
          <th style="width:9%;">到</th><th style="width:9%;">缺</th>
        </tr></thead><tbody>${rows}</tbody></table>
        <div class="checkin-foot">
          <span>应到 ${roster.length} 人，实到 <span class="checkin-sign-line"></span> 人</span>
          <span>检录员 <span class="checkin-sign-line"></span></span>
        </div>
      </section>`;
    }).join('');
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHTML(meetingName)} · 检录单</title>`
      + `<style>${SCORE_SHEET_STYLE}</style></head><body class="layout-single">${cards || '<p>暂无可打印的检录单</p>'}</body></html>`;
  }

  /** 报名表打印：按单位/类别列出报名汇总 */
  function buildRegistrationPrintHTML(entries = []) {
    const meet = getMeetData();
    const athletes = meet.athletes || [];
    const registrations = meet.registrations || [];
    const athleteById = new Map(athletes.map(athlete => [athlete.id, athlete]));
    const byUnit = new Map();
    registrations.forEach(reg => {
      const athlete = athleteById.get(reg.athleteId);
      if (!athlete) return;
      const unit = String(athlete.className || athlete.unitName || '未分配单位').trim();
      if (entries.length) {
        const grade = String(athlete.grade ?? '');
        if (!entries.includes(unit) && !entries.includes(grade)) return;
      }
      if (!byUnit.has(unit)) byUnit.set(unit, []);
      byUnit.get(unit).push({ athlete, reg });
    });
    const sections = [...byUnit.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-CN', { numeric: true }))
      .map(([unit, items]) => `<section class="sheet-page">
        <h1 class="sheet-title">${escapeHTML(unit)} · 报名表</h1>
        <div class="sheet-meta"><span>报名人次：<b>${items.length}</b></span><span>运动员：<b>${new Set(items.map(i => i.athlete.id)).size}</b> 人</span></div>
        <table><thead><tr><th style="width:8%;">序号</th><th style="width:14%;">号码</th><th style="width:20%;">姓名</th><th style="width:18%;">组别</th><th style="width:40%;">报名项目</th></tr></thead>
        <tbody>${items.map(({ athlete }, index) => `<tr>
          <td>${index + 1}</td><td>${escapeHTML(athlete.bibNumber || '—')}</td>
          <td>${escapeHTML(athlete.name)}</td><td>${escapeHTML(normalizeGender(athlete.gender))}</td>
          <td>${escapeHTML(items.filter(i => i.athlete.id === athlete.id).map(i => i.reg.eventName).join('、'))}</td>
        </tr>`).join('')}</tbody></table>
      </section>`).join('');
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>报名表打印</title>`
      + `<style>${SCORE_SHEET_STYLE}</style></head><body class="layout-single">${sections || '<p>暂无报名数据</p>'}</body></html>`;
  }

  function writeFrameAndPrint(html, successMessage) {
    const frameId = ctx.getPrintFrameId?.() || 'scoreSheetFrame';
    const frame = document.getElementById(frameId);
    if (!frame) { showError('打印区缺失，请刷新页面后重试。'); return; }
    const frameWindow = frame.contentWindow;
    const doc = frameWindow?.document;
    if (!doc) { showError('打印区初始化失败，请刷新页面后重试。'); return; }
    doc.open();
    doc.write(html);
    doc.close();
    try { frameWindow.focus(); } catch (error) { /* 忽略 */ }
    if (successMessage) showToast(`${successMessage} 建议在打印预览中取消勾选「页眉和页脚」，避免浏览器默认页眉与正文重叠。`, 'info');
    setTimeout(() => {
      try { frameWindow.print(); }
      catch (error) { console.error('打印失败', error); showError('打印失败，请检查浏览器的打印权限设置。'); }
    }, 320);
  }

  function printScoreSheets(entries, label = '', mode = sheetLayoutMode) {
    const list = [...(entries || [])].filter(Boolean)
      .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
    if (!list.length) { showError('没有符合条件的比赛场次，暂时没有成绩表可打印。'); return; }
    const layout = mode === 'single' ? 'single' : 'compact';
    writeFrameAndPrint(
      buildScoreSheetsHTML(list, layout),
      `已生成 ${list.length} 张成绩表（${layout === 'compact' ? '紧凑拼版·省纸' : '一表一页·大字'}）${label ? `（${label}）` : ''}，请在打印预览里确认…`,
    );
  }

  function printFilteredScoreSheets() {
    const entries = ctx.getEntries?.() || [];
    if (!entries.length) { showError('请先编排并安排日程，再打印成绩表。'); return; }
    const filtered = ctx.getFilteredEntries?.() || entries;
    if (!filtered.length) { showError(`当前筛选（${ctx.getFilterLabel?.() || ''}）下没有比赛场次。`); return; }
    printScoreSheets(filtered, ctx.getFilterLabel?.() || '按条件');
  }

  function printAllScoreSheets() {
    const entries = ctx.getEntries?.() || [];
    if (!entries.length) { showError('请先编排并安排日程，再打印成绩表。'); return; }
    printScoreSheets(entries, '全部场次');
  }

  function printCheckinSheets(entries) {
    const list = [...(entries || [])].filter(Boolean);
    const data = getMeetData();
    if (!list.length && !(data.registrations || []).length) { showError('请先导入报名或编排日程，再打印检录单。'); return; }
    const html = buildCheckinSheetsHTML(list);
    const count = list.length || (html.match(/class="checkin-block"/g) || []).length;
    writeFrameAndPrint(html, `已生成 ${count} 张检录单，请在打印预览里确认…`);
  }

  function printRegistrationSheets(units = []) {
    writeFrameAndPrint(buildRegistrationPrintHTML(units), '已生成报名表打印稿，请在打印预览里确认…');
  }

  /* ---------------- 秩序册 A4 打印模板（代表队名单 / 竞赛日程表 / 各项目分组名单） ---------------- */

  const ORDER_BOOK_STYLE = `
  @page { size: A4 portrait; margin: 14mm 10mm 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding-top: 2mm; color: #111; background: #fff;
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, sans-serif;
    font-size: 10px; line-height: 1.35;
  }
  .ob-running-header {
    display: flex; justify-content: space-between; gap: 8px;
    padding-bottom: 3px; margin-bottom: 2mm; border-bottom: 1px solid #e5e7eb;
    font-size: 8px; color: #666;
  }
  tr { break-inside: avoid; page-break-inside: avoid; }
  .ob-cover { text-align: center; padding: 5mm 0 7mm; }
  .ob-cover-meet { font-size: 15px; font-weight: 700; letter-spacing: 2px; }
  .ob-cover-title { margin: 4px 0 6px; font-size: 26px; font-weight: 800; letter-spacing: 12px; }
  .ob-cover-meta { font-size: 10px; color: #444; }
  .ob-section-title {
    margin: 5mm 0 3mm; padding-bottom: 3px; border-bottom: 1.5px solid #222;
    font-size: 14px; font-weight: 800; break-after: avoid; page-break-after: avoid;
  }
  .ob-date-title { margin: 3.5mm 0 1.8mm; font-size: 11px; font-weight: 700; break-after: avoid; }
  .ob-team-head {
    display: flex; justify-content: space-between; gap: 8px;
    margin: 3mm 0 1.2mm; padding-bottom: 2px; border-bottom: 1px solid #d8dee6;
    font-size: 11px; font-weight: 700; break-after: avoid; page-break-after: avoid;
  }
  .ob-team-gender { margin-bottom: 1.8mm; break-inside: avoid; page-break-inside: avoid; }
  .ob-team-gender-label { margin-bottom: 1mm; font-size: 9px; font-weight: 700; color: #444; }
  .ob-name-grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .ob-name-grid td { padding: 0.6mm 2mm 0.6mm 0; font-size: 9.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ob-name { font-size: 9.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ob-name-row { break-inside: avoid; page-break-inside: avoid; }
  .ob-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .ob-table thead { display: table-header-group; }
  .ob-table th, .ob-table td {
    border: 1px solid #999; padding: 2px 3px; font-size: 9px; line-height: 1.25;
    text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .ob-table th { background: #f1f4f8; font-weight: 700; }
  .ob-project { margin-bottom: 4mm; }
  .ob-project-head {
    display: flex; justify-content: space-between; align-items: baseline; gap: 8px;
    margin-bottom: 2mm; padding-bottom: 2px; border-bottom: 1px solid #333;
    break-after: avoid; page-break-after: avoid;
  }
  .ob-project-name { font-size: 12px; font-weight: 800; }
  .ob-project-meta { font-size: 9px; color: #444; text-align: right; }
  .ob-round-title { margin: 2mm 0 1.5mm; font-size: 10px; font-weight: 700; break-after: avoid; }
  .ob-heat-grid { width: 100%; border-collapse: collapse; table-layout: fixed; }
  .ob-heat-grid > tbody > tr > td {
    width: 50%; vertical-align: top; padding: 0 1.5mm 3mm 0;
    break-inside: avoid; page-break-inside: avoid;
  }
  .ob-heat-grid > tbody > tr > td + td { padding: 0 0 3mm 1.5mm; }
  .ob-heat { break-inside: avoid; page-break-inside: avoid; }
  .ob-heat-head { margin-bottom: 1mm; font-size: 9px; font-weight: 700; }
  `;

  function orderBookWeekday(dateKey) {
    const date = new Date(`${String(dateKey || '').slice(0, 10)}T00:00:00`);
    if (!Number.isFinite(date.getTime())) return '';
    return ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()] || '';
  }

  function orderBookDateTitle(dateKey) {
    const week = orderBookWeekday(dateKey);
    return week ? `${dateKey} ${week}` : String(dateKey || '日期待定');
  }

  function orderBookClock(startAt) {
    if (!E().hasTime({ startAt })) return '';
    return E().formatClock(new Date(startAt));
  }

  function buildOrderBookHTML(meet, entries) {
    const data = meet || getMeetData() || {};
    const list = [...(entries || ctx.getEntries?.() || [])].filter(Boolean);
    const athletes = Array.isArray(data.athletes) ? data.athletes : [];
    const athleteById = new Map(athletes.map(item => [String(item.id), item]));
    const meetingName = String(data.name || '运动会');
    const meetingDate = [data.startDate, data.endDate].filter(Boolean).join(' ～ ') || '日期待定';
    const meetingLocation = String(data.location || '').trim() || '地点待定';

    // 1. 代表队名单：按班级 / 单位分组，男子 / 女子多列排布，自然流式续页
    const teamMap = new Map();
    athletes.forEach(athlete => {
      const unit = String(athlete.className || athlete.unitName || '未分班').trim() || '未分班';
      if (!teamMap.has(unit)) teamMap.set(unit, []);
      teamMap.get(unit).push(athlete);
    });
    const teamsHTML = [...teamMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'zh-CN', { numeric: true }))
      .map(([unit, members]) => {
        const male = members.filter(item => item.gender !== 'female');
        const female = members.filter(item => item.gender === 'female');
        const genderBlock = (label, rows) => {
          if (!rows.length) return '';
          const nameRows = [];
          for (let i = 0; i < rows.length; i += 5) {
            nameRows.push(`<tr class="ob-name-row">${rows.slice(i, i + 5)
              .map(item => `<td><span class="ob-name">${escapeHTML(item.name)}</span></td>`).join('')}</tr>`);
          }
          return `<div class="ob-team-gender">
            <div class="ob-team-gender-label">${label} ${rows.length} 人</div>
            <table class="ob-name-grid"><tbody>${nameRows.join('')}</tbody></table>
          </div>`;
        };
        return `<div class="ob-team">
          <div class="ob-team-head"><span>${escapeHTML(unit)}</span><span>${members.length} 人</span></div>
          ${genderBlock('男子', male)}${genderBlock('女子', female)}
        </div>`;
      }).join('') || '<p class="meet-muted">暂无报名运动员</p>';

    // 2. 竞赛日程表：只统计已排时间的项目，按日期分组，同项目同轮次聚合组数与人数
    const planned = list.filter(entry => E().hasTime(entry));
    const scheduleMap = new Map();
    planned.forEach(entry => {
      const dateKey = String(entry.dateKey || String(entry.startAt).slice(0, 10));
      const g = E().normalizeGenderGroup(entry.genderGroup) === 'female' ? '女子' : '男子';
      const roundKey = entry.round === 'final' ? '决赛' : entry.round === 'preliminary' ? '预赛' : '田赛';
      const key = [dateKey, g, entry.eventName, roundKey].join('|');
      if (!scheduleMap.has(key)) {
        scheduleMap.set(key, {
          dateKey, gender: g, eventName: entry.eventName, round: roundKey,
          track: E().venueKeyOf(entry) === 'track', startAt: entry.startAt, groups: 0, athletes: 0,
        });
      }
      const row = scheduleMap.get(key);
      row.groups += 1;
      row.athletes += (entry.participantIds || []).length;
      if (new Date(entry.startAt) < new Date(row.startAt)) row.startAt = entry.startAt;
    });
    const scheduleByDate = new Map();
    [...scheduleMap.values()].forEach(row => {
      if (!scheduleByDate.has(row.dateKey)) scheduleByDate.set(row.dateKey, []);
      scheduleByDate.get(row.dateKey).push(row);
    });
    const scheduleHTML = [...scheduleByDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      .map(([dateKey, rows]) => `
        <h3 class="ob-date-title">${escapeHTML(orderBookDateTitle(dateKey))}</h3>
        <table class="ob-table"><thead><tr>
          <th style="width:8%;">序号</th><th style="width:14%;">时间</th><th style="width:10%;">类别</th>
          <th style="width:36%;">项目</th><th style="width:12%;">轮次</th><th style="width:10%;">组数</th><th style="width:10%;">人数</th>
        </tr></thead><tbody>${rows.sort((a, b) => new Date(a.startAt) - new Date(b.startAt))
          .map((row, index) => `<tr>
            <td>${index + 1}</td><td>${escapeHTML(orderBookClock(row.startAt))}</td>
            <td>${row.track ? '径赛' : '田赛'}</td>
            <td>${escapeHTML(row.gender + row.eventName)}</td>
            <td>${escapeHTML(row.round)}</td><td>${row.groups}</td><td>${row.athletes}</td>
          </tr>`).join('')}</tbody></table>`).join('')
      || '<p class="meet-muted">暂无已排定时间的项目</p>';

    // 3. 各项目分组名单：仅打印有分组数据的项目，每组双栏并排、块内不分页
    const projectMap = new Map();
    list.filter(entry => (entry.participantIds || []).length).forEach(entry => {
      const key = `${entry.eventName || ''}|${E().normalizeGenderGroup(entry.genderGroup)}`;
      if (!projectMap.has(key)) projectMap.set(key, []);
      projectMap.get(key).push(entry);
    });
    const projectHTML = [...projectMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'zh-CN'))
      .map(([key, groups]) => {
        groups.sort((a, b) => new Date(a.startAt) - new Date(b.startAt)
          || (a.groupNumber || 0) - (b.groupNumber || 0));
        const first = groups[0];
        const gender = E().normalizeGenderGroup(first.genderGroup) === 'female' ? '女子' : '男子';
        const dateText = orderBookDateTitle(String(first.dateKey || String(first.startAt || '').slice(0, 10)));
        const clock = orderBookClock(first.startAt);
        const eventFormat = (Array.isArray(data.events) ? data.events : [])
          .find(item => String(item?.name || '').trim() === String(first.eventName || '').trim())?.format || '';
        const metaParts = [dateText, clock ? `· ${clock}` : '', eventFormat || first.venue || ''].filter(Boolean);
        const roundTitle = first.round === 'preliminary' ? '预赛' : first.round === 'final' ? '决赛' : '田赛';
        const heatBlocks = groups.map((entry, index) => `
          <div class="ob-heat">
            <div class="ob-heat-head">第${entry.groupNumber || index + 1}组 ${escapeHTML(orderBookClock(entry.startAt) || '待定')} · ${(entry.participantIds || []).length}人</div>
            <table class="ob-table"><thead><tr>
              <th style="width:14%;">顺序</th><th style="width:20%;">号码</th><th style="width:26%;">姓名</th><th style="width:40%;">单位</th>
            </tr></thead><tbody>${entry.participantIds.map((id, pos) => {
              const athlete = athleteById.get(String(id));
              const order = E().venueKeyOf(entry) === 'track'
                ? (Array.isArray(entry.lane) && entry.lane[pos] ? entry.lane[pos] : pos + 1)
                : pos + 1;
              return `<tr>
                <td>${order}</td><td>${escapeHTML(athlete?.bibNumber || '—')}</td>
                <td>${escapeHTML(athlete?.name || '—')}</td>
                <td>${escapeHTML(athlete?.className || athlete?.unitName || '')}</td>
              </tr>`;
            }).join('')}</tbody></table>
          </div>`);
        const heatRows = [];
        for (let i = 0; i < heatBlocks.length; i += 2) {
          heatRows.push(`<tr><td>${heatBlocks[i] || ''}</td><td>${heatBlocks[i + 1] || ''}</td></tr>`);
        }
        return `<section class="ob-project" data-project-key="${escapeHTML(key)}">
          <div class="ob-project-head">
            <span class="ob-project-name">${escapeHTML(gender + first.eventName)}</span>
            <span class="ob-project-meta">${escapeHTML(metaParts.join(' '))}</span>
          </div>
          <div class="ob-round-title">${roundTitle}</div>
          <table class="ob-heat-grid"><tbody>${heatRows.join('')}</tbody></table>
        </section>`;
      }).join('') || '<p class="meet-muted">暂无已编排的分组名单</p>';

    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHTML(meetingName)} · 秩序册</title>`
      + `<style>${ORDER_BOOK_STYLE}</style></head><body>
        <div class="ob-running-header"><span>${escapeHTML(meetingName)}</span><span>秩序册</span></div>
        <header class="ob-cover">
          <div class="ob-cover-meet">${escapeHTML(meetingName)}</div>
          <h1 class="ob-cover-title">秩 序 册</h1>
          <div class="ob-cover-meta">${escapeHTML(meetingDate)} · ${escapeHTML(meetingLocation)}</div>
        </header>
        <h2 class="ob-section-title">代表队名单</h2>
        ${teamsHTML}
        <h2 class="ob-section-title">竞赛日程表</h2>
        ${scheduleHTML}
        <h2 class="ob-section-title">各项目分组名单</h2>
        ${projectHTML}
      </body></html>`;
  }

  /** Word 兼容补充：与打印共用同一份 HTML 结构，仅补充 Word/WPS 所需的字体、边距与表格边框声明 */
  const WORD_COMPAT_STYLE = `
  @page WordSection1 { size: 210mm 297mm; margin: 14mm 10mm 12mm; }
  body { font-family: "宋体", SimSun, "Microsoft YaHei", serif; mso-font-kerning: 0pt; }
  .ob-cover-title, .ob-section-title, .ob-project-name, .ob-team-head { font-family: "黑体", SimHei, "Microsoft YaHei", sans-serif; }
  table { border-collapse: collapse; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  .ob-table th, .ob-table td { border: 1px solid #666; }
  `;

  function printOrderBook(entries) {
    const list = [...(entries || [])].filter(Boolean);
    const athletes = getMeetData()?.athletes || [];
    if (!list.length && !athletes.length) { showError('请先导入报名并编排日程，再打印秩序册。'); return; }
    const html = buildOrderBookHTML(getMeetData(), list);
    writeFrameAndPrint(html, '已生成秩序册（代表队名单 / 竞赛日程表 / 各项目分组名单），请在打印预览中确认…');
  }

  /** 导出 Word 秩序册：与打印秩序册共用 buildOrderBookHTML，仅附 Word 兼容样式与文件头 */
  function exportScheduleWord() {
    const entries = ctx.getEntries?.() || [];
    const data = getMeetData();
    const athletes = Array.isArray(data?.athletes) ? data.athletes : [];
    if (!entries.length && !athletes.length) { showError('请先导入报名并编排日程，再导出 Word 秩序册。'); return; }
    const baseHTML = buildOrderBookHTML(data, entries);
    const html = baseHTML
      .replace('<title>', '<meta name="ProgId" content="Word.Document"><meta name="Generator" content="Microsoft Word"><title>')
      .replace(`</style>`, `${WORD_COMPAT_STYLE}</style>`);
    const safeName = String(data.name || '运动会').replace(/[\\/:*?"<>|\r\n\t]/g, '_').trim() || '运动会';
    const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeName}_秩序册.doc`;
    if (typeof document.body?.appendChild === 'function') document.body.appendChild(link);
    link.click();
    link.remove?.();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已导出「${safeName}」秩序册（与打印版一致，可在 WPS / Word 中打开）`, 'info');
  }

  /* ---------------- 排版偏好 ---------------- */

  function loadSheetLayoutMode() {
    try {
      const saved = localStorage.getItem(SHEET_LAYOUT_STORAGE_KEY);
      if (saved === 'single' || saved === 'compact') sheetLayoutMode = saved;
    } catch (error) { /* 隐私模式忽略 */ }
    const select = ctx.getLayoutSelectNode?.();
    if (select) select.value = sheetLayoutMode;
  }

  function updateSheetLayoutMode() {
    const select = ctx.getLayoutSelectNode?.();
    if (select) sheetLayoutMode = select.value === 'single' ? 'single' : 'compact';
    try { localStorage.setItem(SHEET_LAYOUT_STORAGE_KEY, sheetLayoutMode); } catch (error) { /* 忽略 */ }
    updateSheetPrintHint();
  }

  function updateSheetPrintHint() {
    const hint = ctx.getHintNode?.();
    if (!hint) return;
    const count = (ctx.getFilteredEntries?.() || []).length;
    const layoutText = sheetLayoutMode === 'single' ? '一表一页（大字）' : '紧凑拼版（省纸）';
    const pages = sheetLayoutMode === 'single' ? count : Math.max(1, Math.ceil(count / 8));
    hint.textContent = `成绩表：${count} 张 · ${layoutText} · 约 ${pages} 页`;
  }

  return {
    SHEET_LAYOUT_STORAGE_KEY, SCORE_SHEET_STYLE, ORDER_BOOK_STYLE, configure,
    getMode: () => sheetLayoutMode,
    buildScoreSheetHTML, buildScoreSheetPage, buildScoreSheetsHTML, buildOrderBookHTML,
    buildCheckinSheetsHTML, buildRegistrationPrintHTML,
    writeFrameAndPrint,
    printScoreSheets, printFilteredScoreSheets, printAllScoreSheets,
    printCheckinSheets, printRegistrationSheets, printOrderBook,
    exportScheduleWord, loadSheetLayoutMode, updateSheetLayoutMode, updateSheetPrintHint,
  };
})();

if (typeof globalThis !== 'undefined') globalThis.MeetScoreSheet = MeetScoreSheet;
