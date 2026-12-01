import { view, $, esc, api, qs, go, plural, fmtDate, toast } from '../core.js';
import { pickDocument } from '../components.js';

const words = (ws, side) => ws.map((w) => (w.t === 'same' ? esc(w.v) : w.t === side ? `<${side === 'del' ? 'del' : 'ins'}>${esc(w.v)}</${side === 'del' ? 'del' : 'ins'}>` : '')).filter(Boolean).join('');

export default async function compare({ params, live }) {
  if (!params.a || !params.b) {
    view.innerHTML = `<div class="page-head"><div><h1>Comparar versões</h1><p>Veja o que mudou entre dois documentos (por exemplo, duas versões de um contrato).</p></div></div>
      <div class="card"><div class="actions"><button class="btn primary" id="pa">Escolher o primeiro documento</button></div><div id="pickOut" class="hint" style="margin-top:10px"></div></div>`;
    let first = null;
    $('#pa').onclick = async () => {
      if (!first) {
        first = await pickDocument('Primeiro documento (o mais antigo)');
        if (first) { $('#pickOut').textContent = `Primeiro: ${first.title}`; $('#pa').textContent = 'Escolher o segundo documento'; }
      } else {
        const second = await pickDocument('Segundo documento (o mais recente)', { exclude: first.id });
        if (second) go('/comparar', { a: first.id, b: second.id });
      }
    };
    return;
  }
  let r;
  try { r = await api('/compare?' + qs({ a: params.a, b: params.b })); } catch (e) {
    if (!live()) return;
    view.innerHTML = `<div class="card empty"><h2>Não foi possível comparar</h2><p>${esc(e.message)}</p><a class="btn" href="#/comparar">Escolher outros documentos</a></div>`;
    return;
  }
  if (!live()) return;
  const s = r.stats;
  const only = params.todos ? '' : 'only-changes';
  const body = r.ops.map((o) => {
    if (o.type === 'same') return `<div class="df same"><p>${esc(o.text)}</p></div>`;
    if (o.type === 'ins') return `<div class="df add"><span class="df-k">Acrescentado</span><p><ins>${esc(o.text)}</ins></p></div>`;
    if (o.type === 'del') return `<div class="df rem"><span class="df-k">Removido</span><p><del>${esc(o.text)}</del></p></div>`;
    return `<div class="df mod"><span class="df-k">Alterado</span><div class="df-cols"><p>${words(o.words, 'del')}</p><p>${words(o.words, 'ins')}</p></div></div>`;
  }).join('');
  view.innerHTML = `
    <div class="page-head"><div><h1>Comparação</h1>
      <p><a href="#/doc/${r.a.id}">${esc(r.a.title)}</a> ${r.a.date ? '(' + esc(fmtDate(r.a.date)) + ')' : ''} → <a href="#/doc/${r.b.id}">${esc(r.b.title)}</a> ${r.b.date ? '(' + esc(fmtDate(r.b.date)) + ')' : ''}</p></div>
      <div class="actions"><button class="btn" id="swap">Trocar a ordem</button><button class="btn" id="tgl" aria-pressed="${!params.todos}">${params.todos ? 'Mostrar só as diferenças' : 'Mostrar o texto todo'}</button><button class="btn" id="cp">Copiar resumo</button></div></div>
    <div class="stats-row" role="status"><span class="chip">${plural(s.mod, 'parágrafo alterado', 'parágrafos alterados')}</span><span class="chip">${plural(s.ins, 'acrescentado', 'acrescentados')}</span><span class="chip">${plural(s.del, 'removido', 'removidos')}</span><span class="chip">${plural(s.same, 'igual', 'iguais')}</span></div>
    <div class="legend hint">Legenda: <del>texto removido</del> · <ins>texto acrescentado</ins>. A cor é só um reforço: cada bloco indica também o que aconteceu.</div>
    <div class="diff ${only}">${body}</div>`;
  $('#swap').onclick = () => go('/comparar', { a: r.b.id, b: r.a.id, todos: params.todos });
  $('#tgl').onclick = () => go('/comparar', { a: r.a.id, b: r.b.id, todos: params.todos ? '' : '1' });
  $('#cp').onclick = async () => {
    const txt = `Comparação: «${r.a.title}» → «${r.b.title}»\n${s.mod} alterados, ${s.ins} acrescentados, ${s.del} removidos, ${s.same} iguais.`;
    try { await navigator.clipboard.writeText(txt); toast('Resumo copiado.'); } catch { toast('Não foi possível copiar automaticamente.', true); }
  };
}
