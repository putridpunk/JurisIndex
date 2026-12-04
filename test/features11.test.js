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

/** Ficheiro .msg mínimo (contentor CFB v3 com sectores de 512 bytes): só os campos de texto que a aplicação lê. */
function makeMsg({ subject, body, sender, html }) {
  const SEC = 512, END = 0xfffffffe, FREE = 0xffffffff, NONE = 0xffffffff;
  const utf16 = (s) => Buffer.from(s, 'utf16le');
  const streams = [
    ['__properties_version1.0', Buffer.alloc(32)],
    ['__substg1.0_0037001F', utf16(subject)], ['__substg1.0_0C1A001F', utf16(sender)],
    ...(body ? [['__substg1.0_1000001F', utf16(body)]] : []),
    ...(html ? [['__substg1.0_10130102', Buffer.from(html, 'utf8')]] : []), // corpo só em HTML (newsletters)
  ].map(([name, data]) => [name, data, Math.max(4096, Math.ceil(data.length / SEC) * SEC)]); // 4096+: evita o «mini stream»
  const dirCount = 1 + streams.length, dirSecs = Math.ceil(dirCount / 4);
  const dataSecs = streams.map(([, , size]) => size / SEC);
  const total = 1 + dirSecs + dataSecs.reduce((a, b) => a + b, 0); // 1 sector de FAT
  const fat = Buffer.alloc(SEC, 0xff);
  const setFat = (i, v) => fat.writeUInt32LE(v >>> 0, i * 4);
  setFat(0, 0xfffffffd); // o próprio sector da FAT
  for (let i = 0; i < dirSecs; i++) setFat(1 + i, i + 1 < dirSecs ? 2 + i : END);
  let next = 1 + dirSecs;
  const starts = dataSecs.map((n) => { const s = next; for (let i = 0; i < n; i++) setFat(s + i, i + 1 < n ? s + i + 1 : END); next += n; return s; });
  const entry = (name, type, left, right, child, start, size) => {
    const e = Buffer.alloc(128);
    e.write(name, 0, 'utf16le'); e.writeUInt16LE((name.length + 1) * 2, 64);
    e[66] = type; e[67] = 1;
    e.writeUInt32LE(left, 68); e.writeUInt32LE(right, 72); e.writeUInt32LE(child, 76);
    e.writeUInt32LE(start, 116); e.writeUInt32LE(size, 120);
    return e;
  };
  const dir = [entry('Root Entry', 5, NONE, NONE, 1, END, 0), ...streams.map(([n, d], i) => entry(n, 2, NONE, i + 2 <= streams.length ? i + 2 : NONE, NONE, starts[i], dataSecs[i] * SEC))];
  while (dir.length < dirSecs * 4) dir.push(Buffer.alloc(128));
  for (const e of dir.slice(dirCount)) e.writeUInt32LE(NONE, 68), e.writeUInt32LE(NONE, 72), e.writeUInt32LE(NONE, 76);
  const head = Buffer.alloc(SEC, 0);
  Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(head, 0);
  head.writeUInt16LE(0x3e, 24); head.writeUInt16LE(3, 26); head.writeUInt16LE(0xfffe, 28); head.writeUInt16LE(9, 30); head.writeUInt16LE(6, 32);
  head.writeUInt32LE(1, 44); head.writeUInt32LE(1, 48); head.writeUInt32LE(4096, 56); head.writeUInt32LE(END, 60); head.writeUInt32LE(END, 68);
  head.fill(0xff, 76); head.writeUInt32LE(0, 76); // DIFAT[0] = sector 0 (a FAT)
  const dataBufs = streams.map(([, d, size]) => Buffer.concat([d, Buffer.alloc(size - d.length)]));
  const out = Buffer.concat([head, fat, ...dir, ...dataBufs]);
  assert.equal(out.length, SEC * (1 + total));
  return out;
}

test('.msg do Outlook: lê o assunto, o remetente e o texto da mensagem', async () => {
  const buf = makeMsg({ subject: 'Prazo da contestação do processo 12/24.1T8TST', sender: 'Ana Exemplo', body: 'Boa tarde, a contestação deve ser entregue até sexta-feira. Cumprimentos.' });
  const { parseMsg } = await import('../src/msg.js');
  const m = parseMsg(buf);
  assert.equal(m.subject, 'Prazo da contestação do processo 12/24.1T8TST');
  assert.equal(m.from, 'Ana Exemplo');
  assert.match(m.text, /contestação deve ser entregue até sexta-feira/);
  // e o percurso completo: carregar, rever e guardar
  const f = new FormData();
  f.append('files', new Blob([buf]), 'aviso.msg');
  const up = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  assert.ok(up.uploadId, 'o .msg é aceite');
  const doc = (await send('POST', '/api/documents', { uploadId: up.uploadId, ...up.suggestions })).body;
  assert.equal(doc.nature, 'E-mail');
  const found = (await j('/api/search?q=sexta-feira')).body;
  assert.ok(found.results.some((r) => r.id === doc.id), 'o texto da mensagem é pesquisável');
});

test('.msg só com corpo em HTML: converte o HTML em texto pesquisável', async () => {
  const buf = makeMsg({ subject: 'Boletim de novidades', sender: 'Secretaria', html: '<html><body><h1>Boletim</h1><p>Foi publicada a nova <b>portaria</b> sobre taxas.</p><br><br><br><p>Cumprimentos</p></body></html>' });
  const { parseMsg } = await import('../src/msg.js');
  const m = parseMsg(buf);
  assert.match(m.text, /Foi publicada a nova portaria sobre taxas/);
  assert.doesNotMatch(m.text, /<[a-z]/i, 'sem etiquetas HTML');
  assert.doesNotMatch(m.text, /\n{3,}/, 'sem linhas em branco a mais');
});

test('exportação para o Zotero: BibTeX e RIS bem formados, com caracteres especiais e várias entradas', async () => {
  const a = await ingest('ref-a.txt', 'Estudo sobre a prescrição\nAutor: Maria Santos\nResumo\nEste texto estuda a prescrição & a caducidade (100% do prazo) no regime de {chaves}.');
  const b = await ingest('ref-b.txt', 'Outro estudo sobre responsabilidade civil\nAutor: João Pereira\nResumo\nTexto sobre responsabilidade.');
  const ids = `${a.id},${b.id}`;
  const bib = await (await fetch(`${base}/api/export?format=bibtex&ids=${ids}`)).text();
  const entries = bib.split(/^@/m).filter(Boolean);
  assert.equal(entries.length, 2);
  for (const e of entries) {
    assert.equal((e.match(/\{/g) || []).length, (e.match(/\}/g) || []).length, 'chavetas equilibradas');
    assert.match(e, /^\w+\{[a-z0-9_]+,\n/, 'tipo e chave de citação');
  }
  assert.equal(new Set(entries.map((e) => e.split(',')[0])).size, 2, 'chaves únicas');
  const ris = await (await fetch(`${base}/api/export?format=ris&ids=${ids}`)).text();
  const lines = ris.split('\r\n').filter(Boolean);
  assert.ok(lines.every((l) => /^[A-Z][A-Z0-9]  - /.test(l)), 'todas as linhas são «XX  - valor»');
  assert.equal(lines.filter((l) => l.startsWith('TY  - ')).length, 2);
  assert.equal(lines.filter((l) => l.startsWith('ER  - ')).length, 2);
  assert.equal(lines.filter((l) => l.startsWith('TI  - ')).length, 2);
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

test('mapLimit: respeita o limite de tarefas em simultâneo e mantém a ordem dos resultados', async () => {
  const { mapLimit } = await import('../src/util.js');
  let ativas = 0, maximo = 0;
  const r = await mapLimit([30, 5, 20, 1, 10], 2, async (ms, i) => {
    ativas++; maximo = Math.max(maximo, ativas);
    await new Promise((res) => setTimeout(res, ms));
    ativas--;
    return i;
  });
  assert.deepEqual(r, [0, 1, 2, 3, 4]);
  assert.equal(maximo, 2);
  assert.deepEqual(await mapLimit([], 3, async () => 1), []);
});

test('carregar vários ficheiros de uma vez mantém a ordem e a importação em paralelo não duplica', async () => {
  const mk = (names) => { const f = new FormData(); for (const [n, t] of names) f.append('files', new Blob([Buffer.from(t, 'utf8')]), n); return f; };
  const textos = [['a-primeiro.txt', 'Texto inventado do primeiro ficheiro sobre arrendamento.'], ['b-segundo.txt', 'Texto inventado do segundo ficheiro sobre mandato.'], ['c-terceiro.txt', 'Texto inventado do terceiro ficheiro sobre doação.'], ['d-quarto.txt', 'Texto inventado do quarto ficheiro sobre usufruto.']];
  const up = (await j('/api/uploads', { method: 'POST', body: mk(textos) })).body;
  assert.deepEqual(up.map((u) => u.fileName), textos.map(([n]) => n), 'a resposta segue a ordem da seleção');
  // dois ficheiros iguais no mesmo lote (lidos em paralelo): só um é guardado
  const igual = 'Texto inventado repetido, sobre servidões de passagem e o respetivo registo.';
  const f = mk([['rep-1.txt', igual], ['rep-2.txt', igual], ['outro-1.txt', 'Texto inventado diferente, sobre compropriedade.'], ['outro-2.txt', 'Mais um texto inventado, sobre propriedade horizontal.']]);
  f.append('paths', 'rep-1.txt'); f.append('paths', 'rep-2.txt'); f.append('paths', 'outro-1.txt'); f.append('paths', 'outro-2.txt');
  const r = (await j('/api/import', { method: 'POST', body: f })).body;
  const por = (s) => r.filter((x) => x.status === s).length;
  assert.equal(por('imported'), 3);
  assert.equal(por('duplicate'), 1);
});

/** PDF inventado com várias páginas, para o progresso da leitura. */
async function pdfPaginas(n) {
  const { default: PDFDocument } = await import('pdfkit');
  return new Promise((resolve) => {
    const d = new PDFDocument(), chunks = [];
    d.on('data', (c) => chunks.push(c)); d.on('end', () => resolve(Buffer.concat(chunks)));
    for (let i = 1; i <= n; i++) { if (i > 1) d.addPage(); d.fontSize(14).text(`Página número ${i} de um texto inventado sobre arrendamento e renda.`); }
    d.end();
  });
}

test('progresso da leitura: a extração de PDF reporta «página X de Y» até à última, também através da worker thread', async () => {
  const { extractText } = await import('../src/extract.js');
  const { extractPool } = await import('../src/pool.js');
  const ficheiro = path.join(DATA, 'progresso.pdf');
  fs.writeFileSync(ficheiro, await pdfPaginas(5));
  const direto = [];
  await extractText(ficheiro, 'pdf', (p) => direto.push(p));
  assert.deepEqual(direto.map((p) => p.done), [1, 2, 3, 4, 5]);
  assert.ok(direto.every((p) => p.total === 5));
  const viaThread = [];
  const r = await extractPool.run('extract', { path: ficheiro, ext: 'pdf' }, (p) => viaThread.push(p));
  assert.equal(r.pages.length, 5);
  assert.ok(viaThread.length >= 2, 'chega pelo menos a primeira e a última página');
  assert.deepEqual(viaThread.at(-1), { done: 5, total: 5 });
  // formatos sem páginas (texto) não reportam nada e continuam a funcionar
  const txt = path.join(DATA, 'progresso.txt');
  fs.writeFileSync(txt, 'Texto inventado sem páginas.');
  const nada = [];
  assert.ok((await extractText(txt, 'txt', (p) => nada.push(p))).text.includes('sem páginas'));
  assert.equal(nada.length, 0);
});

test('progresso da leitura: o ecrã consulta-o por identificador; o que é inválido fica vazio e o registo limpa-se no fim', async () => {
  const { setProgress, getProgress } = await import('../src/progress.js');
  const id = 'ab12cd34ef56ab12cd34ef56ab12cd34';
  assert.deepEqual((await j('/api/uploads/progress/' + id)).body, {});
  setProgress(id, { done: 3, total: 9 });
  assert.deepEqual((await j('/api/uploads/progress/' + id)).body, { done: 3, total: 9 });
  assert.deepEqual((await j('/api/uploads/progress/nao-e-um-id')).body, {}, 'identificadores inválidos não devolvem nada');
  // um carregamento com o cabeçalho acompanha-se e, no fim, o registo desaparece
  const pid = 'cd34ef56ab12cd34ef56ab12cd34ef56';
  const f = new FormData();
  f.append('files', new Blob([await pdfPaginas(3)]), 'tres-paginas.pdf');
  const up = (await j('/api/uploads', { method: 'POST', headers: { 'x-progress-id': pid }, body: f })).body;
  assert.equal(up[0].pages, 3);
  assert.deepEqual(getProgress(pid), {}, 'o registo é limpo quando o ficheiro fica lido');
  assert.deepEqual((await j('/api/uploads/progress/' + pid)).body, {});
});

test('OCR: ler várias páginas ao mesmo tempo dá o mesmo texto que ler uma de cada vez, e conta todas as páginas', async () => {
  const { createCanvas } = await import('@napi-rs/canvas');
  const { default: PDFDocument } = await import('pdfkit');
  const { ocrFile } = await import('../src/ocr.js');
  // PDF digitalizado inventado: quatro páginas que são só imagens (sem texto)
  const frases = ['Contrato de arrendamento urbano', 'Renda mensal e caução', 'Resolução do contrato por falta de pagamento', 'Despejo e entrega do locado'];
  const pdf = await new Promise((resolve) => {
    const d = new PDFDocument({ size: [595, 842], margin: 0 }), chunks = [];
    d.on('data', (c) => chunks.push(c)); d.on('end', () => resolve(Buffer.concat(chunks)));
    frases.forEach((f, i) => {
      if (i) d.addPage({ size: [595, 842], margin: 0 });
      const c = createCanvas(1190, 1684), g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#000'; g.font = 'bold 54px Arial';
      for (let l = 0; l < 6; l++) g.fillText(f, 80, 200 + l * 120);
      d.image(c.toBuffer('image/png'), 0, 0, { width: 595, height: 842 });
    });
    d.end();
  });
  const ficheiro = path.join(DATA, 'digitalizado-4pag.pdf');
  fs.writeFileSync(ficheiro, pdf);
  const vazio = ['', '', '', ''];
  const prog1 = [], prog3 = [];
  const um = await ocrFile(ficheiro, 'pdf', vazio, ['por'], (p) => prog1.push(p.done), { threads: 1 });
  const tres = await ocrFile(ficheiro, 'pdf', vazio, ['por'], (p) => prog3.push(p.done), { threads: 3 });
  assert.deepEqual(tres, um, 'o texto não depende de quantas páginas se leem ao mesmo tempo');
  assert.equal(um.length, 4);
  assert.match(um[0].toLowerCase(), /arrendamento/);
  assert.match(um[3].toLowerCase(), /despejo/);
  assert.equal(Math.max(...prog3), 4, 'todas as páginas são contadas');
  assert.deepEqual([...prog3].sort(), [0, 1, 2, 3, 4], 'um aviso no início e um por página lida');
});
