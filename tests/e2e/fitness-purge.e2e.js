/**
 * 体测数据清空 · 真实浏览器 E2E
 *
 * 覆盖链路：本地假数据 + 云端假数据 → 页面点击【清空体测数据】并输入 DELETE
 *          → 刷新页面 → 断言云端 fitness_records 0 行、localStorage 为空、页面无数据。
 *
 * ⚠️ 本测试会操作 .env.local 指向的真实 Supabase 项目：
 *    开始前先备份 fitness_records 的全部行，结束后在 finally 中逐行 upsert 还原。
 *    运行前请确认可以短暂改写云端体测表。
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer');

const ROOT = path.resolve(__dirname, '../..');
const PORT = Number(process.env.E2E_PORT) || 5341;
const BASE = `http://127.0.0.1:${PORT}`;
const LOG_FILE = path.join(__dirname, 'fitness-purge-run.log');
// 每次运行写独立备份，绝不用新备份覆盖上一轮的原始数据
const BACKUP_FILE = path.join(__dirname, `fitness-cloud-backup-${Date.now()}.json`);

require('dotenv').config({ path: path.join(ROOT, '.env.local') });
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '').trim();
if (!ADMIN_PASSWORD) throw new Error('缺少 ADMIN_PASSWORD：请在 .env.local 中配置后重试');

const logs = [];
function log(line) {
  const text = String(line);
  logs.push(text);
  console.log(text);
}
function check(label, ok, detail = '') {
  log(`${ok ? '✅' : '❌'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) throw new Error(`${label}${detail ? `：${detail}` : ''}`);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let server = null;
let browser = null;
let cloudBackup = null;

async function waitServer() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/data?op=schema`);
      if (res.ok) return;
    } catch (error) { /* 服务还没起来 */ }
    await sleep(250);
  }
  throw new Error(`服务启动超时：${BASE}`);
}

async function api(pathname, options = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Admin-Password': ADMIN_PASSWORD,
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`API ${pathname} 返回 ${res.status}：${text}`);
  try { return JSON.parse(text); } catch (error) { return text; }
}

async function cloudRows() {
  const payload = await api('/api/data');
  const rows = payload?.data?.pe_fitness_records;
  return Array.isArray(rows) ? rows : [];
}

async function waitCloudEmpty(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await cloudRows();
    if (rows.length === 0) return rows;
    await sleep(500);
  }
  return rows;
}

const FAKES = [
  {
    id: 'e2e-purge-1', name: 'E2E测试学生甲', studentId: 'E2E-1', gender: '男',
    grade: '七年级', class: '1班', testType: '50米跑', value: 8.1,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'e2e-purge-2', name: 'E2E测试学生乙', studentId: 'E2E-2', gender: '女',
    grade: '八年级', class: '2班', testType: '立定跳远', value: 1.72,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'e2e-purge-3', name: 'E2E测试学生丙', studentId: 'E2E-3', gender: '男',
    grade: '九年级', class: '3班', testType: '引体向上', value: 9,
    createdAt: new Date().toISOString(),
  },
];

async function main() {
  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', chunk => log(`[server] ${chunk}`.trimEnd()));
  server.stderr.on('data', chunk => log(`[server:err] ${chunk}`.trimEnd()));
  await waitServer();

  // ① 备份云端原始数据（finally 中还原）
  const initial = await api('/api/data');
  check('服务端已连接 Supabase', initial?.mode === 'supabase', `mode=${initial?.mode}`);
  cloudBackup = Array.isArray(initial?.data?.pe_fitness_records) ? initial.data.pe_fitness_records : [];
  fs.writeFileSync(BACKUP_FILE, JSON.stringify(cloudBackup, null, 2));
  log(`📦 已备份云端体测数据 ${cloudBackup.length} 行 → ${BACKUP_FILE}`);
  /* ⚠️ 云端初始为 0 行时拒绝继续：这往往意味着读取异常 / 上一次清空尚未还原，
     在这种状态下跑"清空"测试会丢失真正的原始数据。确认 0 行是预期状态可显式放行。 */
  check('云端备份非空（避免误清空真实数据）', cloudBackup.length > 0 || process.env.E2E_ALLOW_EMPTY_BACKUP === '1',
    `备份 ${cloudBackup.length} 行；如确认云端本来就空，请设置 E2E_ALLOW_EMPTY_BACKUP=1`);

  // ② 同时写入本地与云端假数据
  const writeReport = await api('/api/data', {
    method: 'POST',
    body: JSON.stringify({ key: 'pe_fitness_records', value: FAKES, deletedIds: [] }),
  });
  check('云端假数据写入成功', writeReport?.ok === true, JSON.stringify(writeReport?.report || writeReport));
  check('云端已含测试假数据', (await cloudRows()).filter(r => String(r?.id || '').startsWith('e2e-purge-')).length === FAKES.length);

  browser = await puppeteer.launch({
    headless: true,
    executablePath: await puppeteer.executablePath(),
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  page.on('pageerror', error => log(`[pageerror] ${error.message}`));
  page.on('console', message => {
    const text = message.text();
    if (text.includes('[Store]') || text.includes('清空') || message.type() === 'error') {
      log(`[page] ${text}`);
    }
  });
  page.on('request', request => {
    if (request.url().includes('/api/data') && request.method() === 'POST') {
      const body = String(request.postData() || '');
      log(`[POST /api/data] ${body.slice(0, 300)}`);
    }
  });

  await page.goto(`${BASE}/fitness.html`, { waitUntil: 'domcontentloaded' });
  await page.evaluate((pwd, fakes) => {
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', pwd);
    localStorage.setItem('pe_fitness_records', JSON.stringify(fakes));
    localStorage.removeItem('pe_fitness_records__local_backup');
    localStorage.removeItem('pe_sports_meet_backup_v1::pe_fitness_records');
  }, ADMIN_PASSWORD, FAKES);
  await page.reload({ waitUntil: 'domcontentloaded' });
  // 等首次云端同步落定，避免"清空中又被云端旧快照覆盖"的时序竞争
  await page.waitForFunction(() => Boolean(window.Store && Store.lastSyncAt > 0), { timeout: 60000 });
  await sleep(1000);
  await page.waitForFunction(
    () => Number(document.getElementById('fitnessTotalRecords')?.textContent || 0) > 0,
    { timeout: 30000 },
  );
  const localBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('pe_fitness_records') || '[]').length);
  check('本地假数据已就位', localBefore > 0, `localStorage ${localBefore} 条`);

  // ③ 点击清空按钮 → 输入 DELETE → 点红色确认按钮（用 DOM 赋值避免输入焦点竞争）
  await page.click('.fitness-purge-btn');
  await page.waitForSelector('#fitnessPurgeConfirm', { timeout: 10000 });
  await page.evaluate(() => {
    const input = document.getElementById('fitnessPurgeConfirm');
    input.value = 'DELETE';
    const btn = [...document.querySelectorAll('.modal-footer button')]
      .find(node => node.textContent.includes('我确认，彻底清空'));
    if (!btn) throw new Error('找不到清空确认按钮');
    btn.click();
  });
  await page.waitForFunction(
    () => Number(document.getElementById('fitnessTotalRecords')?.textContent || 0) === 0
      && !document.querySelector('.modal-overlay'),
    { timeout: 30000 },
  );
  check('点击清空后页面记录数为 0', true);

  // ④ 立即核对云端（此刻必须已经真的 DELETE，而不是仅返回 ok:true）
  const afterClear = await waitCloudEmpty();
  check('清空后云端 fitness_records 行数为 0', afterClear.length === 0, `实际 ${afterClear.length} 行`);

  // ⑤ 刷新页面，等待一次完整云端同步后再断言
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.Store && Store.lastSyncAt > 0), { timeout: 60000 });
  await sleep(1500);

  const state = await page.evaluate(() => {
    const raw = localStorage.getItem('pe_fitness_records');
    let parsed = null;
    try { parsed = raw ? JSON.parse(raw) : null; } catch (error) { parsed = null; }
    return {
      total: Number(document.getElementById('fitnessTotalRecords')?.textContent || 0),
      contentText: document.getElementById('fitnessContent')?.innerText || '',
      raw,
      localCount: Array.isArray(parsed) ? parsed.length : (parsed == null ? 0 : -1),
      backup: localStorage.getItem('pe_fitness_records__local_backup'),
      slotBackup: localStorage.getItem('pe_sports_meet_backup_v1::pe_fitness_records'),
      pending: typeof Store.getPendingWrites === 'function'
        ? Store.getPendingWrites().filter(item => item.key === 'pe_fitness_records').length : -1,
    };
  });
  check('刷新后页面记录数仍为 0', state.total === 0, `显示 ${state.total}`);
  check('刷新后页面没有测试数据', !state.contentText.includes('E2E测试学生'), state.contentText.slice(0, 120));
  check('刷新后本地缓存为空', state.localCount === 0, `raw=${state.raw}`);
  check('刷新后本地时光机备份为空', !state.backup && !state.slotBackup);
  check('刷新后该键没有待写队列残留', state.pending <= 0, `pending=${state.pending}`);

  const afterReloadCloud = await waitCloudEmpty();
  check('刷新后云端 fitness_records 行数仍为 0', afterReloadCloud.length === 0, `实际 ${afterReloadCloud.length} 行`);

  log('🎉 E2E 通过：清空后本地、云端、页面三处均为空，且刷新不复活');
}

main()
  .catch(error => {
    log(`💥 E2E 失败：${error?.stack || error}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    // 无论成功失败都还原云端体测表，避免把用户真实数据留在被清空状态
    if (cloudBackup !== null && cloudBackup.length > 0) {
      try {
        await api('/api/data', {
          method: 'POST',
          body: JSON.stringify({ key: 'pe_fitness_records', value: cloudBackup, deletedIds: [] }),
        });
        const restored = await cloudRows();
        log(`♻️ 云端体测数据已还原：${restored.length} 行`);
      } catch (error) {
        log(`❌ 云端体测数据还原失败，请从 ${BACKUP_FILE} 手动恢复：${error.message}`);
        process.exitCode = 1;
      }
    }
    if (browser) await browser.close().catch(() => {});
    if (server) server.kill('SIGTERM');
    fs.writeFileSync(LOG_FILE, `${logs.join('\n')}\n`);
    log(`📄 日志已写入 ${LOG_FILE}`);
  });
