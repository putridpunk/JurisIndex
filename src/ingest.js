import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { FILES_DIR } from './db.js';
import { validateFile, FileError } from './extract.js';
import { extractPool } from './pool.js';
import { suggestMetadata } from './suggest.js';
import { enqueueOcr } from './jobs.js';

export const sha256File = (p) =>
  new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(p).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });

export const rmFile = (p) => fsp.rm(p, { force: true }).catch(() => {});
export const DATE_RE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;

/** Valida o ficheiro, extrai o texto (numa worker thread) e sugere os metadados. */
export async function analyzeFile(filePath, fileName) {
  const { ext, mime } = await validateFile(filePath, fileName);
  const sha = await sha256File(filePath);
  const x = await extractPool.run('extract', { path: filePath, ext });
  return { ext, mime, sha, ...x, suggestions: suggestMetadata(x.text, x.info, fileName) };
}

/**
 * Importa um ficheiro de imediato, com os metadados sugeridos (importação de pastas e pasta vigiada).
 * @param opts { copy, folderCategory, tag, ocr, cleanMeta }
 */
export async function importPath(filePath, fileName, rel, opts) {
  try {
    const { ext, mime } = await validateFile(filePath, fileName);
    const sha = await sha256File(filePath);
    const dup = store.findByHash(sha);
    if (dup) {
      if (!opts.copy) await rmFile(filePath);
      return { fileName, rel, status: 'duplicate', duplicateOf: dup };
    }

    const x = await extractPool.run('extract', { path: filePath, ext });
    const s = suggestMetadata(x.text, x.info, fileName);
    const parts = rel.split('/');
    const folder = parts.length > 1 ? parts[parts.length - 2] : '';
    const meta = opts.cleanMeta({
      ...s,
      title: s.title || fileName.replace(/\.[^.]+$/, ''),
      date: DATE_RE.test(s.date) ? s.date : '',
      tags: opts.tag ? [opts.tag] : [],
      category: opts.folderCategory ? folder : '',
    });
    const storedName = `${crypto.randomUUID()}.${ext}`;
    const dest = path.join(FILES_DIR, storedName);
    if (opts.copy) await fsp.copyFile(filePath, dest);
    else await fsp.rename(filePath, dest);
    const wantOcr = x.needsOcr && opts.ocr;
    let id;
    try {
      const size = (await fsp.stat(dest)).size;
      id = store.createDocument(meta, { fileName, storedName, ext, mime, size, sha256: sha, paged: x.paged, ocrStatus: x.needsOcr ? (wantOcr ? 'pending' : 'needed') : '' }, x.pages);
    } catch (e) {
      await rmFile(dest);
      throw e;
    }
    if (wantOcr) enqueueOcr(id);
    return { fileName, rel, status: 'imported', id, title: meta.title, noText: x.text.length < 20, ocr: !!wantOcr };
  } catch (e) {
    if (!opts.copy) await rmFile(filePath);
    if (!(e instanceof FileError)) console.error(e);
    return { fileName, rel, status: 'error', error: e instanceof FileError ? e.message : 'Não foi possível processar este ficheiro.' };
  }
}
