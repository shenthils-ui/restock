// Generates the PWA app icons (192, 512, maskable 512) as real PNGs using a
// minimal PNG encoder — no image library needed. Design: green tile with a
// white shopping basket and a check mark, drawn from rectangles.

import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(OUT, { recursive: true });

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const GREEN = [22, 163, 74, 255];      // tailwind emerald-600-ish
const DARK = [16, 122, 55, 255];
const WHITE = [255, 255, 255, 255];

function draw(size, { maskable }) {
  const px = Buffer.alloc(size * size * 4);
  const put = (x, y, c) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = c[3];
  };
  const rect = (x0, y0, x1, y1, c) => {
    for (let y = Math.round(y0); y < Math.round(y1); y++)
      for (let x = Math.round(x0); x < Math.round(x1); x++) put(x, y, c);
  };

  // Background: full green square. For the non-maskable icon, round the
  // corners by leaving them transparent.
  rect(0, 0, size, size, GREEN);
  if (!maskable) {
    const r = size * 0.18;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const cx = x < r ? r : x > size - r ? size - r : x;
        const cy = y < r ? r : y > size - r ? size - r : y;
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) put(x, y, [0, 0, 0, 0]);
      }
    }
  }

  const u = size / 100; // design units on a 100x100 grid
  // Basket body (trapezoid drawn as stacked rows) with dark shading line
  const top = 42, bottom = 78, halfTop = 26, halfBot = 20, cx = 50;
  for (let y = top; y < bottom; y++) {
    const t = (y - top) / (bottom - top);
    const half = halfTop + (halfBot - halfTop) * t;
    rect((cx - half) * u, y * u, (cx + half) * u, (y + 1) * u, WHITE);
  }
  // Basket rim
  rect((cx - 30) * u, 38 * u, (cx + 30) * u, 44 * u, WHITE);
  // Handle: two slanted strokes
  for (let y = 20; y < 38; y++) {
    const t = (y - 20) / 18;
    const off = 22 - t * 6;
    rect((cx - off - 3) * u, y * u, (cx - off + 3) * u, (y + 1) * u, WHITE);
    rect((cx + off - 3) * u, y * u, (cx + off + 3) * u, (y + 1) * u, WHITE);
  }
  // Check mark inside the basket (green on white)
  for (let i = 0; i < 8; i++) {
    rect((38 + i) * u, (56 + i) * u, (42 + i) * u, (60 + i) * u, GREEN);
  }
  for (let i = 0; i < 16; i++) {
    rect((46 + i) * u, (63 - i) * u, (50 + i) * u, (67 - i) * u, GREEN);
  }
  // Subtle bottom shade
  rect((cx - halfBot) * u, (bottom - 3) * u, (cx + halfBot) * u, bottom * u, [226, 232, 240, 255]);

  return encodePng(size, size, px);
}

fs.writeFileSync(path.join(OUT, 'icon-192.png'), draw(192, { maskable: false }));
fs.writeFileSync(path.join(OUT, 'icon-512.png'), draw(512, { maskable: false }));
fs.writeFileSync(path.join(OUT, 'icon-maskable-512.png'), draw(512, { maskable: true }));
console.log('Icons written to public/icons/');
