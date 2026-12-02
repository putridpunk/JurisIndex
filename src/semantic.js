/**
 * Pesquisa por significado: o texto de cada documento é cortado em passagens, cada passagem é transformada num vetor
 * pelo Ollama que corre NESTE computador, e a pergunta é comparada com todas as passagens (semelhança do cosseno).
 * Complementa a pesquisa por palavras: encontra «cessação ilícita do contrato» mesmo que o texto diga «despedimento sem justa causa».
 * O mesmo índice serve os excertos guardados, as cláusulas e as perguntas a uma coleção inteira.
 */
import crypto from 'node:crypto';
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
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const sha = (t) => crypto.createHash('sha1').update(t).digest('hex');

let memo = null; // vetores das passagens em memória (apagados sempre que o índice muda)
const memoItems = new Map(); // idem, para excertos e cláusulas
export const forget = () => { memo = null; memoItems.clear(); };

/* ---------- excertos e cláusulas ---------- */
/** Textos que também entram no índice: [{ kind: 'clauses' | 'excerpts', id, text, hash }] */
function itemRows() {
  const out = [];
  for (const c of store.db.prepare('SELECT id, title, category, body FROM clauses').all()) out.push({ kind: 'clauses', id: c.id, text: `${c.title}. ${c.category}. ${c.body}`.slice(0, 1500) });
  for (const a of store.db.prepare("SELECT a.id, a.quote, a.note FROM annotations a JOIN documents d ON d.id = a.doc_id AND d.deleted_at = '' WHERE a.kind = 'excerpt'").all()) out.push({ kind: 'excerpts', id: a.id, text: `${a.quote} ${a.note}`.trim().slice(0, 1500) });
  return out.filter((o) => o.text.length >= 10).map((o) => ({ ...o, hash: sha(o.text) }));
}
function pendingItems(model) {
  const have = new Map(store.db.prepare('SELECT kind, item_id, text_hash, model FROM emb_items').all().map((r) => [r.kind + ':' + r.item_id, r]));
  return itemRows().filter((o) => { const h = have.get(o.kind + ':' + o.id); return !h || h.text_hash !== o.hash || h.model !== model; });
}

/* ---------- limiar de «nada relevante», medido com o modelo e a biblioteca de cada utilizador ---------- */
export const DEFAULT_WEAK = 0.45;
/** Assuntos sem relação com o direito: a proximidade que um modelo lhes encontra na biblioteca é o «ruído de fundo» a partir do qual um resultado começa a valer. */
const PROBES = [
  'receitas de cozinha tradicional', 'resultado do jogo de futebol de ontem', 'previsão do tempo para o fim de semana', 'como instalar uma placa gráfica num computador',
  'viagem de férias para a praia no verão', 'cuidados a ter com um gato doméstico', 'concerto de música clássica com orquestra', 'rega e poda das plantas do jardim',
];
const MARGIN = 0.06, MIN_WEAK = 0.3, MAX_WEAK = 0.7, MIN_CHUNKS = 30;

const readWeak = (model) => {
  try { const w = JSON.parse(store.getSetting('semWeak') || 'null'); return w && w.model === model && Number.isFinite(w.weak) ? w : null; } catch { return null; }
};
/** O limiar a usar com este modelo: o medido (se existir) ou o valor por omissão. */
export const weakScore = (model) => readWeak(model)?.weak ?? DEFAULT_WEAK;

/** Mede a proximidade máxima de assuntos sem relação com a biblioteca e guarda o limiar (média + margem). Devolve null se o índice for pequeno demais. */
export async function calibrate({ url, model, fetchImpl = fetch }) {
  const rows = load().filter((c) => c.v.length);
  if (rows.length < MIN_CHUNKS) return null;
  const vecs = await embed({ url, model, input: PROBES, fetchImpl });
  const maxes = vecs.map((v) => {
    const q = unit(v);
    let best = -1;
    for (const c of rows) if (c.v.length === q.length) { const s = dot(q, c.v); if (s > best) best = s; }
    return best;
  }).filter((s) => s > -1);
  if (maxes.length < 4) return null;
  const mean = maxes.reduce((a, b) => a + b, 0) / maxes.length;
  const weak = Math.round(Math.min(MAX_WEAK, Math.max(MIN_WEAK, mean + MARGIN)) * 100) / 100;
  const out = { model, weak, noise: Math.round(mean * 100) / 100, chunks: rows.length, at: new Date().toISOString() };
  store.setSetting('semWeak', JSON.stringify(out));
  return out;
}

export function status(model) {
  const eligible = store.db.prepare("SELECT count(*) AS n FROM documents WHERE deleted_at = '' AND text_len >= 50").get().n;
  const indexed = store.db.prepare(
    "SELECT count(*) AS n FROM emb_docs e JOIN documents d ON d.id = e.doc_id WHERE d.deleted_at = '' AND e.model = ? AND e.text_hash = d.text_hash").get(model || '').n;
  const chunks = store.db.prepare('SELECT count(*) AS n FROM embeddings').get().n;
  const w = readWeak(model || '');
  return { eligible, indexed, chunks, pendingItems: pendingItems(model || '').length, weak: w?.weak ?? DEFAULT_WEAK, weakCalibrated: !!w, noise: w?.noise ?? null, job: { ...job } };
}

/** Cria (ou atualiza) o índice dos documentos, excertos e cláusulas novos ou alterados. Corre em segundo plano; devolve false se já estiver a correr. */
export function indexLibrary({ url, model, fetchImpl = fetch }) {
  if (job.running) return false;
  const rows = store.db.prepare(
    `SELECT d.id, d.text_hash, d.paged FROM documents d LEFT JOIN emb_docs e ON e.doc_id = d.id
     WHERE d.deleted_at = '' AND d.text_len >= 50 AND (e.doc_id IS NULL OR e.text_hash <> d.text_hash OR e.model <> ?)`).all(model);
  const items = pendingItems(model);
  Object.assign(job, { running: true, done: 0, total: rows.length + items.length, error: '' });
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
          parts.forEach((p, k) => put.run(r.id, k, p.page, p.text, toBlob(vecs[k])));
          mark.run(r.id, r.text_hash, model, parts.length);
          store.db.exec('COMMIT');
        } catch (e) { store.db.exec('ROLLBACK'); throw e; }
        forget();
        job.done++;
        await new Promise((res) => setImmediate(res));
      }
      const putItem = store.db.prepare('INSERT INTO emb_items (kind, item_id, text_hash, model, vec) VALUES (?,?,?,?,?) ON CONFLICT(kind, item_id) DO UPDATE SET text_hash = excluded.text_hash, model = excluded.model, vec = excluded.vec');
      for (let i = 0; i < items.length; i += BATCH) {
        const part = items.slice(i, i + BATCH);
        const got = await embed({ url, model, input: part.map((o) => o.text), fetchImpl });
        part.forEach((o, k) => putItem.run(o.kind, o.id, o.hash, model, toBlob(unit(got[k]))));
        forget();
        job.done += part.length;
        await new Promise((res) => setImmediate(res));
      }
      // com o índice pronto, mede o «ruído de fundo» deste modelo para saber quando um resultado já não é relevante
      try { await calibrate({ url, model, fetchImpl }); } catch { /* sem calibração fica o valor por omissão */ }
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
function loadItems(kind) {
  if (!memoItems.has(kind)) memoItems.set(kind, store.db.prepare('SELECT item_id, vec FROM emb_items WHERE kind = ?').all(kind).map((r) => ({ id: r.item_id, v: fromBlob(r.vec) })));
  return memoItems.get(kind);
}
const queryVec = async (q, { url, model, fetchImpl = fetch }) => {
  const [qv] = await embed({ url, model, input: [String(q).trim().slice(0, 1000)], fetchImpl });
  return unit(qv);
};

/** Documentos mais próximos do sentido da pergunta, com a melhor passagem de cada um. */
export async function search(q, { url, model, limit = 20, docIds = null, fetchImpl = fetch }) {
  if (!String(q || '').trim()) return [];
  const query = await queryVec(q, { url, model, fetchImpl });
  const only = docIds ? new Set(docIds) : null; // só estes documentos (por exemplo, os de uma coleção)
  const best = new Map();
  for (const c of load()) {
    if (c.v.length !== query.length) continue; // índice feito com outro modelo
    if (only && !only.has(c.id)) continue;
    const s = dot(query, c.v);
    const cur = best.get(c.id);
    if (!cur || s > cur.score) best.set(c.id, { id: c.id, score: s, page: c.page, snippet: c.preview });
  }
  const top = [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit * 2);
  if (!top.length) return [];
  const info = new Map(store.db.prepare(
    `SELECT id, title, author, nature, doc_date AS date, ext FROM documents WHERE deleted_at = '' AND id IN (${top.map(() => '?').join(',')})`).all(...top.map((t) => t.id)).map((d) => [d.id, d]));
  return top.filter((t) => info.has(t.id)).slice(0, limit).map((t) => ({ ...info.get(t.id), page: t.page, snippet: t.snippet, score: Math.round(t.score * 100) / 100 }));
}

/** Excertos guardados ou cláusulas mais próximos do sentido da pergunta. */
export async function searchItems(q, kind, { url, model, limit = 20, docIds = null, fetchImpl = fetch }) {
  if (!String(q || '').trim()) return [];
  const query = await queryVec(q, { url, model, fetchImpl });
  let only = null; // excertos: só os dos documentos indicados
  if (docIds && kind !== 'clauses') only = new Set(docIds.length ? store.db.prepare(`SELECT id FROM annotations WHERE kind = 'excerpt' AND doc_id IN (${docIds.map(() => '?').join(',')})`).all(...docIds).map((r) => r.id) : []);
  const top = loadItems(kind).filter((c) => c.v.length === query.length && (!only || only.has(c.id))).map((c) => ({ id: c.id, score: dot(query, c.v) })).sort((a, b) => b.score - a.score).slice(0, limit * 2);
  if (!top.length) return [];
  const ids = top.map((t) => t.id), marks = ids.map(() => '?').join(',');
  const rows = kind === 'clauses'
    ? store.db.prepare(`SELECT id, title, category, body FROM clauses WHERE id IN (${marks})`).all(...ids)
    : store.db.prepare(`SELECT a.id, a.doc_id AS docId, a.page, a.quote, a.note, a.color, d.title FROM annotations a JOIN documents d ON d.id = a.doc_id AND d.deleted_at = '' WHERE a.kind = 'excerpt' AND a.id IN (${marks})`).all(...ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return top.filter((t) => byId.has(t.id)).slice(0, limit).map((t) => ({ ...byId.get(t.id), score: Math.round(t.score * 100) / 100 }));
}

/** Passagens de outros documentos com o sentido de um texto (por exemplo, um excerto guardado): a melhor de cada documento. */
export async function similarTo(text, { excludeDoc = 0, minScore = 0, url, model, limit = 8, fetchImpl = fetch }) {
  const query = await queryVec(text, { url, model, fetchImpl });
  const best = new Map();
  for (const c of load()) {
    if (c.id === excludeDoc || c.v.length !== query.length) continue;
    const s = dot(query, c.v);
    if (s < minScore) continue;
    const cur = best.get(c.id);
    if (!cur || s > cur.score) best.set(c.id, { docId: c.id, page: c.page, text: c.preview, score: s });
  }
  const top = [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit * 2);
  if (!top.length) return [];
  const info = new Map(store.db.prepare(`SELECT id, title FROM documents WHERE deleted_at = '' AND id IN (${top.map(() => '?').join(',')})`).all(...top.map((t) => t.docId)).map((d) => [d.id, d.title]));
  return top.filter((t) => info.has(t.docId)).slice(0, limit).map((t) => ({ ...t, title: info.get(t.docId), score: Math.round(t.score * 100) / 100 }));
}

/** As passagens que melhor respondem a uma pergunta, só dentro de certos documentos (por exemplo, os de uma coleção). */
export async function passages(q, { docIds, url, model, limit = 8, fetchImpl = fetch }) {
  const query = await queryVec(q, { url, model, fetchImpl });
  const ok = new Set(docIds);
  const top = load().filter((c) => ok.has(c.id) && c.v.length === query.length).map((c) => ({ ...c, score: dot(query, c.v) })).sort((a, b) => b.score - a.score).slice(0, limit);
  if (!top.length) return [];
  const info = new Map(store.db.prepare(`SELECT id, title FROM documents WHERE id IN (${[...new Set(top.map((t) => t.id))].map(() => '?').join(',')})`).all(...new Set(top.map((t) => t.id))).map((d) => [d.id, d.title]));
  return top.map((t) => ({ docId: t.id, title: info.get(t.id) || '', page: t.page, text: t.preview, score: Math.round(t.score * 100) / 100 }));
}
