/**
 * 管理员 / 游客 权限控制（前端）
 *
 * 设计原则：前端只做【体验】，不做【安全】—— 真正的安全底线在服务端
 * （lib/admin-auth.js：写请求必须带 X-Admin-Password，否则 403）。
 * 前端三件事：
 *   ① 状态：localStorage 记住是不是管理员（刷新后保持）
 *   ② 隐藏：游客看不到"保存 / 删除 / 导入 / 一键生成"等按钮
 *   ③ 提示：游客动手时给一条轻提示，绝不自动弹登录框
 *
 * 用法（页面里直接写）：
 *   Auth.isAdmin()                 → true / false
 *   Auth.guard('保存学生')          → 不是管理员就提示并返回 false
 *   <button data-admin-only ...>   → 游客模式下自动隐藏
 */
'use strict';

const Auth = {
  FLAG_KEY: 'isAdmin',
  PASSWORD_KEY: 'pe_admin_password',
  LOGOUT_CONFIRM: '确定退出管理员模式吗？退出后将回到游客只读模式。',
  _toastAt: 0,
  _modalOpen: false,

  /* ------------------------------ 状态 ------------------------------ */

  isAdmin() {
    try { return localStorage.getItem(this.FLAG_KEY) === 'true'; } catch (error) { return false; }
  },

  getPassword() {
    try { return localStorage.getItem(this.PASSWORD_KEY) || ''; } catch (error) { return ''; }
  },

  setAdmin(password) {
    try {
      localStorage.setItem(this.FLAG_KEY, 'true');
      localStorage.setItem(this.PASSWORD_KEY, String(password || ''));
    } catch (error) { /* 无痕模式等写不进去，忽略 */ }
    /* ✅ 重新登录成功：解除 Store 因 401/403 挂起的后台同步熔断 */
    try { window.Store?.clearAuthBlock?.('管理员重新登录'); } catch (error) { /* 忽略 */ }
  },

  clearAdmin() {
    try {
      localStorage.removeItem(this.FLAG_KEY);
      localStorage.removeItem(this.PASSWORD_KEY);
    } catch (error) { /* 忽略 */ }
  },

  /* ------------------------------ 登录 / 退出 ------------------------------ */

  /**
   * 校验密码（请求后端 /api/admin，密码只在服务端比对）
   * @returns {Promise<boolean>}
   */
  async login(password) {
    const value = String(password || '').trim();
    if (!value) {
      this.toast('请输入密码', 'error');
      return false;
    }
    try {
      const response = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: value }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.ok) {
        this.setAdmin(value);
        this.toast('已进入管理员模式', 'success');
        this.closeLoginModal();
        this.syncAuthState();
        return true;
      }
      if (data.adminConfigured === false) {
        this.toast(data.error || '服务端未配置管理员密码（ADMIN_PASSWORD）', 'error');
      } else {
        this.toast(data.error || '密码错误，无法进入管理员模式', 'error');
      }
      return false;
    } catch (error) {
      this.toast(`登录失败：${error?.message || error}`, 'error');
      return false;
    }
  },

  logout() {
    this.clearAdmin();
    this.toast('已退出管理员模式（游客只读）', 'success');
    this.syncAuthState();
  },

  /**
   * 顶栏【退出登录】入口：先二次确认，取消则保持登录。
   * 确认后走 logout()，里面会 refresh() → 刷新权限、导航与当前页面守卫。
   */
  requestLogout() {
    const confirmed = (typeof window !== 'undefined' && typeof window.confirm === 'function')
      ? window.confirm(this.LOGOUT_CONFIRM)
      : true;
    if (!confirmed) return false;
    this.logout();
    return true;
  },

  /** 顶栏按钮点击入口（唯一允许弹登录框的地方） */
  toggle() {
    if (this.isAdmin()) {
      this.requestLogout();
      return;
    }
    this.openLoginModal(true);
  },

  /**
   * 写操作前的守卫：不是管理员就给出提示并返回 false
   * ⚠️ 绝不弹登录框 —— 只给一条 3 秒轻提示，绝不打断浏览。
   *    登录框只有顶栏那个 🔒 按钮点开时才允许出现。
   * @param {string} action 动作名（提示语用，比如"保存学生"）
   * @returns {boolean} true = 放行
   */
  guard(action = '这个操作') {
    if (this.isAdmin()) return true;
    this.notifyGuest();
    console.warn(`[Auth] 游客模式下拦截了「${action}」`);
    return false;
  },

  /**
   * 游客轻提示：3 秒后自动消失，绝不打断浏览。
   * 带节流（默认 3 秒一条）：后台同步可能连续触发多次，不能刷屏。
   */
  notifyGuest(message = '游客只能查看数据，修改请先点击右上角登录') {
    /* ⚠️ 只有【用户刚刚动过手】（3 秒内有点击 / 输入）才提示；
       页面初始化、数据迁移、同步补推这类后台写入一律静默（只记日志）——
       否则每切一个页面就冒一条提示，等于换了个形式继续烦人。 */
    if (!this.isUserInitiated()) {
      console.warn(`[Auth] ${message}（后台触发，静默处理）`);
      return;
    }
    const now = Date.now();
    if (now - this._toastAt < 3000) return;
    this._toastAt = now;
    this.toast(message, 'error');
  },

  /** 记住"用户刚刚动过手"（用于区分主动操作与后台自动流程） */
  _markUserAction() {
    this._lastUserAction = Date.now();
  },

  /** 这次是不是用户主动触发的？ */
  isUserInitiated() {
    return Date.now() - (this._lastUserAction || 0) < 3000;
  },

  /* ------------------------------ 登录弹窗 ------------------------------ */

  /**
   * 打开登录弹窗。
   * ⚠️【只有顶栏那个 🔒 按钮点开时才允许调用】——
   *    任何"被拦截 / 403 / 后台同步"之类的被动触发，都只能给 3 秒轻提示，
   *    绝不能把登录框怼到用户脸上（那会打断浏览，是最招人烦的体验）。
   * @param {boolean} manual true = 用户主动点击顶栏按钮
   */
  openLoginModal(manual = false) {
    if (!manual) {
      this.notifyGuest();
      return;
    }
    if (this._modalOpen) return;
    if (typeof showModal !== 'function') {
      const password = window.prompt('请输入管理员密码：');
      if (password !== null) this.login(password);
      return;
    }
    this._modalOpen = true;
    showModal(
      '🔒 登录工作台',
      `<div class="admin-login">
         <p class="admin-login-tip">请输入管理员密码，登录后可新增 / 编辑 / 删除数据。</p>
         <label class="admin-login-label" for="adminPasswordInput">管理员密码</label>
         <div class="admin-login-field">
           <input id="adminPasswordInput" class="admin-login-input" type="password"
             autocomplete="current-password" placeholder="输入管理员密码"
             onkeydown="if(event.key==='Enter')Auth.submitLogin()">
           <button class="admin-login-eye" type="button" id="adminPasswordToggle"
             aria-label="显示密码" title="显示密码"
             onclick="Auth.togglePasswordVisibility()">👁</button>
         </div>
       </div>`,
      `<button class="btn btn-secondary" type="button" onclick="Auth.closeLoginModal()">取消</button>
       <button class="btn btn-primary" type="button" id="adminLoginSubmit" onclick="Auth.submitLogin()">登录</button>`,
      'admin-login-modal',
    );
    try { document.getElementById('adminPasswordInput')?.focus(); } catch (error) { /* 忽略 */ }
  },

  /** 密码框右侧 👁 / 🙈：切换明文，不改密码本身 */
  togglePasswordVisibility() {
    const input = document.getElementById('adminPasswordInput');
    const button = document.getElementById('adminPasswordToggle');
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    if (button) {
      button.textContent = show ? '🙈' : '👁';
      button.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
      button.title = show ? '隐藏密码' : '显示密码';
    }
    try { input.focus(); } catch (error) { /* 忽略 */ }
  },

  async submitLogin() {
    const input = document.getElementById('adminPasswordInput');
    const button = document.getElementById('adminLoginSubmit');
    const password = input?.value || '';
    /* 空密码直接提示，不发请求，也不进入加载态 */
    if (!String(password).trim()) {
      this.toast('请输入管理员密码', 'error');
      try { input?.focus(); } catch (error) { /* 忽略 */ }
      return;
    }
    if (button) {
      button.disabled = true;
      button.textContent = '登录中…';
    }
    const ok = await this.login(password);
    if (button) {
      button.disabled = false;
      button.textContent = '登录';
    }
    /* 失败不清空密码，方便用户改一两个字符直接重试 */
    if (!ok && input) {
      try {
        input.focus();
        input.select?.();
      } catch (error) { /* 忽略 */ }
    }
  },

  closeLoginModal() {
    this._modalOpen = false;
    const overlay = document.querySelector('.modal-overlay');
    if (overlay) {
      const closeBtn = overlay.querySelector('.modal-close');
      if (closeBtn && typeof closeModal === 'function') closeModal(closeBtn);
      else overlay.remove();
    }
  },

  /* ------------------------------ 请求凭据 ------------------------------ */

  isWriteMethod(method) {
    return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method || 'GET').toUpperCase());
  },

  /**
   * 给请求加上管理员凭据（写请求才加）
   * @returns {{headers:Object}|null} null = 游客，不能发这个请求
   */
  withAdminHeader(options = {}, url = '') {
    if (!this.isWriteMethod(options.method)) return { headers: options.headers || {} };
    // 登录接口本身是"门"，不能要求先登录
    if (String(url).includes('/api/admin')) return { headers: options.headers || {} };
    if (!this.isAdmin() || !this.getPassword()) {
      const error = new Error('请先登录管理员');
      error.adminRequired = true;
      throw error;
    }
    return {
      ...options,
      headers: { ...(options.headers || {}), 'X-Admin-Password': this.getPassword() },
    };
  },

  /* ------------------------------ UI 隐藏 ------------------------------ */

  /**
   * 游客隐藏的写操作动作（onclick 里的函数名）。
   * 写法：显式清单 + 关键词前缀。显式清单保证今天的代码 100% 覆盖，
   * 前缀保证以后新加的按钮也不会漏。
   */
  ADMIN_ACTIONS: new Set([
    'setAllEventFormats', 'setScheduleDay', 'updateScheduleEntry', 'submitArrangeForm',
    'saveTimeDraft', 'saveProjectTime', 'clearAllScheduleTimes', 'clearProjectTime',
    'clearAllArrangements', 'saveDetail', 'autoArrangeCurrent', 'submitAutoArrangeForm', 'saveSelectedEventResults',
    'startSportsMeetTitleEdit', 'reuseLessonTemplate',
    'triggerUpload', 'continueLessonWithAI', 'autoFixStructure', 'openLessonModal',
    'openMeetEventManager', 'openBulkClassChange', 'requestFitnessPurge', 'requestClearFitnessWeek',
    'requestMeetPurge', 'resetFitnessForm', 'handleToggleTodo', 'toggleLessonFavorite',
    'OfflineResources.wbSave', 'OfflineResources.dismissImport', 'OfflineResources.openWorkbench',
    'Layout.saveDisplaySettings', 'saveDisplaySettings', 'commitImport', 'deleteSelectedAthletes',
    'clearAllRegistrations', 'removeManagedMeetEvent', 'removeLocalKey',
  ]),

  /** 这些动作用来"读"，任何情况下都不隐藏（万一被关键词误伤，以这条为准） */
  PUBLIC_ACTIONS: new Set([
    'viewLesson', 'closeModal', 'switchView', 'switchWeekMode', 'changePage',
    'downloadTemplate', 'downloadStudentImportTemplate', 'downloadRegistrationTemplate',
    'exportUnitWord', 'exportScheduleWord', 'exportResultsBook', 'exportTeamAwards',
    'exportAwardList', 'exportSelectedStudents', 'exportRegistrationTemplateExcel',
    'exportRankingCsv', 'exportRankingExcel', 'printUnitPlan', 'printSchedule',
    'printFilteredScoreSheets', 'printAllScoreSheets', 'reloadRefereePage', 'renderPage',
    'printRegistration', 'printOrderBook', 'printCheckin', 'printResultsBook', 'printTeamScores',
    'exportRegistrationExcel', 'invokeParentAction', 'openArrangeModal', 'closeArrangeModal',
    'openTimeModal', 'closeTimeModal', 'previewTimeDraft', 'openProjectDetail',
    'closeProjectDetail', 'setTimeDraftMode', 'toggleTimeDraft', 'moveTimeDraft',
    'openAutoArrangeModal', 'closeAutoArrangeModal', 'exportCurrentMeet',
    'toggleUnitModule', 'toggleAllUnitModules', 'showUnitLessonDetail', 'lessonView',
    'favoritesOnly', 'selectedResourceTag', 'selectSportsMeetTab', 'openFitnessDayDetail',
    'openClassDetail', 'openUnitResourcePicker', 'backToStep1', 'OfflineResources.view',
    'OfflineResources.printUnit', 'OfflineResources.exportWord', 'OfflineResources.wbExport',
    'OfflineResources.wbGo', 'OfflineResources.wbCancel', 'OfflineResources.pick',
    'OfflineResources.downloadResourceMarkdown', 'OfflineResources.downloadTemplate',
    'OfflineResources.renderPage', 'OfflineResources.closeModals', 'Layout.toggleNavigationGroup',
    'Layout.openDisplaySettings', 'continueLessonWithAI_READONLY',
    /* 登录弹窗是"门"本身：游客必须能点，绝不能被 submit* 写操作规则误伤 */
    'Auth.submitLogin', 'Auth.closeLoginModal', 'Auth.togglePasswordVisibility',
    'Auth.requestLogout', 'Auth.toggle',
  ]),

  /** 从元素的 onclick 里取出动作名 */
  readActionName(node) {
    const raw = node?.getAttribute?.('onclick') || '';
    const match = raw.match(/([A-Za-z_$][\w$.]*)\s*\(/);
    return match ? match[1] : '';
  },

  /** 这个动作是不是写操作 */
  isWriteAction(name) {
    const full = String(name || '').trim();
    if (!full) return false;
    if (this.PUBLIC_ACTIONS.has(full)) return false;
    if (this.ADMIN_ACTIONS.has(full)) return true;
    const base = full.split('.').pop() || '';
    // ① 写动词开头
    if (/^(save|delete|remove|clear|purge|generate|regenerate|revoke|commit|submit|create|import|upload|add|edit|reset|sync|restore|confirm|handleAdd|handleDelete|handleSave|handleToggle|toggleLessonFavorite)/i.test(base)) {
      return true;
    }
    // ② open* 里带写意图的（openAddRecord / openEditRecord / openBatchImport …）
    if (/^open/i.test(base) && /(add|edit|batch|quick|import|upload|manual|ai|generation|workbench|create)/i.test(base)) {
      return true;
    }
    return false;
  },

  /**
   * 按权限刷新界面：游客隐藏所有写操作按钮，管理员恢复显示。
   * @param {ParentNode} root 默认整个页面
   */
  applyAdminUI(root = document.body) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const admin = this.isAdmin();
    // 权限状态标记：状态没变 + 这个节点处理过 → 跳过（课表那种上千个节点的页面才不会卡）
    const stamp = admin ? 'admin' : 'guest';
    /* 分三次查：保留老选择器（历史测试与精简 DOM 实现都认它），再补 AI / button 选择器 */
    const nodes = [];
    const seen = new Set();
    ['[data-admin-only], [onclick]', '[data-ai-action]', 'button'].forEach(selector => {
      let found = [];
      try { found = [...root.querySelectorAll(selector)]; } catch (error) { found = []; }
      found.forEach(node => {
        if (!node || seen.has(node)) return;
        seen.add(node);
        nodes.push(node);
      });
    });
    nodes.forEach(node => {
      if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return;
      /* 登录弹窗是游客进入管理员模式的唯一入口：里面的按钮一律不参与
         admin-only 隐藏（否则 submitLogin 会被 submit* 规则误伤，只剩「取消」）。 */
      try {
        if (node.closest?.('.admin-login-modal')) return;
      } catch (error) { /* 忽略 */ }
      if (node.getAttribute?.('data-admin-checked') === stamp) return;

      const forced = node.hasAttribute('data-admin-only');
      const write = forced || this.isWriteAction(this.readActionName(node));
      if (!admin && write) {
        node.classList.add('admin-only-hidden');
        node.style.setProperty('display', 'none', 'important');
      } else if (node.classList.contains('admin-only-hidden')) {
        node.classList.remove('admin-only-hidden');
        node.style.removeProperty('display');
      }
      try { node.setAttribute('data-admin-checked', stamp); } catch (error) { /* 忽略 */ }
    });
  },

  /**
   * 顶栏状态：
   *   游客 → 只显示【🔒 管理员登录】
   *   管理员 → 绿色【✓ 已登录 · 管理员】 + 独立【退出登录】按钮
   */
  refreshTopbar() {
    const admin = this.isAdmin();
    const loginButton = document.getElementById('adminToggleBtn');
    if (loginButton) {
      loginButton.hidden = admin;
      loginButton.style.display = admin ? 'none' : '';
      loginButton.textContent = '🔒 管理员登录';
      loginButton.title = '登录后可新增 / 编辑 / 删除数据';
      loginButton.classList.remove('is-admin');
    }
    const status = document.getElementById('adminStatus');
    if (status) {
      status.hidden = !admin;
      status.style.display = admin ? '' : 'none';
      status.textContent = '✓ 已登录 · 管理员';
    }
    const logoutButton = document.getElementById('adminLogoutBtn');
    if (logoutButton) {
      logoutButton.hidden = !admin;
      logoutButton.style.display = admin ? '' : 'none';
      logoutButton.textContent = '退出登录';
      logoutButton.title = '退出管理员模式（回到游客只读）';
    }
  },

  /**
   * 只按当前 state 重绘 UI：顶栏 + 写操作按钮 + 游客能力按钮。
   * Layout.init() 重建顶栏后、showModal() 插入弹窗后都会调用，
   * 保证"后画出来的 DOM"不会停留在旧的登录态。
   */
  renderAuthUI() {
    this.refreshTopbar();
    this.applyAdminUI();
    try {
      if (typeof GuestPermissions !== 'undefined' && typeof GuestPermissions.applyOperations === 'function') {
        GuestPermissions.applyOperations();
      }
    } catch (error) { /* 忽略 */ }
  },

  /**
   * 统一登录态同步入口：重新读 localStorage → 重绘全部页面。
   * 首次加载 / 登录 / 退出 / pageshow / visibilitychange / storage 都走这里。
   */
  syncAuthState() {
    this.renderAuthUI();
    try {
      if (typeof GuestPermissions !== 'undefined' && typeof GuestPermissions.refresh === 'function') {
        GuestPermissions.refresh();
      }
    } catch (error) {
      console.warn('[Auth] 游客权限刷新失败：', error);
    }
  },

  /** 兼容旧调用 */
  refresh() {
    this.syncAuthState();
  },

  toast(message, type = 'error') {
    if (typeof showToast === 'function') {
      showToast(message, type);
      return;
    }
    console.warn(`[Auth] ${message}`);
  },

  /* ------------------------------ 启动 ------------------------------ */

  init() {
    /* 首次加载：统一从 localStorage 读状态并渲染 */
    this.syncAuthState();
    /* 记住"用户刚刚动过手"：
       用来区分【用户主动点的写操作】（该给提示）和【后台自动流程】（该静默）。 */
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      ['click', 'keydown', 'submit', 'change'].forEach(type => {
        document.addEventListener(type, () => this._markUserAction(), true);
      });
    }
    /* 不再用 MutationObserver 持续监听：
       顶栏由 Layout.init() / showModal() 主动回调；
       动态数据交给 Store.onReady 事件驱动刷新，避免长任务卡顿。 */
    try {
      if (typeof Store !== 'undefined' && typeof Store.onReady === 'function') {
        Store.onReady(() => this.renderAuthUI());
      }
    } catch (error) { /* 忽略 */ }
  },
};

/* 多页面 / 多标签页登录态同步：
   storage = 同源其它标签页改了登录态；pageshow/focus/visibilitychange = 切回本页（含 bfcache）。 */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if ([Auth.FLAG_KEY, Auth.PASSWORD_KEY].includes(event.key)
        || event.key === 'pe_guest_permissions_v1') Auth.syncAuthState();
  });
  window.addEventListener('pageshow', () => Auth.syncAuthState());
  window.addEventListener('focus', () => Auth.syncAuthState());
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) Auth.syncAuthState();
    });
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => Auth.init());
  } else {
    Auth.init();
  }
}

window.Auth = Auth;
