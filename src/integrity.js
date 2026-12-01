import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { DATA_DIR, FILES_DIR, db } from './db.js';
import { sha256File } from './ingest.js';
import { extractPool } from './pool.js';

/**
 * Verifica a biblioteca: base de dados, índices de pesquisa, ficheiros em falta ou alterados e ficheiros órfãos.
 * `deep` confere também o conteúdo de cada ficheiro (mais lento).
 */
export async function checkIntegrity({ deep = false } = {}) {
  const out = { at: new Date().toISOString(), deep, documents: 0, sqlite: 'ok', fts: [], missingFiles: [], changedFiles: [], orphanFiles: [], missingIndex: [], missingText: [] };

  const rows = db.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check);
  if (rows[0] !== 'ok') out.sqlite = rows.slice(0, 5).join('; ');
  for (const t of ['search_meta', 'search_pages']) {
    try { db.exec(`INSERT INTO ${t}(${t}) VALUES('integrity-check')`); } catch { out.fts.push(t); }
  }

  const docs = db.prepare('SELECT id, title, stored_name, size, sha256, text_len, deleted_at FROM documents').all();
  out.documents = docs.length;
  const known = new Set(docs.map((d) => d.stored_name));
  for (const d of docs) {
    const p = path.join(FILES_DIR, d.stored_name);
    let st;
    try { st = fs.statSync(p); } catch { out.missingFiles.push({ id: d.id, title: d.title, file: d.stored_name, trashed: !!d.deleted_at }); continue; }
    if (st.size !== d.size) { out.changedFiles.push({ id: d.id, title: d.title, file: d.stored_name }); continue; }
    if (deep && (await sha256File(p)) !== d.sha256) out.changedFiles.push({ id: d.id, title: d.title, file: d.stored_name });
  }
  for (const f of await fsp.readdir(FILES_DIR).catch(() => [])) if (!known.has(f) && !f.endsWith('.part')) out.orphanFiles.push(f);

  out.missingIndex = db.prepare('SELECT d.id, d.title FROM documents d LEFT JOIN search_meta m ON m.rowid = d.id WHERE m.rowid IS NULL').all();
  out.missingText = db.prepare(
    `SELECT d.id, d.title FROM documents d WHERE d.text_len > 0 AND NOT EXISTS (
       SELECT 1 FROM search_pages WHERE rowid BETWEEN d.id * ${store.PAGE_BASE} AND d.id * ${store.PAGE_BASE} + ${store.PAGE_BASE - 1})`).all();

  out.problems = (out.sqlite !== 'ok') + out.fts.length + out.missingFiles.length + out.changedFiles.length + out.orphanFiles.length + out.missingIndex.length + out.missingText.length;
  store.setSetting('lastIntegrity', JSON.stringify({ at: out.at, problems: out.problems, deep, documents: out.documents }));
  return out;
}

export function lastIntegrity() {
  try { return JSON.parse(store.getSetting('lastIntegrity') || 'null'); } catch { return null; }
}

/** Reparações seguras: nada é apagado (os ficheiros órfãos vão para uma pasta de quarentena). */
export async function repair(action) {
  if (action === 'indice-fichas') return { fixed: store.rebuildMetaIndex() };
  if (action === 'orfaos') {
    const dest = path.join(DATA_DIR, '_orfaos');
    await fsp.mkdir(dest, { recursive: true });
    const known = new Set(db.prepare('SELECT stored_name FROM documents').all().map((r) => r.stored_name));
    let n = 0;
    for (const f of await fsp.readdir(FILES_DIR)) {
      if (known.has(f) || f.endsWith('.part')) continue;
      await fsp.rename(path.join(FILES_DIR, f), path.join(dest, f));
      n++;
    }
    return { fixed: n, folder: dest };
  }
  if (action === 'em-falta') { // documentos sem ficheiro vão para a lixeira (recuperáveis); não se perde nenhuma ficha
    const ids = db.prepare("SELECT id, stored_name FROM documents WHERE deleted_at = ''").all().filter((d) => !fs.existsSync(path.join(FILES_DIR, d.stored_name))).map((d) => d.id);
    return { fixed: ids.length ? store.softDelete(ids) : 0 };
  }
  if (action === 'texto') { // volta a ler o texto dos documentos cujo texto se perdeu
    const rows = db.prepare(
      `SELECT d.id, d.stored_name, d.ext, d.ocr_status FROM documents d WHERE d.text_len > 0 AND NOT EXISTS (
         SELECT 1 FROM search_pages WHERE rowid BETWEEN d.id * ${store.PAGE_BASE} AND d.id * ${store.PAGE_BASE} + ${store.PAGE_BASE - 1})`).all();
    let n = 0;
    for (const r of rows) {
      try {
        const x = await extractPool.run('extract', { path: path.join(FILES_DIR, r.stored_name), ext: r.ext });
        store.setPages(r.id, x.pages, { ocrStatus: r.ocr_status, paged: x.paged });
        n++;
      } catch { /* sem ficheiro: fica por resolver */ }
    }
    return { fixed: n };
  }
  throw new Error('Reparação desconhecida.');
}
