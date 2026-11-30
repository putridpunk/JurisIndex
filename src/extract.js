import fs from 'node:fs/promises';
import mammoth from 'mammoth';
import JSZip from 'jszip';
import WordExtractor from 'word-extractor';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

export const TYPES = {
  pdf: { mime: 'application/pdf', label: 'PDF' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word' },
  doc: { mime: 'application/msword', label: 'Word 97-2003' },
  txt: { mime: 'text/plain; charset=utf-8', label: 'Texto' },
};
export const MAX_CONTENT_CHARS = 8_000_000;

export class FileError extends Error {}

/** Valida a extensão e os "magic bytes" — não confia apenas no nome do ficheiro. */
export async function validateFile(filePath, originalName) {
  const ext = (originalName.split('.').pop() || '').toLowerCase();
  if (!TYPES[ext]) throw new FileError(`Formato ".${ext}" não suportado. Use PDF, DOCX, DOC ou TXT.`);
  const fh = await fs.open(filePath, 'r');
  let head;
  try {
    head = Buffer.alloc(8192);
    const { bytesRead } = await fh.read(head, 0, 8192, 0);
    head = head.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
  if (!head.length) throw new FileError('O ficheiro está vazio.');
  const bad = () => new FileError(`O conteúdo do ficheiro não corresponde ao formato .${ext} (ficheiro corrompido ou renomeado).`);
  if (ext === 'pdf' && !head.subarray(0, 1024).includes('%PDF-')) throw bad();
  if (ext === 'doc' && !head.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) throw bad();
  if (ext === 'docx') {
    if (!head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) throw bad();
    try {
      const zip = await JSZip.loadAsync(await fs.readFile(filePath));
      if (!zip.file('word/document.xml')) throw bad();
    } catch (e) {
      if (e instanceof FileError) throw e;
      throw bad();
    }
  }
  if (ext === 'txt' && head.includes(0)) throw bad();
  return { ext, mime: TYPES[ext].mime };
}

const cleanText = (t) =>
  String(t ?? '')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/[ ]*\n[ ]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_CONTENT_CHARS);

export function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

async function parsePdf(filePath) {
  const task = getDocument({
    data: new Uint8Array(await fs.readFile(filePath)),
    useSystemFonts: false, disableFontFace: true, isEvalSupported: false, verbosity: 0,
  });
  const pdf = await task.promise;
  try {
    const parts = [];
    let chars = 0;
    for (let i = 1; i <= pdf.numPages && chars < MAX_CONTENT_CHARS; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let t = '';
      for (const it of tc.items) t += it.str + (it.hasEOL ? '\n' : ' ');
      parts.push(t);
      chars += t.length;
      page.cleanup();
    }
    const meta = await pdf.getMetadata().catch(() => null);
    return { text: parts.join('\n\n'), info: meta?.info || {}, pages: pdf.numPages };
  } finally {
    await task.destroy();
  }
}

function pdfDate(s) {
  const m = /D:(\d{4})(\d{2})?(\d{2})?/.exec(s || '');
  return m ? [m[1], m[2], m[3]].filter(Boolean).join('-') : '';
}

/** Extrai texto integral + metadados incorporados. Nunca lança por falta de texto (devolve avisos). */
export async function extractText(filePath, ext) {
  const warnings = [];
  const info = {};
  let text = '';
  try {
    if (ext === 'pdf') {
      const data = await parsePdf(filePath);
      text = data.text;
      info.title = data.info.Title;
      info.author = data.info.Author;
      info.created = pdfDate(data.info.CreationDate);
      info.pages = data.pages;
    } else if (ext === 'docx') {
      text = (await mammoth.extractRawText({ path: filePath })).value;
      try {
        const zip = await JSZip.loadAsync(await fs.readFile(filePath));
        const core = await zip.file('docProps/core.xml')?.async('string');
        if (core) {
          const g = (tag) => new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(core)?.[1]?.trim();
          info.title = g('dc:title');
          info.author = g('dc:creator');
          info.created = (g('dcterms:created') || '').slice(0, 10);
        }
      } catch {}
    } else if (ext === 'doc') {
      const d = await new WordExtractor().extract(filePath);
      text = d.getBody();
    } else {
      text = decodeText(await fs.readFile(filePath));
    }
  } catch (e) {
    throw new FileError(`Não foi possível ler o ficheiro (${e.message || 'formato inválido'}). Pode estar corrompido ou protegido por palavra-passe.`);
  }
  text = cleanText(text);
  if (text.length < 20) {
    warnings.push(
      ext === 'pdf'
        ? 'Não foi encontrado texto neste PDF (possivelmente digitalizado). O documento será guardado, mas a pesquisa por conteúdo não o encontrará.'
        : 'Não foi encontrado texto no documento; a pesquisa por conteúdo não o encontrará.',
    );
  }
  return { text, info, warnings };
}

/** HTML seguro para pré-visualização de DOCX. */
export async function docxToHtml(filePath) {
  const r = await mammoth.convertToHtml({ path: filePath });
  return r.value;
}
