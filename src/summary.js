/** Resumo de um processo (uma coleção): documentos, cronologia, prazos, excertos e notas, em PDF ou Word, para imprimir ou partilhar. */
import PDFDocument from 'pdfkit';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType, Footer, PageNumber } from 'docx';
import * as store from './db.js';

export const pt = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.split('-').reverse().join('/') : d || '');

/** Reúne tudo o que o resumo mostra. `notes` inclui as notas privadas (por omissão, não). */
export function buildSummary(collectionId, { notes = false } = {}) {
  const col = store.getCollection(collectionId);
  if (!col) return null;
  const docs = store.search({ collection: String(collectionId), unlimited: true, sort: 'date', order: 'asc' }).results;
  const deadlines = store.listDeadlines({ collectionId });
  const excerpts = [], privateNotes = [];
  for (const d of docs) {
    for (const a of store.listAnnotations(d.id)) {
      if (a.kind === 'excerpt') excerpts.push({ docId: d.id, doc: d.title, page: a.page, quote: a.quote, note: a.note, color: a.color || 'amarelo' });
      else if (notes && (a.note || a.quote)) privateNotes.push({ docId: d.id, doc: d.title, page: a.page, text: a.note || a.quote });
    }
  }
  const ids = docs.map((d) => d.id);
  const cited = ids.length ? store.db.prepare(
    `SELECT label, count(DISTINCT doc_id) AS n FROM refs WHERE kind = 'cite' AND doc_id IN (${ids.map(() => '?').join(',')}) GROUP BY key ORDER BY n DESC, label LIMIT 30`).all(...ids) : [];
  const timeline = [
    ...docs.filter((d) => d.date).map((d) => ({ date: d.date, kind: 'Documento', title: d.title, detail: [d.nature, d.tribunal].filter(Boolean).join(' · ') })),
    ...deadlines.map((x) => ({ date: x.date, kind: x.kind[0].toUpperCase() + x.kind.slice(1), title: x.title, detail: x.done ? 'cumprido' : 'por cumprir' })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  return { collection: col, generatedAt: new Date().toISOString().slice(0, 10), docs, undated: docs.filter((d) => !d.date).length, deadlines, excerpts, notes: privateNotes, includeNotes: notes, cited, timeline };
}

const NOTE = 'Resumo gerado automaticamente pelo JurisIndex. Confirme sempre nos documentos originais.';
const meta = (d) => [d.nature, d.author, d.date && pt(d.date), d.tribunal, d.relator && `relator(a) ${d.relator}`, d.source].filter(Boolean).join(' · ');

/* ---------- PDF ---------- */
export function summaryPdf(s) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56, bufferPages: true, info: { Title: `Resumo: ${s.collection.name}`, Author: 'JurisIndex' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const h1 = (t) => { doc.moveDown(0.9).font('Helvetica-Bold').fontSize(14).fillColor('#22324d').text(t).moveDown(0.3).fillColor('#000'); };
    const para = (t, o = {}) => doc.font(o.bold ? 'Helvetica-Bold' : o.italic ? 'Helvetica-Oblique' : 'Helvetica').fontSize(o.size || 10.5).fillColor(o.color || '#000').text(t, o.opts);
    const none = (t) => para(t, { italic: true, color: '#555' });

    doc.font('Helvetica-Bold').fontSize(22).fillColor('#22324d').text(s.collection.name);
    if (s.collection.description) para(s.collection.description, { size: 11, color: '#333' });
    doc.moveDown(0.4);
    para(`Resumo de ${pt(s.generatedAt)} · ${s.docs.length} documento(s) · ${s.deadlines.length} prazo(s)`, { color: '#555', size: 10 });

    h1('Documentos');
    if (!s.docs.length) none('Esta coleção ainda não tem documentos.');
    s.docs.forEach((d, i) => { para(`${i + 1}. ${d.title}`, { bold: true }); para(meta(d) || 'Sem mais dados.', { color: '#444', size: 9.5, opts: { indent: 14 } }); doc.moveDown(0.3); });

    h1('Cronologia');
    if (!s.timeline.length) none('Nenhum documento ou prazo com data.');
    for (const t of s.timeline) para(`${pt(t.date)}  ·  ${t.kind}: ${t.title}${t.detail ? ` (${t.detail})` : ''}`);
    if (s.undated) para(`${s.undated} documento(s) sem data não aparecem na cronologia.`, { italic: true, color: '#555', size: 9.5 });

    h1('Prazos');
    if (!s.deadlines.length) none('Sem prazos registados.');
    for (const d of s.deadlines) para(`${pt(d.date)}  ·  ${d.title} (${d.kind}) — ${d.done ? 'cumprido' : 'por cumprir'}${d.docTitle ? ` · ${d.docTitle}` : ''}${d.note ? ` · ${d.note}` : ''}`);

    h1('Excertos guardados');
    if (!s.excerpts.length) none('Sem excertos guardados.');
    for (const e of s.excerpts) {
      para(`«${e.quote}»`, { italic: true });
      para(`${e.doc}${e.page ? `, pág. ${e.page}` : ''}${e.note ? ` — ${e.note}` : ''}`, { size: 9.5, color: '#444', opts: { indent: 14 } });
      doc.moveDown(0.4);
    }

    if (s.includeNotes) {
      h1('Notas privadas');
      if (!s.notes.length) none('Sem notas.');
      for (const n of s.notes) para(`${n.doc}${n.page ? `, pág. ${n.page}` : ''}: ${n.text}`);
    }

    h1('Diplomas e referências citados');
    if (!s.cited.length) none('Nenhuma referência reconhecida.');
    for (const c of s.cited) para(`${c.label} (${c.n} documento${c.n === 1 ? '' : 's'})`);

    doc.moveDown(1.2);
    para(NOTE, { italic: true, color: '#555', size: 9 });
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(9).fillColor('#777').text(`Página ${i + 1} de ${range.count}`, 56, doc.page.height - 40, { align: 'center', width: doc.page.width - 112, lineBreak: false });
    }
    doc.end();
  });
}

/* ---------- Word ---------- */
const run = (text, o = {}) => new TextRun({ text, font: 'Calibri', size: o.size || 22, bold: o.bold, italics: o.italics, color: o.color });
const p = (text, o = {}) => new Paragraph({ children: [run(text, o)], spacing: { after: o.after ?? 100 }, indent: o.indent ? { left: o.indent } : undefined });
const h = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text, font: 'Calibri', bold: true, size: 28, color: '22324D' })], spacing: { before: 320, after: 120 } });
const cell = (text, w, bold) => new TableCell({ width: { size: w, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [run(text, { size: 20, bold })] })] });

export async function summaryDocx(s) {
  const kids = [
    new Paragraph({ children: [new TextRun({ text: s.collection.name, font: 'Calibri', bold: true, size: 44, color: '22324D' })], spacing: { after: 80 } }),
    ...(s.collection.description ? [p(s.collection.description, { size: 24 })] : []),
    p(`Resumo de ${pt(s.generatedAt)} · ${s.docs.length} documento(s) · ${s.deadlines.length} prazo(s)`, { color: '555555', size: 20 }),
    h('Documentos'),
    ...(s.docs.length ? [new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [new TableRow({ tableHeader: true, children: [cell('N.º', 6, true), cell('Título', 44, true), cell('Dados', 50, true)] }),
        ...s.docs.map((d, i) => new TableRow({ children: [cell(String(i + 1), 6), cell(d.title, 44), cell(meta(d), 50)] }))],
    })] : [p('Esta coleção ainda não tem documentos.', { italics: true })]),
    h('Cronologia'),
    ...(s.timeline.length ? s.timeline.map((t) => p(`${pt(t.date)}  ·  ${t.kind}: ${t.title}${t.detail ? ` (${t.detail})` : ''}`)) : [p('Nenhum documento ou prazo com data.', { italics: true })]),
    ...(s.undated ? [p(`${s.undated} documento(s) sem data não aparecem na cronologia.`, { italics: true, color: '555555', size: 20 })] : []),
    h('Prazos'),
    ...(s.deadlines.length ? s.deadlines.map((d) => p(`${pt(d.date)}  ·  ${d.title} (${d.kind}) — ${d.done ? 'cumprido' : 'por cumprir'}${d.docTitle ? ` · ${d.docTitle}` : ''}${d.note ? ` · ${d.note}` : ''}`)) : [p('Sem prazos registados.', { italics: true })]),
    h('Excertos guardados'),
    ...(s.excerpts.length ? s.excerpts.flatMap((e) => [p(`«${e.quote}»`, { italics: true, after: 40 }), p(`${e.doc}${e.page ? `, pág. ${e.page}` : ''}${e.note ? ` — ${e.note}` : ''}`, { size: 20, color: '444444', indent: 280, after: 160 })]) : [p('Sem excertos guardados.', { italics: true })]),
    ...(s.includeNotes ? [h('Notas privadas'), ...(s.notes.length ? s.notes.map((n) => p(`${n.doc}${n.page ? `, pág. ${n.page}` : ''}: ${n.text}`)) : [p('Sem notas.', { italics: true })])] : []),
    h('Diplomas e referências citados'),
    ...(s.cited.length ? s.cited.map((c) => p(`${c.label} (${c.n} documento${c.n === 1 ? '' : 's'})`)) : [p('Nenhuma referência reconhecida.', { italics: true })]),
    p(NOTE, { italics: true, color: '555555', size: 18, after: 0 }),
  ];
  const footer = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES], font: 'Calibri', size: 18, color: '777777' })] })] });
  const d = new Document({ creator: 'JurisIndex', title: `Resumo: ${s.collection.name}`, sections: [{ footers: { default: footer }, children: kids }] });
  return Packer.toBuffer(d);
}

/** Texto de um modelo já preenchido, em Word (um parágrafo por linha). */
export async function templateDocx(title, text) {
  const d = new Document({
    creator: 'JurisIndex', title,
    sections: [{ children: String(text).split(/\r?\n/).map((line) => new Paragraph({ children: [new TextRun({ text: line, font: 'Calibri', size: 24 })], spacing: { after: 140, line: 300 } })) }],
  });
  return Packer.toBuffer(d);
}
