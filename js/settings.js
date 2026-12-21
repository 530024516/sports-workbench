/**
 * 设置中心：个人信息 / AI 设置 / 数据与备份 / 数据库连接 / GitHub 备份 / 关于
 *
 * 🔒 安全约定：
 *   · AI Key、数据库 Key（Supabase / CloudBase）、GitHub PAT 只存在本机浏览器（Store 的 LOCAL_ONLY_KEYS），
 *     不会写进云端数据库，也不会出现在导出的备份文件里。
 *   · 管理员相关面板只有 Auth.isAdmin() 为真时才显示操作控件。
 */
'use strict';

const Settings = {
  DISPLAY_KEY: 'pe_workbench_display_settings_v1',
  DB_KEY: 'pe_db_settings_v1',
  GITHUB_KEY: 'pe_github_settings_v1',
  SECTIONS: [
    { id: 'personal', label: '个人信息', icon: '👤' },
    { id: 'ai', label: 'AI 设置', icon: '🤖' },
    { id: 'data', label: '数据与备份', icon: '💾' },
    { id: 'database', label: '数据库连接', icon: '🗄️', admin: true },
    { id: 'github', label: 'GitHub 备份', icon: '🐙', admin: true },
    { id: 'guest', label: '游客权限', icon: '👥', admin: true },
    { id: 'about', label: '关于', icon: 'ℹ️' },
  ],
  section: 'personal',

  escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  },

  isAdmin() {
    return typeof Auth !== 'undefined' && typeof Auth.isAdmin === 'function' && Auth.isAdmin();
  },

  /** 任何 localStorage / Store 读取都走这里：键不存在或损坏时一律回退默认值 */
  safeRead(key, fallback = {}) {
    try {
      if (typeof Store === 'undefined' || typeof Store.read !== 'function') return fallback;
      const value = Store.read(key, fallback);
      return value && typeof value === 'object' ? value : fallback;
    } catch (error) {
      console.warn(`[设置中心] 读取 ${key} 失败，已使用默认值：`, error);
      return fallback;
    }
  },

  /** URL 参数解析永远不能让页面白屏 */
  sectionFromURL() {
    try {
      const requested = String(new URLSearchParams(window.location.search).get('section') || 'personal');
      return this.SECTIONS.some(item => item.id === requested) ? requested : 'personal';
    } catch (error) {
      console.warn('[设置中心] 解析 section 参数失败，使用 personal：', error);
      return 'personal';
    }
  },

  init() {
    if (typeof Layout === 'undefined') throw new Error('Layout 未加载，请检查 js/layout.js 是否在 settings.js 之前引入');
    Layout.init('settings', '设置中心', '设置中心');
    this.section = this.sectionFromURL();
    this.render();
    try {
      if (typeof Auth !== 'undefined' && typeof Auth.refresh === 'function') Auth.refresh();
    } catch (error) {
      console.warn('[设置中心] 管理员状态刷新失败（不影响页面渲染）：', error);
    }
  },

  render() {
    const host = document.getElementById('page-content');
    if (!host) return;
    host.innerHTML = `
      <div class="settings-layout">
        <nav class="settings-menu" aria-label="设置分类">
          ${this.SECTIONS.map(item => `
            <a class="settings-menu-item${item.id === this.section ? ' active' : ''}"
               href="settings.html?section=${item.id}"
               onclick="return Settings.switchSection(event, '${item.id}')">
              <span>${item.icon}</span><span>${item.label}</span>
              ${item.admin && !this.isAdmin() ? '<small>管理员</small>' : ''}
            </a>`).join('')}
        </nav>
        <div class="settings-panel" id="settingsPanel">${this.renderSection()}</div>
      </div>
    `;
    if (this.section === 'database') this.applyDbTypeFields();
  },

  switchSection(event, id) {
    if (event) event.preventDefault();
    this.section = id;
    window.history.replaceState(null, '', `settings.html?section=${encodeURIComponent(id)}`);
    this.render();
    return false;
  },

  renderSection() {
    switch (this.section) {
      case 'ai': return this.renderAI();
      case 'data': return this.renderData();
      case 'database': return this.renderDatabase();
      case 'github': return this.renderGithub();
      case 'guest': return this.renderGuestPermissions();
      case 'about': return this.renderAbout();
      default: return this.renderPersonal();
    }
  },

  adminNotice(label) {
    if (this.isAdmin()) return '';
    return `<div class="settings-note settings-note-warn">
      🔒 ${label}仅管理员可用。请先点击右上角【🔒 管理员登录】。
    </div>`;
  },

  /* ------------------------------ 游客权限 ------------------------------ */

  renderGuestPermissions() {
    if (!this.isAdmin()) {
      return `<div class="settings-card">
        <h2 class="settings-section-title">👥 游客权限</h2>
        ${this.adminNotice('游客权限设置')}
      </div>`;
    }
    const config = GuestPermissions.get();
    const moduleRows = Object.entries(GuestPermissions.MODULE_LABELS).map(([key, label]) => `
      <label class="guest-perm-row">
        <input type="checkbox" data-guest-module="${key}" ${config.modules[key] ? 'checked' : ''}>
        <span>${this.escapeHTML(label)}</span>
      </label>`).join('');
    const option = (id, label, checked, hint) => `
      <label class="guest-perm-row guest-perm-option">
        <input type="checkbox" id="${id}" ${checked ? 'checked' : ''}>
        <span>${this.escapeHTML(label)}${hint ? `<small class="settings-hint">${this.escapeHTML(hint)}</small>` : ''}</span>
      </label>`;
    return `
      <div class="settings-card">
        <h2 class="settings-section-title">👥 游客权限</h2>
        <p class="settings-hint">勾选游客可以看到的模块；未勾选的模块，游客在导航中看不到，直接打开网址也会提示无权限。游客默认只能查看，不能新增/编辑/删除/保存/清空。</p>
        ${option('guestEnabled', '启用游客权限管理', config.enabled, '关闭后游客可见全部模块（恢复旧行为）')}
        <div class="guest-perm-grid">${moduleRows}</div>
        <div class="guest-perm-options">
          ${option('guestAllowExport', '允许游客导出/复制数据', config.allowExport)}
          ${option('guestAllowPrint', '允许游客打印', config.allowPrint)}
          ${option('guestAllowAI', '允许游客使用 AI（默认关闭）', config.allowAI)}
          ${option('guestShowHomeStats', '允许在首页显示统计数字（学生数、教案数等，默认关闭）', config.showHomeStats)}
        </div>
        <div class="settings-actions">
          <button class="btn btn-secondary" onclick="Settings.resetGuestPermissions()">恢复默认</button>
          <button class="btn btn-primary" onclick="Settings.saveGuestPermissions()">保存</button>
        </div>
      </div>`;
  },

  async saveGuestPermissions() {
    if (!this.isAdmin()) { showToast('仅管理员可设置游客权限。', 'error'); return; }
    const checked = id => Boolean(document.getElementById(id)?.checked);
    const modules = {};
    document.querySelectorAll('[data-guest-module]').forEach(node => {
      modules[node.dataset.guestModule] = node.checked;
    });
    const payload = {
      enabled: checked('guestEnabled'),
      modules,
      allowExport: checked('guestAllowExport'),
      allowPrint: checked('guestAllowPrint'),
      allowAI: checked('guestAllowAI'),
      showHomeStats: checked('guestShowHomeStats'),
    };
    try {
      const result = await Store.writeCritical('pe_guest_permissions_v1', payload, { label: '游客权限' });
      if (result && result.ok === false) {
        showToast(result.reason || '保存失败：云端未确认，请检查管理员登录状态或网络。', 'error');
        return;
      }
      GuestPermissions._cache = payload;
      GuestPermissions.refresh();
      Auth.refresh();
      this.render();
      showToast('游客权限已保存并同步，导航与页面权限已更新。');
    } catch (error) {
      console.error('[设置中心] 保存游客权限失败：', error);
      showToast('保存失败，请稍后重试。', 'error');
    }
  },

  resetGuestPermissions() {
    if (!this.isAdmin()) { showToast('仅管理员可设置游客权限。', 'error'); return; }
    GuestPermissions._cache = JSON.parse(JSON.stringify(GuestPermissions.DEFAULT));
    this.render();
    showToast('已恢复默认（仅开放工作台首页），点击【保存】生效。');
  },

  /* ------------------------------ 个人信息 ------------------------------ */

  renderPersonal() {
    const settings = Layout.getDisplaySettings();
    return `
      <div class="settings-card">
        <h2 class="settings-section-title">👤 个人信息</h2>
        <p class="settings-hint">修改后立即生效：侧边栏标题、教师署名与首页欢迎语同步更新。设置保存在现有配置键中，不会破坏已有数据。</p>
        <div class="form-group">
          <label for="setWorkspaceName">工作台名称</label>
          <input id="setWorkspaceName" class="form-control" maxlength="40" value="${this.escapeHTML(settings.workspaceName)}">
        </div>
        <div class="form-group">
          <label for="setTeacherName">教师姓名 / 称呼</label>
          <input id="setTeacherName" class="form-control" maxlength="30" value="${this.escapeHTML(settings.teacherName)}">
        </div>
        <div class="form-group">
          <label for="setWelcomeMessage">首页欢迎语</label>
          <input id="setWelcomeMessage" class="form-control" maxlength="80" value="${this.escapeHTML(settings.welcomeMessage)}">
          <small class="settings-hint">支持 <code>{teacherName}</code> 占位符，例如：欢迎回来，{teacherName}！</small>
        </div>
        <div class="settings-actions">
          <button class="btn btn-primary" onclick="Settings.savePersonal()">保存个人信息</button>
        </div>
      </div>
    `;
  },

  savePersonal() {
    const value = id => String(document.getElementById(id)?.value || '').trim();
    const workspaceName = value('setWorkspaceName');
    const teacherName = value('setTeacherName');
    const welcomeMessage = value('setWelcomeMessage');
    if (!workspaceName || !teacherName) {
      showToast('工作台名称和教师姓名不能为空。', 'error');
      return;
    }
    const previous = this.safeRead(this.DISPLAY_KEY, {});
    Store.write(this.DISPLAY_KEY, {
      ...previous, workspaceName, teacherName,
      welcomeMessage: welcomeMessage || Layout.defaultDisplaySettings.welcomeMessage,
    });
    Layout.applyDisplaySettings();
    showToast('个人信息已保存，侧边栏与首页已更新。');
  },

  /* ------------------------------ AI 设置 ------------------------------ */

  renderAI() {
    const config = AIConfig.get();
    const options = AIConfig.PROVIDERS.map(item => `
      <option value="${item.id}"${item.id === config.provider ? ' selected' : ''}>${this.escapeHTML(item.label)}</option>
    `).join('');
    const feature = (id, label, description) => `
      <details class="settings-advanced">
        <summary>${label} <small>${description}</small></summary>
        <div class="form-group">
          <label>模型名称</label>
          <input id="aiFeature${id}Model" class="form-control" placeholder="留空则使用主模型"
                 value="${this.escapeHTML(config.features?.[id]?.model || '')}">
        </div>
        <label class="settings-checkbox">
          <input type="checkbox" id="aiFeature${id}Enabled" ${config.features?.[id]?.enabled ? 'checked' : ''}>
          启用该能力（当前仅保存配置，暂不参与生成）
        </label>
      </details>
    `;
    return `
      <div class="settings-card">
        <h2 class="settings-section-title">🤖 AI 设置</h2>
        <div class="settings-note">🔒 API Key 只保存在本机浏览器（localStorage），<strong>不会上传到云端</strong>。清除浏览器数据会同时清除配置。</div>
        <div class="settings-note settings-note-warn">⚠️ 当前未配置时，服务端仍可使用原有环境变量兜底；一旦这里配置了，所有 AI 功能都只使用这里的配置，避免两套配置打架。</div>
        <div class="form-group">
          <label for="aiProvider">服务商</label>
          <select id="aiProvider" class="form-control" onchange="Settings.applyProviderPreset(this.value)">${options}</select>
          <small class="settings-hint" id="aiProviderNote">${this.escapeHTML(AIConfig.providerById(config.provider)?.note || '')}</small>
        </div>
        <div class="form-group">
          <label for="aiBaseUrl">接口地址 Base URL</label>
          <input id="aiBaseUrl" class="form-control" placeholder="https://…/v1/chat/completions" value="${this.escapeHTML(config.baseUrl)}">
        </div>
        <div class="form-group">
          <label for="aiModel">模型名称</label>
          <input id="aiModel" class="form-control" placeholder="例如 deepseek-chat" value="${this.escapeHTML(config.model)}">
        </div>
        <div class="form-group">
          <label for="aiVisionModel">识图模型（可选）</label>
          <input id="aiVisionModel" class="form-control" placeholder="留空表示不使用识图模型" value="${this.escapeHTML(config.visionModel)}">
        </div>
        <div class="form-group">
          <label for="aiKey">API Key</label>
          <div class="settings-password">
            <input id="aiKey" class="form-control" type="password" autocomplete="off" placeholder="粘贴密钥，仅存本机" value="${this.escapeHTML(config.apiKey)}">
            <button class="btn btn-ghost" type="button" onclick="Settings.togglePassword('aiKey', this)">显示</button>
          </div>
          ${config.apiKey ? `<small class="settings-hint">当前密钥：${this.escapeHTML(AIConfig.maskKey(config.apiKey))}</small>` : ''}
        </div>
        <div class="form-row">
          <div class="form-group">
            <label for="aiTemperature">temperature（默认 0.7）</label>
            <input id="aiTemperature" class="form-control" type="number" min="0" max="2" step="0.1" value="${Number(config.temperature)}">
          </div>
          <div class="form-group">
            <label for="aiReasoning">reasoning_effort</label>
            <select id="aiReasoning" class="form-control">
              ${['low', 'medium', 'high', 'none'].map(item => `<option value="${item}"${item === config.reasoningEffort ? ' selected' : ''}>${item}${item === 'low' ? '（推荐，避免推理吞正文）' : ''}</option>`).join('')}
            </select>
          </div>
        </div>
        <label class="settings-checkbox">
          <input type="checkbox" id="aiPrivacy" ${config.privacyHideNames ? 'checked' : ''}>
          发送前隐去学生姓名（替换为「学生A」等别名）
        </label>
        <h3 class="settings-subtitle">扩展能力配置（仅保存，暂不参与生成）</h3>
        ${feature('image', '🖼️ 配图', '插画 / 示意图模型')}
        ${feature('voice', '🔊 配音', '语音合成模型')}
        ${feature('readAlong', '📖 跟读', '跟读评测模型')}
        ${feature('video', '🎬 短视频', '短视频生成模型')}
        <div class="settings-actions">
          <button class="btn btn-primary" onclick="Settings.saveAI()">保存 AI 配置</button>
          <button class="btn btn-secondary" id="aiTestBtn" onclick="Settings.testAI()">测试连接</button>
          <button class="btn btn-danger" onclick="Settings.clearAI()">清除配置</button>
        </div>
        <div class="settings-result" id="aiResult"></div>
      </div>
    `;
  },

  applyProviderPreset(id) {
    const preset = AIConfig.providerById(id);
    if (!preset) return;
    const set = (elementId, value) => {
      const element = document.getElementById(elementId);
      if (element) element.value = value;
    };
    set('aiBaseUrl', preset.baseUrl);
    set('aiModel', preset.model);
    set('aiVisionModel', preset.visionModel || '');
    set('aiReasoning', preset.reasoningEffort || 'none');
    const note = document.getElementById('aiProviderNote');
    if (note) note.textContent = preset.note || '';
  },

  readAIForm() {
    const value = id => String(document.getElementById(id)?.value || '').trim();
    const checked = id => Boolean(document.getElementById(id)?.checked);
    const features = {};
    ['image', 'voice', 'readAlong', 'video'].forEach(id => {
      features[id] = {
        enabled: checked(`aiFeature${id}Enabled`),
        model: value(`aiFeature${id}Model`),
      };
    });
    return {
      provider: value('aiProvider'),
      baseUrl: value('aiBaseUrl'),
      model: value('aiModel'),
      visionModel: value('aiVisionModel'),
      apiKey: value('aiKey'),
      temperature: Number(value('aiTemperature')) || 0.7,
      reasoningEffort: value('aiReasoning') || 'low',
      privacyHideNames: checked('aiPrivacy'),
      features,
    };
  },

  saveAI() {
    AIConfig.save(this.readAIForm());
    showToast('AI 配置已保存到本机。');
    this.render();
  },

  async testAI() {
    const button = document.getElementById('aiTestBtn');
    const result = document.getElementById('aiResult');
    if (button) { button.disabled = true; button.textContent = '测试中…'; }
    if (result) result.textContent = '正在发送测试请求…';
    AIConfig.save(this.readAIForm());
    try {
      const outcome = await AIConfig.testConnection();
      if (result) {
        result.className = `settings-result ${outcome.ok ? 'ok' : 'error'}`;
        result.textContent = outcome.ok
          ? `✅ 连接成功${outcome.text ? `：${outcome.text}` : '。'}`
          : `❌ 连接失败：${outcome.error}`;
      }
    } catch (error) {
      if (result) {
        result.className = 'settings-result error';
        result.textContent = `❌ 连接失败：${error?.message || error}`;
      }
    } finally {
      if (button) { button.disabled = false; button.textContent = '测试连接'; }
    }
  },

  clearAI() {
    if (!window.confirm('确定清除本机 AI 配置（含 API Key）吗？')) return;
    AIConfig.clear();
    showToast('AI 配置已清除，将回退到服务端环境变量兜底。');
    this.render();
  },

  togglePassword(id, button) {
    const input = document.getElementById(id);
    if (!input) return;
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    if (button) button.textContent = visible ? '隐藏' : '显示';
  },

  /* ------------------------------ 数据与备份 ------------------------------ */

  renderData() {
    return `
      <div class="settings-card">
        <h2 class="settings-section-title">💾 数据与备份</h2>
        <p class="settings-hint">导出文件只包含云端业务数据与个人显示设置，<strong>不包含任何 API Key、Token 或管理员密码</strong>。</p>
        <div class="settings-actions">
          <button class="btn btn-primary" onclick="Settings.exportBackup()">导出 JSON 备份</button>
          <button class="btn btn-secondary" onclick="document.getElementById('backupFileInput').click()">从文件恢复</button>
          <button class="btn btn-ghost" onclick="Settings.resyncCloud()">重新同步云端</button>
          <input type="file" id="backupFileInput" accept="application/json,.json" hidden onchange="Settings.importBackupFile(event)">
        </div>
        <div class="settings-result" id="dataResult"></div>
      </div>
    `;
  },

  authHeaders(extra = {}) {
    const headers = { ...(extra || {}) };
    if (this.isAdmin() && typeof Auth !== 'undefined' && Auth.getPassword()) {
      headers['X-Admin-Password'] = Auth.getPassword();
    }
    return headers;
  },

  dbHeader() {
    const config = this.dbConfig();
    const payload = config.dbType === 'cloudbase'
      ? {
        dbType: 'cloudbase', envId: config.envId,
        serviceKey: config.cloudServiceKey, publishableKey: config.publishableKey,
      }
      : {
        dbType: 'supabase', url: config.url,
        anonKey: config.anonKey, serviceKey: config.serviceKey,
      };
    const complete = config.dbType === 'cloudbase'
      ? Boolean(config.envId && (config.cloudServiceKey || config.publishableKey))
      : Boolean(config.url && (config.anonKey || config.serviceKey));
    if (!complete) return {};
    return { 'X-DB-Config': this.encodeBase64(JSON.stringify(payload)) };
  },

  encodeBase64(text) {
    try {
      const bytes = new TextEncoder().encode(String(text));
      let binary = '';
      bytes.forEach(byte => { binary += String.fromCharCode(byte); });
      return btoa(binary);
    } catch (error) {
      return btoa(unescape(encodeURIComponent(String(text))));
    }
  },

  decodeBase64(text) {
    const normalized = String(text || '').replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(normalized);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  },

  async collectBackup() {
    const response = await fetch('/api/data', { headers: this.dbHeader() });
    if (!response.ok) throw new Error(`读取云端数据失败（HTTP ${response.status}）`);
    const payload = await response.json();
    return {
      format: 'pe-workbench-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      personal: this.safeRead(this.DISPLAY_KEY, {}),
      cloud: payload.data || {},
    };
  },

  async exportBackup() {
    const result = document.getElementById('dataResult');
    try {
      const backup = await this.collectBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `pe-workbench-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      if (result) result.textContent = `✅ 已导出 ${Object.keys(backup.cloud).length} 个配置键。`;
    } catch (error) {
      if (result) { result.className = 'settings-result error'; result.textContent = `❌ 导出失败：${error?.message || error}`; }
    }
  },

  async applyBackup(backup) {
    if (!backup || backup.format !== 'pe-workbench-backup' || !backup.cloud) {
      throw new Error('备份文件格式不正确，缺少 cloud 数据。');
    }
    if (!this.isAdmin()) throw new Error('恢复备份需要管理员身份。');
    const response = await fetch('/api/data', {
      method: 'POST',
      headers: this.authHeaders({ 'Content-Type': 'application/json', ...this.dbHeader() }),
      body: JSON.stringify({ values: backup.cloud, snapshotAt: new Date().toISOString() }),
    });
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try { message = (await response.json())?.error || message; } catch (error) { /* 忽略 */ }
      throw new Error(message);
    }
    if (backup.personal) {
      const previous = this.safeRead(this.DISPLAY_KEY, {});
      Store.write(this.DISPLAY_KEY, { ...previous, ...backup.personal });
      Layout.applyDisplaySettings();
    }
    return response.json();
  },

  async importBackupFile(event) {
    const file = event?.target?.files?.[0];
    const result = document.getElementById('dataResult');
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      if (!window.confirm('从备份恢复会覆盖云端同名数据，确定继续吗？')) return;
      await this.applyBackup(backup);
      if (result) { result.className = 'settings-result ok'; result.textContent = '✅ 备份已恢复到云端。'; }
    } catch (error) {
      if (result) { result.className = 'settings-result error'; result.textContent = `❌ 恢复失败：${error?.message || error}`; }
    } finally {
      event.target.value = '';
    }
  },

  async resyncCloud() {
    const result = document.getElementById('dataResult');
    if (result) { result.className = 'settings-result'; result.textContent = '正在重新同步…'; }
    try {
      if (typeof Store !== 'undefined' && typeof Store.sync === 'function') await Store.sync();
      if (result) result.textContent = '✅ 已触发云端同步。';
    } catch (error) {
      if (result) { result.className = 'settings-result error'; result.textContent = `❌ 同步失败：${error?.message || error}`; }
    }
  },

  /* ------------------------------ 数据库连接 ------------------------------ */

  dbConfig() {
    const config = this.safeRead(this.DB_KEY, {});
    const storedType = String(config.dbType || config.type || '').trim().toLowerCase();
    const legacyCloud = !storedType && Boolean(config.envId);
    const dbType = storedType === 'cloudbase' || storedType === 'supabase'
      ? storedType
      : (legacyCloud ? 'cloudbase' : 'supabase');
    return {
      dbType,
      url: String(config.url || config.projectUrl || '').trim(),
      anonKey: String(config.anonKey || '').trim(),
      serviceKey: String(config.serviceKey || '').trim(),
      envId: String(config.envId || '').trim(),
      // 旧版 CloudBase 配置只有一个 serviceKey，按类型归位，避免和 Supabase service_role 串味
      cloudServiceKey: String(config.cloudServiceKey || (legacyCloud ? config.serviceKey || '' : '')).trim(),
      publishableKey: String(config.publishableKey || '').trim(),
    };
  },

  renderDatabase() {
    if (!this.isAdmin()) {
      return `<div class="settings-card"><h2 class="settings-section-title">🗄️ 数据库连接</h2>${this.adminNotice('数据库连接配置')}</div>`;
    }
    const config = this.dbConfig();
    const isSupabase = config.dbType === 'supabase';
    return `
      <div class="settings-card">
        <h2 class="settings-section-title">🗄️ 数据库连接</h2>
        <div class="settings-note">🔒 Project URL / Anon Key / Env ID 与 Key 只保存在本机浏览器，<strong>不会上传到云端、不会写入日志</strong>。留空则回退到服务端环境变量配置。</div>
        <div class="form-group">
          <label for="dbType">数据库类型</label>
          <select id="dbType" class="form-control" onchange="Settings.applyDbTypeFields()">
            <option value="supabase"${isSupabase ? ' selected' : ''}>Supabase（推荐）</option>
            <option value="cloudbase"${isSupabase ? '' : ' selected'}>腾讯云 CloudBase（兼容保留）</option>
          </select>
          <small class="settings-hint">优先使用本机配置；留空时回退服务端 SUPABASE_URL / SUPABASE_ANON_KEY。</small>
        </div>
        <div id="dbFieldsSupabase" style="display:${isSupabase ? 'block' : 'none'}">
          <div class="form-group">
            <label for="dbUrl">Supabase Project URL</label>
            <input id="dbUrl" class="form-control" placeholder="https://xxxx.supabase.co" value="${this.escapeHTML(config.url)}">
          </div>
          <div class="form-group">
            <label for="dbAnonKey">Anon Key（public）</label>
            <div class="settings-password">
              <input id="dbAnonKey" class="form-control" type="password" autocomplete="off" placeholder="eyJ…" value="${this.escapeHTML(config.anonKey)}">
              <button class="btn btn-ghost" type="button" onclick="Settings.togglePassword('dbAnonKey', this)">显示</button>
            </div>
          </div>
          <div class="form-group">
            <label for="dbServiceKey">Service Role Key（可选，绕过 RLS，仅管理员可见）</label>
            <div class="settings-password">
              <input id="dbServiceKey" class="form-control" type="password" autocomplete="off" value="${this.escapeHTML(config.serviceKey)}">
              <button class="btn btn-ghost" type="button" onclick="Settings.togglePassword('dbServiceKey', this)">显示</button>
            </div>
          </div>
        </div>
        <div id="dbFieldsCloudbase" style="display:${isSupabase ? 'none' : 'block'}">
          <div class="form-group">
            <label for="dbEnvId">CloudBase Env ID</label>
            <input id="dbEnvId" class="form-control" placeholder="例如 xxx-1gabcdef" value="${this.escapeHTML(config.envId)}">
          </div>
          <div class="form-group">
            <label for="dbCloudServiceKey">Service Key（优先）</label>
            <div class="settings-password">
              <input id="dbCloudServiceKey" class="form-control" type="password" autocomplete="off" value="${this.escapeHTML(config.cloudServiceKey)}">
              <button class="btn btn-ghost" type="button" onclick="Settings.togglePassword('dbCloudServiceKey', this)">显示</button>
            </div>
          </div>
          <div class="form-group">
            <label for="dbPublishableKey">Publishable Key（兜底）</label>
            <div class="settings-password">
              <input id="dbPublishableKey" class="form-control" type="password" autocomplete="off" value="${this.escapeHTML(config.publishableKey)}">
              <button class="btn btn-ghost" type="button" onclick="Settings.togglePassword('dbPublishableKey', this)">显示</button>
            </div>
          </div>
        </div>
        <div class="settings-actions">
          <button class="btn btn-primary" onclick="Settings.saveDatabase()">保存连接配置</button>
          <button class="btn btn-secondary" id="dbTestBtn" onclick="Settings.testDatabase()">测试连接</button>
          <button class="btn btn-danger" onclick="Settings.clearDatabase()">清除配置</button>
        </div>
        <div class="settings-result" id="dbResult"></div>
      </div>
    `;
  },

  applyDbTypeFields() {
    const select = document.getElementById('dbType');
    const isCloudbase = select?.value === 'cloudbase';
    const supabaseFields = document.getElementById('dbFieldsSupabase');
    const cloudbaseFields = document.getElementById('dbFieldsCloudbase');
    if (supabaseFields) supabaseFields.style.display = isCloudbase ? 'none' : 'block';
    if (cloudbaseFields) cloudbaseFields.style.display = isCloudbase ? 'block' : 'none';
  },

  readDbForm() {
    const value = id => String(document.getElementById(id)?.value || '').trim();
    const dbType = document.getElementById('dbType')?.value === 'cloudbase' ? 'cloudbase' : 'supabase';
    return {
      dbType,
      url: value('dbUrl'),
      anonKey: value('dbAnonKey'),
      serviceKey: value('dbServiceKey'),
      envId: value('dbEnvId'),
      cloudServiceKey: value('dbCloudServiceKey'),
      publishableKey: value('dbPublishableKey'),
    };
  },

  saveDatabase() {
    Store.write(this.DB_KEY, this.readDbForm());
    showToast('数据库连接配置已保存到本机。');
  },

  clearDatabase() {
    if (!window.confirm('确定清除本机数据库连接配置吗？')) return;
    Store.write(this.DB_KEY, {
      dbType: 'supabase', url: '', anonKey: '', serviceKey: '',
      envId: '', cloudServiceKey: '', publishableKey: '',
    });
    showToast('数据库连接配置已清除，将使用服务端环境变量。');
    this.render();
  },

  async testDatabase() {
    const result = document.getElementById('dbResult');
    const button = document.getElementById('dbTestBtn');
    const config = this.readDbForm();
    const complete = config.dbType === 'cloudbase'
      ? Boolean(config.envId && (config.cloudServiceKey || config.publishableKey))
      : Boolean(config.url && (config.anonKey || config.serviceKey));
    if (!complete) {
      const hint = config.dbType === 'cloudbase'
        ? '请先填写 CloudBase Env ID 和至少一项 Key。'
        : '请先填写 Supabase Project URL 和 Anon Key（或 Service Role Key）。';
      if (result) { result.className = 'settings-result error'; result.textContent = `❌ ${hint}`; }
      return;
    }
    Store.write(this.DB_KEY, config);
    if (button) { button.disabled = true; button.textContent = '测试中…'; }
    try {
      const response = await fetch('/api/db-test', {
        method: 'POST',
        headers: this.authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          dbType: config.dbType,
          url: config.url,
          anonKey: config.anonKey,
          serviceKey: config.dbType === 'cloudbase' ? config.cloudServiceKey : config.serviceKey,
          envId: config.envId,
          publishableKey: config.publishableKey,
        }),
      });
      const data = await response.json();
      if (result) {
        result.className = `settings-result ${response.ok ? 'ok' : 'error'}`;
        result.textContent = response.ok
          ? `✅ ${data.message}（${data.dbType || config.dbType}｜密钥来源：${data.keySource}，app_settings ${data.count} 行）`
          : `❌ 连接失败：${data.error || `HTTP ${response.status}`}`;
      }
    } catch (error) {
      if (result) { result.className = 'settings-result error'; result.textContent = `❌ 连接失败：${error?.message || error}`; }
    } finally {
      if (button) { button.disabled = false; button.textContent = '测试连接'; }
    }
  },

  /* ------------------------------ GitHub 备份 ------------------------------ */

  githubConfig() {
    const config = this.safeRead(this.GITHUB_KEY, {});
    return {
      token: String(config.token || '').trim(),
      owner: String(config.owner || '').trim(),
      repo: String(config.repo || '').trim(),
      branch: String(config.branch || 'main').trim() || 'main',
      path: String(config.path || 'backups/pe-workbench-backup.json').trim() || 'backups/pe-workbench-backup.json',
    };
  },

  renderGithub() {
    if (!this.isAdmin()) {
      return `<div class="settings-card"><h2 class="settings-section-title">🐙 GitHub 备份</h2>${this.adminNotice('GitHub 备份配置')}</div>`;
    }
    const config = this.githubConfig();
    return `
      <div class="settings-card">
        <h2 class="settings-section-title">🐙 GitHub 备份</h2>
        <div class="settings-note">🔒 PAT 只保存在本机浏览器，<strong>不会上传到云端、不会写进备份文件</strong>。建议使用仅含仓库 Contents 读写权限的 Fine-grained PAT。</div>
        <div class="form-group">
          <label for="ghToken">Personal Access Token</label>
          <div class="settings-password">
            <input id="ghToken" class="form-control" type="password" autocomplete="off" placeholder="github_pat_…" value="${this.escapeHTML(config.token)}">
            <button class="btn btn-ghost" type="button" onclick="Settings.togglePassword('ghToken', this)">显示</button>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="ghOwner">Owner</label><input id="ghOwner" class="form-control" value="${this.escapeHTML(config.owner)}"></div>
          <div class="form-group"><label for="ghRepo">Repo</label><input id="ghRepo" class="form-control" value="${this.escapeHTML(config.repo)}"></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label for="ghBranch">Branch</label><input id="ghBranch" class="form-control" value="${this.escapeHTML(config.branch)}"></div>
          <div class="form-group"><label for="ghPath">文件路径</label><input id="ghPath" class="form-control" value="${this.escapeHTML(config.path)}"></div>
        </div>
        <div class="settings-actions">
          <button class="btn btn-primary" onclick="Settings.saveGithub()">保存配置</button>
          <button class="btn btn-secondary" id="ghTestBtn" onclick="Settings.testGithub()">测试连接</button>
          <button class="btn btn-ghost" id="ghBackupBtn" onclick="Settings.backupToGithub()">导出备份到仓库</button>
          <button class="btn btn-ghost" onclick="Settings.restoreFromGithub()">从仓库恢复</button>
          <button class="btn btn-danger" onclick="Settings.clearGithub()">清除 Token</button>
        </div>
        <div class="settings-result" id="ghResult"></div>
      </div>
    `;
  },

  readGithubForm() {
    const value = id => String(document.getElementById(id)?.value || '').trim();
    return {
      token: value('ghToken'), owner: value('ghOwner'), repo: value('ghRepo'),
      branch: value('ghBranch') || 'main',
      path: value('ghPath') || 'backups/pe-workbench-backup.json',
    };
  },

  saveGithub() {
    Store.write(this.GITHUB_KEY, this.readGithubForm());
    showToast('GitHub 配置已保存到本机。');
  },

  clearGithub() {
    if (!window.confirm('确定清除本机 GitHub Token 吗？')) return;
    const config = this.githubConfig();
    Store.write(this.GITHUB_KEY, { ...config, token: '' });
    showToast('GitHub Token 已清除。');
    this.render();
  },

  async githubRequest(apiPath, options = {}) {
    const config = this.githubConfig();
    if (!config.token) throw new Error('请先填写 GitHub Personal Access Token。');
    if (!config.owner || !config.repo) throw new Error('请先填写 owner 与 repo。');
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    };
    const response = await fetch(`https://api.github.com${apiPath}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch (error) { data = { message: text.slice(0, 200) }; }
    if (!response.ok) throw new Error(data?.message || `GitHub API 返回 HTTP ${response.status}`);
    return data;
  },

  async testGithub() {
    Store.write(this.GITHUB_KEY, this.readGithubForm());
    const result = document.getElementById('ghResult');
    try {
      const user = await this.githubRequest('/user');
      await this.githubRequest(`/repos/${encodeURIComponent(this.githubConfig().owner)}/${encodeURIComponent(this.githubConfig().repo)}`);
      if (result) { result.className = 'settings-result ok'; result.textContent = `✅ 连接成功：${user.login}，仓库可访问。`; }
    } catch (error) {
      if (result) { result.className = 'settings-result error'; result.textContent = `❌ 连接失败：${error?.message || error}`; }
    }
  },

  async backupToGithub() {
    Store.write(this.GITHUB_KEY, this.readGithubForm());
    const result = document.getElementById('ghResult');
    const button = document.getElementById('ghBackupBtn');
    if (button) { button.disabled = true; button.textContent = '备份中…'; }
    try {
      const config = this.githubConfig();
      const backup = await this.collectBackup();
      const apiPath = `/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${config.path.split('/').map(encodeURIComponent).join('/')}`;
      let sha;
      try {
        const existing = await this.githubRequest(`${apiPath}?ref=${encodeURIComponent(config.branch)}`);
        sha = existing?.sha;
      } catch (error) { /* 文件不存在 → 新建 */ }
      await this.githubRequest(apiPath, {
        method: 'PUT',
        body: {
          message: `chore: backup workbench ${new Date().toISOString()}`,
          content: this.encodeBase64(JSON.stringify(backup, null, 2)),
          branch: config.branch,
          ...(sha ? { sha } : {}),
        },
      });
      if (result) { result.className = 'settings-result ok'; result.textContent = `✅ 备份已写入 ${config.owner}/${config.repo}（${config.branch}:${config.path}）。`; }
    } catch (error) {
      if (result) { result.className = 'settings-result error'; result.textContent = `❌ 备份失败：${error?.message || error}`; }
    } finally {
      if (button) { button.disabled = false; button.textContent = '导出备份到仓库'; }
    }
  },

  async restoreFromGithub() {
    Store.write(this.GITHUB_KEY, this.readGithubForm());
    const result = document.getElementById('ghResult');
    try {
      if (!window.confirm('从仓库恢复会覆盖云端同名数据，确定继续吗？')) return;
      const config = this.githubConfig();
      const apiPath = `/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/contents/${config.path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(config.branch)}`;
      const file = await this.githubRequest(apiPath);
      const backup = JSON.parse(this.decodeBase64(file.content || ''));
      await this.applyBackup(backup);
      if (result) { result.className = 'settings-result ok'; result.textContent = '✅ 已从仓库恢复云端数据。'; }
    } catch (error) {
      if (result) { result.className = 'settings-result error'; result.textContent = `❌ 恢复失败：${error?.message || error}`; }
    }
  },

  /* ------------------------------ 关于 ------------------------------ */

  renderAbout() {
    return `
      <div class="settings-card">
        <h2 class="settings-section-title">ℹ️ 关于</h2>
        <p class="settings-hint">体育教师工作台 · 数据保存在本机浏览器与 Supabase（兼容 CloudBase PostgreSQL）云端数据库。</p>
        <div class="settings-note">
          · AI Key、数据库 Key（Supabase / CloudBase）、GitHub PAT 均为本机配置，不会上传云端。<br>
          · 管理员模式下才能查看 / 修改数据库连接与 GitHub 备份。<br>
          · 旧环境变量配置仅在前端没有配置时作为兜底。
        </div>
        <div class="settings-actions">
          <a class="btn btn-secondary" href="migrate.html">数据迁移工具</a>
        </div>
      </div>
    `;
  },
};

/**
 * 启动入口：任何一步抛错都只记录控制台，并至少渲染出设置面板骨架，
 * 绝不因为某个配置键缺失或某个模块未就绪就整页白屏。
 */
function bootstrapSettings() {
  try {
    Settings.init();
    return;
  } catch (error) {
    console.error('[设置中心] 初始化失败，正在显示兜底框架：', error);
  }
  if (typeof document === 'undefined') return;
  const menuHTML = Settings.SECTIONS.map(item => `
    <a class="settings-menu-item" href="settings.html?section=${item.id}">
      <span>${item.icon}</span><span>${item.label}</span>
    </a>`).join('');
  const fallbackHTML = `
    <div class="settings-layout">
      <nav class="settings-menu">${menuHTML}</nav>
      <div class="settings-panel">
        <div class="settings-card">
          <h2 class="settings-section-title">设置中心</h2>
          <div class="settings-note settings-note-warn">
            页面初始化遇到问题，已显示兜底框架。请按 F12 查看控制台中的具体错误。
          </div>
        </div>
      </div>
    </div>`;
  try {
    const root = document.getElementById('app');
    const panel = document.getElementById('page-content');
    if (panel && !panel.innerHTML.trim()) {
      panel.innerHTML = fallbackHTML;
    } else if (root && !root.innerHTML.trim()) {
      root.innerHTML = `<div class="app-layout"><main class="main-area">
        <div class="page-content" id="page-content">${fallbackHTML}</div></main></div>`;
    }
  } catch (fallbackError) {
    console.error('[设置中心] 兜底渲染失败：', fallbackError);
  }
}

if (typeof window !== 'undefined') window.Settings = Settings;
if (typeof module !== 'undefined' && module.exports) module.exports = Settings;

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrapSettings, { once: true });
  } else {
    bootstrapSettings();
  }
}
