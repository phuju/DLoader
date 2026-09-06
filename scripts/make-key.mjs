/**
 * Generate the stable extension identity.
 *
 * Chrome derives an unpacked extension's ID from its folder path unless the
 * manifest carries a `"key"`. To give every user the *same* ID (so the native
 * messaging host's `allowed_origins` matches), we pin one here.
 *
 * Run once:  node scripts/make-key.mjs
 *   - creates key.pem (RSA-2048, PKCS#8) if it doesn't exist  — DO NOT COMMIT
 *   - prints the manifest "key" value and the resulting extension ID
 *
 * Paste the printed key into extension/manifest.json as "key", and the ID into
 * the installers' DEFAULT_EXT_ID. Back up key.pem somewhere safe (a password
 * manager) — it's only needed later if you ever sign a .crx or submit to the
 * Chrome Web Store (which requires *removing* the "key" field).
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, createPublicKey, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PEM = join(ROOT, 'key.pem');

let privatePem;
if (existsSync(PEM)) {
  privatePem = readFileSync(PEM, 'utf8');
  console.error(`Using existing ${PEM}`);
} else {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  writeFileSync(PEM, privatePem, { mode: 0o600 });
  console.error(`Wrote new ${PEM} (keep this private, it is git-ignored)`);
}

// SubjectPublicKeyInfo DER — this is exactly what goes in the manifest "key"
// (base64) and what Chrome hashes to make the ID.
const spkiDer = createPublicKey(privatePem).export({ type: 'spki', format: 'der' });
const manifestKey = spkiDer.toString('base64');

// Extension ID: first 128 bits of SHA-256(spkiDer), hex, mapped 0-9a-f -> a-p.
const digest = createHash('sha256').update(spkiDer).digest('hex').slice(0, 32);
const id = [...digest].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join('');

console.log('\nmanifest.json  "key":\n' + manifestKey);
console.log('\nextension ID:\n' + id + '\n');
