// functions/api/KV.js
// 接口地址：GET /api/KV?key=<邮箱>
//
// 用途：注册前校验“该邮箱是否被允许注册”（白名单存在 KV 中）。
// 调用方：src/pages/register.js
// 存储：Cloudflare KV 命名空间 env.mlttckv（key 为邮箱，value 不限）
//
// 出参统一带 way 字段，便于前端区分状态：
//   200 {success:true, message:'邮箱正确且可以注册', way:1}
//   404 {message:'邮箱正确但没有注册权限', way:2}
//   400 {message:'缺少 key 参数', way:0}
//   500 {message:'服务器错误', way:0}
//
// 注意：本文件只做「响应构造」的整理（改用 ../_lib/response 的 json()），
//      KV 读取次数与返回体逐字未变（KV 按调用计费/计次，不可合并）。

import { enforceRateLimit, LIMITS } from '../ratelimit';
import { json } from '../_lib/response';
import { requireEntryVerification } from '../_lib/entry-verification.js';

export async function onRequestGet({ request, env }) {
  const gate = await requireEntryVerification(request, env);
  if (!gate.ok) return gate.response;
  try {
    // 频率限制：防止被批量枚举白名单邮箱
    const limited = await enforceRateLimit(request, env, LIMITS.emailCheck);
    if (limited) return limited;

    const url = new URL(request.url);
    const key = url.searchParams.get('key');
    if (!key) {
      return json({ message: '缺少 key 参数', way: 0 }, 400);
    }

    // KV 读取仍然只有这一次（命中与未命中走同一次 get，无法也不该合并）
    const value = await env.mlttckv.get(key);
    if (value === null) {
      return json({ message: '邮箱正确但没有注册权限', way: 2 }, 404);
    }
    return json({ success: true, message: '邮箱正确且可以注册', way: 1 }, 200);
  } catch (err) {
    return json({ message: '服务器错误', way: 0 }, 500);
  }
}
