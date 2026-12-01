import { view, $, $$, esc, plural, api, jsonOpts, confirmDlg, toast, refresh, fmtDate, download } from '../core.js';
import { deadlineDialog } from '../components.js';
import { bindListKeys, press } from '../listkeys.js';

const WEEK = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const daysTo = (iso) => Math.round((Date.parse(iso + 'T00:00:00') - Date.parse(today() + 'T00:00:00')) / 864e5);
const when = (iso, kind) => { const n = daysTo(iso); const r = kind === 'voltar a ver'; return n < 0 ? `${r ? 'passou' : 'terminou'} há ${plural(-n, 'dia', 'dias')}` : n === 0 ? (r ? 'é hoje' : 'termina hoje') : n === 1 ? (r ? 'é amanhã' : 'termina amanhã') : `faltam ${n} dias`; };

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const shiftMonth = (mes, d) => { const [y, m] = mes.split('-').map(Number); const t = new Date(y, m - 1 + d, 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; };

/** Vista de mês: segunda-feira primeiro; fins de semana e feriados nacionais assinalados; cada dia permite criar um prazo. */
function calendar(list, mes, hol) {
  const [y, m] = mes.split('-').map(Number);
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7, days = new Date(y, m, 0).getDate(), t = today();
  const by = new Map();
  for (const x of list) (by.get(x.date) ?? by.set(x.date, []).get(x.date)).push(x);
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const cell = (d) => {
    if (!d) return '<td class="empty"></td>';
    const iso = `${mes}-${String(d).padStart(2, '0')}`, wd = (lead + d - 1) % 7, items = by.get(iso) || [];
    return `<td class="${[wd > 4 ? 'we' : '', hol[iso] ? 'hol' : '', iso === t ? 'today' : ''].join(' ')}"><div class="dn"><button type="button" class="daynew" data-newday="${iso}" aria-label="Novo prazo em ${d} de ${MESES[m - 1]}${hol[iso] ? ' (' + esc(hol[iso]) + ')' : ''}">${d}</button>${hol[iso] ? `<span class="hn">${esc(hol[iso])}</span>` : ''}</div>
      ${items.length ? `<ul>${items.map((x) => `<li><button type="button" class="calitem ${x.done ? 'done' : iso < t ? 'overdue' : ''}" data-edit="${x.id}" title="${esc(x.kind)}: ${esc(x.title)}">${x.done ? '✓ ' : ''}${esc(x.title)}</button></li>`).join('')}</ul>` : ''}</td>`;
  };
  const rows = Array.from({ length: cells.length / 7 }, (_, r) => `<tr>${cells.slice(r * 7, r * 7 + 7).map(cell).join('')}</tr>`).join('');
  const inMonth = list.filter((x) => x.date.startsWith(mes)).length;
  return `<section class="related calwrap"><div class="calnav"><a class="btn sm" href="#/prazos?vista=mes&mes=${shiftMonth(mes, -1)}" aria-label="Mês anterior">‹ Anterior</a>
      <h2 id="calTitle">${MESES[m - 1]} de ${y}</h2><a class="btn sm" href="#/prazos?vista=mes&mes=${shiftMonth(mes, 1)}" aria-label="Mês seguinte">Seguinte ›</a>
      <a class="btn sm" href="#/prazos?vista=mes">Hoje</a><span class="muted">${plural(inMonth, 'prazo', 'prazos')} neste mês</span></div>
    <table class="cal" aria-labelledby="calTitle"><thead><tr>${['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'].map((d) => `<th scope="col">${d}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>
    <p class="hint">Carregue no número de um dia para criar um prazo nessa data, ou num prazo para o editar. Os fins de semana e os feriados nacionais estão assinalados.</p></section>`;
}

export default async function deadlines({ params, live }) {
  const [list, rem] = await Promise.all([api('/deadlines'), api('/reminders').catch(() => ({ available: false }))]);
  if (!live()) return;
  const open = list.filter((x) => !x.done), done = list.filter((x) => x.done);
  const monthView = params.vista === 'mes';
  const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.mes || '') ? params.mes : today().slice(0, 7);
  const hol = monthView ? await api('/holidays?year=' + mes.slice(0, 4)).catch(() => ({})) : {};
  if (!live()) return;
  const row = (x) => {
    const n = daysTo(x.date);
    const cls = x.done ? '' : n < 0 ? 'overdue' : n <= 7 ? 'soon' : '';
    return `<div class="item rowitem dl ${cls}" data-vt="dl${x.id}"><div class="grow"><div class="t">${x.done ? '<s>' : ''}${esc(x.title)}${x.done ? '</s>' : ''}</div>
      <div class="m"><b>${esc(fmtDate(x.date))}</b> (${WEEK[new Date(x.date + 'T12:00:00').getDay()]}) · ${esc(x.kind)}${x.done ? ' · concluído' : ' · ' + when(x.date, x.kind)}
      ${x.docId ? ` · <a href="#/doc/${x.docId}">${esc(x.docTitle)}</a>` : ''}${x.collectionName ? ' · ' + esc(x.collectionName) : ''}${x.note ? ' · ' + esc(x.note) : ''}</div></div>
      <button class="btn sm" data-done="${x.id}" data-v="${x.done ? 0 : 1}">${x.done ? 'Reabrir' : 'Marcar como cumprido'}</button>
      <button class="btn sm" data-edit="${x.id}" aria-label="Editar ${esc(x.title)}">Editar</button>
      <button class="btn sm danger" data-del="${x.id}" aria-label="Apagar ${esc(x.title)}">Apagar</button></div>`;
  };
  view.innerHTML = `
    <div class="page-head"><div><h1>Prazos e lembretes</h1><p>Registe prazos processuais, audiências e outras datas. Os que estiverem a chegar aparecem no início da aplicação.</p></div>
      <div class="actions"><button class="btn" id="icsDl">Exportar para o calendário (.ics)</button><button class="btn accent" id="newDl">Novo prazo</button></div></div>
    ${rem.available ? `<label class="check card" style="display:block"><input type="checkbox" id="winRem" ${rem.enabled ? 'checked' : ''}> <b>Avisar-me no Windows</b> todos os dias às 9h, quando houver prazos a chegar, mesmo com o JurisIndex fechado.</label>` : ''}
    <section class="card"><h2>Calculadora de prazos</h2>
      <p class="hint">Conta o prazo a partir do dia seguinte ao início. Considera fins de semana e feriados nacionais; se terminar num dia sem expediente, passa para o dia útil seguinte. Confirme sempre com a lei aplicável: esta é uma ajuda, não substitui a sua verificação.</p>
      <form id="calc" class="grid4">
        <div class="field"><label for="c_start">Início (notificação ou facto)</label><input id="c_start" type="date" required value="${today()}"></div>
        <div class="field"><label for="c_days">Duração, em dias</label><input id="c_days" type="number" min="0" max="3650" required value="10"></div>
        <div class="field"><label for="c_biz">Tipo de dias</label><select id="c_biz"><option value="0">Dias corridos</option><option value="1">Dias úteis</option></select></div>
        <div class="field"><label for="c_fer">Férias judiciais</label><select id="c_fer"><option value="0">Não suspendem</option><option value="1">Suspendem o prazo</option></select></div>
        <div class="actions"><button class="btn primary">Calcular</button></div></form>
      <div id="calcOut" aria-live="polite"></div></section>
    <nav class="viewtabs" aria-label="Forma de ver os prazos"><a class="btn sm ${monthView ? '' : 'primary'}" href="#/prazos" ${monthView ? '' : 'aria-current="page"'}>Lista</a><a class="btn sm ${monthView ? 'primary' : ''}" href="#/prazos?vista=mes" ${monthView ? 'aria-current="page"' : ''}>Calendário</a></nav>
    ${monthView ? calendar(list, mes, hol) : `<section class="related"><div class="section-title"><h2>Por cumprir (${open.length})</h2></div>
      ${open.length ? `<div class="list">${open.map(row).join('')}</div>` : '<div class="card empty"><p>Não há prazos por cumprir.</p></div>'}</section>
    ${done.length ? `<section class="related"><div class="section-title"><h2>Cumpridos (${done.length})</h2></div><div class="list">${done.map(row).join('')}</div></section>` : ''}`}`;

  bindListKeys({ hash: '#/prazos', rows: () => $$('.item.dl'), actions: { x: (r) => press(r, '[data-done]'), e: (r) => press(r, '[data-edit]'), o: (r) => press(r, 'a[href^="#/doc/"]') } });
  const act = async (fn, msg) => { try { await fn(); if (msg) toast(msg); refresh(); } catch (e) { toast(e.message, true); } };
  $('#icsDl').onclick = () => download('/api/deadlines.ics');
  if ($('#winRem')) $('#winRem').onchange = (e) => act(() => api('/reminders', jsonOpts('PUT', { enabled: e.target.checked })), e.target.checked ? 'Aviso diário ativado.' : 'Aviso diário desativado.');
  $('#newDl').onclick = async () => { const v = await deadlineDialog(); if (v) act(() => api('/deadlines', jsonOpts('POST', v)), 'Prazo guardado.'); };
  $$('[data-done]').forEach((b) => (b.onclick = () => act(() => api(`/deadlines/${b.dataset.done}/done`, jsonOpts('PUT', { done: b.dataset.v === '1' })))));
  $$('[data-edit]').forEach((b) => (b.onclick = async () => {
    const d = list.find((x) => String(x.id) === b.dataset.edit);
    const v = await deadlineDialog({ ...d, remindDays: d.remindDays });
    if (v) act(() => api('/deadlines/' + d.id, jsonOpts('PUT', v)), 'Prazo atualizado.');
  }));
  $$('[data-del]').forEach((b) => (b.onclick = async () => {
    const d = list.find((x) => String(x.id) === b.dataset.del);
    if (await confirmDlg(`Apagar o prazo “${d.title}”?`, 'Esta ação não pode ser desfeita.', 'Apagar prazo')) act(() => api('/deadlines/' + d.id, { method: 'DELETE' }), 'Prazo apagado.');
  }));
  // calendário: clicar num dia cria um prazo nessa data (os prazos existentes já têm data-edit e usam o editor acima)
  $$('[data-newday]').forEach((b) => (b.onclick = async () => { const v = await deadlineDialog({ date: b.dataset.newday }); if (v) act(() => api('/deadlines', jsonOpts('POST', v)), 'Prazo guardado.'); }));
  $('#calc').onsubmit = async (e) => {
    e.preventDefault();
    const out = $('#calcOut');
    try {
      const r = await api('/prazos/calcular', jsonOpts('POST', { start: $('#c_start').value, days: +$('#c_days').value, business: $('#c_biz').value === '1', ferias: $('#c_fer').value === '1' }));
      out.innerHTML = `<div class="notice info"><b>O prazo termina em ${esc(fmtDate(r.date))} (${esc(r.weekday)}).</b>${r.notes?.length ? `<ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
        <button type="button" class="btn sm" id="saveCalc">Guardar como prazo</button></div>`;
      $('#saveCalc').onclick = async () => {
        const v = await deadlineDialog({ date: r.date });
        if (v) act(() => api('/deadlines', jsonOpts('POST', v)), 'Prazo guardado.');
      };
    } catch (err) { out.innerHTML = `<div class="notice err">${esc(err.message)}</div>`; }
  };
  if (params.novo) { history.replaceState(null, '', '#/prazos'); $('#newDl').click(); } // vindo de «Ir para…»
}
