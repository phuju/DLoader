/**
 * YouTube plays through MediaSource, so there is no file or manifest for the
 * network monitor to capture. Instead we hand the page URL to yt-dlp.
 */

const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const ID = /^[\w-]{11}$/;

/**
 * @param {string | undefined} tabUrl
 * @returns {string | null} canonical watch URL if the tab shows one video
 */
export function youtubeVideoUrl(tabUrl) {
  let u;
  try {
    u = new URL(tabUrl);
  } catch {
    return null;
  }
  if (!HOSTS.has(u.hostname)) return null;
  const id =
    u.pathname === '/watch'
      ? u.searchParams.get('v')
      : /^\/(?:shorts|live)\/([^/]+)/.exec(u.pathname)?.[1];
  return id && ID.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
}

/** "(3) Some video - YouTube" -> "Some video" */
export function youtubeTitle(tabTitle) {
  return (tabTitle || '')
    .replace(/^\(\d+\+?\)\s*/, '')
    .replace(/\s*-\s*YouTube( Music)?$/, '');
}
