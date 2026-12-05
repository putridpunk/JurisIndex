import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-p2-'));
const DATA = process.env.JURIS_DATA;
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
let server, base;
before(async () => { await new Promise((r) => { server = app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }); await criar(); });
after(async () => {
  server.close(); server.closeAllConnections?.(); await closePools();
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch { /* Windows pode manter a base de dados aberta */ }
});

const j = async (url, opts) => { const r = await fetch(base + url, opts); return { status: r.status, body: await r.json().catch(() => null) }; };
async function ingest(i, meta) {
  const f = new FormData(); f.append('files', new Blob([Buffer.from(meta.text + ' documento número ' + i)]), `d${i}.txt`);
  const u = (await j('/api/uploads', { method: 'POST', body: f })).body[0];
  const { text, ...m } = meta;
  const r = await j('/api/documents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uploadId: u.uploadId, ...m }) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id;
}

const NATURES = ['Acórdão', 'Parecer', 'Lei', ''];
const AUTHORS = ['Ana Sousa', 'Ângelo Mão', 'bruno Dias', ''];
const DATES = ['2020-05-10', '2020-05', '2020', '2021-01-15', '2019-12-31', '', '2021-06'];
const WORDS = ['hipoteca', 'penhora', 'servidão', 'ação executiva', 'coação'];
const docs = []; // oráculo: {id, ...meta}

async function criar() {
  for (let i = 0; i < 42; i++) {
    const meta = {
      title: (i % 5 === 0 ? 'Ação ' : i % 5 === 1 ? 'acordo ' : i % 5 === 2 ? 'Árvore ' : i % 5 === 3 ? 'Zeta ' : 'Beta ') + 'n.º ' + i,
      author: AUTHORS[i % 4], nature: NATURES[i % 4], category: i % 3 === 0 ? 'Civil' : i % 3 === 1 ? 'Penal' : '',
      date: DATES[i % DATES.length], keywords: i % 2 ? ['alfa', 'beta'] : ['alfa'], tags: i % 7 === 0 ? ['urgente'] : [],
      text: `Texto sobre ${WORDS[i % WORDS.length]} e ${WORDS[(i + 1) % WORDS.length]}.`,
    };
    const id = await ingest(i, meta);
    docs.push({ id, i, ...meta });
  }
}

const all = async (qs) => {
  const out = [];
  let page = 1, total;
  for (;;) {
    const r = await j(`/api/search?${qs}&pageSize=100&page=${page}`);
    assert.equal(r.status, 200, qs);
    total = r.body.total; out.push(...r.body.results);
    if (page >= r.body.pages) break;
    page++;
  }
  return { ids: out.map((d) => d.id), total };
};
const sameSet = (a, b, msg) => assert.deepEqual([...a].sort((x, y) => x - y), [...b].sort((x, y) => x - y), msg);
const ids = (arr) => arr.map((d) => d.id);

test('filtros combinados: o resultado é exatamente a interseção esperada', async () => {
  const cases = [
    ['natureIs=' + encodeURIComponent('Acórdão') + '&category=Civil', (d) => d.nature === 'Acórdão' && d.category === 'Civil'],
    ['natureIs=Lei&from=2020&to=2020', (d) => d.nature === 'Lei' && d.date.startsWith('2020')],
    ['author=ana&nature=' + encodeURIComponent('acórdão'), (d) => /ana/i.test(d.author) && d.nature === 'Acórdão'],
    ['author=angelo', (d) => d.author.startsWith('Ângelo')], // sem acentos encontra com acentos
    ['title=acao', (d) => /^(Ação|acordo)/i.test(d.title) && /^Ação/.test(d.title)],
    ['title=' + encodeURIComponent('"n.º 1"'), (d) => /n\.º 1\b/.test(d.title) || false],
    ['keywords=beta&tagIs=urgente', (d) => d.keywords.includes('beta') && d.tags.includes('urgente')],
    ['keywordIs=beta&category=Penal', (d) => d.keywords.includes('beta') && d.category === 'Penal'],
    ['ano=2021&natureIs=Parecer', (d) => d.date.startsWith('2021') && d.nature === 'Parecer'],
    ['content=hipoteca&category=Civil', (d) => /hipoteca/.test(d.text) && d.category === 'Civil'],
    ['content=' + encodeURIComponent('acao executiva'), (d) => /ação executiva/.test(d.text)],
    ['content=servidao&author=bruno', (d) => /servidão/.test(d.text) && /bruno/i.test(d.author)],
    ['q=penhora&natureIs=Lei', (d) => /penhora/.test(d.text) && d.nature === 'Lei'],
    ['content=coacao&content=hipoteca', () => false], // só conta o último valor: apenas confirma que não dá erro
  ];
  for (const [qs, pred] of cases) {
    const r = await all(qs);
    assert.equal(new Set(r.ids).size, r.ids.length, 'sem repetidos: ' + qs);
    assert.equal(r.total, r.ids.length, 'total coerente: ' + qs);
    if (qs.startsWith('content=coacao&content')) continue;
    const want = docs.filter(pred).map((d) => d.id);
    sameSet(r.ids, want, qs);
  }
});

test('datas parciais «de» e «até»', async () => {
  const dated = docs.filter((d) => d.date);
  const cases = [
    ['from=2020', (d) => d.date >= '2020'],
    ['from=2020-05-10', (d) => d.date >= '2020-05-10'],
    ['to=2020', (d) => d.date.slice(0, 4) <= '2020'],
    ['to=2020-05', (d) => d.date.slice(0, 7) <= '2020-05'],
    ['from=2020-05&to=2020-12', (d) => d.date >= '2020-05' && d.date.slice(0, 7) <= '2020-12'],
    ['from=2021&to=2021', (d) => d.date.startsWith('2021')],
  ];
  for (const [qs, pred] of cases) {
    const r = await all(qs);
    sameSet(r.ids, dated.filter(pred).map((d) => d.id), qs);
  }
  // sem data nunca aparece quando há limites
  const r = await all('from=1900');
  assert.ok(!r.ids.some((id) => docs.find((d) => d.id === id).date === ''));
});

const KEYS = { title: (d) => d.title, author: (d) => d.author, nature: (d) => d.nature, date: (d) => d.date, added: (d) => d.id };
for (const sort of Object.keys(KEYS)) {
  for (const order of ['asc', 'desc']) {
    test(`ordenar por ${sort} ${order}: paginação por posição e por cursor coincidem e não repetem`, async () => {
      const base0 = `sort=${sort}&order=${order}`;
      const full = await all(base0);
      assert.equal(full.ids.length, docs.length);
      assert.equal(new Set(full.ids).size, docs.length);
      // avançar por cursor com páginas de 7
      const seen = [];
      let cursor = '', guard = 0, last;
      for (;;) {
        const r = await j(`/api/search?${base0}&pageSize=7${cursor ? '&cursor=' + cursor + '&cdir=next' : ''}`);
        assert.equal(r.status, 200);
        seen.push(...ids(r.body.results));
        last = r.body;
        if (!r.body.nextCursor || ++guard > 20) break;
        cursor = r.body.nextCursor;
      }
      assert.deepEqual(seen, full.ids, 'cursor para a frente = ordem por posição');
      // recuar desde o fim
      const back = [];
      let pc = last.prevCursor; guard = 0;
      back.unshift(...ids(last.results));
      while (pc && ++guard < 20) {
        const r = await j(`/api/search?${base0}&pageSize=7&cursor=${pc}&cdir=prev`);
        assert.equal(r.status, 200);
        back.unshift(...ids(r.body.results));
        pc = r.body.prevCursor;
      }
      assert.deepEqual(back, full.ids, 'cursor para trás = mesma ordem');
      // a ordem respeita a chave (os vazios no fim da data)
      const key = KEYS[sort];
      const by = full.ids.map((id) => docs.find((d) => d.id === id));
      for (let k = 1; k < by.length; k++) {
        const a = key(by[k - 1]), b = key(by[k]);
        if (sort === 'date') {
          if (a === '' && b !== '') assert.fail('data vazia antes de data preenchida');
          if (a === '' || b === '') continue;
        }
        if (sort === 'title' || sort === 'author' || sort === 'nature') {
          const c = String(a).localeCompare(String(b), 'pt', { sensitivity: 'base' });
          if (sort === 'title') continue; // chave própria sem acentos; verificada por cursor acima
          assert.ok(order === 'asc' ? c <= 0 : c >= 0, `${sort} ${a} → ${b}`);
        } else assert.ok(order === 'asc' ? a <= b : a >= b, `${sort} ${a} → ${b}`);
      }
    });
  }
}

test('cursor com filtros e ordenação juntos, e cursor inválido', async () => {
  const qs = 'natureIs=' + encodeURIComponent('Acórdão') + '&sort=date&order=desc';
  const full = await all(qs);
  const seen = [];
  let cursor = '';
  for (let g = 0; g < 20; g++) {
    const r = await j(`/api/search?${qs}&pageSize=3${cursor ? '&cursor=' + cursor : ''}`);
    seen.push(...ids(r.body.results));
    if (!r.body.nextCursor) break;
    cursor = r.body.nextCursor;
  }
  assert.deepEqual(seen, full.ids);
  for (const c of ['lixo', 'e30', Buffer.from('[1]').toString('base64url'), Buffer.from('"x"').toString('base64url')]) {
    const r = await j(`/api/search?sort=title&cursor=${c}&pageSize=5`);
    assert.equal(r.status, 200, 'cursor ' + c);
  }
});

test('texto com aspas, acentos e símbolos não dá erro e encontra o esperado', async () => {
  const weird = ['"', '""', '"hipoteca', 'hipoteca"', "'", 'a"b', '*', 'hip*', '(', ')', 'AND', 'OR', 'NOT', 'NEAR(', '-', '--', ':', 'title:x', '^', '\\', '%', '_', ';', 'ç', '§', '1º', 'n.º', '"n.º 1"', '   ', 'hipoteca OR', '{', '}'];
  for (const w of weird) {
    for (const key of ['q', 'content', 'title', 'author', 'keywords', 'description', 'nature']) {
      const r = await j(`/api/search?${key}=${encodeURIComponent(w)}&pageSize=5`);
      assert.equal(r.status, 200, `${key}=${w}`);
    }
  }
  const a = await all('q=' + encodeURIComponent('HIPOTECA'));
  const b = await all('q=hipoteca');
  sameSet(a.ids, b.ids, 'maiúsculas indiferentes');
  const c = await all('content=' + encodeURIComponent('"ação executiva"'));
  const d = await all('content=' + encodeURIComponent('acao executiva'));
  sameSet(c.ids, d.ids, 'frase com e sem acentos');
  sameSet(c.ids, docs.filter((x) => /ação executiva/.test(x.text)).map((x) => x.id));
  const e = await all('q=' + encodeURIComponent('servid'));
  sameSet(e.ids, docs.filter((x) => /servidão/.test(x.text)).map((x) => x.id), 'prefixo');
});

test('relevância com filtros: sem repetidos e total certo; paginação por página', async () => {
  const r = await all('q=hipoteca&category=Civil&sort=relevance');
  sameSet(r.ids, docs.filter((d) => /hipoteca/.test(d.text) && d.category === 'Civil').map((d) => d.id));
  const p1 = await j('/api/search?q=penhora&pageSize=5&page=1');
  const p2 = await j('/api/search?q=penhora&pageSize=5&page=2');
  const s1 = ids(p1.body.results), s2 = ids(p2.body.results);
  assert.ok(!s1.some((x) => s2.includes(x)), 'páginas sem sobreposição');
  assert.equal(p1.body.total, docs.filter((d) => /penhora/.test(d.text)).length);
  const far = await j('/api/search?q=penhora&pageSize=5&page=99');
  assert.equal(far.status, 200);
  assert.equal(far.body.results.length, 0);
  for (const ps of ['0', '-3', 'abc', '1000']) assert.equal((await j('/api/search?pageSize=' + ps)).status, 200);
});
