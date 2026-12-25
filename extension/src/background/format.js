/**
 * Build a yt-dlp `-f` format selector from a user's quality/container choice.
 *
 * yt-dlp handles the actual manifest re-parse and audio+video muxing; we only
 * need to express intent. Height-capped selectors are more robust than pinning a
 * format id, because ids differ between yt-dlp's view and ours.
 */

/**
 * @param {object} opts
 * @param {number} [opts.height]      target max height, e.g. 1080
 * @param {'mp4'|'mkv'|'audio'} opts.container
 * @param {boolean} [opts.anyCodecAbove1080]  YouTube offers H.264 only up to
 *   1080p, so preferring it would silently cap a 1440p/2160p choice
 * @returns {{ formatSelector: string, mergeFormat: string | null }}
 */
export function buildFormat({ height, container, anyCodecAbove1080 }) {
  if (container === 'audio') {
    return { formatSelector: 'bestaudio/best', mergeFormat: null };
  }

  const cap = height ? `[height<=${height}]` : '';
  // Prefer H.264+AAC in mp4 for compatibility; fall back to any best pair, then
  // any progressive best.
  const mp4Chain =
    `bv*${cap}[vcodec^=avc1]+ba[acodec^=mp4a]/` +
    `bv*${cap}+ba/` +
    `b${cap}/b`;
  const anyChain = `bv*${cap}+ba/b${cap}/b`;

  if (container === 'mkv') {
    return { formatSelector: anyChain, mergeFormat: 'mkv' };
  }
  const highRes = anyCodecAbove1080 && height > 1080;
  return { formatSelector: highRes ? anyChain : mp4Chain, mergeFormat: 'mp4' };
}

/**
 * Distinct selectable heights from a candidate's parsed variants (video only).
 * @param {import('../shared/types.js').Variant[] | undefined} variants
 * @returns {number[]} descending
 */
export function heightChoices(variants) {
  if (!variants) return [];
  const hs = new Set();
  for (const v of variants) {
    if ((v.kind === 'video' || v.kind === 'muxed') && v.height) hs.add(v.height);
  }
  return [...hs].sort((a, b) => b - a);
}
