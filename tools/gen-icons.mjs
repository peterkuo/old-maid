import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function inCrown(x, y) {
  if (y < -0.22 || y > 0.24) return false;
  if (y > 0.14 && Math.abs(x) < 0.29) return true;
  if (y >= -0.06 && y <= 0.14) {
    const halfW = 0.27 + (y - 0.14) * -0.14;
    if (Math.abs(x) < halfW) return true;
  }
  if (Math.abs(x) < (y + 0.22) * 0.48 && y >= -0.22 && y <= 0.02) return true;
  if (Math.abs(x + 0.21) < (y + 0.16) * 0.45 && y >= -0.16 && y <= 0.04) return true;
  if (Math.abs(x - 0.21) < (y + 0.16) * 0.45 && y >= -0.16 && y <= 0.04) return true;
  if (Math.hypot(x, y + 0.21) < 0.055) return true;
  if (Math.hypot(x + 0.22, y + 0.15) < 0.048) return true;
  if (Math.hypot(x - 0.22, y + 0.15) < 0.048) return true;
  return false;
}

function inDiamond(x, y, rx, ry) {
  return (Math.abs(x) / rx + Math.abs(y) / ry) < 1.0;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2c, 0x4e, 0x41];
  const bgDark = [0x1e, 0x35, 0x2c];
  const cardBack = [0x3b, 0x62, 0x52];
  const cardBackLift = [0x4c, 0x77, 0x64];
  const cardFront = [0xfb, 0xf6, 0xee];
  const border = [0xc9, 0xbf, 0xad];
  const red = [0xb8, 0x32, 0x27];
  const gold = [0xd4, 0x9b, 0x35];
  const ivory = [0xe8, 0xe2, 0xd4];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.55,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.55,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.55
          ];

          // Left face-down card in fan
          const [lx, ly] = rot(u, v, 0.36, 0.56, -22);
          const dLeft = roundedRect(lx, ly, 0.36, 0.56, 0.17, 0.25, 0.036);
          if (dLeft < 0) {
            col = dLeft > -0.014 ? ivory : cardBack;
            if (inDiamond(lx - 0.36, ly - 0.56, 0.075, 0.11) && !inDiamond(lx - 0.36, ly - 0.56, 0.045, 0.068)) {
              col = ivory;
            }
          }

          // Center lifted blind-draw card (pulled upward)
          const [mx, my] = rot(u, v, 0.50, 0.43, -4);
          const dMidShadow = roundedRect(mx - 0.016, my - 0.022, 0.50, 0.43, 0.18, 0.27, 0.038);
          if (dMidShadow < 0 && roundedRect(mx, my, 0.50, 0.43, 0.18, 0.27, 0.038) >= 0) {
            col = [col[0] * 0.58, col[1] * 0.58, col[2] * 0.58];
          }
          const dMid = roundedRect(mx, my, 0.50, 0.43, 0.18, 0.27, 0.038);
          if (dMid < 0) {
            col = dMid > -0.014 ? gold : cardBackLift;
            if (inDiamond(mx - 0.50, my - 0.43, 0.09, 0.13)) col = dMid > -0.02 ? gold : cardBack;
            if (inDiamond(mx - 0.50, my - 0.43, 0.055, 0.08)) col = ivory;
          }

          // Right face-up Red Joker card
          const [fx, fy] = rot(u, v, 0.64, 0.57, 16);
          const dFrontShadow = roundedRect(fx - 0.015, fy - 0.02, 0.64, 0.57, 0.18, 0.26, 0.038);
          if (dFrontShadow < 0 && roundedRect(fx, fy, 0.64, 0.57, 0.18, 0.26, 0.038) >= 0) {
            col = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55];
          }
          const dFront = roundedRect(fx, fy, 0.64, 0.57, 0.18, 0.26, 0.038);
          if (dFront < 0) {
            col = dFront > -0.013 ? border : cardFront;
            const cpx = (fx - 0.64) / 0.36;
            const cpy = (fy - 0.58) / 0.36;
            if (inCrown(cpx, cpy)) col = cpy > 0.14 ? gold : red;
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated icons: 180, 192, 512');
