/**
 * Locate yt-dlp and ffmpeg. Search order:
 *   1. bundled binaries in helper/bin/           (shipped by the installer)
 *   2. $DLOADER_YTDLP / $DLOADER_FFMPEG overrides
 *   3. PATH
 *   4. a few well-known absolute locations (Homebrew, /usr/local, etc.)
 */

import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const BIN = join(HERE, '..', 'bin');
const isWin = process.platform === 'win32';
const exe = (n) => (isWin ? `${n}.exe` : n);

const WELL_KNOWN = {
  'yt-dlp': [
    '/opt/homebrew/bin/yt-dlp',
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp',
    join(process.env.HOME || '', '.local/bin/yt-dlp'),
  ],
  ffmpeg: [
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg',
  ],
};

async function onPath(name) {
  const probe = isWin ? 'where' : 'which';
  try {
    const { stdout } = await execFileP(probe, [name]);
    const first = stdout.split(/\r?\n/).find(Boolean);
    return first && existsSync(first) ? first : null;
  } catch {
    return null;
  }
}

async function locate(name, envVar) {
  if (process.env[envVar] && existsSync(process.env[envVar])) return process.env[envVar];
  const bundled = join(BIN, exe(name));
  if (existsSync(bundled)) return bundled;
  const p = await onPath(exe(name));
  if (p) return p;
  for (const w of WELL_KNOWN[name] || []) if (w && existsSync(w)) return w;
  return null;
}

let cache = null;

export async function resolveTools() {
  if (cache) return cache;
  const [ytDlp, ffmpeg] = await Promise.all([
    locate('yt-dlp', 'DLOADER_YTDLP'),
    locate('ffmpeg', 'DLOADER_FFMPEG'),
  ]);
  cache = { ytDlp, ffmpeg };
  return cache;
}

export async function toolVersions() {
  const { ytDlp, ffmpeg } = await resolveTools();
  const out = { ytDlpVersion: null, ffmpegVersion: null, ytDlpPath: ytDlp, ffmpegPath: ffmpeg };
  if (ytDlp) {
    try {
      const { stdout } = await execFileP(ytDlp, ['--version']);
      out.ytDlpVersion = stdout.trim();
    } catch {
      /* ignore */
    }
  }
  if (ffmpeg) {
    try {
      const { stdout } = await execFileP(ffmpeg, ['-version']);
      out.ffmpegVersion = (stdout.match(/ffmpeg version (\S+)/) || [])[1] || 'present';
    } catch {
      /* ignore */
    }
  }
  return out;
}
