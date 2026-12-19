// functions/api/entry-verify.js
// POST /api/entry-verify：在独立入口页完成一次 Cloudflare Turnstile 服务端校验。
import { verifyTurnstile } from '../turnstile.js';
import { signToken } from '../auth.js';
import { json, jsonError } from '../_lib/response.js';
import {
  hasEntryVerification,
  ENTRY_VERIFICATION_COOKIE,
  ENTRY_VERIFICATION_PURPOSE,
  ENTRY_VERIFICATION_TTL_SECONDS
} from '../_lib/entry-verification.js';

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get('Origin');
  if (origin !== new URL(request.url).origin) return jsonError('仅允许同源进行安全检测', 403);
  if (!env?.TURNSTILE_SECRET || !env?.JWT_SECRET) {
    return jsonError('安全检测服务暂不可用，当前无法进行查询', 503);
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonError('无效的安全检测请求', 400);
  }
  const check = await verifyTurnstile(request, env, body.turnstileToken);
  if (!check.ok || check.skipped) return jsonError('安全检测未通过，请重新验证', 403);

  const token = await signToken({ purpose: ENTRY_VERIFICATION_PURPOSE }, env.JWT_SECRET, ENTRY_VERIFICATION_TTL_SECONDS);
  const response = json({ success: true, message: '安全检测通过' }, 200);
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  response.headers.append('Set-Cookie', ENTRY_VERIFICATION_COOKIE + '=' + token + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + ENTRY_VERIFICATION_TTL_SECONDS + secure);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

// GET /api/entry-verify：只返回当前请求是否持有有效的服务端签名凭证。
export async function onRequestGet({ request, env }) {
  if (!env?.TURNSTILE_SECRET || !env?.JWT_SECRET) {
    const response = jsonError('安全检测服务暂不可用，当前无法进行查询', 503, { code: 'ENTRY_VERIFICATION_UNAVAILABLE' });
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('Vary', 'Cookie');
    return response;
  }

  const verified = await hasEntryVerification(request, env);
  const response = json({ success: true, verified }, 200);
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Vary', 'Cookie');
  return response;
}
