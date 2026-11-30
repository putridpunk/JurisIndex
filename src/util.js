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
      [/oes$/, 'ao'], [/aes$/, 'ao'], [/aos$/, 'ao'], [/ais$/, 'al'], [/eis$/, 'el'], [/ois$/, 'ol'],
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
