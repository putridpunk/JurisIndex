/**
 * Assistente opcional com um modelo de linguagem que corre NESTE computador (Ollama).
 * Por causa do sigilo profissional, só aceita endereços do próprio computador: o conteúdo dos documentos nunca sai daqui.
 */
export const DEFAULT_URL = 'http://127.0.0.1:11434';
const BUDGET = 24000; // caracteres de texto do documento enviados ao modelo

export function localUrl(raw) {
  let u;
  try { u = new URL(String(raw || DEFAULT_URL)); } catch { throw new Error('Endereço do assistente inválido.'); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) || !['http:', 'https:'].includes(u.protocol)) {
    throw new Error('Por segurança, só é aceite um assistente que corra neste computador (endereço 127.0.0.1 ou localhost).');
  }
  return u.origin;
}

async function call(base, path, body, fetchImpl, timeoutMs) {
  let res;
  try {
    res = await fetchImpl(base + path, {
      method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error('Não foi possível contactar o assistente. Confirme que o Ollama está instalado e aberto neste computador.');
  }
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(/not found/i.test(t) ? 'O modelo escolhido não está instalado no Ollama.' : 'O assistente respondeu com um erro.');
  }
  return res.json();
}

export async function listModels(url, fetchImpl = fetch) {
  const j = await call(localUrl(url), '/api/tags', null, fetchImpl, 4000);
  return (j.models || []).map((m) => m.name);
}

/** Vetores (embeddings) de uma lista de textos, calculados pelo Ollama deste computador. */
export async function embed({ url, model, input, fetchImpl = fetch, timeoutMs = 120_000 }) {
  if (!model) throw new Error('Escolha primeiro o modelo da pesquisa por significado em Manutenção.');
  const j = await call(localUrl(url), '/api/embed', { model, input }, fetchImpl, timeoutMs);
  const v = j.embeddings;
  if (!Array.isArray(v) || v.length !== input.length || v.some((x) => !Array.isArray(x) || !x.length)) throw new Error('O assistente não devolveu os vetores esperados. Confirme que o modelo serve para pesquisa por significado.');
  return v;
}

const SYSTEM ='És um assistente jurídico que responde sempre em português de Portugal (variante europeia). ' +
  'Usa apenas o texto do documento fornecido. Se a resposta não estiver no documento, di-lo claramente. ' +
  'Indica a página quando possível. Não inventes citações, números de artigos nem jurisprudência.';

/** Texto do documento com marcas de página, cortado ao orçamento (início e fim, onde costuma estar o essencial). */
export function documentText(pages, paged) {
  const parts = pages.map((p, i) => (p ? (paged ? `[Página ${i + 1}]\n${p}` : p) : '')).filter(Boolean);
  const all = parts.join('\n\n');
  if (all.length <= BUDGET) return { text: all, truncated: false };
  return { text: all.slice(0, Math.floor(BUDGET * 0.8)) + '\n\n[…]\n\n' + all.slice(-Math.floor(BUDGET * 0.2)), truncated: true };
}

export function buildPrompt(doc, text, task, question) {
  const head = `Documento: «${doc.title}»${doc.author ? `, de ${doc.author}` : ''}${doc.nature ? ` (${doc.nature})` : ''}.\n\n${text}\n\n`;
  if (task === 'pergunta') return head + `Pergunta: ${question}\nResponde de forma clara e curta, citando a página quando existir.`;
  return head + 'Resume este documento em português de Portugal: primeiro uma frase com o assunto, depois os pontos principais (no máximo 8, em lista) e, no fim, as conclusões ou decisões, se existirem.';
}

/** Pergunta a uma coleção: o modelo só vê as passagens escolhidas, numeradas, e tem de citar o número da fonte. */
export async function askSources({ url, model, question, sources, fetchImpl = fetch, timeoutMs = 240_000 }) {
  if (!model) throw new Error('Escolha primeiro o modelo do assistente em Manutenção.');
  if (!String(question || '').trim()) throw new Error('Escreva a sua pergunta.');
  if (!sources.length) throw new Error('Não encontrei passagens que ajudem a responder. Confirme que o índice da pesquisa por significado está criado.');
  const body = sources.map((s, i) => `[${i + 1}] «${s.title}»${s.page ? `, p. ${s.page}` : ''}:\n${s.text}`).join('\n\n');
  const prompt = `Fontes (passagens dos documentos):\n\n${body}\n\nPergunta: ${String(question).slice(0, 1500)}\n` +
    'Responde de forma clara e curta, só com o que estas fontes dizem, e indica entre parênteses retos o número da fonte de cada afirmação, por exemplo [2]. Se as fontes não chegarem para responder, di-lo.';
  const j = await call(localUrl(url), '/api/chat', {
    model, stream: false, options: { temperature: 0.2 },
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
  }, fetchImpl, timeoutMs);
  const answer = String(j.message?.content ?? '').trim();
  if (!answer) throw new Error('O assistente não devolveu resposta.');
  // «as fontes não contêm…»: o modelo costuma citar todas na mesma; sem resposta não há o que citar
  if (/(fontes|passagens)( fornecidas)? n[ãa]o (cont[êe]m|chegam|permitem|t[êe]m)|n[ãa]o (h[áa]|existem?|encontr\w+) (informa|refer[êe]ncias)|n[ãa]o [ée] poss[ií]vel responder|insuficientes? para responder/i.test(answer)) {
    return { answer: answer.replace(/\s*(\[\d+\]\s*)+/g, ' ').replace(/\s+([.,;])/g, '$1').trim(), model, grounded: false, sources: [] };
  }
  return { answer, model, grounded: true, sources: sources.map((s, i) => ({ n: i + 1, docId: s.docId, title: s.title, page: s.page, text: s.text.slice(0, 300) })) };
}

export async function ask({ url, model, doc, pages, task, question, fetchImpl = fetch, timeoutMs = 240_000 }) {
  if (!model) throw new Error('Escolha primeiro o modelo do assistente em Manutenção.');
  if (task === 'pergunta' && !String(question || '').trim()) throw new Error('Escreva a sua pergunta.');
  const { text, truncated } = documentText(pages, doc.paged);
  if (!text.trim()) throw new Error('Este documento não tem texto para o assistente ler. Se for digitalizado, use primeiro o OCR.');
  const j = await call(localUrl(url), '/api/chat', {
    model, stream: false, options: { temperature: 0.2 },
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: buildPrompt(doc, text, task, String(question || '').slice(0, 1500)) }],
  }, fetchImpl, timeoutMs);
  const answer = String(j.message?.content ?? '').trim();
  if (!answer) throw new Error('O assistente não devolveu resposta.');
  return { answer, truncated, model };
}
