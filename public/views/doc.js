import { view, $, $$, esc, qs, plural, api, jsonOpts, dialog, confirmDlg, toast, getFacets, invalidate, go, refresh, sleep, extBadge, fmtDate, fmtTs, fmtSize, fmtDateTime, kwChips, download, getSettings, tagChip } from '../core.js';
import { a11yQuery, speak, stopSpeaking, ttsAvailable } from '../a11y.js';
import { excerptText, currentStyle } from './excerpts.js';
import { metaFields, bindMetaFields, aiSuggestButton, bindAiSuggest, exportDialog, collectionDialog, citeDialog, pickDocument, deadlineDialog } from '../components.js';
import { mountPdfViewer } from '../pdfviewer.js';
import { officialLinks } from '../official.js';
import { CATS, catOf, catOptions, catChip } from '../categories.js';
import { nearChip } from '../nearchip.js';
import { mountParagraphs } from '../paragraphs.js';

export default async function docView({ params, args, live }) {
  const id = args[0];
  const [d, f, rel, links, ann, arts, sim, settings, dls, drw, dec] = await Promise.all([api('/documents/' + id), getFacets(), api(`/documents/${id}/related`), api(`/documents/${id}/links`),
    api(`/documents/${id}/annotations`), api(`/documents/${id}/articles`), api(`/documents/${id}/similar`), getSettings(), api(`/deadlines?docId=${id}`), api(`/documents/${id}/drawings`).catch(() => []), api(`/documents/${id}/decision`).catch(() => null)]);
  const near = await api(`/documents/${id}/near`).catch(() => []);
  const matches = params.q ? await api(`/documents/${id}/matches?${qs({ q: params.q })}`) : [];
  if (!live()) return;

  const fileUrl = `/api/documents/${id}/file`;
  const pdfSrc = (page) => `${fileUrl}?t=${Date.parse(d.updatedAt) || 0}#${page ? `page=${page}&` : ''}toolbar=1&navpanes=0&view=FitH`;
  const srcFor = (page) => (d.ext === 'pdf' ? pdfSrc(page) : `/api/documents/${id}/preview?t=${Date.parse(d.updatedAt) || 0}&${a11yQuery()}`);
  let viewerCtl = null; // visualizador próprio de PDF (se não carregar, usa o do browser)
  // «Anotar por parágrafos» (documentos que não são PDF): o modo fica guardado enquanto a página se redesenha
  const canParas = d.ext !== 'pdf' && d.textLength > 0;
  const paraKey = `jx.para.${id}`;
  let paraMode = canParas && (sessionStorage.getItem(paraKey) === '1' || !!params.frase); // com «frase» (vinda de «Onde mais aparece») abre já no texto, com a frase assinalada
  const paraFlag = (on) => {
    paraMode = on; sessionStorage.setItem(paraKey, on ? '1' : '0');
    const b = $('#bParas');
    if (b) { b.setAttribute('aria-pressed', String(on)); b.textContent = on ? 'Ver o documento original' : 'Anotar por parágrafos'; }
  };
  const setParaMode = async (on, focus = 0, phrase = '') => {
    paraFlag(on);
    const host = $('#viewerHost');
    host.classList.toggle('paramode', on);
    if (on) await mountParagraphs(host, { id, ann, focus, phrase, onSaved: () => refresh() });
    else host.innerHTML = `<iframe id="viewerFrame" title="Visualização do documento" src="${srcFor(+params.page || 0)}"></iframe>`;
  };
  const showPage = (page) => {
    if (paraMode) { paraFlag(false); $('#viewerHost').classList.remove('paramode'); }
    if (viewerCtl) viewerCtl.goto(page);
    else $('.viewer').innerHTML = `<iframe id="viewerFrame" title="Visualização do documento" src="${srcFor(page)}"></iframe>`;
    $('.viewer').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const saveHighlight = async (h) => {
    const v = await dialog({ title: 'Realçar e guardar excerto', text: `Página ${h.page}: «${h.quote.slice(0, 160)}${h.quote.length > 160 ? '…' : ''}»`, ok: 'Guardar realce',
      fields: `<div class="field"><label for="hl_cat">Categoria</label><select id="hl_cat" name="color">${catOptions(h.color)}</select></div>
        <div class="field"><label for="hl_note">Comentário (opcional)</label><input id="hl_note" name="note" maxlength="500" autocomplete="off"></div>` });
    if (!v) return;
    try {
      await api(`/documents/${id}/annotations`, jsonOpts('POST', { kind: 'excerpt', page: h.page, quote: h.quote, rects: h.rects, color: v.color || h.color, note: v.note }));
      toast('Realce guardado como excerto.');
      refresh();
    } catch (e) { toast(e.message, true); }
  };
  const extLinks = (ref) => officialLinks(ref, { tribunal: d.tribunal }).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join(' · ');
  const dd = (label, html) => `<div><dt>${label}</dt><dd>${html}</dd></div>`;
  const inTrash = !!d.deletedAt;

  /* ----- painel de metadados ----- */
  const show = () => {
    $('#meta').innerHTML = `
      ${inTrash ? `<div class="notice warn">Este documento está na lixeira. <button class="btn sm" id="bRestore">Restaurar</button></div>` : ''}
      <div class="actions main">
        <a class="btn primary" href="${fileUrl}?download=1">Descarregar</a>
        <button class="btn" id="bPrint">Imprimir</button>
        <button class="btn" id="bEdit">Editar ficha</button>
        <button class="btn" id="bFav" aria-pressed="${d.favorite}">${d.favorite ? '★ Remover dos favoritos' : '☆ Adicionar aos favoritos'}</button>
        <button class="btn" id="bCite">Citar</button>
        ${canParas ? `<button class="btn" id="bParas" aria-pressed="${paraMode}" title="Mostra o texto parágrafo a parágrafo, para guardar excertos com comentário">${paraMode ? 'Ver o documento original' : 'Anotar por parágrafos'}</button>` : ''}
        ${ttsAvailable() ? '<button class="btn" id="bListen">Ouvir a ficha</button>' : ''}
      </div>
      <div id="ocrBox"></div>
      <div class="meta">
        <div class="sec"><h3>Informação bibliográfica</h3><dl>
          ${dd('Natureza do documento', d.nature ? `<a class="chip nature" href="#/library?${qs({ natureIs: d.nature })}">${esc(d.nature)}</a>` : '')}
          ${dd('Autor(es)', d.authors.map((a) => `<a href="#/library?${qs({ authorIs: a })}">${esc(a)}</a>`).join('; '))}
          ${dd('Data de publicação', d.date ? esc(fmtDate(d.date)) : '<span class="muted">sem data</span>')}${dd('Fonte', esc(d.source))}${d.tribunal ? dd('Tribunal', `<a href="#/library?${qs({ tribunalIs: d.tribunal })}">${esc(d.tribunal)}</a>`) : ''}${d.relator ? dd('Relator(a)', `<a href="#/library?${qs({ relatorIs: d.relator })}">${esc(d.relator)}</a>`) : ''}
          ${d.identifiers.length ? dd('Identificadores', `<div class="chips">${d.identifiers.map((i) => `<a class="chip" href="#/search?${qs({ q: i.label.replace(/^Processo n\.º /, '') })}" title="Pesquisar este identificador">${esc(i.label)}</a>${i.type === 'processo' ? `<a class="chip" href="#/processo?${qs({ n: i.label.replace(/^Processo n\.º /, '') })}" title="Ver todas as peças deste processo, por ordem de data">Ver o processo</a>` : ''}`).join('')}</div><div class="hint" style="margin-top:6px">${d.identifiers.map((i) => extLinks(i)).filter(Boolean).join('<br>')}</div>`) : ''}</dl></div>
        <div class="sec"><h3>Classificação</h3><dl>
          ${dd('Palavras-chave', `<div class="chips">${kwChips(d.keywords)}</div>`)}
          ${dd('Categoria', d.category ? `<a href="#/library?${qs({ category: d.category })}">${esc(d.category)}</a>` : '')}
          ${dd('Etiquetas', `<div class="chips">${d.tags.map((t) => tagChip(t)).join('')}</div>`)}
          ${dd('Descrição', esc(d.description))}</dl></div>
        <div class="sec"><h3>Ficheiro</h3><dl>
          ${dd('Documento original', `${extBadge(d.ext)}${esc(d.fileName)}`)}
          ${dd('Detalhes', `${fmtSize(d.size)}${d.paged ? ` · ${plural(d.pageCount, 'página', 'páginas')}` : ''} · ${d.textLength.toLocaleString('pt-PT')} caracteres pesquisáveis<br>Adicionado a ${esc(fmtTs(d.createdAt))}`)}</dl>
          <details class="more"><summary>Detalhes adicionais</summary><dl>
            ${dd('Guardado por', d.savedBy ? esc(d.savedBy) : '<span class="muted">não indicado no ficheiro</span>')}
            ${dd('Ficheiro criado em', d.fileCreated ? esc(fmtDate(d.fileCreated)) : '<span class="muted">não indicado no ficheiro</span>')}
            <p class="hint">Estes dados vêm do próprio ficheiro e dizem quem o guardou e quando, não quem o escreveu nem quando foi publicado.</p></dl></details></div>
      </div>
      <div class="actions" style="padding-top:14px;border-top:1px solid var(--line)">
        <button class="btn" id="bRep">Substituir ficheiro</button>
        <button class="btn" id="bExp">Exportar referência</button>
        <button class="btn" id="bShare">Partilhar (pacote)</button>
        <button class="btn" id="bFocus" aria-pressed="false">Leitura focada</button>
        <button class="btn" id="bRemind">Lembrar-me de voltar a ver</button>
        <button class="btn" id="bCompare">Comparar com outro documento…</button>
        ${d.ext === 'pdf' && (drw.length || ann.some((a) => a.page > 0 && (a.rects?.length || a.note))) ? '<button class="btn" id="bAnnPdf">Descarregar PDF com realces</button>' : ''}
        ${inTrash ? '' : '<button class="btn danger" id="bDel">Enviar para a lixeira</button>'}
        <input type="file" id="repPick" class="sr" accept=".pdf,.docx,.doc,.txt" aria-label="Escolher o novo ficheiro">
      </div>`;
    $('#bEdit').onclick = edit;
    $('#bCite').onclick = () => citeDialog(d);
    if ($('#bParas')) $('#bParas').onclick = () => setParaMode(!paraMode);
    $('#bShare').onclick = () => download('/api/share/export?' + qs({ ids: id, name: d.title }));
    if ($('#bAnnPdf')) $('#bAnnPdf').onclick = () => download(`/api/documents/${id}/annotated.pdf`);
    const setFocus = (on) => {
      document.body.classList.toggle('focus-read', on);
      $('#bFocus')?.setAttribute('aria-pressed', String(on));
      if (on) { toast('Leitura focada. Carregue em Esc para sair.'); $('.viewer')?.scrollIntoView({ block: 'start' }); $('#focusExit')?.focus(); }
      else $('#bFocus')?.focus();
    };
    $('#bFocus').onclick = () => setFocus(true);
    $('#bRemind').onclick = async () => {
      const v = await deadlineDialog({ title: 'Voltar a ver: ' + d.title.slice(0, 120), kind: 'voltar a ver', remindDays: 0, note: '' }, { docId: +id });
      if (!v) return;
      try { await api('/deadlines', jsonOpts('POST', v)); toast('Lembrete guardado. Aparece no painel inicial na data indicada.'); refresh(); } catch (e) { toast(e.message, true); }
    };
    $('#focusExit').onclick = () => setFocus(false);
    if (window.__focusEsc) document.removeEventListener('keydown', window.__focusEsc);
    window.__focusEsc = (e) => { if (e.key === 'Escape' && document.body.classList.contains('focus-read') && !document.querySelector('dialog[open]')) setFocus(false); };
    document.addEventListener('keydown', window.__focusEsc);
    $('#bCompare').onclick = async () => { const o = await pickDocument('Comparar com…', { exclude: +id, text: `Vai comparar «${d.title}» com outro documento, para ver o que mudou.` }); if (o) go('/comparar', { a: id, b: o.id }); };
    const lis = $('#bListen');
    if (lis) lis.onclick = () => {
      if (speechSynthesis.speaking) return stopSpeaking();
      speak([d.title, d.authors.join(', '), d.nature, fmtDate(d.date), d.description && 'Descrição: ' + d.description, d.notes && 'Notas: ' + d.notes].filter(Boolean).join('. '));
    };
    $('#bExp').onclick = () => exportDialog('este documento', { ids: id });
    if ($('#bRestore')) $('#bRestore').onclick = async () => { await api('/trash/restore', jsonOpts('POST', { ids: [+id] })); invalidate(); toast('Documento restaurado.'); refresh(); };
    $('#bFav').onclick = async () => {
      try {
        d.favorite = (await api(`/documents/${id}/favorite`, jsonOpts('PUT', { favorite: !d.favorite }))).favorite;
        toast(d.favorite ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.');
        show();
      } catch (e) { toast(e.message, true); }
    };
    $('#bPrint').onclick = () => {
      if (d.ext === 'pdf') { window.open(fileUrl, '_blank', 'noopener'); toast('O PDF abriu num novo separador: use o botão de imprimir do visualizador.'); return; }
      try { const w = $('#viewerFrame').contentWindow; w.focus(); w.print(); } catch { window.open(srcFor(), '_blank', 'noopener'); }
    };
    if ($('#bDel')) $('#bDel').onclick = async () => {
      if (!(await confirmDlg('Enviar para a lixeira?', `“${d.title}” fica na lixeira durante 30 dias e pode ser restaurado nesse prazo.`, 'Enviar para a lixeira'))) return;
      try {
        await api('/documents/' + id, { method: 'DELETE' }); invalidate();
        go('/library');
        toast('Documento enviado para a lixeira.', false, { action: { label: 'Desfazer', run: async () => {
          await api('/trash/restore', jsonOpts('POST', { ids: [+id] }));
          invalidate(); toast('Restaurado.'); go('/doc/' + id);
        } } });
      } catch (e) { toast(e.message, true); }
    };
    $('#bRep').onclick = () => $('#repPick').click();
    $('#repPick').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!(await confirmDlg('Substituir o ficheiro?', `O ficheiro atual será substituído por “${file.name}” e o texto será indexado de novo. Os dados da ficha mantêm-se.`, 'Substituir ficheiro', false))) { e.target.value = ''; return; }
      const fd = new FormData(); fd.append('file', file);
      try {
        const r = await api(`/documents/${id}/file`, { method: 'POST', body: fd });
        r.warnings.forEach((w) => toast(w, true));
        toast('Ficheiro substituído com sucesso.');
        invalidate(); refresh();
      } catch (e) { toast(e.message, true); }
    };
    drawOcr();
  };

  /* ----- estado do OCR (e atualização automática enquanto decorre) ----- */
  let polling = false;
  function drawOcr() {
    const box = $('#ocrBox');
    if (!box) return;
    if (d.ocrStatus === 'pending' || d.ocrStatus === 'running') {
      box.innerHTML = `<div class="notice info"><span class="spin"></span><b>OCR em curso</b> ${esc(d.ocrProgress || 'na fila')}. O documento fica pesquisável quando terminar; pode continuar a trabalhar.</div>`;
      poll();
    } else if (d.ext === 'pdf' && (d.ocrStatus === 'needed' || d.ocrStatus === 'failed')) {
      box.innerHTML = `<div class="notice warn">${d.ocrStatus === 'failed' ? `A leitura por OCR falhou${d.ocrProgress ? ` (${esc(d.ocrProgress)})` : ''}. ` : 'Este PDF não tem texto pesquisável (foi digitalizado). '}<button class="btn sm" id="bOcr">Tornar pesquisável (OCR)</button></div>`;
      $('#bOcr').onclick = async () => {
        const cur = new Set(settings.ocrLangs);
        const v = await dialog({ title: 'Ler o texto por OCR', text: 'Escolha os idiomas do documento. Mais idiomas tornam a leitura mais lenta.', ok: 'Iniciar OCR',
          fields: '<div>' + Object.entries(settings.ocrLangsAvailable).map(([k, n]) => `<label class="check"><input type="checkbox" name="l_${k}" ${cur.has(k) ? 'checked' : ''}> ${esc(n)}</label>`).join('') + '</div>' });
        if (!v) return;
        const langs = Object.keys(v).filter((k) => k.startsWith('l_')).map((k) => k.slice(2));
        if (!langs.length) return toast('Escolha pelo menos um idioma.', true);
        try { await api(`/documents/${id}/ocr`, jsonOpts('POST', { langs })); d.ocrStatus = 'pending'; d.ocrProgress = ''; toast('OCR iniciado em segundo plano.'); drawOcr(); } catch (e) { toast(e.message, true); }
      };
    } else if (d.ocrStatus === 'done') {
      const weak = (d.ocrQuality >= 0 && d.ocrQuality < 70) || d.textLength < 40 * Math.max(d.pageCount, 1);
      box.innerHTML = weak
        ? `<div class="notice warn">O texto deste documento foi lido por OCR, mas a leitura ficou fraca (${d.ocrQuality >= 0 ? `só ${d.ocrQuality}% das palavras parecem certas` : 'quase não há texto'}). A pesquisa pode falhar neste documento. <button class="btn sm" id="bOcrRedo">Rever a leitura</button></div>`
        : '<div class="notice ok">O texto deste documento foi lido por OCR. Reveja citações importantes no original, porque o OCR pode errar.</div>';
      const b = $('#bOcrRedo');
      if (b) b.onclick = async () => { try { await api('/ocr/queue', jsonOpts('POST', { ids: [id], weak: true })); d.ocrStatus = 'pending'; d.ocrProgress = ''; toast('Revisão da leitura iniciada em segundo plano.'); drawOcr(); } catch (e) { toast(e.message, true); } };
    } else box.innerHTML = '';
  }
  async function poll() {
    if (polling) return;
    polling = true;
    while (live() && (d.ocrStatus === 'pending' || d.ocrStatus === 'running')) {
      await sleep(2500);
      if (!live()) break;
      try { Object.assign(d, await api('/documents/' + id)); } catch { break; }
      if (d.ocrStatus === 'done') { toast('OCR concluído: o documento é agora pesquisável.'); invalidate(); polling = false; return refresh(); }
      drawOcr();
    }
    polling = false;
  }

  /* ----- edição ----- */
  const edit = () => {
    $('#meta').innerHTML = `<form id="ef" novalidate>${metaFields(d, f)}
      <div class="actions"><button class="btn primary lg" type="submit">Guardar alterações</button><button class="btn lg" type="button" id="bCancel">Cancelar</button></div>
      <p><button class="btn" type="button" id="bSug">Sugerir dados a partir do conteúdo</button> ${aiSuggestButton(settings)}<br><span class="hint">Preenche apenas os campos vazios. Reveja sempre antes de guardar.</span></p></form>`;
    const form = bindMetaFields($('#ef'), d);
    $('#bCancel').onclick = show;
    bindAiSuggest($('#ef'), form, `/documents/${id}/ai-suggest`);
    $('#bSug').onclick = async () => {
      try { form.fill(await api(`/documents/${id}/suggest`, { method: 'POST' }), true); toast('Campos vazios preenchidos com sugestões. Reveja antes de guardar.'); } catch (e) { toast(e.message, true); }
    };
    $('#ef').onsubmit = async (e) => {
      e.preventDefault();
      if (!e.target.reportValidity()) return;
      try {
        Object.assign(d, await api('/documents/' + id, jsonOpts('PUT', form.read())));
        invalidate(); toast('Alterações guardadas.'); $('#docTitle').textContent = d.title; refresh();
      } catch (e) { toast(e.message, true); }
    };
  };

  /* ----- secções por baixo do visualizador ----- */
  const docLine = (r, extra = '') => `<a class="item" href="#/doc/${r.id}"><div class="t">${extBadge(r.ext)}${esc(r.title)}</div><div class="m">${[r.nature, r.author, fmtDate(r.date)].filter(Boolean).map(esc).join(' · ')}</div>${extra}</a>`;
  const hasLinks = links.cites.length || links.citedBy.length || links.external.length;
  view.innerHTML = `
    <a class="crumb" href="#/library">← Voltar à biblioteca</a>
    <div class="page-head"><h1 id="docTitle"></h1>${nearChip(near, 'doc')}<button class="btn focus-exit" id="focusExit" type="button">Sair da leitura focada (Esc)</button></div>
    <div class="docgrid">
      <div class="viewer" id="viewerHost">${d.ext === 'pdf' ? '<div class="loading"><span class="spin"></span>A abrir o documento…</div>' : paraMode ? '' : `<iframe id="viewerFrame" title="Visualização do documento" src="${srcFor(+params.page || 0)}"></iframe>`}</div>
      <aside class="card" id="meta" aria-label="Ficha do documento"></aside>
    </div>

    ${matches.length ? `<section class="related"><div class="section-title"><h2>Onde aparece “${esc(params.q)}”</h2></div>
      <div class="list">${matches.map((m) => `<button class="item matchitem" data-page="${m.page}"><div class="t">${d.paged ? `Página ${m.page}` : 'Trecho ' + m.page}</div><div class="m">${m.snippet}</div></button>`).join('')}</div>
      ${d.paged ? '<p class="hint">Clique numa página para a abrir no visualizador.</p>' : ''}</section>` : ''}

    <section class="related"><div class="section-title"><h2>Notas privadas</h2></div>
      <div class="card"><label class="sr" for="notes">Notas sobre este documento</label>
        <textarea id="notes" rows="5" maxlength="20000" placeholder="Apontamentos seus: argumentos, pontos a confirmar, onde usar este documento… As notas também entram na pesquisa.">${esc(d.notes)}</textarea>
        <div class="actions" style="margin-top:10px"><button class="btn primary" id="saveNotes">Guardar nota</button><span class="hint" id="notesMsg"></span></div></div></section>

    <section class="related"><div class="section-title"><h2>Excertos e notas de página</h2><a href="#/excertos">Ver todos os excertos</a></div>
      <div class="card"><form id="annForm">
        <div class="field"><label for="annQuote">Guardar um excerto (cole ou escreva a passagem do documento)</label><textarea id="annQuote" rows="3" maxlength="8000"></textarea></div>
        <div class="grid2"><div class="field"><label for="annPage">Página${d.paged ? '' : ' (opcional)'}</label><input id="annPage" inputmode="numeric" value="${esc(params.page || '')}"></div>
          <div class="field"><label for="annNote">Comentário (opcional)</label><input id="annNote" maxlength="500"></div></div>
        <div class="actions"><button class="btn primary" type="submit">Guardar excerto</button><button class="btn" type="button" id="annNoteBtn">Guardar só como nota da página</button></div></form>
        ${ann.some((a) => a.kind === 'excerpt') ? `<div class="field annfilter"><label for="annCat">Mostrar excertos</label><select id="annCat"><option value="">Todas as categorias</option>${Object.entries(CATS).map(([c, l]) => `<option value="${c}">${l} (${ann.filter((a) => a.kind === 'excerpt' && catOf(a.color) === c).length})</option>`).join('')}</select></div>` : ''}
        ${ann.length ? `<div class="actions" style="margin-top:14px"><button class="btn" id="annDocx" title="Um ficheiro Word só com as notas e os excertos deste documento, pela ordem do texto">Exportar as notas deste documento para Word</button></div>` : ''}
        ${ann.length ? `<div class="annlist">${ann.map((a) => `<div class="annitem" data-ann="${a.id}" data-cat="${a.kind === 'excerpt' ? catOf(a.color) : ''}">
          ${a.kind === 'excerpt' ? `${catChip(a.color)}<blockquote>“${esc(a.quote)}”</blockquote>` : '<span class="tag-ocr">Nota</span>'}
          ${a.note ? `<p>${a.kind === 'excerpt' ? '<b>Comentário:</b> ' : ''}${esc(a.note)}</p>` : ''}
          <div class="actions">${a.page ? `<span class="muted">Página ${a.page}</span>${d.paged ? `<button class="btn sm" data-gopage="${a.page}">Ir para a página</button>` : ''}` : ''}
            ${a.kind === 'excerpt' ? `<label class="sr" for="cat${a.id}">Categoria do excerto</label><select class="catsel" id="cat${a.id}" data-setcat="${a.id}">${catOptions(a.color)}</select><button class="btn sm" data-copyann="${a.id}">Copiar com citação</button>${canParas ? `<button class="btn sm" data-gopara="${a.id}">Ver no texto</button>` : ''}<button class="btn sm" data-clause="${a.id}">Guardar como cláusula</button>` : ''}<button class="btn sm danger" data-delann="${a.id}">Apagar</button></div></div>`).join('')}</div>` : ''}</div></section>

    ${arts.length ? `<section class="related"><div class="section-title"><h2>Artigos citados neste documento</h2><a href="#/artigos">Ver todos</a></div>
      <div class="card"><div class="chips">${arts.map((a) => `<a class="chip" href="#/library?artigo=${encodeURIComponent(a.codeKey + '~' + a.art)}" title="Documentos que citam este artigo">${esc(a.codeLabel)}, art. ${esc(a.art.toUpperCase())}.º${a.n > 1 ? ' (×' + a.n + ')' : ''}</a>`).join('')}</div>
      <p class="hint">Reconhecidos automaticamente a partir do texto; confirme sempre no documento.</p></div></section>` : ''}

    <section class="related"><details class="card" id="decBox" ${dec || d.nature === 'Jurisprudência' ? 'open' : ''}><summary><b>Ficha de decisão</b> (questão, decisão e fundamento)</summary>
      <form id="decForm" style="margin-top:12px">
        <div class="field"><label for="dc_q">Questão decidida</label><textarea id="dc_q" name="question" rows="2" maxlength="2000">${esc(dec?.question || '')}</textarea></div>
        <div class="grid2"><div class="field"><label for="dc_o">Decisão</label><select id="dc_o" name="outcome"><option value="">—</option>${['Procedente', 'Parcialmente procedente', 'Improcedente', 'Provido', 'Parcialmente provido', 'Não provido', 'Confirmada', 'Revogada', 'Anulada', 'Outra'].map((o) => `<option ${o === dec?.outcome ? 'selected' : ''}>${o}</option>`).join('')}</select></div>
          <div class="field"><label for="dc_n">Normas aplicadas</label><input id="dc_n" name="norms" maxlength="1000" value="${esc(dec?.norms || '')}" placeholder="Por exemplo: arts. 483.º e 798.º do Código Civil"></div></div>
        <div class="field"><label for="dc_g">Fundamento</label><textarea id="dc_g" name="grounds" rows="4" maxlength="8000">${esc(dec?.grounds || '')}</textarea></div>
        <div class="actions"><button class="btn primary" type="submit">Guardar ficha de decisão</button><button class="btn" type="button" id="decSuggest" title="Lê o texto do documento e propõe a decisão, a questão e as normas">Sugerir a partir do texto</button><a class="btn" href="#/decisoes">Comparar decisões</a><span class="hint" id="decMsg" aria-live="polite"></span></div></form></details></section>

    <section class="related"><div class="section-title"><h2>Prazos deste documento</h2><a href="#/prazos">Ver todos os prazos</a></div>
      <div class="card">${dls.length ? `<div class="list">${dls.map((x) => `<div class="item rowitem"><div class="grow"><div class="t">${x.done ? '<s>' : ''}${esc(x.title)}${x.done ? '</s>' : ''}</div><div class="m">${esc(fmtDate(x.date))} · ${esc(x.kind)}${x.done ? ' · concluído' : ''}${x.note ? ' · ' + esc(x.note) : ''}</div></div></div>`).join('')}</div>` : '<span class="muted">Nenhum prazo associado a este documento.</span>'}
        <div class="actions" style="margin-top:12px"><button class="btn" id="addDl">Adicionar prazo</button></div></div></section>

    ${settings.aiEnabled ? `<section class="related"><div class="section-title"><h2>Assistente (opcional)</h2><a href="#/manutencao">Definições</a></div>
      <div class="card"><p class="hint">O assistente corre neste computador e lê o texto deste documento; nada sai daqui. As respostas podem ter erros: confirme sempre no documento.</p>
        <div class="actions"><button class="btn" id="aiSum">Resumir este documento</button><button class="btn" id="aiPlain" title="Um texto curto, sem jargão, do que estava em causa e do que foi decidido, para explicar a quem não é jurista">Explicar em linguagem simples</button></div>
        <div class="field" style="margin-top:14px"><label for="aiQ">Pergunta sobre este documento</label><input id="aiQ" maxlength="500" autocomplete="off" placeholder="Por exemplo: qual é o prazo previsto?"></div>
        <button class="btn primary" id="aiAsk">Perguntar</button><div id="aiOut" aria-live="polite" style="margin-top:14px"></div></div></section>` : ''}

    <section class="related"><div class="section-title"><h2>Coleções</h2><a href="#/colecoes">Gerir coleções</a></div>
      <div class="card"><div class="chips" id="colChips">${d.collections.length ? d.collections.map((c) => `<span class="chip savedchip"><a href="#/library?collection=${c.id}">${esc(c.name)}</a><button type="button" class="chipx" data-rm="${c.id}" aria-label="Retirar da coleção ${esc(c.name)}">Retirar</button></span>`).join('') : '<span class="muted">Este documento não está em nenhuma coleção.</span>'}</div>
        <div class="actions" style="margin-top:12px"><button class="btn" id="addCol">Adicionar a uma coleção</button></div></div></section>

    ${hasLinks ? `<section class="related"><div class="section-title"><h2>Ligações jurídicas</h2>${links.cites.length || links.citedBy.length ? `<a href="#/mapa?focus=${id}">Ver no mapa de citações</a>` : ''}</div>
      ${links.cites.length ? `<h3 class="subh">Cita (na biblioteca)</h3><div class="list">${links.cites.map((r) => docLine(r)).join('')}</div>` : ''}
      ${links.citedBy.length ? `<h3 class="subh">Citado por</h3><div class="list">${links.citedBy.map((r) => docLine(r)).join('')}</div>` : ''}
      ${links.external.length ? `<h3 class="subh">Outras referências citadas (não estão na biblioteca)</h3><div class="list">${links.external.map((x) => { const l = officialLinks(x)[0]; const c = x.check; const old = c && Date.now() - Date.parse(c.checkedAt) > 180 * 864e5;
        return `<div class="item rowitem"><div class="grow">${l ? `<a href="${esc(l.url)}" target="_blank" rel="noopener" title="${esc(l.label)}">${esc(x.label)}</a>` : esc(x.label)}
          <div class="m">${c ? `<b>${esc(c.status)}</b>, confirmado por si a ${esc(fmtDate(c.checkedAt))}${old ? ' (há mais de 6 meses: confirme outra vez)' : ''}${c.note ? ' · ' + esc(c.note) : ''}` : 'Vigência ainda não confirmada por si.'}</div></div>
          <button class="btn sm" data-dip="${esc(x.key)}" data-label="${esc(x.label)}">Registar vigência</button></div>`; }).join('')}</div><p class="hint">Reconhecidas automaticamente a partir do texto; confirme sempre no documento. A aplicação <b>não</b> verifica sozinha se um diploma está em vigor: abra a ligação oficial e registe aqui o que confirmou.</p>` : ''}</section>` : ''}

    ${sim.length ? `<section class="related"><div class="section-title"><h2>Documentos com texto semelhante</h2></div><div class="list">${sim.map((r) => docLine(r, `<div class="reason">termos em comum: ${esc(r.sharedTerms.join(', '))}</div>`)).join('')}</div></section>` : ''}

    <section class="related"><div class="section-title"><h2>Documentos relacionados</h2></div>
      ${rel.length ? `<div class="list">${rel.map((r) => {
        const why = [r.shared.authors.length && 'mesmo autor: ' + r.shared.authors.join(', '), r.shared.keywords.length && 'palavras-chave em comum: ' + r.shared.keywords.join(', '), r.shared.category && 'categoria: ' + r.shared.category, r.shared.tags.length && 'etiquetas: ' + r.shared.tags.join(', ')].filter(Boolean).join(' · ');
        return docLine(r, `<div class="reason">${esc(why)}</div>`);
      }).join('')}</div>` : '<div class="list"><p class="none">Não há outros documentos com autores, palavras-chave ou categoria em comum. Quanto mais completas as fichas, melhores as sugestões.</p></div>'}
    </section>

    <section class="related"><details id="histBox" class="card"><summary>Histórico de alterações desta ficha</summary><div id="histBody" class="hint" style="margin-top:12px">A carregar…</div></details></section>`;
  $('#docTitle').textContent = d.title;
  show();

  $$('.matchitem').forEach((b) => (b.onclick = () => d.paged && showPage(+b.dataset.page)));
  $('#saveNotes').onclick = async () => {
    try {
      await api(`/documents/${id}/notes`, jsonOpts('PUT', { notes: $('#notes').value }));
      $('#notesMsg').textContent = 'Nota guardada às ' + new Date().toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) + '.';
    } catch (e) { toast(e.message, true); }
  };
  const onA11y = () => {
    if (!live()) return window.removeEventListener('a11y-change', onA11y);
    if (d.ext !== 'pdf' && $('#viewerFrame')) $('#viewerFrame').src = srcFor();
  };
  window.addEventListener('a11y-change', onA11y);

  const addAnn = async (kind) => {
    const body = { kind, page: $('#annPage').value.trim(), quote: kind === 'excerpt' ? $('#annQuote').value : '', note: kind === 'note' ? ($('#annNote').value || $('#annQuote').value) : $('#annNote').value };
    try { await api(`/documents/${id}/annotations`, jsonOpts('POST', body)); toast(kind === 'excerpt' ? 'Excerto guardado.' : 'Nota guardada.'); refresh(); } catch (e) { toast(e.message, true); }
  };
  $('#annForm').onsubmit = (e) => { e.preventDefault(); addAnn('excerpt'); };
  $('#annNoteBtn').onclick = () => addAnn('note');
  if ($('#annDocx')) $('#annDocx').onclick = () => { download(`/api/documents/${id}/notes.docx?style=${currentStyle()}`); toast('O ficheiro Word vai ser descarregado, com a citação do documento e as notas pela ordem do texto.'); };
  $$('[data-gopara]').forEach((b) => (b.onclick = () => setParaMode(true, +b.dataset.gopara)));
  if (paraMode) setParaMode(true, 0, params.frase || '');
  $$('[data-gopage]').forEach((b) => (b.onclick = () => showPage(+b.dataset.gopage)));
  // categorias dos excertos: filtrar a lista e mudar a categoria (muda também a cor do realce no PDF)
  if ($('#annCat')) $('#annCat').onchange = (e) => $$('.annitem[data-cat]').forEach((it) => { it.hidden = !!e.target.value && it.dataset.cat !== e.target.value; });
  $$('[data-setcat]').forEach((s) => (s.onchange = async () => {
    const a = ann.find((x) => String(x.id) === s.dataset.setcat);
    try {
      await api('/annotations/' + a.id, jsonOpts('PUT', { page: a.page, quote: a.quote, note: a.note, color: s.value }));
      toast('Categoria alterada para «' + CATS[s.value] + '».'); refresh();
    } catch (e) { toast(e.message, true); }
  }));
  $$('[data-copyann]').forEach((b) => (b.onclick = async () => {
    const a = ann.find((x) => String(x.id) === b.dataset.copyann);
    const t = excerptText({ ...a, title: d.title, author: d.author, nature: d.nature, date: d.date, source: d.source }, currentStyle());
    try { await navigator.clipboard.writeText(t); toast('Excerto copiado com a citação.'); } catch { toast('Não foi possível copiar automaticamente.', true); }
  }));
  $$('[data-delann]').forEach((b) => (b.onclick = async () => {
    if (!(await confirmDlg('Apagar?', 'O excerto ou nota é apagado; o documento não é afetado.', 'Apagar'))) return;
    await api('/annotations/' + b.dataset.delann, { method: 'DELETE' }); toast('Apagado.'); refresh();
  }));
  $('#histBox').ontoggle = async (e) => {
    if (!e.target.open || e.target.dataset.loaded) return;
    e.target.dataset.loaded = '1';
    try {
      const h = await api(`/documents/${id}/history`);
      $('#histBody').innerHTML = h.length ? `<table class="docs"><thead><tr><th>Quando</th><th>Campo</th><th>Alteração</th></tr></thead><tbody>${h.map((x) => `<tr><td style="white-space:nowrap">${esc(fmtDateTime(x.at))}</td><td>${esc(x.field)}</td><td>${x.old ? `<s>${esc(x.old)}</s> → ` : ''}${esc(x.new)}</td></tr>`).join('')}</tbody></table>` : 'Sem alterações registadas.';
    } catch (e) { $('#histBody').textContent = e.message; }
  };

  // visualizador de PDF próprio (se falhar, usa o do browser)
  if (d.ext === 'pdf') {
    mountPdfViewer($('#viewerHost'), {
      url: `${fileUrl}?t=${Date.parse(d.updatedAt) || 0}`, page: +params.page || +sessionStorage.getItem(`jx.pdf.${id}`) || 1, query: params.q || '', phrase: params.frase || '',
      annotations: ann, drawings: drw, onHighlight: saveHighlight,
      onStroke: async (s) => { try { return await api(`/documents/${id}/drawings`, jsonOpts('POST', s)); } catch (e) { toast(e.message, true); throw e; } },
      onDeleteStroke: async (sid) => { try { await api(`/drawings/${sid}`, { method: 'DELETE' }); } catch (e) { toast(e.message, true); throw e; } }, onPage: (n) => sessionStorage.setItem(`jx.pdf.${id}`, n),
    }).then((c) => { if (live()) viewerCtl = c; else c.destroy(); }).catch(() => {
      if (live()) $('#viewerHost').innerHTML = `<iframe id="viewerFrame" title="Visualização do documento" src="${pdfSrc(+params.page || 0)}"></iframe>`;
    });
  }
  $$('[data-dip]').forEach((b) => (b.onclick = async () => {
    const cur = links.external.find((x) => x.key === b.dataset.dip)?.check;
    const v = await dialog({ title: 'Vigência de ' + b.dataset.label, text: 'Confirme no site oficial (Diário da República ou EUR-Lex) e registe aqui o resultado, com a data de hoje.', ok: 'Guardar',
      fields: `<div class="field"><label for="dp_s">Estado</label><select id="dp_s" name="status">${['em vigor', 'alterado', 'revogado'].map((s) => `<option ${s === (cur?.status || 'em vigor') ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
        <div class="field"><label for="dp_n">Nota (opcional)</label><input id="dp_n" name="note" maxlength="500" value="${esc(cur?.note || '')}"></div>` });
    if (!v) return;
    try { await api('/diploma-checks', jsonOpts('PUT', { key: b.dataset.dip, status: v.status, note: v.note })); toast('Vigência registada.'); refresh(); } catch (e) { toast(e.message, true); }
  }));
  $('#decSuggest').onclick = async () => {
    try {
      const sug = await api(`/documents/${id}/decision/suggest`);
      const map = { question: '#dc_q', outcome: '#dc_o', grounds: '#dc_g', norms: '#dc_n' };
      let filled = 0;
      for (const [k, sel] of Object.entries(map)) {
        const el = $(sel);
        if (sug[k] && !el.value.trim()) { el.value = sug[k]; el.classList.add('suggested'); filled++; } // nunca substitui o que já escreveu
      }
      $('#decMsg').textContent = filled ? `Sugestão preenchida em ${plural(filled, 'campo', 'campos')} (marcados a amarelo). É um palpite: confirme no documento e corrija antes de guardar.` : 'Não encontrei nada para sugerir, ou os campos já estão preenchidos.';
    } catch (e) { toast(e.message, true); }
  };
  $('#decForm').onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    try { const r = await api(`/documents/${id}/decision`, jsonOpts('PUT', v)); $('#decMsg').textContent = r.saved ? 'Ficha guardada.' : 'Ficha vazia: nada guardado.'; } catch (e) { toast(e.message, true); }
  };
  $('#addDl').onclick = async () => {
    const v = await deadlineDialog({}, { docId: +id });
    if (!v) return;
    try { await api('/deadlines', jsonOpts('POST', v)); toast('Prazo guardado.'); refresh(); } catch (e) { toast(e.message, true); }
  };
  $$('[data-clause]').forEach((b) => (b.onclick = async () => {
    const a = ann.find((x) => String(x.id) === b.dataset.clause);
    const v = await dialog({ title: 'Guardar como cláusula', text: 'Fica no banco de cláusulas, para a reutilizar noutros documentos.', ok: 'Guardar cláusula',
      fields: `<div class="field"><label for="cl_t">Nome</label><input id="cl_t" name="title" required maxlength="200" value="${esc(d.title.slice(0, 80))}"></div>
        <div class="field"><label for="cl_c">Categoria (opcional)</label><input id="cl_c" name="category" maxlength="100"></div>
        <div class="field"><label for="cl_b">Texto</label><textarea id="cl_b" name="body" rows="5">${esc(a.quote)}</textarea></div>` });
    if (!v) return;
    try { await api('/clauses', jsonOpts('POST', { ...v, sourceDocId: +id })); toast('Cláusula guardada.'); } catch (e) { toast(e.message, true); }
  }));
  /** Para cada frase da resposta, a passagem do documento mais parecida (ou o aviso de que não há), para conferir depressa. */
  const supportHtml = (list) => {
    if (!list?.length) return '';
    const bad = list.filter((x) => !x.supported).length;
    return `<details style="margin-top:10px" ${bad ? 'open' : ''}><summary>Confirmar no documento${bad ? ` — ${plural(bad, 'frase sem passagem correspondente', 'frases sem passagem correspondente')}` : ''}</summary>
      <ol class="plain">${list.map((x) => `<li><b>${esc(x.sentence)}</b><br>${x.supported
        ? `<span class="snip">${x.page ? `<a href="#/doc/${id}?${qs({ page: x.page })}">p. ${x.page}</a> · ` : ''}«${esc(x.passage)}»</span>`
        : '<span class="notice warn" style="display:block;margin:4px 0;padding:4px 10px">Sem passagem correspondente no documento: confirme ou apague esta frase.</span>'}</li>`).join('')}</ol>
      <p class="hint">Comparação automática por palavras: uma passagem parecida não prova que a frase esteja certa. Leia sempre a passagem.</p></details>`;
  };
  const aiRun = async (body, btn, aviso = '') => {
    const out = $('#aiOut');
    btn.disabled = true;
    out.innerHTML = '<span class="spin"></span>O assistente está a ler o documento… pode demorar um minuto.';
    try {
      const r = await api(`/documents/${id}/ai`, jsonOpts('POST', body));
      out.innerHTML = `<div class="notice info"><b>Resposta do assistente (${esc(r.model)})</b> — gerada por inteligência artificial, confirme no documento.${aviso ? `<br><b>${esc(aviso)}</b>` : ''}<p style="margin:8px 0 0;white-space:pre-wrap">${esc(r.answer)}</p>${r.truncated ? '<p class="hint">O documento é longo: o assistente leu o início e o fim.</p>' : ''}<button class="btn sm" id="aiCopy" style="margin-top:8px">Copiar resposta</button>${supportHtml(r.support)}</div>`;
      $('#aiCopy').onclick = async () => { try { await navigator.clipboard.writeText(r.answer); toast('Resposta copiada.'); } catch { toast('Não foi possível copiar automaticamente.', true); } };
    } catch (e) { out.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; }
    btn.disabled = false;
  };
  if ($('#aiSum')) {
    $('#aiSum').onclick = (e) => aiRun({ task: 'resumo' }, e.target);
    $('#aiPlain').onclick = (e) => aiRun({ task: 'simples' }, e.target, 'Explicação em linguagem simples, para rever e adaptar antes de a enviar a um cliente.');
    $('#aiAsk').onclick = (e) => aiRun({ task: 'pergunta', question: $('#aiQ').value }, e.target);
  }

  $('#addCol').onclick = async () => {
    const c = await collectionDialog('Este documento será adicionado à coleção.');
    if (!c) return;
    try {
      await api('/bulk', jsonOpts('POST', { ids: [+id], action: 'addToCollection', ...(c.id ? { value: c.id } : { newName: c.newName }) }));
      toast('Adicionado à coleção.'); refresh();
    } catch (e) { toast(e.message, true); }
  };
  $$('[data-rm]').forEach((b) => (b.onclick = async () => {
    try { await api(`/collections/${b.dataset.rm}/docs`, jsonOpts('DELETE', { ids: [+id] })); toast('Retirado da coleção.'); refresh(); } catch (e) { toast(e.message, true); }
  }));
}
