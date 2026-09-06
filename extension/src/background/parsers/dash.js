/**
 * Minimal DASH MPD parser — lists selectable video/audio representations and
 * detects ContentProtection (DRM). Uses DOMParser (available in MV3 workers via
 * self.DOMParser? — no). Service workers lack DOMParser, so we do a small
 * regex/string parse instead. Good enough for quality listing.
 */

/** @typedef {import('../../shared/types.js').Variant} Variant */

const KNOWN_DRM = {
  'edef8ba9-79d6-4ace-a3c8-27dcd51d21ed': 'widevine',
  '9a04f079-9840-4286-ab92-e65be0885f95': 'playready',
  '94ce86fb-07ff-4f43-adb8-93d2fa968ca2': 'fairplay',
  'e2719d58-a985-b3c9-781a-b030af78d30e': 'clearkey',
};

/**
 * @param {string} xml
 * @returns {{ variants: Variant[], drm: boolean, drmSystem?: string }}
 */
export function parseDash(xml) {
  /** @type {Variant[]} */
  const variants = [];
  let drm = false;
  let drmSystem;

  // ContentProtection schemeIdUri="urn:uuid:...."
  const cpRe = /schemeIdUri\s*=\s*"urn:uuid:([0-9a-fA-F-]+)"/g;
  let cp;
  while ((cp = cpRe.exec(xml))) {
    const sys = KNOWN_DRM[cp[1].toLowerCase()];
    if (sys && sys !== 'clearkey') {
      drm = true;
      drmSystem = sys;
    }
  }

  // Walk AdaptationSet blocks so we can attach mimeType/contentType to each rep.
  const asRe = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/g;
  let as;
  while ((as = asRe.exec(xml))) {
    const asAttrs = as[1];
    const body = as[2];
    const contentType =
      attr(asAttrs, 'contentType') ||
      (attr(asAttrs, 'mimeType') || '').split('/')[0] ||
      '';
    const lang = attr(asAttrs, 'lang');

    const repRe = /<Representation\b([^>]*)(?:\/>|>([\s\S]*?)<\/Representation>)/g;
    let rep;
    while ((rep = repRe.exec(body))) {
      const ra = rep[1];
      const w = Number(attr(ra, 'width'));
      const h = Number(attr(ra, 'height'));
      const bw = Number(attr(ra, 'bandwidth'));
      const codecs = attr(ra, 'codecs');
      const kind =
        contentType === 'video' || h
          ? 'video'
          : contentType === 'audio'
            ? 'audio'
            : 'muxed';
      variants.push({
        kind,
        resolution: w && h ? `${w}x${h}` : undefined,
        height: h || undefined,
        bandwidth: Number.isFinite(bw) ? bw : undefined,
        codecs: codecs || undefined,
        language: lang || undefined,
      });
    }
  }

  variants.sort(
    (a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0),
  );
  return { variants, drm, drmSystem };
}

function attr(str, name) {
  const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(str);
  return m ? m[1] : '';
}
