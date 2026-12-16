/**
 * Vercel Serverless Function：数据库配置状态（Supabase 优先，CloudBase 兼容）
 *
 * 只返回「是否已配置」的布尔值，不下发任何密钥——
 * SUPABASE_URL / SUPABASE_ANON_KEY（或 CloudBase 变量）只在服务端 process.env 中使用，浏览器拿不到。
 */
import supabase from '../lib/supabase.js';

export default function handler(req, res) {
  const configured = Boolean(supabase.isSupabaseConfigured());
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    configured,                    // 统一字段名：前端只读这个布尔值
    supabaseConfigured: configured, // 旧字段，保留兼容
    dbType: configured ? supabase.getDBType() : 'local', // supabase / cloudbase / local
    keySource: configured ? supabase.getConfigSource() : '', // 仅 'anon_key' / 'service_key' 标记，不含密钥
  });
}
