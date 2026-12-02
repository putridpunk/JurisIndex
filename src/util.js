import crypto from 'node:crypto';

/** Minúsculas, sem acentos e com espaços normalizados — usada em filtros, chaves e comparações. */
export function norm(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Divide texto corrido (DOCX, DOC, TXT) em blocos de ~`size` caracteres, cortando em parágrafos/frases. */
export function chunkPlain(text, size = 3000) {
  const out = [];
  let rest = text;
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n\n', size);
    if (cut < size * 0.5) cut = rest.lastIndexOf('\n', size);
    if (cut < size * 0.5) cut = rest.lastIndexOf('. ', size) + 1;
    if (cut < size * 0.5) cut = size;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.length ? out : [''];
}

/** Impressão digital do texto (ignora maiúsculas, pontuação e espaços) para detetar o mesmo texto em formatos diferentes. */
export function textHash(text) {
  const letters = String(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  return letters.length < 200 ? '' : crypto.createHash('sha256').update(letters).digest('hex');
}

/** Variantes simples de singular/plural em português, para a pesquisa encontrar "contrato" ao escrever "contratos". */
export function ptVariants(word) {
  const w = norm(word);
  const out = new Set([w]);
  if (w.length >= 4) {
    const rules = [
      [/oes$/, 'ao'], [/aes$/, 'ao'], [/aos$/, 'ao'], [/ais$/, 'al'], [/eis$/, 'el'], [/ois$/, 'ol'], [/uis$/, 'ul'], [/is$/, 'il'],
      [/ns$/, 'm'], [/res$/, 'r'], [/zes$/, 'z'], [/ses$/, 's'],
    ];
    let matched = false;
    for (const [re, rep] of rules) {
      if (re.test(w)) { out.add(w.replace(re, rep)); matched = true; break; }
    }
    if (!matched && w.endsWith('s') && !w.endsWith('ss')) out.add(w.slice(0, -1));
  }
  return [...out];
}

export const STOPWORDS = new Set(
  `a o as os um uma uns umas de do da dos das em no na nos nas por para com sem sob sobre entre ate apos ante e ou mas que se como mais menos muito muita muitos muitas
  ao aos pelo pela pelos pelas este esta estes estas esse essa esses essas aquele aquela isto isso aquilo seu sua seus suas nao sim ser foi sao era tem ter
  ha foram sera serao pode podem deve devem quando onde qual quais quem cujo cuja ja tambem so apenas ainda assim entao porque pois contudo todavia porem
  the and of to in is that for with as by on at from this are be or an not it which was were has have had their its into than also such
  artigo artigos numero pagina paginas ponto alinea capitulo seccao titulo`
    .split(/\s+/)
    .map(norm),
);

/** Termos mais frequentes (letras, 4+ caracteres, sem palavras vazias) para "documentos semelhantes". */
export function topTerms(text, n = 80) {
  const counts = new Map();
  for (const w of text.slice(0, 400000).toLowerCase().match(/\p{L}{4,}/gu) || []) {
    const k = norm(w);
    if (!STOPWORDS.has(k)) counts.set(k, (counts.get(k) || 0) + 1);
  }
  return [...counts.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, n);
}

/** Distância de Damerau-Levenshtein limitada: devolve > max assim que ultrapassa o limite. */
export function editDistance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

const FS_ERRORS = {
  ENOENT: 'O ficheiro ou a pasta não existe.', EACCES: 'Sem permissão para aceder a esse local.', EPERM: 'Sem permissão para aceder a esse local.',
  ENOSPC: 'Não há espaço livre suficiente no disco.', EBUSY: 'O ficheiro está a ser usado por outro programa.', ENOTDIR: 'O caminho indicado não é uma pasta.',
  EEXIST: 'Esse ficheiro ou pasta já existe.', EMFILE: 'Há demasiados ficheiros abertos. Feche outros programas e tente de novo.', EROFS: 'O destino só permite leitura.',
};
/** Mensagem de erro sempre em português: traduz erros do sistema e esconde textos técnicos em inglês de bibliotecas. */
export function ptError(e, fallback = 'Ocorreu um erro inesperado. Tente novamente.') {
  if (e?.code && FS_ERRORS[e.code]) return FS_ERRORS[e.code];
  const m = String(e?.message ?? '');
  return /[ãõçáéíóúâêô]|\b(não|ficheiro|pasta|cópia|biblioteca|documento|indique|escolha|erro|já|está|inválid\w*|demasiad\w*|endereço|página|tente|serviço|servico)\b/i.test(m) ? m : fallback;
}

/**
 * O texto de um documento em parágrafos para anotar. Largam-se as linhas que são só números de página, marcas ou restos
 * de digitalização (sem uma palavra de pelo menos 3 letras), que nos Word vindos de livros digitalizados são muitas.
 */
export function paragraphsOf(text) {
  return String(text ?? '').split(/\n+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => /\p{L}{3,}/u.test(s));
}
