/**
 * 管理员端【扫码报名】二维码面板
 *
 * token 存入当前赛事 meet.qrTokens，随 pe_sports_meet_v1 同步；
 * 使用本地 lib/qrcode.min.js 生成二维码，不依赖外部图片接口。
 */
(function (global) {
  'use strict';

  const state = {
    open: false,
    mode: 'all',              // all | unit | event
    selectedUnits: new Set(),
    selectedEvents: new Set(),
    items: [],                // [{ token, kind, unitId, eventId, label, url, png }]
  };

  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]);
  }

  function getMeet() {
    return typeof MeetModel !== 'undefined' ? MeetModel.getCurrentMeet() : null;
  }

  function toast(message, type = 'success') {
    if (typeof showToast === 'function') showToast(message, type);
  }

  function makeToken() {
    if (typeof MeetMobileRules !== 'undefined' && MeetMobileRules.makeToken) return MeetMobileRules.makeToken();
    const bytes = typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto.getRandomValues(new Uint8Array(16)) : null;
    return bytes ? Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  }

  function scopeKey(scope) {
    return `${scope.kind || ''}|${String(scope.unitId || '')}|${String(scope.eventId || '')}`;
  }

  function sameScope(token, scope) {
    return String(token.kind || '') === String(scope.kind || '')
      && String(token.unitId || '') === String(scope.unitId || '')
      && String(token.eventId || '') === String(scope.eventId || '');
  }

  function activeToken(meet, scope) {
    const tokens = Array.isArray(meet.qrTokens) ? meet.qrTokens : [];
    return tokens.find(t => t && t.active !== false && sameScope(t, scope)) || null;
  }

  /** 生成/刷新指定范围 token：同范围旧 token 全部失效 */
  function issueToken(scope, forceNew = false) {
    const meet = getMeet();
    if (!meet) throw new Error('请先创建或选择一场赛事');
    const tokens = Array.isArray(meet.qrTokens) ? meet.qrTokens.map(t => ({ ...t })) : [];
    const existing = activeToken(meet, scope);
    if (existing && !forceNew) return existing;
    const now = new Date().toISOString();
    tokens.forEach(t => { if (sameScope(t, scope)) { t.active = false; t.revokedAt = now; } });
    const token = {
      token: makeToken(),
      kind: scope.kind,
      unitId: String(scope.unitId || ''),
      eventId: String(scope.eventId || ''),
      label: String(scope.label || ''),
      createdAt: now,
      active: true,
    };
    tokens.push(token);
    MeetModel.patchCurrent({ qrTokens: tokens });
    return token;
  }

  function invalidateToken(tokenValue) {
    const meet = getMeet();
    if (!meet) return;
    const tokens = (meet.qrTokens || []).map(t => String(t.token) === String(tokenValue)
      ? { ...t, active: false, revokedAt: new Date().toISOString() } : { ...t });
    MeetModel.patchCurrent({ qrTokens: tokens });
    toast('旧二维码已失效，请重新生成');
  }

  function setEnabled(enabled) {
    const meet = getMeet();
    if (!meet) return;
    MeetModel.patchCurrent({ qrRegistrationEnabled: Boolean(enabled) });
    toast(enabled ? '已开启扫码报名' : '已截止扫码报名，扫码页将无法提交');
  }

  /** 全站唯一的扫码 URL 构造函数：一律输出含当前 origin 的完整绝对 URL */
  function buildMobileUrl(meetId, token, scope = {}, explicitOrigin = '') {
    const origin = explicitOrigin || global.location?.origin || '';
    if (typeof MeetMobileRules !== 'undefined' && MeetMobileRules.buildMobileUrl) {
      return MeetMobileRules.buildMobileUrl(meetId, token, scope, origin);
    }
    const base = String(origin).trim().replace(/\/+$/, '');
    const parts = [
      `meet=${encodeURIComponent(String(meetId || ''))}`,
      `token=${encodeURIComponent(String(token || ''))}`,
    ];
    if (scope.unitId) parts.push(`unit=${encodeURIComponent(String(scope.unitId))}`);
    if (scope.eventId) parts.push(`event=${encodeURIComponent(String(scope.eventId))}`);
    return `${base}/meet-mobile.html?${parts.join('&')}`;
  }

  function buildUrl(meetId, token, scope) {
    return buildMobileUrl(meetId, typeof token === 'string' ? token : (token?.token || ''), scope);
  }

  /** 本地 localhost / 非 https 环境提示：手机扫 localhost 打不开，需换成线上域名或局域网 IP 重新生成 */
  function originNotice() {
    const origin = String(global.location?.origin || '');
    const isHttps = /^https:\/\//i.test(origin);
    const isLocalHost = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i.test(origin);
    if (isHttps && !isLocalHost) return '';
    if (isLocalHost) {
      return '当前为 localhost 本地环境：手机无法扫码访问 localhost。测试请在手机上用线上域名，或把 localhost 换成电脑局域网 IP（同一 Wi-Fi）后重新生成二维码；正式二维码须在线上域名（https://yingzblog.eu.org）生成。';
    }
    return '当前为 http 非加密环境：手机扫码或部分浏览器可能拦截。正式二维码请在线上 https 域名（https://yingzblog.eu.org）重新生成。';
  }

  function renderInto(container, url) {
    if (typeof QRCode === 'undefined') {
      container.innerHTML = '<div class="qr-error">二维码组件未加载</div>';
      return null;
    }
    container.innerHTML = '';
    const qr = new QRCode(container, {
      text: url, width: 168, height: 168,
      correctLevel: QRCode.CorrectLevel.M,
    });
    return qr;
  }

  function pngOf(container) {
    const canvas = container?.querySelector('canvas');
    return canvas ? canvas.toDataURL('image/png') : '';
  }

  function downloadPng(index) {
    const item = state.items[index];
    if (!item) return;
    const png = item.png || pngOf(document.getElementById(`qrCanvas-${index}`));
    if (!png) { toast('二维码尚未生成，请稍后重试', 'error'); return; }
    const link = document.createElement('a');
    link.href = png;
    link.download = `扫码报名_${String(item.label || '二维码').replace(/[\\/:*?"<>|\s]+/g, '_')}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  function printQrSheet() {
    const meet = getMeet();
    if (!state.items.length) { toast('请先生成二维码', 'error'); return; }
    const cards = state.items.map(item => `
      <div class="qr-print-card">
        <div class="qr-print-meet">${escapeHTML(meet?.name || '运动会')}</div>
        <div class="qr-print-title">${escapeHTML(item.label || '扫码报名')}</div>
        <img src="${item.png}" alt="扫码报名二维码">
        <div class="qr-print-hint">手机扫码填写报名信息</div>
        <div class="qr-print-url">${escapeHTML(item.url)}</div>
      </div>`).join('');
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">
      <title>扫码报名二维码</title>
      <style>
        @page { size: A4 portrait; margin: 12mm; }
        body { font-family: "PingFang SC","Microsoft YaHei",sans-serif; margin: 0; color: #1f2937; }
        .qr-print-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12mm; }
        .qr-print-card { border: 1px solid #d1d5db; border-radius: 8px; padding: 8mm; text-align: center; break-inside: avoid; }
        .qr-print-meet { font-size: 12px; color: #6b7280; }
        .qr-print-title { font-size: 18px; font-weight: 700; margin: 4px 0 8px; }
        .qr-print-card img { width: 42mm; height: 42mm; image-rendering: pixelated; }
        .qr-print-hint { font-size: 12px; color: #6b7280; margin-top: 6px; }
        .qr-print-url { font-size: 9px; color: #9ca3af; margin-top: 4px; word-break: break-all; line-height: 1.4; }
      </style></head><body><div class="qr-print-grid">${cards}</div></body></html>`;
    let frame = document.getElementById('qrPrintFrame');
    if (!frame) {
      frame = document.createElement('iframe');
      frame.id = 'qrPrintFrame';
      frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;';
      document.body.appendChild(frame);
    }
    const doc = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
    doc.open();
    doc.write(html);
    doc.close();
    try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (error) {
      toast('打印被浏览器拦截，请允许弹窗后重试', 'error');
    }
  }

  function scopesForMode(mode) {
    const meet = getMeet();
    if (!meet) return [];
    if (mode === 'unit') {
      const units = typeof MeetMobileRules !== 'undefined' ? MeetMobileRules.getUnits(meet) : (meet.units || []);
      return units.filter(u => state.selectedUnits.has(String(u.id))).map(u => ({
        kind: 'unit', unitId: String(u.id), eventId: '', label: u.name,
      }));
    }
    if (mode === 'event') {
      const events = typeof MeetMobileRules !== 'undefined' ? MeetMobileRules.getMeetEvents(meet) : (meet.events || []);
      return events.filter(e => state.selectedEvents.has(String(e.id))).map(e => ({
        kind: 'event', unitId: '', eventId: String(e.id), label: e.name,
      }));
    }
    return [{ kind: 'all', unitId: '', eventId: '', label: '全校通用码' }];
  }

  function generateCodes(forceNew = false) {
    const meet = getMeet();
    if (!meet) { toast('请先创建或选择一场赛事', 'error'); return []; }
    const scopes = scopesForMode(state.mode);
    if (!scopes.length) {
      toast(state.mode === 'unit' ? '请先勾选至少一个单位/班级' : '请先勾选至少一个项目', 'error');
      return [];
    }
    state.items = scopes.map(scope => {
      const token = issueToken(scope, forceNew);
      return {
        token: token.token, kind: scope.kind,
        unitId: scope.unitId, eventId: scope.eventId,
        label: scope.label,
        url: buildUrl(meet.id, token, scope),
        png: '',
      };
    });
    renderPanel();
    state.items.forEach((item, index) => {
      const container = document.getElementById(`qrCanvas-${index}`);
      renderInto(container, item.url);
      // canvas 需在下一帧读取
      setTimeout(() => { item.png = pngOf(container); }, 0);
    });
    toast(`已生成 ${state.items.length} 个二维码`);
    return state.items;
  }

  function renderPanel() {
    const modal = document.getElementById('qrRegistrationModal');
    if (!modal) return;
    const meet = getMeet();
    const enabled = meet?.qrRegistrationEnabled !== false;
    const units = typeof MeetMobileRules !== 'undefined' ? MeetMobileRules.getUnits(meet || {}) : (meet?.units || []);
    const events = typeof MeetMobileRules !== 'undefined' ? MeetMobileRules.getMeetEvents(meet || {}) : (meet?.events || []);
    const tokens = Array.isArray(meet?.qrTokens) ? meet.qrTokens : [];
    const activeCount = tokens.filter(t => t && t.active !== false).length;

    modal.innerHTML = `
      <div class="qr-modal-backdrop" data-action="qr-close"></div>
      <div class="qr-modal-dialog" role="dialog" aria-modal="true" aria-label="扫码报名">
        <div class="qr-modal-head">
          <div>
            <h2>扫码报名</h2>
            <p class="qr-modal-sub">${escapeHTML(meet?.name || '未选择赛事')} · 当前有效二维码 ${activeCount} 个</p>
          </div>
          <button class="btn btn-secondary btn-sm" type="button" data-action="qr-close">关闭</button>
        </div>
        ${originNotice() ? `<div class="qr-origin-notice">${escapeHTML(originNotice())}</div>` : ''}
        <div class="qr-modal-switch">
          <label class="qr-switch-label">
            <input type="checkbox" id="qrEnabledSwitch"${enabled ? ' checked' : ''}>
            <span>扫码报名开关：${enabled ? '开放中' : '已截止'}</span>
          </label>
          <span class="qr-switch-hint">关闭后扫码页将显示「报名已截止」且不能提交</span>
        </div>
        <div class="qr-modal-tabs" role="tablist">
          <button type="button" class="qr-modal-tab${state.mode === 'all' ? ' active' : ''}" data-action="qr-mode" data-value="all">全校通用码</button>
          <button type="button" class="qr-modal-tab${state.mode === 'unit' ? ' active' : ''}" data-action="qr-mode" data-value="unit">按单位 / 班级</button>
          <button type="button" class="qr-modal-tab${state.mode === 'event' ? ' active' : ''}" data-action="qr-mode" data-value="event">按项目</button>
        </div>
        <div class="qr-modal-body">
          ${state.mode === 'all' ? `
            <div class="qr-scope-note">全校通用码：扫码后可选择任意参赛单位与项目，适合统一张贴或转发。</div>
            <div class="qr-actions-row">
              <button class="btn btn-primary" type="button" data-action="qr-generate">生成通用码</button>
              <button class="btn btn-secondary" type="button" data-action="qr-regenerate">重新生成（旧码失效）</button>
              <button class="btn btn-secondary" type="button" data-action="qr-print">打印二维码页</button>
            </div>` : ''}
          ${state.mode === 'unit' ? `
            <div class="qr-scope-note">可多选单位批量生成，每个二维码只对应一个单位，扫码自动带出班级。</div>
            <div class="qr-check-grid">
              ${units.map(u => `
                <label class="qr-check-item">
                  <input type="checkbox" data-action="qr-unit" value="${escapeHTML(u.id)}"${state.selectedUnits.has(String(u.id)) ? ' checked' : ''}>
                  <span>${escapeHTML(u.name)}</span>
                </label>`).join('') || '<span class="meet-muted">尚未设置单位/班级</span>'}
            </div>
            <div class="qr-actions-row">
              <button class="btn btn-primary" type="button" data-action="qr-generate">批量生成二维码</button>
              <button class="btn btn-secondary" type="button" data-action="qr-select-all-units">全选 / 清空</button>
              <button class="btn btn-secondary" type="button" data-action="qr-print">打印二维码页（A4）</button>
            </div>` : ''}
          ${state.mode === 'event' ? `
            <div class="qr-scope-note">按项目生成：扫码后仅可选择该项目报名。</div>
            <div class="qr-check-grid">
              ${events.map(e => `
                <label class="qr-check-item">
                  <input type="checkbox" data-action="qr-event" value="${escapeHTML(e.id)}"${state.selectedEvents.has(String(e.id)) ? ' checked' : ''}>
                  <span>${escapeHTML(e.name)}</span>
                </label>`).join('') || '<span class="meet-muted">尚未设置项目</span>'}
            </div>
            <div class="qr-actions-row">
              <button class="btn btn-primary" type="button" data-action="qr-generate">批量生成二维码</button>
              <button class="btn btn-secondary" type="button" data-action="qr-print">打印二维码页（A4）</button>
            </div>` : ''}
          ${state.items.length ? `
            <div class="qr-result-grid">
              ${state.items.map((item, index) => `
                <div class="qr-result-card">
                  <div class="qr-result-title">${escapeHTML(item.label)}</div>
                  <div class="qr-canvas" id="qrCanvas-${index}"></div>
                  <div class="qr-result-url" title="${escapeHTML(item.url)}">${escapeHTML(item.url)}</div>
                  <div class="qr-result-actions">
                    <button class="btn btn-secondary btn-sm" type="button" data-action="qr-download" data-index="${index}">下载 PNG</button>
                    <button class="btn btn-secondary btn-sm" type="button" data-action="qr-revoke" data-token="${escapeHTML(item.token)}">失效旧码</button>
                  </div>
                </div>`).join('')}
            </div>` : ''}
        </div>
      </div>`;
    if (typeof Auth !== 'undefined' && Auth.applyAdminUI) Auth.applyAdminUI(modal);
  }

  function openPanel() {
    if (!getMeet()) { toast('请先创建或选择一场赛事', 'error'); return; }
    let modal = document.getElementById('qrRegistrationModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'qrRegistrationModal';
      modal.className = 'qr-modal-root';
      document.body.appendChild(modal);
      modal.addEventListener('click', handleClick);
      modal.addEventListener('change', handleChange);
    }
    state.open = true;
    state.items = [];
    renderPanel();
  }

  function closePanel() {
    state.open = false;
    document.getElementById('qrRegistrationModal')?.remove();
  }

  function handleClick(event) {
    const target = event.target.closest?.('[data-action]');
    if (!target) return;
    const action = target.getAttribute('data-action');
    if (action === 'qr-close') return closePanel();
    if (action === 'qr-mode') { state.mode = target.getAttribute('data-value'); state.items = []; return renderPanel(); }
    if (action === 'qr-select-all-units' || action === 'qr-select-all-events') {
      const key = state.mode === 'unit' ? 'selectedUnits' : 'selectedEvents';
      const meet = getMeet() || {};
      const list = state.mode === 'unit'
        ? (typeof MeetMobileRules !== 'undefined' ? MeetMobileRules.getUnits(meet) : (meet.units || []))
        : (typeof MeetMobileRules !== 'undefined' ? MeetMobileRules.getMeetEvents(meet) : (meet.events || []));
      const allSelected = list.every(item => state[key].has(String(item.id)));
      state[key] = new Set(allSelected ? [] : list.map(item => String(item.id)));
      return renderPanel();
    }
    if (action === 'qr-generate') return generateCodes(false);
    if (action === 'qr-regenerate') return generateCodes(true);
    if (action === 'qr-download') return downloadPng(Number(target.getAttribute('data-index')));
    if (action === 'qr-print') return printQrSheet();
    if (action === 'qr-revoke') return invalidateToken(target.getAttribute('data-token'));
  }

  function handleChange(event) {
    const target = event.target;
    const action = target.getAttribute?.('data-action');
    if (target.id === 'qrEnabledSwitch') return setEnabled(target.checked);
    if (action === 'qr-unit') {
      const id = String(target.value);
      if (target.checked) state.selectedUnits.add(id); else state.selectedUnits.delete(id);
      return;
    }
    if (action === 'qr-event') {
      const id = String(target.value);
      if (target.checked) state.selectedEvents.add(id); else state.selectedEvents.delete(id);
    }
  }

  global.QrRegistration = {
    openPanel, closePanel, renderPanel, generateCodes, downloadPng, printQrSheet,
    issueToken, invalidateToken, setEnabled, buildUrl, buildMobileUrl, originNotice,
    getState: () => state,
  };
})(typeof window !== 'undefined' ? window : globalThis);
