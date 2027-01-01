// GET 查询已发布车辆；POST 提交车辆资料。
import { requireUser } from '../_lib/auth-guard.js';
import { json, jsonError } from '../_lib/response.js';
import { enforceRateLimit, LIMITS } from '../ratelimit.js';
// Pages 的 esbuild 会打包 JSON，兼容不支持 import attributes 的版本。
import options from '../../lib/data/vehicle-options.json';
import {
    VEHICLE_FIELDS, MAX_IMPORT_ROWS, MAX_SEARCH_LENGTH, duplicateKeys,
    halfWidth, isVehicleId, isVin, validateVehicle,
} from '../../lib/vehicle-record.mjs';

const PAGE_SIZE = 20;
const MAX_BODY = 256 * 1024;
const PUBLIC_FIELDS = ['city', 'selfNo', 'company', 'branch', 'model', 'operationStatus', 'fuelType', 'vehicleType'];
const PUBLIC_PLATE = "CASE WHEN PLATEREGION = 'hk' OR PLATESUFFIX IS NOT NULL THEN PLATE END AS plate";
const summaryColumns = ['ID AS id', ...PUBLIC_FIELDS.map((field) => field.toUpperCase() + ' AS ' + field), PUBLIC_PLATE].join(', ');
const detailColumns = ['ID AS id', ...VEHICLE_FIELDS.map((field) => field.toUpperCase() + ' AS ' + field), PUBLIC_PLATE].join(', ');

async function getActor(request, env) {
    if (!env.JWT_SECRET) return { response: jsonError('用户服务暂不可用', 503) };
    const auth = await requireUser(request, env);
    if (!auth.ok) return auth;
    const id = Number(auth.payload?.userId);
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(auth.payload.exp)) {
        return { response: jsonError('登录已过期，请重新登录', 401) };
    }
    const user = await env.mlttcd.prepare('SELECT id FROM USER WHERE id = ?').bind(id).first();
    if (!user) return { response: jsonError('请重新登录', 401) };
    return { id };
}

async function readJson(request) {
    if (!request.body || Number(request.headers.get('Content-Length')) > MAX_BODY) {
        return { response: jsonError('提交内容为空或超过大小限制', request.body ? 413 : 400) };
    }
    // 即使没有 Content-Length，也在累计超过上限时停读。
    const reader = request.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let length = 0;
    let text = '';
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_BODY) {
                await reader.cancel().catch(() => {});
                return { response: jsonError('提交内容超过大小限制', 413) };
            }
            text += decoder.decode(value, { stream: true });
        }
        const body = JSON.parse(text + decoder.decode());
        if (body && typeof body === 'object' && !Array.isArray(body)) return { body };
    } catch {
        // 非法 JSON / UTF-8 或中断的请求。
    } finally {
        reader.releaseLock();
    }
    return { response: jsonError('无效的请求数据', 400) };
}

function pattern(text) {
    return text.replace(/[!%_]/g, '!$&') + '%';
}

function pageResponse(rows) {
    const items = rows.slice(0, PAGE_SIZE);
    return json({ items, next: rows.length > PAGE_SIZE ? items.at(-1).id : null });
}

async function search(request, env) {
    const params = new URL(request.url).searchParams;
    const id = halfWidth(params.get('id') ?? '').trim();
    const detail = params.get('detail') === '1';
    if (detail && !id) return jsonError('查询车辆详情需要车辆 ID', 400);
    if (id) {
        if (!isVehicleId(id)) return jsonError('车辆 ID 应为 12 位数字', 400);
        // ID 精确查找优先，不受公司、关键词和分页游标影响。
        const row = await env.mlttcd.prepare(
            'SELECT ' + (detail ? detailColumns : summaryColumns) + ' FROM VEHICLE WHERE PASS = 1 AND ID = ?',
        ).bind(id).first();
        return json({ items: row ? [row] : [], next: null });
    }

    const after = params.get('after') ?? '';
    if (after && !isVehicleId(after)) return jsonError('分页游标格式不正确', 400);
    const city = halfWidth(params.get('city') ?? '').trim();
    const vehicle = halfWidth(params.get('vehicle') ?? '').trim();
    const vin = halfWidth(params.get('vin') ?? '').trim().toUpperCase();
    if ([city, vehicle, vin].some((term) => term.length > MAX_SEARCH_LENGTH || /[\x00-\x1f\x7f]/.test(term))) {
        return jsonError('查询条件包含非法字符或超过长度限制', 400);
    }
    if (!city && !vehicle && !vin) return jsonError('请输入城市、车牌/自编号或 VIN', 400);
    if (vin && !isVin(vin)) return jsonError('VIN 应为完整 17 位字母或数字（不含 I/O/Q）', 400);

    const where = ['PASS = 1'];
    const args = [];
    if (city) {
        // 城市值来自车辆录入时选定的城市，不拼接用户输入到 SQL。
        where.push("CITY LIKE ? ESCAPE '!' ");
        args.push('%' + pattern(city) + '%');
    }
    if (vehicle) {
        if ([...vehicle].length < 2) return jsonError('车牌/自编号至少需要 2 个字符', 400);
        const match = pattern(vehicle);
        where.push("(SELFNO LIKE ? ESCAPE '!' OR ((PLATEREGION = 'hk' OR PLATESUFFIX IS NOT NULL) AND PLATE LIKE ? ESCAPE '!'))");
        args.push(match, match);
    }
    if (vin) {
        where.push('VIN = ?');
        args.push(vin);
    }
    if (after) {
        where.push('ID > ?');
        args.push(after);
    }
    const { results } = await env.mlttcd.prepare(
        'SELECT ' + summaryColumns + ' FROM VEHICLE WHERE ' + where.join(' AND ') + ' ORDER BY ID LIMIT ?',
    ).bind(...args, PAGE_SIZE + 1).all();
    return pageResponse(results);
}

function newId() {
    const digits = [];
    while (digits.length < 12) {
        for (const byte of crypto.getRandomValues(new Uint8Array(12))) {
            if (byte < 250) digits.push(byte % 10);
        }
    }
    return digits.slice(0, 12).join('');
}

async function fingerprint(record) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(duplicateKeys(record)[0]));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const INSERT_COLUMNS = ['ID', ...VEHICLE_FIELDS.map((field) => field.toUpperCase()), 'FINGERPRINT', 'WRITER', 'WRITETIME'];
const INSERT = 'INSERT INTO VEHICLE (' + INSERT_COLUMNS.join(', ') + ') VALUES ('
    + INSERT_COLUMNS.map(() => '?').join(', ') + ')';

async function submit(request, env, actor, body) {
    const items = body.items;
    if (!Array.isArray(items) || items.length < 1 || items.length > MAX_IMPORT_ROWS) {
        return jsonError('每次提交 1–' + MAX_IMPORT_ROWS + ' 条车辆记录', 400);
    }
    const records = [];
    const seen = new Set();
    for (const [index, item] of items.entries()) {
        const { record, errors } = validateVehicle(item, options.powertrain);
        if (errors.length) return jsonError(errors[0].message, 400, { index, field: errors[0].field });
        const keys = duplicateKeys(record);
        if (keys.some((key) => seen.has(key))) return jsonError('本批次有重复记录或 VIN', 409, { index });
        keys.forEach((key) => seen.add(key));
        records.push(record);
    }
    const rule = items.length === 1 ? LIMITS.vehicleWrite : LIMITS.vehicleImport;
    const limited = await enforceRateLimit(request, env, { ...rule, suffix: 'user:' + actor.id });
    if (limited) return limited;

    const hashes = await Promise.all(records.map(fingerprint));
    const now = new Date().toISOString();
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const ids = records.map(newId);
        try {
            await env.mlttcd.batch(records.map((record, index) => env.mlttcd.prepare(INSERT).bind(
                ids[index], ...VEHICLE_FIELDS.map((field) => record[field]), hashes[index], actor.id, now,
            )));
            return json({ success: true, ids, status: 'pending' }, 201);
        } catch (error) {
            const message = String(error?.message);
            if (/UNIQUE constraint failed: VEHICLE\.ID\b/i.test(message)) continue;
            if (/UNIQUE constraint failed: VEHICLE\.(VIN|FINGERPRINT)\b/i.test(message)) {
                return jsonError('有车辆记录或 VIN 已存在，本次提交未写入', 409);
            }
            throw error;
        }
    }
    return jsonError('暂时无法生成车辆 ID，请重试', 503);
}

async function updateOwnVehicle(request, env, actor, body) {
    const id = typeof body.id === 'string' ? body.id : '';
    if (!isVehicleId(id)) return jsonError('车辆 ID 应为 12 位数字', 400);
    const { record, errors } = validateVehicle(body.item, options.powertrain);
    if (errors.length) return jsonError(errors[0].message, 400, { field: errors[0].field });
    const limited = await enforceRateLimit(request, env, { ...LIMITS.vehicleWrite, suffix: 'user:' + actor.id });
    if (limited) return limited;
    const hash = await fingerprint(record);
    const now = new Date().toISOString();
    const columns = VEHICLE_FIELDS.map((field) => field.toUpperCase());
    const sets = [...columns.map((column) => `${column} = ?`), 'FINGERPRINT = ?', 'PASS = 0', 'PASSER = NULL', 'WRITETIME = ?', 'PASSTIME = NULL'];
    try {
        const statements = [
            env.mlttcd.prepare('UPDATE VEHICLE SET PASS = -1, PASSER = ?, PASSTIME = ? WHERE ID = ? AND WRITER = ? AND PASS <> 1').bind(actor.id, now, id, actor.id),
            env.mlttcd.prepare(`UPDATE VEHICLE SET ${sets.join(', ')} WHERE ID = ? AND WRITER = ? AND PASS = -1`)
                .bind(...VEHICLE_FIELDS.map((field) => record[field]), hash, now, id, actor.id),
            env.mlttcd.prepare(
                `UPDATE VEHICLE_REPORT SET WORKFLOW_STATUS = 'author-resubmitted'
                 WHERE VEHICLE_ID = ? AND STATUS = 'open' AND WORKFLOW_STATUS = 'author-action'
                   AND EXISTS (SELECT 1 FROM VEHICLE v WHERE v.ID = VEHICLE_REPORT.VEHICLE_ID
                               AND v.WRITER = ? AND v.PASS = 0 AND v.WRITETIME = ?)`
            ).bind(id, actor.id, now),
        ];
        const results = await env.mlttcd.batch(statements);
        const result = results[1];
        if (!results[0]?.meta || results[0].meta.changes === 0 || !result?.meta || result.meta.changes === 0) {
            const existing = await env.mlttcd.prepare('SELECT ID FROM VEHICLE WHERE ID = ? AND WRITER = ?').bind(id, actor.id).first();
            if (!existing) {
                const any = await env.mlttcd.prepare('SELECT ID FROM VEHICLE WHERE ID = ?').bind(id).first();
                return any ? jsonError('无权修改此车辆', 403) : jsonError('车辆记录不存在', 404);
            }
            return jsonError('车辆记录暂时无法修改，请刷新后重试', 409);
        }
        return json({ success: true, id, status: 'pending' });
    } catch (error) {
        if (/UNIQUE constraint failed: VEHICLE\.(VIN|FINGERPRINT)/i.test(String(error?.message))) {
            return jsonError('有车辆记录或 VIN 已存在', 409);
        }
        throw error;
    }
}

async function deleteOwnVehicle(request, env, actor, body) {
    const id = typeof body.id === 'string' ? body.id : '';
    if (!isVehicleId(id)) return jsonError('车辆 ID 应为 12 位数字', 400);
    const limited = await enforceRateLimit(request, env, { ...LIMITS.remove, suffix: 'user:' + actor.id });
    if (limited) return limited;
    const owned = await env.mlttcd.prepare('SELECT ID FROM VEHICLE WHERE ID = ? AND WRITER = ?').bind(id, actor.id).first();
    if (!owned) {
        const existing = await env.mlttcd.prepare('SELECT ID FROM VEHICLE WHERE ID = ?').bind(id).first();
        return existing ? jsonError('无权删除此车辆', 403) : jsonError('车辆记录不存在', 404);
    }
    try {
        await env.mlttcd.prepare('DELETE FROM VEHICLE_REPORT WHERE VEHICLE_ID = ?').bind(id).run();
    } catch {
        // VEHICLE_REPORT 是可选迁移；主车辆删除不依赖反馈表已部署。
    }
    const result = await env.mlttcd.prepare('DELETE FROM VEHICLE WHERE ID = ? AND WRITER = ?').bind(id, actor.id).run();
    if (!result.meta || result.meta.changes === 0) return jsonError('车辆记录已变化，请刷新后重试', 409);
    return json({ success: true, id });
}

async function route(request, env) {
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(request.method)) {
        const response = jsonError('不支持此请求方法', 405);
        response.headers.set('Allow', 'GET, POST, PUT, DELETE');
        return response;
    }
    if (request.method === 'GET' && new URL(request.url).searchParams.get('scope') === 'pending') {
        return jsonError('待审核列表已迁移至管理站', 410);
    }
    if (request.method === 'GET' && new URL(request.url).searchParams.get('scope') === 'mine') {
        if (!env.mlttcd) return jsonError('车辆数据库暂不可用', 503);
        const actor = await getActor(request, env);
        if (actor.response) return actor.response;
        const params = new URL(request.url).searchParams;
        const after = params.get('after') ?? '';
        const requestedId = params.get('id') ?? '';
        if (after && !isVehicleId(after)) return jsonError('分页游标格式不正确', 400);
        if (requestedId && !isVehicleId(requestedId)) return jsonError('车辆 ID 格式不正确', 400);
        const vehicleSelect = 'SELECT ID AS id, ' + VEHICLE_FIELDS.map((field) => field.toUpperCase() + ' AS ' + field).join(', ') + ', ' + PUBLIC_PLATE + ', PASS AS pass, WRITETIME AS writeTime, PASSTIME AS passTime FROM VEHICLE WHERE WRITER = ?';
        const { results } = requestedId
            ? await env.mlttcd.prepare(vehicleSelect + ' AND ID = ?').bind(actor.id, requestedId).all()
            : await env.mlttcd.prepare(vehicleSelect + ' AND ID > ? ORDER BY ID LIMIT ?').bind(actor.id, after, PAGE_SIZE + 1).all();
        let reports = [];
        try {
            const result = await env.mlttcd.prepare(
                `SELECT r.ID AS id, r.VEHICLE_ID AS vehicleId, r.CONTENT AS content, r.STATUS AS status,
                 r.RESOLUTION AS resolution, r.WORKFLOW_STATUS AS workflowStatus,
                 r.WRITETIME AS writeTime, r.RESOLVEDTIME AS resolvedTime, r.RESOLVENOTE AS resolveNote
             FROM VEHICLE_REPORT r
             WHERE EXISTS (SELECT 1 FROM VEHICLE v WHERE v.ID = r.VEHICLE_ID AND v.WRITER = ?)
             ORDER BY r.WRITETIME DESC, r.ID DESC LIMIT 100`
            ).bind(actor.id).all();
            reports = result.results ?? [];
        } catch {
            // Feedback migration is optional until deployment executes 0002_vehicle_report.sql.
        }
        const page = pageResponse(results);
        const payload = await page.json();
        return json({ ...payload, reports });
    }
    if (['POST', 'PUT', 'DELETE'].includes(request.method)) {
        if (request.headers.get('Origin') !== new URL(request.url).origin) return jsonError('仅允许同源提交', 403);
        const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
        if (type !== 'application/json') return jsonError('仅接受 JSON 请求', 415);
    }
    if (!env.mlttcd) return jsonError('车辆数据库暂不可用', 503);
    if (request.method === 'GET') return search(request, env);
    const actor = await getActor(request, env);
    if (actor.response) return actor.response;
    const { body, response } = await readJson(request);
    if (response) return response;
    if (request.method === 'PUT') return updateOwnVehicle(request, env, actor, body);
    if (request.method === 'DELETE') return deleteOwnVehicle(request, env, actor, body);
    return submit(request, env, actor, body);
}

export async function onRequest({ request, env }) {
    let response;
    try {
        response = await route(request, env);
    } catch (error) {
        console.error('information-D1 request failed', error?.name, request.method);
        response = jsonError('车辆服务暂不可用，请稍后重试', 503);
    }
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
}
