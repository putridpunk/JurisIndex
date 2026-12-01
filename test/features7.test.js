import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-f7-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
const store = await import('../src/db.js');
const { detectOutcome, detectQuestion, detectSummary, detectNorms, dispositive } = await import('../src/decision-suggest.js');
const { parseCsv } = await import('../src/csv.js');
const { signature, similarity, toHex, fromHex, findPairs } = await import('../src/near.js');
let server, base;
before(() => new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: r.status === 204 ? null : await r.json().catch(() => null) }; };
const send = (m, url, body) => j(url, { method: m, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function ingestText(name, text, extra = {}) {
  const f = new FormData();
  f.append('files', new Blob([Buffer.from(text, 'utf8')]), name);
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  return (await send('POST', '/api/documents', { uploadId: u.uploadId, ...u.suggestions, ...extra })).body;
}

const ACORDAO = `ACÓRDÃO\nSumário:\nI – A cláusula penal manifestamente excessiva pode ser reduzida equitativamente.\nII – A redução opera oficiosamente.\n\nA questão a decidir é saber se a cláusula penal pode ser reduzida pelo tribunal. Nos termos dos artigos 810.º e 812.º do Código Civil e do art. 483.º do Código Civil, a cláusula é excessiva.\n\nPelo exposto, acordam em negar provimento ao recurso e confirmar a sentença.`;

test('sugestão de decisão: sentido, questão, sumário e normas', () => {
  assert.equal(detectOutcome(ACORDAO), 'Não provido');
  const casos = [['Pelo exposto, julga-se a ação parcialmente procedente.', 'Parcialmente procedente'], ['Termos em que se julga improcedente a ação e se absolve o réu.', 'Improcedente'],
    ['Acordam em conceder provimento ao recurso.', 'Provido'], ['Revoga-se a decisão recorrida.', 'Revogada'], ['Julga-se procedente a ação.', 'Procedente'], ['Nada de especial.', '']];
  for (const [t, o] of casos) assert.equal(detectOutcome(t), o, t);
  assert.equal(detectQuestion(ACORDAO), 'saber se a cláusula penal pode ser reduzida pelo tribunal.');
  assert.equal(detectSummary(ACORDAO), 'I – A cláusula penal manifestamente excessiva pode ser reduzida equitativamente. II – A redução opera oficiosamente.');
  assert.match(detectNorms(ACORDAO), /arts\.? .*810.*812.*483.* do Código Civil/);
  assert.ok(dispositive('a'.repeat(20000) + ' Pelo exposto: negam provimento.').length < 100, 'só lê a parte final');
});

test('sugestão de decisão: rota devolve palpites e nunca grava sozinha', async () => {
  const d = await ingestText('ac.txt', ACORDAO, { title: 'Acórdão sobre cláusula penal', nature: 'Jurisprudência' });
  const s = (await j(`/api/documents/${d.id}/decision/suggest`)).body;
  assert.equal(s.outcome, 'Não provido');
  assert.ok(s.question.startsWith('saber se'));
  assert.equal((await j(`/api/documents/${d.id}/decision`)).body, null, 'só se grava quando a pessoa confirma');
  assert.equal((await j('/api/documents/99999/decision/suggest')).status, 404);
});

test('CSV: aspas, quebras de linha, separadores e BOM', () => {
  assert.deepEqual(parseCsv('﻿"A";"B"\r\n"x; y";"linha1\nlinha2"\r\n"a""b";c\r\n'), [['A', 'B'], ['x; y', 'linha1\nlinha2'], ['a"b', 'c']]);
  assert.deepEqual(parseCsv('a,b\n1,2\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a;b\n\n;\n1;2'), [['a', 'b'], ['1', '2']], 'ignora linhas vazias');
});

test('importar fichas de decisão de um .csv: liga pelo título, avisa o que não bate e não substitui sem pedir', async () => {
  const a = await ingestText('i1.txt', 'Texto do primeiro acórdão para importar uma ficha de decisão por folha de cálculo.', { title: 'Acórdão Um' });
  const b = await ingestText('i2.txt', 'Texto do segundo acórdão para importar uma ficha de decisão por folha de cálculo.', { title: 'Acórdão Dois' });
  await ingestText('i3.txt', 'Texto do terceiro, com o mesmo título do quarto, para testar a ambiguidade na ligação.', { title: 'Repetido' });
  await ingestText('i4.txt', 'Texto do quarto documento, que tem um título igual ao do terceiro documento aqui presente.', { title: 'Repetido' });
  await send('PUT', `/api/documents/${b.id}/decision`, { question: 'Ficha antiga', outcome: 'Anulada' });
  const csv = ['Documento;Questão;Decisão;Fundamento;Normas',
    '"acórdão um";"Questão 1";"procedente";"Fundamento 1";"art. 1.º"',
    `"Acórdão Dois";"Questão 2 nova";"Improcedente";"Fundamento 2";""`,
    '"Repetido";"Q";"Provido";"";""', '"Não existe";"Q";"Provido";"";""',
    '"Acórdão Um";"Q";"Talvez";"";""', "\"'=SOMA(1)\";\"Q\";\"Provido\";\"\";\"\""].join('\r\n');
  const pv = await fetch(base + '/api/decisions/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '﻿' + csv });
  const prev = await pv.json();
  assert.deepEqual(prev.rows.map((r) => r.status === 'ok'), [true, true, false, false, true, false]);
  assert.equal(prev.rows[0].docId, a.id, 'o título liga-se sem maiúsculas nem acentos');
  assert.equal(prev.rows[1].existing, true);
  assert.match(prev.rows[2].status, /vários documentos/);
  assert.match(prev.rows[3].status, /sem correspondência/);
  assert.equal(prev.rows[4].outcome, '', 'decisão desconhecida fica em branco');
  assert.match(prev.rows[4].warning, /desconhecida/);

  const items = prev.rows.filter((r) => r.docId && r.status === 'ok');
  const r1 = (await send('POST', '/api/decisions/import', { rows: items })).body;
  assert.deepEqual([r1.saved, r1.skipped], [1, 2], 'a ficha antiga de «Dois» e a repetida de «Um» ficam como estão');
  assert.equal((await j(`/api/documents/${b.id}/decision`)).body.question, 'Ficha antiga');
  const r2 = (await send('POST', '/api/decisions/import', { rows: items, overwrite: true })).body;
  assert.equal(r2.saved, 3);
  assert.equal((await j(`/api/documents/${b.id}/decision`)).body.question, 'Questão 2 nova');
  assert.equal((await j(`/api/documents/${a.id}/decision`)).body.question, 'Q', 'com duas linhas para o mesmo documento, vale a última');
  // ficheiros sem as colunas certas
  const bad = await fetch(base + '/api/decisions/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'Coluna;Outra\n1;2' });
  assert.equal(bad.status, 422);
  // o ficheiro exportado pela própria aplicação volta a importar-se
  const exported = await (await fetch(base + '/api/decisions.csv')).text();
  const again = await (await fetch(base + '/api/decisions/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: exported })).json();
  assert.ok(again.rows.length >= 2 && again.rows.every((r) => r.status === 'ok'));
});

test('lembrete «voltar a ver»: guarda-se como prazo e aparece no painel na data', async () => {
  const d = await ingestText('lem.txt', 'Documento para lembrar de voltar a ver mais tarde, com texto suficiente para a ficha.', { title: 'Para rever' });
  const hoje = new Date().toISOString().slice(0, 10);
  const r = await send('POST', '/api/deadlines', { title: 'Voltar a ver: Para rever', date: hoje, kind: 'voltar a ver', docId: d.id, remindDays: 0 });
  assert.equal(r.status, 201);
  const due = (await j('/api/deadlines/due')).body.find((x) => x.docId === d.id);
  assert.equal(due.kind, 'voltar a ver');
  assert.equal(due.today, true);
  const ics = await (await fetch(base + '/api/deadlines.ics')).text();
  assert.ok(ics.includes('voltar a ver: Voltar a ver: Para rever'));
});

test('documentos muito parecidos: assinaturas, pares, exatos de fora e análise da biblioteca', async () => {
  const palavras = Array.from({ length: 300 }, (_, i) => `termo${(i * 7) % 83}x${i % 11}`).join(' ');
  const a = signature(palavras), b = signature(palavras.replace('termo0x0 ', 'alterado ')), c = signature(Array.from({ length: 300 }, (_, i) => `diferente${i}`).join(' '));
  assert.ok(similarity(a, b) > 0.9, 'uma palavra mudada: quase igual');
  assert.equal(similarity(a, c), 0);
  assert.equal(signature('texto curto demais'), null);
  assert.equal(similarity(fromHex(toHex(a)), a), 1);
  assert.deepEqual(findPairs([{ id: 1, sig: a }, { id: 2, sig: b }, { id: 3, sig: c }]).map((p) => [p.a, p.b]), [[1, 2]]);

  const base1 = Array.from({ length: 120 }, (_, i) => `A cláusula ${i} estabelece que o locatário paga a renda ${i % 9} no prazo ${i % 5}.`).join(' ');
  const v1 = await ingestText('contrato-v1.txt', base1, { title: 'Contrato v1' });
  const v2 = await ingestText('contrato-v2.txt', base1.replace('cláusula 3 estabelece', 'cláusula 3 determina'), { title: 'Contrato v2' });
  await ingestText('outro.txt', Array.from({ length: 120 }, (_, i) => `Parecer ${i} sobre protecção de dados pessoais no trabalho ${i % 7} e ${i % 3}.`).join(' '), { title: 'Parecer sem relação' });
  assert.ok((await send('POST', '/api/duplicates/near/scan', {})).body.started);
  for (let i = 0; i < 100 && (await j('/api/duplicates/near')).body.scan.running; i++) await new Promise((r) => setTimeout(r, 100));
  const near = (await j('/api/duplicates/near')).body;
  const pair = near.pairs.find((p) => [p.a.id, p.b.id].sort().join() === [v1.id, v2.id].sort().join());
  assert.ok(pair && pair.similarity >= 80, JSON.stringify(near.pairs.map((p) => [p.a.title, p.b.title, p.similarity])));
  assert.ok(!near.pairs.some((p) => [p.a.title, p.b.title].includes('Parecer sem relação')));
  // uma cópia exata não aparece aqui (tem a sua própria lista), mas continua parecida com a outra versão
  const copia = await ingestText('contrato-v1-copia.txt', base1, { title: 'Contrato v1 (cópia exata)' });
  assert.ok((await send('POST', '/api/duplicates/near/scan', {})).body.started);
  for (let i = 0; i < 100 && (await j('/api/duplicates/near')).body.scan.running; i++) await new Promise((r) => setTimeout(r, 100));
  const key = (x, y) => [x, y].sort().join();
  const keys = (await j('/api/duplicates/near')).body.pairs.map((p) => key(p.a.id, p.b.id));
  assert.ok(!keys.includes(key(v1.id, copia.id)), 'cópia exata fica de fora');
  assert.ok(keys.includes(key(v2.id, copia.id)), 'mas continua parecida com a versão alterada');
});

test('corrigir um campo da ficha (edição direta): valida, mantém o resto e regista no histórico', async () => {
  const d = await ingestText('campo.txt', 'Documento para corrigir um só campo da ficha, mantendo as palavras-chave e as etiquetas.', { title: 'Ficha a corrigir', author: 'Rui Pinto', keywords: 'dano; culpa', tags: 'urgente' });
  const patch = (field, value) => j(`/api/documents/${d.id}/field`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ field, value }) });
  const r = await patch('author', 'Ana Costa');
  assert.equal(r.status, 200);
  assert.equal(r.body.author, 'Ana Costa');
  assert.deepEqual(r.body.keywords, ['dano', 'culpa'], 'as palavras-chave ficam como estavam');
  assert.deepEqual(r.body.tags, ['urgente']);
  assert.equal((await patch('date', '2024-03-15')).body.date, '2024-03-15');
  assert.equal((await patch('date', 'ontem')).status, 400, 'data inválida');
  assert.equal((await patch('title', '')).status, 400, 'o título não pode ficar vazio');
  assert.equal((await patch('sha256', 'x')).status, 400, 'só os campos permitidos');
  assert.equal((await j('/api/documents/99999/field', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ field: 'author', value: 'x' }) })).status, 404);
  const hist = (await j(`/api/documents/${d.id}/history`)).body;
  assert.ok(hist.some((h) => h.field === 'Autor' && h.new === 'Ana Costa' && h.old === 'Rui Pinto'), JSON.stringify(hist.slice(0, 3)));
});
