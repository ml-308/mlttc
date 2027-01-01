const state = document.getElementById('remindersState');
const list = document.getElementById('remindersList');
const resultsState = document.getElementById('resultsState');
const resultsList = document.getElementById('resultsList');
const resultsMore = document.getElementById('resultsMore');
let resultCursors = { timetable: null, vehicle: null };
let resultHasMore = { timetable: true, vehicle: true };
let resultBusy = false;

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
  const kind = item.type === 'timetable' ? '时刻表反馈' : '车辆信息反馈';
  const authorWaiting = item.type === 'timetable'
    ? item.resolution === 'author-resubmitted'
    : item.workflowStatus === 'author-resubmitted';
  card.append(text('p', 'reminder-kind', authorWaiting ? `${kind} · 已提交，待管理员复核` : `${kind} · 待你修改`));
  card.append(text('p', 'reminder-content', item.content || '（无反馈内容）'));
  if (item.resolveNote) card.append(text('p', 'reminder-note', `管理员说明：${item.resolveNote}`));
  if (authorWaiting) card.append(text('p', 'reminder-result-hint', '已重新提交，等待管理员复核；通过前资料不会重新上线。'));
  card.append(text('time', 'reminder-time', item.writeTime || ''));
  const link = document.createElement('a');
  link.className = 'reminder-link';
  link.href = item.type === 'timetable'
    ? `/timetable-result.html?id=${encodeURIComponent(item.timetableId)}`
    : `/my-vehicles.html?edit=${encodeURIComponent(item.vehicleId)}`;
  link.textContent = item.type === 'timetable' ? '立即修改时刻表 →' : '立即修改车辆 →';
  card.append(link);
  return card;
}

function renderTimeline(item, type) {
  const resolution = item.resolution || '';
  const workflow = item.workflowStatus || '';
  const isResolved = item.status === 'resolved';
  let current = 1;
  let rejected = false;
  let completed = false;
  if (type === 'timetable') {
    if (isResolved && resolution === 'corrected') { current = 4; completed = true; }
    else if (isResolved && resolution === 'not-actionable') { current = 2; rejected = true; }
    else if (resolution === 'author-resubmitted') current = 4;
    else if (resolution === 'returned') current = 3;
  } else {
    if (isResolved && workflow === 'completed') { current = 4; completed = true; }
    else if (isResolved && workflow === 'dismissed') { current = 2; rejected = true; }
    else if (workflow === 'author-resubmitted') current = 4;
    else if (workflow === 'author-action') current = 3;
  }
  const steps = rejected
    ? ['等待管理员审核', '反馈未采纳']
    : ['等待管理员审核', '管理员核实问题', '等待作者修改', '等待管理员复核'];
  if (completed) steps[3] = '问题已修正并上线';
  const timeline = document.createElement('ol');
  timeline.className = 'report-timeline';
  steps.forEach((label, index) => {
    const li = document.createElement('li');
    const done = index < current - 1 || (index === current - 1 && (completed || rejected));
    const active = index === current - 1 && !completed && !rejected;
    li.className = `report-timeline-step${done ? ' is-done' : ''}${active ? ' is-current' : ''}${index === steps.length - 1 && rejected ? ' is-dismissed' : ''}`;
    li.append(text('span', 'report-timeline-marker', done ? '✓' : String(index + 1)), text('span', 'report-timeline-label', label));
    if (index === 0) li.append(text('time', 'report-timeline-time', item.writeTime || ''));
    if ((completed || rejected) && index === steps.length - 1) li.append(text('time', 'report-timeline-time', item.resolvedTime || ''));
    timeline.append(li);
  });
  return timeline;
}

function renderResult(item, type) {
  const card = document.createElement('article');
  card.className = 'reminder-card';
  const title = type === 'timetable'
    ? [item.city, item.way].filter(Boolean).join(' · ') || `时刻表 ${item.timetableId}`
    : [item.city, item.company, item.model].filter(Boolean).join(' · ') || `车辆 ${item.vehicleId}`;
  const completed = item.status === 'resolved' && (type === 'timetable'
    ? item.resolution === 'corrected'
    : item.workflowStatus === 'completed');
  const dismissed = item.status === 'resolved' && (type === 'timetable'
    ? item.resolution === 'not-actionable'
    : item.workflowStatus === 'dismissed');
  const stageLabel = completed ? '问题已修正并上线' : dismissed ? '反馈未采纳'
    : type === 'timetable'
      ? item.resolution === 'author-resubmitted' ? '等待管理员复核' : item.resolution === 'returned' ? '等待作者修改' : '等待管理员审核'
      : item.workflowStatus === 'author-resubmitted' ? '等待管理员复核' : item.workflowStatus === 'author-action' ? '等待作者修改' : '等待管理员审核';
  const decision = completed ? '问题已修正并上线' : dismissed ? '反馈未采纳' : stageLabel;
  card.append(text('h2', 'reminder-title', title));
  card.append(text('p', 'reminder-kind', `${type === 'timetable' ? '时刻表' : '车辆'}反馈 · ${item.status === 'resolved' ? `管理员审核结果：${decision}` : `当前进度：${stageLabel}`}`));
  card.append(text('p', 'reminder-content', item.content || '（无反馈内容）'));
  card.append(text('p', 'reminder-note', `管理员说明：${item.resolveNote || '未提供说明'}`));
  card.append(renderTimeline(item, type));
  card.append(text('time', 'reminder-time', item.resolvedTime || ''));
  if (completed || dismissed) card.append(text('p', 'reminder-result-hint', completed
    ? '管理员已复核作者提交的修正并恢复上线。'
    : '该反馈未采纳，相关资料未因这条反馈而修改。'));
  const link = document.createElement('a');
  link.className = 'reminder-link';
  link.href = type === 'timetable'
    ? `/timetable-detail.html?id=${encodeURIComponent(item.timetableId)}&from=mine`
    : '/my-vehicles.html';
  link.textContent = type === 'timetable' ? '查看时刻表详情 →' : '查看我的车辆 →';
  card.append(link);
  return card;
}

async function loadResults(more = false) {
  if (resultBusy) return;
  resultBusy = true;
  resultsMore.disabled = true;
  if (!more) {
    resultCursors = { timetable: null, vehicle: null };
    resultHasMore = { timetable: true, vehicle: true };
    resultsList.replaceChildren();
    resultsState.textContent = '正在加载审核结果…';
  }
  try {
    const params = new URLSearchParams({ limit: '20' });
    if (more && resultHasMore.timetable && resultCursors.timetable) params.set('afterTimetable', resultCursors.timetable);
    if (more && !resultHasMore.timetable) params.set('skipTimetable', '1');
    if (more && resultHasMore.vehicle && resultCursors.vehicle) params.set('afterVehicle', resultCursors.vehicle);
    if (more && !resultHasMore.vehicle) params.set('skipVehicle', '1');
    const response = await fetch('/api/my-report-results?' + params, { credentials: 'include', cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || '反馈进度加载失败');
    const timetable = (data.timetableReports || []).map((item) => ({ item, type: 'timetable' }));
    const vehicle = (data.vehicleReports || []).map((item) => ({ item, type: 'vehicle' }));
    const combined = [...timetable, ...vehicle].sort((a, b) => String(b.item.resolvedTime || '').localeCompare(String(a.item.resolvedTime || '')));
    resultsList.append(...combined.map(({ item, type }) => renderResult(item, type)));
    resultCursors = data.next || { timetable: null, vehicle: null };
    resultHasMore = data.hasMore || { timetable: Boolean(resultCursors.timetable), vehicle: Boolean(resultCursors.vehicle) };
    const hasMore = Boolean(resultHasMore.timetable || resultHasMore.vehicle);
    resultsMore.hidden = !hasMore;
    resultsMore.classList.toggle('hidden', !hasMore);
    resultsState.textContent = resultsList.childElementCount ? `已显示 ${resultsList.childElementCount} 条反馈进度` : '暂无反馈记录';
    if (data.warnings?.length) resultsState.textContent += `（${data.warnings.join('；')}）`;
  } catch (error) {
    resultsState.textContent = error.message || '反馈进度加载失败，请重试';
  } finally {
    resultBusy = false;
    resultsMore.disabled = false;
  }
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
  await loadResults(false);
}

document.getElementById('backBtn')?.addEventListener('click', () => { window.location.href = '/index.html'; });
document.getElementById('remindersRefresh')?.addEventListener('click', load);
resultsMore?.addEventListener('click', () => { void loadResults(true); });
void load();
