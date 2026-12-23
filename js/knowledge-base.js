/**
 * 体育知识库
 *
 * 数据统一存 pe_sports_kb_v1，经 Store 读写并映射到 app_settings（singleton）。
 * 只读体测 / 校队数据，不修改原数据结构；API Key 只经 AIConfig 随单次请求发送。
 */
'use strict';

const SportsKB = {
  STORAGE_KEY: 'pe_sports_kb_v1',

  TABS: [
    { id: 'system', label: '知识体系', icon: '🌳' },
    { id: 'cards', label: '知识卡片', icon: '🗂️' },
    { id: 'mastery', label: '掌握情况', icon: '📊' },
    { id: 'manual', label: '工作手册', icon: '📒' },
  ],

  NODE_TAGS: ['全部', '重点', '难点', '常测', '易错', '校队专项', '安全'],
  TAG_META: {
    '全部': { short: '', slug: 'all', label: '全部' },
    '重点': { short: '重', slug: 'important', label: '重点' },
    '难点': { short: '难', slug: 'hard', label: '难点' },
    '常测': { short: '测', slug: 'test', label: '常测 / 考点' },
    '易错': { short: '易', slug: 'error', label: '易错' },
    '校队专项': { short: '队', slug: 'team', label: '校队专项' },
    '安全': { short: '安', slug: 'safety', label: '安全' },
  },
  CARD_TYPES: ['动作要领', '分解练习/教学步骤', '易犯错误与纠正', '游戏/比赛设计', '体能与专项练习',
    '安全提示', '规则与裁判', '评价标准', '口令口诀', '器材场地', '教学反思/教研'],
  CARD_TYPE_COLORS: {
    '动作要领': '#2563eb', '分解练习/教学步骤': '#0891b2', '易犯错误与纠正': '#ea580c',
    '游戏/比赛设计': '#db2777', '体能与专项练习': '#16a34a', '安全提示': '#dc2626',
    '规则与裁判': '#7c3aed', '评价标准': '#ca8a04', '口令口诀': '#0d9488',
    '器材场地': '#64748b', '教学反思/教研': '#9333ea',
  },
  CARD_TYPE_HINTS: {
    '动作要领': {
      placeholder: '如：两脚前后开立，屈膝半蹲；双臂伸直夹紧，前臂腕关节以上约一掌处形成垫球面，击球点在腹前约一球距离。',
      note: '一行一条；「- 」开头的行显示成圆点；建议写清动作步骤、练习次数、组织方法、易错纠正与安全提示。',
    },
    '分解练习/教学步骤': {
      placeholder: '如：①徒手模仿手型；②固定球垫击；③两人一组抛垫；④移动垫球。',
      note: '一行一条；「- 」开头的行显示成圆点；写清练习顺序、每组次数与组织形式。',
    },
    '易犯错误与纠正': {
      placeholder: '如：屈肘甩臂——用“夹臂贴垫”提示，先做徒手模仿再上球。',
      note: '一行一条；「- 」开头的行显示成圆点；按“错误表现——纠正方法”成对写清。',
    },
    '游戏/比赛设计': {
      placeholder: '如：垫球接力赛，四人一组，依次垫球入圈，先完成 10 次的一组获胜。',
      note: '一行一条；「- 」开头的行显示成圆点；写清游戏规则、分组、场地器材与安全边界。',
    },
    '体能与专项练习': {
      placeholder: '如：连续垫球 30 次 × 3 组，组间休息 45 秒，要求击球点稳定。',
      note: '一行一条；「- 」开头的行显示成圆点；写清组数、次数、间歇与动作质量要求。',
    },
    '安全提示': {
      placeholder: '如：练习前清除场地尖锐物，两人间隔 2 米以上，雨天改用室内防滑垫。',
      note: '一行一条；「- 」开头的行显示成圆点；写清风险点、预防措施与应急处理。',
    },
    '规则与裁判': {
      placeholder: '如：排球发球擦网落入对方场区有效；持球判罚以球停留明显时间为准。',
      note: '一行一条；「- 」开头的行显示成圆点；条款编号与执裁要点分开写。',
    },
    '评价标准': {
      placeholder: '如：优秀——连续垫球 20 次不中断；良好——15 次；及格——10 次。',
      note: '一行一条；「- 」开头的行显示成圆点；写清等级、量化标准与评价方法。',
    },
    '口令口诀': {
      placeholder: '如：“夹臂、压腕、蹬地送”——配合三步节奏口令。',
      note: '一行一条；「- 」开头的行显示成圆点；口令简短上口，注明使用时机。',
    },
    '器材场地': {
      placeholder: '如：每人 1 球，标志桶 8 个标出练习区，跳绳按弧度分区摆放。',
      note: '一行一条；「- 」开头的行显示成圆点；写清数量、摆放方法与收发流程。',
    },
    '教学反思/教研': {
      placeholder: '如：本次垫球练习密度偏低，下次将讲解压缩到 1 分钟并增加分组轮换。',
      note: '一行一条；「- 」开头的行显示成圆点；写清现象、原因与改进措施。',
    },
  },
  CHECK_STATUS: ['未达标', '基本掌握', '熟练掌握'],
  MANUAL_TYPES: [
    { id: '要点', label: '要点', hint: '要求、条件、注意事项，分条记下来', color: '#2563eb' },
    { id: '流程', label: '流程', hint: '一步一步怎么办，一行写一步', color: '#06b6d4' },
    { id: '清单', label: '清单', hint: '要准备、要交的东西，一行一项，可以逐项打勾', color: '#f59e0b' },
    { id: '模板', label: '模板', hint: '常用的稿子、提纲和说法，用的时候复制', color: '#7c3aed' },
    { id: '文稿', label: '文稿', hint: '计划、总结、发言稿、方案这类成篇的文字', color: '#10b981' },
    { id: '记录', label: '记录', hint: '谈心谈话 / 家校沟通 / 训练比赛记录', color: '#6b7280' },
    { id: '计划/总结', label: '计划 / 总结', hint: '学期计划、阶段总结、工作方案', color: '#8b5cf6' },
    { id: '成果', label: '成果', hint: '荣誉、比赛、论文、课题、校队与运动会成果', color: '#eab308' },
  ],
  MANUAL_BASIC_TYPES: ['要点', '流程', '清单', '模板', '文稿'],
  MANUAL_SPECIAL_TYPES: ['记录', '计划/总结', '成果'],
  /* 兼容英文/旧版 type 值；未命中的类型在 normalizeManual 中原样保留，绝不丢弃 */
  MANUAL_TYPE_ALIASES: {
    result: '成果', achievement: '成果', award: '成果',
    document: '文稿', doc: '文稿', article: '文稿', draft: '文稿',
    process: '流程', procedure: '流程', workflow: '流程', flow: '流程',
    checklist: '清单', template: '模板',
    note: '要点', notes: '要点', keyPoint: '要点', point: '要点',
    record: '记录', log: '记录',
    plan: '计划/总结', summary: '计划/总结',
  },
  ACHIEVEMENT_CATEGORIES: ['荣誉称号', '教学比赛', '公开课', '论文著作', '课题项目',
    '指导学生', '培训进修', '校队成果', '运动会获奖', '优秀教练员', '训练比赛', '其他'],
  SPECIAL_MANUAL_CATEGORIES: ['我的成果', '计划总结', '学生谈心/训练谈话', '家校沟通记录'],
  ACHIEVEMENT_LEVELS: ['不分级', '校级', '区县级', '市级', '省级', '国家级'],
  MANUAL_CATEGORIES: [
    '学生谈心/训练谈话', '家校沟通记录', '计划总结', '我的成果',
    '教学比赛/优质课', '课题教研', '运动会/大课间方案与安全预案', '校队训练比赛',
    '职称评审/继续教育', '学期总结反思', '器材场地检查', '常用资料',
  ],
  MANUAL_CATEGORY_GROUPS: [
    { title: '记录和文稿', items: ['学生谈心/训练谈话', '家校沟通记录', '计划总结', '我的成果'] },
    { title: '资料', items: ['教学比赛/优质课', '课题教研', '运动会/大课间方案与安全预案',
      '校队训练比赛', '职称评审/继续教育', '学期总结反思', '器材场地检查'] },
  ],
  MANUAL_CATEGORY_ALIASES: {
    '谈心谈话': '学生谈心/训练谈话',
    '学生谈心': '学生谈心/训练谈话',
    '家校沟通': '家校沟通记录',
    '计划 / 总结': '计划总结',
    '职称评优/继续教育': '职称评审/继续教育',
    '职称评优': '职称评审/继续教育',
  },

  state: null,
  /* 成果证书照片：显式区分「未修改」「已替换」「已移除」，不能靠真值回退 */
  _certificateDataURL: '',
  _certificateImageChanged: false,
  ui: {
    tab: 'system',
    selectedNode: null,
    expanded: {},
    treeScrollTop: 0,
    search: '',
    tag: '全部',
    cardSearch: '',
    cardType: '全部',
    favoriteOnly: false,
    cardGroup: true,
    manualCategory: '全部资料',
    manualSearch: '',
    manualType: '要点',
    manualAchievementCategory: '全部类别',
    manualAchievementRange: '全部',
    manualTalkScope: '本学期',
    manualTalkTarget: '全部',
    manualContactClass: '全部',
    manualContactScope: '本学期',
    cardFormType: '动作要领',
    streaming: false,
  },
  _unbindStoreSync: null,
  _aiDraft: null,
  cardDetail: null,

  /* ============================ 基础工具 ============================ */

  escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[character]);
  },

  uid(prefix = 'KB') {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `${prefix}_${crypto.randomUUID()}`;
      }
    } catch (error) { /* 降级为时间戳 + 随机数 */ }
    return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`;
  },

  value(id) {
    const node = typeof document !== 'undefined' ? document.getElementById(id) : null;
    return node ? String(node.value || '').trim() : '';
  },

  checked(id) {
    const node = typeof document !== 'undefined' ? document.getElementById(id) : null;
    return Boolean(node && node.checked);
  },

  today(offset = 0) {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return date.toISOString().slice(0, 10);
  },

  daysUntil(dateText) {
    if (!dateText) return null;
    const target = new Date(`${dateText}T00:00:00`);
    const today = new Date(`${this.today()}T00:00:00`);
    return Math.round((target - today) / 86400000);
  },

  dueLabel(dateText) {
    const days = this.daysUntil(dateText);
    if (days === null) return '';
    if (days < 0) return `${dateText} · 已过 ${Math.abs(days)} 天`;
    if (days === 0) return `${dateText} · 今天到期`;
    return `${dateText} · 还有 ${days} 天`;
  },

  toast(message, type = 'success') {
    if (typeof showToast === 'function') showToast(message, type);
    else console.log(`[体育知识库] ${message}`);
  },

  tagBadges(tags, limit = 3) {
    const list = Array.isArray(tags) ? tags : [];
    const shown = list.filter(tag => this.TAG_META[tag]).slice(0, limit);
    const html = shown.map(tag => {
      const meta = this.TAG_META[tag];
      return `<span class="kb-tag-badge ${meta.slug}" title="${this.escapeHTML(meta.label)}">${this.escapeHTML(meta.short)}</span>`;
    }).join('');
    const rest = list.length - shown.length;
    return html + (rest > 0 ? `<span class="kb-tag-badge more" title="更多标签">+${rest}</span>` : '');
  },

  inferNodeLevel(line) {
    const clean = String(line || '').trim();
    if (/^第[一二三四五六七八九十百\d]+[章节篇]/.test(clean)) return 0;
    const decimal = clean.match(/^(\d+(?:\.\d+)+)/);
    if (decimal) return Math.min(3, (decimal[1].match(/\./g) || []).length);
    if (/^[（(]\d+[)）]/.test(clean)) return 2;
    if (/^\d+[.、]/.test(clean)) return 1;
    if (/^[一二三四五六七八九十]+[、.]/.test(clean)) return 1;
    return 0;
  },

  parseNodeLines(text) {
    const tags = this.NODE_TAGS.filter(tag => tag !== '全部');
    const lines = String(text || '').split(/\r?\n/).filter(line => line.trim());
    return lines.map(raw => {
      const indent = (raw.match(/^[\t ]*/) || [''])[0];
      const indentLevel = indent.includes('\t') ? indent.split('\t').length - 1 : Math.floor(indent.length / 2);
      let clean = raw.trim();
      const meta = { tags: [], lesson: '', requirement: '', review: '' };
      for (;;) {
        const matched = clean.match(/[（(]([^）)]*)[）)]\s*$/);
        if (!matched) break;
        const content = matched[1].trim();
        let used = false;
        tags.forEach(tag => {
          if (content.includes(tag) && !meta.tags.includes(tag)) { meta.tags.push(tag); used = true; }
        });
        if (/课时/.test(content)) { meta.lesson = content; used = true; }
        if (/掌握|了解|达标/.test(content)) { meta.requirement = content; used = true; }
        if (/待核对/.test(content)) { meta.review = '待核对'; used = true; }
        if (!used) break;
        clean = clean.slice(0, matched.index).trim();
      }
      if (!clean) return null;
      const level = indentLevel > 0 ? Math.min(4, indentLevel) : this.inferNodeLevel(clean);
      const title = clean
        .replace(/^[\-•*]\s*/, '')
        .replace(/^第[一二三四五六七八九十百\d]+[章节篇]\s*/, '')
        .replace(/^\d+(?:\.\d+)*[.、\s]*/, '')
        .replace(/^[（(]\d+[)）]\s*/, '')
        .replace(/^[一二三四五六七八九十]+[、.]\s*/, '')
        .trim();
      if (!title) return null;
      return {
        title: title.slice(0, 80), level,
        type: level === 0 ? 'module' : 'topic',
        tags: meta.tags,
        goal: [meta.lesson, meta.requirement].filter(Boolean).join('；'),
        keyPoints: meta.tags.filter(tag => ['重点', '难点', '易错'].includes(tag)).join('；'),
        aliases: [],
        review: meta.review,
      };
    }).filter(Boolean);
  },

  addNodesFromText(text, parentId = null, options = {}) {
    const source = this.parseNodeLines(text);
    if (!source.length) { this.toast('请至少输入一行名称。', 'error'); return 0; }
    const isRootPackage = Boolean(options.root) && !parentId;
    const parsed = source.map((item, index) => {
      if (!isRootPackage) return item;
      if (index === 0) return { ...item, level: 0 };
      return { ...item, level: Math.max(1, item.level + 1) };
    });
    const stack = new Map();
    let firstId = null;
    const created = [];
    parsed.forEach((item, index) => {
      const anchorId = isRootPackage && firstId ? firstId : parentId;
      const parent = item.level > 0
        ? (stack.get(item.level - 1) || anchorId || null)
        : (parentId || null);
      const node = this.normalizeNode({
        ...item,
        id: this.uid('N'),
        parentId: parent,
        type: isRootPackage
          ? (index === 0 ? 'level' : 'topic')
          : (options.root && item.level === 0 ? 'level' : item.type),
        review: item.review || options.review || '',
        subject: isRootPackage && index === 0 ? (options.subject || '体育') : '',
        edition: isRootPackage && index === 0 ? (options.edition || '') : '',
        createdAt: this.today(),
        updatedAt: this.today(),
      });
      this.state.nodes.push(node);
      created.push(node);
      stack.set(item.level, node.id);
      [...stack.keys()].forEach(level => { if (level > item.level) stack.delete(level); });
      if (!firstId) firstId = node.id;
    });
    this.ui.search = '';
    this.ui.tag = '全部';
    if (parentId) this.ui.expanded[parentId] = true;
    stack.forEach(id => { this.ui.expanded[id] = true; });
    this.ui.expanded[firstId] = true;
    this.ui.selectedNode = firstId;
    if (typeof document !== 'undefined') this._pendingScrollToNode = firstId;
    this.save();
    this.render();
    if (typeof console !== 'undefined' && console.log) {
      console.log('[体育知识库] 新增节点校验', {
        titles: created.map(node => node.title),
        stateCount: this.state.nodes.length,
        storeCount: (() => {
          try {
            const raw = (typeof Store !== 'undefined' && typeof Store.read === 'function') ? Store.read(this.STORAGE_KEY, {}) : null;
            return Array.isArray(raw?.nodes) ? raw.nodes.length : 0;
          } catch (error) { return 0; }
        })(),
        domCount: (typeof document !== 'undefined' && document.querySelectorAll)
          ? document.querySelectorAll('#kbTree .kb-tree-row').length : 0,
      });
    }
    return created.length;
  },

  /* ============================ 预置体育内容 ============================ */

  defaults() {
    const node = (id, parentId, title, type, tags = [], goal = '', extra = {}) => ({
      id, parentId, title, type, tags, goal,
      keyPoints: extra.keyPoints || '', aliases: extra.aliases || [],
      review: extra.review || '', createdAt: this.today(), updatedAt: this.today(),
    });
    const card = (id, nodeId, type, title, body, tags = [], extra = {}) => ({
      id, nodeId, type, title, body, tags,
      favorite: Boolean(extra.favorite), safety: extra.safety || '',
      source: extra.source || '预置', review: extra.review || '',
      createdAt: this.today(), updatedAt: this.today(),
    });

    const nodes = [
      node('kb-level1', null, '水平一（1-2年级）', 'level', ['重点'], '以基本运动技能、游戏化练习和安全常规为主。'),
      node('kb-level2', null, '水平二（3-4年级）', 'level', ['重点'], '巩固基本运动技能，开始引入专项技术、简单战术与合作练习。'),
      node('kb-level3', null, '水平三（5-6年级）', 'level', [], '提高专项运动能力、体能与比赛阅读能力，重视学练赛评一体化。'),
      node('kb-health', null, '健康教育', 'level', [], '运动与饮食、睡眠、损伤预防和健康行为养成。'),
      node('kb-team', null, '排球校队专项', 'level', ['校队专项', '重点'], '面向校队训练与比赛的技术、战术、体能与成长记录。'),
      node('kb-fitness', null, '体测项目', 'level', ['常测'], '对应国家学生体质健康测试项目的动作要点、评价标准与练习建议。'),
      node('kb-safety', null, '安全与保护帮助', 'level', ['安全'], '课前检查、保护帮助、分层练习与特殊天气处置。'),

      node('kb-l1-basic', 'kb-level1', '基本运动技能', 'module', ['重点'], '走、跑、跳、投、钻、爬、滚翻等基础动作。'),
      node('kb-l1-game', 'kb-level1', '游戏与课堂常规', 'module', [], '以游戏情境组织课堂，建立集合、队列、器材收放常规。'),

      node('kb-l2-basic', 'kb-level2', '基本运动技能', 'module', ['重点'], '跑跳投组合与协调性练习。'),
      node('kb-l2-physical', 'kb-level2', '体能', 'module', [], '力量、速度、耐力、柔韧与灵敏的儿童化练习。'),
      node('kb-l2-volleyball', 'kb-level2', '水平二 排球垫球', 'module', ['重点', '校队专项'],
        '掌握正面双手垫球的基本手型、击球点、身体协调用力与简单移动垫球。',
        { keyPoints: '重点：手型与击球点；难点：移动后重心稳定与协调用力。', aliases: ['排球垫球', '双手垫球'] }),
      node('kb-l2-volley-ready', 'kb-l2-volleyball', '准备姿势与手型', 'topic', ['重点'], '屈膝半蹲、重心前移，双臂夹紧形成稳定垫球面。'),
      node('kb-l2-volley-front', 'kb-l2-volleyball', '正面双手垫球', 'topic', ['重点', '难点'], '判断来球、移动到球下、蹬地送臂，用前臂腕关节以上部位击球。'),
      node('kb-l2-volley-move', 'kb-l2-volleyball', '移动垫球', 'topic', ['难点', '易错'], '滑步或交叉步到位后制动，保持球在身体正前方。'),
      node('kb-l2-volley-game', 'kb-l2-volleyball', '垫球游戏与比赛', 'topic', [], '用垫球接力、定点垫准、小组连续垫球组织学练赛。'),
      node('kb-l2-volley-error', 'kb-l2-volleyball', '易犯错误与安全', 'topic', ['易错', '安全'], '屈肘、拍球、站位重叠、追球奔跑等错误的纠正与安全间隔。'),
      node('kb-l2-basketball', 'kb-level2', '篮球', 'module', [], '原地运球、行进间运球、双手胸前传接球与投篮。'),
      node('kb-l2-football', 'kb-level2', '足球', 'module', [], '脚内侧传接球、原地与行进间运球、射门体验。'),
      node('kb-l2-track', 'kb-level2', '田径', 'module', [], '快速跑、耐久跑、接力跑与跳远。'),
      node('kb-l2-gym', 'kb-level2', '体操', 'module', ['安全'], '队列队形、垫上动作与保护帮助。'),
      node('kb-l2-martial', 'kb-level2', '武术', 'module', [], '基本手型、步型与简单套路。'),
      node('kb-l2-rope', 'kb-level2', '跳绳', 'module', ['常测'], '并脚跳、单脚交换跳与耐力跳。'),

      node('kb-health-food', 'kb-health', '运动与饮食', 'module', [], '运动前后饮水与加餐的常识。'),
      node('kb-health-rest', 'kb-health', '睡眠与眼健康', 'module', [], '作息、户外活动与视力保护。'),
      node('kb-health-injury', 'kb-health', '运动损伤预防', 'module', ['安全'], '热身、放松、常见擦伤与扭伤的课堂处置流程。'),

      node('kb-team-pass', 'kb-team', '传球', 'module', ['校队专项'], '二传手型、移动传球与战术组织。'),
      node('kb-team-serve', 'kb-team', '发球', 'module', ['校队专项'], '下手发球与上手发球的稳定性练习。'),
      node('kb-team-spike', 'kb-team', '扣球', 'module', ['校队专项', '安全'], '助跑起跳、挥臂击球与落地缓冲。'),
      node('kb-team-read', 'kb-team', '比赛阅读', 'module', ['校队专项'], '轮次、站位、攻防转换与简单战术。'),
      node('kb-team-fitness', 'kb-team', '专项体能与恢复', 'module', ['校队专项'], '移动、弹跳、核心稳定与放松恢复。'),

      node('kb-fit-bmi', 'kb-fitness', 'BMI', 'topic', ['常测'], '身体质量指数记录与体重管理常识。'),
      node('kb-fit-vital', 'kb-fitness', '肺活量', 'topic', ['常测'], '呼吸方法与测试注意事项。'),
      node('kb-fit-run50', 'kb-fitness', '50米跑', 'topic', ['常测'], '起跑、加速跑与冲线技术。'),
      node('kb-fit-reach', 'kb-fitness', '坐位体前屈', 'topic', ['常测'], '柔韧练习与测试规范。'),
      node('kb-fit-rope', 'kb-fitness', '1分钟跳绳', 'topic', ['常测'], '摇绳节奏、手腕发力与失误后的快速衔接。'),
      node('kb-fit-situp', 'kb-fitness', '1分钟仰卧起坐', 'topic', ['常测'], '动作规范、节奏与安全提示。'),
      node('kb-fit-run50x8', 'kb-fitness', '50米×8往返跑', 'topic', ['常测'], '折返技术、体力分配与安全间距。'),
      node('kb-fit-jump', 'kb-fitness', '立定跳远', 'topic', ['常测'], '预摆、蹬地、腾空与落地缓冲。'),

      node('kb-safe-check', 'kb-safety', '课前场地器材检查', 'topic', ['安全'], '清除尖锐物、检查器材稳固与地面防滑。'),
      node('kb-safe-help', 'kb-safety', '保护帮助', 'topic', ['安全', '难点'], '体操与跳跃类动作的保护站位与助力时机。'),
      node('kb-safe-layer', 'kb-safety', '分层练习与天气', 'topic', ['安全'], '按能力分组、雨天室内替代与高温补水。'),
    ];

    const cards = [
      card('kb-card-volley-1', 'kb-l2-volley-front', '动作要领', '正面双手垫球：手型与击球点',
        '两脚前后开立，屈膝半蹲；双臂伸直夹紧，前臂腕关节以上约一掌处形成垫球面。击球点在腹前约一球距离，蹬地送臂，不甩手臂。', ['重点'], { favorite: true }),
      card('kb-card-volley-2', 'kb-l2-volley-front', '分解练习/教学步骤', '垫球四步练习',
        '①徒手手型模仿 30 秒；②固定球垫击 10 次；③一抛一垫 10 组；④移动垫球入圈 10 次。每一步都先示范再练习，讲解不超过 1 分钟。', ['重点']),
      card('kb-card-volley-3', 'kb-l2-volley-error', '易犯错误与纠正', '屈肘与拍球',
        '易错：屈肘、用手拍球、身体站直。纠正：夹板或夹纸片练习保持双臂伸直；用“蹬地—送肩—压腕”口令替代“用手打”。', ['易错']),
      card('kb-card-volley-4', 'kb-l2-volley-error', '安全提示', '垫球课堂安全间隔',
        '两人一组间隔 2 米以上，相邻小组错开方向；球不落地后再捡球，禁止横穿练习区。球筐放在场地边角，不堆在跑动路线上。', ['安全']),
      card('kb-card-volley-5', 'kb-l2-volley-game', '游戏/比赛设计', '垫球接力入圈',
        '每队 4 人，依次垫球入 1.5 米圆圈，成功得 1 分。规则：只算第一次垫球落点；失败队捡球后回队尾。器材：排球 4 个、标志圈 2 个。', []),
      card('kb-card-volley-6', 'kb-l2-volley-ready', '口令口诀', '垫球口诀',
        '“半蹲夹臂球前站，蹬地送肩腕压平；球到腹前再发力，垫完还原看下一球。”', ['重点'], { favorite: true }),
      card('kb-card-volley-7', 'kb-l2-volley-move', '易犯错误与纠正', '移动后重心不稳',
        '易错：跑到球下才停、身体后仰。纠正：先滑步到位再制动，最后一步略大，膝踝微屈；用“到位—停稳—再垫”三步口令。', ['易错', '难点']),
      card('kb-card-volley-8', 'kb-l2-volleyball', '评价标准', '垫球课时观察量规',
        '基本掌握：连续自垫 5 次不掉落；熟练：移动 2 步后垫球入圈 6/10；待加强：手型正确但击球点偏高。评价记录写入校队成长记录。', ['重点']),
      card('kb-card-jump-1', 'kb-fit-jump', '动作要领', '立定跳远：预摆与落地',
        '两脚自然分开，双臂后摆屈膝；蹬地时双臂快速前上摆，腾空收腹举腿，落地脚跟先着地并屈膝缓冲。', ['常测']),
      card('kb-card-jump-2', 'kb-fit-jump', '易犯错误与纠正', '立定跳远常见错误',
        '易错：垫步、蹬地不充分、落地后坐。纠正：原地画线练习“不踩线起跳”；用标志物提示“落地向前坐到垫子”。', ['易错']),
      card('kb-card-rope-1', 'kb-fit-rope', '分解练习/教学步骤', '1分钟跳绳节奏训练',
        '①徒手摇绳 20 秒；②并脚跳 30 秒×3；③30 秒计数后休息 30 秒×2；④模拟测试 1 分钟。手腕摇绳，脚尖轻点地。', ['常测']),
      card('kb-card-run-1', 'kb-fit-run50', '动作要领', '50米快速跑',
        '起跑反应快，身体稍前倾；加速阶段步频快、摆臂有力；冲线时上体积极前压，不提前减速。', ['常测']),
      card('kb-card-reach-1', 'kb-fit-reach', '安全提示', '坐位体前屈安全提示',
        '测试前充分热身，缓慢前推，禁止突然爆发式压腿；腰背不适立即停止，改为原地拉伸观察。', ['安全']),
      card('kb-card-physical-1', 'kb-l2-physical', '体能与专项练习', '小学体能循环站',
        '四站循环：跳绳 30 秒、标志桶折返 2 趟、平板支撑 20 秒、投掷软球 5 次。每站间休息 30 秒，共 2 轮；按能力调整站数。', []),
      card('kb-card-safe-1', 'kb-safe-check', '安全提示', '课前检查清单',
        '场地无尖锐物与积水；器材无松动；跳绳长度合适；排球气压适中；练习区间距≥2 米；雨天改室内低强度练习。', ['安全'], { favorite: true }),
      card('kb-card-safe-2', 'kb-safe-help', '安全提示', '保护帮助通用原则',
        '体操、跳跃与倒立类动作必须保护帮助；小学阶段不安排成人化负重或高难度腾空动作。保护者站在侧前方，一手扶上臂、一手托背，[待核对]具体站位按教材与校医建议执行。', ['安全', '难点']),
      card('kb-card-health-1', 'kb-health-injury', '安全提示', '课堂常见不适处置',
        '擦伤先清水冲洗并报告班主任；疑似扭伤停止运动、冰敷并通知家长；面色苍白、呼吸急促立即安排休息。', ['安全']),
      card('kb-card-team-1', 'kb-team-read', '教学反思/教研', '校队比赛阅读训练要点',
        '每次训练安排 5 分钟“看轮次说站位”：说出本轮发球、接发、进攻与防守重点；记录到队员成长记录，赛前复盘。', ['校队专项']),
    ];

    const manual = [
      {
        id: 'kb-manual-1', title: '区青年教师优质课评比（时间节点）', type: '要点',
        category: '教学比赛/优质课', content: '- 申报范围：在编在岗、教龄满 3 年\n- 名额：每校 2 人\n- 申报截止：见当年通知',
        progress: 35, due: this.today(14), favorite: false, tags: ['优质课', '待核对'], link: '', createdAt: this.today(), updatedAt: this.today(),
      },
      {
        id: 'kb-manual-2', title: '比赛前一天检查', type: '清单',
        category: '运动会/大课间方案与安全预案', content: '报名表三份（签字盖章）\n秩序册与号码布\n器材：标志桶、接力棒、秒表\n安全预案与急救包',
        progress: 40, due: this.today(2), favorite: false, tags: ['运动会', '安全'], link: '', createdAt: this.today(), updatedAt: this.today(),
      },
      {
        id: 'kb-manual-3', title: '学期初要交、要做的事', type: '流程',
        category: '职称评优/继续教育', content: '学科教学计划、教学进度表\n班主任工作计划\n领取教材、教具和办公用品\n检查场地设备与安全隐患',
        progress: 20, due: this.today(9), favorite: false, tags: ['开学'], link: '', createdAt: this.today(), updatedAt: this.today(),
      },
    ];

    return {
      version: 1, nodes, cards, checks: [], manual,
      settings: { lastTab: 'system', createdAt: this.today() },
    };
  },

  /* ============================ 数据读写 ============================ */

  /** 真正的空知识库：只在用户主动载入示例时才填内容 */
  emptyState(meta = {}) {
    return {
      version: 1, nodes: [], cards: [], checks: [], manual: [],
      settings: { lastTab: 'system', createdAt: this.today() },
      meta: { ...meta },
    };
  },

  /** 当前浏览器/设备的稳定标识（版本仲裁日志 + 冲突溯源用） */
  deviceId() {
    const key = 'pe_kb_device_id';
    try {
      let id = localStorage.getItem(key);
      if (!id) {
        id = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(key, id);
      }
      return id;
    } catch (error) {
      return 'dev-unknown';
    }
  },

  /**
   * 仅在用户真正新增 / 编辑 / 删除 / 清空时递增版本（rev+1、updatedAt、deviceId）。
   * 启动读取、normalize、compact、格式迁移一律不调用它。
   */
  bumpMeta() {
    if (!this.state) return null;
    const meta = { ...(this.state.meta || {}) };
    meta.rev = (Number(meta.rev) || 0) + 1;
    meta.updatedAt = new Date().toISOString();
    meta.deviceId = this.deviceId();
    this.state.meta = meta;
    return meta;
  },

  /** 仅管理员主动点击才载入示例；这不是启动行为，不会自动写库或推云 */
  loadSampleData() {
    if (!window.confirm('载入示例资料会写入当前知识库并同步云端，确定继续吗？')) return;
    this.state = this.defaults();
    this.state.meta = { ...(this.state.meta || {}), sampleLoadedAt: Date.now() };
    const pending = this.save({ critical: true, label: '载入示例资料' });
    this.render();
    Promise.resolve(pending).then(result => {
      if (result?.cloudOk === false) this.toast('示例资料已保存在本机，云端同步稍后重试。', 'error');
      else this.toast('示例资料已载入。');
    });
  },

  /** 管理员主动清空全部知识库：显式 allowEmpty + 短时（10 分钟）清空标记 */
  async clearAll() {
    if (!window.confirm('确定清空整个知识库吗？节点、卡片、抽查、工作手册都会被删除，且此操作不可恢复。')) return;
    this.state = this.emptyState({ ...(this.state?.meta || {}), clearedAt: Date.now() });
    const pending = this.save({ critical: true, delete: true, allowEmpty: true, label: '知识库清空全部' });
    this.ui.selectedNode = null;
    this.ui.selectedCard = null;
    this.render();
    const result = await pending;
    this.toast(result?.cloudOk === false ? '知识库已清空并保存在本机，云端同步稍后重试。' : '知识库已清空。');
  },

  /**
   * 启动时归一化：绝不注入默认/示例数据。
   * 之前这里在 raw 为空或数组全空时回退到 defaults()，正是「删空后示例又回来」的根源。
   */
  normalize(raw) {
    const base = this.emptyState();
    if (!raw || typeof raw !== 'object') return base;
    const meta = { ...(raw.meta || {}) };
    const nodes = Array.isArray(raw.nodes) ? raw.nodes.map(item => this.normalizeNode(item)).filter(Boolean) : [];
    const cards = Array.isArray(raw.cards) ? raw.cards.map(item => this.normalizeCard(item)).filter(Boolean) : [];
    const checks = Array.isArray(raw.checks) ? raw.checks.map(item => this.normalizeCheck(item)).filter(Boolean) : [];
    const manual = Array.isArray(raw.manual) ? raw.manual.map(item => this.normalizeManual(item)).filter(Boolean) : [];
    return {
      version: 1, nodes, cards, checks, manual,
      settings: { ...base.settings, ...(raw.settings || {}) },
      meta,
    };
  },

  normalizeNode(item) {
    if (!item || typeof item !== 'object') return null;
    const id = String(item.id || '').trim() || this.uid('N');
    return {
      id,
      parentId: item.parentId ? String(item.parentId) : null,
      title: String(item.title || '未命名知识点').trim(),
      type: ['level', 'module', 'topic'].includes(item.type) ? item.type : 'topic',
      tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
      goal: String(item.goal || ''),
      keyPoints: String(item.keyPoints || ''),
      aliases: Array.isArray(item.aliases) ? item.aliases.map(String) : [],
      review: String(item.review || ''),
      subject: String(item.subject || ''),
      edition: String(item.edition || ''),
      createdAt: String(item.createdAt || this.today()),
      updatedAt: String(item.updatedAt || this.today()),
    };
  },

  normalizeCard(item) {
    if (!item || typeof item !== 'object') return null;
    return {
      id: String(item.id || '').trim() || this.uid('C'),
      nodeId: String(item.nodeId || ''),
      type: this.CARD_TYPES.includes(item.type) ? item.type : '动作要领',
      title: String(item.title || '未命名卡片').trim(),
      body: String(item.body || '').slice(0, 12000),
      points: String(item.points || ''),
      tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
      favorite: Boolean(item.favorite),
      safety: String(item.safety || ''),
      source: String(item.source || '手动'),
      review: String(item.review || ''),
      createdAt: String(item.createdAt || this.today()),
      updatedAt: String(item.updatedAt || this.today()),
    };
  },

  normalizeCheck(item) {
    if (!item || typeof item !== 'object') return null;
    return {
      id: String(item.id || '').trim() || this.uid('K'),
      date: String(item.date || this.today()),
      targetType: item.targetType === 'player' ? 'player' : 'class',
      target: String(item.target || ''),
      item: String(item.item || ''),
      status: this.CHECK_STATUS.includes(item.status) ? item.status : '基本掌握',
      note: String(item.note || '').slice(0, 4000),
      createdAt: String(item.createdAt || this.today()),
    };
  },

  normalizeManual(item) {
    if (!item || typeof item !== 'object') return null;
    /* 类型白名单只做「英文/旧值 → 中文」归一化，未知类型原样保留，绝不丢条目或改写成要点 */
    const rawType = String(item.type || '').trim();
    const type = this.MANUAL_TYPE_ALIASES[rawType]
      || (this.MANUAL_TYPES.some(entry => entry.id === rawType) ? rawType : (rawType || '要点'));
    const progress = Math.max(0, Math.min(100, Number(item.progress) || 0));
    const legacyLines = String(item.content || '').split(/\r?\n/).filter(line => line.trim())
      .map(line => String(line).replace(/^\s*[-*]\s*\[[x ]\]\s*/i, '').replace(/^\s*[-*]\s*/, '').replace(/^\s*\d+[.、)]\s*/, '').trim())
      .filter(Boolean);
    const items = Array.isArray(item.items)
      ? item.items.map(entry => ({ text: String(entry?.text || '').slice(0, 500), done: Boolean(entry?.done) })).filter(entry => entry.text)
      : type === '清单' && legacyLines.length
        ? legacyLines.map((text, index) => ({ text, done: index < Math.round(progress / 100 * legacyLines.length) }))
        : null;
    const steps = Array.isArray(item.steps)
      ? item.steps.map(entry => ({ title: String(entry?.title || '').slice(0, 300), desc: String(entry?.desc || '').slice(0, 2000) })).filter(entry => entry.title)
      : type === '流程' && legacyLines.length
        ? legacyLines.map(line => {
          const parts = String(line).split(/[:：]/);
          return { title: parts.shift()?.trim() || '', desc: parts.join('：').trim() };
        }).filter(entry => entry.title)
        : null;
    const mappedCategory = this.MANUAL_CATEGORY_ALIASES[item.category] || item.category;
    return {
      id: String(item.id || '').trim() || this.uid('M'),
      title: String(item.title || '未命名资料').trim(),
      type,
      category: String(mappedCategory || this.MANUAL_CATEGORIES[0]),
      content: String(item.content || '').slice(0, 12000),
      progress,
      due: String(item.due || ''),
      favorite: Boolean(item.favorite),
      tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
      link: String(item.link || ''),
      subType: String(item.subType || (type === '计划/总结' ? '计划' : '')),
      term: String(item.term || ''),
      achievementCategory: this.ACHIEVEMENT_CATEGORIES.includes(item.achievementCategory) ? item.achievementCategory : '',
      level: this.ACHIEVEMENT_LEVELS.includes(item.level) ? item.level : '不分级',
      recordKind: item.recordKind === 'contact' ? 'contact' : item.recordKind === 'talk' ? 'talk' : '',
      recordDate: String(item.recordDate || ''),
      recordTarget: String(item.recordTarget || ''),
      recordClass: String(item.recordClass || ''),
      recordMethod: String(item.recordMethod || ''),
      recordLocation: String(item.recordLocation || ''),
      recordReason: String(item.recordReason || ''),
      recordAINotes: String(item.recordAINotes || ''),
      recordAttitude: String(item.recordAttitude || ''),
      recordTopic: String(item.recordTopic || ''),
      recordFollowup: String(item.recordFollowup || ''),
      achievementTime: String(item.achievementTime || ''),
      rank: String(item.rank || ''),
      issuer: String(item.issuer || ''),
      note: String(item.note || '').slice(0, 2000),
      image: String(item.image || ''),
      items,
      steps,
      createdAt: String(item.createdAt || this.today()),
      updatedAt: String(item.updatedAt || this.today()),
    };
  },

  /** 统计工作手册各类型数量，供读写诊断确认成果/文稿/流程等类型是否齐全 */
  manualTypeCounts(list = this.state?.manual || []) {
    return (Array.isArray(list) ? list : []).reduce((counts, item) => {
      const type = String(item?.type || '未知');
      counts[type] = (counts[type] || 0) + 1;
      return counts;
    }, {});
  },

  load() {
    if (typeof Store === 'undefined' || !Store || typeof Store.read !== 'function') {
      if (!this.state) this.state = this.emptyState();
      console.info('[体育知识库] 启动读取：Store 不可用，使用空状态（不注入示例、不自动恢复备份）');
      return this.state;
    }
    try {
      const raw = Store.read(this.STORAGE_KEY, null);
      this.state = this.normalize(raw);
      const rawCounts = raw && typeof raw === 'object'
        ? { nodes: raw.nodes?.length || 0, cards: raw.cards?.length || 0, manual: raw.manual?.length || 0 }
        : { nodes: 0, cards: 0, manual: 0 };
      console.info('[体育知识库] 启动读取', {
        key: this.STORAGE_KEY,
        rawCounts,
        renderedCounts: {
          nodes: this.state.nodes.length, cards: this.state.cards.length,
          manual: this.state.manual.length,
        },
        manualTypes: this.manualTypeCounts(this.state.manual),
        rev: this.state.meta?.rev || 0, updatedAt: this.state.meta?.updatedAt || '',
        deviceId: this.state.meta?.deviceId || '',
        emptyFlags: {
          nodesEmpty: this.state.nodes.length === 0,
          cardsEmpty: this.state.cards.length === 0,
          metaEmpty: !Object.keys(this.state.meta || {}).length,
        },
        clearedAt: this.state.meta?.clearedAt || 0,
        autoSeeded: false,
        autoRestored: false,
      });
      return this.state;
    } catch (error) {
      console.error('[体育知识库] 读取失败，使用当前缓存：', error);
      if (!this.state) this.state = this.emptyState();
      return this.state;
    }
  },

  /** 排障：打印 /api/data 请求与响应，确认问题在本地键、schema 映射还是前端读写 */
  async diagnoseSync() {
    const packed = this.compact();
    const report = {
      key: this.STORAGE_KEY,
      cloudKey: typeof CLOUD_KEYS !== 'undefined' && CLOUD_KEYS.includes(this.STORAGE_KEY),
      localOnly: typeof LOCAL_ONLY_KEYS !== 'undefined' && LOCAL_ONLY_KEYS.includes(this.STORAGE_KEY),
      storeReady: typeof Store !== 'undefined' ? Boolean(Store.ready) : false,
      local: {
        nodes: this.state.nodes.length,
        cards: this.state.cards.length,
        checks: this.state.checks.length,
        manual: this.state.manual.length,
        /* 按类型统计工作手册，便于确认「成果 / 文稿 / 流程」是否都完整保留 */
        manualTypes: this.manualTypeCounts(this.state.manual),
        rev: this.state.meta?.rev || 0,
        updatedAt: this.state.meta?.updatedAt || '',
        deviceId: this.state.meta?.deviceId || '',
        chars: JSON.stringify(packed).length,
      },
    };
    try {
      const url = `/api/data?op=inspect&key=${encodeURIComponent(this.STORAGE_KEY)}`;
      const headers = typeof Auth !== 'undefined' && Auth.getPassword()
        ? { 'X-Admin-Password': Auth.getPassword() } : {};
      const response = await fetch(url, { headers });
      report.request = { method: 'GET', url, headers: Object.keys(headers) };
      report.httpStatus = response.status;
      report.cloud = await response.json();
      console.info('[体育知识库] 同步诊断 /api/data 请求与响应：', report);
    } catch (error) {
      report.error = String(error);
      console.error('[体育知识库] 同步诊断失败（/api/data 请求异常）：', report);
    }
    return report;
  },

  compact() {
    const trim = text => String(text || '').slice(0, 12000);
    return {
      version: 1,
      nodes: this.state.nodes.map(node => ({
        ...node,
        goal: trim(node.goal), keyPoints: trim(node.keyPoints),
      })),
      cards: this.state.cards.map(card => ({
        ...card, body: trim(card.body), safety: trim(card.safety),
      })),
      checks: this.state.checks.map(check => ({ ...check, note: trim(check.note) })),
      manual: this.state.manual.map(item => ({ ...item, content: trim(item.content) })),
      settings: this.state.settings || {},
      meta: this.state.meta || {},
    };
  },

  /**
   * 持久化知识库。
   * 删除类操作必须传 { critical: true, delete: true }：
   * 走 writeCritical（云端确认前持续上锁）+ 短时删除保护，防止旧快照回灌。
   */
  save(options = {}) {
    try {
      if (!this.state) return false;
      if (typeof Store === 'undefined' || !Store || typeof Store.write !== 'function') return false;
      const isDelete = options.delete === true;
      const allEmpty = !this.state.nodes.length && !this.state.cards.length
        && !this.state.checks.length && !this.state.manual.length;
      /* ✅ 删空最后一条时落短时清空标记（10 分钟）；期间不注入示例、不恢复备份 */
      if (isDelete && allEmpty) {
        this.state.meta = { ...(this.state.meta || {}), clearedAt: this.state.meta?.clearedAt || Date.now() };
      }
      /* ✅ 用户新建了有效资料：解除清空标记，恢复正常保存/同步 */
      let clearedAtRestored = false;
      if (!isDelete && !allEmpty && this.state.meta?.clearedAt) {
        delete this.state.meta.clearedAt;
        clearedAtRestored = true;
      }
      /* 🆕 版本仲裁：仅用户实际编辑保存时递增 rev / updatedAt / deviceId；
         切换 tab 等非内容保存传 { bump: false }，避免无谓推高版本。 */
      const bumpedMeta = options.bump === false ? { ...(this.state.meta || {}) } : this.bumpMeta();
      const packed = this.compact();
      const chars = JSON.stringify(packed).length;
      const detail = `${this.state.nodes.length} 节点 / ${this.state.cards.length} 卡片 / `
        + `${this.state.checks.length} 抽查 / ${this.state.manual.length} 手册，JSON 约 ${chars} 字符`;
      console.info(`[体育知识库] 保存 payload 明细：${detail}`, {
        manualTypes: this.manualTypeCounts(packed.manual),
        rev: bumpedMeta.rev, updatedAt: bumpedMeta.updatedAt, deviceId: bumpedMeta.deviceId,
        emptyFlags: {
          nodesEmpty: !packed.nodes.length, cardsEmpty: !packed.cards.length,
          metaEmpty: !Object.keys(packed.meta || {}).length,
        },
        fields: Object.keys(packed),
      });

      if (options.critical && typeof Store.writeCritical === 'function') {
        /* 删除一律显式 allowEmpty：删空最后一条时不能被空数据保护拦下 */
        const result = Store.writeCritical(this.STORAGE_KEY, packed, {
          label: options.label || '体育知识库',
          allowEmpty: isDelete || allEmpty || options.allowEmpty === true,
        });
        /* 必须在 write() 之后设标记：write() 会清掉旧的 clear/delete 标记 */
        if (isDelete && typeof Store.markDeletePending === 'function') {
          Store.markDeletePending(this.STORAGE_KEY, options.label || '体育知识库删除');
        }
        console.info(`[体育知识库] 已写入 Store(${this.STORAGE_KEY})（强一致）：${detail}；等待 /api/data POST 确认`);
        /* 删除返回 Promise，调用方可等待云端确认；普通保存保持同步 boolean */
        return Promise.resolve(result).then(confirmation => {
          const cloudOk = confirmation?.ok !== false;
          if (confirmation?.ok === false && confirmation.adminRequired) {
            console.warn('[体育知识库] 当前游客态：删除只保存在本机，登录后由 Store 补传云端');
          }
          if (isDelete && cloudOk) {
            if (typeof Store.confirmDeletePending === 'function') Store.confirmDeletePending(this.STORAGE_KEY);
            if (allEmpty) {
              if (typeof Store.markCleared === 'function') Store.markCleared(this.STORAGE_KEY, this.state.meta.clearedAt);
              if (typeof Store.clearKeyResidue === 'function') Store.clearKeyResidue(this.STORAGE_KEY);
            }
          }
          if (clearedAtRestored && cloudOk && typeof Store.unmarkCleared === 'function') {
            Store.unmarkCleared(this.STORAGE_KEY);
            console.info(`[体育知识库] 已新建资料，清除清空标记 ${this.STORAGE_KEY}`);
          }
          if (isDelete) {
            console.info(`[体育知识库] 删除结果已${cloudOk ? '云端确认' : '保留在本机待补传'}：${detail}`
              + `${allEmpty ? `，永久清空标记 ${new Date(this.state.meta.clearedAt).toISOString()}` : ''}`);
          }
          return { local: true, cloudOk, confirmation };
        }).catch(error => {
          console.warn('[体育知识库] 删除写入确认异常：', error);
          return { local: true, cloudOk: false, error };
        });
      } else {
        Store.write(this.STORAGE_KEY, packed);
        if (clearedAtRestored && typeof Store.unmarkCleared === 'function') Store.unmarkCleared(this.STORAGE_KEY);
        console.info(`[体育知识库] 已写入 Store(${this.STORAGE_KEY})：${detail}；云端同步由 Store 自动推送`);
      }
      return true;
    } catch (error) {
      console.error('[体育知识库] 保存失败：', error);
      this.toast('已保存在本机，云端同步稍后自动重试。', 'error');
      return false;
    }
  },

  async saveCritical() {
    try {
      if (typeof Store === 'undefined' || !Store || typeof Store.writeCritical !== 'function') {
        return { ok: this.save(), localSaved: true };
      }
      const result = await Store.writeCritical(this.STORAGE_KEY, this.compact(), { label: '体育知识库' });
      if (!result?.ok) this.toast('已保存到本机，云端同步稍后自动重试。', 'error');
      return result || { ok: false };
    } catch (error) {
      console.error('[体育知识库] 强一致保存失败：', error);
      return { ok: false, error: error?.message || String(error) };
    }
  },

  bindStoreSync() {
    if (typeof this._unbindStoreSync === 'function') this._unbindStoreSync();
    if (typeof window === 'undefined') return;
    const refresh = event => {
      const changed = event?.detail?.changed;
      if (Array.isArray(changed) && changed.length && !changed.includes(this.STORAGE_KEY)) return;
      if (this.ui.streaming) return;
      const before = JSON.stringify(this.state);
      const next = this.load();
      if (JSON.stringify(next) === before) return;
      this.initCollapseState(false);
      this.render();
      console.log('[体育知识库] 已按云端同步刷新');
    };
    const onSync = event => refresh(event);
    const onRecovered = event => {
      refresh(event);
      this.toast('已从云端恢复体育知识库数据。');
    };
    window.addEventListener('store:sync', onSync);
    window.addEventListener('store:recovered', onRecovered);
    const dispose = (typeof Store !== 'undefined' && typeof Store.onReady === 'function')
      ? Store.onReady(() => refresh({ detail: { changed: [this.STORAGE_KEY], reason: 'onReady' } })) : null;
    this._unbindStoreSync = () => {
      window.removeEventListener('store:sync', onSync);
      window.removeEventListener('store:recovered', onRecovered);
      if (typeof dispose === 'function') dispose();
    };
  },

  /* ============================ 页面骨架 ============================ */

  init() {
    if (typeof Layout === 'undefined') throw new Error('Layout 未加载');
    Layout.init('knowledge-base', '体育知识库', '体育知识库');
    this.load();
    this.initCollapseState(true);
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const tab = params.get('tab');
      if (this.TABS.some(item => item.id === tab)) this.ui.tab = tab;
      const query = String(params.get('q') || '').trim();
      if (query) {
        this.ui.search = query;
        this.ui.cardSearch = query;
        this.ui.manualSearch = query;
      }
    }
    this.render();
    this.bindStoreSync();
  },

  captureTreeScroll() {
    if (typeof document === 'undefined') return this.ui.treeScrollTop || 0;
    const tree = document.getElementById('kbTree');
    if (!tree) return this.ui.treeScrollTop || 0;
    this.ui.treeScrollTop = Number(tree.scrollTop) || 0;
    return this.ui.treeScrollTop;
  },

  restoreTreeScroll(scrollTop = this.ui.treeScrollTop || 0) {
    if (typeof document === 'undefined') return;
    const tree = document.getElementById('kbTree');
    if (!tree) return;
    const pending = this._pendingScrollToNode;
    if (pending) {
      const row = this.findTreeRow(tree, pending);
      if (row) this.scrollRowIntoTreeView(row, tree);
      this._pendingScrollToNode = null;
      this.ui.treeScrollTop = tree.scrollTop;
      return;
    }
    tree.scrollTop = Number(scrollTop) || 0;
    this.ui.treeScrollTop = tree.scrollTop;
  },

  scrollRowIntoTreeView(row, tree) {
    const rowRect = row.getBoundingClientRect();
    const treeRect = tree.getBoundingClientRect();
    if (rowRect.top < treeRect.top) tree.scrollTop -= treeRect.top - rowRect.top;
    else if (rowRect.bottom > treeRect.bottom) tree.scrollTop += rowRect.bottom - treeRect.bottom;
  },

  findTreeRow(tree, id) {
    if (!tree || !id) return null;
    return Array.from(tree.querySelectorAll('.kb-tree-row')).find(row => row.dataset.nodeId === id) || null;
  },

  selectNodeLocally(id, options = {}) {
    const node = this.state.nodes.find(item => item.id === id);
    if (!node) return;
    this.ui.selectedNode = id;
    const tree = typeof document !== 'undefined' ? document.getElementById('kbTree') : null;
    if (tree) {
      tree.querySelectorAll('.kb-tree-row').forEach(row => row.classList.toggle('active', row.dataset.nodeId === id));
      if (options.toggle && this.ui.tag === '全部' && this.childrenOf(id).length) {
        this.ui.expanded[id] = !this.isExpanded(id);
        this.updateTreeBranch(id);
      }
    } else if (options.toggle && this.childrenOf(id).length) {
      this.ui.expanded[id] = !this.isExpanded(id);
    }
    this.updateDetailPanel();
    if (options.closeMobileTree !== false) this.closeMobileTree();
  },

  /** 手机端知识体系树：点顶部按钮展开，选中节点后自动收起 */
  toggleMobileTree() {
    if (typeof document === 'undefined') return;
    const page = document.querySelector('.kb-page');
    if (!page) return;
    const open = !page.classList.contains('mobile-tree-open');
    page.classList.toggle('mobile-tree-open', open);
    const button = page.querySelector('.kb-mobile-tree-toggle');
    if (button) button.setAttribute('aria-expanded', open ? 'true' : 'false');
  },

  closeMobileTree() {
    if (typeof document === 'undefined') return;
    const page = document.querySelector('.kb-page');
    if (!page) return;
    page.classList.remove('mobile-tree-open');
    const button = page.querySelector('.kb-mobile-tree-toggle');
    if (button) button.setAttribute('aria-expanded', 'false');
  },

  updateDetailPanel() {
    if (typeof document === 'undefined') return;
    const detail = document.querySelector('.kb-detail');
    if (!detail) return;
    const node = this.selectedNode();
    detail.innerHTML = node ? this.renderNodeDetail(node) : '<div class="kb-empty">暂无知识点</div>';
  },

  updateTreeBranch(nodeId) {
    if (typeof document === 'undefined') return;
    const tree = document.getElementById('kbTree');
    const row = this.findTreeRow(tree, nodeId);
    const wrapper = row?.closest('.kb-tree-node');
    if (!tree || !row || !wrapper) return;
    const visible = this.visibleNodeIds();
    const children = this.childrenOf(nodeId).filter(item => !visible || visible.has(item.id));
    const expanded = this.isExpanded(nodeId);
    const caret = row.querySelector('[data-tree-caret]');
    if (caret) caret.textContent = children.length ? (expanded ? '▾' : '▸') : '·';
    const oldChildren = Array.from(wrapper.children).find(child => child.classList.contains('kb-tree-children'));
    if (oldChildren) oldChildren.remove();
    if (!expanded || !children.length) return;
    const padding = parseInt(row.style.paddingLeft || '8', 10);
    const depth = Number.isFinite(padding) ? Math.max(0, Math.round((padding - 8) / 10)) : 0;
    const holder = document.createElement('div');
    holder.className = 'kb-tree-children';
    holder.innerHTML = this.treeHTML(nodeId, depth + 1);
    wrapper.appendChild(holder);
  },

  renderHeaderActions() {
    const isManual = this.ui.tab === 'manual';
    const canCreateCard = this.ui.tab === 'system' || this.ui.tab === 'cards';
    const createButton = isManual
      ? this.manualNewMenuHTML()
      : canCreateCard
        ? '<button type="button" class="kb-btn primary" onclick="SportsKB.openCardModal()">＋ 新建卡片</button>'
        : '';
    return `
      <div class="kb-header-actions">
        <button type="button" class="kb-btn" data-action="global-search">🔍 <span>搜索</span></button>
        <div class="kb-dropdown-wrap">
          <button type="button" class="kb-btn" onclick="SportsKB.toggleDropdown('kbBuildMenu', event)">搭建体系 ⌄</button>
          <div class="kb-dropdown" id="kbBuildMenu">
            <button class="kb-menu-item" onclick="SportsKB.openAddRootModal()">📋 粘贴目录大纲</button>
            <button class="kb-menu-item" onclick="SportsKB.openAISystemModal()">✨ 从资料生成体系（AI）</button>
            <button class="kb-menu-item" onclick="SportsKB.aiOrganizeCards()">🗂️ 从资料里提炼卡片（AI）</button>
            <button class="kb-menu-item" onclick="document.getElementById('kbImportFile').click()">📥 导入知识包 JSON</button>
            <button class="kb-menu-item" onclick="SportsKB.exportPackage()">📤 导出整个知识库</button>
            <button class="kb-menu-item" data-admin-only onclick="SportsKB.loadSampleData()">📚 载入示例资料</button>
            <button class="kb-menu-item" data-admin-only onclick="SportsKB.clearAll()">🗑️ 清空整个知识库</button>
          </div>
        </div>
        <button type="button" class="kb-btn" onclick="document.getElementById('kbImportFile').click()">导入</button>
        <button type="button" class="kb-btn" onclick="SportsKB.exportPackage()">导出</button>
        ${createButton}
        <button type="button" class="kb-btn ghost" onclick="SportsKB.toggleFullscreen()" title="全屏">⛶</button>
        <input type="file" id="kbImportFile" accept="application/json,.json" hidden onchange="SportsKB.importPackage(event)">
      </div>`;
  },

  manualNewMenuHTML() {
    const item = type => `<button type="button" class="kb-menu-item kb-new-menu-item" data-type="${this.escapeHTML(type.id)}"
      onclick="SportsKB.chooseManualType('${this.escapeHTML(type.id)}')">
      <span class="kb-new-dot" style="background:${this.escapeHTML(type.color)}"></span>
      <span class="kb-new-menu-text"><b>${this.escapeHTML(type.label)}</b><small>${this.escapeHTML(type.hint)}</small></span>
    </button>`;
    const byId = id => this.MANUAL_TYPES.find(type => type.id === id);
    return `<div class="kb-dropdown-wrap">
      <button type="button" class="kb-btn primary" onclick="SportsKB.toggleDropdown('kbNewMenu', event)">＋ 新建 ▾</button>
      <div class="kb-dropdown kb-new-menu" id="kbNewMenu">
        <div class="kb-menu-group-title">基础类型</div>
        ${this.MANUAL_BASIC_TYPES.map(id => item(byId(id))).join('')}
        <div class="kb-menu-divider"></div>
        <div class="kb-menu-group-title">专项记录</div>
        ${this.MANUAL_SPECIAL_TYPES.map(id => item(byId(id))).join('')}
      </div>
    </div>`;
  },

  render() {
    if (typeof document === 'undefined') return;
    const host = document.getElementById('page-content');
    if (!host) return;
    const savedScrollTop = this.captureTreeScroll();
    host.innerHTML = `
      <div class="kb-page">
        <div class="kb-header">
          <div>
            <h1>体育知识库</h1>
            <p>动作技术、体能、体测、校队训练、教研与安全资料</p>
          </div>
          ${this.renderHeaderActions()}
        </div>
        ${this.renderTabs()}
        <div id="kbTabContent">${this.renderContent()}</div>
      </div>`;
    document.addEventListener('click', this._closeDropdowns ||= event => {
      if (!event.target.closest('.kb-dropdown-wrap')) this.closeDropdowns();
    });
    this.bindMenuEvents();
    this.bindTreeEvents();
    this.restoreTreeScroll(savedScrollTop);
  },

  renderTabs() {
    return `<div class="kb-tabs">${this.TABS.map(tab => `
      <button type="button" class="kb-tab${tab.id === this.ui.tab ? ' active' : ''}"
              data-tab="${tab.id}" onclick="SportsKB.setTab('${tab.id}')">
        <span>${tab.icon}</span><span>${tab.label}</span>
      </button>`).join('')}</div>`;
  },

  renderContent() {
    switch (this.ui.tab) {
      case 'cards': return this.renderCards();
      case 'mastery': return this.renderMastery();
      case 'manual': return this.renderManual();
      default: return this.renderSystem();
    }
  },

  setTab(tab) {
    this.ui.tab = tab;
    this.state.settings.lastTab = tab;
    this.save({ bump: false });
    document.querySelectorAll('.kb-tab').forEach(node => node.classList.toggle('active', node.dataset.tab === tab));
    const header = document.querySelector('.kb-header-actions');
    if (header) header.innerHTML = this.renderHeaderActions();
    const host = document.getElementById('kbTabContent');
    if (host) host.innerHTML = this.renderContent();
    this.closeDropdowns();
    this.bindTreeEvents();
    this.focusSearch();
  },

  focusSearch() {
    const input = document.getElementById('kbSearch') || document.getElementById('kbCardSearch') || document.getElementById('kbManualSearch');
    if (input) { input.focus(); input.select(); }
  },

  openGlobalSearch() {
    const body = `
      <div class="kb-global-search">
        <input id="kbGlobalSearchInput" type="text" placeholder="搜索知识点、知识卡片、工作手册"
               oninput="SportsKB.renderGlobalSearchResults()">
        <div id="kbGlobalSearchResults" class="kb-global-results"></div>
      </div>`;
    showModal('搜索知识库', body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">关闭</button>`, 'kb-modal kb-global-search-modal');
    this.renderGlobalSearchResults();
    setTimeout(() => document.getElementById('kbGlobalSearchInput')?.focus(), 0);
  },

  renderGlobalSearchResults() {
    const host = document.getElementById('kbGlobalSearchResults');
    if (!host) return;
    const query = String(document.getElementById('kbGlobalSearchInput')?.value || '').trim().toLowerCase();
    if (!query) {
      host.innerHTML = '<div class="kb-global-empty">输入关键词，搜索知识点、知识卡片与工作手册。</div>';
      return;
    }
    const matches = text => String(text || '').toLowerCase().includes(query);
    const nodes = this.state.nodes.filter(node =>
      matches([node.title, node.goal, node.keyPoints, ...(node.tags || [])].join(' '))).slice(0, 8);
    const cards = this.state.cards.filter(card =>
      matches([card.title, card.body, card.type, ...(card.tags || [])].join(' '))).slice(0, 8);
    const manuals = (Array.isArray(this.state.manual) ? this.state.manual : []).filter(item =>
      matches([item.title, item.body, item.type, item.category].join(' '))).slice(0, 8);
    const group = (label, list, kind) => list.length
      ? `<div class="kb-global-group"><h4>${label}</h4>${list.map(item => `
          <button type="button" class="kb-global-item" onclick="SportsKB.jumpToSearchResult('${kind}', '${item.id}', this)">
            <span>${this.escapeHTML(item.title || '未命名')}</span><span>→</span>
          </button>`).join('')}</div>`
      : '';
    host.innerHTML = group('知识点', nodes, 'node') + group('知识卡片', cards, 'card') + group('工作手册', manuals, 'manual')
      || '<div class="kb-global-empty">没有匹配结果。</div>';
  },

  jumpToSearchResult(kind, id, button) {
    if (button) closeModal(button);
    const item = kind === 'node'
      ? this.state.nodes.find(node => node.id === id)
      : kind === 'card'
        ? this.state.cards.find(card => card.id === id)
        : (this.state.manual || []).find(node => node.id === id);
    if (!item) return;
    const query = String(item.title || '').slice(0, 40);
    if (kind === 'node') {
      this.ui.tab = 'system';
      this.ui.search = query;
      this.ui.selectedNode = id;
    } else if (kind === 'card') {
      this.ui.tab = 'cards';
      this.ui.cardSearch = query;
    } else {
      this.ui.tab = 'manual';
      this.ui.manualSearch = query;
    }
    this.render();
  },

  toggleFullscreen() {
    const page = document.querySelector('.kb-page');
    if (!page) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else page.requestFullscreen?.();
  },

  toggleDropdown(id, event) {
    if (event) event.stopPropagation();
    const node = document.getElementById(id);
    const wasOpen = node?.classList.contains('open');
    this.closeDropdowns();
    if (node && !wasOpen) node.classList.add('open');
  },

  closeDropdowns() {
    document.querySelectorAll('.kb-dropdown.open').forEach(node => node.classList.remove('open'));
  },

  bindMenuEvents() {
    if (this._menuEventsBound || typeof document === 'undefined') return;
    this._menuEventsBound = true;
    document.addEventListener('click', event => {
      const searchAction = event.target.closest('[data-action="global-search"]');
      if (searchAction) {
        event.preventDefault();
        console.log('[体育知识库] 顶部搜索按钮触发');
        this.openGlobalSearch();
        return;
      }
      const action = event.target.closest('.kb-node-menu-list [data-action]');
      if (action) {
        event.preventDefault();
        event.stopPropagation();
        this.handleNodeMenuAction(action.dataset.action, action.dataset.nodeId);
        return;
      }
      if (this._nodeMenu && !event.target.closest('.kb-node-menu-popover') && !event.target.closest('.node-more')) {
        this.closeNodeMenu();
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      this.closeNodeMenu();
      this.closeDropdowns();
    });
  },

  bindTreeEvents() {
    if (typeof document === 'undefined') return;
    if (this._treeEl && this._treeHandler) this._treeEl.removeEventListener('click', this._treeHandler);
    const tree = document.getElementById('kbTree');
    if (!tree) { this._treeEl = null; this._treeHandler = null; return; }
    this._treeHandler = event => {
      const more = event.target.closest('.node-more');
      if (more) {
        event.preventDefault();
        event.stopPropagation();
        this.openNodeMenu(more.dataset.nodeId, more);
        return;
      }
      const row = event.target.closest('.kb-tree-row');
      if (!row) return;
      const id = row.dataset.nodeId;
      const toggleHit = Boolean(event.target.closest('[data-tree-caret], .kb-tree-title'));
      this.selectNodeLocally(id, { toggle: toggleHit });
    };
    tree.addEventListener('click', this._treeHandler);
    this._treeEl = tree;
  },

  initCollapseState(force = false) {
    if (force || !this._collapseReady) {
      this.ui.expanded = {};
      this.state.nodes.forEach(node => {
        this.ui.expanded[node.id] = !node.parentId;
      });
      this._collapseReady = true;
      return;
    }
    this.state.nodes.forEach(node => {
      if (!(node.id in this.ui.expanded)) this.ui.expanded[node.id] = false;
    });
  },

  isExpanded(nodeId) {
    return Boolean(this.ui.expanded[nodeId]);
  },

  toggleNode(nodeId, shouldRender = true) {
    this.ui.expanded[nodeId] = !this.isExpanded(nodeId);
    if (shouldRender) this.render();
  },

  expandAll() {
    this.state.nodes.forEach(node => { this.ui.expanded[node.id] = true; });
    this.render();
  },

  collapseAll() {
    this.state.nodes.forEach(node => { this.ui.expanded[node.id] = false; });
    this.render();
  },

  closeNodeMenu() {
    if (this._nodeMenu?.popover) this._nodeMenu.popover.remove();
    this._nodeMenu = null;
  },

  /* ============================ 知识体系 ============================ */

  matchesNode(node) {
    const query = String(this.ui.search || '').trim().toLowerCase();
    const tagOk = this.ui.tag === '全部' || (node.tags || []).includes(this.ui.tag);
    if (!tagOk) return false;
    if (!query) return true;
    return [node.title, node.goal, node.keyPoints, ...(node.aliases || []), ...(node.tags || [])]
      .join(' ').toLowerCase().includes(query);
  },

  visibleNodeIds() {
    if (!this.ui.search && this.ui.tag === '全部') return null;
    const ids = new Set();
    const byId = new Map(this.state.nodes.map(node => [node.id, node]));
    const tagFiltered = this.ui.tag !== '全部';
    this.state.nodes.forEach(node => {
      if (!this.matchesNode(node)) return;
      ids.add(node.id);
      if (tagFiltered) return;
      let parent = byId.get(node.parentId);
      while (parent) { ids.add(parent.id); parent = byId.get(parent.parentId); }
    });
    return ids;
  },

  selectedNode() {
    const nodes = this.state.nodes;
    let node = nodes.find(item => item.id === this.ui.selectedNode);
    if (!node) node = nodes.find(item => item.id === 'kb-l2-volleyball') || nodes[0];
    if (!node) return null;
    const visible = this.visibleNodeIds();
    if (visible && !visible.has(node.id)) {
      const first = nodes.find(item => visible.has(item.id));
      if (first) { this.ui.selectedNode = first.id; node = first; }
    }
    return node;
  },

  childrenOf(parentId) {
    return this.state.nodes.filter(node => node.parentId === parentId);
  },

  breadcrumb(node) {
    const byId = new Map(this.state.nodes.map(item => [item.id, item]));
    const parts = [];
    let current = node;
    while (current) {
      parts.unshift(current.title);
      current = byId.get(current.parentId);
    }
    return parts.join(' / ');
  },

  descendantIds(nodeId) {
    const ids = new Set([nodeId]);
    let changed = true;
    while (changed) {
      changed = false;
      this.state.nodes.forEach(node => {
        if (node.parentId && ids.has(node.parentId) && !ids.has(node.id)) {
          ids.add(node.id); changed = true;
        }
      });
    }
    return ids;
  },

  nodeStats(nodeId) {
    const ids = this.descendantIds(nodeId);
    const descendants = this.state.nodes.filter(node => ids.has(node.id) && node.id !== nodeId);
    const direct = this.childrenOf(nodeId).length;
    const cards = this.state.cards.filter(card => ids.has(card.nodeId)).length;
    const node = this.state.nodes.find(item => item.id === nodeId);
    const keywords = [node?.title || '', ...(node?.aliases || [])].filter(Boolean);
    let fitness = 0;
    try {
      const records = typeof DB !== 'undefined' && typeof DB.getFitnessRecords === 'function' ? DB.getFitnessRecords() : [];
      fitness = records.filter(record => keywords.some(word => String(record.testType || '').includes(word) || String(record.item || '').includes(word))).length;
    } catch (error) { /* 只读数据失败不影响知识库 */ }
    let team = 0;
    try {
      const raw = (typeof Store !== 'undefined' && typeof Store.read === 'function')
        ? (Store.read('pe_team_training_v1', {}) || {}) : {};
      const players = Array.isArray(raw.players) ? raw.players : [];
      team = players.reduce((sum, player) => sum + (Array.isArray(player.records) ? player.records.length : 0), 0);
    } catch (error) { /* 忽略 */ }
    return { direct, descendants: descendants.length, cards, fitness, team };
  },

  renderSystem() {
    const node = this.selectedNode();
    return `
      <div class="kb-layout">
        <section class="kb-panel">
          <div class="kb-panel-head">
            <h2>知识体系</h2>
            <button class="kb-btn small" onclick="SportsKB.openAddRootModal()">＋ 新建一册</button>
            <button type="button" class="kb-btn small kb-mobile-tree-toggle" onclick="SportsKB.toggleMobileTree()">🌳 知识体系 ▾</button>
          </div>
          <div class="kb-panel-body kb-tree-panel-body">
            <div class="kb-search"><span>🔍</span><input id="kbSearch" value="${this.escapeHTML(this.ui.search)}"
              placeholder="搜知识点、卡片内容" oninput="SportsKB.updateSearch('search', this.value)"></div>
            <div class="kb-tag-row">
              ${this.NODE_TAGS.map(tag => {
                const meta = this.TAG_META[tag] || { slug: 'all' };
                return `<button class="kb-tag-filter tag-${meta.slug}${tag === this.ui.tag ? ' active' : ''}" data-tag="${this.escapeHTML(tag)}"
                        onclick="SportsKB.setTag('${this.escapeHTML(tag)}')"><span class="kb-tag-dot"></span>${this.escapeHTML(tag)}</button>`;
              }).join('')}
            </div>
            <div class="kb-tree" id="kbTree">${this.treeHTML(null, 0) || '<div class="kb-tree-empty">没有匹配的知识点</div>'}</div>
            <div class="kb-tree-footer">
              <button class="kb-btn small" onclick="SportsKB.openAddRootModal()">＋ 新建一册 / 一个模块</button>
              <div class="kb-tree-footer-actions">
                <button class="kb-tree-action" onclick="SportsKB.expandAll()">展开</button>
                <button class="kb-tree-action" onclick="SportsKB.collapseAll()">收起</button>
                <span class="kb-tree-count-text">${this.state.nodes.length} 个节点</span>
              </div>
            </div>
          </div>
        </section>
        <section class="kb-panel kb-detail">${node ? this.renderNodeDetail(node) : '<div class="kb-empty">暂无知识点</div>'}</section>
      </div>`;
  },

  treeHTML(parentId, depth) {
    const visible = this.visibleNodeIds();
    const flat = this.ui.tag !== '全部';
    const list = flat
      ? this.state.nodes.filter(node => visible.has(node.id))
      : this.childrenOf(parentId).filter(node => !visible || visible.has(node.id));
    return list
      .map(node => {
        const children = flat ? [] : this.childrenOf(node.id).filter(item => !visible || visible.has(item.id));
        const expanded = this.isExpanded(node.id);
        const active = this.ui.selectedNode === node.id;
        const stats = this.nodeStats(node.id);
        return `<div class="kb-tree-node">
          <div class="kb-tree-row${active ? ' active' : ''}" data-node-id="${node.id}" style="padding-left:${8 + depth * 10}px">
            <span class="kb-tree-caret" data-tree-caret="${node.id}">${children.length ? (expanded ? '▾' : '▸') : '·'}</span>
            <span class="kb-tree-tag-badges">${this.tagBadges(node.tags)}</span>
            <span class="kb-tree-title" title="${this.escapeHTML(node.title)}">${this.escapeHTML(node.title)}</span>
            <span class="kb-tree-count">${stats.cards || ''}</span>
            <button class="kb-tree-more node-more" data-node-id="${node.id}" title="节点操作" aria-label="节点操作">⋯</button>
          </div>
          ${expanded && children.length ? `<div class="kb-tree-children">${this.treeHTML(node.id, depth + 1)}</div>` : ''}
        </div>`;
      }).join('');
  },

  renderNodeDetail(node) {
    const stats = this.nodeStats(node.id);
    const children = this.childrenOf(node.id);
    const cards = this.state.cards.filter(card => card.nodeId === node.id);
    return `
      <div class="kb-detail-head">
        <div>
          <div class="kb-crumb">${this.escapeHTML(this.breadcrumb(node))}</div>
          <h2>${this.escapeHTML(node.title)}</h2>
          ${node.subject || node.edition ? `<div class="kb-node-meta">${node.subject ? `<span>学科：${this.escapeHTML(node.subject)}</span>` : ''}${node.edition ? `<span>教材版本：${this.escapeHTML(node.edition)}</span>` : ''}</div>` : ''}
          <div class="kb-tree-tag-badges detail">${this.tagBadges(node.tags, 6)}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <button class="kb-btn small" onclick="SportsKB.openNodeModal('edit', '${node.id}')">✏️ 属性</button>
          <div class="kb-dropdown-wrap">
            <button class="kb-btn small" onclick="SportsKB.toggleDropdown('kbNodeMenu', event)">⋯</button>
            ${this.nodeMenuHTML(node.id)}
          </div>
        </div>
      </div>
      <div class="kb-goal"><strong>学习目标：</strong>${this.escapeHTML(node.goal || '[待核对] 暂未填写学习目标。')}
        ${node.keyPoints ? `<br><strong>重 / 难点：</strong>${this.escapeHTML(node.keyPoints)}` : ''}
        ${node.review ? `<br><span class="kb-badge orange">${this.escapeHTML(node.review)}</span>` : ''}</div>
      <div class="kb-stats">
        <div class="kb-stat"><div class="kb-stat-label">下级数</div><div class="kb-stat-value">${stats.direct}</div></div>
        <div class="kb-stat"><div class="kb-stat-label">知识点数</div><div class="kb-stat-value">${stats.descendants}</div></div>
        <div class="kb-stat"><div class="kb-stat-label">知识卡片</div><div class="kb-stat-value">${stats.cards}</div></div>
        <div class="kb-stat"><div class="kb-stat-label">关联数据</div><div class="kb-stat-value">${stats.fitness + stats.team}<small> 条</small></div></div>
      </div>
      <div class="kb-toolbar">
        <button class="kb-btn small primary" onclick="SportsKB.openCardModal(null, '${node.id}')">＋ 新建卡片</button>
        <button class="kb-btn small" onclick="SportsKB.aiOrganizeCards('${node.id}')">✨ AI 整理卡片</button>
        <button class="kb-btn small" onclick="SportsKB.openBatchImportCards('${node.id}')">批量导入</button>
        <button class="kb-btn small" onclick="SportsKB.generatePracticeAdviceForNode('${node.id}')">生成练习建议</button>
        <span class="kb-toolbar-spacer"></span>
        <button class="kb-btn small" onclick="SportsKB.cardAction('lesson', null, '${node.id}')">拿去备课</button>
        <button class="kb-btn small" onclick="SportsKB.printCards()">知识清单</button>
      </div>
      <div class="kb-section">
        <div class="kb-section-title"><span>下级知识点</span><button class="kb-btn small" onclick="SportsKB.openAddChildModal('${node.id}')">＋ 添加</button></div>
        ${children.length ? children.map(child => {
          const childStats = this.nodeStats(child.id);
          return `<div class="kb-row" onclick="SportsKB.selectNode('${child.id}')" style="cursor:pointer;">
            <div class="kb-row-main"><div class="kb-row-title">${this.escapeHTML(child.title)}</div>
              <div class="kb-row-meta">${childStats.descendants} 个知识点 · ${childStats.cards} 张卡片</div></div>
            <span class="kb-tree-tag-badges">${this.tagBadges(child.tags, 2)}</span>
          </div>`;
        }).join('') : '<div class="kb-empty">暂无下级知识点</div>'}
      </div>
      <div class="kb-section">
        <div class="kb-section-title"><span>知识卡片</span><span>共 ${cards.length} 张</span></div>
        ${cards.length ? cards.slice(0, 8).map(card => `
          <div class="kb-row" onclick="SportsKB.openCard('${card.id}')" style="cursor:pointer;">
            <div class="kb-row-main"><div class="kb-row-title">${this.escapeHTML(card.title)}</div>
              <div class="kb-row-meta">${this.escapeHTML(card.type)}</div></div>
            <span class="kb-row-status">${card.favorite ? '★' : ''}</span>
          </div>`).join('') : '<div class="kb-empty">该知识点还没有卡片，可点击上方新建。</div>'}
      </div>`;
  },

  nodeMenuHTML(nodeId, id = 'kbNodeMenu') {
    const item = (action, label, className = '') =>
      `<button type="button" class="kb-menu-item ${className}" data-action="${action}" data-node-id="${this.escapeHTML(nodeId)}">${label}</button>`;
    return `<div class="kb-dropdown kb-node-menu-list" id="${id}" data-node-id="${this.escapeHTML(nodeId)}">
      ${item('child', '＋ 添加下级')}
      ${item('sibling', '＋ 在后面添加同级')}
      ${item('edit', '✏️ 属性（学习要求、重难点、别名）')}
      ${item('up', '↑ 上移')}
      ${item('down', '↓ 下移')}
      ${item('demote', '↳ 降一级（放进上一条里面）')}
      ${item('promote', '↤ 升一级')}
      ${item('move', '⇄ 移动到…')}
      ${item('print', '🖨️ 打印知识清单')}
      ${item('export', '📤 导出这一部分（知识包）')}
      ${item('delete', '🗑️ 删除', 'danger')}
    </div>`;
  },

  selectNode(id) {
    this.selectNodeLocally(id);
  },

  setTag(tag) {
    this.ui.tag = tag;
    this.render();
  },

  updateSearch(field, value) {
    this.ui[field] = String(value || '');
    clearTimeout(this._searchTimer);
    this._searchTimer = setTimeout(() => {
      if (field === 'search' && this.ui.tab === 'system') {
        this.refreshTreeForSearch();
        return;
      }
      const inputId = field === 'cardSearch' ? 'kbCardSearch'
        : field === 'manualSearch' ? 'kbManualSearch' : 'kbSearch';
      this.renderWithFocus(inputId);
    }, 160);
  },

  /** 左侧树搜索只刷新树与详情，不重建搜索框，避免焦点丢失与输入法被打断 */
  refreshTreeForSearch() {
    if (typeof document === 'undefined') return;
    const tree = document.getElementById('kbTree');
    if (!tree) return;
    const scrollTop = Number(tree.scrollTop) || 0;
    const node = this.selectedNode();
    tree.innerHTML = this.treeHTML(null, 0) || '<div class="kb-tree-empty">没有匹配的知识点</div>';
    tree.scrollTop = scrollTop;
    const detail = document.querySelector('.kb-detail');
    if (detail) detail.innerHTML = node ? this.renderNodeDetail(node) : '<div class="kb-empty">暂无知识点</div>';
    this.bindTreeEvents();
  },

  /** 其他搜索框必须全量重绘时，恢复焦点与光标位置 */
  renderWithFocus(inputId) {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    const focused = Boolean(active && active.id === inputId);
    const start = focused && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    const end = focused && typeof active.selectionEnd === 'number' ? active.selectionEnd : null;
    this.render();
    if (!focused) return;
    const input = document.getElementById(inputId);
    if (!input) return;
    input.focus();
    try {
      if (start !== null) input.setSelectionRange(start, end === null ? start : end);
    } catch (error) { /* 个别输入控件不支持光标设置 */ }
  },

  openNodeMenu(nodeId, button) {
    if (typeof document === 'undefined' || !button) return;
    this.closeNodeMenu();
    this.closeDropdowns();
    const popover = document.createElement('div');
    popover.className = 'kb-node-menu-popover';
    popover.innerHTML = this.nodeMenuHTML(nodeId, 'kbTreeMenu');
    document.body.appendChild(popover);
    const menu = popover.querySelector('.kb-dropdown');
    menu?.classList.add('open');
    const rect = button.getBoundingClientRect();
    const width = 236;
    const height = menu?.offsetHeight || 360;
    let left = rect.left + 6;
    let top = rect.bottom + 6;
    if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
    if (top + height > window.innerHeight - 8) top = rect.top - height - 6;
    popover.style.left = `${Math.max(8, left)}px`;
    popover.style.top = `${Math.max(8, top)}px`;
    this._nodeMenu = { popover, nodeId, button };
  },

  handleNodeMenuAction(action, nodeId) {
    this.closeNodeMenu();
    this.closeDropdowns();
    switch (action) {
      case 'child': this.openAddChildModal(nodeId); break;
      case 'sibling': this.createQuickNode(nodeId, 'sibling'); break;
      case 'edit': this.openNodeModal('edit', nodeId); break;
      case 'up': this.moveNode(nodeId, -1); break;
      case 'down': this.moveNode(nodeId, 1); break;
      case 'demote': this.demoteNode(nodeId); break;
      case 'promote': this.promoteNode(nodeId); break;
      case 'move': this.openMoveNodeModal(nodeId); break;
      case 'print': this.printCards(nodeId); break;
      case 'export': this.exportSection(nodeId); break;
      case 'delete': this.deleteNode(nodeId); break;
      default: break;
    }
  },

  openAddNodeModal(parentId = null, root = false) {
    const parent = parentId ? this.state.nodes.find(item => item.id === parentId) : null;
    const title = root ? '新建一册 / 一个模块' : `${parent?.title || '当前节点'} 下面添加`;
    const hint = '一行一个。可以一次粘贴一整段目录：用缩进，或者「第X章、14.1、（1）」这样的编号表示层级；行尾可以带（3课时）（重点）（掌握）。体育版也兼容（重点）（难点）（常测）（易错）（校队专项）（安全）。';
    this.ui._addParentId = parentId;
    this.ui._addRoot = root;
    const body = root ? `
      <div class="kb-add-node-body kb-add-root-body">
        <div class="kb-form-grid kb-add-root-grid">
          <div class="kb-field">
            <label for="kbSubject">学科</label>
            <input id="kbSubject" type="text" value="体育" autocomplete="off">
          </div>
          <div class="kb-field">
            <label for="kbEdition">教材版本（选填）</label>
            <input id="kbEdition" type="text" placeholder="如：人教版" autocomplete="off">
          </div>
        </div>
        <div class="kb-field full">
          <label for="kbNodeNames">名称 *</label>
          <textarea id="kbNodeNames" class="kb-add-node-textarea kb-root-outline" placeholder="第一行写册名，下面可以接着贴目录，如：&#10;水平一（1-2年级）&#10;基本运动技能&#10;准备姿势&#10;正面双手垫球&#10;（也可以保留“第X章、14.1、（1）”这类编号说明）"></textarea>
        </div>
        <p class="kb-hint kb-root-hint">${hint}</p>
      </div>` : `
      <div class="kb-add-node-body">
        <div class="kb-field full">
          <label for="kbNodeNames">名称 *</label>
          <textarea id="kbNodeNames" class="kb-add-node-textarea" placeholder="在「${this.escapeHTML(parent?.title || '当前节点')}」下面添加，一行一个，如：&#10;准备姿势&#10;正面双手垫球&#10;移动垫球（难点）"></textarea>
        </div>
        <p class="kb-hint">${hint}</p>
      </div>`;
    showModal(title, body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.confirmAddNodes(this)">添加</button>`, root ? 'kb-modal kb-add-root-modal' : 'kb-modal');
    setTimeout(() => {
      const input = document.getElementById('kbNodeNames');
      if (!input) return;
      input.focus();
      if (!root) input.select();
    }, 380);
  },

  openAddChildModal(nodeId) {
    if (!this.state.nodes.some(item => item.id === nodeId)) return;
    this.openAddNodeModal(nodeId, false);
  },

  openAddRootModal() {
    this.openAddNodeModal(null, true);
  },

  confirmAddNodes(button) {
    const text = document.getElementById('kbNodeNames')?.value || '';
    const parentId = this.ui._addParentId || null;
    const root = Boolean(this.ui._addRoot);
    const subject = root ? (this.value('kbSubject') || '体育') : '';
    const edition = root ? this.value('kbEdition') : '';
    const count = this.addNodesFromText(text, parentId, { root, subject, edition });
    if (!count) return;
    closeModal(button);
    this.toast(`已添加 ${count} 个节点。`);
  },

  createQuickNode(nodeId, mode) {
    const base = this.state.nodes.find(item => item.id === nodeId);
    if (!base) return;
    const parentId = mode === 'child' ? base.id : (base.parentId || null);
    const node = this.normalizeNode({
      id: this.uid('N'), parentId, title: '新知识点',
      type: mode === 'child' ? 'topic' : base.type,
      tags: [], goal: '', review: '待核对', createdAt: this.today(), updatedAt: this.today(),
    });
    this.state.nodes.push(node);
    this.ui.selectedNode = node.id;
    if (parentId) this.ui.expanded[parentId] = true;
    this.save();
    this.render();
    this.openNodeModal('edit', node.id);
    setTimeout(() => {
      const input = document.getElementById('kbNodeTitle');
      if (input) { input.focus(); input.select(); }
    }, 420);
  },

  openNodeModal(mode, nodeId) {
    const node = nodeId ? this.state.nodes.find(item => item.id === nodeId) : null;
    const parent = mode === 'child' ? node : mode === 'sibling' ? this.state.nodes.find(item => item.id === node?.parentId) : null;
    const title = mode === 'edit' ? '编辑知识点' : mode === 'child' ? `添加到「${node?.title || ''}」下级` : '新建一册 / 一个模块';
    const tagOptions = this.NODE_TAGS.filter(tag => tag !== '全部');
    const body = `
      <div class="kb-form-grid">
        <div class="kb-field"><label>名称 *</label><input id="kbNodeTitle" value="${this.escapeHTML(node?.title || '')}" placeholder="如：水平二 排球垫球"></div>
        <div class="kb-field"><label>层级</label><select id="kbNodeType">
          ${['level', 'module', 'topic'].map(type => `<option value="${type}" ${(node?.type || (mode === 'child' ? 'topic' : 'module')) === type ? 'selected' : ''}>${{ level: '册 / 水平', module: '大单元 / 模块', topic: '知识点' }[type]}</option>`).join('')}
        </select></div>
        <div class="kb-field full"><label>标签</label><div class="kb-pill-group">
          ${tagOptions.map(tag => `<button type="button" class="kb-pill${(node?.tags || []).includes(tag) ? ' active' : ''}" data-tag="${this.escapeHTML(tag)}"
            onclick="SportsKB.togglePill(this)">${this.escapeHTML(tag)}</button>`).join('')}
        </div></div>
        <div class="kb-field full"><label>学习目标 / 学习要求</label><textarea id="kbNodeGoal" style="min-height:90px">${this.escapeHTML(node?.goal || '')}</textarea></div>
        <div class="kb-field"><label>重点 / 难点</label><input id="kbNodeKey" value="${this.escapeHTML(node?.keyPoints || '')}" placeholder="重点：…；难点：…"></div>
        <div class="kb-field"><label>别名（逗号分隔）</label><input id="kbNodeAlias" value="${this.escapeHTML((node?.aliases || []).join('、'))}" placeholder="如：排球垫球、双手垫球"></div>
        <div class="kb-field full"><label>上级节点</label><select id="kbNodeParent">
          <option value="">（顶级册 / 水平）</option>
          ${this.state.nodes.filter(item => item.id !== nodeId).map(item => `<option value="${item.id}" ${(parent?.id || '') === item.id ? 'selected' : ''}>${this.escapeHTML(this.breadcrumb(item))}</option>`).join('')}
        </select></div>
        <div class="kb-field full"><label class="kb-inline-check"><input type="checkbox" id="kbNodeReview" ${node?.review ? 'checked' : ''}><span>待核对</span></label></div>
      </div>`;
    showModal(title, body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.saveNodeModal('${mode}', '${nodeId || ''}', this)">保存</button>`, 'kb-modal');
  },

  togglePill(button) {
    if (!button) return;
    button.classList.toggle('active');
  },

  saveNodeModal(mode, nodeId, button) {
    const title = this.value('kbNodeTitle');
    if (!title) { this.toast('请输入名称。', 'error'); return; }
    const existing = mode === 'edit' ? this.state.nodes.find(item => item.id === nodeId) : null;
    const parentSelect = typeof document !== 'undefined' ? document.getElementById('kbNodeParent') : null;
    const reviewNode = typeof document !== 'undefined' ? document.getElementById('kbNodeReview') : null;
    const typeNode = typeof document !== 'undefined' ? document.getElementById('kbNodeType') : null;
    const parentId = parentSelect ? (this.value('kbNodeParent') || null) : (existing?.parentId || null);
    const review = reviewNode ? (reviewNode.checked ? '待核对' : '') : (existing?.review || '');
    const tags = typeof document !== 'undefined'
      ? [...document.querySelectorAll('.kb-modal .kb-pill.active')].map(node => node.dataset.tag)
      : (existing?.tags || []);
    const payload = {
      title, parentId,
      type: typeNode ? (this.value('kbNodeType') || 'topic') : (existing?.type || 'topic'),
      tags,
      goal: this.value('kbNodeGoal'),
      keyPoints: this.value('kbNodeKey'),
      aliases: this.value('kbNodeAlias').split(/[、,，]/).map(item => item.trim()).filter(Boolean),
      review,
      updatedAt: this.today(),
    };
    if (mode === 'edit' && nodeId) {
      const node = this.state.nodes.find(item => item.id === nodeId);
      if (node) {
        if (node.parentId !== parentId) this.ui.expanded[parentId] = true;
        Object.assign(node, payload);
      }
      this.ui.selectedNode = nodeId;
    } else {
      const node = this.normalizeNode({ id: this.uid('N'), ...payload });
      this.state.nodes.push(node);
      this.ui.selectedNode = node.id;
      this.ui.expanded[parentId] = true;
    }
    this.save();
    closeModal(button);
    this.render();
    this.toast(mode === 'edit' ? '知识点已更新。' : '知识点已创建。');
  },

  moveNode(nodeId, direction) {
    const node = this.state.nodes.find(item => item.id === nodeId);
    if (!node) return;
    const siblings = this.childrenOf(node.parentId);
    const index = siblings.findIndex(item => item.id === nodeId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= siblings.length) { this.toast('已经到边界了。'); return; }
    const [moved] = siblings.splice(index, 1);
    siblings.splice(target, 0, moved);
    const ids = new Set(siblings.map(item => item.id));
    const positions = [];
    this.state.nodes.forEach((item, position) => {
      if (item.parentId === node.parentId && ids.has(item.id)) positions.push(position);
    });
    siblings.forEach((sibling, order) => {
      if (positions[order] === undefined) return;
      sibling.updatedAt = this.today();
      this.state.nodes[positions[order]] = sibling;
    });
    this.save();
    this.render();
  },

  demoteNode(nodeId) {
    const node = this.state.nodes.find(item => item.id === nodeId);
    if (!node) return;
    const siblings = this.childrenOf(node.parentId);
    const index = siblings.findIndex(item => item.id === nodeId);
    if (index <= 0) { this.toast('前面没有同级节点，无法降级。'); return; }
    const previous = siblings[index - 1];
    if (this.descendantIds(nodeId).has(previous.id)) { this.toast('不能降级到自己的下级。', 'error'); return; }
    node.parentId = previous.id;
    node.updatedAt = this.today();
    this.ui.expanded[previous.id] = true;
    this.ui.selectedNode = nodeId;
    this.save();
    this.render();
    this.toast('已降为上一个同级节点的下级。');
  },

  promoteNode(nodeId) {
    const node = this.state.nodes.find(item => item.id === nodeId);
    if (!node) return;
    const parent = this.state.nodes.find(item => item.id === node.parentId);
    if (!parent) { this.toast('已经是顶级节点。'); return; }
    node.parentId = parent.parentId || null;
    node.updatedAt = this.today();
    this.save();
    this.render();
  },

  openMoveNodeModal(nodeId) {
    const options = this.state.nodes.filter(item => item.id !== nodeId && !this.descendantIds(nodeId).has(item.id));
    showModal('移动到', `
      <div class="kb-form-grid"><div class="kb-field full"><label>新的上级节点</label><select id="kbMoveParent">
        <option value="">（顶级）</option>
        ${options.map(item => `<option value="${item.id}">${this.escapeHTML(this.breadcrumb(item))}</option>`).join('')}
      </select></div></div>`, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.confirmMoveNode('${nodeId}', this)">移动</button>`, 'kb-modal');
  },

  confirmMoveNode(nodeId, button) {
    const node = this.state.nodes.find(item => item.id === nodeId);
    if (!node) { closeModal(button); return; }
    node.parentId = this.value('kbMoveParent') || null;
    node.updatedAt = this.today();
    this.save();
    closeModal(button);
    this.render();
    this.toast('已移动。');
  },

  async deleteNode(nodeId) {
    const node = this.state.nodes.find(item => item.id === nodeId);
    if (!node) return;
    if (!window.confirm(`删除「${node.title}」及其所有下级节点和卡片？此操作不可撤销。`)) return;
    const ids = this.descendantIds(nodeId);
    this.state.nodes = this.state.nodes.filter(item => !ids.has(item.id));
    this.state.cards = this.state.cards.filter(card => !ids.has(card.nodeId));
    this.ui.selectedNode = null;
    console.info(`[体育知识库] 删除节点：${node.title}（连带 ${Math.max(0, ids.size - 1)} 个下级节点及其卡片）`);
    const pending = this.save({ critical: true, delete: true, label: '知识库节点删除' });
    this.render();
    const result = await pending;
    this.toast(result?.cloudOk === false ? '已删除并保存在本机，云端同步稍后重试。' : '已删除。');
  },

  batchCreateNodes() {
    const target = this.selectedNode();
    const body = `
      <div class="kb-form-grid">
        <div class="kb-field full"><label>放在哪个节点下</label><select id="kbOutlineParent">
          <option value="">（顶级）</option>
          ${this.state.nodes.map(node => `<option value="${node.id}" ${target?.id === node.id ? 'selected' : ''}>${this.escapeHTML(this.breadcrumb(node))}</option>`).join('')}
        </select></div>
        <div class="kb-field full"><label>目录大纲 *</label><textarea id="kbOutline" placeholder="第一行写名称，下面可以接着贴目录。&#10;一行一个；可用缩进、序号或「章」标识层级。&#10;如：&#10;水平二 排球垫球&#10;  1. 准备姿势与手型&#10;  2. 正面双手垫球&#10;    2.1 击球点"></textarea></div>
        <div class="kb-field full"><p class="kb-hint">生成的内容仅作草稿，涉及课标表述请标注 [待核对]。</p></div>
      </div>`;
    showModal('新建一册 / 一个模块', body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.confirmBatchNodes(this)">添加</button>`, 'kb-modal');
  },

  confirmBatchNodes(button) {
    const text = document.getElementById('kbOutline')?.value || '';
    const lines = text.split(/\r?\n/).filter(line => line.trim());
    if (!lines.length) { this.toast('请粘贴目录大纲。', 'error'); return; }
    const parentId = this.value('kbOutlineParent') || null;
    let lastId = parentId;
    const stack = new Map();
    lines.forEach((line, index) => {
      const indent = (line.match(/^\s*/) || [''])[0].length;
      const clean = line.replace(/^[\s\-•]+/, '').replace(/^\d+(\.\d+)*[.、\s]*/, '').replace(/^第[一二三四五六七八九十\d]+[章节篇]/, '').trim();
      if (!clean) return;
      const level = indent > 0 ? Math.max(1, Math.round(indent / 2)) : 0;
      let parent = level > 0 ? (stack.get(level - 1) || lastId) : parentId;
      const node = this.normalizeNode({
        id: this.uid('N'), parentId: parent || null, title: clean.slice(0, 60),
        type: level === 0 ? 'module' : 'topic', tags: [], review: '待核对', goal: '',
      });
      this.state.nodes.push(node);
      lastId = node.id;
      stack.set(level, node.id);
      if (index === 0) this.ui.selectedNode = node.id;
    });
    if (parentId) this.ui.expanded[parentId] = true;
    stack.forEach(id => { this.ui.expanded[id] = true; });
    this.save();
    closeModal(button);
    this.render();
    this.toast(`已添加 ${lines.length} 行目录草稿，请核对内容。`);
  },

  exportSection(nodeId) {
    const ids = this.descendantIds(nodeId);
    const pack = {
      type: 'sports-kb-section', exportedAt: new Date().toISOString(),
      nodes: this.state.nodes.filter(node => ids.has(node.id)),
      cards: this.state.cards.filter(card => ids.has(card.nodeId)),
    };
    this.download(`体育知识库_${pack.nodes[0]?.title || '节点'}.json`, JSON.stringify(pack, null, 2));
  },

  /* ============================ 知识卡片 ============================ */

  filteredCards() {
    const query = String(this.ui.cardSearch || '').trim().toLowerCase();
    return this.state.cards.filter(card => {
      if (this.ui.cardType !== '全部' && card.type !== this.ui.cardType) return false;
      if (this.ui.favoriteOnly && !card.favorite) return false;
      if (!query) return true;
      const node = this.state.nodes.find(item => item.id === card.nodeId);
      return [card.title, card.body, card.type, ...(card.tags || []), node?.title || ''].join(' ').toLowerCase().includes(query);
    });
  },

  renderCards() {
    const cards = this.filteredCards();
    const byNode = new Map();
    cards.forEach(card => {
      const key = card.nodeId || '未分类';
      if (!byNode.has(key)) byNode.set(key, []);
      byNode.get(key).push(card);
    });
    const nodeTitle = id => this.state.nodes.find(node => node.id === id)?.title || '未分类';
    return `
      <section class="kb-panel">
        <div class="kb-panel-head">
          <h2>知识卡片 <span style="font-weight:400;color:#a3a7b0;font-size:12px;">共 ${cards.length} 张</span></h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="kb-btn small" onclick="SportsKB.openBatchImportCards()">批量导入</button>
            <button class="kb-btn small" onclick="SportsKB.aiOrganizeCards()">✨ AI 整理卡片</button>
            <button class="kb-btn small primary" onclick="SportsKB.openCardModal()">＋ 新建卡片</button>
          </div>
        </div>
        <div class="kb-filters">
          <div class="kb-search" style="flex:1;min-width:220px;"><span>🔍</span>
            <input id="kbCardSearch" value="${this.escapeHTML(this.ui.cardSearch)}" placeholder="搜卡片" oninput="SportsKB.updateSearch('cardSearch', this.value)"></div>
          <select class="kb-select" onchange="SportsKB.ui.cardType=this.value;SportsKB.render()">
            <option value="全部">全部类型</option>
            ${this.CARD_TYPES.map(type => `<option value="${this.escapeHTML(type)}" ${this.ui.cardType === type ? 'selected' : ''}>${this.escapeHTML(type)}</option>`).join('')}
          </select>
          <button class="kb-btn small" onclick="SportsKB.ui.cardGroup=!SportsKB.ui.cardGroup;SportsKB.render()">${this.ui.cardGroup ? '按章节分组' : '卡片网格'}</button>
          <label class="kb-check"><input type="checkbox" ${this.ui.favoriteOnly ? 'checked' : ''} onchange="SportsKB.ui.favoriteOnly=this.checked;SportsKB.render()"> 只看收藏</label>
          <button class="kb-btn small" onclick="SportsKB.printCards()">打印清单</button>
        </div>
        <div class="kb-panel-body">
          ${!cards.length ? '<div class="kb-empty">没有匹配的卡片。</div>' : ''}
          ${this.ui.cardGroup
            ? [...byNode.entries()].map(([nodeId, list]) => `
                <div class="kb-manual-group">
                  <h3>${this.escapeHTML(nodeTitle(nodeId))} · ${list.length} 张</h3>
                  <div class="kb-card-grid">${list.map(card => this.cardHTML(card)).join('')}</div>
                </div>`).join('')
            : `<div class="kb-card-grid">${cards.map(card => this.cardHTML(card)).join('')}</div>`}
        </div>
      </section>`;
  },

  cardHTML(card) {
    return `<article class="kb-card" onclick="SportsKB.openCard('${card.id}')">
      <div class="kb-card-top">
        <span class="kb-badge ${card.type === '安全提示' ? 'red' : card.type === '易犯错误与纠正' ? 'orange' : 'blue'}">${this.escapeHTML(card.type)}</span>
        <button type="button" class="kb-card-star${card.favorite ? ' active' : ''}" title="${card.favorite ? '取消收藏' : '收藏'}"
                onclick="event.stopPropagation();SportsKB.toggleFavorite('${card.id}', this)">${card.favorite ? '★' : '☆'}</button>
      </div>
      <h3 class="kb-card-title">${this.escapeHTML(card.title)}</h3>
      <p class="kb-card-body">${this.escapeHTML(card.body)}</p>
      <div class="kb-card-foot"><span>${this.escapeHTML(card.source || '')}</span><span>${card.review ? '待核对' : ''}</span></div>
    </article>`;
  },

  openCard(cardId) {
    const cards = this.filteredCards();
    let ids = cards.map(card => card.id);
    let index = ids.indexOf(cardId);
    if (index < 0) {
      ids = this.state.cards.map(card => card.id);
      index = ids.indexOf(cardId);
    }
    if (index < 0 || !ids.length) return;

    const existing = this.cardDetail;
    const alive = Boolean(existing?.overlay
      && typeof document !== 'undefined'
      && document.body?.contains(existing.overlay)
      && existing.overlay.classList.contains('show'));
    if (alive) {
      existing.ids = ids;
      existing.index = index;
      existing.cardId = ids[index];
      this.renderCardDetail();
      return;
    }

    this.removeCardDetailModal();
    if (typeof document !== 'undefined' && document.querySelectorAll) {
      document.querySelectorAll('.kb-card-detail-modal').forEach(node => node.remove());
    }
    this.cardDetail = { ids, index, cardId: ids[index], overlay: null, clickHandler: null, keyHandler: null };
    const overlay = showModal('知识卡片', '', '<span></span>', 'kb-modal kb-card-detail-modal');
    this.cardDetail.overlay = overlay;
    const closeBtn = overlay?.querySelector?.('.modal-close');
    if (closeBtn) closeBtn.onclick = () => this.closeCardDetail(closeBtn);
    this.renderCardDetail();
    this.bindCardDetailEvents(overlay);
  },

  renderCardDetail() {
    const detail = this.cardDetail;
    const overlay = detail?.overlay;
    if (!overlay) return;
    const card = this.state.cards.find(item => item.id === detail.cardId);
    if (!card) { this.closeCardDetail(overlay.querySelector('.modal-close')); return; }
    const node = this.state.nodes.find(item => item.id === card.nodeId);
    const body = overlay.querySelector('.modal-body');
    if (body) {
      body.innerHTML = `
        <div class="kb-card-detail">
          <div class="kb-card-detail-tags">
            <span class="kb-badge blue">${this.escapeHTML(card.type)}</span>
            <span class="kb-badge">${this.escapeHTML(node?.title || '未分类')}</span>
            ${card.review ? `<span class="kb-badge orange">${this.escapeHTML(card.review)}</span>` : ''}
            ${card.safety ? `<span class="kb-badge red">${this.escapeHTML(card.safety)}</span>` : ''}
          </div>
          <h3 class="kb-card-detail-title">${this.escapeHTML(card.title)}</h3>
          <div class="kb-card-detail-body">${this.escapeHTML(card.body)}</div>
          <div class="kb-card-nav">
            <button type="button" class="kb-btn small" data-card-step="-1" ${detail.index <= 0 ? 'disabled' : ''}>‹ 上一张</button>
            <span class="kb-card-page">${detail.index + 1} / ${detail.ids.length}</span>
            <button type="button" class="kb-btn small" data-card-step="1" ${detail.index >= detail.ids.length - 1 ? 'disabled' : ''}>下一张 ›</button>
          </div>
        </div>`;
    }
    const footer = overlay.querySelector('.modal-footer');
    if (footer) {
      footer.innerHTML = `
        <button type="button" class="kb-btn small" onclick="SportsKB.copyText('${card.id}')">复制文字</button>
        <button type="button" class="kb-btn small" onclick="SportsKB.toggleFavorite('${card.id}', this)">${card.favorite ? '取消收藏' : '收藏'}</button>
        <div class="kb-dropdown-wrap">
          <button type="button" class="kb-btn small" onclick="SportsKB.toggleDropdown('kbCardMenu', event)">⋯</button>
          <div class="kb-dropdown" id="kbCardMenu">
            <button type="button" class="kb-menu-item" onclick="SportsKB.openMoveCardModal('${card.id}')">⇄ 移到别的知识点</button>
            <button type="button" class="kb-menu-item" onclick="SportsKB.copyCard('${card.id}')">＋ 复制一张</button>
            <button type="button" class="kb-menu-item danger" onclick="SportsKB.deleteCard('${card.id}')">🗑️ 删除</button>
          </div>
        </div>
        <span style="flex:1"></span>
        <button type="button" class="kb-btn small" onclick="SportsKB.cardAction('lesson', '${card.id}')">拿去备课</button>
        <button type="button" class="kb-btn small" onclick="SportsKB.cardAction('unit', '${card.id}')">关联大单元</button>
        <button type="button" class="kb-btn small" onclick="SportsKB.cardAction('team', '${card.id}')">关联训练计划</button>
        <button type="button" class="btn btn-primary" onclick="SportsKB.editCurrentCard(this)">编辑</button>`;
    }
  },

  stepCard(step) {
    const detail = this.cardDetail;
    if (!detail) return;
    const next = detail.index + Number(step);
    if (next < 0 || next >= detail.ids.length || next === detail.index) return;
    detail.index = next;
    detail.cardId = detail.ids[next];
    this.renderCardDetail();
  },

  bindCardDetailEvents(overlay) {
    const detail = this.cardDetail;
    if (!overlay || !detail) return;
    const onClick = event => {
      if (event.target === overlay) {
        this.closeCardDetail(overlay.querySelector('.modal-close'));
        return;
      }
      const stepBtn = event.target.closest?.('[data-card-step]');
      if (!stepBtn || stepBtn.disabled) return;
      event.preventDefault();
      this.stepCard(stepBtn.dataset.cardStep);
    };
    overlay.addEventListener('click', onClick);
    detail.clickHandler = onClick;
    const onKey = event => {
      const current = this.cardDetail;
      if (!current || current.overlay !== overlay) { this.removeCardDetailModal(); return; }
      if (!document.body?.contains(overlay) || !overlay.classList.contains('show')) { this.removeCardDetailModal(); return; }
      if (event.key === 'ArrowLeft') { event.preventDefault(); this.stepCard(-1); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); this.stepCard(1); }
      else if (event.key === 'Escape') { event.preventDefault(); this.closeCardDetail(overlay.querySelector('.modal-close')); }
    };
    document.addEventListener('keydown', onKey);
    detail.keyHandler = onKey;
  },

  cleanupCardDetail() {
    const detail = this.cardDetail;
    if (!detail) return null;
    if (detail.overlay && detail.clickHandler) detail.overlay.removeEventListener('click', detail.clickHandler);
    if (detail.keyHandler && typeof document !== 'undefined') document.removeEventListener('keydown', detail.keyHandler);
    this.cardDetail = null;
    return detail;
  },

  removeCardDetailModal() {
    const detail = this.cleanupCardDetail();
    if (detail?.overlay && detail.overlay.parentNode) detail.overlay.parentNode.removeChild(detail.overlay);
  },

  closeCardDetail(button) {
    this.cleanupCardDetail();
    if (button && typeof closeModal === 'function') closeModal(button);
  },

  editCurrentCard(button) {
    const cardId = this.cardDetail?.cardId;
    this.closeCardDetail(button);
    if (cardId) this.openCardModal(cardId, null, null);
  },

  cardTypeHint(type) {
    return this.CARD_TYPE_HINTS[type] || this.CARD_TYPE_HINTS['动作要领'];
  },

  openCardModal(cardId, nodeId, button) {
    if (button) closeModal(button);
    const card = cardId ? this.state.cards.find(item => item.id === cardId) : null;
    const type = card?.type || this.ui.cardFormType || '动作要领';
    this.ui.cardFormType = type;
    const hint = this.cardTypeHint(type);
    const selectedNode = card?.nodeId || nodeId || this.ui.selectedNode || this.state.nodes[0]?.id || '';
    const body = `
      <div class="kb-card-form">
        <div class="kb-field">
          <label>类型</label>
          <div class="kb-card-type-pills" id="kbCardTypes">
            ${this.CARD_TYPES.map(item => `
              <button type="button" class="kb-card-type-pill${item === type ? ' active' : ''}" data-type="${this.escapeHTML(item)}"
                      onclick="SportsKB.setCardType(this)">
                <span class="kb-type-dot" style="background:${this.CARD_TYPE_COLORS[item] || '#2563eb'}"></span>${this.escapeHTML(item)}
              </button>`).join('')}
          </div>
        </div>
        <div class="kb-form-grid">
          <div class="kb-field"><label for="kbCardTitle">标题 *</label>
            <input id="kbCardTitle" value="${this.escapeHTML(card?.title || '')}" placeholder="给卡片起个名字，如：正面双手垫球：手型与击球点"></div>
          <div class="kb-field"><label for="kbCardNode">挂在哪个知识点 *</label>
            <select id="kbCardNode">
              ${this.state.nodes.map(node => `<option value="${node.id}" ${selectedNode === node.id ? 'selected' : ''}>${this.escapeHTML(this.breadcrumb(node))}</option>`).join('')}
            </select></div>
        </div>
        <div class="kb-field"><label for="kbCardBody">定义 / 内容 *</label>
          <textarea id="kbCardBody" class="kb-card-body-input" placeholder="${this.escapeHTML(hint.placeholder)}">${this.escapeHTML(card?.body || '')}</textarea>
          <p class="kb-field-hint" id="kbCardTypeHint">${this.escapeHTML(hint.note)}</p>
        </div>
        <div class="kb-field"><label for="kbCardPoints">要点 / 举例（选填）</label>
          <textarea id="kbCardPoints" class="kb-card-points-input" placeholder="可写练习方法、纠错提示、游戏规则、器材组织等。">${this.escapeHTML(card?.points || '')}</textarea>
        </div>
        <div class="kb-form-grid">
          <div class="kb-field"><label for="kbCardTags">标签（选填，逗号分隔）</label>
            <input id="kbCardTags" value="${this.escapeHTML((card?.tags || []).join('、'))}" placeholder="如：垫球、重点、三年级"></div>
          <div class="kb-field"><label for="kbCardSource">来源（选填）</label>
            <input id="kbCardSource" value="${this.escapeHTML(card?.source || '')}" placeholder="如：教材 P108、课标、训练记录、AI 草稿"></div>
        </div>
        <div class="kb-field"><label for="kbCardSafety">安全标注（选填）</label>
          <input id="kbCardSafety" value="${this.escapeHTML(card?.safety || '')}" placeholder="如：小学不适用 / 需保护帮助"></div>
      </div>`;
    const footer = `
      ${card ? '<span></span>' : '<label class="kb-check kb-card-keep-open"><input type="checkbox" id="kbCardKeepOpen"><span>保存后接着新建</span></label>'}
      <span class="kb-card-footer-actions">
        <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
        <button class="btn btn-primary" onclick="SportsKB.saveCardModal('${cardId || ''}', this)">保存</button>
      </span>`;
    showModal(card ? '编辑知识卡片' : '新建知识卡片', body, footer, 'kb-modal kb-card-form-modal');
  },

  setCardType(button) {
    if (!button) return;
    document.querySelectorAll('#kbCardTypes .kb-card-type-pill').forEach(node => node.classList.remove('active'));
    button.classList.add('active');
    const type = button.dataset.type || '动作要领';
    this.ui.cardFormType = type;
    const hint = this.cardTypeHint(type);
    const body = document.getElementById('kbCardBody');
    if (body) body.placeholder = hint.placeholder;
    const note = document.getElementById('kbCardTypeHint');
    if (note) note.textContent = hint.note;
  },

  saveCardModal(cardId, button) {
    const title = this.value('kbCardTitle');
    const nodeId = this.value('kbCardNode');
    const body = document.getElementById('kbCardBody')?.value || '';
    const type = document.querySelector('#kbCardTypes .kb-card-type-pill.active')?.dataset.type
      || this.ui.cardFormType || '动作要领';
    if (!title) { this.toast('请填写卡片标题。', 'error'); return; }
    if (!nodeId) { this.toast('请选择挂在哪个知识点。', 'error'); return; }
    if (!body.trim()) { this.toast('请填写卡片内容。', 'error'); return; }
    const existing = cardId ? this.state.cards.find(item => item.id === cardId) : null;
    const safety = this.value('kbCardSafety');
    const payload = {
      title,
      body: body.trim(),
      nodeId,
      type,
      points: document.getElementById('kbCardPoints')?.value || '',
      tags: this.value('kbCardTags').split(/[、,，]/).map(item => item.trim()).filter(Boolean),
      source: this.value('kbCardSource') || '手动',
      safety: this.safetyCheck(`${safety} ${body}`),
      updatedAt: this.today(),
    };
    if (existing) {
      Object.assign(existing, payload);
    } else {
      this.state.cards.push(this.normalizeCard({
        id: this.uid('C'), favorite: false, review: '', createdAt: this.today(), ...payload,
      }));
    }
    this.save();
    this.render();
    if (existing && this.cardDetail?.cardId === cardId) this.renderCardDetail();

    const keepOpen = !cardId && Boolean(document.getElementById('kbCardKeepOpen')?.checked);
    if (keepOpen) {
      ['kbCardTitle', 'kbCardBody', 'kbCardPoints', 'kbCardTags', 'kbCardSource', 'kbCardSafety'].forEach(id => {
        const node = document.getElementById(id);
        if (node) node.value = '';
      });
      const nodeSelect = document.getElementById('kbCardNode');
      if (nodeSelect) nodeSelect.value = nodeId;
      this.toast('卡片已创建，可继续添加。');
      return;
    }
    closeModal(button);
    this.toast(cardId ? '卡片已更新。' : '卡片已创建。');
  },

  safetyCheck(text) {
    const dangerous = /(倒立|后空翻|前空翻|头朝下|负重|深蹲跳|蛙跳|成人|大重量|抛接尖锐|跳马)/i;
    const existing = String(text || '').trim();
    if (dangerous.test(existing)) return existing.includes('小学不适用') ? existing : `小学不适用/需保护帮助；${existing}`;
    return existing;
  },

  toggleFavorite(cardId, button) {
    const card = this.state.cards.find(item => item.id === cardId);
    if (!card) return;
    card.favorite = !card.favorite;
    this.save();
    if (button) {
      if (button.classList?.contains('kb-card-star')) {
        button.textContent = card.favorite ? '★' : '☆';
        button.classList.toggle('active', card.favorite);
        button.title = card.favorite ? '取消收藏' : '收藏';
      } else {
        button.textContent = card.favorite ? '取消收藏' : '收藏';
      }
    }
    this.render();
    if (this.cardDetail?.overlay && this.cardDetail.cardId === cardId) this.renderCardDetail();
  },

  copyText(cardId) {
    const card = this.state.cards.find(item => item.id === cardId);
    if (!card) return;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(`${card.title}\n${card.body}`);
    this.toast('已复制卡片文字。');
  },

  copyCard(cardId) {
    const card = this.state.cards.find(item => item.id === cardId);
    if (!card) return;
    const copy = this.normalizeCard({ ...card, id: this.uid('C'), title: `${card.title}（副本）`, source: '复制', createdAt: this.today(), updatedAt: this.today() });
    this.state.cards.push(copy);
    this.save();
    this.render();
    this.toast('已复制一张卡片。');
  },

  async deleteCard(cardId) {
    const card = this.state.cards.find(item => item.id === cardId);
    if (!card || !window.confirm(`删除卡片「${card.title}」？`)) return;
    this.state.cards = this.state.cards.filter(item => item.id !== cardId);
    console.info(`[体育知识库] 删除卡片：${card.title}`);
    const pending = this.save({ critical: true, delete: true, label: '知识库卡片删除' });
    this.closeDropdowns();
    this.render();
    if (this.cardDetail?.cardId === cardId) {
      this.closeCardDetail(this.cardDetail.overlay?.querySelector?.('.modal-close'));
    }
    const result = await pending;
    this.toast(result?.cloudOk === false ? '卡片已删除并保存在本机，云端同步稍后重试。' : '卡片已删除。');
  },

  openMoveCardModal(cardId) {
    showModal('移动到知识点', `
      <div class="kb-form-grid"><div class="kb-field full"><select id="kbCardMoveNode">
        ${this.state.nodes.map(node => `<option value="${node.id}">${this.escapeHTML(this.breadcrumb(node))}</option>`).join('')}
      </select></div></div>`, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.confirmMoveCard('${cardId}', this)">移动</button>`, 'kb-modal');
  },

  confirmMoveCard(cardId, button) {
    const card = this.state.cards.find(item => item.id === cardId);
    if (card) { card.nodeId = this.value('kbCardMoveNode'); card.updatedAt = this.today(); }
    this.save();
    closeModal(button);
    this.render();
  },

  openBatchImportCards(nodeId) {
    const target = nodeId || this.ui.selectedNode || this.state.nodes[0]?.id;
    showModal('批量导入卡片', `
      <div class="kb-form-grid">
        <div class="kb-field full"><label>导入到知识点</label><select id="kbImportNode">
          ${this.state.nodes.map(node => `<option value="${node.id}" ${target === node.id ? 'selected' : ''}>${this.escapeHTML(this.breadcrumb(node))}</option>`).join('')}
        </select></div>
        <div class="kb-field full"><label>内容（每行一张）</label><textarea id="kbImportText" placeholder="类型｜标题｜内容&#10;动作要领｜垫球手型｜双臂夹紧…&#10;安全提示｜场地间隔｜两人一组…&#10;也可以只写标题：内容"></textarea></div>
      </div>`, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.confirmBatchCards(this)">导入</button>`, 'kb-modal');
  },

  confirmBatchCards(button) {
    const text = document.getElementById('kbImportText')?.value || '';
    const nodeId = this.value('kbImportNode');
    const lines = text.split(/\r?\n/).filter(line => line.trim());
    let count = 0;
    lines.forEach(line => {
      const parts = line.split(/[｜|]/).map(item => item.trim());
      let type = '动作要领', title = '', body = '';
      if (parts.length >= 3) { [type, title, body] = parts; }
      else {
        const split = line.match(/^(.+?)[:：](.+)$/);
        title = split ? split[1].trim() : line.slice(0, 40);
        body = split ? split[2].trim() : line;
      }
      if (!title || !body) return;
      if (!this.CARD_TYPES.includes(type)) { body = `${type}：${body}`; type = '动作要领'; }
      this.state.cards.push(this.normalizeCard({
        id: this.uid('C'), nodeId, type, title: title.slice(0, 80), body,
        source: '批量导入', review: '待核对', safety: this.safetyCheck(body), createdAt: this.today(), updatedAt: this.today(),
      }));
      count += 1;
    });
    this.save();
    closeModal(button);
    this.render();
    this.toast(`已导入 ${count} 张卡片草稿。`);
  },

  printCards(nodeId) {
    const ids = nodeId ? this.descendantIds(nodeId) : null;
    const cards = this.filteredCards().filter(card => !ids || ids.has(card.nodeId));
    const win = window.open('', '_blank');
    if (!win) { this.toast('浏览器拦截了打印窗口。', 'error'); return; }
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>体育知识清单</title></head><body>
      <h2>体育知识清单</h2>${cards.map(card => `<h3>${this.escapeHTML(card.title)}</h3><p><strong>${this.escapeHTML(card.type)}</strong></p><p>${this.escapeHTML(card.body).replace(/\n/g, '<br>')}</p>`).join('<hr>')}
    </body></html>`;
    win.document.write(html);
    win.document.close();
    win.print();
  },

  async cardAction(action, cardId, nodeId) {
    const card = cardId ? this.state.cards.find(item => item.id === cardId) : null;
    const text = card ? `${card.title}\n${card.body}` : (nodeId ? this.state.nodes.find(item => item.id === nodeId)?.goal || '' : '');
    if (action === 'lesson') {
      if (typeof DB !== 'undefined' && typeof DB.addLessonPlan === 'function') {
        DB.addLessonPlan({ title: card?.title || '体育知识库资料', content: text, source: '体育知识库' });
        this.toast('已保存到【教案与资源】。');
      } else {
        await this.writeClipboard(text);
        this.toast('教案模块暂不可用，已复制内容。');
      }
      return;
    }
    if (action === 'unit') {
      await this.writeClipboard(text);
      this.toast('已复制，可粘贴到【大单元设计】。');
      return;
    }
    if (action === 'team') {
      try {
        const raw = (typeof Store !== 'undefined' && typeof Store.read === 'function') ? (Store.read('pe_team_training_v1', {}) || {}) : {};
        const state = { ...raw, version: 1, lessons: Array.isArray(raw.lessons) ? raw.lessons : [], weeks: Array.isArray(raw.weeks) ? raw.weeks : [], players: Array.isArray(raw.players) ? raw.players : [] };
        state.lessons.unshift({
          id: this.uid('L'), date: this.today(), startTime: '', duration: 0,
          theme: card?.title || '知识库训练要点', goal: '', warmup: '', technique: [], conditioning: '',
          scrimmage: '', cooldown: '', equipment: '', intensity: '中', safety: card?.safety || '',
          coachNote: text, status: '待训练',
        });
        if (typeof Store !== 'undefined' && typeof Store.write === 'function') {
          Store.write('pe_team_training_v1', state);
          this.toast('已关联到【校队训练计划】。');
        } else throw new Error('Store 未加载');
      } catch (error) {
        await this.writeClipboard(text);
        this.toast('无法写入训练计划，已复制内容。');
      }
    }
  },

  async writeClipboard(text) {
    try { if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text); }
    catch (error) { console.warn('复制失败', error); }
  },

  /* ============================ AI ============================ */

  requireAI() {
    if (typeof AIConfig === 'undefined' || !AIConfig.isConfigured()) {
      this.toast('尚未配置 AI，请前往【设置 → AI 设置】。', 'error');
      if (window.location) window.location.href = 'settings.html?section=ai';
      return false;
    }
    return true;
  },

  commonAIRules() {
    return [
      '你是小学体育教师/教研员，必须依据《义务教育体育与健康课程标准（2022年版）》精神和小学教学实际组织内容，但不得编造或引用课标原文。',
      '所有内容围绕运动能力、健康行为、体育品德和学练赛评一体化。',
      '内容必须具体到动作名称、练习方法、组数/次数/时长、队形与器材组织、易犯错误与纠正、安全提示。',
      '严禁生成成人化负重、倒立、后空翻、危险腾空等不适合小学生的动作；涉及风险必须写“小学不适用/需保护帮助”。',
      '无法确认的课标表述、教材页码或标准数值一律标注 [待核对]。',
      '只输出可解析的纯文本提纲，不写 Markdown 表格。',
    ].join('\n');
  },

  openAISystemModal() {
    if (!this.requireAI()) return;
    const target = this.selectedNode();
    const body = `
      <div class="kb-form-grid">
        <div class="kb-field"><label>教材 / 来源</label><input id="kbAIMaterial" placeholder="如：校本教材 / 水平二体育"></div>
        <div class="kb-field"><label>水平</label><select id="kbAILevel">
          <option>水平一（1-2年级）</option><option selected>水平二（3-4年级）</option><option>水平三（5-6年级）</option>
        </select></div>
        <div class="kb-field"><label>大单元 / 模块</label><input id="kbAIUnit" value="${this.escapeHTML(target?.title === '水平二 排球垫球' ? '排球垫球' : '')}" placeholder="如：排球垫球"></div>
        <div class="kb-field"><label>具体模块 / 主题</label><input id="kbAITopic" placeholder="如：正面双手垫球"></div>
        <div class="kb-field full"><label>生成方式</label><select id="kbAIMode">
          <option value="module">模块 → 知识点（推荐）</option><option value="chapter">章 → 节 → 知识点</option>
        </select></div>
        <div class="kb-field full"><label>放到哪个节点下</label><select id="kbAIParent">
          ${this.state.nodes.map(node => `<option value="${node.id}" ${target?.id === node.id ? 'selected' : ''}>${this.escapeHTML(this.breadcrumb(node))}</option>`).join('')}
        </select></div>
        <div class="kb-field full"><div class="kb-stream" id="kbAIStream">正在生成…内容会在这里流式显示。仅作草稿，导入后请核对。</div></div>
      </div>`;
    showModal('AI 生成知识体系', body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.generateAISystem(this)">开始生成</button>`, 'kb-modal');
  },

  buildAISystemPrompt(values) {
    return [
      '【任务】为小学体育生成一份知识体系草稿。',
      this.commonAIRules(),
      `教材/来源：${values.material || '未指定'}；水平：${values.level || '水平二'}；大单元：${values.unit || '未指定'}；具体模块：${values.topic || '未指定'}；结构方式：${values.mode === 'chapter' ? '章→节→知识点' : '模块→知识点'}。`,
      '输出格式：每行一个节点，用两个空格表示下一级；不要编号、不要项目符号、不要解释。',
      '示例：\n排球垫球\n  准备姿势与手型\n  正面双手垫球\n    击球点与送臂\n  移动垫球与安全',
    ].join('\n\n');
  },

  async generateAISystem(button) {
    if (this.ui.streaming) { this.toast('正在生成中。'); return; }
    const values = {
      material: this.value('kbAIMaterial'), level: this.value('kbAILevel'), unit: this.value('kbAIUnit'),
      topic: this.value('kbAITopic'), mode: this.value('kbAIMode'), parentId: this.value('kbAIParent'),
    };
    const prompt = this.buildAISystemPrompt(values);
    const stream = document.getElementById('kbAIStream');
    if (stream) stream.textContent = '';
    this.ui.streaming = true;
    try {
      const text = await this.runAIStream(prompt, chunk => { if (stream) stream.textContent += chunk; });
      this._aiDraft = { kind: 'system', text, parentId: values.parentId };
      button.textContent = '导入为草稿';
      button.onclick = () => this.applyAISystemDraft(button);
    } catch (error) {
      if (stream) stream.textContent += `\n\n生成失败：${error.message || error}`;
    } finally {
      this.ui.streaming = false;
    }
  },

  applyAISystemDraft(button) {
    const draft = this._aiDraft;
    if (!draft || draft.kind !== 'system') return;
    const lines = draft.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    if (!lines.length) { this.toast('没有可导入的节点。', 'error'); return; }
    let lastId = draft.parentId || null;
    const stack = new Map();
    lines.forEach(line => {
      const indent = (line.match(/^\s*/) || [''])[0].length;
      const title = line.replace(/^[\s\-•\d.、]+/, '').slice(0, 60);
      if (!title) return;
      const level = Math.round(indent / 2);
      const parent = level > 0 ? (stack.get(level - 1) || lastId) : (draft.parentId || null);
      const node = this.normalizeNode({
        id: this.uid('N'), parentId: parent || null, title,
        type: level === 0 ? 'module' : 'topic', tags: [], review: '待核对', goal: '[待核对] AI 草稿，请核对后补充学习目标。',
      });
      this.state.nodes.push(node);
      lastId = node.id;
      stack.set(level, node.id);
    });
    this._aiDraft = null;
    this.save();
    closeModal(button);
    this.render();
    this.toast('AI 体系草稿已导入，请逐条核对。');
  },

  aiOrganizeCards(nodeId) {
    if (!this.requireAI()) return;
    const target = nodeId || this.ui.selectedNode || this.state.nodes[0]?.id;
    if (!target) return;
    const node = this.state.nodes.find(item => item.id === target);
    const prompt = [
      '【任务】围绕指定小学体育知识点生成多类型知识卡片草稿。',
      this.commonAIRules(),
      `知识点：${node?.title || ''}；已有学习目标：${node?.goal || '未填写'}；重难点：${node?.keyPoints || '未填写'}。`,
      '输出格式：每张卡片用“### 类型｜标题”开头，下一行写正文；类型只能从【动作要领、分解练习/教学步骤、易犯错误与纠正、游戏/比赛设计、体能与专项练习、安全提示、规则与裁判、评价标准、口令口诀、器材场地、教学反思/教研】中选。',
      '至少生成 5 张，正文每张 80–200 字；不要使用表格。',
    ].join('\n\n');
    const body = `
      <div class="kb-form-grid">
        <div class="kb-field full"><label>知识点</label><input value="${this.escapeHTML(node?.title || '')}" disabled></div>
        <div class="kb-field full"><div class="kb-stream" id="kbAICardStream">正在生成…内容会在这里流式显示。</div></div>
      </div>`;
    showModal('AI 整理卡片', body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.generateAICards('${target}', this)">开始生成</button>`, 'kb-modal');
  },

  async generateAICards(nodeId, button) {
    if (this.ui.streaming) { this.toast('正在生成中。'); return; }
    const node = this.state.nodes.find(item => item.id === nodeId);
    const prompt = [
      '【任务】围绕指定小学体育知识点生成多类型知识卡片草稿。',
      this.commonAIRules(),
      `知识点：${node?.title || ''}；已有学习目标：${node?.goal || '未填写'}；重难点：${node?.keyPoints || '未填写'}。`,
      '输出格式：每张卡片用“### 类型｜标题”开头，下一行写正文；类型只能从【动作要领、分解练习/教学步骤、易犯错误与纠正、游戏/比赛设计、体能与专项练习、安全提示、规则与裁判、评价标准、口令口诀、器材场地、教学反思/教研】中选。',
      '至少生成 5 张，正文每张 80–200 字；不要使用表格。',
    ].join('\n\n');
    const stream = document.getElementById('kbAICardStream');
    if (stream) stream.textContent = '';
    this.ui.streaming = true;
    try {
      const text = await this.runAIStream(prompt, chunk => { if (stream) stream.textContent += chunk; });
      this._aiDraft = { kind: 'cards', text, nodeId };
      button.textContent = '导入为草稿';
      button.onclick = () => this.applyAICardsDraft(button);
    } catch (error) {
      if (stream) stream.textContent += `\n\n生成失败：${error.message || error}`;
    } finally {
      this.ui.streaming = false;
    }
  },

  applyAICardsDraft(button) {
    const draft = this._aiDraft;
    if (!draft || draft.kind !== 'cards') return;
    const blocks = draft.text.split(/^###\s+/m).slice(1);
    let count = 0;
    blocks.forEach(block => {
      const [head, ...bodyLines] = block.trim().split(/\r?\n/);
      const [rawType, ...titleParts] = head.split(/[｜|]/);
      const type = this.CARD_TYPES.find(item => item === rawType.trim()) || '动作要领';
      const title = titleParts.join('｜').trim() || `${draft.nodeId} 卡片`;
      const body = bodyLines.join('\n').trim();
      if (!body) return;
      this.state.cards.push(this.normalizeCard({
        id: this.uid('C'), nodeId: draft.nodeId, type, title: title.slice(0, 80), body,
        source: 'AI草稿', review: '待核对', safety: this.safetyCheck(body), createdAt: this.today(), updatedAt: this.today(),
      }));
      count += 1;
    });
    if (!count) {
      this.state.cards.push(this.normalizeCard({
        id: this.uid('C'), nodeId: draft.nodeId, type: '动作要领', title: 'AI 整理草稿（待拆分）',
        body: draft.text.slice(0, 12000), source: 'AI草稿', review: '待核对', safety: this.safetyCheck(draft.text),
        createdAt: this.today(), updatedAt: this.today(),
      }));
      count = 1;
    }
    this._aiDraft = null;
    this.save();
    closeModal(button);
    this.render();
    this.toast(`已导入 ${count} 张 AI 卡片草稿，请核对。`);
  },

  async runAIStream(prompt, onDelta) {
    if (typeof AIConfig === 'undefined' || !AIConfig.buildRequestBody) throw new Error('AIConfig 未加载');
    const body = AIConfig.buildRequestBody('assistant', { prompt });
    const headers = { 'Content-Type': 'application/json' };
    if (typeof Auth !== 'undefined' && typeof Auth.getPassword === 'function' && Auth.getPassword()) {
      headers['X-Admin-Password'] = Auth.getPassword();
    }
    const response = await fetch('/api/ai', { method: 'POST', headers, body: JSON.stringify(body) });
    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try { message = (await response.json())?.error || message; } catch (error) { /* 忽略 */ }
      throw new Error(message);
    }
    let text = '';
    await this.readSSE(response, chunk => { text += chunk; if (onDelta) onDelta(chunk); });
    if (!text.trim()) throw new Error('AI 返回内容为空，请重试。');
    return text;
  },

  async readSSE(response, onDelta) {
    if (!response.body || typeof response.body.getReader !== 'function') {
      const text = await response.text();
      if (text) onDelta(text);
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
            if (eventName === 'error' || eventName === 'truncated') {
              onDelta(`\n\n[${eventName}] ${payload?.warning || '生成可能不完整，请重试。'}\n\n`);
              return;
            }
            const delta = payload?.choices?.[0]?.delta?.content;
            if (delta) onDelta(delta);
          } catch (error) { /* 忽略单帧解析失败 */ }
        });
        index = buffer.indexOf('\n\n');
      }
    }
  },

  /* ============================ 掌握情况 ============================ */

  fitnessSummary() {
    const records = (typeof DB !== 'undefined' && typeof DB.getFitnessRecords === 'function') ? DB.getFitnessRecords() : [];
    const classes = (typeof DB !== 'undefined' && typeof DB.getFitnessClasses === 'function') ? DB.getFitnessClasses() : [];
    const byClass = new Map();
    classes.forEach(item => byClass.set(`${item.grade}|${item.class}`, { grade: item.grade, className: item.class, records: [] }));
    records.forEach(record => {
      const key = `${record.grade || ''}|${record.class || ''}`;
      if (!byClass.has(key)) byClass.set(key, { grade: record.grade || '', className: record.class || '', records: [] });
      byClass.get(key).records.push(record);
    });
    const itemStats = new Map();
    const rows = [...byClass.values()].map(entry => {
      const latest = new Map();
      entry.records.forEach(record => {
        const id = String(record.studentId || record.studentName || '');
        const key = `${id}|${record.testType}`;
        const old = latest.get(key);
        if (!old || String(record.testDate || '').localeCompare(String(old.testDate || '')) > 0) latest.set(key, record);
      });
      const students = new Map();
      latest.forEach(record => {
        const id = String(record.studentId || record.studentName || '');
        if (!students.has(id)) students.set(id, { gender: record.gender, grade: record.grade, records: [] });
        students.get(id).records.push(record);
        const level = (typeof DB !== 'undefined' && typeof DB.getGrade === 'function')
          ? DB.getGrade(record.value, record.testType, record.gender, record.grade)?.level || '' : '';
        if (/不及格|偏胖|肥胖|偏瘦/.test(level)) {
          const name = (typeof DB !== 'undefined' && Array.isArray(DB.FITNESS_ITEMS))
            ? (DB.FITNESS_ITEMS.find(item => item.key === record.testType)?.name || record.testType) : record.testType;
          itemStats.set(name, (itemStats.get(name) || 0) + 1);
        }
      });
      let pass = 0, excellent = 0;
      students.forEach(student => {
        const annual = (typeof DB !== 'undefined' && typeof DB.getAnnualFitnessSummary === 'function')
          ? DB.getAnnualFitnessSummary(student.records, student.grade, student.gender) : null;
        if (annual?.level === '优秀') excellent += 1;
        if (annual && annual.level !== '不及格') pass += 1;
      });
      const total = students.size || 1;
      return {
        grade: entry.grade, className: entry.className, count: students.size,
        passRate: Math.round((pass / total) * 100), excellentRate: Math.round((excellent / total) * 100),
      };
    });
    const weak = [...itemStats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count }));
    return { rows, weak, totalRecords: records.length };
  },

  teamSummary() {
    let raw = {};
    try {
      raw = (typeof Store !== 'undefined' && typeof Store.read === 'function') ? (Store.read('pe_team_training_v1', {}) || {}) : {};
    } catch (error) { /* 忽略 */ }
    const players = Array.isArray(raw.players) ? raw.players : [];
    return players.map(player => ({
      id: player.id, name: player.name || '未命名队员',
      gradeClass: player.gradeClass || '', position: player.position || '',
      records: Array.isArray(player.records) ? player.records.slice(-3) : [],
    }));
  },

  renderMastery() {
    const fitness = this.fitnessSummary();
    const team = this.teamSummary();
    const checks = [...this.state.checks].reverse();
    const weakText = fitness.weak.map(item => `${item.name}（${item.count} 人次）`).join('、') || '暂无明显弱项';
    return `
      <section class="kb-panel">
        <div class="kb-panel-head">
          <h2>掌握情况</h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="kb-btn small" onclick="SportsKB.generatePracticeAdvice()">✨ 生成练习建议</button>
            <button class="kb-btn small primary" onclick="SportsKB.openCheckModal()">＋ 课堂技能抽查</button>
          </div>
        </div>
        <div class="kb-mastery-stats">
          <div class="kb-stat"><div class="kb-stat-label">体测记录</div><div class="kb-stat-value">${fitness.totalRecords}</div></div>
          <div class="kb-stat"><div class="kb-stat-label">班级</div><div class="kb-stat-value">${fitness.rows.length}</div></div>
          <div class="kb-stat"><div class="kb-stat-label">校队队员</div><div class="kb-stat-value">${team.length}</div></div>
          <div class="kb-stat"><div class="kb-stat-label">抽查记录</div><div class="kb-stat-value">${checks.length}</div></div>
        </div>
        <div class="kb-section">
          <div class="kb-section-title"><span>最需要加强</span><span>${weakText}</span></div>
        </div>
        <div class="kb-table-wrap">
          <table class="kb-table">
            <thead><tr><th>年级班级</th><th>体测人数</th><th>达标率</th><th>优秀率</th><th>操作</th></tr></thead>
            <tbody>${fitness.rows.length ? fitness.rows.map(row => `
              <tr><td>${this.escapeHTML(`${row.grade}${row.className}`)}</td><td>${row.count}</td>
                <td><div class="kb-bar"><span style="width:${row.passRate}%"></span></div>${row.passRate}%</td>
                <td>${row.excellentRate}%</td>
                <td><button class="kb-btn small" onclick="SportsKB.generatePracticeAdvice('${this.escapeHTML(`${row.grade}|${row.className}`)}')">生成练习建议</button></td></tr>`).join('')
              : '<tr><td colspan="5" class="kb-empty">暂无体测数据</td></tr>'}</tbody>
          </table>
        </div>
        <div class="kb-section">
          <div class="kb-section-title"><span>校队队员成长记录</span><span>只读汇总</span></div>
          ${team.length ? team.map(player => `<div class="kb-row">
            <div class="kb-row-main"><div class="kb-row-title">${this.escapeHTML(player.name)} · ${this.escapeHTML(player.position || '位置未定')}</div>
              <div class="kb-row-meta">${this.escapeHTML(player.gradeClass)} · ${player.records.map(record => this.escapeHTML(record.content || '')).join('；') || '暂无成长记录'}</div></div>
          </div>`).join('') : '<div class="kb-empty">暂无校队队员档案</div>'}
        </div>
        <div class="kb-section">
          <div class="kb-section-title"><span>课堂技能抽查记录</span><span>共 ${checks.length} 条</span></div>
          ${checks.length ? checks.map(check => `<div class="kb-row">
            <div class="kb-row-main"><div class="kb-row-title">${this.escapeHTML(check.date)} · ${this.escapeHTML(check.target)} · ${this.escapeHTML(check.item)}</div>
              <div class="kb-row-meta">${this.escapeHTML(check.note)}</div></div>
            <span class="kb-badge ${check.status === '熟练掌握' ? 'green' : check.status === '未达标' ? 'red' : 'orange'}">${this.escapeHTML(check.status)}</span>
            <button class="kb-btn small danger" onclick="SportsKB.deleteCheck('${check.id}')">删除</button>
          </div>`).join('') : '<div class="kb-empty">还没有抽查记录，点击右上角新增。</div>'}
        </div>
      </section>`;
  },

  openCheckModal() {
    const classes = (typeof DB !== 'undefined' && typeof DB.getFitnessClasses === 'function') ? DB.getFitnessClasses() : [];
    const players = this.teamSummary();
    const body = `
      <div class="kb-form-grid">
        <div class="kb-field"><label>日期</label><input type="date" id="kbCheckDate" value="${this.today()}"></div>
        <div class="kb-field"><label>对象类型</label><select id="kbCheckType" onchange="SportsKB.updateCheckTargets()">
          <option value="class">班级</option><option value="player">校队队员</option></select></div>
        <div class="kb-field full"><label>班级 / 队员</label><select id="kbCheckTarget">
          ${classes.map(item => `<option value="${this.escapeHTML(`${item.grade}${item.class}`)}">${this.escapeHTML(`${item.grade}${item.class}`)}</option>`).join('')}
          ${players.map(player => `<option value="${this.escapeHTML(player.name)}" hidden data-player="1">${this.escapeHTML(player.name)}</option>`).join('')}
        </select></div>
        <div class="kb-field full"><label>项目 / 知识点</label><input id="kbCheckItem" placeholder="如：正面双手垫球 / 立定跳远"></div>
        <div class="kb-field"><label>状态</label><select id="kbCheckStatus">${this.CHECK_STATUS.map(status => `<option>${status}</option>`).join('')}</select></div>
        <div class="kb-field"><label>备注</label><input id="kbCheckNote" placeholder="如：击球点偏高"></div>
      </div>`;
    showModal('新增课堂技能抽查记录', body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.saveCheckModal(this)">保存</button>`, 'kb-modal');
  },

  updateCheckTargets() {
    const type = this.value('kbCheckType');
    document.querySelectorAll('#kbCheckTarget option').forEach(option => {
      option.hidden = type === 'class' ? option.dataset.player === '1' : option.dataset.player !== '1';
    });
  },

  saveCheckModal(button) {
    const target = this.value('kbCheckTarget');
    const item = this.value('kbCheckItem');
    if (!target || !item) { this.toast('请填写对象和项目。', 'error'); return; }
    this.state.checks.push(this.normalizeCheck({
      id: this.uid('K'), date: this.value('kbCheckDate') || this.today(),
      targetType: this.value('kbCheckType'), target, item,
      status: this.value('kbCheckStatus'), note: this.value('kbCheckNote'),
      createdAt: this.today(),
    }));
    this.save();
    closeModal(button);
    this.render();
    this.toast('抽查记录已保存。');
  },

  async deleteCheck(id) {
    if (!window.confirm('删除这条抽查记录？')) return;
    this.state.checks = this.state.checks.filter(item => item.id !== id);
    console.info(`[体育知识库] 删除抽查记录：${id}`);
    const pending = this.save({ critical: true, delete: true, label: '知识库抽查删除' });
    this.render();
    await pending;
  },

  generatePracticeAdviceForNode(nodeId) {
    const node = this.state.nodes.find(item => item.id === nodeId);
    if (!node) return;
    const body = `<div class="kb-stream" id="kbAdviceStream">正在生成…</div>`;
    showModal(`练习建议：${node.title}`, body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">关闭</button>
      <button class="btn btn-secondary" onclick="SportsKB.sendAdviceToAssistant()">发给 AI 助手</button>
      <button class="btn btn-primary" onclick="SportsKB.generateAdviceFromModal()">生成</button>`, 'kb-modal');
    this._advicePrompt = `请针对小学体育知识点「${node.title}」生成一份练习建议，包含动作要点、分层练习、组数次数、器材组织、纠错与安全提示。`;
  },

  generatePracticeAdvice(classKey) {
    let context = '';
    if (classKey) {
      const [grade, className] = classKey.split('|');
      const row = this.fitnessSummary().rows.find(item => item.grade === grade && item.className === className);
      if (row) context = `班级：${grade}${className}，体测人数 ${row.count}，达标率 ${row.passRate}%，优秀率 ${row.excellentRate}%。`;
    } else {
      context = `薄弱项目：${this.fitnessSummary().weak.map(item => `${item.name}${item.count}人次`).join('、') || '暂无'}。`;
    }
    this._advicePrompt = [
      '【任务】根据小学体育真实学情生成练习建议。',
      this.commonAIRules(),
      context,
      '请输出：①班级整体目标；②4周分层练习；③每节课的动作、组数/次数、队形器材；④易错纠正；⑤安全提示。',
    ].join('\n\n');
    const body = `<div class="kb-stream" id="kbAdviceStream">正在生成…</div>`;
    showModal('生成练习建议', body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">关闭</button>
      <button class="btn btn-secondary" onclick="SportsKB.sendAdviceToAssistant()">发给 AI 助手</button>
      <button class="btn btn-primary" onclick="SportsKB.generateAdviceFromModal()">生成</button>`, 'kb-modal');
  },

  async generateAdviceFromModal() {
    if (!this.requireAI()) return;
    const stream = document.getElementById('kbAdviceStream');
    if (stream) stream.textContent = '';
    try {
      const text = await this.runAIStream(this._advicePrompt || '请生成小学体育练习建议。', chunk => { if (stream) stream.textContent += chunk; });
      this._adviceText = text;
    } catch (error) {
      if (stream) stream.textContent += `\n\n生成失败：${error.message || error}`;
    }
  },

  sendAdviceToAssistant() {
    try {
      sessionStorage.setItem('pe_sports_kb_handoff_prompt', this._advicePrompt || '');
      window.location.href = 'ai-assistant.html';
    } catch (error) {
      this.toast('无法跳转，请手动复制提示词。', 'error');
    }
  },

  /* ============================ 工作手册 ============================ */

  manualCounts(category) {
    if (category === '全部资料') return this.state.manual.length;
    if (category === '近期要办') return this.state.manual.filter(item => {
      const days = this.daysUntil(item.due);
      return days !== null && days <= 30;
    }).length;
    if (category === '收藏') return this.state.manual.filter(item => item.favorite).length;
    return this.state.manual.filter(item => item.category === category).length;
  },

  filteredManual() {
    const query = String(this.ui.manualSearch || '').trim().toLowerCase();
    const list = this.state.manual.filter(item => {
      if (this.ui.manualCategory === '近期要办') {
        const days = this.daysUntil(item.due);
        if (days === null || days > 30) return false;
      } else if (this.ui.manualCategory === '收藏') {
        if (!item.favorite) return false;
      } else if (this.ui.manualCategory !== '全部资料' && item.category !== this.ui.manualCategory) {
        return false;
      }
      if (!query) return true;
      return [item.title, item.content, item.type, item.category, item.recordTarget, item.recordTopic,
        item.term, item.achievementCategory, ...(item.tags || [])].join(' ').toLowerCase().includes(query);
    });
    return list.sort((a, b) => {
      const aTime = a.recordDate || a.achievementTime || a.due || a.updatedAt || '';
      const bTime = b.recordDate || b.achievementTime || b.due || b.updatedAt || '';
      return String(bTime).localeCompare(String(aTime));
    });
  },

  renderManualSideItem(category, icon) {
    return `<button class="kb-side-item${category === this.ui.manualCategory ? ' active' : ''}" onclick="SportsKB.setManualCategory('${this.escapeHTML(category)}')">
      <span>${icon} ${this.escapeHTML(category)}</span><span class="kb-side-count">${this.manualCounts(category)}</span>
    </button>`;
  },

  renderManualSidebar() {
    const groupIcons = {
      '学生谈心/训练谈话': '💬', '家校沟通记录': '📞', '计划总结': '🗓️', '我的成果': '🏆',
      '教学比赛/优质课': '🏅', '课题教研': '🔬', '运动会/大课间方案与安全预案': '🏃',
      '校队训练比赛': '🏐', '职称评审/继续教育': '🎓', '学期总结反思': '📝', '器材场地检查': '🧰',
      '常用资料': '📌',
    };
    return `
      ${this.renderManualSideItem('全部资料', '📁')}
      ${this.renderManualSideItem('近期要办', '⏰')}
      ${this.renderManualSideItem('收藏', '⭐')}
      ${this.MANUAL_CATEGORY_GROUPS.map(group => `
        <div class="kb-side-group-title">${this.escapeHTML(group.title)}</div>
        ${group.items.map(category => this.renderManualSideItem(category, groupIcons[category] || '📁')).join('')}
      `).join('')}
      ${this.renderManualSideItem('常用资料', groupIcons['常用资料'])}
      <div class="kb-manual-side-actions">
        <button class="kb-btn small" onclick="document.getElementById('kbImportFile').click()">导入</button>
        <button class="kb-btn small" onclick="SportsKB.exportPackage()">导出</button>
      </div>`;
  },

  isSpecialManualCategory(category = this.ui.manualCategory) {
    return this.SPECIAL_MANUAL_CATEGORIES.includes(category);
  },

  currentTermStart() {
    const now = new Date();
    const month = now.getMonth() + 1;
    return month >= 9 ? `${now.getFullYear()}-09-01` : `${now.getFullYear()}-02-01`;
  },

  inCurrentTerm(date) {
    return Boolean(date && String(date) >= this.currentTermStart());
  },

  specialManualItems(category = this.ui.manualCategory) {
    const list = this.state.manual.filter(item => {
      if (category === '我的成果') return item.type === '成果';
      if (category === '计划总结') return item.type === '计划/总结';
      if (category === '学生谈心/训练谈话') {
        return item.type === '记录' && (item.recordKind === 'talk' || (!item.recordKind && item.category === category));
      }
      if (category === '家校沟通记录') {
        return item.type === '记录' && (item.recordKind === 'contact' || (!item.recordKind && item.category === category));
      }
      return false;
    });
    return list.sort((a, b) => String(b.recordDate || b.achievementTime || b.updatedAt || '')
      .localeCompare(String(a.recordDate || a.achievementTime || a.updatedAt || '')));
  },

  filteredAchievements() {
    const category = this.ui.manualAchievementCategory;
    const range = this.ui.manualAchievementRange;
    const currentYear = new Date().getFullYear();
    return this.specialManualItems('我的成果').filter(item => {
      if (category !== '全部类别' && item.achievementCategory !== category) return false;
      if (range === '全部') return true;
      const year = Number(String(item.achievementTime || '').slice(0, 4));
      return Boolean(year && currentYear - year < (range === '近3年' ? 3 : 5));
    });
  },

  setManualFilter(key, value) {
    this.ui[key] = value;
    this.render();
  },

  renderManual() {
    const items = this.filteredManual();
    const groups = new Map();
    items.forEach(item => {
      if (!groups.has(item.category)) groups.set(item.category, []);
      groups.get(item.category).push(item);
    });
    const isSpecial = this.isSpecialManualCategory();
    return `
      <div class="kb-manual-layout">
        <aside class="kb-panel kb-manual-side">
          ${this.renderManualSidebar()}
        </aside>
        <section class="kb-panel kb-manual-main">
          ${isSpecial ? this.renderSpecialManualView() : `
            <div class="kb-manual-head">
              <div><h2>${this.escapeHTML(this.ui.manualCategory)}</h2><p style="margin:4px 0 0;color:#a3a7b0;font-size:12px;">共 ${items.length} 条资料</p></div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                <div class="kb-search" style="min-width:180px;"><span>🔍</span>
                  <input id="kbManualSearch" value="${this.escapeHTML(this.ui.manualSearch)}" placeholder="搜工作手册" oninput="SportsKB.updateSearch('manualSearch', this.value)"></div>
                <button class="kb-btn small" onclick="SportsKB.aiOrganizeManual()">✨ AI 整理通知</button>
                <button class="kb-btn small" onclick="SportsKB.sendManualToAI()">交给 AI 写</button>
              </div>
            </div>
            <div class="kb-manual-list">
              ${!items.length ? '<div class="kb-empty">暂无资料</div>' : [...groups.entries()].map(([category, list]) => `
                <div class="kb-manual-group">
                  <h3>${this.escapeHTML(category)} · ${list.length}</h3>
                  ${list.map(item => this.manualRowHTML(item)).join('')}
                </div>`).join('')}
            </div>`}
        </section>
      </div>`;
  },

  renderSpecialManualView() {
    const category = this.ui.manualCategory;
    if (category === '我的成果') return this.renderAchievementsView();
    if (category === '计划总结') return this.renderPlansView();
    if (category === '学生谈心/训练谈话') return this.renderTalkRecordsView();
    if (category === '家校沟通记录') return this.renderContactRecordsView();
    return '';
  },

  renderAchievementsView() {
    const all = this.specialManualItems('我的成果');
    const category = this.ui.manualAchievementCategory;
    const range = this.ui.manualAchievementRange;
    const list = this.filteredAchievements();
    const categoryPills = ['全部类别', ...this.ACHIEVEMENT_CATEGORIES];
    const rows = list.map(item => `
      <tr>
        <td>${this.escapeHTML(item.achievementTime || '—')}</td>
        <td>
          <div class="kb-achievement-name">${this.escapeHTML(item.title)}</div>
          ${item.note ? `<div class="kb-achievement-note">${this.escapeHTML(item.note)}</div>` : ''}
          ${item.image ? `<img class="kb-achievement-thumb" src="${item.image}" alt="证书缩略图">` : ''}
        </td>
        <td>${this.escapeHTML(item.achievementCategory || '—')}</td>
        <td><span class="kb-badge">${this.escapeHTML(item.level || '不分级')}</span></td>
        <td>${this.escapeHTML(item.rank || '—')}</td>
        <td>${this.escapeHTML(item.issuer || '—')}</td>
        <td class="kb-table-actions">
          <button class="kb-icon-btn" title="编辑" onclick="SportsKB.openManualModal('${item.id}')">✎</button>
          <button class="kb-icon-btn" title="删除" onclick="SportsKB.deleteManual('${item.id}')">🗑</button>
        </td>
      </tr>`).join('');
    return `
      <div class="kb-special-head">
        <div><h2>我的成果</h2><p>共 ${all.length} 项 · 评优、评职称填「主要业绩」时直接用</p></div>
        <div class="kb-special-actions">
          <button class="kb-btn small" onclick="SportsKB.copyAchievementTable()">复制表格</button>
          <button class="kb-btn small" onclick="SportsKB.printCurrentManualView()">打印</button>
          <button class="kb-btn small" onclick="SportsKB.useAchievementsForWriting()">用这些成果写材料</button>
          <button class="kb-btn small primary" onclick="SportsKB.openManualType('成果')">＋ 记一项</button>
        </div>
      </div>
      <div class="kb-special-filters">
        <div class="kb-filter-row">${categoryPills.map(value => `<button class="kb-filter-pill${value === category ? ' active' : ''}" onclick="SportsKB.setManualFilter('manualAchievementCategory', '${this.escapeHTML(value)}')">${this.escapeHTML(value)}</button>`).join('')}</div>
        <div class="kb-filter-row">${['全部', '近3年', '近5年'].map(value => `<button class="kb-filter-pill${value === range ? ' active' : ''}" onclick="SportsKB.setManualFilter('manualAchievementRange', '${value}')">${value}</button>`).join('')}</div>
      </div>
      <div class="kb-achievement-table-wrap">
        <table class="kb-achievement-table">
          <thead><tr><th>时间</th><th>名称</th><th>类别</th><th>级别</th><th>等级 / 名次</th><th>颁发单位</th><th>操作</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="7" class="kb-empty">暂无成果</td></tr>'}</tbody>
        </table>
      </div>`;
  },

  renderPlansView() {
    const all = this.specialManualItems('计划总结');
    return `
      <div class="kb-special-head">
        <div><h2>计划总结</h2><p>${all.length} 篇 · 教学工作和校队训练的学期计划、总结</p></div>
        <div class="kb-special-actions">
          <button class="kb-btn small primary" onclick="SportsKB.openManualType('计划/总结')">＋ 自己写一篇</button>
        </div>
      </div>
      <div class="kb-ai-cards">
        <button class="kb-ai-card" onclick="SportsKB.openPlanAICard('teaching')">
          <b>教学工作总结 / 计划</b><span>用任教班级的体测、课堂表现等来写</span>
        </button>
        <button class="kb-ai-card" onclick="SportsKB.openPlanAICard('team')">
          <b>校队训练工作总结 / 计划</b><span>用校队训练记录、队员成长档案来写</span>
        </button>
      </div>
      <p class="kb-ai-note">AI 写好以后，把内容粘贴到「自己写一篇」，就能继续编辑、打印、导出 Word。</p>
      <div class="kb-manual-list">
        ${all.length ? all.map(item => this.manualRowHTML(item)).join('') : '<div class="kb-empty">暂无计划总结</div>'}
      </div>`;
  },

  renderRecordRow(item, kind) {
    const method = item.recordMethod || (kind === 'talk' ? '谈心谈话' : '家校沟通');
    const followup = item.recordFollowup ? `<span class="kb-record-followup">跟进：${this.escapeHTML(item.recordFollowup)}</span>` : '';
    return `<div class="kb-record-row">
      <div class="kb-record-summary" onclick="SportsKB.toggleManual('${item.id}')">
        <span class="kb-record-date">${this.escapeHTML(item.recordDate || '—')}</span>
        <span class="kb-record-target">${this.escapeHTML(item.recordTarget || '未填写对象')}</span>
        <span class="kb-badge">${this.escapeHTML(method)}</span>
        <span class="kb-record-topic">${this.escapeHTML(item.recordTopic || item.recordReason || '—')}</span>
        ${followup}
        <span class="kb-record-arrow">▾</span>
      </div>
      <div id="kbManualBody-${item.id}" style="display:none;" class="kb-manual-content">
        ${this.manualDetailHTML(item)}
        <div class="kb-manual-actions">
          <button class="kb-btn small" onclick="SportsKB.openManualModal('${item.id}')">编辑</button>
          <button class="kb-btn small" onclick="SportsKB.copyManual('${item.id}')">复制</button>
          <button class="kb-btn small" onclick="SportsKB.printCurrentManualView()">打印</button>
          <button class="kb-btn small danger" onclick="SportsKB.deleteManual('${item.id}')">删除</button>
        </div>
      </div>
    </div>`;
  },

  renderTalkRecordsView() {
    const all = this.specialManualItems('学生谈心/训练谈话');
    const termItems = all.filter(item => this.inCurrentTerm(item.recordDate));
    const scope = this.ui.manualTalkScope;
    const target = this.ui.manualTalkTarget;
    const targets = [...new Set(all.map(item => item.recordTarget).filter(Boolean))];
    const classes = [...new Set(all.map(item => item.recordClass).filter(Boolean))];
    const list = all.filter(item => (scope === '全部' || this.inCurrentTerm(item.recordDate))
      && (target === '全部' || item.recordTarget === target));
    return `
      <div class="kb-special-head">
        <div><h2>谈心谈话 / 训练谈话记录</h2><p>本学期 ${termItems.length} 次 · 覆盖 ${new Set(termItems.map(item => item.recordTarget).filter(Boolean)).size} 人 / 队员</p></div>
        <div class="kb-special-actions">
          <button class="kb-btn small" onclick="SportsKB.printCurrentManualView()">打印记录表</button>
          <button class="kb-btn small" onclick="SportsKB.exportCurrentManualViewWord()">导出 Word</button>
          <button class="kb-btn small primary" onclick="SportsKB.openRecordForm('talk')">＋ 写一条</button>
        </div>
      </div>
      <div class="kb-special-filters">
        <div class="kb-filter-row">${['本学期', '全部'].map(value => `<button class="kb-filter-pill${value === scope ? ' active' : ''}" onclick="SportsKB.setManualFilter('manualTalkScope', '${value}')">${value}</button>`).join('')}</div>
        <select class="kb-filter-select" onchange="SportsKB.setManualFilter('manualTalkTarget', this.value)">
          <option value="全部">全部对象 / 队员</option>
          ${targets.map(value => `<option ${value === target ? 'selected' : ''}>${this.escapeHTML(value)}</option>`).join('')}
        </select>
        ${classes.length ? `<span class="kb-filter-note">班级/组别：${classes.map(value => this.escapeHTML(value)).join('、')}</span>` : ''}
      </div>
      <div class="kb-record-list">${list.length ? list.map(item => this.renderRecordRow(item, 'talk')).join('') : '<div class="kb-empty">暂无谈话记录</div>'}</div>`;
  },

  renderContactRecordsView() {
    const all = this.specialManualItems('家校沟通记录');
    const termItems = all.filter(item => this.inCurrentTerm(item.recordDate));
    const scope = this.ui.manualContactScope;
    const classFilter = this.ui.manualContactClass;
    const classes = [...new Set(all.map(item => item.recordClass).filter(Boolean))];
    const list = all.filter(item => (scope === '全部' || this.inCurrentTerm(item.recordDate))
      && (classFilter === '全部' || item.recordClass === classFilter));
    return `
      <div class="kb-special-head">
        <div><h2>家校沟通 / 家访记录</h2><p>本学期 ${termItems.length} 次 · 覆盖 ${new Set(termItems.map(item => item.recordTarget).filter(Boolean)).size} 名学生</p></div>
        <div class="kb-special-actions">
          <button class="kb-btn small" onclick="SportsKB.printCurrentManualView()">打印记录表</button>
          <button class="kb-btn small" onclick="SportsKB.exportCurrentManualViewWord()">导出 Word</button>
          <button class="kb-btn small primary" onclick="SportsKB.openRecordForm('contact')">＋ 记一条</button>
        </div>
      </div>
      <div class="kb-special-filters">
        <div class="kb-filter-row">${['本学期', '全部'].map(value => `<button class="kb-filter-pill${value === scope ? ' active' : ''}" onclick="SportsKB.setManualFilter('manualContactScope', '${value}')">${value}</button>`).join('')}</div>
        <select class="kb-filter-select" onchange="SportsKB.setManualFilter('manualContactClass', this.value)">
          <option value="全部">全部班级</option>
          ${classes.map(value => `<option ${value === classFilter ? 'selected' : ''}>${this.escapeHTML(value)}</option>`).join('')}
        </select>
      </div>
      <div class="kb-record-list">${list.length ? list.map(item => this.renderRecordRow(item, 'contact')).join('') : '<div class="kb-empty">暂无家校沟通记录</div>'}</div>`;
  },

  manualMeta(type) {
    return this.MANUAL_TYPES.find(item => item.id === type) || { label: type, color: '#8b9099' };
  },

  manualItems(item) {
    if (Array.isArray(item.items)) return item.items;
    return String(item.content || '').split(/\r?\n/).filter(line => line.trim())
      .map(text => ({ text: String(text).replace(/^\s*[-*]\s*/, '').replace(/^\s*\d+[.、)]\s*/, '').trim(), done: false }))
      .filter(entry => entry.text);
  },

  manualSteps(item) {
    if (Array.isArray(item?.steps)) return item.steps;
    return this.manualLines(item).map(line => {
      const parts = String(line).split(/[:：]/);
      return { title: parts.shift()?.trim() || '', desc: parts.join('：').trim() };
    }).filter(entry => entry.title);
  },

  manualProgress(item) {
    const entries = this.manualItems(item);
    if (!entries.length) return item.progress || 0;
    return Math.round(entries.filter(entry => entry.done).length / entries.length * 100);
  },

  manualProgressText(item) {
    const entries = this.manualItems(item);
    if (!entries.length) return '';
    return `${entries.filter(entry => entry.done).length}/${entries.length}`;
  },

  manualLines(item) {
    return String(item.content || '').split(/\r?\n/).filter(line => line.trim())
      .map(line => String(line).replace(/^\s*[-*]\s*/, '').replace(/^\s*\d+[.、)]\s*/, '').trim())
      .filter(Boolean);
  },

  manualSummary(item) {
    if (item.type === '记录') {
      return [item.recordDate, item.recordTarget, item.recordTopic].filter(Boolean).join(' · ');
    }
    if (item.type === '成果') {
      return [item.achievementCategory, item.level, item.achievementTime || item.rank].filter(Boolean).join(' · ');
    }
    if (item.type === '计划/总结') {
      return [item.subType, item.term].filter(Boolean).join(' · ');
    }
    if (item.type === '流程') {
      return `${this.manualSteps(item).length} 步 · ${item.category}`;
    }
    return item.category || '';
  },

  markdownToHTML(text) {
    const lines = String(text || '').split(/\r?\n/);
    const html = [];
    let listOpen = false;
    const closeList = () => { if (listOpen) { html.push('</ul>'); listOpen = false; } };
    lines.forEach(raw => {
      const line = this.escapeHTML(raw).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      const heading = line.match(/^(#{1,3})\s+(.*)$/);
      if (heading) {
        closeList();
        const level = Math.min(3, heading[1].length + 1);
        html.push(`<h${level}>${heading[2]}</h${level}>`);
        return;
      }
      if (/^[一二三四五六七八九十]+、\s*\S/.test(line)) {
        closeList();
        html.push(`<h4>${line}</h4>`);
        return;
      }
      if (/^[-*]\s+/.test(line)) {
        if (!listOpen) { html.push('<ul>'); listOpen = true; }
        html.push(`<li>${line.replace(/^[-*]\s+/, '')}</li>`);
        return;
      }
      closeList();
      if (/^\|.*\|$/.test(line)) {
        const cells = line.slice(1, -1).split('|').map(cell => cell.trim());
        if (cells.every(cell => /^:?-{2,}:?$/.test(cell))) return;
        html.push(`<p class="kb-md-table-row">${cells.map(cell => `<span>${cell}</span>`).join('')}</p>`);
        return;
      }
      if (line.trim()) html.push(`<p>${line}</p>`);
    });
    closeList();
    return html.join('');
  },

  manualDetailHTML(item) {
    if (item.type === '清单') {
      const entries = this.manualItems(item);
      return `<div class="kb-manual-progress-label">进度 ${this.manualProgressText(item)}</div>
        <div class="kb-progress"><span style="width:${this.manualProgress(item)}%"></span></div>
        <div class="kb-check-list">${entries.map((entry, index) => `
          <label class="kb-check-item${entry.done ? ' done' : ''}"><input type="checkbox" ${entry.done ? 'checked' : ''}
            onchange="SportsKB.toggleManualItem('${item.id}', ${index})"><span>${this.escapeHTML(entry.text)}</span></label>`).join('')}</div>
        <div class="kb-check-actions">
          <button type="button" class="kb-btn small" onclick="SportsKB.setManualItemsDone('${item.id}', false)">全部重置</button>
          <button type="button" class="kb-btn small" onclick="SportsKB.setManualItemsDone('${item.id}', true)">办完了</button>
        </div>`;
    }
    if (item.type === '流程') {
      const steps = this.manualSteps(item);
      return `<div class="kb-timeline">${steps.map((step, index) => `
        <div class="kb-timeline-step">
          <div class="kb-timeline-index">${index + 1}</div>
          <div class="kb-timeline-body"><b>${this.escapeHTML(step.title)}</b>${step.desc ? `<p>${this.escapeHTML(step.desc)}</p>` : ''}</div>
        </div>`).join('')}</div>`;
    }
    if (item.type === '要点') {
      const points = this.manualLines(item);
      return `<ul class="kb-point-list">${points.map(point => `<li>${this.escapeHTML(point)}</li>`).join('')}</ul>`;
    }
    if (item.type === '记录') {
      return `<div class="kb-manual-kv">
        <div><span>日期</span><b>${this.escapeHTML(item.recordDate || '—')}</b></div>
        <div><span>${item.recordKind === 'contact' ? '班级 / 学生' : '班级 / 队员'}</span><b>${this.escapeHTML([item.recordClass, item.recordTarget].filter(Boolean).join(' · ') || '—')}</b></div>
        <div><span>方式 / 地点</span><b>${this.escapeHTML(item.recordMethod || item.recordLocation || '—')}</b></div>
        <div><span>主题 / 缘由</span><b>${this.escapeHTML(item.recordTopic || '—')}</b></div>
        <div><span>记录内容</span><b>${this.escapeHTML(item.content || '—')}</b></div>
        <div><span>表现 / 反馈</span><b>${this.escapeHTML(item.recordAttitude || '—')}</b></div>
        <div><span>后续跟进</span><b>${this.escapeHTML(item.recordFollowup || '—')}</b></div>
      </div>`;
    }
    if (item.type === '成果') {
      return `<div class="kb-manual-kv">
        <div><span>成果名称</span><b>${this.escapeHTML(item.title)}</b></div>
        <div><span>类别</span><b>${this.escapeHTML(item.achievementCategory || '—')}</b></div>
        <div><span>时间</span><b>${this.escapeHTML(item.achievementTime || '—')}</b></div>
        <div><span>等级 / 名次</span><b>${this.escapeHTML(item.rank || '—')}</b></div>
        <div><span>级别</span><b>${this.escapeHTML(item.level || '不分级')}</b></div>
        <div><span>颁发单位</span><b>${this.escapeHTML(item.issuer || '—')}</b></div>
        <div><span>备注</span><b>${this.escapeHTML(item.note || '—')}</b></div>
      </div>${item.image ? `<img class="kb-achievement-image" src="${item.image}" alt="成果证书">` : ''}`;
    }
    if (item.type === '计划/总结' || item.type === '文稿' || item.type === '模板') {
      return `<div class="kb-markdown">${this.markdownToHTML(item.content)}</div>`;
    }
    return `<div class="kb-markdown">${this.markdownToHTML(item.content)}</div>`;
  },

  manualRowHTML(item) {
    const days = this.daysUntil(item.due);
    const dueClass = days !== null && days < 0 ? ' overdue' : '';
    const meta = this.manualMeta(item.type);
    const isChecklist = item.type === '清单';
    return `<div class="kb-manual-row">
      <div class="kb-manual-summary" onclick="SportsKB.toggleManual('${item.id}')">
        <span class="kb-badge" style="background:${this.escapeHTML(meta.color)}1a;color:${this.escapeHTML(meta.color)}">${this.escapeHTML(meta.label)}</span>
        <span class="kb-manual-title">${this.escapeHTML(item.title)}</span>
        <span class="kb-manual-summary-text">${this.escapeHTML(this.manualSummary(item))}</span>
        ${item.type === '流程' ? `<span class="kb-manual-steps">${this.manualSteps(item).length} 步</span>` : ''}
        ${isChecklist ? `<span class="kb-manual-progress-text">${this.manualProgressText(item)}</span>` : ''}
        ${isChecklist ? `<span class="kb-progress"><span style="width:${this.manualProgress(item)}%"></span></span>` : ''}
        ${item.due ? `<span class="kb-due${dueClass}">${this.escapeHTML(this.dueLabel(item.due))}</span>` : ''}
        <span class="kb-manual-star" onclick="event.stopPropagation();SportsKB.toggleManualFav('${item.id}')">${item.favorite ? '★' : '☆'}</span>
      </div>
      <div id="kbManualBody-${item.id}" style="display:none;" class="kb-manual-content">
        ${this.manualDetailHTML(item)}
        <div class="kb-manual-actions">
          <button class="kb-btn small" onclick="SportsKB.openManualModal('${item.id}')">编辑</button>
          <button class="kb-btn small" onclick="SportsKB.copyManual('${item.id}')">复制内容</button>
          <button class="kb-btn small" onclick="SportsKB.printManual()">打印</button>
          <button class="kb-btn small danger" onclick="SportsKB.deleteManual('${item.id}')">删除</button>
        </div>
      </div>
    </div>`;
  },

  toggleManualItem(id, index) {
    const item = this.state.manual.find(entry => entry.id === id);
    if (!item) return;
    const entries = this.manualItems(item);
    if (!entries[index]) return;
    entries[index].done = !entries[index].done;
    item.items = entries;
    item.progress = this.manualProgress(item);
    item.updatedAt = this.today();
    this.save();
    const body = document.getElementById(`kbManualBody-${id}`);
    const wasOpen = Boolean(body?.style && body.style.display !== 'none');
    this.render();
    if (wasOpen) {
      const next = document.getElementById(`kbManualBody-${id}`);
      if (next?.style) next.style.display = 'block';
    }
  },

  setManualItemsDone(id, done) {
    const item = this.state.manual.find(entry => entry.id === id);
    if (!item || item.type !== '清单') return;
    const entries = this.manualItems(item);
    entries.forEach(entry => { entry.done = Boolean(done); });
    item.items = entries;
    item.progress = this.manualProgress(item);
    item.updatedAt = this.today();
    this.save();
    const body = document.getElementById(`kbManualBody-${id}`);
    const wasOpen = Boolean(body?.style && body.style.display !== 'none');
    this.render();
    if (wasOpen) {
      const next = document.getElementById(`kbManualBody-${id}`);
      if (next?.style) next.style.display = 'block';
    }
  },

  setManualCategory(category) {
    this.ui.manualCategory = category;
    this.render();
  },

  toggleManual(id) {
    const node = document.getElementById(`kbManualBody-${id}`);
    if (node) node.style.display = node.style.display === 'none' ? 'block' : 'none';
  },

  toggleManualFav(id) {
    const item = this.state.manual.find(entry => entry.id === id);
    if (!item) return;
    item.favorite = !item.favorite;
    const saved = this.save();
    console.info(`[体育知识库] 工作手册收藏切换：${item.title} → ${item.favorite ? '已收藏' : '未收藏'}`
      + `${saved ? '（已写入 Store 并同步云端）' : '（本机保存失败）'}`);
    /* 立即刷新星标、左侧「收藏」计数与当前筛选结果 */
    this.render();
  },

  manualFormField(label, control, full = false) {
    return `<div class="kb-field${full ? ' full' : ''}"><label>${label}</label>${control}</div>`;
  },

  manualDefaultCategory(type) {
    if (type === '记录') return '家校沟通记录';
    if (type === '计划/总结') return '计划总结';
    if (type === '成果') return '我的成果';
    return '教学比赛/优质课';
  },

  manualCategorySelect(item, type) {
    const selected = item?.category || this.manualDefaultCategory(type);
    return `<select id="kbManualCategory">${this.MANUAL_CATEGORIES.map(category => `
      <option ${category === selected ? 'selected' : ''}>${this.escapeHTML(category)}</option>`).join('')}</select>`;
  },

  manualPills(groupId, hiddenId, options, active) {
    return `<div class="kb-pill-group" id="${groupId}">
      ${options.map(option => {
        const value = typeof option === 'string' ? option : option.value;
        const label = typeof option === 'string' ? option : option.label;
        return `<button type="button" class="kb-pill${value === active ? ' active' : ''}" data-value="${this.escapeHTML(value)}"
          onclick="SportsKB.setManualPill(this, '${groupId}', '${hiddenId}')">${this.escapeHTML(label)}</button>`;
      }).join('')}
      <input type="hidden" id="${hiddenId}" value="${this.escapeHTML(active || '')}">
    </div>`;
  },

  setManualPill(button, groupId, hiddenId) {
    const group = document.getElementById(groupId);
    if (group) group.querySelectorAll('.kb-pill').forEach(node => node.classList.remove('active'));
    button.classList.add('active');
    const hidden = document.getElementById(hiddenId);
    if (hidden) hidden.value = button.dataset.value || '';
  },

  chooseManualType(type) {
    this.openManualType(type);
  },

  openManualType(type) {
    const next = this.MANUAL_TYPES.some(item => item.id === type) ? type : '要点';
    this.closeDropdowns();
    this.openManualForm(next, null);
  },

  openManualModal(id) {
    const item = id ? this.state.manual.find(entry => entry.id === id) : null;
    this.openManualForm(item?.type || '要点', item);
  },

  switchManualFormType(button) {
    const type = button?.dataset?.type;
    if (!this.MANUAL_BASIC_TYPES.includes(type)) return;
    /* 弹窗里已无收藏复选框；切换类型时从原资料继承收藏状态，新建则保持 false */
    const editingId = this.ui._manualEditingId || '';
    const original = editingId ? this.state.manual.find(entry => entry.id === editingId) : null;
    const draft = {
      id: editingId,
      type,
      title: this.value('kbManualTitle'),
      category: this.value('kbManualCategory'),
      content: this.value('kbManualContent'),
      due: this.value('kbManualDue'),
      link: this.value('kbManualLink'),
      tags: this.value('kbManualTags').split(/[、,，]/).map(item => item.trim()).filter(Boolean),
      favorite: original ? Boolean(original.favorite) : false,
    };
    const overlay = button?.closest?.('.modal-overlay');
    closeModal(button);
    if (overlay) overlay.remove();
    this.openManualForm(type, draft);
  },

  openRecordForm(kind, id = '') {
    const item = id ? this.state.manual.find(entry => entry.id === id) : null;
    this.openManualForm('记录', item, { kind: kind === 'contact' ? 'contact' : 'talk' });
  },

  openManualForm(type, item, options = {}) {
    const meta = this.manualMeta(type);
    const hint = meta.hint || '';
    const recordKind = options.kind || item?.recordKind
      || (this.ui.manualCategory === '家校沟通记录' ? 'contact' : 'talk');
    this.ui.manualType = type;
    this.ui._manualEditingId = item?.id || '';
    this._certificateDataURL = item?.image || '';
    this._certificateImageChanged = false;
    const title = this.manualFormField('标题 *', `<input id="kbManualTitle" value="${this.escapeHTML(item?.title || '')}" placeholder="${type === '成果' ? '如：区体育优质课评比 / 优秀教练员 / 论文' : ''}">`);
    const category = this.manualFormField('分类', this.manualCategorySelect(item, type));
    const tags = this.manualFormField('标签', `<input id="kbManualTags" value="${this.escapeHTML((item?.tags || []).join('、'))}" placeholder="选填，用逗号隔开">`, true);
    const hiddenType = `<input type="hidden" id="kbManualType" value="${this.escapeHTML(type)}">`;
    const contentField = (label, placeholder, rows = 7) => this.manualFormField(label,
      `<textarea id="kbManualContent" placeholder="${this.escapeHTML(placeholder)}">${this.escapeHTML(item?.content || '')}</textarea>`, true);
    let body = '';
    let modalTitle = item ? `编辑${meta.label}` : `新建${meta.label}`;
    const basicConfig = {
      '要点': { label: '要点', placeholder: '要求、条件、注意事项，一行一条' },
      '流程': { label: '步骤内容', placeholder: '一步一步怎么办，一行写一步；也可用「步骤名：说明」' },
      '清单': { label: '清单（一行一项）*', placeholder: '一行一项，进来以后可以逐项打勾。' },
      '模板': { label: '模板正文', placeholder: '常用的稿子、提纲和说法，用的时候复制' },
      '文稿': { label: '正文 *', placeholder: '成篇的文字。支持简单 Markdown：# 标题、- 列表、**加粗**、| 表格 |' },
    };

    if (this.MANUAL_BASIC_TYPES.includes(type)) {
      modalTitle = item ? '编辑资料' : '新建资料';
      const typePills = `<div class="kb-field full"><label>类型</label>
        <div class="kb-pill-group kb-manual-type-pills" id="kbManualFormTypes">
          ${this.MANUAL_BASIC_TYPES.map(basic => {
            const config = this.manualMeta(basic);
            return `<button type="button" class="kb-pill kb-type-pill${basic === type ? ' active' : ''}" data-type="${basic}"
              onclick="SportsKB.switchManualFormType(this)"><span class="kb-type-dot" style="background:${config.color}"></span>${basic}</button>`;
          }).join('')}
        </div>
        <p class="kb-type-hint">${this.escapeHTML(hint)}</p>
      </div>`;
      const config = basicConfig[type];
      const due = this.manualFormField('截止日期（选填）', `<input type="date" id="kbManualDue" value="${this.escapeHTML(item?.due || '')}">`);
      const link = this.manualFormField('相关链接', `<input id="kbManualLink" value="${this.escapeHTML(item?.link || '')}" placeholder="选填，如申报系统的网址">`);
      body = `${hiddenType}<div class="kb-form-grid">${typePills}${title}${category}
        ${contentField(config.label, config.placeholder)}${due}${link}${tags}</div>`;
    } else if (type === '记录') {
      const isTalk = recordKind !== 'contact';
      modalTitle = item ? (isTalk ? '编辑谈心谈话记录' : '编辑家校沟通记录')
        : (isTalk ? '写一条谈心谈话记录' : '记一条家校沟通记录');
      const methods = isTalk
        ? ['谈心谈话', '训练谈话', '赛前沟通', '赛后复盘']
        : ['电话', '微信', '到校沟通', '入户家访', '家长会'];
      const hiddenCategory = `<input type="hidden" id="kbManualCategory" value="${isTalk ? '学生谈心/训练谈话' : '家校沟通记录'}">`;
      const aiNotes = this.manualFormField('想让 AI 帮忙整理的话，在这里记几个要点',
        `<textarea id="kbManualRecordAINotes" placeholder="几个关键词就行，如：承认晚上玩手机到很晚；答应按时交作业。">${this.escapeHTML(item?.recordAINotes || '')}</textarea>`, true);
      body = `${hiddenType}<input type="hidden" id="kbManualRecordKind" value="${recordKind}">${hiddenCategory}<div class="kb-form-grid">
        ${this.manualFormField(isTalk ? '班级 / 组别' : '班级', `<input id="kbManualRecordClass" value="${this.escapeHTML(item?.recordClass || '')}" placeholder="${isTalk ? '如：五年级2班 / 校队' : '如：五年级2班'}">`)}
        ${this.manualFormField(isTalk ? '学生 / 队员 *' : '学生 *', `<input id="kbManualRecordTarget" value="${this.escapeHTML(item?.recordTarget || '')}" placeholder="${isTalk ? '选择或输入队员姓名' : '输入学生姓名'}">`)}
        ${this.manualFormField('日期', `<input type="date" id="kbManualRecordDate" value="${this.escapeHTML(item?.recordDate || this.today())}">`)}
        ${this.manualFormField(isTalk ? '地点' : '沟通方式', isTalk
          ? `<input id="kbManualRecordLocation" value="${this.escapeHTML(item?.recordLocation || '')}" placeholder="如：办公室">`
          : `<select id="kbManualRecordMethod">${methods.map(method => `<option ${method === (item?.recordMethod || methods[0]) ? 'selected' : ''}>${method}</option>`).join('')}</select>`)}
        ${this.manualFormField(isTalk ? '谈话缘由' : '沟通主题 / 缘由', `<input id="kbManualRecordTopic" value="${this.escapeHTML(item?.recordTopic || '')}" placeholder="${isTalk ? '如：最近上课走神、作业拖欠' : '如：作业习惯 / 训练出勤'}">`)}
        ${aiNotes}
        <div class="kb-field full"><div id="kbRecordAIStream" class="kb-ai-stream">AI 草稿会显示在这里，确认后再保存。</div></div>
        ${contentField(isTalk ? '谈话内容 *' : '沟通内容 *', isTalk ? '老师说了什么，学生怎么回应' : '沟通了什么，家长怎么反馈')}
        ${this.manualFormField(isTalk ? '学生的表现和态度' : '家长反馈 / 学生表现', `<textarea id="kbManualRecordAttitude" placeholder="${isTalk ? '学生的回应、态度变化' : '家长意见、学生表现'}">${this.escapeHTML(item?.recordAttitude || '')}</textarea>`, true)}
        ${this.manualFormField('后续跟进', `<textarea id="kbManualRecordFollowup" placeholder="谁、什么时候、做什么">${this.escapeHTML(item?.recordFollowup || '')}</textarea>`, true)}
        ${tags}</div>`;
    } else if (type === '计划/总结') {
      modalTitle = item ? '编辑计划 / 总结' : '新建计划 / 总结';
      const subType = item?.subType || '计划';
      body = `${hiddenType}<div class="kb-form-grid">
        ${this.manualFormField('类型', this.manualPills('kbManualSubTypes', 'kbManualSubType', ['计划', '总结'], subType))}
        ${this.manualFormField('学期', `<input id="kbManualTerm" value="${this.escapeHTML(item?.term || '')}" placeholder="如：2026—2027 学年 第一学期">`)}
        ${title}${category}
        ${contentField('正文 *', '成篇的文字。支持简单 Markdown：# 标题、- 列表、**加粗**、| 表格 |')}
        ${tags}</div>`;
    } else if (type === '成果') {
      modalTitle = item ? '编辑成果' : '记一项成果';
      const achievementCategory = item?.achievementCategory || this.ACHIEVEMENT_CATEGORIES[0];
      const level = item?.level || '不分级';
      body = `${hiddenType}<div class="kb-form-grid">
        ${this.manualFormField('类别', this.manualPills('kbManualAchievementCategories', 'kbManualAchievementCategory', this.ACHIEVEMENT_CATEGORIES, achievementCategory), true)}
        ${title}${category}
        ${this.manualFormField('时间', `<input type="month" id="kbManualAchievementTime" value="${this.escapeHTML(item?.achievementTime || '')}">`)}
        ${this.manualFormField('等级 / 名次', `<input id="kbManualRank" value="${this.escapeHTML(item?.rank || '')}" placeholder="如：一等奖、第 1 名、第 72 名">`)}
        ${this.manualFormField('颁发单位', `<input id="kbManualIssuer" value="${this.escapeHTML(item?.issuer || '')}" placeholder="证书上盖章的单位">`)}
        ${this.manualFormField('级别', this.manualPills('kbManualLevels', 'kbManualLevel', this.ACHIEVEMENT_LEVELS, level), true)}
        ${this.manualFormField('备注', `<input id="kbManualNote" value="${this.escapeHTML(item?.note || '')}" placeholder="选填，如：独立作者、课题主持人、证书编号">`, true)}
        <div class="kb-field full"><label>证书照片</label>
          <div class="kb-certificate-upload">
            <input type="file" id="kbCertificateInput" accept="image/*" onchange="SportsKB.handleCertificateImage(this)">
            <input type="hidden" id="kbCertificateData" value="${this.escapeHTML(item?.image || '')}">
            <div id="kbCertificatePreview" class="kb-certificate-preview">${item?.image ? `<img src="${item.image}" alt="证书预览">` : ''}</div>
            <button type="button" class="kb-btn small" onclick="SportsKB.clearCertificateImage()">移除图片</button>
          </div>
        </div>${tags}</div>`;
    }

    const footer = type === '记录' ? `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-secondary" onclick="SportsKB.organizeRecordFromModal(this)">AI 整理成记录</button>
      <button class="btn btn-primary" onclick="SportsKB.saveManualModal('${item?.id || ''}', this)">保存</button>` : `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-primary" onclick="SportsKB.saveManualModal('${item?.id || ''}', this)">保存</button>`;
    showModal(modalTitle, `<div class="kb-manual-form-body">${body}</div>`, footer, 'kb-modal kb-manual-modal');
  },

  saveManualModal(id, button) {
    const activeLegacyType = document.querySelector('#kbManualTypes .kb-pill.active')?.dataset.type;
    const type = this.value('kbManualType') || activeLegacyType || this.ui.manualType || '要点';
    let title = this.value('kbManualTitle');
    const content = String(document.getElementById('kbManualContent')?.value || this.value('kbManualContent') || '').trim();
    if (type === '记录' && !title) {
      title = this.value('kbManualRecordTopic') || this.value('kbManualRecordTarget') || '工作记录';
    }
    if (!title) { this.toast('标题不能为空。', 'error'); return; }
    if (type !== '成果' && !content) {
      this.toast(type === '计划/总结' ? '正文不能为空。' : type === '记录' ? '记录内容不能为空。' : '内容不能为空。', 'error');
      return;
    }
    const tags = this.value('kbManualTags').split(/[、,，]/).map(item => item.trim()).filter(Boolean);
    const existing = id ? this.state.manual.find(entry => entry.id === id) : null;
    /* 弹窗不再提供收藏选项：新建默认 false，编辑保留原状态 */
    const payload = {
      title, type,
      category: this.value('kbManualCategory') || this.manualDefaultCategory(type),
      content, due: this.value('kbManualDue'), link: this.value('kbManualLink'), tags,
      favorite: existing ? Boolean(existing.favorite) : false,
      progress: 0, updatedAt: this.today(),
    };

    if (type === '清单') {
      const lines = content.split(/\r?\n/).filter(line => line.trim());
      payload.items = lines.map(line => ({
        text: String(line).replace(/^\s*[-*]\s*\[[x ]\]\s*/i, '').replace(/^\s*[-*]\s*/, '').replace(/^\s*\d+[.、)]\s*/, '').trim(),
        done: /\[x\]|☑|✓/i.test(line),
      })).filter(entry => entry.text);
      const done = payload.items.filter(entry => entry.done).length;
      payload.progress = payload.items.length ? Math.round(done / payload.items.length * 100) : 0;
    }
    if (type === '流程') {
      payload.steps = this.manualSteps({ content }).map(step => ({
        title: step.title,
        desc: step.desc,
      }));
    }
    if (type === '计划/总结') {
      payload.subType = this.value('kbManualSubType') || '计划';
      payload.term = this.value('kbManualTerm');
    }
    if (type === '成果') {
      payload.achievementCategory = this.value('kbManualAchievementCategory') || this.ACHIEVEMENT_CATEGORIES[0];
      payload.level = this.value('kbManualLevel') || '不分级';
      payload.achievementTime = this.value('kbManualAchievementTime');
      payload.rank = this.value('kbManualRank');
      payload.issuer = this.value('kbManualIssuer');
      payload.note = this.value('kbManualNote');
      /* 显式区分：未动照片 → 保留原值；已替换/已移除 → 用表单当前值，绝不回退旧图 */
      if (this._certificateImageChanged) {
        const image = this.value('kbCertificateData') || this._certificateDataURL || '';
        payload.image = image;
        payload.photo = image || null;
        payload.photoDataUrl = image || null;
      } else if (!existing) {
        /* 新建：表单里的隐藏字段就是唯一来源（可能由粘贴/脚本填入） */
        const image = this.value('kbCertificateData') || this._certificateDataURL || '';
        payload.image = image;
        payload.photo = image || null;
        payload.photoDataUrl = image || null;
      } else {
        payload.image = existing.image || '';
        payload.photo = existing.photo || null;
        payload.photoDataUrl = existing.photoDataUrl || null;
      }
    }
    if (type === '记录') {
      const kind = this.value('kbManualRecordKind') || existing?.recordKind || 'talk';
      payload.recordKind = kind;
      payload.category = kind === 'contact' ? '家校沟通记录' : '学生谈心/训练谈话';
      payload.recordDate = this.value('kbManualRecordDate') || this.today();
      payload.recordTarget = this.value('kbManualRecordTarget');
      payload.recordClass = this.value('kbManualRecordClass');
      payload.recordTopic = this.value('kbManualRecordTopic');
      payload.recordMethod = this.value('kbManualRecordMethod') || (kind === 'contact' ? '电话' : '谈心谈话');
      payload.recordLocation = this.value('kbManualRecordLocation');
      payload.recordAINotes = this.value('kbManualRecordAINotes');
      payload.recordAttitude = this.value('kbManualRecordAttitude');
      payload.recordFollowup = this.value('kbManualRecordFollowup');
    }

    if (existing) {
      /* 显式按字段赋值，避免展开/Object.assign 把旧 photo/image 悄悄带回来 */
      Object.keys(payload).forEach(key => { existing[key] = payload[key]; });
      if (type === '成果' && this._certificateImageChanged && !payload.image) {
        delete existing.photo;
        delete existing.photoDataUrl;
      }
      existing.id = id;
    } else {
      this.state.manual.push(this.normalizeManual({ id: this.uid('M'), ...payload, createdAt: this.today() }));
    }
    const imageChanged = this._certificateImageChanged;
    this._certificateDataURL = '';
    this._certificateImageChanged = false;
    if (type === '成果' && imageChanged) {
      this.save({ critical: true, label: '工作手册成果照片更新' });
    } else {
      this.save();
    }
    closeModal(button);
    this.render();
    this.toast(id ? '资料已更新。' : '资料已保存。');
  },

  async handleCertificateImage(input) {
    const file = input?.files?.[0];
    if (!file) return;
    if (!String(file.type || '').startsWith('image/')) {
      this.toast('请选择图片文件。', 'error');
      return;
    }
    try {
      const dataURL = await this.compressImage(file, 800, 300 * 1024);
      this._certificateDataURL = dataURL;
      this._certificateImageChanged = true;
      const hidden = document.getElementById('kbCertificateData');
      if (hidden) hidden.value = dataURL;
      const preview = document.getElementById('kbCertificatePreview');
      if (preview) preview.innerHTML = `<img src="${dataURL}" alt="证书预览">`;
    } catch (error) {
      this.toast('图片处理失败，请换一张试试。', 'error');
    }
  },

  clearCertificateImage() {
    this._certificateDataURL = '';
    this._certificateImageChanged = true;
    const input = document.getElementById('kbCertificateInput');
    if (input) input.value = '';
    const hidden = document.getElementById('kbCertificateData');
    if (hidden) hidden.value = '';
    const preview = document.getElementById('kbCertificatePreview');
    if (preview) preview.innerHTML = '';
  },

  async compressImage(file, maxSize, maxBytes) {
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(file);
    });
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('image failed'));
      img.src = source;
    });
    const scale = Math.min(1, maxSize / Math.max(image.width || maxSize, image.height || maxSize));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((image.width || maxSize) * scale));
    canvas.height = Math.max(1, Math.round((image.height || maxSize) * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    let quality = 0.72;
    let output = canvas.toDataURL('image/jpeg', quality);
    while (output.length * 0.75 > maxBytes && quality > 0.3) {
      quality -= 0.1;
      output = canvas.toDataURL('image/jpeg', quality);
    }
    return output;
  },

  currentManualViewItems() {
    const category = this.ui.manualCategory;
    if (category === '我的成果') return this.filteredAchievements();
    if (category === '计划总结') return this.specialManualItems('计划总结');
    if (category === '学生谈心/训练谈话') {
      return this.specialManualItems('学生谈心/训练谈话').filter(item =>
        (this.ui.manualTalkScope === '全部' || this.inCurrentTerm(item.recordDate))
        && (this.ui.manualTalkTarget === '全部' || item.recordTarget === this.ui.manualTalkTarget));
    }
    if (category === '家校沟通记录') {
      return this.specialManualItems('家校沟通记录').filter(item =>
        (this.ui.manualContactScope === '全部' || this.inCurrentTerm(item.recordDate))
        && (this.ui.manualContactClass === '全部' || item.recordClass === this.ui.manualContactClass));
    }
    return this.filteredManual();
  },

  manualViewText(items) {
    if (this.ui.manualCategory === '我的成果') {
      const rows = items.map(item => [item.achievementTime, item.title, item.achievementCategory,
        item.level, item.rank, item.issuer, item.note].filter(Boolean).join('\t'));
      return ['时间\t名称\t类别\t级别\t等级/名次\t颁发单位\t备注', ...rows].join('\n');
    }
    return items.map(item => {
      if (item.type === '记录') {
        return [item.recordDate, item.recordClass, item.recordTarget, item.recordMethod,
          item.recordTopic, item.content, item.recordAttitude, item.recordFollowup].join('\t');
      }
      if (item.type === '计划/总结') {
        return `${item.subType || '计划'}\t${item.term}\t${item.title}\n${item.content}`;
      }
      return `${item.title}\t${item.category}\n${item.content}`;
    }).join('\n\n');
  },

  async copyAchievementTable() {
    const text = this.manualViewText(this.filteredAchievements());
    await this.writeClipboard(text);
    this.toast('成果表格已复制。');
  },

  useAchievementsForWriting() {
    const list = this.filteredAchievements();
    if (!list.length) { this.toast('当前没有可用成果。', 'error'); return; }
    const summary = list.map(item => `- ${item.achievementTime || '时间待补'}｜${item.title}｜${item.achievementCategory}｜${item.level}｜${item.rank || ''}`).join('\n');
    const prompt = `请根据以下小学体育教师成果，整理一段用于评优/职称材料的“主要业绩”文字，突出体育教学、校队训练与学生发展，不要夸大：\n${summary}`;
    try {
      sessionStorage.setItem('pe_sports_kb_handoff_prompt', prompt);
      window.location.href = 'ai-assistant.html';
    } catch (error) {
      this.download('成果材料提示词.txt', prompt, 'text/plain;charset=utf-8');
      this.toast('已导出提示词文本。');
    }
  },

  printCurrentManualView() {
    const win = window.open('', '_blank');
    if (!win) { this.toast('浏览器拦截了打印窗口。', 'error'); return; }
    const title = this.ui.manualCategory;
    const text = this.manualViewText(this.currentManualViewItems());
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${this.escapeHTML(title)}</title>
      <style>body{font-family:system-ui,sans-serif;padding:24px;line-height:1.7}pre{white-space:pre-wrap;font:inherit}</style></head><body>
      <h2>${this.escapeHTML(title)}</h2><pre>${this.escapeHTML(text)}</pre></body></html>`);
    win.document.close();
    win.print();
  },

  exportCurrentManualViewWord() {
    const title = this.ui.manualCategory;
    const text = this.manualViewText(this.currentManualViewItems());
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
      <h2>${this.escapeHTML(title)}</h2><pre>${this.escapeHTML(text)}</pre></body></html>`;
    this.download(`${title}_${this.today()}.doc`, html, 'application/msword;charset=utf-8');
    this.toast('已导出 Word 文档。');
  },

  openPlanAICard(scene) {
    const isTeam = scene === 'team';
    this._advicePrompt = [
      isTeam ? '【任务】写一份小学体育校队训练工作总结 / 计划。' : '【任务】写一份小学体育教学工作总结 / 计划。',
      isTeam ? '参考校队训练记录、队员成长档案、训练比赛成绩和出勤情况。' : '参考任教班级体测数据、课堂表现、运动习惯和安全教育情况。',
      '输出结构：一、基本情况；二、主要做法；三、成效与数据；四、问题与改进；五、下阶段计划。',
      '不要编造课标原文和具体数据，缺失数据写“待补充”。',
      this.commonAIRules(),
    ].join('\n\n');
    const body = `<div class="kb-stream" id="kbAdviceStream">点击“生成”后流式显示草稿…</div>`;
    showModal(isTeam ? 'AI 写校队训练总结 / 计划' : 'AI 写教学总结 / 计划', body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-secondary" onclick="SportsKB.sendAdviceToAssistant()">交给 AI 助手</button>
      <button class="btn btn-primary" onclick="SportsKB.generateAdviceFromModal()">生成</button>`, 'kb-modal');
  },

  recordStudentContext(target) {
    try {
      const fitness = typeof Store !== 'undefined' ? Store.read('pe_fitness_records', []) : [];
      const team = typeof Store !== 'undefined' ? Store.read('pe_team_training_v1', {}) : {};
      const raw = JSON.stringify({ fitness, team });
      return target && raw.includes(target) ? raw.slice(0, 3000) : '';
    } catch (error) {
      return '';
    }
  },

  async organizeRecordFromModal(button) {
    if (!this.requireAI()) return;
    const target = this.value('kbManualRecordTarget');
    const kind = this.value('kbManualRecordKind') === 'contact' ? '家校沟通' : '谈心谈话';
    const notes = this.value('kbManualRecordAINotes') || '请根据已填主题和对象整理。';
    const stream = document.getElementById('kbRecordAIStream');
    if (stream) stream.textContent = '正在整理…';
    const original = button.textContent;
    button.textContent = '整理中…';
    try {
      const prompt = [
        `【任务】把以下要点整理成一条小学体育教师${kind}记录。`,
        `对象：${target || '待补充'}；主题：${this.value('kbManualRecordTopic') || '待补充'}；日期：${this.value('kbManualRecordDate') || this.today()}。`,
        `要点：${notes}`,
        this.recordStudentContext(target),
        '输出四段，段首依次为：谈话内容：、学生的表现和态度：、后续跟进：、主题：。语言客观、具体、可直接粘贴，不编造数据。',
        this.commonAIRules(),
      ].filter(Boolean).join('\n\n');
      const text = await this.runAIStream(prompt, chunk => { if (stream) stream.textContent += chunk; });
      const section = name => {
        const match = text.match(new RegExp(`${name}[:：]\\s*([\\s\\S]*?)(?=(?:谈话内容|学生的表现和态度|后续跟进|主题)[:：]|$)`));
        return match ? match[1].trim() : '';
      };
      const content = section('谈话内容') || text;
      const attitude = section('学生的表现和态度');
      const followup = section('后续跟进');
      const topic = section('主题');
      const contentInput = document.getElementById('kbManualContent');
      if (contentInput) contentInput.value = content;
      if (attitude) {
        const node = document.getElementById('kbManualRecordAttitude');
        if (node) node.value = attitude;
      }
      if (followup) {
        const node = document.getElementById('kbManualRecordFollowup');
        if (node) node.value = followup;
      }
      if (topic) {
        const node = document.getElementById('kbManualRecordTopic');
        if (node && !node.value) node.value = topic;
      }
      this.toast('AI 草稿已填入，请确认后再保存。');
    } catch (error) {
      if (stream) stream.textContent = `整理失败：${error.message || error}`;
      this.toast(`AI 整理失败：${error.message || error}`, 'error');
    } finally {
      button.textContent = original;
    }
  },

  async deleteManual(id) {
    const item = this.state.manual.find(entry => entry.id === id);
    if (!item || !window.confirm(`删除「${item.title}」？`)) return;
    this.state.manual = this.state.manual.filter(entry => entry.id !== id);
    console.info(`[体育知识库] 删除工作手册条目：${item.title}`);
    const pending = this.save({ critical: true, delete: true, label: '知识库工作手册删除' });
    this.render();
    await pending;
  },

  async copyManual(id) {
    const item = this.state.manual.find(entry => entry.id === id);
    if (!item) return;
    await this.writeClipboard(`${item.title}\n${item.content}`);
    this.toast('已复制资料内容。');
  },

  printManual() {
    const win = window.open('', '_blank');
    if (!win) { this.toast('浏览器拦截了打印窗口。', 'error'); return; }
    const items = this.filteredManual();
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>体育工作手册</title></head><body>
      <h2>体育工作手册</h2>${items.map(item => `<h3>${this.escapeHTML(item.title)}</h3><p>${this.escapeHTML(item.content).replace(/\n/g, '<br>')}</p>`).join('<hr>')}
    </body></html>`);
    win.document.close();
    win.print();
  },

  aiOrganizeManual() {
    if (!this.requireAI()) return;
    this._advicePrompt = [
      '【任务】整理一份小学体育教师近期工作提醒清单。',
      this.commonAIRules(),
      '输出格式：每行一条“日期｜事项｜类型｜准备要点”，日期用 YYYY-MM-DD。',
      '分类参考：教学比赛/优质课、课题教研、运动会/大课间方案与安全预案、校队训练比赛、家校沟通、职称评优/继续教育、学期总结反思、器材场地检查。',
    ].join('\n\n');
    const body = `<div class="kb-stream" id="kbAdviceStream">点击“整理”后流式显示…</div>`;
    showModal('AI 整理通知', body, `
      <button class="btn btn-secondary" onclick="closeModal(this)">取消</button>
      <button class="btn btn-secondary" onclick="SportsKB.sendManualToAI()">交给 AI 写</button>
      <button class="btn btn-primary" onclick="SportsKB.generateAdviceFromModal()">整理</button>`, 'kb-modal');
  },

  sendManualToAI() {
    try {
      sessionStorage.setItem('pe_sports_kb_handoff_prompt', '请帮我写一份小学体育教师工作资料：');
      window.location.href = 'ai-assistant.html';
    } catch (error) { this.toast('无法跳转。', 'error'); }
  },

  /* ============================ 导入导出 ============================ */

  download(filename, content, mime = 'application/json;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  exportPackage() {
    const pack = { type: 'sports-kb-package', version: 1, exportedAt: new Date().toISOString(), ...this.compact() };
    this.download(`体育知识库_${this.today()}.json`, JSON.stringify(pack, null, 2));
    this.toast('知识包已导出。');
  },

  async importPackage(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || (!Array.isArray(parsed.nodes) && !Array.isArray(parsed.cards) && !Array.isArray(parsed.manual))) {
        throw new Error('不是有效的知识包');
      }
      this.state = this.normalize(parsed);
      this.initCollapseState(true);
      this.save();
      await this.saveCritical();
      this.render();
      this.toast('知识包已导入并保存。');
    } catch (error) {
      console.error('[体育知识库] 导入失败：', error);
      this.toast(`导入失败：${error.message || error}`, 'error');
    } finally {
      if (event?.target) event.target.value = '';
    }
  },
};

if (typeof window !== 'undefined') window.SportsKB = SportsKB;
if (typeof document !== 'undefined') {
  const boot = () => SportsKB.init();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
}
if (typeof module !== 'undefined' && module.exports) module.exports = SportsKB;
