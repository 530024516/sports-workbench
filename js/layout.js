/**
 * 公共布局 - 侧边栏 + 顶部栏
 * 所有页面共享
 */

const Layout = {
  DISPLAY_SETTINGS_KEY: 'pe_workbench_display_settings_v1',
  /** 遗留的旧折叠状态：启动时忽略并清理，保证每次刷新都是全展开 */
  LEGACY_SIDEBAR_COLLAPSED_KEY: 'pe_sidebar_collapsed',
  defaultDisplaySettings: {
    workspaceName: '体育老师工作台',
    teacherName: '体育老师',
    // {teacherName} 会自动替换成上面的称呼；老数据没有这个字段时回落为原文案
    welcomeMessage: '欢迎回来，{teacherName}！',
  },
  documentTitleSuffix: '',
  navigation: [
    { id: 'dashboard', label: '工作台首页', icon: '📊', href: 'index.html' },
    { id: 'ai-assistant', label: '体育 AI 助手', icon: '🤖', href: 'ai-assistant.html' },
    { id: 'knowledge-base', label: '体育知识库', icon: '📚', href: 'knowledge-base.html' },
    {
      id: 'teaching',
      label: '教学管理',
      icon: '📁',
      children: [
        { id: 'fitness', label: '体测数据', icon: '💪', href: 'fitness.html' },
        { id: 'lessons', label: '教案与资源', icon: '📋', href: 'lessons.html' },
        { id: 'unit-design', label: '大单元设计', icon: '🧩', href: 'unit-design.html' },
        { id: 'team-training', label: '校队训练计划', icon: '🏐', href: 'team-training.html' },
        { id: 'offline-resources', label: '离线资源库', icon: '📦', href: 'offline-resources.html' },
      ],
    },
    {
      id: 'events',
      label: '赛事管理',
      icon: '📁',
      children: [
        { id: 'sports-meet', label: '运动会编排', icon: '🏟️', href: 'sports-meet.html' },
      ],
    },
    {
      id: 'personal',
      label: '个人工具',
      icon: '🧰',
      children: [
        { id: 'fitness-assistant', label: '健身助手', icon: '🏋️', href: 'fitness-assistant.html' },
      ],
    },
  ],

  /** 手机端底部主导航：只放最高频的 5 个入口，其余进「更多」抽屉 */
  MOBILE_NAV: [
    { id: 'dashboard', label: '首页', icon: '🏠' },
    { id: 'fitness', label: '体测', icon: '💪' },
    { id: 'ai-assistant', label: 'AI 助手', icon: '🤖' },
    { id: 'knowledge-base', label: '知识库', icon: '📚' },
    { id: 'more', label: '更多', icon: '☰' },
  ],

  /** 「更多」抽屉分组：教学/赛事/个人沿用公共导航配置，其余单独归到「其他」 */
  MOBILE_MORE_GROUPS: [
    { title: '教学管理', navId: 'teaching' },
    { title: '赛事管理', navId: 'events' },
    { title: '个人工具', navId: 'personal' },
    { title: '其他', ids: ['ai-assistant', 'knowledge-base', 'settings'] },
  ],

  /** 外链导航项（新标签页打开）的 a 标签属性 */
  navTargetAttrs(item) {
    if (!item?.target) return '';
    return ` target="${this.escapeHTML(item.target)}" rel="${this.escapeHTML(item.rel || 'noopener noreferrer')}"`;
  },

  /** 在公共导航表里按 id 找项（含二级子项），避免手机端重复维护 href/icon */
  findNavItem(id) {
    for (const item of this.navigation) {
      if (item.id === id) return item;
      const child = item.children?.find(node => node.id === id);
      if (child) return child;
    }
    return null;
  },

  /** 手机端底部导航：所有页面统一由这里生成，入口位置/文案只维护一份 */
  mobileBottomNavHTML(activePage = '') {
    const tabs = this.MOBILE_NAV.map(entry => {
      if (entry.id === 'more') {
        return `<button type="button" class="mobile-tab mobile-more-btn" id="mobileMoreBtn" aria-expanded="false" aria-controls="mobileMoreDrawer">
          <span class="mobile-tab-icon">${entry.icon}</span><span class="mobile-tab-label">${entry.label}</span>
        </button>`;
      }
      const nav = this.findNavItem(entry.id);
      if (!nav) return '';
      const active = nav.id === activePage ? ' active' : '';
      return `<a class="mobile-tab nav-item${active}" data-page="${nav.id}" href="${nav.href}"${this.navTargetAttrs(nav)}>
        <span class="mobile-tab-icon">${entry.icon || nav.icon}</span><span class="mobile-tab-label">${entry.label}</span>
      </a>`;
    }).join('');
    return `<nav class="mobile-bottom-nav" id="mobileBottomNav" aria-label="手机端主导航">${tabs}</nav>`;
  },

  /** 「更多」底部抽屉：按分组列出全部模块，权限过滤沿用 GuestPermissions */
  mobileMoreDrawerHTML() {
    const visible = GuestPermissions.visibleNavigation();
    const groups = this.MOBILE_MORE_GROUPS.map(group => {
      const items = group.navId
        ? (visible.find(item => item.id === group.navId)?.children || [])
        : (group.ids || []).map(id => (id === 'settings'
          ? { id: 'settings', label: '设置', icon: '⚙️', href: 'settings.html?section=personal' }
          : visible.find(item => item.id === id))).filter(Boolean);
      if (!items.length) return '';
      return `<section class="mobile-drawer-group">
        <div class="mobile-drawer-group-title">${group.title}</div>
        <div class="mobile-drawer-links">
          ${items.map(item => `<a class="mobile-drawer-link nav-item" data-page="${item.id}" href="${item.href}"${this.navTargetAttrs(item)}>
            <span class="mobile-drawer-icon">${item.icon}</span><span>${this.escapeHTML(item.label)}</span>
          </a>`).join('')}
        </div>
      </section>`;
    }).join('');
    return `<div class="mobile-more-backdrop" id="mobileMoreBackdrop" hidden></div>
      <div class="mobile-more-drawer" id="mobileMoreDrawer" role="dialog" aria-modal="true" aria-label="更多模块" hidden>
        <div class="mobile-more-header">
          <strong>全部模块</strong>
          <button type="button" class="mobile-more-close" id="mobileMoreClose" aria-label="关闭更多菜单">✕</button>
        </div>
        <div class="mobile-more-body">${groups}</div>
      </div>`;
  },

  getDisplaySettings() {
    try {
      const saved = Store.read(this.DISPLAY_SETTINGS_KEY, {}) || {};
      return {
        workspaceName: typeof saved.workspaceName === 'string' && saved.workspaceName.trim()
          ? saved.workspaceName.trim() : this.defaultDisplaySettings.workspaceName,
        teacherName: typeof saved.teacherName === 'string' && saved.teacherName.trim()
          ? saved.teacherName.trim() : this.defaultDisplaySettings.teacherName,
        welcomeMessage: typeof saved.welcomeMessage === 'string' && saved.welcomeMessage.trim()
          ? saved.welcomeMessage.trim() : this.defaultDisplaySettings.welcomeMessage,
      };
    } catch (error) {
      console.error('读取工作台显示设置失败', error);
      return { ...this.defaultDisplaySettings };
    }
  },

  escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  },

  sidebarHTML() {
    const settings = this.getDisplaySettings();
    return `
    <aside class="sidebar" id="appSidebar">
      <div class="sidebar-brand">
        <div class="logo">🏃</div>
        <span class="brand-text" title="${this.escapeHTML(settings.workspaceName)}">${this.escapeHTML(settings.workspaceName)}</span>
      </div>
      <nav class="sidebar-nav">
        ${GuestPermissions.visibleNavigation().map(item => item.children
          ? `<div class="nav-group" data-nav-group="${item.id}">
              <div class="nav-group-title" data-tip="${this.escapeHTML(item.label)}">
                <span class="nav-icon">${item.icon}</span>
                <span class="nav-text">${item.label}</span>
              </div>
              <div class="nav-submenu" id="navGroup-${item.id}">
                ${item.children.map(child => `<a class="nav-item nav-subitem" data-page="${child.id}" href="${child.href}" data-tip="${this.escapeHTML(child.label)}">
                  <span class="nav-icon">${child.icon}</span><span class="nav-text">${child.label}</span>
                </a>`).join('')}
              </div>
            </div>`
          : `<a class="nav-item nav-root-item" data-page="${item.id}" href="${item.href}"${this.navTargetAttrs(item)} data-tip="${this.escapeHTML(item.label)}">
              <span class="nav-icon">${item.icon}</span><span class="nav-text">${item.label}</span>
            </a>`
        ).join('')}
      </nav>
      <div class="sidebar-footer">
        <a class="nav-item nav-root-item settings-entry" data-page="settings" href="settings.html?section=personal"
           data-tip="设置" title="设置中心">
          <span class="nav-icon">⚙️</span><span class="nav-text">设置</span>
        </a>
        <div class="user-mini">
          <div class="avatar">体</div>
          <div class="user-info">
            <div class="user-name">${this.escapeHTML(settings.teacherName)}</div>
            <div class="user-role">教师</div>
          </div>
        </div>
      </div>
    </aside>
    `;
  },

  topbarHTML(title, breadcrumb) {
    const now = new Date();
    const dateStr = `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const weekStr = `星期${weekdays[now.getDay()]}`;
    return `
      <header class="topbar">
        <div class="topbar-left">
          <button class="topbar-hamburger" type="button" id="mobileNavToggle"
                  aria-label="打开导航菜单" aria-expanded="false" aria-controls="appSidebar">☰</button>
          <button class="topbar-btn sidebar-collapse-toggle" type="button" id="sidebarCollapseToggle"
                  aria-label="收起侧边栏" aria-expanded="true"
                  title="收起侧边栏（给内容更多空间）"
                  onclick="Layout.toggleSidebar()">☰</button>
          <div>
            <div class="topbar-title">${title}</div>
            <div class="topbar-breadcrumb">
              <span>工作台</span>
              <span>${breadcrumb}</span>
            </div>
          </div>
        </div>
        <div class="topbar-right">
          <span class="tag topbar-offline-badge" id="offlineBadge" hidden
                title="网络不可用：所有数据仍完整保存在本机，联网后自动同步">🌐 离线模式（数据保存在本机）</span>
          <button class="topbar-btn" type="button" aria-label="设置中心" title="设置中心" onclick="Layout.openSettings()">⚙️</button>
          <button class="topbar-btn admin-topbar-btn" type="button" id="adminToggleBtn"
                  aria-label="管理员登录" title="登录后可新增 / 编辑 / 删除数据"
                  onclick="Auth.toggle()">🔒 管理员登录</button>
          <span class="topbar-admin-status" id="adminStatus" hidden style="display:none">✓ 已登录 · 管理员</span>
          <button class="topbar-btn admin-topbar-btn admin-logout-btn" type="button" id="adminLogoutBtn"
                  aria-label="退出登录" title="退出管理员模式（回到游客只读）"
                  hidden style="display:none" onclick="Auth.requestLogout()">退出登录</button>
          <div class="topbar-date">
            <span>📅</span>
            <span>${dateStr} ${weekStr}</span>
          </div>
        </div>
      </header>
    `;
  },

  /** 🌐 离线状态标签：连续超时后由 Store 点亮，网络恢复后自动隐藏 */
  syncOfflineBadge() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const badge = document.getElementById('offlineBadge');
    if (!badge) return;
    /* 跨 iframe：父页自己的 Store 没记录过网络失败，但子页会把 store:network 转发上来，
       所以优先用事件带来的真实网络状态，其次才看本页 Store。 */
    const fromEvent = typeof window !== 'undefined' ? window.__offlineFromEvent : undefined;
    const offline = typeof fromEvent === 'boolean'
      ? fromEvent
      : (typeof Store !== 'undefined' && typeof Store.isOfflineMode === 'function'
        ? Store.isOfflineMode()
        : (typeof Store !== 'undefined' && Store.cloudState === 'off'));
    badge.hidden = !offline;
  },

  /** 幂等绑定：状态变化 / 同步事件 / 浏览器恢复网络 / 窗口重新聚焦都刷新标签 */
  bindOfflineBadge() {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    if (window.__offlineBadgeBound) return;
    window.__offlineBadgeBound = true;
    const refresh = () => this.syncOfflineBadge();
    window.addEventListener('store:network', event => {
      if (event && typeof event.detail?.offline === 'boolean') {
        window.__offlineFromEvent = event.detail.offline;
      }
      refresh();
    });
    window.addEventListener('store:sync', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', () => {
      /* 优先走 Store 的网络恢复自愈：延期队列回队 + 重排续传 + 撤离线标签 */
      if (typeof Store !== 'undefined' && typeof Store.handleOnline === 'function') {
        Store.handleOnline('online 事件（Layout）');
      } else if (typeof Store !== 'undefined' && typeof Store.sync === 'function') {
        Store.sync();
      }
      refresh();
    });
    this.syncOfflineBadge();
  },

  init(pageName, title, breadcrumb) {
    /* 页面守卫：游客访问未授权模块时渲染无权限页并中断业务初始化，
       避免任何 Store/API 读取与本地缓存闪现。 */
    const pageKey = this.resolvePage(pageName);
    if (!GuestPermissions.guard(pageKey)) {
      throw new Error('[游客权限] 当前模块未授权，已停止初始化');
    }
    const root = document.getElementById('app');
    if (!root) return;
    this.documentTitleSuffix = document.title.split(' - ').slice(1).join(' - ') || breadcrumb || title;

    if (new URLSearchParams(window.location.search).get('embed') === '1') {
      const isReportsView = new URLSearchParams(window.location.search).get('view') === 'reports';
      root.innerHTML = `<div class="embedded-page${isReportsView ? ' embedded-reports-only' : ''}"><div class="page-content" id="page-content"></div></div>`;
      return;
    }

    /* 🚫 分组菜单永久展开：忽略并清理旧折叠状态，每次刷新都从全展开开始 */
    this.clearLegacySidebarState();
    this.applySidebarState(false);

    const activePage = this.resolvePage(pageName);
    root.innerHTML = `
      <div class="app-layout">
        ${this.sidebarHTML()}
        <div class="mobile-nav-backdrop" id="mobileNavBackdrop"></div>
        <div class="main-area">
          ${this.topbarHTML(title, breadcrumb)}
          <div class="page-content" id="page-content">
            <!-- 页面内容注入点 -->
          </div>
        </div>
      </div>
      ${this.mobileBottomNavHTML(activePage)}
      ${this.mobileMoreDrawerHTML()}
    `;

    /* 顶栏是这里重建的：必须立刻用真实登录态重刷一次，
       否则晚于 Auth.init() 渲染的页面会停在「管理员登录」。 */
    try {
      if (typeof Auth !== 'undefined' && typeof Auth.renderAuthUI === 'function') Auth.renderAuthUI();
    } catch (error) { /* 忽略 */ }

    this.bindMobileNav(root);
    this.bindSidebarTooltip(root);
    this.bindOfflineBadge();          // 🌐 顶栏离线状态标签（断网时显示）
    this.applySidebarState(false);

    this.applyDisplaySettings(root);
    window.addEventListener('storage', event => {
    if (event.key === this.DISPLAY_SETTINGS_KEY) this.applyDisplaySettings(root);
    });

    const activeItem = root.querySelector(`.nav-item[data-page="${activePage}"]`);
    if (activeItem) activeItem.classList.add('active');
  },

  /* ==========================================================================
   * 侧边栏折叠
   * ========================================================================== */

  /** 🧹 清理旧折叠状态：它不再影响任何页面，刷新永远是全展开 */
  clearLegacySidebarState() {
    try { localStorage.removeItem(this.LEGACY_SIDEBAR_COLLAPSED_KEY); } catch (error) { /* 忽略 */ }
  },

  /** 兼容旧调用：不再读取本地存储，永远返回「未折叠」 */
  isSidebarCollapsed() { return false; },

  /** 兼容旧调用：不再持久化，只清理遗留键（☰ 只在本次会话内生效） */
  saveSidebarCollapsed() { this.clearLegacySidebarState(); },

  /** 把当前展开状态应用到页面（body 上的 class 驱动全部样式） */
  applySidebarState(collapsed) {
    const isCollapsed = !!collapsed;
    document.body.classList.toggle('sidebar-collapsed', isCollapsed);
    const toggle = document.getElementById('sidebarCollapseToggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
      toggle.setAttribute('aria-label', isCollapsed ? '展开侧边栏' : '收起侧边栏');
      toggle.title = isCollapsed ? '展开侧边栏' : '收起侧边栏（给内容更多空间）';
    }
    return isCollapsed;
  },

  /** 点 ☰ → 只在本次会话折叠 / 展开，绝不写回 localStorage */
  toggleSidebar() {
    const collapsed = !document.body.classList.contains('sidebar-collapsed');
    this.applySidebarState(collapsed);
    this.clearLegacySidebarState();
    return collapsed;
  },

  /**
   * 折叠态的悬浮提示：鼠标停在图标上，右侧弹一个黑色小框写清楚这是什么。
   * 用 fixed 定位（不放在侧边栏里），避免被 .sidebar-nav 的 overflow 裁掉。
   */
  bindSidebarTooltip(root) {
    const sidebar = root.querySelector('.sidebar');
    if (!sidebar) return;
    let tip = null;

    const hide = () => {
      if (tip) { tip.remove(); tip = null; }
    };

    root.querySelectorAll('.nav-item, .nav-group-title').forEach(item => {
      item.addEventListener('mouseenter', () => {
        if (!document.body.classList.contains('sidebar-collapsed')) return;
        const label = item.getAttribute('data-tip');
        if (!label) return;
        hide();
        const itemRect = item.getBoundingClientRect();
        const sidebarRect = sidebar.getBoundingClientRect();
        tip = document.createElement('div');
        tip.className = 'sidebar-tip';
        tip.textContent = label;
        tip.style.top = `${itemRect.top + itemRect.height / 2}px`;
        tip.style.left = `${sidebarRect.right + 10}px`;
        document.body.appendChild(tip);
      });
      item.addEventListener('mouseleave', hide);
      item.addEventListener('click', hide);
    });

    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
  },

  /**
   * 手机端汉堡菜单：侧边栏在窄屏下是"抽屉"（CSS 控制滑入滑出），
   * 这里只负责开关状态与各种关闭时机。
   * 桌面端点了也没用（抽屉按钮在 >768px 时不显示）。
   */
  bindMobileNav(root) {
    const toggle = root.querySelector('#mobileNavToggle');
    const backdrop = root.querySelector('#mobileNavBackdrop');
    const sidebar = root.querySelector('.sidebar');

    if (toggle && sidebar) {
      const setOpen = open => {
        document.body.classList.toggle('mobile-nav-open', open);
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggle.textContent = open ? '✕' : '☰';
      };

      toggle.addEventListener('click', event => {
        event.stopPropagation();
        setOpen(!document.body.classList.contains('mobile-nav-open'));
      });
      if (backdrop) backdrop.addEventListener('click', () => setOpen(false));
      // 点导航项后自动收起（手机上挡住了内容）
      sidebar.querySelectorAll('.nav-item, .nav-subitem').forEach(item => {
        item.addEventListener('click', () => setOpen(false));
      });
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape') setOpen(false);
      });
      // 转屏 / 窗口变宽 → 自动收起抽屉
      window.addEventListener('resize', () => {
        if (window.innerWidth > 768) setOpen(false);
      });
    }

    /* 手机端底部「更多」抽屉：与上面的侧边栏抽屉互不依赖，
       无权限页没有汉堡按钮时也能正常打开、关闭和跳转。 */
    const moreBtn = root.querySelector('#mobileMoreBtn');
    const moreDrawer = root.querySelector('#mobileMoreDrawer');
    const moreBackdrop = root.querySelector('#mobileMoreBackdrop');
    const moreClose = root.querySelector('#mobileMoreClose');
    if (!moreBtn || !moreDrawer) return;

    const setMoreOpen = open => {
      moreDrawer.hidden = !open;
      if (moreBackdrop) moreBackdrop.hidden = !open;
      moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      document.body.classList.toggle('mobile-more-open', open);
    };
    moreBtn.addEventListener('click', event => {
      event.stopPropagation();
      setMoreOpen(moreDrawer.hidden);
    });
    if (moreClose) moreClose.addEventListener('click', () => setMoreOpen(false));
    if (moreBackdrop) moreBackdrop.addEventListener('click', () => setMoreOpen(false));
    moreDrawer.querySelectorAll('a').forEach(item => {
      item.addEventListener('click', () => setMoreOpen(false));
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') setMoreOpen(false);
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 768) setMoreOpen(false);
    });
  },

  /** 把欢迎语里的 {teacherName} 替换成当前称呼 */
  formatWelcomeMessage(settings = this.getDisplaySettings()) {
    return String(settings.welcomeMessage || this.defaultDisplaySettings.welcomeMessage)
      .replace(/\{teacherName\}/g, settings.teacherName);
  },

  applyDisplaySettings(root = document) {
    const settings = this.getDisplaySettings();
    const brand = root.querySelector('.brand-text');
    const teacher = root.querySelector('.sidebar-footer .user-name');
    const greeting = root.querySelector('#dashboardGreeting')
      || root.querySelector('#dashboardGreetingName');
    if (brand) brand.textContent = settings.workspaceName;
    if (teacher) teacher.textContent = settings.teacherName;
    if (greeting) greeting.textContent = this.formatWelcomeMessage(settings);
    if (this.documentTitleSuffix) {
      document.title = `${settings.workspaceName} - ${this.documentTitleSuffix}`;
    }
  },

  /** 顶栏齿轮：进入可视化设置中心 */
  openSettings(section = 'personal') {
    window.location.href = `settings.html?section=${encodeURIComponent(section)}`;
  },

  openDisplaySettings() {
    const settings = this.getDisplaySettings();
    showModal('工作台显示设置', `
      <form id="displaySettingsForm" onsubmit="return false;">
        <div class="form-group">
          <label for="displayWorkspaceName">工作台名称</label>
          <input id="displayWorkspaceName" class="form-control" name="workspaceName" maxlength="40" required value="${this.escapeHTML(settings.workspaceName)}">
        </div>
        <div class="form-group">
          <label for="displayTeacherName">老师称呼</label>
          <input id="displayTeacherName" class="form-control" name="teacherName" maxlength="30" required value="${this.escapeHTML(settings.teacherName)}">
        </div>
        <div class="form-group">
          <label for="displayWelcomeMessage">首页欢迎语（可用 {teacherName}）</label>
          <input id="displayWelcomeMessage" class="form-control" name="welcomeMessage" maxlength="80" value="${this.escapeHTML(settings.welcomeMessage)}">
        </div>
      </form>
    `, `
      <button class="btn btn-ghost" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="Layout.saveDisplaySettings(this)">保存</button>
    `);
  },

  saveDisplaySettings(button) {
    const form = button.closest('.modal-overlay')?.querySelector('#displaySettingsForm');
    if (!form) return;
    const formData = new FormData(form);
    const workspaceName = String(formData.get('workspaceName') || '').trim();
    const teacherName = String(formData.get('teacherName') || '').trim();
    const welcomeMessage = String(formData.get('welcomeMessage') || '').trim();
    if (!workspaceName || !teacherName) {
      showToast('请填写工作台名称和老师称呼。', 'error');
      return;
    }
    const settings = {
      workspaceName, teacherName,
      welcomeMessage: welcomeMessage || this.defaultDisplaySettings.welcomeMessage,
    };
    try {
      Store.write(this.DISPLAY_SETTINGS_KEY, settings);
    } catch (error) {
      console.error('保存工作台显示设置失败', error);
      showToast('设置保存失败，请检查浏览器本地存储空间或权限。', 'error');
      return;
    }
    this.applyDisplaySettings();
    closeModal(button);
    showToast('工作台显示设置已保存。');
  },

  resolvePage(pageName) {
    const pageAliases = {
      registration: 'sports-meet',
      arrange: 'sports-meet',
      schedule: 'sports-meet',
      results: 'sports-meet',
      print: 'sports-meet',
      'print-center': 'sports-meet',
    };
    return pageAliases[pageName] || pageName;
  },

  /**
   * 把嵌在 sports-meet iframe 里的弹窗定位到【父窗口当前可见区域】正中。
   * 父页会把 iframe 高度撑到内容全高（可达数千 px），iframe 内的 position:fixed
   * 相对的是整个 iframe 视口而不是用户屏幕；这里换算可见交集，保证弹窗始终居中可用。
   */
  centerEmbedModal(backdrop, modal) {
    if (!backdrop || !modal) return () => {};
    let cleanup = () => {};
    const place = () => {
      let leftBound = 0;
      let topBound = 0;
      let rightBound = window.innerWidth;
      let bottomBound = window.innerHeight;
      try {
        if (window.parent && window.parent !== window) {
          const frame = [...window.parent.document.querySelectorAll('iframe.sports-meet-frame')]
            .find(item => item.contentWindow === window);
          if (frame) {
            const r = frame.getBoundingClientRect();
            leftBound = Math.max(0, -r.left);
            topBound = Math.max(0, -r.top);
            rightBound = Math.min(window.innerWidth, window.parent.innerWidth - r.left);
            bottomBound = Math.min(window.innerHeight, window.parent.innerHeight - r.top);
          }
        }
      } catch (error) { /* 跨域时退回 iframe 自身视口 */ }
      const viewW = Math.max(120, rightBound - leftBound);
      const viewH = Math.max(120, bottomBound - topBound);
      modal.style.transform = 'none';
      modal.style.maxHeight = `${Math.max(160, Math.min(window.innerHeight, viewH) - 16)}px`;
      const width = modal.offsetWidth;
      const height = modal.offsetHeight;
      const cx = leftBound + viewW / 2;
      const cy = topBound + viewH / 2;
      modal.style.position = 'fixed';
      modal.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, cx - width / 2))}px`;
      modal.style.top = `${Math.max(8, Math.min(window.innerHeight - height - 8, cy - height / 2))}px`;
      modal.style.margin = '0';
    };
    place();
    // 弹窗刚插入 DOM 时可能尚未完成布局（offsetWidth=0），下一帧再校准一次
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => { place(); requestAnimationFrame(place); });
    }
    try {
      if (window.parent && window.parent !== window) {
        window.parent.addEventListener('scroll', place, { passive: true });
        window.parent.addEventListener('resize', place);
        cleanup = () => {
          window.parent.removeEventListener('scroll', place);
          window.parent.removeEventListener('resize', place);
        };
      }
    } catch (error) { /* 忽略 */ }
    return cleanup;
  },

  /* 🚫 分组折叠已取消：保留这两个方法只为兼容旧调用，不再做任何折叠动作 */
  toggleNavigationGroup() {},

  setNavigationGroupExpanded(groupId) {
    const group = document.querySelector(`.nav-group[data-nav-group="${groupId}"]`);
    const submenu = group?.querySelector('.nav-submenu');
    if (submenu) submenu.hidden = false;   // 只允许「保持展开」，不允许收起
  },
};

/* ============================ 游客权限管理 ============================ */
/**
 * 管理员在设置中心勾选游客可见模块与只读能力。
 * 前端只做体验与页面守卫：真正写权限由服务端 /api/data 的管理员密码校验保证。
 */
const GuestPermissions = {
  KEY: 'pe_guest_permissions_v1',

  DEFAULT: {
    enabled: true,
    modules: {
      home: true,
      sportsMeet: false,
      fitness: false,
      lessons: false,
      unitDesign: false,
      teamTraining: false,
      offlineResources: false,
      knowledgeBase: false,
      fitnessAssistant: false,
      aiAssistant: false,
    },
    allowExport: false,
    allowPrint: false,
    allowAI: false,
    showHomeStats: false,
  },

  MODULE_LABELS: {
    home: '工作台首页',
    sportsMeet: '赛事管理/运动会编排',
    fitness: '体测数据',
    lessons: '教案与资源',
    unitDesign: '大单元设计',
    teamTraining: '校队训练计划',
    offlineResources: '离线资源库',
    knowledgeBase: '体育知识库',
    fitnessAssistant: '健身助手',
    aiAssistant: '体育 AI 助手',
  },

  PAGE_MODULES: {
    dashboard: 'home',
    'sports-meet': 'sportsMeet',
    fitness: 'fitness',
    lessons: 'lessons',
    'unit-design': 'unitDesign',
    'team-training': 'teamTraining',
    'offline-resources': 'offlineResources',
    'knowledge-base': 'knowledgeBase',
    'fitness-assistant': 'fitnessAssistant',
    'ai-assistant': 'aiAssistant',
  },

  FILE_PAGES: {
    'index.html': 'dashboard',
    'sports-meet.html': 'sports-meet',
    'fitness.html': 'fitness',
    'lessons.html': 'lessons',
    'unit-design.html': 'unit-design',
    'team-training.html': 'team-training',
    'offline-resources.html': 'offline-resources',
    'knowledge-base.html': 'knowledge-base',
    'fitness-assistant.html': 'fitness-assistant',
    'ai-assistant.html': 'ai-assistant',
  },

  _cache: null,

  escapeHTML(value) {
    return Layout.escapeHTML(value);
  },

  /** 键不存在、旧数据或缺字段时一律回退默认值，绝不抛错 */
  load() {
    const defaults = this.DEFAULT;
    const fresh = () => ({ ...defaults, modules: { ...defaults.modules } });
    try {
      if (typeof Store === 'undefined' || typeof Store.read !== 'function') return fresh();
      const raw = Store.read(this.KEY, null);
      if (!raw || typeof raw !== 'object') return fresh();
      const modules = { ...defaults.modules };
      Object.keys(modules).forEach(key => {
        if (typeof raw.modules?.[key] === 'boolean') modules[key] = raw.modules[key];
      });
      return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
        modules,
        allowExport: Boolean(raw.allowExport),
        allowPrint: Boolean(raw.allowPrint),
        allowAI: Boolean(raw.allowAI),
        showHomeStats: Boolean(raw.showHomeStats),
      };
    } catch (error) {
      console.warn('[游客权限] 读取配置失败，使用默认值：', error);
      return fresh();
    }
  },

  get() {
    if (!this._cache) this._cache = this.load();
    return this._cache;
  },

  invalidate() {
    this._cache = null;
  },

  isAdmin() {
    // 未加载 Auth 的环境（独立组件 / 测试沙箱）不做权限收窄
    if (typeof Auth === 'undefined' || typeof Auth.isAdmin !== 'function') return true;
    return Auth.isAdmin();
  },

  pageModule(pageKey) {
    return this.PAGE_MODULES[pageKey] || pageKey;
  },

  canView(moduleKey) {
    if (this.isAdmin()) return true;
    const config = this.get();
    if (!config.enabled) return true;
    // 未纳入配置表的页面（如设置中心）保持原有行为，不误锁
    if (!Object.prototype.hasOwnProperty.call(config.modules, moduleKey)) return true;
    return config.modules[moduleKey] === true;
  },

  canViewNav(navId) {
    return this.canView(this.pageModule(navId));
  },

  can(action) {
    if (this.isAdmin()) return true;
    const config = this.get();
    if (!config.enabled) return true;
    if (action === 'export') return config.allowExport;
    if (action === 'print') return config.allowPrint;
    if (action === 'ai') return config.allowAI;
    if (action === 'homeStats') return config.showHomeStats;
    return false;
  },

  currentPageKey() {
    try {
      const file = String(window.location.pathname || '').split('/').pop() || 'index.html';
      return this.FILE_PAGES[file] || '';
    } catch (error) { return ''; }
  },

  /** 按权限过滤导航；分组下没有任何可见子项时整组隐藏 */
  visibleNavigation() {
    if (this.isAdmin()) return Layout.navigation;
    const config = this.get();
    if (!config.enabled) return Layout.navigation;
    return Layout.navigation
      .map(item => {
        if (!item.children) return this.canViewNav(item.id) ? item : null;
        const children = item.children.filter(child => this.canViewNav(child.id));
        return children.length ? { ...item, children } : null;
      })
      .filter(Boolean);
  },

  navHTML() {
    return this.visibleNavigation().map(item => item.children
      ? `<div class="nav-group" data-nav-group="${item.id}">
          <div class="nav-group-title" data-tip="${this.escapeHTML(item.label)}">
            <span class="nav-icon">${item.icon}</span><span class="nav-text">${item.label}</span>
          </div>
          <div class="nav-submenu" id="navGroup-${item.id}">
            ${item.children.map(child => `<a class="nav-item nav-subitem" data-page="${child.id}" href="${child.href}" data-tip="${this.escapeHTML(child.label)}">
              <span class="nav-icon">${child.icon}</span><span class="nav-text">${child.label}</span>
            </a>`).join('')}
          </div>
        </div>`
      : `<a class="nav-item nav-root-item" data-page="${item.id}" href="${item.href}"${Layout.navTargetAttrs(item)} data-tip="${this.escapeHTML(item.label)}">
          <span class="nav-icon">${item.icon}</span><span class="nav-text">${item.label}</span>
        </a>`).join('');
  },

  /** 页面守卫：未授权时渲染无权限页并返回 false，业务 JS 必须据此中止初始化 */
  guard(pageKey) {
    const moduleKey = this.pageModule(pageKey);
    if (!this.canView(moduleKey)) {
      this.renderNoAccess(moduleKey);
      return false;
    }
    this.applyNavigation();
    this.applyOperations();
    return true;
  },

  renderNoAccess(moduleKey) {
    const app = document.getElementById('app');
    if (!app) return;
    const label = this.MODULE_LABELS[moduleKey] || '此模块';
    app.innerHTML = `
      <div class="app-layout">
        <aside class="sidebar" id="appSidebar">
          <div class="sidebar-brand">
            <div class="logo">🏃</div><span class="brand-text">体育老师工作台</span>
          </div>
          <nav class="sidebar-nav">${this.navHTML()}</nav>
          <div class="sidebar-footer">
            <a class="nav-item nav-root-item" href="index.html" data-tip="返回首页">
              <span class="nav-icon">🏠</span><span class="nav-text">返回首页</span>
            </a>
          </div>
        </aside>
        <div class="main-area">
          ${Layout.topbarHTML('无权限访问', '首页')}
          <div class="guest-no-access">
            <div class="guest-no-access-icon">🔒</div>
            <h2>游客暂无权限查看此模块</h2>
            <p>「${this.escapeHTML(label)}」未对游客开放，请联系管理员开启权限。</p>
            <a class="btn btn-primary" href="index.html">返回首页</a>
          </div>
        </div>
      </div>
      ${Layout.mobileBottomNavHTML('')}
      ${Layout.mobileMoreDrawerHTML()}
      `;
    try { Layout.bindMobileNav(app); } catch (error) { /* 忽略 */ }
    /* 无权限页也保留顶栏登录入口，退出后仍可就地重新登录 */
    try {
      if (typeof Auth !== 'undefined' && typeof Auth.refreshTopbar === 'function') Auth.refreshTopbar();
    } catch (error) { /* 忽略 */ }
    try { document.title = '无权限访问 - 体育老师工作台'; } catch (error) { /* 忽略 */ }
  },

  /** 已渲染导航的动态隐藏（登录/退出后无需整页刷新） */
  applyNavigation() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    const admin = this.isAdmin();
    document.querySelectorAll('.nav-item[data-page]').forEach(node => {
      const allowed = admin || this.canViewNav(node.getAttribute('data-page') || '');
      node.style.display = allowed ? '' : 'none';
      node.classList.toggle('guest-hidden', !allowed);
    });
    document.querySelectorAll('.nav-group[data-nav-group]').forEach(group => {
      const submenu = group.querySelector('.nav-submenu');
      if (!submenu) return;
      const visible = [...submenu.querySelectorAll('.nav-item')].some(node => node.style.display !== 'none');
      group.style.display = visible ? '' : 'none';
    });
  },

  /** 导出/打印/AI 按钮按开关显示；管理员不受影响 */
  applyOperations() {
    if (typeof document === 'undefined' || !document.querySelectorAll) return;
    if (this.isAdmin()) {
      document.querySelectorAll('[data-guest-hidden]').forEach(node => {
        node.style.removeProperty('display');
        node.removeAttribute('data-guest-hidden');
      });
      return;
    }
    const config = this.get();
    document.querySelectorAll('[onclick], button').forEach(node => {
      if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') return;
      const text = `${node.getAttribute('onclick') || ''} ${node.textContent || ''}`;
      let hidden = false;
      if (/export|download|copy|导出|复制|下载/i.test(text) && !config.allowExport) hidden = true;
      if (/print|打印/i.test(text) && !config.allowPrint) hidden = true;
      if (/\bAI\b|generate|生成|智能/i.test(text) && !config.allowAI) hidden = true;
      if (hidden) {
        node.style.setProperty('display', 'none', 'important');
        node.setAttribute('data-guest-hidden', '1');
      }
    });
  },

  /** 配置变化后刷新：导航、操作按钮、当前页面守卫 */
  refresh() {
    this.invalidate();
    this.applyNavigation();
    this.applyOperations();
    const pageKey = this.currentPageKey();
    if (pageKey && !this.isAdmin()) {
      const moduleKey = this.pageModule(pageKey);
      if (!this.canView(moduleKey)) this.renderNoAccess(moduleKey);
    }
  },
};

// Toast 工具
function showToast(message, type = 'success') {
  // 移除已有 toast
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  const icon = type === 'success' ? '✅' : type === 'error' ? '❌' : 'ℹ️';
  toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;
  document.body.appendChild(toast);

  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

// 模态框工具
function showModal(title, bodyHTML, footerHTML = '', overlayClass = '') {
  const overlay = document.createElement('div');
  overlay.className = `modal-overlay${overlayClass ? ` ${overlayClass}` : ''}`;
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <h2 class="modal-title">${title}</h2>
        <button class="modal-close" onclick="closeModal(this)">&times;</button>
      </div>
      <div class="modal-body">${bodyHTML}</div>
      ${footerHTML ? `<div class="modal-footer">${footerHTML}</div>` : ''}
    </div>
  `;
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('show'));
  overlay.addEventListener('click', e => {
    if (e.target === overlay) closeModal(overlay.querySelector('.modal-close'));
  });
  /* 弹窗里的按钮是后插进来的，插入后按当前权限刷一次（不再靠 MutationObserver） */
  try {
    if (typeof Auth !== 'undefined' && typeof Auth.renderAuthUI === 'function') Auth.renderAuthUI();
  } catch (error) { /* 忽略 */ }
  return overlay;
}

function closeModal(btn) {
  // ⚠️ 空值保护：关闭时按钮可能已经被移除 / 还没插入 DOM，
  //    直接 btn.closest() 会抛 "Cannot read properties of undefined (reading 'closest')"，
  //    一次报错就打断整条流程（关弹窗失败 → 页面状态错乱）。
  if (!btn) return;
  const overlay = typeof btn.closest === 'function' ? btn.closest('.modal-overlay') : null;
  if (overlay) {
    overlay.classList.remove('show');
    setTimeout(() => overlay.remove(), 300);
  }
}

// 格式化日期
function formatDate(dateStr) {
  const d = new Date(dateStr);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
