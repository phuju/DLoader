# DLoader helper protocol

Transport: Chrome native messaging — each message is a `uint32` little-endian
length prefix followed by that many bytes of UTF-8 JSON, on stdin and stdout.

## Extension → helper

### `ping`
```json
{ "type": "ping" }
```

### `start`
```json
{
  "type": "start",
  "id": "7",                       // caller-assigned job id, echoed on every reply
  "url": "https://…/master.m3u8",
  "kind": "hls",                   // hls | dash | progressive
  "formatSelector": "bv*[height<=1080]+ba/b",   // yt-dlp -f expression
  "mergeFormat": "mp4",            // mp4 | mkv | null
  "container": "mp4",              // mp4 | mkv | audio
  "title": "Some video title",
  "headers": { "Referer": "https://site/", "User-Agent": "…" },
  "outDir": "/abs/path",           // optional; default ~/Downloads/DLoader
  "useCookies": false              // optional; --cookies-from-browser chrome
}
```

### `cancel`
```json
{ "type": "cancel", "id": "7" }
```

### `reveal`
```json
{ "type": "reveal", "path": "/Users/me/Downloads/DLoader/Title.mp4" }
```
Opens the OS file manager at the file (macOS `open -R`, Windows `explorer
/select,`, Linux `xdg-open` on the folder). No reply.

## Helper → extension

### `pong`
```json
{
  "type": "pong",
  "helperVersion": "0.1.0",
  "ytDlpVersion": "2026.08.19",
  "ffmpegVersion": "9.0.1",
  "ytDlpPath": "/opt/homebrew/bin/yt-dlp",
  "ffmpegPath": "/opt/homebrew/bin/ffmpeg"
}
```

### `progress`
```json
{
  "type": "progress",
  "id": "7",
  "pct": 42.5,                     // 0–100, best-effort (fragment-based for HLS/DASH)
  "stage": "downloading",          // starting | downloading | merging | extracting audio
  "speed": "5.10MiB/s",
  "eta": "00:42",
  "size": "123.45MiB",
  "frag": "12/45"
}
```

### `done`
```json
{ "type": "done", "id": "7", "path": "/Users/me/Downloads/DLoader/Title.mp4" }
```

### `error`
```json
{ "type": "error", "id": "7", "message": "yt-dlp exited 1: HTTP Error 403: Forbidden" }
```

## Notes
- The extension queues `start` requests (a FIFO queue with a configurable
  concurrency limit in the popup Options). The helper itself is stateless about
  the queue — it just runs whatever `start` messages it receives, one child
  process per `id`.
- The helper never receives or replays `Cookie` headers; logged-in downloads go
  through `--cookies-from-browser` only, gated by the `useCookies` flag.
- DRM detection happens in the extension (manifest inspection). The helper will
  still attempt whatever URL it is given; encrypted segments simply fail in
  ffmpeg.
- One helper process is spawned per connected port; it handles multiple
  concurrent `start` jobs keyed by `id`.
