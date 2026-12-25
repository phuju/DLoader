/**
 * Shared type definitions (JSDoc only — no runtime code).
 *
 * @typedef {'hls' | 'dash' | 'progressive' | 'blob-media' | 'page' | 'unknown'} StreamKind
 *
 * @typedef {Object} Variant
 * @property {string} [resolution]   e.g. "1920x1080"
 * @property {number} [height]
 * @property {number} [bandwidth]    bits per second
 * @property {string} [codecs]
 * @property {'video' | 'audio' | 'muxed'} kind
 * @property {string} [url]          absolute URL of the variant playlist / representation
 * @property {string} [groupId]     HLS audio group / DASH adaptation-set id
 * @property {string} [language]
 *
 * @typedef {Object} StreamCandidate
 * @property {string} id             stable hash of the normalized URL
 * @property {string} url            the manifest / file URL
 * @property {StreamKind} kind
 * @property {string} [mimeType]
 * @property {number} [sizeBytes]
 * @property {number} tabId
 * @property {string} pageUrl
 * @property {string} title
 * @property {Record<string,string>} headers   request headers worth replaying
 * @property {boolean} drm           true if the stream looks DRM-protected
 * @property {string} [drmSystem]    "widevine" | "playready" | "fairplay" | "clearkey"
 * @property {Variant[]} [variants]  populated after the manifest is parsed
 * @property {number} firstSeen
 * @property {number} lastSeen
 *
 * @typedef {Object} StartDownloadRequest
 * @property {string} candidateId
 * @property {string} formatSelector   yt-dlp -f expression
 * @property {'mp4' | 'mkv' | 'audio'} container
 * @property {string} [title]
 */

export {};
