/**
 * 体育 AI 助手回归测试（node tests/ai-assistant-smoke.mjs 直接跑）
 * 覆盖：页面接入、13 个场景、真实数据提示词、隐私脱敏、/api/ai assistant 类型。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8');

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

const html = read('ai-assistant.html');
const layoutSource = read('js/layout.js');
const assistantSource = read('js/ai-assistant.js');
const assistantCSS = read('css/ai-assistant.css');
const coreSource = read('lib/ai-core.js');

/* ---------- 用假数据驱动提示词构建（不碰网络） ---------- */
const records = [
  { id: 'r1', studentId: 's1', studentName: '张小明', gender: '男', grade: '三年级', class: '2班', testType: 'height', value: 143, testDate: '2026-06-01' },
  { id: 'r2', studentId: 's1', studentName: '张小明', gender: '男', grade: '三年级', class: '2班', testType: 'weight', value: 48, testDate: '2026-06-01' },
  { id: 'r3', studentId: 's1', studentName: '张小明', gender: '男', grade: '三年级', class: '2班', testType: 'BMI', value: 23.5, testDate: '2026-06-01' },
  { id: 'r4', studentId: 's1', studentName: '张小明', gender: '男', grade: '三年级', class: '2班', testType: 'standingJump', value: 110, testDate: '2026-06-01' },
  { id: 'r5', studentId: 's2', studentName: '李小红', gender: '女', grade: '三年级', class: '2班', testType: 'height', value: 138, testDate: '2026-06-01' },
  { id: 'r6', studentId: 's2', studentName: '李小红', gender: '女', grade: '三年级', class: '2班', testType: 'standingJump', value: 150, testDate: '2026-06-01' },
];
const teamState = {
  players: [{
    id: 'p1', name: '王队员', gradeClass: '五年级1班', position: '二传', height: 160, weight: 45,
    records: [{ id: 'g1', date: '2026-05-20', type: '测试', content: '发球稳定性不足' }],
  }],
  lessons: [], weeks: [], terms: [], archives: [], personalLogs: [],
};

const storage = new Map([
  ['pe_fitness_records', records],
  ['pe_team_training_v1', teamState],
]);
globalThis.Store = {
  read: key => (storage.has(key) ? storage.get(key) : null),
  write: (key, value) => { storage.set(key, value); return value; },
};
globalThis.DB = {
  FITNESS_ITEMS: [
    { key: 'height', name: '身高' }, { key: 'weight', name: '体重' }, { key: 'BMI', name: '身体质量指数' },
    { key: 'run50', name: '50米跑' }, { key: 'sitReach', name: '坐位体前屈' }, { key: 'jumpRope', name: '1分钟跳绳' },
    { key: 'vitalCapacity', name: '肺活量' }, { key: 'sitUps', name: '1分钟仰卧起坐' },
    { key: 'run50x8', name: '50米×8往返跑' }, { key: 'standingJump', name: '立定跳远' },
  ],
  getFitnessRecords: () => records,
  getFitnessStudents: () => [
    { id: 's1', name: '张小明', gender: '男', grade: '三年级', class: '2班' },
    { id: 's2', name: '李小红', gender: '女', grade: '三年级', class: '2班' },
  ],
  getFitnessClasses: () => [{ grade: '三年级', class: '2班' }],
  getAnnualFitnessSummary: (studentRecords, grade, gender) => ({
    complete: true, level: studentRecords.some(row => row.studentId === 's1') ? '及格' : '良好',
    totalScore: studentRecords.some(row => row.studentId === 's1') ? 72 : 86,
  }),
  getGrade: (value, testType) => {
    if (testType === 'BMI' && Number(value) > 23) return { level: '偏胖' };
    if (testType === 'standingJump' && Number(value) < 130) return { level: '不及格' };
    return { level: '及格' };
  },
};

const AIAssistant = require(path.join(ROOT, 'js/ai-assistant.js'));
const core = require(path.join(ROOT, 'lib/ai-core.js'));

console.log('\n🧪 体育 AI 助手回归测试\n');

await test('① 页面与导航入口齐全，脚本按序引入', () => {
  assert(html.includes('js/store.js') && html.includes('js/data.js'), '引入数据与 Store');
  assert(html.includes('js/layout.js'), '引入公共布局');
  assert(html.includes('js/ai-config.js'), '引入 AIConfig');
  assert(html.includes('js/ai-assistant.js'), '引入助手脚本');
  assert(html.includes('css/ai-assistant.css'), '引入专用样式');
  assert(/id:\s*'ai-assistant',\s*label:\s*'体育 AI 助手'/.test(layoutSource), '一级导航入口存在');
  assert(assistantSource.includes('帮我设计一节三年级立定跳远的导入'), '占位提示示例存在');
  assert(assistantSource.includes('邓老师，备课、体测分析、校队训练、评语总结都可以交给我'), '截图副标题存在');
  assert(assistantSource.includes('只有你点击发送时，才会把选中的资料发给你配置的 AI 服务。'), '底部隐私说明存在');
  assert(assistantSource.includes('aiFullscreenBtn') && assistantSource.includes('toggleFullscreen'), '顶部全屏按钮存在');
  assert(assistantSource.includes('ai-category-tab') && assistantCSS.includes('.ai-scene-grid'), '分类 Tab 与卡片网格存在');
  assert(assistantSource.includes('ai-picker-trigger') && assistantSource.includes('ai-modal'), '自定义下拉与弹窗样式存在');
});

await test('② 13 个场景、5 个上下文胶囊与 7 个分类', () => {
  equal(AIAssistant.SCENES.length, 13, '场景数量');
  equal(AIAssistant.CONTEXTS.length, 5, '上下文胶囊数量');
  equal(AIAssistant.CATEGORIES.length, 7, '分类数量');
  equal(Object.keys(AIAssistant.SCENE_UI).length, 13, '每张卡片都有徽章与分类配置');
  ['recommend', 'teaching', 'assessment', 'team', 'home', 'student', 'research']
    .forEach(id => assert(AIAssistant.CATEGORIES.some(item => item.id === id), `缺少分类 ${id}`));
  const ids = AIAssistant.SCENES.map(item => item.id);
  ['lesson', 'unit', 'classReport', 'prescription', 'weakTutoring', 'homeTalk', 'comments',
    'teamPlan', 'teamPlayer', 'reflection', 'game', 'sportsMeet', 'research']
    .forEach(id => assert(ids.includes(id), `缺少场景 ${id}`));
});

await test('③ 服务端 assistant 类型：学科限定 + 高预算 + 白名单', () => {
  const built = core.buildAssistantRequest({ prompt: '设计一节三年级立定跳远' });
  assert(!built.error, '请求构建成功');
  const system = built.messages[0].content;
  assert(/小学体育/.test(system), '角色限定小学体育');
  assert(/2022/.test(system), '体现 2022 课标');
  assert(/学、练、赛、评/.test(system), '体现学练赛评一体化');
  assert(/组数|次数|队形|安全/.test(system), '要求具体动作与安全');
  equal(built.max_tokens, 8192, '输出预算足够长');
  assert(/assistant: 'assistant'/.test(coreSource), '类型白名单已注册');
});

await test('④ 班级体测分析报告提示词带入真实人数与弱项', () => {
  const prompt = AIAssistant.buildScenePrompt('classReport', { class: '三年级|2班', focus: '弱项项目' });
  assert(prompt.includes('共 2 人'), '带入真实班级人数');
  assert(/优秀率|及格率/.test(prompt), '带入优秀率与及格率');
  assert(prompt.includes('立定跳远'), '带入薄弱项目');
  assert(!prompt.includes('张小明') && !prompt.includes('李小红'), '提示词中无真实姓名');
});

await test('⑤ 个人运动处方带入 BMI 与不及格项目', () => {
  const prompt = AIAssistant.buildScenePrompt('prescription', { student: 's1', focus: 'BMI 偏高' });
  assert(prompt.includes('BMI 23.5'), '带入 BMI');
  assert(prompt.includes('立定跳远') && prompt.includes('不及格'), '带入不及格项目');
  assert(!prompt.includes('张小明'), '学生姓名已脱敏');
  assert(/学生\d{2}/.test(prompt), '使用学生01 形式别名');
});

await test('⑥ 校队训练计划提示词含热身/组数次数/组织/纠错/安全', () => {
  const prompt = AIAssistant.buildScenePrompt('teamPlan', {
    planType: '课时计划', period: '第3周', focus: '垫球', equipment: '排球', minutes: 90,
  });
  ['热身', '组数/次数', '组织', '纠错', '安全'].forEach(keyword =>
    assert(prompt.includes(keyword), `缺少要求：${keyword}`));
  assert(prompt.includes('王队员') === false, '未挂载队员时不带姓名');
});

await test('⑦ 脱敏映射可逆，队员使用队员01 别名', () => {
  AIAssistant.aliasMap = {};
  AIAssistant.realAlias = {};
  AIAssistant.aliasSeq = 0;
  const anonymized = AIAssistant.anonymize('王队员发球不稳定，张小明立定跳远弱。', ['王队员', '张小明'], '队员');
  assert(anonymized.includes('队员01'), '队员别名生成');
  assert(!anonymized.includes('王队员') && !anonymized.includes('张小明'), '真实姓名已替换');
  const restored = AIAssistant.restore(anonymized);
  assert(restored.includes('王队员') && restored.includes('张小明'), '展示层可还原');
});

await test('⑧ 统一走 AIConfig + /api/ai，不写死 Key，不直接写 localStorage', () => {
  assert(/AIConfig\.buildRequestBody\('assistant'/.test(assistantSource), '统一构建请求体');
  assert(/fetch\('\/api\/ai'/.test(assistantSource), '走 /api/ai');
  assert(!/apiKey\s*[:=]\s*['"][^'"]+/.test(assistantSource), '页面里没有写死 API Key');
  assert(!/localStorage\.setItem/.test(assistantSource), '不直接写 localStorage');
  assert(/this\.read\('pe_team_training_v1'/.test(assistantSource), '校队数据走 Store.read 封装');
  assert(/Store\.write\('pe_team_training_v1'/.test(assistantSource), '保存到校队走 Store.write');
});

await test('⑨ 流式结果支持停止、重试、复制与保存', () => {
  ['stopGeneration', 'retryGeneration', 'continueGeneration', 'copyResult', 'copyPrompt',
    'exportTXT', 'exportWord', 'printResult', 'saveToLesson', 'saveToTeam']
    .forEach(name => assert(typeof AIAssistant[name] === 'function', `缺少方法 ${name}`));
  assert(/eventName === 'truncated'/.test(assistantSource), '处理截断事件');
  assert(/AbortController/.test(assistantSource), '支持停止生成');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exitCode = 1;
