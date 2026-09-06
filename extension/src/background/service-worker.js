/**
 * DLoader MV3 service worker — orchestrates detection, enrichment, the popup
 * message API, and native-helper downloads.
 */

import { MSG } from '../shared/messages.js';
import { startRequestMonitor } from './request-monitor.js';
import * as registry from './stream-registry.js';
import { enrich } from './manifest-enricher.js';
import { pingHelper } from './native-bridge.js';
import * as jobManager from './job-manager.js';
import { buildFormat } from './format.js';
import { deriveTitle } from './util.js';

startRequestMonitor();
jobManager.initJobManager();

// ---- badge + enrichment on registry changes -------------------------------

registry.onChange(async (tabId) => {
  const list = await registry.getForTab(tabId);
  const n = list.filter((c) => !c.drm).length;
  try {
    await chrome.action.setBadgeText({ tabId, text: n ? String(n) : '' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563eb' });
  } catch {
    /* tab gone */
  }
  // fire-and-forget manifest enrichment for anything missing variants
  for (const c of list) {
    if ((c.kind === 'hls' || c.kind === 'dash') && !(c.variants && c.variants.length)) {
      enrich(tabId, c.id);
    }
  }
  // let an open popup know
  chrome.runtime
    .sendMessage({ type: MSG.CANDIDATES_UPDATED, tabId })
    .catch(() => {});
});

// ---- tab lifecycle -------------------------------------------------------

chrome.tabs.onRemoved.addListener((tabId) => registry.clearTab(tabId));
chrome.webNavigation?.onCommitted?.addListener((d) => {
  if (d.frameId === 0 && d.transitionType !== 'auto_subframe') {
    registry.clearTab(d.tabId);
  }
});
// Fallback when webNavigation permission is absent: clear on main-frame nav.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' && info.url) registry.clearTab(tabId);
});

// ---- popup / content-script message API -----------------------------------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case MSG.GET_CANDIDATES: {
        const tabId = msg.tabId ?? sender.tab?.id;
        sendResponse({ candidates: await registry.getForTab(tabId) });
        break;
      }

      case MSG.GET_HELPER_STATUS: {
        sendResponse(await pingHelper());
        break;
      }

      case MSG.DOM_VIDEOS: {
        const tabId = sender.tab?.id;
        if (tabId != null && Array.isArray(msg.videos)) {
          for (const v of msg.videos) {
            if (!v.src || v.src.startsWith('blob:') || v.src.startsWith('data:')) continue;
            await registry.upsert({
              url: v.src,
              kind: 'progressive',
              tabId,
              pageUrl: sender.tab?.url ?? '',
              title: deriveTitle(msg.pageTitle ?? sender.tab?.title ?? '', v.src),
              headers: {},
            });
          }
        }
        sendResponse({ ok: true });
        break;
      }

      case MSG.START_DOWNLOAD: {
        sendResponse(await handleStart(msg));
        break;
      }

      case MSG.GET_JOBS: {
        sendResponse({ jobs: jobManager.list() });
        break;
      }

      case MSG.CANCEL_DOWNLOAD: {
        await jobManager.cancel(msg.jobId);
        sendResponse({ ok: true });
        break;
      }

      case MSG.RETRY_JOB: {
        await jobManager.retry(msg.jobId);
        sendResponse({ ok: true });
        break;
      }

      case MSG.CLEAR_JOB: {
        await jobManager.clear(msg.jobId);
        sendResponse({ ok: true });
        break;
      }

      case MSG.CLEAR_FINISHED: {
        await jobManager.clearFinished();
        sendResponse({ ok: true });
        break;
      }

      case MSG.REVEAL_FILE: {
        await jobManager.reveal(msg.jobId);
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ error: `unknown message ${msg?.type}` });
    }
  })();
  return true; // async sendResponse
});

/**
 * @param {{ tabId: number, candidateId: string, height?: number,
 *           container: 'mp4'|'mkv'|'audio' }} msg
 */
async function handleStart(msg) {
  const cand = await registry.getCandidate(msg.tabId, msg.candidateId);
  if (!cand) return { error: 'candidate no longer available' };
  if (cand.drm) return { error: `stream is DRM-protected (${cand.drmSystem || 'unknown'})` };

  // Fast path: plain progressive file, no replay headers needed -> chrome.downloads
  if (
    cand.kind === 'progressive' &&
    msg.container !== 'audio' &&
    !cand.headers.Referer &&
    !cand.headers.referer
  ) {
    try {
      const downloadId = await chrome.downloads.download({
        url: cand.url,
        filename: `DLoader/${cand.title || deriveTitle('', cand.url)}.mp4`,
      });
      return { ok: true, via: 'chrome.downloads', downloadId };
    } catch (e) {
      // fall through to helper
      console.debug('[dloader] chrome.downloads failed, using helper', e);
    }
  }

  const { formatSelector, mergeFormat } = buildFormat({
    height: msg.height,
    container: msg.container,
  });

  let hostname = '';
  try {
    hostname = new URL(cand.url).hostname;
  } catch {
    /* ignore */
  }
  console.log('[dloader] enqueue download', {
    host: hostname,
    kind: cand.kind,
    container: msg.container,
    formatSelector,
  });

  const { jobId, state } = await jobManager.enqueue({
    title: cand.title || deriveTitle('', cand.url),
    host: hostname,
    kind: cand.kind,
    container: msg.container,
    height: msg.height,
    url: cand.url,
    formatSelector,
    mergeFormat,
    headers: cand.headers,
    tabId: msg.tabId,
  });

  return { ok: true, via: 'helper', jobId, state };
}
