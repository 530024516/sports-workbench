/**
 * 数据库连接测试（无状态）
 *
 * 管理员在设置页填写的 Supabase Project URL / Anon Key 或 CloudBase Env ID / Key
 * 只通过本次 POST 请求体传入。
 * 服务端：① 校验管理员身份 ② 临时创建客户端访问一次 ③ 立即丢弃。
 * 不缓存、不写日志、不回显密钥。
 */
'use strict';
const { requireAdmin } = require('./admin-auth.js');
const supabase = require('./supabase.js');

const MAX_BODY_BYTES = 16 * 1024;

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  if (typeof req.body === 'string') {
    try { return Promise.resolve(JSON.parse(req.body || '{}')); }
    catch { return Promise.reject(new Error('请求必须是有效 JSON')); }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let settled = false;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        settled = true;
        reject(new Error('请求内容过大'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', error => { if (!settled) reject(error); });
    req.on('end', () => {
      if (settled) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new Error('请求必须是有效 JSON')); }
    });
  });
}

/** 错误里可能出现的密钥字段（两种后端的所有敏感字段都脱敏） */
const SECRET_FIELDS = ['anonKey', 'serviceKey', 'cloudServiceKey', 'publishableKey', 'key', 'token', 'password'];

/** 防止错误信息里意外带上任何密钥明文 */
function sanitizeError(message, config) {
  let text = String(message || '连接失败').slice(0, 300);
  SECRET_FIELDS.forEach(field => {
    const value = String(config?.[field] || '').trim();
    if (value.length >= 4) text = text.split(value).join('***');
  });
  return text;
}

async function handleDbTestRequest(req, res) {
  if ((req.method || 'GET').toUpperCase() !== 'POST') {
    sendJson(res, 405, { ok: false, error: '仅支持 POST 请求' });
    return;
  }
  /* 🔒 前端携带 Key 时后端必须校验管理员身份 */
  if (!requireAdmin(req, res)) return;

  let body;
  try {
    body = await readBody(req);
  } catch (error) {
    sendJson(res, 400, { ok: false, error: error?.message || '请求解析失败' });
    return;
  }
  const config = {
    dbType: body?.dbType,
    url: body?.url,
    anonKey: body?.anonKey,
    serviceKey: body?.serviceKey,
    envId: body?.envId,
    publishableKey: body?.publishableKey,
  };
  try {
    const client = supabase.createClientFromConfig(config);
    const { data, count, error } = await client
      .from('app_settings')
      .select('id', { count: 'exact', head: true });
    if (error) throw error;
    sendJson(res, 200, {
      ok: true,
      dbType: client.__dbType || 'unknown',
      keySource: client.__keySource,
      count: typeof count === 'number' ? count : (Array.isArray(data) ? data.length : 0),
      message: `${client.__dbType === 'cloudbase' ? 'CloudBase' : 'Supabase'} 数据库连接成功，已读取 app_settings 表。`,
    });
  } catch (error) {
    sendJson(res, 400, { ok: false, error: sanitizeError(error?.message || error, config) });
  }
}

module.exports = { handleDbTestRequest, MAX_BODY_BYTES, sanitizeError };
