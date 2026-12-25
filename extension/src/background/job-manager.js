/**
 * Download job manager — the single source of truth for every helper download.
 *
 * Lives in the service worker so state survives the popup closing and short SW
 * suspends (mirrored to chrome.storage.session). Implements a small FIFO queue
 * with a configurable concurrency limit, like a normal download manager.
 */

import { MSG } from '../shared/messages.js';
import { startJob, cancelJob, revealFile } from './native-bridge.js';

/**
 * @typedef {Object} Job
 * @property {string} id
 * @property {string} title
 * @property {string} host
 * @property {'progressive'|'hls'|'dash'|'unknown'} kind
 * @property {'mp4'|'mkv'|'audio'} container
 * @property {number} [height]
 * @property {string} url
 * @property {string} formatSelector
 * @property {string|null} mergeFormat
 * @property {Record<string,string>} headers
 * @property {number} [tabId]
 * @property {'queued'|'running'|'merging'|'done'|'error'|'canceled'} state
 * @property {number} pct
 * @property {string} [speed]
 * @property {string} [eta]
 * @property {string} [frag]
 * @property {string} [stage]
 * @property {string} [path]
 * @property {string} [error]
 * @property {number} createdAt
 * @property {number} [startedAt]
 * @property {number} [finishedAt]
 */

const SESSION_KEY = 'dloader-jobs-v1';
const KEEPALIVE_ALARM = 'dloader-keepalive';
const TERMINAL = new Set(['done', 'error', 'canceled']);

function notify(title, message) {
  try {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title,
      message: String(message).slice(0, 300),
    });
  } catch {
    /* notifications may be unavailable */
  }
}

/** @type {Map<string, Job>} */
const jobs = new Map();
let seq = 1;
let restored = false;

// ---- persistence --------------------------------------------------------

async function ensureRestored() {
  if (restored) return;
  restored = true;
  try {
    const stored = await chrome.storage.session.get(SESSION_KEY);
    for (const j of stored[SESSION_KEY] || []) {
      // Anything still in flight when the worker died is lost — the helper
      // kills its child when the port closes.
      if (j.state === 'running' || j.state === 'merging' || j.state === 'queued') {
        j.state = 'error';
        j.error = 'interrupted (browser or extension restarted)';
        j.finishedAt = Date.now();
      }
      jobs.set(j.id, j);
      const n = Number(j.id.replace(/\D/g, ''));
      if (n >= seq) seq = n + 1;
    }
  } catch (e) {
    console.warn('[dloader] job restore failed', e);
  }
}

let persistTimer = null;
function persistSoon() {
  if (persistTimer) return;
  persistTimer = setTimeout(async () => {
    persistTimer = null;
    try {
      await chrome.storage.session.set({ [SESSION_KEY]: [...jobs.values()] });
    } catch (e) {
      console.warn('[dloader] job persist failed', e);
    }
  }, 300);
}

// ---- popup notification (throttled) -----------------------------------

let broadcastTimer = null;
function broadcast(immediate = false) {
  const fire = () => {
    broadcastTimer = null;
    chrome.runtime.sendMessage({ type: MSG.JOBS_UPDATED, jobs: list() }).catch(() => {});
  };
  if (immediate) {
    if (broadcastTimer) {
      clearTimeout(broadcastTimer);
      broadcastTimer = null;
    }
    fire();
    return;
  }
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(fire, 400);
}

// ---- keep-alive while downloading ------------------------------------

chrome.alarms?.onAlarm.addListener((a) => {
  if (a.name === KEEPALIVE_ALARM) {
    // no-op: waking the worker is the whole point
  }
});

function updateKeepalive() {
  const active = [...jobs.values()].some((j) => j.state === 'running' || j.state === 'merging');
  if (active) {
    // 0.5 min is Chrome's floor for alarm periods; enough to keep the worker
    // warm while a download runs (the native port also helps).
    chrome.alarms?.create(KEEPALIVE_ALARM, { periodInMinutes: 0.5 });
  } else {
    chrome.alarms?.clear(KEEPALIVE_ALARM);
  }
}

// ---- queue ------------------------------------------------------------

async function maxConcurrent() {
  try {
    const { maxConcurrent: m } = await chrome.storage.local.get({ maxConcurrent: 3 });
    return Math.min(5, Math.max(1, Number(m) || 3));
  } catch {
    return 3;
  }
}

function runningCount() {
  let n = 0;
  for (const j of jobs.values()) if (j.state === 'running' || j.state === 'merging') n++;
  return n;
}

async function pump() {
  await ensureRestored();
  const limit = await maxConcurrent();
  while (runningCount() < limit) {
    const next = [...jobs.values()]
      .filter((j) => j.state === 'queued')
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!next) break;
    startOne(next);
  }
  updateKeepalive();
}

function stageToState(stage) {
  if (stage === 'merging' || stage === 'extracting audio') return 'merging';
  return 'running';
}

async function startOne(job) {
  job.state = 'running';
  job.startedAt = Date.now();
  job.stage = 'connecting';
  broadcast(true);
  persistSoon();

  const { outDir, useCookies } = await chrome.storage.local.get({
    outDir: '',
    useCookies: false,
  });
  if (job.state !== 'running') return; // canceled while reading settings

  const { done } = startJob(
    {
      url: job.url,
      kind: job.kind,
      formatSelector: job.formatSelector,
      mergeFormat: job.mergeFormat,
      container: job.container,
      headers: job.headers,
      title: job.title,
      outDir,
      useCookies,
    },
    (p) => {
      if (p.stage === 'queued') return; // cosmetic tick from native-bridge
      job.state = stageToState(p.stage);
      if (typeof p.pct === 'number') job.pct = Math.max(0, Math.min(100, p.pct));
      job.speed = p.speed;
      job.eta = p.eta;
      job.frag = p.frag;
      job.stage = p.stage;
      broadcast();
      persistSoon();
    },
    job.id,
  );

  done
    .then((r) => {
      job.state = 'done';
      job.pct = 100;
      job.path = r.path;
      job.stage = undefined;
      job.finishedAt = Date.now();
      notify('Download complete', job.title);
    })
    .catch((e) => {
      const msg = String(e?.message || e);
      job.state = msg === 'canceled' ? 'canceled' : 'error';
      if (job.state === 'error') {
        job.error = msg;
        notify('Download failed', `${job.title} — ${msg}`);
      }
      job.finishedAt = Date.now();
    })
    .finally(() => {
      broadcast(true);
      persistSoon();
      pump();
    });
}

// ---- public API -----------------------------------------------------

/** @returns {Job[]} newest first */
export function list() {
  return [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * @param {Omit<Job,'id'|'state'|'pct'|'createdAt'>} spec
 * @returns {Promise<{ jobId: string, state: string }>}
 */
export async function enqueue(spec) {
  await ensureRestored();
  const id = `j${seq++}`;
  /** @type {Job} */
  const job = {
    id,
    title: spec.title || 'video',
    host: spec.host || '',
    kind: spec.kind,
    container: spec.container,
    height: spec.height,
    url: spec.url,
    formatSelector: spec.formatSelector,
    mergeFormat: spec.mergeFormat ?? null,
    headers: spec.headers || {},
    tabId: spec.tabId,
    state: 'queued',
    pct: 0,
    createdAt: Date.now(),
  };
  jobs.set(id, job);
  broadcast(true);
  persistSoon();
  pump();
  return { jobId: id, state: job.state };
}

/** @param {string} id */
export async function cancel(id) {
  await ensureRestored();
  const job = jobs.get(id);
  if (!job) return;
  if (job.state === 'queued') {
    job.state = 'canceled';
    job.finishedAt = Date.now();
    broadcast(true);
    persistSoon();
  } else if (job.state === 'running' || job.state === 'merging') {
    if (!cancelJob(id)) {
      // not handed to the helper yet
      job.state = 'canceled';
      job.finishedAt = Date.now();
      broadcast(true);
      persistSoon();
      pump();
    }
    // otherwise done.catch in startOne flips state to 'canceled'
  }
}

/** @param {string} id */
export async function retry(id) {
  await ensureRestored();
  const old = jobs.get(id);
  if (!old) return;
  jobs.delete(id);
  return enqueue({
    title: old.title,
    host: old.host,
    kind: old.kind,
    container: old.container,
    height: old.height,
    url: old.url,
    formatSelector: old.formatSelector,
    mergeFormat: old.mergeFormat,
    headers: old.headers,
    tabId: old.tabId,
  });
}

/** @param {string} id */
export async function clear(id) {
  await ensureRestored();
  const job = jobs.get(id);
  if (job && TERMINAL.has(job.state)) {
    jobs.delete(id);
    broadcast(true);
    persistSoon();
  }
}

export async function clearFinished() {
  await ensureRestored();
  let changed = false;
  for (const [id, job] of jobs) {
    if (TERMINAL.has(job.state)) {
      jobs.delete(id);
      changed = true;
    }
  }
  if (changed) {
    broadcast(true);
    persistSoon();
  }
}

/** @param {string} id */
export async function reveal(id) {
  await ensureRestored();
  const job = jobs.get(id);
  if (job?.path) revealFile(job.path);
}

/** Called once from the service worker on startup. */
export async function initJobManager() {
  await ensureRestored();
  updateKeepalive();
  broadcast(true);
}
