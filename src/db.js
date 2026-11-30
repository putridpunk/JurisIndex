import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.JURIS_DATA || 'data');
export const FILES_DIR = path.join(DATA_DIR, 'files');
export const TMP_DIR = path.join(DATA_DIR, 'tmp');
for (const d of [DATA_DIR, FILES_DIR, TMP_DIR]) fs.mkdirSync(d, { recursive: true });

export const db = new DatabaseSync(path.join(DATA_DIR, 'jurisindex.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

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
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_doc_nature ON documents(nature);
CREATE INDEX IF NOT EXISTS idx_doc_created ON documents(created_at);
CREATE INDEX IF NOT EXISTS idx_doc_sha ON documents(sha256);

CREATE TABLE IF NOT EXISTS terms (
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,            -- keyword | tag | author
  term TEXT NOT NULL,
  norm TEXT NOT NULL,
  PRIMARY KEY (doc_id, kind, norm)
);
CREATE INDEX IF NOT EXISTS idx_terms_lookup ON terms(kind, norm);

CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(
  title, author, keywords, description, nature, tags, content,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);
`);

/* ---------- helpers ---------- */
export function norm(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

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
  const rows = db
    .prepare(`SELECT doc_id, kind, term FROM terms WHERE doc_id IN (${ids.map(() => '?').join(',')}) ORDER BY rowid`)
    .all(...ids);
  for (const r of rows) {
    const o = out.get(r.doc_id);
    (r.kind === 'keyword' ? o.keywords : r.kind === 'tag' ? o.tags : o.authors).push(r.term);
  }
  return out;
}

const publicRow = (r, t) => ({
  id: r.id,
  title: r.title,
  author: r.author,
  nature: r.nature,
  description: r.description,
  date: r.doc_date,
  source: r.source,
  category: r.category,
  fileName: r.file_name,
  ext: r.ext,
  mime: r.mime,
  size: r.size,
  textLength: r.text_len,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  keywords: t.keywords,
  tags: t.tags,
  authors: t.authors,
});

function reindex(id, content) {
  const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
  const t = termsOf([id]).get(id);
  if (content === undefined) {
    content = db.prepare('SELECT content FROM fts WHERE rowid = ?').get(id)?.content ?? '';
  }
  db.prepare('DELETE FROM fts WHERE rowid = ?').run(id);
  db.prepare(
    'INSERT INTO fts (rowid, title, author, keywords, description, nature, tags, content) VALUES (?,?,?,?,?,?,?,?)',
  ).run(id, d.title, d.author, t.keywords.join(', '), d.description, d.nature, t.tags.join(', '), content);
}

/* ---------- CRUD ---------- */
const now = () => new Date().toISOString();

export function createDocument(meta, file, content) {
  return tx(() => {
    const ts = now();
    const r = db
      .prepare(
        `INSERT INTO documents (title,title_sort,author,nature,description,doc_date,source,category,
          file_name,stored_name,ext,mime,size,sha256,text_len,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        meta.title, norm(meta.title), meta.author, meta.nature, meta.description, meta.date, meta.source, meta.category,
        file.fileName, file.storedName, file.ext, file.mime, file.size, file.sha256, content.length, ts, ts,
      );
    const id = Number(r.lastInsertRowid);
    setTerms(id, 'keyword', meta.keywords);
    setTerms(id, 'tag', meta.tags);
    setTerms(id, 'author', splitAuthors(meta.author));
    reindex(id, content);
    return id;
  });
}

export function updateDocument(id, meta) {
  return tx(() => {
    const r = db
      .prepare(
        `UPDATE documents SET title=?, title_sort=?, author=?, nature=?, description=?, doc_date=?, source=?, category=?, updated_at=?
         WHERE id=?`,
      )
      .run(meta.title, norm(meta.title), meta.author, meta.nature, meta.description, meta.date, meta.source, meta.category, now(), id);
    if (!r.changes) return false;
    setTerms(id, 'keyword', meta.keywords);
    setTerms(id, 'tag', meta.tags);
    setTerms(id, 'author', splitAuthors(meta.author));
    reindex(id);
    return true;
  });
}

export function replaceFile(id, file, content) {
  return tx(() => {
    const r = db
      .prepare(
        `UPDATE documents SET file_name=?, stored_name=?, ext=?, mime=?, size=?, sha256=?, text_len=?, updated_at=? WHERE id=?`,
      )
      .run(file.fileName, file.storedName, file.ext, file.mime, file.size, file.sha256, content.length, now(), id);
    if (!r.changes) return false;
    reindex(id, content);
    return true;
  });
}

export function deleteDocument(id) {
  return tx(() => {
    const d = db.prepare('SELECT stored_name FROM documents WHERE id = ?').get(id);
    if (!d) return null;
    db.prepare('DELETE FROM fts WHERE rowid = ?').run(id);
    db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    return d.stored_name;
  });
}

export function getRow(id) {
  return db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
}

export function getDocument(id) {
  const r = getRow(id);
  return r ? publicRow(r, termsOf([id]).get(id)) : null;
}

export function getContent(id) {
  return db.prepare('SELECT content FROM fts WHERE rowid = ?').get(id)?.content ?? '';
}

export function findByHash(sha) {
  return db.prepare('SELECT id, title FROM documents WHERE sha256 = ? LIMIT 1').get(sha) ?? null;
}

/* ---------- search ---------- */
function ftsExpr(input) {
  const parts = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  const s = String(input ?? '').normalize('NFC');
  while ((m = re.exec(s))) {
    const toks = (m[1] ?? m[2]).match(/[\p{L}\p{N}]+/gu);
    if (!toks) continue;
    if (toks.length > 1) parts.push(`"${toks.join(' ')}"`);
    else parts.push(`"${toks[0]}"${toks[0].length >= 2 ? '*' : ''}`);
  }
  return parts.join(' AND ');
}

const FIELD_COLS = {
  title: 'title',
  author: 'author',
  keywords: 'keywords tags',
  description: 'description',
  nature: 'nature',
  content: 'content',
};

const SORTS = {
  title: 'd.title_sort',
  author: 'd.author COLLATE NOCASE',
  nature: 'd.nature COLLATE NOCASE',
  date: "(d.doc_date = ''), d.doc_date",
  added: 'd.created_at',
};

const hl = (s) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\u0001/g, '<mark>')
    .replace(/\u0002/g, '</mark>');

export function search(p = {}) {
  const match = [];
  const q = ftsExpr(p.q);
  if (q) match.push(`(${q})`);
  for (const [k, cols] of Object.entries(FIELD_COLS)) {
    const e = ftsExpr(p[k]);
    if (e) match.push(`{${cols}} : (${e})`);
  }
  const useFts = match.length > 0;

  const where = [];
  const args = [];
  const termFilter = (kind, value) => {
    where.push('EXISTS (SELECT 1 FROM terms t WHERE t.doc_id = d.id AND t.kind = ? AND t.norm = ?)');
    args.push(kind, norm(value));
  };
  if (p.natureIs) {
    where.push('d.nature = ? COLLATE NOCASE');
    args.push(p.natureIs);
  }
  if (p.category) {
    where.push('d.category = ? COLLATE NOCASE');
    args.push(p.category);
  }
  if (p.authorIs) termFilter('author', p.authorIs);
  if (p.keywordIs) termFilter('keyword', p.keywordIs);
  if (p.tagIs) termFilter('tag', p.tagIs);
  if (p.from) {
    where.push("d.doc_date <> '' AND d.doc_date >= ?");
    args.push(p.from);
  }
  if (p.to) {
    where.push("d.doc_date <> '' AND substr(d.doc_date,1,length(?)) <= ?");
    args.push(p.to, p.to);
  }

  const matchArgs = useFts ? [match.join(' AND ')] : [];
  const from = useFts ? 'fts JOIN documents d ON d.id = fts.rowid' : 'documents d';
  const w = [...(useFts ? ['fts MATCH ?'] : []), ...where];
  const whereSql = w.length ? 'WHERE ' + w.join(' AND ') : '';

  const total = db.prepare(`SELECT count(*) AS n FROM ${from} ${whereSql}`).get(...matchArgs, ...args).n;

  const dir = p.order === 'desc' ? 'DESC' : 'ASC';
  let orderSql;
  if (p.sort === 'relevance' && useFts) orderSql = 'rank ASC, d.id DESC';
  else if (SORTS[p.sort]) orderSql = `${SORTS[p.sort]} ${dir}, d.id DESC`;
  else orderSql = useFts ? 'rank ASC, d.id DESC' : 'd.created_at DESC, d.id DESC';

  const pageSize = Math.min(Math.max(parseInt(p.pageSize) || 20, 1), 100);
  const page = Math.max(parseInt(p.page) || 1, 1);

  const sel = useFts
    ? `d.*, bm25(fts, 10.0, 5.0, 8.0, 3.0, 2.0, 3.0, 1.0) AS rank,
       snippet(fts, 6, char(1), char(2), ' … ', 28) AS sn_content,
       snippet(fts, 3, char(1), char(2), ' … ', 28) AS sn_desc`
    : 'd.*';
  const rows = db
    .prepare(`SELECT ${sel} FROM ${from} ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
    .all(...matchArgs, ...args, pageSize, (page - 1) * pageSize);

  const terms = termsOf(rows.map((r) => r.id));
  const results = rows.map((r) => {
    const o = publicRow(r, terms.get(r.id));
    if (useFts) {
      const cand = [r.sn_content, r.sn_desc].find((s) => s && s.includes('\u0001'));
      if (cand) o.snippet = hl(cand);
    }
    return o;
  });
  return { total, page, pageSize, pages: Math.max(Math.ceil(total / pageSize), 1), results };
}

/* ---------- aggregates ---------- */
export function stats() {
  const total = db.prepare('SELECT count(*) n, coalesce(sum(size),0) bytes FROM documents').get();
  const byNature = db
    .prepare(`SELECT CASE WHEN nature='' THEN 'Sem classificação' ELSE nature END AS nature, count(*) AS n
              FROM documents GROUP BY nature ORDER BY n DESC`)
    .all();
  const recent = db.prepare('SELECT id FROM documents ORDER BY created_at DESC, id DESC LIMIT 8').all();
  const t = termsOf(recent.map((r) => r.id));
  return {
    total: total.n,
    bytes: total.bytes,
    byNature,
    recent: recent.map((r) => publicRow(getRow(r.id), t.get(r.id))),
  };
}

export function facets() {
  const col = (c) =>
    db.prepare(`SELECT ${c} AS value, count(*) AS n FROM documents WHERE ${c} <> '' GROUP BY ${c} COLLATE NOCASE ORDER BY n DESC, value`).all();
  const term = (k, limit) =>
    db
      .prepare(
        `SELECT min(term) AS value, count(*) AS n FROM terms WHERE kind = ? GROUP BY norm ORDER BY n DESC, value LIMIT ?`,
      )
      .all(k, limit);
  return {
    natures: col('nature'),
    categories: col('category'),
    authors: term('author', 300),
    keywords: term('keyword', 300),
    tags: term('tag', 200),
  };
}
