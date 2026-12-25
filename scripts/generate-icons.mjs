import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const SIZES = [16, 32, 48, 128, 256];
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(SCRIPT_DIR, '..', 'public', 'icons');

// CRC32 for PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function blendPixel(buf, size, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= size || y >= size || a <= 0) return;
  const idx = (y * size + x) * 4;
  const srcA = clamp(a, 0, 1);
  const dstA = buf[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
  buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
  buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function roundedRectSdf(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - hw + r;
  const qy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = Math.max(0.8, size * 0.015);
  const pad = size * 0.04;
  const hw = size / 2 - pad;
  const radius = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;

      // Background dark indigo rounded square
      const bgDist = roundedRectSdf(px, py, size / 2, size / 2, hw, hw, radius);
      const bgAlpha = clamp(0.5 - bgDist / aa, 0, 1);
      if (bgAlpha > 0) {
        const t = (px + py) / (size * 2);
        const r = Math.round(28 + t * 24);
        const g = Math.round(33 + t * 22);
        const b = Math.round(68 + t * 44);
        blendPixel(rgba, size, x, y, r, g, b, bgAlpha);
      }

      // Viewfinder corner brackets (crisp white/blue-tint)
      const vfHalf = size * 0.29;
      const vfThick = Math.max(1.2, size * 0.055);
      const armLen = size * 0.14;
      const dx = Math.abs(px - size / 2);
      const dy = Math.abs(py - size / 2);
      const onH = Math.abs(dy - vfHalf) <= vfThick / 2 && dx >= vfHalf - armLen && dx <= vfHalf + vfThick / 2;
      const onV = Math.abs(dx - vfHalf) <= vfThick / 2 && dy >= vfHalf - armLen && dy <= vfHalf + vfThick / 2;
      if (onH || onV) {
        blendPixel(rgba, size, x, y, 228, 236, 255, 0.95);
      }

      // Inner lens circle ring
      const lensDist = Math.hypot(px - size * 0.46, py - size * 0.52);
      const ringR = size * 0.145;
      const ringThick = Math.max(1.1, size * 0.042);
      const ringAlpha = clamp(1 - Math.abs(lensDist - ringR) / (ringThick * 0.65), 0, 1);
      if (ringAlpha > 0) {
        blendPixel(rgba, size, x, y, 129, 140, 248, ringAlpha * 0.95);
      }

      // Inner lens dot
      const dotAlpha = clamp((size * 0.068 - lensDist) / aa + 0.5, 0, 1);
      if (dotAlpha > 0) {
        blendPixel(rgba, size, x, y, 199, 210, 254, dotAlpha);
      }

      // Coral annotation callout badge in top-right corner
      const bx = size * 0.72;
      const by = size * 0.28;
      const br = size * 0.165;
      const bd = Math.hypot(px - bx, py - by);
      const badgeRingAlpha = clamp((br + size * 0.03 - bd) / aa + 0.5, 0, 1);
      if (badgeRingAlpha > 0) {
        blendPixel(rgba, size, x, y, 255, 255, 255, badgeRingAlpha);
      }
      const badgeAlpha = clamp((br - bd) / aa + 0.5, 0, 1);
      if (badgeAlpha > 0) {
        blendPixel(rgba, size, x, y, 244, 63, 94, badgeAlpha);
      }
    }
  }

  return encodePng(size, size, rgba);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const png = renderIcon(size);
  const outPath = path.join(OUT_DIR, `icon-${size}.png`);
  fs.writeFileSync(outPath, png);
}
console.log(`Generated ${SIZES.length} icons in ${OUT_DIR}`);
