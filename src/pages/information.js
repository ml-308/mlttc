// src/pages/information.js
// 查询、单条录入和批量导入。
import { showMessage } from '/lib/ui/message.mjs';
import { showConfirm, showDialog } from '/lib/ui/popup.mjs';
import { createGuard } from '/lib/ui/guard.mjs';
import { requireLoginForWrite } from '/src/auth-required.js';
import { vehicleRequest } from '/lib/vehicle-api.mjs';
import { mountCityPicker } from '/lib/data/city-picker.mjs';
import {
    FIELD_LABELS, VEHICLE_FIELDS, REQUIRED_FIELDS, DATE_FIELDS, MAX_SEARCH_LENGTH, MAX_IMPORT_ROWS,
    getPowertrainProfile, halfWidth, isUnknownValue, isVehicleId, isVin, isPlatePrefix, isPlateSuffix,
    parseDateText, validateVehicle, vehicleFieldLimit,
} from '/lib/vehicle-record.mjs';

// 通用表格解析（CSV / XLSX → 二维数组），负责识别编码并上报给调用方
import { parseTableFile } from '/lib/timetable-import.mjs';
// 车辆导入专用规则
import {
    TEMPLATE_CSV,        // 下载用模板的 CSV 文本
    TEMPLATE_FILENAME,   // 模板下载时使用的文件名
    PREVIEW_LABELS,      // 预览表头文案，顺序必须与 renderImportPreview 拼的列一致
    findHeaderRowIndex,  // 在前若干行里定位表头（模板/导出文件前面常有说明行）
    validateRows,        // 表头之后逐行校验，返回 { records, errors }
    isVehicleSheet,      // 多工作表 XLSX 只选包含车辆表头的工作表
    paginate,            // 按页大小切分 records，返回 { items, page, totalPages }
    formatPlate          // 把省/市/号牌片段拼成完整车牌用于展示
} from '/lib/vehicle-import.mjs';
// 匹配下拉（输入框 + 候选列表，样式复用城市选择器）
import { attachMatchPicker } from '/lib/data/match-picker.mjs';
import { attachCityPicker } from '/lib/data/city-picker.mjs';
import { formatCityForStorage } from '/lib/ui/city-chooser.mjs';
// 车辆页候选数据：字典 / 品牌系列 / 车牌前缀
import { loadVehicleData, companyItems, fieldItems, platePrefixItems, withUnknown, UNKNOWN_CODE } from '/lib/data/vehicle-data.mjs';
// 拼音表复用城市数据，用于「海口公交 / hkjt」这类拼音匹配
import { loadCityData } from '/lib/data/city-data.mjs';

// 极简查询助手：节点不存在时返回 null，由调用处统一判空
// 用法：const addResult = $('add-result');
const searchGuard = createGuard();
const addGuard = createGuard();
const importGuard = createGuard();
const $ = (id) => document.getElementById(id);

// 导入预览每页行数：行数多时只渲染当前页，避免一次插入上百个 <tr>
const IMPORT_PAGE_SIZE = 10;
const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;

/* ─── 顶部菜单与面板切换 ───────────────────────────────────── */

// 顶部菜单与面板：panels 的键名同时被按钮 [data-menu] 和 ?tab= 使用
const menuButtons = Array.from(document.querySelectorAll('#vehicle-menu .menu-btn'));
const panels = {
    search: $('search-form'),
    add: $('add-form'),
    import: $('import-form'),
};

/**
 * 切换到指定面板。
 * 只改显隐与按钮状态，不清理任何表单数据——用户切回来时应看到自己填的内容；
 * 需要清空时显式调用 resetForm / resetImport。
 *
 * @param {keyof typeof panels} name 目标面板键名
 * @example
 * switchPanel('import');     // 点击「批量导入」菜单
 * switchPanel(requestedTab); // 按 ?tab= 初始化
 */
function switchPanel(name) {
    Object.keys(panels).forEach((key) => {
        setHidden(panels[key], key !== name);
    });
    menuButtons.forEach((button) => {
        const active = button.dataset.menu === name;
        button.classList.toggle('is-active', active);
        if (active) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
    });

    // 切回「添加」时重新量一次导航条（隐藏期间高度为 0，锚点留白会算错）
    if (name === 'add') {
        measureSectionNav();
        updateSectionCounts();
        scheduleSectionNav();
    }
}

// 用 replaceState 同步可分享的分区链接，并保留浏览器上一页的来路。
menuButtons.forEach((button) => {
    button.addEventListener('click', () => {
        const name = button.dataset.menu;
        if (button.hidden) return;
        const url = new URL(window.location.href);
        if (name === 'search') url.searchParams.delete('tab');
        else url.searchParams.set('tab', name);
        url.hash = '';
        history.replaceState(history.state, '', url);
        switchPanel(name);
    });
});

/* ─── 通用小工具 ───────────────────────────────────────── */
/**
 * 显隐切换，同时操作 class 与 hidden 属性：
 * class 负责样式（部分组件用 .hidden 做过渡/布局），hidden 属性负责可访问性
 * 与内容判断，两者都写才能避免「看不见但仍可点击/仍被读取」。
 *
 * @param {HTMLElement|null} node 目标节点，允许为 null
 * @param {boolean} hidden 是否隐藏
 * @example
 * setHidden(searchResult, false); // 展开查询结果区
 * setHidden(addResult, true);     // 收起添加结果提示
 */
function setHidden(node, hidden) {
    if (!node) return;
    node.classList.toggle('hidden', Boolean(hidden));
    if ('hidden' in node) node.hidden = Boolean(hidden);
}

/**
 * hcw-button 没有代理 disabled：属性负责外观，expando 只给内部判断用。
 *
 * 因此这里必须两边都写——setAttribute 让组件渲染成禁用态，
 * node.disabled 则供本文件的逻辑判断（自定义元素的 click 仍会触发，
 * 回调里要靠 disabled 属性提前 return）。
 *
 * @example
 * setDisabled(importEls.confirm, true); // 初始化时禁用「确认导入」
 */
function setDisabled(node, disabled) {
    if (!node) return;
    node.disabled = Boolean(disabled);
    if (disabled) node.setAttribute('disabled', '');
    else node.removeAttribute('disabled');
}

/**
 * 把任意值转成可安全插入 innerHTML 的文本。
 * 文件名、表头、单元格等外部内容在拼接 HTML 前都要经过它。
 *
 * @param {unknown} value 任意值；null/undefined 视为空串
 * @returns {string} 已转义的文本
 * @example
 * const header = `<th>${escapeHtml(label)}</th>`;
 */
/** HTML 特殊字符 → 实体（对照表，不用正则） */
const HTML_ESCAPES = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

function escapeHtml(value) {
    const text = String(value ?? '');
    let out = '';

    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        out += HTML_ESCAPES[ch] ?? ch;
    }
    return out;
}

/**
 * 表格单元格文案：去空格，空值统一显示为「—」，其余内容做 HTML 转义。
 * 返回的是可直接拼进 <td> 的 HTML 片段。
 *
 * @param {unknown} value 单元格原始值
 * @returns {string} 已转义的 HTML 片段
 * @example
 * const cell = `<td>${cellText(record.company)}</td>`; // 空值渲染为「—」
 */
function cellText(value) {
    const text = String(value ?? '').trim();
    return escapeHtml(text === '' ? '—' : text);
}

/* ─── 表单值收集与输入校验 ──────────────────────────────── */
function controlKey(el) {
    return el.name || el.id || '';
}

const trackedControls = [panels.search, panels.add, panels.import]
    .filter(Boolean)
    .flatMap((panel) => Array.from(panel.querySelectorAll('input, select, textarea')));

function collectVehicleRecord() {
    return Object.fromEntries(VEHICLE_FIELDS.map((field) => {
        const control = formRoot?.querySelector('[name="' + field + '"]');
        return [field, control && !control.disabled ? control.value : null];
    }));
}

/** 记录「用户真正输入/选择过」的控件；只有它们失焦时才判空 */
const touchedControls = new WeakSet();

/**
 * 取控件对应的提示行：优先复用 HTML 里的 #<id>-hint，没有就动态建一个。
 * 提示行带 role="status" + aria-live，读屏会念出校验结果。
 */
function controlHint(el) {
    if (!el || !el.id) return null;
    const existing = document.getElementById(el.id + '-hint');
    if (existing) return existing;

    const hint = document.createElement('p');
    hint.id = el.id + '-hint';
    hint.className = 'lp';
    hint.setAttribute('role', 'status');
    hint.setAttribute('aria-live', 'polite');

    // .city-chooser（匹配下拉外壳）与 .match-row（含「全部」按钮的整行）都要跳过，
    // 提示行挂到整行外面，避免挤进 flex 行里
    let anchor = el;
    while (anchor.parentElement
        && (anchor.parentElement.classList.contains('city-chooser')
            || anchor.parentElement.classList.contains('match-row'))) {
        anchor = anchor.parentElement;
    }
    anchor.insertAdjacentElement('afterend', hint);
    el.setAttribute('aria-describedby', hint.id);
    return hint;
}

/** 控件名称：取关联 label 的文案，去掉「(可选)」这类括号说明 */
function controlLabel(el) {
    const label = el.id ? document.querySelector(`label[for="${el.id}"]`) : null;
    const text = label
        ? label.textContent.split('（可选）').join('').split('(可选)').join('').trim()
        : '';
    return text || el.name || el.id || '该字段';
}

/* ---------- 字段格式规则 ---------- */
/**
 * 日期字段失焦时规范化输入（2024/5/1 → 2024-05-01）。
 * 规范化后派发 input 事件，让表单值收集与校验同步；
 * 若年份只写了两位，会在该条提示行里说明识别结果。
 *
 * @param {HTMLInputElement} el 输入框
 * @returns {boolean} 是否发生了改写
 */
function normalizeDateField(el) {
    if (!DATE_FIELDS.includes(controlKey(el))) return false;

    const raw = halfWidth(el.value).trim();
    const normalized = parseDateText(raw);
    if (!normalized || normalized === el.value) return false;

    el.value = normalized;
    el.dispatchEvent(new Event('input', { bubbles: true }));

    // 两位年份（24/5/1）被补成 20xx 时，在这一条输入框下方说明一次
    if (/^\d{2}[-/]/.test(raw)) {
        const hint = controlHint(el);
        if (hint) {
            hint.textContent = `“${normalized}” 符合格式要求（年份 ${raw.slice(0, 2)} 已识别为 ${normalized.slice(0, 4)}）`;
        }
    }

    return true;
}

/** 车牌地区是否为中国香港（香港车牌不走大陆「省份简称 + 字母」规则） */
function isHongKongRegion() {
    const region = $('plate-region');
    return Boolean(region && region.value === 'hk');
}

const DATE_FORMAT = {
    test: (value) => parseDateText(value) !== null,
    message: '日期格式应为 YYYY-MM-DD 或 YYYY/MM/DD（例：2024-05-01，年份可简写为 24）',
};

/**
 * 字段格式规则，键为控件的 name / id。
 * 不在表里的字段只判空，不校验格式。
 */
const FIELD_FORMATS = {
    vin: { test: isVin, message: 'VIN 应为 17 位字母或数字（不含 I/O/Q）' },
    platePrefix: { test: (value) => isHongKongRegion() || isPlatePrefix(value) || (isPlatePrefix(value.slice(0, 2)) && isPlateSuffix(value.slice(2))), message: '格式应为「省份简称 + 字母」，例：琼A' },
    plateSuffix: { test: (value) => isHongKongRegion() || isPlateSuffix(value), message: '格式应为 5–6 位字母或数字' },
    factoryDate: DATE_FORMAT,
    onlineDate: DATE_FORMAT,
    scrapDate: DATE_FORMAT,
    searchId: { test: (value) => isVehicleId(halfWidth(value).trim()), message: '车辆 ID 应为 12 位数字' },
};

/** 把控件恢复成「未判断」的中性态（清空表单、切换面板后使用） */
function clearControlState(el) {
    if (!el) return;
    touchedControls.delete(el);
    el.classList.remove('is-invalid', 'is-valid');
    el.removeAttribute('aria-invalid');
    const hint = el.id ? document.getElementById(el.id + '-hint') : null;
    if (!hint) return;
    hint.classList.remove('lp-invalid', 'lp-valid', 'lp-warning');
    hint.textContent = '';
}

/**
 * 校验单个控件：判空 + 格式，并把结果写进样式与提示行。
 * 填「未知」代号时不算错，用警告色提示「暂留空」。
 *
 * @param {HTMLInputElement|HTMLTextAreaElement} el 目标控件
 * @returns {boolean} 是否已有内容
 */
function validateControl(el) {
    if (!el || el.disabled) return false;

    const value = (el.value || '').trim();
    const filled = value.length > 0;
    const field = controlKey(el);
    const required = REQUIRED_FIELDS.includes(field);
    const unknown = field !== 'searchId' && filled && isUnknownValue(value);
    const label = controlLabel(el);
    const hint = controlHint(el);
    const rule = FIELD_FORMATS[controlKey(el)];
    // 空值与「未知」代号不参与格式判断
    const formatOk = !rule || !filled || unknown || rule.test(value);
    const tooLong = VEHICLE_FIELDS.includes(field) && value.length > vehicleFieldLimit(field);
    const invalid = tooLong || (required && (!filled || unknown)) || !formatOk;
    el.setAttribute('aria-invalid', String(invalid));

    el.classList.toggle('is-invalid', invalid);
    el.classList.toggle('is-valid', filled && !unknown && !invalid);
    // 悬浮输入框也能看到代号含义（提示行之外的补充）
    el.title = unknown ? `代号 ${UNKNOWN_CODE}：信息未知（暂留空）` : '';

    if (hint) {
        hint.classList.toggle('lp-invalid', invalid);
        hint.classList.toggle('lp-valid', filled && !unknown && !invalid);
        hint.classList.toggle('lp-warning', unknown);

        if (tooLong) {
            hint.textContent = label + '最多 ' + vehicleFieldLimit(field) + ' 字';
        } else if (required && (!filled || unknown)) {
            hint.textContent = '请填写' + label;
        } else if (unknown) {
            hint.textContent = `代号 ${UNKNOWN_CODE} · 信息未知（暂留空）`;
        } else if (!filled) {
            hint.textContent = PICKER_IDS.includes(el.id) ? '可选择候选项，也可输入特别数据（最多 50 字）' : '';
        } else if (!formatOk) {
            hint.textContent = rule.message;
        } else {
            // 长文本（备注）只截取前 12 个字符做回显
            const preview = value.length > 12 ? value.slice(0, 12) + '…' : value;
            hint.textContent = `“${preview}” 符合格式要求`;
        }
    }

    return filled;
}

// 公司、关键词是自由查询条件，不套用录入表单的校验提示。
const validatedControls = trackedControls.filter((el) => {
    if (panels.search.contains(el)) return el.id === 'search-id';
    const type = (el.getAttribute('type') || '').toLowerCase();
    return type !== 'hidden' && type !== 'file';
});

// 输入 / 选择时立刻判空并记为「已触碰」；失焦时只对碰过的控件再判一次，
// 这样 Tab 扫一遍表单不会出现满屏红字。
validatedControls.forEach((el) => {
    ['input', 'change'].forEach((type) => {
        el.addEventListener(type, () => {
            touchedControls.add(el);
            validateControl(el);
        });
    });
    el.addEventListener('blur', () => {
        if (!touchedControls.has(el)) return;
        // 规范化会派发 input 触发一次校验；没发生改写时再补一次兜底校验
        if (!normalizeDateField(el)) validateControl(el);
    });
});

/**
 * 批量清除校验结果。
 * @param {HTMLElement} [root] 限定容器；省略时清除全部
 * @example
 * resetValidation(formRoot);      // 清空「添加」表单后
 * resetValidation(panels.search); // 清空查询条件后
 */
function resetValidation(root) {
    validatedControls.forEach((el) => {
        if (!root || root.contains(el)) clearControlState(el);
    });
}


/* ─── 查询车辆信息 ──────────────────────────────────────── */
const searchCityPicker = await mountCityPicker('#search-city-picker', {
    id: 'search-city',
    placeholder: '输入城市名 / 拼音首字母，如：南京 / nj',
    ariaLabel: '匹配车辆运营城市',
});
const searchFields = { city: searchCityPicker.input, vehicle: $('search-vehicle'), vin: $('search-vin'), id: $('search-id') };
const searchResult = $('search-result');
const searchSkeleton = $('vehicle-result-skeleton');
const resultCount = $('result-count');
const resultList = $('result-list');
const nextSearch = $('nextSearchBtn');
let searchController;
let searchQuery;
let searchNext;
let searchItems = [];


function vehicleCard(record) {
    const card = document.createElement('a');
    card.className = 'vehicle-result';
    card.href = '/information-detail.html?' + new URLSearchParams({ id: record.id, from: 'search' });
    card.addEventListener('click', (event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) rememberSearch();
    });

    const heading = document.createElement('div');
    heading.className = 'vehicle-result-heading';
    const title = document.createElement('h3');
    title.textContent = record.model || '车型未提供';
    const company = document.createElement('p');
    company.textContent = [record.company, record.branch].filter(Boolean).join(' · ');
    heading.append(title, company);

    const metadata = document.createElement('dl');
    for (const field of ['selfNo', 'plate', 'operationStatus', 'fuelType', 'vehicleType']) {
        if (!record[field]) continue;
        const pair = document.createElement('div');
        const term = document.createElement('dt');
        const value = document.createElement('dd');
        term.textContent = FIELD_LABELS[field] ?? '车牌号';
        value.textContent = record[field];
        pair.append(term, value);
        metadata.append(pair);
    }

    const footer = document.createElement('div');
    footer.className = 'vehicle-result-footer';
    const id = document.createElement('span');
    id.textContent = 'ID ' + record.id;
    const action = document.createElement('span');
    action.className = 'vehicle-result-action';
    action.textContent = '查看详情 →';
    footer.append(id, action);
    card.append(heading, metadata, footer);
    return card;
}

function readSearchFields() {
    return Object.fromEntries(Object.entries(searchFields).map(([key, input]) => [key, input.value.trim()]));
}

function rememberSearch(snapshot = {
    fields: readSearchFields(), query: searchQuery, items: searchItems, next: searchNext,
}) {
    try {
        history.replaceState({ ...history.state, vehicleSearch: snapshot }, '');
    } catch {
        // 历史记录写入受限时也允许照常打开详情。
    }
}

function updateSearchResults() {
    setHidden(nextSearch, !searchNext);
    if (!searchItems.length) resultCount.textContent = '没有找到符合条件的车辆';
    else resultCount.textContent = searchNext
        ? '已显示 ' + searchItems.length + ' 条结果'
        : '共 ' + searchItems.length + ' 条结果';
}

function restoreSearch() {
    const saved = history.state?.vehicleSearch;
    if (panels.search.hidden || !saved?.fields || !saved.query || !Array.isArray(saved.items)) return;
    searchCityPicker.input.value = saved.fields.city ?? '';
    for (const [key, input] of Object.entries(searchFields)) {
        if (key !== 'city') input.value = saved.fields[key] ?? '';
    }
    searchQuery = saved.query;
    searchItems = saved.items;
    searchNext = saved.next;
    resultList.replaceChildren(...searchItems.map(vehicleCard));
    updateSearchResults();
    setHidden(searchResult, false);
}

function clearSearchResult() {
    searchController?.abort();
    searchQuery = null;
    searchNext = null;
    searchItems = [];
    setHidden(searchResult, true);
    setHidden(nextSearch, true);
    resultList.replaceChildren();
    resultList.removeAttribute('aria-busy');
    resultCount.textContent = '';
}

function searchParameters() {
    const { id: rawId } = readSearchFields();
    const id = halfWidth(rawId).trim();
    if (id) {
        if (isVehicleId(id)) return new URLSearchParams({ id });
        validateControl(searchFields.id);
        searchFields.id.focus();
        return null;
    }
    const city = halfWidth(searchCityPicker.getCity()).trim();
    const vehicle = halfWidth(searchFields.vehicle.value).trim();
    const vin = halfWidth(searchFields.vin.value).trim().toUpperCase();
    if (!city && !vehicle && !vin) {
        showMessage('请输入城市、车牌/自编号或 VIN', true);
        searchFields.city.focus();
        return null;
    }
    if (vehicle && [...vehicle].length < 2) {
        showMessage('车牌/自编号至少需要 2 个字符', true);
        searchFields.vehicle.focus();
        return null;
    }
    if (vin && !isVin(vin)) {
        showMessage('VIN 应为完整 17 位字母或数字（不含 I/O/Q）', true);
        searchFields.vin.focus();
        return null;
    }
    if ([city, vehicle, vin].some((term) => term.length > MAX_SEARCH_LENGTH)) {
        showMessage('查询条件超过长度限制', true);
        return null;
    }
    return new URLSearchParams(Object.entries({ city, vehicle, vin }).filter(([, value]) => value));
}

function handleSearch(more = false) {
    if (searchGuard.busy) return;

    let params;
    if (more) {
        if (!searchQuery || !searchNext) return;
        params = new URLSearchParams(searchQuery);
        params.set('after', searchNext);
    } else {
        params = searchParameters();
        if (!params) return;
        rememberSearch(null);
        clearSearchResult();
        searchQuery = params.toString();
        resultCount.textContent = '正在查询…';
        const count = params.has('id') ? 1 : 3;
        for (let index = 0; index < count; index += 1) {
            resultList.append(searchSkeleton.content.cloneNode(true));
        }
        setHidden(searchResult, false);
    }

    const controller = new AbortController();
    searchController = controller;
    resultList.setAttribute('aria-busy', 'true');
    void searchGuard.run(async () => {
        try {
            const data = await vehicleRequest(params, 'GET', null, controller.signal);
            if (controller.signal.aborted) return;
            const items = data.items.filter((record) => isVehicleId(record?.id));
            if (!more) resultList.replaceChildren();
            resultList.append(...items.map(vehicleCard));
            searchItems = searchItems.concat(items);
            searchNext = data.next;
            updateSearchResults();
            if (!more && !panels.search.hidden && searchItems.length) {
                searchResult.scrollIntoView({ block: 'nearest' });
            }
        } catch (error) {
            if (controller.signal.aborted) return;
            if (more) showMessage(error.message, true);
            else {
                resultList.replaceChildren();
                resultCount.textContent = error.message;
            }
        } finally {
            if (searchController === controller) {
                searchController = null;
                resultList.removeAttribute('aria-busy');
            }
        }
    }, more ? nextSearch : $('submitSearchBtn'));
}

$('submitSearchBtn').addEventListener('click', () => handleSearch());
nextSearch.addEventListener('click', () => handleSearch(true));
$('clearSearchBtn').addEventListener('click', () => {
    searchCityPicker.clear();
    Object.entries(searchFields).forEach(([key, input]) => { if (key !== 'city') input.value = ''; });
    rememberSearch(null);
    clearSearchResult();
    resetValidation(panels.search);
});
// 查询输入框内回车提交查询。
panels.search.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return;
    if (!Object.values(searchFields).includes(event.target)) return;
    event.preventDefault();
    handleSearch();
});

/* ─── 添加车辆信息 ──────────────────────────────────────── */
// 「添加」面板的固定节点：表单根、公司 → 分公司联动、车牌地区。
// 统一在启动时取一次，回调里不再重复查询 DOM，缺失的节点也能更早暴露为 null。
const formRoot = $('vehicle-form');
const companyInput = $('company');
const branchInput = $('branch');
const plateRegion = $('plate-region'); // 隐藏字段，值与地区选项卡的 data-region 对应
const regionTabs = Array.from(document.querySelectorAll('#plate-region-tabs .menu-btn'));

// 「添加」面板的两个操作按钮与结果提示区
const submitAddBtn = $('submitAddBtn');
const resetAddBtn = $('resetAddBtn');
const addResult = $('add-result');

/**
 * 在「添加」面板底部展示结果提示。
 *
 * @param {string} message 文案
 * @param {'info'|'success'|'error'} type 样式类型，默认 info
 * @example
 * showAddResult('已提交审核', 'success');
 */
function showAddResult(message, type = 'info') {
    if (!addResult) return;
    addResult.classList.remove('hidden', 'success', 'error', 'info');
    addResult.classList.add(type);
    addResult.textContent = message;
    setHidden(addResult, false);
}

function renderAddPreview(record) {
    const content = document.createElement('div');
    const styles = document.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = '/style/vehicle-preview.css';
    const list = document.createElement('dl');
    list.className = 'vehicle-preview';
    list.tabIndex = 0;
    list.setAttribute('aria-label', '将提交的车辆资料');
    for (const field of VEHICLE_FIELDS) {
        if (record[field] == null) continue;
        const pair = document.createElement('div');
        const term = document.createElement('dt');
        const value = document.createElement('dd');
        term.textContent = FIELD_LABELS[field];
        value.textContent = field === 'plateRegion'
            ? (record[field] === 'hk' ? '中国香港' : '中国大陆')
            : record[field];
        pair.append(term, value);
        list.append(pair);
    }
    content.append(styles, list);
    return content;
}

async function handleSubmit() {
    if (addGuard.busy) return;
    if (!(await requireLoginForWrite())) return;
    const snapshot = collectVehicleRecord();
    const { record, errors } = validateVehicle(snapshot, powertrainConfig);
    if (errors.length) {
        const { field, message } = errors[0];
        const control = formRoot?.querySelector('[name="' + field + '"]');
        if (control && control.type !== 'hidden') {
            const hint = controlHint(control);
            if (hint) {
                hint.classList.remove('lp-valid', 'lp-warning');
                hint.classList.add('lp-invalid');
                hint.textContent = message;
            }
            control.classList.remove('is-valid');
            control.classList.add('is-invalid');
            control.setAttribute('aria-invalid', 'true');
            control.focus();
        }
        showAddResult(message, 'error');
        showMessage(message, true);
        return;
    }
    setHidden(addResult, true);
    void addGuard.run(async () => {
        try {
            const choice = await showDialog({
                title: '确认车辆资料',
                text: '请核对下方资料。留空或未知的字段不显示，提交后将进入审核。',
                content: renderAddPreview(record),
                buttons: ['确认提交', '返回修改'],
            });
            if (choice === null) {
                showAddResult('无法打开预览，请刷新页面后重试。', 'error');
                return;
            }
            if (choice !== 1) return;
            if (JSON.stringify(snapshot) !== JSON.stringify(collectVehicleRecord())) {
                showAddResult('资料已变更，请重新预览后提交。', 'info');
                return;
            }
            showAddResult('正在提交车辆资料…');
            const { ids } = await vehicleRequest(null, 'POST', { items: [record] });
            if (JSON.stringify(snapshot) === JSON.stringify(collectVehicleRecord())) resetForm(false);
            showAddResult('已提交审核，车辆 ID 为 ' + ids[0] + '。审核通过后可查询。', 'success');
        } catch (error) {
            showAddResult(error.message, 'error');
        }
    }, submitAddBtn);
}

/* ─── 公司 → 分公司/车队 ─────────────────────────────────── */
/**
 * 公司 → 分公司/车队联动。
 * 分公司候选依赖所选公司，所以公司为空时直接禁用分支输入并清空其值，
 * 避免上一次的残留内容被一起提交。
 *
 * @example
 * companyInput.addEventListener('input', syncBranchInput);
 * syncBranchInput(); // 初始化时执行一次，让分公司输入处于禁用态
 */
function syncBranchInput() {
    if (!companyInput || !branchInput) return;

    const hasCompany = companyInput.value.trim().length > 0;
    branchInput.disabled = !hasCompany;
    branchInput.placeholder = hasCompany ? '请输入分公司/车队名称' : '请先填写公司';
    if (!hasCompany) {
        branchInput.value = '';
        // 被禁用后旧的红/绿提示已经没有意义，清成中性
        clearControlState(branchInput);
    }
}

// input 覆盖手动输入，change 覆盖选择器/自动填充等不触发 input 的场景
if (companyInput) {
    companyInput.addEventListener('input', syncBranchInput);
    companyInput.addEventListener('change', syncBranchInput);
}

/* ─── 车牌地区选项卡 ─────────────────────────────────────── */
// 车牌地区：选项卡只负责切换 is-active 并回写隐藏字段 #plate-region，
// 真正的地区值随表单一起提交
regionTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
        regionTabs.forEach((item) => item.classList.toggle('is-active', item === tab));
        if (plateRegion) plateRegion.value = tab.dataset.region || 'mainland';
        // 隐藏字段不会触发 input，切换后手动同步一次

    });
});

/* ─── 候选数据：公司与车队 / 字典字段 ─────────────────── */
/**
 * 需要挂「输入框 + 匹配下拉」的控件（都在本面板内）。
 * 公司 / 车队 / 车型按普通文本框处理，直接填写，不挂下拉；
 * 所有候选下拉都允许自由输入特别数据（字段上限 50 字）。
 * 车牌号前缀单独处理：候选来自城市库（城市 → 前缀）。
 */
const PICKER_IDS = [
    'operation-status', 'fuel-type', 'vehicle-type',
    'engine', 'motor', 'battery', 'transmission',
    'axle', 'chassis', 'tire', 'suspension', 'step', 'air-conditioner', 'door',
];

/** 曾为封闭字典；现允许候选之外的特别数据，所有候选下拉均可自由输入。 */
const STRICT_PICKER_IDS = [];

/** 控件 id → 选择器实例，清空表单时统一复位 */
const pickers = new Map();

/**
 * 动力系统字段：候选按燃料类型过滤，不适用的会被禁用。
 * （发动机 / 电机 / 电池 / 变速器，顺序即下方联动时的处理顺序）
 */
const POWERTRAIN_IDS = ['engine', 'motor', 'battery', 'transmission'];

/** 动力系统各字段的完整候选（含 UNKN）；联动时在这份数据上过滤，不动原始候选 */
const powertrainItems = new Map();

/** 联动配置，来自 vehicle-options.json 的 powertrain；缺失时为 null（不联动） */
let powertrainConfig = null;

/** 取某个控件的候选（字典类字段直接按控件 id 索引，「未知」代号排在最前） */
function pickerItems(id, data) {
    return withUnknown(fieldItems(data, id));
}

/**
 * 加载候选数据并给各字段挂上匹配下拉。
 *
 * 数据或拼音表加载失败时只打印警告：输入框退化为普通文本框，
 * 校验、收集、提交等其余功能不受影响。
 */
let vehicleCityPicker = null;
let vehicleCityData = null;

async function initPickers() {
    let data;
    let cityData = null;

    try {
        [data, cityData] = await Promise.all([
            loadVehicleData(),
            // 城市数据同时提供拼音表与车牌前缀
            loadCityData().catch(() => null),
        ]);
    } catch (err) {
        console.warn('[information] 候选数据不可用，输入框保持普通文本模式', err);
        return;
    }

    vehicleCityData = cityData;
    const cityInput = $('vehicle-city-input');
    if (cityInput && cityData?.cities?.length) {
        vehicleCityPicker = await attachCityPicker(cityInput, {
            hint: false,
            formatPicked: (item) => formatCityForStorage(item),
            onPick: () => syncVehicleCityPrefix(true),
            onInput: () => syncVehicleCityPrefix(false),
        });
        cityInput.addEventListener('change', () => syncVehicleCityPrefix(true));
    }

    // 拼音表复用城市数据；字不在表里时自动退化为字面匹配
    const pinyin = cityData ? { map: cityData.pinyin, exceptions: cityData.exceptions } : null;

    const companies = companyItems(data);
    if (companies.length) {
        // 公司候选仅用于车辆录入；查询使用独立的城市/车牌/VIN 条件。
    }

    // 燃料类型 → 动力系统字段的联动表，数据里没配就整块跳过
    powertrainConfig = data.powertrain || null;

    PICKER_IDS.forEach((id) => {
        const input = $(id);
        if (!input) return;

        const items = pickerItems(id, data);
        const picker = attachMatchPicker(input, {
            items,
            strict: STRICT_PICKER_IDS.includes(id),
            pinyin,
            // 储能设备最多 5 项；车门保留原有多选。
            multi: id === 'door' || id === 'battery',
            separator: id === 'battery' ? '+' : '、',
            maxSelections: id === 'battery' ? 5 : Infinity,
            onInvalid: id === 'battery' ? (message) => showMessage(message, true) : undefined,
        });

        pickers.set(id, picker);
        if (POWERTRAIN_IDS.includes(id)) powertrainItems.set(id, items);
    });

    // 车牌号前缀：输入城市名（海口）或前缀（琼A）都能匹配
    const plateInput = $('plate-prefix');
    const plateItems = withUnknown(platePrefixItems(cityData));
    if (plateInput && plateItems.length > 0) {
        pickers.set('plate-prefix', attachMatchPicker(plateInput, {
            items: plateItems,
            pinyin,
            ariaLabel: '可选车牌号前缀',
        }));
    }
    syncVehicleCityPrefix(true);

    // 燃料类型一变，动力系统跟着换（禁用不该填的字段 + 过滤候选）
    const fuelInput = $('fuel-type');
    if (fuelInput) {
        ['input', 'change'].forEach((type) => {
            fuelInput.addEventListener(type, applyPowertrainProfile);
        });
    }
    applyPowertrainProfile();
}

function syncVehicleCityPrefix(autoFill) {
    const city = $('vehicle-city-input')?.value.trim();
    const prefix = $('plate-prefix');
    if (!city || !prefix || !vehicleCityData?.cities) return;
    const normalize = (value) => String(value || '').replace(/省|市|县|旗/g, '').trim();
    const key = normalize(city);
    const matches = [...new Set(vehicleCityData.cities
        .filter((entry) => {
            const names = [entry.city, entry.parent, entry.city + (entry.suffix || '市')]
                .map(normalize).filter(Boolean);
            return names.some((name) => name === key || key.includes(name) || name.includes(key));
        })
        .map((entry) => String(entry.plate || '').trim().toUpperCase())
        .filter(Boolean))];
    if (matches.length && autoFill && !matches.includes(prefix.value.trim().toUpperCase())) {
        // 单城市多前缀先给一个可用默认值；输入框仍保持可编辑，可在候选中改选。
        prefix.value = matches[0];
        prefix.dispatchEvent(new Event('input', { bubbles: true }));
    }
}

/* ─── 动力系统联动：按燃料类型匹配字段与候选 ───────────── */
/*
 * 燃料类型决定动力系统该填什么：
 *   柴油 / 汽油 / 天然气 / 醇醚 / 双燃料 → 发动机（+ 变速器）
 *   纯电动 / 换电 / 快充 / 燃料电池       → 电机 + 电池（+ 变速器）
 *   无轨电车 / 超级电容                   → 电机（+ 变速器）
 *   混合动力 / 增程式                     → 发动机 + 电机 + 电池（+ 变速器）
 * 规则写在 vehicle-options.json 的 powertrain 里，改口径只改数据。
 */

/**
 * 按 drive 过滤候选：条目没写 drive 视为通用，UNKN 因此始终保留。
 * @param {Array} items 候选
 * @param {string} drive 'ev' / 'ice' / 'both' / 'all'
 */
function filterByDrive(items, drive) {
    // 'all' / 'both' 都表示该燃料类型不限制变速器类别（混动两套都能配）
    if (!drive || drive === 'all' || drive === 'both') return items;
    return items.filter((item) => !item.drive || item.drive === 'both' || item.drive === drive);
}

/** 候选数量变了，同步「全部」按钮的悬浮说明 */
function syncAllCount(picker, count) {
    if (!picker || !picker.allBtn) return;
    picker.allBtn.title = count > 0 ? `查看全部候选（${count} 条）` : '查看全部候选';
}

/**
 * 设置单个动力系统字段的适用状态。
 * 不适用时：禁用输入框与「全部」按钮、清空已填内容、提示行说明原因。
 *
 * @param {string} id 控件 id
 * @param {{disabled: boolean, items: Array, reason: string}} options
 */
function setPowertrainField(id, options) {
    const input = $(id);
    if (!input) return;

    const picker = pickers.get(id) || null;
    const hint = controlHint(input);
    const { disabled, items, reason } = options;

    if (disabled) {
        if (picker) picker.reset();
        else input.value = '';
        // 清掉校验色，并把控件移出「已触碰」，恢复适用后不会一上来就标红
        clearControlState(input);

    }

    setDisabled(input, disabled);
    if (picker) {
        picker.setItems(items);
        syncAllCount(picker, items.length);
        setDisabled(picker.allBtn, disabled);
        picker.row.classList.toggle('is-na', disabled);
    }

    if (!hint) return;
    hint.classList.remove('lp-invalid', 'lp-valid', 'lp-warning', 'lp-na');
    hint.textContent = disabled ? reason : '';
    if (disabled) hint.classList.add('lp-na');
}

/**
 * 应用当前燃料类型对应的动力系统规则。
 * 燃料还没输入成完整候选值时先不动，等失焦确认后再联动，避免打字过程中来回闪。
 *
 * @example
 * fuelType.addEventListener('input', applyPowertrainProfile);
 */
function applyPowertrainProfile() {
    if (!powertrainConfig) return;

    const fuelInput = $('fuel-type');
    const fuelText = fuelInput ? String(fuelInput.value || '').trim() : '';
    // 空值与「未知」代号都当作不限制：不知道该填什么时，四个字段都留着
    const unknown = !fuelText || isUnknownValue(fuelText);
    const profile = getPowertrainProfile(powertrainConfig, unknown ? null : fuelText);
    if (!profile) return;

    const allowed = profile.fields.length > 0 ? profile.fields : POWERTRAIN_IDS;
    const fuelLabel = fuelText || '未填写';

    POWERTRAIN_IDS.forEach((id) => {
        const base = powertrainItems.get(id);
        if (!base) return;

        const disabled = !allowed.includes(id);
        setPowertrainField(id, {
            disabled,
            items: filterByDrive(base, profile.drive),
            reason: disabled ? `燃料类型「${fuelLabel}」不适用${controlLabel($(id))}，已清空` : '',
        });
    });

    // 字段被禁用 / 恢复会改变板块的「可填条目数」
    updateSectionCounts();
}

/* ─── 分区导航：吸顶、当前位置、完成度 ─────────────────── */
/*
 * 导航条本身用 position: sticky 贴在页头下方（information.css 里把 hcw-article
 * 的 overflow 换成 clip，祖先链才不是滚动容器）：
 *   - 吸顶后加 .is-stuck，给不透明底色 + 阴影，避免表单从字缝里透出来
 *   - 当前位置由滚动位置算出，落在「最后一块已越过导航条下沿」的板块上
 *   - 每个板块右侧显示「已填 / 可填」，字段被燃料类型禁用时总数跟着减少
 */
const sectionNav = document.querySelector('.section-nav');

/** 导航项 → 板块：{ link, section, count } */
const sectionEntries = sectionNav
    ? Array.from(sectionNav.querySelectorAll('.section-jump'))
        .map((link) => {
            const id = (link.getAttribute('href') || '').replace('#', '');
            const section = id ? document.getElementById(id) : null;
            if (!section) return null;

            const count = document.createElement('span');
            count.className = 'section-jump-count';
            link.append(count);
            return { link, section, count };
        })
        .filter(Boolean)
    : [];

/**
 * 统计一个板块「已填 / 可填」的控件数。
 * 禁用（燃料类型不适用）的字段不计入总数；隐藏字段与文件框不算条目。
 */
function sectionProgress(section) {
    const list = Array.from(section.querySelectorAll('input, select, textarea')).filter((el) => (
        el.type !== 'hidden' && el.type !== 'file' && !el.disabled
    ));
    const done = list.filter((el) => String(el.value || '').trim().length > 0).length;
    return { done, total: list.length };
}

/** 刷新每个板块的完成度（输入、联动禁用字段、清空表单后调用） */
function updateSectionCounts() {
    sectionEntries.forEach(({ section, count }) => {
        const { done, total } = sectionProgress(section);
        count.textContent = `${done}/${total}`;
        count.classList.toggle('is-done', total > 0 && done === total);
    });
}

/** 页头高度 / 导航条高度写进 CSS 变量，sticky 偏移与锚点留白都跟着走 */
function measureSectionNav() {
    const header = document.querySelector('hcw-body-header');
    const root = document.documentElement;
    const headerHeight = header ? Math.round(header.getBoundingClientRect().height) : 0;
    root.style.setProperty('--info-nav-top', `${headerHeight}px`);

    if (!sectionNav) return;
    root.style.setProperty('--info-nav-height', `${Math.round(sectionNav.getBoundingClientRect().height)}px`);
}

/** 当前是哪一块：最后一个「已滚到导航条下方」的板块；滚到底时锁定最后一块 */
function currentSectionEntry(navBottom) {
    if (!sectionEntries.length) return null;

    // 锚点跳转会把板块标题停在导航条下方一点点，阈值要略大才不会差一格
    const limit = navBottom + 24;
    let current = sectionEntries[0];
    sectionEntries.forEach((entry) => {
        if (entry.section.getBoundingClientRect().top <= limit) current = entry;
    });

    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    return atBottom ? sectionEntries[sectionEntries.length - 1] : current;
}

let navFrame = 0;
/** 上一次高亮的导航项，只在「换人」时滚动导航条，避免和用户的手动横滑打架 */
let currentLink = null;

/**
 * 把某个导航项滚进导航条的可视范围（横向，只动导航条自己的 scrollLeft）。
 * @param {HTMLElement} link 目标导航项
 */
function revealNavLink(link) {
    const linkRect = link.getBoundingClientRect();
    const navRect = sectionNav.getBoundingClientRect();
    const pad = 8;

    if (linkRect.left < navRect.left + pad) {
        sectionNav.scrollLeft -= navRect.left + pad - linkRect.left;
    } else if (linkRect.right > navRect.right - pad) {
        sectionNav.scrollLeft += linkRect.right - navRect.right + pad;
    }
}

/** 滚动 / 尺寸变化时重算吸顶态与当前位置（一帧一次） */
function updateSectionNav() {
    navFrame = 0;
    if (!sectionNav || !sectionEntries.length) return;
    // 切到其它面板时导航条不可见，不做判断
    if (!sectionNav.offsetParent) {
        sectionNav.classList.remove('is-stuck');
        return;
    }

    const navTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--info-nav-top')) || 0;
    const rect = sectionNav.getBoundingClientRect();
    const stuck = rect.top <= navTop + 1;
    sectionNav.classList.toggle('is-stuck', stuck);

    const current = currentSectionEntry(rect.bottom);
    sectionEntries.forEach((entry) => {
        const on = entry === current;
        // 滚动每帧都会进来，状态没变就不动 DOM
        if (entry.link.classList.contains('is-current') === on) return;
        entry.link.classList.toggle('is-current', on);
        if (on) entry.link.setAttribute('aria-current', 'true');
        else entry.link.removeAttribute('aria-current');
    });

    // 窄屏导航条要横向滚动：当前位置换人时把它滚进可视区
    if (current && current.link !== currentLink) {
        currentLink = current.link;
        revealNavLink(current.link);
    }
}

function scheduleSectionNav() {
    if (navFrame) return;
    navFrame = requestAnimationFrame(updateSectionNav);
}

if (sectionNav && sectionEntries.length) {
    window.addEventListener('scroll', scheduleSectionNav, { passive: true });
    window.addEventListener('resize', () => {
        measureSectionNav();
        scheduleSectionNav();
    });

    // 输入 / 选择只影响完成度，不必每键都量位置
    ['input', 'change'].forEach((type) => {
        formRoot?.addEventListener(type, updateSectionCounts);
    });

    measureSectionNav();
    updateSectionCounts();
    updateSectionNav();
}

/* ─── 清空 / 提交 ─────────────────────────────────────── */
/**
 * 无条件重置「添加」面板（不弹确认）。
 * 只清值、不动 DOM 结构；日期已是普通文本框，随 input 一起清空。
 *
 * @example
 * resetForm(); // 由 handleReset 在用户确认清空后调用
 */
function resetForm(notify = true) {
    if (!formRoot) return;

    // 隐藏字段（如 plate-region）由下面的专门逻辑重置，这里跳过
    formRoot.querySelectorAll('input').forEach((input) => {
        if (input.type !== 'hidden') input.value = '';
    });
    formRoot.querySelectorAll('select').forEach((select) => {
        select.value = '';
    });
    formRoot.querySelectorAll('textarea').forEach((textarea) => {
        textarea.value = '';
    });

    // 地区回到默认值，选项卡高亮与隐藏字段保持一致
    if (plateRegion) plateRegion.value = 'mainland';
    regionTabs.forEach((tab) => {
        tab.classList.toggle('is-active', tab.dataset.region === 'mainland');
    });

    // 匹配下拉内部的选中态一并清空（不派发事件，避免触发一次校验）
    pickers.forEach((picker) => picker.reset());
    vehicleCityPicker?.clear();

    syncBranchInput();

    // 校验结果一并复位，避免清空后还留着绿色的「符合格式要求」
    resetValidation(formRoot);
    // 燃料类型已清空 → 动力系统全部字段恢复可用
    applyPowertrainProfile();
    setHidden(addResult, true);
    if (notify) showMessage('已清空表单', false, { type: 'info' });
}

/**
 * 清空是破坏性操作：已有内容时先确认，空表单直接重置。
 *
 * @example
 * resetAddBtn.addEventListener('click', handleReset);
 */
async function handleReset() {
    if (addGuard.busy) return;
    if (isFormDirty()) {
        const choice = await showConfirm({
            text: '确定清空已填写的内容吗？此操作不可撤销。',
            buttons: ['清空', '取消'],
            button_style: ['variant=danger', ''],
        });
        // showConfirm 返回按钮下标（1 起），只有「清空」才继续
        if (choice !== 1) return;
    }
    resetForm();
}

if (submitAddBtn) submitAddBtn.addEventListener('click', handleSubmit);
if (resetAddBtn) resetAddBtn.addEventListener('click', handleReset);


/* ═══════════════════════════════════════════════════════════════════════════
 * 板块三 · 批量导入
 *
 * 入口：#import-form 面板；对应菜单 data-menu="import"，也可用 ?tab=import 打开。
 * 文件先在浏览器解析和预览，再提交通过校验的记录。
 * 内部顺序：状态与提示 → 渲染（统计 / 问题 / 预览 / 分页 / 按钮）→ 解析入口 →
 *           文件选择 / 拖拽 / 模板下载 / 确认 / 清空。
 * ═══════════════════════════════════════════════════════════════════════════ */

// 批量导入面板的节点集合：resetImport / renderImport* 都从这里取，
// 新增元素时只需在这里补一行
const importEls = {
    drop: $('import-drop'),
    pick: $('import-pick'),
    file: $('import-file'),
    template: $('import-template'),
    stat: $('import-stat'),
    notice: $('import-notice'),
    problems: $('import-problems'),
    preview: $('import-preview'),
    pager: $('import-pager'),
    confirm: $('import-confirm'),
    clear: $('import-clear'),
    result: $('import-result'),
};

/**
 * 导入面板的全部运行时状态。
 * 只在 handleImportFile / 分页 / 清空时改写；渲染函数一律从「状态」读数，
 * 保证「状态 → 视图」单向流动，便于定位问题。
 */
let importGeneration = 0;
const importState = {
    fileName: '',   // 当前文件名，仅用于统计行展示
    encoding: '',   // parseTableFile 识别出的编码，展示用
    records: [],    // 全部数据行（含 valid=false 的行），分页在它之上进行
    errors: [],     // 表头级 + 行级错误；只要有内容就禁用「确认导入」
    page: 1,        // 当前页码，从 1 开始
    totalPages: 1,  // 由 paginate 回写
};

/**
 * 隐藏导入提示条（错误与警告共用一个节点）。
 *
 * @example
 * clearImportNotice(); // resetImport 内部会调用
 */
function clearImportNotice() {
    if (!importEls.notice) return;
    importEls.notice.textContent = '';
    setHidden(importEls.notice, true);
}

/**
 * 显示导入提示条。
 *
 * @param {string} message 文案
 * @param {'warning'|'error'} kind error 用红色样式，其余用警告样式
 * @example
 * setImportNotice('文件是空的，没有可读取的内容。', 'error');
 */
function setImportNotice(message, kind = 'warning') {
    if (!importEls.notice) return;
    importEls.notice.classList.remove('lp-warning', 'lp-invalid');
    importEls.notice.classList.add(kind === 'error' ? 'lp-invalid' : 'lp-warning');
    importEls.notice.textContent = message;
    setHidden(importEls.notice, false);
}

/**
 * 清空整个导入面板：状态复位，并把选择框、统计、问题列表、预览、分页、
 * 结果区和确认按钮都还原成初始态。换文件前也会先调用它，
 * 避免上一次的数据残留到新文件的解析结果里。
 *
 * @example
 * resetImport(); // 换文件前、或点击「清空」时调用
 */
function resetImport() {
    importGeneration += 1;
    importState.fileName = '';
    importState.encoding = '';
    importState.records = [];
    importState.errors = [];
    importState.page = 1;
    importState.totalPages = 1;

    if (importEls.file) importEls.file.value = '';
    if (importEls.stat) {
        importEls.stat.textContent = '';
        setHidden(importEls.stat, true);
    }
    clearImportNotice();
    if (importEls.problems) {
        importEls.problems.replaceChildren();
        setHidden(importEls.problems, true);
    }
    if (importEls.preview) {
        importEls.preview.innerHTML = '';
        setHidden(importEls.preview, true);
    }
    if (importEls.pager) {
        importEls.pager.innerHTML = '';
        setHidden(importEls.pager, true);
    }
    if (importEls.result) {
        importEls.result.classList.add('hidden');
        importEls.result.textContent = '';
    }
    setDisabled(importEls.confirm, true);

}

/**
 * 统计行：总行数 / 可写入行数 / 需修正行数 / 编码 / 文件名。
 *
 * @example
 * renderImportStat(); // 通常由 renderImportAll 统一调用
 */
function renderImportStat() {
    if (!importEls.stat) return;
    if (importState.records.length === 0) {
        importEls.stat.textContent = '';
        setHidden(importEls.stat, true);
        return;
    }
    const total = importState.records.length;
    const valid = importState.records.filter((record) => record.valid).length;
    const invalid = total - valid;
    const parts = [`已读取 ${total} 行`, `${valid} 行可写入`];
    if (invalid > 0) parts.push(`${invalid} 行需修正`);
    if (importState.encoding) parts.push(`编码 ${importState.encoding.toUpperCase()}`);
    if (importState.fileName) parts.push(importState.fileName);
    importEls.stat.textContent = parts.join(' · ');
    setHidden(importEls.stat, false);
}

/**
 * 问题列表：最多展示前 8 条，其余折叠为「…等 N 条」，避免撑爆面板。
 * field === 'header' 表示表头级问题（如缺少必需列），它没有行号，
 * 需要单独分支直接显示原始文案。
 *
 * @example
 * renderImportProblems(); // 最多展示 8 条，其余折叠为「…等 N 条」
 */
function renderImportProblems() {
    if (!importEls.problems) return;
    if (importState.errors.length === 0) {
        importEls.problems.replaceChildren();
        setHidden(importEls.problems, true);
        return;
    }

    const lines = importState.errors.slice(0, 8).map((error) => {
        // 表头错误没有行号，直接显示原文案
        if (error.field === 'header') return error.message;
        return `第 ${error.row} 行：${error.message}`;
    });
    const rest = importState.errors.length - lines.length;

    const strong = document.createElement('strong');
    strong.textContent = `共 ${importState.errors.length} 处问题`;
    const span = document.createElement('span');
    span.className = 'tt-problem-list';
    span.textContent = lines.join('；') + (rest > 0 ? `；…等 ${rest} 条` : '');

    importEls.problems.replaceChildren(strong, span);
    setHidden(importEls.problems, false);
}

/**
 * 预览表格：只渲染当前页的 records，无效行整行标红并在末列显示状态。
 * 所有单元格都经过 cellText/escapeHtml，文件内容不会被当作 HTML 执行。
 *
 * @example
 * renderImportPreview(); // 切换分页后只重渲染预览与分页条
 */
function renderImportPreview() {
    if (!importEls.preview) return;
    if (importState.records.length === 0) {
        importEls.preview.innerHTML = '';
        setHidden(importEls.preview, true);
        if (importEls.pager) {
            importEls.pager.innerHTML = '';
            setHidden(importEls.pager, true);
        }
        return;
    }

    // paginate 会把越界页码夹紧（例如清空后页码仍在旧值上），回写保持一致
    const page = paginate(importState.records, importState.page, IMPORT_PAGE_SIZE);
    importState.page = page.page;
    importState.totalPages = page.totalPages;

    const rows = page.items.map((record) => {
        const classes = ['tt-data-row'];
        if (!record.valid) classes.push('is-invalid');
        const status = record.valid ? '可写入' : '需修正';
        return `<tr class="${classes.join(' ')}">`
            + `<td class="tt-rowno">${record.row}</td>`
            + `<td>${cellText(record.selfNo)}</td>`
            + `<td>${cellText(record.company)}</td>`
            + `<td>${cellText(record.model)}</td>`
            + `<td>${cellText(record.fuelType)}</td>`
            + `<td>${cellText(record.vehicleType)}</td>`
            + `<td class="tt-time">${cellText(formatPlate(record))}</td>`
            + `<td class="tt-state">${status}</td>`
            + '</tr>';
    }).join('');

    importEls.preview.innerHTML = '<table class="tt-import-table"><thead><tr>'
        + PREVIEW_LABELS.map((label) => `<th>${escapeHtml(label)}</th>`).join('')
        + '</tr></thead><tbody>' + rows + '</tbody></table>';
    setHidden(importEls.preview, false);

    renderImportPager(page);
}

/**
 * 分页条：只有一页时不显示。
 * 按钮是 hcw-button + data-page，每次渲染都重新绑定 click——因为 innerHTML
 * 重建后旧节点已被丢弃，无法继续复用之前的监听器。
 *
 * @param {{items: Array, page: number, totalPages: number}} page paginate 的返回值
 * @example
 * renderImportPager({ items, page: 2, totalPages: 5 });
 */
function renderImportPager(page) {
    if (!importEls.pager) return;
    importEls.pager.innerHTML = '';
    if (page.totalPages <= 1) {
        setHidden(importEls.pager, true);
        return;
    }

    // 生成单个分页按钮的 HTML 片段，例如：
    // <hcw-button class="tt-page-btn is-current" data-page="2" primary>2</hcw-button>
    const button = (target, label, current) =>
        `<hcw-button class="tt-page-btn${current ? ' is-current' : ''}" data-page="${target}"`
        + `${current ? ' primary' : ''}>${escapeHtml(label)}</hcw-button>`;

    // 首页不显示「上一页」，末页不显示「下一页」；页码按钮始终全量渲染
    const parts = [];
    if (page.page > 1) parts.push(button(page.page - 1, '上一页', false));
    for (let n = 1; n <= page.totalPages; n += 1) {
        parts.push(button(n, String(n), n === page.page));
    }
    if (page.page < page.totalPages) parts.push(button(page.page + 1, '下一页', false));

    importEls.pager.innerHTML = parts.join('');
    importEls.pager.querySelectorAll('.tt-page-btn').forEach((node) => {
        node.addEventListener('click', () => {
            importState.page = Number(node.getAttribute('data-page')) || 1;
            renderImportPreview();
        });
    });
    setHidden(importEls.pager, false);
}

/**
 * 「确认导入」按钮的启用条件：
 *   - 至少读到一行数据；
 *   - 没有任何校验错误（表头级、行级都算）；
 *   - 至少有一行 valid=true（全部是空行时也要挡住）。
 *
 * 这里是「有错就整体禁用」而不是「只导入合法行」，目的是避免用户在
 * 不知情的情况下漏导数据；点「确认」时还会再校验一次合法行数。
 *
 * @example
 * updateImportConfirm(); // 每次重绘后决定「确认导入」是否可点
 */
function updateImportConfirm() {
    const hasValid = importState.records.some((record) => record.valid);
    const blocked = importState.records.length === 0
        || importState.errors.length > 0
        || !hasValid;
    setDisabled(importEls.confirm, blocked);
}

/**
 * 状态变更后的统一重绘入口；顺序保证统计/问题先于预览与按钮更新。
 *
 * @example
 * renderImportAll(); // 解析完成、异常清理状态后调用
 */
function renderImportAll() {
    renderImportStat();
    renderImportProblems();
    renderImportPreview();
    updateImportConfirm();
}

/**
 * 读取并解析用户选择的文件（点击选择与拖拽共用同一入口）。
 *
 * 流程：resetImport → 解析（识别编码、得到二维数组）→ 定位表头 →
 * 逐行校验 → 写入 importState → 统一渲染 → 按结果给出提示。
 * 任一步失败都会清空状态并说明原因，避免上一次的结果残留。
 *
 * @param {File} file 用户选择的 CSV / XLSX 文件
 * @example
 * importEls.file.addEventListener('change', (event) => {
 *     const file = event.target.files && event.target.files[0];
 *     if (file) handleImportFile(file);
 * });
 */
async function handleImportFile(file) {
    if (!file || importGuard.busy) return;

    resetImport();
    if (file.size > MAX_IMPORT_FILE_BYTES) {
        setImportNotice('请选择不超过 2 MB 的文件', 'error');
        return;
    }
    const generation = importGeneration;
    importState.fileName = file.name || '未命名文件';
    // 解析可能是异步的，先给个占位反馈，避免用户以为没响应
    if (importEls.stat) {
        importEls.stat.textContent = '正在解析…';
        setHidden(importEls.stat, false);
    }

    let encoding = '';
    try {
        const rows = await parseTableFile(file, {
            onEncoding: (value) => { encoding = value || ''; },
            isUsableSheet: isVehicleSheet,
        });

        if (generation !== importGeneration) return;

        // 空文件一般是选错了文件，直接报错，不展示空表格
        if (!Array.isArray(rows) || rows.length === 0) {
            setImportNotice('文件是空的，没有可读取的内容。', 'error');
            if (importEls.stat) setHidden(importEls.stat, true);
            return;
        }

        // 表头不一定在第一行（模板/导出文件前面常有说明行），需要先定位
        const headerIndex = findHeaderRowIndex(rows);
        if (headerIndex < 0) {
            setImportNotice('没有找到表头行：请把第一行写成列名。', 'error');
            if (importEls.stat) setHidden(importEls.stat, true);
            return;
        }

        // 校验结果分两部分：records 含全部行（保留 valid 标记），errors 含表头与行级问题
        const data = await loadVehicleData();
        if (generation !== importGeneration) return;
        const result = validateRows(rows, headerIndex, data.powertrain);
        importState.encoding = encoding;
        importState.records = result.records;
        importState.errors = result.errors;
        importState.page = 1;

        renderImportAll();

        // 有问题行时仍保留预览，让用户能对照标红的行去修正原文件
        if (result.errors.length > 0) {
            setImportNotice('有问题的行已在预览中标红；修正后重新选择文件。', 'warning');
        } else if (result.records.length === 0) {
            setImportNotice('只有表头，没有数据行。', 'warning');
        }
    } catch (err) {
        if (generation !== importGeneration) return;
        // 解析异常（格式不支持、加密 xlsx 等）统一收敛成一条错误提示
        importState.records = [];
        importState.errors = [];
        renderImportAll();
        setImportNotice('解析失败：' + (err && err.message ? err.message : '无法读取文件'), 'error');
        if (importEls.stat) setHidden(importEls.stat, true);
    } finally {
        // 清空 input.value，保证再次选择同一个文件时仍会触发 change
        if (generation === importGeneration && importEls.file) importEls.file.value = '';

    }
}

// 点击自定义的「选择文件」按钮 → 触发隐藏的 file input；
// change 里只取第一个文件，多选场景按单选处理
if (importEls.pick && importEls.file) {
    importEls.pick.addEventListener('click', () => importEls.file.click());
    importEls.file.addEventListener('change', (event) => {
        const file = event.target.files && event.target.files[0];
        if (file) handleImportFile(file);
    });
}

// 拖拽上传：dragover 必须 preventDefault 才能收到 drop；
// is-over 只负责高亮反馈，拖出/放下时都要清掉
if (importEls.drop) {
    importEls.drop.addEventListener('dragover', (event) => {
        event.preventDefault();
        importEls.drop.classList.add('is-over');
    });
    importEls.drop.addEventListener('dragleave', () => {
        importEls.drop.classList.remove('is-over');
    });
    importEls.drop.addEventListener('drop', (event) => {
        event.preventDefault();
        importEls.drop.classList.remove('is-over');
        const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
        if (file) handleImportFile(file);
    });
}

/**
 * 模板下载：把内存里的 CSV 文本包成 Blob 触发下载。
 * 文本前拼 \uFEFF（BOM），否则 Excel 打开中文会乱码；下载后释放 objectURL。
 */
if (importEls.template) {
    importEls.template.addEventListener('click', () => {
        const blob = new Blob(['\uFEFF' + TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = TEMPLATE_FILENAME;
        // 部分浏览器要求链接在文档中才会触发下载，点击后立即移除
        document.body.appendChild(link);
        link.click();
        link.remove();
        // 放到下一轮事件循环再释放，避免下载尚未开始 URL 就被回收
        setTimeout(() => URL.revokeObjectURL(url), 0);
        showMessage('模板已开始下载', false, { type: 'info' });
    });
}

function showImportResult(message, kind) {
    if (!importEls.result) return;
    importEls.result.classList.remove('success', 'error', 'info');
    importEls.result.classList.add(kind);
    importEls.result.textContent = message;
    setHidden(importEls.result, false);
}

importEls.confirm?.addEventListener('click', async () => {
    if (importGuard.busy || importEls.confirm.hasAttribute('disabled') || importState.errors.length) return;
    if (!(await requireLoginForWrite())) return;
    const rows = importState.records;
    if (!rows.length || rows.length > MAX_IMPORT_ROWS) return;
    const items = rows.map(({ row, valid, ...record }) => record);
    void importGuard.run(async () => {
        setHidden(importEls.result, true);
        try {
            const { ids } = await vehicleRequest(null, 'POST', { items });
            resetImport();
            showImportResult('已提交 ' + ids.length + ' 条车辆记录，审核通过后可查询。车辆 ID：' + ids.join('、'), 'success');
        } catch (error) {
            const row = rows[error.index]?.row;
            showImportResult((row ? '第 ' + row + ' 行：' : '') + error.message, 'error');
        }
    }, importEls.confirm).finally(updateImportConfirm);
});

// 清空导入面板；重置后提示一次，让用户确认操作已生效
if (importEls.clear) {
    importEls.clear.addEventListener('click', () => {
        if (importGuard.busy) return;
        resetImport();
        showMessage('已清空导入面板', false, { type: 'info' });
    });
}

/* ─── 返回 / 离开提醒 ───────────────────────────────────── */

// 页面级节点：与三个面板无关，单独放在本段
const backBtn = $('back-btn');

/** 同站返回保留来路的路径和条件，直达或外站来路统一回首页。 */
function goBack() {
    const ref = document.referrer ? new URL(document.referrer) : null;
    const sameVehiclePage = ref && ['/information', '/information.html', window.location.pathname].includes(ref.pathname);
    const target = ref?.origin === window.location.origin && !sameVehiclePage ? ref.href : '/';
    window.location.replace(target);
}

/**
 * 表单里是否有需要保留的内容（隐藏字段和默认值不计）。
 *
 * @returns {boolean}
 * @example
 * if (isFormDirty()) { ... }  // handleReset：有内容才弹确认
 * if (!isFormDirty()) return; // beforeunload：没内容就直接放行
 */
function isFormDirty() {
    // 车辆详情可从查询结果打开；隐藏的添加表单内容不应拦截详情导航。
    if (!formRoot || panels.add.hidden || panels.add.classList.contains('hidden')) return false;
    // 隐藏字段不参与「脏」判断；select 的占位项 value 为空串，同样视为未填
    return Array.from(formRoot.querySelectorAll('input, select, textarea')).some((field) => {
        if (field.type === 'hidden') return false;
        return (field.value || '').trim() !== '';
    });
}

if (backBtn) backBtn.addEventListener('click', goBack);

// 填了内容后刷新 / 关闭 / 从抽屉跳转时，由浏览器给出离开确认。
// 现代浏览器会忽略自定义文案，只显示通用提示，但仍需 preventDefault
// 并把 returnValue 置空才会触发。
window.addEventListener('beforeunload', (event) => {
    if (!isFormDirty()) return;
    event.preventDefault();
    event.returnValue = '';
});

/* ─── 初始化 ─────────────────────────────────────────── */
// 初始状态：分公司输入不可用，导入确认按钮不可用
syncBranchInput();
setDisabled(importEls.confirm, true);

// 候选数据异步加载，不阻塞首屏；失败时输入框仍可正常使用
initPickers();

// 深链优先打开含锚点的录入面板，其他情况按公开分区参数恢复。
function syncPanelFromLocation() {
    let target = null;
    try {
        target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
    } catch {
        // 忽略无法解码的锚点。
    }
    if (target && formRoot?.contains(target)) {
        switchPanel('add');
        requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
        return;
    }
    const tab = new URLSearchParams(window.location.search).get('tab');
    switchPanel(tab === 'add' || tab === 'import' ? tab : 'search');
}
window.addEventListener('hashchange', syncPanelFromLocation);
syncPanelFromLocation();
restoreSearch();
