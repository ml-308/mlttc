import { requireUser } from '../_lib/auth-guard.js';
import { json, jsonError } from '../_lib/response.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

function cursorFrom(raw) {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value.time !== 'string' || value.time.length < 10 || value.time.length > 40
        || !Number.isFinite(Date.parse(value.time))
        || !Number.isSafeInteger(value.id) || value.id <= 0) return false;
    return value;
  } catch {
    return false;
  }
}

export async function onRequestGet({ request, env }) {
  if (!env.mlttcd || !env.JWT_SECRET) return jsonError('反馈结果服务暂不可用', 503);
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;

  const email = String(auth.payload.email || '').trim();
  const userId = Number(auth.payload.userId);
  if (!email || !Number.isSafeInteger(userId) || userId <= 0) return jsonError('无法确认当前账户', 401);

  const url = new URL(request.url);
  const requestedLimit = Number(url.searchParams.get('limit') || DEFAULT_LIMIT);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1) return jsonError('分页数量无效', 400);
  const limit = Math.min(requestedLimit, MAX_LIMIT);
  const skipTimetable = url.searchParams.get('skipTimetable') === '1';
  const skipVehicle = url.searchParams.get('skipVehicle') === '1';
  const timetableCursor = cursorFrom(url.searchParams.get('afterTimetable'));
  const vehicleCursor = cursorFrom(url.searchParams.get('afterVehicle'));
  if (timetableCursor === false || vehicleCursor === false
      || (skipTimetable && timetableCursor) || (skipVehicle && vehicleCursor)) return jsonError('分页游标无效', 400);

  const timetableCondition = skipTimetable ? 'AND 1 = 0' : timetableCursor
    ? `AND (coalesce(r.RESOLVEDTIME, r.WRITETIME) < ?2 OR (coalesce(r.RESOLVEDTIME, r.WRITETIME) = ?2 AND r.ID < ?3))`
    : ''; 
  const timetableBind = timetableCursor
    ? [email, timetableCursor.time, timetableCursor.id, limit + 1]
    : [email, limit + 1];
  const timetableLimitParam = timetableCursor ? '?4' : '?2';

  const vehicleCondition = skipVehicle ? 'AND 1 = 0' : vehicleCursor
    ? `AND (coalesce(r.RESOLVEDTIME, r.WRITETIME) < ?2 OR (coalesce(r.RESOLVEDTIME, r.WRITETIME) = ?2 AND r.ID < ?3))`
    : ''; 
  const vehicleBind = vehicleCursor
    ? [userId, vehicleCursor.time, vehicleCursor.id, limit + 1]
    : [userId, limit + 1];
  const vehicleLimitParam = vehicleCursor ? '?4' : '?2';

  const warnings = [];
  let timetableReports = [];
  let vehicleReports = [];
  let nextTimetable = null;
  let nextVehicle = null;
  let hasMoreTimetable = false;
  let hasMoreVehicle = false;
  try {
    const { results = [] } = await env.mlttcd.prepare(
      `SELECT r.ID AS id, r.TID AS timetableId, r.CONTENT AS content, r.WRITETIME AS writeTime,
              r.STATUS AS status, r.RESOLUTION AS resolution, r.RESOLVENOTE AS resolveNote,
              r.RESOLVEDTIME AS resolvedTime, coalesce(r.RESOLVEDTIME, r.WRITETIME) AS sortTime,
              t.CITY AS city, t.WAY AS way
       FROM TIMETABLE_REPORT r
       LEFT JOIN TIMETABLE t ON t.ID = r.TID
       WHERE lower(r.EMAIL) = lower(?1) ${timetableCondition}
       ORDER BY coalesce(r.RESOLVEDTIME, r.WRITETIME) DESC, r.ID DESC LIMIT ${timetableLimitParam}`
    ).bind(...timetableBind).all();
    timetableReports = results.slice(0, limit);
    hasMoreTimetable = !skipTimetable && results.length > limit;
    nextTimetable = hasMoreTimetable ? JSON.stringify({ time: timetableReports.at(-1).sortTime, id: Number(timetableReports.at(-1).id) }) : null;
  } catch (error) {
    warnings.push('时刻表反馈结果暂不可读取');
    console.warn('读取本人时刻表反馈结果失败', error?.name);
  }

  try {
    const { results = [] } = await env.mlttcd.prepare(
      `SELECT r.ID AS id, r.VEHICLE_ID AS vehicleId, r.CONTENT AS content, r.WRITETIME AS writeTime,
              r.STATUS AS status, r.RESOLUTION AS resolution, r.WORKFLOW_STATUS AS workflowStatus,
              r.RESOLVENOTE AS resolveNote, r.RESOLVEDTIME AS resolvedTime,
              coalesce(r.RESOLVEDTIME, r.WRITETIME) AS sortTime,
              v.CITY AS city, v.COMPANY AS company, v.MODEL AS model
       FROM VEHICLE_REPORT r
       LEFT JOIN VEHICLE v ON v.ID = r.VEHICLE_ID
       WHERE r.USER_ID = ?1 ${vehicleCondition}
       ORDER BY coalesce(r.RESOLVEDTIME, r.WRITETIME) DESC, r.ID DESC LIMIT ${vehicleLimitParam}`
    ).bind(...vehicleBind).all();
    vehicleReports = results.slice(0, limit);
    hasMoreVehicle = !skipVehicle && results.length > limit;
    nextVehicle = hasMoreVehicle ? JSON.stringify({ time: vehicleReports.at(-1).sortTime, id: Number(vehicleReports.at(-1).id) }) : null;
  } catch (error) {
    warnings.push('车辆反馈结果暂不可读取');
    console.warn('读取本人车辆反馈结果失败', error?.name);
  }

  return json({
    success: true,
    timetableReports,
    vehicleReports,
    next: { timetable: nextTimetable, vehicle: nextVehicle },
    hasMore: { timetable: hasMoreTimetable, vehicle: hasMoreVehicle },
    warnings,
  });
}
