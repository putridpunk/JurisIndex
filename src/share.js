import { ZipArchive } from 'archiver';
import yauzl from 'yauzl';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import * as store from './db.js';
import { FILES_DIR, TMP_DIR } from './db.js';
import { validateFile, FileError } from './extract.js';
import { extractPool } from './pool.js';
import { sha256File, rmFile } from './ingest.js';

const MAX_PACKAGE_BYTES = 50 * 1024 ** 3;
const MAX_PAGES_JSON = 30 * 1024 * 1024; // acima disto não leva o texto no pacote (é lido de novo na importação)

/** Pacote partilhável (.jurisindex = zip): documentos originais + fichas + notas + excertos + texto já lido (OCR incluído). */
export async function exportPackage(res, ids, { name = 'Documentos', includeNotes = true } = {}) {
  const archive = new ZipArchive({ zlib: { level: 1 } });
  archive.on('error', (e) => { console.error('pacote:', e.message); res.destroy(e); });
  archive.pipe(res);
  const docs = [];
  let n = 0;
  for (const id of ids) {
    const row = store.getRow(id);
    if (!row || row.deleted_at) continue;
    const d = store.getDocument(id);
    const pages = store.getPages(id);
    const ref = `d${++n}`;
    docs.push({
      ref, title: d.title, author: d.author, nature: d.nature, description: d.description, date: d.date, source: d.source, category: d.category,
      keywords: d.keywords, tags: d.tags, fileName: d.fileName, ext: d.ext, mime: d.mime, paged: d.paged, ocr: d.ocrStatus === 'done',
      notes: includeNotes ? d.notes : '',
      annotations: includeNotes ? store.listAnnotations(id).map(({ kind, page, quote, note }) => ({ kind, page, quote, note })) : [],
      pages: pages.reduce((s, p) => s + p.length, 0) <= MAX_PAGES_JSON ? pages : null,
    });
    archive.file(path.join(FILES_DIR, row.stored_name), { name: `files/${ref}.${row.ext}`, store: true });
  }
  archive.append(JSON.stringify({ app: 'JurisIndex', kind: 'package', format: 1, createdAt: new Date().toISOString(), name, documents: docs }), { name: 'manifest.json' });
  await archive.finalize();
  return docs.length;
}

const openZip = (p) => new Promise((res, rej) => yauzl.open(p, { lazyEntries: true, autoClose: true }, (e, z) => (e ? rej(e) : res(z))));

async function extractPackage(zipPath, dest) {
  const zip = await openZip(zipPath);
  let bytes = 0;
  await fsp.mkdir(path.join(dest, 'files'), { recursive: true });
  await new Promise((resolve, reject) => {
    zip.on('error', reject);
    zip.on('end', resolve);
    zip.on('entry', (e) => {
      const ok = e.fileName === 'manifest.json' || /^files\/d\d+\.[a-z0-9]{2,5}$/.test(e.fileName);
      if (!ok) return zip.readEntry(); // ignora o que não é nosso (evita "zip slip")
      bytes += e.uncompressedSize;
      if (bytes > MAX_PACKAGE_BYTES) return reject(new Error('Pacote demasiado grande.'));
      zip.openReadStream(e, (err, rs) => (err ? reject(err) : pipeline(rs, fs.createWriteStream(path.join(dest, e.fileName))).then(() => zip.readEntry(), reject)));
    });
    zip.readEntry();
  });
}

/** Importa um pacote: ignora documentos que a biblioteca já tem (mesmo ficheiro) e junta os novos a uma coleção. */
export async function importPackage(zipPath, { cleanMeta, collectionName } = {}) {
  const stage = path.join(TMP_DIR, `pkg-${crypto.randomUUID()}`);
  const out = { imported: 0, skipped: 0, errors: [], collection: null };
  try {
    try { await extractPackage(zipPath, stage); } catch { throw new FileError('Este ficheiro não é um pacote de partilha do JurisIndex (ou está corrompido).'); }
    let manifest;
    try { manifest = JSON.parse(await fsp.readFile(path.join(stage, 'manifest.json'), 'utf8')); } catch { /* abaixo */ }
    if (manifest?.app !== 'JurisIndex' || manifest.kind !== 'package' || !Array.isArray(manifest.documents)) throw new FileError('Este ficheiro não é um pacote de partilha do JurisIndex.');

    const ids = [];
    for (const d of manifest.documents.slice(0, 5000)) {
      const src = path.join(stage, 'files', `${String(d.ref)}.${String(d.ext)}`);
      try {
        if (!/^d\d+$/.test(String(d.ref)) || !fs.existsSync(src)) throw new FileError('Falta o ficheiro no pacote.');
        const fileName = String(d.fileName || `${d.ref}.${d.ext}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_');
        const { ext, mime } = await validateFile(src, fileName.endsWith('.' + d.ext) ? fileName : `${fileName}.${d.ext}`);
        const sha = await sha256File(src);
        const dup = store.findByHash(sha);
        if (dup) { out.skipped++; ids.push(dup.id); continue; }
        const meta = cleanMeta({ ...d, date: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(d.date) ? d.date : '' });
        let pages = Array.isArray(d.pages) && d.pages.every((p) => typeof p === 'string') ? d.pages : null;
        let paged = !!d.paged, needsOcr = false;
        if (!pages) {
          const x = await extractPool.run('extract', { path: src, ext });
          pages = x.pages; paged = x.paged; needsOcr = x.needsOcr;
        }
        const storedName = `${crypto.randomUUID()}.${ext}`;
        await fsp.rename(src, path.join(FILES_DIR, storedName));
        const size = (await fsp.stat(path.join(FILES_DIR, storedName))).size;
        let id;
        try {
          id = store.createDocument(meta, { fileName, storedName, ext, mime, size, sha256: sha, paged, ocrStatus: d.ocr ? 'done' : needsOcr ? 'needed' : '' }, pages);
        } catch (e) { await rmFile(path.join(FILES_DIR, storedName)); throw e; }
        if (d.notes) store.setNotes(id, String(d.notes));
        for (const a of Array.isArray(d.annotations) ? d.annotations.slice(0, 500) : []) { try { store.addAnnotation(id, a); } catch { /* ignora anotações inválidas */ } }
        out.imported++;
        ids.push(id);
      } catch (e) {
        out.errors.push({ title: String(d.title || d.fileName || d.ref), error: e instanceof FileError ? e.message : 'Não foi possível importar este documento.' });
      }
    }
    if (ids.length) {
      const base = String(collectionName || manifest.name || 'Pacote importado').trim().slice(0, 100) || 'Pacote importado';
      let cid = store.listCollections().find((c) => c.name.toLowerCase() === base.toLowerCase())?.id;
      if (!cid) cid = store.createCollection(base, 'Importado de um pacote de partilha.');
      store.addToCollection(cid, ids);
      out.collection = { id: cid, name: base };
    }
    return out;
  } finally {
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}
