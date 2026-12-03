/* Núcleo partilhado: utilitários, API, diálogos e formatação. */
import { norm } from './norm.js';

export const view = document.getElementById('view');
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== false)).toString();
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** O router regista aqui a função que volta a desenhar a página atual. */
export const hooks = { refresh: () => {} };
export const refresh = () => hooks.refresh();

/* ---------- API ---------- */
export async function api(url, opts = {}) {
  let r;
  try {
    r = await fetch('/api' + url, opts);
  } catch {
    throw new Error('Não foi possível comunicar com a aplicação. Verifique se continua aberta e tente novamente.');
  }
  if (r.status === 204) return null;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'Ocorreu um problema inesperado. Tente novamente.');
  return data;
}
export const jsonOpts = (method, body) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

/* ---------- interface ---------- */
/** Aviso temporário. `opts.action = { label, run }` junta um botão (por exemplo, «Desfazer»); fica mais tempo no ecrã. */
export function toast(msg, err = false, opts = {}) {
  const t = document.createElement('div');
  t.className = 'toast' + (err ? ' err' : '');
  const span = document.createElement('span');
  span.textContent = msg;
  t.append(span);
  const close = () => { t.classList.add('out'); setTimeout(() => t.remove(), 220); };
  if (opts.action) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-btn'; b.textContent = opts.action.label;
    b.onclick = async () => { b.disabled = true; try { await opts.action.run(); } finally { close(); } };
    t.append(b);
  }
  $('#toasts').append(t);
  setTimeout(close, opts.action ? 10000 : err ? 8000 : 4500);
  return t;
}

/** Fecha uma janela com uma saída suave (sem animação, fecha logo). `after` corre já com a janela fechada. */
export function closeAnimated(d, value = '', after) {
  if (!d?.open) { after?.(); return; }
  if (d.classList.contains('closing')) return;
  const reduce = document.documentElement.dataset.motion === 'reduce';
  d.classList.add('closing');
  setTimeout(() => { d.classList.remove('closing'); d.close(value); after?.(); }, reduce ? 0 : 150);
}

/** Diálogo modal reutilizável. `fields` é HTML opcional; devolve os valores (objeto) ou null se cancelado. */
export function dialog({ title, text = '', fields = '', ok = 'Confirmar', danger = false, cancel = 'Cancelar', onOpen }) {
  return new Promise((resolve) => {
    const d = $('#dlg');
    d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${fields}
      <div class="row"><button class="btn" value="cancel" formnovalidate>${esc(cancel)}</button>
      ${ok ? `<button class="btn ${danger ? 'danger solid' : 'primary'}" value="ok">${esc(ok)}</button>` : ''}</div></form>`;
    d.onclose = () => {
      if (d.returnValue !== 'ok') return resolve(null);
      resolve(Object.fromEntries(new FormData($('form', d))));
    };
    d.returnValue = 'cancel';
    // enter e Esc passam pela saída animada (o fecho nativo seria instantâneo)
    $('form', d).addEventListener('submit', (e) => { e.preventDefault(); closeAnimated(d, e.submitter?.value || 'cancel'); });
    d.oncancel = (e) => { e.preventDefault(); closeAnimated(d, 'cancel'); };
    d.showModal();
    onOpen?.(d);
    ($('input,select,textarea', d) || $('.btn.primary,.btn.solid,.btn', d)).focus();
  });
}
export const confirmDlg = (title, text, ok = 'Confirmar', danger = true) => dialog({ title, text, ok, danger }).then((v) => v !== null);

/* ---------- formatação ---------- */
export const fmtSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB');
const MONTHS = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.'];
export function fmtDate(d) {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return [day && +day, m && MONTHS[+m - 1], y].filter(Boolean).join(' ');
}
export const fmtTs = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('pt-PT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
export const extBadge = (e) => `<span class="extbadge ${esc(e)}">${esc(e.toUpperCase())}</span>`;
export const short = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s);
/** Esqueleto de uma página a carregar: dá a forma do que vai aparecer (leitores de ecrã ouvem «A carregar…»). */
export const skeletonHtml = () => `<div class="skeleton" role="status"><span class="sr">A carregar…</span>
  <div class="sk sk-h" aria-hidden="true"></div><div class="sk sk-p" aria-hidden="true"></div>
  <div class="sk-grid" aria-hidden="true"><div class="sk sk-card"></div><div class="sk sk-card"></div><div class="sk sk-card"></div></div>
  <div aria-hidden="true" style="display:grid;gap:10px"><div class="sk sk-line"></div><div class="sk sk-line"></div><div class="sk sk-line"></div></div></div>`;
export const loading = (t = 'A carregar…') => (view.innerHTML = `<div class="loading"><span class="spin"></span>${t}</div>`);
export const kwChips = (list, key = 'keywordIs') => list.map((k) => `<a class="chip" href="#/library?${qs({ [key]: k })}">${esc(k)}</a>`).join('');
export const favMark = (d) => (d.favorite ? '<span class="fav" title="Favorito">★ Favorito</span>' : '');
export const ocrMark = (d) =>
  d.ocrStatus === 'pending' || d.ocrStatus === 'running' ? '<span class="tag-ocr">OCR em curso</span>'
  : d.ocrStatus === 'needed' || d.ocrStatus === 'failed' ? '<span class="tag-ocr warn">Sem texto pesquisável</span>'
  : d.ocrStatus === 'done' && d.ocrQuality >= 0 && d.ocrQuality < 70 ? '<span class="tag-ocr warn" title="Muitas palavras lidas por OCR parecem erradas">Leitura fraca</span>' : '';

export function download(url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
}

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export const go = (path, params = {}) => (location.hash = '#' + path + (qs(params) ? '?' + qs(params) : ''));
export const remember = (q) => { if (q) api('/history', jsonOpts('POST', { q })).catch(() => {}); };

/* ---------- definições do servidor (em cache) ---------- */
let settingsCache = null;
export async function getSettings(force) {
  if (!settingsCache || force) {
    settingsCache = await api('/settings');
    tagColors = settingsCache.tagColors || {};
  }
  return settingsCache;
}

/* ---------- etiquetas com cor (o texto da etiqueta está sempre visível: a cor é só um reforço) ---------- */
export const TAG_COLORS = { azul: 'Azul', verde: 'Verde', vermelho: 'Vermelho', laranja: 'Laranja', roxo: 'Roxo', cinza: 'Cinzento', castanho: 'Castanho', rosa: 'Rosa' };
let tagColors = {};
export const tagKey = (t) => norm(t).replace(/\s+/g, ' ').trim();
export const tagColorOf = (t) => tagColors[tagKey(t)] || '';
export const tagChip = (t) => `<a class="chip tag ${tagColorOf(t) ? 'c-' + tagColorOf(t) : ''}" href="#/library?${qs({ tagIs: t })}">${esc(t)}</a>`;

/* ---------- facetas (cache curta) ---------- */
let facetCache = null;
export async function getFacets(force) {
  if (!facetCache || force) facetCache = await api('/facets');
  return facetCache;
}
export const invalidate = () => (facetCache = null);
export const options = (list, sel, all) =>
  `<option value="">${all}</option>` +
  list.map((o) => `<option value="${esc(o.value)}" ${o.value.toLowerCase() === (sel || '').toLowerCase() ? 'selected' : ''}>${esc(o.value)} (${o.n})</option>`).join('');
