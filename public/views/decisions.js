import { view, $, esc, api, qs, go, plural, fmtDate, getFacets, download } from '../core.js';

const OUTCOMES = ['Procedente', 'Parcialmente procedente', 'Improcedente', 'Provido', 'Parcialmente provido', 'Não provido', 'Confirmada', 'Revogada', 'Anulada', 'Outra'];

/** Tabela para comparar decisões: a questão, o sentido da decisão e o fundamento de cada acórdão. */
export default async function decisions({ params, live }) {
  const query = { q: params.q || '', outcome: params.outcome || '', tribunal: params.tribunal || '', collection: params.collection || '' };
  const [rows, f, cols] = await Promise.all([api('/decisions?' + qs(query)), getFacets(), api('/collections')]);
  if (!live()) return;
  const counts = {};
  for (const r of rows) counts[r.outcome || 'Sem decisão indicada'] = (counts[r.outcome || 'Sem decisão indicada'] || 0) + 1;
  const sel = (id, label, name, opts) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-k="${name}"><option value="">Todos</option>${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === query[name] ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Comparar decisões</h1><p>As fichas de decisão que preencheu (questão, decisão e fundamento), lado a lado. Preencha-as na ficha de cada documento, na secção «Ficha de decisão».</p></div>
      <div class="actions"><button class="btn" id="decCsv" ${rows.length ? '' : 'disabled'}>Exportar (.csv)</button></div></div>
    <form class="card" id="decFilters" role="search"><div class="grid4">
      <div class="field"><label for="dq">Procurar</label><input id="dq" type="search" value="${esc(query.q)}" placeholder="Palavra na questão, no fundamento…"></div>
      ${sel('do', 'Decisão', 'outcome', OUTCOMES.map((o) => [o, o]))}
      ${sel('dt', 'Tribunal', 'tribunal', (f.tribunals || []).map((t) => [t.value, `${t.value} (${t.n})`]))}
      ${sel('dc', 'Coleção', 'collection', cols.map((c) => [String(c.id), c.name]))}
      <div class="actions"><button class="btn primary">Filtrar</button></div></div></form>
    ${rows.length ? `<div class="stats-row" role="status"><span class="chip">${plural(rows.length, 'ficha', 'fichas')}</span>${Object.entries(counts).map(([k, n]) => `<span class="chip">${esc(k)}: ${n}</span>`).join('')}</div>
      <div class="tablewrap"><table class="docs dectable"><caption class="sr">Decisões comparadas</caption><thead><tr><th scope="col">Documento</th><th scope="col">Questão</th><th scope="col">Decisão</th><th scope="col">Fundamento</th><th scope="col">Normas</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><th scope="row"><a href="#/doc/${r.id}">${esc(r.title)}</a><div class="muted">${[r.tribunal, fmtDate(r.date), r.relator && 'relator(a) ' + r.relator].filter(Boolean).map(esc).join(' · ')}</div></th>
        <td>${esc(r.question)}</td><td>${r.outcome ? `<span class="chip nature">${esc(r.outcome)}</span>` : ''}</td><td class="grounds">${esc(r.grounds)}</td><td>${esc(r.norms)}</td></tr>`).join('')}</tbody></table></div>`
    : `<div class="card empty"><h2>${query.q || query.outcome || query.tribunal || query.collection ? 'Nenhuma ficha corresponde aos filtros' : 'Ainda não há fichas de decisão'}</h2><p>Abra um acórdão e preencha a «Ficha de decisão»: a questão decidida, o sentido da decisão e o fundamento. Depois pode compará-las aqui.</p></div>`}`;
  $('#decFilters').onsubmit = (e) => {
    e.preventDefault();
    go('/decisoes', { q: $('#dq').value.trim(), outcome: $('#do').value, tribunal: $('#dt').value, collection: $('#dc').value });
  };
  $('#decCsv').onclick = () => download('/api/decisions.csv?' + qs(query));
}
