/** Comparação de dois textos: primeiro por parágrafos, depois, nos parágrafos alterados, palavra a palavra. */
import { norm } from './util.js';

const MAX_CELLS = 16_000_000; // limite do quadro de comparação (parágrafos × parágrafos)
const MAX_WORD_CELLS = 4_000_000;

const paragraphs = (t) => String(t).split(/\n+/).map((p) => p.trim()).filter(Boolean);
const key = (p) => norm(p).replace(/[^a-z0-9 ]/g, '');

/** Subsequência comum mais longa, devolve os pares de índices alinhados. */
function lcs(a, b, same, cap) {
  const n = a.length, m = b.length;
  if (n * m > cap) return null;
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    dp[i * w + j] = same(a[i], b[j]) ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
  }
  const pairs = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (same(a[i], b[j])) { pairs.push([i, j]); i++; j++; }
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
    else j++;
  }
  return pairs;
}

const words = (p) => p.split(/(\s+)/).filter((x) => x !== '');
function wordDiff(a, b) {
  const wa = words(a), wb = words(b);
  const pairs = lcs(wa, wb, (x, y) => x === y, MAX_WORD_CELLS);
  if (!pairs) return [{ t: 'del', v: a }, { t: 'ins', v: b }];
  const out = [];
  let i = 0, j = 0;
  const push = (t, v) => { const l = out.at(-1); l && l.t === t ? (l.v += v) : out.push({ t, v }); };
  for (const [pi, pj] of [...pairs, [wa.length, wb.length]]) {
    while (i < pi) push('del', wa[i++]);
    while (j < pj) push('ins', wb[j++]);
    if (pi < wa.length) { push('same', wa[pi]); i++; j++; }
  }
  return out;
}

const similarity = (a, b) => {
  const sa = new Set(key(a).split(' ')), sb = new Set(key(b).split(' '));
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  return inter / (sa.size + sb.size - inter || 1);
};

/**
 * @returns {{ops: Array, stats: {same:number, ins:number, del:number, mod:number}}}
 * ops: {type:'same', text} | {type:'ins', text} | {type:'del', text} | {type:'mod', words:[{t,v}]}
 */
export function compareTexts(aText, bText) {
  const A = paragraphs(aText), B = paragraphs(bText);
  const pairs = lcs(A, B, (x, y) => key(x) === key(y), MAX_CELLS);
  if (!pairs) throw new Error('Os documentos são demasiado grandes para comparar de uma só vez.');
  const ops = [];
  const stats = { same: 0, ins: 0, del: 0, mod: 0 };
  let i = 0, j = 0;
  const flush = (ei, ej) => {
    const dels = A.slice(i, ei), inss = B.slice(j, ej);
    const used = new Set();
    // junta parágrafos removidos e acrescentados que são parecidos: são o mesmo parágrafo alterado
    for (const d of dels) {
      let best = -1, score = 0.4;
      inss.forEach((x, k) => { if (!used.has(k)) { const s = similarity(d, x); if (s > score) { score = s; best = k; } } });
      if (best >= 0) { used.add(best); ops.push({ type: 'mod', words: wordDiff(d, inss[best]) }); stats.mod++; }
      else { ops.push({ type: 'del', text: d }); stats.del++; }
    }
    inss.forEach((x, k) => { if (!used.has(k)) { ops.push({ type: 'ins', text: x }); stats.ins++; } });
  };
  for (const [pi, pj] of pairs) {
    flush(pi, pj);
    ops.push({ type: 'same', text: A[pi] });
    stats.same++;
    i = pi + 1; j = pj + 1;
  }
  flush(A.length, B.length);
  return { ops, stats };
}
