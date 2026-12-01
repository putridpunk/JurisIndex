/**
 * Sugere a ficha de decisão de um acórdão a partir do texto: o sentido da decisão, a questão, as normas e o sumário.
 * São palpites por palavras-chave, para a pessoa confirmar: nunca se guardam sem ela.
 */
import { norm } from '../public/norm.js';
import { findArticles } from './legal.js';

// o dispositivo costuma vir depois destas expressões
const MARKERS = /pelo exposto|termos em que|assim sendo|face ao exposto|decis[aã]o\s*:|acordam|decidem-se|delibera-se|dispositivo/gi;

// por ordem de prioridade: o mais específico primeiro
const OUTCOMES = [
  ['Parcialmente procedente', /parcialmente procedente|procedente em parte|procede em parte|parcial procedencia/],
  ['Parcialmente provido', /provimento parcial|parcial provimento|parcialmente provido|provido em parte/],
  ['Não provido', /nega(?:r|m|do)?-?(?:se)? provimento|nao (?:se )?(?:da|concede|merece) provimento|nao provid|julga(?:r|m)?-?(?:se)? improcedente o recurso|recurso improcedente|improcede o recurso/],
  ['Improcedente', /improcedente|improcede|absolv/],
  ['Provido', /(?:concede|concedem|conceder|conceder-se|da-se|dao-se|dar)\s*(?:-se)?\s*provimento|julga(?:r|m)?-?(?:se)? procedente o recurso|recurso procedente|procede o recurso|provido/],
  ['Procedente', /procedente|procede/],
  ['Confirmada', /confirma(?:r|m)?(?:-se)?\s+(?:a |o )?(?:decis[aã]o|senten[cç]a|ac[oó]rd[aã]o)|confirmam-se|confirma-se/],
  ['Revogada', /revoga(?:r|m)?(?:-se)?\s+(?:a |o )?(?:decis[aã]o|senten[cç]a|ac[oó]rd[aã]o)|revogam-se|revoga-se/],
  ['Anulada', /anula(?:r|m)?(?:-se)?\s+(?:a |o )?(?:decis[aã]o|senten[cç]a|ac[oó]rd[aã]o|julgamento)|declara(?:r|m)?-?(?:se)? nul/],
];

/** Parte final do texto, de onde se lê a decisão: a seguir à última expressão de dispositivo (ou os últimos 3000 caracteres). */
export function dispositive(text) {
  const t = String(text ?? '');
  let at = -1;
  for (const m of t.matchAll(MARKERS)) at = m.index;
  const from = at >= 0 && t.length - at < 6000 ? at : Math.max(0, t.length - 3000);
  return t.slice(from);
}

export function detectOutcome(text) {
  const tail = norm(dispositive(text));
  for (const [label, re] of OUTCOMES) if (re.test(tail)) return label;
  return '';
}

const sentence = (t, from, max = 420) => {
  const rest = t.slice(from).replace(/\s+/g, ' ').trim();
  const end = rest.search(/[.?!](?:\s|$)/);
  return (end > 15 && end < max ? rest.slice(0, end + 1) : rest.slice(0, max).replace(/\s\S*$/, '…')).trim();
};

/** A questão a decidir, quando o acórdão a anuncia («a questão a decidir é…», «cumpre apreciar…»). */
export function detectQuestion(text) {
  const t = String(text ?? '');
  const n = norm(t);
  const m = /(?:quest(?:ao|oes) (?:a decidir|decidenda|a apreciar|que se coloca|em apreciacao|submetida)|cumpre (?:apreciar|decidir)|importa (?:apreciar|decidir)|cabe (?:apreciar|decidir))\s*(?:e|sao|consiste em|consiste|reside em|:|-)?\s*/.exec(n);
  if (!m) return '';
  return sentence(t, m.index + m[0].length);
}

/** O sumário, quando existe: dá o fundamento já resumido pelo próprio tribunal. */
export function detectSummary(text) {
  const t = String(text ?? '');
  const m = /(?:^|\n)\s*sum[aá]rio\s*:?\s*/i.exec(t);
  if (!m) return '';
  const body = t.slice(m.index + m[0].length, m.index + m[0].length + 900).split(/\n[ \t]*\n/)[0].replace(/\s+/g, ' ').trim(); // o sumário acaba na primeira linha em branco
  return body.length >= 900 ? body.replace(/\s\S*$/, '…') : body;
}

/** «arts. 483.º e 798.º do Código Civil» para os diplomas mais citados. */
export function detectNorms(text) {
  const byCode = new Map();
  for (const a of findArticles(text)) {
    const c = byCode.get(a.codeKey) || { label: a.codeLabel, n: 0, arts: [] };
    c.n += a.n; c.arts.push(a);
    byCode.set(a.codeKey, c);
  }
  return [...byCode.values()].sort((p, q) => q.n - p.n).slice(0, 3).map((c) => {
    const arts = c.arts.sort((p, q) => q.n - p.n).slice(0, 6).map((a) => `${a.art}.º`);
    const list = arts.length > 1 ? `${arts.slice(0, -1).join(', ')} e ${arts.at(-1)}` : arts[0];
    return `${arts.length > 1 ? 'arts.' : 'art.'} ${list} do ${c.label}`.replace(/ do (Código|Lei|Decreto)/, ' do $1');
  }).join('; ');
}

export function suggestDecision(text) {
  return { outcome: detectOutcome(text), question: detectQuestion(text), grounds: detectSummary(text), norms: detectNorms(text) };
}
