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
  if (task === 'simples') {
    return head + 'Explica este documento a uma pessoa que não é jurista (por exemplo, um cliente), em português de Portugal (europeu: «violação», não «estupro»; «arguido»; «tribunal»), em linguagem simples e frases curtas, num texto de 120 a 200 palavras. ' +
      'Se for uma decisão, diz o que estava em causa, o que o tribunal decidiu e o que isso significa na prática. Se for um estudo ou um parecer, diz qual é o tema, o que o autor defende e a que conclusão chega. ' +
      'Usa só o que está no texto: não atribuas opiniões nem decisões a tribunais, autores ou instituições que o texto não refira, não cites artigos nem jurisprudência que lá não estejam e não prometas resultados. ' +
      'Evita comparações e metáforas; se usares um termo técnico, explica-o entre parênteses numa frase curta. É uma explicação, não um aconselhamento.';
  }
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

/* ---------- sugestão da ficha pelo assistente (para os casos em que as regras falham) ---------- */
const HEAD_CHARS = 6000;
const strip = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s) => strip(s).split(/[^a-z0-9]+/).filter(Boolean);
const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const PARTICLE =/^(de|da|do|das|dos|e|di|du|van|von|del|la|le)$/;

/**
 * Valida o que o modelo propôs contra o próprio texto: um título, um autor ou uma data que não aparecem no início do documento
 * são descartados (modelos pequenos inventam). Devolve só o que se confirma e a lista do que foi ignorado.
 */
export function cleanAiMeta(raw, text, natures = []) {
  const head = words(String(text ?? '').slice(0, HEAD_CHARS));
  const seen = new Set(head);
  const joined = ' ' + head.join(' ') + ' ';
  const s = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const out = { title: '', author: '', nature: '', date: '', keywords: [], description: '' }, dropped = [];
  const title = s(raw?.title, 300);
  if (title) {
    const toks = words(title).filter((t) => t.length > 2);
    if (toks.length && toks.filter((t) => seen.has(t)).length / toks.length >= 0.7) out.title = title; else dropped.push('título');
  }
  const authors = String(raw?.author ?? '').split(/[;\n]+/).map((a) => s(a, 150)).filter(Boolean);
  const okAuthors = authors.filter((a) => { const t = words(a).filter((x) => x.length >= 3 && !PARTICLE.test(x)); return t.length >= 2 && t.every((x) => seen.has(x)); });
  if (okAuthors.length) out.author = okAuthors.slice(0, 6).join('; ');
  if (authors.length && okAuthors.length < authors.length) dropped.push('autor');
  const nat = strip(s(raw?.nature, 120));
  const hit = natures.find((n) => strip(n) === nat);
  if (hit) out.nature = hit; else if (nat) dropped.push('natureza');
  const date = s(raw?.date, 10);
  if (date) {
    if (/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(date) && joined.includes(' ' + date.slice(0, 4) + ' ')) {
      // o mês e o dia só ficam se o texto os trouxer (por extenso ou em números); senão, só o ano
      const [y, m, d] = date.split('-');
      const plain = strip(String(text ?? '').slice(0, HEAD_CHARS));
      const month = m && (plain.includes(MONTHS[+m - 1]) || new RegExp(`\\b0?${+m}\\s*[/.-]\\s*${y}\\b`).test(plain));
      const day = month && d && (new RegExp(`\\b0?${+d}\\s*(de\\s+)?(${MONTHS[+m - 1]}|[/.-]\\s*0?${+m}\\b)`).test(plain));
      out.date = day ? date : month ? `${y}-${m}` : y;
    } else dropped.push('data');
  }
  out.keywords = (Array.isArray(raw?.keywords) ? raw.keywords : String(raw?.keywords ?? '').split(/[,;]+/)).map((k) => s(k, 60)).filter((k) => k.length >= 3).slice(0, 8);
  out.description = s(raw?.description, 600);
  return { suggestions: out, dropped };
}

/** Pede ao modelo local os dados da ficha de um documento (devolve só o que o texto confirma). */
export async function suggestMeta({ url, model, text, fileName = '', natures = [], fetchImpl = fetch, timeoutMs = 240_000 }) {
  if (!model) throw new Error('Escolha primeiro o modelo do assistente em Manutenção.');
  const head = String(text ?? '').slice(0, HEAD_CHARS).trim();
  if (head.length < 40) throw new Error('Este documento não tem texto suficiente para o assistente ler. Se for digitalizado, use primeiro o OCR.');
  const prompt = `Início de um documento jurídico${fileName ? ` (ficheiro «${fileName}»)` : ''}:\n\n${head}\n\n` +
    'Devolve só um objeto JSON com os dados da ficha deste documento, em português de Portugal, com as chaves: ' +
    '"title" (o título tal como está escrito no texto), "author" (o autor ou autores que constam do texto, separados por ponto e vírgula; vazio se não constar), ' +
    `"nature" (uma de: ${natures.join(', ') || 'Jurisprudência, Legislação, Artigo, Parecer, Contrato, Peça processual'}), "date" (AAAA, AAAA-MM ou AAAA-MM-DD, só se constar do texto; senão vazio), ` +
    '"keywords" (até 6 palavras-chave) e "description" (resumo de uma ou duas frases). Não inventes nada que não esteja no texto: na dúvida, deixa o campo vazio.';
  const j = await call(localUrl(url), '/api/chat', {
    model, stream: false, format: 'json', options: { temperature: 0 },
    messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }],
  }, fetchImpl, timeoutMs);
  let raw;
  try { raw = JSON.parse(String(j.message?.content ?? '').trim()); } catch { throw new Error('O assistente não devolveu uma resposta que se consiga ler. Tente outra vez.'); }
  return { ...cleanAiMeta(raw, text, natures), model };
}

/* ---------- fontes de uma explicação: a passagem do documento mais próxima de cada frase ---------- */
const stems = (s) => [...new Set((strip(s).match(/[a-z0-9]{5,}/g) || []).map((w) => w.slice(0, 6)))];
const SUPPORT_MIN = 0.6; // fração das palavras características da frase que a passagem tem de conter

/**
 * Para cada frase da resposta, a frase do documento com mais palavras em comum (sem chamar o modelo outra vez).
 * Serve para o utilizador conferir depressa; uma frase sem passagem parecida, ou só com um pouco, vem assinalada como sem apoio claro.
 * @returns {{sentence, page, passage, score, supported}[]}  (frases curtas demais para comparar ficam de fora)
 */
export function supportOf(answer, pages, paged) {
  const segs = [], index = new Map();
  pages.forEach((text, p) => {
    for (const raw of String(text || '').split(/(?<=[.!?;])\s+|\n+/)) {
      const t = raw.replace(/\s+/g, ' ').trim();
      if (t.length < 25) continue;
      const set = new Set(stems(t));
      if (set.size < 3) continue;
      segs.push({ page: paged ? p + 1 : 0, text: t });
      const i = segs.length - 1;
      for (const w of set) { if (!index.has(w)) index.set(w, []); index.get(w).push(i); }
    }
  });
  const out = [];
  for (const raw of String(answer || '').split(/(?<=[.!?])\s+|\n+/)) {
    const sentence = raw.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').replace(/\s+/g, ' ').trim();
    const key = stems(sentence);
    if (sentence.length < 25 || key.length < 3) continue;
    const hits = new Map();
    for (const w of key) for (const i of index.get(w) || []) hits.set(i, (hits.get(i) || 0) + 1);
    let best = -1, n = 0;
    for (const [i, c] of hits) if (c > n) { best = i; n = c; }
    const score = Math.round((n / key.length) * 100) / 100;
    const seg = best >= 0 ? segs[best] : null;
    out.push({ sentence, page: seg?.page || 0, passage: seg ? seg.text.slice(0, 400) : '', score, supported: !!seg && n >= 2 && score >= SUPPORT_MIN });
  }
  return out.slice(0, 20);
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
  return { answer, truncated, model, ...(task === 'pergunta' ? {} : { support: supportOf(answer, pages, !!doc.paged) }) };
}
