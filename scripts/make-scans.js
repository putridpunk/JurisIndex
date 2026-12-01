// Gera digitalizações de teste (PNG) com texto de referência (.txt) para medir o OCR: nítida, inclinada, com ruído e de baixa resolução.
// Uso: node scripts/make-scans.js [pasta=samples/scans]
// Não substitui digitalizações reais, mas permite comparar versões do OCR de forma repetível.
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';

const out = process.argv[2] || 'samples/scans';
fs.mkdirSync(out, { recursive: true });

const TEXT = [
  'ACÓRDÃO DO SUPREMO TRIBUNAL DE JUSTIÇA',
  'Processo n.º 1234/20.5T8LSB.L1.S1',
  'Relator: Conselheiro António Ferreira',
  'I. A responsabilidade civil extracontratual pressupõe a verificação cumulativa',
  'do facto, da ilicitude, da culpa, do dano e do nexo de causalidade, nos termos',
  'do artigo 483.º do Código Civil. O recurso foi julgado improcedente.',
  'II. A cláusula penal fixada pelas partes não é manifestamente excessiva, pelo que',
  'não há lugar à sua redução equitativa. Lisboa, 14 de março de 2023.',
].join('\n');

let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

function render(name, { angle = 0, noise = 0, scale = 1, blur = 0 }) {
  const W = Math.round(1240 * scale), H = Math.round(700 * scale);
  const c = createCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#f7f5ee'; g.fillRect(0, 0, W, H);
  g.save();
  g.translate(W / 2, H / 2); g.rotate((angle * Math.PI) / 180); g.translate(-W / 2, -H / 2);
  g.fillStyle = '#1a1a1a';
  g.font = `${Math.round(26 * scale)}px "Times New Roman", serif`;
  TEXT.split('\n').forEach((l, i) => g.fillText(l, 60 * scale, (80 + i * 62) * scale));
  g.restore();
  if (blur) { g.filter = `blur(${blur}px)`; g.drawImage(c, 0, 0); g.filter = 'none'; }
  if (noise) {
    const img = g.getImageData(0, 0, W, H), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * noise; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
    g.putImageData(img, 0, 0);
  }
  fs.writeFileSync(path.join(out, name + '.png'), c.toBuffer('image/png'));
  fs.writeFileSync(path.join(out, name + '.txt'), TEXT.replace(/\n/g, ' '));
}

render('nitida', {});
render('inclinada-2graus', { angle: 2 });
render('inclinada-4graus', { angle: 4 });
render('ruido', { noise: 90 });
render('baixa-resolucao', { scale: 0.55, blur: 0.6 });
console.log('Digitalizações de teste criadas em ' + out);
