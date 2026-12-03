/* Painel de carregamento: balança da justiça animada, barra de progresso e dicas que deslizam de lado. */
import { esc } from './core.js';

export const TIPS = [
  'Use aspas na pesquisa para encontrar uma expressão exata, por exemplo “cláusula penal”.',
  'Pode arrastar uma pasta inteira para a zona de carregamento: o nome de cada subpasta pode servir de categoria.',
  'Os campos marcados «Sugerido — confirme» foram adivinhados pela aplicação a partir do texto. Confirme-os antes de guardar.',
  'Faça cópias de segurança em «Manutenção» e guarde-as fora deste computador.',
  'Um documento apagado fica 30 dias na Lixeira e pode ser recuperado.',
  'Se um PDF for uma digitalização, use «Tornar pesquisável (OCR)» na ficha para poder pesquisar o texto.',
  'Em «Prazos», a calculadora conta dias úteis, feriados e férias judiciais. Confirme sempre com a lei.',
  'Realce uma passagem num PDF e ela fica guardada como excerto, com a página e a citação certas.',
  'Junte os documentos de um processo numa coleção e use «Preparar audiência» para os ter numa só página.',
  'Os e-mails (.eml e .msg) são lidos com os anexos, que passam a documentos separados.',
  'Quando um texto é quase igual a outro já guardado, a aplicação avisa com a etiqueta «Quase duplicado».',
  'Prima a tecla / em qualquer página para ir direto à caixa de pesquisa.',
  'O «Mapa de citações» mostra quais os documentos que citam quais, e os diplomas mais citados.',
  'Tudo fica só neste computador: os documentos não são enviados para a internet.',
  'Se um ficheiro não for lido, experimente abri-lo noutro programa e guardá-lo de novo.',
];

const SCALE_SVG = `<svg class="lp-scale" viewBox="0 0 120 92" role="img" aria-label="Balança da justiça em movimento" xmlns="http://www.w3.org/2000/svg">
  <ellipse cx="60" cy="86" rx="26" ry="4" fill="currentColor" opacity=".18"/>
  <path d="M44 84h32l-4-6H48z" fill="currentColor"/>
  <rect x="57" y="22" width="6" height="56" rx="2" fill="currentColor"/>
  <circle cx="60" cy="18" r="5" fill="var(--gold)"/>
  <g class="lp-beam">
    <rect x="14" y="20" width="92" height="4" rx="2" fill="currentColor"/>
    <circle cx="14" cy="22" r="2.6" fill="var(--gold)"/><circle cx="106" cy="22" r="2.6" fill="var(--gold)"/>
    <g class="lp-pan lp-pan-l"><path d="M14 24L5 52M14 24L23 52" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M2 52h26a13 6 0 0 1-26 0z" fill="var(--gold)"/></g>
    <g class="lp-pan lp-pan-r"><path d="M106 24L97 52M106 24L115 52" stroke="currentColor" stroke-width="1.2" fill="none"/><path d="M94 52h26a13 6 0 0 1-26 0z" fill="var(--gold)"/></g>
  </g>
</svg>`;

/**
 * Cria o painel e devolve controlos para o atualizar.
 * opts: { title, total (nº de itens; 0 = progresso desconhecido), cancel (função, opcional), tips (lista, opcional) }
 */
export function loadPanel({ title = 'A processar…', total = 0, cancel = null, tips = TIPS } = {}) {
  const el = document.createElement('section');
  el.className = 'card loadpanel';
  el.setAttribute('aria-label', title);
  el.innerHTML = `${SCALE_SVG}
    <h2 class="lp-title">${esc(title)}</h2>
    <p class="lp-status" aria-live="polite">A preparar…</p>
    <div class="lp-bar" role="progressbar" aria-label="Progresso" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="lp-fill"></div></div>
    <p class="lp-count"><span class="lp-pct">0 %</span><span class="lp-n"></span></p>
    <div class="lp-tips" aria-label="Dicas"><div class="lp-viewport"></div>
      <div class="lp-tipbar"><span class="lp-tipn" aria-hidden="true"></span>
        <button type="button" class="btn sm lp-prev" aria-label="Dica anterior">‹</button>
        <button type="button" class="btn sm lp-pause" aria-pressed="false">Pausar dicas</button>
        <button type="button" class="btn sm lp-next" aria-label="Dica seguinte">›</button></div></div>
    ${cancel ? '<div class="actions"><button type="button" class="btn lp-parar">Cancelar o que falta</button></div>' : ''}`;
  const $q = (s) => el.querySelector(s);
  const bar = $q('.lp-bar'), fill = $q('.lp-fill');

  // dicas: uma de cada vez, a entrar pela direita e a sair pela esquerda; pausam com o rato, o foco ou o botão
  let idx = Math.floor(Math.random() * tips.length), paused = false, hover = false, timer = 0;
  const view = $q('.lp-viewport');
  const show = (to, dir = 1) => {
    const old = view.querySelector('.lp-tip:not(.out)');
    idx = (to + tips.length) % tips.length;
    const n = document.createElement('p');
    n.className = 'lp-tip ' + (old ? (dir > 0 ? 'in-r' : 'in-l') : '');
    n.textContent = tips[idx];
    view.append(n);
    if (old) { old.classList.add('out', dir > 0 ? 'out-l' : 'out-r'); setTimeout(() => old.remove(), 700); }
    $q('.lp-tipn').textContent = `Dica ${idx + 1} de ${tips.length}`;
  };
  const arm = () => { clearInterval(timer); timer = setInterval(() => { if (!paused && !hover) show(idx + 1); }, 6000); };
  show(idx); arm();
  $q('.lp-next').onclick = () => { show(idx + 1); arm(); };
  $q('.lp-prev').onclick = () => { show(idx - 1, -1); arm(); };
  $q('.lp-pause').onclick = (e) => { paused = !paused; e.currentTarget.setAttribute('aria-pressed', String(paused)); e.currentTarget.textContent = paused ? 'Retomar dicas' : 'Pausar dicas'; el.classList.toggle('lp-paused', paused); };
  const tipsBox = $q('.lp-tips');
  tipsBox.addEventListener('mouseenter', () => (hover = true));
  tipsBox.addEventListener('mouseleave', () => (hover = false));
  tipsBox.addEventListener('focusin', () => (hover = true));
  tipsBox.addEventListener('focusout', () => (hover = false));
  if ($q('.lp-parar')) $q('.lp-parar').onclick = (e) => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'A cancelar…'; cancel(); };

  const api = {
    el,
    /** fraction: 0..1 (ou null = desconhecido); status: frase curta; done/count: contadores; working: há trabalho em curso (listras animadas) */
    set({ fraction = null, status, done, count, working = true } = {}) {
      if (status != null) $q('.lp-status').textContent = status;
      const known = fraction != null;
      bar.classList.toggle('indeterminate', !known);
      fill.classList.toggle('working', !!working);
      if (known) {
        const p = Math.max(0, Math.min(1, fraction));
        fill.style.width = (p * 100).toFixed(1) + '%';
        bar.setAttribute('aria-valuenow', String(Math.round(p * 100)));
        $q('.lp-pct').textContent = Math.round(p * 100) + ' %';
      } else {
        bar.removeAttribute('aria-valuenow');
        $q('.lp-pct').textContent = '';
      }
      if (done != null && count != null) $q('.lp-n').textContent = `${done} de ${count}`;
    },
    /** termina: pára as animações e as dicas */
    stop() { clearInterval(timer); el.classList.add('lp-done'); fill.classList.remove('working'); },
    remove() { clearInterval(timer); el.remove(); },
  };
  api.set({ fraction: total ? 0 : null, count: total || undefined, done: total ? 0 : undefined });
  return api;
}

/**
 * Envia um formulário e vai dando o progresso do envio (bytes). Devolve o JSON da resposta.
 * onProgress(0..1) só descreve o envio; depois do envio o servidor ainda lê o ficheiro (onSent é chamado nesse momento).
 */
export function uploadForm(url, formData, { onProgress, onSent, signal, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api' + url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.responseType = 'text';
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.upload.onload = () => { onProgress?.(1); onSent?.(); };
    x.onerror = () => reject(new Error('Não foi possível comunicar com a aplicação. Verifique se continua aberta e tente novamente.'));
    x.onabort = () => reject(new Error('Cancelado.'));
    x.onload = () => {
      let data = {};
      try { data = JSON.parse(x.responseText || '{}'); } catch { /* resposta sem JSON */ }
      if (x.status >= 200 && x.status < 300) resolve(data);
      else reject(new Error(data.error || 'Ocorreu um problema inesperado. Tente novamente.'));
    };
    signal?.addEventListener('abort', () => x.abort());
    x.send(formData);
  });
}

/** Identificador aleatório para acompanhar a leitura de um ficheiro no servidor (cabeçalho x-progress-id). */
export const newProgressId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Pergunta ao servidor, de 0,4 em 0,4 s, em que página vai a leitura. Devolve a função que pára a consulta. */
export function watchProgress(id, onChange) {
  let on = true;
  const tick = async () => {
    if (!on) return;
    try {
      const p = await (await fetch('/api/uploads/progress/' + id)).json();
      if (on && p && p.total) onChange(p);
    } catch { /* sem rede por instantes: tenta outra vez */ }
  };
  const timer = setInterval(tick, 400);
  return () => { on = false; clearInterval(timer); };
}
