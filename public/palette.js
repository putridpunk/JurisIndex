/**
 * Paleta de comandos («Ir para…», Ctrl + K): saltar para qualquer página, ação ou documento escrevendo algumas letras.
 * Padrão «combobox» com lista: setas para escolher, Enter para abrir, Esc para fechar.
 */
import { $, $$, esc, api, qs, go, fmtDate, jsonOpts, toast, download, plural, refresh, closeAnimated } from './core.js';
import { deadlineDialog } from './components.js';
import { norm } from './norm.js';
import { openA11yDialog } from './a11y.js';
import { showShortcuts } from './shortcuts.js';
import { startTutorial } from './tutorial.js';

let dlg, input, list, items = [], active = 0, timer = 0, seq = 0;

/** Páginas do menu (sempre atuais) e ações que não são páginas. */
function staticItems() {
  const pages = $$('.sidebar nav a[href^="#/"]').map((a) => ({ label: a.textContent.trim(), hint: 'Página', run: () => { location.hash = a.getAttribute('href'); } }));
  const actions = [
    { label: 'Novo prazo', kw: 'lembrete audiência data limite', hint: 'Ação', run: async () => {
      const v = await deadlineDialog();
      if (!v) return;
      try { await api('/deadlines', jsonOpts('POST', v)); toast('Prazo guardado.'); location.hash.startsWith('#/prazos') ? refresh() : go('/prazos'); } catch (e) { toast(e.message, true); }
    } },
    { label: 'Preparar audiência', kw: 'julgamento diligência processo painel ecrã', hint: 'Página', run: () => go('/audiencia') },
    { label: 'Calendário de prazos', kw: 'mês agenda audiências datas', hint: 'Página', run: () => go('/prazos', { vista: 'mes' }) },
    { label: 'Nova coleção', kw: 'processo pasta grupo', hint: 'Ação', run: () => go('/colecoes', { novo: 1 }) },
    { label: 'Nova cláusula ou modelo', kw: 'modelo peça texto', hint: 'Ação', run: () => go('/clausulas', { novo: 1 }) },
    { label: 'Fazer cópia de segurança', kw: 'backup guardar zip', hint: 'Ação', run: () => { download('/api/backup'); toast('A cópia de segurança vai ser descarregada. Guarde o ficheiro num local seguro.'); } },
    { label: 'Verificar a biblioteca', kw: 'integridade problemas ficheiros', hint: 'Ação', run: async () => {
      toast('A verificar a biblioteca…');
      try { const r = await api('/integrity/check', jsonOpts('POST', {})); r.problems ? toast(`${plural(r.problems, 'problema encontrado', 'problemas encontrados')}. Veja os detalhes em Manutenção.`, true) : toast('Tudo em ordem: nenhum problema encontrado.'); } catch (e) { toast(e.message, true); }
    } },
    { label: 'Exportar referências (BibTeX)', kw: 'bib zotero bibliografia', hint: 'Ação', run: () => download('/api/export?format=bibtex') },
    { label: 'Exportar referências (RIS)', kw: 'ris endnote mendeley', hint: 'Ação', run: () => download('/api/export?format=ris') },
    { label: 'Exportar referências (folha de cálculo)', kw: 'csv excel', hint: 'Ação', run: () => download('/api/export?format=csv') },
    { label: 'Importar referências (BibTeX ou RIS)', kw: 'zotero mendeley endnote', hint: 'Página', run: () => go('/upload') },
    { label: 'Acessibilidade e leitura', kw: 'letra tamanho tema escuro dislexia', hint: 'Ação', run: () => openA11yDialog() },
    { label: 'Atalhos de teclado', hint: 'Ação', run: () => showShortcuts() },
    { label: 'Repetir o tutorial', hint: 'Ação', run: () => startTutorial(0) },
    { label: 'Pesquisa avançada', hint: 'Página', run: () => go('/search') },
  ];
  const seen = new Set();
  return [...pages, ...actions].filter((x) => { const k = norm(x.label); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Pontuação simples: começa por > contém > letras pela ordem. 0 = não corresponde. */
export function score(label, q) {
  const l = norm(label), n = norm(q).trim();
  if (!n) return 1;
  if (l.startsWith(n)) return 4;
  if (l.split(/\s+/).some((w) => w.startsWith(n))) return 3;
  if (l.includes(n)) return 2;
  let i = 0;
  for (const c of l) if (c === n[i]) i++;
  return i === n.length && n.length >= 2 ? 1 : 0;
}

function render() {
  list.innerHTML = items.length ? items.map((it, i) => `<li id="pal-${i}" role="option" aria-selected="${i === active}" class="${i === active ? 'on' : ''}" data-i="${i}">
      <span class="pal-l">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span><span class="pal-h">${esc(it.hint)}</span></li>`).join('')
    : '<li class="pal-none" role="presentation">Nada encontrado. Experimente outras palavras.</li>';
  input.setAttribute('aria-activedescendant', items.length ? `pal-${active}` : '');
  $('.on', list)?.scrollIntoView({ block: 'nearest' });
}

async function update() {
  const q = input.value;
  const base = staticItems().map((x) => ({ ...x, s: Math.max(score(x.label, q), x.kw ? score(x.kw, q) - 1 : 0) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, q.trim() ? 6 : 12);
  items = base;
  active = 0;
  render();
  const my = ++seq;
  if (q.trim().length >= 2) {
    try {
      const r = await api('/search?' + qs({ q: q.trim(), pageSize: 6, sort: 'relevance' }));
      if (my !== seq) return;
      const docs = r.results.map((d) => ({ label: d.title, sub: [d.nature, d.author, fmtDate(d.date)].filter(Boolean).join(' · '), hint: 'Documento', run: () => go('/doc/' + d.id, d.snippetPage ? { q: q.trim(), page: d.snippetPage } : { q: q.trim() }) }));
      items = [...base, ...docs];
      if (!items.length) items = [{ label: `Pesquisar «${q.trim()}» em toda a biblioteca`, hint: 'Pesquisa', run: () => go('/search', { q: q.trim() }) }];
      render();
    } catch { /* sem rede local: ficam só as páginas */ }
  } else if (q.trim()) {
    items.push({ label: `Pesquisar «${q.trim()}»`, hint: 'Pesquisa', run: () => go('/search', { q: q.trim() }) });
    render();
  }
}

function choose(i) {
  const it = items[i];
  if (!it) return;
  closeAnimated(dlg, '', () => it.run()); // depois de fechar, para a ação poder abrir a sua própria janela
}

export function openPalette() {
  if (!dlg) return;
  if (dlg.open) { closeAnimated(dlg); return; }
  if (document.querySelector('dialog[open]')) return; // não por cima de outra janela
  input.value = '';
  dlg.showModal();
  update();
  input.focus();
}

export function initPalette() {
  dlg = document.createElement('dialog');
  dlg.className = 'palette';
  dlg.setAttribute('aria-label', 'Ir para…');
  dlg.innerHTML = `<label class="sr" for="palIn">Ir para uma página, ação ou documento</label>
    <input id="palIn" type="text" role="combobox" aria-expanded="true" aria-controls="palList" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Ir para… (escreva uma página, ação ou o nome de um documento)">
    <ul id="palList" role="listbox" aria-label="Resultados"></ul>
    <p class="pal-foot"><kbd>↑</kbd> <kbd>↓</kbd> escolher · <kbd>Enter</kbd> abrir · <kbd>Esc</kbd> fechar</p>`;
  document.body.append(dlg);
  input = $('#palIn', dlg);
  list = $('#palList', dlg);
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(update, 160); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % Math.max(1, items.length); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % Math.max(1, items.length); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
  });
  list.addEventListener('click', (e) => { const li = e.target.closest('[data-i]'); if (li) choose(+li.dataset.i); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) closeAnimated(dlg); }); // clicar fora fecha
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeAnimated(dlg); }); // Esc
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  });
  $('#palBtn')?.addEventListener('click', openPalette);
}
