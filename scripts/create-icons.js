// Create the QuarScope app icons: a scope ring with a Q tail, rendered from
// scratch to PNG (no image dependencies) plus a matching SVG favicon.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BG_TOP = [13, 17, 23];
const BG_BOTTOM = [22, 27, 34];
const GLOW = [30, 60, 110];
const ACCENT = [88, 166, 255];
const FG = [201, 209, 217];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const cov = (dist) => clamp(0.5 - dist, 0, 1);
const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? clamp(((px - ax) * dx + (py - ay) * dy) / len, 0, 1) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

function render(size) {
  const px = Buffer.alloc(size * size * 4);
  const c = size / 2;
  const ringR = size * 0.34;
  const ringW = size * 0.055;
  const tickStart = size * 0.16;
  const tickEnd = size * 0.26;
  const tickW = size * 0.032;
  const tailW = size * 0.06;
  const dotR = size * 0.032;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let col = mix(BG_TOP, BG_BOTTOM, y / (size - 1));
      const dist = Math.hypot(x - c, y - c) / (size * 0.5);
      col = mix(col, GLOW, 0.28 * Math.max(0, 1 - dist * 1.35));

      const ring = cov(Math.abs(Math.hypot(x - c, y - c) - ringR) - ringW / 2);
      col = mix(col, ACCENT, ring);

      for (const [ax, ay, bx, by] of [
        [c, c - tickStart, c, c - tickEnd],
        [c, c + tickStart, c, c + tickEnd],
        [c - tickStart, c, c - tickEnd, c],
        [c + tickStart, c, c + tickEnd, c],
      ]) {
        const t = cov(segDist(x, y, ax, ay, bx, by) - tickW / 2);
        col = mix(col, FG, t);
      }

      const tail = cov(segDist(x, y, c + size * 0.19, c + size * 0.19, c + size * 0.37, c + size * 0.37) - tailW / 2);
      col = mix(col, ACCENT, tail);

      const dot = cov(Math.hypot(x - c, y - c) - dotR);
      col = mix(col, FG, dot);

      const o = (y * size + x) * 4;
      px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; px[o + 3] = 255;
    }
  }
  return px;
}

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function png(size, pixels) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    raw[y * (1 + size * 4)] = 0;
    pixels.copy(raw, y * (1 + size * 4) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0d1117"/>
      <stop offset="1" stop-color="#161b22"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="#1e3c6e" stop-opacity=".55"/>
      <stop offset="1" stop-color="#1e3c6e" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect width="512" height="512" fill="url(#glow)"/>
  <circle cx="256" cy="256" r="174" fill="none" stroke="#58a6ff" stroke-width="28"/>
  <path d="M256 174v-46M256 338v46M174 256h-46M338 256h46" stroke="#c9d1d9" stroke-width="17" stroke-linecap="round"/>
  <path d="M353 353l92 92" stroke="#58a6ff" stroke-width="31" stroke-linecap="round"/>
  <circle cx="256" cy="256" r="16" fill="#c9d1d9"/>
</svg>
`;

for (const size of [192, 512]) {
  const out = png(size, render(size));
  fs.writeFileSync(path.join('public', `icon-${size}.png`), out);
  console.log(`Created icon-${size}.png (${out.length} bytes)`);
}
fs.writeFileSync(path.join('public', 'icon.svg'), svg);
console.log('Created icon.svg (' + svg.length + ' bytes)');
