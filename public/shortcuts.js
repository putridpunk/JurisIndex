/**
 * Atalhos de teclado de uma tecla (e sequências «g» + letra). Respeitam a regra de acessibilidade para atalhos de um carácter:
 * não funcionam enquanto se escreve, nem com Ctrl, Alt ou Cmd, e podem ser desligados em «Acessibilidade e leitura».
 */
import { $, esc, dialog, go, toast } from './core.js';
import { getPrefs } from './a11y.js';

const GO = { p: ['/', 'o painel inicial'], b: ['/library', 'a biblioteca'], c: ['/colecoes', 'as coleções'], z: ['/prazos', 'os prazos'], m: ['/mapa', 'o mapa de citações'],
  d: ['/decisoes', 'a comparação de decisões'], l: ['/clausulas', 'as cláusulas'], e: ['/excertos', 'os excertos guardados'], t: ['/manutencao', 'a manutenção'], a: ['/ajuda', 'a ajuda e o tutorial'] };

/** Lista mostrada na folha de ajuda e na página de ajuda. */
export const SHORTCUTS = [
  ['j ou k', 'Na biblioteca: descer e subir na lista de documentos'], ['x', 'Na biblioteca: selecionar ou desselecionar o documento marcado'], ['o ou Enter', 'Na biblioteca: abrir o documento marcado'],
  ['e', 'Na biblioteca: adicionar etiqueta ao documento marcado ou aos selecionados'], ['s', 'Na biblioteca: marcar como favorito'], ['Shift + clique', 'Na biblioteca: selecionar um intervalo de documentos'],
  ['j ou k', 'Nos excertos, prazos, cláusulas e resultados da pesquisa: descer e subir na lista'], ['o ou Enter', 'Nessas listas: abrir o item marcado (documento ou resultado)'],
  ['c, e, u, x', 'Nessas listas: copiar (excertos, cláusulas), editar, usar como modelo (cláusulas) e marcar como cumprido (prazos)'],
  ['Ctrl + K', 'Abrir «Ir para…»: saltar para qualquer página, ação ou documento'], ['/', 'Ir para a caixa de pesquisa'], ['n', 'Adicionar um documento'], ['?', 'Mostrar esta folha de atalhos'], ['f', 'Ligar ou desligar a leitura focada (na ficha de um documento)'],
  ...Object.entries(GO).map(([k, [, label]]) => [`g e depois ${k}`, `Ir para ${label}`]),
  ['Ctrl + Alt + Mais ou Menos', 'Aumentar ou diminuir o texto'], ['Ctrl + Enter', 'Guardar e passar ao seguinte (na revisão de documentos)'], ['Esc', 'Fechar uma janela, o tutorial ou a leitura focada'],
];
export const keysOn = () => getPrefs().keys !== 'off';

export function showShortcuts() {
  return dialog({ title: 'Atalhos de teclado', cancel: 'Fechar', ok: '', text: 'Funcionam quando não está a escrever num campo. Pode desligá-los em «Acessibilidade e leitura».',
    fields: `<dl class="kv">${SHORTCUTS.map(([k, d]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(d)}</dd>`).join('')}</dl>` });
}

let pendingG = 0;
export function initShortcuts() {
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
    const t = document.activeElement;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    if (document.querySelector('dialog[open]') || document.body.classList.contains('tutorial-on')) return;
    if (!keysOn()) return;
    const k = e.key;
    if (pendingG && Date.now() - pendingG < 1600) {
      pendingG = 0;
      const dest = GO[k.toLowerCase()];
      if (dest) { e.preventDefault(); go(dest[0]); toast(`A abrir ${dest[1]}.`); }
      return;
    }
    pendingG = 0;
    if (k === 'g') { pendingG = Date.now(); toast('«g» carregado: agora carregue na letra do destino (? mostra a lista).'); return; }
    if (k === 'n') { e.preventDefault(); go('/upload'); return; }
    if (k === '?') { e.preventDefault(); showShortcuts(); return; }
    if (k === 'f') { const b = $('#bFocus') || ($('#focusExit') && document.body.classList.contains('focus-read') ? $('#focusExit') : null); if (b) { e.preventDefault(); b.click(); } }
  });
}
