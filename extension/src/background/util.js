/** Small dependency-free helpers used across the service worker. */

/**
 * Params that vary per-request on signed CDN URLs (expiry, HMAC signature,
 * session token, byte-range hints, cache busters). Stripped before dedup so the
 * same file fetched many times collapses to one candidate.
 */
const VOLATILE_PARAMS = new Set(
  [
    '_', 't', 'ts', 'time', 'cachebuster', 'cb', 'rnd', 'r', 'nocache',
    'expires', 'expire', 'expiry', 'exp', 'e', 'st', 'et', 'start', 'end',
    'signature', 'sign', 'sig', 's', 'token', 'tk', '__token__', 'access_token',
    'key', 'keypairid', 'key-pair-id', 'policy', 'hmac', 'hash', 'h', 'md5',
    'auth', 'auth_key', 'authkey', 'session', 'sid', 'nonce',
    'range', 'bytestart', 'byteend', 'rangestart', 'rangeend',
  ].map((k) => k.toLowerCase()),
);

/**
 * Normalize a URL for dedup: drop the fragment, strip volatile signed-URL /
 * cache-buster params, and sort the rest.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeUrl(raw) {
  try {
    const u = new URL(raw);
    u.hash = '';
    const kept = [...u.searchParams.entries()]
      .filter(([k]) => !VOLATILE_PARAMS.has(k.toLowerCase()))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    u.search = '';
    for (const [k, v] of kept) u.searchParams.append(k, v);
    return u.toString();
  } catch {
    return raw;
  }
}

/**
 * Identity of a media file for dedup purposes: `origin + pathname`, lowercased,
 * with the entire query and fragment dropped.
 *
 * On the CDNs these players use (Cloudflare, BunnyCDN, *.gdls.me, …) a single
 * video is re-requested dozens of times with a fresh signed query string and
 * byte-range params on every seek. Quality variants, by contrast, live at
 * distinct *paths* (`/720/x.mp4`, `/1080/x.mp4`). So the path alone is the
 * right dedup key for progressive files and manifests.
 * @param {string} raw
 * @returns {string}
 */
export function mediaDedupKey(raw) {
  try {
    const u = new URL(raw);
    return (u.origin + u.pathname).toLowerCase();
  } catch {
    return raw;
  }
}

/**
 * Fast, stable, non-cryptographic string hash (FNV-1a) as a short hex id.
 * @param {string} str
 * @returns {string}
 */
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Resolve a possibly-relative URL against a base.
 * @param {string} ref
 * @param {string} base
 * @returns {string}
 */
export function resolveUrl(ref, base) {
  try {
    return new URL(ref, base).toString();
  } catch {
    return ref;
  }
}

/** @param {string} url @returns {string} last path segment without query */
export function basename(url) {
  try {
    const p = new URL(url).pathname;
    return p.substring(p.lastIndexOf('/') + 1) || p;
  } catch {
    return url;
  }
}

/**
 * Derive a filesystem-friendly title from a page title / URL.
 * @param {string} pageTitle
 * @param {string} url
 * @returns {string}
 */
export function deriveTitle(pageTitle, url) {
  const base = (pageTitle || '').trim() || basename(url).replace(/\.[a-z0-9]+$/i, '') || 'video';
  return base
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}
