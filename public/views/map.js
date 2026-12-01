import { view, $, $$, esc, api, qs, plural, fmtDate, go } from '../core.js';

const W = 1000, H = 640;

/** Disposição por forças (Fruchterman-Reingold), determinística: os mesmos dados dão sempre o mesmo desenho. */
export function layout(nodes, edges, iterations = 260) {
  const n = nodes.length;
  const pos = nodes.map((_, i) => { const a = (2 * Math.PI * i) / Math.max(1, n); return { x: W / 2 + Math.cos(a) * W * 0.35, y: H / 2 + Math.sin(a) * H * 0.35, dx: 0, dy: 0 }; });
  const idx = new Map(nodes.map((nd, i) => [nd.id, i]));
  const links = edges.map((e) => [idx.get(e.from), idx.get(e.to)]).filter(([a, b]) => a !== undefined && b !== undefined);
  const k = Math.min(170, Math.sqrt((W * H) / Math.max(1, n)) * 0.75); // com poucos nós, ficam juntos em vez de irem para os cantos
  let t = W / 8;
  for (let it = 0; it < iterations; it++) {
    for (const p of pos) { p.dx = 0; p.dy = 0; }
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y;
        let d = Math.hypot(dx, dy);
        if (d < 0.01) { dx = ((i * 7 + j) % 5) - 2 || 1; dy = ((i + j * 3) % 5) - 2 || 1; d = Math.hypot(dx, dy); }
        const f = (k * k) / d;
        pos[i].dx += (dx / d) * f; pos[i].dy += (dy / d) * f;
        pos[j].dx -= (dx / d) * f; pos[j].dy -= (dy / d) * f;
      }
    }
    for (const [a, b] of links) {
      const dx = pos[a].x - pos[b].x, dy = pos[a].y - pos[b].y, d = Math.max(0.01, Math.hypot(dx, dy));
      const f = (d * d) / k;
      pos[a].dx -= (dx / d) * f; pos[a].dy -= (dy / d) * f;
      pos[b].dx += (dx / d) * f; pos[b].dy += (dy / d) * f;
    }
    for (const p of pos) { // um pouco de gravidade para não afastar os isolados
      p.dx += (W / 2 - p.x) * 0.02; p.dy += (H / 2 - p.y) * 0.02;
      const d = Math.max(0.01, Math.hypot(p.dx, p.dy)), m = Math.min(d, t);
      p.x = Math.min(W - 110, Math.max(110, p.x + (p.dx / d) * m)); // margem para as etiquetas
      p.y = Math.min(H - 40, Math.max(40, p.y + (p.dy / d) * m));
    }
    t *= 0.985;
  }
  // centra o desenho na área
  if (pos.length) {
    const minX = Math.min(...pos.map((p) => p.x)), maxX = Math.max(...pos.map((p) => p.x)), minY = Math.min(...pos.map((p) => p.y)), maxY = Math.max(...pos.map((p) => p.y));
    const ox = W / 2 - (minX + maxX) / 2, oy = H / 2 - (minY + maxY) / 2;
    for (const p of pos) { p.x += ox; p.y += oy; }
  }
  return pos;
}

const hue = (s) => { let h = 0; for (const c of String(s || 'x')) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const short = (s, n = 26) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export default async function map({ params, live }) {
  const [data, cols] = await Promise.all([api('/citation-map?' + qs({ collection: params.collection })), api('/collections')]);
  if (!live()) return;
  const { nodes, edges } = data;
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  const docs = nodes.filter((n) => n.type === 'doc');
  const title = (n) => (n.type === 'doc' ? n.title : n.label);
  view.innerHTML = `
    <div class="page-head"><div><h1>Mapa de citações</h1><p>Mostra que documentos citam que documentos da biblioteca (setas), e os diplomas citados por vários deles (quadrados). Clique num círculo para o abrir.</p></div>
      <div class="actions"><div class="field" style="margin:0"><label for="mapCol">Mostrar</label><select id="mapCol"><option value="">Toda a biblioteca</option>${cols.map((c) => `<option value="${c.id}" ${String(c.id) === params.collection ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div></div>
    ${!edges.length ? `<div class="card empty"><h2>Ainda não há citações entre documentos</h2><p>O mapa aparece quando um documento (por exemplo, um acórdão) cita o número de processo ou o diploma de outro documento que também está na biblioteca.${docs.length ? ` Entretanto, os ${docs.length} documentos ${params.collection ? 'desta coleção' : ''} estão listados abaixo.` : ''}</p></div>` : `
    <div class="mapbox"><svg id="mapSvg" viewBox="0 0 ${W} ${H}" role="group" aria-label="Mapa de citações: ${plural(docs.length, 'documento', 'documentos')} e ${plural(edges.length, 'ligação', 'ligações')}. A lista abaixo tem a mesma informação em texto."></svg></div>
    <p class="hint" id="mapInfo" aria-live="polite">${data.total > data.shown ? `Mostram-se os ${data.shown} documentos mais ligados, de ${data.total}. Escolha uma coleção para ver menos.` : ''}</p>
    <div class="legend hint">Círculos: documentos (maiores = mais citados). Quadrados: diplomas citados por vários documentos. Setas: «cita».</div>`}
    <section class="related"><div class="section-title"><h2>Quem cita quem (em texto)</h2></div>
      ${nodes.length ? `<div class="list">${nodes.map((n) => {
        const out = edges.filter((e) => e.from === n.id).map((e) => nodes.find((x) => x.id === e.to)).filter(Boolean);
        const inn = edges.filter((e) => e.to === n.id).map((e) => nodes.find((x) => x.id === e.from)).filter(Boolean);
        const link = (x) => (x.type === 'doc' ? `<a href="#/doc/${x.docId}">${esc(x.title)}</a>` : esc(x.label));
        return `<div class="item"><div class="t">${link(n)}</div><div class="m">${n.type === 'doc' ? [n.nature, fmtDate(n.date)].filter(Boolean).map(esc).join(' · ') : 'Citado por vários documentos'}</div>
          ${out.length ? `<div class="m"><b>Cita:</b> ${out.map(link).join('; ')}</div>` : ''}${inn.length ? `<div class="m"><b>Citado por:</b> ${inn.map(link).join('; ')}</div>` : ''}
          ${!out.length && !inn.length ? '<div class="m muted">Sem ligações.</div>' : ''}</div>`;
      }).join('')}</div>` : '<p class="none">Nenhum documento para mostrar.</p>'}</section>`;
  $('#mapCol').onchange = (e) => go('/mapa', { collection: e.target.value });
  const svg = $('#mapSvg');
  if (!svg) return;

  const lay = layout(nodes, edges);
  const at = new Map(nodes.map((n, i) => [n.id, lay[i]]));
  const radius = (n) => (n.type === 'doc' ? 7 + 3 * Math.sqrt(n.citedBy) : 9);
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); parent?.append(e); return e; };
  const defs = mk('defs', {}, svg);
  const marker = mk('marker', { id: 'arr', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' }, defs);
  mk('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'currentColor' }, marker);
  const gE = mk('g', { class: 'm-edges' }, svg), gN = mk('g', { class: 'm-nodes' }, svg);
  const edgeEls = edges.map((e) => {
    const a = at.get(e.from), b = at.get(e.to);
    if (!a || !b) return null;
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.max(1, Math.hypot(dx, dy));
    const rb = radius(nodes.find((n) => n.id === e.to)) + 3;
    const el = mk('line', { x1: a.x, y1: a.y, x2: b.x - (dx / d) * rb, y2: b.y - (dy / d) * rb, 'marker-end': 'url(#arr)', class: 'm-edge' }, gE);
    return { el, e };
  }).filter(Boolean);
  const focus = (id) => {
    const near = new Set(id ? [id] : []);
    for (const { e } of edgeEls) if (e.from === id) near.add(e.to); else if (e.to === id) near.add(e.from);
    $$('.m-node', svg).forEach((g) => g.classList.toggle('dim', !!id && !near.has(g.dataset.id)));
    edgeEls.forEach(({ el, e }) => el.classList.toggle('dim', !!id && e.from !== id && e.to !== id));
  };
  for (const n of nodes) {
    const p = at.get(n.id), r = radius(n);
    const g = mk('g', { class: 'm-node', 'data-id': n.id, tabindex: '0', role: n.type === 'doc' ? 'link' : 'img', 'aria-label': `${title(n)}${n.type === 'doc' ? `. Cita ${n.cites}, citado ${n.citedBy} vezes` : `. Citado por ${n.n} documentos`}`, transform: `translate(${p.x},${p.y})` }, gN);
    mk('title', {}, g).textContent = title(n);
    if (n.type === 'doc') mk('circle', { r, fill: `hsl(${hue(n.nature)} 55% 48%)`, stroke: '#fff', 'stroke-width': '2' }, g);
    else mk('rect', { x: -r, y: -r, width: 2 * r, height: 2 * r, rx: '3', fill: '#8a6d3b', stroke: '#fff', 'stroke-width': '2' }, g);
    const t = mk('text', { y: r + 14, 'text-anchor': 'middle', class: 'm-label' }, g);
    t.textContent = short(title(n));
    g.addEventListener('mouseenter', () => focus(n.id)); g.addEventListener('mouseleave', () => focus(''));
    g.addEventListener('focus', () => focus(n.id)); g.addEventListener('blur', () => focus(''));
    if (n.type === 'doc') {
      g.addEventListener('click', () => go('/doc/' + n.docId));
      g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go('/doc/' + n.docId); } });
    }
  }
  if (params.focus) focus(`d${params.focus}`);
  void linked;
}
