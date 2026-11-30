import { view, $, esc, qs, plural, api, toast, download, loading, go } from '../core.js';
import { STYLES } from '../cite.js';
import { currentStyle, rememberStyle } from './excerpts.js';

/** Bibliografia de uma coleção ou de uma seleção: lista alfabética no estilo escolhido, para imprimir, copiar ou levar para o Word. */
export default async function bibliography({ params, live }) {
  const style = STYLES[params.style] ? params.style : currentStyle();
  const heading = params.heading || (params.collection ? 'Bibliografia da coleção' : 'Bibliografia');
  const query = { style, heading, ...(params.collection ? { collection: params.collection } : {}), ...(params.ids ? { ids: params.ids } : {}) };
  loading();
  let data;
  try {
    data = await api('/bibliography?' + qs(query));
  } catch (e) {
    if (!live()) return;
    view.innerHTML = `<div class="page-head"><h1>Bibliografia</h1></div><div class="notice warn">${esc(e.message)}</div><a class="btn" href="#/library">Voltar à biblioteca</a>`;
    return;
  }
  if (!live()) return;
  view.innerHTML = `
    <div class="page-head noprint"><div><h1>Bibliografia</h1><p>${plural(data.entries.length, 'referência', 'referências')}, por ordem alfabética. Reveja antes de usar: as citações só incluem os dados da ficha (não têm páginas, volume ou editora).</p></div></div>
    <form class="libbar noprint" id="bbForm">
      <label class="sr" for="bbHead">Título da lista</label><input id="bbHead" value="${esc(heading)}" maxlength="120">
      <label class="sr" for="bbStyle">Estilo</label><select id="bbStyle">${Object.entries(STYLES).map(([k, v]) => `<option value="${k}" ${k === style ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <button class="btn primary">Atualizar</button></form>
    <div class="actions noprint" style="margin-bottom:18px"><button class="btn" id="bbPrint">Imprimir ou guardar em PDF</button><button class="btn" id="bbCopy">Copiar tudo</button><button class="btn" id="bbDocx">Descarregar para o Word (.docx)</button></div>
    <section class="card bibsheet"><h2>${esc(data.title)}</h2><ol class="biblist">${data.entries.map((e) => `<li>${esc(e)}</li>`).join('')}</ol></section>`;
  $('#bbForm').onsubmit = (e) => {
    e.preventDefault();
    rememberStyle($('#bbStyle').value);
    go('/bibliografia', { ...params, style: $('#bbStyle').value, heading: $('#bbHead').value.trim() });
  };
  $('#bbPrint').onclick = () => window.print();
  $('#bbCopy').onclick = async () => { try { await navigator.clipboard.writeText(data.title + '\n\n' + data.entries.join('\n')); toast('Bibliografia copiada.'); } catch { toast('Não foi possível copiar automaticamente.', true); } };
  $('#bbDocx').onclick = () => download('/api/bibliography?' + qs({ ...query, format: 'docx' }));
}
