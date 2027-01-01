import { requireUser } from '../_lib/auth-guard.js';
import { enforceRateLimit, LIMITS } from '../ratelimit.js';
import { json, jsonError } from '../_lib/response.js';

const MAX_CONTENT = 500;

export async function onRequestPost({ request, env }) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) return jsonError('仅允许同源提交', 403);
  if (!env.mlttcd || !env.JWT_SECRET) return jsonError('车辆反馈服务暂不可用', 503);
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null);
  if (!body || typeof body.id !== 'string' || !/^\d{12}$/.test(body.id)
      || typeof body.content !== 'string' || !body.content.trim() || body.content.trim().length > MAX_CONTENT) {
    return jsonError('请提供有效车辆 ID 和 1–500 字反馈内容', 400);
  }
  const limited = await enforceRateLimit(request, env, { ...LIMITS.report, suffix: 'user:' + auth.payload.userId });
  if (limited) return limited;
  const exists = await env.mlttcd.prepare('SELECT ID FROM VEHICLE WHERE ID = ? AND PASS = 1').bind(body.id).first();
  if (!exists) return jsonError('车辆不存在或尚未审核通过', 404);
  try {
    await env.mlttcd.prepare('INSERT INTO VEHICLE_REPORT (VEHICLE_ID, USER_ID, CONTENT, STATUS, WRITETIME) VALUES (?, ?, ?, \'open\', ?)')
      .bind(body.id, Number(auth.payload.userId), body.content.trim(), new Date().toISOString()).run();
    return json({ success: true, message: '反馈已提交，感谢您的帮助' }, 201);
  } catch (error) {
    console.error('vehicle report insert failed', error?.name);
    return jsonError('车辆反馈暂不可用，请稍后重试', 503);
  }
}
