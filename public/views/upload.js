import { view, $, $$, esc, qs, plural, api, jsonOpts, confirmDlg, toast, getFacets, invalidate, extBadge, fmtSize, fmtDate, getSettings } from '../core.js';
import { nearChip } from '../nearchip.js';
import { loadPanel, uploadForm, newProgressId, watchProgress } from '../loadpanel.js';
import { metaFields, bindMetaFields, aiSuggestButton, bindAiSuggest } from '../components.js';

const SUPPORTED = /\.(pdf|docx|doc|txt|rtf|odt|html|htm|eml|msg|jpg|jpeg|png|webp|bmp)$/i;

let liveDrop = null; // trata ficheiros largados na página aberta
let pendingDrop = null; // ficheiros largados noutra página, à espera de que esta abra

/** Lê já o que foi largado (os dados do arrastar deixam de existir quando o evento termina). */
export function readDrop(dt) {
  return { entries: [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean), files: [...(dt.files || [])] };
}
/** Ficheiros ou pastas largados em qualquer ponto da aplicação: abre «Adicionar documento» e trata-os. */
export function receiveDrop(payload) {
  if (!payload.files.length && !payload.entries.length) return;
  if (liveDrop && $('#drop')) { liveDrop(payload); return; }
  pendingDrop = payload;
  location.hash = '#/upload';
}

export default async function uploadView() {
  view.innerHTML = `
    <div class="page-head"><div><h1>Adicionar documento</h1><p>Formatos aceites: PDF, Word (DOCX, DOC), TXT, RTF, ODT, páginas web guardadas (HTML), e-mails (EML e MSG, com os anexos) e imagens digitalizadas (JPG, PNG, WEBP, BMP). Pode escolher vários ficheiros de uma só vez.</p></div></div>
    <details class="step" id="step1" open><summary><span class="stepn">1</span><span class="stept">Escolha os ficheiros</span><span class="stepinfo" id="info1"></span></summary><div class="stepbody">
    <label class="drop" id="drop" for="pick"><strong>Arraste ficheiros ou pastas para aqui</strong><span class="btn primary" style="margin-top:10px">Escolher ficheiros no computador</span></label>
    <div id="loadSlot"></div>
    <input id="pick" type="file" multiple class="sr" accept=".pdf,.docx,.doc,.txt,.rtf,.odt,.html,.htm,.eml,.msg,.jpg,.jpeg,.png,.webp,.bmp">
    <section class="card" style="margin-top:18px" aria-labelledby="webH">
      <h2 id="webH">Guardar uma página web</h2>
      <p class="muted" style="margin:6px 0 14px">Cole o endereço de uma página (por exemplo, um acórdão ou um artigo online) ou de um PDF na internet. É guardada uma cópia só com o texto, para a poder consultar mesmo que a página mude.</p>
      <form id="urlForm" class="libbar" style="margin:0"><label class="sr" for="urlIn">Endereço da página</label><input id="urlIn" type="url" placeholder="https://…" autocomplete="off" required><button class="btn primary">Guardar página</button></form>
    </section>
    <section class="card" style="margin-top:18px" aria-labelledby="folderH">
      <h2 id="folderH">Importar uma pasta inteira</h2>
      <p class="muted" style="margin:6px 0 14px">Para bibliotecas já organizadas em pastas. Os documentos de todas as subpastas são guardados de uma vez, com os dados sugeridos, e pode revê-los depois. Também pode arrastar uma pasta para a zona acima. Para que isto aconteça sozinho, veja a <a href="#/manutencao">pasta vigiada</a>.</p>
      <label class="btn" for="pickDir">Escolher pasta no computador</label>
      <input id="pickDir" type="file" webkitdirectory class="sr">
      <div id="folderPanel"></div>
    </section>
    <section class="card" style="margin-top:18px" aria-labelledby="scanH">
      <h2 id="scanH">Digitalizar com o scanner</h2>
      <p class="muted" style="margin:6px 0 14px">Só em Windows, com um scanner ligado. Digitalize uma página de cada vez, junte quantas precisar e crie um único PDF pesquisável (o texto é lido por OCR).</p>
      <div class="actions"><button class="btn" id="scanPage">Digitalizar uma página</button><button class="btn primary" id="scanDone" disabled>Criar o PDF</button><button class="btn" id="scanCancel" disabled>Descartar</button></div>
      <p id="scanInfo" class="hint" aria-live="polite"></p><div id="scanThumbs" class="chips"></div>
    </section>
    <section class="card" style="margin-top:18px" aria-labelledby="refH">
      <h2 id="refH">Importar referências (BibTeX ou RIS)</h2>
      <p class="muted" style="margin:6px 0 14px">Para quem já tem uma biblioteca no Zotero, no Mendeley ou no EndNote: exporte-a em BibTeX (.bib) ou RIS (.ris) e escolha o ficheiro aqui. Cada referência passa a ser uma ficha pesquisável, com título, autores, data, fonte, DOI e resumo. <b>Os PDF não vêm</b>: pode juntá-los depois, ou importar a pasta dos PDF à parte.</p>
      <label class="btn" for="pickRefs">Escolher ficheiro de referências</label>
      <input id="pickRefs" type="file" class="sr" accept=".bib,.bibtex,.ris,.txt">
      <div id="refPanel" aria-live="polite"></div>
    </section>
    </div></details>
    <details class="step" id="step2"><summary><span class="stepn">2</span><span class="stept">Reveja os dados sugeridos</span><span class="stepinfo" id="info2">Disponível depois de escolher os ficheiros</span></summary><div class="stepbody" id="review"><p class="muted" id="reviewNone">Depois de escolher os ficheiros, os avisos (ficheiros repetidos, textos quase iguais, leituras fracas) aparecem aqui.</p></div></details>
    <details class="step" id="step3"><summary><span class="stepn">3</span><span class="stept">Guarde na biblioteca</span><span class="stepinfo" id="info3">Disponível depois de escolher os ficheiros</span></summary><div class="stepbody"><div id="queue"></div></div></details>`;
  const drop = $('#drop'), pick = $('#pick');
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.add('over')));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
  pick.onchange = () => { handleFiles([...pick.files]); pick.value = ''; };
  $('#urlForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#urlForm .btn');
    btn.disabled = true; btn.textContent = 'A obter a página…';
    const lp = loadPanel({ title: 'A obter a página…', total: 0 });
    lp.set({ status: 'A descarregar e a extrair o texto. Pode demorar alguns segundos.' });
    $('#queue').append(lp.el);
    try {
      const u = await api('/uploads/url', jsonOpts('POST', { url: $('#urlIn').value.trim() }));
      const f = await getFacets();
      if (u.error) toast(u.error, true); else { addCard(u, f); updateSaveBar(); $('#urlIn').value = ''; }
    } catch (err) { toast(err.message, true); }
    lp.remove();
    btn.disabled = false; btn.textContent = 'Guardar página';
  };
  $('#pickDir').onchange = (e) => {
    folderFlow([...e.target.files].map((file) => ({ file, rel: file.webkitRelativePath || file.name })));
    e.target.value = '';
  };



  /* ----- importar referências (BibTeX / RIS) ----- */
  $('#pickRefs').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const panel = $('#refPanel');
    if (file.size > 8 * 1024 * 1024) { panel.innerHTML = '<div class="notice err">O ficheiro é muito grande (mais de 8 MB).</div>'; return; }
    panel.innerHTML = '<div class="loading"><span class="spin"></span>A ler as referências…</div>';
    let r;
    try {
      r = await api('/references/parse', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-file-name': encodeURIComponent(file.name) }, body: await file.text() });
    } catch (err) { panel.innerHTML = `<div class="notice err">${esc(err.message)}</div>`; return; }
    const fresh = r.entries.filter((x) => !x.duplicate).length;
    panel.innerHTML = `<h3 class="subh">${plural(r.entries.length, 'referência encontrada', 'referências encontradas')} (${r.format === 'ris' ? 'RIS' : 'BibTeX'})</h3>
      <p class="hint">${fresh} nova(s)${r.entries.length - fresh ? `, ${r.entries.length - fresh} que já parece(m) existir (ficam de fora)` : ''}${r.skipped ? `, ${r.skipped} sem título (ignorada(s))` : ''}. Desmarque as que não quer.</p>
      <div class="tablewrap" style="max-height:340px;overflow:auto"><table class="docs"><thead><tr><th class="cb"><label class="sr" for="refAll">Selecionar todas</label><input type="checkbox" id="refAll" checked></th><th>Título</th><th>Autores</th><th>Data</th><th>Tipo</th></tr></thead><tbody>
        ${r.entries.map((x, i) => `<tr><td class="cb"><label class="sr" for="ref${i}">Importar ${esc(x.title)}</label><input type="checkbox" id="ref${i}" data-ref="${i}" ${x.duplicate ? 'disabled' : 'checked'}></td>
          <td>${esc(x.title)}${x.duplicate ? ` <span class="chip">Já existe: <a href="#/doc/${x.duplicate.id}" target="_blank" rel="noopener">abrir</a></span>` : ''}</td><td>${esc(x.authors.slice(0, 3).join('; '))}${x.authors.length > 3 ? '…' : ''}</td><td>${esc(x.date)}</td><td>${esc(x.nature)}</td></tr>`).join('')}</tbody></table></div>
      <div class="grid2" style="margin-top:12px"><div class="field"><label for="refTag">Etiqueta a aplicar</label><input id="refTag" value="referência" maxlength="60"></div>
        <div class="field"><label for="refCol">Juntar numa coleção (opcional)</label><input id="refCol" maxlength="120" placeholder="Nome da coleção"></div></div>
      <div class="actions"><button class="btn primary" id="refGo">Importar as referências escolhidas</button></div><div id="refOut" aria-live="polite"></div>`;
    $('#refAll').onchange = (ev) => $$('[data-ref]:not(:disabled)', panel).forEach((c) => (c.checked = ev.target.checked));
    $('#refGo').onclick = async () => {
      const chosen = $$('[data-ref]:checked', panel).map((c) => r.entries[+c.dataset.ref]);
      if (!chosen.length) return toast('Escolha pelo menos uma referência.', true);
      const go = $('#refGo');
      go.disabled = true;
      const total = { imported: 0, duplicates: 0, errors: 0 };
      try {
        for (let i = 0; i < chosen.length; i += 100) {
          $('#refOut').innerHTML = `<span class="spin"></span> A importar… ${Math.min(i + 100, chosen.length)} de ${chosen.length}`;
          const part = await api('/references/import', jsonOpts('POST', { entries: chosen.slice(i, i + 100), tag: $('#refTag').value, collection: $('#refCol').value }));
          for (const k of Object.keys(total)) total[k] += part[k];
        }
        invalidate();
        $('#refOut').innerHTML = `<div class="notice ${total.errors ? 'warn' : 'ok'}"><b>${plural(total.imported, 'referência importada', 'referências importadas')}</b>${total.duplicates ? `, ${plural(total.duplicates, 'já existia', 'já existiam')}` : ''}${total.errors ? `, ${plural(total.errors, 'com erro', 'com erros')}` : ''}. <a href="#/library?${qs({ tagIs: $('#refTag').value })}">Ver na biblioteca</a></div>`;
      } catch (e) { $('#refOut').innerHTML = `<div class="notice err">${esc(e.message)}</div>`; go.disabled = false; }
    };
  };

  /* ----- digitalização direta ----- */
  let scanSession = '';
  const scanState = (n) => {
    $('#scanInfo').textContent = n ? `${plural(n, 'página digitalizada', 'páginas digitalizadas')}. Pode juntar mais páginas ou criar o PDF.` : '';
    $('#scanDone').disabled = !n; $('#scanCancel').disabled = !n;
    $('#scanThumbs').innerHTML = Array.from({ length: n }, (_, i) => `<a class="chip" href="/api/scan/${scanSession}/${i + 1}" target="_blank" rel="noopener">Página ${i + 1}</a>`).join('');
  };
  $('#scanPage').onclick = async () => {
    const b = $('#scanPage');
    b.disabled = true; $('#scanInfo').textContent = 'A digitalizar… siga as indicações do scanner.';
    try {
      const r = await api('/scan/page', jsonOpts('POST', { session: scanSession }));
      scanSession = r.session;
      scanState(r.pages);
      if (r.cancelled) toast('Digitalização cancelada.');
    } catch (e) { toast(e.message, true); scanState(0); }
    b.disabled = false;
  };
  $('#scanCancel').onclick = async () => {
    if (!(await confirmDlg('Descartar as páginas digitalizadas?', 'As páginas digitalizadas até agora são eliminadas.', 'Descartar'))) return;
    await api('/scan/' + scanSession, { method: 'DELETE' }).catch(() => {});
    scanSession = ''; scanState(0);
  };
  $('#scanDone').onclick = async () => {
    const b = $('#scanDone');
    b.disabled = true; b.textContent = 'A criar o PDF…';
    try {
      const u = await api('/scan/finish', jsonOpts('POST', { session: scanSession, name: 'Documento digitalizado ' + new Date().toLocaleDateString('pt-PT') }));
      const f = await getFacets();
      scanSession = ''; scanState(0);
      addCard(u, f); updateSaveBar();
    } catch (e) { toast(e.message, true); }
    b.textContent = 'Criar o PDF'; b.disabled = !scanSession;
  };

  /* ----- importação de pastas ----- */
  async function collectEntries(entries) {
    const out = [];
    const readAll = (reader) => new Promise((res, rej) => {
      const acc = [];
      const next = () => reader.readEntries((b) => (b.length ? (acc.push(...b), next()) : res(acc)), rej);
      next();
    });
    const walk = async (en, base) => {
      if (en.isFile) out.push({ file: await new Promise((res, rej) => en.file(res, rej)), rel: base + en.name });
      else for (const child of await readAll(en.createReader())) await walk(child, base + en.name + '/');
    };
    for (const en of entries) await walk(en, '');
    return out;
  }
  let importing = false;
  function folderFlow(all) {
    const panel = $('#folderPanel');
    const items = all.filter((i) => SUPPORTED.test(i.file.name) && !i.file.name.startsWith('~$'));
    const ignored = all.length - items.length;
    if (!items.length) {
      panel.innerHTML = `<div class="notice warn" style="margin-top:14px">${all.length ? 'Não foram encontrados PDF, DOCX, DOC ou TXT nesta pasta.' : 'A pasta está vazia, ou a aplicação não conseguiu ler o seu conteúdo.'}</div>`;
      return;
    }
    const root = items[0].rel.split('/')[0];
    const size = items.reduce((n, i) => n + i.file.size, 0);
    panel.innerHTML = `<div class="notice info" style="margin-top:14px">Pasta <b>${esc(root)}</b>: ${plural(items.length, 'documento encontrado', 'documentos encontrados')} (${fmtSize(size)})${ignored ? `; ${plural(ignored, 'ficheiro ignorado', 'ficheiros ignorados')} por não ${ignored === 1 ? 'ser' : 'serem'} PDF, Word ou texto` : ''}.</div>
      <label class="check"><input type="checkbox" id="optCat" checked> Usar o nome da subpasta de cada documento como categoria</label>
      <label class="check"><input type="checkbox" id="optTag" checked> Marcar os documentos com a etiqueta “Por rever”, para os rever depois</label>
      <label class="check"><input type="checkbox" id="optOcr" checked> Ler por OCR os PDF digitalizados (sem texto), em segundo plano</label>
      <p class="hint">Ficheiros que já existem na biblioteca são ignorados. Se a importação for interrompida, escolha a mesma pasta outra vez: o que já foi importado não é repetido.</p>
      <div class="actions"><button class="btn primary lg" id="goImport">Importar ${plural(items.length, 'documento', 'documentos')}</button><button class="btn lg" id="cancelImport">Cancelar</button></div>`;
    $('#cancelImport').onclick = () => (panel.innerHTML = '');
    $('#goImport').onclick = () => runImport(items, { folderCategory: $('#optCat').checked, tag: $('#optTag').checked ? 'Por rever' : '', ocr: $('#optOcr').checked });
  }
  async function runImport(all, opts) {
    if (importing) return;
    importing = true;
    let cancelled = false, done = 0;
    const panel = $('#folderPanel');
    const results = [];
    const lp = loadPanel({ title: 'A importar a pasta…', total: all.length, cancel: () => { cancelled = true; } });
    panel.innerHTML = '';
    panel.append(lp.el);
    panel.insertAdjacentHTML('beforeend', '<p class="hint">Não feche esta página até terminar. Pode demorar vários minutos se a pasta for grande.</p>');
    let current = '';
    const tick = () => lp.set({ fraction: all.length ? done / all.length : 1, done, count: all.length, status: current || 'A verificar o que já está na biblioteca…' });
    tick();

    // pré-verificação barata (nome + tamanho): não envia o que já está na biblioteca
    let known = [];
    try { known = await api('/import/precheck', jsonOpts('POST', { files: all.map((i) => ({ name: i.file.name, size: i.file.size })) })); } catch { /* segue sem pré-verificação */ }
    const items = [];
    all.forEach((it, i) => { if (known[i]) { results.push({ status: 'known', rel: it.rel }); done++; } else items.push(it); });
    tick();

    const send = async (batch) => {
      const fd = new FormData();
      batch.forEach((i) => { fd.append('files', i.file); fd.append('paths', i.rel); });
      fd.append('folderCategory', opts.folderCategory ? '1' : '');
      fd.append('tag', opts.tag);
      fd.append('ocr', opts.ocr ? '1' : '');
      const pid = newProgressId();
      const stopWatch = watchProgress(pid, (p) => { current = `${p.file}: página ${p.done} de ${p.total}`; tick(); });
      try { return await api('/import', { method: 'POST', body: fd, headers: { 'x-progress-id': pid } }); } finally { stopWatch(); }
    };
    for (let i = 0; i < items.length && !cancelled;) {
      const batch = []; let bytes = 0;
      while (i < items.length && batch.length < 10 && (!batch.length || bytes + items[i].file.size < 80e6)) { bytes += items[i].file.size; batch.push(items[i++]); }
      current = `A ler ${batch.length === 1 ? batch[0].file.name : `${batch.length} ficheiros, a começar por ${batch[0].file.name}`}…`;
      tick();
      try {
        results.push(...(await send(batch)));
      } catch {
        // falhou o lote (ex.: um ficheiro demasiado grande): tenta um a um para isolar o problema
        for (const it of batch) {
          try { results.push(...(await send([it]))); } catch (e) { results.push({ fileName: it.file.name, rel: it.rel, status: 'error', error: e.message }); }
        }
      }
      done += batch.length;
      tick();
    }
    importing = false;
    lp.stop();
    invalidate();
    const by = (s) => results.filter((r) => r.status === s);
    const imp = by('imported'), dup = by('duplicate'), err = by('error'), prev = by('known');
    const left = all.length - done;
    const ocrN = imp.filter((r) => r.ocr).length;
    panel.innerHTML = `
      <div class="notice ${err.length ? 'warn' : 'ok'}" style="margin-top:16px"><b>${cancelled ? 'Importação interrompida.' : 'Importação concluída.'}</b><br>
        ${plural(imp.length, 'documento importado', 'documentos importados')}${prev.length + dup.length ? ` · ${plural(prev.length + dup.length, 'já existia e foi ignorado', 'já existiam e foram ignorados')}` : ''}${err.length ? ` · ${plural(err.length, 'ficheiro com problemas', 'ficheiros com problemas')}` : ''}${left ? ` · ${plural(left, 'ainda por importar', 'ainda por importar')}` : ''}.</div>
      ${ocrN ? `<div class="notice info">${plural(ocrN, 'PDF digitalizado está', 'PDF digitalizados estão')} a ser lido(s) por OCR em segundo plano; ficam pesquisáveis aos poucos.</div>` : ''}
      ${imp.some((r) => r.near?.length) ? `<div class="notice warn"><b>${plural(imp.filter((r) => r.near?.length).length, 'documento importado é quase igual', 'documentos importados são quase iguais')}</b> a outro que já tinha. Ficou com a etiqueta «Quase duplicado», para os poder rever (e apagar um deles, se for caso disso).
        <ul>${imp.filter((r) => r.near?.length).slice(0, 30).map((r) => `<li><a href="#/doc/${r.id}">${esc(r.title)}</a> — ${r.near[0].similarity} % igual a <a href="#/doc/${r.near[0].id}">${esc(r.near[0].title)}</a> · <a href="#/comparar?a=${r.near[0].id}&b=${r.id}">ver diferenças</a></li>`).join('')}</ul>
        <a class="btn sm" href="#/library?${qs({ tagIs: 'Quase duplicado' })}">Ver todos com esta etiqueta</a></div>` : ''}
      ${imp.some((r) => r.noText && !r.ocr) ? `<div class="notice warn">${plural(imp.filter((r) => r.noText && !r.ocr).length, 'documento não tem', 'documentos não têm')} texto pesquisável.</div>` : ''}
      ${dup.length || err.length ? `<details style="margin-bottom:14px"><summary>Ver pormenores</summary><ul>${dup.map((r) => `<li>${esc(r.rel)} — já existe: <a href="#/doc/${r.duplicateOf.id}">${esc(r.duplicateOf.title)}</a></li>`).join('')}${err.map((r) => `<li>${esc(r.rel)} — ${esc(r.error)}</li>`).join('')}</ul></details>` : ''}
      <div class="actions">${imp.length && opts.tag ? `<a class="btn primary lg" href="#/library?${qs({ tagIs: opts.tag })}">Rever os documentos importados</a>` : ''}<a class="btn lg" href="#/library?sort=added&order=desc">Ver na biblioteca</a></div>`;
    if (imp.length) toast(`${plural(imp.length, 'documento importado', 'documentos importados')}.`);
  }

  /* ----- carregamento ficheiro a ficheiro, com revisão ----- */
  const cards = new Map();
  let settings = { onlineLookup: false };
  getSettings().then((x) => (settings = x)).catch(() => {});
  /** Os ficheiros seguem um a um (dois de cada vez): a barra mostra o envio e a leitura de cada um, e os cartões vão aparecendo. */
  async function handleFiles(files) {
    if (!files.length) return;
    let stopped = false;
    const panel = loadPanel({ title: files.length === 1 ? 'A ler o ficheiro…' : `A ler ${files.length} ficheiros…`, total: files.length, cancel: files.length > 1 ? () => { stopped = true; } : null });
    $('#loadSlot').append(panel.el);
    const state = files.map(() => 0); // 0..1 de cada ficheiro: metade o envio, metade a leitura no servidor
    let done = 0, next = 0, shown = 0, failed = 0;
    const details = new Map(); // ficheiro em curso → o que está a acontecer com ele
    const refresh = (status) => {
      panel.set({ fraction: state.reduce((a, b) => a + b, 0) / files.length, done, count: files.length, status: status || [...details.values()].join(' · ') });
    };
    refresh('A enviar para a biblioteca…');
    let facets = null;
    const worker = async () => {
      while (next < files.length && !stopped) {
        const i = next++;
        const file = files[i];
        details.set(i, `A enviar ${file.name}…`);
        const fd = new FormData();
        fd.append('files', file);
        const pid = newProgressId();
        let stopWatch = () => {};
        try {
          const res = await uploadForm('/uploads', fd, {
            headers: { 'x-progress-id': pid },
            onProgress: (p) => { state[i] = p * 0.5; refresh(); },
            onSent: () => {
              state[i] = 0.5; details.set(i, `A extrair o texto de ${file.name}…`); refresh();
              // nos PDF, o servidor diz em que página vai: a segunda metade da barra acompanha-o
              stopWatch = watchProgress(pid, (p) => { state[i] = 0.5 + 0.5 * Math.min(1, p.done / p.total); details.set(i, `${file.name}: página ${p.done} de ${p.total}`); refresh(); });
            },
          });
          facets = facets || (await getFacets());
          if (!$('#sugnote') && res.some((u) => !u.error)) $('#review').insertAdjacentHTML('afterbegin', '<div class="notice info" id="sugnote">Os campos assinalados com <span class="sugg">Sugerido — confirme</span> foram preenchidos automaticamente a partir do conteúdo do documento. Reveja-os e corrija o que for necessário antes de guardar.</div>');
          for (const u of res) { addCard(u, facets); shown++; }
          updateSaveBar();
          refreshSteps(true);
        } catch (e) { failed++; toast(`${file.name}: ${e.message}`, true); }
        stopWatch();
        details.delete(i);
        state[i] = 1; done++;
        refresh(done === files.length ? 'Concluído.' : undefined);
      }
    };
    await Promise.all([worker(), worker()]);
    panel.set({ fraction: done / files.length, done, count: files.length, status: stopped && done < files.length ? 'Cancelado: os restantes não foram lidos.' : 'Concluído.', working: false });
    panel.stop();
    setTimeout(() => panel.remove(), shown || failed ? 900 : 2500);
  }
  const setStatus = (el, kind, text) => { const s = $('.status', el); s.className = 'status ' + kind; s.textContent = text; };
  /** Passos 2 e 3: resumo dos avisos e da lista; abre e fecha os passos conforme haja ficheiros. */
  const alertsByCard = new Map();
  function refreshSteps(arrived) {
    const total = cards.size, pending = [...cards.values()].filter((c) => !c.saved).length;
    const withAlerts = [...alertsByCard.values()].filter((x) => x.html).length;
    $('#info1').textContent = total ? plural(total, 'ficheiro na lista', 'ficheiros na lista') : '';
    $('#info2').textContent = !total ? 'Disponível depois de escolher os ficheiros' : withAlerts ? plural(withAlerts, 'ficheiro com avisos', 'ficheiros com avisos') : 'Sem avisos';
    $('#info3').textContent = !total ? 'Disponível depois de escolher os ficheiros' : pending ? plural(pending, 'documento por guardar', 'documentos por guardar') : 'Tudo guardado';
    const list = [...alertsByCard.values()].filter((x) => x.html).map((x) => x.html).join('');
    $('#reviewNone')?.remove();
    let box = $('#alerts');
    if (!box) { box = document.createElement('div'); box.id = 'alerts'; $('#review').append(box); }
    box.innerHTML = list || (total ? '<p class="muted">Nada de especial a rever: não há ficheiros repetidos nem avisos. Confirme os dados de cada ficheiro no passo 3.</p>' : '');
    if (arrived && total) { $('#step1').open = false; $('#step2').open = withAlerts > 0; $('#step3').open = true; }
  }
  const BASICS = [['title', 'Título'], ['author', 'Autor(es)'], ['date', 'Data'], ['nature', 'Natureza']];
  function addCard(u, f) {
    const el = document.createElement('section');
    el.className = 'card up-card';
    if (u.error) {
      el.innerHTML = `<div class="up-head"><h3>${esc(u.fileName)}</h3><span class="status error">Não adicionado</span></div><div class="notice err">${esc(u.error)}</div><button class="btn" data-x>Dispensar</button>`;
      $('[data-x]', el).onclick = () => el.remove();
      $('#queue').append(el);
      return;
    }
    const s = u.suggestions;
    const marked = { title: !!s.title, author: !!s.author, nature: !!s.nature, date: !!s.date, source: !!s.source, keywords: s.keywords.length > 0, description: !!s.description };
    const flags = [u.duplicate ? 'Já existe na biblioteca' : '', u.near?.length ? 'Quase igual a outro' : '', u.warnings.length ? plural(u.warnings.length, 'aviso', 'avisos') : ''].filter(Boolean);
    el.innerHTML = `
      <div class="up-head"><h3>${extBadge(u.ext)}${esc(u.fileName)}</h3><span class="status">Por guardar</span></div>
      <p class="muted up-sub">${fmtSize(u.size)}${u.pages ? ` · ${plural(u.pages, 'página', 'páginas')}` : ''} · ${u.textLength.toLocaleString('pt-PT')} caracteres lidos${flags.length ? ` · <span class="up-flag">${flags.map(esc).join(' · ')}</span>` : ''}</p>
      <dl class="up-basics" data-basics></dl>
      ${u.needsOcr ? '<label class="check"><input type="checkbox" data-ocr checked> Ler o texto por OCR depois de guardar (torna o documento pesquisável)</label>' : ''}
      <div class="msg"></div>
      <div class="actions"><button type="button" class="btn" data-edit>Alterar detalhes</button><button type="button" class="btn danger" data-x>Remover da lista</button></div>
      <div class="up-detail" hidden><div class="up-body">
        <form>${metaFields({ ...s, tags: [], category: '' }, f, { suggested: marked })}</form>
        <div><fieldset class="fset"><legend>Ficheiro</legend>
          <div class="fileinfo"><span><b>Nome:</b> ${esc(u.fileName)}</span><span><b>Tamanho:</b> ${fmtSize(u.size)}${u.pages ? ` · ${plural(u.pages, 'página', 'páginas')}` : ''}</span>
          <span><b>Texto lido:</b> ${u.textLength.toLocaleString('pt-PT')} caracteres</span>
          ${s.savedBy || s.fileCreated ? `<span><b>Guardado por:</b> ${esc(s.savedBy || 'não indicado')}${s.fileCreated ? ` · criado em ${esc(fmtDate(s.fileCreated))}` : ''} <span class="muted">(só informação: não é o autor nem a data)</span></span>` : ''}
          ${s.identifiers?.length ? `<span><b>Identificadores detetados:</b> ${s.identifiers.map(esc).join('; ')}</span>` : ''}</div>
          ${s.doi && settings.onlineLookup ? '<div class="actions" style="margin-bottom:8px"><button type="button" class="btn" data-doi>Completar com o DOI (' + esc(s.doi) + ')</button></div>' : ''}
          ${aiSuggestButton(settings) ? `<div class="actions" style="margin-bottom:8px">${aiSuggestButton(settings)}</div>` : ''}
          <div class="actions"><button type="button" class="btn" data-prev>Ver pré-visualização</button></div>
          <div class="previewbox" hidden style="margin-top:14px"></div></fieldset></div>
      </div></div>`;
    // os campos e os botões do pop-up ficam no bloco «.up-body», que viaja entre o cartão e o pop-up
    const body = $('.up-body', el);
    const form = bindMetaFields(body, { keywords: s.keywords, tags: [] });
    $('form', body).onsubmit = (e) => e.preventDefault();
    bindAiSuggest(body, form, `/uploads/${u.uploadId}/ai-suggest`);
    const summarize = () => {
      const r = form.read();
      const val = (k) => (k === 'date' ? fmtDate(r.date) : r[k]);
      $('[data-basics]', el).innerHTML = BASICS.map(([k, label]) => `<div><dt>${label}</dt><dd>${val(k) ? esc(val(k)) : '<span class="muted">Por preencher</span>'}${marked[k] && r[k] === s[k] ? ' <span class="sugg">Sugerido</span>' : ''}</dd></div>`).join('')
        + (r.keywords.length ? `<div><dt>Palavras-chave</dt><dd>${r.keywords.slice(0, 6).map(esc).join('; ')}${r.keywords.length > 6 ? '…' : ''}</dd></div>` : '');
    };
    summarize();
    const doiBtn = $('[data-doi]', body);
    if (doiBtn) doiBtn.onclick = async () => {
      try { form.fill(await api('/lookup/doi', jsonOpts('POST', { doi: s.doi })), false); toast('Dados completados a partir do DOI. Reveja antes de guardar.'); } catch (err) { toast(err.message, true); }
    };
    $('[data-prev]', body).onclick = (e) => {
      const box = $('.previewbox', body);
      if (box.hidden) { box.innerHTML = `<iframe title="Pré-visualização de ${esc(u.fileName)}" src="/api/uploads/${u.uploadId}/preview"></iframe>`; box.hidden = false; e.target.textContent = 'Ocultar pré-visualização'; }
      else { box.hidden = true; box.innerHTML = ''; e.target.textContent = 'Ver pré-visualização'; }
    };
    // «Alterar detalhes»: o bloco com todos os campos passa para um pop-up deste ficheiro e volta ao cartão ao fechar
    const edit = () => {
      const detail = $('.up-detail', el);
      const dlg = document.createElement('dialog');
      dlg.className = 'wide up-dialog';
      dlg.setAttribute('aria-label', `Detalhes de ${u.fileName}`);
      dlg.innerHTML = `<h3>Detalhes de «${esc(u.fileName)}»</h3><div class="up-dialog-body"></div><div class="row"><button type="button" class="btn primary" data-ok>Concluído</button></div>`;
      $('.up-dialog-body', dlg).append(body);
      document.body.append(dlg);
      dlg.addEventListener('close', () => { detail.append(body); dlg.remove(); summarize(); });
      $('[data-ok]', dlg).onclick = () => dlg.close();
      dlg.showModal();
      return dlg;
    };
    $('[data-edit]', el).onclick = edit;
    $('[data-x]', el).onclick = async () => {
      if (!(await confirmDlg('Remover da lista?', `“${u.fileName}” não será guardado na biblioteca.`, 'Remover'))) return;
      await api('/uploads/' + u.uploadId, { method: 'DELETE' }).catch(() => {});
      cards.delete(el); alertsByCard.delete(el); el.remove(); updateSaveBar(); refreshSteps();
    };
    const alertHtml = [
      u.duplicate ? `<div class="notice warn">Este ficheiro parece já existir na biblioteca: <a href="#/doc/${u.duplicate.id}" target="_blank" rel="noopener">${esc(u.duplicate.title)}</a>. Pode guardá-lo na mesma ou removê-lo da lista, no passo 3.</div>` : '',
      u.near?.length ? `<div class="notice warn">${nearChip(u.near, 'upload')} O texto é quase igual ao de um documento já guardado. Passe o rato sobre a etiqueta para ver detalhes.</div>` : '',
      ...u.warnings.map((w) => `<div class="notice warn">${esc(w)}</div>`),
    ].join('');
    alertsByCard.set(el, { html: alertHtml ? `<div class="alertgroup"><h4>${esc(u.fileName)}</h4>${alertHtml}</div>` : '' });
    cards.set(el, { u, form, saved: false, edit });
    $('#queue').append(el);
  }
  function updateSaveBar() {
    $('#savebar')?.remove();
    const pending = [...cards.entries()].filter(([, c]) => !c.saved);
    const saved = cards.size - pending.length;
    const bar = document.createElement('div');
    bar.className = 'savebar'; bar.id = 'savebar';
    if (!pending.length) {
      if (!saved) return;
      bar.innerHTML = `<span class="notice ok" style="margin:0">${plural(saved, 'documento guardado', 'documentos guardados')} na biblioteca.</span><span class="actions"><button class="btn" id="more">Adicionar mais</button><a class="btn primary" href="#/library?sort=added&order=desc">Ver na biblioteca</a></span>`;
    } else {
      const n = pending.length;
      bar.innerHTML = `<span>${plural(n, 'documento por guardar', 'documentos por guardar')}. Reveja os dados e carregue em guardar.</span><button class="btn primary lg" id="saveAll">${n > 1 ? `Guardar ${n} documentos` : 'Guardar documento'}</button>`;
    }
    $('#queue').append(bar);
    const more = $('#more', bar);
    if (more) more.onclick = () => uploadView();
    const btn = $('#saveAll', bar);
    if (btn) btn.onclick = async () => {
      btn.disabled = true;
      let ok = 0;
      for (const [el, c] of pending) {
        const form = $('form', el);
        if (!form.reportValidity()) { setStatus(el, 'error', 'Corrija os campos'); btn.disabled = false; el.scrollIntoView({ block: 'center' }); const dlg = c.edit(); setTimeout(() => $('form', dlg).reportValidity(), 60); return; }
        setStatus(el, 'saving', 'A guardar…');
        try {
          const doc = await api('/documents', jsonOpts('POST', { uploadId: c.u.uploadId, ocr: !!$('[data-ocr]', el)?.checked, ...c.form.read() }));
          c.saved = true; ok++;
          $$('input,textarea,button[data-x],button[data-edit]', el).forEach((x) => (x.disabled = true));
          $$('.chipbox button', el).forEach((x) => x.remove());
          setStatus(el, 'saved', 'Guardado');
          $('.msg', el).innerHTML = `<div class="notice ok">Documento guardado. <a href="#/doc/${doc.id}">Abrir a ficha</a></div>`;
        } catch (err) {
          setStatus(el, 'error', 'Não guardado');
          $('.msg', el).innerHTML = `<div class="notice err">${esc(err.message)}</div>`;
        }
      }
      invalidate();
      refreshSteps();
      if (ok) toast(`${plural(ok, 'documento guardado', 'documentos guardados')} com sucesso.`);
      updateSaveBar();
    };
  }

  /* ----- ficheiros e pastas largados em qualquer ponto da aplicação ----- */
  liveDrop = async (p) => {
    $('#step1').open = true;
    if (p.entries.some((en) => en.isDirectory)) folderFlow(await collectEntries(p.entries));
    else handleFiles(p.files);
  };
  if (pendingDrop) { const p = pendingDrop; pendingDrop = null; liveDrop(p); }
}
