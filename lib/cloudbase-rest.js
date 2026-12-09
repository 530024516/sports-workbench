/**
 * 腾讯云 CloudBase PostgreSQL REST 兼容客户端
 *
 * CloudBase PG 的 REST API 基于 PostgREST：
 *   GET/POST/PATCH/DELETE https://{envId}.api.tcloudbasegateway.com/v1/rdb/rest/{table}
 *   Authorization: Bearer <token>
 *
 * 这里实现一个「够用」的链式查询构造器，保持原 supabase-js 写法
 * （from().select().eq().order().range() / upsert() / delete()...），
 * 让 lib/supabase.js 的业务逻辑不需要逐行重写。
 */
'use strict';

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

module.exports = { CloudBaseRestClient, CloudBaseQuery };
