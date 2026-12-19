// src/entry-required.js
// Query pages must re-check the server-signed entry proof before using cached data.

const QUERY_CACHE_KEYS = Object.freeze([
  'my_timetable_cache',
  'timetable_search_state'
]);

function clearQueryCaches() {
  try {
    QUERY_CACHE_KEYS.forEach((key) => sessionStorage.removeItem(key));
  } catch { /* storage may be unavailable in privacy mode */ }
}

function currentDestination() {
  const value = window.location.pathname + window.location.search + window.location.hash;
  return value && value.length <= 1800 ? value : '/index.html/';
}

function redirectToEntry() {
  const entry = new URL('/main.html', window.location.origin);
  entry.searchParams.set('next', currentDestination());
  window.location.replace(entry.pathname + entry.search);
}

/**
 * Check the HttpOnly proof through the server before a page renders cached query data.
 * The cookie itself is intentionally unreadable and is never treated as a client flag.
 */
export async function ensureEntryVerification() {
  try {
    const response = await fetch('/api/entry-verify', {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    const data = await response.json().catch(() => null);
    if (response.ok && data?.success === true && data?.verified === true) return true;
  } catch { /* redirect below on network or server failure */ }

  clearQueryCaches();
  redirectToEntry();
  return false;
}

export { clearQueryCaches };
