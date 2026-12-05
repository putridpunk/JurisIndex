import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-nl-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const store = await import('../src/db.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const J = { 'content-type': 'application/json' };
const j = async (url, opts) => { const r = await fetch(base + url, opts); const t = await r.text(); let body = null; try { body = JSON.parse(t); } catch { body = t; } return { status: r.status, body }; };
const send = (m, url, b) => j(url, { method: m, headers: J, body: b === undefined ? undefined : JSON.stringify(b) });
async function ingest(text, name, extra = {}) {
  const f = new FormData(); f.append('files', new Blob([Buffer.from(text)]), name);
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  const r = await send('POST', '/api/documents', { uploadId: u.uploadId, title: name, ...extra });
  return r;
}
const mk = async (text, name, extra) => { const r = await ingest(text, name, extra); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.id; };
const count = (sql, ...a) => store.db.prepare(sql).get(...a).n;

test('excertos e notas: validação ao criar e ao editar, páginas e cores', async () => {
  const id = await mk('texto de teste para excertos', 'ex.txt');
  assert.equal((await send('POST', `/api/documents/${id}/annotations`, { kind: 'excerpt', quote: '   ' })).status, 400);
  assert.equal((await send('POST', `/api/documents/${id}/annotations`, { kind: 'note', note: '' })).status, 400);
  assert.equal((await send('POST', '/api/documents/99999/annotations', { kind: 'note', note: 'x' })).status, 404);
  const a = (await send('POST', `/api/documents/${id}/annotations`, { kind: 'excerpt', quote: 'Cláusula penal', page: -4, color: 'roxo', rects: [[0.1, 0.2, 0.3, 0.04], [9, 9, 9, 9], 'x'] })).body.id;
  const got = (await j(`/api/documents/${id}/annotations`)).body.find((x) => x.id === a);
  assert.equal(got.page, 0, 'página negativa vira 0');
  assert.equal(got.color, '', 'cor desconhecida ignorada');
  assert.equal(got.rects.length, 1, 'zonas inválidas ignoradas');
  // editar o texto não apaga a cor; esvaziar o excerto não deve ser permitido
  await send('PUT', `/api/annotations/${a}`, { quote: 'Cláusula penal', note: 'n', page: 2, color: 'verde' });
  await send('PUT', `/api/annotations/${a}`, { quote: 'Cláusula penal editada', note: 'n', page: 2 });
  assert.equal((await j(`/api/documents/${id}/annotations`)).body.find((x) => x.id === a).color, 'verde');
  const blank = await send('PUT', `/api/annotations/${a}`, { quote: '   ', note: '', page: 2 });
  assert.equal(blank.status, 400, 'um excerto não pode ficar vazio');
  assert.equal((await j(`/api/documents/${id}/annotations`)).body.find((x) => x.id === a).quote, 'Cláusula penal editada');
  assert.equal((await send('PUT', '/api/annotations/99999', { quote: 'x' })).status, 404);
  // pesquisa nos excertos: sem acentos e filtro de cor
  assert.equal((await j('/api/excerpts?q=clausula')).body.length, 1);
  assert.equal((await j('/api/excerpts?q=clausula&color=verde')).body.length, 1);
  assert.equal((await j('/api/excerpts?q=clausula&color=azul')).body.length, 0);
  // documento na lixeira: os excertos desaparecem da lista geral
  await send('DELETE', '/api/documents/' + id);
  assert.equal((await j('/api/excerpts?q=clausula')).body.length, 0);
});

test('ficha de decisão: validação, esvaziar apaga, e comparação', async () => {
  const a = await mk('acórdão um', 'a1.txt', { nature: 'Acórdão' }), b = await mk('acórdão dois', 'a2.txt', { nature: 'Acórdão' });
  assert.equal((await send('PUT', `/api/documents/${a}/decision`, { outcome: 'Inventada' })).status, 400);
  assert.equal((await send('PUT', '/api/documents/99999/decision', { outcome: 'Procedente' })).status, 404);
  await send('PUT', `/api/documents/${a}/decision`, { question: 'Q1', outcome: 'Procedente', grounds: 'g', norms: 'art. 483.º CC; art. 562.º CC' });
  await send('PUT', `/api/documents/${b}/decision`, { question: 'Q2', outcome: 'Improcedente', norms: 'art. 483.º CC' });
  assert.equal((await j('/api/decisions?outcome=Procedente')).body.length, 1);
  assert.equal((await j('/api/decisions?q=' + encodeURIComponent('Q2'))).body.length, 1);
  const cmp = await j(`/api/decisions/compare?a=${a}&b=${b}`);
  assert.equal(cmp.status, 200);
  assert.equal((await j(`/api/decisions/compare?a=${a}&b=99999`)).status, 404);
  assert.equal((await j('/api/decisions/compare?a=x&b=y')).status < 500, true);
  const csv = await j('/api/decisions.csv');
  assert.equal(csv.status, 200);
  await send('PUT', `/api/documents/${a}/decision`, { question: '', outcome: '', grounds: '', norms: '' });
  assert.equal((await j(`/api/documents/${a}/decision`)).body, null, 'ficha vazia é apagada');
});

test('cláusulas: validação, referências e modelo com campos', async () => {
  assert.equal((await send('POST', '/api/clauses', { title: '', body: 'x' })).status, 400);
  assert.equal((await send('POST', '/api/clauses', { title: 't', body: '' })).status, 400);
  const bad = await send('POST', '/api/clauses', { title: 'com origem inexistente', body: 'texto', sourceDocId: 99999 });
  assert.ok(bad.status < 500, 'origem inexistente → ' + bad.status);
  const c = (await send('POST', '/api/clauses', { title: 'Procuração', body: 'Eu, [[nome]], NIF [[NIF]], constituo [[nome]] mandatário. Feito em [[hoje]].' })).body.id;
  const r = await send('POST', `/api/clauses/${c}/render`, { values: { Nome: 'Ana Sousa', nif: '123' } });
  assert.equal(r.status, 200);
  assert.ok(String(r.body.text).includes('Ana Sousa') && String(r.body.text).includes('123'), JSON.stringify(r.body));
  assert.ok(!String(r.body.text).includes('[['), 'campos preenchidos');
  const hoje = new Date().toLocaleDateString('sv-SE').split('-').map(Number);
  assert.ok(String(r.body.text).includes(' de ' + hoje[0]) && String(r.body.text).includes('Feito em ' + hoje[2]), 'hoje = data local: ' + r.body.text);
  assert.equal((await send('POST', '/api/clauses/99999/render', {})).status, 404);
  assert.equal((await send('PUT', '/api/clauses/99999', { title: 't', body: 'b' })).status, 404);
  assert.equal((await j('/api/clauses?q=procuracao')).body.length >= 1, true, 'pesquisa sem acentos');
});

test('lixeira: restaurar, eliminar de vez e não deixar restos', async () => {
  const id = await mk('texto para eliminar com palavraunica', 'lixo.txt');
  const col = (await send('POST', '/api/collections', { name: 'Lixo' })).body.id;
  await send('POST', `/api/collections/${col}/docs`, { ids: [id] });
  await send('POST', `/api/documents/${id}/annotations`, { kind: 'note', note: 'nota' });
  await send('POST', `/api/documents/${id}/drawings`, { page: 1, points: [[0.1, 0.1], [0.2, 0.2]] });
  await send('PUT', `/api/documents/${id}/decision`, { question: 'q' });
  const dl = (await send('POST', '/api/deadlines', { title: 'ligado', date: '2032-01-01', docId: id })).body.id;
  await send('DELETE', '/api/documents/' + id);
  assert.equal((await j('/api/search?q=palavraunica')).body.total, 0, 'na lixeira não aparece na pesquisa');
  assert.ok((await j('/api/trash')).body.documents.some((d) => d.id === id), 'está na lixeira');
  // um ficheiro igual pode voltar a entrar enquanto o original está na lixeira
  const again = await ingest('texto para eliminar com palavraunica', 'lixo-outra-vez.txt');
  assert.ok(again.status < 500, 'reimportar enquanto está na lixeira → ' + again.status);
  // eliminar sem estar na lixeira não faz nada
  assert.equal((await send('POST', '/api/trash/purge', { ids: [again.body.id] })).body.updated, 0);
  assert.equal((await send('POST', '/api/trash/restore', { ids: [id] })).body.updated, 1);
  assert.equal((await send('POST', '/api/trash/restore', { ids: [id] })).body.updated, 0, 'restaurar duas vezes não conta');
  await send('DELETE', '/api/documents/' + id);
  const purged = await send('POST', '/api/trash/purge', { ids: [id] });
  assert.equal(purged.status, 200);
  assert.equal(count('SELECT count(*) n FROM documents WHERE id = ?', id), 0);
  for (const t of ['annotations', 'drawings', 'decisions', 'collection_docs', 'terms', 'refs', 'articles', 'doc_tf']) {
    assert.equal(count(`SELECT count(*) n FROM ${t} WHERE ${t === 'collection_docs' ? 'doc_id' : 'doc_id'} = ?`, id), 0, 'restos em ' + t);
  }
  assert.equal(count('SELECT count(*) n FROM search_pages_content WHERE id BETWEEN ? AND ?', id * 100000, id * 100000 + 99999), 0, 'páginas de texto apagadas');
  assert.equal(count('SELECT count(*) n FROM search_meta WHERE rowid = ?', id), 0);
  const d = (await j('/api/deadlines')).body.find((x) => x.id === dl);
  assert.equal(d.docId, null, 'o prazo fica, sem o documento');
  assert.equal((await j('/api/collections')).body.find((c) => c.id === col).n, 0);
  // o documento reimportado, de ficheiro igual, continua a abrir
  if (again.status === 201) assert.equal((await fetch(`${base}/api/documents/${again.body.id}/file`)).status, 200);
});

test('notas e favorito de um documento', async () => {
  const id = await mk('para notas', 'n.txt');
  assert.equal((await send('PUT', `/api/documents/${id}/notes`, { notes: 'nota longa ' + 'x'.repeat(50000) })).status, 200);
  assert.equal((await send('PUT', '/api/documents/99999/notes', { notes: 'x' })).status, 404);
  assert.equal((await send('PUT', `/api/documents/${id}/favorite`, { favorite: true })).body.favorite, true);
  assert.equal((await j('/api/search?favorite=1&pageSize=50')).body.results.some((d) => d.id === id), true);
  assert.equal((await send('PUT', '/api/documents/99999/favorite', { favorite: true })).status, 404);
});
