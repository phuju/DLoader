#!/usr/bin/env node
/**
 * DLoader native messaging host.
 *
 * Chrome launches this with the extension origin as argv and talks to it over
 * length-prefixed JSON on stdio. See docs/PROTOCOL.md.
 *
 * Run `node src/index.js --stdio-test` to exercise it manually from a terminal
 * (reads newline JSON on stdin, prints framed replies decoded to text).
 */

import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { NativeMessaging } from './nativemsg.js';
import { toolVersions } from './tools.js';
import { runDownload, cancelDownload, cancelAll } from './download.js';
import { createWriteStream, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

const HELPER_VERSION = '0.2.0';
const TEST_MODE = process.argv.includes('--stdio-test');

// ---- lightweight file logging (native hosts have no console) ---------------
let logStream = null;
try {
  logStream = createWriteStream(join(homedir(), '.dloader-helper.log'), { flags: 'a' });
} catch {
  /* ignore */
}
function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.map(String).join(' ')}\n`;
  if (logStream) logStream.write(line);
  if (TEST_MODE) process.stderr.write(line);
}

process.on('uncaughtException', (e) => log('uncaughtException', e.stack || e));
process.on('unhandledRejection', (e) => log('unhandledRejection', String(e)));

const nm = TEST_MODE ? new TestChannel() : new NativeMessaging();

function reply(obj) {
  if (TEST_MODE) {
    process.stdout.write(JSON.stringify(obj) + '\n');
  } else {
    nm.send(obj);
  }
}

/** Newline-delimited JSON on stdin/stdout for manual terminal testing. */
function TestChannel() {
  const emitter = new EventEmitter();
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) {
        try {
          emitter.emit('message', JSON.parse(line));
        } catch (e) {
          process.stderr.write('bad JSON: ' + e.message + '\n');
        }
      }
    }
  });
  process.stdin.on('end', () => emitter.emit('end'));
  emitter.send = () => {};
  return emitter;
}

nm.on('message', async (msg) => {
  log('recv', JSON.stringify(msg));
  try {
    switch (msg.type) {
      case 'ping': {
        const v = await toolVersions();
        reply({
          type: 'pong',
          helperVersion: HELPER_VERSION,
          ytDlpVersion: v.ytDlpVersion,
          ffmpegVersion: v.ffmpegVersion,
          ytDlpPath: v.ytDlpPath,
          ffmpegPath: v.ffmpegPath,
        });
        break;
      }
      case 'start': {
        if (!msg.id || !msg.url) {
          reply({ type: 'error', id: msg.id, message: 'start requires id and url' });
          return;
        }
        runDownload(msg, reply);
        break;
      }
      case 'cancel': {
        const ok = cancelDownload(msg.id);
        if (!ok) reply({ type: 'error', id: msg.id, message: 'no such job' });
        break;
      }
      case 'reveal': {
        revealInFileManager(msg.path);
        reply({ type: 'revealed', path: msg.path });
        break;
      }
      default:
        reply({ type: 'error', id: msg.id, message: `unknown message type: ${msg.type}` });
    }
  } catch (e) {
    log('handler error', e.stack || e);
    reply({ type: 'error', id: msg?.id, message: String(e.message || e) });
  }
});

/**
 * Reveal a file (or its folder) in the OS file manager.
 * @param {string} p
 */
function revealInFileManager(p) {
  if (!p || typeof p !== 'string') return;
  let target = p;
  // yt-dlp's reported path can be a glob fallback ("Title.*") — fall back to dir.
  if (!existsSync(target)) target = dirname(target);
  if (!existsSync(target)) {
    log('reveal: path not found', p);
    return;
  }
  try {
    if (process.platform === 'darwin') {
      const isDir = statSync(target).isDirectory();
      spawn('open', isDir ? [target] : ['-R', target], { stdio: 'ignore', detached: true }).unref();
    } else if (process.platform === 'win32') {
      const isDir = statSync(target).isDirectory();
      spawn('explorer', isDir ? [target] : [`/select,${target}`], {
        stdio: 'ignore',
        detached: true,
      }).unref();
    } else {
      const dir = statSync(target).isDirectory() ? target : dirname(target);
      spawn('xdg-open', [dir], { stdio: 'ignore', detached: true }).unref();
    }
    log('reveal', target);
  } catch (e) {
    log('reveal failed', String(e));
  }
}

nm.on('error', (e) => log('nm error', String(e)));
nm.on('end', () => {
  log('stdin closed — shutting down, canceling jobs');
  cancelAll();
  // In test mode, stay alive so async replies to the last piped message can
  // flush; the process ends on its own when the event loop drains.
  if (!TEST_MODE) setTimeout(() => process.exit(0), 500);
});

log(`helper ${HELPER_VERSION} started (test=${TEST_MODE}) argv=${process.argv.slice(2).join(' ')}`);
