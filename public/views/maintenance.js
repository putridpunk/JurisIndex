import { forgetUpdate } from '../updatecheck.js';
import { view, $, $$, esc, plural, api, jsonOpts, confirmDlg, toast, refresh, download, sleep, fmtDateTime, fmtSize, getSettings, TAG_COLORS, tagKey } from '../core.js';

export default async function maintenance({ live }) {
  const [stats, jobs, auto, settings, lastInt, facets] = await Promise.all([api('/stats'), api('/jobs'), api('/autobackup'), getSettings(true), api('/integrity/last'), api('/facets')]);
  if (!live()) return;
  const watch = jobs.watch;
  const cfg = watch.config;
  const days = stats.lastBackup ? Math.floor((Date.now() - new Date(stats.lastBackup)) / 864e5) : null;
  const ab = auto.config, last = auto.last;
  const langs = new Set(settings.ocrLangs);

  view.innerHTML = `
    <div class="page-head"><div><h1>Manutenção</h1><p>Cópias de segurança, importação automática, leitura de documentos digitalizados, partilha e outras ferramentas.</p></div>
      <div class="actions"><a class="btn" href="#/diagnostico">Diagnóstico</a></div></div>
    <div class="maint">
      <section class="card"><h2>Cópia de segurança</h2>
        <p>${stats.lastBackup ? `Última cópia: <b>${esc(fmtDateTime(stats.lastBackup))}</b>${days > 30 ? ' (há mais de 30 dias)' : ''}.` : '<b>Ainda não fez nenhuma cópia de segurança.</b>'} Guarde as cópias num disco externo ou noutro serviço, não só neste computador.</p>
        <div class="actions"><button class="btn primary lg" id="bBackup">Criar cópia de segurança (ficheiro .zip)</button></div>
        <p class="hint">Um único ficheiro com tudo. Para bibliotecas grandes, prefira a cópia automática abaixo, que só copia o que é novo.</p>
        <h3 class="subh">Restaurar de um ficheiro .zip</h3>
        <p class="hint">Substitui a biblioteca atual. A atual não é apagada: fica guardada numa pasta à parte, dentro da pasta de dados.</p>
        <button class="btn" id="bRestore">Escolher ficheiro de cópia…</button><input type="file" id="restorePick" class="sr" accept=".zip" aria-label="Ficheiro de cópia de segurança">
        <h3 class="subh">Juntar à minha biblioteca</h3>
        <p class="hint">Acrescenta só o que falta (documentos, notas, excertos, desenhos, favoritos, coleções e prazos) e <b>não substitui nada</b>. Os documentos que já tem não se repetem.</p>
        <button class="btn" id="bMerge">Juntar uma cópia (.zip)…</button><input type="file" id="mergePick" class="sr" accept=".zip" aria-label="Ficheiro de cópia de segurança a juntar"></section>

      <section class="card" id="trocar"><h2>Levar a biblioteca para outro computador</h2>
        <p>A aplicação não sincroniza sozinha: leva-se a biblioteca numa cópia de segurança. Instale o JurisIndex no outro computador e siga estes passos.</p>
        <ol class="passos">
          <li><b>No computador onde está a biblioteca:</b> carregue em «Criar cópia de segurança (ficheiro .zip)» e guarde o ficheiro num disco externo, numa pen ou noutro serviço à sua escolha. Se a biblioteca for grande, use antes a «Cópia automática para uma pasta», que só copia o que é novo.</li>
          <li><b>No outro computador, se ainda não tem documentos:</b> use «Restaurar de um ficheiro .zip» (ou «Restaurar a partir desta pasta…»).</li>
          <li><b>Se já tem documentos nos dois computadores:</b> use «Juntar à minha biblioteca». Entra só o que falta e nada do que já tem é substituído.</li>
        </ol>
        <p class="hint">Para trabalhar nos dois computadores, repita o processo sempre que mudar: faça uma cópia no que esteve a usar e <b>junte-a</b> no outro. As cópias <b>não são cifradas</b>: trate o ficheiro, a pen ou o disco como se fossem os próprios documentos. Não copie à mão a pasta de dados nem a ponha numa pasta sincronizada: pode danificar a biblioteca.</p></section>

      <section class="card"><h2>Cópia automática para uma pasta</h2>
        <p>Copia só os documentos novos para uma pasta à sua escolha (por exemplo, num disco externo ou numa pasta sincronizada) e guarda as últimas 7 versões da base de dados. Verifica sempre o resultado.</p>
        <form id="abForm">
          <label class="check"><input type="checkbox" name="enabled" ${ab.enabled ? 'checked' : ''}> Fazer cópias automaticamente</label>
          <div class="field"><label for="ab_folder">Pasta de destino (caminho completo)</label><input id="ab_folder" name="folder" value="${esc(ab.folder)}" placeholder="D:\\Copias\\JurisIndex" autocomplete="off"></div>
          <div class="field"><label for="ab_every">Frequência</label><select id="ab_every" name="everyHours">${[[6, 'De 6 em 6 horas'], [12, 'De 12 em 12 horas'], [24, 'Todos os dias'], [72, 'De 3 em 3 dias'], [168, 'Todas as semanas']].map(([v, l]) => `<option value="${v}" ${+ab.everyHours === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="actions"><button class="btn primary" type="submit">Guardar definições</button><button class="btn" type="button" id="abNow" ${ab.folder ? '' : 'disabled'}>Fazer cópia agora</button></div>
        </form>
        ${last ? `<div class="notice ${last.ok ? 'ok' : 'err'}" style="margin-top:14px">${last.ok ? `Última cópia: ${esc(fmtDateTime(last.at))} — ${plural(last.documents, 'documento', 'documentos')}, ${plural(last.copied, 'novo copiado', 'novos copiados')} (${fmtSize(last.bytesCopied)}). Verificada.` : `A última tentativa falhou (${esc(fmtDateTime(last.at))}): ${esc(last.error)}`}</div>` : ''}
        <h3 class="subh">Restaurar desta pasta</h3>
        <p class="hint">Usa a versão mais recente da base de dados e os ficheiros da pasta acima. A biblioteca atual fica guardada à parte.</p>
        <button class="btn" id="abRestore" ${ab.folder ? '' : 'disabled'}>Restaurar a partir desta pasta…</button>
        <h3 class="subh">Juntar desta pasta à minha biblioteca</h3>
        <p class="hint">Acrescenta só o que falta, sem substituir nada. Use no computador onde já tem documentos.</p>
        <button class="btn" id="abMerge" ${ab.folder ? '' : 'disabled'}>Juntar a partir desta pasta…</button></section>

      <section class="card"><h2>Pasta vigiada</h2>
        <p>Os documentos colocados nesta pasta do computador são importados automaticamente, assim que o sistema os deteta. Os ficheiros originais ficam onde estão.</p>
        <form id="watchForm">
          <label class="check"><input type="checkbox" name="enabled" ${cfg.enabled ? 'checked' : ''}> Importar automaticamente</label>
          <div class="field"><label for="w_folder">Pasta a vigiar (caminho completo)</label><input id="w_folder" name="folder" value="${esc(cfg.folder)}" placeholder="C:\\Documentos\\Juridico" autocomplete="off"></div>
          <label class="check"><input type="checkbox" name="folderCategory" ${cfg.folderCategory ? 'checked' : ''}> Usar o nome da subpasta como categoria</label>
          <div class="field"><label for="w_tag">Etiqueta a aplicar (opcional)</label><input id="w_tag" name="tag" value="${esc(cfg.tag)}" maxlength="60"></div>
          <label class="check"><input type="checkbox" name="ocr" ${cfg.ocr ? 'checked' : ''}> Ler por OCR os documentos digitalizados</label>
          <div class="actions" style="margin-top:8px"><button class="btn primary" type="submit">Guardar definições</button><button class="btn" type="button" id="bScan" ${cfg.folder ? '' : 'disabled'}>Verificar agora</button></div>
        </form>
        ${watch.lastRun ? `<p class="hint">Última importação: ${esc(fmtDateTime(watch.lastRun.at))} — ${plural(watch.lastRun.imported, 'importado', 'importados')}${watch.lastRun.duplicates ? `, ${plural(watch.lastRun.duplicates, 'duplicado', 'duplicados')}` : ''}${watch.lastRun.errors ? `, ${plural(watch.lastRun.errors, 'erro', 'erros')}` : ''}.</p>` : ''}
        ${watch.recent.length ? `<details><summary>Atividade recente</summary><ul class="activity">${watch.recent.map((r) => `<li><b>${esc(r.status)}</b> — ${r.docId ? `<a href="#/doc/${r.docId}">` : ''}${esc(r.path)}${r.docId ? '</a>' : ''}${r.note ? ` (${esc(r.note)})` : ''}</li>`).join('')}</ul></details>` : ''}
        ${watch.recent.some((r) => /^quase duplicado/.test(r.note || '')) ? '<p class="hint">Os documentos quase iguais a outros ficam com a etiqueta «Quase duplicado».</p>' : ''}
      </section>

      <section class="card"><h2>Documentos digitalizados (OCR)</h2>
        <p>${stats.ocrNeeded ? `<b>${plural(stats.ocrNeeded, 'documento não tem', 'documentos não têm')}</b> texto pesquisável.` : 'Todos os documentos têm texto pesquisável.'}${stats.ocrActive ? ` A ler agora ${plural(stats.ocrActive, 'documento', 'documentos')}.` : ''} O OCR lê o texto das imagens em segundo plano, endireita páginas tortas e ignora páginas em branco. Pode cometer erros.</p>
        <form id="ocrForm"><h3 class="subh">Idiomas dos documentos</h3>
          <div class="opts" style="display:flex;flex-wrap:wrap;gap:6px 18px">${Object.entries(settings.ocrLangsAvailable).map(([k, v]) => `<label class="check"><input type="checkbox" name="lang" value="${k}" ${langs.has(k) ? 'checked' : ''}> ${esc(v)}</label>`).join('')}</div>
          <p class="hint">Escolher mais idiomas torna a leitura mais lenta. Use só os que existem nos seus documentos.</p>
          <div class="actions"><button class="btn" type="submit">Guardar idiomas</button><button class="btn primary" type="button" id="bOcrAll" ${stats.ocrNeeded ? '' : 'disabled'}>Aplicar OCR a todos</button><a class="btn" href="#/library?ocr=needed">Ver quais são</a></div></form>
        <h3 class="subh">Rever leituras fracas</h3>
        <p>${stats.ocrWeak ? `<b>${plural(stats.ocrWeak, 'documento foi lido', 'documentos foram lidos')}</b> por OCR com muito pouco texto ou com muitos erros` : 'Nenhum documento lido por OCR parece ter ficado com pouco texto nem com muitos erros'}. A revisão volta a ler só as páginas fracas, com mais resolução, e nunca troca uma página por outra pior. Serve também para digitalizações lidas por versões anteriores que ficaram em branco.</p>
        <div class="actions"><button class="btn primary" type="button" id="bOcrWeak" ${stats.ocrWeak ? '' : 'disabled'}>Rever digitalizações com pouco texto</button><a class="btn" href="#/library?ocr=weak">Ver quais são</a></div></section>

      <section class="card"><h2>Partilhar com um colega</h2>
        <p>Na biblioteca, selecione documentos e use “Partilhar (pacote)”, ou partilhe uma coleção inteira. O pacote leva os documentos, as fichas, as notas e os excertos.</p>
        <h3 class="subh">Importar um pacote recebido</h3>
        <p class="hint">Os documentos que já tem são ignorados. Os novos ficam juntos numa coleção.</p>
        <button class="btn" id="bPkg">Escolher pacote (.jurisindex)…</button><input type="file" id="pkgPick" class="sr" accept=".jurisindex,.zip" aria-label="Pacote de partilha"></section>

      <section class="card"><h2>Levar a biblioteca para outra ferramenta</h2>
        <p>Exporta a informação bibliográfica de <b>todos</b> os documentos (título, autores, data, fonte, palavras-chave, resumo e, nas referências importadas, DOI, volume e páginas) para usar no Zotero, no Word ou numa folha de cálculo. Para exportar só alguns, use «Exportar lista» ou «Exportar seleção» na biblioteca, que respeitam os filtros.</p>
        <div class="actions"><button class="btn" data-exp="bibtex">BibTeX (.bib)</button><button class="btn" data-exp="ris">RIS (.ris)</button><button class="btn" data-exp="csv">Folha de cálculo (.csv)</button></div></section>

      <section class="card"><h2>Consulta online (opcional)</h2>
        <p>Se ativar, a aplicação pode completar os dados de um artigo a partir do seu DOI, consultando o serviço público Crossref. Só é enviado o DOI, nunca o conteúdo dos documentos. Está desligada por omissão.</p>
        <label class="check"><input type="checkbox" id="onlineLookup" ${settings.onlineLookup ? 'checked' : ''}> Permitir consultas por DOI</label></section>

      <section class="card"><h2>Verificar a biblioteca</h2>
        <p>Confirma que a base de dados, os índices de pesquisa e os ficheiros estão íntegros.${lastInt ? ` Última verificação: <b>${esc(fmtDateTime(lastInt.at))}</b> (${lastInt.problems ? plural(lastInt.problems, 'problema', 'problemas') : 'sem problemas'}).` : ' Ainda não foi feita nenhuma verificação.'}</p>
        <div class="actions"><button class="btn primary" id="bInt">Verificar agora</button><button class="btn" id="bIntDeep">Verificação completa (mais lenta)</button></div>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="autoInt" ${settings.autoIntegrity ? 'checked' : ''}> Verificar sozinha uma vez por semana e avisar no painel inicial se houver problemas</label>
        <div id="intOut" aria-live="polite" style="margin-top:12px"></div>
        <h3 class="subh">Poupar espaço</h3>
        <p class="hint">Se o mesmo ficheiro foi guardado mais do que uma vez, mantém-se só uma cópia no disco. Os documentos não mudam.</p>
        <button class="btn" id="bDedupe">Libertar espaço</button></section>

      <section class="card"><h2>Etiquetas com cor</h2>
        <p>Dê uma cor a cada etiqueta para as reconhecer mais depressa. O nome da etiqueta aparece sempre escrito: a cor é só um reforço.</p>
        ${facets.tags.length ? `<form id="tagColors"><div class="tagcolors">${facets.tags.slice(0, 60).map((t, i) => `<div class="field"><label for="tc${i}">${esc(t.value)}</label>
          <select id="tc${i}" data-tag="${esc(tagKey(t.value))}"><option value="">Sem cor</option>${Object.entries(TAG_COLORS).map(([k, l]) => `<option value="${k}" ${settings.tagColors[tagKey(t.value)] === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}</div>
          <div class="actions"><button class="btn primary" type="submit">Guardar cores</button></div></form>` : '<p class="hint">Ainda não há etiquetas. Pode criá-las na ficha de cada documento.</p>'}</section>

      <section class="card"><h2>Assistente de inteligência artificial (opcional)</h2>
        <p>Resume documentos e responde a perguntas sobre eles, usando um modelo que corre <b>neste computador</b> através do programa gratuito <b>Ollama</b>. Nada sai do computador: a aplicação só aceita endereços locais. Está desligado por omissão e as respostas podem ter erros.</p>
        <form id="aiForm"><label class="check"><input type="checkbox" name="aiEnabled" ${settings.aiEnabled ? 'checked' : ''}> Ativar o assistente</label>
          <div class="field"><label for="ai_url">Endereço do Ollama</label><input id="ai_url" name="aiUrl" value="${esc(settings.aiUrl || 'http://127.0.0.1:11434')}" autocomplete="off"></div>
          <div class="field"><label for="ai_model">Modelo</label><input id="ai_model" name="aiModel" list="aiModels" value="${esc(settings.aiModel)}" placeholder="por exemplo, llama3.2" autocomplete="off"><datalist id="aiModels"></datalist></div>
          <div class="field"><label for="ai_emb">Modelo da pesquisa por significado (opcional)</label><input id="ai_emb" name="aiEmbedModel" list="aiModels" value="${esc(settings.aiEmbedModel || '')}" placeholder="por exemplo, nomic-embed-text ou bge-m3" autocomplete="off">
            <span class="hint">Com este modelo, a página «Pesquisa avançada» passa a poder encontrar textos pelo sentido e não só pelas palavras. Tem de o instalar antes no Ollama.</span></div>
          <div class="actions"><button class="btn primary" type="submit">Guardar</button><button class="btn" type="button" id="aiTest">Testar ligação</button></div></form>
        <div id="aiOutM" aria-live="polite" style="margin-top:10px"></div>
        <div id="semBox" aria-live="polite" style="margin-top:10px"></div></section>

      <section class="card"><h2>Novas versões e ligações oficiais (opcional)</h2>
        <p>Se ativar, a aplicação pode perguntar ao GitHub se existe uma versão mais recente do JurisIndex. Só é enviado o pedido, nunca dados seus. Está desligado por omissão.</p>
        <label class="check"><input type="checkbox" id="onlineUpdates" ${settings.onlineUpdates ? 'checked' : ''}> Permitir a verificação de novas versões (verifica ao abrir a aplicação e avisa no painel inicial)</label>
        <div class="actions" style="margin-top:8px"><button class="btn" id="bUpd" ${settings.onlineUpdates ? '' : 'disabled'}>Procurar atualização</button></div><div id="updOut" aria-live="polite" style="margin-top:10px"></div>
        <p class="hint" style="margin-top:14px">Nos documentos, os diplomas citados têm ligações para o Diário da República e para o EUR-Lex. A aplicação <b>não</b> verifica sozinha se um diploma foi revogado: confirme sempre no site oficial.</p></section>

      <section class="card"><h2>Reler os dados dos documentos</h2>
        <p>Os documentos guardados antes das últimas melhorias podem ter o <b>autor</b> ou a <b>data</b> errados (por exemplo, o nome de quem guardou o ficheiro como autor, ou a data de criação do ficheiro como data de publicação). Esta ferramenta volta a ler cada documento e <b>propõe</b> correções. Nada muda sem escolher, e o que editou à mão nunca é substituído. Também preenche «Guardado por» e «Ficheiro criado em», que aparecem nos detalhes adicionais.</p>
        <div class="actions"><button class="btn" id="bRescan">Procurar correções</button></div>
        <div id="rescanOut" aria-live="polite" style="margin-top:12px"></div></section>

      <section class="card"><h2>Ferramentas</h2>
        <p><b>Reanalisar PDF antigos.</b> Lê outra vez o texto dos PDF: recupera os números de página de versões anteriores e passa a ler as páginas em colunas pela ordem certa. Os documentos lidos por OCR não são alterados.</p>
        <div class="actions"><button class="btn" id="bReextract">${jobs.reextract.running ? `A reanalisar… ${jobs.reextract.done} de ${jobs.reextract.total}` : 'Reanalisar PDF'}</button></div>
        <p style="margin-top:18px"><b>Reconstruir o índice das fichas.</b> Use só se a pesquisa por título, autor ou palavras-chave parecer desatualizada.</p>
        <div class="actions"><button class="btn" id="bReindex">Reconstruir índice</button></div>
        <p style="margin-top:18px"><a href="#/duplicados">Procurar documentos duplicados</a> · <a href="#/lixeira">Abrir a lixeira${stats.trashCount ? ` (${stats.trashCount})` : ''}</a> · <a href="#/diagnostico">Diagnóstico</a></p></section>
    </div>`;

  const run = async (fn, ok) => { try { await fn(); if (ok) toast(ok); refresh(); } catch (e) { toast(e.message, true); } };
  const filePick = (btn, input, ask, url, done) => {
    $(btn).onclick = () => $(input).click();
    $(input).onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file || (ask && !(await confirmDlg(ask.title, ask.text(file), ask.ok, ask.danger ?? true)))) return;
      const fd = new FormData(); fd.append('file', file);
      const b = $(btn); b.disabled = true; const label = b.textContent; b.textContent = 'A processar… (pode demorar)';
      const stop = ask?.progress ? ask.progress(b) : () => {};
      try { await done(await api(url, { method: 'POST', body: fd })); stop(); } catch (err) { stop(); toast(err.message, true); b.disabled = false; b.textContent = label; }
    };
  };

  $('#bBackup').onclick = () => { download('/api/backup'); toast('A cópia de segurança vai ser descarregada. Guarde o ficheiro num local seguro.'); setTimeout(refresh, 4000); };
  filePick('#bRestore', '#restorePick', { title: 'Restaurar esta cópia?', text: (f) => `A biblioteca atual será substituída pela cópia “${f.name}”. A biblioteca atual fica guardada numa pasta à parte. Não feche a aplicação durante o restauro.`, ok: 'Restaurar cópia' }, '/restore',
    (r) => { toast(`Cópia restaurada: ${plural(r.documents, 'documento', 'documentos')}.${r.missingFiles ? ` Atenção: faltam ${r.missingFiles} ficheiros na cópia.` : ''}`, !!r.missingFiles); location.hash = '#/'; location.reload(); });
  /** Enquanto junta, o botão mostra o andamento («340 de 2000»); a junção de uma biblioteca grande demora minutos. */
  const mergeProgress = (b) => {
    const label = b.textContent;
    const tick = async () => { try { const s = await api('/merge/status'); if (s.running) b.textContent = s.phase === 'juntar' && s.total ? `A juntar… ${s.done} de ${s.total}` : 'A abrir a cópia…'; } catch { /* sem andamento */ } };
    const t = setInterval(tick, 1000);
    return () => { clearInterval(t); b.textContent = label; };
  };
  const mergeMsg = (r) => {
    const partes = [plural(r.imported, 'documento novo', 'documentos novos'), r.alreadyHad ? plural(r.alreadyHad, 'já existia', 'já existiam') : '', r.annotations ? plural(r.annotations, 'excerto ou nota', 'excertos e notas') : '', r.drawings ? plural(r.drawings, 'desenho', 'desenhos') : '', r.collections ? plural(r.collections, 'coleção nova', 'coleções novas') : '', r.deadlines ? plural(r.deadlines, 'prazo novo', 'prazos novos') : '', r.errors.length ? plural(r.errors.length, 'com problemas', 'com problemas') : ''].filter(Boolean);
    toast('Juntado: ' + partes.join(', ') + '.', !!r.errors.length);
  };
  filePick('#bMerge', '#mergePick', { title: 'Juntar esta cópia?', text: (f) => `Os documentos da cópia “${f.name}” que ainda não existem na sua biblioteca vão ser acrescentados, com as notas, os excertos, os desenhos, os favoritos, as coleções e os prazos. Nada do que já tem é substituído.`, ok: 'Juntar', danger: false, progress: mergeProgress }, '/merge', (r) => { mergeMsg(r); refresh(); });
  $('#abMerge').onclick = async () => {
    if (!(await confirmDlg('Juntar da pasta de cópias?', `O que falta na sua biblioteca vai ser acrescentado a partir da versão mais recente guardada em “${ab.folder}”. Nada do que já tem é substituído.`, 'Juntar', false))) return;
    const b = $('#abMerge'); b.disabled = true; b.textContent = 'A juntar… (pode demorar)';
    const stop = mergeProgress(b);
    try { mergeMsg(await api('/merge-folder', jsonOpts('POST', { folder: ab.folder }))); stop(); refresh(); } catch (e) { stop(); toast(e.message, true); b.disabled = false; b.textContent = 'Juntar a partir desta pasta…'; }
  };
  filePick('#bPkg', '#pkgPick', null, '/share/import', (r) => {
    toast(`${plural(r.imported, 'documento importado', 'documentos importados')}${r.skipped ? `, ${plural(r.skipped, 'já existia', 'já existiam')}` : ''}${r.errors.length ? `, ${plural(r.errors.length, 'com problemas', 'com problemas')}` : ''}.`, !!r.errors.length);
    if (r.collection) location.hash = '#/library?collection=' + r.collection.id; else refresh();
  });

  $('#abForm').onsubmit = (e) => { e.preventDefault(); const f = e.target; run(() => api('/autobackup', jsonOpts('PUT', { enabled: f.enabled.checked, folder: f.folder.value, everyHours: f.everyHours.value })), 'Definições da cópia automática guardadas.'); };
  $('#abNow').onclick = () => { $('#abNow').disabled = true; $('#abNow').textContent = 'A copiar…'; run(async () => { const r = await api('/backup/incremental', jsonOpts('POST', {})); toast(`Cópia concluída e verificada: ${plural(r.copied, 'novo copiado', 'novos copiados')}.`); }); };
  $('#abRestore').onclick = async () => {
    if (!(await confirmDlg('Restaurar da pasta de cópias?', `A biblioteca atual será substituída pela versão mais recente guardada em “${ab.folder}”. A biblioteca atual fica guardada numa pasta à parte.`, 'Restaurar'))) return;
    try { const r = await api('/restore-folder', jsonOpts('POST', { folder: ab.folder })); toast(`Restaurado: ${plural(r.documents, 'documento', 'documentos')}.`); location.hash = '#/'; location.reload(); } catch (e) { toast(e.message, true); }
  };

  $('#watchForm').onsubmit = (e) => { e.preventDefault(); const f = e.target; run(() => api('/watch', jsonOpts('PUT', { enabled: f.enabled.checked, folder: f.folder.value, folderCategory: f.folderCategory.checked, tag: f.tag.value, ocr: f.ocr.checked })), 'Definições da pasta vigiada guardadas.'); };
  $('#bScan').onclick = () => { $('#bScan').disabled = true; run(async () => { const r = await api('/watch/scan', jsonOpts('POST')); toast(r.skipped ? 'Já está a decorrer uma verificação.' : `${plural(r.imported, 'documento importado', 'documentos importados')}${r.duplicates ? `, ${plural(r.duplicates, 'duplicado ignorado', 'duplicados ignorados')}` : ''}${r.errors ? `, ${plural(r.errors, 'erro', 'erros')}` : ''}.`); }); };

  $('#ocrForm').onsubmit = (e) => { e.preventDefault(); run(() => api('/settings', jsonOpts('PUT', { ocrLangs: $$('input[name=lang]:checked').map((i) => i.value) })), 'Idiomas do OCR guardados.'); };
  $('#bOcrWeak').onclick = () => run(async () => { const r = await api('/ocr/queue', jsonOpts('POST', { weak: true })); toast(`${plural(r.queued, 'documento colocado', 'documentos colocados')} na fila para rever a leitura.`); });
  $('#bOcrAll').onclick = () => run(async () => { const r = await api('/ocr/queue', jsonOpts('POST', {})); toast(`${plural(r.queued, 'documento colocado', 'documentos colocados')} na fila de OCR.`); });
  $('#onlineLookup').onchange = (e) => run(() => api('/settings', jsonOpts('PUT', { onlineLookup: e.target.checked })), e.target.checked ? 'Consulta por DOI ativada.' : 'Consulta por DOI desativada.');
  $('#bReextract').onclick = () => run(async () => { await api('/maintenance/reextract', jsonOpts('POST')); toast('Reanálise iniciada em segundo plano.'); });
  $('#bReindex').onclick = () => run(async () => { const r = await api('/maintenance/reindex', jsonOpts('POST')); toast(`Índice reconstruído (${plural(r.updated, 'ficha', 'fichas')}).`); });
  const intRun = async (deep) => {
    const out = $('#intOut');
    out.innerHTML = '<span class="spin"></span> A verificar… pode demorar.';
    try {
      const r = await api('/integrity/check', jsonOpts('POST', { deep }));
      const li = (arr, f) => arr.length ? `<li>${f(arr)}</li>` : '';
      out.innerHTML = r.problems ? `<div class="notice err"><b>${plural(r.problems, 'problema encontrado', 'problemas encontrados')}</b><ul>
        ${r.sqlite !== 'ok' ? `<li>A base de dados tem erros: ${esc(r.sqlite)}</li>` : ''}${li(r.fts, (a) => `Índices de pesquisa com erros: ${esc(a.join(', '))}`)}
        ${li(r.missingFiles, (a) => `${plural(a.length, 'documento sem ficheiro', 'documentos sem ficheiro')}: ${a.slice(0, 5).map((x) => esc(x.title)).join('; ')}`)}
        ${li(r.changedFiles, (a) => `${plural(a.length, 'ficheiro alterado', 'ficheiros alterados')}: ${a.slice(0, 5).map((x) => esc(x.title)).join('; ')}`)}
        ${li(r.orphanFiles, (a) => `${plural(a.length, 'ficheiro sem documento', 'ficheiros sem documento')}`)}${li(r.missingIndex, (a) => `${plural(a.length, 'ficha fora do índice', 'fichas fora do índice')}`)}${li(r.missingText, (a) => `${plural(a.length, 'documento sem texto indexado', 'documentos sem texto indexado')}`)}</ul>
        <div class="actions">${r.missingIndex.length || r.fts.length ? '<button class="btn sm" data-rep="indice-fichas">Reconstruir o índice</button>' : ''}${r.orphanFiles.length ? '<button class="btn sm" data-rep="orfaos">Pôr ficheiros sem documento de lado</button>' : ''}${r.missingFiles.length ? '<button class="btn sm" data-rep="em-falta">Enviar documentos sem ficheiro para a lixeira</button>' : ''}${r.missingText.length ? '<button class="btn sm" data-rep="texto">Ler o texto outra vez</button>' : ''}</div>
        <p class="hint">Nada é apagado de forma definitiva: os ficheiros ficam numa pasta à parte e os documentos na lixeira.</p></div>`
        : `<div class="notice ok"><b>Tudo em ordem.</b> ${plural(r.documents, 'documento verificado', 'documentos verificados')}${deep ? ', incluindo o conteúdo dos ficheiros' : ''}.</div>`;
      $$('[data-rep]', out).forEach((b) => (b.onclick = () => run(async () => { const x = await api('/integrity/repair', jsonOpts('POST', { action: b.dataset.rep })); toast(`${plural(x.fixed, 'item corrigido', 'itens corrigidos')}.`); })));
    } catch (e) { out.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; }
  };
  $$('[data-exp]').forEach((b) => (b.onclick = () => download('/api/export?format=' + b.dataset.exp)));
  $('#autoInt').onchange = (e) => run(() => api('/settings', jsonOpts('PUT', { autoIntegrity: e.target.checked })), e.target.checked ? 'Verificação semanal ativada.' : 'Verificação semanal desativada.');
  $('#bInt').onclick = () => intRun(false);
  $('#bIntDeep').onclick = () => intRun(true);
  $('#bDedupe').onclick = () => run(async () => { const r = await api('/maintenance/dedupe', jsonOpts('POST', {})); toast(r.files ? `Libertados ${fmtSize(r.bytes)} (${plural(r.files, 'ficheiro repetido', 'ficheiros repetidos')}).` : 'Não há ficheiros repetidos.'); });
  const tc = $('#tagColors');
  if (tc) tc.onsubmit = (e) => { e.preventDefault(); const m = {}; $$('[data-tag]', tc).forEach((s) => { if (s.value) m[s.dataset.tag] = s.value; }); run(() => api('/settings', jsonOpts('PUT', { tagColors: m })), 'Cores guardadas.'); };
  $('#aiForm').onsubmit = (e) => { e.preventDefault(); const f = e.target; run(() => api('/settings', jsonOpts('PUT', { aiEnabled: f.aiEnabled.checked, aiUrl: f.aiUrl.value, aiModel: f.aiModel.value, aiEmbedModel: f.aiEmbedModel.value })), 'Definições do assistente guardadas.').then(() => semShow()); };
  // índice da pesquisa por significado: mostra o estado e deixa criá-lo ou atualizá-lo (corre em segundo plano)
  let semTimer = 0;
  async function semShow() {
    clearTimeout(semTimer);
    const box = $('#semBox');
    if (!box || !live()) return;
    try {
      const s = await api('/semantic/status');
      if (!s.enabled) { box.innerHTML = ''; return; }
      const j = s.job;
      box.innerHTML = `<div class="notice info"><b>Pesquisa por significado:</b> ${plural(s.indexed, 'documento indexado', 'documentos indexados')} em ${s.eligible}${j.running ? ` · a processar ${j.done} de ${j.total}…` : ''}
        ${j.error ? `<br><span class="err-text">${esc(j.error)}</span>` : ''}
        <br>Relevância mínima: <b>${Math.round(s.weak * 100)}%</b> ${s.weakCalibrated ? `(medida com este modelo; o «ruído» de assuntos sem relação é cerca de ${Math.round(s.noise * 100)}%)` : '(valor por omissão; é medido sozinho quando o índice fica pronto)'}. Abaixo disto, a pesquisa avisa que nada parece relevante.
        <div class="actions" style="margin-top:8px"><button class="btn sm" id="semGo" ${j.running || (s.indexed >= s.eligible && !s.pendingItems) ? 'disabled' : ''}>${s.indexed ? 'Atualizar o índice' : 'Criar o índice'}</button><button class="btn sm" id="semCal" ${j.running || !s.chunks ? 'disabled' : ''}>Medir a relevância outra vez</button></div>
        <p class="hint">O índice cria-se neste computador e pode demorar alguns minutos em bibliotecas grandes. Pode continuar a usar a aplicação.</p></div>`;
      const go = $('#semGo');
      if (go) go.onclick = async () => { try { await api('/semantic/index', jsonOpts('POST', {})); } catch (e) { toast(e.message, true); } semShow(); };
      const cal = $('#semCal');
      if (cal) cal.onclick = async () => { cal.disabled = true; cal.textContent = 'A medir…'; try { const r = await api('/semantic/calibrate', jsonOpts('POST', {})); toast(`Relevância mínima: ${Math.round(r.weak * 100)}%.`); } catch (e) { toast(e.message, true); } semShow(); };
      if (j.running) semTimer = setTimeout(semShow, 1500);
    } catch { box.innerHTML = ''; }
  }
  semShow();

  // reler os dados dos documentos: a leitura corre no servidor; aqui mostra-se o progresso e as correções propostas
  let rsTimer = 0;
  async function rescanShow() {
    clearTimeout(rsTimer);
    const out = $('#rescanOut');
    if (!out || !live()) return;
    let s;
    try { s = await api('/maintenance/rescan'); } catch { return; }
    if (s.running) {
      out.innerHTML = `<span class="spin"></span> A ler os documentos… ${s.done} de ${s.total}`;
      rsTimer = setTimeout(rescanShow, 1000);
      return;
    }
    $('#bRescan').disabled = false;
    if (s.error) { out.innerHTML = `<div class="notice err">${esc(s.error)}</div>`; return; }
    if (!s.total) { out.innerHTML = ''; return; }
    if (!s.items.length) { out.innerHTML = '<div class="notice ok"><b>Tudo em ordem.</b> Nenhum documento precisa de correções.</div>'; return; }
    const rows = s.items.flatMap((it) => it.changes.map((c) => ({ it, c })));
    const infoOnly = s.items.filter((it) => !it.changes.length).length;
    out.innerHTML = `<div class="notice info"><b>${plural(rows.length, 'correção proposta', 'correções propostas')}</b> em ${plural(s.withChanges, 'documento', 'documentos')}.${infoOnly ? ` Mais ${plural(infoOnly, 'documento recebe', 'documentos recebem')} só «Guardado por» e a data de criação do ficheiro.` : ''} Desmarque o que não quer mudar.</div>
      ${rows.length ? `<div class="tablewrap" style="max-height:360px;overflow:auto"><table class="docs"><thead><tr><th class="cb"><label class="sr" for="rsAll">Selecionar todas</label><input type="checkbox" id="rsAll" checked></th><th scope="col">Documento</th><th scope="col">Campo</th><th scope="col">Agora</th><th scope="col">Passa a</th></tr></thead><tbody>
        ${rows.map(({ it, c }) => `<tr><td class="cb"><label class="sr" for="rs${it.id}${c.field}">Corrigir ${esc(c.label)} de ${esc(it.title)}</label><input type="checkbox" id="rs${it.id}${c.field}" data-rs="${it.id}:${c.field}" checked></td>
          <td><a href="#/doc/${it.id}">${esc(it.title)}</a></td><td>${esc(c.label)}</td><td>${c.antes ? esc(c.antes) : '<span class="muted">vazio</span>'}</td><td>${c.depois ? `<b>${esc(c.depois)}</b>` : '<span class="muted">fica vazio</span>'}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${s.more ? `<p class="hint">Mostram-se as primeiras ${s.items.length}; as restantes ${s.more} ficam para a próxima leitura.</p>` : ''}
      <div class="actions" style="margin-top:10px"><button class="btn primary" id="rsGo">Aplicar as correções escolhidas</button></div>`;
    const all = $('#rsAll');
    if (all) all.onchange = (e) => $$('[data-rs]', out).forEach((c) => (c.checked = e.target.checked));
    $('#rsGo').onclick = async () => {
      const chosen = $$('[data-rs]:checked', out).map((c) => c.dataset.rs.split(':'));
      const items = s.items.map((it) => ({ id: it.id, fields: chosen.filter(([id]) => +id === it.id).map(([, f]) => f) }));
      $('#rsGo').disabled = true;
      try {
        const r = await api('/maintenance/rescan/apply', jsonOpts('POST', { items }));
        toast(`${plural(r.updated, 'documento atualizado', 'documentos atualizados')}.`);
        out.innerHTML = `<div class="notice ok"><b>${plural(r.updated, 'documento atualizado', 'documentos atualizados')}.</b> As alterações ficam no histórico de cada ficha, marcadas «(releitura)».</div>`;
      } catch (e) { toast(e.message, true); $('#rsGo').disabled = false; }
    };
  }
  $('#bRescan').onclick = async () => {
    $('#bRescan').disabled = true;
    try { await api('/maintenance/rescan', jsonOpts('POST', {})); } catch (e) { toast(e.message, true); $('#bRescan').disabled = false; return; }
    rescanShow();
  };
  rescanShow();
  $('#aiTest').onclick = async () => {
    const out = $('#aiOutM');
    out.innerHTML = '<span class="spin"></span> A testar…';
    try {
      await api('/settings', jsonOpts('PUT', { aiUrl: $('#ai_url').value }));
      const r = await api('/ai/status?probe=1');
      if (r.reachable) {
        $('#aiModels').innerHTML = r.models.map((m) => `<option value="${esc(m)}">`).join('');
        out.innerHTML = `<div class="notice ok">Ligação feita. ${r.models.length ? `Modelos instalados: ${r.models.map(esc).join(', ')}.` : 'Ainda não tem nenhum modelo instalado no Ollama.'}</div>`;
      } else out.innerHTML = `<div class="notice err">${esc(r.error || 'Não foi possível ligar ao Ollama. Confirme que está instalado e aberto.')}</div>`;
    } catch (e) { out.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; }
  };
  $('#onlineUpdates').onchange = (e) => run(async () => { await api('/settings', jsonOpts('PUT', { onlineUpdates: e.target.checked })); await getSettings(true); forgetUpdate(); }, e.target.checked ? 'Verificação de versões ativada.' : 'Verificação de versões desativada.');
  $('#bUpd').onclick = async () => {
    const out = $('#updOut');
    out.innerHTML = '<span class="spin"></span> A procurar…';
    try {
      const r = await api('/update/check');
      out.innerHTML = r.latest == null ? `<div class="notice info">${esc(r.message || 'Sem informação de versões.')}</div>`
        : r.newer ? `<div class="notice warn"><b>Está disponível a versão ${esc(r.latest)}</b> (tem a ${esc(r.current)}).${r.pageUrl ? ` <a href="${esc(r.pageUrl)}" target="_blank" rel="noopener">Ver novidades</a>` : ''}
          ${settings.installed && r.installerSha256 ? `<div class="actions" style="margin-top:8px"><button class="btn primary" id="bInstallUpd">Descarregar e instalar</button></div><p class="hint">A aplicação fecha, o instalador abre e a biblioteca mantém-se. O ficheiro é verificado antes de ser aberto.</p>` : '<p class="hint">Descarregue o instalador na página da versão e execute-o com a aplicação fechada.</p>'}</div>`
        : `<div class="notice ok">Está a usar a versão mais recente (${esc(r.current)}).</div>`;
      const bi = $('#bInstallUpd');
      if (bi) bi.onclick = async () => {
        if (!(await confirmDlg('Atualizar para a versão ' + r.latest + '?', 'A aplicação vai descarregar a atualização, fechar-se e abrir o instalador. Os seus documentos não são tocados. Guarde o que estiver a fazer.', 'Descarregar e instalar'))) return;
        bi.disabled = true; bi.textContent = 'A descarregar…';
        try { await api('/update/install', jsonOpts('POST', {})); out.innerHTML = '<div class="notice ok">Atualização descarregada. A aplicação vai fechar e o instalador vai abrir.</div>'; }
        catch (e) { bi.disabled = false; bi.textContent = 'Descarregar e instalar'; toast(e.message, true); }
      };
    } catch (e) { out.innerHTML = `<div class="notice err">${esc(e.message)}</div>`; }
  };

  if (jobs.reextract.running) { await sleep(2000); if (live()) refresh(); }
}
