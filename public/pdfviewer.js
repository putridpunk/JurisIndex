/**
 * Visualizador de PDF próprio (pdf.js): páginas carregadas só quando aparecem no ecrã, miniaturas, zoom,
 * pesquisa com realce do termo, e realces do utilizador (guardados como excertos, com a página e as zonas).
 */
import { norm } from './norm.js';
import { CATS, catOf, catLabel } from './categories.js';

const BASE = '/vendor/pdfjs';
let libPromise = null;
function loadLib() {
  libPromise ??= import(`${BASE}/build/pdf.min.mjs`).then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = `${BASE}/build/pdf.worker.min.mjs`;
    if (!document.querySelector('link[data-pdfcss]')) {
      const l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = `${BASE}/web/pdf_viewer.css`; l.dataset.pdfcss = '1';
      document.head.append(l);
    }
    return lib;
  });
  return libPromise;
}

const PEN = { preto: '#1a1a1a', vermelho: '#d91a1a', azul: '#1a59d9', verde: '#1a9940', amarelo: 'rgba(255,214,0,.55)' };
const PEN_WIDTH = { fina: 0.0025, media: 0.005, grossa: 0.011 }; // fração da largura da página (igual ao PDF exportado)
const COLORS = { amarelo: 'rgba(255, 214, 0, .45)', verde: 'rgba(60, 200, 90, .4)', azul: 'rgba(60, 140, 255, .38)', rosa: 'rgba(255, 90, 160, .38)' };
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

/**
 * @param host     elemento onde desenhar
 * @param opts     { url, page, query, annotations, onHighlight({page, quote, rects, color}), onPage(n) }
 */
export async function mountPdfViewer(host, opts) {
  const pdfjs = await loadLib();
  const task = pdfjs.getDocument({ url: opts.url, cMapUrl: `${BASE}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${BASE}/standard_fonts/`, wasmUrl: `${BASE}/wasm/`, iccUrl: `${BASE}/iccs/` });
  const pdf = await task.promise;

  host.innerHTML = '';
  host.classList.add('pdfv');
  const bar = el('div', 'pdfv-bar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Controlos do documento');
  bar.innerHTML = `
    <button type="button" class="btn sm" data-a="thumbs" aria-pressed="false">Miniaturas</button>
    <button type="button" class="btn sm" data-a="prev" aria-label="Página anterior" title="Página anterior">‹</button>
    <label class="pdfv-page">Página <input type="text" inputmode="numeric" data-a="page" value="1" aria-label="Número da página"> de ${pdf.numPages}</label>
    <button type="button" class="btn sm" data-a="next" aria-label="Página seguinte" title="Página seguinte">›</button>
    <button type="button" class="btn sm" data-a="out" aria-label="Reduzir" title="Reduzir">−</button><output data-a="zoom">100%</output><button type="button" class="btn sm" data-a="in" aria-label="Aumentar" title="Aumentar">+</button>
    <button type="button" class="btn sm" data-a="fit" title="Ajustar à largura">Ajustar</button>
    <form class="pdfv-find" data-a="find"><label class="sr" for="pdfq">Procurar neste documento</label><input id="pdfq" type="search" placeholder="Procurar no documento" autocomplete="off">
      <button class="btn sm">Procurar</button><button type="button" class="btn sm" data-a="mprev" aria-label="Resultado anterior" title="Resultado anterior" disabled>‹</button><button type="button" class="btn sm" data-a="mnext" aria-label="Resultado seguinte" title="Resultado seguinte" disabled>›</button><span class="pdfv-count" aria-live="polite" data-a="count"></span></form>
    <button type="button" class="btn sm primary" data-a="hl" disabled>Realçar seleção</button>
    <button type="button" class="btn sm" data-a="more" aria-expanded="false" aria-controls="pdfmore">Mais</button>
    <div class="pdfv-more" id="pdfmore" hidden>
    <span class="pdfv-hl"><label for="pdfcolor">Categoria do realce</label><select id="pdfcolor" data-a="color">${Object.keys(COLORS).map((c) => `<option value="${c}">${CATS[c]}</option>`).join('')}</select>
      <label class="sr" for="pdfhlf">Mostrar realces</label><select id="pdfhlf" data-a="hlfilter"><option value="">Todos os realces</option>${Object.keys(COLORS).map((c) => `<option value="${c}">Só: ${CATS[c]}</option>`).join('')}</select></span>
    <span class="pdfv-pen"><button type="button" class="btn sm" data-a="pen" aria-pressed="false">Desenhar</button>
      <label class="sr" for="pencolor">Cor da caneta</label><select id="pencolor" data-a="pencolor" hidden>${Object.keys(PEN).map((c) => `<option>${c}</option>`).join('')}</select>
      <label class="sr" for="penwidth">Espessura</label><select id="penwidth" data-a="penwidth" hidden><option value="fina">fina</option><option value="media" selected>média</option><option value="grossa">grossa</option></select>
      <button type="button" class="btn sm" data-a="eraser" aria-pressed="false" hidden>Borracha</button>
      <button type="button" class="btn sm" data-a="undo" hidden disabled>Desfazer traço</button></span>
    </div>`;
  const body = el('div', 'pdfv-body');
  const thumbs = el('div', 'pdfv-thumbs');
  thumbs.hidden = true;
  const scroller = el('div', 'pdfv-scroll');
  scroller.tabIndex = 0;
  scroller.setAttribute('aria-label', 'Páginas do documento');
  body.append(thumbs, scroller);
  host.append(bar, body);
  const q = (a) => bar.querySelector(`[data-a="${a}"]`);

  /* ----- estado ----- */
  const first = await pdf.getPage(1);
  const baseSize = first.getViewport({ scale: 1 });
  const sizes = new Map([[1, baseSize]]);
  let fit = true, scale = 1, current = 1;
  let annotations = opts.annotations || [];
  let catFilter = ''; // categoria dos realces a mostrar ('' = todos)
  let drawings = opts.drawings || [];
  let tool = ''; // '' | 'pen' | 'eraser'
  const mine = []; // ids dos traços feitos nesta sessão (para «Desfazer traço»)
  let matches = [], matchIdx = -1, query = '';
  const pages = new Map(); // n → { box, canvas, tl, hl, rendered }
  const texts = new Map(); // n → texto (para pesquisar)
  const fitScale = () => Math.max(0.3, Math.min(3, (scroller.clientWidth - 36) / baseSize.width));
  const effScale = () => (fit ? fitScale() : scale);
  const sizeOf = (n) => { const b = sizes.get(n) || baseSize; return { w: b.width * effScale(), h: b.height * effScale() }; };

  /* ----- páginas ----- */
  for (let n = 1; n <= pdf.numPages; n++) {
    const box = el('div', 'pdfv-page');
    box.dataset.page = n;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', `Página ${n} de ${pdf.numPages}`);
    scroller.append(box);
    pages.set(n, { box, rendered: false, token: 0 });
  }
  const layout = () => {
    for (const [n, p] of pages) { const { w, h } = sizeOf(n); p.box.style.width = w + 'px'; p.box.style.height = h + 'px'; }
    q('zoom').textContent = Math.round(effScale() * 100) + '%';
  };

  async function render(n) {
    const p = pages.get(n);
    if (!p || p.rendered) return;
    p.rendered = true;
    const my = ++p.token;
    const page = await pdf.getPage(n);
    if (my !== p.token) return;
    const vp = page.getViewport({ scale: effScale() });
    sizes.set(n, page.getViewport({ scale: 1 }));
    p.box.style.width = vp.width + 'px';
    p.box.style.height = vp.height + 'px';
    p.box.innerHTML = '';
    const canvas = el('canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = vp.width + 'px';
    canvas.style.height = vp.height + 'px';
    const hl = el('div', 'pdfv-hlayer');
    const tl = el('div', 'textLayer');
    tl.style.setProperty('--scale-factor', vp.scale);
    const dl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    dl.setAttribute('class', 'pdfv-draw');
    dl.setAttribute('aria-hidden', 'true');
    p.box.append(canvas, hl, tl, dl);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
    if (my !== p.token) return;
    const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport: vp });
    await layer.render();
    if (my !== p.token) return;
    Object.assign(p, { canvas, hl, tl, layer, dl });
    bindDraw(n);
    paint(n);
  }
  function unrender(n) {
    const p = pages.get(n);
    if (!p || !p.rendered) return;
    p.token++;
    p.rendered = false;
    p.box.innerHTML = '';
    p.canvas = p.hl = p.tl = p.layer = p.dl = null;
  }

  // só se desenham as páginas perto do ecrã; as distantes libertam memória
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const n = +e.target.dataset.page;
      if (e.isIntersecting) render(n);
      else if (Math.abs(n - current) > 4) unrender(n);
    }
  }, { root: scroller, rootMargin: '900px 0px' });
  pages.forEach((p) => io.observe(p.box));

  /* ----- realces (pesquisa e do utilizador) ----- */
  const rel = (r, box) => { const b = box.getBoundingClientRect(); return [(r.left - b.left) / b.width, (r.top - b.top) / b.height, r.width / b.width, r.height / b.height]; };
  function paint(n) {
    const p = pages.get(n);
    if (!p?.hl) return;
    paintDrawings(n);
    p.hl.innerHTML = '';
    const { w, h } = { w: p.box.clientWidth, h: p.box.clientHeight };
    for (const a of annotations) {
      if (a.page !== n) continue;
      if (catFilter && catOf(a.color) !== catFilter) continue;
      for (const [x, y, rw, rh] of a.rects || []) {
        const d = el('div', 'pdfv-mark');
        Object.assign(d.style, { left: x * w + 'px', top: y * h + 'px', width: rw * w + 'px', height: rh * h + 'px', background: COLORS[a.color] || COLORS.amarelo });
        d.title = [catLabel(a.color), a.quote, a.note].filter(Boolean).join(' — ');
        p.hl.append(d);
      }
    }
    if (query) searchRects(n).forEach((r, i) => {
      const d = el('div', 'pdfv-found');
      if (matches[matchIdx] && matches[matchIdx].page === n && matches[matchIdx].k === i) d.classList.add('now');
      Object.assign(d.style, { left: r[0] * w + 'px', top: r[1] * h + 'px', width: r[2] * w + 'px', height: r[3] * h + 'px' });
      p.hl.append(d);
    });
  }

  /* ----- desenho à mão livre ----- */
  const NS = 'http://www.w3.org/2000/svg';
  const ptsAttr = (points, w, h) => points.map(([x, y]) => `${(x * w).toFixed(1)},${(y * h).toFixed(1)}`).join(' ');
  function strokeEl(d, w, h) {
    const e = document.createElementNS(NS, 'polyline');
    e.setAttribute('points', ptsAttr(d.points, w, h));
    e.setAttribute('fill', 'none');
    e.setAttribute('stroke', PEN[d.color] || PEN.preto);
    e.setAttribute('stroke-width', String(Math.max(1, PEN_WIDTH[d.width] * w)));
    e.setAttribute('stroke-linecap', 'round');
    e.setAttribute('stroke-linejoin', 'round');
    return e;
  }
  function paintDrawings(n) {
    const p = pages.get(n);
    if (!p?.dl) return;
    const w = p.box.clientWidth, h = p.box.clientHeight;
    p.dl.setAttribute('viewBox', `0 0 ${w} ${h}`);
    p.dl.replaceChildren();
    for (const d of drawings) {
      if (d.page !== n) continue;
      const e = strokeEl(d, w, h);
      e.dataset.id = d.id;
      p.dl.append(e);
    }
  }
  function syncTool() {
    const on = tool !== '';
    pages.forEach((p) => { p.dl?.classList.toggle('on', on); p.dl?.classList.toggle('erase', tool === 'eraser'); });
    q('pen').setAttribute('aria-pressed', String(on));
    for (const a of ['pencolor', 'penwidth', 'eraser', 'undo']) q(a).hidden = !on;
    q('eraser').setAttribute('aria-pressed', String(tool === 'eraser'));
    q('undo').disabled = !mine.length;
  }
  async function removeStroke(id) {
    try { await opts.onDeleteStroke?.(id); } catch { return; }
    drawings = drawings.filter((d) => d.id !== id);
    const k = mine.indexOf(id);
    if (k >= 0) mine.splice(k, 1);
    pages.forEach((_, n) => paintDrawings(n));
    q('undo').disabled = !mine.length;
  }
  function bindDraw(n) {
    const dl = pages.get(n)?.dl;
    if (!dl) return;
    dl.classList.toggle('on', tool !== '');
    dl.classList.toggle('erase', tool === 'eraser');
    let cur = null, live = null;
    const pos = (e) => { const b = dl.getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height]; };
    dl.addEventListener('pointerdown', (e) => {
      if (tool === 'eraser') {
        const t = e.target.closest?.('polyline');
        if (t) removeStroke(+t.dataset.id);
        return;
      }
      if (tool !== 'pen') return;
      e.preventDefault();
      dl.setPointerCapture(e.pointerId);
      cur = { page: n, color: q('pencolor').value, width: q('penwidth').value, points: [pos(e)] };
      live = strokeEl(cur, dl.clientWidth, dl.clientHeight);
      dl.append(live);
    });
    dl.addEventListener('pointermove', (e) => {
      if (!cur) return;
      const pt = pos(e), last = cur.points.at(-1);
      if (Math.hypot((pt[0] - last[0]) * dl.clientWidth, (pt[1] - last[1]) * dl.clientHeight) < 2) return; // ignora micro-movimentos
      cur.points.push(pt);
      live.setAttribute('points', ptsAttr(cur.points, dl.clientWidth, dl.clientHeight));
    });
    const end = async () => {
      if (!cur) return;
      const stroke = cur;
      cur = null;
      live?.remove();
      live = null;
      if (stroke.points.length < 2) stroke.points.push([stroke.points[0][0] + 0.0004, stroke.points[0][1]]); // um toque = um ponto
      try {
        const saved = await opts.onStroke?.(stroke);
        if (saved?.id) { drawings.push(saved); mine.push(saved.id); paintDrawings(n); q('undo').disabled = false; }
      } catch { /* a mensagem de erro é mostrada por quem guarda */ }
    };
    dl.addEventListener('pointerup', end);
    dl.addEventListener('pointercancel', end);
  }

  // zonas dos resultados de pesquisa de uma página: percorre os pedaços de texto da camada de texto
  function searchRects(n) {
    const p = pages.get(n);
    if (!p?.layer || !query) return [];
    const divs = p.layer.textDivs, strs = p.layer.textContentItemsStr;
    const map = [];
    let full = '';
    strs.forEach((s, i) => { for (let k = 0; k < s.length; k++) map.push([i, k]); full += s; map.push([i, s.length]); full += ' '; });
    const out = [];
    const nf = norm(full), nq = norm(query);
    if (nf.length !== full.length) return out; // normalização mudou o comprimento: não dá para mapear (raro)
    for (let at = nf.indexOf(nq); at >= 0 && out.length < 200; at = nf.indexOf(nq, at + nq.length)) {
      const a = map[at], b = map[Math.min(at + nq.length - 1, map.length - 1)];
      if (!a || !b) continue;
      try {
        const range = document.createRange();
        const na = divs[a[0]].firstChild, nb = divs[b[0]].firstChild;
        range.setStart(na, Math.min(a[1], na.length));
        range.setEnd(nb, Math.min(b[1] + 1, nb.length));
        for (const r of range.getClientRects()) if (r.width > 1) out.push(rel(r, p.box));
      } catch { /* pedaço sem texto */ }
    }
    return out;
  }

  /* ----- pesquisa ----- */
  async function textOf(n) {
    if (!texts.has(n)) {
      const t = await (await pdf.getPage(n)).getTextContent();
      texts.set(n, norm(t.items.map((i) => i.str).join(' ')));
    }
    return texts.get(n);
  }
  async function search(text) {
    query = String(text || '').trim();
    matches = []; matchIdx = -1;
    pages.forEach((_, n) => paint(n));
    q('count').textContent = '';
    for (const b of ['mprev', 'mnext']) q(b).disabled = true;
    if (!query) return 0;
    const nq = norm(query);
    q('count').textContent = 'A procurar…';
    for (let n = 1; n <= pdf.numPages; n++) {
      const t = await textOf(n);
      let k = 0;
      for (let at = t.indexOf(nq); at >= 0; at = t.indexOf(nq, at + nq.length)) matches.push({ page: n, k: k++ });
    }
    q('count').textContent = matches.length ? `${matches.length} resultado${matches.length === 1 ? '' : 's'}` : 'Sem resultados';
    for (const b of ['mprev', 'mnext']) q(b).disabled = !matches.length;
    if (matches.length) step(1);
    return matches.length;
  }
  async function step(d) {
    if (!matches.length) return;
    // começa no primeiro resultado a partir da página atual
    matchIdx = matchIdx < 0 ? Math.max(0, matches.findIndex((m) => m.page >= current)) : (matchIdx + d + matches.length) % matches.length;
    const m = matches[matchIdx];
    q('count').textContent = `Resultado ${matchIdx + 1} de ${matches.length} (página ${m.page})`;
    await goto(m.page, true);
    pages.forEach((_, n) => paint(n));
    scroller.querySelector('.pdfv-found.now')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  /* ----- navegação, zoom, miniaturas ----- */
  async function goto(n, keepScroll) {
    n = Math.max(1, Math.min(pdf.numPages, Math.floor(n) || 1));
    current = n;
    q('page').value = n;
    await render(n);
    if (!keepScroll || !scroller.querySelector('.pdfv-found.now')) scroller.scrollTo({ top: pages.get(n).box.offsetTop - 8, behavior: 'auto' });
    opts.onPage?.(n);
  }
  scroller.addEventListener('scroll', () => {
    const mid = scroller.scrollTop + scroller.clientHeight / 3;
    let best = 1;
    for (const [n, p] of pages) if (p.box.offsetTop <= mid) best = n; else break;
    if (best !== current) { current = best; q('page').value = best; opts.onPage?.(best); }
  }, { passive: true });
  const setZoom = (s, isFit) => {
    fit = isFit;
    scale = Math.max(0.3, Math.min(3, s));
    pages.forEach((_, n) => unrender(n));
    layout();
    const keep = current;
    requestAnimationFrame(() => { scroller.scrollTop = pages.get(keep).box.offsetTop - 8; });
    io.disconnect(); pages.forEach((p) => io.observe(p.box));
  };
  const onResize = () => { if (fit) setZoom(0, true); };
  window.addEventListener('resize', onResize);

  let thumbsBuilt = false;
  function buildThumbs() {
    thumbsBuilt = true;
    const tio = new IntersectionObserver((es) => es.forEach(async (e) => {
      if (!e.isIntersecting || e.target.dataset.done) return;
      e.target.dataset.done = '1';
      const page = await pdf.getPage(+e.target.dataset.page);
      const vp = page.getViewport({ scale: 140 / baseSize.width });
      const c = el('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      e.target.prepend(c);
    }), { root: thumbs, rootMargin: '300px' });
    for (let n = 1; n <= pdf.numPages; n++) {
      const b = el('button', 'pdfv-thumb', `<span>${n}</span>`);
      b.type = 'button'; b.dataset.page = n; b.setAttribute('aria-label', `Ir para a página ${n}`);
      b.style.minHeight = (140 * baseSize.height / baseSize.width) + 'px';
      b.onclick = () => goto(n);
      thumbs.append(b); tio.observe(b);
    }
  }

  /* ----- seleção → realce do utilizador ----- */
  let pending = null;
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    pending = null;
    if (sel && !sel.isCollapsed && sel.rangeCount && scroller.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      const box = (range.startContainer.parentElement || range.startContainer).closest?.('.pdfv-page');
      if (box && box.contains(range.endContainer)) {
        const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1).map((r) => rel(r, box));
        if (rects.length && sel.toString().trim()) pending = { page: +box.dataset.page, quote: sel.toString().replace(/\s+/g, ' ').trim(), rects };
      }
    }
    q('hl').disabled = !pending;
  });
  q('hl').onclick = () => {
    if (!pending) return;
    opts.onHighlight?.({ ...pending, color: q('color').value });
    window.getSelection().removeAllRanges();
  };

  /* ----- controlos ----- */
  q('prev').onclick = () => goto(current - 1);
  q('next').onclick = () => goto(current + 1);
  q('page').onchange = (e) => goto(e.target.value);
  q('in').onclick = () => setZoom(effScale() * 1.2, false);
  q('out').onclick = () => setZoom(effScale() / 1.2, false);
  q('fit').onclick = () => setZoom(0, true);
  q('thumbs').onclick = (e) => {
    thumbs.hidden = !thumbs.hidden;
    e.target.setAttribute('aria-pressed', String(!thumbs.hidden));
    if (!thumbs.hidden && !thumbsBuilt) buildThumbs();
    if (fit) setZoom(0, true);
  };
  q('more').onclick = () => {
    const open = bar.querySelector('#pdfmore').hidden;
    bar.querySelector('#pdfmore').hidden = !open;
    q('more').setAttribute('aria-expanded', String(open));
    q('more').textContent = open ? 'Menos' : 'Mais';
  };
  q('pen').onclick = () => { tool = tool ? '' : 'pen'; syncTool(); };
  q('eraser').onclick = () => { tool = tool === 'eraser' ? 'pen' : 'eraser'; syncTool(); };
  q('undo').onclick = () => { const id = mine.at(-1); if (id) removeStroke(id); };
  q('find').onsubmit = (e) => { e.preventDefault(); search(bar.querySelector('#pdfq').value); };
  q('hlfilter').onchange = (e) => { catFilter = e.target.value; pages.forEach((_, n) => paint(n)); };
  q('mprev').onclick = () => step(-1);
  q('mnext').onclick = () => step(1);

  layout();
  // «phrase»: a frase exata a assinalar; se não se encontrar no texto do PDF, usa-se a pesquisa por palavras («query»)
  const firstQ = opts.phrase || opts.query;
  if (firstQ) { bar.querySelector('#pdfq').value = firstQ; }
  await goto(opts.page || 1);
  if (firstQ && !(await search(firstQ)) && opts.phrase && opts.query) { bar.querySelector('#pdfq').value = opts.query; await search(opts.query); }

  return {
    goto: (n) => goto(n),
    search,
    setDrawings(list) { drawings = list || []; pages.forEach((_, n) => paintDrawings(n)); },
    setAnnotations(list) { annotations = list || []; pages.forEach((_, n) => paint(n)); },
    get page() { return current; },
    destroy() { io.disconnect(); window.removeEventListener('resize', onResize); task.destroy?.(); host.innerHTML = ''; },
  };
}
