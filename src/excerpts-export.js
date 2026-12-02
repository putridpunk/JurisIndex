/** Excertos guardados, separados por categoria, num ficheiro Word: um rascunho de peça com as passagens e a citação já formatada. */
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Footer, PageNumber } from 'docx';
import { cite, STYLES } from '../public/cite.js';
import { pt } from './summary.js';

export const CATS = { amarelo: 'Factos', verde: 'Direito', azul: 'Citações', rosa: 'A contestar' };
const RGB = { amarelo: '8A6D00', verde: '1F7A3A', azul: '1F5FAE', rosa: 'A8265F' };
const NOTE = 'Rascunho gerado pelo JurisIndex a partir dos excertos guardados. Confirme sempre as passagens e as citações nos documentos originais.';

const asDoc = (x) => ({ title: x.title, authors: String(x.author || '').split(';').map((a) => a.trim()).filter(Boolean), nature: x.nature, date: x.date, source: x.source });
const run = (text, o = {}) => new TextRun({ text, font: 'Calibri', size: o.size || 22, bold: o.bold, italics: o.italics, color: o.color });
const para = (children, o = {}) => new Paragraph({ children: [].concat(children), spacing: { after: o.after ?? 100 }, indent: o.indent ? { left: o.indent } : undefined, alignment: o.align });

/** Agrupa os excertos por categoria (sem cor guardada, o realce é «Factos»), na ordem das categorias. */
export function groupExcerpts(list) {
  return Object.keys(CATS).map((c) => [c, list.filter((x) => (x.color || 'amarelo') === c)]).filter(([, xs]) => xs.length);
}

/**
 * @param list excertos (de `listExcerpts`)
 * @param opts { style: 'np405' | 'apa' | 'oscola', title, byCategory: true }
 */
export async function excerptsDocx(list, { style = 'np405', title = 'Excertos guardados', byCategory = true } = {}) {
  if (!STYLES[style]) style = 'np405';
  const today = new Date().toISOString().slice(0, 10);
  const one = (x, n) => [
    para([run(`${n}. `, { bold: true }), run(`«${x.quote}»`, { italics: true }), ...(x.page ? [run(` (p. ${x.page})`)] : [])], { after: 40, indent: 140 }),
    para(run(cite(asDoc(x), style), { size: 20, color: '444444' }), { after: x.note ? 40 : 180, indent: 280 }),
    ...(x.note ? [para([run('Comentário: ', { bold: true, size: 20 }), run(x.note, { size: 20 })], { after: 180, indent: 280 })] : []),
  ];
  const groups = byCategory ? groupExcerpts(list) : [['', list]];
  const kids = [
    new Paragraph({ children: [new TextRun({ text: title, font: 'Calibri', bold: true, size: 44, color: '22324D' })], spacing: { after: 80 } }),
    para(run(`${list.length} excerto(s) · citações no estilo ${STYLES[style]} · ${pt(today)}`, { size: 20, color: '555555' }), { after: 200 }),
  ];
  let n = 0;
  for (const [c, xs] of groups) {
    if (c) kids.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: `${CATS[c]} (${xs.length})`, font: 'Calibri', bold: true, size: 28, color: RGB[c] })], spacing: { before: 320, after: 120 } }));
    for (const x of xs) kids.push(...one(x, ++n));
  }
  if (!list.length) kids.push(para(run('Não há excertos para exportar.', { italics: true })));
  kids.push(para(run(NOTE, { italics: true, size: 18, color: '555555' }), { after: 0 }));
  const footer = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES], font: 'Calibri', size: 18, color: '777777' })] })] });
  return Packer.toBuffer(new Document({ creator: 'JurisIndex', title, sections: [{ footers: { default: footer }, children: kids }] }));
}

/* ---------- as notas e os excertos de um só documento, pela ordem do texto ---------- */
const squash = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
/** Parágrafo (a partir de 1) onde está o início de um excerto, ou 0 se não se encontrar. */
export function paragraphNumber(paragraphs, quote) {
  const q = squash(quote).slice(0, 80);
  return q ? paragraphs.findIndex((p) => p.includes(q)) + 1 : 0;
}

/**
 * @param doc ficha do documento  @param anns anotações (`listAnnotations`)  @param paragraphs texto em parágrafos (documentos sem páginas)
 * Ordena por página e, dentro dela, por parágrafo; cada excerto leva a categoria, o local, o texto e o comentário.
 */
export async function documentNotesDocx(doc, anns, paragraphs, { style = 'np405' } = {}) {
  if (!STYLES[style]) style = 'np405';
  const today = new Date().toISOString().slice(0, 10);
  const items = anns.map((a) => ({ ...a, para: doc.paged ? 0 : paragraphNumber(paragraphs, a.quote) }))
    .sort((a, b) => (a.page - b.page) || (a.para - b.para) || (a.id - b.id));
  const where = (a) => [a.page ? `p. ${a.page}` : '', a.para ? `parágrafo ${a.para}` : ''].filter(Boolean).join(', ');
  const kids = [
    new Paragraph({ children: [new TextRun({ text: 'Notas e excertos', font: 'Calibri', bold: true, size: 40, color: '22324D' })], spacing: { after: 60 } }),
    para(run(cite(asDoc(doc), style), { size: 22 }), { after: 60 }),
    para(run(`${items.length} nota(s) e excerto(s) · estilo ${STYLES[style]} · ${pt(today)}`, { size: 20, color: '555555' }), { after: 220 }),
  ];
  for (const a of items) {
    const cat = a.kind === 'excerpt' ? CATS[a.color || 'amarelo'] : 'Nota';
    kids.push(para([run(cat, { bold: true, color: RGB[a.color || 'amarelo'] && a.kind === 'excerpt' ? RGB[a.color || 'amarelo'] : '444444', size: 21 }), ...(where(a) ? [run(` · ${where(a)}`, { size: 20, color: '555555' })] : [])], { after: 40 }));
    if (a.kind === 'excerpt') kids.push(para(run(`«${a.quote}»`, { italics: true }), { after: 40, indent: 280 }));
    if (a.note) kids.push(para([run(a.kind === 'excerpt' ? 'Comentário: ' : '', { bold: true, size: 21 }), run(a.note, { size: 21 })], { after: 180, indent: 280 }));
    else kids.push(para(run(''), { after: 120 }));
  }
  if (!items.length) kids.push(para(run('Este documento ainda não tem notas nem excertos.', { italics: true })));
  kids.push(para(run(NOTE, { italics: true, size: 18, color: '555555' }), { after: 0 }));
  const footer = new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: ['Página ', PageNumber.CURRENT, ' de ', PageNumber.TOTAL_PAGES], font: 'Calibri', size: 18, color: '777777' })] })] });
  return Packer.toBuffer(new Document({ creator: 'JurisIndex', title: `Notas: ${doc.title}`, sections: [{ footers: { default: footer }, children: kids }] }));
}
