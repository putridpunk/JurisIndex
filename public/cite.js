/**
 * Citação bibliográfica a partir dos dados da ficha. Só usa o que a ficha tem (título, autor, natureza,
 * data e fonte); campos como volume, páginas ou editora não existem na ficha, por isso não são inventados.
 */
export const STYLES = {
  np405: 'NP 405 (norma portuguesa)',
  apa: 'APA (7.ª edição)',
  oscola: 'OSCOLA (direito)',
};

const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const isLegal = (n) => /^(legislacao|jurisprudencia)/.test(norm(n || ''));
const year = (d) => (d ? d.slice(0, 4) : '');
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const longDate = (d) => {
  const [y, m, day] = (d || '').split('-');
  return [day && +day, m && 'de ' + MONTHS[+m - 1], y && (m ? 'de ' : '') + y].filter(Boolean).join(' ');
};

/** "Maria Helena Antunes" → {family:"Antunes", given:"Maria Helena"}; "Antunes, Maria" é respeitado. */
function splitName(a) {
  a = a.trim();
  if (a.includes(',')) {
    const [family, given] = a.split(',').map((x) => x.trim());
    return { family, given: given || '' };
  }
  const p = a.split(/\s+/);
  return p.length < 2 ? { family: a, given: '' } : { family: p[p.length - 1], given: p.slice(0, -1).join(' ') };
}
const initials = (g) => g.split(/\s+/).filter(Boolean).map((x) => x[0].toUpperCase() + '.').join(' ');
const join = (parts, sep) => parts.filter(Boolean).join(sep);

export function cite(d, style = 'np405') {
  d = { ...d, source: d.source || '' };
  const authors = d.authors?.length ? d.authors : d.author ? [d.author] : [];
  const legal = isLegal(d.nature);
  const y = year(d.date);
  // se a fonte já termina no ano (ex.: "Revista X, 2023"), retira-o para não o repetir
  const src = (d.source || '').replace(new RegExp(',?\\s*\\(?' + (year(d.date) || '@@') + '\\)?\\s*$'), '').trim();
  const isArticle = /^artigo/.test(norm(d.nature || ''));
  const entity = (a) => a; // entidades e tribunais não se invertem

  if (style === 'apa') {
    const names = authors.map((a) => {
      if (legal) return entity(a);
      const n = splitName(a);
      return n.given ? `${n.family}, ${initials(n.given)}` : n.family;
    });
    const who = names.length <= 2 ? names.join(' & ') : names.slice(0, -1).join(', ') + ', & ' + names.at(-1);
    const head = join([who, `(${y || 's.d.'}).`], ' ');
    return join([head, `${d.title}.`, src && (isArticle ? `${src}.` : `${src}.`)], ' ').replace(/\.\./g, '.');
  }

  if (style === 'oscola') {
    const names = authors.map((a) => {
      if (legal) return entity(a);
      const n = splitName(a);
      return join([n.given, n.family], ' ');
    });
    const who = names.length > 3 ? names[0] + ' e outros' : names.join(' e ');
    const head = join([who, isArticle || legal ? `‘${d.title}’` : d.title], ', ');
    if (isArticle || legal) return head + (y ? ` (${y})` : '') + (src ? ` ${src}` : '') + '.';
    const tail = join([src, y], ' ');
    return head + (tail ? ` (${tail})` : '') + '.';
  }

  // NP 405-1: APELIDO, Nome – Título. Fonte, ano.
  const names = authors.map((a) => {
    if (legal) return entity(a).toUpperCase();
    const n = splitName(a);
    return n.given ? `${n.family.toUpperCase()}, ${n.given}` : n.family.toUpperCase();
  });
  const who = names.join('; ');
  const tail = join([src, legal && d.date.length === 10 ? longDate(d.date) : y], ', ');
  return join([join([who, d.title], ' – '), tail], '. ') + '.';
}
