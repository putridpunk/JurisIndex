/** Preparação de audiência: prazos, documentos recentes, passagens por categoria e decisões de uma coleção, em PDF ou Word. */
import PDFDocument from 'pdfkit';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Footer, PageNumber } from 'docx';
import * as store from './db.js';
import { buildSummary, pt } from './summary.js';

export const CATS = { amarelo: 'Facto', verde: 'Direito', azul: 'Citação', rosa: 'A contestar' };
const CAT_RGB = { amarelo: '8a6d00', verde: '1f7a3a', azul: '1f5fae', rosa: 'a8265f' };
const NOTE = 'Preparação gerada automaticamente pelo JurisIndex. Confirme sempre nos documentos originais.';

/** Os dados da página «Preparar audiência». `cats`: categorias a incluir (por omissão, todas). */
export function buildPrep(id, { notes = false, cats } = {}) {
  const s = buildSummary(id, { notes });
  if (!s) return null;
  const today = new Date().toISOString().slice(0, 10);
  const set = new Set((cats || []).filter((c) => CATS[c]));
  if (!set.size) Object.keys(CATS).forEach((c) => set.add(c));
  return {
    ...s, today,
    open: s.deadlines.filter((d) => !d.done).sort((a, b) => a.date.localeCompare(b.date)),
    recent: [...s.docs].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 8),
    excerpts: s.excerpts.filter((e) => set.has(e.color)),
    cats: [...set],
    decisions: store.listDecisions({ collection: id }),
  };
}
const dline = (d, today) => `${pt(d.date)}  ·  ${d.title} (${d.kind}${d.docTitle ? ` · ${d.docTitle}` : ''})${d.date < today ? '  — EM ATRASO' : ''}`;
const tline = (t) => `${pt(t.date)}  ·  ${t.kind}: ${t.title}${t.detail ? ` (${t.detail})` : ''}`;
const dmeta = (d) => [d.nature, d.tribunal, d.date && pt(d.date)].filter(Boolean).join(' · ');
const byCat = (p) => Object.keys(CATS).filter((c) => p.cats.includes(c)).map((c) => [c, p.excerpts.filter((e) => e.color === c)]).filter(([, xs]) => xs.length);

export function prepPdf(p) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56, bufferPages: true, info: { Title: `Audiência: ${p.collection.name}`, Author: 'JurisIndex' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    const h1 = (t) => { doc.moveDown(0.9).font('Helvetica-Bold').fontSize(14).fillColor('#22324d').text(t).moveDown(0.3).fillColor('#000'); };
    const para = (t, o = {}) => doc.font(o.bold ? 'Helvetica-Bold' : o.italic ? 'Helvetica-Oblique' : 'Helvetica').fontSize(o.size || 10.5).fillColor(o.color || '#000').text(t, o.opts);
    const none = (t) => para(t, { italic: true, color: '#555' });

    doc.font('Helvetica-Bold').fontSize(22).fillColor('#22324d').text(`Audiência: ${p.collection.name}`);
    if (p.collection.description) para(p.collection.description, { size: 11, color: '#333' });
    para(`Preparada em ${pt(p.today)} · ${p.docs.length} documento(s)`, { color: '#555', size: 10 });

    h1('Prazos por cumprir');
    if (!p.open.length) none('Sem prazos por cumprir.');
    for (const d of p.open) para(dline(d, p.today), { bold: d.date < p.today, color: d.date < p.today ? '#9b1c1c' : '#000' });

    h1('Cronologia do processo');
    if (!p.timeline.length) none('Nenhum documento ou prazo com data.');
    for (const t of p.timeline) { const late = t.date < p.today && t.detail === 'por cumprir'; para(tline(t), { bold: late, color: late ? '#9b1c1c' : '#000' }); }
    if (p.undated) para(`${p.undated} documento(s) sem data não aparecem na cronologia.`, { italic: true, color: '#555', size: 9.5 });

    h1('Documentos mais recentes');
    if (!p.recent.length) none('A coleção não tem documentos.');
    p.recent.forEach((d, i) => { para(`${i + 1}. ${d.title}`, { bold: true }); para(dmeta(d) || 'Sem mais dados.', { size: 9.5, color: '#444', opts: { indent: 14 } }); });

    h1('Passagens marcadas');
    const groups = byCat(p);
    if (!groups.length) none('Sem passagens nas categorias escolhidas.');
    for (const [c, xs] of groups) {
      doc.moveDown(0.3); para(CATS[c], { bold: true, color: '#' + CAT_RGB[c], size: 11.5 });
      for (const e of xs) {
        para(`«${e.quote}»`, { italic: true, opts: { indent: 8 } });
        para(`${e.doc}${e.page ? `, pág. ${e.page}` : ''}${e.note ? ` — ${e.note}` : ''}`, { size: 9.5, color: '#444', opts: { indent: 14 } });
        doc.moveDown(0.3);
      }
    }

    if (p.decisions.length) {
      h1('Decisões');
      for (const d of p.decisions) {
        para(`${d.title}${d.tribunal ? ` · ${d.tribunal}` : ''}${d.date ? ` · ${pt(d.date)}` : ''}`, { bold: true });
        para(`${d.outcome ? d.outcome + '. ' : ''}${d.question || ''}`, { size: 10, opts: { indent: 14 } });
        doc.moveDown(0.2);
      }
    }
    if (p.cited.length) { h1('Normas mais citadas'); para(p.cited.slice(0, 12).map((c) => `${c.label} (${c.n})`).join(' · ')); }
    if (p.includeNotes) { h1('Notas privadas'); if (!p.notes.length) none('Sem notas.'); for (const n of p.notes) para(`${n.doc}${n.page ? `, pág. ${n.page}` : ''}: ${n.text}`); }

    doc.moveDown(1.2); para(NOTE, { italic: true, color: '#555', size: 9 });
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(9).fillColor('#777').text(`Página ${i + 1} de ${range.count}`, 56, doc.page.height - 40, { align: 'center', width: doc.page.width - 112, lineBreak: false });
    }
    doc.end();
  });
}

const run = (text, o = {}) => new TextRun({ text, font: 'Calibri', size: o.size || 22, bold: o.bold, italics: o.italics, color: o.color });
const para = (text, o = {}) => new Paragraph({ children: [run(text, o)], spacing: { after: o.after ?? 100 }, indent: o.indent ? { left: o.indent } : undefined });
const head = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text, font: 'Calibri', bold: true, size: 28, color: '22324D' })], spacing: { before: 320, after: 120 } });

export async function prepDocx(p) {
  const none = (t) => para(t, { italics: true });
  const kids = [
    new Paragraph({ children: [new TextRun({ text: `Audiência: ${p.collection.name}`, font: 'Calibri', bold: true, size: 44, color: '22324D' })], spacing: { after: 80 } }),
    ...(p.collection.description ? [para(p.collection.description, { size: 24 })] : []),
    para(`Preparada em ${pt(p.today)} · ${p.docs.length} documento(s)`, { color: '555555', size: 20 }),
    head('Prazos por cumprir'),
    ...(p.open.length ? p.open.map((d) => para(dline(d, p.today), { bold: d.date < p.today, color: d.date < p.today ? '9B1C1C' : undefined })) : [none('Sem prazos por cumprir.')]),
    head('Cronologia do processo'),
    ...(p.timeline.length ? p.timeline.map((t) => { const late = t.date < p.today && t.detail === 'por cumprir'; return para(tline(t), { color: late ? '9B1C1C' : undefined, bold: late }); }) : [none('Nenhum documento ou prazo com data.')]),
    ...(p.undated ? [para(`${p.undated} documento(s) sem data não aparecem na cronologia.`, { italics: true, color: '555555', size: 19 })] : []),
    head('Documentos mais recentes'),
    ...(p.recent.length ? p.recent.flatMap((d, i) => [para(`${i + 1}. ${d.title}`, { bold: true, after: 20 }), para(dmeta(d) || 'Sem mais dados.', { size: 20, color: '444444', indent: 280 })]) : [none('A coleção não tem documentos.')]),
    head('Passagens marcadas'),
    ...(byCat(p).length ? byCat(p).flatMap(([c, xs]) => [para(CATS[c], { bold: true, color: CAT_RGB[c].toUpperCase(), size: 24, after: 60 }),
      ...xs.flatMap((e) => [para(`«${e.quote}»`, { italics: true, after: 40, indent: 140 }), para(`${e.doc}${e.page ? `, pág. ${e.page}` : ''}${e.note ? ` — ${e.note}` : ''}`, { size: 20, color: '444444', indent: 280, after: 160 })])]) : [none('Sem passagens nas categorias escolhidas.')]),
    ...(p.decisions.length ? [head('Decisões'), ...p.decisions.flatMap((d) => [para(`${d.title}${d.tribunal ? ` · ${d.tribunal}` : ''}${d.date ? ` · ${pt(d.date)}` : ''}`, { bold: true, after: 20 }), para(`${d.outcome ? d.outcome + '. ' : ''}${d.question || ''}`, { size: 20, indent: 280 })])] : []),
    ...(p.cited.length ? [head('Normas mais citadas'), para(p.cited.slice(0, 12).map((c) => `${c.label} (${c.n})`).join(' · '))] : []),
    ...(p.includeNotes ? [head('Notas privadas'), ...(p.notes.length ? p.notes.map((n) => para(`${n.doc}${n.page ? `, pág. ${n.page}` : ''}: ${n.text}`)) : [none('Sem notas.')])] : []),
    para(NOTE, { italics: true, color: '555555', size: 18, after: 0 }),
  ];
  const footer = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES], font: 'Calibri', size: 18, color: '777777' })] })] });
  return Packer.toBuffer(new Document({ creator: 'JurisIndex', title: `Audiência: ${p.collection.name}`, sections: [{ footers: { default: footer }, children: kids }] }));
}
