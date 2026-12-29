/**
 * 体育知识库回归测试（node tests/knowledge-base-smoke.mjs）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SportsKB = require(path.join(ROOT, 'js/knowledge-base.js'));
const AIAssistant = require(path.join(ROOT, 'js/ai-assistant.js'));
const STORE_SOURCE = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
const LAYOUT_SOURCE = fs.readFileSync(path.join(ROOT, 'js/layout.js'), 'utf8');
const KB_SOURCE = fs.readFileSync(path.join(ROOT, 'js/knowledge-base.js'), 'utf8');
const DASHBOARD_SOURCE = fs.readFileSync(path.join(ROOT, 'js/dashboard.js'), 'utf8');
const DATA_SOURCE = fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8');
const SCHEMA_SOURCE = fs.readFileSync(path.join(ROOT, 'lib/store-schema.js'), 'utf8');
const SUPABASE_SOURCE = fs.readFileSync(path.join(ROOT, 'lib/supabase.js'), 'utf8');
const AI_SOURCE = fs.readFileSync(path.join(ROOT, 'js/ai-assistant.js'), 'utf8');
const FITNESS_SOURCE = fs.readFileSync(path.join(ROOT, 'js/fitness.js'), 'utf8');
const TEAM_SOURCE = fs.readFileSync(path.join(ROOT, 'js/team-training.js'), 'utf8');
const HTML_SOURCE = fs.readFileSync(path.join(ROOT, 'knowledge-base.html'), 'utf8');
const CSS_SOURCE = fs.readFileSync(path.join(ROOT, 'css/knowledge-base.css'), 'utf8');

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✅ ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`  ❌ ${name}\n     ${error.message}`);
  }
}
function assert(condition, message) { if (!condition) throw new Error(message); }
function equal(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}（期望 ${expected}，实际 ${actual}）`);
}
function includes(text, word, message) { assert(String(text).includes(word), message); }

let memory = {};
let savedLesson = null;
let aiRequestType = '';
let storeCalls = { write: [], writeCritical: [], marks: [], confirms: [], residues: [] };
let deletingKeys = new Map();
let clearedKeys = new Map();
global.Store = {
  deletingKeys,
  clearedKeys,
  read: key => (key in memory ? memory[key] : null),
  write: (key, value) => {
    storeCalls.write.push({ key, value });
    memory[key] = JSON.parse(JSON.stringify(value));
  },
  writeCritical: async (key, value, options = {}) => {
    storeCalls.writeCritical.push({ key, value, options });
    memory[key] = JSON.parse(JSON.stringify(value));
    return { ok: true };
  },
  markDeletePending: (key, label) => {
    storeCalls.marks.push({ key, label });
    deletingKeys.set(key, { at: Date.now() });
  },
  confirmDeletePending: key => {
    storeCalls.confirms.push(key);
    const marker = deletingKeys.get(key);
    if (marker) deletingKeys.set(key, { ...marker, confirmedAt: Date.now() });
  },
  markCleared: (key, at) => { clearedKeys.set(key, at); },
  unmarkCleared: key => { clearedKeys.delete(key); },
  isCleared: key => clearedKeys.get(key) || 0,
  clearKeyResidue: key => { storeCalls.residues.push(key); return { ok: true }; },
  onReady: () => () => {},
};
global.window = { confirm: () => true, location: { href: '' } };
global.closeModal = () => {};
global.showToast = () => {};
global.AIConfig = {
  isConfigured: () => true,
  buildRequestBody: (type, payload) => { aiRequestType = type; return { type, ...payload }; },
};
global.Auth = { getPassword: () => '' };
global.DB = {
  FITNESS_ITEMS: [{ key: 'standingJump', name: '立定跳远' }],
  getFitnessRecords: () => [
    { id: 'r1', studentId: 's1', studentName: '张小明', gender: '男', grade: '三年级', class: '2班', testType: 'standingJump', value: 90, testDate: '2026-06-01' },
    { id: 'r2', studentId: 's2', studentName: '李小红', gender: '女', grade: '三年级', class: '2班', testType: 'standingJump', value: 160, testDate: '2026-06-01' },
  ],
  getFitnessClasses: () => [{ grade: '三年级', class: '2班' }],
  getGrade: value => ({ level: value < 100 ? '不及格' : '优秀' }),
  getAnnualFitnessSummary: records => ({
    level: records.some(record => record.value < 100) ? '及格' : '优秀',
  }),
  addLessonPlan: plan => { savedLesson = plan; },
};

function mockInputs(values = {}, checks = {}, activePills = [], activeTypes = {}) {
  global.document = {
    getElementById: id => {
      if (id === 'kbTree') {
        return { addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [] };
      }
      return {
        value: values[id] ?? '',
        checked: Boolean(checks[id]),
        textContent: '',
        focus() {},
        select() {},
      };
    },
    querySelectorAll: selector => {
      if (selector.includes('kb-pill.active')) return activePills.map(tag => ({ dataset: { tag } }));
      return [];
    },
    querySelector: selector => {
      if (selector.includes('#kbCardTypes')) return { dataset: { type: activeTypes.card || '动作要领' } };
      if (selector.includes('#kbManualTypes')) return { dataset: { type: activeTypes.manual || '要点' } };
      return null;
    },
    addEventListener: () => {},
  };
}

function fresh() {
  memory = {};
  savedLesson = null;
  aiRequestType = '';
  storeCalls = { write: [], writeCritical: [], marks: [], confirms: [], residues: [] };
  deletingKeys = new Map();
  clearedKeys = new Map();
  SportsKB.state = SportsKB.defaults();
  SportsKB.ui.selectedNode = null;
  SportsKB.ui.expanded = {};
  SportsKB._collapseReady = false;
  SportsKB.ui.search = '';
  SportsKB.ui.tag = '全部';
  SportsKB.ui.cardSearch = '';
  SportsKB.ui.favoriteOnly = false;
  SportsKB.ui.manualCategory = '全部资料';
  SportsKB.ui.manualSearch = '';
  SportsKB.ui.manualType = '要点';
  SportsKB._certificateDataURL = '';
  return SportsKB.state;
}

console.log('\n🧪 体育知识库回归测试\n');

await test('① 页面、导航与样式入口齐备', () => {
  assert(/id:\s*'knowledge-base',\s*label:\s*'体育知识库'/.test(LAYOUT_SOURCE), '一级导航入口存在');
  includes(HTML_SOURCE, 'css/knowledge-base.css', '引入知识库样式');
  includes(HTML_SOURCE, 'js/knowledge-base.js', '引入知识库脚本');
  includes(CSS_SOURCE, '.kb-tree', '树形样式存在');
  includes(CSS_SOURCE, '.kb-card-grid', '卡片网格样式存在');
  includes(CSS_SOURCE, '.kb-manual-layout', '工作手册布局样式存在');
  includes(KB_SOURCE, 'renderHeaderActions', '顶部新建入口按页签渲染');
  includes(KB_SOURCE, 'manualNewMenuHTML', '工作手册类型选择菜单存在');
  includes(KB_SOURCE, '基础类型', '类型菜单包含基础类型分组');
  includes(KB_SOURCE, '专项记录', '类型菜单包含专项记录分组');
  includes(KB_SOURCE, 'openManualType', '选择类型后打开对应表单');
  includes(KB_SOURCE, 'toggleManualItem', '清单勾选状态持久化');
  includes(KB_SOURCE, 'markdownToHTML', '文稿与计划总结支持 Markdown 渲染');
  includes(KB_SOURCE, 'compressImage', '成果证书图片压缩后保存');
  includes(CSS_SOURCE, '.kb-new-menu', '类型菜单样式存在');
  includes(CSS_SOURCE, '.kb-manual-modal .modal-footer', '工作手册弹窗底部按钮对齐样式存在');
  assert(!KB_SOURCE.includes('kbManualFav'), '工作手册弹窗不再有收藏复选框');
  assert(!KB_SOURCE.includes('manualFavoriteField'), '收藏字段生成函数已删除');
  includes(KB_SOURCE, 'favorite: existing ? Boolean(existing.favorite) : false', '编辑保留收藏、新建默认未收藏');
  includes(KB_SOURCE, 'MANUAL_CATEGORY_GROUPS', '工作手册分类分组存在');
  includes(KB_SOURCE, 'MANUAL_CATEGORY_ALIASES', '旧分类别名映射存在');
  includes(KB_SOURCE, 'renderManualSidebar', '分组侧边栏渲染存在');
  includes(KB_SOURCE, 'switchManualFormType', '弹窗内可切换基础类型');
  includes(KB_SOURCE, 'setManualItemsDone', '清单支持全部重置和办完');
  includes(KB_SOURCE, 'kb-manual-type-pills', '基础类型胶囊样式存在');
  includes(CSS_SOURCE, '.kb-timeline', '流程时间线样式存在');
  includes(CSS_SOURCE, '.kb-check-item.done', '清单完成态删除线样式存在');
  includes(KB_SOURCE, 'kb-manual-steps', '流程步数标签存在');
  includes(CSS_SOURCE, '.kb-manual-steps', '流程步数标签样式存在');
  assert(/item\.type === '清单'[\s\S]{0,500}kb-progress/.test(KB_SOURCE), '进度条仅由清单类型渲染');
  assert(/\.kb-markdown\s*\{[^}]*font-size:\s*15px/.test(CSS_SOURCE), '文稿正文基础字号为 15px');
  assert(/\.kb-markdown h3,[\s\S]{0,160}font-size:\s*16px/.test(CSS_SOURCE), '小标题字号放大到 16px');
  assert(/\.kb-check-item\s*\{[^}]*font-size:\s*14px/.test(CSS_SOURCE), '清单项字号放大到 14px');
  assert(/^[一二三四五六七八九十]+、/.test('一、班级情况'), '中文小标题断言有效');
  includes(KB_SOURCE, '^[一二三四五六七八九十]+、', '中文小标题解析存在');
  includes(KB_SOURCE, 'SPECIAL_MANUAL_CATEGORIES', '四个专项分类清单存在');
  includes(KB_SOURCE, 'renderAchievementsView', '我的成果表格视图存在');
  includes(KB_SOURCE, 'renderPlansView', '计划总结专用视图存在');
  includes(KB_SOURCE, 'renderTalkRecordsView', '谈心谈话专用视图存在');
  includes(KB_SOURCE, 'renderContactRecordsView', '家校沟通专用视图存在');
  includes(KB_SOURCE, 'organizeRecordFromModal', '记录 AI 整理入口存在');
  includes(KB_SOURCE, 'copyAchievementTable', '成果表格复制入口存在');
  includes(KB_SOURCE, 'exportCurrentManualViewWord', '专项视图导出 Word 存在');
  includes(CSS_SOURCE, '.kb-achievement-table', '成果表格样式存在');
  includes(CSS_SOURCE, '.kb-record-row', '记录列表样式存在');
  includes(KB_SOURCE, 'bindTreeEvents', '树容器事件委托存在');
  includes(KB_SOURCE, "item('demote'", '菜单包含降级操作');
  includes(KB_SOURCE, 'node-more', '更多按钮带 node-more 标识');
  includes(KB_SOURCE, 'openAddChildModal', '添加下级使用专用弹窗');
  includes(KB_SOURCE, 'parseNodeLines', '批量目录解析函数存在');
  includes(KB_SOURCE, 'addNodesFromText', '批量新增统一写入并渲染');
  includes(KB_SOURCE, 'crypto.randomUUID', '节点 ID 优先使用 UUID');
  includes(KB_SOURCE, 'id="kbSubject"', '新建一册弹窗包含学科字段');
  includes(KB_SOURCE, 'id="kbEdition"', '新建一册弹窗包含教材版本字段');
  includes(KB_SOURCE, 'kb-add-root-modal', '新建一册弹窗使用独立样式类');
  includes(CSS_SOURCE, '.kb-add-root-modal .modal-footer .btn-primary', '新建一册添加按钮使用黑色主按钮样式');
  includes(CSS_SOURCE, '.kb-node-meta', '详情展示学科与教材版本');
  includes(CSS_SOURCE, '.kb-inline-check', '待核对改为紧凑开关');
  includes(KB_SOURCE, 'toggleHit', '标题/箭头可切换折叠');
  includes(KB_SOURCE, 'SportsKB.expandAll()', '底部展开按钮存在');
  includes(KB_SOURCE, 'SportsKB.collapseAll()', '底部收起按钮存在');
  includes(KB_SOURCE, 'captureTreeScroll', '整页重绘前保存树滚动位置');
  includes(KB_SOURCE, 'restoreTreeScroll', '整页重绘后恢复树滚动位置');
  includes(KB_SOURCE, 'updateTreeBranch', '展开收起只更新单个分支');
  includes(KB_SOURCE, '_pendingScrollToNode', '仅新增节点时定向滚动');
  includes(CSS_SOURCE, 'overscroll-behavior: contain', '知识树为独立滚动容器');
  assert(!/\.scrollIntoView\(/.test(KB_SOURCE), '树点击不应强制 scrollIntoView');
  assert(!/scrollTo\(\s*0\s*,\s*0\s*\)/.test(KB_SOURCE), '不应强制滚回顶部');
  assert(!/location\.hash/.test(KB_SOURCE), '不应通过 hash 跳转');
  includes(CSS_SOURCE, '.kb-tree-action', '展开收起按钮样式存在');
  includes(CSS_SOURCE, '.kb-node-menu-popover', '弹出菜单有独立浮层样式');
  includes(CSS_SOURCE, '.kb-tag-badge', '标签徽章样式存在');
  const badges = SportsKB.tagBadges(['重点', '难点', '常测', '安全']);
  ['重', '难', '测', '+1'].forEach(word => includes(badges, word, `徽章缺少 ${word}`));
});

await test('② 预置内容全部为小学体育，不含数学内容', () => {
  const state = fresh();
  assert(state.nodes.length >= 30, '预置知识点不足');
  assert(state.cards.length >= 16, '预置卡片不足');
  const text = JSON.stringify(state);
  ['水平二 排球垫球', '基本运动技能', '体能', '篮球', '足球', '田径', '体操', '武术', '跳绳', '健康教育', 'BMI', '肺活量', '50米跑', '坐位体前屈', '仰卧起坐', '50米×8', '立定跳远', '安全与保护帮助']
    .forEach(word => includes(text, word, `缺少体育分类 ${word}`));
  assert(!/三角形|全等|因式分解|二次函数|十字相乘|一元二次/.test(text), '不能照搬数学内容');
  assert(!/课标原文/.test(text), '不得编造课标原文');
});

await test('③ 独立键映射到 app_settings 单例并加入云端同步', () => {
  const localBlock = STORE_SOURCE.match(/const LOCAL_ONLY_KEYS = \[[\s\S]*?\];/);
  assert(localBlock, '找到 LOCAL_ONLY_KEYS');
  assert(!/pe_sports_kb_v1/.test(localBlock[0]), '知识库键不能仅本地');
  const keysBlock = STORE_SOURCE.match(/const STORE_KEYS = \[[\s\S]*?\n\];/);
  assert(keysBlock && /pe_sports_kb_v1/.test(keysBlock[0]), '知识库键进入 STORE_KEYS');
  const schema = require(path.join(ROOT, 'lib/store-schema.js'));
  equal(schema.STORE_SCHEMA.pe_sports_kb_v1?.table, 'app_settings', '映射到 app_settings');
  equal(schema.STORE_SCHEMA.pe_sports_kb_v1?.singleton, true, '使用 singleton');
  assert(schema.STORE_KEYS.includes('pe_sports_kb_v1'), '服务端同步键清单包含知识库');
  includes(KB_SOURCE, "writeCritical(this.STORAGE_KEY", '导入/关键操作走强一致保存');
});

await test('④ 损坏数据读取自动归一化', () => {
  memory[SportsKB.STORAGE_KEY] = {
    nodes: [{ id: 'N1', title: '测试知识点' }, null],
    cards: [{ id: 'C1', title: '测试卡片' }],
    checks: 'bad',
    manual: [{ id: 'M1', title: '测试资料', type: '流程' }],
  };
  const state = SportsKB.load();
  equal(state.nodes.length, 1, '合法节点保留，非法节点丢弃');
  assert(state.nodes[0].id === 'N1' && state.nodes[0].type === 'topic', '节点字段补齐');
  equal(state.cards.length, 1, '卡片保留');
  equal(state.checks.length, 0, '非法抽查数组回退空数组');
  equal(state.manual[0].type, '流程', '手册类型保留');
  const legacy = SportsKB.normalizeManual({ id: 'M2', title: '旧家校沟通', type: '记录', category: '家校沟通' });
  equal(legacy.category, '家校沟通记录', '旧分类映射到新分组');
  const legacyChecklist = SportsKB.normalizeManual({ id: 'M3', title: '旧清单', type: '清单', content: 'A\nB', progress: 50 });
  equal(legacyChecklist.items.length, 2, '旧纯文本清单按行拆分');
  assert(legacyChecklist.items[0].done, '旧清单进度映射为勾选状态');
});

await test('⑤ 知识体系：添加下级写入同一 Store 并即时展开选中', () => {
  const state = fresh();
  mockInputs({ kbNodeNames: '水平二 排球垫球（测试）\n  准备姿势\n  正面双手垫球' });
  SportsKB.ui._addParentId = 'kb-level2';
  SportsKB.ui._addRoot = false;
  SportsKB.confirmAddNodes({});
  const created = state.nodes.find(node => node.title === '水平二 排球垫球（测试）');
  assert(created, '新增节点成功');
  equal(created.parentId, 'kb-level2', '添加下级绑定到当前节点');
  const child = state.nodes.find(node => node.title === '准备姿势');
  assert(child && child.parentId === created.id, '缩进生成下级');
  assert(SportsKB.isExpanded('kb-level2') && SportsKB.isExpanded(created.id), '父节点与新节点自动展开');
  equal(SportsKB.ui.selectedNode, created.id, '第一个新节点被选中');
  assert(state.nodes.every(node => node.id), '每个节点都有 id');
  equal(new Set(state.nodes.map(node => node.id)).size, state.nodes.length, 'id 不重复');
  const stored = global.Store.read(SportsKB.STORAGE_KEY, {});
  assert(stored.nodes.some(node => node.id === created.id), 'Store.pe_sports_kb_v1 已保存新节点');

  const before = SportsKB.childrenOf('kb-level2').map(node => node.id);
  SportsKB.moveNode(created.id, -1);
  const after = SportsKB.childrenOf('kb-level2').map(node => node.id);
  assert(before.join() !== after.join(), '上移改变同级顺序');
  const parent = state.nodes.find(node => node.id === 'kb-l2-volleyball');
  const demoteBase = SportsKB.normalizeNode({ id: 'D-BASE', parentId: parent.id, title: '降级基准' });
  const demoteTarget = SportsKB.normalizeNode({ id: 'D-TARGET', parentId: parent.id, title: '被降级节点' });
  state.nodes.push(demoteBase, demoteTarget);
  SportsKB.demoteNode('D-TARGET');
  equal(demoteTarget.parentId, 'D-BASE', '降级到上一个同级节点下');
  SportsKB.promoteNode(created.id);
  equal(created.parentId, null, '升级到顶级');
  const ids = SportsKB.descendantIds(created.id);
  assert(ids.size >= 2, '删除前包含下级');
  SportsKB.deleteNode(created.id);
  assert(!state.nodes.some(node => ids.has(node.id)), '节点及下级已删除');
});

await test('⑥ 批量目录解析：缩进、编号、课时与标签', () => {
  const state = fresh();
  mockInputs({ kbNodeNames: '垫球进阶（重点）\n  1. 固定球练习（3课时）（掌握）\n  2. 移动垫球（难点）\n    2.1 制动后垫球（易错）' });
  SportsKB.ui._addParentId = 'kb-l2-volleyball';
  SportsKB.ui._addRoot = false;
  SportsKB.confirmAddNodes({});
  const root = state.nodes.find(node => node.title === '垫球进阶');
  assert(root && root.parentId === 'kb-l2-volleyball', '顶级节点生成并绑定当前节点');
  assert(root.tags.includes('重点'), '行尾标签识别');
  equal(root.review, '', '手动添加默认不打待核对');
  const fixed = state.nodes.find(node => node.title === '固定球练习');
  assert(fixed && fixed.parentId === root.id && fixed.goal.includes('3课时') && fixed.goal.includes('掌握'), '编号层级与课时要求解析');
  const move = state.nodes.find(node => node.title === '移动垫球' && node.parentId === root.id);
  assert(move && move.tags.includes('难点'), '难点标签识别');
  const brake = state.nodes.find(node => node.title === '制动后垫球');
  assert(brake && move && brake.parentId === move.id && brake.tags.includes('易错'), '三级节点与易错标签解析');
});

await test('⑥A 新建一册：第一行建根节点、学科字段持久化并即时定位', () => {
  const state = fresh();
  SportsKB.ui.search = '立定跳远';
  SportsKB.ui.tag = '难点';
  const beforeFirstIds = new Set(state.nodes.map(node => node.id));
  mockInputs({
    kbSubject: '体育', kbEdition: '人教版',
    kbNodeNames: '水平一（1-2年级）\n基本运动技能\n游戏与课堂常规',
  });
  SportsKB.ui._addParentId = null;
  SportsKB.ui._addRoot = true;
  SportsKB.confirmAddNodes({});

  const createdNodes = state.nodes.filter(node => !beforeFirstIds.has(node.id));
  const root = state.nodes.find(node => node.id === SportsKB.ui.selectedNode);
  assert(root?.title === '水平一（1-2年级）' && root.parentId === null && root.type === 'level', '第一行创建顶级册/模块');
  equal(root.subject, '体育', '根节点保存学科');
  equal(root.edition, '人教版', '根节点保存教材版本');
  const firstChild = createdNodes.find(node => node.title === '基本运动技能');
  const secondChild = createdNodes.find(node => node.title === '游戏与课堂常规');
  assert(firstChild && firstChild.parentId === root.id, '第二行挂到新册下');
  assert(secondChild && secondChild.parentId === root.id, '普通目录行挂到新册下');
  equal(SportsKB.ui.search, '', '新增后清空搜索');
  equal(SportsKB.ui.tag, '全部', '新增后清空标签筛选');
  equal(SportsKB.ui.selectedNode, root.id, '新增后选中新册');
  assert(SportsKB.isExpanded(root.id), '新增后自动展开新册');

  const stored = global.Store.read(SportsKB.STORAGE_KEY, {});
  const storedRoot = stored.nodes.find(node => node.id === root.id);
  assert(storedRoot && storedRoot.subject === '体育' && storedRoot.edition === '人教版', '学科与教材版本写入 Store');
  const detail = SportsKB.renderNodeDetail(root);
  includes(detail, '学科：体育', '详情显示学科');
  includes(detail, '教材版本：人教版', '详情显示教材版本');

  const beforeIds = new Set(state.nodes.map(node => node.id));
  mockInputs({ kbSubject: '体育', kbEdition: '', kbNodeNames: '水平二（3-4年级）\n跑跳练习' });
  SportsKB.ui._addParentId = null;
  SportsKB.ui._addRoot = true;
  SportsKB.confirmAddNodes({});
  const secondRoot = state.nodes.find(node => node.title === '水平二（3-4年级）' && !beforeIds.has(node.id));
  assert(secondRoot && secondRoot.parentId === null, '单独新建模块立即生成顶级节点');
  equal(new Set(state.nodes.map(node => node.id)).size, state.nodes.length, '连续新增后 id 不重复');
});

await test('⑦ 知识卡片：安全约束、新建、复制、删除', () => {
  const state = fresh();
  assert(SportsKB.safetyCheck('让小学生做后空翻').includes('小学不适用/需保护帮助'), '危险动作标注小学不适用');
  mockInputs({
    kbCardTitle: '垫球手型测试', kbCardNode: 'kb-l2-volley-front', kbCardBody: '双臂夹紧，前臂击球。',
    kbCardTags: '垫球、测试', kbCardSafety: '', kbCardPoints: '两人一组练习', kbCardSource: '教材 P108',
  }, {}, [], { card: '动作要领' });
  SportsKB.saveCardModal('', {});
  const card = state.cards.find(item => item.title === '垫球手型测试');
  assert(card && card.nodeId === 'kb-l2-volley-front', '卡片保存成功');
  assert(!card.favorite && !card.review, '手动新建默认不收藏、不标记待核对');
  assert(card.points === '两人一组练习' && card.source === '教材 P108', '要点与来源字段已保存');
  SportsKB.copyCard(card.id);
  equal(state.cards.filter(item => item.title.includes('垫球手型测试')).length, 2, '复制卡片成功');
  SportsKB.deleteCard(card.id);
  equal(state.cards.filter(item => item.title.includes('垫球手型测试')).length, 1, '删除卡片成功');
});

await test('⑧ AI 提示词限定小学体育与安全，走 assistant 类型', async () => {
  const state = fresh();
  const prompt = SportsKB.buildAISystemPrompt({
    material: '校本教材', level: '水平二（3-4年级）', unit: '排球垫球', topic: '正面双手垫球', mode: 'module',
  });
  ['义务教育体育与健康课程标准（2022年版）', '不得编造或引用课标原文', '运动能力', '健康行为', '体育品德',
    '学练赛评一体化', '器材组织', '易犯错误', '安全提示', '[待核对]', '小学不适用/需保护帮助']
    .forEach(word => includes(prompt, word, `提示词缺少 ${word}`));
  true && assert(!/语文|数学|英语|三角形|因式分解/.test(prompt), '提示词不能带入其他学科内容');
  includes(KB_SOURCE, "buildRequestBody('assistant'", '使用 assistant 请求类型');
  includes(KB_SOURCE, "fetch('/api/ai'", '复用 /api/ai 流式接口');
  const response = {
    ok: true,
    body: {
      getReader() {
        let done = false;
        return {
          read: async () => {
            if (done) return { done: true };
            done = true;
            return { done: false, value: new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta: { content: '排球垫球' } }] }) + '\n\n') };
          },
        };
      },
    },
  };
  global.fetch = async () => response;
  let streamed = '';
  const text = await SportsKB.runAIStream(prompt, chunk => { streamed += chunk; });
  equal(aiRequestType, 'assistant', '请求类型为 assistant');
  equal(text, '排球垫球', 'SSE 文本还原');
  equal(streamed, '排球垫球', '流式回调可用');
});

await test('⑨ 掌握情况只读汇总体测与校队，新增抽查记录', () => {
  const state = fresh();
  memory['pe_team_training_v1'] = {
    players: [{ id: 'p1', name: '王队员', gradeClass: '五年级1班', position: '二传', records: [{ id: 'g1', content: '自垫 40 个' }] }],
    lessons: [], weeks: [],
  };
  const summary = SportsKB.fitnessSummary();
  equal(summary.rows.length, 1, '按班级汇总');
  equal(summary.rows[0].count, 2, '体测人数正确');
  assert(summary.rows[0].passRate > 0 && summary.rows[0].passRate <= 100, '达标率范围正确');
  assert(summary.weak.some(item => item.name === '立定跳远'), '识别立定跳远弱项');
  equal(SportsKB.teamSummary().length, 1, '只读校队队员');
  mockInputs({
    kbCheckDate: '2026-12-19', kbCheckType: 'class', kbCheckTarget: '三年级2班',
    kbCheckItem: '立定跳远', kbCheckStatus: '基本掌握', kbCheckNote: '落地缓冲需加强',
  });
  SportsKB.saveCheckModal({});
  equal(state.checks.length, 1, '抽查记录已保存');
  equal(state.checks[0].item, '立定跳远', '抽查项目正确');
});

await test('⑩ 工作手册：新建、截止日期与近期要办', () => {
  const state = fresh();
  mockInputs({
    kbManualTitle: '区级优质课申报', kbManualCategory: '教学比赛/优质课',
    kbManualContent: '- 备课\n- 试教\n- 提交材料', kbManualDue: SportsKB.today(5),
    kbManualLink: '', kbManualTags: '优质课,待核对',
  }, {}, [], { manual: '清单' });
  SportsKB.saveManualModal('', {});
  const item = state.manual.find(entry => entry.title === '区级优质课申报');
  assert(item && item.type === '清单' && !item.favorite, '新建资料默认未收藏');
  const favCountBefore = SportsKB.manualCounts('收藏');
  SportsKB.toggleManualFav(item.id);
  assert(item.favorite && SportsKB.manualCounts('收藏') === favCountBefore + 1, '星标切换后收藏计数实时更新');
  assert((global.Store.read(SportsKB.STORAGE_KEY, {}).manual || [])
    .some(entry => entry.id === item.id && entry.favorite), '收藏状态写入 Store');
  SportsKB.ui.manualCategory = '收藏';
  assert(SportsKB.filteredManual().some(entry => entry.id === item.id), '收藏分类可筛选到新资料');
  SportsKB.toggleManualFav(item.id);
  assert(!item.favorite && SportsKB.manualCounts('收藏') === favCountBefore, '取消收藏后计数恢复');
  SportsKB.toggleManualFav(item.id);
  mockInputs({
    kbManualTitle: '区级优质课申报', kbManualCategory: '教学比赛/优质课',
    kbManualContent: '- 备课\n- 试教\n- 提交材料', kbManualDue: SportsKB.today(5),
    kbManualLink: '', kbManualTags: '优质课,待核对',
  }, {}, [], { manual: '清单' });
  SportsKB.saveManualModal(item.id, {});
  assert(item.favorite, '编辑已有资料保留原收藏状态');
  assert(item.tags.includes('待核对'), '标签保存');
  assert(SportsKB.manualCounts('近期要办') >= 1, '近期要办计数包含新资料');
  SportsKB.ui.manualCategory = '近期要办';
  assert(SportsKB.filteredManual().some(entry => entry.id === item.id), '近期要办可筛选到新资料');
  includes(item.content, '备课', '清单内容保存');
  equal(item.items.length, 3, '清单按行生成条目');
  equal(SportsKB.manualProgress(item), 0, '新清单进度为 0');
  includes(SportsKB.manualDetailHTML(item), 'kb-check-item', '清单详情可勾选');

  SportsKB.toggleManualItem(item.id, 0);
  equal(item.progress, 33, '清单勾选后进度持久化');
  assert((global.Store.read(SportsKB.STORAGE_KEY, {}).manual || []).some(entry => entry.id === item.id && entry.items[0].done), '勾选状态写入 Store');

  const achievement = SportsKB.normalizeManual({
    id: 'M-ACH', title: '优秀教练员', type: '成果', achievementCategory: '校队成果',
    level: '市级', achievementTime: '2026-12', rank: '一等奖', image: 'data:image/png;base64,test',
  });
  equal(achievement.level, '市级', '成果级别保留');
  assert(achievement.achievementCategory === '校队成果' && achievement.image.startsWith('data:image/'), '成果字段与证书图片保留');
});

await test('⑩-b 删除节点/卡片/手册：主数据移除并强一致落库', async () => {
  const state = fresh();
  mockInputs();
  const node = state.nodes[0];
  SportsKB.deleteNode(node.id);
  assert(!state.nodes.some(item => item.id === node.id), '节点已从主数据删除');

  const card = state.cards[0];
  SportsKB.deleteCard(card.id);
  assert(!state.cards.some(item => item.id === card.id), '卡片已从主数据删除');

  const manual = state.manual[0];
  SportsKB.deleteManual(manual.id);
  assert(!state.manual.some(item => item.id === manual.id), '手册条目已从主数据删除');

  const criticalWrites = storeCalls.writeCritical.filter(call => call.key === SportsKB.STORAGE_KEY);
  equal(criticalWrites.length, 3, '三次删除都应走 writeCritical 强一致写入');
  assert(criticalWrites.every(call => call.options?.label), '删除写入应带标签便于排障');
  assert(criticalWrites.every(call => call.options.allowEmpty === true), '删除必须显式 allowEmpty');
  equal(storeCalls.marks.length, 3, '删除时应开启旧快照防回灌保护');
  assert(deletingKeys.has(SportsKB.STORAGE_KEY), '删除时记录本地删除时间戳');
  await new Promise(resolve => setTimeout(resolve, 0));
  equal(storeCalls.confirms.length, 3, '云端确认后应切到短沉降期');
  assert(deletingKeys.get(SportsKB.STORAGE_KEY)?.confirmedAt, '云端确认后保留时间戳进入沉降期');

  const stored = global.Store.read(SportsKB.STORAGE_KEY, {});
  assert(!stored.nodes.some(item => item.id === node.id)
    && !stored.cards.some(item => item.id === card.id)
    && !stored.manual.some(item => item.id === manual.id), '删除结果已写入持久化数据');
});

await test('⑩-c 清空全部知识库：显式 allowEmpty + 永久清空标记 + 清残留', async () => {
  const state = fresh();
  state.nodes = [];
  state.cards = [];
  state.checks = [];
  state.manual = [];
  const pending = SportsKB.save({ critical: true, delete: true, label: '清空知识库' });
  assert(pending, '清空保存应返回可等待对象');
  const last = storeCalls.writeCritical.filter(call => call.key === SportsKB.STORAGE_KEY).pop();
  assert(last && last.options.allowEmpty === true, '清空全部必须显式声明 allowEmpty');
  const result = await pending;
  assert(result.cloudOk, '清空应等待云端确认');
  assert(state.meta?.clearedAt > 0, '清空后写入 meta.clearedAt');
  assert(clearedKeys.has(SportsKB.STORAGE_KEY), '云端确认后落永久清空标记');
  assert(storeCalls.residues.includes(SportsKB.STORAGE_KEY), '清空后清理本地备份/锁残留');
});

await test('⑩-d 空数据不再自动注入示例', () => {
  fresh();
  const empty = SportsKB.normalize(null);
  equal(empty.nodes.length + empty.cards.length + empty.manual.length, 0, '无数据时保持为空');
  const emptyRaw = SportsKB.normalize({ nodes: [], cards: [], checks: [], manual: [] });
  equal(emptyRaw.nodes.length + emptyRaw.cards.length + emptyRaw.manual.length, 0, '空数组不再回退示例');
  memory[SportsKB.STORAGE_KEY] = { nodes: [], cards: [], checks: [], manual: [] };
  SportsKB.state = null;
  SportsKB.load();
  equal(SportsKB.state.nodes.length + SportsKB.state.cards.length + SportsKB.state.manual.length, 0,
    '启动加载空数据不注入示例');
  assert(!SportsKB.state.nodes.some(item => item.title.includes('优质课')), '不出现示例工作手册');
});

await test('⑩-e 清空标记跨设备：云端带 clearedAt，新建后解除', async () => {
  const state = fresh();
  state.nodes = [];
  state.cards = [];
  state.checks = [];
  state.manual = [];
  state.meta = { clearedAt: 123456 };
  const pending = SportsKB.save({ critical: true, delete: true, allowEmpty: true, label: '清空知识库' });
  const write = storeCalls.writeCritical.filter(call => call.key === SportsKB.STORAGE_KEY).pop();
  assert(write.value.nodes.length === 0 && write.value.cards.length === 0 && write.value.manual.length === 0,
    '云端写入必须是空数据');
  assert(write.value.meta.clearedAt === 123456, '云端快照必须携带 meta.clearedAt');
  await pending;

  /* 换浏览器：只拿到云端这份空快照，不应恢复示例 */
  memory[SportsKB.STORAGE_KEY] = JSON.parse(JSON.stringify(write.value));
  SportsKB.state = null;
  SportsKB.load();
  equal(SportsKB.state.nodes.length + SportsKB.state.cards.length + SportsKB.state.manual.length, 0,
    '跨设备读取 clearedAt 后保持为空');
  equal(SportsKB.state.meta.clearedAt, 123456, '跨设备保留 clearedAt');
  assert(!SportsKB.state.manual.some(item => item.title.includes('优质课')), '跨设备不出现示例');

  /* 用户新建有效节点：清除标记并正常同步 */
  SportsKB.state.nodes.push(SportsKB.normalizeNode({ id: 'N-NEW', title: '新建节点' }));
  SportsKB.save();
  assert(!SportsKB.state.meta.clearedAt, '新建后内存中的 clearedAt 被清除');
  assert(!clearedKeys.has(SportsKB.STORAGE_KEY), '新建后本地清空标记被解除');
  const stored = global.Store.read(SportsKB.STORAGE_KEY, {});
  assert(!stored.meta?.clearedAt, '新建后写入云端的数据不再带 clearedAt');
  assert(stored.nodes.some(item => item.id === 'N-NEW'), '新建节点已持久化');
});

await test('⑩-f 成果移除照片：显式置空并强一致保存', async () => {
  const state = fresh();
  const item = SportsKB.normalizeManual({
    id: 'M-PHOTO', title: '证书测试', type: '成果', category: '我的成果', content: '',
    achievementCategory: '教学比赛', level: '区县级', achievementTime: '2026-05',
    image: 'data:image/png;base64,OLD', photo: 'data:image/png;base64,OLD',
    photoDataUrl: 'data:image/png;base64,OLD',
  });
  state.manual.push(item);
  assert(item.image.includes('OLD'), '测试前置：成果有照片');

  SportsKB._certificateDataURL = item.image;
  SportsKB._certificateImageChanged = false;
  SportsKB.clearCertificateImage();
  assert(SportsKB._certificateImageChanged, '移除照片必须标记已修改');
  assert(SportsKB._certificateDataURL === '', '移除照片必须清空草稿图片字段');

  mockInputs({
    kbManualTitle: '证书测试', kbManualCategory: '我的成果', kbManualContent: '',
    kbManualAchievementCategory: '教学比赛', kbManualLevel: '区县级',
    kbManualAchievementTime: '2026-05', kbManualRank: '一等奖', kbManualIssuer: '区教育局',
    kbManualNote: '', kbCertificateData: '',
  }, {}, [], { manual: '成果' });
  SportsKB.saveManualModal(item.id, {});

  assert(!item.image, '保存后 image 必须为空');
  assert(!item.photo && !item.photoDataUrl, '保存后 photo/photoDataUrl 必须清除');
  const sameItem = state.manual.find(entry => entry.id === item.id);
  assert(sameItem && !sameItem.image, '按唯一 id 更新，不能出现旧对象残留');
  const write = storeCalls.writeCritical.filter(call => call.key === SportsKB.STORAGE_KEY).pop();
  assert(write && write.options.label.includes('照片'), '照片变更走 writeCritical');
  const storedItem = write.value.manual.find(entry => entry.id === item.id);
  assert(storedItem && !storedItem.image && !storedItem.photo && !storedItem.photoDataUrl,
    '云端快照中该成果照片字段为空');
  await new Promise(resolve => setTimeout(resolve, 0));

  const listHTML = SportsKB.renderAchievementsView();
  assert(!listHTML.includes('kb-achievement-thumb'), '列表不再渲染缩略图');
  assert(!SportsKB.manualDetailHTML(item).includes('kb-achievement-image'), '详情不再渲染旧证书');
});

await test('⑪ AI 助手知识库胶囊检索新模块', () => {
  const state = fresh();
  memory[SportsKB.STORAGE_KEY] = JSON.parse(JSON.stringify(state));
  mockInputs({ aiPrompt: '排球垫球' });
  const text = AIAssistant.knowledgeText();
  includes(text, '体育知识库检索结果', '使用新模块检索结果');
  includes(text, '正面双手垫球', '检索到相关卡片');
  assert(!/内置知识库要点/.test(text), '命中知识库时不再只返回兜底文本');
  memory[SportsKB.STORAGE_KEY] = null;
  const fallback = AIAssistant.knowledgeText();
  includes(fallback, '内置知识库要点', '无知识库数据时兜底');
});

await test('⑫ 联动与存储安全：跳转按钮、交接提示词、无 API Key', () => {
  const state = fresh();
  includes(FITNESS_SOURCE, 'knowledge-base.html?tab=cards', '体测页有知识点跳转');
  includes(TEAM_SOURCE, 'knowledge-base.html?tab=system', '校队页有知识点跳转');
  includes(AI_SOURCE, 'pe_sports_kb_handoff_prompt', 'AI 助手接收知识库提示词');
  includes(KB_SOURCE, 'cardAction', '卡片支持拿去备课/关联大单元/关联训练计划');
  const payload = JSON.stringify(SportsKB.compact());
  assert(!/apiKey|api_key|secret|password/i.test(payload), '知识库数据不含敏感信息');
  const card = state.cards[0];
  SportsKB.cardAction('lesson', card.id);
  assert(savedLesson && savedLesson.title === card.title, '拿去备课保存到教案模块');
});

await test('⑬ 折叠状态：默认只展开顶层、全部展开/收起、单节点切换', () => {
  const state = fresh();
  SportsKB.initCollapseState(true);
  const top = state.nodes.filter(node => !node.parentId);
  const child = state.nodes.find(node => node.parentId);
  assert(top.length > 0 && child, '预置树应有顶层与下级');
  assert(top.every(node => SportsKB.isExpanded(node.id)), '默认展开顶层');
  assert(!SportsKB.isExpanded(child.id), '默认收起下级');
  SportsKB.expandAll();
  assert(state.nodes.every(node => SportsKB.isExpanded(node.id)), '展开全部');
  SportsKB.collapseAll();
  assert(state.nodes.every(node => !SportsKB.isExpanded(node.id)), '收起全部');
  SportsKB.toggleNode(child.id, false);
  assert(SportsKB.isExpanded(child.id), '单节点切换展开');
  SportsKB.toggleNode(child.id, false);
  assert(!SportsKB.isExpanded(child.id), '单节点切换收起');
});

await test('⑭ AI 助手知识库树形选择器：多选、子树与关联卡片注入上下文', () => {
  const state = fresh();
  memory[SportsKB.STORAGE_KEY] = JSON.parse(JSON.stringify(state));
  const CSS_AI_SOURCE = fs.readFileSync(path.join(ROOT, 'css/ai-assistant.css'), 'utf8');
  includes(AI_SOURCE, 'renderKnowledgeDropdown', '树形下拉渲染入口存在');
  includes(AI_SOURCE, 'pe_sports_kb_v1', '读取统一知识库存储键');
  includes(AI_SOURCE, 'selectedKnowledge', '多选状态存在');
  includes(AI_SOURCE, 'toggleKnowledgeNode', '节点多选交互存在');
  includes(AI_SOURCE, 'onKnowledgeSearch', '树形搜索存在');
  includes(AI_SOURCE, 'buildKnowledgeContextText', '知识上下文拼接存在');
  includes(CSS_AI_SOURCE, '.ai-kb-dropdown', '树形浮层样式存在');
  includes(CSS_AI_SOURCE, '.ai-kb-row.selected', '选中高亮样式存在');

  const linkedCard = state.cards.find(card => card.nodeId && card.body);
  assert(linkedCard, '预置数据应有关联节点的卡片');
  AIAssistant.selectedKnowledge = [linkedCard.nodeId];
  const context = AIAssistant.buildKnowledgeContextText();
  includes(context, '体育知识库', '知识上下文带来源标识');
  includes(context, linkedCard.title, '关联卡片标题进入上下文');
  includes(context, linkedCard.body.slice(0, 24), '关联卡片正文进入上下文');
  includes(AIAssistant.getContextText(), linkedCard.title, '统一上下文包含知识内容');

  const parentId = state.nodes.find(node => String(node.id) === String(linkedCard.nodeId))?.parentId;
  if (parentId) {
    AIAssistant.selectedKnowledge = [parentId];
    const parentContext = AIAssistant.buildKnowledgeContextText();
    includes(parentContext, linkedCard.title, '选中父节点自动包含子孙节点卡片');
    const parentNode = state.nodes.find(node => String(node.id) === String(parentId));
    if (parentNode) includes(parentContext, parentNode.title, '父节点标题进入上下文');
  }

  AIAssistant.selectedKnowledge = [];
  equal(AIAssistant.buildKnowledgeContextText(), '', '未选中时知识上下文为空');
  memory[SportsKB.STORAGE_KEY] = null;
  equal(AIAssistant.buildKnowledgeContextText(), '', '无知识库数据时上下文为空');
});

await test('⑮ 知识卡片详情：单一弹窗、事件委托翻页与状态清理', () => {
  includes(KB_SOURCE, 'kb-card-detail-modal', '详情弹窗有专用单例标识');
  includes(KB_SOURCE, 'data-card-step', '翻页按钮使用事件委托标记');
  includes(KB_SOURCE, "overlay.addEventListener('click'", '翻页事件委托只绑定一次');
  includes(KB_SOURCE, 'stepCard', '翻页只更新当前弹窗内容');
  includes(KB_SOURCE, 'closeCardDetail', '关闭时清理弹窗状态');
  includes(KB_SOURCE, 'ArrowLeft', '支持键盘左键切换');
  includes(KB_SOURCE, 'editCurrentCard', '编辑按钮使用当前卡片');
  assert(!/onclick="SportsKB\.openCard\(\$\{/.test(KB_SOURCE), '翻页不再调用 openCard 新建弹窗');

  const state = fresh();
  memory[SportsKB.STORAGE_KEY] = JSON.parse(JSON.stringify(state));
  SportsKB.cardDetail = {
    ids: ['c1', 'c2', 'c3'], index: 0, cardId: 'c1',
    overlay: null, clickHandler: null, keyHandler: null,
  };
  SportsKB.stepCard(1);
  equal(SportsKB.cardDetail.index, 1, '下一张前进');
  equal(SportsKB.cardDetail.cardId, 'c2', '下一张切换当前卡片');
  SportsKB.stepCard(-1);
  equal(SportsKB.cardDetail.index, 0, '上一张回退');
  SportsKB.stepCard(-1);
  equal(SportsKB.cardDetail.index, 0, '第一张上一张不越界');
  SportsKB.stepCard(1);
  SportsKB.stepCard(1);
  equal(SportsKB.cardDetail.index, 2, '到达最后一张');
  SportsKB.stepCard(1);
  equal(SportsKB.cardDetail.index, 2, '最后一张下一张不越界');
  SportsKB.cleanupCardDetail();
  equal(SportsKB.cardDetail, null, '关闭后清理卡片状态');
});

await test('⑯ 新建/编辑卡片弹窗：图3布局与表单字段', () => {
  const CSS_KB = fs.readFileSync(path.join(ROOT, 'css/knowledge-base.css'), 'utf8');
  includes(KB_SOURCE, '新建知识卡片', '弹窗标题为新建知识卡片');
  includes(KB_SOURCE, '编辑知识卡片', '弹窗标题为编辑知识卡片');
  includes(KB_SOURCE, 'kb-card-type-pill', '类型胶囊带圆点');
  includes(KB_SOURCE, 'CARD_TYPE_HINTS', '类型占位与说明映射存在');
  includes(KB_SOURCE, 'kbCardTypeHint', '类型说明节点存在');
  includes(KB_SOURCE, 'kbCardPoints', '要点/举例字段存在');
  includes(KB_SOURCE, 'kbCardSource', '来源字段存在');
  includes(KB_SOURCE, 'kbCardKeepOpen', '保存后接着新建复选框存在');
  includes(KB_SOURCE, 'kb-card-star', '卡片右上角星标按钮存在');
  assert(!/kbCardFav/.test(KB_SOURCE), '弹窗不再有收藏复选框');
  assert(!/kbCardReview/.test(KB_SOURCE), '弹窗不再有待核对复选框');
  includes(KB_SOURCE, '请填写卡片标题。', '标题必填提示');
  includes(KB_SOURCE, '请选择挂在哪个知识点。', '知识点必填提示');
  includes(KB_SOURCE, '请填写卡片内容。', '内容必填提示');
  includes(CSS_KB, '.kb-card-keep-open', '底部复选框左对齐样式');
  includes(CSS_KB, '.kb-card-type-pill.active', '类型胶囊黑底白字样式');
  equal(SportsKB.CARD_TYPES.length, 11, '体育类型数量正确');
  SportsKB.CARD_TYPES.forEach(type => {
    const hint = SportsKB.CARD_TYPE_HINTS[type];
    assert(hint && hint.placeholder && hint.note, `${type} 缺少占位或说明`);
  });
});

await test('⑰ 搜索修复：左侧树局部刷新与顶部搜索事件委托', async () => {
  const CSS_KB = fs.readFileSync(path.join(ROOT, 'css/knowledge-base.css'), 'utf8');
  includes(KB_SOURCE, 'refreshTreeForSearch', '左侧树搜索有局部刷新方法');
  includes(KB_SOURCE, 'renderWithFocus', '全量重绘有焦点恢复方法');
  includes(KB_SOURCE, 'data-action="global-search"', '顶部搜索按钮使用事件委托标记');
  includes(KB_SOURCE, '[data-action="global-search"]', 'document 上绑定搜索委托');
  includes(KB_SOURCE, 'openGlobalSearch', '顶部搜索打开全局搜索弹窗');
  includes(KB_SOURCE, 'kb-global-search-modal', '全局搜索弹窗有专用 class');
  includes(CSS_KB, '.kb-global-search', '全局搜索弹窗样式存在');
  assert(!/setTimeout\(\(\) => this\.render\(\), 220\)/.test(KB_SOURCE), '搜索不再统一触发全量重绘');

  const state = fresh();
  memory[SportsKB.STORAGE_KEY] = JSON.parse(JSON.stringify(state));
  SportsKB.ui.tab = 'system';
  SportsKB.ui.search = '';
  const originalRender = SportsKB.render;
  let renderCalls = 0;
  SportsKB.render = () => { renderCalls += 1; };
  SportsKB.updateSearch('search', '垫球');
  await new Promise(resolve => setTimeout(resolve, 240));
  equal(renderCalls, 0, '左侧树搜索不应触发全量重绘');
  equal(SportsKB.ui.search, '垫球', '搜索词已更新');
  SportsKB.render = originalRender;
});

await test('⑱ 跨设备同步：键配置、云端映射、上下文来源与图片压缩', () => {
  const localBlock = STORE_SOURCE.match(/const LOCAL_ONLY_KEYS = \[[\s\S]*?\];/);
  assert(localBlock && !/pe_sports_kb_v1/.test(localBlock[0]), '知识库键不能仅本机');
  assert(localBlock && /pe_ai_settings_v1/.test(localBlock[0]), 'AI 配置键必须仅本机');
  const cloudKeys = STORE_SOURCE.match(/const CLOUD_KEYS = [^\n]+;/);
  assert(cloudKeys && /CLOUD_KEYS = STORE_KEYS\.filter/.test(cloudKeys[0]), '云端键由 STORE_KEYS 过滤生成');

  const schema = require(path.join(ROOT, 'lib/store-schema.js'));
  const mapping = schema.STORE_SCHEMA.pe_sports_kb_v1;
  equal(mapping?.table, 'app_settings', '知识库映射到 app_settings');
  equal(mapping?.singleton, true, '知识库为 singleton');
  assert(schema.STORE_KEYS.includes('pe_sports_kb_v1'), 'schema 同步键清单包含知识库');

  assert(!/localStorage\.(getItem|setItem)\(\s*['"]pe_sports_kb_v1/.test(KB_SOURCE), '知识库代码不得绕过 Store');
  assert(!/localStorage\.(getItem|setItem)\(\s*['"]pe_sports_kb_v1/.test(AI_SOURCE), 'AI 助手不得绕过 Store');
  includes(KB_SOURCE, 'Store.write(this.STORAGE_KEY', '知识库保存走 Store.write');
  includes(KB_SOURCE, 'Store.read(this.STORAGE_KEY', '知识库读取走 Store.read');
  includes(KB_SOURCE, 'diagnoseSync', '知识库有同步诊断工具');
  includes(KB_SOURCE, 'op=inspect', '诊断工具打印 /api/data inspect');
  includes(KB_SOURCE, 'compressImage(file, 800, 300 * 1024)', '证书图片压缩到 800px/300KB');
  includes(AI_SOURCE, "this.read('pe_sports_kb_v1'", 'AI 助手知识上下文走 Store.read');
  includes(AI_SOURCE, "this.read('pe_team_training_v1'", 'AI 助手校队上下文走 Store.read');
  includes(AI_SOURCE, 'DB.getFitnessRecords', 'AI 助手体测上下文走 DB/Store');
  includes(AI_SOURCE, 'contextSourceReport', 'AI 助手有上下文来源日志');
  assert(!/'pe_ai_assistant_history_v1'/.test(AI_SOURCE), 'AI 助手会话保持本地，不上云');
  includes(AI_SOURCE, 'sessionStorage.setItem(this.SESSION_KEY', 'AI 助手会话仅本地');
});

await test('⑲ 游客权限：键配置、schema 映射、页面守卫与设置面板', () => {
  const LAYOUT_SOURCE = fs.readFileSync(path.join(ROOT, 'js/layout.js'), 'utf8');
  const AUTH_SOURCE = fs.readFileSync(path.join(ROOT, 'js/auth.js'), 'utf8');
  const SETTINGS_SOURCE = fs.readFileSync(path.join(ROOT, 'js/settings.js'), 'utf8');
  const localBlock = STORE_SOURCE.match(/const LOCAL_ONLY_KEYS = \[[\s\S]*?\];/);
  assert(localBlock && !/pe_guest_permissions_v1/.test(localBlock[0]), '游客权限键不能仅本机');
  const keysBlock = STORE_SOURCE.match(/const STORE_KEYS = \[[\s\S]*?\n\];/);
  assert(keysBlock && /pe_guest_permissions_v1/.test(keysBlock[0]), '游客权限键进入 STORE_KEYS');
  const schema = require(path.join(ROOT, 'lib/store-schema.js'));
  equal(schema.STORE_SCHEMA.pe_guest_permissions_v1?.table, 'app_settings', '游客权限映射到 app_settings');
  equal(schema.STORE_SCHEMA.pe_guest_permissions_v1?.singleton, true, '游客权限为 singleton');

  includes(LAYOUT_SOURCE, 'const GuestPermissions', '游客权限模块存在');
  includes(LAYOUT_SOURCE, 'pe_guest_permissions_v1', '游客权限读取统一键');
  includes(LAYOUT_SOURCE, 'visibleNavigation', '导航按权限过滤');
  includes(LAYOUT_SOURCE, 'GuestPermissions.guard(pageKey)', '页面初始化执行守卫');
  includes(LAYOUT_SOURCE, '游客暂无权限查看此模块', '无权限提示存在');
  includes(LAYOUT_SOURCE, 'renderNoAccess', '无权限页渲染存在');
  includes(LAYOUT_SOURCE, 'allowExport', '导出开关存在');
  includes(LAYOUT_SOURCE, 'allowPrint', '打印开关存在');
  includes(LAYOUT_SOURCE, 'allowAI', 'AI 开关存在');
  includes(LAYOUT_SOURCE, 'showHomeStats', '首页统计开关存在');
  includes(AUTH_SOURCE, 'GuestPermissions.refresh()', '登录退出联动刷新权限');
  includes(SETTINGS_SOURCE, "id: 'guest'", '设置中心新增游客权限菜单');
  includes(SETTINGS_SOURCE, 'renderGuestPermissions', '游客权限面板存在');
  includes(SETTINGS_SOURCE, "Store.writeCritical('pe_guest_permissions_v1'", '保存走强一致云端写入');
  includes(SETTINGS_SOURCE, 'resetGuestPermissions', '恢复默认按钮存在');
});

await test('⑳ 首页本周课表：键配置、旧格式兼容与诊断', () => {
  includes(STORE_SOURCE, "'pe_schedule_v1'", '课表键在 STORE_KEYS 中');
  includes(STORE_SOURCE, "'pe_week_mode'", '单双周键在 STORE_KEYS 中');
  includes(SCHEMA_SOURCE, "pe_schedule_v1: {", '课表键已映射到 store-schema');
  includes(SCHEMA_SOURCE, "table: 'course_schedule'", '课表映射到 course_schedule 表');
  includes(SCHEMA_SOURCE, "pe_week_mode: {", '单双周键已映射到 store-schema');
  includes(DATA_SOURCE, 'normalizeScheduleData', '数据层统一兼容旧课表格式');
  includes(DATA_SOURCE, 'courseName', '兼容数组格式的 courseName 字段');
  includes(SUPABASE_SOURCE, "'pe_schedule_v1'", '课表键在首屏核心读取列表中');
  includes(STORE_SOURCE, 'async fetchKeys(keys)', 'Store 支持按需拉取指定云端键');
  includes(DASHBOARD_SOURCE, 'ensureScheduleKeys', '首页空数据时主动补拉课表');
  includes(DASHBOARD_SOURCE, 'apiDataHasScheduleKey', '诊断日志包含 /api/data 是否返回课表键');
  includes(DASHBOARD_SOURCE, 'storeMode: typeof Store', '诊断日志包含 Store.mode');
  includes(DASHBOARD_SOURCE, 'cloudState: typeof Store', '诊断日志包含 cloudState');
  includes(DASHBOARD_SOURCE, 'lastSyncAt: typeof Store', '诊断日志包含 lastSyncAt');
  includes(STORE_SOURCE, 'CLEARABLE_MARKED_KEYS', '清空标记键名单显式限定');
  includes(STORE_SOURCE, "if (!isClearableKey(key)) return 0", '清空标记不误伤课表等普通键');
  includes(DASHBOARD_SOURCE, 'logScheduleDiagnostics', '首页打印课表读取/转换诊断');
  includes(DASHBOARD_SOURCE, 'scheduleDiagnosticsEnabled', '课表诊断日志默认关闭，仅排障时开启');
  includes(DASHBOARD_SOURCE, 'maybeFallbackWeekMode', '单双周无数据时自动回退到有数据的一周');
  includes(DASHBOARD_SOURCE, "window.addEventListener('store:sync'", '课表显式监听 store:sync');
  includes(DASHBOARD_SOURCE, 'Store.onReady(() => {', '课表在 Store 就绪后重绘');
  includes(DASHBOARD_SOURCE, "if (node.querySelector('#scheduleGrid')) return", '游客态不隐藏课表');
  includes(STORE_SOURCE, 'deletingKeys', 'Store 维护删除时间戳保护表');
  includes(STORE_SOURCE, '_isStaleCloudSnapshot', '云端旧快照按时间戳忽略');
  includes(STORE_SOURCE, 'confirmDeletePending', '云端确认后才解除删除保护');
  includes(STORE_SOURCE, 'CLEARED_MARKER_PREFIX', 'Store 持久化已清空标记');
  includes(STORE_SOURCE, 'clearKeyResidue', 'Store 支持清理备份/锁残留');
  includes(STORE_SOURCE, 'value.meta?.clearedAt', '携带 clearedAt 的空快照可写云端');
  includes(KB_SOURCE, 'unmarkCleared', '新建资料后解除清空标记');
  includes(KB_SOURCE, 'loadSampleData', '示例资料只能用户主动载入');
  includes(KB_SOURCE, 'clearAll', '提供管理员清空入口');
  assert(!/if \(!nodes\.length && !cards\.length && !manual\.length\) return base/.test(KB_SOURCE),
    '启动归一化不得因空数据回退到示例');
  includes(KB_SOURCE, '_certificateImageChanged', '成果照片有显式修改标记');
  assert(!/payload\.image = this\.value\('kbCertificateData'\) \|\| this\._certificateDataURL \|\| existing\?\.image/.test(KB_SOURCE),
    '成果照片保存不得回退旧图');
  includes(CSS_SOURCE, '.kb-achievement-thumb[src=""]', '空图片路径不渲染占位');
});

await test('⑳ 工作手册全类型保留：6 成果 + 1 文稿 + 1 流程不丢失', () => {
  const types = SportsKB.MANUAL_TYPES.map(item => item.id);
  assert(types.includes('成果') && types.includes('文稿') && types.includes('流程'), '类型定义含成果/文稿/流程');
  const raw = {
    version: 1,
    nodes: [], cards: [], checks: [],
    manual: [
      ...['市基本功', '区基本功', '2025继续教育证明', '2026继续教育证明', '排球优秀教练员', '羽毛球优秀教练']
        .map((title, index) => ({ id: `M_RESULT_${index}`, type: '成果', title, category: '我的成果' })),
      { id: 'M_FLOW', type: '流程', title: '大课间录制流程', category: '运动会/大课间方案与安全预案',
        steps: [{ title: '候场', desc: '整队' }] },
      { id: 'M_DOC', type: '文稿', title: '《从一张体测表到一场校运会》', category: '课题教研', content: '## 一、背景\n正文' },
    ],
    meta: {}, settings: {},
  };
  const state = SportsKB.normalize(raw);
  equal(state.manual.length, 8, '归一化保留全部 8 条手册记录');
  equal(state.manual.filter(item => item.type === '成果').length, 6, '成果 6 条');
  equal(state.manual.filter(item => item.type === '文稿').length, 1, '文稿 1 条');
  equal(state.manual.filter(item => item.type === '流程').length, 1, '流程 1 条');
  equal(state.manual.find(item => item.id === 'M_FLOW').steps.length, 1, '流程步骤保留');
  includes(state.manual.find(item => item.id === 'M_DOC').content, '正文', '文稿正文保留');
  SportsKB.state = state;
  const compacted = SportsKB.compact();
  equal(compacted.manual.length, 8, 'compact 写入 Store 前保留全部 8 条');
  equal(compacted.manual.filter(item => item.type !== '成果').length, 2, '文稿与流程不会被过滤');
  SportsKB.ui.tab = 'manual';
  SportsKB.ui.manualCategory = '全部资料';
  SportsKB.ui.manualSearch = '';
  equal(SportsKB.filteredManual().length, 8, '「全部资料」筛选结果包含全部 8 条');
  SportsKB.ui.manualCategory = '我的成果';
  equal(SportsKB.filteredManual().length, 6, '「我的成果」专项分类按设计显示 6 条成果');
  SportsKB.ui.manualCategory = '课题教研';
  equal(SportsKB.filteredManual().length, 1, '文稿在「课题教研」分类可见');
  includes(KB_SOURCE, 'manualTypes: this.manualTypeCounts', '诊断输出含工作手册类型分布');
});

await test('㉑ 类型别名兼容与完整 payload：英文/未知类型不丢，nodes/cards/meta 完整写出', () => {
  assert(SportsKB.MANUAL_TYPE_ALIASES.result === '成果'
    && SportsKB.MANUAL_TYPE_ALIASES.achievement === '成果'
    && SportsKB.MANUAL_TYPE_ALIASES.document === '文稿'
    && SportsKB.MANUAL_TYPE_ALIASES.process === '流程', '英文类型别名映射齐全');
  const item = SportsKB.normalizeManual({
    id: 'M-DOC', title: 'AI 数字助教', type: 'document', content: '## 正文\n内容', category: '课题教研',
  });
  equal(item.type, '文稿', 'document 归一为文稿并保留正文');
  const flow = SportsKB.normalizeManual({
    id: 'M-PROC', title: '大课间流程', type: 'process',
    steps: [{ title: '候场', desc: '整队' }], category: '运动会/大课间方案与安全预案',
  });
  equal(flow.type, '流程', 'process 归一为流程');
  equal(flow.steps.length, 1, '流程 steps 数组完整保留');
  const custom = SportsKB.normalizeManual({ id: 'M-CUSTOM', title: '自定义', type: '自定义类型' });
  equal(custom.type, '自定义类型', '未知类型原样保留，不丢弃也不改写成要点');

  const state = SportsKB.emptyState();
  state.nodes = [{ id: 'N1', title: '节点' }];
  state.cards = [{ id: 'C1', title: '卡片', nodeId: 'N1' }];
  state.manual = [
    SportsKB.normalizeManual({ id: 'M1', title: '成果', type: 'achievement', category: '我的成果' }),
    item, flow, custom,
  ];
  state.meta = { updatedAt: '2026-12-23' };
  SportsKB.state = state;
  const packed = SportsKB.compact();
  ['version', 'nodes', 'cards', 'checks', 'manual', 'settings', 'meta'].forEach(field => {
    assert(Object.prototype.hasOwnProperty.call(packed, field), `payload 必须包含 ${field}`);
  });
  equal(packed.nodes.length, 1, 'nodes 完整');
  equal(packed.cards.length, 1, 'cards 不为空');
  equal(packed.manual.length, 4, 'manual 全部类型保留');
  equal(packed.meta.updatedAt, '2026-12-23', 'meta 不丢失');
  equal(SportsKB.manualTypeCounts(packed.manual)['成果'], 1, '类型分布统计含成果');
  equal(SportsKB.manualTypeCounts(packed.manual)['文稿'], 1, '类型分布统计含文稿');
  equal(SportsKB.manualTypeCounts(packed.manual)['流程'], 1, '类型分布统计含流程');
  includes(KB_SOURCE, 'manualTypes: this.manualTypeCounts', 'load/save 诊断输出类型分布');
});

await test('㉒ 版本元数据：仅用户编辑递增 rev/updatedAt，load/normalize 不写回', () => {
  const writesBefore = storeCalls.write.length;
  const raw = SportsKB.emptyState();
  raw.manual = [{ id: 'M1', title: '成果', type: '成果', category: '我的成果' }];
  raw.meta = { rev: 5, updatedAt: '2026-12-22T08:00:00.000Z', deviceId: 'dev-A' };
  memory[SportsKB.STORAGE_KEY] = raw;
  const loaded = SportsKB.load();
  equal(loaded.meta.rev, 5, 'load 保留云端 rev');
  equal(loaded.meta.updatedAt, '2026-12-22T08:00:00.000Z', 'load 保留云端 updatedAt');
  equal(loaded.meta.deviceId, 'dev-A', 'load 保留云端 deviceId');
  equal(storeCalls.write.length, writesBefore, 'load 只更新内存，不写回 Store');
  const normalized = SportsKB.normalize(raw);
  equal(normalized.meta.rev, 5, 'normalize 不改变 rev');
  equal(normalized.meta.updatedAt, '2026-12-22T08:00:00.000Z', 'normalize 不改变 updatedAt');
  SportsKB.state = loaded;
  SportsKB.save({ bump: false });
  equal(SportsKB.state.meta.rev, 5, '非内容保存不递增 rev');
  SportsKB.save();
  equal(SportsKB.state.meta.rev, 6, '用户编辑保存递增 rev');
  assert(SportsKB.state.meta.updatedAt && SportsKB.state.meta.updatedAt !== '2026-12-22T08:00:00.000Z',
    '用户编辑保存更新 updatedAt');
  assert(SportsKB.state.meta.deviceId, '写入 deviceId');
  equal(memory[SportsKB.STORAGE_KEY].meta.rev, 6, '完整 payload 写入 Store 含新 rev');
  assert(SUPABASE_SOURCE.includes('function versionStale('), '后端全站统一写前版本仲裁存在');
  assert(SUPABASE_SOURCE.includes("reason: 'stale'"), '后端拒绝旧写返回 skipped:stale');
  assert(STORE_SOURCE.includes('_versionArbitrate('), '前端全站统一版本仲裁存在');
});

const failed = results.filter(item => !item.ok);
console.log(`\n📊 体育知识库测试：${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exit(1);
