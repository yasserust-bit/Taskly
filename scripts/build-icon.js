'use strict';

/**
 * Builds the Taskly desktop icons from the app's own logo:
 * rounded purple gradient square + white check mark.
 * No image libraries needed: renders pixels directly and writes PNG + ICO.
 *
 * Output: build/icon.png (512) and build/icon.ico (16..256).
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT_DIR = path.join(__dirname, '..', 'build');

/* ── PNG encoding ───────────────────────────── */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ── Icon drawing ───────────────────────────── */

// Colours from public/styles/tokens.css: accent #7C3AED, grad-purple ends at 52% accent + black.
const C1 = [124, 58, 237];
const C2 = [64, 30, 123];

// Check mark from the Taskly logo: SVG path M20 6L9 17l-5-5 in a 24 grid.
const CHECK_SCALE = 0.62;
const CHECK_OFF = (1 - CHECK_SCALE) / 2;
const CHECK_PTS = [[20, 6], [9, 17], [4, 12]].map(([x, y]) => [
  CHECK_OFF + (x / 24) * CHECK_SCALE,
  CHECK_OFF + (y / 24) * CHECK_SCALE
]);
const CHECK_HALF_W = (2.5 / 24) * CHECK_SCALE;

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function inCheck(x, y) {
  const [a, b, c] = CHECK_PTS;
  const d = Math.min(
    distToSegment(x, y, a[0], a[1], b[0], b[1]),
    distToSegment(x, y, b[0], b[1], c[0], c[1])
  );
  return d <= CHECK_HALF_W;
}

function inRoundedRect(x, y) {
  const inset = 0.025;
  const half = 0.5 - inset;
  const r = 0.225;
  const qx = Math.abs(x - 0.5) - (half - r);
  const qy = Math.abs(y - 0.5) - (half - r);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r <= 0;
}

function render(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = 4;
  const inv = 1 / (SS * SS);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let sy = 0; sy < SS; sy += 1) {
        for (let sx = 0; sx < SS; sx += 1) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          if (!inRoundedRect(x, y)) continue;
          a += 1;
          if (inCheck(x, y)) {
            r += 255; g += 255; b += 255;
          } else {
            const t = Math.max(0, Math.min(1, (x + y) / 2));
            r += C1[0] + (C2[0] - C1[0]) * t;
            g += C1[1] + (C2[1] - C1[1]) * t;
            b += C1[2] + (C2[2] - C1[2]) * t;
          }
        }
      }
      const i = (py * size + px) * 4;
      if (a > 0) {
        rgba[i] = Math.round(r / a);
        rgba[i + 1] = Math.round(g / a);
        rgba[i + 2] = Math.round(b / a);
        rgba[i + 3] = Math.round((a * inv) * 255);
      }
    }
  }
  return rgba;
}

/* ── ICO container (PNG-compressed entries) ─── */

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = header.length + dir.length;
  entries.forEach((e, i) => {
    const o = i * 16;
    dir[o] = e.size >= 256 ? 0 : e.size;
    dir[o + 1] = e.size >= 256 ? 0 : e.size;
    dir[o + 2] = 0;
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(e.png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const entries = sizes.map((size) => ({ size, png: encodePng(size, size, render(size)) }));
  fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), buildIco(entries));
  fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), encodePng(512, 512, render(512)));
  console.log(`[icon] wrote build/icon.ico (${sizes.join(', ')}) and build/icon.png (512)`);
}

main();
