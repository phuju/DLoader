/**
 * Generates the three PNG icons DLoader needs, with no image dependencies.
 * Draws a blue rounded square with a white download arrow. Run: `node make-icons.mjs`
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

function png(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const tb = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([tb, data])) >>> 0);
    return Buffer.concat([len, tb, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const d = y * (width * 4 + 1) + 1 + x * 4;
      raw[d] = rgba[s];
      raw[d + 1] = rgba[s + 1];
      raw[d + 2] = rgba[s + 2];
      raw[d + 3] = rgba[s + 3];
    }
  }
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

function render(size) {
  const px = new Uint8Array(size * size * 4);
  const r = size * 0.22; // corner radius
  const inside = (x, y) => {
    const cx = Math.min(Math.max(x, r), size - r);
    const cy = Math.min(Math.max(y, r), size - r);
    return Math.hypot(x - cx, y - cy) <= r + 0.5;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      if (!inside(x + 0.5, y + 0.5)) {
        px[i + 3] = 0;
        continue;
      }
      // background gradient-ish blue
      px[i] = 37;
      px[i + 1] = 99;
      px[i + 2] = 235;
      px[i + 3] = 255;

      // white download arrow: vertical stem + triangle head + base bar
      const nx = x / size;
      const ny = y / size;
      const stem = nx > 0.42 && nx < 0.58 && ny > 0.2 && ny < 0.6;
      const headW = 0.5 - Math.abs(ny - 0.68) * 1.4;
      const head = ny > 0.5 && ny < 0.74 && Math.abs(nx - 0.5) < headW / 2;
      const bar = ny > 0.78 && ny < 0.86 && nx > 0.28 && nx < 0.72;
      if (stem || head || bar) {
        px[i] = 255;
        px[i + 1] = 255;
        px[i + 2] = 255;
        px[i + 3] = 255;
      }
    }
  }
  return px;
}

for (const size of [16, 32, 128]) {
  writeFileSync(new URL(`./icon${size}.png`, import.meta.url), png(size, size, render(size)));
  console.log(`wrote icon${size}.png`);
}
