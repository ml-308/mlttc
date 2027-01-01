import { vehicleRequest } from '/lib/vehicle-api.mjs';
import { showConfirm } from '/lib/ui/popup.mjs';
import { showMessage } from '/lib/ui/message.mjs';
import { FIELD_LABELS, VEHICLE_FIELDS, REQUIRED_FIELDS, validateVehicle } from '/lib/vehicle-record.mjs';
import { fieldItems, loadVehicleData } from '/lib/data/vehicle-data.mjs';
import { attachMatchPicker } from '/lib/data/match-picker.mjs';

const $ = (id) => document.getElementById(id);
const loading = $('my-vehicles-loading');
const empty = $('my-vehicles-empty');
const error = $('my-vehicles-error');
const list = $('my-vehicles-list');
const moreButton = $('my-vehicles-more');
const reports = $('my-vehicle-reports');
const editCard = $('vehicle-edit-card');
const editForm = $('vehicle-edit-form');
const editStatus = $('vehicle-edit-status');
const editSubmit = $('vehicle-edit-submit');
let editingId = null;
let powertrainConfig = null;
let vehicleData = null;
let storageDevicePicker = null;
const CACHE_KEY = 'my_vehicles_cache_v2';
let cursor = null;
let controller = null;
let loadingMore = false;
let items = [];
let reportItems = [];
let ownerEmail = '';

$('backBtn')?.addEventListener('click', () => { window.location.href = '/account.html'; });

function isRejected(item) { return Number(item?.pass) === -1; }
function level(item) { return isRejected(item) ? 2 : Number(item?.pass) === 1 ? 0 : 1; }

function setHidden(node, hidden) {
  if (!node) return;
  node.classList.toggle('hidden', hidden);
  node.hidden = hidden;
}

function makeText(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = text == null ? '' : String(text);
  return node;
}

function statusText(item) {
  if (isRejected(item)) return '已驳回';
  return Number(item.pass) === 1 ? '已通过' : '待审核';
}

function card(item, index) {
  const article = document.createElement('article');
  article.className = 'vehicle-result';
  article.style.animationDelay = `${index * 0.04}s`;

  const heading = document.createElement('div');
  heading.className = 'vehicle-result-heading';
  heading.append(
    makeText('h3', '', item.model || '车型未提供'),
    makeText('p', '', [item.company, item.branch].filter(Boolean).join(' · '))
  );
  const metadata = document.createElement('dl');
  for (const [label, value] of [
    ['车牌', item.plate], ['自编号', item.selfNo], ['VIN', item.vin],
    ['提交时间', item.writeTime], ['审核时间', item.passTime],
  ]) {
    if (!value) continue;
    const pair = document.createElement('div');
    pair.append(makeText('dt', '', label), makeText('dd', '', value));
    metadata.append(pair);
  }
  const footer = document.createElement('div');
  footer.className = 'vehicle-result-footer';
  const id = makeText('span', '', `ID ${item.id}`);
  const state = makeText('span', 'vehicle-owner-status', statusText(item));
  state.dataset.status = isRejected(item) ? 'rejected' : Number(item.pass) === 1 ? 'approved' : 'pending';
  footer.append(id, state);
  const relatedReports = reportItems.filter((report) => String(report.vehicleId) === String(item.id));
  const unresolvedAuthorReport = relatedReports.find((report) => ['author-action', 'author-resubmitted'].includes(report.workflowStatus));
  if (unresolvedAuthorReport) {
    state.textContent = '数据有误';
    state.dataset.status = 'rejected';
  }
  const feedback = document.createElement('div');
  feedback.className = 'vehicle-owner-feedback';
  if (relatedReports.length) {
    feedback.append(makeText('strong', '', '车辆问题反馈'));
    for (const report of relatedReports) {
      const reportItem = document.createElement('div');
      reportItem.className = 'vehicle-owner-feedback-item';
      const workflowLabels = {
        'pending-review': '待管理员初审',
        'author-action': '待你修改',
        'author-resubmitted': '已提交，待管理员复核',
        completed: '问题已修正并上线',
        dismissed: '反馈未采纳',
      };
      const workflowStatus = workflowLabels[report.workflowStatus] || (report.status === 'resolved' ? '已处理' : '待处理');
      const reportStatus = makeText('span', 'vehicle-owner-feedback-status', workflowStatus);
      reportStatus.dataset.status = report.workflowStatus || (report.status === 'resolved' ? 'resolved' : 'open');
      reportItem.append(
        reportStatus,
        makeText('p', '', report.content || ''),
        makeText('small', '', report.writeTime || '')
      );
      if (report.workflowStatus === 'author-action') {
        reportItem.append(makeText('p', 'vehicle-report-result-hint', '请修改此车辆并重新提交审核；反馈仍待管理员复核。'));
      } else if (report.workflowStatus === 'author-resubmitted') {
        reportItem.append(makeText('p', 'vehicle-report-result-hint', '车辆修改已提交，等待管理员复核后才会重新上线。'));
      } else if (['completed', 'dismissed'].includes(report.workflowStatus)) {
        const decision = report.workflowStatus === 'completed' ? '问题已修正并上线' : '反馈未采纳';
        reportItem.append(makeText('strong', 'vehicle-report-result', `管理员审核结果：${decision}`));
        if (report.resolveNote) reportItem.append(makeText('p', 'vehicle-report-result-note', `管理员说明：${report.resolveNote}`));
      }
      feedback.append(reportItem);
    }
  }
  const actions = document.createElement('div');
  actions.className = 'result-item-actions vehicle-owner-actions';
  const editButton = document.createElement('hcw-button');
  editButton.setAttribute('flat', '');
  editButton.textContent = '修改车辆';
  const deleteButton = document.createElement('hcw-button');
  deleteButton.setAttribute('flat', '');
  deleteButton.style.color = 'var(--danger)';
  deleteButton.textContent = '删除';
  actions.append(editButton, deleteButton);
  editButton.addEventListener('click', () => openEditor(item));
  deleteButton.addEventListener('click', () => removeVehicle(item));
  article.append(heading, metadata, footer);
  if (unresolvedAuthorReport) {
    article.append(makeText('p', 'vehicle-data-error-summary', `数据有误：${unresolvedAuthorReport.content || '请核对管理员反馈详情。'}`));
  }
  if (relatedReports.length) article.append(feedback);
  article.append(actions);
  return article;
}

function renderItems() {
  list.replaceChildren(...items.map(card));
  setHidden(empty, items.length > 0 || Boolean(cursor));
  if (!items.length && !cursor) setHidden(empty, false);
  setHidden(moreButton, !cursor);
}

function fieldControl(field, value) {
  const wrapper = document.createElement('div');
  wrapper.className = 'form-group' + (field === 'remark' || field === 'vin' ? ' full-width' : '');
  const label = document.createElement('label');
  const id = 'vehicle-edit-' + field;
  label.htmlFor = id;
  label.textContent = FIELD_LABELS[field] + (REQUIRED_FIELDS.includes(field) ? ' *' : '');
  let input;
  if (field === 'remark') {
    input = document.createElement('textarea');
  } else {
    input = document.createElement('input');
    input.type = 'text';
  }
  input.id = id;
  input.name = field;
  input.value = field === 'battery' && value ? `${value}+` : value ?? '';
  input.maxLength = field === 'remark' ? 500 : field === 'vin' ? 17 : field === 'battery' ? 254 : 100;
  input.setAttribute('hcw-input', '');
  input.autocomplete = 'off';
  wrapper.append(label, input);
  return wrapper;
}

function syncEditPowertrain() {
  if (!powertrainConfig) return;
  const profileKey = powertrainConfig.byFuel?.[editForm.elements.namedItem('fuelType')?.value] || 'any';
  const allowed = powertrainConfig.profiles?.[profileKey]?.fields;
  if (!Array.isArray(allowed)) return;
  for (const field of ['engine', 'motor', 'battery']) {
    const input = editForm.elements.namedItem(field);
    if (!input) continue;
    const enabled = allowed.includes(field);
    input.disabled = !enabled;
    if (field === 'battery' && storageDevicePicker) storageDevicePicker.setItems(fieldItems(vehicleData, 'battery'));
    if (!enabled) {
      if (field === 'battery' && storageDevicePicker) storageDevicePicker.reset();
      else input.value = '';
    }
  }
}

function collectEditRecord() {
  return Object.fromEntries(VEHICLE_FIELDS.map((field) => {
    let value = editForm.elements.namedItem(field)?.value ?? null;
    if (field === 'battery' && value != null) value = String(value).replace(/\++$/, '');
    return [field, value];
  }));
}

function openEditor(item) {
  editingId = item.id;
  storageDevicePicker?.destroy();
  storageDevicePicker = null;
  editForm.replaceChildren(...VEHICLE_FIELDS.map((field) => fieldControl(field, item[field])));
  const storageInput = editForm.elements.namedItem('battery');
  if (storageInput) {
    storageDevicePicker = attachMatchPicker(storageInput, {
      items: fieldItems(vehicleData, 'battery'),
      multi: true,
      separator: '+',
      maxSelections: 5,
      onInvalid: (message) => { editStatus.textContent = message; },
    });
  }
  const fuel = editForm.elements.namedItem('fuelType');
  fuel?.addEventListener('input', () => syncEditPowertrain());
  syncEditPowertrain();
  editStatus.textContent = '';
  setHidden(editCard, false);
  editCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function removeVehicle(item) {
  const confirmed = await showConfirm({
    text: `确定删除车辆 ${item.id}（${item.model || '未填写车型'}）吗？此操作不可恢复。`,
    buttons: ['确定删除', '取消'],
    button_style: ['variant=danger', 'tp'],
  });
  if (!confirmed) return;
  try {
    await vehicleRequest(null, 'DELETE', { id: item.id });
    items = items.filter((entry) => entry.id !== item.id);
    sessionStorage.removeItem(CACHE_KEY);
    renderItems();
    showMessage('车辆记录已删除', false);
  } catch (err) {
    showMessage(err.message || '删除失败', true);
  }
}

async function submitEdit() {
  if (!editingId || editSubmit.disabled) return;
  const { record, errors } = validateVehicle(collectEditRecord(), powertrainConfig);
  if (errors.length) {
    editStatus.textContent = errors[0].message;
    editForm.elements.namedItem(errors[0].field)?.focus();
    return;
  }
  const confirmed = await showConfirm({
    text: `确认修改车辆 ${editingId} 并重新提交审核吗？审核通过后才会重新公开。`,
    buttons: ['确认提交', '继续修改'],
    button_style: ['variant=success', 'tp'],
  });
  if (!confirmed) return;
  editSubmit.disabled = true;
  editStatus.textContent = '正在提交修改…';
  try {
    await vehicleRequest(null, 'PUT', { id: editingId, item: record });
    items = items.map((item) => item.id === editingId
      ? { ...item, ...record, pass: 0, passTime: null, writeTime: new Date().toISOString() }
      : item);
    items.sort((a, b) => level(b) - level(a));
    sessionStorage.removeItem(CACHE_KEY);
    renderItems();
    setHidden(editCard, true);
    editingId = null;
    showMessage('修改已提交，等待审核', false);
  } catch (err) {
    editStatus.textContent = err.message || '修改提交失败';
  } finally {
    editSubmit.disabled = false;
  }
}

function renderReports() {
  if (!reportItems.length) {
    reports.textContent = '暂无车辆反馈';
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const report of reportItems) {
    const article = document.createElement('article');
    article.className = 'vehicle-report-item';
    const reportLabels = {
      'pending-review': '待管理员初审',
      'author-action': '待你修改',
      'author-resubmitted': '已提交，待管理员复核',
      completed: '问题已修正并上线',
      dismissed: '反馈未采纳',
    };
    const reportState = reportLabels[report.workflowStatus] || (report.status === 'resolved' ? '已处理' : '待处理');
    const heading = makeText('strong', '', `车辆 ID ${report.vehicleId || '—'} · ${reportState}`);
    const content = makeText('p', '', report.content || '');
    const date = makeText('small', '', report.writeTime || '');
    article.append(heading, content, date);
    fragment.append(article);
  }
  reports.replaceChildren(fragment);
}

function renderSkeleton() {
  list.replaceChildren();
  for (let index = 0; index < 3; index += 1) {
    const skeleton = document.createElement('div');
    skeleton.className = 'sk-card sk-list';
    skeleton.setAttribute('aria-hidden', 'true');
    for (let row = 0; row < 3; row += 1) {
      const line = document.createElement('div');
      line.className = row === 2 ? 'sk sk-block' : 'sk sk-line';
      skeleton.append(line);
    }
    list.append(skeleton);
  }
}

async function load({ refresh = false, more = false } = {}) {
  if (loadingMore) return;
  controller?.abort();
  controller = new AbortController();
  const activeController = controller;
  loadingMore = true;
  setHidden(error, true);
  setHidden(empty, true);
  if (!more) {
    setHidden(loading, false);
    renderSkeleton();
  }
  moreButton.disabled = true;
  try {
    const params = new URLSearchParams({ scope: 'mine' });
    const requestedId = new URLSearchParams(window.location.search).get('edit');
    if (!more && requestedId) params.set('id', requestedId);
    else if (more && cursor) params.set('after', cursor);
    else if (more) return;
    const data = await vehicleRequest(params, 'GET', null, activeController.signal);
    if (activeController.signal.aborted) return;
    const nextItems = Array.isArray(data.items) ? data.items : [];
    if (more) items = items.concat(nextItems);
    else items = nextItems;
    cursor = data.next || null;
    if (!more) reportItems = Array.isArray(data.reports) ? data.reports : [];
    items.sort((a, b) => level(b) - level(a));
    renderItems();
    renderReports();
    if (!more) openRequestedEditor();
    if (!more) {
      try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ email: ownerEmail, items, cursor, reports: reportItems })); } catch {}
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    if (more) {
      error.textContent = err.message || '加载更多失败';
      setHidden(error, false);
    } else {
      list.replaceChildren();
      error.textContent = err.message || '加载车辆记录失败，请重新登录后重试';
      setHidden(error, false);
    }
  } finally {
    if (controller === activeController) controller = null;
    loadingMore = false;
    setHidden(loading, true);
    moreButton.disabled = false;
    if (refresh) moreButton.textContent = '加载更多';
  }
}

function restoreCache() {
  try {
    const cache = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
    if (!cache || cache.email !== ownerEmail || !Array.isArray(cache.items)) return false;
    items = cache.items;
    cursor = cache.cursor || null;
    reportItems = Array.isArray(cache.reports) ? cache.reports : [];
    items.sort((a, b) => level(b) - level(a));
    renderItems();
    renderReports();
    openRequestedEditor();
    setHidden(loading, true);
    return true;
  } catch { return false; }
}

moreButton.addEventListener('click', () => { void load({ more: true }); });
editSubmit.addEventListener('click', (event) => { event.preventDefault(); void submitEdit(); });
$('vehicle-edit-cancel')?.addEventListener('click', () => {
  editingId = null;
  setHidden(editCard, true);
});
editForm.addEventListener('submit', (event) => { event.preventDefault(); void submitEdit(); });
editForm.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.isComposing || event.target instanceof HTMLTextAreaElement) return;
  event.preventDefault();
  void submitEdit();
});
$('my-vehicles-refresh')?.addEventListener('click', () => {
  sessionStorage.removeItem(CACHE_KEY);
  void start(true);
});

function openRequestedEditor() {
  const requestedId = new URLSearchParams(window.location.search).get('edit');
  if (!requestedId) return;
  const item = items.find((vehicle) => String(vehicle.id) === requestedId);
  if (item) {
    openEditor(item);
    window.history.replaceState({}, '', '/my-vehicles.html');
  }
}

async function start(refresh = false) {
  try {
    const data = await loadVehicleData();
    vehicleData = data;
    powertrainConfig = data.powertrain || null;
  } catch {
    powertrainConfig = null;
  }
  setHidden(loading, false);
  renderSkeleton();
  try {
    const response = await fetch('/api/profile', { credentials: 'include' });
    if (!response.ok) throw new Error(response.status === 401 ? '请先登录后查看我的车辆' : '获取账户信息失败');
    const profile = await response.json();
    const user = profile.user || profile;
    ownerEmail = String(user.email || '').trim();
    if (!ownerEmail) throw new Error('无法获取当前账户信息，请重新登录');
    const hasRequestedEdit = Boolean(new URLSearchParams(window.location.search).get('edit'));
    if (refresh || hasRequestedEdit || !restoreCache()) await load({ refresh: true });
  } catch (err) {
    list.replaceChildren();
    reports.textContent = '登录后可查看本人提交的车辆反馈';
    error.textContent = err.message || '加载车辆记录失败';
    setHidden(error, false);
    setHidden(loading, true);
  }
}

void start();
