import { view, $, $$, esc, qs, plural, api, jsonOpts, dialog, confirmDlg, toast, getFacets, invalidate, options, go, remember, refresh, extBadge, favMark, ocrMark, kwChips, fmtDate, download, tagChip } from '../core.js';
import { keysOn } from '../shortcuts.js';
import { pager, exportDialog, collectionDialog, suggestField, bindSuggest, newsBanner, bindNewsBanner } from '../components.js';

const FILTER_LABELS = { natureIs: 'Natureza', authorIs: 'Autor', keywordIs: 'Palavra-chave', tagIs: 'Etiqueta', tribunalIs: 'Tribunal', relatorIs: 'Relator(a)', ano: 'Ano', category: 'Categoria', collection: 'Coleção', artigo: 'Artigo citado', tipoPeca: 'Tipo de peça', processo: 'Processo', q: 'Pesquisa', favorite: 'Apenas favoritos', unread: 'Ainda não abertos', ocr: 'Sem texto pesquisável' };
const COLS = [['author', 'Autor'], ['nature', 'Natureza'], ['date', 'Data'], ['tribunal', 'Tribunal'], ['relator', 'Relator(a)'], ['keywords', 'Palavras-chave'], ['tags', 'Etiquetas']];
const DEFAULT_COLS = ['author', 'nature', 'date', 'keywords'];
const getCols = () => { try { const c = JSON.parse(localStorage.getItem('jx.cols')); if (Array.isArray(c)) return c; } catch {} return DEFAULT_COLS; };
let lastKeysOff = null; // retira os atalhos da lista anterior quando a página é desenhada outra vez
const hasFilters = (params) => Object.keys(FILTER_LABELS).some((k) => params[k]);

export default async function library({ params, live }) {
  const sort = params.sort || (params.q ? 'relevance' : 'title');
  const order = params.order || (sort === 'added' || sort === 'date' ? 'desc' : 'asc');
  const pageSize = ['25', '50', '100'].includes(params.pageSize) ? params.pageSize : '25';
  const [f, r, cols] = await Promise.all([getFacets(), api('/search?' + qs({ ...params, sort, order, pageSize })), api('/collections')]);
  if (!live()) return;
  const f0 = f;
  const col = params.collection ? cols.find((c) => String(c.id) === params.collection) : null;
  const selected = new Set();
  const cols_ = getCols();
  const showCol = (k) => cols_.includes(k);

  // células editáveis no próprio sítio (autor, natureza, data): clicar em ✎ ou fazer duplo clique
  const EDIT = { author: 'autor', nature: 'natureza', date: 'data' };
  const cellHtml = (f, d) => {
    const shown = f === 'nature' ? (d.nature ? `<span class="chip nature">${esc(d.nature)}</span>` : '') : f === 'date' ? (d.date ? esc(fmtDate(d.date)) : '<span class="muted">sem data</span>') : esc(d.author);
    return `<span class="cell-edit">${shown}<button type="button" class="cellbtn" aria-label="Editar ${EDIT[f]} de ${esc(d.title)}">✎</button></span>`;
  };
  const th = (key, label) => {
    const next = sort === key && order === 'asc' ? 'desc' : 'asc';
    const arrow = sort === key ? (order === 'asc' ? ' (A→Z)' : ' (Z→A)') : '';
    return `<th class="${sort === key ? 'sorted' : ''}" ${sort === key ? `aria-sort="${order === 'asc' ? 'ascending' : 'descending'}"` : ''}><a href="#/library?${qs({ ...params, sort: key, order: next, page: '', cursor: '', cdir: '' })}" title="Ordenar por ${label.toLowerCase()}">${label}${arrow}</a></th>`;
  };
  const sel = (id, label, list, key, all = 'Todos') => `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-key="${key}">${options(list, params[key], all)}</select></div>`;
  const sortOpts = [['title:asc', 'Título (A→Z)'], ['title:desc', 'Título (Z→A)'], ['author:asc', 'Autor (A→Z)'], ['date:desc', 'Data (mais recente)'], ['date:asc', 'Data (mais antiga)'], ['added:desc', 'Adicionados recentemente'], ...(params.q ? [['relevance:asc', 'Relevância']] : [])];
  const curSort = sort === 'relevance' ? 'relevance:asc' : `${sort}:${order}`;
  const title = col ? col.name : params.favorite ? 'Favoritos' : params.unread ? 'Documentos por ler' : params.ocr === 'weak' ? 'Digitalizações com leitura fraca' : params.ocr ? 'Documentos sem texto pesquisável' : params.processo ? 'Processo ' + params.processo : 'Biblioteca';

  const filterChips = Object.entries(FILTER_LABELS).filter(([k]) => params[k]).map(([k, l]) => {
    const rest = { ...params }; delete rest[k]; delete rest.page; delete rest.cursor; delete rest.cdir;
    const val = k === 'collection' ? col?.name || params[k] : k === 'artigo' ? 'art. ' + params[k].split('~')[1] : params[k];
    return `<span class="chip">${k === 'favorite' || k === 'ocr' || k === 'unread' ? (k === 'ocr' && params.ocr === 'weak' ? 'Leitura fraca' : l) : `${l}: ${esc(val)}`}<a href="#/library?${qs(rest)}">Remover filtro</a></span>`;
  });

  view.innerHTML = `
    <div class="page-head"><div><h1>${esc(title)}</h1><p>${col?.description ? esc(col.description) + ' · ' : ''}${plural(r.total, 'documento', 'documentos')}${hasFilters(params) ? ' com os filtros aplicados' : ' na biblioteca'}.</p></div>
      <div class="actions">${params.processo ? `<a class="btn" href="#/processo?${qs({ n: params.processo })}">Ver por ordem de data</a>` : ''}<a class="btn accent" href="#/upload">Adicionar documento</a></div></div>
    <div class="lib">
      <aside class="filters" aria-label="Filtros"><h2>Filtrar por</h2>
        ${sel('f1', 'Natureza do documento', f.natures, 'natureIs')}${sel('f2', 'Categoria', f.categories, 'category')}
        <div class="field"><label for="f6">Coleção</label><select id="f6" data-key="collection"><option value="">Todas</option>${cols.map((c) => `<option value="${c.id}" ${String(c.id) === params.collection ? 'selected' : ''}>${esc(c.name)} (${c.n})</option>`).join('')}</select></div>
        ${suggestField('f3', 'Autor', 'author', params.authorIs)}${suggestField('f4', 'Palavra-chave', 'keyword', params.keywordIs)}${suggestField('f5', 'Etiqueta', 'tag', params.tagIs)}
        ${f.tribunals?.length ? sel('f7', 'Tribunal', f.tribunals, 'tribunalIs') : ''}${f.relators?.length ? sel('f8', 'Relator(a)', f.relators, 'relatorIs') : ''}${f.years?.length ? sel('f9', 'Ano', f.years, 'ano') : ''}
        ${f.pieces?.length ? sel('f10', 'Tipo de peça', f.pieces, 'tipoPeca') : ''}${f.processes?.length ? sel('f11', 'Processo', f.processes, 'processo') : ''}
        <label class="check"><input type="checkbox" id="favOnly"${params.favorite ? 'checked' : ''}> Apenas favoritos</label>
        <label class="check"><input type="checkbox" id="unreadOnly" ${params.unread ? 'checked' : ''}> Só os que ainda não abri</label>
        <label class="check"><input type="checkbox" id="ocrOnly" ${params.ocr === 'needed' ? 'checked' : ''}> Só sem texto pesquisável</label>
        ${hasFilters(params) ? '<a class="btn" href="#/library" style="width:100%;margin-top:8px">Limpar filtros</a>' : ''}
      </aside>
      <section aria-label="Lista de documentos">
        <div class="libbar">
          <form id="libSearch"><label class="sr" for="libQ">Pesquisar nesta lista</label><input id="libQ" type="search" value="${esc(params.q || '')}" placeholder="Pesquisar na biblioteca…" autocomplete="off"><button class="btn primary">Pesquisar</button></form>
          <label class="sr" for="sortSel">Ordenar por</label>
          <select id="sortSel">${sortOpts.map(([v, l]) => `<option value="${v}" ${v === curSort ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <label class="sr" for="psSel">Documentos por página</label>
          <select id="psSel">${['25', '50', '100'].map((n) => `<option value="${n}" ${n === pageSize ? 'selected' : ''}>${n} por página</option>`).join('')}</select>
          <button class="btn" id="colsBtn">Colunas</button><button class="btn" id="expAll" ${r.total ? '' : 'disabled'}>Exportar lista</button>
          <button class="btn" id="saveSearch" ${hasFilters(params) ? '' : 'disabled'} title="Guarda os filtros atuais para os repetir com um clique">Guardar esta pesquisa</button>
        </div>
        ${filterChips.length ? `<div class="active-filters"><span class="muted">Filtros ativos:</span>${filterChips.join('')}<a href="#/library">Limpar tudo</a></div>` : ''}
        ${newsBanner(params, '/library')}
        <div id="bulk"></div>
        ${r.results.length ? `<div class="tablewrap"><table class="docs"><thead><tr>
          <th class="cb"><label class="sr" for="selAll">Selecionar todos desta página</label><input type="checkbox" id="selAll"></th>
          ${th('title', 'Título')}${showCol('author') ? th('author', 'Autor') : ''}${showCol('nature') ? th('nature', 'Natureza') : ''}${showCol('date') ? th('date', 'Data') : ''}${showCol('tribunal') ? '<th>Tribunal</th>' : ''}${showCol('relator') ? '<th>Relator(a)</th>' : ''}${showCol('keywords') ? '<th>Palavras-chave</th>' : ''}${showCol('tags') ? '<th>Etiquetas</th>' : ''}</tr></thead><tbody>
          ${r.results.map((d) => `<tr data-id="${d.id}" data-vt="d${d.id}">
            <td class="cb"><label class="sr" for="c${d.id}">Selecionar ${esc(d.title)}</label><input type="checkbox" id="c${d.id}" data-sel="${d.id}"></td>
            <td><a class="doc-title" href="#/doc/${d.id}${params.q ? '?' + qs({ q: params.q, page: d.snippetPage }) : ''}">${extBadge(d.ext)}${esc(d.title)}</a>${favMark(d)}${ocrMark(d)}
              ${d.snippet ? `<div class="muted" style="margin-top:4px">${d.snippetPage ? `<b>pág. ${d.snippetPage}</b> · ` : ''}${d.snippet}</div>` : ''}</td>
            ${showCol('author') ? `<td data-f="author">${cellHtml('author', d)}</td>` : ''}
            ${showCol('nature') ? `<td data-f="nature">${cellHtml('nature', d)}</td>` : ''}
            ${showCol('date') ? `<td data-f="date" style="white-space:nowrap">${cellHtml('date', d)}</td>` : ''}
            ${showCol('tribunal') ? `<td>${esc(d.tribunal || '')}</td>` : ''}${showCol('relator') ? `<td>${esc(d.relator || '')}</td>` : ''}
            ${showCol('keywords') ? `<td><div class="chips">${kwChips(d.keywords.slice(0, 4))}</div></td>` : ''}${showCol('tags') ? `<td><div class="chips">${(d.tags || []).slice(0, 4).map((t) => tagChip(t)).join('')}</div></td>` : ''}</tr>`).join('')}
        </tbody></table></div>${pager(r, { path: '/library', params: { ...params, sort, order, pageSize } })}`
        : `<div class="card empty"><h2>${hasFilters(params) ? 'Nenhum documento corresponde à sua pesquisa' : 'A biblioteca está vazia'}</h2><p>${hasFilters(params) ? 'Experimente remover alguns filtros ou usar termos mais curtos.' : 'Adicione os seus documentos para começar a organizá-los.'}</p>${hasFilters(params) ? '<a class="btn" href="#/library">Limpar filtros</a>' : '<a class="btn primary lg" href="#/upload">Adicionar documento</a>'}</div>`}
      </section>
    </div>`;

  bindNewsBanner(params, '/library');
  function startEdit(td) {
    if (td.querySelector('input')) return;
    const f = td.dataset.f, id = +td.closest('tr').dataset.id;
    const d = r.results.find((x) => x.id === id);
    const old = f === 'date' ? d.date : d[f] || '';
    const before = td.innerHTML;
    if (f === 'nature' && !$('#natList')) {
      const dl = document.createElement('datalist');
      dl.id = 'natList';
      dl.innerHTML = [...new Set([...(f0.suggestedNatures || []), ...f0.natures.map((n) => n.value)])].map((n) => `<option value="${esc(n)}">`).join('');
      view.append(dl);
    }
    td.innerHTML = `<input class="cell-input" ${f === 'nature' ? 'list="natList"' : ''} ${f === 'date' ? 'inputmode="numeric" placeholder="AAAA-MM-DD" maxlength="10"' : 'maxlength="500"'} value="${esc(old)}" aria-label="Editar ${EDIT[f]} de ${esc(d.title)}. Enter guarda, Esc cancela.">`;
    const input = $('input', td);
    input.focus(); input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const v = input.value.trim();
      if (!save || v === old) { td.innerHTML = before; if (save === false) $('.cellbtn', td)?.focus(); return; }
      try {
        const nd = await api(`/documents/${id}/field`, jsonOpts('PATCH', { field: f, value: v }));
        Object.assign(d, { author: nd.author, nature: nd.nature, date: nd.date });
        td.innerHTML = cellHtml(f, d);
        td.classList.add('saved');
        invalidate();
        toast('Alteração guardada.');
      } catch (e) { toast(e.message, true); td.innerHTML = before; }
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    };
    input.onblur = () => finish(true);
  }
  view.onclick = (e) => { const b = e.target.closest('.cellbtn'); if (b) startEdit(b.closest('td')); };
  view.ondblclick = (e) => { const td = e.target.closest('td[data-f]'); if (td) startEdit(td); };
  const nav = (patch) => { const p = { ...params, ...patch }; delete p.page; delete p.cursor; delete p.cdir; go('/library', p); };
  $$('.filters select').forEach((s) => (s.onchange = () => nav({ [s.dataset.key]: s.value })));
  const keyOf = { author: 'authorIs', keyword: 'keywordIs', tag: 'tagIs' };
  bindSuggest($('.filters'), (kind, value) => nav({ [keyOf[kind]]: value }));
  $('#favOnly').onchange = (e) => nav({ favorite: e.target.checked ? '1' : '' });
  $('#unreadOnly').onchange = (e) => nav({ unread: e.target.checked ? '1' : '' });
  $('#ocrOnly').onchange = (e) => nav({ ocr: e.target.checked ? 'needed' : '' });
  $('#libSearch').onsubmit = (e) => {
    e.preventDefault();
    const q = $('#libQ').value.trim();
    remember(q);
    nav({ q, sort: q ? 'relevance' : params.sort === 'relevance' ? '' : params.sort, order: '' });
  };
  $('#sortSel').onchange = (e) => { const [s, o] = e.target.value.split(':'); nav({ sort: s, order: o }); };
  $('#psSel').onchange = (e) => nav({ pageSize: e.target.value });
  $('#colsBtn').onclick = async () => {
    const v = await dialog({ title: 'Colunas da tabela', text: 'Escolha o que quer ver em cada documento. O título aparece sempre.', ok: 'Aplicar',
      fields: COLS.map(([k, l]) => `<label class="check"><input type="checkbox" name="${k}" value="1" ${showCol(k) ? 'checked' : ''}> ${l}</label>`).join('') });
    if (!v) return;
    localStorage.setItem('jx.cols', JSON.stringify(COLS.map(([k]) => k).filter((k) => v[k])));
    refresh();
  };
  $('#expAll').onclick = () => exportDialog(plural(r.total, 'documento', 'documentos') + ' desta lista', { ...params, sort, order });
  $('#saveSearch').onclick = async () => {
    const v = await dialog({ title: 'Guardar esta pesquisa', text: 'Fica disponível no painel e na página de pesquisa.', ok: 'Guardar',
      fields: `<div class="field"><label for="ss_name">Nome</label><input id="ss_name" name="name" required maxlength="120" value="${esc(title)}"></div>` });
    if (!v?.name.trim()) return;
    const q = { ...params }; delete q.page;
    try { await api('/saved-searches', jsonOpts('POST', { name: v.name, route: '/library', query: qs(q) })); toast('Pesquisa guardada.'); } catch (e) { toast(e.message, true); }
  };

  /* seleção e ações em lote */
  const renderBulk = () => {
    const n = selected.size;
    $$('tbody tr', view).forEach((tr) => tr.classList.toggle('sel', selected.has(+tr.dataset.id)));
    $('#bulk').innerHTML = n ? `<div class="bulkbar" role="region" aria-label="Ações sobre a seleção"><b>${plural(n, 'selecionado', 'selecionados')}</b>
      <button class="btn sm" data-b="setCategory">Atribuir categoria</button><button class="btn sm" data-b="addToCollection">Adicionar a coleção</button>
      ${col ? '<button class="btn sm" data-b="removeFromCollection">Retirar desta coleção</button>' : ''}
      <button class="btn sm" data-b="addTag">Adicionar etiqueta</button><button class="btn sm" data-b="removeTag">Retirar etiqueta</button><button class="btn sm" data-b="addKeyword">Adicionar palavra-chave</button>
      <button class="btn sm" data-b="favorite">Marcar como favoritos</button><button class="btn sm" data-b="unfavorite">Retirar dos favoritos</button>
      <button class="btn sm" data-b="export">Exportar seleção</button><button class="btn sm" data-b="biblio">Bibliografia</button><button class="btn sm" data-b="share">Partilhar (pacote)</button><button class="btn sm danger" data-b="delete">Enviar para a lixeira</button><button class="btn sm" data-b="clear">Limpar seleção</button></div>` : '';
    const all = $('#selAll');
    if (all) { all.checked = n > 0 && $$('[data-sel]').every((c) => c.checked); all.indeterminate = n > 0 && !all.checked; }
    $$('[data-b]').forEach((b) => (b.onclick = () => bulk(b.dataset.b)));
  };
  async function bulk(action) {
    const ids = [...selected], n = plural(ids.length, 'documento', 'documentos');
    if (action === 'clear') { selected.clear(); $$('[data-sel]').forEach((c) => (c.checked = false)); return renderBulk(); }
    if (action === 'export') return exportDialog(n, { ids: ids.join(',') });
    if (action === 'biblio') return go('/bibliografia', { ids: ids.join(',') });
    if (action === 'share') {
      const v = await dialog({ title: 'Partilhar como pacote', text: `Cria um ficheiro com os ${n} selecionados (documentos, fichas, notas e excertos) que outra pessoa pode importar no JurisIndex dela.`, ok: 'Criar pacote',
        fields: '<div class="field"><label for="sh_name">Nome do pacote</label><input id="sh_name" name="name" maxlength="100" value="Documentos partilhados"></div><label class="check"><input type="checkbox" name="notes" value="1" checked> Incluir as minhas notas e excertos</label>' });
      if (v) download('/api/share/export?' + qs({ ids: ids.join(','), name: v.name, notes: v.notes ? '1' : '0' }));
      return;
    }
    const body = { ids, action };
    if (action === 'delete') {
      if (!(await confirmDlg('Enviar para a lixeira?', `${n} ficarão na lixeira durante 30 dias e podem ser restaurados nesse prazo.`, `Enviar ${n} para a lixeira`))) return;
    } else if (action === 'removeFromCollection') {
      try { await api(`/collections/${params.collection}/docs`, jsonOpts('DELETE', { ids })); toast(`${n} retirados da coleção.`); invalidate(); return refresh(); } catch (e) { return toast(e.message, true); }
    } else if (action === 'addToCollection') {
      const c = await collectionDialog(`Os ${n} selecionados serão adicionados à coleção.`);
      if (!c) return;
      Object.assign(body, c.id ? { value: c.id } : { newName: c.newName });
    } else if (['setCategory', 'addTag', 'removeTag', 'addKeyword'].includes(action)) {
      const t = { setCategory: ['Atribuir categoria', 'Categoria', `Os ${n} passam a pertencer a esta categoria (substitui a anterior).`],
        addTag: ['Adicionar etiqueta', 'Etiqueta', `A etiqueta é acrescentada a ${n}.`], removeTag: ['Retirar etiqueta', 'Etiqueta a retirar', `A etiqueta é retirada de ${n}. Os documentos não são eliminados.`],
        addKeyword: ['Adicionar palavra-chave', 'Palavra-chave', `A palavra-chave é acrescentada a ${n}.`] }[action];
      const v = await dialog({ title: t[0], text: t[2], ok: 'Aplicar', fields: `<div class="field"><label for="b_value">${t[1]}</label><input id="b_value" name="value" required maxlength="100" autocomplete="off"></div>` });
      if (!v) return;
      body.value = v.value;
    }
    try {
      const res = await api('/bulk', jsonOpts('POST', body));
      invalidate();
      if (action === 'delete') {
        toast(`${plural(res.updated, 'documento enviado', 'documentos enviados')} para a lixeira.`, false, { action: { label: 'Desfazer', run: async () => {
          await api('/trash/restore', jsonOpts('POST', { ids }));
          invalidate(); toast('Restaurado: está outra vez na biblioteca.'); refresh();
        } } });
      } else toast(`Alteração aplicada a ${plural(res.updated, 'documento', 'documentos')}.`);
      refresh();
    } catch (e) { toast(e.message, true); }
  }
  $$('[data-sel]').forEach((c) => (c.onchange = () => { c.checked ? selected.add(+c.dataset.sel) : selected.delete(+c.dataset.sel); renderBulk(); }));
  const all = $('#selAll');
  if (all) all.onchange = () => { $$('[data-sel]').forEach((c) => { c.checked = all.checked; all.checked ? selected.add(+c.dataset.sel) : selected.delete(+c.dataset.sel); }); renderBulk(); };

  /* seleção por intervalo: Shift + clique na segunda caixa seleciona tudo o que está entre as duas */
  const boxes = $$('[data-sel]');
  let lastBox = -1;
  boxes.forEach((c, i) => c.addEventListener('click', (ev) => {
    if (ev.shiftKey && lastBox >= 0) {
      const [a, b] = [Math.min(lastBox, i), Math.max(lastBox, i)];
      for (let k = a; k <= b; k++) { boxes[k].checked = c.checked; c.checked ? selected.add(+boxes[k].dataset.sel) : selected.delete(+boxes[k].dataset.sel); }
      renderBulk();
    }
    lastBox = i;
  }));

  /* atalhos nas listas: j/k movem, x seleciona, o abre, e etiqueta, s favorito (o cursor é a linha com contorno) */
  lastKeysOff?.();
  let cur = -1;
  const rows = () => $$('tbody tr[data-id]', view);
  const mark = (i) => {
    const rs = rows();
    if (!rs.length) return;
    cur = Math.max(0, Math.min(rs.length - 1, i));
    rs.forEach((r, k) => r.classList.toggle('kb', k === cur));
    rs[cur].scrollIntoView({ block: 'nearest' });
  };
  const curId = () => +(rows()[cur]?.dataset.id || 0);
  const setSel = (id, on) => { const c = $(`[data-sel="${id}"]`); if (!c) return; c.checked = on; on ? selected.add(id) : selected.delete(id); renderBulk(); };
  const onKey = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.defaultPrevented || !keysOn() || !location.hash.startsWith('#/library') || !rows().length) return;
    const t = document.activeElement;
    if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName) || t.isContentEditable)) return;
    if (document.querySelector('dialog[open]') || document.body.classList.contains('tutorial-on')) return;
    const k = e.key;
    if (k === 'j') mark(cur + 1);
    else if (k === 'k') mark(cur < 0 ? 0 : cur - 1);
    else if (cur < 0) return;
    else if (k === 'x') setSel(curId(), !selected.has(curId()));
    else if (k === 'o' || k === 'Enter') go('/doc/' + curId());
    else if (k === 'e' || k === 's') { if (!selected.size) setSel(curId(), true); bulk(k === 'e' ? 'addTag' : 'favorite'); }
    else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  lastKeysOff = () => document.removeEventListener('keydown', onKey);
}
