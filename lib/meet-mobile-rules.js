/**
 * 扫码报名前后端共用规则（纯函数，Node 与浏览器通用）
 *
 * 与 MeetModel / registration-manager / events-setting 保持同一口径：
 *   - 性别统一 male | female | mixed
 *   - 项目以当前赛事 meet.events 为唯一权威，支持 projectId/projectName/eventName/events[]/字符串
 *   - 报名 limit：每人个人项目数（默认 2）、每单位每项人数（默认 3）、每单位每项队数（默认 1）
 *   - 二维码 token 存于 meet.qrTokens，随 pe_sports_meet_v1 同步
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MeetMobileRules = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const KEY = 'pe_sports_meet_v1';
  const CN_DIGITS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

  function makeId(prefix = 'id') {
    const rand = typeof crypto !== 'undefined' && crypto.getRandomValues
      ? Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, '0')).join('')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return `${prefix}_${rand}`;
  }

  function makeToken() {
    const bytes = typeof crypto !== 'undefined' && crypto.getRandomValues
      ? crypto.getRandomValues(new Uint8Array(16))
      : null;
    if (bytes) return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  }

  function normalizeGenderGroup(value) {
    const text = String(value ?? '').trim().toLowerCase();
    if (!text) return 'male';
    if (['mixed', 'both', '混', '混合', '混合组', '男女', '男女混合'].includes(text) || /混合|男女/.test(text)) return 'mixed';
    if (['male', 'm', '男', '男生', '男子', '男子组', '1'].includes(text) || /^男/.test(text)) return 'male';
    if (['female', 'f', '女', '女生', '女子', '女子组', '2'].includes(text) || /^女/.test(text)) return 'female';
    return 'male';
  }

  function parseGenderStrict(value) {
    const text = String(value ?? '').trim().toLowerCase();
    if (!text) return '';
    if (['mixed', 'both', '混合', '男女'].includes(text) || /混合|男女/.test(text)) return 'mixed';
    if (['male', 'm', '男', '男生', '男子', '男子组', '1'].includes(text) || /^男/.test(text)) return 'male';
    if (['female', 'f', '女', '女生', '女子', '女子组', '2'].includes(text) || /^女/.test(text)) return 'female';
    return '';
  }

  function eventKeyOf(name) {
    return String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function normalizeUnitName(value) {
    let text = String(value ?? '').trim().replace(/\s+/g, '');
    text = text.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
    text = text.replace(/年级([一二三四五六七八九十])班/, (_, digit) => `年级${CN_DIGITS[digit] || digit}班`);
    return text.replace(/班$/, '');
  }

  function normalizeEvent(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const name = String(source.name ?? '').trim();
    if (!name) return null;
    const type = source.type === 'field' || source.type === '田赛' ? 'field' : 'track';
    const participation = source.participation === 'team' || source.relay === true
      || /接力|团体|集体|4\s*[x×*]\s*100/i.test(name) ? 'team' : 'individual';
    return {
      id: String(source.id || ''),
      name,
      displayName: String(source.displayName || '').trim() || name,
      type,
      participation,
      gender: normalizeGenderGroup(source.gender || 'both'),
      group: String(source.group || '').trim(),
      lanes: Number(source.lanes) || (type === 'track' ? 4 : 0),
      format: String(source.format || ''),
    };
  }

  function getMeetEvents(meet) {
    const raw = Array.isArray(meet?.events) && meet.events.length ? meet.events : [];
    return raw.map(normalizeEvent).filter(Boolean);
  }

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
    const matched = (byId && list.find(e => e.id && String(e.id) === byId))
      || list.find(e => eventKeyOf(e.name) === eventKeyOf(name) || eventKeyOf(e.displayName) === eventKeyOf(name))
      || null;
    const finalName = matched?.name || name || byId;
    return {
      name: finalName,
      event: matched || null,
      isTeam: matched ? matched.participation === 'team'
        : (reg?.isTeamEvent === true || reg?.isTeam === true || /接力|团体|集体|4\s*[x×]\s*100/i.test(finalName)),
    };
  }

  function projectMatchesGender(event, gender) {
    const g = normalizeGenderGroup(gender);
    const e = normalizeGenderGroup(event?.gender);
    return e === 'mixed' || e === g;
  }

  function getRules(meet) {
    const raw = meet?.rules || {};
    return {
      maxEventsPerPerson: Math.max(1, Number(raw.maxEventsPerPerson) || 2),
      maxPerUnitPerEvent: Math.max(1, Number(raw.maxPerUnitPerEvent) || 3),
      maxTeamsPerEvent: Math.max(1, Number(raw.maxTeamsPerEvent) || 1),
    };
  }

  function getUnits(meet) {
    const units = Array.isArray(meet?.units) ? meet.units.filter(u => u && typeof u === 'object') : [];
    if (units.length) return units;
    // 兜底：从运动员班级派生单位（与 registration-manager.ensureDiscoveredUnits 一致）
    const byName = new Map();
    (Array.isArray(meet?.athletes) ? meet.athletes : []).forEach(a => {
      const name = String(a?.unitName || a?.className || '').trim();
      if (!name) return;
      const key = normalizeUnitName(name);
      if (!byName.has(key)) {
        byName.set(key, {
          id: String(a?.unitId || `unit_${key}`),
          name, shortName: name,
          groupId: String(a?.groupId || ''),
        });
      }
    });
    return [...byName.values()];
  }

  function findUnit(meet, unitId) {
    const units = getUnits(meet);
    const id = String(unitId || '').trim();
    return units.find(u => String(u.id) === id) || null;
  }

  function unitOfAthlete(meet, athlete, units = getUnits(meet)) {
    if (!athlete) return null;
    const byId = String(athlete.unitId || '').trim();
    if (byId) {
      const found = units.find(u => String(u.id) === byId);
      if (found) return found;
    }
    const key = normalizeUnitName(athlete.unitName || athlete.className);
    if (!key) return null;
    return units.find(u => normalizeUnitName(u.name) === key) || null;
  }

  /** URL 参数解码并 trim，兼容双重编码 */
  function decodeQrToken(value) {
    let text = String(value ?? '').trim();
    for (let i = 0; i < 2; i++) {
      try { const decoded = decodeURIComponent(text); if (decoded === text) break; text = decoded; }
      catch (error) { break; }
    }
    return text.trim();
  }

  /** 兼容 qrTokens 数组 / 对象 / 字符串（含 JSON 字符串）结构 */
  function getQrTokens(meet) {
    const raw = meet?.qrTokens;
    if (!raw) return [];
    let list = raw;
    if (typeof list === 'string') {
      try { list = JSON.parse(list); } catch (error) { list = [list]; }
    }
    if (list && !Array.isArray(list) && typeof list === 'object') {
      list = Array.isArray(list.tokens) ? list.tokens
        : Array.isArray(list.list) ? list.list
          : Object.keys(list).map(key => {
            const val = list[key];
            return val && typeof val === 'object' ? { token: key, ...val } : { token: String(val || key) };
          });
    }
    if (!Array.isArray(list)) return [];
    return list.map(item => {
      if (typeof item === 'string') return { token: decodeQrToken(item) };
      if (item && typeof item === 'object') {
        return { ...item, token: decodeQrToken(item.token || item.value || item.id) };
      }
      return null;
    }).filter(item => item && item.token);
  }

  function isQrEnabled(meet) {
    return meet?.qrRegistrationEnabled !== false;
  }

  function findQrToken(meet, token, meetId, scope = {}) {
    const raw = decodeQrToken(token);
    if (!raw) return { ok: false, code: 'TOKEN_INVALID', error: '缺少二维码凭证，请向管理员重新获取二维码' };
    const m = meet && typeof meet === 'object' ? meet : null;
    if (!m) return { ok: false, code: 'MEET_NOT_FOUND', error: '未找到当前赛事数据，请重新扫码或联系管理员' };
    if (String(m.id || '') !== String(meetId || '')) {
      return { ok: false, code: 'MEET_MISMATCH', error: '二维码与当前赛事不匹配，请使用本届运动会的二维码' };
    }
    if (!isQrEnabled(m)) {
      return { ok: false, code: 'CLOSED', error: '报名已截止，请联系管理员开启扫码报名' };
    }
    const found = getQrTokens(m).find(item => item.token === raw);
    if (!found) return { ok: false, code: 'TOKEN_INVALID', error: '二维码已失效，请向管理员重新获取二维码' };
    if (found.active === false || found.revoked === true) {
      return { ok: false, code: 'TOKEN_INVALID', error: '二维码已失效，请向管理员重新获取二维码' };
    }
    if (scope.unitId && found.kind === 'unit' && String(found.unitId || '') !== String(scope.unitId)) {
      return { ok: false, code: 'UNIT_MISMATCH', error: '二维码单位与表单不一致，请重新扫码' };
    }
    if (scope.eventId && found.kind === 'event' && String(found.eventId || '') !== String(scope.eventId)) {
      return { ok: false, code: 'EVENT_MISMATCH', error: '二维码项目与表单不一致，请重新扫码' };
    }
    return { ok: true, token: found };
  }

  function athleteKeyOf(meet, athleteId, name, unitId, className) {
    const id = String(athleteId || '').trim();
    const key = normalizeUnitName(className || unitId);
    return (Array.isArray(meet?.athletes) ? meet.athletes : []).find(a => {
      if (id && String(a.id) === id) return true;
      return String(a.name || '').trim() === String(name || '').trim()
        && (!key || normalizeUnitName(a.unitName || a.className || a.unitId) === key);
    }) || null;
  }

  /** 统计当前赛事某单位在指定项目的已报名人数 / 队数，及某人已报个人项目 */
  function computeQuota(meet, event, unit, athlete) {
    const events = getMeetEvents(meet);
    const rules = getRules(meet);
    const regs = Array.isArray(meet?.registrations) ? meet.registrations : [];
    const athletes = Array.isArray(meet?.athletes) ? meet.athletes : [];
    const athleteById = new Map(athletes.map(a => [String(a.id), a]));
    const unitKey = unit ? normalizeUnitName(unit.name) : '';
    const eventId = event.id ? String(event.id) : '';
    const eventName = eventKeyOf(event.name);

    const matched = regs.filter(reg => {
      const parsed = normalizeRegistrationProject(reg, events);
      if (parsed.event && eventId && String(parsed.event.id) === eventId) return true;
      if (!parsed.event && eventKeyOf(parsed.name) === eventName) return true;
      return false;
    });

    const usedAthleteIds = new Set();
    const usedTeamUnits = new Set();
    matched.forEach(reg => {
      const a = reg.athleteId ? athleteById.get(String(reg.athleteId)) : null;
      const u = unitOfAthlete(meet, a || reg, getUnits(meet));
      const uKey = u ? normalizeUnitName(u.name) : normalizeUnitName(reg.unitName || reg.className || '');
      if (parsedIsTeam(reg, parsedOf(reg, events), event)) {
        if (uKey) usedTeamUnits.add(uKey);
      } else if (uKey && (!unitKey || uKey === unitKey)) {
        if (reg.athleteId) usedAthleteIds.add(String(reg.athleteId));
        else usedAthleteIds.add(`name:${String(reg.eventName || reg.projectName || '')}|${uKey}`);
      }
    });
    const individualUsed = usedAthleteIds.size;
    const teamUsed = usedTeamUnits.size;
    const limit = event.participation === 'team' ? rules.maxTeamsPerEvent : rules.maxPerUnitPerEvent;
    const used = event.participation === 'team' ? teamUsed : individualUsed;
    const remaining = Math.max(0, limit - used);

    const athleteId = athlete ? String(athlete.id || '') : '';
    const personalCount = athleteId
      ? regs.filter(reg => {
        if (String(reg.athleteId || '') !== athleteId) return false;
        const parsed = normalizeRegistrationProject(reg, events);
        return Boolean(parsed.event && parsed.event.participation !== 'team');
      }).length
      : 0;

    return { limit, used, remaining, full: remaining <= 0, personalCount, maxEventsPerPerson: rules.maxEventsPerPerson };
  }

  function parsedOf(reg, events) {
    return normalizeRegistrationProject(reg, events);
  }

  function parsedIsTeam(reg, parsed, event) {
    return event.participation === 'team' || Boolean(parsed?.isTeam) || reg?.isTeamEvent === true;
  }

  /**
   * 统一校验扫码报名提交。
   * payload: { meetId, token, unitId, eventId, athlete: { id?, name, gender, studentNo?, className? }, eventNames: string[] }
   * @returns {{ok:true, athlete:object, registrations:object[], quota:object}|{ok:false, error:string, code:string}}
   */
  function validateSubmission(meet, payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const meetId = String(p.meetId || '').trim();
    if (!meet || String(meet.id || '') !== meetId) {
      return { ok: false, code: 'MEET_MISMATCH', error: '二维码与当前赛事不匹配，请使用本届运动会的二维码' };
    }
    if (!isQrEnabled(meet)) {
      return { ok: false, code: 'CLOSED', error: '报名已截止，请联系管理员开启扫码报名' };
    }
    const tokenResult = findQrToken(meet, p.token, meetId, { unitId: p.unitId, eventId: p.eventId });
    if (!tokenResult.ok) return { ok: false, code: 'TOKEN_INVALID', error: tokenResult.error };
    const token = tokenResult.token;

    const unit = findUnit(meet, p.unitId || token.unitId);
    if (!unit) return { ok: false, code: 'UNIT_NOT_FOUND', error: '未找到所选单位/班级，请重新扫码或联系管理员' };
    if (token.kind === 'unit' && String(token.unitId || '') !== String(unit.id)) {
      return { ok: false, code: 'UNIT_MISMATCH', error: '二维码单位与所选班级不一致，请重新扫码' };
    }
    const eventScope = token.kind === 'event' ? findEventById(meet, token.eventId) : null;
    if (token.kind === 'event' && !eventScope) {
      return { ok: false, code: 'EVENT_INVALID', error: '二维码对应的项目已不存在，请重新获取二维码' };
    }

    const rawAthlete = p.athlete && typeof p.athlete === 'object' ? p.athlete : {};
    const name = String(rawAthlete.name ?? '').trim();
    if (!name) return { ok: false, code: 'NAME_REQUIRED', error: '请填写运动员姓名' };
    const genderRaw = String(rawAthlete.gender ?? '').trim();
    const gender = parseGenderStrict(genderRaw);
    if (!gender || gender === 'mixed') {
      return { ok: false, code: 'GENDER_INVALID', error: '请选择运动员性别（男 / 女）' };
    }
    const studentNo = String(rawAthlete.studentNo ?? '').trim();
    const className = String(rawAthlete.className || '').trim() || unit.name;

    const events = getMeetEvents(meet);
    const rules = getRules(meet);
    const existingAthlete = athleteKeyOf(meet, rawAthlete.id, name, unit.id, className);
    if (existingAthlete) {
      const existingGender = parseGenderStrict(existingAthlete.gender);
      if (existingGender && existingGender !== gender) {
        return { ok: false, code: 'GENDER_CONFLICT', error: `「${name}」已有档案性别为${existingGender === 'female' ? '女' : '男'}，请核对后再提交` };
      }
      const existingUnit = unitOfAthlete(meet, existingAthlete);
      if (existingUnit && String(existingUnit.id) !== String(unit.id)) {
        return { ok: false, code: 'UNIT_CONFLICT', error: `「${name}」已属于「${existingUnit.name}」，不能重复报名到「${unit.name}」` };
      }
    }
    const athlete = existingAthlete ? { ...existingAthlete } : {
      id: makeId('ath'),
      name, gender, studentNo,
      unitId: unit.id, unitName: unit.name, className,
      groupId: String(unit.groupId || ''),
    };

    const requested = Array.isArray(p.eventNames) ? p.eventNames : [];
    if (!requested.length) return { ok: false, code: 'NO_EVENTS', error: '请至少勾选一个报名项目' };
    const seen = new Set();
    const pickedEvents = [];
    for (const rawName of requested) {
      const key = eventKeyOf(rawName);
      if (!key) continue;
      if (seen.has(key)) return { ok: false, code: 'DUPLICATE_SELECT', error: `重复选择了项目「${rawName}」` };
      seen.add(key);
      const parsed = normalizeRegistrationProject({ eventName: String(rawName) }, events);
      const event = parsed.event || events.find(e => eventKeyOf(e.name) === key);
      if (!event) {
        return { ok: false, code: 'EVENT_NOT_FOUND', error: `项目「${rawName}」不存在或已从项目设置中删除，请刷新页面` };
      }
      if (eventScope && String(event.id) !== String(eventScope.id)) {
        return { ok: false, code: 'EVENT_MISMATCH', error: `本项目二维码仅可报名「${eventScope.name}」` };
      }
      pickedEvents.push(event);
    }

    const regs = Array.isArray(meet.registrations) ? meet.registrations : [];
    const existingForAthlete = athlete.id ? regs.filter(r => String(r.athleteId) === String(athlete.id)) : [];
    const existingPersonal = existingForAthlete.filter(r => {
      const parsed = normalizeRegistrationProject(r, events);
      return Boolean(parsed.event && parsed.event.participation !== 'team');
    });
    const newPersonal = pickedEvents.filter(e => e.participation !== 'team');
    const totalPersonal = existingPersonal.length + newPersonal.length;
    if (totalPersonal > rules.maxEventsPerPerson) {
      const names = existingPersonal.map(r => normalizeRegistrationProject(r, events).name).concat(newPersonal.map(e => e.name));
      return {
        ok: false, code: 'PERSONAL_LIMIT',
        error: `每人限报 ${rules.maxEventsPerPerson} 项个人项目（已选：${names.join('、')}），接力/集体项目不占名额`,
      };
    }

    for (const event of pickedEvents) {
      const exists = existingForAthlete.some(r => {
        const parsed = normalizeRegistrationProject(r, events);
        return (parsed.event && String(parsed.event.id) === String(event.id))
          || (!parsed.event && eventKeyOf(parsed.name) === eventKeyOf(event.name));
      });
      if (exists) return { ok: false, code: 'DUPLICATE_REG', error: `「${name}」已报名「${event.name}」，请勿重复提交` };
      if (event.participation !== 'team' && !projectMatchesGender(event, gender)) {
        return { ok: false, code: 'GENDER_MISMATCH', error: `性别不符：「${event.name}」仅限${event.gender === 'female' ? '女子' : '男子'}报名` };
      }
      const quota = computeQuota(meet, event, unit, athlete);
      if (quota.full) {
        return {
          ok: false, code: 'EVENT_FULL',
          error: event.participation === 'team'
            ? `「${event.name}」队伍名额已满（限 ${quota.limit} 队）`
            : `「${event.name}」本班名额已满（限 ${quota.limit} 人）`,
        };
      }
    }

    return {
      ok: true, athlete, unit,
      registrations: pickedEvents.map(event => ({
        id: makeId('reg'),
        athleteId: athlete.id,
        eventName: event.name,
        projectName: event.name,
        projectId: String(event.id || ''),
        eventType: event.type,
        genderGroup: gender,
        isTeamEvent: event.participation === 'team',
        unitId: String(unit.id || ''),
        unitName: unit.name,
      })),
    };
  }

  /** 将校验通过的结果应用到赛事对象（纯函数，不改动入参） */
  function applySubmission(meet, result) {
    const next = { ...meet };
    const athlete = result.athlete;
    const hasAthlete = (Array.isArray(next.athletes) ? next.athletes : [])
      .some(a => String(a.id) === String(athlete.id));
    next.athletes = hasAthlete
      ? (next.athletes || []).map(a => String(a.id) === String(athlete.id) ? { ...a, ...athlete } : a)
      : [...(Array.isArray(next.athletes) ? next.athletes : []), athlete];
    next.registrations = [...(Array.isArray(next.registrations) ? next.registrations : []), ...result.registrations];
    return next;
  }

  function findEventById(meet, eventId) {
    return getMeetEvents(meet).find(e => e.id && String(e.id) === String(eventId)) || null;
  }

  /** 构造扫码 URL（相对路径，与部署域名无关） */
  /**
   * 生成扫码报名完整绝对 URL（全站唯一来源）
   * 二维码必须编码完整 https 链接，手机扫码才能直接打开报名页；
   * 相对路径在扫码后只会被当成纯文本显示。
   */
  /** 统一到规范域名：裸域 yingzblog.eu.org 会 308 跳 www，扫码 App/微信对跳转不稳定 */
  function canonicalOrigin(origin) {
    let base = String(origin || '').trim().replace(/\/+$/, '');
    try {
      const parsed = new URL(base);
      if (parsed.hostname.toLowerCase() === 'yingzblog.eu.org') {
        parsed.hostname = 'www.yingzblog.eu.org';
        base = parsed.origin;
      }
    } catch (error) { /* 非标准 origin 原样保留 */ }
    return base;
  }

  function buildMobileUrl(meetId, token, scope = {}, origin = '') {
    const base = canonicalOrigin(origin || (typeof window !== 'undefined' && window.location && window.location.origin) || '');
    const parts = [
      `meet=${encodeURIComponent(String(meetId || ''))}`,
      `token=${encodeURIComponent(String(token || ''))}`,
    ];
    if (scope.unitId) parts.push(`unit=${encodeURIComponent(String(scope.unitId))}`);
    if (scope.eventId) parts.push(`event=${encodeURIComponent(String(scope.eventId))}`);
    return `${base}/meet-mobile.html?${parts.join('&')}`;
  }

  function buildQrUrl(meetId, token, scope = {}, origin = '') {
    return buildMobileUrl(meetId, token, scope, origin);
  }

  return {
    KEY, makeId, makeToken,
    normalizeGenderGroup, parseGenderStrict, eventKeyOf, normalizeUnitName,
    normalizeEvent, getMeetEvents, normalizeRegistrationProject, projectMatchesGender,
    getRules, getUnits, findUnit, unitOfAthlete, athleteKeyOf,
    getQrTokens, isQrEnabled, findQrToken, computeQuota, findEventById,
    validateSubmission, applySubmission, buildMobileUrl, buildQrUrl, canonicalOrigin, decodeQrToken,
  };
});
