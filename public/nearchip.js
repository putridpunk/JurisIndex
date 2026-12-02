/**
 * Aviso «Quase duplicado»: uma etiqueta que, ao passar o rato (ou ao receber o foco do teclado), abre um balão
 * a explicar o que significa e a listar os documentos parecidos. O balão fica aberto enquanto o rato estiver sobre ele,
 * para se poder clicar nas ligações.
 */
import { esc, fmtDate } from './core.js';

let uid = 0;

/** `list`: [{ id, title, date, similarity }]. `ctx`: 'upload' (ainda não guardado) ou 'doc' (já na biblioteca). */
export function nearChip(list, ctx = 'doc') {
  if (!list?.length) return '';
  const id = `near-tip-${++uid}`;
  const top = list[0];
  const what = ctx === 'upload' ? 'O documento que está a carregar' : 'Este documento';
  return `<span class="neartip">
    <button type="button" class="chip near" aria-describedby="${id}">Quase duplicado · ${top.similarity} %</button>
    <span class="tipbox" role="tooltip" id="${id}">
      <b>Quase duplicado</b>
      <span class="tipp">${what} tem o texto ${top.similarity} % igual ao de ${list.length === 1 ? 'outro documento já guardado' : 'outros documentos já guardados'}. Não é uma cópia exata (o ficheiro é diferente), mas o conteúdo é quase o mesmo.</span>
      <span class="tipp"><b>Pode ser:</b> outra versão do mesmo texto, uma cópia com pequenas alterações, ou o mesmo artigo obtido de outra fonte ou noutro formato.</span>
      <ul class="tiplist">${list.map((n) => `<li><a href="#/doc/${n.id}" ${ctx === 'upload' ? 'target="_blank" rel="noopener"' : ''}>${esc(n.title)}</a> <span class="muted">${n.similarity} %${n.date ? ' · ' + esc(fmtDate(n.date)) : ''}</span></li>`).join('')}</ul>
      <span class="tipp"><b>O que fazer:</b> abra os dois e compare-os. Se forem o mesmo documento, guarde só a melhor versão${ctx === 'upload' ? ' (pode remover este da lista)' : ' (em «Duplicados» pode manter só uma)'}. Se forem versões diferentes, guarde ambos e use as etiquetas para os distinguir.</span>
    </span>
  </span>`;
}
