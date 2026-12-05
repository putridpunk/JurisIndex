/**
 * Junta à biblioteca atual o que falta de uma cópia de segurança (sem substituir nada).
 * Lê a base de dados da cópia só para leitura. Os documentos que a biblioteca já tem (mesmo ficheiro) ficam como estão;
 * os que faltam entram com a ficha, as notas, os excertos, os desenhos, o favorito e as palavras-chave.
 * As coleções e os prazos da cópia são juntados por nome (e, nos prazos, por título e data).
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { FILES_DIR, PAGE_BASE } from './db.js';
import { extractPool } from './pool.js';
import { sha256File, rmFile, placeFile } from './ingest.js';

/** Estado da junção em curso (para o ecrã mostrar «340 de 2000»). `phase`: 'ler' (a abrir a cópia) | 'juntar' | ''. */
export const mergeStatus = { running: false, phase: '', done: 0, total: 0 };
export function beginMerge() {
  if (mergeStatus.running) throw new Error('Já está a decorrer uma junção. Espere que termine.');
  Object.assign(mergeStatus, { running: true, phase: 'ler', done: 0, total: 0 });
}
export const endMerge = () => Object.assign(mergeStatus, { running: false, phase: '' });

const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

export async function mergeLibrary({ dbSrc, filesSrc, cleanMeta }) {
  let src;
  try {
    src = new DatabaseSync(dbSrc, { readOnly: true });
    src.prepare('SELECT count(*) n FROM documents').get();
  } catch {
    try { src?.close(); } catch { /* já fechada */ }
    throw new Error('A base de dados da cópia de segurança está danificada ou é de outra aplicação.');
  }
  const out = { imported: 0, alreadyHad: 0, errors: [], collections: 0, deadlines: 0, annotations: 0, drawings: 0 };
  const map = new Map(); // id na cópia → id nesta biblioteca (novo ou já existente)
  const fresh = new Set(); // ids novos nesta biblioteca
  try {
    const docs = src.prepare("SELECT * FROM documents WHERE deleted_at IS NULL OR deleted_at = '' ORDER BY id").all();
    Object.assign(mergeStatus, { running: true, phase: 'juntar', done: 0, total: docs.length });
    for (const d of docs) {
      mergeStatus.done++;
      const file = path.join(filesSrc, String(d.stored_name));
      try {
        if (!fs.existsSync(file)) throw new Error('O ficheiro não está na cópia.');
        const sha = await sha256File(file);
        const dup = store.findByHash(sha);
        if (dup) { out.alreadyHad++; map.set(d.id, dup.id); continue; }
        const terms = (kind) => safe(() => src.prepare('SELECT term FROM terms WHERE doc_id = ? AND kind = ?').all(d.id, kind).map((r) => r.term), []);
        const meta = cleanMeta({
          title: d.title, author: d.author, nature: d.nature, description: d.description, source: d.source, category: d.category,
          date: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(d.doc_date) ? d.doc_date : '', keywords: terms('keyword'), tags: terms('tag'),
        });
        const n = Math.max(0, Number(d.page_count) || 0);
        let pages = Array.from({ length: n }, () => '');
        const lo = d.id * PAGE_BASE;
        const rowsOf = () => safe(() => src.prepare('SELECT id - ? AS page, c0 AS content FROM search_pages_content WHERE id BETWEEN ? AND ?').all(lo, lo + 1, lo + PAGE_BASE - 1), null)
          ?? safe(() => src.prepare('SELECT rowid - ? AS page, content FROM search_pages WHERE rowid BETWEEN ? AND ?').all(lo, lo + 1, lo + PAGE_BASE - 1), []);
        for (const r of rowsOf()) {
          if (r.page >= 1 && r.page <= n) pages[r.page - 1] = r.content;
        }
        let paged = !!d.paged, ocrStatus = String(d.ocr_status || '');
        if (!n || pages.every((p) => !p)) { // sem texto na cópia: lê o ficheiro de novo
          const x = await extractPool.run('extract', { path: file, ext: d.ext });
          pages = x.pages; paged = x.paged; ocrStatus = ocrStatus || (x.needsOcr ? 'needed' : '');
        }
        const { storedName, reused } = await placeFile(file, sha, d.ext, { copy: true });
        const size = (await fsp.stat(path.join(FILES_DIR, storedName))).size;
        let id;
        try {
          id = store.createDocument(meta, { fileName: d.file_name, storedName, ext: d.ext, mime: d.mime, size, sha256: sha, paged, ocrStatus, savedBy: d.saved_by, fileCreated: d.file_created }, pages);
        } catch (e) { if (!reused) await rmFile(path.join(FILES_DIR, storedName)); throw e; }
        if (d.notes) store.setNotes(id, String(d.notes));
        if (d.favorite) store.setFavorite([id], true);
        for (const a of safe(() => src.prepare('SELECT * FROM annotations WHERE doc_id = ? ORDER BY id').all(d.id), [])) {
          let rects = [];
          try { rects = a.rects ? JSON.parse(a.rects) : []; } catch { /* sem zonas */ }
          try { store.addAnnotation(id, { kind: a.kind, page: a.page, quote: a.quote, note: a.note, rects, color: a.color }); out.annotations++; } catch { /* ignora anotações inválidas */ }
        }
        for (const w of safe(() => src.prepare('SELECT * FROM drawings WHERE doc_id = ? ORDER BY id').all(d.id), [])) {
          let points = [];
          try { points = JSON.parse(w.points); } catch { /* sem pontos */ }
          try { store.addDrawing(id, { page: w.page, color: w.color, width: w.width, points }); out.drawings++; } catch { /* ignora traços inválidos */ }
        }
        map.set(d.id, id); fresh.add(id);
        out.imported++;
      } catch (e) {
        out.errors.push({ title: String(d.title || d.file_name || d.id), error: String(e?.message || 'Não foi possível juntar este documento.').slice(0, 200) });
      }
    }

    // coleções: juntam-se por nome (sem repetir) e recebem os documentos correspondentes
    const have = new Map(store.listCollections().map((c) => [c.name.toLowerCase(), c.id]));
    const colMap = new Map();
    for (const c of safe(() => src.prepare('SELECT * FROM collections ORDER BY id').all(), [])) {
      const ids = safe(() => src.prepare('SELECT doc_id FROM collection_docs WHERE collection_id = ?').all(c.id).map((r) => map.get(r.doc_id)).filter(Boolean), []);
      let cid = have.get(String(c.name).toLowerCase());
      if (!cid) {
        if (!ids.length) continue;
        try { cid = store.createCollection(c.name, c.description); } catch { continue; }
        have.set(String(c.name).toLowerCase(), cid); out.collections++;
      }
      colMap.set(c.id, cid);
      if (ids.length) store.addToCollection(cid, ids);
    }

    // prazos: só os que ainda não existem (mesmo título e data)
    const known = new Set(store.listDeadlines({}).map((d) => `${d.title}|${d.date}`));
    for (const dl of safe(() => src.prepare('SELECT * FROM deadlines ORDER BY id').all(), [])) {
      if (known.has(`${dl.title}|${dl.due_date}`)) continue;
      try {
        const id = store.addDeadline({ title: dl.title, date: dl.due_date, kind: dl.kind, note: dl.note, docId: map.get(dl.doc_id) || null, collectionId: colMap.get(dl.collection_id) || null, remindDays: dl.remind_days });
        if (dl.done) store.db.prepare('UPDATE deadlines SET done = 1 WHERE id = ?').run(id);
        known.add(`${dl.title}|${dl.due_date}`); out.deadlines++;
      } catch { /* ignora prazos inválidos */ }
    }
  } finally {
    try { src.close(); } catch { /* já fechada */ }
  }
  return out;
}
