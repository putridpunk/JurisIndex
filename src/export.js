import { norm } from './util.js';

const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '') || 'doc';
const bibType = (n) => {
  const k = norm(n);
  if (k.startsWith('artigo')) return { bib: 'article', ris: 'JOUR' };
  if (k.startsWith('capitulo')) return { bib: 'incollection', ris: 'CHAP' };
  if (k.startsWith('livro')) return { bib: 'book', ris: 'BOOK' };
  if (k.startsWith('dissertacao')) return { bib: 'mastersthesis', ris: 'THES' };
  if (k.startsWith('tese')) return { bib: 'phdthesis', ris: 'THES' };
  if (k.startsWith('legislacao')) return { bib: 'misc', ris: 'STAT' };
  if (k.startsWith('jurisprudencia')) return { bib: 'misc', ris: 'CASE' };
  return { bib: 'misc', ris: 'GEN' };
};
const bibEsc = (s) => String(s).replace(/[{}]/g, '').replace(/\s+/g, ' ');

export const toBibtex = (d, x = {}) => {
  const t = bibType(d.nature);
  const first = (d.authors[0] || 'anon').split(',')[0].trim().split(/\s+/).pop();
  const f = [['title', d.title], ['author', d.authors.join(' and ')], ['year', d.date.slice(0, 4)],
    [t.bib === 'article' ? 'journal' : 'howpublished', d.source], ['volume', x.volume], ['number', x.issue], ['pages', (x.pages || '').replace(/-+/g, '--')], ['doi', x.doi], ['isbn', x.isbn], ['url', x.url],
    ['keywords', d.keywords.join(', ')],
    ['abstract', d.description], ['note', [d.nature, d.category].filter(Boolean).join(' · ')]]
    .filter(([, v]) => v).map(([k, v]) => `  ${k} = {${bibEsc(v)}}`);
  return `@${t.bib}{${slug(first)}${d.date.slice(0, 4)}_${d.id},\n${f.join(',\n')}\n}\n`;
};

export const toRis = (d, x = {}) =>
  [`TY  - ${bibType(d.nature).ris}`, `TI  - ${d.title}`, ...d.authors.map((a) => `AU  - ${a}`),
    d.date && `PY  - ${d.date.slice(0, 4)}`, d.date.length === 10 && `DA  - ${d.date.replaceAll('-', '/')}`,
    d.source && `JO  - ${d.source}`, x.volume && `VL  - ${x.volume}`, x.issue && `IS  - ${x.issue}`, ...(x.pages ? [`SP  - ${x.pages.split('-')[0]}`, x.pages.includes('-') && `EP  - ${x.pages.split('-').at(-1)}`] : []),
    x.doi && `DO  - ${x.doi}`, x.isbn && `SN  - ${x.isbn}`, x.url && `UR  - ${x.url}`, ...d.keywords.map((k) => `KW  - ${k}`), d.description && `AB  - ${d.description.replace(/\s+/g, ' ')}`,
    d.nature && `N1  - ${d.nature}`, 'ER  - '].filter(Boolean).join('\r\n') + '\r\n';

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita injeção de fórmulas no Excel
  return `"${s.replace(/"/g, '""')}"`;
};
export const toCsv = (docs) =>
  '﻿' + ['Título', 'Autor(es)', 'Natureza', 'Data', 'Fonte', 'Palavras-chave', 'Categoria', 'Etiquetas', 'Descrição', 'Ficheiro']
    .map(csvCell).join(';') + '\r\n' +
  docs.map((d) => [d.title, d.authors.join('; '), d.nature, d.date, d.source, d.keywords.join('; '), d.category, d.tags.join('; '), d.description, d.fileName].map(csvCell).join(';')).join('\r\n');
