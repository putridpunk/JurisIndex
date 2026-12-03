import { view, $, esc, api, qs, plural, fmtDate, toast, jsonOpts, go, invalidate } from '../core.js';

/** Todas as peças de um processo, por ordem de data, com o tipo de cada uma. */
export default async function processo({ params, live }) {
  const n = String(params.n || '').trim().toUpperCase();
  if (!n) { view.innerHTML = '<div class="card empty"><h2>Indique um processo</h2><p><a href="#/library">Voltar à biblioteca</a></p></div>'; return; }
  const r = await api('/search?' + qs({ processo: n, sort: 'date', order: 'asc', pageSize: 100 }));
  if (!live()) return;
  const docs = r.results;
  const dated = docs.filter((d) => d.date), undated = docs.filter((d) => !d.date);
  const byType = new Map();
  for (const d of docs) byType.set(d.piece || d.nature || 'Sem classificação', (byType.get(d.piece || d.nature || 'Sem classificação') || 0) + 1);
  const row = (d) => `<tr><td style="white-space:nowrap">${d.date ? esc(fmtDate(d.date)) : '<span class="muted">sem data</span>'}</td>
    <td>${d.piece ? `<span class="chip nature">${esc(d.piece)}</span>` : d.nature ? `<span class="muted">${esc(d.nature)}</span>` : ''}</td>
    <td><a class="doc-title" href="#/doc/${d.id}">${esc(d.title)}</a></td></tr>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Processo ${esc(n)}</h1><p>${plural(r.total, 'documento', 'documentos')} desta biblioteca${byType.size ? ': ' + [...byType].map(([k, c]) => `${c} ${esc(k.toLowerCase())}`).join(', ') : ''}.</p></div>
      <div class="actions"><button class="btn primary" id="mkCol" ${docs.length ? '' : 'disabled'}>Criar coleção com este processo</button><a class="btn" href="#/library?${qs({ processo: n })}">Ver na biblioteca</a></div></div>
    ${docs.length ? `<div class="tablewrap"><table class="docs"><caption class="sr">Documentos do processo ${esc(n)} por ordem de data</caption><thead><tr><th>Data</th><th>Tipo de peça</th><th>Título</th></tr></thead>
      <tbody>${[...dated, ...undated].map(row).join('')}</tbody></table></div>
      ${r.total > docs.length ? `<p class="muted">Mostram-se os primeiros ${docs.length}. <a href="#/library?${qs({ processo: n })}">Ver todos na biblioteca</a>.</p>` : ''}`
    : '<div class="card empty"><h2>Nenhum documento deste processo</h2><p>O número aparece na ficha de cada documento que o refere no início do texto.</p><a class="btn" href="#/library">Voltar à biblioteca</a></div>'}`;
  const b = $('#mkCol');
  if (b) b.onclick = async () => {
    try {
      const name = 'Processo ' + n;
      const have = (await api('/collections')).find((c) => c.name === name);
      const id = have ? have.id : (await api('/collections', jsonOpts('POST', { name, description: 'Peças do processo ' + n }))).id;
      const ids = (await api('/search?' + qs({ processo: n, idsOnly: '1' }))).ids || docs.map((d) => d.id);
      await api(`/collections/${id}/docs`, jsonOpts('POST', { ids }));
      invalidate();
      toast(have ? 'Coleção atualizada com as peças deste processo.' : 'Coleção criada com as peças deste processo.');
      go('/library', { collection: String(id) });
    } catch (e) { toast(e.message, true); }
  };
}
