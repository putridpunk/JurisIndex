import { view, $, esc, plural, api, jsonOpts, confirmDlg, toast, refresh, download, sleep, fmtDateTime, fmtSize } from '../core.js';

export default async function maintenance({ live }) {
  const [stats, jobs] = await Promise.all([api('/stats'), api('/jobs')]);
  if (!live()) return;
  let watch = jobs.watch;
  const cfg = watch.config;
  const days = stats.lastBackup ? Math.floor((Date.now() - new Date(stats.lastBackup)) / 864e5) : null;

  view.innerHTML = `
    <div class="page-head"><div><h1>Manutenção</h1><p>Cópias de segurança, importação automática, leitura de documentos digitalizados e outras ferramentas.</p></div></div>
    <div class="maint">
      <section class="card"><h2>Cópia de segurança</h2>
        <p>${stats.lastBackup ? `Última cópia: <b>${esc(fmtDateTime(stats.lastBackup))}</b>${days > 30 ? ' (há mais de 30 dias)' : ''}.` : '<b>Ainda não fez nenhuma cópia de segurança.</b>'} A cópia inclui todos os documentos e todos os dados das fichas num único ficheiro. Guarde-o num disco externo ou noutro serviço, não no mesmo computador.</p>
        <div class="actions"><button class="btn primary lg" id="bBackup">Criar cópia de segurança</button></div>
        <h3 class="subh">Restaurar uma cópia</h3>
        <p class="hint">Substitui a biblioteca atual pela da cópia. A biblioteca atual não é apagada: fica guardada numa pasta à parte, dentro da pasta de dados.</p>
        <button class="btn" id="bRestore">Escolher ficheiro de cópia…</button><input type="file" id="restorePick" class="sr" accept=".zip" aria-label="Ficheiro de cópia de segurança"></section>

      <section class="card"><h2>Pasta vigiada</h2>
        <p>Os documentos colocados nesta pasta do computador são importados automaticamente (verificação a cada 30 segundos). Os ficheiros originais ficam onde estão.</p>
        <form id="watchForm">
          <label class="check"><input type="checkbox" name="enabled" ${cfg.enabled ? 'checked' : ''}> Importar automaticamente</label>
          <div class="field"><label for="w_folder">Pasta a vigiar (caminho completo)</label><input id="w_folder" name="folder" value="${esc(cfg.folder)}" placeholder="C:\\Documentos\\Juridico" autocomplete="off"></div>
          <label class="check"><input type="checkbox" name="folderCategory" ${cfg.folderCategory ? 'checked' : ''}> Usar o nome da subpasta como categoria</label>
          <div class="field"><label for="w_tag">Etiqueta a aplicar (opcional)</label><input id="w_tag" name="tag" value="${esc(cfg.tag)}" maxlength="60"></div>
          <label class="check"><input type="checkbox" name="ocr" ${cfg.ocr ? 'checked' : ''}> Ler por OCR os PDF digitalizados</label>
          <div class="actions" style="margin-top:8px"><button class="btn primary" type="submit">Guardar definições</button><button class="btn" type="button" id="bScan" ${cfg.folder ? '' : 'disabled'}>Verificar agora</button></div>
        </form>
        ${watch.lastRun ? `<p class="hint">Última verificação: ${esc(fmtDateTime(watch.lastRun.at))} — ${plural(watch.lastRun.imported, 'importado', 'importados')}${watch.lastRun.duplicates ? `, ${plural(watch.lastRun.duplicates, 'duplicado', 'duplicados')}` : ''}${watch.lastRun.errors ? `, ${plural(watch.lastRun.errors, 'erro', 'erros')}` : ''}.</p>` : ''}
        ${watch.recent.length ? `<details><summary>Atividade recente</summary><ul class="activity">${watch.recent.map((r) => `<li><b>${esc(r.status)}</b> — ${r.docId ? `<a href="#/doc/${r.docId}">` : ''}${esc(r.path)}${r.docId ? '</a>' : ''}${r.note ? ` (${esc(r.note)})` : ''}</li>`).join('')}</ul></details>` : ''}
      </section>

      <section class="card"><h2>Documentos digitalizados (OCR)</h2>
        <p>${stats.ocrNeeded ? `<b>${plural(stats.ocrNeeded, 'documento não tem', 'documentos não têm')}</b> texto pesquisável.` : 'Todos os PDF têm texto pesquisável.'}${stats.ocrActive ? ` A ler agora ${plural(stats.ocrActive, 'documento', 'documentos')}.` : ''} O OCR lê o texto das imagens, em segundo plano; demora alguns segundos por página e pode cometer erros.</p>
        <div class="actions"><button class="btn primary" id="bOcrAll" ${stats.ocrNeeded ? '' : 'disabled'}>Aplicar OCR a todos</button><a class="btn" href="#/library?ocr=needed">Ver quais são</a></div></section>

      <section class="card"><h2>Ferramentas</h2>
        <p><b>Reanalisar PDF antigos.</b> Recupera os números de página nos PDF importados por versões anteriores, para a pesquisa indicar a página.</p>
        <div class="actions"><button class="btn" id="bReextract">${jobs.reextract.running ? `A reanalisar… ${jobs.reextract.done} de ${jobs.reextract.total}` : 'Reanalisar PDF'}</button></div>
        <p style="margin-top:18px"><b>Reconstruir o índice das fichas.</b> Use só se a pesquisa por título, autor ou palavras-chave parecer desatualizada.</p>
        <div class="actions"><button class="btn" id="bReindex">Reconstruir índice</button></div>
        <p style="margin-top:18px"><a href="#/duplicados">Procurar documentos duplicados</a> · <a href="#/lixeira">Abrir a lixeira${stats.trashCount ? ` (${stats.trashCount})` : ''}</a></p></section>
    </div>`;

  const run = async (fn, ok) => { try { await fn(); if (ok) toast(ok); refresh(); } catch (e) { toast(e.message, true); } };

  $('#bBackup').onclick = () => { download('/api/backup'); toast('A cópia de segurança vai ser descarregada. Guarde o ficheiro num local seguro.'); setTimeout(refresh, 4000); };
  $('#bRestore').onclick = () => $('#restorePick').click();
  $('#restorePick').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!(await confirmDlg('Restaurar esta cópia?', `A biblioteca atual será substituída pela cópia “${file.name}”. A biblioteca atual fica guardada numa pasta à parte. Não feche a aplicação durante o restauro.`, 'Restaurar cópia'))) return;
    const fd = new FormData(); fd.append('file', file);
    $('#bRestore').disabled = true;
    $('#bRestore').textContent = 'A restaurar… (pode demorar)';
    try {
      const r = await api('/restore', { method: 'POST', body: fd });
      toast(`Cópia restaurada: ${plural(r.documents, 'documento', 'documentos')}.${r.missingFiles ? ` Atenção: faltam ${r.missingFiles} ficheiros na cópia.` : ''} A biblioteca anterior ficou em ${r.previousLibrary}`, !!r.missingFiles);
      location.hash = '#/';
      location.reload();
    } catch (err) { toast(err.message, true); refresh(); }
  };

  $('#watchForm').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    run(async () => {
      await api('/watch', jsonOpts('PUT', { enabled: f.enabled.checked, folder: f.folder.value, folderCategory: f.folderCategory.checked, tag: f.tag.value, ocr: f.ocr.checked }));
    }, 'Definições da pasta vigiada guardadas.');
  };
  $('#bScan').onclick = async () => {
    $('#bScan').disabled = true;
    run(async () => {
      const r = await api('/watch/scan', jsonOpts('POST'));
      toast(r.skipped ? 'Já está a decorrer uma verificação.' : `${plural(r.imported, 'documento importado', 'documentos importados')}${r.duplicates ? `, ${plural(r.duplicates, 'duplicado ignorado', 'duplicados ignorados')}` : ''}${r.errors ? `, ${plural(r.errors, 'erro', 'erros')}` : ''}.`);
    });
  };
  $('#bOcrAll').onclick = () => run(async () => { const r = await api('/ocr/queue', jsonOpts('POST', {})); toast(`${plural(r.queued, 'documento colocado', 'documentos colocados')} na fila de OCR.`); });
  $('#bReextract').onclick = () => run(async () => { await api('/maintenance/reextract', jsonOpts('POST')); toast('Reanálise iniciada em segundo plano.'); });
  $('#bReindex').onclick = () => run(async () => { const r = await api('/maintenance/reindex', jsonOpts('POST')); toast(`Índice reconstruído (${plural(r.updated, 'ficha', 'fichas')}).`); });

  // atualiza o progresso enquanto a reanálise decorre
  if (jobs.reextract.running) {
    await sleep(2000);
    if (live()) refresh();
  }
}
