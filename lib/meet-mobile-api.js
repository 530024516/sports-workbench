/**
 * 扫码报名服务端 token 校验 + 权威写入（/api/meet-mobile/submit）
 *
 * 不依赖管理员密码：仅凭 meet.qrTokens 中有效、未失效的随机 token 授权，
 * 且严格限定在 token 对应的 meet / unit / event 范围内；
 * 所有业务校验（限报、名额、性别、重复、截止开关）与前端共用 lib/meet-mobile-rules.js；
 * 写入沿用 supabase.writeData 的版本仲裁 / 墓碑 / 空载荷拒绝，不新建独立数据库。
 */
const supabase = require('./supabase.js');
const { readJsonBody } = require('./data-api.js');
const rules = require('./meet-mobile-rules.js');

const KEY = rules.KEY;

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

/**
 * 读取当前云端 pe_sports_meet_v1 与版本元数据。
 * @returns {{configured:boolean, value:object|null, meta:object, client:object|null}}
 */
async function readCloudMeet() {
  const client = supabase.getSupabaseClient();
  if (!client) return { configured: false, value: null, meta: {}, client: null };
  let meta = {};
  try { meta = await supabase.readMeta(client); } catch (error) {
    console.warn('[meet-mobile] 读取版本元数据失败（不影响本次读取）：', error?.message || error);
  }
  const { data: row, error } = await client.from('sports_meet').select('data').eq('id', KEY).maybeSingle();
  if (error) throw error;
  return { configured: true, value: row?.data ?? null, meta: meta[KEY] || {}, client };
}

/** 从容器或旧单场结构中取出目标赛事并写回容器 */
function withTargetMeet(container, meetId, nextMeet) {
  if (container && Array.isArray(container.meets)) {
    const idx = container.meets.findIndex(m => String(m?.id) === String(meetId));
    if (idx < 0) return null;
    return {
      ...container,
      version: container.version || 2,
      currentMeetId: String(meetId),
      meets: container.meets.map((m, i) => (i === idx ? nextMeet : m)),
    };
  }
  if (container && String(container.id || '') === String(meetId)) return nextMeet;
  return null;
}

async function handleMeetMobileSubmit(req, res, options = {}) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: '仅支持 POST 提交报名' });
  }
  let body;
  try {
    body = await readJsonBody(req, options.maxBodyBytes || 2 * 1024 * 1024);
  } catch (error) {
    return sendJson(res, 400, { ok: false, error: `请求格式不正确：${error?.message || error}` });
  }
  const cloud = await readCloudMeet();
  if (!cloud.configured) {
    // 纯本地模式：交由移动端按本地权威数据校验并保存
    return sendJson(res, 200, { ok: false, mode: 'local', fallback: true, error: '当前为本地模式，请使用本机数据保存' });
  }
  const container = cloud.value;
  const meetId = String(body.meetId || '');
  const meet = container && Array.isArray(container.meets)
    ? container.meets.find(m => String(m?.id) === meetId)
    : (container && String(container.id || '') === meetId ? container : null);

  const verdict = rules.validateSubmission(meet, body);
  if (!verdict.ok) {
    console.warn(`[meet-mobile] ⛔ 拒绝报名 ${meetId}：${verdict.code} ${verdict.error}`);
    return sendJson(res, verdict.code === 'CLOSED' ? 403 : 400, {
      ok: false, code: verdict.code, error: verdict.error,
    });
  }
  const nextMeet = rules.applySubmission(meet, verdict);
  const nextContainer = withTargetMeet(container, meetId, nextMeet);
  if (!nextContainer) {
    return sendJson(res, 400, { ok: false, code: 'MEET_MISMATCH', error: '二维码与当前赛事不匹配' });
  }
  const now = new Date().toISOString();
  // 版本 rev 必须在云端已知版本基础上严格递增（即便云端/容器缺失版本元数据也从 1 起），
  // 杜绝 rev 0 撞号导致后续 sync 把云端空快照当成权威覆盖本地已导入数据。
  const baseRev = Math.max(Number(cloud.meta.rev) || 0, Number(container?.meta?.rev) || 0);
  const meta = {
    ...cloud.meta,
    rev: baseRev + 1,
    updatedAt: now,
    deviceId: 'mobile-qr',
  };
  const wrote = await supabase.writeData(KEY, nextContainer, {
    client: cloud.client,
    meta,
    snapshotAt: now,
  });
  if (wrote?.skipped || wrote?.rejected) {
    console.warn(`[meet-mobile] ⛔ 版本仲裁拒绝写入：${wrote.reason || 'stale'}`);
    return sendJson(res, 409, {
      ok: false, code: 'STALE', error: '数据已被其他设备更新，请刷新后重新提交', stale: true,
    });
  }
  return sendJson(res, 200, {
    ok: true, mode: 'supabase', container: nextContainer, meta,
    athlete: verdict.athlete, registrations: verdict.registrations,
  });
}

module.exports = { handleMeetMobileSubmit, readCloudMeet, withTargetMeet };
