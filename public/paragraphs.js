/**
 * Anotar por parágrafos: para documentos sem páginas (Word, texto, e-mails…), mostra o texto guardado parágrafo a parágrafo.
 * Cada parágrafo (ou o trecho que o utilizador selecionou nele) pode virar um excerto com categoria e comentário; os parágrafos
 * com excertos mostram as notas, com ligação para o excerto na lista, e cada excerto tem uma ligação para o parágrafo.
 */
import { $, $$, esc, api, jsonOpts, dialog, toast } from './core.js';
import { catChip, catOptions } from './categories.js';

const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Índice do parágrafo onde está um excerto (pelo início do texto citado), ou -1. */
export function paragraphOf(paragraphs, quote) {
  const q = squash(quote).slice(0, 80);
  return q ? paragraphs.findIndex((p) => p.includes(q)) : -1;
}

/**
 * @param host elemento onde desenhar
 * @param opts { id, ann (anotações do documento), focus (id do excerto a mostrar), onSaved (depois de guardar um excerto) }
 */
export async function mountParagraphs(host, { id, ann, focus = 0, phrase = '', onSaved }) {
  host.innerHTML = '<div class="loading"><span class="spin"></span>A preparar o texto…</div>';
  let data;
  try { data = await api(`/documents/${id}/paragraphs`); } catch (e) { host.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; return; }
  const paras = data.paragraphs;
  if (!paras.length) { host.innerHTML = '<div class="notice warn">Este documento não tem texto para anotar. Se for digitalizado, use primeiro o OCR.</div>'; return; }
  const notes = paras.map(() => []);
  for (const a of ann.filter((x) => x.kind === 'excerpt')) { const i = paragraphOf(paras, a.quote); if (i >= 0) notes[i].push(a); }
  host.innerHTML = `<div class="parawrap"><p class="hint">Carregue em «Anotar» para guardar o parágrafo como excerto. Para guardar só uma frase, selecione-a primeiro e carregue em «Anotar» nesse parágrafo.</p>
    <ol class="paras">${paras.map((p, i) => `<li class="para ${notes[i].length ? 'has-note' : ''}" id="para${i}" data-i="${i}">
      <p>${esc(p)}</p>
      <div class="para-actions"><button class="btn sm" type="button" data-note="${i}" aria-label="Anotar o parágrafo ${i + 1}">Anotar</button>
        ${notes[i].map((a) => `<span class="para-note" data-for="${a.id}">${catChip(a.color)} ${a.note ? esc(a.note) : 'Excerto guardado'} <button class="btn sm link" type="button" data-goann="${a.id}">Ver na lista de excertos</button></span>`).join('')}</div></li>`).join('')}</ol>
    ${data.more ? `<p class="hint">O texto é longo: só se mostram os primeiros ${paras.length} parágrafos.</p>` : ''}</div>`;

  // o trecho selecionado dentro de um parágrafo (guarda-se ao largar o rato, porque o clique no botão pode desfazer a seleção)
  let sel = { i: -1, text: '' };
  const remember = (e) => {
    if (e?.target?.closest?.('button')) return; // carregar em «Anotar» não apaga o trecho já selecionado
    const s = getSelection();
    const text = squash(s?.toString());
    const li = s?.anchorNode && (s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode.parentElement)?.closest?.('.para');
    sel = text && li && host.contains(li) ? { i: +li.dataset.i, text } : { i: -1, text: '' };
  };
  host.addEventListener('mouseup', remember);
  host.addEventListener('keyup', remember);

  $$('[data-note]', host).forEach((b) => (b.onclick = async () => {
    const i = +b.dataset.note;
    const quote = sel.i === i && paras[i].includes(sel.text) ? sel.text : paras[i];
    const v = await dialog({ title: 'Anotar este parágrafo', text: `«${quote.slice(0, 220)}${quote.length > 220 ? '…' : ''}»`, ok: 'Guardar excerto',
      fields: `<div class="field"><label for="pn_cat">Categoria</label><select id="pn_cat" name="color">${catOptions('amarelo')}</select></div>
        <div class="field"><label for="pn_note">Comentário (opcional)</label><input id="pn_note" name="note" maxlength="500" autocomplete="off"></div>` });
    if (!v) return;
    try {
      await api(`/documents/${id}/annotations`, jsonOpts('POST', { kind: 'excerpt', page: 0, quote: quote.slice(0, 8000), color: v.color, note: v.note }));
      toast('Excerto guardado.');
      onSaved?.(i);
    } catch (e) { toast(e.message, true); }
  }));
  $$('[data-goann]', host).forEach((b) => (b.onclick = () => {
    const it = document.querySelector(`.annitem[data-ann="${b.dataset.goann}"]`);
    if (!it) return;
    it.scrollIntoView({ block: 'center', behavior: 'smooth' });
    it.classList.add('flash');
    setTimeout(() => it.classList.remove('flash'), 2200);
  }));

  // uma frase a assinalar (vinda de «Onde mais aparece»): sublinha-a no parágrafo e leva-o ao centro
  const ph = squash(phrase);
  const at = ph ? paras.findIndex((p) => p.includes(ph)) : -1;
  if (at >= 0) {
    const p = $(`#para${at} p`, host), t = paras[at], k = t.indexOf(ph);
    p.innerHTML = `${esc(t.slice(0, k))}<mark class="found">${esc(ph)}</mark>${esc(t.slice(k + ph.length))}`;
    p.closest('.para').scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  if (focus) {
    const a = ann.find((x) => x.id === +focus);
    const i = a ? paragraphOf(paras, a.quote) : -1;
    const li = i >= 0 ? $(`#para${i}`, host) : null;
    if (li) { li.scrollIntoView({ block: 'center', behavior: 'smooth' }); li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 2200); }
  }
}
