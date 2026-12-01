/**
 * Ligações para consultar diplomas e decisões nas fontes oficiais. A aplicação não consulta nada por si:
 * são ligações que o utilizador abre quando quer, por isso nada sai do computador sem o seu clique.
 */
const search = (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`;

/** CELEX de um regulamento ou diretiva da UE a partir da chave «regulamento:679:2016». */
export function celexOf(key) {
  const [type, number, year] = String(key).split(':');
  const letter = { regulamento: 'R', diretiva: 'L' }[type];
  if (!letter || !/^\d+$/.test(number) || !/^\d{4}$/.test(year)) return '';
  return `3${year}${letter}${number.padStart(4, '0')}`;
}

/** @param ref {type, key, label} */
export function officialLinks(ref) {
  const links = [];
  if (ref.type === 'diploma') {
    const celex = celexOf(ref.key);
    if (celex) links.push({ label: 'Ver no EUR-Lex (texto e versão consolidada)', url: `https://eur-lex.europa.eu/legal-content/PT/TXT/?uri=CELEX:${celex}` });
    else links.push({ label: 'Procurar no Diário da República', url: search(`"${ref.label}" site:diariodarepublica.pt`) });
  } else if (ref.type === 'ecli') {
    links.push({ label: 'Procurar esta decisão (ECLI)', url: search(ref.label) });
  } else if (ref.type === 'processo') {
    links.push({ label: 'Procurar este processo nas bases do IGFEJ (DGSI)', url: search(`${ref.label.replace(/^Processo n\.º /, '')} site:dgsi.pt`) });
  }
  return links;
}
