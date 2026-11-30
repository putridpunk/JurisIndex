import { ZipArchive } from 'archiver';
import yauzl from 'yauzl';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import * as store from './db.js';
import { DATA_DIR, FILES_DIR, DB_FILE, TMP_DIR, db } from './db.js';

const MAX_UNZIPPED = 200 * 1024 ** 3; // salvaguarda contra "zip bombs"

/** Gera um .zip com uma cópia consistente da base de dados e todos os ficheiros originais. */
export async function streamBackup(res) {
  const snap = path.join(TMP_DIR, `backup-${Date.now()}.db`);
  db.prepare('VACUUM INTO ?').run(snap);
  const total = db.prepare('SELECT count(*) n FROM documents').get().n;
  const archive = new ZipArchive({ zlib: { level: 1 } });
  const cleanup = () => fsp.rm(snap, { force: true }).catch(() => {});
  res.on('close', cleanup);
  archive.on('warning', (e) => e.code !== 'ENOENT' && console.error('backup:', e.message));
  archive.on('error', (e) => { console.error('backup:', e.message); res.destroy(e); });
  archive.pipe(res);
  archive.file(snap, { name: 'jurisindex.db' });
  archive.append(JSON.stringify({ app: 'JurisIndex', format: 2, createdAt: new Date().toISOString(), documents: total }, null, 2), { name: 'manifest.json' });
  archive.directory(FILES_DIR, 'files', { store: true }); // PDF/DOCX já vêm comprimidos
  await archive.finalize();
  store.setSetting('lastBackup', new Date().toISOString());
}

const openZip = (p) => new Promise((res, rej) => yauzl.open(p, { lazyEntries: true, autoClose: true }, (e, z) => (e ? rej(e) : res(z))));

async function extractZip(zipPath, dest) {
  const zip = await openZip(zipPath);
  let seenDb = false;
  let bytes = 0;
  await fsp.mkdir(path.join(dest, 'files'), { recursive: true });
  await new Promise((resolve, reject) => {
    zip.on('error', reject);
    zip.on('end', resolve);
    zip.on('entry', (e) => {
      const name = e.fileName;
      const ok = name === 'jurisindex.db' || name === 'manifest.json' || /^files\/[^/\\]+$/.test(name);
      if (/\/$/.test(name) || !ok) return zip.readEntry(); // ignora pastas e tudo o que não é nosso (evita "zip slip")
      bytes += e.uncompressedSize;
      if (bytes > MAX_UNZIPPED) return reject(new Error('Ficheiro demasiado grande.'));
      if (name === 'jurisindex.db') seenDb = true;
      zip.openReadStream(e, (err, rs) => {
        if (err) return reject(err);
        pipeline(rs, fs.createWriteStream(path.join(dest, name))).then(() => zip.readEntry(), reject);
      });
    });
    zip.readEntry();
  });
  if (!seenDb) throw new Error('Este ficheiro não é uma cópia de segurança do JurisIndex.');
}

/** Valida a cópia e substitui a biblioteca atual (a anterior fica guardada numa pasta à parte). */
export async function restoreBackup(zipPath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const stage = path.join(DATA_DIR, `_restauro-${stamp}`);
  const keep = path.join(DATA_DIR, `_antes-do-restauro-${stamp}`);
  try {
    await extractZip(zipPath, stage);
    let n, missing = 0;
    const probe = new DatabaseSync(path.join(stage, 'jurisindex.db'), { readOnly: true });
    try {
      n = probe.prepare('SELECT count(*) n FROM documents').get().n;
      for (const r of probe.prepare('SELECT stored_name FROM documents').all()) if (!fs.existsSync(path.join(stage, 'files', r.stored_name))) missing++;
    } catch {
      throw new Error('A base de dados da cópia de segurança está danificada ou é de outra aplicação.');
    } finally {
      probe.close();
    }

    store.closeDb();
    let swapped = false;
    try {
      await fsp.mkdir(keep, { recursive: true });
      for (const f of ['jurisindex.db', 'jurisindex.db-wal', 'jurisindex.db-shm']) {
        if (fs.existsSync(path.join(DATA_DIR, f))) await fsp.rename(path.join(DATA_DIR, f), path.join(keep, f));
      }
      await fsp.rename(FILES_DIR, path.join(keep, 'files'));
      swapped = true;
      await fsp.rename(path.join(stage, 'jurisindex.db'), DB_FILE);
      await fsp.rename(path.join(stage, 'files'), FILES_DIR);
    } catch (e) {
      if (swapped) { // tenta repor a biblioteca anterior
        await fsp.rm(DB_FILE, { force: true }).catch(() => {});
        await fsp.rm(FILES_DIR, { recursive: true, force: true }).catch(() => {});
        for (const f of ['jurisindex.db', 'jurisindex.db-wal', 'jurisindex.db-shm']) await fsp.rename(path.join(keep, f), path.join(DATA_DIR, f)).catch(() => {});
        await fsp.rename(path.join(keep, 'files'), FILES_DIR).catch(() => {});
      }
      throw e;
    } finally {
      store.init();
    }
    return { documents: n, missingFiles: missing, previousLibrary: keep };
  } finally {
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}
