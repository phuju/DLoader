/**
 * Watches network traffic in every tab via chrome.webRequest and feeds
 * stream candidates into the registry.
 *
 * webRequest can only *observe* here (no blocking) — that is all we need and it
 * still works under MV3. We look at two signals:
 *   1. the response Content-Type   (authoritative, seen in onHeadersReceived)
 *   2. the URL path / extension     (fallback, seen earlier in onBeforeSendHeaders)
 *
 * Request headers worth replaying (Referer, User-Agent, Origin, Cookie) are
 * captured in onBeforeSendHeaders and stashed until the response type is known.
 */

import { upsert } from './stream-registry.js';
import { deriveTitle } from './util.js';

/** requestId -> { headers, url, method } captured pre-flight */
const pending = new Map();

const REPLAY_HEADERS = new Set(['referer', 'user-agent', 'origin', 'cookie']);

// URL-extension hints (checked against the path, query stripped)
const EXT_HLS = /\.m3u8(\?|$)/i;
const EXT_DASH = /\.mpd(\?|$)/i;
const EXT_PROGRESSIVE = /\.(mp4|m4v|webm|mov|ogv)(\?|$)/i;
const EXT_SEGMENT = /\.(ts|m4s)(\?|$)/i;
const PATH_INIT_SEG = /\/init(-\d+)?\.(mp4|m4s)(\?|$)/i;

// Content-Type hints
const CT_HLS = /(application|audio|video)\/(x-mpegurl|vnd\.apple\.mpegurl)/i;
const CT_DASH = /application\/dash\+xml/i;
const CT_PROGRESSIVE = /^(video)\/(mp4|webm|quicktime|ogg|x-m4v)/i;
const CT_SEGMENT = /^(video\/mp2t|application\/octet-stream)$/i;

/** @param {string} url */
function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** @param {string} url */
function pathOf(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/**
 * @param {string} url
 * @param {string | undefined} contentType
 * @returns {{ kind: import('../shared/types.js').StreamKind, confident: boolean } | null}
 */
function classify(url, contentType) {
  // YouTube's media chunks are not playable files; see youtube.js.
  if (/(^|\.)googlevideo\.com$/.test(hostOf(url))) return null;

  const ct = (contentType || '').toLowerCase().split(';')[0].trim();
  const path = pathOf(url);

  if (CT_HLS.test(ct) || EXT_HLS.test(path)) return { kind: 'hls', confident: true };
  if (CT_DASH.test(ct) || EXT_DASH.test(path)) return { kind: 'dash', confident: true };

  // A media segment on its own is not a candidate, but it tells us a stream is
  // *playing* in this tab even when the manifest request was missed or came from
  // a service worker. We surface a low-confidence marker the manifest parser or
  // DOM scanner can upgrade later.
  if (EXT_SEGMENT.test(path) || PATH_INIT_SEG.test(path)) {
    return { kind: 'unknown', confident: false };
  }

  if (CT_PROGRESSIVE.test(ct)) return { kind: 'progressive', confident: true };
  if (EXT_PROGRESSIVE.test(path) && !EXT_SEGMENT.test(path)) {
    return { kind: 'progressive', confident: false };
  }
  return null;
}

/** DRM heuristics from URL shape (manifest bodies are inspected later). */
function sniffDrm(url) {
  const u = url.toLowerCase();
  if (u.includes('/widevine') || u.includes('wvm=') || u.includes('drm=widevine'))
    return 'widevine';
  if (u.includes('playready') || u.includes('/pr/')) return 'playready';
  if (u.includes('fairplay') || u.includes('fps')) return 'fairplay';
  return null;
}

function onBeforeSendHeaders(details) {
  if (details.tabId < 0) return;
  /** @type {Record<string,string>} */
  const headers = {};
  for (const h of details.requestHeaders || []) {
    if (REPLAY_HEADERS.has(h.name.toLowerCase()) && h.value) {
      headers[h.name] = h.value;
    }
  }
  pending.set(details.requestId, { headers, url: details.url, method: details.method });
  // bound memory
  if (pending.size > 2000) {
    const first = pending.keys().next().value;
    pending.delete(first);
  }
}

async function onHeadersReceived(details) {
  const stash = pending.get(details.requestId);
  pending.delete(details.requestId);
  if (details.tabId < 0) return;

  let contentType;
  let contentLength;
  let contentRangeTotal;
  for (const h of details.responseHeaders || []) {
    const n = h.name.toLowerCase();
    if (n === 'content-type') contentType = h.value;
    else if (n === 'content-length') contentLength = Number(h.value);
    else if (n === 'content-range') {
      // "bytes 0-1048575/246857216"  ->  246857216
      const m = /\/(\d+)\s*$/.exec(h.value || '');
      if (m) contentRangeTotal = Number(m[1]);
    }
  }
  const isPartial = details.statusCode === 206;
  // A sub-1 MiB partial with no known total is a probe/seek, not the file.
  if (isPartial && !Number.isFinite(contentRangeTotal) && (contentLength || 0) < 1_048_576) {
    return;
  }
  const fullSize = Number.isFinite(contentRangeTotal)
    ? contentRangeTotal
    : Number.isFinite(contentLength) && !isPartial
      ? contentLength
      : undefined;

  const verdict = classify(details.url, contentType);
  if (!verdict) return;
  if (verdict.kind === 'unknown') {
    // segment sighting — record a placeholder so the popup can say
    // "a stream is playing but the manifest wasn't captured; reload the page".
    await upsert({
      url: details.url.replace(/[^/]*$/, '') || details.url,
      kind: 'unknown',
      tabId: details.tabId,
      headers: stash?.headers ?? {},
      mimeType: contentType,
    });
    return;
  }

  let tab;
  try {
    tab = await chrome.tabs.get(details.tabId);
  } catch {
    /* tab gone */
  }

  const drmSystem = sniffDrm(details.url);
  await upsert({
    url: details.url,
    kind: verdict.kind,
    tabId: details.tabId,
    pageUrl: tab?.url ?? details.initiator ?? '',
    title: deriveTitle(tab?.title ?? '', details.url),
    headers: stash?.headers ?? {},
    mimeType: contentType,
    sizeBytes: fullSize,
    drm: Boolean(drmSystem),
    drmSystem: drmSystem ?? undefined,
  });
}

export function startRequestMonitor() {
  const filter = { urls: ['<all_urls>'] };
  chrome.webRequest.onBeforeSendHeaders.addListener(onBeforeSendHeaders, filter, [
    'requestHeaders',
    'extraHeaders',
  ]);
  chrome.webRequest.onHeadersReceived.addListener(onHeadersReceived, filter, [
    'responseHeaders',
    'extraHeaders',
  ]);
  chrome.webRequest.onErrorOccurred.addListener((d) => pending.delete(d.requestId), filter);
  console.log('[dloader] request monitor started');
}
