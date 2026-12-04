import { view, $, $$, esc, qs, plural, api, jsonOpts, dialog, confirmDlg, toast, refresh, invalidate } from '../core.js';
const plain = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim(); // sem acentos nem maiúsculas

export default async function organizeView({ live }) {
  const kinds = [['keyword', 'Palavras-chave', 'keywordIs'], ['tag', 'Etiquetas', 'tagIs'], ['category', 'Categorias', 'category']];
  const lists = await Promise.all(kinds.map(([k]) => api('/terms?kind=' + k + '&order=alpha')));
  if (!live()) return;
  const row = (kind, t, key) => `<div class="row" data-name="${esc(plain(t.value))}"><a class="name" href="#/library?${qs({ [key]: t.value })}">${esc(t.value)}</a><span class="n">${plural(t.n, 'doc.', 'docs.')}</span>
      <button class="btn sm" data-act="rename" data-kind="${kind}" data-term="${esc(t.value)}" aria-label="Renomear ${esc(t.value)}">Renomear</button>
      <button class="btn sm danger" data-act="delete" data-kind="${kind}" data-term="${esc(t.value)}" data-n="${t.n}" aria-label="Eliminar ${esc(t.value)}">Eliminar</button></div>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Palavras-chave e categorias</h1><p>Mantenha o vocabulário da biblioteca coerente: corrija grafias, junte termos repetidos ou retire os que já não usa. As alterações aplicam-se a todos os documentos. Nenhum documento é eliminado.</p></div></div>
    <div class="org">${kinds.map(([k, label, key], i) => `<section aria-label="${label}"><h2>${label} <small>(${lists[i].length})</small></h2>
      <label class="sr" for="flt_${k}">Procurar em ${label.toLowerCase()}</label><input id="flt_${k}" type="search" data-flt="${k}" placeholder="Procurar em ${label.toLowerCase()}…" style="margin-top:10px">
      <div class="rows" data-rows="${k}">${lists[i].length ? lists[i].map((t) => row(k, t, key)).join('') : '<p class="muted" style="padding:14px;margin:0">Ainda não existem.</p>'}</div></section>`).join('')}</div>`;
  $$('[data-flt]').forEach((inp) => (inp.oninput = () => {
    const q = plain(inp.value);
    $$(`[data-rows=${inp.dataset.flt}] .row`).forEach((r) => (r.hidden = !!q && !r.dataset.name.includes(q)));
  }));
  view.onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { kind, term } = b.dataset;
    try {
      if (b.dataset.act === 'rename') {
        const v = await dialog({ title: 'Renomear', text: 'Se já existir um termo com o novo nome, os dois ficam juntos.', ok: 'Renomear',
          fields: `<div class="field"><label for="rn">Novo nome</label><input id="rn" name="to" value="${esc(term)}" required maxlength="100"></div>` });
        if (!v || !v.to.trim() || v.to.trim() === term) return;
        const r = await api('/terms/rename', jsonOpts('POST', { kind, from: term, to: v.to }));
        toast(`Alterado em ${plural(r.updated, 'documento', 'documentos')}.`);
      } else {
        if (!(await confirmDlg(`Eliminar “${term}”?`, `Será retirado de ${plural(+b.dataset.n, 'documento', 'documentos')}. Os documentos não são eliminados.`, 'Eliminar termo'))) return;
        await api('/terms/delete', jsonOpts('POST', { kind, term }));
        toast('Termo eliminado.');
      }
      invalidate();
      refresh();
    } catch (err) { toast(err.message, true); }
  };
}
