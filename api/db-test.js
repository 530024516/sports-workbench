import dbTest from '../lib/db-test.js';

/**
 * Vercel Serverless Function：管理员专属的数据库连接测试。
 * 密钥只来自本次请求体，服务端不缓存、不记日志。
 */
export default async function handler(req, res) {
  await dbTest.handleDbTestRequest(req, res);
}
