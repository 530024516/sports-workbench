/**
 * 校队训练计划（小学排球校队 · 云端同步模块）
 *
 * 所有数据统一经 Store.read/write('pe_team_training_v1') 读写：
 *   · 本地：Store 镜像到 localStorage；
 *   · 云端：服务端把整份档案作为 singleton 写进 app_settings（id = pe_team_training_v1）。
 * 页面通过 Store.onReady + store:sync / store:recovered 跟随云端刷新，实现跨设备使用。
 * AI 生成沿用 AIConfig + /api/ai 无状态代理。
 */
'use strict';

const TeamTraining = {
  STORAGE_KEY: 'pe_team_training_v1',
  /** 归档上限：只保留最近若干份快照，避免整份档案越同步越大（更老的请先导出 JSON） */
  MAX_ARCHIVES: 40,
  SECTIONS: [
    { id: 'lesson', label: '课时 / 日计划', icon: '📅' },
    { id: 'week', label: '周训练计划', icon: '🗓️' },
    { id: 'term', label: '学期 / 阶段计划', icon: '📈' },
    { id: 'players', label: '队员成长档案', icon: '👧' },
    { id: 'archive', label: '训练归档库', icon: '🗄️' },
    { id: 'personal', label: '个人训练记录', icon: '📝' },
    { id: 'ai', label: 'AI 生成训练计划', icon: '🤖' },
  ],
  WEEKDAYS: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
  GROWTH_TYPES: ['测试', '课堂表现', '比赛', '评语'],

  state: null,
  section: 'lesson',
  editingLessonId: null,
  editingPlayerId: null,
  editingTermId: null,
  editingPersonalId: null,
  aiDraft: null,
  drawerPlayerId: null,
  dayModalDate: null,

  /* ============================ 基础工具 ============================ */

  defaults() {
    return {
      version: 1,
      teamName: '小学排球校队',
      coachName: '校队教练',
      currentWeekStart: this.mondayOf(this.todayISO()),
      lessons: [],
      weeks: [],
      terms: [],
      players: [],
      archives: [],
      personalLogs: [],
    };
  },

  clone(value) {
    try {
      if (typeof structuredClone === 'function') return structuredClone(value);
    } catch (error) { /* 回退 JSON */ }
    return JSON.parse(JSON.stringify(value));
  },

  arr(value) { return Array.isArray(value) ? value : []; },

  normalize(raw) {
    const base = this.defaults();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
    const result = {
      version: 1,
      teamName: typeof raw.teamName === 'string' && raw.teamName.trim() ? raw.teamName.trim() : base.teamName,
      coachName: typeof raw.coachName === 'string' && raw.coachName.trim() ? raw.coachName.trim() : base.coachName,
      currentWeekStart: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.currentWeekStart || '')) ? raw.currentWeekStart : base.currentWeekStart,
      lessons: this.arr(raw.lessons).map(item => this.normalizeLesson(item)),
      weeks: this.arr(raw.weeks).map(item => ({
        id: String(item?.id || this.uid('W')),
        weekStart: String(item?.weekStart || base.currentWeekStart),
        weekEnd: String(item?.weekEnd || this.addDays(item?.weekStart || base.currentWeekStart, 6)),
        focus: String(item?.focus || ''),
        summary: item?.summary && typeof item.summary === 'object' ? { ...item.summary } : {},
        expectedMinutes: Number(item?.expectedMinutes) || 0,
        expectedLoad: String(item?.expectedLoad || ''),
        note: String(item?.note || ''),
      })),
      terms: this.arr(raw.terms).map(item => ({
        id: String(item?.id || this.uid('T')),
        name: String(item?.name || ''),
        startDate: String(item?.startDate || ''),
        endDate: String(item?.endDate || ''),
        goals: String(item?.goals || ''),
        phases: this.arr(item?.phases).map(phase => ({
          id: String(phase?.id || this.uid('P')),
          name: String(phase?.name || ''),
          startDate: String(phase?.startDate || ''),
          endDate: String(phase?.endDate || ''),
          focus: String(phase?.focus || ''),
          lessons: String(phase?.lessons || ''),
        })),
        weeklyFocus: String(item?.weeklyFocus || ''),
        lessonAllocation: String(item?.lessonAllocation || ''),
        assessments: this.arr(item?.assessments).map(a => ({
          id: String(a?.id || this.uid('A')),
          item: String(a?.item || ''),
          standard: String(a?.standard || ''),
        })),
        note: String(item?.note || ''),
        archived: Boolean(item?.archived),
      })),
      players: this.arr(raw.players).map(item => this.normalizePlayer(item)),
      // 归档按「最新在前」保存，只同步最近 MAX_ARCHIVES 份，避免整份档案无限膨胀
      archives: this.arr(raw.archives).slice(0, this.MAX_ARCHIVES).map(item => ({
        id: String(item?.id || this.uid('AR')),
        type: String(item?.type || 'week'),
        title: String(item?.title || '未命名归档'),
        period: String(item?.period || ''),
        createdAt: String(item?.createdAt || new Date().toISOString()),
        snapshot: item?.snapshot && typeof item.snapshot === 'object' ? item.snapshot : {},
      })),
      personalLogs: this.arr(raw.personalLogs).map(item => ({
        id: String(item?.id || this.uid('PL')),
        date: String(item?.date || this.todayISO()),
        content: String(item?.content || ''),
        duration: Number(item?.duration) || 0,
        intensity: String(item?.intensity || '中'),
        note: String(item?.note || ''),
      })),
    };
    return result;
  },

  /** 兼容旧文本：a | b | c 拆三列；不含竖线的旧文本整段放进动作名称 */
  normalizeTechnique(value) {
    const list = Array.isArray(value) ? value : String(value || '').split(/\r?\n/);
    return list.map(item => {
      if (item && typeof item === 'object') {
        return {
          id: String(item.id || this.uid('K')),
          name: String(item.name ?? '').trim(),
          sets: String(item.sets ?? '').trim(),
          format: String(item.format ?? '').trim(),
        };
      }
      const line = String(item || '').trim();
      if (!line) return null;
      const parts = line.split('|').map(part => part.trim());
      return {
        id: this.uid('K'),
        name: parts[0] || '',
        sets: parts[1] || '',
        format: parts.slice(2).join(' | ') || '',
      };
    }).filter(Boolean).filter(item => item.name || item.sets || item.format);
  },

  normalizeLesson(item) {
    return {
      id: String(item?.id || this.uid('L')),
      date: String(item?.date || this.todayISO()),
      startTime: String(item?.startTime || ''),
      duration: Number(item?.duration) || 0,
      theme: String(item?.theme || ''),
      goal: String(item?.goal || ''),
      warmup: String(item?.warmup || ''),
      technique: this.normalizeTechnique(item?.technique),
      conditioning: String(item?.conditioning || ''),
      scrimmage: String(item?.scrimmage || ''),
      cooldown: String(item?.cooldown || ''),
      equipment: String(item?.equipment || ''),
      intensity: String(item?.intensity || '中'),
      safety: String(item?.safety || ''),
      coachNote: String(item?.coachNote || ''),
      status: item?.status === '已完成' ? '已完成' : '待训练',
    };
  },

  normalizePlayer(item) {
    return {
      id: String(item?.id || this.uid('S')),
      name: String(item?.name || ''),
      gradeClass: String(item?.gradeClass || ''),
      gender: String(item?.gender || ''),
      position: String(item?.position || ''),
      height: Number(item?.height) || 0,
      weight: Number(item?.weight) || 0,
      joinDate: String(item?.joinDate || ''),
      phone: String(item?.phone || ''),
      note: String(item?.note || ''),
      records: this.arr(item?.records).map(record => ({
        id: String(record?.id || this.uid('G')),
        date: String(record?.date || this.todayISO()),
        type: this.GROWTH_TYPES.includes(record?.type) ? record.type : '课堂表现',
        content: String(record?.content || ''),
        metrics: this.arr(record?.metrics).map(metric => ({
          id: String(metric?.id || this.uid('M')),
          name: String(metric?.name || ''),
          value: String(metric?.value || ''),
        })),
        suggestion: String(record?.suggestion || ''),
      })),
    };
  },

  uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  },

  todayISO() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  },

  mondayOf(dateStr) {
    const date = new Date(`${String(dateStr || this.todayISO())}T00:00:00`);
    if (Number.isNaN(date.getTime())) return this.todayISO();
    const day = (date.getDay() + 6) % 7;
    date.setDate(date.getDate() - day);
    return this.toISO(date);
  },

  addDays(dateStr, days) {
    const date = new Date(`${String(dateStr || this.todayISO())}T00:00:00`);
    if (Number.isNaN(date.getTime())) return this.todayISO();
    date.setDate(date.getDate() + Number(days || 0));
    return this.toISO(date);
  },

  toISO(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  },

  escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  },

  value(id) {
    const element = typeof document !== 'undefined' ? document.getElementById(id) : null;
    return String(element?.value ?? '').trim();
  },

  checked(id) {
    const element = typeof document !== 'undefined' ? document.getElementById(id) : null;
    return Boolean(element?.checked);
  },

  /* ============================ 数据读写 ============================ */

  /** 只经 Store 读取：本地镜像由 Store 维护，模块绝不直接碰 localStorage */
  load() {
    if (typeof Store === 'undefined' || !Store || typeof Store.read !== 'function') {
      console.warn('[校队训练] Store 未加载，暂时使用空档案（不会直接读 localStorage）');
      return this.defaults();
    }
    try {
      return this.normalize(Store.read(this.STORAGE_KEY, null));
    } catch (error) {
      console.error('[校队训练] 读取训练档案失败，已使用空档案：', error);
      this.logDataError('GET', error);
      return this.defaults();
    }
  },

  /** 立即写入 Store：Store 负责本地镜像 + 异步推送 /api/data 云端同步 */
  save() {
    try {
      if (typeof Store === 'undefined' || !Store || typeof Store.write !== 'function') {
        throw new Error('Store 未加载，无法保存训练档案');
      }
      Store.write(this.STORAGE_KEY, this.state);
      return true;
    } catch (error) {
      console.error('[校队训练] 保存训练档案失败：', error);
      this.logDataError('POST', error);
      if (typeof showToast === 'function') showToast('保存失败，数据仍保留在本机，请检查控制台。', 'error');
      return false;
    }
  },

  /**
   * 重要操作（导入 / 恢复归档 / 删除周）：等待云端确认后再提示成功。
   * markDelete=true 时仿照知识库删除保护：写入后开启旧快照防回灌，确认后转沉降期。
   */
  async saveCritical(label = '校队训练计划', markDelete = false) {
    try {
      if (typeof Store === 'undefined' || !Store || typeof Store.writeCritical !== 'function') {
        return { ok: this.save(), localSaved: true };
      }
      const pending = Store.writeCritical(this.STORAGE_KEY, this.state, { label });
      /* 必须在 write() 之后设标记：write() 会清掉旧的 clear/delete 标记 */
      if (markDelete && typeof Store.markDeletePending === 'function') {
        Store.markDeletePending(this.STORAGE_KEY, label);
      }
      const result = await pending;
      if (markDelete && result?.ok !== false && typeof Store.confirmDeletePending === 'function') {
        Store.confirmDeletePending(this.STORAGE_KEY);
      }
      if (!result?.ok) {
        console.error('[校队训练] /api/data 云端确认失败：', result?.error || '未知错误');
        this.logDataError('POST', result?.error);
        if (typeof showToast === 'function') showToast('已保存到本机，云端同步稍后自动重试。', 'error');
      }
      return result || { ok: false };
    } catch (error) {
      console.error('[校队训练] 强一致保存失败：', error);
      this.logDataError('POST', error);
      return { ok: false, error: error?.message || String(error) };
    }
  },

  /** 出错时打印可定位的 /api/data 上下文（不含任何密钥） */
  logDataError(method, error) {
    const detail = {
      method, url: '/api/data', key: this.STORAGE_KEY,
      message: error?.message || String(error || ''),
      status: error?.status,
      response: error?.detail || error?.response || null,
      lastSyncReport: typeof Store !== 'undefined' ? Store._lastSyncReport : null,
      lastError: typeof Store !== 'undefined' ? Store.lastError?.message || null : null,
    };
    console.error('[校队训练] /api/data 调用失败（完整上下文）：', detail);
  },

  /* ============================ 云端同步 ============================ */

  /**
   * Store.onReady 首次就绪执行一次，后续每次 store:sync 带回变更再执行一次；
   * 额外监听 store:sync / store:recovered，保证云端拉回新数据后立即重绘。
   */
  bindStoreSync() {
    if (typeof this._unbindStoreSync === 'function') this._unbindStoreSync();
    if (typeof window === 'undefined') return;

    const refresh = event => {
      const changed = event?.detail?.changed;
      if (Array.isArray(changed) && changed.length && !changed.includes(this.STORAGE_KEY)) return;
      if (this._generationActive) return;   // AI 流式生成中不被云端快照打断
      const before = JSON.stringify(this.state);
      const next = this.load();
      if (JSON.stringify(next) === before) return;
      this.state = next;
      this.render();
      console.log('[校队训练] 已按云端同步刷新训练档案');
    };
    const onSync = event => refresh(event);
    const onRecovered = event => {
      refresh(event);
      if (typeof showToast === 'function') showToast('已从云端恢复校队训练数据。');
    };
    window.addEventListener('store:sync', onSync);
    window.addEventListener('store:recovered', onRecovered);
    const disposeReady = (typeof Store !== 'undefined' && typeof Store.onReady === 'function')
      ? Store.onReady(() => refresh({ detail: { changed: [this.STORAGE_KEY], reason: 'onReady' } }))
      : null;
    this._unbindStoreSync = () => {
      window.removeEventListener('store:sync', onSync);
      window.removeEventListener('store:recovered', onRecovered);
      if (typeof disposeReady === 'function') disposeReady();
    };
  },

  /* ============================ 页面骨架 ============================ */

  init() {
    if (typeof Layout === 'undefined') throw new Error('Layout 未加载');
    Layout.init('team-training', '校队训练计划', '教学管理');
    this.state = this.load();
    try {
      const requested = String(new URLSearchParams(window.location.search).get('section') || 'lesson');
      this.section = this.SECTIONS.some(item => item.id === requested) ? requested : 'lesson';
    } catch (error) {
      this.section = 'lesson';
    }
    this.render();
    this.bindStoreSync();
  },

  render() {
    if (typeof document === 'undefined') return;
    const host = document.getElementById('page-content');
    if (!host) return;
    host.innerHTML = `
      ${this.renderHeader()}
      <div class="tt-layout">
        <nav class="tt-menu" aria-label="校队训练计划子模块">
          ${this.SECTIONS.map(item => `
            <button type="button" class="${item.id === this.section ? 'active' : ''}"
                    onclick="TeamTraining.switchSection('${item.id}')">
              <span>${item.icon}</span><span>${item.label}</span>
            </button>`).join('')}
        </nav>
        <div class="tt-main">${this.renderSection()}</div>
      </div>
    `;
  },

  renderHeader() {
    return `
      <div class="tt-header">
        <h2>🏐 ${this.escapeHTML(this.state.teamName)}</h2>
        <input type="text" id="ttTeamName" maxlength="40" value="${this.escapeHTML(this.state.teamName)}"
               aria-label="校队名称" title="校队名称">
        <input type="text" id="ttCoachName" maxlength="30" value="${this.escapeHTML(this.state.coachName || '')}"
               aria-label="教练姓名" title="教练姓名（用于导出计划）">
        <button class="btn btn-secondary" onclick="TeamTraining.renameTeam()">保存队名 / 教练</button>
        <span class="tt-spacer"></span>
        <button class="btn btn-secondary" onclick="location.href='knowledge-base.html?tab=system&q=' + encodeURIComponent('排球垫球')" title="查看校队专项知识点">📚 查看知识点</button>
        <button class="btn btn-primary" onclick="TeamTraining.exportDialog()">⬇️ 导出训练计划</button>
        <button class="btn btn-secondary" onclick="TeamTraining.exportAll()">导出训练档案 JSON</button>
        <button class="btn btn-secondary" onclick="document.getElementById('ttImportFile').click()">导入训练档案 JSON</button>
        <input type="file" id="ttImportFile" accept="application/json,.json" hidden onchange="TeamTraining.importFile(event)">
      </div>
    `;
  },

  renameTeam() {
    const name = this.value('ttTeamName');
    if (!name) { if (typeof showToast === 'function') showToast('请输入校队名称。', 'error'); return; }
    this.state.teamName = name;
    this.state.coachName = this.value('ttCoachName') || '校队教练';
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast('校队名称与教练已更新。');
  },

  switchSection(id) {
    if (!this.SECTIONS.some(item => item.id === id)) return;
    this.section = id;
    try { window.history.replaceState(null, '', `team-training.html?section=${encodeURIComponent(id)}`); } catch (error) { /* 忽略 */ }
    this.render();
  },

  renderSection() {
    switch (this.section) {
      case 'week': return this.renderWeek();
      case 'term': return this.renderTerm();
      case 'players': return this.renderPlayers();
      case 'archive': return this.renderArchive();
      case 'personal': return this.renderPersonal();
      case 'ai': return this.renderAI();
      default: return this.renderLesson();
    }
  },

  emptyHint(text) { return `<div class="tt-empty">${this.escapeHTML(text)}</div>`; },

  /* ============================ 课时 / 日计划 ============================ */

  renderLesson() {
    const filter = this.value('ttLessonFilterDate');
    const editingLesson = this.editingLessonId
      ? this.state.lessons.find(item => item.id === this.editingLessonId) : null;
    const rows = this.state.lessons
      .filter(lesson => !filter || lesson.date === filter)
      .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));
    return `
      <div class="tt-card">
        <h3>${this.editingLessonId ? '编辑课时计划' : '新增课时 / 日计划'}</h3>
        <div class="tt-form-grid">
          <div><label>日期</label><input type="date" id="ttLessonDate" value="${this.todayISO()}"></div>
          <div><label>开始时间</label><input type="time" id="ttLessonStart" value="16:00"></div>
          <div><label>时长（分钟）</label><input type="number" id="ttLessonDuration" min="0" value="90"></div>
          <div><label>训练主题</label><input type="text" id="ttLessonTheme" placeholder="如：正面双手传球"></div>
          <div><label>负荷强度</label><select id="ttLessonIntensity">
            ${['低', '中', '中高', '高'].map(item => `<option value="${item}">${item}</option>`).join('')}
          </select></div>
          <div><label>状态</label><select id="ttLessonStatus">
            <option value="待训练">待训练</option><option value="已完成">已完成</option>
          </select></div>
          <div class="tt-span-2"><label>训练目标</label><textarea id="ttLessonGoal"></textarea></div>
          <div class="tt-span-2"><label>热身活动</label><textarea id="ttLessonWarmup" placeholder="热身游戏 + 动态拉伸"></textarea></div>
          <div class="tt-span-all"><label>排球专项技术练习（结构化填写，三列分别保存）</label>
            <div id="ttTechniqueRows" class="tt-tech-rows">${this.techniqueRowsHTML(editingLesson?.technique || [])}</div>
            <button type="button" class="btn btn-ghost" onclick="TeamTraining.addTechniqueRow()">+ 添加动作</button>
          </div>
          <div class="tt-span-2"><label>体能与灵敏</label><textarea id="ttLessonConditioning"></textarea></div>
          <div class="tt-span-2"><label>对抗或比赛环节</label><textarea id="ttLessonScrimmage"></textarea></div>
          <div class="tt-span-2"><label>放松恢复</label><textarea id="ttLessonCooldown"></textarea></div>
          <div><label>器材场地</label><input type="text" id="ttLessonEquipment" placeholder="排球20个 / 操场2号场"></div>
          <div><label>安全提示</label><input type="text" id="ttLessonSafety" placeholder="检查场地湿滑、保持间距"></div>
          <div class="tt-span-all"><label>教练备注</label><textarea id="ttLessonNote"></textarea></div>
        </div>
        <div class="tt-toolbar" style="margin-top:12px;">
          <button class="btn btn-primary" onclick="TeamTraining.saveLesson()">${this.editingLessonId ? '保存修改' : '保存课时计划'}</button>
          ${this.editingLessonId ? '<button class="btn btn-ghost" onclick="TeamTraining.cancelLessonEdit()">取消编辑</button>' : ''}
          <button class="btn btn-secondary" onclick="TeamTraining.exportDialog('lesson')">⬇️ 导出课时计划</button>
        </div>
      </div>
      <div class="tt-card">
        <h3>课时计划列表</h3>
        <div class="tt-toolbar">
          <label class="tt-hint">按日期查看</label>
          <input type="date" id="ttLessonFilterDate" value="${this.escapeHTML(filter)}" onchange="TeamTraining.render()">
          ${filter ? '<button class="btn btn-ghost" onclick="TeamTraining.clearLessonFilter()">查看全部</button>' : ''}
        </div>
        ${rows.length ? `
          <div class="tt-table-wrap"><table class="tt-table">
            <thead><tr><th>日期</th><th>时间</th><th>主题</th><th>目标</th><th>时长</th><th>强度</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>${rows.map(lesson => `
              <tr>
                <td>${this.escapeHTML(lesson.date)}</td>
                <td>${this.escapeHTML(lesson.startTime)}</td>
                <td class="tt-wrap">${this.escapeHTML(lesson.theme)}</td>
                <td class="tt-wrap">${this.escapeHTML(lesson.goal)}</td>
                <td>${lesson.duration} 分钟</td>
                <td>${this.escapeHTML(lesson.intensity)}</td>
                <td><span class="tt-tag ${lesson.status === '已完成' ? 'done' : ''}">${this.escapeHTML(lesson.status)}</span></td>
                <td><div class="tt-row-actions">
                  <button class="btn btn-ghost" onclick="TeamTraining.viewLesson('${lesson.id}')">查看</button>
                  <button class="btn btn-ghost" onclick="TeamTraining.editLesson('${lesson.id}')">编辑</button>
                  <button class="btn btn-ghost" onclick="TeamTraining.toggleLessonStatus('${lesson.id}')">${lesson.status === '已完成' ? '撤销完成' : '标记完成'}</button>
                  <button class="btn btn-ghost" onclick="TeamTraining.copyLessonPrompt('${lesson.id}')">复制到日期</button>
                  <button class="btn btn-ghost" onclick="TeamTraining.copyLessonLastWeek('${lesson.id}')">复制上周同日</button>
                  <button class="btn btn-secondary" onclick="TeamTraining.exportOne('lesson','${lesson.id}')">⬇️ 导出</button>
                  <button class="btn btn-danger" onclick="TeamTraining.deleteLesson('${lesson.id}')">删除</button>
                </div></td>
              </tr>`).join('')}</tbody>
          </table></div>` : this.emptyHint(filter ? '该日期暂无课时计划，可手动新建或用 AI 生成。' : '暂无课时计划，可手动新建或用 AI 生成。')}
      </div>
    `;
  },

  techniqueRowsHTML(rows = []) {
    const list = this.normalizeTechnique(rows);
    if (!list.length) list.push({ id: '', name: '', sets: '', format: '' });
    return list.map(item => `
      <div class="tt-tech-row" data-id="${this.escapeHTML(item.id || '')}">
        <div><label>动作名称</label><input class="tt-tech-name" value="${this.escapeHTML(item.name)}" placeholder="如：正面双手自垫"></div>
        <div><label>组数 / 次数</label><input class="tt-tech-sets" value="${this.escapeHTML(item.sets)}" placeholder="如：30个×3组"></div>
        <div><label>组织形式与练习方法</label><input class="tt-tech-format" value="${this.escapeHTML(item.format)}" placeholder="如：两人一组轮换，教师巡回纠错"></div>
        <button type="button" class="btn btn-danger" onclick="TeamTraining.removeTechniqueRow(this)" aria-label="删除该动作">删除</button>
      </div>`).join('');
  },

  renderTechniqueRows(rows = []) {
    const host = typeof document !== 'undefined' ? document.getElementById('ttTechniqueRows') : null;
    if (host) host.innerHTML = this.techniqueRowsHTML(rows);
  },

  addTechniqueRow() {
    const host = document.getElementById('ttTechniqueRows');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', this.techniqueRowsHTML([{ id: '', name: '', sets: '', format: '' }]));
  },

  removeTechniqueRow(button) {
    const row = typeof button?.closest === 'function' ? button.closest('.tt-tech-row') : null;
    if (!row) return;
    row.remove();
    const host = document.getElementById('ttTechniqueRows');
    if (host && !host.querySelector('.tt-tech-row')) this.addTechniqueRow();
  },

  readTechniqueRows() {
    const host = typeof document !== 'undefined' ? document.getElementById('ttTechniqueRows') : null;
    if (!host) return this.normalizeTechnique(this._techniqueDraft || []);
    const items = Array.from(host.querySelectorAll('.tt-tech-row')).map(row => ({
      id: row.dataset.id || this.uid('K'),
      name: String(row.querySelector('.tt-tech-name')?.value || '').trim(),
      sets: String(row.querySelector('.tt-tech-sets')?.value || '').trim(),
      format: String(row.querySelector('.tt-tech-format')?.value || '').trim(),
    })).filter(item => item.name || item.sets || item.format);
    return this.normalizeTechnique(items);
  },

  parseTechnique(text) {
    return this.normalizeTechnique(text);
  },

  /** AI 仍返回自然语言段落时：尽量拆出动作、组数、组织方法；拆不出就整段留在 action */
  splitNaturalTechnique(block) {
    const text = String(block || '').trim();
    if (!text) return null;
    let sets = '';
    const setPatterns = [
      /(?:组数|次数|练习量|负荷)\s*[:：]?\s*([^\n；;。]+)/,
      /(\d+\s*次\s*[×xX*]\s*\d+\s*组|\d+\s*组\s*[×xX*]\s*\d+\s*次|\d+\s*[×xX*]\s*\d+\s*(?:次|组|个)|\d+\s*(?:次|组|个|分钟)(?:\s*[×xX*]\s*\d+\s*(?:组|次|分钟))?)/,
    ];
    setPatterns.forEach(regex => {
      if (sets) return;
      const match = text.match(regex);
      if (match) sets = String(match[1] || match[0] || '').trim();
    });
    let method = '';
    const methodMatch = text.match(/(?:组织(?:队形|方法)?|队形|练习方法|组织形式|方法)\s*[:：]?\s*([^\n]+)/);
    if (methodMatch) method = methodMatch[1].trim();
    if (!method) {
      const sentence = text.split(/[。；;]/).map(part => part.trim()).filter(Boolean)
        .find(part => /两人一组|三人一组|四人一组|全场散点|两列横队|四列横队|分组|小组|教练示范|隔网|标志桶|轮换|队形|站成|站底线/.test(part));
      if (sentence) method = sentence;
    }
    /* 拆不出组数与方法：整段保留在动作列，sets / method 留空，绝不编造默认值 */
    if (!sets && !method) return { name: text, sets: '', format: '' };
    let action = text.split(/[。；;，,：:\n(（]/)[0].trim().replace(/^\d+[.、)]\s*/, '');
    action = action.replace(/^(?:练习|动作|项目)\s*[:：]?\s*/, '').trim();
    if (!action || action.length > 18) action = text.slice(0, 18).trim();
    return { name: action, sets, format: method };
  },

  /** AI 基本部分：优先 JSON 数组 {action,sets,method}，其次严格三列，最后自然语言容错 */
  parseTechniqueFromAI(text) {
    const raw = String(text || '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/, '')
      .trim();
    if (!raw) return [];
    let parsed = null;
    try {
      if (/^[\[{]/.test(raw)) parsed = JSON.parse(raw);
    } catch (error) { /* 不是合法 JSON，按文本继续 */ }
    if (parsed) {
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed.items || parsed.techniques || parsed.practices || parsed.data || []);
      if (Array.isArray(list) && list.length) {
        return this.normalizeTechnique(list.map(item => {
          if (typeof item === 'string') return item;
          return {
            name: item?.action ?? item?.name ?? item?.动作名称 ?? item?.动作 ?? '',
            sets: item?.sets ?? item?.组数次数 ?? item?.组数 ?? item?.reps ?? '',
            format: item?.method ?? item?.format ?? item?.组织形式与练习方法 ?? item?.练习方法 ?? item?.组织方法 ?? '',
          };
        }));
      }
    }
    const lines = raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const pipeLines = lines.filter(line => /[|｜]/.test(line))
      .filter(line => !/^动作名称\s*[|｜]/.test(line))
      .filter(line => !/^\s*[\[{]/.test(line));
    if (pipeLines.length) {
      return this.normalizeTechnique(pipeLines.map(line => {
        const parts = line.split(/[|｜]/).map(part => part.trim());
        return { name: parts[0] || '', sets: parts[1] || '', format: parts.slice(2).join(' | ') };
      }));
    }
    const blocks = raw.split(/\r?\n\s*\r?\n/).map(block => block.trim()).filter(Boolean);
    const source = blocks.length > 1
      ? blocks
      : lines.filter(line => line.length > 1 && !/^(===|动作名称)/.test(line));
    return this.normalizeTechnique(source.map(block => this.splitNaturalTechnique(block)));
  },

  techniqueText(lesson) {
    return this.arr(lesson.technique)
      .map(item => [item.name, item.sets, item.format].filter(Boolean).join(' | '))
      .join('\n');
  },

  readLessonForm() {
    const lesson = this.normalizeLesson({
      id: this.editingLessonId || this.uid('L'),
      date: this.value('ttLessonDate') || this.todayISO(),
      startTime: this.value('ttLessonStart'),
      duration: Number(this.value('ttLessonDuration')) || 0,
      theme: this.value('ttLessonTheme'),
      goal: this.value('ttLessonGoal'),
      warmup: this.value('ttLessonWarmup'),
      technique: this.readTechniqueRows(),
      conditioning: this.value('ttLessonConditioning'),
      scrimmage: this.value('ttLessonScrimmage'),
      cooldown: this.value('ttLessonCooldown'),
      equipment: this.value('ttLessonEquipment'),
      intensity: this.value('ttLessonIntensity') || '中',
      safety: this.value('ttLessonSafety'),
      coachNote: this.value('ttLessonNote'),
      status: this.value('ttLessonStatus') || '待训练',
    });
    return lesson;
  },

  saveLesson() {
    const lesson = this.readLessonForm();
    if (!lesson.theme && !lesson.goal) {
      if (typeof showToast === 'function') showToast('请至少填写训练主题或训练目标。', 'error');
      return;
    }
    const existing = this.state.lessons.find(item => item.id === lesson.id);
    if (existing) this.state.lessons[this.state.lessons.indexOf(existing)] = lesson;
    else this.state.lessons.push(lesson);
    this.editingLessonId = null;
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast('课时计划已保存到本机。');
  },

  fillLessonForm(lesson) {
    const set = (id, value) => {
      const element = document.getElementById(id);
      if (element) element.value = value ?? '';
    };
    set('ttLessonDate', lesson.date);
    set('ttLessonStart', lesson.startTime);
    set('ttLessonDuration', lesson.duration);
    set('ttLessonTheme', lesson.theme);
    set('ttLessonGoal', lesson.goal);
    set('ttLessonWarmup', lesson.warmup);
    this.renderTechniqueRows(lesson.technique);
    set('ttLessonConditioning', lesson.conditioning);
    set('ttLessonScrimmage', lesson.scrimmage);
    set('ttLessonCooldown', lesson.cooldown);
    set('ttLessonEquipment', lesson.equipment);
    set('ttLessonIntensity', lesson.intensity);
    set('ttLessonSafety', lesson.safety);
    set('ttLessonNote', lesson.coachNote);
    set('ttLessonStatus', lesson.status);
  },

  editLesson(id) {
    const lesson = this.state.lessons.find(item => item.id === id);
    if (!lesson) return;
    this.editingLessonId = id;
    this.render();
    this.fillLessonForm(lesson);
    const form = document.querySelector('.tt-card');
    if (form) form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },

  cancelLessonEdit() {
    this.editingLessonId = null;
    this.render();
  },

  viewLesson(id) {
    const lesson = this.state.lessons.find(item => item.id === id);
    if (!lesson) return;
    const technique = this.techniqueText(lesson) || '未填写';
    const html = `
      <div class="tt-form-grid">
        <div><label>日期 / 时间</label><div>${this.escapeHTML(lesson.date)} ${this.escapeHTML(lesson.startTime)}</div></div>
        <div><label>时长 / 强度</label><div>${lesson.duration} 分钟 / ${this.escapeHTML(lesson.intensity)}</div></div>
        <div class="tt-span-all"><label>主题</label><div>${this.escapeHTML(lesson.theme)}</div></div>
        <div class="tt-span-all"><label>目标</label><div>${this.escapeHTML(lesson.goal)}</div></div>
        <div class="tt-span-all"><label>热身</label><div>${this.escapeHTML(lesson.warmup)}</div></div>
        <div class="tt-span-all"><label>专项技术</label><div class="tt-result">${this.escapeHTML(technique)}</div></div>
        <div class="tt-span-all"><label>体能与灵敏</label><div>${this.escapeHTML(lesson.conditioning)}</div></div>
        <div class="tt-span-all"><label>对抗 / 比赛</label><div>${this.escapeHTML(lesson.scrimmage)}</div></div>
        <div class="tt-span-all"><label>放松恢复</label><div>${this.escapeHTML(lesson.cooldown)}</div></div>
        <div><label>器材场地</label><div>${this.escapeHTML(lesson.equipment)}</div></div>
        <div><label>安全提示</label><div>${this.escapeHTML(lesson.safety)}</div></div>
        <div class="tt-span-all"><label>教练备注</label><div>${this.escapeHTML(lesson.coachNote)}</div></div>
      </div>`;
    if (typeof showModal === 'function') showModal('课时计划详情', html, '<button class="btn btn-secondary" onclick="closeModal(this)">关闭</button>');
  },

  toggleLessonStatus(id) {
    const lesson = this.state.lessons.find(item => item.id === id);
    if (!lesson) return;
    lesson.status = lesson.status === '已完成' ? '待训练' : '已完成';
    this.save();
    this.render();
  },

  deleteLesson(id) {
    if (!window.confirm('确定删除这份课时计划吗？')) return;
    this.state.lessons = this.state.lessons.filter(item => item.id !== id);
    this.save();
    this.render();
  },

  copyLessonToDate(id, targetDate) {
    const source = this.state.lessons.find(item => item.id === id);
    if (!source || !/^\d{4}-\d{2}-\d{2}$/.test(String(targetDate || ''))) return false;
    const copy = this.clone(source);
    copy.id = this.uid('L');
    copy.date = targetDate;
    copy.status = '待训练';
    this.state.lessons.push(copy);
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast(`已复制到 ${targetDate}。`);
    return true;
  },

  copyLessonPrompt(id) {
    const target = window.prompt('复制到哪一天？格式 YYYY-MM-DD', this.todayISO());
    if (target) this.copyLessonToDate(id, target.trim());
  },

  copyLessonLastWeek(id) {
    const lesson = this.state.lessons.find(item => item.id === id);
    if (!lesson) return;
    this.copyLessonToDate(id, this.addDays(lesson.date, -7));
  },

  clearLessonFilter() {
    const element = document.getElementById('ttLessonFilterDate');
    if (element) element.value = '';
    this.render();
  },

  /* ============================ 周训练计划 ============================ */

  weekRecord(weekStart = this.state.currentWeekStart) {
    return this.state.weeks.find(item => item.weekStart === weekStart) || null;
  },

  renderWeek() {
    const weekStart = this.state.currentWeekStart;
    const weekEnd = this.addDays(weekStart, 6);
    const week = this.weekRecord(weekStart);
    const lessons = this.state.lessons.filter(item => item.date >= weekStart && item.date <= weekEnd);
    return `
      <div class="tt-card">
        <h3>周期设置</h3>
        <div class="tt-toolbar">
          <button class="btn btn-secondary" onclick="TeamTraining.changeWeek(-1)">← 上一周</button>
          <input type="date" id="ttWeekStart" value="${this.escapeHTML(weekStart)}" onchange="TeamTraining.setWeekStart(this.value)">
          <button class="btn btn-secondary" onclick="TeamTraining.changeWeek(1)">下一周 →</button>
          <span class="tt-hint">${this.escapeHTML(weekStart)} 至 ${this.escapeHTML(weekEnd)}</span>
        </div>
        <div class="tt-form-grid">
          <div class="tt-span-2"><label>本周重点</label><input type="text" id="ttWeekFocus" value="${this.escapeHTML(week?.focus || '')}" placeholder="如：自垫稳定性 + 下手发球"></div>
          <div><label>预计总时长（分钟）</label><input type="number" id="ttWeekMinutes" min="0" value="${week?.expectedMinutes || 0}"></div>
          <div><label>预计负荷</label><input type="text" id="ttWeekLoad" value="${this.escapeHTML(week?.expectedLoad || '')}" placeholder="中高 / 循序渐进"></div>
          <div class="tt-span-all"><label>备注</label><textarea id="ttWeekNote">${this.escapeHTML(week?.note || '')}</textarea></div>
        </div>
        <div class="tt-toolbar" style="margin-top:12px;">
          <button class="btn btn-primary" onclick="TeamTraining.saveWeek()">保存周计划</button>
          <button class="btn btn-secondary" onclick="TeamTraining.generateBlankWeek()">一键生成空白周</button>
          <button class="btn btn-secondary" onclick="TeamTraining.copyWeekNext()">复制到下一周</button>
          <button class="btn btn-secondary" onclick="TeamTraining.summarizeWeekFromLessons()">从课时计划汇总</button>
          <button class="btn btn-secondary" onclick="TeamTraining.openDayModal()">📅 查看单天计划</button>
          <button class="btn btn-secondary" onclick="TeamTraining.exportDialog('week')">⬇️ 导出周计划</button>
          <button class="btn btn-ghost" onclick="TeamTraining.archiveWeek()">归档本周</button>
          <button class="btn btn-danger" onclick="TeamTraining.confirmDeleteWeek()">🗑️ 删除本周</button>
        </div>
      </div>
      <div class="tt-card">
        <h3>周一至周日看板</h3>
        <div class="tt-week-board">
          ${this.WEEKDAYS.map((label, index) => {
            const date = this.addDays(weekStart, index);
            const dayLessons = lessons.filter(item => item.date === date);
            const summary = week?.summary?.[label] || '';
            const hasPlan = Boolean(summary || dayLessons.length);
            return `<div class="tt-day">
              <strong><button type="button" class="tt-day-title" onclick="TeamTraining.openDayModal('${date}')" title="查看该天完整计划">${label} · ${this.escapeHTML(date.slice(5))}</button></strong>
              ${hasPlan ? '<span class="tt-tag">有计划</span>' : ''}
              ${summary ? `<p>${this.escapeHTML(summary)}</p>` : ''}
              ${dayLessons.map(item => `<p>${this.escapeHTML(item.theme || '未命名训练')} · ${item.duration}分</p>
                <span class="tt-tag ${item.status === '已完成' ? 'done' : ''}">${this.escapeHTML(item.status)}</span>`).join('')}
              ${!hasPlan ? '<p>暂无安排</p>' : ''}
            </div>`;
          }).join('')}
        </div>
        <p class="tt-hint">${lessons.length ? `本周共 ${lessons.length} 条课时计划。` : '暂无本周计划，可手动新建课时计划、点击【从课时计划汇总】或用 AI 生成。'}</p>
      </div>
    `;
  },

  /* ---------- 单天计划查看 ---------- */

  weekDayInfo(date) {
    const start = this.state.currentWeekStart;
    const index = this.WEEKDAYS.findIndex((_, i) => this.addDays(start, i) === date);
    const label = index >= 0 ? this.WEEKDAYS[index] : '';
    const week = this.weekRecord(start);
    const summary = week?.summary?.[label] || '';
    const lessons = this.state.lessons.filter(item => item.date === date);
    return { label, summary, lessons, week, hasPlan: Boolean(summary || lessons.length) };
  },

  firstPlannedDay() {
    const start = this.state.currentWeekStart;
    for (let index = 0; index < 7; index += 1) {
      const date = this.addDays(start, index);
      if (this.weekDayInfo(date).hasPlan) return date;
    }
    return start;
  },

  dayField(label, value) {
    const text = String(value ?? '').trim();
    if (!text) return '';
    return `<div class="tt-day-field"><dt>${this.escapeHTML(label)}</dt><dd>${this.escapeHTML(text)}</dd></div>`;
  },

  dayTechniqueHTML(lessons) {
    const rows = [];
    lessons.forEach(lesson => this.arr(lesson?.technique).forEach(item => {
      rows.push({ theme: lesson?.theme || '', name: item?.name || '', sets: item?.sets || '', format: item?.format || '' });
    }));
    if (!rows.length) return '';
    return `<div class="tt-day-field"><dt>做法与组织 / 分层安排 / 易犯错误</dt><dd>
      <table class="tt-table tt-day-tech"><thead><tr><th>动作</th><th>组数 / 次数</th><th>组织形式与纠正</th></tr></thead>
      <tbody>${rows.map(row => `<tr>
        <td>${this.escapeHTML(row.name)}</td>
        <td>${this.escapeHTML(row.sets)}</td>
        <td>${this.escapeHTML(row.format)}</td>
      </tr>`).join('')}</tbody></table>
    </dd></div>`;
  },

  dayModalBody(date) {
    const info = this.weekDayInfo(date);
    const label = info.label || '该天';
    const tabs = `<div class="tt-day-tabs">${this.WEEKDAYS.map((day, index) => {
      const dayDate = this.addDays(this.state.currentWeekStart, index);
      const hasPlan = this.weekDayInfo(dayDate).hasPlan;
      return `<button type="button" class="tt-day-tab ${dayDate === date ? 'active' : ''}"
        onclick="TeamTraining.switchDay('${dayDate}')">${day}<small>${this.escapeHTML(dayDate.slice(5))}</small>${hasPlan ? '<i title="有计划"></i>' : ''}</button>`;
    }).join('')}</div>`;

    if (!info.hasPlan) {
      return `${tabs}<div class="tt-day-empty">
        <div class="tt-empty">该天暂无训练计划</div>
        <div class="tt-toolbar" style="margin-top:12px;">
          <button class="btn btn-primary" onclick="TeamTraining.editDayFromModal()">去填写 / 编辑该天</button>
        </div>
      </div>`;
    }

    const weekFields = `<dl class="tt-day-fields">
      ${this.dayField('内容摘要', info.summary)}
      ${this.dayField('本周重点', info.week?.focus)}
      ${this.dayField('预计总时长', info.week?.expectedMinutes ? `${info.week.expectedMinutes} 分钟` : '')}
      ${this.dayField('预计负荷', info.week?.expectedLoad)}
      ${this.dayField('本周备注', info.week?.note)}
    </dl>`;
    const lessonFields = info.lessons.map((lesson, index) => `
      <div class="tt-day-lesson">
        ${info.lessons.length > 1 ? `<h4>${index + 1}. ${this.escapeHTML(lesson.theme || '未命名训练')}${lesson.startTime ? `（${this.escapeHTML(lesson.startTime)}）` : ''}</h4>` : ''}
        <dl class="tt-day-fields">
          ${this.dayField('训练主题', lesson.theme)}
          ${this.dayField('训练目标 / 重点', lesson.goal)}
          ${this.dayField('热身活动', lesson.warmup)}
          ${this.dayField('预计时长', lesson.duration ? `${lesson.duration} 分钟` : '')}
          ${this.dayField('负荷强度', lesson.intensity)}
          ${this.dayField('体能与灵敏', lesson.conditioning)}
          ${this.dayField('对抗或比赛环节', lesson.scrimmage)}
          ${this.dayField('恢复安排', lesson.cooldown)}
          ${this.dayField('器材场地', lesson.equipment)}
          ${this.dayField('安全提示', lesson.safety)}
          ${this.dayField('口诀 / 口令', lesson.chant)}
          ${this.dayField('备注', lesson.coachNote)}
          ${this.dayField('状态', lesson.status)}
        </dl>
        ${this.dayTechniqueHTML([lesson])}
      </div>`).join('');

    return `${tabs}<div class="tt-day-detail">
      <h3>${this.escapeHTML(label)} · ${this.escapeHTML(date.slice(5))}</h3>
      ${weekFields}${lessonFields}
    </div>`;
  },

  closeDayModal() {
    if (typeof document === 'undefined') return;
    const overlays = document.querySelectorAll('.tt-day-modal');
    const last = overlays[overlays.length - 1];
    if (!last) return;
    last.classList.remove('show');
    setTimeout(() => last.remove(), 300);
  },

  openDayModal(date) {
    const start = this.state.currentWeekStart;
    const valid = this.WEEKDAYS.some((_, index) => this.addDays(start, index) === date);
    const target = valid ? date : this.firstPlannedDay();
    this.dayModalDate = target;
    this.closeDayModal();
    const footer = `<button class="btn btn-secondary" onclick="TeamTraining.closeDayModal()">关闭</button>
      <button class="btn btn-ghost" onclick="TeamTraining.printDay()">🖨️ 打印当天</button>
      <button class="btn btn-primary" onclick="TeamTraining.editDayFromModal()">✏️ 编辑该天</button>`;
    if (typeof showModal === 'function') {
      showModal('📅 单天训练计划', this.dayModalBody(target), footer, 'tt-day-modal');
    }
  },

  switchDay(date) {
    this.dayModalDate = date;
    if (typeof document === 'undefined') return;
    const body = document.querySelector('.tt-day-modal .modal-body');
    if (body) {
      body.innerHTML = this.dayModalBody(date);
      return;
    }
    this.openDayModal(date);
  },

  editDayFromModal() {
    const date = this.dayModalDate;
    this.closeDayModal();
    this.section = 'lesson';
    this.render();
    if (typeof document !== 'undefined') {
      const lesson = this.state.lessons.find(item => item.date === date);
      if (lesson) this.editLesson(lesson.id);
      else {
        const input = document.getElementById('ttLessonDate');
        if (input) input.value = date;
      }
    }
  },

  printDay() {
    const date = this.dayModalDate;
    const info = this.weekDayInfo(date);
    const bodyOf = doc => (String(doc).match(/<body[^>]*>([\s\S]*)<\/body>/i) || [])[1] || String(doc);
    const bodies = info.lessons.map(item => bodyOf(this.buildLessonHTML(item))).join('<div class="tt-print-break"></div>');
    const body = bodies || `<h1>${this.escapeHTML(this.state.teamName)} · 单天训练计划</h1>
      <p>${this.escapeHTML(info.label || '该天')} · ${this.escapeHTML(date)}：该天暂无训练计划</p>`;
    const html = this.exportDocument(`${date} 单天训练计划`, body);
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      const win = window.open('', '_blank');
      if (win) {
        win.document.write(html);
        win.document.close();
        setTimeout(() => win.print(), 300);
        return;
      }
    }
    if (typeof showToast === 'function') showToast('浏览器拦截了打印窗口，请允许弹出窗口后重试。', 'error');
  },

  /* ---------- 删除本周 ---------- */

  confirmDeleteWeek() {
    const start = this.state.currentWeekStart;
    const end = this.addDays(start, 6);
    const week = this.weekRecord(start);
    const lessons = this.state.lessons.filter(item => item.date >= start && item.date <= end);
    if (!week && !lessons.length) {
      if (typeof showToast === 'function') showToast('本周暂无训练计划可删除。', 'error');
      return;
    }
    const body = `<div class="tt-delete-hint">
      <p>确定要删除当前周（第 ${this.weekNumber(start)} 周 · ${this.escapeHTML(start)} 至 ${this.escapeHTML(end)}）的训练计划吗？</p>
      <p>本周周计划（${week ? 1 : 0} 条）和对应的每日课时计划（${lessons.length} 条）将被清空，<strong>此操作不可恢复</strong>。</p>
      <p class="tt-hint">其他周、学期计划、队员档案、个人训练记录与归档快照不受影响。</p>
    </div>`;
    const footer = `<button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-danger" onclick="TeamTraining.deleteWeek()">确定删除</button>`;
    if (typeof showModal === 'function') {
      showModal('删除本周训练计划', body, footer, 'tt-delete-week-modal');
    } else if (typeof window !== 'undefined' && window.confirm && window.confirm(body.replace(/<[^>]+>/g, ''))) {
      this.deleteWeek();
    }
  },

  async deleteWeek() {
    if (typeof document !== 'undefined') {
      const overlay = document.querySelector('.tt-delete-week-modal');
      if (overlay) {
        overlay.classList.remove('show');
        setTimeout(() => overlay.remove(), 300);
      }
    }
    const start = this.state.currentWeekStart;
    const end = this.addDays(start, 6);
    const beforeWeeks = this.state.weeks.length;
    const beforeLessons = this.state.lessons.length;
    /* 只删本周：其他周、学期、队员、个人记录与归档快照都不动 */
    this.state.weeks = this.state.weeks.filter(item => item.weekStart !== start);
    this.state.lessons = this.state.lessons.filter(item => item.date < start || item.date > end);
    const removedWeeks = beforeWeeks - this.state.weeks.length;
    const removedLessons = beforeLessons - this.state.lessons.length;
    const result = await this.saveCritical('校队周计划删除', true);
    console.info(`[校队训练] 删除周计划 ${start} ~ ${end}：周记录 ${removedWeeks} 条 / 每日课时 ${removedLessons} 条；`
      + `已写入 ${this.STORAGE_KEY}（${result?.ok === false ? '本机待补传' : '云端确认'}）`);
    this.render();
    if (typeof showToast === 'function') {
      showToast(result?.ok === false ? '本周计划已删除并保存在本机，云端同步稍后自动重试。' : '本周训练计划已删除。');
    }
  },

  changeWeek(delta) {
    this.state.currentWeekStart = this.addDays(this.state.currentWeekStart, delta * 7);
    this.save();
    this.render();
  },

  setWeekStart(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return;
    this.state.currentWeekStart = this.mondayOf(value);
    this.save();
    this.render();
  },

  readWeekForm() {
    const start = this.state.currentWeekStart;
    let week = this.weekRecord(start);
    if (!week) {
      week = {
        id: this.uid('W'), weekStart: start, weekEnd: this.addDays(start, 6),
        focus: '', summary: {}, expectedMinutes: 0, expectedLoad: '', note: '',
      };
      this.state.weeks.push(week);
    }
    week.focus = this.value('ttWeekFocus');
    week.expectedMinutes = Number(this.value('ttWeekMinutes')) || 0;
    week.expectedLoad = this.value('ttWeekLoad');
    week.note = this.value('ttWeekNote');
    return week;
  },

  saveWeek() {
    this.readWeekForm();
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast('周计划已保存到本机。');
  },

  generateBlankWeek() {
    const start = this.state.currentWeekStart;
    if (this.weekRecord(start)) { if (typeof showToast === 'function') showToast('本周计划已存在，直接编辑即可。'); return; }
    this.state.weeks.push({
      id: this.uid('W'), weekStart: start, weekEnd: this.addDays(start, 6),
      focus: '', summary: {}, expectedMinutes: 0, expectedLoad: '', note: '',
    });
    this.save();
    this.render();
  },

  copyWeekNext() {
    const source = this.weekRecord();
    if (!source) { if (typeof showToast === 'function') showToast('请先保存本周计划。', 'error'); return; }
    const nextStart = this.addDays(source.weekStart, 7);
    let target = this.weekRecord(nextStart);
    if (!target) {
      target = { id: this.uid('W'), weekStart: nextStart, weekEnd: this.addDays(nextStart, 6), focus: '', summary: {}, expectedMinutes: 0, expectedLoad: '', note: '' };
      this.state.weeks.push(target);
    }
    target.focus = source.focus;
    target.summary = this.clone(source.summary);
    target.expectedMinutes = source.expectedMinutes;
    target.expectedLoad = source.expectedLoad;
    target.note = source.note;
    this.state.currentWeekStart = nextStart;
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast('已复制到下一周。');
  },

  summarizeWeekFromLessons() {
    const week = this.readWeekForm();
    const start = this.state.currentWeekStart;
    const lessons = this.state.lessons.filter(item => item.date >= start && item.date <= this.addDays(start, 6));
    week.summary = {};
    this.WEEKDAYS.forEach((label, index) => {
      const date = this.addDays(start, index);
      const items = lessons.filter(item => item.date === date);
      week.summary[label] = items.length
        ? items.map(item => `${item.theme || '训练'}(${item.duration}分)`).join('；')
        : '';
    });
    week.expectedMinutes = lessons.reduce((sum, item) => sum + (Number(item.duration) || 0), 0);
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast('已从课时计划汇总本周安排。');
  },

  /* ============================ 学期 / 阶段计划 ============================ */

  renderTerm() {
    const terms = [...this.state.terms].sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
    return `
      <div class="tt-card">
        <h3>学期 / 阶段计划</h3>
        <div class="tt-form-grid">
          <div><label>学期名称</label><input type="text" id="ttTermName" placeholder="如：2026 学年第一学期"></div>
          <div><label>开始日期</label><input type="date" id="ttTermStart"></div>
          <div><label>结束日期</label><input type="date" id="ttTermEnd"></div>
          <div class="tt-span-all"><label>总体目标</label><textarea id="ttTermGoals"></textarea></div>
          <div class="tt-span-all"><label>每周重点</label><textarea id="ttTermWeekly"></textarea></div>
          <div class="tt-span-all"><label>课时分配</label><textarea id="ttTermAllocation" placeholder="每周 3 次，每次 90 分钟"></textarea></div>
          <div class="tt-span-all"><label>备注</label><textarea id="ttTermNote"></textarea></div>
        </div>
        <h4>阶段划分</h4>
        <div id="ttPhases">${this.renderPhaseRows([])}</div>
        <button class="btn btn-ghost" onclick="TeamTraining.addPhaseRow()">+ 添加阶段</button>
        <h4>考核项目与标准</h4>
        <div id="ttAssessments">${this.renderAssessmentRows([])}</div>
        <button class="btn btn-ghost" onclick="TeamTraining.addAssessmentRow()">+ 添加考核项目</button>
        <div class="tt-toolbar" style="margin-top:12px;">
          <button class="btn btn-primary" onclick="TeamTraining.saveTerm()">${this.editingTermId ? '保存修改' : '保存学期计划'}</button>
          ${this.editingTermId ? '<button class="btn btn-ghost" onclick="TeamTraining.cancelTermEdit()">取消编辑</button>' : ''}
          <button class="btn btn-secondary" onclick="TeamTraining.exportDialog('term')">⬇️ 导出学期计划</button>
        </div>
      </div>
      <div class="tt-card">
        <h3>学期档案</h3>
        ${terms.length ? `<div class="tt-table-wrap"><table class="tt-table">
          <thead><tr><th>学期</th><th>起止日期</th><th>阶段</th><th>状态</th><th>操作</th></tr></thead>
          <tbody>${terms.map(term => `<tr>
            <td>${this.escapeHTML(term.name)}</td>
            <td>${this.escapeHTML(term.startDate)} ~ ${this.escapeHTML(term.endDate)}</td>
            <td>${term.phases.length}</td>
            <td><span class="tt-tag ${term.archived ? 'done' : ''}">${term.archived ? '已归档' : '当前'}</span></td>
            <td><div class="tt-row-actions">
              <button class="btn btn-ghost" onclick="TeamTraining.editTerm('${term.id}')">编辑</button>
              <button class="btn btn-ghost" onclick="TeamTraining.archiveTerm('${term.id}')">归档</button>
              <button class="btn btn-ghost" onclick="TeamTraining.toggleTermArchive('${term.id}')">${term.archived ? '取消归档' : '标记归档'}</button>
              <button class="btn btn-secondary" onclick="TeamTraining.exportOne('term','${term.id}')">⬇️ 导出</button>
              <button class="btn btn-danger" onclick="TeamTraining.deleteTerm('${term.id}')">删除</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : this.emptyHint('暂无学期计划，可手动新建或让 AI 生成。')}
      </div>
    `;
  },

  renderPhaseRows(phases) {
    return (phases || []).map((phase, index) => `
      <div class="tt-form-grid tt-phase-row" data-index="${index}" style="margin-bottom:8px;border-bottom:1px dashed var(--border,#e5e7eb);padding-bottom:8px;">
        <div><label>阶段名称</label><input value="${this.escapeHTML(phase.name)}" data-field="name" placeholder="基础期 / 提高期 / 赛前期 / 比赛期"></div>
        <div><label>开始</label><input type="date" value="${this.escapeHTML(phase.startDate)}" data-field="startDate"></div>
        <div><label>结束</label><input type="date" value="${this.escapeHTML(phase.endDate)}" data-field="endDate"></div>
        <div><label>课时</label><input value="${this.escapeHTML(phase.lessons)}" data-field="lessons" placeholder="如：12 次"></div>
        <div class="tt-span-2"><label>阶段重点</label><input value="${this.escapeHTML(phase.focus)}" data-field="focus"></div>
        <div><button class="btn btn-danger" onclick="this.closest('.tt-phase-row').remove()">删除</button></div>
      </div>`).join('');
  },

  renderAssessmentRows(items) {
    return (items || []).map((item, index) => `
      <div class="tt-form-grid" style="margin-bottom:6px;">
        <div><label>项目</label><input value="${this.escapeHTML(item.item)}" data-field="item" placeholder="如：正面双手垫球"></div>
        <div><label>标准</label><input value="${this.escapeHTML(item.standard)}" data-field="standard" placeholder="如：连续 20 个"></div>
        <div><button class="btn btn-danger" onclick="this.closest('.tt-form-grid').remove()">删除</button></div>
      </div>`).join('');
  },

  addPhaseRow() {
    const host = document.getElementById('ttPhases');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', this.renderPhaseRows([{ name: '', startDate: '', endDate: '', lessons: '', focus: '' }]));
  },

  addAssessmentRow() {
    const host = document.getElementById('ttAssessments');
    if (!host) return;
    host.insertAdjacentHTML('beforeend', this.renderAssessmentRows([{ item: '', standard: '' }]));
  },

  readRows(containerId) {
    const host = document.getElementById(containerId);
    if (!host) return [];
    return Array.from(host.children).map(row => {
      const out = {};
      Array.from(row.querySelectorAll('[data-field]')).forEach(input => { out[input.dataset.field] = input.value.trim(); });
      return out;
    }).filter(item => Object.values(item).some(Boolean));
  },

  readTermForm() {
    return this.normalize({
      terms: [{
        id: this.editingTermId || this.uid('T'),
        name: this.value('ttTermName'),
        startDate: this.value('ttTermStart'),
        endDate: this.value('ttTermEnd'),
        goals: this.value('ttTermGoals'),
        weeklyFocus: this.value('ttTermWeekly'),
        lessonAllocation: this.value('ttTermAllocation'),
        note: this.value('ttTermNote'),
        phases: this.readRows('ttPhases'),
        assessments: this.readRows('ttAssessments'),
      }],
    }).terms[0];
  },

  saveTerm() {
    const term = this.readTermForm();
    if (!term.name) { if (typeof showToast === 'function') showToast('请填写学期名称。', 'error'); return; }
    const index = this.state.terms.findIndex(item => item.id === term.id);
    if (index >= 0) this.state.terms[index] = term;
    else this.state.terms.push(term);
    this.editingTermId = null;
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast('学期计划已保存到本机。');
  },

  fillTermForm(term) {
    const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };
    set('ttTermName', term.name);
    set('ttTermStart', term.startDate);
    set('ttTermEnd', term.endDate);
    set('ttTermGoals', term.goals);
    set('ttTermWeekly', term.weeklyFocus);
    set('ttTermAllocation', term.lessonAllocation);
    set('ttTermNote', term.note);
    const phases = document.getElementById('ttPhases');
    const assessments = document.getElementById('ttAssessments');
    if (phases) phases.innerHTML = this.renderPhaseRows(term.phases);
    if (assessments) assessments.innerHTML = this.renderAssessmentRows(term.assessments);
  },

  editTerm(id) {
    const term = this.state.terms.find(item => item.id === id);
    if (!term) return;
    this.editingTermId = id;
    this.render();
    this.fillTermForm(term);
  },

  cancelTermEdit() { this.editingTermId = null; this.render(); },

  toggleTermArchive(id) {
    const term = this.state.terms.find(item => item.id === id);
    if (!term) return;
    term.archived = !term.archived;
    this.save();
    this.render();
  },

  deleteTerm(id) {
    if (!window.confirm('确定删除这份学期计划吗？')) return;
    this.state.terms = this.state.terms.filter(item => item.id !== id);
    this.save();
    this.render();
  },

  /* ============================ 队员成长档案 ============================ */

  renderPlayers() {
    const players = this.state.players;
    return `
      <div class="tt-card">
        <h3>${this.editingPlayerId ? '编辑队员' : '添加队员'}</h3>
        <div class="tt-form-grid">
          <div><label>姓名</label><input type="text" id="ttPlayerName"></div>
          <div><label>年级 / 班级</label><input type="text" id="ttPlayerClass" placeholder="五年级2班"></div>
          <div><label>性别</label><select id="ttPlayerGender"><option value="女">女</option><option value="男">男</option></select></div>
          <div><label>场上位置</label><input type="text" id="ttPlayerPosition" placeholder="主攻 / 二传 / 自由人"></div>
          <div><label>身高（cm）</label><input type="number" id="ttPlayerHeight" min="0"></div>
          <div><label>体重（kg）</label><input type="number" id="ttPlayerWeight" min="0"></div>
          <div><label>入队时间</label><input type="date" id="ttPlayerJoin"></div>
          <div><label>联系电话（选填）</label><input type="text" id="ttPlayerPhone"></div>
          <div class="tt-span-all"><label>备注</label><textarea id="ttPlayerNote"></textarea></div>
        </div>
        <div class="tt-toolbar" style="margin-top:12px;">
          <button class="btn btn-primary" onclick="TeamTraining.savePlayer()">${this.editingPlayerId ? '保存修改' : '添加队员'}</button>
          ${this.editingPlayerId ? '<button class="btn btn-ghost" onclick="TeamTraining.cancelPlayerEdit()">取消编辑</button>' : ''}
        </div>
      </div>
      <div class="tt-card">
        <h3>队员名册</h3>
        ${players.length ? `<div class="tt-table-wrap"><table class="tt-table">
          <thead><tr><th>姓名</th><th>年级班级</th><th>性别</th><th>位置</th><th>身高/体重</th><th>入队</th><th>成长记录</th><th>操作</th></tr></thead>
          <tbody>${players.map(player => `<tr>
            <td><button class="btn btn-ghost" onclick="TeamTraining.openPlayerDrawer('${player.id}')">${this.escapeHTML(player.name)}</button></td>
            <td>${this.escapeHTML(player.gradeClass)}</td>
            <td>${this.escapeHTML(player.gender)}</td>
            <td>${this.escapeHTML(player.position)}</td>
            <td>${player.height || '-'} / ${player.weight || '-'}</td>
            <td>${this.escapeHTML(player.joinDate)}</td>
            <td>${player.records.length} 条</td>
            <td><div class="tt-row-actions">
              <button class="btn btn-ghost" onclick="TeamTraining.openPlayerDrawer('${player.id}')">档案</button>
              <button class="btn btn-ghost" onclick="TeamTraining.editPlayer('${player.id}')">编辑</button>
              <button class="btn btn-danger" onclick="TeamTraining.deletePlayer('${player.id}')">删除</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : this.emptyHint('暂无队员，点击上方【添加队员】建立名册。')}
      </div>
    `;
  },

  readPlayerForm() {
    return this.normalizePlayer({
      id: this.editingPlayerId || this.uid('S'),
      name: this.value('ttPlayerName'),
      gradeClass: this.value('ttPlayerClass'),
      gender: this.value('ttPlayerGender') || '女',
      position: this.value('ttPlayerPosition'),
      height: Number(this.value('ttPlayerHeight')) || 0,
      weight: Number(this.value('ttPlayerWeight')) || 0,
      joinDate: this.value('ttPlayerJoin'),
      phone: this.value('ttPlayerPhone'),
      note: this.value('ttPlayerNote'),
    });
  },

  savePlayer() {
    const player = this.readPlayerForm();
    if (!player.name) { if (typeof showToast === 'function') showToast('请填写队员姓名。', 'error'); return; }
    const index = this.state.players.findIndex(item => item.id === player.id);
    if (index >= 0) this.state.players[index] = player;
    else this.state.players.push(player);
    this.editingPlayerId = null;
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast('队员资料已保存。');
  },

  fillPlayerForm(player) {
    const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };
    set('ttPlayerName', player.name);
    set('ttPlayerClass', player.gradeClass);
    set('ttPlayerGender', player.gender);
    set('ttPlayerPosition', player.position);
    set('ttPlayerHeight', player.height || '');
    set('ttPlayerWeight', player.weight || '');
    set('ttPlayerJoin', player.joinDate);
    set('ttPlayerPhone', player.phone);
    set('ttPlayerNote', player.note);
  },

  editPlayer(id) {
    const player = this.state.players.find(item => item.id === id);
    if (!player) return;
    this.editingPlayerId = id;
    this.render();
    this.fillPlayerForm(player);
  },

  cancelPlayerEdit() { this.editingPlayerId = null; this.render(); },

  deletePlayer(id) {
    if (!window.confirm('确定删除该队员及其全部成长记录吗？')) return;
    this.state.players = this.state.players.filter(item => item.id !== id);
    this.save();
    this.render();
  },

  openPlayerDrawer(id) {
    const player = this.state.players.find(item => item.id === id);
    if (!player) return;
    this.drawerPlayerId = id;
    const overlay = document.createElement('div');
    overlay.className = 'tt-drawer-overlay';
    overlay.id = 'ttDrawerOverlay';
    overlay.innerHTML = `
      <aside class="tt-drawer">
        <div class="tt-drawer-head">
          <h3>${this.escapeHTML(player.name)} · 成长档案</h3>
          <button class="btn btn-ghost" onclick="TeamTraining.closePlayerDrawer()">关闭</button>
        </div>
        <p class="tt-hint">${this.escapeHTML(player.gradeClass)} ｜ ${this.escapeHTML(player.position || '未设位置')} ｜ 入队 ${this.escapeHTML(player.joinDate || '未填写')}</p>
        <div class="tt-card" style="margin-bottom:12px;">
          <h4>新增成长记录</h4>
          <div class="tt-form-grid">
            <div><label>日期</label><input type="date" id="ttRecDate" value="${this.todayISO()}"></div>
            <div><label>类型</label><select id="ttRecType">${this.GROWTH_TYPES.map(type => `<option>${type}</option>`).join('')}</select></div>
            <div class="tt-span-all"><label>内容</label><textarea id="ttRecContent" placeholder="如：自垫 42 个，动作稳定性提高"></textarea></div>
            <div class="tt-span-all"><label>专项数据（每行：名称=数值，如 自垫最高=42个）</label><textarea id="ttRecMetrics"></textarea></div>
            <div class="tt-span-all"><label>个人训练建议</label><textarea id="ttRecSuggestion"></textarea></div>
          </div>
          <div class="tt-toolbar" style="margin-top:10px;">
            <button class="btn btn-primary" onclick="TeamTraining.addGrowthRecord('${player.id}')">添加记录</button>
            <button class="btn btn-secondary" onclick="TeamTraining.generatePlayerSuggestion('${player.id}')">生成针对性建议</button>
          </div>
        </div>
        <div class="tt-card">
          <h4>成长时间线</h4>
          ${player.records.length ? `<div class="tt-timeline">${[...player.records].sort((a, b) => String(b.date).localeCompare(String(a.date))).map(record => `
            <div class="tt-timeline-item">
              <div class="tt-date">${this.escapeHTML(record.date)} · ${this.escapeHTML(record.type)}</div>
              <div class="tt-content">${this.escapeHTML(record.content)}</div>
              ${record.metrics.length ? `<div class="tt-inline-list">${record.metrics.map(m => `<span>${this.escapeHTML(m.name)}=${this.escapeHTML(m.value)}</span>`).join('')}</div>` : ''}
              ${record.suggestion ? `<div class="tt-result">建议：${this.escapeHTML(record.suggestion)}</div>` : ''}
              <button class="btn btn-danger" style="margin-top:6px;" onclick="TeamTraining.deleteGrowthRecord('${player.id}','${record.id}')">删除记录</button>
            </div>`).join('')}</div>` : this.emptyHint('暂无成长记录，可先添加一条测试或课堂表现。')}
        </div>
      </aside>`;
    document.body.appendChild(overlay);
  },

  closePlayerDrawer() {
    const overlay = document.getElementById('ttDrawerOverlay');
    if (overlay) overlay.remove();
    this.drawerPlayerId = null;
  },

  parseMetrics(text) {
    return String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
      const index = line.indexOf('=');
      return index >= 0
        ? { id: this.uid('M'), name: line.slice(0, index).trim(), value: line.slice(index + 1).trim() }
        : { id: this.uid('M'), name: line, value: '' };
    });
  },

  addGrowthRecord(playerId) {
    const player = this.state.players.find(item => item.id === playerId);
    if (!player) return;
    const content = this.value('ttRecContent');
    if (!content) { if (typeof showToast === 'function') showToast('请填写成长记录内容。', 'error'); return; }
    player.records.push({
      id: this.uid('G'),
      date: this.value('ttRecDate') || this.todayISO(),
      type: this.value('ttRecType') || '课堂表现',
      content,
      metrics: this.parseMetrics(this.value('ttRecMetrics')),
      suggestion: this.value('ttRecSuggestion'),
    });
    this.save();
    this.closePlayerDrawer();
    this.openPlayerDrawer(playerId);
    if (typeof showToast === 'function') showToast('成长记录已添加。');
  },

  deleteGrowthRecord(playerId, recordId) {
    const player = this.state.players.find(item => item.id === playerId);
    if (!player || !window.confirm('确定删除这条成长记录吗？')) return;
    player.records = player.records.filter(item => item.id !== recordId);
    this.save();
    this.closePlayerDrawer();
    this.openPlayerDrawer(playerId);
  },

  generatePlayerSuggestion(playerId) {
    const player = this.state.players.find(item => item.id === playerId);
    if (!player) return;
    const metrics = player.records.flatMap(record => this.arr(record.metrics));
    const weak = metrics.find(item => /垫|传|发|步伐|灵敏/i.test(item.name) && Number(item.value) < 20);
    const parts = [];
    parts.push(`${player.name}（${player.position || '未定位置'}）：`);
    if (weak) parts.push(`当前${weak.name}数据偏低，建议每周安排 3 次分解练习，从徒手模仿到两人一组逐步过渡。`);
    else parts.push('基础技术稳定，建议增加移动中传球与对抗下的决策练习。');
    parts.push('每次训练前加入 5 分钟反应起动游戏，训练后补充拉伸与肩颈放松。');
    parts.push('安全提示：控制连续起跳次数，注意同伴间距与场地湿滑情况。');
    const element = document.getElementById('ttRecSuggestion');
    if (element) element.value = parts.join('\n');
  },

  /* ============================ 训练归档库 ============================ */

  archiveSnapshot(type) {
    if (type === 'week') {
      const week = this.weekRecord();
      if (!week) return null;
      return { title: `周计划归档 ${week.weekStart}`, period: `${week.weekStart} ~ ${week.weekEnd}`,
        snapshot: { modules: { weeks: [this.clone(week)] } } };
    }
    if (type === 'term') {
      const term = this.state.terms.find(item => !item.archived) || this.state.terms[this.state.terms.length - 1];
      if (!term) return null;
      return { title: `学期计划归档 ${term.name}`, period: `${term.startDate} ~ ${term.endDate}`,
        snapshot: { modules: { terms: [this.clone(term)] } } };
    }
    if (type === 'personal') {
      if (!this.state.personalLogs.length) return null;
      return { title: '个人训练记录归档', period: `${this.state.personalLogs[0].date} ~ ${this.state.personalLogs[this.state.personalLogs.length - 1].date}`,
        snapshot: { modules: { personalLogs: this.clone(this.state.personalLogs) } } };
    }
    if (type === 'player') {
      return { title: '队员成长档案归档', period: this.todayISO(),
        snapshot: { modules: { players: this.clone(this.state.players) } } };
    }
    return null;
  },

  trimArchives() {
    if (Array.isArray(this.state?.archives) && this.state.archives.length > this.MAX_ARCHIVES) {
      this.state.archives = this.state.archives.slice(0, this.MAX_ARCHIVES);
    }
  },

  createArchive(type) {
    const data = this.archiveSnapshot(type);
    if (!data) { if (typeof showToast === 'function') showToast('当前没有可归档的内容。', 'error'); return; }
    this.state.archives.unshift({
      id: this.uid('AR'), type, title: data.title, period: data.period,
      createdAt: new Date().toISOString(), snapshot: this.clone(data.snapshot),
    });
    this.trimArchives();
    this.save();
    this.render();
    if (typeof showToast === 'function') showToast('归档已创建（快照不会随当前计划改变）。');
  },

  archiveWeek() { this.createArchive('week'); },
  archiveTerm(id) {
    const term = this.state.terms.find(item => item.id === id);
    if (term) {
      this.state.archives.unshift({
        id: this.uid('AR'), type: 'term', title: `学期计划归档 ${term.name}`,
        period: `${term.startDate} ~ ${term.endDate}`, createdAt: new Date().toISOString(),
        snapshot: { modules: { terms: [this.clone(term)] } },
      });
      this.trimArchives();
      this.save();
      this.render();
      if (typeof showToast === 'function') showToast('学期计划已归档。');
    } else this.createArchive('term');
  },
  archivePersonal() { this.createArchive('personal'); },

  renderArchive() {
    const archives = this.state.archives;
    const labels = { week: '周归档', term: '学期归档', personal: '个人训练归档', player: '队员档案归档' };
    return `
      <div class="tt-card">
        <h3>训练归档库</h3>
        <div class="tt-toolbar">
          <button class="btn btn-primary" onclick="TeamTraining.archiveWeek()">归档当前周计划</button>
          <button class="btn btn-secondary" onclick="TeamTraining.archiveTerm()">归档当前学期计划</button>
          <button class="btn btn-secondary" onclick="TeamTraining.archivePersonal()">归档个人训练记录</button>
          <button class="btn btn-ghost" onclick="TeamTraining.exportAllArchives()">导出全部归档</button>
        </div>
        <p class="tt-hint">归档是独立快照，后续修改当前计划不会影响历史归档。恢复时只覆盖对应模块，不动其它数据。跨设备同步最多保留最近 ${this.MAX_ARCHIVES} 份归档，更早的请先导出 JSON。</p>
        ${archives.length ? `<div class="tt-table-wrap"><table class="tt-table">
          <thead><tr><th>标题</th><th>类型</th><th>周期</th><th>归档时间</th><th>操作</th></tr></thead>
          <tbody>${archives.map(item => `<tr>
            <td class="tt-wrap">${this.escapeHTML(item.title)}</td>
            <td><span class="tt-tag">${this.escapeHTML(labels[item.type] || item.type)}</span></td>
            <td>${this.escapeHTML(item.period)}</td>
            <td>${new Date(item.createdAt).toLocaleString('zh-CN')}</td>
            <td><div class="tt-row-actions">
              <button class="btn btn-ghost" onclick="TeamTraining.viewArchive('${item.id}')">查看</button>
              <button class="btn btn-ghost" onclick="TeamTraining.restoreArchive('${item.id}')">恢复到当前</button>
              <button class="btn btn-ghost" onclick="TeamTraining.exportArchive('${item.id}')">导出</button>
              <button class="btn btn-danger" onclick="TeamTraining.deleteArchive('${item.id}')">删除</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : this.emptyHint('暂无归档，可把当前周计划、学期计划或个人训练记录归档。')}
      </div>
    `;
  },

  viewArchive(id) {
    const archive = this.state.archives.find(item => item.id === id);
    if (!archive) return;
    const html = `<div class="tt-ai-preview">${this.escapeHTML(JSON.stringify(archive.snapshot, null, 2))}</div>`;
    if (typeof showModal === 'function') showModal(archive.title, html, '<button class="btn btn-secondary" onclick="closeModal(this)">关闭</button>');
  },

  async restoreArchive(id) {
    const archive = this.state.archives.find(item => item.id === id);
    if (!archive) return;
    if (!window.confirm('恢复归档会覆盖当前对应模块的数据，确定继续吗？')) return;
    const modules = archive.snapshot?.modules || {};
    ['weeks', 'terms', 'players', 'personalLogs'].forEach(key => {
      if (!Array.isArray(modules[key])) return;
      modules[key].forEach(item => {
        const index = this.state[key].findIndex(current => current.id === item.id);
        if (index >= 0) this.state[key][index] = this.clone(item);
        else this.state[key].push(this.clone(item));
      });
    });
    await this.saveCritical();
    this.render();
    if (typeof showToast === 'function') showToast('归档已恢复并已提交云端同步，其它模块未改动。');
  },

  deleteArchive(id) {
    if (!window.confirm('确定删除这条归档吗？')) return;
    this.state.archives = this.state.archives.filter(item => item.id !== id);
    this.save();
    this.render();
  },

  downloadBlob(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  downloadJSON(filename, payload) {
    this.downloadBlob(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
  },

  /* ---------------------- 格式化导出：Word / 打印 / CSV ---------------------- */

  escapeCSV(value) {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  },

  exportDocument(title, bodyHTML) {
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>${this.escapeHTML(title)}</title>
<style>
@page { size: A4; margin: 18mm 16mm; }
* { box-sizing: border-box; }
body { font-family: "Microsoft YaHei", "PingFang SC", SimSun, sans-serif; font-size: 11pt; color: #111; line-height: 1.65; margin: 0; }
h1 { font-size: 19pt; text-align: center; margin: 0 0 6mm; letter-spacing: 1px; }
h2 { font-size: 13pt; margin: 7mm 0 2mm; border-left: 4px solid #2563eb; padding-left: 8px; }
.meta { text-align: center; color: #555; font-size: 10pt; margin-bottom: 6mm; }
table { width: 100%; border-collapse: collapse; margin: 3mm 0; }
th, td { border: 1px solid #555; padding: 5px 7px; vertical-align: top; font-size: 10.5pt; }
th { background: #eef2ff; font-weight: 700; width: 24%; }
td { background: #fff; }
.section-table th { width: auto; }
.footer { margin-top: 8mm; font-size: 9pt; color: #777; text-align: right; }
@media print { body { font-size: 10.5pt; } h2 { break-after: avoid; } table { break-inside: avoid; } }
</style></head><body>${bodyHTML}</body></html>`;
  },

  docRow(label, value) {
    const text = String(value ?? '').trim();
    return text ? `<tr><th>${this.escapeHTML(label)}</th><td>${this.escapeHTML(text).replace(/\r?\n/g, '<br>')}</td></tr>` : '';
  },

  buildLessonHTML(lesson) {
    const rows = [
      this.docRow('日期 / 时间', `${lesson.date || ''} ${lesson.startTime || ''}`.trim()),
      this.docRow('预计时长', lesson.duration ? `${lesson.duration} 分钟` : ''),
      this.docRow('负荷强度', lesson.intensity),
      this.docRow('状态', lesson.status),
      this.docRow('训练主题', lesson.theme),
      this.docRow('训练目标', lesson.goal),
    ].filter(Boolean).join('');
    const technique = this.normalizeTechnique(lesson.technique);
    const techRows = technique.length ? `<h2>专项技术分解</h2><table class="section-table">
      <thead><tr><th style="width:30%">动作名称</th><th style="width:25%">组数 / 次数</th><th>组织形式与练习方法</th></tr></thead>
      <tbody>${technique.map(item => `<tr>
        <td>${this.escapeHTML(item.name || '')}</td>
        <td>${this.escapeHTML(item.sets || '')}</td>
        <td>${this.escapeHTML(item.format || '')}</td>
      </tr>`).join('')}</tbody></table>` : '';
    const detailRows = [
      this.docRow('准备部分（热身）', lesson.warmup),
      this.docRow('体能与灵敏', lesson.conditioning),
      this.docRow('比赛 / 对抗运用', lesson.scrimmage),
      this.docRow('结束部分（放松恢复）', lesson.cooldown),
      this.docRow('场地器材', lesson.equipment),
      this.docRow('安全提示', lesson.safety),
      this.docRow('教练备注', lesson.coachNote),
    ].filter(Boolean).join('');
    const body = `<h1>${this.escapeHTML(this.state.teamName)} · 课时训练计划</h1>
      <div class="meta">教练：${this.escapeHTML(this.state.coachName || '校队教练')} ｜ 导出时间：${new Date().toLocaleString('zh-CN')}</div>
      <table>${rows}</table>${techRows}${detailRows ? `<h2>训练环节</h2><table>${detailRows}</table>` : ''}
      <div class="footer">${this.escapeHTML(this.state.teamName)} · 校队训练档案</div>`;
    return this.exportDocument(`${lesson.date || this.todayISO()} 课时训练计划`, body);
  },

  weekNumber(weekStart) {
    const date = new Date(`${weekStart}T00:00:00`);
    const start = new Date(date.getFullYear(), 0, 1);
    return Math.ceil(((date - start) / 86400000 + start.getDay() + 1) / 7);
  },

  buildWeekHTML(week) {
    const start = week.weekStart;
    const lessons = this.state.lessons.filter(item => item.date >= start && item.date <= this.addDays(start, 6));
    const rows = this.WEEKDAYS.map((day, index) => {
      const date = this.addDays(start, index);
      const dayLessons = lessons.filter(item => item.date === date);
      const summary = String(week.summary?.[day] || '').trim();
      const content = [summary, ...dayLessons.map(item => [item.theme, item.goal].filter(Boolean).join('：'))].filter(Boolean).join('；');
      const duration = dayLessons.length ? `${dayLessons.reduce((sum, item) => sum + (Number(item.duration) || 0), 0)} 分钟` : '';
      const load = dayLessons.map(item => item.intensity).filter(Boolean).join('、') || String(week.expectedLoad || '');
      const status = dayLessons.length ? (dayLessons.every(item => item.status === '已完成') ? '已完成' : '待训练') : '未安排';
      return `<tr><th>${day}<br>${date}</th><td>${this.escapeHTML(content || '未安排训练')}</td><td>${this.escapeHTML(duration || '按周计划')}</td><td>${this.escapeHTML(load || '常规')}</td><td>${this.escapeHTML(status)}</td></tr>`;
    }).join('');
    const body = `<h1>${this.escapeHTML(this.state.teamName)} · 第 ${this.weekNumber(start)} 周训练计划</h1>
      <div class="meta">周期：${this.escapeHTML(start)} 至 ${this.escapeHTML(week.weekEnd || this.addDays(start, 6))} ｜ 教练：${this.escapeHTML(this.state.coachName || '校队教练')}</div>
      <table>
        ${this.docRow('本周重点', week.focus)}
        ${this.docRow('预计总时长', week.expectedMinutes ? `${week.expectedMinutes} 分钟` : '')}
        ${this.docRow('预计负荷', week.expectedLoad)}
        ${this.docRow('备注', week.note)}
      </table>
      <h2>周一至周日安排</h2>
      <table class="section-table"><thead><tr><th style="width:18%">星期 / 日期</th><th>内容摘要</th><th style="width:12%">时长</th><th style="width:12%">负荷</th><th style="width:10%">状态</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="footer">${this.escapeHTML(this.state.teamName)} · 第 ${this.weekNumber(start)} 周</div>`;
    return this.exportDocument(`第${this.weekNumber(start)}周训练计划`, body);
  },

  buildTermHTML(term) {
    const phases = this.arr(term.phases).filter(item => item.name || item.focus || item.startDate || item.endDate);
    const assessments = this.arr(term.assessments).filter(item => item.item || item.standard);
    const cell = (value, fallback) => String(value || '').trim() || fallback;
    const phaseHTML = phases.length ? `<h2>阶段划分</h2><table class="section-table">
      <thead><tr><th style="width:20%">阶段</th><th style="width:22%">起止</th><th style="width:18%">课时</th><th>阶段重点</th></tr></thead>
      <tbody>${phases.map(item => {
        const weeks = String(item.lessons || '').match(/\d+/g) || [];
        const dateText = cell(`${item.startDate || ''}${item.endDate ? ' 至 ' + item.endDate : ''}`.trim(),
          weeks.length ? `第${weeks[0]}-${weeks[weeks.length - 1]}周` : '按学期安排');
        return `<tr><td>${this.escapeHTML(cell(item.name, '阶段训练'))}</td><td>${this.escapeHTML(dateText)}</td>`
          + `<td>${this.escapeHTML(cell(item.lessons, weeks.length ? `${weeks.length} 周` : '按周计划'))}</td>`
          + `<td>${this.escapeHTML(cell(item.focus, '按学期重点执行'))}</td></tr>`;
      }).join('')}</tbody></table>` : '';
    const assessHTML = assessments.length ? `<h2>考核项目与标准</h2><table class="section-table">
      <thead><tr><th style="width:40%">考核项目</th><th>达标标准</th></tr></thead>
      <tbody>${assessments.map(item => `<tr><td>${this.escapeHTML(cell(item.item, '训练测评'))}</td><td>${this.escapeHTML(cell(item.standard, '按课堂测评标准'))}</td></tr>`).join('')}</tbody></table>` : '';
    const body = `<h1>${this.escapeHTML(this.state.teamName)} · ${this.escapeHTML(term.name || '学期训练计划')}</h1>
      <div class="meta">周期：${this.escapeHTML(term.startDate || '')} 至 ${this.escapeHTML(term.endDate || '')} ｜ 教练：${this.escapeHTML(this.state.coachName || '校队教练')}</div>
      <table>
        ${this.docRow('学期总体目标', term.goals)}
        ${this.docRow('每周重点', term.weeklyFocus)}
        ${this.docRow('课时分配', term.lessonAllocation)}
        ${this.docRow('备注', term.note)}
      </table>${phaseHTML}${assessHTML}
      <div class="footer">${this.escapeHTML(this.state.teamName)} · ${this.escapeHTML(term.name || '')}</div>`;
    return this.exportDocument(`${term.name || '学期'}训练计划`, body);
  },

  weekCSV(week) {
    const start = week.weekStart;
    const lessons = this.state.lessons.filter(item => item.date >= start && item.date <= this.addDays(start, 6));
    const rows = [['星期', '日期', '内容摘要', '时长(分钟)', '负荷', '状态']];
    this.WEEKDAYS.forEach((day, index) => {
      const date = this.addDays(start, index);
      const items = lessons.filter(item => item.date === date);
      rows.push([
        day, date,
        String(week.summary?.[day] || '').trim() || items.map(item => item.theme).filter(Boolean).join('；') || '未安排训练',
        items.length ? String(items.reduce((sum, item) => sum + (Number(item.duration) || 0), 0)) : '按周计划',
        items.map(item => item.intensity).filter(Boolean).join('、') || week.expectedLoad || '常规',
        items.length ? (items.every(item => item.status === '已完成') ? '已完成' : '待训练') : '未安排',
      ]);
    });
    return '\ufeff' + rows.map(row => row.map(cell => this.escapeCSV(cell)).join(',')).join('\r\n');
  },

  termCSV(term) {
    const rows = [['类型', '名称/项目', '起止/标准', '重点/备注', '课时']];
    const cell = (value, fallback) => String(value || '').trim() || fallback;
    this.arr(term.phases).forEach(item => {
      const weeks = String(item.lessons || '').match(/\d+/g) || [];
      rows.push([
        '阶段',
        cell(item.name, '阶段训练'),
        cell(`${item.startDate || ''} ${item.endDate ? '至 ' + item.endDate : ''}`.trim(), weeks.length ? `第${weeks[0]}-${weeks[weeks.length - 1]}周` : '按学期安排'),
        cell(item.focus, '按学期重点执行'),
        cell(item.lessons, weeks.length ? `${weeks.length} 周` : '按周计划'),
      ]);
    });
    this.arr(term.assessments).forEach(item => rows.push([
      '考核', cell(item.item, '训练测评'), cell(item.standard, '按课堂测评标准'), '学期考核', '随学期测评',
    ]));
    return '\ufeff' + rows.map(row => row.map(cell => this.escapeCSV(cell)).join(',')).join('\r\n');
  },

  currentKind() {
    if (this.section === 'week') return 'week';
    if (this.section === 'term') return 'term';
    return 'lesson';
  },

  exportDialog(kind = this.currentKind()) {
    const labels = { lesson: '课时训练计划', week: '周训练计划', term: '学期训练计划' };
    if (!labels[kind]) return;
    if (typeof showModal !== 'function') return;
    const csvOption = kind === 'lesson' ? '' : `
      <label class="tt-hint"><input type="radio" name="ttExportFormat" value="csv"> Excel / CSV（可用 Excel、WPS 打开统计）</label>`;
    const html = `
      <div class="tt-form-grid">
        <div class="tt-span-all"><label>导出范围</label>
          <select id="ttExportScope">
            <option value="current">当前这一份</option>
            <option value="period">按周期 / 日期区间批量</option>
            <option value="archive">全部（含归档快照）</option>
          </select>
        </div>
        <div><label>起始日期</label><input type="date" id="ttExportFrom" value="${this.state.currentWeekStart}"></div>
        <div><label>结束日期</label><input type="date" id="ttExportTo" value="${this.addDays(this.state.currentWeekStart, 6)}"></div>
        <div class="tt-span-all"><label>导出格式</label>
          <label class="tt-hint"><input type="radio" name="ttExportFormat" value="doc" checked> Word 文档（.doc，Word / WPS 可直接打开）</label>
          <label class="tt-hint"><input type="radio" name="ttExportFormat" value="print"> A4 打印 / PDF（打开打印窗口）</label>
          ${csvOption}
        </div>
      </div>
      <p class="tt-hint">${labels[kind]}会自动生成独立排版页面，打印时不含网页导航与按钮；JSON 档案导出仍保留在页面顶部。</p>`;
    const footer = `<button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="TeamTraining.runExport('${kind}')">开始导出</button>`;
    showModal(`导出${labels[kind]}`, html, footer);
  },

  exportEntries(kind, scope, from, to) {
    let items = [];
    if (kind === 'lesson') {
      if (scope === 'current') {
        const id = this.editingLessonId;
        const lesson = (id && this.state.lessons.find(item => item.id === id))
          || this.state.lessons.slice().sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
        items = lesson ? [lesson] : [];
      } else if (scope === 'period') {
        items = this.state.lessons.filter(item => (!from || item.date >= from) && (!to || item.date <= to));
      } else {
        items = this.state.lessons.slice();
        this.state.archives.forEach(archive => {
          this.arr(archive.snapshot?.modules?.lessons).forEach(item => items.push(item));
        });
      }
      items = items.map(item => ({
        title: `${item.date || this.todayISO()} 课时训练计划`,
        filename: `排球校队_${item.date || this.todayISO()}_课时训练计划`,
        html: this.buildLessonHTML(item),
      }));
    } else if (kind === 'week') {
      if (scope === 'current') {
        const week = this.weekRecord();
        if (week) items = [week];
      } else if (scope === 'period') {
        items = this.state.weeks.filter(item => (!from || item.weekEnd >= from) && (!to || item.weekStart <= to));
      } else {
        items = this.state.weeks.slice();
        this.state.archives.filter(archive => archive.type === 'week').forEach(archive => {
          this.arr(archive.snapshot?.modules?.weeks).forEach(item => items.push(item));
        });
      }
      items = items.map(item => ({
        title: `第${this.weekNumber(item.weekStart)}周训练计划`,
        filename: `排球校队_第${this.weekNumber(item.weekStart)}周训练计划`,
        html: this.buildWeekHTML(item),
        csv: this.weekCSV(item),
      }));
    } else {
      if (scope === 'current') {
        const id = this.editingTermId;
        const term = (id && this.state.terms.find(item => item.id === id))
          || this.state.terms.slice().sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)))[0];
        if (term) items = [term];
      } else if (scope === 'period') {
        items = this.state.terms.filter(item => (!from || (item.endDate || '') >= from) && (!to || (item.startDate || '') <= to));
      } else {
        items = this.state.terms.slice();
        this.state.archives.filter(archive => archive.type === 'term').forEach(archive => {
          this.arr(archive.snapshot?.modules?.terms).forEach(item => items.push(item));
        });
      }
      items = items.map(item => ({
        title: `${item.name || '学期'}训练计划`,
        filename: `排球校队_${String(item.name || '学期').replace(/[\\/:*?"<>|]/g, '')}_学期训练计划`,
        html: this.buildTermHTML(item),
        csv: this.termCSV(item),
      }));
    }
    return items;
  },

  runExport(kind) {
    const scope = this.value('ttExportScope') || 'current';
    const from = this.value('ttExportFrom');
    const to = this.value('ttExportTo');
    const checked = typeof document !== 'undefined'
      ? document.querySelector('input[name="ttExportFormat"]:checked')
      : null;
    const format = checked?.value || 'doc';
    const entries = this.exportEntries(kind, scope, from, to);
    if (!entries.length) {
      if (typeof showToast === 'function') showToast('所选范围内没有可导出的计划。', 'error');
      return;
    }
    if (format === 'print') {
      const win = window.open('', '_blank');
      if (!win) { if (typeof showToast === 'function') showToast('浏览器拦截了打印窗口，请允许弹窗后重试。', 'error'); return; }
      win.document.open();
      win.document.write(entries.map(item => item.html).join('<div style="page-break-after:always"></div>'));
      win.document.close();
      win.focus();
      setTimeout(() => win.print(), 400);
    } else if (format === 'csv' && kind !== 'lesson') {
      entries.forEach((item, index) => {
        const suffix = entries.length > 1 ? `_${index + 1}` : '';
        this.downloadBlob(`${item.filename}${suffix}.csv`, item.csv, 'text/csv;charset=utf-8');
      });
    } else {
      entries.forEach((item, index) => {
        const suffix = entries.length > 1 ? `_${index + 1}` : '';
        this.downloadBlob(`${item.filename}${suffix}.doc`, item.html, 'application/msword;charset=utf-8');
      });
    }
    this.closeAIModal();
    if (typeof showToast === 'function') showToast(`已导出 ${entries.length} 份${kind === 'lesson' ? '课时' : kind === 'week' ? '周' : '学期'}计划。`);
  },

  exportOne(kind, id) {
    let entry = null;
    if (kind === 'lesson') {
      const lesson = this.state.lessons.find(item => item.id === id);
      if (lesson) entry = { filename: `排球校队_${lesson.date}_课时训练计划`, html: this.buildLessonHTML(lesson) };
    } else if (kind === 'week') {
      const week = this.state.weeks.find(item => item.id === id);
      if (week) entry = { filename: `排球校队_第${this.weekNumber(week.weekStart)}周训练计划`, html: this.buildWeekHTML(week) };
    } else {
      const term = this.state.terms.find(item => item.id === id);
      if (term) entry = { filename: `排球校队_${String(term.name || '学期').replace(/[\\/:*?"<>|]/g, '')}_学期训练计划`, html: this.buildTermHTML(term) };
    }
    if (!entry) return;
    this.downloadBlob(`${entry.filename}.doc`, entry.html, 'application/msword;charset=utf-8');
  },

  exportArchive(id) {
    const archive = this.state.archives.find(item => item.id === id);
    if (archive) this.downloadJSON(`tt-archive-${id}.json`, { format: 'pe-team-training-archive', version: 1, archive });
  },

  exportAllArchives() {
    this.downloadJSON(`tt-archives-${this.todayISO()}.json`, { format: 'pe-team-training-archives', version: 1, archives: this.state.archives });
  },

  /* ============================ 个人训练记录 ============================ */

  renderPersonal() {
    const from = this.value('ttPersonalFrom');
    const to = this.value('ttPersonalTo');
    const logs = [...this.state.personalLogs]
      .filter(log => (!from || log.date >= from) && (!to || log.date <= to))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return `
      <div class="tt-card">
        <h3>${this.editingPersonalId ? '编辑训练记录' : '新增个人训练记录'}</h3>
        <div class="tt-form-grid">
          <div><label>日期</label><input type="date" id="ttPersonalDate" value="${this.todayISO()}"></div>
          <div><label>时长（分钟）</label><input type="number" id="ttPersonalDuration" min="0" value="60"></div>
          <div><label>强度</label><select id="ttPersonalIntensity">${['低', '中', '中高', '高'].map(item => `<option>${item}</option>`).join('')}</select></div>
          <div class="tt-span-all"><label>训练内容</label><textarea id="ttPersonalContent"></textarea></div>
          <div class="tt-span-all"><label>备注</label><textarea id="ttPersonalNote"></textarea></div>
        </div>
        <div class="tt-toolbar" style="margin-top:12px;">
          <button class="btn btn-primary" onclick="TeamTraining.savePersonalLog()">${this.editingPersonalId ? '保存修改' : '保存记录'}</button>
          ${this.editingPersonalId ? '<button class="btn btn-ghost" onclick="TeamTraining.cancelPersonalEdit()">取消编辑</button>' : ''}
          <button class="btn btn-ghost" onclick="TeamTraining.archivePersonal()">归档全部记录</button>
        </div>
      </div>
      <div class="tt-card">
        <h3>训练记录（按周 / 月查看）</h3>
        <div class="tt-toolbar">
          <label class="tt-hint">起始日期</label><input type="date" id="ttPersonalFrom" value="${this.escapeHTML(from)}" onchange="TeamTraining.render()">
          <label class="tt-hint">结束日期</label><input type="date" id="ttPersonalTo" value="${this.escapeHTML(to)}" onchange="TeamTraining.render()">
        </div>
        ${logs.length ? `<div class="tt-table-wrap"><table class="tt-table">
          <thead><tr><th>日期</th><th>内容</th><th>时长</th><th>强度</th><th>备注</th><th>操作</th></tr></thead>
          <tbody>${logs.map(log => `<tr>
            <td>${this.escapeHTML(log.date)}</td>
            <td class="tt-wrap">${this.escapeHTML(log.content)}</td>
            <td>${log.duration} 分钟</td>
            <td>${this.escapeHTML(log.intensity)}</td>
            <td class="tt-wrap">${this.escapeHTML(log.note)}</td>
            <td><div class="tt-row-actions">
              <button class="btn btn-ghost" onclick="TeamTraining.editPersonalLog('${log.id}')">编辑</button>
              <button class="btn btn-danger" onclick="TeamTraining.deletePersonalLog('${log.id}')">删除</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : this.emptyHint('暂无个人训练记录，先添加一条今天的训练小结吧。')}
      </div>
    `;
  },

  savePersonalLog() {
    const log = {
      id: this.editingPersonalId || this.uid('PL'),
      date: this.value('ttPersonalDate') || this.todayISO(),
      content: this.value('ttPersonalContent'),
      duration: Number(this.value('ttPersonalDuration')) || 0,
      intensity: this.value('ttPersonalIntensity') || '中',
      note: this.value('ttPersonalNote'),
    };
    if (!log.content) { if (typeof showToast === 'function') showToast('请填写训练内容。', 'error'); return; }
    const index = this.state.personalLogs.findIndex(item => item.id === log.id);
    if (index >= 0) this.state.personalLogs[index] = log;
    else this.state.personalLogs.push(log);
    this.editingPersonalId = null;
    this.save();
    this.render();
  },

  editPersonalLog(id) {
    const log = this.state.personalLogs.find(item => item.id === id);
    if (!log) return;
    this.editingPersonalId = id;
    this.render();
    const set = (field, value) => { const el = document.getElementById(field); if (el) el.value = value ?? ''; };
    set('ttPersonalDate', log.date);
    set('ttPersonalDuration', log.duration);
    set('ttPersonalIntensity', log.intensity);
    set('ttPersonalContent', log.content);
    set('ttPersonalNote', log.note);
  },

  cancelPersonalEdit() { this.editingPersonalId = null; this.render(); },

  deletePersonalLog(id) {
    if (!window.confirm('确定删除这条训练记录吗？')) return;
    this.state.personalLogs = this.state.personalLogs.filter(item => item.id !== id);
    this.save();
    this.render();
  },

  /* ============================ AI 生成 ============================ */

  renderAI() {
    return `
      <div class="tt-card">
        <h3>AI 生成训练计划</h3>
        <div class="tt-note tt-hint">未配置 AI 时请先前往【设置 → AI 设置】填写 Key；本模块只读取本机配置，不写死密钥。</div>
        <div class="tt-form-grid">
          <div><label>生成类型</label><select id="ttAIType" onchange="TeamTraining.toggleAIPlayer()">
            <option value="lesson">课时计划</option>
            <option value="week">周计划</option>
            <option value="term">学期计划</option>
            <option value="player">队员个人针对性计划</option>
          </select></div>
          <div id="ttAIPlayerBox" hidden><label>选择队员</label><select id="ttAIPlayer">
            <option value="">请选择队员</option>
            ${this.state.players.map(player => `<option value="${player.id}">${this.escapeHTML(player.name)}</option>`).join('')}
          </select></div>
          <div><label>年级 / 水平</label><input type="text" id="ttAIGrade" value="小学五年级 / 校队基础组"></div>
          <div><label>训练周期</label><input type="text" id="ttAICycle" value="本周" placeholder="如：本周 / 4 周基础期"></div>
          <div><label>每天时长（分钟）</label><input type="number" id="ttAIMinutes" min="20" value="90"></div>
          <div><label>本周重点</label><input type="text" id="ttAIFocus" value="自垫 / 对垫 / 下手发球 / 步伐 / 体能"></div>
          <div class="tt-span-all"><label>可用场地器材</label><input type="text" id="ttAIVenue" value="操场排球场2片、排球20个、标志桶10个"></div>
          <div class="tt-span-all"><label>队员特点或薄弱点</label><textarea id="ttAITraits" placeholder="如：垫球手臂不稳定、发球过网率低、移动步伐偏慢"></textarea></div>
        </div>
        <div class="tt-toolbar" style="margin-top:12px;">
          <button class="btn btn-primary" id="ttAIGenBtn" onclick="TeamTraining.generateAI()">生成训练计划</button>
        </div>
        <div class="tt-result" id="ttAIResult"></div>
      </div>
    `;
  },

  toggleAIPlayer() {
    const box = document.getElementById('ttAIPlayerBox');
    if (box) box.hidden = this.value('ttAIType') !== 'player';
  },

  buildAIPrompt(type, options = {}) {
    const grade = this.value('ttAIGrade') || '小学五年级 / 校队基础组';
    const cycle = this.value('ttAICycle') || '本周';
    const minutes = this.value('ttAIMinutes') || '90';
    const focus = this.value('ttAIFocus') || '自垫 / 对垫 / 下手发球 / 步伐 / 体能';
    const venue = this.value('ttAIVenue') || '操场排球场、排球';
    const traits = this.value('ttAITraits') || '无明显薄弱点';
    const labels = { lesson: '一份课时训练计划', week: '一周训练计划', term: '学期训练计划', player: '队员个人针对性训练计划' };
    let playerText = '';
    if (type === 'player') {
      const player = this.state.players.find(item => item.id === (options.playerId || this.value('ttAIPlayer')));
      if (player) {
        const recent = [...player.records]
          .sort((a, b) => String(b.date).localeCompare(String(a.date)))
          .slice(0, 6)
          .map(record => {
            const metrics = this.arr(record.metrics).map(item => `${item.name}${item.value}`).join('、');
            return `${record.date} ${record.type}：${record.content}${metrics ? `（${metrics}）` : ''}${record.suggestion ? `；建议：${record.suggestion}` : ''}`;
          }).join('；');
        playerText = `\n【队员档案，必须结合】${player.name}，${player.gradeClass || '年级未填'}，场上位置/角色：${player.position || '未定'}，`
          + `身高 ${player.height || '未填'}cm，体重 ${player.weight || '未填'}kg，入队时间 ${player.joinDate || '未填'}。`
          + `近期成长记录：${recent || '暂无记录，请依据位置特点给出基础诊断'}。`
          + '请明确指出该队员的薄弱项，所有建议都要落到这个队员身上，不要写成通用模板。';
      }
    }
    const common = [
      `你是拥有 15 年以上带队经验的小学排球校队教练兼体育教研员。请为【小学排球校队】生成${cycle}${labels[type] || '训练计划'}。`,
      `训练对象：${grade}；每次训练约 ${minutes} 分钟；本次训练重点：${focus}；可用场地器材：${venue}；队员整体情况：${traits}。${playerText}`,
      '【必须遵守】',
      '1. 面向小学生：语言直观、游戏化、步骤可模仿，避免成人化训练术语和抽象理论；',
      '2. 禁止空话：不要只写“多练习、注意安全”。每个练习都要写清：具体做法、组数/次数/时长、组织队形与练习方法、易犯错误与纠正方法、基础组与提高组的分层安排、练习密度与强度；',
      '3. 突出排球专项：准备姿势、移动步法（并步/滑步/交叉步）、自垫、对垫、传球、下手发球、发球过网、垫球入筐、移动垫球、小组对抗等，按本次重点取舍，不要每篇都写同样的模板；',
      '4. 严格按给定分段标记输出纯文本，每段 2-8 行，总字数 1200-1800 字；不要 JSON、不要 Markdown 表格、不要额外解释；',
      '5. 内容较长时按标记逐段完整写完，不要中途收尾，也不要用“同上”“略”代替。',
    ].join('\n') + '\n';

    if (type === 'lesson') {
      return common + [
        '请严格使用以下分段标记：',
        '===主题===',
        '===目标===',
        '===预计时长===',
        '===场地器材===',
        '===准备部分===（热身游戏、动态拉伸、球感练习，每项写明做法与时间）',
        '===基本部分===（必须二选一：① 首选输出 JSON 数组：[{"action":"动作名称","sets":"组数/次数/时长","method":"动作步骤、组织队形、练习方法、易犯错误与纠正、分层、密度强度"}]，action 只写简短动作名，不准把整段说明塞进 action；② 严格每行三列：动作名称 | 组数次数 | 组织形式与练习方法。动作步骤/组数/队形/纠错/分层必须合理分配到对应字段，不能整段放在第一列；不要输出表头或第四列。）',
        '===对抗运用===',
        '===体能灵敏===',
        '===结束部分===（放松拉伸、训练总结、课后练习作业）',
        '===安全提示===',
      ].join('\n');
    }
    if (type === 'week') {
      return common + [
        '请严格使用以下分段标记：',
        '===周一===\n===周二===\n===周三===\n===周四===\n===周五===\n===周六===\n===周日===',
        '（每天必须包含：主题；重点；内容摘要；时长；负荷；恢复安排，并体现周内递进与恢复节奏）',
        '===本周重点===',
        '===周内递进===',
        '===预计负荷===',
        '===恢复安排===',
      ].join('\n');
    }
    if (type === 'term') {
      return common + [
        '请严格使用以下分段标记：',
        '===学期目标===',
        '===阶段划分===（每行：阶段名 | 第X-Y周 | 阶段重点 | 课时分配，须覆盖基础期、技术巩固期、战术配合期、赛前期或比赛期）',
        '===每周重点===',
        '===课时分配===',
        '===考核项目===（每行：项目 | 达标标准，标准要可量化）',
        '===备注===',
      ].join('\n');
    }
    return common + [
      '请严格使用以下分段标记：',
      '===档案摘要===',
      '===现状分析===（结合该队员年级、位置、薄弱项与近期测试记录）',
      '===重点目标===',
      '===训练建议===（至少 4 条，每条写明做法、组数/次数/时长、组织方法与纠错）',
      '===安全提示===',
    ].join('\n');
  },

  parseAIPlan(text, type) {
    const result = { type, sections: {}, raw: String(text || '').trim() };
    const pattern = /^===([^=\n]+)===\s*$/gm;
    let match;
    let current = '';
    const lines = String(text || '').split(/\r?\n/);
    lines.forEach(line => {
      const marker = line.match(/^===([^=\n]+)===\s*$/);
      if (marker) {
        current = marker[1].trim();
        result.sections[current] = [];
        return;
      }
      if (current) result.sections[current].push(line);
    });
    Object.keys(result.sections).forEach(key => { result.sections[key] = result.sections[key].join('\n').trim(); });
    while ((match = pattern.exec(String(text || ''))) !== null) { /* 仅消费正则 lastIndex，避免重复匹配 */ }
    return result;
  },

  async generateAI() {
    const type = this.value('ttAIType') || 'lesson';
    if (typeof AIConfig === 'undefined' || !AIConfig.isConfigured()) {
      if (typeof showToast === 'function') showToast('尚未配置 AI，请前往【设置 → AI 设置】填写 Key。', 'error');
      const result = document.getElementById('ttAIResult');
      if (result) { result.className = 'tt-result error'; result.textContent = '未检测到本机 AI 配置：请打开【设置 → AI 设置】填写 API Key 与模型。'; }
      return;
    }
    if (type === 'player' && !this.value('ttAIPlayer')) {
      if (typeof showToast === 'function') showToast('请先选择队员。', 'error');
      return;
    }
    const button = document.getElementById('ttAIGenBtn');
    const result = document.getElementById('ttAIResult');
    if (button) { button.disabled = true; button.textContent = '生成中…'; }
    if (result) { result.className = 'tt-result'; result.textContent = '正在生成，请稍候（流式输出）…'; }
    this._generationActive = true;
    try {
      const prompt = this.buildAIPrompt(type, { playerId: this.value('ttAIPlayer') });
      const response = await fetch('/api/ai', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(typeof Auth !== 'undefined' && Auth.getPassword() ? { 'X-Admin-Password': Auth.getPassword() } : {}),
        },
        body: JSON.stringify(AIConfig.buildRequestBody('team-training', { prompt, type: 'team-training' })),
      });
      if (!response.ok) {
        let message = `HTTP ${response.status}`;
        try { message = (await response.json())?.error || message; } catch (error) { /* 忽略 */ }
        throw new Error(message);
      }
      const text = await this.readSSE(response);
      if (!text.trim()) throw new Error('AI 返回内容为空，请重试。');
      this.aiDraft = this.parseAIPlan(text, type);
      this.aiDraft.playerId = this.value('ttAIPlayer');
      if (type === 'lesson') {
        this.aiDraft.technique = this.parseTechniqueFromAI(this.sectionText('基本部分') || this.sectionText('技术'));
      }
      this.showAIPreview();
    } catch (error) {
      if (result) { result.className = 'tt-result error'; result.textContent = `生成失败：${error?.message || error}`; }
    } finally {
      this._generationActive = false;
      if (button) { button.disabled = false; button.textContent = '生成训练计划'; }
    }
  },

  async readSSE(response) {
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let content = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index = buffer.indexOf('\n\n');
        while (index !== -1) {
          const frame = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          frame.split(/\r?\n/).forEach(line => {
            if (!line.startsWith('data:')) return;
            const raw = line.slice(5).trim();
            if (!raw || raw === '[DONE]') return;
            try {
              const delta = JSON.parse(raw)?.choices?.[0]?.delta?.content;
              if (typeof delta === 'string') content += delta;
            } catch (error) { /* 忽略单帧 */ }
          });
          index = buffer.indexOf('\n\n');
        }
      }
      return content;
    }
    return typeof response.text === 'function' ? response.text() : '';
  },

  isAIDraftValid() {
    const draft = this.aiDraft;
    if (!draft || !draft.sections) return false;
    const values = Object.values(draft.sections).filter(value => typeof value === 'string' && value.trim());
    const total = values.join('').replace(/\s/g, '').length;
    if (values.length < (draft.type === 'week' ? 5 : 3) || total < 120) return false;
    if (draft.type === 'week' && !this.WEEKDAYS.every(day => String(draft.sections[day] || '').trim())) return false;
    if (draft.type !== 'term' && !/\d/.test(values.join(''))) return false;
    return true;
  },

  aiTechniquePreviewHTML() {
    const list = this.arr(this.aiDraft?.technique);
    if (!list.length) return '<p class="tt-hint">未能从 AI 结果中拆出专项技术三列，填入后可在表单中手动补充。</p>';
    return `<div class="tt-table-wrap"><table class="tt-table tt-ai-tech-table">
      <thead><tr><th style="width:22%">动作名称</th><th style="width:24%">组数 / 次数</th><th>组织形式与练习方法</th></tr></thead>
      <tbody>${list.map((item, index) => `<tr data-tech-index="${index}">
        <td><input data-field="name" value="${this.escapeHTML(item.name || '')}" placeholder="如：正面双手自垫"></td>
        <td><input data-field="sets" value="${this.escapeHTML(item.sets || '')}" placeholder="如：10次×3组"></td>
        <td><input data-field="format" value="${this.escapeHTML(item.format || '')}" placeholder="组织队形 / 纠错 / 分层"></td>
      </tr>`).join('')}</tbody></table></div>`;
  },

  readAITechniquePreview() {
    const host = typeof document !== 'undefined' ? document.getElementById('ttAITechPreview') : null;
    if (!host) return this.arr(this.aiDraft?.technique);
    return Array.from(host.querySelectorAll('tr[data-tech-index]')).map(row => ({
      id: this.uid('K'),
      name: String(row.querySelector('[data-field="name"]')?.value || '').trim(),
      sets: String(row.querySelector('[data-field="sets"]')?.value || '').trim(),
      format: String(row.querySelector('[data-field="format"]')?.value || '').trim(),
    })).filter(item => item.name || item.sets || item.format);
  },

  showAIPreview() {
    if (!this.aiDraft) return;
    const valid = this.isAIDraftValid();
    const warning = valid ? '' : '<div class="tt-result error">生成内容过于空泛或缺少完整分段，已阻止覆盖。请点击【重新生成】，不会改动已有计划。</div>';
    const techPreview = this.aiDraft.type === 'lesson'
      ? `<h4>专项技术三列预览（可直接修改后再填入）</h4><div id="ttAITechPreview">${this.aiTechniquePreviewHTML()}</div>`
      : '';
    const html = `${warning}<div class="tt-ai-preview">${this.escapeHTML(this.aiDraft.raw)}</div>${techPreview}`;
    const footer = `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-ghost" onclick="TeamTraining.regenerateAI()">重新生成</button>
      <button class="btn btn-primary" ${valid ? '' : 'disabled'} onclick="TeamTraining.applyAI()">确认填入</button>`;
    if (typeof showModal === 'function') showModal('AI 生成结果预览', html, footer);
  },

  closeAIModal() {
    if (typeof closeModal !== 'undefined') {
      const overlays = document.querySelectorAll('.modal-overlay');
      const last = overlays[overlays.length - 1];
      if (last) closeModal(last.querySelector('.modal-close'));
    }
  },

  regenerateAI() {
    this.closeAIModal();
    this.generateAI();
  },

  sectionText(key) { return String(this.aiDraft?.sections?.[key] || ''); },

  applyAI() {
    if (!this.aiDraft || !this.isAIDraftValid()) {
      if (typeof showToast === 'function') showToast('AI 内容过于空泛或不完整，请重新生成后再填入。', 'error');
      return;
    }
    const type = this.aiDraft.type;
    if (type === 'lesson') {
      this.section = 'lesson';
      this.render();
      const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };
      set('ttLessonTheme', this.sectionText('主题'));
      set('ttLessonGoal', this.sectionText('目标'));
      set('ttLessonWarmup', this.sectionText('准备部分') || this.sectionText('热身'));
      this.renderTechniqueRows(this.readAITechniquePreview());
      set('ttLessonConditioning', this.sectionText('体能灵敏') || this.sectionText('体能'));
      set('ttLessonScrimmage', this.sectionText('对抗运用') || this.sectionText('对抗'));
      set('ttLessonCooldown', this.sectionText('结束部分') || this.sectionText('放松'));
      set('ttLessonEquipment', this.sectionText('场地器材') || this.sectionText('器材'));
      set('ttLessonIntensity', this.sectionText('强度') || '中');
      set('ttLessonSafety', this.sectionText('安全提示') || this.sectionText('安全'));
      set('ttLessonDate', this.todayISO());
      set('ttLessonDuration', this.sectionText('预计时长').match(/\d+/)?.[0] || this.value('ttAIMinutes') || '90');
    } else if (type === 'week') {
      this.section = 'week';
      this.render();
      const week = this.readWeekForm();
      this.WEEKDAYS.forEach(day => { week.summary[day] = this.sectionText(day); });
      week.focus = this.sectionText('本周重点');
      week.expectedLoad = this.sectionText('预计负荷');
      week.expectedMinutes = Number(this.value('ttAIMinutes')) || 0;
      this.save();
      this.render();
    } else if (type === 'term') {
      this.section = 'term';
      this.render();
      const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };
      set('ttTermGoals', this.sectionText('学期目标') || this.sectionText('总体目标'));
      set('ttTermWeekly', this.sectionText('每周重点'));
      set('ttTermAllocation', this.sectionText('课时分配'));
      const phasesHost = document.getElementById('ttPhases');
      if (phasesHost) phasesHost.innerHTML = this.renderPhaseRows(this.sectionText('阶段划分').split(/\r?\n/).filter(Boolean).map(line => {
        const parts = line.split('|').map(part => part.trim());
        const weeks = String(parts[1] || '').match(/\d+/g) || [];
        return {
          name: parts[0] || '',
          startDate: '', endDate: '',
          focus: parts[2] || '',
          lessons: parts[3] || (weeks.length ? `第${weeks[0]}-${weeks[weeks.length - 1]}周` : ''),
        };
      }));
      const assessHost = document.getElementById('ttAssessments');
      if (assessHost) assessHost.innerHTML = this.renderAssessmentRows(this.sectionText('考核项目').split(/\r?\n/).filter(Boolean).map(line => {
        const parts = line.split('|').map(part => part.trim());
        return { item: parts[0] || '', standard: parts[1] || '' };
      }));
    } else if (type === 'player') {
      const playerId = this.aiDraft.playerId || this.value('ttAIPlayer');
      const player = this.state.players.find(item => item.id === playerId);
      if (player) {
        player.records.push({
          id: this.uid('G'), date: this.todayISO(), type: '评语',
          content: `AI 针对性分析：${this.sectionText('现状分析')}`,
          metrics: [],
          suggestion: [this.sectionText('重点目标'), this.sectionText('训练建议'), this.sectionText('安全提示')].filter(Boolean).join('\n'),
        });
        this.save();
        this.section = 'players';
        this.render();
        this.openPlayerDrawer(playerId);
      }
    }
    this.closeAIModal();
    if (typeof showToast === 'function') showToast('AI 生成内容已填入，确认后请保存。');
  },

  /* ============================ 导入导出 / 启动 ============================ */

  buildExportPayload() {
    /* 只导出白名单字段，确保任何误混进来的 Key / Token 都不会被带走 */
    const data = this.state || this.defaults();
    return {
      format: 'pe-team-training-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: {
        teamName: data.teamName,
        coachName: data.coachName,
        currentWeekStart: data.currentWeekStart,
        lessons: this.clone(this.arr(data.lessons)),
        weeks: this.clone(this.arr(data.weeks)),
        terms: this.clone(this.arr(data.terms)),
        players: this.clone(this.arr(data.players)),
        archives: this.clone(this.arr(data.archives)),
        personalLogs: this.clone(this.arr(data.personalLogs)),
      },
    };
  },

  exportAll() {
    this.downloadJSON(`team-training-${this.todayISO()}.json`, this.buildExportPayload());
  },

  async importFile(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      const data = payload?.data || payload;
      if (!data || typeof data !== 'object') throw new Error('文件里没有可识别的训练档案数据');
      if (!window.confirm('导入会覆盖当前训练档案，确定继续吗？')) return;
      if (!window.confirm('再次确认：当前课时、周计划、学期计划、队员与归档都会被替换。')) return;
      this.state = this.normalize(data);
      await this.saveCritical();
      this.render();
      if (typeof showToast === 'function') showToast('训练档案已导入并开始云端同步。');
    } catch (error) {
      if (typeof showToast === 'function') showToast(`导入失败：${error?.message || error}`, 'error');
    } finally {
      if (event?.target) event.target.value = '';
    }
  },
};

/** 启动：任何异常都至少渲染骨架，避免白屏 */
function bootstrapTeamTraining() {
  try {
    TeamTraining.init();
    return;
  } catch (error) {
    console.error('[校队训练] 初始化失败：', error);
  }
  if (typeof document === 'undefined') return;
  const root = document.getElementById('app');
  const panel = document.getElementById('page-content');
  const fallback = '<div class="tt-card"><h3>校队训练计划</h3><div class="tt-empty">初始化遇到问题，请按 F12 查看控制台错误。</div></div>';
  try {
    if (panel && !panel.innerHTML.trim()) panel.innerHTML = fallback;
    else if (root && !root.innerHTML.trim()) root.innerHTML = `<div class="app-layout"><main class="main-area"><div class="page-content" id="page-content">${fallback}</div></main></div>`;
  } catch (error) {
    console.error('[校队训练] 兜底渲染失败：', error);
  }
}

if (typeof window !== 'undefined') window.TeamTraining = TeamTraining;
if (typeof module !== 'undefined' && module.exports) module.exports = TeamTraining;

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrapTeamTraining, { once: true });
  else bootstrapTeamTraining();
}
