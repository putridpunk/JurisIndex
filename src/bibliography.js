import { Document, Packer, Paragraph, TextRun, AlignmentType } from 'docx';
import { cite, STYLES } from '../public/cite.js';
import { norm } from './util.js';

const sortKey = (d) => norm((d.authors[0] || d.author || '').split(',')[0].trim().split(/\s+/).at(-1) + ' ' + d.title);

/** Lista de referências ordenada alfabeticamente (autor, depois título), no estilo pedido. */
export function bibliographyEntries(docs, style) {
  if (!STYLES[style]) style = 'np405';
  return [...docs].sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'pt')).map((d) => cite(d, style));
}

export async function bibliographyDocx(entries, title) {
  const doc = new Document({
    creator: 'JurisIndex',
    title,
    sections: [{
      children: [
        new Paragraph({ children: [new TextRun({ text: title, bold: true, size: 32, font: 'Georgia' })], spacing: { after: 300 } }),
        ...entries.map((e) => new Paragraph({
          children: [new TextRun({ text: e, size: 24, font: 'Georgia' })],
          indent: { left: 567, hanging: 567 },
          alignment: AlignmentType.LEFT,
          spacing: { after: 160, line: 300 },
        })),
      ],
    }],
  });
  return Packer.toBuffer(doc);
}
