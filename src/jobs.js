import path from 'node:path';
import * as store from './db.js';
import { FILES_DIR } from './db.js';
import { ocrPool, extractPool, OCR_THREADS_PER_DOC } from './pool.js';
import { IMAGE_EXTS } from './extract.js';
import { availableLangs } from './ocr.js';

/* ---------- fila de OCR (em segundo plano; vários documentos em paralelo se o computador permitir) ---------- */
const queue = [];
const langsFor = new Map();
let active = 0;

export function getOcrLangs() {
  try {
    const l = JSON.parse(store.getSetting('ocrLangs') || '["por"]');
    const ok = l.filter((x) => availableLangs()[x]);
    return ok.length ? ok : ['por'];
  } catch {
    return ['por'];
  }
}

const redoIds = new Set(); // documentos já lidos por OCR cuja leitura se quer rever (só as páginas fracas)
export function enqueueOcr(id, langs, { redo = false } = {}) {
  const row = store.getRow(id);
  if (!row || !(row.ext === 'pdf' || IMAGE_EXTS.includes(row.ext)) || queue.includes(id)) return false;
  if (langs?.length) langsFor.set(id, langs);
  if (redo) redoIds.add(id);
  store.setOcr(id, 'pending');
  queue.push(id);
  pump();
  return true;
}

function pump() {
  while (active < ocrPool.size && queue.length) {
    const id = queue.shift();
    active++;
    runOcr(id).finally(() => { active--; pump(); });
  }
}

async function runOcr(id) {
  const row = store.getRow(id);
  if (!row || row.deleted_at) return;
  store.setOcr(id, 'running', 'a preparar');
  try {
    const existing = store.getPages(id);
    const langs = langsFor.get(id) || getOcrLangs();
    const { pages } = await ocrPool.run('ocr', { path: path.join(FILES_DIR, row.stored_name), ext: row.ext, existing, langs, redo: redoIds.has(id), threads: OCR_THREADS_PER_DOC }, (p) =>
      store.setOcr(id, 'running', `${p.done} de ${p.total} ${p.total === 1 ? 'página' : 'páginas'}`));
    store.setPages(id, pages, { ocrStatus: 'done', paged: row.ext === 'pdf' });
  } catch (e) {
    console.error('OCR falhou para o documento', id, e.message);
    store.setOcr(id, redoIds.has(id) ? 'done' : 'failed', redoIds.has(id) ? '' : String(e.message).slice(0, 200)); // uma revisão que falha deixa o texto que já havia
  } finally {
    langsFor.delete(id);
    redoIds.delete(id);
  }
}

/** Retoma o OCR interrompido (ex.: a aplicação foi fechada a meio). */
export function resumeOcr() {
  store.pendingOcr().forEach((id) => enqueueOcr(id));
}
export const ocrQueueLength = () => queue.length + active;

/* ---------- reanálise de PDF (números de página de bibliotecas antigas e leitura por colunas) ---------- */
export const reextract = { running: false, done: 0, total: 0 };

export async function reextractAll() {
  if (reextract.running) return false;
  const rows = store.db.prepare("SELECT id, stored_name, ocr_status, text_len FROM documents WHERE ext = 'pdf' AND deleted_at = '' AND ocr_status NOT IN ('done','pending','running')").all(); // o texto vindo de OCR não se refaz
  Object.assign(reextract, { running: true, done: 0, total: rows.length });
  (async () => {
    for (const r of rows) {
      try {
        const x = await extractPool.run('extract', { path: path.join(FILES_DIR, r.stored_name), ext: 'pdf' });
        if (x.text.length < 20 && r.text_len >= 20) continue; // não troca texto bom por nada
        store.setPages(r.id, x.pages, { ocrStatus: r.ocr_status });
      } catch (e) {
        console.error('Reanálise falhou para', r.id, e.message);
      }
      reextract.done++;
    }
    reextract.running = false;
  })();
  return true;
}

/* ---------- tarefas de fundo: artigos/termos de bibliotecas anteriores e manutenção periódica ---------- */
export function startBackground() {
  const step = () => {
    try {
      if (store.backfillDerived(10) > 0) return setTimeout(step, 50).unref();
    } catch (e) {
      console.error('Cálculo em segundo plano falhou:', e.message);
    }
  };
  setTimeout(step, 3000).unref();
  const weekly = () => {
    const last = store.getSetting('lastMaintenance');
    if (!last || Date.now() - new Date(last) > 7 * 864e5) {
      try { store.maintain(); } catch (e) { console.error('Manutenção falhou:', e.message); }
    }
  };
  // verificação da integridade, uma vez por semana (se não estiver desligada): o resultado aparece no painel
  const integrity = async () => {
    if (store.getSetting('autoIntegrityOff') === '1') return;
    let last = null;
    try { last = JSON.parse(store.getSetting('lastIntegrity') || 'null'); } catch { /* sem registo */ }
    if (last && Date.now() - new Date(last.at) < 7 * 864e5) return;
    try {
      const { checkIntegrity } = await import('./integrity.js'); // importação tardia: evita um ciclo entre módulos
      const r = await checkIntegrity({ deep: false });
      console.error(`Verificação semanal da biblioteca: ${r.problems} problema(s).`);
    } catch (e) { console.error('Verificação da integridade falhou:', e.message); }
  };
  setTimeout(integrity, 120_000).unref();
  setInterval(integrity, 12 * 3600_000).unref();
  setTimeout(weekly, 60_000).unref();
  setInterval(weekly, 12 * 3600_000).unref();
}
