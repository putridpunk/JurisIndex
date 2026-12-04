/* JurisIndex — frontend (módulos ES, sem dependências nem build) */
import { view, $, $$, esc, hooks, go, remember, api, getSettings, confirmDlg, jsonOpts, skeletonHtml } from './core.js';
import { initA11y, openA11yDialog } from './a11y.js';
import { initShortcuts, keysOn } from './shortcuts.js';
import { initPalette } from './palette.js';
import dashboard from './views/dashboard.js';
import library from './views/library.js';
import searchView from './views/search.js';
import uploadView, { readDrop, receiveDrop } from './views/upload.js';
import docView from './views/doc.js';
import organizeView from './views/organize.js';
import collections from './views/collections.js';
import trash from './views/trash.js';
import duplicates from './views/duplicates.js';
import maintenance from './views/maintenance.js';
import excerpts from './views/excerpts.js';
import articles from './views/articles.js';
import review from './views/review.js';
import bibliography from './views/bibliography.js';
import diagnostics from './views/diagnostics.js';
import help from './views/help.js';
import deadlines from './views/deadlines.js';
import timeline from './views/timeline.js';
import compare from './views/compare.js';
import clauses from './views/clauses.js';
import citationMap from './views/map.js';
import decisions from './views/decisions.js';
import audiencia from './views/audiencia.js';
import processo from './views/processo.js';
import { startTutorial } from './tutorial.js';
import { updateInfo } from './updatecheck.js';

initA11y();

/* Arrastar ficheiros ou pastas para qualquer ponto da janela: aparece um aviso e, ao largar, abre-se «Adicionar documento». */
{
  const veil = document.createElement('div');
  veil.className = 'dropveil';
  veil.setAttribute('aria-hidden', 'true');
  veil.innerHTML = '<div class="dropveil-box"><strong>Largue aqui para adicionar</strong><span>Ficheiros ou pastas inteiras</span></div>';
  document.body.append(veil);
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const hide = () => { depth = 0; veil.classList.remove('on'); };
  document.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; veil.classList.add('on'); });
  document.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  document.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) veil.classList.remove('on'); });
  document.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); // sem isto a janela abriria o ficheiro em vez de o adicionar
    const payload = readDrop(e.dataTransfer);
    hide();
    receiveDrop(payload);
  });
  window.addEventListener('blur', hide);
}

const routes = [
  [/^\/?$/, dashboard, '/'],
  [/^\/library$/, library, '/library'],
  [/^\/search$/, searchView, '/search'],
  [/^\/upload$/, uploadView, '/upload'],
  [/^\/organizar$/, organizeView, '/organizar'],
  [/^\/colecoes$/, collections, '/colecoes'],
  [/^\/lixeira$/, trash, '/lixeira'],
  [/^\/duplicados$/, duplicates, '/manutencao'],
  [/^\/manutencao$/, maintenance, '/manutencao'],
  [/^\/diagnostico$/, diagnostics, '/manutencao'],
  [/^\/excertos$/, excerpts, '/excertos'],
  [/^\/artigos$/, articles, '/artigos'],
  [/^\/rever$/, review, '/library'],
  [/^\/bibliografia$/, bibliography, '/library'],
  [/^\/ajuda$/, help, '/ajuda'],
  [/^\/prazos$/, deadlines, '/prazos'],
  [/^\/cronologia$/, timeline, '/colecoes'],
  [/^\/comparar$/, compare, '/library'],
  [/^\/clausulas$/, clauses, '/clausulas'],
  [/^\/mapa$/, citationMap, '/mapa'],
  [/^\/decisoes$/, decisions, '/decisoes'],
  [/^\/audiencia$/, audiencia, '/colecoes'],
  [/^\/processo$/, processo, '/library'],
  [/^\/doc\/(\d+)$/, docView, '/library'],
];

let token = 0;
let lastPath = '';
let shownPath = '';
// barra de progresso: só aparece se a página demorar mais de ~150 ms (não pisca em páginas rápidas)
const bar = $('#progress');
let barTimer = 0, barDone = 0, skelTimer = 0;
const progress = {
  start() { clearTimeout(barDone); clearTimeout(barTimer); barTimer = setTimeout(() => { bar.classList.add('on'); bar.style.width = '72%'; }, 150); },
  end() { clearTimeout(barTimer); if (!bar.classList.contains('on')) return; bar.style.width = '100%'; barDone = setTimeout(() => { bar.classList.remove('on'); bar.style.width = '0'; }, 300); },
};
async function route() {
  const raw = location.hash.slice(1) || '/';
  const [path, query = ''] = raw.split('?');
  if (path !== lastPath) document.body.classList.remove('focus-read', 'aud-full'); // a leitura focada só vale para o documento aberto
  lastPath = path;
  const params = Object.fromEntries(new URLSearchParams(query));
  const my = ++token;
  const newPage = path !== shownPath;
  progress.start();
  clearTimeout(skelTimer);
  view.setAttribute('aria-busy', 'true');
  // se os dados demorarem, mostra a «forma» da página em vez de deixar a anterior parada
  if (newPage) skelTimer = setTimeout(() => { if (my === token) view.innerHTML = skeletonHtml(); }, 220);
  for (const [re, fn, nav] of routes) {
    const m = re.exec(path);
    if (!m) continue;
    const active = path === '/library' && params.favorite ? '/favorites' : path === '/library' && params.collection ? '/colecoes' : nav;
    $$('[data-nav]').forEach((a) => {
      const on = a.dataset.nav === active;
      a.classList.toggle('active', on);
      on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    });
    $('#topQ').value = path === '/search' ? params.q || '' : '';
    view.onclick = null; view.ondblclick = null;
    try {
      await fn({ params, args: m.slice(1), live: () => my === token });
    } catch (e) {
      if (my === token) view.innerHTML = `<div class="notice err">${esc(e.message)}</div><a class="btn" href="#/">Voltar ao painel</a>`;
    }
    if (my === token) {
      clearTimeout(skelTimer);
      progress.end();
      view.removeAttribute('aria-busy');
      shownPath = path;
      if (newPage) { view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter'); } // anima só ao mudar de página, não ao atualizar
    }
    if (my === token && !hooks.keepScroll) { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); view.focus({ preventScroll: true }); }
    hooks.keepScroll = false;
    return;
  }
  clearTimeout(skelTimer); progress.end(); view.removeAttribute('aria-busy');
  view.innerHTML = '<div class="empty"><h2>Página não encontrada</h2><a class="btn primary" href="#/">Voltar ao painel</a></div>';
}

// refresh() redesenha a página atual sem saltar para o topo
// os itens com data-vt (linhas, cartões) deslizam para o novo sítio em vez de saltarem
const tagMoving = () => $$('[data-vt]').forEach((el) => { el.style.viewTransitionName = 'vt-' + el.dataset.vt.replace(/[^a-z0-9_-]/gi, '_'); });
hooks.refresh = () => {
  hooks.keepScroll = true;
  if (!document.startViewTransition || document.documentElement.dataset.motion === 'reduce') return route();
  tagMoving();
  const t = document.startViewTransition(async () => { await route(); tagMoving(); });
  return t.updateCallbackDone.catch(() => {});
};
window.addEventListener('hashchange', route);
$('#topSearch').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#topQ').value.trim();
  remember(q);
  go('/search', { q });
});
initShortcuts();
initPalette();
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && keysOn() && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); $('#topQ').focus(); }
});

$('#a11yBtn').onclick = openA11yDialog;
$('#a11yTop').onclick = openA11yDialog;

// sinal de vida da página (a aplicação fecha-se quando se fecha a janela)
setInterval(() => fetch('/api/ping').catch(() => {}), 20_000);

getSettings().then((s) => {
  // na primeira utilização o tutorial abre sozinho (pode ser saltado e repetido em «Ajuda e tutorial»)
  if (!s.tutorialDone) startTutorial(0);
  updateInfo(); // se a verificação de versões estiver ligada, pergunta logo ao abrir
}).catch(() => {});

// as definições (por exemplo, as cores das etiquetas) carregam-se antes de desenhar a primeira página
getSettings().catch(() => {}).finally(() => route());
