/**
 * 体测成绩批量导入（《国家学生体质健康标准》上报格式）回归测试
 * node tests/fitness-import-smoke.mjs 直接跑
 *
 * 覆盖：
 *   ① 11 列固定上报表头（班级编号 + 8 个项目）；
 *   ② 班级编号按当前学年动态推算（2026-12：202601 → 一年级1班 / 202501 → 二年级1班），且覆盖原表年级/班级列；
 *   ③ 性别代码 1→男、2→女，同时兼容中文；
 *   ④ 绝对容错 + 零名单依赖；
 *   ⑤ 给定 CSV 的 8 个项目字段精准映射到内部 testType。
 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT_SOURCE = fs.readFileSync(path.join(ROOT, 'js/fitness-import.js'), 'utf8');
const DATA_SOURCE = fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8');

const results = [];
async function test(name, fn) {
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('用例超时')), 4000));
  try {
    await Promise.race([fn(), timeout]);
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
function deepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${message}\n     期望 ${b}\n     实际 ${a}`);
}

/* ------------------------------ 沙箱 ------------------------------ */

const ITEM_META = {
  height: { key: 'height', name: '身高', unit: '厘米', icon: '📏' },
  weight: { key: 'weight', name: '体重', unit: '公斤', icon: '⚖️' },
  BMI: { key: 'BMI', name: '身体质量指数', unit: '', icon: '⚖️' },
  run50: { key: 'run50', name: '50米跑', unit: '秒', icon: '🏃' },
  sitReach: { key: 'sitReach', name: '坐位体前屈', unit: '厘米', icon: '🤸' },
  jumpRope: { key: 'jumpRope', name: '1分钟跳绳', unit: '个', icon: '🪢' },
  vitalCapacity: { key: 'vitalCapacity', name: '肺活量', unit: '毫升', icon: '💨' },
  sitUps: { key: 'sitUps', name: '1分钟仰卧起坐', unit: '个', icon: '💪' },
  run50x8: { key: 'run50x8', name: '50米×8往返跑', unit: '秒', icon: '🏃' },
  standingJump: { key: 'standingJump', name: '立定跳远', unit: '厘米', icon: '🦘' },
};

function createEnv(options = {}) {
  const storeData = { pe_fitness_records: [] };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    document: { getElementById: () => null },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    setTimeout, clearTimeout,
    showToast: () => {},
    escapeFitnessHTML: text => String(text ?? ''),
    isFitnessValueValid: (value, testType) => Number.isFinite(value) && (testType === 'sitReach' || value > 0),
    getFitnessScoringFields: (value, testType, student) => ({
      gradeLevel: `等级-${testType}`,
      gradeClass: 'badge-info',
      score: Number.isFinite(value) ? 100 : null,
      scoreBonus: 0,
      standardVersion: '2014年修订版',
      _student: student?.id,
    }),
    Store: {
      read: (key, fallback) => (key in storeData ? storeData[key] : fallback),
      write: () => {},
      onReady: () => () => {},
    },
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);

  new vm.Script(DATA_SOURCE, { filename: 'js/data.js' }).runInContext(ctx);
  new vm.Script(`${IMPORT_SOURCE}\n;globalThis.__api = {
    FITNESS_TEMPLATE_COLUMNS, FITNESS_TEMPLATE_ITEM_KEYS, FITNESS_DOWNLOAD_ITEM_KEYS,
    normalizeFitnessHeader, matchFitnessHeader, parseFitnessNumber, parseTimeToSeconds,
    isFitnessTimeItem, normalizeFitnessGender,
    parseFitnessClassCode, parseFitnessClassCodeDetailed, fitnessAcademicStartYear,
    fitnessGradeNumberToText, fitnessClassCodeFromGradeClass,
    resolveFitnessRowStudent, detectFitnessHeaderRow, parseFitnessTemplateRows,
    DB,
  };`, { filename: 'js/fitness-import.js' }).runInContext(ctx);
  return sandbox.__api;
}

const API = createEnv();
const HEADER = API.FITNESS_TEMPLATE_COLUMNS.map(column => column.header);
const PARSE_OPTIONS = { testDate: '2026-11-30', semester: '2026秋', statisticsYear: 2026 };

function idOf(name, className, grade) {
  return API.DB.makeFitnessStudentId({ name, grade, class: className });
}
function row(name, gender, items = [], classCode = '') {
  return [classCode, name, gender, ...items];
}

/* ------------------------------ 用例 ------------------------------ */

console.log('\n🧪 体测批量导入（国标上报格式 + 班级编号 + 性别代码）回归测试\n');

await test('① 模板表头 = 国标上报 11 列，顺序固定', () => {
  deepEqual(HEADER, [
    '班级编号', '姓名', '性别', '身高', '体重', '肺活量', '50米跑',
    '坐位体前屈', '一分钟跳绳', '一分钟仰卧起坐', '50米×8往返跑',
  ], '模板第一行必须是这 11 列');
  equal(HEADER.includes('年级'), false, '不再单独输出年级列');
  equal(HEADER.includes('班级'), false, '不再单独输出班级列');
  equal(HEADER.includes('学籍号'), false, '模板不强制输出学籍号列');
});

await test('② 可识别项目仍含旧版立定跳远；新模板只下载 8 个项目列', () => {
  deepEqual(API.FITNESS_TEMPLATE_ITEM_KEYS,
    ['height', 'weight', 'vitalCapacity', 'run50', 'sitReach', 'jumpRope', 'sitUps', 'run50x8', 'standingJump'],
    '老文件里的立定跳远照样能导');
  deepEqual(API.FITNESS_DOWNLOAD_ITEM_KEYS,
    ['height', 'weight', 'vitalCapacity', 'run50', 'sitReach', 'jumpRope', 'sitUps', 'run50x8'],
    '新模板只输出国标上报的 8 个项目');
});

await test('③ 新上报表头精准映射到内部 testType', () => {
  const expected = {
    '班级编号': 'classCode', '学籍号': 'studentId', '姓名': 'studentName', '性别': 'gender',
    '身高': 'height', '体重': 'weight', '肺活量': 'vitalCapacity',
    '50米跑': 'run50', '坐位体前屈': 'sitReach', '一分钟跳绳': 'jumpRope',
    '一分钟仰卧起坐': 'sitUps', '50米×8往返跑': 'run50x8',
  };
  Object.entries(expected).forEach(([header, key]) => {
    equal(API.matchFitnessHeader(header), key, `表头「${header}」应映射到 ${key}`);
  });
});

await test('④ 表头容错：单位 / 旧写法 / 乘号都能认', () => {
  equal(API.matchFitnessHeader('身高（CM）'), 'height', '带单位括号');
  equal(API.matchFitnessHeader('50米×8 往返跑'), 'run50x8', '带空格的乘号写法');
  equal(API.matchFitnessHeader('50米x8往返跑'), 'run50x8', '半角 x 写法');
  equal(API.matchFitnessHeader('1分钟仰卧起坐'), 'sitUps', '阿拉伯数字 1 分钟');
  equal(API.matchFitnessHeader('完全不认识的列'), null, '认不出的列忽略');
});

await test('⑤ 数值容错：带单位 / 千分位 / 非数字 / 空', () => {
  equal(API.parseFitnessNumber('2100'), 2100, '纯数字');
  equal(API.parseFitnessNumber('2100ml'), 2100, '带单位');
  equal(API.parseFitnessNumber('1,600'), 1600, '千分位');
  equal(API.parseFitnessNumber(''), null, '空 → null');
  equal(API.parseFitnessNumber('abc'), null, '非数字 → null');
  equal(API.parseFitnessNumber('-3.5'), -3.5, '坐位体前屈可为负');
});

await test('⑥ 班级编号解析（按当前学年动态推算）：202601→一年级1班，202501→二年级1班', () => {
  const dec2026 = { now: new Date('2026-12-22T12:00:00') };
  equal(API.fitnessAcademicStartYear(dec2026), 2026, '2026-12 属 2026 学年');
  const a = API.parseFitnessClassCode('202601', dec2026);
  deepEqual(a, { enrollYear: 2026, classNo: 1, grade: '一年级', className: '1班' }, '202601');
  const b = API.parseFitnessClassCode(202501, dec2026);
  deepEqual(b, { enrollYear: 2025, classNo: 1, grade: '二年级', className: '1班' }, '202501（数字单元格）');
  const c = API.parseFitnessClassCode('202402', dec2026);
  deepEqual(c, { enrollYear: 2024, classNo: 2, grade: '三年级', className: '2班' }, '202402');
  equal(API.parseFitnessClassCode('abc', dec2026), null, '非 6 位数字返回 null');
  equal(API.fitnessGradeNumberToText(1), '一年级', '年级中文规范化');
});

await test('⑥-b 跨学年动态推算：2026-12 / 2027-03 / 2027-10', () => {
  const cases = [
    ['2026-12-22', 2026, '202601', '一年级', '202501', '二年级'],
    ['2027-03-15', 2026, '202601', '一年级', '202501', '二年级'],
    ['2027-10-01', 2027, '202601', '二年级', '202701', '一年级'],
  ];
  cases.forEach(([date, startYear, codeA, gradeA, codeB, gradeB]) => {
    const opts = { now: new Date(`${date}T12:00:00`) };
    equal(API.fitnessAcademicStartYear(opts), startYear, `${date} 学年起始年应为 ${startYear}`);
    equal(API.parseFitnessClassCode(codeA, opts)?.grade, gradeA, `${date} ${codeA} → ${gradeA}`);
    equal(API.parseFitnessClassCode(codeB, opts)?.grade, gradeB, `${date} ${codeB} → ${gradeB}`);
  });
});

await test('⑥-c 无效编号给出明确警告，不再静默吞掉', () => {
  const opts = { now: new Date('2026-12-22T12:00:00') };
  const outOfRange = API.parseFitnessClassCodeDetailed('202001', opts);
  equal(outOfRange.parsed, null, '超出小学范围返回 null');
  assert(outOfRange.warning.includes('超出当前学年可识别的小学年级范围'), '给出超范围警告');
  const future = API.parseFitnessClassCodeDetailed('202701', opts);
  equal(future.parsed, null, '未到入学年份返回 null');
  assert(future.warning.includes('超出当前学年可识别的小学年级范围'), '给出未入学警告');
  const zeroClass = API.parseFitnessClassCodeDetailed('202600', opts);
  equal(zeroClass.parsed, null, '00 班级号返回 null');
  assert(zeroClass.warning.includes('班级序号无效'), '给出班级序号警告');
  const badFormat = API.parseFitnessClassCodeDetailed('abc', opts);
  assert(badFormat.warning.includes('6 位数字'), '给出格式警告');
});

await test('⑦ 性别代码：1→男，2→女，同时兼容中文', () => {
  equal(API.normalizeFitnessGender('1'), '男', '1 = 男');
  equal(API.normalizeFitnessGender(2), '女', '2 = 女');
  equal(API.normalizeFitnessGender('男'), '男', '中文男');
  equal(API.normalizeFitnessGender('女'), '女', '中文女');
  equal(API.normalizeFitnessGender('未知'), '', '认不出留空');
});

await test('⑧ 班级编号覆盖原表的「年级/班级」列并提示冲突', () => {
  const header = [...HEADER, '年级', '班级'];
  const rows = [header, ['202402', '王五', '1', 140, 35, 2500, 7.8, 12, 150, 45, 92.5, '七年级', '九9班']];
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  equal(parsed.records.length, 8, '8 个项目全部导入');
  equal(parsed.records[0].grade, '三年级', '年级被班级编号覆盖');
  equal(parsed.records[0].class, '2班', '班级被班级编号覆盖');
  equal(parsed.records[0].gender, '男', '性别代码已转换');
  assert(parsed.warnings.some(message => message.includes('不一致')), '原表年级与班级编号冲突时给出提示');
});

await test('⑨ 【给定 CSV】张三=一年级1班/男，李四=三年级2班/女，8 项成绩精准映射', () => {
  const rows = [
    '班级编号,姓名,性别,身高,体重,肺活量,50米跑,坐位体前屈,一分钟跳绳',
    '202601,张三,1,175,70,5040,6.7,10.5,180',
    '202402,李四,2,150,42,2250,9.3,12.0,120',
  ].map(line => line.split(','));
  // 用真实 CSV 表头（只有 9 列）走同一套表头识别
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  equal(parsed.records.length, 12, '张三 6 项 + 李四 6 项 = 12 条（CSV 含 6 个项目列）');

  const zhang = parsed.records.filter(record => record.studentName === '张三');
  const li = parsed.records.filter(record => record.studentName === '李四');
  equal(zhang[0].grade, '一年级', '张三年级');
  equal(zhang[0].class, '1班', '张三班级');
  equal(zhang[0].gender, '男', '张三性别');
  equal(li[0].grade, '三年级', '李四年级');
  equal(li[0].class, '2班', '李四班级');
  equal(li[0].gender, '女', '李四性别');

  const byType = Object.fromEntries(zhang.map(record => [record.testType, record.value]));
  deepEqual(byType, {
    height: 175, weight: 70, vitalCapacity: 5040,
    run50: 6.7, sitReach: 10.5, jumpRope: 180,
  }, '张三 6 个字段值与 testType 一一对应');
  const liByType = Object.fromEntries(li.map(record => [record.testType, record.value]));
  deepEqual(liByType, {
    height: 150, weight: 42, vitalCapacity: 2250,
    run50: 9.3, sitReach: 12, jumpRope: 120,
  }, '李四 6 个字段值与 testType 一一对应');

  equal(zhang[0].studentId, idOf('张三', '1班', '一年级'), '张三内部 id 按解析结果生成');
  equal(li[0].studentId, idOf('李四', '2班', '三年级'), '李四内部 id 按解析结果生成');
  assert(zhang.every(record => record.score !== undefined), '算分字段齐全，可直接入库');
});

await test('⑩ 空格子只跳过那一项，其余照常录入', () => {
  const rows = [HEADER, row('张三', '1', [120.5, '', '', 9.1, '', '', '', ''], '202501')];
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  deepEqual(parsed.records.map(record => record.testType), ['height', 'run50'], '只录入有值的两项');
  equal(parsed.skipped.emptyCells, 6, '6 个空格被跳过');
  equal(parsed.warnings.length, 0, '空格不产生警告');
});

await test('⑪ 非法值只跳过那一项，不阻断整批', () => {
  const rows = [
    HEADER,
    row('张三', '1', ['abc', 25.4, '', 8.9, '', '', '', ''], '202501'),
    row('李四', '2', [118, '', '', 9.5, '', '', '', ''], '202302'),
  ];
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  deepEqual(parsed.records.map(record => record.testType), ['weight', 'run50', 'height', 'run50'], '非法项跳过');
  equal(parsed.skipped.invalidCells, 1, '记为 1 个非法值');
  assert(parsed.warnings.length >= 1, '给出提示但不阻断');
});

await test('⑫ 没填的仰卧起坐/往返跑不会被凭空造出来', () => {
  const rows = [
    HEADER,
    row('张三', '1', [121, 22.5, 1500, 9.3, 5.2, 60, '', ''], '202501'),
  ];
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  deepEqual(parsed.records.map(record => record.testType),
    ['height', 'weight', 'vitalCapacity', 'run50', 'sitReach', 'jumpRope'], '只录 6 项');
});

await test('⑬ 整行项目全空 → 不产生记录', () => {
  const rows = [HEADER, row('张三', '1', ['', '', '', '', '', '', '', ''], '202501')];
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  equal(parsed.records.length, 0, '没有任何成绩就不入库');
});

await test('⑭ 表头行不在第一行也能找到', () => {
  const rows = [
    ['五年级体测成绩汇总表', '', ''],
    HEADER,
    row('王五', '男', [140, 35, 2500, 7.8, 12, 150, 45, 92.5], '202302'),
  ];
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  equal(parsed.headerRowIndex, 1, '识别出第 2 行是表头');
  equal(parsed.records.length, 8, '8 项全部录入');
});

await test('⑮ 学籍号列被识别并随记录保存', () => {
  const header = [HEADER[0], '学籍号', ...HEADER.slice(1)];
  const rows = [header, ['202501', 'G202501001', '张三', '1', 175, '', '', '', '', '', '', '', '']];
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  equal(parsed.records[0].studentNo, 'G202501001', '学籍号进入记录，便于云端映射');
});

await test('⑯ 旧模板（年级/班级列，无班级编号）仍能导入', () => {
  const header = ['姓名', '性别', '年级', '班级', '身高', '体重', '肺活量', '50米跑', '坐位体前屈', '1分钟跳绳', '1分钟仰卧起坐', '50米×8往返跑', '立定跳远'];
  const rows = [header, ['老同学', '女', '六年级', '六3班', 155, 45, 2600, 8.2, 13.5, 150, 45, 110, 195]];
  const parsed = API.parseFitnessTemplateRows(rows, PARSE_OPTIONS);
  equal(parsed.records.length, 9, '旧模板 9 项照常导入');
  equal(parsed.records[0].grade, '六年级', '旧年级列保留');
  equal(parsed.records[0].class, '六3班', '旧班级列保留');
});

await test('⑰ 模板预填：由旧年级/班级反推班级编号', () => {
  const opts = { now: new Date('2026-12-22T12:00:00') };
  equal(API.fitnessClassCodeFromGradeClass('一年级', '1班', opts), '202601', '一年级1班 → 202601');
  equal(API.fitnessClassCodeFromGradeClass('三年级', '2班', opts), '202402', '三年级2班 → 202402');
});

await test('⑱ 算分字段齐全、学期/日期正确', () => {
  const parsed = API.parseFitnessTemplateRows(
    [HEADER, row('王五', '1', [140, 35, 2500, 7.8, 12, 150, 45, 92.5], '202302')], PARSE_OPTIONS);
  const record = parsed.records[0];
  ['gradeLevel', 'gradeClass', 'score', 'scoreBonus', 'standardVersion'].forEach(field => {
    assert(record[field] !== undefined, `缺少算分字段 ${field}`);
  });
  equal(record.testDate, '2026-11-30', '测试日期正确');
  equal(record.semester, '2026秋', '学期正确');
});

await test('⑲ 导入 202601：自动回填一年级、参与国标算分、无无法识别/缺年级警告', () => {
  const opts = { testDate: '2026-12-22', semester: '2026秋', now: new Date('2026-12-22T12:00:00') };
  const rows = [HEADER, row('赵六', '1', [125, 24, 1800, 9.5, 6, 120, '', ''], '202601')];
  const parsed = API.parseFitnessTemplateRows(rows, opts);
  equal(parsed.records.length, 6, '6 项成绩全部导入');
  assert(parsed.records.every(record => record.grade === '一年级'), '所有记录 grade 自动回填为一年级');
  assert(parsed.records.every(record => record.class === '1班'), '班级回填为 1班');
  assert(!parsed.warnings.some(message => /无法识别|缺少年级|没填年级/.test(message)),
    '不再出现无法识别/缺少年级警告');
  const run50 = parsed.records.find(record => record.testType === 'run50');
  equal(run50.score, 100, '导入记录写入国标得分');
  equal(run50._student, idOf('赵六', '1班', '一年级'), '评分上下文使用解析后的年级');
  const nationalScore = API.DB.getFitnessScore(run50.value, 'run50', '男', run50.grade);
  assert(nationalScore && typeof nationalScore.score === 'number', '真实国标评分表按回填年级算分');

  const invalidRows = [HEADER, row('钱七', '1', [125, '', '', '', '', '', '', ''], '202001')];
  const invalidParsed = API.parseFitnessTemplateRows(invalidRows, opts);
  assert(invalidParsed.warnings.some(message => message.includes('超出当前学年可识别的小学年级范围')),
    '真正无效编号仍给出明确警告');
  assert(invalidParsed.warnings.some(message => message.includes('缺少年级')),
    '既无年级又无法解析时才提示缺少年级');
});

await test('⑳ 统一时间解析 parseTimeToSeconds：分秒/冒号/纯数字/Excel 时间序列值', () => {
  const cases = [
    ["1' 53\"", 113], ["1'54\"", 114], ["2' 02\"", 122], ["2'20\"", 140],
    ['1′53″', 113], ['1’53”', 113], ['1分53秒', 113], ['1分53', 113], ["1'53", 113],
    ['1:53', 113], ['1：53', 113], ['01:53', 113],
    ['0:01:53', 113], ['00:01:53', 113], ['1:53:20', 6800],
    ['8.5', 8.5], ['27', 27], ['153', 153],
    ['１\' ５３"', 113], ['', null], ['   ', null], ['abc', null],
  ];
  cases.forEach(([raw, expected]) => {
    equal(API.parseTimeToSeconds(raw), expected, `parseTimeToSeconds(${JSON.stringify(raw)}) → ${expected}`);
  });
  equal(API.parseTimeToSeconds(9.1), 9.1, '普通小数 9.1 不误转');
  equal(API.parseTimeToSeconds(0.00130787), 113, 'Excel 时间序列 0.00130787 → 113 秒');
  equal(API.parseTimeToSeconds(0.00130787, { excelTimeFraction: false }), 0.00130787, '可关闭 Excel 序列换算');

  assert(API.isFitnessTimeItem('run50') && API.isFitnessTimeItem('run50x8')
    && API.isFitnessTimeItem('run800') && API.isFitnessTimeItem('run1000')
    && API.isFitnessTimeItem('endurance'), '所有计时类项目走 parseTimeToSeconds');
  assert(!API.isFitnessTimeItem('jumpRope') && !API.isFitnessTimeItem('sitUps')
    && !API.isFitnessTimeItem('standingJump') && !API.isFitnessTimeItem('vitalCapacity'),
    '田赛/计数类不走时间解析');
  equal(API.parseFitnessNumber('8.5'), 8.5, '田赛/计数类仍按数值解析');
});

await test('㉑ 导入 50×8 分秒格式：存 113 秒而非 153 秒，国标得分与总分同步修正', () => {
  const opts = { testDate: '2026-12-22', semester: '2026秋', now: new Date('2026-12-22T12:00:00') };
  const rows = [HEADER, row('孙七', '1', [140, 35, 2500, 8.5, 12, 150, '', "1' 53\""], '202201')];
  const parsed = API.parseFitnessTemplateRows(rows, opts);
  const run50x8 = parsed.records.find(record => record.testType === 'run50x8');
  assert(run50x8, '50×8 往返跑应成功导入');
  equal(run50x8.value, 113, "1' 53\" 应解析为 113 秒，而不是 153 秒");
  equal(run50x8.grade, '五年级', '50×8 记录带正确年级用于国标算分');
  equal(parsed.records.find(record => record.testType === 'run50').value, 8.5, '50米短跑 8.5 秒不被误转');
  const correctScore = API.DB.getFitnessScore(113, 'run50x8', '男', '五年级');
  const wrongScore = API.DB.getFitnessScore(153, 'run50x8', '男', '五年级');
  assert(correctScore && wrongScore && correctScore.score > wrongScore.score,
    '按 113 秒算分高于误判成 153 秒，总分同步修正');
  assert(!parsed.warnings.some(message => message.includes('不是有效时间或秒数')),
    '分秒格式不再产生解析警告');

  const colonRows = [HEADER, row('周八', '1', [140, 35, 2500, 8.5, 12, 150, 40, '0:01:53'], '202201')];
  const colonParsed = API.parseFitnessTemplateRows(colonRows, opts);
  equal(colonParsed.records.find(record => record.testType === 'run50x8').value, 113,
    '0:01:53 导入后同样为 113 秒');
});

const failed = results.filter(item => !item.ok);
console.log(`\n${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} 通过\n`);
if (failed.length) process.exit(1);
