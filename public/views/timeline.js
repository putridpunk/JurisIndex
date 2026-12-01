import { view, esc, api, qs, plural, fmtDate, extBadge } from '../core.js';

/** Cronologia de uma coleção (processo): documentos e prazos ordenados no tempo. */
export default async function timeline({ params, live }) {
  const id = params.collection;
  const [cols, docs, dls] = await Promise.all([api('/collections'), api('/search?' + qs({ collection: id, sort: 'date', order: 'asc', pageSize: 200 })), api('/deadlines?' + qs({ collectionId: id }))]);
  if (!live()) return;
  const col = cols.find((c) => String(c.id) === String(id));
  if (!col) { view.innerHTML = '<div class="card empty"><h2>Coleção não encontrada</h2><p><a href="#/colecoes">Voltar às coleções</a></p></div>'; return; }
  const items = [
    ...docs.results.map((d) => ({ date: d.date || '', kind: 'doc', d })),
    ...dls.map((x) => ({ date: x.date, kind: 'dl', x })),
  ];
  const dated = items.filter((i) => i.date).sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'doc' ? -1 : 1));
  const undated = items.filter((i) => !i.date);
  const card = (i) => i.kind === 'doc'
    ? `<a class="tl-card" href="#/doc/${i.d.id}"><span class="tl-k">Documento</span><b>${esc(i.d.title)}</b><span class="m">${extBadge ? '' : ''}${[i.d.nature, i.d.author, i.d.tribunal].filter(Boolean).map(esc).join(' · ')}</span></a>`
    : `<a class="tl-card tl-dl ${i.x.done ? 'is-done' : ''}" href="#/prazos"><span class="tl-k">${esc(i.x.kind)}${i.x.done ? ' (cumprido)' : ''}</span><b>${esc(i.x.title)}</b>${i.x.note ? `<span class="m">${esc(i.x.note)}</span>` : ''}</a>`;
  let lastYear = '';
  const rows = dated.map((i) => {
    const y = i.date.slice(0, 4);
    const head = y !== lastYear ? `<li class="tl-year" aria-hidden="true">${y}</li>` : '';
    lastYear = y;
    return `${head}<li class="tl-item"><time datetime="${i.date}">${esc(fmtDate(i.date))}</time>${card(i)}</li>`;
  }).join('');
  view.innerHTML = `
    <div class="page-head"><div><h1>Cronologia: ${esc(col.name)}</h1><p>${plural(docs.results.length, 'documento', 'documentos')} e ${plural(dls.length, 'prazo', 'prazos')}, por ordem de data.</p></div>
      <div class="actions"><a class="btn" href="#/library?collection=${id}">Ver na biblioteca</a><a class="btn" href="#/colecoes">Coleções</a></div></div>
    ${dated.length ? `<ol class="tl">${rows}</ol>` : '<div class="card empty"><p>Nenhum documento desta coleção tem data. Preencha a data na ficha de cada documento.</p></div>'}
    ${undated.length ? `<section class="related"><div class="section-title"><h2>Sem data</h2></div><div class="list">${undated.map((i) => `<div class="item">${card(i)}</div>`).join('')}</div></section>` : ''}`;
}
