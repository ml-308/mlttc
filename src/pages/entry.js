// src/pages/entry.js
// 独立安全入口：不加载主站导航，登录表单直接展示在页面内。
import { TURNSTILE_SITE_KEY } from '/src/config.js';
import { initEntryTheme } from './entry-theme.js';

const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const widgets = {
  entry: { container: 'entryTurnstile', status: 'entryStatus', button: 'enterMainBtn', id: null, token: '' },
  login: { container: 'entryLoginTurnstile', status: 'entryLoginStatus', button: 'entryLoginSubmit', id: null, token: '' }
};
let turnstileScriptPromise = null;
let entrySubmitting = false;
let loginSubmitting = false;

const ENTRY_DESTINATIONS = new Set([
  '/index.html/', '/timetable.html', '/timetable-detail.html',
  '/timetable-detail-result.html', '/timetable-result.html', '/my-timetable.html',
  '/user.html', '/register.html', '/information.html', '/information-detail.html', '/account.html'
]);

function getSafeNextDestination() {
  const raw = new URLSearchParams(window.location.search).get('next');
  if (!raw) return '/index.html/';
  try {
    const target = new URL(raw, window.location.origin);
    if (target.origin !== window.location.origin || !ENTRY_DESTINATIONS.has(target.pathname)) return '/index.html/';
    return target.pathname + target.search + target.hash;
  } catch { return '/index.html/'; }
}

function get(id) { return document.getElementById(id); }
function setStatus(id, message, state = '') { const node = get(id); if (!node) return; node.textContent = message; if (state) node.dataset.state = state; else delete node.dataset.state; }
function setButtonEnabled(id, enabled) { const button = get(id); if (button) button.disabled = !enabled; }
function setButtonBusy(id, busy, busyText, idleText) { const button = get(id); if (!button) return; button.disabled = busy; button.textContent = busy ? busyText : idleText; }

function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src^="https://challenges.cloudflare.com/turnstile/"]');
    if (existing) { existing.addEventListener('load', () => resolve(window.turnstile), { once: true }); existing.addEventListener('error', () => reject(new Error('turnstile-script-error')), { once: true }); return; }
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_URL; script.async = true; script.defer = true;
    script.addEventListener('load', () => resolve(window.turnstile), { once: true });
    script.addEventListener('error', () => reject(new Error('turnstile-script-error')), { once: true });
    document.head.appendChild(script);
  }).catch((error) => { turnstileScriptPromise = null; throw error; });
  return turnstileScriptPromise;
}

async function renderWidget(kind) {
  const widget = widgets[kind];
  if (!widget) return false;
  if (!TURNSTILE_SITE_KEY) {
    if (kind === 'entry') {
      setStatus(widget.status, '安全检测未配置，当前无法进行查询。', 'error');
      setButtonEnabled(widget.button, false);
      return false;
    }
    setStatus(widget.status, '当前环境未配置人机验证，可以登录。', 'ready');
    setButtonEnabled(widget.button, true);
    return true;
  }
  const container = get(widget.container);
  if (!container) return false;
  try {
    const turnstile = await loadTurnstileScript();
    if (!turnstile || typeof turnstile.render !== 'function') throw new Error('turnstile-unavailable');
    widget.id = turnstile.render(container, {
      sitekey: TURNSTILE_SITE_KEY,
      callback: (token) => { widget.token = typeof token === 'string' ? token : ''; setStatus(widget.status, widget.token ? (kind === 'entry' ? '检测通过，可以进入原主页面。' : '验证通过，可以提交登录。') : '请完成人机验证。', widget.token ? 'ready' : ''); setButtonEnabled(widget.button, Boolean(widget.token)); },
      'expired-callback': () => { widget.token = ''; setStatus(widget.status, '验证已过期，请重新完成检测。', 'error'); setButtonEnabled(widget.button, false); },
      'error-callback': () => { widget.token = ''; setStatus(widget.status, '验证组件暂时不可用，请检查当前域名或网络后重试。', 'error'); setButtonEnabled(widget.button, false); }
    });
    return true;
  } catch { setStatus(widget.status, '验证组件加载失败，请检查网络后重试。', 'error'); setButtonEnabled(widget.button, false); return false; }
}

function getWidgetToken(kind) {
  const widget = widgets[kind];
  if (!widget) return '';
  if (widget.token) return widget.token;
  if (window.turnstile && widget.id !== null) { try { const token = window.turnstile.getResponse(widget.id); if (token) { widget.token = token; return token; } } catch { /* 统一由调用方提示 */ } }
  return '';
}

function resetWidget(kind) {
  const widget = widgets[kind];
  if (!widget) return;
  widget.token = '';
  if (window.turnstile && widget.id !== null) { try { window.turnstile.reset(widget.id); } catch { /* 组件已回收 */ } }
  setButtonEnabled(widget.button, false);
}

async function postJson(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

async function enterMainSite() {
  if (entrySubmitting) return;
  const token = getWidgetToken('entry');
  if (TURNSTILE_SITE_KEY && !token) { setStatus('entryStatus', '请先完成人机验证。', 'error'); return; }
  entrySubmitting = true; setButtonBusy('enterMainBtn', true, '正在确认安全状态…', '通过检测，进入原主页面'); setStatus('entryStatus', '正在确认安全状态…');
  try {
    const { response, data } = await postJson('/api/entry-verify', { turnstileToken: token });
    if (!response.ok || !data.success) { resetWidget('entry'); setStatus('entryStatus', data.message || '安全检测未通过，请重新验证。', 'error'); return; }
    setStatus('entryStatus', '安全检测通过，正在进入…', 'ready'); window.location.replace(getSafeNextDestination());
  } catch { resetWidget('entry'); setStatus('entryStatus', '网络连接失败，请稍后重试。', 'error'); }
  finally { entrySubmitting = false; if (get('enterMainBtn')?.disabled && !getWidgetToken('entry')) get('enterMainBtn').textContent = '通过检测，进入原主页面'; }
}

async function submitLogin(event) {
  event.preventDefault();
  if (loginSubmitting) return;
  const account = get('entryLoginAccount')?.value.trim() || '';
  const password = get('entryLoginPassword')?.value || '';
  const policyAccepted = Boolean(get('entryLoginPolicy')?.checked);
  const rememberCookie = Boolean(get('entryLoginRemember')?.checked);
  if (!account || !password) { setStatus('entryLoginStatus', '请输入邮箱或昵称和密码。', 'error'); return; }
  if (!policyAccepted) { setStatus('entryLoginStatus', '请先阅读并勾选同意用户协议与隐私政策。', 'error'); get('entryLoginPolicy')?.focus(); return; }
  const token = getWidgetToken('login');
  if (TURNSTILE_SITE_KEY && !token) { setStatus('entryLoginStatus', '请先完成人机验证。', 'error'); return; }
  loginSubmitting = true; setButtonBusy('entryLoginSubmit', true, '正在登录…', '登录并进入主站'); setStatus('entryLoginStatus', '正在验证账号…');
  try {
    const { response, data } = await postJson('/api/login-D1', { email: account, password, rememberCookie, turnstileToken: token });
    if (!response.ok || !data.success) { resetWidget('login'); setStatus('entryLoginStatus', data.message || '登录失败，请检查账号和密码。', 'error'); return; }
    setStatus('entryLoginStatus', '登录成功，请完成安全检测后继续。', 'ready');
    const entryUrl = new URL('/main.html', window.location.origin);
    entryUrl.searchParams.set('next', '/index.html/');
    window.location.replace(entryUrl.pathname + entryUrl.search);
  } catch { resetWidget('login'); setStatus('entryLoginStatus', '网络连接失败，请稍后重试。', 'error'); }
  finally { loginSubmitting = false; if (get('entryLoginSubmit')?.disabled && !getWidgetToken('login')) get('entryLoginSubmit').textContent = '登录并进入主站'; }
}

function initEntryPage() { initEntryTheme(); get('enterMainBtn')?.addEventListener('click', enterMainSite); get('entryLoginForm')?.addEventListener('submit', submitLogin); void renderWidget('entry'); void renderWidget('login'); }
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initEntryPage, { once: true }); else initEntryPage();
