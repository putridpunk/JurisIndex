import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { importPath } from './ingest.js';
import { TYPES } from './extract.js';

const SUPPORTED = new RegExp(`\\.(${Object.keys(TYPES).join('|')})$`, 'i');
const STABLE_MS = 10_000; // só importa ficheiros que já não estão a ser escritos
const DEFAULTS = { enabled: false, folder: '', folderCategory: true, tag: 'Por rever', ocr: true };
let busy = false;
let lastRun = null;
let watcher = null;
let timers = [];
let metaCleaner = null;
const pending = new Map(); // ficheiro → instante do último evento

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
  if (metaCleaner) restart();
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

const upsertSql = `INSERT INTO watch_seen (path, size, mtime, status, doc_id, note, at) VALUES (?,?,?,?,?,?,?)
  ON CONFLICT(path) DO UPDATE SET size=excluded.size, mtime=excluded.mtime, status=excluded.status, doc_id=excluded.doc_id, note=excluded.note, at=excluded.at`;

/** Importa um ficheiro se for novo/alterado e estiver estável. Devolve o estado ou null se não era preciso fazer nada. */
async function processFile(file, cfg) {
  const st = await fsp.stat(file).catch(() => null);
  if (!st || !st.isFile() || Date.now() - st.mtimeMs < STABLE_MS) return null;
  const mtime = Math.floor(st.mtimeMs);
  const seen = store.db.prepare('SELECT size, mtime FROM watch_seen WHERE path = ?').get(file);
  if (seen && seen.size === st.size && seen.mtime === mtime) return null;
  const rel = path.relative(cfg.folder, file).split(path.sep).join('/');
  const r = await importPath(file, path.basename(file), rel, { copy: true, folderCategory: cfg.folderCategory, tag: cfg.tag, ocr: cfg.ocr, cleanMeta: metaCleaner });
  const status = r.status === 'imported' ? 'importado' : r.status === 'duplicate' ? 'duplicado' : 'erro';
  store.db.prepare(upsertSql).run(file, st.size, mtime, status, r.id ?? r.duplicateOf?.id ?? null, r.error ?? (r.near?.length ? `quase duplicado de «${r.near[0].title}» (${r.near[0].similarity} %)` : ''), new Date().toISOString());
  return r.status;
}

/** Percorre a pasta vigiada inteira (verificação manual e rede de segurança periódica). */
export async function scanOnce(cleanMeta) {
  metaCleaner ||= cleanMeta;
  const cfg = getWatchConfig();
  if (busy || !cfg.folder) return { skipped: true };
  busy = true;
  const out = { imported: 0, duplicates: 0, errors: 0 };
  try {
    for await (const file of walk(cfg.folder)) {
      const r = await processFile(file, cfg);
      if (r === 'imported') out.imported++;
      else if (r === 'duplicate') out.duplicates++;
      else if (r) out.errors++;
    }
  } finally {
    busy = false;
    lastRun = { at: new Date().toISOString(), ...out };
  }
  return out;
}

/** Trata os ficheiros sinalizados por eventos do sistema depois de estarem estáveis. */
async function drain() {
  if (busy || !pending.size) return;
  const cfg = getWatchConfig();
  const ready = [...pending].filter(([, t]) => Date.now() - t >= STABLE_MS).map(([f]) => f);
  if (!ready.length) return;
  busy = true;
  const out = { imported: 0, duplicates: 0, errors: 0 };
  try {
    for (const f of ready) {
      pending.delete(f);
      const r = await processFile(f, cfg).catch(() => 'error');
      if (r === 'imported') out.imported++;
      else if (r === 'duplicate') out.duplicates++;
      else if (r) out.errors++;
    }
  } finally {
    busy = false;
    if (out.imported || out.duplicates || out.errors) lastRun = { at: new Date().toISOString(), ...out };
  }
}

function stop() {
  watcher?.close();
  watcher = null;
  timers.forEach(clearInterval);
  timers = [];
  pending.clear();
}

function restart() {
  stop();
  const cfg = getWatchConfig();
  if (!cfg.enabled || !cfg.folder) return;
  try {
    // reage às alterações do sistema (em vez de percorrer a pasta de 30 em 30 segundos)
    watcher = fs.watch(cfg.folder, { recursive: true, persistent: false }, (_evt, name) => {
      if (!name || !SUPPORTED.test(name) || /(^|[\\/])(\.|~\$)/.test(name)) return;
      pending.set(path.join(cfg.folder, name), Date.now());
    });
    watcher.on('error', () => { watcher = null; });
  } catch { watcher = null; }
  timers.push(setInterval(() => drain().catch((e) => console.error('Pasta vigiada:', e.message)), 5_000).unref());
  // rede de segurança: uma verificação completa de vez em quando (e se o sistema não enviar eventos)
  const full = () => scanOnce().catch((e) => console.error('Pasta vigiada:', e.message));
  timers.push(setInterval(full, watcher ? 15 * 60_000 : 60_000).unref());
  setTimeout(full, 5_000).unref();
}

export function watchStatus() {
  return {
    config: getWatchConfig(),
    running: busy,
    live: !!watcher,
    lastRun,
    recent: store.db.prepare('SELECT path, status, doc_id AS docId, note, at FROM watch_seen ORDER BY at DESC LIMIT 15').all(),
  };
}

export function startWatcher(cleanMeta) {
  metaCleaner = cleanMeta;
  restart();
}
export const stopWatcher = stop;
