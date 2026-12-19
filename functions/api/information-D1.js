// GET 查询已发布车辆；POST 提交车辆资料。
import { requireUser } from '../_lib/auth-guard.js';
import { json, jsonError } from '../_lib/response.js';
import { requireEntryVerification } from '../_lib/entry-verification.js';
import { enforceRateLimit, LIMITS } from '../ratelimit.js';
// Pages 的 esbuild 会打包 JSON，兼容不支持 import attributes 的版本。
import options from '../../lib/data/vehicle-options.json';
import {
    VEHICLE_FIELDS, MAX_IMPORT_ROWS, MAX_SEARCH_LENGTH, duplicateKeys,
    halfWidth, isVehicleId, isVin, validateVehicle,
} from '../../lib/vehicle-record.mjs';

const PAGE_SIZE = 20;
const MAX_BODY = 256 * 1024;
const PUBLIC_FIELDS = ['selfNo', 'company', 'branch', 'model', 'operationStatus', 'fuelType', 'vehicleType'];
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
    const company = params.get('company')?.trim() ?? '';
    const keyword = halfWidth(params.get('keyword') ?? '').trim();
    if ([company, keyword].some((term) => term.length > MAX_SEARCH_LENGTH || /[\x00-\x1f\x7f]/.test(term))) {
        return jsonError('查询条件包含非法字符或超过长度限制', 400);
    }
    if (!company && !keyword) return jsonError('请选择公司或输入关键词', 400);
    if (keyword && [...keyword].length < 2) return jsonError('关键词至少需要 2 个字符', 400);

    const where = ['PASS = 1'];
    const args = [];
    if (company) {
        where.push("COMPANY LIKE ? ESCAPE '!'");
        args.push(pattern(company));
    }
    if (keyword) {
        const match = pattern(keyword);
        const contains = '%' + match;
        const matches = [
            "SELFNO LIKE ? ESCAPE '!'",
            "((PLATEREGION = 'hk' OR PLATESUFFIX IS NOT NULL) AND PLATE LIKE ? ESCAPE '!')",
            "MODEL LIKE ? ESCAPE '!'",
            "BRANCH LIKE ? ESCAPE '!'",
        ];
        args.push(match, match, contains, contains);
        // VIN 精确匹配，避免把不完整的 VIN 当作 VIN 搜索。
        if (isVin(keyword)) {
            matches.push('VIN = ?');
            args.push(keyword.toUpperCase());
        }
        where.push('(' + matches.join(' OR ') + ')');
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

async function route(request, env) {
    if (!['GET', 'POST'].includes(request.method)) {
        const response = jsonError('不支持此请求方法', 405);
        response.headers.set('Allow', 'GET, POST');
        return response;
    }
    if (request.method === 'GET' && new URL(request.url).searchParams.get('scope') === 'pending') {
        return jsonError('待审核列表已迁移至管理站', 410);
    }
    if (request.method === 'POST') {
        if (request.headers.get('Origin') !== new URL(request.url).origin) return jsonError('仅允许同源提交', 403);
        const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
        if (type !== 'application/json') return jsonError('仅接受 JSON 请求', 415);
    }
    if (!env.mlttcd) return jsonError('车辆数据库暂不可用', 503);
    if (request.method === 'GET') {
        const gate = await requireEntryVerification(request, env);
        if (!gate.ok) return gate.response;
        return search(request, env);
    }
    const actor = await getActor(request, env);
    if (actor.response) return actor.response;
    const { body, response } = await readJson(request);
    if (response) return response;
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
