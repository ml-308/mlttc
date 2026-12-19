// src/pages/entry.js
// 安全入口页：Turnstile 通过后才允许进入现有 index.html。
import { TURNSTILE_SITE_KEY } from '/src/config.js';
import { showMessage } from '/lib/ui/message.mjs';

const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let turnstileScriptPromise = null;
let turnstileWidgetId = null;
let turnstileToken = '';
let entering = false;

function setStatus(message, state = '') {
  const node = document.getElementById('entryStatus');
  if (!node) return;
  node.textContent = message;
  if (state) node.dataset.state = state;
  else delete node.dataset.state;
}

function setEnterEnabled(enabled) {
  const button = document.getElementById('enterMainBtn');
  if (!button) return;
  if (enabled) button.removeAttribute('disabled');
  else button.setAttribute('disabled', '');
}

function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src^="https://challenges.cloudflare.com/turnstile/"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.turnstile), { once: true });
      existing.addEventListener('error', () => reject(new Error('turnstile-script-error')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', () => resolve(window.turnstile), { once: true });
    script.addEventListener('error', () => reject(new Error('turnstile-script-error')), { once: true });
    document.head.appendChild(script);
  }).catch((error) => {
    turnstileScriptPromise = null;
    throw error;
  });

  return turnstileScriptPromise;
}

async function renderTurnstile() {
  if (!TURNSTILE_SITE_KEY) {
    setStatus('当前环境未配置人机验证，仍会由服务端确认入口。', 'ready');
    setEnterEnabled(true);
    return;
  }

  const container = document.getElementById('entryTurnstile');
  if (!container) return;

  try {
    const turnstile = await loadTurnstileScript();
    if (!turnstile || typeof turnstile.render !== 'function') throw new Error('turnstile-unavailable');
    turnstileWidgetId = turnstile.render(container, {
      sitekey: TURNSTILE_SITE_KEY,
      callback: (token) => {
        turnstileToken = typeof token === 'string' ? token : '';
        setStatus(turnstileToken ? '检测通过，可以进入主站。' : '请完成人机验证。', turnstileToken ? 'ready' : '');
        setEnterEnabled(Boolean(turnstileToken));
      },
      'expired-callback': () => {
        turnstileToken = '';
        setStatus('验证已过期，请重新完成检测。', 'error');
        setEnterEnabled(false);
      },
      'error-callback': () => {
        turnstileToken = '';
        setStatus('验证组件暂时不可用，请刷新页面后重试。', 'error');
        setEnterEnabled(false);
      }
    });
  } catch {
    setStatus('验证组件加载失败，请检查网络后重试。', 'error');
    setEnterEnabled(false);
  }
}

function resetTurnstile() {
  turnstileToken = '';
  if (window.turnstile && turnstileWidgetId !== null) {
    try {
      window.turnstile.reset(turnstileWidgetId);
    } catch {
      // 组件已经被浏览器回收时无需额外处理
    }
  }
  setEnterEnabled(false);
}

async function enterMainSite(event) {
  event.preventDefault();
  if (entering) return;

  if (TURNSTILE_SITE_KEY && !turnstileToken) {
    showMessage('请先完成人机验证', true);
    setStatus('请完成人机验证后再进入主站。', 'error');
    return;
  }

  const button = document.getElementById('enterMainBtn');
  entering = true;
  button?.setAttribute('loading', '');
  setStatus('正在确认安全状态…');

  try {
    const response = await fetch('/api/entry-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ turnstileToken })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) {
      resetTurnstile();
      setStatus(data.message || '安全检测未通过，请重试。', 'error');
      showMessage(data.message || '安全检测未通过，请重试', true);
      return;
    }

    setStatus('安全检测通过，正在进入主站…', 'ready');
    window.location.replace('/index.html');
  } catch {
    resetTurnstile();
    setStatus('网络连接失败，请稍后重试。', 'error');
    showMessage('网络连接失败，请稍后重试', true);
  } finally {
    entering = false;
    button?.removeAttribute('loading');
  }
}

function initEntryPage() {
  const button = document.getElementById('enterMainBtn');
  button?.addEventListener('click', enterMainSite);
  renderTurnstile();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initEntryPage, { once: true });
} else {
  initEntryPage();
}
