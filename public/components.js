/* Componentes reutilizáveis entre páginas. */
import { $, $$, esc, qs, plural, api, jsonOpts, dialog, toast, download, extBadge, favMark, fmtDate, getFacets, go } from './core.js';
import { cite, STYLES } from './cite.js';

/* ---------- lista compacta de documentos ---------- */
export function docList(items, empty, meta = (d) => [d.nature, d.author, fmtDate(d.date)]) {
  if (!items.length) return `<div class="list"><p class="none">${esc(empty)}</p></div>`;
  return `<div class="list">${items.map((d) => `<a class="item" href="#/doc/${d.id}">
    <div class="t">${extBadge(d.ext)}${esc(d.title)}${favMark(d)}</div>
    <div class="m">${meta(d).filter(Boolean).map(esc).join(' · ')}</div></a>`).join('')}</div>`;
}

/* ---------- paginação ---------- */
export function pager(r, base) {
  if (r.total === 0) return '';
  const clean = { ...base.params };
  delete clean.cursor; delete clean.cdir;
  const link = (p) => `#${base.path}?${qs({ ...clean, page: p })}`;
  // seguinte/anterior usam um cursor (rápido mesmo em listas enormes); primeira/última usam a posição
  const seek = (p, cursor, dir) => `#${base.path}?${qs({ ...clean, page: p, cursor, cdir: dir })}`;
  const prev = r.prevCursor ? seek(r.page - 1, r.prevCursor, 'prev') : link(r.page - 1);
  const next = r.nextCursor ? seek(r.page + 1, r.nextCursor, 'next') : link(r.page + 1);
  return `<nav class="pager" aria-label="Paginação"><span>${plural(r.total, 'documento', 'documentos')} · página ${r.page} de ${r.pages}</span>
    <span class="btns">${r.page > 1 ? `<a class="btn" href="${link(1)}">Primeira</a><a class="btn" href="${prev}">Anterior</a>` : ''}${r.page < r.pages ? `<a class="btn" href="${next}">Seguinte</a><a class="btn" href="${link(r.pages)}">Última</a>` : ''}</span></nav>`;
}

/* ---------- campo com sugestões (para listas muito grandes de autores, palavras-chave, etc.) ---------- */
export function suggestField(id, label, kind, value = '') {
  return `<div class="field"><label for="${id}">${label}</label>
    <input id="${id}" data-suggest="${kind}" list="dl_${id}" value="${esc(value)}" placeholder="Escreva para procurar" autocomplete="off"><datalist id="dl_${id}"></datalist></div>`;
}
export function bindSuggest(root, onChange) {
  $$('[data-suggest]', root).forEach((inp) => {
    const list = $('#dl_' + inp.id, root);
    let timer;
    const load = async () => {
      try {
        const rows = await api(`/terms?${qs({ kind: inp.dataset.suggest, q: inp.value.trim(), limit: 30 })}`);
        list.innerHTML = rows.map((r) => `<option value="${esc(r.value)}">${r.n} doc.</option>`).join('');
      } catch { /* sem sugestões: o campo continua a funcionar */ }
    };
    inp.addEventListener('focus', load);
    inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 150); });
    inp.addEventListener('change', () => onChange(inp.dataset.suggest, inp.value.trim(), inp));
  });
}

/* ---------- entrada de palavras-chave (chips) ---------- */
export function chipInput(host, initial, listId, placeholder, onChange = () => {}) {
  let items = [...initial];
  host.classList.add('chipbox');
  const draw = () => {
    host.innerHTML = items.map((t, i) => `<span class="chip">${esc(t)}<button type="button" data-i="${i}" aria-label="Remover ${esc(t)}">Remover</button></span>`).join('') +
      `<input ${listId ? `list="${listId}"` : ''} placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}">`;
    const input = $('input', host);
    const add = () => {
      let changed = false;
      for (const t of input.value.split(/[,;]+/).map((x) => x.trim()).filter(Boolean)) if (!items.some((x) => x.toLowerCase() === t.toLowerCase())) { items.push(t); changed = true; }
      input.value = '';
      if (changed) onChange();
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ',' || e.key === ';') { e.preventDefault(); add(); draw(); $('input', host).focus(); }
      else if (e.key === 'Backspace' && !input.value && items.length) { items.pop(); onChange(); draw(); $('input', host).focus(); }
    };
    input.onblur = () => { if (input.value.trim()) { add(); draw(); } };
    $$('button', host).forEach((b) => (b.onclick = () => { items.splice(+b.dataset.i, 1); onChange(); draw(); $('input', host).focus(); }));
  };
  host.onclick = (e) => { if (e.target === host) $('input', host).focus(); };
  draw();
  return {
    get: () => { const i = $('input', host); if (i && i.value.trim()) i.dispatchEvent(new Event('blur')); return items; },
    set: (v) => { items = [...v]; draw(); },
  };
}

/* ---------- formulário de metadados (partilhado por "adicionar" e "editar") ---------- */
export function metaFields(d, f, { suggested = {} } = {}) {
  const sg = (k) => (suggested[k] ? '<span class="sugg" data-sugg>Sugerido — confirme</span>' : '');
  const cls = (k) => (suggested[k] ? 'field is-suggested' : 'field');
  return `
    <fieldset class="fset"><legend>Informação bibliográfica</legend>
      <div class="${cls('title')}"><label for="m_title">Título (obrigatório)${sg('title')}</label><input id="m_title" name="title" required maxlength="500" value="${esc(d.title)}"></div>
      <div class="${cls('author')}"><label for="m_author">Autor(es) ou entidade${sg('author')}</label><input id="m_author" name="author" maxlength="500" value="${esc(d.author)}" placeholder="Vários autores separados por ponto e vírgula"></div>
      <div class="grid2">
        <div class="${cls('nature')}"><label for="m_nature">Natureza do documento${sg('nature')}</label><input id="m_nature" name="nature" list="dl_nature" value="${esc(d.nature)}" placeholder="Escolha da lista ou escreva"></div>
        <div class="${cls('date')}"><label for="m_date">Data de publicação${sg('date')}</label><input id="m_date" name="date" value="${esc(d.date)}" placeholder="AAAA ou AAAA-MM-DD" pattern="\\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\\d|3[01]))?)?" title="Use AAAA, AAAA-MM ou AAAA-MM-DD, por exemplo 2021-03-14"></div>
      </div>
      <div class="${cls('source')}"><label for="m_source">Fonte${sg('source')}</label><input id="m_source" name="source" maxlength="500" value="${esc(d.source)}" placeholder="Revista, tribunal, instituição ou endereço"></div>
    </fieldset>
    <fieldset class="fset"><legend>Classificação</legend>
      <div class="${cls('keywords')}"><label>Palavras-chave${sg('keywords')}</label><div data-chips="keywords"></div><span class="hint">Escreva uma palavra-chave e prima Enter para a adicionar.</span></div>
      <div class="grid2">
        <div class="field"><label for="m_category">Categoria</label><input id="m_category" name="category" list="dl_category" maxlength="120" value="${esc(d.category)}" placeholder="Ex.: Direito Civil"></div>
        <div class="field"><label>Etiquetas</label><div data-chips="tags"></div></div>
      </div>
      <div class="${cls('description')}"><label for="m_desc">Descrição ou resumo${sg('description')}</label><textarea id="m_desc" name="description" maxlength="5000">${esc(d.description)}</textarea></div>
    </fieldset>
    <datalist id="dl_nature">${[...new Set([...f.suggestedNatures, ...f.natures.map((n) => n.value)])].map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
    <datalist id="dl_category">${f.categories.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>
    <datalist id="dl_kw">${f.keywords.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>
    <datalist id="dl_tag">${f.tags.map((n) => `<option value="${esc(n.value)}">`).join('')}</datalist>`;
}
export function bindMetaFields(root, d) {
  // quando o utilizador altera um campo sugerido, deixa de ser "sugerido": passou a ser confirmado
  const unmark = (el) => { el.classList.remove('is-suggested'); $('[data-sugg]', el)?.remove(); };
  $$('.field.is-suggested', root).forEach((el) => el.addEventListener('input', () => unmark(el), { once: true }));
  const kwHost = $('[data-chips=keywords]', root);
  const kw = chipInput(kwHost, d.keywords || [], 'dl_kw', 'Adicionar palavra-chave', () => unmark(kwHost.closest('.field')));
  const tg = chipInput($('[data-chips=tags]', root), d.tags || [], 'dl_tag', 'Adicionar etiqueta');
  return {
    read() {
      const v = (n) => $(`[name=${n}]`, root).value.trim();
      return { title: v('title'), author: v('author'), nature: v('nature'), date: v('date'), source: v('source'), category: v('category'), description: v('description'), keywords: kw.get(), tags: tg.get() };
    },
    fill(s, onlyEmpty) {
      for (const k of ['title', 'author', 'nature', 'date', 'source', 'description']) {
        const el = $(`[name=${k}]`, root);
        if (s[k] && (!onlyEmpty || !el.value.trim())) el.value = s[k];
      }
      if (s.keywords?.length && (!onlyEmpty || !kw.get().length)) kw.set(s.keywords);
    },
    /** Marca campos como «Sugerido pelo assistente — confirme» (a marca some quando o utilizador mexe no campo). */
    mark(keys) {
      for (const k of keys) {
        const el = k === 'keywords' ? kwHost.closest('.field') : $(`[name=${k}]`, root)?.closest('.field');
        if (!el || el.classList.contains('is-suggested')) continue;
        el.classList.add('is-suggested');
        $('label', el).insertAdjacentHTML('beforeend', '<span class="sugg" data-sugg>Sugerido pelo assistente — confirme</span>');
        el.addEventListener('input', () => unmark(el), { once: true });
      }
    },
    /** Preenche o que está vazio ou ainda é só uma sugestão; nunca substitui o que o utilizador escreveu ou confirmou. Devolve os campos preenchidos. */
    fillSuggested(s) {
      const done = [];
      for (const k of ['title', 'author', 'nature', 'date', 'source', 'description']) {
        const el = $(`[name=${k}]`, root);
        if (!s[k] || el.value.trim() === s[k]) continue;
        if (el.value.trim() && !el.closest('.field').classList.contains('is-suggested')) continue;
        el.value = s[k]; done.push(k);
      }
      if (s.keywords?.length && (!kw.get().length || kwHost.closest('.field').classList.contains('is-suggested'))) { kw.set(s.keywords); done.push('keywords'); }
      this.mark(done);
      return done;
    },
  };
}

/** O botão «Sugerir com o assistente» só aparece se o assistente local estiver ligado e com modelo escolhido. */
export const aiSuggestButton = (settings) => (settings?.aiEnabled && settings?.aiModel
  ? '<button class="btn" type="button" data-aisug title="O assistente que corre neste computador lê o início do documento e propõe os campos. Nada sai do computador.">Sugerir com o assistente</button>' : '');

/** Liga o botão acima ao formulário: pede a ficha ao assistente, preenche (com marca de sugestão) e diz o que ignorou. */
export function bindAiSuggest(root, form, url) {
  const b = $('[data-aisug]', root);
  if (!b) return;
  b.onclick = async () => {
    const label = b.textContent;
    b.disabled = true; b.textContent = 'O assistente está a ler… (pode demorar um minuto)';
    try {
      const r = await api(url, { method: 'POST' });
      const done = form.fillSuggested(r.suggestions);
      const ign = r.dropped.length ? ` Ignorou ${r.dropped.join(', ')}, por não constar do texto.` : '';
      toast(done.length ? `O assistente propôs ${plural(done.length, 'campo', 'campos')}. Confirme antes de guardar.${ign}` : `O assistente não trouxe nada de novo.${ign}`, !done.length && !!ign);
    } catch (e) { toast(e.message, true); }
    b.disabled = false; b.textContent = label;
  };
}

/* ---------- diálogos partilhados ---------- */
const EXPORT_FIELDS = `<div class="field"><label for="x_fmt">Formato</label><select id="x_fmt" name="format">
  <option value="csv">Folha de cálculo (CSV, abre no Excel)</option>
  <option value="bibtex">BibTeX (gestores bibliográficos, LaTeX)</option>
  <option value="ris">RIS (Zotero, EndNote, Mendeley)</option></select></div>`;
export async function exportDialog(what, query) {
  const v = await dialog({ title: 'Exportar referências', text: `Vai exportar a informação bibliográfica de ${what}.`, fields: EXPORT_FIELDS, ok: 'Exportar' });
  if (v) download('/api/export?' + qs({ ...query, format: v.format }));
}

/** Escolhe uma coleção existente ou cria uma nova. Devolve {id} ou {newName}, ou null. */
export async function collectionDialog(text) {
  const cols = await api('/collections');
  const v = await dialog({
    title: 'Adicionar a uma coleção', text, ok: 'Adicionar',
    fields: `<div class="field"><label for="c_sel">Coleção existente</label><select id="c_sel" name="id"><option value="">— escolher —</option>${cols.map((c) => `<option value="${c.id}">${esc(c.name)} (${c.n})</option>`).join('')}</select></div>
      <div class="field"><label for="c_new">Ou criar uma nova coleção</label><input id="c_new" name="newName" maxlength="120" placeholder="Ex.: Processo Silva vs. Banco X" autocomplete="off"></div>`,
  });
  if (!v) return null;
  if (v.newName?.trim()) return { newName: v.newName.trim() };
  if (v.id) return { id: Number(v.id) };
  toast('Escolha uma coleção ou indique o nome de uma nova.', true);
  return null;
}

export function citeDialog(doc) {
  const render = (style) => cite(doc, style);
  return dialog({
    title: 'Citar este documento', ok: '',
    text: 'Reveja sempre a citação: só usa os dados da ficha (por exemplo, não inclui páginas, volume ou editora).',
    fields: `<div class="field"><label for="ct_style">Estilo de citação</label><select id="ct_style">${Object.entries(STYLES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
      <div class="field"><label for="ct_text">Citação</label><textarea id="ct_text" readonly rows="4">${esc(render('np405'))}</textarea></div>
      <p><button type="button" class="btn primary" id="ct_copy">Copiar citação</button></p>`,
    cancel: 'Fechar',
    onOpen: (d) => {
      $('#ct_style', d).onchange = (e) => ($('#ct_text', d).value = render(e.target.value));
      $('#ct_copy', d).onclick = async () => {
        const t = $('#ct_text', d);
        try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); }
        toast('Citação copiada.');
      };
    },
  });
}

export { getFacets, jsonOpts };


/** Escolher um documento da biblioteca por pesquisa. Devolve {id, title} ou null. */
export async function pickDocument(title, { exclude = 0, text = '' } = {}) {
  let chosen = null;
  const v = await dialog({
    title, text, ok: 'Escolher',
    fields: `<div class="field"><label for="pk_q">Procurar documento</label><input id="pk_q" type="search" autocomplete="off" placeholder="Título, autor ou palavra"></div>
      <div class="list" id="pk_list" style="max-height:280px;overflow:auto" aria-live="polite"><p class="none">Escreva para procurar.</p></div><input type="hidden" name="pick" id="pk_val">`,
    onOpen: (d) => {
      let timer;
      const list = $('#pk_list', d);
      $('#pk_q', d).oninput = (e) => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const r = e.target.value.trim() ? await api('/search?' + qs({ q: e.target.value.trim(), pageSize: 8 })) : { results: [] };
          const docs = r.results.filter((x) => x.id !== exclude);
          list.innerHTML = docs.length ? docs.map((x) => `<button type="button" class="item matchitem" data-id="${x.id}" data-title="${esc(x.title)}"><div class="t">${esc(x.title)}</div><div class="m">${[x.nature, x.author, fmtDate(x.date)].filter(Boolean).map(esc).join(' · ')}</div></button>`).join('') : '<p class="none">Nenhum documento encontrado.</p>';
          $$('button', list).forEach((b) => (b.onclick = () => {
            $$('button', list).forEach((o) => o.classList.remove('picked'));
            b.classList.add('picked');
            chosen = { id: +b.dataset.id, title: b.dataset.title };
            $('#pk_val', d).value = b.dataset.id;
          }));
        }, 250);
      };
    },
  });
  if (!v) return null;
  if (!chosen) { toast('Escolha um documento da lista.', true); return null; }
  return chosen;
}

export const DEADLINE_KINDS = ['prazo', 'audiência', 'caducidade', 'prescrição', 'voltar a ver', 'outro'];

/** Janela para criar ou editar um prazo. `fixed` pode trazer docId / collectionId já escolhidos. */
export async function deadlineDialog(d = {}, fixed = {}) {
  const cols = await api('/collections');
  const v = await dialog({
    title: d.id ? 'Editar prazo' : 'Novo prazo', ok: 'Guardar prazo',
    fields: `<div class="field"><label for="dl_title">O que é? (por exemplo, «Contestação»)</label><input id="dl_title" name="title" required maxlength="200" value="${esc(d.title || '')}"></div>
      <div class="grid2"><div class="field"><label for="dl_date">Data limite</label><input id="dl_date" name="date" type="date" required value="${esc(d.date || '')}"></div>
        <div class="field"><label for="dl_kind">Tipo</label><select id="dl_kind" name="kind">${DEADLINE_KINDS.map((k) => `<option ${k === (d.kind || 'prazo') ? 'selected' : ''}>${k}</option>`).join('')}</select></div></div>
      <div class="grid2"><div class="field"><label for="dl_rem">Avisar quantos dias antes</label><input id="dl_rem" name="remindDays" type="number" min="0" max="60" value="${d.remindDays ?? 7}"></div>
        <div class="field"><label for="dl_col">Coleção (opcional)</label><select id="dl_col" name="collectionId"><option value="">—</option>${cols.map((c) => `<option value="${c.id}" ${String(c.id) === String(fixed.collectionId ?? d.collectionId ?? '') ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div>
      <div class="field"><label for="dl_note">Notas (opcional)</label><input id="dl_note" name="note" maxlength="500" value="${esc(d.note || '')}"></div>`,
  });
  return v ? { ...v, docId: fixed.docId ?? d.docId ?? null } : null;
}


/** Ligação «N novos» de uma pesquisa guardada: abre a mesma pesquisa só com o que foi adicionado desde a última vez. */
export const newsLink = (x) => {
  if (!x.news) return '';
  const q = new URLSearchParams(x.query);
  q.set('addedAfter', x.seenAt);
  q.set('saved', String(x.id));
  return `<a class="chip news" href="#${x.route}?${esc(q.toString())}">${x.news} ${x.news === 1 ? 'novo' : 'novos'}</a>`;
};

/** Faixa por cima dos resultados quando se vê «só o que é novo» numa pesquisa guardada. */
export function newsBanner(params, route) {
  if (!params.addedAfter) return '';
  const rest = { ...params };
  delete rest.addedAfter; delete rest.saved; delete rest.page; delete rest.cursor; delete rest.cdir;
  return `<div class="notice info" id="newsBanner"><b>Só os documentos novos</b>, adicionados depois de ${esc(fmtDate(params.addedAfter.slice(0, 10)))}.
    ${params.saved ? '<button class="btn sm primary" id="newsSeen">Marcar como visto</button>' : ''} <a class="btn sm" href="#${route}?${esc(qs(rest))}">Ver todos os resultados</a></div>`;
}
export function bindNewsBanner(params, route) {
  const b = $('#newsSeen');
  if (!b) return;
  b.onclick = async () => {
    try {
      await api(`/saved-searches/${params.saved}/seen`, jsonOpts('POST', {}));
      toast('Pesquisa marcada como vista.');
      const rest = { ...params };
      delete rest.addedAfter; delete rest.saved; delete rest.page; delete rest.cursor; delete rest.cdir;
      go(route, rest);
    } catch (e) { toast(e.message, true); }
  };
}
