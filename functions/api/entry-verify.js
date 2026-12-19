// functions/api/entry-verify.js
// POST /api/entry-verify：在入口页完成一次 Cloudflare Turnstile 服务端校验。
import { verifyTurnstile } from '../turnstile';
import { json, jsonError } from '../_lib/response';

export async function onRequestPost({ request, env }) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return jsonError('无效的安全检测请求', 400);
  }

  const check = await verifyTurnstile(request, env, body.turnstileToken);
  if (!check.ok) {
    return jsonError('安全检测未通过，请重新验证', 400);
  }

  const response = json({ success: true, message: '安全检测通过' }, 200);
  // 记录短时服务端确认，后续需要保护入口时可以直接复用；不把 token 暴露给页面。
  const secure = request.url.startsWith('https://') ? '; Secure' : '';
  response.headers.append(
    'Set-Cookie',
    'mlttc_entry_verified=1; HttpOnly; SameSite=Lax; Path=/; Max-Age=600' + secure
  );
  return response;
}
