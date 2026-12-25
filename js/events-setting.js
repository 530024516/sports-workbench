/**
 * 项目设置独立模块：项目列表 / 筛选 / 批量调整组别与删除 / 居中模态弹窗 / 批量导入
 * 项目数据按当前赛事 id 存在 meet.events，与报名模板及赛程共享。
 * 所有交互统一事件委托在 #page-content 上，重绘不丢监听。
 */
'use strict';

Layout.init('events', '项目设置', '运动会编排');

const EVENT_GROUPS = ['', '低年级组', '中年级组', '高年级组', '甲组', '乙组', '丙组'];
const FORMAT_OPTIONS = ['预决赛', '预赛+决赛', '决赛', '三次取最好', '逐高试跳', '一次计次', '计时决赛'];
const START_MODES = [
  { value: 'lanes', label: '分道' },
  { value: 'no-lanes', label: '不分道' },
  { value: 'lanes-then-cut', label: '分道后抢道' },
];
const GENDERS = [
  { value: 'male', label: '男' },
  { value: 'female', label: '女' },
  { value: 'mixed', label: '混合' },
];
const PARTICIPATIONS = [
  { value: 'individual', label: '个人' },
  { value: 'team', label: '队伍' },
];

let filterParticipation = 'all';
let filterGroup = '';
let selectedEventIds = new Set();
let editingEventId = '';
let storageError = '';
let eventsDelegated = false;

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function getCurrentEvents() {
  const meet = MeetModel.getCurrentMeet();
  if (!meet) return [];
  return MeetModel.deriveEventsFromLegacy(meet);
}

function persistEvents(events, options = {}) {
  const meet = MeetModel.getCurrentMeet();
  if (!meet) throw new Error('请先创建或选择一场赛事');
  return MeetModel.patchCurrent({ events }, options);
}

function getEventStats(event) {
  const meet = MeetModel.getCurrentMeet();
  const events = getCurrentEvents();
  const registrations = Array.isArray(meet?.registrations) ? meet.registrations : [];
  const entries = meet?.schedule?.entries || [];
  const key = MeetModel.eventKeyOf(event.name);
  // 与报名弹窗共用同一套项目归一（兼容 projectId / projectName / eventName / events[] / 字符串，项目改名按 id 归属）
  const matched = registrations.filter(reg => {
    const parsed = MeetModel.normalizeRegistrationProject(reg, events);
    return parsed.event && String(parsed.event.id) === String(event.id);
  });
  const athleteIds = new Set(matched.map(reg => reg.athleteId).filter(Boolean));
  const groupCount = entries.filter(entry => MeetModel.eventKeyOf(entry.eventName) === key).length;
  const arranged = groupCount > 0
    || (Array.isArray(meet?.heats) && meet.heats.some(h => MeetModel.eventKeyOf(h.eventName) === key));
  return {
    registrationCount: athleteIds.size || matched.length,
    groupCount,
    status: arranged ? '已编排' : (matched.length ? '待编排' : '未报名'),
  };
}

function visibleEvents() {
  return getCurrentEvents().filter(event => {
    if (filterParticipation !== 'all' && event.participation !== filterParticipation) return false;
    if (filterGroup && String(event.group || '') !== filterGroup) return false;
    return true;
  });
}

function groupOptions(selected) {
  const all = getCurrentEvents();
  const groups = [...new Set([
    ...all.map(e => String(e.group || '').trim()),
    ...EVENT_GROUPS.filter(Boolean),
  ].filter(Boolean))];
  return [`<option value=""${!selected ? ' selected' : ''}>全部组别</option>`]
    .concat(groups.map(g => `<option value="${escapeHTML(g)}"${selected === g ? ' selected' : ''}>${escapeHTML(g)}</option>`))
    .join('');
}

function segmentHTML(field, options, value) {
  return `<div class="ev-segment" data-segment="${field}" role="group">
    <input type="hidden" id="event-${field}" value="${escapeHTML(value)}">
    ${options.map(opt => `<button type="button" class="ev-segment-btn${String(value) === opt.value ? ' is-active' : ''}"
      data-action="segment" data-segment="${field}" data-value="${escapeHTML(opt.value)}">${escapeHTML(opt.label)}</button>`).join('')}
  </div>`;
}

function formatOptions(selected) {
  const list = [...FORMAT_OPTIONS];
  if (selected && !list.includes(selected)) list.push(selected);
  return list.map(item => `<option value="${escapeHTML(item)}"${selected === item ? ' selected' : ''}>${escapeHTML(item)}</option>`).join('');
}

function catalogStartMode(preset) {
  const value = String(preset?.startMode || '');
  if (value === 'crouch') return 'lanes-then-cut';
  if (value === 'no-lanes' || value === 'lanes-then-cut') return value;
  return 'lanes';
}

function ensureModalRoot() {
  let root = document.getElementById('eventModalRoot');
  if (!root) {
    root = document.createElement('div');
    root.id = 'eventModalRoot';
    (document.getElementById('app') || document.body).appendChild(root);
  }
  return root;
}

function render() {
  const content = document.getElementById('page-content');
  if (!content) return;
  const meet = MeetModel.getCurrentMeet();
  const all = getCurrentEvents();
  const rows = visibleEvents();
  const hasSelection = selectedEventIds.size > 0;

  content.innerHTML = `
    <section class="sports-meet-card events-settings-card">
      <div class="events-settings-head">
        <div>
          <h1>项目设置</h1>
          <p>${escapeHTML(meet?.name || '赛事')} · 维护比赛项目、组别与赛制，自动同步到报名模板与赛程编排</p>
        </div>
        <span class="events-count-pill">共 ${all.length} 项</span>
      </div>

      <div class="events-toolbar">
        <div class="events-toolbar-row events-toolbar-primary">
          <div class="events-toolbar-group">
            <button class="btn btn-primary" type="button" data-action="open-modal">＋ 添加项目</button>
            <button class="btn btn-secondary" type="button" data-action="import-trigger">批量导入项目</button>
            <button class="btn btn-secondary" type="button" data-action="qr-registration" data-admin-only>📱 扫码报名</button>
            <input id="eventImportFile" type="file" accept=".csv,.txt,.xlsx,.xls,.json" hidden data-action="import-input">
          </div>
          <div class="events-toolbar-group">
            <div class="ev-pill-group" role="group" aria-label="按参赛方式筛选">
              ${[['all', '全部'], ['individual', '个人'], ['team', '队伍']].map(([id, label]) => `
                <button class="ev-pill${filterParticipation === id ? ' is-active' : ''}" type="button"
                  data-action="participation-filter" data-value="${id}">${label}</button>`).join('')}
            </div>
            <label class="ev-select-label">组别
              <select data-action="group-filter">${groupOptions(filterGroup)}</select>
            </label>
          </div>
        </div>

        <div class="events-toolbar-row events-toolbar-batch${hasSelection ? ' is-active' : ''}">
          <span class="events-batch-hint">${hasSelection ? `已选 ${selectedEventIds.size} 项` : '勾选项目后可批量操作'}</span>
          <div class="events-toolbar-group">
            <label class="ev-select-label">批量调整组别
              <select id="batchGroupSelect" data-action="batch-group-select">
                <option value="">选择组别</option>
                ${EVENT_GROUPS.filter(Boolean).map(g => `<option value="${escapeHTML(g)}">${escapeHTML(g)}</option>`).join('')}
              </select>
            </label>
            <button class="btn btn-sm btn-secondary" type="button" data-action="batch-set-group" ${hasSelection ? '' : 'disabled'}>应用到选中</button>
            <button class="btn btn-sm btn-danger-soft" type="button" data-action="batch-delete" ${hasSelection ? '' : 'disabled'}>批量删除</button>
          </div>
        </div>
      </div>

      ${storageError ? `<div class="meet-alert visible">${escapeHTML(storageError)}</div>` : ''}

      <div class="meet-table-wrap">
        <table class="meet-table events-table">
          <thead><tr>
            <th class="events-col-check"><input type="checkbox" class="meet-checkbox" data-action="select-all"
              aria-label="全选当前项目" ${rows.length && rows.every(e => selectedEventIds.has(e.id)) ? 'checked' : ''}></th>
            <th>项目</th><th>类型 / 参赛方式</th><th>组别</th><th>报名人数</th><th>组数</th><th>进度 / 状态</th><th class="events-col-ops">操作</th>
          </tr></thead>
          <tbody>
            ${rows.length ? rows.map(event => {
              const stat = getEventStats(event);
              const eid = escapeHTML(event.id);
              return `<tr>
                <td class="events-col-check"><input type="checkbox" class="meet-checkbox" data-action="event-select"
                  data-id="${eid}" aria-label="选择 ${escapeHTML(event.displayName || event.name)}" ${selectedEventIds.has(event.id) ? 'checked' : ''}></td>
                <td><strong>${escapeHTML(event.displayName || event.name)}</strong>${event.displayName && event.displayName !== event.name ? `<div class="meet-muted">${escapeHTML(event.name)}</div>` : ''}</td>
                <td>${event.type === 'field' ? '田赛' : '径赛'} / ${event.participation === 'team' ? '队伍' : '个人'}</td>
                <td>${escapeHTML(event.group || '未分组')}</td>
                <td>${stat.registrationCount}</td><td>${stat.groupCount}</td>
                <td><span class="meet-event-status${stat.status === '已编排' ? ' done' : ''}">${stat.status}</span></td>
                <td class="events-col-ops">
                  <button class="meet-icon-btn" type="button" data-action="edit-event" data-id="${eid}" title="编辑" aria-label="编辑">✏️</button>
                  <button class="meet-icon-btn is-danger" type="button" data-action="delete-event" data-id="${eid}" title="删除" aria-label="删除">🗑️</button>
                </td>
              </tr>`;
            }).join('') : '<tr><td colspan="8" class="meet-empty-row">暂无项目，点击「＋ 添加项目」开始配置</td></tr>'}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function setParticipationFilter(value) { filterParticipation = value; render(); }
function setGroupFilter(value) { filterGroup = value; render(); }
function toggleSelectAll(checked) {
  selectedEventIds = checked ? new Set(visibleEvents().map(e => e.id)) : new Set();
  render();
}
function toggleEventSelect(id, checked) {
  if (checked) selectedEventIds.add(id); else selectedEventIds.delete(id);
  render();
}

function batchSetGroup() {
  const group = document.getElementById('batchGroupSelect')?.value || '';
  if (!group || !selectedEventIds.size) {
    showToast('请先选择目标组别', 'error');
    return;
  }
  try {
    const count = selectedEventIds.size;
    persistEvents(getCurrentEvents().map(e => selectedEventIds.has(e.id) ? { ...e, group } : e));
    selectedEventIds.clear();
    storageError = '';
    render();
    showToast(`已将 ${count} 个项目调整到「${group}」`);
  } catch (error) {
    storageError = error.message;
    render();
  }
}

function batchDeleteEvents() {
  if (!selectedEventIds.size) return;
  const count = selectedEventIds.size;
  if (!window.confirm(`确定删除选中的 ${count} 个项目吗？已产生的报名与成绩不会自动删除。`)) return;
  try {
    persistEvents(getCurrentEvents().filter(e => !selectedEventIds.has(e.id)), { allowSettingsRemoval: true });
    selectedEventIds.clear();
    storageError = '';
    render();
    showToast(`已删除 ${count} 个项目`);
  } catch (error) {
    storageError = error.message;
    render();
  }
}

function deleteEvent(id) {
  const event = getCurrentEvents().find(e => e.id === id);
  if (!event) return;
  if (!window.confirm(`确定删除项目「${event.displayName || event.name}」吗？`)) return;
  try {
    persistEvents(getCurrentEvents().filter(e => e.id !== id), { allowSettingsRemoval: true });
    selectedEventIds.delete(id);
    storageError = '';
    render();
    showToast('项目已删除');
  } catch (error) {
    storageError = error.message;
    render();
  }
}

/* ================= 居中模态弹窗：添加 / 编辑项目 ================= */

function openEventModal(id = '', options = {}) {
  editingEventId = id;
  const event = id ? getCurrentEvents().find(e => e.id === id) : null;
  const defaults = event || {
    name: '', displayName: '', type: 'track', participation: 'individual',
    startMode: 'lanes', lanes: 4, format: '预决赛', gender: options.keepGender || 'both',
    group: options.keepGroup || '', category: '',
  };
  const gender = MeetModel.normalizeGenderGroup(defaults.gender || 'mixed');
  const participation = defaults.participation === 'team' ? 'team' : 'individual';
  const startMode = catalogStartMode({ startMode: defaults.startMode });
  const root = ensureModalRoot();
  root.innerHTML = `
    <div class="ev-modal-backdrop" data-action="modal-backdrop" data-selection="none">
      <div class="ev-modal" role="dialog" aria-modal="true" aria-labelledby="eventModalTitle">
        <div class="ev-modal-header">
          <h2 id="eventModalTitle">${event ? '编辑项目' : '添加项目'}</h2>
          <button class="ev-modal-close" type="button" data-action="close-modal" aria-label="关闭">✕</button>
        </div>
        <form class="ev-modal-form" data-action="event-form">
          <div class="ev-modal-body">
            <label class="ev-field"><span>常用项目</span>
              <select id="eventCatalog" data-action="catalog-change">
                <option value="">自定义项目（手动填写）</option>
                ${MeetModel.EVENT_CATALOG.map(item => `<option value="${escapeHTML(item.name)}">${escapeHTML(item.name)}（${item.type === 'field' ? '田赛' : '径赛'}）</option>`).join('')}
              </select></label>

            <div class="ev-field-row">
              <div class="ev-field"><span>参赛类别</span>
                ${segmentHTML('gender', GENDERS, gender)}</div>
              <label class="ev-field"><span>项目名称 <em>*</em></span>
                <input id="eventName" type="text" maxlength="40" required value="${escapeHTML(defaults.name)}" placeholder="100m"></label>
            </div>

            <label class="ev-field"><span>组别</span>
              <select id="eventGroup">
                ${EVENT_GROUPS.map(g => `<option value="${escapeHTML(g)}"${(defaults.group || '') === g ? ' selected' : ''}>${g || '未分组'}</option>`).join('')}
              </select></label>

            <label class="ev-field"><span>显示名称</span>
              <input id="eventDisplayName" type="text" maxlength="40" value="${escapeHTML(defaults.displayName === defaults.name ? '' : (defaults.displayName || ''))}" placeholder="留空同项目名称"></label>

            <div class="ev-field-row">
              <label class="ev-field"><span>项目类型</span>
                <select id="eventType" data-action="type-change">
                  <option value="track"${defaults.type !== 'field' ? ' selected' : ''}>径赛</option>
                  <option value="field"${defaults.type === 'field' ? ' selected' : ''}>田赛</option>
                </select></label>
              <div class="ev-field"><span>参赛方式</span>
                ${segmentHTML('participation', PARTICIPATIONS, participation)}</div>
            </div>

            <div class="ev-field-row ev-track-fields" id="eventTrackFields">
              <div class="ev-field"><span>起跑方式</span>
                ${segmentHTML('startMode', START_MODES, startMode)}</div>
              <label class="ev-field"><span>道数</span>
                <input id="eventLanes" type="number" min="1" max="10" value="${Number(defaults.lanes) > 0 ? Math.floor(Number(defaults.lanes)) : 4}"></label>
            </div>

            <label class="ev-field"><span>赛制</span>
              <select id="eventFormat">${formatOptions(String(defaults.format || ''))}</select></label>
          </div>
          <div class="ev-modal-footer">
            <button class="btn btn-secondary" type="button" data-action="close-modal">取消</button>
            ${event ? '' : '<button class="btn btn-secondary" type="button" data-action="save-continue">保存并继续</button>'}
            <button class="btn btn-primary" type="submit">保存</button>
          </div>
        </form>
      </div>
    </div>
  `;
  syncFieldVisibility();
  window.setTimeout(() => document.getElementById('eventName')?.focus(), 30);
}

function syncFieldVisibility() {
  const isField = document.getElementById('eventType')?.value === 'field';
  const track = document.getElementById('eventTrackFields');
  if (track) track.hidden = isField;
}

function applyEventCatalog(name) {
  const preset = MeetModel.eventDefaultsFromCatalog(name);
  if (!preset) return;
  document.getElementById('eventName').value = preset.name;
  document.getElementById('eventDisplayName').value = preset.name;
  document.getElementById('eventType').value = preset.type;
  setSegment('participation', preset.participation);
  setSegment('startMode', catalogStartMode(preset));
  document.getElementById('eventLanes').value = preset.lanes || 4;
  const formatEl = document.getElementById('eventFormat');
  formatEl.innerHTML = formatOptions(String(preset.format || ''));
  formatEl.value = String(preset.format || '');
  syncFieldVisibility();
}

function setSegment(field, value) {
  const hidden = document.getElementById(`event-${field}`);
  if (hidden) hidden.value = value;
  document.querySelectorAll(`.ev-segment[data-segment="${field}"] .ev-segment-btn`).forEach(btn => {
    btn.classList.toggle('is-active', btn.getAttribute('data-value') === String(value));
  });
}

function readEventForm() {
  const type = document.getElementById('eventType').value;
  return MeetModel.normalizeEvent({
    id: editingEventId || MeetModel.makeId('evt'),
    name: document.getElementById('eventName').value.trim(),
    displayName: document.getElementById('eventDisplayName').value.trim(),
    type,
    participation: document.getElementById('event-participation').value,
    startMode: type === 'field' ? '' : document.getElementById('event-startMode').value,
    lanes: type === 'field' ? 0 : Number(document.getElementById('eventLanes').value) || 4,
    format: document.getElementById('eventFormat').value,
    gender: document.getElementById('event-gender').value,
    group: document.getElementById('eventGroup').value,
  });
}

function submitEventForm(event, keepOpen) {
  event.preventDefault();
  const isEdit = Boolean(editingEventId);
  const item = readEventForm();
  if (!item) { showToast('请填写项目名称', 'error'); return; }
  const events = getCurrentEvents();
  const duplicate = events.some(e => e.id !== item.id && e.name.toLowerCase() === item.name.toLowerCase());
  if (duplicate) { showToast(`项目「${item.name}」已存在`, 'error'); return; }
  const next = editingEventId
    ? events.map(e => e.id === editingEventId ? item : e)
    : [...events, item];
  try {
    persistEvents(next);
    storageError = '';
    if (keepOpen) {
      render();
      openEventModal('', { keepGroup: item.group, keepGender: item.gender });
      showToast(`已保存「${item.name}」，可继续添加`);
    } else {
      closeEventModal();
      render();
      showToast(isEdit ? '项目已更新' : `已添加「${item.name}」`);
    }
  } catch (error) {
    storageError = error.message;
    render();
  }
}

function closeEventModal() {
  document.querySelector('#eventModalRoot .ev-modal-backdrop')?.remove();
  editingEventId = '';
}

function handleEventImport(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (/\.xlsx?$/i.test(file.name)) {
    showToast('请先将 Excel 另存为 CSV 或 JSON 后再导入', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const text = String(reader.result || '');
      let names = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        names = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.events) ? parsed.events : []);
      } else {
        names = text.split(/\r?\n|,|，|、/).map(s => s.trim()).filter(Boolean);
      }
      const existing = new Set(getCurrentEvents().map(e => e.name.toLowerCase()));
      const seen = new Set();
      const additions = names.map(raw => (typeof raw === 'string' ? { name: raw } : raw))
        .map(raw => MeetModel.normalizeEvent(raw))
        .filter(item => item && !existing.has(item.name.toLowerCase()) && !seen.has(item.name.toLowerCase())
          && seen.add(item.name.toLowerCase()));
      if (!additions.length) { showToast('没有可导入的新项目', 'error'); return; }
      persistEvents([...getCurrentEvents(), ...additions]);
      storageError = '';
      render();
      showToast(`已导入 ${additions.length} 个项目`);
    } catch (error) {
      showToast(`项目导入失败：${error.message}`, 'error');
    }
  };
  reader.readAsText(file);
}

/* ================= 事件委托：绑定一次，重绘不丢 ================= */

function bindDelegatedEvents() {
  if (eventsDelegated) return;
  const root = document.getElementById('app') || document.body;
  if (!root) return;
  eventsDelegated = true;

  root.addEventListener('click', event => {
    const el = event.target.closest('[data-action]');
    if (!el) return;
    const action = el.getAttribute('data-action');
    switch (action) {
      case 'open-modal': openEventModal(); break;
      case 'import-trigger': document.getElementById('eventImportFile')?.click(); break;
      case 'qr-registration': if (typeof QrRegistration !== 'undefined') QrRegistration.openPanel(); break;
      case 'participation-filter': setParticipationFilter(el.getAttribute('data-value')); break;
      case 'close-modal': closeEventModal(); break;
      case 'modal-backdrop': if (event.target === el) closeEventModal(); break;
      case 'segment': setSegment(el.getAttribute('data-segment'), el.getAttribute('data-value')); break;
      case 'save-continue': submitEventForm(event, true); break;
      case 'select-all': toggleSelectAll(el.checked); break;
      case 'event-select': toggleEventSelect(el.getAttribute('data-id'), el.checked); break;
      case 'batch-set-group': batchSetGroup(); break;
      case 'batch-delete': batchDeleteEvents(); break;
      case 'edit-event': openEventModal(el.getAttribute('data-id')); break;
      case 'delete-event': deleteEvent(el.getAttribute('data-id')); break;
      default: break;
    }
  });

  root.addEventListener('change', event => {
    const el = event.target.closest('[data-action]');
    if (!el) return;
    switch (el.getAttribute('data-action')) {
      case 'import-input': handleEventImport(el); break;
      case 'group-filter': setGroupFilter(el.value); break;
      case 'catalog-change': applyEventCatalog(el.value); break;
      case 'type-change': syncFieldVisibility(); break;
      default: break;
    }
  });

  root.addEventListener('submit', event => {
    const el = event.target.closest('[data-action="event-form"]');
    if (el) submitEventForm(event, false);
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeEventModal();
  });
}

bindDelegatedEvents();
Store.onReady(render);
