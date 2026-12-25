# Changelog

## 0.2.0

- **YouTube** video, Shorts and live pages are now listed, with a quality picker
  (up to 4K) or audio only. Requires `deno` and a current `yt-dlp`.
- The helper can find `yt-dlp`, `ffmpeg` and `deno` when Chrome starts it. Run
  the installer again after upgrading.
- The download folder, browser cookies and "hide DRM" options are now applied.
  If browser cookies can't be read, the download is retried without them.

## 0.1.0

First public release.

- **Detection** — watches network traffic (`chrome.webRequest`) and the DOM to
  find HLS (`.m3u8`), DASH (`.mpd`) and progressive (`.mp4`/`.webm`) streams on
  any page, including ones served behind a `blob:` URL.
- **Quality picker** — parses HLS/DASH manifests to list real resolutions before
  downloading; MP4 / MKV / audio-only output.
- **Native helper** — a small Node native-messaging host drives `yt-dlp` +
  `ffmpeg` to fetch segments, mux separate audio+video tracks, and remux to a
  seekable file in `~/Downloads/DLoader/`.
- **Downloads panel** — per-job progress bars, speed/ETA, and a FIFO queue with a
  configurable concurrency limit; Cancel / Retry / Show in folder / Dismiss.
  State lives in the service worker so it survives the popup closing.
- **DRM aware** — Widevine/PlayReady/FairPlay streams are detected and shown as
  non-downloadable. No circumvention.
- Stable extension ID via a pinned manifest `key`, so the installer works with no
  arguments.
- Installers for Chrome/Chromium/Brave/Edge on macOS, Linux and Windows.
