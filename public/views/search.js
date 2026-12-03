import { tagChip, view, $, $$, esc, qs, plural, api, jsonOpts, dialog, toast, getFacets, options, go, remember, refresh, extBadge, favMark, ocrMark, kwChips, fmtDate, short } from '../core.js';
import { catChip } from '../categories.js';
import { bindListKeys, press } from '../listkeys.js';
import { pager, newsLink, newsBanner, bindNewsBanner } from '../components.js';

const ADV = ['title', 'author', 'keywords', 'description', 'content', 'nature'];
const ADV_ALL = [...ADV, 'natureIs', 'authorIs', 'keywordIs', 'tagIs', 'category', 'from', 'to'];

export default async function searchView({ params, live }) {
  const [f, hist, saved, sem] = await Promise.all([getFacets(), api('/history'), api('/saved-searches'), api('/semantic/status').catch(() => ({ enabled: false }))]);
  const bySense = params.modo === 'sentido' && sem.enabled;
  const cols = sem.enabled ? await api('/collections').catch(() => []) : [];
  const chosen = String(params.colecao || '').split(',').filter(Boolean);
  const hasQuery = ['q', ...ADV_ALL].some((k) => params[k]);
  let r = null, semErr = '';
  if (bySense) {
    if (params.q) { try { r = await api('/semantic/search?' + qs({ q: params.q, scope: params.alvo, collection: params.colecao, collectionMode: params.colmodo })); } catch (e) { semErr = e.message; } }
  } else if (hasQuery) r = await api('/search?' + qs({ pageSize: 20, sort: 'relevance', ...params }));
  if (!live()) return;
  const advOpen = ADV_ALL.some((k) => params[k]);
  const inp = (k, label) => `<div class="field"><label for="a_${k}">${label}</label><input id="a_${k}" name="${k}" value="${esc(params[k] || '')}" autocomplete="off"></div>`;
  const selF = (k, label, list) => `<div class="field"><label for="a_${k}">${label}</label><select id="a_${k}" name="${k}">${options(list, params[k], 'Qualquer')}</select></div>`;
  const searchSaved = saved.filter((s) => s.route === '/search');
  view.innerHTML = `
    <div class="page-head"><div><h1>Pesquisa avançada</h1><p>A pesquisa ignora maiúsculas e acentos e aceita singular e plural. Para uma expressão exata, escreva-a entre aspas, por exemplo “cláusula penal”.</p></div></div>
    <form id="sf">
      <div class="bigsearch"><label class="sr" for="bigq">Termos de pesquisa</label><input name="q" id="bigq" value="${esc(params.q || '')}" placeholder="Pesquisar em todos os campos, notas e no texto dos ficheiros" autofocus autocomplete="off"><button class="btn primary">Pesquisar</button></div>
      ${sem.enabled ? `<fieldset class="opts" style="margin:8px 0"><legend>Como pesquisar</legend>
        <label class="check"><input type="radio" name="modo" value="" ${bySense ? '' : 'checked'}> Por palavras (exata, com filtros)</label>
        <label class="check"><input type="radio" name="modo" value="sentido" ${bySense ? 'checked' : ''}> Por significado (frases e ideias, sem filtros)</label>
        <div class="field" style="max-width:20rem"><label for="alvo">Procurar por significado em</label><select id="alvo" name="alvo"><option value="">Documentos</option><option value="excerpts" ${params.alvo === 'excerpts' ? 'selected' : ''}>Excertos guardados</option><option value="clauses" ${params.alvo === 'clauses' ? 'selected' : ''}>Cláusulas e modelos</option></select></div>
        ${cols.length ? `<fieldset class="opts" id="colecoes"><legend>Limitar a coleções (não se aplica às cláusulas; sem nenhuma marcada, pesquisa em toda a biblioteca)</legend>
          ${cols.map((c) => `<label class="check"><input type="checkbox" name="col" value="${c.id}" ${chosen.includes(String(c.id)) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}
          <div class="field" style="max-width:20rem"><label for="colmodo">As coleções marcadas</label><select id="colmodo" name="colmodo"><option value="">Pesquisar só nelas</option><option value="except" ${params.colmodo === 'except' ? 'selected' : ''}>Pesquisar em tudo menos nelas</option></select></div></fieldset>` : ''}
        ${sem.indexed < sem.eligible || sem.pendingItems ? `<span class="hint">O índice está incompleto (${sem.indexed} de ${sem.eligible} documentos${sem.pendingItems ? `, ${sem.pendingItems} excertos ou cláusulas por indexar` : ''}). Complete-o em Manutenção.</span>` : ''}</fieldset>` : ''}
      ${hist.length ? `<div class="history"><span class="muted">Pesquisas recentes:</span>${hist.map((h) => `<a class="chip" href="#/search?${qs({ q: h })}">${esc(h)}</a>`).join('')}<button type="button" class="btn link" id="clearHist">Limpar histórico</button></div>` : ''}
      ${searchSaved.length ? `<div class="history"><span class="muted">Pesquisas guardadas:</span>${searchSaved.map((s) => `<span class="chip savedchip"><a href="#/search?${esc(s.query)}">${esc(s.name)}</a>${/(^|&)modo=sentido(&|$)/.test(s.query) ? '<span class="muted" title="Pesquisa por significado"> · significado</span>' : ''}${newsLink(s)}<button type="button" class="chipx" data-del="${s.id}" aria-label="Apagar a pesquisa guardada ${esc(s.name)}">Apagar</button></span>`).join('')}</div>` : ''}
      <details class="adv" ${advOpen ? 'open' : ''}><summary>Pesquisar por critérios e filtros</summary><div class="advbody">
        ${inp('title', 'Título')}${inp('author', 'Autor')}${inp('keywords', 'Palavras-chave ou etiquetas')}
        ${inp('description', 'Descrição')}${inp('content', 'Texto dentro dos ficheiros')}${inp('nature', 'Natureza (contém)')}
        ${selF('natureIs', 'Natureza do documento', f.natures)}${selF('category', 'Categoria', f.categories)}${selF('authorIs', 'Autor (da lista)', f.authors)}
        ${selF('keywordIs', 'Palavra-chave (da lista)', f.keywords)}${selF('tagIs', 'Etiqueta', f.tags)}
        <div class="field"><label for="a_from">Período (ano ou data, ex.: 2019 ou 2019-05-30)</label><div class="grid2"><input id="a_from" name="from" aria-label="De" value="${esc(params.from || '')}" placeholder="De" pattern="\\d{4}(-\\d{2}(-\\d{2})?)?" title="AAAA, AAAA-MM ou AAAA-MM-DD"><input name="to" aria-label="Até" value="${esc(params.to || '')}" placeholder="Até" pattern="\\d{4}(-\\d{2}(-\\d{2})?)?" title="AAAA, AAAA-MM ou AAAA-MM-DD"></div></div>
      </div><div class="actions" style="padding:0 18px 18px"><button class="btn primary">Pesquisar</button><a class="btn" href="#/search">Limpar critérios</a></div></details>
    </form>
    <div id="results">${bySense ? (r?.results?.length ? '<div class="toolbar"><span class="sp"></span><button type="button" class="btn sm" id="saveSearchBtn">Guardar esta pesquisa</button></div>' : '') + renderSense(r, semErr, params, sem.weak) : newsBanner(params, '/search') + (r ? renderResults(r, params) : '<div class="card empty"><h2>Pesquise na sua biblioteca</h2><p>Pode combinar vários critérios e filtros. Os resultados surgem ordenados por relevância e indicam a página onde o texto aparece.</p></div>')}</div>`;
  bindNewsBanner(params, '/search');
  bindListKeys({ hash: '#/search', rows: () => $$('#results article.result'), actions: { o: (r) => press(r, 'a.r-title, .r-meta a') } });
  $('#sf').onsubmit = (e) => {
    e.preventDefault();
    const o = {}, cs = [];
    for (const [k, v] of new FormData(e.target)) {
      if (k === 'col') cs.push(v);
      else if (String(v).trim()) o[k] = String(v).trim();
    }
    // as coleções marcadas viajam juntas, separadas por vírgulas; sem nenhuma, o modo «menos» não faz sentido
    if (cs.length) o.colecao = cs.join(','); else delete o.colmodo;
    if (o.modo !== 'sentido') { delete o.colecao; delete o.colmodo; }
    remember(o.q);
    go('/search', o);
  };
  const ch = $('#clearHist');
  if (ch) ch.onclick = async () => { await api('/history', { method: 'DELETE' }); toast('Histórico de pesquisas limpo.'); refresh(); };
  view.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { await api('/saved-searches/' + b.dataset.del, { method: 'DELETE' }); toast('Pesquisa guardada apagada.'); refresh(); }));
  const sb = $('#saveSearchBtn');
  if (sb) sb.onclick = async () => {
    const v = await dialog({ title: 'Guardar esta pesquisa', text: 'Fica disponível nesta página e no painel.', ok: 'Guardar',
      fields: `<div class="field"><label for="ss_name">Nome</label><input id="ss_name" name="name" required maxlength="120" value="${esc(params.q || '')}"></div>` });
    if (!v?.name.trim()) return;
    const q = { ...params }; delete q.page;
    try { await api('/saved-searches', jsonOpts('POST', { name: v.name, route: '/search', query: qs(q) })); toast('Pesquisa guardada.'); refresh(); } catch (e) { toast(e.message, true); }
  };
}

/** Resultados da pesquisa por significado: o documento e a passagem que mais se aproxima da pergunta.
 *  `weakScore`: abaixo desta proximidade nenhum resultado parece relevante; é medido em Manutenção com o modelo de cada utilizador
 *  (com o bge-m3: texto do tema 0,59 a 0,72; assunto sem relação cerca de 0,39). */
function renderSense(r, err, params, weakScore = 0.45) {
  if (err) return `<div class="notice err">${esc(err)}</div>`;
  if (!r) return '<div class="card empty"><h2>Descreva o que procura</h2><p>Escreva uma frase ou uma ideia, por exemplo «cessação do contrato sem motivo válido». A aplicação procura as passagens com sentido parecido, mesmo que usem outras palavras.</p></div>';
  if (!r.results.length) return `<div class="card empty"><h2>Nada com sentido parecido</h2><p>${r.collections?.length ? 'As coleções escolhidas podem estar vazias ou ainda sem índice. Experimente «Toda a biblioteca» ou complete o índice em Manutenção.' : 'O índice pode estar vazio. Crie-o em Manutenção, no assistente.'}</p></div>`;
  const weak = Math.max(...r.results.map((x) => x.score)) < weakScore
    ? `<div class="notice warn">Nenhum resultado parece muito próximo do que escreveu (a melhor proximidade é ${Math.round(Math.max(...r.results.map((x) => x.score)) * 100)}%). Os que se seguem são os menos distantes, não necessariamente relevantes. Experimente descrever a ideia de outra forma.</div>` : '';
  if (r.scope === 'excerpts') {
    return weak + `<div class="toolbar"><span>${plural(r.results.length, 'excerto', 'excertos')} de sentido parecido. É uma aproximação: confirme sempre no texto.</span></div>` +
      r.results.map((x) => `<article class="result excerpt">${catChip(x.color)}<blockquote>“${esc(short(x.quote, 400))}”</blockquote>
        <div class="r-meta"><a href="#/doc/${x.docId}${x.page ? '?' + qs({ page: x.page }) : ''}">${esc(x.title)}</a>${x.page ? `<span>· p. ${x.page}</span>` : ''}<span class="muted"> · proximidade ${Math.round(x.score * 100)}%</span></div></article>`).join('');
  }
  if (r.scope === 'clauses') {
    return weak + `<div class="toolbar"><span>${plural(r.results.length, 'cláusula', 'cláusulas')} de sentido parecido.</span></div>` +
      r.results.map((c) => `<article class="result"><a class="r-title" href="#/clausulas?${qs({ q: c.title })}">${esc(c.title)}</a>
        <div class="r-meta">${c.category ? esc(c.category) + ' · ' : ''}<span class="muted">proximidade ${Math.round(c.score * 100)}%</span></div><p class="snip">${esc(short(c.body, 300))}</p></article>`).join('');
  }
  return weak + `<div class="toolbar"><span>${plural(r.results.length, 'documento', 'documentos')} com passagens de sentido parecido. É uma aproximação: confirme sempre no texto.</span></div>` +
    r.results.map((d) => `<article class="result">
      <a class="r-title" href="#/doc/${d.id}${d.page ? '?' + qs({ page: d.page }) : ''}">${esc(d.title)}</a>
      <div class="r-meta">${extBadge(d.ext)}${d.nature ? `<span class="chip nature">${esc(d.nature)}</span>` : ''}${[d.author, fmtDate(d.date)].filter(Boolean).map(esc).join(' · ')}<span class="muted"> · proximidade ${Math.round(d.score * 100)}%</span></div>
      <p class="snip">${d.page ? `<a class="pagelink" href="#/doc/${d.id}?${qs({ page: d.page })}">Página ${d.page}</a> ` : ''}${esc(short(d.snippet, 300))}</p></article>`).join('');
}

function renderResults(r, params) {
  if (!r.results.length) {
    const dym = r.didYouMean;
    return `<div class="card empty"><h2>Nenhum documento encontrado</h2>${dym ? `<p class="dym">Quis dizer <a href="#/search?${qs({ ...params, q: dym.query })}"><b>${esc(dym.query)}</b></a>?</p>` : ''}<p>Experimente usar menos critérios ou termos mais curtos. A pesquisa já aceita o início das palavras.</p></div>`;
  }
  const text = params.q || params.content || '';
  return `<div class="toolbar"><span>${plural(r.total, 'resultado', 'resultados')}, ordenados por relevância.</span><span class="sp"></span><button class="btn sm" id="saveSearchBtn">Guardar esta pesquisa</button></div>` +
    r.results.map((d) => `
    <article class="result">
      <a class="r-title" href="#/doc/${d.id}${text ? '?' + qs({ q: text, page: d.snippetPage }) : ''}">${esc(d.title)}</a>${favMark(d)}${ocrMark(d)}
      <div class="r-meta">${extBadge(d.ext)}${d.nature ? `<span class="chip nature">${esc(d.nature)}</span>` : ''}
        ${[d.author, fmtDate(d.date), d.source].filter(Boolean).map(esc).join(' · ')}</div>
      ${d.snippet ? `<p class="snip">${d.snippetPage ? `<a class="pagelink" href="#/doc/${d.id}?${qs({ q: text, page: d.snippetPage })}">Página ${d.snippetPage}</a> ` : ''}${d.snippet}</p>` : d.description ? `<p class="snip desc">${esc(short(d.description, 260))}</p>` : ''}
      <div class="chips">${kwChips(d.keywords.slice(0, 8))}${d.tags.map((t) => tagChip(t)).join('')}</div>
    </article>`).join('') + pager(r, { path: '/search', params });
}
