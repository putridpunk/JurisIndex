import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cite } from '../public/cite.js';

const article = { title: 'A Responsabilidade Civil por Danos de IA', authors: ['Maria Helena Antunes'], nature: 'Artigo científico', date: '2023-04-01', source: 'Revista de Direito Civil' };
const acordao = { title: 'Acórdão do Supremo Tribunal de Justiça', authors: ['Supremo Tribunal de Justiça'], nature: 'Jurisprudência', date: '2021-03-14', source: 'Proc. 1234/19.2T8LSB.L1.S1' };

test('NP 405: apelido em maiúsculas e título, fonte e ano', () => {
  assert.equal(cite(article, 'np405'), 'ANTUNES, Maria Helena – A Responsabilidade Civil por Danos de IA. Revista de Direito Civil, 2023.');
});
test('APA: apelido e iniciais', () => {
  assert.equal(cite(article, 'apa'), 'Antunes, M. H. (2023). A Responsabilidade Civil por Danos de IA. Revista de Direito Civil.');
});
test('OSCOLA: nome por extenso e título entre aspas simples (artigos)', () => {
  assert.equal(cite(article, 'oscola'), 'Maria Helena Antunes, ‘A Responsabilidade Civil por Danos de IA’ (2023) Revista de Direito Civil.');
});
test('entidades (tribunais) não são invertidas; autor "Apelido, Nome" é respeitado', () => {
  assert.match(cite(acordao, 'np405'), /^SUPREMO TRIBUNAL DE JUSTIÇA – Acórdão/);
  assert.match(cite(acordao, 'np405'), /14 de março de 2021\.$/);
  assert.match(cite({ ...article, authors: ['Reis, Joana Maria'] }, 'apa'), /^Reis, J\. M\. \(2023\)/);
});
test('sem autor nem data não rebenta', () => {
  assert.equal(cite({ title: 'Texto', authors: [], nature: '', date: '', source: '' }, 'apa'), '(s.d.). Texto.');
});
