const button = document.getElementById('homeRemindersBtn');
const dot = document.getElementById('homeReminderDot');
if (button && dot) {
  // auth_token 是 HttpOnly；只用展示用 user_name 判断是否尝试请求，最终权限由 API 验证。
  const hasAuthCookie = document.cookie.split(';').some((part) => part.trim().startsWith('user_name='));
  if (hasAuthCookie) {
    fetch('/api/reminders', { credentials: 'include', cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const data = await response.json();
        const hasReminders = Array.isArray(data.reminders) && data.reminders.length > 0;
        dot.hidden = !hasReminders;
        button.setAttribute('aria-label', hasReminders ? `提醒，有 ${data.reminders.length} 条未查看提醒` : '提醒');
      })
      .catch(() => {});
  }
}
