import { view, $, $$, esc, api, jsonOpts, dialog, confirmDlg, toast, refresh, plural, qs } from '../core.js';

export default async function clauses({ params, live }) {
  const q = params.q || '';
  const list = await api('/clauses?' + qs({ q }));
  if (!live()) return;
  const form = (c = {}) => `<div class="field"><label for="cl_t">Nome</label><input id="cl_t" name="title" required maxlength="200" value="${esc(c.title || '')}"></div>
    <div class="field"><label for="cl_c">Categoria (opcional)</label><input id="cl_c" name="category" maxlength="100" value="${esc(c.category || '')}"></div>
    <div class="field"><label for="cl_b">Texto</label><textarea id="cl_b" name="body" rows="8" required>${esc(c.body || '')}</textarea></div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Banco de cláusulas</h1><p>Guarde cláusulas e modelos para os reutilizar. Pode também guardar um excerto de um documento como cláusula.</p></div>
      <div class="actions"><button class="btn accent" id="newCl">Nova cláusula</button></div></div>
    <form class="card" id="clSearch" role="search"><div class="field"><label for="clq">Procurar nas cláusulas</label><input id="clq" type="search" value="${esc(q)}" placeholder="Nome, categoria ou texto"></div></form>
    ${list.length ? `<div class="list">${list.map((c) => `<article class="item clause"><div class="grow"><div class="t">${esc(c.title)}</div>
      <div class="m">${c.category ? esc(c.category) + ' · ' : ''}${c.sourceDocId ? `<a href="#/doc/${c.sourceDocId}">${esc(c.sourceTitle)}</a>` : 'Escrita por si'}</div>
      <p class="clause-body">${esc(c.body.length > 400 ? c.body.slice(0, 400) + '…' : c.body)}</p></div>
      <div class="actions"><button class="btn sm" data-copy="${c.id}">Copiar texto</button><button class="btn sm" data-edit="${c.id}" aria-label="Editar ${esc(c.title)}">Editar</button><button class="btn sm danger" data-del="${c.id}" aria-label="Apagar ${esc(c.title)}">Apagar</button></div></article>`).join('')}</div>
      <p class="hint">${plural(list.length, 'cláusula', 'cláusulas')}.</p>`
    : `<div class="card empty"><h2>${q ? 'Nenhuma cláusula encontrada' : 'Ainda não tem cláusulas'}</h2><p>${q ? 'Experimente outras palavras.' : 'Crie uma cláusula, ou realce um excerto num documento e escolha “Guardar como cláusula”.'}</p></div>`}`;
  const act = async (fn, msg) => { try { await fn(); toast(msg); refresh(); } catch (e) { toast(e.message, true); } };
  $('#clSearch').onsubmit = (e) => { e.preventDefault(); location.hash = '#/clausulas' + ($('#clq').value.trim() ? '?' + qs({ q: $('#clq').value.trim() }) : ''); };
  $('#newCl').onclick = async () => { const v = await dialog({ title: 'Nova cláusula', fields: form(), ok: 'Guardar cláusula' }); if (v) act(() => api('/clauses', jsonOpts('POST', v)), 'Cláusula guardada.'); };
  $$('[data-copy]').forEach((b) => (b.onclick = async () => {
    const c = list.find((x) => String(x.id) === b.dataset.copy);
    try { await navigator.clipboard.writeText(c.body); toast('Texto copiado.'); } catch { toast('Não foi possível copiar automaticamente.', true); }
  }));
  $$('[data-edit]').forEach((b) => (b.onclick = async () => {
    const c = list.find((x) => String(x.id) === b.dataset.edit);
    const v = await dialog({ title: 'Editar cláusula', fields: form(c), ok: 'Guardar' });
    if (v) act(() => api('/clauses/' + c.id, jsonOpts('PUT', { ...v, sourceDocId: c.sourceDocId })), 'Cláusula atualizada.');
  }));
  $$('[data-del]').forEach((b) => (b.onclick = async () => {
    const c = list.find((x) => String(x.id) === b.dataset.del);
    if (await confirmDlg(`Apagar a cláusula “${c.title}”?`, 'Esta ação não pode ser desfeita.', 'Apagar cláusula')) act(() => api('/clauses/' + c.id, { method: 'DELETE' }), 'Cláusula apagada.');
  }));
}
