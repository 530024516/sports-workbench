/**
 * 报名管理 · 组别与单位树 + 运动员管理 + 登记表导出/导入
 *
 * 挂载在 registration.html 的 #registrationManager 容器。
 * 数据按当前赛事 id 读写（meet.groups / meet.units / meet.athletes / meet.registrations）。
 * 所有交互统一事件委托在页面根容器 #app 上，重绘不丢监听；弹窗统一 modalBackdrop/closeModal。
 */
'use strict';

(function (global) {
  'use strict';

  const PAGE_SIZE = 50;
  let selectedGroup = '';   // ''=全部 | 'group:<id>' | 'unit:<id>'
  let rosterQuery = '';
  let currentPage = 1;
  let selectedAthleteIds = new Set();
  let treeMenu = null;      // { kind:'group'|'unit', id }
  let delegated = false;
  let dataCache = null;
  let queryTimer = null;
  let syncTimer = null;
  let persistedAt = 0;
  let importing = false;  // 导入中防重复点击（文件选择与校验/写入全程互斥）
  let lastSyncedMeetHash = '';
  let athleteModal = null; // { editId, events, showAll, selected:Set<normalizedName>, existingRegs:[] }
  /* 🛑 清空报名双重闸门：clearModalArmed 仅由用户点击【清空所有报名】置位，
     clearingRegistrations 为单次执行锁，杜绝初始化/重绘/旧弹窗/事件委托误触与连点。 */
  let clearModalArmed = false;
  let clearingRegistrations = false;

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }

  function toast(message, type = 'success') {
    if (typeof showToast === 'function') showToast(message, type);
  }

  /** 全角英数/符号转半角 */
  function toHalfWidth(value) {
    return String(value ?? '').replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
  }

  /** 表头单元格归一化：全角半角兼容、去空格、去必填星号/括号、去冒号、大小写不敏感 */
  function normalizeHeaderCell(value) {
    return toHalfWidth(value)
      .replace(/[\s\u3000]/g, '')
      .replace(/[＊*]/g, '')
      .replace(/[（(](必填|必填项|必选|必输)[）)]/g, '')
      .replace(/[:：]/g, '')
      .trim()
      .toLowerCase();
  }

  /** 项目列名归一化：全角半角、乘号、空格、括号说明、星号、大小写全部兼容 */
  function normalizeEventColumnName(value) {
    return toHalfWidth(value)
      .replace(/[×✕]/g, 'x')
      .replace(/[\s\u3000]/g, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/[＊*]/g, '')
      .replace(/[:：]/g, '')
      .trim()
      .toLowerCase();
  }

  /** 去掉项目名里的性别前缀，便于「男子50米/女子50米」与表头「50米」互相匹配 */
  function stripGenderEventPrefix(value) {
    return normalizeEventColumnName(value).replace(/^(男子|女子|男生|女生|男女混合|混合|男|女)/, '');
  }

  /** 读取表头之前的标题/说明行：提取「参赛单位：xxx」与赛事名称 */
  function extractSheetPreamble(rows) {
    let prefilledUnit = '';
    let meetTitle = '';
    (Array.isArray(rows) ? rows : []).forEach(row => {
      if (!Array.isArray(row)) return;
      row.forEach(cell => {
        const text = String(cell ?? '').trim();
        if (!text || /^填写说明|^注意/.test(text)) return;
        if (!meetTitle) meetTitle = text;
        const match = text.match(/(?:参赛单位|单位|班级)\s*[:：]\s*(.+)/);
        if (match && !prefilledUnit) prefilledUnit = match[1].trim();
      });
    });
    return { prefilledUnit, meetTitle };
  }

  /** 报名单元格标记为「已报名」的写法 */
  function isMarkedValue(value) {
    return ['1', '1.0', '√', '✓', '✔', '是', 'y', 'yes', '对号', '对', '√√'].includes(
      String(value ?? '').trim().toLowerCase());
  }

  /** 判断是否为「按单位宽表」登记表（含参赛类别/学号/项目列，或表头前有参赛单位行） */
  function isWideRegistrationSheet(rows) {
    const header = Array.isArray(rows?.[0]) ? rows[0] : [];
    const normalized = header.map(normalizeHeaderCell);
    if (!normalized.some(cell => cell.includes('姓名'))) return false;
    const baseKeys = ['姓名', '参赛单位', '单位', '班级', '性别', '参赛类别', '学号', '号码', '编号', '备注', '说明'];
    const extraProjects = header.filter((_, i) => {
      const cell = normalized[i];
      return Boolean(cell) && !baseKeys.some(key => cell === key || cell.includes(key) || key.includes(cell));
    });
    return Boolean(rows?.prefilledUnit
      || normalized.some(cell => cell.includes('参赛类别'))
      || extraProjects.length);
  }

  /**
   * 自动扫描表格，跳过前置大标题行 / 说明行 / 空行，定位真正的数据起始行（表头行）。
   * 判定口径：以整张表最大列数为分母，有效非空单元格占比 > 70% 的行视为表头；
   * 合并大标题行通常只有 1 个单元格有值，占比远低于 70%，会被跳过。
   * 若存在多候选，优先返回包含 keyword（默认「姓名」）的那一行。
   * @returns {{index:number, reason:string}} index 为 0-based 原始行号，-1 表示未找到
   */
  function detectDataStartRow(rows, keyword = '姓名') {
    const grid = Array.isArray(rows) ? rows : [];
    const maxCols = grid.reduce((max, row) => Math.max(max, Array.isArray(row) ? row.length : 0), 0);
    if (!maxCols) return { index: -1, reason: 'empty' };
    const key = normalizeHeaderCell(keyword);
    let firstDense = -1;
    for (let i = 0; i < grid.length; i += 1) {
      const row = Array.isArray(grid[i]) ? grid[i] : [];
      const filled = row.filter(cell => String(cell ?? '').trim() !== '').length;
      if (filled / maxCols <= 0.7) continue;
      if (firstDense < 0) firstDense = i;
      if (!key || row.some(cell => normalizeHeaderCell(cell).includes(key))) {
        return { index: i, reason: 'matched' };
      }
    }
    if (firstDense >= 0) return { index: firstDense, reason: 'no-keyword' };
    return { index: -1, reason: 'no-header' };
  }

  const UNIT_NAME_KEYS = ['unit', 'unitName', 'team', 'teamName', 'className', 'class', 'schoolClass', 'clazz'];

  function extractUnitName(record) {
    if (!record || typeof record !== 'object') return '';
    for (const key of UNIT_NAME_KEYS) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (value && typeof value === 'object' && typeof value.name === 'string' && value.name.trim()) return value.name.trim();
    }
    return '';
  }

  const CN_DIGITS = { 一: '1', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 十: '10' };

  /** 单位名称规范化：二年级1班 / 二年级1 / 一年级一班 → 可比较的同一键 */
  function normalizeUnitName(value) {
    let text = String(value ?? '').trim().replace(/\s+/g, '');
    text = text.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
    text = text.replace(/年级([一二三四五六七八九十])班/, (_, digit) => `年级${CN_DIGITS[digit] || digit}班`);
    return text.replace(/班$/, '');
  }

  /** 依据组别名中的年级数字（如「一二年级」→1,2）推断单位所属组别 */
  function inferGroupId(name, groups) {
    const match = String(name || '').match(/([一二三四五六1-6])年级/);
    if (!match) return '';
    const grade = CN_DIGITS[match[1]] || match[1];
    for (const group of (groups || [])) {
      const label = String(group.name || '');
      const grades = [];
      for (const ch of label) {
        if (/[一二三四五六]/.test(ch)) grades.push(CN_DIGITS[ch]);
        else if (/[1-6]/.test(ch)) grades.push(ch);
      }
      if (grades.includes(grade)) return group.id;
    }
    return '';
  }

  /** 按当前赛事的运动员/报名记录自动补全单位字典；仅当前赛事，不混入其它届 */
  function ensureDiscoveredUnits(meetArg, groupsArg) {
    const meet = meetArg || MeetModel.getCurrentMeet();
    if (!meet) return [];
    const groups = groupsArg || (Array.isArray(meet.groups) ? meet.groups : []);
    const units = (Array.isArray(meet.units) ? meet.units : []).map(unit => ({ ...unit }));
    const known = new Set(units.map(unit => normalizeUnitName(unit.name)).filter(Boolean));
    units.forEach(unit => {
      if (!unit.groupId) {
        const gid = inferGroupId(unit.name, groups);
        if (gid) { unit.groupId = gid; unit.groupIds = [gid]; }
      }
    });
    const consider = record => {
      const name = extractUnitName(record);
      const key = normalizeUnitName(name);
      if (!key || known.has(key)) return;
      known.add(key);
      const gid = inferGroupId(name, groups);
      units.push({ id: makeId('unit'), name, shortName: name, groupId: gid, groupIds: gid ? [gid] : [] });
    };
    (Array.isArray(meet.athletes) ? meet.athletes : []).forEach(consider);
    (Array.isArray(meet.registrations) ? meet.registrations : []).forEach(consider);
    /* ⛔ 渲染期绝不写回云端：以前这里调用 persist({ units })，
       一旦某个单位缺 groupId 或发现新单位名，每次 render() 都会触发一次写入 →
       BroadcastChannel / storage → 其它页面重绘 → 再写回 → 同步死循环 + 控制台刷屏。
       现在只做内存补全；用户真正保存 / 导入时会把这份 units 一起写进当前赛事。 */
    return units;
  }

  function invalidateCache() { dataCache = null; }

  function getData() {
    const meet = MeetModel.getCurrentMeet();
    if (!meet) return { meet: null, groups: [], units: [], athletes: [], registrations: [], regSummary: new Map() };
    if (dataCache && dataCache.meet === meet) return dataCache;
    const groups = Array.isArray(meet.groups) ? meet.groups : [];
    const units = ensureDiscoveredUnits(meet, groups);
    const athletes = Array.isArray(meet.athletes) ? meet.athletes : [];
    const registrations = Array.isArray(meet.registrations) ? meet.registrations : [];
    const regSummary = new Map();
    registrations.forEach(r => {
      if (!r.athleteId) return;   // 团队报名按单位登记，不计入个人报名项数
      const entry = regSummary.get(r.athleteId) || { count: 0, names: [] };
      entry.count += 1;
      const name = String(r.eventName || '').trim();
      if (name && !entry.names.includes(name)) entry.names.push(name);
      regSummary.set(r.athleteId, entry);
    });
    dataCache = { meet, groups, units, athletes, registrations, regSummary };
    return dataCache;
  }

  function getMeet() { return getData().meet; }
  function getGroups() { return getData().groups; }
  function getUnits() { return getData().units; }
  function getAthletes() { return getData().athletes; }
  function getRegistrations() { return getData().registrations; }
  function persist(patch, options = {}) {
    persistedAt = Date.now();
    const nextPatch = { ...(patch || {}) };
    /* 渲染期不写回云端；但用户真正保存时把内存自动识别到的新单位一并落盘，
       这样刷新/清空报名后单位字典不会丢，同时完全避免 render → write 死循环。 */
    if (nextPatch.units === undefined && getMeet()) {
      const savedUnits = Array.isArray(getMeet().units) ? getMeet().units : [];
      const known = new Set(savedUnits.map(u => normalizeUnitName(u.name)).filter(Boolean));
      const units = getUnits();
      if (units.some(u => !known.has(normalizeUnitName(u.name)))) nextPatch.units = units;
    }
    try {
      const result = MeetModel.patchCurrent(nextPatch, options);
      invalidateCache();
      return result;
    } catch (error) {
      toast(`保存失败：${error?.message || error || '未知错误'}`, 'error');
      return null;
    }
  }
  function makeId(prefix) { return MeetModel.makeId(prefix); }

  function athleteUnitId(athlete) {
    if (athlete?.unitId) return String(athlete.unitId);
    const name = normalizeUnitName(athlete?.unitName || athlete?.className);
    return name ? (getUnits().find(u => normalizeUnitName(u.name) === name)?.id || '') : '';
  }

  function athleteGroupId(athlete) {
    if (athlete?.groupId) return String(athlete.groupId);
    const unitId = athleteUnitId(athlete);
    const unit = getUnits().find(u => u.id === unitId);
    if (unit?.groupId) return String(unit.groupId);
    return inferGroupId(athlete?.unitName || athlete?.className, getGroups());
  }

  function unitAthletes(unit) {
    const target = normalizeUnitName(unit.name);
    return getAthletes().filter(a => {
      if (athleteUnitId(a) === unit.id) return true;
      if (athleteUnitId(a)) return false;
      const name = normalizeUnitName(a.unitName || a.className);
      return Boolean(target && name === target);
    });
  }

  function groupAthletes(group) {
    const unitIds = new Set(getUnits().filter(u => u.groupId === group.id).map(u => u.id));
    const unitKeys = new Set(getUnits().filter(u => u.groupId === group.id).map(u => normalizeUnitName(u.name)));
    return getAthletes().filter(a =>
      athleteGroupId(a) === group.id
      || unitIds.has(athleteUnitId(a))
      || unitKeys.has(normalizeUnitName(a.className))
      || unitKeys.has(normalizeUnitName(a.unitName)));
  }

  function matchesSelection(athlete) {
    if (!selectedGroup) return true;
    if (selectedGroup.startsWith('group:')) {
      const gid = selectedGroup.slice(6);
      return athleteGroupId(athlete) === gid
        || getUnits().some(u => u.groupId === gid && u.id === athleteUnitId(athlete));
    }
    if (selectedGroup.startsWith('unit:')) {
      const uid = selectedGroup.slice(5);
      const unit = getUnits().find(u => u.id === uid);
      const key = unit ? normalizeUnitName(unit.name) : '';
      return athleteUnitId(athlete) === uid
        || Boolean(key && (normalizeUnitName(athlete.className) === key || normalizeUnitName(athlete.unitName) === key));
    }
    return true;
  }

  function currentNodeAthletes() { return getAthletes().filter(matchesSelection); }

  function currentNodeLabel() {
    if (!selectedGroup) return '全部运动员';
    if (selectedGroup.startsWith('group:')) {
      return getGroups().find(g => g.id === selectedGroup.slice(6))?.name || '全部运动员';
    }
    if (selectedGroup.startsWith('unit:')) {
      return getUnits().find(u => u.id === selectedGroup.slice(5))?.name || '全部运动员';
    }
    return '全部运动员';
  }

  function filteredAthletes() {
    const q = rosterQuery.trim().toLowerCase();
    return currentNodeAthletes().filter(athlete => {
      if (!q) return true;
      const group = getGroups().find(g => g.id === athleteGroupId(athlete));
      return [athlete.name, athlete.className, athlete.studentNo, athlete.unitName, athlete.bib, group?.name]
        .some(value => String(value || '').toLowerCase().includes(q));
    });
  }

  function athleteRegSummary(athlete) {
    return getData().regSummary.get(athlete.id) || { count: 0, names: [] };
  }

  function genderLabel(athlete) {
    const gender = athlete?.gender === 'male' ? '男' : athlete?.gender === 'female' ? '女' : '未填';
    const group = getGroups().find(g => g.id === athleteGroupId(athlete));
    return group ? `${gender} · ${group.name}` : gender;
  }

  function ensureTreeMenuRoot() {
    let root = document.getElementById('regTreeMenuRoot');
    if (!root) {
      root = document.createElement('div');
      root.id = 'regTreeMenuRoot';
      (document.getElementById('app') || document.body).appendChild(root);
    }
    return root;
  }

  function closeTreeMenu() {
    if (!treeMenu) return;
    treeMenu = null;
    const root = document.getElementById('regTreeMenuRoot');
    if (root) root.innerHTML = '';
  }

  function renderTreeMenu() {
    const root = ensureTreeMenuRoot();
    if (!treeMenu) { root.innerHTML = ''; return; }
    const isGroup = treeMenu.kind === 'group';
    const label = isGroup ? '组别' : '单位';
    const id = escapeHTML(treeMenu.id);
    root.innerHTML = `<div class="reg-tree-menu" data-action="tree-menu-box"
      style="left:${Math.round(treeMenu.x)}px;top:${Math.round(treeMenu.y)}px">
      <button type="button" data-action="tree-edit" data-kind="${treeMenu.kind}" data-id="${id}">✎ 编辑${label}</button>
      <button type="button" class="is-danger" data-action="tree-delete" data-kind="${treeMenu.kind}" data-id="${id}">🗑 删除${label}</button>
    </div>`;
  }

  function openTreeMenu(button) {
    const rect = button.getBoundingClientRect();
    const menuWidth = 148;
    const menuHeight = 84;
    const gap = 6;
    let left = rect.right - menuWidth;
    let top = rect.bottom + gap;
    if (left < 8) left = rect.left;
    if (top + menuHeight > window.innerHeight - 8) top = rect.top - menuHeight - gap;
    left = Math.max(8, Math.min(left, window.innerWidth - menuWidth - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - menuHeight - 8));
    treeMenu = { kind: button.getAttribute('data-kind'), id: button.getAttribute('data-id'), x: left, y: top };
    renderTreeMenu();
  }

  function render() {
    const root = document.getElementById('registrationManager');
    if (!root) return;
    const groups = getGroups();
    const units = getUnits();
    const allAthletes = getAthletes();
    const nodeAthletes = currentNodeAthletes();
    const { all: filteredAll, rows: athletes } = pageRows();
    const orphanUnits = units.filter(u => !u.groupId || !groups.some(g => g.id === u.groupId));

    root.innerHTML = `
      <section class="reg-manager-card">
        <div class="reg-top-toolbar">
          <div class="reg-top-title">
            <h1>报名管理</h1>
            <span class="reg-top-sub">${escapeHTML(getMeet()?.name || '赛事')} · ${allAthletes.length} 名运动员</span>
          </div>
          <div class="reg-top-actions">
            <button class="btn btn-primary" type="button" data-action="qr-registration" data-admin-only>📱 扫码报名</button>
            <button class="btn btn-secondary" type="button" data-action="import-roster">导入名单</button>
            <button class="btn btn-primary" type="button" data-action="export-sheet">导出登记表</button>
            <button class="btn btn-secondary" type="button" data-action="import-sheet">导入登记表</button>
            <button class="btn btn-danger-soft" type="button" data-action="clear-all-registrations" data-admin-only>🗑️ 清空所有报名</button>
            <input id="rosterImportFile" type="file" accept=".csv,.xlsx,.xls" hidden data-action="roster-input">
            <input id="registrationSheetFile" type="file" accept=".csv,.xlsx,.xls" hidden data-action="sheet-input">
          </div>
        </div>
        <div class="reg-two-col">
          <aside class="reg-tree-panel">
            <div class="reg-tree-head">组别与单位</div>
            <div class="reg-tree-scroll">
              <div class="reg-tree-row">
                <button type="button" class="reg-tree-item${!selectedGroup ? ' active' : ''}" data-action="select" data-value="">全部<span class="reg-tree-count">${allAthletes.length}</span></button>
              </div>
              ${groups.map(group => {
                const groupUnits = units.filter(u => u.groupId === group.id);
                const count = groupAthletes(group).length;
                return `<div class="reg-tree-group">
                  <div class="reg-tree-row">
                    <button type="button" class="reg-tree-item${selectedGroup === 'group:' + group.id ? ' active' : ''}"
                      data-action="select" data-value="group:${escapeHTML(group.id)}">
                      <span class="reg-tree-icon">📁</span>${escapeHTML(group.name)}<span class="reg-tree-count">${count}</span></button>
                    <button type="button" class="reg-tree-more" title="更多操作" aria-label="更多操作"
                      data-action="tree-more" data-kind="group" data-id="${escapeHTML(group.id)}">⋯</button>
                  </div>
                  ${groupUnits.map(unit => unitRowHTML(unit, false)).join('')}
                </div>`;
              }).join('')}
              ${orphanUnits.map(unit => unitRowHTML(unit, true)).join('')}
              ${!groups.length && !units.length ? '<p class="meet-muted reg-tree-empty">尚未建组别/单位</p>' : ''}
            </div>
            <div class="reg-tree-footer">
              <button class="btn btn-secondary btn-sm" type="button" data-action="add-group">＋ 添加组别</button>
              <button class="btn btn-secondary btn-sm" type="button" data-action="add-unit">＋ 添加单位</button>
            </div>
          </aside>
          <div class="reg-athlete-panel">
            <div class="reg-panel-head">
              <div class="reg-panel-title">
                <h2>${escapeHTML(currentNodeLabel())}</h2>
                <span class="reg-panel-count">${nodeAthletes.length} 人</span>
              </div>
              <div class="reg-panel-actions">
                <input class="meet-search reg-athlete-search" type="search" placeholder="搜索姓名 / 班级 / 学号 / 号码"
                  value="${escapeHTML(rosterQuery)}" data-action="roster-query" aria-label="搜索运动员">
                <select class="reg-batch-group-select" data-action="batch-group-select" aria-label="调整组别">
                  <option value="">调整组别…</option>
                  ${groups.map(g => `<option value="${escapeHTML(g.id)}">${escapeHTML(g.name)}</option>`).join('')}
                </select>
                <button class="btn btn-secondary btn-sm" type="button" data-action="batch-set-group" ${selectedAthleteIds.size ? '' : 'disabled'}>应用</button>
                <button class="btn btn-danger-soft btn-sm" type="button" data-action="batch-delete" ${selectedAthleteIds.size ? '' : 'disabled'}>删除</button>
                <button class="btn btn-primary btn-sm" type="button" data-action="add-athlete">＋ 添加运动员</button>
                <button class="btn btn-secondary btn-sm" type="button" data-action="add-team">＋ 添加团队</button>
              </div>
            </div>
            <div class="reg-table-wrap">
              <table class="meet-table reg-athlete-table">
                <thead><tr>
                  <th class="reg-col-check"><input type="checkbox" class="meet-checkbox" data-action="select-all-athletes"
                    aria-label="全选" ${athletes.length && athletes.every(a => selectedAthleteIds.has(a.id)) ? 'checked' : ''}></th>
                  <th>号码</th><th>姓名</th><th>参赛类别/性别</th><th>参赛单位</th><th>班级</th><th>学号</th><th>报名项数/摘要</th><th class="reg-col-ops">操作</th>
                </tr></thead>
                <tbody>${athleteRowsHTML(athletes)}</tbody>
              </table>
              <div class="reg-pagination" data-role="pagination">${paginationHTML(filteredAll.length)}</div>
              ${teamRegistrationsHTML()}
            </div>
          </div>
        </div>
      </section>
    `;
    const renderedMeet = getMeet();
    lastSyncedMeetHash = typeof Store !== 'undefined' && typeof Store._contentHash === 'function'
      ? Store._contentHash(renderedMeet) : JSON.stringify(renderedMeet || null);
  }

  function athleteRowsHTML(rows) {
    if (!rows.length) return '<tr><td colspan="9" class="meet-empty-row">暂无运动员，可点「＋ 添加运动员」或「导入名单」</td></tr>';
    return rows.map(a => {
      const summary = athleteRegSummary(a);
      const aid = escapeHTML(a.id);
      return `<tr>
        <td class="reg-col-check"><input type="checkbox" class="meet-checkbox" data-action="athlete-select"
          data-id="${aid}" ${selectedAthleteIds.has(a.id) ? 'checked' : ''} aria-label="选择 ${escapeHTML(a.name)}"></td>
        <td>${escapeHTML(a.bib || a.bibNo || a.number || '—')}</td>
        <td><strong>${escapeHTML(a.name)}</strong></td>
        <td>${escapeHTML(genderLabel(a))}</td>
        <td>${escapeHTML(unitNameOf(a) || '—')}</td>
        <td>${escapeHTML(a.className || '—')}</td>
        <td>${escapeHTML(a.studentNo || '—')}</td>
        <td title="${escapeHTML(summary.names.join('、'))}">${summary.count ? `${summary.count} 项 · ${escapeHTML(summary.names.slice(0, 2).join('、'))}${summary.names.length > 2 ? '…' : ''}` : '—'}</td>
        <td class="reg-col-ops">
          <button class="meet-icon-btn" type="button" data-action="edit-athlete" data-id="${aid}" title="编辑" aria-label="编辑">✏️</button>
          <button class="meet-icon-btn is-danger" type="button" data-action="delete-athlete" data-id="${aid}" title="删除" aria-label="删除">🗑️</button>
        </td>
      </tr>`;
    }).join('');
  }

  function paginationHTML(total) {
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    currentPage = Math.max(1, Math.min(currentPage, pageCount));
    if (total <= PAGE_SIZE) return total ? `<span class="reg-page-info">共 ${total} 人</span>` : '';
    return `<span class="reg-page-info">共 ${total} 人 · 第 ${currentPage}/${pageCount} 页</span>
      <div class="reg-page-btns">
        <button class="btn btn-sm btn-secondary" type="button" data-action="page-prev" ${currentPage <= 1 ? 'disabled' : ''}>上一页</button>
        <button class="btn btn-sm btn-secondary" type="button" data-action="page-next" ${currentPage >= pageCount ? 'disabled' : ''}>下一页</button>
      </div>`;
  }

  function pageRows() {
    const all = filteredAthletes();
    return { all, rows: all.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE) };
  }

  /** 仅替换右侧 tbody + 分页条，不重建左侧树与整张表 */
  function renderTableBody() {
    const wrap = document.querySelector('#registrationManager .reg-table-wrap');
    if (!wrap) { render(); return; }
    const tbody = wrap.querySelector('.reg-athlete-table tbody');
    const pager = wrap.querySelector('[data-role="pagination"]');
    const allCheck = wrap.querySelector('[data-action="select-all-athletes"]');
    const title = document.querySelector('#registrationManager .reg-panel-title h2');
    const count = document.querySelector('#registrationManager .reg-panel-count');
    const { all, rows } = pageRows();
    if (title) title.textContent = currentNodeLabel();
    if (count) count.textContent = `${currentNodeAthletes().length} 人`;
    if (tbody) tbody.innerHTML = athleteRowsHTML(rows);
    if (pager) pager.innerHTML = paginationHTML(all.length);
    if (allCheck) allCheck.checked = Boolean(rows.length && rows.every(a => selectedAthleteIds.has(a.id)));
    const batchGroup = document.querySelector('#registrationManager [data-action="batch-set-group"]');
    const batchDelete = document.querySelector('#registrationManager [data-action="batch-delete"]');
    if (batchGroup) batchGroup.disabled = !selectedAthleteIds.size;
    if (batchDelete) batchDelete.disabled = !selectedAthleteIds.size;
  }

  /** 切换节点时只更新树的 active 高亮，不重建整棵树 */
  function updateTreeActive() {
    document.querySelectorAll('#registrationManager .reg-tree-item').forEach(item => {
      item.classList.toggle('active', (item.getAttribute('data-value') || '') === selectedGroup);
    });
  }

  function unitRowHTML(unit, isOrphan) {
    const uid = escapeHTML(unit.id);
    const count = unitAthletes(unit).length;
    return `<div class="reg-tree-row${isOrphan ? '' : ' reg-tree-sub'}">
      <button type="button" class="reg-tree-item${selectedGroup === 'unit:' + unit.id ? ' active' : ''}"
        data-action="select" data-value="unit:${uid}">
        <span class="reg-tree-icon">🏫</span>${escapeHTML(unit.name)}<span class="reg-tree-count">${count}</span></button>
      <button type="button" class="reg-tree-more" title="更多操作" aria-label="更多操作"
        data-action="tree-more" data-kind="unit" data-id="${uid}">⋯</button>
    </div>`;
  }

  function select(value) {
    selectedGroup = value;
    currentPage = 1;
    closeTreeMenu();
    updateTreeActive();
    renderTableBody();
  }
  function setQuery(value) {
    rosterQuery = value;
    currentPage = 1;
    renderTableBody();
  }
  function closeModal() {
    athleteModal = null;
    clearModalArmed = false;
    const root = document.getElementById('registrationManagerModalRoot');
    if (root) root.innerHTML = '';
  }

  function ensureModalRoot() {
    let root = document.getElementById('registrationManagerModalRoot');
    if (!root) {
      root = document.createElement('div');
      root.id = 'registrationManagerModalRoot';
      (document.getElementById('app') || document.body).appendChild(root);
    }
    return root;
  }

  function modalBackdrop(content) {
    // 整体替换弹窗 DOM，清掉旧弹窗 / 旧确认框（事件为委托绑定，不会残留监听）
    // 注意：不调用 closeModal()，避免把刚设置的 athleteModal 状态一并清空
    const root = ensureModalRoot();
    root.innerHTML = '';
    root.innerHTML = `
      <div class="meet-modal-backdrop" data-action="modal-backdrop">
        <div class="meet-modal" role="dialog" aria-modal="true">${content}</div>
      </div>`;
  }

  const CLEAR_REGISTRATIONS_CONFIRM = '清空报名';

  /** 危险操作二次确认：只清当前赛事报名及其派生数据，明确列出清空/保留范围 */
  function openClearRegistrationsModal() {
    const meet = getMeet();
    if (!meet) { toast('请先创建或选择一场赛事', 'error'); return; }
    const athletes = getAthletes();
    const registrations = getRegistrations();
    const heatsCount = Array.isArray(meet.heats) ? meet.heats.length : 0;
    const scheduleCount = Array.isArray(meet.schedule?.entries) ? meet.schedule.entries.length : 0;
    const eventsCount = Array.isArray(meet.events) ? meet.events.length : 0;
    modalBackdrop(`
      <div class="meet-modal-header"><h2>⚠️ 清空所有报名</h2>
        <button class="meet-modal-close" type="button" data-action="close-modal" aria-label="关闭">✕</button></div>
      <div class="meet-modal-body reg-clear-modal">
        <p class="reg-clear-warn">此操作不可恢复，且仅针对当前赛事「${escapeHTML(meet.name || '赛事')}」，不影响其他届赛事。</p>
        <ul class="reg-clear-list">
          <li><b>将清空：</b>运动员 ${athletes.length} 人、报名 ${registrations.length} 条、预分组 ${heatsCount} 组、日程 ${scheduleCount} 项及成绩</li>
          <li><b>将保留：</b>项目设置 ${eventsCount} 项、组别 ${getGroups().length} 个、单位 ${getUnits().length} 个、裁判、扫码二维码与赛事基本信息</li>
        </ul>
        <p class="reg-clear-tip">确定请手动输入 <code>${CLEAR_REGISTRATIONS_CONFIRM}</code> 后再点红色按钮：</p>
        <input id="regClearConfirmInput" class="reg-clear-input" type="text" autocomplete="off"
          placeholder="输入 ${CLEAR_REGISTRATIONS_CONFIRM}" data-action="clear-confirm-input"
          aria-label="输入清空报名以确认">
      </div>
      <div class="meet-modal-footer">
        <button class="btn btn-secondary" type="button" data-action="close-modal">取消</button>
        <button class="btn btn-danger-soft" type="button" data-action="confirm-clear-registrations" disabled>我确认，清空所有报名</button>
      </div>`);
    clearModalArmed = true;
    window.setTimeout(() => document.getElementById('regClearConfirmInput')?.focus(), 30);
  }

  async function confirmClearRegistrations(button, event) {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    /* 双重闸门：只有用户点开「清空所有报名」确认框、填对口令且当前无清空在飞时才允许执行一次 */
    if (!clearModalArmed || clearingRegistrations) return;
    // 严格校验当前弹窗确实是「清空所有报名」确认框，防止串绑 / 旧监听误触发
    const input = document.getElementById('regClearConfirmInput');
    const modalRoot = document.getElementById('registrationManagerModalRoot');
    if (!input || !modalRoot || !modalRoot.textContent.includes('清空所有报名')) return;
    if (!button || button.disabled || button.getAttribute('data-action') !== 'confirm-clear-registrations') return;
    if (input.value.trim() !== CLEAR_REGISTRATIONS_CONFIRM) {
      toast(`请输入「${CLEAR_REGISTRATIONS_CONFIRM}」以确认`, 'error');
      input.focus();
      return;
    }
    clearingRegistrations = true;
    button.disabled = true;
    button.textContent = '清空中…';
    try {
      const result = await MeetModel.clearCurrentRegistrations();
      if (!result || result.ok === false) {
        throw new Error(result?.error || '云端写入未确认，请联网后重试');
      }
      clearModalArmed = false;
      closeModal();
      selectedAthleteIds.clear();
      currentPage = 1;
      invalidateCache();
      render();
      toast(`已清空「${getMeet()?.name || '当前赛事'}」的所有报名；项目、组别、单位、裁判与设置已保留`);
    } catch (error) {
      console.error('[报名管理] 清空所有报名失败', error);
      button.disabled = false;
      button.textContent = '我确认，清空所有报名';
      invalidateCache();
      renderTableBody();
      toast(`清空失败：${error?.message || error}（数据未丢失，请联网后重试）`, 'error');
    } finally {
      clearingRegistrations = false;
    }
  }

  function openGroupModal(id = '') {
    const group = getGroups().find(g => g.id === id);
    modalBackdrop(`
      <div class="meet-modal-header"><h2>${group ? '编辑组别' : '添加组别'}</h2>
        <button class="meet-modal-close" type="button" data-action="close-modal" aria-label="关闭">✕</button></div>
      <form class="meet-modal-body" data-action="group-form">
        <input type="hidden" id="regGroupEditId" value="${escapeHTML(id)}">
        <label class="meet-field"><span>组别名称 <em>*</em></span>
          <input id="regGroupName" type="text" required maxlength="30" value="${escapeHTML(group?.name || '')}" placeholder="如：一二年级 / 高年级组"></label>
        <div class="meet-modal-footer">
          <button class="btn btn-secondary" type="button" data-action="close-modal">取消</button>
          <button class="btn btn-primary" type="submit">保存</button>
        </div>
      </form>`);
    window.setTimeout(() => document.getElementById('regGroupName')?.focus(), 30);
  }

  function submitGroup(event) {
    event.preventDefault();
    event.stopPropagation();
    invalidateCache();   // 写前重读当前赛事最新数据，避免旧缓存丢掉别人刚加的组别
    const id = document.getElementById('regGroupEditId')?.value || '';
    const name = document.getElementById('regGroupName').value.trim();
    if (!name) { toast('请填写组别名称', 'error'); return; }
    const groups = getGroups();
    if (groups.some(g => g.name === name && g.id !== id)) { toast(`组别「${name}」已存在`, 'error'); return; }
    const next = id ? groups.map(g => g.id === id ? { ...g, name } : g)
      : [...groups, { id: makeId('grp'), name }];
    persist({ groups: next }, { allowSettingsRemoval: true });
    invalidateCache();
    const saved = getGroups();
    closeModal(); render();
    if (!saved.some(g => g.name === name && (!id || g.id === id))) {
      toast('其它页面刚更新了数据，已同步最新版本，请重新添加组别', 'error');
      return;
    }
    toast(id ? '组别已更新' : `已添加组别「${name}」`);
  }

  function deleteGroup(id) {
    const group = getGroups().find(g => g.id === id);
    if (!group) return;
    if (!window.confirm(`确定删除组别「${group.name}」吗？组内单位与运动员会保留（变为未分组）。`)) return;
    persist({
      groups: getGroups().filter(g => g.id !== id),
      units: getUnits().map(u => u.groupId === id ? { ...u, groupId: '' } : u),
      athletes: getAthletes().map(a => athleteGroupId(a) === id ? { ...a, groupId: '' } : a),
    });
    if (selectedGroup === 'group:' + id) selectedGroup = '';
    closeTreeMenu(); render();
    toast('组别已删除');
  }

  function unitGroupIds(unit) {
    if (Array.isArray(unit?.groupIds)) return unit.groupIds.filter(Boolean).map(String);
    return unit?.groupId ? [String(unit.groupId)] : [];
  }

  function openUnitModal(id = '') {
    const unit = getUnits().find(u => u.id === id);
    const groups = getGroups();
    const selectedIds = new Set(unitGroupIds(unit));
    if (unit && !selectedIds.size) {
      const inferred = inferGroupId(unit.name, groups);
      if (inferred) selectedIds.add(inferred);
    }
    modalBackdrop(`
      <div class="meet-modal-header"><h2>${unit ? '编辑单位' : '添加单位'}</h2>
        <button class="meet-modal-close" type="button" data-action="close-modal" aria-label="关闭">✕</button></div>
      <form class="meet-modal-body" data-action="unit-form">
        <input type="hidden" id="regUnitEditId" value="${escapeHTML(id)}">
        <label class="meet-field"><span>名称 <em>*</em></span>
          <input id="regUnitName" type="text" required maxlength="40" value="${escapeHTML(unit?.name || '')}" placeholder="如：一年级一班"></label>
        <label class="meet-field"><span>简称（用于秩序册）</span>
          <input id="regUnitShortName" type="text" maxlength="20" value="${escapeHTML(unit?.shortName || '')}" placeholder="留空默认使用单位名称"></label>
        <div class="meet-field"><span>组别（可多选）</span>
          <div class="reg-group-checks">
            ${groups.length ? groups.map(g => `<label class="reg-group-check"><input type="checkbox" name="regUnitGroups" value="${escapeHTML(g.id)}"${selectedIds.has(String(g.id)) ? ' checked' : ''}><span>${escapeHTML(g.name)}</span></label>`).join('')
              : '<span class="meet-muted">尚未创建组别，可在「添加组别」中建立</span>'}
          </div></div>
        <div class="meet-modal-footer">
          <button class="btn btn-secondary" type="button" data-action="close-modal">取消</button>
          <button class="btn btn-primary" type="submit">保存</button>
        </div>
      </form>`);
    window.setTimeout(() => document.getElementById('regUnitName')?.focus(), 30);
  }

  function submitUnit(event) {
    event.preventDefault();
    event.stopPropagation();
    invalidateCache();   // 写前重读当前赛事最新数据，避免旧缓存覆盖刚加的组别 / 单位
    const id = document.getElementById('regUnitEditId')?.value || '';
    const name = document.getElementById('regUnitName').value.trim();
    const shortName = document.getElementById('regUnitShortName').value.trim() || name;
    const groupIds = [...document.querySelectorAll('input[name="regUnitGroups"]:checked')].map(input => input.value);
    const groupId = groupIds[0] || '';
    if (!name) { toast('请填写单位名称', 'error'); return; }
    const units = getUnits();
    const old = id ? units.find(u => u.id === id) : null;
    const oldKey = old ? normalizeUnitName(old.name) : '';
    if (units.some(u => normalizeUnitName(u.name) === normalizeUnitName(name) && u.id !== id)) {
      toast(`单位「${name}」已存在`, 'error'); return;
    }
    const updated = { ...(old || {}), id: id || makeId('unit'), name, shortName, groupId, groupIds };
    const next = id ? units.map(u => u.id === id ? updated : u) : [...units, updated];
    const patch = { units: next };
    if (old) {
      const nextKey = normalizeUnitName(name);
      patch.athletes = getAthletes().map(a => {
        if (athleteUnitId(a) !== id && !(oldKey && (normalizeUnitName(a.className) === oldKey || normalizeUnitName(a.unitName) === oldKey))) return a;
        return {
          ...a,
          unitId: id,
          unitName: name,
          className: oldKey && normalizeUnitName(a.className) === oldKey ? name : a.className,
          groupId,
        };
      });
    }
    persist(patch);
    invalidateCache();
    const saved = getUnits();
    closeModal(); render();
    if (!saved.some(u => normalizeUnitName(u.name) === normalizeUnitName(name) && (!id || u.id === id))) {
      toast('其它页面刚更新了数据，已同步最新版本，请重新添加单位', 'error');
      return;
    }
    toast(id ? '单位已更新' : `已添加单位「${name}」`);
  }

  function deleteUnit(id) {
    const units = getUnits();
    const unit = units.find(u => u.id === id);
    if (!unit) return;
    const members = unitAthletes(unit).length;
    const confirmText = members
      ? `确定删除单位「${unit.name}」吗？该单位下有 ${members} 名运动员，删除后运动员会保留并标记为未分配单位。`
      : `确定删除空单位「${unit.name}」吗？`;
    if (!window.confirm(confirmText)) return;
    const oldKey = normalizeUnitName(unit.name);
    /* 已删除单位名记为墓碑：导入模板第 2 行「参赛单位：xxx」遇到它时跳过并提示，绝不自动复活 */
    const deletedUnitNames = [...new Set([...(getMeet()?.deletedUnitNames || []), oldKey].filter(Boolean))];
    persist({
      units: units.filter(u => u.id !== id),
      deletedUnitNames,
      athletes: getAthletes().map(a => athleteUnitId(a) === id
        ? { ...a, unitId: '', unitName: '', className: oldKey && normalizeUnitName(a.className) === oldKey ? '' : a.className, groupId: '' }
        : a),
    }, { allowSettingsRemoval: true });
    if (selectedGroup === 'unit:' + id) selectedGroup = '';
    closeTreeMenu(); render();
    toast(`单位已删除${members ? `，${members} 名运动员已转为未分配` : ''}`);
  }

  /** 团队项目每队人数：4×100米接力 → 4；N人集体 → N；缺省 4 */
  function teamSizeOfEvent(eventName) {
    const text = String(eventName || '');
    const relay = /(\d+)\s*[x×*]\s*\d+\s*(?:米|m)/i.exec(text);
    if (relay) return Math.max(2, Number(relay[1]) || 4);
    const people = /(\d+)\s*人/.exec(text);
    if (people) return Math.max(2, Number(people[1]) || 4);
    return 4;
  }

  /** 从当前赛事【项目设置】读取项目列表（绝不写死或使用旧模板固定项目） */
  function getEventOptions() {
    const meet = getMeet();
    if (!meet) return [];
    const source = Array.isArray(meet.events) && meet.events.length
      ? meet.events
      : (typeof MeetModel.deriveEventsFromLegacy === 'function' ? MeetModel.deriveEventsFromLegacy(meet) : []);
    return source.map(item => {
      const raw = typeof item === 'string' ? { name: item } : (item || {});
      const name = String(raw.name || raw.projectName || raw.eventName || '').trim();
      if (!name) return null;
      const isTeam = raw.participation === 'team' || raw.isTeamEvent === true || raw.isTeam === true
        || /接力|团体|4\s*[x×]\s*100/i.test(name);
      return {
        id: String(raw.id || raw.projectId || name),
        name,
        displayName: String(raw.displayName || name),
        type: raw.type === 'field' || raw.eventType === 'field' ? 'field' : 'track',
        participation: isTeam ? 'team' : 'individual',
        gender: MeetModel.normalizeGenderGroup(raw.gender || 'both'),
        group: String(raw.group || ''),
      };
    }).filter(Boolean);
  }

  function projectMatchesGender(event, gender) {
    if (gender !== 'male' && gender !== 'female') return true;
    const eventGender = MeetModel.normalizeGenderGroup(event.gender);
    return eventGender === 'mixed' || eventGender === gender;
  }

  /** 兼容旧报名结构：projectId / projectName / eventName / events 数组 / 纯字符串（与项目设置同源） */
  function normalizeRegistrationProject(reg, events = []) {
    return MeetModel.normalizeRegistrationProject(reg, events);
  }

  function eventKeyOf(name) { return MeetModel.eventKeyOf(name); }

  function athletePersonalLimit() {
    const raw = getMeet()?.rules?.maxEventsPerPerson;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? Math.floor(num) : 2;
  }

  /** 渲染运动员弹窗内的【报名项目】勾选区：所有已有报名（含隐藏/已删除）均可见可取消 */
  function renderAthleteEventPicker() {
    const box = document.getElementById('regAthleteEventsBox');
    if (!box || !athleteModal) return;
    const gender = document.getElementById('regAthleteGender')?.value || '';
    const showAll = Boolean(document.getElementById('regAthleteShowAllEvents')?.checked);
    athleteModal.showAll = showAll;
    const visible = athleteModal.events.filter(event => showAll || projectMatchesGender(event, gender));
    const groups = new Map();
    visible.forEach(event => {
      const groupName = event.group || (event.type === 'field' ? '田赛' : '径赛');
      if (!groups.has(groupName)) groups.set(groupName, []);
      groups.get(groupName).push(event);
    });
    const selected = athleteModal.selected;
    const selectedNames = athleteModal.selectedNames || new Map();
    const visibleKeys = new Set(visible.map(ev => eventKeyOf(ev.name)));
    const validKeys = new Set(athleteModal.events.map(ev => eventKeyOf(ev.name)));
    const checkboxHTML = (name, key, isTeam, title) => `
      <label class="reg-event-check${isTeam ? ' is-team' : ''}" title="${escapeHTML(title)}">
        <input type="checkbox" name="regAthleteProjects" value="${escapeHTML(name)}"
          data-action="athlete-event-toggle" data-key="${escapeHTML(key)}" data-team="${isTeam ? '1' : '0'}"${selected.has(key) ? ' checked' : ''}${isTeam ? ' disabled' : ''}>
        <span>${escapeHTML(name)}${isTeam ? '（队伍）' : ''}</span>
        ${isTeam ? '<em class="reg-event-badge">仅单位报名</em>' : ''}
      </label>`;
    const genderLabel = value => {
      const group = MeetModel.normalizeGenderGroup(value);
      return group === 'female' ? '女子' : group === 'mixed' ? '混合' : '男子';
    };
    // 因性别筛选被隐藏、但已报名的有效项目：也显示且可取消
    const hiddenRegistered = athleteModal.events.filter(event =>
      !visibleKeys.has(eventKeyOf(event.name)) && selected.has(eventKeyOf(event.name)));
    // 已报名但项目设置中已删除的项目：保留为「已删除项目」标签，允许取消
    const orphanSelected = [...selected].filter(key => !validKeys.has(key));
    box.innerHTML = `
      <div class="reg-event-toolbar">
        <label class="reg-group-check"><input id="regAthleteShowAllEvents" type="checkbox" data-action="toggle-all-projects"${showAll ? ' checked' : ''}>
          <span>查看全部项目</span></label>
        <span class="meet-muted" id="regAthleteEventCounter"></span>
      </div>
      ${groups.size ? [...groups.entries()].map(([groupName, list]) => `
        <div class="reg-event-group">
          <div class="reg-event-group-title">${escapeHTML(groupName)}</div>
          <div class="reg-event-grid">
            ${list.map(event => checkboxHTML(event.displayName || event.name, eventKeyOf(event.name),
              event.participation === 'team', event.participation === 'team'
                ? '团队/接力项目仅单位报名，请点「＋ 添加团队」'
                : `${event.type === 'field' ? '田赛' : '径赛'} · ${genderLabel(event.gender)}`)).join('')}
          </div>
        </div>`).join('') : '<p class="meet-muted">当前赛事尚未设置项目，请先在「项目设置」中添加。</p>'}
      ${hiddenRegistered.length ? `
        <div class="reg-event-group reg-event-group-extra">
          <div class="reg-event-group-title">已报名 · 当前性别筛选未显示（可取消勾选）</div>
          <div class="reg-event-grid">${hiddenRegistered.map(event =>
            checkboxHTML(event.displayName || event.name, eventKeyOf(event.name),
              event.participation === 'team', '已报名项目')).join('')}</div>
        </div>` : ''}
      ${orphanSelected.length ? `
        <div class="reg-event-group reg-event-group-extra">
          <div class="reg-event-group-title">已报名 · 已删除项目（取消勾选后保存即移除）</div>
          <div class="reg-event-grid">${orphanSelected.map(key => {
            const name = selectedNames.get(key) || key;
            return `<label class="reg-event-check is-orphan" title="该项目已从项目设置中删除，取消勾选后保存将移除报名">
              <input type="checkbox" name="regAthleteProjects" value="${escapeHTML(name)}"
                data-action="athlete-event-toggle" data-key="${escapeHTML(key)}" data-team="0" checked>
              <span>${escapeHTML(name)}</span>
              <em class="reg-event-badge">已删除项目</em>
            </label>`;
          }).join('')}</div>
        </div>` : ''}
    `;
    const counterEl = document.getElementById('regAthleteEventCounter');
    if (counterEl) {
      const personalCount = [...selected].filter(key => {
        const ev = athleteModal.events.find(item => eventKeyOf(item.name) === key);
        return !ev || ev.participation !== 'team';
      }).length;
      const teamCount = selected.size - personalCount;
      counterEl.textContent = `已选 ${personalCount} 项个人项目 · 每人限报 ${athletePersonalLimit()} 项`
        + (teamCount ? `（另含 ${teamCount} 项团队项目，不占个人名额）` : '');
    }
  }

  function toggleAthleteProject(input) {
    if (!athleteModal || input.dataset.team === '1') { if (input) input.checked = false; return; }
    const name = input.value;
    const key = eventKeyOf(input.dataset?.key || name);
    const selected = athleteModal.selected;
    if (input.checked) {
      const limit = athletePersonalLimit();
      const validKeys = new Set(athleteModal.events.map(e => eventKeyOf(e.name)));
      const existingPersonal = [...selected].filter(item => {
        if (!validKeys.has(item)) return false;  // 已删除项目不占个人名额
        const event = athleteModal.events.find(e => eventKeyOf(e.name) === item);
        return !event || event.participation !== 'team';
      });
      if (existingPersonal.length >= limit) {
        input.checked = false;
        const names = existingPersonal.map(item => athleteModal.selectedNames?.get(item) || item);
        toast(`每人限报 ${limit} 项个人项目（已选：${names.join('、')}），请先取消一项再勾选「${name}」`, 'error');
        return;
      }
      selected.add(key);
      athleteModal.selectedNames.set(key, name);
    } else {
      selected.delete(key);
    }
    renderAthleteEventPicker();
  }

  function openAthleteModal(id = '') {
    const athlete = getAthletes().find(a => a.id === id);
    const groups = getGroups();
    const units = getUnits();
    const events = getEventOptions();
    const existingRegs = id ? getRegistrations().filter(r => r.athleteId === id) : [];
    const selected = new Set();
    const selectedNames = new Map();
    existingRegs.forEach(reg => {
      const name = normalizeRegistrationProject(reg, events).name;
      if (!name) return;
      selected.add(eventKeyOf(name));
      selectedNames.set(eventKeyOf(name), name);
    });
    athleteModal = { editId: id || '', events, showAll: false, selected, selectedNames, existingRegs };
    modalBackdrop(`
      <div class="meet-modal-header"><h2>${athlete ? '编辑运动员' : '添加运动员'}</h2>
        <button class="meet-modal-close" type="button" data-action="close-modal" aria-label="关闭">✕</button></div>
      <form class="meet-modal-body" data-action="athlete-form">
        <input type="hidden" id="regAthleteEditId" value="${escapeHTML(id)}">
        <div class="meet-field-row">
          <label class="meet-field"><span>姓名 <em>*</em></span>
            <input id="regAthleteName" type="text" required maxlength="30" value="${escapeHTML(athlete?.name || '')}"></label>
          <label class="meet-field"><span>性别/参赛类别</span>
            <select id="regAthleteGender" data-action="sync-gender">
              <option value="">未填</option>
              <option value="male"${athlete?.gender === 'male' ? ' selected' : ''}>男</option>
              <option value="female"${athlete?.gender === 'female' ? ' selected' : ''}>女</option>
            </select></label>
        </div>
        <div class="meet-field-row">
          <label class="meet-field"><span>参赛单位</span>
            <select id="regAthleteUnit" data-action="sync-unit">
              <option value="">不指定</option>
              ${units.map(u => `<option value="${escapeHTML(u.id)}"${athleteUnitId(athlete) === u.id ? ' selected' : ''}>${escapeHTML(u.name)}</option>`).join('')}
            </select></label>
          <label class="meet-field"><span>班级</span>
            <input id="regAthleteClass" type="text" maxlength="40" value="${escapeHTML(athlete?.className || '')}" placeholder="如：一年级一班"></label>
        </div>
        <div class="meet-field-row">
          <label class="meet-field"><span>学号</span>
            <input id="regAthleteNo" type="text" maxlength="40" value="${escapeHTML(athlete?.studentNo || '')}"></label>
          <label class="meet-field"><span>号码</span>
            <input id="regAthleteBib" type="text" maxlength="20" value="${escapeHTML(athlete?.bib || athlete?.bibNo || '')}"></label>
        </div>
        <label class="meet-field"><span>组别</span>
          <select id="regAthleteGroup"><option value="">未分组</option>
            ${groups.map(g => `<option value="${escapeHTML(g.id)}"${athleteGroupId(athlete) === g.id ? ' selected' : ''}>${escapeHTML(g.name)}</option>`).join('')}
          </select></label>
        <div class="reg-event-picker">
          <div class="reg-event-picker-title">报名项目 <span class="meet-muted">来自当前赛事「项目设置」，按性别过滤</span></div>
          <div id="regAthleteEventsBox"></div>
        </div>
        <div class="meet-modal-footer">
          <button class="btn btn-secondary" type="button" data-action="close-modal">取消</button>
          <button class="btn btn-primary" type="submit">保存</button>
        </div>
      </form>`);
    renderAthleteEventPicker();
    window.setTimeout(() => document.getElementById('regAthleteName')?.focus(), 30);
  }

  function syncUnitToClass() {
    const unitId = document.getElementById('regAthleteUnit')?.value || '';
    const unit = getUnits().find(u => u.id === unitId);
    const classInput = document.getElementById('regAthleteClass');
    const groupSelect = document.getElementById('regAthleteGroup');
    if (unit && classInput && !classInput.value.trim()) classInput.value = unit.name;
    if (unit?.groupId && groupSelect) groupSelect.value = unit.groupId;
  }

  function submitAthlete(event) {
    event.preventDefault();
    const id = athleteModal?.editId || document.getElementById('regAthleteEditId')?.value || '';
    const name = document.getElementById('regAthleteName').value.trim();
    if (!name) { toast('请填写运动员姓名', 'error'); return; }
    const unitId = document.getElementById('regAthleteUnit').value;
    const unit = getUnits().find(u => u.id === unitId);
    const gender = document.getElementById('regAthleteGender').value || '';
    const record = {
      id: id || makeId('ath'),
      name,
      gender,
      unitId,
      unitName: unit?.name || '',
      className: document.getElementById('regAthleteClass').value.trim() || unit?.name || '',
      studentNo: document.getElementById('regAthleteNo').value.trim(),
      bib: document.getElementById('regAthleteBib').value.trim(),
      groupId: document.getElementById('regAthleteGroup').value || unit?.groupId || '',
    };
    const athletes = getAthletes();
    const nextAthletes = id ? athletes.map(a => a.id === id ? { ...a, ...record } : a) : [...athletes, record];

    // 勾选区是唯一真相源：取消勾选的旧报名（含已删除/性别隐藏项目）一律从报名记录中移除
    const allEvents = athleteModal?.events || getEventOptions();
    const eventByKey = new Map(allEvents.map(ev => [eventKeyOf(ev.name), ev]));
    const existingRegs = athleteModal?.existingRegs || (id ? getRegistrations().filter(r => r.athleteId === id) : []);
    const selected = new Set(athleteModal?.selected || []);
    const selectedNames = athleteModal?.selectedNames || new Map();
    /** 统一字段名与性别值：兼容旧 projectId / projectName / events 数组结构，不丢原记录 id 与扩展字段 */
    const toUnifiedReg = (reg, parsed, key) => {
      const event = parsed?.event || null;
      const name = parsed?.name || selectedNames.get(key) || key;
      const rawGender = event?.gender && event.gender !== 'mixed'
        ? event.gender : (gender || reg?.genderGroup || 'mixed');
      return {
        ...reg,
        eventName: name,
        projectName: name,
        projectId: event?.id || reg?.projectId || '',
        eventType: event?.type || reg?.eventType || '',
        genderGroup: MeetModel.normalizeGenderGroup(rawGender),
        isTeamEvent: parsed?.isTeam ?? (reg?.isTeamEvent === true),
      };
    };
    const keptByKey = new Map();
    existingRegs.forEach(reg => {
      const parsed = normalizeRegistrationProject(reg, allEvents);
      const key = eventKeyOf(parsed.name);
      if (!key || !selected.has(key) || keptByKey.has(key)) return;
      keptByKey.set(key, toUnifiedReg(reg, parsed, key));
    });
    // 新增勾选的有效项目（已删除项目不在项目设置中，不能新增）
    selected.forEach(key => {
      if (keptByKey.has(key)) return;
      const event = eventByKey.get(key);
      if (!event) return;
      keptByKey.set(key, toUnifiedReg({
        id: makeId('reg'),
        athleteId: record.id,
      }, { name: event.name, event, isTeam: event.participation === 'team' }, key));
    });
    const mergedRegs = [...keptByKey.values()];
    // 限报校验：只统计仍存在于项目设置的有效个人项目；接力/集体与已删除项目不占名额
    const limit = athletePersonalLimit();
    const personalNames = [];
    mergedRegs.forEach(reg => {
      const parsed = normalizeRegistrationProject(reg, allEvents);
      if (!parsed.event || parsed.isTeam) return;
      personalNames.push(parsed.name);
    });
    if (personalNames.length > limit) {
      toast(`每人限报 ${limit} 项个人项目（当前 ${personalNames.length} 项：${personalNames.join('、')}），请取消后再保存`, 'error');
      return;
    }
    const ownIds = new Set([record.id]);
    const otherRegs = getRegistrations().filter(r => r.athleteId !== record.id && !ownIds.has(r.athleteId));
    persist({ athletes: nextAthletes, registrations: [...otherRegs, ...mergedRegs] });
    athleteModal = null;
    closeModal(); render();
    toast(id ? '运动员已更新' : `已添加运动员「${name}」`);
  }

  /* ================= 团队 / 接力报名（按单位） ================= */
  let teamModal = null;

  function teamRegistrations() {
    return getRegistrations().filter(r => r.isTeamEvent === true);
  }

  function teamKeyOf(reg) {
    return `${normalizeUnitName(reg?.teamName || reg?.unitName || '')}|${String(reg?.eventName || '').trim().toLowerCase()}`;
  }

  function openTeamModal(editId = '') {
    invalidateCache();
    const units = getUnits();
    const teamEvents = getEventOptions().filter(ev => ev.participation === 'team');
    if (!units.length) { toast('请先添加参赛单位，再添加团队报名', 'error'); return; }
    if (!teamEvents.length) { toast('请先在「项目设置」中添加接力 / 团队项目', 'error'); return; }
    const existing = editId ? teamRegistrations().find(r => String(r.id) === String(editId)) : null;
    if (editId && !existing) { toast('团队报名记录不存在或已被删除', 'error'); return; }
    const editUnitKey = existing ? normalizeUnitName(existing.teamName || existing.unitName || '') : '';
    const unitId = existing ? (units.find(u => normalizeUnitName(u.name) === editUnitKey)?.id || '') : '';
    teamModal = { editId: existing ? String(existing.id) : '', eventName: existing?.eventName || '' };
    modalBackdrop(`
      <div class="meet-modal-header"><h2>${existing ? '编辑团队队员名单' : '添加团队报名'}</h2>
        <button class="meet-modal-close" type="button" data-action="close-modal" aria-label="关闭">✕</button></div>
      <form class="meet-modal-body" data-action="team-form">
        <input type="hidden" id="regTeamEditId" value="${escapeHTML(teamModal.editId)}">
        <label class="meet-field"><span>参赛单位 <em>*</em></span>
          <select id="regTeamUnit" data-action="team-unit-change"${existing ? ' disabled' : ''}>
            <option value="">请选择参赛单位</option>
            ${units.map(u => `<option value="${escapeHTML(u.id)}"${unitId === u.id ? ' selected' : ''}>${escapeHTML(u.name)}</option>`).join('')}
          </select></label>
        <div class="meet-field"><span>团队 / 接力项目${existing ? '' : '（可多选，每单位每项限报 1 队）'}</span>
          <div class="reg-group-checks" id="regTeamEventsBox">
            ${teamEvents.map(ev => {
              const checked = existing ? String(existing.eventName) === ev.name : false;
              return `<label class="reg-event-check is-team"><input type="checkbox" name="regTeamEvents" value="${escapeHTML(ev.name)}"${checked ? ' checked' : ''}${existing ? ' disabled' : ''}>
                <span>${escapeHTML(ev.displayName || ev.name)}</span><em class="reg-event-badge">每队 ${teamSizeOfEvent(ev.name)} 人</em></label>`;
            }).join('')}
          </div></div>
        <div class="meet-field"><span>队员名单（可选）</span>
          <p class="meet-muted" style="margin:0 0 8px;">留空保存为「队员待定」，编排不受影响；赛前向裁判提交参赛运动员名单检录即可。勾选队员须属于该单位且人数等于项目每队人数。</p>
          <div class="reg-group-checks" id="regTeamRosterBox"></div>
        </div>
        <div class="meet-modal-footer">
          <button class="btn btn-secondary" type="button" data-action="close-modal">取消</button>
          <button class="btn btn-primary" type="submit">保存</button>
        </div>
      </form>`);
    const rosterBox = document.getElementById('regTeamRosterBox');
    const savedIds = new Set(Array.isArray(existing?.athleteIds) ? existing.athleteIds.map(String) : []);
    if (rosterBox && unitId) {
      rosterBox.innerHTML = renderTeamRosterOptions(unitId, savedIds);
    } else if (rosterBox) {
      rosterBox.innerHTML = '<span class="meet-muted">请先选择参赛单位，再勾选队员</span>';
    }
  }

  function renderTeamRosterOptions(unitId, savedIds = new Set()) {
    invalidateCache();
    const unit = getUnits().find(u => String(u.id) === String(unitId));
    if (!unit) return '<span class="meet-muted">请先选择参赛单位，再勾选队员</span>';
    const key = normalizeUnitName(unit.name);
    const members = getAthletes().filter(a => normalizeUnitName(a.unitName || a.className) === key);
    if (!members.length) return '<span class="meet-muted">该单位暂无运动员，可留空保存为「队员待定」</span>';
    return members.map(a => `<label class="reg-group-check"><input type="checkbox" name="regTeamRoster" value="${escapeHTML(a.id)}"${savedIds.has(String(a.id)) ? ' checked' : ''}>
      <span>${escapeHTML(a.name)}${a.gender === 'female' ? '（女）' : a.gender === 'male' ? '（男）' : ''}</span></label>`).join('');
  }

  function submitTeam(event) {
    if (!event) return;
    event.preventDefault();
    event.stopPropagation();
    invalidateCache();
    const editId = document.getElementById('regTeamEditId')?.value || '';
    const existing = editId ? teamRegistrations().find(r => String(r.id) === String(editId)) : null;
    if (editId && !existing) { toast('团队报名记录不存在或已被删除', 'error'); return; }
    const unitId = document.getElementById('regTeamUnit')?.value || '';
    const unit = getUnits().find(u => String(u.id) === String(unitId));
    if (!unit) { toast('请选择参赛单位', 'error'); return; }
    const unitKey = normalizeUnitName(unit.name);
    const selectedNames = [...document.querySelectorAll('#regTeamEventsBox input[type="checkbox"]:checked')].map(i => i.value);
    const projectNames = existing ? [existing.eventName] : selectedNames;
    if (!projectNames.length) { toast('请至少勾选一个团队 / 接力项目', 'error'); return; }
    const events = getEventOptions().filter(ev => ev.participation === 'team');
    const regByKey = new Map(teamRegistrations().map(r => [teamKeyOf(r), r]));
    for (const name of projectNames) {
      if (existing) break;
      const key = `${unitKey}|${name.trim().toLowerCase()}`;
      if (regByKey.has(key)) { toast(`「${name}」已报名，可编辑队员`, 'error'); return; }
    }
    const rosterIds = [...document.querySelectorAll('#regTeamRosterBox input[type="checkbox"]:checked')].map(i => String(i.value));
    const roster = rosterIds.map(id => getAthletes().find(a => String(a.id) === id)).filter(Boolean);
    if (roster.length !== rosterIds.length) { toast('队员名单中有无效运动员，请重新选择', 'error'); return; }
    if (roster.some(a => normalizeUnitName(a.unitName || a.className) !== unitKey)) {
      toast('队员必须属于所选参赛单位', 'error'); return;
    }
    const usedByOtherTeam = new Set();
    teamRegistrations().forEach(r => {
      if (existing && String(r.id) === String(existing.id)) return;
      if (r.id && String(r.id) === String(editId)) return;
      (Array.isArray(r.athleteIds) ? r.athleteIds : []).forEach(id => usedByOtherTeam.add(String(id)));
    });
    const dup = roster.find(a => usedByOtherTeam.has(String(a.id)));
    if (dup) { toast(`「${dup.name}」已在其它团队项目名单中，不可重复兼项`, 'error'); return; }
    const sizes = new Set(projectNames.map(name => teamSizeOfEvent(name)));
    if (roster.length && sizes.size > 1) {
      toast('所选团队项目每队人数不同，请一次只保存一个项目', 'error'); return;
    }
    const teamSize = teamSizeOfEvent(projectNames[0]);
    if (roster.length && roster.length !== teamSize) {
      toast(`「${projectNames[0]}」每队需 ${teamSize} 名运动员，当前勾选 ${roster.length} 人`, 'error'); return;
    }
    const replacedKeys = new Set(projectNames.map(name => `${unitKey}|${name.trim().toLowerCase()}`));
    const nextRegs = getRegistrations().filter(r => !(r.isTeamEvent === true && replacedKeys.has(teamKeyOf(r))));
    projectNames.forEach(name => {
      const ev = events.find(item => item.name === name || (item.displayName || item.name) === name);
      nextRegs.push({
        ...(existing && projectNames.length === 1 ? existing : {}),
        id: existing && projectNames.length === 1 ? String(existing.id) : makeId('team'),
        athleteId: '',
        eventName: ev?.name || name,
        projectName: ev?.name || name,
        projectId: String(ev?.id || ''),
        eventType: ev?.type || 'track',
        genderGroup: ev?.gender && MeetModel.normalizeGenderGroup(ev.gender) !== 'mixed'
          ? MeetModel.normalizeGenderGroup(ev.gender) : 'mixed',
        isTeamEvent: true,
        teamName: unit.name,
        unitId: String(unit.id),
        unitName: unit.name,
        athleteIds: roster.map(a => String(a.id)),
        rosterNames: roster.map(a => a.name),
        rosterStatus: roster.length ? 'ready' : 'pending',
      });
    });
    persist({ registrations: nextRegs });
    teamModal = null;
    closeModal(); render();
    toast(roster.length ? `团队报名已保存（${roster.length} 名队员）` : '团队报名已保存（队员待定，赛前交裁判检录）');
  }

  function deleteTeamRegistration(id) {
    const reg = teamRegistrations().find(r => String(r.id) === String(id));
    if (!reg) return;
    if (!window.confirm(`确定删除「${reg.teamName || reg.unitName}」的团队项目「${reg.eventName}」吗？`)) return;
    if (!persist({ registrations: getRegistrations().filter(r => String(r.id) !== String(id)) }, { allowEmpty: true })) return;
    render();
    toast('团队报名已删除');
  }

  function teamRegistrationsHTML() {
    const teams = teamRegistrations();
    if (!teams.length) return '';
    return `<div class="reg-team-panel">
      <div class="reg-team-header"><h3>团队 / 接力报名（按单位）</h3><span class="meet-muted">共 ${teams.length} 队 · 队员名单可赛前补充</span></div>
      <table class="meet-table reg-team-table"><thead><tr>
        <th>参赛单位</th><th>项目</th><th>队员名单</th><th class="reg-col-ops">操作</th>
      </tr></thead><tbody>${teams.map(team => {
        const ids = Array.isArray(team.athleteIds) ? team.athleteIds : [];
        const names = Array.isArray(team.rosterNames) && team.rosterNames.length
          ? team.rosterNames : ids.map(id => getAthletes().find(a => String(a.id) === String(id))?.name).filter(Boolean);
        const rosterText = names.length
          ? `${names.join('、')}（${names.length}/${teamSizeOfEvent(team.eventName)} 人）`
          : '队员待定';
        return `<tr>
          <td><strong>${escapeHTML(team.teamName || team.unitName || '—')}</strong></td>
          <td>${escapeHTML(team.eventName || '—')}</td>
          <td>${escapeHTML(rosterText)}</td>
          <td class="reg-col-ops">
            <button class="meet-icon-btn" type="button" data-action="edit-team" data-id="${escapeHTML(team.id)}" title="编辑队员" aria-label="编辑队员">✏️</button>
            <button class="meet-icon-btn is-danger" type="button" data-action="delete-team" data-id="${escapeHTML(team.id)}" title="删除" aria-label="删除">🗑️</button>
          </td>
        </tr>`;
      }).join('')}</tbody></table>
    </div>`;
  }

  function deleteAthlete(id) {
    const athlete = getAthletes().find(a => a.id === id);
    if (!athlete || !window.confirm(`确定删除运动员「${athlete.name}」及其报名记录吗？`)) return;
    if (!persist({
      athletes: getAthletes().filter(a => a.id !== id),
      registrations: getRegistrations().filter(r => r.athleteId !== id),
    }, { allowEmpty: true })) return;   // 用户显式删除最后一名运动员时允许把 athletes/registrations 写空
    selectedAthleteIds.delete(id);
    render();
    toast('运动员已删除');
  }

  function batchSetGroup() {
    const groupId = document.querySelector('[data-action="batch-group-select"]')?.value || '';
    if (!groupId || !selectedAthleteIds.size) { toast('请先选择目标组别并勾选运动员', 'error'); return; }
    persist({ athletes: getAthletes().map(a => selectedAthleteIds.has(a.id) ? { ...a, groupId } : a) });
    const count = selectedAthleteIds.size;
    selectedAthleteIds.clear();
    render();
    toast(`已将 ${count} 名运动员调整到所选组别`);
  }

  function batchDeleteAthletes() {
    if (!selectedAthleteIds.size) return;
    const count = selectedAthleteIds.size;
    if (!window.confirm(`确定删除选中的 ${count} 名运动员及其报名记录吗？`)) return;
    if (!persist({
      athletes: getAthletes().filter(a => !selectedAthleteIds.has(a.id)),
      registrations: getRegistrations().filter(r => !selectedAthleteIds.has(r.athleteId)),
    }, { allowEmpty: true })) return;
    selectedAthleteIds.clear();
    render();
    toast(`已删除 ${count} 名运动员`);
  }

  function toggleSelectAll(checked) {
    selectedAthleteIds = checked ? new Set(pageRows().rows.map(a => a.id)) : new Set();
    renderTableBody();
  }
  function toggleAthleteSelect(id, checked) {
    if (checked) selectedAthleteIds.add(id); else selectedAthleteIds.delete(id);
    renderTableBody();
  }

  /* ============ 导入：同步绑定 + 同步触发文件选择 + 强一致写入 ============ */
  // 事件委托在脚本加载时（DOMContentLoaded / Store.start 之前）就同步绑定完成；
  // 文件选择框的 .click() 必须在用户点击的同步执行上下文中触发，绝不放到 await 之后。

  function setImportBusy(busy) {
    importing = busy;
    document.querySelectorAll('#registrationManager [data-action="import-roster"],'
      + '#registrationManager [data-action="import-sheet"],'
      + '#registrationManager [data-action="clear-all-registrations"]')
      .forEach(btn => { btn.disabled = busy; });
  }

  /** 同步触发文件选择；任何前置 await 都会让浏览器拦截弹窗导致「点击无反应」 */
  function triggerImportInput(inputId) {
    if (importing) { toast('正在导入中，请勿重复点击', 'error'); return; }
    // 防御旧版本残留的全屏遮罩挡住导入按钮（当前版本只渲染 2px 顶部细进度条）
    document.getElementById('store-loading')?.remove();
    const input = document.getElementById(inputId);
    if (!input) { toast('导入控件尚未就绪，请刷新页面后重试', 'error'); return; }
    input.click();
  }
  function importRoster() { triggerImportInput('rosterImportFile'); }
  function importSheet() { triggerImportInput('registrationSheetFile'); }

  function readFileBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('文件读取失败，请重新选择文件'));
      const isExcel = typeof XLSX !== 'undefined' && /\.(xlsx|xls)$/i.test(file.name);
      if (isExcel) reader.readAsArrayBuffer(file);
      else reader.readAsText(file);
    });
  }

  /** 合并组别/单位等非报名设置：只补充新增项，不因导入丢掉别人刚加的设置 */
  function mergeSettingsList(base, incoming) {
    const out = (Array.isArray(base) ? base : []).map(item => ({ ...item }));
    const keyOf = item => normalizeUnitName(item?.name || '') || String(item?.id || '');
    const known = new Set(out.map(keyOf).filter(Boolean));
    (Array.isArray(incoming) ? incoming : []).forEach(item => {
      const key = keyOf(item);
      if (!key || known.has(key)) return;
      known.add(key);
      out.push({ ...item });
    });
    return out;
  }

  /**
   * 导入统一写当前赛事：写前拉取云端最新，基于最新 meet 合并设置，
   * 走 writeCurrentCritical（带当前 meetId 与递增 rev）并【等待版本仲裁完成】。
   */
  async function persistImportPatch(patch, label) {
    const meet = MeetModel.readCurrent();
    if (!meet) throw new Error('请先创建或选择一场赛事');
    if (typeof Store !== 'undefined' && typeof Store.pullCloudOnly === 'function'
      && Store.cloudState !== 'off') {
      try { await Store.pullCloudOnly([MeetModel.KEY]); }
      catch (error) { console.warn('[报名管理] 导入前拉取云端失败，基于最新本地数据继续：', error); }
    }
    const latest = MeetModel.readCurrent({ meetId: meet.id }) || meet;
    const merged = {
      ...patch,
      groups: patch.groups === undefined ? undefined : mergeSettingsList(latest.groups, patch.groups),
      units: patch.units === undefined ? undefined : mergeSettingsList(latest.units, patch.units),
    };
    Object.keys(merged).forEach(k => { if (merged[k] === undefined) delete merged[k]; });
    const result = await MeetModel.writeCurrentCritical(merged, { meetId: latest.id, label });
    if (!result || result.ok === false) {
      if (result?.localSaved && !result?.adminRequired) {
        return { ...result, offline: true };
      }
      throw new Error(result?.error || '云端版本仲裁未确认，请联网后重试（数据已保留在本机）');
    }
    invalidateCache();
    return result;
  }

  /** 导入全流程：明确中文提示 + 防重复点击 + 解析/写入失败 toast，绝不静默 */
  function withImportGuard(label, task) {
    if (importing) { toast('正在导入中，请勿重复点击', 'error'); return; }
    setImportBusy(true);
    toast(`正在${label}…`, 'info');
    Promise.resolve().then(task)
      .catch(error => {
        console.error(`[报名管理] ${label}失败`, error);
        toast(`${label}失败：${error?.message || error || '未知错误'}`, 'error');
      })
      .finally(() => setImportBusy(false));
  }

  /** 统一执行按单位宽表 / 登记表的解析、校验与强一致写入 */
  async function runSheetImport(rows, buffer, label) {
    toast('正在校验登记表…', 'info');
    const relayRows = readNamedSheetRows(buffer, '接力与集体');
    const beforeUnitNames = new Set(getUnits().map(u => u.name));
    const report = parseUploadedRegistrationSheet(rows, relayRows);
    if (report.errors.length) throw new Error(report.errors.slice(0, 5).join('；'));
    toast('正在写入当前赛事并等待云端版本仲裁…', 'info');
    const saved = await persistImportPatch({
      groups: report.groups,
      units: report.units,
      athletes: report.athletes,
      registrations: report.registrations,
    }, label);
    const newUnits = getUnits().filter(u => !beforeUnitNames.has(u.name));
    render();
    const warnings = Array.isArray(report.warnings) ? report.warnings : [];
    toast(`${label}完成：${report.athletes.length} 名运动员、${report.registrations.length} 条报名、${getGroups().length} 个组别`
      + `${newUnits.length ? `，新增 ${newUnits.length} 个单位` : ''}${saved?.offline ? '（已存本机，联网后自动同步）' : ''}`
      + `${warnings.length ? `；提示：${warnings.slice(0, 2).join('；')}` : ''}`);
    if (report.issues.length || warnings.length) {
      toast(`部分报名因校验被拦截或有提醒（共 ${report.issues.length + warnings.length} 条，详情见控制台）`, 'error');
      console.warn('[报名导入] 校验提醒：', [...warnings, ...report.issues].slice(0, 20));
    }
  }

  /** 导入名单：兼容旧版 CSV/Excel（单位/班级/姓名/性别或参赛类别/学号）；宽表自动分流到登记表解析 */
  function handleRosterFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    withImportGuard('导入报名表', async () => {
      const buffer = await readFileBuffer(file);
      const rows = readSheetRows(file, buffer);
      if (!rows.length) throw new Error('文件为空');
      if (isWideRegistrationSheet(rows)) {
        await runSheetImport(rows, buffer, '导入报名表');
        return;
      }
      toast('正在校验名单…', 'info');
      const header = rows[0].map(h => String(h || '').trim());
      const col = name => {
        const target = normalizeHeaderCell(name);
        return header.findIndex(h => normalizeHeaderCell(h).includes(target));
      };
      const idx = {
        unit: col('单位'), className: col('班级'), name: col('姓名'),
        gender: col('性别'), category: col('参赛类别'), studentNo: col('学号'), bib: col('号码'),
      };
      if (idx.name < 0) {
        throw new Error(`未找到姓名列，请检查Excel第${(rows.headerRow ?? 0) + 1}行是否为表头（需含「姓名」列）`);
      }
      const beforeUnitNames = new Set(getUnits().map(u => u.name));
      const groups = getGroups();
      const units = getUnits().map(u => ({ ...u }));
      const prefilledUnit = rows.prefilledUnit || '';
      const additions = [];
      rows.slice(1).forEach(row => {
        const name = String(row[idx.name] ?? '').trim();
        if (!name || /^(填写说明|说明|注意)/.test(name)) return;
        const unitName = (idx.unit >= 0 ? String(row[idx.unit] ?? '').trim() : '')
          || (idx.className >= 0 ? String(row[idx.className] ?? '').trim() : '') || prefilledUnit;
        const className = parseClassCode((idx.className >= 0 ? String(row[idx.className] ?? '').trim() : '') || unitName);
        const genderRaw = (idx.gender >= 0 ? row[idx.gender] : '') || (idx.category >= 0 ? row[idx.category] : '');
        const gender = ['1', '男', 'male', 'm'].includes(String(genderRaw ?? '').trim().toLowerCase()) ? 'male'
          : ['2', '女', 'female', 'f'].includes(String(genderRaw ?? '').trim().toLowerCase()) ? 'female' : 'mixed';
        const unitKey = normalizeUnitName(unitName || className);
        let unit = unitKey ? units.find(u => normalizeUnitName(u.name) === unitKey) : null;
        if (unitKey && !unit) {
          unit = { id: makeId('unit'), name: unitName || className, shortName: unitName || className, groupId: inferGroupId(unitName || className, groups), groupIds: [] };
          units.push(unit);
        }
        const unitLabel = unit?.name || '';
        additions.push({
          id: makeId('ath'), name, gender,
          unitId: unit?.id || '', unitName: unitLabel, unit: unitLabel, teamName: unitLabel,
          className: className || unitLabel, class: className || unitLabel,
          studentNo: idx.studentNo >= 0 ? String(row[idx.studentNo] ?? '').trim() : '',
          bib: idx.bib >= 0 ? String(row[idx.bib] ?? '').trim() : '',
          groupId: unit?.groupId || inferGroupId(unitName || className, groups) || (groups[0]?.id || ''),
        });
      });
      if (!additions.length) throw new Error('没有解析到运动员');
      toast('正在写入当前赛事并等待云端版本仲裁…', 'info');
      const saved = await persistImportPatch({ units, athletes: [...getAthletes(), ...additions] }, '导入名单');
      const newUnits = getUnits().filter(u => !beforeUnitNames.has(u.name));
      render();
      toast(`已导入 ${additions.length} 名运动员、当前共 ${getAthletes().length} 人、${getGroups().length} 个组别${newUnits.length ? `，新增 ${newUnits.length} 个单位` : ''}${saved?.offline ? '（已存本机，联网后自动同步）' : ''}`);
    });
  }

  /** 导出登记表：按左侧当前选择（全部 / 某组别 / 某单位）生成每单位一份报名表 */
  function exportSheet() {
    const meet = getMeet();
    const events = MeetModel.deriveEventsFromLegacy(meet || {});
    if (!events.length) { window.alert('请先在项目设置中添加比赛项目'); return { ok: false, reason: 'no-events' }; }
    const groups = getGroups();
    const units = getUnits();
    if (!groups.length && !units.length) { window.alert('请先添加组别或单位，再导出登记表'); return { ok: false, reason: 'no-units' }; }

    let targets;
    if (!selectedGroup) targets = units;
    else if (selectedGroup.startsWith('group:')) {
      const gid = selectedGroup.slice(6);
      targets = units.filter(u => u.groupId === gid);
    } else if (selectedGroup.startsWith('unit:')) {
      const uid = selectedGroup.slice(5);
      targets = units.filter(u => u.id === uid);
    } else targets = units;
    if (!targets.length) { window.alert('当前选择下没有单位，请先添加单位'); return { ok: false, reason: 'no-targets' }; }

    if (typeof downloadUnitRegistrationSheets !== 'function') {
      const message = '报名表模板脚本（js/registration-template.js）未加载，请强制刷新页面后再试';
      window.alert(message);
      return { ok: false, reason: message };
    }
    const result = downloadUnitRegistrationSheets({ meet, units: targets, events });
    if (result?.ok) toast(`已导出 ${targets.length} 份报名表（${result.fileName}）`);
    return result;
  }

  // 兼容旧调用名
  function openExportSheetModal() { return exportSheet(); }

  /** 读取 CSV / Excel 为二维数组：自动检测表头起始行，并保留表头前元信息（参赛单位/赛事名） */
  function readSheetRows(file, buffer) {
    let rows;
    let headerRow = 0;
    let full = [];
    if (typeof XLSX !== 'undefined' && buffer instanceof ArrayBuffer) {
      const wb = XLSX.read(new Uint8Array(buffer), { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      // 先按原始行号扫描定位表头（blankrows 保持默认，确保行号与 sheet 一致），
      // 再把起始行索引传给 sheet_to_json 的 range，从该行读取表头和数据。
      full = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      const detected = detectDataStartRow(full, '姓名');
      headerRow = detected.index;
      rows = detected.index >= 0
        ? XLSX.utils.sheet_to_json(sheet, { header: 1, range: detected.index, blankrows: false, defval: '' })
        : [];
    } else {
      full = String(buffer).replace(/^\ufeff/, '').split(/\r?\n/)
        .map(line => line.split(','));
      const detected = detectDataStartRow(full, '姓名');
      headerRow = detected.index;
      rows = detected.index >= 0
        ? full.slice(detected.index).filter(row => row.some(cell => String(cell ?? '').trim() !== ''))
        : [];
    }
    const preamble = headerRow > 0 ? full.slice(0, headerRow) : [];
    const meta = extractSheetPreamble(preamble);
    rows.headerRow = headerRow >= 0 ? headerRow : 0;
    rows.headerFound = headerRow >= 0;
    rows.preamble = preamble;
    rows.prefilledUnit = meta.prefilledUnit;
    rows.meetTitle = meta.meetTitle;
    rows.fullRows = full;
    return rows;
  }

  /** 读取具名 Sheet（如「接力与集体」）：同样自动定位表头起始行与表头前元信息 */
  function readNamedSheetRows(buffer, name) {
    if (typeof XLSX === 'undefined' || !(buffer instanceof ArrayBuffer)) return [];
    const wb = XLSX.read(new Uint8Array(buffer), { type: 'array' });
    const sheet = wb.Sheets[name];
    if (!sheet) return [];
    const full = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    /* 新模板第 3 行只有「项目」、后续列留空，整行非空占比不足 70%，
       不能走 detectDataStartRow 的密度判定：直接认「项目」表头行。 */
    let headerIndex = full.findIndex(row => Array.isArray(row)
      && row.some(cell => normalizeHeaderCell(cell) === '项目'));
    if (headerIndex < 0) headerIndex = detectDataStartRow(full, '项目').index;
    if (headerIndex < 0) return [];
    const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, range: headerIndex, blankrows: false, defval: '' });
    const preamble = headerIndex > 0 ? full.slice(0, headerIndex) : [];
    const meta = extractSheetPreamble(preamble);
    rows.headerRow = headerIndex;
    rows.preamble = preamble;
    rows.prefilledUnit = meta.prefilledUnit;
    rows.meetTitle = meta.meetTitle;
    return rows;
  }

  /** 读取导入的登记表（个人项目 Sheet + 接力与集体 Sheet，兼容旧版扁平模板） */
  function handleSheetFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    withImportGuard('导入登记表', async () => {
      const buffer = await readFileBuffer(file);
      const rows = readSheetRows(file, buffer);
      if (!rows.length) throw new Error('文件为空');
      await runSheetImport(rows, buffer, '导入登记表');
    });
  }

  /** 把旧版扁平模板解析结果转换为当前宽表行，复用统一校验与写入链路 */
  function synthesizeWideRowsFromFlat(flat) {
    const eventNames = [...new Set((flat.athletes || []).flatMap(a => [...(a.events || [])]))];
    const header = ['单位', '班级', '姓名', '性别', '学号', ...eventNames];
    const rows = [header];
    (flat.athletes || []).forEach(athlete => {
      const marks = eventNames.map(name => (athlete.events || []).has(name) ? '1' : '');
      rows.push([
        athlete.className || '', athlete.className || '', athlete.name,
        athlete.gender === 'female' ? '女' : athlete.gender === 'male' ? '男' : '未填',
        '', ...marks,
      ]);
    });
    return rows;
  }

  /** 上传文件解析统一入口：优先按单位宽表，兼容旧版扁平模板 */
  function parseUploadedRegistrationSheet(rows, relayRows = []) {
    const preamble = rows.preamble || [];
    const fullForFlat = [...preamble, ...(Array.isArray(rows) ? rows : [])];
    if (typeof isFlatRegistrationTemplate === 'function' && isFlatRegistrationTemplate(fullForFlat)) {
      const flatEvents = getEventOptions().map(ev => ({ ...ev, relay: ev.participation === 'team' }));
      const flat = parseFlatRegistrationRows(fullForFlat, { customEvents: flatEvents });
      if (flat.errors.length) {
        return { athletes: [], registrations: [], units: [], groups: [], errors: flat.errors, issues: [], warnings: [] };
      }
      const report = parseRegistrationSheet(synthesizeWideRowsFromFlat(flat), {
        relayRows, headerRow: 0, preamble,
        prefilledUnit: rows.prefilledUnit, meetTitle: rows.meetTitle,
        relayPrefilledUnit: relayRows?.prefilledUnit,
      });
      report.warnings = [...(flat.issues || []).map(item => typeof item === 'string' ? item : item.text), ...(report.warnings || [])];
      return report;
    }
    return parseRegistrationSheet(rows, {
      relayRows, headerRow: rows.headerRow, preamble,
      prefilledUnit: rows.prefilledUnit, meetTitle: rows.meetTitle,
      relayPrefilledUnit: relayRows?.prefilledUnit,
    });
  }

  /** 班级编号解析：6 位编号 202601 → 一年级1班；非编号原样返回 */
  function parseClassCode(cell) {
    const text = String(cell ?? '').trim();
    if (!/^\d{6}$/.test(text)) return text;
    const enrollYear = Number(text.slice(0, 4));
    const classNo = Number(text.slice(4, 6));
    if (classNo < 1) return text;
    const month = new Date().getMonth() + 1;
    const academicStart = month >= 9 ? new Date().getFullYear() : new Date().getFullYear() - 1;
    const grade = academicStart - enrollYear + 1;
    if (grade < 1 || grade > 6) return text;
    return `${'一二三四五六'[grade - 1]}年级${classNo}班`;
  }

  function unitNameOf(athlete) {
    const units = getUnits();
    const unit = units.find(u => u.id === athleteUnitId(athlete));
    return String(athlete.unitName || unit?.name || athlete.className || '').trim();
  }

  /**
   * 解析登记表（纯逻辑，便于测试）：返回 { athletes, registrations, units, groups, errors, issues, warnings }
   * 与「按单位宽表」导出模板严格对应：
   *   第1行赛事名称/限报规则、第2行「参赛单位：xxx」、第3行表头（姓名/参赛类别/学号/项目列…）、数据行填 1/√
   * 兼容第1行即表头的旧 CSV、6 位班级编号、1/2 性别、接力与集体 Sheet。
   */
  function parseRegistrationSheet(rows, options = {}) {
    const errors = [];
    const issues = [];
    const warnings = [];
    const grid = Array.isArray(rows) ? rows : [];
    const headerIndex = grid.findIndex(row => Array.isArray(row)
      && row.some(cell => normalizeHeaderCell(cell).includes('姓名')));
    const preambleRows = Array.isArray(options.preamble) && options.preamble.length
      ? options.preamble : grid.slice(0, Math.max(headerIndex, 0));
    const preamble = extractSheetPreamble(preambleRows);
    const prefilledUnit = String(options.prefilledUnit || preamble.prefilledUnit || '').trim();
    const meetTitle = String(options.meetTitle || preamble.meetTitle || '').trim();
    /* ⛔ 已删除单位不得因导入旧模板而自动复活：命中墓碑直接跳过并明确提示 */
    const deletedUnitNames = new Set((getMeet()?.deletedUnitNames || []).map(name => normalizeUnitName(name)).filter(Boolean));
    if (prefilledUnit && deletedUnitNames.has(normalizeUnitName(prefilledUnit))) {
      warnings.push(`参赛单位「${prefilledUnit}」已被删除，本次导入已跳过且未自动恢复，请先重新添加该单位`);
      return { athletes: [], registrations: [], units: [], groups: [], errors, issues, warnings };
    }
    if (headerIndex < 0) {
      const line = Number(options.headerRow) >= 0 ? Number(options.headerRow) + 1 : 1;
      return {
        athletes: [], registrations: [], units: [], groups: [],
        errors: [`未找到姓名列，请检查Excel第${line}行是否为表头（需含「姓名」列）`], issues, warnings,
      };
    }
    const header = grid[headerIndex].map(cell => String(cell ?? '').trim());
    const normalizedHeader = header.map(normalizeHeaderCell);
    const col = keyword => {
      const target = normalizeHeaderCell(keyword);
      return normalizedHeader.findIndex(cell => cell === target || cell.includes(target));
    };
    const idx = {
      unit: col('单位'), className: col('班级'), name: col('姓名'),
      gender: col('性别'), category: col('参赛类别'), studentNo: col('学号'), bib: col('号码'),
    };
    if (idx.name < 0) errors.push('缺少「姓名」列');
    const dataRows = grid.slice(headerIndex + 1);
    if (errors.length || !dataRows.length) {
      if (!dataRows.length) errors.push('登记表至少需表头与一行数据');
      return { athletes: [], registrations: [], units: [], groups: [], errors, issues, warnings };
    }

    // 赛事名称弱校验：只提示不阻断
    const currentMeetName = String(getMeet()?.name || '').trim();
    if (meetTitle && currentMeetName && /运动会|校运会/.test(meetTitle)) {
      const a = normalizeEventColumnName(meetTitle);
      const b = normalizeEventColumnName(currentMeetName);
      if (a !== b && !a.includes(b) && !b.includes(a)) {
        warnings.push(`模板标题「${meetTitle.slice(0, 40)}」与当前赛事「${currentMeetName}」不一致，请核对`);
      }
    }

    const baseCols = new Set([idx.unit, idx.className, idx.name, idx.gender, idx.category, idx.studentNo, idx.bib].filter(i => i >= 0));
    const eventCols = header.map((name, i) => ({ name, i })).filter(item => item.name && !baseCols.has(item.i));
    const events = (MeetModel.deriveEventsFromLegacy(getMeet() || {}) || []).map(ev => ({ ...ev }));
    /** 按性别匹配项目设置：兼容「男子50米/女子50米」分项与「50米」直配，去空格/全角半角 */
    const findEvent = (name, gender) => {
      const key = normalizeEventColumnName(name);
      const baseKey = stripGenderEventPrefix(name);
      const pick = list => {
        const g = gender === 'male' || gender === 'female' ? gender : '';
        return (g && list.find(e => MeetModel.normalizeGenderGroup(e.gender) === g))
          || list.find(e => MeetModel.normalizeGenderGroup(e.gender) === 'mixed')
          || (list.length === 1 ? list[0] : null);
      };
      const exact = events.filter(e => normalizeEventColumnName(e.name) === key
        || normalizeEventColumnName(e.displayName) === key);
      if (exact.length) return pick(exact) || exact[0];
      const stripped = events.filter(e => {
        const n = normalizeEventColumnName(e.name);
        const d = normalizeEventColumnName(e.displayName);
        return n === baseKey || stripGenderEventPrefix(n) === baseKey
          || d === baseKey || stripGenderEventPrefix(d) === baseKey;
      });
      return stripped.length ? pick(stripped) : null;
    };

    const units = getUnits().map(u => ({ ...u }));
    const groups = getGroups().map(g => ({ ...g }));
    const athletes = getAthletes().map(a => ({ ...a }));
    const registrations = (getMeet()?.registrations || []).map(r => ({ ...r }));
    let groupForNew = groups[0]?.id || '';

    function ensureUnit(name) {
      const clean = String(name || '').trim();
      if (!clean) return null;
      const key = normalizeUnitName(clean);
      let unit = units.find(u => normalizeUnitName(u.name) === key);
      if (!unit) {
        const gid = inferGroupId(clean, groups) || groupForNew;
        unit = { id: makeId('unit'), name: clean, shortName: clean, groupId: gid, groupIds: gid ? [gid] : [] };
        units.push(unit);
        if (!gid) warnings.push(`单位「${clean}」未匹配到组别，已保留单位原名，可在组别/单位树中手动归入组别`);
      }
      return unit;
    }
    function parseGenderCell(value) {
      const text = String(value ?? '').trim().toLowerCase();
      if (!text || ['未填', '未填写', '不限', '混合', '男女', 'mixed', 'both', '-', '—', '/'].includes(text)) return 'mixed';
      if (['1', '男', '男生', '男子', 'male', 'm'].includes(text) || /^男/.test(text)) return 'male';
      if (['2', '女', '女生', '女子', 'female', 'f'].includes(text) || /^女/.test(text)) return 'female';
      return 'mixed';
    }
    const isMarked = isMarkedValue;
    const unknownEvents = new Set();

    // ① 先逐行建立运动员（按 单位+班级+姓名 去重），写入单位/班级/性别/学号/号码
    dataRows.forEach((row, offset) => {
      const line = offset + headerIndex + 2;
      const name = String(row[idx.name] ?? '').trim();
      if (!name || /^(填写说明|说明|注意|限报规则)/.test(name)) return;
      const unitRaw = idx.unit >= 0 ? String(row[idx.unit] ?? '').trim() : '';
      const classNameRaw = idx.className >= 0 ? String(row[idx.className] ?? '').trim() : '';
      const className = parseClassCode(classNameRaw || unitRaw || prefilledUnit);
      const unit = ensureUnit(unitRaw || className || prefilledUnit);
      const genderRaw = (idx.gender >= 0 ? row[idx.gender] : '') || (idx.category >= 0 ? row[idx.category] : '');
      const gender = parseGenderCell(genderRaw);
      const studentNo = idx.studentNo >= 0 ? String(row[idx.studentNo] ?? '').trim() : '';
      const bib = idx.bib >= 0 ? String(row[idx.bib] ?? '').trim() : '';
      const unitName = unit?.name || prefilledUnit || '';
      const classKey = normalizeUnitName(className);
      const existing = athletes.find(a => a.name === name
        && (!classKey || !normalizeUnitName(a.className) || normalizeUnitName(a.className) === classKey
          || normalizeUnitName(a.unitName) === classKey));
      if (existing) {
        if (unit) {
          existing.unitId = unit.id;
          existing.unitName = unit.name;
          existing.unit = unit.name;
          existing.teamName = unit.name;
          if (!existing.className) existing.className = className || unit.name;
          existing.class = existing.className;
          if (unit.groupId) existing.groupId = unit.groupId;
        }
        if (gender !== 'mixed' && (!existing.gender || existing.gender === 'mixed')) existing.gender = gender;
        if (studentNo && !existing.studentNo) existing.studentNo = studentNo;
        if (bib && !existing.bib) existing.bib = bib;
        return;
      }
      athletes.push({
        id: makeId('ath'), name, gender,
        unitId: unit?.id || '', unitName, unit: unitName, teamName: unitName,
        className: className || unitName, class: className || unitName,
        studentNo, bib,
        groupId: unit?.groupId || groupForNew,
      });
    });
    if (prefilledUnit && !units.some(u => normalizeUnitName(u.name) === normalizeUnitName(prefilledUnit))) {
      warnings.push(`未能从「参赛单位：${prefilledUnit}」建立单位，请检查表格第 2 行`);
    }

    const rules = getMeet()?.rules || MeetModel.defaultRules();
    const rulesMaxPerson = Number(rules.maxEventsPerPerson) || 2;
    const rulesMaxUnit = Number(rules.maxPerUnitPerEvent) || 3;
    const rulesMaxTeam = Number(rules.maxTeamsPerEvent) || 1;
    const perStudentIndividual = new Map();
    const perUnitEvent = new Map();
    const relayUnitsByEvent = new Map();

    function addRegistration(athlete, eventName, isTeam, matchedEvent = null, teamLabel = '') {
      const event = matchedEvent || findEvent(eventName, athlete.gender);
      if (!event) {
        if (!unknownEvents.has(eventName)) {
          unknownEvents.add(eventName);
          warnings.push(`项目列「${eventName}」在当前赛事项目设置中不存在，已跳过（请先到项目设置添加）`);
        }
        return;
      }
      const team = isTeam || event.participation === 'team';
      const finalName = event.name || eventName;
      if (!team && event.gender && MeetModel.normalizeGenderGroup(event.gender) !== 'mixed'
        && athlete.gender !== 'mixed' && MeetModel.normalizeGenderGroup(event.gender) !== athlete.gender) {
        issues.push(`「${athlete.name}」性别为${athlete.gender === 'female' ? '女' : '男'}，不能报名「${finalName}」`);
        return;
      }
      const key = `${athlete.id}|${finalName.toLowerCase()}`;
      if (registrations.some(r => `${r.athleteId}|${String(r.eventName).toLowerCase()}` === key)) {
        issues.push(`「${athlete.name}」重复报名「${finalName}」`);
        return;
      }
      if (!team) {
        const count = perStudentIndividual.get(athlete.id) || 0;
        if (count >= rulesMaxPerson) {
          issues.push(`「${athlete.name}」个人项目超过限报 ${rulesMaxPerson} 项，已忽略「${finalName}」`);
          return;
        }
        perStudentIndividual.set(athlete.id, count + 1);
        const unitLabel = normalizeUnitName(athlete.unitName || athlete.className);
        if (unitLabel) {
          const unitKey = `${unitLabel}|${finalName.toLowerCase()}`;
          const unitCount = perUnitEvent.get(unitKey) || 0;
          if (unitCount >= rulesMaxUnit) {
            issues.push(`「${athlete.unitName || athlete.className}」的「${finalName}」超过每单位限报 ${rulesMaxUnit} 人，已忽略`);
            return;
          }
          perUnitEvent.set(unitKey, unitCount + 1);
        }
      }
      registrations.push({
        id: makeId('reg'), athleteId: athlete.id,
        eventName: finalName, projectName: finalName, projectId: String(event.id || ''),
        eventType: event.type || 'field',
        genderGroup: athlete.gender !== 'mixed' ? athlete.gender
          : (event.gender && MeetModel.normalizeGenderGroup(event.gender) !== 'mixed'
            ? MeetModel.normalizeGenderGroup(event.gender) : 'mixed'),
        isTeamEvent: team,
        unitId: String(athlete.unitId || ''),
        unitName: athlete.unitName || athlete.className || '',
        ...(teamLabel ? { teamName: teamLabel } : {}),
      });
    }

    const relayTeamSize = teamSizeOfEvent;

    /** 识别「张三、李四、王五、赵六」这类队员名单；1/√/是 或单位名返回空数组（队员待定） */
    function parseRosterCell(cell) {
      const text = String(cell || '').trim();
      if (!text || isMarkedValue(text)) return [];
      const tokens = text.split(/[、,，;；\s/]+/).map(name => name.trim()).filter(Boolean);
      if (tokens.length < 2) return [];
      const unitKey = normalizeUnitName(prefilledUnit || '');
      const unitAthletes = athletes.filter(a => !unitKey
        || normalizeUnitName(a.unitName || a.className) === unitKey);
      const hits = tokens.filter(name => unitAthletes.some(a => a.name === name));
      // 至少 2 个姓名命中本单位运动员才视为队员名单；返回全部姓名，交由 addTeamRegistration 逐个校验归属
      return hits.length >= 2 ? tokens : [];
    }

    /**
     * 团队项目【按单位报名】：每单位每项只生成 1 条团队报名，绝不展开成个人报名。
     * · 填 1 / √ / 是 或单位名 → 队员待定（赛前交裁判检录）；
     * · 填 4 个姓名 → 绑定这 4 名队员并校验归属、人数与兼项；
     * · 已删除单位在入口已拦截，绝不复活。
     */
    function addTeamRegistration(unitLabel, eventName, rosterInput, origin) {
      const unitName = String(unitLabel || prefilledUnit || '').trim();
      const unitKey = normalizeUnitName(unitName);
      if (!unitKey || /^[1-9]\s*队$|队\s*[1-9]$/.test(unitName)) return;
      if (deletedUnitNames.has(unitKey)) {
        issues.push(`${origin}「${unitName}」已被删除，团队报名已跳过且未自动恢复`);
        return;
      }
      if (!units.some(u => normalizeUnitName(u.name) === unitKey)
        && normalizeUnitName(prefilledUnit || '') !== unitKey) {
        issues.push(`${origin}「${unitName}」未找到对应单位，团队报名已跳过`);
        return;
      }
      const event = findEvent(eventName, '');
      if (!event) {
        if (!unknownEvents.has(eventName)) {
          unknownEvents.add(eventName);
          warnings.push(`接力项目「${eventName}」在当前赛事项目设置中不存在，已跳过`);
        }
        return;
      }
      const finalName = event.name || eventName;
      const teamSize = relayTeamSize(finalName);
      const exists = registrations.some(r => r.isTeamEvent === true
        && String(r.eventName).trim().toLowerCase() === finalName.toLowerCase()
        && normalizeUnitName(r.teamName || r.unitName || '') === unitKey);
      if (exists) {
        issues.push(`${origin}「${unitName}」的「${finalName}」已报名，每单位每项只保留 1 队，可编辑队员`);
        return;
      }
      const tokens = Array.isArray(rosterInput) ? rosterInput
        : String(rosterInput || '').split(/[、,，;；\s/]+/).map(name => name.trim()).filter(Boolean);
      const unitAthletes = athletes.filter(a => normalizeUnitName(a.unitName || a.className) === unitKey);
      const roster = [];
      const seen = new Set();
      tokens.forEach(name => {
        const found = unitAthletes.find(a => a.name === name && !seen.has(a.id));
        if (!found) {
          issues.push(`${origin}队员「${name}」不属于单位「${unitName}」或不在本单位运动员名单中`);
          return;
        }
        if (registrations.some(r => r.isTeamEvent === true && Array.isArray(r.athleteIds)
          && r.athleteIds.includes(String(found.id)))) {
          issues.push(`${origin}「${found.name}」已在其它团队项目名单中，已忽略重复兼项`);
          return;
        }
        seen.add(String(found.id));
        roster.push(found);
      });
      if (roster.length > teamSize) {
        issues.push(`${origin}「${unitName}」的「${finalName}」每队限 ${teamSize} 人，已按前 ${teamSize} 人记录`);
        roster.length = teamSize;
      }
      if (tokens.length && roster.length < teamSize) {
        issues.push(`${origin}「${unitName}」的「${finalName}」需 ${teamSize} 名队员，当前仅匹配 ${roster.length} 名`);
      }
      const unit = units.find(u => normalizeUnitName(u.name) === unitKey);
      registrations.push({
        id: makeId('team'),
        athleteId: '',
        eventName: finalName, projectName: finalName, projectId: String(event.id || ''),
        eventType: event.type || 'track',
        genderGroup: event.gender && MeetModel.normalizeGenderGroup(event.gender) !== 'mixed'
          ? MeetModel.normalizeGenderGroup(event.gender) : 'mixed',
        isTeamEvent: true,
        teamName: unitName,
        unitId: String(unit?.id || ''),
        unitName,
        athleteIds: roster.map(a => String(a.id)),
        rosterNames: roster.map(a => a.name),
        rosterStatus: roster.length === teamSize ? 'ready' : (roster.length ? 'partial' : 'pending'),
      });
    }

    // ② 项目列识别：个人项目填 1/√/是/Y/对号；团队项目列填 1/√/是（队员待定）或 4 个运动员姓名
    eventCols.forEach(({ name: eventName, i }) => {
      const firstDataRow = dataRows.find(row => String(row[idx.name] ?? '').trim()) || [];
      const probe = findAthleteByRow(firstDataRow, idx, athletes);
      const meta = findEvent(eventName, probe?.gender);
      if (meta?.participation === 'team' || /接力|团体|集体/i.test(eventName)) {
        const markedCells = [];
        const rosterCells = [];
        dataRows.forEach(row => {
          const value = String(row[i] ?? '').trim();
          if (!value) return;
          const names = parseRosterCell(value);
          if (names.length) rosterCells.push(names);
          else if (!isMarkedValue(value)) markedCells.push(value);
          else markedCells.push(''); // 1 / √ / 是 → 该单位报 1 队，队员待定
        });
        rosterCells.forEach(names => addTeamRegistration(prefilledUnit, eventName, names, ''));
        if (markedCells.length && (!rosterCells.length || markedCells.some(cell => cell === ''))) {
          const unitLabel = markedCells.find(cell => cell) || prefilledUnit || '';
          addTeamRegistration(unitLabel, eventName, [], '');
        }
        return;
      }
      dataRows.forEach(row => {
        const cell = String(row[i] ?? '').trim();
        if (!cell || !isMarked(cell)) return;
        const athlete = findAthleteByRow(row, idx, athletes);
        // 男女分项项目必须按【当前行】性别匹配，不能拿首行性别套整列
        if (athlete) addRegistration(athlete, eventName, false, findEvent(eventName, athlete.gender));
        else warnings.push(`项目「${eventName}」填了 ${cell}，但该行姓名缺失或未匹配到运动员`);
      });
    });

    // ③ 「接力与集体」Sheet：第 3 行仅「项目」+ 空白列，自动按每行 1 队解析
    if (Array.isArray(options.relayRows) && options.relayRows.length > 1) {
      const relayHeaderIndex = options.relayRows.findIndex(row => Array.isArray(row)
        && row.some(cell => normalizeHeaderCell(cell) === '项目'));
      if (relayHeaderIndex >= 0) {
        const relayHeader = options.relayRows[relayHeaderIndex].map(cell => String(cell ?? '').trim());
        const eventIdx = relayHeader.findIndex(h => normalizeHeaderCell(h) === '项目');
        const relayUnit = prefilledUnit || String(options.relayRows.prefilledUnit || '').trim();
        const relayUnitKey = normalizeUnitName(relayUnit);
        options.relayRows.slice(relayHeaderIndex + 1).forEach(row => {
          const eventName = String(row[eventIdx] ?? '').trim();
          if (!eventName || /^(填写说明|说明|注意)/.test(eventName)) return;
          const cells = row.map((cell, i) => i === eventIdx ? '' : String(cell ?? '').trim()).filter(Boolean);
          if (!cells.length) return;
          /* 一行一队：1/√/是 或单位名 → 队员待定；4 个姓名（单格或多格）→ 绑定队员 */
          const names = cells.flatMap(cell => {
            const parsed = parseRosterCell(cell);
            if (parsed.length) return parsed;
            const token = cell.trim();
            if (relayUnitKey && athletes.some(a => a.name === token
              && normalizeUnitName(a.unitName || a.className) === relayUnitKey)) return [token];
            return [];
          });
          if (names.length >= 2) {
            addTeamRegistration(relayUnit, eventName, names, '接力与集体：');
          } else {
            const mark = cells.some(cell => isMarkedValue(cell));
            const unitCell = cells.find(cell => !isMarkedValue(cell)) || '';
            addTeamRegistration(mark ? relayUnit : unitCell, eventName, [], '接力与集体：');
          }
        });
      } else {
        warnings.push('「接力与集体」Sheet 未找到「项目」表头，团队项目未导入');
      }
    }

    return { athletes, registrations, units, groups, errors, issues, warnings };
  }

  function findAthleteByRow(row, idx, athletes) {
    const name = String(row[idx.name] ?? '').trim();
    const className = parseClassCode(idx.className >= 0 ? row[idx.className] : '');
    const unitName = idx.unit >= 0 ? String(row[idx.unit] ?? '').trim() : '';
    const classKey = normalizeUnitName(className);
    const unitKey = normalizeUnitName(unitName);
    return athletes.find(a => a.name === name
      && (!classKey || !normalizeUnitName(a.className) || normalizeUnitName(a.className) === classKey
        || normalizeUnitName(a.unitName) === classKey
        || (!unitKey || normalizeUnitName(a.unitName) === unitKey)));
  }

  /* ================= 事件委托：绑定一次，重绘不丢 ================= */

  function bindDelegatedEvents() {
    if (delegated) return;
    const root = document.getElementById('app') || document.body;
    if (!root) return;
    delegated = true;

    document.addEventListener('click', event => {
      if (treeMenu && !event.target.closest('.reg-tree-menu') && !event.target.closest('[data-action="tree-more"]')) {
        closeTreeMenu();
      }
    }, true);
    document.addEventListener('scroll', () => { if (treeMenu) closeTreeMenu(); }, true);
    window.addEventListener('resize', () => { if (treeMenu) closeTreeMenu(); });

    root.addEventListener('click', event => {
      const el = event.target.closest('[data-action]');
      if (!el) return;
      // 表单（添加组别 / 单位 / 运动员）由 submit 事件单独处理，click 阶段绝不串到清空报名
      if (el.tagName === 'FORM') return;
      switch (el.getAttribute('data-action')) {
        case 'select': closeTreeMenu(); select(el.getAttribute('data-value') || ''); break;
        case 'tree-more': openTreeMenu(el); break;
        case 'tree-edit': {
          const kind = el.getAttribute('data-kind'), id = el.getAttribute('data-id');
          closeTreeMenu();
          if (kind === 'group') openGroupModal(id); else openUnitModal(id);
          break;
        }
        case 'tree-delete': {
          const kind = el.getAttribute('data-kind'), id = el.getAttribute('data-id');
          closeTreeMenu();
          if (kind === 'group') deleteGroup(id); else deleteUnit(id);
          break;
        }
        case 'add-group': openGroupModal(); break;
        case 'add-unit': openUnitModal(); break;
        case 'add-athlete': openAthleteModal(); break;
        case 'edit-athlete': openAthleteModal(el.getAttribute('data-id')); break;
        case 'delete-athlete': deleteAthlete(el.getAttribute('data-id')); break;
        case 'add-team': openTeamModal(); break;
        case 'edit-team': openTeamModal(el.getAttribute('data-id')); break;
        case 'delete-team': deleteTeamRegistration(el.getAttribute('data-id')); break;
        case 'select-all-athletes': toggleSelectAll(el.checked); break;
        case 'athlete-select': toggleAthleteSelect(el.getAttribute('data-id'), el.checked); break;
        case 'page-prev': currentPage = Math.max(1, currentPage - 1); renderTableBody(); break;
        case 'page-next': currentPage += 1; renderTableBody(); break;
        case 'batch-set-group': batchSetGroup(); break;
        case 'batch-delete': batchDeleteAthletes(); break;
        case 'import-roster': importRoster(); break;
        case 'import-sheet': importSheet(); break;
        case 'export-sheet': exportSheet(); break;
        case 'qr-registration': if (typeof QrRegistration !== 'undefined') QrRegistration.openPanel(); break;
        case 'clear-all-registrations': openClearRegistrationsModal(); break;
        case 'confirm-clear-registrations': confirmClearRegistrations(el, event); break;
        case 'close-modal': closeModal(); break;
        case 'modal-backdrop': if (event.target === el) closeModal(); break;
        default: break;
      }
    });

    root.addEventListener('change', event => {
      const el = event.target.closest('[data-action]');
      if (!el) return;
      switch (el.getAttribute('data-action')) {
        case 'roster-input': handleRosterFile(event); break;
        case 'sheet-input': handleSheetFile(event); break;
        case 'sync-unit': syncUnitToClass(); break;
        case 'team-unit-change': {
          const box = document.getElementById('regTeamRosterBox');
          if (box) box.innerHTML = renderTeamRosterOptions(el.value);
          break;
        }
        case 'sync-gender': if (athleteModal) renderAthleteEventPicker(); break;
        case 'toggle-all-projects': if (athleteModal) renderAthleteEventPicker(); break;
        case 'athlete-event-toggle': toggleAthleteProject(el); break;
        case 'batch-group-select': {
          // 选好组别后如果已有勾选，立即应用，减少一次点击
          if (el.value && selectedAthleteIds.size) {
            persist({ athletes: getAthletes().map(a => selectedAthleteIds.has(a.id) ? { ...a, groupId: el.value } : a) });
            const count = selectedAthleteIds.size;
            selectedAthleteIds.clear();
            render();
            toast(`已将 ${count} 名运动员调整到所选组别`);
          }
          break;
        }
        default: break;
      }
    });

    root.addEventListener('input', event => {
      const el = event.target.closest('[data-action]');
      if (!el) return;
      switch (el.getAttribute('data-action')) {
        case 'roster-query':
          rosterQuery = el.value;
          currentPage = 1;
          clearTimeout(queryTimer);
          queryTimer = setTimeout(renderTableBody, 160);
          break;
        case 'clear-confirm-input': {
          const confirmBtn = document.querySelector('#registrationManagerModalRoot [data-action="confirm-clear-registrations"]');
          if (confirmBtn) confirmBtn.disabled = el.value.trim() !== CLEAR_REGISTRATIONS_CONFIRM;
          break;
        }
        default: break;
      }
    });

    root.addEventListener('submit', event => {
      const form = event.target.closest('[data-action]');
      if (!form) return;
      event.preventDefault();
      event.stopPropagation();
      switch (form.getAttribute('data-action')) {
        case 'group-form': submitGroup(event); break;
        case 'unit-form': submitUnit(event); break;
        case 'athlete-form': submitAthlete(event); break;
        case 'team-form': submitTeam(event); break;
        default: break;
      }
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') { closeModal(); closeTreeMenu(); }
    });

    // 仅外部同步刷新：本模块自己写入、或内容未变化的 store:sync 一律不重绘
    window.addEventListener('store:sync', () => {
      if (Date.now() - persistedAt < 600) return;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        const meet = MeetModel.getCurrentMeet();
        const hash = typeof Store !== 'undefined' && typeof Store._contentHash === 'function'
          ? Store._contentHash(meet) : JSON.stringify(meet || null);
        if (hash === lastSyncedMeetHash) return;
        lastSyncedMeetHash = hash;
        invalidateCache();
        render();
      }, 160);
    });
  }

  global.RegistrationManager = {
    render, renderTableBody, select, setQuery, closeModal, closeTreeMenu, openTreeMenu,
    normalizeUnitName, inferGroupId, ensureDiscoveredUnits, getUnits,
    normalizeHeaderCell, normalizeEventColumnName, stripGenderEventPrefix,
    detectDataStartRow, extractSheetPreamble, isMarkedValue, isWideRegistrationSheet,
    readSheetRows, readNamedSheetRows, synthesizeWideRowsFromFlat,
    parseUploadedRegistrationSheet,
    importSheet, handleSheetFile, parseRegistrationSheet,
    openGroupModal, submitGroup, deleteGroup,
    openUnitModal, submitUnit, deleteUnit,
    openAthleteModal, submitAthlete, deleteAthlete, syncUnitToClass,
    teamSizeOfEvent, teamRegistrations, teamRegistrationsHTML, openTeamModal, submitTeam, deleteTeamRegistration,
    getEventOptions, projectMatchesGender, normalizeRegistrationProject, eventKeyOf,
    athletePersonalLimit, renderAthleteEventPicker, toggleAthleteProject,
    batchSetGroup, batchDeleteAthletes,
    importRoster, handleRosterFile,
    openExportSheetModal, exportSheet,
    openClearRegistrationsModal, confirmClearRegistrations,
  };

  bindDelegatedEvents();
})(typeof window !== 'undefined' ? window : globalThis);
