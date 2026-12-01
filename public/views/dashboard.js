import { view, $, esc, qs, plural, api, loading, getFacets, fmtDate, fmtTs, fmtDateTime, go, remember, getSettings } from '../core.js';
import { docList, newsLink } from '../components.js';

const DAY = 864e5;

export default async function dashboard({ live }) {
  loading();
  const [s, f, hist, due, set] = await Promise.all([api('/stats'), getFacets(true), api('/history'), api('/deadlines/due').catch(() => []), getSettings().catch(() => ({}))]);
  let upd = null;
  if (set.onlineUpdates && !sessionStorage.getItem('jx.updchk')) { sessionStorage.setItem('jx.updchk', '1'); upd = await api('/update/check').catch(() => null); }
  if (!live()) return;
  const toReview = (f.tags.find((t) => t.value.toLowerCase() === 'por rever') || {}).n || 0;
  const backupOld = !s.lastBackup || Date.now() - new Date(s.lastBackup) > 30 * DAY;
  const integ = s.integrity;
  const notices = [
    integ?.problems ? `<div class="notice err"><b>A última verificação da biblioteca (${esc(fmtDateTime(integ.at))}) encontrou ${plural(integ.problems, 'problema', 'problemas')}.</b> Pode ser um ficheiro em falta ou um índice desatualizado. <a class="btn sm" href="#/manutencao">Ver e reparar</a></div>` : '',
    due.length ? `<div class="notice ${due.some((x) => x.overdue) ? 'err' : 'warn'}"><b>${plural(due.length, 'prazo a precisar de atenção', 'prazos a precisar de atenção')}:</b> ${due.slice(0, 3).map((x) => `${esc(x.title)} (${x.overdue ? 'terminou a ' : x.today ? 'termina hoje, ' : 'até '}${esc(fmtDate(x.date))})`).join('; ')}${due.length > 3 ? '…' : ''} <a class="btn sm" href="#/prazos">Ver prazos</a></div>` : '',
    upd?.newer ? `<div class="notice info">Está disponível a versão <b>${esc(upd.latest)}</b> do JurisIndex. ${upd.pageUrl ? `<a href="${esc(upd.pageUrl)}" target="_blank" rel="noopener">Ver novidades</a>` : ''}</div>` : '',
    s.total && backupOld ? `<div class="notice warn"><b>${s.lastBackup ? 'A última cópia de segurança tem mais de 30 dias.' : 'Ainda não fez nenhuma cópia de segurança.'}</b> Uma cópia protege a sua biblioteca se o computador avariar. <a class="btn sm" href="#/manutencao">Fazer cópia agora</a></div>` : '',
    toReview ? `<div class="notice info">Tem ${plural(toReview, 'documento', 'documentos')} marcados “Por rever”. <a class="btn sm" href="#/rever">Rever um a um</a></div>` : '',
    s.ocrActive ? `<div class="notice info">A ler o texto de ${plural(s.ocrActive, 'documento digitalizado', 'documentos digitalizados')} (OCR) em segundo plano. Pode continuar a trabalhar. <a href="#/library?ocr=needed">Ver</a></div>` : '',
    s.ocrNeeded ? `<div class="notice warn">${plural(s.ocrNeeded, 'documento não tem', 'documentos não têm')} texto pesquisável (digitalizados). <a class="btn sm" href="#/manutencao">Aplicar OCR</a> <a href="#/library?ocr=needed">Ver quais</a></div>` : '',
  ].join('');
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
    ${notices}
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
  $('#heroForm').onsubmit = (e) => { e.preventDefault(); const q = $('#heroQ').value.trim(); remember(q); go('/search', { q }); };
}
