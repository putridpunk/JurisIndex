/**
 * Modelos de peças com campos. Num texto, escreve-se [[nome do campo]] onde falta preencher algo.
 * [[nome|data]] pede uma data (escrita por extenso), [[nome|numero]] um número e [[nome|longo]] um texto comprido.
 * [[hoje]] é preenchido sozinho com a data de hoje.
 */
const RE = /\[\[\s*([^\]|]{1,60}?)\s*(?:\|\s*(data|numero|texto|longo)\s*)?\]\]/gi;
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const keyOf = (label) => label.toLowerCase().replace(/\s+/g, ' ');

/** Data ISO (AAAA-MM-DD) por extenso: «5 de março de 2026». */
export function dateLong(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return String(iso);
  return `${d}${d === 1 ? 'º' : ''} de ${MESES[mo - 1]} de ${y}`;
}

/** Campos distintos, pela ordem em que aparecem. */
export function templateFields(body) {
  const seen = new Map();
  for (const m of String(body ?? '').matchAll(RE)) {
    const label = m[1].trim(), key = keyOf(label);
    if (key === 'hoje' || seen.has(key)) continue;
    seen.set(key, { key, label, type: (m[2] || 'texto').toLowerCase().replace('numero', 'numero') });
  }
  return [...seen.values()];
}

/**
 * Substitui os campos. Os que ficam vazios mantêm-se visíveis como [campo], para não passarem despercebidos.
 * @param values  { <key>: valor }
 */
export function fillTemplate(body, values = {}, { today = new Date().toLocaleDateString('sv-SE') } = {}) {
  const missing = new Set();
  const text = String(body ?? '').replace(RE, (all, label, type) => {
    const key = keyOf(label.trim());
    if (key === 'hoje') return dateLong(today);
    const raw = String(values[key] ?? '').trim();
    if (!raw) { missing.add(label.trim()); return `[${label.trim()}]`; }
    return (type || '').toLowerCase() === 'data' ? dateLong(raw) : raw;
  });
  return { text, missing: [...missing] };
}
