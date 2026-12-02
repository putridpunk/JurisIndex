import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-'));
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(
  () =>
    new Promise((r) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${server.address().port}`;
        r();
      });
    }),
);
after(async () => { server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(process.env.JURIS_DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => {
  const r = await fetch(base + url, opts);
  return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) };
};
const form = (files) => {
  const f = new FormData();
  for (const [name, buf] of files) f.append('files', new Blob([buf]), name);
  return f;
};
const sample = (n) => fs.readFileSync(path.join('samples', n));
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const s = async (qs) => (await j('/api/search?' + new URLSearchParams(qs))).body;

async function ingest(name, override = {}) {
  const up = await j('/api/uploads', { method: 'POST', body: form([[name, sample(name)]]) });
  const u = up.body[0];
  assert.ok(!u.error, u.error);
  const r = await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, ...override });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { doc: r.body, upload: u };
}

test('análise sugere metadados de PDF, DOCX, TXT', async () => {
  const names = ['artigo-responsabilidade-civil.pdf', 'parecer-rgpd-trabalho.docx', 'decreto-lei-exemplo.txt', 'acordao-stj.pdf'];
  const up = await j('/api/uploads', { method: 'POST', body: form(names.map((n) => [n, sample(n)])) });
  const [pdf, docx, txt, ac] = up.body;
  assert.match(pdf.suggestions.title, /Responsabilidade Civil/);
  assert.equal(pdf.suggestions.author, 'Maria Helena Antunes');
  assert.equal(pdf.suggestions.nature, 'Artigo científico');
  assert.ok(pdf.suggestions.keywords.includes('presunção de culpa'));
  assert.equal(docx.suggestions.nature, 'Parecer');
  assert.equal(docx.suggestions.author, ''); // «Ricardo Matos» só consta do ficheiro: é quem o guardou, não o autor
  assert.equal(docx.suggestions.savedBy, 'Ricardo Matos');
  assert.equal(docx.suggestions.date, '2022-05-05');
  assert.equal(txt.suggestions.nature, 'Legislação');
  assert.equal(ac.suggestions.nature, 'Jurisprudência');
  assert.equal(ac.suggestions.date, '2021-03-14');
  for (const u of up.body) await j('/api/uploads/' + u.uploadId, { method: 'DELETE' });
});

test('rejeita formatos inválidos e ficheiros falsificados', async () => {
  const up = await j('/api/uploads', {
    method: 'POST',
    body: form([
      ['malware.exe', Buffer.from('MZ....')],
      ['falso.pdf', Buffer.from('isto não é um pdf')],
      ['vazio.txt', Buffer.alloc(0)],
      ['binario.txt', Buffer.from([1, 2, 0, 3])],
    ]),
  });
  assert.equal(up.body.length, 4);
  for (const r of up.body) assert.ok(r.error, r.fileName);
});

test('ciclo completo: pesquisa, filtros, edição, substituição, eliminação', async () => {
  const a = await ingest('artigo-responsabilidade-civil.pdf', { tags: 'civil, ia', category: 'Direito Civil' });
  const b = await ingest('parecer-rgpd-trabalho.docx', { category: 'Direito do Trabalho' });
  const c = await ingest('decreto-lei-exemplo.txt');
  const d = await ingest('acordao-stj.pdf');

  // conteúdo integral, sem acentos / caixa diferente
  let r = await s({ content: 'CLAUSULA PENAL' });
  assert.deepEqual(r.results.map((x) => x.id), [d.doc.id]);
  assert.match(r.results[0].snippet, /<mark>/);
  r = await s({ q: 'videovigilancia' });
  assert.deepEqual(r.results.map((x) => x.id), [b.doc.id]);
  r = await s({ q: 'responsabilidade' });
  assert.equal(r.results[0].id, a.doc.id);
  // campo autor + combinação
  assert.equal((await s({ author: 'antunes', nature: 'artigo' })).total, 1);
  assert.equal((await s({ author: 'antunes', nature: 'parecer' })).total, 0);
  // filtros
  assert.equal((await s({ natureIs: 'Parecer' })).total, 1);
  assert.deepEqual((await s({ tagIs: 'IA' })).results.map((x) => x.id), [a.doc.id]);
  assert.equal((await s({ category: 'direito do trabalho' })).total, 1);
  assert.equal((await s({ keywordIs: 'RGPD' })).total, 1);
  assert.deepEqual((await s({ from: '2022', to: '2022' })).results.map((x) => x.id), [b.doc.id]);
  // sintaxe FTS maliciosa não rebenta
  assert.ok(Array.isArray((await s({ q: '"unbalanced AND ( OR *' })).results));
  // ordenação
  const titles = (await s({ sort: 'title', order: 'asc' })).results.map((x) => x.title.toLowerCase());
  assert.deepEqual(titles, [...titles].sort());

  // editar metadados reflete-se na pesquisa e mantém o conteúdo indexado
  const u = await send('PUT', `/api/documents/${c.doc.id}`, { ...c.doc, title: 'Código Civil Português', keywords: ['codificação', 'obrigações'] });
  assert.equal(u.body.title, 'Código Civil Português');
  assert.equal((await s({ title: 'codigo civil' })).total, 1);
  assert.equal((await s({ keywords: 'CODIFICACAO' })).total, 1);
  assert.equal((await s({ content: 'obrigações e contratos' })).total, 1);

  // validação
  assert.equal((await send('PUT', `/api/documents/${c.doc.id}`, { ...c.doc, title: '' })).status, 400);
  assert.equal((await send('PUT', `/api/documents/${c.doc.id}`, { ...c.doc, date: '31/12/2020' })).status, 400);

  // ficheiro original e pré-visualização
  let f = await fetch(`${base}/api/documents/${a.doc.id}/file`);
  assert.equal(f.headers.get('content-type'), 'application/pdf');
  assert.equal((await f.arrayBuffer()).byteLength, sample('artigo-responsabilidade-civil.pdf').length);
  f = await fetch(`${base}/api/documents/${b.doc.id}/preview`);
  assert.match(await f.text(), /videovigilância/);
  assert.match(f.headers.get('content-security-policy'), /sandbox/);

  // substituir ficheiro: conteúdo antigo deixa de ser pesquisável
  const fd = new FormData();
  fd.append('file', new Blob([sample('decreto-lei-exemplo.txt')]), 'novo.txt');
  const rep = await j(`/api/documents/${d.doc.id}/file`, { method: 'POST', body: fd });
  assert.equal(rep.status, 200, JSON.stringify(rep.body));
  assert.equal((await s({ content: 'clausula penal' })).total, 0);
  assert.equal((await j(`/api/documents/${d.doc.id}`)).body.ext, 'txt');

  // duplicado detetado
  const dup = await j('/api/uploads', { method: 'POST', body: form([['x.txt', sample('decreto-lei-exemplo.txt')]]) });
  assert.ok(dup.body[0].duplicate);
  await j('/api/uploads/' + dup.body[0].uploadId, { method: 'DELETE' });

  // stats / facets
  const st = (await j('/api/stats')).body;
  assert.equal(st.total, 4);
  assert.ok(st.byNature.length >= 3);
  assert.ok((await j('/api/facets')).body.authors.some((x) => x.value === 'Maria Helena Antunes'));

  // eliminar envia para a lixeira (fora de listas e pesquisas, ficheiro mantido); restaurar e eliminar de vez
  const dir = path.join(process.env.JURIS_DATA, 'files');
  const n = fs.readdirSync(dir).length;
  assert.equal((await j(`/api/documents/${b.doc.id}`, { method: 'DELETE' })).status, 204);
  assert.equal(fs.readdirSync(dir).length, n);
  assert.equal((await s({ q: 'videovigilancia' })).total, 0);
  assert.ok((await j('/api/trash')).body.documents.some((x) => x.id === b.doc.id));
  assert.equal((await send('POST', '/api/trash/restore', { ids: [b.doc.id] })).body.updated, 1);
  assert.equal((await s({ q: 'videovigilancia' })).total, 1);
  await j(`/api/documents/${b.doc.id}`, { method: 'DELETE' });
  assert.equal((await send('POST', '/api/trash/purge', { ids: [b.doc.id] })).body.updated, 1);
  assert.equal(fs.readdirSync(dir).length, n - 1);
  assert.equal((await j(`/api/documents/${b.doc.id}`)).status, 404);
});

test('favoritos, acessos recentes, relacionados, histórico, termos, lote e exportação', async () => {
  const a = await ingest('artigo-responsabilidade-civil.pdf', { keywords: ['responsabilidade civil', 'ia'], category: 'Civil' });
  const b = await ingest('acordao-stj.pdf', { keywords: ['Responsabilidade Civil'], category: 'civil', author: 'Maria Helena Antunes' });
  const c = await ingest('decreto-lei-exemplo.txt', { keywords: ['legislação'], category: 'Outro' });

  // acessos recentes e favoritos
  await j(`/api/documents/${b.doc.id}`);
  assert.equal((await send('PUT', `/api/documents/${a.doc.id}/favorite`, { favorite: true })).body.favorite, true);
  let st = (await j('/api/stats')).body;
  assert.equal(st.recentlyAccessed[0].id, b.doc.id);
  assert.deepEqual(st.favorites.map((x) => x.id), [a.doc.id]);
  assert.deepEqual((await s({ favorite: '1' })).results.map((x) => x.id), [a.doc.id]);

  // relacionados: palavra-chave e categoria partilhadas (sem acentos/caixa), nunca o próprio nem não relacionados
  const rel = (await j(`/api/documents/${a.doc.id}/related`)).body;
  assert.equal(rel[0].id, b.doc.id);
  assert.ok(!rel.some((x) => x.id === a.doc.id || x.id === c.doc.id));
  assert.ok(rel[0].shared.keywords.length && rel[0].shared.authors.length);

  // histórico
  await send('POST', '/api/history', { q: 'cláusula penal' });
  await send('POST', '/api/history', { q: 'rgpd' });
  await send('POST', '/api/history', { q: 'Cláusula Penal' });
  assert.deepEqual((await j('/api/history')).body, ['Cláusula Penal', 'rgpd']);
  await j('/api/history', { method: 'DELETE' });
  assert.deepEqual((await j('/api/history')).body, []);

  // renomear / fundir palavra-chave mantém pesquisa coerente
  const rn = await send('POST', '/api/terms/rename', { kind: 'keyword', from: 'ia', to: 'inteligência artificial' });
  assert.equal(rn.body.updated, 1);
  assert.ok((await s({ keywords: 'inteligencia artificial' })).results.some((x) => x.id === a.doc.id));
  assert.equal((await send('POST', '/api/terms/rename', { kind: 'keyword', from: 'ia', to: '' })).status, 400);
  const cats = (await j('/api/terms?kind=category')).body;
  assert.equal(cats.find((x) => x.value.toLowerCase() === 'civil').n, 2);
  await send('POST', '/api/terms/rename', { kind: 'category', from: 'Outro', to: 'Legislação geral' });
  assert.equal((await s({ category: 'legislação geral' })).total, 1);
  assert.equal((await send('POST', '/api/terms/delete', { kind: 'keyword', term: 'legislação' })).body.updated, 1);

  // lote
  const ids = [a.doc.id, b.doc.id, c.doc.id];
  assert.equal((await send('POST', '/api/bulk', { ids, action: 'addTag', value: 'revisto' })).body.updated, 3);
  assert.equal((await s({ tagIs: 'revisto' })).total, 3);
  assert.equal((await send('POST', '/api/bulk', { ids: [b.doc.id], action: 'setCategory', value: 'Penal' })).body.updated, 1);
  assert.equal((await send('POST', '/api/bulk', { ids: [], action: 'delete' })).status, 400);
  assert.equal((await send('POST', '/api/bulk', { ids, action: 'xpto' })).status, 400);

  // exportação
  const csv = await (await fetch(`${base}/api/export?format=csv&ids=${a.doc.id}`)).text();
  assert.match(csv, /Responsabilidade Civil/);
  const bib = await (await fetch(`${base}/api/export?format=bibtex&ids=${a.doc.id}`)).text();
  assert.match(bib, /^@article\{antunes2023_\d+,/);
  const ris = await (await fetch(`${base}/api/export?format=ris&natureIs=Jurisprudência`)).text();
  assert.match(ris, /TY {2}- CASE/);
  assert.equal((await fetch(`${base}/api/export?format=pdf`)).status, 400);

  // pré-visualização de carregamento pendente
  const up = (await j('/api/uploads', { method: 'POST', body: form([['p.txt', sample('decreto-lei-exemplo.txt')]]) })).body[0];
  assert.match(await (await fetch(`${base}/api/uploads/${up.uploadId}/preview`)).text(), /Código Civil/);

  // eliminar em lote apaga ficheiros
  assert.equal((await send('POST', '/api/bulk', { ids: [c.doc.id], action: 'delete' })).body.updated, 1);
  assert.ok((await j(`/api/documents/${c.doc.id}`)).body.deletedAt);
  assert.ok(!(await s({ q: 'Código Civil' })).results.some((x) => x.id === c.doc.id));
});

test('importação de pasta: guarda de imediato, ignora duplicados, usa pasta como categoria e etiqueta', async () => {
  const fd = new FormData();
  const add = (name, buf, rel) => { fd.append('files', new Blob([buf]), name); fd.append('paths', rel); };
  add('novo-a.txt', 'Contrato de arrendamento urbano\nAutor: Rui Lopes\nPalavras-chave: arrendamento; renda\n2018', 'Arrendamento/Civil/novo-a.txt');
  add('novo-a-copia.txt', 'Contrato de arrendamento urbano\nAutor: Rui Lopes\nPalavras-chave: arrendamento; renda\n2018', 'Arrendamento/Civil/novo-a-copia.txt');
  add('falso.pdf', 'não é pdf', 'Arrendamento/falso.pdf');
  add('b.txt', 'Texto sem metadados relevantes sobre fiscalidade internacional e preços de transferência.', 'b.txt');
  fd.append('folderCategory', '1');
  fd.append('tag', 'Por rever');
  const r = (await j('/api/import', { method: 'POST', body: fd })).body;
  assert.deepEqual(r.map((x) => x.status), ['imported', 'duplicate', 'error', 'imported']);
  assert.ok(r[2].error);
  const docA = (await j(`/api/documents/${r[0].id}`)).body;
  assert.equal(docA.category, 'Civil');
  assert.deepEqual(docA.tags, ['Por rever']);
  assert.equal(docA.author, 'Rui Lopes');
  assert.equal((await j(`/api/documents/${r[3].id}`)).body.category, '');
  assert.equal((await s({ tagIs: 'por rever' })).total, 2);
  assert.equal((await s({ content: 'arrendamento urbano' })).total, 1);
  assert.equal((await j('/api/import', { method: 'POST', body: new FormData() })).status, 400);
});
