/** Minúsculas e sem acentos, mantendo o comprimento do texto (para poder mapear posições). */
export function norm(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    out += (base.length === 1 ? base : ch).toLowerCase().slice(0, 1) || ch;
  }
  return out;
}
