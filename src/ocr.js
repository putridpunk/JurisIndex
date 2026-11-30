import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCanvas } from '@napi-rs/canvas';
import { createWorker } from 'tesseract.js';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const require = createRequire(import.meta.url);
const LANG_DIR = path.join(path.dirname(require.resolve('@tesseract.js-data/por/package.json')), '4.0.0_best_int');
const MIN_TEXT = 25; // páginas com menos caracteres do que isto são (re)lidas por OCR
const TARGET_WIDTH = 1800; // ~200 dpi numa página A4

/**
 * Faz OCR às páginas de um PDF que não têm texto selecionável. Mantém o texto já existente nas restantes.
 * @param existing  texto atual por página (índice 0 = página 1)
 * @param onProgress ({done,total}) chamado a cada página lida
 */
export async function ocrPdf(filePath, existing, onProgress = () => {}) {
  const task = getDocument({ data: new Uint8Array(await fs.readFile(filePath)), useSystemFonts: false, disableFontFace: true, isEvalSupported: false, verbosity: 0 });
  const pdf = await task.promise;
  const pages = Array.from({ length: pdf.numPages }, (_, i) => existing[i] || '');
  const todo = pages.map((t, i) => (t.length < MIN_TEXT ? i : -1)).filter((i) => i >= 0);
  const worker = await createWorker('por', 1, { langPath: LANG_DIR, cachePath: path.join(os.tmpdir(), 'jurisindex-ocr'), gzip: true });
  try {
    let done = 0;
    onProgress({ done, total: todo.length });
    for (const i of todo) {
      const page = await pdf.getPage(i + 1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, TARGET_WIDTH / base.width) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, canvas, viewport }).promise;
      const { data } = await worker.recognize(canvas.toBuffer('image/png'));
      pages[i] = data.text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      page.cleanup();
      onProgress({ done: ++done, total: todo.length });
    }
  } finally {
    await worker.terminate();
    await task.destroy();
  }
  return pages;
}
