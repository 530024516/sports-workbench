/* 运动训练助手：同步键 / schema / 启动保护 / AI 提示词 / 旧数据迁移 / 移动端适配 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const STORE = read('js/store.js');
const SCHEMA = read('lib/store-schema.js');
const AI_CORE = read('lib/ai-core.js');
const SPORT = read('js/fitness-assistant.js');
const HTML = read('fitness-assistant.html');
const CSS = read('css/style.css');

const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (error) { results.push({ name, ok: false, error }); console.error(`  ❌ ${name}: ${error.message}`); }
}
function assert(condition, message) { if (!condition) throw new Error(message); }
function includes(source, needle, message) { assert(source.includes(needle), message); }

await test('① 三键同步映射与启动保护', () => {
  const keysBlock = STORE.match(/const STORE_KEYS = \[[\s\S]*?\n\];/);
  assert(keysBlock, 'STORE_KEYS 存在');
  ['pe_sport_plans_v1', 'pe_sport_checkins_v1', 'pe_sport_analysis_v1'].forEach(key => {
    includes(keysBlock[0], `'${key}'`, `${key} 进入 STORE_KEYS`);
    includes(SCHEMA, `${key}: { table: 'app_settings'`, `${key} 映射到 app_settings`);
    includes(STORE, `'${key}'`, `${key} 在启动保护键清单中`);
  });
  const schema = require(path.join(ROOT, 'lib/store-schema.js'));
  ['pe_sport_plans_v1', 'pe_sport_checkins_v1', 'pe_sport_analysis_v1'].forEach(key => {
    assert(schema.STORE_KEYS.includes(key), `schema 同步键包含 ${key}`);
    equal(schema.STORE_SCHEMA[key]?.singleton, true, `${key} 为单例`);
  });
  function equal(actual, expected, message) {
    assert(actual === expected, `${message}（实际 ${actual}）`);
  }
});

await test('② AI 提示词支持任意项目/目标、无部位限制', () => {
  includes(AI_CORE, 'SPORT_ASSISTANT_SYSTEM_PROMPT', '运动训练助手系统提示词存在');
  includes(AI_CORE, 'const fullPrompt = String(input?.prompt', 'fitness 类型支持前端完整 prompt');
  includes(AI_CORE, 'buildFitnessRequest,', '导出 buildFitnessRequest');
  includes(SPORT, "type: 'fitness'", '沿用统一 AI 配置入口');
  includes(SPORT, '配速 min/km', '跑步要求配速');
  includes(SPORT, '1 分钟目标次数', '跳绳要求 1 分钟计数');
  includes(SPORT, '失误/死绳控制', '跳绳要求失误控制');
  includes(SPORT, '组数与每组次数', '力量类要求组数次数');
  includes(SPORT, "mode: 'analysis'", '数据分析显式声明 analysis 模式');
  includes(AI_CORE, "input?.mode === 'analysis'", '后端数据分析分支不校验训练部位');
  includes(AI_CORE, '请提供有效的训练项目或目标关键词（1-60 字）', '旧兼容分支文案不再称训练部位');
  assert(!/请提供有效的训练部位/.test(AI_CORE), '后端不再出现训练部位错误文案');
});

await test('③ 打卡动态字段与自动配速/汇总', () => {
  includes(SPORT, 'parseDurationToSeconds', '支持 25:30 或秒数');
  includes(SPORT, 'computePace', '自动计算配速');
  includes(SPORT, 'parseReps', '支持 10,10,8 汇总总次数');
  includes(SPORT, 'sportFieldCategory', '按项目动态切换字段');
  includes(SPORT, 'sportCheckinCustom', '支持自定义项目');
});

await test('④ 旧数据迁移 + 云端优先防覆盖', () => {
  includes(SPORT, 'LEGACY_FITNESS_LOG_KEY', '引用旧 pe_fitness_weekly_log_v1');
  includes(SPORT, "migrateLegacyFitnessLogs()", '启动时执行旧数据迁移');
  includes(SPORT, 'Store.onReady', 'Store 就绪/同步后重绘');
  includes(STORE, 'BOOT_GUARDED_KEYS', '复用启动空反推保护');
  includes(STORE, '_hasRealContent', '使用真实内容判空');
});

await test('⑤ 手机端单列适配与页面结构', () => {
  includes(HTML, 'width=device-width, initial-scale=1.0, maximum-scale=1.0', 'viewport 完整');
  includes(HTML, 'js/ai-config.js', '沿用 AI 配置方式');
  includes(CSS, 'body .fitness-assistant-layout { grid-template-columns: 1fr !important; }', '手机端单列');
  includes(CSS, 'body .sport-form-grid,', '表单手机端单列');
  includes(SPORT, '＋ 今日打卡', '顶部提供今日打卡入口');
  includes(SPORT, 'openSportDayDetail', '点击某天打开单日详情');
  includes(SPORT, 'analyzeSportData', 'AI 运动数据分析入口');
  includes(SPORT, '<label for="sportVenueOther">场地 / 器械（选填）</label>', '手动输入框标签为场地 / 器械（选填）');
  includes(SPORT, 'id="sportVenueOther"', '仅保留手动场地/器械输入框');
  includes(SPORT, 'form.venue ? `场地 / 器械：${form.venue}。` : \'场地 / 器械：无器械 / 不限场地。\'',
    '空值按无器械/不限场地处理，非空直接带上输入');
  assert(!/SPORT_EQUIPMENT|sportEquipmentOptions|syncSportEquipmentChip|fitness-equipment-chip|sport-equipment-options/.test(SPORT),
    '器械复选框常量、状态与事件已移除');
  assert(!/fitness-equipment-options|fitness-equipment-chip|sport-equipment-options/.test(CSS),
    '器械复选框样式已移除');
});

await test('⑥ 今日训练计划折叠/展开交互', () => {
  includes(SPORT, 'let sportExpandedPlanId = null;', '默认折叠，一次只展开一条');
  includes(SPORT, 'function clearSportPlanPreview()', '保存后清空生成预览');
  includes(SPORT, 'function scrollToSportPlanCard()', '保存后滚动定位到计划卡片');
  includes(SPORT, 'function toggleSportPlan(id)', '标题/查看切换内联展开');
  includes(SPORT, 'sportExpandedPlanId = sportExpandedPlanId === id ? null : id;', '再次点击收起');
  includes(SPORT, 'class="sport-plan-detail"', '展开区内联显示完整内容');
  includes(SPORT, 'if (sportExpandedPlanId === id) sportExpandedPlanId = null;', '删除展开条目后关闭展开');
  includes(CSS, '.sport-plan-detail,', '展开区样式存在');
  includes(CSS, 'grid-column: 1 / -1;', '展开区跨整行显示');
  const planResult = SPORT.match(/function saveSportPlanToToday\(\)[\s\S]*?\n\}/);
  assert(planResult && /clearSportPlanPreview\(\)/.test(planResult[0])
    && /sportExpandedPlanId = null/.test(planResult[0]), '保存成功后必须清空预览并保持折叠');
});

await test('⑦ AI 运动数据分析归档保存与折叠交互', () => {
  includes(SPORT, 'sportAnalysisArchiveList', '归档列表容器存在');
  includes(SPORT, 'sportAnalysisResult', '当前生成结果预览区存在');
  includes(SPORT, 'let expandedAnalysisId = null;', '归档默认全部折叠、一次只展开一条');
  includes(SPORT, 'function saveSportAnalysisResult()', '保存为归档记录');
  includes(SPORT, 'function clearSportAnalysisPreview()', '保存后清空大段预览');
  includes(SPORT, 'function bindSportAnalysisArchiveEvents()', '事件委托绑定在列表容器');
  includes(SPORT, "host.addEventListener('click'", '点击委托到列表容器');
  includes(SPORT, 'data-analysis-id', '卡片使用 data-analysis-id 传递 id');
  includes(SPORT, 'data-action="view-analysis"', '查看动作通过 data-action 分发');
  includes(SPORT, 'class="analysis-card-header', '卡片标题支持事件委托');
  includes(SPORT, 'function toggleSportAnalysis(id)', '标题/查看切换内联展开');
  includes(SPORT, 'expandedAnalysisId = expandedAnalysisId === item.id ? null : item.id;', '再次点击收起');
  includes(SPORT, 'console.warn(\'[运动分析] 未找到对应归档记录\'', '找不到 id 时打印实际存储 id 列表');
  includes(SPORT, 'storedIds: archives.map', '诊断日志输出实际存储 id 列表');
  includes(SPORT, 'function stableSportAnalysisId(', '旧记录生成确定性稳定 id');
  includes(SPORT, 'function openSportAnalysisEditModal(id)', '编辑标题与正文');
  includes(SPORT, 'function copySportAnalysis(id)', '复制完整正文');
  includes(SPORT, 'function deleteSportAnalysis(id)', '二次确认删除归档');
  includes(SPORT, 'makeSportAnalysisSummary', '生成内容摘要');
  includes(SPORT, 'loadSportAnalysisData', '兼容旧版最近一次分析结果迁移');
  includes(SPORT, 'Store.write(SPORT_ANALYSIS_KEY, value', '归档通过 Store 持久化并同步云端');
  includes(CSS, '.analysis-card-header', '卡片标题样式存在');
  includes(CSS, '.sport-analysis-result:empty', '保存后预览区不占高度');
  const archiveHTML = SPORT.match(/function renderSportAnalysisArchive\(\)[\s\S]*?\n\}/);
  assert(archiveHTML && !/onclick=/.test(archiveHTML[0]), '归档列表渲染不得依赖内联 onclick');
  const saveFn = SPORT.match(/function saveSportAnalysisResult\(\)[\s\S]*?\n\}/);
  assert(saveFn && /clearSportAnalysisPreview\(\)/.test(saveFn[0])
    && /expandedAnalysisId = null/.test(saveFn[0]), '保存成功后必须折叠预览并重置展开状态');
});

const failed = results.filter(item => !item.ok);
console.log(`\n🏃 运动训练助手测试：${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exit(1);
