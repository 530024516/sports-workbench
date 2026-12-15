/**
 * AI 配置中心（只存本机浏览器，绝不上传云端）
 *
 * 设计要点：
 *   · 配置保存在 localStorage，键 pe_ai_settings_v1 已加入 Store 的 LOCAL_ONLY_KEYS，
 *     因此任何写云通道都不会把它 POST 到 /api/data。
 *   · 所有 AI 功能统一通过 buildRequestBody() 组装请求，API Key 随本次请求发给
 *     /api/ai 无状态代理，服务端不落盘、不打印明文。
 *   · 隐私开关打开时，发送前会把学生姓名替换成「学生A / 学生B」，并抹掉常见的
 *     「学生张三」式称呼。
 */
'use strict';

const AIConfig = {
  STORAGE_KEY: 'pe_ai_settings_v1',

  /** 服务商预设：选择后自动填 Base URL 与默认模型，仍可手动改 */
  PROVIDERS: [
    {
      id: 'deepseek', label: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1/chat/completions',
      model: 'deepseek-chat', visionModel: '', reasoningEffort: 'none',
      note: '性价比高，推荐日常生成使用',
    },
    {
      id: 'zhipu', label: '智谱（GLM / BigModel）',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
      model: 'glm-5.3-flashx', visionModel: 'glm-4.5v', reasoningEffort: 'low',
      note: '推理模型建议保留 reasoning_effort=low，避免思考吞掉正文',
    },
    {
      id: 'moonshot', label: 'Kimi / Moonshot',
      baseUrl: 'https://api.moonshot.cn/v1/chat/completions',
      model: 'moonshot-v1-128k', visionModel: 'moonshot-v1-8k-vision-preview', reasoningEffort: 'none',
      note: '长上下文，适合整份大单元资料',
    },
    {
      id: 'qwen', label: '通义千问（OpenAI 兼容模式）',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
      model: 'qwen-plus', visionModel: 'qwen-vl-plus', reasoningEffort: 'none',
      note: '使用阿里云百炼的兼容接口地址',
    },
    {
      id: 'custom', label: 'OpenAI 兼容（自定义）',
      baseUrl: '', model: '', visionModel: '', reasoningEffort: 'none',
      note: '任何兼容 /v1/chat/completions 的服务均可',
    },
  ],

  defaults() {
    return {
      provider: 'zhipu',
      baseUrl: this.PROVIDERS[1].baseUrl,
      model: this.PROVIDERS[1].model,
      visionModel: '',
      apiKey: '',
      temperature: 0.7,
      privacyHideNames: true,
      reasoningEffort: 'low',
      features: { image: {}, voice: {}, readAlong: {}, video: {} },
    };
  },

  providerById(id) {
    return this.PROVIDERS.find(item => item.id === id) || null;
  },

  _readRaw() {
    const normalize = value => (value && typeof value === 'object' && !Array.isArray(value)) ? value : {};
    try {
      if (typeof Store !== 'undefined' && Store && typeof Store.read === 'function') {
        return normalize(Store.read(this.STORAGE_KEY, {}));
      }
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(this.STORAGE_KEY);
        // raw 为 null 时直接用 {}，绝不让 JSON.parse(null) 之后的对象扩展出问题
        return normalize(raw ? JSON.parse(raw) : {});
      }
    } catch (error) {
      console.warn('[AIConfig] 读取本机配置失败，使用默认值', error);
    }
    return {};
  },

  _writeRaw(value) {
    if (typeof Store !== 'undefined' && Store && typeof Store.write === 'function') {
      Store.write(this.STORAGE_KEY, value);
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(value));
    }
  },

  _clearRaw() {
    try {
      if (typeof Store !== 'undefined' && Store && typeof Store.write === 'function') {
        Store.write(this.STORAGE_KEY, this.defaults());
      }
      if (typeof localStorage !== 'undefined') localStorage.removeItem(this.STORAGE_KEY);
    } catch (error) {
      console.warn('[AIConfig] 清除本机配置失败', error);
    }
  },

  get() {
    const saved = this._readRaw();
    const base = this.defaults();
    return {
      ...base,
      ...saved,
      features: { ...base.features, ...(saved.features || {}) },
      temperature: Number.isFinite(Number(saved.temperature)) ? Number(saved.temperature) : base.temperature,
    };
  },

  save(patch = {}) {
    const next = { ...this.get(), ...(patch || {}) };
    next.features = { ...this.get().features, ...((patch || {}).features || {}) };
    this._writeRaw(next);
    return next;
  },

  clear() {
    this._clearRaw();
    return this.get();
  },

  isConfigured() {
    const config = this.get();
    return Boolean(String(config.apiKey || '').trim() && String(config.model || '').trim());
  },

  /** 页面展示用：Key 只留首尾各 4 位 */
  maskKey(key) {
    const text = String(key || '');
    if (!text) return '';
    if (text.length <= 8) return '••••••••';
    return `${text.slice(0, 4)}••••••••${text.slice(-4)}`;
  },

  /** 随请求发给无状态代理的配置（API Key 只在本机与本次 HTTPS 请求中存在） */
  toRequestConfig() {
    const config = this.get();
    return {
      provider: String(config.provider || 'custom'),
      baseUrl: String(config.baseUrl || '').trim(),
      model: String(config.model || '').trim(),
      visionModel: String(config.visionModel || '').trim(),
      apiKey: String(config.apiKey || '').trim(),
      temperature: Number.isFinite(Number(config.temperature)) ? Number(config.temperature) : 0.7,
      reasoningEffort: String(config.reasoningEffort || 'low').trim() || 'low',
      privacyHideNames: Boolean(config.privacyHideNames),
    };
  },

  /** 把学生姓名换成别名：优先用体测名册里的真实姓名，再兜底处理「学生张三」式写法 */
  scrubNames(value, depth = 0) {
    if (depth > 8) return value;
    if (typeof value === 'string') {
      let text = value;
      let names = [];
      try {
        if (typeof DB !== 'undefined' && typeof DB.getFitnessStudents === 'function') {
          names = (DB.getFitnessStudents() || [])
            .map(student => String(student?.name || '').trim())
            .filter(name => name.length >= 2);
        }
      } catch (error) { /* 名册读不到就只做正则兜底 */ }

      const aliases = new Map();
      names.sort((a, b) => b.length - a.length).forEach((name, index) => {
        const alias = `学生${String.fromCharCode(65 + (index % 26))}`;
        aliases.set(name, alias);
        text = text.split(name).join(alias);
      });
      text = text.replace(/(学生|同学|姓名[:：]?)\s*([\u4e00-\u9fa5]{2,4})/g, (all, prefix) => `${prefix}（已隐去）`);
      return text;
    }
    if (Array.isArray(value)) return value.map(item => this.scrubNames(item, depth + 1));
    if (value && typeof value === 'object') {
      const result = {};
      Object.keys(value).forEach(key => { result[key] = this.scrubNames(value[key], depth + 1); });
      return result;
    }
    return value;
  },

  /** 所有 AI 功能统一从这里组装请求体 */
  buildRequestBody(type, payload = {}) {
    const aiConfig = this.toRequestConfig();
    const clean = aiConfig.privacyHideNames ? this.scrubNames(payload) : payload;
    return { type, ...(clean || {}), aiConfig };
  },

  /** 测试连接：发一条极短请求，服务端仍走同一条无状态代理链路 */
  async testConnection() {
    const config = this.get();
    if (!String(config.apiKey || '').trim()) return { ok: false, error: '请先填写 API Key。' };
    if (!String(config.model || '').trim()) return { ok: false, error: '请先填写模型名称。' };

    let response;
    try {
      const headers = {
        'Content-Type': 'application/json',
        ...(typeof Auth !== 'undefined' && Auth.getPassword()
          ? { 'X-Admin-Password': Auth.getPassword() } : {}),
      };
      response = await fetch('/api/ai', {
        method: 'POST',
        headers,
        body: JSON.stringify(this.buildRequestBody('test', {})),
      });
    } catch (error) {
      return { ok: false, error: `无法连接服务器：${error?.message || error}` };
    }

    if (!response.ok) {
      let message = `HTTP ${response.status}`;
      try {
        const data = await response.json();
        message = data?.error || message;
      } catch (error) { /* 忽略响应体解析失败 */ }
      return { ok: false, error: message };
    }

    let text = '';
    try {
      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        for (;;) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          buffer += decoder.decode(chunk, { stream: true });
          let index = buffer.indexOf('\n\n');
          while (index !== -1) {
            const frame = buffer.slice(0, index);
            buffer = buffer.slice(index + 2);
            frame.split(/\r?\n/).forEach(line => {
              if (!line.startsWith('data:')) return;
              const raw = line.slice(5).trim();
              if (!raw || raw === '[DONE]') return;
              try {
                const delta = JSON.parse(raw)?.choices?.[0]?.delta?.content;
                if (typeof delta === 'string') text += delta;
              } catch (error) { /* 忽略单帧解析失败 */ }
            });
            index = buffer.indexOf('\n\n');
          }
        }
      } else if (typeof response.text === 'function') {
        text = await response.text();
      }
    } catch (error) {
      return { ok: false, error: `读取响应失败：${error?.message || error}` };
    }
    return { ok: true, text: String(text || '').trim().slice(0, 120) };
  },
};

if (typeof window !== 'undefined') window.AIConfig = AIConfig;
if (typeof module !== 'undefined' && module.exports) module.exports = AIConfig;
