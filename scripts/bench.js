// Teste de carga: gera PDF verdadeiros (várias páginas), importa-os pela API e mede pesquisas.
// Uso: node scripts/bench.js [nºDocumentos=1000] [páginasPorDocumento=10]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import PDFDocument from 'pdfkit';

const N = Number(process.argv[2] || 1000);
const PAGES = Number(process.argv[3] || 10);
process.env.JURIS_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'juris-bench-'));
const { app } = await import('../src/server.js');
const { closePools } = await import('../src/pool.js');
const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${server.address().port}`;

const VOCAB = `responsabilidade contrato obrigação tribunal acórdão cláusula dano culpa nexo causalidade prova processo penal civil trabalho dados proteção
sociedade comercial insolvência herança família propriedade arrendamento prescrição caducidade recurso sentença apelação revista fundamentos pressupostos
indemnização boa-fé abuso direito consumidor garantia nulidade anulabilidade eficácia vinculação mandato representação fiança hipoteca penhor registo
administrativo procedimento recurso contencioso fiscal tributário imposto liquidação execução oposição embargos inibição poder paternal regime bens`.split(/\s+/);
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const words = (n) => Array.from({ length: n }, () => VOCAB[Math.floor(rnd() * VOCAB.length)]).join(' ');
const NATURES = ['Artigo científico', 'Parecer', 'Jurisprudência', 'Legislação', 'Dissertação'];

const pdf = (i) =>
  new Promise((resolve) => {
    const doc = new PDFDocument({ margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.fontSize(16).text(`Estudo ${i}: ${words(5)}`);
    doc.fontSize(10).text(`Autor: Autor ${i % 120}`).text(`Palavras-chave: ${words(3).split(' ').join(', ')}`);
    for (let p = 0; p < PAGES; p++) {
      if (p) doc.addPage();
      doc.fontSize(10).text(words(260), { align: 'justify' });
    }
    if (i % 250 === 0) doc.addPage().text(`Expressão rara de teste ${i} verificada.`);
    doc.end();
  });

const t = (label, t0) => console.log(`${label}: ${(Date.now() - t0).toLocaleString('pt-PT')} ms`);
const get = async (url) => (await fetch(base + url)).json();

console.log(`A gerar ${N} PDF de ${PAGES} páginas…`);
let t0 = Date.now();
const files = [];
for (let i = 0; i < N; i++) files.push([`estudo-${i}.pdf`, await pdf(i)]);
t('geração', t0);
const mb = files.reduce((n, [, b]) => n + b.length, 0) / 1048576;
console.log(`tamanho total: ${mb.toFixed(0)} MB (${(mb / N * 1024).toFixed(0)} KB por PDF)`);

t0 = Date.now();
for (let i = 0; i < files.length; i += 10) {
  const fd = new FormData();
  const batch = files.slice(i, i + 10);
  batch.forEach(([name, buf], k) => { fd.append('files', new Blob([buf]), name); fd.append('paths', `${NATURES[(i + k) % 5]}/${name}`); });
  fd.append('folderCategory', '1');
  const r = await (await fetch(base + '/api/import', { method: 'POST', body: fd })).json();
  if (r.some((x) => x.status !== 'imported')) console.log('falha:', r.filter((x) => x.status !== 'imported')[0]);
}
const imp = Date.now() - t0;
console.log(`importação: ${(imp / 1000).toFixed(1)} s → ${(N / (imp / 1000)).toFixed(1)} documentos/s, ${(N * PAGES / (imp / 1000)).toFixed(0)} páginas/s`);

const st = await get('/api/stats');
console.log(`na biblioteca: ${st.total} documentos`);
const dbSize = fs.statSync(path.join(process.env.JURIS_DATA, 'jurisindex.db')).size / 1048576;
console.log(`base de dados: ${dbSize.toFixed(0)} MB`);

const timed = async (label, url) => {
  const t1 = Date.now();
  const r = await get(url);
  const ms = Date.now() - t1;
  const t2 = Date.now();
  await get(url);
  console.log(`${label.padEnd(48)} ${String(ms).padStart(5)} ms (repetida: ${Date.now() - t2} ms) → ${r.total ?? r.length ?? ''} resultados`);
};
console.log('\nPesquisas (1.ª execução, depois repetida):');
await timed('palavra comum no texto (q=responsabilidade)', '/api/search?q=responsabilidade');
await timed('duas palavras comuns (q=boa-fé abuso)', '/api/search?q=' + encodeURIComponent('abuso direito'));
await timed('frase exata', '/api/search?q=' + encodeURIComponent('"nexo causalidade"'));
await timed('expressão rara (content=rara de teste 250)', '/api/search?content=' + encodeURIComponent('rara de teste 250'));
await timed('só no título/autor (author=autor 7)', '/api/search?author=' + encodeURIComponent('autor 7'));
await timed('palavra + filtro de natureza', '/api/search?q=prescrição&natureIs=Parecer');
await timed('listagem p.1 ordenada por título', '/api/search?sort=title&pageSize=25');
await timed('listagem p.40 (offset grande)', '/api/search?sort=title&pageSize=25&page=40');
await timed('painel (/api/stats)', '/api/stats');
await timed('filtros (/api/facets)', '/api/facets');
await timed('sugestões de autor (q=autor 1)', '/api/terms?kind=author&q=autor%201&limit=30');

// editar uma ficha não deve reescrever o texto integral (otimização do índice)
const first = (await get('/api/search?sort=title&pageSize=1')).results[0];
const e0 = Date.now();
for (let i = 0; i < 20; i++) {
  await fetch(`${base}/api/documents/${first.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...first, description: 'edição ' + i }) });
}
console.log(`\n20 edições de ficha: ${Date.now() - e0} ms (${((Date.now() - e0) / 20).toFixed(0)} ms cada)`);

server.close();
server.closeAllConnections?.();
await closePools();
try { fs.rmSync(process.env.JURIS_DATA, { recursive: true, force: true }); } catch { console.log('(pasta temporária não apagada: ' + process.env.JURIS_DATA + ')'); }
process.exit(0);
