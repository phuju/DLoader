/**
 * Runs one yt-dlp download and streams progress back to the caller.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, isAbsolute, dirname, delimiter } from 'node:path';
import { resolveTools } from './tools.js';

const COOKIE_FAILURE = /cookies? database|failed to decrypt|could not copy .*cookie/i;
const LOG = join(homedir(), '.dloader-helper.log');

/** jobId -> ChildProcess */
const running = new Map();

function defaultOutDir() {
  return join(homedir(), 'Downloads', 'DLoader');
}

/**
 * Chrome starts the helper with a minimal PATH, which hides tools yt-dlp looks
 * up itself (notably deno, needed for YouTube).
 */
function toolEnv() {
  const extra = [dirname(process.execPath)];
  if (process.platform !== 'win32') {
    extra.push('/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.deno', 'bin'));
  }
  return { ...process.env, PATH: [process.env.PATH, ...extra].filter(Boolean).join(delimiter) };
}

/**
 * @param {object} job  message from the extension (see docs/PROTOCOL.md)
 * @param {(evt: object) => void} emit  called with {type:'progress'|'done'|'error', ...}
 */
export async function runDownload(job, emit) {
  const { id } = job;
  const { ytDlp, ffmpeg } = await resolveTools();
  if (!ytDlp) {
    emit({ type: 'error', id, message: 'yt-dlp not found. Install it or set DLOADER_YTDLP.' });
    return;
  }

  const requested = (job.outDir || '').replace(/^~(?=$|\/)/, homedir());
  const outDir = isAbsolute(requested) ? requested : defaultOutDir();
  try {
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
  } catch (e) {
    emit({ type: 'error', id, message: `cannot create ${outDir}: ${e.message}` });
    return;
  }

  const safeTitle = (job.title || 'video').replace(/[/\\?%*:|"<>\x00-\x1f]/g, '_').slice(0, 150);
  const args = [
    '--no-playlist',
    '--newline',
    '--no-color',
    '--restrict-filenames',
    '-o',
    join(outDir, `${safeTitle}.%(ext)s`),
    '--paths',
    `temp:${join(outDir, '.part')}`,
    // Echo the real final path after post-processing / move so the extension's
    // "Show in folder" can select the actual file. Uses --exec (not --print,
    // which implies --quiet and would suppress the progress lines below).
    '--exec',
    'echo DLOADER_FINAL:{}',
  ];

  if (job.formatSelector) args.push('-f', job.formatSelector);
  if (job.mergeFormat) args.push('--merge-output-format', job.mergeFormat);
  if (job.container === 'audio') args.push('-x', '--audio-format', 'mp3');
  if (ffmpeg) args.push('--ffmpeg-location', ffmpeg);

  for (const [k, v] of Object.entries(job.headers || {})) {
    if (!v) continue;
    if (k.toLowerCase() === 'cookie') continue; // handled via --cookies-from-browser only
    args.push('--add-header', `${k}:${v}`);
  }
  if (job.useCookies) args.push('--cookies-from-browser', 'chrome');

  args.push(job.url);

  emit({ type: 'progress', id, stage: 'connecting', pct: 0 });

  const child = spawn(ytDlp, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: toolEnv(),
  });
  running.set(id, child);

  // Heartbeat so the UI shows life during yt-dlp's silent format-resolution
  // phase (can be many seconds for a fresh HLS/DASH manifest).
  let sawOutput = false;
  const heartbeat = setInterval(() => {
    if (!sawOutput) emit({ type: 'progress', id, stage: 'connecting', pct: 0 });
  }, 1500);

  let lastPct = 0;
  let finalPath = null;
  let stderrTail = '';

  const onLine = (line) => {
    // [download]  42.7% of ~123.45MiB at  5.10MiB/s ETA 00:12 (frag 12/45)
    const m = line.match(
      /\[download\]\s+([\d.]+)%(?:\s+of\s+~?\s*([\d.]+\w+))?(?:\s+at\s+([\d.]+\w+\/s))?(?:\s+ETA\s+([\d:]+))?/,
    );
    if (m) {
      const frag = line.match(/\(frag\s+(\d+)\/(\d+)\)/);
      // For segmented streams the per-file % resets each fragment; fragment
      // count is the honest global progress. Fall back to the raw % otherwise.
      if (frag) {
        lastPct = Math.min(99.5, (Number(frag[1]) / Number(frag[2])) * 100);
      } else {
        lastPct = parseFloat(m[1]);
      }
      emit({
        type: 'progress',
        id,
        pct: lastPct,
        stage: 'downloading',
        size: m[2] || undefined,
        speed: m[3] || undefined,
        eta: m[4] || undefined,
        frag: frag ? `${frag[1]}/${frag[2]}` : undefined,
      });
      return;
    }
    if (/\[Merger\]|\[ffmpeg\]|Merging formats/i.test(line)) {
      emit({ type: 'progress', id, pct: Math.max(lastPct, 99), stage: 'merging' });
    }
    if (/\[ExtractAudio\]/i.test(line)) {
      emit({ type: 'progress', id, pct: Math.max(lastPct, 95), stage: 'extracting audio' });
    }
    const printed = line.match(/^DLOADER_FINAL:(.+)$/);
    if (printed) finalPath = printed[1].trim().replace(/^"(.*)"$/, '$1');
    const dest = line.match(/\[download\] Destination:\s+(.+)$/) || line.match(/Merging formats into "(.+)"$/);
    if (dest && !finalPath) finalPath = dest[1].replace(/"$/, '');
    const already = line.match(/\[download\] (.+) has already been downloaded/);
    if (already && !finalPath) finalPath = already[1];
  };

  lineReader(child.stdout, (l) => {
    sawOutput = true;
    onLine(l);
  });
  lineReader(child.stderr, (l) => {
    sawOutput = true;
    stderrTail = (stderrTail + l + '\n').slice(-2000);
    onLine(l);
  });

  child.on('error', (e) => {
    clearInterval(heartbeat);
    running.delete(id);
    emit({ type: 'error', id, message: `failed to launch yt-dlp: ${e.message}` });
  });

  child.on('close', (code, signal) => {
    clearInterval(heartbeat);
    running.delete(id);
    if (signal === 'SIGTERM' || signal === 'SIGKILL') {
      emit({ type: 'error', id, message: 'canceled' });
      return;
    }
    if (code !== 0 && job.useCookies && COOKIE_FAILURE.test(stderrTail)) {
      // Cookies are optional for public videos, so don't fail the job over them.
      appendFileSync(LOG, `[${new Date().toISOString()}] job ${id}: cannot read browser cookies, retrying without\n`);
      runDownload({ ...job, useCookies: false }, emit);
      return;
    }
    if (code === 0) {
      emit({ type: 'done', id, path: finalPath || join(outDir, `${safeTitle}.*`) });
    } else {
      emit({
        type: 'error',
        id,
        message: `yt-dlp exited ${code}: ${firstError(stderrTail)}`,
      });
    }
  });
}

/** @param {string} id */
export function cancelDownload(id) {
  const child = running.get(id);
  if (!child) return false;
  child.kill('SIGTERM');
  setTimeout(() => {
    if (running.has(id)) child.kill('SIGKILL');
  }, 2000);
  return true;
}

export function cancelAll() {
  for (const id of [...running.keys()]) cancelDownload(id);
}

function lineReader(stream, cb) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.search(/\r\n|\r|\n/)) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + (buf[i] === '\r' && buf[i + 1] === '\n' ? 2 : 1));
      if (line.trim()) cb(line.trim());
    }
  });
  stream.on('end', () => {
    if (buf.trim()) cb(buf.trim());
  });
}

function firstError(tail) {
  const line = tail
    .split('\n')
    .reverse()
    .find((l) => /error/i.test(l));
  return (line || tail.split('\n').filter(Boolean).pop() || 'unknown error').slice(0, 300);
}
