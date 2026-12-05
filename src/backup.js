import { ZipArchive } from 'archiver';
import yauzl from 'yauzl';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import * as store from './db.js';
import { DATA_DIR, FILES_DIR, DB_FILE, TMP_DIR, db } from './db.js';
import { mergeLibrary, beginMerge, endMerge } from './merge.js';

const MAX_UNZIPPED = 200 * 1024 ** 3; // salvaguarda contra "zip bombs"
const stampOf = () => new Date().toISOString().replace(/[:.]/g, '-');

/* ======================= cópia completa (.zip) ======================= */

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

/**
 * Valida a cópia e substitui a biblioteca atual (a anterior fica guardada numa pasta à parte).
 * `moveFiles`: a pasta de ficheiros é movida (cópia extraída de um zip) em vez de copiada (pasta de cópia incremental).
 */
async function installLibrary({ dbSrc, filesSrc, moveFiles, stamp }) {
  const keep = path.join(DATA_DIR, `_antes-do-restauro-${stamp}`);
  let n, missing = 0;
  const probe = new DatabaseSync(dbSrc, { readOnly: true });
  try {
    n = probe.prepare('SELECT count(*) n FROM documents').get().n;
    for (const r of probe.prepare('SELECT stored_name FROM documents').all()) if (!fs.existsSync(path.join(filesSrc, r.stored_name))) missing++;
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
    if (moveFiles) {
      await fsp.rename(dbSrc, DB_FILE);
      await fsp.rename(filesSrc, FILES_DIR);
    } else {
      await fsp.copyFile(dbSrc, DB_FILE);
      await fsp.mkdir(FILES_DIR, { recursive: true });
      for (const f of await fsp.readdir(filesSrc)) if (!f.endsWith('.part')) await fsp.copyFile(path.join(filesSrc, f), path.join(FILES_DIR, f));
    }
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
}

export async function restoreBackup(zipPath) {
  const stamp = stampOf();
  const stage = path.join(DATA_DIR, `_restauro-${stamp}`);
  try {
    await extractZip(zipPath, stage);
    return await installLibrary({ dbSrc: path.join(stage, 'jurisindex.db'), filesSrc: path.join(stage, 'files'), moveFiles: true, stamp });
  } finally {
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

/** Junta à biblioteca atual o que falta de uma cópia .zip (não substitui nada). */
export async function mergeFromZip(zipPath, { cleanMeta }) {
  beginMerge();
  const stage = path.join(DATA_DIR, `_juntar-${stampOf()}`);
  try {
    await extractZip(zipPath, stage);
    return await mergeLibrary({ dbSrc: path.join(stage, 'jurisindex.db'), filesSrc: path.join(stage, 'files'), cleanMeta });
  } finally {
    endMerge();
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

/* ======================= cópia incremental para uma pasta ======================= */
const KEEP_SNAPSHOTS = 7;
let running = false;

function checkDest(destRaw) {
  const raw = String(destRaw ?? '').trim();
  if (!raw || !path.isAbsolute(raw)) throw new Error('Indique o caminho completo da pasta de destino (por exemplo D:\\Copias\\JurisIndex).');
  const dest = path.resolve(raw);
  const rel = path.relative(DATA_DIR, dest);
  if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel))) throw new Error('A pasta de destino não pode ser a pasta de dados da aplicação nem estar dentro dela.');
  return dest;
}

/**
 * Copia para `destRaw` só o que mudou desde a última vez (ficheiros novos) e guarda um instantâneo da base de dados
 * (os últimos 7). Verifica o resultado no fim.
 */
export async function incrementalBackup(destRaw) {
  if (running) throw new Error('Já está a decorrer uma cópia de segurança.');
  running = true;
  const t0 = Date.now();
  try {
    const dest = checkDest(destRaw);
    await fsp.mkdir(path.join(dest, 'files'), { recursive: true });
    await fsp.mkdir(path.join(dest, 'db'), { recursive: true });

    // 1) instantâneo consistente da base de dados
    const snap = path.join(dest, 'db', `jurisindex-${stampOf()}.db`);
    db.prepare('VACUUM INTO ?').run(snap);

    // 2) ficheiros referenciados por esse instantâneo que ainda não estão no destino (ou mudaram)
    const probe = new DatabaseSync(snap, { readOnly: true });
    let rows;
    try {
      if (probe.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('O instantâneo da base de dados falhou a verificação.');
      rows = probe.prepare('SELECT stored_name, size FROM documents').all();
    } finally {
      probe.close();
    }
    const sizeAt = (p) => { try { return fs.statSync(p).size; } catch { return -1; } };
    const todo = rows.filter((r) => sizeAt(path.join(dest, 'files', r.stored_name)) !== r.size);
    const need = todo.reduce((n, r) => n + r.size, 0);
    if (fs.statfsSync) {
      const st = fs.statfsSync(dest);
      if (st.bavail * st.bsize < need * 1.05 + 50 * 1024 * 1024) {
        await fsp.rm(snap, { force: true });
        throw new Error('Não há espaço livre suficiente na pasta de destino.');
      }
    }
    let copied = 0, bytes = 0, missingSource = 0;
    for (const r of todo) {
      const src = path.join(FILES_DIR, r.stored_name);
      if (!fs.existsSync(src)) { missingSource++; continue; }
      const out = path.join(dest, 'files', r.stored_name);
      await fsp.copyFile(src, out + '.part');
      await fsp.rename(out + '.part', out);
      copied++;
      bytes += r.size;
    }

    // 3) rotação dos instantâneos e verificação final
    const snaps = (await fsp.readdir(path.join(dest, 'db'))).filter((f) => f.endsWith('.db')).sort();
    for (const old of snaps.slice(0, Math.max(0, snaps.length - KEEP_SNAPSHOTS))) await fsp.rm(path.join(dest, 'db', old), { force: true });
    const bad = rows.filter((r) => sizeAt(path.join(dest, 'files', r.stored_name)) !== r.size).length - missingSource;
    if (bad > 0) throw new Error(`A verificação falhou: ${bad} ficheiro(s) não foram copiados corretamente.`);
    await fsp.writeFile(path.join(dest, 'manifest.json'), JSON.stringify({ app: 'JurisIndex', format: 2, at: new Date().toISOString(), documents: rows.length }, null, 2));

    const result = { ok: true, at: new Date().toISOString(), documents: rows.length, copied, skipped: rows.length - todo.length, bytesCopied: bytes, missingSource, ms: Date.now() - t0 };
    store.setSetting('lastIncrementalBackup', JSON.stringify(result));
    return result;
  } catch (e) {
    store.setSetting('lastIncrementalBackup', JSON.stringify({ ok: false, at: new Date().toISOString(), error: e.message }));
    throw e;
  } finally {
    running = false;
  }
}

export async function restoreFromFolder(destRaw) {
  const dest = path.resolve(String(destRaw ?? ''));
  const snaps = fs.existsSync(path.join(dest, 'db')) ? fs.readdirSync(path.join(dest, 'db')).filter((f) => f.endsWith('.db')).sort() : [];
  if (!snaps.length) throw new Error('Esta pasta não contém uma cópia de segurança do JurisIndex.');
  return installLibrary({ dbSrc: path.join(dest, 'db', snaps.at(-1)), filesSrc: path.join(dest, 'files'), moveFiles: false, stamp: stampOf() });
}

/* ======================= cópia automática ======================= */
const AUTO_DEFAULT = { enabled: false, folder: '', everyHours: 24 };
export function getAutoBackup() {
  try { return { ...AUTO_DEFAULT, ...JSON.parse(store.getSetting('autoBackup') || '{}') }; } catch { return { ...AUTO_DEFAULT }; }
}
export function setAutoBackup(input) {
  const cfg = { enabled: !!input.enabled, folder: String(input.folder ?? '').trim(), everyHours: [6, 12, 24, 72, 168].includes(+input.everyHours) ? +input.everyHours : 24 };
  if (cfg.enabled || cfg.folder) checkDest(cfg.folder);
  store.setSetting('autoBackup', JSON.stringify(cfg));
  return cfg;
}
export function lastIncremental() {
  try { return JSON.parse(store.getSetting('lastIncrementalBackup') || 'null'); } catch { return null; }
}

export function startAutoBackup() {
  const check = async () => {
    const cfg = getAutoBackup();
    if (!cfg.enabled || !cfg.folder || running) return;
    const last = lastIncremental();
    if (last?.ok && Date.now() - new Date(last.at) < cfg.everyHours * 3600_000) return;
    if (last && !last.ok && Date.now() - new Date(last.at) < 3600_000) return; // não insiste de hora a hora após um erro
    try { await incrementalBackup(cfg.folder); } catch (e) { console.error('Cópia automática falhou:', e.message); }
  };
  setTimeout(check, 90_000).unref();
  setInterval(check, 30 * 60_000).unref();
}

/** Junta à biblioteca atual o que falta da cópia mais recente guardada numa pasta (não substitui nada). */
export async function mergeFromFolder(destRaw, { cleanMeta }) {
  const dest = path.resolve(String(destRaw ?? ''));
  const snaps = fs.existsSync(path.join(dest, 'db')) ? fs.readdirSync(path.join(dest, 'db')).filter((f) => f.endsWith('.db')).sort() : [];
  if (!snaps.length) throw new Error('Esta pasta não contém uma cópia de segurança do JurisIndex.');
  beginMerge();
  const tmp = path.join(DATA_DIR, `_juntar-${stampOf()}.db`);
  try {
    await fsp.copyFile(path.join(dest, 'db', snaps.at(-1)), tmp); // a cópia da pasta fica intacta; trabalha-se num ficheiro temporário
    return await mergeLibrary({ dbSrc: tmp, filesSrc: path.join(dest, 'files'), cleanMeta });
  } finally {
    endMerge();
    await fsp.rm(tmp, { force: true }).catch(() => {});
  }
}
