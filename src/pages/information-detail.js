import { vehicleRequest } from '/lib/vehicle-api.mjs';
import { FIELD_LABELS, isVehicleId } from '/lib/vehicle-record.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const id = params.get('id');
const state = $('vehicle-detail-state');
const status = $('vehicle-detail-status');
const content = $('vehicle-detail-content');
const retry = $('vehicle-detail-retry');

if (params.get('from') === 'search' && document.referrer) {
    const ref = new URL(document.referrer);
    if (ref.origin === window.location.origin && ['/information', '/information.html'].includes(ref.pathname)) {
        document.querySelectorAll('[data-vehicle-back]').forEach((link) => {
            link.addEventListener('click', (event) => {
                if (history.length <= 1 || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                history.back();
            });
        });
    }
}

function showState(message, canRetry = false) {
    status.textContent = message;
    retry.hidden = !canRetry;
}

function renderFields(list, record, fields) {
    list.replaceChildren(...fields.map((field) => {
        const pair = document.createElement('div');
        pair.className = 'detail-info-item';
        const term = document.createElement('dt');
        term.className = 'detail-label';
        term.textContent = FIELD_LABELS[field] ?? '车牌号';
        const value = document.createElement('dd');
        value.className = 'detail-value';
        value.textContent = record[field] || (field === 'plate' ? '未公开' : '—');
        pair.append(term, value);
        return pair;
    }));
}

async function loadDetail() {
    if (!id) return showState('链接缺少车辆 ID。');
    if (!isVehicleId(id)) return showState('车辆 ID 应为 12 位数字。');
    showState('正在加载车辆详情…');
    try {
        const { items } = await vehicleRequest(new URLSearchParams({ id }));
        const record = items.find((item) => item?.id === id);
        if (!record) return showState('未找到可公开查看的车辆。');
        $('vehicle-detail-title').textContent = record.model || '车型未提供';
        $('vehicle-detail-id').textContent = '车辆 ID ' + id;
        renderFields($('vehicle-operation-fields'), record, ['company', 'branch', 'selfNo', 'operationStatus']);
        renderFields($('vehicle-spec-fields'), record, ['plate', 'fuelType', 'vehicleType']);
        state.hidden = true;
        content.hidden = false;
    } catch {
        showState('暂时无法加载车辆详情，请重试。', true);
    }
}

retry.addEventListener('click', loadDetail);
void loadDetail();
