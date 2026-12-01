/** Importação de referências bibliográficas (BibTeX e RIS), por exemplo exportadas do Zotero, do Mendeley ou do EndNote. */

/* ---------- LaTeX → texto normal ---------- */
const ACCENTS = { "'": '́', '`': '̀', '^': '̂', '~': '̃', '"': '̈', c: '̧', '=': '̄', '.': '̇', u: '̆', v: '̌', H: '̋' };
const LETTERS = { '\\ss': 'ß', '\\ae': 'æ', '\\AE': 'Æ', '\\oe': 'œ', '\\OE': 'Œ', '\\o': 'ø', '\\O': 'Ø', '\\aa': 'å', '\\AA': 'Å', '\\l': 'ł', '\\L': 'Ł' };

export function unLatex(s) {
  let t = String(s ?? '');
  for (const [k, v] of Object.entries(LETTERS)) t = t.replace(new RegExp(k.replace('\\', '\\\\') + '(?![A-Za-z])', 'g'), v);
  // \'a, \'{a}, {\'a}, \c{c}, \c c
  t = t.replace(/\\(['`^~"=.])\s*\{?\s*(\\?[A-Za-z])\s*\}?/g, (_, a, ch) => ch.replace('\\i', 'i') + ACCENTS[a]);
  t = t.replace(/\\([cuvH])\s*\{\s*([A-Za-z])\s*\}|\\([cuvH])\s+([A-Za-z])/g, (_, a, ch, a2, ch2) => (ch || ch2) + ACCENTS[a || a2]);
  t = t.replace(/\\&/g, '&').replace(/\\%/g, '%').replace(/\\_/g, '_').replace(/\\#/g, '#').replace(/\\\$/g, '$')
    .replace(/\\(?:textit|textbf|emph|textsc|textrm|mbox|url|href)\*?\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\[A-Za-z]+\*?\s*/g, '')
    .replace(/--+/g, '–').replace(/~/g, ' ').replace(/[{}]/g, '');
  return t.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/* ---------- autores ---------- */
/** «Nome Apelido» → «Apelido, Nome»; «Apelido, Nome» fica igual; organizações ({Nome}) ficam como estão. */
export function formatAuthor(raw) {
  const a = String(raw ?? '').trim();
  if (!a) return '';
  if (/^\{.*\}$/.test(a)) return unLatex(a);
  const t = unLatex(a);
  if (t.includes(',')) return t.replace(/\s*,\s*/g, ', ');
  const parts = t.split(/\s+/);
  if (parts.length < 2) return t;
  // partículas estrangeiras fazem parte do apelido («van der Berg»); as portuguesas («da», «de») ficam com o nome próprio («Silva, João Pinto da»)
  let i = parts.length - 1;
  while (i > 1 && /^(van|von|der|den|di|del|della|la|le|el|al|bin)$/i.test(parts[i - 1])) i--;
  const given = parts.slice(0, i);
  return `${parts.slice(i).join(' ')}, ${given.join(' ')}`;
}

/* ---------- BibTeX ---------- */
function readBraced(s, i) { // s[i] === '{'
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '{') depth++;
    else if (s[j] === '}' && --depth === 0) return [s.slice(i + 1, j), j + 1];
  }
  return [s.slice(i + 1), s.length];
}
function readQuoted(s, i) { // s[i] === '"'
  let depth = 0;
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') { j++; continue; }
    if (s[j] === '{') depth++;
    else if (s[j] === '}') depth--;
    else if (s[j] === '"' && depth <= 0) return [s.slice(i + 1, j), j + 1];
  }
  return [s.slice(i + 1), s.length];
}

export function parseBibtex(text) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  const macros = { jan: 'janeiro', feb: 'fevereiro', mar: 'março', apr: 'abril', may: 'maio', jun: 'junho', jul: 'julho', aug: 'agosto', sep: 'setembro', oct: 'outubro', nov: 'novembro', dec: 'dezembro' };
  const out = [];
  let skipped = 0;
  const re = /@([A-Za-z]+)\s*[{(]/g;
  let m;
  while ((m = re.exec(src))) {
    const type = m[1].toLowerCase();
    let i = m.index + m[0].length;
    if (type === 'comment' || type === 'preamble') { re.lastIndex = i; continue; }
    // @string{nome = "valor"}
    if (type === 'string') {
      const eq = src.indexOf('=', i), name = src.slice(i, eq).trim().toLowerCase();
      let j = eq + 1; while (/\s/.test(src[j])) j++;
      const [v, end] = src[j] === '{' ? readBraced(src, j) : src[j] === '"' ? readQuoted(src, j) : [src.slice(j, src.indexOf('}', j)), src.indexOf('}', j)];
      macros[name] = unLatex(v); re.lastIndex = end; continue;
    }
    const comma = src.indexOf(',', i);
    if (comma < 0) { skipped++; break; }
    const key = src.slice(i, comma).trim();
    i = comma + 1;
    const fields = {};
    for (;;) {
      while (i < src.length && /[\s,]/.test(src[i])) i++;
      if (i >= src.length || src[i] === '}' || src[i] === ')') { i++; break; }
      const eq = src.indexOf('=', i);
      if (eq < 0) break;
      const name = src.slice(i, eq).trim().toLowerCase();
      i = eq + 1;
      let value = '';
      for (;;) { // valor: {..} | ".." | número | macro, ligados por #
        while (/\s/.test(src[i] ?? '')) i++;
        if (src[i] === '{') { const [v, e] = readBraced(src, i); value += v; i = e; }
        else if (src[i] === '"') { const [v, e] = readQuoted(src, i); value += v; i = e; }
        else { const mm = /^[A-Za-z0-9_:.\-]+/.exec(src.slice(i)); if (!mm) break; value += macros[mm[0].toLowerCase()] ?? mm[0]; i += mm[0].length; }
        while (/\s/.test(src[i] ?? '')) i++;
        if (src[i] === '#') { i++; continue; }
        break;
      }
      if (name) fields[name] = value;
    }
    re.lastIndex = i;
    out.push(fromBibtex(type, key, fields));
  }
  return { entries: out.filter((e) => e.title), skipped: skipped + out.filter((e) => !e.title).length };
}

const BIB_NATURE = { article: 'Artigo', book: 'Livro', incollection: 'Capítulo de livro', inbook: 'Capítulo de livro', mastersthesis: 'Dissertação', phdthesis: 'Tese',
  techreport: 'Relatório', inproceedings: 'Comunicação', conference: 'Comunicação', proceedings: 'Comunicação', unpublished: '', misc: '', online: '', booklet: '', manual: '' };

function fromBibtex(type, key, f) {
  const authors = String(f.author || f.editor || '').split(/\s+and\s+/i).map((a) => a.trim()).filter((a) => a && !/^others$/i.test(a)).map(formatAuthor).filter(Boolean);
  const date = isoDate(unLatex(f.date || ''), unLatex(f.year || ''), unLatex(f.month || ''));
  const source = unLatex(f.journal || f.journaltitle || f.booktitle || f.publisher || f.school || f.institution || f.howpublished || '');
  return {
    key, format: 'bibtex', type, nature: BIB_NATURE[type] ?? '', title: unLatex(f.title || ''), authors, date, source,
    volume: unLatex(f.volume || ''), issue: unLatex(f.number || f.issue || ''), pages: unLatex(f.pages || '').replace(/–+/g, '-'),
    keywords: unLatex(f.keywords || f.keyword || '').split(/[,;]/).map((k) => k.trim()).filter(Boolean),
    abstract: unLatex(f.abstract || ''), doi: unLatex(f.doi || '').replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''), isbn: unLatex(f.isbn || f.issn || ''), url: unLatex(f.url || ''),
    notes: unLatex(f.note || f.annote || ''),
  };
}

/* ---------- RIS ---------- */
const RIS_NATURE = { JOUR: 'Artigo', MGZN: 'Artigo', NEWS: 'Artigo', BOOK: 'Livro', EBOOK: 'Livro', CHAP: 'Capítulo de livro', ECHAP: 'Capítulo de livro', THES: 'Tese', STAT: 'Legislação', BILL: 'Legislação', CASE: 'Jurisprudência',
  RPRT: 'Relatório', CONF: 'Comunicação', CPAPER: 'Comunicação', GEN: '', ELEC: '', UNPB: '' };

export function parseRis(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const recs = [];
  let cur = null, last = '';
  for (const line of lines) {
    const m = /^([A-Z][A-Z0-9])  ?-\s?(.*)$/.exec(line);
    if (m) {
      const [, tag, val] = m;
      if (tag === 'TY') { cur = { TY: [val.trim()] }; continue; }
      if (!cur) continue;
      if (tag === 'ER') { recs.push(cur); cur = null; continue; }
      (cur[tag] ??= []).push(val.trim());
      last = tag;
    } else if (cur && line.trim() && last) {
      const arr = cur[last]; arr[arr.length - 1] += ' ' + line.trim(); // linha de continuação
    }
  }
  if (cur) recs.push(cur); // último registo sem ER
  const one = (r, ...tags) => { for (const t of tags) if (r[t]?.[0]) return r[t][0]; return ''; };
  const entries = recs.map((r) => {
    const type = (r.TY[0] || 'GEN').toUpperCase();
    const authors = [...(r.AU || r.A1 || [])].map(formatAuthor).filter(Boolean);
    return {
      key: one(r, 'ID'), format: 'ris', type, nature: RIS_NATURE[type] ?? '', title: unLatex(one(r, 'TI', 'T1')), authors,
      date: isoDate(one(r, 'DA'), one(r, 'PY', 'Y1')), source: unLatex(one(r, 'JO', 'JF', 'JA', 'T2', 'BT', 'PB')),
      volume: one(r, 'VL'), issue: one(r, 'IS'), pages: [one(r, 'SP'), one(r, 'EP')].filter(Boolean).join('-'),
      keywords: (r.KW || []).flatMap((k) => k.split(/[;]/)).map((k) => k.trim()).filter(Boolean),
      abstract: unLatex(one(r, 'AB', 'N2')), doi: one(r, 'DO').replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''), isbn: one(r, 'SN'), url: one(r, 'UR'), notes: unLatex((r.N1 || []).join(' ')),
    };
  });
  return { entries: entries.filter((e) => e.title), skipped: entries.filter((e) => !e.title).length };
}

/* ---------- comum ---------- */
const MONTHS = { janeiro: 1, fevereiro: 2, marco: 3, março: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
  jan: 1, feb: 2, fev: 2, mar: 3, apr: 4, abr: 4, may: 5, mai: 5, jun: 6, jul: 7, aug: 8, ago: 8, sep: 9, set: 9, oct: 10, out: 10, nov: 11, dec: 12, dez: 12 };

/** Junta data completa, ano e mês no formato da biblioteca (AAAA, AAAA-MM ou AAAA-MM-DD). */
export function isoDate(date = '', year = '', month = '') {
  const d = String(date).trim();
  let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(d);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = /^(\d{4})[-/](\d{1,2})$/.exec(d);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${m[2].padStart(2, '0')}`;
  const y = (/\b(\d{4})\b/.exec(`${year} ${d}`) || [])[1] || '';
  if (!y) return '';
  const mo = MONTHS[String(month).toLowerCase().replace(/[^a-zç]/g, '')] || (/^\d{1,2}$/.test(String(month)) && +month >= 1 && +month <= 12 ? +month : 0);
  return mo ? `${y}-${String(mo).padStart(2, '0')}` : y;
}

/** Descobre o formato pelo conteúdo (ou pelo nome do ficheiro) e lê as referências. */
export function parseReferences(text, fileName = '') {
  const t = String(text ?? '');
  const isRis = /^\s*TY {1,2}- /m.test(t) && !/^\s*@[A-Za-z]+\s*[{(]/m.test(t);
  const format = isRis || /\.ris$/i.test(fileName) && !/^\s*@/m.test(t) ? 'ris' : 'bibtex';
  return { format, ...(format === 'ris' ? parseRis(t) : parseBibtex(t)) };
}

/** O inverso de referenceText: recupera DOI, ISBN/ISSN, endereço, volume, número e páginas de uma ficha importada. */
export function parseReferenceText(text) {
  const t = String(text ?? '');
  if (!t.includes('Ficha de referência importada')) return null;
  const line = (label) => (new RegExp(`^${label}: (.+)$`, 'm').exec(t) || [])[1]?.trim() || '';
  const v = /^Volume (.+?), n\.º (.+?), páginas (.+)$/m.exec(t) || [];
  const clean = (x) => (x && x !== '—' ? x.trim() : '');
  return { doi: line('DOI'), isbn: line('ISBN/ISSN'), url: line('Endereço'), volume: clean(v[1]), issue: clean(v[2]), pages: clean(v[3]) };
}

/** Texto da ficha de uma referência (é o que fica guardado e pesquisável, já que não há ficheiro). */
export function referenceText(e) {
  return [
    e.title,
    e.authors.length && `Autor(es): ${e.authors.join('; ')}`,
    e.date && `Data: ${e.date}`,
    e.nature && `Tipo: ${e.nature}`,
    e.source && `Fonte: ${e.source}`,
    (e.volume || e.issue || e.pages) && `Volume ${e.volume || '—'}, n.º ${e.issue || '—'}, páginas ${e.pages || '—'}`,
    e.doi && `DOI: ${e.doi}`, e.isbn && `ISBN/ISSN: ${e.isbn}`, e.url && `Endereço: ${e.url}`,
    e.keywords.length && `Palavras-chave: ${e.keywords.join('; ')}`,
    e.abstract && `\nResumo\n${e.abstract}`,
    e.notes && `\nNotas\n${e.notes}`,
    '\nFicha de referência importada de um ficheiro de referências. O texto integral não faz parte desta ficha.',
  ].filter(Boolean).join('\n');
}
