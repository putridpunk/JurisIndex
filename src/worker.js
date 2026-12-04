/* Corre dentro de uma worker thread: tarefas pesadas (leitura de ficheiros e OCR) fora do servidor web. */
import { parentPort } from 'node:worker_threads';
import { extractText, FileError } from './extract.js';

parentPort.on('message', async ({ id, type, payload }) => {
  const send = (m) => parentPort.postMessage({ id, ...m });
  try {
    if (type === 'extract') {
      // o progresso (página X de Y) segue no máximo de 150 em 150 ms, mais a primeira e a última página
      let last = 0;
      const onProgress = (p) => {
        const now = Date.now();
        if (now - last >= 150 || p.done === 1 || p.done === p.total) { last = now; send({ type: 'progress', progress: p }); }
      };
      send({ type: 'done', result: await extractText(payload.path, payload.ext, onProgress) });
    } else if (type === 'ocr') {
      const { ocrFile } = await import('./ocr.js'); // carregado só quando necessário
      const pages = await ocrFile(payload.path, payload.ext, payload.existing, payload.langs, (p) => send({ type: 'progress', progress: p }), { redo: !!payload.redo, threads: payload.threads || 1 });
      send({ type: 'done', result: { pages } });
    } else {
      throw new Error('Tarefa desconhecida: ' + type);
    }
  } catch (e) {
    send({ type: 'error', message: e.message || String(e), fileError: e instanceof FileError });
  }
});
