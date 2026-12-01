import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f6-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
const store = await import('../src/db.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; };
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function ingestText(name, text, extra = {}) {
  const f = new FormData();
  f.append('files', new Blob([Buffer.from(text, 'utf8')]), name);
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  return (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, ...extra })).body;
}

test('verificação semanal da integridade: ligada por omissão e pode ser desligada', async () => {
  assert.equal((await j('/api/settings')).body.autoIntegrity, true);
  await send('PUT', '/api/settings', { autoIntegrity: false });
  assert.equal((await j('/api/settings')).body.autoIntegrity, false);
  assert.equal(store.getSetting('autoIntegrityOff'), '1');
  await send('PUT', '/api/settings', { autoIntegrity: true });
  assert.equal((await j('/api/settings')).body.autoIntegrity, true);
  // o resultado da última verificação vai para o painel inicial
  await ingestText('a.txt', 'Um documento qualquer para a verificação da biblioteca, com texto suficiente.', { title: 'Documento A' });
  const r = (await send('POST', '/api/integrity/check', {})).body;
  assert.equal(r.problems, 0);
  assert.equal((await j('/api/stats')).body.integrity.problems, 0);
});

test('ficha de decisão: guarda, valida, lista com filtros, exporta e apaga quando fica vazia', async () => {
  const a = await ingestText('ac1.txt', 'Acórdão sobre a cláusula penal e a sua redução equitativa pelo tribunal.', { title: 'Acórdão 1', nature: 'Jurisprudência', date: '2022-05-01' });
  const b = await ingestText('ac2.txt', 'Acórdão sobre a prescrição do direito de indemnização por danos causados.', { title: 'Acórdão 2', nature: 'Jurisprudência', date: '2023-01-10' });
  assert.equal((await j(`/api/documents/${a.id}/decision`)).body, null);
  assert.equal((await send('PUT', `/api/documents/${a.id}/decision`, { outcome: 'Talvez' })).status, 400);
  await send('PUT', `/api/documents/${a.id}/decision`, { question: 'Pode a cláusula penal ser reduzida?', outcome: 'Procedente', grounds: 'Era manifestamente excessiva (art. 812.º).', norms: 'art. 812.º CC' });
  await send('PUT', `/api/documents/${b.id}/decision`, { question: 'Quando prescreve o direito?', outcome: 'Improcedente', grounds: 'Prazo de três anos.' });
  assert.equal((await j(`/api/documents/${a.id}/decision`)).body.outcome, 'Procedente');

  const all = (await j('/api/decisions')).body;
  assert.deepEqual(all.map((x) => x.title), ['Acórdão 2', 'Acórdão 1'], 'mais recentes primeiro');
  assert.deepEqual((await j('/api/decisions?outcome=Procedente')).body.map((x) => x.id), [a.id]);
  assert.deepEqual((await j('/api/decisions?q=PRESCREVE')).body.map((x) => x.id), [b.id], 'a pesquisa ignora maiúsculas e acentos');
  assert.equal((await j('/api/decisions?q=inexistente')).body.length, 0);

  const raw = Buffer.from(await (await fetch(base + '/api/decisions.csv')).arrayBuffer());
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM para o Excel abrir em UTF-8');
  const csv = raw.toString('utf8');
  assert.ok(csv.includes('"Documento";"Data"'));
  assert.ok(csv.includes('Pode a cláusula penal ser reduzida?') && csv.includes('Improcedente'));

  await send('PUT', `/api/documents/${b.id}/decision`, { question: '', outcome: '', grounds: '', norms: '' });
  assert.equal((await j(`/api/documents/${b.id}/decision`)).body, null, 'ficha vazia é apagada');
  assert.equal((await j('/api/decisions')).body.length, 1);
  assert.equal((await j('/api/documents/99999/decision')).status, 404);
});

test('pesquisas guardadas: mostram quantos documentos são novos e deixam marcar como visto', async () => {
  await ingestText('c1.txt', 'Contrato de arrendamento comercial com renda mensal fixa e prazo de cinco anos.', { title: 'Contrato 1' });
  const id = (await send('POST', '/api/saved-searches', { name: 'Contratos', route: '/library', query: 'q=contrato' })).body.id;
  let list = (await j('/api/saved-searches')).body;
  assert.equal(list.find((x) => x.id === id).news, 0, 'recém-guardada: nada de novo');
  await new Promise((r) => setTimeout(r, 15)); // garante um instante posterior ao da pesquisa guardada
  await ingestText('c2.txt', 'Outro contrato de arrendamento, agora para habitação, com caução de dois meses.', { title: 'Contrato 2' });
  await ingestText('x.txt', 'Texto sem nada a ver com o assunto das pesquisas guardadas aqui presentes.', { title: 'Outro assunto' });
  list = (await j('/api/saved-searches')).body;
  const x = list.find((s) => s.id === id);
  assert.equal(x.news, 1, 'só o contrato novo conta');
  assert.equal((await j('/api/stats')).body.savedSearches.find((s) => s.id === id).news, 1, 'o painel também mostra');
  // a pesquisa filtrada por «adicionado depois de» devolve só o novo
  const only = (await j('/api/search?' + new URLSearchParams({ q: 'contrato', addedAfter: x.seenAt }))).body.results;
  assert.deepEqual(only.map((d) => d.title), ['Contrato 2']);
  assert.equal((await j('/api/search?' + new URLSearchParams({ q: 'contrato', addedAfter: 'lixo' }))).body.results.length, 2, 'valor inválido é ignorado');
  await send('POST', `/api/saved-searches/${id}/seen`, {});
  assert.equal((await j('/api/saved-searches')).body.find((s) => s.id === id).news, 0);
});

test('exportação: as referências importadas voltam a sair com DOI, volume e páginas (BibTeX e RIS)', async () => {
  const bib = '@article{k, author = {Ferreira, Luís}, title = {Prescrição tributária}, journal = {Revista Fiscal}, year = {2019}, volume = {12}, number = {3}, pages = {10--25}, doi = {10.55/abc}, abstract = {Estudo.}}';
  const parsed = await (await fetch(base + '/api/references/parse', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: bib })).json();
  await send('POST', '/api/references/import', { entries: parsed.entries });
  const out = await (await fetch(base + '/api/export?format=bibtex&q=prescri%C3%A7%C3%A3o')).text();
  assert.match(out, /doi = \{10\.55\/abc\}/);
  assert.match(out, /volume = \{12\}/);
  assert.match(out, /number = \{3\}/);
  assert.match(out, /pages = \{10--25\}/);
  const ris = await (await fetch(base + '/api/export?format=ris&q=prescri%C3%A7%C3%A3o')).text();
  assert.match(ris, /DO {2}- 10\.55\/abc/);
  assert.match(ris, /VL {2}- 12/);
  assert.match(ris, /SP {2}- 10/);
  assert.match(ris, /EP {2}- 25/);
  // um documento normal (não é ficha de referência) continua a exportar-se como antes
  const normal = await (await fetch(base + '/api/export?format=bibtex&q=contrato')).text();
  assert.ok(!normal.includes('doi ='));
});
