/**
 * Reler os dados dos documentos já guardados com as regras atuais de sugestão: preenche «Guardado por» e «Ficheiro criado em»
 * e propõe correções ao autor e à data que a leitura antiga gravou por engano. Nada muda sem o utilizador escolher, e o que
 * foi editado à mão (no histórico) ou escrito no carregamento nunca é substituído.
 */
import path from 'node:path';
import * as store from './db.js';
import { FILES_DIR } from './db.js';
import { extractPool } from './pool.js';
import { suggestMetadata } from './suggest.js';
import { DATE_RE } from './ingest.js';

export const job = { running: false, done: 0, total: 0, error: '' };
let items = []; // [{ id, title, changes: [{ field, label, antes, depois }], savedBy, fileCreated }]
const FIELDS = { author: 'Autor', nature: 'Natureza', date: 'Data de publicação', source: 'Fonte' };
const HISTORY_LABEL = { author: 'Autor', nature: 'Natureza', date: 'Data', source: 'Fonte' };

/** Correções propostas para um documento (função pura, para se poder testar). */
export function proposals(row, s, edited = new Set()) {
  const cur = { author: row.author || '', nature: row.nature || '', date: row.doc_date || '', source: row.source || '' };
  const out = [];
  for (const field of Object.keys(FIELDS)) {
    if (edited.has(HISTORY_LABEL[field])) continue; // o utilizador já mexeu neste campo
    const next = String(s[field] || '');
    if (next === cur[field]) continue;
    if (field === 'date' && next && !DATE_RE.test(next)) continue;
    if (!cur[field]) { if (next) out.push({ field, label: FIELDS[field], antes: '', depois: next }); continue; }
    // com valor já escrito, só se corrige o que a leitura antiga punha por engano: quem guardou o ficheiro como autor e a data de criação como data
    const wrong = (field === 'author' && s.savedBy && cur.author === s.savedBy) || (field === 'date' && s.fileCreated && cur.date === s.fileCreated);
    if (wrong) out.push({ field, label: FIELDS[field], antes: cur[field], depois: next });
  }
  return out;
}

const labelsEdited = (id) => new Set(store.db.prepare("SELECT DISTINCT field FROM doc_history WHERE doc_id = ? AND field NOT LIKE '%(releitura)'").all(id).map((r) => r.field));

export function startRescan() {
  if (job.running) return false;
  const rows = store.db.prepare("SELECT * FROM documents WHERE deleted_at = '' ORDER BY id").all();
  Object.assign(job, { running: true, done: 0, total: rows.length, error: '' });
  items = [];
  (async () => {
    try {
      for (const r of rows) {
        let info = {};
        try { info = (await extractPool.run('extract', { path: path.join(FILES_DIR, r.stored_name), ext: r.ext })).info || {}; } catch { /* sem o ficheiro, usa-se só o texto guardado */ }
        const s = suggestMetadata(store.getContent(r.id), info, r.file_name);
        const changes = proposals(r, s, labelsEdited(r.id));
        const savedBy = !r.saved_by && s.savedBy ? s.savedBy : '', fileCreated = !r.file_created && s.fileCreated ? s.fileCreated : '';
        if (changes.length || savedBy || fileCreated) items.push({ id: r.id, title: r.title, changes, savedBy, fileCreated });
        job.done++;
        await new Promise((res) => setImmediate(res));
      }
    } catch (e) { job.error = e.message; }
    job.running = false;
  })();
  return true;
}

export const rescanState = () => ({ ...job, items: items.slice(0, 500), more: Math.max(0, items.length - 500), withChanges: items.filter((i) => i.changes.length).length });

/** Aplica o que o utilizador escolheu: [{ id, fields: ['author', 'date'], info: true }]. Usa as propostas guardadas, nunca valores vindos do pedido. */
export function applyRescan(chosen) {
  if (job.running) throw new Error('A leitura ainda não terminou.');
  const byId = new Map(items.map((i) => [i.id, i]));
  let updated = 0, skipped = 0;
  for (const c of chosen) {
    const it = byId.get(Number(c.id));
    const doc = it && store.getDocument(it.id);
    if (!it || !doc) { skipped++; continue; }
    const pick = it.changes.filter((x) => (c.fields || []).includes(x.field) && doc[x.field] === x.antes);
    if (pick.length) {
      const meta = { title: doc.title, author: doc.author, nature: doc.nature, description: doc.description, date: doc.date, source: doc.source, category: doc.category, keywords: doc.keywords, tags: doc.tags };
      for (const x of pick) meta[x.field] = x.depois;
      store.updateDocument(it.id, meta, { auto: true });
    }
    if (c.info !== false) store.setFileInfo(it.id, it.savedBy, it.fileCreated);
    if (pick.length || it.savedBy || it.fileCreated) updated++; else skipped++;
    items = items.filter((x) => x.id !== it.id);
  }
  return { updated, skipped };
}
