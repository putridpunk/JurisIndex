/** Rotas das funcionalidades adicionais: excertos, histórico, artigos, partilha, captura web, cópias, diagnóstico… */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import * as store from './db.js';
import { TMP_DIR, DATA_DIR } from './db.js';
import { FileError } from './extract.js';
import { enqueueOcr, resumeOcr, ocrQueueLength, reextract, getOcrLangs } from './jobs.js';
import { availableLangs } from './ocr.js';
import { fetchPage, snapshotHtml, fileNameFor } from './capture.js';
import { htmlToText } from './textconv.js';
import { lookupDoi } from './lookup.js';
import { exportPackage, importPackage } from './share.js';
import { bibliographyEntries, bibliographyDocx } from './bibliography.js';
import { mergeStatus } from './merge.js';
import { incrementalBackup, restoreFromFolder, mergeFromZip, mergeFromFolder, getAutoBackup, setAutoBackup, lastIncremental } from './backup.js';
import { watchStatus } from './watch.js';
import { recentLogs, logFile } from './log.js';
import { STYLES } from '../public/cite.js';
import { ptError, paragraphsOf } from './util.js';
import { mountExtra2 } from './routes-extra2.js';
import { localUrl } from './ai.js';
import { excerptsDocx, documentNotesDocx } from './excerpts-export.js';

const VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return '0'; } })();
const flag = (k) => store.getSetting(k) === '1';
const slugName = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'jurisindex';

export function mountExtra(app, c) {
  const { wrap, httpErr, idParam, idList, requireLocal, tryMsg, cleanMeta, searchParams, upload, uploadBackup, processUpload, rm, contentDisposition, activity, isMain } = c;

  /* ---------- excertos e notas de página ---------- */
  const needDoc = (id) => { if (!store.getRow(id)) throw httpErr(404, 'Documento não encontrado.'); };
  app.get('/api/documents/:id/annotations', (req, res) => res.json(store.listAnnotations(idParam(req))));
  app.post('/api/documents/:id/annotations', (req, res) => {
    const id = idParam(req);
    needDoc(id);
    res.status(201).json({ id: tryMsg(() => store.addAnnotation(id, req.body)) });
  });
  /** As notas e os excertos de um documento, pela ordem do texto, num ficheiro Word. */
  app.get('/api/documents/:id/notes.docx', wrap(async (req, res) => {
    const id = idParam(req);
    needDoc(id);
    const doc = store.getDocument(id);
    const anns = store.listAnnotations(id);
    if (!anns.length) throw httpErr(404, 'Este documento ainda não tem notas nem excertos.');
    const paragraphs = doc.paged ? [] : paragraphsOf(store.getContent(id));
    const style = STYLES[req.query.style] ? String(req.query.style) : 'np405';
    const name = `Notas - ${doc.title}`.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 100) + '.docx';
    res.set({ 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'content-disposition': contentDisposition('attachment', name) })
      .send(await documentNotesDocx({ ...doc, authors: doc.authors }, anns, paragraphs, { style }));
  }));
  /** O texto guardado de um documento, parágrafo a parágrafo (para anotar passagens em Word e outros ficheiros sem páginas). */
  app.get('/api/documents/:id/paragraphs', (req, res) => {
    const id = idParam(req);
    needDoc(id);
    const paragraphs = paragraphsOf(store.getContent(id));
    res.json({ paragraphs: paragraphs.slice(0, 5000), more: Math.max(0, paragraphs.length - 5000) });
  });
  app.put('/api/annotations/:id', (req, res) => {
    if (!tryMsg(() => store.updateAnnotation(idParam(req), req.body))) throw httpErr(404, 'Anotação não encontrada.');
    res.json({ updated: 1 });
  });
  app.delete('/api/annotations/:id', (req, res) => { store.deleteAnnotation(idParam(req)); res.status(204).end(); });
  app.get('/api/excerpts', (req, res) => res.json(store.listExcerpts(String(req.query.q ?? '').slice(0, 200), 200, String(req.query.color ?? ''))));
  /** Os excertos (com os mesmos filtros da página), separados por categoria, num rascunho em Word com a citação já formatada. */
  app.get('/api/excerpts.docx', wrap(async (req, res) => {
    const list = store.listExcerpts(String(req.query.q ?? '').slice(0, 200), 5000, String(req.query.color ?? ''));
    if (!list.length) throw httpErr(404, 'Não há excertos para exportar.');
    const style = STYLES[req.query.style] ? String(req.query.style) : 'np405';
    const buf = await excerptsDocx(list.slice().reverse(), { style, byCategory: req.query.agrupar !== '0' });
    res.set({ 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'content-disposition': contentDisposition('attachment', 'excertos-jurisindex.docx') }).send(buf);
  }));

  /* ---------- histórico, artigos citados, documentos semelhantes ---------- */
  app.get('/api/documents/:id/history', (req, res) => res.json(store.listHistory(idParam(req))));
  app.get('/api/documents/:id/articles', (req, res) => res.json(store.listArticles(idParam(req))));
  app.get('/api/articles', (req, res) => res.json(store.topArticles(String(req.query.q ?? '').slice(0, 100))));
  app.get('/api/documents/:id/similar', (req, res) => res.json(store.similar(idParam(req))));

  /* ---------- definições e consulta online opcional ---------- */
  app.get('/api/settings', (req, res) =>
    res.json({ onlineLookup: flag('onlineLookup'), onlineUpdates: flag('onlineUpdates'), aiEnabled: flag('aiEnabled'), aiModel: store.getSetting('aiModel') || '', aiUrl: store.getSetting('aiUrl') || '', aiEmbedModel: store.getSetting('aiEmbedModel') || '',
      autoIntegrity: store.getSetting('autoIntegrityOff') !== '1', checklistHidden: flag('checklistHidden'), unreadSnoozedAt: store.getSetting('unreadSnoozedAt') || '', tagColors: JSON.parse(store.getSetting('tagColors') || '{}'), tutorialDone: flag('tutorialDone'), a11y: (() => { try { return JSON.parse(store.getSetting('a11y') || 'null') || null; } catch { return null; } })(), ocrLangs: getOcrLangs(), ocrLangsAvailable: availableLangs(), autoExit: process.env.JURIS_AUTOEXIT === '1', installed: process.env.JURIS_INSTALLED === '1' }));
  app.put('/api/settings', (req, res) => {
    if ('onlineLookup' in req.body) store.setSetting('onlineLookup', req.body.onlineLookup ? '1' : '0');
    if ('tutorialDone' in req.body) store.setSetting('tutorialDone', req.body.tutorialDone ? '1' : '0');
    // preferências de acessibilidade: ficam na biblioteca, por isso sobrevivem ao fecho da aplicação e a mudanças de endereço
    if ('a11y' in req.body && req.body.a11y && typeof req.body.a11y === 'object' && !Array.isArray(req.body.a11y)) {
      const clean = {};
      for (const [k, v] of Object.entries(req.body.a11y).slice(0, 30)) if (/^[a-z]{1,12}$/i.test(k) && (typeof v === 'number' || (typeof v === 'string' && v.length <= 20))) clean[k] = v;
      store.setSetting('a11y', JSON.stringify(clean));
    }
    if ('onlineUpdates' in req.body) store.setSetting('onlineUpdates', req.body.onlineUpdates ? '1' : '0');
    if ('checklistHidden' in req.body) store.setSetting('checklistHidden', req.body.checklistHidden ? '1' : '0');
    if ('unreadSnooze' in req.body) store.setSetting('unreadSnoozedAt', req.body.unreadSnooze ? new Date().toISOString() : '');
    if ('autoIntegrity' in req.body) store.setSetting('autoIntegrityOff', req.body.autoIntegrity ? '0' : '1');
    if ('aiEnabled' in req.body) store.setSetting('aiEnabled', req.body.aiEnabled ? '1' : '0');
    if ('aiModel' in req.body) store.setSetting('aiModel', String(req.body.aiModel).trim().slice(0, 100));
    if ('aiEmbedModel' in req.body) store.setSetting('aiEmbedModel', String(req.body.aiEmbedModel).trim().slice(0, 100));
    if ('aiUrl' in req.body) {
      const u = String(req.body.aiUrl).trim();
      if (u) tryMsg(() => localUrl(u)); // só endereços do próprio computador
      store.setSetting('aiUrl', u);
    }
    if (req.body.tagColors && typeof req.body.tagColors === 'object') {
      const ok = new Set(['azul', 'verde', 'vermelho', 'laranja', 'roxo', 'cinza', 'castanho', 'rosa']);
      const clean = {};
      for (const [k, v] of Object.entries(req.body.tagColors).slice(0, 500)) if (ok.has(v)) clean[String(k).slice(0, 100)] = v;
      store.setSetting('tagColors', JSON.stringify(clean));
    }
    if (Array.isArray(req.body.ocrLangs)) {
      const l = req.body.ocrLangs.filter((x) => availableLangs()[x]);
      if (!l.length) throw httpErr(400, 'Escolha pelo menos um idioma para o OCR.');
      store.setSetting('ocrLangs', JSON.stringify(l));
    }
    res.json({ ok: true });
  });
  app.post('/api/lookup/doi', wrap(async (req, res) => {
    if (!flag('onlineLookup')) throw httpErr(403, 'As consultas online estão desativadas. Pode ativá-las em Manutenção.');
    let r;
    try { r = await lookupDoi(String(req.body.doi ?? '').trim()); } catch (e) { throw httpErr(502, ptError(e, 'O serviço de consulta não respondeu. Tente mais tarde.')); }
    if (!r) throw httpErr(404, 'Esse DOI não foi encontrado.');
    res.json(r);
  }));

  /* ---------- OCR com idiomas à escolha ---------- */
  app.post('/api/documents/:id/ocr', (req, res) => {
    const id = idParam(req);
    const row = store.getRow(id);
    if (!row) throw httpErr(404, 'Documento não encontrado.');
    const langs = Array.isArray(req.body?.langs) ? req.body.langs.filter((l) => availableLangs()[l]) : [];
    if (!enqueueOcr(id, langs)) throw httpErr(400, 'O OCR só se aplica a PDF e imagens.');
    res.json({ queued: true });
  });

  /* ---------- guardar uma página web ---------- */
  app.post('/api/uploads/url', wrap(async (req, res) => {
    let page;
    try { page = await fetchPage(req.body.url); } catch (e) { throw httpErr(e instanceof FileError ? 422 : 500, ptError(e)); }
    const id = crypto.randomBytes(16).toString('hex');
    const p = path.join(TMP_DIR, id);
    let fileName, buf, h = null;
    if (page.kind === 'pdf') {
      fileName = (decodeURIComponent(path.basename(new URL(page.url).pathname)) || 'documento.pdf').replace(/[^\w.\- ()À-ÿ]/g, '_');
      if (!/\.pdf$/i.test(fileName)) fileName += '.pdf';
      buf = page.buffer;
    } else {
      const raw = page.buffer.toString('utf8');
      h = htmlToText(raw.includes('�') ? page.buffer.toString('latin1') : raw);
      if (h.text.length < 50) throw httpErr(422, 'Não foi possível extrair texto desta página (pode exigir início de sessão ou carregar o conteúdo por JavaScript).');
      buf = Buffer.from(snapshotHtml({ title: h.title || page.url, url: page.url, text: h.text, capturedAt: new Date().toISOString() }));
      fileName = fileNameFor(h.title, page.url, 'html');
    }
    await fs.writeFile(p, buf);
    const item = await processUpload({ path: p, filename: id, size: buf.length }, fileName);
    if (item.suggestions) {
      item.suggestions.source ||= page.url;
      if (h?.author) item.suggestions.author ||= h.author;
      if (h?.date) item.suggestions.date ||= h.date;
    }
    res.json(item);
  }));

  /* ---------- cópias de segurança incrementais ---------- */
  app.get('/api/autobackup', requireLocal, (req, res) => res.json({ config: getAutoBackup(), last: lastIncremental() }));
  app.put('/api/autobackup', requireLocal, (req, res) => res.json({ config: tryMsg(() => setAutoBackup(req.body)), last: lastIncremental() }));
  app.post('/api/backup/incremental', requireLocal, wrap(async (req, res) => {
    try { res.json(await incrementalBackup(req.body?.folder || getAutoBackup().folder)); } catch (e) { throw httpErr(422, ptError(e)); }
  }));
  app.post('/api/restore-folder', requireLocal, wrap(async (req, res) => {
    try { const r = await restoreFromFolder(req.body?.folder); resumeOcr(); res.json(r); } catch (e) { throw httpErr(422, ptError(e)); }
  }));
  /** «Juntar» em vez de «restaurar»: acrescenta à biblioteca atual o que falta numa cópia, sem substituir nada. */
  app.post('/api/merge', requireLocal, uploadBackup.single('file'), wrap(async (req, res) => {
    if (!req.file) throw httpErr(400, 'Nenhum ficheiro recebido.');
    try { const r = await mergeFromZip(req.file.path, { cleanMeta }); resumeOcr(); res.json(r); } catch (e) { throw httpErr(422, ptError(e, 'Não foi possível juntar a cópia de segurança.')); } finally { await rm(req.file.path); }
  }));
  app.get('/api/merge/status', requireLocal, (req, res) => res.json(mergeStatus));
  app.post('/api/merge-folder', requireLocal, wrap(async (req, res) => {
    try { const r = await mergeFromFolder(req.body?.folder, { cleanMeta }); resumeOcr(); res.json(r); } catch (e) { throw httpErr(422, ptError(e, 'Não foi possível juntar a cópia de segurança.')); }
  }));

  /* ---------- partilha de pacotes ---------- */
  app.get('/api/share/export', wrap(async (req, res) => {
    const params = searchParams(req.query);
    const ids = typeof req.query.ids === 'string' && req.query.ids ? idList(req.query.ids.split(',').map(Number)) : null;
    const found = store.search({ ...params, ids, unlimited: true, idsOnly: true, sort: 'title', order: 'asc' }).ids;
    if (!found.length) throw httpErr(404, 'Não há documentos para partilhar.');
    const name = String(req.query.name || 'Documentos partilhados').slice(0, 100);
    res.set('Content-Type', 'application/zip');
    res.set('Content-Disposition', contentDisposition('attachment', `${slugName(name)}.jurisindex`));
    await exportPackage(res, found, { name, includeNotes: req.query.notes !== '0' });
  }));
  app.post('/api/share/import', upload.single('file'), wrap(async (req, res) => {
    if (!req.file) throw httpErr(400, 'Nenhum ficheiro recebido.');
    try {
      res.json(await importPackage(req.file.path, { cleanMeta, collectionName: String(req.body.collection || '').trim() }));
    } catch (e) {
      throw e instanceof FileError ? httpErr(422, e.message) : e;
    } finally {
      await rm(req.file.path);
    }
  }));

  /* ---------- bibliografia ---------- */
  app.get('/api/bibliography', wrap(async (req, res) => {
    const params = searchParams(req.query);
    const ids = typeof req.query.ids === 'string' && req.query.ids ? idList(req.query.ids.split(',').map(Number)) : null;
    const docs = store.search({ ...params, ids, unlimited: true, sort: 'title', order: 'asc' }).results;
    if (!docs.length) throw httpErr(404, 'Não há documentos para a bibliografia.');
    const style = STYLES[req.query.style] ? String(req.query.style) : 'np405';
    const title = String(req.query.heading || 'Bibliografia').slice(0, 120);
    const entries = bibliographyEntries(docs, style);
    if (req.query.format === 'docx') {
      res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.set('Content-Disposition', contentDisposition('attachment', `${slugName(title)}.docx`));
      return res.send(await bibliographyDocx(entries, title));
    }
    res.json({ style, title, entries });
  }));

  /* ---------- diagnóstico, manutenção e ciclo de vida ---------- */
  app.get('/api/diagnostics', requireLocal, (req, res) => {
    const s = store.stats();
    res.json({
      version: VERSION, node: process.version, platform: `${os.platform()} ${os.release()}`, uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1048576), dataDir: DATA_DIR, logFile,
      db: store.dbInfo(), documents: s.total, trash: s.trashCount, ocrQueue: ocrQueueLength(), reextract: { ...reextract },
      watch: watchStatus(), autoBackup: { config: getAutoBackup(), last: lastIncremental() },
      installed: process.env.JURIS_INSTALLED === '1', autoExit: process.env.JURIS_AUTOEXIT === '1',
      logs: recentLogs(100),
    });
  });
  app.post('/api/maintenance/db', requireLocal, (req, res) => res.json(store.maintain({ vacuum: !!req.body?.vacuum })));

  // sinal de vida da página aberta: sem ele (e sem trabalho em curso) a aplicação instalada fecha-se sozinha
  app.get('/api/ping', (req, res) => res.json({ ok: true }));
  app.post('/api/shutdown', requireLocal, (req, res) => {
    res.json({ ok: true });
    if (isMain) setTimeout(() => process.exit(0), 300);
  });
  void activity;
  mountExtra2(app, c);
}
