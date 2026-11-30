/* JurisIndex — frontend (sem dependências, sem build) */
const view = document.getElementById('view');
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();

/* ---------- API ---------- */
async function api(url, opts = {}) {
  let r;
  try {
    r = await fetch('/api' + url, opts);
  } catch {
    throw new Error('Sem ligação ao servidor.');
  }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Erro ${r.status}`);
  return data;
}
const jsonOpts = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/* ---------- utilitários de UI ---------- */
function toast(msg, err = false) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), err ? 6000 : 3500);
}
function confirmDlg(title, text, okLabel = 'Confirmar', danger = true) {
  return new Promise((res) => {
    const d = $('#dlg');
    d.innerHTML = `<h3>${esc(title)}</h3><p>${esc(text)}</p><div class="row"><button class="btn" value="no">Cancelar</button><button class="btn ${danger ? 'danger solid' : 'primary'}" value="yes">${esc(okLabel)}</button></div>`;
    d.onclick = (e) => { if (e.target.value) d.close(e.target.value); };
    d.onclose = () => res(d.returnValue === 'yes');
    d.returnValue = 'no';
    d.showModal();
  });
}
const fmtSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
const MONTHS = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return [day && +day, m && MONTHS[+m - 1], y].filter(Boolean).join(' ');
}
const fmtTs = (iso) => new Date(iso).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', year: 'numeric' });
const extBadge = (e) => `<span class="extbadge ${esc(e)}">${esc(e.toUpperCase())}</span>`;
const short = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
const loading = (t = 'A carregar…') => (view.innerHTML = `<div class="loading"><span class="spin"></span>${t}</div>`);
const kwChips = (list, key = 'keywordIs') =>
  list.map((k) => `<a class="chip" href="#/library?${qs({ [key]: k })}">${esc(k)}</a>`).join('');

/* ---------- router ---------- */
const routes = [
  [/^\/?$/, dashboard, '/'],
  [/^\/library$/, library, '/library'],
  [/^\/search$/, searchView, '/search'],
  [/^\/upload$/, uploadView, '/upload'],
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
    $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === nav));
    $('#topQ').value = path === '/search' ? params.q || '' : '';
    try {
      await fn({ params, args: m.slice(1), live: () => my === token });
    } catch (e) {
      if (my === token) view.innerHTML = `<div class="notice err">${esc(e.message)}</div>`;
    }
    if (my === token) window.scrollTo(0, 0);
    return;
  }
  view.innerHTML = '<div class="empty"><h2>Página não encontrada</h2><a href="#/">Voltar ao painel</a></div>';
}
window.addEventListener('hashchange', route);
const go = (path, params = {}) => (location.hash = '#' + path + (qs(params) ? '?' + qs(params) : ''));

$('#topSearch').addEventListener('submit', (e) => {
  e.preventDefault();
  go('/search', { q: $('#topQ').value.trim() });
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
    e.preventDefault();
    $('#topQ').focus();
  }
});

/* ---------- facetas (cache curta) ---------- */
let facetCache = null;
async function getFacets(force) {
  if (!facetCache || force) facetCache = await api('/facets');
  return facetCache;
}
const invalidate = () => (facetCache = null);
const options = (list, sel, all) =>
  `<option value="">${all}</option>` +
  list.map((o) => `<option value="${esc(o.value)}" ${o.value.toLowerCase() === (sel || '').toLowerCase() ? 'selected' : ''}>${esc(o.value)} (${o.n})</option>`).join('');

/* ---------- painel ---------- */
async function dashboard({ live }) {
  loading();
  const s = await api('/stats');
  if (!live()) return;
  const max = Math.max(1, ...s.byNature.map((n) => n.n));
  view.innerHTML = `
    <section class="hero">
      <h1>A sua biblioteca jurídica</h1>
      <p>Pesquise em títulos, autores, palavras-chave e no texto integral dos seus documentos.</p>
      <form id="heroForm"><input id="heroQ" type="search" placeholder="O que procura?" aria-label="Pesquisar"><button class="btn">Pesquisar</button></form>
    </section>
    <div class="stats">
      <div class="stat"><b>${s.total}</b><span>documentos armazenados</span></div>
      <div class="stat"><b>${s.byNature.filter((n) => n.nature !== 'Sem classificação').length}</b><span>naturezas documentais</span></div>
      <div class="stat"><b>${fmtSize(s.bytes)}</b><span>espaço ocupado</span></div>
    </div>
    <div class="cols">
      <section class="card">
        <h2>Distribuição por natureza</h2>
        ${s.byNature.length ? `<div class="bars">${s.byNature.map((n) => `
          <a class="bar" href="#/library?${n.nature === 'Sem classificação' ? '' : qs({ natureIs: n.nature })}">
            <span>${esc(n.nature)}</span><b>${n.n}</b>
            <span class="track"><span class="fill" style="display:block;width:${(n.n / max) * 100}%"></span></span>
          </a>`).join('')}</div>` : '<p class="muted">Ainda sem documentos.</p>'}
      </section>
      <section class="card">
        <div style="display:flex;justify-content:space-between;align-items:center"><h2>Adicionados recentemente</h2><a href="#/library?sort=added&order=desc">Ver tudo →</a></div>
        ${s.recent.length ? `<div class="mini">${s.recent.map((d) => `
          <a class="item" href="#/doc/${d.id}"><div class="t">${extBadge(d.ext)}${esc(d.title)}</div>
          <div class="m">${[d.nature, d.author, fmtTs(d.createdAt)].filter(Boolean).map(esc).join(' · ')}</div></a>`).join('')}</div>`
          : `<div class="empty"><p>A biblioteca está vazia.</p><a class="btn primary" href="#/upload">Carregar o primeiro documento</a></div>`}
      </section>
    </div>`;
  $('#heroForm').onsubmit = (e) => { e.preventDefault(); go('/search', { q: $('#heroQ').value.trim() }); };
}

/* ---------- paginação ---------- */
function pager(r, base) {
  if (r.total === 0) return '';
  const link = (p) => `#${base.path}?${qs({ ...base.params, page: p })}`;
  return `<div class="pager"><span>${r.total} documento${r.total === 1 ? '' : 's'} · página ${r.page} de ${r.pages}</span>
    <span class="btns">${r.page > 1 ? `<a class="btn sm" href="${link(r.page - 1)}">← Anterior</a>` : ''}${r.page < r.pages ? `<a class="btn sm" href="${link(r.page + 1)}">Seguinte →</a>` : ''}</span></div>`;
}
const FILTER_LABELS = { natureIs: 'Natureza', authorIs: 'Autor', keywordIs: 'Palavra-chave', tagIs: 'Etiqueta', category: 'Categoria' };
function activeFilters(params, path) {
  const chips = Object.entries(FILTER_LABELS).filter(([k]) => params[k]).map(([k, l]) => {
    const rest = { ...params }; delete rest[k]; delete rest.page;
    return `<span class="chip">${l}: ${esc(params[k])}<a href="#${path}?${qs(rest)}" aria-label="Remover filtro">×</a></span>`;
  });
  return chips.length ? `<div class="active-filters">${chips.join('')}</div>` : '';
}

/* ---------- biblioteca ---------- */
async function library({ params, live }) {
  const [f, r] = await Promise.all([getFacets(), api('/search?' + qs({ pageSize: 25, sort: 'added', order: 'desc', ...params }))]);
  if (!live()) return;
  const sort = params.sort || 'added', order = params.order || 'desc';
  const th = (key, label, cls = '') => {
    const next = sort === key && order === 'asc' ? 'desc' : 'asc';
    const arrow = sort === key ? (order === 'asc' ? ' ↑' : ' ↓') : '';
    return `<th class="${cls} ${sort === key ? 'sorted' : ''}"><a href="#/library?${qs({ ...params, sort: key, order: next, page: '' })}">${label}${arrow}</a></th>`;
  };
  const sel = (id, label, list, key) => `<label class="lbl" for="${id}">${label}</label><select class="select" id="${id}" data-key="${key}">${options(list, params[key], 'Todos')}</select>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Biblioteca</h1><p>${r.total} documento${r.total === 1 ? '' : 's'}${Object.keys(FILTER_LABELS).some((k) => params[k]) ? ' (filtrados)' : ''}</p></div>
      <a class="btn primary" href="#/upload">+ Carregar</a></div>
    <div class="lib">
      <aside class="filters">
        ${sel('f1', 'Natureza', f.natures, 'natureIs')}${sel('f2', 'Categoria', f.categories, 'category')}
        ${sel('f3', 'Autor', f.authors, 'authorIs')}${sel('f4', 'Palavra-chave', f.keywords, 'keywordIs')}${sel('f5', 'Etiqueta', f.tags, 'tagIs')}
        ${Object.keys(FILTER_LABELS).some((k) => params[k]) ? '<a class="btn sm" href="#/library">Limpar filtros</a>' : ''}
      </aside>
      <section>
        ${activeFilters(params, '/library')}
        ${r.results.length ? `<div class="tablewrap"><table class="docs"><thead><tr>${th('title', 'Título')}${th('author', 'Autor', 'hide-sm')}${th('nature', 'Natureza', 'hide-sm')}${th('date', 'Data', 'hide-sm')}${th('added', 'Adicionado', 'hide-sm')}</tr></thead><tbody>
          ${r.results.map((d) => `<tr>
            <td><a class="doc-title" href="#/doc/${d.id}">${extBadge(d.ext)}${esc(d.title)}</a>
              ${d.keywords.length ? `<div class="chips" style="margin-top:6px">${kwChips(d.keywords.slice(0, 5))}</div>` : ''}</td>
            <td class="hide-sm">${esc(d.author)}</td>
            <td class="hide-sm">${d.nature ? `<span class="chip nature">${esc(d.nature)}</span>` : ''}</td>
            <td class="hide-sm" style="white-space:nowrap">${esc(fmtDate(d.date))}</td>
            <td class="hide-sm muted" style="white-space:nowrap">${esc(fmtTs(d.createdAt))}</td></tr>`).join('')}
        </tbody></table></div>${pager(r, { path: '/library', params })}`
        : `<div class="card empty"><h2>${Object.keys(FILTER_LABELS).some((k) => params[k]) ? 'Nenhum documento corresponde aos filtros' : 'A biblioteca está vazia'}</h2><p>${Object.keys(FILTER_LABELS).some((k) => params[k]) ? '' : 'Carregue os seus documentos para começar a organizá-los.'}</p><a class="btn primary" href="#/upload">Carregar documentos</a></div>`}
      </section>
    </div>`;
  $$('.filters select').forEach((s) => (s.onchange = () => {
    const p = { ...params, [s.dataset.key]: s.value }; delete p.page;
    go('/library', p);
  }));
}

/* ---------- pesquisa avançada ---------- */
const ADV = ['title', 'author', 'keywords', 'description', 'content', 'nature'];
async function searchView({ params, live }) {
  const f = await getFacets();
  const hasQuery = ['q', ...ADV, 'natureIs', 'authorIs', 'keywordIs', 'tagIs', 'category', 'from', 'to'].some((k) => params[k]);
  const r = hasQuery ? await api('/search?' + qs({ pageSize: 20, sort: 'relevance', ...params })) : null;
  if (!live()) return;
  const advOpen = [...ADV, 'natureIs', 'authorIs', 'keywordIs', 'tagIs', 'category', 'from', 'to'].some((k) => params[k]);
  const inp = (k, label, ph = '') => `<div class="field"><label for="a_${k}">${label}</label><input id="a_${k}" name="${k}" value="${esc(params[k] || '')}" placeholder="${esc(ph)}" autocomplete="off"></div>`;
  const selF = (k, label, list) => `<div class="field"><label for="a_${k}">${label}</label><select id="a_${k}" name="${k}">${options(list, params[k], 'Qualquer')}</select></div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Pesquisa avançada</h1><p>Ignora maiúsculas e acentos. Use aspas para frases exatas: <em>"cláusula penal"</em>.</p></div></div>
    <form id="sf">
      <div class="bigsearch"><input name="q" id="bigq" value="${esc(params.q || '')}" placeholder="Pesquisar em todos os campos e no texto dos ficheiros…" autofocus autocomplete="off"><button class="btn primary">Pesquisar</button></div>
      <details class="adv" ${advOpen ? 'open' : ''}><summary>Critérios e filtros</summary><div class="advbody">
        ${inp('title', 'Título')}${inp('author', 'Autor')}${inp('keywords', 'Palavras-chave / etiquetas')}
        ${inp('description', 'Descrição')}${inp('content', 'Conteúdo do ficheiro')}${inp('nature', 'Natureza contém')}
        ${selF('natureIs', 'Natureza (filtro)', f.natures)}${selF('category', 'Categoria', f.categories)}${selF('authorIs', 'Autor (filtro)', f.authors)}
        ${selF('keywordIs', 'Palavra-chave (filtro)', f.keywords)}${selF('tagIs', 'Etiqueta', f.tags)}
        <div class="field"><label>Período (AAAA ou AAAA-MM-DD)</label><div class="grid2"><input name="from" value="${esc(params.from || '')}" placeholder="de" pattern="\\d{4}(-\\d{2}(-\\d{2})?)?"><input name="to" value="${esc(params.to || '')}" placeholder="até" pattern="\\d{4}(-\\d{2}(-\\d{2})?)?"></div></div>
      </div></details>
    </form>
    <div id="results">${r ? renderResults(r, params) : '<div class="card empty"><h2>Pesquise na sua biblioteca</h2><p>Combine critérios e filtros; os resultados surgem ordenados por relevância.</p></div>'}</div>`;
  $('#sf').onsubmit = (e) => {
    e.preventDefault();
    const o = {};
    for (const [k, v] of new FormData(e.target)) if (String(v).trim()) o[k] = String(v).trim();
    go('/search', o);
  };
}
function renderResults(r, params) {
  if (!r.results.length) return `<div class="card empty"><h2>Sem resultados</h2><p>Experimente menos critérios ou termos mais curtos (a pesquisa já aceita prefixos).</p></div>`;
  const rest = { ...params }; delete rest.page;
  return `<div class="toolbar"><span>${r.total} resultado${r.total === 1 ? '' : 's'} · por relevância</span></div>` +
    r.results.map((d) => `
    <article class="result">
      <a class="r-title" href="#/doc/${d.id}">${esc(d.title)}</a>
      <div class="r-meta">${extBadge(d.ext)}${d.nature ? `<span class="chip nature">${esc(d.nature)}</span>` : ''}
        ${[d.author, fmtDate(d.date), d.source].filter(Boolean).map(esc).join(' · ')}</div>
      ${d.snippet ? `<p class="snip">${d.snippet}</p>` : d.description ? `<p class="snip desc">${esc(short(d.description, 260))}</p>` : ''}
      <div class="chips">${kwChips(d.keywords.slice(0, 8))}${d.tags.map((t) => `<a class="chip tag" href="#/library?${qs({ tagIs: t })}">${esc(t)}</a>`).join('')}</div>
    </article>`).join('') + pager(r, { path: '/search', params });
}

/* ---------- entrada de palavras-chave (chips) ---------- */
function chipInput(host, initial, listId, placeholder) {
  let items = [...initial];
  host.classList.add('chipbox');
  const draw = () => {
    host.innerHTML = items.map((t, i) => `<span class="chip">${esc(t)}<button type="button" data-i="${i}" aria-label="Remover ${esc(t)}">×</button></span>`).join('') +
      `<input ${listId ? `list="${listId}"` : ''} placeholder="${esc(placeholder)}">`;
    const input = $('input', host);
    const add = () => {
      for (const t of input.value.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)) if (!items.some((x) => x.toLowerCase() === t.toLowerCase())) items.push(t);
      input.value = '';
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); add(); draw(); $('input', host).focus(); }
      else if (e.key === 'Backspace' && !input.value && items.length) { items.pop(); draw(); $('input', host).focus(); }
    };
    input.onblur = () => { if (input.value.trim()) { add(); draw(); } };
    $$('button', host).forEach((b) => (b.onclick = () => { items.splice(+b.dataset.i, 1); draw(); }));
  };
  host.onclick = (e) => { if (e.target === host) $('input', host).focus(); };
  draw();
  return {
    get: () => { const i = $('input', host); if (i && i.value.trim()) { i.dispatchEvent(new Event('blur')); } return items; },
    set: (v) => { items = [...v]; draw(); },
  };
}

function metaForm(d, f, { suggested = {} } = {}) {
  const sg = (k) => (suggested[k] ? '<span class="sugg">sugerido</span>' : '');
  return `
    <div class="field"><label for="m_title">Título *${sg('title')}</label><input id="m_title" name="title" required maxlength="500" value="${esc(d.title)}"></div>
    <div class="field"><label for="m_author">Autor(es) ${sg('author')}</label><input id="m_author" name="author" maxlength="500" value="${esc(d.author)}" placeholder="Vários autores separados por ;"></div>
    <div class="grid2">
      <div class="field"><label for="m_nature">Natureza ${sg('nature')}</label><input id="m_nature" name="nature" list="dl_nature" value="${esc(d.nature)}" placeholder="Escolha ou escreva"></div>
      <div class="field"><label for="m_date">Data ${sg('date')}</label><input id="m_date" name="date" value="${esc(d.date)}" placeholder="AAAA-MM-DD" pattern="\\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\\d|3[01]))?)?" title="AAAA, AAAA-MM ou AAAA-MM-DD"></div>
    </div>
    <div class="field"><label for="m_source">Fonte ${sg('source')}</label><input id="m_source" name="source" maxlength="500" value="${esc(d.source)}" placeholder="Revista, instituição, tribunal ou endereço"></div>
    <div class="field"><label>Palavras-chave ${sg('keywords')}</label><div data-chips="keywords"></div><span class="hint">Enter ou vírgula para adicionar</span></div>
    <div class="grid2">
      <div class="field"><label for="m_category">Categoria</label><input id="m_category" name="category" list="dl_category" maxlength="120" value="${esc(d.category)}" placeholder="Ex.: Direito Civil"></div>
      <div class="field"><label>Etiquetas</label><div data-chips="tags"></div></div>
    </div>
    <div class="field"><label for="m_desc">Descrição ${sg('description')}</label><textarea id="m_desc" name="description" maxlength="5000">${esc(d.description)}</textarea></div>
    <datalist id="dl_nature">${[...new Set([...f.suggestedNatures, ...f.natures.map((n) => n.value)])].map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
    <datalist id="dl_category">${f.categories.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>
    <datalist id="dl_kw">${f.keywords.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>
    <datalist id="dl_tag">${f.tags.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>`;
}
function bindMetaForm(root, d) {
  const kw = chipInput($('[data-chips=keywords]', root), d.keywords || [], 'dl_kw', 'Adicionar…');
  const tg = chipInput($('[data-chips=tags]', root), d.tags || [], 'dl_tag', 'Adicionar…');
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

/* ---------- carregar ---------- */
async function uploadView() {
  view.innerHTML = `
    <div class="page-head"><div><h1>Carregar documentos</h1><p>PDF, DOCX, DOC ou TXT. O texto é lido automaticamente e os metadados são sugeridos para confirmação.</p></div></div>
    <label class="drop" id="drop" for="pick"><strong>Largue aqui os ficheiros ou clique para escolher</strong><span class="muted">Pode selecionar vários ficheiros de uma só vez</span></label>
    <input id="pick" type="file" multiple hidden accept=".pdf,.docx,.doc,.txt">
    <div id="queue"></div>`;
  const drop = $('#drop'), pick = $('#pick');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => handleFiles([...e.dataTransfer.files]));
  pick.onchange = () => { handleFiles([...pick.files]); pick.value = ''; };

  const cards = new Map();
  async function handleFiles(files) {
    if (!files.length) return;
    const q = $('#queue');
    const note = document.createElement('div');
    note.className = 'loading';
    note.innerHTML = `<span class="spin"></span>A analisar ${files.length} ficheiro${files.length > 1 ? 's' : ''} e a extrair texto…`;
    q.append(note);
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    try {
      const res = await api('/uploads', { method: 'POST', body: fd });
      const f = await getFacets();
      note.remove();
      for (const u of res) addCard(u, f);
      updateSaveBar();
    } catch (e) {
      note.remove();
      toast(e.message, true);
    }
  }
  function addCard(u, f) {
    const el = document.createElement('section');
    el.className = 'card up-card';
    if (u.error) {
      el.innerHTML = `<div class="file"><b>${esc(u.fileName)}</b></div><div><div class="notice err">${esc(u.error)}</div><button class="btn sm" data-x>Dispensar</button></div>`;
      $('[data-x]', el).onclick = () => el.remove();
      $('#queue').append(el);
      return;
    }
    const s = u.suggestions;
    const marked = { title: 1, author: !!s.author, nature: !!s.nature, date: !!s.date, source: !!s.source, keywords: s.keywords.length, description: !!s.description };
    el.innerHTML = `
      <div class="file"><b>${extBadge(u.ext)}${esc(u.fileName)}</b>${fmtSize(u.size)}${u.pages ? ` · ${u.pages} pág.` : ''}<br>${u.textLength.toLocaleString('pt-PT')} caracteres lidos
        <div style="margin-top:10px"><button class="btn sm danger" data-x>Remover</button></div></div>
      <div>
        ${u.duplicate ? `<div class="notice warn">Este ficheiro parece já existir na biblioteca: <a href="#/doc/${u.duplicate.id}" target="_blank">${esc(u.duplicate.title)}</a>.</div>` : ''}
        ${u.warnings.map((w) => `<div class="notice warn">${esc(w)}</div>`).join('')}
        <form>${metaForm({ ...s, tags: [], category: '' }, f, { suggested: marked })}</form>
        <div class="status"></div>
      </div>`;
    const form = bindMetaForm(el, { keywords: s.keywords, tags: [] });
    $('form', el).onsubmit = (e) => e.preventDefault();
    $('[data-x]', el).onclick = async () => { await api('/uploads/' + u.uploadId, { method: 'DELETE' }).catch(() => {}); cards.delete(el); el.remove(); updateSaveBar(); };
    cards.set(el, { u, form, saved: false });
    $('#queue').append(el);
  }
  function updateSaveBar() {
    $('#savebar')?.remove();
    const pending = [...cards.entries()].filter(([, c]) => !c.saved);
    if (!pending.length) return;
    const bar = document.createElement('div');
    bar.className = 'savebar'; bar.id = 'savebar';
    bar.innerHTML = `<span class="muted">${pending.length} documento${pending.length > 1 ? 's' : ''} por guardar</span><button class="btn primary">Guardar ${pending.length > 1 ? 'todos' : 'documento'}</button>`;
    $('button', bar).onclick = async (e) => {
      e.target.disabled = true;
      let ok = 0;
      for (const [el, c] of pending) {
        const st = $('.status', el);
        try {
          const doc = await api('/documents', jsonOpts('POST', { uploadId: c.u.uploadId, ...c.form.read() }));
          c.saved = true; ok++;
          $$('input,textarea,button', el).forEach((x) => (x.disabled = true));
          st.innerHTML = `<div class="notice ok">Guardado — <a href="#/doc/${doc.id}">abrir ficha</a></div>`;
        } catch (err) {
          st.innerHTML = `<div class="notice err">${esc(err.message)}</div>`;
        }
      }
      invalidate();
      if (ok) toast(`${ok} documento${ok > 1 ? 's guardados' : ' guardado'}.`);
      updateSaveBar();
    };
    $('#queue').append(bar);
  }
}

/* ---------- ficha do documento ---------- */
async function docView({ args, live }) {
  const id = args[0];
  const [d, f] = await Promise.all([api('/documents/' + id), getFacets()]);
  if (!live()) return;
  const src = d.ext === 'pdf' ? `/api/documents/${id}/file#toolbar=1&navpanes=0` : `/api/documents/${id}/preview`;
  const show = () => {
    $('#meta').innerHTML = `
      <div class="meta"><dl>
        <div><dt>Natureza</dt><dd>${d.nature ? `<a class="chip nature" href="#/library?${qs({ natureIs: d.nature })}">${esc(d.nature)}</a>` : ''}</dd></div>
        <div><dt>Autor(es)</dt><dd>${d.authors.map((a) => `<a href="#/library?${qs({ authorIs: a })}">${esc(a)}</a>`).join('; ')}</dd></div>
        <div><dt>Data</dt><dd>${esc(fmtDate(d.date))}</dd></div>
        <div><dt>Fonte</dt><dd>${esc(d.source)}</dd></div>
        <div><dt>Palavras-chave</dt><dd><div class="chips">${kwChips(d.keywords)}</div></dd></div>
        <div><dt>Categoria</dt><dd>${d.category ? `<a href="#/library?${qs({ category: d.category })}">${esc(d.category)}</a>` : ''}</dd></div>
        <div><dt>Etiquetas</dt><dd><div class="chips">${d.tags.map((t) => `<a class="chip tag" href="#/library?${qs({ tagIs: t })}">${esc(t)}</a>`).join('')}</div></dd></div>
        <div><dt>Descrição</dt><dd>${esc(d.description)}</dd></div>
        <div><dt>Ficheiro</dt><dd>${extBadge(d.ext)}${esc(d.fileName)}<br><small>${fmtSize(d.size)} · ${d.textLength.toLocaleString('pt-PT')} caracteres indexados · adicionado a ${esc(fmtTs(d.createdAt))}</small></dd></div>
      </dl>
      <div class="actions">
        <a class="btn primary" href="/api/documents/${id}/file?download=1">Descarregar</a>
        <button class="btn" id="bEdit">Editar</button>
        <button class="btn" id="bRep">Substituir ficheiro</button>
        <button class="btn danger" id="bDel">Eliminar</button>
        <input type="file" id="repPick" hidden accept=".pdf,.docx,.doc,.txt">
      </div></div>`;
    $('#bEdit').onclick = edit;
    $('#bDel').onclick = async () => {
      if (!(await confirmDlg('Eliminar documento?', `“${d.title}” e o respetivo ficheiro serão eliminados definitivamente. Esta ação não pode ser anulada.`, 'Eliminar'))) return;
      try { await api('/documents/' + id, { method: 'DELETE' }); invalidate(); toast('Documento eliminado.'); go('/library'); } catch (e) { toast(e.message, true); }
    };
    $('#bRep').onclick = () => $('#repPick').click();
    $('#repPick').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!(await confirmDlg('Substituir ficheiro?', `O ficheiro atual será substituído por “${file.name}” e o texto será reindexado. Os metadados mantêm-se.`, 'Substituir', false))) return;
      const fd = new FormData(); fd.append('file', file);
      try {
        const r = await api(`/documents/${id}/file`, { method: 'POST', body: fd });
        Object.assign(d, r.document);
        r.warnings.forEach((w) => toast(w, true));
        toast('Ficheiro substituído.');
        $('#viewerFrame').src = d.ext === 'pdf' ? `/api/documents/${id}/file#toolbar=1&navpanes=0&t=${Date.now()}` : `/api/documents/${id}/preview?t=${Date.now()}`;
        show();
      } catch (err) { toast(err.message, true); }
    };
  };
  const edit = () => {
    $('#meta').innerHTML = `<form id="ef">${metaForm(d, f)}
      <div class="actions" style="margin-top:4px"><button class="btn primary" type="submit">Guardar alterações</button><button class="btn" type="button" id="bCancel">Cancelar</button>
      <button class="btn sm" type="button" id="bSug" title="Preenche campos vazios com base no texto do documento">✨ Sugerir a partir do conteúdo</button></div></form>`;
    const form = bindMetaForm($('#ef'), d);
    $('#bCancel').onclick = show;
    $('#bSug').onclick = async () => {
      try { form.fill(await api(`/documents/${id}/suggest`, { method: 'POST' }), true); toast('Campos vazios preenchidos com sugestões — reveja antes de guardar.'); } catch (e) { toast(e.message, true); }
    };
    $('#ef').onsubmit = async (e) => {
      e.preventDefault();
      try {
        Object.assign(d, await api('/documents/' + id, jsonOpts('PUT', form.read())));
        invalidate(); toast('Alterações guardadas.'); $('#docTitle').textContent = d.title; show();
      } catch (err) { toast(err.message, true); }
    };
  };
  view.innerHTML = `
    <a class="crumb" href="#/library">← Biblioteca</a>
    <div class="page-head"><h1 id="docTitle">${esc(d.title)}</h1></div>
    <div class="docgrid">
      <div class="viewer"><iframe id="viewerFrame" title="Visualização do documento" src="${src}"></iframe></div>
      <aside class="card" id="meta"></aside>
    </div>`;
  $('#docTitle').textContent = d.title;
  show();
}

route();
