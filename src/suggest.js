import { norm } from './util.js';
import { analyzeLegal } from './legal.js';

export const NATURES = [
  'Artigo científico', 'Legislação', 'Jurisprudência', 'Parecer', 'Dissertação', 'Tese',
  'Capítulo de livro', 'Livro', 'Texto doutrinário', 'Anotação', 'Contrato / minuta', 'Outro',
];

const MONTHS = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8,
  setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8,
  september: 9, october: 10, november: 11, december: 12,
};

const STOP = new Set(
  `a o as os um uma uns umas de do da dos das em no na nos nas por para com sem sob sobre entre ate apos ante e ou mas que se como mais menos muito muita muitos muitas
  ao aos pelo pela pelos pelas este esta estes estas esse essa esses essas aquele aquela isto isso aquilo seu sua seus suas nao sim ser foi sao era tem tem ter
  ha foram sera serao pode podem deve devem quando onde qual quais quem cujo cuja ja tambem so apenas ainda assim entao porque pois contudo todavia porem
  the and of to in is that for with as by on at from this are be or an not it which was were has have had their its into than also such
  artigo artigos numero pagina paginas ponto alinea capitulo seccao titulo n.o`
    .split(/\s+/)
    .map(norm),
);

const iso = (y, m, d) =>
  [String(y), m && String(m).padStart(2, '0'), d && String(d).padStart(2, '0')].filter(Boolean).join('-');

function findDate(text) {
  let m = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-]((?:19|20)\d{2})\b/.exec(text);
  if (m && +m[2] <= 12 && +m[1] <= 31) return iso(m[3], m[2], m[1]);
  m = /\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (m) return iso(m[1], m[2], m[3]);
  m = /\b(\d{1,2})\s+de\s+([a-zçãé]+)\s+de\s+((?:19|20)\d{2})\b/i.exec(text);
  if (m && MONTHS[norm(m[2])]) return iso(m[3], MONTHS[norm(m[2])], m[1]);
  m = /\b([a-zçãé]+)\s+(?:de\s+)?((?:19|20)\d{2})\b/i.exec(text);
  if (m && MONTHS[norm(m[1])]) return iso(m[2], MONTHS[norm(m[1])]);
  m = /\b((?:19|20)\d{2})\b/.exec(text);
  return m ? m[1] : '';
}

function detectNature(head, title) {
  const t = norm(head + ' ' + title);
  if (/\bacordao\b|supremo tribunal|tribunal da relacao|tribunal constitucional|\brelator\b|\bsumario:/.test(t)) return 'Jurisprudência';
  if (/decreto[- ]lei|decreto legislativo|\blei n\.?\s*[o°º]?|\bportaria\b|diario da republica|\bregulamento\b|\bdiretiva\b|\bdirective\b/.test(t)) return 'Legislação';
  if (/\bparecer\b/.test(t.slice(0, 600))) return 'Parecer';
  if (/dissertacao/.test(t)) return 'Dissertação';
  if (/\btese\b|doutoramento|doutorado/.test(t.slice(0, 1500))) return 'Tese';
  if (/\bresumo\b|\babstract\b|palavras[- ]chave|\bkeywords?\b/.test(t)) return 'Artigo científico';
  return '';
}

function keywordLine(lines) {
  for (let i = 0; i < lines.length; i++) {
    const m = /^(?:palavras?[- ]chaves?|keywords?|key words?|descritores)\s*[:\-–—]\s*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    let s = m[1];
    while (/[,;]\s*$/.test(s) && lines[i + 1] && s.length < 300) s += ' ' + lines[++i];
    const list = s.split(/[,;·•]+/).map((x) => x.replace(/\.$/, '').trim()).filter((x) => x && x.length < 80);
    if (list.length) return list.slice(0, 12);
  }
  return null;
}

function frequentTerms(text, n = 8) {
  const counts = new Map();
  const words = text.slice(0, 60000).match(/[\p{L}]{5,}/gu) || [];
  const shown = new Map();
  for (const w of words) {
    const k = norm(w);
    if (STOP.has(k)) continue;
    counts.set(k, (counts.get(k) || 0) + 1);
    if (!shown.has(k)) shown.set(k, w.toLowerCase());
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => shown.get(k));
}

function findDescription(lines, text) {
  const i = lines.findIndex((l) => /^(resumo|abstract|sum[aá]rio|sinopse)\s*[:.\-–—]?\s*$/i.test(l));
  let s = '';
  if (i >= 0) {
    for (let j = i + 1; j < lines.length && s.length < 700; j++) {
      if (/^(palavras?[- ]chaves?|keywords?|abstract|introdu[cç][aã]o|[ií]ndice)\b/i.test(lines[j])) break;
      s += (s ? ' ' : '') + lines[j];
    }
  } else {
    const inline = /^(?:resumo|abstract)\s*[:\-–—]\s*(.{40,})$/i.exec(lines.find((l) => /^(?:resumo|abstract)\s*[:\-–—]\s*.{40,}/i.test(l)) || '');
    if (inline) s = inline[1];
    else {
      const para = text.split(/\n{2,}/).find((p) => p.replace(/\s+/g, ' ').length >= 160);
      s = para ? para.replace(/\s+/g, ' ') : '';
    }
  }
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length > 600) {
    const cut = s.slice(0, 600);
    const dot = cut.lastIndexOf('. ');
    s = dot > 250 ? cut.slice(0, dot + 1) : cut.replace(/\s+\S*$/, '') + '…';
  }
  return s;
}

const GENERIC = /^((disserta[cç][aã]o|tese|trabalho)( de | para )?(mestrado|doutoramento|doutorado|licenciatura|obten[cç][aã]o.*)?|(universidade|faculdade|instituto|escola).*|artigo|resumo|[ií]ndice)\s*$/i;
const badTitle = (t) =>
  !t || t.length < 4 || /^(untitled|sem t[ií]tulo|document\d*|microsoft word)/i.test(t) || /\.(docx?|pdf|txt)$/i.test(t);

export function suggestMetadata(text, info = {}, fileName = '') {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const head = lines.slice(0, 40);
  const headText = head.join('\n').slice(0, 4000);

  let title = (info.title || '').replace(/^microsoft word\s*-\s*/i, '').trim();
  if (badTitle(title)) {
    title = head.find((l) => l.length >= 6 && l.length <= 220 && !/^\d+$/.test(l) && !/^(p[aá]gina|page)\b/i.test(l) && (l.match(/\p{L}/gu) || []).length > l.length / 2) || '';
  }
  if (badTitle(title)) title = fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();

  let author = (info.author || '').trim();
  if (/^(unknown|desconhecido|admin|user|utilizador|windows user)$/i.test(author)) author = '';
  const am = head.map((l) => /^(?:autor(?:es|a|as)?|author(?:s)?|por|by|elaborado por)\s*[:\-–—]\s*(.{3,150})$/i.exec(l)).find(Boolean);
  if (am) author = am[1].trim();

  const nature = detectNature(headText, title);

  let source = '';
  const court = /(tribunal [A-Za-zÀ-ÿ ]{3,60}?|supremo tribunal [A-Za-zÀ-ÿ ]{3,40}?)(?:\s*[,\n.]|$)/i.exec(headText);
  if (nature === 'Jurisprudência' && court) source = court[1].trim();
  else if (nature === 'Legislação' && /di[aá]rio da rep[uú]blica/i.test(headText)) source = 'Diário da República';
  else {
    const rev = head.find((l) => /^(revista|journal|boletim|cadernos|anuário|review)\b/i.test(l) && l.length < 140);
    if (rev) source = rev;
  }

  const kw = keywordLine(lines);
  const keywords = kw || frequentTerms(text);

  return {
    title,
    author,
    nature,
    keywords,
    description: findDescription(lines, text),
    date: findDate(headText) || info.created || '',
    source,
    keywordsFromDocument: !!kw,
    identifiers: analyzeLegal(text, { nature, title }).ids.map((i) => i.label),
  };
}
