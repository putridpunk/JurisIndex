/** Rotas: prazos, cláusulas, comparação, assistente local, atualizações, integridade, digitalização, cores de etiquetas. */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as store from './db.js';
import { FILES_DIR, TMP_DIR } from './db.js';
import { FileError } from './extract.js';
import { countDeadline, holidays } from './prazos.js';
import { compareTexts } from './diff.js';
import { ask, askSources, suggestMeta, listModels, DEFAULT_URL } from './ai.js';
import { NATURES } from './suggest.js';
import { startRescan, rescanState, applyRescan } from './rescan.js';
import { checkUpdate, downloadInstaller } from './update.js';
import { status as semStatus, indexLibrary, search as semSearch, searchItems as semItems, passages as semPassages, similarTo as semSimilar, calibrate as semCalibrate } from './semantic.js';
import { annotatePdf } from './annotpdf.js';
import { buildSummary, summaryPdf, summaryDocx, templateDocx } from './summary.js';
import { buildPrep, prepPdf, prepDocx } from './prep.js';
import { fillTemplate } from '../public/template.js';
import { suggestDecision } from './decision-suggest.js';
import { scanLibrary, nearPairs, scan as nearScan } from './near.js';
import { previewDecisions, importDecisions } from './decision-import.js';
import { spawnSync, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkIntegrity, repair, lastIntegrity } from './integrity.js';
import { scanner, buildPdf, ScanError } from './scan.js';
import { ptError, chunkPlain, bestPhrase } from './util.js';
import express from 'express';
import { parseReferences, referenceText } from './refs.js';
import { DATE_RE } from './ingest.js';
import { readFileSync } from 'node:fs';

const VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version; } catch { return '0'; } })();
const flag = (k) => store.getSetting(k) === '1';

export function mountExtra2(app, c) {
  const { wrap, httpErr, idParam, requireLocal, tryMsg, processUpload, rm, cleanMeta } = c;
  const docOr404 = (id) => { const r = store.getRow(id); if (!r) throw httpErr(404, 'Documento não encontrado.'); return r; };

  /* ---------- prazos e lembretes ---------- */
  app.get('/api/deadlines', (req, res) => {
    const done = req.query.done === '1' ? true : req.query.done === '0' ? false : undefined;
    res.json(store.listDeadlines({ done, docId: req.query.docId, collectionId: req.query.collectionId }));
  });
  /** Feriados nacionais de um ano (para o calendário): { 'AAAA-MM-DD': nome } */
  app.get('/api/holidays', (req, res) => {
    const y = Number(req.query.year);
    if (!Number.isInteger(y) || y < 1970 || y > 2200) throw httpErr(400, 'Ano inválido.');
    res.json(Object.fromEntries(holidays(y)));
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

  /* ---------- calendário (.ics) e avisos do Windows ---------- */
  const BS = String.fromCharCode(92), CRLF = String.fromCharCode(13, 10);
  const icsText = (v) => String(v ?? '').split(BS).join(BS + BS).replaceAll(';', BS + ';').replaceAll(',', BS + ',').replace(/\r?\n/g, BS + 'n');
  // RFC 5545: no máximo 75 octetos por linha (e não 75 caracteres: as letras acentuadas ocupam dois); nunca parte uma letra ao meio
  const icsFold = (line) => {
    const out = []; let cur = '', bytes = 0;
    for (const ch of line) {
      const n = Buffer.byteLength(ch);
      if (bytes + n > 75) { out.push(cur); cur = ' '; bytes = 1; }
      cur += ch; bytes += n;
    }
    out.push(cur);
    return out.join(CRLF);
  };
  app.get('/api/deadlines.ics', (req, res) => {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//JurisIndex//Prazos//PT', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Prazos JurisIndex'];
    for (const d of store.listDeadlines({ done: false })) {
      const day = d.date.replace(/-/g, '');
      const next = new Date(Date.parse(d.date + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10).replace(/-/g, '');
      lines.push('BEGIN:VEVENT', `UID:prazo-${d.id}@jurisindex`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next}`,
        icsFold(`SUMMARY:${icsText(`${d.kind}: ${d.title}`)}`), ...(d.note || d.docTitle ? [icsFold(`DESCRIPTION:${icsText([d.docTitle, d.note].filter(Boolean).join(' - '))}`)] : []),
        'TRANSP:TRANSPARENT');
      if (d.remindDays > 0) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', icsFold(`DESCRIPTION:${icsText(d.title)}`), `TRIGGER:-P${d.remindDays}D`, 'END:VALARM');
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    res.set({ 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': 'attachment; filename="prazos-jurisindex.ics"' }).send(lines.join(CRLF) + CRLF);
  });

  const TASK = 'JurisIndexPrazos';
  const schtasks = (args) => new Promise((resolve) => execFile('schtasks.exe', args, { windowsHide: true }, (err, stdout) => resolve({ ok: !err, out: String(stdout || '') })));
  const remindAvailable = () => process.platform === 'win32';
  app.get('/api/reminders', requireLocal, wrap(async (req, res) => {
    res.json({ available: remindAvailable(), enabled: remindAvailable() && (await schtasks(['/Query', '/TN', TASK])).ok });
  }));
  app.put('/api/reminders', requireLocal, wrap(async (req, res) => {
    if (!remindAvailable()) throw httpErr(400, 'Os avisos do Windows só existem em Windows.');
    if (req.body?.enabled) {
      const script = fileURLToPath(new URL('./remind.js', import.meta.url));
      const r = await schtasks(['/Create', '/F', '/SC', 'DAILY', '/ST', '09:00', '/TN', TASK, '/TR', `"${process.execPath}" "${script}"`]);
      if (!r.ok) throw httpErr(500, 'Não foi possível criar o aviso diário do Windows.');
    } else await schtasks(['/Delete', '/F', '/TN', TASK]);
    res.json({ enabled: !!req.body?.enabled });
  }));

  /* ---------- PDF com os realces e comentários ---------- */
  app.get('/api/documents/:id/annotated.pdf', wrap(async (req, res) => {
    const id = idParam(req);
    const row = docOr404(id);
    if (row.ext !== 'pdf') throw httpErr(400, 'Só se podem exportar realces de documentos PDF.');
    const anns = store.listAnnotations(id).filter((a) => a.page > 0 && (a.rects.length || a.note));
    const drawings = store.listDrawings(id);
    if (!anns.length && !drawings.length) throw httpErr(400, 'Este documento ainda não tem realces, comentários nem desenhos.');
    let out;
    try { out = await annotatePdf(await fs.readFile(path.join(FILES_DIR, row.stored_name)), anns, drawings, { legend: req.query.legenda !== '0' }); } catch (e) { throw httpErr(422, 'Não foi possível criar o PDF com realces. Se o PDF estiver protegido, não é possível.'); }
    const name = row.file_name.replace(/\.pdf$/i, '') + ' (com realces).pdf';
    res.set({ 'content-type': 'application/pdf', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` }).send(Buffer.from(out.bytes));
  }));

  /* ---------- importar referências (BibTeX e RIS) ---------- */
  const dupOf = (e) => {
    const t = store.db.prepare("SELECT id, title FROM documents WHERE deleted_at = '' AND title_sort = ? AND (doc_date = ? OR ? = '' OR doc_date = '')").get(store.normTitle(e.title), e.date, e.date);
    return t ? { id: t.id, title: t.title } : null;
  };
  app.post('/api/references/parse', express.text({ type: () => true, limit: '8mb' }), (req, res) => {
    const text = typeof req.body === 'string' ? req.body : '';
    if (!text.trim()) throw httpErr(400, 'O ficheiro está vazio.');
    const r = parseReferences(text, String(req.get('x-file-name') || ''));
    if (!r.entries.length) throw httpErr(422, 'Não encontrei referências neste ficheiro. Confirme que é um ficheiro BibTeX (.bib) ou RIS (.ris).');
    res.json({ format: r.format, skipped: r.skipped, entries: r.entries.slice(0, 2000).map((e) => ({ ...e, duplicate: dupOf(e) })) });
  });
  app.post('/api/references/import', wrap(async (req, res) => {
    const list = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 200) : [];
    if (!list.length) throw httpErr(400, 'Nenhuma referência escolhida.');
    const tag = String(req.body?.tag ?? 'referência').trim().slice(0, 60);
    const s = (v, n) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, n);
    const out = { imported: 0, duplicates: 0, errors: 0, ids: [] };
    for (const raw of list) {
      try {
        const e = {
          title: s(raw.title, 500), authors: (Array.isArray(raw.authors) ? raw.authors : []).map((a) => s(a, 200)).filter(Boolean).slice(0, 50), date: s(raw.date, 10), nature: s(raw.nature, 120),
          source: s(raw.source, 500), volume: s(raw.volume, 50), issue: s(raw.issue, 50), pages: s(raw.pages, 50), keywords: (Array.isArray(raw.keywords) ? raw.keywords : []).map((k) => s(k, 100)).filter(Boolean).slice(0, 60),
          abstract: s(raw.abstract, 5000), doi: s(raw.doi, 200), isbn: s(raw.isbn, 100), url: s(raw.url, 500), notes: s(raw.notes, 2000),
        };
        if (!e.title) throw new Error('sem título');
        if (!DATE_RE.test(e.date)) e.date = '';
        if (dupOf(e)) { out.duplicates++; continue; }
        const meta = cleanMeta({ title: e.title, author: e.authors.join('; '), nature: e.nature, description: e.abstract, date: e.date, source: e.source, keywords: e.keywords, tags: tag ? [tag] : [] });
        const text = referenceText(e);
        const sha = crypto.createHash('sha256').update(text).digest('hex');
        if (store.findByHash(sha)) { out.duplicates++; continue; }
        const storedName = `${crypto.randomUUID()}.txt`;
        await fs.writeFile(path.join(FILES_DIR, storedName), text, 'utf8');
        const fileName = (e.title.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 80) || 'referencia') + '.txt';
        try {
          const id = store.createDocument(meta, { fileName, storedName, ext: 'txt', mime: 'text/plain; charset=utf-8', size: Buffer.byteLength(text), sha256: sha, paged: false, ocrStatus: '' }, chunkPlain(text));
          out.ids.push(id); out.imported++;
        } catch (err) { await rm(path.join(FILES_DIR, storedName)); throw err; }
      } catch { out.errors++; }
    }
    const colName = s(req.body?.collection, 120);
    if (colName && out.ids.length) {
      const existing = store.listCollections().find((x) => x.name.toLowerCase() === colName.toLowerCase());
      store.addToCollection(existing ? existing.id : store.createCollection(colName, 'Referências importadas.'), out.ids);
    }
    res.json(out);
  }));

  /* ---------- modelos de peças: preencher os campos de uma cláusula ---------- */
  app.post('/api/clauses/:id/render', wrap(async (req, res) => {
    const c = store.listClauses().find((x) => x.id === idParam(req));
    if (!c) throw httpErr(404, 'Cláusula não encontrada.');
    const values = {};
    for (const [k, v] of Object.entries(req.body?.values ?? {}).slice(0, 100)) values[String(k).toLowerCase().replace(/\s+/g, ' ')] = String(v).slice(0, 5000);
    const out = fillTemplate(c.body, values);
    if (req.body?.format !== 'docx') return res.json(out);
    const base = c.title.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 100);
    res.set({ 'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(base + '.docx')}` })
      .send(await templateDocx(c.title, out.text));
  }));

  /* ---------- resumo de um processo (coleção) em PDF ou Word ---------- */
  app.get('/api/collections/:id/summary', wrap(async (req, res) => {
    const s = buildSummary(idParam(req), { notes: req.query.notes === '1' });
    if (!s) throw httpErr(404, 'Coleção não encontrada.');
    const docx = req.query.format === 'docx';
    const base = `Resumo - ${s.collection.name}`.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 100);
    res.set({
      'content-type': docx ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(base + (docx ? '.docx' : '.pdf'))}`,
    }).send(docx ? await summaryDocx(s) : await summaryPdf(s));
  }));

  /** Tudo o que se quer ter à mão numa audiência: documentos, prazos, passagens por categoria e fichas de decisão da coleção. */
  const prepOf = (req) => {
    const p = buildPrep(idParam(req), { notes: req.query.notes === '1', cats: String(req.query.cat ?? '').split(',') });
    if (!p) throw httpErr(404, 'Coleção não encontrada.');
    return p;
  };
  app.get('/api/collections/:id/prep', (req, res) => res.json(prepOf(req)));
  /** A mesma preparação, num ficheiro PDF ou Word, com as categorias e as notas escolhidas. */
  app.get('/api/collections/:id/prep/export', wrap(async (req, res) => {
    const p = prepOf(req);
    const docx = req.query.format === 'docx';
    const base = `Audiência - ${p.collection.name}`.replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 100);
    res.set({
      'content-type': docx ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf',
      'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(base + (docx ? '.docx' : '.pdf'))}`,
    }).send(docx ? await prepDocx(p) : await prepPdf(p));
  }));

  /* ---------- reler os dados dos documentos já guardados ---------- */
  app.post('/api/maintenance/rescan', requireLocal, (req, res) => res.json({ started: startRescan() }));
  app.get('/api/maintenance/rescan', (req, res) => res.json(rescanState()));
  app.post('/api/maintenance/rescan/apply', requireLocal, (req, res) => {
    const chosen = Array.isArray(req.body?.items) ? req.body.items.slice(0, 5000) : [];
    if (!chosen.length) throw httpErr(400, 'Escolha pelo menos uma correção.');
    res.json(tryMsg(() => applyRescan(chosen)));
  });

  /* ---------- documentos quase iguais ---------- */
  app.post('/api/duplicates/near/scan', requireLocal, wrap(async (req, res) => res.json({ started: await scanLibrary() })));
  app.get('/api/duplicates/near', (req, res) => res.json({ scan: { ...nearScan }, pairs: nearPairs() }));

  /* ---------- ficha de decisão ---------- */
  app.get('/api/documents/:id/decision', (req, res) => { const id = idParam(req); docOr404(id); res.json(store.getDecision(id)); });
  app.get('/api/documents/:id/decision/suggest', (req, res) => { const id = idParam(req); docOr404(id); res.json(suggestDecision(store.getContent(id))); });
  app.put('/api/documents/:id/decision', (req, res) => { const id = idParam(req); docOr404(id); res.json({ saved: !!tryMsg(() => store.setDecision(id, req.body ?? {})) }); });
  app.post('/api/decisions/preview', express.text({ type: () => true, limit: '4mb' }), (req, res) => {
    const text = typeof req.body === 'string' ? req.body : '';
    if (!text.trim()) throw httpErr(400, 'O ficheiro está vazio.');
    const r = previewDecisions(text);
    if (r.error) throw httpErr(422, r.error);
    res.json(r);
  });
  app.post('/api/decisions/import', (req, res) => {
    const items = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (!items.length) throw httpErr(400, 'Nenhuma ficha escolhida.');
    res.json(importDecisions(items, { overwrite: !!req.body?.overwrite }));
  });
  app.get('/api/decisions', (req, res) => res.json(store.listDecisions({ q: String(req.query.q ?? '').slice(0, 200), outcome: String(req.query.outcome ?? ''), tribunal: String(req.query.tribunal ?? ''), collection: req.query.collection })));
  /** Duas decisões lado a lado: as fichas e as normas em comum. */
  app.get('/api/decisions/compare', (req, res) => {
    const a = Number(req.query.a), b = Number(req.query.b);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) throw httpErr(400, 'Escolha duas decisões.');
    if (a === b) throw httpErr(400, 'Escolha duas decisões diferentes.');
    const r = store.compareDecisions(a, b);
    if (!r) throw httpErr(404, 'Documento não encontrado.');
    res.json(r);
  });
  app.get('/api/decisions.csv', (req, res) => {
    const cell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const rows = store.listDecisions({ q: String(req.query.q ?? '').slice(0, 200), outcome: String(req.query.outcome ?? ''), tribunal: String(req.query.tribunal ?? ''), collection: req.query.collection });
    const head = ['Documento', 'Data', 'Tribunal', 'Relator(a)', 'Questão', 'Decisão', 'Fundamento', 'Normas'];
    const body = rows.map((r) => [r.title, r.date, r.tribunal, r.relator, r.question, r.outcome, r.grounds, r.norms].map(cell).join(';'));
    res.set({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="decisoes-jurisindex.csv"` }).send('﻿' + [head.map(cell).join(';'), ...body].join(CRLF) + CRLF);
  });

  /* ---------- mapa de citações ---------- */
  app.get('/api/citation-map', (req, res) => res.json(store.citationMap({ collection: req.query.collection })));

  /* ---------- desenhos à mão livre ---------- */
  app.get('/api/documents/:id/drawings', (req, res) => { const id = idParam(req); docOr404(id); res.json(store.listDrawings(id)); });
  app.post('/api/documents/:id/drawings', (req, res) => { const id = idParam(req); docOr404(id); res.status(201).json(tryMsg(() => store.addDrawing(id, req.body ?? {}))); });
  app.delete('/api/drawings/:id', (req, res) => { store.deleteDrawing(idParam(req)); res.status(204).end(); });

  /* ---------- vigência dos diplomas (registo manual) ---------- */
  app.put('/api/diploma-checks', (req, res) => { tryMsg(() => store.setDiplomaCheck(req.body?.key, req.body?.status, req.body?.note)); res.json({ ok: true }); });
  app.delete('/api/diploma-checks', (req, res) => { store.deleteDiplomaCheck(req.query.key); res.status(204).end(); });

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
    const task = ['pergunta', 'simples'].includes(req.body.task) ? req.body.task : 'resumo';
    try {
      res.json(await ask({
        url: store.getSetting('aiUrl') || DEFAULT_URL, model: store.getSetting('aiModel') || '', task, question: req.body.question,
        doc: { title: row.title, author: row.author, nature: row.nature, paged: !!row.paged }, pages: store.getPages(id),
      }));
    } catch (e) { throw httpErr(422, ptError(e, 'O assistente não conseguiu responder.')); }
  }));

  /** Ficha sugerida pelo assistente local. Só devolve o que o próprio texto confirma e diz o que ignorou; quem decide é o utilizador. */
  const aiOn = () => { if (!flag('aiEnabled')) throw httpErr(403, 'O assistente está desativado. Pode ativá-lo em Manutenção.'); };
  const aiMeta = async (text, fileName) => {
    try { return await suggestMeta({ url: store.getSetting('aiUrl') || DEFAULT_URL, model: store.getSetting('aiModel') || '', text, fileName, natures: NATURES }); } catch (e) { throw httpErr(422, ptError(e, 'O assistente não conseguiu sugerir a ficha.')); }
  };
  app.post('/api/documents/:id/ai-suggest', wrap(async (req, res) => {
    aiOn();
    const id = idParam(req);
    const row = docOr404(id);
    res.json(await aiMeta(store.getContent(id), row.file_name));
  }));
  app.post('/api/uploads/:id/ai-suggest', wrap(async (req, res) => {
    aiOn();
    if (!/^[a-f0-9]{32}$/.test(req.params.id)) throw httpErr(400, 'Identificador de carregamento inválido.');
    let meta;
    try { meta = JSON.parse(await fs.readFile(path.join(TMP_DIR, req.params.id) + '.json', 'utf8')); } catch { throw httpErr(404, 'O carregamento já não está disponível.'); }
    res.json(await aiMeta((meta.pages || []).join('\n\n'), meta.fileName));
  }));

  /* ---------- pesquisa por significado (opcional, com o Ollama deste computador) ---------- */
  const semCfg = () => ({ url: store.getSetting('aiUrl') || DEFAULT_URL, model: store.getSetting('aiEmbedModel') || '' });
  const semOn = () => flag('aiEnabled') && !!semCfg().model;
  app.get('/api/semantic/status', (req, res) => {
    const { model } = semCfg();
    res.json({ enabled: semOn(), model, ...semStatus(model) });
  });
  app.post('/api/semantic/index', requireLocal, (req, res) => {
    if (!semOn()) throw httpErr(403, 'Ative o assistente e escolha o modelo da pesquisa por significado em Manutenção.');
    res.json({ started: indexLibrary(semCfg()) });
  });
  /** Volta a medir o limiar de «nada relevante» com o modelo e o índice atuais. */
  app.post('/api/semantic/calibrate', requireLocal, wrap(async (req, res) => {
    if (!semOn()) throw httpErr(403, 'Ative o assistente e escolha o modelo da pesquisa por significado em Manutenção.');
    let r;
    try { r = await semCalibrate(semCfg()); } catch (e) { throw httpErr(422, ptError(e, 'Não foi possível medir a relevância.')); }
    if (!r) throw httpErr(400, 'O índice ainda é pequeno demais para medir a relevância. Crie-o primeiro, com mais documentos.');
    res.json(r);
  }));
  app.get('/api/semantic/search', wrap(async (req, res) => {
    if (!semOn()) throw httpErr(403, 'A pesquisa por significado está desligada. Pode ativá-la em Manutenção.');
    const q = String(req.query.q ?? '').trim();
    if (!q) throw httpErr(400, 'Escreva o que procura.');
    const scope = ['excerpts', 'clauses'].includes(req.query.scope) ? req.query.scope : 'docs';
    // «collection»: restringe a pesquisa aos documentos de uma coleção (não se aplica às cláusulas)
    // pode indicar várias coleções separadas por vírgulas; com collectionMode=except pesquisa em tudo menos nelas
    let docIds = null, cids = [];
    const except = req.query.collectionMode === 'except';
    if (req.query.collection) {
      cids = [...new Set(String(req.query.collection).split(',').map((s) => s.trim()).filter(Boolean).map(Number))];
      if (!cids.length || cids.some((c) => !Number.isInteger(c) || !store.getCollection(c))) throw httpErr(404, 'Coleção não encontrada.');
      const inCols = new Set(cids.flatMap((c) => store.search({ collection: String(c), unlimited: true }).results.map((d) => d.id)));
      docIds = except ? store.search({ unlimited: true }).results.map((d) => d.id).filter((id) => !inCols.has(id)) : [...inCols];
    }
    const opts = { ...semCfg(), docIds };
    try { res.json({ scope, collection: cids[0] || 0, collections: cids, except: !!(cids.length && except), results: scope === 'docs' ? await semSearch(q, opts) : await semItems(q, scope, opts) }); } catch (e) { throw httpErr(422, ptError(e, 'A pesquisa por significado não respondeu.')); }
  }));
  /** «Onde mais aparece»: passagens de outros documentos com as mesmas palavras e, se a pesquisa por significado estiver ligada, com sentido parecido. */
  app.get('/api/annotations/:id/similar', wrap(async (req, res) => {
    const id = idParam(req);
    const words = store.similarByWords(id, 8);
    if (!words) throw httpErr(404, 'Excerto não encontrado.');
    let sense = null, senseError = '';
    if (semOn()) {
      const ann = store.db.prepare('SELECT doc_id AS docId, quote FROM annotations WHERE id = ?').get(id);
      try { sense = await semSimilar(ann.quote, { ...semCfg(), excludeDoc: ann.docId, minScore: semStatus(semCfg().model).weak, limit: 8 }); } catch (e) { senseError = ptError(e, 'A pesquisa por significado não respondeu.'); }
    }
    // a frase do documento que mais se parece com o excerto, para a assinalar ao abrir (as páginas de cada documento lêem-se uma só vez)
    const { quote } = store.db.prepare('SELECT quote FROM annotations WHERE id = ?').get(id);
    const pages = new Map();
    const withPhrase = (x) => {
      if (!pages.has(x.docId)) pages.set(x.docId, store.getPages(x.docId));
      const p = pages.get(x.docId);
      return { ...x, phrase: bestPhrase(x.page ? p[x.page - 1] : p.join('\n'), quote) };
    };
    res.json({ words: words.map(withPhrase), sense: sense && sense.map(withPhrase), senseError });
  }));
  /** Pergunta a uma coleção inteira: escolhe as passagens mais próximas e deixa o assistente responder com citações. */
  app.post('/api/collections/:id/ask', wrap(async (req, res) => {
    const id = idParam(req);
    if (!store.getCollection(id)) throw httpErr(404, 'Coleção não encontrada.');
    if (!flag('aiEnabled')) throw httpErr(403, 'O assistente está desativado. Pode ativá-lo em Manutenção.');
    if (!semOn()) throw httpErr(403, 'Escolha também o modelo da pesquisa por significado em Manutenção e crie o índice.');
    const question = String(req.body.question ?? '').trim();
    if (!question) throw httpErr(400, 'Escreva a sua pergunta.');
    const docIds = store.search({ collection: String(id), unlimited: true }).results.map((d) => d.id);
    if (!docIds.length) throw httpErr(400, 'Esta coleção ainda não tem documentos.');
    try {
      const sources = await semPassages(question, { ...semCfg(), docIds, limit: 8 });
      res.json(await askSources({ url: semCfg().url, model: store.getSetting('aiModel') || '', question, sources }));
    } catch (e) { throw httpErr(422, ptError(e, 'O assistente não conseguiu responder.')); }
  }));

  /* ---------- novas versões (opcional) ---------- */
  app.get('/api/update/check', wrap(async (req, res) => {
    if (!flag('onlineUpdates')) throw httpErr(403, 'A verificação de novas versões está desativada. Pode ativá-la em Manutenção.');
    try { res.json(await checkUpdate(VERSION)); } catch (e) { throw httpErr(502, ptError(e, 'Não foi possível verificar novas versões.')); }
  }));

  /** Descarrega a versão nova (confere a soma de verificação), fecha a aplicação e abre o instalador. */
  app.post('/api/update/install', requireLocal, wrap(async (req, res) => {
    if (!flag('onlineUpdates')) throw httpErr(403, 'A verificação de novas versões está desativada.');
    if (process.env.JURIS_INSTALLED !== '1' || process.platform !== 'win32') throw httpErr(400, 'A atualização automática só funciona na versão instalada, em Windows.');
    let info;
    try { info = await checkUpdate(VERSION); } catch (e) { throw httpErr(502, ptError(e, 'Não foi possível verificar novas versões.')); }
    if (!info.newer) throw httpErr(400, 'Já está a usar a versão mais recente.');
    const file = path.join(TMP_DIR, `JurisIndex-Setup-${info.latest.replace(/[^0-9.]/g, '')}.exe`);
    try { await downloadInstaller({ url: info.installerUrl, sha256: info.installerSha256, dest: file }); } catch (e) { await rm(file); throw httpErr(422, ptError(e, 'Não foi possível descarregar a atualização.')); }
    res.json({ ok: true, version: info.latest });
    // espera que este processo termine e só então abre o instalador (que recusa correr com a aplicação aberta)
    const q = file.replace(/'/g, "''");
    // se o instalador não abrir, avisa e mostra o ficheiro descarregado (senão a aplicação fechava-se sem dizer nada)
    const aviso = "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show('Não foi possível abrir o instalador da atualização. Abra-o à mão: vai aparecer a pasta com o ficheiro «JurisIndex-Setup». Os seus documentos não foram tocados.', 'JurisIndex'); Start-Process explorer.exe -ArgumentList ('/select,\"' + $f + '\"')";
    const cmd = `$f = '${q}'; Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue; Start-Sleep -Seconds 3; $ok = $true; try { Start-Process -FilePath $f -ErrorAction Stop } catch { $ok = $false }; if ($ok) { Start-Sleep -Seconds 8; if (-not (Get-Process -Name 'JurisIndex-Setup*' -ErrorAction SilentlyContinue)) { $ok = $false } }; if (-not $ok) { ${aviso} }`;
    // «cmd /c start» dá ao PowerShell a sua própria consola: sem isto ele morria junto com este processo e o instalador nunca abria
    const enc = Buffer.from(cmd, 'utf16le').toString('base64');
    spawnSync('cmd.exe', ['/d', '/c', 'start', '""', '/min', 'powershell.exe', '-NoProfile', '-EncodedCommand', enc], { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
    setTimeout(() => process.exit(0), 500);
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
