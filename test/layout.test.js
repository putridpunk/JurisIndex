import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { layoutText, findGutters, joinHyphens } from '../src/layout.js';
import { extractText } from '../src/extract.js';

const item = (str, x, y, size = 11) => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.5, height: size });

test('palavras cortadas no fim da linha voltam a ser uma só', () => {
  assert.equal(joinHyphens('A responsa-\nbilidade civil'), 'A responsabilidade civil');
  assert.equal(joinHyphens('o ex-\nMinistro'), 'o ex-\nMinistro', 'não junta se a seguinte começar por maiúscula');
});

test('duas colunas: lê a coluna da esquerda inteira e depois a da direita', () => {
  const items = [];
  for (let i = 0; i < 10; i++) {
    items.push(item(`esquerda linha ${i + 1} do primeiro texto`, 50, 780 - i * 14));
    items.push(item(`direita linha ${i + 1} do segundo texto`, 320, 780 - i * 14));
  }
  const t = layoutText(items);
  assert.ok(t.indexOf('esquerda linha 10') < t.indexOf('direita linha 1 '), 'esquerda toda antes da direita');
  assert.ok(!/esquerda linha 1 do primeiro texto direita/.test(t), 'sem misturar as colunas na mesma linha');
});

test('um título a toda a largura fica antes das colunas', () => {
  const items = [item('TÍTULO DO ACÓRDÃO QUE OCUPA A LARGURA TODA DA PÁGINA E ATRAVESSA O CORREDOR', 50, 820, 12)];
  for (let i = 0; i < 8; i++) { items.push(item(`coluna A ${i + 1} texto texto texto`, 50, 780 - i * 14)); items.push(item(`coluna B ${i + 1} texto texto texto`, 320, 780 - i * 14)); }
  const t = layoutText(items);
  assert.ok(t.startsWith('TÍTULO'));
  assert.ok(t.indexOf('coluna A 8') < t.indexOf('coluna B 1 '));
});

test('uma coluna normal fica na mesma ordem e não cria corredores falsos', () => {
  const items = Array.from({ length: 12 }, (_, i) => item(`Linha ${i + 1} de um texto corrido com várias palavras seguidas`, 50, 780 - i * 14));
  assert.deepEqual(findGutters([], 500), []);
  const t = layoutText(items);
  assert.equal(t.split('\n').length, 12);
  assert.ok(t.startsWith('Linha 1 ') && t.endsWith('seguidas'));
});

test('tabela simples: as células ficam separadas por barras', () => {
  const rows = [['Artigo', 'Prazo', 'Valor'], ['483.º', '3 anos', '500 €'], ['498.º', '3 anos', '750 €'], ['309.º', '20 anos', '900 €']];
  const items = rows.flatMap((r, i) => r.map((c, k) => item(c, 50 + k * 140, 780 - i * 16)));
  const t = layoutText(items);
  assert.match(t, /Artigo \| Prazo \| Valor/);
  assert.match(t, /483\.º \| 3 anos \| 500 €/);
});

test('texto rodado: devolve null para se usar a ordem original', () => {
  assert.equal(layoutText([{ str: 'vertical', transform: [0, 11, -11, 0, 50, 700], width: 40, height: 11 }]), null);
});

test('PDF real com duas colunas escritas linha a linha: a extração separa as colunas', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'juris-lay-')), 'colunas.pdf');
  const doc = new PDFDocument({ margin: 40 });
  doc.pipe(fs.createWriteStream(file));
  doc.fontSize(10);
  for (let i = 0; i < 14; i++) {
    doc.text(`Esquerda ${i + 1} lorem ipsum dolor sit`, 40, 60 + i * 16, { width: 220, lineBreak: false });
    doc.text(`Direita ${i + 1} amet consectetur elit`, 320, 60 + i * 16, { width: 220, lineBreak: false });
  }
  doc.end();
  await new Promise((r) => doc.on('end', r));
  await new Promise((r) => setTimeout(r, 100));
  const r = await extractText(file, 'pdf');
  const t = r.pages[0];
  assert.ok(t.indexOf('Esquerda 14') < t.indexOf('Direita 1 '), t.slice(0, 200));
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
