import fsp from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { importPath } from './ingest.js';

const SUPPORTED = /\.(pdf|docx|doc|txt)$/i;
const STABLE_MS = 15_000; // só importa ficheiros que já não estão a ser escritos
const DEFAULTS = { enabled: false, folder: '', folderCategory: true, tag: 'Por rever', ocr: true };
let busy = false;
let lastRun = null;

export function getWatchConfig() {
  try {
    return { ...DEFAULTS, ...JSON.parse(store.getSetting('watch') || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export async function setWatchConfig(input) {
  const cfg = {
    enabled: !!input.enabled,
    folder: String(input.folder ?? '').trim(),
    folderCategory: !!input.folderCategory,
    tag: String(input.tag ?? '').trim().slice(0, 60),
    ocr: !!input.ocr,
  };
  if (cfg.enabled && !cfg.folder) throw new Error('Indique a pasta a vigiar.');
  if (cfg.folder) {
    if (!path.isAbsolute(cfg.folder)) throw new Error('Indique o caminho completo da pasta (por exemplo C:\\Documentos\\Juridico).');
    const st = await fsp.stat(cfg.folder).catch(() => null);
    if (!st?.isDirectory()) throw new Error('Essa pasta não existe neste computador.');
  }
  store.setSetting('watch', JSON.stringify(cfg));
  return cfg;
}

async function* walk(dir, depth = 0) {
  if (depth > 12) return;
  for (const e of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.name.startsWith('.') || e.name.startsWith('~$')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, depth + 1);
    else if (e.isFile() && SUPPORTED.test(e.name)) yield p;
  }
}

/** Percorre a pasta vigiada e importa o que for novo. Os originais ficam onde estão. */
export async function scanOnce(cleanMeta) {
  const cfg = getWatchConfig();
  if (busy || !cfg.folder) return { skipped: true };
  busy = true;
  const out = { imported: 0, duplicates: 0, errors: 0 };
  try {
    const seenSt = store.db.prepare('SELECT size, mtime FROM watch_seen WHERE path = ?');
    const upsert = store.db.prepare(
      `INSERT INTO watch_seen (path, size, mtime, status, doc_id, note, at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(path) DO UPDATE SET size=excluded.size, mtime=excluded.mtime, status=excluded.status, doc_id=excluded.doc_id, note=excluded.note, at=excluded.at`,
    );
    for await (const file of walk(cfg.folder)) {
      const st = await fsp.stat(file).catch(() => null);
      if (!st || Date.now() - st.mtimeMs < STABLE_MS) continue;
      const mtime = Math.floor(st.mtimeMs);
      const seen = seenSt.get(file);
      if (seen && seen.size === st.size && seen.mtime === mtime) continue;
      const rel = path.relative(cfg.folder, file).split(path.sep).join('/');
      const r = await importPath(file, path.basename(file), rel, { copy: true, folderCategory: cfg.folderCategory, tag: cfg.tag, ocr: cfg.ocr, cleanMeta });
      const status = r.status === 'imported' ? 'importado' : r.status === 'duplicate' ? 'duplicado' : 'erro';
      upsert.run(file, st.size, mtime, status, r.id ?? r.duplicateOf?.id ?? null, r.error ?? '', new Date().toISOString());
      if (r.status === 'imported') out.imported++;
      else if (r.status === 'duplicate') out.duplicates++;
      else out.errors++;
    }
  } finally {
    busy = false;
    lastRun = { at: new Date().toISOString(), ...out };
  }
  return out;
}

export function watchStatus() {
  return {
    config: getWatchConfig(),
    running: busy,
    lastRun,
    recent: store.db.prepare('SELECT path, status, doc_id AS docId, note, at FROM watch_seen ORDER BY at DESC LIMIT 15').all(),
  };
}

export function startWatcher(cleanMeta) {
  setInterval(() => {
    if (getWatchConfig().enabled) scanOnce(cleanMeta).catch((e) => console.error('Pasta vigiada:', e.message));
  }, 30_000).unref();
}
