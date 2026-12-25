/**
 * 数据读写（服务端专用）：Supabase / CloudBase PostgreSQL 双后端
 *
 * 环境变量优先级：
 *   SUPABASE_URL + SUPABASE_SERVICE_KEY / SUPABASE_ANON_KEY  → Supabase
 *   CLOUDBASE_ENV_ID + CLOUDBASE_SERVICE_KEY / *_PUBLISHABLE_KEY → CloudBase（可选兜底）
 *
 * 文件名保留 supabase.js 只为兼容现有 import；业务调用方式完全不变。
 * 本地 server.js 与 Vercel api/data.js 共用本模块，浏览器只与 /api/data 通信。
 */
const { createRestClient, resolveEnvDBConfig, normalizeDBConfig } = require('./cloudbase-rest.js');
const {
  STORE_SCHEMA, STORE_KEYS, MEET_DATA_KEYS, RETIRED_CLOUD_KEYS,
} = require('./store-schema.js');

/** 已退役云端键占用的表名：不管谁把键重新注册回 schema，这些表都不许再 SELECT */
const RETIRED_TABLES = new Set(Object.values(RETIRED_CLOUD_KEYS).map(item => item.table));
/**
 * 整表清理用的哨兵值。PostgREST 的 DELETE 必须带过滤条件才稳，
 * 用 neq('id', 哨兵) 命中全部真实行（id 是 text 主键，不可能等于这个哨兵）。
 */
const RETIRED_PURGE_SENTINEL = '__retired_purge_sentinel__';

/**
 * 🌐 全站统一版本元数据（独立于业务 payload，避免污染数组/标量/具名列结构）。
 * 存在 app_settings 表里 id = 'pe_store_meta_v1' 的一行，data 形如：
 *   { [key]: { rev, updatedAt, deviceId, deletedIds: string[], clearedAt: number } }
 * 随 GET /api/data 下发给前端（result.meta），写前由后端仲裁、写后更新。
 */
const META_KEY = 'pe_store_meta_v1';
const META_TABLE = 'app_settings';

let cachedClient = null;
let cachedKeySource = '';
/** 清空大表专用客户端：GET（分页取 id）也用写操作超时，避免 8 秒把清空流程掐断 */
let cachedClearClient = null;
let cachedClearKeySource = '';

/**
 * 退役键清理的硬超时：清理发生在 readAllData() 的【最前面】，
 * 绝不能因为一次卡住的 DELETE 反过来把「本来就嫌慢的启动」再拖 30 秒。
 * 超时就放弃本次清理（下次同步再试），读取流程照常继续。
 */
const RETIRED_CLEANUP_TIMEOUT_MS = Number(process.env.SUPABASE_RETIRED_CLEANUP_TIMEOUT_MS) || 5000;

/**
 * ⏱ 读取超时与写入超时彻底分开。
 * Vercel Serverless 冷启动首次连 Supabase 连接池常常要 10 秒以上，
 * 旧的 8 秒单表超时会把「首连慢」误判成「数据库挂了」，再叠加 12 秒总预算直接熔断。
 * 现在读取给到 15 秒 / 30 秒，写入仍维持 30 秒不变（大 payload upsert 用）。
 */
const READ_TIMEOUT_MS = Number(process.env.SUPABASE_READ_TIMEOUT_MS) || 15000;
const WRITE_TIMEOUT_MS = Number(process.env.SUPABASE_WRITE_TIMEOUT_MS) || 30000;
/** 单表耗时超过它就打印「疑似慢表」告警 */
const SLOW_TABLE_MS = Number(process.env.SUPABASE_SLOW_TABLE_MS) || 3000;
/** 单表最大读取行数：0 = 不限制（默认绝不悄悄丢数据）；排障时可配 SUPABASE_READ_LIMIT=200 */
const READ_ROW_LIMIT = Number(process.env.SUPABASE_READ_LIMIT || 0);
/**
 * 🚨 PostgREST / Supabase 的 .select() 单次最多返回 1000 行（可通过 max_rows 配置改）。
 * 体测 4735 条被悄悄截成 1000 条就是这么来的。默认按 1000 行一页循环拉，
 * 且以「某一页返回 0 行」为结束条件（兼容服务端把 max_rows 配得更小的情况）。
 */
const READ_PAGE_SIZE = Math.max(1, Number(process.env.SUPABASE_READ_PAGE_SIZE || 1000));
const MAX_READ_PAGES = 10000;
/** 超时表自动跳过：默认关闭，避免静默丢数据；配 SUPABASE_AUTO_SKIP_SLOW=1 开启 */
const AUTO_SKIP_SLOW = String(process.env.SUPABASE_AUTO_SKIP_SLOW || '').trim() === '1';
/** 本进程内被判为「超时慢表」而临时跳过的表名（重启进程即重置） */
const autoSkippedTables = new Set();
/**
 * 🌐 分级熔断：冷启动首连慢 ≠ 数据库不可达。
 * 单表失败只记 errors、继续读其它表；只有【连续 3 张表超时】或【总读取预算耗尽】才打开熔断。
 * 另外设 50 秒硬止损（api/data.js maxDuration=60s），避免真断网时被平台直接掐断成 502。
 */
const READ_TOTAL_BUDGET_MS = Number(process.env.SUPABASE_READ_TOTAL_BUDGET_MS) || 30000;
const READ_HARD_STOP_MS = Number(process.env.SUPABASE_READ_HARD_STOP_MS) || 50000;
const MAX_CONSECUTIVE_TIMEOUTS = 3;
/** 冷启动第一次读取失败后的重试间隔（300–500ms），只重试一次 */
const COLD_START_RETRY_DELAY_MS = Number(process.env.SUPABASE_COLD_START_RETRY_DELAY_MS) || 400;
/** 启动读取并发上限：避免冷启动一次打满 Supabase 连接池 */
const READ_CONCURRENCY = Math.max(1, Math.min(4, Number(process.env.SUPABASE_READ_CONCURRENCY) || 3));

/**
 * 启动阶段优先读的核心表：体测（学生名册由它派生）、教案、校队训练、考勤。
 * pe_students 已彻底退役，不再有对应表；其余表挪到第二次「补齐」请求，
 * 避免冷启动时一次性占用整个 Supabase 连接池。
 */
const CORE_READ_KEYS = [
  'pe_fitness_records', 'pe_lesson_plans', 'pe_team_training_v1', 'pe_attendance',
  // 首页首屏就要用：放进 core，避免 rest 阶段补拉失败导致课表一直空白
  'pe_schedule_v1', 'pe_week_mode',
  // 知识库 / 多赛事运动会版本仲裁必须在首轮同步就拿到云端 rev，绝不能等 rest 阶段才裁决旧浏览器快照
  'pe_sports_kb_v1', 'pe_sports_meet_v1',
  // 运动会关联键（项目库 / 模板配置 / 标题）与主数据同批首轮拉取，避免 rest 失败时短时用旧值
  'pe_sports_meet_events_v1', 'pe_meet_template_config_v1', 'sportsMeetTitle',
];

/** 显式跳过名单：SUPABASE_SKIP_TABLES=offline_resources,fitness_records（表名或存储键都认） */
function skippedTables() {
  return new Set(String(process.env.SUPABASE_SKIP_TABLES || '')
    .split(',').map(item => item.trim()).filter(Boolean));
}

/**
 * 给 supabase-js 的底层 fetch 装超时：GET/HEAD 15 秒、写操作 30 秒。
 * 用 AbortController 真正掐断连接，而不是只在 JS 层 Promise.race 假装超时 ——
 * 后者会留一个挂死的 socket，Node 进程照样被拖住。
 */
function createTimeoutFetch(timeoutForMethod) {
  const nativeFetch = globalThis.fetch;
  if (typeof nativeFetch !== 'function' || typeof AbortController === 'undefined') return undefined;
  return (input, init = {}) => {
    if (init?.signal) return nativeFetch(input, init);   // 调用方自带 signal，尊重它
    const method = String(init?.method || input?.method || 'GET').toUpperCase();
    const timeout = typeof timeoutForMethod === 'function'
      ? timeoutForMethod(method)
      : (method === 'GET' || method === 'HEAD' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let request;
    try {
      request = nativeFetch(input, { ...init, signal: controller.signal });
    } catch (error) {
      clearTimeout(timer);
      throw error;
    }
    return Promise.resolve(request).finally(() => clearTimeout(timer));
  };
}

function readConfig() {
  const resolved = resolveEnvDBConfig();
  return { type: resolved.type, url: resolved.url, key: resolved.key, source: resolved.source };
}

function isSupabaseConfigured() {
  const { url, key } = readConfig();
  return Boolean(url && key);
}

/** 惰性创建并缓存客户端（环境变量在 serverless 冷启动时读取） */
function getSupabaseClient() {
  const { type, url, key, source } = readConfig();
  if (!url || !key) return null;
  const cacheKey = `${type}|${url}|${key}`;
  if (cachedClient && cachedKeySource === cacheKey) return cachedClient;
  cachedClient = createRestClient({
    dbType: type, url, key, source, fetchImpl: createTimeoutFetch(),
  });
  cachedKeySource = cacheKey;
  if (cachedClient) cachedClient.__keySource = source;
  return cachedClient;
}

/** 清空专用客户端：所有方法（含分页 SELECT）都用 WRITE_TIMEOUT_MS，杜绝读取超时误中断 */
function getClearClient() {
  const { type, url, key, source } = readConfig();
  if (!url || !key) return null;
  const cacheKey = `${type}|${url}|${key}`;
  if (cachedClearClient && cachedClearKeySource === cacheKey) return cachedClearClient;
  cachedClearClient = createRestClient({
    dbType: type, url, key, source, fetchImpl: createTimeoutFetch(() => WRITE_TIMEOUT_MS),
  });
  cachedClearKeySource = cacheKey;
  if (cachedClearClient) cachedClearClient.__keySource = source;
  return cachedClearClient;
}

function getConfigSource() {
  const { source } = readConfig();
  return source;
}

/** 当前实际使用的后端类型：supabase / cloudbase / local（未配置） */
function getDBType() {
  const { type } = readConfig();
  return type || 'local';
}

/**
 * 用【前端本机配置】临时创建一个客户端：只服务本次请求，不缓存、不写日志。
 * 管理员在设置页填的 Supabase Project URL / Key 或 CloudBase Env ID / Key
 * 通过请求头带过来，服务端仅校验身份后使用。
 */
function createClientFromConfig(config) {
  const normalized = normalizeDBConfig(config || {});
  if (!normalized.type || !normalized.url || !normalized.key) {
    throw new Error('数据库连接信息不完整：请选择数据库类型并填写连接地址与 Key');
  }
  if (normalized.type === 'cloudbase' && config.envId
      && !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(String(config.envId).trim())) {
    throw new Error('CloudBase Env ID 格式不正确');
  }
  if (normalized.type === 'supabase' && !/^https:\/\//i.test(normalized.url)) {
    throw new Error('Supabase Project URL 必须使用 HTTPS');
  }
  const client = createRestClient({
    ...normalized,
    fetchImpl: createTimeoutFetch(),
  });
  if (!client) throw new Error('无法创建数据库客户端，请检查连接配置');
  client.__keySource = normalized.source;
  return client;
}

/**
 * 具名列型表的一行 → 前端资源对象。
 * 只挑认识的字面量列出来，其余（将来加的列）原样带上，
 * 这样表里多一列也不会让前端报错 —— 但「完整 10 模块」永远是 modules_json。
 */
function normalizeRow(row) {
  const modules = row?.modules_json ?? {};
  return {
    id: row?.id ?? '',
    category: row?.category ?? '',
    level: row?.level ?? '',
    content: row?.content ?? '',
    created_at: row?.created_at || null,
    updated_at: row?.updated_at || null,
    modules_json: modules,
    ord: row?.ord ?? 0,
  };
}

/**
 * 前端资源数组 → offline_resources 表的一行（具名列型专用）。
 * 抽成纯函数是为了能在回归测试里直接验证「存进库的列名与取值」，
 * 而不是只看代码里有没有写过这些字段。
 * ⚠️ id 为空的行必须丢掉：text 主键为空会让整批 insert 失败，
 *    从而把其它正常资源也一起弄丢（宁可少一行，不可全表写入失败）。
 */
function buildRowShapedRows(value, now = new Date().toISOString()) {
  return (Array.isArray(value) ? value : [])
    // 先丢掉没有 id 的记录，再编号：ord 表示"最终落库顺序"，中间被丢的行不该占号，
    // 否则列表显示时会留下空洞，也让"第几个"失去意义
    .filter(item => String(item?.id ?? ''))
    .map((item, ord) => ({
      id: String(item?.id ?? ''),
      category: item?.category ?? '',
      level: item?.level ?? '',
      content: item?.content ?? '',
      modules_json: item?.modules_json ?? {},
      created_at: item?.created_at || now,
      updated_at: item?.updated_at || now,
      ord,
    }));
}

/**
 * 按 id 去重（同一个 id 只保留最后一条）。
 *
 * ⚠️ 这条是血泪教训：体测"批量导入"是 for 循环里连续调 addFitnessRecord()，
 *    而 id 取的是 `F${Date.now()}` —— 40 条记录落在同一毫秒里，id 全都相同。
 *    服务端一条 INSERT 里有两行同 id → Postgres 整条语句拒绝：
 *    "duplicate key value violates unique constraint fitness_records_pkey" → 502。
 *    去重放在服务端，保证任何来源的数据都不会再触发主键冲突。
 */
function dedupeRowsById(rows) {
  const map = new Map();
  (Array.isArray(rows) ? rows : []).forEach(row => {
    const id = String(row?.id ?? '');
    if (!id) return;
    map.set(id, row);          // 同 id 后出现的覆盖先出现的
  });
  return [...map.values()];
}

/** 把数组切成固定大小的块（批量 in 查询用，避免 URL 过长被网关拒绝） */
function chunkList(list, size = 50) {
  const chunks = [];
  for (let index = 0; index < list.length; index += size) chunks.push(list.slice(index, index + size));
  return chunks;
}

/**
 * 空载荷错误：调用方想把某张业务表"清空"，但没有带明确的清空意图。
 * ⛔ 这是「手机端刷新 → 云端教案凭空消失」的最后一道闸门：
 *    空数组（多半是某个页面的内存快照是空的）绝不允许被当成"清空指令"写进云端。
 *    只有用户在界面上亲手清空（clearIntent: true）才允许。
 */
class EmptyPayloadError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EmptyPayloadError';
    this.status = 400;
    this.code = 'EMPTY_PAYLOAD_REFUSED';
  }
}

/**
 * 未知存储键错误：属业务/配置错误（400），绝不能当作服务器故障回 502。
 * 以前抛普通 Error → 被 data-api 归类成 502 → 前端当成"写失败"无限重试，
 * 既刷满请求队列，又用一句含糊的 502 掩盖了"后端 schema 没注册这个键"的真实原因。
 */
class UnknownKeyError extends Error {
  constructor(key) {
    super(`未知的存储键：${key}`);
    this.name = 'UnknownKeyError';
    this.status = 400;
    this.code = 'UNKNOWN_KEY';
    this.key = key;
  }
}

/**
 * ⛔ 大单元「空壳」防线。
 *
 * 事故现场：unit-design.js 在页面初始化 / 选题变更时会调用 saveUnitData()，
 * 此时 unitData 还是 createEmptyUnit() —— unitSavePayload() 依然会吐出
 * { meta:{unitTitle:''}, objectives:'', …, lessons:[18 个空格子], rubric:默认模板 }。
 * 这份 JSON 有 13 个 key、约 3KB，但不是有效数据。
 * 以前的 isEmptyPayload() 只看「有没有 key」，于是它被当成正常数据 upsert 进
 * unit_designs，后端回 count:1 / status:ok —— 前端刷新后读回空壳，页面就是"没数据"。
 *
 * 所以大单元必须按【内容】判定：10 个核心模块里一个字都没有 = 空载荷。
 * 判定口径与前端 unitPayloadFilledModules() / Store 的 UNIT_DESIGN_CORE_FIELDS 一致；
 * rubric 不计入 —— 默认量规模板本身就带文字，算进去空壳会被误判成"有数据"。
 */
const UNIT_DESIGN_KEY = 'pe_big_unit_design_v1';
const UNIT_DESIGN_TEXT_FIELDS = [
  'unitTitle', 'objectives', 'textbookAnalysis', 'studentAnalysis',
  'teachingContent', 'assessment', 'reflection',
];

function hasTextContent(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 列出这份大单元里真正有内容的模块（用于拦截判定 + 写入日志 + 回读校验） */
function unitDesignFilledFields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const filled = UNIT_DESIGN_TEXT_FIELDS.filter(field => hasTextContent(value[field]));

  const difficulties = value.keyDifficulties;
  if (difficulties && typeof difficulties === 'object'
    && Object.values(difficulties).some(hasTextContent)) filled.push('keyDifficulties');

  if (Array.isArray(value.structure_nodes)
    && value.structure_nodes.some(node => hasTextContent(node?.title))) filled.push('structure_nodes');
  if (Array.isArray(value.main_projects)
    && value.main_projects.some(hasTextContent)) filled.push('main_projects');

  // 课时只看三格文本；no / dimension 是结构字段，空课时不能算"有内容"
  if (Array.isArray(value.lessons) && value.lessons.some(lesson =>
    ['objectives', 'content', 'method'].some(field => hasTextContent(lesson?.[field])))) {
    filled.push('lessons');
  }
  return filled;
}

function unitDesignHasContent(value) {
  return unitDesignFilledFields(value).length > 0;
}

/** 判断一个值是不是"空载荷"（空数组 / 空对象 / null / 大单元空壳） */
function isEmptyPayload(value, key = '') {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') {
    if (Object.keys(value).length === 0) return true;
    if (key === UNIT_DESIGN_KEY && !unitDesignHasContent(value)) return true;
  }
  return false;
}

/** 写入日志用：JSON 字符数 / UTF-8 字节数 / 前 100 字符 */
function describeValueForLog(value) {
  let text;
  try { text = JSON.stringify(value ?? null); } catch { text = String(value); }
  return {
    chars: text.length,
    bytes: Buffer.byteLength(text, 'utf8'),
    preview: text.slice(0, 100),
  };
}

/** 写入成功后强制打印：让"到底写进去的是不是空数据"一眼可见 */
function logWriteSuccess(key, config, value, result) {
  const { chars, bytes, preview } = describeValueForLog(value);
  const filled = key === UNIT_DESIGN_KEY ? unitDesignFilledFields(value) : [];
  console.log(
    `[DB] ✅ 写入成功 key=${key} table=${config.table} count=${result.count}`
    + ` | value ${chars} 字符 / ${bytes} 字节`
    + (key === UNIT_DESIGN_KEY ? ` | 有内容模块 ${filled.length}/10（${filled.join('、') || '无'}）` : '')
    + ` | 前 100 字符：${preview}`,
  );
}

/**
 * 回读校验：写入成功后立刻把 unit_designs 这一行读回来。
 * 「upsert 没报错」不等于「数据真的落库了」—— RLS 静默拒绝、触发器改名、
 * 表结构与 schema 不一致，都可能让一次 POST 返回 ok 而库里还是旧的空壳。
 * 校验失败只告警、不影响已完成的写入；注入的假 client 没有 eq/maybeSingle 时直接跳过。
 */
async function readBackSingleton(client, table, key) {
  try {
    const query = client.from(table).select('data');
    if (typeof query?.eq !== 'function') return null;
    const filtered = query.eq('id', key);
    if (typeof filtered?.maybeSingle !== 'function') return null;
    const { data, error } = await filtered.maybeSingle();
    if (error) return { error: error.message || String(error) };
    return { exists: Boolean(data), value: data?.data ?? null };
  } catch (error) {
    return { error: error?.message || String(error) };
  }
}

async function verifyUnitDesignStored(client, config, key, expected) {
  const readBack = await readBackSingleton(client, config.table, key);
  if (!readBack) return null;                        // 测试用假 client，跳过
  if (readBack.error) {
    console.warn(`[DB] ⚠️ ${config.table} 回读校验失败：${readBack.error}`);
    return null;
  }
  const { chars, bytes, preview } = describeValueForLog(readBack.value);
  const filled = unitDesignFilledFields(readBack.value);
  const expectedFields = unitDesignFilledFields(expected);
  console.log(
    `[DB] 🔎 回读校验 ${config.table}（id=${key}）：行存在=${readBack.exists}`
    + ` | data ${chars} 字符 / ${bytes} 字节 | 有内容模块 ${filled.length}/10`
    + ` | 前 100 字符：${preview}`,
  );
  if (!readBack.exists || filled.length === 0) {
    console.warn(`[DB] ⛔ ${config.table} 里读回来的仍是空数据！本次 POST 虽返回 ok，实际没落库。`);
  } else if (expectedFields.some(field => !filled.includes(field))) {
    console.warn(`[DB] ⚠️ ${config.table} 回读缺少模块：${expectedFields.filter(field => !filled.includes(field)).join('、')}`);
  }
  return { exists: readBack.exists, bytes, chars, filledFields: filled };
}

/**
 * 集合型表（数组 / 对象映射）的整表写入。
 *
 * ⛔ 绝对锁（最高优先级）：payload 是空数组时【直接抛错中断】——
 *    一个字节都不许写，更不许删。只有明确收到 clearIntent: true（用户亲手清空）才放行。
 *    以前这里会"按这次没带的旧行"去删（整表替换语义），
 *    结果手机端拿着旧快照推上来时，把电脑端刚写进去的新教案当成旧行删掉 ——
 *    这就是"空数据自杀式覆盖"的真凶。现在改成【只删客户端点名要删的 id】。
 *
 * 写入流程：
 *   ① 空载荷 → 抛错中断（除非 clearIntent）
 *   ② 先 upsert（onConflict: 'id'，同 id 覆盖而不是报错，写入幂等）
 *   ③ 只按【deletedIds】精准删除（逐 id 删，绝不 DELETE 全表）
 *   ④ 并发保护：比我这份快照还新的行（别人在我之后写的）一个都不许删
 */
/**
 * CloudBase 兼容：如果表里的 id 没建唯一约束，ON CONFLICT 会报错。
 * 自动降级为「先按 id 删除、再插入」，保证同 id 覆盖语义不变。
 */
let warnedNoUniqueId = false;
async function upsertRows(table, rows) {
  const result = await table.upsert(rows, { onConflict: 'id' });
  if (!result.error) return;
  const message = String(result.error.message || '');
  if (!/no unique or exclusion constraint|ON CONFLICT/i.test(message)) throw result.error;
  if (!warnedNoUniqueId) {
    console.warn('[DB] 表 id 列没有唯一约束，已自动改用「按 id 删除再插入」兜底：', message);
    warnedNoUniqueId = true;
  }
  const ids = rows.map(row => row.id).filter(Boolean);
  if (ids.length) {
    const deleted = await table.delete().in('id', ids);
    if (deleted.error) throw deleted.error;
  }
  const inserted = await table.insert(rows);
  if (inserted.error) throw inserted.error;
}

async function writeCollectionRows(client, tableName, payload, options = {}) {
  const table = client.from(tableName);
  const ids = payload.map(row => row.id);

  /* ⛔ 绝对锁：空载荷直接中断 —— 不 upsert、不 delete、不做任何事。 */
  if (!payload.length && !options.clear) {
    throw new EmptyPayloadError(
      `拒绝写入空数据：${tableName}。`
      + '只有明确收到 clearIntent: true（用户在界面上亲手清空）才允许清空这张表。',
    );
  }

  let removed = 0;
  /* ① 用户亲手清空：🔥 最暴力全表 DELETE —— 不再把 ID 拉回本地再分批传回去。
     ⚠️ 必须先删后写：否则 clear:true 带着数据时，会把刚 upsert 进去的行又删光。
     PostgREST 对 SELECT 有默认 1000 行上限，但对带过滤条件的 DELETE 没有这个限制：
     .delete().neq('id', 哨兵) 让 Postgres 在库内一次删完整张表。 */
  if (options.clear) {
    const startedAt = Date.now();
    const budgetMs = process.env.VERCEL ? 50000 : 120000;  // Vercel 函数 60s，留 10s 余量
    const MAX_CLEAR_ROUNDS = 20;
    let rounds = 0;
    while (rounds < MAX_CLEAR_ROUNDS) {
      const { error, count } = await client
        .from(tableName)
        .delete({ count: 'exact' })
        .neq('id', RETIRED_PURGE_SENTINEL);
      if (error) throw error;
      const deleted = typeof count === 'number' ? count : 0;
      removed += deleted;
      rounds += 1;
      const remaining = await countTableRows(client, tableName);
      console.log(`[DB] 🗑️ ${tableName} 第 ${rounds} 轮删除 ${deleted} 行，剩余 ${remaining} 行`);
      if (!remaining) break;
      if (!deleted) throw new Error(`清空 ${tableName} 未生效：DELETE 返回 0 行但库里仍有 ${remaining} 行`);
      if (Date.now() - startedAt > budgetMs) {
        throw new Error(`清空 ${tableName} 接近平台超时（${Math.round((Date.now() - startedAt) / 1000)}s）`
          + `且仍有 ${remaining} 行；请在浏览器控制台执行 window.hardDeleteFitnessCloud()`);
      }
    }
    const remaining = await countTableRows(client, tableName);
    if (remaining !== 0) {
      throw new Error(`清空 ${tableName} 失败：仍剩 ${remaining} 行（已执行 ${rounds} 轮）`);
    }
    console.log(`[DB] 🗑️ 已清空 ${tableName}：共删除 ${removed} 行（${rounds} 轮），COUNT=0`);
  }

  // ② 清空之后再写入（幂等）；普通写入也走这里
  if (payload.length) await upsertRows(table, payload);

  if (options.clear) return { written: payload.length, removed, keptConcurrent: 0 };

  /* ③ 只删"客户端点名要删"的 id（deletedIds）—— 绝不推断、绝不整表替换。
     为什么必须显式：手机端拿着旧快照推上来时，按"这次没带的旧行"去删，
     就会把电脑端刚写进去的新教案当成旧行删掉 —— 旧快照再也伤不到新数据。 */
  const requested = Array.isArray(options.deletedIds)
    ? [...new Set(options.deletedIds.map(id => String(id ?? '')).filter(Boolean))]
    : [];
  if (!requested.length) {
    return { written: payload.length, removed: 0, keptConcurrent: 0 };
  }
  const { data: existing, error: selectError } = await table.select('id, updated_at');
  if (selectError) throw selectError;
  const referenceRaw = options.reference || options.now || new Date().toISOString();
  // CloudBase 会把时间返回成 "2026-12-10T08:00:00+08:00"，而 snapshotAt 是 "2026-12-10T00:00:00Z"。
  // 直接字符串比较会把库里更早的行误判成"并发新数据"→ 一行都不删 → 前端又被同步拉回。
  const referenceMs = Date.parse(referenceRaw) || Date.now();
  const targets = new Set(requested);
  const rows = (existing || []).filter(row => targets.has(String(row.id)));
  // ④ 并发保护：比我这份快照还新的行（别人在我之后写的）一个都不许删
  const deletable = rows.filter(row => {
    if (!row?.updated_at) return true;
    const updatedMs = Date.parse(row.updated_at);
    // 时间格式无法解析时不再"宁可错杀也不删"，而是按可删处理（避免删除彻底失效）
    return !Number.isFinite(updatedMs) || updatedMs <= referenceMs;
  });
  const keptConcurrent = rows.length - deletable.length;
  for (const chunk of chunkList(deletable.map(row => row.id), 50)) {
    const { error: deleteError, count: deletedCount } = await table.delete({ count: 'exact' }).in('id', chunk);
    if (deleteError) throw deleteError;
    if (typeof deletedCount === 'number' && deletedCount !== chunk.length) {
      console.warn(`[DB] 按 id 删除 ${chunk.length} 行，但服务端只确认删除 ${deletedCount} 行`);
    }
  }
  return { written: payload.length, removed: deletable.length, keptConcurrent };
}

/** 兜底超时：即使注入的 fetch 没生效（或注入的假 client 永远不返回），8 秒也一定抛错 */
function withTimeout(promise, ms, label) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`${label} 超过 ${ms}ms，已放弃本次读取（本地缓存继续可用）`);
      error.name = 'SupabaseReadTimeout';
      error.code = 'SUPABASE_READ_TIMEOUT';
      error.status = 504;
      reject(error);
    }, ms);
  });
  return Promise.race([promise, guard]).finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * 分页拉完整张表：每页单独超时，绝不因为「总耗时预算」把大表截断在第 1000 行。
 * @param {() => any} buildQuery 每次都新建 query builder（PostgREST 的 range 会改实例状态）
 * @param {{label?:string, maxRows?:number}} options
 */
async function selectAllRows(buildQuery, options = {}) {
  const label = options.label || '表';
  const cap = Number(options.maxRows) > 0 ? Number(options.maxRows) : Infinity;
  const rows = [];
  let start = 0;
  let pages = 0;
  while (rows.length < cap) {
    const want = Math.min(READ_PAGE_SIZE, cap - rows.length);
    const query = buildQuery().range(start, start + want - 1);
    /* ⚠️ 分页后不能再用「整表 8 秒」兜底：4735 条要 5 页，容易被总预算误判为超时。
       改成每页独立超时，单页卡住才报错；报错仍然走 readAllData 的逐表容错。 */
    const { data, error } = await withTimeout(query, options.timeoutMs || READ_TIMEOUT_MS,
      `${label} 第 ${pages + 1} 页`);
    if (error) throw error;
    const batch = Array.isArray(data) ? data : [];
    rows.push(...batch);
    pages += 1;
    if (!batch.length) break;
    if (pages >= MAX_READ_PAGES) {
      throw new Error(`${label} 分页超过 ${MAX_READ_PAGES} 页，已中断以防死循环`);
    }
    start += batch.length;
  }
  return rows;
}

/** 只数行数（head:true，不拉正文）：验证清空是否真的到 0 行 */
async function countTableRows(client, tableName) {
  const db = client || getSupabaseClient();
  if (!db) throw new Error('数据库未配置：请设置 SUPABASE_URL / SUPABASE_ANON_KEY（或 CloudBase 环境变量）');
  const { data, count, error } = await db
    .from(tableName).select('id', { count: 'exact', head: true });
  if (error) throw error;
  return typeof count === 'number' ? count : (Array.isArray(data) ? data.length : 0);
}

/** 读取单个键：具名列型 / 数组集合 / 对象集合 / 单例（带分页，不再被 1000 行截断） */
async function readKey(client, key, config) {
  /* ⛔ 退役键 / 退役表（如 pe_big_unit_design_v1 → unit_designs）：一个 SELECT 都不许发。
     哪怕将来有人手滑把它重新注册进 STORE_SCHEMA，这里也会把它挡在读库之前。 */
  if (RETIRED_CLOUD_KEYS[key] || RETIRED_TABLES.has(config?.table)) {
    console.warn(`[DB] ⛔ ${key}（${config?.table}）已退役，跳过读取：不再查询这张表`);
    return null;
  }
  const label = `读取表 ${config.table}（${key}）`;
  const maxRows = READ_ROW_LIMIT > 0 ? READ_ROW_LIMIT : 0;

  // 单例只有一行，不需要分页，保留原来的整体超时
  if (config.singleton) {
    const query = client.from(config.table).select('data').eq('id', key).maybeSingle();
    const { data, error } = await withTimeout(query, READ_TIMEOUT_MS, label);
    if (error) throw error;
    return data?.data ?? null;
  }

  // 具名列型：整行就是一个业务对象（离线资源库），不再是 { id, data } 的通用包装
  if (config.rowShaped) {
    const rows = await selectAllRows(
      () => client.from(config.table).select('*')
        .order('created_at', { ascending: false }).order('id', { ascending: true }),
      { label, maxRows },
    );
    return rows.map(row => normalizeRow(row));
  }

  const rows = await selectAllRows(
    () => client.from(config.table).select('data')
      .order('ord', { ascending: true }).order('id', { ascending: true }),
    { label, maxRows },
  );
  if (config.objectMap) {
    const mapped = {};
    rows.forEach(row => { mapped[row.data?.date || row.id] = row.data; });
    return mapped;
  }
  return rows.map(row => row.data);
}

function delay(ms) {
  return new Promise(resolve => { setTimeout(resolve, Math.max(0, Number(ms) || 0)); });
}

function isTimeoutError(error) {
  const message = error?.message || String(error || '');
  return error?.code === 'SUPABASE_READ_TIMEOUT'
    || error?.name === 'AbortError'
    || /abort|timeout|超时|fetch failed|不可达/i.test(message);
}

/** 按 phase / keys 决定本次读取哪些表：核心表优先，其余表留给第二次「补齐」请求 */
function resolveReadKeys(options = {}) {
  const all = Object.keys(STORE_SCHEMA).filter(key =>
    !RETIRED_CLOUD_KEYS[key] && !RETIRED_TABLES.has(STORE_SCHEMA[key].table));
  if (Array.isArray(options.keys) && options.keys.length) {
    return { keys: all.filter(key => options.keys.includes(key)), phase: 'keys', partial: true };
  }
  if (options.phase === 'core') {
    return { keys: all.filter(key => CORE_READ_KEYS.includes(key)), phase: 'core', partial: true };
  }
  if (options.phase === 'rest') {
    return { keys: all.filter(key => !CORE_READ_KEYS.includes(key)), phase: 'rest', partial: true };
  }
  return { keys: all, phase: 'all', partial: false };
}

/** 真正执行一轮读取；冷启动重试由外层 readAllData 负责 */
async function readAllDataOnce(options = {}) {
  // client 可注入（回归测试用假客户端驱动完整读取链路，生产调用不传）
  const client = options.client || getSupabaseClient();
  if (!client) return null;
  /* 🧹 下次同步时顺手把退役键在云端残留的历史行物理删掉。
     每个服务进程只做一次；冷启动重试复用同一个 promise，不会重复 DELETE。 */
  await cleanupRetiredCloudKeys(client);
  const { keys, phase, partial } = resolveReadKeys(options);
  const data = {};
  const errors = [];
  const skip = skippedTables();
  const totalStarted = Date.now();
  const total = keys.length;
  let consecutiveTimeouts = 0;
  let circuitOpen = false;
  let hardStopped = false;

  const markSkipped = (key, message, flag) => {
    if (Object.prototype.hasOwnProperty.call(data, key) || errors.some(item => item.key === key)) return;
    data[key] = null;
    errors.push({ key, table: STORE_SCHEMA[key].table, message, skipped: true, [flag]: true });
  };
  const openCircuit = reason => {
    if (circuitOpen) return;
    circuitOpen = true;
    console.warn(`[DB] ⛔ ${reason}，打开熔断；剩余表快速跳过（本地缓存继续可用）`);
  };
  const readOne = async key => {
    const config = STORE_SCHEMA[key];
    if (skip.has(config.table) || skip.has(key) || autoSkippedTables.has(config.table)) {
      return { key, config, skipped: true };
    }
    const started = Date.now();
    try {
      const value = await readKey(client, key, config);
      return { key, config, ok: true, value, cost: Date.now() - started };
    } catch (error) {
      return { key, config, ok: false, error, cost: Date.now() - started, timedOut: isTimeoutError(error) };
    }
  };

  /* 每批最多 READ_CONCURRENCY 张表并发，批与批之间串行：
     压住冷启动时连接池占用，又不会像纯串行那样把耗时叠加到前端超时。 */
  for (let offset = 0; offset < keys.length; offset += READ_CONCURRENCY) {
    if (circuitOpen) {
      keys.slice(offset).forEach(key => markSkipped(key, '分级熔断：剩余表快速跳过', 'circuitOpen'));
      break;
    }
    const elapsedBeforeBatch = Date.now() - totalStarted;
    if (elapsedBeforeBatch > READ_HARD_STOP_MS) {
      hardStopped = true;
      keys.slice(offset).forEach(key => markSkipped(key, `读取硬止损 ${READ_HARD_STOP_MS}ms，留到下次请求`, 'hardStop'));
      break;
    }
    if (elapsedBeforeBatch > READ_TOTAL_BUDGET_MS) {
      openCircuit(`读取总耗时超过 ${READ_TOTAL_BUDGET_MS}ms`);
      keys.slice(offset).forEach(key => markSkipped(key, '读取总预算耗尽，剩余表快速跳过', 'circuitOpen'));
      break;
    }

    const batch = keys.slice(offset, offset + READ_CONCURRENCY);
    const outcomes = await Promise.all(batch.map(readOne));
    for (const outcome of outcomes) {
      const { key, config } = outcome;
      if (outcome.skipped) {
        data[key] = null;
        errors.push({ key, table: config.table, message: '已暂时跳过（疑似慢表/脏数据），本次使用本地缓存', skipped: true });
        console.warn(`[DB] 读取表 ${config.table}（${key}）已暂时跳过：前端会保留本地缓存`);
        continue;
      }
      if (outcome.ok) {
        data[key] = outcome.value;
        consecutiveTimeouts = 0;
        console.log(`[DB] 读取表 ${config.table}（${key}）耗时 ${outcome.cost} ms`);
        if (outcome.cost >= SLOW_TABLE_MS) {
          console.warn(`[DB] ⚠️ 表 ${config.table}（${key}）偏慢（${outcome.cost} ms ≥ ${SLOW_TABLE_MS} ms）`);
        }
      } else {
        const message = outcome.error?.message || String(outcome.error);
        data[key] = null;
        errors.push({ key, table: config.table, message, costMs: outcome.cost, timedOut: outcome.timedOut });
        console.warn(`[DB] 读取表 ${config.table}（${key}）失败，耗时 ${outcome.cost} ms：${message}`);
        if (outcome.timedOut) {
          consecutiveTimeouts += 1;
          if (consecutiveTimeouts >= MAX_CONSECUTIVE_TIMEOUTS) openCircuit(`连续 ${consecutiveTimeouts} 张表超时`);
        } else {
          consecutiveTimeouts = 0;
        }
        if (AUTO_SKIP_SLOW && outcome.timedOut && !options.coldStartRetryEligible) {
          autoSkippedTables.add(config.table);
          console.warn(`[DB] ⏭ ${config.table} 已加入本进程临时跳过名单（重启服务可重置）`);
        }
      }
      if (!circuitOpen && Date.now() - totalStarted > READ_TOTAL_BUDGET_MS) {
        openCircuit(`读取总耗时超过 ${READ_TOTAL_BUDGET_MS}ms`);
      }
    }
  }

  const elapsedMs = Date.now() - totalStarted;
  console.log(`[DB] ${phase} 阶段读取完成，耗时 ${elapsedMs} ms`
    + `（成功 ${total - errors.length}/${total}，失败/跳过 ${errors.length}，熔断=${circuitOpen}，并发=${READ_CONCURRENCY}）`);
  // 本次请求的表全部失败 = 整体不可用，让上层报错并回退本地。
  // 例外：熔断 / 硬止损是有意快速返回（errors 已标记 circuitOpen / hardStop），
  // 让前端明确知道「没读到」而不是收到 502 后误判成写失败。
  if (total > 0 && errors.length === total && !circuitOpen && !hardStopped) {
    throw new Error(errors[0].message);
  }
  return { data, errors, partial, phase, circuitOpen, hardStopped, elapsedMs };
}

/** 进程启动后的第一次读取失败时，间隔 400ms 立刻重试一次（只重试一次，不直接熔断） */
let firstReadAttempted = false;
async function readAllData(options = {}) {
  const isFirstRead = !firstReadAttempted;
  firstReadAttempted = true;
  let outcome = null;
  let fatal = null;
  try {
    outcome = await readAllDataOnce({ ...options, coldStartRetryEligible: isFirstRead });
  } catch (error) {
    fatal = error;
  }
  const coldStartFailed = isFirstRead
    && (fatal || (outcome && outcome.errors.some(item => item.timedOut)));
  if (coldStartFailed) {
    console.warn(`[DB] 冷启动首次读取失败（${fatal?.message || outcome?.errors?.[0]?.message || '超时'}），`
      + `${COLD_START_RETRY_DELAY_MS}ms 后重试一次`);
    await delay(COLD_START_RETRY_DELAY_MS);
    fatal = null;
    try {
      outcome = await readAllDataOnce({ ...options, coldStartRetryEligible: false, retry: true });
    } catch (error) {
      fatal = error;
    }
  }
  if (fatal) throw fatal;
  return outcome;
}

/**
 * 排障入口：读数据库里某个键的【真实内容摘要】。
 * 用户看到 POST 返回 ok:true 却"没数据"时，用它一眼分辨：
 *   exists=false         → 表里压根没这一行（写入被 RLS 挡了 / 写到别的表了）
 *   filledCount=0        → 行在，但存的是 10 模块全空的「空壳」（本次事故的真相）
 *   filledCount>0        → 数据确实在库里，问题在前端读取 / 视图锁
 * 只回摘要不回整份数据，避免把几 MB 正文打到响应里。
 */
async function inspectKey(key, options = {}) {
  const client = options.client || getSupabaseClient();
  if (!client) throw new Error('数据库未配置：请设置 SUPABASE_URL / SUPABASE_ANON_KEY（或 CloudBase 环境变量）');
  /* 退役键：排障时明确告诉用户「它已经不上云了」。
     inspect 是只读诊断，不在这里删行 —— 删除由同步或 purge 指令负责。 */
  if (RETIRED_CLOUD_KEYS[key]) {
    const retired = RETIRED_CLOUD_KEYS[key];
    return {
      key, table: retired.table, label: retired.label,
      exists: false, count: 0, retired: true,
      hint: '该键已退役：大单元只存本机浏览器 localStorage，云端入口是 pe_offline_resources_v1；'
        + '云端的 unit_designs 历史行会在下一次同步时自动物理删除，也可 POST {op:"purge",scope:"unit-design"} 立即清理',
    };
  }
  const config = STORE_SCHEMA[key];
  if (!config) throw new UnknownKeyError(key);
  const value = await readKey(client, key, config);
  const { chars, bytes, preview } = describeValueForLog(value);
  const exists = value !== null && value !== undefined;
  const filled = key === UNIT_DESIGN_KEY ? unitDesignFilledFields(value) : [];
  return {
    key,
    table: config.table,
    label: config.label,
    exists,
    count: Array.isArray(value) ? value.length : (exists ? 1 : 0),
    chars,
    bytes,
    preview,
    ...(key === UNIT_DESIGN_KEY ? { filledFields: filled, filledCount: filled.length } : {}),
  };
}

/** 知识库完整性画像：用于后端版本仲裁时识别"截断覆盖"（丢整类/多条/卡片节点清空） */
function kbProfile(value) {
  const manual = Array.isArray(value?.manual) ? value.manual : [];
  const types = new Set(manual.map(item => String(item?.type || '').trim()).filter(Boolean));
  return {
    manual: manual.length,
    types: types.size,
    cards: Array.isArray(value?.cards) ? value.cards.length : 0,
    nodes: Array.isArray(value?.nodes) ? value.nodes.length : 0,
  };
}

function kbIsTruncated(candidate, baseline) {
  const a = kbProfile(candidate);
  const b = kbProfile(baseline);
  return b.types > a.types
    || b.manual >= a.manual + 2
    || (b.cards > 0 && a.cards === 0)
    || (b.nodes > 0 && a.nodes === 0);
}

/** 多赛事容器画像：后端版本仲裁识别「内容截断 / 旧快照」（丢整场赛事 / 报名条数骤减） */
function meetProfile(value) {
  const meets = Array.isArray(value?.meets) ? value.meets : (value && typeof value === 'object' ? [value] : []);
  return {
    meets: meets.length,
    athletes: meets.reduce((sum, m) => sum + (Array.isArray(m?.athletes) ? m.athletes.length : 0), 0),
    registrations: meets.reduce((sum, m) => sum + (Array.isArray(m?.registrations) ? m.registrations.length : 0), 0),
  };
}

function meetIsTruncated(candidate, baseline) {
  const a = meetProfile(candidate);
  const b = meetProfile(baseline);
  return b.meets > a.meets
    || b.registrations >= a.registrations + 2
    || b.athletes >= a.athletes + 2;
}

/** 当前赛事的非报名设置画像（组别/单位/项目/裁判），与报名条数无关 */
function meetSettingsProfile(value, currentMeetId = '') {
  const meets = Array.isArray(value?.meets) ? value.meets : (value && typeof value === 'object' ? [value] : []);
  const targetId = String(currentMeetId || value?.currentMeetId || '');
  const meet = (targetId && meets.find(item => String(item?.id) === targetId)) || meets[0] || {};
  return {
    groups: Array.isArray(meet.groups) ? meet.groups.length : 0,
    units: Array.isArray(meet.units) ? meet.units.length : 0,
    events: Array.isArray(meet.events) ? meet.events.length : 0,
    referees: meet.referees && typeof meet.referees === 'object' ? Object.keys(meet.referees).length : 0,
  };
}

/** 报名为 0 且组别/单位/项目明显少于云端 → 判定本地结构不完整，不得覆盖云端完整设置 */
function meetSettingsIncomplete(candidate, baseline) {
  if (meetProfile(candidate).registrations !== 0) return false;
  const targetId = String(baseline?.currentMeetId || candidate?.currentMeetId || '');
  const a = meetSettingsProfile(candidate, targetId);
  const b = meetSettingsProfile(baseline, targetId);
  return ['groups', 'units', 'events'].some(field => b[field] > a[field]);
}

/** 读取全站统一版本元数据行（app_settings 里的 pe_store_meta_v1），缺失返回 {} */
async function readMeta(client) {
  if (!client) throw new Error('数据库客户端未就绪，无法读取版本元数据');
  const { data, error } = await client.from(META_TABLE).select('data').eq('id', META_KEY).maybeSingle();
  if (error) throw error;
  const value = data?.data;
  return value && typeof value === 'object' ? value : {};
}

/** 写回全站统一版本元数据行 */
async function writeMeta(client, meta) {
  await upsertRows(client.from(META_TABLE), [{ id: META_KEY, data: meta, ord: 0, updated_at: new Date().toISOString() }]);
}

/** 归一化单键版本元数据 */
function normalizeVersionMeta(meta) {
  const m = meta && typeof meta === 'object' ? meta : {};
  return {
    rev: Number(m.rev) || 0,
    updatedAt: m.updatedAt || '',
    updatedMs: m.updatedAt ? (Date.parse(m.updatedAt) || 0) : 0,
    deviceId: String(m.deviceId || ''),
    deletedIds: Array.isArray(m.deletedIds) ? m.deletedIds.map(String) : [],
    clearedAt: Number(m.clearedAt) || 0,
  };
}

/**
 * 后端全键版本仲裁：传入版本是否旧于云端（或同版本但内容被截断/来自别的设备）。
 * 仅当传入带了版本（rev>0 或 updatedAt）时才拦 —— 老客户端/无版本迁移不误伤。
 * @returns {{stale: boolean, reason: string, cloud: object, incoming: object}}
 */
function versionStale(cloudMetaRaw, incomingMetaRaw, cloudValue, incomingValue, options = {}) {
  const cloud = normalizeVersionMeta(cloudMetaRaw);
  const incoming = normalizeVersionMeta(incomingMetaRaw);
  const hasIncomingVersion = incoming.rev > 0 || Boolean(incoming.updatedAt);
  if (!hasIncomingVersion) return { stale: false, reason: '', cloud, incoming };
  if (options.force) return { stale: false, reason: '', cloud, incoming };

  // 墓碑：云端已清空/删除的时间晚于传入快照 → 旧快照不得复活
  if (cloud.clearedAt && incoming.updatedMs && incoming.updatedMs < cloud.clearedAt) {
    return { stale: true, reason: 'cleared-tombstone', cloud, incoming };
  }
  /* 🧱 结构完整性优先于 rev：本地当前赛事 0 报名且整类组别/单位/项目缺失时，
     即使本地 rev 虚高也不许覆盖云端完整设置（显式 allowSettingsRemoval 除外）。 */
  if (!options.allowSettingsRemoval && cloudValue && incomingValue
    && (Array.isArray(cloudValue.meets) || Array.isArray(incomingValue.meets))
    && meetSettingsIncomplete(incomingValue, cloudValue)) {
    return { stale: true, reason: 'settings-incomplete', cloud, incoming };
  }
  if (cloud.rev > incoming.rev) return { stale: true, reason: 'stale', cloud, incoming };
  if (cloud.rev === incoming.rev && cloud.rev > 0) {
    /* 同版本号：来自【不同设备】的写入一律视为旧写拒绝（旧浏览器 rev=0 编辑后撞成
       与云端相同的 rev，不能靠更晚的 updatedAt 抢过云端） */
    if (cloud.deviceId && incoming.deviceId && cloud.deviceId !== incoming.deviceId) {
      return { stale: true, reason: 'stale', cloud, incoming };
    }
    if (cloud.updatedMs > incoming.updatedMs) return { stale: true, reason: 'stale', cloud, incoming };
    // 同版本同设备：完整性保护（丢整类/多条/卡片节点被清空 / 多赛事容器丢赛事或报名）
    if (cloudValue && incomingValue && typeof cloudValue === 'object' && typeof incomingValue === 'object') {
      const truncated = Array.isArray(cloudValue.manual)
        ? kbIsTruncated(incomingValue, cloudValue)
        : (Array.isArray(cloudValue.meets) || Array.isArray(incomingValue.meets)
          ? meetIsTruncated(incomingValue, cloudValue)
          : false);
      if (truncated) return { stale: true, reason: 'truncated', cloud, incoming };
    }
  }
  return { stale: false, reason: '', cloud, incoming };
}

/**
 * 写入单个键：单例 upsert；集合"先 upsert 后删旧行"（保证顺序与删除生效，且绝不写空表）
 * @param {string} key
 * @param {*} value
 * @param {{clear?: boolean, client?: object}} options clear=true 表示"用户在界面上亲手清空"，允许把该表清空
 *        client 为可选的客户端注入点（回归测试用假客户端跑完整写入链路）
 * @throws {EmptyPayloadError} 收到空载荷且没有明确清空意图时抛 400 —— 绝不把空快照写进云端
 */
async function writeData(key, value, options = {}) {
  const clearIntent = options.clear === true;
  // 🗑️ 清空流程用专用客户端：分页取 id 也是长超时，不会被普通 GET 的 8 秒掐断
  const client = options.client || (clearIntent ? getClearClient() : getSupabaseClient());
  if (!client) throw new Error('数据库未配置：请设置 SUPABASE_URL / SUPABASE_ANON_KEY（或 CloudBase 环境变量）');

  /* ⛔ 已退役的键：pe_big_unit_design_v1（纯本机草稿）。
     老前端 / 旧迁移脚本偶尔还会把它 POST 上来 —— 【直接拦截并拒绝】，一个 upsert 都不发。
     不抛错（免得触发前端重试风暴），而是明确回 retired:true / rejected:true，
     让 Network 面板一眼看出"这个键根本没写云端"。
     物理删除由【清理指令 purge】或【下次同步 readAllData()】统一完成。 */
  if (RETIRED_CLOUD_KEYS[key]) {
    const retired = RETIRED_CLOUD_KEYS[key];
    /* 不在这里 await 删除：老客户端的一次 POST 不该被删除操作的网络延迟拖住。 */
    console.log(`[DB] 🧹 收到退役键 ${key} 的写入请求：已拒绝写入（0 次 upsert）；`
      + `${retired.table} 的历史行将在下次同步时物理删除`);
    return {
      key, table: retired.table, count: 0, status: 'retired', retired: true, rejected: true,
      reason: `${retired.label}：该键已从云端 schema 退役，写入被服务端拒绝`,
      cleanupHint: 'GET /api/data 同步时自动物理删除；也可 POST {op:"purge",scope:"unit-design"} 立即清理',
    };
  }

  const config = STORE_SCHEMA[key];
  if (!config) throw new UnknownKeyError(key);
  // 🚨 并发判定基准必须和写入时间戳用同一个值：
  // 之前服务端用「收到请求的时间」打 updated_at，而删除校验用「客户端更早生成的 snapshotAt」，
  // 结果同一客户端刚 upsert 的行被误判成"别人在我快照之后写的"→ 拒绝删除 → 又被同步拉回。
  const now = options.snapshotAt || new Date().toISOString();
  const reference = now;

  /* ⛔ 绝对防线：空载荷一律拒绝（除非调用方明确声明"用户亲手清空"）。
     这条挡的就是「手机端刷新 → 本地空快照被当成清空指令 → 云端教案凭空消失」。
     ⚠️ 大单元还要多挡一层「空壳」：key 齐全但 10 个模块全空（页面初始化 / 选题变更时会推这种），
        以前它被当成正常数据写进 unit_designs 并回 status:ok，前端读回去就是"没有数据"。 */
  if (!clearIntent && isEmptyPayload(value, key)) {
    const hollow = key === UNIT_DESIGN_KEY && value && typeof value === 'object'
      ? `（检测到空壳：${Object.keys(value).length} 个字段，但 10 个模块 0 个有内容）`
      : '';
    throw new EmptyPayloadError(
      `拒绝写入空数据：${key}（${config.label}）${hollow}。`
      + '只有用户在界面上亲手清空（clearIntent: true）才允许把云端这张表清空。',
    );
  }

  /* 🛡️ 全站统一版本仲裁（后端双保险）：写前读取云端版本元数据行与现有行，
     传入版本更旧、同版本但来自别的设备、命中墓碑或内容被截断 → 拒绝覆盖，
     返回 { skipped:true, reason:'stale', cloudMeta } 供前端刷新。
     仅显式 force 可绕过；无版本元数据的旧客户端不拦（向后兼容）。 */
  let cloudMetaMap = {};
  let cloudSingletonValue = null;
  let versionCheck = null;
  if (!options.force) {
    try {
      cloudMetaMap = await readMeta(client);
    } catch (metaError) {
      console.warn(`[DB] ⚠️ 读取版本元数据失败（不阻断写入）：${metaError?.message || metaError}`);
    }
    if (config.singleton) {
      const { data: existingRow, error: readError } = await client
        .from(config.table).select('data').eq('id', key).maybeSingle();
      if (readError) throw readError;
      cloudSingletonValue = existingRow?.data ?? null;
    }
    const cloudMetaRaw = cloudMetaMap[key]
      || (key === 'pe_sports_kb_v1' && cloudSingletonValue?.meta ? cloudSingletonValue.meta : null);
    const incomingMetaRaw = options.meta
      || (key === 'pe_sports_kb_v1' && value?.meta ? value.meta : null);
    versionCheck = versionStale(cloudMetaRaw, incomingMetaRaw, cloudSingletonValue, value, options);
    if (versionCheck.stale) {
      const cp = meetProfile(cloudSingletonValue);
      const ip = meetProfile(value);
      console.warn(`[DB] ⛔ 拒绝旧版本写入 ${key}（采用云端，不覆盖）：`
        + `本地 rev=${versionCheck.incoming.rev} ${ip.meets} 场赛事 / ${ip.registrations} 条报名，`
        + `云端 rev=${versionCheck.cloud.rev} ${cp.meets} 场赛事 / ${cp.registrations} 条报名，`
        + `updatedAt=${versionCheck.cloud.updatedAt || '无'} deviceId=${versionCheck.cloud.deviceId || '无'}`
        + `（reason=${versionCheck.reason}）`);
      return {
        key, table: config.table, count: 0, skipped: true, reason: versionCheck.reason,
        cloudRev: versionCheck.cloud.rev, cloudUpdatedAt: versionCheck.cloud.updatedAt,
        cloudDeviceId: versionCheck.cloud.deviceId,
        incomingRev: versionCheck.incoming.rev, incomingUpdatedAt: versionCheck.incoming.updatedAt,
        cloudMeta: cloudMetaRaw || {},
      };
    }
  }
  /* 写入成功后把新版本写回统一元数据行；墓碑（deletedIds / clearedAt）只增不减 */
  const commitWriteMeta = async () => {
    try {
      const cloud = versionCheck?.cloud || normalizeVersionMeta(cloudMetaMap[key]);
      const incoming = versionCheck?.incoming || normalizeVersionMeta(options.meta || value?.meta);
      const nextRev = incoming.rev > cloud.rev ? incoming.rev : cloud.rev + 1;
      const deletedIds = [...new Set([...cloud.deletedIds, ...incoming.deletedIds,
        ...(Array.isArray(options.deletedIds) ? options.deletedIds.map(String) : [])])];
      const next = {
        rev: nextRev,
        updatedAt: incoming.updatedAt || now,
        deviceId: incoming.deviceId || cloud.deviceId || '',
        deletedIds,
        clearedAt: clearIntent ? Date.now() : incoming.clearedAt || cloud.clearedAt || 0,
      };
      const nextMap = { ...cloudMetaMap, [key]: next };
      await writeMeta(client, nextMap);
      return next;
    } catch (metaError) {
      console.warn(`[DB] ⚠️ 写回版本元数据失败（业务数据已落库）：${metaError?.message || metaError}`);
      return null;
    }
  };

  /* 具名列型（离线资源库）：一行 = 一个资源，字段直接是业务列。
     同样改成"先 upsert 再删旧行"，否则"删成功、写失败"会把整张资源表清空。 */
  if (config.rowShaped) {
    const rows = buildRowShapedRows(value, now);
    const result = await writeCollectionRows(client, config.table, rows, { ...options, clear: clearIntent, now, reference });
    const writtenMeta = await commitWriteMeta();
    const report = { key, table: config.table, count: rows.length, ...result,
      rev: writtenMeta?.rev ?? null, updatedAt: writtenMeta?.updatedAt || now };
    logWriteSuccess(key, config, value, report);
    return report;
  }

  if (config.singleton) {
    // 传入 null 表示清空该设置（删行），避免写入违反 data not null 约束的空值
    if (value === null || value === undefined) {
      // 上面的空载荷防线已经拦住了"没有清空意图"的 null；走到这里说明是用户明确要清空
      const { error } = await client.from(config.table).delete().eq('id', key);
      if (error) throw error;
      const report = { key, table: config.table, count: 0 };
      logWriteSuccess(key, config, value, report);
      return report;
    }
    await upsertRows(client.from(config.table), [{ id: key, data: value, ord: 0, updated_at: now }]);
    const writtenMeta = await commitWriteMeta();
    const report = {
      key, table: config.table, count: 1,
      rev: writtenMeta?.rev ?? (options.meta?.rev ?? value?.meta?.rev ?? null),
      updatedAt: writtenMeta?.updatedAt || (options.meta?.updatedAt ?? value?.meta?.updatedAt ?? now),
    };
    logWriteSuccess(key, config, value, report);
    // 大单元：把体积 / 有内容模块数放进 report（Network 面板里就能看出写的是不是空壳），
    // 再回读一次，确认「库里到底有没有这一行、有没有内容」
    if (key === UNIT_DESIGN_KEY) {
      report.bytes = describeValueForLog(value).bytes;
      report.filledFields = unitDesignFilledFields(value);
      report.filledCount = report.filledFields.length;
      const verified = await verifyUnitDesignStored(client, config, key, value);
      if (verified) report.verified = verified;
    }
    return report;
  }

  const rows = config.objectMap
    ? Object.entries(value || {}).map(([mapKey, item]) => ({
      id: String(item?.date || mapKey),
      data: { ...(item || {}), date: item?.date || mapKey },
    }))
    : (Array.isArray(value) ? value : []).map(item => ({ id: String(item?.id ?? ''), data: item }));

  // 同 id 去重（批量导入时 id 会撞车 —— 这就是 duplicate key 的源头）
  const deduped = dedupeRowsById(rows);
  const payload = deduped.map((row, ord) => ({ ...row, ord, updated_at: now }));

  const result = await writeCollectionRows(client, config.table, payload, { ...options, clear: clearIntent, now, reference });
  const writtenMeta = await commitWriteMeta();
  const report = { key, table: config.table, count: payload.length, ...result,
    rev: writtenMeta?.rev ?? null, updatedAt: writtenMeta?.updatedAt || now };
  logWriteSuccess(key, config, value, report);
  return report;
}

/**
 * 🧹 物理删除「已退役云端键」的历史脏行。
 *
 *  pe_big_unit_design_v1（singleton）：老版本把它当单例写进 unit_designs 的
 *    空壳行，按 id = key 直接 DELETE 那一行。
 * ⛔ students 表已在 CloudBase 中 DROP，且早从 RETIRED_CLOUD_KEYS 摘除：
 *    这里绝不再对它发 SELECT / DELETE，避免每次同步产生 404 噪音。
 *
 * @param {object} client CloudBase 客户端（可注入假 client 做回归测试）
 * @param {string[]} keys 要清理的退役键；默认全部
 */
async function purgeRetiredKeys(client, keys = Object.keys(RETIRED_CLOUD_KEYS)) {
  const db = client || getSupabaseClient();
  if (!db) throw new Error('数据库未配置：请设置 SUPABASE_URL / SUPABASE_ANON_KEY（或 CloudBase 环境变量）');
  const report = [];
  const wanted = Array.isArray(keys) && keys.length ? keys : Object.keys(RETIRED_CLOUD_KEYS);
  for (const key of wanted) {
    const retired = RETIRED_CLOUD_KEYS[key];
    if (!retired) {
      report.push({ key, table: '—', status: 'skipped-unknown', count: 0 });
      continue;
    }
    try {
      /* PostgREST 的 DELETE 需要过滤条件：按 id = key 精确删那一行，绝不无过滤整表删。 */
      const { error, count } = await db.from(retired.table)
        .delete({ count: 'exact' })
        .eq('id', key);
      if (error) throw error;
      report.push({
        key, table: retired.table, status: 'ok', count: count ?? 0,
        deleted: true, retired: true,
      });
    } catch (error) {
      const message = error?.message || String(error);
      report.push({ key, table: retired.table, status: 'error', count: 0, message });
    }
  }
  return report;
}

/** 每个服务进程（同一个 client）只在第一次同步时清一次，避免每次 GET 都多打一条 DELETE */
let retiredCleanupPromise = null;
let retiredCleanupClient = null;
async function cleanupRetiredCloudKeys(client) {
  if (!client) return [];
  /* 注入不同的假 client 时重新计一次，否则回归测试里第二个环境拿不到自己的清理报告 */
  if (retiredCleanupClient !== client) {
    retiredCleanupPromise = null;
    retiredCleanupClient = client;
  }
  if (retiredCleanupPromise) return retiredCleanupPromise;
  retiredCleanupPromise = withTimeout(
    purgeRetiredKeys(client), RETIRED_CLEANUP_TIMEOUT_MS, '退役键清理',
  )
    .then(report => {
      const removed = report.filter(item => item.status === 'ok' && item.count > 0);
      console.log(
        `[DB] 🧹 退役键清理：${removed.length} 行历史脏数据已物理删除`
        + `（${removed.map(item => `${item.table}/${item.key}`).join('、') || '云端已无残留'}）`,
      );
      const failed = report.filter(item => item.status === 'error');
      if (failed.length) console.warn('[DB] ⚠️ 退役键清理失败：', failed);
      return report;
    })
    .catch(error => {
      retiredCleanupPromise = null;   // 下次同步再试，不影响本次读取
      console.warn(`[DB] ⚠️ 退役键清理异常（本次读取继续）：${error?.message || error}`);
      return [];
    });
  return retiredCleanupPromise;
}

/**
 * 一键清空本次运动会：按存储键定位到行，直接 DELETE（不是写空值，行彻底消失）。
 * 传 null / 未知键会被跳过；report 里逐键回报删了哪张表，便于排障。
 */
async function purgeMeetData(keys = MEET_DATA_KEYS, options = {}) {
  const client = options.client || getSupabaseClient();
  if (!client) throw new Error('数据库未配置：请设置 SUPABASE_URL / SUPABASE_ANON_KEY（或 CloudBase 环境变量）');

  const report = [];
  const wanted = Array.isArray(keys) ? keys : MEET_DATA_KEYS;
  for (const key of wanted) {
    const config = STORE_SCHEMA[key];
    if (!config) {
      report.push({ key, table: '—', status: 'skipped', count: 0 });
      continue;
    }
    try {
      const { error, count } = await client
        .from(config.table)
        .delete({ count: 'exact' })
        .eq('id', key);
      if (error) throw error;
      report.push({ key, table: config.table, status: 'ok', count: count ?? 1 });
    } catch (error) {
      report.push({
        key, table: config.table, status: 'error', count: 0,
        message: error?.message || String(error),
      });
    }
  }
  return report;
}

/** 批量写入（迁移工具用）：返回逐键结果 */
async function writeMany(values = {}, options = {}) {
  const report = [];
  for (const key of STORE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      report.push({ key, status: 'skipped', count: 0 });
      continue;
    }
    try {
      const result = await writeData(key, values[key], options);
      report.push({ key, status: 'ok', count: result.count, table: result.table });
    } catch (error) {
      // 空载荷被拒：这不是"迁移失败"，而是"这一项本地本来就没有，别去动云端"
      if (error?.code === 'EMPTY_PAYLOAD_REFUSED') {
        report.push({ key, status: 'skipped-empty', count: 0, message: error.message });
        continue;
      }
      report.push({ key, status: 'error', count: 0, message: error?.message || String(error) });
    }
  }
  /* 🧹 旧迁移脚本的 { values } 里可能还带着退役键（如 pe_big_unit_design_v1）。
     它们已不在 STORE_KEYS，上面的循环根本不会碰 —— 这里明确回一条 retired，
     让迁移页/排障日志看到"被拒绝"，而不是无声无息当成没这项。
     ⛔ students 表已彻底 DROP，pe_students 不在退役映射里，自然不会出现在这里。 */
  Object.keys(values).forEach(key => {
    if (!RETIRED_CLOUD_KEYS[key]) return;
    report.push({
      key, table: RETIRED_CLOUD_KEYS[key].table,
      status: 'retired', retired: true, rejected: true, count: 0,
      message: `${RETIRED_CLOUD_KEYS[key].label}：已退役，写入被拒绝`,
    });
  });
  return report;
}

module.exports = {
  STORE_SCHEMA,
  STORE_KEYS,
  MEET_DATA_KEYS,
  RETIRED_CLOUD_KEYS,
  RETIRED_TABLES,
  RETIRED_PURGE_SENTINEL,
  RETIRED_CLEANUP_TIMEOUT_MS,
  purgeRetiredKeys,
  cleanupRetiredCloudKeys,
  isSupabaseConfigured,
  getSupabaseClient,
  getConfigSource,
  getDBType,
  createClientFromConfig,
  readAllData,
  readMeta,
  writeMeta,
  normalizeVersionMeta,
  versionStale, meetProfile, meetIsTruncated, meetSettingsProfile, meetSettingsIncomplete,
  countTableRows,
  writeData,
  writeMany,
  purgeMeetData,
  inspectKey,
  // 具名列型（离线资源库）的行映射：导出便于回归测试直接验证列名与取值
  buildRowShapedRows,
  normalizeRow,
  // 写入安全相关：导出便于回归测试直接验证"用的是 upsert、且先写后删"
  dedupeRowsById,
  writeCollectionRows,
  chunkList,
  // 空载荷防线（含大单元空壳判定）
  EmptyPayloadError,
  UnknownKeyError,
  isEmptyPayload,
  unitDesignFilledFields,
  unitDesignHasContent,
  describeValueForLog,
  UNIT_DESIGN_KEY,
  // 读取超时 / 逐表耗时排障（导出便于回归测试驱动假 client）
  READ_TIMEOUT_MS,
  WRITE_TIMEOUT_MS,
  READ_TOTAL_BUDGET_MS,
  READ_HARD_STOP_MS,
  MAX_CONSECUTIVE_TIMEOUTS,
  COLD_START_RETRY_DELAY_MS,
  READ_CONCURRENCY,
  CORE_READ_KEYS,
  resolveReadKeys,
  SLOW_TABLE_MS,
  READ_ROW_LIMIT,
  readKey,
  withTimeout,
  createTimeoutFetch,
};
