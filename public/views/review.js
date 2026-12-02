import { view, $, esc, qs, plural, api, jsonOpts, toast, getFacets, invalidate, go, loading, extBadge, getSettings } from '../core.js';
import { metaFields, bindMetaFields, aiSuggestButton, bindAiSuggest } from '../components.js';
import { a11yQuery } from '../a11y.js';

/** Revisão guiada: percorre os documentos "Por rever" um a um, com o documento à vista e a ficha ao lado. */
export default async function review({ params, live }) {
  const tag = params.tag || 'Por rever';
  const i = Math.max(0, parseInt(params.i) || 0);
  loading();
  const { ids } = await api('/search?' + qs({ tagIs: tag, sort: 'added', order: 'asc', idsOnly: '1' }));
  if (!live()) return;
  if (!ids.length) {
    view.innerHTML = `<div class="page-head"><h1>Rever documentos</h1></div><div class="card empty"><h2>Não há documentos por rever</h2><p>Os documentos importados em pasta ficam marcados com a etiqueta “${esc(tag)}”. Quando terminar a revisão, a etiqueta é retirada.</p><a class="btn primary" href="#/library">Ir para a biblioteca</a></div>`;
    return;
  }
  const idx = Math.min(i, ids.length - 1);
  const id = ids[idx];
  const [d, f, settings] = await Promise.all([api('/documents/' + id), getFacets(), getSettings()]);
  if (!live()) return;
  const at = (n) => go('/rever', { tag: tag === 'Por rever' ? '' : tag, i: n });
  const src = d.ext === 'pdf' ? `/api/documents/${id}/file#toolbar=1&navpanes=0&view=FitH` : `/api/documents/${id}/preview?${a11yQuery()}`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Rever documentos</h1><p>Documento <b>${idx + 1}</b> de <b>${ids.length}</b> marcados “${esc(tag)}”. Confirme ou corrija os dados e guarde: a etiqueta é retirada e passa ao seguinte.</p></div>
      <div class="actions"><button class="btn" id="rvPrev" ${idx === 0 ? 'disabled' : ''}>Anterior</button><button class="btn" id="rvSkip" ${idx >= ids.length - 1 ? 'disabled' : ''}>Saltar</button><a class="btn" href="#/library?tagIs=${encodeURIComponent(tag)}">Terminar por agora</a></div></div>
    <progress max="${ids.length}" value="${idx}" style="width:100%;margin-bottom:18px" aria-label="Progresso da revisão"></progress>
    <div class="docgrid">
      <div class="viewer"><iframe title="Documento a rever" src="${src}"></iframe></div>
      <aside class="card"><h2 style="margin-bottom:12px">${extBadge(d.ext)}${esc(d.fileName)}</h2>
        <form id="rvForm" novalidate>${metaFields(d, f)}
          <div class="actions"><button class="btn primary lg" type="submit">Guardar e seguinte</button></div>
          <p style="margin-top:14px"><button class="btn" type="button" id="rvSug">Sugerir dados a partir do conteúdo</button>
          ${settings.onlineLookup ? ' <button class="btn" type="button" id="rvDoi">Completar com o DOI</button>' : ''} ${aiSuggestButton(settings)}<br><span class="hint">Preenche apenas campos vazios. Atalho para guardar: Ctrl + Enter.</span></p>
        </form></aside>
    </div>`;
  const form = bindMetaFields($('#rvForm'), d);
  bindAiSuggest($('#rvForm'), form, `/documents/${id}/ai-suggest`);
  $('#rvPrev').onclick = () => at(idx - 1);
  $('#rvSkip').onclick = () => at(idx + 1);
  $('#rvSug').onclick = async () => { try { form.fill(await api(`/documents/${id}/suggest`, { method: 'POST' }), true); toast('Campos vazios preenchidos com sugestões.'); } catch (e) { toast(e.message, true); } };
  const doi = $('#rvDoi');
  if (doi) doi.onclick = async () => {
    try {
      const s = await api(`/documents/${id}/suggest`, { method: 'POST' });
      if (!s.doi) return toast('Não foi encontrado nenhum DOI no texto deste documento.', true);
      form.fill(await api('/lookup/doi', jsonOpts('POST', { doi: s.doi })), true);
      toast('Dados completados a partir do DOI. Reveja antes de guardar.');
    } catch (e) { toast(e.message, true); }
  };
  const submit = async (e) => {
    e?.preventDefault();
    if (!$('#rvForm').reportValidity()) return;
    try {
      await api('/documents/' + id, jsonOpts('PUT', form.read()));
      await api('/bulk', jsonOpts('POST', { ids: [id], action: 'removeTag', value: tag }));
      invalidate();
      toast(idx >= ids.length - 1 ? 'Revisão concluída.' : 'Guardado.');
      idx >= ids.length - 1 ? go('/library', { tagIs: tag }) : at(idx); // a lista encolhe: o seguinte passa a ter o mesmo índice
    } catch (err) { toast(err.message, true); }
  };
  $('#rvForm').onsubmit = submit;
  $('#rvForm').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(e); });
}
