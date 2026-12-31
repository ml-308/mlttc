// 元旦特别主题开关（全站页头模块引入）
const STORAGE_KEY = 'mlttc-newyear';
const ATTRIBUTE = 'data-mlttc-newyear';
let enabled = false;

function readEnabled() {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

function writeEnabled(value) {
  try {
    localStorage.setItem(STORAGE_KEY, value ? 'on' : 'off');
  } catch {
    // 存储不可用时仍更新当前页面状态。
  }
}

function applyAttribute(value) {
  const html = document.documentElement;
  if (value) {
    html.setAttribute(ATTRIBUTE, 'on');
    // 元旦外观优先，互斥移除四季渲染属性（保留用户的四季开关偏好）。
    html.removeAttribute('data-mlttc-season');
  } else html.removeAttribute(ATTRIBUTE);
  window.dispatchEvent(new CustomEvent('mlttc:newyear-change', { detail: { enabled: Boolean(value) } }));
}

function updateButton(button) {
  if (!button) return;
  const label = enabled ? '关闭元旦特别主题' : '开启元旦特别主题';
  button.textContent = enabled ? '🎆' : '🏮';
  button.setAttribute('aria-pressed', String(enabled));
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
}

function setEnabled(value, persist = true) {
  enabled = Boolean(value);
  if (persist) writeEnabled(enabled);
  applyAttribute(enabled);
  updateButton(document.getElementById('newYearToggleBtn'));
}

function toggle() {
  setEnabled(!enabled);
  const button = document.getElementById('newYearToggleBtn');
  if (!button) return;
  button.classList.remove('ny-pop');
  void button.offsetWidth;
  button.classList.add('ny-pop');
  setTimeout(() => button.classList.remove('ny-pop'), 450);
}

function injectButton() {
  if (document.getElementById('newYearToggleBtn')) return;
  const button = document.createElement('hcw-button');
  button.id = 'newYearToggleBtn';
  button.setAttribute('flat', '');
  button.setAttribute('icon', '');
  button.setAttribute('large', '');
  button.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-label', '开启元旦特别主题');
  button.setAttribute('title', '开启元旦特别主题');
  button.textContent = '🏮';
  button.addEventListener('click', toggle);

  const themeButton = document.getElementById('themeToggleBtn');
  if (themeButton?.parentNode) {
    themeButton.parentNode.insertBefore(button, themeButton.nextSibling);
  } else {
    const fallback = document.getElementById('headerAuthArea')
      || document.querySelector('hcw-body-header')
      || document.body;
    fallback?.appendChild(button);
  }
  updateButton(button);
}

// 尽早恢复主题属性，避免首屏闪烁。
enabled = readEnabled();
applyAttribute(enabled);

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', injectButton, { once: true });
} else {
  injectButton();
}

window.addEventListener('storage', (event) => {
  if (event.key === STORAGE_KEY || event.key === null) {
    setEnabled(event.key === null ? false : event.newValue === 'on', false);
  }
});

export { enabled as isEnabled, setEnabled, toggle };
