import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText, rtfToText, parseEml, decodeEntities } from '../src/textconv.js';
import { findArticles, findDiplomas, analyzeLegal } from '../src/legal.js';
import { editDistance, ptVariants, chunkPlain, topTerms } from '../src/util.js';
import { lookupDoi, findDoi } from '../src/lookup.js';
import { snapshotHtml, fetchPage } from '../src/capture.js';
import { suggestMetadata } from '../src/suggest.js';
import fs from 'node:fs';
import { PDFJS_WASM } from '../src/ocr.js';

test('HTML: remove scripts/menus, decodifica entidades e lê título/autor/data', () => {
  const r = htmlToText('<html><head><title>T &amp; U</title><meta name="author" content="Ana"><meta property="article:published_time" content="2021-03-04T10:00:00Z"><style>p{}</style></head><body><nav>menu</nav><script>x()</script><h1>Título</h1><p>Olá&nbsp;mundo &#233; &quot;bom&quot;</p></body></html>');
  assert.equal(r.title, 'T & U');
  assert.equal(r.author, 'Ana');
  assert.equal(r.date, '2021-03-04');
  assert.match(r.text, /Olá mundo é "bom"/);
  assert.doesNotMatch(r.text, /menu|x\(\)/);
  assert.equal(decodeEntities('&amp;lt;'), '&lt;');
});

test('RTF: acentos, unicode, parágrafos e destinos ignorados', () => {
  const B = String.fromCharCode(92); // barra invertida, construída para evitar escapes no código-fonte
  const src = `{${B}rtf1${B}ansi{${B}fonttbl{${B}f0 Times;}}{${B}*${B}generator Word;}${B}pard Cl${B}'e1usula${B}par Pre${B}u231?o: 5${B}u8364? ${B}'80${B}par}`;
  assert.equal(rtfToText(src), 'Cláusula\nPreço: 5€ €');
});

test('EML: cabeçalhos codificados, multipart e base64', () => {
  const raw = [
    'From: "Ana Reis" <ana@x.pt>', 'Subject: =?UTF-8?Q?A=C3=A7=C3=A3o?=', 'Date: Mon, 02 Mar 2020 09:00:00 +0000',
    'Content-Type: multipart/alternative; boundary="B1"', '', '--B1', 'Content-Type: text/html; charset=utf-8', '', '<p>só html</p>', '--B1',
    'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', Buffer.from('Texto simples ação').toString('base64'), '--B1--', '',
  ].join('\r\n');
  const m = parseEml(raw);
  assert.equal(m.subject, 'Ação');
  assert.equal(m.from, 'Ana Reis');
  assert.equal(m.date, '2020-03-02');
  assert.equal(m.text, 'Texto simples ação');
});

test('artigos: intervalos, siglas e outros códigos; sem código não conta', () => {
  const a = findArticles('Arts. 483.º a 485.º do Código Civil; artigo 5.º do RGPD; artigo 20.º da CRP; artigo 7.º sem código.');
  assert.deepEqual(a.filter((x) => x.codeLabel === 'Código Civil').map((x) => x.art), ['483', '484', '485']);
  assert.ok(a.some((x) => /RGPD/.test(x.codeLabel) && x.art === '5'));
  assert.ok(a.some((x) => /Constituição/.test(x.codeLabel) && x.art === '20'));
  assert.ok(!a.some((x) => x.art === '7'));
});

test('artigos: listas com vírgulas e «e», e uma sequência longa de números não bloqueia a leitura', () => {
  const l = findArticles('Arts. 483.º, 484.º e 487-A do CC e artigo 12.º ao 14.º do Código Penal.');
  assert.deepEqual(l.filter((x) => x.codeLabel === 'Código Civil').map((x) => x.art).sort(), ['483', '484', '487-a']);
  assert.deepEqual(l.filter((x) => x.codeLabel === 'Código Penal').map((x) => x.art).sort(), ['12', '14']);
  // antes da correção, esta linha (típica de tabelas e numerações em PDF) nunca terminava
  const t0 = Date.now();
  findArticles('artigo ' + '1 2 3 4 5 6 7 8 9 0 '.repeat(3) + '1234567890'.repeat(40) + ' 1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24 sem código');
  assert.ok(Date.now() - t0 < 1500, 'a leitura de artigos demorou ' + (Date.now() - t0) + ' ms');
});

test('sugestão: peças do processo penal pelo que o texto diz, com título «Tipo — Proc. n.º»', () => {
  const rai = suggestMetadata('Exmo. Senhor Juiz de Instrução Criminal\nTribunal Judicial da Comarca do Porto\nProc. n.º 123/24.5PAPRT\nMaria Exemplo, arguida nos autos, vem, nos termos do artigo 287.º do CPP, requerer a ABERTURA DE INSTRUÇÃO, com os fundamentos seguintes. Segundo o Decreto-Lei n.º 15/93 e o Supremo Tribunal de Justiça…', {}, 'rai.pdf');
  assert.equal(rai.nature, 'Peça processual');
  assert.equal(rai.title, 'Requerimento de abertura de instrução — Proc. 123/24.5PAPRT');
  const acus = suggestMetadata('MINISTÉRIO PÚBLICO - Procuradoria da República da Comarca do Porto\nDIAP - 2.ª Secção\nProcesso: 77/25.1JAPRT\nInquérito\nTerminado o inquérito, o Ministério Público deduz acusação, em processo comum e perante tribunal singular, contra o arguido Fulano de Tal.', {}, 'x.pdf');
  assert.equal(acus.nature, 'Peça processual');
  assert.equal(acus.title, 'Acusação do Ministério Público — Proc. 77/25.1JAPRT');
  const arq = suggestMetadata('MINISTÉRIO PÚBLICO - Procuradoria da República da Comarca do Porto\nProcesso: 5/25.1T9PRT\nNão se reunindo indícios suficientes, determino o arquivamento dos autos.', {}, 'y.pdf');
  assert.equal(arq.nature, 'Despacho');
  assert.equal(arq.title, 'Despacho de arquivamento — Proc. 5/25.1T9PRT');
  // uma lei, um acórdão ou um contrato só o são se o texto o disser no início, não por uma citação mais abaixo
  assert.equal(suggestMetadata('MINISTÉRIO PÚBLICO\nProcesso: 1/25.1T9PRT\nVista a Lei n.º 28/82 e o Decreto-Lei n.º 15/93, o relator do Tribunal Constitucional, o contrato de arrendamento…', {}, 'z.pdf').nature, 'Despacho');
  assert.equal(suggestMetadata('Lei n.º 58/2019\nLei da proteção de dados', {}, 'l.pdf').nature, 'Legislação');
});

test('diplomas: anos de 2 dígitos, regulamentos da UE (ano/número)', () => {
  const d = findDiplomas('Decreto-Lei n.º 47344/66; Lei n.º 58/2019; Regulamento (UE) 2016/679; Portaria 12-A/2020');
  assert.deepEqual(d.map((x) => x.key), ['decreto-lei:47344:1966', 'lei:58:2019', 'regulamento:679:2016', 'portaria:12:2020']);
  const l = analyzeLegal('Decreto-Lei n.º 47344/66\nCódigo Civil\n' + 'texto '.repeat(50), { nature: 'Legislação', title: 'Código Civil' });
  assert.ok(l.ids.some((i) => i.key === 'decreto-lei:47344:1966'));
});

test('distância de edição, plurais e termos', () => {
  assert.equal(editDistance('prescricao', 'prescircao'), 1); // transposição
  assert.equal(editDistance('contrato', 'contracto'), 1);
  assert.ok(editDistance('contrato', 'sentenca') > 2);
  assert.deepEqual(ptVariants('decisões').sort(), ['decisao', 'decisoes'].sort());
  assert.ok(ptVariants('civis').includes('civil'));
  assert.ok(chunkPlain('a. '.repeat(3000), 3000).length >= 3);
  assert.equal(topTerms('contrato contrato contrato obrigação obrigação raro').map(([t]) => t).join(), 'contrato,obrigacao');
});

test('DOI: deteção e consulta (com serviço simulado)', async () => {
  assert.equal(findDoi('ver https://doi.org/10.1234/abc.5-6).'), '10.1234/abc.5-6');
  const fake = async () => ({ ok: true, status: 200, json: async () => ({ message: { title: ['Um título'], author: [{ given: 'Ana', family: 'Reis' }], type: 'journal-article', 'container-title': ['Revista X'], issued: { 'date-parts': [[2020, 5]] }, subject: ['Direito'] } }) });
  const r = await lookupDoi('10.1234/abc', fake);
  assert.deepEqual([r.title, r.author, r.nature, r.source, r.date, r.keywords[0]], ['Um título', 'Ana Reis', 'Artigo científico', 'Revista X', '2020-05', 'Direito']);
  assert.equal(await lookupDoi('10.1234/zzz', async () => ({ ok: false, status: 404 })), null);
  await assert.rejects(() => lookupDoi('não é doi', fake));
});

test('captura: cópia só com texto e escapada; recusa tipos e redirecionamentos internos', async () => {
  const html = snapshotHtml({ title: '<b>x</b>', url: 'https://ex.pt/?a=1&b="2"', text: 'linha <script>1</script>\n\noutra', capturedAt: '2026-01-02T00:00:00Z' });
  assert.doesNotMatch(html, /<script|<b>/);
  assert.match(html, /&lt;script&gt;/);
  const hop = (location) => async () => ({ status: 302, ok: false, headers: new Map([['location', location]]) });
  await assert.rejects(() => fetchPage('https://exemplo.pt/', { fetchImpl: hop('http://127.0.0.1/admin') }), /não permitido/i);
  const img = async () => ({ status: 200, ok: true, headers: new Map([['content-type', 'image/png']]), body: [] });
  await assert.rejects(() => fetchPage('https://exemplo.pt/x', { fetchImpl: img }), /não é uma página web/);
  const page = async () => ({ status: 200, ok: true, headers: new Map([['content-type', 'text/html']]), body: [Buffer.from('<p>olá</p>')] });
  assert.equal((await fetchPage('https://exemplo.pt/x', { fetchImpl: page })).kind, 'html');
  const big = async () => ({ status: 200, ok: true, headers: new Map([['content-type', 'text/html']]), body: [Buffer.alloc(2000)] });
  await assert.rejects(() => fetchPage('https://exemplo.pt/x', { fetchImpl: big, maxBytes: 1000 }), /demasiado grande/);
});

test('metadados: título em várias linhas, DOI e naturezas de peças e contratos', () => {
  const s = suggestMetadata('Estudo sobre a Responsabilidade Civil do\nProdutor por Defeitos\nAutor: Rui Matos\nDOI: 10.5555/xyz.1\nResumo\nUm resumo.', {}, 'a.pdf');
  assert.equal(s.title, 'Estudo sobre a Responsabilidade Civil do Produtor por Defeitos');
  assert.equal(s.doi, '10.5555/xyz.1');
  assert.equal(suggestMetadata('Exmo. Senhor Juiz de Direito\nPetição inicial\nAutor: A', {}, 'a.txt').nature, 'Peça processual');
  assert.equal(suggestMetadata('CONTRATO DE ARRENDAMENTO\nPrimeiro Outorgante: A', {}, 'a.txt').nature, 'Contrato / minuta');
});

test('sugestão de metadados: documentos reais de doutrina (autor, título e data)', () => {
  // o autor logo a seguir ao título e a assinatura académica
  const a = suggestMetadata('A medida da pena\nManuel Cavaleiro de Ferreira\nProfessor da Universidade de Lisboa\nSumário: I- Teoria e praxe no Direito Penal. II - A individualização judicial da pena.\nI - A medida da pena é um problema prático.', {}, 'A medida da pena.doc');
  assert.equal(a.title, 'A medida da pena');
  assert.equal(a.author, 'Manuel Cavaleiro de Ferreira');
  assert.equal(a.nature, 'Texto doutrinário'); // «Sumário:» sozinho não faz de um artigo um acórdão
  // separata: nomes em maiúsculas antes do título; o título cortado completa-se com o nome do ficheiro
  const b = suggestMetadata('MANUEL SIMAS SANTOS PEDRO FREITAS\nO ESTADO DA DOUTRINA DAS\nCONSEQUÊNCIAS\nSEPARATA DO LIVRO\nREI\nLIVROS\n2018\nNOTA DE ABERTURA', {}, '[1] O estado da Doutrina das Consequências Juridicas em Portugal.docx');
  assert.equal(b.title, 'O estado da Doutrina das Consequências Juridicas em Portugal');
  assert.equal(b.author, 'Manuel Simas Santos Pedro Freitas');
  assert.equal(b.date, '2018');
  // texto sem título legível (OCR): usa o nome do ficheiro, sem «2» colado nem «[1]»
  const c = suggestMetadata("14 •  11  n 'y a  p as de p e i n e  jus te\ndeleuzienne :  « Le sens n'est jamais príncipe ou origine,   il\nest produit 7•  »  En situation singuliere, un par un.\nLégiférer. C'est la pratique de la peine qui est celle-là même qui la porte à l'existence juridique, en ce que la léga­ lité de la peine est l'un des traits distinctifs de sa moder­", {}, '2Não há uma pena justa Casadamont e P. Poncela.docx');
  assert.equal(c.title, 'Não há uma pena justa Casadamont e P. Poncela');
  // anos citados («de 1963», «em 1966») não são a data do documento
  const d = suggestMetadata('Estudo sobre a pena\nTexto do Projecto de EDUARDO CORREIA de 1963 e a revisão em 1966, levada a cabo pelo Governo.', {}, 'estudo.docx');
  assert.equal(d.date, '');
  assert.equal(suggestMetadata('Estudo\nRevista de Direito Civil, 2023\nTexto.', {}, 'x.docx').date, '2023');
});

test('OCR: os descodificadores do leitor de PDF existem (sem eles, as digitalizações em JBIG2 saem em branco)', () => {
  assert.ok(PDFJS_WASM.endsWith('/') && !PDFJS_WASM.includes('\\'), 'o caminho acaba em «/», como o leitor exige: ' + PDFJS_WASM);
  assert.ok(fs.existsSync(PDFJS_WASM + 'jbig2.wasm') && fs.existsSync(PDFJS_WASM + 'openjpeg.wasm'));
});
