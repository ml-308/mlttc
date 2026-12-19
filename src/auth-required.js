// src/auth-required.js
// 写入页面共用的登录前置提示；查询模块不调用本模块，因此保持匿名可用。
import { showDialog } from '/lib/ui/popup.mjs';
import { showMessage } from '/lib/ui/message.mjs';

/** 只用于首屏快速判断；真正的权限仍由服务端 Cookie 校验。 */
export function hasLoginCookie() {
  return /(?:^|;\s*)user_name=/.test(document.cookie);
}

function openLoginEntry() {
  const loginButton = document.getElementById('globalLoginBtn');
  if (loginButton) {
    loginButton.style.display = 'inline-block';
    loginButton.click();
    return;
  }
  window.location.assign('/index.html');
}

/** 告诉用户写入必须登录，并提供统一的登录入口。 */
export async function promptLoginRequired() {
  const choice = await showDialog({
    eyebrow: '需要登录',
    title: '登录后才能写入',
    text: '添加、修改或导入数据前必须登录。查询功能仍可直接使用。',
    buttons: ['去登录', '暂不登录'],
    button_style: ['primary', 'tp'],
  });

  // showDialog 使用倒序索引：第一项「去登录」返回 1。
  if (choice === 1) {
    openLoginEntry();
    return true;
  }
  showMessage('写入数据必须先登录', true);
  return false;
}

/** 读取服务端登录态，返回用户对象；失败时返回 null。 */
export async function getCurrentUser() {
  try {
    const response = await fetch('/api/profile', { credentials: 'include' });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    return data?.user || data || null;
  } catch {
    return null;
  }
}

/** 写入动作的统一前置检查。 */
export async function requireLoginForWrite() {
  const user = await getCurrentUser();
  if (user && (user.email || user.EMAIL || user.id || user.ID)) return user;
  await promptLoginRequired();
  return null;
}
