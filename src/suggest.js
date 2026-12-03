import { norm, STOPWORDS } from './util.js';
import { analyzeLegal } from './legal.js';
import { findDoi } from './lookup.js';

export const NATURES = [
  'Artigo científico', 'Legislação', 'Jurisprudência', 'Parecer', 'Dissertação', 'Tese',
  'Capítulo de livro', 'Livro', 'Texto doutrinário', 'Anotação', 'Contrato / minuta', 'Peça processual', 'Sentença',
  'Despacho', 'Relatório', 'Outro',
];

const MONTHS = {
  janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8,
  setembro: 9, outubro: 10, novembro: 11, dezembro: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8,
  september: 9, october: 10, november: 11, december: 12,
};

const STOP = STOPWORDS;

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
  // um ano solto só conta se estiver sozinho na linha, depois de ©/edição ou entre vírgula/parêntese («Revista X, 2023»); «de 1963» e «em 1966» são anos citados
  m = /^\s*((?:19|20)\d{2})\s*$/m.exec(text) || /(?:©|\bcopyright\b|\bedi[cç][aã]o\b|\bpublicad[oa] em\b)\s*(?:de\s+)?((?:19|20)\d{2})\b/i.exec(text) || /[,(]\s*((?:19|20)\d{2})\s*[,.)\n]/.exec(text);
  return m ? m[1] : '';
}

const PARTICLES = /^(de|da|do|das|dos|e|di|van|von|y)$/i;
/** «Manuel Cavaleiro de Ferreira»: 2 a 6 palavras, cada uma com maiúscula inicial (ou partícula), sem pontuação nem números. */
export function looksLikeName(l) {
  const w = l.trim().split(/\s+/);
  if (w.length < 2 || w.length > 6 || /[\d:;,.()«»?!•]/.test(l)) return false;
  const caps = w.filter((x) => !PARTICLES.test(x));
  return caps.length >= 2 && caps.every((x) => /^[A-ZÀ-Ý][a-zà-ÿ'-]+$/.test(x) || /^[A-ZÀ-Ý]{2,}$/.test(x)) && !PARTICLES.test(w[0]);
}
/** Linha de nomes escrita em maiúsculas («MANUEL SIMAS SANTOS PEDRO FREITAS»): não é um título. */
const shoutedNames = (l) => { const w = l.trim().split(/\s+/); return w.length >= 2 && w.length <= 6 && l === l.toUpperCase() && !w.some((x) => PARTICLES.test(x)) && looksLikeName(l); };
/** Uma linha que parece frase ou resto de página (começa em minúscula, tem «•», número final, duas frases…) não serve de título. */
const notTitle = (l) => /^[a-zà-ÿ0-9]/.test(l) || /^[^\p{L}\p{N}]/u.test(l) || /[­-]$/.test(l) || /[•·]|\s\d{1,4}$/.test(l) || (l.length > 100 && /[.!?]\s+[A-ZÀ-Ý]/.test(l)) || l.split(/\s+/).length > 20 || (l.split(/\s+/).filter((x) => x.length === 1).length / l.split(/\s+/).length) > 0.3 || shoutedNames(l);

/** Número de processo («1356/19.7JAPRT», «293/26.3 PJPRT») nas primeiras linhas, escrito de forma uniforme. */
const findProcess = (head) => { const m = /\b(\d{1,5}\/\d{2}\.\d)\s?((?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{2,8}(?:\.[A-Za-z0-9]{1,4})?)\b/.exec(head); return m ? (m[1] + m[2]).toUpperCase() : ''; };

/**
 * Peças do processo penal (acusação, requerimento de abertura de instrução, arquivamento…), reconhecidas pelo que o texto diz
 * e não pelo nome do ficheiro. Devolve {tipo, nature} ou null. O cabeçalho do Ministério Público só conta no topo da página.
 */
function pieceKind(head) {
  const t = norm(head);
  const top = t.slice(0, 3500);
  if (/\b(requerer|requer|requerem)\b[\s\S]{0,400}?\babertura\s+(da\s+|de\s+)?instrucao/.test(t.slice(0, 1800)) || /requerimento de abertura de instrucao/.test(t.slice(0, 600))) return { tipo: 'Requerimento de abertura de instrução', nature: 'Peça processual' };
  if (/ministerio publico|\bdiap\b|procuradoria da republica|servicos do ministerio publico/.test(t.slice(0, 450))) {
    if (/deduz\w*\s+(a\s+)?acusacao|\bacusa\s+(em processo|para julgamento)|\bacusa-se\b|\bacuso\b|despacho de acusacao/.test(top)) return { tipo: 'Acusação do Ministério Público', nature: 'Peça processual' };
    if (/\barquiva-se\b|determin\w*\s+o\s+arquivamento|\barquivamento\b|arquivar\s+os\s+autos/.test(top)) return { tipo: 'Despacho de arquivamento', nature: 'Despacho' };
    return { tipo: 'Despacho do Ministério Público', nature: 'Despacho' };
  }
  return null;
}

function detectNature(head, title) {
  const t = norm(head + ' ' + title);
  const tTop = norm(title + ' ' + head).slice(0, 600); // o que identifica o documento está no início; uma citação mais abaixo não o faz acórdão nem lei
  const piece = pieceKind(head);
  if (piece) return piece.nature;
  if (/\bacordao\b/.test(t) || /supremo tribunal|tribunal da relacao|tribunal constitucional/.test(tTop) || /\brelator\b/.test(t.slice(0, 1500)) || /\bsumario:[\s\S]{0,400}\b(processo|tribunal|recurso)\b/.test(t)) return 'Jurisprudência';
  if (/decreto[- ]lei|decreto legislativo|\blei n\.?\s*[o°º]?|\bportaria\b|\bregulamento\b|\bdiretiva\b|\bdirective\b/.test(tTop) || /diario da republica/.test(t)) return 'Legislação';
  const top = t.slice(0, 1500);
  if (/peticao inicial|contestacao|alegacoes|recurso de apelacao|excelentissimo senhor (doutor )?juiz|exm[oa]s?\.? (sr\.?|sra\.?|senhor|senhora) (dr\.?a? |doutora? )?(juiz|procurador)|meritissimo|requerimento de|\breclamacao\b|nao se conformando|vem interpor recurso/.test(top)) return 'Peça processual';
  if (/\bsentenca\b/.test(t.slice(0, 700)) && /\bjuiz|tribunal\b/.test(t)) return 'Sentença';
  if (/contrato de|contrato-promessa|minuta de/.test(top.slice(0, 400)) || /primeiro outorgante|clausula primeira|entre os outorgantes/.test(top)) return 'Contrato / minuta';
  if (/^\s*despacho\b/.test(t) || /\bdespacho n\.?\s*[o°º]?\s*\d/.test(t.slice(0, 400))) return 'Despacho';
  if (/\bparecer\b/.test(t.slice(0, 600))) return 'Parecer';
  if (/anotacao ao|anotacao a |comentario ao artigo/.test(top)) return 'Anotação';
  if (/\brelatorio\b/.test(t.slice(0, 400)) && !/\brelator\b/.test(t.slice(0, 800))) return 'Relatório';
  if (/dissertacao/.test(t)) return 'Dissertação';
  if (/\btese\b|doutoramento|doutorado/.test(t.slice(0, 1500)) && /\b(universidade|faculdade|doutoramento em|grau de doutor)\b/.test(t.slice(0, 1500))) return 'Tese';
  if (/\bisbn\b/.test(top)) return /^\s*capitulo\b/.test(t) ? 'Capítulo de livro' : 'Livro';
  if (/^\s*capitulo\s+(\d+|[ivxlc]+)\b/.test(t)) return 'Capítulo de livro';
  if (/\bresumo\b|\babstract\b|palavras[- ]chave|\bkeywords?\b/.test(t)) return 'Artigo científico';
  if (/\b(professor|professora|investigador|investigadora)\b[^\n]{0,60}\b(universidade|faculdade|instituto)\b/.test(t.slice(0, 500))) return 'Texto doutrinário'; // assinatura de um autor académico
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
    const ti = head.slice(0, 10).findIndex((l) => l.length >= 6 && l.length <= 220 && !/^\d+$/.test(l) && !/^(p[aá]gina|page)\b/i.test(l) && !GENERIC.test(l) && !notTitle(l) && (l.match(/\p{L}/gu) || []).length > l.length / 2);
    title = ti >= 0 ? head[ti] : '';
    // títulos longos partidos em várias linhas: junta enquanto a linha anterior ficar "aberta"
    for (let k = 1; ti >= 0 && k < 3; k++) {
      const nx = head[ti + k];
      if (!nx || nx.length > 110 || /^(autor|resumo|abstract|palavras|keywords|por |by |\d)/i.test(nx)) break;
      const open = /[\s,:–-]$|(?:^|\s)(?:de|da|do|das|dos|e|a|o|em|no|na|nas|nos|por|para|com|sem|entre|sobre|ao|à|que)$/i.test(title);
      if (!(open || /^[a-zà-ÿ]/.test(nx))) break;
      title += ' ' + nx;
    }
    title = title.replace(/\.$/, '');
  }
  // o nome do ficheiro, sem «[1]», «(2)» nem espaços a mais
  const fromFile = fileName.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').replace(/^\s*(?:[\[(]\d{1,2}[\])]|\d{1,2}(?=\p{Lu}))\s*/u, '').replace(/\s+/g, ' ').trim();
  if (badTitle(title)) title = fromFile;
  else {
    const nt = norm(title).replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim(), nf = norm(fromFile).replace(/\s+/g, ' ');
    if (nt.length >= 8 && nf.length > nt.length + 8 && nf.startsWith(nt) && /^\s/.test(nf.slice(nt.length))) title = fromFile; // o título do texto ficou cortado
  }

  let author = (info.author || '').trim(); // e-mails e páginas web: o remetente ou o autor da página
  if (/^(unknown|desconhecido|admin|user|utilizador|windows user)$/i.test(author)) author = '';
  // o nome gravado no ficheiro é quem o guardou; só é o autor se o próprio texto o confirmar
  const savedBy = /^(unknown|desconhecido|admin|user|utilizador|windows user)$/i.test((info.savedBy || '').trim()) ? '' : String(info.savedBy || '').trim().slice(0, 200);
  if (!author && savedBy) {
    const toks = norm(savedBy).split(/[^a-z]+/).filter((t) => t.length >= 3 && !PARTICLES.test(t));
    const nh = norm(headText);
    if (toks.length && toks.every((t) => nh.includes(t))) author = savedBy;
  }
  const am = head.map((l) => /^(?:autor(?:es|a|as)?|author(?:s)?|por|by|elaborado por)\s*[:\-–—]\s*(.{3,150})$/i.exec(l)).find(Boolean);
  if (am) {
    author = am[1].trim();
    const idx = head.findIndex((l) => l.includes(am[1]));
    for (let k = 1; idx >= 0 && k <= 2; k++) {
      const nx = head[idx + k];
      if (nx && /^[A-ZÀ-Ý][\p{L}.'-]+(\s+[\p{L}.'-]+){1,4}$/u.test(nx) && !/^(resumo|abstract|palavras|keywords|introdu)/i.test(nx)) author += '; ' + nx;
      else break;
    }
  }

  // sem «Autor:», o nome costuma vir logo a seguir ao título (ou, nas separatas, em maiúsculas antes dele)
  if (!am) {
    const key = norm(title).replace(/[^a-z0-9]/g, '').slice(0, 14);
    const ti = key.length >= 6 ? head.findIndex((l) => norm(l).replace(/[^a-z0-9]/g, '').startsWith(key)) : -1;
    const near = ti >= 0 ? head.slice(ti + 1, ti + 3) : [];
    const before = ti > 0 ? head.slice(0, Math.min(ti, 3)).find((l) => shoutedNames(l)) : ''; // nomes em maiúsculas antes do título
    const name = before || near.find((l) => looksLikeName(l) && !GENERIC.test(l));
    if (name) author = name === name.toUpperCase() ? name.toLowerCase().replace(/(^|\s)(\p{L})/gu, (s, a, b) => a + b.toUpperCase()) : name;
  }

  const nature = detectNature(headText, title);
  // uma peça do processo penal sem título próprio (só um cabeçalho ou um nome) fica «Tipo da peça — Proc. n.º»
  const piece = pieceKind(headText), proc = findProcess(headText) || findProcess(text.slice(0, 6000));
  if (piece && proc && (!(info.title || '').trim() || badTitle(info.title.trim()))) title = piece.tipo + ' — Proc. ' + proc;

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
    nature: info.email ? 'E-mail' : nature, // um e-mail é sempre «E-mail», mesmo que fale de um contrato
    keywords,
    description: findDescription(lines, text),
    date: info.email?.date || findDate(headText) || info.created || '', // sem data no texto fica vazio: a data de criação do ficheiro não é a data do documento
    savedBy,
    fileCreated: /^\d{4}-\d{2}-\d{2}$/.test(info.fileCreated || '') ? info.fileCreated : '',
    source,
    keywordsFromDocument: !!kw,
    identifiers: analyzeLegal(text, { nature, title }).ids.map((i) => i.label),
    doi: findDoi(text.slice(0, 20000)),
    isbn: (/ISBN(?:-1[03])?[:\s]*([0-9][0-9\- ]{8,15}[0-9Xx])/i.exec(text.slice(0, 20000)) || [])[1] || '',
  };
}
