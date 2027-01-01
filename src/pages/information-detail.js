import { vehicleRequest } from '/lib/vehicle-api.mjs';
import { showPrompt } from '/lib/ui/popup.mjs';
import { showMessage } from '/lib/ui/message.mjs';
import { DATE_FIELDS, FIELD_LABELS, halfWidth, isVehicleId } from '/lib/vehicle-record.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const id = halfWidth(params.get('id') ?? '').trim();
const state = $('vehicle-detail-state');
const status = $('vehicle-detail-status');
const content = $('vehicle-detail-content');
const retry = $('vehicle-detail-retry');
let reportButtonBound = false;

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

const DETAIL_SECTIONS = [
    ['基本车辆信息', ['company', 'branch', 'selfNo', 'model', 'operationStatus', 'fuelType', 'vehicleType', 'vin', 'factoryNo']],
    ['车牌号信息', ['plate', 'plateRegion', 'platePrefix', 'plateSuffix']],
    ['动力系统', ['engine', 'motor', 'battery', 'transmission']],
    ['车身底盘', ['axle', 'chassis', 'tire', 'suspension', 'step']],
    ['其他系统', ['airConditioner', 'door']],
    ['日期信息', DATE_FIELDS],
    ['备注', ['remark']],
];
const PLATE_REGION_LABELS = { mainland: '中国大陆', hk: '中国香港' };

function renderFields(record) {
    const template = $('vehicle-detail-section');
    const sections = DETAIL_SECTIONS.map(([title, fields], index) => {
        const section = template.content.firstElementChild.cloneNode(true);
        const heading = section.querySelector('h2');
        heading.id = 'vehicle-detail-heading-' + index;
        heading.textContent = title;
        section.setAttribute('aria-labelledby', heading.id);
        const list = section.querySelector('dl');
        for (const field of fields) {
            const pair = document.createElement('div');
            pair.className = field === 'remark' ? 'detail-info-item vehicle-detail-remark full-width' : 'detail-info-item';
            const term = document.createElement('dt');
            term.className = 'detail-label';
            term.textContent = FIELD_LABELS[field] ?? '车牌号';
            const value = document.createElement('dd');
            value.className = 'detail-value';
            const stored = record[field];
            const display = field === 'plateRegion' ? (PLATE_REGION_LABELS[stored] ?? stored) : stored;
            if (field === 'battery' && display) {
                value.classList.add('vehicle-storage-devices');
                String(display).split('+').map((item) => item.trim()).filter(Boolean).forEach((item, itemIndex) => {
                    if (itemIndex) value.append(document.createTextNode(' + '));
                    const chip = document.createElement('span');
                    chip.className = 'vehicle-storage-device';
                    chip.textContent = item;
                    value.append(chip);
                });
            } else {
                value.textContent = display || '—';
            }
            pair.append(term, value);
            list.append(pair);
        }
        return section;
    });
    template.after(...sections);
}

async function loadDetail() {
    if (!id) return showState('链接缺少车辆 ID。');
    if (!isVehicleId(id)) return showState('车辆 ID 应为 12 位数字。');
    showState('正在加载车辆详情…');
    try {
        const { items } = await vehicleRequest(new URLSearchParams({ id, detail: '1' }));
        const record = items.find((item) => item?.id === id);
        if (!record) return showState('未找到可公开查看的车辆。');
        $('vehicle-detail-title').textContent = record.model || '车型未提供';
        $('vehicle-detail-id').textContent = '车辆 ID ' + id;
        renderFields(record);
        if (!reportButtonBound) $('vehicle-report-button').addEventListener('click', async () => {
            const button = $('vehicle-report-button');
            const reportStatus = $('vehicle-report-status');
            const content = await showPrompt({
                title: '报告车辆信息问题',
                text: '请描述需要修正的车辆资料，提交后管理员会核查。',
                label: '问题描述',
                buttons: ['提交反馈', '取消'],
                button_style: ['primary', ''],
                input_is_area: true,
                input_attrs: { placeholder: '最多 500 字', maxlength: 500, rows: 5 },
            });
            if (!content?.trim()) return;
            button.setAttribute('disabled', '');
            try {
                const response = await fetch('/api/vehicle-report', {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ id, content: content.trim() }),
                });
                const data = await response.json().catch(() => ({}));
                if (response.ok) {
                    reportStatus.textContent = '反馈已提交，感谢您的帮助。';
                    showMessage('反馈已提交，感谢您的帮助。', false);
                } else {
                    reportStatus.textContent = data.message || data.error || '反馈提交失败';
                    showMessage(reportStatus.textContent, true);
                }
            } catch {
                reportStatus.textContent = '网络错误，反馈未提交。';
            } finally {
                reportStatus.hidden = false;
                button.removeAttribute('disabled');
            }
        });
        reportButtonBound = true;
        state.hidden = true;
        content.hidden = false;
    } catch {
        showState('暂时无法加载车辆详情，请重试。', true);
    }
}

retry.addEventListener('click', loadDetail);
void loadDetail();
