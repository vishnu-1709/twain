// Generates the extension icons (ink square with a paper-coloured redaction bar). No dependencies.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';

const INK = [0x15, 0x15, 0x15, 255];
const PAPER = [0xf4, 0xf1, 0xea, 255];
const CLEAR = [0, 0, 0, 0];

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

function png(size) {
  const r = Math.round(size * 0.18);
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = [0];
    for (let x = 0; x < size; x++) {
      const cx = Math.min(x, size - 1 - x);
      const cy = Math.min(y, size - 1 - y);
      const outside = cx < r && cy < r && (r - cx) ** 2 + (r - cy) ** 2 > r * r;
      const barTop = Math.round(size * 0.42);
      const barBottom = Math.round(size * 0.58);
      const barLeft = Math.round(size * 0.2);
      const barRight = Math.round(size * 0.8);
      const stemLeft = Math.round(size * 0.44);
      const stemRight = Math.round(size * 0.56);
      const topBar = y >= Math.round(size * 0.2) && y < Math.round(size * 0.3) && x >= barLeft && x < barRight;
      const stem = y >= Math.round(size * 0.2) && y < Math.round(size * 0.8) && x >= stemLeft && x < stemRight;
      const redaction = y >= barTop && y < barBottom && x >= barLeft && x < barRight;
      let px = INK;
      if (outside) px = CLEAR;
      else if (topBar || (stem && !redaction)) px = PAPER;
      else if (redaction) px = INK;
      row.push(...px);
    }
    rows.push(Buffer.from(row));
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('extension/public/icons', { recursive: true });
for (const s of [16, 48, 128]) writeFileSync(`extension/public/icons/${s}.png`, png(s));
writeFileSync('site/assets/icon-128.png', png(128));
console.log('icons written');
