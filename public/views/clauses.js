import { view, $, $$, esc, api, jsonOpts, dialog, confirmDlg, toast, refresh, plural, qs } from '../core.js';
import { templateFields, fillTemplate } from '../template.js';
import { bindListKeys, press } from '../listkeys.js';

export default async function clauses({ params, live }) {
  const q = params.q || '';
  const limit = Math.max(100, +params.limit || 100); // listas enormes desenham-se por partes
  const list = await api('/clauses?' + qs({ q }));
  if (!live()) return;
  const form = (c = {}) => `<div class="field"><label for="cl_t">Nome</label><input id="cl_t" name="title" required maxlength="200" value="${esc(c.title || '')}"></div>
    <div class="field"><label for="cl_c">Categoria (opcional)</label><input id="cl_c" name="category" maxlength="100" value="${esc(c.category || '')}"></div>
    <div class="field"><label for="cl_b">Texto</label><textarea id="cl_b" name="body" rows="8" required aria-describedby="cl_h">${esc(c.body || '')}</textarea>
      <p class="hint" id="cl_h">Para fazer um <b>modelo</b>, escreva [[nome do campo]] onde falta preencher algo, por exemplo [[Nome do réu]]. Use [[data da citação|data]] para uma data, [[valor|numero]] para um número, [[factos|longo]] para um texto comprido e [[hoje]] para a data de hoje.</p></div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Banco de cláusulas</h1><p>Guarde cláusulas e modelos para os reutilizar. Pode também guardar um excerto de um documento como cláusula.</p></div>
      <div class="actions"><button class="btn accent" id="newCl">Nova cláusula</button></div></div>
    <form class="card" id="clSearch" role="search"><div class="field"><label for="clq">Procurar nas cláusulas</label><input id="clq" type="search" value="${esc(q)}" placeholder="Nome, categoria ou texto"></div></form>
    ${list.length ? `<div class="list">${list.slice(0, limit).map((c) => `<article class="item clause" data-vt="cl${c.id}"><div class="grow"><div class="t">${esc(c.title)}</div>
      <div class="m">${c.category ? esc(c.category) + ' · ' : ''}${c.sourceDocId ? `<a href="#/doc/${c.sourceDocId}">${esc(c.sourceTitle)}</a>` : 'Escrita por si'}</div>
      ${templateFields(c.body).length ? `<div class="m"><span class="chip">Modelo com ${plural(templateFields(c.body).length, 'campo', 'campos')}</span></div>` : ''}
      <p class="clause-body">${esc(c.body.length > 400 ? c.body.slice(0, 400) + '…' : c.body)}</p></div>
      <div class="actions">${templateFields(c.body).length ? `<button class="btn sm primary" data-use="${c.id}" aria-label="Usar ${esc(c.title)} como modelo">Usar como modelo</button>` : ''}<button class="btn sm" data-copy="${c.id}">Copiar texto</button><button class="btn sm" data-edit="${c.id}" aria-label="Editar ${esc(c.title)}">Editar</button><button class="btn sm danger" data-del="${c.id}" aria-label="Apagar ${esc(c.title)}">Apagar</button></div></article>`).join('')}</div>
      <p class="hint">${plural(list.length, 'cláusula', 'cláusulas')}.${list.length > limit ? ` A mostrar as primeiras ${limit}. <a class="btn sm" href="#/clausulas?${qs({ ...params, limit: limit + 200 })}">Mostrar mais</a>` : ''}</p>`
    : `<div class="card empty"><h2>${q ? 'Nenhuma cláusula encontrada' : 'Ainda não tem cláusulas'}</h2><p>${q ? 'Experimente outras palavras.' : 'Crie uma cláusula, ou realce um excerto num documento e escolha “Guardar como cláusula”.'}</p></div>`}`;
  bindListKeys({ hash: '#/clausulas', rows: () => $$('article.clause'), actions: { c: (r) => press(r, '[data-copy]'), e: (r) => press(r, '[data-edit]'), u: (r) => press(r, '[data-use]') } });
  const act = async (fn, msg) => { try { await fn(); toast(msg); refresh(); } catch (e) { toast(e.message, true); } };
  $('#clSearch').onsubmit = (e) => { e.preventDefault(); location.hash = '#/clausulas' + ($('#clq').value.trim() ? '?' + qs({ q: $('#clq').value.trim() }) : ''); };
  $('#newCl').onclick = async () => { const v = await dialog({ title: 'Nova cláusula', fields: form(), ok: 'Guardar cláusula' }); if (v) act(() => api('/clauses', jsonOpts('POST', v)), 'Cláusula guardada.'); };
  $$('[data-copy]').forEach((b) => (b.onclick = async () => {
    const c = list.find((x) => String(x.id) === b.dataset.copy);
    try { await navigator.clipboard.writeText(c.body); toast('Texto copiado.'); } catch { toast('Não foi possível copiar automaticamente.', true); }
  }));
  $$('[data-use]').forEach((b) => (b.onclick = async () => {
    const c = list.find((x) => String(x.id) === b.dataset.use);
    const fields = templateFields(c.body);
    const input = (f, i) => {
      const id = 'tf' + i;
      if (f.type === 'longo') return `<div class="field"><label for="${id}">${esc(f.label)}</label><textarea id="${id}" data-key="${esc(f.key)}" rows="3"></textarea></div>`;
      const t = f.type === 'data' ? 'date' : 'text';
      return `<div class="field"><label for="${id}">${esc(f.label)}</label><input id="${id}" data-key="${esc(f.key)}" type="${t}" ${f.type === 'numero' ? 'inputmode="decimal"' : ''} autocomplete="off"></div>`;
    };
    const values = (d) => Object.fromEntries($$('[data-key]', d).map((i) => [i.dataset.key, i.value]));
    let last = '';
    const v = await dialog({
      title: 'Preencher «' + c.title + '»', ok: 'Copiar texto',
      text: 'Preencha os campos. O texto abaixo vai-se atualizando. Os campos por preencher ficam entre parênteses retos.',
      fields: `<div class="grid2">${fields.map(input).join('')}</div>
        <pre id="tplOut" class="tpl-out" aria-live="polite" tabindex="0"></pre>
        <p class="hint" id="tplMiss"></p>
        <button type="button" class="btn" id="tplDocx">Descarregar em Word</button>`,
      onOpen: (d) => {
        const upd = () => {
          const r = fillTemplate(c.body, values(d));
          last = r.text;
          $('#tplOut', d).textContent = r.text;
          $('#tplMiss', d).textContent = r.missing.length ? `Por preencher: ${r.missing.join(', ')}.` : 'Todos os campos estão preenchidos.';
        };
        d.oninput = upd; // o mesmo elemento é reutilizado: substitui o ouvinte anterior
        upd();
        $('#tplDocx', d).onclick = async () => {
          try {
            const r = await fetch(`/api/clauses/${c.id}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: values(d), format: 'docx' }) });
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Não foi possível criar o ficheiro.');
            const a = document.createElement('a');
            a.href = URL.createObjectURL(await r.blob());
            a.download = c.title.replace(/[\\/:*?"<>|]/g, '_') + '.docx';
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          } catch (e) { toast(e.message, true); }
        };
      },
    });
    if (!v) return;
    try { await navigator.clipboard.writeText(last); toast('Texto copiado.'); } catch { toast('Não foi possível copiar automaticamente.', true); }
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
  if (params.novo) { history.replaceState(null, '', '#/clausulas'); $('#newCl').click(); } // vindo de «Ir para…»
}
