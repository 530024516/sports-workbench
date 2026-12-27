/**
 * 田径运动会 · 多赛事数据模型（全站唯一真相源）
 *
 * 兼容策略：
 *   ① 旧版单场数据 pe_sports_meet_v1 = { athletes, registrations, heats, referees, schedule, results, ... }
 *      首次读取时自动迁移为一场默认赛事，所有报名 / 编排 / 日程 / 成绩 / 裁判字段原样保留，绝不丢失。
 *   ② 新版数据 pe_sports_meet_v1 = { version: 2, currentMeetId, meets: [ { id, name, startDate, endDate,
 *      location, rules, events, groups, units, athletes, registrations, heats, referees, schedule,
 *      results, eventFormats, createdAt, updatedAt } ] }
 *      所有赛事打包在同一个 Store 键内 → 天然复用 Store 云端同步、版本仲裁与备份自愈；
 *      切换赛事只改 currentMeetId，旧缓存版本更低时由云端仲裁覆盖，不会反向污染新赛事。
 *
 * 子模块（报名 / 赛程 / 成绩 / 裁判）通过 readCurrent() / writeCurrent() / writeCurrentCritical()
 * 读写「当前赛事」的扁平数据，内部字段结构不变，无需各自实现多赛事逻辑。
 */
(function (global) {
  'use strict';

  const KEY = 'pe_sports_meet_v1';
  const CONTAINER_VERSION = 2;
  const DEFAULT_NAME = () => `${new Date().getFullYear()}年田径运动会`;
  // 旧单场数据迁移必须用【稳定确定性 id】：readContainer() 每次调用都重新归一化，
  // 若用 makeId() 随机生成，则列表拿到的 id 与点击「进入」时再读到的 id 不一致 →「赛事不存在」。
  const LEGACY_MEET_ID = 'm_legacy_default';
  let lastMigrationLog = '';

  /** 小学田径常用项目库：过滤掉成人 / 不常用项（如 3000m、标枪、铁饼、撑杆跳等） */
  const EVENT_CATALOG = [
    { name: '50米', type: 'track', participation: 'individual', startMode: 'standing', lanes: 4, format: '预决赛', category: '短跑' },
    { name: '100米', type: 'track', participation: 'individual', startMode: 'standing', lanes: 4, format: '预赛+决赛', category: '短跑' },
    { name: '200米', type: 'track', participation: 'individual', startMode: 'standing', lanes: 4, format: '预赛+决赛', category: '短跑' },
    { name: '400米', type: 'track', participation: 'individual', startMode: 'standing', lanes: 4, format: '预决赛', category: '中跑' },
    { name: '800米', type: 'track', participation: 'individual', startMode: 'standing', lanes: 4, format: '决赛', category: '中跑' },
    { name: '4×100米接力', type: 'track', participation: 'team', startMode: 'standing', lanes: 4, format: '预决赛', relay: true, category: '接力' },
    { name: '50米迎面接力', type: 'track', participation: 'team', startMode: 'standing', lanes: 4, format: '决赛', relay: true, category: '接力' },
    { name: '跳远', type: 'field', participation: 'individual', startMode: '', lanes: 0, format: '三次取最好', category: '跳远' },
    { name: '立定跳远', type: 'field', participation: 'individual', startMode: '', lanes: 0, format: '三次取最好', category: '跳远' },
    { name: '跳高', type: 'field', participation: 'individual', startMode: '', lanes: 0, format: '逐高试跳', category: '跳高' },
    { name: '垒球掷远', type: 'field', participation: 'individual', startMode: '', lanes: 0, format: '三次取最好', category: '投掷' },
    { name: '沙包掷远', type: 'field', participation: 'individual', startMode: '', lanes: 0, format: '三次取最好', category: '投掷' },
    { name: '实心球', type: 'field', participation: 'individual', startMode: '', lanes: 0, format: '三次取最好', category: '投掷' },
    { name: '一分钟跳绳', type: 'field', participation: 'individual', startMode: '', lanes: 0, format: '一次计次', category: '跳绳' },
  ];

  const FIELD_DATA_KEYS = [
    'athletes', 'registrations', 'heats', 'laneCount', 'referees',
    'schedule', 'results', 'eventFormats',
    'events', 'groups', 'units',
  ];

  function makeId(prefix = 'm') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function nowISO() {
    return new Date().toISOString();
  }

  function defaultRules() {
    return {
      maxEventsPerPerson: 2,
      maxPerUnitPerEvent: 3,
      maxTeamsPerEvent: 1,
      inheritFrom: '',
    };
  }

  function normalizeRules(raw) {
    const source = isPlainObject(raw) ? raw : {};
    const num = (v, fallback) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : fallback);
    return {
      maxEventsPerPerson: num(source.maxEventsPerPerson, 2),
      maxPerUnitPerEvent: num(source.maxPerUnitPerEvent, 3),
      maxTeamsPerEvent: num(source.maxTeamsPerEvent, 1),
      inheritFrom: String(source.inheritFrom || ''),
    };
  }

  function emptyMeetData() {
    return {
      athletes: [], registrations: [], heats: [], laneCount: 4,
      referees: {}, schedule: null, results: {}, eventFormats: {},
      events: [], groups: [], units: [],
      qrTokens: [], qrRegistrationEnabled: true,
    };
  }

  /**
   * 全站唯一性别 / 组别归一化：male | female | mixed。
   * 兼容历史任何写法（男/男子/男子组/male/M、女/女子/女子组/female/F、混合/both/mixed/男女）。
   */
  function normalizeGenderGroup(value) {
    const text = String(value ?? '').trim().toLowerCase();
    if (!text) return 'male';
    if (['mixed', 'both', '混', '混合', '混合组', '男女', '男女混合'].includes(text) || /混合|男女/.test(text)) return 'mixed';
    if (['male', 'm', '男', '男生', '男子', '男子组', '1'].includes(text) || /^男/.test(text)) return 'male';
    if (['female', 'f', '女', '女生', '女子', '女子组', '2'].includes(text) || /^女/.test(text)) return 'female';
    return 'male';
  }

  /** 仅转换已识别的旧性别写法，未知值保持原样不猜测 */
  function canonicalGenderIfKnown(value) {
    const text = String(value ?? '').trim().toLowerCase();
    if (!text) return value;
    const known = ['male', 'm', '男', '男生', '男子', '男子组', '1',
      'female', 'f', '女', '女生', '女子', '女子组', '2',
      'mixed', 'both', '混', '混合', '混合组', '男女', '男女混合'];
    if (!known.includes(text) && !/^男/.test(text) && !/^女/.test(text) && !/混合|男女/.test(text)) return value;
    return normalizeGenderGroup(value);
  }

  /** 项目名标准化键（大小写/空白不敏感），供报名项目匹配与去重共用 */
  function eventKeyOf(name) {
    return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  /**
   * 清理旧脏数据：报名 / 编排 / 成绩里带着项目设置中不存在的旧项目名
   * （如「女子4×100米接力」，而项目设置只有「4×100米」）时，按当前项目设置重映射；
   * 编排明细只保留当前项目设置中真实存在的项目，避免脏项目占着页面。
   */
  function cleanDirtyEventNames(meet) {
    const events = Array.isArray(meet.events) ? meet.events : [];
    if (!events.length) return meet;
    const byKey = new Map();
    const eventByKey = new Map();
    events.forEach(ev => {
      const name = String(ev?.name || '').trim();
      if (!name) return;
      byKey.set(eventKeyOf(name), name);
      eventByKey.set(eventKeyOf(name), ev);
      const display = String(ev?.displayName || '').trim();
      if (display) {
        byKey.set(eventKeyOf(display), name);
        eventByKey.set(eventKeyOf(display), ev);
      }
    });
    const remap = name => {
      const key = eventKeyOf(name);
      if (!key) return null;
      if (byKey.has(key)) return byKey.get(key);
      const noGender = key.replace(/^(男子|女子|混合|男女)/, '');
      if (byKey.has(noGender)) return byKey.get(noGender);
      const noRelay = noGender.replace(/(接力|团体|集体)$/, '');
      return byKey.has(noRelay) ? byKey.get(noRelay) : null;
    };
    if (Array.isArray(meet.registrations)) {
      meet.registrations = meet.registrations.map(reg => {
        if (!isPlainObject(reg)) return reg;
        const canonical = remap(reg.eventName || reg.projectName || reg.name);
        if (!canonical) return reg;
        return { ...reg, eventName: canonical, projectName: canonical };
      });
    }
    if (Array.isArray(meet.heats)) {
      meet.heats = meet.heats.map(heat => {
        const canonical = remap(heat?.eventName);
        return canonical && canonical !== heat.eventName ? { ...heat, eventName: canonical } : heat;
      });
    }
    if (isPlainObject(meet.schedule) && Array.isArray(meet.schedule.entries)) {
      const seen = new Set();
      meet.schedule = {
        ...meet.schedule,
        entries: meet.schedule.entries
          .map(entry => {
            const canonical = remap(entry?.eventName);
            if (!canonical) return entry;
            const target = eventByKey.get(eventKeyOf(canonical));
            const isTeam = target?.participation === 'team';
            return {
              ...entry,
              eventName: canonical,
              projectName: canonical,
              // 团队项目按单位报名，不保留「女子4×100米」这类旧性别前缀
              ...(isTeam ? { genderGroup: target.gender || 'mixed' } : {}),
            };
          })
          .filter(entry => {
            const key = eventKeyOf(entry?.eventName);
            if (!byKey.has(key)) return false;
            const dup = `${key}|${normalizeGenderGroup(entry?.genderGroup)}|${Number(entry?.grade) || 0}`
              + `|${String(entry?.teamName || '')}|${Number(entry?.groupNumber) || 0}`;
            if (seen.has(dup)) return false;
            seen.add(dup);
            return true;
          }),
      };
    }
    if (isPlainObject(meet.results)) {
      const next = {};
      Object.entries(meet.results).forEach(([key, value]) => {
        const canonical = remap(key);
        next[canonical || key] = value;   // 成绩键可能是「3|male|50米」这类组合键，无匹配时原样保留
      });
      meet.results = next;
    }
    return meet;
  }

  /** 全站统一报名项目归一：兼容 projectId / projectName / eventName / events 数组 / 字符串 */
  function normalizeRegistrationProject(reg, events = []) {
    const list = Array.isArray(events) ? events : [];
    const byId = String(reg?.projectId || reg?.eventId || '').trim();
    const directName = String(reg?.eventName || reg?.projectName || reg?.name || '').trim();
    const eventsField = reg?.events;
    let nested = null;
    if (typeof eventsField === 'string') nested = eventsField;
    else if (Array.isArray(eventsField)) nested = eventsField.find(item => typeof item === 'string') || eventsField[0];
    else if (eventsField && typeof eventsField === 'object') {
      nested = eventsField.name || eventsField.eventName || eventsField.projectName || '';
    }
    const name = directName || String(typeof nested === 'string' ? nested : (nested?.name || nested?.eventName || '')).trim();
    /* 项目改名后只要 id 能对应，仍归属同一项目；无 id 时按标准化名称匹配 */
    const matched = (byId && list.find(e => String(e.id) === byId))
      || list.find(e => eventKeyOf(e.name) === eventKeyOf(name) || eventKeyOf(e.displayName) === eventKeyOf(name))
      || null;
    const finalName = matched?.name || name || byId;
    return {
      name: finalName,
      event: matched || null,
      isTeam: matched ? matched.participation === 'team'
        : (reg?.isTeamEvent === true || reg?.isTeam === true || /接力|团体|4\s*[x×]\s*100/i.test(finalName)),
    };
  }

  function normalizeEvent(raw = {}) {
    const source = isPlainObject(raw) ? raw : {};
    const name = String(source.name ?? '').trim();
    if (!name) return null;
    const type = source.type === 'field' || source.type === '田赛' ? 'field' : 'track';
    const participation = source.participation === 'team' || source.relay === true || /接力|团体|4\s*[x×*]\s*100/i.test(name)
      ? 'team' : 'individual';
    const gender = normalizeGenderGroup(source.gender || 'both');
    const group = String(source.group || '').trim();
    const displayName = String(source.displayName || '').trim() || name;
    const lanes = Number.isFinite(Number(source.lanes)) && Number(source.lanes) > 0
      ? Math.floor(Number(source.lanes)) : (type === 'track' ? 4 : 0);
    return {
      id: String(source.id || makeId('evt')),
      name, displayName, type, participation,
      startMode: type === 'field' ? '' : String(source.startMode || 'standing'),
      lanes: type === 'field' ? 0 : lanes,
      format: String(source.format || ''),
      gender, group,
      category: String(source.category || ''),
      createdAt: String(source.createdAt || nowISO()),
    };
  }

  /** 常用项目：按名称自动带出类型 / 参赛方式 / 起跑方式 / 道数 / 赛制 */
  function eventDefaultsFromCatalog(name) {
    const target = String(name || '').trim();
    return EVENT_CATALOG.find(item => item.name === target) || null;
  }

  /** 统一读取 Store：只做归一化，绝不写回 Store / 云端（需求 1.2 / 2.3） */
  function readContainer() {
    const raw = typeof Store !== 'undefined' && Store && typeof Store.read === 'function'
      ? Store.read(KEY, null) : null;
    return normalizeContainer(raw);
  }

  function isContainer(value) {
    return isPlainObject(value) && Array.isArray(value.meets);
  }

  /** 从旧数据里挑第一个非空字段值（兼容多种历史命名） */
  function firstText(...values) {
    for (const value of values) {
      const text = String(value ?? '').trim();
      if (text) return text;
    }
    return '';
  }

  /** 把旧项目数组（events / projectList / items / projects）归一为标准项目对象 */
  function normalizeEventList(raw) {
    const list = Array.isArray(raw)
      ? raw
      : (Array.isArray(raw?.events) ? raw.events
        : Array.isArray(raw?.projectList) ? raw.projectList
          : Array.isArray(raw?.items) ? raw.items
            : Array.isArray(raw?.projects) ? raw.projects : null);
    if (!list) return null;
    return list.map(item => normalizeEvent(typeof item === 'string' ? { name: item } : item)).filter(Boolean);
  }

  /**
   * 把旧单场结构或新容器结构归一为 { version:2, currentMeetId, meets:[] }。
   * 纯函数：不产生任何 Store 写入，不改动传入对象；结果对同一份输入稳定不变。
   */
  function normalizeContainer(raw) {
    if (isContainer(raw)) {
      const meets = raw.meets.filter(isPlainObject).map((meet, index) =>
        normalizeMeet({ ...meet, id: String(meet.id || `${LEGACY_MEET_ID}_${index}`) }));
      const currentMeetId = meets.some(m => m.id === String(raw.currentMeetId))
        ? String(raw.currentMeetId) : (meets[0]?.id || '');
      return { version: CONTAINER_VERSION, currentMeetId, meets };
    }
    if (!isPlainObject(raw)) {
      return { version: CONTAINER_VERSION, currentMeetId: '', meets: [] };
    }
    // 旧单场数据：判断是否含有业务字段，避免把空配置对象误当成一场赛事
    const hasLegacyData = FIELD_DATA_KEYS.some(field => raw[field] !== undefined && raw[field] !== null);
    if (!hasLegacyData) {
      return { version: CONTAINER_VERSION, currentMeetId: '', meets: [] };
    }
    const startDate = firstText(raw.startDate, raw.start, raw.date, raw.schedule?.settings?.date, raw.beginDate);
    const endDate = firstText(raw.endDate, raw.end, raw.finishDate, startDate);
    const location = firstText(raw.location, raw.place, raw.venue, raw.address);
    const name = firstText(raw.name, raw.title, raw.meetName, readLegacyTitle()) || DEFAULT_NAME();
    const legacyEvents = normalizeEventList(raw);
    const hasLegacyEvents = Array.isArray(legacyEvents) && legacyEvents.length > 0;
    const seed = {
      ...raw,
      id: String(raw.id || LEGACY_MEET_ID),
      name, startDate, endDate, location,
      rules: normalizeRules(raw.rules),
      referees: raw.referees ?? raw.judges ?? {},
      results: raw.results ?? {},
      createdAt: String(raw.createdAt || nowISO()),
      updatedAt: String(raw.updatedAt || nowISO()),
    };
    const meet = normalizeMeet(seed, { fillEventsFromLegacy: !hasLegacyEvents });
    const missing = ['startDate', 'endDate', 'location', 'events']
      .filter(field => !String(meet[field] ?? '').length && !(field === 'events' && meet.events.length));
    if (missing.length) {
      const signature = `${meet.id}|${meet.athletes.length}|${meet.registrations.length}|${missing.join(',')}`;
      if (signature !== lastMigrationLog) {
        lastMigrationLog = signature;
        console.info(`[MeetModel] 旧单场数据迁移：已保留 ${meet.athletes.length} 名运动员 / ${meet.registrations.length} 条报名 / ${meet.events.length} 个项目；`
          + `缺失字段 ${missing.join('、')}（仅内存归一，未覆盖云端）`);
      }
    }
    return { version: CONTAINER_VERSION, currentMeetId: meet.id, meets: [meet] };
  }

  function readLegacyTitle() {
    try {
      return String(typeof Store !== 'undefined' ? (Store.read('sportsMeetTitle', '') || '') : '').trim();
    } catch (error) { return ''; }
  }

  /** 规范化单场赛事：仅补默认字段，绝不删任何原有业务字段 */
  function normalizeMeet(raw, options = {}) {
    const source = isPlainObject(raw) ? raw : {};
    const base = emptyMeetData();
    const meet = { ...base, ...source };
    // 已有 id 一律字符串化；缺省 id 保持确定性，避免每次读取生成不同 id 导致「赛事不存在」
    meet.id = String(source.id || LEGACY_MEET_ID);
    meet.name = String(source.name || DEFAULT_NAME());
    meet.startDate = String(source.startDate || source.start || source.date || '');
    meet.endDate = String(source.endDate || source.end || meet.startDate);
    meet.location = String(source.location || source.place || '');
    meet.rules = normalizeRules(source.rules);
    meet.createdAt = String(source.createdAt || nowISO());
    meet.updatedAt = String(source.updatedAt || meet.createdAt);
    const events = normalizeEventList(source);
    meet.events = events || [];
    cleanDirtyEventNames(meet);
    meet.groups = Array.isArray(source.groups) ? source.groups : [];
    meet.units = Array.isArray(source.units) ? source.units : [];
    meet.qrRegistrationEnabled = source.qrRegistrationEnabled !== false;
    meet.qrTokens = Array.isArray(source.qrTokens)
      ? source.qrTokens.filter(item => isPlainObject(item) && item.token)
      : [];
    // 旧数据的性别/组别字段读取与保存时统一归一，不修改原始入参
    if (Array.isArray(meet.athletes)) {
      meet.athletes = meet.athletes.map(a => {
        if (!isPlainObject(a) || a.gender === undefined || a.gender === '') return a;
        const normalized = canonicalGenderIfKnown(a.gender);
        return normalized === a.gender ? a : { ...a, gender: normalized };
      });
    } else meet.athletes = [];
    if (Array.isArray(meet.registrations)) {
      meet.registrations = meet.registrations.map(reg => {
        if (!isPlainObject(reg) || reg.genderGroup === undefined || reg.genderGroup === '') return reg;
        const normalized = canonicalGenderIfKnown(reg.genderGroup);
        return normalized === reg.genderGroup ? reg : { ...reg, genderGroup: normalized };
      });
    } else meet.registrations = [];
    if (!Array.isArray(meet.heats)) meet.heats = [];
    if (!isPlainObject(meet.referees)) meet.referees = isPlainObject(source.judges) ? source.judges : {};
    // 成绩既可能是数组（成绩模块写入），也可能是按项目分组的对象（旧版 / 空对象），一律无损保留
    if (!Array.isArray(meet.results) && !isPlainObject(meet.results)) meet.results = {};
    if (!isPlainObject(meet.eventFormats)) meet.eventFormats = {};
    // 旧单场数据缺少 events 时，仅从报名 / 赛程项目名反推项目列表（纯内存，不写回云端）
    if (options.fillEventsFromLegacy && !meet.events.length) {
      meet.events = deriveEventsFromLegacy({ ...meet, events: [] });
    }
    return meet;
  }

  /** 当前赛事 id：URL ?meet= / #meet= 优先（iframe 切换赛事用），其次容器 currentMeetId */
  function activeMeetId(container) {
    const box = container || readContainer();
    let fromUrl = '';
    try {
      if (typeof window !== 'undefined') {
        if (window.location?.search) {
          fromUrl = new URLSearchParams(window.location.search).get('meet') || '';
        }
        if (!fromUrl && window.location?.hash) {
          fromUrl = new URLSearchParams(window.location.hash.slice(1)).get('meet') || '';
        }
      }
    } catch (error) { /* 忽略 */ }
    fromUrl = String(fromUrl || '');
    if (fromUrl && box.meets.some(m => String(m.id) === fromUrl)) return fromUrl;
    return String(box.currentMeetId || box.meets[0]?.id || '');
  }

  function getMeet(id, container) {
    const box = container || readContainer();
    const target = String(id || activeMeetId(box));
    return box.meets.find(meet => String(meet.id) === target) || null;
  }

  const getMeetById = getMeet;

  function getCurrentMeet(container) {
    return getMeet('', container);
  }

  /** 子模块统一读入口：返回当前赛事的扁平数据（含 id / name / meta 与原有全部字段） */
  function readCurrent(options = {}) {
    const box = readContainer();
    const opts = typeof options === 'string' ? { meetId: options } : (options || {});
    const id = String(opts.meetId || activeMeetId(box));
    const meet = box.meets.find(item => String(item.id) === id);
    return meet ? { ...meet } : null;
  }

  function writeContainer(container, options = {}) {
    if (typeof Store === 'undefined' || !Store || typeof Store.write !== 'function') {
      throw new Error('Store 未就绪，无法保存运动会数据');
    }
    return Store.write(KEY, container, options);
  }

  /** 把当前赛事的扁平数据写回容器（保留其它赛事 + 容器元字段），走 Store 版本仲裁 */
  function writeCurrent(data, options = {}) {
    const box = readContainer();
    const id = options.meetId || activeMeetId(box);
    if (!id) throw new Error('请先创建或选择一场赛事');
    const idx = box.meets.findIndex(meet => meet.id === id);
    if (idx < 0) throw new Error('当前赛事不存在或已被删除');
    const nextMeet = normalizeMeet({ ...box.meets[idx], ...(data || {}), id, updatedAt: nowISO() });
    const nextContainer = {
      version: CONTAINER_VERSION,
      currentMeetId: id,
      meets: box.meets.map((meet, i) => (i === idx ? nextMeet : meet)),
    };
    return writeContainer(nextContainer, options);
  }

  async function writeCurrentCritical(data, options = {}) {
    const box = readContainer();
    const id = options.meetId || activeMeetId(box);
    if (!id) return { ok: false, error: '请先创建或选择一场赛事', localSaved: true };
    const idx = box.meets.findIndex(meet => meet.id === id);
    if (idx < 0) return { ok: false, error: '当前赛事不存在或已被删除', localSaved: true };
    const prevMeet = box.meets[idx];
    const nextMeet = normalizeMeet({ ...prevMeet, ...(data || {}), id, updatedAt: nowISO() });
    /* 🛡️ 非报名设置不得因为传入 data 的 undefined / 空壳而丢失 */
    ['groups', 'units', 'events', 'referees', 'qrTokens', 'qrRegistrationEnabled', 'rules',
      'name', 'startDate', 'endDate', 'location', 'laneCount', 'eventFormats'].forEach(field => {
      if ((data || {})[field] === undefined && prevMeet[field] !== undefined) {
        nextMeet[field] = prevMeet[field];
      }
    });
    const nextContainer = {
      version: CONTAINER_VERSION,
      currentMeetId: id,
      meets: box.meets.map((meet, i) => (i === idx ? nextMeet : meet)),
    };
    if (typeof Store.writeCritical !== 'function') {
      writeContainer(nextContainer, options);
      return { ok: true, mode: 'local', localSaved: true };
    }
    return Store.writeCritical(KEY, nextContainer, options);
  }

  /** 只更新当前赛事的部分字段（先读最新容器，避免覆盖其它模块刚保存的数据） */
  function patchCurrent(patch, options = {}) {
    const latest = readCurrent(options);
    if (!latest) throw new Error('请先创建或选择一场赛事');
    return writeCurrent({ ...latest, ...(patch || {}) }, options);
  }

  /** 赛事列表（含统计摘要），按开始日期倒序 */
  function listMeets(container) {
    const box = container || readContainer();
    return box.meets.map(meet => ({
      id: meet.id,
      name: meet.name,
      startDate: meet.startDate,
      endDate: meet.endDate,
      location: meet.location,
      rules: meet.rules,
      createdAt: meet.createdAt,
      updatedAt: meet.updatedAt,
      athletesCount: Array.isArray(meet.athletes) ? meet.athletes.length : 0,
      registrationsCount: Array.isArray(meet.registrations) ? meet.registrations.length : 0,
      eventsCount: deriveEventsFromLegacy(meet).length,
      unitsCount: Array.isArray(meet.units) && meet.units.length
        ? meet.units.length : uniqueClassNames(meet.athletes).length,
    })).sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
  }

  /** 从旧报名 / 赛程数据推断项目列表（迁移旧赛事时让「项目设置」与「总览」有合理初值） */
  function deriveEventsFromLegacy(meet) {
    if (Array.isArray(meet.events) && meet.events.length) return meet.events;
    const names = new Set();
    (Array.isArray(meet.registrations) ? meet.registrations : []).forEach(item => {
      const name = normalizeRegistrationProject(item, []).name;
      if (name) names.add(name);
    });
    (meet.schedule?.entries || []).forEach(item => {
      const name = String(item?.eventName || '').trim();
      if (name) names.add(name);
    });
    return [...names].map(name => {
      const preset = eventDefaultsFromCatalog(name);
      return normalizeEvent({
        name,
        type: preset?.type || (/米|跑|接力/i.test(name) ? 'track' : 'field'),
        participation: preset?.participation || (/接力|团体/i.test(name) ? 'team' : 'individual'),
        startMode: preset?.startMode || '',
        lanes: preset?.lanes ?? 4,
        format: preset?.format || '',
        category: preset?.category || '',
      });
    }).filter(Boolean);
  }

  /** 新建赛事：选择沿用时只复制项目列表、赛制、限报规则，不复制报名 / 编排 / 成绩 / 裁判 */
  function createMeet(payload = {}) {
    const name = String(payload.name || '').trim();
    const startDate = String(payload.startDate || '').trim();
    const endDate = String(payload.endDate || '').trim();
    if (!name) return { ok: false, reason: '请填写赛事名称' };
    if (!startDate) return { ok: false, reason: '请选择开始日期' };
    if (!endDate) return { ok: false, reason: '请选择结束日期' };
    if (endDate < startDate) return { ok: false, reason: '结束日期不能早于开始日期' };

    const box = readContainer();
    const inheritFrom = String(payload.inheritFrom || '').trim();
    const source = inheritFrom ? box.meets.find(meet => meet.id === inheritFrom) : null;
    if (inheritFrom && !source) return { ok: false, reason: '沿用的历史赛事不存在' };

    const base = emptyMeetData();
    const rules = normalizeRules(payload.rules || (source ? source.rules : null));
    rules.inheritFrom = source ? source.id : '';
    const events = source
      ? deriveEventsFromLegacy(source).map(item => normalizeEvent({ ...item, id: makeId('evt') })).filter(Boolean)
      : [];
    const newMeet = normalizeMeet({
      ...base,
      id: makeId('m'),
      name,
      startDate,
      endDate,
      location: String(payload.location || '').trim(),
      rules,
      events,
      laneCount: source?.laneCount || 4,
      schedule: source?.schedule ? {
        version: 1,
        settings: { ...(source.schedule.settings || {}), date: startDate },
        entries: [],
      } : null,
      createdAt: nowISO(),
      updatedAt: nowISO(),
    });
    const nextContainer = {
      version: CONTAINER_VERSION,
      currentMeetId: newMeet.id,
      meets: [...box.meets, newMeet],
    };
    writeContainer(nextContainer);
    return { ok: true, meet: newMeet, container: nextContainer };
  }

  /** 导入完整赛事（含报名/编排/日程/成绩/裁判）：始终创建新赛事，绝不覆盖已有赛事 */
  function importMeet(payload) {
    if (!isPlainObject(payload)) return { ok: false, reason: '赛事数据格式不正确' };
    const source = isContainer(payload)
      ? (payload.meets.find(item => isPlainObject(item)) || null)
      : payload;
    if (!source) return { ok: false, reason: '未找到可导入的赛事数据' };
    const startDate = String(source.startDate || source.start || source.date || '').trim();
    if (!startDate) return { ok: false, reason: '导入文件缺少开始日期' };
    if (source.endDate && String(source.endDate) < startDate) {
      return { ok: false, reason: '结束日期不能早于开始日期' };
    }
    const box = readContainer();
    const imported = normalizeMeet({
      ...emptyMeetData(),
      ...source,
      id: makeId('m'),
      name: String(source.name || '').trim() || DEFAULT_NAME(),
      startDate,
      endDate: String(source.endDate || source.end || startDate),
      rules: { ...defaultRules(), ...(isPlainObject(source.rules) ? source.rules : {}), inheritFrom: '' },
      createdAt: nowISO(),
      updatedAt: nowISO(),
    });
    const nextContainer = {
      version: CONTAINER_VERSION,
      currentMeetId: imported.id,
      meets: [...box.meets, imported],
    };
    writeContainer(nextContainer);
    return { ok: true, meet: imported, container: nextContainer };
  }

  function updateMeet(id, patch = {}) {
    const box = readContainer();
    const idx = box.meets.findIndex(meet => meet.id === id);
    if (idx < 0) return { ok: false, reason: '赛事不存在' };
    const current = box.meets[idx];
    const name = patch.name !== undefined ? String(patch.name).trim() : current.name;
    const startDate = patch.startDate !== undefined ? String(patch.startDate).trim() : current.startDate;
    const endDate = patch.endDate !== undefined ? String(patch.endDate).trim() : current.endDate;
    if (!name) return { ok: false, reason: '请填写赛事名称' };
    if (!startDate || !endDate) return { ok: false, reason: '请填写起止日期' };
    if (endDate < startDate) return { ok: false, reason: '结束日期不能早于开始日期' };
    const nextMeet = normalizeMeet({
      ...current,
      ...patch,
      id,
      name, startDate, endDate,
      rules: patch.rules ? normalizeRules({ ...current.rules, ...patch.rules }) : current.rules,
      updatedAt: nowISO(),
    });
    const nextContainer = {
      version: CONTAINER_VERSION,
      currentMeetId: box.currentMeetId,
      meets: box.meets.map((meet, i) => (i === idx ? nextMeet : meet)),
    };
    writeContainer(nextContainer);
    return { ok: true, meet: nextMeet, container: nextContainer };
  }

  /**
   * 清空【当前赛事】的所有报名及报名派生数据（强一致写入云端）。
   * 仅清 athletes / registrations / heats / schedule / results 等派生字段；
   * 完整保留 events 项目设置、groups/units 组别单位、referees 裁判、qrTokens、
   * 赛事基本信息与规则，以及容器内的其它赛事。
   * noClearChannel=true：这是一次保留容器的结构性覆写，绝不能走整键 _persistClear()。
   */
  async function clearCurrentRegistrations(options = {}) {
    /* ⛔ 这里【绝不调用 Store.pullCloudOnly()】：只读拉取会带来 _applyCloud →
       store:sync → 重绘的回声链，与写入互相触发形成循环。
       改为静默刷新云端基底（只更新 _lastCloudValues，不派发、不重绘），
       再由 writeCurrentCritical → Store.writeCritical 的 _reconcileStructuralClear
       基于云端最新组别/单位/项目合并，绝不会用旧快照抹掉别人刚加的组别。 */
    if (typeof Store !== 'undefined' && typeof Store.refreshCloudBaseline === 'function') {
      await Store.refreshCloudBaseline([KEY]);
    }
    const latest = readCurrent(options);
    if (!latest) return { ok: false, error: '请先创建或选择一场赛事' };
    /* 浅合并字段更新：在「最新」meet 副本上只覆盖报名派生字段，
       完整保留 groups / units / events / referees / qrTokens / 规则 / 日期地点等非报名数据。 */
    const box = readContainer();
    const currentBase = box.meets.find(meet => String(meet.id) === String(latest.id)) || {};
    const cleared = { ...currentBase, ...latest };
    ['groups', 'units', 'events', 'referees', 'qrTokens', 'qrRegistrationEnabled', 'rules',
      'name', 'startDate', 'endDate', 'location', 'laneCount', 'eventFormats'].forEach(field => {
      if (currentBase[field] !== undefined && cleared[field] === undefined) cleared[field] = currentBase[field];
    });
    const derived = {
      athletes: [], registrations: [], heats: [], schedule: null, results: {},
    };
    // 兼容历史 / 其它模块可能写入的报名派生字段，按原字段类型清空
    const extraDerived = ['preGroups', 'pregroups', 'rankings', 'ranking',
      'teamScores', 'teamRankings', 'startList', 'startingList'];
    extraDerived.forEach(field => {
      if (!Object.prototype.hasOwnProperty.call(cleared, field)) return;
      const value = cleared[field];
      cleared[field] = Array.isArray(value) ? [] : (isPlainObject(value) ? {} : null);
    });
    Object.assign(cleared, derived);
    return writeCurrentCritical(cleared, {
      ...options,
      label: '清空当前赛事报名',
      noClearChannel: true,
    });
  }

  /** 删除一场赛事：只移除该赛事数据，其它赛事完全不受影响 */
  function deleteMeet(id, options = {}) {
    const box = readContainer();
    const idx = box.meets.findIndex(meet => meet.id === id);
    if (idx < 0) return { ok: false, reason: '赛事不存在' };
    const meets = box.meets.filter(meet => meet.id !== id);
    const currentMeetId = box.currentMeetId === id ? (meets[0]?.id || '') : box.currentMeetId;
    const nextContainer = { version: CONTAINER_VERSION, currentMeetId, meets };
    // force=true：用户已二次确认删除整场赛事，允许 meets 数组减少
    // confirmCloud=true：由调用方 await Store.clearCloudConfirmed() 拿到云端确认结果再提示成功
    writeContainer(nextContainer, {
      force: true,
      ...(options.confirmCloud === true ? { push: false } : {}),
    });
    return { ok: true, container: nextContainer };
  }

  function selectMeet(id) {
    const box = readContainer();
    if (!box.meets.some(meet => meet.id === id)) return { ok: false, reason: '赛事不存在' };
    writeContainer({ ...box, currentMeetId: id });
    return { ok: true };
  }

  /** 总览进度统计：返回赛前 / 比赛 / 赛后三列卡片所需的全部数字 */
  function computeOverview(meet) {
    const m = normalizeMeet(meet || {});
    const events = deriveEventsFromLegacy(m);
    const totalEvents = events.length;
    const units = Array.isArray(m.units) && m.units.length
      ? m.units
      : uniqueClassNames(m.athletes).map(name => ({ id: name, name }));
    const totalUnits = units.length;
    const athletes = Array.isArray(m.athletes) ? m.athletes : [];
    const registrations = Array.isArray(m.registrations) ? m.registrations : [];
    const entries = m.schedule?.entries || [];
    const results = isPlainObject(m.results) ? m.results : {};

    // 报名：已有报名记录（运动员或报名行）的单位数 / 总单位数
    const registeredUnits = new Set();
    athletes.forEach(a => { const c = String(a?.className || '').trim(); if (c) registeredUnits.add(c); });
    registrations.forEach(r => {
      const athlete = athletes.find(a => a.id === r.athleteId);
      const c = String(r?.className || athlete?.className || '').trim();
      if (c) registeredUnits.add(c);
    });
    const completedUnits = totalUnits
      ? units.filter(u => registeredUnits.has(String(u.name || u.id))).length
      : registeredUnits.size;
    const totalUnitsForRatio = totalUnits || registeredUnits.size;

    // 日程：已排时间（有 startAt）的轮次 / 总轮次
    const scheduledRounds = entries.filter(e => e?.startAt).length;
    const totalRounds = entries.length;

    // 首轮编排：已编排项目数 / 总项目数（已排定时间或已进入 heats 的项目）
    const arrangedEvents = new Set();
    entries.filter(e => e?.startAt).forEach(e => {
      const key = String(e?.eventName || '').trim();
      if (key) arrangedEvents.add(key);
    });
    (Array.isArray(m.heats) ? m.heats : []).forEach(h => {
      const key = String(h?.eventName || '').trim();
      if (key) arrangedEvents.add(key);
    });
    const arrangedEventCount = totalEvents
      ? events.filter(e => arrangedEvents.has(e.name)).length
      : arrangedEvents.size;
    const totalEventsForArrange = totalEvents || arrangedEvents.size;

    // 成绩：已录入轮次 / 总轮次（results 里有 bestValue / rank 的记录）
    const resultRecords = collectResultRecords(results);
    const scoredResultEvents = new Set(resultRecords.filter(r => r.hasValue).map(r => r.eventKey).filter(Boolean));
    // 团体总分：已产生积分的项目数 / 总项目
    const scoredEvents = new Set(resultRecords.filter(r => Number(r.points) > 0).map(r => r.eventName).filter(Boolean));

    const eventLabel = entry => `${normalizeGenderGroup(entry?.genderGroup) === 'female' ? '女子' : '男子'}${String(entry?.eventName || '').trim()}`;
    const roundText = entry => entry?.round === 'final' ? '决赛'
      : entry?.round === 'preliminary' ? '预赛' : '';

    // 卡片下方灰色小字说明，全部由当前赛事实际数据推导
    const pendingSchedule = entries.filter(entry => !entry?.startAt);
    const scheduleHint = pendingSchedule.length
      ? `轮次已排时间 ${eventLabel(pendingSchedule[0])}等${pendingSchedule.length}个未排时间`
      : (totalRounds ? '轮次已排时间' : '尚未编排日程');
    const pendingArrange = totalEvents
      ? events.filter(event => !arrangedEvents.has(event.name))
      : [];
    const arrangeHint = pendingArrange.length
      ? `项目首轮已编排 ${pendingArrange[0].name}等${pendingArrange.length}个待编排`
      : (totalEvents ? '项目首轮已编排' : '尚未设置项目');
    const scoredNames = new Set(resultRecords.filter(r => r.hasValue)
      .map(r => String(r.eventName || '').trim()).filter(Boolean));
    const pendingResult = entries.find(entry => !scoredNames.has(String(entry?.eventName || '').trim()));
    const resultsHint = pendingResult
      ? `轮次已完成 ${eventLabel(pendingResult)} ${roundText(pendingResult)} 待录成绩`.replace(/\s+/g, ' ').trim()
      : (totalRounds ? '轮次已完成' : '暂无成绩轮次');

    const cards = [
      { id: 'events', column: 'pre', label: '项目', done: totalEvents, total: totalEvents, target: 'events', hint: '' },
      { id: 'units', column: 'pre', label: '参赛单位', done: totalUnits, total: totalUnits, target: 'registration', hint: '' },
      {
        id: 'registration', column: 'pre', label: '报名', done: completedUnits, total: totalUnitsForRatio,
        target: 'registration',
        hint: totalUnitsForRatio ? (completedUnits >= totalUnitsForRatio ? '单位已报名' : `单位已报名，${totalUnitsForRatio - completedUnits} 个单位待报名`) : '请录入参赛单位与报名',
      },
      { id: 'schedule', column: 'pre', label: '日程', done: scheduledRounds, total: totalRounds, target: 'schedule', hint: scheduleHint },
      { id: 'heats', column: 'pre', label: '首轮编排', done: arrangedEventCount, total: totalEventsForArrange, target: 'arrange', hint: arrangeHint },
      { id: 'results', column: 'during', label: '成绩', done: scoredResultEvents.size, total: totalRounds || scoredResultEvents.size, target: 'results', hint: resultsHint },
      { id: 'teamScore', column: 'post', label: '团体总分', done: scoredEvents.size, total: totalEvents, target: 'export', hint: '项目已计分' },
    ].map((card, index) => ({
      ...card,
      step: index + 1,
      complete: card.total > 0 && card.done >= card.total,
      displayValue: (card.id === 'events' || card.id === 'units') ? `${card.done}` : `${card.done}/${card.total}`,
    }));

    const firstIncomplete = cards.find(card => !card.complete) || null;
    return { cards, firstIncomplete, events, units, totals: { totalEvents, totalUnits, totalRounds } };
  }

  function uniqueClassNames(athletes) {
    const set = new Set();
    (Array.isArray(athletes) ? athletes : []).forEach(a => {
      const name = String(a?.className || '').trim();
      if (name) set.add(name);
    });
    return [...set];
  }

  function collectResultRecords(results) {
    const list = [];
    Object.keys(results || {}).forEach(eventKey => {
      const eventResult = results[eventKey];
      if (!isPlainObject(eventResult)) return;
      // 兼容 { entries: [...] } 与直接 { [entryKey]: {...} } 两种结构
      const entries = Array.isArray(eventResult.entries)
        ? eventResult.entries
        : Object.values(eventResult).filter(isPlainObject);
      entries.forEach(item => {
        list.push({
          eventKey,
          eventName: String(item.eventName || eventKey.split('|').pop() || ''),
          hasValue: item.bestValue !== undefined && item.bestValue !== null && item.bestValue !== '',
          points: Number(item.points) || 0,
        });
      });
    });
    return list;
  }

  const MeetModel = {
    KEY, CONTAINER_VERSION, EVENT_CATALOG,
    makeId, isPlainObject, defaultRules, normalizeRules, emptyMeetData,
    normalizeGenderGroup, eventKeyOf, normalizeRegistrationProject,
    normalizeEvent, eventDefaultsFromCatalog, deriveEventsFromLegacy,
    normalizeContainer, normalizeMeet, cleanDirtyEventNames, isContainer,
    readContainer, activeMeetId, getMeet, getMeetById, getCurrentMeet, readCurrent,
    writeContainer, writeCurrent, writeCurrentCritical, patchCurrent,
    listMeets, createMeet, importMeet, updateMeet, deleteMeet, selectMeet,
    clearCurrentRegistrations, computeOverview, uniqueClassNames,
  };

  global.MeetModel = MeetModel;
})(typeof window !== 'undefined' ? window : globalThis);
