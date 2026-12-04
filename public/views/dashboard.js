import { view, $, esc, qs, plural, api, loading, getFacets, fmtDate, fmtTs, fmtDateTime, go, remember, getSettings, jsonOpts, refresh, toast } from '../core.js';
import { docList, newsLink } from '../components.js';
import { updateInfo, installUpdate } from '../updatecheck.js';

const DAY = 864e5;

export default async function dashboard({ live }) {
  loading();
  const [s, f, hist, due, set] = await Promise.all([api('/stats'), getFacets(true), api('/history'), api('/deadlines/due').catch(() => []), getSettings().catch(() => ({}))]);
  if (!live()) return;
  const dipList = (list) => list.slice(0, 3).map((x) => `<a href="#/doc/${x.docId}">${esc(x.label)}</a> (${plural(x.docs, 'documento', 'documentos')}${x.status === 'revogado' ? '' : ', confirmado a ' + esc(fmtDate(x.checkedAt.slice(0, 10)))})`).join('; ') + (list.length > 3 ? '…' : '.');
  const toReview =(f.tags.find((t) => t.value.toLowerCase() === 'por rever') || {}).n || 0;
  const backupOld = !s.lastBackup || Date.now() - new Date(s.lastBackup) > 30 * DAY;
  const integ = s.integrity;
  const notices = [
    integ?.problems ? `<div class="notice err"><b>A última verificação da biblioteca (${esc(fmtDateTime(integ.at))}) encontrou ${plural(integ.problems, 'problema', 'problemas')}.</b> Pode ser um ficheiro em falta ou um índice desatualizado. <a class="btn sm" href="#/manutencao">Ver e reparar</a></div>` : '',
    due.length ? `<div class="notice ${due.some((x) => x.overdue) ? 'err' : 'warn'}"><b>${plural(due.length, 'prazo a precisar de atenção', 'prazos a precisar de atenção')}:</b> ${due.slice(0, 3).map((x) => `${esc(x.title)} (${x.overdue ? 'terminou a ' : x.today ? 'termina hoje, ' : 'até '}${esc(fmtDate(x.date))})`).join('; ')}${due.length > 3 ? '…' : ''} <a class="btn sm" href="#/prazos">Ver prazos</a></div>` : '',
    s.total && backupOld ? `<div class="notice warn"><b>${s.lastBackup ? 'A última cópia de segurança tem mais de 30 dias.' : 'Ainda não fez nenhuma cópia de segurança.'}</b> Uma cópia protege a sua biblioteca se o computador avariar. <a class="btn sm" href="#/manutencao">Fazer cópia agora</a></div>` : '',
    toReview ? `<div class="notice info">Tem ${plural(toReview, 'documento', 'documentos')} marcados “Por rever”. <a class="btn sm" href="#/rever">Rever um a um</a></div>` : '',
    s.diplomaAlerts?.revoked.length ? `<div class="notice err"><b>${plural(s.diplomaAlerts.revoked.length, 'diploma que registou como revogado ainda é citado', 'diplomas que registou como revogados ainda são citados')} na biblioteca:</b> ${dipList(s.diplomaAlerts.revoked)} Confirme se os documentos não estão desatualizados.</div>` : '',
    s.diplomaAlerts?.stale.filter((x) => x.status !== 'revogado').length ? `<div class="notice warn"><b>${plural(s.diplomaAlerts.stale.filter((x) => x.status !== 'revogado').length, 'diploma confirmado há mais de 6 meses', 'diplomas confirmados há mais de 6 meses')}:</b> ${dipList(s.diplomaAlerts.stale.filter((x) => x.status !== 'revogado'))} Volte a confirmar a vigência no site oficial e registe-a na ficha.</div>` : '',
    s.unreadCount &&!(set.unreadSnoozedAt && Date.now() - new Date(set.unreadSnoozedAt) < 7 * DAY) ? `<div class="notice info" id="unreadNote">Tem ${plural(s.unreadCount, 'documento', 'documentos')} que ainda não abriu. <a class="btn sm" href="#/library?unread=1&sort=added&order=asc">Ver quais</a> <button class="btn sm" type="button" id="unreadSnooze">Lembrar daqui a uma semana</button></div>` : '',
    s.ocrActive ? `<div class="notice info">A ler o texto de ${plural(s.ocrActive, 'documento digitalizado', 'documentos digitalizados')} (OCR) em segundo plano. Pode continuar a trabalhar. <a href="#/library?ocr=needed">Ver</a></div>` : '',
    s.ocrWeak ? `<div class="notice warn">${plural(s.ocrWeak, 'documento digitalizado ficou', 'documentos digitalizados ficaram')} com a leitura fraca (pouco texto ou muitos erros), por isso a pesquisa pode falhar. <a class="btn sm" href="#/manutencao">Rever a leitura</a> <a href="#/library?ocr=weak">Ver quais</a></div>` : '',
    s.ocrNeeded ? `<div class="notice warn">${plural(s.ocrNeeded, 'documento não tem', 'documentos não têm')} texto pesquisável (digitalizados). <a class="btn sm" href="#/manutencao">Aplicar OCR</a> <a href="#/library?ocr=needed">Ver quais</a></div>` : '',
  ].join('');
  // «primeiros passos»: uma lista curta que se vai riscando sozinha e desaparece quando está completa
  const steps = [
    { done: s.total > 0, label: 'Adicionar o primeiro documento', hint: 'o JurisIndex lê o texto e sugere os dados da ficha', href: '#/upload' },
    { done: hist.length > 0, label: 'Pesquisar uma palavra', hint: 'procura nos títulos, nas notas e dentro dos documentos', href: '#/search' },
    { done: (f.categories?.length || 0) + (f.tags?.length || 0) > 0, label: 'Organizar com categorias ou etiquetas', hint: 'na ficha de cada documento', href: '#/organizar' },
    { done: s.collections.length > 0, label: 'Criar uma coleção para um processo', hint: 'junta documentos de assuntos diferentes', href: '#/colecoes?novo=1' },
    { done: !!s.lastBackup, label: 'Fazer uma cópia de segurança', hint: 'protege a biblioteca se o computador avariar', href: '#/manutencao' },
    { done: !!set.tutorialDone, label: 'Ver o tutorial', hint: 'cerca de 3 minutos', href: '#/ajuda' },
  ];
  const stepsDone = steps.filter((x) => x.done).length;
  const checklist = !set.checklistHidden && stepsDone < steps.length ? `<section class="card checklist" aria-labelledby="ckH">
      <div class="section-title"><h2 id="ckH">Primeiros passos <span class="muted">(${stepsDone} de ${steps.length})</span></h2><button class="btn sm" id="ckHide" type="button">Esconder esta lista</button></div>
      <div class="ck-bar" role="progressbar" aria-label="Primeiros passos concluídos" aria-valuemin="0" aria-valuemax="${steps.length}" aria-valuenow="${stepsDone}"><span style="width:${Math.round((stepsDone / steps.length) * 100)}%"></span></div>
      <ol class="ck-list">${steps.map((x) => `<li class="${x.done ? 'done' : ''}"><span class="ck-mark" aria-hidden="true">${x.done ? '✓' : ''}</span>${x.done ? `<span>${esc(x.label)} <span class="sr">(feito)</span></span>` : `<span><a href="${x.href}">${esc(x.label)}</a> <span class="muted">— ${esc(x.hint)}</span></span>`}</li>`).join('')}</ol></section>` : '';
  view.innerHTML = `
    <section class="hero">
      <h1>A sua biblioteca jurídica</h1>
      <p>${s.total ? `${plural(s.total, 'documento guardado', 'documentos guardados')}. ` : ''}Pesquise por título, autor, palavra-chave ou no texto integral dos documentos.</p>
      <form id="heroForm"><label class="sr" for="heroQ">Pesquisar</label><input id="heroQ" type="search" placeholder="O que procura?" autocomplete="off"><button class="btn primary">Pesquisar</button></form>
      <div class="row">
        <a class="btn accent lg" href="#/upload">Adicionar documento</a>
        <a class="btn lg" href="#/library">Ver toda a biblioteca</a>
        ${hist.length ? `<span class="muted">Pesquisas recentes:</span> <span class="chips">${hist.slice(0, 5).map((h) => `<a class="chip" href="#/search?${qs({ q: h })}">${esc(h)}</a>`).join('')}</span>` : ''}
      </div>
    </section>
    <div id="updSlot"></div>
    ${notices}
    ${checklist}
    ${s.total ? '' : `<div class="card empty"><h2>A biblioteca está vazia</h2><p>Comece por adicionar o primeiro documento: o JurisIndex lê o texto e sugere os dados da ficha.</p><a class="btn primary lg" href="#/upload">Adicionar documento</a></div>`}
    ${s.total ? `<div class="dash">
      <section><div class="section-title"><h2>Adicionados recentemente</h2><a href="#/library?sort=added&order=desc">Ver todos</a></div>${docList(s.recent, 'Ainda sem documentos.', (d) => [d.nature, d.author, 'adicionado a ' + fmtTs(d.createdAt)])}</section>
      <section><div class="section-title"><h2>Consultados recentemente</h2></div>${docList(s.recentlyAccessed, 'Ainda não abriu nenhum documento.', (d) => [d.nature, d.author, 'consultado a ' + fmtTs(d.lastAccessedAt)])}</section>
      <section><div class="section-title"><h2>Favoritos</h2>${s.favoriteCount > s.favorites.length ? '<a href="#/library?favorite=1">Ver todos (' + s.favoriteCount + ')</a>' : ''}</div>${docList(s.favorites, 'Marque documentos como favoritos na respetiva ficha para os encontrar aqui.')}</section>
      <section><div class="section-title"><h2>Coleções</h2><a href="#/colecoes">Gerir</a></div>
        ${s.collections.length ? `<div class="linkgrid">${s.collections.map((c) => `<a href="#/library?collection=${c.id}"><span>${esc(c.name)}</span><b>${c.n}</b></a>`).join('')}</div>` : '<div class="list"><p class="none">Crie coleções para agrupar documentos por processo ou tema. <a href="#/colecoes">Criar coleção</a></p></div>'}</section>
      <section><div class="section-title"><h2>Pesquisas guardadas</h2></div>
        ${s.savedSearches.length ? `<div class="linkgrid">${s.savedSearches.map((x) => `<a href="#${x.route}?${esc(x.query)}"><span>${esc(x.name)}</span></a>${newsLink(x)}`).join('')}</div>` : '<div class="list"><p class="none">Depois de uma pesquisa, use “Guardar esta pesquisa” para a repetir com um clique.</p></div>'}</section>
      <section><div class="section-title"><h2>Categorias</h2><a href="#/organizar">Gerir</a></div>
        ${f.categories.length ? `<div class="linkgrid">${f.categories.slice(0, 12).map((c) => `<a href="#/library?${qs({ category: c.value })}"><span>${esc(c.value)}</span><b>${c.n}</b></a>`).join('')}</div>` : '<div class="list"><p class="none">Ainda não definiu categorias. Pode atribuí-las na ficha de cada documento.</p></div>'}</section>
      <section class="wide"><div class="section-title"><h2>Por natureza do documento</h2></div>
        <div class="linkgrid">${s.byNature.map((n) => `<a href="#/library${n.nature === 'Sem classificação' ? '' : '?' + qs({ natureIs: n.nature })}"><span>${esc(n.nature)}</span><b>${n.n}</b></a>`).join('')}</div></section>
    </div>` : ''}`;
  const hide = $('#ckHide');
  if (hide) hide.onclick = async () => { try { await api('/settings', jsonOpts('PUT', { checklistHidden: true })); await getSettings(true); toast('Lista escondida. Pode voltar a mostrá-la em «Ajuda e tutorial».'); refresh(); } catch (e) { toast(e.message, true); } };
  const snooze = $('#unreadSnooze');
  if (snooze) snooze.onclick = async () => { try { await api('/settings', jsonOpts('PUT', { unreadSnooze: true })); await getSettings(true); toast('Está bem: lembro-o daqui a uma semana.'); refresh(); } catch (e) { toast(e.message, true); } };
  // aviso de versão nova: a verificação corre ao abrir a aplicação e não atrasa o painel
  updateInfo().then((u) => {
    const slot = $('#updSlot');
    if (!live() || !slot || !u?.newer) return;
    slot.innerHTML = `<div class="notice info"><b>Está disponível a versão ${esc(u.latest)} do JurisIndex</b> (tem a ${esc(u.current)}). ${u.pageUrl ? `<a href="${esc(u.pageUrl)}" target="_blank" rel="noopener">Ver novidades</a> ` : ''}${set.installed && u.installerSha256 ? '<button class="btn sm primary" type="button" id="updNow">Descarregar e instalar</button>' : ''}</div>`;
    const b = $('#updNow');
    if (b) b.onclick = () => installUpdate(u, b);
  });
  $('#heroForm').onsubmit = (e) => { e.preventDefault(); const q = $('#heroQ').value.trim(); remember(q); go('/search', { q }); };
}
