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

/** A base oficial onde se consultam as decisões de cada tribunal (DGSI para os tribunais portugueses; sites próprios para os restantes). */
export function courtBase(tribunal) {
  const t = String(tribunal || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const dgsi = (db, label) => ({ label: `Abrir a base do DGSI (${label})`, url: `https://www.dgsi.pt/${db}.nsf?OpenDatabase` });
  if (/supremo tribunal de justica/.test(t)) return dgsi('jstj', 'Supremo Tribunal de Justiça');
  if (/supremo tribunal administrativo/.test(t)) return dgsi('jsta', 'Supremo Tribunal Administrativo');
  const rel = /tribunal da relacao de (lisboa|porto|coimbra|guimaraes|evora)/.exec(t);
  if (rel) return dgsi({ lisboa: 'jtrl', porto: 'jtrp', coimbra: 'jtrc', guimaraes: 'jtrg', evora: 'jtre' }[rel[1]], 'Relação de ' + rel[1].replace(/^./, (c) => c.toUpperCase()).replace('Guimaraes', 'Guimarães').replace('Evora', 'Évora'));
  if (/tribunal central administrativo sul/.test(t)) return dgsi('jtca', 'TCA Sul');
  if (/tribunal central administrativo norte/.test(t)) return dgsi('jtcn', 'TCA Norte');
  if (/tribunal constitucional/.test(t)) return { label: 'Abrir a pesquisa de acórdãos do Tribunal Constitucional', url: 'https://www.tribunalconstitucional.pt/tc/acordaos/' };
  if (/tribunal de justica da uniao europeia/.test(t)) return { label: 'Abrir a pesquisa do Tribunal de Justiça da UE', url: 'https://curia.europa.eu/juris/recherche.jsf?language=pt' };
  if (/tribunal europeu dos direitos/.test(t)) return { label: 'Abrir a base HUDOC (TEDH)', url: 'https://hudoc.echr.coe.int/' };
  if (/tribunal de contas/.test(t)) return { label: 'Abrir a pesquisa do Tribunal de Contas', url: 'https://www.tcontas.pt/pt-pt/Jurisprudencia/Pages/Jurisprudencia.aspx' };
  return null;
}

/** @param ref {type, key, label}  @param ctx {tribunal} (opcional): o tribunal do documento, para abrir a base certa */
export function officialLinks(ref, ctx = {}) {
  const links = [];
  if (ref.type === 'diploma') {
    const celex = celexOf(ref.key);
    if (celex) links.push({ label: 'Ver no EUR-Lex (texto e versão consolidada)', url: `https://eur-lex.europa.eu/legal-content/PT/TXT/?uri=CELEX:${celex}` });
    else links.push({ label: 'Procurar no Diário da República', url: search(`"${ref.label}" site:diariodarepublica.pt`) });
  } else if (ref.type === 'ecli') {
    links.push({ label: 'Procurar esta decisão (ECLI)', url: search(ref.label) });
  } else if (ref.type === 'processo') {
    const n = ref.label.replace(/^Processo n\.º /, '');
    const base = courtBase(ctx.tribunal);
    if (base) links.push({ label: `${base.label}: pesquise o n.º ${n}`, url: base.url });
    links.push({ label: 'Procurar este processo nas bases do IGFEJ (DGSI)', url: search(`${n} site:dgsi.pt`) });
  }
  return links;
}
