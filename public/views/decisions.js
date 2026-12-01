import { view, $, $$, esc, api, qs, go, plural, fmtDate, getFacets, download, jsonOpts, toast, invalidate, refresh } from '../core.js';

const OUTCOMES = ['Procedente', 'Parcialmente procedente', 'Improcedente', 'Provido', 'Parcialmente provido', 'Não provido', 'Confirmada', 'Revogada', 'Anulada', 'Outra'];

/** Tabela para comparar decisões: a questão, o sentido da decisão e o fundamento de cada acórdão. */
export default async function decisions({ params, live }) {
  const limit = Math.max(100, +params.limit || 100); // 2000 linhas de uma vez pesariam: mostra-se por partes
  const query = { q: params.q || '', outcome: params.outcome || '', tribunal: params.tribunal || '', collection: params.collection || '' };
  const [rows, f, cols] = await Promise.all([api('/decisions?' + qs(query)), getFacets(), api('/collections')]);
  if (!live()) return;
  const counts = {};
  for (const r of rows) counts[r.outcome || 'Sem decisão indicada'] = (counts[r.outcome || 'Sem decisão indicada'] || 0) + 1;
  const sel = (id, label, name, opts) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-k="${name}"><option value="">Todos</option>${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === query[name] ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Comparar decisões</h1><p>As fichas de decisão que preencheu (questão, decisão e fundamento), lado a lado. Preencha-as na ficha de cada documento, na secção «Ficha de decisão».</p></div>
      <div class="actions"><button class="btn" id="decImport">Importar de um .csv</button><input type="file" id="decPick" class="sr" accept=".csv,.txt" aria-label="Ficheiro .csv com fichas de decisão"><button class="btn" id="decCsv" ${rows.length ? '' : 'disabled'}>Exportar (.csv)</button></div></div>
    <div id="decImpPanel" aria-live="polite"></div>
    <form class="card" id="decFilters" role="search"><div class="grid4">
      <div class="field"><label for="dq">Procurar</label><input id="dq" type="search" value="${esc(query.q)}" placeholder="Palavra na questão, no fundamento…"></div>
      ${sel('do', 'Decisão', 'outcome', OUTCOMES.map((o) => [o, o]))}
      ${sel('dt', 'Tribunal', 'tribunal', (f.tribunals || []).map((t) => [t.value, `${t.value} (${t.n})`]))}
      ${sel('dc', 'Coleção', 'collection', cols.map((c) => [String(c.id), c.name]))}
      <div class="actions"><button class="btn primary">Filtrar</button></div></div></form>
    ${rows.length ? `<div class="stats-row" role="status"><span class="chip">${plural(rows.length, 'ficha', 'fichas')}</span>${Object.entries(counts).map(([k, n]) => `<span class="chip">${esc(k)}: ${n}</span>`).join('')}</div>
      <div class="tablewrap"><table class="docs dectable"><caption class="sr">Decisões comparadas</caption><thead><tr><th scope="col">Documento</th><th scope="col">Questão</th><th scope="col">Decisão</th><th scope="col">Fundamento</th><th scope="col">Normas</th></tr></thead><tbody>
      ${rows.slice(0, limit).map((r) => `<tr data-vt="x${r.id}"><th scope="row"><a href="#/doc/${r.id}">${esc(r.title)}</a><div class="muted">${[r.tribunal, fmtDate(r.date), r.relator && 'relator(a) ' + r.relator].filter(Boolean).map(esc).join(' · ')}</div></th>
        <td>${esc(r.question)}</td><td>${r.outcome ? `<span class="chip nature">${esc(r.outcome)}</span>` : ''}</td><td class="grounds">${esc(r.grounds)}</td><td>${esc(r.norms)}</td></tr>`).join('')}</tbody></table></div>${rows.length > limit ? `<p class="hint">A mostrar as primeiras ${limit} de ${rows.length}. <a class="btn sm" href="#/decisoes?${qs({ ...query, limit: limit + 300 })}">Mostrar mais</a></p>` : ''}`
    : `<div class="card empty"><h2>${query.q || query.outcome || query.tribunal || query.collection ? 'Nenhuma ficha corresponde aos filtros' : 'Ainda não há fichas de decisão'}</h2><p>Abra um acórdão e preencha a «Ficha de decisão»: a questão decidida, o sentido da decisão e o fundamento. Depois pode compará-las aqui.</p></div>`}`;
  $('#decFilters').onsubmit = (e) => {
    e.preventDefault();
    go('/decisoes', { q: $('#dq').value.trim(), outcome: $('#do').value, tribunal: $('#dt').value, collection: $('#dc').value });
  };
  $('#decImport').onclick = () => $('#decPick').click();
  $('#decPick').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const panel = $('#decImpPanel');
    panel.innerHTML = '<div class="loading"><span class="spin"></span>A ler o ficheiro…</div>';
    let r;
    try { r = await api('/decisions/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: await file.text() }); } catch (e) { panel.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; return; }
    const ok = r.rows.filter((x) => x.docId && x.status === 'ok');
    panel.innerHTML = `<section class="card" style="margin-bottom:18px"><h2>Importar fichas de decisão</h2>
      <p class="hint">Cada linha é ligada ao documento pelo <b>título</b> (ou pela coluna «Id»). O ficheiro exportado por esta página tem o formato certo. ${plural(ok.length, 'linha pode ser importada', 'linhas podem ser importadas')} de ${r.rows.length}.</p>
      <div class="tablewrap" style="max-height:300px;overflow:auto"><table class="docs"><thead><tr><th class="cb"><label class="sr" for="impAll">Selecionar todas</label><input type="checkbox" id="impAll" checked></th><th>Linha</th><th>Documento</th><th>Decisão</th><th>Estado</th></tr></thead><tbody>
      ${r.rows.map((x, i) => `<tr><td class="cb"><label class="sr" for="imp${i}">Importar a linha ${x.line}</label><input type="checkbox" id="imp${i}" data-imp="${i}" ${x.docId && x.status === 'ok' ? 'checked' : 'disabled'}></td><td>${x.line}</td>
        <td>${esc(x.matched || x.title)}</td><td>${esc(x.outcome)}</td><td>${x.status === 'ok' ? (x.existing ? 'Já tem ficha' : 'Pronta') : esc(x.status)}${x.warning ? `<div class="muted">${esc(x.warning)}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <label class="check" style="margin-top:10px"><input type="checkbox" id="impOver"> Substituir as fichas que já existem (por omissão, ficam como estão)</label>
      <div class="actions" style="margin-top:10px"><button class="btn primary" id="impGo" ${ok.length ? '' : 'disabled'}>Importar as linhas escolhidas</button></div><div id="impOut"></div></section>`;
    $('#impAll').onchange = (ev) => $$('[data-imp]:not(:disabled)', panel).forEach((c) => (c.checked = ev.target.checked));
    $('#impGo').onclick = async () => {
      const chosen = $$('[data-imp]:checked', panel).map((c) => r.rows[+c.dataset.imp]);
      if (!chosen.length) return toast('Escolha pelo menos uma linha.', true);
      try {
        const out = await api('/decisions/import', jsonOpts('POST', { rows: chosen, overwrite: $('#impOver').checked }));
        invalidate();
        $('#impOut').innerHTML = `<div class="notice ok"><b>${plural(out.saved, 'ficha importada', 'fichas importadas')}</b>${out.skipped ? `, ${plural(out.skipped, 'já existia e ficou como estava', 'já existiam e ficaram como estavam')}` : ''}${out.errors ? `, ${plural(out.errors, 'com erro', 'com erros')}` : ''}. <a href="#/decisoes" id="impRefresh">Ver a tabela</a></div>`;
        $('#impRefresh').onclick = (ev) => { ev.preventDefault(); refresh(); };
      } catch (e) { $('#impOut').innerHTML = `<div class="notice err">${esc(e.message)}</div>`; }
    };
  };
  $('#decCsv').onclick = () => download('/api/decisions.csv?' + qs(query));
}
