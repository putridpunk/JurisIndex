import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { norm, chunkPlain, textHash, ptVariants } from './util.js';
import { analyzeLegal } from './legal.js';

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
  c.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return c;
}
export function init() {
  conn = openConn(DB_FILE);
  migrate();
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
  keywords: t.keywords, tags: t.tags, authors: t.authors,
});
const rowsToDocs = (rows) => {
  const t = termsOf(rows.map((r) => r.id));
  return rows.map((r) => publicRow(r, t.get(r.id)));
};

/* ---------- texto por páginas, identificadores jurídicos, índice de metadados ---------- */
function writePages(id, pages) {
  const lo = id * PAGE_BASE;
  db.prepare('DELETE FROM search_pages WHERE rowid BETWEEN ? AND ?').run(lo, lo + PAGE_BASE - 1);
  const ins = db.prepare('INSERT INTO search_pages (rowid, content) VALUES (?, ?)');
  const max = PAGE_BASE - 1;
  const list = pages.length > max ? [...pages.slice(0, max - 1), pages.slice(max - 1).join('\n\n')] : pages;
  list.forEach((p, i) => p && ins.run(lo + i + 1, p));
}

export function getPages(id) {
  const lo = id * PAGE_BASE;
  const n = db.prepare('SELECT page_count FROM documents WHERE id = ?').get(id)?.page_count ?? 0;
  const out = Array.from({ length: n }, () => '');
  for (const r of db.prepare('SELECT rowid - ? AS page, content FROM search_pages WHERE rowid BETWEEN ? AND ?').all(lo, lo + 1, lo + PAGE_BASE - 1)) {
    if (r.page >= 1 && r.page <= n) out[r.page - 1] = r.content;
  }
  return out;
}
export const getContent = (id) => getPages(id).filter(Boolean).join('\n\n');

function indexLegal(id, text) {
  const d = db.prepare('SELECT nature, title FROM documents WHERE id = ?').get(id);
  const { ids, cites } = analyzeLegal(text, { nature: d.nature, title: d.title });
  db.prepare('DELETE FROM refs WHERE doc_id = ?').run(id);
  const ins = db.prepare('INSERT OR IGNORE INTO refs (doc_id, kind, type, key, label) VALUES (?,?,?,?,?)');
  for (const r of ids) ins.run(id, 'id', r.type, r.key, r.label);
  for (const r of cites) ins.run(id, 'cite', r.type, r.key, r.label);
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
          file_name,stored_name,ext,mime,size,sha256,text_len,created_at,updated_at,paged,page_count,text_hash,ocr_status)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        meta.title, norm(meta.title), meta.author, meta.nature, meta.description, meta.date, meta.source, meta.category,
        file.fileName, file.storedName, file.ext, file.mime, file.size, file.sha256, text.length, ts, ts,
        file.paged ? 1 : 0, pages.length, textHash(text), file.ocrStatus || '',
      );
    const id = Number(r.lastInsertRowid);
    setTerms(id, 'keyword', meta.keywords);
    setTerms(id, 'tag', meta.tags);
    setTerms(id, 'author', splitAuthors(meta.author));
    writePages(id, pages);
    indexLegal(id, text);
    reindexMeta(id);
    return id;
  });
}

export function updateDocument(id, meta) {
  return tx(() => {
    const old = db.prepare('SELECT nature, title FROM documents WHERE id = ?').get(id);
    if (!old) return false;
    db.prepare(
      `UPDATE documents SET title=?, title_sort=?, author=?, nature=?, description=?, doc_date=?, source=?, category=?, updated_at=? WHERE id=?`,
    ).run(meta.title, norm(meta.title), meta.author, meta.nature, meta.description, meta.date, meta.source, meta.category, now(), id);
    setTerms(id, 'keyword', meta.keywords);
    setTerms(id, 'tag', meta.tags);
    setTerms(id, 'author', splitAuthors(meta.author));
    if (old.nature !== meta.nature || old.title !== meta.title) indexLegal(id, getContent(id));
    reindexMeta(id);
    return true;
  });
}

export function setNotes(id, notes) {
  return tx(() => {
    const r = db.prepare('UPDATE documents SET notes = ?, updated_at = ? WHERE id = ?').run(String(notes).slice(0, 20000), now(), id);
    if (!r.changes) return false;
    reindexMeta(id);
    return true;
  });
}

/** Substitui o ficheiro (e o texto) mantendo os metadados. */
export function replaceFile(id, file, pages) {
  const text = pages.join('\n\n');
  return tx(() => {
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
    return true;
  });
}

/** Atualiza só o texto (ex.: depois do OCR). */
export function setPages(id, pages, { ocrStatus } = {}) {
  const text = pages.join('\n\n');
  return tx(() => {
    db.prepare('UPDATE documents SET text_len=?, page_count=?, text_hash=?, paged=1, ocr_status=?, ocr_progress=?, updated_at=? WHERE id=?')
      .run(text.length, pages.length, textHash(text), ocrStatus ?? '', '', now(), id);
    writePages(id, pages);
    indexLegal(id, text);
    reindexMeta(id);
  });
}

export const setOcr = (id, status, progress = '') =>
  db.prepare('UPDATE documents SET ocr_status = ?, ocr_progress = ? WHERE id = ?').run(status, progress, id);
export const pendingOcr = () =>
  db.prepare("SELECT id FROM documents WHERE ocr_status IN ('pending','running') AND deleted_at = ''").all().map((r) => r.id);

/* ---------- lixeira ---------- */
export function softDelete(ids) {
  return tx(() => ids.reduce((n, id) => n + Number(db.prepare("UPDATE documents SET deleted_at = ? WHERE id = ? AND deleted_at = ''").run(now(), id).changes), 0));
}
export function restore(ids) {
  return tx(() => ids.reduce((n, id) => n + Number(db.prepare("UPDATE documents SET deleted_at = '' WHERE id = ? AND deleted_at <> ''").run(id).changes), 0));
}
/** Elimina definitivamente; devolve os nomes dos ficheiros a apagar do disco. */
export function purge(ids) {
  return tx(() => {
    const names = [];
    for (const id of ids) {
      const d = db.prepare('SELECT stored_name FROM documents WHERE id = ?').get(id);
      if (!d) continue;
      db.prepare('DELETE FROM search_meta WHERE rowid = ?').run(id);
      db.prepare('DELETE FROM search_pages WHERE rowid BETWEEN ? AND ?').run(id * PAGE_BASE, id * PAGE_BASE + PAGE_BASE - 1);
      db.prepare('DELETE FROM documents WHERE id = ?').run(id);
      names.push(d.stored_name);
    }
    return names;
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
  d.identifiers = db.prepare("SELECT type, label FROM refs WHERE doc_id = ? AND kind = 'id' ORDER BY rowid").all(id);
  d.collections = collectionsOfDoc(id);
  return d;
}

export const findByHash = (sha) =>
  db.prepare("SELECT id, title FROM documents WHERE sha256 = ? AND deleted_at = '' LIMIT 1").get(sha) ?? null;

/** Pré-verificação barata (nome + tamanho) para não reenviar ficheiros já importados. */
export function knownFiles(list) {
  const st = db.prepare("SELECT 1 FROM documents WHERE file_name = ? AND size = ? AND deleted_at = '' LIMIT 1");
  return list.map((f) => !!st.get(String(f.name), Number(f.size)));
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
const SORTS = {
  title: 'd.title_sort',
  author: 'd.author COLLATE NOCASE',
  nature: 'd.nature COLLATE NOCASE',
  date: "(d.doc_date = ''), d.doc_date",
  added: 'd.created_at',
};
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
    sets.push('SELECT rowid / 100000 AS id FROM search_pages WHERE search_pages MATCH ?');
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
  if (p.ocr === 'needed') where.push("d.ocr_status IN ('needed','failed')");
  if (p.ids) { where.push(`d.id IN (${placeholders(p.ids.length)})`); args.push(...p.ids); }
  if (p.collection) {
    where.push('EXISTS (SELECT 1 FROM collection_docs cd WHERE cd.doc_id = d.id AND cd.collection_id = ?)');
    args.push(Number(p.collection));
  }
  if (p.authorIs) termFilter('author', p.authorIs);
  if (p.keywordIs) termFilter('keyword', p.keywordIs);
  if (p.tagIs) termFilter('tag', p.tagIs);
  if (p.from) { where.push("d.doc_date <> '' AND d.doc_date >= ?"); args.push(p.from); }
  if (p.to) { where.push("d.doc_date <> '' AND substr(d.doc_date,1,length(?)) <= ?"); args.push(p.to, p.to); }

  const byRelevance = useFts && (p.sort === 'relevance' || !SORTS[p.sort]);
  let cte = '', cteArgs = [], from = 'documents d', rankSel = '';
  if (useFts) {
    cte = `WITH cand(id) AS (${sets.join(' INTERSECT ')})`;
    cteArgs = [...sargs];
    from = 'cand JOIN documents d ON d.id = cand.id';
    if (byRelevance) {
      const orAll = allTok.join(' OR ');
      cte += `, mt AS MATERIALIZED (SELECT rowid AS id, bm25(search_meta, 10.0, 5.0, 8.0, 3.0, 2.0, 3.0, 2.0, 4.0) AS r FROM search_meta WHERE search_meta MATCH ?)`;
      cteArgs.push(orAll);
      if (contentTok.length) {
        cte += `, ct AS MATERIALIZED (SELECT id, min(r) AS r FROM (SELECT rowid / 100000 AS id, rank AS r FROM search_pages WHERE search_pages MATCH ?) GROUP BY id)`;
        cteArgs.push(contentTok.join(' OR '));
        from += ' LEFT JOIN mt ON mt.id = d.id LEFT JOIN ct ON ct.id = d.id';
        rankSel = ', (coalesce(mt.r, 0) * 3 + coalesce(ct.r, 0)) AS rank';
      } else {
        from += ' LEFT JOIN mt ON mt.id = d.id';
        rankSel = ', coalesce(mt.r, 0) AS rank';
      }
    }
  }
  const whereSql = 'WHERE ' + where.join(' AND ');
  const dir = p.order === 'desc' ? 'DESC' : 'ASC';
  let orderSql;
  if (byRelevance) orderSql = 'rank ASC, d.id DESC';
  else if (SORTS[p.sort]) orderSql = `${SORTS[p.sort]} ${dir}, d.id DESC`;
  else orderSql = 'd.created_at DESC, d.id DESC';
  const pageSize = p.unlimited ? 1_000_000 : Math.min(Math.max(parseInt(p.pageSize) || 20, 1), 100);
  const page = Math.max(parseInt(p.page) || 1, 1);

  // a contagem só precisa dos candidatos (sem as CTEs de relevância)
  const cteForCount = useFts ? `WITH cand(id) AS (${sets.join(' INTERSECT ')})` : '';
  const total = db
    .prepare(`${cteForCount} SELECT count(*) AS n FROM ${useFts ? 'cand JOIN documents d ON d.id = cand.id' : 'documents d'} ${whereSql}`)
    .get(...(useFts ? sargs : []), ...args).n;

  const rows = db
    .prepare(`${cte} SELECT d.*${rankSel} FROM ${from} ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
    .all(...cteArgs, ...args, pageSize, (page - 1) * pageSize);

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
  return { total, page, pageSize, pages: Math.max(Math.ceil(total / pageSize), 1), results };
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

/* ---------- agregados ---------- */
const LIVE_TERMS = "FROM terms t JOIN documents d ON d.id = t.doc_id AND d.deleted_at = ''";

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
    ocrActive: count("SELECT count(*) n FROM documents WHERE deleted_at = '' AND ocr_status IN ('pending','running')"),
    ocrNeeded: count("SELECT count(*) n FROM documents WHERE deleted_at = '' AND ocr_status IN ('needed','failed')"),
    collections: listCollections().slice(0, 8),
    savedSearches: listSavedSearches().slice(0, 8),
    lastBackup: getSetting('lastBackup') || '',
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
  };
}

/** Lista de valores (com contagem) para filtros, sugestões e gestão. `q` filtra por texto contido. */
export function listTerms(kind, q = '', limit = 0, order = 'count') {
  const lim = limit > 0 ? limit : -1;
  const nq = norm(q);
  const orderBy = order === 'alpha' ? 'value COLLATE NOCASE' : 'n DESC, value COLLATE NOCASE';
  if (kind === 'category' || kind === 'nature') {
    const c = kind === 'category' ? 'category' : 'nature';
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
    `SELECT c.type, c.label FROM refs c WHERE c.kind = 'cite' AND c.doc_id = ? AND NOT EXISTS (
       SELECT 1 FROM refs i JOIN documents d ON d.id = i.doc_id AND d.deleted_at = '' WHERE i.kind = 'id' AND i.key = c.key)
     ORDER BY c.rowid LIMIT 25`).all(id);
  return { cites, citedBy, external };
}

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

export const listSavedSearches = () => db.prepare('SELECT id, name, route, query FROM saved_searches ORDER BY name COLLATE NOCASE').all();
export const addSavedSearch = (name, route, query) =>
  Number(db.prepare('INSERT INTO saved_searches (name, route, query, created_at) VALUES (?,?,?,?)').run(name, route, query, now()).lastInsertRowid);
export const deleteSavedSearch = (id) => Number(db.prepare('DELETE FROM saved_searches WHERE id = ?').run(id).changes);

/* ---------- coleções ---------- */
export const listCollections = () =>
  db.prepare(
    `SELECT c.id, c.name, c.description, count(d.id) AS n FROM collections c
     LEFT JOIN collection_docs cd ON cd.collection_id = c.id LEFT JOIN documents d ON d.id = cd.doc_id AND d.deleted_at = ''
     GROUP BY c.id ORDER BY c.name COLLATE NOCASE`).all();
export const getCollection = (id) => db.prepare('SELECT id, name, description FROM collections WHERE id = ?').get(id) ?? null;
export function createCollection(name, description = '') {
  name = String(name ?? '').trim().slice(0, 120);
  if (!name) throw new Error('Indique o nome da coleção.');
  try {
    return Number(db.prepare('INSERT INTO collections (name, description, created_at) VALUES (?,?,?)').run(name, String(description).slice(0, 1000), now()).lastInsertRowid);
  } catch {
    throw new Error('Já existe uma coleção com esse nome.');
  }
}
export function updateCollection(id, name, description = '') {
  name = String(name ?? '').trim().slice(0, 120);
  if (!name) throw new Error('Indique o nome da coleção.');
  try {
    return Number(db.prepare('UPDATE collections SET name = ?, description = ? WHERE id = ?').run(name, String(description).slice(0, 1000), id).changes);
  } catch {
    throw new Error('Já existe uma coleção com esse nome.');
  }
}
export const deleteCollection = (id) => Number(db.prepare('DELETE FROM collections WHERE id = ?').run(id).changes);
export function addToCollection(id, docIds) {
  const st = db.prepare('INSERT OR IGNORE INTO collection_docs (collection_id, doc_id, added_at) VALUES (?,?,?)');
  return tx(() => docIds.reduce((n, d) => n + Number(st.run(id, d, now()).changes), 0));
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
      reindexMeta(id);
    }
    return ids.length;
  });
}
export function bulkRemoveTerm(ids, kind, term) {
  return tx(() => {
    for (const id of ids) {
      db.prepare('DELETE FROM terms WHERE doc_id = ? AND kind = ? AND norm = ?').run(id, kind, norm(term));
      reindexMeta(id);
    }
    return ids.length;
  });
}
export function bulkSetCategory(ids, category) {
  const c = String(category ?? '').trim().slice(0, 120);
  const st = db.prepare('UPDATE documents SET category = ?, updated_at = ? WHERE id = ?');
  return tx(() => ids.reduce((n, id) => n + Number(st.run(c, now(), id).changes), 0));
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

init();
