import { view, $$, esc, plural, api, jsonOpts, confirmDlg, toast, refresh, invalidate, extBadge, fmtTs, fmtSize } from '../core.js';

export default async function duplicates({ live }) {
  const groups = await api('/duplicates');
  if (!live()) return;
  view.innerHTML = `
    <div class="page-head"><div><h1>Documentos duplicados</h1><p>Procura ficheiros idênticos, o mesmo texto em formatos diferentes (por exemplo PDF e Word) e documentos com o mesmo título. Nada é apagado sem confirmar, e o que eliminar vai para a lixeira.</p></div></div>
    ${groups.length ? groups.map((g, gi) => `<section class="card" style="margin-bottom:16px"><div class="section-title"><h2>${esc(g.reason)}</h2><span class="muted">${plural(g.docs.length, 'documento', 'documentos')}</span></div>
      <div class="list">${g.docs.map((d) => `<div class="item rowitem"><a class="grow" href="#/doc/${d.id}"><div class="t">${extBadge(d.ext)}${esc(d.title)}</div><div class="m">${esc(d.fileName)} · ${fmtSize(d.size)} · adicionado a ${esc(fmtTs(d.createdAt))}${d.author ? ' · ' + esc(d.author) : ''}</div></a>
        <button class="btn sm" data-keep="${gi}:${d.id}">Manter só este</button></div>`).join('')}</div></section>`).join('')
    : '<div class="card empty"><h2>Não foram encontrados duplicados</h2><p>A biblioteca não tem ficheiros repetidos nem documentos com o mesmo título.</p></div>'}`;
  $$('[data-keep]').forEach((b) => (b.onclick = async () => {
    const [gi, id] = b.dataset.keep.split(':').map(Number);
    const others = groups[gi].docs.filter((d) => d.id !== id);
    if (!(await confirmDlg('Manter só este documento?', `${plural(others.length, 'outro documento será enviado', 'outros documentos serão enviados')} para a lixeira (pode restaurá-los durante 30 dias).`, 'Enviar os outros para a lixeira'))) return;
    await api('/bulk', jsonOpts('POST', { ids: others.map((d) => d.id), action: 'delete' }));
    invalidate(); toast('Duplicados enviados para a lixeira.'); refresh();
  }));
}
