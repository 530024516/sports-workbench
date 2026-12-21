/**
 * 校队训练计划回归测试（node tests/team-training-smoke.mjs）
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TeamTraining = require(path.join(ROOT, 'js/team-training.js'));
const aiCore = require(path.join(ROOT, 'lib/ai-core.js'));
const STORE_SOURCE = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
const LAYOUT_SOURCE = fs.readFileSync(path.join(ROOT, 'js/layout.js'), 'utf8');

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

let memory = {};
global.Store = {
  read: key => (key in memory ? memory[key] : null),
  write: (key, value) => { memory[key] = JSON.parse(JSON.stringify(value)); },
};

function fresh() {
  memory = {};
  TeamTraining.state = TeamTraining.defaults();
  TeamTraining.editingLessonId = null;
  TeamTraining.editingTermId = null;
  TeamTraining.editingPlayerId = null;
  return TeamTraining.state;
}

console.log('\n🧪 校队训练计划回归测试\n');

await test('① 空档案兜底：默认队名、空数组、当前周为周一', () => {
  const state = fresh();
  equal(state.teamName, '小学排球校队', '默认队名');
  equal(TeamTraining.mondayOf(state.currentWeekStart), state.currentWeekStart, '当前周必须是周一');
  ['lessons', 'weeks', 'terms', 'players', 'archives', 'personalLogs'].forEach(key => {
    assert(Array.isArray(state[key]), `${key} 必须是数组`);
  });
});

await test('② 损坏数据读取不崩溃，自动归一化', () => {
  memory[TeamTraining.STORAGE_KEY] = { teamName: '', lessons: 'bad', players: [{ name: '张三' }], weeks: null };
  const state = TeamTraining.load();
  equal(state.teamName, '小学排球校队', '空队名回退默认值');
  equal(state.lessons.length, 0, '非法数组回退空数组');
  equal(state.players.length, 1, '合法队员保留');
  assert(state.players[0].id, '缺失 id 自动补齐');
  equal(state.weeks.length, 0, 'null 回退空数组');
});

await test('③ 训练档案键进入 CLOUD_KEYS，映射到 app_settings 单例', () => {
  const localBlock = STORE_SOURCE.match(/const LOCAL_ONLY_KEYS = \[[\s\S]*?\];/);
  assert(localBlock, '找到 LOCAL_ONLY_KEYS 定义');
  assert(!/pe_team_training_v1/.test(localBlock[0]), '训练档案键不能留在仅本地白名单');
  const keysBlock = STORE_SOURCE.match(/const STORE_KEYS = \[[\s\S]*?\n\];/);
  assert(keysBlock && /pe_team_training_v1/.test(keysBlock[0]), '训练档案键要在 STORE_KEYS 中');
  assert(/const CLOUD_KEYS = STORE_KEYS\.filter\(key => !LOCAL_ONLY_KEYS\.includes\(key\)\);/.test(STORE_SOURCE),
    'CLOUD_KEYS 由 LOCAL_ONLY_KEYS 过滤');
  const schema = require(path.join(ROOT, 'lib/store-schema.js'));
  equal(schema.STORE_SCHEMA.pe_team_training_v1?.table, 'app_settings', '映射到 app_settings 表');
  equal(schema.STORE_SCHEMA.pe_team_training_v1?.singleton, true, '使用 singleton 方式');
  assert(schema.STORE_KEYS.includes('pe_team_training_v1'), '服务端同步键清单包含训练档案');
});

await test('④ 课时计划：保存、复制到指定日期、复制上周同日', () => {
  const state = fresh();
  const lesson = TeamTraining.normalizeLesson({ id: 'L-TEST', date: '2026-12-16', theme: '自垫练习', status: '已完成' });
  state.lessons.push(lesson);
  assert(TeamTraining.copyLessonToDate('L-TEST', '2026-12-17'), '复制到指定日期应成功');
  equal(state.lessons.length, 2, '多出一条副本');
  equal(state.lessons[1].date, '2026-12-17', '副本日期正确');
  equal(state.lessons[1].status, '待训练', '副本状态重置');
  assert(state.lessons[1].id !== lesson.id, '副本 id 必须不同');
  TeamTraining.copyLessonLastWeek(lesson.id);
  equal(state.lessons.length, 3, '复制上周同日成功');
  equal(state.lessons[2].date, '2026-12-09', '上周同日日期正确');
});

await test('⑤ 周计划：从课时计划汇总时长与每日摘要', () => {
  const state = fresh();
  const start = state.currentWeekStart;
  state.lessons.push(TeamTraining.normalizeLesson({ date: start, theme: '垫球', duration: 90 }));
  state.lessons.push(TeamTraining.normalizeLesson({ date: TeamTraining.addDays(start, 2), theme: '发球', duration: 60 }));
  TeamTraining.summarizeWeekFromLessons();
  const week = TeamTraining.weekRecord(start);
  assert(week, '周记录已创建');
  equal(week.expectedMinutes, 150, '总时长汇总正确');
  assert(week.summary['周一'].includes('垫球'), '周一摘要来自课时计划');
  assert(week.summary['周三'].includes('发球'), '周三摘要来自课时计划');
});

await test('⑥ 队员档案：新增成长记录与专项数据', () => {
  const state = fresh();
  const player = TeamTraining.normalizePlayer({ id: 'S1', name: '小明', gradeClass: '五年级2班', position: '主攻' });
  player.records.push({
    id: 'G1', date: '2026-12-16', type: '测试', content: '自垫测试',
    metrics: [{ id: 'M1', name: '自垫最高', value: '42个' }], suggestion: '加强移动垫球',
  });
  state.players.push(player);
  TeamTraining.save();
  const reloaded = TeamTraining.load();
  equal(reloaded.players[0].records.length, 1, '成长记录已持久化');
  equal(reloaded.players[0].records[0].metrics[0].value, '42个', '专项数据已持久化');
});

await test('⑦ 归档是快照：后续修改当前计划不影响历史', () => {
  const state = fresh();
  state.weeks.push({ id: 'W1', weekStart: state.currentWeekStart, weekEnd: TeamTraining.addDays(state.currentWeekStart, 6), focus: '原始重点', summary: {}, expectedMinutes: 0, expectedLoad: '', note: '' });
  TeamTraining.createArchive('week');
  equal(state.archives.length, 1, '归档已创建');
  state.weeks[0].focus = '修改后的重点';
  equal(state.archives[0].snapshot.modules.weeks[0].focus, '原始重点', '归档快照不受后续修改影响');
});

await test('⑧ 恢复归档只覆盖对应模块，不动其它数据', () => {
  const state = fresh();
  state.weeks.push({ id: 'W1', weekStart: state.currentWeekStart, weekEnd: TeamTraining.addDays(state.currentWeekStart, 6), focus: '归档重点', summary: {}, expectedMinutes: 0, expectedLoad: '', note: '' });
  state.terms.push({ id: 'T1', name: '当前学期计划', phases: [], assessments: [] });
  TeamTraining.createArchive('week');
  state.weeks[0].focus = '临时修改';
  state.terms[0].name = '不应被覆盖';
  const originalConfirm = global.window?.confirm;
  global.window = global.window || {};
  global.window.confirm = () => true;
  TeamTraining.restoreArchive(state.archives[0].id);
  if (originalConfirm === undefined) delete global.window.confirm;
  else global.window.confirm = originalConfirm;
  equal(state.weeks[0].focus, '归档重点', '归档内容已恢复');
  equal(state.terms[0].name, '不应被覆盖', '其它模块未被改动');
});

await test('⑨ AI 分段解析可还原各模块字段', () => {
  const text = '===主题===\n正面双手垫球\n===目标===\n连续垫球 20 个\n===热身===\n抢脚印游戏\n===技术===\n自垫 | 30个×3组 | 两人一组\n===体能===\n折返跑\n===对抗===\n垫球接力\n===放松===\n拉伸\n===器材===\n排球20个\n===强度===\n中\n===安全===\n保持间距';
  const parsed = TeamTraining.parseAIPlan(text, 'lesson');
  equal(parsed.sections['主题'], '正面双手垫球', '主题解析');
  equal(parsed.sections['技术'], '自垫 | 30个×3组 | 两人一组', '技术练习解析');
  equal(parsed.sections['安全'], '保持间距', '安全提示解析');
});

await test('⑩ AI 请求类型已注册，前端配置仍优先', () => {
  const built = aiCore.buildTeamTrainingRequest({ prompt: '生成小学排球周计划' });
  assert(!built.error, '构造器不应报错');
  equal(built.max_tokens, 4096, '提高输出上限避免长计划截断');
  assert(built.messages[0].content.includes('小学'), '系统提示限定小学排球');
  const config = aiCore.resolveAIConfig({ apiKey: 'sk-front', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1/chat/completions' });
  equal(config.apiKey, 'sk-front', '请求配置优先');
});

await test('⑪ 导航入口与导出白名单', () => {
  assert(/id: 'team-training'[\s\S]{0,80}label: '校队训练计划'/.test(LAYOUT_SOURCE), '左侧导航必须包含入口');
  fresh();
  TeamTraining.state.apiKey = 'sk-should-not-export';
  TeamTraining.state.githubToken = 'ghp-should-not-export';
  const payload = TeamTraining.buildExportPayload();
  assert(!JSON.stringify(payload).includes('sk-should-not-export'), '导出不得包含 API Key');
  assert(!JSON.stringify(payload).includes('ghp-should-not-export'), '导出不得包含 GitHub Token');
  assert(payload.data.lessons && payload.data.players && payload.data.archives, '核心模块都要导出');
});

await test('⑫ 课时导出 HTML 含完整字段且无空占位行', () => {
  const state = fresh();
  state.coachName = '王老师';
  const lesson = TeamTraining.normalizeLesson({
    date: '2026-12-16', startTime: '16:00', duration: 90, theme: '正面双手垫球',
    goal: '连续垫球 20 个', warmup: '喊数抱团 8 分钟', conditioning: '折返跑 4 组',
    scrimmage: '垫球接力', cooldown: '拉伸 5 分钟', equipment: '排球 20 个',
    safety: '保持间距，检查场地湿滑', coachNote: '分层安排', status: '待训练',
    technique: [{ name: '自垫', sets: '30个×3组', format: '两人一组轮换' }],
  });
  const html = TeamTraining.buildLessonHTML(lesson);
  ['小学排球校队', '王老师', '正面双手垫球', '喊数抱团 8 分钟', '30个×3组', '排球 20 个', '保持间距，检查场地湿滑', '@page'].forEach(text => {
    assert(html.includes(text), `导出 HTML 应包含：${text}`);
  });
  assert(!/<th>\s*<\/th>/.test(html), '不应出现空表头');
  assert(html.includes('charset="UTF-8"'), '必须声明 UTF-8 防止中文乱码');
});

await test('⑬ 周/学期导出含七日安排与考核，并提供 CSV', () => {
  const state = fresh();
  const start = state.currentWeekStart;
  state.weeks.push({ id: 'W1', weekStart: start, weekEnd: TeamTraining.addDays(start, 6), focus: '自垫', summary: { '周一': '自垫 30 个' }, expectedMinutes: 180, expectedLoad: '中', note: '' });
  state.terms.push({
    id: 'T1', name: '2026秋季学期', startDate: '2026-09-01', endDate: '2027-01-10', goals: '夯实垫球',
    weeklyFocus: '每周 3 次', lessonAllocation: '每次 90 分钟', note: '',
    phases: [{ id: 'P1', name: '基础期', startDate: '2026-09-01', endDate: '2026-10-15', focus: '准备姿势', lessons: '12 次' }],
    assessments: [{ id: 'A1', item: '正面双手垫球', standard: '连续 20 个' }], archived: false,
  });
  const weekHTML = TeamTraining.buildWeekHTML(state.weeks[0]);
  TeamTraining.WEEKDAYS.forEach(day => assert(weekHTML.includes(day), `周导出应含 ${day}`));
  assert(weekHTML.includes('第') && weekHTML.includes('周训练计划'), '周次标题存在');
  const termHTML = TeamTraining.buildTermHTML(state.terms[0]);
  ['2026秋季学期', '夯实垫球', '基础期', '准备姿势', '正面双手垫球', '连续 20 个'].forEach(text => {
    assert(termHTML.includes(text), `学期导出应包含：${text}`);
  });
  const weekCSV = TeamTraining.weekCSV(state.weeks[0]);
  assert(weekCSV.startsWith('\ufeff'), 'CSV 带 BOM，Excel 打开中文不乱码');
  assert(weekCSV.split('\r\n').length === 8, 'CSV 为表头 + 7 天');
  assert(TeamTraining.termCSV(state.terms[0]).includes('考核,正面双手垫球'), '学期 CSV 含考核项');
});

await test('⑭ AI 提示词设定教练角色并覆盖小学排球专项细节', () => {
  const state = fresh();
  state.players.push(TeamTraining.normalizePlayer({
    id: 'S1', name: '小明', gradeClass: '五年级2班', position: '主攻',
    records: [{ id: 'G1', date: '2026-12-16', type: '测试', content: '自垫测试', metrics: [{ id: 'M1', name: '自垫最高', value: '42个' }], suggestion: '' }],
  }));
  const lesson = TeamTraining.buildAIPrompt('lesson');
  ['15 年以上带队经验', '小学排球校队', '准备部分', '基本部分', '"action"', '"sets"', '"method"', '组数/次数/时长', '易犯错误与纠正', '分层安排', '小组对抗', '安全提示', '1200-1800 字'].forEach(text => {
    assert(lesson.includes(text), `课时提示词应含：${text}`);
  });
  assert(!lesson.includes('900 字'), '不能再限制为 900 字');
  const week = TeamTraining.buildAIPrompt('week');
  TeamTraining.WEEKDAYS.forEach(day => assert(week.includes(day), `周提示词应含 ${day}`));
  assert(week.includes('周内递进') && week.includes('恢复安排'), '周计划需体现递进与恢复');
  const player = TeamTraining.buildAIPrompt('player', { playerId: 'S1' });
  ['小明', '五年级2班', '主攻', '自垫最高42个', '训练建议'].forEach(text => {
    assert(player.includes(text), `个人提示词应结合档案：${text}`);
  });
});

await test('⑮ 空泛 AI 结果被拦截，详细分段可通过', () => {
  const vague = TeamTraining.parseAIPlan('===主题===\n训练\n===目标===\n多练习\n===安全===\n注意安全', 'lesson');
  TeamTraining.aiDraft = vague;
  equal(TeamTraining.isAIDraftValid(), false, '空泛结果不得填入');
  const detailed = TeamTraining.parseAIPlan(
    '===主题===\n自垫与移动垫球\n===目标===\n连续自垫 20 个，移动垫球入筐 8/10\n'
    + '===准备部分===\n喊数抱团 8 分钟；动态拉伸 5 分钟；徒手垫球模仿 20 次\n'
    + '===基本部分===\n自垫 | 30个×3组 | 两人一组轮换 | 肘关节弯曲 | 基础组20个/提高组40个 | 密度60%强度中\n'
    + '===体能灵敏===\n并步滑步折返 4 组×30 秒\n===对抗运用===\n垫球接力 2 轮\n'
    + '===安全提示===\n保持 1.5 米间距，检查场地湿滑', 'lesson');
  TeamTraining.aiDraft = detailed;
  equal(TeamTraining.isAIDraftValid(), true, '详细分段应允许填入');
});

await test('⑯ 旧技术文本自动拆成三列或归入动作名称', () => {
  const legacy = TeamTraining.normalizeTechnique([
    '正面双手自垫 | 30个×3组 | 两人一组轮换',
    '对墙垫球两组150次',
  ]);
  equal(legacy.length, 2, '保留两条旧数据');
  equal(legacy[0].name, '正面双手自垫', '竖线文本动作名称');
  equal(legacy[0].sets, '30个×3组', '竖线文本组数次数');
  equal(legacy[0].format, '两人一组轮换', '竖线文本组织形式');
  equal(legacy[1].name, '对墙垫球两组150次', '无竖线文本整段进动作名称');
  equal(legacy[1].sets, '', '旧文本组数留空待补');
});

await test('⑰ AI 基本部分严格三列 / JSON 数组解析，不堆在第一列', () => {
  const text = [
    '动作名称 | 组数次数 | 组织形式与练习方法',
    '正面双手自垫 | 30个×3组 | 两人一组轮换，教师纠错',
    '移动垫球 | 20次×2组 | 两人一组，基础组缩短距离',
  ].join('\n');
  const rows = TeamTraining.parseTechniqueFromAI(text);
  equal(rows.length, 2, '表头被跳过');
  equal(rows[0].name, '正面双手自垫', '动作名称独立');
  equal(rows[0].sets, '30个×3组', '组数次数独立');
  equal(rows[0].format, '两人一组轮换，教师纠错', '组织形式独立');
  const json = '[{"name":"下手发球","sets":"20个×2组","format":"两人一组隔网练习"}]';
  const jsonRows = TeamTraining.parseTechniqueFromAI(json);
  equal(jsonRows.length, 1, 'JSON 数组可解析');
  equal(jsonRows[0].sets, '20个×2组', 'JSON 组数列正确');
});

await test('⑱ 导出严格按三列原值输出，周/学期无空列', () => {
  fresh();
  const lesson = TeamTraining.normalizeLesson({
    date: '2026-12-16', theme: '垫球',
    technique: [{ name: '自垫', sets: '', format: '' }],
  });
  const html = TeamTraining.buildLessonHTML(lesson);
  assert(html.includes('<td>自垫</td>'), '动作名称列');
  assert(!html.includes('按教练安排'), '禁止编造组数默认值');
  assert(!html.includes('教师示范后两人一组轮换练习'), '禁止编造组织形式默认值');
  const match = html.match(/<tbody><tr>\s*<td>自垫<\/td>\s*<td>([^<]*)<\/td>\s*<td>([^<]*)<\/td>/);
  assert(match, '三列结构存在');
  equal(match[1], '', '无组数数据时留空');
  equal(match[2], '', '无组织方法数据时留空');

  const start = TeamTraining.state.currentWeekStart;
  TeamTraining.state.weeks.push({ id: 'W1', weekStart: start, weekEnd: TeamTraining.addDays(start, 6), focus: '', summary: {}, expectedMinutes: 0, expectedLoad: '', note: '' });
  const weekCSV = TeamTraining.weekCSV(TeamTraining.state.weeks[0]);
  assert(!/\r?\n[^,\n]*,,/.test(weekCSV), '周 CSV 不出现连续空列');
  const termCSV = TeamTraining.termCSV({
    name: '测试学期', phases: [{ name: '', lessons: '第1-4周', focus: '' }],
    assessments: [{ item: '', standard: '' }],
  });
  assert(termCSV.includes('阶段训练') && termCSV.includes('按学期重点执行'), '学期 CSV 阶段行有内容');
  assert(termCSV.includes('训练测评') && termCSV.includes('随学期测评'), '学期 CSV 考核行有内容');
});

await test('⑲ JSON 的 action / sets / method 字段正确映射到三列', () => {
  const json = '[{"action":"移动垫球入筐","sets":"每人10次×3组","method":"左右滑步移动到位后垫球入筐，易犯错误：先伸手后动脚，纠正：先动脚再出手"}]';
  const rows = TeamTraining.parseTechniqueFromAI(json);
  equal(rows.length, 1, 'JSON 数组可解析');
  equal(rows[0].name, '移动垫球入筐', 'action 进动作名称列');
  equal(rows[0].sets, '每人10次×3组', 'sets 进组数列');
  assert(rows[0].format.includes('滑步移动') && rows[0].format.includes('纠正'), 'method 进组织形式列');
  const html = TeamTraining.buildLessonHTML({ technique: rows });
  assert(html.includes('<td>每人10次×3组</td>'), '导出显示真实组数');
  assert(!html.includes('按教练安排'), '不出现假默认值');
});

await test('⑳ 自然语言段落按关键词拆分，拆不出时整段留在动作列且留空', () => {
  const parsed = TeamTraining.parseTechniqueFromAI(
    '1. 正面双手垫球练习：组数：每人移动垫球 10 次×3 组。组织队形：两人一组相距 3 米，教练巡回纠错，基础组连续 10 次，提高组 30 次。',
  );
  equal(parsed.length, 1, '解析为一条');
  assert(parsed[0].name.length <= 18, '动作名称不能塞满整段');
  assert(parsed[0].name.includes('垫球'), '动作名称保留动作关键词');
  assert(/\d+\s*次/.test(parsed[0].sets), '组数列提取到真实次数');
  assert(parsed[0].format.includes('两人一组'), '方法列提取到组织队形');

  const unparsable = TeamTraining.parseTechniqueFromAI('让学生在场上自由练习垫球，教师观察并适时指导。');
  equal(unparsable[0].sets, '', '无法拆分的段落组数留空');
  equal(unparsable[0].format, '', '无法拆分的段落方法留空');
  assert(unparsable[0].name.includes('自由练习'), '整段保留在动作列');
  const html = TeamTraining.buildLessonHTML({ technique: unparsable });
  assert(!html.includes('按教练安排') && !html.includes('教师示范后'), '导出不填假默认值');
});

await test('㉑ 模块只经 Store 读写，页面已引入 store.js 并监听云端同步', () => {
  const source = fs.readFileSync(path.join(ROOT, 'js/team-training.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'team-training.html'), 'utf8');
  assert(!/localStorage\.(getItem|setItem|removeItem)/.test(source), '禁止任何直接 localStorage 读写');
  assert(/Store\.read\(this\.STORAGE_KEY/.test(source), '读取必须走 Store.read');
  assert(/Store\.write\(this\.STORAGE_KEY/.test(source), '写入必须走 Store.write');
  assert(/Store\.writeCritical\(this\.STORAGE_KEY/.test(source), '重要操作必须走 Store.writeCritical');
  assert(/Store\.onReady\(/.test(source), '初始化必须经 Store.onReady');
  assert(/addEventListener\('store:sync'/.test(source), '必须监听 store:sync');
  assert(/addEventListener\('store:recovered'/.test(source), '必须监听 store:recovered');
  assert(/js\/store\.js/.test(html), 'team-training.html 必须引入 store.js');
});

await test('㉒ save / saveCritical 分别调用 Store.write 与 Store.writeCritical', async () => {
  const previousStore = global.Store;
  const calls = [];
  global.Store = {
    read: key => (key in memory ? memory[key] : null),
    write: (key, value) => {
      calls.push(['write', key]);
      memory[key] = JSON.parse(JSON.stringify(value));
      return value;
    },
    writeCritical: async (key, value) => {
      calls.push(['critical', key]);
      memory[key] = JSON.parse(JSON.stringify(value));
      return { ok: true, localSaved: true };
    },
  };
  try {
    fresh();
    TeamTraining.state.players.push(TeamTraining.normalizePlayer({ name: '云端同步测试队员' }));
    equal(TeamTraining.save(), true, '普通保存成功');
    const outcome = await TeamTraining.saveCritical();
    equal(outcome.ok, true, '强一致保存成功');
    assert(calls.some(([kind, key]) => kind === 'write' && key === TeamTraining.STORAGE_KEY), '普通保存走 Store.write');
    assert(calls.some(([kind, key]) => kind === 'critical' && key === TeamTraining.STORAGE_KEY), '强一致保存走 Store.writeCritical');
    equal(TeamTraining.load().players[0].name, '云端同步测试队员', 'Store 里能读回刚保存的队员');
  } finally {
    global.Store = previousStore;
  }
});

await test('㉓ 归档数量受上限约束，避免云端单例无限膨胀', () => {
  const archives = Array.from({ length: 60 }, (_, index) => ({ id: `A${index}`, title: `归档${index}` }));
  const state = TeamTraining.normalize({ archives });
  equal(state.archives.length, TeamTraining.MAX_ARCHIVES, '加载时裁剪到上限');
  equal(state.archives[0].title, '归档0', '保留最新的归档在前');
  fresh();
  TeamTraining.state.archives = archives;
  TeamTraining.trimArchives();
  equal(TeamTraining.state.archives.length, TeamTraining.MAX_ARCHIVES, '新建归档后裁剪到上限');
});

await test('㉔ 删除本周：只清当前周与对应每日计划，强一致落库并保留归档', async () => {
  const previousStore = global.Store;
  const calls = { critical: [], marks: [], confirms: [] };
  global.Store = {
    read: key => (key in memory ? memory[key] : null),
    write: (key, value) => { memory[key] = JSON.parse(JSON.stringify(value)); return value; },
    writeCritical: async (key, value, options = {}) => {
      calls.critical.push({ key, value, options });
      memory[key] = JSON.parse(JSON.stringify(value));
      return { ok: true, localSaved: true };
    },
    markDeletePending: (key, label) => { calls.marks.push({ key, label }); },
    confirmDeletePending: key => { calls.confirms.push(key); },
  };
  try {
    const state = fresh();
    const start = state.currentWeekStart;
    const otherStart = TeamTraining.addDays(start, 7);
    state.weeks.push({ id: 'W1', weekStart: start, weekEnd: TeamTraining.addDays(start, 6), focus: '本周重点', summary: {}, expectedMinutes: 90, expectedLoad: '中', note: '' });
    state.weeks.push({ id: 'W2', weekStart: otherStart, weekEnd: TeamTraining.addDays(otherStart, 6), focus: '下周重点', summary: {}, expectedMinutes: 0, expectedLoad: '', note: '' });
    state.lessons.push(TeamTraining.normalizeLesson({ id: 'L1', date: start, theme: '本周垫球' }));
    state.lessons.push(TeamTraining.normalizeLesson({ id: 'L2', date: TeamTraining.addDays(start, 2), theme: '本周发球' }));
    state.lessons.push(TeamTraining.normalizeLesson({ id: 'L3', date: otherStart, theme: '下周训练' }));
    state.terms.push({ id: 'T1', name: '学期计划', phases: [], assessments: [] });
    state.players.push(TeamTraining.normalizePlayer({ id: 'S1', name: '小王' }));
    state.personalLogs.push({ id: 'P1', date: start, content: '个人记录' });
    state.archives.push({ id: 'A1', title: '历史归档', snapshot: { modules: { weeks: [{ id: 'W1', focus: '归档快照' }] } } });

    await TeamTraining.deleteWeek();

    assert(!state.weeks.some(item => item.id === 'W1'), '当前周记录被删除');
    assert(state.weeks.some(item => item.id === 'W2'), '其它周不受影响');
    assert(!state.lessons.some(item => item.id === 'L1' || item.id === 'L2'), '本周每日计划被删除');
    assert(state.lessons.some(item => item.id === 'L3'), '其它周每日计划保留');
    equal(state.terms.length, 1, '学期计划保留');
    equal(state.players.length, 1, '队员档案保留');
    equal(state.personalLogs.length, 1, '个人训练记录保留');
    equal(state.archives[0].snapshot.modules.weeks[0].focus, '归档快照', '归档快照保留');
    equal(calls.critical.length, 1, '删除走一次 writeCritical');
    equal(calls.critical[0].key, TeamTraining.STORAGE_KEY, '写入键为 pe_team_training_v1');
    assert(calls.critical[0].options.label.includes('删除'), '写入日志带删除标签');
    equal(calls.marks.length, 1, '删除时开启旧快照防回灌保护');
    equal(calls.confirms.length, 1, '云端确认后进入沉降期');
  } finally {
    global.Store = previousStore;
  }
});

await test('㉕ 取消删除与空周兜底：不触发写入', async () => {
  fresh();
  const source = fs.readFileSync(path.join(ROOT, 'js/team-training.js'), 'utf8');
  assert(/onclick="closeModal\(this\)">取消<\/button>/.test(source), '删除确认框有取消按钮');
  assert(/删除本周训练计划/.test(source), '删除确认框标题存在');
  assert(/此操作不可恢复/.test(source), '提示不可恢复');
  assert(/本周暂无训练计划可删除/.test(source), '空周有兜底提示');
  let called = false;
  const original = global.Store.writeCritical;
  global.Store.writeCritical = () => { called = true; };
  try {
    TeamTraining.confirmDeleteWeek();
    equal(called, false, '空周不会调用强一致写入');
  } finally {
    global.Store.writeCritical = original;
  }
});

await test('㉖ 单天计划查看：七天 Tab、完整字段与空计划兜底', () => {
  const state = fresh();
  const start = state.currentWeekStart;
  const date = TeamTraining.addDays(start, 1);
  state.weeks.push({ id: 'W1', weekStart: start, weekEnd: TeamTraining.addDays(start, 6), focus: '本周重点', summary: { '周二': '发球练习' }, expectedMinutes: 180, expectedLoad: '中高', note: '周备注' });
  state.lessons.push(TeamTraining.normalizeLesson({
    id: 'L1', date, startTime: '16:00', duration: 90, theme: '下手发球', goal: '成功率 70%',
    warmup: '动态拉伸', conditioning: '折返跑', scrimmage: '发球接力', cooldown: '放松拉伸',
    equipment: '排球20个', intensity: '中高', safety: '保持间距', coachNote: '分层安排',
    technique: [{ name: '下手发球', sets: '20个×2组', format: '两人一组，易犯错误：击球点过低，纠正：抬高击球点' }],
  }));
  const info = TeamTraining.weekDayInfo(date);
  assert(info.hasPlan && info.label === '周二', '周二有计划');
  equal(TeamTraining.firstPlannedDay(), date, '默认定位到第一天有计划的日期');
  const html = TeamTraining.dayModalBody(date);
  TeamTraining.WEEKDAYS.forEach(day => assert(html.includes(day), `Tab 应包含 ${day}`));
  ['下手发球', '成功率 70%', '动态拉伸', '90 分钟', '中高', '折返跑', '发球接力', '放松拉伸',
    '排球20个', '保持间距', '分层安排', '20个×2组', '击球点过低', '发球练习', '本周重点', '周备注']
    .forEach(text => assert(html.includes(text), `单天详情应包含：${text}`));

  const emptyHTML = TeamTraining.dayModalBody(TeamTraining.addDays(start, 6));
  assert(emptyHTML.includes('该天暂无训练计划'), '无计划日期有兜底提示');
  assert(emptyHTML.includes('去填写 / 编辑该天'), '无计划日期可去填写');

  const source = fs.readFileSync(path.join(ROOT, 'js/team-training.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/team-training.css'), 'utf8');
  assert(/📅 查看单天计划/.test(source), '操作栏有查看单天计划按钮');
  assert(/🗑️ 删除本周/.test(source), '操作栏有删除本周按钮');
  assert(/onclick="TeamTraining\.openDayModal\('\$\{date\}'\)"/.test(source), '看板日期标题可点击');
  assert(/\.tt-day-modal \.modal-body \{[^}]*overflow-y: auto/.test(css), '单天弹窗内容可纵向滚动');
  assert(/\.btn\.btn-danger/.test(css), '删除按钮有危险样式');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exitCode = 1;
