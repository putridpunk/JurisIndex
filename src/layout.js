/**
 * Reconstrói o texto de uma página de PDF pela posição das palavras, em vez da ordem em que foram escritas no ficheiro.
 * Resolve páginas em duas ou três colunas (acórdãos, artigos), tabelas simples e palavras cortadas no fim da linha.
 * Recebe os itens do pdf.js (`str`, `transform`, `width`, `height`) e devolve texto. Se a página tiver texto rodado,
 * devolve null e quem chama usa a ordem original.
 */

const MAX_GUTTERS = 2;

function toBoxes(items) {
  const boxes = [];
  let rotated = 0;
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const [a, b, , , e, f] = it.transform;
    const size = Math.hypot(a, b) || it.height || 10;
    if (Math.abs(b) > Math.abs(a) * 0.2) rotated++;
    boxes.push({ s: it.str, x: e, y: f, w: it.width || it.str.length * size * 0.5, size });
  }
  if (!boxes.length || rotated > boxes.length * 0.2) return null;
  return boxes;
}

/** Junta os itens da mesma linha (tolerância vertical) por ordem da esquerda para a direita. */
function toLines(boxes) {
  const sorted = [...boxes].sort((p, q) => q.y - p.y || p.x - q.x);
  const lines = [];
  for (const b of sorted) {
    const l = lines.find((ln) => Math.abs(ln.y - b.y) <= Math.max(2, ln.size * 0.45));
    if (l) { l.items.push(b); l.size = Math.max(l.size, b.size); } else lines.push({ y: b.y, size: b.size, items: [b] });
  }
  for (const l of lines) l.items.sort((p, q) => p.x - q.x);
  lines.sort((p, q) => q.y - p.y);
  return lines;
}

/** Cada linha parte-se em segmentos: grupos de palavras seguidas, separados por um vazio grande. */
function toSegments(line) {
  const segs = [];
  let cur = null;
  for (const it of line.items) {
    const gap = cur ? it.x - cur.x1 : 0;
    if (cur && gap < Math.max(10, line.size * 1.3)) {
      cur.text += (gap > line.size * 0.12 || /\s$/.test(cur.text) ? ' ' : '') + it.s.trim();
      cur.x1 = Math.max(cur.x1, it.x + it.w);
    } else {
      cur = { x0: it.x, x1: it.x + it.w, text: it.s.trim() };
      segs.push(cur);
    }
  }
  line.segs = segs;
}

/** Procura faixas verticais vazias (corredores entre colunas) que quase nenhum segmento atravessa. */
export function findGutters(lines, pageWidth, x0 = 0) {
  const segs = lines.flatMap((l) => l.segs);
  if (segs.length < 8) return [];
  const step = 2, n = Math.ceil(pageWidth / step);
  const cover = new Array(n).fill(0);
  for (const s of segs) for (let i = Math.max(0, Math.floor((s.x0 - x0) / step)); i <= Math.min(n - 1, Math.floor((s.x1 - x0) / step)); i++) cover[i]++;
  const limit = Math.max(1, Math.floor(segs.length * 0.06));
  const out = [];
  let i = Math.floor(n * 0.2);
  const end = Math.floor(n * 0.8);
  while (i < end) {
    if (cover[i] > limit) { i++; continue; }
    let j = i;
    while (j < end && cover[j] <= limit) j++;
    const width = (j - i) * step;
    const mid = x0 + ((i + j) / 2) * step;
    const left = segs.filter((s) => (s.x0 + s.x1) / 2 < mid).length, right = segs.length - left;
    // o corredor tem de ter largura de uma coluna a sério e texto dos dois lados
    if (width >= 12 && left >= segs.length * 0.25 && right >= segs.length * 0.25) out.push(mid);
    i = j;
  }
  return out.slice(0, MAX_GUTTERS);
}

const crosses = (seg, gutters) => gutters.some((g) => seg.x0 < g - 1 && seg.x1 > g + 1);
const colOf = (seg, gutters) => gutters.filter((g) => (seg.x0 + seg.x1) / 2 > g).length;

/** Linhas de tabela: duas ou mais linhas seguidas com o mesmo número de células (≥ 2) começadas nas mesmas posições. */
function markTables(lines) {
  const sig = (l) => (l.segs.length >= 2 ? l.segs.map((s) => Math.round(s.x0 / 8)) : null);
  for (let i = 0; i < lines.length; i++) {
    const a = sig(lines[i]);
    if (!a) continue;
    const near = (b) => b && b.length === a.length && b.every((v, k) => Math.abs(v - a[k]) <= 1);
    if (near(sig(lines[i - 1] ?? { segs: [] })) || near(sig(lines[i + 1] ?? { segs: [] }))) lines[i].table = true;
  }
}

const lineText = (l, table) => l.segs.map((s) => s.text).join(table && l.table ? ' | ' : ' ');

function render(lines, tableMode) {
  const out = [];
  let prev = null;
  for (const l of lines) {
    const gap = prev ? prev.y - l.y : 0;
    if (prev && gap > prev.size * 2.1) out.push('');
    out.push(lineText(l, tableMode));
    prev = l;
  }
  return out;
}

/** Palavras cortadas no fim da linha («responsa-» + «bilidade») voltam a ser uma só. */
export function joinHyphens(text) {
  return text.replace(/(\p{L}{2,})-\n(\p{Ll}{2,})/gu, '$1$2');
}

export function layoutText(items, view = [0, 0, 595, 842]) {
  const boxes = toBoxes(items);
  if (!boxes) return null;
  const lines = toLines(boxes);
  lines.forEach(toSegments);
  const width = view[2] - view[0];
  // colunas de texto têm linhas compridas; células curtas e alinhadas são uma tabela (lê-se linha a linha)
  const lens = lines.flatMap((l) => l.segs.map((s) => s.text.length)).sort((p, q) => p - q);
  const gutters = (lens[Math.floor(lens.length / 2)] ?? 0) >= 28 ? findGutters(lines, width, view[0]) : [];
  let out;
  if (!gutters.length) {
    markTables(lines);
    out = render(lines, true);
  } else {
    // por faixas: as linhas que atravessam um corredor (títulos) separam blocos; em cada bloco lê-se coluna a coluna
    const cols = gutters.length + 1;
    out = [];
    let buf = Array.from({ length: cols }, () => []);
    const flush = () => {
      for (const c of buf) { if (c.length) { out.push(...render(c, false), ''); } }
      buf = Array.from({ length: cols }, () => []);
    };
    for (const l of lines) {
      if (l.segs.some((s) => crosses(s, gutters))) { flush(); out.push(...render([l], false), ''); continue; }
      const byCol = Array.from({ length: cols }, () => []);
      for (const s of l.segs) byCol[colOf(s, gutters)].push(s);
      byCol.forEach((segs, c) => { if (segs.length) buf[c].push({ ...l, segs }); });
    }
    flush();
  }
  return joinHyphens(out.join('\n'));
}
