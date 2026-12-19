// functions/_lib/entry-verification.js
// Short-lived, server-signed proof that Cloudflare Turnstile passed on the entry page.
import { getCookie, verifyToken } from '../auth.js';
import { jsonError } from './response.js';

export const ENTRY_VERIFICATION_COOKIE = 'mlttc_entry_verified';
export const ENTRY_VERIFICATION_PURPOSE = 'mlttc-public-query';
export const ENTRY_VERIFICATION_TTL_SECONDS = 600;

export async function hasEntryVerification(request, env) {
  if (!env?.TURNSTILE_SECRET || !env?.JWT_SECRET) return false;
  const token = getCookie(request, ENTRY_VERIFICATION_COOKIE);
  if (!token) return false;
  try {
    const payload = await verifyToken(token, env.JWT_SECRET);
    const now = Math.floor(Date.now() / 1000);
    return payload.purpose === ENTRY_VERIFICATION_PURPOSE
      && Number.isFinite(payload.iat)
      && Number.isFinite(payload.exp)
      && payload.iat <= now + 30
      && payload.exp > now
      && payload.exp > payload.iat
      && payload.exp - payload.iat <= ENTRY_VERIFICATION_TTL_SECONDS;
  } catch {
    return false;
  }
}

export async function requireEntryVerification(request, env) {
  const configured = Boolean(env?.TURNSTILE_SECRET && env?.JWT_SECRET);
  if (await hasEntryVerification(request, env)) return { ok: true };
  const response = jsonError(
    configured ? '请先完成人机安全检测，再进行查询' : '安全检测服务暂不可用，当前无法进行查询',
    configured ? 403 : 503,
    { code: 'ENTRY_VERIFICATION_REQUIRED' }
  );
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Vary', 'Cookie');
  return { ok: false, response };
}
