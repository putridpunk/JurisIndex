/**
 * Digitalização direta a partir de um scanner (Windows, através do WIA).
 * Cada chamada digitaliza uma página; as páginas juntam-se depois num só PDF, que segue o fluxo normal (OCR incluído).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scan.ps1');
export class ScanError extends Error {}

/** Substituível nos testes (não há scanner na máquina de testes). */
export const scanner = {
  /** Digitaliza uma página para `outFile`. Devolve {cancelled:true} se o utilizador cancelar. */
  scanPage(outFile) {
    if (process.platform !== 'win32') return Promise.reject(new ScanError('A digitalização direta só está disponível no Windows. Digitalize noutro programa e adicione o ficheiro.'));
    return new Promise((resolve, reject) => {
      const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Out', outFile], { windowsHide: true, stdio: 'ignore' });
      const timer = setTimeout(() => { p.kill(); reject(new ScanError('A digitalização demorou demasiado tempo.')); }, 10 * 60_000);
      p.on('error', () => reject(new ScanError('Não foi possível iniciar a digitalização.')));
      p.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0 && fs.existsSync(outFile)) return resolve({ cancelled: false });
        if (code === 2) return resolve({ cancelled: true });
        reject(new ScanError(code === 3 ? 'Não foi encontrado nenhum scanner ligado e instalado neste computador.' : 'Não foi possível digitalizar. Confirme que o scanner está ligado e tente de novo.'));
      });
    });
  },
};

/** Junta imagens (por ordem) num PDF; reduz-as para JPEG para o ficheiro não ficar enorme. */
export async function buildPdf(imagePaths, outPath) {
  const doc = new PDFDocument({ autoFirstPage: false, margin: 0 });
  const stream = fs.createWriteStream(outPath);
  doc.pipe(stream);
  for (const p of imagePaths) {
    const img = await loadImage(await fsp.readFile(p));
    const k = Math.min(1, 3000 / Math.max(img.width, img.height));
    const c = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const w = 595; // largura A4 em pontos; a altura segue a proporção da página digitalizada
    const h = Math.round((w * c.height) / c.width);
    doc.addPage({ size: [w, h], margin: 0 });
    doc.image(c.toBuffer('image/jpeg', 80), 0, 0, { width: w, height: h });
  }
  doc.end();
  await new Promise((res, rej) => { stream.on('finish', res); stream.on('error', rej); });
}
