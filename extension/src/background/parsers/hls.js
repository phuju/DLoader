/**
 * Minimal HLS master-playlist parser — enough to list selectable qualities and
 * to detect encryption. Not a full RFC 8216 implementation.
 */

import { resolveUrl } from '../util.js';

/** @typedef {import('../../shared/types.js').Variant} Variant */

/**
 * @param {string} text  playlist body
 * @param {string} baseUrl  URL the playlist was fetched from
 * @returns {{ variants: Variant[], drm: boolean, drmSystem?: string, isMaster: boolean }}
 */
export function parseHls(text, baseUrl) {
  const lines = text.split(/\r?\n/);
  /** @type {Variant[]} */
  const variants = [];
  /** @type {Map<string, Variant>} */
  const audioGroups = new Map();
  let drm = false;
  let drmSystem;
  let isMaster = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-SESSION-KEY') || line.startsWith('#EXT-X-KEY')) {
      const attrs = parseAttrs(line.slice(line.indexOf(':') + 1));
      const method = (attrs.METHOD || '').toUpperCase();
      if (method && method !== 'NONE') {
        const fmt = (attrs.KEYFORMAT || '').toLowerCase();
        if (fmt.includes('widevine')) drmSystem = 'widevine';
        else if (fmt.includes('playready') || fmt.includes('microsoft')) drmSystem = 'playready';
        else if (fmt.includes('fairplay') || fmt.includes('streamingkeydelivery'))
          drmSystem = 'fairplay';
        else if (fmt.includes('identity') || method === 'AES-128') drmSystem = 'clearkey';
        // AES-128 / SAMPLE-AES with an "identity" key URI is *not* DRM — yt-dlp
        // fetches the key and decrypts. Only vendor keyformats are true DRM.
        if (drmSystem && drmSystem !== 'clearkey') drm = true;
      }
      continue;
    }

    if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = parseAttrs(line.slice('#EXT-X-MEDIA:'.length));
      if ((a.TYPE || '').toUpperCase() === 'AUDIO') {
        const v = {
          kind: 'audio',
          groupId: a['GROUP-ID'],
          language: a.LANGUAGE,
          url: a.URI ? resolveUrl(a.URI, baseUrl) : undefined,
          codecs: undefined,
        };
        if (a['GROUP-ID']) audioGroups.set(a['GROUP-ID'], v);
      }
      continue;
    }

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      isMaster = true;
      const a = parseAttrs(line.slice('#EXT-X-STREAM-INF:'.length));
      const uri = lines[i + 1]?.trim();
      const res = a.RESOLUTION;
      variants.push({
        kind: 'video',
        resolution: res,
        height: res ? Number(res.split('x')[1]) : undefined,
        bandwidth: a.BANDWIDTH ? Number(a.BANDWIDTH) : undefined,
        codecs: a.CODECS ? a.CODECS.replace(/"/g, '') : undefined,
        url: uri && !uri.startsWith('#') ? resolveUrl(uri, baseUrl) : undefined,
        groupId: a.AUDIO,
      });
    }
  }

  // Not a master playlist: it's a media playlist (single rendition).
  if (!isMaster && variants.length === 0) {
    variants.push({ kind: 'muxed', url: baseUrl });
  }

  variants.sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0));

  return { variants, drm, drmSystem, isMaster };
}

/** Parse `KEY=VALUE,KEY="v,v",KEY=v` attribute lists. */
function parseAttrs(str) {
  /** @type {Record<string,string>} */
  const out = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let m;
  while ((m = re.exec(str))) {
    out[m[1]] = m[3] !== undefined ? m[3] : m[2];
  }
  return out;
}
