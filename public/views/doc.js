import { view, $, $$, esc, qs, plural, api, jsonOpts, dialog, confirmDlg, toast, getFacets, invalidate, go, refresh, sleep, extBadge, fmtDate, fmtTs, fmtSize, fmtDateTime, kwChips } from '../core.js';
import { metaFields, bindMetaFields, exportDialog, collectionDialog, citeDialog } from '../components.js';

export default async function docView({ params, args, live }) {
  const id = args[0];
  const [d, f, rel, links] = await Promise.all([api('/documents/' + id), getFacets(), api(`/documents/${id}/related`), api(`/documents/${id}/links`)]);
  const matches = params.q ? await api(`/documents/${id}/matches?${qs({ q: params.q })}`) : [];
  if (!live()) return;

  const fileUrl = `/api/documents/${id}/file`;
  const pdfSrc = (page) => `${fileUrl}?t=${Date.parse(d.updatedAt) || 0}#${page ? `page=${page}&` : ''}toolbar=1&navpanes=0&view=FitH`;
  const srcFor = (page) => (d.ext === 'pdf' ? pdfSrc(page) : `/api/documents/${id}/preview?t=${Date.parse(d.updatedAt) || 0}`);
  const showPage = (page) => {
    $('.viewer').innerHTML = `<iframe id="viewerFrame" title="Visualização do documento" src="${srcFor(page)}"></iframe>`;
    $('.viewer').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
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
      </div>
      <div id="ocrBox"></div>
      <div class="meta">
        <div class="sec"><h3>Informação bibliográfica</h3><dl>
          ${dd('Natureza do documento', d.nature ? `<a class="chip nature" href="#/library?${qs({ natureIs: d.nature })}">${esc(d.nature)}</a>` : '')}
          ${dd('Autor(es)', d.authors.map((a) => `<a href="#/library?${qs({ authorIs: a })}">${esc(a)}</a>`).join('; '))}
          ${dd('Data de publicação', esc(fmtDate(d.date)))}${dd('Fonte', esc(d.source))}
          ${d.identifiers.length ? dd('Identificadores', `<div class="chips">${d.identifiers.map((i) => `<a class="chip" href="#/search?${qs({ q: i.label.replace(/^Processo n\.º /, '') })}" title="Pesquisar este identificador">${esc(i.label)}</a>`).join('')}</div>`) : ''}</dl></div>
        <div class="sec"><h3>Classificação</h3><dl>
          ${dd('Palavras-chave', `<div class="chips">${kwChips(d.keywords)}</div>`)}
          ${dd('Categoria', d.category ? `<a href="#/library?${qs({ category: d.category })}">${esc(d.category)}</a>` : '')}
          ${dd('Etiquetas', `<div class="chips">${d.tags.map((t) => `<a class="chip tag" href="#/library?${qs({ tagIs: t })}">${esc(t)}</a>`).join('')}</div>`)}
          ${dd('Descrição', esc(d.description))}</dl></div>
        <div class="sec"><h3>Ficheiro</h3><dl>
          ${dd('Documento original', `${extBadge(d.ext)}${esc(d.fileName)}`)}
          ${dd('Detalhes', `${fmtSize(d.size)}${d.paged ? ` · ${plural(d.pageCount, 'página', 'páginas')}` : ''} · ${d.textLength.toLocaleString('pt-PT')} caracteres pesquisáveis<br>Adicionado a ${esc(fmtTs(d.createdAt))}`)}</dl></div>
      </div>
      <div class="actions" style="padding-top:14px;border-top:1px solid var(--line)">
        <button class="btn" id="bRep">Substituir ficheiro</button>
        <button class="btn" id="bExp">Exportar referência</button>
        ${inTrash ? '' : '<button class="btn danger" id="bDel">Enviar para a lixeira</button>'}
        <input type="file" id="repPick" class="sr" accept=".pdf,.docx,.doc,.txt" aria-label="Escolher o novo ficheiro">
      </div>`;
    $('#bEdit').onclick = edit;
    $('#bCite').onclick = () => citeDialog(d);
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
      try { await api('/documents/' + id, { method: 'DELETE' }); invalidate(); toast('Documento enviado para a lixeira.'); go('/library'); } catch (e) { toast(e.message, true); }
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
      } catch (err) { toast(err.message, true); }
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
        try { await api(`/documents/${id}/ocr`, { method: 'POST' }); d.ocrStatus = 'pending'; d.ocrProgress = ''; toast('OCR iniciado em segundo plano.'); drawOcr(); } catch (e) { toast(e.message, true); }
      };
    } else if (d.ocrStatus === 'done') {
      box.innerHTML = '<div class="notice ok">O texto deste documento foi lido por OCR. Reveja citações importantes no original, porque o OCR pode errar.</div>';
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
      <p><button class="btn" type="button" id="bSug">Sugerir dados a partir do conteúdo</button><br><span class="hint">Preenche apenas os campos vazios. Reveja sempre antes de guardar.</span></p></form>`;
    const form = bindMetaFields($('#ef'), d);
    $('#bCancel').onclick = show;
    $('#bSug').onclick = async () => {
      try { form.fill(await api(`/documents/${id}/suggest`, { method: 'POST' }), true); toast('Campos vazios preenchidos com sugestões. Reveja antes de guardar.'); } catch (e) { toast(e.message, true); }
    };
    $('#ef').onsubmit = async (e) => {
      e.preventDefault();
      if (!e.target.reportValidity()) return;
      try {
        Object.assign(d, await api('/documents/' + id, jsonOpts('PUT', form.read())));
        invalidate(); toast('Alterações guardadas.'); $('#docTitle').textContent = d.title; refresh();
      } catch (err) { toast(err.message, true); }
    };
  };

  /* ----- secções por baixo do visualizador ----- */
  const docLine = (r, extra = '') => `<a class="item" href="#/doc/${r.id}"><div class="t">${extBadge(r.ext)}${esc(r.title)}</div><div class="m">${[r.nature, r.author, fmtDate(r.date)].filter(Boolean).map(esc).join(' · ')}</div>${extra}</a>`;
  const hasLinks = links.cites.length || links.citedBy.length || links.external.length;
  view.innerHTML = `
    <a class="crumb" href="#/library">← Voltar à biblioteca</a>
    <div class="page-head"><h1 id="docTitle"></h1></div>
    <div class="docgrid">
      <div class="viewer"><iframe id="viewerFrame" title="Visualização do documento" src="${srcFor(+params.page || 0)}"></iframe></div>
      <aside class="card" id="meta" aria-label="Ficha do documento"></aside>
    </div>

    ${matches.length ? `<section class="related"><div class="section-title"><h2>Onde aparece “${esc(params.q)}”</h2></div>
      <div class="list">${matches.map((m) => `<button class="item matchitem" data-page="${m.page}"><div class="t">${d.paged ? `Página ${m.page}` : 'Trecho ' + m.page}</div><div class="m">${m.snippet}</div></button>`).join('')}</div>
      ${d.paged ? '<p class="hint">Clique numa página para a abrir no visualizador.</p>' : ''}</section>` : ''}

    <section class="related"><div class="section-title"><h2>Notas privadas</h2></div>
      <div class="card"><label class="sr" for="notes">Notas sobre este documento</label>
        <textarea id="notes" rows="5" maxlength="20000" placeholder="Apontamentos seus: argumentos, pontos a confirmar, onde usar este documento… As notas também entram na pesquisa.">${esc(d.notes)}</textarea>
        <div class="actions" style="margin-top:10px"><button class="btn primary" id="saveNotes">Guardar nota</button><span class="hint" id="notesMsg"></span></div></div></section>

    <section class="related"><div class="section-title"><h2>Coleções</h2><a href="#/colecoes">Gerir coleções</a></div>
      <div class="card"><div class="chips" id="colChips">${d.collections.length ? d.collections.map((c) => `<span class="chip savedchip"><a href="#/library?collection=${c.id}">${esc(c.name)}</a><button type="button" class="chipx" data-rm="${c.id}" aria-label="Retirar da coleção ${esc(c.name)}">Retirar</button></span>`).join('') : '<span class="muted">Este documento não está em nenhuma coleção.</span>'}</div>
        <div class="actions" style="margin-top:12px"><button class="btn" id="addCol">Adicionar a uma coleção</button></div></div></section>

    ${hasLinks ? `<section class="related"><div class="section-title"><h2>Ligações jurídicas</h2></div>
      ${links.cites.length ? `<h3 class="subh">Cita (na biblioteca)</h3><div class="list">${links.cites.map((r) => docLine(r)).join('')}</div>` : ''}
      ${links.citedBy.length ? `<h3 class="subh">Citado por</h3><div class="list">${links.citedBy.map((r) => docLine(r)).join('')}</div>` : ''}
      ${links.external.length ? `<h3 class="subh">Outras referências citadas (não estão na biblioteca)</h3><div class="chips">${links.external.map((x) => `<span class="chip">${esc(x.label)}</span>`).join('')}</div><p class="hint">Reconhecidas automaticamente a partir do texto; confirme sempre no documento.</p>` : ''}</section>` : ''}

    <section class="related"><div class="section-title"><h2>Documentos relacionados</h2></div>
      ${rel.length ? `<div class="list">${rel.map((r) => {
        const why = [r.shared.authors.length && 'mesmo autor: ' + r.shared.authors.join(', '), r.shared.keywords.length && 'palavras-chave em comum: ' + r.shared.keywords.join(', '), r.shared.category && 'categoria: ' + r.shared.category, r.shared.tags.length && 'etiquetas: ' + r.shared.tags.join(', ')].filter(Boolean).join(' · ');
        return docLine(r, `<div class="reason">${esc(why)}</div>`);
      }).join('')}</div>` : '<div class="list"><p class="none">Não há outros documentos com autores, palavras-chave ou categoria em comum. Quanto mais completas as fichas, melhores as sugestões.</p></div>'}
    </section>`;
  $('#docTitle').textContent = d.title;
  show();

  $$('.matchitem').forEach((b) => (b.onclick = () => d.paged && showPage(+b.dataset.page)));
  $('#saveNotes').onclick = async () => {
    try {
      await api(`/documents/${id}/notes`, jsonOpts('PUT', { notes: $('#notes').value }));
      $('#notesMsg').textContent = 'Nota guardada às ' + new Date().toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' }) + '.';
    } catch (e) { toast(e.message, true); }
  };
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
