import { layoutText } from './layout.js';
import fs from 'node:fs/promises';
import mammoth from 'mammoth';
import JSZip from 'jszip';
import yauzl from 'yauzl';
import WordExtractor from 'word-extractor';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { chunkPlain } from './util.js';
import { htmlToText, rtfToText, parseEml } from './textconv.js';
import { parseMsg } from './msg.js';

export const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'bmp'];
const IMG_MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', bmp: 'image/bmp' };
export const TYPES = {
  pdf: { mime: 'application/pdf', label: 'PDF' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', label: 'Word' },
  doc: { mime: 'application/msword', label: 'Word 97-2003' },
  txt: { mime: 'text/plain; charset=utf-8', label: 'Texto' },
  rtf: { mime: 'application/rtf', label: 'RTF' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', label: 'OpenDocument' },
  html: { mime: 'text/html; charset=utf-8', label: 'Página web' },
  htm: { mime: 'text/html; charset=utf-8', label: 'Página web' },
  eml: { mime: 'message/rfc822', label: 'E-mail' },
  msg: { mime: 'application/vnd.ms-outlook', label: 'E-mail do Outlook' },
  ...Object.fromEntries(IMAGE_EXTS.map((e) => [e, { mime: IMG_MIME[e], label: 'Imagem' }])),
};
export const SUPPORTED_LIST = 'PDF, Word (DOCX/DOC), TXT, RTF, ODT, HTML, e-mail (EML ou MSG) ou imagem (JPG, PNG, WEBP, BMP)';

export const MAX_CONTENT_CHARS = 8_000_000;
export const MAX_PDF_PAGES = 3000;            // páginas indexadas por PDF (o resto é ignorado com aviso)
export const MAX_ZIP_FILE_BYTES = 250 * 1024 * 1024;
export const MAX_UNZIPPED_BYTES = 1.5 * 1024 ** 3; // proteção contra "zip bombs"
export const MAX_TXT_BYTES = 40 * 1024 * 1024;

export class FileError extends Error {}

/** Lê a lista de entradas de um zip sem descomprimir (para validar e limitar o tamanho). */
function zipEntries(filePath) {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true, autoClose: true }, (err, zip) => {
      if (err) return reject(new FileError('O ficheiro está corrompido.'));
      const names = new Set();
      let total = 0;
      zip.on('entry', (e) => {
        names.add(e.fileName);
        total += e.uncompressedSize;
        if (total > MAX_UNZIPPED_BYTES) { zip.close(); return reject(new FileError('O conteúdo do ficheiro é demasiado grande para ser processado.')); }
        zip.readEntry();
      });
      zip.on('end', () => resolve({ names, total }));
      zip.on('error', () => reject(new FileError('O ficheiro está corrompido.')));
      zip.readEntry();
    });
  });
}

/** Valida a extensão e os "magic bytes" — não confia apenas no nome do ficheiro. */
export async function validateFile(filePath, originalName) {
  const ext = (originalName.split('.').pop() || '').toLowerCase();
  if (!TYPES[ext]) throw new FileError(`Formato ".${ext}" não suportado. Use ${SUPPORTED_LIST}.`);
  const fh = await fs.open(filePath, 'r');
  let head, size;
  try {
    size = (await fh.stat()).size;
    head = Buffer.alloc(8192);
    const { bytesRead } = await fh.read(head, 0, 8192, 0);
    head = head.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
  if (!head.length) throw new FileError('O ficheiro está vazio.');
  const bad = () => new FileError(`O conteúdo do ficheiro não corresponde ao formato .${ext} (ficheiro corrompido ou renomeado).`);
  const starts = (...bytes) => head.subarray(0, bytes.length).equals(Buffer.from(bytes));
  if (ext === 'pdf' && !head.subarray(0, 1024).includes('%PDF-')) throw bad();
  if ((ext === 'doc' || ext === 'msg') && !starts(0xd0, 0xcf, 0x11, 0xe0)) throw bad();
  if (ext === 'docx' || ext === 'odt') {
    if (!starts(0x50, 0x4b, 0x03, 0x04)) throw bad();
    if (size > MAX_ZIP_FILE_BYTES) throw new FileError('O ficheiro é demasiado grande (máximo 250 MB para este formato).');
    const { names } = await zipEntries(filePath);
    if (!names.has(ext === 'docx' ? 'word/document.xml' : 'content.xml')) throw bad();
  }
  if (ext === 'rtf' && !head.subarray(0, 5).equals(Buffer.from('{\\rtf'))) throw bad();
  if ((ext === 'png' && !starts(0x89, 0x50, 0x4e, 0x47)) || ((ext === 'jpg' || ext === 'jpeg') && !starts(0xff, 0xd8, 0xff)) ||
      (ext === 'bmp' && !starts(0x42, 0x4d)) || (ext === 'webp' && !(head.subarray(0, 4).toString() === 'RIFF' && head.subarray(8, 12).toString() === 'WEBP'))) throw bad();
  if (['txt', 'html', 'htm', 'eml'].includes(ext) && head.includes(0)) throw bad();
  if ((ext === 'html' || ext === 'htm') && !head.toString('latin1').includes('<')) throw bad();
  if (ext === 'eml' && !/^(received|from|subject|date|mime-version|return-path|message-id|to):/im.test(head.toString('latin1'))) throw bad();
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

async function parsePdf(filePath, onProgress) {
  const task = getDocument({
    data: new Uint8Array(await fs.readFile(filePath)),
    useSystemFonts: false, disableFontFace: true, isEvalSupported: false, verbosity: 0,
  });
  const pdf = await task.promise;
  try {
    const pages = [];
    let chars = 0;
    const last = Math.min(pdf.numPages, MAX_PDF_PAGES);
    for (let i = 1; i <= last; i++) {
      let t = '';
      if (chars < MAX_CONTENT_CHARS) {
        const page = await pdf.getPage(i);
        const tc = await page.getTextContent();
        let laid = null;
        try { laid = layoutText(tc.items, page.view); } catch { /* usa a ordem original */ }
        if (laid !== null && laid.trim()) t = laid;
        else for (const it of tc.items) t += it.str + (it.hasEOL ? '\n' : ' ');
        page.cleanup();
        t = cleanText(t);
        chars += t.length;
      }
      pages.push(t);
      onProgress?.({ done: i, total: last });
    }
    const meta = await pdf.getMetadata().catch(() => null);
    return { pages, info: meta?.info || {}, numPages: pdf.numPages, truncated: pdf.numPages > last };
  } finally {
    await task.destroy();
  }
}

function pdfDate(s) {
  const m = /D:(\d{4})(\d{2})?(\d{2})?/.exec(s || '');
  return m ? [m[1], m[2], m[3]].filter(Boolean).join('-') : '';
}

async function readTextFile(filePath, warnings) {
  const fh = await fs.open(filePath, 'r');
  try {
    const { size } = await fh.stat();
    const n = Math.min(size, MAX_TXT_BYTES);
    const buf = Buffer.alloc(n);
    await fh.read(buf, 0, n, 0);
    if (size > MAX_TXT_BYTES) warnings.push('O ficheiro de texto é muito grande: só os primeiros 40 MB foram indexados.');
    return decodeText(buf);
  } finally {
    await fh.close();
  }
}

/**
 * Extrai o texto (por página nos PDF, em blocos nos restantes formatos) e os metadados incorporados.
 * Nunca lança por falta de texto: devolve avisos e `needsOcr`.
 */
export async function extractText(filePath, ext, onProgress) {
  const warnings = [];
  const info = {};
  let pages = [];
  let paged = false;
  let ocrOnly = false;
  let attachments = [];
  try {
    if (ext === 'pdf') {
      const data = await parsePdf(filePath, onProgress);
      pages = data.pages;
      paged = true;
      info.title = data.info.Title;
      info.savedBy = data.info.Author; // quem guardou o ficheiro: só é o autor se o nome também estiver no texto
      info.fileCreated = pdfDate(data.info.CreationDate);
      info.pages = data.numPages;
      if (data.truncated) warnings.push(`Este PDF tem ${data.numPages} páginas; só as primeiras ${MAX_PDF_PAGES} foram indexadas.`);
    } else if (IMAGE_EXTS.includes(ext)) {
      pages = [''];
      ocrOnly = true;
      info.pages = 1;
    } else {
      let text = '';
      if (ext === 'docx') {
        text = (await mammoth.extractRawText({ path: filePath })).value;
        try {
          const zip = await JSZip.loadAsync(await fs.readFile(filePath));
          const core = await zip.file('docProps/core.xml')?.async('string');
          if (core) {
            const g = (tag) => new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(core)?.[1]?.trim();
            info.title = g('dc:title');
            info.savedBy = g('dc:creator');
            info.fileCreated = (g('dcterms:created') || '').slice(0, 10);
          }
        } catch {}
      } else if (ext === 'odt') {
        const zip = await JSZip.loadAsync(await fs.readFile(filePath));
        const xml = (await zip.file('content.xml')?.async('string')) || '';
        text = xml.replace(/<\/text:(p|h)>/g, '\n').replace(/<text:(tab|s)\/?>/g, ' ').replace(/<[^>]+>/g, '')
          .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
        const meta = (await zip.file('meta.xml')?.async('string')) || '';
        const g = (tag) => new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(meta)?.[1]?.trim();
        info.title = g('dc:title');
        info.savedBy = g('dc:creator') || g('meta:initial-creator');
        info.fileCreated = (g('meta:creation-date') || '').slice(0, 10);
      } else if (ext === 'doc') {
        text = (await new WordExtractor().extract(filePath)).getBody();
      } else if (ext === 'rtf') {
        text = rtfToText(decodeText(await fs.readFile(filePath)));
      } else if (ext === 'html' || ext === 'htm') {
        const h = htmlToText(await readTextFile(filePath, warnings));
        text = h.text; info.title = h.title; info.author = h.author; info.created = h.date;
      } else if (ext === 'eml' || ext === 'msg') {
        const m = ext === 'eml' ? parseEml(decodeText(await fs.readFile(filePath))) : parseMsg(await fs.readFile(filePath));
        text = [m.subject && `Assunto: ${m.subject}`, m.from && `De: ${m.from}`, m.to && `Para: ${m.to}`, m.date && `Data: ${m.date}`, '', m.text].filter((x) => x !== undefined).join('\n');
        info.title = m.subject; info.author = m.from; info.created = m.date;
        info.email = { subject: m.subject || '', from: m.from || '', date: /^\d{4}-\d{2}-\d{2}$/.test(m.date || '') ? m.date : '' }; // a data do e-mail prevalece sobre as datas do texto
        // os anexos de tipos suportados passam a documentos separados (máximo 20, até 25 MB cada)
        attachments = (m.attachments || []).filter((a) => a.buffer?.length && a.buffer.length <= 25 * 1024 * 1024 && TYPES[(a.name.split('.').pop() || '').toLowerCase()]
          && !['eml', 'msg'].includes((a.name.split('.').pop() || '').toLowerCase())).slice(0, 20);
        const skipped = (m.attachments || []).length - attachments.length;
        if (attachments.length) warnings.push(`O e-mail tem ${attachments.length} anexo(s) de tipos suportados, que serão adicionados como documentos separados.`);
        if (skipped > 0) warnings.push(`${skipped} anexo(s) de tipos não suportados (ou muito grandes) não foram guardados.`);
      } else {
        text = await readTextFile(filePath, warnings);
      }
      pages = chunkPlain(cleanText(text));
    }
  } catch (e) {
    if (e instanceof FileError) throw e;
    console.error('Falha ao ler ' + ext + ': ' + (e.message || e)); // o detalhe técnico fica no registo, não no ecrã
    throw new FileError('Não foi possível ler o ficheiro. Pode estar corrompido ou protegido por palavra-passe.');
  }
  const text = pages.join('\n\n').trim();
  const totalChars = pages.reduce((n, p) => n + p.length, 0);
  const needsOcr = ocrOnly || (ext === 'pdf' && info.pages > 0 && totalChars / Math.min(info.pages, MAX_PDF_PAGES) < 40);
  if (ocrOnly) {
    warnings.push('Esta imagem não tem texto selecionável. O OCR pode ler o texto da imagem.');
  } else if (totalChars < 20) {
    warnings.push(
      ext === 'pdf'
        ? 'Este PDF não tem texto selecionável (provavelmente foi digitalizado). Pode torná-lo pesquisável com OCR.'
        : 'Não foi encontrado texto no documento; a pesquisa por conteúdo não o encontrará.',
    );
  } else if (needsOcr) {
    warnings.push('Este PDF tem muito pouco texto por página (possivelmente digitalizado). O OCR pode melhorar a pesquisa.');
  }
  return { text, pages, paged, info, warnings, needsOcr, attachments };
}

/** HTML seguro para pré-visualização de DOCX. */
export async function docxToHtml(filePath) {
  const r = await mammoth.convertToHtml({ path: filePath });
  return r.value;
}
