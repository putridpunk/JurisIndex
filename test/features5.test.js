import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFDocument as PdfLib } from 'pdf-lib';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f5-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
const { extractText } = await import('../src/extract.js');
const { templateFields, fillTemplate, dateLong } = await import('../public/template.js');
const { parseBibtex, parseRis, formatAuthor, isoDate, unLatex } = await import('../src/refs.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; };
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function ingest(name) {
  const f = new FormData();
  f.append('files', new Blob([fs.readFileSync(path.join('samples', name))]), name);
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  return (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions })).body;
}

let law, ac, col;
test('mapa de citações: liga o acórdão ao diploma e respeita a coleção', async () => {
  law = await ingest('decreto-lei-exemplo.txt');
  ac = await ingest('acordao-stj.pdf');
  const other = await ingest('parecer-rgpd-trabalho.docx');
  const m = (await j('/api/citation-map')).body;
  assert.ok(m.edges.some((e) => e.from === `d${ac.id}` && e.to === `d${law.id}`), JSON.stringify(m.edges));
  const node = m.nodes.find((n) => n.docId === law.id);
  assert.equal(node.citedBy, 1);
  assert.equal(m.nodes.find((n) => n.docId === ac.id).cites, 1);
  col = (await send('POST', '/api/collections', { name: 'Processo 1234' })).body.id;
  await send('POST', `/api/collections/${col}/docs`, { ids: [ac.id, law.id] });
  const mc = (await j(`/api/citation-map?collection=${col}`)).body;
  assert.deepEqual(mc.nodes.filter((n) => n.type === 'doc').map((n) => n.docId).sort(), [ac.id, law.id].sort());
  assert.ok(!mc.nodes.some((n) => n.docId === other.id), 'a coleção só mostra os seus documentos');
});

test('resumo de um processo: PDF e Word com documentos, prazos e excertos; notas privadas só a pedido', async () => {
  await send('POST', '/api/deadlines', { title: 'Contestação do réu', date: '2030-04-10', kind: 'prazo', collectionId: col });
  await send('POST', `/api/documents/${ac.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'passagem importante do acórdão', note: 'ver depois' });
  await send('POST', `/api/documents/${ac.id}/annotations`, { kind: 'note', page: 0, quote: '', note: 'SEGREDO PRIVADO' });

  const pdf = await fetch(base + `/api/collections/${col}/summary?format=pdf`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-disposition'), /Resumo/);
  const buf = Buffer.from(await pdf.arrayBuffer());
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
  const file = path.join(DATA, 'resumo.pdf');
  fs.writeFileSync(file, buf);
  const t = (await extractText(file, 'pdf')).text;
  for (const s of ['Processo 1234', 'Documentos', 'Cronologia', 'Contestação do réu', 'passagem importante']) assert.ok(t.includes(s), 'falta no PDF: ' + s);
  assert.ok(!t.includes('SEGREDO'), 'as notas privadas ficam de fora por omissão');
  assert.equal((await PdfLib.load(buf)).getPageCount() >= 1, true);

  const withNotes = fs.writeFileSync(file, Buffer.from(await (await fetch(base + `/api/collections/${col}/summary?format=pdf&notes=1`)).arrayBuffer()));
  void withNotes;
  assert.ok((await extractText(file, 'pdf')).text.includes('SEGREDO PRIVADO'), 'com notes=1 as notas entram');

  const docx = await fetch(base + `/api/collections/${col}/summary?format=docx`);
  assert.match(docx.headers.get('content-type'), /wordprocessingml/);
  const zip = await JSZip.loadAsync(Buffer.from(await docx.arrayBuffer()));
  const xml = await zip.file('word/document.xml').async('string');
  assert.ok(xml.includes('Processo 1234') && xml.includes('Contestação do réu') && !xml.includes('SEGREDO'));
  assert.equal((await j('/api/collections/99999/summary')).status, 404);
});

test('modelos com campos: deteta, preenche, mantém os vazios visíveis e gera Word', async () => {
  const body = 'Eu, [[Nome do autor]], venho contestar. Data: [[data da citação|data]]. Valor: [[valor|numero]] euros.\n[[Factos|longo]]\nLisboa, [[hoje]]. [[nome do AUTOR]] assina.';
  const f = templateFields(body);
  assert.deepEqual(f.map((x) => [x.label, x.type]), [['Nome do autor', 'texto'], ['data da citação', 'data'], ['valor', 'numero'], ['Factos', 'longo']]);
  const r = fillTemplate(body, { 'nome do autor': 'Ana Costa', 'data da citação': '2026-03-05' }, { today: '2026-12-01' });
  assert.match(r.text, /Eu, Ana Costa, venho/);
  assert.match(r.text, /Data: 5 de março de 2026\./);
  assert.match(r.text, /Lisboa, 1º de dezembro de 2026\. Ana Costa assina\./, 'o mesmo campo repete-se e [[hoje]] preenche-se sozinho');
  assert.deepEqual(r.missing, ['valor', 'Factos']);
  assert.match(r.text, /Valor: \[valor\] euros\./);
  assert.equal(dateLong('2026-13-40'), '2026-13-40');

  const id = (await send('POST', '/api/clauses', { title: 'Contestação-tipo', body })).body.id;
  const json = (await send('POST', `/api/clauses/${id}/render`, { values: { 'nome do autor': 'Rui Pinto' } })).body;
  assert.ok(json.text.includes('Rui Pinto') && json.missing.length === 3);
  const w = await fetch(base + `/api/clauses/${id}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { 'nome do autor': 'Rui Pinto' }, format: 'docx' }) });
  const xml = await (await JSZip.loadAsync(Buffer.from(await w.arrayBuffer()))).file('word/document.xml').async('string');
  assert.ok(xml.includes('Rui Pinto'));
  assert.equal((await send('POST', '/api/clauses/99999/render', {})).status, 404);
});

test('referências: BibTeX com acentos LaTeX, macros e autores; RIS com continuação de linhas', () => {
  assert.equal(unLatex("Jo{\\~a}o e a respons{\\'a}vel \\c{c}\\~ao"), 'João e a responsável ção');
  assert.equal(formatAuthor('João Pinto da Silva'), 'Silva, João Pinto da');
  assert.equal(formatAuthor('Silva, João'), 'Silva, João');
  assert.equal(formatAuthor('{Banco de Portugal}'), 'Banco de Portugal');
  assert.equal(isoDate('', '2020', 'mar'), '2020-03');
  assert.equal(isoDate('2021/05/03', ''), '2021-05-03');
  assert.equal(isoDate('', 'c. 1999'), '1999');
  const b = parseBibtex(`@string{rev = "Revista de Direito"}
@comment{ignorar isto}
@article{a1, author = {Costa, Ana and Pedro Alves}, title = {{RGPD} e trabalho}, journal = rev, year = 2022, pages = {1--9}, abstract = {Resumo com {chavetas} dentro.}}
@book{b1, title = "Livro" # " Longo", author = "Rui Pinto", year = {2018}}
@misc{sem}`);
  assert.equal(b.entries.length, 2);
  assert.deepEqual(b.entries[0].authors, ['Costa, Ana', 'Alves, Pedro']);
  assert.equal(b.entries[0].source, 'Revista de Direito');
  assert.equal(b.entries[0].pages, '1-9');
  assert.equal(b.entries[0].abstract, 'Resumo com chavetas dentro.');
  assert.equal(b.entries[1].title, 'Livro Longo');
  assert.equal(b.entries[1].nature, 'Livro');
  const r = parseRis('TY  - JOUR\nTI  - Título muito\n  comprido\nAU  - Silva, Rui\nPY  - 2021///\nKW  - a; b\nKW  - c\nER  - \nTY  - GEN\nER  - ');
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].title, 'Título muito comprido');
  assert.deepEqual(r.entries[0].keywords, ['a', 'b', 'c']);
  assert.equal(r.skipped, 1);
});

test('referências: pré-visualização, importação em ficha pesquisável, duplicados e coleção', async () => {
  const bib = '@article{x1, author = {Ferreira, Luís}, title = {A prescrição das obrigações tributárias}, journal = {Revista Fiscal}, year = {2019}, abstract = {Estudo sobre a caducidade e a interrupção.}, doi = {10.55/abc}}\n@article{x2, author = {Lopes, Inês}, title = {Insolvência de pessoas singulares}, year = {2021}}';
  const p = await fetch(base + '/api/references/parse', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-file-name': 'refs.bib' }, body: bib });
  const parsed = await p.json();
  assert.equal(parsed.format, 'bibtex');
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[0].duplicate, null);
  assert.equal((await fetch(base + '/api/references/parse', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'isto não são referências' })).status, 422);

  const imp = (await send('POST', '/api/references/import', { entries: parsed.entries, tag: 'zotero', collection: 'Bibliografia' })).body;
  assert.equal(imp.imported, 2);
  const found = (await j('/api/search?' + new URLSearchParams({ q: 'caducidade interrupção' }))).body.results;
  assert.equal(found.length, 1, 'o resumo da referência é pesquisável');
  assert.equal(found[0].title, 'A prescrição das obrigações tributárias');
  assert.deepEqual(found[0].authors, ['Ferreira, Luís']);
  assert.equal(found[0].date, '2019');
  assert.equal(found[0].nature, 'Artigo');
  assert.ok(found[0].tags.includes('zotero'));
  assert.equal(found[0].ext, 'txt');
  const cols = (await j('/api/collections')).body;
  assert.equal(cols.find((c) => c.name === 'Bibliografia').n, 2);

  // segunda importação do mesmo ficheiro: tudo duplicado
  const again = (await (await fetch(base + '/api/references/parse', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: bib })).json());
  assert.ok(again.entries.every((e) => e.duplicate));
  const imp2 = (await send('POST', '/api/references/import', { entries: again.entries })).body;
  assert.deepEqual([imp2.imported, imp2.duplicates], [0, 2]);
  assert.equal((await send('POST', '/api/references/import', { entries: [] })).status, 400);
});
