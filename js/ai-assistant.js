/**
 * 体育教学 · 运动训练 AI 助手
 *
 * 只做只读数据汇总：体测 / 校队数据经 Store.read 取出，生成提示词时才做匿名化。
 * 所有请求统一走 AIConfig + /api/ai 的 assistant 类型，绝不写死 API Key。
 */
'use strict';

const AIAssistant = {
  // 仅保存最近一次生成结果，刻意用 sessionStorage：不跨设备，避免把含学生信息的结果写进云端
  SESSION_KEY: 'pe_ai_assistant_session_v1',

  state: {
    context: [],
    resultText: '',
    resultHTML: '',
    currentPrompt: '',
    lastScene: '',
    truncated: false,
    running: false,
  },

  uiCategory: 'recommend',
  pickerOpen: null,
  knowledgeMenuOpen: false,
  knowledgeQuery: '',
  knowledgeExpanded: {},
  selectedKnowledge: [],

  CATEGORIES: [
    { id: 'recommend', label: '推荐' },
    { id: 'teaching', label: '教学备课' },
    { id: 'assessment', label: '测评分析' },
    { id: 'team', label: '校队训练' },
    { id: 'home', label: '家校沟通' },
    { id: 'student', label: '学生评价' },
    { id: 'research', label: '教研总结' },
  ],

  SCENE_UI: {
    lesson: { badge: '备', tone: 'orange', categories: ['teaching', 'recommend'] },
    unit: { badge: '元', tone: 'blue', categories: ['teaching', 'recommend'] },
    classReport: { badge: '测', tone: 'green', categories: ['assessment', 'recommend'] },
    prescription: { badge: '方', tone: 'purple', categories: ['assessment', 'student', 'recommend'] },
    weakTutoring: { badge: '辅', tone: 'pink', categories: ['assessment', 'teaching', 'recommend'] },
    homeTalk: { badge: '家', tone: 'cyan', categories: ['home', 'recommend'] },
    comments: { badge: '评', tone: 'gold', categories: ['student', 'recommend'] },
    teamPlan: { badge: '训', tone: 'blue', categories: ['team', 'recommend'] },
    teamPlayer: { badge: '队', tone: 'green', categories: ['team', 'student', 'recommend'] },
    reflection: { badge: '思', tone: 'purple', categories: ['teaching', 'research', 'recommend'] },
    game: { badge: '游', tone: 'orange', categories: ['teaching', 'recommend'] },
    sportsMeet: { badge: '赛', tone: 'pink', categories: ['teaching', 'recommend'] },
    research: { badge: '研', tone: 'cyan', categories: ['research', 'recommend'] },
  },

  PILL_FIELDS: {
    'lesson_lessonType': true,
    'unit_level': true,
    'teamPlan_planType': true,
    'research_output': true,
    'comments_length': true,
  },

  aliasMap: {},     // 别名 → 真实姓名（展示层还原用）
  realAlias: {},    // 真实姓名 → 别名
  aliasSeq: 0,
  abortController: null,
  renderTimer: null,

  /* ============================ 基础工具 ============================ */

  escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  },

  uid(prefix = 'A') {
    return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  },

  read(key, fallback) {
    try {
      if (typeof Store !== 'undefined' && Store && typeof Store.read === 'function') {
        return Store.read(key, fallback);
      }
    } catch (error) { console.warn('[AI助手] Store 读取失败，使用缓存', error); }
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (error) { return fallback; }
  },

  fitnessRecords() {
    try {
      if (typeof DB !== 'undefined' && typeof DB.getFitnessRecords === 'function') {
        return DB.getFitnessRecords() || [];
      }
    } catch (error) { /* 回落到 Store */ }
    const value = this.read('pe_fitness_records', []);
    return Array.isArray(value) ? value : [];
  },

  students() {
    try {
      if (typeof DB !== 'undefined' && typeof DB.getFitnessStudents === 'function') {
        return DB.getFitnessStudents() || [];
      }
    } catch (error) { /* 回落手动派生 */ }
    const map = new Map();
    this.fitnessRecords().forEach(record => {
      const id = String(record?.studentId || '').trim();
      if (!id) return;
      if (!map.has(id)) {
        map.set(id, {
          id, name: record.studentName || record.name || '',
          gender: record.gender || '', grade: record.grade || '', class: record.class || '',
        });
      }
    });
    return [...map.values()];
  },

  classes() {
    try {
      if (typeof DB !== 'undefined' && typeof DB.getFitnessClasses === 'function') {
        return DB.getFitnessClasses() || [];
      }
    } catch (error) { /* 回落手动派生 */ }
    const seen = new Map();
    this.students().forEach(student => {
      const grade = String(student.grade || '').trim();
      const className = String(student.class || '').trim();
      if (!grade && !className) return;
      seen.set(`${grade}|${className}`, { grade, class: className });
    });
    return [...seen.values()];
  },

  teamState() {
    const raw = this.read('pe_team_training_v1', null);
    if (!raw || typeof raw !== 'object') return { players: [], lessons: [], weeks: [] };
    return {
      players: Array.isArray(raw.players) ? raw.players : [],
      lessons: Array.isArray(raw.lessons) ? raw.lessons : [],
      weeks: Array.isArray(raw.weeks) ? raw.weeks : [],
    };
  },

  /** 姓名脱敏：真实姓名换成 学生01 / 队员01，映射只用于展示层还原 */
  anonymize(text, names, prefix = '学生') {
    let output = String(text || '');
    const unique = [...new Set((names || []).map(name => String(name || '').trim()).filter(name => name.length >= 2))]
      .sort((a, b) => b.length - a.length);
    unique.forEach(name => {
      let alias = this.realAlias[name];
      if (!alias) {
        this.aliasSeq += 1;
        alias = `${prefix}${String(this.aliasSeq).padStart(2, '0')}`;
        this.realAlias[name] = alias;
        this.aliasMap[alias] = name;
      }
      output = output.split(name).join(alias);
    });
    return output;
  },

  restore(text) {
    let output = String(text || '');
    Object.keys(this.aliasMap).sort((a, b) => b.length - a.length).forEach(alias => {
      output = output.split(alias).join(this.aliasMap[alias]);
    });
    return output;
  },

  hideNamesEnabled() {
    if (typeof document === 'undefined') return true;
    const checkbox = document.getElementById('aiHideNames');
    return !checkbox || checkbox.checked !== false;
  },

  deepThinkEnabled() {
    if (typeof document === 'undefined') return false;
    const checkbox = document.getElementById('aiDeepThink');
    return Boolean(checkbox && checkbox.checked);
  },

  /* ============================ 体测汇总（只读） ============================ */

  latestByStudent() {
    const map = new Map();
    this.fitnessRecords().forEach(record => {
      const id = String(record?.studentId || '').trim();
      if (!id) return;
      if (!map.has(id)) map.set(id, { student: null, records: [] });
      map.get(id).records.push(record);
    });
    const students = new Map(this.students().map(student => [student.id, student]));
    map.forEach((entry, id) => { entry.student = students.get(id) || { id, name: '', gender: '', grade: '', class: '' }; });
    return map;
  },

  summarize(records, grade) {
    const byStudent = new Map();
    records.forEach(record => {
      const id = String(record?.studentId || '').trim();
      if (!id) return;
      if (!byStudent.has(id)) byStudent.set(id, { student: null, records: [] });
      byStudent.get(id).records.push(record);
    });
    const roster = new Map(this.students().map(student => [student.id, student]));
    byStudent.forEach((entry, id) => { entry.student = roster.get(id) || { id, name: '', grade: grade || '', gender: '' }; });

    const levels = { 优秀: 0, 良好: 0, 及格: 0, 不及格: 0 };
    let scoreTotal = 0;
    let scoreCount = 0;
    byStudent.forEach(entry => {
      const info = entry.student;
      let annual = null;
      if (typeof DB !== 'undefined' && typeof DB.getAnnualFitnessSummary === 'function') {
        annual = DB.getAnnualFitnessSummary(entry.records, info.grade || grade, info.gender);
      }
      if (annual && annual.complete && Number.isFinite(annual.totalScore)) {
        scoreTotal += Number(annual.totalScore);
        scoreCount += 1;
        if (levels[annual.level] !== undefined) levels[annual.level] += 1;
      }
    });

    const items = (typeof DB !== 'undefined' && Array.isArray(DB.FITNESS_ITEMS))
      ? DB.FITNESS_ITEMS.filter(item => !['height', 'weight'].includes(item.key))
      : [
        { key: 'BMI', name: '身体质量指数' }, { key: 'run50', name: '50米跑' },
        { key: 'sitReach', name: '坐位体前屈' }, { key: 'jumpRope', name: '1分钟跳绳' },
        { key: 'vitalCapacity', name: '肺活量' }, { key: 'sitUps', name: '1分钟仰卧起坐' },
        { key: 'run50x8', name: '50米×8往返跑' }, { key: 'standingJump', name: '立定跳远' },
      ];

    const itemStats = items.map(item => {
      const stat = { key: item.key, name: item.name, total: 0, excellent: 0, pass: 0, fail: 0, values: [] };
      byStudent.forEach(entry => {
        const info = entry.student;
        const matches = entry.records.filter(record => record.testType === item.key && record.value !== '' && record.value !== undefined);
        if (!matches.length) return;
        const latest = matches.sort((a, b) => String(a.testDate || '').localeCompare(String(b.testDate || ''))).pop();
        const value = Number(latest.value);
        if (!Number.isFinite(value)) return;
        stat.total += 1;
        stat.values.push(value);
        let level = '未评级';
        if (typeof DB !== 'undefined' && typeof DB.getGrade === 'function') {
          level = DB.getGrade(value, item.key, info.gender, info.grade || grade)?.level || '未评级';
        }
        if (level === '优秀') stat.excellent += 1;
        else if (level === '良好' || level === '及格' || /正常|偏瘦/.test(level)) stat.pass += 1;
        else if (level === '不及格' || /肥胖|偏胖/.test(level)) stat.fail += 1;
      });
      stat.avg = stat.values.length
        ? Math.round((stat.values.reduce((sum, value) => sum + value, 0) / stat.values.length) * 10) / 10
        : 0;
      return stat;
    }).filter(stat => stat.total > 0);

    const weakItems = itemStats
      .map(stat => ({ ...stat, weakRate: stat.total ? (stat.fail + (stat.pass - stat.excellent)) / stat.total : 0 }))
      .filter(stat => stat.fail > 0 || stat.weakRate > 0)
      .sort((a, b) => b.weakRate - a.weakRate)
      .slice(0, 4);

    const studentCount = byStudent.size;
    return {
      studentCount,
      avgScore: scoreCount ? Math.round((scoreTotal / scoreCount) * 10) / 10 : 0,
      excellentRate: studentCount ? Math.round((levels.优秀 / studentCount) * 100) : 0,
      passRate: studentCount
        ? Math.round(((levels.优秀 + levels.良好 + levels.及格) / studentCount) * 100) : 0,
      levels,
      weakItems,
      itemStats,
    };
  },

  classText(grade, className) {
    const records = this.fitnessRecords().filter(record =>
      String(record?.grade || '') === String(grade || '')
      && String(record?.class || '') === String(className || ''));
    const summary = this.summarize(records, grade);
    const weak = summary.weakItems.length
      ? summary.weakItems.map(item => `${item.name}（弱项占比 ${Math.round(item.weakRate * 100)}%，平均 ${item.avg}）`).join('、')
      : '暂无明显弱项或数据不足';
    const text = `班级：${grade}${className}，共 ${summary.studentCount} 人；`
      + `年度总分平均 ${summary.avgScore} 分，优秀率 ${summary.excellentRate}%，及格率 ${summary.passRate}%；`
      + `等级分布：优秀 ${summary.levels.优秀} 人、良好 ${summary.levels.良好} 人、及格 ${summary.levels.及格} 人、不及格 ${summary.levels.不及格} 人；`
      + `薄弱项目：${weak}。`;
    return this.anonymize(text, this.students().map(student => student.name), '学生');
  },

  overviewText() {
    const classes = this.classes();
    const all = this.fitnessRecords();
    const summary = this.summarize(all, '');
    const weak = summary.weakItems.map(item => item.name).join('、') || '暂无明显弱项';
    return `所教班级 ${classes.length} 个，体测学生 ${this.students().length} 人；`
      + `整体年度总分平均 ${summary.avgScore} 分，优秀率 ${summary.excellentRate}%，及格率 ${summary.passRate}%；`
      + `常见弱项：${weak}。`;
  },

  studentText(studentId) {
    const student = this.students().find(item => item.id === studentId);
    if (!student) return '';
    const records = this.fitnessRecords().filter(record => String(record?.studentId || '') === String(studentId));
    const latest = new Map();
    records.forEach(record => {
      const key = record.testType;
      const current = latest.get(key);
      if (!current || String(record.testDate || '').localeCompare(String(current.testDate || '')) > 0) latest.set(key, record);
    });
    const height = Number(latest.get('height')?.value) || 0;
    const weight = Number(latest.get('weight')?.value) || 0;
    const bmi = Number(latest.get('BMI')?.value) || (height > 0 ? Math.round((weight / ((height / 100) ** 2)) * 10) / 10 : 0);
    const scores = [...latest.entries()]
      .filter(([key]) => !['height', 'weight'].includes(key))
      .map(([key, record]) => {
        const name = (typeof DB !== 'undefined' && DB.FITNESS_ITEMS)
          ? (DB.FITNESS_ITEMS.find(item => item.key === key)?.name || key) : key;
        const level = (typeof DB !== 'undefined' && typeof DB.getGrade === 'function')
          ? DB.getGrade(Number(record.value), key, student.gender, student.grade)?.level || '' : '';
        return `${name} ${record.value}${level ? `（${level}）` : ''}`;
      });
    const weak = scores.filter(text => /不及格|偏胖|肥胖|偏瘦/.test(text)).join('、') || '暂无不及格项目';
    const raw = `${student.name}（${student.grade}${student.class}，${student.gender || '性别未记录'}）：`
      + `身高 ${height} 厘米，体重 ${weight} 公斤，BMI ${bmi}；`
      + `各项成绩：${scores.join('、') || '暂无'}；需要关注：${weak}。`;
    return this.anonymize(raw, [student.name], '学生');
  },

  weakStudentsText(grade, className) {
    const byStudent = this.latestByStudent();
    const list = [];
    const names = [];
    byStudent.forEach(entry => {
      const info = entry.student;
      if (grade && String(info.grade || '') !== String(grade)) return;
      if (className && String(info.class || '') !== String(className)) return;
      const annual = (typeof DB !== 'undefined' && typeof DB.getAnnualFitnessSummary === 'function')
        ? DB.getAnnualFitnessSummary(entry.records, info.grade, info.gender) : null;
      const weakItems = [];
      entry.records.forEach(record => {
        if (typeof DB !== 'undefined' && typeof DB.getGrade === 'function') {
          const level = DB.getGrade(Number(record.value), record.testType, info.gender, info.grade)?.level || '';
          if (/不及格|偏胖|肥胖/.test(level)) weakItems.push(record.testType);
        }
      });
      if (annual?.level === '不及格' || annual?.level === '及格' || weakItems.length) {
        list.push(`${info.name}（${annual?.level || '未评级'}，${weakItems.length ? weakItems.join('、') : '总分偏低'}）`);
        names.push(info.name);
      }
    });
    if (!list.length) return '本班暂未筛出临界生或明显弱项学生。';
    return this.anonymize(`筛出临界生/弱项学生 ${list.length} 人：${list.join('；')}。`, names, '学生');
  },

  teamPlayerText(playerId) {
    const player = this.teamState().players.find(item => String(item.id) === String(playerId));
    if (!player) return '';
    const records = Array.isArray(player.records) ? player.records : [];
    const growth = records.slice(-6).map(record => `${record.date || ''} ${record.type || ''}：${record.content || ''}`).join('；');
    const raw = `队员${player.name}（${player.gradeClass || '年级班级未填'}，位置 ${player.position || '未定'}，`
      + `身高 ${player.height || 0} 厘米，体重 ${player.weight || 0} 公斤）；`
      + `成长记录：${growth || '暂无'}。`;
    return this.anonymize(raw, [player.name], '队员');
  },

  knowledgeText() {
    const fallback = '内置知识库要点：'
      + '①《义务教育体育与健康课程标准（2022年版）》以运动能力、健康行为、体育品德为核心素养，强调学练赛评一体化；'
      + '②小学体育安全常规：课前检查场地器材与着装、清除尖锐物、合理间隔距离、热身充分、分层练习、'
      + '运动中观察面色与呼吸、雨天防滑、结束放松；'
      + '③器材组织提示：排球每人 1 球或两人 1 球、标志桶分组站位、跳绳按弧度分区、'
      + '讲解示范不超过 1 分钟、练习密度与等待时间要匹配小学注意力特点。';
    const kb = this.read('pe_sports_kb_v1', null);
    if (!kb || (!Array.isArray(kb.cards) && !Array.isArray(kb.nodes))) return fallback;
    const query = String(document.getElementById('aiPrompt')?.value || this.state.currentPrompt || '').trim().toLowerCase();
    const keywords = query ? [query] : ['排球', '垫球', '跳绳', '立定跳远', '体测', '安全'];
    const match = text => keywords.some(word => String(text || '').toLowerCase().includes(word));
    const cards = (Array.isArray(kb.cards) ? kb.cards : [])
      .filter(card => match([card.title, card.body, card.type, ...(card.tags || [])].join(' ')))
      .slice(0, 8)
      .map(card => `【${card.type}】${card.title}：${String(card.body || '').slice(0, 220)}`);
    const nodes = (Array.isArray(kb.nodes) ? kb.nodes : [])
      .filter(node => match([node.title, node.goal, node.keyPoints, ...(node.aliases || [])].join(' ')))
      .slice(0, 8)
      .map(node => `【知识点】${node.title}：${String(node.goal || '').slice(0, 160)}`);
    if (!cards.length && !nodes.length) return fallback;
    return `体育知识库检索结果（仅草稿，请核对）：\n${[...nodes, ...cards].join('\n')}`;
  },

  /* ============================ 知识库树形选择器 ============================ */

  knowledgeData() {
    const kb = this.read('pe_sports_kb_v1', null);
    return {
      kb,
      nodes: Array.isArray(kb?.nodes) ? kb.nodes : [],
      cards: Array.isArray(kb?.cards) ? kb.cards : [],
    };
  },

  /** 请求前打印上下文来源，便于确认读取到的是 Store/云端数据而非本地副本 */
  contextSourceReport() {
    const kb = this.knowledgeData();
    const team = this.teamState();
    return {
      viaStore: typeof Store !== 'undefined' && typeof Store?.read === 'function',
      storeReady: typeof Store !== 'undefined' ? Boolean(Store.ready) : false,
      fitness: { records: this.fitnessRecords().length },
      team: { players: team.players.length },
      knowledge: { nodes: kb.nodes.length, cards: kb.cards.length, selected: this.selectedKnowledge.length },
      aiConfigLocalOnly: typeof LOCAL_ONLY_KEYS !== 'undefined' && LOCAL_ONLY_KEYS.includes('pe_ai_settings_v1'),
    };
  },

  knowledgeChildrenMap(nodes) {
    const map = new Map();
    (nodes || []).forEach(node => {
      const parent = node.parentId ? String(node.parentId) : '';
      if (!map.has(parent)) map.set(parent, []);
      map.get(parent).push(node);
    });
    return map;
  },

  knowledgeCardCounts(cards) {
    const map = new Map();
    (cards || []).forEach(card => {
      const id = String(card.nodeId || '');
      if (!id) return;
      map.set(id, (map.get(id) || 0) + 1);
    });
    return map;
  },

  knowledgeNodeMatches(node, query, cards) {
    if (!query) return true;
    const own = [node.title, node.goal, node.keyPoints, ...(node.tags || []), ...(node.aliases || [])]
      .join(' ').toLowerCase();
    if (own.includes(query)) return true;
    return (cards || []).some(card =>
      String(card.nodeId) === String(node.id)
      && [card.title, card.body, card.type, ...(card.tags || [])].join(' ').toLowerCase().includes(query));
  },

  knowledgeVisibleIds(nodes, cards, query) {
    if (!query) return null;
    const byId = new Map(nodes.map(node => [String(node.id), node]));
    const visible = new Set();
    nodes.forEach(node => {
      if (!this.knowledgeNodeMatches(node, query, cards)) return;
      let current = node;
      const guard = new Set();
      while (current && !guard.has(String(current.id))) {
        guard.add(String(current.id));
        visible.add(String(current.id));
        current = current.parentId ? byId.get(String(current.parentId)) : null;
      }
    });
    return visible;
  },

  toggleKnowledgeDropdown() {
    const dropdown = document.getElementById('aiKnowledgeDropdown');
    if (!dropdown) return;
    if (dropdown.style.display === 'block') { this.closeKnowledgeDropdown(); return; }
    this.closePickers();
    this.renderKnowledgeDropdown();
    dropdown.style.display = 'block';
    this.knowledgeMenuOpen = true;
  },

  closeKnowledgeDropdown() {
    const dropdown = document.getElementById('aiKnowledgeDropdown');
    if (dropdown) dropdown.style.display = 'none';
    this.knowledgeMenuOpen = false;
  },

  renderKnowledgeDropdown() {
    const dropdown = document.getElementById('aiKnowledgeDropdown');
    if (!dropdown) return;
    const { nodes, cards } = this.knowledgeData();
    if (!nodes.length && !cards.length) {
      dropdown.innerHTML = `
        <div class="ai-kb-empty">
          <div class="ai-kb-empty-icon">📚</div>
          <p>知识库还没有内容</p>
          <p>请先到【体育知识库】添加知识点或知识卡片，再回来挂载。</p>
          <a class="btn btn-secondary ai-kb-empty-link" href="knowledge-base.html?tab=system">去知识库</a>
        </div>`;
      return;
    }
    dropdown.innerHTML = `
      <div class="ai-kb-search">
        <span class="ai-kb-search-icon">🔍</span>
        <input id="aiKbSearch" type="text" placeholder="搜索知识点 / 知识卡片"
               value="${this.escapeHTML(this.knowledgeQuery)}"
               oninput="AIAssistant.onKnowledgeSearch(this.value)">
      </div>
      <div id="aiKbTree" class="ai-kb-tree"></div>
      <div id="aiKbFooter" class="ai-kb-footer"></div>`;
    this.renderKnowledgeTree();
    this.renderKnowledgeFooter();
  },

  renderKnowledgeTree() {
    const tree = document.getElementById('aiKbTree');
    if (!tree) return;
    const scrollTop = tree.scrollTop || 0;
    const { nodes, cards } = this.knowledgeData();
    if (!nodes.length && !cards.length) {
      tree.innerHTML = '<div class="ai-kb-empty-inline">知识库还没有内容，请先到【体育知识库】添加。</div>';
      return;
    }
    const query = String(this.knowledgeQuery || '').trim().toLowerCase();
    const byId = new Map(nodes.map(node => [String(node.id), node]));
    const childrenMap = this.knowledgeChildrenMap(nodes);
    const cardCounts = this.knowledgeCardCounts(cards);
    const visibleIds = this.knowledgeVisibleIds(nodes, cards, query);
    const roots = nodes.filter(node =>
      (!node.parentId || !byId.has(String(node.parentId)))
      && (!visibleIds || visibleIds.has(String(node.id))));
    tree.innerHTML = roots.length
      ? roots.map(node => this.renderKnowledgeNode(node, childrenMap, cardCounts, visibleIds, query, 0)).join('')
      : '<div class="ai-kb-empty-inline">没有匹配的知识点或卡片，换个关键词试试。</div>';
    tree.scrollTop = scrollTop;
  },

  renderKnowledgeNode(node, childrenMap, cardCounts, visibleIds, query, depth) {
    const id = String(node.id);
    const children = (childrenMap.get(id) || [])
      .filter(child => !visibleIds || visibleIds.has(String(child.id)));
    const hasChildren = children.length > 0;
    const expanded = Boolean(query) || Boolean(this.knowledgeExpanded[id]);
    const selected = this.selectedKnowledge.some(item => String(item) === id);
    const count = cardCounts.get(id) || 0;
    const caret = hasChildren
      ? `<button type="button" class="ai-kb-caret" aria-label="展开收起"
               onclick="AIAssistant.toggleKnowledgeExpand('${this.escapeHTML(id)}', event)">${expanded ? '▾' : '▸'}</button>`
      : '<span class="ai-kb-caret-placeholder"></span>';
    const childHTML = hasChildren && expanded
      ? children.map(child => this.renderKnowledgeNode(child, childrenMap, cardCounts, visibleIds, query, depth + 1)).join('')
      : '';
    return `<div class="ai-kb-node">
      <div class="ai-kb-row${selected ? ' selected' : ''}" data-node-id="${this.escapeHTML(id)}"
           style="padding-left:${8 + depth * 16}px"
           onclick="AIAssistant.toggleKnowledgeNode('${this.escapeHTML(id)}', event)"
           title="${this.escapeHTML(node.title)}">
        ${caret}
        <span class="ai-kb-check${selected ? ' checked' : ''}" aria-hidden="true">✓</span>
        <span class="ai-kb-title">${this.escapeHTML(node.title)}</span>
        <span class="ai-kb-count">${count ? `${count} 卡` : (hasChildren ? `${children.length} 项` : '')}</span>
      </div>
      ${childHTML}
    </div>`;
  },

  toggleKnowledgeExpand(id, event) {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    this.knowledgeExpanded[id] = !this.knowledgeExpanded[id];
    this.renderKnowledgeTree();
  },

  toggleKnowledgeNode(id, event) {
    if (event) event.stopPropagation();
    const index = this.selectedKnowledge.findIndex(item => String(item) === String(id));
    if (index >= 0) this.selectedKnowledge.splice(index, 1);
    else this.selectedKnowledge.push(String(id));
    this.refreshKnowledgeUI();
  },

  removeKnowledgeNode(id, event) {
    if (event) event.stopPropagation();
    this.selectedKnowledge = this.selectedKnowledge.filter(item => String(item) !== String(id));
    this.refreshKnowledgeUI();
  },

  clearKnowledgeSelection(event) {
    if (event) event.stopPropagation();
    this.selectedKnowledge = [];
    this.refreshKnowledgeUI();
  },

  onKnowledgeSearch(value) {
    this.knowledgeQuery = String(value || '');
    this.renderKnowledgeTree();
  },

  refreshKnowledgeUI() {
    this.renderKnowledgeTree();
    this.renderKnowledgeFooter();
    this.renderKnowledgeTags();
    this.updateKnowledgeCapsule();
  },

  renderKnowledgeFooter() {
    const footer = document.getElementById('aiKbFooter');
    if (!footer) return;
    footer.innerHTML = `
      <span class="ai-kb-footer-count">已选 ${this.selectedKnowledge.length} 个知识点</span>
      <span class="ai-kb-footer-actions">
        <button type="button" class="ai-kb-text-btn" onclick="AIAssistant.clearKnowledgeSelection(event)">清空</button>
        <button type="button" class="ai-kb-primary-btn" onclick="AIAssistant.closeKnowledgeDropdown()">完成</button>
      </span>`;
  },

  renderKnowledgeTags() {
    const node = document.getElementById('aiKnowledgeTags');
    if (!node) return;
    const { nodes } = this.knowledgeData();
    const byId = new Map(nodes.map(item => [String(item.id), item]));
    node.innerHTML = this.selectedKnowledge
      .map(id => byId.get(String(id)))
      .filter(Boolean)
      .map(item => `
        <span class="ai-kb-tag" title="${this.escapeHTML(item.title)}">
          <span>📚 ${this.escapeHTML(item.title)}</span>
          <button type="button" class="ai-kb-tag-remove" title="移除"
                  onclick="AIAssistant.removeKnowledgeNode('${this.escapeHTML(String(item.id))}', event)">×</button>
        </span>`).join('');
  },

  updateKnowledgeCapsule() {
    const capsule = document.querySelector('.ai-kb-capsule');
    if (!capsule) return;
    const count = this.selectedKnowledge.length;
    capsule.classList.toggle('active', count > 0);
    const badge = capsule.querySelector('.ai-kb-capsule-count');
    if (badge) badge.textContent = count ? String(count) : '';
  },

  /** 选中节点自动包含其所有子孙节点，并把关联卡片正文一并拼入上下文 */
  buildKnowledgeContextText() {
    if (!this.selectedKnowledge.length) return '';
    const { nodes, cards } = this.knowledgeData();
    const selected = new Set(this.selectedKnowledge.map(id => String(id)));
    const included = new Set(selected);
    let changed = true;
    while (changed) {
      changed = false;
      nodes.forEach(node => {
        if (node.parentId && included.has(String(node.parentId)) && !included.has(String(node.id))) {
          included.add(String(node.id));
          changed = true;
        }
      });
    }
    const lines = [];
    const MAX = 12000;
    let total = 0;
    const push = text => {
      if (total >= MAX) return;
      const line = String(text || '').trim();
      if (!line) return;
      const clipped = line.length > 900 ? `${line.slice(0, 900)}…` : line;
      lines.push(clipped);
      total += clipped.length;
    };
    nodes.filter(node => included.has(String(node.id))).forEach(node => {
      const parts = [];
      if (node.goal) parts.push(`目标：${String(node.goal).slice(0, 300)}`);
      if (node.keyPoints) parts.push(`要点：${String(node.keyPoints).slice(0, 500)}`);
      push(`【知识点】${node.title}${parts.length ? `：${parts.join('；')}` : ''}`);
    });
    cards.filter(card => included.has(String(card.nodeId))).forEach(card => {
      push(`【${card.type}】${card.title}：${card.body || ''}`);
    });
    if (!lines.length) return '';
    return `体育知识库（已挂载 ${selected.size} 个知识点，内容为草稿，请核对）：\n${lines.join('\n')}`;
  },

  /* ============================ 上下文胶囊 ============================ */

  CONTEXTS: [
    { id: 'overview', icon: '🏫', label: '所教班级概况' },
    { id: 'class', icon: '📊', label: '班级体测数据' },
    { id: 'student', icon: '🧒', label: '某位学生' },
    { id: 'player', icon: '🏐', label: '校队队员' },
    { id: 'knowledge', icon: '📚', label: '知识库' },
  ],

  addContext(id, text, label, names = [], prefix = '学生') {
    const index = this.state.context.findIndex(item => item.id === id);
    const entry = { id, label: label || id, text: String(text || ''), names, prefix };
    if (index >= 0) this.state.context[index] = entry;
    else this.state.context.push(entry);
    this.renderContext();
  },

  removeContext(id) {
    this.state.context = this.state.context.filter(item => item.id !== id);
    this.renderContext();
  },

  hasContext(id) { return this.state.context.some(item => item.id === id); },

  async toggleContext(id, event) {
    if (id === 'knowledge') {
      if (event) event.stopPropagation();
      this.toggleKnowledgeDropdown();
      return;
    }
    if (this.hasContext(id)) { this.removeContext(id); return; }
    if (id === 'overview') {
      const records = this.fitnessRecords();
      if (!records.length) { showToast('学情暂未加载，可不挂载或稍后重试。', 'error'); return; }
      this.addContext('overview', this.overviewText(), '所教班级概况');
      return;
    }
    if (id === 'class') { this.openClassContextModal(); return; }
    if (id === 'student') { this.openStudentContextModal(); return; }
    if (id === 'player') { this.openPlayerContextModal(); return; }
  },

  renderPicker(inputId, items, placeholder = '请选择') {
    const list = items || [];
    if (!list.length) return `<div class="ai-picker-empty">暂无可选数据</div>`;
    const first = list[0];
    return `<div class="ai-picker" data-picker="${inputId}">
      <input type="hidden" id="${inputId}" value="${this.escapeHTML(first.value)}">
      <button type="button" class="ai-picker-trigger" onclick="AIAssistant.togglePicker('${inputId}', event)">
        <span class="ai-picker-value">${this.escapeHTML(first.label || placeholder)}</span>
        <span class="ai-picker-caret">⌄</span>
      </button>
      <div class="ai-picker-menu" id="${inputId}Menu">
        ${list.map(item => `
          <button type="button" class="ai-picker-option${item === first ? ' active' : ''}"
                  data-value="${this.escapeHTML(item.value)}" data-label="${this.escapeHTML(item.label)}"
                  onclick="AIAssistant.selectPicker('${inputId}', this)">
            <span>${this.escapeHTML(item.label)}</span><span class="ai-picker-check">✓</span>
          </button>`).join('')}
      </div>
    </div>`;
  },

  togglePicker(inputId, event) {
    if (event) event.stopPropagation();
    const current = document.querySelector(`.ai-picker[data-picker="${inputId}"]`);
    const wasOpen = current?.classList.contains('open');
    this.closePickers();
    if (current && !wasOpen) current.classList.add('open');
  },

  selectPicker(inputId, node) {
    if (!node) return;
    const picker = node.closest('.ai-picker');
    if (!picker) return;
    const input = document.getElementById(inputId);
    if (input) input.value = node.dataset.value || '';
    const valueNode = picker.querySelector('.ai-picker-value');
    if (valueNode) valueNode.textContent = node.dataset.label || '';
    picker.querySelectorAll('.ai-picker-option').forEach(item => item.classList.toggle('active', item === node));
    this.closePickers();
  },

  closePickers() {
    document.querySelectorAll('.ai-picker.open').forEach(picker => picker.classList.remove('open'));
  },

  openClassContextModal() {
    const classes = this.classes();
    if (!classes.length) { showToast('学情暂未加载，可不挂载或稍后重试。', 'error'); return; }
    const items = classes.map(item => ({
      value: `${item.grade}|${item.class}`, label: `${item.grade}${item.class}`,
    }));
    showModal('挂载班级体测数据', `
      <div class="ai-form-grid">
        <div class="full"><label>选择班级</label>${this.renderPicker('aiCtxClass', items, '请选择班级')}</div>
      </div>`, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="AIAssistant.confirmClassContext()">挂载</button>`, 'ai-modal');
  },

  confirmClassContext() {
    const value = document.getElementById('aiCtxClass')?.value || '';
    const [grade, className] = value.split('|');
    this.addContext('class', this.classText(grade, className), `${grade}${className}体测数据`);
    closeModal(document.querySelector('.modal-overlay .modal-close'));
  },

  openStudentContextModal() {
    const students = this.students();
    if (!students.length) { showToast('学情暂未加载，可不挂载或稍后重试。', 'error'); return; }
    const items = students.map(student => ({
      value: student.id, label: `${student.grade}${student.class} ${student.name}`,
    }));
    showModal('挂载某位学生', `
      <div class="ai-form-grid">
        <div class="full"><label>选择学生</label>${this.renderPicker('aiCtxStudent', items, '请选择学生')}</div>
      </div>`, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="AIAssistant.confirmStudentContext()">挂载</button>`, 'ai-modal');
  },

  confirmStudentContext() {
    const id = document.getElementById('aiCtxStudent')?.value || '';
    const student = this.students().find(item => item.id === id);
    if (!student) return;
    this.addContext('student', this.studentText(id), `学生 ${student.name}`, [student.name], '学生');
    closeModal(document.querySelector('.modal-overlay .modal-close'));
  },

  openPlayerContextModal() {
    const players = this.teamState().players;
    if (!players.length) { showToast('校队队员档案暂未加载，可不挂载或稍后重试。', 'error'); return; }
    const items = players.map(player => ({
      value: player.id, label: player.name || '未命名队员',
    }));
    showModal('挂载校队队员', `
      <div class="ai-form-grid">
        <div class="full"><label>选择队员</label>${this.renderPicker('aiCtxPlayer', items, '请选择队员')}</div>
      </div>`, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="AIAssistant.confirmPlayerContext()">挂载</button>`, 'ai-modal');
  },

  confirmPlayerContext() {
    const id = document.getElementById('aiCtxPlayer')?.value || '';
    const player = this.teamState().players.find(item => String(item.id) === String(id));
    if (!player) return;
    this.addContext('player', this.teamPlayerText(id), `队员 ${player.name}`, [player.name], '队员');
    closeModal(document.querySelector('.modal-overlay .modal-close'));
  },

  getContextText() {
    const blocks = [];
    if (this.state.context.length) {
      const hide = this.hideNamesEnabled();
      this.state.context.forEach(item => {
        const names = item.names || [];
        const prefix = item.prefix || '学生';
        const text = hide ? this.anonymize(item.text, names, prefix) : item.text;
        const label = hide ? this.anonymize(item.label, names, prefix) : item.label;
        blocks.push(`【${label}】\n${text}`);
      });
    }
    const knowledge = this.buildKnowledgeContextText();
    if (knowledge) blocks.push(knowledge);
    return blocks.join('\n\n');
  },

  /* ============================ 场景表单 ============================ */

  classOptions(includeNone = false) {
    const options = this.classes().map(item => ({
      value: `${item.grade}|${item.class}`, label: `${item.grade}${item.class}`,
    }));
    return includeNone ? [{ value: '', label: '不指定 / 通用' }, ...options] : options;
  },

  studentOptions() {
    return this.students().map(student => ({
      value: student.id, label: `${student.grade}${student.class} ${student.name}`,
    }));
  },

  playerOptions() {
    return this.teamState().players.map(player => ({ value: player.id, label: player.name || '未命名队员' }));
  },

  SCENES: [
    {
      id: 'lesson', icon: '📝', title: '备课教案', desc: '按课题、年级班级、课时类型生成一节完整体育课教案',
      fields: [
        { key: 'topic', label: '课题', type: 'text', placeholder: '如：三年级立定跳远', full: true },
        { key: 'class', label: '年级班级', type: 'select', options: 'classes', full: true },
        { key: 'lessonType', label: '课时类型', type: 'select', options: ['1课时', '复习课', '公开课', '微课'] },
        { key: 'reference', label: '参考哪个班学情', type: 'select', options: 'classesNone' },
        { key: 'weak', label: '带上该班体测弱项', type: 'checkbox', value: true },
        { key: 'extra', label: '其他要求', type: 'textarea', full: true, placeholder: '如：5分钟游戏情境导入，练习密度高一些' },
      ],
    },
    {
      id: 'unit', icon: '🧩', title: '大单元构思', desc: '按教材与水平段设计小学体育大单元结构与课时安排',
      fields: [
        { key: 'material', label: '教材', type: 'text', placeholder: '如：跳跃与游戏', full: true },
        { key: 'level', label: '水平', type: 'select', options: ['水平一（1-2年级）', '水平二（3-4年级）', '水平三（5-6年级）'] },
        { key: 'theme', label: '单元主题', type: 'text', full: true },
        { key: 'lessons', label: '课时数', type: 'number', value: 8 },
      ],
    },
    {
      id: 'classReport', icon: '📊', title: '班级体测分析报告', desc: '结合真实体测数据生成达标、优秀率、弱项与改进建议',
      fields: [
        { key: 'class', label: '选择班级', type: 'select', options: 'classes', full: true },
        { key: 'focus', label: '分析重点', type: 'select', options: ['整体达标', '优秀率', '弱项项目', '改进建议'] },
      ],
    },
    {
      id: 'prescription', icon: '💪', title: '个人运动处方', desc: '结合 BMI 与不及格项目，生成针对性练习与家庭作业',
      fields: [
        { key: 'student', label: '选择学生', type: 'select', options: 'students', full: true },
        { key: 'focus', label: '关注点', type: 'select', options: ['BMI 偏高', '耐力', '力量', '柔韧', '综合'] },
      ],
    },
    {
      id: 'weakTutoring', icon: '🎯', title: '临界生 / 弱项辅导计划', desc: '自动筛选不及格或弱项学生，安排分层辅导',
      fields: [
        { key: 'class', label: '选择班级', type: 'select', options: 'classes', full: true },
        { key: 'filter', label: '筛选标准', type: 'select', options: ['不及格', '及格边缘', '弱项学生'] },
        { key: 'period', label: '辅导周期', type: 'select', options: ['2周', '4周', '8周'] },
      ],
    },
    {
      id: 'homeTalk', icon: '🏠', title: '家校沟通话术', desc: '体测反馈、肥胖、运动习惯、免体等场景的沟通话术',
      fields: [
        { key: 'scene', label: '沟通场景', type: 'select', options: ['体测反馈', '肥胖', '运动习惯', '免体'] },
        { key: 'student', label: '学生', type: 'select', options: 'students', full: true },
        { key: 'tone', label: '语气', type: 'select', options: ['温和', '专业', '鼓励'] },
      ],
    },
    {
      id: 'comments', icon: '📄', title: '体育期末评语（批量）', desc: '结合体测与课堂表现生成期末评语',
      fields: [
        { key: 'scope', label: '范围', type: 'select', options: ['班级', '学生'] },
        { key: 'class', label: '班级', type: 'select', options: 'classes', full: true },
        { key: 'student', label: '学生', type: 'select', options: 'students', full: true },
        { key: 'length', label: '字数', type: 'select', options: ['50字', '80字', '120字'] },
        { key: 'tone', label: '语气', type: 'select', options: ['鼓励', '客观', '温暖'] },
      ],
    },
    {
      id: 'teamPlan', icon: '🏐', title: '校队训练计划', desc: '生成排球校队周计划或课时计划，可一键保存到校队训练模块',
      fields: [
        { key: 'planType', label: '类型', type: 'select', options: ['周计划', '课时计划'] },
        { key: 'period', label: '周期 / 日期', type: 'text', placeholder: '如：第3周 / 2026-12-20' },
        { key: 'focus', label: '训练重点', type: 'select', options: ['传球', '垫球', '发球', '扣球', '比赛阅读'] },
        { key: 'equipment', label: '器材', type: 'select', options: ['排球', '标志桶', '跳绳', '无器材'] },
        { key: 'minutes', label: '总时长（分钟）', type: 'number', value: 90 },
      ],
    },
    {
      id: 'teamPlayer', icon: '🥅', title: '校队队员个人训练建议', desc: '结合位置、薄弱项与成长记录生成针对性计划',
      fields: [
        { key: 'player', label: '选择队员', type: 'select', options: 'players', full: true },
        { key: 'position', label: '位置', type: 'select', options: ['自由人', '二传', '主攻', '副攻', '未定'] },
        { key: 'focus', label: '重点', type: 'select', options: ['发球', '垫球', '传球', '移动', '体能'] },
      ],
    },
    {
      id: 'reflection', icon: '🎤', title: '公开课说课稿 / 教学反思', desc: '围绕课题与课堂情况生成说课稿或反思',
      fields: [
        { key: 'topic', label: '课题', type: 'text', full: true },
        { key: 'kind', label: '类型', type: 'select', options: ['说课稿', '教学反思'] },
        { key: 'situation', label: '本节课情况 / 亮点不足', type: 'textarea', full: true },
      ],
    },
    {
      id: 'game', icon: '🎲', title: '体育游戏 / 大课间创编', desc: '按年级、场地、器材创编规则、组织方法与安全提示',
      fields: [
        { key: 'grade', label: '年级', type: 'select', options: ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'] },
        { key: 'venue', label: '场地', type: 'select', options: ['操场', '体育馆', '教室'] },
        { key: 'equipment', label: '器材', type: 'select', options: ['标志桶', '跳绳', '排球', '无器材'] },
        { key: 'goal', label: '目标', type: 'text', full: true, placeholder: '如：发展下肢力量与反应速度' },
      ],
    },
    {
      id: 'sportsMeet', icon: '🏟️', title: '运动会 / 趣味赛方案与安全预案', desc: '项目、人数、场地、时间一起考虑，含安全预案',
      fields: [
        { key: 'events', label: '项目', type: 'text', full: true, placeholder: '如：迎面接力、袋鼠跳、拔河' },
        { key: 'people', label: '参与人数', type: 'number', value: 60 },
        { key: 'venue', label: '场地', type: 'text' },
        { key: 'time', label: '时间', type: 'text', placeholder: '如：半天 / 90分钟' },
      ],
    },
    {
      id: 'research', icon: '📚', title: '教研总结 / 论文框架', desc: '围绕学期重点工作生成教研总结或论文框架',
      fields: [
        { key: 'topic', label: '主题', type: 'text', full: true },
        { key: 'focus', label: '学期重点工作', type: 'textarea', full: true },
        { key: 'output', label: '成果形式', type: 'select', options: ['教研总结', '论文框架', '教研汇报'] },
      ],
    },
  ],

  fieldOptions(field) {
    const source = typeof field.options === 'function' ? field.options() : field.options;
    if (source === 'classes') return this.classOptions(false);
    if (source === 'classesNone') return this.classOptions(true);
    if (source === 'students') return this.studentOptions();
    if (source === 'players') return this.playerOptions();
    return (source || []).map(value => (typeof value === 'string' ? { value, label: value } : value));
  },

  renderField(scene, field) {
    const id = `ai_${scene.id}_${field.key}`;
    const fullClass = field.full ? ' full' : '';
    const label = `<label for="${id}">${this.escapeHTML(field.label)}</label>`;
    if (field.type === 'checkbox') {
      return `<div class="${fullClass} ai-field ai-field-check">
        <label class="ai-check-pill" for="${id}">
          <input type="checkbox" id="${id}" ${field.value ? 'checked' : ''}>
          <span class="ai-check-box">✓</span><span>${this.escapeHTML(field.label)}</span>
        </label>
      </div>`;
    }
    let control = '';
    if (field.type === 'select') {
      const options = this.fieldOptions(field);
      if (this.PILL_FIELDS[`${scene.id}_${field.key}`] && options.length) {
        const first = options[0];
        control = `<div class="ai-pill-group" role="group">
          <input type="hidden" id="${id}" value="${this.escapeHTML(first.value)}">
          ${options.map((option, index) => `
            <button type="button" class="ai-pill-option${index === 0 ? ' active' : ''}"
                    data-value="${this.escapeHTML(option.value)}"
                    onclick="AIAssistant.setScenePill('${scene.id}', '${field.key}', this)">${this.escapeHTML(option.label)}</button>`).join('')}
        </div>`;
      } else {
        const optionHTML = options.map(option =>
          `<option value="${this.escapeHTML(option.value)}">${this.escapeHTML(option.label)}</option>`).join('');
        control = `<div class="ai-select-wrap"><select id="${id}" onchange="AIAssistant.updateScenePreview('${scene.id}')">${optionHTML}</select><span class="ai-select-caret">⌄</span></div>`;
      }
    } else if (field.type === 'textarea') {
      control = `<textarea id="${id}" placeholder="${this.escapeHTML(field.placeholder || '')}" oninput="AIAssistant.updateScenePreview('${scene.id}')"></textarea>`;
    } else {
      control = `<input id="${id}" type="${field.type === 'number' ? 'number' : 'text'}" value="${this.escapeHTML(field.value ?? '')}" placeholder="${this.escapeHTML(field.placeholder || '')}" oninput="AIAssistant.updateScenePreview('${scene.id}')">`;
    }
    return `<div class="${fullClass} ai-field">${label}${control}</div>`;
  },

  setScenePill(sceneId, fieldKey, node) {
    if (!node) return;
    const input = document.getElementById(`ai_${sceneId}_${fieldKey}`);
    if (input) input.value = node.dataset.value || '';
    const group = node.closest('.ai-pill-group');
    if (group) group.querySelectorAll('.ai-pill-option').forEach(item => item.classList.toggle('active', item === node));
    this.updateScenePreview(sceneId);
  },

  openScene(sceneId) {
    const scene = this.SCENES.find(item => item.id === sceneId);
    if (!scene) return;
    const titleHTML = `<span class="ai-modal-title"><span class="ai-modal-icon">${scene.icon}</span>${this.escapeHTML(scene.title)}</span>`;
    const body = `
      <div class="ai-form-grid">${scene.fields.map(field => this.renderField(scene, field)).join('')}</div>
      <details class="ai-prompt-details">
        <summary>查看脱敏后的提示词</summary>
        <div class="ai-prompt-preview" id="aiPromptPreview">点击下方“复制提示词”或“开始生成”前，可先查看脱敏后的提示词。</div>
      </details>
      <p class="ai-form-hint">提示词会带入已挂载的上下文；勾选“隐去学生姓名”时发送前会替换为 学生01 / 队员01。</p>`;
    const footer = `
      <button class="btn btn-secondary" onclick="AIAssistant.copyScenePrompt('${scene.id}')">复制提示词</button>
      <button class="btn btn-primary" onclick="AIAssistant.generateScene('${scene.id}', this)">开始生成 ↗</button>`;
    showModal(titleHTML, body, footer, 'ai-modal');
    this.updateScenePreview(scene.id);
  },

  sceneValues(sceneId) {
    const scene = this.SCENES.find(item => item.id === sceneId);
    const values = {};
    (scene?.fields || []).forEach(field => {
      const node = document.getElementById(`ai_${sceneId}_${field.key}`);
      if (!node) return;
      values[field.key] = field.type === 'checkbox' ? Boolean(node.checked) : String(node.value || '').trim();
    });
    return values;
  },

  updateScenePreview(sceneId) {
    const preview = document.getElementById('aiPromptPreview');
    if (!preview) return;
    try {
      preview.textContent = this.buildScenePrompt(sceneId, this.sceneValues(sceneId));
    } catch (error) {
      preview.textContent = `提示词预览失败：${error.message}`;
    }
  },

  commonRules() {
    return [
      '【角色与课标】你是经验丰富的小学体育教师/教研员，依据2022版体育新课标，围绕运动能力、健康行为、体育品德设计内容。',
      '【输出要求】必须写清动作名称、组数/次数/时长、组织队形与路线、场地器材、易犯错误与纠正方法、分层要求、安全提示；',
      '引用我给出的真实人数、体测数据、薄弱项目或队员档案，禁止“多练习、注意安全、培养兴趣”这类空话。',
      '【结构】分标题、分条目写完整；涉及课时/周计划时逐课时或逐日写清，内容较长也不要中途截断。',
    ].join('\n');
  },

  buildScenePrompt(sceneId, values) {
    const scene = this.SCENES.find(item => item.id === sceneId);
    if (!scene) return '';
    const context = this.getContextText();
    const blocks = [`【任务】${scene.title}`, this.commonRules()];
    if (context) blocks.push(`【我的数据上下文】\n${context}`);
    const selectedClass = values.class ? String(values.class).split('|') : [];
    const selectedGrade = selectedClass[0] || '';
    const selectedClassName = selectedClass[1] || '';
    const classInfo = values.class ? `${selectedGrade}${selectedClassName}` : '';
    const student = values.student ? this.students().find(item => item.id === values.student) : null;
    const player = values.player
      ? this.teamState().players.find(item => String(item.id) === String(values.player)) : null;
    const studentInfo = student ? `${student.grade}${student.class} ${student.name}` : '';
    const playerInfo = player ? `${player.name}（${player.position || '位置未定'}）` : '';
    /* 场景表单选了班级 / 学生 / 队员时自动汇总真实数据，不依赖用户手动挂上下文胶囊 */
    const selectedClassData = values.class ? this.classText(selectedGrade, selectedClassName) : '';
    const selectedStudentData = student ? this.studentText(student.id) : '';
    const selectedPlayerData = player ? this.teamPlayerText(player.id) : '';
    const selectedWeakData = values.class ? this.weakStudentsText(selectedGrade, selectedClassName) : '';

    let detail = '';
    switch (sceneId) {
      case 'lesson':
        detail = `课题：${values.topic || '未填写'}；年级班级：${classInfo || '未指定'}；课时类型：${values.lessonType || '1课时'}；`
          + `${values.weak ? '请重点结合该班体测弱项设计练习。' : ''}${values.extra ? `其他要求：${values.extra}` : ''}`
          + (values.weak && selectedClassData ? `\n真实学情：${selectedClassData}` : '');
        break;
      case 'unit':
        detail = `教材：${values.material || '未填写'}；学段：${values.level || '未指定'}；单元主题：${values.theme || '未填写'}；共 ${values.lessons || 8} 课时。请给出单元目标、课时递进、赛评安排、评价量规。`;
        break;
      case 'classReport':
        detail = `分析对象：${classInfo || '未指定班级'}；重点：${values.focus || '整体达标'}。请直接引用班级人数、年度总分平均分、优秀率、及格率和薄弱项目，给出可执行的改进建议。`
          + (selectedClassData ? `\n真实体测汇总：${selectedClassData}` : '');
        break;
      case 'prescription':
        detail = `对象：${studentInfo || '未指定学生'}；关注点：${values.focus || '综合'}。请结合 BMI、各项成绩与不及格项目，给出校内练习和家庭作业。`
          + (selectedStudentData ? `\n真实体测档案：${selectedStudentData}` : '');
        break;
      case 'weakTutoring':
        detail = `对象班级：${classInfo || '未指定'}；筛选：${values.filter || '弱项学生'}；周期：${values.period || '4周'}。请给出名单式分层安排与每周目标。`
          + (selectedWeakData ? `\n${selectedWeakData}` : '');
        break;
      case 'homeTalk':
        detail = `场景：${values.scene || '体测反馈'}；学生：${studentInfo || '未指定'}；语气：${values.tone || '温和'}。请给可直接发送给家长的话术，客观引用体测数据并保护自尊。`
          + (selectedStudentData ? `\n真实体测档案：${selectedStudentData}` : '');
        break;
      case 'comments':
        detail = `范围：${values.scope || '班级'}${values.scope === '学生' ? `（${studentInfo || '未指定学生'}）` : `（${classInfo || '未指定班级'}）`}；字数：${values.length || '80字'}；语气：${values.tone || '鼓励'}。请逐人生成评语，结合体测与课堂表现。`
          + (values.scope === '学生' ? selectedStudentData : selectedClassData ? `\n班级汇总：${selectedClassData}` : '');
        break;
      case 'teamPlan':
        detail = `生成${values.planType || '课时计划'}，周期：${values.period || '未填写'}，训练重点：${values.focus || '垫球'}，器材：${values.equipment || '排球'}，总时长：${values.minutes || 90} 分钟。`
          + '必须包含热身、专项技术动作（逐条写组数/次数）、组织形式与队形、纠错方法、分层安排、素质练习、放松与安全提示。';
        break;
      case 'teamPlayer':
        detail = `队员：${playerInfo || '未指定'}；位置：${values.position || '未定'}；训练重点：${values.focus || '垫球'}。请结合成长记录给出个人训练建议。`
          + (selectedPlayerData ? `\n队员档案：${selectedPlayerData}` : '');
        break;
      case 'reflection':
        detail = `课题：${values.topic || '未填写'}；类型：${values.kind || '说课稿'}；本节课情况：${values.situation || '未填写'}。请体现学练赛评一体化。`;
        break;
      case 'game':
        detail = `年级：${values.grade || '未指定'}；场地：${values.venue || '操场'}；器材：${values.equipment || '无器材'}；目标：${values.goal || '未填写'}。请写清游戏规则、组织方法、分组、安全提示与简易评价。`;
        break;
      case 'sportsMeet':
        detail = `项目：${values.events || '未填写'}；人数：${values.people || 0}；场地：${values.venue || '未填写'}；时间：${values.time || '未填写'}。请给出流程、人员分工与安全预案。`;
        break;
      case 'research':
        detail = `主题：${values.topic || '未填写'}；学期重点工作：${values.focus || '未填写'}；成果形式：${values.output || '教研总结'}。请给出结构、要点与可量化成效。`;
        break;
      default:
        detail = typeof document !== 'undefined' ? (document.getElementById('aiPrompt')?.value || '') : '';
    }
    /* 表单里选中的学生 / 队员姓名同样要脱敏，不能只脱敏上下文胶囊 */
    if (this.hideNamesEnabled()) {
      if (student?.name) detail = this.anonymize(detail, [student.name], '学生');
      if (player?.name) detail = this.anonymize(detail, [player.name], '队员');
    }
    blocks.push(`【具体要求】\n${detail}`);
    return blocks.join('\n\n');
  },

  async copyScenePrompt(sceneId) {
    const prompt = this.buildScenePrompt(sceneId, this.sceneValues(sceneId));
    await this.copyText(prompt);
    if (typeof showToast === 'function') showToast('已复制脱敏后的提示词。');
  },

  generateScene(sceneId, button) {
    closeModal(button);
    const prompt = this.buildScenePrompt(sceneId, this.sceneValues(sceneId));
    document.getElementById('aiPrompt').value = prompt;
    this.startGeneration(prompt, sceneId);
  },

  /* ============================ 流式生成 ============================ */

  async startGeneration(prompt, sceneId = '') {
    const input = document.getElementById('aiPrompt');
    const promptText = String(prompt || input?.value || '').trim();
    if (!promptText) { showToast('请先输入问题或选择一个场景。', 'error'); return; }
    if (typeof AIConfig === 'undefined' || !AIConfig.isConfigured()) {
      this.renderNotice();
      showToast('尚未配置 AI，请前往【设置 → AI 设置】填写 Key 与模型。', 'error');
      return;
    }
    if (this.state.running) { showToast('正在生成中，可先点击停止。', 'error'); return; }

    this.state.currentPrompt = promptText;
    this.state.lastScene = sceneId;
    this.state.resultText = '';
    this.state.truncated = false;
    this.state.running = true;
    this.abortController = new AbortController();
    this.renderResult();
    console.info('[AI助手] 上下文来源（体测/校队/知识库均经 Store 读取）',
      this.contextSourceReport(), '→ POST /api/ai');

    try {
      const requestBody = AIConfig.buildRequestBody('assistant', { prompt: promptText });
      const model = String(requestBody.aiConfig?.model || '');
      if (this.deepThinkEnabled() && /glm|reasoner|thinking|o[134]/i.test(model)) {
        requestBody.aiConfig = { ...requestBody.aiConfig, reasoningEffort: 'high' };
      }
      const headers = {
        'Content-Type': 'application/json',
        ...(typeof Auth !== 'undefined' && Auth.getPassword() ? { 'X-Admin-Password': Auth.getPassword() } : {}),
      };
      const response = await fetch('/api/ai', {
        method: 'POST', headers,
        body: JSON.stringify(requestBody),
        signal: this.abortController.signal,
      });
      if (!response.ok) {
        let message = `HTTP ${response.status}`;
        try { message = (await response.json())?.error || message; } catch (error) { /* 忽略 */ }
        throw new Error(message);
      }
      await this.readSSE(response, chunk => {
        this.state.resultText += chunk;
        this.scheduleRender();
      });
      if (!this.state.resultText.trim()) throw new Error('AI 返回内容为空，请重试。');
      if (this.hideNamesEnabled()) this.state.resultText = this.restore(this.state.resultText);
      this.saveSession();
    } catch (error) {
      if (error?.name === 'AbortError') {
        if (this.state.resultText) this.state.resultText += '\n\n（已手动停止，以上为已收到的内容）';
        else this.state.resultText = '生成已停止，没有收到内容。';
      } else {
        this.state.resultText = `生成失败：${error?.message || error}`;
      }
    } finally {
      this.state.running = false;
      this.abortController = null;
      this.renderResult();
    }
  },

  async readSSE(response, onDelta) {
    const append = text => { if (typeof text === 'string' && text) onDelta(text); };
    if (!response.body || typeof response.body.getReader !== 'function') {
      append(await response.text());
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index = buffer.indexOf('\n\n');
      while (index !== -1) {
        const frame = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        let eventName = 'message';
        frame.split(/\r?\n/).forEach(line => {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          if (!line.startsWith('data:')) return;
          const raw = line.slice(5).trim();
          if (!raw || raw === '[DONE]') return;
          try {
            const payload = JSON.parse(raw);
            if (eventName === 'truncated' || eventName === 'error') {
              this.state.truncated = true;
              append(`\n\n> ${payload?.warning || '生成可能未完整，请点击继续生成或重试。'}\n\n`);
              return;
            }
            append(payload?.choices?.[0]?.delta?.content);
          } catch (error) { /* 忽略单帧解析失败 */ }
        });
        index = buffer.indexOf('\n\n');
      }
    }
  },

  scheduleRender() {
    if (this.renderTimer) return;
    this.renderTimer = setTimeout(() => {
      this.renderTimer = null;
      this.renderResult();
    }, 60);
  },

  stopGeneration() {
    if (this.abortController) this.abortController.abort();
  },

  retryGeneration() {
    this.startGeneration(this.state.currentPrompt, this.state.lastScene);
  },

  continueGeneration() {
    const extra = '\n\n请从上次中断处继续写，不要重复已输出的内容，直到本任务完整结束。';
    this.startGeneration(`${this.state.currentPrompt}${extra}`, this.state.lastScene);
  },

  saveSession() {
    try {
      sessionStorage.setItem(this.SESSION_KEY, JSON.stringify({
        prompt: this.state.currentPrompt,
        result: this.state.resultText,
        scene: this.state.lastScene,
        at: Date.now(),
      }));
    } catch (error) { /* 会话存储失败不影响主流程 */ }
  },

  loadSession() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.SESSION_KEY) || 'null');
      if (!saved) return;
      this.state.currentPrompt = String(saved.prompt || '');
      this.state.resultText = String(saved.result || '');
      this.state.lastScene = String(saved.scene || '');
      const input = document.getElementById('aiPrompt');
      if (input && this.state.currentPrompt) input.value = this.state.currentPrompt;
    } catch (error) { /* 忽略损坏的会话数据 */ }
  },

  /* ============================ 结果操作 ============================ */

  async copyText(text) {
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (error) { /* 回退到 textarea */ }
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    try { document.execCommand('copy'); } catch (error) { /* 忽略 */ }
    helper.remove();
    return true;
  },

  copyResult() { return this.copyText(this.state.resultText || ''); },

  copyPrompt() { return this.copyText(this.state.currentPrompt || ''); },

  clearResult() {
    if (this.state.running) this.stopGeneration();
    this.state.resultText = '';
    this.state.currentPrompt = '';
    this.state.lastScene = '';
    this.state.truncated = false;
    const input = document.getElementById('aiPrompt');
    if (input) input.value = '';
    try { sessionStorage.removeItem(this.SESSION_KEY); } catch (error) { /* 忽略 */ }
    this.renderResult();
  },

  download(filename, content, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob(['\ufeff', content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  exportTXT() {
    const name = `体育AI助手_${new Date().toISOString().slice(0, 10)}.txt`;
    this.download(name, `${this.state.currentPrompt}\n\n---\n\n${this.state.resultText}`);
  },

  exportWord() {
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>体育AI助手</title></head><body>`
      + `<h1>体育教学 · 运动训练 AI 助手</h1><h3>提示词</h3><pre>${this.escapeHTML(this.state.currentPrompt)}</pre>`
      + `<h3>生成结果</h3><div>${this.escapeHTML(this.state.resultText).replace(/\n/g, '<br>')}</div></body></html>`;
    this.download(`体育AI助手_${new Date().toISOString().slice(0, 10)}.doc`, html, 'application/msword');
  },

  printResult() {
    const win = window.open('', '_blank');
    if (!win) { showToast('浏览器拦截了打印窗口，请允许弹窗。', 'error'); return; }
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>体育AI助手</title></head><body>`
      + `<h2>体育教学 · 运动训练 AI 助手</h2><pre>${this.escapeHTML(this.state.currentPrompt)}</pre><hr>`
      + `<div>${this.escapeHTML(this.state.resultText).replace(/\n/g, '<br>')}</div></body></html>`);
    win.document.close();
    win.print();
  },

  saveToLesson() {
    if (typeof DB === 'undefined' || typeof DB.addLessonPlan !== 'function') {
      showToast('教案模块暂不可用，请复制或导出结果。', 'error');
      return;
    }
    const title = (this.state.currentPrompt.match(/课题：([^；\n]+)/) || [])[1] || '体育 AI 助手生成教案';
    DB.addLessonPlan({ title: title.trim(), content: this.state.resultText, source: 'AI助手' });
    showToast('已保存到【教案与资源】。');
  },

  sectionText(text, patterns) {
    const lines = String(text || '').split(/\r?\n/);
    const picked = [];
    let capturing = false;
    lines.forEach(line => {
      if (patterns.some(pattern => pattern.test(line))) { capturing = true; return; }
      if (capturing && /^#{1,3}\s/.test(line.trim())) capturing = false;
      if (capturing && line.trim()) picked.push(line.trim());
    });
    return picked.join('\n');
  },

  parseTeamLesson(text, theme) {
    const warmup = this.sectionText(text, [/热身/, /准备部分/]);
    const techniqueBlock = this.sectionText(text, [/基本部分/, /专项/, /技术练习/]);
    const conditioning = this.sectionText(text, [/素质/, /体能/, /游戏竞赛/]);
    const cooldown = this.sectionText(text, [/放松/, /结束部分/]);
    const safety = this.sectionText(text, [/安全/]);
    const technique = techniqueBlock.split(/\r?\n/).filter(Boolean).map(line => {
      const parts = line.split(/[|｜]/).map(part => part.trim()).filter(Boolean);
      return { id: this.uid('T'), name: parts[0] || line, sets: parts[1] || '', format: parts[2] || '' };
    });
    return {
      id: this.uid('L'), date: new Date().toISOString().slice(0, 10),
      startTime: '', duration: 0, theme: theme || '体育 AI 助手生成训练',
      goal: '', warmup, technique, conditioning, scrimmage: '', cooldown,
      equipment: '', intensity: '中', safety, coachNote: this.state.resultText, status: '待训练',
    };
  },

  saveToTeam() {
    const raw = this.read('pe_team_training_v1', {}) || {};
    const state = {
      ...raw,
      version: 1,
      lessons: Array.isArray(raw.lessons) ? raw.lessons : [],
      weeks: Array.isArray(raw.weeks) ? raw.weeks : [],
      terms: Array.isArray(raw.terms) ? raw.terms : [],
      players: Array.isArray(raw.players) ? raw.players : [],
      archives: Array.isArray(raw.archives) ? raw.archives : [],
      personalLogs: Array.isArray(raw.personalLogs) ? raw.personalLogs : [],
    };
    const theme = (this.state.currentPrompt.match(/周期：([^，。\n]+)/) || [])[1] || '体育 AI 助手生成训练';
    state.lessons.unshift(this.parseTeamLesson(this.state.resultText, theme));
    if (typeof Store !== 'undefined' && typeof Store.write === 'function') {
      Store.write('pe_team_training_v1', state);
      showToast('已保存到【校队训练计划 → 课时 / 日计划】。');
    } else {
      showToast('Store 未加载，无法保存到校队训练模块。', 'error');
    }
  },

  /* ============================ 页面渲染 ============================ */

  renderNotice() {
    const node = document.getElementById('aiNotice');
    if (!node) return;
    if (typeof AIConfig !== 'undefined' && AIConfig.isConfigured()) {
      node.style.display = 'none';
      return;
    }
    node.style.display = 'flex';
    node.innerHTML = `<span>尚未配置 AI 服务，无法生成内容。请前往【设置 → AI 设置】填写 API Key 与模型。</span>
      <a class="btn btn-secondary" href="settings.html?section=ai">去设置</a>`;
  },

  renderModelBadge() {
    const node = document.getElementById('aiModelBadge');
    if (!node) return;
    const configured = typeof AIConfig !== 'undefined' && AIConfig.isConfigured();
    const config = configured ? AIConfig.get() : null;
    const provider = config
      ? (typeof AIConfig !== 'undefined' && typeof AIConfig.providerById === 'function'
        ? (AIConfig.providerById(config.provider)?.label || config.provider || 'AI 服务')
        : (config.provider || 'AI 服务'))
      : '';
    const model = config?.model || '';
    node.className = `ai-model-badge${configured ? '' : ' unconfigured'}`;
    node.href = 'settings.html?section=ai';
    node.textContent = configured ? `● ${provider} · ${model}` : '● 未配置模型 · 去设置';
  },

  renderContext() {
    const node = document.getElementById('aiContextPreview');
    if (node) {
      node.innerHTML = this.state.context.map(item => `
        <div class="ai-context-item">
          <span>${this.escapeHTML(`${item.label}：${item.text}`)}</span>
          <button class="ai-context-remove" title="移除" onclick="AIAssistant.removeContext('${item.id}')">×</button>
        </div>`).join('');
    }
    document.querySelectorAll('.ai-capsule').forEach(button => {
      const active = button.dataset.context === 'knowledge'
        ? this.selectedKnowledge.length > 0
        : this.state.context.some(item => item.id === button.dataset.context);
      button.classList.toggle('active', active);
    });
    this.updateKnowledgeCapsule();
  },

  renderSceneGrid() {
    const scenes = this.SCENES.filter(scene => {
      const meta = this.SCENE_UI[scene.id] || {};
      return (meta.categories || []).includes(this.uiCategory);
    });
    if (!scenes.length) return '<div class="ai-scene-empty">该分类暂无场景。</div>';
    return scenes.map(scene => {
      const meta = this.SCENE_UI[scene.id] || {};
      return `<div class="ai-scene-card" role="button" tabindex="0" data-scene="${scene.id}"
                   onclick="AIAssistant.openScene('${scene.id}')"
                   onkeydown="if(event.key==='Enter'){AIAssistant.openScene('${scene.id}')}">
        <span class="ai-card-badge ${meta.tone || 'orange'}">${this.escapeHTML(meta.badge || 'AI')}</span>
        <div class="ai-card-text"><h3>${this.escapeHTML(scene.title)}</h3><p>${this.escapeHTML(scene.desc)}</p></div>
        <span class="ai-card-arrow">↗</span>
      </div>`;
    }).join('');
  },

  setCategory(categoryId) {
    this.uiCategory = categoryId;
    document.querySelectorAll('.ai-category-tab').forEach(tab => {
      tab.classList.toggle('active', tab.dataset.category === categoryId);
    });
    const grid = document.getElementById('aiSceneGrid');
    if (grid) grid.innerHTML = this.renderSceneGrid();
  },

  sendPrompt() {
    const input = document.getElementById('aiPrompt');
    const raw = String(input?.value || '');
    const context = this.getContextText();
    this.startGeneration(context ? `${raw}\n\n【我的数据上下文】\n${context}` : raw);
  },

  handlePromptKeydown(event) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      this.sendPrompt();
    }
  },

  toggleFullscreen() {
    const shell = document.querySelector('.ai-shell');
    if (!shell) return;
    if (document.fullscreenElement) {
      if (document.exitFullscreen) document.exitFullscreen();
    } else if (shell.requestFullscreen) {
      shell.requestFullscreen();
    }
  },

  renderResultToolbar() {
    const node = document.getElementById('aiResultToolbar');
    if (!node) return;
    if (!this.state.resultText && !this.state.running) {
      node.innerHTML = '<span class="ai-result-title">生成结果</span>';
      return;
    }
    const actions = [];
    if (this.state.running) {
      actions.push('<button class="btn btn-secondary" onclick="AIAssistant.stopGeneration()">停止生成</button>');
    } else {
      actions.push('<button class="btn btn-secondary" onclick="AIAssistant.copyResult()">复制结果</button>');
      actions.push('<button class="btn btn-secondary" onclick="AIAssistant.copyPrompt()">复制提示词</button>');
      actions.push('<button class="btn btn-secondary" onclick="AIAssistant.exportTXT()">导出 TXT</button>');
      actions.push('<button class="btn btn-secondary" onclick="AIAssistant.exportWord()">导出 Word</button>');
      actions.push('<button class="btn btn-secondary" onclick="AIAssistant.printResult()">打印</button>');
      if (this.state.lastScene === 'lesson') actions.push('<button class="btn btn-primary" onclick="AIAssistant.saveToLesson()">保存到教案</button>');
      if (this.state.lastScene === 'teamPlan') actions.push('<button class="btn btn-primary" onclick="AIAssistant.saveToTeam()">保存到校队训练</button>');
      if (this.state.truncated) actions.push('<button class="btn btn-primary" onclick="AIAssistant.continueGeneration()">继续生成</button>');
      actions.push('<button class="btn btn-primary" onclick="AIAssistant.retryGeneration()">重试</button>');
      actions.push('<button class="btn btn-ghost" onclick="AIAssistant.clearResult()">清空</button>');
    }
    node.innerHTML = `<span class="ai-result-title">${this.state.running ? '正在生成…' : '生成结果'}</span>`
      + `<div class="ai-result-actions">${actions.join('')}</div>`;
  },

  renderResult() {
    const node = document.getElementById('aiResultContent');
    if (!node) return;
    const card = document.getElementById('aiResultCard');
    const visible = Boolean(this.state.running || this.state.resultText);
    if (card) card.classList.toggle('is-empty', !visible);
    this.renderResultToolbar();
    if (this.state.running && !this.state.resultText) {
      node.innerHTML = '<div class="ai-empty-result">正在连接 AI 服务，内容会在这里流式显示…</div>';
      return;
    }
    if (!this.state.resultText) {
      node.innerHTML = '<div class="ai-empty-result">还没有生成内容。可在上方输入问题，或从下方选择一个教学场景开始。</div>';
      return;
    }
    node.textContent = this.state.resultText;
    node.scrollTop = node.scrollHeight;
  },

  render() {
    if (typeof Layout === 'undefined') throw new Error('Layout 未加载');
    Layout.init('ai-assistant', '体育教学 · 运动训练 AI 助手', 'AI 工具');
    const host = document.getElementById('page-content');
    if (!host) return;
    host.innerHTML = `
      <div class="ai-shell">
        <header class="ai-hero">
          <div class="ai-avatar" aria-hidden="true">🤖</div>
          <div class="ai-hero-main">
            <div class="ai-hero-top">
              <div class="ai-hero-copy">
                <h1>体育教学 · 运动训练 AI 助手</h1>
                <p>邓老师，备课、体测分析、校队训练、评语总结都可以交给我</p>
              </div>
              <button type="button" class="ai-fullscreen" id="aiFullscreenBtn" onclick="AIAssistant.toggleFullscreen()" title="切换全屏">
                ⛶<span>全屏</span>
              </button>
            </div>
            <div class="ai-hero-meta">
              <a id="aiModelBadge" class="ai-model-badge" href="settings.html?section=ai"></a>
              <span class="ai-hero-tag">小学体育专用</span>
            </div>
          </div>
        </header>

        <div id="aiNotice" class="ai-notice" style="display:none;"></div>

        <section class="ai-composer">
          <textarea id="aiPrompt" rows="3" placeholder="帮我设计一节三年级立定跳远的导入，5分钟以内，用游戏情境"
                    onkeydown="AIAssistant.handlePromptKeydown(event)"></textarea>
          <div class="ai-context-row">
            ${this.CONTEXTS.map(item => item.id === 'knowledge'
              ? `<button type="button" class="ai-capsule ai-kb-capsule${this.selectedKnowledge.length ? ' active' : ''}" data-context="knowledge"
                       onclick="AIAssistant.toggleContext('knowledge', event)">
                   <span class="ai-capsule-plus">+</span><span>${item.icon}</span><span>${this.escapeHTML(item.label)}</span>
                   <span class="ai-kb-capsule-count">${this.selectedKnowledge.length ? this.selectedKnowledge.length : ''}</span>
                 </button>`
              : `<button type="button" class="ai-capsule" data-context="${item.id}" onclick="AIAssistant.toggleContext('${item.id}')">
                   <span class="ai-capsule-plus">+</span><span>${item.icon}</span><span>${this.escapeHTML(item.label)}</span>
                 </button>`).join('')}
            <div id="aiKnowledgeDropdown" class="ai-kb-dropdown" style="display:none;"></div>
          </div>
          <div id="aiKnowledgeTags" class="ai-kb-tags"></div>
          <div id="aiContextPreview" class="ai-context-preview"></div>
          <div class="ai-composer-footer">
            <div class="ai-composer-tools">
              <label class="ai-switch-pill"><input type="checkbox" id="aiDeepThink"><span class="ai-pill-check"></span><span>深度思考</span></label>
              <label class="ai-switch-pill"><input type="checkbox" id="aiHideNames" checked><span class="ai-pill-check"></span><span>隐去学生姓名</span></label>
            </div>
            <button type="button" class="ai-send" onclick="AIAssistant.sendPrompt()" title="发送生成" aria-label="发送生成">↑</button>
          </div>
        </section>

        <section id="aiResultCard" class="ai-result-card is-empty">
          <div id="aiResultToolbar" class="ai-result-toolbar"></div>
          <div id="aiResultContent" class="ai-result-content"></div>
        </section>

        <section class="ai-scenes">
          <div class="ai-tabs" role="tablist">
            ${this.CATEGORIES.map(category => `
              <button type="button" class="ai-category-tab${category.id === this.uiCategory ? ' active' : ''}"
                      data-category="${category.id}" role="tab"
                      aria-selected="${category.id === this.uiCategory}"
                      onclick="AIAssistant.setCategory('${category.id}')">${this.escapeHTML(category.label)}</button>`).join('')}
          </div>
          <div id="aiSceneGrid" class="ai-scene-grid">${this.renderSceneGrid()}</div>
        </section>

        <p class="ai-privacy-note">只有你点击发送时，才会把选中的资料发给你配置的 AI 服务。</p>
      </div>`;
    this.renderNotice();
    this.renderModelBadge();
    this.renderContext();
    this.renderKnowledgeTags();
    this.loadSession();
    this.renderResult();
  },

  init() {
    this.render();
    try {
      const handoff = sessionStorage.getItem('pe_sports_kb_handoff_prompt');
      if (handoff) {
        const input = document.getElementById('aiPrompt');
        if (input) input.value = handoff;
        sessionStorage.removeItem('pe_sports_kb_handoff_prompt');
      }
    } catch (error) { /* 隐私模式下 sessionStorage 可能不可用 */ }
    if (!this._uiBound) {
      this._uiBound = true;
      document.addEventListener('click', event => {
        this.closePickers();
        const target = event.target;
        if (this.knowledgeMenuOpen && target && typeof target.closest === 'function'
            && !target.closest('.ai-kb-dropdown') && !target.closest('.ai-kb-capsule')
            && !target.closest('.ai-kb-tags')) {
          this.closeKnowledgeDropdown();
        }
      });
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && this.knowledgeMenuOpen) this.closeKnowledgeDropdown();
      });
      document.addEventListener('fullscreenchange', () => {
        const button = document.getElementById('aiFullscreenBtn');
        if (!button) return;
        button.innerHTML = document.fullscreenElement ? '⛶<span>退出全屏</span>' : '⛶<span>全屏</span>';
      });
    }
  },
};

if (typeof window !== 'undefined') window.AIAssistant = AIAssistant;
if (typeof document !== 'undefined') {
  const boot = () => AIAssistant.init();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
}
if (typeof module !== 'undefined' && module.exports) module.exports = AIAssistant;
