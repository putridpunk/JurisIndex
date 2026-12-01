/** Cria uma cópia do PDF com os realces e os comentários do utilizador (o original nunca é alterado). */
import { PDFDocument, PDFName, PDFString, rgb } from 'pdf-lib';

const COLORS = { amarelo: rgb(1, 0.84, 0), verde: rgb(0.24, 0.78, 0.35), azul: rgb(0.24, 0.55, 1), rosa: rgb(1, 0.35, 0.63) };

/** Zonas em fração (0 a 1) da página, com a origem no canto superior esquerdo → coordenadas do PDF. */
export function toPdfRect([x, y, w, h], width, height) {
  return { x: x * width, y: height - (y + h) * height, width: w * width, height: h * height };
}

export async function annotatePdf(buffer, annotations) {
  const pdf = await PDFDocument.load(buffer, { ignoreEncryption: false, updateMetadata: false });
  const pages = pdf.getPages();
  let marks = 0, notes = 0;
  for (const a of annotations) {
    const page = pages[a.page - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const rects = (a.rects || []).map((r) => toPdfRect(r, width, height));
    for (const r of rects) {
      page.drawRectangle({ ...r, color: COLORS[a.color] || COLORS.amarelo, opacity: 0.4, borderWidth: 0 });
      marks++;
    }
    const text = [a.quote && a.kind === 'excerpt' && !a.note ? '' : a.quote, a.note].filter(Boolean).join('\n');
    if (a.note || (a.kind === 'note' && a.quote)) {
      const at = rects[0] ?? { x: 20, y: height - 40, width: 18, height: 18 };
      const ref = pdf.context.register(pdf.context.obj({
        Type: 'Annot', Subtype: 'Text', Rect: [at.x, at.y + at.height - 18, at.x + 18, at.y + at.height], Contents: PDFString.of(text.slice(0, 2000)),
        Name: 'Comment', C: [1, 0.84, 0], F: 4,
      }));
      const annots = page.node.Annots() ?? pdf.context.obj([]);
      annots.push(ref);
      page.node.set(PDFName.of('Annots'), annots);
      notes++;
    }
  }
  return { bytes: await pdf.save(), marks, notes };
}
