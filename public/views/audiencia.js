import { view, $, $$, esc, plural, api, fmtDate, toast, download } from '../core.js';
import { askCollection } from '../ask.js';
import { CATS, catOf, catChip } from '../categories.js';

const today = () => new Date().toISOString().slice(0, 10);

/** Linhas da cronologia por ordem de data, com uma marca no sítio de «hoje» para ver de relance o que já passou e o que falta. */
function timelineItems(list, t) {
  let marked = false;
  const mark = `<li class="audtoday"><span>Hoje, ${esc(fmtDate(t))}</span></li>`;
  const out = list.map((x) => {
    const before = !marked && x.date >= t ? (marked = true, mark) : '';
    return `${before}<li class="${x.kind === 'Documento' ? 'tl-doc' : 'tl-dl'}"><b>${esc(fmtDate(x.date))}</b> · ${esc(x.kind)}: ${esc(x.title)}${x.detail ? ` <span class="muted">(${esc(x.detail)})</span>` : ''}</li>`;
  });
  return out.join('') + (marked ? '' : mark);
}

/** «Preparar audiência»: uma página só por processo (coleção), pronta a consultar em ecrã inteiro ou a imprimir. */
export default async function audiencia({ params, live }) {
  if (!params.collection) {
    const list = await api('/collections');
    if (!live()) return;
    view.innerHTML = `<div class="page-head"><div><h1>Preparar audiência</h1><p>Reúne, numa página só, os prazos, os documentos mais recentes, as passagens que marcou por categoria e as decisões de um processo. Escolha a coleção.</p></div></div>
      ${list.length ? `<div class="list">${list.map((c) => `<a class="item rowitem" href="#/audiencia?collection=${c.id}"><span class="grow"><span class="t">${esc(c.name)}</span><span class="m">${plural(c.n, 'documento', 'documentos')}</span></span><span class="btn sm">Preparar</span></a>`).join('')}</div>`
        : '<div class="card empty"><h2>Ainda não tem coleções</h2><p>Crie uma coleção com os documentos do processo e volte aqui.</p><a class="btn primary" href="#/colecoes?novo=1">Nova coleção</a></div>'}`;
    return;
  }
  const withNotes = params.notas === '1';
  const p = await api(`/collections/${encodeURIComponent(params.collection)}/prep?notes=${withNotes ? 1 : 0}`);
  if (!live()) return;
  const cats = new Set(String(params.cat || Object.keys(CATS).join(',')).split(',').filter((c) => CATS[c]));
  const t = today();
  const open = p.deadlines.filter((d) => !d.done).sort((a, b) => a.date.localeCompare(b.date));
  const nextUp = open.filter((d) => d.date >= t), late = open.filter((d) => d.date < t);
  const recent = [...p.docs].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 8);
  const shown = p.excerpts.filter((e) => cats.has(catOf(e.color)));
  const dl = (d) => `<li class="${d.date < t ? 'late' : ''}"><b>${esc(fmtDate(d.date))}</b> · ${esc(d.title)} <span class="muted">(${esc(d.kind)}${d.docTitle ? ' · ' + esc(d.docTitle) : ''})</span>${d.date < t ? ' <span class="badge-late">em atraso</span>' : ''}</li>`;

  view.innerHTML = `<div class="aud" id="aud">
    <div class="page-head noprint"><div><h1>Audiência: ${esc(p.collection.name)}</h1>${p.collection.description ? `<p>${esc(p.collection.description)}</p>` : ''}</div>
      <div class="actions"><button class="btn" id="audFull" aria-pressed="false">Ecrã inteiro</button><button class="btn" id="audAsk">Perguntar</button><button class="btn" id="audPdf">Descarregar PDF</button><button class="btn" id="audDocx">Descarregar Word</button><button class="btn primary" id="audPrint">Imprimir</button><a class="btn" href="#/bibliografia?collection=${encodeURIComponent(params.collection)}&heading=${encodeURIComponent('Bibliografia: ' + p.collection.name)}">Bibliografia</a><a class="btn" href="#/audiencia">Outra coleção</a></div></div>
    <div class="audbar noprint"><fieldset class="opts"><legend>Passagens a mostrar</legend>${Object.entries(CATS).map(([c, l]) => `<label class="check"><input type="checkbox" data-cat="${c}" ${cats.has(c) ? 'checked' : ''}> ${l}</label>`).join('')}
      <label class="check"><input type="checkbox" id="audNotes" ${withNotes ? 'checked' : ''}> Incluir as minhas notas privadas</label></fieldset></div>
    <h1 class="printonly">Audiência: ${esc(p.collection.name)}</h1>
    <section class="audsec" aria-labelledby="aud-p"><h2 id="aud-p">Prazos</h2>
      ${late.length ? `<ul class="audlist">${late.map(dl).join('')}</ul>` : ''}
      ${nextUp.length ? `<ul class="audlist">${nextUp.slice(0, 10).map(dl).join('')}</ul>` : late.length ? '' : '<p class="muted">Sem prazos por cumprir.</p>'}</section>
    <section class="audsec" aria-labelledby="aud-t"><h2 id="aud-t">Cronologia do processo</h2>
      ${p.timeline.length ? `<ol class="audlist audtl">${timelineItems(p.timeline, t)}</ol>${p.undated ? `<p class="hint">${plural(p.undated, 'documento sem data não aparece', 'documentos sem data não aparecem')} aqui.</p>` : ''}` : '<p class="muted">Nenhum documento ou prazo com data. Preencha a data na ficha de cada documento.</p>'}</section>
    <section class="audsec" aria-labelledby="aud-d"><h2 id="aud-d">Documentos mais recentes <span class="muted">(${p.docs.length} no total)</span></h2>
      ${recent.length ? `<ol class="audlist">${recent.map((d) => `<li><a href="#/doc/${d.id}"><b>${esc(d.title)}</b></a> <span class="muted">${esc([d.nature, d.tribunal, d.date && fmtDate(d.date)].filter(Boolean).join(' · '))}</span></li>`).join('')}</ol>` : '<p class="muted">A coleção não tem documentos.</p>'}</section>
    <section class="audsec" aria-labelledby="aud-e"><h2 id="aud-e">Passagens marcadas <span class="muted">(${shown.length})</span></h2>
      ${Object.entries(CATS).filter(([c]) => cats.has(c)).map(([c, l]) => {
        const xs = shown.filter((e) => catOf(e.color) === c);
        return xs.length ? `<h3>${catChip(c)} ${l}</h3>${xs.map((e) => `<blockquote class="audq">“${esc(e.quote)}”<footer><a href="#/doc/${e.docId}${e.page ? '?page=' + e.page : ''}">${esc(e.doc)}${e.page ? ', p. ' + e.page : ''}</a>${e.note ? ' — ' + esc(e.note) : ''}</footer></blockquote>`).join('')}` : '';
      }).join('') || '<p class="muted">Ainda não marcou passagens nestas categorias. Na ficha de um documento, realce o texto e escolha a categoria.</p>'}</section>
    ${p.decisions.length ? `<section class="audsec" aria-labelledby="aud-x"><h2 id="aud-x">Decisões</h2><table class="docs"><thead><tr><th>Decisão</th><th>Tribunal</th><th>Data</th><th>Questão e sentido</th></tr></thead><tbody>${p.decisions.map((d) => `<tr><td><a href="#/doc/${d.id}">${esc(d.title)}</a></td><td>${esc(d.tribunal)}</td><td>${esc(fmtDate(d.date))}</td><td>${d.outcome ? `<b>${esc(d.outcome)}.</b> ` : ''}${esc(d.question)}</td></tr>`).join('')}</tbody></table></section>` : ''}
    ${p.cited.length ? `<section class="audsec" aria-labelledby="aud-c"><h2 id="aud-c">Normas mais citadas</h2><p>${p.cited.slice(0, 12).map((c) => `${esc(c.label)} (${c.n})`).join(' · ')}</p></section>` : ''}
    ${withNotes && p.notes.length ? `<section class="audsec" aria-labelledby="aud-n"><h2 id="aud-n">Notas privadas</h2><ul class="audlist">${p.notes.map((n) => `<li><b>${esc(n.doc)}${n.page ? ', p. ' + n.page : ''}:</b> ${esc(n.text)}</li>`).join('')}</ul></section>` : ''}
  </div>`;

  const go = (patch) => {
    const q = new URLSearchParams({ collection: params.collection, ...(withNotes ? { notas: '1' } : {}), cat: [...cats].join(','), ...patch });
    for (const [k, v] of [...q]) if (v === '') q.delete(k);
    location.hash = '#/audiencia?' + q;
  };
  $$('[data-cat]').forEach((c) => (c.onchange = () => go({ cat: $$('[data-cat]').filter((x) => x.checked).map((x) => x.dataset.cat).join(',') || 'amarelo' })));
  $('#audNotes').onchange = (e) => go({ notas: e.target.checked ? '1' : '' });
  $('#audPrint').onclick = () => window.print();
  const file = (format) => download(`/api/collections/${encodeURIComponent(params.collection)}/prep/export?format=${format}&cat=${[...cats].join(',')}&notes=${withNotes ? 1 : 0}`);
  $('#audPdf').onclick = () => file('pdf');
  $('#audDocx').onclick = () => file('docx');
  $('#audAsk').onclick = () => askCollection(params.collection, p.collection.name);
  $('#audFull').onclick = async () => {
    const on = document.body.classList.toggle('aud-full');
    $('#audFull').setAttribute('aria-pressed', String(on));
    $('#audFull').textContent = on ? 'Sair do ecrã inteiro' : 'Ecrã inteiro';
    try { if (on) await document.documentElement.requestFullscreen?.(); else if (document.fullscreenElement) await document.exitFullscreen(); } catch { /* o modo de leitura grande funciona mesmo sem ecrã inteiro */ }
    if (on) toast('Carregue em Esc para sair.');
  };
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('aud-full') && $('#audFull')) $('#audFull').click(); }, { once: true });
}
