import { view, $, $$, esc, plural, api, jsonOpts, confirmDlg, toast, refresh, invalidate, extBadge, fmtTs, fmtSize, fmtDate, sleep } from '../core.js';

export default async function duplicates({ live }) {
  const [groups, near] = await Promise.all([api('/duplicates'), api('/duplicates/near')]);
  if (!live()) return;
  view.innerHTML = `
    <div class="page-head"><div><h1>Documentos duplicados</h1><p>Procura ficheiros idênticos, o mesmo texto em formatos diferentes (por exemplo PDF e Word) e documentos com o mesmo título. Nada é apagado sem confirmar, e o que eliminar vai para a lixeira.</p></div></div>
    ${groups.length ? groups.map((g, gi) => `<section class="card" style="margin-bottom:16px"><div class="section-title"><h2>${esc(g.reason)}</h2><span class="muted">${plural(g.docs.length, 'documento', 'documentos')}</span></div>
      <div class="list">${g.docs.map((d) => `<div class="item rowitem"><a class="grow" href="#/doc/${d.id}"><div class="t">${extBadge(d.ext)}${esc(d.title)}</div><div class="m">${esc(d.fileName)} · ${fmtSize(d.size)} · adicionado a ${esc(fmtTs(d.createdAt))}${d.author ? ' · ' + esc(d.author) : ''}</div></a>
        <button class="btn sm" data-keep="${gi}:${d.id}">Manter só este</button></div>`).join('')}</div></section>`).join('')
    : '<div class="card empty"><h2>Não foram encontrados duplicados</h2><p>A biblioteca não tem ficheiros repetidos nem documentos com o mesmo título.</p></div>'}
    <section class="related"><div class="section-title"><h2>Muito parecidos</h2><button class="btn" id="nearScan" ${near.scan.running ? 'disabled' : ''}>${near.scan.running ? `A analisar… ${near.scan.done} de ${near.scan.total}` : 'Procurar documentos muito parecidos'}</button></div>
      <p class="hint">Versões de um mesmo texto, com pequenas diferenças (por exemplo, duas versões de um contrato). A análise lê o texto de todos os documentos, por isso pode demorar; as seguintes são mais rápidas.</p>
      ${near.pairs.length ? `<div class="list">${near.pairs.map((p, i) => `<div class="item"><div class="t">${p.similarity} % parecidos</div>
        ${[p.a, p.b].map((d) => `<div class="rowitem"><a class="grow" href="#/doc/${d.id}">${extBadge(d.ext)}${esc(d.title)} <span class="muted">${[d.date && fmtDate(d.date), fmtSize(d.size)].filter(Boolean).map(esc).join(' · ')}</span></a><button class="btn sm" data-keepnear="${i}:${d.id}">Manter só este</button></div>`).join('')}
        <div class="actions"><a class="btn sm" href="#/comparar?a=${p.a.id}&b=${p.b.id}">Ver as diferenças</a></div></div>`).join('')}</div>`
      : `<div class="card empty"><p>${near.scan.running ? 'A análise está a decorrer…' : 'Ainda não há pares muito parecidos. Carregue em «Procurar» para analisar a biblioteca.'}</p></div>`}</section>`;
  $('#nearScan').onclick = async () => { try { await api('/duplicates/near/scan', jsonOpts('POST', {})); toast('Análise iniciada.'); refresh(); } catch (e) { toast(e.message, true); } };
  $$('[data-keepnear]').forEach((b) => (b.onclick = async () => {
    const [i, id] = b.dataset.keepnear.split(':').map(Number);
    const other = [near.pairs[i].a, near.pairs[i].b].find((d) => d.id !== id);
    if (!(await confirmDlg('Manter só este documento?', `«${other.title}» será enviado para a lixeira (pode restaurá-lo durante 30 dias).`, 'Enviar o outro para a lixeira'))) return;
    await api('/bulk', jsonOpts('POST', { ids: [other.id], action: 'delete' }));
    invalidate(); toast('Documento enviado para a lixeira.'); refresh();
  }));
  if (near.scan.running) { await sleep(2000); if (live()) refresh(); }
  $$('[data-keep]').forEach((b) => (b.onclick = async () => {
    const [gi, id] = b.dataset.keep.split(':').map(Number);
    const others = groups[gi].docs.filter((d) => d.id !== id);
    if (!(await confirmDlg('Manter só este documento?', `${plural(others.length, 'outro documento será enviado', 'outros documentos serão enviados')} para a lixeira (pode restaurá-los durante 30 dias).`, 'Enviar os outros para a lixeira'))) return;
    await api('/bulk', jsonOpts('POST', { ids: others.map((d) => d.id), action: 'delete' }));
    invalidate(); toast('Duplicados enviados para a lixeira.'); refresh();
  }));
}
