import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import PDFDocument from 'pdfkit';
import { PDFDocument as PdfLib } from 'pdf-lib';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f4-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
const { installerUrlOk, downloadInstaller } = await import('../src/update.js');
const { dueDeadlines, message } = await import('../src/remind.js');
const { toPdfRect } = await import('../src/annotpdf.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; };
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const pdfBuffer = () => new Promise((resolve) => {
  const d = new PDFDocument(), chunks = [];
  d.on('data', (c) => chunks.push(c)); d.on('end', () => resolve(Buffer.concat(chunks)));
  d.fontSize(14).text('Acórdão de teste. A renda mensal é devida pelo arrendatário.'); d.addPage().text('Segunda página.'); d.end();
});

test('atualização: só aceita instaladores HTTPS do GitHub', () => {
  assert.ok(installerUrlOk('https://github.com/putridpunk/JurisIndex/releases/download/v1.2.0/JurisIndex-Setup-1.2.0.exe'));
  assert.ok(installerUrlOk('https://objects.githubusercontent.com/x/JurisIndex-Setup-1.2.0.exe'));
  for (const u of ['http://github.com/a.exe', 'https://evil.example/JurisIndex-Setup.exe', 'https://github.com.evil.example/a.exe', 'https://github.com/a.zip', 'não é url']) assert.ok(!installerUrlOk(u), u);
});

test('atualização: confere a soma de verificação e rejeita ficheiros alterados', async () => {
  const data = Buffer.from('conteúdo do instalador');
  const sha = createHash('sha256').update(data).digest('hex');
  const mk = (buf) => async () => ({ ok: true, url: 'https://github.com/x/y.exe', body: new Response(buf).body });
  const dest = path.join(DATA, 'setup.exe');
  const url = 'https://github.com/x/y/releases/download/v1/JurisIndex-Setup-1.exe';
  assert.deepEqual(await downloadInstaller({ url, sha256: sha, dest, fetchImpl: mk(data) }), { size: data.length });
  assert.equal(fs.readFileSync(dest).toString(), 'conteúdo do instalador');
  await assert.rejects(() => downloadInstaller({ url, sha256: sha, dest, fetchImpl: mk(Buffer.from('adulterado')) }), /soma de verificação/);
  await assert.rejects(() => downloadInstaller({ url, sha256: '', dest, fetchImpl: mk(data) }), /soma de verificação/);
  await assert.rejects(() => downloadInstaller({ url: 'https://evil.example/a.exe', sha256: sha, dest, fetchImpl: mk(data) }), /confiança/);
});

test('prazos: exportação .ics válida, com alarme e texto escapado', async () => {
  await send('POST', '/api/deadlines', { title: 'Contestação, 1.ª fase; urgente', date: '2030-05-20', kind: 'prazo', remindDays: 5, note: 'linha 1\nlinha 2' });
  await send('POST', '/api/deadlines', { title: 'Já cumprido', date: '2030-06-01' }).then((r) => send('PUT', `/api/deadlines/${r.body.id}/done`, { done: true }));
  const r = await fetch(base + '/api/deadlines.ics');
  assert.match(r.headers.get('content-type'), /text\/calendar/);
  const t = await r.text();
  assert.ok(t.startsWith('BEGIN:VCALENDAR\r\n') && t.endsWith('END:VCALENDAR\r\n'));
  assert.equal((t.match(/BEGIN:VEVENT/g) || []).length, 1, 'só os prazos por cumprir');
  assert.match(t, /DTSTART;VALUE=DATE:20300520/);
  assert.match(t, /DTEND;VALUE=DATE:20300521/);
  assert.match(t, /SUMMARY:prazo: Contestação\\, 1\.ª fase\\; urgente/);
  assert.match(t, /TRIGGER:-P5D/);
  assert.match(t, /linha 1\\nlinha 2/);
  assert.ok(t.split('\r\n').every((l) => Buffer.byteLength(l) <= 80), 'linhas dobradas');
});

test('lembrete diário: lê só os prazos a chegar ou já terminados', () => {
  const dbFile = path.join(DATA, 'jurisindex.db');
  const l = dueDeadlines(dbFile, '2030-05-16'); // 4 dias antes: dentro da janela de 5
  assert.equal(l.length, 1);
  assert.equal(l[0].overdue, false);
  assert.equal(dueDeadlines(dbFile, '2030-05-10').length, 0, 'ainda fora da janela');
  assert.equal(dueDeadlines(dbFile, '2030-06-30')[0].overdue, true);
  assert.match(message(l).text, /até 20\/05\/2030/);
  assert.deepEqual(dueDeadlines(path.join(DATA, 'nao-existe.db')), []);
});

test('PDF com realces: desenha as zonas e cria comentários, sem alterar o original', async () => {
  assert.deepEqual(toPdfRect([0.1, 0.2, 0.5, 0.05], 600, 800), { x: 60, y: 800 - 0.25 * 800, width: 300, height: 40 });
  const f = new FormData();
  f.append('files', new Blob([await pdfBuffer()]), 'teste.pdf');
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  const doc = (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, title: 'PDF de teste' })).body;
  assert.equal((await j(`/api/documents/${doc.id}/annotated.pdf`)).status, 400, 'sem realces ainda');
  await send('POST', `/api/documents/${doc.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'renda mensal', rects: [[0.1, 0.1, 0.4, 0.03]], color: 'verde', note: 'Confirmar o valor' });
  const r = await fetch(base + `/api/documents/${doc.id}/annotated.pdf`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /com%20realces/);
  const out = await PdfLib.load(Buffer.from(await r.arrayBuffer()));
  assert.equal(out.getPageCount(), 3, 'as 2 páginas do original e a página da legenda das categorias');
  const annots = out.getPage(0).node.Annots();
  assert.equal(annots.size(), 1, 'um comentário');
  const sem = await PdfLib.load(Buffer.from(await (await fetch(base + `/api/documents/${doc.id}/annotated.pdf?legenda=0`)).arrayBuffer()));
  assert.equal(sem.getPageCount(), 2, 'sem legenda');
  assert.ok(Buffer.from(await (await fetch(base + `/api/documents/${doc.id}/file`)).arrayBuffer()).equals(await pdfBufferSame(doc.id)), 'o original não muda');
});
async function pdfBufferSame(id) {
  const row = (await j(`/api/documents/${id}`)).body;
  return fs.readFileSync(path.join(DATA, 'files', fs.readdirSync(path.join(DATA, 'files')).find((n) => fs.statSync(path.join(DATA, 'files', n)).size === row.size)));
}

test('vigência dos diplomas: registo manual com data, validação e remoção', async () => {
  assert.equal((await send('PUT', '/api/diploma-checks', { key: 'decreto-lei:47344:1966', status: 'ninguém sabe' })).status, 400);
  assert.equal((await send('PUT', '/api/diploma-checks', { key: "x'; DROP TABLE", status: 'em vigor' })).status, 400);
  assert.equal((await send('PUT', '/api/diploma-checks', { key: 'decreto-lei:47344:1966', status: 'alterado', note: 'Lei 59/2024' })).status, 200);
  const store = await import('../src/db.js');
  const c = store.getDiplomaCheck('decreto-lei:47344:1966');
  assert.equal(c.status, 'alterado');
  assert.equal(c.note, 'Lei 59/2024');
  assert.ok(Date.now() - Date.parse(c.checkedAt) < 60_000);
  assert.equal((await j('/api/diploma-checks?key=decreto-lei:47344:1966', { method: 'DELETE' })).status, 204);
  assert.equal(store.getDiplomaCheck('decreto-lei:47344:1966'), null);
});

test('desenhos à mão livre: validação, exportação para o PDF e remoção', async () => {
  const f = new FormData();
  f.append('files', new Blob([await pdfBuffer()]), 'desenho.pdf');
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  const doc = (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, title: 'PDF com desenho' })).body;
  const url = `/api/documents/${doc.id}/drawings`;
  assert.equal((await send('POST', url, { page: 1, points: [[0.1, 0.1]] })).status, 400, 'um ponto só não é um traço');
  assert.equal((await send('POST', url, { page: 0, points: [[0.1, 0.1], [0.2, 0.2]] })).status, 400, 'página inválida');
  assert.equal((await send('POST', url, { page: 1, points: [[0.1, 0.1], [9, 9]] })).status, 400, 'pontos fora da página são descartados');
  const ok = await send('POST', url, { page: 1, color: 'vermelho', width: 'grossa', points: [[0.1, 0.1], [0.3, 0.2], [0.5, 0.4]] });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.color, 'vermelho');
  assert.equal((await send('POST', url, { page: 2, color: 'inexistente', points: [[0.1, 0.1], [0.2, 0.2]] })).body.color, 'preto', 'cor desconhecida → preto');
  assert.equal((await j(url)).body.length, 2);
  const r = await fetch(base + `/api/documents/${doc.id}/annotated.pdf`);
  assert.equal(r.status, 200, 'só com desenhos já se pode exportar');
  const out = await PdfLib.load(Buffer.from(await r.arrayBuffer()));
  assert.equal(out.getPageCount(), 2);
  assert.equal((await j(`/api/drawings/${ok.body.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await j(url)).body.length, 1);
  assert.equal((await j('/api/documents/99999/drawings')).status, 404);
});

test('reanálise de PDF: refaz o texto lido em ordem errada, sem tocar nos lidos por OCR', async () => {
  const cols = await new Promise((resolve) => {
    const d = new PDFDocument({ margin: 40 }), chunks = [];
    d.on('data', (c) => chunks.push(c)); d.on('end', () => resolve(Buffer.concat(chunks)));
    d.fontSize(10);
    for (let i = 0; i < 14; i++) {
      d.text(`Esquerda ${i + 1} lorem ipsum dolor sit`, 40, 60 + i * 16, { width: 220, lineBreak: false });
      d.text(`Direita ${i + 1} amet consectetur elit`, 320, 60 + i * 16, { width: 220, lineBreak: false });
    }
    d.end();
  });
  const f = new FormData();
  f.append('files', new Blob([cols]), 'colunas.pdf');
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  const doc = (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, title: 'Duas colunas' })).body;
  const store = await import('../src/db.js');
  const { reextractAll, reextract } = await import('../src/jobs.js');
  store.setPages(doc.id, ['Esquerda 1 Direita 1 texto antigo misturado e fora de ordem com bastantes palavras'], { ocrStatus: '' }); // como numa versão antiga
  assert.ok(await reextractAll());
  for (let i = 0; i < 100 && reextract.running; i++) await new Promise((r) => setTimeout(r, 100));
  const page = store.getPages(doc.id)[0];
  assert.ok(page.indexOf('Esquerda 14') < page.indexOf('Direita 1 '), page.slice(0, 120));
});
