/**
 * Reconhecimento de identificadores jurídicos (diplomas, números de processo, ECLI) e citações.
 * É heurístico: serve para sugerir ligações entre documentos, nunca para as impor.
 */
import { norm } from './util.js';

const TYPE_LABEL = {
  'decreto-lei': 'Decreto-Lei', 'decreto-legislativo-regional': 'Decreto Legislativo Regional', 'decreto-regulamentar': 'Decreto Regulamentar',
  decreto: 'Decreto', 'lei-organica': 'Lei Orgânica', lei: 'Lei', portaria: 'Portaria', regulamento: 'Regulamento', diretiva: 'Diretiva',
  'resolucao-do-conselho-de-ministros': 'Resolução do Conselho de Ministros',
};
const slugType = (t) => {
  const s = norm(t).replace(/directiva/, 'diretiva').replace(/[ -]+/g, '-');
  return TYPE_LABEL[s] ? s : 'lei';
};
const year4 = (y) => {
  if (y.length === 4) return y;
  const n = +y;
  return String(n <= 30 ? 2000 + n : 1900 + n);
};

const DIPLOMA_RE = /\b(Decreto[- ]Lei|Decreto Legislativo Regional|Decreto Regulamentar|Decreto|Lei Org[âa]nica|Lei|Portaria|Regulamento|Diretiva|Directiva|Resolu[çc][ãa]o do Conselho de Ministros)\s*(?:\((?:UE|CE|CEE|Euratom)(?:,\s*Euratom)?\)\s*)?(?:n\.?\s*[ºo°.]{0,2}\s*)?(\d{1,5})(?:-[A-Z])?\s*\/\s*(\d{2,4})(\/(?:CE|CEE|UE))?/gi;
const PROCESS_RE = /\b\d{1,5}\/\d{2}\.\d[A-Za-z0-9]{2,8}(?:\.[A-Za-z0-9]{1,6}){0,4}(?:-[A-Za-z0-9]{1,4})?\b/g;
const ECLI_RE = /\bECLI:[A-Z]{2}:[A-Za-z0-9]{1,10}:\d{4}:[A-Za-z0-9.\-]{1,40}/g;

// diplomas conhecidos que são normalmente citados pelo nome
const ALIASES = [
  ['codigo civil', 'decreto-lei', 47344, 1966, 'Código Civil'],
  ['codigo penal', 'decreto-lei', 400, 1982, 'Código Penal'],
  ['codigo de processo civil', 'lei', 41, 2013, 'Código de Processo Civil'],
  ['codigo de processo penal', 'decreto-lei', 78, 1987, 'Código de Processo Penal'],
  ['codigo do trabalho', 'lei', 7, 2009, 'Código do Trabalho'],
  ['codigo das sociedades comerciais', 'decreto-lei', 262, 1986, 'Código das Sociedades Comerciais'],
  ['codigo da insolvencia e da recuperacao de empresas', 'decreto-lei', 53, 2004, 'CIRE'],
  ['codigo do procedimento administrativo', 'decreto-lei', 4, 2015, 'Código do Procedimento Administrativo'],
  ['regulamento geral sobre a protecao de dados', 'regulamento', 679, 2016, 'RGPD (Regulamento (UE) 2016/679)'],
  ['rgpd', 'regulamento', 679, 2016, 'RGPD (Regulamento (UE) 2016/679)'],
];

function diplomaFrom(m) {
  const type = slugType(m[1]);
  let number = m[2];
  let year = m[3];
  const euYearFirst = (type === 'regulamento' || type === 'diretiva') && (year.length <= 3 && (number.length === 4 || m[4]));
  if (euYearFirst || ((type === 'regulamento' || type === 'diretiva') && number.length === 4)) [number, year] = [year, number];
  const y = year4(year);
  if (+y < 1800 || +y > 2100) return null;
  number = String(+number);
  const key = `${type}:${number}:${y}`;
  const label = `${TYPE_LABEL[type]} n.º ${number}/${y}`;
  return { type: 'diploma', key, label };
}

export function findDiplomas(text) {
  const out = new Map();
  for (const m of text.matchAll(DIPLOMA_RE)) {
    const d = diplomaFrom(m);
    if (d && !out.has(d.key)) out.set(d.key, { ...d, index: m.index });
  }
  return [...out.values()];
}

function aliasHits(text) {
  const n = ' ' + norm(text).replace(/[^a-z0-9]+/g, ' ') + ' ';
  return ALIASES.filter(([a]) => n.includes(' ' + a + ' ')).map(([, t, num, y, label]) => ({ type: 'diploma', key: `${t}:${num}:${y}`, label }));
}

/**
 * @param text texto integral
 * @param opts { nature, title }
 * @returns { ids, cites } — `ids` identificam o próprio documento; `cites` são os diplomas/processos que cita.
 */
export function analyzeLegal(text, { nature = '', title = '' } = {}) {
  const head = text.slice(0, 2500);
  const isLaw = norm(nature).startsWith('legislacao');
  const ids = new Map();
  const add = (map, r) => map.has(r.key) || map.set(r.key, r);

  if (isLaw) {
    const first = findDiplomas(head)[0];
    if (first) add(ids, first);
    for (const a of aliasHits(title)) add(ids, a);
  }
  for (const m of head.matchAll(PROCESS_RE)) add(ids, { type: 'processo', key: 'proc:' + m[0].toUpperCase(), label: 'Processo n.º ' + m[0].toUpperCase() });
  for (const m of head.matchAll(ECLI_RE)) add(ids, { type: 'ecli', key: 'ecli:' + m[0].toUpperCase(), label: m[0].toUpperCase() });

  const cites = new Map();
  for (const d of findDiplomas(text)) if (!ids.has(d.key)) add(cites, d);
  for (const a of aliasHits(text)) if (!ids.has(a.key)) add(cites, a);
  for (const m of text.matchAll(PROCESS_RE)) {
    const key = 'proc:' + m[0].toUpperCase();
    if (!ids.has(key)) add(cites, { type: 'processo', key, label: 'Processo n.º ' + m[0].toUpperCase() });
  }
  for (const m of text.matchAll(ECLI_RE)) {
    const key = 'ecli:' + m[0].toUpperCase();
    if (!ids.has(key)) add(cites, { type: 'ecli', key, label: m[0].toUpperCase() });
  }
  const strip = ({ type, key, label }) => ({ type, key, label });
  return { ids: [...ids.values()].map(strip), cites: [...cites.values()].slice(0, 60).map(strip) };
}
