const state = document.getElementById('remindersState');
const list = document.getElementById('remindersList');

function text(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value == null ? '' : String(value);
  return element;
}

function render(item) {
  const card = document.createElement('article');
  card.className = 'reminder-card';
  const heading = item.type === 'timetable'
    ? [item.city, item.way, item.start, item.end].filter(Boolean).join(' · ') || `时刻表 ${item.timetableId}`
    : [item.city, item.company, item.model].filter(Boolean).join(' · ') || `车辆 ${item.vehicleId}`;
  card.append(text('h2', 'reminder-title', heading));
  card.append(text('p', 'reminder-kind', item.type === 'timetable' ? '时刻表反馈 · 管理员退回' : '车辆信息反馈 · 待处理'));
  card.append(text('p', 'reminder-content', item.content || '（无反馈内容）'));
  if (item.resolveNote) card.append(text('p', 'reminder-note', `管理员留言：${item.resolveNote}`));
  card.append(text('time', 'reminder-time', item.writeTime || ''));
  const link = document.createElement('a');
  link.className = 'reminder-link';
  link.href = item.type === 'timetable'
    ? `/timetable-detail.html?id=${encodeURIComponent(item.timetableId)}&from=mine`
    : `/information-detail.html?id=${encodeURIComponent(item.vehicleId)}`;
  link.textContent = item.type === 'timetable' ? '查看时刻表详情 →' : '查看车辆详情 →';
  card.append(link);
  return card;
}

async function load() {
  state.textContent = '正在加载提醒…';
  list.replaceChildren();
  try {
    const response = await fetch('/api/reminders', { credentials: 'include', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || '提醒加载失败');
    const items = Array.isArray(data.reminders) ? data.reminders : [];
    list.replaceChildren(...items.map(render));
    state.textContent = items.length ? `共 ${items.length} 条提醒` : '目前没有待查看的提醒';
    if (data.warnings?.length) state.textContent += `（${data.warnings.join('；')}）`;
  } catch (error) {
    state.textContent = error.message || '提醒加载失败，请稍后重试';
  }
}

document.getElementById('backBtn')?.addEventListener('click', () => { window.location.href = '/index.html'; });
document.getElementById('remindersRefresh')?.addEventListener('click', load);
void load();
