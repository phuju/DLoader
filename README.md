# DLoader

A Chrome / Chromium / Brave / Edge (Manifest V3) extension that detects **HLS,
DASH and progressive** video on any page and downloads it — **non-DRM only** —
through a small local helper that drives [`yt-dlp`](https://github.com/yt-dlp/yt-dlp)
+ [`ffmpeg`](https://ffmpeg.org/).

- Watches network traffic with `chrome.webRequest`, so it finds streams even when
  the page hides them behind a `blob:` URL.
- Parses HLS/DASH manifests to offer real quality choices before downloading.
- On a YouTube video page, hands the page link to `yt-dlp` with a quality picker
  (up to 4K; above 1080p YouTube only offers VP9/AV1, which QuickTime may not
  play, so use VLC). YouTube's terms restrict downloading: only save videos you
  have the right to.
- The helper does the heavy lifting: segment fetching, **separate audio+video
  muxing**, remux to a seekable MP4. `yt-dlp` handles ~1800 sites' quirks.
- Downloads panel with per-item progress bars and a queue (N at a time), like a
  normal download manager.
- **DRM-aware.** Widevine / PlayReady / FairPlay streams (Netflix, Disney+, Prime,
  etc.) are detected and marked non-downloadable. DLoader does **not** attempt
  DRM circumvention.

> ⚖️ **Only download content you have the right to.** Many sites' Terms of Service
> prohibit downloading. This tool is a front-end for `yt-dlp`; it does not break
> DRM and will not help you do so.

---

## Prerequisites

| Need | Get it |
|------|--------|
| A Chromium browser | Chrome, Chromium, Brave or Edge |
| Node.js ≥ 18 | <https://nodejs.org> |
| `deno` (for YouTube) | macOS: `brew install deno` · Windows: `winget install DenoLand.Deno` · Linux: <https://docs.deno.com/runtime/getting_started/installation/> |
| `yt-dlp` + `ffmpeg` on your `PATH` | macOS: `brew install yt-dlp ffmpeg` · Linux: `sudo apt install yt-dlp ffmpeg` · Windows: `winget install yt-dlp Gyan.FFmpeg` · or <https://github.com/yt-dlp/yt-dlp#installation> |

Keep `yt-dlp` current, or YouTube downloads will break; Linux distro packages are
often too old. If you install tools after running the installer, run it again.

The helper also finds `yt-dlp`/`ffmpeg` in `helper/bin/` or via the
`$DLOADER_YTDLP` / `$DLOADER_FFMPEG` environment variables.

## Install

**1. Get the code** — either:

```bash
git clone https://github.com/phuju/DLoader.git
```

or download `DLoader-<version>.zip` from the
[Releases](https://github.com/phuju/DLoader/releases) page and unzip it. On macOS,
clear the quarantine flag on a downloaded copy:

```bash
xattr -dr com.apple.quarantine DLoader/
```

**2. Load the extension**

- Open `chrome://extensions`, turn on **Developer mode**.
- **Load unpacked** → select the `extension/` folder.
- The extension ID will be `hhhjnpkljgcceidnhcoedhjmopocbhcf` (pinned by the
  manifest `key`).

**3. Register the helper**

macOS / Linux:

```bash
./installer/install.sh
# other browsers:  ./installer/install.sh --browser brave|edge|chromium   or   --all
```

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy Bypass -File installer/install.ps1
```

**4. Fully quit and reopen the browser.** Click the DLoader toolbar icon — the
header pill should read **"helper ready"** (hover for the `yt-dlp`/`ffmpeg`
versions).

To remove the helper registration: `./installer/uninstall.sh`.

## Usage

1. Open a page and start playing a video.
2. Click the DLoader icon. Detected streams show a quality + format picker
   (MP4 / MKV / Audio-only).
3. Click **Download**. Progress appears in the **Downloads** panel; files land in
   `~/Downloads/DLoader/` (change the folder and the queue size in **Options**).

Plain direct `.mp4` links are handed to the browser's own downloader and show up
in `chrome://downloads`. Everything else (HLS/DASH, adaptive audio+video, streams
needing custom headers) goes through the helper.

## How it works

```
browser tab ── webRequest / DOM scan ──▶ service worker (detect, classify, queue)
                                              │  chrome.runtime.connectNative
                                              ▼
                                      native helper (Node)
                                        └─ spawns yt-dlp + ffmpeg ─▶ ~/Downloads/DLoader/
```

The extension⇄helper message contract is in [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

## Limitations

- Job state lives in `chrome.storage.session`, so the downloads list is cleared
  when the browser fully closes. If the service worker is killed mid-download (or
  you reload the extension), the helper stops and the job shows "interrupted" —
  use **Retry**.
- Quality parsing needs the manifest to be fetchable from the extension's origin;
  when it isn't, only "Best available" is offered and `yt-dlp` picks.
- Not on the Chrome Web Store — it prohibits media/YouTube downloaders. Load
  unpacked (above). The pinned `key` keeps a future store/`.crx` build possible;
  such a build must *remove* the `key` and re-run the store's own signing.

## Development

```bash
# exercise the helper without the browser (newline-delimited JSON on stdin)
printf '{"type":"ping"}\n' | node helper/src/index.js --stdio-test

printf '{"type":"start","id":"1","url":"https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8","kind":"hls","formatSelector":"b[height<=360]/b","mergeFormat":"mp4","container":"mp4","title":"test","headers":{}}\n' \
  | node helper/src/index.js --stdio-test
```

Helper activity is logged to `~/.dloader-helper.log`.

- `node scripts/make-key.mjs` — regenerate the signing key / extension ID (then
  update `extension/manifest.json` `key` and the `DEFAULT_EXT_ID` in the
  installers).
- `node scripts/package.mjs` — build `dist/DLoader-<version>.zip`.
- Tagging `vX.Y.Z` triggers `.github/workflows/release.yml`, which builds that
  zip and attaches it to a GitHub Release.

## License

MIT — see [LICENSE](LICENSE). Bundles nothing; `yt-dlp` (Unlicense) and `ffmpeg`
(LGPL/GPL) are the user's own installs.
