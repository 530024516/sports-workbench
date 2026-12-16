/**
 * 数据库 REST 兼容层：CloudBase PostgreSQL 与 Supabase 自动二选一
 *
 * 两者都是 PostgREST 协议，业务代码继续用 supabase-js 风格链式调用：
 *   from().select().eq().order().range() / upsert() / delete()...
 *
 * 选择顺序：
 *   1. 显式配置 config.dbType（supabase / cloudbase）
 *   2. 前端设置中心传来的本机配置（Project URL + Key 或 Env ID + Key）
 *   3. 服务端环境变量 SUPABASE_URL + SUPABASE_*_KEY
 *   4. 服务端环境变量 CLOUDBASE_ENV_ID + CLOUDBASE_*_KEY（可选兜底）
 */
'use strict';

const { createClient } = require('@supabase/supabase-js');

/** CloudBase PG REST 端点 */
function cloudbaseURL(envId) {
  return envId ? `https://${envId}.api.tcloudbasegateway.com/v1/rdb/rest` : '';
}

const EMPTY_DB_CONFIG = Object.freeze({ type: '', url: '', key: '', source: '' });

/**
 * 把环境变量 / 前端配置归一化为 { type, url, key, source }。
 *
 * 兼容三类输入（幂等）：
 *   1. 设置中心表单：{ dbType, url, anonKey } / { dbType, envId, serviceKey }
 *   2. 服务端环境变量：{ SUPABASE_URL, SUPABASE_ANON_KEY, envId, serviceKey, ... }
 *   3. 已归一化的配置：{ type, url, key, source } —— url 可能已是完整 REST 端点
 *
 * 只做白名单读取，绝不打印密钥。
 */
function normalizeDBConfig(config = {}) {
  const rawType = String(config.dbType || config.type || '').trim().toLowerCase();
  const directURL = String(config.url || config.projectUrl || '').trim();
  const directKey = String(config.key || '').trim();
  const supabaseURL = directURL || String(config.SUPABASE_URL || '').trim();
  const supabaseAnon = String(config.anonKey || config.SUPABASE_ANON_KEY || '').trim();
  const supabaseService = String(config.SUPABASE_SERVICE_KEY || '').trim();
  const frontService = String(config.serviceKey || '').trim();
  const publishableKey = String(config.publishableKey || '').trim();
  const envId = String(config.envId || '').trim();

  // Supabase：anon key 优先，service_role 兜底；显式声明 supabase 时认表单的 serviceKey
  const supabaseKey = directKey || supabaseAnon || supabaseService
    || (rawType === 'supabase' ? frontService : '');
  if (rawType === 'supabase' || (!rawType && supabaseURL && supabaseKey && !envId)) {
    if (!supabaseURL || !supabaseKey) return EMPTY_DB_CONFIG;
    return {
      type: 'supabase',
      url: supabaseURL,
      key: supabaseKey,
      source: directKey
        ? (config.source || 'key')
        : (supabaseAnon ? 'anon_key' : (supabaseService || frontService ? 'service_key' : '')),
    };
  }

  // CloudBase：url 可能已经是完整 REST 端点（来自已归一化配置），此时不再用 envId 重建
  const cloudURL = directURL || cloudbaseURL(envId);
  const cloudKey = directKey || frontService || publishableKey;
  if (rawType === 'cloudbase' || (!rawType && (envId || cloudKey))) {
    if (!cloudURL || !cloudKey) return EMPTY_DB_CONFIG;
    return {
      type: 'cloudbase',
      url: cloudURL,
      key: cloudKey,
      source: directKey
        ? (config.source || 'key')
        : (frontService ? 'service_key' : (publishableKey ? 'publishable_key' : '')),
    };
  }
  return EMPTY_DB_CONFIG;
}

/** 服务端环境变量：Supabase 优先，CloudBase 作为可选兜底 */
function resolveEnvDBConfig() {
  const envType = String(process.env.DB_TYPE || '').trim().toLowerCase();
  const supabaseURL = String(process.env.SUPABASE_URL || '').trim();
  const supabaseAnon = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const supabaseService = String(process.env.SUPABASE_SERVICE_KEY || '').trim();
  const cloudEnvId = String(process.env.CLOUDBASE_ENV_ID || '').trim();
  const cloudService = String(process.env.CLOUDBASE_SERVICE_KEY || '').trim();
  const cloudPublishable = String(process.env.CLOUDBASE_PUBLISHABLE_KEY || '').trim();

  if (envType === 'supabase' || (!envType && supabaseURL && (supabaseAnon || supabaseService))) {
    return normalizeDBConfig({
      dbType: 'supabase',
      url: supabaseURL,
      key: supabaseAnon || supabaseService,
      source: supabaseAnon ? 'anon_key' : 'service_key',
    });
  }
  if (envType === 'cloudbase' || (!envType && cloudEnvId && (cloudService || cloudPublishable))) {
    return normalizeDBConfig({
      dbType: 'cloudbase',
      envId: cloudEnvId,
      serviceKey: cloudService,
      publishableKey: cloudPublishable,
    });
  }
  return EMPTY_DB_CONFIG;
}

/** Supabase 客户端：直接复用官方 SDK 的链式构造器，行为与旧版 supabase-js 一致 */
class SupabaseRestClient {
  constructor({ url, key, fetchImpl, source = '' }) {
    const cleanURL = String(url || '').trim().replace(/\/+$/, '');
    const cleanKey = String(key || '').trim();
    if (!cleanURL || !cleanKey) throw new Error('Supabase 客户端缺少 Project URL 或 Key');
    if (!cleanURL.startsWith('https://')) throw new Error('Supabase Project URL 必须使用 HTTPS');
    this.baseURL = cleanURL;
    this.token = cleanKey;
    this.__keySource = source;
    this.__dbType = 'supabase';
    this.client = createClient(cleanURL, cleanKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: fetchImpl ? { fetch: fetchImpl } : undefined,
    });
  }

  from(table) { return this.client.from(table); }
  channel(...args) { return this.client.channel(...args); }
  removeAllChannels() {
    if (typeof this.client.removeAllChannels === 'function') this.client.removeAllChannels();
  }
}

/**
 * 统一工厂：业务层只关心 from()/select()，不关心底层是哪家。
 * 读取预算 / 读写超时策略由 lib/supabase.js 的 createTimeoutFetch() 注入 fetchImpl，
 * 本层不重复定义超时，避免两处配置打架（Vercel 冷启动误熔断即源于此）。
 */
function createRestClient(config = {}) {
  const normalized = normalizeDBConfig(config);
  if (!normalized.url || !normalized.key) return null;
  if (normalized.type === 'supabase') {
    return new SupabaseRestClient({
      url: normalized.url,
      key: normalized.key,
      fetchImpl: config.fetchImpl,
      source: normalized.source,
    });
  }
  const client = new CloudBaseRestClient({
    baseURL: normalized.url,
    token: normalized.key,
    fetchImpl: config.fetchImpl,
  });
  client.__keySource = normalized.source;
  client.__dbType = 'cloudbase';
  return client;
}

function encodeValue(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const text = String(value);
  // PostgREST in.() 里字符串要加引号，eq./neq. 不需要
  return text;
}

function countFromContentRange(header) {
  if (!header) return null;
  const matched = String(header).match(/\/(\d+)\s*$/);
  return matched ? Number(matched[1]) : null;
}

function makeError(status, body, rawText) {
  const detail = typeof body === 'object' && body !== null ? body : {};
  const message = detail.message || detail.error_description || detail.error
    || (rawText ? String(rawText).slice(0, 500) : `HTTP ${status}`);
  return {
    message,
    details: detail.details || detail.detail || '',
    hint: detail.hint || '',
    code: detail.code || '',
    status,
  };
}

class CloudBaseQuery {
  constructor(client, table) {
    this.client = client;
    this.table = table;
    this.method = 'GET';
    this.columns = '*';
    this.filters = [];
    this.orders = [];
    this.limitValue = null;
    this.offsetValue = 0;
    this.wantCount = false;
    this.headOnly = false;
    this.returnRepresentation = true;
    this.onConflict = '';
    this.body = undefined;
    this.single = false;
  }

  resetState() {
    this.filters = [];
    this.orders = [];
    this.limitValue = null;
    this.offsetValue = 0;
    this.wantCount = false;
    this.headOnly = false;
    this.returnRepresentation = true;
    this.onConflict = '';
    this.upsertResolution = '';
    this.body = undefined;
    this.single = false;
  }

  select(columns = '*', options = {}) {
    this.resetState();
    this.method = 'GET';
    this.columns = columns || '*';
    if (options?.count) this.wantCount = true;
    if (options?.head) this.headOnly = true;
    return this;
  }

  insert(rows, options = {}) {
    this.resetState();
    this.method = 'POST';
    this.body = Array.isArray(rows) ? rows : [rows];
    this.returnRepresentation = options?.returning !== 'minimal';
    return this;
  }

  upsert(rows, options = {}) {
    this.resetState();
    this.method = 'POST';
    this.body = Array.isArray(rows) ? rows : [rows];
    this.onConflict = options?.onConflict || options?.on_conflict || '';
    this.upsertResolution = options?.ignoreDuplicates ? 'ignore-duplicates' : 'merge-duplicates';
    this.returnRepresentation = true;
    return this;
  }

  update(values, options = {}) {
    this.resetState();
    this.method = 'PATCH';
    this.body = values;
    this.returnRepresentation = options?.returning !== 'minimal';
    return this;
  }

  delete(options = {}) {
    this.resetState();
    this.method = 'DELETE';
    if (options?.count) this.wantCount = true;
    this.returnRepresentation = false;
    return this;
  }

  eq(column, value) { this.filters.push(`${column}=eq.${encodeValue(value)}`); return this; }
  neq(column, value) { this.filters.push(`${column}=neq.${encodeValue(value)}`); return this; }
  gt(column, value) { this.filters.push(`${column}=gt.${encodeValue(value)}`); return this; }
  gte(column, value) { this.filters.push(`${column}=gte.${encodeValue(value)}`); return this; }
  lt(column, value) { this.filters.push(`${column}=lt.${encodeValue(value)}`); return this; }
  lte(column, value) { this.filters.push(`${column}=lte.${encodeValue(value)}`); return this; }
  like(column, value) { this.filters.push(`${column}=like.${encodeValue(value)}`); return this; }
  ilike(column, value) { this.filters.push(`${column}=ilike.${encodeValue(value)}`); return this; }
  is(column, value) { this.filters.push(`${column}=is.${encodeValue(value)}`); return this; }

  in(column, values) {
    const list = (Array.isArray(values) ? values : [values])
      .map(value => (typeof value === 'string' ? JSON.stringify(value) : encodeValue(value)))
      .join(',');
    this.filters.push(`${column}=in.(${list})`);
    return this;
  }

  order(column, options = {}) {
    this.orders.push(`${column}.${options?.ascending === false ? 'desc' : 'asc'}`);
    return this;
  }

  limit(count) { this.limitValue = Number(count); return this; }
  range(start, end) {
    this.offsetValue = Math.max(0, Number(start) || 0);
    this.limitValue = Math.max(1, (Number(end) - Number(start) + 1) || 1);
    return this;
  }

  maybeSingle() { this.single = true; return this; }
  single() { this.single = true; return this; }

  buildURL() {
    const url = new URL(`${this.client.baseURL}/${encodeURIComponent(this.table)}`);
    if (this.method === 'GET') {
      url.searchParams.set('select', this.columns);
      if (this.orders.length) url.searchParams.set('order', this.orders.join(','));
      if (this.limitValue !== null) url.searchParams.set('limit', String(this.limitValue));
      if (this.offsetValue) url.searchParams.set('offset', String(this.offsetValue));
    }
    if (this.onConflict) url.searchParams.set('on_conflict', this.onConflict);
    // POST 是插入，不能带过滤条件；GET/PATCH/DELETE 才带
    if (this.method !== 'POST') {
      this.filters.forEach(filter => {
        const index = filter.indexOf('=');
        if (index > 0) url.searchParams.append(filter.slice(0, index), filter.slice(index + 1));
      });
    }
    return url.toString();
  }

  buildHeaders() {
    const prefer = [];
    if (this.wantCount) prefer.push('count=exact');
    if (this.upsertResolution) prefer.push(`resolution=${this.upsertResolution}`);
    if (this.method !== 'GET' && this.returnRepresentation) prefer.push('return=representation');
    if (this.method === 'DELETE' && !this.returnRepresentation && !prefer.length) prefer.push('return=minimal');
    const headers = {
      Authorization: `Bearer ${this.client.token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    if (prefer.length) headers.Prefer = prefer.join(',');
    return headers;
  }

  async execute() {
    const url = this.buildURL();
    const init = { method: this.method, headers: this.buildHeaders() };
    if (this.body !== undefined) init.body = JSON.stringify(this.body);

    const response = await this.client.fetchImpl(url, init);
    const text = await response.text();
    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); } catch (error) { payload = text; }
    }
    const ok = response.status >= 200 && response.status < 300;
    if (!ok) {
      const error = makeError(response.status, payload, text);
      if (this.method === 'DELETE') {
        console.error('[CloudBase] DELETE 失败：', {
          requestURL: url,
          method: this.method,
          status: response.status,
          response: text || '(empty)',
          message: error.message,
          code: error.code,
          details: error.details,
          hint: error.hint,
        });
      }
      return { data: null, count: null, error, status: response.status };
    }

    if (this.method === 'DELETE' && process.env.CLOUDBASE_DEBUG_DELETE === '1') {
      console.log('[CloudBase] DELETE 请求：', {
        requestURL: url,
        method: this.method,
        headers: { ...init.headers, Authorization: 'Bearer <redacted>' },
        status: response.status,
        contentRange: response.headers?.get?.('content-range') || '(none)',
        response: text || '(empty)',
      });
    }

    const count = countFromContentRange(response.headers?.get?.('content-range'));
    let data = payload;
    if (this.method === 'DELETE' && !this.returnRepresentation) data = [];
    if (this.headOnly) data = [];
    if (this.single) data = Array.isArray(data) ? (data[0] || null) : (data || null);
    return { data, count, error: null, status: response.status };
  }

  then(onFulfilled, onRejected) { return this.execute().then(onFulfilled, onRejected); }
  catch(onRejected) { return this.execute().catch(onRejected); }
  finally(onFinally) { return this.execute().finally(onFinally); }
}

class CloudBaseRestClient {
  constructor({ baseURL, token, fetchImpl }) {
    this.baseURL = String(baseURL || '').replace(/\/+$/, '');
    this.token = String(token || '');
    this.fetchImpl = fetchImpl || globalThis.fetch;
    this.__dbType = 'cloudbase';
    if (!this.baseURL || !this.token) throw new Error('CloudBase 客户端缺少 baseURL 或 token');
    if (typeof this.fetchImpl !== 'function') throw new Error('当前环境不支持 fetch');
  }

  from(table) { return new CloudBaseQuery(this, table); }

  /* 实时订阅在 CloudBase PG REST 模式下不可用；保留空实现避免调用方报错 */
  channel() {
    return {
      on() { return this; },
      subscribe() { return this; },
      unsubscribe() {},
    };
  }

  removeAllChannels() {}
}

module.exports = {
  CloudBaseRestClient,
  CloudBaseQuery,
  SupabaseRestClient,
  normalizeDBConfig,
  resolveEnvDBConfig,
  createRestClient,
};
