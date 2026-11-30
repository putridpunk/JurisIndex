/* JurisIndex — frontend (sem dependências, sem build) */
const view = document.getElementById('view');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== false)).toString();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/* ---------- API ---------- */
async function api(url, opts = {}) {
  let r;
  try {
    r = await fetch('/api' + url, opts);
  } catch {
    throw new Error('Não foi possível comunicar com a aplicação. Verifique se continua aberta e tente novamente.');
  }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Ocorreu um problema inesperado. Tente novamente.');
  return data;
}
const jsonOpts = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/* ---------- componentes de interface ---------- */
function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), err ? 8000 : 4500);
}

/** Diálogo modal reutilizável. `fields` é HTML opcional; devolve os valores (objeto) ou null se cancelado. */
function dialog({ title, text = '', fields = '', ok = 'Confirmar', danger = false, cancel = 'Cancelar' }) {
  return new Promise((resolve) => {
    const d = $('#dlg');
    d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${fields}
      <div class="row"><button class="btn" value="cancel" formnovalidate>${esc(cancel)}</button>
      <button class="btn ${danger ? 'danger solid' : 'primary'}" value="ok">${esc(ok)}</button></div></form>`;
    d.onclose = () => {
      if (d.returnValue !== 'ok') return resolve(null);
      resolve(Object.fromEntries(new FormData($('form', d))));
    };
    d.returnValue = 'cancel';
    d.showModal();
    ($('input,select', d) || $('.btn.primary,.btn.solid', d)).focus();
  });
}
const confirmDlg = (title, text, ok = 'Confirmar', danger = true) => dialog({ title, text, ok, danger }).then((v) => v !== null);

const fmtSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const MONTHS = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return [day && +day, m && MONTHS[+m - 1], y].filter(Boolean).join(' ');
}
const fmtTs = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const extBadge = (e) => `<span class="extbadge ${esc(e)}">${esc(e.toUpperCase())}</span>`;
const short = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
const loading = (t = 'A carregar…') => (view.innerHTML = `<div class="loading"><span class="spin"></span>${t}</div>`);
const kwChips = (list, key = 'keywordIs') => list.map((k) => `<a class="chip" href="#/library?${qs({ [key]: k })}">${esc(k)}</a>`).join('');
const favMark = (d) => (d.favorite ? '<span class="fav" title="Favorito">★ Favorito</span>' : '');

function download(url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
}
const EXPORT_FIELDS = `<div class="field"><label for="x_fmt">Formato</label><select id="x_fmt" name="format">
  <option value="csv">Folha de cálculo (CSV, abre no Excel)</option>
  <option value="bibtex">BibTeX (gestores bibliográficos, LaTeX)</option>
  <option value="ris">RIS (Zotero, EndNote, Mendeley)</option></select></div>`;
async function exportDialog(what, query) {
  const v = await dialog({ title: 'Exportar referências', text: `Vai exportar a informação bibliográfica de ${what}.`, fields: EXPORT_FIELDS, ok: 'Exportar' });
  if (v) download('/api/export?' + qs({ ...query, format: v.format }));
}

/* ---------- router ---------- */
const routes = [
  [/^\/?$/, dashboard, '/'],
  [/^\/library$/, library, '/library'],
  [/^\/search$/, searchView, '/search'],
  [/^\/upload$/, uploadView, '/upload'],
  [/^\/organizar$/, organizeView, '/organizar'],
  [/^\/doc\/(\d+)$/, docView, '/library'],
];
let token = 0;
async function route() {
  const raw = location.hash.slice(1) || '/';
  const [path, query = ''] = raw.split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  const my = ++token;
  for (const [re, fn, nav] of routes) {
    const m = re.exec(path);
    if (!m) continue;
    const active = path === '/library' && params.favorite ? '/favorites' : nav;
    $$('[data-nav]').forEach((a) => {
      const on = a.dataset.nav === active;
      a.classList.toggle('active', on);
      on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    });
    $('#topQ').value = path === '/search' ? params.q || '' : '';
    view.onclick = null;
    try {
      await fn({ params, args: m.slice(1), live: () => my === token });
    } catch (e) {
      if (my === token) view.innerHTML = `<div class="notice err">${esc(e.message)}</div><a class="btn" href="#/">Voltar ao painel</a>`;
    }
    if (my === token) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); }
    return;
  }
  view.innerHTML = '<div class="empty"><h2>Página não encontrada</h2><a class="btn primary" href="#/">Voltar ao painel</a></div>';
}
window.addEventListener('hashchange', route);
const go = (path, params = {}) => (location.hash = '#' + path + (qs(params) ? '?' + qs(params) : ''));
const remember = (q) => { if (q) api('/history', jsonOpts('POST', { q })).catch(() => {}); };
const searchFor = (q) => { q = q.trim(); remember(q); go('/search', { q }); };
$('#topSearch').addEventListener('submit', (e) => { e.preventDefault(); searchFor($('#topQ').value); });
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); $('#topQ').focus(); }
});

/* ---------- facetas ---------- */
let facetCache = null;
async function getFacets(force) {
  if (!facetCache || force) facetCache = await api('/facets');
  return facetCache;
}
const invalidate = () => (facetCache = null);
const options = (list, sel, all) =>
  `<option value="">${all}</option>` +
  list.map((o) => `<option value="${esc(o.value)}" ${o.value.toLowerCase() === (sel || '').toLowerCase() ? 'selected' : ''}>${esc(o.value)} (${o.n})</option>`).join('');

/* ---------- lista compacta de documentos (painel, relacionados) ---------- */
function docList(items, empty, meta = (d) => [d.nature, d.author, fmtDate(d.date)]) {
  if (!items.length) return `<div class="list"><p class="none">${esc(empty)}</p></div>`;
  return `<div class="list">${items.map((d) => `<a class="item" href="#/doc/${d.id}">
    <div class="t">${extBadge(d.ext)}${esc(d.title)}${favMark(d)}</div>
    <div class="m">${meta(d).filter(Boolean).map(esc).join(' · ')}</div></a>`).join('')}</div>`;
}

/* ---------- painel ---------- */
async function dashboard({ live }) {
  loading();
  const [s, f, hist] = await Promise.all([api('/stats'), getFacets(true), api('/history')]);
  if (!live()) return;
  view.innerHTML = `
    <section class="hero">
      <h1>A sua biblioteca jurídica</h1>
      <p>${s.total ? `${plural(s.total, 'documento guardado', 'documentos guardados')}. ` : ''}Pesquise por título, autor, palavra-chave ou no texto integral dos documentos.</p>
      <form id="heroForm"><label class="sr" for="heroQ">Pesquisar</label><input id="heroQ" type="search" placeholder="O que procura?" autocomplete="off"><button class="btn primary">Pesquisar</button></form>
      <div class="row">
        <a class="btn accent lg" href="#/upload">Adicionar documento</a>
        <a class="btn lg" href="#/library">Ver toda a biblioteca</a>
        ${hist.length ? `<span class="muted">Pesquisas recentes:</span> <span class="chips">${hist.slice(0, 5).map((h) => `<a class="chip" href="#/search?${qs({ q: h })}">${esc(h)}</a>`).join('')}</span>` : ''}
      </div>
    </section>
    ${s.total ? '' : `<div class="card empty"><h2>A biblioteca está vazia</h2><p>Comece por adicionar o primeiro documento: o JurisIndex lê o texto e sugere os dados da ficha.</p><a class="btn primary lg" href="#/upload">Adicionar documento</a></div>`}
    ${s.total ? `<div class="dash">
      <section><div class="section-title"><h2>Adicionados recentemente</h2><a href="#/library?sort=added&order=desc">Ver todos</a></div>${docList(s.recent, 'Ainda sem documentos.', (d) => [d.nature, d.author, 'adicionado a ' + fmtTs(d.createdAt)])}</section>
      <section><div class="section-title"><h2>Consultados recentemente</h2></div>${docList(s.recentlyAccessed, 'Ainda não abriu nenhum documento.', (d) => [d.nature, d.author, 'consultado a ' + fmtTs(d.lastAccessedAt)])}</section>
      <section><div class="section-title"><h2>Favoritos</h2>${s.favoriteCount > s.favorites.length ? '<a href="#/library?favorite=1">Ver todos (' + s.favoriteCount + ')</a>' : ''}</div>${docList(s.favorites, 'Marque documentos como favoritos na respetiva ficha para os encontrar aqui.')}</section>
      <section><div class="section-title"><h2>Categorias</h2><a href="#/organizar">Gerir</a></div>
        ${f.categories.length ? `<div class="linkgrid">${f.categories.slice(0, 12).map((c) => `<a href="#/library?${qs({ category: c.value })}"><span>${esc(c.value)}</span><b>${c.n}</b></a>`).join('')}</div>` : '<div class="list"><p class="none">Ainda não definiu categorias. Pode atribuí-las na ficha de cada documento.</p></div>'}</section>
      <section class="wide"><div class="section-title"><h2>Por natureza do documento</h2></div>
        <div class="linkgrid">${s.byNature.map((n) => `<a href="#/library${n.nature === 'Sem classificação' ? '' : '?' + qs({ natureIs: n.nature })}"><span>${esc(n.nature)}</span><b>${n.n}</b></a>`).join('')}</div></section>
    </div>` : ''}`;
  $('#heroForm').onsubmit = (e) => { e.preventDefault(); searchFor($('#heroQ').value); };
}

/* ---------- paginação e filtros ativos ---------- */
function pager(r, base) {
  if (r.total === 0) return '';
  const link = (p) => `#${base.path}?${qs({ ...base.params, page: p })}`;
  return `<nav class="pager" aria-label="Paginação"><span>${plural(r.total, 'documento', 'documentos')} · página ${r.page} de ${r.pages}</span>
    <span class="btns">${r.page > 1 ? `<a class="btn" href="${link(1)}">Primeira</a><a class="btn" href="${link(r.page - 1)}">Anterior</a>` : ''}${r.page < r.pages ? `<a class="btn" href="${link(r.page + 1)}">Seguinte</a><a class="btn" href="${link(r.pages)}">Última</a>` : ''}</span></nav>`;
}
const FILTER_LABELS = { natureIs: 'Natureza', authorIs: 'Autor', keywordIs: 'Palavra-chave', tagIs: 'Etiqueta', category: 'Categoria', q: 'Pesquisa', favorite: 'Apenas favoritos' };
const hasFilters = (params) => Object.keys(FILTER_LABELS).some((k) => params[k]);
function activeFilters(params, path) {
  const chips = Object.entries(FILTER_LABELS).filter(([k]) => params[k]).map(([k, l]) => {
    const rest = { ...params }; delete rest[k]; delete rest.page;
    const label = k === 'favorite' ? l : `${l}: ${esc(params[k])}`;
    return `<span class="chip">${label}<a href="#${path}?${qs(rest)}">Remover filtro</a></span>`;
  });
  return chips.length ? `<div class="active-filters"><span class="muted">Filtros ativos:</span>${chips.join('')}<a href="#${path}">Limpar tudo</a></div>` : '';
}

/* ---------- biblioteca ---------- */
async function library({ params, live }) {
  const sort = params.sort || (params.q ? 'relevance' : 'title');
  const order = params.order || (sort === 'added' || sort === 'date' ? 'desc' : 'asc');
  const pageSize = ['25', '50', '100'].includes(params.pageSize) ? params.pageSize : '25';
  const [f, r] = await Promise.all([getFacets(), api('/search?' + qs({ ...params, sort, order, pageSize }))]);
  if (!live()) return;
  const selected = new Set();
  const th = (key, label) => {
    const next = sort === key && order === 'asc' ? 'desc' : 'asc';
    const arrow = sort === key ? (order === 'asc' ? ' (A→Z)' : ' (Z→A)') : '';
    return `<th class="${sort === key ? 'sorted' : ''}" ${sort === key ? `aria-sort="${order === 'asc' ? 'ascending' : 'descending'}"` : ''}><a href="#/library?${qs({ ...params, sort: key, order: next, page: '' })}" title="Ordenar por ${label.toLowerCase()}">${label}${arrow}</a></th>`;
  };
  const sel = (id, label, list, key) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-key="${key}">${options(list, params[key], 'Todos')}</select></div>`;
  const sortOpts = [['title:asc', 'Título (A→Z)'], ['title:desc', 'Título (Z→A)'], ['author:asc', 'Autor (A→Z)'], ['date:desc', 'Data (mais recente)'], ['date:asc', 'Data (mais antiga)'], ['added:desc', 'Adicionados recentemente'], ...(params.q ? [['relevance:asc', 'Relevância']] : [])];
  const curSort = sort === 'relevance' ? 'relevance:asc' : `${sort}:${order}`;
  view.innerHTML = `
    <div class="page-head"><div><h1>${params.favorite ? 'Favoritos' : 'Biblioteca'}</h1><p>${plural(r.total, 'documento', 'documentos')}${hasFilters(params) ? ' com os filtros aplicados' : ' na biblioteca'}.</p></div>
      <a class="btn accent" href="#/upload">Adicionar documento</a></div>
    <div class="lib">
      <aside class="filters" aria-label="Filtros"><h2>Filtrar por</h2>
        ${sel('f1', 'Natureza do documento', f.natures, 'natureIs')}${sel('f2', 'Categoria', f.categories, 'category')}
        ${sel('f3', 'Autor', f.authors, 'authorIs')}${sel('f4', 'Palavra-chave', f.keywords, 'keywordIs')}${sel('f5', 'Etiqueta', f.tags, 'tagIs')}
        <label class="check"><input type="checkbox" id="favOnly" ${params.favorite ? 'checked' : ''}> Apenas favoritos</label>
        ${hasFilters(params) ? '<a class="btn" href="#/library" style="width:100%;margin-top:8px">Limpar filtros</a>' : ''}
      </aside>
      <section aria-label="Lista de documentos">
        <div class="libbar">
          <form id="libSearch"><label class="sr" for="libQ">Pesquisar nesta lista</label><input id="libQ" type="search" value="${esc(params.q || '')}" placeholder="Pesquisar na biblioteca…" autocomplete="off"><button class="btn primary">Pesquisar</button></form>
          <label class="sr" for="sortSel">Ordenar por</label>
          <select id="sortSel">${sortOpts.map(([v, l]) => `<option value="${v}" ${v === curSort ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <label class="sr" for="psSel">Documentos por página</label>
          <select id="psSel">${['25', '50', '100'].map((n) => `<option value="${n}" ${n === pageSize ? 'selected' : ''}>${n} por página</option>`).join('')}</select>
          <button class="btn" id="expAll" ${r.total ? '' : 'disabled'}>Exportar lista</button>
        </div>
        ${activeFilters(params, '/library')}
        <div id="bulk"></div>
        ${r.results.length ? `<div class="tablewrap"><table class="docs"><thead><tr>
          <th class="cb"><label class="sr" for="selAll">Selecionar todos desta página</label><input type="checkbox" id="selAll"></th>
          ${th('title', 'Título')}${th('author', 'Autor')}${th('nature', 'Natureza')}${th('date', 'Data')}<th>Palavras-chave</th></tr></thead><tbody>
          ${r.results.map((d) => `<tr data-id="${d.id}">
            <td class="cb"><label class="sr" for="c${d.id}">Selecionar ${esc(d.title)}</label><input type="checkbox" id="c${d.id}" data-sel="${d.id}"></td>
            <td><a class="doc-title" href="#/doc/${d.id}">${extBadge(d.ext)}${esc(d.title)}</a>${favMark(d)}
              ${d.snippet ? `<div class="muted" style="margin-top:4px">${d.snippet}</div>` : ''}</td>
            <td>${esc(d.author)}</td>
            <td>${d.nature ? `<span class="chip nature">${esc(d.nature)}</span>` : ''}</td>
            <td style="white-space:nowrap">${esc(fmtDate(d.date))}</td>
            <td><div class="chips">${kwChips(d.keywords.slice(0, 4))}</div></td></tr>`).join('')}
        </tbody></table></div>${pager(r, { path: '/library', params: { ...params, sort, order, pageSize } })}`
        : `<div class="card empty"><h2>${hasFilters(params) ? 'Nenhum documento corresponde à sua pesquisa' : 'A biblioteca está vazia'}</h2><p>${hasFilters(params) ? 'Experimente remover alguns filtros ou usar termos mais curtos.' : 'Adicione os seus documentos para começar a organizá-los.'}</p>${hasFilters(params) ? '<a class="btn" href="#/library">Limpar filtros</a>' : '<a class="btn primary lg" href="#/upload">Adicionar documento</a>'}</div>`}
      </section>
    </div>`;
  const nav = (patch) => { const p = { ...params, ...patch }; delete p.page; go('/library', p); };
  $$('.filters select').forEach((s) => (s.onchange = () => nav({ [s.dataset.key]: s.value })));
  $('#favOnly').onchange = (e) => nav({ favorite: e.target.checked ? '1' : '' });
  $('#libSearch').onsubmit = (e) => {
    e.preventDefault();
    const q = $('#libQ').value.trim();
    remember(q);
    nav({ q, sort: q ? 'relevance' : params.sort === 'relevance' ? '' : params.sort, order: '' });
  };
  $('#sortSel').onchange = (e) => { const [s, o] = e.target.value.split(':'); nav({ sort: s, order: o }); };
  $('#psSel').onchange = (e) => nav({ pageSize: e.target.value });
  $('#expAll').onclick = () => exportDialog(plural(r.total, 'documento', 'documentos') + ' desta lista', { ...params, sort, order });

  /* seleção e ações em lote */
  const renderBulk = () => {
    const n = selected.size;
    $$('tbody tr', view).forEach((tr) => tr.classList.toggle('sel', selected.has(+tr.dataset.id)));
    $('#bulk').innerHTML = n ? `<div class="bulkbar" role="region" aria-label="Ações sobre a seleção"><b>${plural(n, 'selecionado', 'selecionados')}</b>
      <button class="btn sm" data-b="setCategory">Atribuir categoria</button><button class="btn sm" data-b="addTag">Adicionar etiqueta</button><button class="btn sm" data-b="addKeyword">Adicionar palavra-chave</button>
      <button class="btn sm" data-b="favorite">Marcar como favoritos</button><button class="btn sm" data-b="unfavorite">Retirar dos favoritos</button>
      <button class="btn sm" data-b="export">Exportar seleção</button><button class="btn sm danger" data-b="delete">Eliminar</button><button class="btn sm" data-b="clear">Limpar seleção</button></div>` : '';
    const all = $('#selAll');
    if (all) { all.checked = n > 0 && $$('[data-sel]').every((c) => c.checked); all.indeterminate = n > 0 && !all.checked; }
    $$('[data-b]').forEach((b) => (b.onclick = () => bulk(b.dataset.b)));
  };
  async function bulk(action) {
    const ids = [...selected], n = plural(ids.length, 'documento', 'documentos');
    if (action === 'clear') { selected.clear(); $$('[data-sel]').forEach((c) => (c.checked = false)); return renderBulk(); }
    if (action === 'export') return exportDialog(n, { ids: ids.join(',') });
    const body = { ids, action };
    if (action === 'delete') {
      if (!(await confirmDlg('Eliminar documentos?', `Vai eliminar definitivamente ${n}, incluindo os ficheiros originais. Esta ação não pode ser anulada.`, `Eliminar ${n}`))) return;
    } else if (action === 'setCategory' || action === 'addTag' || action === 'addKeyword') {
      const t = { setCategory: ['Atribuir categoria', 'Categoria', `Os ${n} passam a pertencer a esta categoria (substitui a anterior).`],
        addTag: ['Adicionar etiqueta', 'Etiqueta', `A etiqueta é acrescentada a ${n}.`], addKeyword: ['Adicionar palavra-chave', 'Palavra-chave', `A palavra-chave é acrescentada a ${n}.`] }[action];
      const v = await dialog({ title: t[0], text: t[2], ok: 'Aplicar', fields: `<div class="field"><label for="b_value">${t[1]}</label><input id="b_value" name="value" required maxlength="100" autocomplete="off"></div>` });
      if (!v) return;
      body.value = v.value;
    }
    try {
      const res = await api('/bulk', jsonOpts('POST', body));
      invalidate();
      toast(action === 'delete' ? `${plural(res.updated, 'documento eliminado', 'documentos eliminados')}.` : `Alteração aplicada a ${plural(res.updated, 'documento', 'documentos')}.`);
      route();
    } catch (e) { toast(e.message, true); }
  }
  $$('[data-sel]').forEach((c) => (c.onchange = () => { c.checked ? selected.add(+c.dataset.sel) : selected.delete(+c.dataset.sel); renderBulk(); }));
  const all = $('#selAll');
  if (all) all.onchange = () => { $$('[data-sel]').forEach((c) => { c.checked = all.checked; all.checked ? selected.add(+c.dataset.sel) : selected.delete(+c.dataset.sel); }); renderBulk(); };
}

/* ---------- pesquisa avançada ---------- */
const ADV = ['title', 'author', 'keywords', 'description', 'content', 'nature'];
const ADV_ALL = [...ADV, 'natureIs', 'authorIs', 'keywordIs', 'tagIs', 'category', 'from', 'to'];
async function searchView({ params, live }) {
  const [f, hist] = await Promise.all([getFacets(), api('/history')]);
  const hasQuery = ['q', ...ADV_ALL].some((k) => params[k]);
  const r = hasQuery ? await api('/search?' + qs({ pageSize: 20, sort: 'relevance', ...params })) : null;
  if (!live()) return;
  const advOpen = ADV_ALL.some((k) => params[k]);
  const inp = (k, label) => `<div class="field"><label for="a_${k}">${label}</label><input id="a_${k}" name="${k}" value="${esc(params[k] || '')}" autocomplete="off"></div>`;
  const selF = (k, label, list) => `<div class="field"><label for="a_${k}">${label}</label><select id="a_${k}" name="${k}">${options(list, params[k], 'Qualquer')}</select></div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Pesquisa avançada</h1><p>A pesquisa ignora maiúsculas e acentos. Para uma expressão exata, escreva-a entre aspas, por exemplo “cláusula penal”.</p></div></div>
    <form id="sf">
      <div class="bigsearch"><label class="sr" for="bigq">Termos de pesquisa</label><input name="q" id="bigq" value="${esc(params.q || '')}" placeholder="Pesquisar em todos os campos e no texto dos ficheiros" autofocus autocomplete="off"><button class="btn primary">Pesquisar</button></div>
      ${hist.length ? `<div class="history"><span class="muted">Pesquisas recentes:</span>${hist.map((h) => `<a class="chip" href="#/search?${qs({ q: h })}">${esc(h)}</a>`).join('')}<button type="button" class="btn link" id="clearHist">Limpar histórico</button></div>` : ''}
      <details class="adv" ${advOpen ? 'open' : ''}><summary>Pesquisar por critérios e filtros</summary><div class="advbody">
        ${inp('title', 'Título')}${inp('author', 'Autor')}${inp('keywords', 'Palavras-chave ou etiquetas')}
        ${inp('description', 'Descrição')}${inp('content', 'Texto dentro dos ficheiros')}${inp('nature', 'Natureza (contém)')}
        ${selF('natureIs', 'Natureza do documento', f.natures)}${selF('category', 'Categoria', f.categories)}${selF('authorIs', 'Autor (da lista)', f.authors)}
        ${selF('keywordIs', 'Palavra-chave (da lista)', f.keywords)}${selF('tagIs', 'Etiqueta', f.tags)}
        <div class="field"><label for="a_from">Período (ano ou data, ex.: 2019 ou 2019-05-30)</label><div class="grid2"><input id="a_from" name="from" aria-label="De" value="${esc(params.from || '')}" placeholder="De" pattern="\\d{4}(-\\d{2}(-\\d{2})?)?" title="AAAA, AAAA-MM ou AAAA-MM-DD"><input name="to" aria-label="Até" value="${esc(params.to || '')}" placeholder="Até" pattern="\\d{4}(-\\d{2}(-\\d{2})?)?" title="AAAA, AAAA-MM ou AAAA-MM-DD"></div></div>
      </div><div class="actions" style="padding:0 18px 18px"><button class="btn primary">Pesquisar</button><a class="btn" href="#/search">Limpar critérios</a></div></details>
    </form>
    <div id="results">${r ? renderResults(r, params) : '<div class="card empty"><h2>Pesquise na sua biblioteca</h2><p>Pode combinar vários critérios e filtros. Os resultados surgem ordenados por relevância.</p></div>'}</div>`;
  $('#sf').onsubmit = (e) => {
    e.preventDefault();
    const o = {};
    for (const [k, v] of new FormData(e.target)) if (String(v).trim()) o[k] = String(v).trim();
    remember(o.q);
    go('/search', o);
  };
  const ch = $('#clearHist');
  if (ch) ch.onclick = async () => { await api('/history', { method: 'DELETE' }); toast('Histórico de pesquisas limpo.'); route(); };
}
function renderResults(r, params) {
  if (!r.results.length) return `<div class="card empty"><h2>Nenhum documento encontrado</h2><p>Experimente usar menos critérios ou termos mais curtos. A pesquisa já aceita o início das palavras.</p></div>`;
  return `<div class="toolbar"><span>${plural(r.total, 'resultado', 'resultados')}, ordenados por relevância.</span></div>` +
    r.results.map((d) => `
    <article class="result">
      <a class="r-title" href="#/doc/${d.id}">${esc(d.title)}</a>${favMark(d)}
      <div class="r-meta">${extBadge(d.ext)}${d.nature ? `<span class="chip nature">${esc(d.nature)}</span>` : ''}
        ${[d.author, fmtDate(d.date), d.source].filter(Boolean).map(esc).join(' · ')}</div>
      ${d.snippet ? `<p class="snip">${d.snippet}</p>` : d.description ? `<p class="snip desc">${esc(short(d.description, 260))}</p>` : ''}
      <div class="chips">${kwChips(d.keywords.slice(0, 8))}${d.tags.map((t) => `<a class="chip tag" href="#/library?${qs({ tagIs: t })}">${esc(t)}</a>`).join('')}</div>
    </article>`).join('') + pager(r, { path: '/search', params });
}

/* ---------- entrada de palavras-chave (chips) ---------- */
function chipInput(host, initial, listId, placeholder, onChange = () => {}) {
  let items = [...initial];
  host.classList.add('chipbox');
  const draw = () => {
    host.innerHTML = items.map((t, i) => `<span class="chip">${esc(t)}<button type="button" data-i="${i}" aria-label="Remover ${esc(t)}">Remover</button></span>`).join('') +
      `<input ${listId ? `list="${listId}"` : ''} placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}">`;
    const input = $('input', host);
    const add = () => {
      let changed = false;
      for (const t of input.value.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)) if (!items.some((x) => x.toLowerCase() === t.toLowerCase())) { items.push(t); changed = true; }
      input.value = '';
      if (changed) onChange();
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); add(); draw(); $('input', host).focus(); }
      else if (e.key === 'Backspace' && !input.value && items.length) { items.pop(); onChange(); draw(); $('input', host).focus(); }
    };
    input.onblur = () => { if (input.value.trim()) { add(); draw(); } };
    $$('button', host).forEach((b) => (b.onclick = () => { items.splice(+b.dataset.i, 1); onChange(); draw(); $('input', host).focus(); }));
  };
  host.onclick = (e) => { if (e.target === host) $('input', host).focus(); };
  draw();
  return {
    get: () => { const i = $('input', host); if (i && i.value.trim()) i.dispatchEvent(new Event('blur')); return items; },
    set: (v) => { items = [...v]; draw(); },
  };
}

/* ---------- formulário de metadados (partilhado por "adicionar" e "editar") ---------- */
function metaFields(d, f, { suggested = {} } = {}) {
  const sg = (k) => (suggested[k] ? '<span class="sugg" data-sugg>Sugerido — confirme</span>' : '');
  const cls = (k) => (suggested[k] ? 'field is-suggested' : 'field');
  return `
    <fieldset class="fset"><legend>Informação bibliográfica</legend>
      <div class="${cls('title')}"><label for="m_title">Título (obrigatório)${sg('title')}</label><input id="m_title" name="title" required maxlength="500" value="${esc(d.title)}"></div>
      <div class="${cls('author')}"><label for="m_author">Autor(es) ou entidade${sg('author')}</label><input id="m_author" name="author" maxlength="500" value="${esc(d.author)}" placeholder="Vários autores separados por ponto e vírgula"></div>
      <div class="grid2">
        <div class="${cls('nature')}"><label for="m_nature">Natureza do documento${sg('nature')}</label><input id="m_nature" name="nature" list="dl_nature" value="${esc(d.nature)}" placeholder="Escolha da lista ou escreva"></div>
        <div class="${cls('date')}"><label for="m_date">Data de publicação${sg('date')}</label><input id="m_date" name="date" value="${esc(d.date)}" placeholder="AAAA ou AAAA-MM-DD" pattern="\\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\\d|3[01]))?)?" title="Use AAAA, AAAA-MM ou AAAA-MM-DD, por exemplo 2021-03-14"></div>
      </div>
      <div class="${cls('source')}"><label for="m_source">Fonte${sg('source')}</label><input id="m_source" name="source" maxlength="500" value="${esc(d.source)}" placeholder="Revista, tribunal, instituição ou endereço"></div>
    </fieldset>
    <fieldset class="fset"><legend>Classificação</legend>
      <div class="${cls('keywords')}"><label>Palavras-chave${sg('keywords')}</label><div data-chips="keywords"></div><span class="hint">Escreva uma palavra-chave e prima Enter para a adicionar.</span></div>
      <div class="grid2">
        <div class="field"><label for="m_category">Categoria</label><input id="m_category" name="category" list="dl_category" maxlength="120" value="${esc(d.category)}" placeholder="Ex.: Direito Civil"></div>
        <div class="field"><label>Etiquetas</label><div data-chips="tags"></div></div>
      </div>
      <div class="${cls('description')}"><label for="m_desc">Descrição ou resumo${sg('description')}</label><textarea id="m_desc" name="description" maxlength="5000">${esc(d.description)}</textarea></div>
    </fieldset>
    <datalist id="dl_nature">${[...new Set([...f.suggestedNatures, ...f.natures.map((n) => n.value)])].map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
    <datalist id="dl_category">${f.categories.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>
    <datalist id="dl_kw">${f.keywords.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>
    <datalist id="dl_tag">${f.tags.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>`;
}
function bindMetaFields(root, d) {
  // quando o utilizador altera um campo sugerido, deixa de ser "sugerido": passou a ser confirmado
  const unmark = (el) => { el.classList.remove('is-suggested'); $('[data-sugg]', el)?.remove(); };
  $$('.field.is-suggested', root).forEach((el) => el.addEventListener('input', () => unmark(el), { once: true }));
  const kwHost = $('[data-chips=keywords]', root);
  const kw = chipInput(kwHost, d.keywords || [], 'dl_kw', 'Adicionar palavra-chave', () => unmark(kwHost.closest('.field')));
  const tg = chipInput($('[data-chips=tags]', root), d.tags || [], 'dl_tag', 'Adicionar etiqueta');
  return {
    read() {
      const v = (n) => $(`[name=${n}]`, root).value.trim();
      return { title: v('title'), author: v('author'), nature: v('nature'), date: v('date'), source: v('source'), category: v('category'), description: v('description'), keywords: kw.get(), tags: tg.get() };
    },
    fill(s, onlyEmpty) {
      for (const k of ['title', 'author', 'nature', 'date', 'source', 'description']) {
        const el = $(`[name=${k}]`, root);
        if (s[k] && (!onlyEmpty || !el.value.trim())) el.value = s[k];
      }
      if (s.keywords?.length && (!onlyEmpty || !kw.get().length)) kw.set(s.keywords);
    },
  };
}

/* ---------- adicionar documento ---------- */
async function uploadView() {
  view.innerHTML = `
    <div class="page-head"><div><h1>Adicionar documento</h1><p>Formatos aceites: PDF, DOCX, DOC e TXT. Pode escolher vários ficheiros de uma só vez.</p></div></div>
    <ol class="steps"><li>Escolha os ficheiros</li><li>Reveja os dados sugeridos</li><li>Guarde na biblioteca</li></ol>
    <label class="drop" id="drop" for="pick"><strong>Arraste os ficheiros para aqui</strong><span class="btn primary" style="margin-top:10px">Escolher ficheiros no computador</span></label>
    <input id="pick" type="file" multiple class="sr" accept=".pdf,.docx,.doc,.txt">
    <section class="card" style="margin-top:18px" aria-labelledby="folderH">
      <h2 id="folderH">Importar uma pasta inteira</h2>
      <p class="muted" style="margin:6px 0 14px">Para bibliotecas já organizadas em pastas. Os documentos de todas as subpastas são guardados de uma vez, com os dados sugeridos, e pode revê-los depois. Também pode arrastar uma pasta para a zona acima.</p>
      <label class="btn" for="pickDir">Escolher pasta no computador</label>
      <input id="pickDir" type="file" webkitdirectory class="sr">
      <div id="folderPanel"></div>
    </section>
    <div id="queue"></div>`;
  const drop = $('#drop'), pick = $('#pick');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', async (e) => {
    const entries = [...(e.dataTransfer.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
    if (entries.some((en) => en.isDirectory)) folderFlow(await collectEntries(entries));
    else handleFiles([...e.dataTransfer.files]);
  });
  pick.onchange = () => { handleFiles([...pick.files]); pick.value = ''; };
  $('#pickDir').onchange = (e) => {
    folderFlow([...e.target.files].map((file) => ({ file, rel: file.webkitRelativePath || file.name })));
    e.target.value = '';
  };

  /* ----- importação de pastas ----- */
  const SUPPORTED = /\.(pdf|docx|doc|txt)$/i;
  async function collectEntries(entries) {
    const out = [];
    const readAll = (reader) => new Promise((res, rej) => {
      const acc = [];
      const next = () => reader.readEntries((b) => (b.length ? (acc.push(...b), next()) : res(acc)), rej);
      next();
    });
    const walk = async (en, base) => {
      if (en.isFile) out.push({ file: await new Promise((res, rej) => en.file(res, rej)), rel: base + en.name });
      else for (const child of await readAll(en.createReader())) await walk(child, base + en.name + '/');
    };
    for (const en of entries) await walk(en, '');
    return out;
  }
  let importing = false;
  function folderFlow(all) {
    const panel = $('#folderPanel');
    const items = all.filter((i) => SUPPORTED.test(i.file.name) && !i.file.name.startsWith('~$'));
    const ignored = all.length - items.length;
    if (!items.length) {
      panel.innerHTML = `<div class="notice warn" style="margin-top:14px">${all.length ? 'Não foram encontrados PDF, DOCX, DOC ou TXT nesta pasta.' : 'A pasta está vazia, ou o browser não deixou ler o seu conteúdo.'}</div>`;
      return;
    }
    const root = items[0].rel.split('/')[0];
    const size = items.reduce((n, i) => n + i.file.size, 0);
    panel.innerHTML = `<div class="notice info" style="margin-top:14px">Pasta <b>${esc(root)}</b>: ${plural(items.length, 'documento encontrado', 'documentos encontrados')} (${fmtSize(size)})${ignored ? `; ${plural(ignored, 'ficheiro ignorado', 'ficheiros ignorados')} por não ${ignored === 1 ? 'ser' : 'serem'} PDF, Word ou texto` : ''}.</div>
      <label class="check"><input type="checkbox" id="optCat" checked> Usar o nome da subpasta de cada documento como categoria</label>
      <label class="check"><input type="checkbox" id="optTag" checked> Marcar os documentos com a etiqueta “Por rever”, para os rever depois</label>
      <p class="hint">Ficheiros que já existem na biblioteca são ignorados. Os dados (título, autor, palavras-chave…) são sugeridos automaticamente e podem ser corrigidos mais tarde na ficha de cada documento ou em lote.</p>
      <div class="actions"><button class="btn primary lg" id="goImport">Importar ${plural(items.length, 'documento', 'documentos')}</button><button class="btn lg" id="cancelImport">Cancelar</button></div>`;
    $('#cancelImport').onclick = () => (panel.innerHTML = '');
    $('#goImport').onclick = () => runImport(items, { folderCategory: $('#optCat').checked, tag: $('#optTag').checked ? 'Por rever' : '' });
  }
  async function runImport(items, opts) {
    if (importing) return;
    importing = true;
    let cancelled = false, done = 0;
    const panel = $('#folderPanel');
    const results = [];
    panel.innerHTML = `<div style="margin-top:16px"><p id="impMsg" aria-live="polite"></p><progress id="impBar" max="${items.length}" value="0" style="width:100%;height:18px"></progress>
      <p class="hint">Não feche esta página até terminar.</p><button class="btn" id="impStop">Parar importação</button></div>`;
    $('#impStop').onclick = () => { cancelled = true; $('#impStop').disabled = true; };
    const tick = () => { $('#impMsg').textContent = `A importar… ${done} de ${items.length}`; $('#impBar').value = done; };
    const send = async (batch) => {
      const fd = new FormData();
      batch.forEach((i) => { fd.append('files', i.file); fd.append('paths', i.rel); });
      fd.append('folderCategory', opts.folderCategory ? '1' : '');
      fd.append('tag', opts.tag);
      return api('/import', { method: 'POST', body: fd });
    };
    tick();
    for (let i = 0; i < items.length && !cancelled;) {
      const batch = []; let bytes = 0;
      while (i < items.length && batch.length < 10 && (!batch.length || bytes + items[i].file.size < 80e6)) { bytes += items[i].file.size; batch.push(items[i++]); }
      try {
        results.push(...(await send(batch)));
      } catch {
        // falhou o lote (ex.: um ficheiro demasiado grande): tenta um a um para isolar o problema
        for (const it of batch) {
          try { results.push(...(await send([it]))); } catch (e) { results.push({ fileName: it.file.name, rel: it.rel, status: 'error', error: e.message }); }
        }
      }
      done += batch.length;
      tick();
    }
    importing = false;
    invalidate();
    const by = (s) => results.filter((r) => r.status === s);
    const imp = by('imported'), dup = by('duplicate'), err = by('error');
    const left = items.length - done;
    panel.innerHTML = `
      <div class="notice ${err.length ? 'warn' : 'ok'}" style="margin-top:16px"><b>${cancelled ? 'Importação interrompida.' : 'Importação concluída.'}</b><br>
        ${plural(imp.length, 'documento importado', 'documentos importados')}${dup.length ? ` · ${plural(dup.length, 'duplicado ignorado', 'duplicados ignorados')}` : ''}${err.length ? ` · ${plural(err.length, 'ficheiro com problemas', 'ficheiros com problemas')}` : ''}${left ? ` · ${plural(left, 'ainda por importar', 'ainda por importar')}` : ''}.</div>
      ${imp.some((r) => r.noText) ? `<div class="notice warn">${plural(imp.filter((r) => r.noText).length, 'documento não tem', 'documentos não têm')} texto pesquisável (provavelmente digitalizados).</div>` : ''}
      ${dup.length || err.length ? `<details style="margin-bottom:14px"><summary>Ver pormenores</summary><ul>${dup.map((r) => `<li>${esc(r.rel)} — já existe: <a href="#/doc/${r.duplicateOf.id}">${esc(r.duplicateOf.title)}</a></li>`).join('')}${err.map((r) => `<li>${esc(r.rel)} — ${esc(r.error)}</li>`).join('')}</ul></details>` : ''}
      <div class="actions">${imp.length && opts.tag ? `<a class="btn primary lg" href="#/library?${qs({ tagIs: opts.tag })}">Rever os ${imp.length} documentos importados</a>` : ''}<a class="btn lg" href="#/library?sort=added&order=desc">Ver na biblioteca</a></div>`;
    if (imp.length) toast(`${plural(imp.length, 'documento importado', 'documentos importados')}.`);
  }

  const cards = new Map();
  async function handleFiles(files) {
    if (!files.length) return;
    const note = document.createElement('div');
    note.className = 'loading';
    note.innerHTML = `<span class="spin"></span>A ler ${plural(files.length, 'ficheiro', 'ficheiros')} e a extrair o texto. Pode demorar alguns segundos…`;
    $('#queue').append(note);
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    try {
      const res = await api('/uploads', { method: 'POST', body: fd });
      const f = await getFacets();
      note.remove();
      if (!$('#sugnote') && res.some((u) => !u.error)) $('#queue').insertAdjacentHTML('afterbegin', '<div class="notice info" id="sugnote" style="margin-top:18px">Os campos assinalados com <span class="sugg">Sugerido — confirme</span> foram preenchidos automaticamente a partir do conteúdo do documento. Reveja-os e corrija o que for necessário antes de guardar.</div>');
      for (const u of res) addCard(u, f);
      updateSaveBar();
    } catch (e) { note.remove(); toast(e.message, true); }
  }
  const setStatus = (el, kind, text) => { const s = $('.status', el); s.className = 'status ' + kind; s.textContent = text; };
  function addCard(u, f) {
    const el = document.createElement('section');
    el.className = 'card up-card';
    if (u.error) {
      el.innerHTML = `<div class="up-head"><h2>${esc(u.fileName)}</h2><span class="status error">Não adicionado</span></div><div class="notice err">${esc(u.error)}</div><button class="btn" data-x>Dispensar</button>`;
      $('[data-x]', el).onclick = () => el.remove();
      $('#queue').append(el);
      return;
    }
    const s = u.suggestions;
    const marked = { title: !!s.title, author: !!s.author, nature: !!s.nature, date: !!s.date, source: !!s.source, keywords: s.keywords.length > 0, description: !!s.description };
    el.innerHTML = `
      <div class="up-head"><h2>${extBadge(u.ext)}${esc(u.fileName)}</h2><span class="status">Por guardar</span></div>
      ${u.duplicate ? `<div class="notice warn">Este ficheiro parece já existir na biblioteca: <a href="#/doc/${u.duplicate.id}" target="_blank" rel="noopener">${esc(u.duplicate.title)}</a>. Pode guardá-lo na mesma ou removê-lo da lista.</div>` : ''}
      ${u.warnings.map((w) => `<div class="notice warn">${esc(w)}</div>`).join('')}
      <div class="up-body">
        <form>${metaFields({ ...s, tags: [], category: '' }, f, { suggested: marked })}</form>
        <div><fieldset class="fset"><legend>Ficheiro</legend>
          <div class="fileinfo"><span><b>Nome:</b> ${esc(u.fileName)}</span><span><b>Tamanho:</b> ${fmtSize(u.size)}${u.pages ? ` · ${plural(u.pages, 'página', 'páginas')}` : ''}</span>
          <span><b>Texto lido:</b> ${u.textLength.toLocaleString('pt-PT')} caracteres</span></div>
          <div class="actions"><button type="button" class="btn" data-prev>Ver pré-visualização</button> <button type="button" class="btn danger" data-x>Remover da lista</button></div>
          <div class="previewbox" hidden style="margin-top:14px"></div></fieldset>
          <div class="msg"></div></div>
      </div>`;
    const form = bindMetaFields(el, { keywords: s.keywords, tags: [] });
    $('form', el).onsubmit = (e) => e.preventDefault();
    $('[data-prev]', el).onclick = (e) => {
      const box = $('.previewbox', el);
      if (box.hidden) { box.innerHTML = `<iframe title="Pré-visualização de ${esc(u.fileName)}" src="/api/uploads/${u.uploadId}/preview"></iframe>`; box.hidden = false; e.target.textContent = 'Ocultar pré-visualização'; }
      else { box.hidden = true; box.innerHTML = ''; e.target.textContent = 'Ver pré-visualização'; }
    };
    $('[data-x]', el).onclick = async () => {
      if (!(await confirmDlg('Remover da lista?', `“${u.fileName}” não será guardado na biblioteca.`, 'Remover'))) return;
      await api('/uploads/' + u.uploadId, { method: 'DELETE' }).catch(() => {});
      cards.delete(el); el.remove(); updateSaveBar();
    };
    cards.set(el, { u, form, saved: false });
    $('#queue').append(el);
  }
  function updateSaveBar() {
    $('#savebar')?.remove();
    const pending = [...cards.entries()].filter(([, c]) => !c.saved);
    const saved = cards.size - pending.length;
    const bar = document.createElement('div');
    bar.className = 'savebar'; bar.id = 'savebar';
    if (!pending.length) {
      if (!saved) return;
      bar.innerHTML = `<span class="notice ok" style="margin:0">${plural(saved, 'documento guardado', 'documentos guardados')} na biblioteca.</span><span class="actions"><button class="btn" id="more">Adicionar mais</button><a class="btn primary" href="#/library?sort=added&order=desc">Ver na biblioteca</a></span>`;
    } else {
      const n = pending.length;
      bar.innerHTML = `<span>${plural(n, 'documento por guardar', 'documentos por guardar')}. Reveja os dados e carregue em guardar.</span><button class="btn primary lg" id="saveAll">${n > 1 ? `Guardar ${n} documentos` : 'Guardar documento'}</button>`;
    }
    $('#queue').append(bar);
    const more = $('#more', bar);
    if (more) more.onclick = () => uploadView();
    const btn = $('#saveAll', bar);
    if (btn) btn.onclick = async () => {
      btn.disabled = true;
      let ok = 0;
      for (const [el, c] of pending) {
        const form = $('form', el);
        if (!form.reportValidity()) { setStatus(el, 'error', 'Corrija os campos'); btn.disabled = false; el.scrollIntoView({ block: 'center' }); return; }
        setStatus(el, 'saving', 'A guardar…');
        try {
          const doc = await api('/documents', jsonOpts('POST', { uploadId: c.u.uploadId, ...c.form.read() }));
          c.saved = true; ok++;
          $$('input,textarea,button[data-x]', el).forEach((x) => (x.disabled = true));
          $$('.chipbox button', el).forEach((x) => x.remove());
          setStatus(el, 'saved', 'Guardado');
          $('.msg', el).innerHTML = `<div class="notice ok">Documento guardado. <a href="#/doc/${doc.id}">Abrir a ficha</a></div>`;
        } catch (err) {
          setStatus(el, 'error', 'Não guardado');
          $('.msg', el).innerHTML = `<div class="notice err">${esc(err.message)}</div>`;
        }
      }
      invalidate();
      if (ok) toast(`${plural(ok, 'documento guardado', 'documentos guardados')} com sucesso.`);
      updateSaveBar();
    };
  }
}

/* ---------- ficha do documento ---------- */
async function docView({ args, live }) {
  const id = args[0];
  const [d, f, rel] = await Promise.all([api('/documents/' + id), getFacets(), api(`/documents/${id}/related`)]);
  if (!live()) return;
  const fileUrl = `/api/documents/${id}/file`;
  const src = d.ext === 'pdf' ? `${fileUrl}#toolbar=1&navpanes=0&view=FitH` : `/api/documents/${id}/preview`;
  const dd = (label, html) => `<div><dt>${label}</dt><dd>${html}</dd></div>`;
  const show = () => {
    $('#meta').innerHTML = `
      <div class="actions main">
        <a class="btn primary" href="${fileUrl}?download=1">Descarregar</a>
        <button class="btn" id="bPrint">Imprimir</button>
        <button class="btn" id="bEdit">Editar ficha</button>
        <button class="btn" id="bFav" aria-pressed="${d.favorite}">${d.favorite ? '★ Remover dos favoritos' : '☆ Adicionar aos favoritos'}</button>
      </div>
      <div class="meta">
        <div class="sec"><h3>Informação bibliográfica</h3><dl>
          ${dd('Natureza do documento', d.nature ? `<a class="chip nature" href="#/library?${qs({ natureIs: d.nature })}">${esc(d.nature)}</a>` : '')}
          ${dd('Autor(es)', d.authors.map((a) => `<a href="#/library?${qs({ authorIs: a })}">${esc(a)}</a>`).join('; '))}
          ${dd('Data de publicação', esc(fmtDate(d.date)))}${dd('Fonte', esc(d.source))}</dl></div>
        <div class="sec"><h3>Classificação</h3><dl>
          ${dd('Palavras-chave', `<div class="chips">${kwChips(d.keywords)}</div>`)}
          ${dd('Categoria', d.category ? `<a href="#/library?${qs({ category: d.category })}">${esc(d.category)}</a>` : '')}
          ${dd('Etiquetas', `<div class="chips">${d.tags.map((t) => `<a class="chip tag" href="#/library?${qs({ tagIs: t })}">${esc(t)}</a>`).join('')}</div>`)}
          ${dd('Descrição', esc(d.description))}</dl></div>
        <div class="sec"><h3>Ficheiro</h3><dl>
          ${dd('Documento original', `${extBadge(d.ext)}${esc(d.fileName)}`)}
          ${dd('Detalhes', `${fmtSize(d.size)} · ${d.textLength.toLocaleString('pt-PT')} caracteres pesquisáveis<br>Adicionado a ${esc(fmtTs(d.createdAt))}`)}</dl></div>
      </div>
      <div class="actions" style="padding-top:14px;border-top:1px solid var(--line)">
        <button class="btn" id="bRep">Substituir ficheiro</button>
        <button class="btn" id="bExp">Exportar referência</button>
        <button class="btn danger" id="bDel">Eliminar documento</button>
        <input type="file" id="repPick" class="sr" accept=".pdf,.docx,.doc,.txt" aria-label="Escolher o novo ficheiro">
      </div>`;
    $('#bEdit').onclick = edit;
    $('#bExp').onclick = () => exportDialog('este documento', { ids: id });
    $('#bFav').onclick = async () => {
      try {
        d.favorite = (await api(`/documents/${id}/favorite`, jsonOpts('PUT', { favorite: !d.favorite }))).favorite;
        toast(d.favorite ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.');
        show();
      } catch (e) { toast(e.message, true); }
    };
    $('#bPrint').onclick = () => {
      if (d.ext === 'pdf') { window.open(fileUrl, '_blank', 'noopener'); toast('O PDF abriu num novo separador: use o botão de imprimir do visualizador.'); return; }
      try { const w = $('#viewerFrame').contentWindow; w.focus(); w.print(); } catch { window.open(src, '_blank', 'noopener'); }
    };
    $('#bDel').onclick = async () => {
      if (!(await confirmDlg('Eliminar este documento?', `“${d.title}” e o respetivo ficheiro serão eliminados definitivamente. Esta ação não pode ser anulada.`, 'Eliminar definitivamente'))) return;
      try { await api('/documents/' + id, { method: 'DELETE' }); invalidate(); toast('Documento eliminado.'); go('/library'); } catch (e) { toast(e.message, true); }
    };
    $('#bRep').onclick = () => $('#repPick').click();
    $('#repPick').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!(await confirmDlg('Substituir o ficheiro?', `O ficheiro atual será substituído por “${file.name}” e o texto será indexado de novo. Os dados da ficha mantêm-se.`, 'Substituir ficheiro', false))) { e.target.value = ''; return; }
      const fd = new FormData(); fd.append('file', file);
      try {
        const r = await api(`/documents/${id}/file`, { method: 'POST', body: fd });
        Object.assign(d, r.document);
        r.warnings.forEach((w) => toast(w, true));
        toast('Ficheiro substituído com sucesso.');
        $('#viewerFrame').src = d.ext === 'pdf' ? `${fileUrl}?t=${Date.now()}#toolbar=1&navpanes=0&view=FitH` : `/api/documents/${id}/preview?t=${Date.now()}`;
        show();
      } catch (err) { toast(err.message, true); }
    };
  };
  const edit = () => {
    $('#meta').innerHTML = `<form id="ef" novalidate>${metaFields(d, f)}
      <div class="actions"><button class="btn primary lg" type="submit">Guardar alterações</button><button class="btn lg" type="button" id="bCancel">Cancelar</button></div>
      <p><button class="btn" type="button" id="bSug">Sugerir dados a partir do conteúdo</button><br><span class="hint">Preenche apenas os campos vazios. Reveja sempre antes de guardar.</span></p></form>`;
    const form = bindMetaFields($('#ef'), d);
    $('#bCancel').onclick = show;
    $('#bSug').onclick = async () => {
      try { form.fill(await api(`/documents/${id}/suggest`, { method: 'POST' }), true); toast('Campos vazios preenchidos com sugestões. Reveja antes de guardar.'); } catch (e) { toast(e.message, true); }
    };
    $('#ef').onsubmit = async (e) => {
      e.preventDefault();
      if (!e.target.reportValidity()) return;
      try {
        Object.assign(d, await api('/documents/' + id, jsonOpts('PUT', form.read())));
        invalidate(); toast('Alterações guardadas.'); $('#docTitle').textContent = d.title; show();
      } catch (err) { toast(err.message, true); }
    };
  };
  view.innerHTML = `
    <a class="crumb" href="#/library">← Voltar à biblioteca</a>
    <div class="page-head"><h1 id="docTitle"></h1></div>
    <div class="docgrid">
      <div class="viewer"><iframe id="viewerFrame" title="Visualização do documento" src="${src}"></iframe></div>
      <aside class="card" id="meta" aria-label="Ficha do documento"></aside>
    </div>
    <section class="related"><div class="section-title"><h2>Documentos relacionados</h2></div>
      ${rel.length ? `<div class="list">${rel.map((r) => {
        const why = [r.shared.authors.length && 'mesmo autor: ' + r.shared.authors.join(', '), r.shared.keywords.length && 'palavras-chave em comum: ' + r.shared.keywords.join(', '), r.shared.category && 'categoria: ' + r.shared.category, r.shared.tags.length && 'etiquetas: ' + r.shared.tags.join(', ')].filter(Boolean).join(' · ');
        return `<a class="item" href="#/doc/${r.id}"><div class="t">${extBadge(r.ext)}${esc(r.title)}</div><div class="m">${[r.nature, r.author, fmtDate(r.date)].filter(Boolean).map(esc).join(' · ')}</div><div class="reason">${esc(why)}</div></a>`;
      }).join('')}</div>` : '<div class="list"><p class="none">Não há outros documentos com autores, palavras-chave ou categoria em comum. Quanto mais completas as fichas, melhores as sugestões.</p></div>'}
    </section>`;
  $('#docTitle').textContent = d.title;
  show();
}

/* ---------- palavras-chave, etiquetas e categorias ---------- */
async function organizeView({ live }) {
  const kinds = [['keyword', 'Palavras-chave', 'keywordIs'], ['tag', 'Etiquetas', 'tagIs'], ['category', 'Categorias', 'category']];
  const lists = await Promise.all(kinds.map(([k]) => api('/terms?kind=' + k)));
  if (!live()) return;
  const row = (kind, t, key) => `<div class="row" data-name="${esc(t.value.toLowerCase())}"><a class="name" href="#/library?${qs({ [key]: t.value })}">${esc(t.value)}</a><span class="n">${plural(t.n, 'doc.', 'docs.')}</span>
      <button class="btn sm" data-act="rename" data-kind="${kind}" data-term="${esc(t.value)}" aria-label="Renomear ${esc(t.value)}">Renomear</button>
      <button class="btn sm danger" data-act="delete" data-kind="${kind}" data-term="${esc(t.value)}" data-n="${t.n}" aria-label="Eliminar ${esc(t.value)}">Eliminar</button></div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Palavras-chave e categorias</h1><p>Mantenha o vocabulário da biblioteca coerente: corrija grafias, junte termos repetidos ou retire os que já não usa. As alterações aplicam-se a todos os documentos. Nenhum documento é eliminado.</p></div></div>
    <div class="org">${kinds.map(([k, label, key], i) => `<section aria-label="${label}"><h2>${label} <small>(${lists[i].length})</small></h2>
      <label class="sr" for="flt_${k}">Procurar em ${label.toLowerCase()}</label><input id="flt_${k}" type="search" data-flt="${k}" placeholder="Procurar em ${label.toLowerCase()}…" style="margin-top:10px">
      <div class="rows" data-rows="${k}">${lists[i].length ? lists[i].map((t) => row(k, t, key)).join('') : '<p class="muted" style="padding:14px;margin:0">Ainda não existem.</p>'}</div></section>`).join('')}</div>`;
  $$('[data-flt]').forEach((inp) => (inp.oninput = () => {
    const q = inp.value.toLowerCase().trim();
    $$(`[data-rows=${inp.dataset.flt}] .row`).forEach((r) => (r.hidden = !!q && !r.dataset.name.includes(q)));
  }));
  view.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { kind, term } = b.dataset;
    try {
      if (b.dataset.act === 'rename') {
        const v = await dialog({ title: 'Renomear', text: 'Se já existir um termo com o novo nome, os dois ficam juntos.', ok: 'Renomear',
          fields: `<div class="field"><label for="rn">Novo nome</label><input id="rn" name="to" value="${esc(term)}" required maxlength="100"></div>` });
        if (!v || !v.to.trim() || v.to.trim() === term) return;
        const r = await api('/terms/rename', jsonOpts('POST', { kind, from: term, to: v.to }));
        toast(`Alterado em ${plural(r.updated, 'documento', 'documentos')}.`);
      } else {
        if (!(await confirmDlg(`Eliminar “${term}”?`, `Será retirado de ${plural(+b.dataset.n, 'documento', 'documentos')}. Os documentos não são eliminados.`, 'Eliminar termo'))) return;
        await api('/terms/delete', jsonOpts('POST', { kind, term }));
        toast('Termo eliminado.');
      }
      invalidate();
      route();
    } catch (err) { toast(err.message, true); }
  };
}

route();
