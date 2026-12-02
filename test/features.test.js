import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import PDFDocument from 'pdfkit';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f-'));
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => { server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(process.env.JURIS_DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => {
  const r = await fetch(base + url, opts);
  return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
};
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const s = async (qs) => (await j('/api/search?' + new URLSearchParams(qs))).body;
const sample = (n) => fs.readFileSync(path.join('samples', n));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function form(files) {
  const f = new FormData();
  for (const [name, buf] of files) f.append('files', new Blob([buf]), name);
  return f;
}
async function ingest(name, buf = sample(name), override = {}, extra = {}) {
  const u = (await j('/api/uploads', { method: 'POST', body: form([[name, buf]]) })).body[0];
  assert.ok(!u.error, u.error);
  const r = await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, ...override, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { doc: r.body, upload: u };
}
const multiPagePdf = (pages) =>
  new Promise((resolve) => {
    const doc = new PDFDocument();
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    pages.forEach((t, i) => { if (i) doc.addPage(); doc.fontSize(12).text(t); });
    doc.end();
  });

test('pesquisa indica a página, aceita plurais e encontra notas', async () => {
  const buf = await multiPagePdf(['Introdução geral ao tema dos contratos.', 'Segunda página sem nada de especial.', 'A cláusula de reserva de propriedade protege o vendedor.']);
  const { doc } = await ingest('tratado.pdf', buf, { title: 'Tratado de Contratos', author: 'Joana Reis', nature: 'Livro' });
  assert.equal(doc.pageCount, 3);
  assert.equal(doc.paged, true);

  const r = (await s({ q: 'reserva de propriedade' })).results.find((x) => x.id === doc.id);
  assert.equal(r.snippetPage, 3);
  assert.match(r.snippet, /<mark>/);

  const m = (await j(`/api/documents/${doc.id}/matches?q=propriedade`)).body;
  assert.deepEqual(m.map((x) => x.page), [3]);

  // plurais ↔ singulares (título "Contratos" encontra-se com "contrato" e vice-versa)
  assert.ok((await s({ title: 'contrato' })).results.some((x) => x.id === doc.id));
  assert.ok((await s({ content: 'clausulas' })).results.some((x) => x.id === doc.id));
  assert.ok((await s({ q: 'vendedores' })).results.some((x) => x.id === doc.id));

  // notas privadas ficam pesquisáveis
  assert.equal((await send('PUT', `/api/documents/${doc.id}/notes`, { notes: 'Ver jurisprudência sobre usucapião mobiliária' })).status, 200);
  assert.ok((await s({ q: 'usucapiao' })).results.some((x) => x.id === doc.id));
  assert.equal((await j(`/api/documents/${doc.id}`)).body.notes, 'Ver jurisprudência sobre usucapião mobiliária');
  // editar a ficha não perde o texto integral
  const d = (await j(`/api/documents/${doc.id}`)).body;
  await send('PUT', `/api/documents/${doc.id}`, { ...d, title: 'Tratado de Contratos, 2.ª ed.' });
  assert.ok((await s({ content: 'reserva de propriedade' })).results.some((x) => x.id === doc.id));
});

test('reconhece diplomas e liga o acórdão ao Código Civil e vice-versa', async () => {
  const law = await ingest('decreto-lei-exemplo.txt');
  const ac = await ingest('acordao-stj.pdf');
  assert.ok(law.doc.identifiers.some((i) => i.label.includes('47344/1966')), JSON.stringify(law.doc.identifiers));
  assert.ok(ac.doc.identifiers.some((i) => i.label.includes('1234/19.2T8LSB.L1.S1')), JSON.stringify(ac.doc.identifiers));
  const out = (await j(`/api/documents/${ac.doc.id}/links`)).body;
  assert.ok(out.cites.some((x) => x.id === law.doc.id));
  const inc = (await j(`/api/documents/${law.doc.id}/links`)).body;
  assert.ok(inc.citedBy.some((x) => x.id === ac.doc.id));
  // identificadores também são pesquisáveis
  assert.ok((await s({ q: '1234/19.2T8LSB.L1.S1' })).results.some((x) => x.id === ac.doc.id));
});

test('OCR em segundo plano torna PDF digitalizado pesquisável', async () => {
  const up = (await j('/api/uploads', { method: 'POST', body: form([['scan.pdf', sample('digitalizado.pdf')]]) })).body[0];
  assert.equal(up.needsOcr, true);
  const r = await send('POST', '/api/documents', { uploadId: up.uploadId, ...up.suggestions, title: 'Acórdão digitalizado', ocr: true });
  assert.equal(r.status, 201);
  assert.equal((await s({ content: 'prescrição tributárias' })).total, 0); // ainda sem texto
  let doc;
  for (let i = 0; i < 120; i++) {
    doc = (await j(`/api/documents/${r.body.id}`)).body;
    if (doc.ocrStatus === 'done' || doc.ocrStatus === 'failed') break;
    await wait(500);
  }
  assert.equal(doc.ocrStatus, 'done', doc.ocrProgress);
  const hit = (await s({ content: 'prescricao tributarias' })).results.find((x) => x.id === r.body.id);
  assert.ok(hit, 'o texto lido por OCR deve ser pesquisável');
  assert.equal(hit.snippetPage, 1);
});

test('coleções, pesquisas guardadas e sugestões de termos', async () => {
  const a = await ingest('parecer-rgpd-trabalho.docx', sample('parecer-rgpd-trabalho.docx'), { keywords: ['rgpd'], author: 'Ricardo Matos' });
  const c = (await send('POST', '/api/collections', { name: 'Caso Silva', description: 'Dossiê' })).body;
  assert.equal((await send('POST', '/api/collections', { name: 'caso silva' })).status, 400); // nomes únicos sem distinguir caixa
  assert.equal((await send('POST', `/api/collections/${c.id}/docs`, { ids: [a.doc.id] })).body.updated, 1);
  assert.deepEqual((await s({ collection: String(c.id) })).results.map((x) => x.id), [a.doc.id]);
  assert.equal((await j(`/api/documents/${a.doc.id}`)).body.collections[0].name, 'Caso Silva');
  const bulk = await send('POST', '/api/bulk', { ids: [a.doc.id], action: 'addToCollection', newName: 'Novo dossiê' });
  assert.equal(bulk.body.updated, 1);
  assert.equal((await j('/api/collections')).body.length, 2);
  await send('DELETE', `/api/collections/${c.id}/docs`, { ids: [a.doc.id] });
  assert.equal((await s({ collection: String(c.id) })).total, 0);

  const sv = await send('POST', '/api/saved-searches', { name: 'RGPD no trabalho', route: '/search', query: 'q=rgpd&natureIs=Parecer' });
  assert.equal(sv.status, 201);
  assert.equal((await j('/api/saved-searches')).body[0].query, 'q=rgpd&natureIs=Parecer');
  await j(`/api/saved-searches/${sv.body.id}`, { method: 'DELETE' });
  assert.equal((await j('/api/saved-searches')).body.length, 0);

  const au = (await j('/api/terms?kind=author&q=ricardo')).body;
  assert.equal(au[0].value, 'Ricardo Matos');
  assert.ok((await j('/api/terms?kind=nature&q=pare')).body.length >= 1);
});

test('deteta duplicados e pré-verifica ficheiros já importados', async () => {
  const txt = 'Texto muito longo sobre insolvência de empresas. '.repeat(20);
  const a = await ingest('um.txt', Buffer.from(txt + '\nVersão A'), { title: 'Insolvência das empresas' });
  const b = await ingest('dois.txt', Buffer.from(txt + '\nVersão B'), { title: 'Insolvência das Empresas!' }); // mesmo título, ficheiro diferente
  const groups = (await j('/api/duplicates')).body;
  const g = groups.find((x) => x.docs.some((d) => d.id === a.doc.id));
  assert.ok(g && g.docs.some((d) => d.id === b.doc.id), 'mesmo título deve agrupar');
  const pre = (await send('POST', '/api/import/precheck', { files: [{ name: 'um.txt', size: Buffer.byteLength(txt + '\nVersão A') }, { name: 'novo.txt', size: 5 }] })).body;
  assert.deepEqual(pre, [true, false]);
});

test('cópia de segurança e restauro devolvem a biblioteca tal como estava', async () => {
  const keep = await ingest('keep.txt', Buffer.from('Documento a preservar sobre arrendamento rural e renda.\n'), { title: 'Para preservar' });
  const zipRes = await fetch(base + '/api/backup');
  assert.equal(zipRes.status, 200);
  const zip = Buffer.from(await zipRes.arrayBuffer());
  assert.equal(zip.subarray(0, 2).toString(), 'PK');

  // depois da cópia: elimina de vez o original e cria outro documento
  await j(`/api/documents/${keep.doc.id}`, { method: 'DELETE' });
  await send('POST', '/api/trash/purge', { ids: [keep.doc.id] });
  await ingest('outro.txt', Buffer.from('Outro documento posterior à cópia sobre direito marítimo.\n'), { title: 'Posterior' });
  assert.equal((await s({ content: 'arrendamento rural' })).total, 0);

  const fd = new FormData();
  fd.append('file', new Blob([zip]), 'copia.zip');
  const rs = await j('/api/restore', { method: 'POST', body: fd });
  assert.equal(rs.status, 200, JSON.stringify(rs.body));
  assert.ok(fs.existsSync(rs.body.previousLibrary));
  assert.equal(rs.body.missingFiles, 0);
  assert.equal((await s({ content: 'arrendamento rural' })).results[0].id, keep.doc.id);
  assert.equal((await s({ content: 'direito maritimo' })).total, 0); // o documento posterior à cópia desapareceu
  assert.equal((await j(`/api/documents/${keep.doc.id}`)).body.title, 'Para preservar');
  assert.equal((await fetch(`${base}/api/documents/${keep.doc.id}/file`)).status, 200);

  const bad = new FormData();
  bad.append('file', new Blob([Buffer.from('não é um zip')]), 'x.zip');
  assert.equal((await j('/api/restore', { method: 'POST', body: bad })).status, 422);
});

test('pasta vigiada importa ficheiros novos uma única vez, sem alterar os originais', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  fs.mkdirSync(path.join(dir, 'Fiscal'));
  const f1 = path.join(dir, 'Fiscal', 'iva.txt');
  fs.writeFileSync(f1, 'Imposto sobre o valor acrescentado e a respetiva liquidação em operações intracomunitárias.\n');
  fs.writeFileSync(path.join(dir, 'nota.jpg'), 'ignorar');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(f1, old, old);

  assert.equal((await send('PUT', '/api/watch', { enabled: true, folder: 'relativo/x' })).status, 400);
  assert.equal((await send('PUT', '/api/watch', { enabled: true, folder: path.join(dir, 'nao-existe') })).status, 400);
  assert.equal((await send('PUT', '/api/watch', { enabled: true, folder: dir, folderCategory: true, tag: 'Por rever', ocr: false })).status, 200);

  assert.equal((await send('POST', '/api/watch/scan', {})).body.imported, 1);
  assert.equal((await send('POST', '/api/watch/scan', {})).body.imported, 0);
  const d = (await s({ content: 'intracomunitarias' })).results[0];
  assert.equal(d.category, 'Fiscal');
  assert.deepEqual(d.tags, ['Por rever']);
  assert.ok(fs.existsSync(f1), 'o original fica no lugar');

  const f2 = path.join(dir, 'novo.txt');
  fs.writeFileSync(f2, 'Segundo documento sobre tributação autónoma de encargos.\n');
  fs.utimesSync(f2, old, old);
  assert.equal((await send('POST', '/api/watch/scan', {})).body.imported, 1);
});
