/**
 * Per-tab registry of detected stream candidates.
 *
 * The registry lives only in the service-worker's memory. MV3 can suspend the
 * worker, but webRequest events wake it again; losing the registry on suspend is
 * acceptable because a page reload / re-poll rebuilds it. For resilience against
 * short idle-suspends we also mirror it into chrome.storage.session.
 */

import { normalizeUrl, mediaDedupKey, hashString } from './util.js';

/** Kinds whose identity is the URL path, not the full query string. */
const PATH_KEYED = new Set(['progressive', 'hls', 'dash', 'unknown']);

/** @typedef {import('../shared/types.js').StreamCandidate} StreamCandidate */

// Bump when the candidate id scheme changes so stale entries from an older
// build are dropped instead of lingering un-mergeable.
const SESSION_KEY = 'stream-registry-v2';

/** @type {Map<number, Map<string, StreamCandidate>>} tabId -> (candidateId -> candidate) */
const byTab = new Map();

let restored = false;
const listeners = new Set();

/** Restore from session storage once per worker lifetime. */
async function ensureRestored() {
  if (restored) return;
  restored = true;
  try {
    const stored = await chrome.storage.session.get(SESSION_KEY);
    const raw = stored[SESSION_KEY];
    if (raw && typeof raw === 'object') {
      for (const [tabId, list] of Object.entries(raw)) {
        const inner = new Map();
        for (const c of list) inner.set(c.id, c);
        byTab.set(Number(tabId), inner);
      }
    }
  } catch (e) {
    console.warn('[dloader] registry restore failed', e);
  }
}

async function persist() {
  try {
    /** @type {Record<number, StreamCandidate[]>} */
    const raw = {};
    for (const [tabId, inner] of byTab) raw[tabId] = [...inner.values()];
    await chrome.storage.session.set({ [SESSION_KEY]: raw });
  } catch (e) {
    console.warn('[dloader] registry persist failed', e);
  }
}

function emit(tabId) {
  for (const fn of listeners) {
    try {
      fn(tabId);
    } catch (e) {
      console.warn('[dloader] registry listener threw', e);
    }
  }
}

/** tabId -> last-emitted shape string, so we skip no-op notifications. */
const lastShape = new Map();

/**
 * A cheap fingerprint of what the popup actually renders for a tab. Excludes
 * volatile fields (lastSeen, url token, sizeBytes) so a video that keeps
 * playing — refreshing the same candidate many times per second — does not
 * spam the popup and wipe its download rows.
 * @param {number} tabId
 */
function shapeOf(tabId) {
  const inner = byTab.get(tabId);
  if (!inner) return '';
  return [...inner.values()]
    .map((c) => `${c.id}:${c.kind}:${c.drm ? 1 : 0}:${c.variants?.length || 0}`)
    .sort()
    .join('|');
}

/** emit() only if the rendered shape for this tab changed. */
function emitIfChanged(tabId) {
  const s = shapeOf(tabId);
  if (lastShape.get(tabId) === s) return;
  lastShape.set(tabId, s);
  emit(tabId);
}

/** @param {(tabId: number) => void} fn */
export function onChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Insert or merge a candidate. Returns the stored candidate.
 * @param {Partial<StreamCandidate> & { url: string, kind: string, tabId: number }} input
 * @returns {Promise<StreamCandidate>}
 */
export async function upsert(input) {
  await ensureRestored();
  const dedupKey = PATH_KEYED.has(input.kind)
    ? mediaDedupKey(input.url)
    : normalizeUrl(input.url);
  const id = hashString(`${input.tabId}::${dedupKey}`);
  const now = Date.now();

  let inner = byTab.get(input.tabId);
  if (!inner) {
    inner = new Map();
    byTab.set(input.tabId, inner);
  }

  const existing = inner.get(id);
  // Never downgrade a classified stream back to 'unknown' (a stray segment
  // sighting sharing the same path key must not clobber a real classification).
  const kind =
    input.kind === 'unknown' && existing && existing.kind !== 'unknown'
      ? existing.kind
      : input.kind;
  // Keep the largest size ever seen — a 206 partial range reports the chunk
  // length, not the whole file.
  const sizeBytes = Math.max(
    Number(input.sizeBytes) || 0,
    Number(existing?.sizeBytes) || 0,
  ) || undefined;
  /** @type {StreamCandidate} */
  const merged = {
    id,
    url: input.url, // adopt the freshest (signed) URL for the eventual download
    kind,
    mimeType: input.mimeType ?? existing?.mimeType,
    sizeBytes,
    tabId: input.tabId,
    pageUrl: input.pageUrl ?? existing?.pageUrl ?? '',
    title: input.title ?? existing?.title ?? '',
    headers: { ...(existing?.headers ?? {}), ...(input.headers ?? {}) },
    drm: input.drm ?? existing?.drm ?? false,
    drmSystem: input.drmSystem ?? existing?.drmSystem,
    variants: input.variants ?? existing?.variants,
    firstSeen: existing?.firstSeen ?? now,
    lastSeen: now,
  };
  inner.set(id, merged);
  await persist();
  emitIfChanged(input.tabId);
  return merged;
}

/** @param {number} tabId @returns {Promise<StreamCandidate[]>} */
export async function getForTab(tabId) {
  await ensureRestored();
  const inner = byTab.get(tabId);
  if (!inner) return [];
  return [...inner.values()].sort((a, b) => b.lastSeen - a.lastSeen);
}

/** @param {number} tabId @param {string} candidateId */
export async function getCandidate(tabId, candidateId) {
  await ensureRestored();
  return byTab.get(tabId)?.get(candidateId);
}

/** Drop everything for a tab (navigation / close). @param {number} tabId */
export async function clearTab(tabId) {
  await ensureRestored();
  if (byTab.delete(tabId)) {
    lastShape.delete(tabId);
    await persist();
    emit(tabId);
  }
}

/** @param {number} tabId @returns {Promise<number>} */
export async function countForTab(tabId) {
  const list = await getForTab(tabId);
  return list.filter((c) => !c.drm).length;
}
