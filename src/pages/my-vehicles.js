import { vehicleRequest } from '/lib/vehicle-api.mjs';

const $ = (id) => document.getElementById(id);
const loading = $('my-vehicles-loading');
const empty = $('my-vehicles-empty');
const error = $('my-vehicles-error');
const list = $('my-vehicles-list');
const moreButton = $('my-vehicles-more');
const reports = $('my-vehicle-reports');
const CACHE_KEY = 'my_vehicles_cache';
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
  article.append(heading, metadata, footer);
  return article;
}

function renderItems() {
  list.replaceChildren(...items.map(card));
  setHidden(empty, items.length > 0 || Boolean(cursor));
  if (!items.length && !cursor) setHidden(empty, false);
  setHidden(moreButton, !cursor);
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
    const heading = makeText('strong', '', `车辆 ID ${report.vehicleId || '—'} · ${report.status === 'resolved' ? '已处理' : '待处理'}`);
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
    if (more && cursor) params.set('after', cursor);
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
    setHidden(loading, true);
    return true;
  } catch { return false; }
}

moreButton.addEventListener('click', () => { void load({ more: true }); });
$('my-vehicles-refresh')?.addEventListener('click', () => {
  sessionStorage.removeItem(CACHE_KEY);
  void start(true);
});

async function start(refresh = false) {
  setHidden(loading, false);
  renderSkeleton();
  try {
    const response = await fetch('/api/profile', { credentials: 'include' });
    if (!response.ok) throw new Error(response.status === 401 ? '请先登录后查看我的车辆' : '获取账户信息失败');
    const profile = await response.json();
    const user = profile.user || profile;
    ownerEmail = String(user.email || '').trim();
    if (!ownerEmail) throw new Error('无法获取当前账户信息，请重新登录');
    if (refresh || !restoreCache()) await load({ refresh });
  } catch (err) {
    list.replaceChildren();
    reports.textContent = '登录后可查看本人提交的车辆反馈';
    error.textContent = err.message || '加载车辆记录失败';
    setHidden(error, false);
    setHidden(loading, true);
  }
}

void start();
