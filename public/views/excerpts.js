import { view, $, $$, esc, plural, api, jsonOpts, dialog, confirmDlg, toast, refresh, downloadBlob, download, fmtDate, fmtTs, short } from '../core.js';
import { cite, STYLES } from '../cite.js';
import { CATS, catChip } from '../categories.js';
import { bindListKeys, press } from '../listkeys.js';

const STYLE_KEY = 'jurisindex.citeStyle';
export const currentStyle = () => (STYLES[localStorage.getItem(STYLE_KEY)] ? localStorage.getItem(STYLE_KEY) : 'np405');
export const rememberStyle = (s) => localStorage.setItem(STYLE_KEY, s);

const asDoc = (x) => ({ title: x.title, authors: String(x.author || '').split(';').map((a) => a.trim()).filter(Boolean), nature: x.nature, date: x.date, source: x.source });

/** Texto pronto a colar: “excerto” (p. N) + citação + comentário. */
export function excerptText(x, style) {
  const where = x.page ? ` (p. ${x.page})` : '';
  return `“${x.quote}”${where}\n${cite(asDoc(x), style)}${x.note ? `\nComentário: ${x.note}` : ''}`;
}

export default async function excerpts({ params, live }) {
  const q = params.q || '';
  const cat = CATS[params.cat] ? params.cat : '';
  const list = await api('/excerpts?' + new URLSearchParams({ ...(q ? { q } : {}), ...(cat ? { color: cat } : {}) }));
  if (!live()) return;
  let style = currentStyle();
  view.innerHTML = `
    <div class="page-head"><div><h1>Excertos guardados</h1><p>Passagens que guardou dos documentos, com a página e a citação prontas a copiar. Para guardar um excerto, abra a ficha do documento e use “Guardar um excerto”.</p></div></div>
    <form class="libbar" id="exSearch"><label class="sr" for="exq">Pesquisar nos excertos</label><input id="exq" type="search" value="${esc(q)}" placeholder="Pesquisar nos excertos…" autocomplete="off"><button class="btn primary">Pesquisar</button>
      <label class="sr" for="exCat">Categoria</label><select id="exCat"><option value="">Todas as categorias</option>${Object.entries(CATS).map(([c, l]) => `<option value="${c}" ${c === cat ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="sr" for="exStyle">Estilo de citação</label><select id="exStyle">${Object.entries(STYLES).map(([k, v]) => `<option value="${k}" ${k === style ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <button class="btn" type="button" id="exCopyAll" ${list.length ? '' : 'disabled'}>Copiar todos</button>
      <button class="btn" type="button" id="exDown" ${list.length ? '' : 'disabled'}>Descarregar (.txt)</button>
      <button class="btn" type="button" id="exDocx" ${list.length ? '' : 'disabled'} title="Um rascunho com os excertos separados por categoria (Factos, Direito, Citações, A contestar) e a citação já formatada">Exportar para Word (.docx)</button></form>
    ${list.length ? list.map((x) => `<article class="result excerpt" data-id="${x.id}">
        ${catChip(x.color)}<blockquote>“${esc(x.quote)}”</blockquote>
        ${x.note ? `<p class="snip"><b>Comentário:</b> ${esc(x.note)}</p>` : ''}
        <div class="r-meta"><a href="#/doc/${x.docId}${x.page ? '?page=' + x.page : ''}">${esc(x.title)}</a>${x.page ? `<span>· p. ${x.page}</span>` : ''}${x.author ? `<span>· ${esc(x.author)}</span>` : ''}${x.date ? `<span>· ${esc(fmtDate(x.date))}</span>` : ''}<span class="muted">· guardado a ${esc(fmtTs(x.createdAt))}</span></div>
        <div class="actions"><button class="btn sm" data-copy="${x.id}">Copiar com citação</button>
          <a class="btn sm" href="#/doc/${x.docId}${x.page ? '?page=' + x.page : ''}">Abrir no documento</a>
          <button class="btn sm" data-similar="${x.id}" title="Procura passagens parecidas nos outros documentos, por palavras e, se estiver ligada, por significado">Onde mais aparece</button>
          <button class="btn sm" data-edit="${x.id}">Editar</button><button class="btn sm danger" data-del="${x.id}">Apagar</button></div></article>`).join('')
    : `<div class="card empty"><h2>${q ? 'Nenhum excerto encontrado' : 'Ainda não guardou excertos'}</h2><p>${q ? 'Experimente outros termos.' : 'Na ficha de um documento, escreva ou cole uma passagem e carregue em “Guardar excerto”.'}</p></div>`}`;
  bindListKeys({ hash: '#/excertos', rows: () => $$('.excerpt'), actions: { o: (r) => press(r, 'a.btn'), c: (r) => press(r, '[data-copy]'), e: (r) => press(r, '[data-edit]') } });
  const byId = (id) => list.find((x) => String(x.id) === String(id));
  const exGo = () => { const p = new URLSearchParams(); if ($('#exq').value.trim()) p.set('q', $('#exq').value.trim()); if ($('#exCat').value) p.set('cat', $('#exCat').value); location.hash = '#/excertos' + (p.size ? '?' + p : ''); };
  $('#exSearch').onsubmit = (e) => { e.preventDefault(); exGo(); };
  $('#exCat').onchange = exGo;
  $('#exStyle').onchange = (e) => { style = e.target.value; rememberStyle(style); };
  const copy = async (t, msg) => { try { await navigator.clipboard.writeText(t); toast(msg); } catch { toast('Não foi possível copiar automaticamente.', true); } };
  $$('[data-copy]').forEach((b) => (b.onclick = () => copy(excerptText(byId(b.dataset.copy), style), 'Excerto copiado com a citação.')));
  $('#exCopyAll').onclick = () => copy(list.map((x) => excerptText(x, style)).join('\n\n'), `${plural(list.length, 'excerto copiado', 'excertos copiados')}.`);
  $('#exDown').onclick = () => {
    const blob = new Blob([list.map((x) => excerptText(x, style)).join('\n\n') + '\n'], { type: 'text/plain;charset=utf-8' });
    downloadBlob(blob, 'excertos.txt');
  };
  $('#exDocx').onclick = () => { download('/api/excerpts.docx?' + new URLSearchParams({ ...(q ? { q } : {}), ...(cat ? { color: cat } : {}), style })); toast('O rascunho em Word vai ser descarregado, com as categorias separadas.'); };
  $$('[data-similar]').forEach((b) => (b.onclick = async () => {
    let r;
    try { r = await api(`/annotations/${b.dataset.similar}/similar`); } catch (e) { toast(e.message, true); return; }
    // ao abrir, o documento assinala onde aparecem as palavras mais características do excerto (e abre na página certa)
    const chave = [...new Set(String(byId(b.dataset.similar).quote).toLowerCase().match(/\p{L}{5,}/gu) || [])].slice(0, 5).join(' ');
    const link = (x) => `<a href="#/doc/${x.docId}?${new URLSearchParams({ ...(x.page ? { page: x.page } : {}), ...(chave ? { q: chave } : {}), ...(x.phrase ? { frase: x.phrase } : {}) })}" data-close>${esc(x.title)}</a>${x.page ? ` <span class="muted">· p. ${x.page}</span>` : ''}`;
    const byWords = r.words.length ? `<ul class="plain">${r.words.map((x) => `<li>${link(x)}<br><span class="snip">${x.snippet}</span></li>`).join('')}</ul>` : '<p class="muted">Nenhum outro documento usa estas palavras.</p>';
    const bySense = r.sense === null ? '<p class="muted">A pesquisa por significado está desligada. Pode ativá-la em Manutenção.</p>'
      : r.senseError ? `<p class="muted">${esc(r.senseError)}</p>`
        : r.sense.length ? `<ul class="plain">${r.sense.map((x) => `<li>${link(x)} <span class="muted">· proximidade ${Math.round(x.score * 100)}%</span><br><span class="snip">${esc(short(x.text, 260))}</span></li>`).join('')}</ul>`
          : '<p class="muted">Nenhuma passagem de outro documento se aproxima o bastante em sentido.</p>';
    await dialog({ title: 'Onde mais aparece', text: 'Passagens de outros documentos parecidas com este excerto. É uma aproximação: confirme sempre no texto.', ok: '', cancel: 'Fechar',
      fields: `<div class="similar"><h4>Pelas mesmas palavras</h4>${byWords}<h4>Pelo mesmo sentido</h4>${bySense}</div>`,
      onOpen: (d) => d.querySelectorAll('[data-close]').forEach((a) => a.addEventListener('click', () => d.close('cancel'))) });
  }));
  $$('[data-edit]').forEach((b) => (b.onclick = async () => {
    const x = byId(b.dataset.edit);
    const v = await dialog({ title: 'Editar excerto', ok: 'Guardar', fields: `<div class="field"><label for="e_q">Excerto</label><textarea id="e_q" name="quote" required>${esc(x.quote)}</textarea></div>
      <div class="field"><label for="e_p">Página</label><input id="e_p" name="page" inputmode="numeric" value="${x.page || ''}"></div><div class="field"><label for="e_n">Comentário</label><textarea id="e_n" name="note">${esc(x.note)}</textarea></div>` });
    if (!v?.quote.trim()) return;
    try { await api('/annotations/' + x.id, jsonOpts('PUT', v)); toast('Excerto atualizado.'); refresh(); } catch (e) { toast(e.message, true); }
  }));
  $$('[data-del]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmDlg('Apagar este excerto?', 'O excerto é apagado; o documento não é afetado.', 'Apagar excerto'))) return;
    await api('/annotations/' + b.dataset.del, { method: 'DELETE' }); toast('Excerto apagado.'); refresh();
  }));
}
