import { MSG } from '../shared/messages.js';
import { heightChoices } from '../background/format.js';

const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
const helperPill = document.getElementById('helper-pill');
const versionEl = document.getElementById('version');
const rowTpl = document.getElementById('row-tpl');

const downloadsSection = document.getElementById('downloads');
const jobListEl = document.getElementById('job-list');
const jobTpl = document.getElementById('job-tpl');

let activeTabId = null;
/** id-set currently rendered in the detection list, to skip no-op rebuilds */
let renderedKey = '';

document.getElementById('open-options').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});
document.getElementById('clear-finished').addEventListener('click', (e) => {
  e.preventDefault();
  send({ type: MSG.CLEAR_FINISHED });
});

versionEl.textContent = 'v' + chrome.runtime.getManifest().version;

init();

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  refreshHelper();
  refreshList();
  refreshJobs();
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === MSG.CANDIDATES_UPDATED && msg.tabId === activeTabId) {
    refreshList();
  } else if (msg.type === MSG.JOBS_UPDATED) {
    renderJobs(msg.jobs || []);
  }
});

// ---- helper status --------------------------------------------------

async function refreshHelper() {
  helperPill.textContent = 'helper…';
  helperPill.className = 'pill pill-unknown';
  const res = await send({ type: MSG.GET_HELPER_STATUS });
  if (res?.ok) {
    helperPill.textContent = 'helper ready';
    helperPill.className = 'pill pill-ok';
    helperPill.title = `yt-dlp ${res.versions?.ytDlpVersion || '?'} · ffmpeg ${
      res.versions?.ffmpegVersion || '?'
    }`;
  } else {
    helperPill.textContent = 'helper missing';
    helperPill.className = 'pill pill-bad';
    helperPill.title = (res && res.error) || 'run installer/install.sh';
  }
}

// ---- detected streams ---------------------------------------------

async function refreshList() {
  const res = await send({ type: MSG.GET_CANDIDATES, tabId: activeTabId });
  const { hideDrm } = await chrome.storage.local.get({ hideDrm: false });
  const candidates = (res?.candidates || []).filter(
    (c) => c.kind !== 'unknown' && !(hideDrm && c.drm),
  );
  const key = candidates
    .map((c) => `${c.id}:${c.drm ? 1 : 0}:${c.variants?.length || 0}`)
    .join(',');
  if (key === renderedKey) return; // nothing material changed — keep the DOM
  renderedKey = key;

  listEl.replaceChildren();
  emptyEl.hidden = candidates.length > 0;
  for (const c of candidates) listEl.append(renderRow(c));
}

function renderRow(c) {
  const node = rowTpl.content.firstElementChild.cloneNode(true);
  node.dataset.candidateId = c.id;

  node.querySelector('.row-title').textContent = c.title || c.url;
  const bits = [c.kind === 'page' ? 'YOUTUBE' : c.kind.toUpperCase()];
  if (c.sizeBytes) bits.push(humanSize(c.sizeBytes));
  const vids = (c.variants || []).filter((v) => v.kind !== 'audio');
  if (vids[0]?.height) bits.push(`${vids[0].height}p max`);
  node.querySelector('.row-meta').textContent = bits.join(' · ');

  const qSel = node.querySelector('.sel-quality');
  const heights = heightChoices(c.variants);
  if (c.kind === 'page') {
    // yt-dlp resolves the real formats at download time, so these are caps.
    for (const h of [2160, 1440, 1080, 720, 480, 360]) {
      qSel.append(new Option(`Up to ${h}p`, String(h)));
    }
    qSel.value = '1080';
  } else if (heights.length) {
    for (const h of heights) qSel.append(new Option(`${h}p`, String(h)));
    qSel.append(new Option('Best available', ''));
  } else {
    qSel.append(new Option('Best available', ''));
    qSel.disabled = true;
  }

  if (c.drm) {
    const drmEl = node.querySelector('.row-drm');
    drmEl.hidden = false;
    drmEl.textContent = `🔒 DRM-protected (${c.drmSystem || 'unknown'}) — cannot download`;
    node.querySelector('.row-controls').hidden = true;
    return node;
  }

  node.querySelector('.btn-dl').addEventListener('click', () => startDownload(c, node));
  return node;
}

async function startDownload(c, rowEl) {
  const height = rowEl.querySelector('.sel-quality').value;
  const container = rowEl.querySelector('.sel-format').value;
  const btn = rowEl.querySelector('.btn-dl');
  btn.disabled = true;

  const res = await send({
    type: MSG.START_DOWNLOAD,
    tabId: activeTabId,
    candidateId: c.id,
    height: height ? Number(height) : undefined,
    container,
  });

  if (res?.error) {
    flash(rowEl, res.error, true);
  } else if (res?.via === 'chrome.downloads') {
    flash(rowEl, 'Downloading via browser…', false);
  } else {
    flash(rowEl, '✓ Added to downloads', false);
    refreshJobs();
  }
  setTimeout(() => {
    btn.disabled = false;
  }, 1200);
}

function flash(rowEl, text, isError) {
  const meta = rowEl.querySelector('.row-meta');
  const orig = meta.textContent;
  meta.textContent = text;
  meta.style.color = isError ? 'var(--danger)' : 'var(--muted)';
  setTimeout(() => {
    meta.textContent = orig;
    meta.style.color = '';
  }, 3000);
}

// ---- downloads panel --------------------------------------------

async function refreshJobs() {
  const res = await send({ type: MSG.GET_JOBS });
  renderJobs(res?.jobs || []);
}

const BADGE = {
  queued: 'Queued',
  running: 'Downloading',
  merging: 'Merging…',
  done: 'Done',
  error: 'Failed',
  canceled: 'Canceled',
};

function renderJobs(jobs) {
  downloadsSection.hidden = jobs.length === 0;
  jobListEl.replaceChildren();
  for (const j of jobs) jobListEl.append(renderJob(j));
}

function renderJob(j) {
  const node = jobTpl.content.firstElementChild.cloneNode(true);
  node.dataset.jobId = j.id;
  node.classList.add('state-' + j.state);

  node.querySelector('.job-title').textContent = j.title || j.url;

  const badge = node.querySelector('.job-badge');
  let label = BADGE[j.state] || j.state;
  if (j.state === 'running') {
    label = j.stage === 'connecting' ? 'Connecting…' : `Downloading ${Math.round(j.pct || 0)}%`;
  }
  badge.textContent = label;
  badge.classList.add('is-' + j.state);

  const bar = node.querySelector('.job-bar');
  bar.value = j.state === 'done' ? 100 : Math.max(0, Math.min(100, j.pct || 0));
  if (j.state === 'queued' || (j.state === 'running' && j.stage === 'connecting')) {
    bar.removeAttribute('value'); // indeterminate
  }

  const stats = node.querySelector('.job-stats');
  if (j.state === 'error') {
    stats.textContent = j.error || 'failed';
    stats.title = j.error || '';
  } else if (j.state === 'done') {
    stats.textContent = j.path || 'saved';
    stats.title = j.path || '';
  } else if (j.state === 'running' || j.state === 'merging') {
    stats.textContent = [
      j.speed,
      j.eta ? 'ETA ' + j.eta : null,
      j.frag ? 'frag ' + j.frag : null,
    ]
      .filter(Boolean)
      .join(' · ');
  } else {
    stats.textContent = '';
  }

  wireAction(node, '.act-cancel', ['queued', 'running', 'merging'].includes(j.state), () =>
    send({ type: MSG.CANCEL_DOWNLOAD, jobId: j.id }),
  );
  wireAction(node, '.act-reveal', j.state === 'done', () =>
    send({ type: MSG.REVEAL_FILE, jobId: j.id }),
  );
  wireAction(node, '.act-retry', j.state === 'error' || j.state === 'canceled', () =>
    send({ type: MSG.RETRY_JOB, jobId: j.id }).then(refreshJobs),
  );
  wireAction(node, '.act-dismiss', ['done', 'error', 'canceled'].includes(j.state), () =>
    send({ type: MSG.CLEAR_JOB, jobId: j.id }).then(refreshJobs),
  );

  return node;
}

function wireAction(node, sel, show, fn) {
  const btn = node.querySelector(sel);
  btn.hidden = !show;
  if (show) btn.addEventListener('click', fn);
}

// ---- util --------------------------------------------------------

function send(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (r) => {
      if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
      else resolve(r);
    });
  });
}

function humanSize(n) {
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
