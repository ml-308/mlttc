// src/pages/entry-theme.js
// 安全入口复用主站的主题存储键和 CSS 变量，不加载主站导航模块。

const THEME_STORAGE_KEY = 'mlttc-theme';
const ACCENT_STORAGE_KEY = 'mlttc-accent';
const ACCENT_KEYS = [
  '--primary', '--primary-hl', '--primary-dark', '--primary-light',
  '--primary-bg', '--primary-surface', '--primary-ink', '--on-primary',
  '--on-primary-hl', '--link-color', '--shadow-focus'
];

let activeAccent = null;

function parseHexColor(value) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value ?? '').trim());
  if (!match) return null;
  const number = parseInt(match[1], 16);
  return { r: (number >> 16) & 255, g: (number >> 8) & 255, b: number & 255 };
}

function hexToHsl(hex) {
  const color = parseHexColor(hex);
  if (!color) return null;
  const r = color.r / 255, g = color.g / 255, b = color.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  let hue = 0, saturation = 0;
  if (max !== min) {
    const delta = max - min;
    saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
    switch (max) {
      case r: hue = (g - b) / delta + (g < b ? 6 : 0); break;
      case g: hue = (b - r) / delta + 2; break;
      default: hue = (r - g) / delta + 4;
    }
    hue *= 60;
  }
  return { h: hue, s: saturation, l: lightness };
}

function hslToHex(hue, saturation, lightness) {
  const channel = (n) => {
    const k = (n + hue / 30) % 12;
    const a = saturation * Math.min(lightness, 1 - lightness);
    const value = lightness - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * value).toString(16).padStart(2, '0');
  };
  return '#' + channel(0) + channel(8) + channel(4);
}

function relativeLuminance(hex) {
  const color = parseHexColor(hex);
  if (!color) return 0;
  const linear = (value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
}

function contrastRatio(first, second) {
  const a = relativeLuminance(first), b = relativeLuminance(second);
  const high = Math.max(a, b), low = Math.min(a, b);
  return (high + 0.05) / (low + 0.05);
}

function getTheme() {
  const value = document.documentElement.dataset.theme;
  if (value === 'dark' || value === 'light') return value;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function accentInk(hex, theme) {
  const hsl = hexToHsl(hex);
  if (!hsl) return hex;
  const background = theme === 'dark' ? '#151515' : '#ffffff';
  const step = theme === 'dark' ? 0.02 : -0.02;
  let lightness = hsl.l;
  for (let index = 0; index < 50; index += 1) {
    const candidate = hslToHex(hsl.h, hsl.s, Math.min(1, Math.max(0, lightness)));
    if (contrastRatio(candidate, background) >= 4.5) return candidate;
    lightness += step;
    if (lightness <= 0 || lightness >= 1) break;
  }
  return hslToHex(hsl.h, hsl.s, theme === 'dark' ? 1 : 0);
}

function onAccentColor(hex) {
  return contrastRatio(hex, '#000000') >= contrastRatio(hex, '#ffffff') ? '#000000' : '#ffffff';
}

function toRgba(hex, alpha) {
  const color = parseHexColor(hex);
  return color ? 'rgba(' + color.r + ',' + color.g + ',' + color.b + ',' + alpha + ')' : 'rgba(29,185,84,' + alpha + ')';
}

function applyAccentColor(value) {
  const root = document.documentElement;
  const hsl = hexToHsl(value);
  if (!hsl) {
    ACCENT_KEYS.forEach((key) => root.style.removeProperty(key));
    activeAccent = null;
    return;
  }

  const hover = hslToHex(hsl.h, hsl.s, Math.min(1, hsl.l + 0.07));
  const pressed = hslToHex(hsl.h, hsl.s, Math.max(0, hsl.l - 0.08));
  const light = hslToHex(hsl.h, hsl.s, Math.min(1, hsl.l + 0.12));
  const set = (key, color) => root.style.setProperty(key, color);
  set('--primary', value);
  set('--primary-hl', hover);
  set('--primary-dark', pressed);
  set('--primary-light', light);
  set('--primary-bg', toRgba(value, 0.14));
  set('--primary-surface', toRgba(value, 0.08));
  set('--primary-ink', accentInk(value, getTheme()));
  set('--on-primary', onAccentColor(value));
  set('--on-primary-hl', onAccentColor(hover));
  set('--link-color', accentInk(value, getTheme()));
  set('--shadow-focus', '0 0 0 3px ' + toRgba(value, 0.40));
  activeAccent = value;
}

function updateMetaThemeColor(theme) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b0b0b' : '#f8f8f7');
}

function updateToggleButton(button, theme) {
  if (!button) return;
  button.textContent = theme === 'dark' ? '☀️' : '🌙';
  button.setAttribute('aria-label', theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
  button.setAttribute('title', theme === 'dark' ? '切换到浅色模式' : '切换到深色模式');
}

function applyTheme(theme, persist = true) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  if (persist) {
    try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* 隐私模式 */ }
  }
  if (activeAccent) applyAccentColor(activeAccent);
  updateMetaThemeColor(next);
  updateToggleButton(document.getElementById('themeToggleBtn'), next);
}

export function initEntryTheme() {
  const button = document.getElementById('themeToggleBtn');
  let savedTheme = '';
  let savedAccent = '';
  try {
    savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || '';
    savedAccent = localStorage.getItem(ACCENT_STORAGE_KEY) || '';
  } catch { /* 隐私模式 */ }

  // 与主站 auth-header.js 保持一致：首次访问默认深色，之后使用本地选择。
  applyTheme(savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'dark', !savedTheme);
  if (savedAccent) applyAccentColor(savedAccent);

  button?.addEventListener('click', () => {
    applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
    button.classList.add('spinning');
    setTimeout(() => button.classList.remove('spinning'), 400);
  });
}
