import test from 'node:test';
import assert from 'node:assert/strict';
import { mapHeader, validateRows } from '../lib/vehicle-import.mjs';
import { normalizeStorageDevices, vehicleFieldLimit, validateVehicle } from '../lib/vehicle-record.mjs';

test('vehicle import maps fields by header names regardless of column order', () => {
  const header = ['VIN', '城市', '车型', '车牌号', '公司', '车辆类型', '燃料类型'];
  const { indices, missing } = mapHeader(header);
  assert.deepEqual(missing, []);
  assert.equal(indices.vin, 0);
  assert.equal(indices.city, 1);
  assert.equal(indices.model, 2);
  assert.equal(indices.platePrefix, 3);
  assert.equal(indices.company, 4);
  const parsed = validateRows([header, ['LSVAB2BM5EX123456', '上海市', 'K9', '沪A12345', '甲公司', '城市客车', '纯电动']], 0);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.records[0].city, '上海市');
  assert.equal(parsed.records[0].model, 'K9');
  assert.equal(parsed.records[0].company, '甲公司');
  assert.equal(parsed.records[0].platePrefix, '沪A');
  assert.equal(parsed.records[0].plateSuffix, '12345');
});

test('storage devices normalize plus-separated selections and cap at five', () => {
  assert.deepEqual(normalizeStorageDevices(' CATL + 磷酸铁锂 + CATL '), {
    values: ['CATL', '磷酸铁锂'], value: 'CATL+磷酸铁锂',
  });
  const base = { city: '上海市', company: '甲公司', model: '车型', fuelType: '纯电动', vehicleType: '城市客车', platePrefix: '沪A' };
  assert.equal(validateVehicle({ ...base, battery: 'A+B+C+D+E' }).errors.length, 0);
  assert.ok(validateVehicle({ ...base, battery: 'A+B+C+D+E+F' }).errors.some((e) => e.field === 'battery'));
  assert.equal(vehicleFieldLimit('battery'), 254);
});

test('picker-backed fields accept custom values up to 50 characters', () => {
  assert.equal(vehicleFieldLimit('fuelType'), 50);
  assert.equal(vehicleFieldLimit('engine'), 50);
  assert.equal(vehicleFieldLimit('remark'), 500);
  const base = { city: '上海市', company: '甲公司', model: '车型', fuelType: '自定义燃料', vehicleType: '特殊车辆', platePrefix: '沪A', operationStatus: '特别运营状态' };
  assert.equal(validateVehicle(base).errors.length, 0);
  assert.ok(validateVehicle({ ...base, fuelType: 'x'.repeat(51) }).errors.some(e => e.field === 'fuelType'));
});
