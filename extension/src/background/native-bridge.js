/**
 * Thin wrapper over chrome.runtime.connectNative for the DLoader helper.
 *
 * We keep one long-lived port while jobs are active and tear it down when idle.
 * Messages are routed by `id` back to per-job callbacks.
 */

import { NATIVE_HOST, HELPER } from '../shared/messages.js';

/** @type {chrome.runtime.Port | null} */
let port = null;
let nextId = 1;

/** id -> { onProgress, onDone, onError } */
const jobs = new Map();
/** resolve fns waiting for the next pong */
const pingWaiters = new Set();

function connect() {
  if (port) return port;
  port = chrome.runtime.connectNative(NATIVE_HOST);
  port.onMessage.addListener(handleMessage);
  port.onDisconnect.addListener(() => {
    const err = chrome.runtime.lastError?.message || 'helper disconnected';
    port = null;
    for (const w of pingWaiters) w({ ok: false, error: err });
    pingWaiters.clear();
    for (const [, cbs] of jobs) cbs.onError?.(err);
    jobs.clear();
  });
  return port;
}

function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === HELPER.REVEALED) {
    maybeIdleDisconnect();
    return;
  }
  if (msg.type === HELPER.PONG) {
    for (const w of pingWaiters) w({ ok: true, versions: msg });
    pingWaiters.clear();
    maybeIdleDisconnect();
    return;
  }
  const cbs = jobs.get(msg.id);
  if (!cbs) return;
  if (msg.type === HELPER.PROGRESS) cbs.onProgress?.(msg);
  else if (msg.type === HELPER.DONE) {
    cbs.onDone?.(msg);
    jobs.delete(msg.id);
    maybeIdleDisconnect();
  } else if (msg.type === HELPER.ERROR) {
    cbs.onError?.(msg.message || 'unknown helper error');
    jobs.delete(msg.id);
    maybeIdleDisconnect();
  }
}

function maybeIdleDisconnect() {
  if (jobs.size === 0 && pingWaiters.size === 0 && port) {
    try {
      port.disconnect();
    } catch {
      /* ignore */
    }
    port = null;
  }
}

/**
 * Check whether the helper is installed and responsive.
 * @returns {Promise<{ ok: boolean, versions?: any, error?: string }>}
 */
export function pingHelper(timeoutMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => {
      if (settled) return;
      settled = true;
      pingWaiters.delete(done);
      resolve(r);
    };
    try {
      const p = connect();
      pingWaiters.add(done);
      p.postMessage({ type: HELPER.PING });
    } catch (e) {
      done({ ok: false, error: String(e?.message || e) });
      return;
    }
    setTimeout(() => done({ ok: false, error: 'helper timed out' }), timeoutMs);
  });
}

/**
 * Start a download job.
 * @param {object} spec  { url, kind, formatSelector, container, headers, title, outDir? }
 * @param {(p: any) => void} onProgress
 * @returns {{ id: string, done: Promise<{ path: string }> }}
 */
export function startJob(spec, onProgress, id = String(nextId++)) {
  const done = new Promise((resolve, reject) => {
    let p;
    try {
      p = connect();
    } catch (e) {
      reject(new Error(String(e?.message || e)));
      return;
    }
    jobs.set(id, {
      onProgress,
      onDone: (m) => resolve({ path: m.path }),
      onError: (e) => reject(new Error(e)),
    });
    p.postMessage({ type: HELPER.START, id, ...spec });
  });
  // Cosmetic "queued" tick — deferred so the caller's `const { id } = startJob()`
  // binding is initialized before its onProgress closure runs (avoids a TDZ throw).
  queueMicrotask(() =>
    onProgress?.({ type: HELPER.PROGRESS, id, jobId: id, stage: 'queued', pct: 0 }),
  );
  return { id, done };
}

/** @param {string} id */
export function cancelJob(id) {
  if (!port || !jobs.has(id)) return false;
  port.postMessage({ type: HELPER.CANCEL, id });
  return true;
}

/**
 * Ask the helper to reveal a finished file in the OS file manager.
 * Opens (and, if needed, briefly holds) the native port.
 * @param {string} path
 */
export function revealFile(path) {
  if (!path) return;
  try {
    const p = connect();
    p.postMessage({ type: HELPER.REVEAL, path });
    // Do NOT disconnect synchronously — that races the outgoing message and the
    // helper never sees it. Wait for the {type:'revealed'} ack (handleMessage),
    // with a safety net in case the ack is lost.
    setTimeout(maybeIdleDisconnect, 3000);
  } catch (e) {
    console.warn('[dloader] revealFile failed', e);
  }
}
