import { Worker } from 'node:worker_threads';
import os from 'node:os';
import { FileError } from './extract.js';

const WORKER_FILE = new URL('./worker.js', import.meta.url);

/** Conjunto pequeno de worker threads com fila de tarefas. */
class Pool {
  constructor(size) {
    this.size = size;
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
    const slot = { worker: new Worker(WORKER_FILE), task: null };
    slot.worker.unref();
    slot.worker.on('message', (m) => {
      const t = slot.task;
      if (!t || m.id !== t.id) return;
      if (m.type === 'progress') return t.onProgress?.(m.progress);
      slot.task = null;
      m.type === 'done' ? t.resolve(m.result) : t.reject(m.fileError ? new FileError(m.message) : new Error(m.message));
      this.#pump();
    });
    const die = (err) => {
      const t = slot.task;
      this.slots = this.slots.filter((s) => s !== slot);
      slot.task = null;
      t?.reject(err instanceof Error ? err : new Error('O processamento do ficheiro foi interrompido.'));
      this.#pump();
    };
    slot.worker.on('error', die);
    slot.worker.on('exit', (code) => code !== 0 && die());
    this.slots.push(slot);
    return slot;
  }

  #pump() {
    while (this.queue.length) {
      const slot = this.slots.find((s) => !s.task) || (this.slots.length < this.size ? this.#spawn() : null);
      if (!slot) return;
      const t = this.queue.shift();
      slot.task = t;
      slot.worker.postMessage({ id: t.id, type: t.type, payload: t.payload });
    }
  }
}

const cpus = Math.max(1, os.cpus().length - 1);
export const extractPool = new Pool(Math.min(2, cpus)); // leitura de ficheiros ao importar
export const ocrPool = new Pool(1); // OCR (lento) não bloqueia as importações

export const closePools = () => Promise.all([extractPool.close(), ocrPool.close()]);
