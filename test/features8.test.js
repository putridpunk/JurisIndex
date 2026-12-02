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
let server, base, fake, fakeUrl, lastChat = null;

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
      else if (req.url === '/api/chat') { lastChat = body; res.end(JSON.stringify({ message: { content: 'O senhorio pode resolver o contrato [1].' } })); }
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

test('pesquisa por significado: também em excertos e cláusulas, e atualiza ao mudar o texto', async () => {
  const d = await ingestText('misto.txt', RENDA, { title: 'Documento de origem dos excertos' });
  await send('POST', `/api/documents/${d.id}/annotations`, { kind: 'excerpt', page: 0, quote: 'O inquilino não pagou a renda da habitação durante três meses', color: 'verde' });
  await send('POST', `/api/documents/${d.id}/annotations`, { kind: 'excerpt', page: 0, quote: 'A seguradora paga a indemnização pelos danos do veículo', color: 'azul' });
  await send('POST', '/api/clauses', { title: 'Cláusula de resolução por falta de pagamento da renda', body: 'O senhorio pode resolver o contrato se o inquilino não pagar a renda.' });
  await send('POST', '/api/clauses', { title: 'Cláusula de seguro automóvel', body: 'A seguradora indemniza os danos causados ao veículo no acidente.' });
  let st = (await j('/api/semantic/status')).body;
  assert.ok(st.pendingItems >= 4, 'os 2 excertos e as 2 cláusulas novas (e os dos testes anteriores)');
  assert.equal((await send('POST', '/api/semantic/index', {})).body.started, true);
  for (let i = 0; i < 100; i++) { st = (await j('/api/semantic/status')).body; if (!st.job.running && st.pendingItems === 0) break; await new Promise((r) => setTimeout(r, 50)); }
  assert.equal(st.pendingItems, 0); assert.equal(st.job.error, '');
  const ex = (await j('/api/semantic/search?scope=excerpts&q=' + encodeURIComponent('inquilino renda habitação'))).body;
  assert.equal(ex.scope, 'excerpts'); assert.match(ex.results[0].quote, /inquilino/); assert.equal(ex.results[0].color, 'verde');
  const cl = (await j('/api/semantic/search?scope=clauses&q=' + encodeURIComponent('seguradora veículo danos'))).body.results;
  assert.match(cl[0].title, /seguro/);
  // mudar o texto de uma cláusula volta a pô-la na fila
  const id = cl[0].id;
  await send('PUT', `/api/clauses/${id}`, { title: 'Cláusula de seguro automóvel', body: 'Texto novo sobre danos e seguradoras no veículo segurado.' });
  assert.equal((await j('/api/semantic/status')).body.pendingItems, 1);
});

test('perguntar a uma coleção: o assistente só vê as passagens da coleção e devolve as fontes numeradas', async () => {
  const a = await ingestText('col-a.txt', RENDA, { title: 'Contrato de arrendamento' });
  const b = await ingestText('col-b.txt', ACIDENTE + ' Texto fora da coleção sobre veículos e seguros.', { title: 'Documento de fora' });
  const col = (await send('POST', '/api/collections', { name: 'Arrendamento' })).body.id;
  await send('POST', `/api/collections/${col}/docs`, { ids: [a.id] });
  await send('POST', '/api/semantic/index', {});
  for (let i = 0; i < 100; i++) { const s = (await j('/api/semantic/status')).body; if (!s.job.running && s.pendingItems === 0 && s.indexed >= 2) break; await new Promise((r) => setTimeout(r, 50)); }
  await send('PUT', '/api/settings', { aiModel: 'fake-chat' });
  const r = await send('POST', `/api/collections/${col}/ask`, { question: 'Quando pode o senhorio resolver o contrato?' });
  assert.equal(r.status, 200);
  assert.match(r.body.answer, /\[1\]/);
  assert.equal(r.body.sources[0].docId, a.id);
  assert.ok(r.body.sources.every((s) => s.docId === a.id), 'nenhuma fonte de fora da coleção');
  const prompt = lastChat.messages.at(-1).content;
  assert.match(prompt, /\[1\] «Contrato de arrendamento»/);
  assert.ok(!prompt.includes('Documento de fora'));
  assert.equal((await send('POST', `/api/collections/${col}/ask`, { question: '' })).status, 400);
  assert.equal((await send('POST', '/api/collections/99999/ask', { question: 'x' })).status, 404);
  void b;
});

test('preparar audiência: PDF e Word com as categorias escolhidas; feriados para o calendário', async () => {
  const d = await ingestText('exp.txt', ACIDENTE, { title: 'Peça para exportar' });
  const col = (await send('POST', '/api/collections', { name: 'Exportação' })).body.id;
  await send('POST', `/api/collections/${col}/docs`, { ids: [d.id] });
  await send('POST', `/api/documents/${d.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'Passagem de direito', color: 'verde' });
  await send('POST', `/api/documents/${d.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'Passagem de facto', color: '' });
  await send('POST', '/api/deadlines', { title: 'Prazo antigo', date: '2020-01-10', kind: 'prazo', collectionId: col });
  const only = (await j(`/api/collections/${col}/prep?cat=verde`)).body;
  assert.equal(only.excerpts.length, 1); assert.equal(only.excerpts[0].quote, 'Passagem de direito');
  assert.equal(only.open[0].title, 'Prazo antigo');
  const pdf = await fetch(base + `/api/collections/${col}/prep/export?format=pdf&cat=verde,amarelo`);
  assert.equal(pdf.status, 200);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString(), '%PDF');
  const docx = await fetch(base + `/api/collections/${col}/prep/export?format=docx`);
  assert.equal(docx.status, 200);
  assert.equal(Buffer.from(await docx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
  assert.equal((await j('/api/collections/99999/prep/export')).status, 404);
  const h = (await j('/api/holidays?year=2026')).body;
  assert.equal(h['2026-12-25'], 'Natal'); assert.equal(h['2026-04-03'], 'Sexta-feira Santa');
  assert.equal((await j('/api/holidays?year=abc')).status, 400);
});

test('perguntar: se as fontes não chegam, a resposta não cita fontes que não usou', async () => {
  const { askSources } = await import('../src/ai.js');
  const fakeFetch = async () => ({ ok: true, json: async () => ({ message: { content: 'As fontes fornecidas não contêm informações sobre isso, por isso não é possível responder. [1][2][3]' } }) });
  const r = await askSources({ url: 'http://127.0.0.1:11434', model: 'x', question: 'Qual é a capital?', sources: [{ docId: 1, title: 'A', page: 0, text: 'texto' }], fetchImpl: fakeFetch });
  assert.equal(r.grounded, false);
  assert.deepEqual(r.sources, []);
  assert.doesNotMatch(r.answer, /\[\d+\]/);
  assert.match(r.answer, /não contêm informações/);
});
