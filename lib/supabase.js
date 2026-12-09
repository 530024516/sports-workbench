/**
 * 腾讯云 CloudBase PostgreSQL 客户端 + 数据读写（服务端专用）
 *
 * 环境变量：
 *   CLOUDBASE_ENV_ID           环境 ID（必填）
 *   CLOUDBASE_SERVICE_KEY      服务端 API Key（优先，绕过 RLS）
 *   CLOUDBASE_PUBLISHABLE_KEY  前端 Publishable Key（兜底）
 *
 * 文件名保留 supabase.js 只为兼容现有 import；底层已改为 CloudBase PG REST。
 * 本地 server.js 与 Vercel api/data.js 共用本模块，浏览器只与 /api/data 通信。
 */
const { CloudBaseRestClient } = require('./cloudbase-rest.js');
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

/** 表已被 DROP（手动执行 006_drop_students.sql 后）：清理时不再当成失败告警 */
function isMissingTableError(error) {
  const text = `${error?.code || ''} ${error?.message || error || ''}`.toLowerCase();
  /* 只认「表不存在」，别把 "column xxx does not exist" 之类的结构错误也当成已 Drop */
  return /42p01|pgrst205|could not find the table|relation .* does not exist|table .* does not exist/.test(text);
}

/**
 * ⏱ 读取严格超时（默认 8 秒）。
 * readAllData() 是【串行】逐表查询 STORE_SCHEMA 里的全部键（退役键已从 schema 摘除）：
 * 任意一张表挂住，后面的表都得陪着等，
 * 累加起来远超前端 REQUEST_TIMEOUT 的 20 秒 —— 后端绝不能傻等那么久。
 * 写入单独留 30 秒：整份大单元 upsert 比读取慢，套 8 秒会误伤正常保存。
 */
const READ_TIMEOUT_MS = Number(process.env.SUPABASE_READ_TIMEOUT_MS) || 8000;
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
 * 🌐 断网熔断：断网时每张表串行、每张等满 8 秒，会把整个请求和 Node 进程拖死。
 * 连续 2 张表超时 / 总耗时超过 12 秒，就判定「数据库整体不可达」：
 * 剩余表直接跳过并记入 errors，让后端立刻快速失败，前端安静用本地缓存。
 */
const READ_TOTAL_BUDGET_MS = Number(process.env.SUPABASE_READ_TOTAL_BUDGET_MS) || 12000;
const MAX_CONSECUTIVE_TIMEOUTS = 2;

/** 显式跳过名单：SUPABASE_SKIP_TABLES=offline_resources,fitness_records（表名或存储键都认） */
function skippedTables() {
  return new Set(String(process.env.SUPABASE_SKIP_TABLES || '')
    .split(',').map(item => item.trim()).filter(Boolean));
}

/**
 * 给 supabase-js 的底层 fetch 装超时：GET/HEAD 8 秒、写操作 30 秒。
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
  const envId = String(process.env.CLOUDBASE_ENV_ID || '').trim();
  // 服务端 Key 优先：用 Service Key 绕过前端 RLS，游客/管理员鉴权仍由 /api/data 层把关
  const key = String(process.env.CLOUDBASE_SERVICE_KEY || process.env.CLOUDBASE_PUBLISHABLE_KEY || '').trim();
  const url = envId ? `https://${envId}.api.tcloudbasegateway.com/v1/rdb/rest` : '';
  const source = process.env.CLOUDBASE_SERVICE_KEY ? 'service_key'
    : (process.env.CLOUDBASE_PUBLISHABLE_KEY ? 'publishable_key' : '');
  return { url, key, source };
}

function isSupabaseConfigured() {
  const { url, key } = readConfig();
  return Boolean(url && key);
}

/** 惰性创建并缓存客户端（环境变量在 serverless 冷启动时读取） */
function getSupabaseClient() {
  const { url, key, source } = readConfig();
  if (!url || !key) return null;
  if (cachedClient && cachedKeySource === `${url}|${key}`) return cachedClient;
  const timeoutFetch = createTimeoutFetch();
  /* CloudBase PG REST 无实时订阅、无 auth 自动刷新；所有请求都是短连接。
     网络不稳时仍由下面的总预算 + 连续超时熔断兜住。 */
  cachedClient = new CloudBaseRestClient({ baseURL: url, token: key, fetchImpl: timeoutFetch });
  cachedKeySource = `${url}|${key}`;
  cachedClient.__keySource = source;
  return cachedClient;
}

/** 清空专用客户端：所有方法（含分页 SELECT）都用 WRITE_TIMEOUT_MS，杜绝 8 秒误中断 */
function getClearClient() {
  const { url, key, source } = readConfig();
  if (!url || !key) return null;
  if (cachedClearClient && cachedClearKeySource === `${url}|${key}`) return cachedClearClient;
  const timeoutFetch = createTimeoutFetch(() => WRITE_TIMEOUT_MS);
  cachedClearClient = new CloudBaseRestClient({ baseURL: url, token: key, fetchImpl: timeoutFetch });
  cachedClearKeySource = `${url}|${key}`;
  cachedClearClient.__keySource = source;
  return cachedClearClient;
}

function getConfigSource() {
  const { source } = readConfig();
  return source;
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
    `[CloudBase] ✅ 写入成功 key=${key} table=${config.table} count=${result.count}`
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
    console.warn(`[CloudBase] ⚠️ ${config.table} 回读校验失败：${readBack.error}`);
    return null;
  }
  const { chars, bytes, preview } = describeValueForLog(readBack.value);
  const filled = unitDesignFilledFields(readBack.value);
  const expectedFields = unitDesignFilledFields(expected);
  console.log(
    `[CloudBase] 🔎 回读校验 ${config.table}（id=${key}）：行存在=${readBack.exists}`
    + ` | data ${chars} 字符 / ${bytes} 字节 | 有内容模块 ${filled.length}/10`
    + ` | 前 100 字符：${preview}`,
  );
  if (!readBack.exists || filled.length === 0) {
    console.warn(`[CloudBase] ⛔ ${config.table} 里读回来的仍是空数据！本次 POST 虽返回 ok，实际没落库。`);
  } else if (expectedFields.some(field => !filled.includes(field))) {
    console.warn(`[CloudBase] ⚠️ ${config.table} 回读缺少模块：${expectedFields.filter(field => !filled.includes(field)).join('、')}`);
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
    console.warn('[CloudBase] 表 id 列没有唯一约束，已自动改用「按 id 删除再插入」兜底：', message);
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
      console.log(`[CloudBase] 🗑️ ${tableName} 第 ${rounds} 轮删除 ${deleted} 行，剩余 ${remaining} 行`);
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
    console.log(`[CloudBase] 🗑️ 已清空 ${tableName}：共删除 ${removed} 行（${rounds} 轮），COUNT=0`);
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
      console.warn(`[CloudBase] 按 id 删除 ${chunk.length} 行，但服务端只确认删除 ${deletedCount} 行`);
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
  if (!db) throw new Error('CloudBase 未配置：缺少 CLOUDBASE_ENV_ID / CLOUDBASE_SERVICE_KEY');
  const { data, count, error } = await db
    .from(tableName).select('id', { count: 'exact', head: true });
  if (error) throw error;
  return typeof count === 'number' ? count : (Array.isArray(data) ? data.length : 0);
}

/** 读取单个键：具名列型 / 数组集合 / 对象集合 / 单例（带分页，不再被 1000 行截断） */
async function readKey(client, key, config) {
  /* ⛔ 退役键 / 退役表（如 pe_students → students）：一个 SELECT 都不许发。
     哪怕将来有人手滑把它重新注册进 STORE_SCHEMA，这里也会把它挡在读库之前。 */
  if (RETIRED_CLOUD_KEYS[key] || RETIRED_TABLES.has(config?.table)) {
    console.warn(`[CloudBase] ⛔ ${key}（${config?.table}）已退役，跳过读取：不再查询这张表`);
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

/**
 * 读取全部键（串行逐表 + 逐表计时 + 逐表容错 / 逐表跳过）
 * 逐表容错：某张表结构不对（例如缺 data 列）或超时时，只让该键为空并记入 errors，
 * 不影响其他表；前端会把 errors 里的键当成「没读到」，一律保留本地缓存。
 * ⚠️ 这里是 for 串行，不是 Promise.all —— 所以任何一张慢表都会把总耗时直接累加。
 */
async function readAllData(options = {}) {
  // client 可注入（回归测试用假客户端驱动完整读取链路，生产调用不传）
  const client = options.client || getSupabaseClient();
  if (!client) return null;
  /* 🧹 下次同步时顺手把退役键在云端残留的历史行物理删掉：
     · pe_big_unit_design_v1 → 删 unit_designs 里 id=key 的那一行；
     · pe_students           → 删光 students 整表（旧模块几百行学生数据）。
     每个服务进程只做一次，不拖慢后续同步；失败只告警，不影响这次读取。
     ⚠️ 这是 DELETE，不是 SELECT —— 退役表绝不参与下面的逐表查询循环。 */
  await cleanupRetiredCloudKeys(client);
  const data = {};
  const errors = [];
  const skip = skippedTables();
  const totalStarted = Date.now();
  const total = Object.keys(STORE_SCHEMA).length;
  let consecutiveTimeouts = 0;
  let circuitOpen = false;
  const quickSkip = (key, config, message) => {
    data[key] = null;
    errors.push({ key, table: config.table, message, skipped: true, circuitOpen: true });
  };
  for (const [key, config] of Object.entries(STORE_SCHEMA)) {
    /* ⛔ 双保险：退役键 / 退役表绝不进入查询循环（哪怕 schema 被误改回来）。
       students 表里那几百条废弃学生数据，从今往后一次都不会被拉出来。 */
    if (RETIRED_CLOUD_KEYS[key] || RETIRED_TABLES.has(config.table)) {
      console.warn(`[CloudBase] ⛔ ${key}（${config.table}）已退役：本次同步跳过，不查询该表`);
      continue;
    }
    /* 🌐 熔断：判定网络断开后，剩余表不再逐张等满 8 秒，直接快速跳过 */
    if (circuitOpen) {
      quickSkip(key, config, '数据库不可达，已快速跳过（断网熔断）');
      continue;
    }
    if (Date.now() - totalStarted > READ_TOTAL_BUDGET_MS) {
      circuitOpen = true;
      console.warn(`[CloudBase] ⛔ 读取总耗时超过 ${READ_TOTAL_BUDGET_MS}ms，判定数据库不可达；`
        + '剩余表全部快速跳过（避免断网时 17 表 × 8 秒套娃）');
      quickSkip(key, config, '读取总预算耗尽，已快速跳过');
      continue;
    }
    /* 慢表 / 脏数据表的「暂时跳过」：
       显式配 SUPABASE_SKIP_TABLES，或 SUPABASE_AUTO_SKIP_SLOW=1 时本进程已超时的表。
       跳过的键记入 errors → 前端 _applyCloud 的 failedKeys 会保留本地缓存，绝不覆盖。 */
    if (skip.has(config.table) || skip.has(key) || autoSkippedTables.has(config.table)) {
      data[key] = null;
      errors.push({ key, table: config.table, message: '已暂时跳过（疑似慢表/脏数据），本次使用本地缓存', skipped: true });
      console.warn(`[CloudBase] 读取表 ${config.table}（${key}）已暂时跳过：疑似慢表，前端会保留本地缓存`);
      continue;
    }
    const started = Date.now();
    try {
      data[key] = await readKey(client, key, config);
      const cost = Date.now() - started;
      consecutiveTimeouts = 0;
      console.log(`[CloudBase] 读取表 ${config.table}（${key}）耗时 ${cost} ms`);
      if (cost >= SLOW_TABLE_MS) {
        console.warn(`[CloudBase] ⚠️ 表 ${config.table}（${key}）偏慢（${cost} ms ≥ ${SLOW_TABLE_MS} ms）。`
          + ` 若是脏数据堆积，可在 .env.local 配 SUPABASE_SKIP_TABLES=${config.table} 暂时跳过，`
          + ' 或 SUPABASE_READ_LIMIT=200 限制拉取条数');
      }
    } catch (error) {
      const cost = Date.now() - started;
      const message = error?.message || String(error);
      /* 两种超时路径都算：底层 fetch 先 abort（Supabase 抛 AbortError），
         或 withTimeout 兜底先触发（SUPABASE_READ_TIMEOUT）。 */
      const timedOut = error?.code === 'SUPABASE_READ_TIMEOUT'
        || error?.name === 'AbortError'
        || /abort|timeout|超时|fetch failed|不可达/i.test(message);
      data[key] = null;
      errors.push({ key, table: config.table, message, costMs: cost, timedOut });
      console.warn(`[CloudBase] 读取表 ${config.table}（${key}）失败，耗时 ${cost} ms：${message}`);
      if (timedOut) {
        consecutiveTimeouts += 1;
        if (consecutiveTimeouts >= MAX_CONSECUTIVE_TIMEOUTS) {
          circuitOpen = true;
          console.warn(`[CloudBase] ⛔ 连续 ${consecutiveTimeouts} 张表超时（fetch failed / ${READ_TIMEOUT_MS}ms），`
            + '判定网络断开；剩余表快速跳过，后端立刻返回，前端安静回退本地缓存');
        }
      } else {
        consecutiveTimeouts = 0;
      }
      if (AUTO_SKIP_SLOW && timedOut) {
        autoSkippedTables.add(config.table);
        console.warn(`[CloudBase] ⏭ ${config.table} 已加入本进程临时跳过名单，后续 GET 不再等它（重启服务可重置）`);
      }
    }
  }
  console.log(`[CloudBase] 全部表读取完成，总耗时 ${Date.now() - totalStarted} ms`
    + `（成功 ${total - errors.length}/${total}，失败/跳过 ${errors.length}）`);
  // 全部失败 = 数据库整体不可用（连不上/密钥错），必须让上层报错并回退本地，
  // 否则前端会把"读不到"误认为"云端是空的"
  if (errors.length === total) {
    throw new Error(errors[0].message);
  }
  return { data, errors };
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
  if (!client) throw new Error('CloudBase 未配置：缺少 CLOUDBASE_ENV_ID / CLOUDBASE_SERVICE_KEY');
  /* 退役键：排障时明确告诉用户「它已经不上云了」。
     inspect 是只读诊断，不在这里删行 —— 删除由同步或 purge 指令负责。 */
  if (RETIRED_CLOUD_KEYS[key]) {
    const retired = RETIRED_CLOUD_KEYS[key];
    return {
      key, table: retired.table, label: retired.label,
      exists: false, count: 0, retired: true,
      wholeTable: Boolean(retired.wholeTable),
      hint: retired.wholeTable
        ? '该键已退役：学生信息模块已删除，名册由体测记录派生；students 表不再参与任何读取，'
          + '整表历史行会在下一次同步时物理删除，也可 POST {op:"purge",scope:"students"} 立即清理'
        : '该键已退役：大单元只存本机浏览器 localStorage，云端入口是 pe_offline_resources_v1；'
          + '云端的 unit_designs 历史行会在下一次同步时自动物理删除，也可 POST {op:"purge",scope:"unit-design"} 立即清理',
    };
  }
  const config = STORE_SCHEMA[key];
  if (!config) throw new Error(`未知的存储键：${key}`);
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
  if (!client) throw new Error('CloudBase 未配置：缺少 CLOUDBASE_ENV_ID / CLOUDBASE_SERVICE_KEY');

  /* ⛔ 已退役的键：pe_big_unit_design_v1（纯本机草稿）、pe_students（学生模块已删除）。
     老前端 / 旧迁移脚本偶尔还会把它们 POST 上来 —— 【直接拦截并拒绝】，一个 upsert 都不发。
     不抛错（免得触发前端重试风暴），而是明确回 retired:true / rejected:true，
     让 Network 面板一眼看出"这个键根本没写云端"。
     物理删除由【清理指令 purge】或【下次同步 readAllData()】统一完成。 */
  if (RETIRED_CLOUD_KEYS[key]) {
    const retired = RETIRED_CLOUD_KEYS[key];
    /* 不在这里 await 删除：老客户端的一次 POST 不该被删除操作的网络延迟拖住。 */
    console.log(`[CloudBase] 🧹 收到退役键 ${key} 的写入请求：已拒绝写入（0 次 upsert）；`
      + `${retired.table} 的历史行将在下次同步时物理删除`);
    return {
      key, table: retired.table, count: 0, status: 'retired', retired: true, rejected: true,
      reason: `${retired.label}：该键已从云端 schema 退役，写入被服务端拒绝`,
      cleanupHint: retired.wholeTable
        ? 'GET /api/data 同步时自动整表 DELETE；也可 POST {op:"purge",scope:"students"} 立即清理'
        : 'GET /api/data 同步时自动物理删除；也可 POST {op:"purge",scope:"unit-design"} 立即清理',
    };
  }

  const config = STORE_SCHEMA[key];
  if (!config) throw new Error(`未知的存储键：${key}`);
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

  /* 具名列型（离线资源库）：一行 = 一个资源，字段直接是业务列。
     同样改成"先 upsert 再删旧行"，否则"删成功、写失败"会把整张资源表清空。 */
  if (config.rowShaped) {
    const rows = buildRowShapedRows(value, now);
    const result = await writeCollectionRows(client, config.table, rows, { ...options, clear: clearIntent, now, reference });
    const report = { key, table: config.table, count: rows.length, ...result };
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
    const report = { key, table: config.table, count: 1 };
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
  const report = { key, table: config.table, count: payload.length, ...result };
  logWriteSuccess(key, config, value, report);
  return report;
}

/**
 * 🧹 物理删除「已退役云端键」的历史脏行。
 *
 * ① pe_big_unit_design_v1（singleton）：老版本把它当单例写进 unit_designs 的
 *    空壳行，按 id = key 直接 DELETE 那一行。
 * ② pe_students（wholeTable）：老版本把几百个学生一行一行写进 public.students，
 *    只删 id='pe_students' 是没用的 —— 必须整表 DELETE，把废数据一次清光。
 *    真要连表结构一起告别，可手动执行 006_drop_students.sql（DROP TABLE）。
 *
 * @param {object} client Supabase 客户端（可注入假 client 做回归测试）
 * @param {string[]} keys 要清理的退役键；默认全部
 */
async function purgeRetiredKeys(client, keys = Object.keys(RETIRED_CLOUD_KEYS)) {
  const db = client || getSupabaseClient();
  if (!db) throw new Error('CloudBase 未配置：缺少 CLOUDBASE_ENV_ID / CLOUDBASE_SERVICE_KEY');
  const report = [];
  const wanted = Array.isArray(keys) && keys.length ? keys : Object.keys(RETIRED_CLOUD_KEYS);
  for (const key of wanted) {
    const retired = RETIRED_CLOUD_KEYS[key];
    if (!retired) {
      report.push({ key, table: '—', status: 'skipped-unknown', count: 0 });
      continue;
    }
    try {
      const query = db.from(retired.table).delete({ count: 'exact' });
      /* PostgREST 的 DELETE 需要过滤条件：整表清就用「id 不等于哨兵」命中所有真实行，
         单例清就精确按 id = key 删那一行。绝不写成无过滤的 DELETE。 */
      const filtered = retired.wholeTable
        ? query.neq('id', RETIRED_PURGE_SENTINEL)
        : query.eq('id', key);
      const { error, count } = await filtered;
      if (error) throw error;
      report.push({
        key, table: retired.table, status: 'ok', count: count ?? 0,
        deleted: true, retired: true, wholeTable: Boolean(retired.wholeTable),
      });
    } catch (error) {
      const message = error?.message || String(error);
      /* 已经手动 DROP TABLE 了：这不是失败，也不用再告警刷屏 */
      if (isMissingTableError(error)) {
        report.push({
          key, table: retired.table, status: 'dropped', count: 0,
          deleted: false, retired: true, message: `${retired.table} 表已不存在，无需清理`,
        });
        continue;
      }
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
        `[CloudBase] 🧹 退役键清理：${removed.length} 行历史脏数据已物理删除`
        + `（${removed.map(item => `${item.table}/${item.key}`).join('、') || '云端已无残留'}）`,
      );
      const failed = report.filter(item => item.status === 'error');
      if (failed.length) console.warn('[CloudBase] ⚠️ 退役键清理失败：', failed);
      return report;
    })
    .catch(error => {
      retiredCleanupPromise = null;   // 下次同步再试，不影响本次读取
      console.warn(`[CloudBase] ⚠️ 退役键清理异常（本次读取继续）：${error?.message || error}`);
      return [];
    });
  return retiredCleanupPromise;
}

/**
 * 一键清空本次运动会：按存储键定位到行，直接 DELETE（不是写空值，行彻底消失）。
 * 传 null / 未知键会被跳过；report 里逐键回报删了哪张表，便于排障。
 */
async function purgeMeetData(keys = MEET_DATA_KEYS) {
  const client = getSupabaseClient();
  if (!client) throw new Error('CloudBase 未配置：缺少 CLOUDBASE_ENV_ID / CLOUDBASE_SERVICE_KEY');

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
  /* 🧹 旧迁移脚本的 { values } 里可能还带着退役键（如 pe_students）。
     它们已不在 STORE_KEYS，上面的循环根本不会碰 —— 这里明确回一条 retired，
     让迁移页/排障日志看到"被拒绝"，而不是无声无息当成没这项。 */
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
  readAllData,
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
  isEmptyPayload,
  unitDesignFilledFields,
  unitDesignHasContent,
  describeValueForLog,
  UNIT_DESIGN_KEY,
  // 读取超时 / 逐表耗时排障（导出便于回归测试驱动假 client）
  READ_TIMEOUT_MS,
  SLOW_TABLE_MS,
  READ_ROW_LIMIT,
  READ_TOTAL_BUDGET_MS,
  MAX_CONSECUTIVE_TIMEOUTS,
  readKey,
  withTimeout,
  createTimeoutFetch,
};
