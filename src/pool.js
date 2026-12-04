import { Worker } from 'node:worker_threads';
import os from 'node:os';
import { FileError } from './extract.js';

const WORKER_FILE = new URL('./worker.js', import.meta.url);
// limites por thread: um ficheiro enorme ou corrompido não pode deitar abaixo o servidor
const LIMITS = { maxOldGenerationSizeMb: 3072, maxYoungGenerationSizeMb: 128 };

/** Conjunto pequeno de worker threads com fila de tarefas, limites de memória e tempo. */
class Pool {
  constructor(size, { timeoutMs = 0 } = {}) {
    this.size = size;
    this.timeoutMs = timeoutMs;
    this.slots = [];
    this.queue = [];
    this.seq = 0;
  }

  run(type, payload, onProgress) {
    return new Promise((resolve, reject) => {
      this.queue.push({ id: ++this.seq, type, payload, onProgress, resolve, reject });
      this.#pump();
    });
  }

  /** Termina todas as threads (usado ao desligar e nos testes). */
  async close() {
    await Promise.all(this.slots.map((s) => s.worker.terminate()));
    this.slots = [];
  }

  #spawn() {
    const slot = { worker: new Worker(WORKER_FILE, { resourceLimits: LIMITS }), task: null, timer: null };
    slot.worker.unref();
    slot.worker.on('message', (m) => {
      const t = slot.task;
      if (!t || m.id !== t.id) return;
      if (m.type === 'progress') return t.onProgress?.(m.progress);
      clearTimeout(slot.timer);
      slot.task = null;
      m.type === 'done' ? t.resolve(m.result) : t.reject(m.fileError ? new FileError(m.message) : new Error(m.message));
      this.#pump();
    });
    const die = (err) => {
      clearTimeout(slot.timer);
      const t = slot.task;
      this.slots = this.slots.filter((s) => s !== slot);
      slot.task = null;
      const oom = err?.code === 'ERR_WORKER_OUT_OF_MEMORY';
      t?.reject(oom ? new FileError('O ficheiro é demasiado pesado para ser processado (memória esgotada).')
        : err instanceof Error ? err : new Error('O processamento do ficheiro foi interrompido.'));
      this.#pump();
    };
    slot.worker.on('error', die);
    slot.worker.on('exit', (code) => code !== 0 && die());
    slot.die = die;
    this.slots.push(slot);
    return slot;
  }

  #pump() {
    while (this.queue.length) {
      const slot = this.slots.find((s) => !s.task) || (this.slots.length < this.size ? this.#spawn() : null);
      if (!slot) return;
      const t = this.queue.shift();
      slot.task = t;
      if (this.timeoutMs) {
        slot.timer = setTimeout(() => {
          slot.worker.terminate();
          slot.die(new FileError('O ficheiro demorou demasiado tempo a processar e foi interrompido.'));
        }, this.timeoutMs);
      }
      slot.worker.postMessage({ id: t.id, type: t.type, payload: t.payload });
    }
  }
}

const cpus = Math.max(1, os.cpus().length - 1);
export const extractPool = new Pool(Math.min(2, cpus), { timeoutMs: 10 * 60_000 }); // leitura de ficheiros ao importar
// OCR (lento, sem limite de tempo): não bloqueia as importações. O reconhecimento do Tesseract usa uma só thread, por isso
// o que acelera é ler várias páginas ao mesmo tempo. A variável JURIS_OCR_THREADS fixa o total (para testes e para quem quiser).
// Cada leitor extra gasta cerca de 250 MB: o total também fica limitado pela memória (uma thread por cada 3 GB).
const OCR_BUDGET = Number(process.env.JURIS_OCR_THREADS)
  || Math.max(1, Math.min(8, Math.floor(os.cpus().length / 4), Math.floor(os.totalmem() / 3e9)));
const OCR_DOCS = OCR_BUDGET >= 2 ? 2 : 1;                         // documentos em simultâneo
export const OCR_THREADS_PER_DOC = Math.max(1, Math.floor(OCR_BUDGET / OCR_DOCS)); // páginas em simultâneo em cada documento
export const ocrPool = new Pool(OCR_DOCS);

export const closePools = () => Promise.all([extractPool.close(), ocrPool.close()]);
