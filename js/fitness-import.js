/**
 * 体测成绩「批量录入模板」与导入解析（彻底重构版）
 *
 * 设计原则（对应《国家学生体质健康标准》）：
 *   ① 全量固定表头 —— 导出的模板第一行永远是同一组列，不按年级过滤；
 *      一二年级不需要 50米×8 往返跑 / 1分钟仰卧起坐，老师留空即可。
 *   ② 绝对容错 —— 某个格子空着 / 不是数字 / 取值不合理，
 *      只跳过【那一个字段】，绝不报错、绝不阻断整批导入。
 *   ③ 精准映射 —— 表头中文名 → 内部 testType 一一对应，导入后可直接自动算分。
 *   ④ 【零名单依赖】—— 不再校验"学号/姓名是否在学生名单里"。
 *      每一行的姓名、性别、年级、班级都直接从 Excel 里读，
 *      记录自带这些信息，导入成功即入库，不存在"找不到学生"的错误。
 *
 * 本文件独立于 fitness.js，避免把已经很长的主文件撑爆；
 * 页面里引在 fitness.js 之后（要用到 fitness.js 里的 getFitnessScoringFields 等函数）。
 */
'use strict';

/* ==========================================================================
 * 一、模板列定义（全量固定表头）
 * ========================================================================== */

/** 所有可识别的项目列（含旧模板的立定跳远，老文件照样能导） */
const FITNESS_TEMPLATE_ITEM_KEYS = [
  'height', 'weight', 'vitalCapacity', 'run50', 'sitReach',
  'jumpRope', 'sitUps', 'run50x8', 'standingJump',
];

/**
 * 🆕《国家学生体质健康标准》上报模板：11 列固定表头。
 * 年级/班级不再单独填 —— 由「班级编号」自动解析，忽略原表里的年级/班级列。
 */
const FITNESS_TEMPLATE_COLUMNS = [
  { key: 'classCode', header: '班级编号', role: 'basic' },
  { key: 'studentName', header: '姓名', role: 'basic' },
  { key: 'gender', header: '性别', role: 'basic' },
  { key: 'height', header: '身高', role: 'item' },
  { key: 'weight', header: '体重', role: 'item' },
  { key: 'vitalCapacity', header: '肺活量', role: 'item' },
  { key: 'run50', header: '50米跑', role: 'item' },
  { key: 'sitReach', header: '坐位体前屈', role: 'item' },
  { key: 'jumpRope', header: '一分钟跳绳', role: 'item' },
  { key: 'sitUps', header: '一分钟仰卧起坐', role: 'item' },
  { key: 'run50x8', header: '50米×8往返跑', role: 'item' },
];

/** 新模板里真正要填的项目列（不含旧模板遗留的立定跳远） */
const FITNESS_DOWNLOAD_ITEM_KEYS = FITNESS_TEMPLATE_COLUMNS
  .filter(column => column.role === 'item').map(column => column.key);

/**
 * 表头别名（导入时用来精准识别"老师自己改过的表头"）。
 * 归一化后会去掉括号里的单位，所以"身高(cm)"和"身高"都能认。
 * 老文件里的学号/年级/班级列仍认得，但只要填了「班级编号」就以解析结果为准。
 */
const FITNESS_TEMPLATE_ALIASES = {
  classCode: ['班级编号', '班级代码', '班级编码', '班号'],
  studentId: ['学籍号', '学号', '学生学号', '编号'],
  studentName: ['姓名', '名字', '学生姓名'],
  gender: ['性别'],
  grade: ['年级'],
  class: ['班级', '班次', '所在班级'],
  height: ['身高'],
  weight: ['体重'],
  vitalCapacity: ['肺活量', '最大肺活量'],
  run50: ['50米跑', '五十米跑', '50米', '50米冲刺'],
  sitReach: ['坐位体前屈', '体前屈', '坐位体前屈成绩'],
  jumpRope: ['一分钟跳绳', '1分钟跳绳', '跳绳', '跳绳1分钟'],
  sitUps: ['一分钟仰卧起坐', '1分钟仰卧起坐', '仰卧起坐', '仰卧起坐1分钟'],
  run50x8: ['50米×8往返跑', '50米x8往返跑', '50米8往返跑', '50×8往返跑', '50米×8', '往返跑'],
  standingJump: ['立定跳远'],
  BMI: ['bmi', '身体质量指数', '体质指数'],
};

/* ==========================================================================
 * 二、表头归一化与匹配
 * ========================================================================== */

/** 把表头文字归一化：去单位括号、去空白、乘号统一、全角转小写 */
function normalizeFitnessHeader(text) {
  return String(text ?? '')
    .replace(/[（(][^）)]*[）)]/g, '')     // 去掉括号（连单位一起）
    .replace(/[（(]/g, '')
    .replace(/[）)]/g, '')
    .replace(/[\s\u3000]/g, '')            // 去掉所有空白
    .replace(/[×✕✖*]/g, 'x')              // 各种乘号 → x
    .replace(/[·・]/g, '')
    .toLowerCase();
}

/** 精确匹配表：归一化后的表头 → 内部 key */
function buildFitnessHeaderIndex() {
  const index = new Map();
  Object.entries(FITNESS_TEMPLATE_ALIASES).forEach(([key, aliases]) => {
    aliases.forEach(alias => {
      const normalized = normalizeFitnessHeader(alias);
      if (!normalized) return;
      if (!index.has(normalized)) index.set(normalized, key);
    });
  });
  // 模板自带的标准表头优先（万一别名撞车，标准表头说了算）
  FITNESS_TEMPLATE_COLUMNS.forEach(column => {
    index.set(normalizeFitnessHeader(column.header), column.key);
  });
  return index;
}

/**
 * 把老师表格里的一个表头单元格，映射到内部 key。
 * ① 精确命中 → 直接用；
 * ② 模糊命中（表头里包含某个别名）→ 取【最长】的那个别名，
 *    这样"50米"不会误认成"50米×8往返跑"，"50米×8往返跑"也不会误认成"50米跑"；
 * ③ 认不出来 → 返回 null（这一列直接忽略，不报错）。
 * @returns {string|null}
 */
function matchFitnessHeader(header, index = buildFitnessHeaderIndex()) {
  const text = normalizeFitnessHeader(header);
  if (!text) return null;
  const exact = index.get(text);
  if (exact) return exact;

  let best = null;
  let bestLength = 0;
  let tie = false;
  Object.entries(FITNESS_TEMPLATE_ALIASES).forEach(([key, aliases]) => {
    aliases.forEach(alias => {
      const normalized = normalizeFitnessHeader(alias);
      if (!normalized || !text.includes(normalized)) return;
      if (normalized.length > bestLength) {
        best = key;
        bestLength = normalized.length;
        tie = false;
      } else if (normalized.length === bestLength && best !== key) {
        tie = true;
      }
    });
  });
  return tie ? null : best;
}

/* ==========================================================================
 * 三、数值解析（绝对容错）
 * ========================================================================== */

/**
 * 宽松地把单元格变成数字：
 *   "2100" / "2100ml" / "8.1 秒" / "1,600" / "45个" 都能认；
 *   空、"abc"、"--" → null（跳过这一格，绝不报错）。
 */
function parseFitnessNumber(raw) {
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const cleaned = text.replace(/[,\s，]/g, '').replace(/[^\d.\-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** 计时类项目（成绩统一以「秒」保存），包括国标 50米跑 / 50米×8往返跑及常见中长跑列 */
const FITNESS_TIME_ITEM_KEYS = [
  'run50', 'run50x8', 'run100', 'run200', 'run400', 'run800', 'run1000', 'run1500', 'endurance',
];

function isFitnessTimeItem(testType) {
  const key = String(testType || '');
  return FITNESS_TIME_ITEM_KEYS.includes(key)
    || /^run\d+|endurance|耐力|往返跑|米跑|长跑/i.test(key);
}

/**
 * 计时类项目统一时间解析 → 秒数（禁止用 replace(/[^\d]/g,'') 粗暴提取数字）：
 *   1' 53" / 1'53" / 1′53″ / 1'53 / 1’53” / 1分53秒 / 1分53 → 分钟*60+秒
 *   1:53 / 1：53 / 01:53 → 分:秒；0:01:53 / 00:01:53 → 时:分:秒
 *   纯数字 8.5 / 9.1 / 27 / 153 → 按现有秒数含义，绝不重复乘 60
 *   Excel 时间序列值（num < 1，如 0.00130787 = 1分53秒）→ Math.round(num * 86400)
 *   空值 / 无法识别 → null
 */
function parseTimeToSeconds(raw, options = {}) {
  if (raw === null || raw === undefined) return null;
  const allowExcelFraction = options.excelTimeFraction !== false;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    if (allowExcelFraction && raw > 0 && raw < 1) return Math.round(raw * 86400);
    return raw;
  }
  const text = String(raw).trim();
  if (!text) return null;
  /* 全角数字/冒号/句点归一化，兼容模板里老师手打的全角符号 */
  const normalized = text
    .replace(/[０-９]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/[．。]/g, '.')
    .replace(/[：﹕]/g, ':');
  /* ① 分秒写法：1' 53"、1′53″、1’53”、1'53、1分53秒、1分53 */
  const minSec = normalized.match(/^(\d+)\s*['’′分]\s*(\d+(?:\.\d+)?)\s*(?:["”″秒]?)?$/);
  if (minSec) return Number(minSec[1]) * 60 + Number(minSec[2]);
  const onlyMin = normalized.match(/^(\d+)\s*['’′分]$/);
  if (onlyMin) return Number(onlyMin[1]) * 60;
  /* ② 冒号写法：1:53（分:秒）或 0:01:53（时:分:秒） */
  const colon = normalized.match(/^(\d+)\s*:\s*(\d+)(?:\s*:\s*(\d+(?:\.\d+)?))?$/);
  if (colon) {
    const first = Number(colon[1]);
    const second = Number(colon[2]);
    if (colon[3] !== undefined) return first * 3600 + second * 60 + Number(colon[3]);
    return first * 60 + second;
  }
  /* ③ 纯数字：秒数原样保留；仅 Excel 小于 1 的时间序列值按天换算 */
  const plain = normalized.replace(/[,\s]/g, '').replace(/秒$/, '');
  if (/^\d+(?:\.\d+)?$/.test(plain)) {
    const value = Number(plain);
    if (!Number.isFinite(value)) return null;
    if (allowExcelFraction && value > 0 && value < 1) return Math.round(value * 86400);
    return value;
  }
  return null;
}

/* ==========================================================================
 * 四、从表格行里直接解析学生信息（不查任何名单）
 * ========================================================================== */

/** 性别归一化：数字 1 → 男，2 → 女；同时兼容中文/英文写法 */
function normalizeFitnessGender(text) {
  const value = String(text ?? '').trim().replace(/\.0$/, '');
  if (!value) return '';
  if (/^(男|男性|male|m|boy|1)$/i.test(value)) return '男';
  if (/^(女|女性|female|f|girl|2)$/i.test(value)) return '女';
  return '';
}

const FITNESS_CHINESE_NUMERALS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 数字年级 → 中文年级（一年级 … 六年级） */
function fitnessGradeNumberToText(number) {
  const value = Number(number);
  if (!Number.isFinite(value) || value < 1) return '';
  return FITNESS_CHINESE_NUMERALS[value] ? `${FITNESS_CHINESE_NUMERALS[value]}年级` : `${value}年级`;
}

/** 中文/数字年级 → 年级序号（用于给旧模板预填班级编号） */
function fitnessGradeTextToNumber(text) {
  const value = String(text ?? '').trim();
  const chineseIndex = FITNESS_CHINESE_NUMERALS.indexOf(value.replace(/年级$/, ''));
  if (chineseIndex > 0) return chineseIndex;
  const number = Number(value.replace(/年级$/, ''));
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * 由统计日期（默认今天）推算当前学年起始年：
 * 9 月及以后属于新学年，1-8 月仍属于上一学年。
 * 例：2026-12 → 2026；2027-03 → 2026；2027-10 → 2027。
 */
function fitnessAcademicStartYear(options = {}) {
  const dateValue = options.statisticsDate || options.now;
  if (dateValue) {
    const date = new Date(dateValue);
    if (!Number.isNaN(date.getTime())) {
      return date.getMonth() + 1 >= 9 ? date.getFullYear() : date.getFullYear() - 1;
    }
  }
  if (Number(options.statisticsYear)) return Number(options.statisticsYear);
  const now = new Date();
  return now.getMonth() + 1 >= 9 ? now.getFullYear() : now.getFullYear() - 1;
}

/**
 * 🆕 智能解析「班级编号」并返回诊断信息：前 4 位入学年份，后 2 位班级序号。
 * gradeNum = 当前学年起始年 - 入学年份 + 1（1-6 对应小学一年级至六年级）。
 * 例（2026-12 / 2027-03）：202601 → 一年级1班，202501 → 二年级1班；
 *    2027-10：202601 → 二年级1班，202701 → 一年级1班。
 * @returns {{parsed:({enrollYear:number, classNo:number, grade:string, className:string}|null), warning:string}}
 */
function parseFitnessClassCodeDetailed(raw, options = {}) {
  const text = String(raw ?? '').trim();
  if (!text) return { parsed: null, warning: '' };
  const digits = text.replace(/\D/g, '');
  if (!/^\d{6}$/.test(digits)) {
    return { parsed: null, warning: `班级编号「${text}」不是 6 位数字，无法识别` };
  }
  const enrollYear = Number(digits.slice(0, 4));
  const classNo = Number(digits.slice(4, 6));
  const academicStartYear = fitnessAcademicStartYear(options);
  if (classNo < 1) {
    return { parsed: null, warning: `班级编号「${text}」的班级序号无效（后两位不能为 00）` };
  }
  const gradeNumber = academicStartYear - enrollYear + 1;
  if (gradeNumber < 1 || gradeNumber > 6) {
    return {
      parsed: null,
      warning: `班级编号「${text}」超出当前学年可识别的小学年级范围（当前学年 ${academicStartYear} 起，仅支持一至六年级）`,
    };
  }
  return {
    parsed: { enrollYear, classNo, grade: fitnessGradeNumberToText(gradeNumber), className: `${classNo}班` },
    warning: '',
  };
}

/** 兼容旧签名：仅返回解析结果，无法识别时为 null */
function parseFitnessClassCode(raw, options = {}) {
  return parseFitnessClassCodeDetailed(raw, options).parsed;
}

/** 由旧数据里的年级/班级反推班级编号（模板预填用） */
function fitnessClassCodeFromGradeClass(grade, className, options = {}) {
  const gradeNumber = fitnessGradeTextToNumber(grade);
  const classMatch = String(className ?? '').match(/(\d+)/);
  if (!gradeNumber || !classMatch) return '';
  const academicStartYear = fitnessAcademicStartYear(options);
  const enrollYear = academicStartYear - gradeNumber + 1;
  return `${enrollYear}${String(Number(classMatch[1])).padStart(2, '0')}`;
}

/**
 * 每一行都是"自带的"：姓名、性别、年级、班级直接从 Excel 里读，
 * 系统用「姓名 + 班级 + 年级」算出一个稳定的内部 id（同一个学生多条记录共用一个 id）。
 * 只有【没有姓名】才跳过这一行 —— 其余缺失一律容错。
 */
function resolveFitnessRowStudent(info) {
  const name = String(info?.studentName || '').trim();
  if (!name) return null;
  const gender = normalizeFitnessGender(info?.gender);
  const grade = String(info?.grade || '').trim();
  const className = String(info?.className || '').trim();
  const studentId = typeof DB !== 'undefined' && typeof DB.makeFitnessStudentId === 'function'
    ? DB.makeFitnessStudentId({ name, grade, class: className })
    : `H${name}|${className}|${grade}`;
  return { id: studentId, name, gender, grade, class: className, studentNo: info?.studentId || '' };
}

/* ==========================================================================
 * 五、核心解析（整批导入，绝不因单个字段失败而阻断）
 * ========================================================================== */

/**
 * 在前几行里找出表头行（老师可能在上面加了标题行）。
 * 规则：某一行里能认出 ≥2 个表头（学号/姓名/项目列任意组合）→ 就是表头行。
 */
function detectFitnessHeaderRow(rows, maxScan = 5) {
  const index = buildFitnessHeaderIndex();
  const limit = Math.min(rows.length, maxScan);
  for (let r = 0; r < limit; r += 1) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    let hits = 0;
    row.forEach(cell => { if (matchFitnessHeader(cell, index)) hits += 1; });
    if (hits >= 2) return r;
  }
  return 0;
}

/**
 * 解析整张表 → 待导入的体测记录数组。
 *
 * ⛔ 绝对容错：任何一格为空 / 不是数字 / 不合取值范围，只跳过那一格；
 *    任何一行有问题，只跳过那一行；整批导入绝不失败。
 * ⛔ 零名单依赖：不再校验"这个学生在不在名单里"，每一行自带姓名/性别/年级/班级。
 *
 * @param {Array[]} rows aoa 二维数组（第一行通常是表头）
 * @param {{testDate?:string, semester?:string}} options
 * @returns {{records:Array, warnings:string[], skipped:object, columnMap:Array, headerRowIndex:number}}
 */
function parseFitnessTemplateRows(rows, options = {}) {
  const testDate = options.testDate || '';
  const semester = options.semester || '';
  const classCodeOptions = {
    statisticsDate: options.statisticsDate || testDate,
    now: options.now,
    statisticsYear: options.statisticsYear,
  };
  const index = buildFitnessHeaderIndex();

  const headerRowIndex = detectFitnessHeaderRow(rows);
  const headerRow = Array.isArray(rows[headerRowIndex]) ? rows[headerRowIndex] : [];
  // 每一列对应到哪个内部 key（null = 这一列不认识，直接忽略）
  const columnMap = headerRow.map(cell => matchFitnessHeader(cell, index));

  const records = [];
  const warnings = [];
  const skipped = { emptyCells: 0, invalidCells: 0, unknownStudents: 0, emptyRows: 0, unknownColumns: 0 };
  const itemMeta = {};
  if (typeof DB !== 'undefined' && Array.isArray(DB.FITNESS_ITEMS)) {
    DB.FITNESS_ITEMS.forEach(item => { itemMeta[item.key] = item; });
  }

  columnMap.forEach(key => { if (!key) skipped.unknownColumns += 1; });

  for (let r = headerRowIndex + 1; r < rows.length; r += 1) {
    const row = Array.isArray(rows[r]) ? rows[r] : [];
    const isBlank = !row.length || row.every(cell => String(cell ?? '').trim() === '');
    if (isBlank) { skipped.emptyRows += 1; continue; }

    // ① 先取出这一行的基本信息
    const info = { classCode: '', studentId: '', studentName: '', gender: '', grade: '', className: '' };
    columnMap.forEach((key, col) => {
      if (!key) return;
      const text = String(row[col] ?? '').trim();
      if (key === 'classCode') info.classCode = text;
      else if (key === 'studentId') info.studentId = text;
      else if (key === 'studentName') info.studentName = text;
      else if (key === 'gender') info.gender = text;
      else if (key === 'grade') info.grade = text;
      else if (key === 'class') info.className = text;
    });

    /* 🆕 班级编号优先：前 4 位入学年份 + 后 2 位班级序号，按当前学年动态推算年级。
       只要填了班级编号，就以解析结果为准，并校验与原表年级是否冲突。 */
    if (info.classCode) {
      const { parsed: parsedClass, warning: classWarning } = parseFitnessClassCodeDetailed(info.classCode, classCodeOptions);
      if (parsedClass) {
        const originalGradeNumber = fitnessGradeTextToNumber(info.grade);
        if (originalGradeNumber && originalGradeNumber !== fitnessGradeTextToNumber(parsedClass.grade)) {
          warnings.push(`第${r + 1}行「${info.studentName || '未知'}」原表年级「${info.grade}」与班级编号「${info.classCode}」解析的「${parsedClass.grade}」不一致，已以班级编号为准`);
        }
        info.grade = parsedClass.grade;
        info.className = parsedClass.className;
      } else {
        warnings.push(`第${r + 1}行「${info.studentName || '未知'}」：${classWarning}，已沿用表里的年级/班级`);
      }
    }

    // ② 这一行自带学生信息（没有姓名才跳过）
    const student = resolveFitnessRowStudent(info);
    if (!student) { skipped.emptyRows += 1; continue; }

    if (!student.gender) {
      warnings.push(`第${r + 1}行「${student.name}」：没识别到性别，这条记录照常导入，但不参与国标算分`);
    }
    if (!student.grade) {
      warnings.push(`第${r + 1}行「${student.name}」：缺少年级，不参与国标算分（请填班级编号或年级）`);
    }

    // ③ 逐项目列取值：空 → 直接跳过（绝对容错），其它列照常录入
    let rowRecords = 0;
    columnMap.forEach((key, col) => {
      if (!key) return;
      const isItem = FITNESS_TEMPLATE_ITEM_KEYS.includes(key) || key === 'BMI';
      if (!isItem) return;

      const raw = row[col];
      const rawText = String(raw ?? '').trim();
      if (!rawText) { skipped.emptyCells += 1; return; }     // 空格子 → 只跳过这一项

      const isTimeItem = isFitnessTimeItem(key);
      const value = isTimeItem ? parseTimeToSeconds(raw) : parseFitnessNumber(raw);
      if (value === null) {
        skipped.invalidCells += 1;
        warnings.push(`第${r + 1}行「${student.name}」的${itemMeta[key]?.name || key}："${rawText}" ${isTimeItem ? '不是有效时间或秒数' : '不是数字'}，已跳过这一项`);
        return;
      }
      if (typeof isFitnessValueValid === 'function' && !isFitnessValueValid(value, key)) {
        skipped.invalidCells += 1;
        warnings.push(`第${r + 1}行「${student.name}」的${itemMeta[key]?.name || key}："${rawText}" 取值不合理，已跳过这一项`);
        return;
      }

      const item = itemMeta[key] || { key, name: key, unit: '' };
      const scoring = typeof getFitnessScoringFields === 'function'
        ? getFitnessScoringFields(value, key, student)
        : {};
      records.push({
        studentId: student.id,
        studentNo: student.studentNo,
        studentName: student.name,
        gender: student.gender,
        grade: student.grade,
        class: student.class,
        testType: key,
        testName: item.name,
        unit: item.unit,
        value,
        testDate,
        semester,
        ...scoring,
      });
      rowRecords += 1;
    });

    if (rowRecords === 0) skipped.emptyRows += 1;
  }

  return { records, warnings, skipped, columnMap, headerRowIndex };
}

/* ==========================================================================
 * 六、模板导出
 * ========================================================================== */

/** 当前学期选项（秋 / 春） */
function fitnessSemesterOptions() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const list = month >= 8
    ? [`${year}秋`, `${year + 1}春`]
    : [`${year - 1}秋`, `${year}春`];
  return list;
}

/** 导出范围：年级 / 班级（只影响"预填哪些学生"，不影响表头） */
function getFitnessExportStudents() {
  const grade = document.getElementById('batchExportGrade')?.value || '';
  const className = document.getElementById('batchExportClass')?.value || '';
  // 名单来源：已录入过体测成绩的学生（不再有独立的学生信息表）
  let list = typeof DB !== 'undefined' && typeof DB.getFitnessStudents === 'function'
    ? DB.getFitnessStudents()
    : [];
  if (grade) list = list.filter(student => student.grade === grade);
  if (className) list = list.filter(student => student.class === className);
  return list;
}

/** 下载成绩模板（《国家学生体质健康标准》上报格式：11 列固定表头） */
function downloadTemplate() {
  if (typeof XLSX === 'undefined') {
    showToast('Excel 组件还没加载，请稍后再试', 'error');
    return;
  }
  const students = getFitnessExportStudents();
  const header = FITNESS_TEMPLATE_COLUMNS.map(column => column.header);
  const data = [header];
  students.forEach(student => {
    data.push([
      student.classCode || fitnessClassCodeFromGradeClass(student.grade, student.class),
      student.name || '',
      student.gender || '',
      ...FITNESS_DOWNLOAD_ITEM_KEYS.map(() => ''),   // 8 个项目列留空
    ]);
  });

  const ws = XLSX.utils.aoa_to_sheet(data);
  ws['!cols'] = FITNESS_TEMPLATE_COLUMNS.map(column => ({
    wch: column.key === 'classCode' ? 14 : (column.role === 'basic' ? 12 : 16),
  }));

  // 第二张表：填表说明（老师照着填，别改表头）
  const guide = [
    ['体测成绩上报模板 · 填表说明（国家学生体质健康标准）'],
    [''],
    ['项目', '单位', '说明'],
    ...FITNESS_DOWNLOAD_ITEM_KEYS.map(key => {
      const item = DB.FITNESS_ITEMS.find(entry => entry.key === key);
      const note = (key === 'run50x8' || key === 'sitUps') ? '一年级、二年级可以不填，留空即可' : '';
      return [item?.name || key, item?.unit || '', note];
    }),
    [''],
    ['重要提醒', '', ''],
    ['1', '不要修改第一行的表头文字', '系统按表头识别每一列'],
    ['2', '没测的项目留空就行', '留空的格子会被直接跳过，不影响其它项目导入'],
    ['3', '班级编号必填', '前 4 位是入学年份、后 2 位是班级序号，如 202601 → 一年级1班；202501 → 二年级1班（按当前学年动态推算）。系统会自动忽略原表里的「年级/班级」列'],
    ['4', '性别填 1 或 2', '1 = 男，2 = 女；直接填「男/女」也可以'],
    ['5', '只填数值', '例如肺活量填 2100，不要填 2100ml'],
    ['6', '学籍号可加列', '需要学籍号时可在任意位置加一列「学籍号」，系统会识别并随记录保存'],
  ];
  const guideWs = XLSX.utils.aoa_to_sheet(guide);
  guideWs['!cols'] = [{ wch: 22 }, { wch: 10 }, { wch: 52 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '成绩录入');
  XLSX.utils.book_append_sheet(wb, guideWs, '填表说明');
  const fileName = `体测成绩模板_${new Date().toISOString().slice(0, 10)}.xlsx`;
  XLSX.writeFile(wb, fileName);
  showToast(`模板已下载（${students.length} 名学生已预填，没有名单也可以自己填）`);
}

/* ==========================================================================
 * 七、导入流程（弹窗 → 解析 → 预览 → 入库）
 * ========================================================================== */

/** 待导入的数据（预览阶段暂存，确认后才写库） */
let fitnessBatchPending = { records: [], warnings: [], skipped: {}, rows: [] };

function openBatchImport() {
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const semesters = fitnessSemesterOptions();
  const grades = [...new Set((typeof DB !== 'undefined' && DB.getFitnessStudents ? DB.getFitnessStudents() : [])
    .map(student => student.grade).filter(Boolean))];

  const bodyHTML = `
    <div class="batch-step" id="batchStep1">
      <div class="form-row">
        <div class="form-group">
          <label>测试日期 <span class="required">*</span></label>
          <input class="form-control" type="date" id="batchTestDate" value="${todayStr}">
        </div>
        <div class="form-group">
          <label>学期</label>
          <select class="form-control" id="batchSemester">
            ${semesters.map(value => `<option value="${value}">${value}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label>导出范围 · 年级</label>
          <select class="form-control" id="batchExportGrade" onchange="updateFitnessExportClasses()">
            <option value="">全部年级</option>
            ${grades.map(grade => `<option value="${escapeFitnessHTML(grade)}">${escapeFitnessHTML(grade)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>导出范围 · 班级</label>
          <select class="form-control" id="batchExportClass">
            <option value="">全部班级</option>
          </select>
        </div>
      </div>
      <div style="display:flex;gap:10px;margin-top:20px;">
        <button class="btn btn-secondary" onclick="downloadTemplate()" style="flex:1;">
          <span>📥</span> 下载成绩模板
        </button>
        <button class="btn btn-primary" onclick="triggerUpload()" style="flex:1;">
          <span>📤</span> 上传填好的模板
        </button>
      </div>
      <input type="file" id="batchFileInput" accept=".xlsx,.xls" style="display:none;" onchange="handleFileUpload(event)">
      <div class="fitness-import-guide">
        <strong>怎么用：</strong>
        <ol>
          <li>选好测试日期（整批成绩用同一个日期）</li>
          <li>点「下载成绩模板」——按《国家学生体质健康标准》上报格式固定 11 列</li>
          <li>填 <b>班级编号</b>（如 202601 = 一年级1班，202501 = 二年级1班）；原表里的年级/班级列会被自动忽略</li>
          <li>性别可填 <b>1=男 / 2=女</b>，也可直接填「男/女」；没测的项目直接留空</li>
          <li>点「上传填好的模板」→ 预览确认 → 导入</li>
        </ol>
        <p class="fitness-import-guide-note">
          班级编号前 4 位是入学年份、后 2 位是班级序号；年级按「当前学年起始年 − 入学年份 + 1」自动推算（9 月及以后算新学年）。
          一二年级不需要 <b>50米×8往返跑</b> / <b>1分钟仰卧起坐</b>，留空即可；
          任何一格为空或不是数字，系统都只跳过那一项，其余照常导入。
        </p>
      </div>
    </div>

    <!-- 预览区 -->
    <div class="batch-step" id="batchStep2" style="display:none;">
      <div id="batchPreviewInfo" style="margin-bottom:12px;font-size:14px;"></div>
      <div class="table-wrapper" style="max-height:320px;overflow-y:auto;">
        <table class="data-table">
          <thead><tr><th>姓名</th><th>班级</th><th style="width:52%;">录入明细</th></tr></thead>
          <tbody id="batchPreviewBody"></tbody>
        </table>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;">
        <button class="btn btn-ghost" onclick="backToStep1()">返回修改</button>
        <button class="btn btn-primary" onclick="confirmBatchImport()" style="flex:1;">确认导入</button>
      </div>
    </div>

    <!-- 结果区 -->
    <div class="batch-step" id="batchStep3" style="display:none;">
      <div id="batchResultInfo" style="text-align:center;padding:20px 0;"></div>
    </div>
  `;

  const footerHTML = `<button class="btn btn-ghost" onclick="closeModal(this)">关闭</button>`;
  showModal('批量录入成绩', bodyHTML, footerHTML);
  updateFitnessExportClasses();
}

/** 年级变了 → 班级下拉跟着变（班级字典来自已录入的体测数据） */
function updateFitnessExportClasses() {
  const grade = document.getElementById('batchExportGrade')?.value || '';
  const select = document.getElementById('batchExportClass');
  if (!select) return;
  const classes = [...new Set(
    (typeof DB !== 'undefined' && DB.getFitnessStudents ? DB.getFitnessStudents() : [])
      .filter(student => !grade || student.grade === grade)
      .map(student => student.class)
      .filter(Boolean),
  )];
  select.innerHTML = '<option value="">全部班级</option>'
    + classes.map(name => `<option value="${escapeFitnessHTML(name)}">${escapeFitnessHTML(name)}</option>`).join('');
}

/** 触发文件选择 */
function triggerUpload() {
  const testDate = document.getElementById('batchTestDate')?.value;
  if (!testDate) {
    showToast('请先选择测试日期', 'error');
    return;
  }
  document.getElementById('batchFileInput')?.click();
}

/** 解析上传的文件 */
function handleFileUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  if (typeof XLSX === 'undefined') {
    showToast('Excel 组件还没加载，请稍后再试', 'error');
    return;
  }

  const reader = new FileReader();
  reader.onload = function (e) {
    try {
      const data = new Uint8Array(e.target.result);
      const wb = XLSX.read(data, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

      if (!rows || rows.length < 2) {
        showToast('文件里没有数据行', 'error');
        return;
      }

      const testDate = document.getElementById('batchTestDate')?.value || '';
      const semester = document.getElementById('batchSemester')?.value || '';
      const parsed = parseFitnessTemplateRows(rows, { testDate, semester, statisticsDate: testDate || undefined });

      // 一个字段都没解析出来 → 给出可读的原因（但不"阻断"其它能力）
      if (!parsed.records.length) {
        const reason = parsed.skipped.emptyRows > 0
          ? '没有读到有效成绩（请确认填了姓名，并在模板的国标项目列里填了数值）'
          : '没有读到任何有效成绩（请确认填在模板的国标项目列里）';
        showToast(reason, 'error');
        if (parsed.warnings.length) console.warn('[体测导入] 提示：', parsed.warnings);
        return;
      }

      fitnessBatchPending = parsed;

      // 预览
      document.getElementById('batchStep1').style.display = 'none';
      document.getElementById('batchStep2').style.display = 'block';
      document.getElementById('batchStep3').style.display = 'none';

      const byStudent = new Map();
      parsed.records.forEach(record => {
        if (!byStudent.has(record.studentId)) byStudent.set(record.studentId, []);
        byStudent.get(record.studentId).push(record);
      });

      const skipped = parsed.skipped;
      const skipNote = [
        skipped.emptyCells ? `${skipped.emptyCells} 个空格已跳过` : '',
        skipped.invalidCells ? `${skipped.invalidCells} 个非法值已跳过` : '',
        skipped.emptyRows ? `${skipped.emptyRows} 行没有成绩已跳过` : '',
      ].filter(Boolean).join('，');

      document.getElementById('batchPreviewInfo').innerHTML = `
        共 <strong style="color:var(--primary);">${parsed.records.length}</strong> 条成绩，
        来自 <strong>${byStudent.size}</strong> 名学生${skipNote ? `；${skipNote}` : ''}。
        ${parsed.warnings.length ? `<details style="margin-top:8px;font-size:12px;color:var(--text-secondary);"><summary>查看 ${parsed.warnings.length} 条提示（不影响导入）</summary>`
          + parsed.warnings.map(warning => `<div>${escapeFitnessHTML(warning)}</div>`).join('') + '</details>' : ''}
      `;

      document.getElementById('batchPreviewBody').innerHTML = [...byStudent.entries()].map(([, list]) => `
        <tr>
          <td><strong>${escapeFitnessHTML(list[0].studentName)}</strong></td>
          <td>${escapeFitnessHTML(list[0].grade || '')}${escapeFitnessHTML(list[0].class || '')}</td>
          <td>${list.map(record => `
            <span class="fitness-import-chip">
              <b>${escapeFitnessHTML(record.testName)}</b>
              ${record.value}${escapeFitnessHTML(record.unit || '')}
              ${record.score !== null && record.score !== undefined
                ? `<span class="badge ${escapeFitnessHTML(record.gradeClass || '')}">${escapeFitnessHTML(record.score)}${record.scoreBonus ? `+${record.scoreBonus}` : ''} ${escapeFitnessHTML(record.gradeLevel || '')}</span>`
                : ''}
            </span>`).join('')}
          </td>
        </tr>
      `).join('');
    } catch (error) {
      console.error('[体测导入] 解析失败', error);
      showToast(`文件解析失败：${error.message}`, 'error');
    }
  };
  reader.readAsArrayBuffer(file);
}

/** 返回第一步 */
function backToStep1() {
  const step1 = document.getElementById('batchStep1');
  const step2 = document.getElementById('batchStep2');
  const step3 = document.getElementById('batchStep3');
  if (step1) step1.style.display = 'block';
  if (step2) step2.style.display = 'none';
  if (step3) step3.style.display = 'none';
  const input = document.getElementById('batchFileInput');
  if (input) input.value = '';
}

/** 确认导入（一次写库，别一条一条写） */
function confirmBatchImport() {
  const records = fitnessBatchPending.records || [];
  if (!records.length) {
    showToast('没有可导入的数据', 'error');
    return;
  }
  const now = new Date().toISOString();
  const stamped = records.map(record => ({
    ...record,
    id: record.id || newFitnessRecordId(),
    createdAt: record.createdAt || now,
  }));
  const existing = DB.getFitnessRecords();
  DB.saveFitnessRecords([...existing, ...stamped]);

  const studentCount = new Set(stamped.map(record => record.studentId)).size;

  document.getElementById('batchStep1').style.display = 'none';
  document.getElementById('batchStep2').style.display = 'none';
  document.getElementById('batchStep3').style.display = 'block';

  const skipped = fitnessBatchPending.skipped || {};
  const skipNote = [
    skipped.emptyCells ? `${skipped.emptyCells} 个空格已跳过` : '',
    skipped.invalidCells ? `${skipped.invalidCells} 个非法值已跳过` : '',
    skipped.emptyRows ? `${skipped.emptyRows} 行没有成绩已跳过` : '',
  ].filter(Boolean).join('，');

  document.getElementById('batchResultInfo').innerHTML = `
    <div style="font-size:48px;margin-bottom:8px;">✅</div>
    <h3 style="font-size:18px;font-weight:700;">导入完成</h3>
    <p style="color:var(--text-secondary);margin-top:4px;">
      成功导入 <strong style="color:var(--primary);">${stamped.length}</strong> 条成绩（${studentCount} 名学生）
    </p>
    ${skipNote ? `<p style="color:var(--text-secondary);font-size:13px;margin-top:6px;">${skipNote}</p>` : ''}
  `;

  refreshFitnessDataViews();
  fitnessBatchPending = { records: [], warnings: [], skipped: {}, rows: [] };
  showToast(`成功导入 ${stamped.length} 条成绩`);
}
