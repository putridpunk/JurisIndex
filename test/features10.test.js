import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f10-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const store = await import('../src/db.js');
const { closePools } = await import('../src/pool.js');
const { cleanAiMeta } = await import('../src/ai.js');
const { proposals } = await import('../src/rescan.js');
const { NATURES } = await import('../src/suggest.js');
let server, base, fake, fakeUrl, chatReply = {};

/** Ollama de mentira: vetores por contagem de palavras e, no chat, a resposta que cada teste definir. */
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
      else if (req.url === '/api/chat') res.end(JSON.stringify({ message: { content: JSON.stringify(chatReply) } }));
      else { res.statusCode = 404; res.end('{}'); }
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); });
});
after(async () => {
  server.close(); server.closeAllConnections?.(); fake.close(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows */ }
});

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; };
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function upload(name, buf) {
  const f = new FormData();
  f.append('files', new Blob([buf]), name);
  return (await j('/api/uploads', { method: 'POST', body: f })).body[0];
}
async function ingest(name, text, extra = {}) {
  const u = await upload(name, Buffer.from(text, 'utf8'));
  return (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, ...extra })).body;
}
const odt = async (text, { creator, created } = {}) => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/vnd.oasis.opendocument.text');
  zip.file('content.xml', `<office:document-content><office:body><office:text><text:p>${text}</text:p></office:text></office:body></office:document-content>`);
  zip.file('meta.xml', `<office:document-meta><office:meta><dc:title>Estudo</dc:title>${creator ? `<dc:creator>${creator}</dc:creator>` : ''}${created ? `<meta:creation-date>${created}T10:00:00</meta:creation-date>` : ''}</office:meta></office:document-meta>`);
  return zip.generateAsync({ type: 'nodebuffer' });
};
const wait = async (fn, n = 120) => { for (let i = 0; i < n; i++) { const r = await fn(); if (r) return r; await new Promise((x) => setTimeout(x, 50)); } return null; };

test('por ler: só conta o que ninguém abriu e foi adicionado há mais de 2 dias; o filtro e o adiamento funcionam', async () => {
  const a = await ingest('lido.txt', 'Texto do primeiro documento sobre servidões e a sua constituição.', { title: 'Primeiro' });
  const b = await ingest('por-ler.txt', 'Texto do segundo documento sobre usufruto e a sua extinção.', { title: 'Segundo' });
  assert.equal((await j('/api/stats')).body.unreadCount, 0, 'o que acabou de entrar não é lembrete');
  const old = new Date(Date.now() - 5 * 864e5).toISOString();
  store.db.prepare('UPDATE documents SET created_at = ? WHERE id IN (?, ?)').run(old, a.id, b.id);
  assert.equal((await j('/api/stats')).body.unreadCount, 2);
  assert.deepEqual((await j('/api/search?unread=1&sort=title&order=asc')).body.results.map((d) => d.title), ['Primeiro', 'Segundo']);
  await j('/api/documents/' + a.id); // abrir a ficha conta como ler
  assert.equal((await j('/api/stats')).body.unreadCount, 1);
  assert.deepEqual((await j('/api/search?unread=1')).body.results.map((d) => d.id), [b.id]);
  assert.equal((await j('/api/settings')).body.unreadSnoozedAt, '');
  await send('PUT', '/api/settings', { unreadSnooze: true });
  assert.match((await j('/api/settings')).body.unreadSnoozedAt, /^\d{4}-\d{2}-\d{2}T/);
});

test('comparar duas decisões: sentido, normas em comum e erros', async () => {
  const a = await ingest('ac1.txt', 'Acórdão um sobre a resolução do contrato de arrendamento por falta de pagamento da renda.', { title: 'Acórdão um' });
  const b = await ingest('ac2.txt', 'Acórdão dois sobre o despejo e a mora no pagamento da renda do arrendado.', { title: 'Acórdão dois' });
  const c = await ingest('ac3.txt', 'Texto sem ficha de decisão nenhuma, apenas para o teste.', { title: 'Sem ficha' });
  await send('PUT', `/api/documents/${a.id}/decision`, { question: 'Há resolução?', outcome: 'Procedente', grounds: 'A mora excede dois meses.', norms: 'art. 1083.º CC; art. 1084.º CC' });
  await send('PUT', `/api/documents/${b.id}/decision`, { question: 'Há despejo?', outcome: 'Procedente', grounds: 'Falta de pagamento.', norms: 'Art. 1083.º CC; art. 1048.º CC' });
  const r = (await j(`/api/decisions/compare?a=${a.id}&b=${b.id}`)).body;
  assert.equal(r.sameOutcome, true);
  assert.deepEqual(r.norms.common, ['art. 1083.º CC']);
  assert.deepEqual(r.norms.a.map((x) => x.shared), [true, false]);
  assert.deepEqual(r.norms.b.map((x) => x.shared), [true, false]);
  const sem = (await j(`/api/decisions/compare?a=${a.id}&b=${c.id}`)).body;
  assert.equal(sem.b.hasSheet, false);
  assert.equal(sem.sameOutcome, false);
  assert.equal((await j(`/api/decisions/compare?a=${a.id}&b=${a.id}`)).status, 400);
  assert.equal((await j(`/api/decisions/compare?a=${a.id}&b=99999`)).status, 404);
  assert.equal((await j('/api/decisions/compare?a=x&b=1')).status, 400);
});

test('preparar audiência: a cronologia junta documentos datados e prazos, no ecrã, no PDF e no Word', async () => {
  const d1 = await ingest('c1.txt', 'Petição inicial do processo, com o pedido de despejo do arrendado.', { title: 'Petição inicial', date: '2023-03-10' });
  await ingest('c2.txt', 'Contestação do réu, sem data nenhuma escrita no documento.', { title: 'Contestação' });
  const col = (await send('POST', '/api/collections', { name: 'Processo da cronologia' })).body;
  const all = (await j('/api/search?unlimited=1&sort=title')).body.results.filter((d) => ['Petição inicial', 'Contestação'].includes(d.title));
  await send('POST', `/api/collections/${col.id}/docs`, { ids: all.map((d) => d.id) });
  await send('POST', '/api/deadlines', { title: 'Responder', date: '2023-05-02', kind: 'prazo', docId: d1.id, collectionId: col.id });
  const p = (await j(`/api/collections/${col.id}/prep`)).body;
  assert.deepEqual(p.timeline.map((t) => `${t.date} ${t.kind}`), ['2023-03-10 Documento', '2023-05-02 Prazo']);
  assert.equal(p.undated, 1);
  for (const fmt of ['pdf', 'docx']) {
    const r = await fetch(`${base}/api/collections/${col.id}/prep/export?format=${fmt}`);
    assert.equal(r.status, 200);
    const buf = Buffer.from(await r.arrayBuffer());
    assert.ok(buf.length > 1000);
    if (fmt === 'docx') {
      const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
      assert.match(xml, /Cronologia do processo/);
      assert.match(xml, /10\/03\/2023/);
    }
  }
});

test('excertos em Word: separados por categoria, com a citação formatada', async () => {
  const d = await ingest('ex.txt', 'Texto base para guardar excertos de várias categorias de realce.', { title: 'Estudo dos excertos', author: 'Ana Costa', nature: 'Artigo científico', date: '2020' });
  await send('POST', `/api/documents/${d.id}/annotations`, { kind: 'excerpt', quote: 'A renda vence-se no primeiro dia útil.', color: 'verde', page: 3, note: 'Ver art. 1075.º' });
  await send('POST', `/api/documents/${d.id}/annotations`, { kind: 'excerpt', quote: 'O inquilino não pagou durante três meses.', color: 'amarelo' });
  const r = await fetch(`${base}/api/excerpts.docx?style=apa`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /wordprocessingml/);
  const xml = await (await JSZip.loadAsync(Buffer.from(await r.arrayBuffer()))).file('word/document.xml').async('string');
  assert.ok(xml.indexOf('Factos') > -1 && xml.indexOf('Factos') < xml.indexOf('Direito'), 'a ordem das categorias é Factos, Direito…');
  assert.match(xml, /A renda vence-se no primeiro dia útil\./);
  assert.match(xml, /\(p\. 3\)/);
  assert.match(xml, /Costa, A\. \(2020\)/, 'citação em estilo APA');
  assert.match(xml, /Comentário/);
  const só = await fetch(`${base}/api/excerpts.docx?color=verde`);
  const xml2 = await (await JSZip.loadAsync(Buffer.from(await só.arrayBuffer()))).file('word/document.xml').async('string');
  assert.doesNotMatch(xml2, /três meses/);
  assert.equal((await j('/api/excerpts.docx?q=nadaquecorresponda')).status, 404);
});

test('importação de pastas: o que é quase igual a outro fica assinalado e com etiqueta', async () => {
  const texto = Array.from({ length: 160 }, (_, i) => `palavra${i}`).join(' ');
  const mk = (name, text) => { const f = new FormData(); f.append('files', new Blob([Buffer.from(text)]), name); f.append('paths', 'Pasta/' + name); f.append('folderCategory', '1'); return j('/api/import', { method: 'POST', body: f }); };
  const um = (await mk('original.txt', texto)).body[0];
  assert.equal(um.status, 'imported');
  assert.deepEqual(um.near, []);
  await wait(async () => store.db.prepare('SELECT 1 FROM doc_sig WHERE doc_id = ?').get(um.id)); // a assinatura é calculada logo a seguir
  const dois = (await mk('revisto.txt', texto + ' acrescento final da versão revista do texto jurídico')).body[0];
  assert.equal(dois.status, 'imported');
  assert.equal(dois.near.length, 1);
  assert.equal(dois.near[0].id, um.id);
  assert.ok(dois.near[0].similarity >= 80);
  assert.ok((await j('/api/documents/' + dois.id)).body.tags.includes('Quase duplicado'));
  assert.ok(!(await j('/api/documents/' + um.id)).body.tags.includes('Quase duplicado'));
});

test('sugestão com o assistente: só fica o que o texto confirma e diz o que ignorou', async () => {
  const texto = 'Servidões prediais e usucapião\nRita Gomes\n2021\n' + 'A servidão predial é um encargo imposto num prédio em proveito de outro prédio. '.repeat(6);
  assert.equal((await send('POST', '/api/uploads/' + '0'.repeat(32) + '/ai-suggest', {})).status, 403, 'desligado por omissão');
  await send('PUT', '/api/settings', { aiEnabled: true, aiUrl: fakeUrl, aiModel: 'fake-chat', aiEmbedModel: 'fake-embed' });
  const u = await upload('servidoes.txt', Buffer.from(texto));
  chatReply = { title: 'Servidões prediais e usucapião', author: 'Rita Gomes; Maria Inventada', nature: 'Artigo científico', date: '2021-05-03', keywords: ['servidões', 'usucapião'], description: 'Estudo sobre servidões.' };
  const r = (await send('POST', `/api/uploads/${u.uploadId}/ai-suggest`, {})).body;
  assert.equal(r.suggestions.title, 'Servidões prediais e usucapião');
  assert.equal(r.suggestions.author, 'Rita Gomes', 'o autor inventado é descartado');
  assert.equal(r.suggestions.date, '2021', 'o mês e o dia que o texto não traz são cortados');
  assert.equal(r.suggestions.nature, 'Artigo científico');
  assert.deepEqual(r.dropped, ['autor']);
  chatReply = { title: 'Um título que não existe no texto', author: '', nature: 'Poema', date: '1999', keywords: [], description: '' };
  const r2 = (await send('POST', `/api/uploads/${u.uploadId}/ai-suggest`, {})).body;
  assert.equal(r2.suggestions.title, ''); assert.equal(r2.suggestions.nature, ''); assert.equal(r2.suggestions.date, '');
  assert.deepEqual(r2.dropped.sort(), ['data', 'natureza', 'título']);
  // numa ficha já guardada
  const d = await ingest('servidoes2.txt', texto, { title: 'Servidões', author: '', date: '' });
  chatReply = { title: 'Servidões prediais e usucapião', author: 'Rita Gomes', nature: '', date: '', keywords: [], description: '' };
  assert.equal((await send('POST', `/api/documents/${d.id}/ai-suggest`, {})).body.suggestions.author, 'Rita Gomes');
  assert.equal((await send('POST', '/api/documents/99999/ai-suggest', {})).status, 404);
});

test('cleanAiMeta: valida contra o texto', () => {
  const text = 'Tribunal da Relação de Lisboa. Acórdão de 12 de março de 2019. Relator: João Pires Dias. ' + 'texto '.repeat(50);
  const ok = cleanAiMeta({ title: 'Acórdão da Relação de Lisboa', author: 'João Pires Dias', nature: 'jurisprudência', date: '2019-03-12', keywords: ['a', 'arrendamento', 'renda'] }, text, NATURES);
  assert.equal(ok.suggestions.author, 'João Pires Dias');
  assert.equal(ok.suggestions.nature, 'Jurisprudência');
  assert.equal(ok.suggestions.date, '2019-03-12');
  assert.deepEqual(ok.suggestions.keywords, ['arrendamento', 'renda']);
  assert.deepEqual(ok.dropped, []);
  assert.deepEqual(cleanAiMeta({ author: 'Pedro' }, text, NATURES).dropped, ['autor'], 'um só nome não chega');
  assert.equal(cleanAiMeta({ date: '2019-13-40' }, text, NATURES).suggestions.date, '');
  assert.equal(cleanAiMeta({ date: '2019-03-25' }, text, NATURES).suggestions.date, '2019-03', 'o dia não consta do texto');
  assert.equal(cleanAiMeta({ date: '2019-07' }, text, NATURES).suggestions.date, '2019', 'o mês não consta do texto');
});

test('limiar de relevância: é medido com o modelo e guardado', async () => {
  await send('PUT', '/api/settings', { aiEnabled: true, aiUrl: fakeUrl, aiModel: 'fake-chat', aiEmbedModel: 'fake-embed' });
  const paras = Array.from({ length: 40 }, (_, i) => `Parágrafo ${i}: o arrendatário deve pagar a renda ao senhorio no prazo fixado e o contrato de arrendamento pode cessar por resolução. `.repeat(7)).join('\n\n');
  await ingest('longo.txt', paras, { title: 'Texto longo para o índice' });
  assert.equal((await j('/api/semantic/status')).body.weakCalibrated, false);
  assert.equal((await j('/api/semantic/status')).body.weak, 0.45);
  await send('POST', '/api/semantic/index', {});
  const st = await wait(async () => { const s = (await j('/api/semantic/status')).body; return !s.job.running && s.weakCalibrated ? s : null; }, 200);
  assert.ok(st, 'o índice termina e calibra');
  assert.ok(st.weak >= 0.3 && st.weak <= 0.7);
  assert.ok(st.noise > 0);
  const again = await send('POST', '/api/semantic/calibrate', {});
  assert.equal(again.status, 200);
  assert.equal(again.body.model, 'fake-embed');
});

test('reler os dados: corrige o que a leitura antiga gravou por engano e respeita o que foi editado', () => {
  const row = { author: 'Rita Gomes', nature: '', doc_date: '2019-06-01', source: '' };
  const s = { author: '', nature: 'Artigo científico', date: '', source: '', savedBy: 'Rita Gomes', fileCreated: '2019-06-01' };
  assert.deepEqual(proposals(row, s).map((x) => [x.field, x.antes, x.depois]), [['nature', '', 'Artigo científico'], ['date', '2019-06-01', ''], ['author', 'Rita Gomes', '']].sort((a, b) => ['author', 'nature', 'date', 'source'].indexOf(a[0]) - ['author', 'nature', 'date', 'source'].indexOf(b[0])));
  assert.deepEqual(proposals(row, s, new Set(['Autor', 'Data'])).map((x) => x.field), ['nature'], 'o que foi editado à mão não se toca');
  assert.deepEqual(proposals({ author: 'Outra Pessoa', nature: 'Parecer', doc_date: '2020', source: '' }, { ...s, author: 'Rita Gomes', nature: 'Artigo científico', date: '2021' }), [], 'valores escritos que não são o erro conhecido ficam como estão');
});

test('reler os dados: percurso completo com um ficheiro antigo', async () => {
  const ficheiro = await odt('Texto curto sobre servidões, sem qualquer data nem assinatura.', { creator: 'Rita Gomes', created: '2019-06-01' });
  const novo = async (name) => { const u = await upload(name, ficheiro); return (await send('POST', '/api/documents', { uploadId: u.uploadId, title: name, author: 'Rita Gomes', date: '2019-06-01' })).body; };
  const a = await novo('antigo-a.odt');
  const zip2 = await odt('Outro texto curto sobre usufruto, também sem data.', { creator: 'Rita Gomes', created: '2019-06-01' });
  const u2 = await upload('antigo-b.odt', zip2);
  const b = (await send('POST', '/api/documents', { uploadId: u2.uploadId, title: 'antigo-b', author: 'Rita Gomes', date: '2019-06-01' })).body;
  // simula a biblioteca de antes: sem os campos novos
  store.db.prepare("UPDATE documents SET saved_by = '', file_created = '' WHERE id IN (?, ?)").run(a.id, b.id);
  // o utilizador corrigiu à mão o autor do segundo (e voltou a pôr o mesmo nome): não se mexe
  await send('PUT', `/api/documents/${b.id}`, { title: 'antigo-b', author: 'X', date: '2019-06-01' });
  await send('PUT', `/api/documents/${b.id}`, { title: 'antigo-b', author: 'Rita Gomes', date: '2019-06-01' });
  assert.equal((await send('POST', '/api/maintenance/rescan/apply', { items: [{ id: a.id, fields: ['author'] }] })).status, 200, 'sem leitura prévia nada acontece, mas não falha');
  assert.equal((await send('POST', '/api/maintenance/rescan', {})).body.started, true);
  const st = await wait(async () => { const s = (await j('/api/maintenance/rescan')).body; return s.running ? null : s; }, 400);
  assert.ok(st && !st.error);
  const ia = st.items.find((x) => x.id === a.id), ib = st.items.find((x) => x.id === b.id);
  assert.deepEqual(ia.changes.map((c) => c.field).sort(), ['author', 'date']);
  assert.equal(ia.savedBy, 'Rita Gomes'); assert.equal(ia.fileCreated, '2019-06-01');
  assert.deepEqual(ib.changes.map((c) => c.field), ['date'], 'o autor editado à mão fica de fora');
  // aplica só a correção do autor do primeiro: a data fica como está
  const r = (await send('POST', '/api/maintenance/rescan/apply', { items: [{ id: a.id, fields: ['author'] }, { id: b.id, fields: [] }] })).body;
  assert.equal(r.updated, 2);
  const da = (await j('/api/documents/' + a.id)).body;
  assert.equal(da.author, ''); assert.equal(da.date, '2019-06-01');
  assert.equal(da.savedBy, 'Rita Gomes'); assert.equal(da.fileCreated, '2019-06-01');
  assert.ok((await j(`/api/documents/${a.id}/history`)).body.some((h) => h.field === 'Autor (releitura)'));
  const db = (await j('/api/documents/' + b.id)).body;
  assert.equal(db.author, 'Rita Gomes'); assert.equal(db.date, '2019-06-01'); assert.equal(db.savedBy, 'Rita Gomes');
  assert.equal((await send('POST', '/api/maintenance/rescan/apply', { items: [] })).status, 400);
});

test('parágrafos: o texto de um documento vem parágrafo a parágrafo', async () => {
  const d = await ingest('paras.txt', 'Primeiro parágrafo do texto.\n\nSegundo   parágrafo,\ncom quebra.\n\n\nTerceiro.', { title: 'Parágrafos' });
  const r = (await j(`/api/documents/${d.id}/paragraphs`)).body;
  assert.deepEqual(r.paragraphs, ['Primeiro parágrafo do texto.', 'Segundo parágrafo,', 'com quebra.', 'Terceiro.']);
  assert.equal(r.more, 0);
  assert.equal((await j('/api/documents/99999/paragraphs')).status, 404);
});

test('parágrafos: largam-se números de página e restos de digitalização', async () => {
  const d = await ingest('ruido.txt', 'Texto limpo do primeiro parágrafo.\n\n561\n\n•\n\n,,_.\n\n1.\n\nSegundo parágrafo também limpo.', { title: 'Com ruído' });
  assert.deepEqual((await j(`/api/documents/${d.id}/paragraphs`)).body.paragraphs, ['Texto limpo do primeiro parágrafo.', 'Segundo parágrafo também limpo.']);
});

test('notas de um documento em Word: pela ordem do texto, com a citação e o comentário', async () => {
  const d = await ingest('notas.txt', 'Primeiro parágrafo sobre a mora.\n\nSegundo parágrafo sobre a resolução do contrato.\n\nTerceiro parágrafo sobre a indemnização.', { title: 'Estudo das notas', author: 'Rui Alves', nature: 'Artigo científico', date: '2018' });
  const add = (body) => send('POST', `/api/documents/${d.id}/annotations`, body);
  await add({ kind: 'excerpt', quote: 'Terceiro parágrafo sobre a indemnização.', color: 'azul', note: 'Citar na peça' });
  await add({ kind: 'excerpt', quote: 'Primeiro parágrafo sobre a mora.', color: 'verde' });
  await add({ kind: 'note', note: 'Lembrar de pedir o original' });
  const r = await fetch(`${base}/api/documents/${d.id}/notes.docx?style=apa`);
  assert.equal(r.status, 200);
  const xml = await (await JSZip.loadAsync(Buffer.from(await r.arrayBuffer()))).file('word/document.xml').async('string');
  assert.match(xml, /Alves, R\. \(2018\)/);
  const at = (s) => xml.indexOf(s);
  assert.ok(at('Lembrar de pedir') < at('Primeiro parágrafo') && at('Primeiro parágrafo') < at('Terceiro parágrafo'), 'a nota sem local vem primeiro, depois a ordem do texto');
  assert.match(xml, /parágrafo 1/); assert.match(xml, /parágrafo 3/);
  assert.match(xml, /Citar na peça/);
  const vazio = await ingest('semnotas.txt', 'Documento sem qualquer nota guardada ainda.', { title: 'Sem notas' });
  assert.equal((await j(`/api/documents/${vazio.id}/notes.docx`)).status, 404);
});

test('diplomas: avisa dos revogados que ainda são citados e dos confirmados há mais de 6 meses', async () => {
  const d = await ingest('citacao.txt', 'Nos termos do Decreto-Lei n.º 47344/1966 e da Lei n.º 6/2006, o arrendamento urbano rege-se por regras próprias.', { title: 'Cita diplomas', nature: 'Parecer' });
  const ext = (await j(`/api/documents/${d.id}/links`)).body.external;
  assert.ok(ext.length >= 2, 'os diplomas são reconhecidos');
  assert.deepEqual((await j('/api/stats')).body.diplomaAlerts, { stale: [], revoked: [] });
  await send('PUT', '/api/diploma-checks', { key: ext[0].key, status: 'revogado', note: '' });
  await send('PUT', '/api/diploma-checks', { key: ext[1].key, status: 'em vigor', note: '' });
  let a = (await j('/api/stats')).body.diplomaAlerts;
  assert.deepEqual(a.revoked.map((x) => x.key), [ext[0].key]);
  assert.equal(a.revoked[0].docId, d.id);
  assert.equal(a.stale.length, 0, 'confirmados agora não estão desatualizados');
  store.db.prepare('UPDATE diploma_checks SET checked_at = ? WHERE key = ?').run(new Date(Date.now() - 200 * 864e5).toISOString(), ext[1].key);
  a = (await j('/api/stats')).body.diplomaAlerts;
  assert.deepEqual(a.stale.map((x) => x.key), [ext[1].key]);
  // um documento enviado para a lixeira deixa de contar
  await j('/api/documents/' + d.id, { method: 'DELETE' });
  assert.deepEqual((await j('/api/stats')).body.diplomaAlerts, { stale: [], revoked: [] });
});

test('pesquisa por significado numa coleção; «onde mais aparece» num excerto; explicação em linguagem simples', async () => {
  await send('PUT', '/api/settings', { aiEnabled: true, aiUrl: fakeUrl, aiModel: 'fake-chat', aiEmbedModel: 'fake-embed' });
  const renda = 'O arrendatário deve pagar a renda ao senhorio no prazo fixado e o contrato de arrendamento cessa por resolução. ';
  const a = await ingest('col-a.txt', renda.repeat(8), { title: 'Arrendamento na coleção' });
  const b = await ingest('col-b.txt', 'A seguradora indemniza o segurado pelos danos do veículo automóvel após o sinistro rodoviário. '.repeat(8), { title: 'Seguro automóvel' });
  const c = await ingest('col-c.txt', renda.repeat(8) + 'Fora de qualquer coleção.', { title: 'Arrendamento fora da coleção' });
  const col = (await send('POST', '/api/collections', { name: 'Processo do senhorio' })).body;
  await send('POST', '/api/bulk', { ids: [a.id, b.id], action: 'addToCollection', value: col.id });
  await send('POST', '/api/semantic/index', {});
  assert.ok(await wait(async () => { const s = (await j('/api/semantic/status')).body; return !s.job.running && s.indexed >= 3 ? s : null; }, 200), 'o índice termina');

  const q = encodeURIComponent('arrendatário renda senhorio');
  const todos = (await j('/api/semantic/search?q=' + q)).body.results.map((d) => d.id);
  assert.ok(todos.includes(a.id) && todos.includes(c.id), 'sem filtro aparecem os dois');
  const so = await j(`/api/semantic/search?q=${q}&collection=${col.id}`);
  assert.equal(so.status, 200);
  assert.equal(so.body.collection, col.id);
  assert.ok(so.body.results.every((d) => [a.id, b.id].includes(d.id)), 'só documentos da coleção');
  assert.ok(so.body.results.some((d) => d.id === a.id));
  assert.equal((await j(`/api/semantic/search?q=${q}&collection=99999`)).status, 404);
  assert.equal((await j(`/api/semantic/search?q=${q}&collection=abc`)).status, 404);
  // várias coleções e «tudo menos estas»
  const col2 = (await send('POST', '/api/collections', { name: 'Processo da seguradora' })).body;
  await send('POST', '/api/bulk', { ids: [c.id], action: 'addToCollection', value: col2.id });
  const duas = await j(`/api/semantic/search?q=${q}&collection=${col.id},${col2.id}`);
  assert.deepEqual(duas.body.collections, [col.id, col2.id]);
  assert.ok(duas.body.results.some((d) => d.id === a.id) && duas.body.results.some((d) => d.id === c.id), 'a união das duas coleções');
  const menos = await j(`/api/semantic/search?q=${q}&collection=${col.id}&collectionMode=except`);
  assert.equal(menos.body.except, true);
  assert.ok(menos.body.results.some((d) => d.id === c.id) && menos.body.results.every((d) => ![a.id, b.id].includes(d.id)), 'tudo menos a coleção');
  assert.equal((await j(`/api/semantic/search?q=${q}&collection=${col.id},99999`)).status, 404);
  // pesquisa por significado guardada: aparece na lista e não conta «novos» (que só existem nas pesquisas por palavras)
  const gs = await send('POST', '/api/saved-searches', { name: 'Renda por significado', route: '/search', query: `modo=sentido&q=${q}&colecao=${col.id}` });
  assert.equal(gs.status, 201);
  const lista = (await j('/api/saved-searches')).body.find((s) => s.id === gs.body.id);
  assert.equal(lista.news, 0);
  await send('DELETE', `/api/saved-searches/${gs.body.id}`);

  const ex = (await send('POST', `/api/documents/${a.id}/annotations`, { kind: 'excerpt', quote: 'O arrendatário deve pagar a renda ao senhorio no prazo fixado', page: 0 })).body;
  const sim = await j(`/api/annotations/${ex.id}/similar`);
  assert.equal(sim.status, 200);
  assert.ok(sim.body.words.some((x) => x.docId === c.id), 'por palavras: o documento parecido, fora da coleção');
  assert.ok(sim.body.words.every((x) => x.docId !== a.id), 'nunca o próprio documento');
  assert.match(sim.body.words.find((x) => x.docId === c.id).phrase, /arrendatário deve pagar a renda/, 'a frase a assinalar vem com o resultado');
  assert.ok(sim.body.sense.some((x) => x.docId === c.id), 'por significado: o mesmo');
  assert.ok(sim.body.sense.every((x) => x.docId !== a.id && x.docId !== b.id), 'o seguro não é parecido');
  assert.equal((await j('/api/annotations/99999/similar')).status, 404);
  const nota = (await send('POST', `/api/documents/${a.id}/annotations`, { kind: 'note', note: 'só uma nota' })).body;
  assert.equal((await j(`/api/annotations/${nota.id}/similar`)).status, 404, 'notas não têm «onde mais aparece»');
  await send('PUT', '/api/settings', { aiEmbedModel: '' });
  assert.equal((await j(`/api/annotations/${ex.id}/similar`)).body.sense, null, 'sem pesquisa por significado só vêm as palavras');
  await send('PUT', '/api/settings', { aiEmbedModel: 'fake-embed' });

  chatReply = 'Em palavras simples: o inquilino tem de pagar a renda a tempo.';
  const simples = await send('POST', `/api/documents/${a.id}/ai`, { task: 'simples' });
  assert.equal(simples.status, 200);
  assert.match(simples.body.answer, /palavras simples/);
  assert.ok(Array.isArray(simples.body.support), 'a explicação traz as passagens para conferir');
  assert.equal((await send('POST', `/api/documents/${a.id}/ai`, { task: 'pergunta', question: 'Quando cessa?' })).body.support, undefined, 'as perguntas não levam');
  chatReply = {};
});

test('frase a assinalar e fontes da explicação: a passagem mais parecida e o aviso do que não tem apoio', async () => {
  const { bestPhrase } = await import('../src/util.js');
  const { supportOf } = await import('../src/ai.js');
  const texto = 'Introdução ao tema.\nO arrendatário deve pagar a renda ao senhorio no prazo fixado pelo contrato de arrendamento.\nOutra linha sem relação.';
  assert.equal(bestPhrase(texto, 'a renda do arrendatário ao senhorio', 8), 'O arrendatário deve pagar a renda ao senhorio', 'sequência de palavras seguidas, numa só linha');
  assert.equal(bestPhrase(texto, 'seguradora indemniza o segurado'), '');
  assert.equal(bestPhrase('', 'qualquer coisa'), '');

  const pages = ['O arrendatário deve pagar a renda ao senhorio no prazo fixado pelo contrato. A mora do devedor obriga a indemnizar o credor.', 'O contrato cessa por caducidade, revogação ou resolução fundamentada.'];
  const s = supportOf('O inquilino tem de pagar a renda ao senhorio no prazo do contrato. O Supremo Tribunal apoia esta ideia noutros países. Curto.', pages, true);
  assert.equal(s.length, 2, 'as frases curtas demais ficam de fora');
  assert.equal(s[0].supported, true);
  assert.equal(s[0].page, 1);
  assert.match(s[0].passage, /arrendatário deve pagar a renda/);
  assert.equal(s[1].supported, false, 'sem passagem parecida vem assinalada');
  assert.deepEqual(supportOf('Texto qualquer sobre nada em concreto aqui.', [], true).map((x) => x.supported), [false], 'sem texto no documento nada tem apoio');
});
