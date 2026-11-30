/* JurisIndex — frontend (módulos ES, sem dependências nem build) */
import { view, $, $$, esc, hooks, go, remember } from './core.js';
import dashboard from './views/dashboard.js';
import library from './views/library.js';
import searchView from './views/search.js';
import uploadView from './views/upload.js';
import docView from './views/doc.js';
import organizeView from './views/organize.js';
import collections from './views/collections.js';
import trash from './views/trash.js';
import duplicates from './views/duplicates.js';
import maintenance from './views/maintenance.js';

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
  [/^\/doc\/(\d+)$/, docView, '/library'],
];

let token = 0;
async function route() {
  const raw = location.hash.slice(1) || '/';
  const [path, query = ''] = raw.split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  const my = ++token;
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
    view.onclick = null;
    try {
      await fn({ params, args: m.slice(1), live: () => my === token });
    } catch (e) {
      if (my === token) view.innerHTML = `<div class="notice err">${esc(e.message)}</div><a class="btn" href="#/">Voltar ao painel</a>`;
    }
    if (my === token && !hooks.keepScroll) { window.scrollTo(0, 0); view.focus({ preventScroll: true }); }
    hooks.keepScroll = false;
    return;
  }
  view.innerHTML = '<div class="empty"><h2>Página não encontrada</h2><a class="btn primary" href="#/">Voltar ao painel</a></div>';
}

// refresh() redesenha a página atual sem saltar para o topo
hooks.refresh = () => { hooks.keepScroll = true; return route(); };
window.addEventListener('hashchange', route);
$('#topSearch').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#topQ').value.trim();
  remember(q);
  go('/search', { q });
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) { e.preventDefault(); $('#topQ').focus(); }
});

route();
