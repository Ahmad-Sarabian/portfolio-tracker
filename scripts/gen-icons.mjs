// تولید آیکون‌های PNG (بدون وابستگی خارجی) برای آیکون برنامه و PWA
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });

const INK = [13, 42, 51];
const INK_DARK = [8, 28, 35];
const BRASS = [210, 159, 67];
const PAPER = [245, 242, 234];
const GAIN = [31, 162, 126];

function crcTable() {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
}
const CRC_TABLE = crcTable();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}
function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// مخلوط‌کردن رنگ با آلفا
function blend(px, i, color, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  const r = px[i], g = px[i + 1], b = px[i + 2];
  px[i] = Math.round(color[0] * a + r * (1 - a));
  px[i + 1] = Math.round(color[1] * a + g * (1 - a));
  px[i + 2] = Math.round(color[2] * a + b * (1 - a));
  px[i + 3] = Math.round(255 * a + px[i + 3] * (1 - a));
}

// فاصله از پاره‌خط
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function renderIcon(size, { maskable = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const pad = maskable ? 0 : size * 0.0;
  const radius = maskable ? 0 : size * 0.22;
  // طرح در فضای ۰..۱ (با ناحیهٔ امن برای maskable)
  const scale = maskable ? 0.78 : 1.0;
  const off = (1 - scale) / 2;
  const tx = (x) => (x * scale + off) * size;
  const ty = (y) => (y * scale + off) * size;

  // عناصر: سه ستون صعودی + خط روند + نقطهٔ پایانی
  const bars = [
    { x: 0.24, y: 0.70, w: 0.10, h: 0.18 },
    { x: 0.39, y: 0.60, w: 0.10, h: 0.28 },
    { x: 0.54, y: 0.48, w: 0.10, h: 0.40 },
  ];
  const line = [
    [0.22, 0.62],
    [0.40, 0.50],
    [0.54, 0.42],
    [0.76, 0.26],
  ];
  const strokeW = 0.036;
  const dotR = 0.052;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const i = (py * size + px) * 4;
      // پس‌زمینهٔ کارت گردگوشه
      let bgAlpha = 1;
      if (!maskable) {
        const rx = Math.min(px, size - 1 - px) + 0.5;
        const ry = Math.min(py, size - 1 - py) + 0.5;
        if (rx < radius && ry < radius) {
          const d = Math.hypot(radius - rx, radius - ry);
          bgAlpha = Math.max(0, Math.min(1, radius - d + 0.5));
        }
      }
      // گرادیان پس‌زمینه
      const grad = py / size;
      const bg = [
        Math.round(INK[0] * (1 - grad) + INK_DARK[0] * grad),
        Math.round(INK[1] * (1 - grad) + INK_DARK[1] * grad),
        Math.round(INK[2] * (1 - grad) + INK_DARK[2] * grad),
      ];
      buf[i] = 0; buf[i + 1] = 0; buf[i + 2] = 0; buf[i + 3] = 0;
      blend(buf, i, bg, bgAlpha);

      // میله‌ها
      const nx = px + 0.5, ny = py + 0.5;
      const ux = (nx / size - off) / scale;
      const uy = (ny / size - off) / scale;
      for (const b of bars) {
        const bx0 = b.x, bx1 = b.x + b.w, by0 = b.y, by1 = b.y + b.h;
        const inside = ux >= bx0 && ux <= bx1 && uy >= by0 && uy <= by1;
        if (inside) {
          const isAccent = Math.abs(b.x - 0.54) < 1e-6;
          blend(buf, i, isAccent ? BRASS : PAPER, 0.92);
        }
      }
      // خط روند
      let minD = 1e9;
      for (let k = 0; k < line.length - 1; k++) {
        const d = distToSegment(ux, uy, line[k][0], line[k][1], line[k + 1][0], line[k + 1][1]);
        if (d < minD) minD = d;
      }
      if (minD < strokeW / 2 + 0.5 / (size * scale)) {
        const a = Math.max(0, Math.min(1, (strokeW / 2 + 0.6 / (size * scale) - minD) * size * scale));
        blend(buf, i, GAIN, a * 0.95);
      }
      // نقطهٔ پایانی
      const dEnd = Math.hypot(ux - line[3][0], uy - line[3][1]);
      if (dEnd < dotR + 0.5 / (size * scale)) {
        const a = Math.max(0, Math.min(1, (dotR + 0.6 / (size * scale) - dEnd) * size * scale));
        blend(buf, i, BRASS, a);
      }
    }
  }
  return encodePNG(size, size, buf);
}

const files = [
  ['icon-192.png', renderIcon(192)],
  ['icon-512.png', renderIcon(512)],
  ['maskable-512.png', renderIcon(512, { maskable: true })],
];
for (const [name, buf] of files) {
  fs.writeFileSync(path.join(outDir, name), buf);
  console.log('wrote', name, buf.length, 'bytes');
}
