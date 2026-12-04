/* Acessibilidade: tamanho do texto, tipos de letra (incl. dislexia), temas, espaçamento e leitura em voz alta. */
import { $, $$, dialog, toast, closeAnimated, getSettings } from './core.js';

const KEY = 'jurisindex.a11y';
export const DEFAULTS = { scale: 1, font: 'default', theme: 'light', lh: 'normal', ls: 'normal', ws: 'normal', width: 'wide', tap: 'normal', links: 'default', focus: 'default', motion: 'default', keys: 'on', rate: 1 };
const ATTRS = { font: 'font', theme: 'theme', lh: 'lh', ls: 'ls', ws: 'ws', width: 'width', tap: 'tap', links: 'links', focus: 'focus', motion: 'motion' };
const NEUTRAL = new Set(['default', 'light', 'normal', 'wide']);

let prefs = { ...DEFAULTS };

/** O tema «auto» segue a definição de cores do sistema (claro ou escuro). */
const effTheme = (t) => (t === 'auto' ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t);
// uma mudança de cores do sistema só reaplica o tema; não grava (não deve apagar escolhas feitas noutro separador)
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (prefs.theme === 'auto') applyPrefs(prefs, { persist: false }); });
// escolhas feitas noutro separador passam a valer já neste
window.addEventListener('storage', (e) => {
  if (e.key !== KEY || !e.newValue) return;
  try { applyPrefs(JSON.parse(e.newValue), { persist: false }); } catch { /* valor inválido */ }
});

/** Guarda também na biblioteca: assim as escolhas mantêm-se mesmo que a janela perca os dados do seu armazenamento local. */
let saveTimer = 0;
function saveRemote() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushRemote, 250);
}
function flushRemote() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ a11y: prefs }), keepalive: true }).catch(() => {});
}
window.addEventListener('pagehide', () => { if (saveTimer) flushRemote(); });

export function loadPrefs() {
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* sem preferências guardadas */ }
  if (stored) return { ...DEFAULTS, ...stored };
  // primeira utilização: respeita as preferências do sistema operativo
  const mq = (q) => window.matchMedia?.(q).matches;
  return { ...DEFAULTS, theme: mq('(prefers-contrast: more)') ? 'contrast' : 'auto', motion: mq('(prefers-reduced-motion: reduce)') ? 'reduce' : 'default' };
}

export function applyPrefs(p = prefs, { persist = true } = {}) {
  prefs = { ...DEFAULTS, ...p };
  const root = document.documentElement;
  root.style.setProperty('--scale', String(prefs.scale));
  for (const [k, attr] of Object.entries(ATTRS)) {
    const v = k === 'theme' ? effTheme(prefs.theme) : prefs[k];
    // "wide" é o valor normal da largura, mas é "wide" no espaçamento (lh/ls/ws), por isso tratamos cada um
    const neutral = k === 'width' ? v === 'wide' : k === 'lh' || k === 'ls' || k === 'ws' ? v === 'normal' : NEUTRAL.has(v);
    neutral ? root.removeAttribute(`data-${attr}`) : root.setAttribute(`data-${attr}`, v);
  }
  if (persist) {
    try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* armazenamento indisponível */ }
    saveRemote();
  }
  window.dispatchEvent(new CustomEvent('a11y-change'));
}
export const getPrefs = () => ({ ...prefs });
/* Mudar de cores: uma onda circular parte do sítio onde se carregou e cobre a página. */
let origin = { x: innerWidth / 2, y: 0 };
document.addEventListener('pointerdown', (e) => { origin = { x: e.clientX, y: e.clientY }; }, true);
function withWave(change) {
  const root = document.documentElement;
  if (!document.startViewTransition || root.dataset.motion === 'reduce' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return change();
  const { x, y } = origin;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.classList.add('theming');
  const t = document.startViewTransition(change);
  t.ready.then(() => root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] }, { duration: 700, easing: 'cubic-bezier(.25,.8,.25,1)', pseudoElement: '::view-transition-new(root)' })).catch(() => {});
  t.finished.finally(() => root.classList.remove('theming'));
}
export const setPref = (patch) => {
  if ('theme' in patch && patch.theme !== prefs.theme) withWave(() => applyPrefs({ ...prefs, ...patch }));
  else applyPrefs({ ...prefs, ...patch });
};

/** Parâmetros que fazem a pré-visualização (documentos Word, texto, etc.) respeitar as mesmas preferências. */
export function a11yQuery() {
  const ff = { atk: 'atk', dys: 'dys', lex: 'lex' }[prefs.font] || '';
  const lh = { wide: 1.9, wider: 2.2 }[prefs.lh] || '';
  const ls = { wide: 0.04, wider: 0.08 }[prefs.ls] || '';
  const ws = { wide: 0.16, wider: 0.32 }[prefs.ws] || '';
  const th = ['dark', 'contrast', 'sepia'].includes(effTheme(prefs.theme)) ? effTheme(prefs.theme) : '';
  return Object.entries({ fs: prefs.scale !== 1 ? prefs.scale : '', ff, lh, ls, ws, th }).filter(([, v]) => v !== '').map(([k, v]) => `${k}=${v}`).join('&');
}

/* ---------- leitura em voz alta ---------- */
export const ttsAvailable = () => 'speechSynthesis' in window;
export function stopSpeaking() { if (ttsAvailable()) speechSynthesis.cancel(); }
export function speak(text) {
  if (!ttsAvailable()) return toast('Este computador não tem leitura em voz alta.', true);
  stopSpeaking();
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => /^pt[-_]PT/i.test(v.lang)) || voices.find((v) => /^pt/i.test(v.lang));
  // frases curtas: evita que alguns browsers cortem leituras longas
  const parts = String(text).replace(/\s+/g, ' ').match(/[^.!?;:\n]{1,180}[.!?;:]?\s*/g) || [];
  for (const part of parts) {
    if (!part.trim()) continue;
    const u = new SpeechSynthesisUtterance(part);
    u.lang = voice?.lang || 'pt-PT';
    if (voice) u.voice = voice;
    u.rate = prefs.rate;
    speechSynthesis.speak(u);
  }
}
export const readPage = () => speak(($('#view')?.innerText || '').slice(0, 20000));

/* ---------- painel ---------- */
const opt = (name, value, label, cur, style = '') =>
  `<label class="opt"><input type="radio" name="${name}" value="${value}" ${String(cur) === String(value) ? 'checked' : ''}><span style="${style}">${label}</span></label>`;

const FONTS = [
  ['default', 'Padrão (Inter)', ''], ['atk', 'Alta legibilidade', "font-family:'Atkinson Hyperlegible',sans-serif"],
  ['dys', 'Dislexia (OpenDyslexic)', "font-family:'OpenDyslexic',sans-serif"], ['lex', 'Leitura fácil (Lexend)', "font-family:'Lexend',sans-serif"],
  ['serif', 'Com serifas (Lora)', "font-family:'Lora',serif"],
];

export async function openA11yDialog() {
  const p = getPrefs();
  const radios = (name, items) => `<div class="opts" role="radiogroup">${items.map(([v, l, st]) => opt(name, v, l, p[name], st)).join('')}</div>`;
  const fields = `<div class="a11y">
    <h3>Tamanho do texto</h3>
    <div class="sizeRow"><button type="button" class="btn" id="a_dec">Diminuir texto</button><button type="button" class="btn" id="a_inc">Aumentar texto</button>
      <output id="a_out" for="a_range">${Math.round(p.scale * 100)}%</output><button type="button" class="btn sm" id="a_reset_size">Tamanho normal</button></div>
    <input type="range" id="a_range" min="0.85" max="2.2" step="0.05" value="${p.scale}" aria-label="Tamanho do texto" style="margin-top:10px">
    <h3>Tipo de letra</h3>${radios('font', FONTS)}
    <h3>Cores</h3>${radios('theme', [['auto', 'Automático (segue o Windows)'], ['light', 'Claro'], ['sepia', 'Papel creme (menos brilho)'], ['dark', 'Escuro'], ['contrast', 'Alto contraste (preto e amarelo)']])}
    <h3>Espaço entre linhas</h3>${radios('lh', [['normal', 'Normal'], ['wide', 'Amplo'], ['wider', 'Muito amplo']])}
    <h3>Espaço entre letras</h3>${radios('ls', [['normal', 'Normal'], ['wide', 'Amplo'], ['wider', 'Muito amplo']])}
    <h3>Espaço entre palavras</h3>${radios('ws', [['normal', 'Normal'], ['wide', 'Amplo'], ['wider', 'Muito amplo']])}
    <h3>Largura do texto</h3>${radios('width', [['wide', 'Larga (predefinida)'], ['narrow', 'Estreita (linhas mais curtas)']])}
    <h3>Botões e ligações</h3>${radios('tap', [['normal', 'Botões normais'], ['large', 'Botões maiores']])}
    ${radios('links', [['default', 'Ligações normais'], ['underline', 'Sublinhar sempre as ligações']])}
    ${radios('focus', [['default', 'Realce de teclado normal'], ['strong', 'Realce de teclado forte']])}
    ${radios('motion', [['default', 'Animações normais'], ['reduce', 'Reduzir animações']])}
    <h3>Atalhos de teclado</h3>${radios('keys', [['on', 'Atalhos de uma tecla ligados (g, n, f, ? e /)'], ['off', 'Atalhos de uma tecla desligados']])}
    ${ttsAvailable() ? `<h3>Leitura em voz alta</h3><div class="sizeRow"><button type="button" class="btn" id="a_read">Ler esta página</button><button type="button" class="btn" id="a_stop">Parar a leitura</button>
      <label for="a_rate" class="lbl" style="margin-left:6px">Velocidade</label>
      <select id="a_rate" style="width:auto">${[[0.7, 'Lenta'], [0.85, 'Um pouco lenta'], [1, 'Normal'], [1.2, 'Rápida'], [1.5, 'Muito rápida']].map(([v, l]) => `<option value="${v}" ${v === p.rate ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` : ''}
    <p class="hint" style="margin-top:16px">As alterações aplicam-se de imediato e ficam guardadas neste computador. Atalhos: Ctrl + Alt + Mais / Menos para o tamanho do texto.</p>
    <p><button type="button" class="btn" id="a_reset">Repor todas as predefinições</button></p></div>`;

  const d = $('#dlg');
  d.classList.add('wide');
  // clicar fora da caixa guarda (as alterações já estão aplicadas) e fecha-a
  let downOutside = false;
  const outside = (e) => { const r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
  const onDown = (e) => { downOutside = outside(e); };
  const onClick = (e) => {
    if (!downOutside || !outside(e)) return;
    flushRemote();
    toast('Preferências guardadas.');
    closeAnimated(d, 'cancel');
  };
  d.addEventListener('pointerdown', onDown);
  d.addEventListener('click', onClick);
  const done = dialog({ title: 'Acessibilidade e leitura', ok: '', cancel: 'Fechar', fields, onOpen: bind });
  await done;
  d.removeEventListener('pointerdown', onDown);
  d.removeEventListener('click', onClick);
  d.classList.remove('wide');
  stopSpeaking();
}

function bind(d) {
  const out = $('#a_out', d), range = $('#a_range', d);
  const setScale = (v) => {
    const s = Math.min(2.2, Math.max(0.85, Math.round(v * 20) / 20));
    setPref({ scale: s });
    range.value = s;
    out.textContent = Math.round(s * 100) + '%';
  };
  range.oninput = () => setScale(+range.value);
  $('#a_dec', d).onclick = () => setScale(getPrefs().scale - 0.1);
  $('#a_inc', d).onclick = () => setScale(getPrefs().scale + 0.1);
  $('#a_reset_size', d).onclick = () => setScale(1);
  $$('input[type=radio]', d).forEach((r) => (r.onchange = () => setPref({ [r.name]: r.value })));
  const rate = $('#a_rate', d);
  if (rate) rate.onchange = () => setPref({ rate: +rate.value });
  $('#a_read', d)?.addEventListener('click', readPage);
  $('#a_stop', d)?.addEventListener('click', stopSpeaking);
  $('#a_reset', d).onclick = () => {
    applyPrefs(DEFAULTS);
    $$('input[type=radio]', d).forEach((r) => (r.checked = String(getPrefs()[r.name]) === r.value));
    setScale(1);
    toast('Preferências repostas.');
  };
}

export function initA11y() {
  const hadLocal = !!localStorage.getItem(KEY);
  applyPrefs(loadPrefs(), { persist: false });
  // a cópia guardada na biblioteca prevalece (sobrevive a tudo); se ainda não existir, envia-se a local
  getSettings().then((s) => {
    if (s.a11y && Object.keys(s.a11y).length) {
      applyPrefs(s.a11y, { persist: false });
      try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* sem armazenamento local */ }
    } else if (hadLocal) saveRemote();
  }).catch(() => {});
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.altKey && (e.key === '+' || e.key === '=' || e.key === '-')) {
      e.preventDefault();
      setPref({ scale: Math.min(2.2, Math.max(0.85, getPrefs().scale + (e.key === '-' ? -0.1 : 0.1))) });
    }
  });
}
