import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { createCanvas } from '@napi-rs/canvas';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-g-'));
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
const s = async (qs) => (await j('/api/search?' + new URLSearchParams(qs))).body;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const form = (files) => { const f = new FormData(); for (const [n, b] of files) f.append('files', new Blob([b]), n); return f; };

async function ingest(name, buf, override = {}, extra = {}) {
  const u = (await j('/api/uploads', { method: 'POST', body: form([[name, buf]]) })).body[0];
  assert.ok(!u.error, name + ': ' + u.error);
  const r = await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, ...override, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { doc: r.body, upload: u };
}
const txt = (t) => Buffer.from(t, 'utf8');
const filler = (n) => 'palavra de enchimento sem interesse. '.repeat(n);

test('gralhas: "quis dizer" recupera a grafia com acentos; ranking favorece palavras juntas', async () => {
  const near = await ingest('perto.txt', txt('A culpa do lesado reduz a indemnização devida.\n' + filler(40)), { title: 'Texto perto' });
  const far = await ingest('longe.txt', txt('A culpa é apreciada pelo tribunal.\n\n' + filler(200) + '\n\nO lesado nada pode exigir.'), { title: 'Texto longe' });
  const r = await s({ q: 'culpa lesado' });
  assert.equal(r.results[0].id, near.doc.id, 'palavras adjacentes devem vir primeiro');
  assert.ok(r.results.some((x) => x.id === far.doc.id));

  const typo = await s({ q: 'indemnisação devdia' });
  assert.equal(typo.total, 0);
  assert.equal(typo.didYouMean?.changes.length, 2);
  assert.match(typo.didYouMean.query, /indemniza[çc][ãa]o devida/);
  assert.ok((await s({ q: typo.didYouMean.query })).total >= 1);
  assert.equal((await s({ q: 'zzzzqqqq' })).didYouMean, null);
});

test('paginação por cursor percorre tudo, sem repetições, nos dois sentidos', async () => {
  for (let i = 0; i < 7; i++) await ingest(`c${i}.txt`, txt(`Documento número ${i} sobre pagina de cursor ${'x'.repeat(i)}`), { title: `Cursor ${String.fromCharCode(65 + i)}` });
  const all = (await s({ sort: 'title', order: 'asc', pageSize: '100' })).results.map((x) => x.id);
  const seen = [];
  let page = await s({ sort: 'title', order: 'asc', pageSize: '3' });
  seen.push(...page.results.map((x) => x.id));
  while (page.nextCursor) {
    page = await s({ sort: 'title', order: 'asc', pageSize: '3', cursor: page.nextCursor, cdir: 'next' });
    seen.push(...page.results.map((x) => x.id));
  }
  assert.deepEqual(seen, all);
  // voltar atrás a partir da última página
  const back = await s({ sort: 'title', order: 'asc', pageSize: '3', cursor: page.prevCursor, cdir: 'prev' });
  assert.deepEqual(back.results.map((x) => x.id), all.slice(all.length - 3 - back.results.length, all.length - 3).slice(-back.results.length));
  const desc = await s({ sort: 'title', order: 'desc', pageSize: '3' });
  assert.deepEqual(desc.results.map((x) => x.id), [...all].reverse().slice(0, 3));
});

test('artigos citados, documentos semelhantes, excertos, notas de página e histórico', async () => {
  const base1 = 'responsabilidade civil extracontratual dano nexo causalidade culpa lesado indemnização presunção ';
  const a = await ingest('art-a.txt', txt('Nos termos do artigo 483.º do Código Civil e dos arts. 487.º e 563.º do CC. ' + base1.repeat(12)), { title: 'Parecer A' });
  const b = await ingest('art-b.txt', txt('O artigo 483.º do Código Civil exige ilicitude. ' + base1.repeat(10) + ' reparação natural prejuízo '.repeat(5)), { title: 'Parecer B' });
  const c = await ingest('art-c.txt', txt('Cláusulas contratuais gerais, consumidor, rescisão, arrendamento comercial, renda, despejo. '.repeat(15)), { title: 'Outro assunto' });

  const arts = (await j(`/api/documents/${a.doc.id}/articles`)).body;
  assert.deepEqual(arts.map((x) => x.art), ['483', '487', '563']);
  const top = (await j('/api/articles?q=civil')).body.find((x) => x.art === '483');
  assert.equal(top.docs, 2);
  assert.deepEqual((await s({ artigo: `${top.codeKey}~483` })).results.map((x) => x.id).sort(), [a.doc.id, b.doc.id].sort());

  const sim = (await j(`/api/documents/${a.doc.id}/similar`)).body;
  assert.equal(sim[0].id, b.doc.id);
  assert.ok(!sim.some((x) => x.id === c.doc.id) || sim.findIndex((x) => x.id === c.doc.id) > 0);
  assert.ok(sim[0].sharedTerms.length >= 3);

  // excertos e notas de página
  const ex = await send('POST', `/api/documents/${a.doc.id}/annotations`, { kind: 'excerpt', page: 2, quote: 'A culpa do lesado reduz a indemnização.', note: 'usar na petição' });
  assert.equal(ex.status, 201);
  assert.equal((await send('POST', `/api/documents/${a.doc.id}/annotations`, { kind: 'excerpt', quote: '  ' })).status, 400);
  await send('POST', `/api/documents/${a.doc.id}/annotations`, { kind: 'note', page: 1, note: 'ver jurisprudência' });
  assert.equal((await j('/api/excerpts?q=INDEMNIZACAO')).body.length, 1);
  assert.equal((await j(`/api/documents/${a.doc.id}/annotations`)).body.length, 2);
  await send('PUT', `/api/annotations/${ex.body.id}`, { page: 3, quote: 'editado', note: '' });
  assert.equal((await j(`/api/documents/${a.doc.id}/annotations`)).body.find((x) => x.id === ex.body.id).quote, 'editado');
  await j(`/api/annotations/${ex.body.id}`, { method: 'DELETE' });
  assert.equal((await j('/api/excerpts')).body.length, 0);

  // histórico de alterações
  const d = (await j(`/api/documents/${a.doc.id}`)).body;
  await send('PUT', `/api/documents/${a.doc.id}`, { ...d, title: 'Parecer A (revisto)', category: 'Civil' });
  await send('POST', '/api/bulk', { ids: [a.doc.id], action: 'addTag', value: 'rever' });
  const h = (await j(`/api/documents/${a.doc.id}/history`)).body;
  assert.ok(h.some((x) => x.field === 'Título' && x.old === 'Parecer A' && x.new === 'Parecer A (revisto)'));
  assert.ok(h.some((x) => x.field === 'Categoria' && x.new === 'Civil'));
  assert.ok(h.some((x) => x.field === 'Etiquetas' && x.new === '+ rever'));
  assert.ok(h.some((x) => x.field === 'Documento'));
});

test('novos formatos: RTF, ODT, EML, HTML e imagem com OCR (página inclinada)', async () => {
  const rtf = txt(String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0 Arial;}}\pard Contrato de arrendamento rural\par Cl\'e1usula primeira: a renda \u233? anual.\par}`);
  const r1 = await ingest('contrato.rtf', rtf, {});
  assert.match((await s({ content: 'clausula primeira renda' })).results[0].title, /Contrato de arrendamento rural/);
  assert.equal(r1.doc.ext, 'rtf');

  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text');
  zip.file('content.xml', '<office:document-content><office:body><office:text><text:h>Memorando sobre servidões prediais</text:h><text:p>A servidão de passagem constitui-se por usucapião.</text:p></office:text></office:body></office:document-content>');
  zip.file('meta.xml', '<office:document-meta><office:meta><dc:title>Memorando sobre servidões</dc:title><dc:creator>Rita Gomes</dc:creator></office:meta></office:document-meta>');
  const odt = await zip.generateAsync({ type: 'nodebuffer' });
  const r2 = await ingest('memorando.odt', odt, {});
  assert.equal(r2.upload.suggestions.author, ''); // «Rita Gomes» é quem guardou o ficheiro (não está no texto)
  assert.equal(r2.upload.suggestions.savedBy, 'Rita Gomes');
  assert.equal(r2.doc.savedBy, 'Rita Gomes'); // fica guardado, para os detalhes adicionais
  assert.ok((await s({ content: 'servidao passagem usucapiao' })).results.some((x) => x.id === r2.doc.id));

  const eml = txt('From: =?UTF-8?Q?Jo=C3=A3o_Silva?= <joao@example.com>\r\nTo: ana@example.com\r\nSubject: =?UTF-8?B?Q29uc3VsdGEgc29icmUgcHJlc2NyacOnw6Nv?=\r\nDate: Tue, 05 May 2020 10:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nBoa tarde, a prescri=C3=A7=C3=A3o do cr=C3=A9dito ocorre ao fim de cinco anos.\r\n');
  const r3 = await ingest('consulta.eml', eml, {});
  assert.equal(r3.upload.suggestions.title, 'Consulta sobre prescrição');
  assert.equal(r3.upload.suggestions.author, 'João Silva');
  assert.equal(r3.upload.suggestions.date, '2020-05-05');
  assert.ok((await s({ content: 'credito cinco anos' })).results.some((x) => x.id === r3.doc.id));

  const html = txt('<html><head><title>Notícia sobre insolvência</title><meta name="author" content="Equipa Jurídica"><script>alert(1)</script></head><body><nav>menu</nav><p>O processo de insolvência suspende as execuções.</p></body></html>');
  const r4 = await ingest('noticia.html', html, {});
  assert.equal(r4.upload.suggestions.title, 'Notícia sobre insolvência');
  assert.ok((await s({ content: 'execucoes suspende' })).results.some((x) => x.id === r4.doc.id));
  assert.equal((await s({ content: 'alert' })).total, 0, 'scripts não entram no texto');
  const prev = await fetch(`${base}/api/documents/${r4.doc.id}/preview`);
  assert.match(prev.headers.get('content-security-policy'), /sandbox/);

  // imagem inclinada 3° → OCR (com correção da inclinação) em segundo plano
  const c = createCanvas(1400, 700);
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 1400, 700);
  g.fillStyle = '#000'; g.font = '48px sans-serif';
  g.translate(700, 350); g.rotate((3 * Math.PI) / 180); g.translate(-700, -350);
  ['O credor pode requerer a insolvência', 'quando o devedor suspender pagamentos', 'durante um período superior a trinta dias.'].forEach((l, i) => g.fillText(l, 100, 200 + i * 90));
  const up = (await j('/api/uploads', { method: 'POST', body: form([['digitalizacao.png', c.toBuffer('image/png')]]) })).body[0];
  assert.equal(up.needsOcr, true);
  const saved = await send('POST', '/api/documents', { uploadId: up.uploadId, ...up.suggestions, title: 'Imagem inclinada', ocr: true });
  let doc;
  for (let i = 0; i < 120; i++) { doc = (await j(`/api/documents/${saved.body.id}`)).body; if (['done', 'failed'].includes(doc.ocrStatus)) break; await wait(500); }
  assert.equal(doc.ocrStatus, 'done', doc.ocrProgress);
  assert.ok((await s({ content: 'credor insolvencia devedor pagamentos' })).results.some((x) => x.id === saved.body.id), 'texto lido da imagem inclinada');
  assert.equal(doc.paged, false);
  assert.equal((await fetch(`${base}/api/documents/${saved.body.id}/file`)).headers.get('content-type'), 'image/png');
});

test('captura web recusa endereços internos; pacotes de partilha e bibliografia', async () => {
  for (const url of ['http://127.0.0.1:3000/api/stats', 'http://localhost/', 'http://169.254.169.254/latest/meta-data', 'ftp://exemplo.pt/x', 'não é um endereço', 'http://[::1]/']) {
    const r = await send('POST', '/api/uploads/url', { url });
    assert.equal(r.status, 422, url);
  }
  const { isPrivateIp } = await import('../src/capture.js');
  assert.ok(['10.1.2.3', '192.168.0.9', '172.20.0.1', '127.0.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '100.64.0.1'].every(isPrivateIp));
  assert.ok(!['8.8.8.8', '193.136.0.1', '2606:4700::1111'].some(isPrivateIp));

  // pacote: exportar uma coleção, eliminar de vez, importar de novo
  const a = await ingest('pac-a.txt', txt('Texto do documento A sobre contratos de empreitada. ' + filler(20)), { title: 'Pacote A', keywords: ['empreitada'] });
  const b = await ingest('pac-b.txt', txt('Texto do documento B sobre obra pública. ' + filler(20)), { title: 'Pacote B' });
  await send('PUT', `/api/documents/${a.doc.id}/notes`, { notes: 'nota para o colega' });
  await send('POST', `/api/documents/${a.doc.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'excerto partilhado' });
  const col = (await send('POST', '/api/collections', { name: 'Caso Empreitada' })).body;
  await send('POST', `/api/collections/${col.id}/docs`, { ids: [a.doc.id, b.doc.id] });
  const zipRes = await fetch(`${base}/api/share/export?collection=${col.id}&name=Caso%20Empreitada`);
  assert.equal(zipRes.status, 200);
  assert.match(zipRes.headers.get('content-disposition'), /\.jurisindex/);
  const pkg = Buffer.from(await zipRes.arrayBuffer());
  await send('POST', '/api/bulk', { ids: [a.doc.id, b.doc.id], action: 'delete' });
  await send('POST', '/api/trash/purge', { ids: [a.doc.id, b.doc.id] });
  await j(`/api/collections/${col.id}`, { method: 'DELETE' });
  const fd = new FormData(); fd.append('file', new Blob([pkg]), 'caso.jurisindex'); fd.append('collection', 'Recebido do colega');
  const imp = (await j('/api/share/import', { method: 'POST', body: fd })).body;
  assert.equal(imp.imported, 2);
  assert.equal(imp.collection.name, 'Recebido do colega');
  const got = (await s({ collection: String(imp.collection.id) })).results;
  assert.deepEqual(got.map((x) => x.title).sort(), ['Pacote A', 'Pacote B']);
  const ga = (await j(`/api/documents/${got.find((x) => x.title === 'Pacote A').id}`)).body;
  assert.equal(ga.notes, 'nota para o colega');
  assert.deepEqual(ga.keywords, ['empreitada']);
  assert.equal((await j(`/api/documents/${ga.id}/annotations`)).body[0].quote, 'excerto partilhado');
  // importar o mesmo pacote outra vez não duplica
  const fd2 = new FormData(); fd2.append('file', new Blob([pkg]), 'caso.jurisindex');
  assert.equal((await j('/api/share/import', { method: 'POST', body: fd2 })).body.skipped, 2);
  const fd3 = new FormData(); fd3.append('file', new Blob([Buffer.from('isto não é um pacote')]), 'x.jurisindex');
  assert.equal((await j('/api/share/import', { method: 'POST', body: fd3 })).status, 422);

  // bibliografia
  const bib = (await j(`/api/bibliography?collection=${imp.collection.id}&style=apa&heading=Fontes`)).body;
  assert.ok(bib.entries, JSON.stringify(bib));
  assert.equal(bib.entries.length, 2);
  assert.ok(bib.entries.every((e) => e.includes('Pacote')));
  const docx = Buffer.from(await (await fetch(`${base}/api/bibliography?collection=${imp.collection.id}&format=docx`)).arrayBuffer());
  assert.equal(docx.subarray(0, 2).toString(), 'PK');
});

test('cópia incremental: só copia o novo, verifica, e restaura da pasta', async () => {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'inc-'));
  assert.equal((await send('POST', '/api/backup/incremental', { folder: 'relativo' })).status, 422);
  assert.equal((await send('POST', '/api/backup/incremental', { folder: DATA })).status, 422, 'não aceita a pasta de dados');
  const total = (await j('/api/stats')).body.total;
  const first = (await send('POST', '/api/backup/incremental', { folder: dest })).body;
  assert.equal(first.ok, true);
  assert.equal(first.copied, total);
  assert.equal((await send('POST', '/api/backup/incremental', { folder: dest })).body.copied, 0);
  const novo = await ingest('inc-novo.txt', txt('Documento novo depois da primeira cópia sobre hipoteca. ' + filler(10)), { title: 'Novo incremental' });
  const third = (await send('POST', '/api/backup/incremental', { folder: dest })).body;
  assert.equal(third.copied, 1);
  assert.ok(fs.readdirSync(path.join(dest, 'db')).length >= 1);

  await send('POST', '/api/bulk', { ids: [novo.doc.id], action: 'delete' });
  await send('POST', '/api/trash/purge', { ids: [novo.doc.id] });
  assert.equal((await s({ content: 'hipoteca primeira copia' })).total, 0);
  const rs = await send('POST', '/api/restore-folder', { folder: dest });
  assert.equal(rs.status, 200, JSON.stringify(rs.body));
  assert.equal(rs.body.missingFiles, 0);
  assert.equal((await s({ content: 'hipoteca primeira copia' })).total, 1);
  const cfg = await send('PUT', '/api/autobackup', { enabled: true, folder: dest, everyHours: 12 });
  assert.equal(cfg.body.config.everyHours, 12);
  assert.equal((await send('PUT', '/api/autobackup', { enabled: true, folder: 'curto' })).status, 400);
  fs.rmSync(dest, { recursive: true, force: true });
});

test('manutenção, diagnóstico, definições e consulta DOI (desativada por omissão)', async () => {
  const m = (await send('POST', '/api/maintenance/db', {})).body;
  assert.ok(m.ms >= 0);
  assert.ok((await send('POST', '/api/maintenance/db', { vacuum: true })).body.afterBytes > 0);
  assert.ok((await s({ q: 'contratos empreitada' })).total >= 1, 'a pesquisa continua a funcionar após a manutenção');
  const d = (await j('/api/diagnostics')).body;
  assert.ok(d.documents > 0 && d.node && Array.isArray(d.logs) && d.db.bytes > 0);
  assert.equal((await send('POST', '/api/lookup/doi', { doi: '10.1000/xyz123' })).status, 403);
  assert.equal((await send('PUT', '/api/settings', { ocrLangs: [] })).status, 400);
  assert.equal((await send('PUT', '/api/settings', { ocrLangs: ['por', 'eng'], onlineLookup: false })).status, 200);
  assert.deepEqual((await j('/api/settings')).body.ocrLangs, ['por', 'eng']);
  // tutorial: aparece na primeira utilização e deixa de aparecer depois de visto ou saltado
  assert.equal((await j('/api/settings')).body.tutorialDone, false);
  await send('PUT', '/api/settings', { tutorialDone: true });
  assert.equal((await j('/api/settings')).body.tutorialDone, true);
  assert.equal((await j('/api/ping')).body.ok, true);
  assert.equal((await send('POST', '/api/shutdown', {})).status, 200); // em testes não termina o processo
});
