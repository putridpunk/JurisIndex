import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { FILES_DIR, TMP_DIR } from './db.js';
import { validateFile, FileError } from './extract.js';
import { extractPool } from './pool.js';
import { suggestMetadata } from './suggest.js';
import { enqueueOcr } from './jobs.js';
import { queueSignature, nearToText } from './near.js';

/** Etiqueta posta nos documentos importados em massa (pasta ou pasta vigiada) que são quase iguais a outro já guardado. */
export const NEAR_TAG = 'Quase duplicado';

export const sha256File = (p) =>
  new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(p).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });

export const rmFile = (p) => fsp.rm(p, { force: true }).catch(() => {});

/**
 * Coloca um ficheiro no armazenamento. Se já existir outro documento com exatamente o mesmo conteúdo, reutiliza essa
 * cópia (e deita fora a nova), para não gastar espaço duas vezes.
 */
export async function placeFile(src, sha, ext, { copy = false } = {}) {
  const existing = store.storedForHash(sha, ext);
  if (existing && fs.existsSync(path.join(FILES_DIR, existing))) {
    if (!copy) await rmFile(src);
    return { storedName: existing, reused: true };
  }
  const storedName = `${crypto.randomUUID()}.${ext}`;
  const dest = path.join(FILES_DIR, storedName);
  if (copy) await fsp.copyFile(src, dest);
  else await fsp.rename(src, dest);
  return { storedName, reused: false };
}
/** Um anexo herda do e-mail o que lhe falta: a data e a origem («Anexo do e-mail …»). */
export function inheritFromEmail(meta, parent) {
  if (!parent) return meta;
  return { ...meta, date: meta.date || parent.date || '', source: meta.source || `Anexo do e-mail «${String(parent.subject || '').slice(0, 120)}»` };
}
export const DATE_RE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/;

/** Uma trava por conteúdo: dois ficheiros iguais lidos ao mesmo tempo não se guardam duas vezes (o segundo espera pelo primeiro). */
const shaLocks = new Map();
async function lockSha(sha) {
  while (shaLocks.has(sha)) await shaLocks.get(sha);
  let open;
  shaLocks.set(sha, new Promise((r) => { open = r; }));
  return () => { shaLocks.delete(sha); open(); };
}

/** Valida o ficheiro, extrai o texto (numa worker thread) e sugere os metadados. */
export async function analyzeFile(filePath, fileName, onProgress) {
  const { ext, mime } = await validateFile(filePath, fileName);
  const sha = await sha256File(filePath);
  const x = await extractPool.run('extract', { path: filePath, ext }, onProgress);
  return { ext, mime, sha, ...x, suggestions: suggestMetadata(x.text, x.info, fileName) };
}

/**
 * Importa um ficheiro de imediato, com os metadados sugeridos (importação de pastas e pasta vigiada).
 * @param opts { copy, folderCategory, tag, ocr, cleanMeta }
 */
export async function importPath(filePath, fileName, rel, opts) {
  let release = () => {};
  try {
    const { ext, mime } = await validateFile(filePath, fileName);
    const sha = opts.sha || await sha256File(filePath);
    release = await lockSha(sha);
    const dup = store.findByHash(sha);
    if (dup) {
      if (!opts.copy) await rmFile(filePath);
      return { fileName, rel, status: 'duplicate', duplicateOf: dup };
    }

    const x = await extractPool.run('extract', { path: filePath, ext }, opts.onProgress);
    const s = inheritFromEmail(suggestMetadata(x.text, x.info, fileName), opts.parent);
    const parts = rel.split('/');
    const folder = parts.length > 1 ? parts[parts.length - 2] : '';
    // textos quase iguais a documentos já guardados: ficam assinalados com uma etiqueta e no resultado, para não passarem despercebidos
    const near = opts.parent ? [] : nearToText(x.text, { sha });
    const meta = opts.cleanMeta({
      ...s,
      title: s.title || fileName.replace(/\.[^.]+$/, ''),
      date: DATE_RE.test(s.date) ? s.date : '',
      tags: [...(opts.tag ? [opts.tag] : []), ...(opts.parent ? ['anexo'] : []), ...(near.length ? [NEAR_TAG] : [])],
      category: opts.folderCategory ? folder : '',
    });
    const { storedName, reused } = await placeFile(filePath, sha, ext, { copy: opts.copy });
    const dest = path.join(FILES_DIR, storedName);
    const wantOcr = x.needsOcr && opts.ocr;
    let id;
    try {
      const size = (await fsp.stat(dest)).size;
      id = store.createDocument(meta, { fileName, storedName, ext, mime, size, sha256: sha, paged: x.paged, savedBy: s.savedBy, fileCreated: s.fileCreated, ocrStatus: x.needsOcr ? (wantOcr ? 'pending' : 'needed') : '' }, x.pages);
    } catch (e) {
      if (!reused) await rmFile(dest);
      throw e;
    }
    if (wantOcr) enqueueOcr(id);
    queueSignature(id);
    // anexos de e-mails: cada um passa a documento separado, com os mesmos critérios da importação
    let attached = 0;
    for (const a of x.attachments || []) {
      const tmp = path.join(TMP_DIR, crypto.randomBytes(16).toString('hex'));
      await fsp.writeFile(tmp, a.buffer);
      const r = await importPath(tmp, a.name, `${rel} (anexo)/${a.name}`, { ...opts, sha: undefined, onProgress: undefined, copy: false, tag: opts.tag, parent: { subject: meta.title, date: meta.date } });
      if (r.status === 'imported') attached++;
    }
    return { fileName, rel, status: 'imported', id, title: meta.title, noText: x.text.length < 20, ocr: !!wantOcr, attachments: attached, near: near.map((n) => ({ id: n.id, title: n.title, similarity: n.similarity })) };
  } catch (e) {
    if (!opts.copy) await rmFile(filePath);
    if (!(e instanceof FileError)) console.error(e);
    return { fileName, rel, status: 'error', error: e instanceof FileError ? e.message : 'Não foi possível processar este ficheiro.' };
  } finally {
    release();
  }
}
