/* Corre dentro de uma worker thread: tarefas pesadas (leitura de ficheiros e OCR) fora do servidor web. */
import { parentPort } from 'node:worker_threads';
import { extractText, FileError } from './extract.js';

parentPort.on('message', async ({ id, type, payload }) => {
  const send = (m) => parentPort.postMessage({ id, ...m });
  try {
    if (type === 'extract') {
      send({ type: 'done', result: await extractText(payload.path, payload.ext) });
    } else if (type === 'ocr') {
      const { ocrPdf } = await import('./ocr.js'); // carregado só quando necessário
      const pages = await ocrPdf(payload.path, payload.existing, (p) => send({ type: 'progress', progress: p }));
      send({ type: 'done', result: { pages } });
    } else {
      throw new Error('Tarefa desconhecida: ' + type);
    }
  } catch (e) {
    send({ type: 'error', message: e.message || String(e), fileError: e instanceof FileError });
  }
});
