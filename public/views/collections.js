import { view, $, $$, esc, plural, api, jsonOpts, dialog, confirmDlg, toast, refresh, invalidate, download } from '../core.js';

import { askCollection } from '../ask.js';

export default async function collections({ params, live }) {
  const list = await api('/collections');
  if (!live()) return;
  view.innerHTML = `
    <div class="page-head"><div><h1>Coleções</h1><p>Agrupe documentos por processo, cliente ou tema. Um documento pode estar em várias coleções e continuar na sua categoria.</p></div>
      <div class="actions"><button class="btn accent" id="newCol">Nova coleção</button></div></div>
    ${list.length ? `<div class="list">${list.map((c) => `<div class="item rowitem" data-vt="co${c.id}">
        <a class="grow" href="#/library?collection=${c.id}"><div class="t">${esc(c.name)}</div><div class="m">${plural(c.n, 'documento', 'documentos')}${c.description ? ' · ' + esc(c.description) : ''}</div></a>
        <a class="btn sm" href="#/library?collection=${c.id}">Abrir</a>
        <a class="btn sm" href="#/cronologia?collection=${c.id}">Cronologia</a>
        <a class="btn sm" href="#/mapa?collection=${c.id}">Mapa</a>
        <a class="btn sm" href="#/audiencia?collection=${c.id}" aria-label="Preparar audiência de ${esc(c.name)}">Preparar audiência</a>
        <a class="btn sm" href="#/bibliografia?collection=${c.id}&heading=${encodeURIComponent('Bibliografia: ' + c.name)}" aria-label="Bibliografia de ${esc(c.name)}">Bibliografia</a>
        <button class="btn sm" data-ask="${c.id}" aria-label="Perguntar a ${esc(c.name)}">Perguntar</button>
        <button class="btn sm" data-sum="${c.id}" aria-label="Resumo de ${esc(c.name)}">Resumo (PDF ou Word)</button>
        <button class="btn sm" data-edit="${c.id}" aria-label="Editar ${esc(c.name)}">Editar</button>
        <button class="btn sm danger" data-del="${c.id}" aria-label="Apagar ${esc(c.name)}">Apagar</button></div>`).join('')}</div>`
    : '<div class="card empty"><h2>Ainda não tem coleções</h2><p>Crie uma coleção e, na biblioteca, selecione documentos e use “Adicionar a coleção”.</p></div>'}`;
  const form = (c = {}) => `<div class="field"><label for="co_name">Nome</label><input id="co_name" name="name" required maxlength="120" value="${esc(c.name || '')}"></div>
    <div class="field"><label for="co_desc">Descrição (opcional)</label><input id="co_desc" name="description" maxlength="1000" value="${esc(c.description || '')}"></div>`;
  const save = async (fn) => { try { await fn(); invalidate(); refresh(); } catch (e) { toast(e.message, true); } };
  $('#newCol').onclick = async () => {
    const v = await dialog({ title: 'Nova coleção', fields: form(), ok: 'Criar coleção' });
    if (v?.name.trim()) save(async () => { await api('/collections', jsonOpts('POST', v)); toast('Coleção criada.'); });
  };
  $$('[data-ask]').forEach((b) => (b.onclick = () => askCollection(b.dataset.ask, list.find((x) => String(x.id) === b.dataset.ask).name)));
  $$('[data-sum]').forEach((b) => (b.onclick = async () => {
    const c = list.find((x) => String(x.id) === b.dataset.sum);
    const v = await dialog({ title: 'Resumo de «' + c.name + '»', ok: 'Criar resumo',
      text: 'Junta num só ficheiro os documentos, a cronologia, os prazos, os excertos e os diplomas citados. Pode imprimi-lo ou enviá-lo.',
      fields: `<fieldset class="opts"><legend>Formato</legend><label class="check"><input type="radio" name="format" value="pdf" checked> PDF</label><label class="check"><input type="radio" name="format" value="docx"> Word (DOCX)</label></fieldset>
        <label class="check"><input type="checkbox" name="notes" value="1"> Incluir as minhas notas privadas</label>
        <p class="hint">As notas privadas ficam de fora, a menos que as inclua. Pense em quem vai receber o ficheiro.</p>` });
    if (v) download(`/api/collections/${c.id}/summary?format=${v.format === 'docx' ? 'docx' : 'pdf'}&notes=${v.notes ? 1 : 0}`);
  }));
  $$('[data-edit]').forEach((b) => (b.onclick = async () => {
    const c = list.find((x) => String(x.id) === b.dataset.edit);
    const v = await dialog({ title: 'Editar coleção', fields: form(c), ok: 'Guardar' });
    if (v?.name.trim()) save(async () => { await api('/collections/' + c.id, jsonOpts('PUT', v)); toast('Coleção atualizada.'); });
  }));
  $$('[data-del]').forEach((b) => (b.onclick = async () => {
    const c = list.find((x) => String(x.id) === b.dataset.del);
    if (await confirmDlg(`Apagar a coleção “${c.name}”?`, 'Só a coleção é apagada. Os documentos continuam na biblioteca.', 'Apagar coleção')) save(async () => { await api('/collections/' + c.id, { method: 'DELETE' }); toast('Coleção apagada.'); });
  }));
  if (params.novo) { history.replaceState(null, '', '#/colecoes'); $('#newCol').click(); } // vindo de «Ir para…»
}
