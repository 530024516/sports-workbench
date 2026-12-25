/**
 * 移动端扫码报名（meet-mobile.html）
 *
 * 轻量页面：不加载后台导航；仅凭 meet + token 校验加载当前赛事；
 * 所有数据通过 MeetModel / Store 写入 pe_sports_meet_v1，前端用共享规则校验，
 * 云端模式下提交到 /api/meet-mobile/submit 由服务端二次校验并权威写入。
 */
(function (global) {
  'use strict';

  const KEY = 'pe_sports_meet_v1';
  const state = {
    params: {}, meet: null, token: null, unitId: '', scopeEvent: null,
    cloudMode: false, showAll: false, loaded: false, cloudLoaded: false,
    existingAthleteId: '', selected: new Set(),
    registeredEventIds: new Set(), submitted: null,
  };

  function $(id) { return document.getElementById(id); }
  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }
  const R = () => global.MeetMobileRules;

  function toast(message) {
    const el = $('mmToast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => { el.hidden = true; }, 3200);
  }

  function showError(message) {
    const el = $('mmError');
    if (!el) return toast(message);
    el.textContent = message;
    el.hidden = false;
    el.scrollIntoView?.({ block: 'nearest' });
  }

  function clearError() {
    const el = $('mmError');
    if (el) { el.textContent = ''; el.hidden = true; }
  }

  function renderErrorScreen(title, detail, retry = false) {
    state.loaded = false;
    $('mmApp').innerHTML = `
      <div class="mm-error-screen">
        <h1>${escapeHTML(title)}</h1>
        <p>${escapeHTML(detail)}</p>
        ${retry ? '<button class="mm-btn mm-btn-primary mm-retry-btn" type="button" id="mmRetryBtn">重试</button>' : ''}
      </div>`;
    $('mmRetryBtn')?.addEventListener('click', () => boot());
  }

  function currentMeetFromStore() {
    const container = Store.read(KEY, null);
    const id = state.params.meet;
    if (!container) return null;
    if (Array.isArray(container.meets)) {
      return container.meets.find(m => String(m?.id) === String(id)) || null;
    }
    return String(container.id || '') === String(id) ? container : null;
  }

  /** 若同一 token 属于容器内另一场赛事，给出更明确的「赛事不匹配」提示 */
  function isOtherMeetToken(token) {
    const container = Store.read(KEY, null);
    const meets = Array.isArray(container?.meets) ? container.meets : [];
    return meets.some(m => String(m?.id) !== String(state.params.meet)
      && (Array.isArray(m?.qrTokens) ? m.qrTokens : []).some(t => String(t?.token) === String(token)));
  }

  function tokenErrorScreen(check) {
    if (check.code === 'TOKEN_INVALID' && isOtherMeetToken(state.params.token)) {
      return renderErrorScreen('赛事不匹配', '这是其他赛事的二维码，不能用于当前赛事报名，请重新获取本届二维码');
    }
    return renderErrorScreen(check.code === 'CLOSED' ? '报名已截止' : '二维码已失效', check.error);
  }

  function loadMeet(force = false) {
    const params = new URLSearchParams(global.location?.search || '');
    state.params = {
      meet: R().decodeQrToken(params.get('meet')),
      unit: R().decodeQrToken(params.get('unit')),
      event: R().decodeQrToken(params.get('event')),
      token: R().decodeQrToken(params.get('token')),
    };
    if (!state.params.meet) return renderErrorScreen('二维码无效', '缺少赛事信息，请向管理员重新获取二维码');
    // 只有云端 pe_sports_meet_v1 已确认加载，才允许校验 token；否则一律是网络/加载问题
    if (!state.cloudLoaded) {
      return renderErrorScreen('网络异常，数据加载失败', '暂时无法连接云端获取报名数据，请检查网络后重试', true);
    }
    const meet = currentMeetFromStore();
    if (!meet) {
      return renderErrorScreen('未找到该赛事', '二维码与当前系统赛事不匹配，请重新扫码或联系管理员');
    }
    state.meet = meet;
    state.cloudMode = Store.mode === 'supabase' || Store.cloudState === 'on';

    if (!R().isQrEnabled(meet)) {
      return renderErrorScreen('报名已截止', '管理员已关闭本届运动会扫码报名，如需报名请联系管理员');
    }
    const check = R().findQrToken(meet, state.params.token, state.params.meet, {
      unitId: state.params.unit, eventId: state.params.event,
    });
    if (!check.ok) return tokenErrorScreen(check);
    // 已渲染表单时，同步回调只做截止/失效校验，不重绘（避免清空正在填写的内容）
    if (state.loaded && force !== true && !state.submitted) {
      state.token = check.token;
      return;
    }
    state.token = check.token;

    let unitId = check.token.kind === 'unit' ? String(check.token.unitId || '') : state.params.unit;
    if (unitId && !R().findUnit(meet, unitId)) {
      return renderErrorScreen('单位不存在', '二维码对应的单位/班级已不存在，请重新获取二维码');
    }
    state.unitId = unitId;
    if (check.token.kind === 'event') {
      const ev = R().findEventById(meet, check.token.eventId);
      if (!ev) return renderErrorScreen('项目不存在', '二维码对应的项目已不存在，请重新获取二维码');
      state.scopeEvent = ev;
      state.selected = new Set([ev.name]);
    } else state.scopeEvent = null;
    state.loaded = true;
    renderForm();
  }

  function unitName(meet, unitId) {
    const unit = R().findUnit(meet, unitId);
    return unit ? unit.name : '';
  }

  function athletesOfUnit(meet, unitId) {
    const unit = R().findUnit(meet, unitId);
    const units = R().getUnits(meet);
    return (Array.isArray(meet.athletes) ? meet.athletes : []).filter(a => {
      if (!unit) return true;
      const u = R().unitOfAthlete(meet, a, units);
      return u && String(u.id) === String(unit.id);
    });
  }

  function registeredEventsOf(meet, athlete) {
    const events = R().getMeetEvents(meet);
    const ids = new Set();
    (Array.isArray(meet.registrations) ? meet.registrations : []).forEach(reg => {
      if (!athlete || String(reg.athleteId) !== String(athlete.id)) return;
      const parsed = R().normalizeRegistrationProject(reg, events);
      if (parsed.event) ids.add(String(parsed.event.id));
    });
    return ids;
  }

  function renderForm() {
    const meet = state.meet;
    const unit = R().findUnit(meet, state.unitId);
    const units = R().getUnits(meet);
    const isUnitCode = state.token.kind === 'unit';
    const unitAthletes = athletesOfUnit(meet, state.unitId);

    $('mmApp').innerHTML = `
      <header class="mm-header">
        <h1 class="mm-header-title">${escapeHTML(meet.name)}</h1>
        <p class="mm-header-sub">扫码报名 · ${escapeHTML(unit ? unit.name : '全校通用')}</p>
      </header>
      ${state.scopeEvent ? `<div class="mm-scope-note">本项目二维码仅可报名「${escapeHTML(state.scopeEvent.name)}」</div>` : ''}
      <div id="mmError" class="mm-error" hidden></div>
      <section class="mm-card">
        <h2 class="mm-card-title">① 单位 / 班级</h2>
        <div class="mm-field">
          ${isUnitCode ? `
            <input class="mm-input" id="mmUnit" value="${escapeHTML(unit?.name || '')}" readonly>
          ` : `
            <select class="mm-select" id="mmUnit">
              <option value="">请选择单位 / 班级</option>
              ${units.map(u => `<option value="${escapeHTML(u.id)}"${String(u.id) === String(state.unitId) ? ' selected' : ''}>${escapeHTML(u.name)}</option>`).join('')}
            </select>
          `}
        </div>
      </section>
      <section class="mm-card">
        <h2 class="mm-card-title">② 运动员信息</h2>
        <div class="mm-field">
          <label for="mmExisting">从本班已有运动员选择（可选）</label>
          <select class="mm-select" id="mmExisting">
            <option value="">＋ 新增运动员</option>
            ${unitAthletes.map(a => `<option value="${escapeHTML(a.id)}"${String(a.id) === String(state.existingAthleteId) ? ' selected' : ''}>${escapeHTML(a.name)}（${a.gender === 'female' ? '女' : '男'}）</option>`).join('')}
          </select>
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label for="mmName">姓名 *</label>
            <input class="mm-input" id="mmName" placeholder="请输入姓名" autocomplete="off">
          </div>
          <div class="mm-field">
            <label for="mmGender">性别 *</label>
            <select class="mm-select" id="mmGender">
              <option value="">请选择</option>
              <option value="male">男</option>
              <option value="female">女</option>
            </select>
          </div>
        </div>
        <div class="mm-row">
          <div class="mm-field">
            <label for="mmStudentNo">学号 / 号码（选填）</label>
            <input class="mm-input" id="mmStudentNo" placeholder="选填">
          </div>
          <div class="mm-field">
            <label for="mmClassName">班级</label>
            <input class="mm-input" id="mmClassName" value="${escapeHTML(unit?.name || '')}">
          </div>
        </div>
      </section>
      <section class="mm-card">
        <h2 class="mm-card-title">③ 报名项目</h2>
        <div class="mm-toolbar">
          <label class="mm-check-inline"><input type="checkbox" id="mmShowAll"${state.showAll ? ' checked' : ''}> 查看全部项目</label>
          <span class="mm-hint" id="mmLimitHint"></span>
        </div>
        <div id="mmEvents" class="mm-events"></div>
      </section>
      <div class="mm-footer">
        <div class="mm-footer-inner">
          <button class="mm-btn mm-btn-secondary" type="button" id="mmViewUnit">本班已报</button>
          <button class="mm-btn mm-btn-primary" type="button" id="mmSubmit">提交报名</button>
        </div>
      </div>`;

    $('mmUnit')?.addEventListener('change', event => {
      state.unitId = event.target.value;
      state.existingAthleteId = '';
      state.selected = new Set(state.scopeEvent ? [state.scopeEvent.name] : []);
      state.registeredEventIds = new Set();
      renderForm();
    });
    $('mmExisting')?.addEventListener('change', event => {
      const id = event.target.value;
      state.existingAthleteId = id;
      state.registeredEventIds = new Set();
      const athlete = (state.meet.athletes || []).find(a => String(a.id) === String(id));
      if (athlete) {
        $('mmName').value = athlete.name || '';
        $('mmGender').value = athlete.gender === 'female' ? 'female' : 'male';
        $('mmStudentNo').value = athlete.studentNo || athlete.bib || '';
        $('mmClassName').value = athlete.className || unitName(state.meet, state.unitId);
        state.registeredEventIds = registeredEventsOf(state.meet, athlete);
        state.selected = new Set(state.scopeEvent ? [state.scopeEvent.name] : []);
      } else {
        $('mmName').value = '';
        $('mmGender').value = '';
        $('mmStudentNo').value = '';
        $('mmClassName').value = unitName(state.meet, state.unitId);
      }
      clearError();
      renderEvents();
    });
    $('mmShowAll')?.addEventListener('change', event => {
      state.showAll = event.target.checked;
      renderEvents();
    });
    $('mmSubmit')?.addEventListener('click', submit);
    $('mmViewUnit')?.addEventListener('click', showUnitRegistrations);

    renderEvents();
  }

  function renderEvents() {
    const box = $('mmEvents');
    if (!box) return;
    const meet = state.meet;
    const rules = R().getRules(meet);
    const unit = R().findUnit(meet, state.unitId);
    let events = R().getMeetEvents(meet);
    if (state.scopeEvent) events = events.filter(e => String(e.id) === String(state.scopeEvent.id));
    const gender = $('mmGender')?.value || '';
    if (!state.showAll && gender && gender !== 'mixed') {
      events = events.filter(e => R().projectMatchesGender(e, gender));
    }
    const athlete = state.existingAthleteId
      ? (meet.athletes || []).find(a => String(a.id) === String(state.existingAthleteId)) : null;
    const existingPersonal = athlete
      ? (meet.registrations || []).filter(reg => {
        if (String(reg.athleteId) !== String(athlete.id)) return false;
        const parsed = R().normalizeRegistrationProject(reg, R().getMeetEvents(meet));
        return Boolean(parsed.event && parsed.event.participation !== 'team');
      }).length : 0;
    const selectedPersonal = [...state.selected].filter(name => {
      const ev = R().getMeetEvents(meet).find(e => e.name === name);
      return ev && ev.participation !== 'team';
    }).length;
    const hint = $('mmLimitHint');
    if (hint) hint.textContent = `每人限报 ${rules.maxEventsPerPerson} 项个人项目（接力/集体不占名额）`;

    box.innerHTML = events.map(event => {
      const quota = R().computeQuota(meet, event, unit, athlete);
      const isTeam = event.participation === 'team';
      const already = Boolean(event.id && state.registeredEventIds.has(String(event.id)));
      const checked = state.selected.has(event.name);
      const disabled = isTeam || quota.full || already;
      const genderNote = !state.showAll && event.gender !== 'mixed'
        ? ` · 仅${event.gender === 'female' ? '女子' : '男子'}` : '';
      const typeLabel = event.type === 'field' ? '田赛' : '径赛';
      const quotaText = isTeam ? `仅单位报名/队伍报名 · 限 ${quota.limit} 队`
        : `${quota.full ? '已满' : `剩余 ${quota.remaining} 人`} · 限 ${quota.limit} 人`;
      const statusBadge = already ? '<span class="mm-event-badge">已报名</span>'
        : (isTeam ? '<span class="mm-event-badge">仅单位报名</span>' : '');
      return `
        <label class="mm-event${checked ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}">
          <input type="checkbox" data-event="${escapeHTML(event.name)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>
          <div class="mm-event-main">
            <div class="mm-event-name">${escapeHTML(event.name)}${statusBadge}</div>
            <div class="mm-event-meta">${typeLabel} · ${isTeam ? '团队/接力' : '个人'}${genderNote}</div>
            <div class="mm-event-quota${quota.full ? ' mm-event-full' : ''}">${quotaText}</div>
          </div>
        </label>`;
    }).join('') || '<p class="mm-hint">当前性别筛选下暂无可报名项目，可勾选「查看全部项目」</p>';

    box.onchange = event => {
      const input = event.target.closest?.('input[data-event]');
      if (!input) return;
      const name = input.getAttribute('data-event');
      const ev = R().getMeetEvents(meet).find(e => e.name === name);
      const currentPersonal = [...state.selected].filter(n => {
        const selectedEvent = R().getMeetEvents(meet).find(e => e.name === n);
        return selectedEvent && selectedEvent.participation !== 'team';
      }).length;
      if (input.checked && ev && ev.participation !== 'team'
        && existingPersonal + currentPersonal + 1 > rules.maxEventsPerPerson) {
        input.checked = false;
        const names = [...state.selected].concat([name]);
        showError(`每人限报 ${rules.maxEventsPerPerson} 项个人项目（已选：${names.join('、')}），接力/集体项目不占名额`);
        return;
      }
      clearError();
      if (input.checked) state.selected.add(name);
      else state.selected.delete(name);
      renderEvents();
    };
  }

  function showUnitRegistrations() {
    const meet = state.meet;
    const unit = R().findUnit(meet, state.unitId);
    const units = R().getUnits(meet);
    const events = R().getMeetEvents(meet);
    const athleteById = new Map((meet.athletes || []).map(a => [String(a.id), a]));
    const rows = (meet.registrations || []).filter(reg => {
      const a = reg.athleteId ? athleteById.get(String(reg.athleteId)) : null;
      const u = R().unitOfAthlete(meet, a || reg, units);
      return unit && u && String(u.id) === String(unit.id);
    });
    const names = rows.map(reg => {
      const parsed = R().normalizeRegistrationProject(reg, events);
      const a = reg.athleteId ? athleteById.get(String(reg.athleteId)) : null;
      return `${a?.name || '未知'}：${parsed.name}`;
    });
    toast(names.length ? `本班已报 ${rows.length} 项：${names.slice(0, 6).join('；')}${names.length > 6 ? '…' : ''}` : '本班暂无报名记录');
  }

  function payloadFromForm() {
    return {
      meetId: state.params.meet,
      token: state.params.token,
      unitId: state.unitId,
      eventId: state.params.event || '',
      athlete: {
        id: state.existingAthleteId || '',
        name: $('mmName')?.value || '',
        gender: $('mmGender')?.value || '',
        studentNo: $('mmStudentNo')?.value || '',
        className: $('mmClassName')?.value || unitName(state.meet, state.unitId),
      },
      eventNames: [...state.selected],
    };
  }

  async function submit() {
    clearError();
    // 每次提交前用当前数据重新校验开关与 token 状态
    const fresh = currentMeetFromStore() || state.meet;
    state.meet = fresh;
    const payload = payloadFromForm();
    const verdict = R().validateSubmission(fresh, payload);
    if (!verdict.ok) {
      showError(verdict.error);
      if (verdict.code === 'TOKEN_INVALID' || verdict.code === 'CLOSED' || verdict.code === 'MEET_MISMATCH') {
        renderErrorScreen(verdict.code === 'CLOSED' ? '报名已截止' : '二维码已失效',
          verdict.code === 'TOKEN_INVALID' && isOtherMeetToken(state.params.token)
            ? '这是其他赛事的二维码，不能用于当前赛事报名，请重新获取本届二维码' : verdict.error);
      }
      return;
    }

    let savedContainer = null;
    let savedMeta = null;
    if (state.cloudMode) {
      try {
        const response = await fetch('/api/meet-mobile/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.ok === false) {
          if (data.stale) {
            await Store.sync();
            return showError(data.error || '数据已被其他设备更新，请刷新后重新提交');
          }
          if (!data.fallback) {
            showError(data.error || '提交失败，请检查后重试');
            return;
          }
        } else if (data.ok === true) {
          savedContainer = data.container;
          savedMeta = data.meta;
        }
      } catch (error) {
        showError(`网络异常，报名未提交：${error?.message || error}`);
        return;
      }
    }

    try {
      if (savedContainer) {
        Store.applyCloudConfirmedWrite(KEY, savedContainer, savedMeta);
      } else {
        const nextMeet = R().applySubmission(fresh, verdict);
        MeetModel.patchCurrent(nextMeet);
      }
    } catch (error) {
      showError(`保存失败，表单内容已保留：${error?.message || error}`);
      return;
    }

    state.submitted = {
      athlete: verdict.athlete,
      unit: verdict.unit,
      events: verdict.registrations.map(r => r.eventName),
    };
    renderSuccess();
    toast('报名提交成功');
  }

  function renderSuccess() {
    const info = state.submitted;
    $('mmApp').innerHTML = `
      <header class="mm-header">
        <h1 class="mm-header-title">${escapeHTML(state.meet.name)}</h1>
        <p class="mm-header-sub">扫码报名 · ${escapeHTML(info.unit.name)}</p>
      </header>
      <section class="mm-card mm-success">
        <div class="mm-success-icon">✅</div>
        <h2>报名成功</h2>
        <p class="mm-hint">已为「${escapeHTML(info.athlete.name)}」保存报名信息</p>
        <div class="mm-summary">
          <p><strong>运动员：</strong>${escapeHTML(info.athlete.name)}（${info.athlete.gender === 'female' ? '女' : '男'}）</p>
          <p><strong>单位/班级：</strong>${escapeHTML(info.unit.name)}</p>
          <p><strong>报名项目：</strong>${escapeHTML(info.events.join('、'))}</p>
        </div>
        <div class="mm-summary-actions">
          <button class="mm-btn mm-btn-primary" type="button" id="mmAddNext">继续添加下一位</button>
          <button class="mm-btn mm-btn-secondary" type="button" id="mmBackUnit">返回本班</button>
        </div>
      </section>`;
    $('mmAddNext')?.addEventListener('click', () => {
      state.meet = currentMeetFromStore() || state.meet;
      state.existingAthleteId = '';
      state.selected = new Set(state.scopeEvent ? [state.scopeEvent.name] : []);
      state.registeredEventIds = new Set();
      state.submitted = null;
      renderForm();
    });
    $('mmBackUnit')?.addEventListener('click', () => {
      state.meet = currentMeetFromStore() || state.meet;
      state.submitted = null;
      renderForm();
      showUnitRegistrations();
    });
  }

  /** 微信内置浏览器提示：点击右上角在浏览器中打开，不影响正常浏览器 */
  function wechatNotice() {
    const ua = String(global.navigator?.userAgent || '');
    if (!/MicroMessenger/i.test(ua)) return;
    const bar = document.createElement('div');
    bar.className = 'mm-wechat-bar';
    bar.textContent = '请点击右上角「···」在浏览器中打开，以获得更好的报名体验';
    document.body.insertBefore(bar, document.body.firstChild);
  }

  /** 轻量骨架屏：绝不弹全屏「正在从云端同步数据…」 */
  function renderSkeleton() {
    const app = $('mmApp');
    if (!app) return;
    app.innerHTML = `
      <div class="mm-skeleton" aria-label="正在加载报名信息">
        <div class="mm-skeleton-bar mm-skeleton-title"></div>
        <div class="mm-skeleton-card">
          <div class="mm-skeleton-bar"></div><div class="mm-skeleton-bar short"></div>
        </div>
        <div class="mm-skeleton-card">
          <div class="mm-skeleton-bar"></div><div class="mm-skeleton-bar"></div><div class="mm-skeleton-bar short"></div>
        </div>
        <div class="mm-skeleton-tip">正在加载报名信息…</div>
      </div>`;
  }

  /** 裸域统一到规范域名并保留 meet/token 等参数，避免扫码后 308 重定向异常 */
  function canonicalizeLocation() {
    try {
      const origin = String(global.location?.origin || '');
      const canonical = R().canonicalOrigin(origin);
      if (canonical && canonical !== origin) {
        const target = canonical + (global.location?.pathname || '/meet-mobile.html') + (global.location?.search || '');
        global.location.replace(target);
        return true;
      }
    } catch (error) { /* 忽略 */ }
    return false;
  }

  async function boot() {
    if (canonicalizeLocation()) return;
    wechatNotice();
    renderSkeleton();
    state.cloudLoaded = false;
    state.loaded = false;
    const result = await Store.bootstrapMeetMobile({ timeout: 18000, retries: 2 });
    if (!result.ok || !result.cloudLoaded) {
      return renderErrorScreen('网络异常，数据加载失败', '暂时无法连接云端获取报名数据，请检查网络后重试', true);
    }
    state.cloudLoaded = true;
    loadMeet();
  }

  global.MeetMobile = { loadMeet, submit, state, renderForm, renderEvents, payloadFromForm, boot };
  /* 云端数据就绪后，若管理员在别的设备关闭开关或失效 token，store:sync 仅做校验不重绘表单 */
  Store.onReady(() => {
    if (state.cloudLoaded && state.loaded && !state.submitted) loadMeet();
  });
  boot();
})(typeof window !== 'undefined' ? window : globalThis);
