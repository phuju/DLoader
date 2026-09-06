/**
 * After a HLS/DASH candidate is registered, fetch its manifest once from the
 * service worker and parse out the variant list + DRM status, then merge the
 * result back into the registry so the popup can show real qualities.
 *
 * The worker's fetch carries the extension's own origin, not the page's. Most
 * public manifests allow this; when they don't (403/CORS-less opaque), we just
 * keep the candidate without variants and let the helper figure it out.
 */

import { parseHls } from './parsers/hls.js';
import { parseDash } from './parsers/dash.js';
import { upsert, getCandidate } from './stream-registry.js';

const inFlight = new Set();

/**
 * @param {number} tabId
 * @param {string} candidateId
 */
export async function enrich(tabId, candidateId) {
  const key = `${tabId}:${candidateId}`;
  if (inFlight.has(key)) return;
  const cand = await getCandidate(tabId, candidateId);
  if (!cand) return;
  if (cand.variants && cand.variants.length) return;
  if (cand.kind !== 'hls' && cand.kind !== 'dash') return;

  inFlight.add(key);
  try {
    const res = await fetch(cand.url, {
      credentials: 'omit',
      headers: pickHeaders(cand.headers),
    });
    if (!res.ok) return;
    const body = await res.text();

    let parsed;
    if (cand.kind === 'hls') parsed = parseHls(body, cand.url);
    else parsed = parseDash(body);

    await upsert({
      url: cand.url,
      kind: cand.kind,
      tabId,
      variants: parsed.variants,
      drm: parsed.drm || cand.drm,
      drmSystem: parsed.drmSystem ?? cand.drmSystem,
    });
  } catch (e) {
    // opaque / blocked — non-fatal
    console.debug('[dloader] manifest enrich failed', cand.url, String(e));
  } finally {
    inFlight.delete(key);
  }
}

/** Only forward Referer/Origin on the sub-fetch; never Cookie from another site. */
function pickHeaders(headers) {
  /** @type {Record<string,string>} */
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = k.toLowerCase();
    if (lk === 'referer' || lk === 'origin') out[k] = v;
  }
  return out;
}
