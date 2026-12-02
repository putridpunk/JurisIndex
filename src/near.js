/**
 * Documentos quase iguais (versões de um contrato, cópias com pequenas alterações): assinaturas MinHash do texto
 * e comparação por bandas (LSH). Complementa os duplicados exatos. As assinaturas guardam-se e só se refazem se o texto mudar.
 */
import * as store from './db.js';
import { norm, textHash } from './util.js';

export const PERMS = 64, SHINGLE = 4, BANDS = 16, ROWS = PERMS / BANDS, MIN_SIM = 0.8, MIN_WORDS = 60;

const fnv = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } return h >>> 0; };
const mix = (h, seed) => { let v = Math.imul(h ^ seed, 0x85ebca6b) >>> 0; v ^= v >>> 13; v = Math.imul(v, 0xc2b2ae35) >>> 0; v ^= v >>> 16; return v >>> 0; };

/** Assinatura MinHash de um texto (null se for demasiado curto para comparar). */
export function signature(text) {
  // uma só passagem pelo texto: cada palavra (letras e algarismos, sem acentos) vira um número, sem criar listas nem textos intermédios
  const s = norm(String(text ?? '').slice(0, 300_000));
  const hw = new Uint32Array((s.length >> 1) + 2);
  let n = 0, h = 0x811c9dc5, inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57)) { h = Math.imul(h ^ c, 0x01000193); inWord = true; }
    else if (inWord) { hw[n++] = h >>> 0; h = 0x811c9dc5; inWord = false; }
  }
  if (inWord) hw[n++] = h >>> 0;
  if (n < MIN_WORDS) return null;
  // o número de cada grupo de 4 palavras junta-se sem criar texto novo
  const sig = new Uint32Array(PERMS).fill(0xffffffff);
  for (let i = 0; i + SHINGLE <= n; i++) {
    let h1 = 0x811c9dc5;
    for (let k = 0; k < SHINGLE; k++) h1 = Math.imul(h1 ^ hw[i + k], 0x01000193);
    h1 >>>= 0;
    const h2 = (mix(h1, 0x9e3779b9) | 1) >>> 0; // duas funções de dispersão dão as 64 («h1 + k·h2»): bem mais barato que 64 misturas
    for (let k = 0, v = h1; k < PERMS; k++, v = (v + h2) >>> 0) if (v < sig[k]) sig[k] = v;
  }
  return sig;
}
/** A versão vai à frente do que se guarda: assinaturas de um algoritmo antigo não se comparam com as novas e são refeitas. */
export const SIG_V = '2:';
const pack = (sig) => (sig ? SIG_V + toHex(sig) : '');
export const toHex = (sig) => Buffer.from(sig.buffer, sig.byteOffset, sig.byteLength).toString('hex');
export const fromHex = (hex) => { const b = Buffer.from(hex.startsWith(SIG_V) ? hex.slice(SIG_V.length) : hex, 'hex'); return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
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

const PUT = 'INSERT INTO doc_sig (doc_id, text_hash, sig) VALUES (?,?,?) ON CONFLICT(doc_id) DO UPDATE SET text_hash = excluded.text_hash, sig = excluded.sig';
/** Documentos sem assinatura, com o texto mudado ou com uma assinatura de versão antiga. */
const PENDING = `SELECT d.id, d.text_hash FROM documents d LEFT JOIN doc_sig s ON s.doc_id = d.id
  WHERE d.deleted_at = '' AND d.text_len >= 300 AND (s.doc_id IS NULL OR s.text_hash <> d.text_hash OR (s.sig <> '' AND s.sig NOT LIKE '${SIG_V}%'))`;
const sigCache = new Map(); // id → { hex, sig }: a assinatura só é lida do texto hexadecimal uma vez

function saveSignature(id, textHashValue) {
  const sig = signature(store.getContent(id));
  store.db.prepare(PUT).run(id, textHashValue, pack(sig));
}

export async function scanLibrary() {
  if (scan.running) return false;
  const rows = store.db.prepare(PENDING).all();
  Object.assign(scan, { running: true, done: 0, total: rows.length });
  (async () => {
    let t0 = Date.now();
    for (const r of rows) {
      try { saveSignature(r.id, r.text_hash); } catch (e) { console.error('Assinatura falhou para', r.id, e.message); }
      scan.done++;
      if (Date.now() - t0 > 20) { await new Promise((res) => setImmediate(res)); t0 = Date.now(); } // cede o lugar ao servidor a cada ~20 ms de trabalho
    }
    scan.running = false;
  })();
  return true;
}

/** Assinatura de um documento acabado de guardar, logo a seguir à resposta (assim o aviso de quase duplicado nunca espera por ela). */
export function queueSignature(id) {
  setImmediate(() => {
    try {
      const r = store.db.prepare('SELECT text_hash, text_len FROM documents WHERE id = ?').get(id);
      if (r && r.text_len >= 300) saveSignature(id, r.text_hash);
    } catch (e) { console.error('Assinatura falhou para', id, e.message); }
  });
}

/** Completa em segundo plano, ao arrancar, as assinaturas que faltam (documentos antigos ou de uma versão anterior). */
export function startNearIndex(delayMs = 5000) {
  setTimeout(() => { scanLibrary().catch((e) => console.error(e.message)); }, delayMs).unref();
}

const sigRows = (cols) => store.db.prepare(
  `SELECT s.doc_id AS id, s.sig, d.text_hash, d.sha256${cols} FROM doc_sig s JOIN documents d ON d.id = s.doc_id WHERE d.deleted_at = '' AND s.sig LIKE '${SIG_V}%'`).all();
const decode = (id, hex) => { let c = sigCache.get(id); if (!c || c.hex !== hex) sigCache.set(id, (c = { hex, sig: fromHex(hex) })); return c.sig; };

/** Pares quase iguais já analisados (os duplicados exatos ficam de fora: têm a sua própria lista). */
export function nearPairs(limit = 200) {
  const items = sigRows('').map((r) => ({ id: r.id, sig: decode(r.id, r.sig), text_hash: r.text_hash, sha: r.sha256 }));
  const byId = new Map(items.map((i) => [i.id, i]));
  const pairs = findPairs(items).filter((p) => { const a = byId.get(p.a), b = byId.get(p.b); return a.text_hash !== b.text_hash && a.sha !== b.sha; }).slice(0, limit);
  const ids = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  const docs = ids.length ? store.db.prepare(`SELECT id, title, doc_date, ext, size, file_name, created_at FROM documents WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
  const info = new Map(docs.map((d) => [d.id, { id: d.id, title: d.title, date: d.doc_date, ext: d.ext, size: d.size, fileName: d.file_name, createdAt: d.created_at }]));
  return pairs.map((p) => ({ similarity: Math.round(p.similarity * 100), a: info.get(p.a), b: info.get(p.b) }));
}

/* ---------- aviso de «quase duplicado» no carregamento e na ficha ---------- */
function nearBySig(sig, { exceptId = 0, sha = '', hash = '', limit = 3 } = {}) {
  const out = [];
  for (const r of sigRows(', d.title, d.ext, d.doc_date')) {
    if (r.id === exceptId || (sha && r.sha256 === sha) || (hash && r.text_hash === hash)) continue; // cópias exatas têm o seu próprio aviso
    const sim = similarity(sig, decode(r.id, r.sig));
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

/** Documentos muito parecidos com um documento já guardado (usa a assinatura guardada, se estiver em dia). */
export function nearToDoc(id) {
  const row = store.db.prepare('SELECT d.text_hash, s.sig, s.text_hash AS sig_hash FROM documents d LEFT JOIN doc_sig s ON s.doc_id = d.id WHERE d.id = ?').get(id);
  if (!row) return [];
  if (row.sig && row.sig.startsWith(SIG_V) && row.sig_hash === row.text_hash) return nearBySig(decode(id, row.sig), { exceptId: id, hash: row.text_hash });
  if (row.sig === '' && row.sig_hash === row.text_hash) return []; // texto curto demais para comparar
  const text = store.getContent(id);
  const sig = signature(text);
  return sig ? nearBySig(sig, { exceptId: id, hash: textHash(text) }) : [];
}
