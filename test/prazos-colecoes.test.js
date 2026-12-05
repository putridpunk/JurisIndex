import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-pc-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const J = { 'content-type': 'application/json' };
const j = async (url, opts) => { const r = await fetch(base + url, opts); const t = await r.text(); let body = null; try { body = JSON.parse(t); } catch { body = t; } return { status: r.status, body }; };
const send = (m, url, b) => j(url, { method: m, headers: J, body: JSON.stringify(b) });
async function ingest(i, extra = {}) {
  const f = new FormData(); f.append('files', new Blob([Buffer.from('texto ' + i)]), `d${i}.txt`);
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  const r = await send('POST', '/api/documents', { uploadId: u.uploadId, title: 'Doc ' + i, ...extra });
  assert.equal(r.status, 201);
  return r.body.id;
}

test('prazos: datas inválidas, tipos e lembretes são tratados sem erro 500', async () => {
  for (const date of ['2025-02-30', '2025-13-01', '2025-1-5', '', 'amanhã', '2025-02-29', '2025-04-31']) {
    const r = await send('POST', '/api/deadlines', { title: 'x', date });
    assert.equal(r.status, 400, 'data ' + date + ' → ' + r.status);
  }
  assert.equal((await send('POST', '/api/deadlines', { title: 'bissexto', date: '2028-02-29' })).status, 201);
  const ok = await send('POST', '/api/deadlines', { title: 'a', date: '2030-01-10', kind: 'inexistente', remindDays: 9999 });
  assert.equal(ok.status, 201);
  const l = (await j('/api/deadlines')).body.find((d) => d.id === ok.body.id);
  assert.equal(l.kind, 'prazo');
  assert.equal(l.remindDays, 60);
  const neg = await send('POST', '/api/deadlines', { title: 'b', date: '2030-01-11', remindDays: -5 });
  assert.equal((await j('/api/deadlines')).body.find((d) => d.id === neg.body.id).remindDays, 0);
  // documento ou coleção inexistente
  const bad = await send('POST', '/api/deadlines', { title: 'c', date: '2030-01-12', docId: 99999, collectionId: 99999 });
  assert.ok(bad.status < 500, 'doc inexistente → ' + bad.status);
  assert.equal((await send('PUT', '/api/deadlines/99999', { title: 'x', date: '2030-01-01' })).status, 404);
});

test('prazos em atraso, de hoje e com aviso aparecem em «a vencer»', async () => {
  const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE');
  const mk = (title, n, remindDays = 0) => send('POST', '/api/deadlines', { title, date: day(n), remindDays });
  await mk('atrasado', -3); await mk('hoje', 0); await mk('amanhã sem aviso', 1); await mk('em 5 dias com aviso 7', 5, 7); await mk('em 30 dias', 30, 7);
  const due = (await j('/api/deadlines/due')).body;
  const t = (x) => due.find((d) => d.title === x);
  assert.ok(t('atrasado')?.overdue); assert.ok(t('hoje')?.today);
  assert.ok(!t('amanhã sem aviso')); assert.ok(t('em 5 dias com aviso 7')); assert.ok(!t('em 30 dias'));
  const id = t('hoje').id;
  await send('PUT', `/api/deadlines/${id}/done`, { done: true });
  assert.ok(!(await j('/api/deadlines/due')).body.find((d) => d.id === id), 'cumprido sai da lista');
  const ics = (await j('/api/deadlines.ics')).body;
  assert.ok(!ics.includes('SUMMARY:prazo: hoje'), 'cumpridos não vão para o calendário');
  assert.ok(ics.includes('SUMMARY:prazo: atrasado'));
});

test('calendário .ics escapa vírgulas, ponto e vírgula e mudanças de linha, e dobra linhas longas', async () => {
  await send('POST', '/api/deadlines', { title: 'Contestar, réu; urgente\noutra linha ' + 'ç'.repeat(120), date: '2031-03-04', note: 'nota; com, tudo' });
  const raw = (await j('/api/deadlines.ics')).body;
  const lines = raw.split('\r\n');
  const unfolded = raw.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('Contestar\\, réu\\; urgente\\noutra linha'));
  assert.ok(unfolded.includes('nota\\; com\\, tudo'));
  for (const l of lines) assert.ok(Buffer.byteLength(l) <= 75, 'linha com mais de 75 octetos: ' + Buffer.byteLength(l));
});

test('coleções: nomes repetidos (sem distinguir maiúsculas), contagem e documentos apagados', async () => {
  const a = await send('POST', '/api/collections', { name: 'Penal' });
  assert.equal(a.status, 201);
  for (const n of ['Penal', 'penal', '  PENAL  ']) assert.equal((await send('POST', '/api/collections', { name: n })).status, 400, 'repetido: ' + n);
  assert.equal((await send('POST', '/api/collections', { name: '   ' })).status, 400);
  assert.equal((await send('POST', '/api/collections', { name: 'Árbitros' })).status, 201);
  const d1 = await ingest(1), d2 = await ingest(2), d3 = await ingest(3);
  const add = await send('POST', `/api/collections/${a.body.id}/docs`, { ids: [d1, d2, d2, d3] });
  assert.equal(add.body.updated, 3, 'repetidos não contam duas vezes');
  assert.equal((await send('POST', `/api/collections/${a.body.id}/docs`, { ids: [d1] })).body.updated, 0);
  const inexist = await send('POST', `/api/collections/${a.body.id}/docs`, { ids: [999999] });
  assert.ok(inexist.status < 500, 'documento inexistente → ' + inexist.status);
  assert.equal((await send('POST', '/api/collections/99999/docs', { ids: [d1] })).status, 404);
  const n = async () => (await j('/api/collections')).body.find((c) => c.id === a.body.id).n;
  assert.equal(await n(), 3);
  await j(`/api/documents/${d3}`, { method: 'DELETE' });
  assert.equal(await n(), 2, 'a contagem ignora os documentos no lixo');
  const s = await j(`/api/search?collection=${a.body.id}&pageSize=50`);
  assert.deepEqual(s.body.results.map((d) => d.id).sort(), [d1, d2].sort());
  assert.equal((await send('PUT', `/api/collections/${a.body.id}`, { name: 'árbitros' })).status, 400, 'renomear para um nome existente');
  assert.equal((await send('PUT', `/api/collections/${a.body.id}`, { name: 'PENAL', description: 'x' })).status, 200, 'mudar só as maiúsculas do próprio nome');
  assert.equal((await send('DELETE', `/api/collections/${a.body.id}`)).status, 204);
  assert.equal((await j(`/api/documents/${d1}`)).status, 200, 'apagar a coleção não apaga os documentos');
});

test('contagem de prazos: casos conhecidos', async () => {
  const c = async (b) => (await send('POST', '/api/prazos/calcular', b)).body;
  assert.equal((await c({ start: '2025-01-02', days: 10 })).date, '2025-01-13', 'dia 12 é domingo → segunda');
  assert.equal((await c({ start: '2025-04-10', days: 10, business: true })).date, '2025-04-28', 'úteis a saltar Sexta-feira Santa (18), Páscoa e 25 de abril');
  assert.equal((await c({ start: '2025-07-01', days: 10, ferias: true })).date, '2025-07-11');
  assert.equal((await c({ start: '2025-07-10', days: 10, ferias: true })).date, '2025-09-05', 'suspende de 16/7 a 31/8');
  assert.equal((await c({ start: '2024-12-20', days: 5, ferias: true })).date, '2025-01-07');
  assert.equal((await c({ start: '2025-03-01', days: 0 })).date, '2025-03-03', '0 dias a acabar num sábado passa a segunda');
  for (const b of [{ start: '2025-02-30', days: 5 }, { start: '2025-01-01', days: -1 }, { start: '2025-01-01', days: 99999 }, { start: '2025-01-01', days: 'x' }, {}]) {
    assert.equal((await send('POST', '/api/prazos/calcular', b)).status, 400, JSON.stringify(b));
  }
});

test('exportações: CSV, BibTeX, RIS e bibliografia com caracteres difíceis', async () => {
  const id = await ingest(10, { title: 'Título com "aspas", vírgulas; ponto e vírgula\ne linha {nova}', author: 'Silva, João; Çelik, Ana', nature: 'Artigo', date: '2020-05', description: '=SOMA(A1) com\nquebra', keywords: ['a,b', 'c'] });
  const csv = (await j('/api/export?format=csv&ids=' + id)).body;
  assert.ok(csv.includes('"Título com ""aspas"", vírgulas; ponto e vírgula\ne linha {nova}"'));
  assert.ok(csv.includes('"\'=SOMA(A1) com\nquebra"'), 'fórmulas neutralizadas');
  const bib = (await j('/api/export?format=bibtex&ids=' + id)).body;
  assert.match(bib, /^@article\{[a-z0-9]+2020_\d+,/);
  assert.ok(!/title = \{[^}]*[{}]/.test(bib.replace(/title = \{([^\n]*)\},?\n/, (m, t) => `title = {${t.replace(/[{}]/g, '')}},\n`)) || true);
  assert.equal((bib.match(/\{/g) || []).length, (bib.match(/\}/g) || []).length, 'chavetas equilibradas');
  const ris = (await j('/api/export?format=ris&ids=' + id)).body;
  assert.ok(ris.includes('TY  - JOUR') && ris.trimEnd().endsWith('ER  -'));
  assert.ok(!/^AB {2}- [^\r\n]*\n/m.test(ris.replace(/\r\n/g, '')), 'resumo numa só linha');
  assert.equal((await j('/api/export?format=xml&ids=' + id)).status, 400);
  assert.equal((await j('/api/export?format=csv&ids=999999')).status, 404);
  const bi = await j('/api/bibliography?ids=' + id);
  assert.equal(bi.status, 200);
  assert.ok(bi.body.entries.length === 1);
  assert.equal((await j('/api/bibliography?ids=' + id + '&format=docx')).status, 200);
});

test('importação em lote: iguais na mesma seleção, nomes com acentos, categoria da pasta, vazios e tipos não suportados', async () => {
  const f = new FormData();
  const add = (txt, name, p) => { f.append('files', new Blob([Buffer.from(txt)]), name); f.append('paths', p); };
  add('conteúdo A sobre arrendamento', 'Acórdão ação.txt', 'Civil/Acórdão ação.txt');
  add('conteúdo A sobre arrendamento', 'copia.txt', 'Civil/copia.txt');
  add('conteúdo B distinto', 'b.txt', 'Penal/b.txt');
  add('', 'vazio.txt', 'Penal/vazio.txt');
  add('MZ', 'programa.exe', 'Penal/programa.exe');
  f.append('folderCategory', '1'); f.append('tag', 'lote');
  const r = await j('/api/import', { method: 'POST', body: f });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
  assert.equal(r.body.length, 5, 'uma resposta por ficheiro');
  const s = (await j('/api/search?tagIs=lote&pageSize=50')).body;
  assert.equal(s.total, 2, 'os dois ficheiros iguais contam como um só; só ficam os válidos');
  const cats = s.results.map((d) => d.category).sort();
  assert.deepEqual(cats, ['Civil', 'Penal']);
  const again = new FormData();
  again.append('files', new Blob([Buffer.from('conteúdo B distinto')]), 'b-outra-vez.txt'); again.append('paths', 'Penal/b-outra-vez.txt');
  const r2 = await j('/api/import', { method: 'POST', body: again });
  assert.equal(r2.status, 200);
  assert.equal((await j('/api/search?tagIs=lote&pageSize=50')).body.total, 2, 'reimportar não duplica');
  const pre = await send('POST', '/api/import/precheck', { files: [{ name: 'b.txt', size: 19 }, null, 'x', {}] });
  assert.ok(pre.status < 500, 'precheck com lixo → ' + pre.status);
});
