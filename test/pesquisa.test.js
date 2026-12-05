import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-p-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: await r.json().catch(() => null) }; };
async function ingest(name, text, title) {
  const f = new FormData(); f.append('files', new Blob([Buffer.from(text)]), name);
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  return (await j('/api/documents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uploadId: u.uploadId, ...u.suggestions, title }) })).body;
}

test('pesquisa avançada «dentro do texto»: uma palavra repetida em várias páginas não repete o documento', async () => {
  // um texto longo é guardado em várias «páginas»; a palavra aparece em quase todas
  const paragrafos = Array.from({ length: 60 }, (_, i) => `Parágrafo ${i} sobre hipoteca e penhora de bens. ` + 'palavra de enchimento. '.repeat(120)).join('\n\n');
  const a = await ingest('longo.txt', paragrafos, 'Texto longo');
  const b = await ingest('curto.txt', 'Um texto curto sobre hipoteca.', 'Texto curto');
  const r = await j('/api/search?content=hipoteca&pageSize=50');
  assert.equal(r.status, 200);
  const ids = r.body.results.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, 'sem documentos repetidos');
  assert.deepEqual([...ids].sort(), [a.id, b.id].sort());
  assert.equal(r.body.total, 2, 'o total conta documentos e não páginas');
  const q = await j('/api/search?q=hipoteca&pageSize=50');
  assert.equal(q.body.total, r.body.total, 'a pesquisa simples e a avançada concordam');
});

test('filtro por artigo: um valor mal formado é ignorado em vez de dar erro 500', async () => {
  for (const v of ['483', 'CC 483', 'cc~', '~483', '']) {
    const r = await j('/api/search?artigo=' + encodeURIComponent(v) + '&pageSize=5');
    assert.equal(r.status, 200, `artigo=${v}`);
  }
  assert.equal((await j('/api/search?artigo=cc~9999&pageSize=5')).body.total, 0, 'um artigo bem formado mas inexistente não encontra nada');
});
