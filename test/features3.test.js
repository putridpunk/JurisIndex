import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { createCanvas } from '@napi-rs/canvas';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-h-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
const { scanner } = await import('../src/scan.js');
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
const form = (files) => { const f = new FormData(); for (const [n, b] of files) f.append('files', new Blob([b]), n); return f; };
const txt = (t) => Buffer.from(t, 'utf8');
const sample = (n) => fs.readFileSync(path.join('samples', n));
async function ingest(name, buf, override = {}) {
  const u = (await j('/api/uploads', { method: 'POST', body: form([[name, buf]]) })).body[0];
  assert.ok(!u.error, name + ': ' + u.error);
  const r = await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, ...override });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}
const filesCount = () => fs.readdirSync(path.join(DATA, 'files')).length;

test('antes de atualizar uma biblioteca antiga guarda-se uma cópia; depois migra e pesquisa', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-old-'));
  const old = new DatabaseSync(path.join(dir, 'jurisindex.db'));
  old.exec(`CREATE TABLE documents (id INTEGER PRIMARY KEY, title TEXT NOT NULL, title_sort TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', nature TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '', doc_date TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', file_name TEXT NOT NULL, stored_name TEXT NOT NULL,
    ext TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, text_len INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE terms (doc_id INTEGER NOT NULL, kind TEXT NOT NULL, term TEXT NOT NULL, norm TEXT NOT NULL, PRIMARY KEY (doc_id, kind, norm));
    CREATE VIRTUAL TABLE fts USING fts5(title, author, keywords, description, nature, tags, content, tokenize = 'unicode61 remove_diacritics 2');
    INSERT INTO documents (id,title,title_sort,file_name,stored_name,ext,mime,size,sha256,created_at,updated_at) VALUES (1,'Antigo','antigo','a.txt','x.txt','txt','text/plain',5,'h','2020-01-01','2020-01-01');
    INSERT INTO fts (rowid,title,author,keywords,description,nature,tags,content) VALUES (1,'Antigo','','','','','','texto antigo sobre servidão predial');`);
  old.close();
  const r = spawnSync(process.execPath, ['--input-type=module', '-e',
    "const s = await import('./src/db.js'); const r = s.search({ content: 'servidao' }); console.log(JSON.stringify({ v: s.db.prepare('PRAGMA user_version').get().user_version, n: r.total })); process.exit(0);"],
  { env: { ...process.env, JURIS_DATA: dir }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.deepEqual(out, { v: 5, n: 1 });
  const backups = fs.readdirSync(path.join(dir, '_antes-da-atualizacao'));
  assert.equal(backups.length, 1);
  const b = new DatabaseSync(path.join(dir, '_antes-da-atualizacao', backups[0]), { readOnly: true });
  assert.equal(b.prepare('SELECT count(*) n FROM documents').get().n, 1);
  assert.ok(b.prepare("SELECT 1 FROM sqlite_master WHERE name = 'fts'").get(), 'a cópia mantém o esquema antigo, intacto');
  b.close();
  // abrir outra vez (já na versão atual) não cria mais cópias
  spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./src/db.js'); process.exit(0);"], { env: { ...process.env, JURIS_DATA: dir } });
  assert.equal(fs.readdirSync(path.join(dir, '_antes-da-atualizacao')).length, 1);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ficheiro ainda aberto no Windows */ }
});

test('mesmo ficheiro, uma só cópia no disco; só se apaga quando já ninguém o usa', async () => {
  const buf = txt('Conteúdo idêntico para testar o armazenamento sem duplicados. '.repeat(10));
  const before = filesCount();
  const a = await ingest('um.txt', buf, { title: 'Original' });
  const b = await ingest('dois.txt', buf, { title: 'Repetido de propósito' });
  assert.equal(filesCount(), before + 1, 'a segunda gravação reutilizou o ficheiro');
  await send('POST', '/api/bulk', { ids: [a.id], action: 'delete' });
  await send('POST', '/api/trash/purge', { ids: [a.id] });
  assert.equal(filesCount(), before + 1, 'o ficheiro continua, porque o outro documento ainda o usa');
  assert.equal((await fetch(`${base}/api/documents/${b.id}/file`)).status, 200);
  await send('POST', '/api/bulk', { ids: [b.id], action: 'delete' });
  await send('POST', '/api/trash/purge', { ids: [b.id] });
  assert.equal(filesCount(), before, 'agora já não é usado por ninguém e foi apagado');

  // bibliotecas antigas: dois ficheiros iguais com nomes diferentes passam a um só
  const store = await import('../src/db.js');
  const mk = (name) => { fs.writeFileSync(path.join(DATA, 'files', name), 'igual'); return store.createDocument({ title: name, author: '', nature: '', description: '', date: '', source: '', category: '', keywords: [], tags: [] },
    { fileName: name, storedName: name, ext: 'txt', mime: 'text/plain', size: 5, sha256: createHash('sha256').update('igual').digest('hex'), paged: false }, ['igual']); };
  mk('copia-a.txt'); mk('copia-b.txt');
  const r = (await send('POST', '/api/maintenance/dedupe', {})).body;
  assert.deepEqual([r.files, r.bytes], [1, 5]);
  assert.equal([...['copia-a.txt', 'copia-b.txt']].filter((n) => fs.existsSync(path.join(DATA, 'files', n))).length, 1);
});

test('integridade: deteta ficheiros em falta, alterados e órfãos, e repara sem apagar nada', async () => {
  const d1 = await ingest('int-1.txt', txt('Primeiro documento da verificação de integridade. '.repeat(8)), { title: 'Íntegro' });
  const d2 = await ingest('int-2.txt', txt('Segundo documento, cujo ficheiro vai desaparecer. '.repeat(8)), { title: 'Sem ficheiro' });
  const d3 = await ingest('int-3.txt', txt('Terceiro documento, cujo conteúdo vai ser alterado. '.repeat(8)), { title: 'Alterado' });
  const stored = (id) => store.getRow(id).stored_name;
  const store = await import('../src/db.js');
  fs.rmSync(path.join(DATA, 'files', stored(d2.id)));
  fs.writeFileSync(path.join(DATA, 'files', stored(d3.id)), 'X'.repeat(store.getRow(d3.id).size)); // mesmo tamanho, outro conteúdo
  fs.writeFileSync(path.join(DATA, 'files', 'orfao.txt'), 'ninguém usa este ficheiro');

  const quick = (await send('POST', '/api/integrity/check', {})).body;
  assert.equal(quick.sqlite, 'ok');
  assert.deepEqual(quick.missingFiles.map((x) => x.id), [d2.id], JSON.stringify(quick.missingFiles));
  assert.ok(quick.orphanFiles.includes('orfao.txt'));
  assert.equal(quick.changedFiles.length, 0, 'sem verificação profunda não vê alterações de conteúdo');
  const deep = (await send('POST', '/api/integrity/check', { deep: true })).body;
  assert.deepEqual(deep.changedFiles.map((x) => x.id), [d3.id]);
  assert.ok(deep.problems >= 3);
  assert.ok((await j('/api/integrity/last')).body.problems >= 3);

  const orf = (await send('POST', '/api/integrity/repair', { action: 'orfaos' })).body;
  assert.ok(orf.fixed >= 1);
  assert.ok(fs.existsSync(path.join(orf.folder, 'orfao.txt')), 'o órfão foi para quarentena, não foi apagado');
  assert.equal((await send('POST', '/api/integrity/repair', { action: 'em-falta' })).body.fixed, 1);
  assert.ok((await j('/api/trash')).body.documents.some((x) => x.id === d2.id), 'o documento sem ficheiro foi para a lixeira');
  assert.equal((await send('POST', '/api/integrity/repair', { action: 'qualquer-coisa' })).status, 400);
  void d1;
});

test('tribunal, relator e ano: reconhecidos e usados como filtros', async () => {
  const doc = await ingest('acordao.pdf', sample('acordao-stj.pdf'), {});
  assert.equal(doc.tribunal, 'Supremo Tribunal de Justiça');
  assert.equal(doc.relator, 'José Ferreira');
  assert.deepEqual((await s({ tribunalIs: 'supremo tribunal de justiça' })).results.map((x) => x.id), [doc.id]);
  assert.deepEqual((await s({ relatorIs: 'José Ferreira' })).results.map((x) => x.id), [doc.id]);
  assert.ok((await s({ ano: '2021' })).results.some((x) => x.id === doc.id));
  assert.equal((await s({ ano: '1999', tribunalIs: 'Supremo Tribunal de Justiça' })).total, 0);
  const f = (await j('/api/facets')).body;
  assert.ok(f.tribunals.some((x) => x.value === 'Supremo Tribunal de Justiça') && f.relators.some((x) => x.value === 'José Ferreira') && f.years.some((x) => x.value === '2021'));
  assert.equal((await j('/api/terms?kind=relator&q=ferr')).body[0].value, 'José Ferreira');
});

test('prazos: criar, filtrar, avisar quando se aproximam, concluir e calcular', async () => {
  const hoje = new Date().toLocaleDateString('sv-SE');
  const dia = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv-SE');
  const col = (await send('POST', '/api/collections', { name: 'Caso dos prazos' })).body;
  const a = (await send('POST', '/api/deadlines', { title: 'Contestação', date: dia(3), kind: 'prazo', remindDays: 7, collectionId: col.id })).body.id;
  const b = (await send('POST', '/api/deadlines', { title: 'Audiência', date: dia(40), kind: 'audiência', remindDays: 5 })).body.id;
  const c = (await send('POST', '/api/deadlines', { title: 'Prazo ultrapassado', date: dia(-2), kind: 'caducidade' })).body.id;
  assert.equal((await send('POST', '/api/deadlines', { title: '', date: dia(1) })).status, 400);
  assert.equal((await send('POST', '/api/deadlines', { title: 'x', date: '31/12/2026' })).status, 400);
  const due = (await j('/api/deadlines/due')).body;
  assert.deepEqual(due.map((x) => x.id), [c, a], 'só aparecem os que já passaram ou estão dentro da janela de aviso');
  assert.equal(due[0].overdue, true);
  assert.equal((await j('/api/stats')).body.deadlinesDue.length, 2);
  assert.equal((await j(`/api/deadlines?collectionId=${col.id}`)).body[0].collectionName, 'Caso dos prazos');
  await send('PUT', `/api/deadlines/${c}/done`, { done: true });
  assert.deepEqual((await j('/api/deadlines/due')).body.map((x) => x.id), [a]);
  assert.equal((await j('/api/deadlines?done=1')).body.length, 1);
  await send('PUT', `/api/deadlines/${b}`, { title: 'Audiência final', date: dia(41), kind: 'audiência' });
  assert.equal((await j('/api/deadlines?done=0')).body.find((x) => x.id === b).title, 'Audiência final');
  await j(`/api/deadlines/${a}`, { method: 'DELETE' });
  assert.ok(!(await j('/api/deadlines')).body.some((x) => x.id === a));
  const calc = (await send('POST', '/api/prazos/calcular', { start: '2026-03-02', days: 30, business: true })).body;
  assert.equal(calc.date, '2026-04-14');
  assert.equal((await send('POST', '/api/prazos/calcular', { start: 'ontem', days: 3 })).status, 400);
  void hoje;
});

test('banco de cláusulas e comparação de documentos', async () => {
  const id = (await send('POST', '/api/clauses', { title: 'Cláusula penal', body: 'Em caso de incumprimento, o devedor paga uma pena de 10% do valor em dívida.', category: 'Contratos' })).body.id;
  assert.equal((await send('POST', '/api/clauses', { title: 'Sem texto', body: ' ' })).status, 400);
  assert.equal((await j('/api/clauses?q=INCUMPRIMENTO')).body.length, 1);
  assert.equal((await j('/api/clauses?q=nada-assim')).body.length, 0);
  await send('PUT', `/api/clauses/${id}`, { title: 'Cláusula penal (revista)', body: 'Texto novo da cláusula.', category: 'Contratos' });
  assert.equal((await j('/api/clauses')).body[0].title, 'Cláusula penal (revista)');
  await j(`/api/clauses/${id}`, { method: 'DELETE' });
  assert.equal((await j('/api/clauses')).body.length, 0);

  const v1 = await ingest('v1.txt', txt('Artigo 1. O prazo é de 5 anos.\nArtigo 2. A renda é de 500 euros por mês.\nArtigo 3. Foro em Lisboa.'), { title: 'Contrato v1' });
  const v2 = await ingest('v2.txt', txt('Artigo 1. O prazo é de 5 anos.\nArtigo 2. A renda é de 650 euros por mês.\nArtigo 4. O senhorio pode denunciar o contrato.'), { title: 'Contrato v2' });
  const cmp = (await j(`/api/compare?a=${v1.id}&b=${v2.id}`)).body;
  assert.equal(cmp.stats.same, 1);
  assert.equal(cmp.stats.mod, 1);
  assert.ok(cmp.ops.some((o) => o.type === 'del' || o.type === 'ins'));
  assert.equal((await j(`/api/compare?a=${v1.id}&b=${v1.id}`)).status, 400);
  assert.equal((await j(`/api/compare?a=${v1.id}&b=999999`)).status, 404);
});

test('assistente local: só com o serviço do próprio computador, e com as ressalvas certas', async () => {
  let received;
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'modelo-teste' }] }));
      received = JSON.parse(body);
      res.end(JSON.stringify({ message: { content: 'Resumo de teste (página 1).' } }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${fake.address().port}`;
  try {
    const doc = await ingest('ia.txt', txt('A cláusula penal é devida em caso de mora superior a trinta dias. '.repeat(10)), { title: 'Contrato para o assistente' });
    assert.equal((await send('POST', `/api/documents/${doc.id}/ai`, { task: 'resumo' })).status, 403, 'desativado por omissão');
    assert.equal((await send('PUT', '/api/settings', { aiEnabled: true, aiUrl: 'http://example.com:11434' })).status, 400, 'recusa serviços fora do computador');
    assert.equal((await send('PUT', '/api/settings', { aiEnabled: true, aiUrl: url, aiModel: 'modelo-teste' })).status, 200);
    const st = (await j('/api/ai/status')).body;
    assert.deepEqual([st.reachable, st.models], [true, ['modelo-teste']]);
    const r = (await send('POST', `/api/documents/${doc.id}/ai`, { task: 'pergunta', question: 'Quando é devida a cláusula penal?' })).body;
    assert.equal(r.answer, 'Resumo de teste (página 1).');
    assert.equal(received.model, 'modelo-teste');
    assert.match(received.messages[0].content, /português de Portugal/);
    assert.match(received.messages[1].content, /cláusula penal é devida[\s\S]*Pergunta: Quando é devida/);
    assert.equal((await send('POST', `/api/documents/${doc.id}/ai`, { task: 'pergunta', question: '  ' })).status, 422);
  } finally {
    fake.close();
    await send('PUT', '/api/settings', { aiEnabled: false });
  }
  const down = (await send('PUT', '/api/settings', { aiEnabled: true, aiUrl: 'http://127.0.0.1:9', aiModel: 'x' }), (await j('/api/ai/status')).body);
  assert.equal(down.reachable, false);
  await send('PUT', '/api/settings', { aiEnabled: false, aiUrl: '' });
});

test('e-mail com anexos: o anexo passa a documento à parte; realces com zonas; cores de etiquetas', async () => {
  const eml = txt(['Fr' + 'om: ana@exemplo.pt', 'Subject: Parecer em anexo', 'Content-Type: multipart/mixed; boundary="B"', '', '--B', 'Content-Type: text/plain; charset=utf-8', '', 'Segue o acórdão.', '--B',
    'Content-Type: application/pdf; name="acordao.pdf"', 'Content-Disposition: attachment; filename="acordao.pdf"', 'Content-Transfer-Encoding: base64', '', sample('acordao-stj.pdf').toString('base64'), '--B',
    'Content-Type: application/x-msdownload; name="virus.exe"', 'Content-Disposition: attachment; filename="virus.exe"', 'Content-Transfer-Encoding: base64', '', Buffer.from('MZ').toString('base64'), '--B--', ''].join('\r\n'));
  const items = (await j('/api/uploads', { method: 'POST', body: form([['mensagem.eml', eml]]) })).body;
  assert.equal(items.length, 2, 'o e-mail e o anexo suportado (o .exe é ignorado)');
  assert.equal(items[1].ext, 'pdf');
  assert.equal(items[1].attachmentOf, 'Parecer em anexo');
  assert.ok(items[0].warnings.some((w) => /anexo/.test(w)));
  const doc = (await send('POST', '/api/documents', { uploadId: items[1].uploadId, ...items[1].suggestions, title: 'Anexo guardado' })).body;
  assert.ok(doc.id);

  // realces: zonas guardadas em fração da página; valores inválidos são descartados
  const ok = await send('POST', `/api/documents/${doc.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'Sumário', rects: [[0.1, 0.2, 0.3, 0.02], [0.1, 0.22, 0.2, 0.02]], color: 'verde' });
  assert.equal(ok.status, 201);
  const bad = await send('POST', `/api/documents/${doc.id}/annotations`, { kind: 'excerpt', page: 1, quote: 'Outro', rects: [[5, 5, 5, 5], 'x', [0.1, 0.1]], color: 'ciano' });
  const list = (await j(`/api/documents/${doc.id}/annotations`)).body;
  const a = list.find((x) => x.id === ok.body.id), b = list.find((x) => x.id === bad.body.id);
  assert.deepEqual([a.rects.length, a.color], [2, 'verde']);
  assert.deepEqual([b.rects.length, b.color], [0, '']);

  // cores das etiquetas
  await send('PUT', '/api/settings', { tagColors: { 'por rever': 'laranja', urgente: 'vermelho', estranha: 'ciano' } });
  assert.deepEqual((await j('/api/settings')).body.tagColors, { 'por rever': 'laranja', urgente: 'vermelho' });
});

test('digitalização direta: páginas sucessivas viram um PDF (scanner simulado) e erros são claros', async () => {
  const page = (txtLinha) => { const c = createCanvas(800, 600); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#000'; g.font = '40px sans-serif'; g.fillText(txtLinha, 60, 200); return c.toBuffer('image/png'); };
  let n = 0;
  const real = scanner.scanPage;
  scanner.scanPage = async (file) => { n++; if (n === 3) return { cancelled: true }; fs.writeFileSync(file, page(`Página digitalizada ${n}`)); return { cancelled: false }; };
  try {
    const p1 = (await send('POST', '/api/scan/page', {})).body;
    const p2 = (await send('POST', '/api/scan/page', { session: p1.session })).body;
    assert.deepEqual([p1.pages, p2.pages], [1, 2]);
    assert.equal((await fetch(`${base}/api/scan/${p1.session}/1`)).headers.get('content-type'), 'image/png');
    assert.equal((await send('POST', '/api/scan/page', { session: p1.session })).body.cancelled, true);
    assert.equal((await send('POST', '/api/scan/page', { session: 'não-é-uma-sessão' })).status, 400);
    const item = (await send('POST', '/api/scan/finish', { session: p1.session, name: 'Digitalização de teste' })).body;
    assert.equal(item.ext, 'pdf');
    assert.equal(item.pages, 2);
    assert.equal(item.needsOcr, true, 'um PDF só com imagens segue para OCR');
    assert.equal((await send('POST', '/api/scan/finish', { session: p1.session })).status, 400, 'a sessão já terminou');
    scanner.scanPage = async () => { const { ScanError } = await import('../src/scan.js'); throw new ScanError('Não foi encontrado nenhum scanner ligado e instalado neste computador.'); };
    const err = await send('POST', '/api/scan/page', {});
    assert.equal(err.status, 422);
    assert.match(err.body.error, /nenhum scanner/);
  } finally {
    scanner.scanPage = real;
  }
});

test('o visualizador de PDF do browser é servido localmente', async () => {
  const lib = await fetch(`${base}/vendor/pdfjs/build/pdf.min.mjs`);
  assert.equal(lib.status, 200);
  assert.match(lib.headers.get('content-type'), /javascript/);
  assert.equal((await fetch(`${base}/vendor/pdfjs/build/pdf.worker.min.mjs`)).status, 200);
  assert.equal((await fetch(`${base}/vendor/pdfjs/web/pdf_viewer.css`)).status, 200);
});
