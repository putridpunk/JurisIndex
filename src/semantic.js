/**
 * Pesquisa por significado: o texto de cada documento é cortado em passagens, cada passagem é transformada num vetor
 * pelo Ollama que corre NESTE computador, e a pergunta é comparada com todas as passagens (semelhança do cosseno).
 * Complementa a pesquisa por palavras: encontra «cessação ilícita do contrato» mesmo que o texto diga «despedimento sem justa causa».
 */
import * as store from './db.js';
import { embed } from './ai.js';

export const CHUNK = 900, MAX_CHUNKS = 120, BATCH = 12;
export const job = { running: false, done: 0, total: 0, error: '' };

/** Passagens de um documento: [{ page, text }]. Cada página é cortada em pedaços de cerca de 900 caracteres, em fronteiras de palavra. */
export function chunksOf(pages, paged) {
  const out = [];
  pages.forEach((p, i) => {
    const text = String(p || '').replace(/\s+/g, ' ').trim();
    for (let at = 0; at < text.length && out.length < MAX_CHUNKS;) {
      let end = Math.min(text.length, at + CHUNK);
      if (end < text.length) { const sp = text.lastIndexOf(' ', end); if (sp > at + CHUNK / 2) end = sp; }
      const piece = text.slice(at, end).trim();
      if (piece.length >= 40) out.push({ page: paged ? i + 1 : 0, text: piece });
      at = end;
    }
  });
  return out;
}

const unit = (v) => {
  const f = Float32Array.from(v);
  let s = 0; for (const x of f) s += x * x;
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < f.length; i++) f[i] /= s;
  return f;
};
const toBlob = (f) => Buffer.from(f.buffer, f.byteOffset, f.byteLength);
const fromBlob = (b) => { const c = Buffer.from(b); return new Float32Array(c.buffer, c.byteOffset, c.byteLength / 4); };

let memo = null; // matriz de vetores em memória (apagada sempre que o índice muda)
export const forget = () => { memo = null; };

export function status(model) {
  const eligible = store.db.prepare("SELECT count(*) AS n FROM documents WHERE deleted_at = '' AND text_len >= 50").get().n;
  const indexed = store.db.prepare(
    "SELECT count(*) AS n FROM emb_docs e JOIN documents d ON d.id = e.doc_id WHERE d.deleted_at = '' AND e.model = ? AND e.text_hash = d.text_hash").get(model || '').n;
  const chunks = store.db.prepare('SELECT count(*) AS n FROM embeddings').get().n;
  return { eligible, indexed, chunks, job: { ...job } };
}

/** Cria (ou atualiza) o índice dos documentos novos ou alterados. Corre em segundo plano; devolve false se já estiver a correr. */
export function indexLibrary({ url, model, fetchImpl = fetch }) {
  if (job.running) return false;
  const rows = store.db.prepare(
    `SELECT d.id, d.text_hash, d.paged FROM documents d LEFT JOIN emb_docs e ON e.doc_id = d.id
     WHERE d.deleted_at = '' AND d.text_len >= 50 AND (e.doc_id IS NULL OR e.text_hash <> d.text_hash OR e.model <> ?)`).all(model);
  Object.assign(job, { running: true, done: 0, total: rows.length, error: '' });
  (async () => {
    const delOld = store.db.prepare('DELETE FROM embeddings WHERE doc_id = ?');
    const put = store.db.prepare('INSERT INTO embeddings (doc_id, chunk, page, preview, vec) VALUES (?,?,?,?,?)');
    const mark = store.db.prepare('INSERT INTO emb_docs (doc_id, text_hash, model, n) VALUES (?,?,?,?) ON CONFLICT(doc_id) DO UPDATE SET text_hash = excluded.text_hash, model = excluded.model, n = excluded.n');
    try {
      for (const r of rows) {
        const parts = chunksOf(store.getPages(r.id), !!r.paged);
        const vecs = [];
        for (let i = 0; i < parts.length; i += BATCH) {
          const got = await embed({ url, model, input: parts.slice(i, i + BATCH).map((p) => p.text), fetchImpl });
          for (const v of got) vecs.push(unit(v));
        }
        store.db.exec('BEGIN');
        try {
          delOld.run(r.id);
          parts.forEach((p, k) => put.run(r.id, k, p.page, p.text.slice(0, 400), toBlob(vecs[k])));
          mark.run(r.id, r.text_hash, model, parts.length);
          store.db.exec('COMMIT');
        } catch (e) { store.db.exec('ROLLBACK'); throw e; }
        forget();
        job.done++;
        await new Promise((res) => setImmediate(res));
      }
    } catch (e) { job.error = e.message; }
    job.running = false;
  })();
  return true;
}

function load() {
  if (memo) return memo;
  const rows = store.db.prepare('SELECT doc_id, page, preview, vec FROM embeddings').all();
  memo = rows.map((r) => ({ id: r.doc_id, page: r.page, preview: r.preview, v: fromBlob(r.vec) }));
  return memo;
}

/** Documentos mais próximos do sentido da pergunta, com a melhor passagem de cada um. */
export async function search(q, { url, model, limit = 20, fetchImpl = fetch }) {
  const text = String(q || '').trim().slice(0, 1000);
  if (!text) return [];
  const [qv] = await embed({ url, model, input: [text], fetchImpl });
  const query = unit(qv);
  const best = new Map();
  for (const c of load()) {
    if (c.v.length !== query.length) continue; // índice feito com outro modelo
    let s = 0; for (let i = 0; i < query.length; i++) s += query[i] * c.v[i];
    const cur = best.get(c.id);
    if (!cur || s > cur.score) best.set(c.id, { id: c.id, score: s, page: c.page, snippet: c.preview });
  }
  const top = [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit * 2);
  if (!top.length) return [];
  const info = new Map(store.db.prepare(
    `SELECT id, title, author, nature, doc_date AS date, ext FROM documents WHERE deleted_at = '' AND id IN (${top.map(() => '?').join(',')})`).all(...top.map((t) => t.id)).map((d) => [d.id, d]));
  return top.filter((t) => info.has(t.id)).slice(0, limit).map((t) => ({ ...info.get(t.id), page: t.page, snippet: t.snippet, score: Math.round(t.score * 100) / 100 }));
}
