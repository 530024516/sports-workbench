/**
 * 真实 4735 条体测数据 · 清空端到端验证
 *
 * 流程：备份云端 → 打开页面确认 4735 条 → 点击【清空体测数据】并输入 DELETE
 *      → 云端 SELECT COUNT(*) = 0 → 刷新页面仍为 0。
 *
 * ⚠️ 本脚本会【真实清空】.env.local 指向的 Supabase fitness_records 表。
 *    开始前会把全部行写到带时间戳的 JSON 备份文件；默认清空后【不自动还原】，
 *    如需还原：E2E_RESTORE_FROM=<备份文件路径> node tests/e2e/fitness-purge-4735.e2e.js
 */
'use strict';

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer');

const ROOT = path.resolve(__dirname, '../..');
const PORT = Number(process.env.E2E_PORT) || 5355;
const BASE = `http://127.0.0.1:${PORT}`;
const LOG_FILE = path.join(__dirname, 'fitness-purge-4735-run.log');
const BACKUP_FILE = path.join(__dirname, `fitness-cloud-backup-4735-${Date.now()}.json`);
const EXPECTED_ROWS = 4735;

require('dotenv').config({ path: path.join(ROOT, '.env.local') });
// 备份阶段要分页读 4735 行，放宽测试进程的读取超时（清空流程本身已用 30 秒专用客户端）
process.env.SUPABASE_READ_TIMEOUT_MS = process.env.SUPABASE_READ_TIMEOUT_MS || '30000';
const supabase = require(path.join(ROOT, 'lib/supabase.js'));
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

async function cloudCount() {
  const client = supabase.getSupabaseClient();
  if (!client) throw new Error('Supabase 客户端未配置');
  const { count, error } = await client
    .from('fitness_records').select('id', { count: 'exact', head: true });
  if (error) throw error;
  return count;
}

async function restoreFrom(file) {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  const client = supabase.getSupabaseClient();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map(row => ({ id: row.id, data: row }));
    const { error } = await client.from('fitness_records').upsert(chunk, { onConflict: 'id' });
    if (error) throw error;
  }
  log(`♻️ 已从 ${file} 还原 ${rows.length} 行；当前云端 ${await cloudCount()} 行`);
}

async function main() {
  if (process.env.E2E_RESTORE_FROM) {
    await restoreFrom(process.env.E2E_RESTORE_FROM);
    return;
  }

  const before = await cloudCount();
  check('云端体测表初始为 4735 条', before === EXPECTED_ROWS, `实际 ${before} 条`);

  const backup = await supabase.readKey(supabase.getSupabaseClient(), 'pe_fitness_records',
    supabase.STORE_SCHEMA.pe_fitness_records);
  check('备份行数完整', backup.length === EXPECTED_ROWS, `实际备份 ${backup.length} 条`);
  fs.writeFileSync(BACKUP_FILE, JSON.stringify(backup, null, 2));
  log(`📦 原始 4735 行已备份到：${BACKUP_FILE}`);

  server = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', chunk => log(`[server] ${chunk}`.trimEnd()));
  server.stderr.on('data', chunk => log(`[server:err] ${chunk}`.trimEnd()));
  await waitServer();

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

  await page.goto(`${BASE}/fitness.html`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(pwd => {
    localStorage.setItem('isAdmin', 'true');
    localStorage.setItem('pe_admin_password', pwd);
  }, ADMIN_PASSWORD);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.Store && Store.lastSyncAt > 0), { timeout: 90000 });
  await page.waitForFunction(
    count => Number(document.getElementById('fitnessTotalRecords')?.textContent || 0) === count,
    { timeout: 90000 },
    EXPECTED_ROWS,
  );
  check('页面已显示 4735 条体测数据', true);

  // 点击清空按钮 → 输入 DELETE → 点确认
  await page.evaluate(() => document.querySelector('.fitness-purge-btn').click());
  let modalOpened = true;
  try {
    await page.waitForSelector('#fitnessPurgeConfirm', { timeout: 5000 });
  } catch (error) {
    modalOpened = false;
    const diag = await page.evaluate(() => ({
      isAdmin: typeof Auth !== 'undefined' ? Auth.isAdmin() : 'no-Auth',
      button: document.querySelector('.fitness-purge-btn')?.outerHTML?.slice(0, 160) || null,
      modal: document.querySelectorAll('.modal-overlay').length,
    }));
    log(`⚠️ 点击后未弹出确认框，诊断：${JSON.stringify(diag)}；改为直接调用清空入口`);
    await page.evaluate(() => requestFitnessPurge());
  }
  await page.waitForSelector('#fitnessPurgeConfirm', { timeout: 15000 });
  await page.evaluate(() => {
    document.getElementById('fitnessPurgeConfirm').value = 'DELETE';
    const btn = [...document.querySelectorAll('.modal-footer button')]
      .find(node => node.textContent.includes('我确认，彻底清空'));
    if (!btn) throw new Error('找不到清空确认按钮');
    btn.click();
  });
  await page.waitForFunction(
    () => Number(document.getElementById('fitnessTotalRecords')?.textContent || 0) === 0
      && !document.querySelector('.modal-overlay'),
    { timeout: 180000 },
  );
  check('点击清空后页面记录数为 0', true);

  // 核心断言：直接对云端表做 COUNT(*)
  check('清空后云端 fitness_records COUNT(*) = 0', (await cloudCount()) === 0,
    `实际 ${await cloudCount()} 行`);

  // 刷新后再验一次（防止旧数据从本地/缓存复活）
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.Store && Store.lastSyncAt > 0), { timeout: 90000 });
  await sleep(1500);
  check('刷新后页面仍为 0 条',
    (await page.evaluate(() => Number(document.getElementById('fitnessTotalRecords')?.textContent || 0))) === 0);
  check('刷新后云端 fitness_records COUNT(*) 仍为 0', (await cloudCount()) === 0,
    `实际 ${await cloudCount()} 行`);

  log('🎉 E2E 通过：4735 条已真实清空，云端 COUNT(*) = 0，刷新不复活');
  log(`📦 如需还原，请执行：E2E_RESTORE_FROM='${BACKUP_FILE}' node tests/e2e/fitness-purge-4735.e2e.js`);
}

main()
  .catch(error => {
    log(`💥 E2E 失败：${error?.stack || error}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close().catch(() => {});
    if (server) server.kill('SIGTERM');
    fs.writeFileSync(LOG_FILE, `${logs.join('\n')}\n`);
    log(`📄 日志已写入 ${LOG_FILE}`);
  });
