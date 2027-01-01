import { requireUser } from '../_lib/auth-guard.js';
import { json, jsonError } from '../_lib/response.js';

export async function onRequestGet({ request, env }) {
  if (!env.mlttcd || !env.JWT_SECRET) return jsonError('提醒服务暂不可用', 503);
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;

  let email = String(auth.payload.email || '').trim().toLowerCase();
  if (!email) {
    const user = await env.mlttcd.prepare('SELECT EMAIL FROM USER WHERE id = ?').bind(auth.payload.userId).first();
    email = String(user?.EMAIL || '').trim().toLowerCase();
  }
  if (!email) return jsonError('无法确认当前账户', 401);

  const userId = Number(auth.payload.userId);
  if (!Number.isSafeInteger(userId) || userId <= 0) return jsonError('无法确认当前账户', 401);

  const reminders = [];
  const warnings = [];
  try {
    const { results = [] } = await env.mlttcd.prepare(
      `SELECT r.ID AS id, r.TID AS timetableId, r.CONTENT AS content, r.WRITETIME AS writeTime,
              r.RESOLVENOTE AS resolveNote, r.RESOLUTION AS resolution, r.RESOLVEDTIME AS resolvedTime,
              t.CITY AS city, t.WAY AS way, t.START AS start, t."END" AS end
       FROM TIMETABLE_REPORT r
       INNER JOIN TIMETABLE t ON t.ID = r.TID
       WHERE lower(t.WRITER) = ? AND r.STATUS = 'open'
         AND r.RESOLUTION IN ('returned', 'author-resubmitted')
       ORDER BY r.WRITETIME DESC, r.ID DESC LIMIT 100`
    ).bind(email).all();
    for (const row of results) reminders.push({ type: 'timetable', ...row });
  } catch (error) {
    warnings.push('时刻表反馈暂不可读取');
    console.warn('读取本人时刻表反馈提醒失败', error?.name);
  }

  try {
    const { results = [] } = await env.mlttcd.prepare(
      `SELECT r.ID AS id, r.VEHICLE_ID AS vehicleId, r.CONTENT AS content, r.WRITETIME AS writeTime,
              r.STATUS AS status, r.RESOLUTION AS resolution, r.WORKFLOW_STATUS AS workflowStatus,
              r.RESOLVEDTIME AS resolvedTime, r.RESOLVENOTE AS resolveNote,
              v.CITY AS city, v.COMPANY AS company, v.MODEL AS model
       FROM VEHICLE_REPORT r
       INNER JOIN VEHICLE v ON v.ID = r.VEHICLE_ID
       WHERE v.WRITER = ? AND r.STATUS = 'open'
         AND r.WORKFLOW_STATUS IN ('author-action', 'author-resubmitted')
       ORDER BY r.WRITETIME DESC, r.ID DESC LIMIT 100`
    ).bind(userId).all();
    for (const row of results) reminders.push({ type: 'vehicle', ...row });
  } catch (error) {
    warnings.push('车辆反馈暂不可读取');
    console.warn('读取本人车辆反馈提醒失败', error?.name);
  }

  reminders.sort((a, b) => String(b.writeTime || '').localeCompare(String(a.writeTime || '')) || Number(b.id) - Number(a.id));
  return json({ success: true, reminders, warnings });
}
