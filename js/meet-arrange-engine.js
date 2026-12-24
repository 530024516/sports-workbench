/**
 * 运动会编排引擎（纯数据层，无 DOM 副作用）
 *
 * 职责：
 *  1. buildArrangement() —— 按报名生成【只含分组、顺序、道次、场地】的编排条目，
 *     不把具体日期/时间写进结果；沿用径赛按距离连排、多场地并行、长跑恢复保护、
 *     同单位分散、均衡人数、同年级随机编排等原有规则。
 *  2. assignTimes() / clearTimes() —— 日程页统一排时间 / 清空时间。
 *  3. findScheduleConflicts() —— 兼项撞车与长跑体能恢复不足检测。
 *
 * 兼容：旧编排条目带 startAt/dateKey 时原样可读；重新编排默认继承已排时间，
 * 未排时间的条目标记 timePlanned:false，由日程页统一安排。
 */
'use strict';

const MeetArrangeEngine = (() => {
  const TRACK_LANE_OPTIONS = [4, 5, 6, 7, 8];
  const DEFAULT_TRACK_LANES = 4;
  const DEFAULT_CHECKIN_MINUTES = 15;
  const DEFAULT_LONG_RUN_RECOVERY_MINUTES = 60;
  const LONG_RUN_MIN_METERS = 400;
  const RECOVERY_MINUTES_MIN = 0;
  const RECOVERY_MINUTES_MAX = 180;
  const DEFAULT_SESSIONS = [
    { key: 'morning', label: '上午', start: '08:30', end: '12:00' },
    { key: 'afternoon', label: '下午', start: '13:30', end: '17:00' },
  ];
  const DAY_TOTAL_OPTIONS = [1, 1.5, 2, 2.5, 3, 3.5, 4];
  const DEFAULT_DAY_TOTAL = 2;
  const DEFAULT_TRACK_DURATION = 12;
  const DEFAULT_FIELD_DURATION = 45;
  const DEFAULT_EVENT_FORMAT = 'one-shot';
  const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
  const TRACK_DISTANCE_ORDER = [50, 100, 150, 200, 300, 400, 600, 800, 1000, 1500];

  const VENUE_RESOURCES = [
    { key: 'track', name: '跑道', icon: '🏃', tone: 'track', note: `${DEFAULT_TRACK_LANES} 条跑道` },
    { key: 'sandpit', name: '沙坑', icon: '🏖️', tone: 'sandpit', note: '急行跳远专用，串行' },
    { key: 'standingjump', name: '立定跳远区/平地', icon: '📏', tone: 'standingjump', note: '平地/垫子，与沙坑并行' },
    { key: 'throwing', name: '投掷区', icon: '🎯', tone: 'throwing', note: '全校仅 1 个，串行' },
    { key: 'highjump', name: '跳高区', icon: '🤸', tone: 'highjump', note: '全校仅 1 个，串行' },
  ];

  /* ---------------- 基础工具 ---------------- */

  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (Number.isNaN(num)) return fallback;
    if (num === Infinity) return max;
    if (num === -Infinity) return min;
    return Math.min(max, Math.max(min, num));
  }

  /** 全站统一性别值 male | female | mixed（与 MeetModel.normalizeGenderGroup 同源） */
  function normalizeGenderGroup(value) {
    if (typeof MeetModel !== 'undefined' && typeof MeetModel.normalizeGenderGroup === 'function') {
      return MeetModel.normalizeGenderGroup(value);
    }
    const text = String(value ?? '').trim().toLowerCase();
    if (['mixed', 'both', '混', '混合', '混合组', '男女', '男女混合'].includes(text) || /混合|男女/.test(text)) return 'mixed';
    if (['female', 'f', '女', '女生', '女子', '女子组', '2'].includes(text) || /^女/.test(text)) return 'female';
    return 'male';
  }

  function normalizeGender(value) {
    const group = normalizeGenderGroup(value);
    return group === 'female' ? '女子组' : group === 'mixed' ? '混合组' : '男子组';
  }

  function gradeTextOf(grade) {
    const map = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六' };
    const num = Number(grade);
    return map[num] ? `${map[num]}年级` : '';
  }

  function roundLabel(entry) {
    if (entry.round === 'preliminary') return `预赛第${entry.groupNumber}组`;
    if (entry.round === 'final') return entry.groupNumber > 1 ? `决赛第${entry.groupNumber}组` : '决赛';
    return '田赛';
  }

  function eventIdentity(eventName, genderGroup, grade) {
    return `${grade}|${normalizeGenderGroup(genderGroup)}|${String(eventName ?? '').trim().toLowerCase()}`;
  }

  function scheduleId() {
    return globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function formatDateTimeLocal(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  function formatDateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function formatClock(date) {
    const time = date instanceof Date ? date.getTime() : Number(date);
    if (!Number.isFinite(time)) return '--:--';
    return `${pad2(new Date(time).getHours())}:${pad2(new Date(time).getMinutes())}`;
  }

  function formatTimelineMoment(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return '待安排';
    return `${formatDateKey(date)} ${formatClock(date)}`;
  }

  function addMinutes(date, minutes) {
    return new Date(date.getTime() + minutes * 60000);
  }

  function addDays(date, days) {
    const next = new Date(date.getTime());
    next.setDate(next.getDate() + days);
    return next;
  }

  function normalizeLaneCount(value) {
    const lanes = Number(value);
    return TRACK_LANE_OPTIONS.includes(lanes) ? lanes : DEFAULT_TRACK_LANES;
  }

  function normalizeDuration(value, fallback, min, max) {
    const minutes = Number(value);
    if (!Number.isFinite(minutes)) return fallback;
    return Math.min(max, Math.max(min, Math.round(minutes)));
  }

  function normalizeDayTotal(value) {
    const days = Number(value);
    if (DAY_TOTAL_OPTIONS.includes(days)) return days;
    if (!Number.isFinite(days)) return DEFAULT_DAY_TOTAL;
    return DAY_TOTAL_OPTIONS.reduce((best, option) =>
      (Math.abs(option - days) < Math.abs(best - days) ? option : best), DAY_TOTAL_OPTIONS[0]);
  }

  function normalizeRecoveryMinutes(value) {
    if (value === undefined || value === null || String(value).trim() === '') {
      return DEFAULT_LONG_RUN_RECOVERY_MINUTES;
    }
    const minutes = Number(value);
    if (!Number.isFinite(minutes)) return DEFAULT_LONG_RUN_RECOVERY_MINUTES;
    return Math.min(RECOVERY_MINUTES_MAX, Math.max(RECOVERY_MINUTES_MIN, Math.round(minutes)));
  }

  function defaultSessionTimes(overrides = {}) {
    const clean = {};
    Object.entries(overrides || {}).forEach(([key, value]) => {
      const text = String(value ?? '').trim();
      if (TIME_PATTERN.test(text)) clean[key] = text;
    });
    return {
      morningStart: DEFAULT_SESSIONS[0].start,
      morningEnd: DEFAULT_SESSIONS[0].end,
      afternoonStart: DEFAULT_SESSIONS[1].start,
      afternoonEnd: DEFAULT_SESSIONS[1].end,
      ...clean,
    };
  }

  function buildSessionPlan(days, times = {}) {
    const total = normalizeDayTotal(days);
    const dayCount = Math.ceil(total);
    const lastDayIsHalf = Math.abs(total % 1 - 0.5) < 1e-6;
    const time = defaultSessionTimes(times);
    const plan = [];
    for (let dayIndex = 0; dayIndex < dayCount; dayIndex += 1) {
      const isLastDay = dayIndex === dayCount - 1;
      plan.push({ key: `day${dayIndex + 1}-morning`, dayIndex, label: '上午', start: time.morningStart, end: time.morningEnd });
      if (!isLastDay || !lastDayIsHalf) {
        plan.push({ key: `day${dayIndex + 1}-afternoon`, dayIndex, label: '下午', start: time.afternoonStart, end: time.afternoonEnd });
      }
    }
    return plan;
  }

  function buildSessions(dateValue, sessions = DEFAULT_SESSIONS) {
    const base = new Date(`${String(dateValue).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(base.getTime())) return [];
    return (Array.isArray(sessions) ? sessions : DEFAULT_SESSIONS)
      .map(session => {
        const dayIndex = Number.isInteger(session?.dayIndex) ? session.dayIndex : 0;
        const dayDate = addDays(base, dayIndex);
        const [startHour, startMinute] = String(session?.start ?? '').split(':');
        const [endHour, endMinute] = String(session?.end ?? '').split(':');
        const start = new Date(dayDate);
        start.setHours(Number(startHour), Number(startMinute), 0, 0);
        const end = new Date(dayDate);
        end.setHours(Number(endHour), Number(endMinute), 0, 0);
        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
        if (end.getTime() <= start.getTime()) return null;
        return { key: session.key || '', label: session.label || '', dayIndex, dateKey: formatDateKey(dayDate), start, end };
      })
      .filter(Boolean)
      .sort((a, b) => a.start - b.start);
  }

  /* ---------------- 场地与规则 ---------------- */

  function venueByKey(key) {
    return VENUE_RESOURCES.find(venue => venue.key === key) || VENUE_RESOURCES[0];
  }

  function classifyVenue(eventName, eventType) {
    const name = String(eventName ?? '');
    if (/跳高|撑杆/.test(name)) return 'highjump';
    if (/立定跳远|立定三级跳/.test(name)) return 'standingjump';
    if (/跳远|三级跳/.test(name)) return 'sandpit';
    if (/沙包|垒球|实心球|铅球|铁饼|标枪|投掷|掷/.test(name)) return 'throwing';
    if (eventType === 'field') return 'throwing';
    return 'track';
  }

  function venueKeyOf(entry) {
    if (/立定跳远|立定三级跳/.test(String(entry?.eventName ?? ''))) return 'standingjump';
    if (entry?.venueKey && VENUE_RESOURCES.some(venue => venue.key === entry.venueKey)) return entry.venueKey;
    const byName = VENUE_RESOURCES.find(venue => venue.name === entry?.venue);
    if (byName) return byName.key;
    return classifyVenue(entry?.eventName, entry?.eventType);
  }

  function trackEventMeters(entry) {
    if (venueKeyOf(entry) !== 'track') return null;
    const match = String(entry?.eventName ?? '').match(/(\d+(?:\.\d+)?)\s*(?:米|m|M)/);
    return match ? Number(match[1]) : null;
  }

  function isLongRunEntry(entry) {
    const meters = trackEventMeters(entry);
    return Number.isFinite(meters) && meters >= LONG_RUN_MIN_METERS;
  }

  function trackDistanceRank(eventName) {
    const match = String(eventName ?? '').match(/(\d+(?:\.\d+)?)\s*(?:米|m|M)/);
    if (!match) return Number.MAX_SAFE_INTEGER;
    const meters = Number(match[1]);
    const index = TRACK_DISTANCE_ORDER.indexOf(meters);
    return index >= 0 ? index : TRACK_DISTANCE_ORDER.length + meters / 1000;
  }

  function recoveryShortfall(longRunEntry, nextStartAt, recoveryMinutes) {
    const required = normalizeRecoveryMinutes(recoveryMinutes);
    if (required <= 0 || !isLongRunEntry(longRunEntry)) return null;
    const end = new Date(longRunEntry?.startAt).getTime();
    const nextStart = new Date(nextStartAt).getTime();
    if (!Number.isFinite(end) || !Number.isFinite(nextStart)) return null;
    const gapMinutes = (nextStart - (end + (Number(longRunEntry.durationMinutes) || 0) * 60000)) / 60000;
    if (gapMinutes >= required) return null;
    return { gapMinutes: Math.max(0, Math.round(gapMinutes)), neededMinutes: Math.ceil(required - gapMinutes) };
  }

  function earliestStartAfter(previousEntry, bufferMinutes, recoveryMinutes) {
    const end = new Date(previousEntry?.startAt).getTime() + (Number(previousEntry?.durationMinutes) || 0) * 60000;
    if (!Number.isFinite(end)) return 0;
    const withBuffer = end + bufferMinutes * 60000;
    if (!isLongRunEntry(previousEntry)) return withBuffer;
    return Math.max(withBuffer, end + normalizeRecoveryMinutes(recoveryMinutes) * 60000);
  }

  function overlapsWithBuffer(entry, startAt, durationMinutes, bufferMinutes) {
    const entryStart = new Date(entry.startAt).getTime();
    const entryEnd = entryStart + (entry.durationMinutes || 0) * 60000;
    const start = startAt.getTime();
    const end = start + durationMinutes * 60000;
    return start < entryEnd + bufferMinutes * 60000 && entryStart < end + bufferMinutes * 60000;
  }

  function sharesAthlete(entry, participantIds) {
    if (!participantIds?.length || !entry.participantIds?.length) return false;
    const roster = new Set(entry.participantIds);
    return participantIds.some(id => roster.has(id));
  }

  function sessionFitting(candidate, durationMinutes, sessions) {
    return sessions.find(item =>
      candidate.getTime() >= item.start.getTime() &&
      addMinutes(candidate, durationMinutes).getTime() <= item.end.getTime());
  }

  const MAX_AVOID_ATTEMPTS = 3;
  const MAX_AVOID_SHIFT_MINUTES = 60;

  /** 推演场地最早空档（仅用于推导顺序与并行，不写入编排结果） */
  function findVenueSlot({ venueKey, durationMinutes, participantIds, cursor, sessions, schedule,
    bufferMinutes = DEFAULT_CHECKIN_MINUTES, recoveryMinutes = DEFAULT_LONG_RUN_RECOVERY_MINUTES }) {
    const recovery = normalizeRecoveryMinutes(recoveryMinutes);
    let base = new Date(Math.max(cursor.getTime(), sessions[0].start.getTime()));
    for (let attempt = 0; attempt < 300; attempt += 1) {
      if (!sessionFitting(base, durationMinutes, sessions)) {
        const nextSession = sessions.find(item => item.start.getTime() > base.getTime());
        if (!nextSession) return { startAt: null, overflow: true };
        base = new Date(nextSession.start);
        continue;
      }
      const sameVenue = schedule.filter(entry =>
        venueKeyOf(entry) === venueKey && overlapsWithBuffer(entry, base, durationMinutes, 0));
      if (!sameVenue.length) break;
      base = new Date(Math.max(...sameVenue.map(entry =>
        new Date(entry.startAt).getTime() + entry.durationMinutes * 60000)));
    }
    const fallback = new Date(base);
    let candidate = new Date(base);
    let safeCandidate = null;
    for (let attempt = 0; attempt < MAX_AVOID_ATTEMPTS; attempt += 1) {
      if (!sessionFitting(candidate, durationMinutes, sessions)) break;
      const shared = schedule.filter(entry => sharesAthlete(entry, participantIds));
      const overlaps = shared.filter(entry => overlapsWithBuffer(entry, candidate, durationMinutes, bufferMinutes));
      const shortfalls = shared.filter(entry => recoveryShortfall(entry, candidate, recovery));
      if (!overlaps.length && !shortfalls.length) return { startAt: new Date(candidate), needsFlex: false };
      if (!overlaps.length) safeCandidate = new Date(candidate);
      const nextStart = Math.max(...[...overlaps, ...shortfalls].map(entry =>
        earliestStartAfter(entry, bufferMinutes, recovery)));
      const budget = (shortfalls.length ? recovery + MAX_AVOID_SHIFT_MINUTES : MAX_AVOID_SHIFT_MINUTES) * 60000;
      if (nextStart - base.getTime() > budget) break;
      candidate = new Date(nextStart);
    }
    if (safeCandidate) return { startAt: safeCandidate, needsFlex: false, shortRecovery: true };
    return { startAt: fallback, needsFlex: true };
  }

  /* ---------------- 分组与顺序规则 ---------------- */

  function getUniqueEventRosters(data) {
    const athleteById = new Map((data.athletes || []).map(athlete => [athlete.id, athlete]));
    const events = new Map();
    (data.registrations || []).forEach(registration => {
      if (registration.isTeamEvent === true || registration.isTeam === true ||
          /(团体|接力|4\s*[x×]\s*100\s*(?:米|m)?)/i.test(registration.eventName)) return;
      const athlete = athleteById.get(registration.athleteId);
      if (!athlete) return;
      const genderGroup = normalizeGenderGroup(athlete.gender || registration.genderGroup);
      const key = eventIdentity(registration.eventName, genderGroup, athlete.grade);
      const item = events.get(key) || {
        key, eventName: registration.eventName, genderGroup, grade: athlete.grade,
        eventType: registration.eventType, athleteIds: [],
      };
      if (!item.athleteIds.includes(athlete.id)) item.athleteIds.push(athlete.id);
      if (registration.eventType === 'track') item.eventType = 'track';
      if (registration.eventType === 'field') item.eventType = 'field';
      events.set(key, item);
    });
    return [...events.values()].sort((a, b) =>
      (a.eventType === b.eventType ? 0 : a.eventType === 'track' ? -1 : 1) ||
      a.grade - b.grade ||
      String(a.genderGroup).localeCompare(String(b.genderGroup)) ||
      String(a.eventName).localeCompare(String(b.eventName), 'zh-CN'));
  }

  /** 可复现随机源：传入固定种子时返回确定性伪随机函数，用于回归测试 */
  function createRandom(seed) {
    if (seed === undefined || seed === null || String(seed).trim() === '') return Math.random;
    let state = 0;
    String(seed).split('').forEach(char => { state = (Math.imul(state, 131) + char.charCodeAt(0)) >>> 0; });
    if (!state) state = 0x6d2b79f5;
    return () => {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
  }

  function shuffledIds(ids, random = Math.random) {
    const result = [...ids];
    for (let index = result.length - 1; index > 0; index--) {
      const target = Math.floor(random() * (index + 1));
      [result[index], result[target]] = [result[target], result[index]];
    }
    return result;
  }

  /** 同单位分散：按「年级-班级」轮转穿插，避免同班连着上场；randomizeWithinClass 为真时班级队列也随机打乱 */
  function distributeByClass(athleteIds, data, randomizeWithinClass = false, random = Math.random) {
    const athleteById = new Map((data.athletes || []).map(athlete => [athlete.id, athlete]));
    const groups = new Map();
    athleteIds.forEach(id => {
      const athlete = athleteById.get(id);
      if (!athlete) return;
      const key = `${athlete.grade}-${athlete.className}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(id);
    });
    let queues = [...groups.entries()]
      .sort((a, b) => a[0].localeCompare(b[0], 'zh-CN', { numeric: true }))
      .map(([, ids]) => {
        const list = [...ids].sort((a, b) =>
          String(athleteById.get(a)?.name || '').localeCompare(String(athleteById.get(b)?.name || ''), 'zh-CN'));
        return randomizeWithinClass ? shuffledIds(list, random) : list;
      });
    if (randomizeWithinClass) queues = shuffledIds(queues, random);
    const order = [];
    while (queues.some(queue => queue.length)) {
      queues.forEach(queue => {
        const next = queue.shift();
        if (next !== undefined) order.push(next);
      });
    }
    return order;
  }

  /**
   * 随机分组（供自动编排与手动编排页共用）：
   * - 同单位分散：按班级随机轮转穿插，避免同班连排与稳定顺序
   * - 均衡人数：按道数均分各组
   * - randomizeWithinGrade：组内随机打乱（勾选「同年级随机编排」时启用）
   */
  function groupAthletesRandomly(athleteIds, laneCount, data, rules = {}, random = Math.random) {
    const laneLimit = Number.isInteger(rules.exactCapacity) && rules.exactCapacity > 0
      ? rules.exactCapacity
      : normalizeLaneCount(laneCount);
    const ids = [...(athleteIds || [])];
    if (!ids.length) return [];
    const heatCount = Math.max(1, Math.ceil(ids.length / laneLimit));
    const spread = rules.spreadByUnit !== false;
    const randomizeWithinGrade = Boolean(rules.gradeRandom || rules.randomizeWithinGrade);
    const ordered = spread
      ? distributeByClass(ids, data, randomizeWithinGrade, random)
      : (randomizeWithinGrade ? shuffledIds(ids, random) : ids);
    const heats = Array.from({ length: heatCount }, () => []);
    if (rules.balanceGroups === false) {
      ordered.forEach((id, index) => heats[Math.min(heatCount - 1, Math.floor(index / laneLimit))].push(id));
    } else {
      // 均衡人数 + 随机分摊：每轮把所有学生分给当前人数最少且随机抽签的组，
      // 打破「按班级轮转顺序 × 固定取模」导致的第1组全是1班、跨年级无法混合的稳定顺序
      ordered.forEach(id => {
        const minSize = heats.reduce((min, heat) => Math.min(min, heat.length), Infinity);
        const candidates = heats.map((heat, index) => (heat.length === minSize ? index : -1)).filter(index => index >= 0);
        const pick = candidates[Math.floor(random() * candidates.length)];
        heats[pick].push(id);
      });
    }
    return heats.filter(heat => heat.length)
      .map(heat => randomizeWithinGrade ? shuffledIds(heat, random) : heat);
  }

  function splitIntoHeats(athleteIds, laneCount, data, rules = {}) {
    const laneLimit = normalizeLaneCount(laneCount);
    const ids = [...(athleteIds || [])];
    const numberOfHeats = Math.max(1, Math.ceil(ids.length / laneLimit));
    if (numberOfHeats === 1) return [ids];
    const ordered = rules.spreadByUnit === false
      ? ids
      : distributeByClass(ids, data, Boolean(rules.gradeRandom));
    const heats = Array.from({ length: numberOfHeats }, () => []);
    if (rules.balanceGroups === false) {
      // 连续切块：每组尽量坐满跑道，最后一组可以是余下的人
      ordered.forEach((id, index) => heats[Math.min(numberOfHeats - 1, Math.floor(index / laneLimit))].push(id));
    } else {
      ordered.forEach((id, index) => heats[index % numberOfHeats].push(id));
    }
    return heats.filter(heat => heat.length);
  }

  function existingPreliminaryGroups(event, laneCount, data, rules = {}) {
    const athleteById = new Map((data.athletes || []).map(athlete => [athlete.id, athlete]));
    const eventHeats = (data.heats || [])
      .filter(heat => heat.round === 'preliminary' &&
        eventIdentity(heat.eventName, heat.genderGroup, event.grade) === event.key)
      .sort((a, b) => a.groupNumber - b.groupNumber);
    const hasMixedGradeOrGender = eventHeats.some(heat =>
      heat.entries.some(entry => {
        const athlete = athleteById.get(entry.athleteId);
        return athlete && (athlete.grade !== event.grade
          || normalizeGenderGroup(athlete.gender) !== normalizeGenderGroup(event.genderGroup));
      }),
    );
    if (hasMixedGradeOrGender) return splitIntoHeats(event.athleteIds, laneCount, data, rules);
    const allowed = new Set(event.athleteIds);
    const groups = eventHeats
      .map(heat => heat.entries.map(entry => entry.athleteId).filter(id => allowed.has(id)))
      .filter(ids => ids.length);
    const rosteredIds = new Set(groups.flat());
    if (!groups.length || event.athleteIds.some(id => !rosteredIds.has(id)) || groups.some(group => group.length > laneCount)) {
      return splitIntoHeats(event.athleteIds, laneCount, data, rules);
    }
    return groups;
  }

  function eventFormatOf(eventName, data) {
    const saved = data?.eventFormats;
    if (!saved || typeof saved !== 'object') return DEFAULT_EVENT_FORMAT;
    return saved[String(eventName ?? '').trim()] === 'two-round' ? 'two-round' : DEFAULT_EVENT_FORMAT;
  }

  /** 稳定键：编排重算后用来继承已排时间，避免覆盖日程工作（按项目+性别+轮次+组号，兼容跨年级混合组） */
  function entryStableKey(entry) {
    return `${String(entry?.eventName ?? '').trim()}|${normalizeGenderGroup(entry?.genderGroup)}|${entry?.round || ''}|${entry?.groupNumber || 1}`;
  }

  function hasTime(entry) {
    const start = new Date(entry?.startAt);
    return Boolean(entry?.startAt) && Number.isFinite(start.getTime());
  }

  /**
   * 生成分组/顺序/道次编排（不写日期时间）。
   * @param {object} data MeetModel.readCurrent() 的结果
   * @param {object} settings 弹窗配置（含天数、时段、时长、跑道数、田赛顺序与规则开关）
   * @param {object} options { inheritTimes: true }
   */
  function buildArrangement(data, settings = {}, options = {}) {
    const events = getUniqueEventRosters(data);
    const laneLimit = normalizeLaneCount(settings.laneCount ?? data.laneCount);
    const trackMinutes = normalizeDuration(settings.trackDurationMinutes, DEFAULT_TRACK_DURATION, 5, 120);
    const fieldMinutes = normalizeDuration(settings.fieldDurationMinutes, DEFAULT_FIELD_DURATION, 5, 480);
    const recoveryMinutes = normalizeRecoveryMinutes(settings.longRunRecoveryMinutes);
    const orderMode = settings.fieldOrderMode === 'random' ? 'random' : 'class';
    const random = createRandom(options.randomSeed ?? settings.randomSeed);
    const rules = {
      spreadByUnit: settings.spreadByUnit !== false,
      balanceGroups: settings.balanceGroups !== false,
      gradeRandom: Boolean(settings.gradeRandom),
    };
    const dateValue = settings.date || formatDateKey(new Date());
    const sessions = buildSessions(dateValue,
      Array.isArray(settings.sessions) && settings.sessions.length
        ? settings.sessions
        : buildSessionPlan(settings.days, defaultSessionTimes(settings)));

    const previousByKey = new Map();
    if (options.inheritTimes !== false) {
      (data.schedule?.entries || []).forEach(entry => {
        if (hasTime(entry)) previousByKey.set(entryStableKey(entry), entry);
      });
    }

    const unscheduled = [];
    const draft = [];
    // 推演时间轴：只用于场地并行、兼项避让、长跑保护的顺序计算；最终条目不带时间
    const timeline = [];
    const cursors = new Map(VENUE_RESOURCES.map(venue => [venue.key, new Date(sessions[0].start)]));
    const pushBlock = (event, round, groupNumber, participantIds, venueKey, durationMinutes, extra = {}, pool) => {
      const daySessions = pool || sessions;
      const cursor = cursors.get(venueKey) || new Date(daySessions[0].start);
      const slot = findVenueSlot({
        venueKey, durationMinutes, participantIds, cursor, sessions: daySessions,
        schedule: timeline, bufferMinutes: DEFAULT_CHECKIN_MINUTES, recoveryMinutes,
      });
      if (!slot.startAt) {
        unscheduled.push({
          eventKey: event.key, eventName: event.eventName, genderGroup: event.genderGroup,
          grade: event.grade, venue: venueByKey(venueKey).name, round, groupNumber, durationMinutes,
        });
        return;
      }
      const session = daySessions.find(item =>
        slot.startAt.getTime() >= item.start.getTime() && slot.startAt.getTime() < item.end.getTime())
        || daySessions[0];
      const simulated = {
        id: scheduleId(), startAt: formatDateTimeLocal(slot.startAt), durationMinutes,
        venueKey, participantIds,
      };
      timeline.push(simulated);
      cursors.set(venueKey, addMinutes(slot.startAt, durationMinutes));

      const stableKey = eventIdentity(event.eventName, event.genderGroup, event.grade) + `|${round}|${groupNumber}`;
      const previous = previousByKey.get(stableKey);
      draft.push({
        id: previous?.id || scheduleId(),
        eventKey: event.key,
        eventName: event.eventName,
        genderGroup: event.genderGroup,
        grade: event.grade,
        eventType: event.eventType,
        venueKey,
        venue: venueByKey(venueKey).name,
        sessionLabel: session.label,
        round,
        groupNumber,
        participantIds: [...participantIds],
        participantLabel: extra.participantLabel || '',
        qualifyingCount: extra.qualifyingCount || 0,
        fieldOrderMode: extra.fieldOrderMode || '',
        eventFormat: extra.eventFormat || (venueKey === 'track' ? eventFormatOf(event.eventName, data) : ''),
        oneShotGroups: extra.oneShotGroups || 0,
        needsFlex: slot.needsFlex,
        lane: venueKey === 'track' ? participantIds.map((_, index) => index + 1) : [],
        groupSize: participantIds.length,
        _simulatedAt: slot.startAt.getTime(),
        _dayIndex: session.dayIndex,
        durationMinutes,
        checkinMinutes: DEFAULT_CHECKIN_MINUTES,
        startAt: hasTime(previous) ? previous.startAt : '',
        dateKey: hasTime(previous) ? (previous.dateKey || String(previous.startAt).slice(0, 10)) : '',
        dayIndex: hasTime(previous) ? (Number.isInteger(previous.dayIndex) ? previous.dayIndex : null) : null,
        timePlanned: hasTime(previous),
      });
    };

    const ordered = [...events].sort((a, b) => {
      const venueA = classifyVenue(a.eventName, a.eventType);
      const venueB = classifyVenue(b.eventName, b.eventType);
      if ((venueA === 'track') !== (venueB === 'track')) return venueA === 'track' ? -1 : 1;
      if (venueA === 'track' && venueB === 'track') {
        const byDistance = trackDistanceRank(a.eventName) - trackDistanceRank(b.eventName);
        if (byDistance) return byDistance;
      } else if (venueA !== venueB) {
        const byVenue = VENUE_RESOURCES.findIndex(venue => venue.key === venueA)
          - VENUE_RESOURCES.findIndex(venue => venue.key === venueB);
        if (byVenue) return byVenue;
      }
      return (Number(a.grade) || 0) - (Number(b.grade) || 0)
        || String(a.genderGroup).localeCompare(String(b.genderGroup))
        || String(a.eventName).localeCompare(String(b.eventName), 'zh-CN');
    });

    // 多日连排块轮转：同一距离 / 同一场地的块不被拆开
    const dayIndexes = [...new Set(sessions.map(session => session.dayIndex))].sort((a, b) => a - b);
    const eventsByDay = new Map(dayIndexes.map(dayIndex => [dayIndex, []]));
    const orderIndex = new Map(ordered.map((event, index) => [event, index]));
    const consecutiveBlocks = [];
    ordered.forEach(event => {
      const venueKey = classifyVenue(event.eventName, event.eventType);
      const blockKey = venueKey === 'track'
        ? `track:${trackDistanceRank(event.eventName)}`
        : `field:${venueKey}`;
      const tail = consecutiveBlocks[consecutiveBlocks.length - 1];
      if (tail && tail.key === blockKey) tail.events.push(event);
      else consecutiveBlocks.push({ key: blockKey, events: [event] });
    });
    consecutiveBlocks.forEach((block, index) => {
      eventsByDay.get(dayIndexes[index % dayIndexes.length]).push(...block.events);
    });
    [...eventsByDay.values()].forEach(list => list.sort((a, b) => orderIndex.get(a) - orderIndex.get(b)));

    const athleteById = new Map((data.athletes || []).map(athlete => [athlete.id, athlete]));
    const projectRoster = new Map();
    events.forEach(event => {
      const key = `${String(event.eventName).trim()}|${normalizeGenderGroup(event.genderGroup)}`;
      const item = projectRoster.get(key) || {
        key, eventName: event.eventName, genderGroup: normalizeGenderGroup(event.genderGroup),
        eventType: event.eventType, byGrade: new Map(), allIds: [],
      };
      if (!item.byGrade.has(event.grade)) item.byGrade.set(event.grade, []);
      event.athleteIds.forEach(id => {
        if (!item.allIds.includes(id)) item.allIds.push(id);
        if (!item.byGrade.get(event.grade).includes(id)) item.byGrade.get(event.grade).push(id);
      });
      projectRoster.set(key, item);
    });
    const processedProjects = new Set();

    const placeEvent = (event, pool) => {
      const venueKey = classifyVenue(event.eventName, event.eventType);
      const projectKey = `${String(event.eventName).trim()}|${normalizeGenderGroup(event.genderGroup)}`;
      if (processedProjects.has(projectKey)) return;
      processedProjects.add(projectKey);
      const project = projectRoster.get(projectKey);
      const allIds = project ? project.allIds : event.athleteIds;
      const gradeOf = id => Number(athleteById.get(id)?.grade) || 0;
      const representativeEvent = ids => {
        const grades = [...new Set(ids.map(gradeOf).filter(Boolean))];
        const grade = grades.length === 1 ? grades[0] : 0;
        return { ...event, grade, key: eventIdentity(event.eventName, event.genderGroup, grade) };
      };
      if (venueKey === 'track') {
        const format = eventFormatOf(event.eventName, data);
        let groups;
        if (rules.gradeRandom) {
          // 勾选同年级随机编排：组按年级低→高，组内同年级且随机打乱、同单位分散、均衡人数
          groups = [];
          [...(project?.byGrade || new Map([[event.grade, event.athleteIds]])).entries()]
            .sort((a, b) => a[0] - b[0])
            .forEach(([grade, ids]) => {
              groupAthletesRandomly(ids, laneLimit, data, rules, random)
                .forEach(athleteIds => groups.push({ athleteIds, grade }));
            });
        } else {
          // 未勾选：跨年级随机混合分组
          groups = groupAthletesRandomly(allIds, laneLimit, data, rules, random)
            .map(athleteIds => ({ athleteIds, grade: 0 }));
        }
        if (format === 'two-round' && groups.length > 1) {
          groups.forEach((group, index) => {
            pushBlock(representativeEvent(group.athleteIds), 'preliminary', index + 1, group.athleteIds, venueKey, trackMinutes,
              { eventFormat: format }, pool);
          });
          pushBlock(representativeEvent([]), 'final', 1, [], venueKey, trackMinutes, {
            participantLabel: `预赛晋级选手（最多 ${laneLimit} 人，待成绩确认）`,
            qualifyingCount: laneLimit, eventFormat: format,
          }, pool);
        } else {
          groups.forEach((group, index) => {
            pushBlock(representativeEvent(group.athleteIds), 'final', index + 1, group.athleteIds, venueKey, trackMinutes,
              { eventFormat: format, oneShotGroups: groups.length }, pool);
          });
        }
        return;
      }
      const order = rules.gradeRandom
        ? (groupAthletesRandomly(allIds, Math.max(laneLimit, allIds.length), data, rules, random)[0] || [])
        : (orderMode === 'random' ? shuffledIds(allIds, random) : distributeByClass(allIds, data, false, random));
      pushBlock(representativeEvent(allIds), 'field', 1, order, venueKey, fieldMinutes, { fieldOrderMode: orderMode }, pool);
    };

    dayIndexes.forEach(dayIndex => {
      const firstOfDay = sessions.find(session => session.dayIndex === dayIndex);
      VENUE_RESOURCES.forEach(venue => cursors.set(venue.key, new Date((firstOfDay || sessions[0]).start)));
      const pool = sessions.filter(session => session.dayIndex >= dayIndex);
      (eventsByDay.get(dayIndex) || []).forEach(event => placeEvent(event, pool));
    });

    if (unscheduled.length) {
      const leftovers = [...new Map(unscheduled
        .filter(item => events.some(event => event.key === item.eventKey))
        .map(item => [item.eventKey, events.find(event => event.key === item.eventKey)])
      ).values()];
      unscheduled.length = 0;
      processedProjects.clear();
      VENUE_RESOURCES.forEach(venue => cursors.set(venue.key, new Date(sessions[0].start)));
      leftovers.forEach(event => placeEvent(event, sessions));
    }
    const dedupUnscheduled = [...new Map(unscheduled.map(item =>
      [`${item.eventName}|${item.grade}|${item.genderGroup}|${item.venue}|${item.round}`, item])).values()];

    // 按推演顺序编号，删除临时字段，确保结果不含日期/时间
    const sorted = draft.sort((a, b) => a._simulatedAt - b._simulatedAt
      || VENUE_RESOURCES.findIndex(v => v.key === a.venueKey) - VENUE_RESOURCES.findIndex(v => v.key === b.venueKey)
      || a.groupNumber - b.groupNumber);
    const venueCounters = new Map();
    const entries = sorted.map((entry, index) => {
      const clean = { ...entry };
      delete clean._simulatedAt;
      delete clean._dayIndex;
      delete clean.sessionLabel;
      clean.orderSeq = index + 1;
      clean.venueOrder = (venueCounters.get(entry.venueKey) || 0) + 1;
      venueCounters.set(entry.venueKey, clean.venueOrder);
      if (!clean.timePlanned) {
        clean.startAt = '';
        clean.dateKey = '';
        clean.dayIndex = null;
      }
      return clean;
    });

    return { entries, unscheduled: dedupUnscheduled, sessions, settings };
  }

  /* ---------------- 日程：排时间 / 清空时间 ---------------- */

  /**
   * 按排时间方案写入 startAt。
   * @param {Array} entries 编排条目
   * @param {object} plan { mode:'round'|'group', date, time, interval, durationMinutes, order:[entryId], overrides:{[id]:{date,time}} }
   * @param {object} settings 保存的编排配置（用于推算上午/下午）
   */
  function assignTimes(entries, plan = {}, settings = {}) {
    const date = String(plan.date || settings.date || formatDateKey(new Date())).slice(0, 10);
    const time = TIME_PATTERN.test(String(plan.time || '')) ? plan.time : '08:30';
    const interval = normalizeDuration(plan.interval, 15, 0, 600);
    const order = Array.isArray(plan.order) ? plan.order : entries.map(entry => entry.id);
    const overrides = plan.overrides || {};
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const orderedIds = [...order.filter(id => byId.has(id))];
    entries.forEach(entry => { if (!orderedIds.includes(entry.id)) orderedIds.push(entry.id); });

    const [baseHour, baseMinute] = time.split(':').map(Number);
    const [dateYear, dateMonth, dateDay] = date.split('-').map(Number);
    const firstDay = String(settings.date || date).slice(0, 10);
    const [firstYear, firstMonth, firstDayNum] = firstDay.split('-').map(Number);
    const baseDayDate = new Date(firstYear, firstMonth - 1, firstDayNum);

    const slots = new Map();
    let cursor = new Date(dateYear, dateMonth - 1, dateDay, baseHour, baseMinute);
    orderedIds.forEach((id, index) => {
      if (index > 0) cursor = addMinutes(cursor, interval);
      const override = overrides[id];
      let start = new Date(cursor);
      if (override?.date && override?.time && TIME_PATTERN.test(String(override.time))) {
        const [oh, om] = String(override.time).split(':').map(Number);
        const [oy, oyMonth, oyDay] = String(override.date).split('-').map(Number);
        start = new Date(oy, oyMonth - 1, oyDay, oh, om);
      }
      const entry = byId.get(id);
      const durationMinutes = normalizeDuration(override?.durationMinutes ?? plan.durationMinutes ?? entry.durationMinutes,
        entry.eventType === 'track' ? DEFAULT_TRACK_DURATION : DEFAULT_FIELD_DURATION, 1, 480);
      slots.set(id, { start, durationMinutes });
    });

    const morningEnd = TIME_PATTERN.test(String(settings.morningEnd || '')) ? settings.morningEnd : '12:00';
    const [mh, mm] = morningEnd.split(':').map(Number);
    const afternoon = TIME_PATTERN.test(String(settings.afternoonStart || '')) ? settings.afternoonStart : '13:30';
    const [ah, am] = afternoon.split(':').map(Number);
    return entries.map(entry => {
      const slot = slots.get(entry.id);
      if (!slot) return entry;
      const { start, durationMinutes } = slot;
      const morningCut = new Date(start.getFullYear(), start.getMonth(), start.getDate(), mh, mm);
      const afternoonStart = new Date(start.getFullYear(), start.getMonth(), start.getDate(), ah, am);
      const sessionLabel = start < morningCut ? '上午' : start >= afternoonStart ? '下午' : '上午';
      const dayDiff = Math.round((new Date(start.getFullYear(), start.getMonth(), start.getDate()) - baseDayDate) / 86400000);
      return {
        ...entry,
        startAt: formatDateTimeLocal(start),
        dateKey: formatDateKey(start),
        dayIndex: Math.max(0, dayDiff),
        sessionLabel,
        durationMinutes,
        checkinMinutes: entry.checkinMinutes || DEFAULT_CHECKIN_MINUTES,
        timePlanned: true,
      };
    });
  }

  /** 清空全部（或指定 id 集合）时间安排，回到「未编排」 */
  function clearTimes(entries, ids = null) {
    const target = ids ? new Set(ids) : null;
    return entries.map(entry => {
      if (target && !target.has(entry.id)) return entry;
      return { ...entry, startAt: '', dateKey: '', dayIndex: null, sessionLabel: '', timePlanned: false };
    });
  }

  /* ---------------- 冲突检测（纯函数） ---------------- */

  function findScheduleConflicts(schedule, athletes = [], recoveryMinutes = DEFAULT_LONG_RUN_RECOVERY_MINUTES) {
    const recovery = normalizeRecoveryMinutes(recoveryMinutes);
    const overlaps = new Map();
    const recoveries = new Map();
    const athleteMap = new Map((athletes || []).map(athlete => [athlete.id, athlete]));
    const push = (map, id, payload) => map.set(id, [...(map.get(id) || []), payload]);
    const timed = (schedule || []).filter(entry => hasTime(entry) && entry.participantIds?.length);

    for (let leftIndex = 0; leftIndex < timed.length; leftIndex += 1) {
      const left = timed[leftIndex];
      const leftStart = new Date(left.startAt).getTime();
      const leftEnd = leftStart + left.durationMinutes * 60000;
      for (let rightIndex = leftIndex + 1; rightIndex < timed.length; rightIndex += 1) {
        const right = timed[rightIndex];
        const rightStart = new Date(right.startAt).getTime();
        const rightEnd = rightStart + right.durationMinutes * 60000;
        const rightAthletes = new Set(right.participantIds);
        const shared = left.participantIds.filter(id => rightAthletes.has(id));
        if (!shared.length) continue;
        const buffer = DEFAULT_CHECKIN_MINUTES * 60000;
        if (!(leftStart >= rightEnd + buffer || rightStart >= leftEnd + buffer)) {
          shared.forEach(id => push(overlaps, id, { pair: [left.id, right.id] }));
          continue;
        }
        if (recovery <= 0) continue;
        const [first, second] = leftStart <= rightStart ? [left, right] : [right, left];
        const shortfall = recoveryShortfall(first, second.startAt, recovery);
        if (!shortfall) continue;
        shared.forEach(id => push(recoveries, id, { pair: [first.id, second.id], ...shortfall }));
      }
    }

    const buildDetails = (map, type) => [...map.entries()].map(([athleteId, items]) => {
      const entryIds = [...new Set(items.flatMap(item => item.pair))];
      return {
        type, athleteId, athlete: athleteMap.get(athleteId),
        entries: entryIds.map(id => schedule.find(entry => entry.id === id)).filter(Boolean),
        gapMinutes: type === 'recovery' ? Math.min(...items.map(item => item.gapMinutes || 0)) : 0,
        neededMinutes: type === 'recovery' ? Math.max(...items.map(item => item.neededMinutes || 0)) : 0,
      };
    });
    const overlapDetails = buildDetails(overlaps, 'overlap');
    const recoveryDetails = buildDetails(recoveries, 'recovery');
    const idsOf = list => new Set(list.flatMap(detail => detail.entries.map(entry => entry.id)));
    return {
      eventIds: new Set([...idsOf(overlapDetails), ...idsOf(recoveryDetails)]),
      overlapEventIds: idsOf(overlapDetails),
      recoveryEventIds: idsOf(recoveryDetails),
      recoveryAthleteIds: new Set(recoveryDetails.map(detail => detail.athleteId)),
      overlapDetails, recoveryDetails,
      details: [...overlapDetails, ...recoveryDetails],
      recoveryMinutes: recovery,
    };
  }

  return {
    VENUE_RESOURCES, TRACK_LANE_OPTIONS, DEFAULT_TRACK_LANES, DEFAULT_CHECKIN_MINUTES,
    DEFAULT_LONG_RUN_RECOVERY_MINUTES, DEFAULT_SESSIONS, DAY_TOTAL_OPTIONS, DEFAULT_DAY_TOTAL,
    DEFAULT_TRACK_DURATION, DEFAULT_FIELD_DURATION, DEFAULT_EVENT_FORMAT, TIME_PATTERN,
    DAY_TOTAL_OPTIONS_LIST: DAY_TOTAL_OPTIONS,
    clampNumber, normalizeGender, normalizeGenderGroup, gradeTextOf, roundLabel, eventIdentity, scheduleId,
    pad2, formatDateTimeLocal, formatDateKey, formatClock, formatTimelineMoment,
    addMinutes, addDays, normalizeLaneCount, normalizeDuration, normalizeDayTotal,
    normalizeRecoveryMinutes, defaultSessionTimes, buildSessionPlan, buildSessions,
    venueByKey, classifyVenue, venueKeyOf, trackEventMeters, isLongRunEntry,
    trackDistanceRank, recoveryShortfall, earliestStartAfter, overlapsWithBuffer,
    sharesAthlete, sessionFitting, findVenueSlot, getUniqueEventRosters,
    shuffledIds, distributeByClass, groupAthletesRandomly, createRandom,
    splitIntoHeats, existingPreliminaryGroups,
    eventFormatOf, entryStableKey, hasTime, buildArrangement, assignTimes,
    clearTimes, findScheduleConflicts,
  };
})();

if (typeof globalThis !== 'undefined') globalThis.MeetArrangeEngine = MeetArrangeEngine;
