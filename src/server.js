import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './db.js';
import { FILES_DIR, TMP_DIR, splitKeywords } from './db.js';
import { ptError, mapLimit } from './util.js';
import { validateFile, docxToHtml, decodeText, FileError, IMAGE_EXTS } from './extract.js';
import { extractPool } from './pool.js';
import { progressId, validProgressId, setProgress, getProgress, clearProgress } from './progress.js';
import { NATURES, suggestMetadata } from './suggest.js';
import { analyzeFile, importPath, sha256File, rmFile, placeFile, DATE_RE, inheritFromEmail } from './ingest.js';
import { enqueueOcr, resumeOcr, ocrQueueLength, reextract, reextractAll, startBackground } from './jobs.js';
import { streamBackup, restoreBackup, startAutoBackup } from './backup.js';
import { getWatchConfig, setWatchConfig, scanOnce, watchStatus, startWatcher } from './watch.js';
import { toBibtex, toRis, toCsv } from './export.js';
import { parseReferenceText } from './refs.js';
import { lastIntegrity } from './integrity.js';
import { mountExtra } from './routes-extra.js';
import { installLogging, log } from './log.js';
import { nearToText, nearToDoc, queueSignature, startNearIndex } from './near.js';
import fsSync from 'node:fs';

const MAX_MB = Number(process.env.JURIS_MAX_MB || 100);
const TRASH_DAYS = 30;
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

export const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});
app.use(express.json({ limit: '1mb' }));

// atividade recente: a aplicação instalada fecha-se sozinha quando ninguém a usa
const activity = { last: Date.now(), inflight: 0 };
app.use((req, res, next) => {
  activity.last = Date.now();
  activity.inflight++;
  res.on('close', () => { activity.inflight--; activity.last = Date.now(); });
  next();
});
const IS_MAIN = process.argv[1] === fileURLToPath(import.meta.url);

const upload = multer({ dest: TMP_DIR, limits: { fileSize: MAX_MB * 1024 * 1024, files: 50 } });
/** Cópias de segurança (.zip) levam a biblioteca inteira: passam muito dos 100 MB de um documento. Vão para o disco, não para a memória. */
const uploadBackup = multer({ dest: TMP_DIR, limits: { fileSize: 200 * 1024 ** 3, files: 1 } });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const httpErr = (status, message) => Object.assign(new Error(message), { status });
const rm = rmFile;

const fixName = (n) => {
  // o multer entrega os nomes em latin1
  const s = Buffer.from(n, 'latin1').toString('utf8');
  return (s.includes('�') ? n : s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 255);
};
const idParam = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw httpErr(400, 'Identificador inválido.');
  return id;
};
const idList = (v) => {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(Number))];
  if (!ids.length || ids.length > 5000 || ids.some((i) => !Number.isInteger(i) || i < 1)) throw httpErr(400, 'Selecione pelo menos um documento.');
  return ids;
};
/** Operações que tocam em pastas do computador ou na biblioteca inteira só são aceites a partir do próprio computador. */
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const requireLocal = (req, res, next) =>
  LOCAL.has(req.socket.remoteAddress) ? next() : next(httpErr(403, 'Esta operação só pode ser feita no computador onde a aplicação está instalada.'));
const tryMsg = (fn) => {
  try {
    return fn();
  } catch (e) {
    throw e.status ? e : httpErr(400, ptError(e));
  }
};

/* ---------- validação de metadados ---------- */
function cleanMeta(b = {}, { requireTitle = true } = {}) {
  const s = (v, max) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);
  const m = {
    title: s(b.title, 500), author: s(b.author, 500), nature: s(b.nature, 120), description: s(b.description, 5000),
    date: s(b.date, 10), source: s(b.source, 500), category: s(b.category, 120),
    keywords: splitKeywords(b.keywords).map((x) => x.slice(0, 100)).slice(0, 60),
    tags: splitKeywords(b.tags).map((x) => x.slice(0, 60)).slice(0, 40),
  };
  if (requireTitle && !m.title) throw httpErr(400, 'O título é obrigatório.');
  if (m.date && !DATE_RE.test(m.date)) throw httpErr(400, 'Data inválida. Use AAAA, AAAA-MM ou AAAA-MM-DD.');
  return m;
}

/* ---------- consultas ---------- */
app.get('/api/stats', (req, res) => {
  const st = store.stats();
  let inc = null;
  try { inc = JSON.parse(store.getSetting('lastIncrementalBackup') || 'null'); } catch { /* sem registo */ }
  const dates = [st.lastBackup, inc?.ok ? inc.at : ''].filter(Boolean).sort();
  res.json({ ...st, savedSearches: withNews(st.savedSearches), lastBackup: dates.at(-1) || '', ocrQueue: ocrQueueLength(), integrity: lastIntegrity() });
});
app.get('/api/facets', (req, res) => res.json({ ...store.facets(), suggestedNatures: NATURES }));

app.get('/api/terms', (req, res) => {
  const kind = String(req.query.kind);
  if (!['keyword', 'tag', 'author', 'category', 'nature', 'tribunal', 'relator'].includes(kind)) throw httpErr(400, 'Tipo inválido.');
  res.json(store.listTerms(kind, String(req.query.q ?? '').slice(0, 100), Math.min(Number(req.query.limit) || 0, 500), req.query.order === 'alpha' ? 'alpha' : 'count'));
});

function searchParams(q) {
  const str = (k) => (typeof q[k] === 'string' ? q[k].slice(0, 500) : '');
  const rawDate = (k) => (/^\d{4}(-\d{2}(-\d{2})?)?$/.test(str(k)) ? str(k) : '');
  return {
    q: str('q'), title: str('title'), author: str('author'), keywords: str('keywords'),
    description: str('description'), nature: str('nature'), content: str('content'),
    natureIs: str('natureIs'), category: str('category'), authorIs: str('authorIs'),
    keywordIs: str('keywordIs'), tagIs: str('tagIs'), favorite: str('favorite') === '1', unread: str('unread') === '1',
    addedAfter: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(str('addedAfter')) ? str('addedAfter') : '',
    tribunalIs: str('tribunalIs'), relatorIs: str('relatorIs'), ano: /^\d{4}$/.test(str('ano')) ? str('ano') : '',
    collection: /^\d+$/.test(str('collection')) ? str('collection') : '', ocr: str('ocr'),
    tipoPeca: str('tipoPeca'), processo: str('processo'),
    artigo: str('artigo'), cursor: str('cursor'), cdir: str('cdir') === 'prev' ? 'prev' : 'next', idsOnly: str('idsOnly') === '1', unlimited: str('idsOnly') === '1',
    from: rawDate('from'), to: rawDate('to'),
    sort: str('sort'), order: str('order'), page: str('page'), pageSize: str('pageSize'),
  };
}
app.get('/api/search', (req, res) => res.json(store.search(searchParams(req.query))));

/* ---------- carregamento em duas fases: análise → confirmação ---------- */
const tmpPath = (id) => {
  if (!/^[a-f0-9]{32}$/.test(id)) throw httpErr(400, 'Identificador de carregamento inválido.');
  return path.join(TMP_DIR, id);
};

/** Analisa um ficheiro já no disco (carregado ou descarregado) e prepara a revisão dos metadados. */
async function processUpload(f, fileName, onProgress) {
  try {
    const a = await analyzeFile(f.path, fileName, onProgress);
    await fs.writeFile(f.path + '.json', JSON.stringify({ fileName, ext: a.ext, mime: a.mime, size: f.size, sha256: a.sha, pages: a.pages, paged: a.paged, needsOcr: a.needsOcr, savedBy: a.suggestions.savedBy, fileCreated: a.suggestions.fileCreated }));
    const item = {
      uploadId: f.filename, fileName, ext: a.ext, size: f.size, warnings: a.warnings,
      textLength: a.text.length, pages: a.info.pages, needsOcr: a.needsOcr,
      duplicate: store.findByHash(a.sha), suggestions: a.suggestions, near: nearToText(a.text, { sha: a.sha }),
    };
    Object.defineProperty(item, '_attachments', { value: a.attachments || [], enumerable: false });
    return item;
  } catch (e) {
    await rm(f.path);
    if (!(e instanceof FileError)) console.error(e);
    return { fileName, error: e instanceof FileError ? e.message : 'Não foi possível processar este ficheiro. Experimente abri-lo e guardá-lo de novo.' };
  }
}

/** Como processUpload, mas os anexos de um e-mail (EML/MSG) seguem logo a seguir, cada um como documento separado. */
async function processUploadMany(f, fileName, onProgress) {
  const main = await processUpload(f, fileName, onProgress);
  const items = [main];
  for (const a of main._attachments || []) {
    const id = crypto.randomBytes(16).toString('hex');
    const p = path.join(TMP_DIR, id);
    await fs.writeFile(p, a.buffer);
    const item = await processUpload({ path: p, filename: id, size: a.buffer.length }, a.name);
    if (item.suggestions) item.suggestions = inheritFromEmail(item.suggestions, { subject: main.suggestions?.title || fileName, date: main.suggestions?.date });
    items.push({ ...item, attachmentOf: main.suggestions?.title || fileName });
  }
  return items;
}

app.post(
  '/api/uploads',
  upload.array('files', 50),
  wrap(async (req, res) => {
    if (!req.files?.length) throw httpErr(400, 'Nenhum ficheiro recebido.');
    // vários ficheiros são lidos em paralelo (uma tarefa por thread de leitura); a ordem da resposta é a da seleção
    const pid = progressId(req);
    const onProgress = pid ? (p) => setProgress(pid, p) : undefined;
    try {
      const parts = await mapLimit(req.files, extractPool.size, (f) => processUploadMany(f, fixName(f.originalname), onProgress));
      res.json(parts.flat());
    } finally {
      clearProgress(pid);
    }
  }),
);

/** Progresso da leitura de um ficheiro em curso (página X de Y). Vazio se não houver, ou se o formato não tiver páginas. */
app.get('/api/uploads/progress/:id', (req, res) => {
  res.json(validProgressId(req.params.id) ? getProgress(req.params.id) : {});
});

app.delete(
  '/api/uploads/:id',
  wrap(async (req, res) => {
    const p = tmpPath(req.params.id);
    await rm(p);
    await rm(p + '.json');
    res.status(204).end();
  }),
);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const PREVIEW_CSS = `body{font:16px/1.65 Georgia,'Times New Roman',serif;color:#1c2330;max-width:780px;margin:0 auto;padding:32px 28px;background:#fff}
h1,h2,h3{font-family:system-ui,sans-serif;line-height:1.25}p{margin:0 0 .9em}table{border-collapse:collapse}td,th{border:1px solid #cfd4dc;padding:4px 8px}img{max-width:100%}pre{white-space:pre-wrap;font:inherit}`;
const contentDisposition = (type, name) =>
  `${type}; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
const FONT_FILES = { dys: ['OpenDyslexic', 'opendyslexic-latin-400-normal.woff2'], atk: ['Atkinson Hyperlegible', 'atkinson-hyperlegible-latin-400-normal.woff2'], lex: ['Lexend', 'lexend-latin-wght-normal.woff2'] };
const fontCache = new Map();
const fontCss = (key) => {
  const f = FONT_FILES[key];
  if (!f) return '';
  if (!fontCache.has(key)) {
    try { fontCache.set(key, fsSync.readFileSync(path.join(PUBLIC_DIR, 'fonts', f[1])).toString('base64')); } catch { fontCache.set(key, ''); }
  }
  const b64 = fontCache.get(key);
  return b64 ? `@font-face{font-family:'${f[0]}';src:url(data:font/woff2;base64,${b64}) format('woff2');font-weight:100 900}body{font-family:'${f[0]}',sans-serif}` : '';
};
/** Aplica à pré-visualização as preferências de acessibilidade do utilizador (tamanho, tipo de letra, espaçamento, tema). */
const a11yCss = (q = {}) => {
  const num = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const fs_ = num(q.fs, 0.8, 2.5, 1), lh = num(q.lh, 1.3, 2.4, 1.65), ls = num(q.ls, 0, 0.2, 0), ws = num(q.ws, 0, 0.6, 0);
  const theme = { dark: ['#14181f', '#e8ebf1'], contrast: ['#000', '#ffee00'], sepia: ['#f4ecd8', '#3b2f1e'] }[q.th];
  return `${fontCss(q.ff)}body{font-size:${(16 * fs_).toFixed(1)}px;line-height:${lh};letter-spacing:${ls}em;word-spacing:${ws}em;${theme ? `background:${theme[0]};color:${theme[1]};` : ''}}`;
};
const sendHtml = (res, body, q) => {
  res.set('Content-Type', 'text/html; charset=utf-8');
  // o conteúdo de documentos é tratado como não confiável: sem scripts, sem rede (fontes só em data:)
  res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'");
  res.send(`<!doctype html><meta charset="utf-8"><style>${PREVIEW_CSS}${a11yCss(q)}</style>${body}`);
};
const paragraphs = (t) => t.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');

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
    if (IMAGE_EXTS.includes(meta.ext)) {
      res.set('Content-Type', meta.mime);
      res.set('Content-Disposition', contentDisposition('inline', meta.fileName));
      return res.sendFile(p);
    }
    const body = meta.ext === 'docx' ? await docxToHtml(p).catch(() => '<p>Pré-visualização indisponível.</p>') : paragraphs(meta.pages.join('\n\n'));
    sendHtml(res, body, req.query);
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
  const { storedName, reused } = await placeFile(p, meta.sha256, meta.ext);
  await rm(p + '.json');
  return { file: { ...meta, storedName }, pages: meta.pages, needsOcr: meta.needsOcr, reused };
}

app.post(
  '/api/documents',
  wrap(async (req, res) => {
    const meta = cleanMeta(req.body);
    const { file, pages, needsOcr, reused } = await promote(String(req.body.uploadId || ''));
    const wantOcr = !!(needsOcr && req.body.ocr);
    file.ocrStatus = needsOcr ? (wantOcr ? 'pending' : 'needed') : '';
    let id;
    try {
      id = store.createDocument(meta, file, pages);
    } catch (e) {
      if (!reused) await rm(path.join(FILES_DIR, file.storedName));
      throw e;
    }
    if (wantOcr) enqueueOcr(id);
    queueSignature(id);
    res.status(201).json(store.getDocument(id));
  }),
);

/* ---------- ficha ---------- */
app.get('/api/documents/:id', (req, res) => {
  const id = idParam(req);
  const row = store.getRow(id);
  if (!row) throw httpErr(404, 'Documento não encontrado.');
  if (!row.deleted_at) store.touchAccessed(id); // alimenta "consultados recentemente"
  res.json(store.getDocument(id));
});

app.put('/api/documents/:id', (req, res) => {
  const id = idParam(req);
  if (!store.updateDocument(id, cleanMeta(req.body))) throw httpErr(404, 'Documento não encontrado.');
  res.json(store.getDocument(id));
});

/** Corrige um só campo da ficha (edição direta na tabela da biblioteca). */
const INLINE_FIELDS = new Set(['title', 'author', 'nature', 'date', 'source', 'category']);
app.patch('/api/documents/:id/field', (req, res) => {
  const id = idParam(req);
  const field = String(req.body?.field ?? '');
  if (!INLINE_FIELDS.has(field)) throw httpErr(400, 'Este campo não pode ser editado aqui.');
  const doc = store.getDocument(id);
  if (!doc) throw httpErr(404, 'Documento não encontrado.');
  const meta = cleanMeta({ ...doc, [field]: req.body?.value ?? '' });
  if (!store.updateDocument(id, meta)) throw httpErr(404, 'Documento não encontrado.');
  res.json(store.getDocument(id));
});

app.put('/api/documents/:id/notes', (req, res) => {
  const id = idParam(req);
  if (!store.setNotes(id, String(req.body.notes ?? ''))) throw httpErr(404, 'Documento não encontrado.');
  res.json({ saved: true });
});

app.put('/api/documents/:id/favorite', (req, res) => {
  const id = idParam(req);
  if (!store.setFavorite([id], !!req.body.favorite)) throw httpErr(404, 'Documento não encontrado.');
  res.json({ favorite: !!req.body.favorite });
});
app.get('/api/documents/:id/near', (req, res) => { const id = idParam(req); if (!store.getRow(id)) throw httpErr(404, 'Documento não encontrado.'); res.json(nearToDoc(id)); });
app.get('/api/documents/:id/related', (req, res) => res.json(store.related(idParam(req))));
app.get('/api/documents/:id/links', (req, res) => res.json(store.links(idParam(req))));
app.get('/api/documents/:id/matches', (req, res) => res.json(store.docMatches(idParam(req), String(req.query.q ?? '').slice(0, 500))));

app.post('/api/documents/:id/suggest', (req, res) => {
  const id = idParam(req);
  const row = store.getRow(id);
  if (!row) throw httpErr(404, 'Documento não encontrado.');
  res.json(suggestMetadata(store.getContent(id), {}, row.file_name));
});

/** Envia para a lixeira (recuperável durante 30 dias). */
app.delete('/api/documents/:id', (req, res) => {
  if (!store.softDelete([idParam(req)])) throw httpErr(404, 'Documento não encontrado.');
  res.status(204).end();
});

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
      const x = await extractPool.run('extract', { path: f.path, ext });
      const sha = await sha256File(f.path);
      const { storedName, reused } = await placeFile(f.path, sha, ext);
      try {
        store.replaceFile(id, { fileName, storedName, ext, mime, size: f.size, sha256: sha, paged: x.paged, ocrStatus: x.needsOcr ? 'needed' : '' }, x.pages);
      } catch (e) {
        if (!reused) await rm(path.join(FILES_DIR, storedName));
        throw e;
      }
      if (!store.storedNameInUse(row.stored_name)) await rm(path.join(FILES_DIR, row.stored_name)); // só se mais nenhum documento a usar
      res.json({ document: store.getDocument(id), warnings: x.warnings });
    } catch (e) {
      await rm(f.path);
      if (e instanceof FileError) throw httpErr(422, e.message);
      throw e;
    }
  }),
);

app.get('/api/documents/:id/file', (req, res) => {
  const row = store.getRow(idParam(req));
  if (!row) throw httpErr(404, 'Documento não encontrado.');
  const download = req.query.download === '1' || !(row.ext === 'pdf' || IMAGE_EXTS.includes(row.ext));
  res.set('Content-Type', row.mime);
  res.set('Content-Disposition', contentDisposition(download ? 'attachment' : 'inline', row.file_name));
  res.sendFile(path.join(FILES_DIR, row.stored_name), (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'O ficheiro original não foi encontrado no armazenamento.' });
  });
});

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
      else if (['doc', 'rtf', 'odt', 'html', 'htm', 'eml', 'msg'].includes(row.ext)) body = paragraphs(store.getContent(row.id));
      else return res.redirect(`/api/documents/${row.id}/file`);
    } catch {
      throw httpErr(404, 'Não foi possível gerar a pré-visualização.');
    }
    sendHtml(res, body, req.query);
  }),
);

/* ---------- lixeira ---------- */
app.get('/api/trash', (req, res) => res.json({ days: TRASH_DAYS, documents: store.listTrash() }));
app.post('/api/trash/restore', (req, res) => res.json({ updated: store.restore(idList(req.body.ids)) }));
app.post(
  '/api/trash/purge',
  wrap(async (req, res) => {
    const ids = req.body.all ? store.trashIds() : idList(req.body.ids);
    const inTrash = new Set(store.trashIds());
    const names = store.purge(ids.filter((i) => inTrash.has(i))); // só elimina de vez o que já está na lixeira
    for (const n of names) await rm(path.join(FILES_DIR, n));
    res.json({ updated: names.length });
  }),
);
async function purgeOldTrash() {
  for (const n of store.purge(store.oldTrashIds(TRASH_DAYS))) await rm(path.join(FILES_DIR, n));
}

/* ---------- favoritos, histórico, pesquisas guardadas, coleções ---------- */
app.get('/api/history', (req, res) => res.json(store.getHistory()));
app.post('/api/history', (req, res) => { store.addHistory(req.body.q); res.status(204).end(); });
app.delete('/api/history', (req, res) => { store.clearHistory(); res.status(204).end(); });

/** Quantos documentos novos (adicionados depois de a pesquisa ser vista pela última vez) cada pesquisa guardada tem. */
function withNews(list) {
  return list.map((x) => {
    let news = 0;
    try {
      if (new URLSearchParams(x.query).get('modo') === 'sentido') return { ...x, news };
      const p = searchParams(Object.fromEntries(new URLSearchParams(x.query)));
      news = store.search({ ...p, addedAfter: x.seenAt, page: '1', pageSize: '1', cursor: '', idsOnly: false, unlimited: false }).total;
    } catch { /* uma pesquisa antiga que já não é válida não deve estragar a lista */ }
    return { ...x, news };
  });
}
app.get('/api/saved-searches', (req, res) => res.json(withNews(store.listSavedSearches())));
app.post('/api/saved-searches/:id/seen', (req, res) => { store.markSearchSeen(idParam(req)); res.json({ ok: true }); });
app.post('/api/saved-searches', (req, res) => {
  const name = String(req.body.name ?? '').trim().slice(0, 120);
  const route = req.body.route === '/library' ? '/library' : '/search';
  const query = String(req.body.query ?? '').slice(0, 2000);
  if (!name) throw httpErr(400, 'Indique um nome para a pesquisa.');
  res.status(201).json({ id: store.addSavedSearch(name, route, query) });
});
app.delete('/api/saved-searches/:id', (req, res) => { store.deleteSavedSearch(idParam(req)); res.status(204).end(); });

app.get('/api/collections', (req, res) => res.json(store.listCollections()));
app.get('/api/collections/:id', (req, res) => {
  const c = store.getCollection(idParam(req));
  if (!c) throw httpErr(404, 'Coleção não encontrada.');
  res.json(c);
});
app.post('/api/collections', (req, res) => res.status(201).json({ id: tryMsg(() => store.createCollection(req.body.name, req.body.description)) }));
app.put('/api/collections/:id', (req, res) => {
  const n = tryMsg(() => store.updateCollection(idParam(req), req.body.name, req.body.description));
  if (!n) throw httpErr(404, 'Coleção não encontrada.');
  res.json({ updated: n });
});
app.delete('/api/collections/:id', (req, res) => { store.deleteCollection(idParam(req)); res.status(204).end(); });
app.post('/api/collections/:id/docs', (req, res) => {
  const id = idParam(req);
  if (!store.getCollection(id)) throw httpErr(404, 'Coleção não encontrada.');
  res.json({ updated: store.addToCollection(id, idList(req.body.ids)) });
});
app.delete('/api/collections/:id/docs', (req, res) => res.json({ updated: store.removeFromCollection(idParam(req), idList(req.body.ids)) }));

app.get('/api/duplicates', (req, res) => res.json(store.duplicates()));

/* ---------- palavras-chave, etiquetas e categorias ---------- */
const KINDS = new Set(['keyword', 'tag', 'category']);
const kindOf = (v) => {
  if (!KINDS.has(v)) throw httpErr(400, 'Tipo inválido.');
  return v;
};
app.post('/api/terms/rename', (req, res) =>
  res.json({ updated: tryMsg(() => store.renameTerm(kindOf(req.body.kind), String(req.body.from ?? ''), req.body.to)) }));
app.post('/api/terms/delete', (req, res) => res.json({ updated: store.deleteTerm(kindOf(req.body.kind), String(req.body.term ?? '')) }));

/* ---------- ações em lote ---------- */
app.post(
  '/api/bulk',
  wrap(async (req, res) => {
    const ids = idList(req.body.ids);
    const { action, value } = req.body;
    return tryMsg(() => {
      const ok = (updated) => res.json({ updated });
      switch (action) {
        case 'delete': return ok(store.softDelete(ids));
        case 'favorite': case 'unfavorite': return ok(store.setFavorite(ids, action === 'favorite'));
        case 'setCategory': return ok(store.bulkSetCategory(ids, value));
        case 'addTag': return ok(store.bulkAddTerm(ids, 'tag', value));
        case 'removeTag': return ok(store.bulkRemoveTerm(ids, 'tag', value));
        case 'addKeyword': return ok(store.bulkAddTerm(ids, 'keyword', value));
        case 'addToCollection': {
          let cid = Number(value);
          if (!store.getCollection(cid)) cid = store.createCollection(req.body.newName); // cria a coleção se ainda não existir
          return res.json({ updated: store.addToCollection(cid, ids), collectionId: cid });
        }
        default: throw httpErr(400, 'Ação inválida.');
      }
    });
  }),
);

/* ---------- exportação de informação bibliográfica ---------- */
app.get('/api/export', (req, res) => {
  const format = String(req.query.format || 'csv');
  if (!['csv', 'bibtex', 'ris'].includes(format)) throw httpErr(400, 'Formato de exportação inválido.');
  const params = searchParams(req.query);
  const ids = typeof req.query.ids === 'string' && req.query.ids ? idList(req.query.ids.split(',').map(Number)) : null;
  const docs = store.search({ ...params, ids, unlimited: true, sort: params.sort || 'title', order: params.order || 'asc' }).results;
  if (!docs.length) throw httpErr(404, 'Não há documentos para exportar.');
  // as fichas vindas de ficheiros BibTeX/RIS guardam DOI, volume, páginas… no texto: voltam a sair na exportação
  const extras = (d) => (d.ext === 'txt' ? parseReferenceText(store.getContent(d.id)) : null) || {};
  const [body, type, ext] =
    format === 'bibtex' ? [docs.map((d) => toBibtex(d, extras(d))).join('\n'), 'application/x-bibtex', 'bib']
    : format === 'ris' ? [docs.map((d) => toRis(d, extras(d))).join(''), 'application/x-research-info-systems', 'ris']
    : [toCsv(docs), 'text/csv', 'csv'];
  res.set('Content-Type', `${type}; charset=utf-8`);
  res.set('Content-Disposition', contentDisposition('attachment', `jurisindex-referencias.${ext}`));
  res.send(body);
});

/* ---------- importação em massa (pastas): guarda de imediato com metadados sugeridos ---------- */
app.post('/api/import/precheck', (req, res) => {
  const list = Array.isArray(req.body.files) ? req.body.files.slice(0, 5000) : [];
  res.json(store.knownFiles(list));
});

app.post(
  '/api/import',
  upload.array('files', 25),
  wrap(async (req, res) => {
    const files = req.files || [];
    if (!files.length) throw httpErr(400, 'Nenhum ficheiro recebido.');
    const paths = [].concat(req.body.paths ?? []);
    const opts = {
      folderCategory: req.body.folderCategory === '1',
      tag: String(req.body.tag || '').trim().slice(0, 60),
      ocr: req.body.ocr === '1',
      cleanMeta,
    };
    // vários ficheiros são lidos em paralelo; os iguais esperam pelo primeiro da seleção (que é o que fica guardado)
    const pid = progressId(req);
    const shas = await mapLimit(files, 4, (f) => sha256File(f.path));
    const firstOf = new Map();
    try {
      const out = await mapLimit(files, extractPool.size, (f, i) => {
        const name = fixName(f.originalname);
        const onProgress = pid ? (p) => setProgress(pid, { ...p, file: name }) : undefined;
        const run = () => importPath(f.path, name, String(paths[i] || f.originalname).slice(0, 500), { ...opts, sha: shas[i], onProgress });
        const prev = firstOf.get(shas[i]);
        const p = prev ? prev.then(run, run) : run();
        firstOf.set(shas[i], p);
        return p;
      });
      res.json(out);
    } finally {
      clearProgress(pid);
    }
  }),
);

/* ---------- OCR, manutenção, cópias de segurança, pasta vigiada ---------- */
app.post('/api/ocr/queue', (req, res) => {
  const weak = req.body.weak === true; // rever as digitalizações lidas com pouco texto ou com muitos erros
  const ids = Array.isArray(req.body.ids) && req.body.ids.length ? idList(req.body.ids)
    : store.search({ ocr: weak ? 'weak' : 'needed', unlimited: true }).results.map((d) => d.id);
  res.json({ queued: ids.filter((id) => enqueueOcr(id, undefined, { redo: weak })).length });
});
app.get('/api/jobs', (req, res) => res.json({ ocrQueue: ocrQueueLength(), reextract: { ...reextract }, watch: watchStatus() }));
app.post('/api/maintenance/reextract', requireLocal, wrap(async (req, res) => res.json({ started: await reextractAll() })));
app.post('/api/maintenance/reindex', requireLocal, (req, res) => res.json({ updated: store.rebuildMetaIndex() }));

app.get(
  '/api/backup',
  requireLocal,
  wrap(async (req, res) => {
    const stamp = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', contentDisposition('attachment', `jurisindex-copia-${stamp}.zip`));
    await streamBackup(res);
  }),
);

app.post(
  '/api/restore',
  requireLocal,
  uploadBackup.single('file'),
  wrap(async (req, res) => {
    if (!req.file) throw httpErr(400, 'Nenhum ficheiro recebido.');
    try {
      const r = await restoreBackup(req.file.path);
      resumeOcr();
      res.json(r);
    } catch (e) {
      throw httpErr(422, ptError(e, 'Não foi possível restaurar a cópia de segurança.'));
    } finally {
      await rm(req.file.path);
    }
  }),
);

app.get('/api/watch', requireLocal, (req, res) => res.json(watchStatus()));
app.put('/api/watch', requireLocal, wrap(async (req, res) => {
  try {
    await setWatchConfig(req.body);
  } catch (e) {
    throw httpErr(400, ptError(e));
  }
  res.json(watchStatus());
}));
app.post('/api/watch/scan', requireLocal, wrap(async (req, res) => res.json(await scanOnce(cleanMeta))));

mountExtra(app, { wrap, httpErr, idParam, idList, requireLocal, tryMsg, cleanMeta, searchParams, upload, uploadBackup, processUpload, processUploadMany, rm, contentDisposition, activity, isMain: IS_MAIN });

/* o visualizador de PDF do browser (pdf.js) vem da pasta de dependências, não de um servidor externo */
app.use('/vendor/pdfjs', express.static(fileURLToPath(new URL('../node_modules/pdfjs-dist', import.meta.url)), { maxAge: '7d', fallthrough: false }));

/* ---------- frontend estático ---------- */
app.use(express.static(PUBLIC_DIR, { extensions: ['html'] }));
app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof multer.MulterError) {
    const msg =
      err.code === 'LIMIT_FILE_SIZE' ? `O ficheiro excede o limite de ${MAX_MB} MB.` :
      err.code === 'LIMIT_FILE_COUNT' ? 'Demasiados ficheiros de uma só vez.' : 'Erro no carregamento.';
    return res.status(413).json({ error: msg });
  }
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Pedido inválido.' });
  const status = err.status || 500;
  if (status >= 500) { console.error(err); log('erro', `${req.method} ${req.path}: ${err.stack || err.message}`); }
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
  await purgeOldTrash();
  setInterval(() => { cleanTmp(); purgeOldTrash(); }, 6 * 3600 * 1000).unref();
  installLogging();
  resumeOcr();
  startWatcher(cleanMeta);
  startBackground();
  startAutoBackup();
  startNearIndex();
  if (process.env.JURIS_AUTOEXIT === '1') {
    // aplicação instalada: fecha-se quando a página deixa de enviar sinais e não há trabalho em curso
    setInterval(() => {
      const idle = Date.now() - activity.last > (Number(process.env.JURIS_IDLE_MS) || 3 * 60_000);
      if (idle && activity.inflight === 0 && ocrQueueLength() === 0 && !reextract.running && !getWatchConfig().enabled) {
        log('info', 'Sem atividade: a fechar a aplicação.');
        process.exit(0);
      }
    }, 30_000).unref();
  }
  app.listen(port, host, () => console.log(`JurisIndex em http://${host}:${port}  (dados em ${store.DATA_DIR})`));
}
