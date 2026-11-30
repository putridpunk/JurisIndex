// Gera build/JurisIndex.ico (PNG dentro de ICO) com a balança do JurisIndex. Uso: node installer/make-icon.mjs <destino.ico>
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';

const out = process.argv[2] || 'build/JurisIndex.ico';
const SIZES = [16, 24, 32, 48, 64, 128, 256];

function draw(size) {
  const c = createCanvas(size, size);
  const g = c.getContext('2d');
  const k = size / 32;
  g.fillStyle = '#22324d';
  g.beginPath();
  g.roundRect(0, 0, size, size, 6 * k);
  g.fill();
  g.strokeStyle = '#e8d9b5';
  g.fillStyle = 'rgba(232,217,181,0.18)';
  g.lineWidth = Math.max(1, 1.8 * k);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const P = (x, y) => [x * k, y * k];
  const line = (pts) => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x * k, y * k) : g.moveTo(x * k, y * k))); g.stroke(); };
  line([[16, 6], [16, 24]]);
  line([[9, 9], [23, 9]]);
  line([[11, 24], [21, 24]]);
  for (const cx of [6, 20]) { // pratos da balança
    g.beginPath(); g.moveTo(...P(cx + 3, 9)); g.lineTo(...P(cx, 17)); g.lineTo(...P(cx + 6, 17)); g.closePath(); g.fill(); g.stroke();
  }
  return c.toBuffer('image/png');
}

const images = SIZES.map((s) => ({ s, buf: draw(s) }));
const header = Buffer.alloc(6);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);
let offset = 6 + 16 * images.length;
const entries = images.map(({ s, buf }) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s === 256 ? 0 : s, 0);
  e.writeUInt8(s === 256 ? 0 : s, 1);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(buf.length, 8);
  e.writeUInt32LE(offset, 12);
  offset += buf.length;
  return e;
});
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, Buffer.concat([header, ...entries, ...images.map((i) => i.buf)]));
console.log('ícone gerado:', out);
