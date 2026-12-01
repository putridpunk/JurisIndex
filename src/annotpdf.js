/** Cria uma cópia do PDF com os realces e os comentários do utilizador (o original nunca é alterado). */
import { PDFDocument, PDFName, PDFString, rgb, LineCapStyle } from 'pdf-lib';

const COLORS = { amarelo: rgb(1, 0.84, 0), verde: rgb(0.24, 0.78, 0.35), azul: rgb(0.24, 0.55, 1), rosa: rgb(1, 0.35, 0.63) };

const PEN = { preto: rgb(0.1, 0.1, 0.1), vermelho: rgb(0.85, 0.1, 0.1), azul: rgb(0.1, 0.35, 0.85), verde: rgb(0.1, 0.6, 0.25), amarelo: rgb(1, 0.84, 0) };
const PEN_WIDTH = { fina: 0.0025, media: 0.005, grossa: 0.011 }; // fração da largura da página (igual ao visualizador)

/** Zonas em fração (0 a 1) da página, com a origem no canto superior esquerdo → coordenadas do PDF. */
export function toPdfRect([x, y, w, h], width, height) {
  return { x: x * width, y: height - (y + h) * height, width: w * width, height: h * height };
}

export async function annotatePdf(buffer, annotations, drawings = []) {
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
  let strokes = 0;
  for (const d of drawings) {
    const page = pages[d.page - 1];
    if (!page || d.points.length < 2) continue;
    const { width, height } = page.getSize();
    const thickness = PEN_WIDTH[d.width] * width;
    for (let i = 1; i < d.points.length; i++) {
      const [x0, y0] = d.points[i - 1], [x1, y1] = d.points[i];
      page.drawLine({ start: { x: x0 * width, y: height - y0 * height }, end: { x: x1 * width, y: height - y1 * height },
        thickness, color: PEN[d.color] || PEN.preto, opacity: d.color === 'amarelo' ? 0.5 : 1, lineCap: LineCapStyle.Round });
    }
    strokes++;
  }
  return { bytes: await pdf.save(), marks, notes, strokes };
}
