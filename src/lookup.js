/** Consulta opcional de metadados por DOI (Crossref). Só é usada se o utilizador a ativar, e só envia o DOI. */

export function findDoi(text) {
  const m = /\b10\.\d{4,9}\/[^\s"'<>\]]+/.exec(text);
  return m ? m[0].replace(/[.,;:)]+$/, '') : '';
}

const NATURE = {
  'journal-article': 'Artigo científico', 'book-chapter': 'Capítulo de livro', book: 'Livro', monograph: 'Livro',
  dissertation: 'Dissertação', 'proceedings-article': 'Artigo científico',
};

/** Devolve sugestões no mesmo formato de suggestMetadata, ou null se o DOI não existir. */
export async function lookupDoi(doi, fetchImpl = fetch) {
  if (!/^10\.\d{4,9}\/\S+$/.test(doi)) throw new Error('DOI inválido.');
  const res = await fetchImpl(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, {
    headers: { 'user-agent': 'JurisIndex/1 (biblioteca pessoal)', accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('O serviço de consulta não respondeu. Tente mais tarde.');
  const m = (await res.json()).message;
  const parts = m.issued?.['date-parts']?.[0] || m.published?.['date-parts']?.[0] || [];
  const date = parts.filter(Boolean).map((n, i) => (i ? String(n).padStart(2, '0') : String(n))).join('-');
  const authors = (m.author || []).map((a) => [a.given, a.family].filter(Boolean).join(' ') || a.name).filter(Boolean);
  return {
    title: (m.title?.[0] || '').replace(/\s+/g, ' ').trim(),
    author: authors.join('; '),
    nature: NATURE[m.type] || '',
    source: m['container-title']?.[0] || m.publisher || '',
    date,
    description: (m.abstract || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1500),
    keywords: (m.subject || []).slice(0, 8),
    doi,
  };
}
