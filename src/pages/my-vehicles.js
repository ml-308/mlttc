import { vehicleRequest } from '/lib/vehicle-api.mjs';

const status = document.getElementById('my-vehicles-status');
const list = document.getElementById('my-vehicles-list');
const reports = document.getElementById('my-vehicle-reports');

document.getElementById('backBtn')?.addEventListener('click', () => {
  window.location.href = '/account.html';
});

function card(item) {
  const article = document.createElement('article');
  article.className = 'vehicle-result';
  const title = document.createElement('h2');
  title.textContent = [item.company, item.model].filter(Boolean).join(' · ') || '车辆信息';
  const plate = document.createElement('p');
  plate.textContent = `车牌：${item.plate || '未提供'}　自编号：${item.selfNo || '未提供'}`;
  const state = document.createElement('p');
  state.textContent = item.pass === 1 ? `已通过${item.passTime ? ' · ' + item.passTime : ''}` : item.pass === -1 ? '已驳回：请核对资料后重新提交' : '待审核';
  const id = document.createElement('p');
  id.textContent = `车辆 ID：${item.id}`;
  article.append(title, plate, state, id);
  return article;
}

async function load() {
  try {
    const data = await vehicleRequest(new URLSearchParams({ scope: 'mine' }));
    list.replaceChildren(...data.items.map(card));
    status.textContent = data.items.length ? `共 ${data.items.length} 条车辆记录` : '暂无本人提交的车辆记录';
    reports.replaceChildren();
    for (const report of data.reports || []) {
      const item = document.createElement('p');
      item.textContent = `车辆反馈 ${report.vehicleId} · ${report.status === 'resolved' ? '已处理' : '待处理'} · ${report.content}`;
      reports.append(item);
    }
    if (!reports.childElementCount) reports.textContent = '暂无车辆反馈';
  } catch (error) {
    status.textContent = error.message || '加载失败，请重新登录后重试';
  }
}
void load();
