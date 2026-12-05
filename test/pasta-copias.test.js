import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-pc2-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
const temps = [];
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  for (const t of [DATA, ...temps]) try { fs.rmSync(t, { recursive: true, force: true }); } catch { /* Windows pode manter ficheiros abertos */ }
});

const J = { 'content-type': 'application/json' };
const j = async (url, opts) => { const r = await fetch(base + url, opts); const t = await r.text(); let body = null; try { body = JSON.parse(t); } catch { body = t; } return { status: r.status, body }; };
const send = (m, url, b) => j(url, { method: m, headers: J, body: b === undefined ? undefined : JSON.stringify(b) });
const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); temps.push(d); return d; };
const old = (f) => { const t = new Date(Date.now() - 120_000); fs.utimesSync(f, t, t); };
const put = (dir, rel, content) => { const f = path.join(dir, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); old(f); return f; };

test('pasta vigiada: importa o que interessa, ignora o resto e não repete', async () => {
  const dir = tmp('vigiada-');
  put(dir, 'Civil/Contratos de arrendamento/Acórdão ação.txt', 'Acórdão sobre arrendamento urbano e resolução do contrato.');
  put(dir, 'Civil/cópia igual.txt', 'Acórdão sobre arrendamento urbano e resolução do contrato.');
  put(dir, 'Penal/outro.txt', 'Texto sobre burla qualificada e pena de prisão.');
  put(dir, 'raiz.txt', 'Documento na raiz da pasta sobre servidões prediais.');
  put(dir, 'programa.exe', 'MZ binário');
  put(dir, 'notas.xyz', 'extensão desconhecida');
  put(dir, '.escondido/segredo.txt', 'não deve entrar');
  put(dir, '~$bloqueio.docx', 'ficheiro temporário do Word');
  fs.writeFileSync(path.join(dir, 'ainda-a-escrever.txt'), 'acabou de ser escrito'); // mtime recente: espera
  const cfg = await send('PUT', '/api/watch', { enabled: false, folder: dir, folderCategory: true, tag: 'Por rever', ocr: false });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.body));
  const r = await send('POST', '/api/watch/scan', {});
  assert.equal(r.status, 200);
  assert.equal(r.body.imported, 3, JSON.stringify(r.body));
  assert.equal(r.body.duplicates, 1);
  assert.equal(r.body.errors, 0);
  const docs = (await j('/api/search?tagIs=' + encodeURIComponent('Por rever') + '&pageSize=50')).body;
  assert.equal(docs.total, 3);
  const cat = Object.fromEntries(docs.results.map((d) => [d.fileName, d.category]));
  assert.equal(cat['Acórdão ação.txt'], 'Contratos de arrendamento', 'a categoria é a pasta que contém o ficheiro');
  assert.equal(cat['outro.txt'], 'Penal');
  assert.equal(cat['raiz.txt'], '');
  const again = await send('POST', '/api/watch/scan', {});
  assert.deepEqual(again.body, { imported: 0, duplicates: 0, errors: 0 }, 'uma segunda passagem não faz nada');
  // o ficheiro recente só entra quando já não está a ser escrito
  old(path.join(dir, 'ainda-a-escrever.txt'));
  assert.equal((await send('POST', '/api/watch/scan', {})).body.imported, 1);
  // um ficheiro alterado (conteúdo novo) entra de novo
  put(dir, 'raiz.txt', 'Documento na raiz da pasta sobre servidões prediais, agora com mais texto.');
  assert.equal((await send('POST', '/api/watch/scan', {})).body.imported, 1);
  const st = (await j('/api/watch')).body;
  assert.ok(st.recent.length >= 4);
  assert.ok(st.recent.some((x) => x.status === 'duplicado' && /cópia igual/.test(x.path)));
});

test('pasta vigiada: definições inválidas e pasta que desapareceu', async () => {
  assert.equal((await send('PUT', '/api/watch', { enabled: true, folder: '' })).status, 400);
  assert.equal((await send('PUT', '/api/watch', { enabled: true, folder: 'relativa/pasta' })).status, 400);
  assert.equal((await send('PUT', '/api/watch', { enabled: true, folder: path.join(os.tmpdir(), 'nao-existe-' + Date.now()) })).status, 400);
  const dir = tmp('desaparece-');
  assert.equal((await send('PUT', '/api/watch', { enabled: false, folder: dir })).status, 200);
  fs.rmSync(dir, { recursive: true, force: true });
  const r = await send('POST', '/api/watch/scan', {});
  assert.equal(r.status, 200, 'pasta apagada não rebenta a verificação');
  const tag = await send('PUT', '/api/watch', { enabled: false, folder: '', tag: 'x'.repeat(500) });
  assert.equal(tag.status, 200);
  assert.ok(tag.body.config.tag.length <= 60);
});

test('cópia incremental: duas seguidas, ficheiro em falta, pasta inválida e restauro com cópia danificada', async () => {
  const ing = async (name, text) => {
    const f = new FormData(); f.append('files', new Blob([Buffer.from(text)]), name);
    const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
    return (await send('POST', '/api/documents', { uploadId: u.uploadId, title: name })).body.id;
  };
  const a = await ing('c1.txt', 'primeiro documento da cópia'), b = await ing('c2.txt', 'segundo documento da cópia');
  const dest = tmp('copia-');
  const [x, y] = await Promise.all([send('POST', '/api/backup/incremental', { folder: dest }), send('POST', '/api/backup/incremental', { folder: dest })]);
  assert.ok([x.status, y.status].includes(200), 'pelo menos uma conclui');
  assert.ok([x.status, y.status].every((s) => s === 200 || s === 422), 'a outra é recusada com mensagem, sem erro interno');
  const snaps1 = fs.readdirSync(path.join(dest, 'db')).length;
  await send('POST', '/api/backup/incremental', { folder: dest });
  await send('POST', '/api/backup/incremental', { folder: dest });
  assert.ok(fs.readdirSync(path.join(dest, 'db')).length >= snaps1);
  assert.ok(fs.readdirSync(path.join(dest, 'db')).length <= 7, 'só os 7 instantâneos mais recentes');
  const man = JSON.parse(fs.readFileSync(path.join(dest, 'manifest.json'), 'utf8'));
  assert.equal(man.documents, (await j('/api/stats')).body.total);
  // destino que é um ficheiro
  const file = path.join(tmp('f-'), 'ficheiro.txt'); fs.writeFileSync(file, 'x');
  const bad = await send('POST', '/api/backup/incremental', { folder: file });
  assert.equal(bad.status, 422);
  assert.ok(/[a-zçãé]/i.test(bad.body.error || ''), 'mensagem em português: ' + bad.body.error);
  // restauro com o instantâneo danificado: a biblioteca atual tem de ficar como estava
  const broken = tmp('quebrada-');
  fs.mkdirSync(path.join(broken, 'db')); fs.mkdirSync(path.join(broken, 'files'));
  fs.writeFileSync(path.join(broken, 'db', 'jurisindex-2030.db'), 'isto não é uma base de dados');
  const before = (await j('/api/stats')).body.total;
  assert.equal((await send('POST', '/api/restore-folder', { folder: broken })).status, 422);
  assert.equal((await send('POST', '/api/merge-folder', { folder: broken })).status, 422);
  assert.equal((await send('POST', '/api/restore-folder', { folder: tmp('vazia-') })).status, 422);
  assert.equal((await j('/api/stats')).body.total, before, 'a biblioteca não foi tocada');
  assert.equal((await j(`/api/documents/${a}`)).status, 200);
  // ficheiro desaparecido da biblioteca: a cópia continua e regista o que faltou
  const stored = (await j(`/api/documents/${b}`)).body;
  const dest2 = tmp('copia2-');
  const gone = fs.readdirSync(path.join(DATA, 'files')).find((n) => fs.readFileSync(path.join(DATA, 'files', n), 'utf8') === 'segundo documento da cópia');
  fs.renameSync(path.join(DATA, 'files', gone), path.join(DATA, 'files', gone + '.bak'));
  const inc = await send('POST', '/api/backup/incremental', { folder: dest2 });
  fs.renameSync(path.join(DATA, 'files', gone + '.bak'), path.join(DATA, 'files', gone));
  assert.equal(inc.status, 200, JSON.stringify(inc.body));
  assert.equal(inc.body.missingSource, 1);
  assert.ok(stored.id);
});

test('sugestão de data a partir do texto e «quis dizer…?» da pesquisa', async () => {
  const sug = async (txt) => {
    const f = new FormData(); f.append('files', new Blob([Buffer.from(txt)]), 's' + Math.random() + '.txt');
    const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
    return u.suggestions;
  };
  assert.equal((await sug('Lisboa, 5 de março de 2021\nTexto qualquer.')).date, '2021-03-05');
  assert.equal((await sug('Datado de 07/11/2019 e assinado.')).date, '2019-11-07');
  assert.equal((await sug('Publicado em Setembro de 2018, na revista.')).date, '2018-09');
  assert.equal((await sug('Em 2015-04-30 foi decidido.')).date, '2015-04-30');
  for (const ruim of ['Em 31/02/2020 foi decidido.', 'Em 45/13/2020 foi decidido.', '2021-02-30 estranho']) {
    const d = (await sug(ruim)).date;
    assert.ok(d === '' || !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d || /^\d{4}(-\d{2})?$/.test(d), 'data impossível sugerida: ' + ruim + ' → ' + d);
    assert.notEqual(d, '2020-02-31'); assert.notEqual(d, '2021-02-30'); assert.notEqual(d, '2020-13-45');
  }
  // «quis dizer»
  const f = new FormData(); f.append('files', new Blob([Buffer.from('A hipoteca garante o crédito e a penhora recai sobre o prédio.')]), 'h.txt');
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  await send('POST', '/api/documents', { uploadId: u.uploadId, title: 'Hipoteca' });
  const typo = (await j('/api/search?q=hipotexa')).body;
  assert.equal(typo.total, 0);
  assert.ok(typo.didYouMean?.query?.includes('hipoteca'), JSON.stringify(typo.didYouMean));
  assert.equal((await j('/api/search?q=hipoteca')).body.didYouMean, undefined, 'palavra certa não é corrigida');
  assert.equal((await j('/api/search?q=' + encodeURIComponent('zzzzzzzz'))).body.didYouMean ?? null, null);
  for (const q of ['"', 'a', 'ç'.repeat(300), '12345', '--', 'hipotexa"']) assert.equal((await j('/api/search?q=' + encodeURIComponent(q))).status, 200, q);
});
