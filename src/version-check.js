// src/version-check.js
/**
 * 每次打开页面时检查是否有新版本，由用户决定要不要立刻更新
 *
 * 流程：
 *   1. 页面加载后带时间戳去拉 lib/data/changelog.json，读它的 latestVersion 作为「部署版本」；
 *   2. 与当前代码内置版本（src/version.js 的 APP_VERSION）对比；
 *   3. 若部署版本**比当前运行版本更新**，且这个版本号尚未被标记过 → 优先弹提示框给两个选择；
 *      页面没引 lib/ui/init.mjs 时 <hcw-popup> 永远不会定义，此时降级成顶部 Toast；
 *   4. 弹框里「立即更新」带 cache-bust 参数强刷当前页（不写标记，刷新失败下次还能提示），
 *      「稍后」把该版本号记进 localStorage；Toast 降级不做记录，下次打开还会提示。
 *
 * 说明：
 *   - 由 src/auth-header.js 引入，全站每个页面自动生效。
 *   - 只认「部署版本更新」：相等 / 更旧 / 无法解析一律静默，
 *     否则刚升级完的用户会被提示「更新」到一个更旧的版本。
 *   - 数据源是本仓库里跟着 JS 一起部署的静态快照，不再走 KV 支撑的版本接口：
 *     外部存储靠人工同步，一旦停在旧值，就会和真正跑着的代码各说各话，
 *     结果新版本永远推不出去（两端都静默）。
 *   - 弹窗由 lib/ui/popup.mjs 的 showDialog 渲染：eyebrow + 标题 + 版本对比块
 *     + 这个新版本自己的更新条目清单（分组标题 + 条目，区域可滚动），
 *     与全站其它对话框共用同一套「标题 / 描述 / 操作」版式。
 *   - 条目文本取自快照，属于远端 / 文档内容：一律按纯文本拼 DOM，
 *     只把 **粗体** 与 `代码` 这两种行内标记换成元素，绝不把整段当 HTML 插入。
 */
import { APP_VERSION } from './version.js';
import { popupReady, showDialog } from '/lib/ui/popup.mjs';
import { showMessage } from '/lib/ui/message.mjs';

/** localStorage 键：记录「已被用户选择稍后 / 已提示过的新版本号」 */
const SEEN_KEY = 'mlttc-seen-version';
/** 更新日志弹窗：session 级关闭与跨访问的版本级隐藏分别记录 */
const RELEASE_SESSION_KEY = 'mlttc-release-seen-session';
const RELEASE_SKIP_KEY = 'mlttc-release-skip-until-version';

const DATA_URL = '/lib/data/changelog.json';

/** 同一时刻只跑一次检查：DOMContentLoaded 与 pageshow 会前后脚触发，不能弹两个框 */
let checking = false;

/**
 * 兼容 v1.2、1.7.0beta 和 1.7.0-beta，正式版排在同号 Beta 之后。
 */
function parseVersion(value) {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-?beta)?$/i.exec(String(value ?? '').trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0), match[4] ? 0 : 1];
}

/**
 * 比较版本号：a 比 b 新返回正数、相同返回 0、更旧返回负数。
 * 任一侧无法解析时返回 0（当作「不比当前新」），
 * 这样部署标记里写脏值只会静默，不会把用户往旧版本上引导。
 */
function compareVersion(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return 0;
  for (let i = 0; i < va.length; i++) {
    if (va[i] !== vb[i]) return va[i] - vb[i];
  }
  return 0;
}

/**
 * 「立即更新」前必须拉新的关键资源。
 * 只给页面 URL 加 _v 是不够的：浏览器里那几份 JS/CSS 是按**旧缓存策略**存下来的，
 * 页面重载时仍会直接命中缓存，用户看到的是「点了更新、弹窗又弹一次」。
 * 下面这些用 cache:'reload' 请求（绕过缓存并回写缓存），再用页面 URL 的 _v 重载，
 * 整条链路才会真的换成新版本。
 */
const ASSETS_TO_REFRESH = [
  '/src/version.js',
  '/src/version-check.js',
  '/src/auth-header.js',
  '/src/nav.js',
  '/lib/ui/init.mjs',
  '/lib/ui/popup.mjs',
  '/lib/ui/templates.html',
  '/style/main.css',
  '/style/index.css',
];

/**
 * 把上面这些资源用 cache:'reload' 各拉一次。
 * 同时把当前页面自己引的样式与脚本也带上（时刻表页的 timetable.css、各页 pages/*.js 等），
 * 否则只有主站首页能得到完整的新资源。
 * 失败无所谓（某个文件 404 不该把「更新」卡死），所以逐个 catch 掉。
 */
function collectPageAssets() {
  const urls = new Set(ASSETS_TO_REFRESH);
  document.querySelectorAll('link[rel="stylesheet"][href]').forEach((el) => {
    urls.add(new URL(el.getAttribute('href'), location.href).pathname);
  });
  document.querySelectorAll('script[src]').forEach((el) => {
    const abs = new URL(el.getAttribute('src'), location.href);
    if (abs.origin === location.origin) urls.add(abs.pathname);
  });
  return [...urls];
}

async function refreshCachedAssets() {
  await Promise.all(
    collectPageAssets().map((url) => fetch(url, { cache: 'reload' }).catch(() => null))
  );
}

/**
 * 强刷当前页：先拉新关键资源，再改写 _v 参数重载。
 * 只改写 _v，原有查询串和 hash 都保留，避免把用户自己带着的参数丢掉。
 */
async function reloadWithCacheBust() {
  await refreshCachedAssets();
  const url = new URL(location.href);
  url.searchParams.set('_v', String(Date.now()));
  location.replace(url.href);
}

/** 写成单句连排：Toast 只有一行，多行文案会被挤断 */
function buildText(latest) {
  return '发现新版本 v' + latest + '（当前 v' + APP_VERSION + '），主页更新日志见 changelog.html。';
}

/**
 * 版本对比块 + 更新条目的样式。样式节点跟着内容一起 append 进弹窗 shadow，
 * 所以只作用于这一个弹窗；类名统一带 vc- 前缀，避免和别处渗透进来的选择器撞车。
 * 颜色全部取设计令牌，深浅两套主题自动跟随。
 */
const VERSION_DIFF_STYLE = [
  '.vc-diff { display: flex; flex-direction: column; gap: .625rem; }',
  '.vc-track { display: flex; align-items: center; gap: .625rem; padding: .75rem .875rem;' +
  ' border: 1px solid var(--border-light); border-radius: var(--radius-md); background: var(--input-bg); }',
  '.vc-chip { display: flex; flex: 1 1 0; flex-direction: column; gap: .1875rem; min-width: 0; }',
  '.vc-chip-label { font-size: .6875rem; font-weight: 700; letter-spacing: .08em;' +
  ' text-transform: uppercase; color: var(--text-secondary); }',
  '.vc-chip-value { font-family: var(--font-mono); font-size: .9375rem; font-weight: 700;' +
  ' color: var(--text-primary); overflow-wrap: anywhere; }',
  '.vc-chip-new .vc-chip-value { color: var(--link-color); }',
  '.vc-arrow { flex: none; color: var(--text-secondary); font-size: 1rem; line-height: 1; }',
  // 条目区：弹窗高度受限，给它自己一条滚动条，不把整张卡片顶出视口
  '.vc-notes { display: flex; flex-direction: column; gap: .75rem; max-height: 15rem;' +
  ' overflow-y: auto; overscroll-behavior: contain; padding: .75rem .25rem 0 0;' +
  ' border-top: 1px solid var(--border-light); }',
  '.vc-note-group { display: flex; flex-direction: column; gap: .25rem; }',
  '.vc-note-title { margin: 0; font-size: .75rem; font-weight: 700;' +
  ' letter-spacing: .01em; color: var(--text-primary); }',
  '.vc-note-points { margin: 0; padding-left: 1.125rem; display: flex; flex-direction: column;' +
  ' gap: .3125rem; font-size: .8125rem; line-height: 1.6; color: var(--text-secondary); }',
  '.vc-note-points li::marker { color: var(--text-muted); }',
  '.vc-note-points strong { font-weight: 700; color: var(--text-primary); }',
  '.vc-note-points code { font-family: var(--font-mono); font-size: .875em; padding: .0625rem .25rem;' +
  ' border-radius: var(--radius-xs); background: var(--input-bg); color: var(--text-primary);' +
  ' overflow-wrap: anywhere; }',
  '.vc-log { align-self: flex-start; font-size: .8125rem; font-weight: 600; color: var(--link-color);' +
  ' text-decoration: none; border-radius: var(--radius-xs); }',
  '.vc-log:hover { text-decoration: underline; }',
  '.vc-log:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }',
].join('\n');

/** 一个版本号胶囊：小标题（当前 / 最新）+ 版本号本身 */
function versionChip(value, kind, labelText) {
  const chip = document.createElement('span');
  chip.className = 'vc-chip vc-chip-' + kind;

  const label = document.createElement('span');
  label.className = 'vc-chip-label';
  label.textContent = labelText;

  const version = document.createElement('span');
  version.className = 'vc-chip-value';
  version.textContent = 'v' + value;

  chip.append(label, version);
  return chip;
}

/**
 * 行内标记渲染：**粗体** 与 `代码`，规则与 src/pages/changelog.js 的 appendInline 一致
 * （粗体里可能还嵌着 `代码`，所以递归解析一次）。
 * 全程 createElement / textContent 拼接：条目文本里的 <img onerror> 这类片段
 * 只会变成一串字面量字符，不会被解析成元素。
 */
function appendInline(parent, text) {
  const source = String(text ?? '');
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(source))) {
    if (match.index > lastIndex) {
      parent.append(document.createTextNode(source.slice(lastIndex, match.index)));
    }

    const bold = match[1];
    const code = match[2];

    if (bold !== undefined) {
      const el = document.createElement('strong');
      appendInline(el, bold);
      parent.append(el);
    } else {
      const el = document.createElement('code');
      el.textContent = code;
      parent.append(el);
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < source.length) {
    parent.append(document.createTextNode(source.slice(lastIndex)));
  }
}

/**
 * 更新条目区：每个分组一个标题 + 一组条目，整体可滚动。
 * 一条可渲染的条目都没有时返回 null，调用方据此退回「只显示版本对比块」。
 */
function buildVersionNotes(sections) {
  const groups = Array.isArray(sections) ? sections : [];
  const wrap = document.createElement('div');
  wrap.className = 'vc-notes';

  let count = 0;
  for (const section of groups) {
    const items = Array.isArray(section && section.items) ? section.items : [];
    if (items.length === 0) continue;

    const group = document.createElement('div');
    group.className = 'vc-note-group';

    if (section.title) {
      const title = document.createElement('p');
      title.className = 'vc-note-title';
      title.textContent = String(section.title);
      group.append(title);
    }

    const points = document.createElement('ul');
    points.className = 'vc-note-points';
    for (const item of items) {
      const text = String(item ?? '').trim();
      if (text === '') continue; // 空白条目不占位，也不让它把「0 条」判成有内容
      const point = document.createElement('li');
      appendInline(point, text);
      points.append(point);
      count++;
    }

    if (points.childElementCount === 0) continue;
    group.append(points);
    wrap.append(group);
  }

  return count > 0 ? wrap : null;
}

/**
 * 版本对比块：当前 vX → 最新 vY，外加这个新版本的更新条目与更新日志入口。
 * 全部用 textContent 拼，版本号与条目文本即使来自远端数据也不会被当成 HTML 解析。
 */
function buildVersionDiff(current, latest, sections) {
  const root = document.createElement('div');
  root.className = 'vc-diff';

  const style = document.createElement('style');
  style.textContent = VERSION_DIFF_STYLE;

  const track = document.createElement('div');
  track.className = 'vc-track';

  const arrow = document.createElement('span');
  arrow.className = 'vc-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '→';

  track.append(versionChip(current, 'old', '当前'), arrow, versionChip(latest, 'new', '最新'));

  const log = document.createElement('a');
  log.className = 'vc-log';
  log.href = '/changelog.html';
  log.target = '_blank';
  log.rel = 'noopener';
  log.textContent = '查看更新日志';

  // 对比块在前、这次新增的条目清单在后，更新日志入口收尾；
  // 快照里没有这一版（或解析不出条目）时 notes 为 null，只留对比块
  const notes = buildVersionNotes(sections);

  root.append(style, track);
  if (notes) root.append(notes);
  root.append(log);
  return root;
}

/**
 * 从快照里挑出「部署版本」那一节，整理成渲染用的 [{ title, items }]。
 * 版本号对不上（快照没跟上部署）或一条条目都解析不出来时返回空数组，
 * 让调用方退回「只显示版本对比块」——不空白、也不抛错。
 */
function collectVersionNotes(json, version) {
  const releases = Array.isArray(json && json.releases) ? json.releases : [];

  // 先按字符串严格比对（快照就是这么写进去的），再退回版本号数字比较，容忍 v1.3.1 / 1.3.1 的写法差异
  let release = releases.find((r) => r && String(r.version) === String(version));
  if (!release) {
    release = releases.find((r) => r && parseVersion(r.version) && compareVersion(r.version, version) === 0);
  }
  if (!release) return [];

  const rawSections = Array.isArray(release.sections) ? release.sections : [];
  const sections = [];
  for (const section of rawSections) {
    const items = (Array.isArray(section && section.items) ? section.items : [])
      .map((item) => String(item ?? '').trim())
      .filter((item) => item !== '');
    if (items.length === 0) continue;
    sections.push({ title: String((section && section.title) || ''), items });
  }
  return sections;
}

/**
 * 拉部署版本号（以及这个版本的更新条目）。带 ?_= 且 cache: 'no-store' 是必需的：
 * CDN 和手机浏览器都会把这份 JSON 缓存住，缓存住的旧值等于没检查。
 *
 * 主源是静态标记（纯静态、不依赖 Functions）；取不到再退回 /api/version——
 * 那个接口是给「缓存着旧版 JS 的客户端」准备的兼容入口，两边必须都能答上来。
 * 返回值统一成 { version, notes }：version 为空串表示两路都不可用；
 * notes 只在静态快照里能对上这个版本号时才有内容（/api/version 不带条目）。
 */
async function fetchLatestVersion() {
  try {
    const res = await fetch(DATA_URL + '?_=' + Date.now(), { cache: 'no-store' });
    if (res.ok) {
      const json = await res.json();
      if (json && json.latestVersion) {
        const version = String(json.latestVersion);
        return { version, notes: collectVersionNotes(json, version) };
      }
    }
    console.warn('[version-check] 静态标记不可用，改走 /api/version');
  } catch {
    console.warn('[version-check] 静态标记读取异常，改走 /api/version');
  }

  try {
    const res = await fetch('/api/version?_=' + Date.now(), { cache: 'no-store' });
    if (res.ok) {
      const json = await res.json();
      if (json && json.success && json.version) {
        return { version: String(json.version), notes: [] };
      }
    }
    console.warn('[version-check] /api/version 也不可用');
  } catch (err) {
    console.warn('[version-check] /api/version 请求异常', err);
  }
  return { version: '', notes: [] };
}

async function checkVersion() {
  if (checking) return;
  checking = true;
  try {
    let latest = '';
    let notes = [];
    try {
      const info = await fetchLatestVersion();
      latest = info.version;
      notes = info.notes;
    } catch (err) {
      console.warn('[version-check] 读取部署版本出错，跳过本次检查', err);
      return;
    }
    if (!latest) return;

    // 最新发布日志每个标签页展示一次；用户可选择仅关闭本次或跳过直到版本变化。
    let releaseSeen = '';
    let releaseSkip = '';
    try {
      releaseSeen = sessionStorage.getItem(RELEASE_SESSION_KEY) || '';
      releaseSkip = localStorage.getItem(RELEASE_SKIP_KEY) || '';
    } catch { /* 存储不可用时照常展示 */ }
    if (releaseSeen !== latest && releaseSkip !== latest) {
      if (await popupReady(5000)) {
        const choice = await showDialog({
          eyebrow: '最新更新日志',
          title: 'MLTTC v' + latest,
          text: '以下是当前最新版本的更新内容。',
          content: buildVersionDiff(APP_VERSION, latest, notes),
          buttons: ['仅关闭本次', '到下次更新前不再显示'],
          button_style: ['tp', 'primary'],
          dismissible: false,
        });
        try {
          sessionStorage.setItem(RELEASE_SESSION_KEY, latest);
          if (choice === 0) localStorage.setItem(RELEASE_SKIP_KEY, latest);
        } catch { /* 不影响浏览 */ }
        // 每次只呈现一个弹窗；如果客户端版本较旧，下一次进入再显示更新确认。
        return;
      }
    }

    // 只在部署版本更新时继续显示「立即更新」确认。
    if (compareVersion(latest, APP_VERSION) <= 0) return;

    // 已提示过这个版本 → 不再重复
    let seen = '';
    try { seen = localStorage.getItem(SEEN_KEY) || ''; } catch { /* 隐私模式下 localStorage 会抛，当作没标记过 */ }
    if (seen === latest) return;

    // 所有更新都必须先经过用户确认，不能因为检测到新版本就直接重载。
    // 组件尚未就绪时只显示无动作的提示，下一次检查仍会再次尝试弹出确认框。
    if (!(await popupReady(5000))) {
      showMessage('发现新版本 v' + latest + '，请稍后重试更新确认。', false, { type: 'info', duration: 6000 });
      return;
    }

    const choice = await showDialog({
      eyebrow: '更新可用',
      title: '发现新版本 v' + latest,
      text: '更新会重新加载本页，正在填写的内容不会保留；也可以先看看这次改了什么。',
      content: buildVersionDiff(APP_VERSION, latest, notes),
      buttons: ['立即更新', '稍后'],
      button_style: ['primary', 'tp'],
    });

    // showDialog 返回的是**倒序**索引：1 =「立即更新」，0 =「稍后」或直接关掉弹窗
    if (choice === 1) {
      // 刷新期间保持一个「正在更新」的提示，避免用户以为没反应而重复点击
      showMessage('正在更新到 v' + latest + '…', false, { type: 'info', duration: 6000 });
      await reloadWithCacheBust();
      return;
    }
    try { localStorage.setItem(SEEN_KEY, latest); } catch { /* ignore */ }
  } finally {
    checking = false;
  }
}

document.addEventListener('DOMContentLoaded', checkVersion);

// iOS 从 bfcache 还原页面时不重新执行脚本，DOMContentLoaded 也不会再触发，
// 只有 pageshow 会带着 persisted=true 到达，否则「从后台切回来」永远等不到检查。
window.addEventListener('pageshow', (e) => {
  if (e.persisted) checkVersion();
});

// 长时间开着的标签页也要能发现新部署：切回前台查一次，另外每 5 分钟轮询一次
// （请求只是一个几 KB 的 JSON，且 checkVersion 自带 in-flight 锁与已读去重）。
const RECHECK_INTERVAL_MS = 5 * 60 * 1000;

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkVersion();
});

setInterval(() => {
  if (document.visibilityState === 'visible') checkVersion();
}, RECHECK_INTERVAL_MS);
