import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { norm, chunkPlain, textHash, ptVariants, topTerms, editDistance, textQuality } from './util.js';
import { pieceKind } from './pieces.js';
import { analyzeLegal, findArticles, findCourt, findRelator } from './legal.js';

export { norm };
export const DATA_DIR = path.resolve(process.env.JURIS_DATA || 'data');
export const FILES_DIR = path.join(DATA_DIR, 'files');
export const TMP_DIR = path.join(DATA_DIR, 'tmp');
export const DB_FILE = path.join(DATA_DIR, 'jurisindex.db');
for (const d of [DATA_DIR, FILES_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true });

/** Cada página do texto é uma linha do índice, com rowid = documento * PAGE_BASE + página. */
export const PAGE_BASE = 100000;

/* ---------- ligação (substituível: o restauro de cópias de segurança reabre a base de dados) ---------- */
let conn;
export const db = new Proxy({}, {
  get(_, p) {
    const v = conn[p];
    return typeof v === 'function' ? v.bind(conn) : v;
  },
});
function openConn(file) {
  const c = new DatabaseSync(file);
  c.function('jnorm', { deterministic: true }, (v) => norm(v ?? '')); // ordenação sem maiúsculas nem acentos
  c.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return c;
}
/** Sobe sempre que o esquema muda; ao atualizar uma biblioteca antiga, guarda-se antes uma cópia. */
export const SCHEMA_VERSION = 5;
const KEEP_PRE_MIGRATION = 3;

function preMigrationBackup() {
  if (!fs.existsSync(DB_FILE) || fs.statSync(DB_FILE).size === 0) return null;
  let c;
  try {
    c = new DatabaseSync(DB_FILE, { readOnly: true });
    const ver = c.prepare('PRAGMA user_version').get().user_version;
    const hasDocs = !!c.prepare("SELECT 1 FROM sqlite_master WHERE name = 'documents'").get();
    if (!hasDocs || ver >= SCHEMA_VERSION) return null;
    const dir = path.join(DATA_DIR, '_antes-da-atualizacao');
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, `jurisindex-v${ver}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    c.prepare('VACUUM INTO ?').run(out);
    const old = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort();
    for (const f of old.slice(0, Math.max(0, old.length - KEEP_PRE_MIGRATION))) fs.rmSync(path.join(dir, f), { force: true });
    return out;
  } catch (e) {
    console.error('Não foi possível guardar a cópia antes da atualização:', e.message);
    return null;
  } finally {
    try { c?.close(); } catch { /* já fechada */ }
  }
}

export function init() {
  preMigrationBackup();
  conn = openConn(DB_FILE);
  migrate();
  conn.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}
export function closeDb() {
  conn.close();
}
export function reopenDb() {
  conn.close();
  init();
}

/* ---------- esquema e migrações ---------- */
function migrate() {
  db.exec(`
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  title_sort TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  nature TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  doc_date TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  ext TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  text_len INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  favorite INTEGER NOT NULL DEFAULT 0,
  last_accessed_at TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  deleted_at TEXT NOT NULL DEFAULT '',
  paged INTEGER NOT NULL DEFAULT 0,
  page_count INTEGER NOT NULL DEFAULT 0,
  text_hash TEXT NOT NULL DEFAULT '',
  ocr_status TEXT NOT NULL DEFAULT '',
  ocr_progress TEXT NOT NULL DEFAULT ''
);`);
  const cols = new Set(db.prepare('PRAGMA table_info(documents)').all().map((c) => c.name));
  const add = (name, ddl) => cols.has(name) || db.exec(`ALTER TABLE documents ADD COLUMN ${name} ${ddl}`);
  add('favorite', 'INTEGER NOT NULL DEFAULT 0');
  add('last_accessed_at', "TEXT NOT NULL DEFAULT ''");
  add('notes', "TEXT NOT NULL DEFAULT ''");
  add('deleted_at', "TEXT NOT NULL DEFAULT ''");
  add('paged', 'INTEGER NOT NULL DEFAULT 0');
  add('page_count', 'INTEGER NOT NULL DEFAULT 0');
  add('text_hash', "TEXT NOT NULL DEFAULT ''");
  add('ocr_status', "TEXT NOT NULL DEFAULT ''");
  add('ocr_progress', "TEXT NOT NULL DEFAULT ''");
  add('derived_v', 'INTEGER NOT NULL DEFAULT 0');
  add('tribunal', "TEXT NOT NULL DEFAULT ''");
  add('relator', "TEXT NOT NULL DEFAULT ''");
  add('saved_by', "TEXT NOT NULL DEFAULT ''");
  add('file_created', "TEXT NOT NULL DEFAULT ''");
  add('piece', "TEXT NOT NULL DEFAULT ''"); // tipo de peça processual reconhecido (acusação, contestação…)
  add('ocr_quality', 'INTEGER NOT NULL DEFAULT -1'); // % de palavras limpas no texto lido por OCR (-1 = não aplicável ou texto curto)

  db.exec(`
CREATE INDEX IF NOT EXISTS idx_doc_nature ON documents(nature);
CREATE INDEX IF NOT EXISTS idx_doc_created ON documents(created_at);
CREATE INDEX IF NOT EXISTS idx_doc_sha ON documents(sha256);
CREATE INDEX IF NOT EXISTS idx_doc_deleted ON documents(deleted_at);
CREATE INDEX IF NOT EXISTS idx_doc_filesize ON documents(file_name, size);
CREATE INDEX IF NOT EXISTS idx_doc_texthash ON documents(text_hash);

CREATE TABLE IF NOT EXISTS terms (
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,            -- keyword | tag | author
  term TEXT NOT NULL,
  norm TEXT NOT NULL,
  PRIMARY KEY (doc_id, kind, norm)
);
CREATE INDEX IF NOT EXISTS idx_terms_lookup ON terms(kind, norm);

CREATE TABLE IF NOT EXISTS refs (
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,            -- id (identifica o documento) | cite (citado pelo documento)
  type TEXT NOT NULL,            -- diploma | processo | ecli
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (doc_id, kind, key)
);
CREATE INDEX IF NOT EXISTS idx_refs_key ON refs(kind, key);

CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collection_docs (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  added_at TEXT NOT NULL,
  PRIMARY KEY (collection_id, doc_id)
);
CREATE INDEX IF NOT EXISTS idx_cd_doc ON collection_docs(doc_id);

CREATE TABLE IF NOT EXISTS saved_searches (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  route TEXT NOT NULL,
  query TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS search_history (id INTEGER PRIMARY KEY, q TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS watch_seen (
  path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime INTEGER NOT NULL,
  status TEXT NOT NULL, doc_id INTEGER, note TEXT NOT NULL DEFAULT '', at TEXT NOT NULL
);

-- metadados e notas: índice pequeno, reescrito sempre que a ficha muda
CREATE VIRTUAL TABLE IF NOT EXISTS search_meta USING fts5(
  title, author, keywords, description, nature, tags, notes, ids,
  tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);
-- texto integral, uma linha por página: nunca é reescrito ao editar a ficha
CREATE VIRTUAL TABLE IF NOT EXISTS search_pages USING fts5(
  content, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3'
);`);

  db.exec(`
CREATE TABLE IF NOT EXISTS annotations (
  id INTEGER PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,            -- excerpt (citação guardada) | note (nota de página)
  page INTEGER NOT NULL DEFAULT 0,
  quote TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ann_doc ON annotations(doc_id);
CREATE TABLE IF NOT EXISTS doc_history (
  id INTEGER PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  at TEXT NOT NULL, field TEXT NOT NULL, old TEXT NOT NULL DEFAULT '', new TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_hist_doc ON doc_history(doc_id, id);
CREATE TABLE IF NOT EXISTS articles (
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  code_key TEXT NOT NULL, code_label TEXT NOT NULL, art TEXT NOT NULL, n INTEGER NOT NULL,
  PRIMARY KEY (doc_id, code_key, art)
);
CREATE INDEX IF NOT EXISTS idx_art ON articles(code_key, art);
CREATE TABLE IF NOT EXISTS doc_tf (
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  term TEXT NOT NULL, tf INTEGER NOT NULL,
  PRIMARY KEY (doc_id, term)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_tf_term ON doc_tf(term);
CREATE TABLE IF NOT EXISTS deadlines (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  due_date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'prazo',
  note TEXT NOT NULL DEFAULT '',
  doc_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL,
  remind_days INTEGER NOT NULL DEFAULT 7,
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deadline_due ON deadlines(done, due_date);
CREATE TABLE IF NOT EXISTS clauses (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  source_doc_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS drawings (
  id INTEGER PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page INTEGER NOT NULL,
  color TEXT NOT NULL,
  width TEXT NOT NULL,
  points TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drawings_doc ON drawings(doc_id, page);
CREATE TABLE IF NOT EXISTS doc_sig (
  doc_id INTEGER PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  text_hash TEXT NOT NULL,
  sig TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS decisions (
  doc_id INTEGER PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  question TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL DEFAULT '',
  grounds TEXT NOT NULL DEFAULT '',
  norms TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emb_docs (
  doc_id INTEGER PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  text_hash TEXT NOT NULL,
  model TEXT NOT NULL,
  n INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS embeddings (
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk INTEGER NOT NULL,
  page INTEGER NOT NULL,
  preview TEXT NOT NULL,
  vec BLOB NOT NULL,
  PRIMARY KEY (doc_id, chunk)
);
CREATE TABLE IF NOT EXISTS emb_items (
  kind TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  text_hash TEXT NOT NULL,
  model TEXT NOT NULL,
  vec BLOB NOT NULL,
  PRIMARY KEY (kind, item_id)
);
CREATE TABLE IF NOT EXISTS diploma_checks (
  key TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  checked_at TEXT NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS vocab_pages USING fts5vocab(search_pages, 'row');
CREATE VIRTUAL TABLE IF NOT EXISTS vocab_meta USING fts5vocab(search_meta, 'row');
`);

  const annCols = new Set(db.prepare('PRAGMA table_info(annotations)').all().map((c) => c.name));
  const ssCols = new Set(db.prepare('PRAGMA table_info(saved_searches)').all().map((c) => c.name));
  if (!ssCols.has('seen_at')) {
    db.exec("ALTER TABLE saved_searches ADD COLUMN seen_at TEXT NOT NULL DEFAULT ''");
    db.exec("UPDATE saved_searches SET seen_at = created_at WHERE seen_at = ''");
  }
  if (!annCols.has('rects')) db.exec("ALTER TABLE annotations ADD COLUMN rects TEXT NOT NULL DEFAULT ''");
  if (!annCols.has('color')) db.exec("ALTER TABLE annotations ADD COLUMN color TEXT NOT NULL DEFAULT ''");

  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'fts'").get()) migrateFromV1();
}

/** Bases de dados criadas antes da separação do texto por páginas. */
function migrateFromV1() {
  tx(() => {
    for (const { id } of db.prepare('SELECT id FROM documents').all()) {
      const content = db.prepare('SELECT content FROM fts WHERE rowid = ?').get(id)?.content ?? '';
      const pages = chunkPlain(content);
      writePages(id, pages);
      db.prepare('UPDATE documents SET paged = 0, page_count = ?, text_hash = ? WHERE id = ?').run(pages.length, textHash(content), id);
      indexLegal(id, content);
      reindexMeta(id);
    }
    db.exec('DROP TABLE fts');
  });
}

/* ---------- utilitários ---------- */
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
const now = () => new Date().toISOString();

/** Regista uma alteração na ficha (só se o valor mudou). */
function logChange(id, field, oldV, newV) {
  const a = String(oldV ?? ''), b = String(newV ?? '');
  if (a === b) return;
  db.prepare('INSERT INTO doc_history (doc_id, at, field, old, new) VALUES (?,?,?,?,?)').run(id, now(), field, a.slice(0, 400), b.slice(0, 400));
}
const logDiff = (id, rows) => rows.forEach(([f, o, n]) => logChange(id, f, o, n));
const placeholders = (n) => Array.from({ length: n }, () => '?').join(',');

const splitList = (v, re) =>
  [...new Set((Array.isArray(v) ? v : String(v ?? '').split(re)).map((x) => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean))];
export const splitKeywords = (v) => splitList(v, /[,;\n]+/);
export const splitAuthors = (v) => splitList(v, /[;\n]+/);

function setTerms(id, kind, list) {
  db.prepare('DELETE FROM terms WHERE doc_id = ? AND kind = ?').run(id, kind);
  const ins = db.prepare('INSERT OR IGNORE INTO terms (doc_id, kind, term, norm) VALUES (?,?,?,?)');
  for (const t of list) ins.run(id, kind, t, norm(t));
}

function termsOf(ids) {
  const out = new Map(ids.map((i) => [i, { keywords: [], tags: [], authors: [] }]));
  if (!ids.length) return out;
  for (const r of db.prepare(`SELECT doc_id, kind, term FROM terms WHERE doc_id IN (${placeholders(ids.length)}) ORDER BY rowid`).all(...ids)) {
    const o = out.get(r.doc_id);
    (r.kind === 'keyword' ? o.keywords : r.kind === 'tag' ? o.tags : o.authors).push(r.term);
  }
  return out;
}

const publicRow = (r, t) => ({
  id: r.id, title: r.title, author: r.author, nature: r.nature, description: r.description,
  date: r.doc_date, source: r.source, category: r.category, fileName: r.file_name, ext: r.ext, mime: r.mime,
  size: r.size, textLength: r.text_len, createdAt: r.created_at, updatedAt: r.updated_at,
  favorite: !!r.favorite, lastAccessedAt: r.last_accessed_at || '', deletedAt: r.deleted_at || '',
  paged: !!r.paged, pageCount: r.page_count, ocrStatus: r.ocr_status, ocrProgress: r.ocr_progress,
  piece: r.piece || '', ocrQuality: r.ocr_quality ?? -1,
  tribunal: r.tribunal || '', relator: r.relator || '', savedBy: r.saved_by || '', fileCreated: r.file_created || '',
  keywords: t.keywords, tags: t.tags, authors: t.authors,
});
const rowsToDocs = (rows) => {
  const t = termsOf(rows.map((r) => r.id));
  return rows.map((r) => publicRow(r, t.get(r.id)));
};

/* ---------- texto por páginas, identificadores jurídicos, índice de metadados ---------- */
function writePages(id, pages) {
  const lo = id * PAGE_BASE;
  // consultar a tabela de conteúdo do FTS5 (indexada) é muito mais rápido do que um intervalo de rowid na tabela virtual, que a lê toda
  if (db.prepare('SELECT 1 FROM search_pages_content WHERE id BETWEEN ? AND ? LIMIT 1').get(lo, lo + PAGE_BASE - 1)) db.prepare('DELETE FROM search_pages WHERE rowid BETWEEN ? AND ?').run(lo, lo + PAGE_BASE - 1);
  const ins = db.prepare('INSERT INTO search_pages (rowid, content) VALUES (?, ?)');
  const max = PAGE_BASE - 1;
  const list = pages.length > max ? [...pages.slice(0, max - 1), pages.slice(max - 1).join('\n\n')] : pages;
  list.forEach((p, i) => p && ins.run(lo + i + 1, p));
}

export function getPages(id) {
  const lo = id * PAGE_BASE;
  const n = db.prepare('SELECT page_count FROM documents WHERE id = ?').get(id)?.page_count ?? 0;
  const out = Array.from({ length: n }, () => '');
  for (const r of db.prepare('SELECT id - ? AS page, c0 AS content FROM search_pages_content WHERE id BETWEEN ? AND ?').all(lo, lo + 1, lo + PAGE_BASE - 1)) {
    if (r.page >= 1 && r.page <= n) out[r.page - 1] = r.content;
  }
  return out;
}
export const getContent = (id) => getPages(id).filter(Boolean).join('\n\n');

function indexLegal(id, text) {
  const d = db.prepare('SELECT nature, title, ocr_status FROM documents WHERE id = ?').get(id);
  const { ids, cites } = analyzeLegal(text, { nature: d.nature, title: d.title });
  db.prepare('DELETE FROM refs WHERE doc_id = ?').run(id);
  const ins = db.prepare('INSERT OR IGNORE INTO refs (doc_id, kind, type, key, label) VALUES (?,?,?,?,?)');
  for (const r of ids) ins.run(id, 'id', r.type, r.key, r.label);
  for (const r of cites) ins.run(id, 'cite', r.type, r.key, r.label);

  db.prepare('DELETE FROM articles WHERE doc_id = ?').run(id);
  const insA = db.prepare('INSERT OR IGNORE INTO articles (doc_id, code_key, code_label, art, n) VALUES (?,?,?,?,?)');
  for (const a of findArticles(text)) insA.run(id, a.codeKey, a.codeLabel, a.art, a.n);

  db.prepare('DELETE FROM doc_tf WHERE doc_id = ?').run(id);
  const insT = db.prepare('INSERT OR IGNORE INTO doc_tf (doc_id, term, tf) VALUES (?,?,?)');
  for (const [t, c] of topTerms(text)) insT.run(id, t, c);
  const judged = /^(jurisprudencia|sentenca|despacho)/.test(norm(d.nature)) || /relator/i.test(text.slice(0, 4000));
  const head = text.slice(0, 6000).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 40).join('\n').slice(0, 4000);
  db.prepare('UPDATE documents SET derived_v = 2, tribunal = ?, relator = ?, piece = ?, ocr_quality = ? WHERE id = ?')
    .run(judged ? findCourt(text) : '', judged ? findRelator(text) : '', pieceKind(head)?.tipo || '', d.ocr_status === 'done' ? textQuality(text) : -1, id);
}

function reindexMeta(id) {
  const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  const t = termsOf([id]).get(id);
  const ids = db.prepare("SELECT label FROM refs WHERE doc_id = ? AND kind = 'id'").all(id).map((r) => r.label).join(' · ');
  db.prepare('DELETE FROM search_meta WHERE rowid = ?').run(id);
  db.prepare('INSERT INTO search_meta (rowid, title, author, keywords, description, nature, tags, notes, ids) VALUES (?,?,?,?,?,?,?,?,?)').run(
    id, d.title, d.author, t.keywords.join(', '), d.description, d.nature, t.tags.join(', '), d.notes, ids,
  );
}

/* ---------- CRUD ---------- */
export function createDocument(meta, file, pages) {
  const text = pages.join('\n\n');
  return tx(() => {
    const ts = now();
    const r = db
      .prepare(
        `INSERT INTO documents (title,title_sort,author,nature,description,doc_date,source,category,
          file_name,stored_name,ext,mime,size,sha256,text_len,created_at,updated_at,paged,page_count,text_hash,ocr_status,saved_by,file_created)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        meta.title, norm(meta.title), meta.author, meta.nature, meta.description, meta.date, meta.source, meta.category,
        file.fileName, file.storedName, file.ext, file.mime, file.size, file.sha256, text.length, ts, ts,
        file.paged ? 1 : 0, pages.length, textHash(text), file.ocrStatus || '', String(file.savedBy || '').slice(0, 200), /^\d{4}-\d{2}-\d{2}$/.test(file.fileCreated || '') ? file.fileCreated : '',
      );
    const id = Number(r.lastInsertRowid);
    setTerms(id, 'keyword', meta.keywords);
    setTerms(id, 'tag', meta.tags);
    setTerms(id, 'author', splitAuthors(meta.author));
    writePages(id, pages);
    indexLegal(id, text);
    reindexMeta(id);
    logChange(id, 'Documento', '', 'Adicionado à biblioteca');
    return id;
  });
}

/** Guarda «Guardado por» e «Ficheiro criado em» só onde ainda estão vazios (releitura dos dados); não conta como edição. */
export function setFileInfo(id, savedBy, fileCreated) {
  const sb = String(savedBy || '').slice(0, 200), fc = /^\d{4}-\d{2}-\d{2}$/.test(fileCreated || '') ? fileCreated : '';
  if (sb) db.prepare("UPDATE documents SET saved_by = ? WHERE id = ? AND saved_by = ''").run(sb, id);
  if (fc) db.prepare("UPDATE documents SET file_created = ? WHERE id = ? AND file_created = ''").run(fc, id);
}

/** `auto`: alteração feita pela releitura dos dados (fica no histórico com «(releitura)» e não conta como edição manual). */
export function updateDocument(id, meta, { auto = false } = {}) {
  return tx(() => {
    const old = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
    if (!old) return false;
    const oldT = termsOf([id]).get(id);
    db.prepare(
      `UPDATE documents SET title=?, title_sort=?, author=?, nature=?, description=?, doc_date=?, source=?, category=?, updated_at=? WHERE id=?`,
    ).run(meta.title, norm(meta.title), meta.author, meta.nature, meta.description, meta.date, meta.source, meta.category, now(), id);
    setTerms(id, 'keyword', meta.keywords);
    setTerms(id, 'tag', meta.tags);
    setTerms(id, 'author', splitAuthors(meta.author));
    const lab = (s) => (auto ? s + ' (releitura)' : s);
    logDiff(id, [[lab('Título'), old.title, meta.title], [lab('Autor'), old.author, meta.author], [lab('Natureza'), old.nature, meta.nature],
      [lab('Data'), old.doc_date, meta.date], [lab('Fonte'), old.source, meta.source], [lab('Categoria'), old.category, meta.category],
      [lab('Descrição'), old.description, meta.description], [lab('Palavras-chave'), oldT.keywords.join(', '), meta.keywords.join(', ')],
      [lab('Etiquetas'), oldT.tags.join(', '), meta.tags.join(', ')]]);
    if (old.nature !== meta.nature || old.title !== meta.title) indexLegal(id, getContent(id));
    reindexMeta(id);
    return true;
  });
}

export function setNotes(id, notes) {
  return tx(() => {
    const before = db.prepare('SELECT notes FROM documents WHERE id = ?').get(id)?.notes;
    const r = db.prepare('UPDATE documents SET notes = ?, updated_at = ? WHERE id = ?').run(String(notes).slice(0, 20000), now(), id);
    if (!r.changes) return false;
    logChange(id, 'Notas', before, String(notes).slice(0, 20000));
    reindexMeta(id);
    return true;
  });
}

/** Substitui o ficheiro (e o texto) mantendo os metadados. */
export function replaceFile(id, file, pages) {
  const text = pages.join('\n\n');
  return tx(() => {
    const prev = db.prepare('SELECT file_name FROM documents WHERE id = ?').get(id);
    const r = db
      .prepare(
        `UPDATE documents SET file_name=?, stored_name=?, ext=?, mime=?, size=?, sha256=?, text_len=?, paged=?, page_count=?, text_hash=?,
           ocr_status=?, ocr_progress='', updated_at=? WHERE id=?`,
      )
      .run(file.fileName, file.storedName, file.ext, file.mime, file.size, file.sha256, text.length, file.paged ? 1 : 0, pages.length, textHash(text), file.ocrStatus || '', now(), id);
    if (!r.changes) return false;
    writePages(id, pages);
    indexLegal(id, text);
    reindexMeta(id);
    logChange(id, 'Ficheiro', prev?.file_name, file.fileName + ' (substituído)');
    return true;
  });
}

/** Atualiza só o texto (ex.: depois do OCR). */
export function setPages(id, pages, { ocrStatus, paged = true } = {}) {
  const text = pages.join('\n\n');
  return tx(() => {
    db.prepare('UPDATE documents SET text_len=?, page_count=?, text_hash=?, paged=?, ocr_status=?, ocr_progress=?, updated_at=? WHERE id=?')
      .run(text.length, pages.length, textHash(text), paged ? 1 : 0, ocrStatus ?? '', '', now(), id);
    writePages(id, pages);
    indexLegal(id, text);
    reindexMeta(id);
    if (ocrStatus === 'done') logChange(id, 'Texto', '', 'Lido por OCR');
  });
}

export const setOcr = (id, status, progress = '') =>
  db.prepare('UPDATE documents SET ocr_status = ?, ocr_progress = ? WHERE id = ?').run(status, progress, id);
export const pendingOcr = () =>
  db.prepare("SELECT id FROM documents WHERE ocr_status IN ('pending','running') AND deleted_at = ''").all().map((r) => r.id);

/* ---------- lixeira ---------- */
export function softDelete(ids) {
  return tx(() => ids.reduce((n, id) => {
    const c = Number(db.prepare("UPDATE documents SET deleted_at = ? WHERE id = ? AND deleted_at = ''").run(now(), id).changes);
    if (c) logChange(id, 'Estado', '', 'Enviado para a lixeira');
    return n + c;
  }, 0));
}
export function restore(ids) {
  return tx(() => ids.reduce((n, id) => {
    const c = Number(db.prepare("UPDATE documents SET deleted_at = '' WHERE id = ? AND deleted_at <> ''").run(id).changes);
    if (c) logChange(id, 'Estado', 'Na lixeira', 'Restaurado');
    return n + c;
  }, 0));
}
/** Elimina definitivamente; devolve os nomes dos ficheiros a apagar do disco. */
export function purge(ids) {
  return tx(() => {
    const names = [];
    for (const id of ids) {
      const d = db.prepare('SELECT stored_name FROM documents WHERE id = ?').get(id);
      if (!d) continue;
      db.prepare('DELETE FROM search_meta WHERE rowid = ?').run(id);
      const lo = id * PAGE_BASE; // só varre o índice se o documento tiver páginas (a consulta ao índice de texto é lenta)
      if (db.prepare('SELECT 1 FROM search_pages_content WHERE id BETWEEN ? AND ? LIMIT 1').get(lo, lo + PAGE_BASE - 1)) db.prepare('DELETE FROM search_pages WHERE rowid BETWEEN ? AND ?').run(lo, lo + PAGE_BASE - 1);
      db.prepare('DELETE FROM documents WHERE id = ?').run(id);
      names.push(d.stored_name);
    }
    // um ficheiro partilhado por outro documento (mesmo conteúdo) não pode ser apagado
    return [...new Set(names)].filter((n) => !storedNameInUse(n));
  });
}
export const trashIds = () => db.prepare("SELECT id FROM documents WHERE deleted_at <> ''").all().map((r) => r.id);
export const oldTrashIds = (days) =>
  db.prepare("SELECT id FROM documents WHERE deleted_at <> '' AND deleted_at < ?").all(new Date(Date.now() - days * 864e5).toISOString()).map((r) => r.id);
export const listTrash = () => rowsToDocs(db.prepare("SELECT * FROM documents WHERE deleted_at <> '' ORDER BY deleted_at DESC").all());

export const getRow = (id) => db.prepare('SELECT * FROM documents WHERE id = ?').get(id);

export function getDocument(id) {
  const r = getRow(id);
  if (!r) return null;
  const d = publicRow(r, termsOf([id]).get(id));
  d.notes = r.notes;
  d.identifiers = db.prepare("SELECT type, key, label FROM refs WHERE doc_id = ? AND kind = 'id' ORDER BY rowid").all(id);
  d.collections = collectionsOfDoc(id);
  return d;
}

export const normTitle = (t) => norm(t);
export const findByHash = (sha) =>
  db.prepare("SELECT id, title FROM documents WHERE sha256 = ? AND deleted_at = '' LIMIT 1").get(sha) ?? null;

/** Pré-verificação barata (nome + tamanho) para não reenviar ficheiros já importados. */
export function knownFiles(list) {
  const st = db.prepare("SELECT 1 FROM documents WHERE file_name = ? AND size = ? AND deleted_at = '' LIMIT 1");
  return list.map((f) => Number.isFinite(Number(f?.size)) && !!f?.name && !!st.get(String(f.name), Number(f.size))); // entradas inválidas contam como desconhecidas
}

/* ---------- pesquisa ---------- */
function tokenExprs(input) {
  const out = [];
  const s = String(input ?? '').normalize('NFC');
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(s))) {
    const toks = (m[1] ?? m[2]).match(/[\p{L}\p{N}]+/gu);
    if (!toks) continue;
    if (toks.length > 1) out.push(`"${toks.join(' ')}"`);
    else {
      const vs = toks[0].length >= 2 ? ptVariants(toks[0]) : [toks[0]];
      out.push('(' + vs.map((v) => `"${v}"${v.length >= 2 ? '*' : ''}`).join(' OR ') + ')');
    }
  }
  return out;
}

const FIELD_COLS = { title: 'title', author: 'author', keywords: 'keywords tags', description: 'description', nature: 'nature' };
/** Digitalizações já lidas por OCR mas com pouco texto (menos de 40 caracteres por página) ou com muitas «palavras» que não o são. */
const WEAK_OCR = '(d.text_len < 40 * max(d.page_count, 1) OR (d.ocr_quality >= 0 AND d.ocr_quality < 70))';
const SORT_NAMES =['title', 'author', 'nature', 'date', 'added'];
/** Expressão de ordenação (uma só coluna), usada tanto na paginação por posição como por cursor. */
const keyExpr = (sort, dir) =>
  ({
    title: 'd.title_sort',
    author: 'jnorm(d.author)',
    nature: 'jnorm(d.nature)',
    added: 'd.created_at',
    // sem data fica sempre no fim
    date: `CASE WHEN d.doc_date = '' THEN '${dir === 'DESC' ? '' : 'zzzz'}' ELSE d.doc_date END`,
  })[sort];
const MARK = (s) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');

export function search(p = {}) {
  const qTok = tokenExprs(p.q);
  const fieldTok = Object.fromEntries([...Object.keys(FIELD_COLS), 'content'].map((k) => [k, tokenExprs(p[k])]));

  // conjuntos de documentos candidatos; cada critério reduz o conjunto (interseção)
  const sets = [];
  const sargs = [];
  for (const t of qTok) {
    sets.push('SELECT id FROM (SELECT rowid AS id FROM search_meta WHERE search_meta MATCH ? UNION SELECT rowid / 100000 FROM search_pages WHERE search_pages MATCH ?)');
    sargs.push(t, t);
  }
  for (const [k, cols] of Object.entries(FIELD_COLS)) {
    if (!fieldTok[k].length) continue;
    sets.push('SELECT rowid AS id FROM search_meta WHERE search_meta MATCH ?');
    sargs.push(`{${cols}} : (${fieldTok[k].join(' AND ')})`);
  }
  for (const t of fieldTok.content) {
    // DISTINCT: sem ele, uma palavra que aparece em várias páginas devolvia o mesmo documento uma vez por página
    sets.push('SELECT DISTINCT rowid / 100000 AS id FROM search_pages WHERE search_pages MATCH ?');
    sargs.push(t);
  }
  const useFts = sets.length > 0;
  const allTok = [...qTok, ...Object.values(fieldTok).flat()];
  const contentTok = [...qTok, ...fieldTok.content];

  const where = ["d.deleted_at = ''"];
  const args = [];
  const termFilter = (kind, value) => {
    where.push('EXISTS (SELECT 1 FROM terms t WHERE t.doc_id = d.id AND t.kind = ? AND t.norm = ?)');
    args.push(kind, norm(value));
  };
  if (p.natureIs) { where.push('d.nature = ? COLLATE NOCASE'); args.push(p.natureIs); }
  if (p.category) { where.push('d.category = ? COLLATE NOCASE'); args.push(p.category); }
  if (p.favorite) where.push('d.favorite = 1');
  if (p.unread) { where.push("d.last_accessed_at = '' AND d.created_at < ?"); args.push(unreadCutoff()); }
  if (p.addedAfter) { where.push('d.created_at > ?'); args.push(p.addedAfter); }
  if (p.tribunalIs) { where.push('d.tribunal = ? COLLATE NOCASE'); args.push(p.tribunalIs); }
  if (p.relatorIs) { where.push('d.relator = ? COLLATE NOCASE'); args.push(p.relatorIs); }
  if (/^\d{4}$/.test(p.ano || '')) { where.push("d.doc_date <> '' AND substr(d.doc_date,1,4) = ?"); args.push(p.ano); }
  if (p.ocr === 'needed') where.push("d.ocr_status IN ('needed','failed')");
  if (p.ocr === 'weak') where.push(`d.ocr_status = 'done' AND ${WEAK_OCR}`);
  if (p.tipoPeca) { where.push('d.piece = ? COLLATE NOCASE'); args.push(p.tipoPeca); }
  if (p.processo) {
    where.push("EXISTS (SELECT 1 FROM refs r WHERE r.doc_id = d.id AND r.kind = 'id' AND r.type = 'processo' AND r.key = ?)");
    args.push('proc:' + String(p.processo).toUpperCase());
  }
  if (p.ids) { where.push(`d.id IN (${placeholders(p.ids.length)})`); args.push(...p.ids); }
  if (p.collection) {
    where.push('EXISTS (SELECT 1 FROM collection_docs cd WHERE cd.doc_id = d.id AND cd.collection_id = ?)');
    args.push(Number(p.collection));
  }
  const [ck, art] = String(p.artigo || '').split('~');
  if (ck && art) { // formato «código~artigo»; um valor mal formado é ignorado em vez de dar erro
    where.push('EXISTS (SELECT 1 FROM articles a WHERE a.doc_id = d.id AND a.code_key = ? AND a.art = ?)');
    args.push(ck, art);
  }
  if (p.authorIs) termFilter('author', p.authorIs);
  if (p.keywordIs) termFilter('keyword', p.keywordIs);
  if (p.tagIs) termFilter('tag', p.tagIs);
  if (p.from) { where.push("d.doc_date <> '' AND d.doc_date >= ?"); args.push(p.from); }
  if (p.to) { where.push("d.doc_date <> '' AND substr(d.doc_date,1,length(?)) <= ?"); args.push(p.to, p.to); }

  const byRelevance = useFts && (p.sort === 'relevance' || !SORT_NAMES.includes(p.sort));
  let cte = '', cteArgs = [], from = 'documents d', rankSel = '';
  if (useFts) {
    cte = `WITH cand(id) AS (${sets.join(' INTERSECT ')})`;
    cteArgs = [...sargs];
    from = 'cand JOIN documents d ON d.id = cand.id';
    if (byRelevance) {
      // além dos termos soltos, favorece documentos onde aparecem juntos (frase e proximidade)
      const boosts = proximityBoosts(p.q);
      const orAll = [...allTok, ...boosts].join(' OR ');
      cte += `, mt AS MATERIALIZED (SELECT rowid AS id, bm25(search_meta, 14.0, 5.0, 9.0, 3.0, 2.0, 3.0, 2.0, 4.0) AS r FROM search_meta WHERE search_meta MATCH ?)`;
      cteArgs.push(orAll);
      if (contentTok.length) {
        cte += `, ct AS MATERIALIZED (SELECT id, min(r) AS r FROM (SELECT rowid / 100000 AS id, rank AS r FROM search_pages WHERE search_pages MATCH ?) GROUP BY id)`;
        cteArgs.push([...contentTok, ...boosts].join(' OR '));
        from += ' LEFT JOIN mt ON mt.id = d.id LEFT JOIN ct ON ct.id = d.id';
        rankSel = ', (coalesce(mt.r, 0) * 3 + coalesce(ct.r, 0)) AS rank';
      } else {
        from += ' LEFT JOIN mt ON mt.id = d.id';
        rankSel = ', coalesce(mt.r, 0) AS rank';
      }
    }
  }
  const whereSql = 'WHERE ' + where.join(' AND ');
  const pageSize = p.unlimited ? 1_000_000 : Math.min(Math.max(parseInt(p.pageSize) || 20, 1), 100);
  const page = Math.max(parseInt(p.page) || 1, 1);

  // a contagem só precisa dos candidatos (sem as CTEs de relevância)
  const cteForCount = useFts ? `WITH cand(id) AS (${sets.join(' INTERSECT ')})` : '';
  const total = db
    .prepare(`${cteForCount} SELECT count(*) AS n FROM ${useFts ? 'cand JOIN documents d ON d.id = cand.id' : 'documents d'} ${whereSql}`)
    .get(...(useFts ? sargs : []), ...args).n;

  // ordenação; fora da relevância usa uma chave única + id, o que permite paginar por cursor (sem OFFSET)
  const sortName = SORT_NAMES.includes(p.sort) ? p.sort : 'added';
  const dir = p.order === 'desc' ? 'DESC' : p.order === 'asc' || p.sort ? 'ASC' : 'DESC';
  const KEY = keyExpr(sortName, dir);
  let cursorSql = '', cursorArgs = [], reverse = false, scanDir = dir;
  if (!byRelevance && p.cursor) {
    try {
      const [k, cid] = JSON.parse(Buffer.from(String(p.cursor), 'base64url').toString());
      reverse = p.cdir === 'prev';
      scanDir = (dir === 'ASC') !== reverse ? 'ASC' : 'DESC';
      const cmp = scanDir === 'ASC' ? '>' : '<';
      cursorSql = ` AND ((${KEY}) ${cmp} ? OR ((${KEY}) = ? AND d.id ${cmp} ?))`;
      cursorArgs = [k, k, Number(cid)];
    } catch { cursorSql = ''; cursorArgs = []; reverse = false; scanDir = dir; }
  }
  const orderSql = byRelevance ? 'rank ASC, d.id DESC' : `${KEY} ${scanDir}, d.id ${scanDir}`;
  const useCursor = !!cursorSql;
  const keySel = byRelevance ? '' : `, ${KEY} AS _k`;
  let rows = db
    .prepare(`${cte} SELECT d.*${rankSel}${keySel} FROM ${from} ${whereSql}${cursorSql} ORDER BY ${orderSql} LIMIT ?${useCursor ? '' : ' OFFSET ?'}`)
    .all(...cteArgs, ...args, ...cursorArgs, pageSize + 1, ...(useCursor ? [] : [(page - 1) * pageSize]));
  const more = rows.length > pageSize;
  rows = rows.slice(0, pageSize);
  if (reverse) rows.reverse();
  if (p.idsOnly) return { ids: rows.map((r) => r.id), total };

  const hasNext = useCursor ? (reverse ? true : more) : page * pageSize < total;
  const hasPrev = useCursor ? (reverse ? more : true) : page > 1;
  const cur = (r) => Buffer.from(JSON.stringify([r._k, r.id])).toString('base64url');

  const results = rowsToDocs(rows);
  if (useFts && results.length) {
    const cExpr = contentTok.join(' OR ');
    const dExpr = allTok.join(' OR ');
    const best = cExpr
      ? db.prepare("SELECT rowid % 100000 AS page, snippet(search_pages, 0, char(1), char(2), ' … ', 28) AS sn FROM search_pages WHERE search_pages MATCH ? AND rowid BETWEEN ? AND ? ORDER BY bm25(search_pages) LIMIT 1")
      : null;
    const dsn = db.prepare("SELECT snippet(search_meta, 3, char(1), char(2), ' … ', 28) AS sn FROM search_meta WHERE search_meta MATCH ? AND rowid = ?");
    for (const o of results) {
      const b = best?.get(cExpr, o.id * PAGE_BASE, o.id * PAGE_BASE + PAGE_BASE - 1);
      if (b?.sn.includes('\u0001')) {
        o.snippet = MARK(b.sn);
        if (o.paged) o.snippetPage = b.page;
        continue;
      }
      const s = dsn.get(dExpr, o.id)?.sn;
      if (s?.includes('\u0001')) o.snippet = MARK(s);
    }
  }
  const out = { total, page, pageSize, pages: Math.max(Math.ceil(total / pageSize), 1), results };
  if (!byRelevance && rows.length) {
    if (hasNext) out.nextCursor = cur(rows[rows.length - 1]);
    if (hasPrev) out.prevCursor = cur(rows[0]);
  }
  if (total === 0 && p.q) out.didYouMean = spellCheck(p.q);
  return out;
}

/* ---------- "quis dizer…?": correção de gralhas com o vocabulário real da biblioteca ---------- */
const vocabHas = (t) =>
  ptVariants(t).some((v) =>
    db.prepare('SELECT 1 FROM vocab_pages WHERE term >= ? AND term < ? LIMIT 1').get(v, v + '￿') ||
    db.prepare('SELECT 1 FROM vocab_meta WHERE term >= ? AND term < ? LIMIT 1').get(v, v + '￿'));

function closestTerm(w) {
  const max = w.length <= 5 ? 1 : 2;
  const lo = w[0], hi = String.fromCharCode(w.charCodeAt(0) + 1);
  const cands = new Map();
  for (const table of ['vocab_pages', 'vocab_meta']) {
    for (const r of db.prepare(`SELECT term, doc FROM ${table} WHERE term >= ? AND term < ? AND length(term) BETWEEN ? AND ?`).all(lo, hi, w.length - max, w.length + max)) {
      cands.set(r.term, (cands.get(r.term) || 0) + r.doc);
    }
  }
  let best = null;
  for (const [term, docs] of cands) {
    const d = editDistance(w, term, max);
    if (d > max) continue;
    if (!best || d < best.d || (d === best.d && docs > best.docs)) best = { term, d, docs };
  }
  return best?.term ?? null;
}

/** O índice guarda os termos sem acentos; recupera a grafia original (com acentos) de um excerto. */
function displayForm(term, like) {
  for (const [table, col] of [['search_pages', -1], ['search_meta', -1]]) {
    try {
      const r = db.prepare(`SELECT snippet(${table}, ${col}, char(1), char(2), '', 4) AS sn FROM ${table} WHERE ${table} MATCH ? LIMIT 1`).get(`"${term}"`);
      const w = /\u0001([^\u0002]+)\u0002/.exec(r?.sn || '')?.[1];
      if (w) return like && like[0] === like[0].toUpperCase() ? w : w.toLowerCase();
    } catch { /* tenta a seguinte */ }
  }
  return term;
}

export function spellCheck(q) {
  const words = [...new Set(String(q ?? '').normalize('NFC').match(/[\p{L}]{4,}/gu) || [])];
  const changes = [];
  for (const w of words) {
    const n = norm(w);
    if (vocabHas(n)) continue;
    const found = closestTerm(n);
    if (found) changes.push({ from: w, to: displayForm(found, w) });
  }
  if (!changes.length) return null;
  let query = String(q);
  for (const c of changes) query = query.split(c.from).join(c.to);
  return { query, changes };
}

/** Expressões FTS que favorecem frases e proximidade entre as palavras pesquisadas. */
function proximityBoosts(input) {
  const words = (String(input ?? '').normalize('NFC').match(/[\p{L}\p{N}]+/gu) || []).slice(0, 6);
  if (words.length < 2) return [];
  const out = [`"${words.join(' ')}"`, `NEAR(${words.map((w) => `"${w}"`).join(' ')}, 12)`];
  for (let i = 0; i < words.length - 1; i++) out.push(`"${words[i]} ${words[i + 1]}"`);
  return out;
}

/** Páginas de um documento onde os termos aparecem (para saltar diretamente para elas). */
export function docMatches(id, q, limit = 30) {
  const expr = tokenExprs(q).join(' OR ');
  if (!expr) return [];
  return db
    .prepare("SELECT rowid % 100000 AS page, snippet(search_pages, 0, char(1), char(2), ' … ', 32) AS sn FROM search_pages WHERE search_pages MATCH ? AND rowid BETWEEN ? AND ? ORDER BY bm25(search_pages) LIMIT ?")
    .all(expr, id * PAGE_BASE, id * PAGE_BASE + PAGE_BASE - 1, limit)
    .map((r) => ({ page: r.page, snippet: MARK(r.sn) }))
    .sort((a, b) => a.page - b.page);
}

/**
 * Outras passagens, noutros documentos, que usam as palavras de um excerto guardado (as mais raras primeiro, por relevância).
 * @returns {null | {docId, title, page, snippet}[]}  null se o excerto não existir
 */
export function similarByWords(annId, limit = 8) {
  const a = db.prepare("SELECT doc_id AS docId, quote FROM annotations WHERE id = ? AND kind = 'excerpt'").get(annId);
  if (!a) return null;
  const words = [...new Set(String(a.quote).normalize('NFC').toLowerCase().match(/\p{L}{5,}/gu) || [])].slice(0, 14);
  const expr = words.length ? tokenExprs(words.join(' ')).join(' OR ') : '';
  if (!expr) return [];
  const rows = db
    .prepare(`SELECT CAST(rowid / ${PAGE_BASE} AS INTEGER) AS docId, rowid % ${PAGE_BASE} AS page, snippet(search_pages, 0, char(1), char(2), ' … ', 32) AS sn
      FROM search_pages WHERE search_pages MATCH ? AND CAST(rowid / ${PAGE_BASE} AS INTEGER) != ? ORDER BY bm25(search_pages) LIMIT ?`)
    .all(expr, a.docId, limit * 6);
  const seen = new Set(), out = [];
  const title = db.prepare("SELECT title FROM documents WHERE id = ? AND deleted_at = ''");
  for (const r of rows) {
    if (seen.has(r.docId)) continue;
    const d = title.get(r.docId);
    if (!d) continue;
    seen.add(r.docId);
    out.push({ docId: r.docId, title: d.title, page: r.page, snippet: MARK(r.sn) });
    if (out.length >= limit) break;
  }
  return out;
}

/* ---------- agregados ---------- */
const LIVE_TERMS = "FROM terms t JOIN documents d ON d.id = t.doc_id AND d.deleted_at = ''";

/** Um documento «por ler» é um que ainda ninguém abriu, adicionado há mais de 2 dias (o que acabou de entrar não é lembrete). */
export const unreadCutoff = () => new Date(Date.now() - 2 * 864e5).toISOString();

export function stats() {
  const total = db.prepare("SELECT count(*) n, coalesce(sum(size),0) bytes FROM documents WHERE deleted_at = ''").get();
  const byNature = db
    .prepare(`SELECT CASE WHEN nature='' THEN 'Sem classificação' ELSE nature END AS nature, count(*) AS n
              FROM documents WHERE deleted_at = '' GROUP BY nature ORDER BY n DESC`)
    .all();
  const list = (sql) => rowsToDocs(db.prepare(sql).all());
  const count = (sql) => db.prepare(sql).get().n;
  return {
    total: total.n, bytes: total.bytes, byNature,
    recent: list("SELECT * FROM documents WHERE deleted_at = '' ORDER BY created_at DESC, id DESC LIMIT 6"),
    recentlyAccessed: list("SELECT * FROM documents WHERE deleted_at = '' AND last_accessed_at <> '' ORDER BY last_accessed_at DESC LIMIT 6"),
    favorites: list("SELECT * FROM documents WHERE deleted_at = '' AND favorite = 1 ORDER BY title_sort LIMIT 6"),
    favoriteCount: count("SELECT count(*) n FROM documents WHERE deleted_at = '' AND favorite = 1"),
    trashCount: count("SELECT count(*) n FROM documents WHERE deleted_at <> ''"),
    unreadCount: db.prepare("SELECT count(*) n FROM documents WHERE deleted_at = '' AND last_accessed_at = '' AND created_at < ?").get(unreadCutoff()).n,
    ocrActive: count("SELECT count(*) n FROM documents WHERE deleted_at = '' AND ocr_status IN ('pending','running')"),
    ocrNeeded: count("SELECT count(*) n FROM documents WHERE deleted_at = '' AND ocr_status IN ('needed','failed')"),
    ocrWeak: count(`SELECT count(*) n FROM documents d WHERE d.deleted_at = '' AND d.ocr_status = 'done' AND ${WEAK_OCR}`),
    collections: listCollections().slice(0, 8),
    savedSearches: listSavedSearches().slice(0, 8),
    lastBackup: getSetting('lastBackup') || '',
    deadlinesDue: dueSoon(),
    diplomaAlerts: diplomaAlerts(),
  };
}

export function facets() {
  const col = (c) =>
    db.prepare(`SELECT ${c} AS value, count(*) AS n FROM documents WHERE deleted_at = '' AND ${c} <> '' GROUP BY ${c} COLLATE NOCASE ORDER BY n DESC, value`).all();
  return {
    natures: col('nature'),
    categories: col('category'),
    authors: listTerms('author', '', 100),
    keywords: listTerms('keyword', '', 100),
    tags: listTerms('tag', '', 100),
    tribunals: listTerms('tribunal', '', 100),
    relators: listTerms('relator', '', 100),
    pieces: col('piece'),
    // processos com mais de um documento: servem para ver tudo o que há sobre cada um
    processes: db.prepare(`SELECT substr(r.key, 6) AS value, count(DISTINCT r.doc_id) AS n FROM refs r JOIN documents d ON d.id = r.doc_id AND d.deleted_at = ''
      WHERE r.kind = 'id' AND r.type = 'processo' GROUP BY r.key HAVING n > 1 ORDER BY n DESC, value LIMIT 100`).all(),
    years: db.prepare("SELECT substr(doc_date,1,4) AS value, count(*) AS n FROM documents WHERE deleted_at = '' AND doc_date <> '' GROUP BY value ORDER BY value DESC").all(),
  };
}

/** Lista de valores (com contagem) para filtros, sugestões e gestão. `q` filtra por texto contido. */
export function listTerms(kind, q = '', limit = 0, order = 'count') {
  const lim = limit > 0 ? limit : -1;
  const nq = norm(q);
  const orderBy = order === 'alpha' ? 'value COLLATE NOCASE' : 'n DESC, value COLLATE NOCASE';
  if (['category', 'nature', 'tribunal', 'relator'].includes(kind)) {
    const c = kind;
    return db
      .prepare(`SELECT min(${c}) AS value, count(*) AS n FROM documents WHERE deleted_at = '' AND ${c} <> '' ${nq ? `AND instr(lower(${c}), ?) > 0` : ''} GROUP BY ${c} COLLATE NOCASE ORDER BY ${orderBy} LIMIT ?`)
      .all(...(nq ? [nq] : []), lim)
      .filter((r) => !nq || norm(r.value).includes(nq));
  }
  return db
    .prepare(`SELECT min(t.term) AS value, count(*) AS n ${LIVE_TERMS} WHERE t.kind = ? ${nq ? 'AND instr(t.norm, ?) > 0' : ''} GROUP BY t.norm ORDER BY ${orderBy} LIMIT ?`)
    .all(kind, ...(nq ? [nq] : []), lim);
}

/* ---------- acessos, favoritos, relacionados ---------- */
export const touchAccessed = (id) => db.prepare('UPDATE documents SET last_accessed_at = ? WHERE id = ?').run(now(), id);

export function setFavorite(ids, value) {
  const st = db.prepare('UPDATE documents SET favorite = ? WHERE id = ?');
  return tx(() => ids.reduce((n, id) => n + Number(st.run(value ? 1 : 0, id).changes), 0));
}

export function related(id, limit = 6) {
  const base = getRow(id);
  if (!base) return [];
  const W = { author: 3, keyword: 2, tag: 1 };
  const rows = db
    .prepare(
      `SELECT t2.doc_id AS id, t.kind, t.term FROM terms t
       JOIN terms t2 ON t2.kind = t.kind AND t2.norm = t.norm AND t2.doc_id <> t.doc_id
       JOIN documents d2 ON d2.id = t2.doc_id AND d2.deleted_at = ''
       WHERE t.doc_id = ?`,
    )
    .all(id);
  const map = new Map();
  const get = (i) => map.get(i) ?? map.set(i, { score: 0, authors: [], keywords: [], tags: [], category: false }).get(i);
  for (const r of rows) {
    const o = get(r.id);
    o.score += W[r.kind];
    o[r.kind === 'author' ? 'authors' : r.kind === 'keyword' ? 'keywords' : 'tags'].push(r.term);
  }
  if (base.category) {
    for (const r of db.prepare("SELECT id FROM documents WHERE category = ? COLLATE NOCASE AND id <> ? AND deleted_at = ''").all(base.category, id)) {
      const o = get(r.id);
      o.score += 2;
      o.category = true;
    }
  }
  const top = [...map.entries()].sort((a, b) => b[1].score - a[1].score || b[0] - a[0]).slice(0, limit);
  const t = termsOf(top.map(([i]) => i));
  return top.map(([i, o]) => ({ ...publicRow(getRow(i), t.get(i)), shared: { authors: o.authors, keywords: o.keywords, tags: o.tags, category: o.category ? base.category : '' } }));
}

/** Documentos que este cita, que o citam, e referências citadas que não estão na biblioteca. */
export function links(id) {
  const lim = 20;
  const cites = rowsToDocs(db.prepare(
    `SELECT DISTINCT d.* FROM refs c JOIN refs i ON i.kind = 'id' AND i.key = c.key AND i.doc_id <> c.doc_id
     JOIN documents d ON d.id = i.doc_id AND d.deleted_at = '' WHERE c.kind = 'cite' AND c.doc_id = ? LIMIT ?`).all(id, lim));
  const citedBy = rowsToDocs(db.prepare(
    `SELECT DISTINCT d.* FROM refs c JOIN refs i ON i.kind = 'id' AND i.key = c.key AND i.doc_id = ?
     JOIN documents d ON d.id = c.doc_id AND d.deleted_at = '' WHERE c.kind = 'cite' AND c.doc_id <> ? LIMIT ?`).all(id, id, lim));
  const external = db.prepare(
    `SELECT c.type, c.key, c.label FROM refs c WHERE c.kind = 'cite' AND c.doc_id = ? AND NOT EXISTS (
       SELECT 1 FROM refs i JOIN documents d ON d.id = i.doc_id AND d.deleted_at = '' WHERE i.kind = 'id' AND i.key = c.key)
     ORDER BY c.rowid LIMIT 25`).all(id).map((x) => ({ ...x, check: getDiplomaCheck(x.key) }));
  return { cites, citedBy, external };
}

/* ---------- ficha de decisão: questão, decisão e fundamento de cada acórdão ---------- */
export const OUTCOMES = ['Procedente', 'Parcialmente procedente', 'Improcedente', 'Provido', 'Parcialmente provido', 'Não provido', 'Confirmada', 'Revogada', 'Anulada', 'Outra'];
export const getDecision = (docId) => {
  const r = db.prepare('SELECT question, outcome, grounds, norms, updated_at FROM decisions WHERE doc_id = ?').get(docId);
  return r ? { question: r.question, outcome: r.outcome, grounds: r.grounds, norms: r.norms, updatedAt: r.updated_at } : null;
};
/** Guarda a ficha. Se todos os campos ficarem vazios, a ficha é apagada. */
export function setDecision(docId, d) {
  const s = (v, n) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, n);
  const c = { question: s(d.question, 2000), outcome: s(d.outcome, 60), grounds: s(d.grounds, 8000), norms: s(d.norms, 1000) };
  if (c.outcome && !OUTCOMES.includes(c.outcome)) throw new Error('Escolha uma decisão da lista.');
  if (!c.question && !c.outcome && !c.grounds && !c.norms) { db.prepare('DELETE FROM decisions WHERE doc_id = ?').run(docId); return null; }
  db.prepare(`INSERT INTO decisions (doc_id, question, outcome, grounds, norms, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(doc_id) DO UPDATE SET question=excluded.question, outcome=excluded.outcome, grounds=excluded.grounds, norms=excluded.norms, updated_at=excluded.updated_at`)
    .run(docId, c.question, c.outcome, c.grounds, c.norms, now());
  return c;
}
/** Todas as fichas, com o documento, para comparar acórdãos numa tabela. Filtros: texto, decisão, tribunal e coleção. */
export function listDecisions({ q = '', outcome = '', tribunal = '', collection = 0 } = {}) {
  const where = ["d.deleted_at = ''"], args = [];
  if (outcome) { where.push('x.outcome = ?'); args.push(outcome); }
  if (tribunal) { where.push('d.tribunal = ? COLLATE NOCASE'); args.push(tribunal); }
  if (Number(collection)) { where.push('EXISTS (SELECT 1 FROM collection_docs cd WHERE cd.doc_id = d.id AND cd.collection_id = ?)'); args.push(Number(collection)); }
  const rows = db.prepare(
    `SELECT d.id, d.title, d.doc_date, d.tribunal, d.relator, x.question, x.outcome, x.grounds, x.norms FROM decisions x JOIN documents d ON d.id = x.doc_id
     WHERE ${where.join(' AND ')} ORDER BY d.doc_date DESC, d.title COLLATE NOCASE LIMIT 2000`).all(...args)
    .map((r) => ({ id: r.id, title: r.title, date: r.doc_date, tribunal: r.tribunal, relator: r.relator, question: r.question, outcome: r.outcome, grounds: r.grounds, norms: r.norms }));
  const nq = norm(q);
  return nq ? rows.filter((r) => norm(`${r.title} ${r.question} ${r.outcome} ${r.grounds} ${r.norms}`).includes(nq)) : rows;
}

/** As fichas de duas decisões (pela ordem pedida) e o que têm em comum, para as pôr lado a lado. */
export function compareDecisions(a, b) {
  const get = (id) => {
    const r = db.prepare(
      `SELECT d.id, d.title, d.doc_date, d.tribunal, d.relator, d.author, x.question, x.outcome, x.grounds, x.norms
       FROM documents d LEFT JOIN decisions x ON x.doc_id = d.id WHERE d.id = ? AND d.deleted_at = ''`).get(id);
    return r ? { id: r.id, title: r.title, date: r.doc_date, tribunal: r.tribunal, relator: r.relator, author: r.author, question: r.question || '', outcome: r.outcome || '', grounds: r.grounds || '', norms: r.norms || '', hasSheet: r.question != null } : null;
  };
  const A = get(a), B = get(b);
  if (!A || !B) return null;
  const list = (s) => [...new Map(String(s).split(/[;\n]+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).map((x) => [norm(x), x])).entries()];
  const la = list(A.norms), lb = list(B.norms);
  const kb = new Set(lb.map(([k]) => k)), ka = new Set(la.map(([k]) => k));
  return {
    a: A, b: B,
    sameOutcome: !!A.outcome && A.outcome === B.outcome,
    norms: {
      common: la.filter(([k]) => kb.has(k)).map(([, v]) => v),
      a: la.map(([k, v]) => ({ text: v, shared: kb.has(k) })),
      b: lb.map(([k, v]) => ({ text: v, shared: ka.has(k) })),
    },
  };
}

/* ---------- mapa de citações entre documentos ---------- */
/**
 * Documentos que citam outros documentos da biblioteca (e diplomas citados por vários), para desenhar um mapa.
 * Com `collection`, só entram os documentos dessa coleção (mesmo os que não têm ligações).
 */
export function citationMap({ collection = 0, limit = 150 } = {}) {
  collection = Number(collection) || 0;
  const inCol = (col) => (collection ? `AND ${col} IN (SELECT doc_id FROM collection_docs WHERE collection_id = ${collection})` : '');
  const live = "AND NOT EXISTS (SELECT 1 FROM documents x WHERE x.id = c.doc_id AND x.deleted_at <> '')";
  const edges = db.prepare(
    `SELECT DISTINCT c.doc_id AS src, i.doc_id AS dst FROM refs c JOIN refs i ON i.kind = 'id' AND i.key = c.key AND i.doc_id <> c.doc_id
     JOIN documents a ON a.id = c.doc_id AND a.deleted_at = '' JOIN documents b ON b.id = i.doc_id AND b.deleted_at = ''
     WHERE c.kind = 'cite' ${inCol('c.doc_id')} ${inCol('i.doc_id')} LIMIT 20000`).all();
  const degree = new Map();
  for (const e of edges) { degree.set(e.src, (degree.get(e.src) || 0) + 1); degree.set(e.dst, (degree.get(e.dst) || 0) + 1); }
  let ids = [...degree.keys()];
  if (collection) {
    const all = db.prepare(`SELECT doc_id FROM collection_docs cd JOIN documents d ON d.id = cd.doc_id AND d.deleted_at = '' WHERE cd.collection_id = ?`).all(collection).map((r) => r.doc_id);
    ids = [...new Set([...ids, ...all])];
  }
  ids.sort((a, b) => (degree.get(b) || 0) - (degree.get(a) || 0) || a - b);
  const total = ids.length;
  ids = ids.slice(0, limit);
  const keep = new Set(ids);
  const docs = ids.length ? db.prepare(`SELECT id, title, nature, doc_date FROM documents WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
  const nodes = docs.map((d) => ({ id: `d${d.id}`, type: 'doc', docId: d.id, title: d.title, nature: d.nature, date: d.doc_date }));
  const out = edges.filter((e) => keep.has(e.src) && keep.has(e.dst)).map((e) => ({ from: `d${e.src}`, to: `d${e.dst}` }));
  const cites = new Map(), citedBy = new Map();
  for (const e of out) { cites.set(e.from, (cites.get(e.from) || 0) + 1); citedBy.set(e.to, (citedBy.get(e.to) || 0) + 1); }
  for (const n of nodes) { n.cites = cites.get(n.id) || 0; n.citedBy = citedBy.get(n.id) || 0; }
  // diplomas e outras referências citadas por pelo menos dois documentos, que não estão na biblioteca
  const ext = ids.length ? db.prepare(
    `SELECT c.key, c.label, c.type, count(DISTINCT c.doc_id) AS n FROM refs c
     WHERE c.kind = 'cite' AND c.doc_id IN (${ids.map(() => '?').join(',')}) ${live}
       AND NOT EXISTS (SELECT 1 FROM refs i JOIN documents d ON d.id = i.doc_id AND d.deleted_at = '' WHERE i.kind = 'id' AND i.key = c.key)
     GROUP BY c.key HAVING n >= 2 ORDER BY n DESC, c.key LIMIT 25`).all(...ids) : [];
  for (const x of ext) {
    nodes.push({ id: `x:${x.key}`, type: 'ext', label: x.label, kind: x.type, n: x.n });
    for (const r of db.prepare(`SELECT doc_id FROM refs WHERE kind = 'cite' AND key = ? AND doc_id IN (${ids.map(() => '?').join(',')})`).all(x.key, ...ids)) out.push({ from: `d${r.doc_id}`, to: `x:${x.key}` });
  }
  return { nodes, edges: out, total, shown: ids.length };
}

/* ---------- desenhos à mão livre sobre as páginas do PDF ---------- */
export const PEN_COLORS = ['preto', 'vermelho', 'azul', 'verde', 'amarelo'];
export const PEN_WIDTHS = ['fina', 'media', 'grossa'];
const MAX_DRAWINGS = 5000;
export const listDrawings = (docId) =>
  db.prepare('SELECT id, page, color, width, points FROM drawings WHERE doc_id = ? ORDER BY page, id').all(docId).map((d) => ({ ...d, points: JSON.parse(d.points) }));
export function addDrawing(docId, d) {
  const page = parseInt(d.page);
  if (!(page >= 1 && page <= 100000)) throw new Error('Página inválida.');
  const color = PEN_COLORS.includes(d.color) ? d.color : 'preto';
  const width = PEN_WIDTHS.includes(d.width) ? d.width : 'media';
  const pts = (Array.isArray(d.points) ? d.points : []).slice(0, 4000)
    .filter((p) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n) && n >= -0.05 && n <= 1.05)).map((p) => p.map((n) => Math.round(n * 1e4) / 1e4));
  if (pts.length < 2) throw new Error('O traço é demasiado curto.');
  if (db.prepare('SELECT count(*) AS n FROM drawings WHERE doc_id = ?').get(docId).n >= MAX_DRAWINGS) throw new Error('Este documento já tem o máximo de desenhos.');
  const id = Number(db.prepare('INSERT INTO drawings (doc_id, page, color, width, points, created_at) VALUES (?,?,?,?,?,?)').run(docId, page, color, width, JSON.stringify(pts), now()).lastInsertRowid);
  return { id, page, color, width, points: pts };
}
export const deleteDrawing = (id) => Number(db.prepare('DELETE FROM drawings WHERE id = ?').run(id).changes);

/* ---------- vigência dos diplomas: registo manual (a aplicação não a verifica sozinha) ---------- */
export const DIPLOMA_STATUS = ['em vigor', 'alterado', 'revogado'];
export function getDiplomaCheck(key) {
  const r = db.prepare('SELECT status, note, checked_at FROM diploma_checks WHERE key = ?').get(String(key));
  return r ? { status: r.status, note: r.note, checkedAt: r.checked_at } : null;
}
export function setDiplomaCheck(key, status, note = '') {
  key = String(key ?? '');
  if (!/^[\p{L}0-9:._-]{1,120}$/u.test(key)) throw new Error('Diploma inválido.');
  if (!DIPLOMA_STATUS.includes(status)) throw new Error('Escolha se o diploma está em vigor, alterado ou revogado.');
  db.prepare('INSERT INTO diploma_checks (key, status, note, checked_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET status=excluded.status, note=excluded.note, checked_at=excluded.checked_at')
    .run(key, status, String(note ?? '').trim().slice(0, 500), now());
}
/**
 * Avisos sobre os diplomas que o utilizador já confirmou à mão e que continuam citados na biblioteca:
 * os confirmados há mais de `days` dias (convém voltar a confirmar) e os que registou como revogados.
 */
export function diplomaAlerts(days = 180) {
  const cutoff = new Date(Date.now() - days * 864e5).toISOString();
  const rows = db.prepare(
    `SELECT k.key, k.status, k.checked_at AS checkedAt, max(r.label) AS label, count(DISTINCT r.doc_id) AS docs, min(r.doc_id) AS docId
     FROM diploma_checks k JOIN refs r ON r.key = k.key AND r.kind = 'cite' JOIN documents d ON d.id = r.doc_id AND d.deleted_at = ''
     GROUP BY k.key ORDER BY k.checked_at`).all();
  const out = (x) => ({ key: x.key, label: x.label || x.key, status: x.status, checkedAt: x.checkedAt, docs: x.docs, docId: x.docId });
  return { stale: rows.filter((x) => x.checkedAt < cutoff).map(out), revoked: rows.filter((x) => x.status === 'revogado').map(out) };
}
export const deleteDiplomaCheck =(key) => Number(db.prepare('DELETE FROM diploma_checks WHERE key = ?').run(String(key)).changes);

/* ---------- duplicados e quase-duplicados ---------- */
export function duplicates() {
  const groups = [];
  const seen = new Set();
  const push = (reason, rows) => {
    const ids = rows.map((r) => r.id).sort((a, b) => a - b);
    const key = ids.join(',');
    if (ids.length < 2 || seen.has(key)) return;
    seen.add(key);
    groups.push({ reason, docs: rowsToDocs(rows) });
  };
  const live = db.prepare("SELECT * FROM documents WHERE deleted_at = '' ORDER BY created_at");
  const byKey = (keyFn) => {
    const m = new Map();
    for (const r of live.all()) {
      const k = keyFn(r);
      if (k) (m.get(k) ?? m.set(k, []).get(k)).push(r);
    }
    return [...m.values()].filter((g) => g.length > 1);
  };
  byKey((r) => r.sha256).forEach((g) => push('Ficheiro idêntico', g));
  byKey((r) => r.text_hash).forEach((g) => push('Mesmo texto', g));
  byKey((r) => norm(r.title).replace(/[^a-z0-9]/g, '')).forEach((g) => push('Mesmo título', g));
  return groups.slice(0, 200);
}

/* ---------- histórico de pesquisas e pesquisas guardadas ---------- */
export function addHistory(q) {
  q = String(q ?? '').trim().slice(0, 200);
  if (!q) return;
  tx(() => {
    db.prepare('DELETE FROM search_history WHERE q = ? COLLATE NOCASE').run(q);
    db.prepare('INSERT INTO search_history (q, created_at) VALUES (?, ?)').run(q, now());
    db.prepare('DELETE FROM search_history WHERE id NOT IN (SELECT id FROM search_history ORDER BY id DESC LIMIT 30)').run();
  });
}
export const getHistory = (n = 10) => db.prepare('SELECT q FROM search_history ORDER BY id DESC LIMIT ?').all(n).map((r) => r.q);
export const clearHistory = () => db.prepare('DELETE FROM search_history').run();

export const listSavedSearches = () => db.prepare('SELECT id, name, route, query, seen_at AS seenAt FROM saved_searches ORDER BY name COLLATE NOCASE').all();
export const markSearchSeen = (id) => Number(db.prepare('UPDATE saved_searches SET seen_at = ? WHERE id = ?').run(now(), id).changes);
export const addSavedSearch = (name, route, query) =>
  Number(db.prepare('INSERT INTO saved_searches (name, route, query, created_at, seen_at) VALUES (?,?,?,?,?)').run(name, route, query, now(), now()).lastInsertRowid);
export const deleteSavedSearch = (id) => Number(db.prepare('DELETE FROM saved_searches WHERE id = ?').run(id).changes);

/* ---------- coleções ---------- */
export const listCollections = () =>
  db.prepare(
    `SELECT c.id, c.name, c.description, count(d.id) AS n FROM collections c
     LEFT JOIN collection_docs cd ON cd.collection_id = c.id LEFT JOIN documents d ON d.id = cd.doc_id AND d.deleted_at = ''
     GROUP BY c.id ORDER BY c.name COLLATE NOCASE`).all();
export const getCollection = (id) => db.prepare('SELECT id, name, description FROM collections WHERE id = ?').get(id) ?? null;
/** O índice único da base só ignora maiúsculas ASCII; «Ações» e «ações» também são o mesmo nome. */
const collectionNameTaken = (name, exceptId = 0) => db.prepare('SELECT id, name FROM collections').all().some((c) => c.id !== exceptId && norm(c.name) === norm(name));
export function createCollection(name, description = '') {
  name = String(name ?? '').trim().slice(0, 120);
  if (!name) throw new Error('Indique o nome da coleção.');
  if (collectionNameTaken(name)) throw new Error('Já existe uma coleção com esse nome.');
  try {
    return Number(db.prepare('INSERT INTO collections (name, description, created_at) VALUES (?,?,?)').run(name, String(description).slice(0, 1000), now()).lastInsertRowid);
  } catch {
    throw new Error('Já existe uma coleção com esse nome.');
  }
}
export function updateCollection(id, name, description = '') {
  name = String(name ?? '').trim().slice(0, 120);
  if (!name) throw new Error('Indique o nome da coleção.');
  if (collectionNameTaken(name, Number(id))) throw new Error('Já existe uma coleção com esse nome.');
  try {
    return Number(db.prepare('UPDATE collections SET name = ?, description = ? WHERE id = ?').run(name, String(description).slice(0, 1000), id).changes);
  } catch {
    throw new Error('Já existe uma coleção com esse nome.');
  }
}
export const deleteCollection = (id) => Number(db.prepare('DELETE FROM collections WHERE id = ?').run(id).changes);
export function addToCollection(id, docIds) {
  const st = db.prepare('INSERT OR IGNORE INTO collection_docs (collection_id, doc_id, added_at) SELECT ?, id, ? FROM documents WHERE id = ?'); // ignora documentos que não existem
  return tx(() => docIds.reduce((n, d) => n + Number(st.run(id, now(), d).changes), 0));
}
export function removeFromCollection(id, docIds) {
  const st = db.prepare('DELETE FROM collection_docs WHERE collection_id = ? AND doc_id = ?');
  return tx(() => docIds.reduce((n, d) => n + Number(st.run(id, d).changes), 0));
}
export const collectionsOfDoc = (docId) =>
  db.prepare('SELECT c.id, c.name FROM collections c JOIN collection_docs cd ON cd.collection_id = c.id WHERE cd.doc_id = ? ORDER BY c.name COLLATE NOCASE').all(docId);

/* ---------- definições ---------- */
export const getSetting = (k) => db.prepare('SELECT value FROM settings WHERE key = ?').get(k)?.value ?? null;
export const setSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));

/* ---------- gestão de palavras-chave, etiquetas e categorias ---------- */
export function renameTerm(kind, from, to) {
  to = String(to ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!to) throw new Error('Indique o novo nome.');
  return tx(() => {
    if (kind === 'category') return Number(db.prepare('UPDATE documents SET category = ? WHERE category = ? COLLATE NOCASE').run(to, from).changes);
    const ids = db.prepare('SELECT doc_id FROM terms WHERE kind = ? AND norm = ?').all(kind, norm(from)).map((r) => r.doc_id);
    for (const id of ids) {
      db.prepare('DELETE FROM terms WHERE doc_id = ? AND kind = ? AND norm = ?').run(id, kind, norm(from));
      db.prepare('INSERT OR IGNORE INTO terms (doc_id, kind, term, norm) VALUES (?,?,?,?)').run(id, kind, to, norm(to));
      reindexMeta(id);
    }
    return ids.length;
  });
}
export function deleteTerm(kind, term) {
  return tx(() => {
    if (kind === 'category') return Number(db.prepare("UPDATE documents SET category = '' WHERE category = ? COLLATE NOCASE").run(term).changes);
    const ids = db.prepare('SELECT doc_id FROM terms WHERE kind = ? AND norm = ?').all(kind, norm(term)).map((r) => r.doc_id);
    db.prepare('DELETE FROM terms WHERE kind = ? AND norm = ?').run(kind, norm(term));
    ids.forEach(reindexMeta);
    return ids.length;
  });
}

/* ---------- ações em lote ---------- */
export function bulkAddTerm(ids, kind, term) {
  term = String(term ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!term) throw new Error('Indique o valor a adicionar.');
  return tx(() => {
    for (const id of ids) {
      db.prepare('INSERT OR IGNORE INTO terms (doc_id, kind, term, norm) VALUES (?,?,?,?)').run(id, kind, term, norm(term));
      logChange(id, kind === 'tag' ? 'Etiquetas' : 'Palavras-chave', '', '+ ' + term);
      reindexMeta(id);
    }
    return ids.length;
  });
}
export function bulkRemoveTerm(ids, kind, term) {
  return tx(() => {
    for (const id of ids) {
      db.prepare('DELETE FROM terms WHERE doc_id = ? AND kind = ? AND norm = ?').run(id, kind, norm(term));
      logChange(id, kind === 'tag' ? 'Etiquetas' : 'Palavras-chave', '', '- ' + term);
      reindexMeta(id);
    }
    return ids.length;
  });
}
export function bulkSetCategory(ids, category) {
  const c = String(category ?? '').trim().slice(0, 120);
  const st = db.prepare('UPDATE documents SET category = ?, updated_at = ? WHERE id = ?');
  return tx(() => ids.reduce((n, id) => {
    logChange(id, 'Categoria', db.prepare('SELECT category FROM documents WHERE id = ?').get(id)?.category, c);
    return n + Number(st.run(c, now(), id).changes);
  }, 0));
}

/** Reconstrói todo o índice a partir do texto guardado (manutenção). */
export function rebuildMetaIndex() {
  return tx(() => {
    db.exec('DELETE FROM search_meta');
    const ids = db.prepare('SELECT id FROM documents').all();
    ids.forEach((r) => reindexMeta(r.id));
    return ids.length;
  });
}


/* ---------- excertos e notas de página ---------- */
export const listAnnotations = (docId) =>
  db.prepare('SELECT id, kind, page, quote, note, rects, color, created_at AS createdAt FROM annotations WHERE doc_id = ? ORDER BY kind DESC, page, id').all(docId)
    .map((a) => ({ ...a, rects: a.rects ? JSON.parse(a.rects) : [] }));

const HIGHLIGHT_COLORS = new Set(['amarelo', 'verde', 'azul', 'rosa']);
/** Zonas realçadas: lista de [x, y, largura, altura] em fração (0 a 1) do tamanho da página. */
function cleanRects(v) {
  if (!Array.isArray(v)) return '';
  const r = v.slice(0, 80).filter((x) => Array.isArray(x) && x.length === 4 && x.every((n) => Number.isFinite(n) && n >= 0 && n <= 1.5)).map((x) => x.map((n) => Math.round(n * 1e5) / 1e5));
  return r.length ? JSON.stringify(r) : '';
}

export function addAnnotation(docId, a) {
  const kind = a.kind === 'note' ? 'note' : 'excerpt';
  const quote = String(a.quote ?? '').trim().slice(0, 8000);
  const note = String(a.note ?? '').trim().slice(0, 4000);
  if (kind === 'excerpt' && !quote) throw new Error('Cole ou escreva o excerto a guardar.');
  if (kind === 'note' && !note) throw new Error('Escreva a nota.');
  return Number(db.prepare('INSERT INTO annotations (doc_id, kind, page, quote, note, rects, color, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(docId, kind, Math.max(0, parseInt(a.page) || 0), quote, note, cleanRects(a.rects), HIGHLIGHT_COLORS.has(a.color) ? a.color : '', now()).lastInsertRowid);
}
export function updateAnnotation(id, a) {
  const kind = db.prepare('SELECT kind FROM annotations WHERE id = ?').get(id)?.kind;
  if (kind === 'excerpt' && !String(a.quote ?? '').trim()) throw new Error('Cole ou escreva o excerto a guardar.');
  if (kind === 'note' && !String(a.note ?? '').trim()) throw new Error('Escreva a nota.');
  const n = Number(db.prepare('UPDATE annotations SET page = ?, quote = ?, note = ? WHERE id = ?')
    .run(Math.max(0, parseInt(a.page) || 0), String(a.quote ?? '').trim().slice(0, 8000), String(a.note ?? '').trim().slice(0, 4000), id).changes);
  // a categoria (cor do realce) só muda se vier no pedido: quem edita só o texto não a apaga
  if (n && 'color' in a && HIGHLIGHT_COLORS.has(a.color)) db.prepare('UPDATE annotations SET color = ? WHERE id = ?').run(a.color, id);
  return n;
}
export const deleteAnnotation = (id) => Number(db.prepare('DELETE FROM annotations WHERE id = ?').run(id).changes);

/** Todos os excertos da biblioteca (com o documento de origem), com pesquisa insensível a acentos. */
export function listExcerpts(q = '', limit = 200, color = '') {
  const nq = norm(q);
  const rows = db.prepare(
    `SELECT a.id, a.doc_id AS docId, a.page, a.quote, a.note, a.color, a.created_at AS createdAt, d.title, d.author, d.nature, d.doc_date AS date, d.source, d.paged
     FROM annotations a JOIN documents d ON d.id = a.doc_id AND d.deleted_at = '' WHERE a.kind = 'excerpt' ORDER BY a.id DESC LIMIT 5000`).all();
  let out = nq ? rows.filter((r) => norm(`${r.quote} ${r.note} ${r.title}`).includes(nq)) : rows;
  // sem cor guardada, o realce é amarelo («facto»)
  if (HIGHLIGHT_COLORS.has(color)) out = out.filter((r) => (r.color || 'amarelo') === color);
  return out.slice(0, limit);
}

export const listHistory = (docId, limit = 100) =>
  db.prepare('SELECT id, at, field, old, new FROM doc_history WHERE doc_id = ? ORDER BY id DESC LIMIT ?').all(docId, limit);

/* ---------- artigos citados ---------- */
export const listArticles = (docId) =>
  db.prepare('SELECT code_key AS codeKey, code_label AS codeLabel, art, n FROM articles WHERE doc_id = ? ORDER BY code_label, CAST(art AS INTEGER), art').all(docId);

export function topArticles(q = '', limit = 300) {
  const rows = db.prepare(
    `SELECT a.code_key AS codeKey, a.code_label AS codeLabel, a.art, count(DISTINCT a.doc_id) AS docs, sum(a.n) AS mentions
     FROM articles a JOIN documents d ON d.id = a.doc_id AND d.deleted_at = '' GROUP BY a.code_key, a.art
     ORDER BY docs DESC, mentions DESC LIMIT 5000`).all();
  const nq = norm(q);
  return (nq ? rows.filter((r) => norm(`${r.codeLabel} ${r.art}`).includes(nq)) : rows).slice(0, limit);
}

/* ---------- documentos com texto semelhante (TF-IDF sobre os termos mais frequentes) ---------- */
export function similar(id, limit = 6) {
  const mine = db.prepare('SELECT term, tf FROM doc_tf WHERE doc_id = ?').all(id);
  if (mine.length < 5) return [];
  const N = db.prepare("SELECT count(*) n FROM documents WHERE deleted_at = ''").get().n;
  const idf = new Map();
  for (const { term } of mine) {
    const df = db.prepare('SELECT count(*) n FROM doc_tf WHERE term = ?').get(term).n;
    idf.set(term, Math.log((N + 1) / (df + 0.5)));
  }
  const mineMap = new Map(mine.map((r) => [r.term, r.tf]));
  const scores = new Map();
  const rows = db.prepare(
    `SELECT t.doc_id AS doc, t.term, t.tf FROM doc_tf t JOIN documents d ON d.id = t.doc_id AND d.deleted_at = ''
     WHERE t.doc_id <> ? AND t.term IN (${placeholders(mine.length)})`).all(id, ...mine.map((r) => r.term));
  for (const r of rows) {
    const w = Math.log(1 + mineMap.get(r.term)) * Math.log(1 + r.tf) * idf.get(r.term) ** 2;
    const e = scores.get(r.doc) ?? scores.set(r.doc, { score: 0, terms: [] }).get(r.doc);
    e.score += w;
    e.terms.push([r.term, w]);
  }
  const lens = new Map();
  for (const r of db.prepare(`SELECT doc_id, sum(ln * ln) AS s FROM (SELECT doc_id, log(1 + tf) AS ln FROM doc_tf WHERE doc_id IN (${placeholders(Math.max(scores.size, 1))})) GROUP BY doc_id`).all(...(scores.size ? [...scores.keys()] : [0]))) lens.set(r.doc_id, Math.sqrt(r.s));
  const top = [...scores.entries()]
    .filter(([, e]) => e.terms.length >= 4)
    .map(([doc, e]) => [doc, e.score / (lens.get(doc) || 1), e])
    .sort((a, b) => b[1] - a[1]).slice(0, limit);
  return rowsToDocs(top.map(([doc]) => getRow(doc))).map((d, i) => ({ ...d, sharedTerms: top[i][2].terms.sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t]) => t) }));
}

/** Documentos ainda sem artigos/termos calculados (bibliotecas anteriores): processa um lote de cada vez. */
export function backfillDerived(batch = 15) {
  const rows = db.prepare("SELECT id FROM documents WHERE derived_v < 2 AND deleted_at = '' LIMIT ?").all(batch);
  for (const { id } of rows) tx(() => indexLegal(id, getContent(id)));
  return db.prepare("SELECT count(*) n FROM documents WHERE derived_v < 2").get().n;
}

/* ---------- manutenção da base de dados ---------- */
export function dbInfo() {
  const file = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  const pages = db.prepare('PRAGMA page_count').get().page_count;
  const size = db.prepare('PRAGMA page_size').get().page_size;
  const free = db.prepare('PRAGMA freelist_count').get().freelist_count;
  return {
    bytes: file(DB_FILE) + file(DB_FILE + '-wal'), dbBytes: pages * size, freeBytes: free * size,
    lastMaintenance: getSetting('lastMaintenance') || '',
  };
}

/** Compacta o índice de pesquisa, atualiza estatísticas e (opcionalmente) recupera espaço. */
export function maintain({ vacuum = false } = {}) {
  const t0 = Date.now();
  const before = dbInfo();
  db.exec("INSERT INTO search_pages(search_pages) VALUES('optimize'); INSERT INTO search_meta(search_meta) VALUES('optimize');");
  db.exec('ANALYZE; PRAGMA optimize;');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  if (vacuum) db.exec('VACUUM');
  setSetting('lastMaintenance', now());
  const after = dbInfo();
  return { ms: Date.now() - t0, beforeBytes: before.bytes, afterBytes: after.bytes };
}


/* ---------- ficheiros partilhados entre documentos (mesmo conteúdo, uma só cópia no disco) ---------- */
export const storedNameInUse = (name) => !!db.prepare('SELECT 1 FROM documents WHERE stored_name = ? LIMIT 1').get(name);
export function storedForHash(sha, ext) {
  return db.prepare('SELECT stored_name FROM documents WHERE sha256 = ? AND stored_name LIKE ? LIMIT 1').get(sha, '%.' + ext)?.stored_name ?? null;
}
/** Junta ficheiros repetidos: documentos com o mesmo conteúdo passam a apontar para uma só cópia. Devolve os nomes a apagar. */
export function dedupeStoredFiles() {
  return tx(() => {
    const groups = db.prepare('SELECT sha256 FROM documents GROUP BY sha256 HAVING count(DISTINCT stored_name) > 1').all();
    const remove = [];
    for (const { sha256 } of groups) {
      const rows = db.prepare('SELECT id, stored_name, ext, size FROM documents WHERE sha256 = ? ORDER BY id').all(sha256);
      const keep = rows[0];
      for (const r of rows.slice(1)) {
        if (r.stored_name === keep.stored_name || r.ext !== keep.ext) continue;
        db.prepare('UPDATE documents SET stored_name = ? WHERE id = ?').run(keep.stored_name, r.id);
        remove.push({ name: r.stored_name, size: r.size });
      }
    }
    return remove.filter((r) => !storedNameInUse(r.name));
  });
}

/* ---------- prazos e lembretes ---------- */
export const DEADLINE_KINDS = ['prazo', 'audiência', 'caducidade', 'prescrição', 'voltar a ver', 'outro'];
const todayLocal = () => new Date().toLocaleDateString('sv-SE');
const DEADLINE_SQL = `SELECT dl.*, d.title AS doc_title, c.name AS collection_name FROM deadlines dl
  LEFT JOIN documents d ON d.id = dl.doc_id LEFT JOIN collections c ON c.id = dl.collection_id`;
const deadlineRow = (r) => ({ id: r.id, title: r.title, date: r.due_date, kind: r.kind, note: r.note, docId: r.doc_id, docTitle: r.doc_title || '',
  collectionId: r.collection_id, collectionName: r.collection_name || '', remindDays: r.remind_days, done: !!r.done });

export function listDeadlines({ done, docId, collectionId } = {}) {
  const where = [], args = [];
  if (done !== undefined && done !== null) { where.push('dl.done = ?'); args.push(done ? 1 : 0); }
  if (docId) { where.push('dl.doc_id = ?'); args.push(Number(docId)); }
  if (collectionId) { where.push('dl.collection_id = ?'); args.push(Number(collectionId)); }
  return db.prepare(`${DEADLINE_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY dl.done, dl.due_date, dl.id`).all(...args).map(deadlineRow);
}
function cleanDeadline(d) {
  const title = String(d.title ?? '').trim().slice(0, 200);
  const date = String(d.date ?? '');
  if (!title) throw new Error('Indique o que é o prazo.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Indique uma data válida.');
  return { title, date, kind: DEADLINE_KINDS.includes(d.kind) ? d.kind : 'prazo', note: String(d.note ?? '').trim().slice(0, 2000),
    docId: db.prepare('SELECT 1 FROM documents WHERE id = ?').get(Number(d.docId)) ? Number(d.docId) : null,
    collectionId: db.prepare('SELECT 1 FROM collections WHERE id = ?').get(Number(d.collectionId)) ? Number(d.collectionId) : null, remind: Math.min(60, Math.max(0, parseInt(d.remindDays) || 0)) };
}
export function addDeadline(d) {
  const c = cleanDeadline(d);
  return Number(db.prepare('INSERT INTO deadlines (title, due_date, kind, note, doc_id, collection_id, remind_days, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(c.title, c.date, c.kind, c.note, c.docId, c.collectionId, c.remind, now()).lastInsertRowid);
}
export function updateDeadline(id, d) {
  const c = cleanDeadline(d);
  return Number(db.prepare('UPDATE deadlines SET title=?, due_date=?, kind=?, note=?, doc_id=?, collection_id=?, remind_days=? WHERE id=?')
    .run(c.title, c.date, c.kind, c.note, c.docId, c.collectionId, c.remind, id).changes);
}
export const setDeadlineDone = (id, v) => Number(db.prepare('UPDATE deadlines SET done = ? WHERE id = ?').run(v ? 1 : 0, id).changes);
export const deleteDeadline = (id) => Number(db.prepare('DELETE FROM deadlines WHERE id = ?').run(id).changes);
/** Prazos por cumprir que já terminaram ou que estão dentro da janela de aviso. */
export function dueSoon() {
  const t = todayLocal();
  return db.prepare(`${DEADLINE_SQL} WHERE dl.done = 0 AND date(dl.due_date, '-' || dl.remind_days || ' days') <= ? ORDER BY dl.due_date LIMIT 20`).all(t)
    .map((r) => ({ ...deadlineRow(r), overdue: r.due_date < t, today: r.due_date === t }));
}

/* ---------- banco de cláusulas e modelos ---------- */
const clauseRow = (r) => ({ id: r.id, title: r.title, body: r.body, category: r.category, sourceDocId: r.source_doc_id, sourceTitle: r.source_title || '', createdAt: r.created_at, updatedAt: r.updated_at });
const CLAUSE_SQL = 'SELECT c.*, d.title AS source_title FROM clauses c LEFT JOIN documents d ON d.id = c.source_doc_id';
export function listClauses(q = '') {
  const rows = db.prepare(`${CLAUSE_SQL} ORDER BY c.title COLLATE NOCASE`).all().map(clauseRow);
  const nq = norm(q);
  return nq ? rows.filter((r) => norm(`${r.title} ${r.body} ${r.category}`).includes(nq)) : rows;
}
function cleanClause(c) {
  const title = String(c.title ?? '').trim().slice(0, 200), body = String(c.body ?? '').trim().slice(0, 20000);
  if (!title) throw new Error('Dê um nome à cláusula.');
  if (!body) throw new Error('Escreva ou cole o texto da cláusula.');
  return { title, body, category: String(c.category ?? '').trim().slice(0, 100), source: Number(c.sourceDocId) || null };
}
export function addClause(c) {
  const v = cleanClause(c);
  return Number(db.prepare('INSERT INTO clauses (title, body, category, source_doc_id, created_at, updated_at) VALUES (?,?,?,?,?,?)').run(v.title, v.body, v.category, v.source, now(), now()).lastInsertRowid);
}
export function updateClause(id, c) {
  const v = cleanClause(c);
  return Number(db.prepare('UPDATE clauses SET title=?, body=?, category=?, source_doc_id=?, updated_at=? WHERE id=?').run(v.title, v.body, v.category, v.source, now(), id).changes);
}
export const deleteClause = (id) => Number(db.prepare('DELETE FROM clauses WHERE id = ?').run(id).changes);

init();
