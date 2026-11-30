import { view, $, $$, esc, plural, api, jsonOpts, confirmDlg, toast, refresh, invalidate, extBadge, fmtDateTime, fmtSize } from '../core.js';

export default async function trash({ live }) {
  const { days, documents } = await api('/trash');
  if (!live()) return;
  const left = (d) => Math.max(0, Math.ceil((new Date(d.deletedAt).getTime() + days * 864e5 - Date.now()) / 864e5));
  view.innerHTML = `
    <div class="page-head"><div><h1>Lixeira</h1><p>Os documentos eliminados ficam aqui ${days} dias e podem ser restaurados. Depois disso são apagados definitivamente, com o respetivo ficheiro.</p></div>
      <div class="actions">${documents.length ? '<button class="btn" id="restoreAll">Restaurar tudo</button><button class="btn danger" id="emptyTrash">Esvaziar lixeira</button>' : ''}</div></div>
    ${documents.length ? `<div class="tablewrap"><table class="docs"><thead><tr><th>Título</th><th>Autor</th><th>Eliminado em</th><th>Será apagado em</th><th>Ações</th></tr></thead><tbody>
      ${documents.map((d) => `<tr><td><a class="doc-title" href="#/doc/${d.id}">${extBadge(d.ext)}${esc(d.title)}</a><div class="muted">${esc(d.fileName)} · ${fmtSize(d.size)}</div></td>
        <td>${esc(d.author)}</td><td>${esc(fmtDateTime(d.deletedAt))}</td><td>${plural(left(d), 'dia', 'dias')}</td>
        <td><div class="actions"><button class="btn sm" data-restore="${d.id}">Restaurar</button><button class="btn sm danger" data-purge="${d.id}">Eliminar de vez</button></div></td></tr>`).join('')}
    </tbody></table></div>` : '<div class="card empty"><h2>A lixeira está vazia</h2><p>Quando eliminar um documento, ele aparece aqui antes de ser apagado definitivamente.</p></div>'}`;
  const done = (msg) => { invalidate(); toast(msg); refresh(); };
  $$('[data-restore]').forEach((b) => (b.onclick = async () => { await api('/trash/restore', jsonOpts('POST', { ids: [+b.dataset.restore] })); done('Documento restaurado.'); }));
  $$('[data-purge]').forEach((b) => (b.onclick = async () => {
    if (await confirmDlg('Eliminar definitivamente?', 'O documento e o respetivo ficheiro serão apagados. Esta ação não pode ser anulada.', 'Eliminar definitivamente')) {
      await api('/trash/purge', jsonOpts('POST', { ids: [+b.dataset.purge] })); done('Documento eliminado definitivamente.');
    }
  }));
  const ra = $('#restoreAll');
  if (ra) ra.onclick = async () => { await api('/trash/restore', jsonOpts('POST', { ids: documents.map((d) => d.id) })); done(`${plural(documents.length, 'documento restaurado', 'documentos restaurados')}.`); };
  const et = $('#emptyTrash');
  if (et) et.onclick = async () => {
    if (await confirmDlg('Esvaziar a lixeira?', `${plural(documents.length, 'documento será apagado', 'documentos serão apagados')} definitivamente, com os respetivos ficheiros. Esta ação não pode ser anulada.`, 'Esvaziar lixeira')) {
      await api('/trash/purge', jsonOpts('POST', { all: true })); done('Lixeira esvaziada.');
    }
  };
}
