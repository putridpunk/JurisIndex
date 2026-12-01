// Teste de qualidade e velocidade do OCR com digitalizações reais.
// Uso: node scripts/bench-ocr.js [pasta=samples] [idiomas=por]
// Para cada ficheiro (PDF ou imagem) que tenha ao lado um .txt com o texto correto (mesmo nome), mede o tempo por página
// e a exatidão (1 − distância de Levenshtein / tamanho do texto correto, por carateres, sem contar espaços repetidos).
// Sem o .txt, só mede o tempo. Coloque aqui as suas digitalizações reais para um resultado fiável.
import fs from 'node:fs';
import path from 'node:path';
import { ocrFile } from '../src/ocr.js';

const dir = process.argv[2] || 'samples';
const langs = (process.argv[3] || 'por').split(',');
const EXT = /\.(pdf|png|jpe?g|webp|bmp)$/i;
const squash = (s) => s.replace(/\s+/g, ' ').trim();

function levenshtein(a, b) {
  if (a.length < b.length) [a, b] = [b, a];
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

const files = fs.readdirSync(dir).filter((f) => EXT.test(f)).sort();
if (!files.length) { console.error('Nenhum PDF ou imagem em ' + dir); process.exit(1); }
console.log(`OCR em ${files.length} ficheiro(s) de "${dir}" (idiomas: ${langs.join(', ')})\n`);
let totalSec = 0, totalPages = 0;
const scores = [];
for (const f of files) {
  const p = path.join(dir, f);
  const ext = path.extname(f).slice(1).toLowerCase().replace('jpeg', 'jpg');
  const t0 = performance.now();
  const pages = await ocrFile(p, ext, [], langs);
  const sec = (performance.now() - t0) / 1000;
  totalSec += sec; totalPages += pages.length;
  const truthFile = p.replace(EXT, '.txt');
  let acc = '';
  if (fs.existsSync(truthFile)) {
    const truth = squash(fs.readFileSync(truthFile, 'utf8')), got = squash(pages.join(' '));
    const score = Math.max(0, 1 - levenshtein(got, truth) / Math.max(1, truth.length));
    scores.push(score);
    acc = `  exatidão ${(score * 100).toFixed(1)} %`;
  }
  console.log(`${f.padEnd(40)} ${String(pages.length).padStart(3)} pág.  ${sec.toFixed(1).padStart(6)} s  (${(sec / Math.max(1, pages.length)).toFixed(1)} s/pág.)${acc}`);
}
console.log(`\nTotal: ${totalPages} páginas em ${totalSec.toFixed(1)} s (${(totalSec / Math.max(1, totalPages)).toFixed(1)} s por página).`);
if (scores.length) console.log(`Exatidão média: ${(100 * scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1)} % em ${scores.length} ficheiro(s) com texto de referência.`);
else console.log('Nenhum ficheiro tinha um .txt de referência: só foi medida a velocidade.');
process.exit(0);
