/**
 * Atalhos de teclado numa lista de cartões ou linhas (excertos, prazos, cláusulas, resultados da pesquisa):
 * j e k movem o cursor (a linha com contorno) e as outras teclas fazem o que a página definir.
 * Seguem as mesmas regras dos outros atalhos de uma tecla: não funcionam enquanto se escreve nem com Ctrl, Alt ou Cmd, e podem ser desligados.
 */
import { keysOn } from './shortcuts.js';

let off = null;

/**
 * @param hash     início do endereço da página (por exemplo, '#/excertos'); fora dela os atalhos não fazem nada
 * @param rows     função que devolve os elementos da lista
 * @param actions  { tecla: (linha) => … }
 */
export function bindListKeys({ hash, rows, actions = {} }) {
  off?.();
  let cur = -1;
  const mark = (i) => {
    const rs = rows();
    if (!rs.length) return;
    cur = Math.max(0, Math.min(rs.length - 1, i));
    rs.forEach((r, k) => r.classList.toggle('kb', k === cur));
    rs[cur].scrollIntoView({ block: 'nearest' });
  };
  const onKey = (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.defaultPrevented || !keysOn() || !location.hash.startsWith(hash)) return;
    const t = document.activeElement;
    if (t && (/^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(t.tagName) || t.isContentEditable)) return;
    if (document.querySelector('dialog[open]') || document.body.classList.contains('tutorial-on')) return;
    const rs = rows();
    if (!rs.length) return;
    if (e.key === 'j') mark(cur + 1);
    else if (e.key === 'k') mark(cur < 0 ? 0 : cur - 1);
    else if (cur < 0 || !rs[cur]) return;
    else { const fn = actions[e.key === 'Enter' ? 'o' : e.key]; if (!fn) return; fn(rs[cur]); }
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  off = () => document.removeEventListener('keydown', onKey);
}

/** Clica no primeiro elemento que corresponda ao seletor dentro da linha (se existir). */
export const press = (row, selector) => row.querySelector(selector)?.click();
