// 浏览器本地日期驱动的四季外观。独立存储，不改 accent / data-theme。
const KEY = 'mlttc-seasonal';
const ATTR = 'data-mlttc-season';
const SEASONS = { spring: '春日·新芽', summer: '盛夏·晴光', autumn: '秋日·金叶', winter: '冬日·霜雪' };
let active = false;
function read() { try { return localStorage.getItem(KEY) === 'on'; } catch { return false; } }
function seasonFor(date = new Date()) { const m = date.getMonth() + 1; return m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter'; }
function updateUI() {
  const button = document.getElementById('seasonalToggleBtn');
  const status = document.getElementById('seasonalStatus');
  const season = seasonFor();
  if (button) { button.textContent = active ? '关闭四季外观' : '开启四季外观'; button.setAttribute('aria-pressed', String(active)); }
  const newYearOn = document.documentElement.getAttribute('data-mlttc-newyear') === 'on';
  if (status) status.textContent = active ? (newYearOn ? '元旦主题优先显示 · ' : '✦ ') + SEASONS[season] : '四季主题当前关闭';
}
function apply() {
  const root = document.documentElement;
  if (active && root.getAttribute('data-mlttc-newyear') !== 'on') root.setAttribute(ATTR, seasonFor());
  else root.removeAttribute(ATTR);
  updateUI();
  window.dispatchEvent(new CustomEvent('mlttc:seasonal-change', { detail: { enabled: active, season: seasonFor() } }));
}
function setEnabled(value, persist = true) {
  active = Boolean(value);
  if (persist) { try { localStorage.setItem(KEY, active ? 'on' : 'off'); } catch {} }
  apply();
}
function init() {
  active = read();
  // 元旦主题优先；先初始化其模块已恢复属性。
  apply();
  document.getElementById('seasonalToggleBtn')?.addEventListener('click', () => setEnabled(!active));
  document.getElementById('newYearToggleBtn')?.addEventListener('click', () => setTimeout(apply, 0));
  window.addEventListener('mlttc:newyear-change', apply);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
window.addEventListener('storage', event => {
  if (event.key === KEY || event.key === null) setEnabled(event.key === null ? false : event.newValue === 'on', false);
  if (event.key === 'mlttc-newyear' || event.key === null) apply();
});
window.addEventListener('focus', apply);
