/**
 * Documentos quase iguais (versões de um contrato, cópias com pequenas alterações): assinaturas MinHash do texto
 * e comparação por bandas (LSH). Complementa os duplicados exatos. As assinaturas guardam-se e só se refazem se o texto mudar.
 */
import * as store from './db.js';
import { norm, textHash } from './util.js';

export const PERMS = 64, SHINGLE = 4, BANDS = 16, ROWS = PERMS / BANDS, MIN_SIM = 0.8, MIN_WORDS = 60;

const SEEDS = (() => { const s = new Uint32Array(PERMS); let x = 0x9e3779b9; for (let i = 0; i < PERMS; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; s[i] = x; } return s; })();
const fnv = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
const mix = (h, seed) => { let v = Math.imul(h ^ seed, 0x85ebca6b) >>> 0; v ^= v >>> 13; v = Math.imul(v, 0xc2b2ae35) >>> 0; v ^= v >>> 16; return v >>> 0; };

/** Assinatura MinHash de um texto (null se for demasiado curto para comparar). */
export function signature(text) {
  const words = norm(String(text ?? '').slice(0, 300_000)).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length < MIN_WORDS) return null;
  const sig = new Uint32Array(PERMS).fill(0xffffffff);
  for (let i = 0; i + SHINGLE <= words.length; i++) {
    const h = fnv(words.slice(i, i + SHINGLE).join(' '));
    for (let k = 0; k < PERMS; k++) { const v = mix(h, SEEDS[k]); if (v < sig[k]) sig[k] = v; }
  }
  return sig;
}
export const toHex = (sig) => Buffer.from(sig.buffer, sig.byteOffset, sig.byteLength).toString('hex');
export const fromHex = (hex) => { const b = Buffer.from(hex, 'hex'); return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
/** Estimativa da semelhança (0 a 1) entre dois textos: fração de posições iguais nas assinaturas. */
export function similarity(a, b) { let same = 0; for (let i = 0; i < PERMS; i++) if (a[i] === b[i]) same++; return same / PERMS; }

/** Pares de assinaturas parecidas, sem comparar todos com todos. `items`: [{ id, sig }] */
export function findPairs(items, min = MIN_SIM) {
  const buckets = new Map();
  items.forEach((it, idx) => {
    for (let b = 0; b < BANDS; b++) {
      const key = b + ':' + Array.from(it.sig.subarray(b * ROWS, (b + 1) * ROWS)).join(',');
      (buckets.get(key) ?? buckets.set(key, []).get(key)).push(idx);
    }
  });
  const seen = new Set(), out = [];
  for (const list of buckets.values()) {
    if (list.length < 2 || list.length > 60) continue; // baldes enormes são texto-padrão (cabeçalhos iguais), não cópias
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const k = list[i] * 1e6 + list[j];
      if (seen.has(k)) continue;
      seen.add(k);
      const s = similarity(items[list[i]].sig, items[list[j]].sig);
      if (s >= min) out.push({ a: items[list[i]].id, b: items[list[j]].id, similarity: s });
    }
  }
  return out.sort((p, q) => q.similarity - p.similarity);
}

/* ---------- armazenamento e análise da biblioteca ---------- */
export const scan = { running: false, done: 0, total: 0 };

export async function scanLibrary() {
  if (scan.running) return false;
  const rows = store.db.prepare(
    `SELECT d.id, d.text_hash FROM documents d LEFT JOIN doc_sig s ON s.doc_id = d.id
     WHERE d.deleted_at = '' AND d.text_len >= 300 AND (s.doc_id IS NULL OR s.text_hash <> d.text_hash)`).all();
  Object.assign(scan, { running: true, done: 0, total: rows.length });
  (async () => {
    const put = store.db.prepare('INSERT INTO doc_sig (doc_id, text_hash, sig) VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET text_hash = excluded.text_hash, sig = excluded.sig');
    for (const r of rows) {
      try {
        const sig = signature(store.getContent(r.id));
        put.run(r.id, r.text_hash, sig ? toHex(sig) : '');
      } catch (e) { console.error('Assinatura falhou para', r.id, e.message); }
      scan.done++;
      if (scan.done % 10 === 0) await new Promise((res) => setImmediate(res)); // deixa o servidor responder a outros pedidos
    }
    scan.running = false;
  })();
  return true;
}

/** Pares quase iguais já analisados (os duplicados exatos ficam de fora: têm a sua própria lista). */
export function nearPairs(limit = 200) {
  const items = store.db.prepare(
    `SELECT s.doc_id AS id, s.sig, d.text_hash, d.sha256 FROM doc_sig s JOIN documents d ON d.id = s.doc_id WHERE d.deleted_at = '' AND s.sig <> ''`).all()
    .map((r) => ({ id: r.id, sig: fromHex(r.sig), text_hash: r.text_hash, sha: r.sha256 }));
  const byId = new Map(items.map((i) => [i.id, i]));
  const pairs = findPairs(items).filter((p) => { const a = byId.get(p.a), b = byId.get(p.b); return a.text_hash !== b.text_hash && a.sha !== b.sha; }).slice(0, limit);
  const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  const docs = ids.length ? store.db.prepare(`SELECT id, title, doc_date, ext, size, file_name, created_at FROM documents WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
  const info = new Map(docs.map((d) => [d.id, { id: d.id, title: d.title, date: d.doc_date, ext: d.ext, size: d.size, fileName: d.file_name, createdAt: d.created_at }]));
  return pairs.map((p) => ({ similarity: Math.round(p.similarity * 100), a: info.get(p.a), b: info.get(p.b) }));
}

/* ---------- aviso de «quase duplicado» no carregamento e na ficha ---------- */
/** Garante a assinatura dos documentos que ainda não a têm (no máximo `cap` de cada vez, para não bloquear o servidor). */
function fillMissing(cap = 150) {
  const rows = store.db.prepare(
    `SELECT d.id, d.text_hash FROM documents d LEFT JOIN doc_sig s ON s.doc_id = d.id
     WHERE d.deleted_at = '' AND d.text_len >= 300 AND (s.doc_id IS NULL OR s.text_hash <> d.text_hash) LIMIT ?`).all(cap);
  const put = store.db.prepare('INSERT INTO doc_sig (doc_id, text_hash, sig) VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET text_hash = excluded.text_hash, sig = excluded.sig');
  for (const r of rows) {
    try { const sig = signature(store.getContent(r.id)); put.run(r.id, r.text_hash, sig ? toHex(sig) : ''); } catch { /* ficará para a próxima */ }
  }
}

function nearBySig(sig, { exceptId = 0, sha = '', hash = '', limit = 3 } = {}) {
  fillMissing();
  const rows = store.db.prepare(
    `SELECT s.doc_id AS id, s.sig, d.title, d.ext, d.doc_date, d.sha256, d.text_hash FROM doc_sig s JOIN documents d ON d.id = s.doc_id
     WHERE d.deleted_at = '' AND s.sig <> ''`).all();
  const out = [];
  for (const r of rows) {
    if (r.id === exceptId || (sha && r.sha256 === sha) || (hash && r.text_hash === hash)) continue; // cópias exatas têm o seu próprio aviso
    const sim = similarity(sig, fromHex(r.sig));
    if (sim >= MIN_SIM) out.push({ id: r.id, title: r.title, ext: r.ext, date: r.doc_date, similarity: Math.round(sim * 100) });
  }
  return out.sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}

/** Documentos da biblioteca muito parecidos com um texto acabado de carregar (ainda não guardado). */
export function nearToText(text, { sha = '' } = {}) {
  try {
    const sig = signature(text);
    return sig ? nearBySig(sig, { sha, hash: textHash(text) }) : [];
  } catch (e) { console.error('Quase duplicados falhou:', e.message); return []; }
}

/** Documentos muito parecidos com um documento já guardado. */
export function nearToDoc(id) {
  const text = store.getContent(id);
  const sig = signature(text);
  return sig ? nearBySig(sig, { exceptId: id, hash: textHash(text) }) : [];
}
