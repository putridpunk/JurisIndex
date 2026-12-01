/** Cria uma cópia do PDF com os realces e os comentários do utilizador (o original nunca é alterado). */
import { PDFDocument, PDFName, PDFString, StandardFonts, rgb, LineCapStyle } from 'pdf-lib';

const COLORS = { amarelo: rgb(1, 0.84, 0), verde: rgb(0.24, 0.78, 0.35), azul: rgb(0.24, 0.55, 1), rosa: rgb(1, 0.35, 0.63) };
/** Categoria de cada cor de realce (igual à da aplicação). */
export const CATEGORIAS = { amarelo: 'Facto', verde: 'Direito', azul: 'Citação', rosa: 'A contestar' };
const catOf = (c) => (CATEGORIAS[c] ? c : 'amarelo');

const PEN = { preto: rgb(0.1, 0.1, 0.1), vermelho: rgb(0.85, 0.1, 0.1), azul: rgb(0.1, 0.35, 0.85), verde: rgb(0.1, 0.6, 0.25), amarelo: rgb(1, 0.84, 0) };
const PEN_WIDTH = { fina: 0.0025, media: 0.005, grossa: 0.011 }; // fração da largura da página (igual ao visualizador)

/** Zonas em fração (0 a 1) da página, com a origem no canto superior esquerdo → coordenadas do PDF. */
export function toPdfRect([x, y, w, h], width, height) {
  return { x: x * width, y: height - (y + h) * height, width: w * width, height: h * height };
}

/** Quebra o texto em linhas que cabem na largura dada (a fonte padrão do PDF só tem caracteres latinos). */
export function wrapLines(text, font, size, maxWidth) {
  const out = [];
  for (const para of String(text).replace(/[^\n\x20-\x7e -ÿ]/g, ' ').split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + ' ' + w : w;
      if (font.widthOfTextAtSize(t, size) <= maxWidth || !line) line = t; else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

/**
 * @param legend  acrescenta no fim uma página com a legenda das categorias e as passagens de cada uma (por omissão, sim)
 */
export async function annotatePdf(buffer, annotations, drawings = [], { legend = true } = {}) {
  const pdf = await PDFDocument.load(buffer, { ignoreEncryption: false, updateMetadata: false });
  const pages = pdf.getPages();
  const used = new Map(); // categoria → passagens
  let marks = 0, notes = 0;
  for (const a of annotations) {
    const page = pages[a.page - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    const rects = (a.rects || []).map((r) => toPdfRect(r, width, height));
    const cat = catOf(a.color);
    for (const r of rects) {
      page.drawRectangle({ ...r, color: COLORS[cat], opacity: 0.4, borderWidth: 0 });
      marks++;
    }
    if (rects.length && a.kind === 'excerpt') {
      // marca na margem direita, na cor da categoria, para se ver de relance onde há realces de cada tipo
      page.drawRectangle({ x: width - 9, y: rects[0].y, width: 5, height: Math.max(6, rects[0].height), color: COLORS[cat], borderWidth: 0 });
      (used.get(cat) ?? used.set(cat, []).get(cat)).push({ page: a.page, quote: a.quote, note: a.note });
    }
    const text = [rects.length ? `[${CATEGORIAS[cat]}]` : '', a.quote && a.kind === 'excerpt' && !a.note ? '' : a.quote, a.note].filter(Boolean).join('\n');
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
  if (legend && used.size) await legendPages(pdf, used);
  return { bytes: await pdf.save(), marks, notes, strokes, categories: [...used.keys()] };
}

/** Página(s) final(is): cada categoria com a sua cor e as passagens realçadas, com a página. */
async function legendPages(pdf, used) {
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const first = pdf.getPage(0).getSize();
  const W = first.width, H = first.height, M = 48, maxW = W - 2 * M;
  let page = pdf.addPage([W, H]), y = H - M;
  const room = (n) => { if (y - n < M) { page = pdf.addPage([W, H]); y = H - M; } };
  page.drawText('Legenda dos realces', { x: M, y: y - 16, size: 16, font: bold, color: rgb(0.13, 0.2, 0.3) });
  y -= 34;
  for (const cat of Object.keys(CATEGORIAS)) {
    const list = used.get(cat);
    if (!list) continue;
    room(40);
    page.drawRectangle({ x: M, y: y - 12, width: 14, height: 12, color: COLORS[cat], borderWidth: 0 });
    page.drawText(`${CATEGORIAS[cat]} (${list.length})`, { x: M + 22, y: y - 11, size: 12, font: bold });
    y -= 22;
    for (const e of list) {
      const lines = wrapLines(`${e.quote}${e.note ? ' — ' + e.note : ''}`, font, 9.5, maxW - 60);
      room(Math.min(lines.length, 3) * 12 + 8);
      page.drawText(`p. ${e.page}`, { x: M + 8, y: y - 9, size: 9, font: bold, color: rgb(0.3, 0.3, 0.3) });
      for (const l of lines.slice(0, 6)) { page.drawText(l, { x: M + 52, y: y - 9, size: 9.5, font }); y -= 12; if (y - 12 < M) { page = pdf.addPage([W, H]); y = H - M; } }
      y -= 6;
    }
    y -= 8;
  }
}
