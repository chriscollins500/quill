// Render an original compass rose as the neutral cover. No image dependencies.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFile } from 'node:fs/promises';
const width = 512,
  height = 768,
  raw = Buffer.alloc((width * 3 + 1) * height);
let seed = 32;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
for (let y = 0; y < height; y++)
  for (let x = 0; x < width; x++) {
    const r = Math.hypot(x - 256, y - 366),
      angle = Math.atan2(y - 366, x - 256);
    const a = Math.abs((angle * 4) / Math.PI),
      offset = (Math.abs(a - Math.round(a)) * Math.PI) / 4;
    const l = r * Math.cos(offset),
      b = r * Math.sin(offset);
    const gold =
      b < 18 * (1 - l / (Math.round(a) % 2 ? 79 : 142)) ||
      Math.abs(r - 109) < 0.75 ||
      Math.abs(r - 103) < 0.5 ||
      (r > 94 && r < 101 && Math.sin(72 * angle) > 0.84);
    const glow = Math.exp(-r / 180),
      f = glow * 50 + random() * 2;
    raw.set(
      gold || random() < 0.001 ? [233, 196, 136] : [19 + f * 0.65, 17 + f * 0.5, 30 + f],
      y * (width * 3 + 1) + 1 + x * 3
    );
  }
function int(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(key, data) {
  const payload = Buffer.concat([Buffer.from(key), data]);
  return Buffer.concat([int(data.length), payload, int(crc32(payload))]);
}
await writeFile(
  new URL('../assets/blank.png', import.meta.url),
  Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([int(width), int(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
);
