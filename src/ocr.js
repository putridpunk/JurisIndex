import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createWorker } from 'tesseract.js';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { cleanWords, textQuality } from './util.js';

const require = createRequire(import.meta.url);
export const OCR_LANGS = { por: 'Português', eng: 'Inglês', fra: 'Francês', spa: 'Espanhol' };
const DATA_ROOT = path.dirname(path.dirname(require.resolve('@tesseract.js-data/por/package.json')));
/** Descodificadores do leitor de PDF (JBIG2, JPEG 2000): sem esta pasta, as digitalizações em JBIG2, muito comuns nos tribunais, saem em branco. */
export const PDFJS_WASM = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'wasm').replace(/\\/g, '/') + '/'; // o leitor exige «/» no fim
const MIN_TEXT = 25; // páginas com menos caracteres do que isto são (re)lidas por OCR
const TARGET_WIDTH = 1800; // ~200 dpi numa página A4
const MAX_IMAGE_WIDTH = 3600;
const RETRY_BELOW = 72; // confiança (0-100) do Tesseract abaixo da qual a página é lida outra vez com mais resolução
const RETRY_WIDTH = 2800; // ~300 dpi numa página A4

const dataFile = (l) => path.join(DATA_ROOT, l, '4.0.0_best_int', `${l}.traineddata.gz`);
/** Idiomas realmente instalados (o instalador permite deixar de fora o francês e o espanhol). */
export function availableLangs() {
  const out = {};
  for (const [k, v] of Object.entries(OCR_LANGS)) if (fs.existsSync(dataFile(k))) out[k] = v;
  return out;
}

/** O tesseract.js espera todos os idiomas numa só pasta; juntamo-los (cópia pequena) numa pasta temporária. */
function langDir(langs) {
  const dir = path.join(os.tmpdir(), 'jurisindex-ocr', 'lang');
  fs.mkdirSync(dir, { recursive: true });
  for (const l of langs) {
    const dest = path.join(dir, `${l}.traineddata.gz`);
    if (!fs.existsSync(dest)) fs.copyFileSync(dataFile(l), dest);
  }
  return dir;
}

/** Cinzentos + esticar o contraste. Devolve a proporção de "tinta" (para detetar páginas em branco). */
function enhance(canvas) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) {
    const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0;
    d[i] = g;
    hist[g]++;
  }
  const total = w * h;
  const pct = (p) => { let a = 0; for (let v = 0; v < 256; v++) { a += hist[v]; if (a >= total * p) return v; } return 255; };
  const lo = pct(0.01), hi = Math.max(pct(0.6), lo + 1);
  const scale = 255 / (hi - lo);
  let ink = 0;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.max(0, Math.min(255, ((d[i] - lo) * scale) | 0));
    d[i] = d[i + 1] = d[i + 2] = v;
    if (v < 110) ink++;
  }
  ctx.putImageData(img, 0, 0);
  return { ink: ink / total, flat: hi - lo < 25 };
}

/** Estima a inclinação (graus) de uma página de texto pela projeção horizontal das linhas. */
export function skewAngle(canvas) {
  const sw = 500, sh = Math.max(1, Math.round((canvas.height * sw) / canvas.width));
  const small = createCanvas(sw, sh);
  small.getContext('2d').drawImage(canvas, 0, 0, sw, sh);
  const d = small.getContext('2d').getImageData(0, 0, sw, sh).data;
  const pts = [];
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (d[(y * sw + x) * 4] < 120) pts.push(x, y);
  if (pts.length < 400) return 0;
  const step = Math.max(1, Math.floor(pts.length / 2 / 40000));
  const score = (deg) => {
    const t = (deg * Math.PI) / 180, sin = Math.sin(t), cos = Math.cos(t);
    const rows = new Float64Array(sh * 3);
    for (let i = 0; i < pts.length; i += 2 * step) {
      const y = Math.round(pts[i] * sin + pts[i + 1] * cos) + sh;
      if (y >= 0 && y < rows.length) rows[y]++;
    }
    let s = 0;
    for (const v of rows) s += v * v;
    return s;
  };
  const base = score(0);
  let best = 0, bestScore = base;
  for (let a = -5; a <= 5; a += 0.5) { const sc = score(a); if (sc > bestScore) { bestScore = sc; best = a; } }
  for (let a = best - 0.4; a <= best + 0.4; a += 0.1) { const sc = score(a); if (sc > bestScore) { bestScore = sc; best = a; } }
  return bestScore > base * 1.02 && Math.abs(best) >= 0.4 ? best : 0;
}

function rotated(canvas, deg) {
  const out = createCanvas(canvas.width, canvas.height);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

/** Prepara uma página: contraste, deteta página em branco e endireita se estiver torta. Devolve null se for branca. */
export function prepare(canvas) {
  const { ink, flat } = enhance(canvas);
  if (flat || ink < 0.0015) return null;
  const a = skewAngle(canvas);
  return a ? rotated(canvas, a) : canvas;
}

const clean = (t) => t.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

/**
 * Faz OCR a um PDF (só às páginas sem texto) ou a uma imagem.
 * @param existing   texto atual por página (índice 0 = página 1)
 * @param langs      idiomas, por exemplo ['por','eng']
 * @param onProgress ({done,total}) a cada página lida
 * @param threads    quantas páginas do mesmo documento se leem ao mesmo tempo (cada uma com o seu leitor do Tesseract)
 */
export async function ocrFile(filePath, ext, existing, langs = ['por'], onProgress = () => {}, { redo = false, threads = 1 } = {}) {
  const have = availableLangs();
  const use = [...new Set(langs.filter((l) => have[l]))];
  if (!use.length) use.push('por');
  const make = () => createWorker(use.join('+'), 1, { langPath: langDir(use), cachePath: path.join(os.tmpdir(), 'jurisindex-ocr', 'cache'), gzip: true });
  const workers = [];
  try {
    const n = ext === 'pdf' ? Math.max(1, Math.min(16, Math.floor(threads))) : 1;
    workers.push(...(await Promise.all(Array.from({ length: n }, make))));
    const worker = workers[0];
    if (ext !== 'pdf') {
      onProgress({ done: 0, total: 1 });
      const img = await loadImage(await fsp.readFile(filePath));
      const k = Math.min(1, MAX_IMAGE_WIDTH / img.width);
      const canvas = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const ready = prepare(canvas);
      const text = ready ? clean((await worker.recognize(ready.toBuffer('image/png'))).data.text) : '';
      onProgress({ done: 1, total: 1 });
      return [redo && cleanWords(existing[0]).clean > cleanWords(text).clean ? existing[0] : text];
    }
    const task = getDocument({ data: new Uint8Array(await fsp.readFile(filePath)), useSystemFonts: false, disableFontFace: true, isEvalSupported: false, wasmUrl: PDFJS_WASM, verbosity: 0 });
    const pdf = await task.promise;
    try {
      const pages = Array.from({ length: pdf.numPages }, (_, i) => existing[i] || '');
      // numa revisão (redo) lêem-se outra vez as páginas fracas: sem texto, ou com muitas «palavras» que não o são
      const weak = (t) => t.length < MIN_TEXT || (redo && (t.length < 120 || textQuality(t) < 75));
      const todo = pages.map((t, i) => (weak(t) ? i : -1)).filter((i) => i >= 0);
      let done = 0;
      onProgress({ done, total: todo.length });
      const render = async (page, width) => {
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(4, width / base.width) });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, canvas, viewport }).promise;
        return prepare(canvas); // null = página em branco: não gasta tempo a lê-la
      };
      // as páginas são preparadas uma a uma, mas o reconhecimento (a parte lenta) corre em vários leitores ao mesmo tempo
      const readPage = async (w, page, i) => {
        const ready = await render(page, TARGET_WIDTH);
        if (ready) {
          const r = (await w.recognize(ready.toBuffer('image/png'))).data;
          let text = clean(r.text);
          // leitura pouco segura: tenta outra vez com mais resolução e fica com a que tiver mais palavras certas
          if (r.confidence < RETRY_BELOW && text.length >= MIN_TEXT) {
            const again = await render(page, RETRY_WIDTH);
            if (again) {
              const t2 = clean((await w.recognize(again.toBuffer('image/png'))).data.text);
              if (cleanWords(t2).clean > cleanWords(text).clean) text = t2;
            }
          }
          if (!redo || cleanWords(text).clean >= cleanWords(pages[i]).clean) pages[i] = text; // a revisão nunca piora uma página
        }
        page.cleanup();
        onProgress({ done: ++done, total: todo.length });
      };
      const free = [...workers], running = new Set();
      let failure = null;
      for (const i of todo) {
        while (!free.length && !failure) await Promise.race(running);
        if (failure) break;
        const w = free.pop();
        const page = await pdf.getPage(i + 1);
        const job = readPage(w, page, i).catch((e) => { failure = failure || e; }).finally(() => { running.delete(job); free.push(w); });
        running.add(job);
      }
      await Promise.all(running);
      if (failure) throw failure;
      return pages;
    } finally {
      await task.destroy();
    }
  } finally {
    await Promise.all(workers.map((w) => w.terminate()));
  }
}
