/**
 * 运动训练助手（个人工具）
 * 左列：任意项目/目标的训练计划生成 + 手动计划；右列：本周打卡看板 + AI 数据分析。
 * 训练计划 / 打卡记录 / 分析结果通过 Store 跨设备同步；兼容旧 pe_fitness_weekly_log_v1 迁移。
 * AI 走统一入口 /api/ai（type: 'fitness'，SSE 流式）；配置沿用 AIConfig。
 */

'use strict';

Layout.init('fitness-assistant', '运动训练助手', '个人工具 / 运动训练助手');

const SPORT_PLANS_KEY = 'pe_sport_plans_v1';
const SPORT_CHECKINS_KEY = 'pe_sport_checkins_v1';
const SPORT_ANALYSIS_KEY = 'pe_sport_analysis_v1';
const LEGACY_FITNESS_LOG_KEY = 'pe_fitness_weekly_log_v1';

const SPORT_WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const SPORT_QUICK_TAGS = ['跑步', '跳绳', '引体向上', '俯卧撑', '篮球体能', '减脂', '居家徒手', '深蹲'];
const SPORT_EQUIPMENT = ['无器械', '跳绳', '哑铃', '弹力带', '单杠', '瑜伽垫', '篮球'];
const SPORT_LEVELS = ['入门', '进阶', '高阶'];
const SPORT_INTENSITIES = ['轻松', '中等', '较高', '极限'];
const SPORT_PRESET_SPORTS = ['跑步', '慢跑', '快走', '跳绳', '引体向上', '俯卧撑', '深蹲', '仰卧起坐', '篮球', '其他'];
const SPORT_SOURCE_LABEL = { ai: 'AI 生成', manual: '手动创建' };
const SPORT_AI_TIMEOUT_MS = 120000;

const sportContent = document.getElementById('page-content');
let sportCurrentPlan = null;
let sportWeekAnchor = new Date();
let sportAnalysisRange = 'week';
/* 今日训练计划：一次只展开一条；默认全部折叠，刷新后不自动展开 */
let sportExpandedPlanId = null;
/* AI 运动数据分析：预览区仅放本次未保存结果；归档默认全部折叠，一次只展开一条 */
let sportCurrentAnalysis = null;
let expandedAnalysisId = null;

sportContent.innerHTML = `
  <div class="page-header">
    <div>
      <h1>运动训练助手</h1>
      <p>自定义计划生成 · 手动打卡看板 · AI 数据分析，数据跨设备同步</p>
    </div>
    <div class="page-header-actions">
      <button class="btn btn-primary" type="button" onclick="openSportCheckinModal()">＋ 今日打卡</button>
    </div>
  </div>
  <div class="fitness-assistant-layout">
    <div class="fitness-column fitness-column-main">
      <section class="card">
        <div class="card-header">
          <div class="card-title"><span>🎯</span> 今日训练需求</div>
        </div>
        <div class="card-body">
          <form id="sportDemandForm" onsubmit="return false;">
            <div class="form-group">
              <label for="sportTarget">训练项目 / 目标关键词 <span class="required">*</span></label>
              <input id="sportTarget" class="form-control" type="text" autocomplete="off"
                placeholder="例如：跑步、跳绳、引体向上、篮球体能、减脂、居家徒手">
              <div class="sport-quick-tags" id="sportQuickTags">
                ${SPORT_QUICK_TAGS.map(tag => `<button class="sport-quick-tag" type="button" onclick="appendSportTag('${escapeSportHTML(tag)}')">＋ ${escapeSportHTML(tag)}</button>`).join('')}
              </div>
            </div>
            <div class="sport-form-grid">
              <div class="form-group">
                <label for="sportGoal">目标 / 水平</label>
                <div class="sport-inline-fields">
                  <input id="sportGoal" class="form-control" type="text" placeholder="例如：5km 配速提升" aria-label="目标">
                  <select id="sportLevel" class="form-control" aria-label="水平">
                    ${SPORT_LEVELS.map(level => `<option value="${level}">${level}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="form-group">
                <label for="sportDuration">可用时长</label>
                <input id="sportDuration" class="form-control" type="text" placeholder="例如：30 分钟 / 45 分钟" aria-label="可用时长">
              </div>
            </div>
            <div class="form-group">
              <label>场地 / 器械</label>
              <div class="sport-equipment-options" id="sportEquipmentOptions" role="group" aria-label="场地器械">
                ${SPORT_EQUIPMENT.map((item, index) => `
                  <label class="fitness-equipment-chip${index === 0 ? ' is-checked' : ''}">
                    <input type="checkbox" value="${escapeSportHTML(item)}" ${index === 0 ? 'checked' : ''}
                      onchange="syncSportEquipmentChip(this)">
                    <span>${escapeSportHTML(item)}</span>
                  </label>`).join('')}
              </div>
              <input id="sportVenueOther" class="form-control" type="text" autocomplete="off"
                placeholder="场地 / 其他器械（选填），如：操场、小区空地">
            </div>
            <div class="form-group">
              <label for="sportExtra">补充要求</label>
              <textarea id="sportExtra" class="form-control" rows="3" placeholder="例如：膝盖不好，避免跳跃；想侧重耐力"></textarea>
            </div>
            <div class="fitness-form-actions">
              <button data-admin-only data-ai-action="true" id="sportGenerateBtn" class="btn btn-primary btn-lg" type="button" onclick="generateSportPlan()">生成今日训练计划</button>
              <button id="sportManualBtn" class="btn btn-secondary btn-lg" type="button" onclick="openManualSportPlanModal()">＋ 手动创建计划</button>
              <button class="btn btn-ghost" type="button" onclick="resetSportDemandForm()">重置</button>
            </div>
          </form>
        </div>
      </section>
      <section class="card">
        <div class="card-header">
          <div class="card-title"><span>📋</span> 今日训练计划</div>
          <span class="tag" id="sportPlanSourceTag">待生成</span>
        </div>
        <div class="card-body">
          <div id="sportPlanList" class="sport-plan-list"></div>
          <div class="result-container" id="sportResult" role="region" aria-live="polite" aria-label="训练计划生成结果"></div>
          <div class="fitness-plan-actions" id="sportPlanActions" hidden></div>
        </div>
      </section>
    </div>
    <aside class="fitness-column fitness-column-board">
      <section class="card">
        <div class="card-header">
          <div class="card-title"><span>📅</span> 本周打卡看板</div>
          <div class="sport-week-nav">
            <button class="btn btn-ghost btn-sm" type="button" onclick="shiftSportWeek(-1)" aria-label="上一周">‹</button>
            <button class="btn btn-ghost btn-sm" type="button" onclick="shiftSportWeek(0)" aria-label="回到本周">今天</button>
            <button class="btn btn-ghost btn-sm" type="button" onclick="shiftSportWeek(1)" aria-label="下一周">›</button>
          </div>
        </div>
        <div class="card-body">
          <p class="fitness-week-range" id="sportWeekRange"></p>
          <div class="sport-board-stats" id="sportBoardStats"></div>
          <div class="fitness-week-grid" id="sportWeekGrid"></div>
          <p class="fitness-board-hint">点击任意一天查看 / 编辑当天打卡与计划。</p>
        </div>
      </section>
      <section class="card">
        <div class="card-header">
          <div class="card-title"><span>📊</span> AI 运动数据分析</div>
          <span class="tag" id="sportAnalysisTag">未分析</span>
        </div>
        <div class="card-body">
          <div class="sport-analysis-controls">
            <label class="sr-only" for="sportAnalysisRange">时间范围</label>
            <select id="sportAnalysisRange" class="form-control" onchange="sportAnalysisRange=this.value">
              <option value="week">本周</option>
              <option value="30d">最近 30 天</option>
              <option value="all">全部</option>
            </select>
            <button data-admin-only data-ai-action="true" class="btn btn-primary" type="button" onclick="analyzeSportData()">分析我的运动数据</button>
          </div>
          <div class="sport-analysis-archive">
            <div class="sport-analysis-archive-head">
              <strong>已保存分析</strong>
              <span class="tag" id="sportAnalysisCount">0 条</span>
            </div>
            <div id="sportAnalysisArchiveList" class="sport-analysis-archive-list"></div>
          </div>
          <div id="sportAnalysisResult" class="sport-analysis-result" aria-live="polite"></div>
        </div>
      </section>
    </aside>
  </div>
`;

function escapeSportHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function renderSportMarkdown(value) {
  const markdown = String(value || '');
  if (!markdown.trim()) return '<p class="markdown-empty">暂无内容。</p>';
  if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined') {
    return `<p>${escapeSportHTML(markdown).replace(/\r?\n/g, '<br>')}</p>`;
  }
  return DOMPurify.sanitize(marked.parse(markdown, { breaks: true, gfm: true }));
}

function normalizeSportMarkdown(value) {
  return String(value || '')
    .replace(/^```(?:markdown|md)?\s*|\s*```$/gi, '')
    .trim();
}

function syncSportEquipmentChip(input) {
  const chip = input.closest('.fitness-equipment-chip');
  if (chip) chip.classList.toggle('is-checked', input.checked);
}

/* ---------- 日期工具 ---------- */

function toSportDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getSportWeekStart(reference = new Date()) {
  const date = new Date(reference);
  const weekday = date.getDay();
  date.setDate(date.getDate() + (weekday === 0 ? -6 : 1 - weekday));
  date.setHours(0, 0, 0, 0);
  return date;
}

function getSportWeekKeys(reference = new Date()) {
  const monday = getSportWeekStart(reference);
  return SPORT_WEEKDAYS.map((_, index) => {
    const date = new Date(monday);
    date.setDate(monday.getDate() + index);
    return toSportDateKey(date);
  });
}

function formatSportShortDate(dateKey) {
  const [, month, day] = String(dateKey).split('-');
  return `${Number(month)}月${Number(day)}日`;
}

function formatSportFullDate(dateKey) {
  const [year, month, day] = String(dateKey).split('-').map(Number);
  const weekday = SPORT_WEEKDAYS[(new Date(year, month - 1, day).getDay() + 6) % 7];
  return `${year}年${month}月${day}日 ${weekday}`;
}

function sportUID(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------- 数据存储（Store 云端同步） ---------- */

function loadSportStore(key, field) {
  const raw = Store.read(key, null);
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  return Array.isArray(value[field]) ? value[field] : [];
}

function persistSportStore(key, field, list, label) {
  const value = { version: 1, [field]: list, updatedAt: Date.now() };
  Store.write(key, value, { label });
  return value;
}

function loadSportPlans() { return loadSportStore(SPORT_PLANS_KEY, 'plans'); }
function saveSportPlans(plans) { return persistSportStore(SPORT_PLANS_KEY, 'plans', plans, '运动训练计划'); }
function loadSportCheckins() { return loadSportStore(SPORT_CHECKINS_KEY, 'records'); }
function saveSportCheckins(records) { return persistSportStore(SPORT_CHECKINS_KEY, 'records', records, '运动打卡记录'); }

/** 兼容旧 pe_fitness_weekly_log_v1：旧记录转成今日计划，历史不丢 */
function migrateLegacyFitnessLogs() {
  if (localStorage.getItem('pe_sport_legacy_migrated_v1') === '1') return;
  let legacy = null;
  try {
    legacy = JSON.parse(localStorage.getItem(LEGACY_FITNESS_LOG_KEY) || 'null');
  } catch (error) { legacy = null; }
  if (legacy && typeof legacy === 'object') {
    const plans = loadSportPlans();
    const existingDates = new Set(plans.map(plan => plan.date));
    Object.keys(legacy).forEach(dateKey => {
      const record = legacy[dateKey];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || existingDates.has(dateKey) || !record) return;
      existingDates.add(dateKey);
      plans.push({
        id: sportUID('plan'),
        date: dateKey,
        title: String(record.target || '训练计划'),
        goal: '',
        content: String(record.markdown || ''),
        duration: '',
        intensity: '',
        source: record.source === 'manual' ? 'manual' : 'ai',
        equipment: Array.isArray(record.equipment) ? record.equipment : [],
        createdAt: record.savedAt || new Date().toISOString(),
        updatedAt: record.savedAt || new Date().toISOString(),
        migrated: true,
      });
    });
    if (plans.length) saveSportPlans(plans);
  }
  try { localStorage.setItem('pe_sport_legacy_migrated_v1', '1'); } catch (error) { /* 忽略 */ }
}

function getSportFormData() {
  const target = String(document.getElementById('sportTarget')?.value || '').trim();
  const goal = String(document.getElementById('sportGoal')?.value || '').trim();
  const level = String(document.getElementById('sportLevel')?.value || SPORT_LEVELS[0]).trim();
  const duration = String(document.getElementById('sportDuration')?.value || '').trim();
  const venue = String(document.getElementById('sportVenueOther')?.value || '').trim();
  const extra = String(document.getElementById('sportExtra')?.value || '').trim();
  const equipment = Array.from(document.querySelectorAll('#sportEquipmentOptions input:checked'))
    .map(input => input.value);
  return { target, goal, level, duration, venue, extra, equipment };
}

function appendSportTag(tag) {
  const input = document.getElementById('sportTarget');
  if (!input) return;
  const current = String(input.value || '').trim();
  const parts = current.split(/[+,，、]/).map(item => item.trim()).filter(Boolean);
  if (!parts.includes(tag)) parts.push(tag);
  input.value = parts.join('、');
  input.focus();
}

function resetSportDemandForm() {
  ['sportTarget', 'sportGoal', 'sportDuration', 'sportVenueOther', 'sportExtra'].forEach(id => {
    const node = document.getElementById(id);
    if (node) node.value = '';
  });
  const level = document.getElementById('sportLevel');
  if (level) level.value = SPORT_LEVELS[0];
  document.querySelectorAll('#sportEquipmentOptions input').forEach((input, index) => {
    input.checked = index === 0;
    syncSportEquipmentChip(input);
  });
  sportCurrentPlan = null;
  const sourceTag = document.getElementById('sportPlanSourceTag');
  if (sourceTag) sourceTag.textContent = '待生成';
  const actions = document.getElementById('sportPlanActions');
  if (actions) { actions.hidden = true; actions.innerHTML = ''; }
  renderSportNotice('填写上方需求并点击「生成今日训练计划」，结果将显示在这里。');
}

function renderSportNotice(message, type = 'info') {
  const result = document.getElementById('sportResult');
  if (!result) return;
  result.innerHTML = `
    <div class="result-placeholder ${escapeSportHTML(type)}">
      <span class="result-icon">${type === 'error' ? '⚠️' : '🤖'}</span>
      <p>${escapeSportHTML(message)}</p>
    </div>`;
}

/* ---------- AI 请求 ---------- */

function setSportGenerating(generating) {
  const btn = document.getElementById('sportGenerateBtn');
  if (!btn) return;
  btn.disabled = generating;
  btn.textContent = generating ? 'AI 教练正在编排…' : '生成今日训练计划';
}

async function requestSportAI(payload) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), SPORT_AI_TIMEOUT_MS) : null;
  let response;
  try {
    response = await fetch('/api/ai', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(typeof Auth !== 'undefined' && Auth.getPassword()
          ? { 'X-Admin-Password': Auth.getPassword() } : {}),
      },
      body: JSON.stringify(typeof AIConfig !== 'undefined'
        ? AIConfig.buildRequestBody('fitness', payload)
        : { type: 'fitness', ...payload }),
      signal: controller ? controller.signal : undefined,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('AI 响应超时，请稍后重试。');
    throw new Error('无法连接 AI 服务，请确认本地服务已启动或线上已部署。');
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!response.ok) {
    let detail;
    try { detail = await response.json(); } catch (error) { detail = null; }
    const serverMessage = detail?.error || `AI 服务响应异常（HTTP ${response.status}）`;
    /* 旧版后端不认识 mode:'analysis'，若仍用部位校验拦截，给出准确提示：
       数据分析只依赖已保存的打卡记录，与训练部位无关；需重新部署服务端。 */
    if (/训练部位|训练项目或目标关键词/.test(serverMessage)
      && (payload?.mode === 'analysis' || String(payload?.prompt || '').includes('打卡记录'))) {
      throw new Error('数据分析基于已保存的打卡记录生成，无需填写训练部位；'
        + '若持续出现该提示，请确认服务端已更新并重新部署。');
    }
    throw new Error(serverMessage);
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    return normalizeSportMarkdown(text);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  const consume = frame => {
    let eventName = 'message';
    const dataLines = [];
    frame.split(/\r?\n/).forEach(line => {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
    });
    if (!dataLines.length || dataLines.join('\n') === '[DONE]') return;
    try {
      const parsed = JSON.parse(dataLines.join('\n'));
      if (eventName === 'error') throw new Error(parsed.error || 'AI 生成失败');
      const delta = parsed.choices?.[0]?.delta?.content;
      if (typeof delta === 'string') content += delta;
    } catch (error) {
      if (error instanceof SyntaxError) return;
      throw error;
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || '';
    frames.forEach(consume);
  }
  if (buffer.trim()) consume(buffer);
  return normalizeSportMarkdown(content);
}

function buildSportPlanPrompt(form) {
  const parts = [
    `请为一名普通成年人编排一份今日训练计划。训练项目/目标关键词：${form.target}。`,
    form.goal && `具体目标：${form.goal}。`,
    form.level && `当前水平：${form.level}。`,
    form.duration && `可用时长：${form.duration}。`,
    form.venue && `场地：${form.venue}。`,
    form.equipment.length && `可用器械：${form.equipment.join('、')}。`,
    form.extra && `补充要求：${form.extra}。`,
    '',
    '输出 Markdown，严格包含以下五部分：',
    '## 一、热身（动作 + 时间，约 8-10 分钟）',
    '## 二、主训练（用表格写明动作/距离/配速/组数/次数/时间；跑步类必须给出目标距离与配速 min/km，跳绳类必须写明 1 分钟目标次数、失误/死绳控制、组数与总时长，力量类必须写明组数与每组次数）',
    '## 三、拉伸放松（动作 + 保持时间）',
    '## 四、安全提示（动作规范、疼痛停止信号、特殊人群建议）',
    '## 五、恢复建议（训练后补给、休息与下次训练建议）',
    '',
    '不得只给泛泛建议；未指定器械/场地时按合理默认（优先徒手）并给出替代动作。',
  ].filter(Boolean).join('\n');
  return parts;
}

async function generateSportPlan() {
  const form = getSportFormData();
  if (!form.target) {
    renderSportNotice('请先填写训练项目或目标关键词，再生成计划。', 'error');
    showToast('请先填写训练项目或目标关键词。', 'error');
    document.getElementById('sportTarget')?.focus();
    return;
  }
  setSportGenerating(true);
  renderSportNotice('AI 教练正在按你的项目/目标编排专项训练计划，请稍候…');
  try {
    const markdown = await requestSportAI({ prompt: buildSportPlanPrompt(form) });
    sportCurrentPlan = {
      id: sportUID('plan'), date: toSportDateKey(new Date()),
      title: form.target, goal: form.goal, level: form.level,
      duration: form.duration, venue: form.venue, equipment: form.equipment,
      extra: form.extra, content: markdown, source: 'ai',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    renderSportPlanResult(sportCurrentPlan);
    showToast('已生成今日训练计划，确认后可保存。');
  } catch (error) {
    const message = error instanceof Error ? error.message : '未知错误，请稍后重试。';
    renderSportNotice(`生成失败：${message}`, 'error');
    showToast(`生成失败：${message}`, 'error');
  } finally {
    setSportGenerating(false);
  }
}

/* ---------- 手动计划 ---------- */

function openManualSportPlanModal(plan = null) {
  const current = getSportFormData();
  const source = plan || sportCurrentPlan;
  const overlay = showModal('手动创建训练计划', `
    <form id="sportManualForm" onsubmit="return false;">
      <div class="sport-form-grid">
        <div class="form-group">
          <label for="sportManualTitle">项目 / 主题 <span class="required">*</span></label>
          <input id="sportManualTitle" class="form-control" type="text" value="${escapeSportHTML(source?.title || current.target || '')}" placeholder="例如：跑步 / 居家徒手">
        </div>
        <div class="form-group">
          <label for="sportManualGoal">目标</label>
          <input id="sportManualGoal" class="form-control" type="text" value="${escapeSportHTML(source?.goal || current.goal || '')}" placeholder="例如：完成 5km">
        </div>
        <div class="form-group">
          <label for="sportManualDuration">时长</label>
          <input id="sportManualDuration" class="form-control" type="text" value="${escapeSportHTML(source?.duration || current.duration || '')}" placeholder="例如：30 分钟">
        </div>
        <div class="form-group">
          <label for="sportManualIntensity">强度</label>
          <select id="sportManualIntensity" class="form-control">
            ${SPORT_INTENSITIES.map(item => `<option value="${item}" ${source?.intensity === item ? 'selected' : ''}>${item}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-group">
        <label for="sportManualContent">训练内容 <span class="required">*</span></label>
        <textarea id="sportManualContent" class="form-control" rows="10" placeholder="支持 Markdown。例如：&#10;- 热身慢跑 10 分钟&#10;- 跑步 4km，目标配速 6:15/km">${escapeSportHTML(source?.content || '')}</textarea>
      </div>
    </form>`, `
    <button class="btn btn-ghost" type="button" onclick="closeModal(this)">取消</button>
    <button class="btn btn-primary" type="button" onclick="saveManualSportPlan('${plan ? plan.id : ''}')">保存计划</button>`);
  overlay?.querySelector('.modal')?.classList.add('modal-lg');
  document.getElementById('sportManualTitle')?.focus();
}

function saveManualSportPlan(editId = '') {
  const title = String(document.getElementById('sportManualTitle')?.value || '').trim();
  const content = String(document.getElementById('sportManualContent')?.value || '').trim();
  if (!title) { showToast('请填写项目或主题。', 'error'); return; }
  if (!content) { showToast('请填写训练内容。', 'error'); return; }
  const plan = {
    id: editId || sportUID('plan'),
    date: toSportDateKey(new Date()),
    title,
    goal: String(document.getElementById('sportManualGoal')?.value || '').trim(),
    duration: String(document.getElementById('sportManualDuration')?.value || '').trim(),
    intensity: String(document.getElementById('sportManualIntensity')?.value || '').trim() || SPORT_INTENSITIES[1],
    content,
    source: 'manual',
    updatedAt: new Date().toISOString(),
  };
  const plans = loadSportPlans();
  const index = plans.findIndex(item => item.id === plan.id);
  if (index >= 0) plans[index] = { ...plans[index], ...plan };
  else plans.unshift({ ...plan, createdAt: new Date().toISOString() });
  saveSportPlans(plans);
  closeTopSportModal();
  /* ✅ 手动创建/编辑后保持折叠：不写入预览区、不展开正文，只刷新摘要列表 */
  clearSportPlanPreview();
  sportExpandedPlanId = null;
  renderSportPlanList();
  renderSportWeekBoard();
  scrollToSportPlanCard();
  showToast(editId ? '计划已更新并同步。' : '手动计划已创建并同步。');
}

function renderSportPlanResult(plan) {
  const result = document.getElementById('sportResult');
  const actions = document.getElementById('sportPlanActions');
  const sourceTag = document.getElementById('sportPlanSourceTag');
  if (!result) return;
  result.innerHTML = `
    <div class="result-summary">
      <span class="badge badge-primary">项目：${escapeSportHTML(plan.title || plan.target || '训练')}</span>
      ${plan.goal ? `<span class="badge badge-info">${escapeSportHTML(plan.goal)}</span>` : ''}
      ${plan.duration ? `<span class="badge badge-warning">${escapeSportHTML(plan.duration)}</span>` : ''}
      <span class="badge">${escapeSportHTML(SPORT_SOURCE_LABEL[plan.source] || '手动创建')}</span>
    </div>
    <article class="markdown-body fitness-full-markdown">${renderSportMarkdown(plan.content || plan.markdown)}</article>`;
  if (sourceTag) sourceTag.textContent = SPORT_SOURCE_LABEL[plan.source] || '手动创建';
  if (actions) {
    actions.hidden = false;
    actions.innerHTML = `
      <button class="btn btn-primary" type="button" onclick="saveSportPlanToToday()">💾 保存到今日计划</button>
      <button class="btn btn-secondary" type="button" onclick="checkinFromSportPlan()">✅ 完成打卡</button>
      <button class="btn btn-ghost" type="button" onclick="copySportText(sportCurrentPlan?.content || '')">复制</button>`;
  }
}

function saveSportPlanToToday() {
  if (!sportCurrentPlan) { showToast('请先生成或创建训练计划。', 'error'); return; }
  const plan = { ...sportCurrentPlan, date: toSportDateKey(new Date()) };
  const plans = loadSportPlans();
  const saved = { ...plan, id: plan.id || sportUID('plan'), updatedAt: new Date().toISOString() };
  plans.unshift(saved);
  saveSportPlans(plans);
  /* ✅ 保存后立即收起预览大段正文，列表保持折叠，页面明显变短 */
  clearSportPlanPreview();
  sportExpandedPlanId = null;
  renderSportPlanList();
  renderSportWeekBoard();
  scrollToSportPlanCard();
  showToast(`已保存到 ${formatSportShortDate(plan.date)} 的训练计划。`);
}

/** 清空生成预览区与操作条，避免同一份计划既在列表又在下方完整展开 */
function clearSportPlanPreview() {
  const result = document.getElementById('sportResult');
  const actions = document.getElementById('sportPlanActions');
  const sourceTag = document.getElementById('sportPlanSourceTag');
  if (result) result.innerHTML = '';
  if (actions) { actions.hidden = true; actions.innerHTML = ''; }
  if (sourceTag) sourceTag.textContent = '待生成';
  sportCurrentPlan = null;
}

/** 保存后把页面定位到「今日训练计划」卡片，让用户看到刚存的摘要行 */
function scrollToSportPlanCard() {
  const card = document.getElementById('sportPlanList')?.closest('.card');
  if (!card || typeof card.scrollIntoView !== 'function') return;
  try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  catch (error) { card.scrollIntoView(); }
}

function renderSportPlanList() {
  const host = document.getElementById('sportPlanList');
  if (!host) return;
  const today = toSportDateKey(new Date());
  const plans = loadSportPlans().filter(plan => plan.date === today).slice(0, 8);
  if (!plans.length) {
    host.innerHTML = '<p class="sport-plan-empty">今天还没有保存的训练计划。</p>';
    return;
  }
  /* 🗂️ 摘要行 + 内联展开区：默认折叠，一次只展开一条 */
  host.innerHTML = plans.map(plan => {
    const expanded = plan.id === sportExpandedPlanId;
    const title = plan.title || plan.target || '训练计划';
    const sourceLabel = SPORT_SOURCE_LABEL[plan.source] || '手动创建';
    return `
    <div class="sport-plan-item${expanded ? ' is-expanded' : ''}">
      <div class="sport-plan-item-main" role="button" tabindex="0"
        aria-expanded="${expanded}" aria-label="${expanded ? '收起' : '查看'} ${escapeSportHTML(title)}"
        onclick="toggleSportPlan('${plan.id}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();toggleSportPlan('${plan.id}')}">
        <strong>${escapeSportHTML(title)}</strong>
        <span class="sport-plan-item-meta">${escapeSportHTML(plan.goal || '未设目标')} · ${escapeSportHTML(sourceLabel)}${plan.duration ? ` · ${escapeSportHTML(plan.duration)}` : ''}</span>
      </div>
      <div class="sport-plan-item-actions">
        <button class="btn btn-ghost btn-sm" type="button" onclick="toggleSportPlan('${plan.id}')">${expanded ? '收起' : '查看'}</button>
        <button class="btn btn-ghost btn-sm" type="button" onclick="openManualSportPlanModalById('${plan.id}')">编辑</button>
        <button class="btn btn-ghost btn-sm" type="button" onclick="copySportPlan('${plan.id}')">复制</button>
        <button class="btn btn-danger btn-sm" type="button" onclick="deleteSportPlan('${plan.id}')">删除</button>
      </div>
      ${expanded ? `
      <div class="sport-plan-detail">
        <div class="sport-plan-detail-head">
          <strong>${escapeSportHTML(title)}</strong>
          <span class="badge">${escapeSportHTML(sourceLabel)}</span>
          <button class="btn btn-ghost btn-sm" type="button" onclick="toggleSportPlan('${plan.id}')">收起</button>
        </div>
        <article class="markdown-body fitness-full-markdown">${renderSportMarkdown(plan.content || plan.markdown)}</article>
      </div>` : ''}
    </div>`;
  }).join('');
}

/** 点击标题/整行/查看：切换内联展开；一次只展开一条 */
function toggleSportPlan(id) {
  sportExpandedPlanId = sportExpandedPlanId === id ? null : id;
  renderSportPlanList();
}

function findSportPlan(id) { return loadSportPlans().find(plan => plan.id === id) || null; }

/** 兼容旧调用：查看即切换展开（不再弹窗常驻大段正文） */
function viewSportPlan(id) { toggleSportPlan(id); }

function openManualSportPlanModalById(id) {
  const plan = findSportPlan(id);
  if (plan) openManualSportPlanModal(plan);
}

function copySportPlan(id) {
  const plan = findSportPlan(id);
  if (plan) copySportText(plan.content || plan.markdown || '');
}

function deleteSportPlan(id) {
  if (!window.confirm('确定删除这条训练计划吗？')) return;
  saveSportPlans(loadSportPlans().filter(plan => plan.id !== id));
  if (sportExpandedPlanId === id) sportExpandedPlanId = null;
  renderSportPlanList();
  showToast('训练计划已删除并同步。');
}

function copySportText(text) {
  const value = String(text || '').trim();
  if (!value) { showToast('没有可复制的内容。', 'info'); return; }
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(value).then(() => showToast('已复制到剪贴板。')).catch(() => fallbackCopy(value));
  } else fallbackCopy(value);
}

function fallbackCopy(value) {
  const area = document.createElement('textarea');
  area.value = value;
  document.body.appendChild(area);
  area.select();
  try { document.execCommand('copy'); showToast('已复制到剪贴板。'); }
  catch (error) { showToast('复制失败，请手动选择文本。', 'error'); }
  area.remove();
}

/* ---------- 手动打卡 ---------- */

function parseDurationToSeconds(text) {
  const value = String(text || '').trim();
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value);
  const match = value.match(/^(\d{1,3}):([0-5]?\d)$/);
  if (match) return Number(match[1]) * 60 + Number(match[2]);
  const minutes = value.match(/(\d+(?:\.\d+)?)\s*(?:分钟|分|min)/i);
  if (minutes) return Math.round(Number(minutes[1]) * 60);
  return 0;
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function computePace(distanceKm, seconds, override = '') {
  const overrideText = String(override || '').trim();
  if (overrideText) return overrideText;
  const distance = Number(distanceKm);
  const total = Number(seconds);
  if (!(distance > 0) || !(total > 0)) return '';
  const pace = total / 60 / distance;
  const minutes = Math.floor(pace);
  const secs = Math.round((pace - minutes) * 60);
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function parseReps(text) {
  return String(text || '')
    .split(/[,，、\s]+/).map(item => Number(item.trim())).filter(value => Number.isFinite(value) && value > 0);
}

function sportFieldCategory(sport) {
  const name = String(sport || '');
  if (/跑步|慢跑|快走|跑/.test(name)) return 'run';
  if (/跳绳/.test(name)) return 'rope';
  if (/引体|俯卧撑|深蹲|仰卧起坐|力量|平板/.test(name)) return 'strength';
  return 'other';
}

function renderSportDynamicFields() {
  const sport = String(document.getElementById('sportCheckinSport')?.value || '').trim();
  const host = document.getElementById('sportDynamicFields');
  if (!host) return;
  const category = sportFieldCategory(sport);
  if (category === 'run') {
    host.innerHTML = `
      <div class="sport-form-grid">
        <div class="form-group"><label for="sportRunDistance">距离（km）</label><input id="sportRunDistance" class="form-control" type="number" min="0" step="0.01" placeholder="例如：4"></div>
        <div class="form-group"><label for="sportRunTime">用时（25:30 或秒数）</label><input id="sportRunTime" class="form-control" type="text" placeholder="例如：25:30"></div>
        <div class="form-group"><label for="sportRunPace">配速（min/km，可手填）</label><input id="sportRunPace" class="form-control" type="text" placeholder="自动计算，可覆盖"></div>
      </div>`;
  } else if (category === 'rope') {
    host.innerHTML = `
      <div class="sport-form-grid">
        <div class="form-group"><label for="sportRopeOneMin">1 分钟次数</label><input id="sportRopeOneMin" class="form-control" type="number" min="0" placeholder="例如：150"></div>
        <div class="form-group"><label for="sportRopeMiss">失误 / 死绳次数</label><input id="sportRopeMiss" class="form-control" type="number" min="0" placeholder="例如：2"></div>
        <div class="form-group"><label for="sportRopeSets">组数</label><input id="sportRopeSets" class="form-control" type="number" min="0" placeholder="例如：3"></div>
        <div class="form-group"><label for="sportRopeTotal">总次数 / 总时长</label><input id="sportRopeTotal" class="form-control" type="text" placeholder="例如：450 次 / 10 分钟"></div>
      </div>`;
  } else if (category === 'strength') {
    host.innerHTML = `
      <div class="sport-form-grid">
        <div class="form-group"><label for="sportSets">组数</label><input id="sportSets" class="form-control" type="number" min="0" placeholder="例如：4"></div>
        <div class="form-group"><label for="sportReps">每组次数（逗号分隔）</label><input id="sportReps" class="form-control" type="text" placeholder="例如：10,10,8"></div>
      </div>`;
  } else {
    host.innerHTML = `
      <div class="form-group"><label for="sportOtherMetric">量化描述 / 数值</label><input id="sportOtherMetric" class="form-control" type="text" placeholder="例如：运球 200 次 / 对抗 3 局"></div>`;
  }
}

function openSportCheckinModal(record = null, presetDate = '') {
  const sport = record?.sport || '';
  const isCustom = sport && !SPORT_PRESET_SPORTS.includes(sport);
  const overlay = showModal(record ? '编辑运动打卡' : '＋ 今日打卡', `
    <form id="sportCheckinForm" onsubmit="return false;">
      <div class="sport-form-grid">
        <div class="form-group">
          <label for="sportCheckinDate">日期 <span class="required">*</span></label>
          <input id="sportCheckinDate" class="form-control" type="date" value="${escapeSportHTML(record?.date || presetDate || toSportDateKey(new Date()))}">
        </div>
        <div class="form-group">
          <label for="sportCheckinSport">运动项目 <span class="required">*</span></label>
          <select id="sportCheckinSport" class="form-control" onchange="renderSportDynamicFields()">
            ${SPORT_PRESET_SPORTS.map(item => `<option value="${item}" ${item === sport ? 'selected' : ''}>${item}</option>`).join('')}
            ${isCustom ? `<option value="${escapeSportHTML(sport)}" selected>${escapeSportHTML(sport)}</option>` : ''}
          </select>
        </div>
        <div class="form-group">
          <label for="sportCheckinCustom">自定义项目（选填）</label>
          <input id="sportCheckinCustom" class="form-control" type="text" value="${isCustom ? '' : ''}" placeholder="填写后优先于上方选择">
        </div>
        <div class="form-group">
          <label for="sportCheckinDuration">时长（分钟）</label>
          <input id="sportCheckinDuration" class="form-control" type="number" min="0" value="${record?.durationMin || ''}" placeholder="例如：30">
        </div>
        <div class="form-group">
          <label for="sportCheckinIntensity">强度</label>
          <select id="sportCheckinIntensity" class="form-control">
            ${SPORT_INTENSITIES.map(item => `<option value="${item}" ${record?.intensity === item ? 'selected' : ''}>${item}</option>`).join('')}
          </select>
        </div>
      </div>
      <div id="sportDynamicFields"></div>
      <div class="form-group">
        <label for="sportCheckinNote">备注</label>
        <textarea id="sportCheckinNote" class="form-control" rows="2" placeholder="状态、感受、环境等">${escapeSportHTML(record?.note || '')}</textarea>
      </div>
    </form>`, `
    <button class="btn btn-ghost" type="button" onclick="closeModal(this)">取消</button>
    <button class="btn btn-primary" type="button" onclick="saveSportCheckin('${record ? record.id : ''}')">保存打卡</button>`);
  overlay?.querySelector('.modal')?.classList.add('modal-lg');
  renderSportDynamicFields();
  if (record) applySportCheckinMetrics(record);
}

function applySportCheckinMetrics(record) {
  const metrics = record?.metrics || {};
  const category = sportFieldCategory(record?.sport);
  const set = (id, value) => { const node = document.getElementById(id); if (node) node.value = value ?? ''; };
  if (category === 'run') {
    set('sportRunDistance', metrics.distanceKm); set('sportRunTime', metrics.timeText || formatDuration(metrics.seconds));
    set('sportRunPace', metrics.pace);
  } else if (category === 'rope') {
    set('sportRopeOneMin', metrics.oneMinuteCount); set('sportRopeMiss', metrics.missCount);
    set('sportRopeSets', metrics.sets); set('sportRopeTotal', metrics.totalText);
  } else if (category === 'strength') {
    set('sportSets', metrics.sets); set('sportReps', (metrics.reps || []).join(','));
  } else set('sportOtherMetric', metrics.description);
}

function collectSportCheckinMetrics(sport) {
  const category = sportFieldCategory(sport);
  if (category === 'run') {
    const distanceKm = Number(document.getElementById('sportRunDistance')?.value || 0) || 0;
    const timeText = String(document.getElementById('sportRunTime')?.value || '').trim();
    const seconds = parseDurationToSeconds(timeText);
    const pace = computePace(distanceKm, seconds, document.getElementById('sportRunPace')?.value);
    return { category, distanceKm, timeText, seconds, pace };
  }
  if (category === 'rope') {
    return {
      category,
      oneMinuteCount: Number(document.getElementById('sportRopeOneMin')?.value || 0) || 0,
      missCount: Number(document.getElementById('sportRopeMiss')?.value || 0) || 0,
      sets: Number(document.getElementById('sportRopeSets')?.value || 0) || 0,
      totalText: String(document.getElementById('sportRopeTotal')?.value || '').trim(),
    };
  }
  if (category === 'strength') {
    const reps = parseReps(document.getElementById('sportReps')?.value || '');
    return {
      category,
      sets: Number(document.getElementById('sportSets')?.value || 0) || 0,
      reps,
      totalReps: reps.reduce((sum, value) => sum + value, 0),
    };
  }
  return { category, description: String(document.getElementById('sportOtherMetric')?.value || '').trim() };
}

function describeSportCheckin(record) {
  const metrics = record.metrics || {};
  if (metrics.category === 'run') {
    return `${metrics.distanceKm || 0}km · ${formatDuration(metrics.seconds)} · 配速 ${metrics.pace || '—'}`;
  }
  if (metrics.category === 'rope') {
    return `1分钟 ${metrics.oneMinuteCount || 0} 次 · 失误 ${metrics.missCount || 0} · ${metrics.sets || 0} 组`;
  }
  if (metrics.category === 'strength') {
    return `${metrics.sets || 0} 组 · 共 ${metrics.totalReps || 0} 次`;
  }
  return metrics.description || '已完成';
}

function saveSportCheckin(editId = '') {
  const date = String(document.getElementById('sportCheckinDate')?.value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { showToast('请选择有效日期。', 'error'); return; }
  const preset = String(document.getElementById('sportCheckinSport')?.value || '').trim();
  const custom = String(document.getElementById('sportCheckinCustom')?.value || '').trim();
  const sport = custom || preset;
  if (!sport) { showToast('请选择或填写运动项目。', 'error'); return; }
  const record = {
    id: editId || sportUID('ck'),
    date, sport,
    durationMin: Number(document.getElementById('sportCheckinDuration')?.value || 0) || 0,
    intensity: String(document.getElementById('sportCheckinIntensity')?.value || '').trim() || SPORT_INTENSITIES[1],
    note: String(document.getElementById('sportCheckinNote')?.value || '').trim(),
    metrics: collectSportCheckinMetrics(sport),
    updatedAt: new Date().toISOString(),
  };
  const records = loadSportCheckins();
  const index = records.findIndex(item => item.id === record.id);
  if (index >= 0) records[index] = { ...records[index], ...record };
  else records.unshift({ ...record, createdAt: new Date().toISOString() });
  saveSportCheckins(records);
  closeTopSportModal();
  renderSportWeekBoard();
  showToast(editId ? '打卡已更新并同步。' : `已记录 ${sport}，数据已同步。`);
}

function checkinFromSportPlan() {
  if (!sportCurrentPlan) { showToast('请先生成或选择一条训练计划。', 'error'); return; }
  const plan = sportCurrentPlan;
  openSportCheckinModal(null, plan.date || toSportDateKey(new Date()));
  const custom = document.getElementById('sportCheckinCustom');
  if (custom && plan.title) custom.value = plan.title;
  const note = document.getElementById('sportCheckinNote');
  if (note && plan.content) note.value = `来自训练计划：${plan.title}\n${String(plan.content).slice(0, 300)}`;
}

function deleteSportCheckin(id, silent = false) {
  if (!silent && !window.confirm('确定删除这条打卡记录吗？')) return;
  saveSportCheckins(loadSportCheckins().filter(record => record.id !== id));
  renderSportWeekBoard();
  if (!silent) showToast('打卡记录已删除并同步。');
}

/* ---------- 本周看板 ---------- */

function shiftSportWeek(direction) {
  if (direction === 0) sportWeekAnchor = new Date();
  else {
    const next = new Date(sportWeekAnchor);
    next.setDate(next.getDate() + direction * 7);
    sportWeekAnchor = next;
  }
  renderSportWeekBoard();
}

function summarizeSportWeek() {
  const keys = getSportWeekKeys(sportWeekAnchor);
  const records = loadSportCheckins().filter(record => keys.includes(record.date));
  const days = new Set(records.map(record => record.date)).size;
  const minutes = records.reduce((sum, record) => sum + (Number(record.durationMin) || 0), 0);
  const bySport = {};
  records.forEach(record => {
    const label = record.sport || '其他';
    if (!bySport[label]) bySport[label] = { count: 0, distance: 0, reps: 0 };
    bySport[label].count += 1;
    const metrics = record.metrics || {};
    if (metrics.category === 'run') bySport[label].distance += Number(metrics.distanceKm) || 0;
    if (metrics.category === 'strength') bySport[label].reps += Number(metrics.totalReps) || 0;
  });
  return { days, minutes, bySport, count: records.length };
}

function renderSportWeekBoard() {
  const grid = document.getElementById('sportWeekGrid');
  const range = document.getElementById('sportWeekRange');
  const stats = document.getElementById('sportBoardStats');
  if (!grid) return;
  const weekKeys = getSportWeekKeys(sportWeekAnchor);
  const todayKey = toSportDateKey(new Date());
  const records = loadSportCheckins();
  const plans = loadSportPlans();

  grid.innerHTML = weekKeys.map((dateKey, index) => {
    const dayRecords = records.filter(record => record.date === dateKey);
    const dayPlans = plans.filter(plan => plan.date === dateKey);
    const classes = ['fitness-day-card'];
    if (dayRecords.length) classes.push('is-recorded');
    if (dateKey === todayKey) classes.push('is-today');
    const label = dayRecords.length
      ? dayRecords.map(record => record.sport).slice(0, 2).join('、')
      : (dayPlans.length ? `计划：${dayPlans[0].title || '训练'}` : '休息日');
    return `
      <button class="${classes.join(' ')}" type="button" onclick="openSportDayDetail('${dateKey}')"
        aria-label="${SPORT_WEEKDAYS[index]} ${formatSportShortDate(dateKey)} ${escapeSportHTML(label)}">
        <span class="fitness-day-weekday">${SPORT_WEEKDAYS[index]}</span>
        <span class="fitness-day-date">${dateKey.slice(5).replace('-', '/')}</span>
        <span class="fitness-day-icon" aria-hidden="true">${dayRecords.length ? '🏃' : (dayPlans.length ? '📋' : '😴')}</span>
        <span class="fitness-day-status">${escapeSportHTML(label)}</span>
      </button>`;
  }).join('');

  if (range) {
    range.textContent = `${formatSportShortDate(weekKeys[0])} - ${formatSportShortDate(weekKeys[6])}`;
  }
  if (stats) {
    const summary = summarizeSportWeek();
    const sportSummary = Object.entries(summary.bySport).map(([name, value]) => {
      const details = [];
      if (value.distance) details.push(`${value.distance.toFixed(1)}km`);
      if (value.reps) details.push(`${value.reps} 次`);
      details.push(`${value.count} 次打卡`);
      return `${name}：${details.join(' / ')}`;
    });
    stats.innerHTML = `
      <div class="sport-stat"><strong>${summary.days}</strong><span>打卡天数</span></div>
      <div class="sport-stat"><strong>${summary.minutes}</strong><span>总时长(分)</span></div>
      <div class="sport-stat sport-stat-wide"><strong>${summary.count}</strong><span>记录条数</span></div>
      ${sportSummary.length ? `<p class="sport-sport-summary">${sportSummary.map(escapeSportHTML).join('；')}</p>` : ''}`;
  }
}

function openSportDayDetail(dateKey) {
  const records = loadSportCheckins().filter(record => record.date === dateKey);
  const plans = loadSportPlans().filter(plan => plan.date === dateKey);
  const title = `${formatSportFullDate(dateKey)} 运动详情`;
  const recordsHTML = records.length ? records.map(record => `
    <div class="sport-day-record">
      <div class="sport-day-record-main">
        <strong>${escapeSportHTML(record.sport)}</strong>
        <span>${escapeSportHTML(describeSportCheckin(record))}</span>
        <span>${escapeSportHTML(String(record.durationMin || 0))} 分钟 · ${escapeSportHTML(record.intensity || '')}</span>
        ${record.note ? `<p class="sport-day-record-note">${escapeSportHTML(record.note)}</p>` : ''}
      </div>
      <div class="sport-day-record-actions">
        <button class="btn btn-ghost btn-sm" type="button" onclick="openSportCheckinModalById('${record.id}')">编辑</button>
        <button class="btn btn-danger btn-sm" type="button" onclick="deleteSportCheckin('${record.id}')">删除</button>
      </div>
    </div>`).join('') : '<p class="sport-empty">当天暂无打卡记录。</p>';
  const plansHTML = plans.length ? plans.map(plan => `
    <div class="sport-day-plan">
      <strong>${escapeSportHTML(plan.title || plan.target || '训练计划')}</strong>
      <article class="markdown-body">${renderSportMarkdown(String(plan.content || plan.markdown || '').slice(0, 1200))}</article>
    </div>`).join('') : '<p class="sport-empty">当天暂无训练计划。</p>';
  showModal(title, `
    <div class="sport-day-section"><h3>打卡记录</h3>${recordsHTML}</div>
    <div class="sport-day-section"><h3>训练计划</h3>${plansHTML}</div>`, `
    <button class="btn btn-secondary" type="button" onclick="closeTopSportModal();openSportCheckinModal(null,'${dateKey}')">＋ 新增打卡</button>
    <button class="btn btn-ghost" type="button" onclick="closeModal(this)">关闭</button>`);
}

function openSportCheckinModalById(id) {
  const record = loadSportCheckins().find(item => item.id === id);
  if (record) openSportCheckinModal(record);
}

/* ---------- AI 数据分析 ---------- */

function getAnalysisRecords(range) {
  const records = loadSportCheckins();
  if (range === 'all') return records;
  const monday = getSportWeekStart();
  if (range === 'week') return records.filter(record => record.date >= toSportDateKey(monday));
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  return records.filter(record => record.date >= toSportDateKey(cutoff));
}

function buildSportAnalysisPrompt(range, records) {
  if (!records.length) return '';
  const rows = [...records].sort((a, b) => a.date.localeCompare(b.date)).map(record => {
    const metrics = record.metrics || {};
    const detail = metrics.category === 'run'
      ? `距离 ${metrics.distanceKm || 0}km，用时 ${formatDuration(metrics.seconds)}，配速 ${metrics.pace || '未提供'}`
      : metrics.category === 'rope'
        ? `1分钟 ${metrics.oneMinuteCount || 0} 次，失误 ${metrics.missCount || 0} 次，${metrics.sets || 0} 组`
        : metrics.category === 'strength'
          ? `${metrics.sets || 0} 组，每组 [${(metrics.reps || []).join(',')}]，共 ${metrics.totalReps || 0} 次`
          : (metrics.description || '无量化数据');
    return `- ${record.date}｜${record.sport}｜${detail}｜时长 ${record.durationMin || 0} 分钟｜强度 ${record.intensity || '未填'}${record.note ? `｜备注 ${record.note}` : ''}`;
  }).join('\n');
  const rangeLabel = { week: '本周', '30d': '最近 30 天', all: '全部' }[range] || '所选范围';
  return [
    `以下是我在「${rangeLabel}」的真实运动打卡记录，请做结构化对比分析：`,
    rows,
    '',
    '请输出 Markdown，包含：',
    '## 一、数据概览（按项目汇总次数、总时长、距离/次数等）',
    '## 二、同项目对比（与上一次 / 历史数据比：配速、次数、时长、训练量的变化）',
    '## 三、体能变化与训练量合理性',
    '## 四、恢复与受伤风险评估',
    '## 五、下次训练建议（针对跑步 / 引体向上 / 跳绳等具体项目给出可执行的调整）',
    '',
    '只依据上面给出的真实数据分析；数据不足或缺少可比历史时，明确说明不足，绝不编造数值或结论。',
  ].join('\n');
}

const SPORT_ANALYSIS_RANGE_LABEL = { week: '本周', '30d': '最近 30 天', all: '全部' };

function buildSportAnalysisTitle(range, createdAt) {
  const label = SPORT_ANALYSIS_RANGE_LABEL[range] || '所选范围';
  const parsed = createdAt ? new Date(createdAt) : new Date();
  const dateKey = Number.isNaN(parsed.getTime()) ? toSportDateKey(new Date()) : toSportDateKey(parsed);
  return `${label}运动分析 · ${dateKey}`;
}

function makeSportAnalysisSummary(content) {
  const plain = normalizeSportMarkdown(content)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*_`>|\[\]()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 80 ? `${plain.slice(0, 80)}…` : plain;
}

/** 稳定 id：旧记录缺 id 时按标题+时间确定性生成，避免每次读取 id 都变化导致点击查看失效 */
function stableSportAnalysisId(item, fallbackIndex = 0) {
  const seed = `${item.title || ''}|${item.createdAt || ''}|${item.range || ''}|${fallbackIndex}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `an-${(hash >>> 0).toString(36)}`;
}

/** 读取分析归档；兼容旧版 { version:1, range, markdown } 与缺 id 记录，迁移后立即写回保证 id 稳定 */
function loadSportAnalysisData() {
  const raw = Store.read(SPORT_ANALYSIS_KEY, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { version: 2, archives: [] };
  let archives = null;
  if (Array.isArray(raw.archives)) {
    archives = raw.archives
      .filter(item => item && typeof item === 'object')
      .map((item, index) => (item.id ? item : { ...item, id: stableSportAnalysisId(item, index) }));
  } else if (raw.markdown) {
    const range = raw.range || 'week';
    const createdAt = raw.createdAt || new Date().toISOString();
    const content = normalizeSportMarkdown(raw.markdown);
    const legacy = {
      title: buildSportAnalysisTitle(range, createdAt),
      range,
      rangeLabel: SPORT_ANALYSIS_RANGE_LABEL[range] || '所选范围',
      createdAt,
      updatedAt: createdAt,
      content,
      summary: makeSportAnalysisSummary(content),
      recordCount: Number(raw.recordCount) || 0,
      migrated: true,
    };
    archives = [{ ...legacy, id: stableSportAnalysisId(legacy, 0) }];
  }
  if (!archives) return { version: 2, archives: [] };
  /* 迁移或补齐 id 后写回 Store，让渲染与点击查到同一份稳定 id */
  const needsNormalize = !Array.isArray(raw.archives)
    || archives.some((item, index) => raw.archives[index]?.id !== item.id);
  if (needsNormalize) persistSportAnalysisData({ archives });
  return { version: 2, archives };
}

function persistSportAnalysisData(data) {
  const value = { version: 2, archives: data.archives, updatedAt: Date.now() };
  Store.write(SPORT_ANALYSIS_KEY, value, { label: '运动数据分析归档' });
  return value;
}

async function analyzeSportData() {
  const range = sportAnalysisRange || 'week';
  const records = getAnalysisRecords(range);
  const host = document.getElementById('sportAnalysisResult');
  const tag = document.getElementById('sportAnalysisTag');
  if (!records.length) {
    if (host) host.innerHTML = '<div class="result-placeholder info"><span class="result-icon">ℹ️</span><p>所选范围内暂无打卡数据，先去打卡再来分析。</p></div>';
    showToast('所选范围内暂无打卡数据。', 'info');
    return;
  }
  if (tag) tag.textContent = '分析中…';
  if (host) host.innerHTML = '<div class="result-placeholder info"><span class="result-icon">🤖</span><p>正在整理打卡数据并生成对比分析…</p></div>';
  try {
    /* 📊 mode:'analysis' = 基于已保存打卡记录做数据分析，不校验训练部位。
       bodyPart 仅作旧版后端兜底：老服务忽略 mode，看到这个字段也不会用部位校验错误拦截分析。 */
    const markdown = await requestSportAI({
      mode: 'analysis',
      bodyPart: '运动数据分析',
      prompt: buildSportAnalysisPrompt(range, records),
    });
    sportCurrentAnalysis = {
      range,
      rangeLabel: SPORT_ANALYSIS_RANGE_LABEL[range] || '所选范围',
      content: normalizeSportMarkdown(markdown),
      recordCount: records.length,
      createdAt: new Date().toISOString(),
    };
    renderSportAnalysisPreview();
    if (tag) tag.textContent = '待保存';
    showToast('分析完成，点击「保存分析结果」归档。');
  } catch (error) {
    const message = error instanceof Error ? error.message : '分析失败，请稍后重试。';
    if (host) host.innerHTML = `<div class="result-placeholder error"><span class="result-icon">⚠️</span><p>${escapeSportHTML(message)}</p></div>`;
    if (tag) tag.textContent = '分析失败';
    showToast(message, 'error');
  }
}

/** 当前生成结果预览区：仅放本次未保存的大段分析正文与保存按钮 */
function renderSportAnalysisPreview() {
  const host = document.getElementById('sportAnalysisResult');
  if (!host) return;
  if (!sportCurrentAnalysis) { host.innerHTML = ''; return; }
  const draft = sportCurrentAnalysis;
  host.innerHTML = `
    <div class="sport-analysis-preview">
      <div class="sport-analysis-preview-head">
        <strong>${escapeSportHTML(draft.rangeLabel)}分析结果</strong>
        <span class="badge">${draft.recordCount} 条打卡</span>
      </div>
      <article class="markdown-body">${renderSportMarkdown(draft.content)}</article>
      <div class="sport-analysis-actions">
        <button class="btn btn-primary btn-sm" type="button" onclick="saveSportAnalysisResult()">💾 保存分析结果</button>
        <button class="btn btn-ghost btn-sm" type="button" onclick="copySportAnalysisDraft()">复制分析</button>
      </div>
    </div>`;
}

/** 保存后立即清空预览大段正文，只保留归档列表中的紧凑卡片 */
function clearSportAnalysisPreview() {
  const host = document.getElementById('sportAnalysisResult');
  const tag = document.getElementById('sportAnalysisTag');
  if (host) host.innerHTML = '';
  if (tag) tag.textContent = '未分析';
  sportCurrentAnalysis = null;
}

function saveSportAnalysisResult() {
  if (!sportCurrentAnalysis) { showToast('请先生成分析结果。', 'error'); return; }
  const data = loadSportAnalysisData();
  const now = new Date().toISOString();
  let title = buildSportAnalysisTitle(sportCurrentAnalysis.range, now);
  if (data.archives.some(item => item.title === title)) {
    const savedAt = new Date(now);
    title += ` · ${String(savedAt.getHours()).padStart(2, '0')}:${String(savedAt.getMinutes()).padStart(2, '0')}`;
  }
  const archive = {
    id: sportUID('an'),
    title,
    range: sportCurrentAnalysis.range,
    rangeLabel: sportCurrentAnalysis.rangeLabel,
    createdAt: now,
    updatedAt: now,
    content: normalizeSportMarkdown(sportCurrentAnalysis.content),
    summary: makeSportAnalysisSummary(sportCurrentAnalysis.content),
    recordCount: sportCurrentAnalysis.recordCount,
  };
  data.archives.unshift(archive);
  persistSportAnalysisData(data);
  clearSportAnalysisPreview();
  expandedAnalysisId = null;
  renderSportAnalysisArchive();
  showToast('分析结果已保存并同步。');
}

function copySportAnalysisDraft() {
  copySportText(sportCurrentAnalysis?.content || '');
}

/** 事件委托：在列表容器上统一处理查看/编辑/复制/删除，避免重绘后内联 onclick 丢失 */
function bindSportAnalysisArchiveEvents() {
  const host = document.getElementById('sportAnalysisArchiveList');
  if (!host || host.dataset.sportDelegated === '1') return;
  host.dataset.sportDelegated = '1';
  const dispatch = target => {
    const card = target.closest('[data-analysis-id]');
    if (!card || !host.contains(card)) return;
    const id = card.getAttribute('data-analysis-id');
    const action = target.closest('[data-action]')?.getAttribute('data-action')
      || (target.closest('.analysis-card-header') ? 'view-analysis' : null);
    if (action === 'view-analysis') toggleSportAnalysis(id);
    else if (action === 'edit-analysis') openSportAnalysisEditModal(id);
    else if (action === 'copy-analysis') copySportAnalysis(id);
    else if (action === 'delete-analysis') deleteSportAnalysis(id);
  };
  host.addEventListener('click', event => dispatch(event.target));
  host.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!event.target.closest('.analysis-card-header')) return;
    event.preventDefault();
    dispatch(event.target);
  });
}

function renderSportAnalysisArchive() {
  const host = document.getElementById('sportAnalysisArchiveList');
  const counter = document.getElementById('sportAnalysisCount');
  if (!host) return;
  const archives = loadSportAnalysisData().archives;
  if (counter) counter.textContent = `${archives.length} 条`;
  if (!archives.length) {
    host.innerHTML = '<p class="sport-plan-empty">暂无已保存的分析记录。</p>';
    return;
  }
  host.innerHTML = archives.map(item => {
    const id = escapeSportHTML(item.id);
    const expanded = item.id === expandedAnalysisId;
    const title = item.title || buildSportAnalysisTitle(item.range, item.createdAt);
    const rangeLabel = item.rangeLabel || SPORT_ANALYSIS_RANGE_LABEL[item.range] || '所选范围';
    const savedDate = /^\d{4}-\d{2}-\d{2}/.test(String(item.createdAt || ''))
      ? String(item.createdAt).slice(0, 10) : '—';
    const summary = item.summary || makeSportAnalysisSummary(item.content || '');
    return `
    <div class="sport-analysis-item${expanded ? ' is-expanded' : ''}" data-analysis-id="${id}">
      <div class="analysis-card-header sport-analysis-item-main" role="button" tabindex="0"
        data-action="view-analysis"
        aria-expanded="${expanded}" aria-label="${expanded ? '收起' : '查看'} ${escapeSportHTML(title)}">
        <strong>${escapeSportHTML(title)}</strong>
        <span class="sport-analysis-item-meta">${escapeSportHTML(rangeLabel)} · 保存于 ${escapeSportHTML(savedDate)}${item.recordCount ? ` · ${item.recordCount} 条打卡` : ''}</span>
        <p class="sport-analysis-item-summary">${escapeSportHTML(summary)}</p>
      </div>
      <div class="sport-analysis-item-actions">
        <button class="btn btn-ghost btn-sm" type="button" data-action="view-analysis">${expanded ? '收起' : '查看'}</button>
        <button class="btn btn-ghost btn-sm" type="button" data-action="edit-analysis">编辑</button>
        <button class="btn btn-ghost btn-sm" type="button" data-action="copy-analysis">复制</button>
        <button class="btn btn-danger btn-sm" type="button" data-action="delete-analysis">删除</button>
      </div>
      ${expanded ? `
      <div class="sport-analysis-detail">
        <div class="sport-analysis-detail-head">
          <strong>${escapeSportHTML(title)}</strong>
          <button class="btn btn-ghost btn-sm" type="button" data-action="view-analysis">收起</button>
        </div>
        <article class="markdown-body">${renderSportMarkdown(item.content || '')}</article>
      </div>` : ''}
    </div>`;
  }).join('');
}

/** 点击标题/查看切换内联展开；一次只展开一条，找不到时打印实际存储 id 便于定位 */
function toggleSportAnalysis(id) {
  const item = findSportAnalysis(id);
  if (!item) return;
  expandedAnalysisId = expandedAnalysisId === item.id ? null : item.id;
  renderSportAnalysisArchive();
}

function findSportAnalysis(id) {
  const archives = loadSportAnalysisData().archives;
  let item = archives.find(record => record.id === id);
  if (!item) {
    /* 兼容旧记录：按「标题|创建日期」匹配 */
    const [title, datePart] = String(id || '').split('|');
    item = archives.find(record => record.title === (title || id)
      && (!datePart || String(record.createdAt || '').slice(0, 10) === datePart));
  }
  if (!item) {
    console.warn('[运动分析] 未找到对应归档记录', {
      clickedId: id,
      storedIds: archives.map(record => record.id),
    });
  }
  return item || null;
}

function copySportAnalysis(id) {
  copySportText(findSportAnalysis(id)?.content || '');
}

function copyLastSportAnalysis() {
  copySportText(loadSportAnalysisData().archives[0]?.content || '');
}

function openSportAnalysisEditModal(id) {
  const item = findSportAnalysis(id);
  if (!item) { showToast('该分析记录已不存在，请刷新后重试。', 'error'); return; }
  const overlay = showModal('编辑运动分析', `
    <form id="sportAnalysisEditForm" onsubmit="return false;">
      <div class="form-group">
        <label for="sportAnalysisEditTitle">分析标题 <span class="required">*</span></label>
        <input id="sportAnalysisEditTitle" class="form-control" type="text" value="${escapeSportHTML(item.title || '')}">
      </div>
      <div class="form-group">
        <label for="sportAnalysisEditContent">分析正文 <span class="required">*</span></label>
        <textarea id="sportAnalysisEditContent" class="form-control" rows="14">${escapeSportHTML(item.content || '')}</textarea>
      </div>
    </form>`, `
    <button class="btn btn-ghost" type="button" onclick="closeModal(this)">取消</button>
    <button class="btn btn-primary" type="button" onclick="saveSportAnalysisEdit('${escapeSportHTML(item.id)}')">保存修改</button>`);
  overlay?.querySelector('.modal')?.classList.add('modal-lg');
  document.getElementById('sportAnalysisEditTitle')?.focus();
}

function saveSportAnalysisEdit(id) {
  const title = String(document.getElementById('sportAnalysisEditTitle')?.value || '').trim();
  const content = normalizeSportMarkdown(document.getElementById('sportAnalysisEditContent')?.value || '');
  if (!title) { showToast('请填写分析标题。', 'error'); return; }
  if (!content) { showToast('请填写分析正文。', 'error'); return; }
  const data = loadSportAnalysisData();
  const target = findSportAnalysis(id);
  if (!target) { showToast('该分析记录已不存在，请刷新后重试。', 'error'); return; }
  const index = data.archives.findIndex(item => item.id === target.id);
  data.archives[index] = {
    ...data.archives[index],
    title,
    content,
    summary: makeSportAnalysisSummary(content),
    updatedAt: new Date().toISOString(),
  };
  persistSportAnalysisData(data);
  closeTopSportModal();
  expandedAnalysisId = null;
  renderSportAnalysisArchive();
  showToast('分析归档已更新并同步。');
}

function deleteSportAnalysis(id) {
  if (!window.confirm('确定删除这条运动分析归档吗？')) return;
  const target = findSportAnalysis(id);
  if (!target) { showToast('该分析记录已不存在，请刷新后重试。', 'error'); return; }
  const data = loadSportAnalysisData();
  persistSportAnalysisData({ archives: data.archives.filter(item => item.id !== target.id) });
  if (expandedAnalysisId === target.id) expandedAnalysisId = null;
  renderSportAnalysisArchive();
  showToast('分析归档已删除并同步。');
}

/** 兼容旧调用：页面加载默认只渲染折叠归档，不自动展开历史正文 */
function renderSavedSportAnalysis() {
  renderSportAnalysisArchive();
}

function closeTopSportModal() {
  const overlay = document.querySelector('.modal-overlay');
  if (overlay) closeModal(overlay.querySelector('.modal-close') || overlay);
}

/* ---------- 初始化 ---------- */

migrateLegacyFitnessLogs();
renderSportPlanList();
renderSportWeekBoard();
renderSportNotice('填写上方需求并点击「生成今日训练计划」，结果将显示在这里。');
bindSportAnalysisArchiveEvents();
renderSavedSportAnalysis();
Store.onReady(() => {
  migrateLegacyFitnessLogs();
  /* 云端同步后若之前展开的计划/分析已不存在，自动收起，避免展开区指向失效条目 */
  if (sportExpandedPlanId && !findSportPlan(sportExpandedPlanId)) sportExpandedPlanId = null;
  if (expandedAnalysisId && !findSportAnalysis(expandedAnalysisId)) expandedAnalysisId = null;
  renderSportPlanList();
  renderSportWeekBoard();
  renderSavedSportAnalysis();
});
