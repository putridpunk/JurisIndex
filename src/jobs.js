import path from 'node:path';
import * as store from './db.js';
import { FILES_DIR } from './db.js';
import { ocrPool, extractPool } from './pool.js';

/* ---------- fila de OCR (um documento de cada vez, em segundo plano) ---------- */
const queue = [];
let running = false;

export function enqueueOcr(id) {
  const row = store.getRow(id);
  if (!row || row.ext !== 'pdf' || queue.includes(id)) return false;
  store.setOcr(id, 'pending');
  queue.push(id);
  pump();
  return true;
}

async function pump() {
  if (running) return;
  running = true;
  try {
    while (queue.length) await runOcr(queue.shift());
  } finally {
    running = false;
  }
}

async function runOcr(id) {
  const row = store.getRow(id);
  if (!row || row.deleted_at) return;
  store.setOcr(id, 'running', 'a preparar');
  try {
    const existing = store.getPages(id);
    const { pages } = await ocrPool.run('ocr', { path: path.join(FILES_DIR, row.stored_name), existing }, (p) => store.setOcr(id, 'running', `${p.done} de ${p.total} páginas`));
    store.setPages(id, pages, { ocrStatus: 'done' });
  } catch (e) {
    console.error('OCR falhou para o documento', id, e.message);
    store.setOcr(id, 'failed', String(e.message).slice(0, 200));
  }
}

/** Retoma o OCR interrompido (ex.: a aplicação foi fechada a meio). */
export function resumeOcr() {
  store.pendingOcr().forEach(enqueueOcr);
}
export const ocrQueueLength = () => queue.length + (running ? 1 : 0);

/* ---------- reanálise de PDF (recupera os números de página em bibliotecas antigas) ---------- */
export const reextract = { running: false, done: 0, total: 0 };

export async function reextractAll() {
  if (reextract.running) return false;
  const rows = store.db.prepare("SELECT id, stored_name, ocr_status FROM documents WHERE ext = 'pdf' AND paged = 0 AND deleted_at = ''").all();
  Object.assign(reextract, { running: true, done: 0, total: rows.length });
  (async () => {
    for (const r of rows) {
      try {
        const x = await extractPool.run('extract', { path: path.join(FILES_DIR, r.stored_name), ext: 'pdf' });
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
