// Run with Node 22.15+ to exercise the Pages handler against the SQLite migration.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const functions = new URL('../../functions/', import.meta.url).href;
registerHooks({
    load(url, context, next) {
        if (url === new URL('../../lib/data/vehicle-options.json', import.meta.url).href) {
            return { format: 'module', source: 'export default ' + readFileSync(new URL(url), 'utf8'), shortCircuit: true };
        }
        if (url.startsWith(functions) && url.endsWith('.js')) {
            return { format: 'module', source: readFileSync(new URL(url), 'utf8'), shortCircuit: true };
        }
        return next(url, context);
    },
});
const { onRequest } = await import('../../functions/api/information-D1.js');
const { signToken } = await import('../../functions/auth.js');
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE USER (id INTEGER PRIMARY KEY); INSERT INTO USER (id) VALUES (1);');
db.exec(readFileSync(new URL('../../migrations/information/0001_vehicle.sql', import.meta.url), 'utf8'));

const now = '2025-01-01T00:00:00Z';
const vehicleId = (n) => String(n).padStart(12, '0');
const insert = db.prepare(`INSERT INTO VEHICLE (ID, COMPANY, MODEL, FUELTYPE, VEHICLETYPE, PLATEREGION,
    PLATEPREFIX, PLATESUFFIX, VIN, REMARK, FINGERPRINT, WRITER, WRITETIME, PASS, PASSER, PASSTIME)
    VALUES (?, 'Transit', 'Bus', '柴油', '公交车', ?, ?, ?, ?, 'private', ?, 1, ?, ?, ?, ?)`);
for (let n = 1; n <= 24; n++) {
    const pass = n === 4 ? 0 : n === 5 ? -1 : 1;
    insert.run(vehicleId(n), n === 3 ? 'hk' : 'mainland', n === 3 ? 'AB2468' : '琼A', n === 2 ? '24680' : null,
        n === 2 ? '1M8GDM9AXKP042788' : null, `fixture-${n}`, now, pass, pass ? 1 : null, pass ? now : null);
}

const env = {
    JWT_SECRET: 'fixture-only',
    mlttckv: { async get() { return null; }, async put() {} },
    mlttcd: {
        prepare(sql) {
            return { bind(...args) {
                const stmt = db.prepare(sql);
                return {
                    async first() { return stmt.get(...args); },
                    async all() { return { results: stmt.all(...args) }; },
                    run() { return stmt.run(...args); },
                };
            } };
        },
        async batch(statements) {
            db.exec('BEGIN');
            try {
                for (const statement of statements) statement.run();
                db.exec('COMMIT');
            } catch (error) {
                db.exec('ROLLBACK');
                throw error;
            }
        },
    },
};
const origin = 'https://vehicle.test';
const token = await signToken({ userId: 1 }, env.JWT_SECRET);
const request = (query = '', init, bindings = env) => onRequest({
    request: new Request(`${origin}/api/information-D1${query}`, init), env: bindings,
});
const get = (params) => request('?' + new URLSearchParams(params));
const read = async (params) => {
    const response = await get(params);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    return response.json();
};

test('exact GET returns only approved records with the existing public keys and plate visibility', async () => {
    const publicKeys = ['id', 'selfNo', 'company', 'branch', 'model', 'operationStatus', 'fuelType', 'vehicleType', 'plate'];
    for (const [n, plate] of [[1, null], [2, '琼A24680'], [3, 'AB2468']]) {
        const { items, next } = await read({ id: vehicleId(n) });
        assert.equal(items.length, 1);
        assert.equal(next, null);
        assert.deepEqual(Object.keys(items[0]).sort(), publicKeys.slice().sort());
        assert.equal(items[0].plate, plate);
    }
    for (const n of [4, 5, 999]) assert.deepEqual(await read({ id: vehicleId(n) }), { items: [], next: null });
    assert.equal((await get({ id: '123' })).status, 400);
    assert.equal((await get({})).status, 400);
});

test('public prefix search, exact VIN match, and pagination are preserved', async () => {
    const firstPage = await read({ company: 'Tran' });
    assert.equal(firstPage.items.length, 20);
    assert.equal(firstPage.next, vehicleId(22));
    const secondPage = await read({ company: 'Tran', after: firstPage.next });
    assert.deepEqual(secondPage.items.map(({ id }) => id), [vehicleId(23), vehicleId(24)]);
    assert.equal(secondPage.next, null);
    assert.deepEqual((await read({ keyword: '琼A' })).items.map(({ id }) => id), [vehicleId(2)]);
    assert.equal((await read({ keyword: '1M8GDM9' })).items.length, 0);
    assert.deepEqual((await read({ keyword: '1M8GDM9AXKP042788' })).items.map(({ id }) => id), [vehicleId(2)]);
});

test('legacy review requests retire without touching authentication or the database', async () => {
    const pending = await request('?scope=pending&id=' + vehicleId(4), undefined, {});
    assert.equal(pending.status, 410);
    assert.equal((await pending.json()).items, undefined);
    const patch = await request('', { method: 'PATCH' }, {});
    assert.equal(patch.status, 405);
    assert.equal(patch.headers.get('Allow'), 'GET, POST');
});

test('POST still requires a signed-in user and writes normalized single and batch records as pending', async () => {
    const headers = { Origin: origin, 'Content-Type': 'application/json' };
    const post = (items, authenticate = true) => request('', {
        method: 'POST',
        headers: authenticate ? { ...headers, Cookie: 'auth_token=' + token } : headers,
        body: JSON.stringify({ items }),
    });
    const record = { company: ' New Transit ', model: 'Bus', fuelType: '柴油', vehicleType: '公交车', platePrefix: '琼ａ１２３４５' };
    assert.equal((await post([record], false)).status, 401);
    const invalid = await post([{ ...record, model: '' }]);
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).field, 'model');
    for (const items of [[record], [{ ...record, selfNo: 'B01' }, { ...record, selfNo: 'B02' }]]) {
        const response = await post(items);
        assert.equal(response.status, 201);
        const { success, status, ids } = await response.json();
        assert.equal(success, true);
        assert.equal(status, 'pending');
        assert.equal(ids.length, items.length);
        for (const id of ids) {
            assert.match(id, /^\d{12}$/);
            const row = db.prepare('SELECT COMPANY, PLATE, PASS, WRITER FROM VEHICLE WHERE ID = ?').get(id);
            assert.deepEqual({ ...row }, { COMPANY: 'New Transit', PLATE: '琼A12345', PASS: 0, WRITER: 1 });
            assert.equal((await read({ id })).items.length, 0);
        }
    }
});
