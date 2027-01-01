// information 单条录入、CSV/XLSX 与 Pages Functions 共用的字段约定。
export const FIELD_LABELS = Object.freeze({
    city: '城市', selfNo: '自编号', company: '公司', branch: '分公司/车队', model: '车型',
    operationStatus: '运营状态', fuelType: '燃料类型', vin: 'VIN码', factoryNo: '出厂编号',
    vehicleType: '车辆类型', plateRegion: '车牌地区', platePrefix: '车牌号前缀', plateSuffix: '车牌号后缀',
    engine: '发动机', motor: '电机', battery: '储能设备', transmission: '变速器', axle: '车桥',
    chassis: '底盘', tire: '轮胎', suspension: '悬挂', step: '踏步', airConditioner: '空调',
    door: '车门', factoryDate: '出厂日期', onlineDate: '上线日期', scrapDate: '报废日期', remark: '备注',
});
export const VEHICLE_FIELDS = Object.freeze(Object.keys(FIELD_LABELS));
export const REQUIRED_FIELDS = Object.freeze(['city', 'company', 'model', 'fuelType', 'vehicleType', 'platePrefix']);
export const DATE_FIELDS = Object.freeze(['factoryDate', 'onlineDate', 'scrapDate']);
export const MAX_IMPORT_ROWS = 20;
export const MAX_SEARCH_LENGTH = 100;
export const PLATE_PROVINCES = '京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼';
const UNKNOWN = new Set(['unkn', 'unknown', 'unk', '未知', '不清楚', '不知道', '待补充', '待确认', '—']);
const PLATE_REGIONS = new Map([
    ['mainland', 'mainland'], ['中国大陆', 'mainland'], ['大陆', 'mainland'], ['内地', 'mainland'],
    ['中国内地', 'mainland'], ['hk', 'hk'], ['中国香港', 'hk'], ['香港', 'hk'],
]);

export function halfWidth(text) {
    return text.replace(/[！-～]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
        .replace(/\u3000/g, ' ');
}

export function isUnknownValue(value) {
    return UNKNOWN.has(halfWidth(String(value ?? '')).trim().toLowerCase());
}

export function isVehicleId(value) {
    return typeof value === 'string' && /^\d{12}$/.test(value);
}

export function isVin(value) {
    return /^[A-HJ-NPR-Z0-9]{17}$/i.test(halfWidth(value));
}

export function isPlatePrefix(value) {
    const text = halfWidth(value);
    return text.length === 2 && PLATE_PROVINCES.includes(text[0]) && /^[a-z]$/i.test(text[1]);
}

export function isPlateSuffix(value) {
    return /^[a-z0-9]{5,6}$/i.test(halfWidth(value));
}

export function parseDateText(value) {
    const match = /^(\d{4}|\d{2})([-/])(\d{1,2})\2(\d{1,2})$/.exec(halfWidth(value).trim());
    if (!match) return null;
    const year = match[1].length === 2 ? Number(match[1]) + 2000 : Number(match[1]);
    const month = Number(match[3]);
    const day = Number(match[4]);
    if (year < 1000 || month < 1 || month > 12 || day < 1) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return date.toISOString().slice(0, 10);
}

const PICKER_FIELDS = new Set([
    'operationStatus', 'fuelType', 'vehicleType', 'platePrefix', 'engine', 'motor', 'battery',
    'transmission', 'axle', 'chassis', 'tire', 'suspension', 'step', 'airConditioner', 'door',
]);

export function normalizeStorageDevices(value) {
    const values = [...new Set(String(value ?? '').split('+').map((item) => item.trim()).filter(Boolean))];
    return { values, value: values.join('+') };
}

export function vehicleFieldLimit(field) {
    if (field === 'remark') return 500;
    if (field === 'battery') return 254;
    if (PICKER_FIELDS.has(field)) return 50;
    if (field === 'vin') return 17;
    if (field === 'selfNo' || field === 'factoryNo' || field.startsWith('plate')) return 32;
    return 100;
}

export function getPowertrainProfile(config, fuel) {
    const key = Object.hasOwn(config?.byFuel ?? {}, fuel) ? config.byFuel[fuel] : 'any';
    return Object.hasOwn(config?.profiles ?? {}, key) ? config.profiles[key] : null;
}

export function duplicateKeys(record) {
    const keys = [JSON.stringify(VEHICLE_FIELDS.map((field) => record[field]))];
    if (record.vin) keys.push('VIN:' + record.vin);
    return keys;
}

/** 候选字典允许自由输入，已知燃料才检查动力字段的适用性。 */
export function validateVehicle(input, powertrain) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return { record: null, errors: [{ field: '', message: '车辆记录应为对象' }] };
    }
    const errors = [];
    const record = {};
    const issue = (field, message) => errors.push({ field, message });
    for (const field of VEHICLE_FIELDS) {
        const raw = Object.hasOwn(input, field) ? input[field] : null;
        const limit = vehicleFieldLimit(field);
        if (raw != null && typeof raw !== 'string') {
            issue(field, FIELD_LABELS[field] + '应为文本');
            record[field] = null;
            continue;
        }
        const text = raw?.trim() ?? '';
        const controls = field === 'remark' ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
        if (controls.test(raw ?? '') || text.length > limit) {
            issue(field, FIELD_LABELS[field] + '应在 ' + limit + ' 字以内，并且不能包含控制字符');
        }
        record[field] = text && !isUnknownValue(text) ? text : null;
    }
    if (record.battery) {
        const storageDevices = normalizeStorageDevices(record.battery);
        if (storageDevices.values.length > 5) issue('battery', '储能设备最多选择 5 项');
        if (storageDevices.values.some((item) => item.length > 50 || /[\x00-\x1f\x7f]/.test(item))) {
            issue('battery', '每项储能设备应在 50 字以内且不能包含控制字符');
        }
        record.battery = storageDevices.value;
    }

    for (const field of REQUIRED_FIELDS) {
        if (!record[field]) issue(field, '请填写' + FIELD_LABELS[field]);
    }
    const region = PLATE_REGIONS.get(halfWidth(record.plateRegion ?? 'mainland').toLowerCase());
    if (!region) issue('plateRegion', '车牌地区仅支持中国大陆或中国香港');
    record.plateRegion = region ?? null;
    if (record.vin) {
        if (!isVin(record.vin)) issue('vin', 'VIN 应为 17 位字母或数字（不含 I/O/Q）');
        record.vin = halfWidth(record.vin).toUpperCase();
    }
    for (const field of ['selfNo', 'platePrefix', 'plateSuffix']) {
        if (record[field]) record[field] = halfWidth(record[field]).trim();
    }
    if (region === 'mainland') {
        // 「车牌号」整列允许填写完整大陆号牌，统一拆成前缀和后缀。
        const prefix = record.platePrefix;
        if (!record.plateSuffix && prefix && isPlatePrefix(prefix.slice(0, 2)) && isPlateSuffix(prefix.slice(2))) {
            record.platePrefix = prefix.slice(0, 2);
            record.plateSuffix = prefix.slice(2);
        }
        if (record.platePrefix && !isPlatePrefix(record.platePrefix)) {
            issue('platePrefix', '车牌前缀应为省份简称加字母，例如琼A');
        }
        if (record.plateSuffix && !isPlateSuffix(record.plateSuffix)) {
            issue('plateSuffix', '车牌后缀应为 5–6 位字母或数字');
        }
    }
    for (const field of ['platePrefix', 'plateSuffix']) {
        if (record[field]) record[field] = record[field].replace(/[a-z]/g, (char) => char.toUpperCase());
    }
    for (const field of DATE_FIELDS) {
        if (!record[field]) continue;
        const date = parseDateText(record[field]);
        if (!date) issue(field, FIELD_LABELS[field] + '应为有效日期，例如 2024-05-01');
        record[field] = date;
    }
    let previousDate = null;
    for (const field of DATE_FIELDS) {
        if (!record[field]) continue;
        if (previousDate && record[field] < record[previousDate]) {
            issue(field, FIELD_LABELS[field] + '不能早于' + FIELD_LABELS[previousDate]);
        }
        previousDate = field;
    }
    const profile = getPowertrainProfile(powertrain, record.fuelType);
    if (profile) {
        for (const field of powertrain.fields) {
            if (record[field] && !profile.fields.includes(field)) {
                issue(field, '该燃料类型不适用' + FIELD_LABELS[field]);
            }
        }
    }
    return { record, errors };
}
