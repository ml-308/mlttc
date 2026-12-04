import assert from 'node:assert/strict';
import { parseTableFile } from '../../lib/timetable-import.mjs';
import { findHeaderRowIndex, isVehicleSheet, validateRows } from '../../lib/vehicle-import.mjs';
import { buildXlsx } from '../import-test/make-fixtures.mjs';

const header = ['公司', '车型', '燃料类型', '车辆类型', '车牌号', '自编号', 'VIN', '出厂日期'];
const data = ['示例公交', '示例车型', '纯电动', '城市客车', '琼Ａ１２３４５', '001', 'lsvab2bm5ex123456', '24/2/29'];
const workbook = buildXlsx({ sheets: [
    { name: '说明', rows: [['填写说明']] },
    { name: '车辆', rows: [['车辆档案'], header, data] },
] });
const rows = await parseTableFile(new File([workbook], 'vehicles.xlsx'), { isUsableSheet: isVehicleSheet });
const headerIndex = findHeaderRowIndex(rows);
assert.equal(headerIndex, 1);
const { records, errors } = validateRows(rows, headerIndex);
assert.deepEqual(errors, []);
assert.equal(records[0].selfNo, '001');
assert.equal(records[0].platePrefix, '琼A');
assert.equal(records[0].plateSuffix, '12345');
assert.equal(records[0].vin, 'LSVAB2BM5EX123456');
assert.equal(records[0].factoryDate, '2024-02-29');

const duplicate = validateRows([header, data, data], 0);
assert.equal(duplicate.errors[0].row, 3);
assert.match(duplicate.errors[0].message, /重复/);
const invalidDate = validateRows([header, [...data.slice(0, -1), '2024-02-30']], 0);
assert.equal(invalidDate.errors[0].field, 'factoryDate');
const large = validateRows([header, ...Array.from({ length: 21 }, (_, i) => [...data.slice(0, 5), '车' + i])], 0);
assert.equal(large.records.length, 20);
assert.equal(large.errors[0].field, 'limit');
console.log('Vehicle import passed: XLSX sheet selection, normalization, duplicate detection and batch limit.');
