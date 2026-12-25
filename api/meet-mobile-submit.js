import { handleMeetMobileSubmit } from '../lib/meet-mobile-api.js';

/**
 * Vercel Serverless Function：扫码报名提交（仅凭当前赛事有效 token 授权）
 * 与本地 server.js 共用 lib/meet-mobile-api.js 与 lib/meet-mobile-rules.js。
 */
export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  await handleMeetMobileSubmit(req, res, { maxBodyBytes: 2 * 1024 * 1024 });
}
