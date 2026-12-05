import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, StandardFonts } from 'pdf-lib';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-j-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => {
  const r = await fetch(base + url, opts);
  return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
};
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const form = (files) => { const f = new FormData(); for (const [n, b] of files) f.append('files', new Blob([b]), n); return f; };
async function ingest(name, buf, extra = {}) {
  const u = (await j('/api/uploads', { method: 'POST', body: form([[name, buf]]) })).body[0];
  const r = await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const search = async (q) => (await j('/api/search?' + new URLSearchParams({ q, pageSize: '100' }))).body;
const mergeZip = async (zip) => { const fd = new FormData(); fd.append('file', new Blob([zip]), 'copia.zip'); return j('/api/merge', { method: 'POST', body: fd }); };

async function pdfComTexto(texto) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([595, 842]).drawText(texto, { x: 60, y: 760, size: 12, font: f });
  return Buffer.from(await d.save());
}

test('juntar uma cópia: acrescenta o que falta, não repete nem substitui, e conserva notas, excertos, desenhos, favoritos e coleções', async () => {
  const a = await ingest('a.txt', Buffer.from('Texto alfa sobre servidão predial.'), { title: 'Alfa' });
  const b = await ingest('b.txt', Buffer.from('Texto beta sobre usufruto vitalício.'), { title: 'Beta', keywords: ['usufruto'] });
  const p = await ingest('p.pdf', await pdfComTexto('Texto gama sobre enfiteuse'), { title: 'Gama PDF' });
  await send('PUT', `/api/documents/${b.id}/notes`, { notes: 'Nota privada do Beta' });
  await send('PUT', `/api/documents/${b.id}/favorite`, { favorite: true });
  await send('POST', `/api/documents/${b.id}/annotations`, { kind: 'excerpt', quote: 'usufruto vitalício', note: 'comentário', color: 'verde' });
  await send('POST', `/api/documents/${p.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'enfiteuse', rects: [[0.1, 0.1, 0.3, 0.02]], color: 'azul' });
  await send('POST', `/api/documents/${p.id}/drawings`, { page: 1, color: 'vermelho', width: 'media', points: [[0.1, 0.1], [0.2, 0.2], [0.3, 0.2], [0.4, 0.1]] });
  const col = (await send('POST', '/api/collections', { name: 'Processo X', description: 'teste' })).body;
  await send('POST', `/api/collections/${col.id}/docs`, { ids: [a.id, b.id, p.id] });
  await send('POST', '/api/deadlines', { title: 'Contestação', date: '2027-02-10', kind: 'prazo', docId: b.id });

  const zip = Buffer.from(await (await fetch(base + '/api/backup')).arrayBuffer());

  // depois da cópia: apaga de vez o Beta e o PDF, e acrescenta um documento novo que a cópia não tem
  await send('DELETE', `/api/documents/${b.id}`); await send('DELETE', `/api/documents/${p.id}`);
  await send('POST', '/api/trash/purge', { ids: [b.id, p.id] });
  const novo = await ingest('d.txt', Buffer.from('Texto delta escrito depois da cópia.'), { title: 'Delta (só aqui)' });
  assert.equal((await search('usufruto')).total, 0, 'o Beta já não existe');

  const r = await mergeZip(zip);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.imported, 2, 'o Beta e o PDF voltam');
  assert.equal(r.body.alreadyHad, 1, 'o Alfa já existia e não se repete');
  assert.equal(r.body.errors.length, 0);
  assert.equal(r.body.annotations, 2);
  assert.equal(r.body.drawings, 1);

  const all = (await j('/api/search?q=&pageSize=100')).body;
  assert.equal(all.total, 4, 'Alfa, Beta, Gama e Delta (sem duplicados)');
  assert.ok(all.results.some((x) => x.id === novo.id), 'o que só existia aqui fica como estava');
  const beta = (await search('usufruto')).results[0];
  const full = (await j(`/api/documents/${beta.id}`)).body;
  assert.equal(full.notes, 'Nota privada do Beta');
  assert.equal(full.favorite, true);
  assert.ok(full.keywords.includes('usufruto'));
  assert.equal((await j(`/api/documents/${beta.id}/annotations`)).body.length, 1);
  assert.equal((await search('enfiteuse')).total, 1, 'a pesquisa dentro do texto funciona nos documentos juntados');
  const gama = (await search('enfiteuse')).results[0];
  assert.equal((await j(`/api/documents/${gama.id}/drawings`)).body.length, 1);
  const ann = (await j(`/api/documents/${gama.id}/annotations`)).body[0];
  assert.equal(ann.color, 'azul'); assert.equal(ann.page, 1); assert.equal(ann.rects.length, 1);
  const cols = (await j('/api/collections')).body;
  assert.equal(cols.length, 1, 'a coleção junta-se por nome, sem repetir');
  assert.equal(cols[0].n, 3, 'Alfa, Beta e Gama estão na coleção');
  assert.equal((await j('/api/deadlines')).body.length, 1, 'o prazo não se repete');

  // juntar outra vez não muda nada
  const r2 = await mergeZip(zip);
  assert.equal(r2.body.imported, 0);
  assert.equal(r2.body.alreadyHad, 3);
  assert.equal((await j('/api/search?q=&pageSize=100')).body.total, 4);
});

test('juntar a partir de uma pasta de cópias incrementais; recusa ficheiros e pastas que não são cópias', async () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-jc-'));
  try {
    assert.equal((await send('POST', '/api/backup/incremental', { folder: dest })).status, 200);
    const antes = (await j('/api/search?q=&pageSize=100')).body.total;
    const r = await send('POST', '/api/merge-folder', { folder: dest });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.imported, 0);
    assert.equal(r.body.alreadyHad, antes);
    assert.equal((await j('/api/search?q=&pageSize=100')).body.total, antes);
    assert.equal((await send('POST', '/api/merge-folder', { folder: os.tmpdir() + path.sep + 'nao-existe-juris' })).status, 422);
    assert.equal((await mergeZip(Buffer.from('isto não é um zip'))).status, 422);
  } finally { fs.rmSync(dest, { recursive: true, force: true }); }
});

test('cópias grandes: o limite de 100 MB dos documentos não se aplica a «Restaurar» nem a «Juntar», e o estado da junção fica livre no fim', async () => {
  const grande = Buffer.alloc(101 * 1024 * 1024, 1); // maior do que o limite de um documento
  for (const url of ['/api/merge', '/api/restore']) {
    const fd = new FormData(); fd.append('file', new Blob([grande]), 'copia.zip');
    const r = await j(url, { method: 'POST', body: fd });
    assert.equal(r.status, 422, url);
    assert.doesNotMatch(String(r.body?.error), /excede o limite/, url + ': foi lido, e recusado por não ser uma cópia');
  }
  const st = (await j('/api/merge/status')).body;
  assert.equal(st.running, false);
  assert.equal(st.phase, '');
});
