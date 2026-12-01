/** Conversores puros de texto (HTML, RTF, e-mail). Sem dependências, fáceis de testar. */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', copy: '©', sect: '§', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export function decodeEntities(s) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    const k = e.toLowerCase();
    if (k in ENTITIES) return ENTITIES[k];
    const acc = /^([aeiou])(acute|grave|circ|tilde|uml)$|^(c)cedil$/i.exec(e);
    if (acc) return m; // acentuados nomeados raros: preferimos deixar como estão
    return m;
  });
}

const metaContent = (html, names) => {
  for (const n of names) {
    const re = new RegExp(`<meta[^>]+(?:name|property)=["']${n}["'][^>]*>`, 'i');
    const tag = re.exec(html)?.[0];
    const c = tag && /content=["']([^"']*)["']/i.exec(tag)?.[1];
    if (c) return decodeEntities(c).trim();
  }
  return '';
};

/** HTML → texto simples, com título/autor/data quando existirem. */
export function htmlToText(html) {
  const title = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '').replace(/\s+/g, ' ')).trim()
    || metaContent(html, ['og:title']);
  const author = metaContent(html, ['author', 'citation_author', 'article:author', 'DC.creator']);
  const dateRaw = metaContent(html, ['article:published_time', 'citation_publication_date', 'citation_date', 'DC.date', 'date']);
  const date = /^(\d{4})[-/](\d{2})[-/](\d{2})/.exec(dateRaw)?.slice(1).join('-') || /^(\d{4})/.exec(dateRaw)?.[1] || '';
  const body = (/<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer|form|iframe|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote|pre|table|ul|ol)>/gi, '\n')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decodeEntities(body)
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text, title, author, date };
}

/* ---------- RTF ---------- */
const SKIP_DEST = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'object', 'themedata', 'datastore', 'latentstyles', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'generator', 'xmlnstbl', 'fldinst']);
const CP1252 = new TextDecoder('windows-1252');

export function rtfToText(rtf) {
  let out = '';
  const stack = [];
  let skip = 0; // profundidade a partir da qual o grupo é ignorado
  let uc = 1;
  let depth = 0;
  for (let i = 0; i < rtf.length; i++) {
    const c = rtf[i];
    if (c === '{') {
      depth++;
      stack.push(uc);
    } else if (c === '}') {
      if (skip && depth === skip) skip = 0;
      depth--;
      uc = stack.pop() ?? 1;
    } else if (c === '\\') {
      const n = rtf[i + 1];
      if (n === '\\' || n === '{' || n === '}') { if (!skip) out += n; i++; }
      else if (n === "'") {
        const hex = rtf.slice(i + 2, i + 4);
        if (!skip && /^[0-9a-f]{2}$/i.test(hex)) out += CP1252.decode(Uint8Array.of(parseInt(hex, 16)));
        i += 3;
      } else if (n === '*') { if (!skip) skip = depth; i++; }
      else if (n === '~') { if (!skip) out += ' '; i++; }
      else if (n === '_') { if (!skip) out += '-'; i++; }
      else {
        const m = /^([a-z]+)(-?\d+)? ?/i.exec(rtf.slice(i + 1, i + 40));
        if (!m) continue;
        i += m[0].length;
        const w = m[1].toLowerCase();
        if (SKIP_DEST.has(w)) { if (!skip) skip = depth; }
        else if (skip) { /* ignorado */ }
        else if (w === 'par' || w === 'line' || w === 'sect' || w === 'page') out += '\n';
        else if (w === 'tab') out += '\t';
        else if (w === 'uc') uc = +m[2] || 0;
        else if (w === 'u') {
          const code = +m[2];
          out += String.fromCharCode(code < 0 ? code + 65536 : code);
          // salta os caracteres de substituição (\ucN)
          let skipN = uc;
          while (skipN > 0 && i + 1 < rtf.length) {
            if (rtf[i + 1] === '\\' && rtf[i + 2] === "'") i += 4;
            else i += 1;
            skipN--;
          }
        } else if (w === 'emdash') out += '—';
        else if (w === 'endash') out += '–';
        else if (w === 'bullet') out += '•';
        else if (w === 'lquote') out += '‘';
        else if (w === 'rquote') out += '’';
        else if (w === 'ldblquote') out += '“';
        else if (w === 'rdblquote') out += '”';
      }
    } else if (!skip && c !== '\r' && c !== '\n') out += c;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/* ---------- e-mail (.eml) ---------- */
const decoderFor = (cs) => {
  try { return new TextDecoder((cs || 'utf-8').toLowerCase().replace(/^iso-8859-1$/, 'windows-1252')); } catch { return new TextDecoder('utf-8'); }
};
const qpBytes = (s) => Uint8Array.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), (ch) => ch.charCodeAt(0) & 255);

function decodeBody(body, enc, charset) {
  const e = (enc || '').toLowerCase();
  const bytes = e === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64')
    : e === 'quoted-printable' ? qpBytes(body) : Uint8Array.from(body, (ch) => ch.charCodeAt(0) & 255);
  return decoderFor(charset).decode(bytes);
}
function decodeWords(s) {
  return s.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, cs, enc, txt) =>
    enc.toLowerCase() === 'b' ? decoderFor(cs).decode(Buffer.from(txt, 'base64')) : decoderFor(cs).decode(qpBytes(txt.replace(/_/g, ' '))))
    .replace(/\?=\s+=\?/g, '');
}
function splitHeaders(raw) {
  const m = /\r?\n\r?\n/.exec(raw);
  const head = m ? raw.slice(0, m.index) : raw;
  const body = m ? raw.slice(m.index + m[0].length) : '';
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const k = /^([!-9;-~]+):\s*(.*)$/.exec(line);
    if (k) headers[k[1].toLowerCase()] ??= k[2];
  }
  return { headers, body };
}
const param = (h, name) => new RegExp(`${name}="?([^";]+)"?`, 'i').exec(h || '')?.[1];

function bestText(raw) {
  const { headers, body } = splitHeaders(raw);
  const ct = headers['content-type'] || 'text/plain';
  if (/^multipart\//i.test(ct)) {
    const boundary = param(ct, 'boundary');
    if (!boundary) return '';
    const parts = body.split('--' + boundary).slice(1).filter((p) => !p.startsWith('--'));
    const texts = parts.map((p) => ({ type: (splitHeaders(p.replace(/^\r?\n/, '')).headers['content-type'] || 'text/plain').toLowerCase(), text: bestText(p.replace(/^\r?\n/, '')) }));
    return (texts.find((t) => t.type.startsWith('text/plain') && t.text) || texts.find((t) => t.text) || { text: '' }).text;
  }
  const text = decodeBody(body, headers['content-transfer-encoding'], param(ct, 'charset'));
  return /text\/html/i.test(ct) ? htmlToText(text).text : text;
}

export function parseEml(raw) {
  const { headers } = splitHeaders(raw);
  const h = (k) => decodeWords(headers[k] || '').trim();
  const from = h('from');
  const date = headers.date ? new Date(headers.date) : null;
  return {
    subject: h('subject'),
    from: from.replace(/<[^>]*>/, '').replace(/["']/g, '').trim() || from,
    to: h('to'),
    date: date && !isNaN(date) ? date.toISOString().slice(0, 10) : '',
    text: bestText(raw).replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
    attachments: emlAttachments(raw),
  };
}

function partsOf(raw) {
  const { headers, body } = splitHeaders(raw);
  const ct = headers['content-type'] || 'text/plain';
  if (/^multipart\//i.test(ct)) {
    const boundary = param(ct, 'boundary');
    if (!boundary) return [];
    return body.split('--' + boundary).slice(1).filter((p) => !p.startsWith('--')).flatMap((p) => partsOf(p.replace(/^\r?\n/, '')));
  }
  return [{ headers, body }];
}

/** Anexos de um e-mail (ficheiros codificados em base64 ou quoted-printable). */
export function emlAttachments(raw) {
  const out = [];
  for (const { headers, body } of partsOf(raw)) {
    const disp = headers['content-disposition'] || '';
    const type = headers['content-type'] || '';
    const name = param(disp, 'filename') || param(type, 'name');
    if (!name || !(/attachment/i.test(disp) || /^(application|image|audio|video)\//i.test(type))) continue;
    const enc = (headers['content-transfer-encoding'] || '').toLowerCase();
    const buffer = enc === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64') : enc === 'quoted-printable' ? Buffer.from(qpBytes(body)) : Buffer.from(body, 'latin1');
    out.push({ name: decodeWords(name).replace(/[\\/:*?"<>|]/g, '_'), buffer });
  }
  return out;
}
