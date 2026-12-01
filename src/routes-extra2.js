/** Rotas: prazos, cláusulas, comparação, assistente local, atualizações, integridade, digitalização, cores de etiquetas. */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { FILES_DIR, TMP_DIR } from './db.js';
import { FileError } from './extract.js';
import { countDeadline } from './prazos.js';
import { compareTexts } from './diff.js';
import { ask, listModels, DEFAULT_URL } from './ai.js';
import { checkUpdate } from './update.js';
import { checkIntegrity, repair, lastIntegrity } from './integrity.js';
import { scanner, buildPdf, ScanError } from './scan.js';
import { ptError } from './util.js';
import { readFileSync } from 'node:fs';

const VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return '0'; } })();
const flag = (k) => store.getSetting(k) === '1';

export function mountExtra2(app, c) {
  const { wrap, httpErr, idParam, requireLocal, tryMsg, processUpload, rm } = c;
  const docOr404 = (id) => { const r = store.getRow(id); if (!r) throw httpErr(404, 'Documento não encontrado.'); return r; };

  /* ---------- prazos e lembretes ---------- */
  app.get('/api/deadlines', (req, res) => {
    const done = req.query.done === '1' ? true : req.query.done === '0' ? false : undefined;
    res.json(store.listDeadlines({ done, docId: req.query.docId, collectionId: req.query.collectionId }));
  });
  app.get('/api/deadlines/due', (req, res) => res.json(store.dueSoon()));
  app.post('/api/deadlines', (req, res) => res.status(201).json({ id: tryMsg(() => store.addDeadline(req.body)) }));
  app.put('/api/deadlines/:id', (req, res) => {
    if (!tryMsg(() => store.updateDeadline(idParam(req), req.body))) throw httpErr(404, 'Prazo não encontrado.');
    res.json({ updated: 1 });
  });
  app.put('/api/deadlines/:id/done', (req, res) => res.json({ updated: store.setDeadlineDone(idParam(req), !!req.body.done) }));
  app.delete('/api/deadlines/:id', (req, res) => { store.deleteDeadline(idParam(req)); res.status(204).end(); });
  app.post('/api/prazos/calcular', (req, res) =>
    res.json(tryMsg(() => countDeadline(String(req.body.start ?? ''), req.body.days, { business: !!req.body.business, ferias: !!req.body.ferias, rollover: req.body.rollover !== false }))));

  /* ---------- banco de cláusulas ---------- */
  app.get('/api/clauses', (req, res) => res.json(store.listClauses(String(req.query.q ?? '').slice(0, 200))));
  app.post('/api/clauses', (req, res) => res.status(201).json({ id: tryMsg(() => store.addClause(req.body)) }));
  app.put('/api/clauses/:id', (req, res) => {
    if (!tryMsg(() => store.updateClause(idParam(req), req.body))) throw httpErr(404, 'Cláusula não encontrada.');
    res.json({ updated: 1 });
  });
  app.delete('/api/clauses/:id', (req, res) => { store.deleteClause(idParam(req)); res.status(204).end(); });

  /* ---------- comparar dois documentos ---------- */
  app.get('/api/compare', (req, res) => {
    const a = Number(req.query.a), b = Number(req.query.b);
    const ra = docOr404(a), rb = docOr404(b);
    if (a === b) throw httpErr(400, 'Escolha dois documentos diferentes.');
    const out = tryMsg(() => compareTexts(store.getContent(a), store.getContent(b)));
    res.json({ a: { id: a, title: ra.title, date: ra.doc_date }, b: { id: b, title: rb.title, date: rb.doc_date }, ...out });
  });

  /* ---------- assistente local (opcional) ---------- */
  app.get('/api/ai/status', wrap(async (req, res) => {
    const out = { enabled: flag('aiEnabled'), model: store.getSetting('aiModel') || '', url: store.getSetting('aiUrl') || DEFAULT_URL, reachable: false, models: [] };
    if (out.enabled || req.query.probe === '1') {
      try { out.models = await listModels(out.url); out.reachable = true; } catch (e) { out.error = ptError(e); }
    }
    res.json(out);
  }));
  app.post('/api/documents/:id/ai', wrap(async (req, res) => {
    const id = idParam(req);
    const row = docOr404(id);
    if (!flag('aiEnabled')) throw httpErr(403, 'O assistente está desativado. Pode ativá-lo em Manutenção.');
    const task = req.body.task === 'pergunta' ? 'pergunta' : 'resumo';
    try {
      res.json(await ask({
        url: store.getSetting('aiUrl') || DEFAULT_URL, model: store.getSetting('aiModel') || '', task, question: req.body.question,
        doc: { title: row.title, author: row.author, nature: row.nature, paged: !!row.paged }, pages: store.getPages(id),
      }));
    } catch (e) { throw httpErr(422, ptError(e, 'O assistente não conseguiu responder.')); }
  }));

  /* ---------- novas versões (opcional) ---------- */
  app.get('/api/update/check', wrap(async (req, res) => {
    if (!flag('onlineUpdates')) throw httpErr(403, 'A verificação de novas versões está desativada. Pode ativá-la em Manutenção.');
    try { res.json(await checkUpdate(VERSION)); } catch (e) { throw httpErr(502, ptError(e, 'Não foi possível verificar novas versões.')); }
  }));

  /* ---------- integridade e poupança de espaço ---------- */
  app.get('/api/integrity/last', (req, res) => res.json(lastIntegrity()));
  app.post('/api/integrity/check', requireLocal, wrap(async (req, res) => res.json(await checkIntegrity({ deep: !!req.body?.deep }))));
  app.post('/api/integrity/repair', requireLocal, wrap(async (req, res) => {
    try { res.json(await repair(String(req.body?.action ?? ''))); } catch (e) { throw httpErr(400, ptError(e)); }
  }));
  app.post('/api/maintenance/dedupe', requireLocal, wrap(async (req, res) => {
    const gone = store.dedupeStoredFiles();
    let bytes = 0;
    for (const g of gone) { await rm(path.join(FILES_DIR, g.name)); bytes += g.size; }
    res.json({ files: gone.length, bytes });
  }));

  /* ---------- digitalização direta (Windows) ---------- */
  const sessions = new Map(); // id → ficheiros PNG por ordem
  const sid = (v) => { if (!/^[a-f0-9]{16}$/.test(String(v))) throw httpErr(400, 'Sessão de digitalização inválida.'); return String(v); };
  app.post('/api/scan/page', requireLocal, wrap(async (req, res) => {
    const id = req.body?.session ? sid(req.body.session) : crypto.randomBytes(8).toString('hex');
    const pages = sessions.get(id) ?? [];
    if (pages.length >= 100) throw httpErr(400, 'Já digitalizou o máximo de 100 páginas neste documento.');
    const file = path.join(TMP_DIR, `scan-${id}-${pages.length + 1}.png`);
    try {
      const r = await scanner.scanPage(file);
      if (r.cancelled) return res.json({ session: id, pages: pages.length, cancelled: true });
    } catch (e) { throw httpErr(422, e instanceof ScanError ? e.message : ptError(e, 'Não foi possível digitalizar.')); }
    pages.push(file);
    sessions.set(id, pages);
    res.json({ session: id, pages: pages.length });
  }));
  app.get('/api/scan/:session/:n', requireLocal, (req, res) => {
    const pages = sessions.get(sid(req.params.session));
    const f = pages?.[Number(req.params.n) - 1];
    if (!f) throw httpErr(404, 'Página não encontrada.');
    res.type('image/png').sendFile(f);
  });
  app.delete('/api/scan/:session', requireLocal, wrap(async (req, res) => {
    const id = sid(req.params.session);
    for (const f of sessions.get(id) ?? []) await rm(f);
    sessions.delete(id);
    res.status(204).end();
  }));
  app.delete('/api/scan/:session/:n', requireLocal, wrap(async (req, res) => {
    const id = sid(req.params.session);
    const pages = sessions.get(id) ?? [];
    const i = Number(req.params.n) - 1;
    if (pages[i]) { await rm(pages[i]); pages.splice(i, 1); }
    res.json({ pages: pages.length });
  }));
  app.post('/api/scan/finish', requireLocal, wrap(async (req, res) => {
    const id = sid(req.body?.session);
    const pages = sessions.get(id);
    if (!pages?.length) throw httpErr(400, 'Ainda não digitalizou nenhuma página.');
    const name = String(req.body.name || 'Documento digitalizado').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
    const upId = crypto.randomBytes(16).toString('hex');
    const out = path.join(TMP_DIR, upId);
    try { await buildPdf(pages, out); } catch (e) { await rm(out); throw httpErr(500, 'Não foi possível criar o PDF.'); }
    const stat = await fs.stat(out);
    for (const f of pages) await rm(f);
    sessions.delete(id);
    res.json(await processUpload({ path: out, filename: upId, size: stat.size }, `${name}.pdf`));
  }));
  void FileError;
}
