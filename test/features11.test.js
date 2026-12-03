import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f11-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const store = await import('../src/db.js');
const { closePools } = await import('../src/pool.js');
const { pieceKind, findProcess, PIECE_TYPES } = await import('../src/pieces.js');
const { textQuality, cleanWords } = await import('../src/util.js');
let server, base;
before(async () => { await new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }); });
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows */ }
});

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; };
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function ingest(name, text) {
  const f = new FormData();
  f.append('files', new Blob([Buffer.from(text, 'utf8')]), name);
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  return (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions })).body;
}

/* texto inventado: nenhum documento real */
const CONTESTACAO = 'Exmo. Senhor Doutor Juiz de Direito\nProcesso n.º 812/22.4T8PRT\nCONTESTAÇÃO\nA Ré vem contestar a ação nos termos seguintes: não é verdade que a Autora tenha pago a renda em dezembro.';
const PETICAO = 'Exmo. Senhor Doutor Juiz de Direito do Tribunal Judicial\nProcesso n.º 812/22.4T8PRT\nPetição inicial\nA Autora vem propor a presente ação declarativa contra a Ré, pedindo a condenação no pagamento das rendas em atraso.';
const RECURSO = 'Exmos. Senhores Juízes Desembargadores\nProcesso n.º 812/22.4T8PRT\nMotivação de recurso\nO Réu, não se conformando com a sentença proferida, vem interpor o presente recurso de apelação.';
const PRONUNCIA = 'Tribunal Judicial da Comarca de Teste\nProcesso n.º 77/23.1PBTST\nDespacho de pronúncia\nTerminada a instrução, o juiz pronuncia o arguido pelos factos descritos na acusação.';
const DESIGNACAO = 'Tribunal Judicial da Comarca de Teste\nProcesso n.º 77/23.1PBTST\nDespacho\nDesigno o dia 15 de março de 2027, pelas 10h00, para a realização da audiência de julgamento.';
const PROMOCAO = 'Ministério Público\nDIAP de Teste\nProcesso n.º 77/23.1PBTST\nPromoção\nPromovo que seja notificado o arguido para juntar aos autos o comprovativo do pagamento.';

test('tipos de peça: reconhece contestação, petição, recurso, pronúncia, designação de data e promoção', () => {
  const k = (t) => pieceKind(t)?.tipo;
  assert.equal(k(CONTESTACAO), 'Contestação');
  assert.equal(k(PETICAO), 'Petição inicial');
  assert.equal(k(RECURSO), 'Recurso');
  assert.equal(k(PRONUNCIA), 'Despacho de pronúncia');
  assert.equal(k(DESIGNACAO), 'Despacho de designação de data');
  assert.equal(k(PROMOCAO), 'Promoção do Ministério Público');
  assert.equal(k('Resposta ao recurso\nExmo. Senhor Juiz Desembargador\nProcesso n.º 3/21.0T8LSB\nO Recorrido apresenta a sua resposta.'), 'Resposta ao recurso');
  for (const t of PIECE_TYPES) assert.ok(typeof t === 'string' && t.length > 3);
});

test('tipos de peça: um texto doutrinário sobre a contestação ou o recurso não é uma peça', () => {
  assert.equal(pieceKind('A contestação no processo civil\nEste artigo estuda o regime da contestação e do recurso de apelação na doutrina portuguesa.'), null);
  assert.equal(pieceKind('Resumo\nO presente estudo analisa a pronúncia dos arguidos como conceito académico.'), null);
});

test('qualidade do OCR: texto limpo pontua alto, lixo pontua baixo, texto curto fica por avaliar', () => {
  const bom = 'O arrendatário obriga-se a pagar a renda mensal até ao dia oito de cada mês, nos termos do contrato celebrado entre as partes em dois mil e vinte.';
  const lixo = 'Oarr8ndat4rio ~~ obrlga-8e xkjwqzp pagarr aa rrenda mmmensal bbbc dfgh qwrtpsd lL1ll ,;; rAbCdE tttt fgjkl 1l1l xcvbnm pqrstv';
  assert.ok(textQuality(bom.repeat(3)) >= 90);
  assert.ok(textQuality(lixo.repeat(3)) < 50);
  assert.equal(textQuality('três palavras apenas'), -1);
  assert.ok(cleanWords(bom).clean > cleanWords(lixo).clean);
  assert.equal(findProcess('Proc. 1356/19.7JAPRT do DIAP'), '1356/19.7JAPRT');
});

test('filtro por processo e por tipo de peça, e lista de processos na biblioteca', async () => {
  const docs = [];
  for (const [n, t] of [['contestacao', CONTESTACAO], ['peticao', PETICAO], ['recurso', RECURSO], ['pronuncia', PRONUNCIA], ['designacao', DESIGNACAO]]) docs.push(await ingest(n + '.txt', t));
  const peca = (await j('/api/search?tipoPeca=' + encodeURIComponent('Contestação'))).body;
  assert.equal(peca.total, 1);
  assert.equal(peca.results[0].piece, 'Contestação');
  const proc = (await j('/api/search?processo=812/22.4T8PRT')).body;
  assert.equal(proc.total, 3, 'contestação, petição e recurso são do mesmo processo');
  assert.equal((await j('/api/search?processo=77/23.1pbtst')).body.total, 2, 'o número escreve-se em maiúsculas ou minúsculas');
  assert.equal((await j('/api/search?processo=999/99.9XXXXX')).body.total, 0);
  const f = (await j('/api/facets')).body;
  assert.ok(f.pieces.some((p) => p.value === 'Petição inicial'));
  const p812 = f.processes.find((p) => p.value === '812/22.4T8PRT');
  assert.equal(p812?.n, 3);
  assert.ok(f.processes.find((p) => p.value === '77/23.1PBTST'));
  assert.equal((await j('/api/search?processo=812/22.4T8PRT&tipoPeca=Recurso')).body.total, 1, 'os dois filtros combinam');
});

test('bibliotecas anteriores: o tipo de peça é calculado em segundo plano', async () => {
  const d = await ingest('antigo.txt', CONTESTACAO.replace('812/22.4T8PRT', '55/20.0T8AAA'));
  store.db.prepare("UPDATE documents SET piece = '', derived_v = 1 WHERE id = ?").run(d.id);
  assert.equal((await j('/api/documents/' + d.id)).body.piece, '');
  while (store.backfillDerived(10) > 0);
  assert.equal((await j('/api/documents/' + d.id)).body.piece, 'Contestação');
});

test('leitura fraca: o filtro, a contagem e a fila só apanham o que foi lido por OCR com pouco texto ou muitos erros', async () => {
  const a = await ingest('digitalizado-a.txt', 'Texto curto de teste.');
  const b = await ingest('digitalizado-b.txt', 'O arrendatário obriga-se a pagar a renda mensal até ao dia oito de cada mês, nos termos do contrato celebrado entre as partes. '.repeat(8));
  const c = await ingest('digitalizado-c.txt', 'O arrendatário obriga-se a pagar a renda mensal até ao dia oito de cada mês, nos termos do contrato celebrado entre as partes. '.repeat(8));
  const set = store.db.prepare("UPDATE documents SET ocr_status = 'done', page_count = ?, ocr_quality = ? WHERE id = ?");
  set.run(5, -1, a.id); // 5 páginas e quase nada de texto
  set.run(1, 45, b.id); // texto de sobra, mas 45% de palavras limpas
  set.run(1, 96, c.id); // leitura boa
  const weak = (await j('/api/search?ocr=weak&unlimited=true')).body.results.map((x) => x.id).sort();
  assert.deepEqual(weak, [a.id, b.id].sort());
  assert.equal((await j('/api/stats')).body.ocrWeak, 2);
  assert.equal((await j('/api/documents/' + b.id)).body.ocrQuality, 45);
  // só se revêem PDF e imagens: um .txt não entra na fila
  assert.equal((await send('POST', '/api/ocr/queue', { weak: true })).body.queued, 0);
});
