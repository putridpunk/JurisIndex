import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './db.js';
import { FILES_DIR, TMP_DIR, norm, splitKeywords } from './db.js';
import { validateFile, extractText, docxToHtml, decodeText, FileError, TYPES } from './extract.js';
import { suggestMetadata, NATURES } from './suggest.js';

const MAX_MB = Number(process.env.JURIS_MAX_MB || 100);
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.json({ limit: '1mb' }));

const upload = multer({
  dest: TMP_DIR,
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 50 },
});
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const httpErr = (status, message) => Object.assign(new Error(message), { status });

const fixName = (n) => {
  // o multer entrega os nomes em latin1
  const s = Buffer.from(n, 'latin1').toString('utf8');
  return (s.includes('�') ? n : s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 255);
};
const sha256 = async (p) => crypto.createHash('sha256').update(await fs.readFile(p)).digest('hex');
const rm = (p) => fs.rm(p, { force: true }).catch(() => {});
const idParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw httpErr(400, 'Identificador inválido.');
  return id;
};

/* ---------- validação de metadados ---------- */
function cleanMeta(b = {}, { requireTitle = true } = {}) {
  const s = (v, max) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);
  const m = {
    title: s(b.title, 500),
    author: s(b.author, 500),
    nature: s(b.nature, 120),
    description: s(b.description, 5000),
    date: s(b.date, 10),
    source: s(b.source, 500),
    category: s(b.category, 120),
    keywords: splitKeywords(b.keywords).map((x) => x.slice(0, 100)).slice(0, 60),
    tags: splitKeywords(b.tags).map((x) => x.slice(0, 60)).slice(0, 40),
  };
  if (requireTitle && !m.title) throw httpErr(400, 'O título é obrigatório.');
  if (m.date) {
    const ok = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(m.date);
    if (!ok) throw httpErr(400, 'Data inválida. Use AAAA, AAAA-MM ou AAAA-MM-DD.');
  }
  return m;
}

/* ---------- consultas ---------- */
app.get('/api/stats', (req, res) => res.json(store.stats()));
app.get('/api/facets', (req, res) => res.json({ ...store.facets(), suggestedNatures: NATURES }));

function searchParams(q) {
  const str = (k) => (typeof q[k] === 'string' ? q[k].slice(0, 500) : '');
  const rawDate = (k) => (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(str(k)) ? str(k) : '');
  return {
    q: str('q'), title: str('title'), author: str('author'), keywords: str('keywords'),
    description: str('description'), nature: str('nature'), content: str('content'),
    natureIs: str('natureIs'), category: str('category'), authorIs: str('authorIs'),
    keywordIs: str('keywordIs'), tagIs: str('tagIs'), favorite: str('favorite') === '1',
    from: rawDate('from'), to: rawDate('to'),
    sort: str('sort'), order: str('order'), page: str('page'), pageSize: str('pageSize'),
  };
}
app.get('/api/search', (req, res) => res.json(store.search(searchParams(req.query))));

/* ---------- favoritos, relacionados, histórico, termos, lote ---------- */
const idList = (v) => {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(Number))];
  if (!ids.length || ids.length > 5000 || ids.some((i) => !Number.isInteger(i) || i < 1)) throw httpErr(400, 'Selecione pelo menos um documento.');
  return ids;
};
const KINDS = new Set(['keyword', 'tag', 'category']);
const kindOf = (v) => {
  if (!KINDS.has(v)) throw httpErr(400, 'Tipo inválido.');
  return v;
};

app.put('/api/documents/:id/favorite', (req, res) => {
  const id = idParam(req);
  if (!store.setFavorite([id], !!req.body.favorite)) throw httpErr(404, 'Documento não encontrado.');
  res.json({ favorite: !!req.body.favorite });
});
app.get('/api/documents/:id/related', (req, res) => res.json(store.related(idParam(req))));

app.get('/api/history', (req, res) => res.json(store.getHistory()));
app.post('/api/history', (req, res) => { store.addHistory(req.body.q); res.status(204).end(); });
app.delete('/api/history', (req, res) => { store.clearHistory(); res.status(204).end(); });

app.get('/api/terms', (req, res) => res.json(store.listTerms(kindOf(req.query.kind))));
app.post('/api/terms/rename', (req, res) => {
  try {
    res.json({ updated: store.renameTerm(kindOf(req.body.kind), String(req.body.from ?? ''), req.body.to) });
  } catch (e) {
    throw e.status ? e : httpErr(400, e.message);
  }
});
app.post('/api/terms/delete', (req, res) => res.json({ updated: store.deleteTerm(kindOf(req.body.kind), String(req.body.term ?? '')) }));

app.post(
  '/api/bulk',
  wrap(async (req, res) => {
    const ids = idList(req.body.ids);
    const { action, value } = req.body;
    try {
      if (action === 'delete') {
        let n = 0;
        for (const id of ids) {
          const stored = store.deleteDocument(id);
          if (stored) { n++; await rm(path.join(FILES_DIR, stored)); }
        }
        return res.json({ updated: n });
      }
      if (action === 'favorite' || action === 'unfavorite') return res.json({ updated: store.setFavorite(ids, action === 'favorite') });
      if (action === 'setCategory') return res.json({ updated: store.bulkSetCategory(ids, value) });
      if (action === 'addTag') return res.json({ updated: store.bulkAddTerm(ids, 'tag', value) });
      if (action === 'addKeyword') return res.json({ updated: store.bulkAddTerm(ids, 'keyword', value) });
    } catch (e) {
      throw e.status ? e : httpErr(400, e.message);
    }
    throw httpErr(400, 'Ação inválida.');
  }),
);

/* ---------- exportação de informação bibliográfica ---------- */
const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '') || 'doc';
const bibType = (n) => {
  const k = norm(n);
  if (k.startsWith('artigo')) return { bib: 'article', ris: 'JOUR' };
  if (k.startsWith('capitulo')) return { bib: 'incollection', ris: 'CHAP' };
  if (k.startsWith('livro')) return { bib: 'book', ris: 'BOOK' };
  if (k.startsWith('dissertacao')) return { bib: 'mastersthesis', ris: 'THES' };
  if (k.startsWith('tese')) return { bib: 'phdthesis', ris: 'THES' };
  if (k.startsWith('legislacao')) return { bib: 'misc', ris: 'STAT' };
  if (k.startsWith('jurisprudencia')) return { bib: 'misc', ris: 'CASE' };
  return { bib: 'misc', ris: 'GEN' };
};
const bibEsc = (s) => String(s).replace(/[{}]/g, '').replace(/\s+/g, ' ');
const toBibtex = (d) => {
  const t = bibType(d.nature);
  const first = (d.authors[0] || 'anon').split(',')[0].trim().split(/\s+/).pop();
  const f = [['title', d.title], ['author', d.authors.join(' and ')], ['year', d.date.slice(0, 4)],
    [t.bib === 'article' ? 'journal' : 'howpublished', d.source], ['keywords', d.keywords.join(', ')],
    ['abstract', d.description], ['note', [d.nature, d.category].filter(Boolean).join(' · ')]]
    .filter(([, v]) => v).map(([k, v]) => `  ${k} = {${bibEsc(v)}}`);
  return `@${t.bib}{${slug(first)}${d.date.slice(0, 4)}_${d.id},\n${f.join(',\n')}\n}\n`;
};
const toRis = (d) =>
  [`TY  - ${bibType(d.nature).ris}`, `TI  - ${d.title}`, ...d.authors.map((a) => `AU  - ${a}`),
    d.date && `PY  - ${d.date.slice(0, 4)}`, d.date.length === 10 && `DA  - ${d.date.replaceAll('-', '/')}`,
    d.source && `JO  - ${d.source}`, ...d.keywords.map((k) => `KW  - ${k}`), d.description && `AB  - ${d.description.replace(/\s+/g, ' ')}`,
    d.nature && `N1  - ${d.nature}`, 'ER  - '].filter(Boolean).join('\r\n') + '\r\n';
const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // evita injeção de fórmulas no Excel
  return `"${s.replace(/"/g, '""')}"`;
};
const toCsv = (docs) =>
  '﻿' + ['Título', 'Autor(es)', 'Natureza', 'Data', 'Fonte', 'Palavras-chave', 'Categoria', 'Etiquetas', 'Descrição', 'Ficheiro']
    .map(csvCell).join(';') + '\r\n' +
  docs.map((d) => [d.title, d.authors.join('; '), d.nature, d.date, d.source, d.keywords.join('; '), d.category, d.tags.join('; '), d.description, d.fileName].map(csvCell).join(';')).join('\r\n');

app.get('/api/export', (req, res) => {
  const format = String(req.query.format || 'csv');
  if (!['csv', 'bibtex', 'ris'].includes(format)) throw httpErr(400, 'Formato de exportação inválido.');
  const params = searchParams(req.query);
  const ids = typeof req.query.ids === 'string' && req.query.ids ? idList(req.query.ids.split(',').map(Number)) : null;
  const docs = store.search({ ...params, ids, unlimited: true, sort: params.sort || 'title', order: params.order || 'asc' }).results;
  if (!docs.length) throw httpErr(404, 'Não há documentos para exportar.');
  const [body, type, ext] =
    format === 'bibtex' ? [docs.map(toBibtex).join('\n'), 'application/x-bibtex', 'bib']
    : format === 'ris' ? [docs.map(toRis).join(''), 'application/x-research-info-systems', 'ris']
    : [toCsv(docs), 'text/csv', 'csv'];
  res.set('Content-Type', `${type}; charset=utf-8`);
  res.set('Content-Disposition', contentDisposition('attachment', `jurisindex-referencias.${ext}`));
  res.send(body);
});

/* ---------- carregamento em duas fases: análise → confirmação ---------- */
app.post(
  '/api/uploads',
  upload.array('files', 50),
  wrap(async (req, res) => {
    if (!req.files?.length) throw httpErr(400, 'Nenhum ficheiro recebido.');
    const out = [];
    for (const f of req.files) {
      const fileName = fixName(f.originalname);
      try {
        const { ext, mime } = await validateFile(f.path, fileName);
        const { text, info, warnings } = await extractText(f.path, ext);
        const hash = await sha256(f.path);
        const suggestions = suggestMetadata(text, info, fileName);
        const meta = { fileName, ext, mime, size: f.size, sha256: hash, text, createdAt: Date.now() };
        await fs.writeFile(f.path + '.json', JSON.stringify(meta));
        out.push({
          uploadId: f.filename,
          fileName, ext, size: f.size, warnings,
          textLength: text.length,
          pages: info.pages,
          duplicate: store.findByHash(hash),
          suggestions,
        });
      } catch (e) {
        await rm(f.path);
        if (!(e instanceof FileError)) console.error(e);
        out.push({ fileName, error: e instanceof FileError ? e.message : 'Não foi possível processar este ficheiro. Experimente abri-lo e guardá-lo de novo.' });
      }
    }
    res.json(out);
  }),
);

const tmpPath = (id) => {
  if (!/^[a-f0-9]{32}$/.test(id)) throw httpErr(400, 'Identificador de carregamento inválido.');
  return path.join(TMP_DIR, id);
};

app.delete(
  '/api/uploads/:id',
  wrap(async (req, res) => {
    const p = tmpPath(req.params.id);
    await rm(p);
    await rm(p + '.json');
    res.status(204).end();
  }),
);

/* ---------- importação em massa (pastas): guarda de imediato com metadados sugeridos ---------- */
app.post(
  '/api/import',
  upload.array('files', 25),
  wrap(async (req, res) => {
    const files = req.files || [];
    if (!files.length) throw httpErr(400, 'Nenhum ficheiro recebido.');
    const paths = [].concat(req.body.paths ?? []);
    const useFolder = req.body.folderCategory === '1';
    const tag = String(req.body.tag || '').trim().slice(0, 60);
    const out = [];
    for (const [i, f] of files.entries()) {
      const fileName = fixName(f.originalname);
      const rel = String(paths[i] || fileName).slice(0, 500);
      try {
        const { ext, mime } = await validateFile(f.path, fileName);
        const sha = await sha256(f.path);
        const dup = store.findByHash(sha);
        if (dup) {
          await rm(f.path);
          out.push({ fileName, rel, status: 'duplicate', duplicateOf: dup });
          continue;
        }
        const { text, info } = await extractText(f.path, ext);
        const s = suggestMetadata(text, info, fileName);
        const parts = rel.split('/');
        const folder = parts.length > 1 ? parts[parts.length - 2] : '';
        const validDate = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(s.date);
        const meta = cleanMeta({
          ...s,
          title: s.title || fileName.replace(/\.[^.]+$/, ''),
          date: validDate ? s.date : '',
          tags: tag ? [tag] : [],
          category: useFolder ? folder : '',
        });
        const storedName = `${crypto.randomUUID()}.${ext}`;
        await fs.rename(f.path, path.join(FILES_DIR, storedName));
        let id;
        try {
          id = store.createDocument(meta, { fileName, storedName, ext, mime, size: f.size, sha256: sha }, text);
        } catch (e) {
          await rm(path.join(FILES_DIR, storedName));
          throw e;
        }
        out.push({ fileName, rel, status: 'imported', id, title: meta.title, noText: text.length < 20 });
      } catch (e) {
        await rm(f.path);
        if (!(e instanceof FileError)) console.error(e);
        out.push({ fileName, rel, status: 'error', error: e instanceof FileError ? e.message : 'Não foi possível processar este ficheiro.' });
      }
    }
    res.json(out);
  }),
);

/* pré-visualização de um carregamento ainda não guardado */
app.get(
  '/api/uploads/:id/preview',
  wrap(async (req, res) => {
    const p = tmpPath(req.params.id);
    let meta;
    try {
      meta = JSON.parse(await fs.readFile(p + '.json', 'utf8'));
      await fs.access(p);
    } catch {
      throw httpErr(404, 'O carregamento já não está disponível.');
    }
    if (meta.ext === 'pdf') {
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', contentDisposition('inline', meta.fileName));
      return res.sendFile(p);
    }
    let body;
    if (meta.ext === 'docx') body = await docxToHtml(p).catch(() => '<p>Pré-visualização indisponível.</p>');
    else body = meta.text.split(/\n{2,}/).map((x) => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    res.send(`<!doctype html><meta charset="utf-8"><style>${PREVIEW_CSS}</style>${body}`);
  }),
);

async function promote(uploadId) {
  const p = tmpPath(uploadId);
  let meta;
  try {
    meta = JSON.parse(await fs.readFile(p + '.json', 'utf8'));
    await fs.access(p);
  } catch {
    throw httpErr(410, 'O carregamento expirou ou já foi concluído. Carregue o ficheiro novamente.');
  }
  const storedName = `${crypto.randomUUID()}.${meta.ext}`;
  await fs.rename(p, path.join(FILES_DIR, storedName));
  await rm(p + '.json');
  return { file: { ...meta, storedName }, content: meta.text };
}

app.post(
  '/api/documents',
  wrap(async (req, res) => {
    const meta = cleanMeta(req.body);
    const { file, content } = await promote(String(req.body.uploadId || ''));
    let id;
    try {
      id = store.createDocument(meta, file, content);
    } catch (e) {
      await rm(path.join(FILES_DIR, file.storedName));
      throw e;
    }
    res.status(201).json(store.getDocument(id));
  }),
);

app.get('/api/documents/:id', (req, res) => {
  const id = idParam(req);
  if (!store.getRow(id)) throw httpErr(404, 'Documento não encontrado.');
  store.touchAccessed(id); // alimenta "consultados recentemente"
  res.json(store.getDocument(id));
});

app.put('/api/documents/:id', (req, res) => {
  const id = idParam(req);
  if (!store.updateDocument(id, cleanMeta(req.body))) throw httpErr(404, 'Documento não encontrado.');
  res.json(store.getDocument(id));
});

app.delete(
  '/api/documents/:id',
  wrap(async (req, res) => {
    const stored = store.deleteDocument(idParam(req));
    if (!stored) throw httpErr(404, 'Documento não encontrado.');
    await rm(path.join(FILES_DIR, stored));
    res.status(204).end();
  }),
);

app.post(
  '/api/documents/:id/suggest',
  wrap(async (req, res) => {
    const id = idParam(req);
    const row = store.getRow(id);
    if (!row) throw httpErr(404, 'Documento não encontrado.');
    const text = store.getContent(id);
    res.json(suggestMetadata(text, {}, row.file_name));
  }),
);

app.post(
  '/api/documents/:id/file',
  upload.single('file'),
  wrap(async (req, res) => {
    const id = idParam(req);
    const f = req.file;
    if (!f) throw httpErr(400, 'Nenhum ficheiro recebido.');
    try {
      const row = store.getRow(id);
      if (!row) throw httpErr(404, 'Documento não encontrado.');
      const fileName = fixName(f.originalname);
      const { ext, mime } = await validateFile(f.path, fileName);
      const { text, warnings } = await extractText(f.path, ext);
      const storedName = `${crypto.randomUUID()}.${ext}`;
      const hash = await sha256(f.path);
      await fs.rename(f.path, path.join(FILES_DIR, storedName));
      try {
        store.replaceFile(id, { fileName, storedName, ext, mime, size: f.size, sha256: hash }, text);
      } catch (e) {
        await rm(path.join(FILES_DIR, storedName));
        throw e;
      }
      await rm(path.join(FILES_DIR, row.stored_name));
      res.json({ document: store.getDocument(id), warnings });
    } catch (e) {
      await rm(f.path);
      if (e instanceof FileError) throw httpErr(422, e.message);
      throw e;
    }
  }),
);

/* ---------- ficheiro original e pré-visualização ---------- */
const contentDisposition = (type, name) =>
  `${type}; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

app.get('/api/documents/:id/file', (req, res) => {
  const row = store.getRow(idParam(req));
  if (!row) throw httpErr(404, 'Documento não encontrado.');
  const download = req.query.download === '1' || row.ext !== 'pdf';
  res.set('Content-Type', row.mime);
  res.set('Content-Disposition', contentDisposition(download ? 'attachment' : 'inline', row.file_name));
  res.sendFile(path.join(FILES_DIR, row.stored_name), (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'O ficheiro original não foi encontrado no armazenamento.' });
  });
});

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const PREVIEW_CSS = `body{font:16px/1.65 Georgia,'Times New Roman',serif;color:#1c2330;max-width:780px;margin:0 auto;padding:32px 28px;background:#fff}
h1,h2,h3{font-family:system-ui,sans-serif;line-height:1.25}p{margin:0 0 .9em}table{border-collapse:collapse}td,th{border:1px solid #cfd4dc;padding:4px 8px}img{max-width:100%}pre{white-space:pre-wrap;font:inherit}`;

app.get(
  '/api/documents/:id/preview',
  wrap(async (req, res) => {
    const row = store.getRow(idParam(req));
    if (!row) throw httpErr(404, 'Documento não encontrado.');
    const file = path.join(FILES_DIR, row.stored_name);
    let body;
    try {
      if (row.ext === 'docx') body = await docxToHtml(file);
      else if (row.ext === 'txt') body = `<pre>${esc(decodeText(await fs.readFile(file)))}</pre>`;
      else if (row.ext === 'doc') body = store.getContent(row.id).split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
      else return res.redirect(`/api/documents/${row.id}/file`);
    } catch {
      throw httpErr(404, 'Não foi possível gerar a pré-visualização.');
    }
    res.set('Content-Type', 'text/html; charset=utf-8');
    // o conteúdo de documentos é tratado como não confiável: sem scripts, sem rede
    res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    res.send(`<!doctype html><meta charset="utf-8"><style>${PREVIEW_CSS}</style>${body}`);
  }),
);

/* ---------- frontend estático ---------- */
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE' ? `O ficheiro excede o limite de ${MAX_MB} MB.` :
      err.code === 'LIMIT_FILE_COUNT' ? 'Demasiados ficheiros de uma só vez (máx. 50).' : 'Erro no carregamento.';
    return res.status(413).json({ error: msg });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Pedido inválido.' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Ocorreu um problema inesperado. Tente novamente; se persistir, reinicie a aplicação.' : err.message });
});

/* limpeza de carregamentos abandonados (>24 h) */
async function cleanTmp() {
  const limit = Date.now() - 24 * 3600 * 1000;
  for (const f of await fs.readdir(TMP_DIR).catch(() => [])) {
    const p = path.join(TMP_DIR, f);
    const st = await fs.stat(p).catch(() => null);
    if (st && st.mtimeMs < limit) await rm(p);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  await cleanTmp();
  setInterval(cleanTmp, 6 * 3600 * 1000).unref();
  app.listen(port, host, () => console.log(`JurisIndex em http://${host}:${port}  (dados em ${store.DATA_DIR})`));
}
