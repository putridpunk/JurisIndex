import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f9-'));
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(async () => { await new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }); });
after(async () => { server.close(); server.closeAllConnections?.(); await closePools(); try { fs.rmSync(process.env.JURIS_DATA, { recursive: true, force: true }); } catch { /* Windows */ } });

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; };
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function upload(name, buf) {
  const f = new FormData();
  f.append('files', new Blob([buf]), name);
  return (await j('/api/uploads', { method: 'POST', body: f })).body[0];
}
const odt = async (text, { creator, created } = {}) => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text');
  zip.file('content.xml', `<office:document-content><office:body><office:text><text:p>${text}</text:p></office:text></office:body></office:document-content>`);
  zip.file('meta.xml', `<office:document-meta><office:meta><dc:title>Estudo</dc:title>${creator ? `<dc:creator>${creator}</dc:creator>` : ''}${created ? `<meta:creation-date>${created}T10:00:00</meta:creation-date>` : ''}</office:meta></office:document-meta>`);
  return zip.generateAsync({ type: 'nodebuffer' });
};

test('o nome gravado no ficheiro é «guardado por», não o autor; sem data no texto não se usa a data do ficheiro', async () => {
  const u = await upload('estudo.odt', await odt('Texto curto sobre servidões, sem qualquer data nem assinatura.', { creator: 'Rita Gomes', created: '2019-06-01' }));
  assert.equal(u.suggestions.author, '');
  assert.equal(u.suggestions.savedBy, 'Rita Gomes');
  assert.equal(u.suggestions.fileCreated, '2019-06-01');
  assert.equal(u.suggestions.date, '', 'a data de criação do ficheiro não vira data do documento');
  const d = (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions })).body;
  assert.equal(d.date, '');
  assert.equal(d.savedBy, 'Rita Gomes');
  assert.equal(d.fileCreated, '2019-06-01');
  assert.equal((await j('/api/documents/' + d.id)).body.fileCreated, '2019-06-01');
  // se o texto confirmar o nome, é o autor
  const u2 = await upload('estudo2.odt', await odt('Estudo de Rita Gomes sobre servidões prediais e a sua constituição por usucapião.', { creator: 'Rita Gomes' }));
  assert.equal(u2.suggestions.author, 'Rita Gomes');
});

test('quase duplicado: avisa no carregamento e na ficha, sem confundir com cópias exatas', async () => {
  const base1 = Array.from({ length: 160 }, (_, i) => `termo${i}`).join(' ');
  const a = await upload('um.txt', Buffer.from(base1));
  assert.deepEqual(a.near, []);
  const da = (await send('POST', '/api/documents', { uploadId: a.uploadId, ...a.suggestions, title: 'Versão um' })).body;
  const b = await upload('dois.txt', Buffer.from(base1 + ' acrescento final da segunda versão do estudo jurídico'));
  assert.equal(b.near.length, 1);
  assert.equal(b.near[0].id, da.id);
  assert.ok(b.near[0].similarity >= 80 && b.near[0].similarity < 100);
  assert.equal(b.duplicate, null);
  const db = (await send('POST', '/api/documents', { uploadId: b.uploadId, ...b.suggestions, title: 'Versão dois' })).body;
  assert.deepEqual((await j(`/api/documents/${db.id}/near`)).body.map((x) => x.id), [da.id]);
  assert.deepEqual((await j(`/api/documents/${da.id}/near`)).body.map((x) => x.id), [db.id]);
  // um texto diferente não é aviso
  const c = await upload('tres.txt', Buffer.from(Array.from({ length: 160 }, (_, i) => `outra${i}`).join(' ')));
  assert.deepEqual(c.near, []);
  // uma cópia exata é «duplicado», não «quase»
  const e = await upload('copia.txt', Buffer.from(base1));
  assert.ok(e.duplicate);
  assert.deepEqual(e.near.filter((x) => x.id === da.id), []);
  assert.equal((await j('/api/documents/9999/near')).status, 404);
});

test('assinaturas: criam-se logo após guardar, as de versão antiga são refeitas e o aviso não depende de uma análise prévia', async () => {
  const store = await import('../src/db.js');
  const { scanLibrary, scan, SIG_V } = await import('../src/near.js');
  const texto = Array.from({ length: 200 }, (_, i) => `sigpalavra${i}`).join(' ');
  const a = await upload('sig1.txt', Buffer.from(texto));
  const d = (await send('POST', '/api/documents', { uploadId: a.uploadId, ...a.suggestions, title: 'Assinatura um' })).body;
  let row;
  for (let i = 0; i < 40 && !row?.sig; i++) { row = store.db.prepare('SELECT sig FROM doc_sig WHERE doc_id = ?').get(d.id); if (!row?.sig) await new Promise((r) => setTimeout(r, 25)); }
  assert.ok(row.sig.startsWith(SIG_V), 'a assinatura é guardada com a versão');
  // uma assinatura sem versão (algoritmo antigo) é refeita na análise
  store.db.prepare('UPDATE doc_sig SET sig = ? WHERE doc_id = ?').run('00'.repeat(256), d.id);
  assert.equal(await scanLibrary(), true);
  for (let i = 0; i < 100 && scan.running; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(store.db.prepare('SELECT sig FROM doc_sig WHERE doc_id = ?').get(d.id).sig.startsWith(SIG_V));
  // um texto quase igual é avisado de imediato, sem ter corrido nenhuma análise
  const b = await upload('sig2.txt', Buffer.from(texto + ' fim'));
  assert.deepEqual(b.near.map((x) => x.id), [d.id]);
});
