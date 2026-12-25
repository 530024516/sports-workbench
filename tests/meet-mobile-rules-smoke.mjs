/**
 * 扫码报名前后端规则 + 后端提交接口回归（node tests/meet-mobile-rules-smoke.mjs）
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rules = require(path.join(ROOT, 'lib/meet-mobile-rules.js'));
const mobileApi = require(path.join(ROOT, 'lib/meet-mobile-api.js'));
const supabase = require(path.join(ROOT, 'lib/supabase.js'));

const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`  ✅ ${name}`); }
  catch (error) { results.push({ name, ok: false }); console.error(`  ❌ ${name}\n     ${error.message}`); }
}

const token = 'a'.repeat(32);
const meet = () => ({
  id: 'm1', name: '2026秋季校运会',
  rules: { maxEventsPerPerson: 2, maxPerUnitPerEvent: 1, maxTeamsPerEvent: 1 },
  events: [
    { id: 'e1', name: '100米', type: 'track', participation: 'individual', gender: 'both' },
    { id: 'e2', name: '200米', type: 'track', participation: 'individual', gender: 'female' },
    { id: 'e3', name: '跳远', type: 'field', participation: 'individual', gender: 'mixed' },
    { id: 'e4', name: '4×100米接力', type: 'track', participation: 'team', gender: 'mixed' },
  ],
  units: [{ id: 'u1', name: '一年级一班' }, { id: 'u2', name: '一年级二班' }],
  athletes: [
    { id: 'a1', name: '张三', gender: 'male', unitId: 'u1', unitName: '一年级一班' },
    { id: 'a2', name: '李四', gender: 'female', unitId: 'u1', unitName: '一年级一班' },
  ],
  registrations: [
    { id: 'r1', athleteId: 'a1', eventName: '100米', projectId: 'e1', genderGroup: 'male' },
    { id: 'r2', athleteId: 'a2', eventName: '100米', projectId: 'e1', genderGroup: 'female' },
  ],
  qrRegistrationEnabled: true,
  qrTokens: [{ token, kind: 'unit', unitId: 'u1', eventId: '', active: true, createdAt: '2026-12-25T00:00:00.000Z' }],
});
const payload = (overrides = {}) => ({
  meetId: 'm1', token, unitId: 'u1', eventId: '',
  athlete: { id: '', name: '王芳', gender: 'female', studentNo: '20260103', className: '一年级一班' },
  eventNames: ['200米', '跳远'],
  ...overrides,
});

await test('① token 校验：有效、失效、跨赛事、跨单位', () => {
  const m = meet();
  assert.equal(rules.findQrToken(m, token, 'm1').ok, true);
  assert.equal(rules.findQrToken(m, 'bad', 'm1').ok, false);
  assert.equal(rules.findQrToken(m, token, 'm2').error.includes('赛事不匹配'), true);
  m.qrTokens[0].active = false;
  assert.equal(rules.findQrToken(m, token, 'm1').error.includes('失效'), true);
});

await test('② 截止开关关闭 → 拒绝提交且中文提示', () => {
  const m = meet();
  m.qrRegistrationEnabled = false;
  const verdict = rules.validateSubmission(m, payload());
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, 'CLOSED');
  assert.ok(verdict.error.includes('报名已截止'));
});

await test('③ 成功勾选 2 个个人项目 → 写入标准性别与项目 id，接力不占个人名额', () => {
  const m = meet();
  m.rules.maxPerUnitPerEvent = 9;
  const verdict = rules.validateSubmission(m, payload());
  assert.equal(verdict.ok, true, verdict.error);
  assert.equal(verdict.registrations.length, 2);
  assert.ok(verdict.registrations.every(r => r.genderGroup === 'female' && r.projectId));
  const next = rules.applySubmission(m, verdict);
  assert.equal(next.athletes.length, 3);
  assert.equal(next.registrations.length, 4);
  const teamVerdict = rules.validateSubmission(m, payload({ eventNames: ['100米', '200米', '4×100米接力'] }));
  assert.equal(teamVerdict.ok, true, teamVerdict.error);
});

await test('④ 第 3 个个人项目、重复、性别不符、项目不存在、满员均给出具体原因', () => {
  const m = meet();
  const third = rules.validateSubmission(m, payload({ eventNames: ['100米', '200米', '跳远'] }));
  assert.equal(third.code, 'PERSONAL_LIMIT');
  assert.ok(third.error.includes('100米') && third.error.includes('200米') && third.error.includes('跳远'));
  assert.equal(rules.validateSubmission(m, payload({ eventNames: ['100米'] })).code, 'EVENT_FULL',
    'u1 在 100米 已满 1 人');
  const m2 = meet();
  m2.rules.maxPerUnitPerEvent = 9;
  assert.equal(rules.validateSubmission(m2, payload({
    athlete: { id: 'a1', name: '张三', gender: 'male', className: '一年级一班' },
    eventNames: ['100米'],
  })).code, 'DUPLICATE_REG');
  assert.equal(rules.validateSubmission(m2, payload({ athlete: { name: '王强', gender: 'male' }, eventNames: ['200米'] })).code, 'GENDER_MISMATCH');
  assert.equal(rules.validateSubmission(m2, payload({ eventNames: ['已删除项目'] })).code, 'EVENT_NOT_FOUND');
});

await test('⑤ 按项目二维码仅允许本项目，按单位二维码自动限定单位', () => {
  const m = meet();
  m.qrTokens.push({ token: 'b'.repeat(32), kind: 'event', unitId: '', eventId: 'e2', active: true });
  const ok = rules.validateSubmission(m, payload({ token: 'b'.repeat(32), eventNames: ['200米'] }));
  assert.equal(ok.ok, true, ok.error);
  const bad = rules.validateSubmission(m, payload({ token: 'b'.repeat(32), eventNames: ['跳远'] }));
  assert.equal(bad.code, 'EVENT_MISMATCH');
  const httpsUrl = rules.buildMobileUrl('m1', token, { unitId: 'u1' }, 'https://yingzblog.eu.org');
  assert.equal(httpsUrl, `https://www.yingzblog.eu.org/meet-mobile.html?meet=m1&token=${encodeURIComponent(token)}&unit=u1`);
  assert.equal(rules.buildQrUrl('m1', token, { unitId: 'u1' }, 'https://www.yingzblog.eu.org'), httpsUrl);
  const full = rules.buildMobileUrl('m1 1', 'tok&en', { unitId: 'u/1', eventId: 'e#1' }, 'https://yingzblog.eu.org/');
  assert.equal(full, 'https://www.yingzblog.eu.org/meet-mobile.html?meet=m1%201&token=tok%26en&unit=u%2F1&event=e%231');
  assert.equal(/\s/.test(full), false, 'URL 不得含空格或换行');
});

await test('⑦ token 解码/trim 与 qrTokens 数组/对象/字符串兼容、截止与赛事缺失文案', () => {
  const m = meet();
  assert.equal(rules.findQrToken(m, `%20${token}%20`, 'm1').ok, true, '解码并 trim 后应匹配');
  const objMeet = { ...m, qrTokens: { [token]: { kind: 'unit', unitId: 'u1', active: true } } };
  assert.equal(rules.findQrToken(objMeet, token, 'm1').ok, true, '对象结构应兼容');
  const strMeet = { ...m, qrTokens: JSON.stringify([{ token, kind: 'unit', unitId: 'u1', active: true }]) };
  assert.equal(rules.findQrToken(strMeet, token, 'm1').ok, true, 'JSON 字符串结构应兼容');
  const singleMeet = { ...m, qrTokens: token };
  assert.equal(rules.findQrToken(singleMeet, token, 'm1').ok, true, '单个 token 字符串应兼容');
  const closed = rules.findQrToken({ ...m, qrRegistrationEnabled: false }, token, 'm1');
  assert.equal(closed.code, 'CLOSED');
  assert.ok(closed.error.includes('报名已截止'));
  const missing = rules.findQrToken(null, token, 'm1');
  assert.equal(missing.code, 'MEET_NOT_FOUND');
  assert.ok(missing.error.includes('未找到当前赛事'));
});

await test('⑥ 后端 /api/meet-mobile/submit：token 有效时权威写入并递增 rev，旧缓存不覆盖', async () => {
  let container = { version: 2, currentMeetId: 'm1', meets: [meet()] };
  const cloudMeta = { [rules.KEY]: { rev: 7, updatedAt: '2026-12-25T00:00:00.000Z', deviceId: 'desktop' } };
  const fake = {
    from(table) {
      assert.equal(table, 'sports_meet');
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: rules.KEY, data: container } }) }) }),
        upsert: async () => ({ error: null }),
        delete: () => ({ in: async () => ({ error: null }) }),
      };
    },
  };
  supabase.getSupabaseClient = () => fake;
  supabase.readMeta = async () => cloudMeta;
  supabase.writeData = (key, value, options) => {
    const verdict = supabase.versionStale(cloudMeta[key], options.meta, container, value);
    if (verdict.stale) return { key, skipped: true, reason: verdict.reason };
    container = value;
    cloudMeta[key] = options.meta;
    return { key, status: 'ok' };
  };

  const call = body => new Promise(resolve => {
    let payloadOut = '';
    const res = {
      writeHead(status) { this.status = status; },
      end(text) { payloadOut = text; resolve({ status: this.status, body: JSON.parse(text) }); },
    };
    mobileApi.handleMeetMobileSubmit({ method: 'POST', body }, res, {});
  });

  const good = await call(payload());
  assert.equal(good.status, 200, JSON.stringify(good.body));
  assert.equal(good.body.ok, true);
  assert.equal(cloudMeta[rules.KEY].rev, 8);
  assert.equal(container.meets[0].registrations.length, 4);

  const closed = await call({ ...payload(), token: 'c'.repeat(32) });
  assert.equal(closed.status, 400);
  assert.ok(closed.body.error.includes('失效'));

  const third = await call({ ...payload(), eventNames: ['100米', '200米', '跳远'] });
  assert.equal(third.status, 400);
  assert.equal(third.body.code, 'PERSONAL_LIMIT');

  // 旧缓存（rev 更低、报名更少）不可覆盖云端新报名
  const staleVerdict = supabase.versionStale(cloudMeta[rules.KEY], { rev: 3, updatedAt: '2026-12-24T00:00:00.000Z' }, container, meet());
  assert.equal(staleVerdict.stale, true);
});

const failed = results.filter(r => !r.ok);
console.log(`\n扫码报名规则回归 ${results.length} 项，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项`);
if (failed.length) process.exit(1);
