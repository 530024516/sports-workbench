#!/usr/bin/env node
/**
 * CloudBase PostgreSQL → Supabase 迁移脚本（基于 pg_dump / psql）
 *
 * ⚠️ 前置条件：CloudBase 控制台需提供【PostgreSQL 直连地址】。
 *    本项目的 CloudBase REST 网关地址（xxx.api.tcloudbasegateway.com/v1/rdb/rest）
 *    只能走 HTTP，不能用于 pg_dump；请从 CloudBase 控制台的数据库连接信息中获取
 *    postgresql:// 格式的连接串，并确认来源 IP 在白名单内。
 *
 * 用法：
 *   CLOUDBASE_DATABASE_URL='postgresql://user:pass@host:5432/db?sslmode=require' \
 *   SUPABASE_DATABASE_URL='postgresql://postgres:pass@host:5432/postgres?sslmode=require' \
 *   npm run migrate:db -- [--data-only] [--tables app_settings,offline_resources] [--clean] [--dry-run]
 *
 * 也可使用别名 SOURCE_DATABASE_URL / TARGET_DATABASE_URL。
 * 连接串只在子进程参数中使用，日志里一律打码；不写死任何密钥。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const HELP = `
CloudBase PostgreSQL → Supabase 迁移工具

环境变量（二选一，优先级从上到下）：
  CLOUDBASE_DATABASE_URL   源库直连串（也可 SOURCE_DATABASE_URL）
  SUPABASE_DATABASE_URL    目标库直连串（也可 TARGET_DATABASE_URL）
  PGBIN                    pg_dump / psql 所在目录（可选，默认从 PATH 查找）

参数：
  --data-only          只导数据（默认结构与数据都导）
  --schema-only        只导结构
  --tables a,b,c       只导指定表（可重复传入 -t）
  --clean              导出时带 DROP 语句（--clean --if-exists）
  --dump-file FILE     自定义临时 SQL 文件路径
  --cleanup            导入成功后删除 SQL 文件（默认保留以便复查）
  --pgbin DIR          指定 PostgreSQL 客户端目录
  --dry-run            只打印打码后的执行计划，不真正执行
  -h, --help           显示帮助
`;

function parseArgs(argv) {
  const options = {
    dryRun: false, dataOnly: false, schemaOnly: false, clean: false, cleanup: false,
    tables: [], dumpFile: '', pgbin: process.env.PGBIN || '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      console.log(HELP);
      process.exit(0);
    } else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--data-only') options.dataOnly = true;
    else if (arg === '--schema-only') options.schemaOnly = true;
    else if (arg === '--clean') options.clean = true;
    else if (arg === '--cleanup') options.cleanup = true;
    else if (arg === '--pgbin') options.pgbin = String(argv[++i] || '').trim();
    else if (arg === '--dump-file') options.dumpFile = String(argv[++i] || '').trim();
    else if (arg.startsWith('--dump-file=')) options.dumpFile = arg.slice('--dump-file='.length).trim();
    else if (arg === '--tables') {
      options.tables.push(...String(argv[++i] || '').split(',').map(item => item.trim()).filter(Boolean));
    } else if (arg.startsWith('--tables=')) {
      options.tables.push(...arg.slice('--tables='.length).split(',').map(item => item.trim()).filter(Boolean));
    } else {
      throw new Error(`未知参数：${arg}（使用 --help 查看用法）`);
    }
  }
  if (options.dataOnly && options.schemaOnly) throw new Error('--data-only 与 --schema-only 不能同时使用');
  return options;
}

function readDatabaseURL(names) {
  for (const name of names) {
    const value = String(process.env[name] || '').trim();
    if (value) return { name, value };
  }
  return null;
}

/** 日志里绝不能出现密码：只留协议、主机、路径 */
function redact(connectionString) {
  try {
    const parsed = new URL(connectionString);
    const auth = parsed.username ? '***:***@' : '';
    return `${parsed.protocol}//${auth}${parsed.host}${parsed.pathname}`;
  } catch {
    return '<连接串已隐藏>';
  }
}

function assertPostgresURL(entry, label) {
  if (!entry) {
    throw new Error(`缺少${label}连接串：请在环境变量中设置 ${label === '源库' ? 'CLOUDBASE_DATABASE_URL' : 'SUPABASE_DATABASE_URL'}`);
  }
  if (!/^postgres(?:ql)?:\/\//i.test(entry.value)) {
    throw new Error(`${label}连接串必须以 postgresql:// 或 postgres:// 开头（收到的是 ${entry.name}）`);
  }
  return entry;
}

function resolveBinary(name, pgbin) {
  const binary = pgbin ? path.join(pgbin, name) : name;
  const probe = spawnSync(binary, ['--version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    throw new Error(`找不到 ${binary}：请安装 PostgreSQL 客户端，或用 --pgbin 指定目录`);
  }
  return binary;
}

function run(binary, args, label) {
  const result = spawnSync(binary, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw new Error(`${label} 无法启动：${result.error.message}`);
  if (result.status !== 0) {
    const detail = `${result.stdout || ''}\n${result.stderr || ''}`.trim().slice(0, 2000);
    throw new Error(`${label} 失败（退出码 ${result.status ?? result.signal}）：${detail || '无错误输出'}`);
  }
  return result;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const source = assertPostgresURL(
    readDatabaseURL(['CLOUDBASE_DATABASE_URL', 'SOURCE_DATABASE_URL']), '源库',
  );
  const target = assertPostgresURL(
    readDatabaseURL(['SUPABASE_DATABASE_URL', 'TARGET_DATABASE_URL']), '目标库',
  );

  const dumpFile = options.dumpFile || path.join(
    os.tmpdir(), `pe-db-migration-${Date.now()}.sql`,
  );
  const dumpArgs = ['--format=plain', '--no-owner', '--no-privileges', `--file=${dumpFile}`];
  if (options.dataOnly) dumpArgs.push('--data-only');
  if (options.schemaOnly) dumpArgs.push('--schema-only');
  if (options.clean) dumpArgs.push('--clean', '--if-exists');
  options.tables.forEach(table => dumpArgs.push(`--table=${table}`));
  dumpArgs.push(source.value);

  const psqlArgs = ['--set=ON_ERROR_STOP=1', `--file=${dumpFile}`, target.value];

  console.log('📦 CloudBase PostgreSQL → Supabase 迁移');
  console.log(`   源库：${redact(source.value)}（${source.name}）`);
  console.log(`   目标：${redact(target.value)}（${target.name}）`);
  console.log(`   SQL 文件：${dumpFile}`);
  console.log(`   选项：${options.dataOnly ? '仅数据' : options.schemaOnly ? '仅结构' : '结构+数据'}${options.clean ? '，含 DROP 语句' : ''}${options.tables.length ? `，限定表 ${options.tables.join(',')}` : ''}`);

  if (options.dryRun) {
    console.log('\n[dry-run] pg_dump ' + dumpArgs.map(arg => (arg === source.value ? '<源库连接串>' : arg)).join(' '));
    console.log('[dry-run] psql ' + psqlArgs.map(arg => (arg === target.value ? '<目标库连接串>' : arg)).join(' '));
    console.log('\n✅ dry-run 完成，未执行任何数据库操作。');
    return;
  }

  const pgDump = resolveBinary('pg_dump', options.pgbin);
  const psql = resolveBinary('psql', options.pgbin);

  console.log('\n① 使用 pg_dump 导出源库…');
  run(pgDump, dumpArgs, 'pg_dump 导出');
  const size = fs.statSync(dumpFile).size;
  if (!size) throw new Error('导出文件为空，请检查源库连接与表名');
  console.log(`   ✅ 已导出 ${(size / 1024 / 1024).toFixed(2)} MB`);

  console.log('② 使用 psql 导入目标库…');
  run(psql, psqlArgs, 'psql 导入');
  console.log('   ✅ 导入完成');

  if (options.cleanup) {
    fs.unlinkSync(dumpFile);
    console.log('   🧹 已删除临时 SQL 文件');
  } else {
    console.log(`\nℹ️ SQL 文件保留在 ${dumpFile}，确认无误后可手动删除。`);
  }
  console.log('\n✅ 迁移完成。请在 Supabase 表编辑器中抽查 app_settings / offline_resources 等表。');
}

try {
  main();
} catch (error) {
  console.error(`\n❌ 迁移失败：${error?.message || error}`);
  process.exitCode = 1;
}
