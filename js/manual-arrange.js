/**
 * 手动编排详情（图5 样式）：按【项目 + 性别】打开，左「未分组」、右组卡片，
 * 支持拖拽入组 / 组间拖动 / 组内调序 / 拖回未分组 / 满员交换，保存或放弃。
 * 通过 ManualArrange.configure() 注入编排页的数据读写能力，避免循环依赖。
 */
'use strict';

const ManualArrange = (() => {
  const E = () => globalThis.MeetArrangeEngine;
  let ctx = { getMeetData: () => ({}), getEntries: () => [], getSettings: () => ({}), persist: () => false };
  let draft = null;
  let dragState = null;
  let delegated = false;

  function configure(options) {
    ctx = { ...ctx, ...options };
    bindDelegatedEvents();
  }

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }

  function projectKeyOf(entry) {
    return `${String(entry?.eventName ?? '').trim()}|${E().normalizeGenderGroup(entry?.genderGroup)}`;
  }

  function projectTitleOf(entry) {
    const gender = E().normalizeGenderGroup(entry?.genderGroup) === 'female' ? '女子' : '男子';
    return `${gender}${String(entry?.eventName ?? '').trim()}`;
  }

  /** 径赛每组容量 = 项目自身道数（优先）或赛事设置径赛跑道数（默认 4），田赛给合理上限；绝不回退 6 */
  function capacityOf(settings, venueKey, eventName = '', meetData = null) {
    if (venueKey === 'track') {
      const event = (Array.isArray(meetData?.events) ? meetData.events : [])
        .find(item => String(item?.name ?? '').trim() === String(eventName).trim());
      const eventLanes = Number(event?.lanes);
      if (Number.isFinite(eventLanes) && eventLanes > 0) return Math.floor(eventLanes);
      return E().normalizeLaneCount(settings?.laneCount ?? meetData?.laneCount);
    }
    return Math.max(6, E().normalizeLaneCount(settings?.laneCount ?? meetData?.laneCount));
  }

  function projectEntries(key, entries) {
    return entries.filter(entry => projectKeyOf(entry) === key)
      .sort((a, b) => (Number(a.grade) || 0) - (Number(b.grade) || 0)
        || (a.groupNumber || 0) - (b.groupNumber || 0)
        || (a.orderSeq || 0) - (b.orderSeq || 0));
  }

  /** 报名中属于该项目 + 性别的运动员（去重，字符串 id 归一） */
  function eligibleAthletes(key, meetData) {
    const athletes = Array.isArray(meetData?.athletes) ? meetData.athletes : [];
    const athleteById = new Map(athletes.map(item => [String(item.id), item]));
    const [eventName, genderGroup] = key.split('|');
    const ids = [];
    (Array.isArray(meetData?.registrations) ? meetData.registrations : []).forEach(reg => {
      if (String(reg.eventName ?? '').trim() !== eventName) return;
      const athlete = athleteById.get(String(reg.athleteId));
      if (!athlete) return;
      const gender = E().normalizeGenderGroup(athlete.gender || reg.genderGroup);
      if (gender !== E().normalizeGenderGroup(genderGroup)) return;
      const id = String(athlete.id);
      if (!ids.includes(id)) ids.push(id);
    });
    return ids.map(id => athleteById.get(id));
  }

  /** 按场地汇总「项目 + 性别」标题与极简状态（只列标题，不堆人数/组数/时间列） */
  function renderVenueProjectBooks(entries, meetData) {
    const venues = E().VENUE_RESOURCES;
    const byKey = new Map();
    entries.forEach(entry => {
      const key = projectKeyOf(entry);
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(entry);
    });
    const registrations = Array.isArray(meetData?.registrations) ? meetData.registrations : [];
    const athleteById = new Map((Array.isArray(meetData?.athletes) ? meetData.athletes : [])
      .map(item => [String(item.id), item]));
    const regKeys = new Map();
    registrations.forEach(reg => {
      const athlete = athleteById.get(String(reg.athleteId));
      if (!athlete || !reg.eventName) return;
      const gender = E().normalizeGenderGroup(athlete.gender || reg.genderGroup);
      const key = projectKeyOf({ eventName: reg.eventName, genderGroup: gender });
      regKeys.set(key, (regKeys.get(key) || 0) + 1);
    });
    const allKeys = [...new Set([...byKey.keys(), ...regKeys.keys()])];

    return `<div class="arrange-lanes">${venues.map(venue => {
      const keys = allKeys.filter(key => {
        const list = byKey.get(key) || [];
        const venueKey = list[0]?.venueKey || E().classifyVenue(key.split('|')[0], list[0]?.eventType);
        return venueKey === venue.key;
      }).sort((a, b) => projectTitleOf({ eventName: a.split('|')[0], genderGroup: a.split('|')[1] })
        .localeCompare(projectTitleOf({ eventName: b.split('|')[0], genderGroup: b.split('|')[1] }), 'zh-CN'));
      return `<details class="arrange-venue" open>
        <summary class="arrange-venue-header">
          <span class="arrange-venue-title">${venue.icon} ${escapeHTML(venue.name)}</span>
          <span class="arrange-venue-hint">${keys.length} 个项目</span>
        </summary>
        <div class="arrange-venue-projects">${keys.length ? keys.map(key => {
          const list = byKey.get(key) || [];
          const assigned = new Set(list.flatMap(entry => entry.participantIds || []).map(String));
          const total = eligibleAthletes(key, meetData).length;
          const done = list.length > 0 && assigned.size > 0;
          const status = done ? '已编排' : '待编排';
          return `<button type="button" class="arrange-project-link${done ? ' is-arranged' : ''}${draft?.key === key ? ' is-active' : ''}"
            data-ma-project="${escapeHTML(key)}" onclick="ManualArrange.openDetail('${escapeHTML(key)}')">
            <span class="arrange-project-name">${escapeHTML(projectTitleOf({ eventName: key.split('|')[0], genderGroup: key.split('|')[1] }))}</span>
            <span class="arrange-project-status">${status}</span>
          </button>`;
        }).join('') : '<div class="meet-empty">该场地暂无报名项目。</div>'}</div>
      </details>`;
    }).join('')}</div>`;
  }

  function openDetail(key) {
    const meetData = ctx.getMeetData() || {};
    const entries = ctx.getEntries() || [];
    const projectList = projectEntries(key, entries);
    const [eventName] = String(key).split('|');
    if (!projectList.length && !eligibleAthletes(key, meetData).length) {
      showDetailError('该项目没有报名运动员。');
      return;
    }
    showDetailError('');
    const settings = ctx.getSettings() || {};
    const venueKey = projectList[0]?.venueKey || E().classifyVenue(eventName, projectList[0]?.eventType);
    const capacity = capacityOf(settings, venueKey, eventName, meetData);
    const allIds = eligibleAthletes(key, meetData).map(athlete => String(athlete.id));
    const assigned = new Set();
    const groups = projectList.map(entry => {
      const ids = (entry.participantIds || []).map(String);
      ids.forEach(id => assigned.add(id));
      return {
        id: entry.id,
        grade: entry.grade,
        groupNumber: entry.groupNumber || 1,
        round: entry.round || (venueKey === 'track' ? 'final' : 'field'),
        ids,
      };
    });
    draft = {
      key,
      venueKey,
      capacity,
      allIds,
      unassigned: allIds.filter(id => !assigned.has(id)),
      groups,
      dirtyGroups: new Set(),
      baseEntries: projectList,
    };
    renderDetail();
    scrollToManualDetail(key);
  }

  /** 点击项目标题后高亮标题并平滑滚动到手动编排面板顶部（跨 iframe 时同步滚动父窗口） */
  function scrollToManualDetail(key) {
    document.querySelectorAll('.arrange-project-link').forEach(link => {
      link.classList.toggle('is-active', link.dataset.maProject === key);
    });
    const card = document.getElementById('manualDetailCard');
    if (!card) return;
    if (typeof card.scrollIntoView === 'function') {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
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
  }

  function closeDetail() {
    closeAutoArrangeModal();
    draft = null;
    dragState = null;
    document.querySelectorAll('.arrange-project-link.is-active').forEach(link => link.classList.remove('is-active'));
    const root = document.getElementById('manualDetailRoot');
    if (root) root.innerHTML = '';
  }

  function autoModalRoot() {
    let root = document.getElementById('manualAutoModalRoot');
    if (!root && document.body && typeof document.body.appendChild === 'function') {
      root = document.createElement('div');
      root.id = 'manualAutoModalRoot';
      document.body.appendChild(root);
    }
    return root;
  }

  function closeAutoArrangeModal() {
    const root = document.getElementById('manualAutoModalRoot');
    if (root) root.innerHTML = '';
  }

  function showAutoToast(message) {
    if (typeof showToast === 'function') showToast(message);
    else console.log(`[ManualArrange] ${message}`);
  }

  /** 手动编排页【自动编排】配置弹窗：所有参数可调整，生成只更新草稿、不落库 */
  function openAutoArrangeModal() {
    if (!draft) return;
    const root = autoModalRoot();
    const meetData = ctx.getMeetData() || {};
    const settings = ctx.getSettings() || {};
    const [eventName, genderGroup] = String(draft.key).split('|');
    const maxSize = capacityOf(settings, draft.venueKey, eventName, meetData);
    const groupSize = Math.max(1, Math.min(maxSize, draft.capacity || maxSize));
    const order = settings.gradeRandom ? 'grade-asc' : 'mixed';
    const track = draft.venueKey === 'track';
    root.innerHTML = `
      <div class="ev-modal-backdrop" id="maAutoModalBackdrop" onclick="if(event.target===this)ManualArrange.closeAutoArrangeModal()">
        <div class="ev-modal ma-auto-modal" role="dialog" aria-modal="true" aria-labelledby="maAutoModalTitle">
          <div class="ev-modal-header">
            <h2 id="maAutoModalTitle">自动编排设置 · ${escapeHTML(projectTitleOf({ eventName, genderGroup }))}</h2>
            <button class="ev-modal-close" type="button" aria-label="关闭" onclick="ManualArrange.closeAutoArrangeModal()">✕</button>
          </div>
          <form id="maAutoForm" class="ev-modal-form" onsubmit="ManualArrange.submitAutoArrangeForm(event)">
            <div class="ev-modal-body">
              <p class="meet-guidance">设置当前项目的自动分组规则；点击【生成】只更新当前草稿，需再点手动编排页的【保存】才会写入云端，【放弃】可恢复原状。</p>
              <div class="ev-field-row">
                <label class="ev-field"><span>每组人数</span>
                  <input id="maAutoGroupSize" type="number" min="1" max="${maxSize}" value="${groupSize}">
                </label>
                <label class="ev-field"><span>排列顺序</span>
                  <select id="maAutoOrder">
                    <option value="grade-asc"${order === 'grade-asc' ? ' selected' : ''}>低年级 → 高年级</option>
                    <option value="grade-desc"${order === 'grade-desc' ? ' selected' : ''}>高年级 → 低年级</option>
                    <option value="mixed"${order === 'mixed' ? ' selected' : ''}>跨年级混合</option>
                  </select>
                </label>
              </div>
              <div class="ev-field-row">
                <label class="ev-field"><span>位置分配</span>
                  <select id="maAutoPosition">
                    <option value="lane">按${track ? '道次' : '出场'}顺序</option>
                    <option value="random">随机分配位置</option>
                  </select>
                </label>
                <div class="ma-auto-limit">${track ? `径赛上限 ${maxSize} 人（${E().normalizeLaneCount(settings.laneCount ?? meetData.laneCount)} 道）` : `田赛每组上限 ${maxSize} 人`} · 共 ${draft.allIds.length} 人报名</div>
              </div>
              <fieldset class="arrange-rules">
                <legend>编排规则</legend>
                <label><input id="maAutoSpreadByUnit" type="checkbox"${settings.spreadByUnit !== false ? ' checked' : ''}> 同单位分散（按班级轮转穿插）</label>
                <label><input id="maAutoBalanceGroups" type="checkbox"${settings.balanceGroups !== false ? ' checked' : ''}> 均衡人数（各组人数尽量相同）</label>
                <label><input id="maAutoGradeRandom" type="checkbox"${Boolean(settings.gradeRandom) ? ' checked' : ''}> 同年级内随机（组内同年级打乱）</label>
              </fieldset>
            </div>
            <div class="ev-modal-footer">
              <button class="btn btn-secondary" type="button" onclick="ManualArrange.closeAutoArrangeModal()">取消</button>
              <button data-admin-only class="btn btn-primary" type="submit">生成</button>
            </div>
          </form>
        </div>
      </div>`;
    if (typeof Layout !== 'undefined' && typeof Layout.centerEmbedModal === 'function') {
      Layout.centerEmbedModal(root.querySelector('#maAutoModalBackdrop'), root.querySelector('.ma-auto-modal'));
    }
  }

  function submitAutoArrangeForm(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!draft) return;
    const val = id => document.getElementById(id)?.value ?? '';
    const options = {
      groupSize: Number(val('maAutoGroupSize')),
      order: String(val('maAutoOrder') || 'mixed'),
      position: String(val('maAutoPosition') || 'lane'),
      spreadByUnit: Boolean(document.getElementById('maAutoSpreadByUnit')?.checked),
      balanceGroups: Boolean(document.getElementById('maAutoBalanceGroups')?.checked),
      gradeRandom: Boolean(document.getElementById('maAutoGradeRandom')?.checked),
    };
    autoArrangeCurrent(options);
    closeAutoArrangeModal();
    showAutoToast('已生成编排草稿，点击【保存】写入云端，【放弃】可恢复原状');
  }

  function showDetailError(message) {
    const box = document.getElementById('arrangeAlert');
    if (box) {
      box.textContent = message;
      box.classList.toggle('visible', Boolean(message));
    }
  }

  function athleteById() {
    return new Map(((ctx.getMeetData() || {}).athletes || []).map(item => [String(item.id), item]));
  }

  function studentHTML(id, options = {}) {
    const athlete = athleteById().get(String(id));
    if (!athlete) return '';
    const label = options.track ? `第${options.position}道` : `顺序${options.position}`;
    return `<div class="ma-student" draggable="true"
      data-ma-drag="athlete" data-athlete-id="${escapeHTML(id)}"
      data-from-group="${options.fromGroup === null ? 'unassigned' : options.fromGroup}"
      data-from-position="${options.position - 1}">
      <span class="ma-student-order">${escapeHTML(label)}</span>
      <span class="ma-student-name">${escapeHTML(athlete.name)}</span>
      <span class="ma-student-class">${escapeHTML(athlete.className || athlete.unitName || '')}</span>
      ${options.dirty ? '<span class="ma-changed">已改</span>' : ''}
    </div>`;
  }

  function renderDetail() {
    const root = document.getElementById('manualDetailRoot');
    if (!root || !draft) return;
    const athletes = athleteById();
    const info = draft.key.split('|');
    const title = projectTitleOf({ eventName: info[0], genderGroup: info[1] });
    const assignedCount = draft.allIds.length - draft.unassigned.length;
    const track = draft.venueKey === 'track';
    root.innerHTML = `
      <section class="card ma-detail-card" id="manualDetailCard">
        <div class="card-header ma-detail-header">
          <div>
            <div class="card-title"><span>✍️</span> ${escapeHTML(title)} · 手动编排</div>
            <div class="card-subtitle">已分组 ${assignedCount} / ${draft.allIds.length} 人 · 每组容量 ${draft.capacity} 人 · 拖动学生调整组别与顺序</div>
          </div>
          <div class="meet-toolbar-actions">
            <button class="btn btn-secondary" type="button" onclick="ManualArrange.closeDetail()">← 返回</button>
            <button data-admin-only class="btn btn-secondary" type="button" onclick="ManualArrange.openAutoArrangeModal()">⚡ 自动编排</button>
            <button data-admin-only class="btn btn-secondary" type="button" onclick="ManualArrange.addGroup()">+ 添加组</button>
            <button data-admin-only class="btn btn-primary" type="button" onclick="ManualArrange.saveDetail()">保存</button>
            <button class="btn btn-secondary" type="button" onclick="ManualArrange.closeDetail()">放弃</button>
          </div>
        </div>
        <div class="card-body">
          <div class="ma-board">
            <section class="ma-unassigned" data-ma-drop-unassigned="1">
              <header><strong>未分组</strong><span>${draft.unassigned.length} 人</span></header>
              <div class="ma-unassigned-list">${draft.unassigned.length
                ? draft.unassigned.map(id => `<div class="ma-student" draggable="true"
                    data-ma-drag="athlete" data-athlete-id="${escapeHTML(id)}"
                    data-from-group="unassigned" data-from-position="-1">
                    <span class="ma-student-name">${escapeHTML(athletes.get(String(id))?.name || id)}</span>
                    <span class="ma-student-class">${escapeHTML(athletes.get(String(id))?.className || '')}</span>
                  </div>`).join('')
                : '<p class="meet-muted">所有报名学生均已分组</p>'}</div>
            </section>
            <section class="ma-groups">
              ${draft.groups.length ? draft.groups.map((group, groupIndex) => `
                <article class="ma-group${draft.dirtyGroups.has(groupIndex) ? ' is-dirty' : ''}"
                  data-ma-drop-group="${groupIndex}">
                  <header>
                    <strong>第 ${groupIndex + 1} 组${group.grade ? ` · ${group.grade}年级` : ''}</strong>
                    <span>${group.ids.length} / ${draft.capacity} 人${draft.dirtyGroups.has(groupIndex) ? ' · 已改' : ''}</span>
                  </header>
                  <div class="ma-group-list" data-ma-drop-group="${groupIndex}" data-ma-drop-pos="${group.ids.length}">
                    ${group.ids.length ? group.ids.map((id, pos) =>
                      `<div data-ma-drop-group="${groupIndex}" data-ma-drop-pos="${pos}">
                        ${studentHTML(id, { track, position: pos + 1, fromGroup: groupIndex, dirty: draft.dirtyGroups.has(groupIndex) })}
                      </div>`).join('')
                      : '<p class="meet-muted ma-group-empty">把学生拖到此处加入本组</p>'}
                  </div>
                </article>`).join('')
                : '<div class="meet-empty">暂无分组，点击【+ 添加组】后拖入学生。</div>'}
            </section>
          </div>
        </div>
      </section>`;
  }

  /** 拖拽移动（保持总人数守恒，满员交换） */
  function applyDrop(drag, targetGroupIndex, targetPosition) {
    if (!draft || !drag || !drag.athleteId) return;
    const id = String(drag.athleteId);
    const fromGroup = drag.fromGroup === 'unassigned' ? null : Number(drag.fromGroup);
    const fromPosition = Number(drag.fromPosition);

    // 拖回未分组
    if (targetGroupIndex === null) {
      if (fromGroup === null) return;
      const source = draft.groups[fromGroup];
      if (!source) return;
      const index = source.ids.findIndex(item => String(item) === id);
      if (index < 0) return;
      source.ids.splice(index, 1);
      draft.unassigned.push(id);
      draft.dirtyGroups.add(fromGroup);
      renderDetail();
      return;
    }

    const target = draft.groups[targetGroupIndex];
    if (!target) return;
    const pos = Math.max(0, Math.min(target.ids.length,
      Number.isInteger(targetPosition) ? targetPosition : target.ids.length));

    // 组内调序：移动并顺延，不丢失学生
    if (fromGroup === targetGroupIndex) {
      const current = target.ids.findIndex(item => String(item) === id);
      if (current < 0) return;
      const [moved] = target.ids.splice(current, 1);
      const insertAt = pos > current ? pos - 1 : pos;
      target.ids.splice(insertAt, 0, moved);
      draft.dirtyGroups.add(targetGroupIndex);
      renderDetail();
      return;
    }

    // 从来源取出（未分组或另一组）
    let originId = null;
    if (fromGroup === null) {
      const idx = draft.unassigned.findIndex(item => String(item) === id);
      if (idx < 0) return;
      draft.unassigned.splice(idx, 1);
    } else {
      const source = draft.groups[fromGroup];
      if (!source) return;
      const idx = source.ids.findIndex(item => String(item) === id);
      if (idx < 0) return;
      source.ids.splice(idx, 1);
      originId = fromGroup;
      draft.dirtyGroups.add(fromGroup);
    }

    if (target.ids.length < draft.capacity) {
      target.ids.splice(pos, 0, id);
    } else {
      // 目标组已满员：与落点位置原学生交换；末尾则与末尾学生交换
      const swapIndex = Math.min(pos, target.ids.length - 1);
      const displaced = target.ids[swapIndex];
      target.ids[swapIndex] = id;
      if (originId === null || !draft.groups[originId]) {
        draft.unassigned.push(displaced);
      } else {
        const origin = draft.groups[originId];
        origin.ids.splice(Math.min(Math.max(fromPosition, 0), origin.ids.length), 0, displaced);
      }
    }
    draft.dirtyGroups.add(targetGroupIndex);
    renderDetail();
  }

  function addGroup() {
    if (!draft) return;
    const maxGroup = draft.baseEntries.reduce((max, entry) => Math.max(max, Number(entry.groupNumber) || 1), 0);
    draft.groups.push({
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      grade: null,
      groupNumber: Math.max(maxGroup, draft.groups.length) + 1,
      round: draft.venueKey === 'track' ? 'final' : 'field',
      ids: [],
    });
    draft.dirtyGroups.add(draft.groups.length - 1);
    renderDetail();
  }

  /** 当前项目自动分组：默认复用赛事设置，也接受自动编排配置弹窗传入的参数；只改草稿不落库 */
  function autoArrangeCurrent(options = null) {
    if (!draft) return;
    const meetData = ctx.getMeetData() || {};
    const settings = ctx.getSettings() || {};
    const athletes = athleteById();
    const eventName = String(draft.key).split('|')[0];
    const maxCapacity = capacityOf(settings, draft.venueKey, eventName, meetData);
    const requestedSize = Number(options?.groupSize);
    const capacity = Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.max(1, Math.min(maxCapacity, Math.floor(requestedSize)))
      : maxCapacity;
    draft.capacity = capacity;
    const rules = {
      spreadByUnit: options?.spreadByUnit !== undefined ? Boolean(options.spreadByUnit) : settings.spreadByUnit !== false,
      balanceGroups: options?.balanceGroups !== undefined ? Boolean(options.balanceGroups) : settings.balanceGroups !== false,
      gradeRandom: options?.gradeRandom !== undefined ? Boolean(options.gradeRandom) : Boolean(settings.gradeRandom),
      randomizeWithinGrade: false,
      exactCapacity: capacity,
    };
    const order = String(options?.order || (rules.gradeRandom ? 'grade-asc' : 'mixed'));
    const position = String(options?.position || 'lane');
    rules.randomizeWithinGrade = rules.gradeRandom || position === 'random';
    const random = E().createRandom(settings.randomSeed);
    let grouped;
    if (order === 'grade-asc' || order === 'grade-desc') {
      // 按年级组顺序：各年级独立分组，低→高或高→低排列
      const byGrade = new Map();
      draft.allIds.forEach(id => {
        const grade = Number(athletes.get(String(id))?.grade) || 0;
        if (!byGrade.has(grade)) byGrade.set(grade, []);
        byGrade.get(grade).push(id);
      });
      const grades = [...byGrade.keys()].sort((a, b) => a - b);
      if (order === 'grade-desc') grades.reverse();
      grouped = [];
      grades.forEach(grade => {
        E().groupAthletesRandomly(byGrade.get(grade), capacity, meetData, rules, random)
          .forEach(ids => grouped.push({ ids, grade: grade || null }));
      });
    } else {
      // 跨年级混合：全部报名学生一起随机分组
      grouped = E().groupAthletesRandomly(draft.allIds, capacity, meetData, rules, random)
        .map(ids => ({ ids, grade: 0 }));
    }
    if (!grouped.length && draft.allIds.length) {
      grouped = [{ ids: [...draft.allIds], grade: null }];
    }
    draft.groups = grouped.map((item, index) => ({
      id: `manual-${Date.now()}-${index}-${Math.random().toString(36).slice(2)}`,
      grade: item.grade,
      groupNumber: index + 1,
      round: draft.venueKey === 'track' ? 'final' : 'field',
      ids: item.ids,
    }));
    draft.unassigned = [];
    draft.dirtyGroups = new Set(draft.groups.map((_, index) => index));
    renderDetail();
  }

  function saveDetail() {
    if (!draft) return false;
    const entries = (ctx.getEntries() || []).map(item => ({ ...item }));
    const others = entries.filter(entry => projectKeyOf(entry) !== draft.key);
    const sample = draft.baseEntries[0] || eligibleAthletes(draft.key, ctx.getMeetData() || {})[0];
    const [eventName, genderGroup] = draft.key.split('|');
    const venue = E().venueByKey(draft.venueKey);
    const athletes = athleteById();
    const keepTime = entry => ({
      startAt: entry.startAt || '', dateKey: entry.dateKey || '', dayIndex: entry.dayIndex ?? null,
      timePlanned: Boolean(entry.timePlanned), sessionLabel: entry.sessionLabel || '',
      durationMinutes: entry.durationMinutes, checkinMinutes: entry.checkinMinutes,
    });
    const built = draft.groups.map((group, index) => {
      const template = draft.baseEntries.find(entry => entry.id === group.id) || sample || {};
      const grade = group.grade || Number(athletes.get(String(group.ids[0]))?.grade)
        || template.grade || 0;
      return {
        ...template,
        ...keepTime(template),
        id: group.id || `manual-${Date.now()}-${index}`,
        eventKey: template.eventKey || `${grade}|${genderGroup}|${String(eventName).trim().toLowerCase()}`,
        eventName,
        genderGroup,
        grade,
        eventType: draft.venueKey === 'track' ? 'track' : 'field',
        venueKey: draft.venueKey,
        venue: template.venue || venue.name,
        round: group.round || (draft.venueKey === 'track' ? 'final' : 'field'),
        groupNumber: group.groupNumber || index + 1,
        participantIds: [...group.ids],
        lane: draft.venueKey === 'track' ? group.ids.map((_, pos) => pos + 1) : [],
        groupSize: group.ids.length,
        fieldOrderMode: template.fieldOrderMode || '',
      };
    }).filter(entry => entry.participantIds.length > 0 || draft.groups.length === 1);

    const nextEntries = [...others, ...built].map((entry, index) => ({ ...entry, orderSeq: index + 1 }));
    if (!ctx.persist(nextEntries, ctx.getSettings())) return false;
    closeDetail();
    return true;
  }

  function clearDragHighlight() {
    document.querySelectorAll('.ma-drop-over').forEach(el => el.classList.remove('ma-drop-over'));
  }

  function bindDelegatedEvents() {
    if (delegated || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    delegated = true;
    document.addEventListener('dragstart', event => {
      const node = event.target?.closest?.('[data-ma-drag="athlete"]');
      if (!node || !draft) return;
      dragState = {
        athleteId: node.dataset.athleteId,
        fromGroup: node.dataset.fromGroup,
        fromPosition: Number(node.dataset.fromPosition),
      };
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragState.athleteId);
      }
      node.classList.add('ma-dragging');
    });
    document.addEventListener('dragover', event => {
      if (!draft) return;
      const zone = event.target?.closest?.('[data-ma-drop-unassigned], [data-ma-drop-group]');
      if (!zone) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      clearDragHighlight();
      zone.classList.add('ma-drop-over');
    });
    document.addEventListener('dragleave', event => {
      const zone = event.target?.closest?.('[data-ma-drop-unassigned], [data-ma-drop-group]');
      if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('ma-drop-over');
    });
    document.addEventListener('drop', event => {
      if (!draft) return;
      const unassigned = event.target?.closest?.('[data-ma-drop-unassigned]');
      const groupZone = event.target?.closest?.('[data-ma-drop-group]');
      if (!unassigned && !groupZone) return;
      event.preventDefault();
      clearDragHighlight();
      const drag = dragState || (event.dataTransfer?.getData('text/plain')
        ? { athleteId: event.dataTransfer.getData('text/plain'), fromGroup: 'unassigned', fromPosition: -1 }
        : null);
      if (!drag) return;
      if (unassigned) applyDrop(drag, null, -1);
      else applyDrop(drag, Number(groupZone.dataset.maDropGroup), Number(groupZone.dataset.maDropPos));
      dragState = null;
    });
    document.addEventListener('dragend', () => {
      clearDragHighlight();
      document.querySelectorAll('.ma-dragging').forEach(el => el.classList.remove('ma-dragging'));
      dragState = null;
    });
  }

  return {
    configure, projectKeyOf, projectTitleOf, renderVenueProjectBooks,
    openDetail, closeDetail, saveDetail, addGroup, autoArrangeCurrent, applyDrop,
    openAutoArrangeModal, closeAutoArrangeModal, submitAutoArrangeForm,
    getDraft: () => draft,
  };
})();

globalThis.ManualArrange = ManualArrange;
