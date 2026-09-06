/**
 * Content script: reports <video>/<source> elements to the service worker.
 *
 * This catches the case where a page sets a plain URL on <video src> that never
 * shows up as a distinct media request we classify (e.g. cached, or served with
 * a generic content-type). Blob/MediaSource sources are reported too but flagged
 * unusable — the request monitor's captured manifest is the real source there.
 *
 * No module imports: content scripts are injected as classic scripts.
 */

(() => {
  const MSG_DOM_VIDEOS = 'dom-videos';
  let lastPayload = '';

  function collect() {
    const videos = [];
    for (const el of document.querySelectorAll('video, audio')) {
      const srcs = new Set();
      if (el.currentSrc) srcs.add(el.currentSrc);
      if (el.src) srcs.add(el.src);
      for (const s of el.querySelectorAll('source')) {
        if (s.src) srcs.add(s.src);
      }
      for (const src of srcs) {
        videos.push({
          src,
          usable: !src.startsWith('blob:') && !src.startsWith('data:'),
          width: el.videoWidth || undefined,
          height: el.videoHeight || undefined,
          duration: Number.isFinite(el.duration) ? el.duration : undefined,
          tag: el.tagName.toLowerCase(),
        });
      }
    }
    return videos;
  }

  function report() {
    const videos = collect();
    if (!videos.length) return;
    const payload = JSON.stringify(videos);
    if (payload === lastPayload) return;
    lastPayload = payload;
    try {
      chrome.runtime.sendMessage({
        type: MSG_DOM_VIDEOS,
        videos,
        pageTitle: document.title,
      });
    } catch {
      /* worker asleep / context invalidated */
    }
  }

  // initial + on DOM mutations (debounced) + on media events
  const debounced = debounce(report, 800);
  report();
  new MutationObserver(debounced).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  for (const ev of ['loadedmetadata', 'play', 'durationchange']) {
    document.addEventListener(ev, debounced, { capture: true, passive: true });
  }

  function debounce(fn, ms) {
    let t;
    return () => {
      clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }
})();
