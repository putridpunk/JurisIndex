/**
 * Captura de páginas web pedida pelo utilizador. Só aceita http/https e recusa endereços internos
 * (rede local, localhost, metadados de nuvem), mesmo através de redirecionamentos e de DNS "enganador".
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { Agent, fetch as ufetch } from 'undici';
import { FileError } from './extract.js';

export function isPrivateIp(ip) {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === '::1' || l === '::') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
    if (mapped) return isPrivateIp(mapped[1]);
    return /^f[cd]/.test(l) || /^fe[89ab]/.test(l) || l.startsWith('ff');
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 0);
}

// a verificação acontece na ligação: o endereço que se valida é o mesmo a que nos ligamos
const dispatcher = new Agent({
  connect: {
    lookup(hostname, opts, cb) {
      dns.lookup(hostname, { all: true }).then((list) => {
        const ok = list.filter((a) => !isPrivateIp(a.address));
        if (!ok.length) return cb(new Error('Endereço não permitido.'));
        opts?.all ? cb(null, ok) : cb(null, ok[0].address, ok[0].family);
      }).catch(cb);
    },
  },
});

function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw new FileError('Endereço inválido. Copie o endereço completo da página, começando por https://'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new FileError('Só são aceites endereços http:// ou https://');
  if (u.username || u.password) throw new FileError('Endereços com utilizador e palavra-passe não são aceites.');
  if (u.port && !['80', '443', '8080', '8443'].includes(u.port)) throw new FileError('Porta não permitida.');
  if (net.isIP(u.hostname.replace(/^\[|\]$/g, '')) && isPrivateIp(u.hostname.replace(/^\[|\]$/g, ''))) throw new FileError('Endereço não permitido.');
  return u;
}

/** Descarrega uma página (ou PDF) com limites de tamanho e tempo. */
export async function fetchPage(raw, { timeoutMs = 20_000, maxBytes = 25 * 1024 * 1024, fetchImpl = ufetch } = {}) {
  let url = checkUrl(raw);
  for (let hop = 0; hop < 6; hop++) {
    let res;
    try {
      res = await fetchImpl(url, {
        redirect: 'manual', dispatcher, signal: AbortSignal.timeout(timeoutMs),
        headers: { 'user-agent': 'JurisIndex/1 (biblioteca pessoal)', accept: 'text/html,application/pdf;q=0.9' },
      });
    } catch (e) {
      throw new FileError(/não permitido/i.test(String(e.cause?.message || e.message)) ? 'Endereço não permitido.' : 'Não foi possível abrir esse endereço. Verifique a ligação à internet e o endereço.');
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = checkUrl(new URL(res.headers.get('location'), url).href);
      continue;
    }
    if (!res.ok) throw new FileError(`O site respondeu com um erro (${res.status}).`);
    const type = (res.headers.get('content-type') || '').toLowerCase();
    const kind = type.includes('application/pdf') ? 'pdf' : type.includes('html') || type.includes('xml') || !type ? 'html' : null;
    if (!kind) throw new FileError('Esse endereço não é uma página web nem um PDF.');
    const chunks = [];
    let size = 0;
    for await (const c of res.body) {
      size += c.length;
      if (size > maxBytes) throw new FileError('A página é demasiado grande.');
      chunks.push(c);
    }
    return { url: url.href, kind, buffer: Buffer.concat(chunks) };
  }
  throw new FileError('Demasiados redirecionamentos.');
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Cópia limpa e autónoma da página: só texto (sem scripts nem ligações a recursos externos). */
export function snapshotHtml({ title, url, text, capturedAt }) {
  const paras = text.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('\n');
  return `<!doctype html>\n<html lang="pt-PT"><head><meta charset="utf-8"><title>${esc(title)}</title>\n<meta name="source-url" content="${esc(url)}"><meta name="captured-at" content="${esc(capturedAt)}"></head>\n<body><h1>${esc(title)}</h1>\n<p><small>Fonte: ${esc(url)} · capturado a ${esc(capturedAt.slice(0, 10))}</small></p>\n${paras}\n</body></html>\n`;
}

export function fileNameFor(title, url, ext) {
  const base = (title || new URL(url).hostname).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'pagina';
  return `${base}.${ext}`;
}
