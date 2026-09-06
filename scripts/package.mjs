/**
 * Build a distributable zip:  dist/DLoader-<version>.zip
 *
 *   node scripts/package.mjs
 *
 * Contains everything a user needs to load unpacked + register the helper.
 * Excludes node_modules, the private key, machine-generated installer files,
 * and download scratch.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, readFileSync, existsSync, cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const stageName = `DLoader-${version}`;
const dist = join(ROOT, 'dist');
const stage = join(dist, stageName);
const zipPath = join(dist, `${stageName}.zip`);

const INCLUDE = [
  'extension',
  'helper',
  'installer',
  'docs',
  'scripts',
  'README.md',
  'LICENSE',
  'CHANGELOG.md',
  'package.json',
];

const EXCLUDE = [
  'node_modules',
  '.git',
  'key.pem',
  'dloader-helper',
  'dloader-helper.cmd',
  'com.dloader.helper.json', // the *filled* one; the .template.json is kept
  '.DS_Store',
  '.part',
];

rmSync(dist, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

for (const entry of INCLUDE) {
  const src = join(ROOT, entry);
  if (!existsSync(src)) continue;
  cpSync(src, join(stage, entry), {
    recursive: true,
    filter: (p) => !EXCLUDE.some((x) => p === x || p.endsWith(`/${x}`) || p.includes(`/${x}/`)),
  });
}

try {
  execFileSync('zip', ['-r', '-q', zipPath, stageName], { cwd: dist, stdio: 'inherit' });
} catch (e) {
  console.error(
    "\nCould not run `zip`. Install it (macOS/Linux have it by default), or zip\n" +
      `the folder manually:  ${stage}\n`,
  );
  throw e;
}

rmSync(stage, { recursive: true, force: true });
console.log(`\nBuilt ${zipPath}`);
