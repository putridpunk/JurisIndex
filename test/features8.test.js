import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f8-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
const { chunksOf } = await import('../src/semantic.js');
let server, base, fake, fakeUrl;

/** Ollama de mentira: o vetor de cada texto conta as palavras (sem acentos) em 64 posições. Basta para testar o percurso todo. */
const words = (t) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z]{3,}/g) || [];
const vec = (t) => { const v = new Array(64).fill(0); for (const w of words(t)) { let h = 7; for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 64; v[h]++; } return v; };
before(async () => {
  fake = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      const body = JSON.parse(b || '{}');
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/embed') res.end(JSON.stringify({ embeddings: body.input.map(vec) }));
      else { res.statusCode = 404; res.end('{}'); }
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
});
after(async () => {
  server.close(); server.closeAllConnections?.(); fake.close(); await closePools();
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

const RENDA = 'O senhorio pode resolver o contrato de arrendamento se o inquilino não pagar a renda da habitação durante mais de dois meses. A mora no pagamento da renda permite ao senhorio pedir o despejo do arrendado.';
const ACIDENTE = 'O condutor responde pelos danos causados no acidente de viação. A seguradora paga a indemnização pelos danos no veículo e pelos danos corporais dos passageiros transportados.';

test('pesquisa por significado: desligada por omissão e sem índice não devolve nada', async () => {
  assert.equal((await j('/api/semantic/search?q=renda')).status, 403);
  assert.equal((await j('/api/semantic/status')).body.enabled, false);
});

test('pesquisa por significado: cria o índice e ordena pelo sentido', async () => {
  const a = await ingestText('renda.txt', RENDA, { title: 'Despejo por falta de pagamento' });
  const b = await ingestText('acidente.txt', ACIDENTE, { title: 'Acidente de viação' });
  assert.equal((await send('PUT', '/api/settings', { aiEnabled: true, aiUrl: fakeUrl, aiEmbedModel: 'fake-embed' })).status, 200);
  assert.equal((await send('POST', '/api/semantic/index', {})).body.started, true);
  let st;
  for (let i = 0; i < 100; i++) { st = (await j('/api/semantic/status')).body; if (!st.job.running && st.indexed === 2) break; await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(st.indexed, 2); assert.ok(st.chunks >= 2); assert.equal(st.job.error, '');
  const r = (await j('/api/semantic/search?q=' + encodeURIComponent('inquilino não paga a renda ao senhorio'))).body.results;
  assert.equal(r[0].id, a.id);
  assert.ok(r[0].score > r[1].score);
  const r2 = (await j('/api/semantic/search?q=' + encodeURIComponent('seguradora indemnização do veículo'))).body.results;
  assert.equal(r2[0].id, b.id);
  assert.equal((await j('/api/semantic/search?q=')).status, 400);
  // um documento enviado para a lixeira deixa de aparecer
  await send('POST', '/api/bulk', { ids: [a.id], action: 'delete' });
  const r3 = (await j('/api/semantic/search?q=' + encodeURIComponent('renda do senhorio'))).body.results;
  assert.ok(!r3.some((x) => x.id === a.id));
});

test('pesquisa por significado: só aceita o Ollama deste computador', async () => {
  const r = await send('PUT', '/api/settings', { aiUrl: 'http://exemplo.pt:11434' });
  assert.equal(r.status, 400);
});

test('passagens: cortadas por página e com a página certa', () => {
  const pages = ['A'.repeat(50) + ' ' + 'palavra '.repeat(300), '', 'Segunda página com texto suficiente para contar como passagem.'];
  const c = chunksOf(pages, true);
  assert.ok(c.length >= 3);
  assert.ok(c.every((x) => x.text.length <= 910));
  assert.equal(c.at(-1).page, 3);
  assert.equal(chunksOf(['texto curto'], true).length, 0);
});

test('categorias dos realces: filtrar, mudar e manter ao editar o texto', async () => {
  const d = await ingestText('cat.txt', RENDA, { title: 'Documento com categorias' });
  const add = (color, quote) => send('POST', `/api/documents/${d.id}/annotations`, { kind: 'excerpt', page: 1, quote, color });
  const facto = (await add('', 'O inquilino não pagou a renda')).body;
  const dir = (await add('verde', 'Aplica-se o artigo 1083.º do Código Civil')).body;
  await add('azul', 'Acórdão citado pelo autor');
  const all = (await j('/api/excerpts')).body.filter((x) => x.docId === d.id);
  assert.equal(all.length, 3);
  assert.equal((await j('/api/excerpts?color=verde')).body.filter((x) => x.docId === d.id).length, 1);
  // sem cor guardada conta como «facto» (amarelo)
  assert.equal((await j('/api/excerpts?color=amarelo')).body.filter((x) => x.docId === d.id).length, 1);
  // mudar a categoria
  assert.equal((await send('PUT', `/api/annotations/${facto.id}`, { page: 1, quote: 'O inquilino não pagou a renda', note: '', color: 'rosa' })).status, 200);
  assert.equal((await j('/api/excerpts?color=rosa')).body.length, 1);
  // editar só o texto não apaga a categoria
  await send('PUT', `/api/annotations/${dir.id}`, { page: 2, quote: 'Aplica-se o artigo 1083.º', note: 'nota' });
  const ann = (await j(`/api/documents/${d.id}/annotations`)).body.find((x) => x.id === dir.id);
  assert.equal(ann.color, 'verde'); assert.equal(ann.page, 2);
  // cor inválida é ignorada
  await send('PUT', `/api/annotations/${dir.id}`, { page: 2, quote: 'x', note: '', color: 'laranja' });
  assert.equal((await j(`/api/documents/${d.id}/annotations`)).body.find((x) => x.id === dir.id).color, 'verde');
});

test('preparar audiência: reúne prazos, passagens por categoria e decisões da coleção', async () => {
  const d = await ingestText('aud.txt', ACIDENTE, { title: 'Processo de acidente' });
  const col = (await send('POST', '/api/collections', { name: 'Processo 123/24' })).body.id;
  await send('POST', `/api/collections/${col}/docs`, { ids: [d.id] });
  await send('POST', `/api/documents/${d.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'A seguradora paga a indemnização', color: 'verde' });
  await send('POST', `/api/documents/${d.id}/annotations`, { kind: 'note', page: 1, note: 'nota privada' });
  await send('PUT', `/api/documents/${d.id}/decision`, { question: 'Quem paga?', outcome: 'Procedente' });
  const p = (await j(`/api/collections/${col}/prep`)).body;
  assert.equal(p.collection.name, 'Processo 123/24');
  assert.equal(p.docs.length, 1);
  assert.equal(p.excerpts.length, 1);
  assert.equal(p.excerpts[0].color, 'verde');
  assert.equal(p.decisions.length, 1);
  assert.equal(p.decisions[0].outcome, 'Procedente');
  assert.equal(p.notes.length, 0, 'as notas privadas só vêm se forem pedidas');
  assert.equal((await j(`/api/collections/${col}/prep?notes=1`)).body.notes.length, 1);
  assert.equal((await j('/api/collections/99999/prep')).status, 404);
});
