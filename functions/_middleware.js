// functions/_middleware.js
// Require a recent, server-signed Turnstile verification before public data queries.
import { getCookie } from './auth.js';
import { hasEntryVerification, ENTRY_VERIFICATION_COOKIE } from './_lib/entry-verification.js';
import { jsonError } from './_lib/response.js';

const PROTECTED_PAGES = new Set([
  '/index.html',
  '/timetable.html',
  '/timetable-detail.html',
  '/timetable-detail-result.html',
  '/timetable-result.html',
  '/my-timetable.html',
  '/user.html',
  '/information.html',
  '/information-detail.html',
  '/account.html'
]);

// These GET routes perform authentication/OAuth, expose only build metadata, or
// issue/check the entry credential. All other /api GET routes fail closed by default.
const NON_QUERY_GET_APIS = new Set([
  '/api/auth-github',
  '/api/auth-github-callback',
  '/api/logout-D1',
  '/api/version',
  '/api/entry-verify'
]);

function normalizePath(pathname) {
  let decoded = pathname;
  try { decoded = decodeURIComponent(pathname); } catch { /* Keep malformed paths distinct. */ }
  const normalized = decoded.replace(/\/+/g, '/').replace(/\/+$/, '') || '/';
  // Pages rewrites also expose main-site pages under /index.html/<page> aliases.
  // Canonicalize those paths so the page gate cannot be sidestepped by using the alias.
  return normalized.replace(/^\/index\.html(?=\/)/i, '') || normalized;
}

function isProtectedPage(pathname, method) {
  return (method === 'GET' || method === 'HEAD') && PROTECTED_PAGES.has(pathname);
}

function isProtectedApi(pathname, method) {
  if (method !== 'GET' && method !== 'HEAD') return false;
  if (!/^\/api(?:\/|$)/.test(pathname)) return false;
  return !NON_QUERY_GET_APIS.has(pathname);
}

function clearEntryCookie(response, request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  response.headers.append('Set-Cookie', ENTRY_VERIFICATION_COOKIE + '=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' + secure);
}

async function protectResponse(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Vary', 'Cookie');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function deniedApi(request, clearCookie) {
  const response = jsonError('请先完成人机安全检测，再进行查询', 403, { code: 'ENTRY_VERIFICATION_REQUIRED' });
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Vary', 'Cookie');
  if (clearCookie) clearEntryCookie(response, request);
  return response;
}

function deniedPage(request, pathname, search, clearCookie) {
  const entry = new URL('/main.html', request.url);
  const requested = pathname + (search.length <= 1800 ? search : '');
  entry.searchParams.set('next', requested);
  const response = new Response(null, {
    status: 302,
    headers: { Location: entry.toString(), 'Cache-Control': 'no-store', Vary: 'Cookie' }
  });
  if (clearCookie) clearEntryCookie(response, request);
  return response;
}

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  const pathname = normalizePath(url.pathname);
  const protectedPage = isProtectedPage(pathname, request.method);
  const protectedApi = isProtectedApi(pathname, request.method);
  if (!protectedPage && !protectedApi) return next();

  const cookie = getCookie(request, ENTRY_VERIFICATION_COOKIE);
  const verified = await hasEntryVerification(request, env);
  if (verified) return protectResponse(await next());

  return protectedApi
    ? deniedApi(request, Boolean(cookie))
    : deniedPage(request, pathname, url.search, Boolean(cookie));
}
